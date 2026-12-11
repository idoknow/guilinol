# 地基修复方案：地形 / 道路 / 水系 / 桥梁 / 建筑衔接

> 状态：草案
> 负责范围：全城"模型接不上"问题（建筑陷地、建筑压路、路面高出地形、小路悬空、水岸高差与难看截面、桥头不接、掉进地里、地面缺块）的调查结论、根因和分阶段修复计划，供执行者逐项实施与验收
> 代码入口：`pipeline/road_terrain_grade.py`、`pipeline/regrade.py`、`pipeline/street_seams.py`、`pipeline/water_banks.py`、`pipeline/water_quays.py`、`pipeline/edge_structures.py`、`pipeline/deck_end_refit.py`、`pipeline/block_lifts.py`、`pipeline/features.py`、`pipeline/road_grading.py`、`pipeline/fixes.py`、`pipeline/audit_buildings.py`、`pipeline/building_seat.py`、`pipeline/building_clearance.py`、`pipeline/storefront_reground.py`、`scripts/city-upgrade/seat-tables.ts`、`web/src/city-upgrade/seat.ts`、`web/src/roof-cap.ts`、`web/src/world.ts`、`web/src/street-worker.ts`、`web/src/buildings.ts`、`web/src/look/water.ts`、`web/src/look/bridge.ts`、`web/src/walk/collider-geometry.ts`、`scripts/audit-connectivity.mjs`、`scripts/audit-connectivity/banks.mjs`
> 最后核对：2026-12-09

本文是一份**可直接交给执行者（人或 agent）逐阶段实施的方案**。先读第 1 节结论和第 3 节根因，再按第 5 节的阶段与第 6 节的 PR 拆分动手；每个阶段都写了改哪些文件、算法、参数和验收数字。热点坐标见 hotspots.md。

---

## 1. 结论（一页看完）

1. **"建筑都陷进地下"主要是 main 上的修补自己造成的。** `z-road-terrain-grade`（IDOK-1170）把路边地面抬到路面高度，最多 9 m，文档字符串明确写着 *buildings stay*（`pipeline/road_terrain_grade.py:33`），`z-water-banks` 同样不动建筑。加上客户端干地块用 **8 m 网格**画地面（`web/src/world.ts:504`），"碰到路面 1.5 m 内的三角形顶点全部抬高"实际把地面抬成了 **离路 8–30 m 的平台**（实测：被抬 ≥ 0.3 m 的格点约 60% 离最近路面超过 3 m，抬高量不随距离衰减，均值 1.7–2.3 m）。临街建筑的墙脚就被埋了：开发包上 main 的修补让 241 栋楼新变成"墙脚被埋"，一栋也没有被救出来；墙脚一半以上埋在地里的楼从 441 栋增加到 751 栋。
2. **建筑本身的落地规则太粗。** 底面只在代表点采一次 DEM（`pipeline/features.py:222-234`），墙往下多画 3 m（`features.py:345`），不看门前路面。客户端只处理"下坡一侧悬空"（`hangingFoundations`，`web/src/buildings.ts:22`），从不处理"上坡一侧/临街一侧被埋"。
3. **"建筑站在马路上"**：建筑轮廓只在全量烘焙时按当时的车行道/人行道掩膜裁一次（`features.py:181-208`），之后 20 多个街道修补又新增了路面（支路口、补洞、转角、路口坡道……），冻结核心区还来自旧归档，**没有任何步骤再检查建筑与最终路面的冲突**。
4. **路面、小路、桥、水各有一套独立的高程来源**，靠约 40 个按文件名排序的叠加修补互相"找补"：
   - 道路：全城一张 8 m 节点的**单值 B 样条**（`pipeline/road_grading.py:28`），客户端取 `max(样条, 地面)`（`web/src/street-worker.ts:104`）。单值曲面表达不了立交/上下层，主路路堤会把旁边的小路一起抬起来（"小路是个悬空平面"），样条低于地面处地面又会穿出路面。
   - 桥：沿 OSM 桥线两端取岸上高度、线性插值，再由 `bridge-landings`、`worker-7-bridge-decks`、`zz-deck-end-refit` 等逐层修桥头。
   - 水：每个连通水面取 DEM 中位数，水下格点"至少比水面低 2 m"（4 m 网格），岸线是 4 m 台阶，岸边第一格就是 2 m 陡坎。
5. **现有审计把问题"数字"压下去了，但没把观感修好。** main 的修补把审计条数从 3,703 压到 1,152，主要手段是"把地面抬成平台"和"立竖墙收口"。审计把路缘竖面算作"已收口"（`closed-by-face`）不计入，而且**根本不检查建筑**。所以数字下降的同时，玩家看到的是更多埋进地里的楼、更多 1–3 m 的竖墙。
6. **修复方向**：不再叠"找补"层，而是给世界定一条**唯一的高程优先级**（结构 > 街面 > 水位 > 建筑底面 > 地面 > 树草道具），修改已有步骤（发布时从锚点重放，可以直接改规则，见 世界包），让地面最后服从、用**坡**而不是**平台/竖墙**去接；建筑按门前街面重新落座；建筑与最终路面做冲突裁剪；水岸按类型生成有设计的截面；同时把审计扩成能卡住这些问题的门禁。
7. **进度（2026-12-10）**：
   - P0 的建筑审计已完成。
   - 建筑三步已实现：P1 落座（`building_seat.py`）、P1b 让出路面（`building_clearance.py`）、P1c 店面重落地（`storefront_reground.py`）。
   - 开发包：被埋 3,568 → 119、街面高于底面 829 → 3、压车行道 145 → 8；店面问题 2,297 → 268（店铺地坪不符 1,665 → 0）。
   - 客户端旧归档块的部件错位已修（`web/src/roof-cap.ts`）。
   - P2-3 的阈值部分已做：0.6 m 以上的路缘落差立挡土墙，B 573 → 43、C 52 → 38。
   - P2-1/P2-2/P2-5/P2-6、P3-3 城市堤岸、P4 桥头二次落地已实现（见第 5 节各阶段）。
   - 开发包从头重放全部修补（含 `zz-edge-structures` 重算，即世界步骤 0005）后的衔接审计，对比 P2-3 后：
     | 类 | P2-3 后 | 现在 | 剩余主要归因 |
     |---|---:|---:|---|
     | A 块缝 | 69 | 14 | 地面裂缝 11（多在开发包最外圈）、路面台阶 3 |
     | B 路面高于地形 | 43 | 49 | `terrain-step` 35、`roadctrl-over-terrain` 14 |
     | C 小路悬空/穿地 | 38 | 23 | `street-below-terrain` 12 |
     | D 水岸 | 835 | 112 | 无路天然陡岸、墙未盖满、紧贴桥面、坡上湖岸，见 P3；口径见第 1 节第 7 项与 P3 |
     | E 桥头 | 22 | 17 | 冻结区未落地 17 |
     | F 掉进地里 | 7 | 5 | 各 1–2 处 |
     | T 抬地平台 | 3,673 | 1,105 | 铁路路堑块（仍为 8 m 网格）和无控制网格块 |
   - 口径变化：D 的竖墙只算水面以上，有结构竖面覆盖的岸段记已收口；T 不计湿格点（坡脚垫缓）。按同一新口径，加护岸前 D 为 801。
   - B 比 P2-3 后多 6 条，都是 `cliff-open`。可能是 4 m 网格把路边抬地收窄后露出的原有地形台阶，尚未逐条核对。
   - 建筑审计：被埋 118（P1d 墙脚下挖后 16，路旁顶点放宽后 10）、街面高于底面 2、悬空 138（P1e 落座计入下挖后 59，路旁顶点放宽后 46）、压车行道 7（建筑审计 v5，按未取整的重叠面积；v4 记 9，多出的 2 栋重叠 1.96 m²）、压人行道 0。
   - 其余阶段（P2-4 小路贴地、P3-1/P3-2、P3-3 下水台阶与公园岸、P4 引道与桥台、P5–P7）按第 5、6 节交给执行者。

---

## 2. 调查方法与数据

### 2.1 环境与命令

- 世界包：开发包 `world-dev-e4b2685294d1`（325 块，旧市中心，`npm run world:dev`），formatVersion 7，已含 23 个修补。
- 在它上面按 main（`db78c06`）补跑全部修补，得到"main 构建出来会是什么样"的世界：`uv run --locked python pipeline/fixes.py apply WORLD --only <名字>` 逐个执行（`block-lifts-feihu-pit` 的地点不在开发包内，步骤本身在空块列表上抛错，见 P0-1）。
- 衔接审计：`npm run audit:connectivity -- WORLD --out OUT --jobs 2`。
- 建筑审计（G 类，本次新写的 `pipeline/audit_buildings.py`，跨块取地面和街面、车站道路取车站高度、跨块的同一栋楼合并、输出确定、带 `--baseline` 门禁）：`uv run --locked python pipeline/audit_buildings.py WORLD --out OUT --jobs 2`。开发包 325 块约 50 s，全城约 11 min（2 核）。
- 抬高范围：读每块 `.grade`（抬高量，分米）与 1 m 街道栅格的距离。

2026-12-08 P0 补测全城现状包 `world-1b571597c4e0`，解压到 `../world-full`，覆盖 4,091 块。归档 SHA-256 为 `1b571597c4e05c08128d4f28956d5f161ce5d75fd371b0b388016daeebd8e21b`。下表全城列先保留原调查口径，P0 收紧指标后的同口径验收另列。开发包数据保留调查时 `db78c06` 的定义，建筑数字已在本地 `eaaf31c` 基础上复现。

验证包来自 `world-af68aa42c802`，解压到 `../world-anchor` 后复制重放。锚点归档 SHA-256 为 `af68aa42c802edf486e7de87e38aeb87e1f696a498de67ee091832e2ee145c6f`。按 `pipeline/world-steps/` 编号执行 `world_format.py`、`fixes.py apply`、`traffic_rules.py`、`bus_network.py` 四步。阶段验收采用全城同口径结果。

线上基线已包含 `zzz-ground-nodata`，初始本地 HEAD `eaaf31c` 尚缺此步骤。P0 从已发布提交 `36f83f71e6184c4b02c154d60fe665b00852f97c` 补入 `pipeline/ground_nodata.py` 与对应修补 JSON，按发布规则回填低于 50 m 的 DEM 无数据格点，并显式使用 UTF-8 读取 manifest。这样锚点重放包含线上基线的全部 41 项修补。后续 P6 整理步骤顺序时，地面回填也必须先于建筑落座。

### 2.2 衔接审计（六类）

| 类 | 说明 | 开发包原样（23 修补） | main 全部修补后 | 全城现状（原口径） | 变化 |
|---|---|---:|---:|---:|---|
| A | 地面缺块 / 块缝 | 112 | 65 | 187 | 块缝路面台阶 96 → 54 |
| B | 路面高于地形 | 1,233（13.6 km） | 171（0.9 km） | 367 | 靠抬地平台和挡墙 |
| C | 小路悬空 / 地形穿出路面 | 83 | 54 | 201 | `terrain-through` 29 → 29 没动 |
| D | 水岸 | 2,115（26.8 km） | 833（12.0 km） | 2,076 | 竖墙 1,373 → 94；**路面远高于水面 742 → 739 几乎没动** |
| E | 桥头 | 147 | 22 | 86 | `zz-deck-end-refit` 修了 156/204 个桥端 |
| F | 碰撞与路面不符（掉进地里） | 13 | 7 | 61 | |
| — | **已收口但不计入**（路缘竖面/挡墙） | 2,896 条 / 43.8 km，其中落差 ≥ 1 m 787 条 | 1,553 条 / 8.8 km，其中落差 ≥ 1 m 589 条 | 8,159 条 / 60.86 km，其中落差 ≥ 1 m 1,806 条 | 竖墙仍然看得见 |

