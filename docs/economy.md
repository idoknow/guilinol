# 服务端权威经济

> 状态：现行
> 负责范围：钱、物品所有权、任务奖励、成就奖励由谁裁定，结算规则、结算接口和金额流水
> 代码入口：`lib/economy.ts`、`server/economy.mjs`、`lib/cloud-save.ts`、`server/helicopter.mjs`、`server/ownership.mjs`、`server/economy-catalog.mjs`、`web/src/game/economy-sync.ts`、`web/src/game/cloud-session.ts`、`server/economy-stats.mjs`、`web/src/admin-economy.ts`、`deploy/postgres/040-economy.sql`、`deploy/postgres/042-ledger-reject-detail.sql`、`scripts/test-economy.mjs`、`scripts/test-wallet.mjs`、`scripts/test-economy-server.mjs`、`scripts/test-economy-authority.mjs`
> 最后核对：2026-12-10

网上桂林的钱由服务端说了算：客户端照常本地记账保证手感，但只"报告行为"，服务端按规则裁定后入账，云存档里的余额以服务端钱包为准。本文档给改动经济、商店、任务奖励、成就的开发者用。

## 权威范围

| 归服务端裁定 | 留在客户端 |
|---|---|
| 余额、每笔金额变动（已上线） | 位置、动画、镜头 |
| 任务奖励与首通、成就奖励、观景点赏金（按金额裁定，已上线） | 任务过程（计时、洒汤、导航）、成就进度展示 |
| 服装、套装、电动车、改装等级的所有权（按购买流水核对，已上线） | 装备搭配、显示设置 |

## 怎么用

- **新玩法要发钱或扣钱**：仍调用钱包拥有者的命令（`web/src/game/commerce.ts` 的 `creditReward` / `applyFine` / `executePurchase`，或写入 `economy.txHistoryRing` 的同类函数），`refId` 用 `来源:引用`。发钱的来源要先登记到 `lib/economy.ts` 的 `REWARD_RULES` 或任务表，否则服务端拒绝入账（`UNKNOWN_SOURCE`），玩家下次同步时钱会消失。
- **任务奖励**：`settleMissionReward` 传 `startedAt`，会登记开始/结束时间作为证据一起提交。
- **看全服经济**：管理后台「用户与社区 → 经济与流水」。顶部查玩家，下面是全服：此刻存量（流通总额、中位 / P90 / P99 余额、最富 1% 持有占比）、顶栏时间窗内的创造与销毁（镜像柱状图 + 净变化线）、钱从哪来 / 到哪去（按来源）、交易活跃度、实时流水（每 5 秒刷新，可筛创造 / 销毁 / 后台，可暂停）、余额分布、最富 10 人、被拒绝的提交。统计每 30 秒刷新；点任何玩家跳到他的流水。口径见下文「全服统计」。
- **查某个玩家的钱**：管理后台「用户与社区 → 经济与流水」，输入 UID、账号 id 或完整昵称（不分大小写，重名时提示改用 UID）；或在用户详情点「金额流水 →」。可以冲正某一笔、加减余额（必须写原因，进流水和操作记录）。

## 数据流

```mermaid
sequenceDiagram
  participant C as 客户端
  participant S as API
  participant DB as player_wallets / player_ledger_txns
  C->>C: 本地记账（txHistoryRing），余额立即变化
  C->>S: POST /api/economy/settle 未结算的交易
  S->>DB: 逐笔 judgeTx，通过的入账，拒绝的记 player_ledger_rejects
  S-->>C: 权威余额 + 逐笔结果
  C->>S: GET/PUT /api/me/save
  S-->>C: 存档 money = 钱包余额（客户端提交的 money 被忽略）
```

`web/src/game/cloud-session.ts` 每次同步先调 `settleEconomy`（`web/src/game/economy-sync.ts`），再读写云存档。已提交的幂等键记在 `localStorage['glol.economy.acked.<账号>']`（最近 512 个）；这台设备第一次为某账号同步时，现有账本只记为基线、不重复提交（它们已体现在云存档余额里，并作为期初导入）。提交前按最短间隔排队（`lib/economy.ts` 的 `gapReadyCount`）：有 `minGapMs` 的奖励离同一 refId 上次提交不到间隔 + 2 s，它和它后面的交易都留到下一轮（保持先后顺序）；这类奖励被判 `TOO_SOON` 不标已处理、不当拒绝上报，过了间隔再交。离线攒下的两次摆摊结算一起提交时，第二笔不会再被拒收丢掉。

