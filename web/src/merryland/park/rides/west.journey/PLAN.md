# 梦幻旅程 west.journey — V1 计划

kind = ride（室内暗乘矿车），capacity 24，cycleS 240，thrill 1。招牌「梦幻旅程 / MAGICAL JOURNEY」原文不动。

## 参考
- `.research-idok644/refs/03_wild_west/vr720_08_hongtianlei_and_magical_journey.jpg`：明黄馆、白柱骑楼、黄底招牌、紫/青卷纹拱门。
- `.research-idok644/refs/03_wild_west/mld_street_detail_02.jpg`：明黄馆白柱廊。
- `.research-idok644/rides-v2/report.md` 1236–1335：骑楼 10 柱遮阳排队、拱门+测高尺+等候屏、出口礼品廊、五幕暗乘、4 座矿车 2×2。色：#F2C94C 黄、#5E3A22 木柱、#2B2D30 黑铁、壁灯 #FFA94D。

## 现状（desktop，截图 /Users/pan-work/z-rubbish/mld-west-journey/now/）
| 机位 | DC | △ | content |
|---|---|---|---|
| entryA (254,-14) | 62 | 237,441 | 0.728 |
| queueB (247,-31) | 66 | 245,869 | 0.778 |
| overC (222,-40) | 53 | 202,885 | 0.776 |
| exitD (251,-3) | 63 | 235,344 | 0.723 |

问题：外立面缺白柱骑楼；排队迷宫铺在东侧空草地，无遮阳无陈设；单车单座，和 capacity 24 不符；出口外空地无 V2 钩子；旧 ride-session 49 s 排不上。

## 几何（规划系）
- site (234.6,−15.6) rot π/2；立面 x=238.4；门 z −14.6（入）/ −7.4（出）；站台约 (237.95,−23.6)。
- 迷宫 frame o (245.21,−17.07) u (1,0) v (0,−1) depth 17.8 width 11.88 → x 245.2–263.0，z −17.1…−29.0。
- arch (262.21,−29.85) yaw π；gauge (260.96,−30.3)；booth (247.21,−15.49)；exitGate (242.6,−7.4)。
- 迷宫碰撞标签 `queue:west.journey`，mod 宿主建于迷宫之后，ctx.extra 可读。
- mods.step 的 t = atmo.uTime，与 rideBone pose 同时基 → 插件内可按 journeyCart(t) 同步拖挂车厢 / 宝箱。

## 方案（park/rides/west.journey/index.ts，ParkMod）
1. 骑楼遮阳：白柱（#F2F0E6）+ 黄檐（#F2C94C）+ 木梁（#5E3A22）跨迷宫，柱落边栏线外，小圆碰撞追加进 ctx.extra；迷宫矩形从 ctx.extra 的 `queue:west.journey` 包围盒推（框架改迷宫也跟随）。
2. 排队陈设：海报木牌、壁灯（night 槽）、木桶、矿车轮装饰；不新增文字贴图。
3. 出口 V2 钩子：出口 (242.6,−7.4) 外照片取件亭占位（亭+相框墙），留 `exitHook` 坐标给 V2 接礼品廊。
4. 彩蛋：淘金槽（排队区旁，F 淘金，toast 计数，第 5 次「金块！」+ 发光）；馆内金矿宝箱随矿车经过 D 段开盖发光（step 按 journeyCart）。
5. 多人：插件内 InstancedMesh 拖挂 2–3 节车厢沿 journeyTrack 按弧长偏移；座位接口等框架 StationBook，再把 spec capacity 对齐座位数。
6. 预算：桌面 toon+night ≤2 DC/≤5k△，移动 ≤1 DC/≤2.5k△；每材质合一网格，matrixAutoUpdate=false；超 70/40 m 整组隐藏。

## 阶段二（框架落地后）
`git merge refs/heads/feat/idok-644-merryland`，打开本项目开关，调围合/排队/出口/视角，过 V1-PER-RIDE.md 9 项，双档四机位（排队入口、排队中、乘坐、出口）截图 + dc/tri。
