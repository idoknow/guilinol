# 曼佗罗园：色板 / 图集待办（R4 B3 → 收尾会话）

B3 组不改 `park/style/palette.ts` 与 `park/atlas.ts`。下面是本区改造后仍以文件常量存在、建议收进 `MLD_LAND_PALETTE.mantuoluo` 的色值，以及图集侧的核对项。

## 1. 已直接引用色板的部位

- 福满云天：白墙 `primary[0]`、炭黑圆柱与屋脊 `primary[3]`、黑瓦 `roof[1]`、原木平座栏 `primary[2]`。
- 游湖码头红灯笼：`accent[0]`。

## 2. 建议补进 `MLD_LAND_PALETTE.mantuoluo` 的色值

| 用途 | 现值 | 现在所在文件 | 建议字段 |
|---|---|---|---|
| 黑瓦檐底（深木） | `#3A2A24` | `lands/mantuoluo/landmarks.ts`（`EAVE_UNDER`） | 新增 `eaveUnder` |
| 花格窗棂 | `#2A2420` | `landmarks.ts`（`LATTICE`） | 新增 `lattice` |
| 福满云天首层红门 | `#A8322A` | `landmarks.ts`（`DOOR_RED`） | `accent` 追加，或新增 `door` |
| 歇山山花 | `#3A2A24`（同檐底） | `landmarks.ts`（`gable: EAVE_UNDER`） | 随 `eaveUnder` |
| 码头石作（台面 / 压边 / 卵石柱 / 柱帽 / 石桩） | `#B4AB9C`、`#8E877C`、`#8D8478`、`#A8A196`、`#9A968E` | `landmarks.ts` | 新增 `stone: [...]`，与路边带石灯笼共用 |
| 码头木作（横栏 / 跳板 / 板缝） | `#6E4526`、`#8A6A48`、`#6E5236` | `landmarks.ts` | 与 `primary[2]` 原木合并或新增 `wood: [...]` |
| 石灯笼石色 | `#9A9E96`（浅）、`#7B827E`（深，= `primary[1]`） | `lands/mantuoluo/build.ts`（`STONE`、`STONE_D`） | 浅色并入上面的 `stone` |
| 石灯笼火袋暖光 | `#FFC070` | `build.ts` | `neon` 现有 `#FFB070`，建议二选一统一 |
| 堡门双小亭瓦 / 檐底 | `#6A6E70` / `#4B575B` | `build.ts`（`GATE_ROOF`） | 瓦色可直接改用 `roof[0]` 青灰瓦 `#4B575B`（会略变深，需看图确认） |
| 竹篱竹色 / 横档 / 扎绳 | `#8F9A4E`、`#7A8A3E`、`#6E5232` | `build.ts` | 新增 `bamboo: [...]` |
| 无字绿匾 | `#2F8A56` | `build.ts`（`PLAQUE`） | `accent` 追加 |

## 3. 月老阁（yuelao.ts，本轮未改）

`yuelao.ts` 自带整套色值（白墙 `#F2EFE8`、黛瓦 `#2F343A`、檐底 `#3B2216`、灯笼 `#E6392E` 等），与色板的白墙 `#F2EFE6`、黑瓦 `#2E2E30`、挂灯 `#FF4A30` 有细微差。建议收尾会话统一时一并换成色板引用。

## 4. 图集

- 本区招牌文字未改，四块全部是 C3 原文：`风雨侗桥`、`月老阁`、`福满云天`、`游湖码头`。
- 画法用 `park/atlas.ts` 短键（`fuman`、`cruise`、`yuelao`）；`f614a071` 起短键经 `atlas/signs.ts` 映射到 `spec.signs` 的 `mantuoluo.*`，文字只从片区卡取，本区无需再改。
- `福满云天` 匾：黑底板 3.8 × 1.05 m，字宽 3.6 m，挂在首层檐下（局部 y 4.65 m，乘地标竖向系数）。桌面档新加了一圈细金边（`garden.plaqueFrame`，只在板边，不压字）。若图集改为自带金边，可删掉这圈几何（−48 △）。
- R4-AUDIT §1 提到 `mantuoluo.yuelao` 的出处文件名是 `mld_europe_1_02.jpg`，B3 没有研究资料目录的访问条件，未核对，保留原值。
