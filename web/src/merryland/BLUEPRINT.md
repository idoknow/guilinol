# IDOK-644 兴安灵湖笑满天 · 旅游专线蓝图

主城站台常驻（轻量）→ 定点大巴 → 票根换场 → 独立园区场景（上车才懒加载，返程整体释放）。

## 模块与加载链

| 文件 | 作用 | 加载时机 |
| --- | --- | --- |
| `entry.ts` | 懒加载入口（只有类型导入与调度） | 主城首屏 chunk |
| `runtime.ts` | 时刻表驱动、站台/大巴、交互、换场、探针 | 首次步行 2.5 s 后 / `?merryland` |
| `station.ts` `bus.ts` `led.ts` | 主城站台、LED 站牌、3D 大巴 | 同 runtime |
| `ui.ts` `merryland-ui.css` | 山水印 UI：时刻卡、票根遮罩、园区 HUD、触屏摇杆 | 同 runtime（CSS 用 `<link>` 注入） |
| `park/*` | 园区 Scene + Camera、地形、片区、玩家 | 上车时（`import('./park/index.ts')`） |
| `contract.ts` `schedule.ts` `collision.ts` | 纯数据 / 纯函数（零 THREE、零 DOM） | 随 runtime；单测直接导入 |

## 时刻表（世界时，`lib/world-time.ts`：1 游戏小时 = 60 s 现实）

- 每日 **16:00** 发车：`schedule.ts` `departHour = 16`。
- 14:30 专线进站（`arriveLeadH 1.5`，驶入 `approachH 0.25`）→ 14:45 开门候客 → 15:45 检票催登（`lastCallH 0.25`）→ 15:55 关门（`closeH 5/60`）→ 16:00 发车 → 16:21 驶出视野（`leaveH 0.35`）。现实时间：候客窗口约 70 s。
- 发车前 3 游戏小时（现实 3 分钟）主城弹一次发车提醒吐司（`pillLeadH 3`，每班一次；站台 32 m 内不弹）。主城不再挂可点的「去站台」小签。
- `?merryland=bus` / 探针 `setRehearsalOffset()`：只平移本地时刻表（默认 80 s 后发车），不碰 `sky.ts` 的锚定时钟。

## 主城站台

- 世界坐标 `(-828.2, 175.0)`，中心广场北沿铺装环内；站台局部 +x 沿广场 E 轴（`MLD_STOP.yaw`）。
- 落点（局部）`(0.8, 0.4)`，面朝落客道；返程脚踩铺装面 `grade + 0.12`，走 `walker.resumeAt` 原地续步。
- 半径：F 交互 7.5 m、自动弹时刻卡 13 m、免发车提醒 32 m、3D 可见 950 m。
- 碰撞：`merryland-stop`（站台 / 候车亭背板 / 长椅 / 站牌立柱 / 花池）+ 停靠时 `merryland-bus`。
- 地图地标：`play/map-landmarks.ts` `merryland-express`（'中区'，tier 2）。

## 园区坐标（园区局部，米；root 世界 y = `MLD_PARK_Y` 152）

v2 起全部坐标由 `park/survey.ts`（OSM / 高德实测经纬度 → 园区米制，x 东、z 南）驱动，权威值见 `contract.ts`；下表只列核心锚点。

| 片区 / 设施 | 坐标 |
| --- | --- |
| 南端停车场 · 桂林专线落客 arrival | (179.5, 249.2)，面朝正门 |
| 正门 A 票口 gate | (104.4, 254.7) yaw π/2（6 朱红柱翠瓦长廊 + 两座八角重檐阁） |
| 欢乐中国城三拱城门 | (134, 176) 朝西；神马影院 (152, 198)；旋转木马 / 民俗广场 (214.9, 79.8) |
| 美国西部 | 峡谷泛舟站 (280, -6)；魔术城堡 (258, 33)；轰天雷 (239.7, -100.3)；梦幻旅程 (266, -92) |
| 梦幻世界 | 林丘顶 (136, -112) h 18 · 高空飞翔 50 m；梦幻城堡 (266, -156)；梦幻水世界 (339, -140) |
| 海盗村 | 海盗船 (88, -90) 白拱平台 deck 1.2；骷髅崖 (44, -58)；石堡 (30, -68) |
| 南太平洋 | 蹦极 (90, -15)；飞艇冲浪礁石 (131, -68)；破浪过山车站 (176, 54)；镭射战船 (126, 46) |
| 欧洲区（西半岛） | 马可波罗广场 (-12, -120)；D式漂移 (-6, -56) |
| 曼佗罗园 | 风雨侗桥 92.8 m；月老阁 (-124.3, -313.1)；福满云天 (-194.6, -212.5)；游湖码头 (4, -361) |
| 5 座实桥 | 风雨侗桥 92.8 / 九孔桥 66.4 / 彩虹桥 47.5 / 翡翠湾桥 38.9 / 峡谷桥 27.0 m（`SURVEY_BRIDGES`） |
| 水面 | `WATER_Y` -0.75（烟波灵湖 / 双内湾 / 峡谷河道 / 北湾共用一块镜面） |

