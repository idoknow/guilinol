# 具名峰实景参考与轮廓剖面

> 状态：现行
> 负责范围：`pipeline/peaks.json` 中 26 座程序化具名峰（象鼻山用 `landmarks/elephant_hill.glb`，不在本表）的实景参考、真实高度、平面尺度、子峰（lobes）与分方位轮廓剖面；供 `pipeline/peak-profiles.json` 与山体造型使用。
> 代码入口：`pipeline/peaks.json`、`pipeline/peak-profiles.json`、`pipeline/karst.py`、`pipeline/peak_sites.py`、`pipeline/peak_reshape.py`、`pipeline/fixes/peak-reshape.json`
> 最后核对：2026-12-08

程序山体目前是按 `peaks.json` 里的 `shoulder`/`taper` 生成旋转体，每座山的竖剖面都是同一条余弦曲线，所以独秀峰不像孤柱、骆驼山不像骆驼、叠彩山没有层叠。本页把每座山的**实景参考链接**、**真实高度**、**平面尺度**、**子峰位置**和**分方位侧视剖面**整理成可机器读取的数据，写进 `pipeline/peak-profiles.json`；这些数据由世界数据修补 `peak-reshape` 烘焙进山体（见下文「山体重塑修补」）。

## 数据格式

`pipeline/peak-profiles.json` 是数组，每座山一项：

| 字段 | 类型 | 说明 |
|---|---|---|
| `name` | string | 与 `pipeline/peaks.json` 的 `name` 一致 |
| `osm` | int | OSM node id，用于核对位置 |
| `lat`、`lon` | number | 峰位（与 `peaks.json` 相同） |
| `heightM` | number | 峰顶高程（米，海拔） |
| `heightKind` | string | 固定 `summit-elevation`：`heightM` 是峰顶海拔 |
| `heightSource` | string | 高度来源，随 `peaks.json` 的 `source` |
| `reliefM` | number | 相对高度（峰顶 − 局部地面） |
| `plan` | object | `widthM`（垂直长轴）、`lengthM`（沿长轴）、`aspect`、`longAxisAzimuth`（0–180，0° = 北、顺时针）、`basis`（怎么来的）、`note` |
| `lobes` | array | 子峰：`name`、`dx`（向东，米）、`dz`（向南，米）、`heightFraction`（0–1，相对本座峰顶）、`radiusM`、`basis`。每座至少一个 `dx=dz=0`、`heightFraction=1` 的主峰 |
| `group` | object? | 只有叠彩山四峰有：`{name: "叠彩山", members: ["明月峰", ...]}`。四座在世界里各自生成山体，组关系只用于 B 段处理鞍部衔接，**不写进 lobes** |
| `profiles` | array | `{azimuth, points, basis, note}`；`points` 是 `[h, r]`，`h` 0→1 从山脚到峰顶，`r` 是相对半径 |
| `features` | array | 显著特征：`kind`、`azimuth`、`heightFraction`、`sizeM`、`note` |
| `refs` | array | `url`、`title`、`license`、`author`、`azimuth`、`distanceM`、`source` |

`profiles` 的 `r` 以该峰四个方位山脚半宽的均值为基准，因此同一条剖面在宽面可以到 1.4–1.6、窄面只有 0.4–0.6；跨山比较只看形状，不看绝对值。所有 `points` 的 `h` 从 0 严格递增到 1，`r` 单调不增，**没有截断上限**。

`lobes` 以峰心为原点：`dx` 向东为正，`dz` 向南为正（即世界坐标 `x += dx`、`z += dz`）。约束由 `npm run check:peaks` 强制：

- 每个 lobe 必须落在本座的平面椭圆里（`lengthM` × `widthM`，按 `longAxisAzimuth` 旋转，≤ 1.05 倍半轴），椭圆外的子峰不写；
- 每座必定有一个 `dx=dz=0`、`heightFraction=1` 的主峰，其余子峰按本座最高的那个归一；
- `radiusM` 量到鞍部（四条射线找“先降后升”的局部最低点；孤立峰退回半高宽），再收到「到最近峰心距离的一半」以内，且不超过 `lengthM/2`；
- lobe 名字不能是 `peaks.json` 里其他山名——叠彩山那类同组山体各自生成，互相登记会让 B 段在同一位置叠出 4 份山体。

## 采集与归一化方法

1. **参考照片**：以 Wikimedia Commons 的 `list=geosearch` 按峰心 2.5 km 半径抓取文件（含文件页链接、拍摄点距离）；文件名或描述对得上山名的优先，方向按拍摄点到峰心的方位角计算，0° = 北、顺时针。照片只作造型参考，**不进仓库、不当贴图**。
2. **真实高度**：沿用 `peaks.json` 的 `target` 与 `source`，本页逐座标注来源；估算值明确写“估算”。`reliefM = 峰顶 − 局部地面`，地面取峰心 200–300 m 环带的中位数。
3. **平面尺度**：用 Mapzen/AWS terrarium z14（约 9 m）DEM 在峰心 270 m 内取高于「地面 + 25% 相对高度」的格点，对 footprint 做主轴分析（PCA）得 `longAxisAzimuth`，沿/垂直主轴的跨度即 `lengthM`/`widthM`。footprint 混进邻峰或街区（宽/长 > 420/520 m、长宽比 < 1.1 或 > 2.6）时改用 OSM 轮廓或照片估计，`plan.basis` 逐座写明。
4. **子峰（lobes）**：同一份 DEM 里找局部极大值（27 m 窗口），先删掉落在本座平面椭圆外、离峰心不到 60 m 的峰顶肩部、以及和其他山同名的项；剩下的按本座最高的子峰归一，峰心补齐主峰。骆驼山、南溪山两座峰心不在最高点，按「峰心 = 主峰」重写（驼身、北峰为 0,0）。叠彩山四峰只保留各自主峰，组关系放 `group`。
5. **侧视剖面**：**不是逐方位实测剪影**。形状取自 7 条峰形类曲线（塔/柱/穹丘/锥/脊/钟形/驼峰；穹丘 `dome` 为陡壁圆顶，r/r₀ 在 h=0.5 处 0.93、0.8 处 0.71、0.94 处 0.44，IDOK-1217 B 段验收时由原先近乎线性收分的锥形改定），山脚半宽取该方位的 DEM 半径，即 `class-curve × dem-radius`；上部收分是类曲线给定的，同一条曲线在不同方位的差别全部来自山脚半径。`basis` 字段如实标成 `class-curve × dem-radius`。照片链接供 B 段逐座核对后微调。
6. **未回填项**：受外网限流影响，`refs[].license` 暂以「许可见文件页」占位，`author` 为空；补全时按文件页的 `LicenseShortName` 与作者填写，不改其他字段。

## 逐座数据

### 伏波山