main 修补后仍在的归因：`registered-embankment` 376、`water-level-vs-street` 363、`terrain-step` 107、`street-edge-wall-at-water` 94、`roadctrl-over-terrain` 89、`tile-seam-street` 54、`street-below-terrain` 25、`deck-not-refit-frozen` 20、`tile-seam` 15。

### 2.3 建筑（G 类，10,714 栋）

口径见 `pipeline/audit_buildings.py` 文档字符串：墙脚 = 外墙一圈每 0.5 m 取画出来的地面（块边上的裁切边不算墙）；门前街面 = 轮廓外 1–3 m 的可走路面顶面（含邻块、车站道路高度）；同一栋楼跨块的部件合并。

| 子类 | 判定 | 开发包原样 | main 修补后 | 全城现状（原口径，64,327 栋） |
|---|---|---:|---:|---:|
| `sunk` 墙脚被埋 | 墙脚 ≥ 25% 埋深 > 0.3 m，或 ≥ 4 m 长的墙脚埋深 > 1 m | 3,326 | **3,567** | 21,009 |
| ├ 墙脚 ≥ 50% 被埋 > 0.3 m | | 441 | **751** | 5,290 |
| ├ ≥ 4 m 长的墙脚被埋 > 1 m | | 1,193 | **1,346** | 8,200 |
| └ 墙脚最深处被埋 > 3 m | | 77 | **101** | 643 |
| `street-above-base` 门在人行道下面 | 门前街面中位数高出底面 > 0.3 m | 829 | 829 | 5,414 |
| ├ 高出 > 1 m | | 304 | 304 | 1,873 |
| `floating` 底面高出门前街面 | > 0.6 m | 150 | 151 | 683 |
| `on-road` 压在车行道上 | 重叠 ≥ 2 m²（≥ 10 m² 的 153 栋） | 307 | 307 | 1,761 |
| `on-sidewalk` 压在人行道上 | 重叠 ≥ 4 m² | 841 | 841 | 3,723 |

- main 修补让 241 栋楼新变成 `sunk`，没有一栋从 `sunk` 变好；墙脚最深处多埋 > 0.5 m 的 204 栋，中位数多埋 0.95 m，最多 3.91 m。用 main 修补后的包对开发包原样跑 `--baseline`，`sunk`、`floating` 两项报回归、退出码 1。
- `z-road-terrain-grade` 在开发包上抬了 67,063 个格点（292 块，最多 9.0 m），`z-water-banks` 又抬了 9,793 个（145 块，最多 8.0 m）。
- 抬高 ≥ 0.3 m 的 29,603 个格点按到最近路面的距离：0–3 m 占 37%，3–10 m 占 41%，10 m 以外占 22%（其中 ≥ 29 m 的 3,564 个，来自块边 32 m 节点插值），各距离段平均抬高 1.3–2.5 m，**不随距离衰减**。

### 2.4 P0 同口径基线

报告使用 `auditVersion=3`（v3 只把地标铺装边缘从 G 改名为 L、建筑门禁改为逐栋配对、岸线门禁只比台阶长度，下表数字与 v2 相同；全城现状另有 L 地标铺装边缘 826 条、H 驾驶相机 0 条）。以下数字来自同一个 `../world-full` 现状包，覆盖全部 4,091 块，读取 114 个地标模型，衔接审计 `errors=[]`。视角来源固定为 `--build eaaf31c1cd990e0d4d455b7d94144e712c1c29b4`。后续阶段将锚点重放结果与本节比较。锚点按 main `d9265d5` 的 world-steps 重放后，衔接审计与建筑审计的全部条目与本节逐条相同（重放只改动山峰重塑涉及的 53 块）。

| 指标 | 开发包补跑当前 41 项修补 | 全城现状 |
|---|---:|---:|
| A 地面裂缝 / 路面块缝 | 69（15 / 54） | 187（113 / 74） |
| B 路缘高差 | 572 | 2,586 |
| B `cliff-open` / `cliff-skirt` / `face-wall` | 140 / 27 / 405 | 318 / 49 / 2,219 |
| C 地形穿出 / 小路悬空 | 52（27 / 25） | 201（78 / 123） |
| D 水岸 | 835 | 2,078 |
| D `high-bank` / `vertical-wall` / `bank-staircase` | 739 / 94 / 2 | 1,639 / 437 / 2 |
| E 桥头 | 22 | 86 |
| F 碰撞与画面不符 | 7 | 61 |
| T 抬地平台连通区 | 3,673 | 42,632 |
| T 格点 / 采样代表面积 / 最大抬高 | 7,757 / 124,112 m² / 8.9 m | 57,400 / 918,400 m² / 9 m |
| 已收口路缘 | 1,186 | 6,104 |
| 裁剪后岸线总长 / 台阶段长度 | 68,530.55 m / 24 m | 297,707.22 m / 24 m |
| 台阶段占比 | 0.0350209% | 0.0080616% |
| G 参与审计的建筑 | 10,704 | 64,298 |
| G `sunk` / `street-above-base` / `floating` | 3,568 / 829 / 149 | 20,999 / 5,412 / 681 |
| G `on-road` / `on-sidewalk` | 307 / 841 | 1,761 / 3,723 |
| G 墙脚 ≥ 50% 被埋 / 深埋墙长 ≥ 4 m / 最大埋深 > 3 m | 751 / 1,346 / 101 | 5,286 / 8,194 / 642 |
| G 门前街面高于底面 > 1 m | 304 | 1,871 |

P0-2 的地标排除采用实际 LOD0 三角形投影。投影须覆盖完整建筑部件，庭院、空隙和仅部分覆盖的建筑仍参加审计。本包排除 31 个部件，合并后少计 29 栋。G 类与第 2.3 节的差值来自口径变化。

开发包覆盖 325 块，读取 72 个模型并排除 11 个部件，合并后少计 10 栋。补入线上已有的无数据回填后，`109_31` 部件 26 和 `96_37` 部件 1 的墙脚跨过 `sunk` 判定阈值。地标排除同时移除 1 条 `sunk`、2 条 `floating`，因此相对原调查重放结果分别净增 1、净减 2。开发包原调查表中的 A=65 与其后列出的两项接缝归因 54+15 不一致，本次实测为 69，本节使用实测值。阶段验收采用全城同口径基线。

P0-3 将超过 0.6 m 的普通竖面计入 B，保留设计结构的既有判定。T 按到可走路径轮廓的真实距离计算，跨块取八邻块路径，豁免范围限于已登记堤岸线 6 m 内和已烘焙抬地地块内部。T 格点按 4 m 邻接聚类，块边格点各记在所属块。

岸线指标取当前客户端裁剪后的水面外边，只统计 4 m 格上连续反向直角形成的台阶，去掉人工块切边。上述 24 m 是这一几何定义下的测量结果，后续 P3 同时用固定视角核验岸坡截面。

基线报告保存在 `out/foundation-p0/full-connectivity/` 和 `out/foundation-p0/full-buildings/`，开发包新口径在 `dev-replay-connectivity/` 和 `dev-replay-buildings/`，原调查口径保存在 `full-legacy-connectivity/` 和 `full-legacy-buildings/`。报告、世界包与截图均为本地产物。

### 2.5 P0 锚点重放验收

本地分支 `codex/foundation-p0` 完成 0001–0004 全部世界步骤，验收目录为 `../world-p0-verified`。两个审计覆盖 4,091 块，均以第 2.4 节报告运行 `--baseline`，退出码均为 0。衔接报告 `errors=[]`，类、子类、归因和岸线台阶段指标均通过门禁。

独立复核确认两份 manifest 与磁盘 `.glc` 块集合完全相同，四份报告均覆盖这 4,091 块，G 审计均为 64,298 栋。当前 `--baseline` 未校验块集合，后续阶段仍须同时核对覆盖范围。

| 指标 | 全城现状基线 | P0 重放 |
|---|---:|---:|
| A | 187 | 187 |
| B | 2,586 | 2,581 |
| B `cliff-open` / `cliff-skirt` / `face-wall` | 318 / 49 / 2,219 | 316 / 49 / 2,216 |
| C / D / E / F | 201 / 2,078 / 86 / 61 | 201 / 2,078 / 86 / 61 |
| T | 42,632 | 42,632 |
| 岸线台阶段长度 / 占比 | 24 m / 0.0080616% | 24 m / 0.0080616% |
| G `sunk` / `street-above-base` / `floating` | 20,999 / 5,412 / 681 | 20,999 / 5,412 / 681 |
| G `on-road` / `on-sidewalk` | 1,761 / 3,723 | 1,761 / 3,723 |
| 已收口路缘 | 6,104 | 6,109 |

G 报告除世界目录字段外逐条一致。全城重放与线上包有两块解压内容不同。`105_42` 的碰撞 JSON 新增第 4–10 项，其中第 10 项含 352 个结构三角形，该块 2 条 `cliff-open` 和 3 条 `face-wall` 转为 `closed-by-structure`。结构生成先于无数据回填，部分结构底部仍取回填前高度，最低 −3,277 m。下一阶段须先解决无数据回填与高程消费步骤的顺序，再验证新坡度规则。`5_69` 段 10 的 18 个桥面 y 值相差 1 cm，该块审计逐条一致，差异的具体来源仍待核查。

开发包完成 41 项修补，325 块的新口径结果见第 2.4 节。旧口径复现原样 G `3,326 / 829 / 150 / 307 / 841` 到原 40 步重放 `3,567 / 829 / 151 / 307 / 841` 的变化，对原样基线退出 1。新 G 报告同包重复运行字节一致，SHA-256 为 `7ce90912c9fc264853198c17238c4889ee16e00e51970ede74f038fc6b27a952`。开发包和全城重复执行修补后，分别 1,426、15,604 个文件哈希均一致，全城目录摘要为 `313cacd834853ebe9286873f6928abf345ae07ae20393931b3cdcd61d228b77d`。

验证包括完整 `npm run build`、`npm run lint`、41 个修补测试、5 个格式测试、3 个建筑审计测试及 5 个新增衔接指标测试。两个门禁分别用人为降低的基线和错误版本实测退出 1、2。关闭 Python UTF-8 模式重复执行修补通过。`npm run docs:check` 仅有既有的 `docs/checkpoints.md` 状态错误，11 项提醒涉及显式编码改动，对应算法与接口保持原定义。

固定视角对比在 `captures/foundation/p0/index.html`，三张 960×540 图片沿用 `captures/foundation/before/shots.json` 的相机。JSON 报告输入也已实拍验证。截图使用 SwiftShader。最终审计、差异核对和幂等证据保存在 `out/foundation-p0/`。

