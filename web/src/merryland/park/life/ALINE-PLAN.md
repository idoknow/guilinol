# IDOK-644 V2 A 线遗留（aline）决策记录

## A 过山车补座
- 原清单写「容量 26」，代码 `PACIFIC_SPEC` 里 pacific.coaster capacity = 16，以代码为准。
- 根因：移动档只挂 5 节 = 10 座 < 16，slot 取模叠座。修：`rides/pacific.coaster/seat.ts` 导出 `COASTER_CARS`，双档都挂 8 节 = 16 座，片区 `lands/pacific/coaster.ts` 读它。
- 预算：客车进 partRig 合并网格（1 + 8 + 3 = 12 ≤ PART_MAX 16），0 新 DC；三角增量见下方实测。
- 单测互锁：双档 `seatList(COASTER_CARS[tier]).length ≥ capacity`、parts ≤ 16。

## B 秋千 / 梦幻旅程 NPC 真走上下座
- 框架 `npcWalk`（`play/ride-flow.ts`）：项目给上座 / 离座走线（带脚高），NPC 定速 1.4 m/s 走；大设施按 `left`（停站剩余秒）提速，上限 2.8 m/s，来不及就站在上座点等下一窗，不瞬移、不跨窗上座。坐下 0.6 s、起身 0.5 s；离座走到走线末点那一帧接出口通道。只对 NPC 生效，玩家路径不变。
- 渲染（`life/seated.ts`）按同一走线、同一步速、同一起点时刻 `t − stageT` 复算，与 sim 位姿逐帧一致（`play/npc-walk.test.mjs` d）。
- 秋千：NPC 吊椅 = (slot, 停站窗) 纯函数，走线按窗内静止位姿（80n + 5 s）建；NPC 读座不碰玩家状态。修前 NPC 离开视野 > 1.5 s 回来会按此刻就近重分座（乘坐中换椅）；窗边界（tau 78–80 还在 ride、落站后在新窗里）也锁同一把椅。最远吊椅走线 29.5 m，开窗起需 2.69 m/s，上限取 2.8：等在上座点的人下一窗一定上得去（单测双档 20 窗全座互锁，修前 2.6 时 desk slot 45 永远上不去）。
- 梦幻旅程：NPC 读座只给活座位，不动玩家走位 / 发车计时（修前 NPC 读座会重置玩家这一趟），进 `SEATED_RIDES`。走线按停站位姿建；玩家发车等同班已开走的 NPC 坐好（`npcBoardEnd`，仍夹 run.end − 12）；挂 `rideMovingHook`：玩家这一趟内报在开，NPC 不新上座、落站不起身，跟车回站再下。

## C 蹦极 / 卡丁车背景挡人
- 已解决（V2-A 主线已替换，本单只复核）：`lands/europe/karts.ts` 与 `lands/pacific/rides.ts` 的 `registerSceneRiders` 不再挂积木乘客；`life/seated.test.mjs`「全园不再画积木乘客」守住。双档无头截图（s23、s26、卡丁车、蹦极）背景里没有积木乘客。

## Carbon 快审
- R1（diff 至 cf6f84df）：需修后合入，三条：
  1. 梦幻旅程座位回调 slot / t 为 NaN 或 ±Infinity 时 `CART_EYES[NaN]` 抛错 → 回调开头非有限直接 return false。
  2. `swingChairIndex` 非整数 slot 算出小数椅号 → 先 `Math.floor`，空布局 / 非有限给 NaN（调用方已判 NaN）。
  3. `npcBoardEnd` 只增不减、跨会话残留：新会话时钟归零后把玩家发车顶到 run.end − 12 → `createFlowSession` 整表清、`bindJourney` 与梦幻旅程 dispose 清本项目键。
  三条都补了单测（改前失败输出见回报）。
- R2（diff 至 25ad3707）：可合入，八项全过。

## 预算实测（29 机位，25ad3707）
- 桌面：三角峰值 s9 275,684（基线 275,736，上限 276,736），DC 峰值 s2 88（≤ 95）。
- 移动：三角峰值 s14 140,677（基线 142,092），DC 峰值 s2 52（≤ 60）；过山车站台机位 s24 107,567。
- 移动档过山车 5 → 8 节进同一 partRig 合并网格，0 新 DC；三角增量落在人群抖动内（cf6f84df 那轮移动 s14 142,100）。
- console 0 错（含 hook-missing）。

## 截图证据（双档无头，`/Users/pan-work/z-rubbish/mld-v2-aline/`，标 dc / tri）
- A 过山车站台：`A-coaster-desktop.jpg`（玩家 slot 10，同班 ≥ 11 人，峰值 dc67 tri229,690）、`A-coaster-mobile.jpg`（峰值 dc39 tri110,139）。一批人数 = 发车时队长与 capacity 取小（sim dispatchAttraction），移动档这批未坐满 16；满批座位由单测 `seatList(COASTER_CARS[tier]).length ≥ capacity` 且各座不重叠守住。
- B 秋千：`B-swing-board-{desktop,mobile}.jpg`、`B-swing-unseat-{desktop,mobile}.jpg`。
- B 梦幻旅程（玩家同班、C 切环绕机位）：`B-journey-board-{desktop,mobile}.jpg`、`B-journey-unseat-{desktop,mobile}.jpg`。
- C 背景：`C-bg-desktop.jpg`、`C-bg-mobile.jpg`（s23、s26、卡丁车、蹦极）。
- 全部抓拍 console 0 错。

## 动作观感自判
- 上座：上座点 → 闸口 → 踏步 → 外环走道 → 椅前，沿通道走、转身平滑，坐下 0.6 s smoothstep 无弹跳；秋千远座小跑略快但不突兀。
- 离座：先在座上起身再沿走道出闸，接出口通道无跳帧。

## 遗留
- 秋千远座上座最快 2.8 m/s 小跑，人物步态节拍固定，快走段脚底轻微打滑。
- 梦幻旅程没有玩家时编组停站，NPC 坐在停站车里按框架时长「乘坐」后下车（车不开）。
- 起身 0.5 s 过渡恰逢玩家发车，会被车带偏一点。
- 移动档秋千 16 椅 < capacity 48，slot 取模同椅（本单不改）。
- 挂钩子后 sim `boardLatch` 不再按「还有人在 ride」顺延上一班离站时刻（仍保留 rideS + BACK_GAP_S 间隔）。
