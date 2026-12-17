# 新手带玩「桂林第一天」

> 状态：现行
> 负责范围：机场引导之后的长任务链：九章 39 步，强制按顺序，把城里能玩的玩法各带一遍，向导用手机消息，到场放短片，每步和每章有奖励
> 代码入口：`lib/newbie-tour.ts`、`web/src/newbie/`、`lib/economy.ts`（新手奖励核额）、`scripts/verify-newbie-tour.mjs`
> 最后核对：2026-12-17

新角色在机场走完 Rock 做的三步引导（[onboarding.md](onboarding.md)）、坐龟龟打车到十字街之后，接着走这条任务链。向导是「阿漓」，不站在街上，只用手机消息说话。每一步都对应一个已有玩法，做完立刻发钱；集齐一章另发章节奖励。全链共 39 步，总额 ¥3,690。

## 怎么用

- **自动开链**：联机模式下，存档里机场引导记为走完（`onboarding.guide = 'done'`），且还没有 `newbieTour` 块，就自动开链，阿漓发第一条消息。没有 `onboarding` 块的老存档不自动开。
- **手动开**：L 互动菜单 →「新手任务」（只在联机模式显示）。没开过就开链，然后打开任务册。老玩家从这里开。
- **任务卡**（顶部，和接单任务简卡同位）：`序号/总数`、当前步标题和做法、奖励金额、「导航」键。点卡片打开任务册。阿漓的新消息挂在卡片下沿，停 6–14 s（按字数），点开是消息页。
- **强制顺序**（同机场引导）：只认当前步。别的步骤的信号来了不记、不发钱，做完当前步才换下一步。换到有地点的步骤自动开导航（任务卡「导航」键可关）。
- **任务册**：「清单」按章列出全部步骤和状态（已完成 / 当前 / 等待 / 未开始），没有逐步跳过；「消息」是阿漓发过的全部消息和到账记录。底部只有整体开关「跳过教程 / 继续教程」：跳过后任务卡收起、信号不记，「继续教程」从原来的当前步接着走。
- **到场短片**：走到当前步的地点 40 m 内（就地的步骤：换到这一步 2.5 s 后）、步行站稳 1.2 s，放一段约 10 s 的实景短片，见下文「到场短片」。每段只放一次，任何时候可跳过。
- **等门的步骤**先绕过，做后面的；整章只剩等门的步骤时任务卡显示等待原因：
  - 蜜雪两步：游戏时间 7:30–23:30；
  - 解放桥执勤：交警晚上下班（`achievements/catalog.ts` 的 `isNight`）；
  - 笑满天：北京时间 10:00–22:30 开园（开发环境不限）；专线车每天游戏时间 10:00 发车；
  - 买电驴：余额 ≥ ¥1,800；改装和炸街要先买下电驴。
- 游览模式下任务卡收起、信号不记。

## 设计与接口

### 步骤表（`lib/newbie-tour.ts`）

前后端共用的纯数据：`TOUR_CHAPTERS`（章：`id`、`label`、`bonus`、`steps`），步骤：`id`、`title`、`hint`、`msg`（阿漓的消息）、`reward`、`at`（导航坐标 x, z，可缺）、`place`。

| 章 | 步骤（奖励 元） | 章节奖励 |
|---|---|---|
| 落脚十字街 | 走 30 m 20、开地图 20、做表情 20、拍照 30、下十字街地下街 40、扫共享电驴 30 | 80 |
| 吃口桂林味 | 蜜雪买一杯 30、田源煮米粉 100、金龍寨打油茶 100 | 100 |
| 街头营生 | 租三轮 50、出摊卖一单 120、蜜雪当班 80、解放桥执勤 120、米粉外卖 60、同城跑腿 60、路边租车 40、专车 60、街道竞速 60 | 200 |
| 置办行头 | 漓尚买衣服 100、街拍 80、电驴试驾 50、去桂火改装看看 30 | 100 |
| 市井一天 | 升旗 80、看广场大屏 30、小香港地下街 40、打一局牌 60、认人民医院 40 | 100 |
| 山水之间 | 七星公园看景 40、划船 60、钓鱼 80、游泳 40、景册盖新印 40 | 120 |
| 上天入地 | 公交 30、无人机 60、直升机 120 | 120 |
| 笑满天 | 坐专线进园 200 | — |
| 自己的车 | 买电驴 200、改装一件 100、炸街 150 | 200 |

