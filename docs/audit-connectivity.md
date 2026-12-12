# 全城衔接审计

> 状态：现行
> 负责范围：地形、街道、水岸、桥面、建筑、碰撞面之间衔接问题的全城量化与回归门
> 代码入口：`scripts/audit-connectivity.mjs`、`scripts/audit-connectivity/`、`pipeline/audit_buildings.py`、`pipeline/test_audit_buildings.py`、`scripts/foundation-shots.mjs`、`web/src/walk/collider-geometry.ts`、`web/src/walk/support.ts`、`web/src/walk/camera-roof.ts`、`pipeline/ground_nodata.py`、`scripts/verify-street-crossing.mjs`
> 最后核对：2026-12-12

把一个世界包里"模型接不上"的地方全部找出来：地面缺块、路面比旁边地形高一截、小路悬空、水岸高差和竖墙、桥头台阶或缝、碰撞面和画出来的路面不一致、地标铺装边缘接不上世界路面、驾驶相机钻到地面/桥面下面。每条问题带坐标、块、冻结与否、归因和游戏内视角链接；可以拿报告当回归门。

## 怎么用

```sh
# 世界包解开后的 world 目录（含 manifest.json 和 *.glc），地标模型默认读 public/landmarks
npm run audit:connectivity -- <world 目录> --out audit-out
# 只看几块 / 一个范围（世界米）
npm run audit:connectivity -- <world 目录> --tiles 105_27,101_42
npm run audit:connectivity -- <world 目录> --box -25564,6710,-25244,7800
# 回归门：任何一类条数比基线多就退出码 1
npm run audit:connectivity -- <world 目录> --baseline audit-out/report.json --out audit-new
```

其他参数包括 `--jobs N`（默认 CPU 数 − 2，最多 8）、`--build <40 位 SHA>`（记录视角来源版本，不填用当前 HEAD，同包重复审计传相同值）、`--landmarks <目录>`、`--probe x,z`（打印该点画出的表面、碰撞体和支撑结果，配合 `--tiles` 复核）。客户端校验 build 的格式，`setView` 当前接受其他构建的合法视角。正式包用 `gh release download world-<sha12> -R idoknow/guilinol-ops -p world.tar.gz` 下载后解开。

输出：

- `report.json` 包含全部条目，同包、同模型、同 build 参数重复运行字节一致。条目有 `id`、`cat`（A–F、H、L、T）、`sub`、`tile`、`x`/`z`/`y`（世界米）、`max`（最大高差或缝宽，m）、`length`（m）、`frozen`、`cause`、`severity` 和 `view`。报告记录 `auditVersion=4`（v4 起 D 认护岸收口、竖墙只算水面以上，T 不计湿格点；v3 基线不能比较，先用当前代码重跑基线包），带 `shoreline` 的总长、台阶段长和比例，T 条目附 `cells` 和 `area`。
- `report.md`：每类总数和长度、子类、按归因汇总的修法表、每类最严重 20 条、按块的热力表。
- 退出码：0 正常；1 比基线多；2 有块分析失败（`errors`）。

## 设计与接口

几何全部用客户端自己的代码在 node 里生成（与 `pipeline/street_repair.mjs` 同样的 resolve hook，直接导入 `web/src/*.ts`），不另写近似几何：

| 表面 | 来源 |
|---|---|
| 渲染地面 | `world.ts` `detail()` 的地面网格（边缘插值、阳桥水道、railCuts），在 `tile.mjs` 里照抄并注明 |
| 街道路面、人行道、路缘、skirt | `street-worker.ts` `streetGeometry()`，参数与 street worker 相同（不传路网标线图，只影响漆面） |
| 桥面 | 打包桥面 + 碰撞元素 8 的修补三角形 + 元素 9 的阳桥桥面 |
| 水面 | `look/water.ts` `chunkWater()` 的三角形（照抄） |
| 地标 | `public/landmarks/*.glb` 的 LOD0 三角形，按 manifest 位置/朝向摆放 |
| 碰撞 | Rapier（node 版）：`walk/collider-geometry.ts` 的 `walkGroundHeights` 高度场（与 `physics.ts` `fineField` 同一函数）+ `weldedSurface`/`filterBridgeOverRoad` 生成的人行道、车行道、桥面三角网，查询用 `walk/support.ts` 的 `playerSupport().supportAt` |

衔接检测阈值在 `THRESHOLDS`。

