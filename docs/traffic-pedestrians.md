# 行人与非机动车核心

> 状态：现行
> 负责范围：行人过街（行人灯三态、人行横道、急性子横穿）、行人之间避让不穿模、电动车/自行车骑行（遵守机动车信号、两次左转、少量逆行），以及与车辆核心的冲突判定
> 代码入口：`lib/traffic-core/pedestrians.mjs`、`lib/traffic-core/ped-network.mjs`、`lib/traffic-core/conflicts.mjs`、`web/src/traffic/core-peds.ts`、`scripts/test-ped-rules.mjs`、`scripts/sim-ped-world.mjs`、`scripts/verify-core-peds.mjs`、`scripts/lib/crossroads-fixture.mjs`
> 最后核对：2026-12-07

规则以 Multica 文档「网上桂林 · 通用交通 AI 规则表」第 4 节为准（IDOK-1159 / IDOK-1163；条例第 68、75 条）。和[车辆核心](traffic-vehicles.md)一样是纯 JS：不依赖 three.js、DOM，浏览器、rt 服务器、node 测试跑同一份文件。信号求值见 [红绿灯](traffic-signals.md)。

## 怎么用

```js
import {createSignalPlan} from '../lib/traffic-core/signals.mjs'
import {buildNetwork, createVehicleSim} from '../lib/traffic-core/vehicles.mjs'
import {buildCrossings, junctionRoute, jaywalkRoute, roadTester} from '../lib/traffic-core/ped-network.mjs'
import {createPedSim} from '../lib/traffic-core/pedestrians.mjs'

const net = buildNetwork({nodes: graph.nodes, lanes: graph.lanes, junctions: graph.junctions})
const plans = createSignalPlan(graph.signals)
const crossings = buildCrossings(graph.junctions)          // 画线和推断的人行横道，中央分隔两半合成一条
const onRoad = roadTester(net)                             // 路线的人行道段不能压到车道或路口内
const peds = createPedSim({net, plans, visible: (x, z) => …, seed: 1})
const cars = createVehicleSim(net, {signalColor: (n, l, t) => plans.color(n, l, t), …})

peds.spawnPed({path: junctionRoute(crossingsOfJunction, random, {onRoad}), s: 0})
peds.spawnPed({path: jaywalkRoute(net, link, random, {onRoad}), hasty: true}) // 急性子，只给支路
peds.spawnBike({lane: rightmostLaneId, s: 20})                                // turn: 'L' 可强制下一路口左转

// 每 tick：先行人，再车辆
peds.step(dt, {time: worldSec, vehicles: cars.vehicles})
const {peds: walkers, obstacles} = peds.vehicleInputs()
cars.step(dt, {time: worldSec, peds: walkers, obstacles})
for (const p of peds.peds) render(p.x, p.z, p.hx, p.hz, p.state)  // done 为真时由宿主回收
```

命令：

| 命令 | 作用 |
| --- | --- |
| `npm run test:ped-rules` | 小路网场景测试（11 个场景，纯 node，约 1 s） |
| `npm run verify:core-peds` | 浏览器街面接入回归（node，约 15 s，需要 `public/world`）：核心过街行人数、电动车接管比例、零闯红灯、观察者 60 m 内零穿模，打印每步耗时；`GLOL_PEDS=legacy` 跑旧逻辑作对照 |
| `npm run sim:ped-world -- public/world --minutes 10` | 完整世界跑行人、电动车和车流，输出闯红灯、视野内穿模、横道未让行、每 tick 耗时（JSON）；有违规或穿模时退出码非 0 |

`sim:ped-world` 需要含 `junctions` 和 `signals` 的世界包（世界步骤 0003 之后）。

## 设计与接口

### 过街网络（`ped-network.mjs`）

- **过街**：`buildCrossings(junctions)` 读烘焙路口的 `crosswalks`（画线的和推断的都算）。同一路口里互相平行、缺口沿同一直线（≤ 14 m）的几段合成一条过街，`halves` 保留每段的横道下标，用来查行人灯头。
- **路线**：直线段列表，`kind` 为 `walk`（人行道）、`cross`（人行横道）、`jay`（支路中段横穿）。`junctionRoute` 生成「人行道 → 过街 → （35 % 概率转过路口角再过一条）→ 人行道」；`jaywalkRoute` 只用于 `MINOR_CLASSES` 的双向路、离两端路口都远的位置。
- **不上车道**：`roadTester(net)` 按车道中心线和路口连接曲线判断一个点是否在车行道上；路线生成时人行道段整段采样，压到车行道的拐角不用，尾段截短到车行道前，截不出 3 m 就不要这条路线。

