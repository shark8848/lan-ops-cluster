import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../server/app.ts";
import { syncDeepAgent } from "../server/deepagent.ts";
import { startFakeDeepAgent } from "../tests/fake-deepagent.ts";
import { startFakeMcpServer } from "../tests/fake-mcp.ts";

/**
 * 本地浏览器模拟环境：临时数据目录 + 假 MCP 站点（31/66）+ 假 DeepAgent。
 * 不读取仓库真实 data/，不访问任何真实 MCP 主机，退出后自动清理临时目录。
 *
 * 用法：npm run sim:mobile   （可选 SIM_PORT=5195）
 */

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ADMIN_TOKEN = process.env.SIM_ADMIN_TOKEN || "sim-admin-token";
const SCOPE_SECRET = "ikc-dev-scope-secret";
const PORT = Number.parseInt(process.env.SIM_PORT ?? process.env.PORT ?? "", 10) || 5195;
const HOST = "127.0.0.1";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lan-ops-sim-"));
let fakeMcp31: Awaited<ReturnType<typeof startFakeMcpServer>> | null = null;
let fakeMcp66: Awaited<ReturnType<typeof startFakeMcpServer>> | null = null;
let fakeAgent: Awaited<ReturnType<typeof startFakeDeepAgent>> | null = null;
let app: ReturnType<typeof createApp> | null = null;
let closing = false;

async function shutdown(exitCode = 0): Promise<void> {
  if (closing) return;
  closing = true;
  try {
    app?.monitor.stop();
    if (app) await app.close();
    if (fakeAgent) await fakeAgent.close();
    if (fakeMcp66) await fakeMcp66.close();
    if (fakeMcp31) await fakeMcp31.close();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    process.exit(exitCode);
  }
}

async function main(): Promise<void> {
  fakeMcp31 = await startFakeMcpServer({
    token: "sim-token-31",
    version: "1.31.0-sim-b",
    workspace: "/sim/31",
  });
  fakeMcp66 = await startFakeMcpServer({
    token: "sim-token-66",
    version: "1.31.0-sim-a",
    workspace: "/sim/66",
  });
  fakeAgent = await startFakeDeepAgent({
    scopeSecret: SCOPE_SECRET,
    scopeTenant: "lan-ops",
    scopeUser: "admin",
  });

  app = createApp({
    dataDir,
    env: {} as NodeJS.ProcessEnv,
    home: dataDir,
    secret: "sim-master-secret",
    autoPoll: false,
    monitorIntervalMs: 15_000,
    publicDir: path.join(PROJECT_ROOT, "public"),
    adminToken: ADMIN_TOKEN,
  });

  app.store.updateAll({
    settings: { monitorIntervalMs: 15_000, statusTimeoutMs: 5_000 },
    sites: [
      { id: "19", enabled: false },
      { id: "147", enabled: false },
      {
        id: "31",
        name: "模拟站点 31",
        endpoint: fakeMcp31.url,
        workspace: "/sim/31",
        timeoutMs: 5_000,
        tlsVerify: false,
        token: "sim-token-31",
        enabled: true,
      },
      { id: "37", enabled: false },
      {
        id: "66",
        name: "模拟站点 66",
        endpoint: fakeMcp66.url,
        workspace: "/sim/66",
        timeoutMs: 5_000,
        tlsVerify: false,
        token: "sim-token-66",
        enabled: true,
      },
    ],
  });

  const started = await app.listen(PORT, HOST);

  app.deepagent.update({
    enabled: true,
    baseUrl: fakeAgent.url,
    bridgeBaseUrl: started.url,
    scopeTenant: "lan-ops",
    scopeUser: "admin",
    scopeSecret: SCOPE_SECRET,
    linkedSiteIds: ["31", "66"],
    workMode: "auto",
    model: {
      model: "sim-model",
      baseUrl: "http://127.0.0.1:4000/v1",
      apiKey: "sk-sim-model-key",
      temperature: 0.2,
      maxTokens: 4096,
      extraBody: null,
      ignoreTls: false,
    },
  });

  let syncNote = "DeepAgent MCP 工具预同步成功";
  try {
    await syncDeepAgent(app.deepagent, app.store, started.url);
  } catch (error) {
    syncNote = `DeepAgent 预同步失败（可在页面手动重试）：${error instanceof Error ? error.message : String(error)}`;
  }

  app.monitor.start();

  console.log("");
  console.log("LAN Ops 本地模拟环境已启动（临时数据，不访问真实主机）");
  console.log(`  移动端页面 : ${started.url}/mobile/`);
  console.log(`  桌面端页面 : ${started.url}/`);
  console.log(`  管理员 Token: ${ADMIN_TOKEN}`);
  console.log(`  模拟 MCP   : 31 → ${fakeMcp31.url}；66 → ${fakeMcp66.url}`);
  console.log(`  模拟 Agent : ${fakeAgent.url}（已预填连接与模型参数）`);
  console.log(`  ${syncNote}`);
  console.log("");
  console.log("浏览器测试提示：");
  console.log("  1. 打开移动端页面，登录后按 F12 → 切换设备工具栏（Ctrl+Shift+M），选 Pixel 7 / iPhone 尺寸。");
  console.log("  2. 总览/任务/批量/更多：验证巡检、SSE 实时状态、文件、命令、任务取消与批量输出。");
  console.log("  3. Agent → 对话：发送任意消息看流式回答与工具卡片；消息包含 need-approval 可触发人工确认。");
  console.log("  4. Agent → 配置：地址、作用域密钥与模型参数已预填，可点“测试连接 / 读取远端配置 / 保存并同步 MCP”。");
  console.log("  5. 控制台会写临时目录，按 Ctrl+C 退出后自动清理。");
  console.log("");
}

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

main().catch(async (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.error(`端口 ${PORT} 已被占用，可指定其它端口：SIM_PORT=5196 npm run sim:mobile`);
  } else {
    console.error(`模拟环境启动失败：${error.message}`);
  }
  await shutdown(1);
});