## 设计与接口

### 交易

客户端每笔金额变动生成一条交易，与存档 `economy.txHistoryRing` 同形：

| 字段 | 类型 | 说明 |
|---|---|---|
| `key` | string | 幂等键，账号内唯一（存档里的 `idempotencyKey`），`[\w.:-]{1,160}` |
| `kind` | `purchase` / `service` / `fine` / `refund` / `reward` | 客户端只能提交这五种 |
| `delta` | 整数，元 | 正数入账、负数扣款，不能为 0 |
| `refId` | string | `来源:引用`，如 `mission_delivery:noodle-01`、`fishing:sale`、`outfit_item:hat-01` |
| `at` | 整数，毫秒 | 客户端记账时间，允许比服务端早 7 天、晚 5 分钟 |
| `evidence` | `{startedAt, finishedAt}`，毫秒；`ids`：成就 id 列表；`world`：联机时辰/天气见证 `[{id, ms, r?, w?}]` | 任务奖励必填；成就奖励带这一笔领的成就 id（1–200 个）；依赖时辰/天气的成就在联机达成时带见证（≤64 条，见 [全服统一时间](world-time.md)「联机反作弊」） |

服务端专用种类：`opening`（期初余额）、`adjust`（管理员调整）、`reversal`（冲正）。历史流水里还有 `guest_merge`（游客合并，IDOK-1117 已删除，已有记录保留不回滚，后台照常显示），新流水不再产生。

### 裁定规则（`judgeTx`）

- **扣款**（`purchase` / `service` / `fine`）：`delta` 必须为负。余额不够时，罚款扣到 0，购买和服务拒绝（`INSUFFICIENT_FUNDS`）。
- **购买核价**：`outfit_item` / `outfit_preset` / `ebike_model` / `ebike_upgrade` / `ebike_visual` / `title` 按商品目录（`server/economy-catalog.mjs` 读 `web/src/game/catalog.ts`、`web/src/achievements/titles.ts`）查价：付得比目录价少拒绝（`PRICE_MISMATCH`），目录里没有的商品拒绝（`UNKNOWN_ITEM`），多付照实际扣。香烟、饮品、渔具、牌局、服务类不核价（价格在运行时决定或不产生物品），只核余额。
- **退款**（`refund`）：客户端只能退饮品（`drink:`）和三轮车押金（`trike_deposit:`，[三轮车行](tricycle-rental.md)），即 `CLIENT_REFUND_SOURCES`，其它来源一律 `NO_PURCHASE`；金额不能超过同一 `refId` 已扣、未退的金额（`OVER_TX_CAP`）。服务端退款（直升机未登机）直接记账。
- **调试造钱**：`cards:debug`、`achievement:verify_fund` 等（`isDebugRef`）线上一律拒收，只有本地验收服务端开 `GLOL_ECONOMY_DEBUG=1` 才放行。
- **实际入账为 0**（罚款时余额已为 0、余额已到上限）也记一行流水，占住幂等键，重交按 `replay` 返回。
- **任务奖励**（来源 `mission_delivery` / `mission_errand` / `mission_taxi` / `mission_race` / `mission_first_clear`，引用为 `web/src/missions/*.json` 的任务 id）：
  - 金额不超过 `missionPayoutCap`：首通或重复的基础赏金 + 满汤奖励；米粉含骑手补贴 ×1.3；出租加计价上限：与客户端每段计价的上限一致，里程按登记里程 × 1.3，时间按这段里程以 40 km/h 走完的秒数，再按 0.08 元/米 + 0.1 元/秒计。
  - 用时 `finishedAt - startedAt` 不少于 `missionMinDurationMs`：沿各步直线距离 ÷ 45 m/s（`TOO_FAST`）；同一任务两次入账间隔同样不少于此值（`TOO_SOON`）。
  - 首通每个账号一次（`ALREADY_CLAIMED`）。
- **其它入账**：查 `REWARD_RULES`，键为 `来源` 或 `来源:引用`，更具体的优先：

