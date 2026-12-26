# 地标和街道生成约定

> 状态：现行
> 负责范围：地标 GLB 生成、打包、配置字段、承重底面审计，以及世界数据修补（`pipeline/fixes/`）的格式与迁移规则
> 代码入口：`pipeline/landmarks.json`、`pipeline/landmarks/`、`pipeline/pack_landmarks.py`、`pipeline/audit_grounding.py`、`pipeline/fixes.py`、`pipeline/fixes/`、`pipeline/verge_notches.py`、`pipeline/legacy_hidden_parts.py`、`pipeline/yueya_slope.py`、`pipeline/qixing_bridge_landings.py`、`pipeline/ground_nodata.py`、`pipeline/world-steps/0002-fixes.json`、`web/src/baked-fixes.ts`
> 最后核对：2026-12-12

`pipeline/landmarks.json` 管运行时资源，`pipeline/landmark-refs.json` 只管照片参考。`anchor` 使用 `[经度,纬度]` 或 `node/123`、`way/123`、`relation/123`；模型本地坐标 x 向东、y 向上、z 向南，单位米，原点落在地面。`rotation` 单位度，绕 y 轴。`replace` 接受 Overture UUID / OSM 要素键数组，或 `{"polygon":[[经度,纬度],…]}`。`replacePolygons` 是额外的经纬度环，用来清掉模型实际占住、但对应 OSM 面比模型大的房子。线状的桥写进 `replace` 后不再生成程序化桥面。`flatten` 为 `{"polygon":[…],"elevation":绝对高程米}`。

每个生成脚本 `pipeline/landmarks/<id>.py` 接收一个临时输出目录，把未压缩 `<id>.glb`（内嵌图片）和源 PNG 写进去。安装**原生** meshoptimizer gltfpack v1.0（含 BasisU；不是 npm 的 wasm 版），放入 PATH 或设置 `GLTFPACK` 后运行 `npm run landmarks`。生成的 GLB 和同名 JSON 包围球/LOD 元数据一起提交。命名 `lod0` / `lod1` / `lod2` 的节点分别在近、中、远距离显示；没有相应层级时隐藏。`collision: mesh` 读取 `collision*` 子树，`box` 用世界包围盒，`none` 无碰撞。非商街/办公类园林地标（如 `qixing_kit.py` 生成的七星公园三套地标）的基础材质应避开 `*_atlas`、`*_surfaces`、`*_pave` 后缀，以免夜间着色器 `landmarkNight` 将深青灰瓦顶误判为办公楼玻璃窗格；需要夜间发光的牌匾/灯笼另分 `*_lit` 批次并复用同一张 KTX2 图集。

招牌文字会生成几何面（园林木石匾额亦可在共享程序化图集中绘制，需保持槽位矩形严格互斥并具备 CJK 字库回退）。构建使用 Noto Sans CJK Bold 2.004；系统没有对应版本时会从字体项目下载到 `.world-cache/fonts/` 并核对 SHA-256。离线构建可预置同版本文件。

`uv run python pipeline/refresh_osm.py` 从原始交接查询扩充街道节点，可传 `--endpoint`。仅在结果完整且为 2026-11 快照时替换 `raw/osm-2026-11.json`；没有新文件时可用交接底图构建。`npm run world` 写出逐路段 `street-report.json`，标明 `width`、`lanes`、`frontage` 和估算来源。GL04 街道段追加可选的第 4 项：信号灯杆位置，单位同灯位。

`web/src/look/tiles.ts` 控制近景贴图开关、距离与各类平铺米数；白色 KTX2 为乘色占位。`npm run verify:walk` 默认快速版，固定步长运行真实角色控制器。长路线、逐帧检查和原有截图改用 `npm run verify:walk:full`。`npm run test:underpass` 校验民主路箱涵与桂林站上海路/翠竹路下穿路（含轨段切分、桥底嵌墙、零道砟侵入与净空元数据；其中无世界包用例亦随 `npm run test:unit` 在 CI 执行）。`CHROMIUM=/usr/bin/chromium node scripts/street-views.mjs` 重拍街景。

## 承重底面审计

跨平台复验时，两台机器使用同一提交、同一份 OSM、DEM 和 Overture 数据以及 `uv.lock`。在干净检出中运行 `npm run world`，比较 `public/world/manifest.json` 的 `terrainSha256`。摘要依次覆盖全分辨率地形、水位和下层地面三个小端 int16 网格，单位为分米。随后直接运行 `npm run audit:grounding` 即可检验提交中的 GLB。

先运行 `npm run world` 和 `npm run landmarks`，再用 `npm run audit:grounding` 检查发布用的 LOD0。输出在 `captures/grounding/`，包括每个地标的热力图和列出失败坐标的 `grounding.json`。`npm run audit:landmarks -- --strict` 和全量 QA 同时执行平面配准与承重审计。

