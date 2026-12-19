import test from "node:test";
import assert from "node:assert/strict";
import {
  McpAuthError,
  McpClient,
  McpToolError,
  McpTransportError,
  parseToolResult,
} from "../server/mcp-client.ts";
import { startFakeMcpServer } from "./fake-mcp.ts";

test("McpClient 完成 initialize / tools/list / tools/call 并解析 JSON 与 SSE 响应", async () => {
  const fake = await startFakeMcpServer();
  try {
    const client = new McpClient({
      endpoint: fake.url,
      token: "test-token",
      timeoutMs: 5_000,
    });
    const info = await client.initialize();
    assert.equal(info.name, "LAN Operations");
    assert.equal(info.version, "1.30.0-test");
    assert.equal(client.protocolVersion, "2025-03-26");

    const tools = await client.listTools();
    assert.ok(tools.some((tool) => tool.name === "system_status"));
    assert.ok(tools.some((tool) => tool.name === "run_command"));

    const status = (await client.callTool("system_status")) as Record<string, unknown>;
    assert.equal(status.workspace, "/fake/workspace");
    assert.equal(status.active_jobs, 2);

    const jobs = (await client.callTool("list_jobs")) as { result: unknown[] };
    assert.ok(Array.isArray(jobs.result));
    assert.equal(jobs.result.length, 3);

    const sse = await client.callTool("echo_sse");
    assert.deepEqual(sse, { sse: true });

    const file = (await client.callTool("read_file", { path: "a.md" })) as Record<string, unknown>;
    assert.equal(file.content, "hello from fake\n");

    await assert.rejects(
      () => client.callTool("failing_tool"),
      (error: unknown) => error instanceof McpToolError && error.message.includes("工具失败示例")
    );

    const initialized = fake.calls.find((call) => call.method === "notifications/initialized");
    assert.ok(initialized, "应发送 notifications/initialized");
    assert.equal(initialized?.headers.authorization, "Bearer test-token");
  } finally {
    await fake.close();
  }
});

test("McpClient 正确携带服务端返回的 Mcp-Session-Id", async () => {
  const fake = await startFakeMcpServer({ session: true });
  try {
    const client = new McpClient({ endpoint: fake.url, token: "test-token", timeoutMs: 5_000 });
    await client.initialize();
    const tools = await client.listTools();
    assert.ok(tools.length > 0);
    const notification = fake.calls.find((call) => call.method === "notifications/initialized");
    const toolsList = fake.calls.find((call) => call.method === "tools/list");
    assert.equal(notification?.headers["mcp-session-id"], "sess-abc");
    assert.equal(toolsList?.headers["mcp-session-id"], "sess-abc");
  } finally {
    await fake.close();
  }
});

test("McpClient 对 401 抛出鉴权错误且不泄露 token", async () => {
  const fake = await startFakeMcpServer();
  try {
    const client = new McpClient({
      endpoint: fake.url,
      token: "wrong-secret-token",
      timeoutMs: 5_000,
    });
    await assert.rejects(
      () => client.initialize(),
      (error: unknown) =>
        error instanceof McpAuthError &&
        error.status === 401 &&
        !error.message.includes("wrong-secret-token")
    );
  } finally {
    await fake.close();
  }
});

test("McpClient 超时与不可达抛出传输错误", async () => {
  const fake = await startFakeMcpServer();
  try {
    const client = new McpClient({ endpoint: fake.url, token: "test-token", timeoutMs: 500 });
    await client.initialize();
    await assert.rejects(
      () => client.callTool("slow_tool", {}, { timeoutMs: 150 }),
      (error: unknown) => error instanceof McpTransportError
    );
  } finally {
    await fake.close();
  }

  const dead = new McpClient({
    endpoint: "http://127.0.0.1:1/mcp",
    token: "test-token",
    timeoutMs: 1_000,
  });
  await assert.rejects(
    () => dead.initialize(),
    (error: unknown) => error instanceof McpTransportError && error.message.includes("无法连接")
  );
});

test("parseToolResult 处理 structuredContent、多文本块、错误与普通文本", () => {
  assert.deepEqual(parseToolResult({ structuredContent: { ok: true }, isError: false }), { ok: true });
  assert.deepEqual(
    parseToolResult({
      content: [
        { type: "text", text: '{"id":"a"}' },
        { type: "text", text: '{"id":"b"}' },
      ],
    }),
    [{ id: "a" }, { id: "b" }]
  );
  assert.equal(parseToolResult({ content: [{ type: "text", text: "plain output" }] }), "plain output");
  assert.throws(
    () => parseToolResult({ isError: true, content: [{ type: "text", text: "boom" }] }),
    McpToolError
  );
});
