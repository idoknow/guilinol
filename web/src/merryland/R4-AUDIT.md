# 笑满天 R4 片区缺口审计（2026-12-03）

> 范围：`park/lands/` 下 gate、china、west、dream、pirate、pacific、europe、mantuoluo 八区。
> 对照：`ARCHITECTURE.md` §F R3 / R4 验收清单 + §D10 体验层。
> 基线：`5b369ff2`（含 R5 集印 / 合影纯逻辑 `aa100c1a` 与 R1b-7 附加 pass 让预算 `5b369ff2`）。
> 方法：只做静态阅读 + 纯数据 node 运算，**没有**跑 headless Chromium、没有截图、没有预算测量（统一排在预算会话之后）。
> 文中路径均相对 `web/src/merryland/`。

## 0. 结论先行

1. **招牌、BGM、声源、排队迷宫、集印数据：八区全部达标。** 招牌全部是 C3 原文，36 个 `ref` 在本地 `.research-idok644/refs/` 下全部存在；八区都有独立 BGM 文件和 6–9 个点声源；所有非商店、非正门项目都排上了迷宫（`queue-maze.test.mjs` 6/6 通过）。
2. **最大的硬缺口是路边带。** 路边带求解器只覆盖 gate 和 china（`park/dress/solve.ts:41` `DRESS_LANDS = ['gate', 'china']`），R4 六区求解件数为 0。按「求解件 + 片区道具离主路 ≤ 8 m」计，west 3.1、dream 2.6、pirate 8.6、pacific 8.7 件 / 100 m，都低于 12。
3. **节拍「≤ 30 m」在 R4 区是靠补齐凑出来的。** `lands/beats.ts:41` 的 `fillRoadBeats` 会沿主路自动补「沿路节拍」，注记写的是路边带主题（如「拴马栏 · 木桶 · 油灯柱」）。但 R4 六区没有路边带，west / dream / pirate / pacific 的 16 条补齐节拍离最近的实物都有 18–52 m，是**空节拍**。只算手写命名节拍，这四区最远点分别是 62.6 / 38.3 / 57.3 / 53.5 m。而且节拍、路边带两条单测只覆盖 gate + china（`park/lands/lands-r3.test.mjs:27`、`:45`），R4 区没有守护。
4. **夜景数据没接线。** `LandSpec.lights`（`park/core/types.ts:487`）全园**没有任何消费者**，八区共 119 条夜灯声明是空数据。实际夜景只靠各区 build 里的 `glow()` / `b.glows`。R4 六区夜景能否达标需要夜间截图，判 `?`。
5. **集印 / 合影只有纯逻辑。** `aa100c1a` 加了 `park/play/stamps.ts`、`park/play/photo.ts`（含单测），但还没接到 `core/park.ts` 主循环和 HUD（提交说明里写明「待接线：park.ts 被占」）。
6. **「内容三角形占比 ≥ 55%」代码里没有度量。** 现成的按网格名分账在 `park/core/park.ts:935` 的 `frameStats()`，缺的是「内容 / 基建」分类。建议加在哪里见 §3。
7. **R4 六区地标仍走 `legacy.ts` 画法**，`kits/` 下只有 `chinese.ts` 一个立面语法包。这是 R4 工作量最大的一块（Opus 立面 / 地标 / 色板），但不是机检能判的项。

## 1. 逐区 × 检查项

图例：✅ 达标 / ❌ 不达标 / ? 需要截图或测量才能判（本轮不做）。证据行号指向判定依据。

