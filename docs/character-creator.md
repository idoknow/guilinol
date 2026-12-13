# 角色创建（捏人）设计 · IDOK-133

> 状态：现行
> 负责范围：注册后捏人页（体型、样貌、发型、首套穿搭）的流程、界面、存档字段和路人复用
> 代码入口：`web/src/ui/creator.ts`、`lib/avatar.ts`、`web/src/walk/character.ts`、`web/src/walk/build-pacer.ts`、`web/src/walk/outfit-partition.ts`、`web/src/walk/mascot-suit.ts`、`web/src/traffic/crowd.ts`、`web/src/traffic/street-wardrobe.ts`
> 最后核对：2026-12-12

Rock 2026-11-22: the default look should be simple. After registering, players enter a page where they
customise their character. Make the people look Chinese and dress them in what young people in China
actually wear today.

### 街面 NPC 搭配

**路人不穿玩家的初始装扮。** `web/src/traffic/street-wardrobe.ts` 是路人搭配册：每季（短袖 / 长袖 / 外套）1000 套，按年龄段分册（学生 200、青年 320、中年 280、老人 200），只从漓尚服饰的程序化在售款里抽（[漓尚服饰](boutique.md)的漓尚线 + 市井线），所以 12 套初始装、日常免费款、志愿者装、奶蛙玩偶服和 NPC 制服都不会出现在路人身上。

- 季节按全服时钟的北京时间月份：5–9 月短袖，12–2 月外套，其余长袖。短裤、及膝裤、凉鞋只在夏天；外套季不出裙子和九分裤；马甲不配短袖季。
- 各年龄段按款式族调权重：学生偏运动校服、文化衫、卫衣；中年偏行政夹克、的确良衬衫、翻领衫；老人偏汗衫、针织开衫、对襟衫、千层底布鞋。
- 配色三条：上下装明暗差 ≥ 0.1；不两件鲜色同时上身；两件都是彩色时色相相近（≤ 40°）或对比（≥ 140°），且鞋只能是素色。同季没有重样的三件套。
- 册子首次取用时确定性生成（一季约 5 ms），缓存到页面关闭。

**谁在用：**

- 主城街上（`crowd.ts`）：带骨骼的路人用 28 个模板槽（桌面）/ 21 个（触屏，按需构建，一次一个）。模板分帧构建：`buildPasserby(…, paced=true)` → `previewCharacter(…, paced)` 把建模、描边、五官、衣服分区、书包等拆成约 20 步，由主循环 `npc` 更新每帧推进一小段（预算 0.5 ms，至少一步，见[主循环](game-loop.md)），建完才替换批量小人；其它调用方（捏人页、封面、联机玩家、园区、店内客人）照旧一次建完，结果逐字节相同。行人 ID 哈希到「家」槽；家槽已有人在视野里时改用下一个空闲槽，不出现并排走的双胞胎。没人用的槽每 2.5 s（触屏 6 s）换一套搭配册里的下一套（只改顶点色和 uniform，在 `backgroundSlot` 空档里做；该槽回收池里的旧克隆先丢弃）。每个模板约 2 MB、1.9 万三角形：桌面 28 个比原来的 21 个多约 14 MB，触屏仍是 21 个。换一次装 0.3 ms；桌面街口 1200 帧开 / 关轮换对比，超过 50 ms 的帧 42–43 帧、长任务总时长 3.2–3.7 s，差别在噪声内（本机 Metal 无头浏览器测的，不代表真机）。
- 所有走 `randomPasserby` 的 NPC（奶茶店顾客、米粉店食客、牌局对手、医院访客、小香港街坊、无人机镜头里的人）都从当季搭配册随机拿一套；医院职员、急救员等制服照旧覆盖。
- 电驴骑手（`rider-pool.ts`）：孩子取学生册，大人青年 / 中年交替，头盔照旧。
- 富甲天下的十个对手按角色从目录里挑款式族和颜色（竹筏老汉穿麻布对襟衫配灯笼裤、木匠穿斜纹工装衬衫配木工裤……）。

**着色器：** 路人衣服的工艺参数（面料、领型、门襟……）以 uniform 传给布料着色器，所有 NPC 衣服共用一个程序（`previewCharacter` 的 `npc: true` → `shareNpcCraft`），换搭配不重编译；玩家自己仍把工艺烘成常量（编译一次、运行更省）。两种写法逐像素一致。

验收：`node --import tsx --test scripts/test-street-wardrobe.mjs`（随 `npm run test:unit`）检查季节、每季每年龄段套数、不含默认拥有单品、季节规则、配色规则、同季不重样、款式铺开度和槽位映射可复现。

### 全身玩偶服（IDOK-1216）

玩偶服是 `top` 槽的一件商品（目录项带 `costume: true`，配色登记在 `web/src/walk/mascot-suit.ts` 的 `MASCOT_SUITS`）。现有一件：「奶蛙玩偶服」`top_naiwa_suit`，单件和同名套装 `outfit_naiwa_suit` 都免费、开局即拥有（目录 `defaultOwned`，同时登记在 `lib/avatar.ts` 的默认拥有列表里），捏人页「角色更改」和衣柜里直接可选。