| 类 | 怎么测 | 默认阈值 |
|---|---|---|
| A 地面缺块/接缝 | 相邻块边界上地面高差（裂缝）、同种路面高差；可玩区内缺块；整块街道生成抛错（该块在浏览器里加载不出来） | 地面 0.05 m，路面 0.1 m，连续 ≥ 2 m |
| B 路面高于地形 | 沿每条路面/人行道外缘每 0.5 m，路面高度取路缘内 2 cm 处（IDOK-1200 起；原来取 0.15 m 处，路面向内抬起的坡会被算成路缘落差），向外 0.5、1 m 取渲染地面，外侧 2 m 内没有别的路面、桥面、地标、房子；`cliff-skirt` 有竖直 skirt 但没盖满，`cliff-open` 下面是空的，`cliff-closed` 已收口（见下） | 0.4 m |
| C 小路悬空 | 非 roadbed 的车行道/非机动车道/步行道边缘下方空隙（无 skirt）；1 m 网格上地形高出路面 | 0.15 m；地形穿出 0.1 m |
| D 水岸 | 岸线向陆 12 m 内最近路面比水面高；向陆 8 m 内可见表面 0.5 m 内突升（竖墙，只算水面以上的部分），已登记堤岸（街道 section 2，含第 8 个值为 1 的退役段：退役段不画，但它的位置上立着护岸）除外；从向海 1.5 m（拉直的护岸会斜切过岸线格点）到向陆 8 m 有结构竖面（护岸、挡墙）从水面 +0.3 m 覆盖到 +1.2 m 的岸段记 `closed-by-structure`；路面画到岸线格点外的水面上时，改在该路面外缘前后 1.5 m 内找这样的竖面（`scripts/audit-connectivity/banks.mjs`）。未收口的岸段带 `openAt`：没有竖面的岸线点 `[x, z, dx, dz]`（世界坐标、朝陆方向） | 3 m；竖墙 1 m |
| E 桥头 | 本块桥面连同周围 8 块的桥面焊成整桥，取边附近 25 m 内桥面的主轴判断是桥端还是侧边（跨块桥不再按每块碎片各算主轴）；同一平面点上高差 ≤ 0.35 m 的顶点也焊在一起（只有踏面没有踢面的楼梯算一整段，不再把每级踏面的两侧当桥端）；主轴判成桥端的边，再从边中点向桥内量桥面有多深、沿边方向有多长，深 ≤ 6 m 且长 ≥ 深的 2 倍的仍算侧边（窄桥的支线、拐弯内侧、T 形接到宽桥面、两条步道交叉时主轴会判错；真正的桥端身后是桥长，侧边身后只有桥宽）；只在本块的开口边上找桥端，端头外 0.3 m 的路面/桥面/地面与桥面高差、到下一处同高表面的平面缝、端头下方悬空；水上的端头不算 | 0.1 m / 0.2 m / 0.3 m |
| F 掉进地里 | 每 2 m 在每一层画出来的路面/桥面上（四周 0.5 m 同一层）：先看行走胶囊站的面——从路面上方 0.35 m 往下第一个可走碰撞体（`walk-sinks` / `walk-floats` / `walk-no-collider`）；对得上再看落点探针 `supportAt(x, z, 路面高)`（`support-below/above`，只影响起身、对齐、撞后偏移、商店站位这类落点）。上方 1.7 m（一人高）内还有别的画出来的路面/桥面的层站不上去，不计（报告头部记为「被上层压住」） | ±0.25 m |
| L 地标边缘 | B/C/F 都跳过地标覆盖区（IDOK-1214 起补上）：1 m 网格上，离同点世界表面（路面顶、桥面、地面取最高）0.6 m（`lGround`）以内的地标面算「铺装」；它 1 m 外的邻格没有同层地标面（下 0.5 m 到上 2.5 m 内都没有）就是地标边缘，量边缘外世界表面与铺装的高差；地标自己的竖直面（台基、裙边）或路面竖直侧面 0.6 m 内盖满整段高差的算收口，不报；边缘外是水的交给 D。`landmark-edge-above` 地标比世界高，`landmark-edge-below` 地标比世界低 | 0.3 m（`lSeam`），连续 ≥ 2 m |
| H 驾驶相机入地 | 每 2 m 桥面采样、8 个朝向，按 `walk/camera.ts` 的追尾相机放相机（焦点脚下 +1.4 m，臂长 11 m，俯仰 0.3，沿臂 10 个点用 `walk/camera-roof.ts` 的 `deckRoof` 求桥面「顶棚」并压低相机）；相机 x, z 处在相机和焦点之间还有画出来的桥面/路面/地标面/地面，就是相机钻到玩家脚下那层面下面。`AUDIT_ROOF_HEADROOM=-100` 复现修复前的规则（上坡的同一座桥面被当成头顶的桥） | 0.05 m（`hFloor`） |
| T 抬地平台 | `.grade` 格点抬高达到阈值，距当前块及八邻块全部可走路径轮廓超过阈值，按 4 m 相邻格点聚类 | 抬高 ≥ 0.3 m，距路面 > 6 m |

