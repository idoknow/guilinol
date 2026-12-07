# 全城衔接审计

> 状态：现行
> 负责范围：地形、街道、水岸、桥面、碰撞面之间衔接问题的全城量化与回归门
> 代码入口：`scripts/audit-connectivity.mjs`、`scripts/audit-connectivity/`
> 最后核对：2026-12-07

把一个世界包里"模型接不上"的地方全部找出来：地面缺块、路面比旁边地形高一截、小路悬空、水岸高差和竖墙、桥头台阶或缝、碰撞面和画出来的路面不一致。每条问题带坐标、块、冻结与否、归因和游戏内视角链接；可以拿报告当回归门。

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

其他参数：`--jobs N`（默认 CPU 数 − 2，最多 8）、`--build <40 位 SHA>`（视角链接里的 build，要填线上版本 `https://glol.rcpd.cc/version.json` 的 `sha` 链接才生效；不填用当前 HEAD，所以比较两次结果时要传同一个值）、`--landmarks <目录>`、`--probe x,z`（打印该点所有画出来的表面、四种碰撞体、`supportAt` 结果和 worker 路面数组覆盖，人工核对单条用，配合 `--tiles` 只跑所在块）。正式包用 `gh release download world-<sha12> -R idoknow/guilinol-ops -p world.tar.gz` 下载后解开。

输出：

- `report.json`：全部条目，同一个包跑两次字节一致（不含时间戳，排序固定）。条目字段：`id`、`cat`（A–F）、`sub`、`tile`、`x`/`z`/`y`（世界米）、`max`（该段最大高差或缝宽，m）、`length`（m；A 为边界长度）、`frozen`（是否在冻结市中心 252 块）、`cause`（归因）、`dir`（问题朝外的方向）、`severity`、`view`（游戏内视角链接）。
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
| 碰撞 | Rapier（node 版）：`fineField` 高度场 + `weldedSurface`/`filterBridgeOverRoad` 生成的人行道、车行道、桥面三角网，查询用 `walk/support.ts` 的 `playerSupport().supportAt` |

六类检测（阈值在 `THRESHOLDS`，可调）：

| 类 | 怎么测 | 默认阈值 |
|---|---|---|
| A 地面缺块/接缝 | 相邻块边界上地面高差（裂缝）、同种路面高差；可玩区内缺块；整块街道生成抛错（该块在浏览器里加载不出来） | 地面 0.05 m，路面 0.1 m，连续 ≥ 2 m |
| B 路面高于地形 | 沿每条路面/人行道外缘每 0.5 m，向外 0.5、1 m 取渲染地面，外侧 2 m 内没有别的路面、桥面、地标、房子；`cliff-skirt` 有竖直 skirt，`cliff-open` 下面是空的 | 0.4 m |
| C 小路悬空 | 非 roadbed 的车行道/非机动车道/步行道边缘下方空隙（无 skirt）；1 m 网格上地形高出路面 | 0.15 m；地形穿出 0.1 m |
| D 水岸 | 岸线向陆 12 m 内最近路面比水面高；向陆 8 m 内可见表面 0.5 m 内突升（竖墙），已登记堤岸（街道 section 2）除外 | 3 m；竖墙 1 m |
| E 桥头 | 桥面连通块按主轴找两端，端头外 0.3 m 的路面/桥面/地面与桥面高差、到下一处同高表面的平面缝、端头下方悬空；水上的端头不算 | 0.1 m / 0.2 m / 0.3 m |
| F 掉进地里 | 每 2 m 在每一层画出来的路面/桥面上（四周 0.5 m 同一层）：先看行走胶囊站的面——从路面上方 0.35 m 往下第一个可走碰撞体（`walk-sinks` / `walk-floats` / `walk-no-collider`）；对得上再看落点探针 `supportAt(x, z, 路面高)`（`support-below/above`，只影响起身、对齐、撞后偏移、商店站位这类落点） | ±0.25 m |

不计入的区域：隧道口（portal 两侧引道和 6 m 洞内，`tunnels.ts` 会替换这里的地面和路面）、地标覆盖处（地标有自己的 `audit:landmarks`）。报告头部写了两者跳过的采样点数。

归因（`cause`）：`elevated-road-without-structure`（B/C 落差 ≥ 3 m：立交/高架道路画成悬空的平路面，没有桥面和桥墩）、`roadctrl-over-terrain`（路面样条高于地形，street-worker `baseLevel = max(roadCtrl, ground)`）、`terrain-step`、`tile-seam*`、`street-below-terrain`、`water-level-vs-street`、`registered-embankment`、`street-edge-wall-at-water`、`deck-vs-approach-grading`、`deck-not-refit-frozen`、`<碰撞种类>-collider-below/above-drawn`、`street-without-collider`、`filterBridgeOverRoad-drops-road-above-deck`（桥面在路面下方 2.5 m 内时 `walk/collider-geometry.ts` 把路面碰撞删掉）、`supportAt-takes-sidewalk-apron-under-road`（落点探针取到路面下方人行道碰撞的斜裙）、`ground-heightfield-above-street`（`fineField` 取 max(可见地面, terrain) 后高出路面）、`street-worker-throws`、`tile-not-in-pack`。`frozen` 按 `pipeline/legacy_core.py`（块中心在 EXTENT 内 ≥ 1.5 块）判定：冻结块只能用 `pipeline/fixes/` 修。

## 约束

- 全城 4,091 块在 sg 上 8 个 worker 约 11 分钟，峰值内存约 2.8 GB（单 worker 堆上限 640 MB）。
- 不覆盖：地标自身的接地（用 `npm run audit:landmarks`）、city-upgrade 分片里的道具、远景 LOD、跨块的问题段不合并（同一段问题在两块各记一条）。
- 视角链接是离问题约 8 m、高 1.7 m 的飞行视角，`build` 必须是线上版本的 SHA 才会生效。

## 验收

```sh
npm run audit:connectivity -- <world 目录> --tiles 105_27   # 新码巷（IDOK-671）应报 C edge-gap ≈ 0.9 m
```

已知点（2026-12-07 校准）：新码巷 C 0.91 m；榕荫路东南街块在 world-e930e9b3 上 B 4.43 m、修复后的包上不再出现；爱情岛人行桥在 world-a9ddfa87 上 E 1.7–2.1 m、修复后不再出现；T2 楼前（IDOK-1122 修复前的包）B 3.6–4.7 m、E 5.5–6.9 m。
