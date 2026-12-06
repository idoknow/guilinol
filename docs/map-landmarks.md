# 地图徽标（地图上的地标点位）

> 状态：现行
> 负责范围：全屏地图/小地图上的地标徽标清单、坐标来源与覆盖口径
> 代码入口：`web/src/play/map-landmarks.ts`、`web/src/play/map.ts`、`scripts/test-map-landmarks.mjs`
> 最后核对：2026-12-06

地图上除了景册十景的朱印，还有一层八边形徽标（`mapLandmarks`），表示可以检索、标记导航、打车前往的地标。本文说明这一层覆盖什么、坐标从哪来、多密算合适、怎么验收。IDOK-1097 之前只有 44 个，且 6 处坐标偏了 100–500 m；现在 72 个，坐标逐条对齐模型锚点或 OSM 要素中心。

## 徽标与景册印章不是一层

| 层 | 数据 | 作用 | 显示 |
|---|---|---|---|
| 景册十景 | `web/src/play/spots.ts` | 集印进度、实体立牌、直升机环线 | 朱印，走近 24 m 盖章 |
| 地标徽标 | `web/src/play/map-landmarks.ts` | 检索、标记导航、打车目的地 | 八边形，按片区着色 |
| 世界模型 | `pipeline/landmarks.json` → 世界包 `manifest.landmarks` | 场景里的 GLB | 只在场景里 |

徽标**不并入** `spots`：加一个徽标不会改变集印进度，也不会多一块实体立牌。

## 字段与显示规则

`MapLandmark` 字段：`id`、`name`、`short`（缩远时的简称，缺省用 `name`）、`glyph`（印章内单字，必须 1 字）、`kind`（`hub` 交通枢纽 / `scenic` 公园景区 / `civic` 城市地标 / `campus` 高校院区）、`region`、`tier`（1 = 全域总览常显，2 = 缩放到 `scale >= 0.09` 才显）、`sub`（弹窗副标题）、`keywords`（检索命中词）、`x`、`z`（米，x 东 z 南）。

- 片区：`中区`（老城核心）、`临桂`、`城西`、`城北`、`城南`、`城东`、`东拓`。
- 显示前先过开放区：`map.ts` 的 `activeLandmarks = mapLandmarks.filter(m => built.contains(m.x, m.z))`，越界的徽标不会画出来。所有徽标必须落在生产 `region.local` 内。
- 迷雾联动：未走过的地方不画徽标与名字（`unlocked(x,z)`），个人模式全图已开。

## 坐标口径

优先级从高到低，写进 `keywords` 之外的注释不再重复：

1. **世界里有模型**：用 `manifest.landmarks[].position` 的 x/z（改变体量的模型锚点通常就是主入口或主体中心）。
2. **模型在 `pipeline/landmarks.json` 还没进包**：用该条目的 `anchor`（经纬度）按 `lib/projection.ts` 的 `ll2xz` 换算。
3. **没有模型**：用 `atlas.bin` 里同名 `places` 点的坐标（管线从 OSM 要素 representative point 取）。
4. 以上都没有（管线只收了点、没有面）：用 OSM Overpass/Nominatim 同名要素中心，落成 `atlas` 口径的 x/z 后再核一次 `inRegion`。

`atlas.bin` 里的点和徽标不是一回事：`atlas.places` 是「地名」，会出现在检索结果与 0.24 缩放以下的路名层；徽标是「能导航过去的地标」。同名时徽标优先（检索结果里徽标排在地名前）。

## 密度约束

- 任意两个徽标 **≥ 250 m**：地图上八边形最小的点击判定是 16 px，全域总览下 250 m 约 11 px，再密就会串。
- 与景册印章 **≥ 160 m**：印章本身占 20 px，叠在一起两边都看不清。
- 同一类设施（桥、校门、机场指廊）只标最外层的入口，不为每座建筑都加一个。

## 2026-12-06 这一轮的改动

