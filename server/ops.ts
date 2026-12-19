import crypto from "node:crypto";
import { ConfigStore } from "./config.ts";
import { McpClient, type McpToolDefinition } from "./mcp-client.ts";
import { HttpError, clampInt, isPlainObject, sleep, trimError } from "./util.ts";

export const TERMINAL_JOB_STATES = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "canceled",
  "timeout",
  "error",
]);

export const ACTIVE_JOB_STATES = new Set(["queued", "running", "pending", "started", "created"]);

export const MUTATING_TOOLS = new Set([
  "run_command",
  "write_file",
  "cancel_job",
  "stage_release",
  "activate_release",
]);

const TOOL_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,79}$/;
const COMMAND_MAX = 8_192;
const BATCH_LIMIT = 50;

export function clientForSite(
  store: ConfigStore,
  siteId: string,
  options: { timeoutMs?: number } = {}
): McpClient {
  const site = store.getSite(siteId);
  const token = store.getToken(siteId);
  if (!token) {
    throw new HttpError(400, "NO_TOKEN", `站点 ${siteId} 未配置 admin token`);
  }
  return new McpClient({
    endpoint: site.endpoint,
    token,
    tlsVerify: site.tlsVerify,
    timeoutMs: options.timeoutMs ?? site.timeoutMs,
  });
}

export function validateToolCall(
  toolName: unknown,
  args: unknown
): { tool: string; args: Record<string, unknown> } {
  if (typeof toolName !== "string" || !TOOL_NAME_PATTERN.test(toolName.trim())) {
    throw new HttpError(400, "INVALID_TOOL", "工具名称不合法");
  }
  if (args === undefined || args === null) {
    return { tool: toolName.trim(), args: {} };
  }
  if (!isPlainObject(args)) {
    throw new HttpError(400, "INVALID_ARGS", "arguments 必须是 JSON 对象");
  }
  return { tool: toolName.trim(), args };
}

export type ToolCallResult = {
  siteId: string;
  tool: string;
  result: unknown;
  latencyMs: number;
  at: number;
};

export async function invokeTool(
  store: ConfigStore,
  siteId: string,
  toolName: unknown,
  args: unknown
): Promise<ToolCallResult> {
  const { tool, args: parsedArgs } = validateToolCall(toolName, args);
  const client = clientForSite(store, siteId);
  const started = performance.now();
  const result = await client.callTool(tool, parsedArgs);
  return {
    siteId,
    tool,
    result,
    latencyMs: Math.max(0, Math.round(performance.now() - started)),
    at: Date.now(),
  };
}

export type CommandInput = {
  command?: unknown;
  cwd?: unknown;
  timeoutSec?: unknown;
};

export type CommandJob = {
  id: string;
  status: string;
  exit_code?: number | null;
  output?: string;
  truncated?: boolean;
  error?: string | null;
};

export function validateCommandInput(input: CommandInput): {
  command: string;
  cwd: string | null;
  timeoutSec: number;
} {
  if (typeof input.command !== "string") {
    throw new HttpError(400, "INVALID_COMMAND", "command 必须是字符串");
  }
  const command = input.command.trim();
  if (!command) {
    throw new HttpError(400, "INVALID_COMMAND", "命令不能为空");
  }
  if (command.length > COMMAND_MAX) {
    throw new HttpError(400, "INVALID_COMMAND", `命令不能超过 ${COMMAND_MAX} 字符`);
  }
  if (command.includes("\u0000")) {
    throw new HttpError(400, "INVALID_COMMAND", "命令包含非法控制字符");
  }
  let cwd: string | null = null;
  if (input.cwd !== undefined && input.cwd !== null && input.cwd !== "") {
    if (typeof input.cwd !== "string") {
      throw new HttpError(400, "INVALID_CWD", "cwd 必须是字符串");
    }
    cwd = input.cwd.trim();
    if (!cwd.startsWith("/")) {
      throw new HttpError(400, "INVALID_CWD", "cwd 必须是绝对路径（以 / 开头）");
    }
    if (cwd.length > 1024) {
      throw new HttpError(400, "INVALID_CWD", "cwd 过长");
    }
  }
  const timeoutSec = clampInt(input.timeoutSec, 60, 5, 600);
  return { command, cwd, timeoutSec };
}

