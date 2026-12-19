import http from "node:http";
import https from "node:https";
import { APP_NAME, APP_VERSION } from "./version.ts";
import { redactSecrets, trimError } from "./util.ts";

const PROTOCOL_VERSION = "2025-03-26";
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const NOTIFICATION_TIMEOUT_MS = 5_000;

export class McpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpError";
  }
}

export class McpTransportError extends McpError {
  constructor(message: string) {
    super(message);
    this.name = "McpTransportError";
  }
}

export class McpHttpError extends McpError {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "McpHttpError";
    this.status = status;
  }
}

export class McpAuthError extends McpHttpError {
  constructor(status: number) {
    super(status, `鉴权失败（HTTP ${status}），请检查 admin token`);
    this.name = "McpAuthError";
  }
}

export class McpRpcError extends McpError {
  readonly code: number;
  constructor(code: number, message: string) {
    super(`MCP 错误 ${code}: ${message}`);
    this.name = "McpRpcError";
    this.code = code;
  }
}

export class McpToolError extends McpError {
  constructor(message: string) {
    super(message);
    this.name = "McpToolError";
  }
}

export type McpClientOptions = {
  endpoint: string;
  token: string;
  tlsVerify?: boolean;
  timeoutMs?: number;
};

export type McpServerInfo = {
  name: string;
  version: string;
};

export type McpToolDefinition = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

type JsonRpcResponse = {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

const httpsAgents = new Map<boolean, https.Agent>();

function httpsAgentFor(verify: boolean): https.Agent {
  let agent = httpsAgents.get(verify);
  if (!agent) {
    agent = new https.Agent({ keepAlive: true, maxSockets: 8, rejectUnauthorized: verify });
    httpsAgents.set(verify, agent);
  }
  return agent;
}

type RawResponse = {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
};

function postJson(
  urlString: string,
  payload: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
  tlsVerify: boolean
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(urlString);
    } catch {
      reject(new McpTransportError("MCP Endpoint 不是合法 URL"));
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      reject(new McpTransportError("MCP Endpoint 只支持 http / https"));
      return;
    }
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const transport = url.protocol === "https:" ? https : http;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn();
    };
    const req = transport.request(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(body.length),
          Accept: "application/json, text/event-stream",
          ...headers,
        },
        agent: url.protocol === "https:" ? httpsAgentFor(tlsVerify) : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) {
            req.destroy(new Error(`MCP 响应超过 ${MAX_RESPONSE_BYTES} 字节上限`));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          finish(() =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks).toString("utf8"),
            })
          );
        });
        res.on("error", (error) => finish(() => reject(new McpTransportError(trimError(error)))));
      }
    );
    timer = setTimeout(() => {
      req.destroy(new Error(`请求超时（${Math.round(timeoutMs / 100) / 10}s）`));
    }, timeoutMs);
    req.on("error", (error: NodeJS.ErrnoException) => {
      const detail = error.code ? `${error.code}: ${error.message}` : error.message;
      finish(() => reject(new McpTransportError(`无法连接 ${url.origin}：${detail}`)));
    });
    req.end(body);
  });
}

function headerValue(headers: http.IncomingHttpHeaders, name: string): string | null {
  const value = headers[name.toLowerCase()];
  if (typeof value === "string" && value) return value;
  if (Array.isArray(value) && value[0]) return value[0];
  return null;
}

function parseSseFrames(body: string, requestId: number): JsonRpcResponse | null {
  const blocks = body.replace(/\r\n/g, "\n").split(/\n\n+/);
  let fallback: JsonRpcResponse | null = null;
  for (const block of blocks) {
    const dataLines = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const data = dataLines.join("\n").trim();
    if (!data || data === "[DONE]") continue;
    let parsed: JsonRpcResponse;
    try {
      parsed = JSON.parse(data) as JsonRpcResponse;
    } catch {
      continue;
    }
    if (parsed && (parsed.result !== undefined || parsed.error !== undefined)) {
      if (parsed.id === requestId) return parsed;
      if (fallback === null) fallback = parsed;
    }
  }
  return fallback;
}

