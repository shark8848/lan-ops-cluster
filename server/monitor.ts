import { ConfigStore, type SiteView } from "./config.ts";
import {
  McpClient,
  type McpServerInfo,
  type McpToolDefinition,
} from "./mcp-client.ts";
import { isPlainObject, redactSecrets, trimError } from "./util.ts";

export type HistorySample = {
  at: number;
  ok: boolean;
  latencyMs: number;
  load1?: number;
  diskFreeBytes?: number;
  activeJobs?: number;
  error?: string;
};

export type SiteRuntime = {
  online: boolean;
  latencyMs: number | null;
  lastCheckAt: number | null;
  lastOkAt: number | null;
  error: string | null;
  serverInfo: McpServerInfo | null;
  protocolVersion: string | null;
  instructions: string | null;
  tools: McpToolDefinition[];
  systemStatus: Record<string, unknown> | null;
  history: HistorySample[];
};

export type SiteSnapshot = SiteView & { runtime: SiteRuntime };

export type ClusterStats = {
  total: number;
  enabled: number;
  online: number;
  offline: number;
  disabled: number;
  activeJobs: number;
  diskFreeBytes: number;
  avgLatencyMs: number | null;
  polling: boolean;
  lastPollAt: number | null;
};

export type OverviewSnapshot = {
  generatedAt: number;
  settings: { monitorIntervalMs: number; statusTimeoutMs: number };
  cluster: ClusterStats;
  sites: SiteSnapshot[];
  availableTools: string[];
};

export type MonitorOptions = {
  store: ConfigStore;
  autoStart?: boolean;
};

const HISTORY_LIMIT = 120;
const KNOWN_TOOLS = [
  "system_status",
  "list_files",
  "read_file",
  "list_jobs",
  "get_job",
  "run_command",
  "cancel_job",
  "write_file",
  "stage_release",
  "activate_release",
];

function emptyRuntime(): SiteRuntime {
  return {
    online: false,
    latencyMs: null,
    lastCheckAt: null,
    lastOkAt: null,
    error: null,
    serverInfo: null,
    protocolVersion: null,
    instructions: null,
    tools: [],
    systemStatus: null,
    history: [],
  };
}