| 键 | 单笔上限 | 每天上限 | 间隔 |
|---|---|---|---|
| `spot_bounty` | 120 | 7200 | 每个观景点一次 |
| `achievement` | 20000 | 50000 | — |
| `newbie_tour` | 单步 / 章节最高额（现 200） | 全链总额（现 3690） | 每个步骤 / 章节一次 |
| `fishing` | 3000 | 20000 | — |
| `cards` | 5000 | 30000 | — |
| `shared_ebike_compensation` | 200 | 1000 | 10 分钟 |
| `mission_errand:mixue_staff_shift` | 180 | 5400 | 1 分钟 |
| `mission_errand:traffic_duty_jiefang` | 3000 | 15000 | 1 分钟 |
| `mission_errand:lishang_street_snap` | 300 | 3600 | 1 分钟 |
| `mission_errand:stall_suanye` / `stall_luosifen` / `stall_bbq` | 800 | 6000 | 30 秒 |
| `mission_errand:youcha_jinlongzhai` | 300 | 8000 | 15 秒 |

  "每天"按北京时间自然日（`shanghaiDay`）。不在表里的正数来源一律拒绝（`UNKNOWN_SOURCE`）。新玩法要发钱，先在这张表或任务表里登记。

  - `cards` 是封顶规则（`clamp`）：超过单笔或当天剩余额度时按上限入账，不整笔拒收；客户端一局输赢也按 ±5000 封顶（`web/src/cards/save-block.ts` `capCardsDelta`），赢输对称。
  - 额外核对（`guards`）：`server/economy.mjs` 的 `economyStore({guards})` 在规则判定通过后再逐个调用；返回 `{code, detail}` 就拒绝并记进 `player_ledger_rejects`（`042-ledger-reject-detail.sql` 加的 `detail` 列，没跑迁移时只记拒绝码）；guard 抛错按放行处理。线上由私有仓库的 `server/economy-guards.mjs` 提供（时辰/天气见证核对，拒绝码 `WORLD_*`）。
  - `achievement`：服务端有成就目录时，按 `evidence.ids`（或单领时 refId 里的 id）核对：id 必须在目录里且不重复（否则 `UNKNOWN_SOURCE`），金额不超过这些成就奖励之和（`OVER_TX_CAP`），任何一个已领过（单领 refId 或一键领取流水 `note` 里的 `ids:`）就拒绝（`ALREADY_CLAIMED`）。旧版一键领取（`achievement:batch:<n>` 不带 id）只按上表封顶。客户端一键领取按 20000 元一批分笔提交；服务端拒绝（除 `ALREADY_CLAIMED`）后客户端收到 `glol:economy-rejected` 事件，撤回这些成就的「已领取」，可以重领。
  - `newbie_tour`：新手带玩「桂林第一天」（[newbie-tour.md](newbie-tour.md)）。引用为 `newbie_tour:<步骤 id>` 或 `newbie_tour:chapter.<章 id>`，按 `lib/newbie-tour.ts` 的步骤表核额：不在表里 `UNKNOWN_SOURCE`，超过该步金额 `OVER_TX_CAP`，同一引用第二笔 `ALREADY_CLAIMED`。
  - `spot_bounty`：服务端有景点表（`web/src/play/spots.ts`）时，打卡点 id 不在表里拒绝（`UNKNOWN_SOURCE`）。
  - 奶茶打工、交通执勤的客户端单笔封顶与上表一致，结一次后至少隔 1 分钟才能再上岗（奶茶「休班中」，执勤提示「刚交过差」），避免下一笔被 `TOO_SOON` 拒收。
- 余额上限 99,999,999 元，入账超过时截断。
- 更严格的检测规则不放公开仓库，服务端通过 `JudgeContext.rules` 覆盖上表或额外拦截。

### 接口

| 接口 | 说明 |
|---|---|
| `POST /api/economy/settle` | 请求体 `{txs: SettleTx[]}`，1–32 笔。返回 `{balance, results: [{key, status: 'ok' \| 'replay' \| 'rejected', delta, code?}]}`。`replay` 表示同一幂等键已处理过。格式错误整批 400 |
| `GET /api/economy/wallet` | `{balance}` |
| `GET /api/admin/economy/ledger?q=<uid、账号 id 或完整昵称>&before=<seq>` | 钱包、流水（新到旧，每页 200 笔）、最近 100 笔被拒绝的提交；找不到 404，昵称重名 409（消息里列出 UID） |
| `GET /api/admin/economy/overview?from=<ISO>&to=<ISO>&bucket=<300000\|3600000\|86400000>&tz=<分钟>` | 全服统计（只读）：`stock` 此刻存量、`top` 余额前 10、`distribution` 余额分档、`flow` 区间流动合计、`series` 按桶的创造 / 销毁 / 期初 / 笔数 / 人数（`tz` 为本地时区偏移，按天分桶对齐本地零点）、`sources` 按来源的创造与销毁、`rejects` 被拒按原因、`recentRejects` 全服最近 20 笔被拒；窗口最长 92 天，参数不对 400 |
| `GET /api/admin/economy/feed?after=<seq>&limit=<n>` | 全服实时流水（不含期初），新到旧，最多 200 笔；`after` 传上次最大的 `seq` 只返回新的 |
| `POST /api/admin/economy/reverse` | `{txId, note}`：反向记一笔（余额不够扣到 0），每笔只能冲正一次 |
| `POST /api/admin/economy/adjust` | `{userId, delta, note}`：加减余额，`note` 必填 |

