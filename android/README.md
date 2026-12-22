# LAN Ops Mobile（Android 独立运行版）

Android 端监控台 + 内置 DeepAgent。**不依赖 lan-ops-cluster 服务、不依赖外部 DeepAgent 服务**：

- 页面、站点配置、巡检、任务、文件、命令、批量、审计、DeepAgent Agent Loop 全部打包在 APK 内
  （来自仓库 `public/mobile/`，通过 Gradle `assets.srcDirs("../../public/mobile")` 直接打入）。
- `MainActivity.java`：WebView 加载 `file:///android_asset/index.html`，自动进入本机模式。
- `NativeBridge.java`：仅提供三项原生能力：
  - HTTP / SSE 网络桥（`requestAsync` / `startStream`），绕过 WebView CORS，支持内网自签证书
    （站点 / 模型配置关闭 TLS 校验时）；
  - Android Keystore AES-GCM 加密（`seal` / `unseal`），保存 MCP admin token 与模型 API Key；
  - 应用私有目录存储（模型配置、审计、会话）。
- 站点配置（含加密的 admin token）保存在 WebView `localStorage` 的 `lanops.cluster.v1` 中，
  关闭或重启应用后保留；加密密钥仍由 Android Keystore 保管，不写入浏览器缓存。
  旧版本的站点配置在首次启动时自动迁移，写入成功后删除旧副本；已有浏览器配置不会被旧副本覆盖。
  清除应用数据或卸载会丢失配置与密钥，不能仅复制浏览器密文到其他设备使用。
- 直接在手机上连接各 MCP 站点（HTTPS JSON-RPC）和配置的 OpenAI 兼容模型端点。

## 前置条件

- JDK 17
- Android SDK（`compileSdk = 35`，`minSdk = 26`），安装到 `ANDROID_HOME`
- Android Studio（推荐）或 Gradle 8.9+

本工程未提交 `gradle-wrapper.jar`；用 Android Studio 打开 `android/` 目录会自动使用本机 Gradle 同步，
或在已安装 Gradle 的机器上先执行 `gradle wrapper`。

## 构建与安装

```bash
cd android
# Android Studio：Open → 选择 android/ 目录 → Sync → Run

# 命令行（本机已装 Gradle 8.9+ 与 Android SDK 35）
gradle assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

### GitHub Actions 构建

在仓库 **Actions → Android APK → Run workflow** 运行构建（工作流合入默认分支后可手动触发）。
修改 `android/`、`public/mobile/` 或 Android 工作流的推送及拉取请求也会自动构建。
完成后下载 **Artifacts → lan-ops-mobile-debug**，解压得到 APK 和 `SHA256SUMS`。
将 APK 传到 Android 8.0 及以上设备，允许安装该来源的应用后即可安装。

该安装包使用调试签名，仅用于直接安装体验，不用于应用商店发布。不同构建的调试签名可能不同，
无法覆盖安装时需先卸载旧版（会清除本机配置和会话）；正式发布应使用固定且安全保存的发布密钥。
构建产物保留 30 天。

## 性能与响应

- 普通 HTTP 请求在原生后台线程池执行，通过请求 ID 异步回传结果；不再让 WebView JavaScript 等待
  同步网络调用返回。最多 6 个并发请求和 64 个排队请求，队列满时明确报错。
- JavaScript 请求等待上限为两倍配置超时加 5 秒（覆盖连接、读取及排队）；超时后忽略迟到回调。
  超时不代表远端操作已取消，写操作超时后应先确认远端结果，避免重复执行。
- Agent 流式文本按动画帧合并更新，同帧只更新一次气泡文本和滚动位置；结束或工具状态变化时仍完整刷新。
- 站点连接、MCP 握手、模型首字响应及服务器执行时间仍取决于网络和远端服务；可禁用暂时不可达的站点，
  并在站点配置中设置合适的超时。上述优化减少界面阻塞，不承诺降低远端处理时间。

## 使用（无需服务器）

1. 首次打开直接进入控制台（本机模式自动登录，无管理员 Token 页面）。
2. **更多 → 集群配置**：为需要的站点填写 MCP Endpoint 与 admin token（可在站点配置页“测试连接”）。
   手机需要能访问目标 MCP 主机所在网络；自签 HTTPS 保持“校验 TLS”关闭即可。
3. **总览 / 任务 / 批量 / 更多**：功能与桌面控制台一致，直接由手机访问 MCP 主机。
4. **Agent → 配置**：
   - 填写模型名称与 OpenAI 兼容模型 Endpoint（例如 `https://api.openai.com/v1` 或内网网关）；
   - 可配置 API Key、temperature、max_tokens、extra_body、是否忽略 TLS 校验、工作模式
     （`auto` / `approval`）；
   - 勾选要接入的 MCP 站点，点“测试模型”验证模型端点，再点“保存并同步 MCP”。
