# 摆摊底座与摊种插件接口

> 状态：现行
> 负责范围：三轮车摆摊底座（选点、展开收摊、客流、顾客、做单视图、钱箱与结算）、摊种插件接口、酸嘢摊
> 代码入口：`web/src/stall/`、`web/src/stall/contract.ts`、`web/src/stall/base/`、`web/src/stall/kinds/suanye/`
> 最后核对：2026-12-11

玩家在三多路三轮车行租到商用电动三轮（[三轮车租赁](tricycle-rental.md)），骑到人多的地方停好，出摊、选一个摊种进货开张：路人被吸引过来排队点单，玩家进做单视图在台面上真做、交付、收钱。傍晚和晚上客人多。钱先进摊上的钱箱，每 3 分钟或收摊时结算进主钱包。

底座只做通用部分；每个摊种（酸嘢、螺蛳粉、烧烤……）是 `web/src/stall/kinds/<id>/` 下的一个插件，实现 `contract.ts` 的接口，不改底座、不改公共登记文件。螺蛳粉、烧烤见各自的摊种文档（`docs/stall-luosifen.md`、`docs/stall-bbq.md`）。

## 怎么用

玩家：

1. 骑租来的三轮车到想摆的地方，下车，站到后斗边 1.9 m 内按 **F**（触屏点「出摊」）。
2. 选点不合法时提示原因，见下文「选点」。
3. 弹出摊种选择单（↑↓ 选、F 确认，触屏直接点），显示进货本钱和份数；确认后扣本钱。
4. 展开 2.4 s：顶盖气撑上翻成雨棚 → 灯箱招牌立起 → 侧板放平、道具和桌凳落位 → 灯串逐颗亮。
5. 顾客从路上被吸引过来排队，头顶气泡说要什么。离摊 4.6 m 内按 **F**（触屏点「做单」）进做单视图：镜头在摊主眼睛的高度看台面和摊前的客人，城市 HUD 收起，底中是摊种的步骤条和提示，左上是离开 / 收摊 / 钱箱 / 剩余份数 / 口碑，下面一列是引导卡和订单（像油茶的桌单，台面中下部留给手上的活）。桌面端进做单视图就锁鼠标：鼠标一动就是转头（准星在屏幕中心，点击 = 点准星对着的东西，按住拖 = 拖准星下的东西），Alt 临时放开鼠标、再按 Alt 锁回；没锁时按住空白处拖动环顾。触屏拖空白处环顾。转过的视角留在那儿；换到下一步时，镜头慢慢转向这一步要用的物件（玩家 0.7 s 内还在转头就不抢）。台面上能点的东西脚下都有一圈光：这一步要点的那圈跳动、挂名牌（名字 + 键），其余淡光；准星或鼠标对上时光圈变亮放大，旁边出名字和键。屏幕按键三块：底中一排主料键、右侧一列调料键、左下拇指位一个主操作大键（空格），这一步要按的键发光；触屏下三块变大（主料 / 调料 58 px 方键，拇指键 92 px 圆键）、键帽隐藏。
   - 新手：某个摊种第一次做单时是教学单——左上引导卡一步步讲做什么、点哪里，这一单客人不会等烦走掉；做完一单就「出师」，以后不再教。
6. **Esc** / **F** / 「离开」退出做单视图（摊照开着，客人照来）；「收摊」倒放展开动画、结算钱箱。骑上车、离摊超过 60 m 也会自动收摊。离摊 6 m 以外不来新客。

开发者：

- 新摊种：建 `web/src/stall/kinds/<id>/meta.ts`（默认导出 `StallKindMeta`）和 `index.ts`（默认导出 `StallKind`），底座用 `import.meta.glob` 自动发现（`base/kinds.ts`：`meta` 同步加载，`index` 开摊时懒加载）。再在 `lib/economy.ts` 的 `REWARD_RULES` 登记 `mission_errand:stall_<id>`，在 `web/src/play/gameplay-map-pins.ts` 登记随地入口和图标（AGENTS.md 规则 12）。
- 纯逻辑（订单、打分）单独放 `sim.ts`，配 `sim.test.mjs` 并登记进 `scripts/unit.mjs`。
- `?verify` 下 `window.stall` 有调试口：`probe()`、`interact(shopId)`、`debugPlace(x, z, yaw)`（不骑车，直接把车放到某处）、`debugOpen(kind)`（跳过选点和选择单）、`debugRush()`（马上来一位客）、`debugServe(quality)`（按质量交付队首）、`debugRig()`。正式玩法没有这些入口。

