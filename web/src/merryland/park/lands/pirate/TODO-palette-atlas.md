# 海盗村 · 色板与图集待办（R4-B2 → 收尾会话）

本组不改 `park/style/palette.ts` 和 `park/atlas.ts`。下面这些颜色目前写成文件内常量，请收尾会话并入 `MLD_LAND_PALETTE.pirate`，再把各文件里的常量改成读色板。

## 1. 建议新增的色板字段

| 建议字段 | 色值 | 现在所在位置 | 用途 / 依据 |
|---|---|---|---|
| `stoneCap` | `#F6F2EA` | `lands/pirate/landmarks.ts` `STONE_CAP` | 石堡压顶、垛口、托檐、券石（比白石 `#EDE8DC` 亮一档，C2「屋顶比墙重要」：顶部线脚要跳出来） |
| `stonePlinth` | `#D2CABB` | `landmarks.ts` `STONE_PLINTH` | 石堡台基、塔脚收分（比墙暗一档，压住接地） |
| `door` | `#5A3A24` | `landmarks.ts` `DOOR` | 券门木门、港口餐厅木门（与 `kits/legacy.ts` `WOOD_D` 同值） |
| `harborWall` | `#F2ECE0` | `landmarks.ts` `HARBOR_WALL` | C3「浅米白」港口餐厅墙、山墙三角、老虎窗窗身（沿用 legacy 实际值） |
| `harborRidge` | `#2E1E14` | `landmarks.ts` `HARBOR_RIDGE` | 港口餐厅脊檩、搏风板（比 `trim #4A2A18` 深一档） |
| `skull.strata` | `#685E54 #7E7266 #524942` | `landmarks.ts` `SKULL.strata` | 骷髅崖层理（legacy 原值） |
| `skull.bone` | `#C6BEB0` | `landmarks.ts` `SKULL.bone` | 眉弓 / 颧骨 / 牙（legacy 原值） |
| `skull.hollow` | `#17120E` | `landmarks.ts` `SKULL.hollow` | 眼窝 / 口腔深腔 |
| `skull.ember` | `#E89238` | `landmarks.ts` `SKULL.ember` | 眼窝 / 口腔琥珀微光（neon + glow） |

已经改成读色板的：白石 `primary[0]`、黑岩 `primary[1]`、绿松石 `roof[0]`（旧 legacy 用的是 `#2AB0A8`，现统一为 C3 `#2FB5A5`）、船体深棕 `trim`、红字 `accent[1]`、炮窗黄 `accent[0]`（金拱心石 / 宝顶）、帆 `accent[3]`（垂绳）、火把橙 `nightWarm`、鹅卵石 `ground[0]`、木栈道 `ground[2]`。

## 2. 需要 Opus 拍板的色差

- **骷髅崖层理**：C3 片区卡写的是「黑岩 `#2A2A2E #3E3A3A`」，legacy 实际用的是偏灰褐的 `#685E54 / #7E7266`。R4 为了「视觉不退步」保留了 legacy 值。如果要向 C3 靠，建议整体压暗约 30%，同时把 `bone` 提到 C3「骨白 `#E8DFC8`」，否则骨白和岩面对比度会变低。
- **骨白**：C3 `#E8DFC8` 与 legacy `#C6BEB0` 差一档，原因同上。

## 3. 片区 build.ts 里仍是硬编码的颜色（R1b-6a 遗留，本组未动）

`lands/pirate/build.ts`：`HULL #4A2A18`（= `trim`）、`ROPE #C9B07A`、`IRON #2A2A2E`（= `primary[1]`）、`FIRE #FF7A2A`（= `nightWarm`）、`FLAGS`、木桶 `#7A4A2A / #6A3A20`、渔网浮球 `#F28A2A`、铁锚石座 `#8B8478`（= `ground[0]`）、小卖亭三色。并色板时可以一起改。

## 4. 图集

- 本组没有新增招牌，也没有改招牌原文。
- 港口餐厅招牌 `harbor`（`港口餐厅`，`wood-board`）现在挂在露明木构的腰枋（离地 3.3 m）和檐枋（4.3 m）之间，宽 2.4 m。当前图集比例下牌高约 0.6 m，刚好放得下。**如果收尾会话改了 `harbor` 的版面比例，牌高超过约 0.85 m 就会压到腰枋**，届时请把 `landmarks.ts` 里 `sign(p, 'harbor', 2.4, …)` 的宽度相应调小。
- 石堡、骷髅崖按 C3 没有文字招牌（`spec.landmarks[].signs` 为空），不需要图集位。
- `海盗船`、`惊涛骇浪` 两块招牌仍由 `lands/pirate/rides.ts` 画，本组未动。