采样器在地标旋转和平移后读取 GL04 岸线、湖床与渲染地形三角形，并计入 PK02 山体。审计先按网格连接、接触或相交的三角面识别构件，再检查最低点处于构件底部 0.50 m 范围内的连通块。对块底部 0.025 m 范围内的顶点，逐点计算与支撑面的高差，陆上允许 −0.30 至 +0.15 m。悬空的独立网格仍会列入结果，需要结合实际构造复核。报告中的 local 是 GLB 本地米制坐标。

桥头另测可步行面与对应接头，高差允许 0.30 m。已登记的水中桥墩须从湖床连续穿过水线。榕湖岛岸、六角亭台基、岸栏柱脚另有逐点检查，以免斜坡上的较高柱脚漏检。浮船按其设计吃水检查，报告的 floatingCraft 记录位置、半径、吃水与原因。

薄窗板或招牌与背墙的每个顶点投影均重合时，底部 0.50 m 内的饰面按贴墙距离复核，报告记录背墙编号和实测间隙。背墙继续接受基础检查。东西巷全域使用同一套承重及挂墙判定。

运行时由 `web/src/landmarks.ts` 按与地标包围球的距离决定加载和卸载。在 iOS 触发贴图预算后，普通地标与带 `farRadius` 的地标均使用较小范围，近处碰撞支撑仍可优先加载。阈值和线上复核口径见[性能预算](perf-budget.md)第 5 节。

## 世界数据修补（`pipeline/fixes/`）

世界数据的缺陷（桥头悬空、街块下沉、路沿把车道挤窄、行道树太密等）在管线里修，烘焙进世界包，不在客户端加载后再补。每一类修补是一个数据文件加一个处理步骤：

- 数据文件 `pipeline/fixes/<名字>.json`：要修哪些地方、参数是多少。非程序员和标注工具（IDOK-932）只改这里。
- 处理步骤 `pipeline/<模块>.py`：读数据文件、改世界目录里的分块。模块导出 `apply(world: Path, fix: dict) -> str`，只改它负责的分块文件和清单里这些分块的 `bytes`，其余字节保持不变。改地面的步骤（经 `road_terrain_grade.Grade.write()` 写盘）另外同步概览高度图（清单 `overview` 的 `heights`、`underlay` 及其 `bytes`），让远景地面和兜底碰撞与分块一致。
- 执行顺序：按数据文件名排序。各类修补互相独立；确需在另一类之后执行的，起一个排在它后面的名字。没有单独的登记表，并行的修补 PR 不会互相冲突。

```sh
uv run --locked python pipeline/fixes.py check                 # 校验全部数据文件
uv run --locked python pipeline/fixes.py list                  # 列出修补、地点和 issue
uv run --locked python pipeline/fixes.py apply WORLD_DIR       # 按文件名顺序全部执行
uv run --locked python pipeline/fixes.py apply WORLD_DIR --only bridge-landings
npm run test:fixes                                             # check + 格式单元测试
```

`apply` 每执行完一类，就把名字追加到清单的 `bakedFixes`（见[分块格式](chunk-format.md)）。已登记的修补再次执行会跳过，同一个包不会被修两次。

`apply` 在执行每一类修补之前，先用 `fixes.check_paths` 核对清单里每个文件路径（各块的 `file`、`grade`、`grass`，以及概览、地标等资源的 `file`）都在世界目录里：绝对路径、含 `..` 或经符号链接越出世界目录的，整个包拒绝处理，什么都不写。经 `road_terrain_grade.Grade` 改地面的步骤直接运行时也做同样的核对。

街道 worker 里的补丁按 worker 的执行顺序迁，数据文件名用 `worker-<序号>-<名字>`，保证排在其他修补之后、彼此按序执行。这些修补共用处理步骤 `street_repair.py`：它调 Node（≥ 22.6）通过 `street_repair.mjs` 直接运行客户端原来的 TypeScript（如 `repairStreetPaths`、`findCornerPits`、`openSideRoadMouths`、`openVergePinches`、`isOuterOsmanthus`、`lizeMedian`；不需要 `node_modules`，JSON 和不带扩展名的导入由 `street_repair.mjs` 自己解析），不另写一份 Python，烘焙结果与 worker 原来算的逐字节相同。

线上世界包由世界步骤 `pipeline/world-steps/0002-fixes.json` 自动执行 `fixes.py apply {world}`（构建方式见 IDOK-933 的世界包文档）。锚点包 `af68aa42c802` 已含 `block-lifts`、`bridge-landings`（`fixes.py` 的 `ANCHORED`）：不带 `--only` 时只记入 `bakedFixes`，不重跑；新加的修补（包括无 `raw/` 依赖、直接读写分块内段 10 桥面与修补三角的 `qixing-bridge-landings`，执行前会校验分块路径不越出 `world` 目录）都会真正执行。新增一类修补只需加数据文件和处理步骤，不用再登记世界步骤。`block-lifts` 属锚点包，往它的 `places` 里再加地点不会被执行；新的抬地块单列一个数据文件（`step` 仍填 `block_lifts`，如 `block-lifts-central-square`，IDOK-1023）。

