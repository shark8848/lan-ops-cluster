import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { startFakeMcpServer } from "./fake-mcp.ts";
import { startFakeOpenAi } from "./fake-openai.ts";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 本机内核是浏览器经典脚本（无 ESM export），测试时在全局作用域执行并读取挂载对象。
const backendCode = fs.readFileSync(
  path.join(PROJECT_ROOT, "public/mobile/local-backend.js"),
  "utf8"
);
(0, eval)(backendCode);
const backendFactory = (globalThis as any).LanOpsLocalBackend as {
  create: (options: any) => any;
  siteToolPrefix: (siteId: string) => string;
};

function createStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

function createCryptoAdapter() {
  return {
    seal: (value: string) => `enc:${Buffer.from(value, "utf8").toString("base64")}`,
    unseal: (cipher: string) => {
      if (!cipher.startsWith("enc:")) throw new Error("bad cipher");
      return Buffer.from(cipher.slice(4), "base64").toString("utf8");
    },
  };
}

test("导入按 ID 合并站点和模型，凭证加密，错误输入不产生部分修改", async () => {
  const storage = createStorage();
  const backend = backendFactory.create({ storage, crypto: createCryptoAdapter(), net: createNetAdapter() });
  const imported = await call(backend, "POST", "/api/config/import", {
    version: 1,
    cluster: { settings: { monitorIntervalMs: 60000 }, sites: [
      { id: "31", token: "import-site-secret", enabled: false },
      { id: "imported", name: "Imported node", endpoint: "https://example.test/mcp",
        workspace: "/work", timeoutMs: 5000, token: "new-site-secret", tlsVerify: true, enabled: false },
    ] },
    deepAgent: { maxTurns: 22, workMode: "approval", linkedSiteIds: ["imported"],
      model: { model: "test", baseUrl: "https://model.test/v1", apiKey: "model-import-secret",
        temperature: 0.2, maxTokens: 1024, ignoreTls: false, extraBody: { enable_thinking: false } } },
  });
  assert.equal(imported.status, 200);
  assert.equal(imported.body.data.config.maxTurns, 22);
  assert.equal(imported.body.data.config.model.hasApiKey, true);
  const node = imported.body.data.snapshot.sites.find((site: { id: string }) => site.id === "imported");
  assert.equal(node.workspace, "/work");
  assert.equal(node.tlsVerify, true);
  assert.equal(node.timeoutMs, 5000);
  assert.equal(imported.body.data.snapshot.settings.monitorIntervalMs, 60000);
  assert.equal(JSON.stringify([...storage.map]).includes("import-secret"), false);
  assert.equal(JSON.stringify([...storage.map]).includes("site-secret"), false);

  const merged = await call(backend, "POST", "/api/config/import", {
    version: 1, cluster: { sites: [{ id: "31", name: "Updated" }] },
    deepAgent: { model: { temperature: 0.5 } },
  });
  assert.equal(merged.status, 200);
  assert.equal(merged.body.data.snapshot.sites.find((site: { id: string }) => site.id === "31").hasToken, true);
  assert.equal(merged.body.data.config.model.hasApiKey, true);
  assert.equal(merged.body.data.config.model.model, "test");
  const before = new Map(storage.map);
  for (const body of [
    { version: 1, cluster: { sites: [{ id: "31", name: "Must not save" }] }, deepAgent: { maxTurns: 0 } },
    { version: 1, cluster: { sites: [{ id: "31" }, { id: "31" }] } },
    { version: 1, deepAgent: { model: { apiKeyEncrypted: "foreign-cipher" } } },
    { version: 1, deepAgent: { linkedSiteIds: ["unknown"] } },
    { version: 1, cluster: { sites: [{ id: "no-token", endpoint: "https://example.test", workspace: "/" }] } },
  ]) {
    const invalid = await call(backend, "POST", "/api/config/import", body);
    assert.equal(invalid.status, 400);
    assert.deepEqual(storage.map, before);
  }
  let failOnce = true;
  const write = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === "lanops.deepagent.v1" && failOnce) {
      failOnce = false;
      throw new Error("disk full");
    }
    write(key, value);
  };
  const failed = await call(backend, "POST", "/api/config/import", {
    version: 1, cluster: { sites: [{ id: "31", name: "Must roll back" }] },
    deepAgent: { maxTurns: 30 },
  });
  assert.equal(failed.status, 500);
  assert.deepEqual(storage.map, before);
  const restored = await call(backend, "GET", "/api/deepagent");
  assert.equal(restored.body.data.config.maxTurns, 22);
});

