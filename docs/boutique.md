# 漓尚服饰：换装货架与街拍局

> 状态：现行
> 负责范围：服装店（`kind: 'clothing'`，漓尚服饰 8 家店）的店内界面、2600 件程序化服装目录、街拍局玩法与酬劳
> 代码入口：`web/src/boutique/`、`web/src/game/fashion/`、`web/src/walk/outfit-warm.ts`、`web/src/walk/fitting-stage.ts`、`web/src/ui/shop-overlay.ts`
> 最后核对：2026-12-10

进漓尚服饰（任意一家，见 [商铺与全城分店](shops.md)）打开的是这套界面：左边试衣台上站着自己的角色，右边是货架。逛店就是挑衣服、点一下立刻上身、看着顺眼就买；左下「街拍局」开一组 60 秒的限时搭配挑战，拍得好有酬劳进钱包。

## 怎么用

**逛店**

- 页签：上衣 2000 件（漓尚线 1000 + 市井线 1000）、下装 500 件、鞋履 100 双、配饰 7 件、成套 6 套。上衣、下装、鞋履按「款」上架（同一剪裁的不同颜色合成一张卡），卡上色点是这款有几种颜色。
- 筛选：风格（街头 / 休闲 / 复古 / 机能 / 国潮）+ 色调（黑白灰、大地、暖调、冷调四个色点），可叠加。
- 点卡片 = 直接穿上试；详情区换颜色、看材质和版型；「买下 ¥N」付钱，已买的显示「已穿上」。身上有几件没买时详情区出「全部买下」，翻到别的页签也不丢。
- 翻页：底部箭头、`←/→`，或在货架上横滑。触屏下每个可点区 ≥ 42 px。
- 舞台：拖动转身，右下按钮在正面 / 背面之间切。逛鞋履时镜头推到脚。
- `Esc` 或右上 ✕ 离开；没买的试穿会退回进店时的穿着。

**街拍局**

1. 每张照片出一道题：桂林地点 + 时段（东西巷午后、象鼻山清晨、阳朔西街夜、遇龙河雨后、两江四湖夜、正阳步行街正午、漓江黄昏、龙脊梯田晨雾、靖江王城午后、七星岩洞中），要求一种风格、一种色调；第 3 张起多一个附加要求（短袖 / 长袖 / 露膝 / 阔腿……）。
2. 依次从候选里挑上衣、下装、鞋（桌面按 `1`–`6`，触屏点卡片），每件立刻上身，候选数从 3 件涨到 6 件。每个部位至少有一件全对。
3. 三件选完按快门：闪光、定格、拍立得飞出，按风格、色调、搭配、速度打分评 S / A / B / C。S 加 3 秒（越往后越少）、A 在前 5 张加 1 秒，B 扣 1 秒、C 扣 3 秒。连续 A 以上有连拍倍率（最高 ×2）。
4. 时钟只在挑衣服时走，60 秒用完收工，出杂志封面：本期得分、张数、最长连拍、最佳那张做封面。按 `Enter` / `R` 再拍一组，或「买下封面这身」，或回店里。
5. 中途「退出」或 `Esc` 直接回店，不结算。

隐藏的搭配分：全身高饱和色不超过两种、上下装有明暗层次时更高——三件都对但上下一个色，只能拿 A。

## 设计与接口