| 片区 | 招牌原文 + 出处 | ≥ 2 新机位 | 主路节拍 ≤ 30 m | 路边带 ≥ 12 / 100 m | 人群 | BGM + ≥ 3 点声源 | 夜景 | 排队迷宫 | 集印 / 合影点（数据） | 预算 |
|---|---|---|---|---|---|---|---|---|---|---|
| gate 正门 | ✅ 5 条（C3 三块 + 售票处 / P）`park/lands/gate/spec.ts:174` | ✅ 6 + 样板 10–14 `contract.ts:879`、`:906` | ✅ 23.7 m，11 条补齐节拍旁均有实物 `park/lands/gate/spec.ts:326` | ✅ 18.7（求解 95 件 / 507 m）`park/dress/solve.ts:41` | ✅ linger 14、吉祥物线 7 点 `park/lands/gate/spec.ts:328` | ✅ march + 6 声源（闸机「嘀」按队长触发 `park/core/park.ts:393`）`park/lands/gate/spec.ts:296` | ✅ R3 已验收（`lights` 8 条同样未接线）`park/lands/gate/spec.ts:305` | ✅ 不适用：售票栏 `park/lands/gate/spec.ts:46`，`hasMaze` 排除 gate `park/dress/queue-maze.ts:183` | ✅ 印 2（含吉祥物）+ 合影 B2 `park/lands/gate/spec.ts:318` | ? |
| china 中国城 | ✅ 7 条（C3 五块 + 雅趣精舍 / 民俗广场）`park/lands/china/spec.ts:485` | ✅ 7 / 8 / 9（+16）`contract.ts:879` | ✅ 23.6 m `park/lands/china/spec.ts:626`（3 条补齐节拍 14–20 m 内无实物，次要） | ✅ 21.8（45 件 / 207 m） | ✅ linger 8、吉祥物线 5 点 `park/lands/china/spec.ts:628` | ✅ pentatonic / 夜 guqin + 8 声源，尖叫与设施同周期 `park/lands/china/spec.ts:588` | ✅ R3 已验收 | ✅ 4 / 4 `park/dress/queue-maze.test.mjs:43` | ✅ 印 3 + 合影 B7 `park/lands/china/spec.ts:616` | ? |
| west 西部 | ✅ 5 / 5 `park/lands/west/spec.ts:272` | ✅ 17、18 `contract.ts:940`（18 号站位落在 dream 区界内，瞄轰天雷） | ❌ 测得 22.6 m，但 4 条补齐节拍离实物 19.6–52.4 m；命名节拍最远 62.6 m `park/lands/west/spec.ts:394` | ❌ 3.1（求解 0，道具 11 件 / 350 m） | ✅ linger 5、吉祥物线 5 点 `park/lands/west/spec.ts:396` | ✅ banjo + 7 声源，轰天雷尖叫在 `park/life/ride-phase.ts:396` `park/lands/west/spec.ts:366` | ? glow 16 处；`lights` 13 条未接线 `park/lands/west/spec.ts:376` | ✅ 3 / 3 | ✅ 印 3 + 合影 2 `park/lands/west/spec.ts:384` | ? |
| dream 梦幻 | ✅ 7 / 7 `park/lands/dream/spec.ts:175` | ✅ 19、20（+3）`contract.ts:940` | ❌ 测得 23.8 m，3 条补齐节拍离实物 18.1–38.0 m；命名节拍最远 38.3 m `park/lands/dream/spec.ts:282` | ❌ 2.6（求解 0，道具 6 件 / 233 m） | ✅ linger 5、吉祥物线 5 点 `park/lands/dream/spec.ts:284` | ✅ music-box + 9 声源，惊声尖叫同周期 `park/lands/dream/spec.ts:253` | ? glow 16 处；`lights` 12 条未接线 `park/lands/dream/spec.ts:265` | ✅ 4 / 4 | ✅ 印 3（城堡为吉祥物位）+ 合影 1 `park/lands/dream/spec.ts:272` | ? |
| pirate 海盗村 | ✅ 3 / 3 `park/lands/pirate/spec.ts:213` | ✅ 21、22 `contract.ts:940` | ❌ 测得 13.4 m，2 条补齐节拍离实物 21.8 / 32.9 m；命名节拍最远 57.3 m `park/lands/pirate/spec.ts:300` | ❌ 8.6（求解 0，道具 10 件 / 116 m） | ✅ linger 5、吉祥物线 5 点 `park/lands/pirate/spec.ts:302` | ✅ shanty + 7 声源 + 海盗船尖叫 `park/lands/pirate/spec.ts:277` | ? glow 8 处；`lights` 8 条未接线 `park/lands/pirate/spec.ts:287` | ✅ 2 / 2 | ✅ 印 2 + 合影 2 `park/lands/pirate/spec.ts:292` | ? |
| pacific 南太平洋 | ✅ 4 / 4 `park/lands/pacific/spec.ts:203` | ✅ 23、24 `contract.ts:978` | ❌ 测得 24.0 m，7 条补齐节拍全部离实物 18.9–38.8 m；命名节拍最远 53.5 m `park/lands/pacific/spec.ts:313` | ❌ 8.7（求解 0，道具 20 件 / 229 m） | ✅ linger 4、吉祥物线 5 点 `park/lands/pacific/spec.ts:315` | ✅ island + 7 声源 + 蹦极 / 过山车尖叫 `park/lands/pacific/spec.ts:287` | ? glow 10 处；`lights` 16 条未接线 `park/lands/pacific/spec.ts:297` | ✅ 4 / 4 | ✅ 印 3 + 合影 3 `park/lands/pacific/spec.ts:304` | ? |
| europe 欧洲 | ✅ 4 / 4 `park/lands/europe/spec.ts:249` | ✅ 25、26（+4）`contract.ts:978` | ✅ 14.7 m，7 条全是命名节拍 `park/lands/europe/spec.ts:345`（注：本区主路只有 36 m，口径覆盖面小） | ✅ 42.5（道具 15 件 / 36 m；同上，主路过短） | ✅ linger 4、吉祥物线 6 点 `park/lands/europe/spec.ts:347` | ✅ waltz + 6 声源 `park/lands/europe/spec.ts:318` | ? glow 17 处；`lights` 23 条未接线 `park/lands/europe/spec.ts:327` | ✅ 2 / 2（威尼斯商店为 stall 不排） | ✅ 印 3 + 合影 2 `park/lands/europe/spec.ts:336` | ? |
| mantuoluo 曼佗罗 | ✅ 4 / 4 `park/lands/mantuoluo/spec.ts:240`（`mantuoluo.yuelao` 的 ref 文件名是 `mld_europe_1_02.jpg`，请 Opus 核对是否同一建筑） | ✅ 27、28 `contract.ts:978` | ✅ 19.4 m，命名节拍最远 24.7 m `park/lands/mantuoluo/spec.ts:335` | ✅ 17.3（道具 22 件 / 127 m） | ✅ linger 6、吉祥物线 8 点 `park/lands/mantuoluo/spec.ts:337` | ✅ guqin + 7 声源 `park/lands/mantuoluo/spec.ts:309` | ? glow 11 处 + 侗桥亭红灯 `park/bridges.ts:257`；`lights` 20 条未接线 `park/lands/mantuoluo/spec.ts:319` | ✅ 3 / 3 | ✅ 印 3 + 合影 4 `park/lands/mantuoluo/spec.ts:326` | ? |

