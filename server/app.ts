import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APP_NAME, APP_VERSION } from "./version.ts";
import { AuditLog } from "./audit.ts";
import { AdminAuth } from "./auth.ts";
import { ConfigStore, DEFAULT_DATA_DIR } from "./config.ts";
import {
  DeepAgentStore,
  bridgeFailure,
  bridgeSuccess,
  deleteDeepAgentSession,
  getDeepAgentRemote,
  getDeepAgentSession,
  getDeepAgentTools,
  listDeepAgentSessions,
  openDeepAgentStream,
  parseArgumentsJson,
  syncDeepAgent,
  testDeepAgent,
  verifyBridgeToken,
} from "./deepagent.ts";
import {
  McpAuthError,
  McpClient,
  McpHttpError,
  McpRpcError,
  McpToolError,
  McpTransportError,
} from "./mcp-client.ts";
import { Monitor } from "./monitor.ts";
import {
  ACTIVE_JOB_STATES,
  BatchManager,
  clientForSite,
  invokeTool,
  listSiteTools,
  normalizeJobs,
  runCommandAndWait,
  validateToolCall,
} from "./ops.ts";
import {
  HttpError,
  clampInt,
  isPlainObject,
  readJsonBody,
  redactSecrets,
  summarizeArguments,
  trimError,
} from "./util.ts";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = path.join(PROJECT_ROOT, "public");
const JOB_ID_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;

const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/favicon.svg": { file: "favicon.svg", type: "image/svg+xml" },
  "/login": { file: "index.html", type: "text/html; charset=utf-8" },
  "/mobile/": { file: "mobile/index.html", type: "text/html; charset=utf-8" },
  "/mobile/index.html": { file: "mobile/index.html", type: "text/html; charset=utf-8" },
  "/mobile/app.js": { file: "mobile/app.js", type: "text/javascript; charset=utf-8" },
  "/mobile/local-backend.js": {
    file: "mobile/local-backend.js",
    type: "text/javascript; charset=utf-8",
  },
  "/mobile/local-boot.js": {
    file: "mobile/local-boot.js",
    type: "text/javascript; charset=utf-8",
  },
  "/mobile/styles.css": { file: "mobile/styles.css", type: "text/css; charset=utf-8" },
  "/mobile/manifest.webmanifest": {
    file: "mobile/manifest.webmanifest",
    type: "application/manifest+json; charset=utf-8",
  },
  "/mobile/icon.svg": { file: "mobile/icon.svg", type: "image/svg+xml" },
};

export type AppOptions = {
  dataDir?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
  secret?: string;
  autoPoll?: boolean;
  monitorIntervalMs?: number;
  publicDir?: string;
  allowAnyHost?: boolean;
  adminToken?: string;
};

export type ClusterApp = {
  server: http.Server;
  auth: AdminAuth;
  store: ConfigStore;
  deepagent: DeepAgentStore;
  monitor: Monitor;
  audit: AuditLog;
  batch: BatchManager;
  listen: (port?: number, host?: string) => Promise<{ url: string; port: number; host: string }>;
  close: () => Promise<void>;
};

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Length": Buffer.byteLength(payload),
    ...extraHeaders,
  });
  res.end(payload);
}

function sendOk(res: http.ServerResponse, data: unknown, status = 200): void {
  sendJson(res, status, { ok: true, data });
}

function sendError(
  res: http.ServerResponse,
  status: number,
  code: string,
  message: string,
  extraHeaders: Record<string, string> = {}
): void {
  sendJson(res, status, { ok: false, error: { code, message } }, extraHeaders);
}

function hostnameOf(hostHeader: string): string {
  const lower = hostHeader.trim().toLowerCase();
  if (lower.startsWith("[")) {
    const end = lower.indexOf("]");
    return end > 0 ? lower.slice(0, end + 1) : lower;
  }
  return lower.split(":")[0];
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
}

function validateTestEndpoint(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "INVALID_ENDPOINT", "MCP Endpoint 不能为空");
  }
  const trimmed = value.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, "INVALID_ENDPOINT", "MCP Endpoint 不是合法 URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HttpError(400, "INVALID_ENDPOINT", "MCP Endpoint 只支持 http / https");
  }
  return trimmed;
}

function jobCreatedMs(job: Record<string, unknown>): number {
  const created = job.created;
  if (typeof created !== "number" || !Number.isFinite(created)) return 0;
  return created < 1e12 ? created * 1000 : created;
}

