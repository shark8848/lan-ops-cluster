# LAN Ops Cluster

IKC LAN Operations MCP 的集群监管台（`lan-ops-agent` 的集群版本）：在同一页面里配置、管理和监控
`ikc-demo` 当前约定的 5 个 MCP 站点，不再逐个站点打开工具查看或修改配置。

## 管理的 5 个 MCP 站点

| 站点 | Endpoint | 默认工作区 | 默认 Token 环境变量 |
| --- | --- | --- | --- |
| 19 | `https://10.88.205.19:8180/mcp` | `/ikc/ikc-6.0` | `LAN_AGENT_TOKEN` |
| 147 | `https://10.86.25.147:8080/mcp` | `/easkapp/easkapp/lan-workspace` | `LAN_AGENT_TOKEN_147` |
| 31 | `https://10.88.155.31:8080/mcp` | `/home/ikc` | `LAN_AGENT_TOKEN_31` |
| 37 | `https://10.98.23.37:8080/mcp` | `/kms/lan-workspace` | `LAN_AGENT_TOKEN_37` |
| 66 | `https://10.88.155.66:8080/mcp` | `/ikc/lan-workspace` | `LAN_AGENT_TOKEN_66` |

站点列表、Endpoint 与工作区与 `ikc-demo/docs/MCP远程运维多站点.md` 保持一致，启动后均可在页面中修改。

## 功能

- **统一配置**：一张表单维护 5 个站点的名称、Endpoint、工作区、超时、TLS 校验、启用状态与
  admin token，并支持新增 / 删除自定义监控节点；支持单站配置与“测试连接”。Token 仅以
  AES-256-GCM 密文保存在本地 `data/cluster.json`，任何接口都不回显明文。
- **本机凭证导入**：首次启动自动从对应环境变量、`~/.config/ikc-lan-agent-token*`（19 兼容
  `~/.bashrc` 的 `LAN_AGENT_TOKEN`）读取；也可在“集群配置”页手动重新导入。
- **统一监控**：BFF 定时巡检 5 个站点的 `initialize` / `tools/list` / `system_status`，展示在线
  状态、探测延迟、系统负载、可用磁盘、在途任务、工具数量与延迟趋势；SSE 实时推送，可随时“立即巡检”。
- **任务中心（在途 + 历史）**：聚合所有启用站点的 `list_jobs`，按“全部 / 在途 / 历史”筛选，
  支持站点过滤、搜索、5 秒自动刷新；点击任务查看完整详情（状态、创建时间、退出码、actor、
  peer_ip、截断标记与完整输出），在途任务可取消并自动轮询到终态。
- **单站管理**：右侧抽屉提供运行状态、命令执行（`run_command` + `get_job` 轮询）、文件浏览器
  （`list_files` / `read_file`）、站点任务列表与详情（在途 / 历史筛选、`get_job` / `cancel_job`）、
  原始工具调用与站点配置。
- **批量运维**：向多个站点并行下发同一命令（内置主机概览、容器状态、磁盘空间、负载与内存预设），
  按站点汇总状态、退出码、耗时与输出。
- **审计**：记录配置变更、Token 导入、命令执行、工具调用与批量任务摘要；不记录 Token、密码、
  命令原文与完整请求体。
- **Android 独立版**：手机优先的监控台（底部导航、卡片式站点详情、Bottom Sheet 操作、SSE 实时同步、
  DeepAgent 对话）与完整业务内核打包进 APK；**不依赖 lan-ops-cluster 服务**，手机直接通过 MCP 访问站点。
- **本机 DeepAgent**：APK 内置 Agent Loop，可配置 OpenAI 兼容模型参数（model / base_url / api_key /
  temperature / max_tokens / extra_body / ignore_tls / work_mode），并直接以勾选的 MCP 站点为工具；
  支持流式回答、工具调用、人工审批与会话历史。集群模式 `/mobile/` 仍可选对接外部 deep-agent 服务。

## 移动端与 Android

- `public/mobile/` 是手机页面与**本机业务内核**：`local-backend.js` 实现了 MCP 查活/工具调用、巡检、任务、
  文件、命令、批量、审计与本机 DeepAgent；`local-boot.js` 在 Android/本机模式下把 `/api/*` 请求路由到该内核。
- `android/` 工程把 `public/mobile/` 直接打进 APK assets，WebView 加载 `file:///android_asset/index.html`
  后自动进入本机模式（无需登录、无服务器地址）。原生层只有：
  - `NativeBridge.java`：HTTP/SSE 网络桥（支持内网自签证书）、Android Keystore AES-GCM 加解密、应用私有存储；
  - `MainActivity.java`：WebView 容器与返回键处理。
