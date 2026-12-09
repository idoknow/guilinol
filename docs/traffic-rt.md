# 服务端城市车流

> 状态：现行
> 负责范围：街面小汽车和人行道行人由联机服务（rt）统一运算并下发：托管范围、生成回收、兴趣管理、二进制帧、客户端插值、运营面板数据、性能预算
> 代码入口：`lib/traffic-core/city.mjs`、`lib/traffic-core/city-peds.mjs`、`lib/traffic-core/sidewalks.mjs`、`lib/traffic-core/wire.mjs`、`web/src/traffic/rt-feed.ts`、`web/src/traffic/rt-cars.ts`、`web/src/traffic/rt-peds.ts`、`web/src/admin-traffic-flow.ts`、`web/src/admin-traffic-view.ts`、`web/src/admin-traffic-map.ts`、`scripts/bench-city-traffic.mjs`、`scripts/verify-rt-cars.mjs`、`scripts/test-city-peds.mjs`
> 最后核对：2026-12-09

街面小汽车由服务端权威：所有玩家看到的是同一批车，rt 跑一份全城车辆核心（[通用车辆核心](traffic-vehicles.md)），按玩家位置下发附近的车。没有单人模式，浏览器不自己生成街面车：没连上 rt（还在连、rt 重启、断线）时街上没有车，连上后由 rt 补齐。只有本机验收（`web/src/ui/mp-pref.ts` 的 `localSimAllowed()`：127.0.0.1 上的深链、不连联机服）浏览器跑同一份核心。灯色由世界时间算出（[红绿灯](traffic-signals.md)），不依赖 rt。