### 1.1 口径说明

- **节拍**：与 `lands-r3.test.mjs:27` 同口径（`mainRoadSamples` 每 5 m 采样，取本区 `zoneAt` 落点）。「补齐节拍有无实物」= 补齐节拍到最近的路边带求解件、片区 `*_LAYOUT.props`、`PROMENADE_LAYOUT.props` 的距离，> 12 m 视为空节拍。四区判 ❌ 的理由是空节拍，不是测量值超线。
- **路边带**：R3 口径只数求解件（`solveDressing` 落在本区主路边上的件）。R4 六区求解件为 0，所以把片区道具也算进来：道具中心离本区主路折线 ≤ 8 m 计 1 件。8 m 比求解件的实际偏距宽松，结果偏乐观。
- **人群**：只核数据层（`crowd.linger`、`crowd.draw`、吉祥物巡游线、设施排队），这些都由 `park/life/crowd.ts:159–168` 读取。画面人数（R3 要求机位 1 白天 ≥ 40）要截图测，本轮未做。`crowd.perHa` 目前没有消费者（次要）。
- **机位**：按 `MLD_SHOTS_PROBE_28` 的命名归区；`zoneAt` 落点仅 18 号不在本区（落在 dream），机位名与瞄点都是西部，按西部计。
- **夜景**：gate / china 按 R3 验收结论判 ✅；R4 六区只能看到有 `glow()`，是否达到 C3「夜」行要夜间截图。
- **集印 / 合影**：本列只判数据（`stamps` 落点可走、`landmark` 指向本区地标 id、`photo` 节拍存在，八区都通过）。运行时缺口见 §2 第 4 条。
- **预算**：本轮按要求不测，八区全部 `?`。

