import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../server/app.ts";
import { issueAgentScopeToken } from "../server/deepagent.ts";
import { startFakeDeepAgent } from "./fake-deepagent.ts";
import { startFakeMcpServer } from "./fake-mcp.ts";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ADMIN_TOKEN = "deepagent-test-admin-token";
const SITE_TOKEN = "site-66-deepagent-token";
const SCOPE_SECRET = "unit-scope-secret";
const MODEL_KEY = "sk-model-secret-key";

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

type HttpResult = { status: number; body: any; text: string; headers: Headers };

async function request(
  baseUrl: string,
  route: string,
  options: { method?: string; body?: unknown; auth?: string | null } = {}
): Promise<HttpResult> {
  const auth = options.auth === undefined ? ADMIN_TOKEN : options.auth;
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method ?? "GET",
    headers: {
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // SSE / text response
  }
  return { status: response.status, body, text, headers: response.headers };
}

test("issueAgentScopeToken 与 deep-agent Python 签发结果一致", () => {
  const token = issueAgentScopeToken("tenant-a", "user-b", "scope-secret", 1_700_000_000_000);
  assert.equal(
    token,
    "eyJ2IjoxLCJ0IjoidGVuYW50LWEiLCJ1IjoidXNlci1iIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjE3MDAwMDA2MDB9.Chb4z-3UG05mDZe2kDDersUn9gjbqFtenczKEonOtLA"
  );
});