## 预算（`MLD_BUDGET`）

DrawCalls ≤ 95 · Triangles ≤ 280k · TextureBytes ≤ 28 MB · 桌面 60 FPS / 手机 30 FPS。
探针 `viewer.merryland.getMetrics()` 返回本帧 calls / triangles、贴图字节、离园后 `parkResident=false` 与释放计数。

## 宿主接入（零改 `traffic/sim.ts` / `crowd.ts` / `bus-stops.ts`）

- `main.ts`：挂载、`anyIndoor` 挂起主城、`draw()` 短路、`viewer.merryland` 探针、`?merryland` 深链。
- `walk/index.ts` + `walk/interact-arbiter.ts`：F 键候选 `merryland_bus_stop`。
- `walk/input-guard.ts`：`body[data-merryland-active="1"]` 视作模态；`.mld-ui`（票根幕 / 园区 HUD，z 44）与 `.mld-city-ui`（城中小签 / 时刻卡，z 5，低于全屏地图 `.atlas` 12）都不触发画布拖拽。
- `play/map-landmarks.ts`：站台地标。

## 深链与探针

- `?merryland=1|park`：DEV / `?verify` 直达园区；`?merryland=bus`：DEV / `?verify` 彩排。线上 `1` / `park` / `bus` / `stop` 一律退化为 `stop`：漫游传送到站台并弹时刻卡，单人模式 / 执勤中只提示步行前往（`canTravel()`），不绕过每日 16:00 时刻表与站台距离。
- 执勤中（`trafficDuty` 非 idle）、小香港 / 上海街室内：`isWorldReady()` 为 false；拍照（`body[data-photo="on"]`）由 runtime 另判。三者都不出小签 / 时刻卡 / F 候选、不能上车、不传送。探针 `teleportToStop()` 仅 DEV / `?verify` 跳过这些规则。
- `window.viewer.merryland`：`getState` `getMetrics` `getSchedule` `enter(opts?)` `exit` `teleportToStop` `teleportInPark(x, z, yaw?)` `shot(1..9)`（固定验收机位：1–5 Phase A 见 contract.MLD_SHOTS，6–9 R3 见 MLD_SHOTS_R3）`setRehearsalOffset(sec?)` `boardBus`。

## Phase 清单

### Phase 1（本次）
- 主城站台 + LED 站牌（每日 16:00、倒计时、状态）、3D 大巴（涂装、透光车窗、随 `env.night` 亮灯、车门、车轮、进站 / 停靠 / 发车）。
- 票根换场（无黑切）、独立园区场景（天空 / 雾 / 光照同步 env，兴安喀斯特远山）。
- v2 Phase A：1:1 实测世界（4 m 地形网格、双湾水系镜面水、太阳阴影）、5 座实桥 + 浮桥 + 古画舫、正门 A 票口与 7 大区原型体量白模（原版繁 / 简 / 英文招牌，全部来自 `park/atlas.ts`）、实例化树冠、夜场暖窗 / 招牌 / 侗桥五亭红灯；无导览牌传送，只走真实园路与桥。
- 第三人称：1.7 m 游客（橙夹克 / 白 T / 牛仔裤 / 灰双肩包，摆臂摆腿）+ 跟随吊臂（6.5 m，俯仰 -0.16，滚轮或 = / − 3.2–16 m，不入墙不入水）；WASD / 方向键、Shift 跑、拖拽 / PointerLock 转视角、F 互动、Esc 返程；触屏摇杆 / 转视角 / 跑 / 互动。
- 固定验收机位 `viewer.merryland.shot(1..5)`（`MLD_SHOTS`）；R3 追加 6–9（`MLD_SHOTS_R3`，`shot()` 读 `MLD_SHOTS_ALL`）。
- 离园 100% 释放 GPU 资源；单测 `npm run test:merryland`。

### Phase 2
- 园区下雨 / 雨幕（目前园区不下雨，只同步云量与色调）。
- 游乐设施可乘坐（旋转木马、高空飞翔、海盗船摆荡、破浪过山车）与贴图精修。
- 园区 NPC 游客、片区背景音乐与环境音。
- 门票 / 钱包结算、集印打卡（与景册解耦）。

### Phase 3
- 多人同园（园区 AOI 频道）、夜场烟花与花车巡游。
- 更多片区细节与室内（城堡内部、西部酒馆）。
- 往返班次扩展（上午班、末班车）与站台广播。

## 可调常量

- `schedule.ts`：`departHour`、`MLD_SCHEDULE.*`（各阶段时长、`rehearsalLeadS`）。
- `contract.ts`：`MLD_STOP.*`（站台位置 / 半径）、`MLD_PARK.*`（园区布局）、`MLD_PLAYER.*`（步速、视角灵敏度、返程半径）、`MLD_BUDGET`。
- `runtime.ts`：`BOARD_CEREMONY_MS 2600`、`RETURN_CEREMONY_MS 1700`。