function parseRpcBody(body: string, contentType: string, requestId: number): JsonRpcResponse {
  const trimmed = body.trim();
  if (!trimmed) {
    throw new McpTransportError("MCP 返回空响应");
  }
  if (contentType.includes("text/event-stream") || /^(event|data|id):/m.test(trimmed)) {
    const sse = parseSseFrames(trimmed, requestId);
    if (sse) return sse;
    if (contentType.includes("text/event-stream") || trimmed.startsWith("data:")) {
      throw new McpTransportError("MCP SSE 响应中没有匹配的 JSON-RPC 结果");
    }
  }
  try {
    return JSON.parse(trimmed) as JsonRpcResponse;
  } catch {
    throw new McpTransportError(`MCP 返回了非 JSON 响应：${trimmed.slice(0, 160)}`);
  }
}

function extractTextContent(result: Record<string, unknown>): string {
  const content = Array.isArray(result.content) ? result.content : [];
  return content
    .filter((item): item is { type: string; text: string } => {
      return (
        typeof item === "object" &&
        item !== null &&
        (item as { type?: unknown }).type === "text" &&
        typeof (item as { text?: unknown }).text === "string"
      );
    })
    .map((item) => item.text)
    .join("\n");
}

/**
 * 解析 tools/call 结果：
 * - 优先 structuredContent；
 * - 多个 content 块（如 list_jobs）分别 JSON 解析后返回数组；
 * - 单块纯文本原样返回。
 */
export function parseToolResult(result: unknown): unknown {
  if (typeof result !== "object" || result === null) return result;
  const record = result as Record<string, unknown>;
  if (record.isError === true) {
    const text = extractTextContent(record) || "MCP 工具返回错误";
    throw new McpToolError(text.slice(0, 1000));
  }
  if (Object.prototype.hasOwnProperty.call(record, "structuredContent")) {
    return record.structuredContent;
  }
  const content = Array.isArray(record.content) ? record.content : [];
  const texts = content
    .filter((item): item is { type: string; text: string } => {
      return (
        typeof item === "object" &&
        item !== null &&
        (item as { type?: unknown }).type === "text" &&
        typeof (item as { text?: unknown }).text === "string"
      );
    })
    .map((item) => item.text);
  if (texts.length === 0) return null;
  if (texts.length === 1) {
    try {
      return JSON.parse(texts[0]);
    } catch {
      return texts[0];
    }
  }
  const parsed = texts.map((text) => {
    try {
      return { ok: true as const, value: JSON.parse(text) as unknown };
    } catch {
      return { ok: false as const, value: text };
    }
  });
  if (parsed.every((item) => item.ok)) return parsed.map((item) => item.value);
  return texts.join("\n");
}

export class McpClient {
  readonly endpoint: string;
  readonly timeoutMs: number;
  private readonly token: string;
  private readonly tlsVerify: boolean;
  private nextId = 1;
  private initPromise: Promise<McpServerInfo> | null = null;
  private sessionId: string | null = null;
  serverInfo: McpServerInfo | null = null;
  protocolVersion: string | null = null;
  instructions: string | null = null;
  capabilities: Record<string, unknown> | null = null;
  tools: McpToolDefinition[] = [];

  constructor(options: McpClientOptions) {
    this.endpoint = options.endpoint;
    this.token = options.token;
    this.tlsVerify = options.tlsVerify ?? false;
    this.timeoutMs = Math.max(1_000, options.timeoutMs ?? 120_000);
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    return headers;
  }