### 1.2 本轮跑过的单测（一次一个文件）

| 文件 | 结果 |
|---|---|
| `park/lands/lands-r3.test.mjs` | 6 / 6 通过 |
| `park/lands/lands-r1b6a.test.mjs` | 7 / 7 通过 |
| `park/lands/lands-r1b6b.test.mjs` | 7 / 7 通过 |
| `park/lands/lands-r1b6c.test.mjs` | 7 / 7 通过 |
| `park/lands/lands-r1b6d.test.mjs` | 4 / 4 通过 |
| `park/dress/queue-maze.test.mjs` | 6 / 6 通过 |

表中其余数字来自 scratchpad 里的纯数据脚本（直接调用 `mainRoadSamples`、`solveDressing`、`hasMaze`、`zoneAt`、`walkable`，不进库）。

## 2. 缺口清单（按工作量从大到小）

文件占用情况（写本文时）：
- 倒影阴影预算会话已在 `5b369ff2` 提交，`park/core/park.ts`、`types.ts`、`park/build.ts`、`park/water.ts`、`park/core/pass-yield.ts` 目前没有未提交改动。若该会话还要续改，派单前先跟它确认。
- R5 集印会话（mld-r5-stamps）：`park/play/*`；它下一步要接 `park/core/park.ts`。
- `park/core/park.ts` 与 `types.ts` 是第 3、4、6 条的共同落点，**同一时间只能有一个会话改**。