function normalizeJob(raw: unknown): CommandJob {
  if (!isPlainObject(raw)) {
    throw new Error("MCP 任务返回格式不正确");
  }
  const id = typeof raw.id === "string" ? raw.id : "";
  if (!id) throw new Error("MCP 任务缺少 id");
  return {
    id,
    status: typeof raw.status === "string" ? raw.status : "unknown",
    exit_code: typeof raw.exit_code === "number" ? raw.exit_code : null,
    output: typeof raw.output === "string" ? raw.output : "",
    truncated: raw.truncated === true,
    error: typeof raw.error === "string" ? raw.error : null,
  };
}

export async function runCommandAndWait(
  store: ConfigStore,
  siteId: string,
  input: CommandInput,
  options: { pollIntervalMs?: number; deadlineSlackMs?: number } = {}
): Promise<CommandJob> {
  const { command, cwd, timeoutSec } = validateCommandInput(input);
  const site = store.getSite(siteId);
  const pollIntervalMs = options.pollIntervalMs ?? 800;
  const deadlineSlackMs = options.deadlineSlackMs ?? 15_000;
  const client = clientForSite(store, siteId, {
    timeoutMs: Math.min(site.timeoutMs, 30_000),
  });
  const queued = await client.callTool(
    "run_command",
    {
      argv: ["bash", "-lc", command],
      cwd: cwd ?? site.workspace,
      timeout: timeoutSec,
    },
    { timeoutMs: Math.min(site.timeoutMs, 30_000) }
  );
  let job = normalizeJob(queued);
  const deadline = Date.now() + timeoutSec * 1_000 + deadlineSlackMs;
  while (true) {
    if (TERMINAL_JOB_STATES.has(job.status)) return job;
    if (Date.now() >= deadline) {
      throw new HttpError(
        504,
        "JOB_PENDING",
        `任务 ${job.id} 未在 ${timeoutSec}s + ${Math.round(deadlineSlackMs / 1000)}s 内完成`
      );
    }
    await sleep(pollIntervalMs);
    const polled = await client.callTool(
      "get_job",
      { job_id: job.id },
      { timeoutMs: Math.min(site.timeoutMs, 15_000) }
    );
    job = normalizeJob(polled);
  }
}

function unwrapJobItems(raw: unknown, depth: number): unknown[] {
  if (Array.isArray(raw)) {
    return raw;
  }
  if (!isPlainObject(raw) || depth > 3) return [];
  if (typeof raw.id === "string") return [raw];
  for (const key of ["result", "jobs", "entries", "items", "data"]) {
    if (raw[key] === undefined) continue;
    const nested = unwrapJobItems(raw[key], depth + 1);
    if (nested.length > 0 || Array.isArray(raw[key])) return nested;
  }
  return [];
}

/**
 * 真实 LAN Agent 的 list_jobs 同时返回多段 content 与 structuredContent.result 数组；
 * 样例/旧版本也可能直接返回数组或 { jobs }，这里统一归一化为任务对象数组。
 */
export function normalizeJobs(raw: unknown): Record<string, unknown>[] {
  return unwrapJobItems(raw, 0).filter(
    (item): item is Record<string, unknown> => isPlainObject(item)
  );
}

export async function listSiteTools(
  store: ConfigStore,
  siteId: string
): Promise<{
  siteId: string;
  serverInfo: { name: string; version: string } | null;
  tools: McpToolDefinition[];
  latencyMs: number;
}> {
  const client = clientForSite(store, siteId);
  const started = performance.now();
  await client.initialize();
  const tools = await client.listTools();
  return {
    siteId,
    serverInfo: client.serverInfo,
    tools,
    latencyMs: Math.max(0, Math.round(performance.now() - started)),
  };
}

export type BatchSiteResult = {
  siteId: string;
  status: "queued" | "running" | "succeeded" | "failed";
  jobId: string | null;
  exitCode: number | null;
  output: string;
  truncated: boolean;
  error: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
};

