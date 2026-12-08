# 通用车辆核心

> 状态：现行
> 负责范围：机动车按交规驾驶的唯一实现（路线、跟车、换道、掉头、信号响应、让行、人行横道、临时停车、死锁处理）
> 代码入口：`lib/traffic-core/network.mjs`、`lib/traffic-core/vehicles.mjs`、`web/src/traffic/core-cars.ts`、`web/src/traffic/car-lights.ts`、`scripts/verify-core-cars.mjs`、`lib/traffic-core/vehicles.d.mts`、`scripts/test-traffic-rules.mjs`、`scripts/sim-traffic-world.mjs`
> 最后核对：2026-12-07

规则以 Multica 文档「网上桂林 · 通用交通 AI 规则表」第 3 节为准（IDOK-1159 / IDOK-1162）。车辆核心是纯 JS 模块：不依赖 three.js、DOM、安静区或十字街，输入路网和信号灯，输出车辆状态。浏览器、rt 服务器、node 测试跑同一个文件。信号求值见 [红绿灯](traffic-signals.md)。

## 怎么用

```js
import {createSignalPlan} from '../lib/traffic-core/signals.mjs'
import {buildNetwork, createVehicleSim} from '../lib/traffic-core/vehicles.mjs'

const net = buildNetwork({nodes: graph.nodes, lanes: graph.lanes, junctions: graph.junctions})
const plans = createSignalPlan(graph.signals)
const sim = createVehicleSim(net, {
  signalColor: (node, lane, t) => plans.color(node, lane, t), // 世界时间（秒）
  nightFlash: (node, t) => …,                                 // 夜间黄闪：按无信号路口让行
  visible: (x, z) => …,                                       // 任一玩家能看到这个点
  seed: 1,
})
const car = sim.spawn({lane: 1234, s: 20})                     // 车头距车道起点 20 m
sim.step(1 / 20, {time: worldSec, peds: [{x, z, vx, vz}], obstacles: [{x, z, r}]}) // obstacles：玩家、公交、两轮车
for (const v of sim.vehicles) render(v.x, v.y, v.z, v.yaw, v.indicator, v.brake)
for (const e of sim.drainEvents()) log(e)                     // deadlock / violation
```

命令：

| 命令                                                                     | 作用                                                                          |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `npm run test:traffic-rules`                                             | 小路网场景测试（17 个场景，纯 node，约 2 s）                                  |
| `npm run sim:traffic-world -- public/world --minutes 10 --vehicles 1000` | 完整世界跑城市车流，输出违规、视野内穿模/淡出、死锁兜底、每 tick 耗时（JSON） |

## 设计与接口

### 路网

`buildNetwork`（`network.mjs`，`vehicles.mjs` 再导出）把世界包路网（`roads/graph.json.gz` 的 `nodes`、`lanes`、`junctions`）变成可行驶网络：

- **车道**：只取 `kind` 为 `motor` 的车道（`kinds` 可改）。进口车道在停止线后 1.5 m 截断，出口车道从路口边缘开始，路口内用**连接曲线**（三次贝塞尔）连起来；路口内部车道（`junctions[].i`）不行驶。车道上的 `s` 从截断后的起点算，`trim` 是截掉的米数。
- **连接**：烘焙路口按 `junctions[].a` 的车道去向（L/U/S/R）生成；没有烘焙的多出口节点生成「伪路口」（按夹角定去向，按道路等级让行）；单出口节点直接接续（C）；死路接到反向车道掉头。
- **禁止掉头**：掉头曲线压到人行横道、或在桥/隧道（`gradeSeparated`、`floor`）上的，标 `banned`，路线规划不用。
- **冲突点**：同一路口两条连接的轨迹（各自延伸 6 m 进出口车道）相交、相距小于 2.2 m、或汇入同一出口车道，记一个冲突点。
- **停止线回退**：锐角进口的停止线如果让停着的车离别的进口的连接曲线不到 2.4 m，就往后挪到够远。

### 车辆行为（规则表第 3 节）