function createMemoryAgent(options: { toolTurns?: number; summaryFailure?: boolean } = {}) {
  const storage = createStorage();
  let turns = 0;
  let summaries = 0;
  let lastMessages: Array<{ role: string; content: string; tool_call_id?: string; tool_calls?: Array<{ id: string }> }> = [];
  const backend = backendFactory.create({
    storage,
    crypto: createCryptoAdapter(),
    net: {
      async request(opts: { body: string }) {
        const request = JSON.parse(opts.body);
        const summarizing = request.messages[0].content.startsWith("你是会话记忆压缩器");
        if (summarizing) summaries++;
        else { turns++; lastMessages = request.messages; }
        if (summarizing && options.summaryFailure) return { status: 503, body: "summary unavailable" };
        const message = !summarizing && turns <= (options.toolTurns || 0)
          ? { content: "", tool_calls: [{ id: `c${turns}`, type: "function",
            function: { name: "unknown_tool", arguments: "{}" } }] }
          : { content: summarizing ? "用户目标：保留测试目标；已完成旧任务。" : "answer" };
        return { status: 200, body: JSON.stringify({ choices: [{ message }] }) };
      },
    },
  });
  return { storage, backend, stats: () => ({ turns, summaries, lastMessages }) };
}

test("默认任务精确停止在 10000 轮，自动压缩且持久化记忆不超过 1000 条", async () => {
  const agent = createMemoryAgent({ toolTurns: 10001 });
  const saved = await call(agent.backend, "PUT", "/api/deepagent", {
    model: { model: "test", baseUrl: "https://model.test/v1" },
  });
  assert.equal(saved.body.data.config.maxTurns, 10000);
  const frames = parseFrames(await collectStream(agent.backend, "POST", "/api/deepagent/chat", {
    message: "测试目标", threadId: "limit",
  }));
  assert.equal(agent.stats().turns, 10000);
  assert.ok(agent.stats().summaries > 0);
  assert.equal(frames.at(-1)?.errCode, "DEEPAGENT_LOOP");
  const session = JSON.parse(agent.storage.getItem("lanops.sessions.v1")!).limit;
  assert.ok(session.llm.length <= 1000);
  assert.ok(session.messages.length <= 1000);
  assert.ok(session.memory.summary.length <= 8000);
  assert.ok(session.memory.compressedCount > 1000);
});

test("可调轮次超过旧版 10 轮，非法参数拒绝，会话记忆隔离并可重载", async () => {
  const agent = createMemoryAgent({ toolTurns: 11 });
  await call(agent.backend, "PUT", "/api/deepagent", {
    maxTurns: 12, model: { model: "test", baseUrl: "https://model.test/v1" },
  });
  for (const maxTurns of [0, 10001, 1.5, "10"]) {
    assert.equal((await call(agent.backend, "PUT", "/api/deepagent", { maxTurns })).status, 400);
  }
  const frames = parseFrames(await collectStream(agent.backend, "POST", "/api/deepagent/chat", {
    message: "test", threadId: "twelve",
  }));
  assert.equal(agent.stats().turns, 12);
  assert.equal(frames.at(-1)?.type, "done");
  await collectStream(agent.backend, "POST", "/api/deepagent/chat", { message: "isolated", threadId: "other" });
  assert.equal(agent.stats().lastMessages.some((message) => message.content === "test"), false);
  const reloaded = backendFactory.create({ storage: agent.storage, crypto: createCryptoAdapter(), net: createNetAdapter() });
  const session = await call(reloaded, "GET", "/api/deepagent/sessions/twelve");
  assert.ok(session.body.data.messages.some((message: { content: string }) => message.content === "test"));
  assert.equal((await call(reloaded, "GET", "/api/deepagent")).body.data.config.maxTurns, 12);
});