局部包允许缺少某个地点。B 类步骤先按地点声明的块和几何范围检查覆盖，几何范围保留一块宽的邻域供路肩、样条和桥端使用。完全不在包内的步骤打印 `skipped (not in pack)` 并登记已检查。逐块修补跳过清单未收录的目标块，清单声明存在而磁盘缺失的块仍报错。`block_lifts` 的空范围直接跳过。管线文本、JSON 和文本子进程显式使用 UTF-8，写文件保持 LF，Windows 上未启用 UTF-8 模式时 `fixes.py` 会给出提示。验收使用 `npm run test:fixes`，其中包含关闭 UTF-8 模式的读写回归。

`zzz-ground-nodata`（IDOK-1214、IDOK-1242）回填冻结归档残留的 DEM 无数据格点，当前判定低于 50 m，以周围有效样点做调和插值。被抬格步骤 nudged 到 50 m 以上的残留无数据格点（如 114_11 台地上一格 91.7 m 的 65 m 深坑）绝对阈值漏掉，故在已有无数据洞的块内再把比所有有效八邻格都低 20 m 的干格点一并回填（只抬不降，无洞的干净块不碰）。地形或底图任一有无数据格点的块都会回填。是否深坑一律按含邻块的窗口判断（跨接缝延续的山谷不算深坑）；接缝上的样点两块各存一份，判断时用本块自己那份（本块那份是无数据时用邻块的，回填后两份一致）。回填后在填好的窗口里再判一遍：块边格点原先有效邻格不足 3 个、旁边的洞填好后才成了孤立深坑的，下一轮一并抬起（最多 4 轮）；复核仍有低于 50 m 或深坑的格点就报错、不写盘。此步骤已烘入 `world-1b571597c4e0`，从锚点重放时也需执行。