范围：街面小汽车和人行道行人。行人由 `city.mjs` 里的 `city-peds.mjs` 运行同一份[行人核心](traffic-pedestrians.md#服务端行人)，在玩家附近的人行道上自由走动，和车放在同一帧下发（`rt-peds.ts` 显示）；联机时浏览器不再自己生成人行道行人和过街行人。电动车仍在客户端（`web/src/traffic/core-peds.ts`）；离线验收（`localSimAllowed()`）时行人也照旧由浏览器生成。公交见 `lib/bus-fleet.mjs`，出租车与执勤车流的迁移在 IDOK-1165。

## 怎么用

```js
import {createCityTraffic} from '../lib/traffic-core/city.mjs'

const city = createCityTraffic(graph) // 世界包 roads/graph.json.gz（formatVersion ≥ 8，含 junctions）
setInterval(() => {
  city.setPlayers([{id, x, z, fresh, wants, ground, radius, half}]) // 每个在线玩家一行
  city.step(0.1, Date.now()) // 服务器时间 = 世界时间（ms）
  for (const {id, frame} of city.frames()) send(id, frame) // Uint8Array，首字节 0x54
}, 100)
city.admin() // 运营面板数据
city.entity(42) // 单车状态机快照
```

浏览器端不用直接调用：`net.ts` 在 `join` 里声明 `traffic1`，收到首字节 `0x54` 的二进制帧交给 `rtTraffic.receive`；街面 `Traffic` 每步调用 `RtCars.step`。

| 命令 | 作用 |
| --- | --- |
| `npm run bench:city-traffic -- <世界目录> --players 50 --seconds 180` | 压测：50 名玩家分散在城区，输出交通 tick p50/p95、CPU 时间、每名玩家下行字节/秒（预算不过退出码 1）；新生代与 rt worker 一致（32 MB 半空间） |
| `npm run verify:rt-cars -- <世界目录>` | 客户端切换回归：离线 → 联机 → 断线 → 重连，检查接管比例、与服务端位置偏差、视野内没有车突然消失 |

两个命令都要含路口数据的完整世界包（`world:dev` 的开发世界没有 `junctions` 时会直接报错）。

## 设计

### 托管范围与生成回收

- **活跃范围**：以每名在线玩家为中心。车辆在玩家 240–340 m 处生成，任何玩家 380 m 内都没有时回收；离所有玩家都超过 380 m 的地方不模拟车，只有信号时钟（灯色是世界时间的纯函数，随时可求）。380 m 小于 512 m 格子，所以总在玩家所在格和相邻格之内。
- **全体视野外**：生成和回收的位置必须离每一名「观察者」都超过 230 m（浏览器只显示 200 m 内的车）。刚进服 3 s 内的玩家还没画出任何东西，不算观察者，这期间可以在他身边 25 m 外直接补车，免得一进服街上是空的。一个 tick 里移动超过 80 m 的玩家（传送、复位）同样从那一刻起按刚进服算 3 s，落点的街上立刻补满车和行人。车辆核心第 3 级死锁移除也用同一个判定。
- **密度**：每名玩家 340 m 内想要 60 辆 × 时段系数（早晚高峰 1.0、白天 0.85–0.95、深夜 0.22–0.4）。全城上限 900 辆；需求超过上限时所有玩家按同一比例降低（运营面板「密度系数」）。每 tick 最多生成 24 辆。
- **自适应上限**：每 5 s 看最近 100 个 tick（模拟 + 编帧，含行人）的中位数：超过 7.5 ms 就把车的实际上限降到当前车数的 90%（最低 250）、行人上限降到当前人数的 90%（最低 300），低于 5.6 ms 就每次加 25 辆车、40 名行人，直到 900 辆 / 1800 人。超出上限的车从离玩家最远、没人看得见的开始回收（每 tick 最多 12 辆）。按中位数而不是 p95 调，是因为共享虚拟机上 p95 主要由宿主 CPU 抖动决定，追它只会白白减车；中位数 7.5 ms 在安静的 CPU 上对应 p95 约 10–13 ms（行人上服务端后从 6 ms 放宽，见「性能」的对照）。运营面板「上限」显示实际值。
- **路线**：服务端的车只在玩家附近活动，用「沿合法连接向前走 400–1200 m、随机转弯」作行程，不做全城 A*（浏览器离线核心仍是 A→B 行程）。靠近停止线 45 m 内生成的车从静止起步。
- **细节层次**：离所有玩家都超过 250 m 的车（不会下发给任何人）每 4 个 tick 推进一次、步长 ×4，按 id 错开（车辆核心的 `lodSkip` / `lodScale`）。
- **障碍**：站在地面上的玩家（步行、开车、骑车；直升机、无人机、船、隐身 GM 除外）都传给车辆核心，车会停在玩家后面、按规则让行；开车的玩家按半长 2.3 m、半宽 1 m 计。

### 同步协议（`wire.mjs`）

rt 每 100 ms 给每名声明了 `traffic1` 的玩家发一帧二进制（小端）：

| 段 | 内容 |
| --- | --- |
| 头（28 B） | `u8 0x54` · `u8 版本 1` · `u8 flags（bit0 = reset，bit1 = 服务端托管行人）` · `u8 保留` · `f64 服务器时间 ms` · `i32 原点 x` · `i32 原点 z` · `u16 移除数` · `u16 记录数` · `u32 路网版本` |
| 移除 | `u32 id` × 移除数 |
| 记录（12 B） | `u32 id` · `u8 bits` · `u16 x` · `u16 z` · `u16 朝向` · `u8 速度` |
| 记录附加 | `bits & 0x10`（新实体）：`u8 类型` · `u8 车长 dm` · `u8 车宽 dm` · `u8 保留`；`bits & 0x20`（换了车道）：`u32 车道 id` |

- 兴趣范围：玩家 220 m 内的车、145 m 内的行人（行人记录 `bits & 0x40`，类型 `person`，id 从 `0x40000000` 起，`brake` = 站着（路缘等灯或自己停下），`0x08` = 在横道上）。原点 = 玩家所在 512 m 格往西北各退一格，x / z 为距原点米数 × 32（3 cm 精度）；朝向 = 核心的 `atan2(hz, hx)` 映射到 0–65535；速度 0.25 m/s 一档。`bits` 低 2 位是转向灯（无 / 左 / 右 / 双闪），`0x04` 刹车灯，`0x08` 在路口连接线上（车道 id 是进口车道）。
- 增量：新进入范围的车发完整记录，之后只有量化状态或车道变了才发；没变的车不发，客户端保留上一帧的值。行人按航位推算：省略的行人在客户端按最后一条记录的速度和朝向接着走，服务端只在这个推算偏离 12 cm 以上、速度档或站立状态变了、朝向转过约 2°、或距上次发送满 3 s 时才发（`PED_DRIFT_M`、`PED_REFRESH_MS`），一名行人平均约 0.3 秒一条以下。离开范围或被回收的车进移除表。玩家跨格（原点变）或上一帧没发出去（慢连接）时下一帧是 reset：整表重发，客户端删掉表外的车。没有变化时每秒仍发一帧空帧，客户端据此判断 rt 车流还活着。
- 带宽：一个路口站两名玩家实测 2.6 KB/s；50 名玩家分散在城区时平均约 1.2 KB/s（见下文预算）。

### 客户端（`rt-feed.ts`、`rt-cars.ts`）

- `rtTraffic` 存最近 8 个样本，按「最快到达的帧」估计服务器时钟，显示时刻 = 服务器时间 − 110 ms，在前后两个样本间插值（朝向走最短角）。帧里省略的车视为到这一帧都没变；超过最新帧最多外推 250 ms。
- 行人（`rt-peds.ts`）：帧头 bit1 置位时（`rtTraffic.pedsHosted`），摄像机 140 m 内的 rt 行人变成 `kind: 'person'` 的 actor（id `rt_p<id>`，所有人看到同一个人的同一身装扮），从 0 淡入，按最近的步行轨道取高度；街面 `Traffic` 不再生成人行道行人，`CorePeds` 不再生成过街行人；本机行人不在视野里的退场，在视野里的走到离开视野。rt 不再托管行人（断线、旧版 rt）时 rt 行人原地淡出，本机行人重新生成。
- 联机（最近 1.6 s 收到过帧）时：街面 `Traffic` 不再生成小汽车；摄像机 195 m 内、车道在本格路网里的 rt 车变成普通车辆 actor（`actor.remote = id`，`variantSeed` 固定外观，所有人看到同一款同一色），从 0 淡入（0.4 s）。和本机车重叠（7 m 内）的 rt 车先不显示，等本机车开走。本机核心车不在视野里就退场（`leaving`），在视野里的继续开到离开视野，并把 rt 车当障碍让行。
- 断线（socket 关闭或 1.6 s 没帧）：所有 rt 车原地变回本机车（清掉 `remote`），下一步由 `CoreCars` 在原车道接管继续开，不消失、不跳。重连后同 id 的车被认回，不会出现两辆。
- 状态所有权：`remote`、`variantSeed` 由街面交通模拟（`RtCars`）写，属于 `Traffic` 的 actor 状态。

### 运营面板

- rt：`GET /admin/traffic`（`X-Admin-Token`），`?id=<车辆 id>` 返回单车状态机快照（所在车道/连接线、s、速度、加速度、意图、等待原因与秒数、转向灯、刹车、换道、路线、临停）；`?id=<行人 id>` 返回行人快照（`state`：`walk` / `wait` / `cross` / `hurry` / `stop`，`on`、步速 `pace`、当前和想走的横向位置 `line` / `wantLine`、`stopFor`、前方路段 `ahead`、`lod`）。汇总里 `peds` 是行人数，`pedestrians` 是行人上限、人行道总长、可过的人行横道数、建图耗时和计数（生成、回收、停留、掉头、过街）、`redWalk`、`stuckOut`；各区域的 `peds` 是该格行人数。
- API：`GET /api/admin/traffic/live` 转发（`server/mp-admin.mjs`）。
- 后台「交通 · 车流」（`web/src/admin-traffic-flow.ts`）：在线玩家、车辆数与上限、密度系数、tick p50/p95、编码耗时、每名玩家下行平均/最高、丢帧、超时 tick；生成/回收/死锁移除计数；闯红灯、越停止线、横道未让行；按 512 m 格的车辆数（行驶/停着/行人）；信号路口排队；最近 30 条死锁事件；按 id 查单车。每 2 秒刷新。IDOK-1160 版式：上方指标卡（tick p95 超 15 ms、单人下行超 12 KB/s、违规大于 0 标红），车流地图（真实底图 + 路网，见下；512 m 格热力、路口排队圈按排队数放大、死锁叉、违规点，北在上；点死锁叉直接查那辆车），下面是单车状态卡（字段按名-值排开，嵌套字段折叠），以及路口排队（前 15）、死锁、各区域（前 20）和运行明细表。部件在 `web/src/admin-traffic-view.ts`。
- 后台交通地图（`web/src/admin-traffic-map.ts`，「交通 · 信号」和「交通 · 车流」共用）：底图是世界包 `overview.png`（按 manifest `extent` 铺开）；路网是 `/world/roads/graph.json.gz`，在 worker（`web/src/admin-roads-worker.ts`）里解析，同一对节点的车道合成一段（约 4.7 万段），按等级分五层画在 canvas 上，每像素超过 14 m 隐去支路、超过 5 m 隐去内部道路和非机动车道；悬停路段显示路名、等级、车道数和限速，放大到每像素 ≤ 6 m 写地标名。滚轮 / 双指缩放、拖动平移、双击放大，按钮「适配」框住当前数据、「全城」看整个路网。地图每页只建一次，2 秒刷新只换叠加层，视野不变。路网加载失败只显示底图，地图上方提示原因。

## 性能预算

生产 rt 在 50 名玩家分散在城区时：交通 tick p95 ≤ 15 ms，每名玩家下行 ≤ 12 KB/s。模拟在 rt 的 worker 线程里跑，路网建图约 6 s（人行道网另加约 0.7 s）、常驻约 400 MB，都不占主线程。

行人上服务端后的对照（`bench:city-traffic`，50 名玩家、傍晚 17 点、120 s，同一台 Mac）：只有车（`--no-peds`，等同 main）551 辆车，tick p50 / p95 5.4 / 7.2 ms，每名玩家下行平均 0.94 KB/s；加上行人 509 辆车 + 526 名行人，tick p50 / p95 6.1 / 8.0 ms，下行平均 0.87 KB/s。

## 验收

```sh
npm run test:traffic-rules
npm run test:city-peds
npm run bench:city-traffic -- <完整世界> --players 50 --seconds 180
npm run verify:rt-cars -- <完整世界>
```

联机端到端（rt 实服、两个客户端站同一路口比较同一时刻的车辆位置、老客户端收不到车流、运营面板数字）在私有部署仓库的 rt 测试里。
