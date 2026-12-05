# V1 乘坐全流程（IDOK-644 ②④⑧）

目标：23 个项目（正门除外）同一条流程，玩家与 NPC 共用；全程无瞬移；整个项目被栏 / 柱 / 墙 / 建筑围死，只有排队牌坊能进、出口闸只能出。V1 只管结构、碰撞、流程、相机，动作动画留 V2。

按项目开关：只有 `park/rides/<id>/index.ts` 导出了 `flow` 的项目走这套（围合 / 同队 / 闸 / 自由视角 / 出口通道）；没开的保持旧流程（`park/ride-session.ts`，不围）。开法见文末「给单个项目开框架」。

## 阶段（`park/play/ride-flow.ts` 的 `RideStage`）

```
idle ─enter-queue→ queue ─gate-open→ gate ─reach-load→ load ─seat→ seating ─ride-start→ ride ─ride-end→ landed
  ↑                  │leave-queue                                                       ride-start ↑   │unseat
  └─released── leaving                                                                  (大设施再转)┘   ↓
  └─released── exit ←─platform── unseating ←──────────────────────────────────────────────────────────┘
                 (中途 exit-gate)
```

- `queue`：输入锁定，沿队列折线按弧长（≤ 1.65 m/s）走到自己的队位，与 NPC 同队、按到达先后；队位变了跟着前移。F = 离队（`leaving`，沿原路走回入队点 / 牌坊外 1 m 交还）。
- `gate`：上客闸只在轮到你时开（大设施还要赶得上装载窗）；脚本走过闸到上座点（过路引道一并走过）。
- `load`：站在上座点，F 上座；大设施只在停稳时能上；玩家 10 s 不按自动上（不堵站台），NPC 停 0.6 s 自动上。
- `seating`：位姿从上座点限速过渡到座位（平均 3 m/s，0.8–5 s），坐好后等发车（大设施等开动）。
- `ride`：第一人称；C 切「第一人称 / 第三人称环绕」，鼠标 / 触屏自由俯仰 + 偏航，R 回正（触屏：乘坐 / 停稳时右下出「环绕 · 回正」视角匾，环绕开着是宣纸签态）。窄屏第一视角水平视角放宽到 ≥ 74°（竖直 ≤ 96°），离座缓回原 FOV；座位自带俯角就不再额外下压。非大设施 `clamp(cycleS × 0.6, 18, 40)` s；大设施开动 → 停住为一轮。
- `landed`：停稳仍坐着，F 离座（玩家 20 s 不按自动离）；大设施再开动就再坐一轮。
- `unseating` → `exit`：从座位过渡到下客站台，再脚本走出口通道过单向出口闸到园路（全程脚本，不可接管），末点交还操控。

每次换阶段发 `FlowEvent`（V2 挂动画 / 音效）：`enter-queue / leave-queue / gate-open / reach-load / seat / ride-start / ride-end / unseat / platform / exit-gate / released`，带位姿与动画槽（`FLOW_ANIM`：`walk / stand / sit-down / ride-idle / stand-up`）。

## 数据结构

- `park/play/ride-flow.ts`（纯逻辑）：`advanceStage` 转移表；`Track`（折线弧长取点 / 投影 / 余下折线）；`createRider(geo, opts)`（单个 rider 的流程驱动，宿主每帧给座位位姿与「在不在转」）；`StationBook`（每项目 `queue / gate / seated / platform / exit` 五张 rider id 表，本机玩家 = `PLAYER_RIDER = -1`，NPC = 游客下标，联机换玩家 id）；`loadWindow / bigAdmitDue / windowStartAt`（大设施按 `ride-phase` 时钟给装载窗，「一窗一批」，放行时机让那批走到站台正好停稳）。
- `park/dress/enclosure.ts`：`planEnclosure(a, maze, ctx)` → `Enclosure { queue, board, load, unload, exitPath, gates, corridor, fence, crossing, arch }`；`enclosureObstacles`（栏 / 闸碰撞）、`enclosureOneWays`（出口闸）、`withEnclosureQueues`（项目队列换成围合队列）、`withEnclosureExits`（迷宫出口闸位换成围合出口闸）。
- `park/dress/exit-path.ts`：下客点 → 园路的出口折线（72 向直线取最短，不通再走格点 Dijkstra + 视线拉直；终点在路面内 0.6 m）。
- `collision.ts`：`resolveMove` 按 ≤ 0.3 m 分步（0.12 m 薄栏防穿）；`MldOneWay` 单向闸（只许沿 +n 穿过）。
- `park/ride-camera.ts`：乘坐视角（锁定 / 自由 / 环绕）与回正。
- 触屏：流程中（`queue` → `exit`）摇杆 / 跑键藏，互动键按阶段换字（离队 / 上座 / 离座，其余阶段藏）；`FlowSession.touch()` 给字与视角，`ui.ts` 的 `.mld-ridecam` 匾出 C / R。