地基修复（[地基修复方案](foundation-repair.md) P2、P3、P4、P5-L）在这些步骤上另有这些步骤：
- `yy-street-seams`（`pipeline/street_seams.py`）排在 `z-road-terrain-grade` 之前，给旧归档里有路却没有道路控制网格（街道第 5 段）的块补一张，块边上与邻块同高同坡，消除块缝路面台阶；
- `z-road-terrain-grade` 把有道路控制网格、没有铁路路堑的干地块改成 4 m 地面网格（manifest 块条目 `mesh: 4`，见[分块格式](chunk-format.md)），抬地只到路边约 5 m；随后把下沉路段（街道第 11 段）下面盖住路面的地面压到路面下 5 cm；
- `zzz-regrade`（`pipeline/regrade.py`）给已按旧 8 m 规则抬过地的包（发布用的锚点包含 `z-road-terrain-grade`、`z-water-banks`）补上新规则：找出有 `grade`、没有 `mesh` 的干地路块，按 `.grade` 记录的抬高量减回原地面，再按当前规则重新抬地、压地和重抬岸坡；从头重放的包没有这类块，本步骤不改任何东西；
- `zzz-shore-embank`（`pipeline/shore_embank.py`）把离水 12 m 内、离桥面 20 m 以外、比岸地高出 3–9 m 的路面下的地面填成堤岸：`z-road-terrain-grade` 把这类路当作没有桥墩的高架不抬地，江边的路其实站在 DEM 里没有的防洪堤上。它按 `z-road-terrain-grade` 的参数和 `skip` 地点只抬这些路旁的地面，其他路不重抬，抬高量累加进 `.grade`；临水一侧由 `zzz-water-quays` 立护岸；
- `zzz-seam-sunken`（`pipeline/seam_sunken.py`）处理下沉路斜穿块缝：干地块的块边只按 32 m 节点插值画，`z-road-terrain-grade` 压不到它，块边地面会盖住下沉路。两侧都是 4 m 网格、离下沉路 4 m 内的块边在两块的块条目里标 `fineEdges`（见[分块格式](chunk-format.md)），首次标记时先把节点之间的格点设成原来画出的插值高度（树草跟随以它为基准，压地下限取它与原样本中较低的一个；任一侧有水、本来就逐点画的块边保持原样本），再按同一规则压下沉路下的地面（块角不动）；不记入 `.grade`。排在 `zzz-regrade` 之后、`zzz-settle-deck-ends` 之前；
- `zzz-settle-deck-ends` 用 `zz-deck-end-refit` 同一模块，在所有改地面、改路边结构的步骤之后再落一次桥端。两步都不让岸边 3 m 内的桥面降到水面上 0.3 m 以下，但顶点下是干地时可落到地面上：地面比水面高时不会低于水面，比水面低时最多到水面下 1 m（`bankBelow`，`deck_end_refit.lowered()`）；
- `zzz-water-bank-tops`（`pipeline/bank_tops.py`）把归档岸墙（街道列表第 2 段）的墙顶升到岸顶：岸墙沿水线走，墙顶原来逐个顶点从 4 m 地面网格的岸坡上取，相邻顶点上下跳动最多 7 m，栏杆画成一排 V 形。每个顶点取 4 m 内最高的地面（靠块边时读邻块的地面），沿岸 4 m 窗口取包络再平均，首尾相接的岸墙按环处理；比该段水线高出 10 m 以上的是墙后山坡，不取。单独一段的岸墙也照此处理。两块在块边相接的岸墙端点取两边较高的墙顶，块缝上不留台阶；退役段（第 8 个值为 1，客户端不画）原样保留，不参与平滑和块边端点。墙顶只升不降，只改顶和末端顶；目标只取决于地面、墙底和相接端点，重跑不改任何东西。排在 `zzz-shore-embank` 之后、`zzz-water-quays` 之前。
- `zzz-water-quays`（`pipeline/water_quays.py`）在临街高岸（岸顶比水面高 ≥ 1.5 m、距路面 15 m 内）和归档岸墙旁的高岸（距岸墙 6 m 内，本块或邻块）立石砌护岸，写碰撞 JSON 第 11 项，墙前河床加深（格式见[分块格式](chunk-format.md)）；它替代的归档岸墙段标为退役（第 8 个值 1，客户端不画、不碰撞）。阳桥河道（块 100_40、101_40）只在客户端挖开（C 类 `openYangqiaoChannel`），护岸步骤读 `pipeline/data/landmarks/yangqiao-channel.json` 把切口格点当作水面，照样立墙，但不写河道、不加深那里的河床。它排在所有改地面、改街道、改桥面的步骤之后、建筑落座之前；`zz-edge-structures` 重算第 10 项时保留第 11 项。
- `zzz-x-landmark-edges`（`pipeline/landmark_edges.py`）把地标铺装边旁的裸地面接到铺装高度：用衔接审计 L 类同一套判定（`audit-connectivity.mjs --paving`）取边外 1 m 是裸地面、没有竖面收口的边样点，逐块对样点所在地面三角形的顶点解带阻尼的最小二乘（边外地面等于铺装高，铺装格内地面不高于铺装 0.1 m），落差超过 2.5 m 的边不动；离可走路面 1.5 m 内、离桥面顶点 4 m 内、块边界和 `skip` 地点的顶点不动。只改画出的地面（段 11，段 3 高出时一起降）、概览高度、树和草，抬高不记入 `.grade`。排在 `zzz-water-quays` 之后、建筑落座之前。
- `zzz-y-rail-seams`（`pipeline/rail_seams.py`）合上铁路路堑过块缝的裂口：归档的路堑（碰撞第 6 项，网格顶点覆盖）按块烘焙，只有带铁轨的块压低了块边顶点。逐条比较相邻两块画出的块边，在裂开、且有路堑顶点的一段上取路堑顶点多的那块的边线，两块网格不同时这段取两端之间的直线，再给两块写路堑覆盖（块角改到所有共用它的块）。只改碰撞第 6 项；裂开处没有路堑的段只报告。排在 `zzz-x-landmark-edges` 之后、建筑落座之前。

`zzzz-1-building-seat`（`pipeline/building_seat.py`）把墙脚被埋、或低于门前街面的建筑整栋上下平移到不被埋的最低高度（临街楼夹在街面到街面 + 0.5 m），并在 manifest `seat` 与 `seat/` 写城建升级道具的高度修正（格式见[分块格式](chunk-format.md)）。选底面时计入后面墙脚下挖能挖掉的地面（`wall_foot.Reach`），挖后不留问题的坡地临街楼门口齐街，不再悬在街面上方。紧接着：
- `zzzz-2-building-clearance`（`pipeline/building_clearance.py`）把压在最终车行道、人行道上的部件裁掉或隐藏；轮廓伸到水上或压到岸坡上的部件也减去水的范围：有水格点按 8 邻接分成水体，部件轮廓（所有环）在某个水体范围内有一点的地面低于该点所在地面三角形上的水面（取三角形有水顶点的最高水位，不取整个水体的最高水位）时，减去该水体的范围（碰到其有水格点的地面三角形），否则客户端会把墙延伸到河床、画成站在水里的高塔；
- `zzzz-2b-wall-foot`（`pipeline/wall_foot.py`）把落座后仍埋住墙脚的地面压到楼底（离楼 6 m 内、离地标 2 m 以外，单个顶点超过 3.2 m 的不压；离路面 1.5 m 内的最低压到该路的控制高程，路贴着地面画、会跟着下来；车站道路（街道第 14 段，下面没有路径也算）画在自身高度的，最低压到该高度，低于控制高程或块没有控制网格时也一样；没有高度的车站铺装段按普通路处理；其他高度不跟地面走的路旁边不压），只改地面，排在店面重落地之前；
- `zzzz-3-storefront-reground`（`pipeline/storefront_reground.py`，需要 node）在落座后的地面上重算店面开间地坪。

