import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConfigStore } from "../server/config.ts";

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("ConfigStore 首次启动导入 5 个环境变量 Token，密文落盘且不回显", () => {
  const dataDir = tempDir("lan-ops-config-data-");
  const home = tempDir("lan-ops-config-home-");
  try {
    const secrets: Record<string, string> = {
      LAN_AGENT_TOKEN: "token-19-secret",
      LAN_AGENT_TOKEN_147: "token-147-secret",
      LAN_AGENT_TOKEN_31: "token-31-secret",
      LAN_AGENT_TOKEN_37: "token-37-secret",
      LAN_AGENT_TOKEN_66: "token-66-secret",
    };
    const store = new ConfigStore({
      dataDir,
      env: secrets as NodeJS.ProcessEnv,
      home,
      secret: "unit-test-secret",
    });
    const view = store.toView();
    assert.equal(view.sites.length, 5);
    assert.deepEqual(
      view.sites.map((site) => site.id),
      ["19", "147", "31", "37", "66"]
    );
    for (const site of view.sites) {
      assert.equal(site.hasToken, true);
      assert.match(site.tokenSource ?? "", /^env:/);
    }
    const serializedView = JSON.stringify(view);
    const rawConfig = fs.readFileSync(path.join(dataDir, "cluster.json"), "utf8");
    for (const secret of Object.values(secrets)) {
      assert.equal(serializedView.includes(secret), false);
      assert.equal(rawConfig.includes(secret), false);
    }
    assert.match(rawConfig, /"tokenEncrypted": "v1\./);
    assert.equal(store.getToken("19"), "token-19-secret");
    assert.equal(store.getToken("66"), "token-66-secret");
    assert.equal(fs.statSync(path.join(dataDir, "cluster.json")).mode & 0o777, 0o600);

    store.updateSite("19", { name: "19 主站", workspace: "/srv/ikc" });
    assert.equal(store.getToken("19"), "token-19-secret", "未提交新 token 时应保留原 token");
    store.updateSite("19", { token: "rotated-token-19" });
    assert.equal(store.getToken("19"), "rotated-token-19");
    assert.equal(store.toView().sites.find((site) => site.id === "19")?.tokenSource, "manual");
    store.updateSite("19", { clearToken: true });
    assert.equal(store.toView().sites.find((site) => site.id === "19")?.hasToken, false);
    assert.equal(store.getToken("19"), "");

    assert.throws(() => store.updateSite("31", { endpoint: "ftp://bad" }), /Endpoint/);
    assert.throws(() => store.updateSite("31", { workspace: "relative/path" }), /绝对路径/);
    assert.throws(() => store.updateSite("31", { timeoutMs: "abc" }), /超时时间/);

    const before = store.getSite("31").workspace;
    assert.throws(() =>
      store.updateAll({
        sites: [
          { id: "31", workspace: "/tmp/valid-but-not-applied" },
          { id: "37", workspace: "not-absolute" },
        ],
      })
    );
    assert.equal(store.getSite("31").workspace, before, "校验失败不得部分落盘");

    const wrongKey = new ConfigStore({
      dataDir,
      env: {} as NodeJS.ProcessEnv,
      home,
      secret: "another-secret",
    });
    assert.throws(() => wrongKey.getToken("66"), /无法解密/);

    const added = store.addSite({
      id: "lab-node",
      name: "实验节点",
      endpoint: "https://10.0.0.99:8080/mcp",
      workspace: "/srv/lab",
      timeoutMs: 5_000,
      tlsVerify: false,
      enabled: true,
      token: "custom-secret-token",
    });
    assert.equal(added.id, "lab-node");
    assert.equal(added.builtin, false);
    assert.equal(added.hasToken, true);
    assert.equal(store.getToken("lab-node"), "custom-secret-token");
    assert.throws(
      () => store.addSite({ endpoint: "https://x/mcp", workspace: "/x", token: "t" , id: "lab-node" }),
      /已存在/
    );
    assert.throws(() => store.deleteSite("66"), /预设站点不可删除/);

    const reloaded = new ConfigStore({ dataDir, env: {} as NodeJS.ProcessEnv, home, secret: "unit-test-secret" });
    assert.equal(reloaded.toView().sites.length, 6);
    assert.equal(reloaded.getToken("lab-node"), "custom-secret-token");
    reloaded.deleteSite("lab-node");
    assert.equal(reloaded.toView().sites.some((site) => site.id === "lab-node"), false);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("ConfigStore 支持从本机 Token 文件导入并按 overwrite 控制覆盖", () => {
  const dataDir = tempDir("lan-ops-config-data-");
  const home = tempDir("lan-ops-config-home-");
  try {
    const store = new ConfigStore({
      dataDir,
      env: {} as NodeJS.ProcessEnv,
      home,
      secret: "unit-test-secret",
    });
    assert.equal(store.toView().sites.every((site) => site.hasToken === false), true);

    const configDir = path.join(home, ".config");
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(configDir, "ikc-lan-agent-token-147"), "file-147-token\n", { mode: 0o600 });
    fs.writeFileSync(path.join(home, ".bashrc"), "export LAN_AGENT_TOKEN=bashrc-19-token\n", { mode: 0o600 });

    const first = store.importLocalTokens();
    assert.deepEqual(
      first.filter((item) => item.imported).map((item) => item.id).sort(),
      ["147", "19"]
    );
    assert.equal(store.getToken("147"), "file-147-token");
    assert.equal(store.getToken("19"), "bashrc-19-token");

    fs.writeFileSync(path.join(configDir, "ikc-lan-agent-token-147"), "file-147-updated\n", { mode: 0o600 });
    const second = store.importLocalTokens();
    assert.equal(second.find((item) => item.id === "147")?.imported, false);
    assert.equal(store.getToken("147"), "file-147-token");

    const third = store.importLocalTokens({ overwrite: true });
    assert.equal(third.find((item) => item.id === "147")?.imported, true);
    assert.equal(store.getToken("147"), "file-147-updated");
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});