没放进来的：拼车（只能联机多人）、烟铺（可能有未成年玩家）、拳击。打车首单在机场引导里已经带过。

### 完成信号（`web/src/newbie/signals.ts`）

只读不写。事件类即时到，body 标记类由 `tick` 每 0.25 s 看一次。每个步骤的来源写在 `STEP_SIGNALS`，单测核对它和步骤表一一对应。为这条链新加了三个窗口事件（各一行，不改玩法逻辑）：

| 事件 | 发出位置 | 含义 |
|---|---|---|
| `glol:emote` `{id}` | `web/src/walk/index.ts` | 做出一个表情（收势不发） |
| `glol:flag-raise` | `web/src/flag/index.ts` | 开始升旗 |
| `glol:stall-sale` `{kind}` | `web/src/stall/base/session.ts` | 摆摊成交一单 |

其余用已有信号：`shop:buy` / `shop:open` / `testride:start` / `garage:mod` / `mission:done`（按任务 id 前缀分线）/ `money:change`（按 reason），`glol:photo-saved`、`glol:noodle-eaten`、`glol:drink-served`、`glol:cards-round`（`code === 'OK'`）、`qixing:view`、`fishing:catch`（`speciesId` 非空，垃圾不算）、`walk:swim`（`phase === 'surface'`），body 的 `data-szj-indoor`、`data-xxg-indoor`、`data-hosp-indoor`、`data-duty`、`data-ride`、`data-vehicle-ownership`（`personal` 才算买车，试驾不算）、`data-bus`、`data-helicopter`、`data-merryland-active`、`data-street-show`，以及主循环传进来的脚下位置、载具、地图开关、无人机姿态。

### 控制器（`web/src/newbie/tour.ts`）

- `mountNewbieTour(host)` 在 `main.ts` 懒加载，`tick(dt)` 挂主循环 gameplay 段（紧跟 `newcomer.tick`），不自起循环。
- 发奖：`creditReward({source:'newbie_tour', refId, amount, idempotencyKey:'newbie_tour:'+refId, patchSave})`，入账和 `newbieTour.done` 在同一次写盘里写上；幂等重放时补写完成标记。章节奖励的 refId 是 `chapter.<章 id>`；整章完成但没有章节标记的（章节那笔写盘失败、云合并带来整章完成），`tick` 每 0.5 s 补发，失败后隔 10 s 再试。
- 导航：`play` 模块的 `nav.set(target, {source:'map'})` + 地图钉子，走到 10 m 内自动结束。只清自己开的导航，玩家换了目标就不动。
- 让位：接单任务简卡（`.gl-mission-hud`）、机场引导步骤卡（`.nb-card`）在显示，或拍照、入场影片、回家时，任务卡收起，消息只记未读。
- L 菜单入口发 `newbie:open` 窗口事件。
- `hit(id)` 只在链进行中、当前步门开着且 `id` 等于当前步时生效，其他一律忽略。换步时 `setNav(step)` 自动导航（等门的步骤不开）。
- 验收钩子：开发环境或 `?verify` 下挂 `window.__glolNewbie`：`state()` 返回 `{current, done, films, earned}`，`hit(id)` 模拟信号，`film(id)` 直接放某步短片，`skipFilm()`，`coach()` 返回操作指引当前阶段 `{step, stage, ring, tip, caps, nudge}`。

### 操作指引（`web/src/newbie/coach-steps.ts`、`coach.ts`、`coach.css`）

每步「怎么操作」按端出两套，端只认 `ui/input-mode.ts`（`touchUi()`，换端发 `glol:input-mode` 时马上换）：