---

## 3. 现象 → 根因对照

| 玩家看到的 | 审计对应 | 根因（第 4 节编号） |
|---|---|---|
| 建筑陷进地里 | G `sunk`、`street-above-base`（本次新增） | R1、R2、R5 |
| 建筑站在马路上 / 人行道上 | G `on-road`、`on-sidewalk`（本次新增） | R3、R8 |
| 地面上莫名缺一块 | A `ground-crack`、`tile-seam`；块缝 | R10 |
| 路面比旁边地形高一大截 | B `cliff-open`、已收口竖墙 | R4、R5、R9 |
| 小路是个平面悬空在地形上 | C `edge-gap`、B `roadctrl-over-terrain` | R4、R5 |
| 地形穿出路面 | C `terrain-through`、`street-below-terrain` | R4 |
| 水系比旁边道路矮很多、截面丑 | D `high-bank`、`registered-embankment`、`water-level-vs-street` | R6 |
| 桥面与周围没衔接 | E、`deck-not-refit-frozen`、`deck-vs-approach-grading` | R7、R8 |
| 道路走着走着掉进地里 | F、`street-drawn-under-ground`、`deck-drawn-under-ground` | R4、R7 + 碰撞取层 |
| 修了一处又冒出一处 | — | R1、R9、R11 |

---

## 4. 根因详解

**R1 没有统一的高程权威，靠层层找补。** 地面、道路、桥、水、建筑、地标各自出高度，之后约 40 个修补按文件名顺序（`worker-*` → `z-*` → `zz-*`）互相修。每一步只看自己负责的层：改地面的 `road_terrain_grade`、`water_banks` 不动建筑；`edge_structures` 只在路缘下立墙；`deck_end_refit` 只动桥端。只有 `block_lifts` 抬地时会把建筑、树、草一起抬（`pipeline/block_lifts.py:13-16`），这才是对的模式，但它只用于手工登记的地块。

**R2 建筑底面单点采样，没有"门前街面"概念。** `features.py` 的 `buildings()` 对每个轮廓取 `representative_point()` 的地面高作底面，墙向下画 3 m（`building_mesh`，`features.py:345`）。坡地上必然一边埋一边悬；客户端 `hangingFoundations` 只把悬空的一边接到地面，埋的一边没人管。

**R3 建筑和最终路面不再校验。** 轮廓裁剪只发生在全量烘焙时（车行道重叠 > 40% 删掉，否则裁掉；人行道裁掉），用的是当时的掩膜。之后的 `worker-1-ground-repair`（段 21–23）、`worker-2-corner-pits`（段 24）、`worker-3-side-road-mouths`（段 25）、`worker-4-verge-pinches`（段 26）等都新增了路面，冻结核心区的建筑来自旧归档，所以出现 151 栋与车行道重叠 ≥ 10 m² 的楼。

**R4 道路高程是全城单值样条，客户端取 `max(样条, 地面)`。** `road_grading.py` 用 8 m 节点的二维三次 B 样条拟合整个路网的高度；`street-worker.ts:104` 画路时取 `max(evalRoadCtrl, ground)`。结果：
- 单值曲面无法表达上下层：立交、高架引道、路堤旁的辅路被同一曲面"拉"在一起；
- 样条平滑跨过洼地时路面浮在空中（`roadctrl-over-terrain`），样条低于地面时地面穿出路面（`street-below-terrain`、`terrain-through`）；
- 每块存一份 35×35 控制点，块间各自求值，产生块缝路面台阶（`tile-seam-street`）。

**R5 地面网格太粗，抬地变成平台。** 干地块地面是 8 m 网格（`world.ts:504`），块边还要在 32 m 节点间插值。`road_terrain_grade` 抬的是"碰到路面 1.5 m 内的三角形的全部顶点"，8 m 三角形意味着顶点离路最多约 10 m；块边顶点在 32 m 节点间插值，于是改抬 32 m 节点，抬高沿块边传出几十米。抬高是平台式的（同一顶点抬到最近路面高），没有向外的坡度衰减。

**R6 水位与河床规则粗糙。** 水位：每个连通水面取 DEM 中位数（`pipeline/world.py:121`）。河床：4 m 网格上水下"至少比水面低 2 m"（分块格式），所以岸线第一格就是 2 m 陡坎，岸线在 4 m 格上呈台阶。`water_banks` 只把路边岸坡按 0.5 m/m 抬起、靠着色器把陡坡画成石头，没有真正的护岸、栏杆、台阶几何；路面高出水面 3–13 m 的岸段（D `high-bank` 739）基本没动。真实的漓江、桃花江沿岸本来就有高堤，问题不在高差本身，而在**截面没有设计**：一片 4 m 台阶状的土坡加竖裙。

**R7 桥面从 OSM 线插值，桥头靠后修。** 两端从岸上取样、线性插值；车行立交高差 > 2.5 m 的桥端 `deck_end_refit` 只报告不改（本次 2 个）；冻结区桥端 `deck-not-refit-frozen` 仍 20 条；引道路面（样条）和桥端没有联合求解（`deck-vs-approach-grading`）。

**R8 冻结核心区。** 旧城 252 块来自归档（`pipeline/legacy_core.py`），只能用 `pipeline/fixes/` 修；审计问题大半在这里（开发包里 B 1,091/1,233、D 1,988/2,115 在冻结区）。所有修复都必须做成"读包、改包"的修补步骤，不能指望重烘。

**R9 审计口径偏宽、缺项。** 路缘竖面从地面立到路面就算"已收口"，不计入（main 后仍有 589 条落差 ≥ 1 m）；不检查建筑、不检查抬地平台、不检查水岸截面形状；门禁只比条数不比观感。于是出现"数字降了，看起来更糟"。

**R10 块缝。** 地面边缘插值规则（干/湿边、32 m 节点）、每块一份道路控制点、修补只改一侧，都会在块边留下缝或台阶（A 65 条）。

**R11 工程健壮性。** `block_lifts.lift_block` 在包里没有目标块时抛 `ValueError`（`pipeline/block_lifts.py:94`），任何不含该地点的包（开发包、局部包）都会中断整次 `fixes.py apply`；多处 `Path.read_text()` 不带 `encoding='utf-8'`，Windows 上默认 GBK/cp1252 直接解码失败。

---

## 5. 修复原则与分阶段计划

### 5.1 唯一高程优先级（所有步骤共同遵守）

从硬到软，后面的服从前面的：

1. **已建模结构**：地标 GLB、桥面（段 10 + 第 8/9 项）、站台、隧道洞身、路边结构（第 10 项）。
2. **街面**：车行道、人行道、非机动车道的画出高度（`baseLevel` + kind 抬高）。P2-4 只改"小路"这一类的取高规则，主路不动。
3. **水位**（P3 可按水体修正）。
4. **建筑底面**：按门前街面定（P1）。
5. **地面**：最后服从，用**有坡度上限的坡**接到上面四层；放不下坡的地方用**有设计的挡墙**，不用平台、不用竖裙。
6. **树、草、路边道具**：跟着地面走。

每个改高度的步骤都必须同时处理它下游的层（改地面就要检查建筑、树、草；改建筑底面就要检查门前地面），这是 `block_lifts` 已经在做的事，推广到全部步骤。

### 5.2 改规则，不叠新层

世界包每次都从锚点重放 main 上的全部步骤（见 世界包），所以 **`z-road-terrain-grade`、`z-water-banks`、`zz-edge-structures`、`zz-deck-end-refit` 的规则可以直接改**，改完重放即可，不需要再加一个"修上一个修补"的修补。只有锚点里已烘焙的 `block-lifts`、`bridge-landings`（`fixes.py` 的 `ANCHORED`）不能改，要另起数据文件。

### 5.3 阶段总览与依赖

```
P0 度量与工具 ──┬─> P2 地面与路面 ──┬─> P1 建筑落座 ─> P1b 建筑与路面冲突 ─┬─> P5 碰撞/掉地 ─> P6 收尾门禁
                ├─> P3 水系 ────────┘                                       │
                └─> P4 桥头 ─────────────────────────────────────────────────┘
P7 长期重烘（需原始数据，维护者）独立
```

P1 是用户最关心的，但建筑落座必须在地面规则定下来之后跑（否则后面的地面步骤又把楼埋了），所以执行顺序是 **P0 → P2-1/P2-2（地面改坡）→ P1 → P1b → 其余**。P2-1 落地前，可以先做 P1 的代码和测试（以当前 main 的地面为输入），合并时按步骤名排序保证 P1 在最后执行。

---

### P0 度量、工具与基线（先做，其他阶段都靠它验收）

**P0-1 修补步骤健壮性**
- `pipeline/block_lifts.py:94`：地点涉及的块都不在包里时跳过并打印 `skipped (not in pack)`，不抛错；对所有 `class: B` 的步骤做同样的检查（`grep -n "min(x for x" pipeline/*.py` 起步）。
- 全部 `read_text()` / `write_text()` / `open()` 读写 JSON、文本处加 `encoding='utf-8'`（至少 `fixes.py`、`tile_json.py`、各步骤模块）；`fixes.py` 启动时如 `sys.flags.utf8_mode == 0` 打印提示。
- 验收：开发包上 `uv run --locked python pipeline/fixes.py apply WORLD` 一次跑完，无异常；Windows 上不设 `PYTHONUTF8` 也能跑。

**P0-2 建筑审计接入门禁（新类 G）**
- 审计本身已完成：`pipeline/audit_buildings.py`（跨块地面与街面、车站道路高度、跨块合并同一栋楼、块边裁切边不算墙、`hiddenParts`/`raised`/`walkPlane` 排除、并行、输出确定、`--baseline` 逐子类比较退出 1）。口径和阈值写在它的文档字符串和 `THRESHOLDS` 里。
- 剩余工作：
  - `package.json` 加 `"audit:buildings": "uv run --locked python pipeline/audit_buildings.py"`；
  - `docs/audit-connectivity.md` 增加 G 类一节（判定、阈值、用法），代码入口加上该文件；
  - 给 `report.json` 条目补 `view` 视角链接（照 `scripts/audit-connectivity.mjs` 的写法）和 `frozen` 标记（照 `pipeline/legacy_core.py` 的判定）；
  - 地标覆盖范围内的建筑排除（读 manifest `landmarks` 的位置和 `public/landmarks` 模型包围盒，与 `audit-connectivity` 的地标排除一致）；
  - 在全城包上跑一遍，把数字补进第 2.3 节"全城"列。
- 验收：开发包 + main 修补后复现第 2.3 节的数；同一个包跑两次 `report.json` 字节一致；对开发包原样做 `--baseline` 时 main 修补后的包退出 1。
**P0-3 收紧"已收口"和新增观感指标**
- `closed-by-face` 只允许落差 ≤ 0.6 m（正常路缘/台阶高度）；更高的竖面记为新子类 B `face-wall`，计入条数（门禁按"不增加"比较，P2 目标见下）。
- 新增 T 类"抬地平台"：`.grade` 抬高 ≥ 0.3 m、离最近可走路面 > 6 m、且不在已登记堤岸/`block-lifts` 地块内的格点，按连通区聚类报告。
- 新增 D 子类 `bank-staircase`：岸线（水面裁剪后的外边）在 4 m 格上的直角折线段占比，用来量化"截面丑"。
- 验收：在开发包 main 修补后给出这三项的基线数。