**地面无数据坑（A `ground-pit`，IDOK-1214）**：底图/地形格点低于 50 m（`groundFloor`，DEM 无数据值 −3,276.8 m 被后续步骤加了几米）时 world.ts 照画，地面在那里塌成 3 km 深的坑；按块聚类报 A，`cause` 为 `ground-nodata`，B/C 跳过外侧地面落在坑里的采样点（以前这类点被读成 3,428 m 的落差）。修法是 `pipeline/fixes/zzz-ground-nodata.json`。被抬格步骤 nudged 到 50 m 以上的残留无数据格点（IDOK-1242：114_11 台地上一格 91.7 m 的 65 m 深坑，玩家掉进去复位也出不来）绝对阈值漏报，该修补已在已有无数据洞的块内把比所有有效八邻格都低 20 m 的干格点一并回填（只抬不降，干净块不碰）。

**已收口（不计入，IDOK-1200）**：B/C 的路缘采样点，如果 0.12 m 内的路面竖直侧面（roadbed/小路 skirt、人行道路缘立面、路堑旁延长的路缘立面，任何种类都算）合起来从外侧地面 +0.15 m 一直覆盖到路面 −0.1 m（中间断开不超过 6 cm），就算「已收口」：落差由受光侧面收住（#1058 起竖直面按坡面受光），看起来是挡墙而不是悬空。只有竖直侧面的收口限落差 ≤ 0.6 m（`closedFaceMax`，见下文「已收口口径」，取代 IDOK-1214 的 1.5 m `closedMax`）；更高的计入 B `face-wall`。收口点和未收口点一起聚类，一段里只要还有一个点没收口，这段就照常按未收口的点报 B/C（长度只算未收口部分），所以收口不会把一段拆成多条；整段都收口才记入报告的 `closed` 列表（id 以 `K` 开头，`cause` 为 `closed-by-face`），不进 `counts`，`report.md` 单列一节。落差 ≥ 3 m（`elevated`）的高架只有路边结构（碰撞第 10 项，`zz-edge-structures` 的挡土墙或高架边梁，IDOK-1201）才算收口：0.2 m 内的结构竖面从 max(外侧地面 +0.15 m, 路面 −1 m) 覆盖到路面 −0.1 m，`cause` 为 `closed-by-structure`；没有结构的仍是 `elevated-road-without-structure`。

**已收口口径**。B/C 的路缘采样点，0.12 m 内竖面须从外侧地面 +0.15 m 覆盖到路面 −0.1 m，中间空隙不超过 6 cm。普通竖面仅在落差 ≤ 0.6 m 时记 `closed-by-face`，更高的记入 B `face-wall`，归因为 `street-face-over-limit`。采样先按空间连通聚类，再分别报告同一段中的未收口部分和高竖面部分，两个子类都能量化。整段已收口的写入 `closed`，id 以 `K` 开头。

设计结构沿用现有判定，碰撞第 10 项中的挡墙或边梁，0.2 m 内竖面从 max(外侧地面 +0.15 m, 路面 −1 m) 覆盖到路面 −0.1 m 时记 `closed-by-structure`。

T 类取路径段 0、20、21、24、25、26 的 kind 0/1/4/5/6，使用轮廓的真实水平距离，保留洞与转角修补。豁免限于已登记堤岸线 6 m 范围（与 D 相同）、已烘焙 `block_lifts` 修补的 Polygon/MultiPolygon 内部，以及湿格点（段 4 有水位）：湿格点被抬是 `z-water-banks` 把陡岸的坡脚垫缓（`steepen`），不是路边抬出的平台（2026-12-09 起；开发包上这类约占 T 的 70%）。块边双方格点各记入所在块，`area = cells × 16 m²` 是采样代表面积。

