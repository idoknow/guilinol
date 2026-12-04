# V1 乘坐全流程（IDOK-644 ②④⑧）

目标：23 个项目（正门除外）同一条流程，玩家与 NPC 共用；全程无瞬移；整个项目被栏 / 柱 / 墙 / 建筑围死，只有排队牌坊能进、出口闸只能出。V1 只管结构、碰撞、流程、相机，动作动画留 V2。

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
- `ride`：第一人称；C 切「第一人称 / 第三人称环绕」，鼠标 / 触屏自由俯仰 + 偏航，R 回正。非大设施 `clamp(cycleS × 0.6, 18, 40)` s；大设施开动 → 停住为一轮。
- `landed`：停稳仍坐着，F 离座（玩家 20 s 不按自动离）；大设施再开动就再坐一轮。
- `unseating` → `exit`：从座位过渡到下客站台，再脚本走出口通道过单向出口闸到园路（全程脚本，不可接管），末点交还操控。

每次换阶段发 `FlowEvent`（V2 挂动画 / 音效）：`enter-queue / leave-queue / gate-open / reach-load / seat / ride-start / ride-end / unseat / platform / exit-gate / released`，带位姿与动画槽（`FLOW_ANIM`：`walk / stand / sit-down / ride-idle / stand-up`）。

## 数据结构

- `park/play/ride-flow.ts`（纯逻辑）：`advanceStage` 转移表；`Track`（折线弧长取点 / 投影 / 余下折线）；`createRider(geo, opts)`（单个 rider 的流程驱动，宿主每帧给座位位姿与「在不在转」）；`StationBook`（每项目 `queue / gate / seated / platform / exit` 五张 rider id 表，本机玩家 = `PLAYER_RIDER = -1`，NPC = 游客下标，联机换玩家 id）；`loadWindow / bigAdmitDue / windowStartAt`（大设施按 `ride-phase` 时钟给装载窗，「一窗一批」，放行时机让那批走到站台正好停稳）。
- `park/dress/enclosure.ts`：`planEnclosure(a, maze, ctx)` → `Enclosure { queue, board, load, unload, exitPath, gates, corridor, fence, crossing, arch }`；`enclosureObstacles`（栏 / 闸碰撞）、`enclosureOneWays`（出口闸）、`withEnclosureQueues`（项目队列换成围合队列）、`withEnclosureExits`（迷宫出口闸位换成围合出口闸）。
- `park/dress/exit-path.ts`：下客点 → 园路的出口折线（72 向直线取最短，不通再走格点 Dijkstra + 视线拉直；终点在路面内 0.6 m）。
- `collision.ts`：`resolveMove` 按 ≤ 0.3 m 分步（0.12 m 薄栏防穿）；`MldOneWay` 单向闸（只许沿 +n 穿过）。
- `park/ride-camera.ts`：乘坐视角（锁定 / 自由 / 环绕）与回正。

## 围合生成规则

1. 排队区 = 迷宫盒（原有 edge / cap / divider / chute / wing 栏 + 牌坊柱）+ 引道。引道 = 队首口 H0 → 上客点的折线，两侧加 ±0.66 m 栏。
2. 判路面用「有效路缘距离」：在自家占地里或任何实体占地（`site-*` 障碍）里的点不算路面（园路支线伸进占地的那截是站台，不是路）。
3. 引道横穿园路（`crossing`）：路面不设栏，路两侧各设一道闸——迷宫侧「队首闸」（排队区到此为止），站台侧「上客闸」放在最后一次离开路面处。轮到时脚本走过，园路保持畅通。不横穿的只有上客闸。
4. 牌坊前留 1 m 外的前庭（细格找出到园路的通道），站台 / 出口不许占。
5. 站台区 R = 占地外扩 1.5 m ∪ 上座点 / 下客点 1.6 m 圆 ∪ 上客路两侧 1.2 m ∪ 出口通道（半宽 0.8 m，到路缘）；扣掉园路（路缘内缩 0.4 m）、水面、任何迷宫 / 引道、别家占地、牌坊前庭。
6. 下客点：离出口设计点近、离上客路 ≥ 1.2 m、不在路面 / 水面 / 别家；出口通道从下客点走到设计出口点附近的园路，单向闸立在路缘内 0.45 m。
7. R 按 0.25 m 栅格取边界：外侧是水面（桥面上照样立栏）/ 已有栏（≤ 0.45 m）/ 闸的边不立栏，其余立栏，链化后 DP 简化 0.2 m、按 ≤ 2.5 m 分段。
8. 两档都建：桌面 = 柱 + 双横杆 + 下护板；移动 = 柱 + 单横杆。碰撞两档一致。

## 各项目特例

- 威尼斯商店（stall，无迷宫）：店门前短直队（原 `a.queue`），无站台围栏——建筑本身即围合；进店 = 隐身逛店 20 s，原门出。
- 非实体占地（魔术城堡、镭射战船、D 式漂移、飞艇冲浪池、游湖码头）：占地本身可走，靠 R 外围栏封死。
- 海盗船岛：码头到牌坊只有摆架脚与船体之间一道窄缝，前庭用 0.2 m 细格找。
- 上客点在实体占地里（神马影院、魔术城堡、蹦极跳）：上座点放在闸后，座位过渡穿进建筑（演出 / 室内）。
- 大设施（海盗船 / 高空飞翔 / 蹦极 / 轰天雷 / 过山车 / 惊声尖叫）：一个装载窗放一批，在停稳段上下座；其余随时可上。
- 缺座位的 3 个项目（魔术城堡、福满云天、游湖码头）补 `registerSeat`。

## 不做（留 V2）

上下车 / 开闸 / 坐姿动画、多人同步（数据已是 id 表）、过街天桥。