## 设计与接口

### 摊种插件（`web/src/stall/contract.ts`）

| 接口 | 谁实现 | 说明 |
|---|---|---|
| `StallKindMeta` | 摊种 `meta.ts` | `id`、`name`、`blurb`（≤ 14 字）、`icon`（24×24 SVG 字符串，`currentColor`）、`accent` 主题色、`order` 排序、`stock?: {cost, portions}` 进货、`settleRef`（固定 `stall_<id>`） |
| `StallKind<Spec>` | 摊种 `index.ts` | `meta`、`menu`（价目牌）、`demand?`（客流偏好）、`benchView?`（做单机位）、`aura?`（气味招客 / 劝退）、`paintSign?`（招牌画布 512×144）、`buildProps(rig, opts)`、`order(ctx)`、`takeaway?(spec)`、`open(host)` |
| `StallRig` | 底座 | 六个挂点：`counter` 台面、`canopy` 雨棚下沿、`sign` 招牌板、`ground` 顾客侧地面、`vendor` 摊主站位、`bed` 后斗底板。局部坐标 x 沿长边、y 向上、**z 指向顾客**，单位米，尺寸见 `STALL_DIMS` |
| `StallProps` | 摊种 | `setUnfold?(t)` 跟展开进度（0–1，分段见 `STALL_UNFOLD`）、`update?(dt, night)`、`dispose()` |
| `StallHost<Spec>` | 底座 | 工作台能用的服务（`clicks(list)`：台面可点物，底座画脚下光圈、准星对上显示名字；`pads({mid, right, thumb})`：三块屏幕按键，按下 / 松开按 `code` 转给 `onKey`，可每帧调，内容没变不重画）；`panel`（底中分区 DOM）、`side`（可选，左列 DOM：引导卡下面，放订单这类竖排内容）、`orders()`、`serve(orderId, {quality, remark?, charge?})`、`focus(on)`、`focused`、`toast`（做单视图里的提示条）、`sfx`、`env()`、`touch()`、`rng`、`rig`、`scene`、`camera`、`kindId`；新手引导与镜头（可选成员，底座都实现了）：`marks(list)`（物件名牌）、`hot(id)`（高亮哪个名牌）、`guide(g)`（左上引导卡，`null` 收起）、`rookie`（这个摊种还没做完过一单）、`graduate()`（记住出师）、`calm(on)`（教学单期间不掉耐心）、`aim(at)`（镜头朝台面局部某点偏，`null` 回正） |
| `StallClick` | 摊种 | 可点物：`{id, at, hit?, r, drop?, text, key?}`；光圈半径 `r` 米，画在 `at` 世界位置往下 `drop` 米处；`hit` 是对准用的碰撞体（不填用 `at`）；`id` 和名牌 id 相同时，这一步要点的跳动 |
| `StallPad` | 摊种 | 屏幕键：`{code, text, key?, icon?, color?, hot?, dim?}`；`code` 是 `KeyboardEvent.code`，`icon` 是 24×24 SVG 字符串，`hot` 发光，`dim` 变暗（这一步按了没用） |
| `StallMark` | 摊种 | 名牌：`{id, at: Object3D, lift?, text, key?}`，底座每帧把 `at` 的世界位置投到屏幕，挂在它上方 `lift` 米 |
| `StallGuide` | 摊种 | 引导卡：`{step, of, title, text, target?, key?}`；`step` 为 0 时显示「新手」 |
| `StallWorkbench` | 摊种 | `fixedUpdate?`、`update?`、`onOrder?`、`onCancel?`、`onFocus?`、`onPointer?`（射线已按指针投好；`down` 返回 `false` 表示没点到东西，底座接管拖动环顾，不返回 = 工作台全权处理）、`onKey?(code, down)`（返回 true 表示吃掉）、`dispose()` |
| `StallBenchView` | 摊种 | 做单机位：`counter` 局部的 `eye`、`at` 和竖直视场 `fov`，按宽高比 1.6 设计，更窄的屏幕底座沿视线往后拉（最多 1.9 倍）。`look?: {yaw, pitch}` 是拖动环顾的上限（弧度，默认 0.9 / 0.35）。不填用底座默认 `eye [0, 0.92, -0.95]`、`at [0, -0.04, 0.12]`、`fov 50` |
| `StallAura` | 摊种 | `{radius, lure, repel}`：客流分 × `1 + lure − 0.5·repel`（下限 0.2） |