这几步必须是最后改高程和建筑的步骤：以后新增改地面、路面、桥面的修补，文件名要排在 `zzzz-` 之前。`zzzz-2b-wall-foot` 是唯一例外：它在落座后只压墙脚外、离地标有距离的地面（路旁的只压到贴地路面的控制高程为止，路面跟着地面下来但不会悬空），不改建筑、街道和桥面数据，所以排在落座之后。算法、参数和验收数字见[地基修复方案](foundation-repair.md) P1、P1b、P1c、P1d、P1e。

客户端用 `web/src/baked-fixes.ts` 的 `bakedFix(名字)` 判断当前包是否已含某个修补（`world.ts` 读清单时调用 `setBakedFixes`）。街道几何 worker（`street-worker.ts`）有自己的一份模块状态：`street-loader.ts` 每次请求都带上 `baked`（`bakedFixList()`），worker 收到后调用 `setBakedFixes`，所以 worker 里的补丁同样用 `bakedFix(名字)` 判断。

### 数据文件格式

```json
{
  "fix": "bridge-landings",
  "class": "B",
  "step": "bridge_landings",
  "summary": "冻结旧城区块里桥头悬空的步行桥：两端落到步行面……",
  "crs": "lonlat",
  "params": {},
  "places": [
    {
      "id": "aiqingdao-west-south",
      "issue": "IDOK-1019",
      "note": "象山公园爱情岛西侧步行桥（南）……",
      "osm": "way/230580625",
      "tiles": ["101_42"],
      "geometry": {"type": "LineString", "coordinates": [[110.2981, 25.2702], [110.2983, 25.2705]]},
      "params": {"width": 3}
    }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `fix` | 是 | 等于文件名（不含 `.json`），小写单词用 `-` 连接 |
| `class` | 是 | `A`＝规则性修补（全城按同一规则处理，`places` 可为空，只放例外）；`B`＝按地点的手工数据（至少一个地点） |
| `step` | 是 | `pipeline/` 下处理步骤的模块名 |
| `summary` | 是 | 一句中文：修什么问题、修成什么样 |
| `crs` | 否 | 坐标系。`lonlat`（默认）＝ WGS84 `[经度,纬度]`；`world`＝世界米制 `[x,z]`，x 向东、z 向南，原点同 `pipeline/common.py`（25.280°N, 110.300°E）。手工标注用 `lonlat`；从世界包算出来的数据可用 `world` |
| `params` | 否 | 整类共用参数，键名和单位由处理步骤的文档字符串规定 |
| `places[].id` | 是 | 文件内唯一，小写单词用 `-` 连接，改名视同删除再新增 |
| `places[].issue` | 是 | 发现问题的 issue，如 `IDOK-1019` |
| `places[].note` | 是 | 中文说明：这里原来是什么样、为什么要修 |
| `places[].osm` | 二选一 | 目标要素 `node/…`、`way/…`、`relation/…` |
| `places[].geometry` | 二选一 | GeoJSON 几何（`Point`、`LineString`、`Polygon` 及其 `Multi*`），坐标按 `crs`，可带第三维高程（米） |
| `places[].tiles` | 否 | 涉及的分块，`"列_行"`，与分块文件名相同，便于查找和审核 |
| `places[].params` | 否 | 该地点的参数，覆盖整类的 `params` |

`fixes.py check` 拒绝未知字段、重复 `id`、经纬度写反或把米当经纬度的坐标。每个处理步骤在文档字符串里写清 `params` 的键、单位和默认值；步骤模块导出 `check(fix)` 时，`check` 也会调用它校验 `params`（如[世界编辑器](world-editor.md)产出的 `landmark-moves`、`map-marks`，没有改动时这两个文件不存在）。

### 现有修补

以 `pipeline/fixes/` 目录为准，用 `uv run --locked python pipeline/fixes.py list` 查看每类修补的说明、地点和 issue。本文不另列清单，避免并行的修补 PR 改同一张表。

### 运行时补丁的迁移

`web/src/` 根目录还有一批历史上的运行时补丁（客户端加载分块后再修）。下表登记它们迁到 `pipeline/fixes/` 的去向。C 类保留在客户端，原因写在表里。

状态：**已删除客户端调用**＝修补只在管线执行，客户端只读包里的结果（IDOK-1111，`lib/world-format.json` 的 `clientMin` = 7，客户端拒绝没有这些修补的旧包）。补丁函数本身留在 `web/src/`：`pipeline/street_repair.mjs`、`bridge_decks.mjs`、`ground_shoulders.mjs`、`yangqiao_deck.mjs` 在世界包自动构建时用 node 直接运行它们从锚点重放，函数里的 `bakedFix` 判断供管线跳过已烘焙的修补，不要删。

| 客户端文件 | 修什么 | 类 | 状态 / 迁移去向 |
|---|---|---|---|
| `verge-notches.ts` | 中山中路 101_39 绿化带缺口 | B | 已删除客户端调用，烘焙于 `verge-notches` |
| `aligned-crossings.ts` | 丽君路 × 信义路斑马线偏 11 m | B＋C | 已删除客户端调用，烘焙于 `aligned-crossings`（分块部分）。`median` 开口表和 `CROSSING_DIR` 为 C：中央隔离带开口要跟着 `road-markings.ts` 在运行时画出的斑马线走，管线里没有画好的斑马线位置；斑马线生成搬进管线后再迁 |
| `flora/planting.ts`（street worker 的 `plantStrip`） | 中央绿化带、路侧绿篱、路侧木花箱里种的花草灌木（规则，每块都跑，IDOK-1228） | C | 花坛是 worker 运行时画的分隔带几何，斑马线开口也是运行时按 `road-markings.ts` 切的，管线里没有这些花坛的位置；绿化带（kind 4）上的植株已在管线烘焙（`zzzzz-roadside-flora`）。分隔带生成搬进管线后再迁 |
| `jiefang-stairs.ts` | 解放桥东头台阶被打成平板、人行道伸进临江路；西头匝道口人行道碎片 | B | 已删除客户端调用，烘焙于 `jiefang-stairs` |
| `ximen-bridge.ts`、`xinyi-bridge.ts` | 桥面车行道沥青；桥上的树 | B | 已删除客户端调用，烘焙于 `bridge-asphalt`、`tree-removals`（坡地树仍由客户端过滤） |
| `ground-repair.ts` 的 `repairStreetPaths` | 人行横道 U 形缺口、被斑马线切断的路带、路口裸地、解放东路 103_38 中央隔离带（规则，每块都跑） | A | 已删除客户端调用，烘焙于 `worker-1-ground-repair`（结果写进街道列表段 21–23，worker 直接读） |
| `merge-gaps.ts` | 南环路双幅并单幅处的裸地（99_42） | B | 已删除客户端调用，烘焙于 `worker-1-ground-repair`（由 `repairStreetPaths` 调用） |
| `ground-repair.ts` 的 `gradeRenminShoulder`、`gradeWangchengShoulder` | 人民路（102_40）、王城（102_38、103_38）路肩坡度（改地形） | B | 已删除客户端调用，烘焙于 `ground-shoulders`（段 3、段 11、道路控制面原样写入；`forest.ts` 的树根修正改为写回 `.trees` 的 y，分米，最多差 5 cm）。`pipeline/landmarks/world_surface.py` 在含它的包上不再重复抬王城地面 |
| `ground-repair.ts` 的 `repairBridgeDeck` | 桥面缝和悬空桥台（规则，每个带桥面的块都跑） | A | 已删除客户端调用，烘焙于 `worker-7-bridge-decks`（碰撞 JSON 第 8 项，厘米，最多差 5 mm）。runner 按 `world.ts` 复现地面网格和 `terrainLevel`（边缘插值、阳桥河道切口、铁路切口）；名字排在街道 worker 和 `ground-shoulders` 之后，因为它读修好的街道段 0、道路控制面和修坡后的地面。`worker-9-yangqiao-deck` 读段 10 加第 8 项 |
| `tree-thinning.ts`、`tree-keep.json` | 按树冠间距疏伐行道树，保留 460 棵 OSM 实测树 | A | 已删除客户端调用，烘焙于 `tree-thinning`（`tree-keep.json` 仍是名单的唯一来源） |
| `outer-osmanthus.ts` | 解放东路、中山中路人行道外沿多出的一排桂花 | B | 已删除客户端调用，烘焙于 `worker-5-outer-osmanthus`（树和树池；坡地树仍由客户端过滤） |
| `zhongshan-north.ts`、`guilin-seventeen.ts`、`guilin-eighteen.ts`（树的部分） | 三所学校校园里的普通行道树与坡地树 | B＋C | 普通树已删除客户端调用并烘焙于 `tree-removals`；校园范围保留于客户端（C 类），供 `forest.ts` 过滤未烘焙的坡地树及 `campus-return.ts` 无人机校内返航使用 |
| `side-road-mouths.ts`、`.json` | OSM 支路差几米没接上主路，路沿和绿篱把路口堵死（29 处） | A | 已删除客户端调用，烘焙于 `worker-3-side-road-mouths`（段 25；路口的绿篱、树池、路灯、行道树一起去掉，坡地树仍由客户端过滤）；地点表仍是 `side-road-mouths.json` |
| `corner-pits.ts` | 路口 `clear` 圆咬掉人行道转角 | A | 已删除客户端调用，烘焙于 `worker-2-corner-pits`（段 24） |
| `verge-pinches.ts` | 翠竹路建筑把非机动车道挤到 0.36 m（93_45） | B | 已删除客户端调用，烘焙于 `worker-4-verge-pinches`（段 26；绿篱、树池、行道树一起去掉，坡地树仍由客户端过滤）；切线坐标仍在 `VERGE_PINCHES` |
| `nanzhou-bridge.ts` | 桥口的花池、树池、单车；桥上的树 | B | 已删除客户端调用，烘焙于 `street-clearance`、`tree-removals` |
| `minzu-underpass.ts` | 民主路铁路箱涵：清掉桥下杂物；箱涵墙、顶、洞口；路堤端头 | B＋C | 已删除客户端调用：清理烘焙于 `street-clearance`；箱涵几何烘焙于 `worker-8-minzu-underpass`（管线用客户端原代码生成一次，写进街道段 28，worker 照着画）。`retainEmbankment` 为 C：它裁的是客户端运行时生成的铁路路堤三角形，管线里没有 |
| `street-worker.ts`（`openRailBores` / `activeRails` / `slopeCut`） | 桂林站上海路/翠竹路下穿路（96_46）：高架 `RESERVED` 轨段按桥台边界切分为 `BRIDGE` 箱梁，并裁剪伸入涵洞的道砟边坡（IDOK-736） | C | 与 `minzu-underpass.ts` 的 `retainEmbankment` 同属 C 类：`ballastSide` 铁路路堤三角形由客户端 `railways.ts` 在运行时按地形动态生成，世界包里没有这些三角形；同时按单条未匹配 `shoulderPlanes` 的覆顶下穿孔洞将跨洞高架轨段切分升格为 `BRIDGE`，避免未重打世界包前南侧车道被道砟封死（后续世界包重焙可把 `96_46` 跨洞轨段的 `BRIDGE` 位写入分块，运行时路堤裁剪仍留 C 类）。验收：`npm run test:underpass` |
| `shizijie-kerb.ts`、`.json`、`shizijie-zone.ts` | 十字街四角的非机动车道残段、多余的斑马线和信号灯 | B | 已删除客户端调用，四角铺装烘焙于 `shizijie-corners`（路沿护栏、核心范围仍由客户端读 JSON）；`shizijie-zone.ts` 的斑马线、信号灯、装饰抑制留在客户端（C 类，见下行） |
| `legacy-hidden.ts`、`.json` | 冻结后新增地标里残留的普通建筑 | B | 烘焙于 `legacy-hidden`，客户端只读清单块条目的 `hiddenParts`（`legacy-hidden.ts` 里旧表分支未删：`legacy-hidden.json` 同时是 `pipeline/test_fixes.py` 的输入）：不删部件，在清单块条目写 `hiddenParts`（城建升级覆盖、`buildingColliderRings`、悬空基础、打包顶点区间都按部件序号对应，删掉会整体移位）；`pipeline/legacy_hidden.py` 同时生成客户端表和数据文件 |
| `lize-median.ts` | 丽泽桥西桥头中央护栏断开 | B | 已删除客户端调用，烘焙于 `worker-6-lize-median`（护栏进装饰段 9，支撑线进段 27，worker 直接读） |
| `yangqiao-deck.ts`、`yangqiao-grade.ts` | 阳桥桥面坡度和河道切口（数据已在 `pipeline/data/landmarks/`） | B＋C | 已删除客户端调用：桥面烘焙于 `worker-9-yangqiao-deck`（碰撞 JSON 第 9 项，整块桥面 float32 逐位一致；桥头装饰 `approachDecor` 同时从段 9 去掉）。C 类保留两项：河道切口 `openYangqiaoChannel`，街道 worker 采样的是切口之前的地面，写进地形会让 100_40 桥外的人行道和路面最多移动 0.46 m；街道部分（裁掉 worker 输出的人行道、路面和铺装，桥上步行铺装，南端标线 `southInlay`），它们改的是 worker 运行时生成的三角形，标线高度也取自路面三角形，管线里没有 |
| `yueya-slope.ts` | 月牙山下龙隐路路肩和树 | B | 已删除客户端调用，烘焙于 `yueya-slope`：改 `peaks.bin`、`peaks-far.bin`、所在扇区包里月牙山的顶点和法线，坡上树的 `.trees`（越过块边的移到邻块），以及步行读取的干地 `terrain` 网格 |
| `seam-crossings.ts` | 分块边界上的斑马线被切成两半 | C | 斑马线由 `road-markings.ts` 在每块里各自聚类、画线，跨块要靠这张整城表补齐中心和条数。改到包里也只是把表搬进分块，`joinSeamCrossings` 照样在客户端跑；真正的修法是在管线里跨块聚类斑马线，需要把整套斑马线生成（约 3000 行）搬进管线，不值得单独做 |
| `rail-bike-clearance.ts` | 铁路限界里的共享单车 | C | `railway_parking.py` 已在管线里记下每个车位碰到的铁轨高度；剔除要比较的是单车实际落脚的路面高度（街道 worker 的 `baseLevel`，含 `ground-repair` 等运行时改动），管线里没有。`ground-repair` 烘焙、路面高度进包之后可改为在 `railway_parking.py` 直接过滤 |
| `peak-bores.ts` | 蜈蚣山、犁头山隧道：路面钻进山体，人车在洞口被山挡住（IDOK-1143） | B＋C | 洞身烘焙于 `peak-tunnels`（清单 `tunnels` 的 `peakBore` 条目，隧道里被抬到山顶的路网节点降回洞底）。C 类保留山体开洞：PK02 所有程序山体共用一套索引模板，包里没法给单座山删三角形；客户端按洞身盒子在加载时裁 lod0 三角形和碰撞（只处理条目 `peaks` 里列出的山） |
| `landmark-additions.ts` | 世界包打包后才建模的地标 | B | 已删除客户端调用，烘焙于 `landmark-additions`（写进清单）；`ADDED` 表留作 `pipeline/legacy_hidden.py` 的输入 |
| `shizijie-zone.ts`（街道 worker 里的抑制） | 十字街范围内不画旧斑马线、信号灯和部分装饰 | C | 十字街范围是运行时的区域定义（交通、人群、新手引导、护栏都在用）；斑马线抑制要作用于客户端按路网画的斑马线，装饰在画斑马线之后才判断（`buildRoadMarkings` 要读完整的装饰表），烘焙会改变斑马线的输入。斑马线烘焙后再改 |
| `crossing-openings.ts` | 斑马线穿过的中央隔离带开口 | C | 开口位置取自 `road-markings.ts` 在运行时画出的斑马线（含 `aligned-crossings` 的 `median` 表和 `seam-crossings`），管线里没有；斑马线生成搬进管线后改为 A |
| `wall-occlusion.ts`、`static-freeze.ts`、`river-bridge-paving.ts` | 按相机剔除、矩阵冻结、合并绘制 | C | 依赖相机或属于渲染优化，不是数据修补 |
| `station-*.ts`、`platform-*.ts`、`curb-returns.ts`、`crossing-panels.ts`、`crossing-profile.ts`、`roadbed-clearance.ts` | 按管线输出的车站、站台、路口坡度数据生成几何 | C | 输入已是管线数据，不是补丁 |
| `road-barriers.ts`、`median-rails.ts`、`road-divider-profiles.ts`、`ground-stairwells.ts` | 护栏碰撞、隔离带、楼梯井 | C | 运行时生成和碰撞；其中的单块修补随 `ground-repair` 迁移 |
| `map/atlas.ts`（逸仙中学落点覆写） | 旧世界包 `atlas.bin` 把「桂林市逸仙中学」搜索/地图落点吸附到雉山路东南端 (-1562,1876)，距北主校门 346 m（IDOK-844） | C | 管线已改为北主校门外显式落点 `at` (-1811,1628)（`schools-g2.json` + `atlas.py`）；客户端在建索引时仅把旧坐标 (-1562,1876) 覆写到新点，不等世界包重焙即刻生效。重焙后旧坐标不再出现，覆写自动失效，可删 |

每迁一项的步骤：

1. 写数据文件和处理步骤，`npm run test:fixes` 通过。
2. 在当前固定版本的世界包上执行 `fixes.py apply WORLD_DIR --only <名字>`，发布新世界包。
3. 对应的客户端补丁先改为：清单 `bakedFixes` 含这个名字时跳过。世界包和客户端谁先上线都不会修两次或漏修。
4. 新世界包上线、开发世界包刷新后，删除客户端调用处（管线重放用的补丁函数保留），清理引用它的文档。验收：同机位截图前后一致，`verify:walk`、`verify:ride` 通过，首次进入的加载耗时不劣于 main。

以后新发现的数据问题默认在这里修。确实需要在客户端处理的（依赖玩家、车流、时间、设备档位等运行时状态），PR 描述里写明为什么不能放管线，并在上表 C 类登记。
