import http from "node:http";
import type { AddressInfo } from "node:net";

type JsonObject = Record<string, unknown>;

export type FakeMcpOptions = {
  token?: string;
  session?: boolean;
  version?: string;
  workspace?: string;
};

export type RecordedCall = {
  method: string;
  headers: http.IncomingHttpHeaders;
  payload: JsonObject;
};

export type FakeJob = {
  id: string;
  created: number;
  status: string;
  exit_code: number | null;
  output: string;
  truncated: boolean;
  error: string | null;
  command: string;
  polls: number;
};

export type FakeMcpServer = {
  url: string;
  calls: RecordedCall[];
  jobs: Map<string, FakeJob>;
  close: () => Promise<void>;
};

const TOOLS = [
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
  "echo_sse",
  "failing_tool",
  "slow_tool",
];

function sendJson(res: http.ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
    ...extraHeaders,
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

export async function startFakeMcpServer(options: FakeMcpOptions = {}): Promise<FakeMcpServer> {
  const token = options.token ?? "test-token";
  const version = options.version ?? "1.30.0-test";
  const workspace = options.workspace ?? "/fake/workspace";
  const calls: RecordedCall[] = [];
  const jobs = new Map<string, FakeJob>();
  let seq = 0;

  const server = http.createServer((req, res) => {
    void (async () => {
      const raw = await readBody(req);
      let payload: JsonObject = {};
      try {
        payload = JSON.parse(raw) as JsonObject;
      } catch {
        sendJson(res, 400, { error: "invalid json" });
        return;
      }
      const method = typeof payload.method === "string" ? payload.method : "";
      calls.push({ method, headers: req.headers, payload });
      if (req.headers.authorization !== `Bearer ${token}`) {
        sendJson(res, 401, { error: "unauthorized" });
        return;
      }
      if (method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }
      if (options.session && method !== "initialize" && req.headers["mcp-session-id"] !== "sess-abc") {
        sendJson(res, 400, { error: "missing session" });
        return;
      }
      const id = payload.id ?? null;
      const result = (value: unknown) => ({ jsonrpc: "2.0", id, result: value });
      const extraHeaders: Record<string, string> = {};
      if (method === "initialize") {
        if (options.session) extraHeaders["Mcp-Session-Id"] = "sess-abc";
        sendJson(
          res,
          200,
          result({
            protocolVersion: "2025-03-26",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "LAN Operations", version },
            instructions: "fake server for tests",
          }),
          extraHeaders
        );
        return;
      }
      if (method === "tools/list") {
        sendJson(
          res,
          200,
          result({
            tools: TOOLS.map((name) => ({
              name,
              description: `${name} description`,
              inputSchema: { type: "object", properties: {} },
            })),
          })
        );
        return;
      }
      if (method !== "tools/call") {
        sendJson(res, 200, { jsonrpc: "2.0", id, error: { code: -32601, message: `unknown method ${method}` } });
        return;
      }
      const params = (payload.params ?? {}) as JsonObject;
      const toolName = String(params.name ?? "");
      const args = (params.arguments ?? {}) as JsonObject;
      if (toolName === "slow_tool") {
        return;
      }
      if (toolName === "echo_sse") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const frame = {
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: '{"sse":true}' }] },
        };
        res.end(`event: message\ndata: ${JSON.stringify(frame)}\n\n`);
        return;
      }
      if (toolName === "system_status") {
        sendJson(
          res,
          200,
          result({
            structuredContent: {
              pid: 1234,
              uid: 1000,
              load_average: [0.5, 0.4, 0.3],
              disk_free_bytes: 100 * 1024 ** 3,
              workspace,
              exec_enabled: true,
              files_write_enabled: true,
              deploy_enabled: true,
              active_jobs: 2,
            },
            isError: false,
          })
        );
        return;
      }
      if (toolName === "list_files") {
        sendJson(
          res,
          200,
          result({
            structuredContent: {
              path: String(args.path ?? "."),
              entries: [
                { name: "work", directory: true, symlink: false },
                { name: "README.md", directory: false, symlink: false },
              ],
            },
            isError: false,
          })
        );
        return;
      }
      if (toolName === "read_file") {
        const path = String(args.path ?? "");
        if (path.includes("missing")) {
          sendJson(res, 200, result({ isError: true, content: [{ type: "text", text: `file not found: ${path}` }] }));
          return;
        }
        sendJson(
          res,
          200,
          result({
            structuredContent: { path, content: "hello from fake\n", size: 16, truncated: false },
            isError: false,
          })
        );
        return;
      }
      if (toolName === "list_jobs") {
        const a = { id: "job_a", created: Date.now() / 1000, status: "succeeded", exit_code: 0 };
        const b = { id: "job_b", created: Date.now() / 1000, status: "failed", exit_code: 1 };
        const c = { id: "job_c", created: Date.now() / 1000, status: "running", exit_code: null };
        const jobsList = [a, b, c];
        sendJson(
          res,
          200,
          result({
            structuredContent: { result: jobsList },
            content: jobsList.map((job) => ({ type: "text", text: JSON.stringify(job) })),
            isError: false,
          })
        );
        return;
      }
      if (toolName === "run_command") {
        seq += 1;
        const job: FakeJob = {
          id: `job_${seq}`,
          created: Date.now() / 1000,
          status: "queued",
          exit_code: null,
          output: "",
          truncated: false,
          error: null,
          command: String(
            Array.isArray(args.argv) && args.argv.length > 0
              ? args.argv[args.argv.length - 1]
              : args.command ?? ""
          ),
          polls: 0,
        };
        jobs.set(job.id, job);
        sendJson(
          res,
          200,
          result({
            structuredContent: { id: job.id, status: job.status, exit_code: null, output: "" },
            isError: false,
          })
        );
        return;
      }
      if (toolName === "get_job") {
        const jobId = String(args.job_id ?? "");
        const job = jobs.get(jobId);
        if (!job) {
          sendJson(res, 200, result({ isError: true, content: [{ type: "text", text: `unknown job ${jobId}` }] }));
          return;
        }
        if (job.status === "queued" || job.status === "running") {
          job.polls += 1;
          if (job.polls >= 1) {
            job.status = "succeeded";
            job.exit_code = 0;
            job.output = `fake-output:${job.command}\n`;
          }
        }
        sendJson(
          res,
          200,
          result({
            structuredContent: {
              id: job.id,
              created: job.created,
              status: job.status,
              exit_code: job.exit_code,
              output: job.output,
              truncated: job.truncated,
              error: job.error,
            },
            isError: false,
          })
        );
        return;
      }
      if (toolName === "cancel_job") {
        const jobId = String(args.job_id ?? "");
        const job = jobs.get(jobId);
        if (job) job.status = "cancelled";
        sendJson(res, 200, result({ structuredContent: { id: jobId, status: "cancelled" }, isError: false }));
        return;
      }
      if (toolName === "write_file") {
        sendJson(res, 200, result({ structuredContent: { ok: true, path: String(args.path ?? "") }, isError: false }));
        return;
      }
      if (toolName === "stage_release" || toolName === "activate_release") {
        sendJson(res, 200, result({ structuredContent: { ok: true, tool: toolName }, isError: false }));
        return;
      }
      if (toolName === "failing_tool") {
        sendJson(res, 200, result({ isError: true, content: [{ type: "text", text: "工具失败示例" }] }));
        return;
      }
      sendJson(res, 200, result({ isError: true, content: [{ type: "text", text: `unknown tool ${toolName}` }] }));
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    calls,
    jobs,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