- 构建与使用步骤见 `android/README.md`。
- 开发时也可在浏览器打开 `/mobile/?local=1` 运行同一套本机内核（浏览器直连 MCP / 模型端点，受浏览器
  CORS 与 TLS 策略限制；Android 通过原生网络桥不受 CORS 限制，并支持站点/模型关闭 TLS 校验）。
- 仍可用浏览器访问集群服务的 `/mobile/` 页面（远程模式）：页面与集群 API 同源，功能覆盖总览、站点详情
  （命令 / 文件 / 任务 / 工具 / 配置）、全局任务中心、批量运维、集群配置、审计与外部 DeepAgent 接入。
  手机浏览器远程访问控制台时，服务端需监听局域网地址并显式放行（仅限可信内网）：

```bash
HOST=0.0.0.0 LAN_OPS_ALLOW_REMOTE=1 PORT=5195 npm start
# 或在 docker-compose.yml 中给服务增加环境变量，并把端口映射调整为 LAN 可达地址
```

## DeepAgent 接入

### Android 本机模式（默认）

APK 内置 DeepAgent，不依赖任何服务端：

1. 在 **Agent → 配置** 填写模型名称与 OpenAI 兼容模型 Endpoint（如 `https://api.openai.com/v1` /
   内网网关），可选填 API Key、`temperature`、`max_tokens`、`extra_body`、忽略 TLS 校验与工作模式
   （`auto` / `approval`）。
2. 勾选要接入的 MCP 站点，点击 **保存并同步 MCP**（本机读取各站点 `tools/list` 并缓存工具定义）。
3. **Agent → 对话**：本机 Agent 直接调用模型，并把站点暴露为 `lanops_<站点ID>`（调用任意 MCP 工具）
   与 `lanops_<站点ID>_tools`（列出工具与 inputSchema）两个工具。`approval` 模式下写工具调用先弹出审批卡片。
4. MCP Token 与模型 API Key 由 Android Keystore AES-GCM 加密后保存在应用私有目录；配置、审计与会话也只保存在本机。

### 集群模式（可选：浏览器 `/mobile/` + 外部 deep-agent 服务）

集群服务通过 deep-agent 现有 HTTP API（默认 `http://127.0.0.1:5192`）接入：

1. 在 **Agent → 配置** 填写 deep-agent 地址与作用域：
   - 推荐填写 **作用域签名密钥**（与 deep-agent 的 `DEEP_AGENT_SCOPE_SECRET` 同值）、租户与用户；
     控制台每次请求时本地签发 10 分钟有效的 `X-IKC-Agent-Scope`。
   - 也可改用静态作用域 Token；经 BFF 工具需要时再填写 `X-IKC-Agent-Grant`。
   - `bridge 地址` 留空时使用当前访问控制台的地址；deep-agent 与服务不在同一台主机/容器时，
     填写 deep-agent 能访问到的控制台地址（如 `http://host.docker.internal:5195`）。
2. 配置模型参数（留空表示保持 deep-agent 远端值）：`model`、`base_url`、`api_key`、`temperature`、
   `max_tokens`、`extra_body`、`ignore_tls`、`work_mode`。点击“测试连接”可查看健康状态与远端 ready。
3. 勾选要接入的 MCP 站点，点击 **保存并同步 MCP**：
   - 控制台通过 deep-agent 单源 CRUD 接口登记禁用状态的 `lan-ops-bridge` 源（携带随机 bridge token），
     不整段覆盖 deep-agent 其它检索源，避免掩码凭证被写坏；
   - 为每个勾选站点生成两个声明式外部工具：`lanops_<站点ID>`（调用任意 MCP 工具）与
     `lanops_<站点ID>_tools`（列出工具名与 inputSchema）；保留 deep-agent 已有的其它外部工具；
   - 同步时只替换以 `lanops_` 开头的外部工具；`tools.external` 上限 32 个，每个站点占 2 个。
4. DeepAgent 调用 `lanops_<站点ID>` 时，请求经 `POST /api/agent/mcp-bridge/:siteId`（Bearer bridge token
   鉴权）转发到对应 MCP 站点，仍复用控制台保存的 admin token、TLS 设置与审计，不把站点 Token 暴露给
   deep-agent 或模型。
5. **Agent → 对话** 使用 SSE 流式展示回答、工具调用与耗时；`approval` 模式下收到 `tool_approval`
   时在气泡内批准/拒绝后继续。**Agent → 会话** 可回看与删除当前作用域的历史会话。

