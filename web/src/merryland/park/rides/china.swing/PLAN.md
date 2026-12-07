# 疯狂秋千 `china.swing` V1 精做

参考：`02_chinatown/official_chinatown_10.jpg`（官网现貌：青花瓷柱、彩色斗椅、伞缘蓝黄波浪环）、`chinatown_rides_baidu_01.jpg`（红黄伞底）、`mld_aerial_2_09.jpg`（俯拍粉莲伞顶 + 波浪环 + 外圈绿栏）。

## 现状（本提交）

| 件 | 做法 | 文件 |
|---|---|---|
| 摆荡 | 逐椅外张：伞冠倾斜时吊点起伏改等效重力 → 高侧外张小、低侧大；起转 / 刹车角加速度后拖，满速风阻后拖，个体 ±1° | `kin.ts` |
| 座椅 / 伞缘 | 彩色斗椅（粉 / 绿 / 橙 / 紫 / 黄 / 天蓝轮换）；蓝黄半圆波浪环 | `lands/china/rides.ts` 的 `swing()` |
| 动线 | 框架全自动：排队 → 迷宫（带 NPC）→ 上座点 F → 乘坐 → 下客 → 出口通道 → 单向出口闸 → 园路。`flow.ts` 只写死 `load`（框架推导值）+ 第一视角相机（环绕 7 m）；stationBox 不填（吊椅最远外摆 ≈ 8.9 m < 占地 r 10.3，已核） | `flow.ts` |
| 分座 | 48 座（双档同 48，V2 与 capacity 对齐）：先外圈再内圈，圈内按该窗停稳姿态真实上座走线从短到长（V2-RIDENPC，玩家与 NPC 同表），超出回绕；上座走位：上座点 → 栅栏闸 → 进口踏步 → 台面外环走道 r 6.8 → 本椅椅前 → 坐进；眼位 / 视线 = `kin.ts` 吊椅矩阵解析解（无数值抖动，不另加平滑）；逐帧位移 < 0.2 m 单测已验 | `seat.ts`，片区 `swing()` 登记 |
| 排队凉棚 | 迷宫栏线上朱漆方柱 + 金枋 + 青花蓝白斜条双坡棚 + 金脊 + 红垂边；桌面隔条挂小红灯笼（night）；移动 ≤ 3 条、每坡一块 | `index.ts`（布局 `layout.ts` 按 `queue:china.swing` 碰撞盒现算） |
| 青花大缸 | 牌坊两侧各一口（白胎钴蓝带 + 三竿竹），一侧挡住时半平面兜底扫描 | 同上 |
| V2 钩子位 | 出口闸外 10 m 内路边「照片取件 · 失物招领」亭（样片板 + 柜台），`group.userData.exitHook` 给 V2 接照片购买 | 同上 |
| 彩蛋：飞鞋 | 见下 | `index.ts` + `layout.ts` |

预算（node 挂载实测，`group.userData.budget`）：插件桌面 **2 DC / 3612△**，移动 **1 DC / 984△**；离秋千 / 牌坊 / 凉棚 / 取件亭 / 拖鞋都超 70 m（移动 40 m）整组隐藏；无全屏后处理。

## 彩蛋：飞鞋

满速段（周期 41.5 s）从 5 号外圈椅起轮询，取第一把椅前沿真速度出手能落到园路上的（离秋千 ≥ 12.5 m、可站、非水）甩飞一只粉拖鞋，真弹道翻滚落地；进园后第一趟必甩，之后按趟号哈希约半数趟。附近 45 m 内提示；走到鞋旁 `F` 捡起 →「送到出口旁的失物招领亭」→ 亭前 `F` 交还，柜台右端摆出物归原主的拖鞋。地上 160 s 没人捡园丁收走。拖鞋顶点并在静态网格末尾逐帧改写，不另起 DC。状态探针 `group.userData.eggState()`。

## 遗留 / 下一步