### 行人（规则表第 4 节）

| 规则 | 实现 |
| --- | --- |
| 行人灯三态 | 进入 `cross` 段前看本段离入口最近一半的行人灯头：绿灯走；红闪、红灯在路缘等；无灯（无信号或夜间关灯）只要没有「来不及停」的车就走 |
| 红闪清空 | 已在横道上，灯变红闪或红时加快到 1.6 m/s 走完；平时 1.2–1.5 m/s（每人随机） |
| 急性子 | 只有 `hasty` 行人走 `jay` 段，50 m 内没有车才过；全城生成比例 3 %（`PED_RULES.jayShare`）；车辆核心把他们当障碍物 |
| 互相避让 | 同向：慢的在前就从左边超，超不过就跟随；迎面或站着的：往远离对方的一侧让，正对面时都靠右；路径交叉：id 大的停一下 |
| 不穿模 | 每一步都检查：会让两个身体（行人 0.3 m、骑车 0.45 m 半径）或行人与车身更近而且已经重叠的移动一律拒绝，依次退回「只前进」「只横移」「不动」；被 id 更小的人卡住时往后让一步（`stats.giveWay`） |
| 窄处排队 | 宽度 < 1.3 m 的段，对面有人正在走时在段口等 |
| 卡住 | 非排队原因原地超过 30 s，并且所有玩家视野外，才交回宿主（`done`，记 `stuck` 事件）；视野内永远不移除 |

### 非机动车

| 规则 | 实现 |
| --- | --- |
| 车道 | 骑在本路段最右车道靠路缘一侧（离车道中心 `max(1.1, 车道宽/2 − 0.45)` m）；车辆核心对同向、在路缘侧的骑车人不算正前方障碍，会并排通过 |
| 信号 | 看所在进口车道的机动车信号；直行、左转第一段要绿灯（黄灯停不下才过），右转红灯时让行缓行（≤ 10 km/h）；无信号路口等连接曲线上和驶来的车让开再走 |
| 两次左转（第 68 条） | 左转时先走直行连接过路口，再在对角处（直行方向能到达左转出口的那个进口道的连接起点）转向等灯，那个进口道变绿后再直行；从不走左转连接曲线 |
| 逆行 | 2 %（`contraShare`）沿路缘逆着本车道骑完这一段，不进机动车道、不过路口，到车道起点掉头回到正常方向 |
| 让行 | 横道上有行人在路径上就在横道前 2 m 停；前方有骑车人、行人、车辆就跟随 |

### 与车辆核心互通（`conflicts.mjs`）

两边用同一套判定：

- `pedInPath(p, hit, half)`：行人在车辆路径与横道交点附近，或 6 m 内正朝交点走。车辆核心用它决定在横道前停车。
- `vehicleCommitted(v, ax, az, bx, bz)`：车身已压在横道上，或以 4 m/s² 来不及停在横道前（含 0.3 s 反应）。车辆核心的车沿规划路径（`v.path`）计算，所以还没转弯的右转车也算；其他车沿车头方向。行人用它决定能不能下路缘。
- `vehicleInputs()` 把所有行人交给车辆核心做横道让行，同时把行人和骑车人作为 `obstacles`：车辆不会开进任何人（包括人行道拐角擦到转弯轨迹的地方）。

车辆核心因此做了三处修正：`obstacleAhead` 只看 70 m 内的障碍物（几百个骑车人时每 tick 从 145 ms 降到 40 ms）；停在停止线前（还没过线）的车取消「已进入路口」承诺，红灯时重新按信号停车；车尾落在零长度连接段时车头方向不再是 0。

### 输出