- **任务卡第二行**：`STEP_COACH[id].sub` 的 `desk` / `touch` 说法替换步骤表的 `hint`（任务册清单同样换）；`{动作}` 换成 `input/keymap.ts` 当前绑定的键（改键跟着走），`{wasd}` 是前左后右四键连写。没写 `sub` 的步骤（不分端的，如走进地下街、看大屏）照用 `hint`。
- **电脑**：任务卡下一行浮出键帽（`.tz-keys`），走路是 W A S D 倒 T，按下对应键时那颗亮起；要点的控件（小地图、主交互键、快门、表情轮盘、L 菜单项）同时画圈。
- **手机**：圈住真实按钮（`.nbc-ring`）并在朝屏幕中间一侧配一句气泡（`.nbc-tip`），如走路圈左下摇杆「按住往前推」、表情圈扇子键「点这里做表情」、接单先圈「互动」再圈菜单里的「接取任务」。圈和气泡 `pointer-events: none`、z 85，不挡按钮、不吃手势。
- **阶段**：每步一组阶段，从上往下取第一个满足的：`when`（这个面板开着，如 L 菜单、拍照、钓鱼界面）、`near`（离当前步地点多近，m）、`ring`（要圈的控件看得见，`has` 按文字挑菜单项）。都不满足只显示任务卡。
- **卡住提醒**：同一阶段 10 s（`NUDGE_AFTER`）没按提示里的键、没碰圈住的控件（按住摇杆 / 按住 W 不算发呆），圈加粗并再扩散三次、键帽提亮（不做循环动画），阿漓发一条「别急：…」（每步一次；没写说法的按键帽兜底成「按 F 进店」）。设置里改了键，键帽下一次刷新就换成新键。
- **显示条件**：链进行中、当前步门开着、任务册和短片没开、没有让位的卡片；拍照模式下任务卡收起，但快门的圈照显示。
- 到场短片字幕第二句提到按键的，在 `STEP_FILMS[id].touch` 写手机说法，`filmLines(def, touch)` 按端取。

### 到场短片（`web/src/newbie/films.ts`、`film-plan.ts`、`film.ts`）

- **哪些步骤放**：`STEP_FILMS` 登记 29 步。定点的拍 `step.at`（象鼻山盖章那步另给 `at` 拍山）；`here` 的（随地接单、在十字街走走、无人机）就地拍玩家周围。`FILM_EXEMPT` 列出不放的 10 步和原因：玩法自带开场 CG 或分步教学（三轮车行、摆摊、米粉店、执勤、牌局、笑满天、提电驴）、纯界面操作（地图、表情、拍照）。新加步骤要在两张表之一登记，单测会查。
- **分镜**（`planFilm`，纯函数）：高空远景（来向偏 25°、110 m 外推到 80 m）→ 绕场半环（半径 30 / 22 / 15 m 里挑可见机位最多的一组）→ 玩家肩后（身后 4.6 m、高 1.9 m，机位和注视点一起横移，玩家落在画面左侧三分之一、全身在字幕上方）。每镜 3.2–3.4 s，镜间 0.28 s 淡黑。墙挡视线用 `walker.sightBlocked` 探：远景逐级抬高，绕场换半径，肩后往前收。系统「减弱动态效果」下不推不绕，只切三个定点。
- **播放**（`playFilm`）：走 `main.ts` 的 `setCinemaRig({frame, focus, aerial})`，帧由主循环给，不自起循环；分块加载跟着镜头焦点。放映时 `body[data-intro='newbie']` 隐藏全部 HUD、冻结玩家，关相机图层 2（导航箭头）和名牌；上下黑边、底部字幕（地名 + 一句说明）、右上「跳过」（桌面带 `Esc`，Enter / 空格也跳过；触屏 ≥ 42 px，`.nbf` 已登记 `TOUCH_UI_SELECTOR`）。放映中键盘全部吞掉。收场淡黑后复原 rig、fov、near、图层、名牌。
- **不放的时候**：坐车（打车、拼车、上公交）、骑车、有弹层（同 `entry.ts` 判弹层的清单：对话框、店铺 / 衣橱 / 改装、各玩法面板）、别的过场或入场影片在放。
- 已看记录存 `localStorage['glol.newbie.films.v1']`（只是本机观看记录，不进存档）。