| # | 缺口 | 影响片区 | 会改的文件 | 并行性 |
|---|---|---|---|---|
| 1 | **R4 立面 / 地标重写**：六区地标仍由 `legacy.ts` 画（如 `park/lands/west/build.ts:15`），没有对应的 `kits/<family>.ts`（只有 `kits/chinese.ts`）。架构 §E 要求「R3/R4 各区重写后删 legacy」。属于 Opus 审美制作，机检判不了，但工作量最大。 | west、dream、pirate、pacific、europe、mantuoluo | 每区 `park/lands/<区>/**` + 新建 `park/kits/{western,fairy,pirate,polynesian,european,garden}.ts` | **按区并行**。冲突点：`park/kits/ride-parts-west-dream.ts`、`ride-parts-pirate-pacific.ts`、`ride-parts-europe-mantuoluo.ts` 各被两区共用；`park/style/palette.ts`（`MLD_LAND_PALETTE` 八区一张表）；`park/atlas.ts`（招牌画法）。这三类文件要么禁改，要么指定一个 owner 串行改。 |
| 2 | **路边带扩到 R4 六区**：`DRESS_LANDS` 只有 gate / china（`park/dress/solve.ts:41`）；`VARIANT` 只有 gate / china 两套（`park/dress/solve.ts:126`）；`park/dress/build.ts:34–50` 和 `park/kits/props.ts` 只认 palace / candy / stone 等几种变体。需要加西部油灯 / 木桶、梦幻糖果柱灯、海盗火把 / 缆桩、南太 tiki 火把、欧洲煤气灯、曼佗罗石灯笼等变体。做完后 §1 的空节拍会自动变实（补齐节拍注记本来就是路边带主题）。 | west、dream、pirate、pacific（europe、mantuoluo 同时顺带） | `park/dress/solve.ts`、`park/dress/build.ts`、`park/kits/props.ts`，新单测见第 7 条 | **单一任务**，与第 1 条不重叠（不碰 `lands/`）。注意：近圈三角形会涨，交付前要排进测量批。 |
| 3 | **夜灯接线**：`LandSpec.lights`（`park/core/types.ts:487`）没有消费者，八区 119 条声明不生效。按架构 §D3，夜灯应由 style 层统一消费，片区不写运行时逻辑。 | 全部八区 | 新建 `park/style/night.ts`（把 `NightLightSpec` 画成 glow / neon / chase）+ `park/core/park.ts` 一处调用 | 新文件可现在写；`core/park.ts` 那一行与第 4、6 条**串行**接。glow 点会加 DC，接完要测。 |
| 4 | **集印 / 合影接线**：纯逻辑已在 `park/play/stamps.ts`、`park/play/photo.ts`（`aa100c1a`），缺主循环、F 键交互、HUD 计数与 toast、拍照模式相机。 | 全部八区 | `park/core/park.ts`、`ui.ts`（HUD 可选字段）、`types.ts`（如需扩 `HudView`） | 由 mld-r5-stamps 会话续做；与第 3、6 条的 `core/park.ts` 改动串行，建议排第一个。 |
| 5 | **命名节拍加密**：只靠补齐节拍不够，西部木屋街以南 / 峡谷段、梦幻东段、海盗村南北口、南太过山车外圈都缺「可看 / 可玩 / 可拍 / 可买」的手写节拍。 | west、dream、pirate、pacific | 各区 `park/lands/<区>/spec.ts` 的 `NAMED_BEATS`（若要配实物，再加该区 `*_LAYOUT.props` 与 `build.ts`） | 按区并行；和第 1 条是同一批文件，**同一区的第 1、5 条应派给同一个会话**。 |
| 6 | **内容三角形占比度量**：代码里没有，做法见 §3。 | 全园 | 新建 `park/core/content-share.ts` + 单测；`park/core/park.ts` 的 `frameStats()`；`types.ts` 的 `MldFrameDiag` | 纯函数与单测现在就能写；两处挂钩与第 3、4 条串行。 |
| 7 | **R4 单测缺位**：节拍、路边带两条只测 gate + china（`park/lands/lands-r3.test.mjs:27`、`:45`）；R1b-6a/6b 只测「≥ 12 件道具」总数，不测每 100 m。建议新增 R4 口径：每区主路节拍 ≤ 30 m、补齐节拍 12 m 内必须有实物、每 100 m 路边带 ≥ 12；europe 主路只有 36 m，应把 secondary 也算进去。 | R4 六区 | 新建 `park/lands/lands-r4.test.mjs` | 跟第 2 条同一会话写（断言依赖求解器结果）。 |
| 8 | **招牌单一来源**：`spec.signs` 只被单测校验（`park/atlas/pack.ts:95` 的 `packAtlas` 没有运行时引用），真正上图集的是 `park/atlas.ts:731–778` 里硬编码的文字。抽查到的文字与 `spec.signs` 一致（未逐条比对），但两处迟早会漂移。 | 全部八区 | 先加只读一致性单测（新文件，比对 `atlas.ts` 文字与 `spec.signs`）；彻底改造要动 `park/atlas.ts` | 单测可并行；改 `atlas.ts` 只能串行，建议排在第 1 条之后。 |
| 9 | **次要项**：`crowd.perHa` 无消费者；`LandSpec.dressing / flora / vistas / paving` 只是声明（铺装实际走 `*_PAVE` → `park/style/ground.ts:147`）；china 有 3 条补齐节拍 14–20 m 内无实物；18 号机位站在 dream 区；`mantuoluo.yuelao` 出处文件名待核。 | — | 视处理方式 | 不阻塞 R4，可在第 1 / 2 条里顺手处理。 |
| 10 | **测量批**：预算（桌面 / 移动）、28 个机位截图、夜景截图、机位可见人数、内容占比读数、Opus 终审。 | 全部八区 | 不改代码 | 本机只有 4 核、约 1.2 G 可用内存，**单会话串行**，排在第 2、3 条之后。 |

### 2.1 建议的并行分组

**现在就能开（互不重叠）：**