| 规则                 | 实现                                                                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A→B 路线             | 按路段（同向车道组）A* 规划；默认终点在 250–1000 m 外随机抽（`pickDestination` 可换成热度/出行目的）；到达后接下一段行程；抽不到可达终点就沿合法连接向前走 400–1200 m 作为本段行程 |
| 提前换道             | 距需要特定车道的路口 80–150 m（每车随机）内强制换到能走的车道；停止线前 30 m 内不换道；错过就在停止线前改走能走的方向并重新规划                                                    |
| 换道                 | 先打灯 1.5–2.5 s，安全（新后车减速度 ≤ 4 m/s²）才并线，横向位移 2–3 s 平滑；自由换道按 MOBIL（礼让系数 0.3、阈值 0.3 m/s²、靠右偏好 0.25）                                         |
| 跟车                 | IDM：期望车头时距 1.2–1.8 s、最小间距 2 m、舒适减速度 2.5 m/s²、紧急 6 m/s²，风格 ±15%；期望车速 = 限速 × 0.85–1.05，雨天 ×0.85，夜间 ×0.95                                        |
| 转弯                 | 左右转 ≤ 30 km/h，掉头 ≤ 15 km/h，进弯前按舒适减速度提前减速                                                                                                                       |
| 黄灯                 | 以 3.5 m/s² 停不到线前就通过，否则停车；决定在黄灯开始时锁定                                                                                                                       |
| 红灯                 | 车头停在停止线前 0.5–1.5 m（每车随机）；右转可以缓行（≤ 12 km/h）通过，但让所有放行方向的车和行人                                                                                  |
| 起步                 | 头车反应 0.8–1.5 s，后车 0.5–1.0 s，依次起步                                                                                                                                       |
| 路口不堵塞           | 出口车道（含后续接续车道，红灯时算到下一条停止线）放不下一辆车就不进路口                                                                                                           |
| 让行（第 3.2 节）    | 已在路口内（越过停止线）的车先走；放行方向优先于未放行（含红灯右转）；转弯让直行；对向右转让左转；无信号：支路让主路，同级让右方；在冲突点按到达时间先后通过                       |
| 人行横道             | 横道前 30 m 起限 30 km/h；横道上有行人在本车道内或 6 m 内朝本车道走来，就在横道前 3 m 停车                                                                                         |
| 临时停车（第 63 条） | `pullOver(v, 秒)`：找最右车道上第一个距路口、人行横道、公交站都 ≥ 30 m 的位置，打右转灯停靠、双闪，时间到再走；`stopAllowed(lane, s)` 判定                                         |
| 合流                 | 两条车道/连接汇入同一车道时，离汇入点近的先走                                                                                                                                      |

### 输出

每辆车（`sim.vehicles`，同一对象每 tick 原地更新）：

| 字段                             | 含义                                                                                                                                         |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `x`、`y`、`z`、`yaw`、`hx`、`hz` | 车身中心；`y` 按车道 `heights` 插值（没有为 `null`）；`yaw = atan2(hz, hx)`，x 东 z 南                                                       |
| `v`、`a`                         | 速度 m/s、加速度 m/s²                                                                                                                        |
| `edge`、`s`、`lateral`           | 所在车道或连接、车头位置、换道中的横向偏移（m，向右为正）                                                                                    |
| `indicator`                      | `none` / `left` / `right` / `hazard`：转弯前 60 m 起打灯，换道打灯，临时停靠双闪                                                             |
| `brake`                          | 减速度 > 1 m/s² 或静止                                                                                                                       |
| `intent`                         | `cruise` 巡航、`follow` 跟车、`signal` 等灯、`yield` 让行、`crosswalk` 让行人、`laneChange` 换道、`uturn` 掉头、`turn` 转弯减速、`stop` 停车 |
| `waitKind`、`stoppedFor`         | 停着时等的是什么（`follow`/`signal`/`yield`/`box`/`route`/`crosswalk`）、已等秒数                                                            |

`sim.snapshot()` 返回纯对象数组，给 rt 下发和运营面板用。`sim.stats` 计数：`redRun` 闯红灯、`stopLine` 红灯时停过停止线、`crosswalk` 横道未让行、`deadlockL2` / `deadlockL3` / `deadlockWait`、`reroutes`、`laneChanges`、`uturns`。

### 与行人核心联调后的规则（IDOK-1163）

- 骑车人在路口内（连接曲线或两次左转的转向段上）或静止时，不论朝向都算正前方障碍物；只有行驶中、不同向、在路段上的骑车人才假定会自己让行。
- 车头还没过停止线、被拦住停着（< 0.5 m/s）的车，灯变红或黄时取消「已进入路口」的承诺，按信号停车（以前会在等横道行人时越线闯红灯）。
- 车尾落在零长度连接段上时，车身朝向退回车头所在边的方向，不会是 0。

### 死锁（规则表第 3.6 节）

1. 预防：路口不堵塞规则。
2. 每秒沿「等谁」链找等待环：环里等得最久、只是在让行的车先走（4 s）；没有让行车就让一辆车改走别的方向。记 `deadlock` 事件（level 2）。
3. 环超过 30 s 未解开（或非跟车原因单车停了 60 s）时，只对**所有玩家视野外**（`visible` 为假）的车做移除，记 level 3 事件和等待秒数。视野内的车永远不会被移除或淡出。

### 已知数据问题

`sim:traffic-world` 把两类重叠单独列在 `inView.dataLaneOverlaps`，不算车辆核心的穿模：