function numberField(record: Record<string, unknown> | null, key: string): number | undefined {
  if (!record) return undefined;
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export class Monitor {
  private readonly store: ConfigStore;
  private readonly runtimes = new Map<string, SiteRuntime>();
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly listeners = new Set<(snapshot: OverviewSnapshot) => void>();
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;

  constructor(options: MonitorOptions) {
    this.store = options.store;
    for (const site of this.store.toView().sites) {
      this.runtimes.set(site.id, emptyRuntime());
    }
    if (options.autoStart) this.start();
  }

  private runtimeFor(id: string): SiteRuntime {
    let runtime = this.runtimes.get(id);
    if (!runtime) {
      runtime = emptyRuntime();
      this.runtimes.set(id, runtime);
    }
    return runtime;
  }

  onSnapshot(listener: (snapshot: OverviewSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const snapshot = this.snapshot();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // 单个订阅者异常不影响其他订阅者
      }
    }
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule();
    void this.pollAll();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  reschedule(): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.schedule();
  }

  private schedule(): void {
    const interval = this.store.getSettings().monitorIntervalMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.pollAll().finally(() => {
        if (!this.stopped) this.schedule();
      });
    }, interval);
    this.timer.unref?.();
  }

  async pollAll(): Promise<void> {
    const sites = this.store.toView().sites.filter((site) => site.enabled);
    await Promise.all(sites.map((site) => this.pollSite(site.id, false)));
  }

  async pollSite(id: string, force = false): Promise<void> {
    const existing = this.inflight.get(id);
    if (existing) return existing;
    const promise = this.probeAndUpdate(id, force).finally(() => {
      this.inflight.delete(id);
      this.emit();
    });
    this.inflight.set(id, promise);
    return promise;
  }

  private async probeAndUpdate(id: string, force: boolean): Promise<void> {
    const site = this.store.toView().sites.find((item) => item.id === id);
    if (!site) return;
    if (!site.enabled && !force) return;
    const runtime = this.runtimeFor(id);
    const settings = this.store.getSettings();
    const started = Date.now();
    const startPerf = performance.now();
    let token = "";
    try {
      token = this.store.getToken(id);
      if (!token) {
        this.recordFailure(id, "未配置 admin token", token, startPerf);
        return;
      }
      const timeoutMs = Math.min(site.timeoutMs, settings.statusTimeoutMs);
      const client = new McpClient({
        endpoint: site.endpoint,
        token,
        tlsVerify: site.tlsVerify,
        timeoutMs,
      });
      await client.initialize();
      const tools = await client.listTools();
      const statusRaw = await client.callTool("system_status", {}, { timeoutMs });
      if (!isPlainObject(statusRaw)) {
        throw new Error("system_status 返回格式不正确");
      }
      const latencyMs = Math.max(0, Math.round(performance.now() - startPerf));
      const loadAverage = Array.isArray(statusRaw.load_average)
        ? statusRaw.load_average
            .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
            .slice(0, 3)
        : [];
      const sample: HistorySample = {
        at: started,
        ok: true,
        latencyMs,
        load1: loadAverage[0],
        diskFreeBytes: numberField(statusRaw, "disk_free_bytes"),
        activeJobs: numberField(statusRaw, "active_jobs"),
      };
      runtime.online = true;
      runtime.latencyMs = latencyMs;
      runtime.lastCheckAt = Date.now();
      runtime.lastOkAt = runtime.lastCheckAt;
      runtime.error = null;
      runtime.serverInfo = client.serverInfo;
      runtime.protocolVersion = client.protocolVersion;
      runtime.instructions = client.instructions;
      runtime.tools = tools;
      runtime.systemStatus = statusRaw;
      runtime.history.push(sample);
      if (runtime.history.length > HISTORY_LIMIT) {
        runtime.history.splice(0, runtime.history.length - HISTORY_LIMIT);
      }
    } catch (error) {
      this.recordFailure(id, trimError(error), token, startPerf);
    }
  }

  private recordFailure(
    id: string,
    message: string,
    token: string,
    startPerf = performance.now()
  ): void {
    const runtime = this.runtimeFor(id);
    const safeMessage = redactSecrets(message, [token]);
    const latencyMs = Math.max(0, Math.round(performance.now() - startPerf));
    runtime.online = false;
    runtime.latencyMs = null;
    runtime.lastCheckAt = Date.now();
    runtime.error = safeMessage;
    runtime.history.push({
      at: runtime.lastCheckAt,
      ok: false,
      latencyMs,
      error: safeMessage,
    });
    if (runtime.history.length > HISTORY_LIMIT) {
      runtime.history.splice(0, runtime.history.length - HISTORY_LIMIT);
    }
  }

  runtime(id: string): SiteRuntime {
    return structuredClone(this.runtimeFor(id));
  }

  removeSite(id: string): void {
    this.runtimes.delete(id);
    this.emit();
  }

  snapshot(): OverviewSnapshot {
    const configView = this.store.toView();
    const sites: SiteSnapshot[] = configView.sites.map((site) => ({
      ...site,
      runtime: structuredClone(this.runtimeFor(site.id)),
    }));
    const enabledSites = sites.filter((site) => site.enabled);
    const onlineSites = enabledSites.filter((site) => site.runtime.online);
    let activeJobs = 0;
    let diskFreeBytes = 0;
    let latencySum = 0;
    let lastPollAt: number | null = null;
    for (const site of sites) {
      if (site.runtime.lastCheckAt) {
        lastPollAt = Math.max(lastPollAt ?? 0, site.runtime.lastCheckAt);
      }
    }
    for (const site of onlineSites) {
      activeJobs += numberField(site.runtime.systemStatus, "active_jobs") ?? 0;
      diskFreeBytes += numberField(site.runtime.systemStatus, "disk_free_bytes") ?? 0;
      latencySum += site.runtime.latencyMs ?? 0;
    }
    const availableTools = new Set<string>(KNOWN_TOOLS);
    for (const site of sites) {
      for (const tool of site.runtime.tools) availableTools.add(tool.name);
    }
    return {
      generatedAt: Date.now(),
      settings: configView.settings,
      cluster: {
        total: sites.length,
        enabled: enabledSites.length,
        online: onlineSites.length,
        offline: enabledSites.length - onlineSites.length,
        disabled: sites.length - enabledSites.length,
        activeJobs,
        diskFreeBytes,
        avgLatencyMs: onlineSites.length > 0 ? Math.round(latencySum / onlineSites.length) : null,
        polling: this.inflight.size > 0,
        lastPollAt,
      },
      sites,
      availableTools: [...availableTools].sort(),
    };
  }
}
