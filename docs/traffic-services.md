# 服务车辆（公交、出租车、执勤车流）

> 状态：现行
> 负责范围：公交、出租车、执勤车流在通用车辆核心上的扩展：固定线路、站点停靠与出站、公交专用道、线路匹配
> 代码入口：`lib/bus-fleet.mjs`、`lib/traffic-core/taxi.mjs`、`web/src/taxi-ride/core-drive.ts`、`web/src/traffic/core-cars.ts`、`scripts/test-taxi-core.mjs`、`lib/traffic-core/transit.mjs`、`lib/traffic-core/service.mjs`、`lib/traffic-core/vehicles.mjs`、`web/src/bus/authority.ts`、`web/src/bus/follow.ts`、`web/src/bus/polyline.ts`、`web/src/bus/axle-pose.test.mjs`、`scripts/build-bus-network.mjs`、`scripts/test-traffic-services.mjs`、`scripts/sim-bus-fleet.mjs`
> 最后核对：2026-12-09

规则以 Multica 文档「网上桂林 · 通用交通 AI 规则表」第 5 节为准（IDOK-1159 / IDOK-1165）。服务车辆不再各写一套行驶逻辑：跟车、信号、让行、换道都用[通用车辆核心](traffic-vehicles.md)，这里只记录服务车辆在核心上加的部分。

## 怎么用

```js
import {createBusFleet} from '../lib/bus-fleet.mjs'
const fleet = createBusFleet(routesData, signalPlans, epochSec, {sim}) // sim：宿主的车辆核心（和社会车辆同一个）
fleet.step(dt, epochSec, ctx)  // 时刻表、进出站命令
sim.step(dt, {time: epochSec}) // 宿主推进核心
```

- 传 `{sim}`：公交加入宿主的核心模拟（rt 城市车流、浏览器街面车流），和社会车辆互相可见。宿主负责 `sim.step`。
- 传 `{network}`：车队自己建一个核心模拟，只有公交（玩家通过 `ctx.players` 作为障碍物）。
- 公交由服务端权威：`web/src/bus/authority.ts` 只插值服务端车队广播；没连上 rt 或线路数据对不上时不画车（`get()` 返回 null）。只有本机验收（`localSimAllowed()`，见 [联机](multiplayer.md)）浏览器自己跑车队：先用折线车队，第一次需要本机车队时懒加载 `roads/bus-net.json.gz`（世界步骤 `pipeline/world-steps/0004-bus-network.json` → `pipeline/bus_network.py` → `scripts/build-bus-network.mjs` 生成，本地 `npm run build:bus-net -- <世界目录>`：线路路段 + 线路外 3 跳以内还能接着走的路段，去掉行人数据，约 0.44 MB；全城 `graph.json.gz` 约 5 MB），成功后换成核心车队（从折线车队当前状态接着跑）。焦点 200 m 内的街面车作为 `ctx.obstacles` 交给公交核心，街面核心也把公交当障碍物，两边互相停让。文件不存在就一直用折线车队。
- 客户端画车（`web/src/bus/follow.ts`）只插值权威状态：服务端 0.5 s 推一次，两次之间按相邻两份实测的加减速度外推（`FollowState.acc`），进站减速时不会追上外推点停住再走；转向灯、刹车灯来自核心（`agent.turnSignal` / `agent.brakeLight`）；不再有「被本机车流挡住就落后、挡太久就穿过去」的兜底。
- 核心车队看门狗：前面没有路（小路网的断头、数据缺口）停了 45 s 以上、车上没人、附近没人看着时回到时刻表位置（`stats.watchdog`）。
- 都不传：旧的折线车队（只看时刻表、信号、前方公交、玩家）。只为 rt 还没加载路网时保留，rt 接入核心后删除（IDOK-1164 / IDOK-1165）。

广播格式不变（线路弧长 `s`，客户端沿线路折线画车；车身位姿用 `polyline.samplePose`，和核心同一个自行车模型：后轴沿线路、转弯时车头外摆，见 [通用车辆核心](traffic-vehicles.md)「转弯：自行车模型」），末尾多三个字段：转向灯（0 无、1 左、2 右、3 双闪）、刹车灯（0/1）、绕行时的横向偏移（dm，向右为正，`side`），见 `encodeBus` / `decodeBus`。`follow.ts` 把 `side` 缓动后沿线路法向平移车身；旧客户端忽略多出的字段。

## 设计与接口

### 核心新增（`vehicles.mjs`）

