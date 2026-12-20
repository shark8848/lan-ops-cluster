import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

type JsonObject = Record<string, unknown>;

export type FakeDeepAgentOptions = {
  scopeSecret?: string;
  scopeTenant?: string;
  scopeUser?: string;
};

export type FakeDeepAgentRequest = {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: unknown;
};

export type FakeDeepAgentState = {
  ready: boolean;
  config: {
    model: JsonObject;
    work_mode: string;
    tools: {
      disabled_groups: string[];
      disabled_tools: string[];
      external: Array<JsonObject>;
    };
  };
  sources: Array<JsonObject>;
  sessions: Map<string, { threadId: string; updatedAt: string; messages: Array<JsonObject> }>;
};

export type FakeDeepAgentServer = {
  url: string;
  state: FakeDeepAgentState;
  requests: FakeDeepAgentRequest[];
  close: () => Promise<void>;
};

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function verifyScope(
  token: string,
  secret: string,
  tenant: string,
  user: string
): boolean {
  const parts = token.trim().split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const expected = crypto.createHmac("sha256", secret).update(parts[0]).digest("base64url");
  if (expected !== parts[1]) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as JsonObject;
    const now = Math.floor(Date.now() / 1000);
    return (
      payload.v === 1 &&
      payload.t === tenant &&
      payload.u === user &&
      typeof payload.iat === "number" &&
      typeof payload.exp === "number" &&
      payload.exp > now
    );
  } catch {
    return false;
  }
}

function maskSecret(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  if (value.length <= 8) return "*".repeat(value.length);
  return `${value.slice(0, 4)}******${value.slice(-4)}`;
}