1. ~~**共享请求：秋千走上客窗。** 秋千不在 `ride-flow` 的 FLOW_BIG，`env.moving = null`：转着也能上座 / 离座（走位最后一段追活动吊椅），乘坐固定 40 s 不跟伞冠周期。建议 `ride-flow.ts` 把 `china.swing` 并入大设施，`rideMoving` 接 `swingState`（周期 80 s，0–10 s 停稳放下、74–78 s 落下）。~~ V2 已做（已并入 FLOW_BIG，按 `swingState` 80 s 周期停稳上下客），见下。
2. ~~下客走位：同轰天雷遗留 unseatPath（现为座位直线 lerp 到 exitPath[0]，会穿过吊椅 / 栅栏）。~~ V2 已做，见下。
3. **片区名探针（老板疑点）**：牌坊 (145.9, 107.6) 一带 HUD 显示「南太平洋区」，秋千中心 / 出口 / 入口支路显示「欢乐中国城」。原因：`collision.ts` 的 `zoneAt` 在 PLAN_ENABLED 分支走 `zoneOfPlan`（按片区种子 Voronoi 最近），秋千排队迷宫和牌坊被压缩布局拉到西北、贴着太平洋过山车站，落进 pacific 格子。共享文件未改，建议 `zoneOfPlan` 先按 `queue:* / flow:*` 碰撞盒所属项目片区判，再退回 Voronoi。
4. NPC 乘客上座后框架隐藏（sim.ts），吊椅上看不到别的游客；飞鞋「前面那把椅上有人」只是文案。
5. 双档四机位截图已跑（`z-rubbish/mld-r-china-swing/{desktop,mobile}/`）：全程 gate→load→seating→ride→landed→unseating→exit→idle 无瞬移（步行峰值 1.9 m/s），控制台 0 报错；峰值桌面 68 DC / 257k△、移动 45 DC / 134k△。
6. 凉棚底面在 toon 光照下偏黑（朝下的面全进暗部），斜看蓝白条有抖动纹；下一步给棚底加一层暖白顶棚板或改走 night 槽的半亮色，再复拍「排队中」。

## V2 上下客框架（12-06）

| 项 | 文件 | 说明 |
|---|---|---|
| 离座走线 | `seat.ts` `swingUnseatPath`、`index.ts` | 按 `bound.lastT` 现算此刻停稳吊椅：座位眼位 → 椅前（`−FRONT_M`）→ 外环走道（`SWING_AISLE_R` 6.8，取短弧、0.2 rad 分段绕至出口方位 `aE`）→ 出口踏步顶（`pr − 0.4`）→ 踏步下（`pr + 0.5`）→ 出口栅口 `E0`；未绑定或未读座时返回 `null` |
| 脚高 `h` | `seat.ts` | 座位 / 椅前 / 外环走道 / 踏步顶 `h = plat`（0.6 m），踏步下与 `E0` 为 `0` |
| `E0` 常量 | `seat.ts` `SWING_UNSEAT_EXIT` | `[177.5135, 125.7441]`（镜像围合规划 `exitPath[0]`，与 `checkUnseat` 互锁） |
| 单测 | `unseat.test.mjs` | 未绑定 / 未读座返回 `null`；桌面 / 移动各 48 座各两停角（`SWING_CYCLE·2+1`、`SWING_CYCLE·3+1`，跟 spec 周期走）全座过 `checkUnseat`（含圆台沿带、障碍、玩家 / NPC 状态机），并验外环半径、出站台方位与首末 `h` |

新遗留：乘坐要求 40 s，现参数运转 68 s（升冠起到降冠落，周期 80 s、停稳窗 12 s）。要改 `lands/china/spec.ts` 的 `SWING_SEGS` / `SWING_CYCLE_S`（本单无权），建议补丁 `/Users/pan-work/z-rubbish/mld-v2-seatflow/spec-clock-suggest.diff`（周期 52 s、`SLIPPER_TAU` 35，副本上本目录单测全绿）。
