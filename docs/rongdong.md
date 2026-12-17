# 七彩溶洞

> 状态：现行
> 负责范围：普陀山西壁脚的七彩溶洞：主城洞口、全屏溶洞小世界、光路解谜、洞册收集、本地进度
> 代码入口：`web/src/rongdong/`、`web/rongdong.html`
> 最后核对：2026-12-17

七星公园普陀山西壁脚有一处洞口。在洞口按 `F` 进入自建渲染器的全屏溶洞小世界。玩家提着灯进洞，转动四面镜石，把天窗落下的白光折过彩色石幔染上颜色，再送到同色的灯芯。赤、碧、紫三盏灯芯都点亮后，大厅的彩光分层全开（终章机位）。洞里有八种沉积，走近就自动记进洞册。这个玩法不发钱，进度只存在本机。

## 怎么用

- **主城入口**：洞口贴在普陀山西壁直壁脚 (628.8, 508)，地面是坡度约 0.42 的山脚坡；门口判定圆心 (626, 508)，半径 2.6 m，脚下与门口地面高差 ≤ 2.4 m。任何玩法模式都能进。大地图上登记为 `rongdong`（家族 `scenic_water`）。
- **洞内操作**：
  - 桌面：`WASD` / 方向键走，`Shift` 快走（3 m/s，平常 2.4 m/s），拖鼠标转视角。`Q` / `E` 转身边最近的镜石（每档 22.5°，共 8 档）。`Esc` 先合上洞册，再按一次出洞。
  - 触屏：屏幕左 45% 是浮动摇杆（推到底快走），其余区域拖动转视角。右下两颗转镜按钮，可点区 ≥ 42 px。右上是洞册按钮，左上是出洞按钮。
- **独立页**：`/rongdong.html`，只用来调画面和出片，不进主城。
- **无头验收**：主城带 `?verify` 进洞后，`window.__glolRongdong.inspect()` 会返回状态和调试接口（见下）。

## 设计与接口

- **进出**：`door.ts` 的 `mountRongdongDoor` 由 `boot/venues.ts` 懒加载，挂洞口门面（`gate.ts`），并在 `site.ts` 的槽位里登记门口候选。`walk/interaction.ts` 只通过 `rongdongDoorCandidate` / `enterRongdongDoor` 找门、进门。
  - 进洞时：`playModules.enter`，`body[data-rongdong-open="1"]`（主城停画停算，Esc 菜单和主城输入让路），主城声音挂起，角色上 `'shop'` 锁。
  - 出洞时界面先收、黑幕 0.45 s 合上，再反向操作；回到主城后盖一层黑 0.9 s 淡出（`.rd-out`，不挡操作）。人仍站在洞口。连按出洞只算一次。
- **PlayModule**：`rongdong-cave`。`runsWhileCityPaused`，资源归模块、自建渲染器。`dispose` 依次释放几何、材质、贴图和渲染目标，再 `renderer.dispose()` + `forceContextLoss()`。
- **洞形**：`cave/field.ts` 给出确定性 SDF（`cave/noise.ts` 的值噪声，不用 `Math.random()`）。`cave/mesh.ts` 用 Surface Nets 网格化，网格步长 0.6 m，约 2.3 万顶点、4.6 万三角形。
  - 地面高度 `floorY` 和光路检测读的是同一个场，看到的墙就是挡光的墙。
- **光路**：`play/light-path.ts` 的 `traceBeam(steps, field)` 在水平面上追踪光束：
  - 镜石反射，穿过彩幔时换色，最多 12 次反射、70 m。
  - 碰到洞壁、石柱或光源就停。
  - 照到灯芯时返回 `hit: {target, color}`。只有颜色和灯芯相同，并且持续照住一段时间，才算点亮（`play/puzzle.ts`）。
- **存档**：只用 localStorage `glol.rongdong.v1`，格式是 `{v: 1, lit: string[], found: string[], steps: number[], done: boolean}`。
  - 读档时剔除未知的 id，越界的档位回到开局。
  - 不动 `glol.save.v1`，不进云存档，不接钱包。
- **渲染**：全自建着色器（`render/glsl.ts` 的洞穴光照，最多 16 盏点光（低功耗 8 盏），半径取负数表示不画光晕）。另有半透明彩幔、湖面倒影、体积光柱、浮尘，以及后期泛光和色调（`render/post.ts`）。
  - 自建场景不开 `scene.fog`。自定义 uniform 都加 `rd` 前缀，避开 `look/atmosphere.ts` 的全局 fog chunk 替换。
- **inspect 接口**（`?verify` 或独立页）：`scene`、`player`、`steps`、`lit`、`found`、`done`、`hit`、`ready`、`setSteps(steps)`、`teleport(x, z, yaw?, camYaw?, pitch?)`、`shot(name | CamShot | null, dur?)`、`stats()`。
  - 机位名见 `cave/layout.ts` 的 `SHOTS`：`t-red` / `t-green` / `t-violet` / `finale` / `hall`。

## 约束

- 洞内是独立渲染器，主城在这段时间停画停算。手机（`data-input-mode="touch"` 或 ≤ 4 核）走低功耗档：点光 16 → 8 盏，渲染像素预算 2.3 → 0.95 百万，岩面不加细节噪声，泛光 6 → 4 级、关 MSAA 和颗粒。
- 主城洞口门面共 2 个 draw call（岩罩一个、洞里彩光一个），160 m 外不画。碰撞体只有两侧岩脚和洞口往里 0.3 m 起的实心块。
- 没有武器、伤害、坠落死亡。湖水深处走不进去（`play/player.ts`），不会掉水。
- 洞口不在安静区（`isPointInQuietZone(626, 508) === false`）。

## 验收

```sh
npm run test:unit              # 含 web/src/rongdong/play/light-path.test.mjs：三盏灯芯各有解、开局无解、存档清洗、洞口判定
npm run test:gameplay-map-pins # 溶洞图标与点位已登记
npm run check:raf              # 只登记独立页 rongdong/standalone.ts 一处 rAF
npm run check:random
```

通过标准：

- 单测全过。
- 无头进洞后，`inspect().ready` 在 3 s 内为 `true`。
- 依次 `setSteps([2,2,2,4])`、`setSteps([6,0,5,4])`、`setSteps([0,0,2,1])` 后，`lit` 依次变为 `['t-red']` → `+t-green` → `+t-violet`，并且 `done === true`。