DeepAgent 连接密钥、模型 api_key 与 bridge token 均以与站点 Token 相同的主密钥 AES-256-GCM 加密保存在
`data/deepagent.json`（0600），任何接口只回显是否已配置。

## 快速开始

要求 Node.js `>=24.20`（直接运行 TypeScript，无运行时依赖）。

```bash
cd /home/sharkyai/lan-ops-cluster
npm start
# 首次启动会生成管理员 Token：data/admin-token（权限 0600）
cat data/admin-token
# 浏览器打开 http://127.0.0.1:5195，输入管理员 Token 登录
```

开发模式：`npm run dev`。默认只监听 `127.0.0.1:5195`，通过 `HOST` / `PORT` 环境变量调整。

### Docker 镜像与自动启动（推荐）

本地镜像使用已有的 `node:24-slim`（不自动联网拉取），镜像内只包含服务端与静态页面，运行时数据挂载到项目 `data/` 目录：

```bash
cd /home/sharkyai/lan-ops-cluster
npm run image:build      # 构建 lan-ops-cluster:0.1.0 与 lan-ops-cluster:latest
npm run image:start      # 停止旧的本机 Node 进程 → docker compose up -d → 等待健康检查
docker ps --filter name=lan-ops-cluster
docker logs -f lan-ops-cluster
npm run image:down       # 停止并移除容器（不删除 data/）
```

- 端口只映射到宿主机回环：`127.0.0.1:5195:5195`；容器内 `HOST=0.0.0.0`。
- `restart: unless-stopped`：容器异常退出或 Docker 服务启动时自动拉起；本机 Docker 服务已启用开机自启。
- 数据目录 `./data:/app/data` 保留 `admin-token`、`cluster.json`、`master.key` 与 `audit.jsonl`；容器以 `node`（UID/GID 1000）运行。
- 健康检查使用管理员 Token 请求已鉴权的 `/api/health`；`scripts/start.sh` 会等应用就绪与 `healthy` 后返回。
- 无 `cap_add`、丢弃全部 capabilities，并启用 `no-new-privileges`。

### 管理员 Token 与登录

- 与 LAN Agent 一致：首次启动（安装）自动生成 `data/admin-token`（0600）；
  也可用 `LAN_OPS_ADMIN_TOKEN`（或 `LAN_OPS_CLUSTER_ADMIN_TOKEN`）环境变量覆盖，此时不写文件。
- 登录页沿用 LAN Agent 的双栏风格（深绿说明区 + 白底登录区）；登录后 Token 仅保存在当前页面内存中，
  不写入浏览器存储，刷新页面或退出登录后需重新输入。
- 所有 `/api/*`（包括 SSE）都要求 `Authorization: Bearer <admin token>`；未携带或错误返回 `401`。
  管理员 Token 与各节点 MCP admin token 相互独立，不通用。

### 配置 admin token

三种方式任选：

1. 页面 → **集群配置** → 在每个站点填写 admin token → 保存全部配置；
2. 页面 → **集群配置** → **导入本机 Token**（只补缺失）或 **覆盖导入**；
3. 启动前导出 `LAN_AGENT_TOKEN` / `LAN_AGENT_TOKEN_147` / `LAN_AGENT_TOKEN_31` /
   `LAN_AGENT_TOKEN_37` / `LAN_AGENT_TOKEN_66`（或使用 `~/.config/ikc-lan-agent-token*`），
   首次启动自动导入。

本机凭证位置见 `ikc-demo/docs/MCP远程运维多站点.md`；Token 不会出现在接口响应、日志或审计中。

## 数据与安全

- `data/cluster.json`：站点配置与加密后的 Token（权限 `0600`，目录 `0700`）。
- `data/admin-token`：控制台管理员 Token（首次启动生成，权限 `0600`；环境变量覆盖时不生成）。
- `data/master.key`：未配置 `LAN_OPS_CLUSTER_SECRET` 时生成的本地加密主密钥（权限 `0600`）。
  若更换或丢失主密钥，已有密文无法解密，需要重新配置 Token。
- `data/deepagent.json`：DeepAgent 连接配置、模型参数与加密后的作用域密钥 / 模型 api_key / bridge token
  （权限 `0600`）。`lan-ops-bridge` 使用独立 bridge token，与管理 Token、站点 Token 互不通用。
- `data/audit.jsonl`：审计日志（最近 300 条加载到内存，接口最多返回 500 条）。
- **Android 本机模式**：站点 / DeepAgent 配置、审计与会话保存在应用私有目录（`lanops-store/`）；
  MCP admin token 与模型 API Key 由 Android Keystore AES-GCM 加密后落盘，接口与页面只回显是否已配置。