| 徽标 | 改前 | 改后 | 依据 |
|---|---|---|---|
| 临桂新区市政中心 | (-12683, 4976) | (-12575, 4584) | 模型 `lingui_civic` 锚点；OSM 政务服务中心 (-12737, 4581) |
| 桂林医科大学（临桂） | (-14394, 6336) | (-14319, 6026) | OSM 校区多边形中心 |
| 琴潭荷塘公园 | (-5415, 1180) | (-5379, 1456) | OSM `琴潭荷塘湿公园` 多边形中心 |
| 桂林山水公园 | (-13359, 4155) | (-13089, 4154) | OSM `桂林山水公园` 多边形中心 |
| 木龙湖 | (-520, -1590) | (-414, -1573) | OSM 湖面中心；原点在岸上 |
| 穿山公园·塔山 | (-52, 2879)，离塔山 430 m | 拆为「穿山公园」(-52, 2792) 与「塔山寿佛塔」(-474, 2780) | OSM `穿山景区` + 模型 `shoufo_pagoda` |

新增 28 个徽标，主要是三类：**已建模但没有图上标记**的（桂林西站、桂林南站、两江机场 T2、塔山寿佛塔、桂林剧院、人民医院、中区警署、旅职穿山/清风校区、中山中学城北、桂电六合路、广西商业技师、商贸旅游技工）、**只有地名没有徽标的**（訾洲岛、伏龙洲、桂动物园、桂海碑林、荷韵公园、燕湖公园、水塔山、1001 乐园、桂花公社、金水公园、临桂博物馆、盘古山体育公园、桂林师范学院、空港花田）、以及新增的 `中区` 片区（老城核心原先只有十景印章，没有徽标层）。

刻意**没有**迁到 OSM 中心的：尧山景区、桂海晴岚——这两个的 OSM 中心落在可游区外（`inRegion` 为假），现有坐标在可游区内更靠近能走到的入口，按「可导航」优先保留。

## 与其他系统的关系

- 检索：`map.ts` 的 `input.oninput` 把 `mapLandmarks`、`spots`、`shops`、`waterDocks`、公交站、`atlas.search` 合并成结果列表，徽标命中排在道路/山峰之前。
- 拍照/成就：`play/index.ts` 的 `photoLandmarkId()` 用 160 m 半径判「这张照片拍的是哪个徽标」，给地标收集类成就用。
- 出租车/无人机：目的地列表来自徽标与景册，不做单独维护。

## 验收

```sh
npx tsx scripts/test-map-landmarks.mjs
```

- 片区覆盖：7 个片区各 ≥ 5 个徽标，且各至少 1 个 `tier: 1`。
- 元数据：`id` 唯一且不与 `spots` 冲突、`glyph` 恰好 1 字、`sub` ≥ 4 字、`kind` 合法、`tier` 只能 1/2。
- 商业品牌黑名单：`万达`、`万象城`、`恒大`、`海底捞`、`星巴克`、`肯德基`、`麦当劳` 不得出现在 `name`/`sub`（内容规则）。
- 间距：任意两点 ≥ 250 m。
- 越界：`public/world/manifest.json` 存在时，**落在该切片范围内**的徽标必须 `inRegion` 为真。本机自带的 `public/world` 是只覆盖老城的开发切片（325 块），全域判据要另外用生产 `manifest.json` 跑：

```sh
# 用生产的全域 manifest 复核全部徽标（生产下 72 个全部 IN）
npx tsx -e "
import {readFileSync} from 'node:fs'
import {mapLandmarks} from './web/src/play/map-landmarks.ts'
import {inRegion} from './lib/play-region.ts'
const m = JSON.parse(readFileSync('/path/to/prod-manifest.json','utf8'))
console.log(mapLandmarks.filter(l => !inRegion(m, l.x, l.z)).map(l => l.name))
"
```

## 已知边界

- 徽标只保证「点得动、导航得到」，不保证模型跟得上：桂林西站、南站、机场 T2 有模型，荷韵公园、燕湖公园、1001 乐园这类只有场地体块，进去看到的是批量街道。
- 不做逐栋标记：桥、校门、指廊只标一层。
- 新增徽标不需要重烘世界包；`map-landmarks.ts` 是纯客户端数据，随下一次定时发版上线。