- 穿上后 `withMascotSuit`（包在 `styleCharacter` 返回的穿搭控制器外层）隐藏人体（身体和描边 `setDrawRange(0, 0)`）、五官、头发、裙子、帽子和包，换成一个绑在同一套骨骼上的程序化 SkinnedMesh，走、跑、骑车、表情动作不用改。玩家、联机其他玩家、捏人页和商店试衣都走这条路径。
- 模型按 `figure.glb` 绑定姿势建模，按身体的头骨高度等比缩放，三种体型通用；同一体型的所有穿着者共用一份几何体和材质。约 1.1 万顶点、2.2 万三角形，每人 1 次 draw。
- 形体按需求方四视图逐行量轮廓宽度对齐（正面、侧面各高度误差在几个百分点内）。手臂按下垂姿态建模（绕肚子外弯、手收回到胯旁），再绕肩关节转回 T 姿势，骨骼把手臂放下后就回到画好的位置；腿相对髋骨向外偏 0.10–0.14 m，脚尖外八约 11°。手持物仍挂在真实手骨上，会和手套对不齐。
- 要像角色本身，不像人穿了衣服（IDOK-1216 反馈）：不加描边（手臂和身体交接处会出现分件的线）、不画缝线和拉链，奶白肚子边缘渐变融进身体，只有手和脚是褐色。肚子和底部暗部在着色器里按静止坐标画，不用贴图；光照沿用 `characterLight`，暗部偏暖。
- 玩偶服不参与商店和捏人页的「随机混搭」，街面 NPC 不会穿。
- 手臂按毛绒整只摆动：前臂和手套只跟随手肘弯曲的 30%（`ELBOW_FOLLOW`），跑步时人体手肘弯 90° 也不会把前臂甩出去。穿着玩偶服时，捏人页完成时的挥手动作会跳过（手举过头顶会穿过头部）。

新增一款玩偶服：在 `MASCOT_SUITS` 加配色，在 `web/src/game/catalog.ts` 加 `costume: true` 的 `top` 商品（需要的话再加套装）。

验收：`node --import tsx --test web/src/walk/mascot-suit.test.mjs`（目录与价格、顶点预算、蒙皮权重、隐藏/恢复人体）。

### 1. 外观方向

参考广西街头日常穿着。角色采用原创低多边形几何、柔和过渡的主光、随夜色减弱的亮度和深色外轮廓（`#1f2326`）。描边仅用于角色，以背面外扩生成，身体宽约 1.5 cm，随距离自然缩小。四肢略壮，肩线圆润，头身比约 1:6.5。男、女约 1.72 m 和 1.62 m，女性略收腰、胯略宽、肩窄约一成。

- 脸部用贴合脸面的顶点色画出深色椭圆眼睛、短上眼睑和眉毛，嘴唇保留一小块唇色，鼻子用一小块阴影。圆脸、鹅蛋脸和方下颌通过面宽、下颌轮廓区分。
- 五档肤色为 `#f3d7bf`、`#e9c3a1`、`#dcb08a`（默认）、`#c99772`、`#a97b58`。发色为黑、深棕、栗棕和灰棕。
- 发型露出额头，侧面让开脸颊。男款为寸头、微分碎盖、纹理烫、渐变短发、狼尾和中分。女款为长直发、高马尾、低丸子头、锁骨发、短狼尾和齐刘海短发。每款用 300–600 个顶点组成闭合的低多边形发簇。
- 首套穿搭都不背包，颜色中低饱和，无品牌标识。

| 穿搭 | 男款 | 女款 |
| --- | --- | --- |
| 基础（默认） | 米白长袖、黑直筒裤、小白鞋 | 同男款 |
| 夏天街头 | 白背心、深灰短裤、人字拖 | 白 T 恤、牛仔短裤、凉鞋 |
| 短袖 T 恤 | 灰蓝素 T、卡其短裤、运动鞋 | 素 T、及膝半身裙、运动鞋 |
| 防晒衣 | 浅蓝连帽防晒衣、黑运动裤、运动鞋 | 浅粉防晒衣、阔腿裤、运动鞋 |
| 通勤 | POLO 衫、西裤、黑皮鞋 | 衬衫、西装裤、平底鞋 |
| 校服 | 蓝白运动校服 | 同男款 |

### 2. 流程

```
注册 → 验证邮箱 → 【创建角色】 → 进场动画 → 游戏（出生点）
登录且无外形的老用户 → 首次进入游戏前弹一次【创建角色】（可跳过=默认外形）
我的账号 / 衣柜 → 「修改外形」→【创建角色】（编辑模式，不扣费）
```

Page steps (the tabs can be clicked in any order; the bottom primary button follows the step order):

1. **体型**: 男 / 女. Switching re-picks the matching default hairstyle and outfit.
2. **样貌**: skin tone (5), face shape (6, see §6), brows (4), eyes (4).
3. **发型**: 6 hairstyles plus 4 hair colours.
4. **穿搭**: the starter outfits from above (12 since IDOK-229, see §6). These are free starter clothes. Shop items keep going
   through the existing wardrobe.
