# 友商调研（南宁 Online 实时人数监测）

> 状态：现行
> 负责范围：管理后台友商调研页面、南宁 Online 实时人数定时采样与历史曲线查询接口
> 代码入口：`server/competitor-research.mjs`、`web/src/admin-competitor.ts`、`deploy/postgres/039-competitor-research.sql`
> 最后核对：2026-12-05

管理后台「友商调研」页面用于监测友商（南宁 Online，https://nanningol.com/ ）的实时在线人数变化，并将历史采样数据绘制为交互式曲线图，供运营侧做市场对比与活跃度分析。

## 怎么用

- **后台入口**：登录管理员账号进入 `/admin/`，在左侧「运营侧 → 概览与联机」导航中点击 **友商调研**（直达链接 `/admin/?view=competitor`）。
- **URL 参数**：
  - `compRange`：时间范围，支持 `1h`、`6h`、`24h`（默认）、`7d`、`30d`、`90d`。
  - `compSeries`：曲线维度，支持 `all`（默认，同时展示总在线、联机、单人）、`total`、`online`、`solo`。
  - `compCompare`：传 `1` 时在曲线上叠加「网上桂林联机」同期人数。
- **手动触发**：点击顶栏「立即检测」按钮可立刻向 `GET https://nanningol.com/v1/population` 发起一次实时采样并更新当前分钟记录与曲线。页面打开时每 30 秒自动刷新。

## 设计与接口

### 采集源与字段

服务端每 60 秒以 `GET` 请求 `https://nanningol.com/v1/population`（可通过环境变量 `COMPETITOR_NANNING_URL`、`COMPETITOR_POLL_MS`、`COMPETITOR_POLL_ENABLED=0` 覆盖，单次超时 5000 ms）。典型响应：

```json
{"maxPlayers": 3000, "online": 73, "solo": 95}
```

| 字段 | 类型 | 单位 | 说明 |
| --- | --- | --- | --- |
| `online` | integer | 人 | 南宁 Online 联机在线人数 |
| `solo` | integer | 人 | 南宁 Online 单人在线人数（缺省记为 0） |
| `total` | integer | 人 | 总在线人数（`online + solo`） |
| `maxPlayers` | integer \| null | 人 | 联机容量上限 |
| `latencyMs` | integer | ms | 本次 GET 请求耗时 |

### 存储结构（PostgreSQL）

迁移文件 `deploy/postgres/039-competitor-research.sql`（服务启动/写入时亦通过 `ensureCompetitorSchema` 幂等补齐）：

- `competitor_population_minute`：分钟级采样，保留 14 天，主键 `(competitor, ts)`。写操作使用事务级咨询锁（`pg_try_advisory_xact_lock(2239880)`），多副本部署不会重复写入。
- `competitor_population_hour`：小时级汇总（均值、总在线/联机/单人峰值及峰值时刻、样本数），保留 180 天，主键 `(competitor, ts)`。

### 管理接口

均沿用管理员会话 Cookie 鉴权（未登录返回 401，非管理员返回 403；POST 校验同源 Origin）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/competitor?range=24h` | 返回友商元信息、实时采样 `live`、最近成功值 `lastGood`、本服实时参照 `guilinLive`、区间统计 `summary`、曲线点位 `series`、按北京时间分日汇总 `daily`、最近 30 条原始分钟记录 `recent` 及本服联机同期曲线 `guilinSeries`。`1h`/`6h`/`24h` 返回分钟点，`7d`/`30d`/`90d` 返回小时汇总。 |
| `POST` | `/api/admin/competitor/poll` | 立即向友商接口发起一次 GET 检测并覆盖更新当前分钟落库点（并发合并且带 2 秒防抖），返回 `{ok, live}`。 |

## 约束

- 仅在 Node 服务端发起对友商接口的 GET 请求，避免浏览器跨域限制与前端刷接口；对手动检测做并发合并和 2 秒防抖，对定时采集做多副本咨询锁去重。
- 上游接口超时或返回非 200 时不写脏数据，后台明确展示异常原因并保留最近一次成功采样。

## 验收

```sh
node --import tsx --test scripts/test-competitor-research.mjs
npm run docs:check
```

验收标准：载荷解析、上游异常处理、PostgreSQL 分钟写入/小时汇总/查询聚合、管理员鉴权与 Origin 校验测试全部通过；管理后台桌面与手机端均可见独立「友商调研」按钮，能渲染实时数据、交互曲线图与每日汇总表。
