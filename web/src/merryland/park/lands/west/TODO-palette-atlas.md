# 美国西部 · 色板 / 图集待办（R4 B 组，2026-12-03）

本组不改 `park/style/palette.ts`、`park/atlas.ts`。下面是需要由统一会话改到这两个文件里的项，改完后把对应文件里的字面量换成色板引用即可。

## 1. `park/style/palette.ts`（`MLD_LAND_PALETTE.west`）

C3 西部色板已经覆盖：丹霞三色、米黄、仿木深棕、木屋两色、图腾深褐、雨棚淡粉紫、亮紫栏杆、明黄。本轮立面语法用到、但色板里没有的颜色如下（目前在代码里写死）：

| 用途 | 现值 | 所在文件 | 建议 |
|---|---|---|---|
| 魔术城堡墙身 / 圆塔尖顶 | `#7A6A8A` / `#3A3A6A` | `lands/west/landmarks.ts` `magicCastle` | C3 未给色值，需对照实拍 `official_wildwest_05.jpg` 定色后入色板 |
| 瀑布水帘（两层） / 跌水池 | `#D8EEF4` `#F4FBFF` / `#4A9AB8` | 同上 | 建议进全园通用水色（与 base/water 协调） |
| 黑钢桁架 / 桁架桥面 | `#1E1E22` / `#3A2A1E` | 同上（`steelTruss` 入参） | C3「黑钢桁架桥」只写了黑，建议入 `accent` |
| 丹霞层理岩层间暗缝 | `#4A2418` | `kits/western.ts` `strataMass` 内默认 | 建议作为丹霞第四色（缝色）入 `primary` 或单列 |
| 木屋墙身五色阶 | `#8A5A3A #9A6A44 #7A4A30 #A0784E #6A4A34` | `lands/west/landmarks.ts` `HOUSE_TONE` | 两端是 C3 木屋两色，中间三档是插值，建议整组入色板 |
| 木屋屋面 | `#5A4A3A` | 同上 | 建议入 `roof` |
| 百叶窗墨绿 | `#2F5A35` | 同上 | 目前借用 `foliage[0]` 的值；建议单列 `accent` |
| 轰天雷橙钢立柱 / 桁架 | `#D95B26` `#E06324` | `lands/west/rides.ts` | C3 只写「双黑斜撑钢桁架」，塔身橙色来自实拍，建议入 `accent` |
| 轰天雷图腾四段 + 眉檐四色 | `#5A3928 #B9382C #2F8F8B #6A3A22` / `#D99B38 #2F8F8B #D99B38 #B9382C` | 同上 | 建议作为 `totem` 组入色板 |

本轮已按 C3 改色（色板原值，非新增）：轰天雷站台栏杆 `#8A3FFC → #8E3FC0`（亮紫栏杆）、雨棚 `#D8B4D8 → #D9B8E0`（淡粉紫），均改为直接引用 `MLD_LAND_PALETTE.west.accent`。

## 2. `park/atlas.ts`

本轮没有新增或改写招牌：`STAGE COACH & BANK 1849`、`魔术城堡`、`轰天雷`、`梦幻旅程 / MAGICAL JOURNEY`、`禁止攀爬` 的图集 key、宽度、挂位与 R1b-6a 一致。

待统一会话确认的一项：C3 夸张「招牌板 ×1.3」目前是调用方乘在招牌宽度上（`landmarks.ts` 银行招牌），图集本身未区分「木牌」风格的底板与字。若 `atlas.ts` 以后给 `wood-board` 风格单独画木纹底板，`signBoard` 外围的木条可以省掉。