export type BatchJob = {
  id: string;
  createdAt: number;
  finishedAt: number | null;
  status: "running" | "succeeded" | "partial" | "failed";
  command: string;
  cwd: string | null;
  timeoutSec: number;
  sites: BatchSiteResult[];
};

export class BatchManager {
  private readonly store: ConfigStore;
  private readonly jobs = new Map<string, BatchJob>();
  private readonly running = new Set<Promise<void>>();

  constructor(store: ConfigStore) {
    this.store = store;
  }

  start(input: { ids?: unknown; command?: unknown; cwd?: unknown; timeoutSec?: unknown }): BatchJob {
    if (!Array.isArray(input.ids) || input.ids.length === 0) {
      throw new HttpError(400, "INVALID_IDS", "请至少选择一个站点");
    }
    const ids = [...new Set(input.ids.map((value) => String(value)))];
    for (const id of ids) this.store.getSite(id);
    const { command, cwd, timeoutSec } = validateCommandInput(input);
    const job: BatchJob = {
      id: `bjob_${crypto.randomBytes(6).toString("hex")}`,
      createdAt: Date.now(),
      finishedAt: null,
      status: "running",
      command,
      cwd,
      timeoutSec,
      sites: ids.map((siteId) => ({
        siteId,
        status: "queued",
        jobId: null,
        exitCode: null,
        output: "",
        truncated: false,
        error: null,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
      })),
    };
    this.jobs.set(job.id, job);
    this.prune();
    const runner = this.run(job);
    this.running.add(runner);
    void runner.finally(() => this.running.delete(runner));
    return structuredClone(job);
  }

  private async run(job: BatchJob): Promise<void> {
    await Promise.all(
      job.sites.map(async (site) => {
        site.status = "running";
        site.startedAt = Date.now();
        try {
          const result = await runCommandAndWait(this.store, site.siteId, {
            command: job.command,
            cwd: job.cwd ?? undefined,
            timeoutSec: job.timeoutSec,
          });
          site.jobId = result.id;
          site.exitCode = result.exit_code ?? null;
          site.output = result.output ?? "";
          site.truncated = result.truncated === true;
          site.error = result.error ?? null;
          site.status =
            result.status === "succeeded" && (result.exit_code === 0 || result.exit_code == null)
              ? "succeeded"
              : "failed";
          if (site.status === "failed" && !site.error) {
            site.error = `任务状态 ${result.status}（exit=${String(result.exit_code)}）`;
          }
        } catch (error) {
          site.status = "failed";
          site.error = error instanceof Error ? trimError(error) : String(error);
        } finally {
          site.finishedAt = Date.now();
          site.durationMs = site.finishedAt - (site.startedAt ?? site.finishedAt);
        }
      })
    );
    const succeeded = job.sites.filter((site) => site.status === "succeeded").length;
    const failed = job.sites.filter((site) => site.status === "failed").length;
    job.status = succeeded === job.sites.length ? "succeeded" : succeeded === 0 ? "failed" : "partial";
    if (failed === 0 && job.sites.every((site) => site.status === "succeeded")) {
      job.status = "succeeded";
    }
    job.finishedAt = Date.now();
  }

  get(id: string): BatchJob {
    const job = this.jobs.get(id);
    if (!job) throw new HttpError(404, "BATCH_NOT_FOUND", `未知批量任务：${id}`);
    return structuredClone(job);
  }

  list(): BatchJob[] {
    return [...this.jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((job) => structuredClone(job));
  }

  async waitForIdle(): Promise<void> {
    await Promise.all([...this.running]);
  }

  private prune(): void {
    if (this.jobs.size <= BATCH_LIMIT) return;
    const removable = [...this.jobs.values()]
      .filter((job) => job.status !== "running")
      .sort((a, b) => a.createdAt - b.createdAt);
    while (this.jobs.size > BATCH_LIMIT && removable.length > 0) {
      const oldest = removable.shift();
      if (oldest) this.jobs.delete(oldest.id);
    }
  }
}
