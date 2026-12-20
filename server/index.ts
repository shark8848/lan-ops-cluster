import { createApp } from "./app.ts";
import { APP_NAME, APP_VERSION } from "./version.ts";

const app = createApp();

app
  .listen()
  .then(({ url, host }) => {
    console.log(`[${APP_NAME}] v${APP_VERSION} 已启动：${url}`);
    console.log(`[${APP_NAME}] 数据目录：${app.store.dataDir}`);
    if (app.auth.source === "generated") {
      console.log(
        `[${APP_NAME}] 已生成管理员 Token：${app.auth.filePath}（权限 0600，请妥善保管；登录控制台需输入该 Token）`
      );
    } else if (app.auth.source === "env") {
      console.log(`[${APP_NAME}] 管理员 Token 来自环境变量（LAN_OPS_ADMIN_TOKEN）`);
    } else {
      console.log(`[${APP_NAME}] 管理员 Token 文件：${app.auth.filePath}`);
    }
    if (host === "0.0.0.0" || host === "::") {
      console.log(`[${APP_NAME}] 监听 ${host}（容器/反代模式）；请仅通过 127.0.0.1 端口映射或可信反代暴露`);
    } else if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
      console.warn(`[${APP_NAME}] 注意：当前监听 ${host}，请勿在不可信网络暴露 admin token 控制台`);
    }
  })
  .catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(`[${APP_NAME}] 端口已被占用；可设置 PORT 环境变量后重试`);
    } else {
      console.error(`[${APP_NAME}] 启动失败：${error.message}`);
    }
    process.exit(1);
  });

let closing = false;
function shutdown(signal: string): void {
  if (closing) return;
  closing = true;
  console.log(`[${APP_NAME}] 收到 ${signal}，正在关闭…`);
  void app.close().finally(() => process.exit(0));
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