**P0-4 全城基线与截图集**
- 维护者下载当前线上世界包，跑 `audit:connectivity` + `audit:buildings`，结果写进本文第 2 节（新增"全城"列）。
- 新增 `scripts/foundation-shots.mjs`：读 `docs/foundation-repair/hotspots.md` 同格式的点表（或 report.json 前 N 条），用 SwiftShader 在每个热点按 `?view=` 拍一张 960×540，输出 `captures/foundation/<id>.jpg` 与对比页。每个后续 PR 附前后对比（AGENTS.md：每次最多 3 张图，其余给数字）。

---

### P1 建筑落座（解决"建筑陷入地下"）—— 第一版已实现

修补 `pipeline/fixes/zzzz-1-building-seat.json`（`class: A`，步骤 `pipeline/building_seat.py`，单测 `pipeline/test_building_seat.py`）。文件名排在 `zzz-ground-nodata` 之后，即**所有**改地面、改路面、改桥面的步骤之后；以后新增改地面的修补，文件名必须排在它前面，否则会把楼重新埋回去。

```sh
uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzzz-1-building-seat
uv run --locked python pipeline/building_seat.py WORLD_DIR --dry-run   # 只打印统计
uv run --locked python pipeline/test_building_seat.py
```

**做了什么（现状）**
1. 量测直接调用 `audit_buildings.py` 的 `_bands` / `_measure`，跨块的同一栋楼按 `merge()` 合成一组。落座和 G 类审计用同一套定义：外墙脚地面、门前街面、被埋面积。
2. 目标底面 `target_shift()`，单位 dm：
   - `top`：取三者最大，即不被埋的最低底面：
     - 外墙脚地面的 `1 − buryShare` 分位减去 `buryDepth`；
     - 被埋深于 1 m 的墙长 ≤ `deepLength`；
     - 不低于墙脚中位数。
   - 有临街边（门前样本 ≥ `frontMin`）时，底面夹在 `[街面 − 0.05, 街面 + stepUp]`，即门槛最多高出街面 0.5 m。
   - 店面（`city-upgrade` 有店招或 `g` 记录的楼）：若街面规则给出的底面让街面高差在 −0.6…+0.3 m 之内，且被埋面积 ≤ `shopBury`（60%）外墙，优先取街面规则，保住"门开在街上"。
   - 规则之外，在 `{街面规则, top, 不动}` 三者中选审计子类最少、被埋最少的一个。这一步可以防止台地边上的楼被"拉到"下面那条路的高度。
3. 整栋平移：
   - 改碰撞 JSON 的 `baseDm` / `roofDm`，并原地平移该部件顶点区间的 y（int16 dm）。
   - 部件的顶点区间从屋面顶点起**向前搜索**定位。旧归档块里有不属于任何部件的孤儿顶点，开发包有 41 块，按序号硬切会错位。
   - 法线、索引、地面、`.grade` 都不改。
4. 跳过的情况（全部记入统计）：
   - 移动量 < `minShift` 或 > `maxShift`；
   - `SPECIAL` 两栋特制楼；
   - 块边裁切、邻块不在包里的楼；
   - 在水上要下降的楼；
   - 隐藏、`raised`、`walkPlane` 部件。
5. 城建升级（店招、空调、招牌、雨棚是绝对高度；`g` 是相对底面的店铺地坪）**不改仓库里的分片**：
   - 步骤写 `seat/<i>_<j>.json` = `{"v":1,"lift":{"<列表>":[[序号,原y厘米,加厘米]…]},"g":[[key,旧g,新g]…]}`（完整格式见[分块格式](chunk-format.md)），在 manifest 记 `"seat":{"dir":"seat","shards":[…],"buildings":N}`，formatVersion 10。
   - 客户端 `web/src/city-upgrade/seat.ts` 的 `applySeat()` 在分片解析后、入缓存前套用；只改值仍等于"旧值"的条目，分片更新后对不上的自动忽略。
   - 清单列出的表加载失败时，整个分片按加载失败处理（不缓存未修正的分片），和分片本身加载失败一样：5 s 冷却后由下一次请求重试。已载入的街块不会自动重新请求，要等街块重新加载或画质切换；给活跃街块定时补请求是现有分片加载的共同缺口，留给执行者（要接在流式加载的每帧更新里，不另起循环）。
   - `scripts/city-upgrade/ground-storefronts.ts` 读同一张表，让 `audit:storefronts` 量的是落座后的世界。
6. 可重入：manifest 已有 `seat` 时直接返回 `already seated`。全部块先在内存里重建，重建出错时包不变；写盘本身不是原子的（块、`seat/` 表、manifest 依次写），写盘中途失败要从锚点包重放，不能在半写的包上重跑。

**参数**（`zzzz-1-building-seat.json`）：`buryDepth 0.2`、`buryShare 0.15`、`deepLength 2.0`、`stepUp 0.5`、`shopBury 0.6`、`minShift 0.2`、`maxShift 6.0`、`maxFrontShift 8.0`、`frontMin 2`、`propReach 1.0`（m）。例外楼放 `places`，每条写明原因（目前为空）。移动超过 `maxShift` 的只在移动后门口正好对齐门前街面时采用，最多 `maxFrontShift`（`at_street()`）：开发包上不设上限时移动超过 6 m 的只有 4 栋。105_43 部件 40 比门前街面低 7.3 m，抬到街面；108_39/109_39 山坡楼会抬 6.7 m，但它的店招朝着北侧较低的街，抬高后店招离那条街 9–10 m（`audit:storefronts` 过高 17 → 26），所以不抬，上坡一侧按挡土墙埋着；下降 10.6 m 和 21.1 m 的 2 栋是数据错误，照旧跳过。

**开发包结果**（325 块、10,704 栋；基线为 main 全部修补重放；建筑审计 v4，`--baseline` 逐栋比较）。下表是落座 + 裁剪 + 店面重落地三步一起的结果：

| G 子类 | 基线 | 修复后 | 新增 / 解决 |
|---|---:|---:|---|
| sunk（被埋） | 3,568 | **119** | 新 22 / 解决 3,471 |
| street-above-base（街面高于底面） | 829 | **3** | 新 0 / 解决 826 |
| floating（悬空） | 149 | 136 | 新 45 / 解决 58 |
| on-road（压车行道 ≥ 2 m²） | 145 | **8** | 新 0 / 解决 137 |
| on-sidewalk（压人行道 ≥ 4 m²） | 0 | 0 | v3 的 841 是栅格假阳性，见 P1b |

- 落座：抬高 5,261 栋、降低 189 栋，共 6,417 个部件；|Δ| 中位 0.4 m，最大 6.0 m。
- 剩下 8 栋压路：
  - 6 栋的路面比楼底低 3–5 m，超出 `levelReach`，被当作高架或隧道跳过（100_38 部件 59/75/76、101_33 部件 3/12/26）。多半是台地上的楼伸出到下方路面上空，要截图人工核对：是楼的轮廓错了就加大 `levelReach` 或登记裁剪，是真实的悬挑就登记例外。
  - 2 栋重叠 1.96 m²，低于 `roadMin`，审计四舍五入到 2.0 才报出来。
- 衔接审计 A–F、H、L、T 与基线逐类相同（`--baseline` 退出 0）。三步都不改地面和路面。
- 两次独立运行，世界目录哈希一致；再跑一次分别输出 `already seated` / `already cleared` / `already regrounded`。

`audit:storefronts`（基线本来就退出 1）：

| 问题 | 基线 | 只落座 | 落座 + 裁剪 + 重落地 |
|---|---:|---:|---:|
| 店招被埋（下沿离街面 < 1.9 m） | 397 | 228 | **6** |
| 店招过高（> 4.5 m） | 22 | 104 | **20** |
| 店铺地坪与街面不符（walls） | 1,665 | 2,745 | **0** |
| 问题总数（含不贴墙的散招牌 242） | 2,297 | 3,319 | **268** |

只落座时坡地店面变差：楼抬高后，低侧开间的地坪高出街面。P1c 在落座后的地面上重算全部店面，包括分片烘焙时已有 `g` 的；重算后所有开间都平地，就写 `g: []`，客户端不会留着旧值。三项都低于基线。剩下的 242 条是不贴任何墙的散招牌，基线里也有，seat-out 不处理（写模式按高度删除它们）。

**仍需执行者完成**
- `floating` 新增的 46 栋：逐栋用 `report.json` 的视角链接看，确认 `hangingFoundations` 已补墙；补不上的登记进 `places`。
- 门前与墙脚地面（原计划第 5 步）：墙脚部分已由 P1d 做成落座之后的单独一步（不改 `.grade`）；门前地面仍以路沿为准，不压。
- `distantBuildings`（远景建筑包）不跟着落座，远景楼仍按旧底面画；高差 ≤ 6 m 远看不明显，但 P6 收尾时要么重生成，要么让远景读同一张移动表。
- 客户端顶点游标遇到孤儿顶点会错位：开发包 41 块、1,039 个部件，屋面标记和覆盖高度写到了无主顶点上，真正的墙被跳过。已修：`web/src/roof-cap.ts`（`roofCapStart`，与 `vertex_ranges` 同一规则），`buildings.ts` 在每个部件的屋面前调用。需要在这些块上截图确认墙色、窗、店面恢复正常。
- 全城包复跑，把数字补进本节和第 2.3 节。

### P1b 建筑让出最终路面（解决"建筑站在马路上"）—— 已实现

修补 `pipeline/fixes/zzzz-2-building-clearance.json`（`class: A`，步骤 `pipeline/building_clearance.py`，单测 `pipeline/test_building_clearance.py`），排在落座之后、店面重落地之前。

```sh
uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzzz-2-building-clearance
uv run --locked python pipeline/building_clearance.py WORLD_DIR --dry-run
```

**先修了量测**：
- 建筑审计 v3 用 1 m 栅格求"楼与路面重叠"，两边边界像素都算进去，所以墙刚好贴着人行道的楼也能量出约 10 m²。
- 开发包 841 栋 `on-sidewalk` 全部是这种假阳性，`on-road` 307 栋里也有一半。
- 审计 v4（`auditVersion=4`）改为精确多边形求交，`--baseline` 遇到 v3 报告会拒绝比较。
- 开发包 v4 基线：`on-road` 145、`on-sidewalk` 0。全城的数字要用 v4 重跑。

**规则（现状）**
1. 路面取审计同一套：段 0/20/21/25/26 的路径多边形，kind 0 车行道、kind 1 人行道，按路径分开保留（`building_clearance.street_paths`，每条带下沉标志：段 0 序号 ≥ `streets[11][0]`）。
2. 一个部件满足以下全部条件时处理：
   - 压住车行道 ≥ `roadMin` m² 或人行道 ≥ `sidewalkMin` m²；
   - 每条压住的路径单独看：它在楼下画出来的高度（`max(控制高程, 地面)`，地面在客户端画出的地面网格上插值（`Tile.ground_at`），车站道路 4 m 过渡带按 `station-road-surface.ts` 同样混合，管线里是 `road_terrain_grade.station_height`；下沉路取 `lowerHeight`；再加路面种类偏移，人行道在路缘坡口 2 m 内从 0.045 m 渐变到 0.195 m，与 `street-worker.ts` 一致）与楼底高差 ≤ `levelReach` m 的才裁（高架、隧道不算冲突）；重叠窄到没有 1 m 像素中心时在重叠区内取一点测高；
   - 不是抬高部件、步行面、已隐藏部件或客户端特制的两栋楼。