挂点尺寸（`STALL_DIMS`，米）：台面 1.5 × 0.78、离地 0.96（不锈钢台面板顶面，`counter` 挂点 y=0 就在这一面上，道具从 y=0 往上摆）；雨棚下沿离地 2.15、展开 2.3 × 2.0；招牌 1.5 × 0.42、板心离地 2.53；顾客地面挂点离车 1.1；后斗底板 1.5 × 1.05、离地 0.62。台面上是 0.44 m 高的玻璃展柜（顾客侧和两端有玻璃，摊主侧敞开）。

展开节奏（`STALL_UNFOLD`，进度区间）：雨棚 0–0.38、招牌 0.30–0.58、道具 0.50–0.84、灯串 0.80–1。展开 2.4 s，收摊倒放 1.6 s。

一张订单的生命周期：

1. 顾客走到摊前 → 底座调 `kind.order({rng, hour, rain, rep})` 得到 `{price, label, makeSeconds, spec}`，补上 `id`、`customerId`、`patience`、`placedAt`，推进 `host.orders()` 并回调 `workbench.onOrder`。
2. 摊种在工作台里做（可以挑单、并行做），做好调 `host.serve(orderId, {quality, remark?, charge?})`；底座算实收、小费、星级，顾客拿 `takeaway(spec)` 走人，钱进钱箱。
3. 等太久顾客叹气离开，底座回调 `onCancel`，口碑下降。

摊种的约束：

- 帧只来自底座的 `PlayModule`（`fixedUpdate` / `update`），不自己调 `requestAnimationFrame`。
- 订单内容和任何影响结果的随机只用 `host.rng` / `ctx.rng`；纯视觉抖动用 `Math.random()` 并在同一行标 `// rng:visual`。
- 指针只走 `onPointer`（底座在做单视图里铺全屏捕获层，已防穿透），不挂全局监听；按键只走 `onKey`，Esc 和 F 归底座。
- DOM 只放进 `host.panel` 和 `host.side`；按 `theme.css` 令牌做深色圆角半透明 + 白字，可点区 ≥ 42 px，触屏（`html[data-input-mode="touch"]`）隐藏键帽，单屏不滚动。提示用 `host.toast`，城市 toast 在做单视图里被收起。
- `buildProps` 留了 `opts.remote`（只建展示、不依赖工作台），联机看别人的摊和车行教学 CG 的演示车用；`opts.lite` 时减面数和粒子。
- 新手引导记号放本机 `localStorage` 的 `glol.stall.tutor.v1`（`base/tutor.ts`，已完成的引导 id 列表：`kind:<摊种 id>`、`rental-cg`），不进存档；清掉就重新教。
- 共享的车辆材质（`vehicleMaterial()`）不能 dispose；`dispose` 只释放自己建的几何、材质、贴图。挂点由底座回收。
- 摊种之间不互相 import；共用的东西提到 `web/src/stall/` 底座或 `geo.ts`。

### 客流（`base/flow.ts`）

```
客流分 = pedBoost × pedFactor × hourly(hour) × 傍晚加成 × 雨天 × 热点区偏好 × base × 口碑 × aura
平均来客间隔 = clamp(32 s / 客流分, 6 s, 150 s)，再按指数分布摇（0.35–2.5 倍）
```