- OSM：[`node/1618571712`](https://www.openstreetmap.org/node/1618571712)（25.286193, 110.299144）
- 峰顶高程：**213 m**，相对高度约 63.6 m；来源：桂林景点资料 newguilin.com/scenery_view.asp?id=4
- 平面轮廓：沿长轴 118 m、垂直长轴 74 m，长宽比 1.59，长轴 20°（0° = 北、顺时针）；依据：osm 轮廓 + 照片（临江一侧被江水切断）；临漓江西岸，东面是临江陡崖；还珠洞在东麓水面
- 峰形类：`tower`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 21 m | 单峰 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| — | 悬崖 | 90° | 0.55 | 高=45 m | 临漓江的东面陡崖，几乎垂直入水 |
| 还珠洞 | 洞穴 | 90° | 0.02 | 宽=20 m，高=8 m | 东麓临水溶洞，洞内有千佛岩造像 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.92 | 1.47 | 0.83 | 0.77 |
| 0.1 | 0.92 | 1.47 | 0.82 | 0.77 |
| 0.2 | 0.91 | 1.45 | 0.82 | 0.76 |
| 0.3 | 0.9 | 1.43 | 0.81 | 0.75 |
| 0.4 | 0.88 | 1.4 | 0.79 | 0.74 |
| 0.5 | 0.85 | 1.36 | 0.76 | 0.71 |
| 0.6 | 0.81 | 1.3 | 0.73 | 0.68 |
| 0.7 | 0.75 | 1.21 | 0.68 | 0.63 |
| 0.8 | 0.68 | 1.09 | 0.61 | 0.57 |
| 0.88 | 0.6 | 0.97 | 0.54 | 0.51 |
| 0.94 | 0.54 | 0.86 | 0.48 | 0.45 |
| 1 | 0.46 | 0.74 | 0.41 | 0.39 |

参考：

- [伏波山公園 Fuposhan Park - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E4%BC%8F%E6%B3%A2%E5%B1%B1%E5%85%AC%E5%9C%92_Fuposhan_Park_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 54 m
- [Diecai, Guilin, Guangxi, China - panoramio (1).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(1).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 22 m
- [Karst pinnacles, Guilin, China - panoramio.jpg](https://commons.wikimedia.org/wiki/File:Karst_pinnacles%2C_Guilin%2C_China_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 27 m
- [伏波公园状元石 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E4%BC%8F%E6%B3%A2%E5%85%AC%E5%9B%AD%E7%8A%B6%E5%85%83%E7%9F%B3_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 39 m
- [伏波公园 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E4%BC%8F%E6%B3%A2%E5%85%AC%E5%9B%AD_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 43 m
- [Diecai, Guilin, Guangxi, China - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 51 m
- [OSM node/1618571712](https://www.openstreetmap.org/node/1618571712) — ODbL · OpenStreetMap contributors

### 犁头山

- OSM：[`node/3792773488`](https://www.openstreetmap.org/node/3792773488)（25.291498, 110.281358）
- 峰顶高程：**290 m**，相对高度约 133 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 424 m、垂直长轴 308 m，长宽比 1.38，长轴 158°（0° = 北、顺时针）；依据：dem-pca（z14 9 m footprint，限峰心 270 m 内）
- 峰形类：`dome`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 77 m | dem 局部极大（±9 m），半径量到鞍部 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.56 | 1.14 | 1.1 | 1.2 |
| 0.1 | 0.56 | 1.14 | 1.1 | 1.2 |
| 0.2 | 0.55 | 1.13 | 1.09 | 1.19 |
| 0.3 | 0.55 | 1.12 | 1.08 | 1.18 |
| 0.4 | 0.54 | 1.09 | 1.06 | 1.15 |
| 0.5 | 0.52 | 1.06 | 1.02 | 1.12 |
| 0.6 | 0.5 | 1.01 | 0.98 | 1.07 |
| 0.7 | 0.46 | 0.93 | 0.9 | 0.98 |
| 0.8 | 0.4 | 0.81 | 0.78 | 0.85 |
| 0.88 | 0.32 | 0.66 | 0.64 | 0.7 |
| 0.94 | 0.25 | 0.5 | 0.48 | 0.53 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市郊区景色 - panoramio (1).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(1).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 185 m
- [桂林市郊区景色 - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 322 m
- [桂林市郊区景色 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 536 m
- [Xiufeng, Guilin, Guangxi, China - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:Xiufeng%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 748 m
- [西清湖夜景 Night View of Xiqing Lake - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E8%A5%BF%E6%B8%85%E6%B9%96%E5%A4%9C%E6%99%AF_Night_View_of_Xiqing_Lake_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 864 m
- [China Railways DF4B 6531 20130808.jpg](https://commons.wikimedia.org/wiki/File:China_Railways_DF4B_6531_20130808.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 353 m
- [OSM node/3792773488](https://www.openstreetmap.org/node/3792773488) — ODbL · OpenStreetMap contributors

### 穿山

- OSM：[`node/4553931195`](https://www.openstreetmap.org/node/4553931195)（25.253962, 110.299479）
- 峰顶高程：**224 m**，相对高度约 75.9 m；来源：OSM ele（未验证测绘来源）
- 平面轮廓：沿长轴 498 m、垂直长轴 419 m，长宽比 1.19，长轴 76°（0° = 北、顺时针）；依据：dem-pca（z14 9 m footprint，限峰心 270 m 内）；五峰相连，西峰山腰有南北贯通的月岩
- 峰形类：`ridge`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 子峰1 | 72 m | -45 m | 1 | 38 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |
| 子峰2 | 144 m | -72 m | 1 | 38 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |
| 子峰3 | 252 m | -63 m | 1 | 54 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |
| 主峰 | 0 m | 0 m | 1 | 129 m | 峰心主峰 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 月岩 | 穿洞 | 250° | 0.52 | 宽=13.3 m，高=9 m，长=31 m | 西峰山腰南北贯通，洞底高出小东江水面约 39 m |
| 五峰 | 多峰 | 76° | 1 | 宽=500 m | 五个峰头沿长轴排列，见 lobes |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.94 | 1.18 | 0.83 | 1.05 |
| 0.1 | 0.94 | 1.18 | 0.83 | 1.05 |
| 0.2 | 0.94 | 1.18 | 0.83 | 1.05 |
| 0.3 | 0.94 | 1.18 | 0.83 | 1.04 |
| 0.4 | 0.93 | 1.17 | 0.82 | 1.04 |
| 0.5 | 0.92 | 1.15 | 0.81 | 1.02 |
| 0.6 | 0.89 | 1.11 | 0.78 | 0.98 |
| 0.7 | 0.82 | 1.03 | 0.73 | 0.92 |
| 0.8 | 0.72 | 0.9 | 0.63 | 0.8 |
| 0.88 | 0.57 | 0.72 | 0.51 | 0.64 |
| 0.94 | 0.4 | 0.5 | 0.36 | 0.45 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [Chuanshan Park 20250204 16.jpg](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20250204_16.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 221 m
- [Chuanshan Park 20250204 17.jpg](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20250204_17.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 221 m
- [Chuanshan Park 20250204 18.jpg](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20250204_18.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 221 m
- [Chuanshan Park 20250204 15.jpg](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20250204_15.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 221 m
- [Chuanshan Park 20250204 19.jpg](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20250204_19.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 225 m
- [Chuanshan Park 20250204 20.jpg](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20250204_20.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 225 m
- [OSM node/4553931195](https://www.openstreetmap.org/node/4553931195) — ODbL · OpenStreetMap contributors

### 明月峰

- OSM：[`node/4780961462`](https://www.openstreetmap.org/node/4780961462)（25.293235, 110.298895）
- 峰顶高程：**223 m**，相对高度约 74.8 m；来源：JICA 桂林市旅游发展总体规划 11377884_05
- 平面轮廓：沿长轴 340 m、垂直长轴 231 m，长宽比 1.47，长轴 80°（0° = 北、顺时针）；依据：dem-pca（z14 9 m footprint，限峰心 270 m 内）；叠彩山北峰，峰顶有拿云亭，南与仙鹤峰、四望山连成一组
- 峰形类：`ridge`
- 山体组：叠彩山（明月峰、仙鹤峰、四望山、于越山），各自独立生成，组关系见 `group` 字段

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 65 m | 峰心主峰（组内只保留本座，组关系见 group） |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 拿云亭 | 峰顶建筑 | 0° | 1 | 高=6 m | 峰顶观景亭 |
| — | 鞍部 | 180° | 0.45 | — | 与于越山之间的鞍部，风洞在此 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 1.16 | 0.91 | 1.12 | 0.81 |
| 0.1 | 1.16 | 0.91 | 1.12 | 0.81 |
| 0.2 | 1.16 | 0.91 | 1.12 | 0.81 |
| 0.3 | 1.16 | 0.91 | 1.11 | 0.8 |
| 0.4 | 1.15 | 0.91 | 1.11 | 0.8 |
| 0.5 | 1.13 | 0.89 | 1.09 | 0.78 |
| 0.6 | 1.09 | 0.86 | 1.05 | 0.76 |
| 0.7 | 1.02 | 0.8 | 0.98 | 0.7 |
| 0.8 | 0.88 | 0.7 | 0.85 | 0.61 |
| 0.88 | 0.71 | 0.56 | 0.68 | 0.49 |
| 0.94 | 0.5 | 0.39 | 0.48 | 0.35 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [Diecai, Guilin, Guangxi, China - panoramio (4).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(4).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 33 m
- [Diecai, Guilin, Guangxi, China - panoramio (5).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(5).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 71 m
- [游走两江四湖-桂穿越 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E6%B8%B8%E8%B5%B0%E4%B8%A4%E6%B1%9F%E5%9B%9B%E6%B9%96-%E6%A1%82%E7%A9%BF%E8%B6%8A_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 72 m
- [Diecai, Guilin, Guangxi, China - panoramio (6).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(6).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 107 m
- [Diecai, Guilin, Guangxi, China - panoramio (7).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(7).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 111 m
- [广西.桂林.伏波山 - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:%E5%B9%BF%E8%A5%BF.%E6%A1%82%E6%9E%97.%E4%BC%8F%E6%B3%A2%E5%B1%B1_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 112 m
- [OSM node/4780961462](https://www.openstreetmap.org/node/4780961462) — ODbL · OpenStreetMap contributors

### 仙鹤峰

- OSM：[`node/4780961463`](https://www.openstreetmap.org/node/4780961463)（25.29364, 110.295667）
- 峰顶高程：**213 m**，相对高度约 60 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 150 m、垂直长轴 120 m，长宽比 1.25，长轴 60°（0° = 北、顺时针）；依据：人工（与明月峰、四望山连体，DEM 分不开）；叠彩山组中峰
- 峰形类：`dome`
- 山体组：叠彩山（明月峰、仙鹤峰、四望山、于越山），各自独立生成，组关系见 `group` 字段

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 34 m | 峰心主峰（组内只保留本座，组关系见 group） |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.7 | 1.01 | 1.16 | 1.13 |
| 0.1 | 0.7 | 1.01 | 1.16 | 1.13 |
| 0.2 | 0.69 | 1.0 | 1.15 | 1.12 |
| 0.3 | 0.69 | 0.99 | 1.14 | 1.11 |
| 0.4 | 0.67 | 0.97 | 1.11 | 1.08 |
| 0.5 | 0.65 | 0.94 | 1.08 | 1.05 |
| 0.6 | 0.62 | 0.9 | 1.03 | 1.01 |
| 0.7 | 0.57 | 0.83 | 0.95 | 0.93 |
| 0.8 | 0.5 | 0.72 | 0.82 | 0.8 |
| 0.88 | 0.41 | 0.59 | 0.67 | 0.66 |
| 0.94 | 0.31 | 0.44 | 0.51 | 0.5 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [Diecai, Guilin, Guangxi, China - panoramio (9).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(9).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 98 m
- [Diecai, Guilin, Guangxi, China - panoramio (10).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(10).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 164 m
- [Noční Guilin - panoramio.jpg](https://commons.wikimedia.org/wiki/File:No%C4%8Dn%C3%AD_Guilin_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 203 m
- [叠彩路边 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E5%8F%A0%E5%BD%A9%E8%B7%AF%E8%BE%B9_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 213 m
- [Diecai, Guilin, Guangxi, China - panoramio (11).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(11).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 220 m
- [Diecai, Guilin, Guangxi, China - panoramio (8).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(8).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 226 m
- [OSM node/4780961463](https://www.openstreetmap.org/node/4780961463) — ODbL · OpenStreetMap contributors

### 四望山

- OSM：[`node/4780961464`](https://www.openstreetmap.org/node/4780961464)（25.292591, 110.295688）
- 峰顶高程：**231 m**，相对高度约 77.2 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 383 m、垂直长轴 249 m，长宽比 1.54，长轴 68°（0° = 北、顺时针）；依据：dem-pca（z14 9 m footprint，限峰心 270 m 内）；叠彩山南峰，与明月峰、仙鹤峰、于越山同属一个山体
- 峰形类：`dome`
- 山体组：叠彩山（明月峰、仙鹤峰、四望山、于越山），各自独立生成，组关系见 `group` 字段

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 70 m | 峰心主峰（组内只保留本座，组关系见 group） |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.68 | 1.27 | 1.16 | 0.9 |
| 0.1 | 0.68 | 1.27 | 1.16 | 0.9 |
| 0.2 | 0.67 | 1.26 | 1.15 | 0.89 |
| 0.3 | 0.67 | 1.24 | 1.14 | 0.88 |
| 0.4 | 0.65 | 1.22 | 1.11 | 0.86 |
| 0.5 | 0.63 | 1.18 | 1.08 | 0.84 |
| 0.6 | 0.61 | 1.13 | 1.03 | 0.8 |
| 0.7 | 0.56 | 1.04 | 0.95 | 0.74 |
| 0.8 | 0.48 | 0.9 | 0.82 | 0.64 |
| 0.88 | 0.39 | 0.74 | 0.67 | 0.52 |
| 0.94 | 0.3 | 0.56 | 0.51 | 0.4 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [Diecai, Guilin, Guangxi, China - panoramio (4).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(4).jpg) — Wikimedia Commons（许可见文件页）
- [Diecai, Guilin, Guangxi, China - panoramio (5).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(5).jpg) — Wikimedia Commons（许可见文件页）
- [游走两江四湖-桂穿越 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E6%B8%B8%E8%B5%B0%E4%B8%A4%E6%B1%9F%E5%9B%9B%E6%B9%96-%E6%A1%82%E7%A9%BF%E8%B6%8A_-_panoramio.jpg) — Wikimedia Commons（许可见文件页）
- [Diecai, Guilin, Guangxi, China - panoramio (6).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(6).jpg) — Wikimedia Commons（许可见文件页）
- [OSM node/4780961464](https://www.openstreetmap.org/node/4780961464) — ODbL · OpenStreetMap contributors

### 于越山

- OSM：[`node/4780961465`](https://www.openstreetmap.org/node/4780961465)（25.292155, 110.297969）
- 峰顶高程：**194 m**，相对高度约 46.5 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 320 m、垂直长轴 220 m，长宽比 1.45，长轴 70°（0° = 北、顺时针）；依据：人工（与明月峰连体，DEM footprint 混入鞍部）；叠彩山组西侧低峰，北面与明月峰隔鞍部
- 峰形类：`dome`
- 山体组：叠彩山（明月峰、仙鹤峰、四望山、于越山），各自独立生成，组关系见 `group` 字段

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 62 m | 峰心主峰（组内只保留本座，组关系见 group） |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.96 | 1.48 | 0.81 | 0.74 |
| 0.1 | 0.96 | 1.48 | 0.81 | 0.74 |
| 0.2 | 0.95 | 1.47 | 0.8 | 0.73 |
| 0.3 | 0.94 | 1.45 | 0.79 | 0.73 |
| 0.4 | 0.92 | 1.42 | 0.78 | 0.71 |
| 0.5 | 0.89 | 1.38 | 0.75 | 0.69 |
| 0.6 | 0.85 | 1.32 | 0.72 | 0.66 |
| 0.7 | 0.79 | 1.21 | 0.66 | 0.61 |
| 0.8 | 0.68 | 1.05 | 0.58 | 0.53 |
| 0.88 | 0.56 | 0.86 | 0.47 | 0.43 |
| 0.94 | 0.42 | 0.65 | 0.36 | 0.33 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [Elephant Trunk Hill -Cage -Guilin -China - panoramio.jpg](https://commons.wikimedia.org/wiki/File:Elephant_Trunk_Hill_-Cage_-Guilin_-China_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 18 m
- [Diecai, Guilin, Guangxi, China - panoramio (7).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(7).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 46 m
- [Diecai, Guilin, Guangxi, China - panoramio (8).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(8).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 59 m
- [Diecai, Guilin, Guangxi, China - panoramio (5).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(5).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 81 m
- [Diecai, Guilin, Guangxi, China - panoramio (6).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(6).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 87 m
- [Diecai, Guilin, Guangxi, China - panoramio (11).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(11).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 91 m
- [OSM node/4780961465](https://www.openstreetmap.org/node/4780961465) — ODbL · OpenStreetMap contributors

### 独秀峰

- OSM：[`node/5981119758`](https://www.openstreetmap.org/node/5981119758)（25.286138, 110.294908）
- 峰顶高程：**220 m**，相对高度约 65.6 m；来源：OSM ele（未验证测绘来源）
- 平面轮廓：沿长轴 62 m、垂直长轴 54 m，长宽比 1.15，长轴 20°（0° = 北、顺时针）；依据：文献/照片（9 m DEM 量到的是王城城台，已剔除）；“南天一柱”，近乎直立的孤柱，顶面狭小
- 峰形类：`belfry`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 15 m | 单峰 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 南天一柱 | 柱状体 | 180° | 0.5 | 宽=50 m | 孤柱状，四面陡壁，顶面狭小 |
| 独秀峰登山道 | 登山道 | 300° | 0.4 | 宽=2 m | 西侧石阶上山，山顶有独秀亭 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 1.03 | 0.9 | 1.1 | 0.97 |
| 0.1 | 1.03 | 0.89 | 1.1 | 0.96 |
| 0.2 | 1.03 | 0.89 | 1.1 | 0.96 |
| 0.3 | 1.03 | 0.89 | 1.09 | 0.96 |
| 0.4 | 1.02 | 0.89 | 1.09 | 0.95 |
| 0.5 | 1.02 | 0.88 | 1.09 | 0.95 |
| 0.6 | 1.02 | 0.88 | 1.08 | 0.95 |
| 0.7 | 1.01 | 0.88 | 1.08 | 0.95 |
| 0.8 | 0.79 | 0.69 | 0.85 | 0.74 |
| 0.88 | 0.52 | 0.45 | 0.56 | 0.49 |
| 0.94 | 0.31 | 0.27 | 0.33 | 0.29 |
| 1 | 0.08 | 0.07 | 0.09 | 0.08 |

参考：

- [Guilin - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:Guilin_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 10 m
- [Guilin - panoramio (1).jpg](https://commons.wikimedia.org/wiki/File:Guilin_-_panoramio_(1).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 36 m
- [中山不死碑 Monument of Dr Sun Yet-sen - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E4%B8%AD%E5%B1%B1%E4%B8%8D%E6%AD%BB%E7%A2%91_Monument_of_Dr_Sun_Yet-sen_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 64 m
- [桂林貢院 Guilin Examination Hall - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E8%B2%A2%E9%99%A2_Guilin_Examination_Hall_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 132 m
- [御碑亭 Yubei Pavilion - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E5%BE%A1%E7%A2%91%E4%BA%AD_Yubei_Pavilion_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 138 m
- [國學堂 Guoxue Hall - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E5%9C%8B%E5%AD%B8%E5%A0%82_Guoxue_Hall_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 143 m
- [OSM node/5981119758](https://www.openstreetmap.org/node/5981119758) — ODbL · OpenStreetMap contributors

### 骆驼山

- OSM：[`node/6316468647`](https://www.openstreetmap.org/node/6316468647)（25.272791, 110.308231）
- 峰顶高程：**187.8 m**，相对高度约 28 m；来源：资料：桂林市体育局《桂林十二时辰 最佳旅游路线》
- 平面轮廓：沿长轴 196 m、垂直长轴 90 m，长宽比 2.18，长轴 90°（0° = 北、顺时针）；依据：osm 轮廓 + 照片（山体仅约 200 m，9 m DEM 量不出）；东西向驼峰，东端驼首低、西端驼身隆起
- 峰形类：`camel`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 驼身 | 0 m | 0 m | 1 | 58 m | 照片（峰心为主峰） |
| 驼首 | 95 m | 0 m | 0.62 | 23 m | 照片，按最近峰心一半收边 |
| 鞍部 | 50 m | 0 m | 0.55 | 23 m | 照片，按最近峰心一半收边 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 驼身/驼首 | 多峰 | 90° | 1 | 宽=196 m | 西端驼身隆起、东端驼首低，鞍部在中间 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.62 | 1.4 | 0.64 | 1.34 |
| 0.1 | 0.61 | 1.39 | 0.64 | 1.34 |
| 0.2 | 0.61 | 1.38 | 0.64 | 1.33 |
| 0.3 | 0.61 | 1.38 | 0.63 | 1.32 |
| 0.4 | 0.6 | 1.37 | 0.63 | 1.32 |
| 0.5 | 0.6 | 1.36 | 0.63 | 1.31 |
| 0.6 | 0.52 | 1.19 | 0.55 | 1.14 |
| 0.7 | 0.4 | 0.91 | 0.42 | 0.88 |
| 0.8 | 0.29 | 0.66 | 0.3 | 0.63 |
| 0.88 | 0.2 | 0.46 | 0.21 | 0.44 |
| 0.94 | 0.14 | 0.31 | 0.14 | 0.3 |
| 1 | 0.07 | 0.17 | 0.08 | 0.16 |

参考：

- [桂林市七星公园景色 - panoramio (11).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(11).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 14 m
- [Guilin - páv - panoramio.jpg](https://commons.wikimedia.org/wiki/File:Guilin_-_p%C3%A1v_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 52 m
- [桂林市七星公园景色 - panoramio (26).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(26).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 60 m
- [Guililn - panda červená - panoramio.jpg](https://commons.wikimedia.org/wiki/File:Guililn_-_panda_%C4%8Derven%C3%A1_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 63 m
- [桂林市七星公园景色 - panoramio (37).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(37).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 64 m
- [七星公园 - panoramio (3).jpg](https://commons.wikimedia.org/wiki/File:%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD_-_panoramio_(3).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 85 m
- [OSM node/6316468647](https://www.openstreetmap.org/node/6316468647) — ODbL · OpenStreetMap contributors

### 普陀山

- OSM：[`node/6316468650`](https://www.openstreetmap.org/node/6316468650)（25.275759, 110.307333）
- 峰顶高程：**265 m**，相对高度约 112.7 m；来源：资料：桂林七星区政府《区情概况·自然环境》
- 平面轮廓：沿长轴 510 m、垂直长轴 382 m，长宽比 1.34，长轴 90°（0° = 北、顺时针）；依据：dem-radius（四方位山脚半宽插值，人工校正）；七星公园主体，山腹有七星岩
- 峰形类：`dome`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 子峰1 | 153 m | -63 m | 1 | 56 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |
| 主峰 | 0 m | 0 m | 1 | 86 m | dem 局部极大（±9 m），半径量到鞍部 |
| 子峰3 | 261 m | -36 m | 0.91 | 56 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 七星岩口 | 洞穴 | 300° | 0.28 | 宽=30 m，高=15 m | 山腹溶洞，两个洞口分别朝西南和东北 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.9 | 1.35 | 0.82 | 0.94 |
| 0.1 | 0.9 | 1.35 | 0.82 | 0.94 |
| 0.2 | 0.89 | 1.34 | 0.81 | 0.93 |
| 0.3 | 0.88 | 1.32 | 0.8 | 0.92 |
| 0.4 | 0.86 | 1.3 | 0.79 | 0.9 |
| 0.5 | 0.84 | 1.26 | 0.76 | 0.87 |
| 0.6 | 0.8 | 1.2 | 0.73 | 0.84 |
| 0.7 | 0.74 | 1.11 | 0.67 | 0.77 |
| 0.8 | 0.64 | 0.96 | 0.58 | 0.67 |
| 0.88 | 0.52 | 0.78 | 0.48 | 0.55 |
| 0.94 | 0.4 | 0.59 | 0.36 | 0.41 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市七星公园景色 - panoramio (9).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(9).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 77 m
- [桂林市七星公园景色 - panoramio (8).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(8).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 104 m
- [桂林市七星公园景色 - panoramio (39).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(39).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 108 m
- [桂林市七星公园景色 - panoramio (38).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(38).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 126 m
- [桂林市七星公园景色 - panoramio (36).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(36).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 126 m
- [桂林市七星公园景色 - panoramio (30).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(30).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 149 m
- [OSM node/6316468650](https://www.openstreetmap.org/node/6316468650) — ODbL · OpenStreetMap contributors

### 宝积山

- OSM：[`node/6318048584`](https://www.openstreetmap.org/node/6318048584)（25.291204, 110.291724）
- 峰顶高程：**210 m**，相对高度约 52.8 m；来源：资料：《广西文物考古报告集 1950–1990》宝积岩遗址
- 平面轮廓：沿长轴 160 m、垂直长轴 120 m，长宽比 1.33，长轴 45°（0° = 北、顺时针）；依据：osm 轮廓（山体小，DEM 混入西侧城区）
- 峰形类：`dome`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 34 m | 单峰 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 宝积岩 | 洞穴 | 200° | 0.25 | 宽=6 m，高=4 m | 旧石器时代洞穴遗址 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.69 | 1.53 | 1.1 | 0.69 |
| 0.1 | 0.69 | 1.53 | 1.1 | 0.69 |
| 0.2 | 0.68 | 1.51 | 1.09 | 0.68 |
| 0.3 | 0.68 | 1.5 | 1.08 | 0.68 |
| 0.4 | 0.66 | 1.47 | 1.06 | 0.66 |
| 0.5 | 0.64 | 1.42 | 1.02 | 0.64 |
| 0.6 | 0.61 | 1.36 | 0.98 | 0.61 |
| 0.7 | 0.57 | 1.25 | 0.9 | 0.57 |
| 0.8 | 0.49 | 1.09 | 0.78 | 0.49 |
| 0.88 | 0.4 | 0.89 | 0.64 | 0.4 |
| 0.94 | 0.3 | 0.67 | 0.48 | 0.3 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [Noční Guilin - panoramio.jpg](https://commons.wikimedia.org/wiki/File:No%C4%8Dn%C3%AD_Guilin_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 281 m
- [西清湖夜景 Night View of Xiqing Lake - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E8%A5%BF%E6%B8%85%E6%B9%96%E5%A4%9C%E6%99%AF_Night_View_of_Xiqing_Lake_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 317 m
- [桂林市区景色 - panoramio (11).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(11).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 355 m
- [御碑亭 Yubei Pavilion - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E5%BE%A1%E7%A2%91%E4%BA%AD_Yubei_Pavilion_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 522 m
- [Diecai, Guilin, Guangxi, China - panoramio (9).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(9).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 538 m
- [桂林貢院 Guilin Examination Hall - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E8%B2%A2%E9%99%A2_Guilin_Examination_Hall_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 546 m
- [OSM node/6318048584](https://www.openstreetmap.org/node/6318048584) — ODbL · OpenStreetMap contributors

### 老人山

- OSM：[`node/6327029379`](https://www.openstreetmap.org/node/6327029379)（25.291789, 110.287911）
- 峰顶高程：**291 m**，相对高度约 134.5 m；来源：资料：百度百科 桂林市老人山
- 平面轮廓：沿长轴 480 m、垂直长轴 410 m，长宽比 1.17，长轴 90°（0° = 北、顺时针）；依据：dem-radius（四方位山脚半宽插值，人工校正）；近方形山体、东西略长，南望轮廓似老人侧脸
- 峰形类：`ridge`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 子峰1 | -234 m | 18 m | 1 | 117 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |
| 主峰 | 0 m | 0 m | 1 | 101 m | 峰心主峰 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 老人侧脸 | 侧脸轮廓 | 180° | 0.75 | 宽=80 m | 南望轮廓似老人头部侧面 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.67 | 1.12 | 1.17 | 1.03 |
| 0.1 | 0.67 | 1.12 | 1.17 | 1.03 |
| 0.2 | 0.67 | 1.12 | 1.17 | 1.03 |
| 0.3 | 0.67 | 1.12 | 1.17 | 1.03 |
| 0.4 | 0.67 | 1.11 | 1.16 | 1.02 |
| 0.5 | 0.66 | 1.09 | 1.14 | 1.01 |
| 0.6 | 0.63 | 1.05 | 1.1 | 0.97 |
| 0.7 | 0.59 | 0.98 | 1.02 | 0.9 |
| 0.8 | 0.51 | 0.85 | 0.89 | 0.79 |
| 0.88 | 0.41 | 0.68 | 0.71 | 0.63 |
| 0.94 | 0.29 | 0.48 | 0.5 | 0.44 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [西清湖夜景 Night View of Xiqing Lake - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E8%A5%BF%E6%B8%85%E6%B9%96%E5%A4%9C%E6%99%AF_Night_View_of_Xiqing_Lake_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 252 m
- [Noční Guilin - panoramio.jpg](https://commons.wikimedia.org/wiki/File:No%C4%8Dn%C3%AD_Guilin_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 608 m
- [Xiufeng, Guilin, Guangxi, China - panoramio (3).jpg](https://commons.wikimedia.org/wiki/File:Xiufeng%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(3).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 632 m
- [桂林市区景色 - panoramio (11).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(11).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 701 m
- [桂林市街道景色 - panoramio (162).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(162).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 756 m
- [桂林市郊区景色 - panoramio (1).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(1).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 766 m
- [OSM node/6327029379](https://www.openstreetmap.org/node/6327029379) — ODbL · OpenStreetMap contributors

### 骝马山

- OSM：[`node/6327033758`](https://www.openstreetmap.org/node/6327033758)（25.288075, 110.281313）
- 峰顶高程：**231 m**，相对高度约 73.9 m；来源：资料：《桂林晚报》2026-02-06 引《桂林市志》
- 平面轮廓：沿长轴 300 m、垂直长轴 220 m，长宽比 1.36，长轴 60°（0° = 北、顺时针）；依据：人工（DEM 把东侧街区算进山脚）
- 峰形类：`dome`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 81 m | dem 局部极大（±9 m），半径量到鞍部 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.75 | 0.94 | 1.07 | 1.24 |
| 0.1 | 0.75 | 0.94 | 1.07 | 1.24 |
| 0.2 | 0.74 | 0.93 | 1.06 | 1.23 |
| 0.3 | 0.73 | 0.92 | 1.05 | 1.22 |
| 0.4 | 0.72 | 0.9 | 1.03 | 1.19 |
| 0.5 | 0.7 | 0.87 | 1.0 | 1.15 |
| 0.6 | 0.67 | 0.84 | 0.95 | 1.1 |
| 0.7 | 0.61 | 0.77 | 0.88 | 1.02 |
| 0.8 | 0.53 | 0.67 | 0.76 | 0.88 |
| 0.88 | 0.43 | 0.55 | 0.62 | 0.72 |
| 0.94 | 0.33 | 0.41 | 0.47 | 0.55 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市郊区景色 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 259 m
- [桂林市郊区景色 - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 278 m
- [Xiufeng, Guilin, Guangxi, China - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:Xiufeng%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 509 m
- [桂林市郊区景色 - panoramio (1).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(1).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 546 m
- [游走两江四湖-桂穿越 - panoramio (1).jpg](https://commons.wikimedia.org/wiki/File:%E6%B8%B8%E8%B5%B0%E4%B8%A4%E6%B1%9F%E5%9B%9B%E6%B9%96-%E6%A1%82%E7%A9%BF%E8%B6%8A_-_panoramio_(1).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 650 m
- [桂林市区景色 - panoramio (3).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(3).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 667 m
- [OSM node/6327033758](https://www.openstreetmap.org/node/6327033758) — ODbL · OpenStreetMap contributors

### 雉山

- OSM：[`node/6329025747`](https://www.openstreetmap.org/node/6329025747)（25.261997, 110.286482）
- 峰顶高程：**202.7 m**，相对高度约 50.7 m；来源：资料：《桂林市志·山水志》雉山条（转引）
- 平面轮廓：沿长轴 150 m、垂直长轴 110 m，长宽比 1.36，长轴 65°（0° = 北、顺时针）；依据：dem 主轴 + 人工（东侧被铁路路堤切断）；东侧被铁路路堤切断，锥状孤峰
- 峰形类：`cone`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 31 m | 单峰 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 1.02 | 0.72 | 1.28 | 0.98 |
| 0.1 | 0.93 | 0.66 | 1.17 | 0.9 |
| 0.2 | 0.84 | 0.6 | 1.06 | 0.82 |
| 0.3 | 0.75 | 0.53 | 0.95 | 0.73 |
| 0.4 | 0.66 | 0.47 | 0.83 | 0.64 |
| 0.5 | 0.57 | 0.4 | 0.71 | 0.55 |
| 0.6 | 0.47 | 0.33 | 0.59 | 0.45 |
| 0.7 | 0.36 | 0.26 | 0.45 | 0.35 |
| 0.8 | 0.25 | 0.18 | 0.31 | 0.24 |
| 0.88 | 0.15 | 0.11 | 0.19 | 0.15 |
| 0.94 | 0.08 | 0.06 | 0.1 | 0.08 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [雉山石刻 9443.jpg](https://commons.wikimedia.org/wiki/File:%E9%9B%89%E5%B1%B1%E7%9F%B3%E5%88%BB_9443.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 46 m
- [雉山石刻 9417.jpg](https://commons.wikimedia.org/wiki/File:%E9%9B%89%E5%B1%B1%E7%9F%B3%E5%88%BB_9417.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 53 m
- [雉山石刻 9413.jpg](https://commons.wikimedia.org/wiki/File:%E9%9B%89%E5%B1%B1%E7%9F%B3%E5%88%BB_9413.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 53 m
- [雉山石刻 9430.jpg](https://commons.wikimedia.org/wiki/File:%E9%9B%89%E5%B1%B1%E7%9F%B3%E5%88%BB_9430.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 54 m
- [雉山石刻 9416.jpg](https://commons.wikimedia.org/wiki/File:%E9%9B%89%E5%B1%B1%E7%9F%B3%E5%88%BB_9416.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 54 m
- [雉山石刻 9427.jpg](https://commons.wikimedia.org/wiki/File:%E9%9B%89%E5%B1%B1%E7%9F%B3%E5%88%BB_9427.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 55 m
- [OSM node/6329025747](https://www.openstreetmap.org/node/6329025747) — ODbL · OpenStreetMap contributors

### 塔山

- OSM：[`node/6337543756`](https://www.openstreetmap.org/node/6337543756)（25.254962, 110.295227）
- 峰顶高程：**194 m**，相对高度约 46.2 m；来源：OSM ele（未验证测绘来源）
- 平面轮廓：沿长轴 108 m、垂直长轴 96 m，长宽比 1.13，长轴 0°（0° = 北、顺时针）；依据：dem-radius（四方位山脚半宽插值，人工校正）；山顶有普贤塔，山下小东江与漓江汇流
- 峰形类：`spire`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 27 m | 峰心主峰 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 普贤塔 | 峰顶建筑 | 0° | 1 | 高=14 m | 实心喇嘛塔，明代 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.75 | 0.94 | 1.37 | 0.94 |
| 0.1 | 0.74 | 0.93 | 1.36 | 0.93 |
| 0.2 | 0.72 | 0.91 | 1.33 | 0.91 |
| 0.3 | 0.7 | 0.89 | 1.3 | 0.89 |
| 0.4 | 0.67 | 0.85 | 1.24 | 0.85 |
| 0.5 | 0.63 | 0.8 | 1.17 | 0.8 |
| 0.6 | 0.58 | 0.74 | 1.07 | 0.74 |
| 0.7 | 0.52 | 0.65 | 0.95 | 0.65 |
| 0.8 | 0.44 | 0.55 | 0.8 | 0.55 |
| 0.88 | 0.36 | 0.45 | 0.66 | 0.45 |
| 0.94 | 0.29 | 0.37 | 0.54 | 0.37 |
| 1 | 0.22 | 0.28 | 0.41 | 0.28 |

参考：

- [兴进塔山周年庆典 22.jpg](https://commons.wikimedia.org/wiki/File:%E5%85%B4%E8%BF%9B%E5%A1%94%E5%B1%B1%E5%91%A8%E5%B9%B4%E5%BA%86%E5%85%B8_22.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 152 m
- [兴进塔山周年庆典 11.jpg](https://commons.wikimedia.org/wiki/File:%E5%85%B4%E8%BF%9B%E5%A1%94%E5%B1%B1%E5%91%A8%E5%B9%B4%E5%BA%86%E5%85%B8_11.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 188 m
- [兴进塔山周年庆典 21.jpg](https://commons.wikimedia.org/wiki/File:%E5%85%B4%E8%BF%9B%E5%A1%94%E5%B1%B1%E5%91%A8%E5%B9%B4%E5%BA%86%E5%85%B8_21.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 193 m
- [兴进塔山周年庆典 10.jpg](https://commons.wikimedia.org/wiki/File:%E5%85%B4%E8%BF%9B%E5%A1%94%E5%B1%B1%E5%91%A8%E5%B9%B4%E5%BA%86%E5%85%B8_10.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 205 m
- [兴进塔山周年庆典 12.jpg](https://commons.wikimedia.org/wiki/File:%E5%85%B4%E8%BF%9B%E5%A1%94%E5%B1%B1%E5%91%A8%E5%B9%B4%E5%BA%86%E5%85%B8_12.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 209 m
- [兴进塔山周年庆典 17.jpg](https://commons.wikimedia.org/wiki/File:%E5%85%B4%E8%BF%9B%E5%A1%94%E5%B1%B1%E5%91%A8%E5%B9%B4%E5%BA%86%E5%85%B8_17.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 211 m
- [OSM node/6337543756](https://www.openstreetmap.org/node/6337543756) — ODbL · OpenStreetMap contributors

### 铁封山

- OSM：[`node/6360310148`](https://www.openstreetmap.org/node/6360310148)（25.296372, 110.294482）
- 峰顶高程：**248.6 m**，相对高度约 96.1 m；来源：资料：中国文化研究院《桂林的山“奇”在哪里？》
- 平面轮廓：沿长轴 404 m、垂直长轴 282 m，长宽比 1.43，长轴 90°（0° = 北、顺时针）；依据：dem-radius（四方位山脚半宽插值，人工校正）
- 峰形类：`ridge`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 79 m | 单峰 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.87 | 1.52 | 0.77 | 0.84 |
| 0.1 | 0.87 | 1.52 | 0.77 | 0.84 |
| 0.2 | 0.87 | 1.52 | 0.77 | 0.84 |
| 0.3 | 0.87 | 1.51 | 0.77 | 0.84 |
| 0.4 | 0.87 | 1.5 | 0.76 | 0.83 |
| 0.5 | 0.85 | 1.48 | 0.75 | 0.82 |
| 0.6 | 0.82 | 1.42 | 0.72 | 0.79 |
| 0.7 | 0.76 | 1.33 | 0.67 | 0.73 |
| 0.8 | 0.67 | 1.15 | 0.59 | 0.64 |
| 0.88 | 0.53 | 0.92 | 0.47 | 0.51 |
| 0.94 | 0.37 | 0.65 | 0.33 | 0.36 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市区景色 - panoramio (23).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(23).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 181 m
- [叠彩路边 - panoramio (1).jpg](https://commons.wikimedia.org/wiki/File:%E5%8F%A0%E5%BD%A9%E8%B7%AF%E8%BE%B9_-_panoramio_(1).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 352 m
- [叠彩路边 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E5%8F%A0%E5%BD%A9%E8%B7%AF%E8%BE%B9_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 378 m
- [Noční Guilin - panoramio.jpg](https://commons.wikimedia.org/wiki/File:No%C4%8Dn%C3%AD_Guilin_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 397 m
- [Diecai, Guilin, Guangxi, China - panoramio (9).jpg](https://commons.wikimedia.org/wiki/File:Diecai%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(9).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 402 m
- [桂林市区景色 - panoramio (18).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(18).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 403 m
- [OSM node/6360310148](https://www.openstreetmap.org/node/6360310148) — ODbL · OpenStreetMap contributors

### 鹦鹉山

- OSM：[`node/6360310177`](https://www.openstreetmap.org/node/6360310177)（25.295829, 110.291651）
- 峰顶高程：**269.3 m**，相对高度约 112.6 m；来源：资料：百度百科 鹦鹉山（桂林）
- 平面轮廓：沿长轴 230 m、垂直长轴 130 m，长宽比 1.77，长轴 90°（0° = 北、顺时针）；依据：osm 轮廓（DEM footprint 不足）
- 峰形类：`dome`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 36 m | 单峰 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.68 | 1.02 | 0.75 | 1.56 |
| 0.1 | 0.68 | 1.02 | 0.75 | 1.56 |
| 0.2 | 0.67 | 1.01 | 0.74 | 1.54 |
| 0.3 | 0.67 | 1.0 | 0.73 | 1.53 |
| 0.4 | 0.65 | 0.98 | 0.72 | 1.5 |
| 0.5 | 0.63 | 0.95 | 0.7 | 1.45 |
| 0.6 | 0.61 | 0.91 | 0.67 | 1.39 |
| 0.7 | 0.56 | 0.84 | 0.61 | 1.28 |
| 0.8 | 0.48 | 0.72 | 0.53 | 1.11 |
| 0.88 | 0.39 | 0.59 | 0.43 | 0.9 |
| 0.94 | 0.3 | 0.45 | 0.33 | 0.69 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市区景色 - panoramio (23).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(23).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 256 m
- [桂林市街道景色 - panoramio (162).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(162).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 312 m
- [西清湖夜景 Night View of Xiqing Lake - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E8%A5%BF%E6%B8%85%E6%B9%96%E5%A4%9C%E6%99%AF_Night_View_of_Xiqing_Lake_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 335 m
- [Noční Guilin - panoramio.jpg](https://commons.wikimedia.org/wiki/File:No%C4%8Dn%C3%AD_Guilin_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 397 m
- [桂林市区景色 - panoramio (18).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(18).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 545 m
- [桂林市街道景色 - panoramio (158).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(158).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 549 m
- [OSM node/6360310177](https://www.openstreetmap.org/node/6360310177) — ODbL · OpenStreetMap contributors

### 教子山

- OSM：[`node/6360310205`](https://www.openstreetmap.org/node/6360310205)（25.296993, 110.289689）
- 峰顶高程：**185 m**，相对高度约 28.6 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 370 m、垂直长轴 150 m，长宽比 2.47，长轴 122°（0° = 北、顺时针）；依据：dem-pca（z14 9 m footprint，限峰心 270 m 内）
- 峰形类：`dome`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 60 m | dem 局部极大（±9 m），半径量到鞍部 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.54 | 1.07 | 0.8 | 1.59 |
| 0.1 | 0.54 | 1.07 | 0.8 | 1.59 |
| 0.2 | 0.53 | 1.06 | 0.79 | 1.57 |
| 0.3 | 0.53 | 1.05 | 0.78 | 1.56 |
| 0.4 | 0.52 | 1.03 | 0.77 | 1.53 |
| 0.5 | 0.5 | 1.0 | 0.74 | 1.48 |
| 0.6 | 0.48 | 0.95 | 0.71 | 1.42 |
| 0.7 | 0.44 | 0.88 | 0.66 | 1.3 |
| 0.8 | 0.38 | 0.76 | 0.57 | 1.13 |
| 0.88 | 0.31 | 0.62 | 0.46 | 0.92 |
| 0.94 | 0.24 | 0.47 | 0.35 | 0.7 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市区景色 - panoramio (23).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(23).jpg) — Wikimedia Commons（许可见文件页）
- [Infiniti ESQ.jpg](https://commons.wikimedia.org/wiki/File:Infiniti_ESQ.jpg) — Wikimedia Commons（许可见文件页）
- [OSM node/6360310205](https://www.openstreetmap.org/node/6360310205) — ODbL · OpenStreetMap contributors

### 观音阁山

- OSM：[`node/6360310224`](https://www.openstreetmap.org/node/6360310224)（25.29974, 110.29271）
- 峰顶高程：**223 m**，相对高度约 68 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 311 m、垂直长轴 175 m，长宽比 1.78，长轴 112°（0° = 北、顺时针）；依据：dem-pca（z14 9 m footprint，限峰心 270 m 内）
- 峰形类：`ridge`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 69 m | dem 局部极大（±9 m），半径量到鞍部 |
| 子峰2 | -90 m | -54 m | 0.91 | 52 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.92 | 0.71 | 1.02 | 1.36 |
| 0.1 | 0.92 | 0.71 | 1.02 | 1.36 |
| 0.2 | 0.92 | 0.7 | 1.02 | 1.36 |
| 0.3 | 0.92 | 0.7 | 1.01 | 1.35 |
| 0.4 | 0.91 | 0.7 | 1.01 | 1.34 |
| 0.5 | 0.9 | 0.69 | 0.99 | 1.32 |
| 0.6 | 0.87 | 0.66 | 0.95 | 1.27 |
| 0.7 | 0.81 | 0.62 | 0.89 | 1.19 |
| 0.8 | 0.7 | 0.54 | 0.77 | 1.03 |
| 0.88 | 0.56 | 0.43 | 0.62 | 0.83 |
| 0.94 | 0.39 | 0.3 | 0.44 | 0.58 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市区景色 - panoramio (23).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(23).jpg) — Wikimedia Commons（许可见文件页）
- [Infiniti ESQ.jpg](https://commons.wikimedia.org/wiki/File:Infiniti_ESQ.jpg) — Wikimedia Commons（许可见文件页）
- [桂林市街道景色 - panoramio (162).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(162).jpg) — Wikimedia Commons（许可见文件页）
- [OSM node/6360310224](https://www.openstreetmap.org/node/6360310224) — ODbL · OpenStreetMap contributors

### 蜈蚣山

- OSM：[`node/6360310303`](https://www.openstreetmap.org/node/6360310303)（25.29474, 110.283026）
- 峰顶高程：**247 m**，相对高度约 91.4 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 280 m、垂直长轴 200 m，长宽比 1.4，长轴 20°（0° = 北、顺时针）；依据：人工（DEM 把北侧山脚并进邻峰）
- 峰形类：`ridge`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 子峰1 | -63 m | 45 m | 1 | 39 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |
| 主峰 | 0 m | 0 m | 1 | 65 m | dem 局部极大（±9 m），半径量到鞍部 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.93 | 0.84 | 0.79 | 1.45 |
| 0.1 | 0.93 | 0.84 | 0.79 | 1.45 |
| 0.2 | 0.93 | 0.83 | 0.79 | 1.45 |
| 0.3 | 0.93 | 0.83 | 0.79 | 1.44 |
| 0.4 | 0.92 | 0.83 | 0.78 | 1.43 |
| 0.5 | 0.91 | 0.81 | 0.77 | 1.41 |
| 0.6 | 0.87 | 0.78 | 0.74 | 1.36 |
| 0.7 | 0.81 | 0.73 | 0.69 | 1.26 |
| 0.8 | 0.71 | 0.64 | 0.6 | 1.1 |
| 0.88 | 0.57 | 0.51 | 0.48 | 0.88 |
| 0.94 | 0.4 | 0.36 | 0.34 | 0.62 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [西清湖夜景 Night View of Xiqing Lake - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E8%A5%BF%E6%B8%85%E6%B9%96%E5%A4%9C%E6%99%AF_Night_View_of_Xiqing_Lake_-_panoramio.jpg) — Wikimedia Commons（许可见文件页）
- [桂林市郊区景色 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio.jpg) — Wikimedia Commons（许可见文件页）
- [桂林市郊区景色 - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页）
- [China Railways DF4B 6531 20130808.jpg](https://commons.wikimedia.org/wiki/File:China_Railways_DF4B_6531_20130808.jpg) — Wikimedia Commons（许可见文件页）
- [OSM node/6360310303](https://www.openstreetmap.org/node/6360310303) — ODbL · OpenStreetMap contributors

### 飞凤山

- OSM：[`node/6360310547`](https://www.openstreetmap.org/node/6360310547)（25.294689, 110.2794）
- 峰顶高程：**320 m**，相对高度约 166.6 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 462 m、垂直长轴 404 m，长宽比 1.14，长轴 0°（0° = 北、顺时针）；依据：dem-radius（四方位山脚半宽插值，人工校正）
- 峰形类：`ridge`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 92 m | dem 局部极大（±9 m），半径量到鞍部 |
| 子峰3 | -162 m | -45 m | 0.72 | 84 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 1.22 | 0.76 | 0.91 | 1.11 |
| 0.1 | 1.22 | 0.76 | 0.91 | 1.11 |
| 0.2 | 1.22 | 0.76 | 0.91 | 1.11 |
| 0.3 | 1.22 | 0.76 | 0.91 | 1.11 |
| 0.4 | 1.21 | 0.75 | 0.91 | 1.1 |
| 0.5 | 1.19 | 0.74 | 0.89 | 1.08 |
| 0.6 | 1.14 | 0.71 | 0.86 | 1.04 |
| 0.7 | 1.07 | 0.66 | 0.8 | 0.97 |
| 0.8 | 0.93 | 0.58 | 0.7 | 0.84 |
| 0.88 | 0.74 | 0.46 | 0.56 | 0.67 |
| 0.94 | 0.52 | 0.32 | 0.39 | 0.47 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市郊区景色 - panoramio (1).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(1).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 221 m
- [桂林市郊区景色 - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 578 m
- [桂林市芦笛岩景区景色 - panoramio (9).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%8A%A6%E7%AC%9B%E5%B2%A9%E6%99%AF%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(9).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 728 m
- [桂林市芦笛岩景区景色 - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%8A%A6%E7%AC%9B%E5%B2%A9%E6%99%AF%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 812 m
- [桂林市街道景色 - panoramio (154).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(154).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 826 m
- [桂林市郊区景色 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E9%83%8A%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 833 m
- [OSM node/6360310547](https://www.openstreetmap.org/node/6360310547) — ODbL · OpenStreetMap contributors

### 月牙山

- OSM：[`node/6360357979`](https://www.openstreetmap.org/node/6360357979)（25.274085, 110.302898）
- 峰顶高程：**255 m**，相对高度约 103.1 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 401 m、垂直长轴 282 m，长宽比 1.42，长轴 93°（0° = 北、顺时针）；依据：dem-pca（z14 9 m footprint，限峰心 270 m 内）；山西麓龙隐洞、龙隐岩临小东江
- 峰形类：`ridge`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 子峰2 | 99 m | -90 m | 0.96 | 67 m | dem 局部极大（±9 m），半径量到鞍部，按最近峰心一半收边 |
| 主峰 | 0 m | 0 m | 1 | 84 m | 峰心主峰 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 龙隐洞 | 洞穴 | 270° | 0.06 | 宽=25 m，高=12 m，长=60 m | 西麓小东江边的穿山洞，洞壁有摩崖石刻 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.97 | 1.1 | 0.79 | 1.14 |
| 0.1 | 0.97 | 1.1 | 0.79 | 1.14 |
| 0.2 | 0.97 | 1.1 | 0.79 | 1.14 |
| 0.3 | 0.97 | 1.09 | 0.79 | 1.14 |
| 0.4 | 0.96 | 1.09 | 0.79 | 1.13 |
| 0.5 | 0.94 | 1.07 | 0.77 | 1.11 |
| 0.6 | 0.91 | 1.03 | 0.74 | 1.07 |
| 0.7 | 0.85 | 0.96 | 0.69 | 1 |
| 0.8 | 0.74 | 0.83 | 0.6 | 0.87 |
| 0.88 | 0.59 | 0.67 | 0.48 | 0.7 |
| 0.94 | 0.41 | 0.47 | 0.34 | 0.49 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [Guilin Longyinyan Longyindong Moya Shike 2012.09.28 15-53-10.jpg](https://commons.wikimedia.org/wiki/File:Guilin_Longyinyan_Longyindong_Moya_Shike_2012.09.28_15-53-10.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 136 m
- [Guilin Longyinyan Longyindong Moya Shike 2012.09.28 15-50-33.jpg](https://commons.wikimedia.org/wiki/File:Guilin_Longyinyan_Longyindong_Moya_Shike_2012.09.28_15-50-33.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 136 m
- [Guilin Longyinyan Longyindong Moya Shike 2012.09.28 15-53-35.jpg](https://commons.wikimedia.org/wiki/File:Guilin_Longyinyan_Longyindong_Moya_Shike_2012.09.28_15-53-35.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 136 m
- [Guilin Longyinyan Longyindong Moya Shike 2012.09.28 15-59-09.jpg](https://commons.wikimedia.org/wiki/File:Guilin_Longyinyan_Longyindong_Moya_Shike_2012.09.28_15-59-09.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 136 m
- [Guilin Longyinyan Longyindong Moya Shike 2012.09.28 15-53-25.jpg](https://commons.wikimedia.org/wiki/File:Guilin_Longyinyan_Longyindong_Moya_Shike_2012.09.28_15-53-25.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 136 m
- [Guilin Longyinyan Longyindong Moya Shike 2012.09.28 15-53-52.jpg](https://commons.wikimedia.org/wiki/File:Guilin_Longyinyan_Longyindong_Moya_Shike_2012.09.28_15-53-52.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 136 m
- [OSM node/6360357979](https://www.openstreetmap.org/node/6360357979) — ODbL · OpenStreetMap contributors

### 辅星山

- OSM：[`node/6360357980`](https://www.openstreetmap.org/node/6360357980)（25.273172, 110.305482）
- 峰顶高程：**221 m**，相对高度约 66.4 m；来源：资料：七星公园导游词·辅星山
- 平面轮廓：沿长轴 230 m、垂直长轴 180 m，长宽比 1.28，长轴 150°（0° = 北、顺时针）；依据：人工（DEM 混入西侧街区）
- 峰形类：`dome`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 50 m | dem 局部极大（±9 m），半径量到鞍部 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.91 | 1.43 | 0.91 | 0.75 |
| 0.1 | 0.91 | 1.43 | 0.91 | 0.75 |
| 0.2 | 0.9 | 1.42 | 0.9 | 0.74 |
| 0.3 | 0.89 | 1.4 | 0.89 | 0.73 |
| 0.4 | 0.87 | 1.37 | 0.87 | 0.72 |
| 0.5 | 0.85 | 1.33 | 0.85 | 0.7 |
| 0.6 | 0.81 | 1.27 | 0.81 | 0.67 |
| 0.7 | 0.75 | 1.17 | 0.75 | 0.61 |
| 0.8 | 0.65 | 1.02 | 0.65 | 0.53 |
| 0.88 | 0.53 | 0.83 | 0.53 | 0.43 |
| 0.94 | 0.4 | 0.63 | 0.4 | 0.33 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市七星公园景色 - panoramio (4).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(4).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 69 m
- [桂林市七星公园景色 - panoramio (7).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(7).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 71 m
- [桂林市七星公园景色 - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 91 m
- [桂林市七星公园景色 - panoramio (43).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(43).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 93 m
- [桂林市七星公园景色 - panoramio (12).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(12).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 106 m
- [桂林市七星公园景色 - panoramio (23).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E4%B8%83%E6%98%9F%E5%85%AC%E5%9B%AD%E6%99%AF%E8%89%B2_-_panoramio_(23).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 111 m
- [OSM node/6360357980](https://www.openstreetmap.org/node/6360357980) — ODbL · OpenStreetMap contributors

### 回龙山

- OSM：[`node/6440281892`](https://www.openstreetmap.org/node/6440281892)（25.30184, 110.293749）
- 峰顶高程：**177 m**，相对高度约 23 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 259 m、垂直长轴 121 m，长宽比 2.14，长轴 120°（0° = 北、顺时针）；依据：dem-pca（z14 9 m footprint，限峰心 270 m 内）
- 峰形类：`dome`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 34 m | 峰心主峰 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.78 | 0.71 | 1.06 | 1.45 |
| 0.1 | 0.78 | 0.71 | 1.06 | 1.45 |
| 0.2 | 0.77 | 0.7 | 1.05 | 1.44 |
| 0.3 | 0.76 | 0.7 | 1.04 | 1.42 |
| 0.4 | 0.75 | 0.68 | 1.02 | 1.39 |
| 0.5 | 0.73 | 0.66 | 0.99 | 1.35 |
| 0.6 | 0.69 | 0.63 | 0.94 | 1.29 |
| 0.7 | 0.64 | 0.58 | 0.87 | 1.19 |
| 0.8 | 0.55 | 0.5 | 0.75 | 1.03 |
| 0.88 | 0.45 | 0.41 | 0.61 | 0.84 |
| 0.94 | 0.34 | 0.31 | 0.47 | 0.64 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市街道景色 - panoramio (157).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(157).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 107 m
- [桂林市街道景色 - panoramio (155).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(155).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 114 m
- [桂林市区景色 - panoramio (18).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(18).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 218 m
- [桂林市街道景色 - panoramio (159).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(159).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 269 m
- [桂林市区景色 - panoramio (20).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E5%8C%BA%E6%99%AF%E8%89%B2_-_panoramio_(20).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 349 m
- [桂林市街道景色 - panoramio (153).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(153).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 413 m
- [OSM node/6440281892](https://www.openstreetmap.org/node/6440281892) — ODbL · OpenStreetMap contributors

### 毅峰

- OSM：[`node/9210228386`](https://www.openstreetmap.org/node/9210228386)（25.257777, 110.303558）
- 峰顶高程：**174 m**，相对高度约 20.2 m；来源：估算：周边地面 + max(22 m, 1.25 × DEM 局部地形起伏)
- 平面轮廓：沿长轴 200 m、垂直长轴 110 m，长宽比 1.82，长轴 100°（0° = 北、顺时针）；依据：人工（DEM 混入南侧平地）
- 峰形类：`dome`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 主峰 | 0 m | 0 m | 1 | 20 m | 单峰 |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.7 | 1.32 | 0.56 | 1.41 |
| 0.1 | 0.7 | 1.32 | 0.56 | 1.41 |
| 0.2 | 0.69 | 1.31 | 0.55 | 1.4 |
| 0.3 | 0.69 | 1.29 | 0.55 | 1.38 |
| 0.4 | 0.67 | 1.27 | 0.54 | 1.35 |
| 0.5 | 0.65 | 1.23 | 0.52 | 1.31 |
| 0.6 | 0.62 | 1.17 | 0.5 | 1.25 |
| 0.7 | 0.57 | 1.08 | 0.46 | 1.16 |
| 0.8 | 0.5 | 0.94 | 0.4 | 1.0 |
| 0.88 | 0.41 | 0.77 | 0.32 | 0.82 |
| 0.94 | 0.31 | 0.58 | 0.25 | 0.62 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [穿山公园溶洞 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E7%A9%BF%E5%B1%B1%E5%85%AC%E5%9B%AD%E6%BA%B6%E6%B4%9E_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 598 m
- [穿山公园溶洞 - panoramio (3).jpg](https://commons.wikimedia.org/wiki/File:%E7%A9%BF%E5%B1%B1%E5%85%AC%E5%9B%AD%E6%BA%B6%E6%B4%9E_-_panoramio_(3).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 600 m
- [Guilin Vocational Secondary School of Tourism, Chuanshan campus (20240217164236).jpg](https://commons.wikimedia.org/wiki/File:Guilin_Vocational_Secondary_School_of_Tourism%2C_Chuanshan_campus_(20240217164236).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 324 m
- [Chuanshan Park 20240729 01.jpg](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20240729_01.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 443 m
- [Chuanshan Park 20250204 02.jpg](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20250204_02.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 451 m
- [Chuanshan Park 20250204 01.jpg](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20250204_01.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 451 m
- [OSM node/9210228386](https://www.openstreetmap.org/node/9210228386) — ODbL · OpenStreetMap contributors

### 南溪山

- OSM：[`node/9228917275`](https://www.openstreetmap.org/node/9228917275)（25.25151, 110.281714）
- 峰顶高程：**291 m**，相对高度约 138.9 m；来源：广西气象 gx.weather.com.cn/zt/2017/09/2776178.shtml
- 平面轮廓：沿长轴 344 m、垂直长轴 218 m，长宽比 1.58，长轴 90°（0° = 北、顺时针）；依据：dem-radius（四方位山脚半宽插值，人工校正）；南北两峰相连（北峰白龙洞），山体东西向展开，南溪临西南麓
- 峰形类：`ridge`

| 子峰 | 东偏 dx | 南偏 dz | 高度比 | 半径 | 依据 |
|---|---|---|---|---|---|
| 北峰（白龙洞） | 0 m | 0 m | 1 | 95 m | 文献（峰心为北峰） |
| 南峰 | 20 m | 100 m | 0.92 | 51 m | 文献估计，按最近峰心一半收边 |

| 特征 | 类型 | 方位 | 高度位置 | 尺寸 | 说明 |
|---|---|---|---|---|---|
| 南北两峰 | 多峰 | 180° | 1 | 宽=220 m | 北峰白龙洞，南峰略低，见 lobes |

| 相对高度 h | 方位 0° | 方位 90° | 方位 180° | 方位 270° |
|---|---|---|---|---|
| 0 | 0.48 | 1.44 | 1.07 | 1.01 |
| 0.1 | 0.48 | 1.44 | 1.07 | 1.01 |
| 0.2 | 0.48 | 1.44 | 1.07 | 1.01 |
| 0.3 | 0.48 | 1.43 | 1.06 | 1.01 |
| 0.4 | 0.48 | 1.42 | 1.06 | 1 |
| 0.5 | 0.47 | 1.4 | 1.04 | 0.98 |
| 0.6 | 0.45 | 1.35 | 1 | 0.95 |
| 0.7 | 0.42 | 1.26 | 0.93 | 0.88 |
| 0.8 | 0.37 | 1.09 | 0.81 | 0.77 |
| 0.88 | 0.29 | 0.88 | 0.65 | 0.62 |
| 0.94 | 0.21 | 0.62 | 0.46 | 0.43 |
| 1 | 0.04 | 0.04 | 0.04 | 0.04 |

参考：

- [桂林市街道景色 - panoramio.jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio.jpg) — Wikimedia Commons（许可见文件页） · 距峰心 75 m
- [桂林市街道景色 - panoramio (3).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(3).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 114 m
- [桂林市街道景色 - panoramio (2).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(2).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 227 m
- [桂林市街道景色 - panoramio (4).jpg](https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E5%B8%82%E8%A1%97%E9%81%93%E6%99%AF%E8%89%B2_-_panoramio_(4).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 241 m
- [Xiangshan, Guilin, Guangxi, China - panoramio (10).jpg](https://commons.wikimedia.org/wiki/File:Xiangshan%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(10).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 267 m
- [Xiangshan, Guilin, Guangxi, China - panoramio (15).jpg](https://commons.wikimedia.org/wiki/File:Xiangshan%2C_Guilin%2C_Guangxi%2C_China_-_panoramio_(15).jpg) — Wikimedia Commons（许可见文件页） · 距峰心 267 m
- [OSM node/9228917275](https://www.openstreetmap.org/node/9228917275) — ODbL · OpenStreetMap contributors

## 山体重塑修补（`peak-reshape`）

市区山体来自冻结的发布包，`karst.generate` 改不到，所以外形由修补 `pipeline/fixes/peak-reshape.json` + `pipeline/peak_reshape.py` 直接改写世界包（IDOK-1217）。按文件名顺序在 `peak-removals` 之后、`peak-setbacks` 和 `peak-tunnels` 之前执行。

- 范围：清单里 24 座（每个 place 的 `params.peak` 为山名）；伏波山、明月峰用专用索引模板，不重塑；象鼻山是 GLB。
- 网格：LOD0 128 列 × 12 环 + 峰顶点、LOD1 32 × 6 的拓扑和索引段不变，只改 position、normal、aRock、aHeight，客户端 `peak-refine.ts` 照常细分。第 0、1 环（占地和贴地裙边）原样保留，第 2 环以上每列半径不超过本列第 1 环。
- 外形：第 k 环按本方位剖面 `r(h)/r(0)` 放置（4 个方位周期插值），高度取连续高度场；子峰按「本方向第 1 环半径 ÷ plan 椭圆半径」缩进现有占地，离边缘不足一个 `radiusM` 的按余隙压低。占地本身不扩，所以骆驼山、穿山这类包内占地远小于实景的山，形状变化有限。
- 连带更新：受影响块的段 3 地形重新 imprint、坡面树木重种、`overview.i16`/`opening.bin`、`peaks-far.bin` 与扇区文件、清单字节数。重复执行不改任何文件。

```sh
uv run --locked python pipeline/fixes.py apply WORLD_DIR --only peak-reshape
GLOL_WORLD=WORLD_DIR uv run --locked --with pytest python -m pytest -q pipeline/test_peak_reshape.py
```

测试检查：拓扑与顶点数不变、第 0/1 环不动、每列半径 ≤ 第 1 环、峰顶等于 `heightM`、同一环相邻列高差 ≤ 0.15 × 相对高、每列从第 2 环向外高度单调不增（子峰半径内除外）、重复执行移动 0 个顶点。

## 验收

```sh
npm run check:peaks   # 座数、参考数、方位数、点数、lobes（椭圆/归一/半径/重名）、单调性
npm run docs:check    # 索引、链接、头部信息
```

通过标准：26 项（不含象鼻山）；每项 ≥ 3 个参考、≥ 2 个方位剖面；每条 `points` 的 `h` 严格从 0 升到 1、`r` 单调不增且无截平；`plan.longAxisAzimuth` 在 0–180；`plan.basis` 非空；每个 lobe 在平面椭圆内（≤ 1.05 倍）、`radiusM ≤ lengthM/2`、名字不是其他山；每座 `max(heightFraction) = 1` 且有 `dx=dz=0` 的主峰；`docs:check` 无新增报错。