行人：`x`、`z`、`hx`、`hz`、`v`、`vx`、`vz`、`state`（`walk` / `wait` / `cross` / `hurry` / `jay`）、`seg`、`s`、`lat`（相对段中心线向右为正）、`done`。骑车人：`x`、`z`、`hx`、`hz`、`v`、`state`（`ride` / `wait` / `blocked` / `twoStage`）、`edge`、`contra`、`done`。`snapshot()` 返回纯对象，给 rt 和运营面板。

`stats`：`redWalk`（红灯、红闪下上横道，应为 0）、`crossings`、`hurried`、`jaywalks`、`kerbWaits`、`narrowWaits`、`refusedMoves`、`giveWay`、`stuckOut`、`bikeRedRun`、`bikeTwoStage`、`bikeRightOnRed`、`contraflow`。

## 浏览器接入（街面离线模式）

`web/src/traffic/core-peds.ts` 的 `CorePeds` 接在街面 `Traffic` 上，每步在 rt 车流之后、车辆核心之前运行（`sim.ts`），与车辆核心共用同一个路网（`CoreCars.sim.net`）、城市信号（`citySignals`，有行人灯头）和信号时钟。

- 默认开启；`?peds=legacy`（node 里 `GLOL_PEDS=legacy`）关闭，只剩旧的行人和电动车逻辑。
- **过街行人**：镜头 170 m 内的信号路口，每个路口最多 8 名、全部最多 30 名核心行人，按 `junctionRoute` 走（画线和推断横道都用）。起点离镜头 ≥ 40 m，0.4 s 渐入（与旧行人一致）；路线的人行道段既不能压到核心车道，也不能压到街面自己的机动车道判定（`hitsMotorLane`）、绘制的车行道/非机动车道面（`surfaceAt`），起点和终点不能在中央分隔带。行人包成 `Actor{kind:'person'}` 交给人群渲染，`actor.track` 是与当前路段同向的最近人行道轨道，`onCrossing` 表示正在横道上或站在横道路缘。走完后在视野外淡出。旧的人行道行人不接管，继续走原逻辑。
- **电动车**：接管所在车道核心认识、没有动作类违章（逆行、闯红灯、骑人行道）也没有执勤状态的街面电动车；外观类违章（没戴头盔、超载、改装、带人）不影响接管，执勤交警照常能查。沿用原巡航速度（3.5 m/s 到 25 km/h）。被挡住超过 1.5 s 或这条路走到头时交还旧逻辑（旧逻辑会绕过停着的车、负责回收），之后不再接管。
- **与车辆核心互通**：`CoreCars.step` 多收一个 `peds` 参数，把 `vehicleInputs()` 的行人和骑车人并入横道让行和障碍物；核心不驱动的其他 actor（旧行人、旧电动车、rt 下发的车、玩家的车）作为车身交给行人核心，行人和骑车人不会走进去。
- **旧行人视野内不再互穿**：两名旧行人在窄处迎面卡住 1.5 s，视野外仍可「错身穿过」（`ghostPassUntil`）；视野内改成 id 大的一方转身走反向轨道。执勤死锁链设置的 `ghostPassUntil` 同样只在视野外生效。

## 执勤命令

`sim.command(rider, 'pull' | 'hold' | 'slow' | null)`：拦停平稳刹停、立即停住、慢行驶离、恢复正常（IDOK-1165，映射见 [服务车辆 · 执勤车流](traffic-services.md#执勤车流)）。

## 约束

- 只读 `signals.mjs` 求值的灯色（或宿主给的 `pedColor`），不自己计时。
- 随机数来自 `rng(seed)`，同样的种子和输入得到同样的结果。
- 不依赖浏览器 API；rt 托管行人时（`lib/traffic-core/city.mjs` 将来跑本模块）直接 import 同一份文件。

## 验收

```sh
npm run test:ped-rules
npm run sim:ped-world -- public/world --minutes 10
npm run test:traffic-rules
npm run verify:core-peds
```

`test:ped-rules` 覆盖：中央分隔两半合成一条过街；红灯、红闪不上横道，绿灯才走；红闪时横道上的人加快走完；转弯车让过街行人，来不及停的车先过、行人在路缘等；迎面 12 人互相避让不穿模；窄处排队通过；电动车左转两次过街；电动车红灯停线、绿灯通过；急性子只在支路无车时横穿，普通行人不横穿；逆行电动车只在路缘、不过路口并在车道起点掉头。
