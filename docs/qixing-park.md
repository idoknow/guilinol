# 七星公园游览取景与休闲挂钩（IDOK-398）

> 状态：现行
> 负责范围：七星公园片区的观景点对焦/打卡、亭椅小憩恢复体力、休闲轻玩法预留挂钩，以及公园边界判定与探针接口
> 代码入口：`web/src/qixing/`、`web/src/main.ts`、`web/src/boot/venues.ts`、`web/src/walk/walker-api.ts`、`web/src/ambient/world-sampler.ts`、`pipeline/landmarks/qixing_kit.py`、`pipeline/landmarks/qixing_park.py`
> 最后核对：2026-12-07

七星公园公共步行区内的轻量观景与小憩模块：零首帧 DOM、零私有 `requestAnimationFrame`（挂入主循环 `gameplay` 阶段，园外经 AABB O(1) 早退），UI 采用全站「山水印」墨牌规范并避让桌面/手机快捷栏与气血条。

## 怎么用

- **步行触发**：徒步进入 `QIXING_SITES`（6 处观景点：花桥东口、华夏之光广场、揽胜亭双桥、观驼亭、七星驼峰门、桂海碑林门）或靠近 `QIXING_LEISURE_HOOKS` 启用亭椅（4 处小憩点：揽胜亭、观驼亭、广场石凳、普陀东环石凳）时，底部上方浮出单行墨牌提示；按 `E` 或点击提示触发。
  - **观景**：通过 `walker.face(yaw, pitch)` 将镜头顺着全站视线约定 `(-sin(yaw), -cos(yaw))` 对准景物焦心，静默记录进度并展开底部单行取景条（提供「拍照」调起主拍照模式、漫游模式「下一景」沿动线传送、「收起 / Esc」）。
  - **小憩**：调用 `walker.stamina.recover()` 满额恢复跑步体力并给出轻提示。
- **调试与验收探针**：`window.viewer.qixing`（只读状态 + 触发方法）。

## 设计与接口

- **公园边界单一数据源（`web/src/qixing/sites.ts`）**：
  - `QIXING_PARK_POLYGON`：由 OSM `way/243874128` 按 6 m 容差简化生成的 59 顶点世界坐标多边形（单位米），先经 `QIXING_PARK_BOUNDS` 做 AABB 粗筛，再做射线法判定，最后调用 `isPointInQuietZone(x, z)` 排除龙隐小学等校园静默区。`web/src/ambient/world-sampler.ts` 的 `inSevenStarPark(x, z)` 直接复用 `isInsideQixingPark(x, z)`。
  - `yawToTarget(fromX, fromZ, toX, toZ)`：返回 `Math.atan2(-(toX - fromX), -(toZ - fromZ))`，与 `web/src/play/spots.ts` `yawToward` 及 `walker.face` 完全一致。
- **探针接口（`window.viewer.qixing: QixingParkProbe`）**：
  - 字段：`bounds`、`sites`、`hooks`、`insidePark`（boolean）、`visited`（string[]）、`visitedCount`、`totalSites`、`activeSiteId`（string | null）、`panelOpen`（boolean）、`prompt`（`{kind: 'site' | 'rest', id, name, seal, actionLabel, distance} | null`）。
  - 方法：`trigger()`、`openSite(id)`、`triggerRest(id)`、`close()`。
- **自定义事件（`window`）**：
  - `qixing:view`：`detail = {siteId: string, name: string, visitedCount: number, totalSites: number}`。
  - `qixing:hook`：`detail = {hookId: string, kind: 'rest' | 'pond_feed' | 'stele_rubbing' | 'tea_stall', name: string, staminaRecovered: boolean}`。未启用的预留挂钩（`enabled: false`：观鱼喂鱼、桂海拓碑、油茶位）不展示 UI，供后续轻玩法按同协议接入。
- **存档与跨标签页合并**：
  - 键名：`localStorage['glol.qixing.visits']`（已访观景点 `id` JSON 数组；不改 `glol.save.v1` schema）。写入前读取最新持久化集合取并集，防止多标签页覆盖丢失进度。
- **与其他系统的关系**：
  - **按键仲裁**：`KeyE` 仅在徒步、园内、非 UI 遮挡、非交警执勤（`!isDutyScopeActive()`）且 `canRescue()` 为 `false` 时响应，触发时执行 `preventDefault()` + `stopImmediatePropagation()` 防止与 `web/src/walk/interact-arbiter.ts` 救援逻辑双触。
  - **状态所有权**：`walker.stamina.recover()` 在 `web/src/walk/walker-api.ts` 内部使用 `withOwner('player', ...)` 包装后重置体力并派发 `walk:stamina`，符合 [主循环](game-loop.md) 状态归属规范。

## 约束

- **预算**：3 套地标（`guihai_gate`、`qixing_tuofeng_gate`、`qixing_park`）字节级共享 1 张 1024×1024 KTX2 图集（总 VRAM 1.33 MB），每 LOD 最多 3 个合批绘制调用，零动态光源。
- **红线**：全部观景点与休闲挂钩遵守暴力等级 A，且距龙隐小学等校园静默区 ≥ 25 m；不修改景册十景（`web/src/play/spots.ts`）。

## 验收

```sh
npm run test:fixes
node --import tsx --test web/src/qixing/qixing.test.mjs web/src/ambient/ambient.test.mjs web/src/look/trees.test.mjs web/src/input/keymap-conflict.test.mjs
```

- 6 处观景点中心均命中 `kind: 'site'` 且朝向点积 `> 0.9999`；园外干道与校园静默区返回 `false`。
- 官方接地审计 `guihai_gate`、`qixing_tuofeng_gate`、`qixing_park` 均为 0 fails；无头实测全园 10 处落点 `inPeak === false`、Draw Calls ≤ 120、`.qx-bar` 避让底部快捷栏与气血条无叠层。
