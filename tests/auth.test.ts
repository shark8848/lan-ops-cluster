import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AdminAuth } from "../server/auth.ts";
import { createApp } from "../server/app.ts";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("AdminAuth 首次启动生成 data/admin-token（0600），复用文件并支持环境变量覆盖", () => {
  const dataDir = tempDir("lan-ops-auth-");
  try {
    const auth = new AdminAuth({ dataDir, env: {} as NodeJS.ProcessEnv });
    assert.equal(auth.source, "generated");
    assert.ok(auth.token.length >= 40);
    const file = path.join(dataDir, "admin-token");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(file, "utf8").trim(), auth.token);
    assert.equal(auth.verify(auth.token), true);
    assert.equal(auth.verify("wrong-token"), false);
    assert.equal(auth.verify(""), false);
    assert.equal(auth.extractBearer(`Bearer ${auth.token}`), auth.token);
    assert.equal(auth.extractBearer("Basic abc"), null);

    const reused = new AdminAuth({ dataDir, env: {} as NodeJS.ProcessEnv });
    assert.equal(reused.source, "file");
    assert.equal(reused.token, auth.token);

    const envDir = tempDir("lan-ops-auth-env-");
    try {
      const envAuth = new AdminAuth({
        dataDir: envDir,
        env: { LAN_OPS_ADMIN_TOKEN: "env-admin-token" } as NodeJS.ProcessEnv,
      });
      assert.equal(envAuth.source, "env");
      assert.equal(envAuth.token, "env-admin-token");
      assert.equal(envAuth.verify("env-admin-token"), true);
      assert.equal(fs.existsSync(envAuth.filePath), false);
    } finally {
      fs.rmSync(envDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("所有 /api/* 需要管理员 Bearer Token，登录页静态资源保持可访问", async () => {
  const dataDir = tempDir("lan-ops-auth-app-");
  const home = tempDir("lan-ops-auth-home-");
  const app = createApp({
    dataDir,
    env: {} as NodeJS.ProcessEnv,
    home,
    secret: "integration-secret",
    autoPoll: false,
    publicDir: path.join(PROJECT_ROOT, "public"),
  });
  let baseUrl = "";
  try {
    const started = await app.listen(0, "127.0.0.1");
    baseUrl = started.url;
    const token = fs.readFileSync(path.join(dataDir, "admin-token"), "utf8").trim();
    assert.ok(token.length >= 40);

    for (const route of ["/api/overview", "/api/health", "/api/jobs", "/api/sse"]) {
      const response = await fetch(`${baseUrl}${route}`);
      assert.equal(response.status, 401, `${route} 未携带 Token 应 401`);
      assert.equal(response.headers.get("www-authenticate"), "Bearer");
      const payload = (await response.json()) as any;
      assert.equal(payload.ok, false);
      assert.equal(payload.error.code, "UNAUTHORIZED");
      assert.equal(JSON.stringify(payload).includes(token), false);
    }

    const wrong = await fetch(`${baseUrl}/api/overview`, {
      headers: { Authorization: "Bearer wrong-token" },
    });
    assert.equal(wrong.status, 401);
    const wrongBody = (await wrong.json()) as any;
    assert.equal(wrongBody.error.message, "管理员 Token 无效");

    const sessionWithoutToken = await fetch(`${baseUrl}/api/admin/session`, { method: "POST" });
    assert.equal(sessionWithoutToken.status, 401);

    const session = await fetch(`${baseUrl}/api/admin/session`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(session.status, 200);
    const sessionPayload = (await session.json()) as any;
    assert.equal(sessionPayload.ok, true);
    assert.equal(sessionPayload.data.role, "admin");
    assert.equal(typeof sessionPayload.data.peer_ip, "string");
    assert.equal(JSON.stringify(sessionPayload).includes(token), false);

    const overview = await fetch(`${baseUrl}/api/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(overview.status, 200);
    const overviewPayload = (await overview.json()) as any;
    assert.equal(overviewPayload.data.sites.length, 5);
    assert.equal(JSON.stringify(overviewPayload).includes(token), false);

    const root = await fetch(`${baseUrl}/`);
    assert.equal(root.status, 200);
    const loginAlias = await fetch(`${baseUrl}/login`);
    assert.equal(loginAlias.status, 200);
    const appJs = await fetch(`${baseUrl}/app.js`);
    assert.equal(appJs.status, 200);
    const jsText = await appJs.text();
    assert.match(jsText, /登录管理控制台/);
    assert.match(jsText, /\/api\/admin\/session/);
    assert.match(jsText, /仅保存在当前页面内存中/);
    const css = await fetch(`${baseUrl}/styles.css`);
    assert.equal(css.status, 200);
    const cssText = await css.text();
    assert.match(cssText, /\.login-story/);
    assert.match(cssText, /#173f33/);

    const controller = new AbortController();
    const sse = await fetch(`${baseUrl}/api/sse`, {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(sse.status, 200);
    assert.match(String(sse.headers.get("content-type")), /text\/event-stream/);
    const reader = sse.body?.getReader();
    assert.ok(reader);
    const firstChunk = await reader.read();
    assert.match(new TextDecoder().decode(firstChunk.value ?? new Uint8Array()), /event: snapshot/);
    await reader.cancel();
    controller.abort();
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});
