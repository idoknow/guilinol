# 地图徽标（地图上的地标点位）

> 状态：现行
> 负责范围：全屏地图/小地图上的地标徽标清单、坐标来源与覆盖口径
> 代码入口：`web/src/play/map-landmarks.ts`、`web/src/play/map.ts`、`web/src/game/checkpoints.ts`、`scripts/test-map-landmarks.mjs`
> 最后核对：2026-12-06

地图上除了景册十景的朱印，还有一层八边形徽标（`mapLandmarks`），表示可以检索、标记导航、打车前往的地标。本文说明这一层覆盖什么、坐标从哪来、多密算合适、怎么验收。

## 徽标与景册印章不是一层

| 层 | 数据 | 作用 | 显示 |
|---|---|---|---|
| 景册十景 | `web/src/play/spots.ts` | 集印进度、实体立牌、直升机环线 | 朱印，走近 24 m 盖章 |
| 地标徽标 | `web/src/play/map-landmarks.ts` | 检索、标记导航、打车目的地 | 八边形，按类型着色 |
| 存档点 | `web/src/game/checkpoints.ts` | 传送、重生位置 | 只出现在传送列表 |
| 世界模型 | `pipeline/landmarks.json` → 世界包 `manifest.landmarks` | 场景里的 GLB | 只在场景里 |

徽标**不并入** `spots`：加一个徽标不会改变集印进度，也不会多一块实体立牌。徽标也**不等于**存档点：存档点要求坐标是能站人的地面，新增徽标不会自动变成存档点。

## 字段与显示规则

`MapLandmark` 字段：`id`、`name`、`short`（缩远时的简称，缺省用 `name`）、`glyph`（印章内单字，必须 1 字）、`kind`、`region`、`tier`（1 = 全域总览常显，2 = 缩放到 `scale >= 0.09` 才显）、`sub`（弹窗副标题）、`keywords`（检索命中词）、`x`、`z`（米，x 东 z 南）。

- `kind` 决定颜色（`map.ts` 的 `landmarkColor`）：`hub` 交通枢纽、`scenic` 公园景区、`civic` 城市地标、`campus` 高校院区。**颜色不表示片区**，片区看弹窗副标题里带的地名。
- 片区：`中区`（老城核心）、`临桂`、`城西`、`城北`、`城南`、`城东`、`东拓`。
- 显示前先过开放区：`map.ts` 的 `activeLandmarks = mapLandmarks.filter(m => built.contains(m.x, m.z))`，越界的徽标不会画出来。所有徽标必须落在生产 `region.local` 内。
- 迷雾联动：未走过的地方不画徽标与名字（`unlocked(x,z)`），个人模式全图已开。
- 学校是安静区：`campus` 徽标的弹窗不出「打车去」按钮（`map.ts` 按 `pin.landmark?.kind === 'campus'` 隐藏），坐标落在校区门口公共街道侧而不是校园内部。

## 坐标口径

优先级从高到低：

1. **世界里有模型**：用 `manifest.landmarks[].position` 的 x/z（改变体量的模型锚点通常就是主入口或主体中心）。
2. **模型在 `pipeline/landmarks.json` 还没进包**：用该条目的 `anchor`（经纬度）按 `lib/projection.ts` 的 `ll2xz` 换算。
3. **没有模型**：用 `atlas.bin` 里同名 `places` 点的坐标（管线从 OSM 要素 representative point 取）。
4. 以上都没有（管线只收了点、没有面）：用 OSM Overpass/Nominatim 同名要素中心，落成 `atlas` 口径的 x/z 后再核一次 `inRegion`。
5. **`campus` 例外**：先按上面取点，再落到 `atlas.roads` 里最近的路面顶点（`c <= 2`、≤150 m 才落），保证徽标在公共街道侧、玩家走得到，也不违反「车辆不能开进校门」。

`atlas.bin` 里的点和徽标不是一回事：`atlas.places` 是「地名」，会出现在检索结果与 0.24 缩放以下的路名层；徽标是「能导航过去的地标」。同名时徽标优先（检索结果里徽标排在地名前）。

开放区外的点按「可导航」优先处理：宁可徽标停在能走到的入口，也不要落在 `inRegion` 为假的位置——那样它会被 `activeLandmarks` 过滤掉，永远不显示。

## 密度约束

- 任意两个徽标 **≥ 250 m**：地图上八边形最小的点击判定是 16 px，全域总览下 250 m 约 11 px，再密就会串。
- 与景册印章 **≥ 160 m**：印章本身占 20 px，叠在一起两边都看不清。
- 同一类设施（桥、校门、机场指廊）只标最外层的入口，不为每座建筑都加一个。

## 与其他系统的关系

- 检索：`map.ts` 的 `input.oninput` 把 `mapLandmarks`、`spots`、`shops`、`waterDocks`、公交站、`atlas.search` 合并成结果列表，徽标命中排在道路/山峰之前。
- 拍照/成就：`play/index.ts` 的 `photoLandmarkId()` 用 160 m 半径判「这张照片拍的是哪个徽标」，给地标收集类成就用。
- 出租车：目的地取自徽标弹窗，`campus` 徽标不出租车按钮；无人机残骸与商铺走各自入口。
- 存档点：与徽标同名的区域存档点在 `web/src/game/checkpoints.ts`，坐标是另外校准过的可站立地面点，允许与徽标相差两三百米；徽标挪动后如果差到 400 m 以上，要一起挪存档点。

## 验收

```sh
npx tsx scripts/test-map-landmarks.mjs
```

- 片区覆盖：7 个片区各 ≥ 5 个徽标，且各至少 1 个 `tier: 1`。
- 元数据：`id` 唯一且不与 `spots` 冲突、`glyph` 恰好 1 字、`sub` ≥ 4 字、`kind` 合法、`tier` 只能 1/2。
- 商业品牌黑名单：`万达`、`万象城`、`恒大`、`海底捞`、`星巴克`、`肯德基`、`麦当劳` 不得出现在 `name`/`sub`（内容规则）。
- 间距：任意两个徽标 ≥ 250 m，且与每个景册印章 ≥ 160 m。
- 越界：`public/world/manifest.json` 存在时，**落在该 manifest bbox 内**的徽标必须 `inRegion` 为真。本机自带的 `public/world` 是只覆盖老城的开发切片（325 块），切片外的徽标要另外用生产 `manifest.json` 跑同一条判据：

```sh
# 用生产的全域 manifest 复核全部徽标（输出空数组即全部在开放区内）
npx tsx -e "
import {readFileSync} from 'node:fs'
import {mapLandmarks} from './web/src/play/map-landmarks.ts'
import {inRegion} from './lib/play-region.ts'
const m = JSON.parse(readFileSync('/path/to/prod-manifest.json','utf8'))
console.log(mapLandmarks.filter(l => !inRegion(m, l.x, l.z)).map(l => l.name))
"
```

`npx tsc -p web --noEmit` 与 `npm run docs:check` 也要过。

## 已知边界

- 徽标只保证「点得动、导航得到」，不保证模型跟得上：桂林西站、南站、机场 T2 有模型，荷韵公园、燕湖公园、1001 乐园这类只有场地体块，进去看到的是批量街道。
- 不做逐栋标记：桥、校门、指廊只标一层。
- 新增徽标不需要重烘世界包；`map-landmarks.ts` 是纯客户端数据，随下一次定时发版上线。
- 新增徽标不会自动出现在存档点列表里，要单独加 `checkpoints.ts` 条目并按 `scripts/check-checkpoint-spawn.mjs` 落地校准。