export async function startFakeDeepAgent(
  options: FakeDeepAgentOptions = {}
): Promise<FakeDeepAgentServer> {
  const scopeSecret = options.scopeSecret ?? "unit-scope-secret";
  const scopeTenant = options.scopeTenant ?? "lan-ops";
  const scopeUser = options.scopeUser ?? "admin";
  const requests: FakeDeepAgentRequest[] = [];
  const state: FakeDeepAgentState = {
    ready: true,
    config: {
      model: {
        model: "remote-model",
        base_url: "http://127.0.0.1:4000/v1",
        api_key: "remote-model-secret",
        temperature: 0.1,
        max_tokens: 2048,
        extra_body: {},
        ignore_tls: false,
      },
      work_mode: "auto",
      tools: {
        disabled_groups: [],
        disabled_tools: [],
        external: [
          {
            name: "existing_external_tool",
            url: "http://127.0.0.1:9999/tool",
            method: "POST",
            params: [],
            auth_ref: "none",
            writable: false,
            timeout_seconds: 15,
            max_chars: 12000,
            enabled: true,
          },
        ],
      },
    },
    sources: [],
    sessions: new Map([
      [
        "thread-demo",
        {
          threadId: "thread-demo",
          updatedAt: "2026-12-20T00:00:00+00:00",
          messages: [{ role: "user", content: "hello", at: "2026-12-20T00:00:00+00:00" }],
        },
      ],
    ]),
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      const raw = await readBody(req);
      let body: unknown = null;
      if (raw.trim()) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = raw;
        }
      }
      const url = new URL(req.url ?? "/", "http://localhost");
      const method = (req.method ?? "GET").toUpperCase();
      requests.push({ method, path: url.pathname, headers: req.headers, body });

      if (url.pathname === "/api/agent/health" && method === "GET") {
        sendJson(res, 200, {
          status: "ok",
          data: {
            name: "deep-agent",
            version: "fake",
            ready: state.ready,
            lastError: "",
            tools: state.config.tools.external.map((item) => item.name),
          },
        });
        return;
      }

      const scopeHeader = String(req.headers["x-ikc-agent-scope"] ?? "");
      if (scopeSecret && !verifyScope(scopeHeader, scopeSecret, scopeTenant, scopeUser)) {
        sendJson(res, 401, {
          status: "error",
          errCode: "100401",
          reason: "缺少或无效的助手作用域凭据",
        });
        return;
      }

      if (url.pathname === "/api/agent/config" && method === "GET") {
        sendJson(res, 200, {
          status: "ok",
          data: {
            config: {
              model: { ...state.config.model },
              work_mode: state.config.work_mode,
              tools: structuredClone(state.config.tools),
              sources: state.sources.map((item) => ({ ...item, api_key: maskSecret(item.api_key) })),
            },
            ready: state.ready,
            lastError: "",
            workModes: ["auto", "approval", "plan"],
          },
        });
        return;
      }

      if (url.pathname === "/api/agent/config" && method === "PUT" && body && typeof body === "object") {
        const patch = body as JsonObject;
        if (patch.model && typeof patch.model === "object") {
          state.config.model = {
            ...state.config.model,
            ...(patch.model as JsonObject),
          };
        }
        if (typeof patch.work_mode === "string") state.config.work_mode = patch.work_mode;
        if (patch.tools && typeof patch.tools === "object") {
          const tools = patch.tools as JsonObject;
          state.config.tools = {
            disabled_groups: Array.isArray(tools.disabled_groups)
              ? (tools.disabled_groups as string[])
              : [],
            disabled_tools: Array.isArray(tools.disabled_tools)
              ? (tools.disabled_tools as string[])
              : [],
            external: Array.isArray(tools.external)
              ? (tools.external as Array<JsonObject>)
              : [],
          };
        }
        sendJson(res, 200, {
          status: "ok",
          data: {
            config: {
              model: { ...state.config.model },
              work_mode: state.config.work_mode,
              tools: structuredClone(state.config.tools),
            },
            ready: state.ready,
            lastError: "",
          },
        });
        return;
      }

      if (url.pathname === "/api/agent/tools" && method === "GET") {
        sendJson(res, 200, {
          status: "ok",
          data: {
            tools: state.config.tools.external.map((item) => ({
              name: item.name,
              source: "external",
            })),
            groups: [],
            totals: { registered: state.config.tools.external.length },
            ready: state.ready,
            lastError: "",
          },
        });
        return;
      }

      if (url.pathname === "/api/agent/sources" && method === "GET") {
        sendJson(res, 200, {
          status: "ok",
          data: {
            sources: state.sources.map((item) => ({
              ...item,
              api_key: maskSecret(item.api_key),
            })),
            count: state.sources.length,
          },
        });
        return;
      }

      if (url.pathname === "/api/agent/sources" && method === "POST" && body && typeof body === "object") {
        const input = body as JsonObject;
        state.sources.push({
          name: input.name,
          endpoint: input.endpoint,
          api_key: input.apiKey ?? "",
          description: input.description ?? "",
          default_kb_ids: input.defaultKbIds ?? [],
          timeout_seconds: input.timeoutSeconds ?? 60,
          enabled: input.enabled === true,
        });
        sendJson(res, 200, {
          status: "ok",
          data: { sources: state.sources.map((item) => ({ ...item, api_key: maskSecret(item.api_key) })) },
        });
        return;
      }

      const sourceMatch = /^\/api\/agent\/sources\/([^/]+)$/.exec(url.pathname);
      if (sourceMatch && method === "PUT" && body && typeof body === "object") {
        const name = decodeURIComponent(sourceMatch[1]);
        const input = body as JsonObject;
        state.sources = state.sources.map((item) =>
          item.name === name
            ? {
                name: input.name ?? name,
                endpoint: input.endpoint,
                api_key: input.apiKey ?? "",
                description: input.description ?? "",
                default_kb_ids: input.defaultKbIds ?? [],
                timeout_seconds: input.timeoutSeconds ?? 60,
                enabled: input.enabled === true,
              }
            : item
        );
        sendJson(res, 200, {
          status: "ok",
          data: { sources: state.sources.map((item) => ({ ...item, api_key: maskSecret(item.api_key) })) },
        });
        return;
      }

      if ((url.pathname === "/api/agent/chat" || url.pathname === "/api/agent/chat/approve") && method === "POST") {
        const input = body && typeof body === "object" ? (body as JsonObject) : {};
        const threadId =
          typeof input.threadId === "string" && input.threadId ? input.threadId : "thread-new";
        const frames: Array<JsonObject> = [];
        if (url.pathname.endsWith("/approve")) {
          frames.push({ type: "token", content: "approved" });
          frames.push({ type: "done", threadId, approved: input.approve !== false });
        } else {
          frames.push({ type: "token", content: "hello " });
          frames.push({ type: "tool_start", tool: "lanops_66", input: { tool: "system_status" } });
          frames.push({ type: "tool_end", tool: "lanops_66", output: "{\"ok\":true}", durationMs: 12 });
          if (String(input.message ?? "").includes("need-approval")) {
            frames.push({
              type: "tool_approval",
              threadId,
              pendingTools: [{ name: "lanops_66", args: { tool: "run_command" }, description: "write" }],
            });
          } else {
            frames.push({ type: "token", content: "world" });
            frames.push({ type: "done", threadId });
          }
        }
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        for (const frame of frames) {
          res.write(`data: ${JSON.stringify(frame)}\n\n`);
        }
        res.end();
        return;
      }

      if (url.pathname === "/api/agent/sessions" && method === "GET") {
        const sessions = [...state.sessions.values()].map((session) => ({
          threadId: session.threadId,
          updatedAt: session.updatedAt,
          messageCount: session.messages.length,
          preview: String(session.messages.at(-1)?.content ?? "").slice(0, 120),
        }));
        sendJson(res, 200, { status: "ok", data: { sessions, count: sessions.length } });
        return;
      }
      const sessionMatch = /^\/api\/agent\/sessions\/([^/]+)$/.exec(url.pathname);
      if (sessionMatch) {
        const threadId = decodeURIComponent(sessionMatch[1]);
        if (method === "GET") {
          const session =
            state.sessions.get(threadId) ?? { threadId, updatedAt: "", messages: [] };
          sendJson(res, 200, { status: "ok", data: session });
          return;
        }
        if (method === "DELETE") {
          const deleted = state.sessions.delete(threadId);
          sendJson(res, 200, { status: "ok", data: { deleted, threadId } });
          return;
        }
      }

      sendJson(res, 404, { status: "error", errCode: "100404", reason: "not found" });
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    state,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