type ClusterJobsResult = {
  fetchedAt: number;
  sites: Array<{
    siteId: string;
    siteName: string;
    ok: boolean;
    count: number;
    activeCount: number;
    historyCount: number;
    error: string | null;
  }>;
  jobs: Array<Record<string, unknown>>;
  totalActive: number;
  totalHistory: number;
};

async function fetchClusterJobs(
  store: ConfigStore,
  requestedIds: string[] | null
): Promise<ClusterJobsResult> {
  const allSites = store
    .toView()
    .sites.filter((site) => site.enabled && (!requestedIds || requestedIds.includes(site.id)));
  const results = await Promise.all(
    allSites.map(async (site) => {
      try {
        const client = clientForSite(store, site.id, {
          timeoutMs: Math.min(site.timeoutMs, 20_000),
        });
        const raw = await client.callTool(
          "list_jobs",
          {},
          { timeoutMs: Math.min(site.timeoutMs, 20_000) }
        );
        const jobs: Array<Record<string, unknown>> = normalizeJobs(raw).map((job) => ({
          ...job,
          siteId: site.id,
          siteName: site.name,
        }));
        const activeCount = jobs.filter((job) =>
          ACTIVE_JOB_STATES.has(String(job.status ?? "").toLowerCase())
        ).length;
        return {
          site: {
            siteId: site.id,
            siteName: site.name,
            ok: true,
            count: jobs.length,
            activeCount,
            historyCount: jobs.length - activeCount,
            error: null,
          },
          jobs,
        };
      } catch (error) {
        return {
          site: {
            siteId: site.id,
            siteName: site.name,
            ok: false,
            count: 0,
            activeCount: 0,
            historyCount: 0,
            error: trimError(error, 500),
          },
          jobs: [] as Array<Record<string, unknown>>,
        };
      }
    })
  );
  const jobs = results
    .flatMap((result) => result.jobs)
    .sort((a, b) => jobCreatedMs(b) - jobCreatedMs(a));
  const siteStatuses = results.map((result) => result.site);
  const totalActive = siteStatuses.reduce((sum, site) => sum + site.activeCount, 0);
  const totalHistory = siteStatuses.reduce((sum, site) => sum + site.historyCount, 0);
  return {
    fetchedAt: Date.now(),
    sites: siteStatuses,
    jobs,
    totalActive,
    totalHistory,
  };
}