  private async send(
    payload: Record<string, unknown>,
    timeoutMs: number,
    expectResponse: boolean
  ): Promise<JsonRpcResponse | null> {
    let response: RawResponse;
    try {
      response = await postJson(this.endpoint, payload, this.headers(), timeoutMs, this.tlsVerify);
    } catch (error) {
      if (error instanceof McpError) {
        throw new McpTransportError(redactSecrets(error.message, [this.token]));
      }
      throw error;
    }
    if (response.status === 401 || response.status === 403) {
      throw new McpAuthError(response.status);
    }
    if (response.status < 200 || response.status >= 300) {
      const snippet = response.body.replace(/\s+/g, " ").trim().slice(0, 300);
      throw new McpHttpError(
        response.status,
        `MCP HTTP ${response.status}${snippet ? `：${redactSecrets(snippet, [this.token])}` : ""}`
      );
    }
    const sessionHeader = headerValue(response.headers, "mcp-session-id");
    if (sessionHeader) this.sessionId = sessionHeader;
    if (!expectResponse) return null;
    if (response.body.trim() === "") {
      throw new McpTransportError("MCP 返回空响应");
    }
    const contentType = String(response.headers["content-type"] ?? "").toLowerCase();
    const requestId = Number(payload.id);
    const parsed = parseRpcBody(response.body, contentType, requestId);
    if (parsed.error) {
      const code = typeof parsed.error.code === "number" ? parsed.error.code : -1;
      const message = String(parsed.error.message ?? "未知错误");
      throw new McpRpcError(code, redactSecrets(message, [this.token]));
    }
    return parsed;
  }

  private async request(
    method: string,
    params: Record<string, unknown> | undefined,
    timeoutMs = this.timeoutMs
  ): Promise<unknown> {
    const id = this.nextId++;
    const payload: Record<string, unknown> = { jsonrpc: "2.0", id, method };
    if (params !== undefined) payload.params = params;
    const response = await this.send(payload, timeoutMs, true);
    return response?.result;
  }

  private async initializeInternal(): Promise<McpServerInfo> {
    const result = (await this.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: APP_NAME, version: APP_VERSION },
      },
      Math.min(this.timeoutMs, 20_000)
    )) as Record<string, unknown> | undefined;
    const infoRaw = (result?.serverInfo ?? {}) as Record<string, unknown>;
    this.serverInfo = {
      name: typeof infoRaw.name === "string" ? infoRaw.name : "MCP Server",
      version: typeof infoRaw.version === "string" ? infoRaw.version : "",
    };
    this.protocolVersion = typeof result?.protocolVersion === "string" ? result.protocolVersion : null;
    this.instructions = typeof result?.instructions === "string" ? result.instructions : null;
    this.capabilities =
      typeof result?.capabilities === "object" && result.capabilities !== null
        ? (result.capabilities as Record<string, unknown>)
        : null;
    try {
      const notification: Record<string, unknown> = {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      };
      const raw = await postJson(
        this.endpoint,
        notification,
        this.headers(),
        Math.min(this.timeoutMs, NOTIFICATION_TIMEOUT_MS),
        this.tlsVerify
      );
      const sessionHeader = headerValue(raw.headers, "mcp-session-id");
      if (sessionHeader) this.sessionId = sessionHeader;
    } catch {
      // notification 失败不阻断；真正的问题会在后续 RPC 中暴露
    }
    return this.serverInfo;
  }

  async initialize(): Promise<McpServerInfo> {
    if (!this.initPromise) {
      this.initPromise = this.initializeInternal();
    }
    return this.initPromise;
  }

  async listTools(): Promise<McpToolDefinition[]> {
    await this.initialize();
    const result = (await this.request(
      "tools/list",
      {},
      Math.min(this.timeoutMs, 30_000)
    )) as Record<string, unknown> | undefined;
    const rawTools = Array.isArray(result?.tools) ? result.tools : [];
    this.tools = rawTools
      .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
      .filter((item) => typeof item.name === "string")
      .map((item) => ({
        name: item.name as string,
        description: typeof item.description === "string" ? item.description : undefined,
        inputSchema:
          typeof item.inputSchema === "object" && item.inputSchema !== null
            ? (item.inputSchema as Record<string, unknown>)
            : undefined,
      }));
    return this.tools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown> = {},
    options: { timeoutMs?: number } = {}
  ): Promise<unknown> {
    await this.initialize();
    const result = await this.request(
      "tools/call",
      { name, arguments: args },
      options.timeoutMs ?? this.timeoutMs
    );
    return parseToolResult(result);
  }
}
