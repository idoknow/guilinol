# 梦幻世界 · 色板 / 图集待办（R4 B 组，2026-12-03）

本组不改 `park/style/palette.ts`、`park/atlas.ts`。下面是需要由统一会话改到这两个文件里的项。

## 1. `park/style/palette.ts`（`MLD_LAND_PALETTE.dream`）

本轮已把下列旧值改为直接引用色板（C3 原值）：

| 部位 | 旧值 | 现值（色板） |
|---|---|---|
| 梦幻城堡墙身 | `#F4D36A` | 鹅黄 `#F6DC7A`（`primary[0]`） |
| 城堡腰带 / 主塔 / 壁柱 | `#C98AD0` | 粉紫 `#C99AD8`（`primary[1]`） |
| 城堡尖顶 | `#6AB8E8` | 鱼鳞蓝 `#5DB3E6`（`roof[0]`） |
| PIXELS STATION 红 | `#D8262A` | 糖果红 `#E23A3A`（`accent[1]`） |
| MAGIC FACTORY 馆身 | `#1F7F86` | 水鸭蓝 `#1E8C93`（`primary[3]`） |
| 粉红波浪矮墙 | `#F08AB0` | 粉红 `#F58CB8`（`accent[4]`） |

色板里还没有、目前写死在代码里的颜色：

| 用途 | 现值 | 所在文件 | 建议 |
|---|---|---|---|
| 鱼鳞尖顶檐裙 / 上层尖顶（深一档） | `#4A98D8` | `lands/dream/landmarks.ts` | C3 只给鱼鳞蓝一色，建议补深一档入 `roof` |
| 城堡奶白（托石圈 / 窗框 / 阳台） | `#F6ECD8` | 同上 | 建议入 `trim`（现 `trim` 是冰雪白 `#EAF2FA`，偏冷） |
| 城堡门洞 | `#5A3A6A` | 同上 | 可用 `roof[1]` 紫褐 `#5A2E4A` 代替，需对照实拍 |
| 宝顶 / 金星 / FACTORY 洋葱金顶 | `#D9A53F` | `kits/fairy.ts` `FINIAL`、`landmarks.ts` | C3「水鸭蓝配金黄」，色板无金，建议入 `accent` |
| 欢乐剧场墙 / 半筒拱顶 / 雨棚 | `#F0E6D6` / `#5A7AB8` / `#C8503A` | 同上 | C3 只有招牌原文、无色值，需对照实拍补卡 |
| PIXELS STATION 站房白 | `#F2F0EE` | 同上 | 可并入 `trim` |
| 风车塔身 / 帽 / 帆 | `#F2ECE0` `#C8503A` `#F4F0E8` | 同上 | 建议入 `accent` |
| MAGIC FACTORY 门前扇形马赛克 | `#D9A53F #6A7A9A #B04A32` | 同上 | 与 C3 铺装 `#E8B84A #7D93A8 #B8553A`（= `ground`）不一致，建议直接改用 `ground` |
| 高空飞翔桁架橙 | `#F07A1E` | `lands/dream/rides.ts` | 与 C3 桁架橘红 `#E2512A`（`accent[0]`）不一致，需对照实拍定 |

## 2. `park/atlas.ts`

本轮没有新增或改写招牌：`高空飞翔`、`梦幻城堡`、`惊声尖叫`、`PIXELS STATION`、`梦幻水世界 FANTASY WATER WORLD`、`MAGIC FACTORY`、`欢乐剧场` 的图集 key、宽度、挂位与 R1b-6a 一致。

## 3. 范围外的相关待办（不属本组文件，记录备查）

- `park/life/rides.ts` 把乘坐设施静态桶（`rideStatic`）合并成骨骼网格时只拷贝 position / normal / color / aBone，`aPat` 被丢掉。
  城堡四角塔与主塔的尖顶在常驻层上，因此鱼鳞纹样在常驻层不显示。本轮的处理是：常驻层只画素色剪影锥，桌面档在片区簇里再叠一层带 `aPat` 的鱼鳞皮（`kits/fairy.ts` `scaleSpire` 的 `skin` 参数，约 +120 △）。
  如果以后 `life/rides.ts` 保留 `aPat`，可以去掉这层皮。