test("旧会话超过 1000 条自动摘要和滚动清理，失败时不删除原记录", async () => {
  for (const summaryFailure of [false, true]) {
    const agent = createMemoryAgent({ summaryFailure });
    const records = Array.from({ length: 1000 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user", content: `历史目标 ${i}`,
    }));
    // 通过原存储重启，覆盖升级后的旧会话处理。
    agent.storage.setItem("lanops.sessions.v1", JSON.stringify({
      history: { threadId: "history", updatedAt: "2026-01-01", llm: records, messages: records, pending: null },
    }));
    const net = {
      async request(opts: { body: string }) {
        const payload = JSON.parse(opts.body);
        const summary = payload.messages[0].content.startsWith("你是会话记忆压缩器");
        if (summaryFailure && summary) return { status: 503, body: "unavailable" };
        if (!summary) {
          assert.ok(payload.messages.some((item: { content: string }) => item.content.includes("测试摘要")));
          assert.notEqual(payload.messages.find((item: { role: string }) => item.role !== "system")?.role, "tool");
        }
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: summary ? "测试摘要" : "回答" } }] }) };
      },
    };
    const backend = backendFactory.create({ storage: agent.storage, crypto: createCryptoAdapter(), net });
    await call(backend, "PUT", "/api/deepagent", { model: { model: "test", baseUrl: "https://model.test/v1" } });
    const frames = parseFrames(await collectStream(backend, "POST", "/api/deepagent/chat", {
      threadId: "history", message: "继续",
    }));
    const session = JSON.parse(agent.storage.getItem("lanops.sessions.v1")!).history;
    if (summaryFailure) {
      assert.equal(frames.at(-1)?.type, "error");
      assert.deepEqual(session.llm, records);
    } else {
      assert.equal(frames.at(-1)?.type, "done");
      assert.equal(session.messages.length, 1000);
      assert.ok(session.llm.length < 80);
      assert.ok(session.memory.compressedCount >= 980);
      assert.equal(session.memory.summary, "测试摘要");
    }
  }
});

test("审批重启后继续累计轮次，待审批期间不能追加消息", async () => {
  const storage = createStorage();
  let requests = 0;
  const net = {
    async request() {
      requests++;
      return { status: 200, body: JSON.stringify({ choices: [{ message: {
        content: "", tool_calls: [{ id: `c${requests}`, type: "function",
          function: { name: "lanops_31", arguments: '{"tool":"system_status"}' } }],
      } }] }) };
    },
  };
  let backend = backendFactory.create({ storage, crypto: createCryptoAdapter(), net });
  await call(backend, "PUT", "/api/deepagent", {
    maxTurns: 2, workMode: "approval", linkedSiteIds: ["31"],
    model: { model: "test", baseUrl: "https://model.test/v1" },
  });
  const first = parseFrames(await collectStream(backend, "POST", "/api/deepagent/chat", {
    message: "test", threadId: "approval-limit",
  }));
  assert.equal(first.at(-1)?.type, "tool_approval");
  const blocked = parseFrames(await collectStream(backend, "POST", "/api/deepagent/chat", {
    message: "must not discard approval", threadId: "approval-limit",
  }));
  assert.equal(blocked.at(-1)?.errCode, "DEEPAGENT_PENDING");
  backend = backendFactory.create({ storage, crypto: createCryptoAdapter(), net });
  const second = parseFrames(await collectStream(backend, "POST", "/api/deepagent/approve", {
    threadId: "approval-limit", approve: false,
  }));
  assert.equal(second.at(-1)?.type, "tool_approval");
  const final = parseFrames(await collectStream(backend, "POST", "/api/deepagent/approve", {
    threadId: "approval-limit", approve: false,
  }));
  assert.equal(requests, 2);
  assert.equal(final.at(-1)?.errCode, "DEEPAGENT_LOOP");
});

test("停止任务后不继续执行工具，同会话并发请求被拒绝", async () => {
  const storage = createStorage();
  let finish!: (value: { status: number; body: string }) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const backend = backendFactory.create({
    storage, crypto: createCryptoAdapter(),
    net: { request: () => { started(); return new Promise((resolve) => { finish = resolve; }); } },
  });
  await call(backend, "PUT", "/api/deepagent", {
    model: { model: "test", baseUrl: "https://model.test/v1" },
  });
  const controller = new AbortController();
  const running = collectStream(backend, "POST", "/api/deepagent/chat", {
    message: "test", threadId: "busy",
  }, controller.signal);
  await ready;
  const concurrent = parseFrames(await collectStream(backend, "POST", "/api/deepagent/chat", {
    message: "other", threadId: "busy",
  }));
  assert.equal(concurrent.at(-1)?.errCode, "SESSION_BUSY");
  assert.equal((await call(backend, "DELETE", "/api/deepagent/sessions/busy")).status, 409);
  controller.abort();
  finish({ status: 200, body: JSON.stringify({ choices: [{ message: {
    content: "", tool_calls: [{ id: "late", type: "function",
      function: { name: "unknown", arguments: "{}" } }],
  } }] }) });
  const frames = parseFrames(await running);
  assert.equal(frames.some((frame) => frame.type === "tool_start"), false);
  assert.equal((await call(backend, "DELETE", "/api/deepagent/sessions/busy")).status, 200);
});