| 组 | 内容 | 文件 |
|---|---|---|
| A | 路边带扩 R4 六区 + R4 单测（第 2、7 条） | `park/dress/solve.ts`、`park/dress/build.ts`、`park/kits/props.ts`、新建 `park/lands/lands-r4.test.mjs` |
| B-west+dream | 两区立面 + 命名节拍（第 1、5 条） | `park/lands/west/**`、`park/lands/dream/**`、新建 `park/kits/western.ts`、`park/kits/fairy.ts`，独占 `park/kits/ride-parts-west-dream.ts` |
| B-pirate+pacific | 同上 | `park/lands/pirate/**`、`park/lands/pacific/**`、新建 `park/kits/pirate.ts`、`park/kits/polynesian.ts`，独占 `park/kits/ride-parts-pirate-pacific.ts` |
| B-europe+mantuoluo | 同上 | `park/lands/europe/**`、`park/lands/mantuoluo/**`、新建 `park/kits/european.ts`、`park/kits/garden.ts`，独占 `park/kits/ride-parts-europe-mantuoluo.ts` |
| C | 内容占比纯函数 + 单测；夜灯 `style/night.ts` 纯部分（第 3、6 条的新文件部分） | 新建 `park/core/content-share.ts`、`park/core/content-share.test.mjs`、`park/style/night.ts` |

B 组按「共用 ride-parts 的两区放一组」划分，三组之间不撞文件。`park/style/palette.ts` 与 `park/atlas.ts` 不分给任何 B 组：色板和招牌画法的改动先记在各自片区目录的待办里，最后由一个会话统一改。本机资源有限，建议同时开的写码会话不超过 3 个（只跑 node 单测）。

**落在 `park/core/park.ts` / `types.ts` 的改动（串行，一次一个会话）：**

1. mld-r5-stamps 接线集印 / 合影（第 4 条）。
2. 夜灯接线 + 内容占比挂钩（第 3、6 条的 `core/park.ts` / `types.ts` 部分）。
3. 测量批（第 10 条）。

## 3. 内容三角形占比：该加在哪里（本轮未实现）

现状：没有任何代码计算这个指标（全仓搜不到 content share / 内容占比相关实现）。可复用的基础已经有了：`park/core/park.ts:220` 的 `liveTriangles(root, into, frustum)` 会按网格名（`obj.name || parent.name`）累加三角形；`park/core/park.ts:935` 的 `frameStats()` 已经用它对视锥内场景生成 `Map<网格名, △>`，目前只取前 10 名放进 `top`。

建议做法：

1. **新建 `park/core/content-share.ts`（纯函数，零 THREE）**
   - `classifyTriKey(name: string): 'infra' | 'content'`：按架构 §A2 的基建口径把下列网格归为基建，其余全部算内容：`mld-terrain`、`mld-shore-walls`、`mld-far-ground`、`mld-skyline`、`mld-far`（远圈总表）、`mld-water`、`mld-pave`、`mld-bridges:*`、`mld-bridges-mirror`。片区簇（流式器命名 `${簇 key}:near|mid`，见 `park/core/streamer.ts:600`）、`mld-solid-*`、人群、festive、树、路边带都算内容。
   - `contentShare(byName: ReadonlyMap<string, number>, pass: { mirrorTris: number; shadowTris: number }): { contentTris: number; infraTris: number; share: number; shareMain: number }`。
   - 配一个单测 `park/core/content-share.test.mjs`，锁死分类表，防止以后新增网格名时悄悄漂进错误的一类。
2. **挂钩 `park/core/park.ts` 的 `frameStats()`**：在 `liveTriangles(scene, m, atmosFrustum)`（`park/core/park.ts:940`）之后调用 `contentShare(m, diag)`，结果作为 `content` 字段一并返回。
3. **扩 `types.ts:112` 的 `MldFrameDiag`**：加可选字段 `content?: { contentTris: number; infraTris: number; share: number; shareMain: number }`，符合架构 §D11「只做可选字段扩展」。之后测量批直接读 `getMetrics().frame.content.share`，逐机位记录。

口径需要总控或老板拍板：
- `share`（建议作为验收值）= 主 pass 内容△ ÷（主 pass 全部△ + 倒影△ + 阴影△）。理由：§A2 诊断的 270k 报告帧包含整场景倒影，§0 第 3 条的目标也是「把预算从基建（含倒影、阴影）还给内容」。
- `shareMain` = 主 pass 内容△ ÷ 主 pass 全部△，作为辅助读数。
- 树算内容还是基建，§A2 没有明说；上面按「内容」处理，如老板另有口径，只改分类表一处。

第 1 步是新文件，现在就能做；第 2、3 步落在 `park/core/park.ts` 与 `types.ts`，要和集印接线、夜灯接线排队串行。