### 存档（`save.newbieTour`，`web/src/newbie/save-block.ts`）

```ts
{version: 1, state: 'active' | 'done' | 'off', stateAt: number, done: string[], skipped: string[], since: number}
```

- `done` 存步骤 id 和 `chapter.<章 id>`；`skipped` 是第一版逐步跳过留下的步骤 id，现在只保留不再写入，也不再绕过步骤（`chain.ts` 的 `isSettled` 只认 `done`）。列表最多 160 条，id 须匹配 `/^[a-z0-9_.:-]{1,48}$/`。
- 云合并（`mergeTour`）只往前走：`done` 取并集，`skipped` 去掉已完成的；任一端 `done`、或并集已含全部步骤就是 `done`，否则取 `stateAt` 较新的一端。
- 登记在 `lib/save-schema.ts`（可选字段）、`web/src/game/save.ts`（克隆、读取、合并）、`web/src/game/cloud-resolve.ts`（`progressKey`）。

### 服务端核额

`REWARD_RULES.newbie_tour = {maxPerTx: 单笔最高额, maxPerDay: 全链总额, once: true}`；`judgeTx` 再按步骤表核对：表外 id `UNKNOWN_SOURCE`，超过该步金额 `OVER_TX_CAP`，同一引用第二笔 `ALREADY_CLAIMED`。改金额只改 `lib/newbie-tour.ts`，两端同步生效。见 [economy.md](economy.md)。

## 约束

- 只在联机模式跑；游览模式不记、不显示。
- 界面按 `theme.css` 令牌：深色圆角半透明、白字，不用 emoji；任务卡触屏可点区 ≥ 42 px，`.tz-card` 已登记 `walk/input-guard.ts` 的 `TOUCH_UI_SELECTOR`，任务册是 `dialog`，走 `safeShowModal`。
- 性能：每 0.5 s 重算一次视图，信号轮询 0.25 s 一次，只读 `document.body.dataset` 和几个 getter；不加 three.js 物体，不占帧预算。
- 文案里的地名、按键来自各玩法当前实现，玩法改了交互要同步改 `hint`。

## 验收

```sh
npm run test:unit                          # 含 web/src/newbie/newbie.test.mjs：步骤表、信号覆盖、存档合并、排序、服务端核额、双端指引与字幕
npm run test:save                          # newbieTour 字段登记与样本
npm run verify:newbie-tour                 # 先 build:fast 再无头跑；截图在 /tmp/newbie-tour
```

`verify-newbie-tour.mjs` 在桌面 1440×900、手机横屏 844×390、手机竖屏 390×844 三个视口各跑一遍：开链、任务册在屏内（≥ 8 章、≥ 35 步）、册里没有逐步按钮、只有「跳过教程」；关册后开场短片自动放（`data-intro=newbie`、字幕、任务卡让位、跳过键在屏内且触屏 ≥ 42 px），远景 / 绕场 / 肩后各截一张，放完交还并记已看；操作指引按端出两套（电脑：说法带 WASD、键帽 W A S D Shift 在屏内、按住 W 那颗亮起、走路步不画圈；手机：不出键帽、圈住摇杆且气泡在屏内；两端地图步圈住小地图、表情步电脑出 G 键帽 / 手机圈住表情键，停 10 s 后加重并发「别急」提醒）；跳步信号（表情、升旗、拍照）不记不发钱，按顺序做完三步记完成、到账、出阿漓消息，重复信号不重复发钱；任务卡不压常驻 HUD、不挡屏幕中心、触屏可点区 ≥ 42 px；换到十字街地下街自动开导航；直接放这一步短片再按 Esc（触屏点「跳过」）收场，fov 复原、任务卡回来；无页面报错。截图写到 `--out`（默认 `/tmp/newbie-tour`）。
