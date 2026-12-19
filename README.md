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
- `data/audit.jsonl`：审计日志（最近 300 条加载到内存，接口最多返回 500 条）。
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

## 测试与类型检查

```bash
npm test
npm run typecheck   # 需要安装 devDependencies（typescript / @types/node）
```

测试使用 Node 内置测试运行器与本地假 MCP HTTP 服务，覆盖 JSON/SSE 响应、会话头、工具结果解析、
Token 加密与脱敏、巡检状态、配置接口、命令轮询、批量任务与静态页面。
