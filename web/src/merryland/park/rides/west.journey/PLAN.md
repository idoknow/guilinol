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

## V2 同车厢（12-05，P17）

同组排队坐同一节车厢，沿途 5 处布景到点按 F「打卡」，本车厢一起攒数。分座走同班分组框架（`park/life/ride-groups.ts`，见 V1-RIDE-FLOW「同班分组」）；`SEAT_LAYOUT['west.journey'] = { car: 4, row: 2 }`，与 `seatOf` 的 slot → (节, 座) 同口径（单测互锁）。

| 项 | 文件 | 说明 |
|---|---|---|
| 站点 / 判定 / 计数 / 成就 / 文案 | `stamp.ts`（无 three） | 5 站：B 道峡谷（−3, 0）、星穹（4.6, 0），C 道火车头（−7, −2.4），D 道金堆（−2.3, −4.6）、宝箱（6.6, −4.6）；灯坐低岩墙顶。过点时刻 = 本车厢弧长（`leadS − 节号 × CART_GAP`）越过站点弧长的时刻，按本趟 run 现算，6 节都按同一顺序过 5 站 |
| 判定窗 | `stamp.ts` | 灯提前 1.6 s 渐亮；窗 = 过点 −0.9 … +0.2 s（窗开时灯还在前方 2 m 多、在视野里）；窗外按不扣分，短锁 0.5 s |
| 同车厢 | `index.ts seatsOf` | `playerBatch(RIDE_ID)` + `carMates` → 本节 4 座谁坐（me / real / npc / empty）；名单里没有玩家（比如瞬移进来）= 只有自己 |
| NPC 自动打 | `stamp.ts StampRound` | 每个同车 NPC 抽一个命中率 0.5–0.85（种子取本趟 run.start 与座号），命中的在窗内随机时刻点亮 |
| 场景件 | `stamp-view.ts` | 一个网格：5 盏马灯（占地局部，首次乘 site）+ 本车厢前沿小牌（车厢局部，每帧乘 site × carLocal，只传小牌那段）；4 × 5 灯格 + 座标 + 两位七段数；toon 自发光变体，不开 clear（小牌离眼 0.5–1.3 m） |
| 显隐 / busy | `index.ts step` | 本项目 seating / ride / landed 显示；busy 只在 ride；离开 ride 结算一行 toast + 成就 |
| 探针 | `group.userData.stampState()`；`?verify` 下 `globalThis.__mldJourney = { stampState, queue, batch, lastBatch }` | cross / order / open / cells / carHits / mine / result / seats / groups / budget |

成就：本人全中 → `merryland.journey.stamp`（一站不落）；同组 ≥ 2 名真人全员全中 → `merryland.journey.crew`（同车好友）。现在没有联机房间，玩家是单人组，crew 只在单测里触发。

拍板（无人值守自定）：
- 矿洞（A 道）不设站：停站时整列压在 A 道 x −9…3，后 4 节一发车就过矿洞，灯来不及提前亮；换成 D 道宝箱（mobile 无宝箱模型，灯照样亮）。
- 「单人全中」理解为本人全中，同组里自己全中也给 stamp；crew 要求同组真人全部全中。
- 小牌立在车头护杠正中的短铁杆上（牌宽 0.3 m，牌心低于眼高 0.2 m）：前排看路时它在斜下方一小块，后排从两人头之间看见。第一版 0.54 m 宽，实机截图前排占小半屏且打卡数被挤出画面，已缩到 0.55 倍；第二版把杆插在车头灯上、牌探出车鼻，后排看杆要穿过护杠，改成杆只从护杠顶往上。

预算（打卡网格，只在坐本项目时显示）：见下表验收；分组框架 0 几何。

| 截图（/Users/pan-work/z-rubbish/mld-v2-group/shots/） | 桌面 dc / △ | 手机 dc / △ |
|---|---|---|
| g1 分组排队 | 73 / 227794 | 44 / 116294 |
| g1c 队头 / g1d 同组 | 67 / 234727 · 66 / 210443 | 38 / 105902 · 36 / 96604 |
| g2 同组同车厢 | 57 / 207272 | 40 / 109143 |
| g4 车上小牌 | 47 / 170987 | 31 / 79842 |
| g5 结算 | 58 / 197396 | 34 / 87107 |

本项目增量：桌面 +1 DC / 292△，手机 +1 DC / 220△（不坐本项目 0）。

### 暂停存档（12-05 03:3x，老板令关机）

- 做到哪：同班分组框架（ride-groups.ts + sim.ts 接入 + 单测）、P17 打卡玩法 + 车上小牌 + 成就 + toast、文档（V1-RIDE-FLOW / V1-PLAY P16·P17 / 本节）全写完；tsc 0 错；test 599/601（plan.test「求解 < 50ms」已知抖动，单跑 6/6）；build 通过；双档第 3 版小牌截图全部出齐（桌面 5/5 一站不落、手机故意漏 1 站 4/5，errs 空）。
- 剩什么：① g3-punch 两档日志没记 dc/tri（截图在）；② index.ts begin() 在 seat.ts 尚未写好本趟 run 的第一帧会开一轮空 cross 的局、下一帧 runKey 变了自愈，无副作用，可加守卫 `t >= run.start && t - run.start <= run.end` 再开局；③ crew 成就要联机同组真人（setRideParty 是注入口）；④ 同车 NPC 乘客在 V2-A 前仍不可见。
- 下一步：按任务要求的正式提交信息 `feat(merryland): IDOK-644 V2 同班分组 + P17 梦幻旅程同车厢 [V2-PLAY]` 重提（草稿在 /Users/pan-work/z-rubbish/mld-v2-group/commit-msg.txt），或直接把本 WIP 交统筹验收。