3. 轮廓减去车行道外扩 `roadBuffer` 和人行道外扩 `sidewalkBuffer`，保留最大一块：
   - 剩余面积 ≥ `keepShare` × 原面积且 ≥ `minKeep` m²：用 `features.building_mesh` 重新生成屋面和墙。新顶点、三角形替换原部件在段 5–7 里的那一段，后面部件的索引整体平移。碰撞条目换新环；坡屋顶（kind 1/2）的最小外接矩形（第 7 项）和形状位（第 8 项）按 `features.py` 的算法重算，锚点落到轮廓外时移到轮廓内。
   - 不满足就整个部件隐藏：追加到 manifest 块条目 `hiddenParts`，序号不变，需要 `legacy-hidden` 已烘焙。
4. 挂在被裁掉的墙上、`propGone` m 内又没有别的墙的城建道具，写进 `seat` 表的 `drop`。
5. 可重入：manifest 顶层 `buildingClearance`（处理的部件数）存在时直接返回 `already cleared`。

**参数**：`roadMin 2`、`sidewalkMin 4`、`roadBuffer 0.2`、`sidewalkBuffer 0`、`keepShare 0.4`、`minKeep 12`、`levelReach 3`、`propGone 0.6`、`propReach 1`（m / m²）。

**开发包结果**：
- 138 个部件裁剪（共 1,931 m²）、3 个隐藏、6 处高差超出 `levelReach` 跳过，涉及 66 块，掉落道具 4 个。
- 按路径、按画出高度判断后（干跑，未整包重放）：140 个部件裁剪（1,950 m²）、3 个隐藏、9 处重叠跳过。
- 结构自检：325 块全部能按部件找回顶点区间，索引不越界，`bytes` 与文件一致。
- 第二次运行输出 `already cleared`。
- G 审计结果见下面 P1 汇总表。

**仍需执行者完成**：
- 骑楼、过街楼的例外登记（目前开发包没有遇到）；
- 在全城包上看 `skippedLevel` 的几处是否真是高架；
- 有路面开口的地标院落是否被误裁，需要截图核对。
- 跨块的坡屋顶楼：屋顶矩形存在主块上，裁剪主块时只按主块剩下的部分重算，邻块那部分的坡屋顶会变平。要按跨块剩下的整个轮廓重算（目前开发包未统计到这种情况）。
- 写盘不是原子的：落座、裁剪、重抬地中途写盘失败要从锚点包重放，不能在半写的包上重跑（发布流水线构建失败时本来就不发布）。

### P1c 落座后的店面重落地 —— 已实现

修补 `pipeline/fixes/zzzz-3-storefront-reground.json`（步骤 `pipeline/storefront_reground.py`）。它调用 `node --import tsx scripts/city-upgrade/ground-storefronts.ts --seat-out`，需要先 `npm ci`。

- **seat-out 模式**：在包自己的（已落座、已裁剪的）地面上重算店面，仓库分片不改。
  - 量每个开间门前画出的地面，开间合并规则、店铺地坪、`storefrontBand` 与写模式完全相同。
  - 原来没有 `g` 的店面直接按写模式落地。
  - 分片烘焙时已有 `g` 的店面，先把那几面墙上的道具还原到 `build_city_upgrade.py` 放置时的相对高度（以落座后的底面为准；空调按落座平移量），删掉旧 `g`，再按同一规则重算。
  - 被包隐藏的部件（`hiddenParts`）跳过。
- **输出**：
  - 与仓库分片逐条比较，写成包里的 `seat/<分片>.json`（`lift`、`drop`、`g`，`g` 的旧值可为 `null`）。脚本 `scripts/city-upgrade/seat-tables.ts` 负责。
  - manifest `seat` 记 `"reground":true`，再跑一次输出 `already regrounded`。
  - 客户端 `applySeat` 支持 `drop`（按加载时的序号和高度核对，最后统一过滤）和 `from=null` 的 `g`，单测在 `web/src/city-upgrade/seat.test.mjs`。
- **排查**：`STOREFRONT_PROBLEMS=<文件> npm run audit:storefronts` 输出全部问题条目。

### P1d 墙脚地面下挖 —— 已实现

修补 `pipeline/fixes/zzzz-2b-wall-foot.json`（步骤 `pipeline/wall_foot.py`，单测 `pipeline/test_wall_foot.py`），排在 `zzzz-2-building-clearance` 之后、`zzzz-3-storefront-reground` 之前。

```sh
uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzzz-2b-wall-foot
uv run --locked python pipeline/wall_foot.py WORLD_DIR --dry-run
```

- **问题**：落座让门口对齐街面，坡上最多只往上抬 `stepUp`（0.5 m），所以坡地上坡一侧的墙脚仍被地面埋住（开发包落座后还有 118 栋，多为四分之一到一半的墙脚埋约 1 m）。再抬楼会让门口悬在街面上方；该改的是地面：坡地上的房子本来就站在挖出来的平台里。
- **规则**：沿每个部件的墙脚每 0.5 m 取客户端画出的地面（与建筑审计同一量法，跳过的部件也相同）。高出底面 `cutAbove`（0.2 m）的地方，把那块地面三角形里高出底面的顶点压到底面 + `clear`（取整到 1 dm）。
  - 只压离建筑轮廓 `reach`（6 m，按到轮廓多边形的距离，不按外包框）以内的顶点；要压超过 `maxCut`（3.2 m，从本步骤之前的地面算起；原为 2.5 m，开发包上有 3 栋店面背后的深条在 2.6–3.1 m）的不压，埋那么深的是数据错误。
  - 路旁的顶点：地面三角形离步行/车行路面 `streetReach`（1.5 m）以内的，最低只压到附近路面的控制高程（取整到 1 dm）。客户端把路画在 `max(控制高程, 地面)` 上（`street-worker.ts` 的 `rawBaseLevel`）：地面高于控制高程时路贴着地面画，压下去路跟着下来；压到控制高程以下路就会悬在地面上、露出路沿（那里的地面是找平抬到路沿的）。车站道路宽度以内离边缘超过 4 m 的部分画在车站自身高度、不随地面变（`station_height` 对任何底面高度给出同一个值），旁边的顶点最低压到该高度（与控制高程取较高者）。没有控制网格的块、下沉路、桥面 8 m 内、解放桥桥头所在块的路、车站道路边缘 4 m 的混合带，高度不跟地面走或随地面混合，旁边的顶点一律不压。
  - 不压的顶点：离地标模型 `landmarkReach`（2 m）以内（模型边缘会露出来）、水面、块边界、`z-road-terrain-grade` 的 `skip` 地点。
  - 两栋楼都要压同一个顶点时取较低值；两栋楼合起来也不会把一个顶点压过 `maxCut`。分轮规划到某一轮不再压低任何顶点为止，所以重跑不改任何东西；`MAX_ROUNDS`（32）轮内没收敛就报错退出、不写盘，`fixes.py` 也不会记入 `bakedFixes`（开发包两轮收敛）。清单列出的地标模型在 `public/landmarks` 里缺任何一个，同样报错退出、不写盘（缺了模型就避不开它）。
  - 改画出的地面（段 11），有段 11 的块把段 3 一起压到挖后高度（步行碰撞取两者较高的一个，段 3 不降人会站在原高度）；128 m 概览高度图在被压的样点上同步降低（远景地面和兜底碰撞）。树和草跟着地面走；建筑、街道、桥面和 `.grade` 不动。这些都由 `Grade.write()` 在 `lower_terrain` 打开时完成，只有本步骤打开它。
- **结果（开发包从头重放，同第 1 节流程）**：压了 29,119 个地面格点（最深 2.5 m），涉及 5,485 个建筑部件、300 块。建筑审计被埋 118 → 16（路旁顶点改为可压到控制高程后见 P1e 结果下一条），其余（街面高于底面 2、底面高于门前街面 137、压车行道 5）不变；衔接审计各类不变（A 14、B 48、C 23、D 112、E 17、F 5、T 1,105、L 434）；`audit:storefronts` 前后相同（695 条，被埋 5、过高 17、地坪不符 0）。第一版没避开地标模型时地标边缝多 13 条，加了 `landmarkReach` 后消失。
- **段 3 与轮廓距离**：按上面的段 3、`reach`、`maxCut` 规则在上一轮重放包上单独重跑本步骤，被压样点里段 3 高于挖后地面的从 13,320 个降到 0；被埋仍 16，衔接审计各类不变，重跑不改任何东西。
- **路旁顶点放宽（开发包，落座前的包上重跑 `zzzz-*` 各步，基线为 P1e 后的包）**：原规则把路边 1.5 m 内的地面一律钉住，剩下 16 栋被埋楼里 9 栋卡在这条上：旁边的人行道控制高程比楼底低约 0.6 m，地面却比楼底高 1.2 m，路是贴着那块高地画的。放宽后下挖 31,203 个格点（原 30,329），被埋 16 → **10**（解决 6、新增 0），悬空 59 → **46**（落座的下挖预测同步放宽，解决 13、新增 0），街面高于底面 2、压车行道 5 不变；衔接审计 B 48 → 47，其余各类不变；`audit:storefronts` 693 → 692。
- **仍需执行者**：浏览器截图看坡地上的挖方观感（墙外最多 6 m 的斜坡，8 m 网格块上更宽）和贴地人行道跟着挖方下沉的样子；剩下 10 栋逐栋看：4 栋有超过 `maxCut` 的深条（100_38 部件 67、105_38、98_40，以及 108_39/109_39 一栋 2,890 m² 的山坡楼埋深近 8 m）、1 栋挨着地标（103_39）、1 栋卡在块边节点（95_46/96_46）、1 栋比旁边路面低 7 m（105_43 部件 40）、其余挨着高度不跟地面走的路。

### P1e 落座计入墙脚下挖（解决"楼底悬在街面上方"）—— 已实现

改 `pipeline/building_seat.py`（`target_shift` 的 `relief`、`group_relief`）和 `pipeline/wall_foot.py`（`Reach`、`cuttable`），单测在 `pipeline/test_building_seat.py`、`pipeline/test_wall_foot.py`。修补文件和参数不变。