## 围合生成规则

1. 排队区 = 迷宫盒（原有 edge / cap / divider / chute / wing 栏 + 牌坊柱）+ 引道。引道 = 队首口 H0 → 上客点的折线，两侧加 ±0.66 m 栏。
2. 判路面用「有效路缘距离」：在自家占地里或任何实体占地（`site-*` 障碍）里的点不算路面（园路支线伸进占地的那截是站台，不是路）。
3. 引道横穿园路（`crossing`）：路面不设栏，路两侧各设一道闸——迷宫侧「队首闸」（排队区到此为止），站台侧「上客闸」放在最后一次离开路面处。轮到时脚本走过，园路保持畅通。不横穿的只有上客闸。
4. 牌坊前留 1 m 外的前庭（细格找出到园路的通道），站台 / 出口不许占。
5. 站台区 R = 占地外扩 1.5 m ∪ 上座点 / 下客点 1.6 m 圆 ∪ 上客路两侧 1.2 m ∪ 出口通道（半宽 0.8 m，到路缘）；扣掉园路（路缘内缩 0.4 m）、水面、任何迷宫 / 引道、别家占地、牌坊前庭。
6. 下客点：离出口设计点近、离上客路 ≥ 1.2 m、不在路面 / 水面 / 别家；出口通道从下客点走到设计出口点附近的园路，单向闸立在路缘内 0.45 m。
7. R 按 0.25 m 栅格取边界：外侧是水面（桥面上照样立栏）/ 已有栏（≤ 0.45 m）/ 闸的边不立栏，其余立栏，链化后 DP 简化 0.2 m、按 ≤ 2.5 m 分段。
8. 两档都建：桌面 = 柱 + 双横杆 + 下护板；移动 = 柱 + 单横杆。碰撞两档一致。只给开了 flow 的项目建（`planEnclosures({ flows })`），商店（`kind === 'stall'`）永不围。
9. 运动包络 `stationBox`（摆臂 / 甩出座舱 / 支架脚）并进站台区 R，栏立在包络外；`stations` 额外站台块可与主站台不连通（下客点落在哪块，出口就从哪块出）。

## 各项目特例

- 威尼斯商店（stall，无迷宫）：店门前短直队（原 `a.queue`），无站台围栏——建筑本身即围合；进店 = 隐身逛店 20 s，原门出。
- 非实体占地（魔术城堡、镭射战船、D 式漂移、飞艇冲浪池、游湖码头）：占地本身可走，靠 R 外围栏封死。
- 海盗船岛：码头到牌坊只有摆架脚与船体之间一道窄缝，前庭用 0.2 m 细格找。
- 上客点在实体占地里（神马影院、魔术城堡、蹦极跳）：上座点放在闸后，座位过渡穿进建筑（演出 / 室内）。
- 大设施（海盗船 / 高空飞翔 / 蹦极 / 轰天雷 / 过山车 / 惊声尖叫）：一个装载窗放一批，在停稳段上下座；其余随时可上。
- 缺座位的 3 个项目（魔术城堡、福满云天、游湖码头）补 `registerSeat`。

## 不做（留 V2）

上下车 / 开闸 / 坐姿动画、多人同步（数据已是 id 表）、过街天桥。

## 给单个项目开框架

一个项目一个目录，只新建 / 改 `web/src/merryland/park/rides/<id>/` 下两个文件，别的不动（框架代码、片区 spec、其他项目都不碰）。`<id>` = 乘坐项目 id（`lands/<片区>/spec.ts` 里 `attractions[].id`，如 `dream.scream`）。

1. `flow.ts`：配置，纯数据（只许 `import type`），单测会自动扫它。