- 立体交叉（高度差 > 2.5 m，或车道标 `gradeSeparated`）。
- 世界包里两条不同路段的车道中心线相距不到 1.8 m（例如双向住宅路 36590/36591 两个方向的车道画在同一侧；环城北一路 11736 旁边紧贴的服务道路 33151）。这类要在管线修。

## 浏览器接入（街面小汽车）

`web/src/traffic/core-cars.ts` 的 `CoreCars` 让街面 `Traffic` 的小汽车由核心驱动；生成、回收、渲染仍走原来的街面车流。

- 默认开启；`?vehicles=legacy`（node 里 `GLOL_VEHICLES=legacy`）退回旧驱动做对照。
- 每个 cell 的 `Traffic` 在第一次街面步进时用本 cell 路网建核心网络；新生成或从上一个 cell 继承来的 `kind === 'car'` 每秒尝试接管一次（按车道 id 和位置落到截断后的车道上）。duty 车流、两轮车、行人、公交不接管。
- 每步把行人（`peds`）、两轮车/非核心车/公交/玩家（`obstacles`）交给核心，行人核心（[行人与非机动车核心](traffic-pedestrians.md)）驱动的行人和骑车人经 `CoreCars.step` 的 `peds` 参数并入；两轮车只有和本车同向、并且在车道正前方（横向偏差小于半车宽 + 车把宽 − 0.3 m）时才算障碍，否则核心车和沿路边骑行的电动车会互相等。`trafficCommands.hold`（`holdUntil`）映射为核心 `hold`。
- 位姿写回 actor：`x/z`、`y`（`sampleGround` 贴地）、`yaw = atan2(hx, hz)`、`speed`、`track/dist`；车灯写到 `actor.indicator`（`none/left/right/hazard`）和 `actor.brake`，`actor.coreIntent` 是意图。车灯外观在 `car-lights.ts`（IDOK-1160），两个 InstancedMesh，共多 2 个 draw call：60 m 内画灯面（车尾两角各一块刹车灯、后窗下一条高位刹车灯，四角琥珀色转向灯），180 m 内画朝向镜头的加法光晕（刹车每角一个，转向灯每侧一个；只对车后的人显示尾灯光晕，对车前的人显示前转向灯）。光晕直径约为距离的 1.3%（不小于 0.55 m），所以远处刹车的车仍是两个红点；夜里（`uNight`）光晕放大 1.6 倍、亮度从白天的 45% 升到 100%。转向灯 1.5 Hz（每分钟 90 次）、亮 55%，每辆车相位随机，排队转弯的车不会同步闪。常亮的前大灯和尾灯是车模本身的 LAMP 部件，随 `uNight` 发光，不在这里画。
- 核心第 3 级死锁移除的车改成 `leaving`（只会发生在所有视野外）。

`npm run verify:core-cars`（需要 `public/world`）：与 verify-traffic 同一场景跑 300 s，检查接管率 > 80%、位姿有限、核心统计零违规，并打印每步耗时、核心耗时、行驶中占比；`GLOL_VEHICLES=legacy` 跑旧驱动作对照。

## 服务车辆

公交固定线路（`spawn({loop})`）、站点停靠（`dock` / `depart`）、让出空间、公交专用道见 [服务车辆](traffic-services.md)。

## 约束

- 只读 `signals.mjs` 求值的灯色，不自己计时。
- 随机数来自 `rng(seed)`（mulberry32），同样的种子和输入得到同样的结果。
- 不依赖浏览器 API；rt 里直接 import 本文件（服务端城市车流见 [服务端城市车流](traffic-rt.md)）。
- `obstacles` 超过 8 个时，每辆车只看 70 m 内的障碍（rt 会传入全城的玩家）。
- 细节层次（只给 rt 用）：宿主可以给车设 `lodSkip`（本步不推进）和 `lodScale`（步长倍数），让没人看得见的车降频推进。

## 验收

```sh
npm run test:traffic-rules
npm run sim:traffic-world -- public/world --minutes 10 --vehicles 1000
npm run verify:core-cars
```

`test:traffic-rules` 覆盖：红灯停线；黄灯可停则停、不可停则过；红灯右转让放行车和行人；左转让对向直行；对向右转让左转；无信号同级让右方；支路让主路；横道有行人必停；下游满不进路口；提前换道到左转车道且先打灯 ≥ 1.5 s；允许处掉头；横道上不掉头；死路掉头；第 63 条临时停车；转弯 ≤ 30 km/h；起步波；车道上有障碍（玩家）停在后面。

`sim:traffic-world` 退出码非 0 表示有违规（闯红灯、越停止线、横道未让行）或视野内穿模/移除。