D 新增 `bank-staircase`。从裁剪后水面三角形提取唯一外边，去掉人工瓦片切边。4 m 格上的短轴向边连续出现两个方向相反的直角转弯时，连成一段台阶。单个直角、矩形池塘和斜线岸段均保留为普通岸线。报告同时给出总岸线长度、台阶段长度、占比，条目 `max=0`，严重度按台阶段长度排序。

`--edges <文件> [--edges-min 0.4]` 只跑 B/C 路缘采样，把落差 ≥ edges-min 的采样点按块写成 JSON（`[环号, 沿环距离, x, z, nx, nz, 路面高, 外侧地面高, 种类, x0, z0, x1, z1, 未收口]`，块局部米；x0–z1 是该点负责的那段路缘，未收口为 1 表示没有路沿裙边、基座等竖面收口这个落差），不出报告；`pipeline/edge_structures.py` 用它生成路边结构。路缘采样点的「路面」取该点最高的街面（`audit-connectivity/surface-top.mjs`），但隔离带几何（街面种类 7：护栏、绿篱、花箱、中央紫薇树丛）比它下面最近的非隔离带街面（没有就是地面）高 1.5–4.5 m（`DIVIDER_TOP`–`TREE_TOP`，紫薇树冠顶约 3.5 m），且四周 0.6 m 内没有同高的街面或桥面（站台、桥面边上的护栏和花箱）时不算，连同它下面同一团隔离带几何一起跳过；比 4.5 m 更高的隔离带几何是架在高架路上的，照常算。以前树冠也算，分隔带每棵小树都被当成 3–4 m 高的路缘，围了一圈挡土墙（看上去是绿化带里的水泥柱），世界步骤 `0005-edge-structures` 按新规则重算。

`--ends <文件>` 只跑 E 类桥端采样，把每个桥端采样点按块写成 JSON（`[ax, ay, az, bx, by, bz, f, nx, nz, 水面, 落点高程列表]`：所在开口边的两端点，块局部厘米；采样点在边上的比例；向外法向；端头外 0.3 m 的水面高或 null；同一点所有可走表面——路面、人行道、站台、别的桥面、地面——的高程，米，地面排最后；E 类按侧边跳过的边记 1，否则 0），不出报告；`pipeline/deck_end_refit.py` 用它给桥端找落点（IDOK-1202），侧边只用来把略高于路面的桥面放下（IDOK-1204）。楼梯踏面（同一平面点、高差 0.05–0.35 m 焊在一起的三角形）的侧边不输出。

`--paving <文件>` 只跑 L 类地标铺装边采样，把边外 1 m 是裸地面（没有路面、桥面）、也没有竖面收口的铺装边采样点按块写成 JSON（`[x, z, 铺装高, ox, oz, 世界表面高]`：铺装格中心、铺装高程、边外 1 m 的点、那里的世界表面高程，块局部米），不出报告；`pipeline/landmark_edges.py`（修补 `zzz-x-landmark-edges`，[地基修复方案](foundation-repair.md) P5-L）用它把铺装边旁的地面接到铺装高度。

`--baseline` 比较每类、每个子类、每个归因以及岸线台阶段长度，任一增加退出 1（台阶段长度按报告里保留的 0.01 m 精度比较，容差 0.005 m 只吸收浮点误差）。台阶占比随岸线总长变化，只打印不拦：修岸缩短分母时占比会上升，台阶段本身并没有增加。有瓦片分析失败仍退出 2。基线的 `auditVersion` 或阈值不一致时退出 2，先用当前审计代码重跑原基线包。

全城验收还须核对两份 manifest 的块集合、磁盘上的 `.glc` 集合及报告覆盖块数。当前 `--baseline` 只比较指标，调用方负责确认两份报告覆盖同一区域。

不计入的区域：隧道口（portal 两侧引道和 6 m 洞内，`tunnels.ts` 会替换这里的地面和路面）、地标覆盖处（地标有自己的 `audit:landmarks`）。报告头部写了两者跳过的采样点数。