- `pedBoost`：`traffic/city-flow-profile.ts` 的 `sampleSpatialHeat(x,z).pedBoost`（0.55–2.6）。
- `pedFactor`：同文件 `sampleCityTide(hour, weather, kind)`，已含天气。
- `hourly`：摊种 `demand.hourly`（24 个整点、线性插值），不填用默认夜市曲线 `NIGHT_MARKET`。
- 傍晚加成：17–22 点 ×1.35（`EVENING`）。
- 雨天：`demand.rain`；热点区偏好：`demand.zones[最近热点区 id]`（id 见 `GUILIN_FLOW_ZONES`）；`demand.base`。
- 口碑：`0.6 + 0.8·rep`，`rep` 0–1，开张 0.5；每单 `(星级 − 3) × 0.012`，等不及走掉 −0.03。左上显示为 1–5 分。
- 第一位客 3.5 s 后到；摊前最多 4 人（`MAX_ORDERS`）。
- 耐心 = `(makeSeconds × 2.2 + 12) × demand.patience` 秒；队首按全速计时，后面的人按半速。
- 交付：实收 = `charge ?? price`；`quality ≥ 0.9` 给小费 `max(1, round(price × 0.15))`；星级 `round(1 + 4·quality)`，等过耐心 80% 再 −1。

### 钱（`base/money.ts`）

- 顾客付的钱先进钱箱（存档 `stall.pending`），开着摊每 3 分钟（`BOX_EVERY_MS`）或收摊时调 `creditReward({source: 'mission_errand', refId: 'stall_<id>'})` 结算进主钱包。两次结算至少隔 30 s，单笔 ≤ ¥800，当天（北京时间）≤ ¥6000；没结完的留在钱箱，30 s 后再试。
- 进货本钱开摊时扣，记 `service`、refId `stall_stock:<id>`；份数卖完提示收摊。
- `REWARD_RULES`：`mission_errand:stall_suanye` / `stall_luosifen` / `stall_bbq` 各单笔 ¥800、每天 ¥6000、间隔 30 s。

### 选点（`base/spot.ts`）

车停好后检查后斗和顾客侧，不合法时提示：

| 条件 | 提示 |
|---|---|
| 学校安静区（`isPointInQuietZone`） | 学校附近不能摆摊 |
| 十字街禁行人核心（`isInShizijieNoPedZone`） | 十字街核心区不让摆摊，往外挪挪 |
| 车行门口 | 别堵在车行门口，骑去人多的地方摆 |
| 水面（水位高于地面 −0.3 m） | 这里挨着水，换个地方 |
| 桥 / 高架桥面 | 桥上不能摆摊 |
| 车停在机动车道上 | 停在机动车道上了，靠边停到人行道或路边 |
| 顾客侧是机动车道 | 顾客那边是车道，掉个头让摊位朝人行道 |

### 存档

`stall` 块（`lib/save-schema.ts` 登记，可选字段，`web/src/stall/save-block.ts` 读写与云合并）：三轮车租约 `lease`（见[三轮车租赁](tricycle-rental.md)）、各摊种口碑 `rep`（千分比）、累计单数 `served`、钱箱 `pending` / `pendingKind` / `boxAt`、结算记录 `paidAt` 和当天已结。

### 联机

别人能看到你骑的商用三轮（`vp` ≥ 12，见 [联机](multiplayer.md)）；摊位展开、顾客和订单目前只在摊主本机，不广播。

## 酸嘢摊（`web/src/stall/kinds/suanye/`）

青柠灯箱「酸嘢」（荧光青柠底、白芯红描边大字、红底价签「¥12 / 一斤」），玻璃柜里一排五只鱼缸玻璃坛，各泡一种果、水色不同（青芒黄绿、菠萝金黄、木瓜橙、黄瓜浅绿、李子紫红），坛里果块按果子切成不同形状（青芒长条、菠萝三角、木瓜方块、黄瓜圆片、李子整颗）、漂着红辣椒圈，坛身贴红纸写果名和键号；冷白灯条照台面；柜外摆整只菠萝、青芒、半边木瓜和菠萝签，车尾两筐菠萝。台面上：砧板、白色圆摇盒配绿盖、三只白瓷蓝边粉碗（辣椒粉红、酸梅粉紫、盐白，碗前小签写粉名）各插一把小钢勺、电子秤和一叠印红条的打包袋。