- 服务仅接受回环 Host / 同源请求，默认绑定 `127.0.0.1`；不要直接暴露到不可信网络。远程访问请用
  SSH 隧道，或明确设置 `HOST` 并评估 `LAN_OPS_ALLOW_REMOTE=1` 的风险。
- 工具调用与命令执行使用站点 admin token 的完整权限，写操作（`run_command` / `write_file` /
  `cancel_job` / `stage_release` / `activate_release`）在页面中会二次确认。

## 接口

统一响应：成功 `{ "ok": true, "data": ... }`，失败 `{ "ok": false, "error": { "code", "message" } }`。

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/admin/session` | 校验管理员 Bearer Token 并返回登录态（`role=admin`、`peer_ip`） |
| `GET /api/health` | 服务健康状态 |
| `GET /api/overview` | 集群快照（站点配置视图 + 运行态 + 历史采样） |
| `GET /api/sse` | 快照 SSE 推送（`event: snapshot`） |
| `POST /api/refresh` | 立即巡检全部站点或指定 `ids` |
| `PUT /api/config` | 批量保存站点配置与巡检设置 |
| `PUT /api/sites/:id` | 保存单站配置 |
| `POST /api/sites/import-local` | 从本机环境变量 / Token 文件导入 |
| `POST /api/sites/:id/test` | 用草稿配置测试连接 |
| `GET /api/sites/:id/tools` | 刷新工具列表 |
| `POST /api/sites/:id/call` | 原始 MCP 工具调用 |
| `GET /api/sites/:id/files?path=` | `list_files` |
| `GET /api/sites/:id/file?path=&offset=&limit=` | `read_file` |
| `GET /api/sites/:id/jobs` | `list_jobs` |
| `GET /api/sites/:id/jobs/:jobId` | `get_job` |
| `POST /api/sites/:id/jobs/:jobId/cancel` | `cancel_job` |
| `GET /api/jobs` | 聚合所有启用站点的在途与历史任务（可按 `ids` 过滤） |
| `POST /api/sites` | 新增自定义监控节点（返回节点与快照） |
| `DELETE /api/sites/:id` | 删除自定义监控节点（预设节点只能停用） |
| `POST /api/sites/:id/command` | 执行命令并轮询到终态 |
| `POST /api/batch` / `GET /api/batch` / `GET /api/batch/:id` | 批量命令任务 |
| `GET /api/audit?limit=` | 审计日志 |
| `GET /mobile/` | 手机优先的移动监控台（浏览器远程模式；Android APK 内置同一套页面与 `local-*.js` 本机内核） |
| `GET /api/deepagent` / `PUT /api/deepagent` | DeepAgent 连接、模型参数与 MCP 接入配置（集群模式；本机模式由内置内核提供同名接口） |
| `POST /api/deepagent/test` | 测试 DeepAgent 健康与作用域配置 |
| `GET /api/deepagent/remote` / `GET /api/deepagent/tools` | 读取 DeepAgent 远端配置 / 工具视图 |
| `POST /api/deepagent/sync` | 将模型参数与勾选站点的 MCP 工具同步到 DeepAgent |
| `POST /api/deepagent/chat` / `POST /api/deepagent/approve` | DeepAgent 对话 / 审批续跑 SSE 代理 |
| `GET /api/deepagent/sessions` / `GET\|DELETE /api/deepagent/sessions/:threadId` | DeepAgent 会话列表 / 详情 / 删除 |
| `POST /api/agent/mcp-bridge/:siteId`（`/tools`） | 供 deep-agent 外部工具调用的 MCP bridge（独立 bridge token 鉴权） |

## 测试与类型检查

```bash
npm test
npm run typecheck   # 需要安装 devDependencies（typescript / @types/node）
```

测试使用 Node 内置测试运行器与本地假 MCP / 假 DeepAgent / 假 OpenAI HTTP 服务，覆盖 JSON/SSE 响应、
会话头、工具结果解析、Token 加密与脱敏、巡检状态、配置接口、命令轮询、批量任务、DeepAgent 模型参数同步、
MCP bridge、对话 SSE 代理、静态页面，以及 Android 本机独立内核（`public/mobile/local-backend.js`）的
MCP 巡检、DeepAgent 工具调用/流式回答/审批/会话。

Android 工程需要 Android SDK 35 与 JDK 17 构建；当前开发环境未安装 Android SDK / Gradle，
因此本仓库的自动化测试只校验 `/mobile/` 页面与接口，未在本机产出 APK。