5. **确认**: shows the nickname (from registration). The 「进入桂林」 button finishes.

Global actions: 「随机」 (a random combination; the button spins once like a die), 「重置」, and 「跳过」
(the first-time creation only).

### 3. 界面

- **Desktop**: the left 60% is the stage and the right 40% is the panel. The stage background is a
  vertical gradient from pale mist green `#dfe8e3` to `#c9d8d2`, with a faint low-poly karst-hill
  silhouette at the bottom (8% opacity). The character stands on a light-grey disc platform.
- **Mobile (390×844)**: the stage is the top 52%. The bottom is a draggable sheet with icon tabs at
  the top and a 3-column option grid.
- **Option cards**: 3D thumbnails of the head or full body, rendered offline in the same visual style
  and generated into sprite sheets by the pipeline. The selected card gets a 2px `#20998d` border and
  a ✓.
- **Typography and colour**: follow `docs/ui.md`. Panel `#f7f5f0`, text `#2b3036`, primary button
  `#20998d`.
- **Camera**: the 体型 / 穿搭 tabs frame the full body. The 样貌 / 发型 tabs push in to a
  head-and-shoulders close-up (0.45 s ease-out). Dragging rotates the character, with inertia.
  Double-click resets the view.

### 4. 动效（全部 ≤ 400 ms，`prefers-reduced-motion` 时只保留淡入淡出）

| 时机 | 动效 |
|---|---|
| Entering the page | Stage fades in, camera dollies in 0.6 s. The character plays idle and turns 25° once to face the camera. Panel slides in from the right (from the bottom on mobile), 0.3 s. |
| Switching tabs | Option grid slides horizontally with a 180 ms crossfade. The camera move starts at the same time. |
| Choosing an option | Card scales 0.96 → 1 (120 ms). Changed part of the character: colour fades over 200 ms; a model swap (hair/clothes) pops 0.9 → 1.04 → 1 in 180 ms. Choosing an outfit plays a short glance-down "look at my clothes" pose (0.8 s). |
| Randomise | Die icon spins 360°. All slots switch in sequence, 60 ms apart. |
| Finishing | Character waves (new 1.2 s `wave` clip). The camera pulls out and the scene fades to white (0.6 s), then fades into the spawn point. |

### 5. 数据与接口

- `glol.avatar.v1`, saved in `player_saves` alongside the wardrobe:
  `{v:1, body:'m'|'f', skin:0..4, face:0..5, brows:0..3, eyes:0..3, hair:'m_buzz'|..., hairColor:0..3, look:'basic'|..., outfit?, sculpt?, createdAt}`
  (type and `sanitizeAvatar()` in `lib/avatar.ts`; `sculpt` is the IDOK-712 face-sculpt offset string, `lib/face-sculpt.ts`).
  A missing value means no character has been created yet, which triggers the first-time creation flow.
- Starter outfits map to the existing `EquippedOutfit`. They are default-owned and free, and they
  don't interfere with the shop's ownership logic.
- Rendering: the man and the woman are two base meshes (`figure_m.glb` / `figure_f.glb`) that **share
  the 66-bone skeleton**, so walk/idle/vehicle poses and `pipeline/avatar_walk.py` are reused directly.
  Hair is a separate rigid mesh attached to `attach_head`, the same mechanism as hats; it is hidden
  while a hat is worn. Neither body has a built-in backpack. All starter outfits leave the bag slot empty.
  The 1.72 m and 1.62 m bodies use flat colours and a back-face outline. Face contours
  follow the selected jaw, with eyes, brows and lips fitted to its surface.
  Clothes keep the zone-recolour approach of `outfits.ts`; the women's skirt is its own mesh.
- Budget: each body ≤ 7k vertices, each hairstyle ≤ 600 vertices, all assets ≤ 450 KB added in total.
  The creation page is its own lazy-loaded chunk, so first-frame time on the tour home page stays
  ≤ 1.05× the current main branch.

### 6. IDOK-229 扩充与路人（2026-11-24）

- 脸型 6 种：鹅蛋脸 / 圆脸 / 方下颌 / 瓜子脸 / 长脸 / 宽颧脸（`web/src/walk/character.ts` `faceShape`）；眉形 +剑眉，眼型 +圆眼。
- 首套穿搭 12 套，新增卫衣工装、城市冲锋衣、牛仔外套、叠穿衬衫、针织开衫（女款配棕色百褶中裙）、运动套装。图案由服装着色器 `pattern` 画出（`creator-ink.ts`），不加 draw call。兜帽、领口这类小件放在 `starter-details.ts`。
- 路人（`web/src/traffic/crowd.ts`）：近处路人使用与玩家相同的骨骼角色，外形从捏人选项中随机生成，并播放走路和站立动画，步频随速度变化。骨骼路人上限桌面 28 人、移动端 12 人，优先镜头视锥内（桌面 76 m、移动端 52 m）和身边 12 m 内的人（`crowd.ts` `LIMIT` / `VISIBLE_RANGE`）。更远的路人仍由 BatchedMesh 绘制，已去掉斗笠。