玩家接口都要求登录会话、同源 `Origin`（POST）和匹配的 `X-Save-Owner`。后台接口要求管理员，写操作同时写 `admin_audit`。服务端没就绪（未跑 `040-economy.sql` 或镜像里没有任务表）时返回 503 `economy_disabled`，客户端照旧只同步存档，服务端每分钟重试启用。

云存档 `GET/PUT /api/me/save`：有钱包时返回的 `save.money` 一律是钱包余额，PUT 里的 `money` 被替换成钱包余额再存。直升机票（`server/helicopter.mjs`）在分配座位时直接从钱包扣，幂等键 `heli:<票号>`；分配座位后没登机就离队或 60 秒超时，全额退回（`refund`，幂等键 `heli-refund:<票号>`），搭乘次数不回退。经济服务没启用（库没迁移、启动初期）时，PUT 里的 `money` 也不收：沿用库里存档的钱，没有存档按起始资金。

### 全服统计

口径（`server/economy-stats.mjs`）：

- **创造**：`delta > 0` 且不是期初（`kind='opening'`）的流水之和。后台调整、后台发放、冲正加回也算创造，另在 `adminCreated` 单列。
- **销毁**：`delta < 0` 的流水绝对值之和（购买、服务、罚款、后台扣减、冲正扣回），后台部分在 `adminDestroyed` 单列。
- **期初**：上线服务端钱包时按云存档导入的余额，单列 `opening`，不算创造。
- **回收率** = 销毁 ÷ 创造；**净变化** = 创造 − 销毁。全服存量变化 = 创造 − 销毁 + 期初。
- **来源**：`source`，为空的旧行（如直升机扣费）用 `ref_id` 冒号前的部分。
- 时间：`server_at`，旧行为空时用 `created_at`（秒）× 1000。

### 表

| 表 | 内容 |
|---|---|
| `player_wallets` | `user_id`、`balance`（0–99,999,999）、`updated_at`（秒）；`guest_merged` 列已停用（见下文「没有游客账户」） |
| `player_ledger_txns` | 每笔一行：`tx_id`、`seq`（入账顺序）、`idempotency_key`（账号内唯一）、`kind`、`source`、`delta`、`balance_after`、`ref_id`、`client_at` / `server_at`（毫秒）、`actor_id`（后台操作人）、`reversal_of`、`note` |
| `player_ledger_rejects` | 被拒绝的提交：幂等键、种类、金额、`ref_id`、原因 `code`、时间 |

迁移 `deploy/postgres/040-economy.sql` 可重复执行。API 服务运行时要能读到 `web/src/missions/*.json`（任务表），读不到时结算不启用。

### 物品所有权

云存档上传时（`PUT /api/me/save`），`server/ownership.mjs` 按购买流水过滤：

| 条目 | 承认的范围 |
|---|---|
| `wardrobe.ownedPresetIds` | 默认套装 + 原云存档里有的 + 流水里 `outfit_preset:<id>` |
| `wardrobe.ownedItemIds` | 默认单品 + 原有的 + 流水里 `outfit_item:<id>` + 上面承认的套装所含单品 |
| `wardrobe.equipped` | 穿着未承认单品的槽位换回默认穿搭 |
| `garage.vehicles` | 原有车辆（按车辆 id）保留；新车辆每辆要对应一笔同车型的 `ebike_model:<车型>` 购买 |
| 车辆 `upgrades` 各项等级 | 不超过该车原有等级与流水里买过的最高等级（`ebike_upgrade:<种类>:<等级>`）中较大者 |
| 车辆 `ownedVisualIds`（已拥有外观，IDOK-1115） | 该车原有的 + 出厂外观已含的 + 流水里 `ebike_visual:<id>`；库里该车还没有这个字段时，再承认它当时外观已完整包含的商品，并把服务端流水里只能装在这一辆车上的外观补登进去 |
| `owned`、`garage.activeVehicleId` | 跟随保留下来的车辆 |