export function createApp(options: AppOptions = {}): ClusterApp {
  const dataDir = options.dataDir ?? DEFAULT_DATA_DIR;
  const publicDir = options.publicDir ?? PUBLIC_DIR;
  const allowAnyHost = options.allowAnyHost ?? options.env?.LAN_OPS_ALLOW_REMOTE === "1";
  const authEnv = {
    ...(options.env ?? process.env),
    ...(options.adminToken ? { LAN_OPS_ADMIN_TOKEN: options.adminToken } : {}),
  };
  const auth = new AdminAuth({ dataDir, env: authEnv });
  const store = new ConfigStore({
    dataDir,
    env: options.env,
    home: options.home,
    secret: options.secret,
    monitorIntervalMs: options.monitorIntervalMs,
  });
  const deepagent = new DeepAgentStore({ dataDir, cluster: store });
  const audit = new AuditLog(dataDir);
  const batch = new BatchManager(store);
  const monitor = new Monitor({ store, autoStart: false });
  if (options.autoPoll !== false) {
    monitor.start();
  }

  async function testSiteDraft(
    siteId: string,
    body: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const existing = store.getSite(siteId);
    const endpoint = validateTestEndpoint(body.endpoint) ?? existing.endpoint;
    const tlsVerify = typeof body.tlsVerify === "boolean" ? body.tlsVerify : existing.tlsVerify;
    const timeoutMs = Math.min(
      clampInt(body.timeoutMs, existing.timeoutMs, 1_000, 600_000),
      20_000
    );
    let token: string;
    if (typeof body.token === "string" && body.token.trim() !== "") {
      token = body.token.trim();
    } else if (body.clearToken === true) {
      token = "";
    } else {
      token = store.getToken(siteId);
    }
    if (!token) {
      throw new HttpError(400, "NO_TOKEN", "未配置 admin token");
    }
    if (token.length > 8_192 || /[\r\n\u0000]/.test(token)) {
      throw new HttpError(400, "INVALID_TOKEN", "admin token 不合法");
    }
    const client = new McpClient({ endpoint, token, tlsVerify, timeoutMs });
    const started = performance.now();
    try {
      await client.initialize();
      const tools = await client.listTools();
      const systemStatus = await client.callTool("system_status", {}, { timeoutMs });
      return {
        siteId,
        serverInfo: client.serverInfo,
        protocolVersion: client.protocolVersion,
        tools: tools.map((tool) => tool.name),
        toolCount: tools.length,
        systemStatus,
        latencyMs: Math.max(0, Math.round(performance.now() - started)),
      };
    } catch (error) {
      if (error instanceof Error) {
        error.message = redactSecrets(error.message, [token]);
      }
      throw error;
    }
  }

  function requestOrigin(req: http.IncomingMessage): string {
    const host = String(req.headers.host ?? "").trim();
    if (!host) throw new HttpError(400, "INVALID_HOST", "缺少 Host 请求头");
    return `http://${host}`;
  }

  async function proxyDeepAgentStream(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    body: Record<string, unknown>
  ): Promise<void> {
    const controller = new AbortController();
    const onClose = () => controller.abort();
    req.on("close", onClose);
    res.on("close", onClose);
    try {
      const upstream = await openDeepAgentStream(deepagent, pathname, body, controller.signal);
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      const reader = upstream.body!.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done || res.writableEnded) break;
        if (value) res.write(Buffer.from(value));
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        if (res.headersSent && !res.writableEnded) {
          res.write(
            `data: ${JSON.stringify({ type: "error", message: trimError(error, 300) })}\n\n`
          );
        } else {
          throw error;
        }
      }
    } finally {
      req.off("close", onClose);
      res.off("close", onClose);
      if (!res.writableEnded) res.end();
    }
  }

  async function handleBridge(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
    siteId: string,
    toolsOnly: boolean
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "POST") {
      sendError(res, 405, "METHOD_NOT_ALLOWED", "MCP bridge 只支持 POST");
      return;
    }
    let token = "";
    try {
      token = store.getToken(siteId);
    } catch {
      token = "";
    }
    try {
      store.getSite(siteId);
      if (toolsOnly) {
        const listed = await listSiteTools(store, siteId);
        sendJson(res, 200, bridgeSuccess(listed));
        return;
      }
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, "INVALID_BODY", "请求体必须是对象");
      const args = parseArgumentsJson(
        body.arguments_json !== undefined ? body.arguments_json : body.arguments
      );
      const { tool, args: parsedArgs } = validateToolCall(body.tool, args);
      const result = await invokeTool(store, siteId, tool, parsedArgs);
      audit.record({
        siteId,
        action: "agent.mcp_bridge",
        detail: `${tool} ${summarizeArguments(parsedArgs)}`,
        ok: true,
      });
      sendJson(res, 200, bridgeSuccess(result.result));
    } catch (error) {
      const code =
        error instanceof HttpError
          ? error.code
          : error instanceof McpAuthError
            ? "100401"
            : "509001";
      const message = redactSecrets(trimError(error, 500), [token]);
      audit.record({
        siteId,
        action: "agent.mcp_bridge",
        detail: toolsOnly ? `tools error=${code}` : `call error=${code}`,
        ok: false,
      });
      sendJson(res, 200, bridgeFailure(code, message));
    }
  }

  async function handleApi(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const pathname = url.pathname;

    const bridgeMatch = /^\/api\/agent\/mcp-bridge\/([^/]+)(?:\/(tools))?$/.exec(pathname);
    if (bridgeMatch) {
      await handleBridge(
        req,
        res,
        url,
        decodeURIComponent(bridgeMatch[1]),
        bridgeMatch[2] === "tools"
      );
      return;
    }

    if (pathname === "/api/admin/session" && method === "POST") {
      const peer = normalizePeerIp(req.socket.remoteAddress);
      sendOk(res, { role: "admin", peer_ip: peer, version: APP_VERSION });
      return;
    }
    if (method !== "GET" && method !== "HEAD") {
      const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
      if (contentType && !contentType.includes("application/json")) {
        throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "请求体必须是 application/json");
      }
    }

    if (pathname === "/api/health" && method === "GET") {
      sendOk(res, {
        status: "ok",
        name: APP_NAME,
        version: APP_VERSION,
        uptimeSec: Math.round(process.uptime()),
        time: Date.now(),
      });
      return;
    }

    if (pathname === "/api/overview" && method === "GET") {
      sendOk(res, monitor.snapshot());
      return;
    }

    if (pathname === "/api/sse" && method === "GET") {
      streamSse(req, res);
      return;
    }

    if (pathname === "/api/refresh" && method === "POST") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, "INVALID_BODY", "请求体必须是对象");
      if (Array.isArray(body.ids) && body.ids.length > 0) {
        const ids = body.ids.map((id) => String(id));
        for (const id of ids) store.getSite(id);
        await Promise.all(ids.map((id) => monitor.pollSite(id, true)));
      } else {
        await monitor.pollAll();
      }
      sendOk(res, monitor.snapshot());
      return;
    }

    if (pathname === "/api/config" && method === "PUT") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, "INVALID_CONFIG", "配置必须是对象");
      store.updateAll(body);
      monitor.reschedule();
      audit.record({
        siteId: null,
        action: "config.save",
        detail: `sites=${Array.isArray(body.sites) ? body.sites.length : 0}, settings=${body.settings ? "updated" : "unchanged"}`,
        ok: true,
      });
      void monitor.pollAll();
      sendOk(res, monitor.snapshot());
      return;
    }

    if (pathname === "/api/sites/import-local" && method === "POST") {
      const body = await readJsonBody(req);
      const input = isPlainObject(body) ? body : {};
      const results = store.importLocalTokens({ ids: input.ids, overwrite: input.overwrite });
      const imported = results.filter((item) => item.imported).map((item) => item.id);
      audit.record({
        siteId: null,
        action: "config.import_local",
        detail: imported.length > 0 ? `imported=${imported.join(",")}` : "no tokens imported",
        ok: true,
      });
      if (imported.length > 0) {
        await Promise.all(imported.map((id) => monitor.pollSite(id, true)));
      }
      sendOk(res, { results, snapshot: monitor.snapshot() });
      return;
    }

    if (pathname === "/api/jobs" && method === "GET") {
      const idsParam = url.searchParams.get("ids");
      const requestedIds = idsParam
        ? idsParam
            .split(",")
            .map((id) => id.trim())
            .filter(Boolean)
        : null;
      sendOk(res, await fetchClusterJobs(store, requestedIds));
      return;
    }

    if (pathname === "/api/sites" && method === "POST") {
      const body = await readJsonBody(req);
      const site = store.addSite(body);
      audit.record({
        siteId: site.id,
        action: "site.add",
        detail: `name=${site.name}, endpoint=${site.endpoint}`,
        ok: true,
      });
      void monitor.pollSite(site.id, true);
      sendOk(res, { site, snapshot: monitor.snapshot() }, 201);
      return;
    }

    if (pathname === "/api/audit" && method === "GET") {
      const limit = clampInt(url.searchParams.get("limit"), 100, 1, 500);
      sendOk(res, { entries: audit.list(limit) });
      return;
    }

    if (pathname === "/api/batch" && method === "POST") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, "INVALID_BODY", "请求体必须是对象");
      const job = batch.start(body);
      audit.record({
        siteId: null,
        action: "batch.start",
        detail: `id=${job.id}, sites=${job.sites.map((site) => site.siteId).join(",")}, command=<${job.command.length} chars>, timeout=${job.timeoutSec}s`,
        ok: true,
      });
      sendOk(res, { job }, 201);
      return;
    }

    if (pathname === "/api/batch" && method === "GET") {
      sendOk(res, { jobs: batch.list() });
      return;
    }

    const batchMatch = /^\/api\/batch\/([^/]+)$/.exec(pathname);
    if (batchMatch && method === "GET") {
      sendOk(res, { job: batch.get(decodeURIComponent(batchMatch[1])) });
      return;
    }

    if (pathname === "/api/deepagent" && method === "GET") {
      sendOk(res, { config: deepagent.toView() });
      return;
    }

    if (pathname === "/api/deepagent" && method === "PUT") {
      const body = await readJsonBody(req);
      const config = deepagent.update(body);
      audit.record({
        siteId: null,
        action: "deepagent.config.save",
        detail: `fields=${isPlainObject(body) ? Object.keys(body).join(",") : "invalid"}`,
        ok: true,
      });
      sendOk(res, { config });
      return;
    }

    if (pathname === "/api/deepagent/test" && method === "POST") {
      const result = await testDeepAgent(deepagent);
      audit.record({
        siteId: null,
        action: "deepagent.test",
        detail: `reachable=true, ready=${result.remote && isPlainObject(result.remote) && result.remote.ready === true ? "true" : "false"}`,
        ok: true,
      });
      sendOk(res, result);
      return;
    }

    if (pathname === "/api/deepagent/remote" && method === "GET") {
      sendOk(res, await getDeepAgentRemote(deepagent));
      return;
    }

    if (pathname === "/api/deepagent/tools" && method === "GET") {
      sendOk(res, await getDeepAgentTools(deepagent));
      return;
    }

    if (pathname === "/api/deepagent/sync" && method === "POST") {
      const result = await syncDeepAgent(deepagent, store, requestOrigin(req));
      audit.record({
        siteId: null,
        action: "deepagent.sync",
        detail: `sites=${result.sites.map((site) => `${site.siteId}:${site.toolCount}`).join(",")}, tools=${result.tools.join(",")}`,
        ok: true,
      });
      sendOk(res, result);
      return;
    }

    if (pathname === "/api/deepagent/chat" && method === "POST") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, "INVALID_BODY", "请求体必须是对象");
      if (typeof body.message !== "string" || !body.message.trim()) {
        throw new HttpError(400, "INVALID_MESSAGE", "message 不能为空");
      }
      const payload = {
        message: body.message,
        threadId: typeof body.threadId === "string" ? body.threadId : "",
        workMode: typeof body.workMode === "string" ? body.workMode : "",
        reqId: typeof body.reqId === "string" ? body.reqId : "",
      };
      audit.record({
        siteId: null,
        action: "deepagent.chat",
        detail: `message=<${payload.message.length} chars>, thread=${payload.threadId || "new"}`,
        ok: true,
      });
      await proxyDeepAgentStream(req, res, "/api/agent/chat", payload);
      return;
    }

    if (pathname === "/api/deepagent/approve" && method === "POST") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, "INVALID_BODY", "请求体必须是对象");
      const threadId = typeof body.threadId === "string" ? body.threadId.trim() : "";
      if (!threadId) throw new HttpError(400, "INVALID_THREAD_ID", "缺少 threadId");
      const payload = {
        threadId,
        approve: body.approve !== false,
        decisions: Array.isArray(body.decisions) ? body.decisions : [],
      };
      audit.record({
        siteId: null,
        action: "deepagent.approve",
        detail: `thread=${threadId}, approve=${payload.approve}`,
        ok: true,
      });
      await proxyDeepAgentStream(req, res, "/api/agent/chat/approve", payload);
      return;
    }

    if (pathname === "/api/deepagent/sessions" && method === "GET") {
      const limit = clampInt(url.searchParams.get("limit"), 50, 1, 500);
      sendOk(res, await listDeepAgentSessions(deepagent, limit));
      return;
    }

    const agentSessionMatch = /^\/api\/deepagent\/sessions\/([^/]+)$/.exec(pathname);
    if (agentSessionMatch) {
      const threadId = decodeURIComponent(agentSessionMatch[1]);
      if (!JOB_ID_PATTERN.test(threadId)) {
        throw new HttpError(400, "INVALID_THREAD_ID", "threadId 不合法");
      }
      if (method === "GET") {
        sendOk(res, await getDeepAgentSession(deepagent, threadId));
        return;
      }
      if (method === "DELETE") {
        sendOk(res, await deleteDeepAgentSession(deepagent, threadId));
        return;
      }
    }

    const siteMatch = /^\/api\/sites\/([^/]+)(?:\/(.*))?$/.exec(pathname);
    if (!siteMatch) {
      throw new HttpError(404, "NOT_FOUND", `未知接口：${method} ${pathname}`);
    }
    const siteId = decodeURIComponent(siteMatch[1]);
    const rest = siteMatch[2] ?? "";
    store.getSite(siteId);

    if (rest === "" && method === "PUT") {
      const body = await readJsonBody(req);
      store.updateSite(siteId, body);
      audit.record({
        siteId,
        action: "config.save_site",
        detail: `fields=${isPlainObject(body) ? Object.keys(body).join(",") : "invalid"}`,
        ok: true,
      });
      void monitor.pollSite(siteId, true);
      sendOk(res, monitor.snapshot());
      return;
    }

    if (rest === "" && method === "DELETE") {
      store.deleteSite(siteId);
      monitor.removeSite(siteId);
      audit.record({
        siteId,
        action: "site.delete",
        detail: `removed=${siteId}`,
        ok: true,
      });
      sendOk(res, monitor.snapshot());
      return;
    }

    if (rest === "test" && method === "POST") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, "INVALID_BODY", "请求体必须是对象");
      const result = await testSiteDraft(siteId, body);
      audit.record({
        siteId,
        action: "site.test",
        detail: `ok, tools=${String(result.toolCount)}`,
        ok: true,
      });
      sendOk(res, result);
      return;
    }

    if (rest === "tools" && method === "GET") {
      sendOk(res, await listSiteTools(store, siteId));
      return;
    }

    if (rest === "call" && method === "POST") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, "INVALID_BODY", "请求体必须是对象");
      const { tool, args } = validateToolCall(body.tool, body.arguments);
      const result = await invokeTool(store, siteId, tool, args);
      audit.record({
        siteId,
        action: "site.call",
        detail: `${tool} ${summarizeArguments(args)}`,
        ok: true,
      });
      sendOk(res, result);
      return;
    }

    if (rest === "files" && method === "GET") {
      const targetPath = (url.searchParams.get("path") ?? ".").trim() || ".";
      if (targetPath.length > 1024 || targetPath.includes("\u0000")) {
        throw new HttpError(400, "INVALID_PATH", "路径不合法");
      }
      const client = clientForSite(store, siteId);
      const raw = await client.callTool("list_files", { path: targetPath });
      sendOk(res, { siteId, path: targetPath, result: raw });
      return;
    }

    if (rest === "file" && method === "GET") {
      const targetPath = (url.searchParams.get("path") ?? "").trim();
      if (!targetPath) throw new HttpError(400, "INVALID_PATH", "缺少 path 参数");
      if (targetPath.length > 1024 || targetPath.includes("\u0000")) {
        throw new HttpError(400, "INVALID_PATH", "路径不合法");
      }
      const offset = clampInt(url.searchParams.get("offset"), 0, 0, 100_000_000);
      const limit = clampInt(url.searchParams.get("limit"), 65_536, 1, 262_144);
      const client = clientForSite(store, siteId);
      const raw = await client.callTool("read_file", { path: targetPath, offset, limit });
      sendOk(res, { siteId, path: targetPath, result: raw });
      return;
    }

    if (rest === "jobs" && method === "GET") {
      const client = clientForSite(store, siteId);
      const raw = await client.callTool("list_jobs", {});
      sendOk(res, { siteId, jobs: normalizeJobs(raw) });
      return;
    }

    if (rest === "command" && method === "POST") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, "INVALID_BODY", "请求体必须是对象");
      const job = await runCommandAndWait(store, siteId, body);
      audit.record({
        siteId,
        action: "site.command",
        detail: `job=${job.id}, status=${job.status}, command=<${String(body.command).trim().length} chars>`,
        ok: job.status === "succeeded",
      });
      sendOk(res, { job });
      return;
    }

    const jobMatch = /^jobs\/([^/]+)(?:\/(cancel))?$/.exec(rest);
    if (jobMatch) {
      const jobId = decodeURIComponent(jobMatch[1]);
      if (!JOB_ID_PATTERN.test(jobId)) {
        throw new HttpError(400, "INVALID_JOB_ID", "jobId 不合法");
      }
      if (jobMatch[2] === "cancel" && method === "POST") {
        const client = clientForSite(store, siteId);
        const raw = await client.callTool("cancel_job", { job_id: jobId });
        audit.record({
          siteId,
          action: "site.job.cancel",
          detail: `job=${jobId}`,
          ok: true,
        });
        sendOk(res, { siteId, jobId, result: raw });
        return;
      }
      if (!jobMatch[2] && method === "GET") {
        const client = clientForSite(store, siteId);
        const raw = await client.callTool("get_job", { job_id: jobId });
        sendOk(res, { siteId, jobId, result: raw });
        return;
      }
    }

    throw new HttpError(404, "NOT_FOUND", `未知接口：${method} ${pathname}`);
  }

  function streamSse(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const writeSnapshot = (snapshot: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
    };
    writeSnapshot(monitor.snapshot());
    const unsubscribe = monitor.onSnapshot(writeSnapshot);
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(": ping\n\n");
    }, 15_000);
    heartbeat.unref?.();
    const cleanup = () => {
      unsubscribe();
      clearInterval(heartbeat);
    };
    req.on("close", cleanup);
    res.on("close", cleanup);
  }

  async function handleStatic(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      sendError(res, 405, "METHOD_NOT_ALLOWED", "只支持 GET");
      return;
    }
    if (url.pathname === "/mobile") {
      res.writeHead(302, { Location: `/mobile/${url.search}` });
      res.end();
      return;
    }
    const entry = STATIC_FILES[url.pathname];
    if (!entry) {
      sendError(res, 404, "NOT_FOUND", "页面不存在");
      return;
    }
    const filePath = path.join(publicDir, entry.file);
    if (!fs.existsSync(filePath)) {
      sendError(res, 404, "NOT_FOUND", "静态资源缺失");
      return;
    }
    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      "Content-Type": entry.type,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Length": content.length,
    });
    res.end(method === "HEAD" ? undefined : content);
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const hostHeader = String(req.headers.host ?? "");
        if (!allowAnyHost && (hostHeader === "" || !isLoopbackHostname(hostnameOf(hostHeader)))) {
          sendError(res, 403, "FORBIDDEN_HOST", "仅允许通过回环地址访问");
          return;
        }
        const origin = req.headers.origin;
        if (origin) {
          try {
            const originUrl = new URL(origin);
            if (!allowAnyHost && !isLoopbackHostname(originUrl.hostname)) {
              sendError(res, 403, "FORBIDDEN_ORIGIN", "跨站来源被拒绝");
              return;
            }
          } catch {
            sendError(res, 403, "FORBIDDEN_ORIGIN", "来源不合法");
            return;
          }
        }
        const url = new URL(req.url ?? "/", "http://localhost");
        if (url.pathname.startsWith("/api/")) {
          const supplied = auth.extractBearer(req.headers.authorization);
          if (url.pathname.startsWith("/api/agent/mcp-bridge/")) {
            if (!supplied || !verifyBridgeToken(deepagent, supplied)) {
              sendError(res, 401, "UNAUTHORIZED", "Bridge Token 无效", {
                "WWW-Authenticate": "Bearer",
              });
              return;
            }
          } else {
            if (!supplied) {
              sendError(res, 401, "UNAUTHORIZED", "Bearer token is required", {
                "WWW-Authenticate": "Bearer",
              });
              return;
            }
            if (!auth.verify(supplied)) {
              sendError(res, 401, "UNAUTHORIZED", "管理员 Token 无效", {
                "WWW-Authenticate": "Bearer",
              });
              return;
            }
          }
          await handleApi(req, res, url);
        } else {
          await handleStatic(req, res, url);
        }
      } catch (error) {
        if (res.headersSent) {
          if (!res.writableEnded) res.end();
          return;
        }
        if (error instanceof HttpError) {
          sendError(res, error.status, error.code, error.message);
          return;
        }
        if (error instanceof McpAuthError) {
          sendError(res, 401, error.name, error.message);
          return;
        }
        if (
          error instanceof McpTransportError ||
          error instanceof McpHttpError ||
          error instanceof McpRpcError ||
          error instanceof McpToolError
        ) {
          sendError(res, 502, error.name, trimError(error, 1000));
          return;
        }
        if (error instanceof SyntaxError) {
          sendError(res, 400, "INVALID_JSON", "请求体不是合法 JSON");
          return;
        }
        console.error(`[${APP_NAME}] ${req.method} ${req.url?.split("?")[0]}: ${trimError(error, 300)}`);
        sendError(res, 500, "INTERNAL_ERROR", `服务内部错误：${trimError(error, 300)}`);
      }
    })();
  });
  server.requestTimeout = 0;
  server.headersTimeout = 30_000;

  async function listen(
    port = Number.parseInt(process.env.PORT ?? "", 10) || 5195,
    host = process.env.HOST || "127.0.0.1"
  ): Promise<{ url: string; port: number; host: string }> {
    return new Promise((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      server.once("error", onError);
      server.listen(port, host, () => {
        server.off("error", onError);
        const address = server.address();
        const actualPort = typeof address === "object" && address ? address.port : port;
        const displayHost = host.includes(":") ? `[${host}]` : host;
        resolve({ url: `http://${displayHost}:${actualPort}`, port: actualPort, host });
      });
    });
  }

  async function close(): Promise<void> {
    monitor.stop();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  return { server, auth, store, deepagent, monitor, audit, batch, listen, close };
}

function normalizePeerIp(address: string | undefined): string {
  if (!address) return "unknown";
  if (address.startsWith("::ffff:")) return address.slice(7);
  return address;
}