| 项 | 数值 |
|---|---|
| 价格 | ¥12 / 斤：三两 150 g ¥4、半斤 250 g ¥6、一斤 500 g ¥12 |
| 果 | 青芒、菠萝、木瓜、黄瓜、李子（坛序 1–5，摊主视角从左到右，坛盖上顶着一只整果当招牌），每夹一只约 170–210 g |
| 粉 | 辣椒粉、酸梅粉、盐 |
| 进货 | ¥30 / 20 份 |
| 客流 | 16–21 点最旺；雨天 ×0.75；正阳步行街 1.3、东西巷 1.25、十字街 1.15、滨江 1.1、火车站 0.9；`aura` lure 0.25；耐心 ×0.9 |

台面布局（摊主视角从左到右）：右手边圆菜墩 + 菜刀，中间摇盒，左手边秤和袋摞，最左一列三只粉碗（碗边摆样子货：干辣椒、乌梅、盐晶），竹签筒和收款码立牌在左前角。

做一单六步（`bench.ts`，键鼠和触屏都能做）。面板上排是订单票，中间是步骤条「夹果 切块 撒粉 摇匀 称重 打包」（当前一步亮青柠色、做完的打勾；触屏横屏太矮，步骤条收起），下排是这一步的提示。屏幕键：底中五个果子键（1–5，自画果子图标），右侧三个粉碗键（Q E R），左下拇指键 = 空格，文字和图标跟着步骤变（切 / 扣盖 / 甩 / 按住倒 / 打包）：

| 步骤 | 触屏 / 鼠标 | 键盘 |
|---|---|---|
| ① 夹果、切块 | 点果子键或坛子，夹一只整果到菜墩（整果飞过去）；点拇指键或菜墩切，第一刀后整果变果块，三刀切成小块自动滑进摇盒 | 1–5、空格 |
| ② 撒粉 | 点粉碗键或粉碗：小勺舀一勺翻过来抖进摇盒 | Q E R |
| ③ 扣盖摇匀 | 点拇指键或盒盖扣上，连点拇指键（或按住摇盒左右拖）甩 6 下，果块挂满粉变色，自动开盖 | 空格；连按空格（A D 交替也行） |
| ④ 上秤 | 按住拇指键或摇盒，端到秤上往袋里倒：刚按下 25 克/秒，按满 1.5 s 到 150 克/秒，离要的斤两差 80 克以内越倒越慢（不超过 24 + 1.6 × 差 克/秒）；松手后盒子在秤上停 0.7 s，这时点一下只下去几克，用来补秤。秤上数码管和订单票上都显示「已倒 / 要多少」 | 按住空格、点空格 |
| ⑤ 打包 | 点拇指键或袋子：扎口、插两根竹签、递给客人 | 空格 / Enter |

倒掉重来 Backspace，换单 Tab 或点订单票。打分（`sim.ts` 的 `scoreServe`）：果子、粉都对、甩匀、斤两在 ±5% 内 = 满分（底座给小费，秤显示变绿）；缺果 −0.35、多果 −0.2、缺粉 −0.2、多粉 −0.12、没甩匀最多 −0.25；斤两偏差 ≤ 12% 0.85、≤ 25% 0.65，再多按少称 0.35 / 多称 0.45。少称超过 5% 按实称收钱，多称照原价。

## 约束

- 帧预算：摊位静态道具合并几何（坛里的果块按形状 5 个 InstancedMesh + 辣椒圈）；酸嘢摊台面活动果块按形状 5 个 InstancedMesh（每个最多 72 块）+ 1 个粉尘点云；不加实时点光源，灯条和泡水用自发光。名牌和引导卡是 DOM，每帧只改 `transform`；可点物光圈是 1 个 InstancedMesh（最多 24 圈，加色混合、不写深度）；坛盖整果、菜墩上 5 只整果合并几何（各 1 个 Mesh，平时隐藏）。
- 顾客最多 4 个在摊前，加上离开中的。
- 内容：学校附近不能摆；收款码立牌不印任何平台标。

## 验收

```sh
node --test web/src/stall/base/flow.test.mjs web/src/stall/kinds/suanye/sim.test.mjs
npm run test:unit
npm run test:save
npm run check:random
npm run check:raf
npm run docs:check
npm run verify:ride
```

无头流程（`?verify`）：租车 → `debugPlace` 放车 → 出摊选摊种 → 展开 → `debugRush` 来客 → 做单视图按键做一单（新 profile 是教学单，看引导卡、名牌、步骤条）→ 交付 → 收摊，截图看展开、做单视图和交付。