```ts
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  // 全部可选；转圈类、占地就是包络、上下客点缺省推导可用 → 直接 {}
  stationBox: { x: 202.55, z: -67.92, hw: 11.5, hd: 7.8, rot: 5.8905 }, // 运动包络（世界 xz，半宽 / 半深，rot = rotation.y；同 MldSite 口径）
  stations: [{ x: 100.4, z: 52, hw: 1.1, hd: 3 }], // 额外站台块（可不连通，如码头）
  load: [183.8, 108.4],   // 上座点；缺省 = 进站线进站台 1 m
  unload: [100.4, 53],    // 下客点；缺省 = spec.exit 往占地中心推
  exit: [100.3, 58.3],    // 出口朝这个园路点出；缺省 = spec.exit
  camera: { mode: 'first', eyeY: 0, orbitM: 6 }, // 乘坐相机；缺省 first
  // seat: (t, out, fwd, ctx) => boolean  // 座位（覆盖片区 registerSeat）；ctx = { stage, rideT, slot }
}

export default flow
```

2. `index.ts`：插件入口（已有就只加 `flow` 一行）。

```ts
import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'

const mod: ParkMod = { id: '<id>', flow, mount: () => ({}) }
export default mod
```

字段怎么取：

| 字段 | 什么时候要填 | 取值 |
|---|---|---|
| `stationBox` | 有东西甩出占地（摆臂、飞椅、海盗船、支架脚、轨道） | 运动最远点外包旋转盒；spec 已有 `AttractionSpec.stationBox` 就不用重复 |
| `stations` | 上下客分两处且不连通（塔脚 + 码头） | 每块一个盒；下客点 `unload` 要落在其中一块里 |
| `load` / `unload` | 缺省落点不对（卡进实体、落在水里、离座位太远） | 站台上能站人的点 |
| `exit` | 出口要从指定一侧出（码头岸端、离排队口远的一侧） | 园路上的点；出口通道会走到它附近、单向闸立在路缘内 |
| `seat` | 片区没 `registerSeat`，或要按 `ctx.slot` 分座 | 写 `out`（座位眼位，root 局部系）与 `fwd`（朝向），返回 true |
| `camera` | 默认第一视角看不清（过山车想默认环绕、座位眼位被车体 / 立柱挡要抬高等） | `mode / eyeY / orbitM` |

验收（全部在 worktree 根跑）：

1. 类型：`npx tsc -p web --noEmit` 0 错。
2. 单测：`cd web/src/merryland/park && node --test dress/enclosure.test.mjs play/ride-flow.test.mjs life/sim-flow.test.mjs`。`enclosure.test.mjs` 的「已开 flow 的项目……按各自配置围死」会自动扫所有 `rides/*/flow.ts`：站台 / 包络 / 额外站台块从园路走不进、牌坊外与出口终点走得到；失败信息带项目 id 和漏点坐标，照坐标调 `stationBox / load / unload / exit`。
3. 截图：复制 `/Users/pan-work/z-rubbish/mld-ride-flow-carousel/shot.tpl.mjs`，改牌坊外机位与按 F 点（牌坊 3.5 m 内），`mld.sh shot` 跑；四张（排队入口、排队中、乘坐、出口）+ 每张的 DC / △ / MB。探针：`viewer.merryland.getMetrics().flow` = `{ stage, id, camera, slot }`（`idle / queue / gate / load / seating / ride / landed / unseating / exit / leaving`），按 stage 等机位，别靠固定延时。
4. 预算：桌面 ≤ 95 DC / 280k △ / 28 MB，移动 ≤ 60 / 160k / 8 MB（`getMetrics().budget` 是当前档上限）。


## 乘坐内互动（插件，12-05）

给 V1-PLAY P05–P17 这类「坐在车上 / 场内玩」的互动用。代码只写在本项目 `park/rides/<id>/` 里，不改共享文件。

- `ctx.ride?.()` 返回 `{ id, stage, slot }`：玩家此刻在哪个流程项目、哪一段、本班次第几座；不在流程里 `stage === 'idle'`。
- 插件 `busy()` 在 `ride().id === 本项目 && stage === 'ride'` 时返回 true：F 先给插件 `interact()`，返回 false 就回落到乘坐流程；HUD 提示和触屏互动键也换成插件的 `hud()`。
- 乘坐中 `ctx.blocked()` 恒为 true（它管的是「别在排队 / 乘坐时开小游戏」），本项目乘坐段内不看它。
- 到 `landed` 必须让出 busy，否则 F 离座会被插件吃掉。
- 成就：`import { createLocalLink } from '../../play/glol-link.ts'`，`createLocalLink(localStorage).achievement('merryland.<项目>.<名>')`；奖券同一个 link 的 `grantTickets`。
- WASD 操控（镭射战船、D式漂移、飞艇冲浪）另需输入轴，框架未开，先别做。