归因（`cause`）：`elevated-road-without-structure`（B/C 落差 ≥ 3 m：立交/高架道路画成悬空的平路面，没有桥面和桥墩）、`roadctrl-over-terrain`（路面样条高于地形，street-worker `baseLevel = max(roadCtrl, ground)`）、`terrain-step`、`tile-seam*`、`street-below-terrain`、`water-level-vs-street`、`registered-embankment`、`street-edge-wall-at-water`、`deck-vs-approach-grading`、`deck-not-refit-frozen`、`<碰撞种类>-collider-below/above-drawn`、`street-without-collider`、`filterBridgeOverRoad-drops-road-above-deck`（`walk/collider-geometry.ts` 把画出来的路面当成桥面的重复面删掉了碰撞）、`supportAt-takes-sidewalk-apron-under-road`（落点探针取到路面下方人行道碰撞的斜裙）、`ground-heightfield-above-street`（行走高度场高出路面）、`street-worker-throws`、`tile-not-in-pack`。`frozen` 按 `pipeline/legacy_core.py`（块中心在 EXTENT 内 ≥ 1.5 块）判定：冻结块只能用 `pipeline/fixes/` 修。

## 建筑审计 G

`pipeline/audit_buildings.py` 按外墙每 0.5 m 取画出的地面，跳过块边裁切边。同栋建筑的相邻块部件按 seed、底面、屋顶、类型、层数合并。门前街面在轮廓外 1–3 m 采样，跨块读取邻接街面，车站道路使用站台道路高程。重叠面积按路径多边形与轮廓的精确求交计算（建筑审计现为 `auditVersion=7`，v4 起；v3 用 1 m 栅格，两边的边界像素都计入，墙贴着人行道就会报约 10 m²，开发包 841 栋 `on-sidewalk` 全是这种假阳性）。v4 报告不能和 v3 基线比较，先用当前代码重跑基线。v5 按未取整的重叠面积判定（v4 先取 0.1 m² 再比，1.96 m² 会被当成 2 m² 报 `on-road`），报告里仍保留 0.1 m²。v6 按客户端画出的墙底判定 `floating`：客户端把墙画到底面下 3 m（`PACKED_SKIRT`），轮廓下地面更低时一层层延伸到最低地面下 0.3 m（`web/src/buildings.ts` 的 `hangingFoundations`，碰撞环底面一起降），所以底面高于门前街面本身不是缺口，`frontMed` 照样报告；行里新增 `drawn`（画出的墙底，相对底面，m）。v5 的 `floating`（开发包 40 栋）在截图里都没有缺口，墙一直接到街面。新增 `tall-footing`：延伸的墙超过底面下 12 m，矮楼在陡坎、河岸边被画成一座伸到坡下或河床的高塔，要在数据里修。发现记录新增 `packEdge`：楼在世界包最外圈的块上（缺一个相邻块）；开发包是裁出来的，裁剪线外地面是 0 m，这些楼的墙脚数字不代表全城包。v7 的墙底用和客户端相同的取样点（`client_outline`：所有环的每条边，块边上的边也算，每 2 m 以内取一次），`floating` 按部件判：部件画出的墙底比它自己门前街面的中位数高 0.6 m 以上；v6 基线不能比较，先用当前代码重跑基线。

| 子类 | 默认判定 |
|---|---|
| `sunk` | 墙脚 ≥ 25% 埋深 > 0.3 m，或 ≥ 4 m 长墙脚埋深 > 1 m |
| `street-above-base` | 至少 2 m² 门前街面，街面中位数比底面高 > 0.3 m |
| `floating` | 某个部件至少 2 m² 门前街面，该部件画出的墙底比它的街面中位数高 > 0.6 m |
| `tall-footing` | 画出的墙底在底面下 > 12 m；严重度为各部件的墙底深度乘以该部件客户端轮廓取样里地面低于底面 12 m 的长度（含块边上的边），再求和 |
| `on-road` | 与车行道重叠 ≥ 2 m² |
| `on-sidewalk` | 与人行道重叠 ≥ 4 m² |

`hiddenParts`、`raised`、`walkPlane` 按客户端可见规则排除。地标使用衔接审计的同一 GLB LOD0 变换，按投影覆盖完整部件时排除。投影以 1 mm 精度合并，留 1 cm 接缝容差。包围盒只筛选候选，模型庭院和空隙中的建筑、只有部分被覆盖的建筑仍参加审计，`excluded.landmarkParts` 记录排除部件数。

```sh
npm run audit:buildings -- ../world-full --out out/foundation/full-buildings --jobs 2
npm run audit:buildings -- ../world-p0 --out out/foundation/replay-buildings --jobs 2 --baseline out/foundation/full-buildings/report.json
uv run --locked python -m unittest discover -s pipeline -p test_audit_buildings.py
```

