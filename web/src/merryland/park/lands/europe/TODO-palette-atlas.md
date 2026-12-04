# 欧洲区：色板 / 图集待办（R4 B3 → 收尾会话）

B3 组不改 `park/style/palette.ts` 与 `park/atlas.ts`。下面是本区立面语法改造后仍以文件常量存在、建议收进 `MLD_LAND_PALETTE.europe` 的色值，以及图集侧的核对项。收尾会话改完色板后，把对应常量换成色板引用即可，几何不用动。

## 1. 建议补进 `MLD_LAND_PALETTE.europe` 的色值

| 用途 | 现值 | 现在所在文件 | 建议字段 |
|---|---|---|---|
| 奶油线脚（窗套、檐口、阶梯山墙压顶、雉堞、角楼） | `#EFE2C0` | `lands/europe/landmarks.ts`（`CREAM`）、`lands/europe/build.ts`（`CREAM`） | 新增 `trimWarm`，或把 `trim` 改为两档 `[白石, 奶油]` |
| 勒脚暖灰（鹅黄圆塔、威尼斯商店墙脚） | `#C9BBA0` | `landmarks.ts`（`PLINTH`） | 新增 `plinth` |
| 蓝鳞瓦尖塔（威尼斯商店两侧，出处 `mld_europe_1_08.jpg`） | `#3F78B8` | `landmarks.ts`（`SCALE_BLUE`） | `roof` 追加第 4 色 |
| 直坡顶檐底 | `#4A5664` | `landmarks.ts`（`EAVE_UNDER`） | 新增 `eaveUnder` |
| 拱门内填深色 | `#2A3328` | `landmarks.ts`（`DOOR_FILL`） | 新增 `doorFill` |
| 威尼斯尖塔灯笼亭鼓座 | `#2E3440` | `landmarks.ts`（`LANTERN_DRUM`） | 与 `doorFill` 合并为深色一档 |
| 喷泉水面 / 水柱 | `#5AA8C8` / `#DFF4FF` | `landmarks.ts`（`POOL`、`JET`） | 新增 `water: [水面, 水柱]` |
| 铸铁（煤气灯、白石拱门铁拱） | `#1C1E22` | `lands/europe/build.ts`（`IRON`）、`kits/european.ts` 兜底值 | `accent` 追加，或新增 `iron` |
| 修剪绿篱 / 圆锥柏 | `#3F6A34`、`#4F7E40`、`#2F5A32` | `lands/europe/build.ts` | 与 `foliage` 合并（现 `foliage` 只有两色） |

## 2. 熊猫城堡色值与色板不一致（未改，避免本轮视觉漂移）

`lands/europe/castle.ts` 的城堡自带一套色值，和 C3 / 色板有偏差。B3 只把四塔与拱窗换成语法包调用，**颜色保持原值**。建议收尾会话统一决定是否改：

| 部位 | castle.ts 现值 | 色板 / C3 值 |
|---|---|---|
| 城堡墙 / 塔身（深蓝紫） | `#3A467A` / `#343D70` | `#3E3A8C`（`primary[2]`） |
| 前双塔锥顶（砖红） | `#B84A39` | `#B5482E`（`roof[1]`） |
| 西北塔身（鹅黄） | `#F2C94C` | `#F4D36A`（`primary[0]`） |
| 东北塔锥顶（珊瑚） | `#E88D82` | `#F29A8C`（`primary[1]`） |
| 奶油线脚 | `#F4EBD9` | 见上表 `#EFE2C0` |

## 3. 图集

- 本区招牌文字未改，四块全部是 C3 原文：`马可波罗广场`、`威尼斯商店`、`熊猫城堡`、`D式漂移`。
- 画法里仍用 `park/atlas.ts` 的短键（`venice`、`marco`、`panda`、`kart`），与 `spec.signs` 的 `europe.*` 键是两套名字（R4-AUDIT §2 第 8 条）。收尾会话若做招牌单一来源，本区改调用处即可，位置与宽度沿用 `landmarks.ts` / `castle.ts` / `kart-build.ts` 现值。
- 威尼斯商店招牌挂在阶梯山墙首级，宽度上限 `min(2.6, 山墙宽 − 0.5)`；若图集改字形导致宽高比变化，只需要核对这一处不出山墙。