function bootAndroidStorage(
  webStorage = createStorage(),
  nativeStorage = createStorage(),
  body = { textContent: "" },
  networkBridge = {}
) {
  let adapters: {
    storage: Pick<ReturnType<typeof createStorage>, "getItem" | "setItem" | "removeItem">;
    crypto: { seal(value: string): Promise<string>; unseal(value: string): Promise<string> };
    net: {
      request(options: { url: string; timeoutMs?: number }): Promise<{
        status: number;
        headers: Record<string, string>;
        body: string;
      }>;
    };
  } | undefined;
  const crypto = createCryptoAdapter();
  const window = {
    fetch,
    LanOpsNative: {
      storageGet: nativeStorage.getItem,
      storageSet: nativeStorage.setItem,
      storageRemove: nativeStorage.removeItem,
      ...crypto,
      ...networkBridge,
    },
    __lanOpsResponse: undefined as ((id: string, raw: string) => void) | undefined,
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(PROJECT_ROOT, "public/mobile/local-boot.js"), "utf8"),
    {
      window,
      localStorage: webStorage,
      location: { search: "", protocol: "file:", href: "file:///android_asset/index.html" },
      document: { body },
      console: { error: () => {} },
      URLSearchParams,
      TextEncoder,
      setTimeout,
      clearTimeout,
      LanOpsLocalBackend: {
        create(options: NonNullable<typeof adapters>) {
          adapters = options;
          return { start() {} };
        },
      },
    }
  );
  assert.ok(adapters);
  return { ...adapters, bridgeWindow: window };
}

test("Android HTTP 桥非阻塞并发，乱序回调正确关联请求", async () => {
  const pending: string[] = [];
  const { net, bridgeWindow } = bootAndroidStorage(undefined, undefined, undefined, {
    request() { assert.fail("must not call the synchronous bridge"); },
    requestAsync(id: string) { pending.push(id); },
  });
  const first = net.request({ url: "https://slow.example" });
  const second = net.request({ url: "https://fast.example" });
  assert.equal(pending.length, 2);
  await new Promise<void>((resolve) => setImmediate(resolve));
  bridgeWindow.__lanOpsResponse!(pending[1], JSON.stringify({
    status: 200, headers: { "Content-Type": "application/json" }, body: "second",
  }));
  assert.equal((await second).body, "second");
  bridgeWindow.__lanOpsResponse!(pending[0], JSON.stringify({
    status: 200, headers: { "Content-Type": "application/json" }, body: "first",
  }));
  const response = await first;
  assert.equal(response.body, "first");
  assert.equal(response.headers["content-type"], "application/json");
});

test("Android HTTP 桥报告原生错误和非法响应", async () => {
  const pending: string[] = [];
  const { net, bridgeWindow } = bootAndroidStorage(undefined, undefined, undefined, {
    requestAsync(id: string) { pending.push(id); },
  });
  const failed = net.request({ url: "https://offline.example" });
  bridgeWindow.__lanOpsResponse!(pending[0], '{"error":"网络请求队列已满"}');
  await assert.rejects(failed, /网络请求队列已满/);
  const malformed = net.request({ url: "https://invalid.example" });
  bridgeWindow.__lanOpsResponse!(pending[1], "not-json");
  await assert.rejects(malformed, /非法响应/);
});

test("Android HTTP 桥回调丢失时超时，忽略迟到回调并允许后续请求", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending: string[] = [];
  const { net, bridgeWindow } = bootAndroidStorage(undefined, undefined, undefined, {
    requestAsync(id: string) { pending.push(id); },
  });
  const failed = net.request({ url: "https://timeout.example", timeoutMs: 1000 });
  const rejection = assert.rejects(failed, /请求超时/);
  t.mock.timers.tick(7000);
  await rejection;
  bridgeWindow.__lanOpsResponse!(pending[0], '{"status":200,"body":"late"}');
  const next = net.request({ url: "https://next.example" });
  bridgeWindow.__lanOpsResponse!(pending[1], '{"status":200,"body":"next"}');
  assert.equal((await next).body, "next");
});