## 乘坐中操控（输入轴，12-05）

上一节末条「输入轴框架未开」作废：框架已开，镭射战船（P05）先接，D 式漂移、飞艇冲浪照同样方式接。

- 插件加两个可选方法（`park/mods/host.ts` 的 `ModInstance`）：`steer?(): string | null`，本项目乘坐段要操控时返回动作词（如「开船」），不要时返回 null；`axis?(x, y)`，只在 `steer()` 给出动作词时每帧调一次，调用时机在插件 `step` 之前。
- `steer()` 只在插件 `busy()` 为 true 时才问；`busy` 让出，或 `steer()` 返回 null，轴就收回。到 `landed` 之前要让出，规则同上一节。
- 轴的约定：x 向右为正，y 向前为正，各分量 ∈ [-1, 1]，松手回 0。键盘 WASD 和方向键算数字量，同向两键只算一次，反向对按互相抵消；触屏摇杆在 ui 的径向死区之外，再按分量过 12 % 死区。两路信号相加后夹紧。纯逻辑在 `park/mods/steer.ts`，单测在 `steer.test.mjs`。
- runtime 的处理：有插件要轴时，移动键和摇杆全部交给插件，玩家本身不动；F、C、拖拽转视角不变。没有插件要轴时，行为和以前一样。
- HUD 只换提示文字。「W A S D 行走」里的「行走」换成插件的动作词；触屏摇杆照常显示（`.mld-park[data-flow="steer"]`），跑键收起。没有新增 DOM 或 CSS。
- 插件拿到轴后自己负责驱动载具，比如镭射战船通过 `rides/pacific.laser/seat.ts` 的 `laserHelm` 接管船体位姿。座位和相机读的是同一个位姿函数，所以会跟着一起动。不要另外去推相机或玩家。

## 同班分组（12-05）

排队和上车的单位从「一个人」改成「一组」（1–4 人，带组 id）。纯逻辑在 `park/life/ride-groups.ts`（无 three，单测 `ride-groups.test.mjs`），人流接线在 `park/life/sim.ts`。

- **谁和谁一组**：游客挑中一个开了 flow 的项目时，就近（`RECRUIT_M` 5 m 内、正在走、还没组）拉 0–3 个人一起去，组人数按 `GROUP_MIX`（单人 35% / 两人 35% / 三人 18% / 四人 12%，平均约 2 人），同组同目的地、同步速。开园直接摆进队里的那批，相邻到队的凑成组。`sim.flowGroup(i)` 读组 id（单人 −1）。
- **玩家的组**：玩家 + 同房间真人（`setRideParty(fn)` 注入，`rideParty()` 读）。现在没联机房间，玩家是单人组；接口留好，注入后玩家组按 `1 + 同伴数` 占座，同伴座记 `remote`。
- **排队**：组员到队时插在本组最后一人后面（不插到玩家前面）；本组已经上车走了的掉队者改单人排队尾。队位上同组往组心收拢（`GROUP_PACK` 0.6，组心仍在整数队位），远看一簇一簇。
- **分座**（`planBoarding`）：车厢布局查 `SEAT_LAYOUT`（项目 id → 每节座数 / 每排座数；没登记 = 整班一节一排）。
  - 同组坐同一节；两人组同排相邻；能同排就同排，不能就先占空排。
  - 放不下的组整组等下一班，绝不拆；它后面的多人组也不越过它。
  - 单人可以补空座：只看队首 `capacity + FILL_LOOKAHEAD`（8）人以内，优先补最满的那节。
- **本班名单**：每次放行 `publishBatch(id, layout, seats)`；`rideBatch(id)` 最近一班，`playerBatch(id)` 玩家坐的那一班（玩家还在车上时后面又放一班也不变），`carMates(batch, seat)` 同一节的人。当前队列 `rideQueue(id)`（验收 / 探针看成组）。
- **项目怎么用**：在 `SEAT_LAYOUT` 登记自己的车厢（座号 = slot，`seat = car × 每节座数 + 排 × 每排座数 + 座`）；乘坐段 `playerBatch(RIDE_ID)` + `carMates` 拿同车厢的人。例：`rides/west.journey`（P17 同车厢打卡）。
- 不动：乘坐中 NPC 显隐（V2-A）、闸口 / 排队迷宫几何（V2-B）。几何 0 增量。