5. **Agent → 对话**：本机 Agent 直接调用模型，并把选中的 MCP 站点作为工具执行；
   `approval` 模式下写工具调用会先弹出审批卡片。会话保存在本机，可在 **Agent → 会话** 回看/删除。

> 手机必须能访问各 MCP 站点与所配置的模型端点；不再需要任何 cluster / deep-agent 中间服务。

## 对话、轮次与记忆

- 输入栏位于对话区底部，消息区独立滚动；“输入消息”仅为 placeholder，输入后消失，不会发送给模型。
- **Agent → 配置 → 每次任务最大自动循环轮次**：1～10000，默认 10000。这里的轮次指任务的模型/工具循环，
  不是聊天历史数量；人工审批后继续累计原任务的轮次。10000 轮可能产生较高模型费用，请按需调低。
- “停止”中止后续循环；已提交的远端命令不保证取消，重新执行前应先核实结果。
- 每个会话独立持久化记忆，最多保留 1000 条近期聊天记录。模型上下文超过 80 条或约 48000 字符时提前压缩，
  保留约 20 条最新记录（完整保留工具调用组），旧记录用当前模型合并为最多 8000 字符的滚动摘要。
  摘要会随下一轮请求提供给模型，可通过对话页“记忆”查看；摘要调用不占任务循环轮次，但会产生模型费用。
- 摘要是有损压缩，不保证保留所有细节；失败、截断或取消时不删除待压缩原记录并报告错误，不静默丢弃记忆。
  不同会话的记忆不共享；删除会话会同时删除其记忆。沿用最多 50 个最近会话的清理策略，运行中和待审批会话除外。

## 导入站点和模型配置

在 **更多 → 集群配置** 或 **Agent → 配置** 点击“导入站点 / 模型配置”，选择 JSON 文件或粘贴 JSON，
点击“验证并合并配置”。文件最多 1MB，一次最多 100 个站点。只在 APK / 浏览器本机模式提供此功能。
Android 使用系统文件选择器，不需要全盘存储权限；没有文件选择器时可以直接粘贴。

```json
{
  "version": 1,
  "cluster": {
    "settings": { "monitorIntervalMs": 30000, "statusTimeoutMs": 8000 },
    "sites": [
      {
        "id": "31",
        "name": "节点 31",
        "endpoint": "https://your-node.example/mcp",
        "workspace": "/workspace",
        "timeoutMs": 120000,
        "enabled": true,
        "tlsVerify": true
      }
    ]
  },
  "deepAgent": {
    "enabled": true,
    "workMode": "approval",
    "maxTurns": 10000,
    "linkedSiteIds": ["31"],
    "model": {
      "model": "your-model",
      "baseUrl": "https://your-model.example/v1",
      "temperature": 0.7,
      "maxTokens": 2048,
      "ignoreTls": false,
      "extraBody": {}
    }
  }
}
```

`cluster` 和 `deepAgent` 可以只提供其中一个；按站点 ID 合并，未提供的字段、Token 和 API Key 保持不变。
新增节点必须提供 `id`、`endpoint`、`workspace`、`token`；已有节点可用 `token` 更新凭证，
模型可用 `apiKey` 更新凭证。凭证在导入时重新加密，不接受其他设备的密文字段。
仅显式提供 `clearToken: true` 或模型的 `clearApiKey: true` 才会清除旧凭证。
所有字段验证通过后才保存；导入不自动测试连接或执行工具，保存失败会尝试恢复旧配置并显示错误。
请勿导入不可信配置；含明文凭证的 JSON 不要提交仓库，导入后妥善保管或删除。