test("Android 站点 Token 加密写入 localStorage，重启后可读取并清除", async () => {
  const web = createStorage();
  const native = createStorage();
  const first = bootAndroidStorage(web, native);
  const backend = backendFactory.create(first);
  const saved = await call(backend, "PUT", "/api/config", {
    sites: [{ id: "31", token: "test-persistent-token" }],
  });
  assert.equal(saved.status, 200);
  const raw = web.getItem("lanops.cluster.v1");
  assert.ok(raw);
  assert.equal(raw.includes("test-persistent-token"), false);
  assert.equal(native.getItem("lanops.cluster.v1"), null);
  assert.ok(native.getItem("lanops.deepagent.v1"));
  const restarted = bootAndroidStorage(web, native);
  const stored = JSON.parse(raw).sites.find((site: { id: string }) => site.id === "31");
  assert.equal(await restarted.crypto.unseal(stored.tokenEncrypted), "test-persistent-token");
  const restored = backendFactory.create(restarted);
  assert.equal(restored.getSiteView("31").hasToken, true);
  const cleared = await call(restored, "PUT", "/api/config", {
    sites: [{ id: "31", clearToken: true }],
  });
  assert.equal(cleared.status, 200);
  assert.equal(backendFactory.create(bootAndroidStorage(web, native)).getSiteView("31").hasToken, false);
});

test("Android 旧站点配置原样迁移，已有浏览器配置优先且删除后不复活", () => {
  const web = createStorage();
  const native = createStorage();
  const key = "lanops.cluster.v1";
  const legacy = '{"sites":[{"id":"31","tokenEncrypted":"enc:fixture"}]}';
  native.setItem(key, legacy);
  bootAndroidStorage(web, native);
  assert.equal(web.getItem(key), legacy);
  assert.equal(native.getItem(key), null);
  native.setItem(key, legacy);
  web.setItem(key, '{"sites":[]}');
  const adapters = bootAndroidStorage(web, native);
  assert.equal(web.getItem(key), '{"sites":[]}');
  assert.equal(native.getItem(key), null);
  adapters.storage.removeItem(key);
  bootAndroidStorage(web, native);
  assert.equal(web.getItem(key), null);
});

test("Android 迁移写入失败时保留旧配置并显示错误", () => {
  const web = createStorage();
  const native = createStorage();
  const body = { textContent: "" };
  native.setItem("lanops.cluster.v1", '{"sites":[]}');
  web.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.throws(() => bootAndroidStorage(web, native, body), /QuotaExceededError/);
  assert.equal(native.getItem("lanops.cluster.v1"), '{"sites":[]}');
  assert.match(body.textContent, /迁移失败/);
});

test("Android 迁移无法删除旧副本时不继续启动", () => {
  const web = createStorage();
  const native = createStorage();
  native.setItem("lanops.cluster.v1", '{"sites":[]}');
  native.removeItem = () => {};
  assert.throws(() => bootAndroidStorage(web, native), /无法移除旧站点配置/);
  assert.equal(web.getItem("lanops.cluster.v1"), '{"sites":[]}');
});

