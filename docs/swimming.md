# 游泳系统

> 状态：现行
> 负责范围：角色入水/上岸状态切换、泳姿动作、水面交互与河流水流、氧气条与强制上浮边界、水体波纹水花表现
> 代码入口：`web/src/swim/`、`web/src/look/water.ts`、`web/src/walk/index.ts`、`web/src/walk/fishing-hooks.ts`、`web/src/walk/tick.ts`、`web/src/walk/tick-foot.ts`、`web/src/walk/follow.ts`、`web/src/walk/camera.ts`、`web/src/walk/interact-arbiter.ts`、`web/src/ui/walk.ts`、`web/src/ui/guide.ts`、`scripts/verify-swim.mjs`
> 最后核对：2026-12-07

步行角色涉水进入漓江、桃花江及两江四湖等水域时自动切换为涉水、水面游泳与水下潜泳；支持蛙泳、自由泳冲刺、潜泳屏息与氧气耗尽强制自动上浮，并提供上岸攀爬与实时水面波纹水花视觉。

## 怎么用

- 默认开启，支持 `?swim=0` 临时关闭。
- **入水**：徒步走入浅水区（水深 ≥ 0.22 m）进入涉水，水深 ≥ 1.02 m 自动浮起进入水面游泳；从河岸、台阶或码头跳入深水触发落水水花并由浮力托回水面。车辆仍受岸边水体阻拦，桥面、栈道与高于水面 ≥ 0.08 m 的铺装不会误触下水。
- **泳姿与水面交互**：
  - 静止：踩水（`tread`），头部与肩部保持水面以上；
  - `W / A / S / D`（或摇杆）：蛙泳（`breaststroke`，约 2.25 m/s）；
  - `Shift`（或摇杆推到底）：自由泳冲刺（`freestyle`，约 3.55 m/s，复用体力系统）；
  - `X` / `Ctrl`（手机端「蹲」键）：水深 ≥ 1.42 m 且氧气充沛时下潜（`diving`）；
  - `Space`（手机端「跃」键）：水下按住上浮，贴近可攀爬堤岸/码头时轻按上岸；
  - `F`（交互键）：贴近可攀爬堤岸时显示「上岸」（`climb_shore`），一键翻上岸面。
- **河流漂流**：漓江主航道顺流约 0.46 m/s、桃花江约 0.26 m/s，两江四湖（杉湖、榕湖、桂湖、木龙湖）静水无流速；正常泳速可轻松逆流。

## 设计与接口

- **模块边界**：核心逻辑拆在 `web/src/swim/`：
  - `types.ts`：状态与参数定义（`SwimPhase`、`SwimStroke`、`OxygenSnapshot`、`SwimProbe`）；
  - `water-query.ts`：与 `look/water.ts` `chunkWater` 一致的 4 m 双三角水深/河床插值，以及桂林水系流速场；
  - `state.ts`：固定步长（1/60 s）状态机、浮力弹簧阻尼、氧气消耗/恢复与上岸轨迹；
  - `pose.ts`：面向 `AvatarRig` 的 5 套程序化泳姿（踩水 / 蛙泳 / 自由泳 / 潜泳 / 上岸）；
  - `fx.ts`：3 组 `InstancedMesh` 池化特效（羽化着色器水面涟漪环 24、抛物线水花滴 48、口鼻上升珍珠气泡 32）+ 潜泳水下青绿地平线穹顶（旱地隐藏 0 draw call），联动 `look/water.ts` `setSwimWaterRipple` 驱动平面镜面水体实时波纹与水下仰视透光；
  - `oxygen-hud.ts` / `swim.css`：遵循「山水印」令牌的单字「氧」方印氧气匣（挂载在 `.cb-vitals`，窄宽桌面自动叠放于左下「按键 游泳」卡上方，手机贴底栏上方，全视口零重叠）与无 `backdrop-filter` 水下青绿视界；
  - `audio.ts`：纯程序化 WebAudio 水声（入水、涉水、划水、打腿、下潜、气泡、破水换气）。
- **氧气与安全边界**（遵循 `AGENTS.md` 无死亡规则）：
  - 最大氧气 `24 s`；潜泳消耗 `0.75 / 1.0 / 1.45 s/s`（悬停 / 游动 / 冲刺），水面恢复 `5.5 s/s`，岸上恢复 `8.0 s/s`。
  - 阈值：`≤ 35%` 赭黄预警（`low`）、`≤ 18%` 朱砂告急（`critical`）、归零（`exhausted`）触发强制自动上浮（解锁阈值 `35%`）；若在桥底/水下障碍物下方上浮受阻超过 `3.5 s`，自动安全送回最近岸边。
- **事件与调试探针**：
  - DOM 数据集：`body[data-swim="wading"|"surface"|"diving"|"climbing"]`；
  - 窗口事件：`walk:swim`（`{phase}`）、`walk:swim-oxygen`（`OxygenSnapshot`）；
  - 探针：`window.viewer.walk.probe().swim` 与 `window.viewer.walk.swim`（`?verify` 下提供 `setOxygen` / `setControl` / `reset`）。

## 约束

- 渲染开销：旱地隐藏粒子组（0 draw call），水中合计 ≤ 3 个 `InstancedMesh` draw call；水面着色器在 `uSwimPos.w <= 0.01` 时通过 uniform 分支跳过涟漪计算。
- 无新增 `requestAnimationFrame` 循环，完全由主循环固定步与展示阶段推进。
- 不修改存档 schema，不持久化水中坐标作为重进落点。

## 验收

```sh
npm run test:swim
QA_NATIVE_GPU=1 npm run verify:swim
```

通过标准：
- `npm run test:swim` 全部 10 项单测通过（水深插值、流速、桥面防误触、涉水/水面/潜泳/上岸切换、氧气耗尽强制上浮与受阻回岸、泳姿数值、氧气 HUD 零多余写、交互仲裁）；
- `npm run verify:swim` 在真实桂林世界通过桥面干地、漓江入水、蛙泳/自由泳、水下潜泳与氧气消耗、强制上浮、上岸恢复及 390×844 手机端 HUD 零重叠断言，并输出 3 张 ≤ 1024 px 实拍截图。
