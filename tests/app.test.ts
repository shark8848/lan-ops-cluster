import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../server/app.ts";
import { startFakeMcpServer } from "./fake-mcp.ts";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SECRET_66 = "token-66-secret";
const SECRET_31 = "token-31-secret";
const ADMIN_TOKEN = "test-admin-token";

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

type HttpResult = { status: number; body: any; text: string };

async function request(
  baseUrl: string,
  route: string,
  options: { method?: string; body?: unknown } = {}
): Promise<HttpResult> {
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${ADMIN_TOKEN}`,
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // 静态页面返回文本
  }
  return { status: response.status, body, text };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("集群 API：配置、巡检、文件、命令、批量、审计与 SSE", async () => {
  const dataDir = tempDir("lan-ops-app-data-");
  const home = tempDir("lan-ops-app-home-");
  const fake66 = await startFakeMcpServer({ token: SECRET_66, version: "1.30.0-a" });
  const fake31 = await startFakeMcpServer({ token: SECRET_31, version: "1.30.0-b" });
  const app = createApp({
    dataDir,
    env: {} as NodeJS.ProcessEnv,
    home,
    secret: "integration-secret",
    autoPoll: false,
    publicDir: path.join(PROJECT_ROOT, "public"),
    adminToken: ADMIN_TOKEN,
  });
  let baseUrl = "";
  try {
    const started = await app.listen(0, "127.0.0.1");
    baseUrl = started.url;

    const saved = await request(baseUrl, "/api/config", {
      method: "PUT",
      body: {
        settings: { monitorIntervalMs: 60_000, statusTimeoutMs: 5_000 },
        sites: [
          { id: "19", enabled: false },
          { id: "147", enabled: false },
          {
            id: "31",
            endpoint: fake31.url,
            workspace: "/fake/workspace",
            timeoutMs: 5_000,
            token: SECRET_31,
            enabled: true,
          },
          { id: "37", enabled: false },
          {
            id: "66",
            endpoint: fake66.url,
            workspace: "/fake/workspace",
            timeoutMs: 5_000,
            token: SECRET_66,
            enabled: true,
          },
        ],
      },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.ok, true);
    assert.equal(saved.body.data.sites.length, 5);
    assert.equal(saved.body.data.sites.find((site: any) => site.id === "66").hasToken, true);
    assert.equal(saved.text.includes(SECRET_66), false);
    assert.equal(saved.text.includes(SECRET_31), false);
    const rawConfig = fs.readFileSync(path.join(dataDir, "cluster.json"), "utf8");
    assert.equal(rawConfig.includes(SECRET_66), false);
    assert.equal(rawConfig.includes(SECRET_31), false);

    const refreshed = await request(baseUrl, "/api/refresh", { method: "POST", body: {} });
    assert.equal(refreshed.status, 200);
    const snapshot = refreshed.body.data;
    assert.equal(snapshot.cluster.total, 5);
    assert.equal(snapshot.cluster.enabled, 2);
    assert.equal(snapshot.cluster.online, 2);
    assert.equal(snapshot.cluster.offline, 0);
    assert.equal(snapshot.cluster.disabled, 3);
    assert.equal(snapshot.cluster.activeJobs, 4);
    assert.equal(snapshot.cluster.diskFreeBytes, 200 * 1024 ** 3);
    const site66 = snapshot.sites.find((site: any) => site.id === "66");
    assert.equal(site66.runtime.online, true);
    assert.equal(site66.runtime.serverInfo.version, "1.30.0-a");
    assert.equal(site66.runtime.tools.some((tool: any) => tool.name === "system_status"), true);
    assert.equal(site66.runtime.systemStatus.workspace, "/fake/workspace");
    assert.equal(site66.runtime.history.length, 1);
    assert.equal(refreshed.text.includes(SECRET_66), false);
    assert.equal(refreshed.text.includes(SECRET_31), false);

    const files = await request(baseUrl, "/api/sites/66/files?path=.");
    assert.equal(files.status, 200);
    const entries = files.body.data.result.entries;
    assert.equal(entries.length, 2);
    assert.equal(entries[1].name, "README.md");

    const file = await request(baseUrl, "/api/sites/66/file?path=README.md");
    assert.equal(file.status, 200);
    assert.equal(file.body.data.result.content, "hello from fake\n");

    const jobs = await request(baseUrl, "/api/sites/66/jobs");
    assert.equal(jobs.status, 200);
    assert.equal(jobs.body.data.jobs.length, 3);
    assert.equal(jobs.body.data.jobs[0].id, "job_a");

    const clusterJobs = await request(baseUrl, "/api/jobs");
    assert.equal(clusterJobs.status, 200);
    assert.equal(clusterJobs.body.data.sites.length, 2);
    assert.equal(clusterJobs.body.data.jobs.length, 6);
    assert.equal(clusterJobs.body.data.totalActive, 2);
    assert.equal(clusterJobs.body.data.totalHistory, 4);
    assert.ok(clusterJobs.body.data.jobs.every((job: any) => typeof job.siteId === "string" && typeof job.siteName === "string"));

    const command = await request(baseUrl, "/api/sites/66/command", {
      method: "POST",
      body: { command: "hostname", timeoutSec: 10 },
    });
    assert.equal(command.status, 200);
    assert.equal(command.body.data.job.status, "succeeded");
    assert.match(command.body.data.job.output, /fake-output:/);
    const commandJobId = command.body.data.job.id as string;

    const jobDetail = await request(baseUrl, `/api/sites/66/jobs/${commandJobId}`);
    assert.equal(jobDetail.status, 200);
    assert.equal(jobDetail.body.data.result.status, "succeeded");

    const cancelled = await request(baseUrl, `/api/sites/66/jobs/${commandJobId}/cancel`, {
      method: "POST",
      body: {},
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.data.result.status, "cancelled");

    const tested = await request(baseUrl, "/api/sites/66/test", {
      method: "POST",
      body: { endpoint: fake66.url, token: SECRET_66, timeoutMs: 2_000 },
    });
    assert.equal(tested.status, 200);
    assert.equal(tested.body.data.serverInfo.version, "1.30.0-a");
    assert.equal(tested.body.data.toolCount, 13);

    const badTest = await request(baseUrl, "/api/sites/66/test", {
      method: "POST",
      body: { endpoint: fake66.url, token: "wrong-token-value", timeoutMs: 2_000 },
    });
    assert.equal(badTest.status, 401);
    assert.match(badTest.body.error.message, /鉴权失败/);
    assert.equal(badTest.text.includes("wrong-token-value"), false);

    const batchStart = await request(baseUrl, "/api/batch", {
      method: "POST",
      body: { ids: ["31", "66"], command: "hostname", timeoutSec: 10 },
    });
    assert.equal(batchStart.status, 201);
    const batchId = batchStart.body.data.job.id as string;
    let batch = batchStart.body.data.job;
    for (let attempt = 0; attempt < 60 && batch.status === "running"; attempt += 1) {
      await sleep(100);
      const polled = await request(baseUrl, `/api/batch/${batchId}`);
      assert.equal(polled.status, 200);
      batch = polled.body.data.job;
    }
    assert.equal(batch.status, "succeeded");
    assert.equal(batch.sites.length, 2);
    for (const site of batch.sites) {
      assert.equal(site.status, "succeeded");
      assert.match(site.output, /fake-output:/);
    }
    await app.batch.waitForIdle();

    const rawCall = await request(baseUrl, "/api/sites/66/call", {
      method: "POST",
      body: {
        tool: "write_file",
        arguments: {
          path: "/fake/workspace/x.txt",
          content: "secret-body-content",
          token: "extra-secret-value",
        },
      },
    });
    assert.equal(rawCall.status, 200);
    assert.equal(rawCall.body.data.result.ok, true);

    const audit = await request(baseUrl, "/api/audit?limit=200");
    assert.equal(audit.status, 200);
    const auditEntries = audit.body.data.entries as Array<Record<string, unknown>>;
    const actions = auditEntries.map((entry) => entry.action);
    assert.ok(actions.includes("config.save"));
    assert.ok(actions.includes("site.command"));
    assert.ok(actions.includes("batch.start"));
    assert.ok(actions.includes("site.call"));
    assert.ok(actions.includes("site.test"));
    const callEntry = auditEntries.find((entry) => entry.action === "site.call");
    assert.match(String(callEntry?.detail), /token=<redacted>/);
    assert.equal(audit.text.includes(SECRET_66), false);
    assert.equal(audit.text.includes(SECRET_31), false);
    assert.equal(audit.text.includes("extra-secret-value"), false);
    assert.equal(audit.text.includes("secret-body-content"), false);
    const batchEntry = auditEntries.find((entry) => entry.action === "batch.start");
    assert.equal(String(batchEntry?.detail).includes("hostname"), false);

    const renamed = await request(baseUrl, "/api/sites/66", {
      method: "PUT",
      body: { name: "站点 66 改" },
    });
    assert.equal(renamed.status, 200);
    assert.equal(
      renamed.body.data.sites.find((site: any) => site.id === "66").name,
      "站点 66 改"
    );
    assert.equal(renamed.body.data.sites.find((site: any) => site.id === "66").hasToken, true);
    const rawAfter = fs.readFileSync(path.join(dataDir, "cluster.json"), "utf8");
    assert.equal(rawAfter.includes(SECRET_66), false);

    const root = await request(baseUrl, "/");
    assert.equal(root.status, 200);
    assert.match(root.text, /LAN Ops Cluster/);
    assert.match(root.text, /\/app\.js/);
    const appJs = await request(baseUrl, "/app.js");
    assert.equal(appJs.status, 200);
    assert.match(appJs.text, /\/api\/admin\/session/);
    const missing = await request(baseUrl, "/api/does-not-exist");
    assert.equal(missing.status, 404);

    const controller = new AbortController();
    const sseResponse = await fetch(`${baseUrl}/api/sse`, {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    assert.equal(sseResponse.status, 200);
    assert.match(String(sseResponse.headers.get("content-type")), /text\/event-stream/);
    const reader = sseResponse.body?.getReader();
    assert.ok(reader);
    const firstChunk = await reader.read();
    const text = new TextDecoder().decode(firstChunk.value ?? new Uint8Array());
    assert.match(text, /event: snapshot/);
    assert.equal(text.includes(SECRET_66), false);
    await reader.cancel();
    controller.abort();
  } finally {
    await app.close();
    await fake66.close();
    await fake31.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("离线站点与未配置 Token 的降级路径", async () => {
  const dataDir = tempDir("lan-ops-app-down-");
  const home = tempDir("lan-ops-app-down-home-");
  const app = createApp({
    dataDir,
    env: {} as NodeJS.ProcessEnv,
    home,
    secret: "integration-secret",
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
          { id: "19", enabled: true, endpoint: "http://127.0.0.1:1/mcp" },
          { id: "147", enabled: true, endpoint: "http://127.0.0.1:1/mcp" },
          { id: "31", enabled: false },
          { id: "37", enabled: false },
          { id: "66", enabled: false },
        ],
      },
    });

    const refreshed = await request(baseUrl, "/api/refresh", { method: "POST", body: {} });
    assert.equal(refreshed.status, 200);
    const sites = refreshed.body.data.sites;
    const site19 = sites.find((site: any) => site.id === "19");
    assert.equal(site19.runtime.online, false);
    assert.match(site19.runtime.error, /未配置 admin token/);
    const site147 = sites.find((site: any) => site.id === "147");
    assert.equal(site147.runtime.online, false);
    assert.match(site147.runtime.error, /未配置 admin token/);
    assert.equal(site19.runtime.history.at(-1).ok, false);

    const noTokenCall = await request(baseUrl, "/api/sites/147/command", {
      method: "POST",
      body: { command: "hostname" },
    });
    assert.equal(noTokenCall.status, 400);
    assert.equal(noTokenCall.body.error.code, "NO_TOKEN");

    await request(baseUrl, "/api/sites/19", {
      method: "PUT",
      body: { token: "temp-token-19" },
    });
    const down = await request(baseUrl, "/api/refresh", {
      method: "POST",
      body: { ids: ["19"] },
    });
    const downSite = down.body.data.sites.find((site: any) => site.id === "19");
    assert.equal(downSite.runtime.online, false);
    assert.match(downSite.runtime.error, /无法连接/);
    assert.equal(down.text.includes("temp-token-19"), false);
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("支持新增/删除自定义监控节点并聚合查看在途与历史任务", async () => {
  const dataDir = tempDir("lan-ops-app-node-");
  const home = tempDir("lan-ops-app-node-home-");
  const fake = await startFakeMcpServer({ token: "custom-node-token", version: "2.0.0-custom" });
  const app = createApp({
    dataDir,
    env: {} as NodeJS.ProcessEnv,
    home,
    secret: "integration-secret",
    autoPoll: false,
    publicDir: path.join(PROJECT_ROOT, "public"),
    adminToken: ADMIN_TOKEN,
  });
  let baseUrl = "";
  try {
    const started = await app.listen(0, "127.0.0.1");
    baseUrl = started.url;

    const added = await request(baseUrl, "/api/sites", {
      method: "POST",
      body: {
        id: "lab-01",
        name: "实验节点",
        endpoint: fake.url,
        workspace: "/fake/workspace",
        timeoutMs: 5_000,
        token: "custom-node-token",
        enabled: true,
      },
    });
    assert.equal(added.status, 201);
    assert.equal(added.body.data.site.id, "lab-01");
    assert.equal(added.body.data.site.builtin, false);
    assert.equal(added.body.data.site.hasToken, true);
    assert.equal(added.body.data.snapshot.sites.length, 6);
    assert.equal(added.text.includes("custom-node-token"), false);
    const rawConfig = fs.readFileSync(path.join(dataDir, "cluster.json"), "utf8");
    assert.equal(rawConfig.includes("custom-node-token"), false);
    const refreshedNode = await request(baseUrl, "/api/refresh", {
      method: "POST",
      body: { ids: ["lab-01"] },
    });
    assert.equal(refreshedNode.status, 200);
    const nodeRuntime = refreshedNode.body.data.sites.find((site: any) => site.id === "lab-01").runtime;
    assert.equal(nodeRuntime.online, true);
    assert.equal(nodeRuntime.serverInfo.version, "2.0.0-custom");

    const duplicate = await request(baseUrl, "/api/sites", {
      method: "POST",
      body: {
        id: "lab-01",
        endpoint: fake.url,
        workspace: "/fake/workspace",
        token: "custom-node-token",
      },
    });
    assert.equal(duplicate.status, 409);

    const missingToken = await request(baseUrl, "/api/sites", {
      method: "POST",
      body: { endpoint: fake.url, workspace: "/fake/workspace" },
    });
    assert.equal(missingToken.status, 400);

    const nodeJobs = await request(baseUrl, "/api/jobs?ids=lab-01");
    assert.equal(nodeJobs.status, 200);
    assert.equal(nodeJobs.body.data.sites.length, 1);
    assert.equal(nodeJobs.body.data.jobs.length, 3);
    assert.equal(nodeJobs.body.data.totalActive, 1);
    assert.equal(nodeJobs.body.data.totalHistory, 2);
    assert.equal(nodeJobs.body.data.jobs[0].siteId, "lab-01");
    assert.equal(nodeJobs.body.data.jobs[0].siteName, "实验节点");
    assert.equal(
      nodeJobs.body.data.jobs.some((job: any) => job.status === "running"),
      true
    );

    const autoId = await request(baseUrl, "/api/sites", {
      method: "POST",
      body: {
        name: "自动编号节点",
        endpoint: fake.url,
        workspace: "/fake/workspace",
        timeoutMs: 5_000,
        token: "auto-node-token",
        enabled: false,
      },
    });
    assert.equal(autoId.status, 201);
    assert.match(autoId.body.data.site.id, /^node-[0-9a-f]{6}$/);
    assert.equal(autoId.body.data.site.enabled, false);

    const deleteBuiltin = await request(baseUrl, "/api/sites/66", { method: "DELETE" });
    assert.equal(deleteBuiltin.status, 400);
    assert.equal(deleteBuiltin.body.error.code, "BUILTIN_SITE");

    const deleted = await request(baseUrl, "/api/sites/lab-01", { method: "DELETE" });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.data.sites.some((site: any) => site.id === "lab-01"), false);
    assert.equal(deleted.text.includes("custom-node-token"), false);
    const afterDelete = await request(baseUrl, "/api/jobs?ids=lab-01");
    assert.equal(afterDelete.status, 200);
    assert.equal(afterDelete.body.data.sites.length, 0);
    assert.equal(afterDelete.body.data.jobs.length, 0);

    const audit = await request(baseUrl, "/api/audit?limit=50");
    const actions = audit.body.data.entries.map((entry: any) => entry.action);
    assert.ok(actions.includes("site.add"));
    assert.ok(actions.includes("site.delete"));
  } finally {
    await app.close();
    await fake.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});