- **入口**：`mountShopOverlay` 内部挂 `mountBoutique(hooks)`；`openShop` 遇到 `shop.kind === 'clothing'` 改开漓尚界面，其余店照旧。`isOpen()` 两者取或，`close()` 两边都关。主循环在商店打开时调 `shopOverlay.tick(dt)`（`web/src/walk/tick.ts`），街拍时钟、计分滚动、拍立得动画都由这一帧推进，不另起循环。
- **试衣台钩子**（`ShopOverlayHooks`，实现在 `web/src/walk/shop-hooks.ts`）：`onWarmOutfit(eq)` 先编译要换的衣服再上身（`outfit-warm.ts`，避免换装那帧卡顿）；`onStageMood(mood)` 按街拍地点给试衣台调色（`fitting-stage.ts` 的 `setMood`，只改天幕/地面/壁龛的着色器 uniform）；`onStageKick(strength)` 快门时轻震镜头；`onStageCapture(cb)` 截下一帧做拍立得和封面照片（试衣台不在时返回 `false`，界面改用线稿）。
- **目录**：`web/src/game/fashion/` 按版型家族 × 52 色确定性生成（上衣漓尚线 35 族 + 市井线 34 族、下装 26 族、鞋 13 族），`catalog.ts` 合进 `OUTFIT_ITEMS` 等 SSOT 表；件数 = 目标 − 手调成品款里已在售件数。上衣两条线编号互不相交（漓尚 `top_ls####` / 款 `t###`，市井 `top_sj####` / 款 `sj###`；下装款 `b###`、鞋款 `s###`），款号全目录唯一，加线不挪动旧件 id。市井线是街坊日常款（汗衫、的确良衬衫、行政夹克、针织开衫、运动校服、钓鱼马甲……），街上路人的搭配册主要从这里抽，见 [角色创建 · 街面 NPC 搭配](character-creator.md)。`web/src/boutique/stock.ts` 把同剪裁不同色的件合成「款」供货架用。
- **街拍逻辑**：`snap/rules.ts`（出题、判件、计分、加时、酬劳）和 `snap/game.ts`（状态机 `brief → pick → shoot → review → … → over`，输入 dt 和点选，输出事件）都是纯函数，不碰 DOM、时钟和 `Math.random`；随机用 `seeded(hashString(runId))`。界面 `snap/snap-view.ts` 只按事件播动画和程序化音效（`sfx.ts`，五声音阶，连对音高递进）。
- **钱**：买衣服走 `executePurchase`；街拍酬劳 = 得分 ÷ 10（取整），单组封顶 ¥300，走 `creditReward({source: 'mission_errand', refId: 'lishang_street_snap'})`，服务端按 `REWARD_RULES['mission_errand:lishang_street_snap']`（单笔 300、每天 3600、间隔 60 s）裁定。一组至少 60 秒选衣时间，正常收工都满足间隔。
- **本地记录**：`localStorage` 的 `glol.boutique.snap.best`（最高分）和 `glol.boutique.snap.runs`（期数，封面上的「第 N 期」），不进 `glol.save.v1`。
- **地图**：`gameplay-map-pins.ts` 的 `clothing_shop` 标 `money: ['earn', 'spend']`，入账来源即上面的街拍酬劳。

## 约束

- 界面单屏不滚动：货架按面板实际尺寸算列数和行数，行高撑满，内容多了翻页；手机横屏（高 ≤ 520 px）卡片只留名字，详情区购买键挪到右侧。
- 进店时隐藏常驻 HUD（沿用 `body[data-shop-open="1"]`），触屏物品栏按钮也隐藏。
- 一组 60 秒共享时钟、单组酬劳 ¥300 封顶：模拟里高手一组约 3 分钟、¥300；熟手约 2 分钟、¥150；认真的新手约 ¥30；乱点约 ¥45，赚不过熟手一半（单测按 60 组平均守住）。
- 已知：某款衣服第一次上身仍可能有一次着色器编译（约 100–300 ms，之后不再有）。

## 验收

```sh
npm run test:unit
node --import tsx --test web/src/boutique/snap/snap.test.mjs
node scripts/check-outfits.mjs
```

- `test:unit` 里「服饰街拍」块（`rules.ts` + `game.ts`）行覆盖率 ≥ 80 %；单测覆盖：每题每个部位有全对件、同种子可复现、评级门槛、加时、酬劳上限与 `REWARD_RULES` 一致、四类 bot 收入排序和时长、停表规则、最后 5 秒读秒。
- `check-outfits.mjs` 全部通过；货架在售件数上衣 2000（其中市井线 1000）、下装 500、鞋 100，每个程序化款的工艺组合互不相同。
- 浏览器：`npm run dev` 后开 `http://127.0.0.1:5173/?play&verify`，控制台 `await viewer.walkTo(-924.31, -104.93, -1.8348, 'x'); viewer.walk.shop.open('shop_nikoniko_apparel')`，逛店、试穿、购买，开一组街拍打到封面，再拍一组、回店、`Esc` 离开后穿着与钱包一致；桌面 1440 × 900 和手机横屏 844 × 390（触屏）各打通一局，控制台无报错（本地不起 API 时 `/api/*` 的 404 除外）。