function createNetAdapter() {
  return {
    async request(opts: {
      url: string;
      method?: string;
      headers?: Record<string, string>;
      body?: string | null;
      timeoutMs?: number;
    }) {
      const response = await fetch(opts.url, {
        method: opts.method || "GET",
        headers: opts.headers || {},
        body: opts.body ?? undefined,
        signal: AbortSignal.timeout(opts.timeoutMs || 15000),
      });
      const text = await response.text();
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      return { status: response.status, headers, body: text };
    },
    async *stream(opts: {
      url: string;
      method?: string;
      headers?: Record<string, string>;
      body?: string | null;
      timeoutMs?: number;
      signal?: AbortSignal;
    }) {
      const timeout = AbortSignal.timeout(opts.timeoutMs || 120000);
      const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
      const response = await fetch(opts.url, {
        method: opts.method || "POST",
        headers: opts.headers || {},
        body: opts.body ?? undefined,
        signal,
      });
      if (!response.ok || !response.body) {
        const text = await response.text().catch(() => "");
        throw new Error(`模型流式请求失败 HTTP ${response.status}：${text.slice(0, 200)}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) yield decoder.decode(value, { stream: true });
      }
    },
  };
}

async function call(backend: any, method: string, url: string, body?: unknown) {
  return await backend.handle(method, url, body);
}

async function collectStream(backend: any, method: string, url: string, body?: unknown, signal?: AbortSignal) {
  const generator = await backend.handleStream(method, url, body, signal);
  const chunks: string[] = [];
  for await (const chunk of generator) chunks.push(chunk);
  return chunks.join("");
}

function parseFrames(sse: string): Array<Record<string, any>> {
  return sse
    .split("\n\n")
    .map((block) =>
      block
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n")
    )
    .filter(Boolean)
    .map((data) => JSON.parse(data));
}

test("本机独立内核：MCP 巡检、任务、文件、命令、批量、审计与 DeepAgent", async () => {
  const fake31 = await startFakeMcpServer({
    token: "local-token-31",
    version: "1.31.0-local-b",
    workspace: "/local/31",
  });
  const fake66 = await startFakeMcpServer({
    token: "local-token-66",
    version: "1.31.0-local-a",
    workspace: "/local/66",
  });
  const fakeOpenAi = await startFakeOpenAi({ apiKey: "sk-local-model" });
  const storage = createStorage();
  const backend = backendFactory.create({
    storage,
    crypto: createCryptoAdapter(),
    net: createNetAdapter(),
  });
  try {
    assert.equal(backendFactory.siteToolPrefix("66"), "lanops_66");
    const initial = await call(backend, "GET", "/api/deepagent");
    assert.equal(initial.status, 200);
    assert.equal(initial.body.data.config.model.hasApiKey, false);

    const configured = await call(backend, "PUT", "/api/config", {
      settings: { monitorIntervalMs: 60000, statusTimeoutMs: 5000 },
      sites: [
        { id: "19", enabled: false },
        { id: "147", enabled: false },
        {
          id: "31",
          endpoint: fake31.url,
          workspace: "/local/31",
          timeoutMs: 5000,
          token: "local-token-31",
          enabled: true,
        },
        { id: "37", enabled: false },
        {
          id: "66",
          endpoint: fake66.url,
          workspace: "/local/66",
          timeoutMs: 5000,
          token: "local-token-66",
          enabled: true,
        },
      ],
    });
    assert.equal(configured.status, 200);
    const storedCluster = storage.getItem("lanops.cluster.v1") || "";
    assert.equal(storedCluster.includes("local-token-66"), false);
    assert.equal(storedCluster.includes("local-token-31"), false);
    assert.match(storedCluster, /enc:/);

    const refreshed = await call(backend, "POST", "/api/refresh", {});
    assert.equal(refreshed.status, 200);
    const snap = refreshed.body.data;
    assert.equal(snap.cluster.enabled, 2);
    assert.equal(snap.cluster.online, 2);
    assert.equal(snap.cluster.activeJobs, 4);
    assert.equal(snap.sites.find((site: any) => site.id === "66").runtime.serverInfo.version, "1.31.0-local-a");
    const snap66 = snap.sites.find((site: any) => site.id === "66");
    assert.equal(typeof snap66.runtime.lastCheckAt, "number");
    assert.equal(snap66.hasToken, true);

    const files = await call(backend, "GET", "/api/sites/66/files?path=.");
    assert.equal(files.status, 200);
    assert.equal(files.body.data.result.entries.length, 2);
    const file = await call(backend, "GET", "/api/sites/66/file?path=README.md");
    assert.equal(file.body.data.result.content, "hello from fake\n");

    const tools = await call(backend, "GET", "/api/sites/66/tools");
    assert.equal(tools.body.data.tools.length, 13);
    const rawCall = await call(backend, "POST", "/api/sites/66/call", {
      tool: "system_status",
      arguments: {},
    });
    assert.equal(rawCall.body.data.result.workspace, "/local/66");

    const tested = await call(backend, "POST", "/api/sites/66/test", {
      endpoint: fake66.url,
      token: "local-token-66",
      timeoutMs: 3000,
    });
    assert.equal(tested.status, 200);
    assert.equal(tested.body.data.serverInfo.version, "1.31.0-local-a");

    const command = await call(backend, "POST", "/api/sites/66/command", {
      command: "hostname",
      timeoutSec: 10,
    });
    assert.equal(command.status, 200);
    assert.equal(command.body.data.job.status, "succeeded");
    assert.match(command.body.data.job.output, /fake-output:hostname/);

    const clusterJobs = await call(backend, "GET", "/api/jobs");
    assert.equal(clusterJobs.status, 200);
    assert.equal(clusterJobs.body.data.sites.length, 2);
    assert.ok(clusterJobs.body.data.jobs.every((job: any) => job.siteId && job.siteName));

    const batch = await call(backend, "POST", "/api/batch", {
      ids: ["31", "66"],
      command: "hostname",
      timeoutSec: 10,
    });
    assert.equal(batch.status, 201);
    const batchId = batch.body.data.job.id;
    assert.equal(typeof batch.body.data.job.createdAt, "number");
    let batchJob = batch.body.data.job;
    for (let attempt = 0; attempt < 60 && batchJob.status === "running"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const polled = await call(backend, "GET", `/api/batch/${batchId}`);
      batchJob = polled.body.data.job;
    }
    assert.equal(batchJob.status, "succeeded");
    assert.equal(batchJob.sites.length, 2);
    assert.ok(batchJob.sites.every((site: any) => site.status === "succeeded"));

    const added = await call(backend, "POST", "/api/sites", {
      id: "lab-local",
      name: "本机实验节点",
      endpoint: fake66.url,
      workspace: "/local/lab",
      token: "local-token-66",
      enabled: false,
    });
    assert.equal(added.status, 201);
    assert.equal(added.body.data.site.id, "lab-local");
    const deleted = await call(backend, "DELETE", "/api/sites/lab-local");
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.data.sites.some((site: any) => site.id === "lab-local"), false);

    // ---- DeepAgent（本机内置）----
    const savedAgent = await call(backend, "PUT", "/api/deepagent", {
      enabled: true,
      linkedSiteIds: ["31", "66"],
      workMode: "approval",
      model: {
        model: "fake-model",
        baseUrl: fakeOpenAi.url,
        apiKey: "sk-local-model",
        temperature: 0.2,
        maxTokens: 1024,
        extraBody: { enable_thinking: false },
        ignoreTls: false,
      },
    });
    assert.equal(savedAgent.status, 200);
    assert.equal(savedAgent.body.data.config.model.hasApiKey, true);
    assert.equal(savedAgent.body.data.config.linkedSiteIds.length, 2);
    const storedAgent = storage.getItem("lanops.deepagent.v1") || "";
    assert.equal(storedAgent.includes("sk-local-model"), false);
    assert.equal(storedAgent.includes("enc:"), true);

    const agentTest = await call(backend, "POST", "/api/deepagent/test", {});
    assert.equal(agentTest.status, 200);
    assert.equal(agentTest.body.data.health.ready, true);
    assert.equal(agentTest.body.data.remote.ready, true);
    assert.equal(fakeOpenAi.requests.at(-1)?.headers.authorization, "Bearer sk-local-model");
    assert.equal((fakeOpenAi.requests.at(-1)?.body as any).stream, false);

    const synced = await call(backend, "POST", "/api/deepagent/sync", {});
    assert.equal(synced.status, 200);
    assert.deepEqual(
      [...synced.body.data.tools].sort(),
      ["lanops_31", "lanops_31_tools", "lanops_66", "lanops_66_tools"]
    );
    assert.ok(synced.body.data.sites.every((site: any) => site.ok && site.toolCount === 13));
    assert.equal(storage.getItem("lanops.sessions.v1"), null);

    // 先切到 auto 验证工具调用 + 流式回答
    await call(backend, "PUT", "/api/deepagent", { workMode: "auto" });
    const chatSse = await collectStream(backend, "POST", "/api/deepagent/chat", {
      message: "检查站点 66",
      threadId: "t-local-auto",
    });
    const chatFrames = parseFrames(chatSse);
    assert.ok(chatFrames.some((frame) => frame.type === "tool_start" && frame.tool === "lanops_66"));
    assert.ok(
      chatFrames.some(
        (frame) => frame.type === "tool_end" && /load_average/.test(frame.output || "")
      )
    );
    assert.equal(
      chatFrames
        .filter((frame) => frame.type === "token")
        .map((frame) => String(frame.content))
        .join(""),
      "done!"
    );
    assert.ok(chatFrames.some((frame) => frame.type === "done" && frame.threadId === "t-local-auto"));
    assert.ok(fake66.calls.some((item) => item.method === "tools/call"));
    const secondModelRequest = fakeOpenAi.requests.find(
      (item) =>
        (item.body.messages as any[])?.some((message) => message.role === "tool")
    );
    assert.ok(secondModelRequest);
    assert.equal((secondModelRequest!.body as any).model, "fake-model");
    assert.equal((secondModelRequest!.body as any).temperature, 0.2);
    assert.equal((secondModelRequest!.body as any).max_tokens, 1024);
    assert.equal((secondModelRequest!.body as any).enable_thinking, false);

    const sessions = await call(backend, "GET", "/api/deepagent/sessions");
    assert.equal(sessions.status, 200);
    assert.ok(sessions.body.data.sessions.some((item: any) => item.threadId === "t-local-auto"));
    const sessionDetail = await call(backend, "GET", "/api/deepagent/sessions/t-local-auto");
    assert.equal(sessionDetail.status, 200);
    assert.ok(sessionDetail.body.data.messages.some((item: any) => item.role === "assistant" && item.content.includes("done!")));

    // approval 模式：挂起 -> 用户确认 -> 执行 MCP 工具 -> 完成
    await call(backend, "PUT", "/api/deepagent", { workMode: "approval" });
    const approvalSse = await collectStream(backend, "POST", "/api/deepagent/chat", {
      message: "need-approval",
      threadId: "t-local-approval",
    });
    const approvalFrames = parseFrames(approvalSse);
    assert.ok(approvalFrames.some((frame) => frame.type === "tool_approval"));
    assert.equal(approvalFrames.some((frame) => frame.type === "done"), false);
    const callsBeforeApprove = fake31.calls.length;
    const approvedSse = await collectStream(backend, "POST", "/api/deepagent/approve", {
      threadId: "t-local-approval",
      approve: true,
    });
    const approvedFrames = parseFrames(approvedSse);
    assert.ok(approvedFrames.some((frame) => frame.type === "tool_start" && frame.tool === "lanops_31"));
    assert.ok(approvedFrames.some((frame) => frame.type === "tool_end"));
    assert.ok(approvedFrames.some((frame) => frame.type === "done"));
    assert.ok(fake31.calls.length > callsBeforeApprove);

    const deletedSession = await call(backend, "DELETE", "/api/deepagent/sessions/t-local-auto");
    assert.equal(deletedSession.body.data.deleted, true);

    // SSE 快照
    const controller = new AbortController();
    const generator = await backend.handleStream("GET", "/api/sse", null, controller.signal);
    const first = await generator.next();
    controller.abort();
    assert.match(first.value, /event: snapshot/);
    assert.match(first.value, /"online":2/);
    await generator.return?.();

    const audit = await call(backend, "GET", "/api/audit?limit=200");
    const actions = (audit.body.data.entries as Array<Record<string, unknown>>).map((entry) => entry.action);
    assert.ok(actions.includes("site.command"));
    assert.ok(actions.includes("batch.start"));
    assert.ok(actions.includes("deepagent.sync"));
    assert.ok(actions.includes("deepagent.chat"));
    assert.ok(actions.includes("deepagent.approve"));
    assert.ok(actions.includes("agent.mcp_tool"));
    const auditText = JSON.stringify(audit.body.data.entries);
    assert.equal(auditText.includes("local-token-66"), false);
    assert.equal(auditText.includes("sk-local-model"), false);
  } finally {
    backend.stop?.();
    await fake31.close();
    await fake66.close();
    await fakeOpenAi.close();
  }
});

test("本机 DeepAgent 未配置模型时的错误响应", async () => {
  const backend = backendFactory.create({
    storage: createStorage(),
    crypto: createCryptoAdapter(),
    net: createNetAdapter(),
  });
  const tested = await call(backend, "POST", "/api/deepagent/test", {});
  assert.equal(tested.status, 400);
  assert.equal(tested.body.error.code, "DEEPAGENT_NOT_CONFIGURED");
  const sse = await collectStream(backend, "POST", "/api/deepagent/chat", { message: "hi" });
  assert.match(sse, /"type":"error"/);
});
