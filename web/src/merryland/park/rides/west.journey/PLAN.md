# 梦幻旅程 west.journey — V1 计划与现状

kind = ride（室内暗乘矿车），capacity 24，cycleS 240，thrill 1。招牌「梦幻旅程 / MAGICAL JOURNEY」原文不动。

## 参考
- `.research-idok644/refs/03_wild_west/vr720_08_hongtianlei_and_magical_journey.jpg`：明黄馆、白柱骑楼、黄底招牌。
- `.research-idok644/refs/03_wild_west/mld_street_detail_02.jpg`：明黄馆白柱廊。
- `.research-idok644/rides-v2/report.md` 1236–1335：骑楼遮阳排队、出口礼品廊、五幕暗乘、4 座矿车 2×2。色：#F2C94C 黄、#5E3A22 木柱、#2B2D30 黑铁。

## 几何（压缩后真实场地）
- site (234.6,−15.6) rot π/2（局部 x → 世界 −z，局部 z → 世界 +x）；立面 x≈238.4；入口门 z −14.6，出口门 z −7.4。
- 迷宫（`queue:west.journey` 包围盒推）o (245.21,−29.85) u (1,0) v (0,1) depth 18.6 width 12.78。
- 围合：入闸 F (244.08,−18.33)，上客点 (239.61,−17.04)，下客 / 出口 (242.6,−7.4)，出口闸 (242.6,−13.67)。
- stationBox 不填：框架默认 site+1.5 m 已在压缩场地核过（上客点在馆壳内侧，下客点在出口门外）。enclosure.test 14/14。

## 做法
| 项 | 文件 | 说明 |
|---|---|---|
| 围合 / 视角 | `flow.ts` | load 写死框架推导值（防场地再压缩漂移）；unload / exit 用默认 spec.exit；camera first，orbit 4 m |
| 编组 24 座 | `seat.ts` + 片区 `lands/west/rides.ts` 梦幻旅程段 | 6 节 × 2×2 四座 = 24 = capacity；头车挂运转层骨，后 5 节插件拖挂；共用 `bindJourney()` 状态，弧长间距 2.4 m |
| 发车时序 | `seat.ts leadS` | 整列停 A 道（馆内）；玩家走到座位坐好才发车，按 journeyCart 速度曲线在 RIDE_S（40 s）内跑完一整圈回站 |
| 进馆走位 | `seat.ts` seat fn | 上客点 → 入口门 → 站台过道 → 本座，2.4 m/s 连续走，不瞬移进车 |
| 拖挂车厢 | `index.ts` | 5 节合一网格，每帧改顶点；只在玩家处于馆内时显示 |
| 骑楼遮阳 | `index.ts drawEave/drawPost` | 白柱黄檐木梁跨迷宫，柱落栏线外，小圆碰撞进 ctx.extra（标签 `mod:west.journey`） |
| 排队陈设 | `layout.ts planJourney` | 木桶 / 海报木牌（剪影，无文字贴图）/ 矿车轮，沿迷宫外沿按离拱门远近排；desktop ≤10、mobile ≤5 |
| 出口 V2 钩子 | `index.ts drawPhoto` | 出口外照片取件亭占位，`group.userData.exitHook {x,z,yaw,kind:'photo'}` 给 V2 礼品廊 |
| 单测 | `journey.test.mjs` | 24 座分配、停站在馆内、上座→乘坐→落站每帧位移 < 0.12 m（无瞬移） |

纯逻辑拆在 `layout.ts` / `seat.ts`（不依赖浏览器模块，node 可测）。

## 彩蛋：淘金槽
迷宫外沿木淘金槽（离拱门 ≥5 m，避开排队人流）。走近 1.7 m 出「F 淘金」：前四盘依次「只有河沙 → 盘底亮了一下 → 几粒金砂 → 一层金砂」，第五盘「金块！」，盘里留下一块狗头金（静态网格末尾顶点抬起，不加 DC）。`group.userData.easterEgg {x,z,kind:'gold-pan'}`。

## 预算
- 插件静态网格（骑楼 + 陈设 + 淘金槽 + 取件亭）与拖挂车厢互斥显示 → 任一时刻插件只占 1 DC，两档都是。
- 三角形（node 挂载实数）：静态 desktop 1,732△ / mobile 708△；拖挂 5 节 desktop 600△ / mobile 120△；互斥 → 插件峰值 desktop 1,732△、mobile 708△（限 3k / 1.5k）。头车 1 节在片区运转层骨里（desktop 120△ / mobile 24△）。
- 离最近关键点 >70 m（desktop）/ >40 m（mobile）整组隐藏；无全屏后处理。

## 验收（截图 /Users/pan-work/z-rubbish/mld-west-journey/）
| 机位 | desktop DC / △ | mobile DC / △ |
|---|---|---|
| 1 排队入口（拱门外） | 78 / 249,954 | 42 / 114,640 |
| 2 排队中（迷宫里） | 48 / 181,347 | 36 / 94,245 |
| 3 乘坐（馆内第一人称） | 43 / 165,948 | 29 / 78,851 |
| 3b 乘坐（馆内 C 环绕） | 51 / 175,775 | 33 / 82,961 |
| 4 出口 | 53 / 184,823 | 33 / 89,285 |
| 5 淘金槽（第五盘出金） | 47 / 178,883 | 28 / 84,005 |

全流程 trace（两档一致）：queue → gate → load → seating → ride（37 s）→ landed → unseating → exit → idle，玩家最大速度 4.74 / 4.65 m/s（无瞬移），控制台 0 错误。

28 机位扫描峰值：desktop DC 86（机位 2）/ △ 273,435（机位 9），限 95 / 280k；mobile DC 50（机位 2）/ △ 138,764（机位 13），限 60 / 160k。两档控制台 0 错误。

## 遗留
1. 下客走直线到出口 (242.6,−7.4)：前排车厢走出口门，后排车厢会穿外立面约 1 s——同轰天雷遗留 1（unseatPath）。
2. 列车按本机玩家时刻表发车；NPC 上车时隐藏（V1 统一），多人同步发车时刻表留 V2。
3. 站台过道走位在 desktop 擦过 A 段矿架立柱（局部 x −2），约 0.1 s。
4. 馆内 C 环绕 4 m 时相机部分被暗馆壳挡——同轰天雷遗留 5（camera.orbitYaw）。
5. 馆内暗乘场景沿用片区原美术，整体偏暗；五幕灯光 / 宝箱开盖留 V2。
