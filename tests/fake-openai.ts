import http from "node:http";
import type { AddressInfo } from "node:net";

type JsonObject = Record<string, unknown>;

export type FakeOpenAiRequest = {
  body: JsonObject;
  headers: http.IncomingHttpHeaders;
};

export type FakeOpenAiServer = {
  url: string;
  requests: FakeOpenAiRequest[];
  close: () => Promise<void>;
};

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function toolCallChunks(name: string, argsJson: string): string[] {
  const half = Math.max(1, Math.floor(argsJson.length / 2));
  return [
    sseChunk({
      choices: [
        {
          delta: {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "call_fake_1",
                type: "function",
                function: { name, arguments: argsJson.slice(0, half) },
              },
            ],
          },
        },
      ],
    }),
    sseChunk({
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 0, function: { arguments: argsJson.slice(half) } },
            ],
          },
        },
      ],
    }),
    sseChunk({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
    "data: [DONE]\n\n",
  ];
}

function contentChunks(text: string): string[] {
  const parts = [text.slice(0, Math.max(1, Math.floor(text.length / 2))), text.slice(Math.max(1, Math.floor(text.length / 2)))].filter(Boolean);
  return [
    ...parts.map((content) => sseChunk({ choices: [{ delta: { content } }] })),
    sseChunk({ choices: [{ delta: {}, finish_reason: "stop" }] }),
    "data: [DONE]\n\n",
  ];
}

export async function startFakeOpenAi(options: { apiKey?: string } = {}): Promise<FakeOpenAiServer> {
  const requests: FakeOpenAiRequest[] = [];
  const server = http.createServer((req, res) => {
    void (async () => {
      const raw = await readBody(req);
      let body: JsonObject = {};
      try {
        body = JSON.parse(raw) as JsonObject;
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "invalid json" } }));
        return;
      }
      requests.push({ body, headers: req.headers });
      if (options.apiKey && req.headers.authorization !== `Bearer ${options.apiKey}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "unauthorized" } }));
        return;
      }
      if (req.url !== "/v1/chat/completions" || req.method !== "POST") {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "not found" } }));
        return;
      }
      const messages = Array.isArray(body.messages) ? (body.messages as JsonObject[]) : [];
      const last = messages.at(-1) || {};
      if (body.stream !== true) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: "cmpl_fake",
            object: "chat.completion",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: "pong" },
                finish_reason: "stop",
              },
            ],
          })
        );
        return;
      }
      let chunks: string[];
      if (last.role === "tool") {
        chunks = contentChunks("done!");
      } else {
        const userText = messages
          .filter((item) => item.role === "user")
          .map((item) => String(item.content || ""))
          .join("\n");
        if (userText.includes("direct")) {
          chunks = contentChunks("direct-answer");
        } else if (userText.includes("need-approval")) {
          chunks = toolCallChunks(
            "lanops_31",
            JSON.stringify({
              tool: "run_command",
              arguments_json: JSON.stringify({
                argv: ["bash", "-lc", "hostname"],
                cwd: "/fake/workspace",
                timeout: 10,
              }),
            })
          );
        } else {
          chunks = toolCallChunks(
            "lanops_66",
            JSON.stringify({ tool: "system_status", arguments_json: "{}" })
          );
        }
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      for (const chunk of chunks) res.write(chunk);
      res.end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