- **问题**：坡地临街楼按街面规则落座（门口齐街）会埋住上坡一侧的墙脚，于是退到不被埋的最低底面 `top`，门口悬在门前街面上方 1–3 m（建筑审计 `floating`，开发包 137 栋）。P1d 随后能把这类墙脚挖开，落座却不知道。
- **规则**：
  - `wall_foot.Reach` 在落座前的地面上用 P1d 同一套顶点规则（`cuttable()`：不是块边节点、不在块边界、不在路面 1.5 m 内、不是水面或 `skip` 地点、离轮廓 6 m 内、离地标 2 m 外），预测楼移动 `dm` 后每个墙脚样点会被挖掉多少（只挖到新底面 + `clear`，超过 `maxCut` 的不挖）。这是逐楼的预测，不保证和实际下挖逐样点一致：只有单栋楼、轮廓不变时两者相同（`test_reach_predicts_the_cut_the_step_makes` 核对）。不一致的来源有两个：相邻两栋楼对同一个地面顶点要的目标高度不同时，P1d 取较低的那个，比按本楼预测的挖得更深；裁剪步骤（P1b）在落座和下挖之间会改轮廓和墙脚样点位置，地面没变也不代表要挖的顶点不变。开发包上抽查 20 栋，被埋比例误差 ≤ 0.01，埋深超过 1 m 的墙长差最多 2 m。
  - `target_shift` 先按挖后墙脚在 `{街面规则, top, 不动}` 里选；选出的底面只有同时满足两条才采用：挖后不留任何审计问题；挖后墙脚也在 `lowest_unburied` 的余量内（`buryShare`、`buryDepth`、`deepLength`）。否则照不计下挖时的选法，绝不拿悬空换被埋。
  - 店面规则（`shopBury`）仍按挖前墙脚判断。第一版让店面规则也看挖后墙脚，14 家店因为挖不到的深条（超过 `maxCut` 或贴着路面）被留在街面、墙脚被埋，被埋一度 16 → 30。
  - 有临街面的楼都拿到预测，第一次用到时才构建；`target_shift` 只在某个候选底面会让墙脚高出底面时调用（墙脚现在在底面或以下、降到街面后才被埋的楼也算在内）。开发包上落座到店面重落地四步共约 10 分钟。
- **结果（开发包，落座前的包上重跑 `zzzz-*` 各步，基线为 P1d 后的包）**：降低 247 栋（原 189）、下挖 30,329 个格点（原 29,119）。建筑审计悬空 137 → **59**（解决 78、新增 0），被埋 16 → 16，街面高于底面 2、压车行道 5 不变，`--baseline` 退出 0；衔接审计各类不变（A 14、B 48、C 23、D 112、E 17、F 5、T 1,105、L 434）；`audit:storefronts` 695 → 693（店招被埋 5 → 7、过高 17、地坪不符 0）。
- **仍需执行者**：剩下的悬空楼（路旁顶点放宽后 46 栋）多数是挖后仍会留下深条（坡上地面比新底面高出 2.5 m 以上，或紧贴路面）的楼，抬着比埋着好，要逐栋看截图；浏览器里看降到街面后的店面和上坡挖方。

---

### P2 地面与路面（解决"路面高一截""小路悬空""地面缺块""地形穿出路面"）

**P2-1 抬地改成坡（改 `pipeline/road_terrain_grade.py`，不新增修补）—— 已实现（与 P2-2 一起）**
- **实际做法**：没有另写距离变换，而是保留原来"碰到路面 1.5 m 内的三角形顶点抬到路面"的规则，把网格从 8 m 换成 4 m（P2-2）：抬起来的范围从离路 8–30 m 缩到约 5 m 内，三角形本身就是 1:1 左右的坡。
  - `fineMesh`（默认开）：有道路控制网格、没有铁路路堑的干地块，先把 8 m 画出的地面在 4 m 格点上插值补齐（不改外观），再按 4 m 网格抬地，块条目写 `mesh: 4`。
  - 已按旧 8 m 规则抬过地的包由 `zzz-regrade`（`pipeline/regrade.py`）处理：找出有 `grade`、没有 `mesh` 的块，按 `.grade` 记录的抬高量减回原地面，再按新规则重抬地面和岸坡。从头重放的包上它不改任何东西。
- 建筑约束没有放进抬地：落座（P1）排在最后，会把墙脚被埋的楼整栋抬出来；4 m 网格后抬地范围本身就离楼更远。
- 单测：`pipeline/test_road_terrain_grade.py`（4 m 不改外观、平台只到路边 5 m、重抬与从头重放结果一致）。
- 目标高度按**真实距离**算，不按"三角形碰到路面"算：对 4 m 网格每个干格点，`d` = 到最近可走路面像素的距离（1 m 栅格的距离变换），`lift = clamp(街面高 − slope × max(0, d − reach) − 地面, 0, maxLift)`。默认 `reach 1.0`、`slope 0.67`（1:1.5 土坡），`maxLift` 保持 9 m。
- **建筑是约束**：外墙 1 m 内的格点目标高度不超过 `max(该楼底面 + 0.05, 原地面)`；楼内格点不抬。
- 不再通过抬 32 m 节点去改块边插值：块边在任一侧有 `.grade` 时改为逐样点画（需要 P2-2 的客户端配合）。
- 已登记堤岸、`skip` 地点照旧。
- 验收：T 类平台（离路 > 6 m 仍被抬 ≥ 0.3 m）→ 0；B `cliff-open` 不增加；G `sunk` 低于开发包原样的 3,326（P2-1 不再埋楼；P1 后再看最终值）。

**P2-2 客户端地面分辨率（`web/src/world.ts`、`web/src/walk/collider-geometry.ts`）—— 已实现**
- `web/src/world.ts` 新增 `groundStep(tile, water)`：块条目 `mesh: 4` 或有水的块用 4 m，否则 8 m。碰撞（`physics.ts` 按网格步长取样）、`scripts/audit-connectivity/tile.mjs`、`scripts/vehicle-surface.ts`、`scripts/dingjiang-visible-surfaces.ts` 同步。
- formatVersion 10 → 11（`clientMax` 11）。旧客户端会拒绝新包，不会把 4 m 数据画成 8 m。
- 每块地面 2,048 → 8,192 个三角形，开发包上 155 块（约一半）切到 4 m。**仍需执行者**：真机 `npm run perf` 与 main 对比；超预算再改成只在离路 24 m 内细分。`verify:walk`、`verify:flight` 需要浏览器，本分支没跑。
- 有 `.grade` 的干地块用 4 m 网格画地面（`world.ts:504` 的 `step`），块边按样点画；碰撞高度场 `walkGroundHeights` 用同一网格（它本来就和渲染共用函数，改完对一遍 F 类）。
- 三角形数：每块 2,048 → 8,192。先 `npm run perf` 对比；超预算时改成只在离路 24 m 内细分（自定义索引，不用 `PlaneGeometry`），其余保持 8 m。
- 这是格式语义变化（旧客户端画 8 m 会和新数据对不上）：`lib/world-format.json` 的 `current` +1，`clientMax` +1，分块格式 变更表加一行。
- 验收：`npm run perf` 与 main 对比附在 PR；`npm run verify:walk`、`verify:flight` 通过；F 类不增加。

**P2-3 竖墙换成坡或有设计的挡墙**
- **已做（阈值部分）**：`pipeline/edge_structures.py` 的 `elevated` 从 2.5 m 降到 0.6 m，新增 `viaduct` 2.5 m，落差低于它的成对路缘也只立挡土墙，不做边梁和桥墩。
  - 开发包结果：B 573 → 43（`face-wall` 406 → 0，`cliff-open` 140 → 35），C 52 → 38（`edge-gap` 25 → 11），其余类不变；`closed` 803 → 1,279。
  - 结构三角形 8,334 → 27,442，单块最多 3,536；有结构的块 52 → 114。
  - 由世界步骤 `0005-edge-structures` 在发布时重算。单测：`pipeline/test_edge_structures.py`。
  - **仍需执行者完成**：
    - 石砌材质（现在沿用桥面材质）；
    - 在真机上跑 `npm run perf`：新增结构的块，若原本没有桥面，会多一次绘制；
    - `verify:walk` / `verify:ride` 确认新挡墙的碰撞不挡住原本能走的台阶、坡道口；
    - 截图核对低挡墙沿人行道的观感。
- P2-1 之后仍落差 > 0.6 m 的路缘（P0-3 的 `face-wall`）：外侧 `d` 范围内有空地就由 P2-1 的坡接上；放不下坡（离建筑、水、别的路太近）的交给 `edge_structures`：把挡墙阈值从 2.5 m 降到 0.6 m（`pipeline/fixes/zz-edge-structures.json` 的参数），墙顶比人行道高 0.35 m 做护栏，材质用石砌（`look/` 加一种），不再靠竖裙。
- 验收：`face-wall` ≤ 50 条（逐条看截图）；`closed-by-structure` 增加属于预期。

**P2-4 小路贴地（解决"小路是个平面悬空"）**
- 范围：非 roadbed 的 kind 5（非机动车道）、kind 6、以及 OSM `highway=service/footway/path/track/living_street` 生成的车行道路径，且 20 m 内没有桥端/立交引道。
- 管线算出这些路径的编号，写进街道列表新段 29 `drapePaths`（`[段号, 路径序号]`），`street-worker.ts` 对这些路径取 `ground + 0.02`（按 2 m 窗口平滑）而不是 `max(样条, 地面)`；与相邻主路的接口 3 m 内线性过渡到主路高度。formatVersion +1。
- `road_terrain_grade` 的街面高度同步用新规则（否则会把地面抬到旧的样条高度）。
- 验收：C `edge-gap`、B `roadctrl-over-terrain` 在小路上 → 0；交通车辆在这些路上的支撑（`carSupportAt`）走一遍 `verify:ride`。

**P2-5 路下地面压低（`street-below-terrain` 25、`terrain-through` 29）—— 已实现（下沉路段）**
- `road_terrain_grade.Grade.press`：对街道第 11 段（下沉路段）的路面像素，按客户端同一公式（`lower_height`）算出画出的路面高度，盖住路面的地面压到路面下 `pressDepth`（5 cm）；覆盖超过 `pressMax`（1.5 m）的视为有顶的地下通道，不动。地面上普通路面的顶点钉住不动。开发包压低 364 个样点。
- 没有下沉段的普通路面本来就画在 `max(样条, 地面)`，地面穿不出来；剩下的 `terrain-through` 在 95_46 等块，是桥端/立交附近的个别情况，见进度。
- 规则：每个路面像素及外扩 0.3 m 内，画出的地面 ≤ 路面 − 0.05 m（与 `walkGroundHeights` 的 `GROUND_UNDER_STREET` 一致）。只压不抬，写段 3/11。放在 P2-1 同一个步骤里做（同一套网格和沉降循环）。
- 验收：这两个归因 → 0。

**P2-6 块缝（A）—— 已实现（`yy-street-seams`）**
- 实测相邻块共享边上的道路控制网格本来就一致（最大差 1 mm），台阶来自**有路却没有道路控制网格**的旧归档块（路面贴地画），和隔壁按样条画的块在边上差 0.1–0.7 m。
- `pipeline/street_seams.py`（修补 `yy-street-seams`，排在 `z-road-terrain-grade` 之前）给这类块补一张网格：共享节点取邻块的值，其余节点放在本块地面下 0.5 m，路面在块边与邻块同高同坡、8–16 m 内回到贴地。开发包补了 63 块。单测：`pipeline/test_street_seams.py`。
- 下面原来的方案保留作参考。
- 新修补 `zzz-0-seams`（排在 P1 前）：相邻块共享边上的道路控制面按两侧求值的平均重解边界两列控制点，使两侧在边上取值一致；干地边样点两侧取同一值（已有规则沿用）。
- 排除开发包边界的假缝（96_43/96_46 的 153 m 是开发包外的空块，全城包上不会出现）。
- 验收：A `street-step`、`ground-crack` → 0。