被冲正的购买、被同一 `refId` 退款抵掉的购买、实付低于目录价的购买不再承认，但已经存进云存档的物品不追回。服装、车辆以外的物品（香烟包、称号、成就装饰）仍由客户端记录。服务端读不到商品目录 `web/src/game/catalog.ts` 时只核对钱、不核对物品。

### 没有游客账户与期初余额

- 必须登录才能玩，没有游客账户。本地存档里的钱、服装、车辆、香烟包、可卖的渔获登录后都不入账，以服务端钱包和购买流水为准（IDOK-1117 删除了 IDOK-934 的「游客合并」：它会把本地多出来的钱最多折算 2000 元，改 localStorage 就能白拿）。客户端 `mergeCloudAndLocalSave` 也只合并进度，钱和物品取云端。
- `player_wallets.guest_merged` 列保留但不再读写：发版是滚动更新，旧版 API 在新版上线前仍会查这一列，直接删列会让旧 Pod 报错；列本身无害，以后需要时再单独迁移删除。
- 记账时间早于该账号期初的交易（例如另一台设备上线前的账本随云存档同步过来）已经算在期初余额里，再提交时按 `replay` 返回、不入账。
- 现有云存档按 `openingBalance` 导入为期初余额：`040-economy.sql` 给有游戏存档的账号建钱包，`money` 截到 0–99,999,999，记一笔 `opening`；没有钱包的账号第一次访问时按同一规则懒建（没有游戏存档按 200 元）。

## 约束

- 不改经济数值（价格、奖励多少）；上表上限按现有玩法的最大单笔留余量，不影响正常收入。
- 一次 settle 最多 32 笔（`SETTLE_BATCH_MAX`）。

- 被拒绝的交易不会自动重交；客户端下次拉存档时余额回到服务端值，没有入账的购买对应的物品也会在上传时去掉。
- 登录前本地存档里的钱和物品不带入账号（没有服务端钱包和购买记录）。
- 账本环最多 64 笔：离线期间超过 64 笔，最早的会丢，丢的钱不会入账。

## 验收

```sh
npm run test:economy          # 规则单测，约 1 s
npm run test:unit             # 经济/任务/违章纯逻辑单测 + 覆盖率门槛，约 7 s，CI 每个 PR 跑（见 testing.md）；含 test-economy-authority.mjs：每件目录商品用真实钱包买一次再过服务端核价，退款、成就分批、棋牌/打车/打工/执勤上限对齐
npm run test:economy-server   # 真实 Postgres（docker）+ 真实 API 处理函数，约 15 s
npm run test:ebike-visual-ownership  # 电动车外观已拥有：重复购买不收费、旧档回填、G 键预设、服务端过滤，约 2 s
```

通过标准：两项全部通过。`test:economy-server` 覆盖：迁移导入期初余额且可重复执行；提交 99,999,999 元的存档、伪造 9 种结算请求（未登记来源、超上限、无扣款退款、正数购买、重复领观景点、瞬间完成任务、缺证据、不存在的任务），服务端余额只因合法的那一笔变化；米粉 ×2、出租、夜赛按客户端算法结算后，余额 = 流水求和，每笔 `balance_after` 链条一致；已删除的 `guest-merge` 接口返回 404，新账号伪造 500 万本地余额和没买过的衣服、车首次上传后余额仍是 200、只有一笔期初、物品被去掉；后台按 UID 查到全部流水和 8 笔被拒提交，冲正、重复冲正、调整余额；旧行（`server_at` 为空）不溢出，可按昵称查、重名给候选；全服统计的存量与钱包表一致、创造 − 销毁 + 期初 = 账本净额（合计与分桶都对得上）、来源拆分合计等于创造 / 销毁、按天分桶对齐本地零点，实时流水不含期初且 `after` 只返回新的；直升机票从钱包扣、未登机离队或超时全额退回；少付的目录商品和目录外商品被拒、客户端只能退饮品、0 元入账重交为 replay、成就按目录且同一成就只领一次（含一键领取）、编造的观景点被拒、经济服务未启用时云存档不收客户端余额；没买的服装、套装、电动车被去掉，改装等级被压回买过的等级，买过的保留。