| 接口                                       | 作用                                                                                                                                                                                                                  |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spawn({…, loop})`                         | `loop` 是一圈路段（每段都接得上下一段，末段接首段）。车只按这圈走，跑完一圈接下一圈；错过路口时走最近的路回到线路上（从最近的 12 个线路路段里找能到的）                                                                  |
| `dock(v, {lane, s, curb})`                 | 站点停靠：距站 160 m 内换到站点所在车道，进站全程打右灯，最后 20 m 向右靠边 `curb` 米，停在 `s`（误差 < 0.6 m），一直停到 `depart`。前面被挡住（玩家站在站台前的路上、前一辆公交还在站里、短排队）时，在站点前 18 m 内停稳 1.5 s 也算进站（`SERVICE_DOCK_M` / `SERVICE_DOCK_WAIT`），原地开门，从停下的位置出站；龟龟打车接人同样用 `dock`                                                                                     |
| `depart(v)`                                | 出站：先打左灯 ≥ 1.5 s；后方同车道（含汇入的连接）有车速 > 2 m/s、来不及按舒适减速度停住的车时继续等（让后车）；之后回到车道中心（15 m 内），这段继续打左灯                                                              |
| 让出空间                                   | 前车正在出站（打左灯或回正中）且间距 < 30 m：停着的车原地不动，行驶的车停在它后面 4 m，2 s 内不换道超车                                                                                                                |
| 绕开停站的车                               | 公交停稳在站里、出租车靠边接客时，后车等 4 s 后换道或借道绕过（[绕行](traffic-vehicles.md)）；公交被停着不走的车、挡路的玩家挡住时同样绕开。要进同一个站的后车照样排队 |
| `pullOver(v, 秒)`                          | 临时停车（第 63 条），停靠点距路口、人行横道、公交站都 ≥ 30 m，停车时双闪；`depart(v)` 可以提前结束                                                                                                                    |
| 公交专用道                                 | 路网车道 `busOnly: true` 时，非公交车只有在别的车道都走不通时才用它，MOBIL 也不换进去。世界包目前没有这个字段（管线待补）                                                                                               |

### 线路匹配（`transit.mjs`）

- `matchLine(net, points, {routeLinks})`：沿线路折线每 4 m 取样，找朝向一致（夹角 < 41°）、横向 7 m 内最近的车道，得到路段序列；只出现一次的短路段视为路口误配丢掉。相邻两段接不上时用路线规划补上，但补的路不能比折线上两次匹配之间的距离长太多（1.6 倍 + 40 m），否则是绕街区的误配，跳过；从死路（数据里没有出口的车道）往回退最多 3 段再接。返回 `{links, coverage, gaps, skipped}`。
- `placeStop(net, links, x, z, ux, uz)`：把站点放到线路路段的最右车道上。
- `projectOnLine(line, x, z, hint)`：核心车辆位置 → 线路弧长 `s`（在 `hint` 前后 80 m 里找，至少看 3 段）。

### 公交车队（`bus-fleet.mjs`）

每辆公交是核心里 `kind: 'bus'`、长 12 m、宽 2.5 m 的车。车队每 tick：

1. 算晚点，调期望车速（`speedFactor`，不超过线路巡航速度；晚点稍快、早到开慢，和旧车队同一条纠偏）。
2. 下一站在 160 m 内就 `dock`。核心的停车点是车头位置，所以站点在车道上的投影再往前半个车身（6 m，近路口时不越过停止线前 2 m，`centreOnStop`），停稳时车身中点在线路站点 `s` 上；到站不再把 `s` 跳到站点，停在哪就广播哪（被挡时站前 18 m 内也算进站）；停稳后开门、按旧规则停站（基础 8 s，早到多等，上下车的人和车门口的人最多再多等 15 s）；关门后 `depart`。没停进站（被迫改道）就跳过这一站并计数 `stats.missedStops`。
3. 被核心第 3 级死锁移除（只发生在所有玩家视野外）或晚点超过 600 s 且车上没人、附近没人看着时，回到时刻表位置重新放车；放不下就沿线往前找。
4. 核心状态 → 广播字段：`s`（按核心车实际开过的距离 `vehicle.odo` 往前推，每 tick 向投影位置拉回最多这一步的 30% + 2 cm，差 25 m 以上直接对齐：核心车道和线路折线在弯道、路口不完全重合，直接用投影时 0.6 s 一次的广播会忽快忽慢，`smoothS`）、`v`、运行状态（等灯 / 跟车让行 / 玩家挡路 / 进站）、转向灯、刹车灯。

旧车队的「被挡太久就穿过去」（ghost）和 90 s 看门狗在核心模式下不存在：卡住由核心的死锁处理负责（视野内不穿模、不淡出）。

### 出租车

- **叫来的车**（`web/src/taxi-ride/core-drive.ts`）：街面车辆核心的「客车」（`CoreCars.addGuest`，没有街面 actor 拥有它）。上车点附近找核心车道，把停靠点沿最右车道挪到最近的合法处（第 63 条：距路口、人行横道、公交站 ≥ 30 m，向前优先，最多挪 80 m），在约 95 m 上游放车、规划到停靠路段、`dock` 停靠（靠边 0.8 m、右灯）；上车后 `depart`（左灯 ≥ 1.5 s、让后车）开走，开出 80 m 算走完。到站后在下车点 `dock` 停好，下客后同样 `depart`。跟车、等灯、让行都由核心负责，街面车把它当普通车。没有街面核心（`?vehicles=legacy`、分块没载入、找不到合法停靠点）时退回原来沿地图路径的驾驶。
- **NPC 出租车**（`lib/traffic-core/taxi.mjs`）：街面核心接管的车里 12% 是出租车（`simRandom.stream('traffic:taxi')`，可复现），状态 `empty`（空车巡游 40–120 s）→ `pickup`（`pullOver` 合法处停 6–14 s 接客）→ `occupied`（载客 60–200 s）→ `dropoff`（停车下客）→ `empty`。找不到合法停靠点就 8 s 后再找。状态写到 actor 的 `taxi` 字段；顶灯（空车 / 载客）外观归 IDOK-1160。

### 执勤车流

违章车都是电动车，由非机动车核心（`lib/traffic-core/pedestrians.mjs`，IDOK-1163）驾驶。执勤模块照旧写 `dutyState`，街面非机动车接入层（`web/src/traffic/core-peds.ts`）每步把它翻译成核心命令 `sim.command(rider, cmd)`：

| 执勤状态 | 核心命令 | 行为 |
| --- | --- | --- |
| `pulling_over`（吹哨 / 举旗拦停） | `pull` | 以舒适减速度的 0.7 倍平稳刹停，仍然看前车、行人、信号；停稳后交回旧驱动做执勤专用的靠边侧移和「已靠边」通知 |
| `halted`，或 `trafficCommands.hold`（`holdUntil` 未到） | `hold` | 立即停住、原地等候（状态 `wait`，不算被堵） |
| `leaving_with_ticket` | `slow` | 限速 3 m/s 驶离 |
| `normal` | 无 | 正常骑行 |
| `fleeing` / `evading` / `pulled_over` | — | 交回旧驱动（逃逸剧情、路边停着），恢复 `normal` 后再接管 |

有移动类违章（逆行、闯红灯等）的违章车一开始就不由核心驾驶（核心不会违章），仍由旧驱动表演违章供执勤查处。

## 约束

- 车队、匹配、核心都是纯 JS，rt 镜像拷 `lib/bus-fleet.mjs` 和 `lib/traffic-core/` 目录。
- 线路数据不重新烘焙；匹配在车队创建时做（全城 15 条线约 1 s）。
- 错过路口（车道太短换不过道）时，车离开线路，从错过的路段之后 2–40 段里找一条不经过错过路口的路回到线路上，不会绕回同一个路口打转；路线里丢了当前路段时就地重新规划。
- 已知数据问题：10 路、24 路、91 路各有几十个匹配到的路段因为没有路可到被跳过（世界包里有出口缺失的单行道，例如 2705549710→6328394558），10 路的一圈因此比折线长 14%。11 个站点（解放桥 ×4、七星公园 ×2、环城北一路 ×2、十字街、站前路西）所在路段在核心路网里接不上线路，放不进站，每圈记一次漏站；要在管线里修这几处车道连接。

## 验收

```sh
npm run test:traffic-services
node --import tsx --test web/src/bus/axle-pose.test.mjs   # 也在 npm run test:unit 里
npm run sim:bus-fleet -- public/world --minutes 20 --vehicles 600
npm run sim:bus-fleet -- public/world --minutes 20 --legacy
```

`test:traffic-services` 覆盖：公交等红灯；公交进站换到最右车道、打右灯 ≥ 1.5 s、靠边停在站点；出站先打左灯 ≥ 1.5 s、后车来不及停时等它；停在公交后面的社会车不超车、保持距离、公交先走；单车道公交停站时后车借道绕过（并排净距 > 0.3 m）；进同一个站的后一辆公交排队不绕；公交只按固定线路走；出租车接客不在路口和人行横道 30 m 内停靠。`axle-pose.test.mjs`：客户端公交转弯时后轴沿线路（偏离 < 0.35 m）、车头外摆 > 1 m、朝向连续；直路上位姿就是线路本身。

`sim:bus-fleet` 输出各线路匹配覆盖率、准点率（|晚点| ≤ 60 s / 120 s 的占比）、停站数、漏站数、非等灯原因的最长停滞、公交与社会车辆重叠次数、违规计数（JSON 加 `--json`）。