test("DeepAgent 配置、模型参数、MCP 同步、bridge 与 SSE 对话代理", async () => {
  const dataDir = tempDir("lan-ops-deepagent-data-");
  const home = tempDir("lan-ops-deepagent-home-");
  const fakeMcp = await startFakeMcpServer({ token: SITE_TOKEN, version: "1.31.0-agent" });
  const fakeAgent = await startFakeDeepAgent({
    scopeSecret: SCOPE_SECRET,
    scopeTenant: "tenant-lab",
    scopeUser: "ops-user",
  });
  const app = createApp({
    dataDir,
    env: {} as NodeJS.ProcessEnv,
    home,
    secret: "deepagent-integration-secret",
    autoPoll: false,
    publicDir: path.join(PROJECT_ROOT, "public"),
    adminToken: ADMIN_TOKEN,
  });
  let baseUrl = "";
  try {
    const started = await app.listen(0, "127.0.0.1");
    baseUrl = started.url;

    await request(baseUrl, "/api/config", {
      method: "PUT",
      body: {
        sites: [
          { id: "19", enabled: false },
          { id: "147", enabled: false },
          { id: "31", enabled: false },
          { id: "37", enabled: false },
          {
            id: "66",
            endpoint: fakeMcp.url,
            workspace: "/fake/workspace",
            timeoutMs: 5_000,
            token: SITE_TOKEN,
            enabled: true,
          },
        ],
      },
    });

    const initial = await request(baseUrl, "/api/deepagent");
    assert.equal(initial.status, 200);
    assert.equal(initial.body.data.config.hasBridgeToken, true);
    assert.equal(initial.body.data.config.baseUrl, "");
    const rawDeepFile = fs.readFileSync(path.join(dataDir, "deepagent.json"), "utf8");
    assert.match(rawDeepFile, /"bridgeTokenEncrypted": "v1\./);
    assert.equal(fs.statSync(path.join(dataDir, "deepagent.json")).mode & 0o777, 0o600);

    const saved = await request(baseUrl, "/api/deepagent", {
      method: "PUT",
      body: {
        enabled: true,
        baseUrl: `${fakeAgent.url}/`,
        scopeTenant: "tenant-lab",
        scopeUser: "ops-user",
        scopeSecret: SCOPE_SECRET,
        grantToken: "grant-secret-value",
        linkedSiteIds: ["66"],
        workMode: "approval",
        model: {
          model: "qwen-test",
          baseUrl: "http://127.0.0.1:4000/v1",
          apiKey: MODEL_KEY,
          temperature: 0.2,
          maxTokens: 4096,
          extraBody: { enable_thinking: false },
          ignoreTls: true,
        },
      },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.data.config.baseUrl, fakeAgent.url);
    assert.equal(saved.body.data.config.hasScopeSecret, true);
    assert.equal(saved.body.data.config.hasGrantToken, true);
    assert.equal(saved.body.data.config.model.hasApiKey, true);
    assert.equal(saved.body.data.config.model.model, "qwen-test");
    assert.equal(saved.text.includes(SCOPE_SECRET), false);
    assert.equal(saved.text.includes(MODEL_KEY), false);
    assert.equal(saved.text.includes("grant-secret-value"), false);
    const rawAfter = fs.readFileSync(path.join(dataDir, "deepagent.json"), "utf8");
    for (const secret of [SCOPE_SECRET, MODEL_KEY, "grant-secret-value"]) {
      assert.equal(rawAfter.includes(secret), false);
    }

    assert.throws(
      () => app.deepagent.update({ linkedSiteIds: ["does-not-exist"] }),
      /未知站点/
    );
    assert.throws(
      () => app.deepagent.update({ model: { temperature: 3 } }),
      /temperature/
    );
    assert.throws(
      () => app.deepagent.update({ model: { extraBody: [1, 2] } }),
      /extraBody/
    );

    const tested = await request(baseUrl, "/api/deepagent/test", { method: "POST", body: {} });
    assert.equal(tested.status, 200);
    assert.equal(tested.body.data.reachable, true);
    assert.equal(tested.body.data.scopeConfigured, true);
    assert.equal(tested.body.data.remote.ready, true);
    assert.equal(tested.body.data.remote.model.model, "remote-model");

    const remote = await request(baseUrl, "/api/deepagent/remote");
    assert.equal(remote.status, 200);
    assert.equal(remote.body.data.config.model.model, "remote-model");
    assert.equal(remote.text.includes(MODEL_KEY), false);

    const synced = await request(baseUrl, "/api/deepagent/sync", { method: "POST", body: {} });
    assert.equal(synced.status, 200);
    assert.equal(synced.body.data.bridgeBaseUrl, baseUrl);
    assert.equal(synced.body.data.bridgeSource.name, "lan-ops-bridge");
    assert.equal(synced.body.data.bridgeSource.action, "created");
    assert.deepEqual(synced.body.data.tools, ["lanops_66", "lanops_66_tools"]);
    assert.deepEqual(synced.body.data.sites, [
      { siteId: "66", name: "站点 66", ok: true, toolCount: 13, error: null },
    ]);
    assert.equal(synced.body.data.ready, true);

    const bridgeSource = fakeAgent.state.sources.find((item) => item.name === "lan-ops-bridge");
    assert.ok(bridgeSource);
    assert.equal(bridgeSource.endpoint, baseUrl);
    assert.equal(bridgeSource.enabled, false);
    const bridgeToken = String(bridgeSource.api_key);
    assert.ok(bridgeToken.length >= 20);
    assert.notEqual(bridgeToken, ADMIN_TOKEN);
    assert.notEqual(bridgeToken, SITE_TOKEN);
    assert.equal(synced.text.includes(bridgeToken), false);

    const external = fakeAgent.state.config.tools.external;
    assert.ok(external.some((item) => item.name === "existing_external_tool"));
    const callTool = external.find((item) => item.name === "lanops_66");
    const toolsTool = external.find((item) => item.name === "lanops_66_tools");
    assert.ok(callTool);
    assert.ok(toolsTool);
    assert.equal(callTool.url, `${baseUrl}/api/agent/mcp-bridge/66`);
    assert.equal(callTool.auth_ref, "source:lan-ops-bridge");
    assert.equal(callTool.writable, true);
    assert.equal(callTool.method, "POST");
    assert.equal(toolsTool.writable, false);
    assert.equal(toolsTool.url, `${baseUrl}/api/agent/mcp-bridge/66/tools`);
    const params = callTool.params as Array<Record<string, unknown>>;
    assert.deepEqual(
      params.map((item) => item.name),
      ["tool", "arguments_json"]
    );

    assert.equal(fakeAgent.state.config.model.model, "qwen-test");
    assert.equal(fakeAgent.state.config.model.base_url, "http://127.0.0.1:4000/v1");
    assert.equal(fakeAgent.state.config.model.api_key, MODEL_KEY);
    assert.equal(fakeAgent.state.config.model.temperature, 0.2);
    assert.equal(fakeAgent.state.config.model.max_tokens, 4096);
    assert.deepEqual(fakeAgent.state.config.model.extra_body, { enable_thinking: false });
    assert.equal(fakeAgent.state.config.model.ignore_tls, true);
    assert.equal(fakeAgent.state.config.work_mode, "approval");

    // 再同步一次应走 source 更新而不是重复创建，且保留其它外部工具。
    const resynced = await request(baseUrl, "/api/deepagent/sync", { method: "POST", body: {} });
    assert.equal(resynced.status, 200);
    assert.equal(resynced.body.data.bridgeSource.action, "updated");
    assert.equal(fakeAgent.state.sources.filter((item) => item.name === "lan-ops-bridge").length, 1);
    assert.equal(
      fakeAgent.state.config.tools.external.filter((item) => item.name === "existing_external_tool")
        .length,
      1
    );
    assert.equal(
      fakeAgent.state.config.tools.external.filter((item) => String(item.name).startsWith("lanops_"))
        .length,
      2
    );

    // bridge 鉴权：错误 token 被拒；bridge token 可调用 MCP 工具与列工具。
    const badBridge = await request(baseUrl, "/api/agent/mcp-bridge/66", {
      method: "POST",
      auth: ADMIN_TOKEN,
      body: { tool: "system_status", arguments_json: "{}" },
    });
    assert.equal(badBridge.status, 401);

    const bridgeCall = await request(baseUrl, "/api/agent/mcp-bridge/66", {
      method: "POST",
      auth: bridgeToken,
      body: { tool: "system_status", arguments_json: "{}" },
    });
    assert.equal(bridgeCall.status, 200);
    assert.equal(bridgeCall.body.errCode, "000000");
    assert.equal(bridgeCall.body.data.workspace, "/fake/workspace");
    assert.equal(bridgeCall.text.includes(SITE_TOKEN), false);

    const bridgeList = await request(baseUrl, "/api/agent/mcp-bridge/66/tools", {
      method: "POST",
      auth: bridgeToken,
      body: {},
    });
    assert.equal(bridgeList.status, 200);
    assert.equal(bridgeList.body.errCode, "000000");
    assert.equal(bridgeList.body.data.tools.length, 13);
    assert.ok(bridgeList.body.data.tools.some((item: any) => item.name === "system_status"));

    const badArgs = await request(baseUrl, "/api/agent/mcp-bridge/66", {
      method: "POST",
      auth: bridgeToken,
      body: { tool: "system_status", arguments_json: "{not-json" },
    });
    assert.equal(badArgs.status, 200);
    assert.equal(badArgs.body.ok, false);
    assert.equal(badArgs.body.errCode, "INVALID_ARGS");

    const bridgeWrite = await request(baseUrl, "/api/agent/mcp-bridge/66", {
      method: "POST",
      auth: bridgeToken,
      body: {
        tool: "write_file",
        arguments_json: JSON.stringify({
          path: "/fake/workspace/agent.txt",
          content: "agent-secret-body",
        }),
      },
    });
    assert.equal(bridgeWrite.body.errCode, "000000");
    assert.equal(bridgeWrite.body.data.ok, true);

    // SSE 对话代理：作用域头由控制台按 scopeSecret 动态签发，grant 透传。
    const chat = await request(baseUrl, "/api/deepagent/chat", {
      method: "POST",
      body: { message: "检查站点 66", threadId: "thread-chat-1" },
    });
    assert.equal(chat.status, 200);
    assert.match(String(chat.headers.get("content-type")), /text\/event-stream/);
    assert.match(chat.text, /"type":"token"/);
    assert.match(chat.text, /"type":"tool_start"/);
    assert.match(chat.text, /"type":"done"/);
    const chatRecord = fakeAgent.requests.find(
      (item) => item.path === "/api/agent/chat" && item.method === "POST"
    );
    assert.ok(chatRecord);
    assert.equal(chatRecord.headers["x-ikc-agent-grant"], "grant-secret-value");
    assert.ok(chatRecord.headers["x-ikc-agent-scope"]);
    assert.equal((chatRecord.body as any).message, "检查站点 66");

    const approval = await request(baseUrl, "/api/deepagent/chat", {
      method: "POST",
      body: { message: "need-approval", threadId: "thread-chat-2" },
    });
    assert.equal(approval.status, 200);
    assert.match(approval.text, /"type":"tool_approval"/);
    assert.match(approval.text, /pendingTools/);

    const approved = await request(baseUrl, "/api/deepagent/approve", {
      method: "POST",
      body: { threadId: "thread-chat-2", approve: true },
    });
    assert.equal(approved.status, 200);
    assert.match(approved.text, /"approved":true/);

    const sessions = await request(baseUrl, "/api/deepagent/sessions");
    assert.equal(sessions.status, 200);
    assert.equal(sessions.body.data.sessions[0].threadId, "thread-demo");
    const session = await request(baseUrl, "/api/deepagent/sessions/thread-demo");
    assert.equal(session.status, 200);
    assert.equal(session.body.data.messages[0].content, "hello");
    const deleted = await request(baseUrl, "/api/deepagent/sessions/thread-demo", {
      method: "DELETE",
    });
    assert.equal(deleted.body.data.deleted, true);

    const audit = await request(baseUrl, "/api/audit?limit=200");
    const actions = (audit.body.data.entries as Array<Record<string, unknown>>).map(
      (entry) => entry.action
    );
    assert.ok(actions.includes("deepagent.config.save"));
    assert.ok(actions.includes("deepagent.test"));
    assert.ok(actions.includes("deepagent.sync"));
    assert.ok(actions.includes("agent.mcp_bridge"));
    assert.ok(actions.includes("deepagent.chat"));
    assert.ok(actions.includes("deepagent.approve"));
    assert.equal(audit.text.includes(SITE_TOKEN), false);
    assert.equal(audit.text.includes(MODEL_KEY), false);
    assert.equal(audit.text.includes("agent-secret-body"), false);

    // 移动端静态入口
    const mobile = await fetch(`${baseUrl}/mobile/`);
    assert.equal(mobile.status, 200);
    assert.match(await mobile.text(), /LAN Ops/);
    const mobileJs = await fetch(`${baseUrl}/mobile/app.js`);
    assert.equal(mobileJs.status, 200);
    const mobileJsText = await mobileJs.text();
    assert.match(mobileJsText, /\/api\/deepagent\/sync/);
    assert.match(mobileJsText, /\/api\/deepagent\/chat/);
    const mobileCss = await fetch(`${baseUrl}/mobile/styles.css`);
    assert.equal(mobileCss.status, 200);
    const mobileRedirect = await fetch(`${baseUrl}/mobile`, { redirect: "manual" });
    assert.equal(mobileRedirect.status, 302);
    assert.equal(mobileRedirect.headers.get("location"), "/mobile/");
    const localBackendJs = await fetch(`${baseUrl}/mobile/local-backend.js`);
    assert.equal(localBackendJs.status, 200);
    assert.match(await localBackendJs.text(), /LanOpsLocalBackend/);
    const localBootJs = await fetch(`${baseUrl}/mobile/local-boot.js`);
    assert.equal(localBootJs.status, 200);
    assert.match(await localBootJs.text(), /LanOpsNative/);
    assert.ok(
      fs.existsSync(
        path.join(PROJECT_ROOT, "android/app/src/main/java/com/ikc/lanops/MainActivity.java")
      )
    );
    assert.ok(
      fs.existsSync(
        path.join(PROJECT_ROOT, "android/app/src/main/java/com/ikc/lanops/NativeBridge.java")
      )
    );
    assert.ok(
      fs.existsSync(path.join(PROJECT_ROOT, "android/app/src/main/AndroidManifest.xml"))
    );
  } finally {
    await app.close();
    await fakeMcp.close();
    await fakeAgent.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("DeepAgent 未配置与上游错误的响应归因", async () => {
  const dataDir = tempDir("lan-ops-deepagent-err-");
  const home = tempDir("lan-ops-deepagent-err-home-");
  const app = createApp({
    dataDir,
    env: {} as NodeJS.ProcessEnv,
    home,
    secret: "deepagent-error-secret",
    autoPoll: false,
    publicDir: path.join(PROJECT_ROOT, "public"),
    adminToken: ADMIN_TOKEN,
  });
  let baseUrl = "";
  try {
    const started = await app.listen(0, "127.0.0.1");
    baseUrl = started.url;

    const missingBase = await request(baseUrl, "/api/deepagent/test", {
      method: "POST",
      body: {},
    });
    assert.equal(missingBase.status, 400);
    assert.equal(missingBase.body.error.code, "DEEPAGENT_NOT_CONFIGURED");

    await request(baseUrl, "/api/deepagent", {
      method: "PUT",
      body: { baseUrl: "http://127.0.0.1:1" },
    });
    const unreachable = await request(baseUrl, "/api/deepagent/test", {
      method: "POST",
      body: {},
    });
    assert.equal(unreachable.status, 502);
    assert.equal(unreachable.body.error.code, "DEEPAGENT_UNREACHABLE");

    // 上游 401 不得透传为控制台 401（否则移动端会被误登出）。
    const fakeAgent = await startFakeDeepAgent({ scopeSecret: "another-secret" });
    try {
      await request(baseUrl, "/api/deepagent", {
        method: "PUT",
        body: {
          baseUrl: fakeAgent.url,
          scopeTenant: "lan-ops",
          scopeUser: "admin",
          scopeSecret: SCOPE_SECRET,
        },
      });
      const wrongScope = await request(baseUrl, "/api/deepagent/remote");
      assert.equal(wrongScope.status, 502);
      assert.equal(wrongScope.body.error.code, "DEEPAGENT_ERROR");
      assert.match(wrongScope.body.error.message, /100401/);
    } finally {
      await fakeAgent.close();
    }
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});