---

### P3 水系（解决"水比路矮很多、截面丑"）

**现状（已做 P3-3 的城市堤岸部分）**：
- 开发包剖面实测：漓江（水位约 144 m）岸边路面高出水面中位数 6.9 m，与真实堤岸相当；城中湖面（147–151 m）高出 5–6 m，偏大但没有可靠的水位数据，P3-1 未做。
- "截面丑"的主因是岸本身：路面到河床之间只有一两块 4 m 地面三角形的碎石陡坡，岸线沿网格锯齿，没有岸墙和护栏；窄河道（1–2 个格点宽）是 7 m 深的 V 形沟。
- `zzz-water-quays`（`pipeline/water_quays.py`，碰撞第 11 项）在临街高岸立石砌护岸：
  - 范围：岸顶比水面高 ≥ 1.5 m、距画出的路面 15 m 内。
  - 墙体：厚 0.6 m，从水面下 1.5 m 到岸顶以上 0.9 m。
  - 走线：沿网格对角线的锯齿岸取外角拉直，凹口铺平台；路面画到岸外时，墙外移到路边。
  - 桥头：桥头边的岸照样立墙，桥面 2 m 内的墙作桥台，墙顶压到桥面下 0.3 m（不低于岸顶），桥下的岸顶格点都是墙的折点；桥面 8 m 内不加深河床，桥头落地的地面不动。
  - 直段不跨块边界（每块只存、只画自己的墙），连续岸段 < 4 m 不建。
  - 路面压到岸坡上：外移 2.5 m 仍让不开路面时，墙立在岸坡容得下的最外处，墙顶压到路面下 5 cm，路面盖在墙上。
  - 路面画到水面上：沿所有路面的并集外缘立沿街护岸，墙在路面外侧，带 0.9 m 护栏；墙顶按客户端画出的路面高度取（车站道路过渡带同样混合）。
  - 只重跑部分地块（`water_quays.py WORLD 块名,…`）：写入所选块和一圈邻块的河床与护岸，再外一圈只读作参照，所以邻块护岸依赖的更远街道也在；参照块连同它与写入范围共用的格点都不写，块缝统一和总览图也不例外（`Grade.write_domain`）。
  - 河床：墙前加深，使岸顶三角形露出水面的部分 ≤ 0.5 m。
  - 开发包：约 21.5 km 墙、20,340 个三角形、115 块。桥头护岸使 D 从 287 降到 175，其余各类不变（同一底包、同一口径）。
  - 压路岸坡和沿街护岸：开发包墙长 22.8 km、22,266 个三角形。审计同时修正：拉直的护岸斜切过岸线格点时、路面伸到水面上时，原来找不到墙。同一新口径下 D 从 160 降到 121（口径修正本身让旧包从 175 降到 160），B 49 → 48，L 433 → 434（块 100_40 约 x −1174、z 269，一处 7 m 地标边缝，未核对），其余不变。
  - 当时剩余 D 121，其中最多的是比岸地高约 6 m 的临水小路（块 104_39），已由 P3-4 填堤处理。
  - 阳桥河道：块 100_40、101_40 的河道只在客户端挖开（`openYangqiaoChannel`，C 类），护岸步骤原来看不到那里有水。现在 `water_quays.py` 读 `pipeline/data/landmarks/yangqiao-channel.json`，把切口后低于河道水位的格点当作水面立墙；河道本身和那里的河床都不写（河床由客户端挖，按桥头处理）。
- **P3-4 临水路面填堤**（`zzz-shore-embank`，`pipeline/shore_embank.py`）：
  - 问题：`z-road-terrain-grade` 把比 4 m 内所有地面高出 3 m 以上的路面当作没有桥墩的高架，不抬地。江边这类路大多站在 DEM 里没有的防洪堤上，例如解放桥西岸的临江小路（块 104_39，约 x −60…0、z −100…40）比 145 m 的岸地高 6 m，整条路像一张纸悬在岸上，护岸立在 9 m 外。
  - 规则：离水 `embankReach`（12 m）内、离桥面 `embankDeck`（20 m）以外、高出地面不到 `maxLift`（9 m）的路面像素也算贴地，按 `z-road-terrain-grade` 的同一参数和 `skip` 地点把旁边的地面抬到路面（路面不动）。只抬这些新算作贴地的路旁地面：其他路不重抬，因为 `zz-deck-end-refit` 等后续步骤可能有意压低过路边地面，整包重抬不是幂等的（开发包上会重抬 683 个格点）。抬高量累加进各块 `.grade`；重跑不改任何东西。
  - 临水一侧的新高岸由之后的 `zzz-water-quays` 立护岸。
  - 内陆一侧仍是一块 4 m 三角形的陡坡（堤身），没有做成梯形堤或挡墙。
- 开发包从头重放（同第 1 节流程，含 `zz-edge-structures` 重算）：阳桥河道护岸和临水填堤加入后 D 121 → 112（河道 119 → 112，填堤让解放桥西岸小路一带审计记录的开放格点从 20 个降到 7 个，但那里仍是同样的 3 条岸段），护岸 22.97 km；`zzz-shore-embank` 改 11 块、36 个格点（最高 8.5 m）。其余各类与上一轮相同（A 14、B 48、C 23、E 17、F 5、T 1,105、L 434）。
- 剩余 D 112（按开放格点归因）：无路的天然陡岸约 42 个格点（离路超过 15 m，护岸不管）、有墙但没盖满整段约 36、紧贴桥面墙放不下约 23、路面在坡上且离水 10 m 以上的湖岸（如块 97_40 约 x −1748、z 280，多为草坡，是否算问题待定）约 40。
- 审计同步：D 的竖墙只算水面以上部分，有结构竖面覆盖的岸段记 `closed-by-structure`；T 不再把湿格点（`z-water-banks` 垫缓的坡脚）算作平台。
- **仍需执行者**：
  - 浏览器截图核对护岸观感和石材颜色（本分支无法运行游戏）；
  - 下水台阶（P3-3 第 1 型的"每 150–250 m 一处台阶"）；
  - 公园自然岸与低岸（第 2、3 型）；
  - 窄河道 V 形沟；
  - 花桥东侧（块 106_40，约 x 426、z 357）护岸墙顶与地标铺装之间有 1 处 2 m 长的地标边缝（L 类，高差 11 m），桥头护岸加入后出现，需对照地标模型处理；
  - P3-1 水位、P3-2 河床；
  - 剩余 D 见第 1 节进度。

**P3-1 水位核对**
- 新数据 `pipeline/data/water-levels.json`：按水体（漓江、桃花江、小东江、榕湖、杉湖、桂湖、木龙湖等，按 OSM id）给出常水位与依据（实拍、DEM、OSM `ele`）。只在 DEM 中位数明显不合理的水体上改（例：城中湖泊岸顶到水面超过 2.5 m）。
- 改水位要同时改段 4 并重算岸线；不在开发包范围的水体在全城包上核。
- 验收：每个改过的水体附实拍对比（`photo-match`）。

**P3-2 河床按离岸距离成坡**
- 把"水下至少比水面低 2 m"换成：离岸 `s` m 处深度 `min(maxDepth, shelf + k·s)`，默认 `shelf 0.3`、到 6 m 外 2 m，只改湿格点的段 3/11。`look/water.ts` 的 `chunkWater` 按深度插值裁岸线，河床平缓上升后岸线自然变成斜线，不再是 4 m 台阶。
- 注意游泳、拒水判定用"段 4 − 段 3 > 0.5 m"（见分块格式），浅岸带会变成可走：确认 游泳 的入水/上岸逻辑与 `verify:walk` 的拒水用例。
- 验收：P0-3 的 `bank-staircase` 下降 ≥ 80%；`verify:walk` 拒水用例通过。

**P3-3 岸段分型与护岸几何**
- 把每段岸线（`water_banks` 已有的岸段检测）分三型：
  1. **城市堤岸**（临路，路面 − 水面 > 2 m，或已登记堤岸 `registered-embankment`）：生成石砌护岸，从河床下 0.3 m 立到人行道高度，墙顶护栏 0.9 m；路与墙之间地面抬平做滨水步道；每 150–250 m 一处下到水边的台阶（复用 `deck_stairs.py` 的直楼梯生成）。
  2. **公园自然岸**：1:2 草坡到水面，水边 0.3 m 浅滩。
  3. **低岸**（< 0.6 m）：石质路缘收边。
- 几何放碰撞 JSON 第 10 项（与 `edge_structures` 同一格式，加一个类型位区分材质），或新增第 11 项；按 分块格式 规则 formatVersion +1。
- 验收：D `vertical-wall` → 0（设计挡墙计入 `closed-by-structure`）；D `high-bank`、`registered-embankment` 的岸段都被城市堤岸覆盖；截图：滨江路、榕湖北路、杉湖、桃花江各 1 张前后对比。

---

### P4 桥头（解决"桥面与周围没衔接"）

- **已做**：`zzz-settle-deck-ends` 用 `zz-deck-end-refit` 同一模块、同一参数，在所有改地面、改路边结构、补无数据格点的步骤之后再落一次桥端（开发包又接上 43 个桥端，E 22 → 17）。下面其余各条仍需执行者完成。

- 冻结区剩余 `deck-not-refit-frozen`（main 后 20 条）：查明 `zz-deck-end-refit` 为什么跳过（多半是侧边判定或落点不在 0.6 m 内），扩规则而不是加新修补。
- 车行立交桥端高差 > 2.5 m（`deck_end_refit` 现在只报告）：引道路面与桥端联合调整，在管线里把桥端外 30–60 m 的道路控制点按 ≤ 6% 坡度拉到桥端高度（同时 P2-1 的坡会把两侧地面接上），引道两侧放挡墙（P2-3）。
- 桥台：桥端下方加翼墙/桥台（`edge_structures` 的桥墩逻辑扩展），桥面跨度 > 25 m 且下方无支撑的补桥墩。
- 栏杆连续：桥面栏杆与引道护栏首尾相接（`road-barriers.ts` 读的是管线数据，检查断点）。
- 验收：E → 0（水上端头除外）；`node scripts/verify-street-crossing.mjs --route all` 通过；`verify:walk` 桥用例通过。

---

### P5 碰撞与"掉进地里"（F）

- P1–P4 改了地面、建筑、小路取高后，F 类会变。重跑 F，按 衔接审计「碰撞与路面对齐的规则」逐条对：`walkGroundHeights`（P2-2 后的 4 m 网格）、`filterBridgeOverRoad`、`supportAt`、车辆支撑。
- 新增步行路线：`verify-street-crossing.mjs` 加一个 `--route hotspots`，从 hotspots 表里取 30 个路面/桥头热点，每点沿路面走 60 m。
- 验收：F → 0；`verify:walk`、`verify:ride`、`verify-street-crossing --route all` 全过。

---

### P6 收尾：顺序、门禁、文档

