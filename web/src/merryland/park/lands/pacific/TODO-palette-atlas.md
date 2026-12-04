# 南太平洋 · 色板与图集待办（R4-B2 → 收尾会话）

本组不改 `park/style/palette.ts` 和 `park/atlas.ts`。下面这些颜色目前写成文件内常量，请收尾会话并入 `MLD_LAND_PALETTE.pacific`，再把各文件里的常量改成读色板。

## 1. 建议新增的色板字段

| 建议字段 | 色值 | 现在所在位置 | 用途 / 依据 |
|---|---|---|---|
| `mintDark` | `#6AB89A` | `lands/pacific/landmarks.ts` `MINT_D` | 礼堂薄荷顶封檐带、山花门廊封檐 / 圆窗框（比薄荷 `#8FD8B8` 暗一档） |
| `hallPlinth` | `#D8D2C4` | `landmarks.ts` `PLINTH` | 礼堂台基、台阶 |
| `finial` | `#D9A53F` | `landmarks.ts` `GOLD` | 屋脊八角小亭宝顶 |
| `fringe` | `#E8662A / #F4EFE6` | `build.ts` 图腾门、`boats.ts` 冲浪站、`coaster.ts` 站房 | 鲨齿流苏两色（= 图腾橙 / 图腾白，建议直接读 `accent[1]` / `primary[0]`） |
| `thatchLight` | 见第 2 节 | `build.ts` `THATCH`、`rides.ts` / `boats.ts` / `coaster.ts` `THATCH` | 茅草亮色 |

已经改成读色板的：薄荷 `primary[2]`、图腾黑 `accent[0]`、图腾橙 `accent[1]`（tapa 纹饰带）、门板深棕 `trim`。

## 2. 需要 Opus 拍板的色差：茅草有三种黄

| 位置 | 现值 | 说明 |
|---|---|---|
| C3 片区卡 / `palette.roof` | `#A8824A`、`#6E5232` | 标准值 |
| `build.ts` 草裙摊、茅草伞、图腾门 | `#8A6A3A`、`#6E5232` | 偏暗 |
| `rides.ts` 蹦极观演亭、`boats.ts` 冲浪站、`coaster.ts` 站房下叠 | `#C9A25A` | 偏亮偏黄 |
| `coaster.ts` 站房上叠（R4 新增） | `#A8824A` | 按 C3 |

R4 只给这些草顶加了 `thatch` 程序纹，没有统一颜色（统一会改变现有画面，属于色板决定）。建议收尾时统一为「亮 `roof[0]` / 暗 `roof[1]`」两色，下叠亮、上叠暗交替。

## 3. 片区 build.ts 里仍是硬编码的颜色（R1b-6b 遗留，本组未动）

`TOTEM`（= `primary[0]`、`accent[0..3]`，现在作为 `TotemPal` 传给 `kits/polynesian`）、`BAMBOO #6F8A3A`、`BAMBOO_D #56702C`、`FIRE #FF7A2A`（片区卡 `nightWarm` 是 `#FF9A3A`，两者不一致）、`LAVA #3A3A3E`（= `primary[1]`）、`BOARDS`、扶桑花红 / 橙、叉旗红 `#E02A2A`（= `accent[5]`）。

## 4. 图集

- 本组没有新增招牌，也没有改招牌原文。
- 南洋礼堂按 C3 没有文字招牌（`spec.landmarks[].signs` 为空），不需要图集位。
- `蹦极跳`、`飞艇冲浪`、`破浪过山车`、`镭射战船` 四块招牌仍由 `rides.ts` / `boats.ts` / `coaster.ts` 的 `litSign` 画，本组未动位置。
- R4 在过山车站房加的 tapa 纹饰带放在站台北沿（栏杆下、竹编裙板上沿），不在招牌所在的檐下，招牌版面改动不受影响。
- 冲浪站下檐新加了一圈流苏（檐口高 deckY + 3.6，齿长 0.34 m）。东侧招牌 `surf` 连底板高 1.3 m（牌心 deckY + 3.0），底板顶到 deckY + 3.65，在流苏外侧 0.1 m，正好挡住招牌宽度（约 4.1 m）内的那段流苏，属正常前后遮挡，不穿插；若招牌版面改高，底板会更多地伸出檐口，建议同时把牌心下移。