输出 `buildings.jsonl`（每栋测量数据）、`report.json`（五个子类与 findings）、`report.md`。每条 finding 包含 `view` 和 `frozen`，跨块部件中任一在冻结区时标记为冻结。可用 `--tiles`、`--landmarks`、`--build`。当前报告版本为 3，基线版本和阈值必须相同。逐子类数量任一增加退出 1；逐栋配对后任一建筑新进入某个子类也退出 1（即使同类另有建筑解除，总数不变），新增、解除、保持的栋数写入输出目录的 `gate.json`，新增条目附视角链接。配对规则：共用任一（块名, 部件序号）且中心相距 ≤ 60 m 的视为同一栋，所以某个部件被隐藏或被地标覆盖后，剩下的部件仍认作原建筑；部件被重新编号时，同块内中心和底面高度都相差 ≤ 1 m 的也视为同一栋。用 `--tiles` 时只和基线里涉及这些块的建筑比较，范围外的不算解除；跨块建筑只量到所选块里的部件，可能显示为解除，以全城审计为准。基线在写任何输出之前读取并校验，`--baseline` 指向本次输出目录里的 `report.json` 也安全；每次运行先删掉旧的 `gate.json`，没有基线或基线被拒时不会留下上一次的比较结果。固定输入路径、模型和 build 参数时重复审计字节一致。

## 热点截图

```sh
node scripts/foundation-shots.mjs docs/foundation-repair/hotspots.md --world ../world-full --limit 3 --out captures/foundation/before
node scripts/foundation-shots.mjs docs/foundation-repair/hotspots.md --world ../world-p0 --limit 3 --before captures/foundation/before --out captures/foundation/p0
# 也可直接读取衔接或建筑 report.json 的前 N 条
node scripts/foundation-shots.mjs out/foundation/full-buildings/report.json --world ../world-full --limit 3
```

先运行 `npm run build`，脚本默认用 Vite preview 启动构建后的客户端，可用 `--url` 指定已有本地客户端。浏览器使用 SwiftShader，按 `?view=` 截取 960×540 JPEG，默认目录为 `captures/foundation`，输出 `<id>.jpg`、`shots.json` 和 `index.html` 对比页。`--world` 提供本次浏览器实际读取的世界文件，截图前核对相机位置和周围瓦片加载。需要 Playwright Chromium，或设置 `CHROMIUM` 为已有浏览器路径。

Markdown 点表读取 `x`、`z` 和可选 `y`/`底面 m`，缺失高度时读取选定世界网格，记录 `heightSource=world-grid`。JSON 优先沿用 finding 的 `view`。`--before` 按 id 复用前次相机，光照固定为游戏中午 12 时。截图依赖完整客户端的私有模块，按仓库既有叠加流程准备。SwiftShader 用于画面验收。

新指标的聚焦验证可运行 `node --test scripts/audit-connectivity/foundation-metrics.test.mjs`。

## 碰撞与路面对齐的规则（IDOK-1169）

F 类对应的客户端规则，改这几处时重跑 F 类（`--tiles` 抽块即可）：