- **步骤顺序**（文件名排序即执行顺序）：`yy-street-seams`（P2-6）→ 现有 `z-road-terrain-grade`（改为 P2-1 规则，含 P2-5）→ `z-water-banks`（P3-2/P3-3）→ `zz-*`（桥端、挡墙、删桥面）→ `zzz-ground-nodata` → `zzz-regrade` → `zzz-shore-embank`（P3-4）→ `zzz-settle-deck-ends` → `zzz-water-quays` → `zzzz-1-building-seat` → `zzzz-2-building-clearance` → `zzzz-2b-wall-foot`（P1d）→ `zzzz-3-storefront-reground`。P1 之后**不允许再有改地面或改路面的步骤**（唯一例外是 P1d：只压墙脚外、离路面和地标都有距离的地面，专为落座后的楼而设）；以后新增此类步骤必须排在 `zzzz-1` 之前，或者自己处理建筑（照 `block_lifts`）。把这条写进 地标和街道生成约定「世界数据修补」。
- **门禁**：新增 `npm run audit:foundation`，依次跑 `audit:connectivity` 和 `audit:buildings`，合并成一份报告，`--baseline` 时任何类、子类、归因上升即退出 1。全城包上的跑法和基线数写进 衔接审计「验收」。发布流水线（私有仓库）在发新包前跑一次（维护者）。
- **文档**：`audit-connectivity.md`（G、T、`face-wall`、`bank-staircase`）、`chunk-format.md`（段 29、第 10/11 项类型位、4 m 地面、formatVersion 表）、`landmark-pipeline.md`（步骤顺序规则）、`world-pack.md`（如有新步骤）、本文状态改"现行"或"记录"，`npm run docs:check` 无报错。

### P7 长期：统一高程求解（需原始数据，维护者）

P1–P6 是在已发布包上修，能解决观感但保留了"单值样条 + 叠加修补"的底子。下次需要重烘全城时，把这些规则搬进 `pipeline/world.py` 本体：
- 道路高程按 OSM `layer`/`bridge`/`tunnel` 分层求解（每层一个连通路网），不再用全城单值样条；
- 地面作为带约束的最小二乘：街面、建筑落座平台、水位、桥台为硬约束，坡度上限为软约束，近路 2 m 网格；
- 建筑烘焙时就按门前街面定底面、按最终路面裁轮廓；
- 水体带岸段分型和护岸几何。
重烘后 P1–P6 的修补应当在新包上变成空操作（审计结果不变），可以从步骤里移除。

---

## 6. PR 拆分（建议一个 issue 一个 PR）

| 序 | PR | 阶段 | 依赖 | 主要文件 | 格式版本 |
|---|---|---|---|---|---|
| 1 | 修补步骤健壮性 + UTF-8 | P0-1 | — | `pipeline/block_lifts.py`、`fixes.py` 等 | 否 |
| 2 | 建筑审计接入门禁 | P0-2 | 1 | `package.json`、`pipeline/audit_buildings.py`、`docs/audit-connectivity.md` | 否 |
| 3 | 收紧收口口径 + T 类 + 岸线台阶指标 + 截图脚本 | P0-3/P0-4 | 2 | `scripts/audit-connectivity/`、`scripts/foundation-shots.mjs` | 否 |
| 4 | 抬地改坡 + 路下压地 | P2-1/P2-5 | 3 | `pipeline/road_terrain_grade.py`、`pipeline/regrade.py`、`fixes/zzz-regrade.json`（**已实现**） | 与 5 同发 |
| 5 | 客户端 4 m 地面 | P2-2 | 4 | `web/src/world.ts`、`lib/world-format.json`（**已实现**，11） | +1 |
| 6 | 块缝 | P2-6 | 3 | `pipeline/street_seams.py`、`fixes/yy-street-seams.json`（**已实现**） | 否 |
| 7 | 建筑落座 | P1 | 4、6 | `pipeline/building_seat.py`、`fixes/zzzz-1-building-seat.json`、`web/src/city-upgrade/seat.ts`（**本分支已实现第一版**） | 是（10） |
| 7b | 店面重落地 | P1c | 7、8 | `pipeline/storefront_reground.py`、`scripts/city-upgrade/ground-storefronts.ts`（`--seat-out`）、`seat-tables.ts`、`seat.ts`（`drop`）（**已实现**） | 否 |
| 8 | 建筑与路面冲突 | P1b | 7 | `pipeline/building_clearance.py`、`fixes/zzzz-2-building-clearance.json`（**已实现**）、`fixes/building-arcades.json` | 否 |
| 9 | 竖墙换坡/挡墙 | P2-3 | 4 | `pipeline/edge_structures.py`、`fixes/zz-edge-structures.json`、`web/src/look/` | 否 |
| 10 | 小路贴地 | P2-4 | 4 | `pipeline/`（新段 29）、`web/src/street-worker.ts`、`road_terrain_grade.py` | +1 |
| 11 | 水位与河床 | P3-1/P3-2 | 3 | `pipeline/water_banks.py`、`pipeline/data/water-levels.json` | 否 |
| 12 | 护岸分型与几何 | P3-3 | 11 | `pipeline/water_quays.py`、`fixes/zzz-water-quays.json`、`web/src/world.ts`、`web/src/look/bridge.ts`（城市堤岸**已实现**，随 11 发） | +1 |
| 13 | 桥头与引道 | P4 | 4、9 | `pipeline/deck_end_refit.py`、`edge_structures.py`（二次落地 `zzz-settle-deck-ends` **已实现**） | 否 |
| 14 | 碰撞对齐与步行路线 | P5 | 7–13 | `web/src/walk/`、`scripts/verify-street-crossing.mjs` | 否 |
| 15 | 门禁与文档收尾 | P6 | 全部 | `package.json`、`docs/` | 否 |

格式版本 +1 的 PR（5、10、12）按 分块格式 · 什么时候加版本 处理，可以合并成同一次版本号提升。

## 7. 执行者须知

- **先读**：`AGENTS.md`、衔接审计、分块格式、世界包、地标和街道生成约定「世界数据修补」。
- **每个修补步骤**必须确定性、可重入（对已处理的包再跑一次哈希不变）、只改自己负责的块，写 manifest 用原写法（见世界包文档）。
- **冻结区**只能通过 `pipeline/fixes/` 改；`ANCHORED` 的 `block-lifts`、`bridge-landings` 不能改数据文件，要新起文件。
- **验证循环**（开发包，2 核约 15 分钟一轮）：
  ```sh
  npm run world:dev                                   # 或 WORLD_DEV_ARCHIVE=<本地 tar.gz> node scripts/world-dev.mjs
  cp -r public/world ../w && uv run --locked python pipeline/fixes.py apply ../w
  npm run audit:connectivity -- ../w --out ../a --jobs 2
  uv run --locked python pipeline/audit_buildings.py ../w --out ../g --jobs 2
  ```
  局部调试用 `--tiles`、`--box`、`--probe x,z`。
- **Windows**：设 `PYTHONUTF8=1`（P0-1 修完后可去掉）；uv 自带的 Python 若报 *Missing expected target directory*，设 `UV_PYTHON_INSTALL_DIR` 到项目外的可写目录再 `uv python install 3.13`。
- **全城包**（4,091 块，私有仓库 `idoknow/guilinol-ops`，有访问权限的账号用 `gh release download` 下载）：
  - **全城现状基线**：最新的 `world-<sha12>` 发布（已含 main 的全部修补），直接跑两个审计。
  - **验证新规则**：已发布的包烘焙过旧规则，已执行的修补会按 `bakedFixes` 跳过，改了规则不能在它上面重跑。下载锚点包（当前 `world-af68aa42c802`，以 世界包 为准），复制一份后按 `pipeline/world-steps/` 编号顺序重放全部步骤（至少 `0001` 和 `0002`，即 `world_format.py` 与 `fixes.py apply`），再跑两个审计与全城基线比较。
  - 开发包不含任何 `z-*`/`zz-*` 修补，日常迭代直接在开发包副本上 `fixes.py apply` 即可；每个阶段结束时必须在全城重放结果上验收，数字以全城为准。2 核机器上全城衔接审计约 1–1.5 h、建筑审计约 11 min、重放修补数小时，用后台运行。
- **锚点与 `bakedFixes` 的歧义**：
  - `docs/landmark-pipeline.md` 只把 `block-lifts`、`bridge-landings` 列为 `ANCHORED`，但 `pipeline/world-steps/0005-edge-structures.json` 的说明称 `zz-edge-structures` 已在锚点包的 `bakedFixes` 里。
  - 动 P2/P4 任何改规则的步骤前，先下载锚点包核对 `manifest.json` 的 `bakedFixes`。已烘焙的步骤改规则不会生效，要新起文件名。
- **孤儿顶点**：旧归档块（开发包 41 块）里，部件之间夹着不属于任何部件的顶点。管线（`building_seat.vertex_ranges`）和客户端（`web/src/roof-cap.ts`）都按"向前搜索屋面"定位部件。以后任何按部件切顶点的代码都要用这两个函数之一，不要按"屋面顶点数 + 4 × 有效边数"硬切。
- **新修补与落座的顺序**：落座、裁剪、店面重落地是 `zzzz-1/2/3-…`，之后不能再有改地面、路面、桥面的步骤。新增此类步骤时，文件名排在 `zzzz-` 之前；它们都会被落座看到，所以不必自己处理建筑。
- **`seat` 表**（manifest `seat`、`seat/<i>_<j>.json`，见分块格式）：
  - 只描述城建分片的修正，仓库里的 `public/city-upgrade/shards` 不改。
  - 以后重新生成分片（`ground-storefronts.ts` 写模式等）后，`seat` 表要从锚点包重放全部修补重新生成：已落座的包上落座步骤直接返回 `already seated`，店面重落地也跳过已有 `reground` 的包，不会重写旧表。表里"旧值"对不上的条目会被客户端自动忽略，不会叠加两次。
- **不要**为了让审计数字下降去扩大"不计入"的范围；口径只能收紧（P0-3），放宽要在 PR 里单独说明理由。
- PR 描述写：改了什么、前后审计数字（开发包 + 全城包）、≤ 3 张前后截图、更新了哪些文档。

## 8. 验收（整体完成标准）

在全城包上，以 P0-4 的基线为准：

| 指标 | 目标 |
|---|---|
| A 地面缺块 / 块缝 | 0 |
| B 路面高于地形（含 `face-wall` > 0.6 m） | `cliff-open` ≤ 20、`face-wall` ≤ 50，逐条有截图说明 |
| C 小路悬空 / 地形穿出 | 0 |
| D 水岸 | `vertical-wall` 0；`high-bank` 全部由设计护岸覆盖；`bank-staircase` 下降 ≥ 80% |
| E 桥头 | 0（水上端头除外） |
| F 掉进地里 | 0 |
| G 建筑 | `sunk` ≤ 3%、墙脚被埋 > 3 m 仅登记例外；`street-above-base` 0；`floating` ≤ 20；`on-road` 0；`on-sidewalk` 仅登记骑楼 |
| T 抬地平台 | 0 |
| 回归 | `verify:walk`、`verify:ride`、`verify:flight`、`verify-street-crossing --route all`、`audit:storefronts`、`test:unit`、`test:fixes`、`test:world-format` 通过；`npm run perf` 附与 main 对比 |

```sh
npm run audit:foundation -- <全城 world 目录> --baseline <P0-4 基线>/report.json --out audit-final
```
