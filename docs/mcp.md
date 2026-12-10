# 网上桂林 MCP 服务

> 状态：现行
> 负责范围：`POST /mcp` 的 JSON-RPC 2.0 接口、19 个工具的行为与它们的安全边界
> 代码入口：`server/mcp.mjs`、`server/bucket.mjs`、`scripts/test-mcp.mjs`
> 最后核对：2026-12-09

给聊天机器人（LangBot Cloud 上的 QQ / 飞书机器人）和运维脚本用的只读数据出口。传输层是无状态 JSON-RPC：
每个 HTTP 请求独立处理，不保存会话，多副本滚动更新不会断连。

## 怎么用

```sh
# 健康检查（不需要令牌），只回服务名和版本
curl -s https://glol.rcpd.cc/mcp

# 带令牌调用：Authorization: Bearer $MCP_TOKEN
curl -s -X POST https://glol.rcpd.cc/mcp \
  -H "Authorization: Bearer $MCP_TOKEN" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call",
       "params":{"name":"db_query","arguments":{"sql":"select count(*) from users"}}}'
```

协议版本 `2024-11-05`，`serverInfo` 为 `{name: "glol", version: "1.0.0"}`。支持批量（最多 20 条）。

## 设计与接口

### 反馈与设置（会写库）

| 工具 | 行为 |
|---|---|
| `feedback_list` | 按状态/类型/关键词列反馈，游标分页 |
| `feedback_get` | 单条反馈全貌：正文、照片、状态时间线、对话、工单与 PR |
| `feedback_reply` | 以协调人身份回复；可一并改状态；`request_id` 幂等 |
| `feedback_set_status` | 按站点状态机改状态（不可跳级，会触发邮件） |
| `feedback_stats` | 近 N 天按状态/类型的统计 |
| `pending_messages` | 还没转发到 Multica 的消息（已结案的不再列出） |
| `site_stats` | 用户/验证/24h 新增/封禁、待处理反馈、在线人数 |
| `users_search` | 按 UID / 昵称 / 邮箱搜用户 |
| `settings_get` / `settings_set` | NPC、广场大屏、画质、烟雾四类运行设置（写 `admin_audit`，actor=`mcp`） |
| `audit_tail` | 最近的后台操作审计 |

### 全量数据（只读）

| 工具 | 行为 |
|---|---|
| `db_tables` | public schema 的表目录：列数、行数估计、占用大小；`exact=true` 逐表精确计数 |
| `db_schema` | 单表列/类型/可空/默认值、索引、外键（同一可重复读快照内取） |
| `db_query` | 受限只读 SQL，见下方约束 |
| `db_stats` | 库大小、连接分布、最大的表与死行、超过 10 秒的慢查询、等待锁、最耗时语句 |
| `ops_status` | 进程时长/内存、库与队列积压、在线玩家、对象存储用量 |
| `business_stats` | 运营概览：新增用户、活跃玩家、钱包总额与流水、反馈、游戏时长、作弊事件 |
| `live_status` | 联机服实时状态（`/admin/state`）：进程、玩家、封禁、事件、聊天、活动 |
| `storage_stats` | 桶用量：对象数、总字节、按前缀分组的前 12 项 |

`db_query` 的约束，四条同时生效：

1. 只接受 `SELECT` / `WITH` / `TABLE` / `VALUES` 开头，且只有一条语句（带引号字符串与注释里的分号不算分隔符）；
2. `BEGIN TRANSACTION READ ONLY`，写库语句由数据库拒绝（SQLSTATE 25006）；
3. 游标 `DECLARE ... FETCH n+1`，行数在服务端截断；单个字段超过 4000 字符、单次结果超过 200 000 字符都会截断；
4. 查询文本里出现 `salt` / `digest` / `password` / `token` / `secret` / `api_key` 等凭据列名直接拒绝——按输出列名打码挡不住 `select digest as x`。

## 约束

- **失败关闭**：未配置 `MCP_TOKEN` 时所有调用返回 503，绝不匿名开放公网写入。
- **令牌比较**用常数时间，令牌只从环境变量读，不落日志、不回显。
- **配额**：单进程 60 秒内 240 次调用（按每条 JSON-RPC 调用计，批量不放大）；只读查询同时最多 3 条。
- **禁用函数**：`pg_sleep`、`pg_read_file`、`pg_ls_dir`、`lo_import`、`dblink`、`pg_terminate_backend`、`pg_advisory_lock` 系列等；`U&"..."` Unicode 转义标识符一律拒绝。
- **打码**：`salt` / `digest` / `password` / `token` / `secret` / `api_key` 等列返回前替换成 `***`。
- **实时状态默认不含身份**：`live_status` 只有显式传 `include_identity: true` 才返回 `ip` / `fp` / `sessionId` / `id`，`session-device` 事件默认不返回。
- 内部地址（rt、MinIO）只从部署环境变量读，不写进本仓库。

## 验收

```sh
# 需要一台能连到测试库的机器：GLOL_TEST_DATABASE_URL 指向 glol_mcptest
GLOL_TEST_DATABASE_URL=... MCP_TOKEN=test-token node --import tsx scripts/test-mcp.mjs
# 期望：111/111 passed（含工具清单、鉴权、写拒绝、打码、配额路径）
```

线上探针：

```sh
curl -s https://glol.rcpd.cc/mcp                       # {"ok":true,...}
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://glol.rcpd.cc/mcp -d '{}'   # 401
```