- `filterBridgeOverRoad`：只删**整个落在某块桥面三角形上方**（平面距离 ≤ 胶囊半径 + 0.06 m）、且比桥面高 0.08–0.2 m 的路面三角形（`BRIDGE_DUPLICATE_ROAD`），它们只是桥面上的一道小坎。以前按包围盒比较、删掉桥面上方 0.08–2.5 m 的路面，长三角形的包围盒碰到低处桥面就整片没了碰撞（55_57/56_57 约 1 km 掉 1.27 m）。画在桥面上方更高处的路面就是玩家看到的表面，保留碰撞。
- `walkGroundHeights`（`physics.ts` `fineField` 调用）：高度场仍取 max(可见地面, terrain 或水位)，但旁边 4 个 4 m 格里有路面/人行道时，terrain 项不高于其中最低路面 − 0.05 m（`GROUND_UNDER_STREET`），也不低于可见地面；铁路切口和水位不变；块边缘顶点与相邻块共用，只按正好落在这条边上的路面三角形边压低（路面在块边裁开，两块看到同一批边，两边高度场不会错开；没伸到块边的路不压）。
- `supportAt`：射线范围内的车行道也参加“取最高”比较，人行道焊接斜裙（路面下方 0.26–0.4 m）和埋在路面下方的桥面不再胜出；射线里什么都没有时，原来的兜底（全高度最高的人行道/路面/地面）比落点高出 1.2 m 以上（`OVERPASS_ABOVE`，头顶的立交）时改取射线里的地面，上岸台阶等较小的高差照旧。
- 车辆支撑（IDOK-1110）：`carSupportAt`、`trafficSupportAt`（`busSupportAt` 沿用）、`carTreadAt` 和 `walk/car.ts` 的 `localSupport` 同样让射线内的车行道与 `deck`/`landmark` 按高度竞争。解放桥头的桥模型把临水踏步（`landmark`）铺在车行道下方 0.55 m（最坏点 0.744 m），旧代码一律先取桥层，过路车辆整片陷进路面、轿车上下车点全被拒。IDOK-883 的隧道/高架取层、IDOK-901 的“略高于射线的桥面不取”、IDOK-984 的公交桥面优先和射线预算（空块 traffic 5 条 / car 6 条、路面在射线内 3 条）都不变。
- 两轮车上下车与扶车（IDOK-1110）：`walk/support.ts` 的 `rideSupport` 与 `supportAt` 共用同一次 `pickStanding` 竞争采样（不再重复打 `deck`/`landmark` 射线），并按**最终胜出层的种类**判断是否豁免水面：只有 `deck`/`deckThin`/`bridgeSurface`/`landmark` 胜出时豁免，压在水下的 `road`/`ground` 胜出照旧拒绝。
- 高度场的 terrain 项同样不高于旁边最低的桥面（低处旱地桥面）。

审计里与此相关的归因：`deck-skirt-above-drawn` / `road-skirt-above-drawn` / `sidewalk-skirt-above-drawn`——行走射线打到的是焊接斜裙（`weldedSurface` 从桥面或路面边缘斜向地面的坡道，不画出来），盖在更低的引道或相邻桥面上，属于 E/B 类没贴合，桥头和路面贴合后消失；`deck-drawn-under-ground` / `street-drawn-under-ground`——画出来的地面比这一层还高（地面盖住桥面或穿出路面），碰撞随看得见的地面，属于渲染问题。上方 0.25 m 到一人高（1.7 m，`AUDIT_FHEADROOM`）之间还有别的画出来的路面/桥面的层不计入 F 类。

真实客户端穿越：`node scripts/verify-street-crossing.mjs [--route 56_57|t2|all]`，先把正式包放进 `public/world`（这两段路不在开发世界里），再 `vite build`（构建时把 `public/world` 拷进 `dist/`，顺序反了测的是旧包）。沿路线步行，每 0.1 s 比较脚底和下方画出来的最高水平面，下沉或悬空超过 0.25 m、腾空或找不到画出来的表面的采样超过 5%、触发复位、卡住或任一路点没走到（3 m 内）就退出码 1。

## 约束

- 全城 4,091 块在 sg 上 8 个 worker 约 11 分钟，峰值内存约 2.8 GB（单 worker 堆上限 640 MB）。
- 不覆盖：地标自身的接地（用 `npm run audit:landmarks`）、city-upgrade 分片里的道具、远景 LOD、跨块的问题段不合并（同一段问题在两块各记一条）。
- 视角链接是离问题约 8 m、高 1.7 m 的飞行视角，build 字段记录生成报告时指定的版本。

## 验收

```sh
npm run test:foundation   # 衔接审计指标单测 + 建筑审计单测（门禁逐栋配对、地标排除、视角链接）
```

CI 的 `foundation / test`（`.github/workflows/foundation.yml`）跑同一条命令，只在改动 `pipeline/`、`scripts/audit-connectivity*`、`pyproject.toml`、`uv.lock`、`package.json` 或工作流文件本身时触发。

```sh
npm run audit:connectivity -- <world 目录> --tiles 105_27   # 新码巷（IDOK-671）应报 C edge-gap ≈ 0.9 m
```

已知点（2026-12-07 校准）：新码巷 C 0.91 m；榕荫路东南街块在 world-e930e9b3 上 B 4.43 m、修复后的包上不再出现；爱情岛人行桥在 world-a9ddfa87 上 E 1.7–2.1 m、修复后不再出现；T2 楼前（IDOK-1122 修复前的包）B 3.6–4.7 m、E 5.5–6.9 m。
