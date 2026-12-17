# UI 体系「山水印」

> 状态：现行
> 负责范围：「山水印」UI 体系：`--ui-*` 设计令牌、组件样式与界面套用规则
> 代码入口：`web/src/ui/theme.css`、`web/src/ui/`、`web/src/ui/input-mode-media.ts`、`web/src/ui/pause-menu.ts`、`web/src/ui/guide.ts`、`web/src/ui/settings.ts`、`web/src/ui/gfx-settings.ts`、`web/src/look/gfx-prefs.ts`、`web/src/boot/gfx-bridge.ts`
> 最后核对：2026-12-12

网上桂林所有界面（主界面、游戏内 HUD、对话框、卡片、地图、反馈）共用一套设计语言：桂林山水 + 木刻书页 / 印章。唯一的来源是 `web/src/ui/theme.css`：颜色、圆角、阴影、间距、动效、字体都在那里定义成 `--ui-*` 变量，组件文件只引用变量，不再写新的色值、圆角和字号。

**2026-12（IDOK-1173）起整体视觉改为「深色圆角半透明」**，见下一节；本文其余各节的令牌名、规则仍然有效，只是值换了（墨青 → 深灰、宣纸 → 冷白、朱砂 → 亮红，衬线 → 无衬线，去掉印框与残边印形）。

S1（2026-11）重做了「游戏外」界面（主界面、账号、加载、关于、指南、设置、竖屏提示、更新卡/更新条、封禁提示），并把令牌改成下面这一版；S2（游戏内 HUD / 快捷栏 / 地图 / 抽屉 / 提示）和 S3（各玩法面板）照这里套。

## 深色圆角半透明（IDOK-1173）

适合叠在 3D 画面上的悬浮按钮组风格：底色深灰半透明、白色线条图标 + 白字、圆角，辨识度高。

- **令牌**（`theme.css`）：`--ui-surface` `rgba(20,22,26,.9)`、`--ui-surface-float` / `--ui-glass` `rgba(18,20,24,.6)`，文字 `#fff` / 74% / 50%，发丝线白 12% / 24%；圆角 `--ui-r-sm` 10px、`--ui-r-md` 12px、`--ui-r-lg` 16px；`--ui-serif` 改成无衬线字族（名字保留，组件不用改）。`--ui-frame-line`（对话框内衬印框）、`--ui-plaque-frame`、`--ui-mask-bar` / `--ui-mask-seal`（残边印形）都置空，不再画。
- **古风只留个别处**：封面书名用 `--ui-display`（衬线），圆形朱印遮罩 `--ui-mask-round`（快门、手机拇指键）保留。新界面不要再用刻线小像、印框、残边印章。
- **选中态 / 主操作**：白底黑字（`#fff` + `#111317`），开关开 = 白色圆胶囊，滑条走过的一段白色。
- **左上悬浮按钮组**（`.hud-me`）：一块深灰半透明圆角底 + 每键独立圆角悬停底；图标是 `hud.css` 末尾的白色线条遮罩（菜单、互动、账号、指南、复位、反馈），登录后的头像是白字圆形。

### 左侧菜单（Esc / 「菜单」）

`web/src/ui/pause-menu.ts`：按 `Esc` 或点左上「菜单」，从左边滑出一块**上宽下窄的斜切面板**（`clip-path`，斜边宽 `--pm-slant`），游戏暂停；右侧只压一层由左向右变淡的暗幕，点暗幕、`Esc`、「继续游戏」都关闭并恢复。菜单开着时 body 下除画布与菜单外的常驻 HUD 一律 `visibility:hidden`，不从面板底下透出。

| 页 | 内容 |
|---|---|
| 切换模式 | 联机 / 游览两张卡（当前模式白框 +「当前」签；没有单人模式），点别的模式走 `entry.ts` 的 `enter()`（与主界面同一流程、同一加载遮罩）；常用：大地图、名胜景册、玩法与按键、返回主界面，管理员（`role==='admin'`）多一个「管理后台」，新标签页打开 `/admin/` |
| 我的角色 | 头像字、昵称、UID；我的资产（统一服装更衣与车辆车库 3D 展厅，支持「查看更多信息」）、修改外形、账号资料；游客只有「登录 / 注册」 |
| 设置 | `settings.ts` 整块挂进来，见下表 |

- 入口：`registerPauseMenu(hooks)`（`entry.ts` 登记一次），`openPauseMenu(hooks?, tab?, category?)`；别处要打开设置用 `openSettings(category?)`（派发 `glol:open-settings`，例如拍照条「水印设置」→ `photo`）。
- 设置里正在改键时，`Esc` 先取消改键，不关菜单（`isCapturingKey()`）。
- 尺寸：桌面宽 468px；矮窗（≤520px 高）420px；竖屏（≤520px 宽）`100vw - 28px`。每层右内边距跟着斜边收，内容不压到斜边外。

### 设置的八个大类

| 大类 | 内容 |
|---|---|
| 画质 | 画质预设（极速 / 流畅 / 均衡 / 精细 / 自定义）、渲染比例、渲染距离、街区细节距离、植被渲染距离 |
| 光影 | 动态阴影、阴影精度（均衡 / 精细）、阴影距离、水面反射、反射精度、体积云质量（简洁 / 均衡 / 精细）、阳光光束、亮度 |
| 显示 | 抗锯齿（SMAA）、窗口模式（窗口 / 全屏）、帧率上限（不限 / 30 / 60 / 120）、视角、进入时自动全屏、开发读数 |
| 特效 | 泛光、暗角、胶片颗粒、速度感效果 |
| 声音 | 总音量、静音、环境声、环境音量 |
| 操作 | 表情动作、手机按键布局、键位（纯触屏不显示） |
| 拍照 | 拍照水印 |
| 世界 | 桂林真实时间、实时天气、我的位置 |

垂直同步由浏览器统一开启，网页无法关闭，设置里只写一句说明、不放假开关。

### 画质设置（`web/src/look/gfx-prefs.ts`）

存 `localStorage['glol.gfx-prefs']`，事件 `glol:gfx-prefs`。预设一键写整套；改任何单项后预设变「自定义」。没存过时按旧档位推出等价预设（`glol.gfx` low → 流畅、mid → 均衡、high → 精细；视野半径、立体云沿用旧设置），老玩家进来画面不变。

| 项 | 落到哪里 |
|---|---|
| 底层档 `tier` | `gfxState.select`（环境遮蔽、高画质特效包） |
| 渲染比例 0.5–1 | `boot/display.ts` 的 DPR 上限 × 比例 |
| 渲染距离 | `stream.setRenderRange`（半径仍归 rangeStore，旧视野面板改了会同步回来） |
| 街区细节距离 0.5–1.5 | `far-props.ts` 显隐距离倍率 |
| 植被渲染距离 0.4–1.2 | `stream.ts` 下发给森林的加载 / 卸载 / 淡出半径倍率 |
| 阴影开关 / 精度 / 距离 | `look/post.ts` 叠到时辰阴影配置；精细 = 柔和阴影（PCSS）+ 每帧更新（即旧高档的阴影） |
| 反射开关 / 精度 | `main.ts` 跳过镜面；`water.setMirrorScale`（精细 1.5×） |
| 体积云 | 简洁 = 关立体云（`prefs.realWorld.clouds3d`），均衡 = 一半云团，精细 = 全部 |
| 阳光光束 | 加载高画质特效包里的光柱，需开阴影 |
| 亮度 0.6–1.4 | 曝光倍率 |
| 抗锯齿、泛光、暗角、颗粒、速度感 | `look/post.ts` 合成链；低档只要开了任一后期项就不走直出 |
| 帧率上限 | `main.ts` 主循环开头跳帧（`?verify` 下不限） |

预设（桌面）：极速 = 低档、70% 比例、256 m、细节 60% / 植被 50%、关阴影反射后期；流畅 = 旧低档（320 m，手机 256 m、无反射）；均衡 = 旧中档（480 m，阴影反射后期全开）；精细 = 旧高档 + 960 m、细节 130% / 植被 115%、反射 1.5×。`?gfx=` / `?render=` 钉住时不被设置覆盖。

## 定位

这是一款**游戏**，面向所有人，而不是技术演示。文案用口语、不出现技术词（FPS、调用数、坐标等只在 `?debug` / `?verify` 下显示）。

## 三种材质

| 材质 | 用在哪 | 主要变量 |
|---|---|---|
| 墨青纸（深色） | 对话框、浮层、HUD 控件。实色，**常驻元素不用 `backdrop-filter`** | `--ui-surface` `--ui-surface-2` `--ui-surface-float` `--ui-text` `--ui-text-2` `--ui-text-3` `--ui-line` `--ui-line-strong` `--ui-fill` |
| 宣纸（浅色） | 需要阅读的东西：景点卡、景册、地图、加载页、选中态、钥匙帽、输入框 | `--ui-paper` `--ui-paper-2` `--ui-paper-hi` `--ui-ink` `--ui-ink-soft` `--ui-ink-3` `--ui-paper-line` `--ui-paper-fill` |
| 朱砂 | 当前画面上**唯一**最重要的动作（联机、提交、下一张、申诉），紧急 / 失败状态，以及印章本身 | `--ui-seal` `--ui-seal-hi` |

规则：

- 灰阶 + 一个强调色。朱砂不做装饰，同一屏只有一个朱砂主按钮；选中态用宣纸（`--ui-paper` 底 + `--ui-ink` 字），不用朱砂。
- 不用黄色徽标、薄荷渐变、装饰性渐变（主界面背景压暗的 `.home-shade` 除外）。
- 一个面只有一道线：要么 `border`，要么内衬印框，要么分隔细线，不叠加。
- 状态色 `--ui-ok` / `--ui-warn` / `--ui-error` 只用在小点、短句上，不铺底。
- 桂火金 `--ui-flex`（`#f2b53a`，与乐群路改装店店招同色）只用于改装台的炫酷值、炸街计分与连击（见 [电摩改装](emoto-mod.md)），不当别处的强调色。

## 形状

| 用途 | 变量 | 值 |
|---|---|---|
| 标签、印章、小点子 | `--ui-r-xs` | 2px |
| 控件（按钮、输入框、分段、条） | `--ui-r-ctl` = `--ui-r-sm` | 4px |
| 小卡片 | `--ui-r-md` | 6px |
| 对话框 / 面板 | `--ui-r-lg` | 8px |
| 宣纸卡 | `--ui-r-paper` | 6px |
| 圆点、头像点 | `--ui-r-pill` | 999px（**只给圆点**，控件不再用） |

- 控件是矩形，高度 `--ui-h`（38px，触屏 42px）/ 大按钮 `--ui-h-lg`（48px）。触屏可点区域不小于 42px。
- **内衬印框**：对话框不画外边框、不加阴影，而是往里缩 `--ui-frame`（5px）画一道 1px 实色线 `--ui-frame-line`。
  做法是**一条** outline，闭合、不拼接，圆角随 `border-radius` 同心内收：
  `border:var(--ui-frame-pad) solid transparent;outline:1px solid var(--ui-frame-line);outline-offset:calc(-1px - var(--ui-frame))`。
  `--ui-frame-pad`（14px = 印框 5 + 线 1 + 一档间距 8）是面板四周的透明边框，底色铺满它；滚动内容只在边框以内裁切，
  所以**内容和滚动条永远在印框线以内**，滚到底也不压线，印框也不跟着滚。`.ui-panel` / `.about-panel` 已自带，组件里的内边距只写「印框以内还要多少」。
  游戏外的对话框（关于 / 设置 / 玩法指南 / 二维码）页眉固定、只有正文滚（theme.css 末尾那组 `:is(...)`）；新对话框想要同样效果，把正文类名加进去即可。
  不要再用 `header::before` 之类分段补线。
- 右上角关闭是方形 ×（`.about-close`，文字保留给读屏和测试）。

## 字

- 全站一种衬线字 `--ui-serif`；数字 / ¥ 用 `--ui-num`（衬线 + 系统无衬线兜底，`font-variant-numeric:tabular-nums`，类 `.ui-num`）。不加载网络字体。
- 字号阶梯只用 7 级：

| 变量 | 值 | 用途 |
|---|---|---|
| `--ui-fs-xs` | 12px | 注脚、标签、计数 |
| `--ui-fs-sm` | 14px | 正文、按钮 |
| `--ui-fs-md` | 16px | 强调正文、大按钮 |
| `--ui-fs-lg` | 20px | 对话框标题、模式名 |
| `--ui-fs-xl` | 28px | 页标题 |
| `--ui-fs-2xl` | 44px | 手机上的封面书名、少数大数字 |
| `--ui-fs-3xl` | 60px | 大标题上限。封面书名是例外的字标（IDOK-468）：「网上」竖排一列 +「桂林」两枚大字，字号走 `.home-title` 的 `--h1`（电脑 88–112px、竖屏手机 72–88px、横屏 54–68px）；Logo 去白底垫在「桂」下方当底座（位置按 brand-wordmark.py 打印的「桂」墨迹框）；竖屏手机书名压在目录正上方，上半屏留给封面场景；横屏手机目录在左（同电脑），书名在右下、落在人物脚边，夕阳和象鼻山露在中间。「桂林」用马善政体（Ma Shan Zheng，OFL）轮廓做 CSS 遮罩字标（`web/src/ui/home-wordmark.svg`，`scripts/brand-wordmark.py` 生成），「桂」高「林」低错落；h1 文字仍是「网上桂林」；页面不加载书法字体 |

- 字距：正文 `--ui-track-body`（.04em）、按钮 `--ui-track`（.1em）、标题 `--ui-track-title`（.2em）、大标题 `--ui-track-display`（.32em）。行高 `--ui-lh-tight`（1.25）/ `--ui-lh`（1.65）。

## 间距

`--ui-s-1` … `--ui-s-7` = 4 / 8 / 12 / 16 / 24 / 32 / 48px。对话框外沿先让出 `--ui-frame-pad`（14px），组件内再留 8px 左右（文字离面板外沿约 22px）、标题区 `4px 2px 8px 8px`；行与行之间用细线，不用卡片框。

## 阴影

`--ui-shadow-1`（贴面一点点）、`--ui-shadow-2`（浮起的卡，如引导卡）。对话框靠印框和遮罩区分层次，默认不加阴影。

## 动效

- 只做一次性的入场：上浮 ≤ `--ui-rise`（8px）、≤320ms（`--ui-slow`）、`--ui-ease`，多项依次错开 40ms 左右（`.ui-rise` + `--ui-delay`，或 `animation:ui-rise …`）。
- 按下缩放 `scale(var(--ui-press))`（.97）。
- 除加载转圈（`.ui-spin`）外不做循环动画（呼吸、漂浮、脉冲都去掉）。
- `prefers-reduced-motion`：全局把动画缩到一次、几乎无时长；转圈保留慢速 2.4s。

## 组件

`theme.css` 提供：

- 按钮：`.ui-btn`（墨青）、`.ui-btn--seal`（朱砂主动作）、`.ui-btn--paper`（宣纸）、`.ui-btn--line`（线框次要，**新**）、`.ui-btn--ghost`（无框文字）、`.ui-btn--lg`、`.ui-btn--block`；`.ui-icon-btn`（方形图标钮）；`.ui-link`（文字链接，**新**）。
- 面板：`.ui-panel` / `.about-panel`（墨青对话框，自带印框）；`.ui-sheet`（宣纸卡面，**新**，景点卡等用）。
- 表单：`.ui-field` + `.ui-input`（`:focus-visible` 和 `aria-invalid="true"` 有样式）。
- 标签与印：`.ui-tag`；`.ui-seal`（白文：朱底白字）、`.ui-seal--line`（朱文：朱字朱框，**新**）、`.ui-seal--ink`（墨线，次要，**新**）。
- 数字：`.ui-num`（**新**）。动效：`.ui-rise`、`.ui-spin`（**新**），关键帧 `ui-rise` / `ui-spin`。

## 令牌改了什么（S1）

- 圆角整体变小：`--ui-r-sm` 8→4、`--ui-r-md` 12→6、`--ui-r-lg` 18→8；新增 `--ui-r-xs` `--ui-r-ctl` `--ui-frame` `--ui-frame-line`。**全站**引用这些变量的地方（HUD、后台、钓鱼、直升机、各玩法面板）一起变方，这是有意的。
- `--ui-glass-solid` 改为实色 `--ui-surface`；`--ui-glass-line` / `--ui-glass-line-soft` 改为 `--ui-line-strong` / `--ui-line` 的别名。旧的 `--ui-glass*` 名字都保留，新代码请直接用 `--ui-surface*` / `--ui-line*`。
- 新增：`--ui-surface` `--ui-surface-2` `--ui-surface-float` `--ui-ink-950` `--ui-text*` `--ui-line*` `--ui-fill*` `--ui-scrim`、`--ui-paper-hi`（从后台块挪到全局）`--ui-ink-3` `--ui-paper-line*` `--ui-paper-fill`、字号 / 字距 / 行高 / 间距 / 阴影 / `--ui-rise` `--ui-press`、`--ui-sans` `--ui-num`。
- `--ui-h` / `--ui-h-lg`、颜色 `--ui-seal*` `--ui-paper*` `--ui-ink*`、区域与后台 `:root` 块不变。

## 令牌改了什么（S2 · IDOK-542 按键）

只加不改，旧令牌全保留：

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--ui-plaque` `--ui-plaque-frame` `--ui-plaque-inset` `--ui-plaque-r` | `--ui-surface-float` / `--ui-line-strong` / 3px / `--ui-r-sm` | 匾：常驻一组键的墨青纸面、内衬印框色、印框离边、圆角 |
| `--ui-wash-hover` `--ui-wash-press` | `--ui-fill-2` / 朱砂 72% | 匾内键悬停铺底 / 按下印压 |
| `--ui-press-t` `--ui-ease-press` | 90ms / `cubic-bezier(.3,0,.5,1)` | 按下快压；松手仍按 `--ui-fast` 回弹 |
| `--ui-press-seal` | .94 | 朱印按下缩放（比 `--ui-press` 压得深） |
| `--ui-focus-w` `--ui-focus-in` | 2px / -4px | 焦点环粗细；遮罩键、匾内键的焦点环向内收 |
| `--ui-ico-sm` `--ui-ico` `--ui-ico-lg` | 16 / 18 / 22px | 刻线小像尺寸：时辰栏 / 匾内键 / 物品栏 |
| `--ui-key` `--ui-fs-key` | 18px / 10px | 宣纸键帽边长与字号（10px 是七级字号阶梯外唯一例外，只给单键字） |
| `--ui-hit` | 42px | 触屏最小可点区 |
| `--ui-mask-bar` `--ui-mask-seal` `--ui-mask-round` | `seal-bar.svg` / `home-seal.svg` / `seal-round.svg` | 横条残边印 / 方印 / 圆印遮罩 |

`.ui-btn` / `.ui-icon-btn` 补齐手感：按下 `--ui-press-t` + `--ui-ease-press` 快压；`--seal` 按下压到 `--ui-press-seal`、`--paper` 压到 `--ui-paper-2`、`--line` / `--ghost` 压到 `--ui-fill-2`（裸 `.ui-btn` 不改按下底色，组件自定的底色不受影响）；焦点环用 `--ui-focus-w`。

新原语（theme.css）：`.ui-plaque`（匾，宿主须自带定位）、`.ui-seal-btn`（残边朱印键，`--square` / `--round` 换方印 / 圆印，焦点环收进印内）、`.ui-slip`（宣纸签）、`.ui-key`（宣纸键帽）、`.ui-ico`（`--ico` 指向一枚 `ico-*.svg`，`--sm` / `--lg`）、`.ui-hit`（透明 `::before` 撑到 `--ui-hit` 见方，画面不变）。

## 页面结构

- **主界面** `web/src/ui/home.ts`：直接打开网站时先到这里。背景是游戏内实景截图轮播（`public/home/*.webp`，用 `node scripts/home-shots.mjs` 从构建产物重新生成）。左栏：宣纸小卡 Logo + 大标题是主角；下面是「目录式」模式行——肖形印 + 名称 + 一句不超过 14 字的说明 + 右侧动作。目录上沿是一笔桂林山水线（`web/src/ui/home-skyline.svg`：象鼻山、普贤塔、水月洞、漓江、峰林），它的底边就是第一行的上发丝线；主目录只列两枚模式：联机 = 日月双塔（`home-seal-mp.svg`）、游览 = 象鼻山水月洞（`home-seal-tour.svg`），画面用 `::before` + `currentColor` 上色，外框用 `home-seal.svg` 做石刻残边。这些 SVG 只当遮罩（注释里不能出现 `--`，否则整张失效），生成脚本不入库，改形状直接改 SVG，颜色仍走 `--ui-*` 令牌。「联机」是唯一朱砂按钮，旁边小字显示在线人数；「游览」是线框按钮；「回到上次」是游览行下面的一行文字链接（继续游戏时主动作挪到当前模式那一行）。单人模式已删除，主界面只有联机和游览两个入口。底部链接一行安静文字；抖音二维码桌面在右下角、手机收成左上小按钮。右上是账号。手机（竖屏 ≤760px、横屏高 ≤520px）默认收起：只留印章 + 模式名 + 动作，联机行保留说明；游览说明、底部链接、署名收进目录下方的「更多」，钱包、印章进度、在线人数、续游始终显示。唯一状态是 `.home-more` 的 `aria-expanded`，CSS 用 `:has()` 读它，不另加 class。改结构后跑 `node scripts/verify-home-mp.mjs`。
- **进场自动全屏与设置开关（IDOK-1129）**：`home(play)` 向 `web/src/entry.ts` 透传触发点击的 `pointerType`，进场调用 `fullscreenOnEntry(pointerType)`（`web/src/ui/orientation.ts`）。进场自动全屏严格限定为非桌面触屏设备（`!isDesktopDevice`：排除 Windows / macOS / Linux / ChromeOS 平台及 UA，排除 `any-pointer: fine` / `any-hover: hover`，但保留 `uaPlatform` 显式声明 Android/iOS/HarmonyOS 的浏览器「桌面版网站」模式）在明确手指轻触（`pointerType === 'touch'`）且 `prefs().autoFullscreen` 开启时触发；鼠标、触控笔、键盘回车及缺失 `pointerType` 一律不触发。设置面板（`web/src/ui/settings.ts`）「画面」卡把「视野与画质」置为首行，并在桌面端通过 `supportsAutoFullscreenOnEntry()` 隐藏「进入时自动全屏」开关（`[data-auto-fullscreen-row]`），仅移动端显示；游戏内右上 dock 的手动全屏键照常保留。
- **游戏内**：左上“菜单 + 账号”（属于“你”），右上 dock（地图、模式、景册、拍照、反馈，属于“游戏”）。菜单或 Esc 回主界面，3D 场景暂停。
- **带参数的链接直接进游戏**：`?verify` `?spawn` `?view` `?mode` `?cam` `?feedback` `?play`（分享、反馈视角、测试脚本都靠它）。

## S2 / S3 怎么套

1. 先换令牌，不改结构：控件上的 `--ui-r-pill` 换成 `--ui-r-ctl`；写死的 `rgba(169,80,60,…)` 换成 `--ui-seal` / `color-mix(in srgb,var(--ui-seal) N%,transparent)`，`rgba(244,239,226,…)` 换成 `--ui-text*` / `--ui-line*` / `--ui-fill*`；字号收进 6 级阶梯。
2. 浮在 3D 画面上的常驻控件用 `--ui-surface-float` 实色，不用 `backdrop-filter`（只给临时遮罩 `.about-mask` / `::backdrop` 用）。
3. 每屏数一下朱砂：只留一个主动作；选中态、开关、当前项一律宣纸。
4. 对话框 / 抽屉直接用 `.about-panel` 或 `.ui-panel` 拿印框；景点卡、景册页、地图图例用 `.ui-sheet`（宣纸）。
5. 循环动画（呼吸、脉冲、闪烁）改成一次性入场或静态状态；保留加载转圈。
6. 改样式不改钩子：`class` / `id` / `data-*` / `aria-*` 是 TS 和 `scripts/*.mjs` 在用的，删之前 `rg` 一遍。
7. 桌面 1440×900、1280×720，手机横屏 844×390、873×403，竖屏 390×844 都看一遍，触屏可点区域 ≥ 42px。
8. 字不当图形：和封面三枚肖形印同理，按钮上单独一两个字撑起来的「图标」换成刻线小像，取桂林山水里的物件，不画通用火柴人 / 笑脸。手机拇指键（`web/src/ui/thumb-glyphs.css`）：跳 = 跃鲤、蹲 = 压低的斗笠蓑衣、远近 = 近实远虚两座峰、叫车 = 共享电驴、翘头 = 抬前轮电驴（开车时 `body[data-ride=car]` 换成 (P) 手刹，摔车 `data-ride-crash="1"` 换成蓑笠翁起身，`data-locked="1"` 变淡）、±挡 = 双箭头、压弯 = 燕掠弯道、拳 = 正面拳、表情 = 折扇；「扶」只在救人时出现，保留字。图是 `thumb-*.svg`（24 网格、黑 = 亮部）遮罩 + `currentColor`，字仍留在按钮里（`font-size:0`），读屏和脚本不受影响；指南手机表用同一枚 `.thumb-ico`。小地图「北」是 `home-seal.svg` 残边小朱印。街头皮肤 `body[data-hud=street]` 按 docs/style.md 第二期，不套这一条。
9. 按钮一律特制（IDOK-468 老板定，长期有效）：新做或改动的按钮不许直接套通用胶囊 / 圆钮 / 系统图标，要落在下面这套「匾 · 印 · 签」语言里，或在此基础上再特制：
   - 匾：HUD 上常驻的一组键是一块墨青纸面（`--ui-surface-float`，无外描边），内衬一道 3px 印框（`::after` + `--ui-line-strong`），悬停只在印框内铺底，按下印压。左上 `.hud-me`（菜单三笔 `hud-menu.svg`、名章 / 蓑笠翁 `hud-guest.svg`、线装书指南 `hud-guide.svg`、圆相复位 `hud-unstuck.svg`）、工具键（笔筒 `hud-tools.svg`）、任务条、交通劝导条都是这块匾。
   - 印：唯一主动作是朱砂印。横条主键用 `seal-bar.svg` 残边遮罩（交通劝导「开始执勤 / 吹哨」）；列表里每行的动作是四字方印（接单大厅 `.mb-btn`，`home-seal.svg` 遮罩，平时淡墨框，悬停 / 聚焦 / 按下才盖成朱砂，满屏只有手下一枚红）；挂在牌子边上的是骑缝竖印（钱包「接活」）。被遮罩的键焦点环必须收进印内（`outline-offset` 取负）。
   - 签：读的信息、选中 / 开着的状态用宣纸签（`--ui-paper` 底 + `--ui-ink` 字）：任务线路名、景册赏金、页签选中、工具展开。
   - 小像按第 8 条刻，不用 emoji、系统图标或一两个字撑图形；数字用 `--ui-num`，钱用 `--ui-ochre`；循环动画不用。
10. S2 按键规范「山水印」（IDOK-542，批 1 落在常驻底边）：
   - 只换材质，不动 fixed 元素的位置和尺寸盒子：去外描边时留 `1px solid transparent`，分组竖线改 `border-left-color:transparent`，键宽高不改。和街头皮肤共用的控件，新材质一律写在 `body:not([data-hud=street])` 下。
   - 匾（`--ui-plaque*`，`::after` 内衬印框）：`.hud-me`、时辰天气栏 `.sky-ui`、物品栏 `.hotbar`、读数条 `.hud-stats`。侧边快捷键列表 `.keys-card` 不再是匾，改用深色圆角半透明底（见下文「侧边快捷键列表」）。匾内键悬停 `--ui-wash-hover`，按下 `--ui-wash-press` + `--ui-press`（`--ui-press-t` 快压）。
   - 签：选中 / 开着的状态一律宣纸签——时辰天气的当前时辰与天气、物品栏手上拿着的那格（只有这一格露名字，香烟格「丢弃」态照常露字；未选中格只露小像）、香烟包数角标（`--ui-num`）、拇指键的蹲 / 远近 / 翘头 / 压弯。
   - 印：`[F]` 交互键 `.vehicle-action`（上车 / 上船 / 进店 / 共享电驴不再各配描边或霓虹底）和抽烟下一步 `.btn-smoke` 是 `--ui-mask-bar` 残边朱印，按下 `--ui-press-seal`，焦点环 `outline-offset:-5px` 收进印内；桌面 `[F]` 键帽是 `::before` 读 `aria-keyshortcuts` 的宣纸小方块（`--ui-key` / `--ui-fs-key`），不加子节点、不改 `textContent`。
   - 主动作避让（IDOK-981 → IDOK-1226）：触屏 `.vehicle-action`（上车 / 下车 / 上岸 / 起身红字印）基准位收归右手常用位——竖屏右缘 `bottom: 286px`、横屏 `bottom: 186px`（`vehicle-controls.css` 末尾 `html[data-input-mode="touch"]` 块，左手模式镜像到左缘），不再占屏幕底中；倒地 / 翻车（`data-kd-down` / `data-td-knockdown`）时移到右手 A 黄金位并放大、纸底红字。`web/src/ui/primary-action-place.ts` 仍在键位偏好、自定义键位、旋转、按钮文案变化时量一次真实盒子，求最小平移写到按钮的 `--va-dx` / `--va-dy`（`hud.css` 用独立的 `translate` 属性叠加，不改 `transform`、不靠 z-index）。规则：与拇指键、道具栏、顶边 HUD 留 6px，留在屏内，不进屏幕中央保留区（宽 30%–70%、高 22%–60%）；横挪优先于上下挪。纯函数 `placePrimaryAction` 的单测在 `web/src/ui/mobile-layout-editor.test.mjs`，按 `walk.css` 的槽位表覆盖 3 种布局 × 左右手 × 缩放 0.8–1.2 × 320/390 宽 × 横竖屏。
   - 拇指键：底色仍是 `var(--ui-glass)`、字体仍是 Noto Serif SC（`scripts/walk-quick.mjs` 逐键量），`::after` 叠一道离边 3px 的细圆印框，外沿套 `--ui-mask-round` 咬出崩口；选中态框线随纸底换墨线。
   - 摇杆是青玉罗盘：平的半透墨青盘面（不做径向渐变）+ 青玉细圈 + 四向刻度，摇杆头是宣纸圆片内衬青玉圈。远近滑轨是实色墨青刻度尺（不开 `backdrop-filter`），当前视距是一枚朱砂小圆印。
   - 刻线小像：`web/src/ui/ico-*.svg`，24 网格、黑 = 亮部，阴刻细线用 SVG `<mask>` 挖空，单枚 ≤ 2.5KB，**文件里不能出现 `--`（注释也不行）**，否则 CSS `mask` 整张失效。时辰 `ico-sky-dawn/noon/dusk/night`（晨 = 半日出地平线、午 = 高日照峰林、昏 = 日落峰后、夜 = 新月孤星），天气 `ico-sky-clear/mist/rain`，流转 `ico-flow-play`（暂停时显示）/ `ico-flow-pause`（两根竹节，流转时显示），物品栏 `ico-hand/camera/smoke/card/rod/remote`。时辰栏按 `sky.ts` 写的 `data-sky` 选图，物品栏按 `data-slot` / `data-act` 选图；字留在键里（`font-size:0` 或 `aria-label`）。圆印遮罩 `seal-round.svg` 外沿贴满 24 网格、三处崩口。
   - 循环动画：联机「连接中」的呼吸闪（`hud-mp-breath`）去掉，改静止赭黄点。

## 五大固定 UI 分区与双端兼容规范（GTA V 风格）

> 代码入口：`web/src/ui/hud-zones.css`、`web/src/ui/interaction-menu.ts`、`web/src/ui/pause-menu.ts`、`web/src/ui/hotbar.ts`、`web/src/walk/input-guard.ts`、`web/src/ui/money-hud.ts`

为避免游戏内控件四处散落遮挡 3D 视野，所有常驻与临时 HUD 必须严格落入以下五个固定区域，**相同类型的组件只能放入对应区域**：

| 分区 | 桌面端位置 | 允许放入的组件类型 | 约束 |
|---|---|---|---|
| **区 1 · 左上** | `top-left` | 极简顶部入口（菜单/互动/账号）、`L` 键快捷互动菜单、系统横幅与操作帮助条 | 不再常驻时辰栏或四键长条；互动菜单不暂停游戏、不锁移动 |
| **区 2 · 右上** | `top-right` | 钱包余额、在线人数、当前任务简卡 | 不再常驻展开的工具按钮排（收归 `L` / `Esc` 菜单） |
| **区 3 · 左下** | `bottom-left` | 小地图雷达 + 路名牌、联机聊天与同城名册（位于雷达上方）、气血 / 体力匣（雷达右侧）、调试读数条 | 快捷键列表不放这里，在右侧中部 |
| **区 4 · 底中** | `bottom-center` | `[F]` 上下文主交互按钮、任务/NPC 字幕、热更新条、**按需浮现的物品栏**、联机进场「云上等待」字幕（`ui/mp-gate.ts` 的 `.sky`：深色半透明圆角条，HUD 其余部分此时隐藏，见 [联机 · 进场](multiplayer.md#进场云上等待)） | 物品栏平时隐藏，桌面用鼠标滚轮切换时浮现 2.5s 后自动淡出（`Alt+滚轮` 或 `C` 键调视距）；物品栏上方一条小提示（`.hotbar-card-tip`）：拿着角色卡时写查看方式，靠近钓点时写「滚轮或按 5 拿出鱼竿」（触屏「点这里拿出鱼竿」，12s 后收起，见 [钓鱼](fishing.md)） |
| **区 5 · 右下** | `bottom-right` | 载具速度表/挡位、景点简卡、角落流式加载签 | 统一收纳右侧状态，不与屏幕中央抢视野 |
| 右侧中部（仅桌面） | `right-center` | 侧边快捷键列表 `.keys-card` | 夹在区 2 与区 5 之间，可关闭；触屏不显示 |

### 三层交互入口与快捷键克制原则

1. **高频动作（保留独立快捷键）**：移动（`WASD`/`Shift`/`Space`/`X`）、通用交互（`F`）、滚轮切物品与使用（`Y`）、视角（`V` 第一 / 第三人称、`C` 视距）、战斗与救援（左键/`E`）、载具核心操控、`M` 大地图、`L` 互动菜单（骑车/开车/坐船时 `L` 仍是车灯/船灯）、`Esc` 暂停菜单、`T` 聊天（联机时；遥控无人机时 `T` 归换导航目标）。起飞 / 落地不再占键，走「起飞」按钮或 `L` 互动菜单「出行」。
2. **中频动作（收归 `L` 键快捷互动菜单）**：衣橱、寻车/起飞、拍照、时辰天气、表情、无人机机库、复位、性能读数、报错反馈等，**禁止为中低频功能新增独立全局快捷键**。
   - 互动菜单首页分三组：「我的电动车」（步行时；召唤常用的那辆、召唤其他车辆、打开车库）、「常用」（接取任务 / 起飞落地、新手任务（联机模式，见 [newbie-tour.md](newbie-tour.md)）、进入拍照模式、名胜景册）、「更多」（外形与装备、游览模式下的时辰与天气、显示与反馈）。组标题不可选；行右侧只放状态（电量、冷却、开 / 关），每一项是做什么的写在菜单底部的说明区，随选中项实时切换。暂不可用的行置灰并写原因（如「冷却 8 秒」「下车后可用」），说明区也会注明，点了只提示原因。车库数据由 `walk/shop-hooks.ts` 通过 `setGarageMenuProvider` 登记，召唤与车库里的「召唤提车」走同一个 `summonPersonalWithToast`。角色卡（Guilin Pass）已收进底部滚轮物品栏（不再单独提供背包页）。
   - **我的资产专属 3D 页面（`web/src/ui/assets-view/`）**：经 `game:open-assets` 打开（`Esc` 左侧菜单「我的角色」与 `L` 互动菜单均有入口），独立 3D 展厅复用主循环 `renderFittingStage` 渲染（无额外 rAF）。一级分类切换「服装 / 车辆」，二级菜单查看每件详细资产：服装下按整套 / 上装 / 下装 / 鞋履 / 头饰 / 背包筛选并支持即时换装与正面 / 背面 / 重置视角；车辆下 360° 旋转、滚轮/双指缩放、开关车灯、切换主力车与一键召唤。在车行购入个人电动车后会自动以首次提车庆祝动画进入该页面（运镜推进 + 展台光环脉冲 + 暖金星尘 + 车灯点亮），展示参数与成就感提示，并明确提示后续可随时通过 `L` 互动菜单（触屏为左上「互动」菜单）→「我的电动车」召唤，点「确认收下」即返回街区。
   - 键位：`↑` `↓` 选择，`Enter` 确认（`→` 进二级菜单），`←` / `Backspace` 返回，`Esc` 或 `L` 关闭。键帽直接画在按钮上：选中行右侧显示 `Enter`（二级菜单行显示 `→`），返回按钮带 `←`，关闭按钮带 `Esc`；触屏下键帽全部隐藏，说明区保留。菜单不锁移动，开着时点画面会重新锁定鼠标，之后浏览器会把 `Esc` 用来解锁、页面收不到；所以菜单打开后才拿到的鼠标锁定被解除时，菜单一并关闭，`Esc` 按一次就能关。
3. **全局/低频管理（收归 `Esc` 左侧菜单）**：游戏内按 `Esc` 或点「菜单」打开左侧菜单（切换模式、我的角色、设置，另有大地图、景册、玩法与按键、返回主界面，管理员另有管理后台），不再直接跳回封面首页。见上文「左侧菜单」。

### 桌面（键鼠）与手机（触屏）双端兼容硬性要求

1. **以真实输入动态切换（单一事实来源）**：严禁仅依赖静态 `@media (pointer: coarse)` 锁死交互模式；所有端差异统一由 `web/src/ui/input-mode.ts` 维护并同步到 `html[data-input-mode="desktop" | "touch"]`（兼写 `data-touch="1"`）。用户一旦产生键盘输入、鼠标移动/点击或滚轮操作立即切换为 `desktop`；一旦手指触摸屏幕立即切换为 `touch`（并忽略触控后 650ms 内的兼容模拟鼠标事件）。输入框、文本域、`contenteditable` 里的按键不算（iOS 软键盘打字会发真实 `keydown`）。初始模式按手机 UA / `userAgentData.mobile` / 报 Mac UA 但有多点触控的 iPad 判 `touch`，不看媒体查询。
   - **CSS 照写、构建时改写（IDOK-1271）**：样式表里的 `@media (pointer:coarse) and (not (any-pointer:fine))`、`(hover:none) and (pointer:coarse)`、`(hover:hover) and (pointer:fine)` 等指针查询，由 `web/vite.config.ts` 挂的 PostCSS 插件 `web/src/ui/input-mode-media.ts` 改写成 `:where(html[data-input-mode="touch"|"desktop"])` 选择器前缀（零特异性，层叠顺序不变），尺寸 / 方向条件留在 `@media` 里。原因：带手写笔、接过蓝牙鼠标或键盘的安卓机报 `any-pointer: fine`，按媒体查询走会出现「桌面小地图 + 手机分区」的混搭界面。`hover` 单独出现、`not` / `or` 开头、同时写 coarse 和 fine 的查询不改。单测 `web/src/ui/input-mode-media.test.mjs` 扫描全部 `web/src/**/*.css`，确认没有漏网的指针查询。
   - **JS 判定同理**：界面分支用 `touchUi()` 或监听 `glol:input-mode`；设备档位（画质、流式预算）用 `web/src/strict-mobile.ts` 的 `isStrictMobileDevice()`（纯触屏媒体值或手机 UA）。不要再写 `matchMedia('(pointer:coarse) and (not (any-pointer:fine))')`。
2. **同等功能双端可达**：任何通过快捷键、鼠标滚轮或悬停触发的功能，在 `html[data-input-mode="touch"]` 下都必须有显式可点入口（例如顶部「互动」「菜单」按钮、右上「物品」竖排药丸）。
3. **触屏人体工学布局**：手机端保持左下摇杆、右下拇指操作区、右上小地图的布局（避免拇指遮挡雷达），`[F]` 主交互按钮遵循 `primary-action-place.ts` 自动避让规则；所有触屏可点热区 ≥ `42px`（`--ui-hit`），互动菜单列表行高 ≥ `44px`。
4. **键帽与提示按端显隐**：`html[data-input-mode="touch"]` 下自动隐藏 `<kbd>` 键盘键帽和键盘底栏提示；`html[data-input-mode="desktop"]` 下自动隐藏虚拟摇杆与触屏专属按钮。
5. **防穿透与输入冲突守卫**：所有新增浮层/菜单/按钮必须在 `web/src/walk/input-guard.ts` 的 `TOUCH_UI_SELECTOR` 中登记，防止触屏点击穿透到 3D 视角旋转；模态暂停层必须在 `BASE_MODAL_OVERLAY_SELECTOR` 中登记，防止打开期间误触移动或世界热键。

### 侧边快捷键列表

`web/src/ui/guide.ts`（`mountGuide` 挂载）在电脑端右侧中部常驻一列「快捷键」：`.keys-card`，宽 200px，`--ui-surface-float` 底、`--ui-r-md` 圆角、白字，键帽是白描边小键。

- 内容随场景切换（步行 / 游泳 / 执勤 / 飞行 / 私家电驴 / 共享电驴 / 单车 / 汽车 / 船 / 公交 / 搭车 / 直升机），取 `rows(ctx)` 前 14 行；改键后跟着变。场景由 `current()` 读 `body` 上的 `data-helicopter`、`data-bus`、`data-carpool`、`data-mode`、`data-aboard` + `data-ride` / `data-ride-type`（`shared` 为共享电驴：固定一挡、不能翘头和改装）判断；车上的键与 `ui/walk.ts`、`walk/interaction.ts` 的实际处理一致，改车上按键时同步改 `rows()`。坐出租车（`data-taxi-ride`）、遥控无人机时列表仍隐藏。底部「全部按键与玩法」打开玩法指南的按键页。
- 默认开。右上 × 关闭（`setKeysCard(false)`，提示「可在 Esc 菜单 →『玩法与按键』里重新打开」），玩法指南底部「侧边快捷键：开 / 关」开关重新打开；状态记在 `localStorage` 的 `glol.keys.card`（`on` / `off`）。
- 只在 `html[data-input-mode="desktop"]` 显示；触屏界面、宽 ≤ 560px 或高 ≤ 480px、主界面 / 拍照 / 街头皮肤 / 商店里不显示。第一次上某种车时列表闪一下并提示「右侧是它的快捷键」，列表没显示时不提示。
- 玩法指南（`openGuide`）入口：列表底部、左上「?」、Esc 菜单「玩法与按键」、主界面「玩法说明」。指南里的玩法说明按端各写一份（`pc` / `phone`），按键表用 `keymap.ts` 的当前键位。

### 按钮键帽

常驻 HUD 按钮有快捷键时，在文字后放一枚统一键帽 `<kbd class="hud-key" aria-hidden="true">键</kbd>`（`web/src/ui/hud-zones.css`：白字半透明小方块，`html[data-input-mode="touch"]` 下隐藏，`[hidden]` 时隐藏）。键名用 `keymap.ts` 的 `bindingLabel`，改键后跟着变。现有：菜单 `Esc`、互动 `L`、复位（`unstuck`，默认 `R`）、反馈 `P`（仅管理员）、聊天气泡 `T`（仅联机在线时）。没有快捷键的按钮不放；起飞 / 落地不占键。印章按钮（上车 / 下车等宣纸底）沿用 `theme.css` 的 `.ui-key`。

### 桌面左下与调试读数

- 聊天气泡、聊天面板、同城名册在左下 dock 上方：`bottom: 246px`（dock = 小地图 150px + 路名牌 + 全屏键 = 224px，底边 14px，再留 8px），不压小地图。
- 读数条 `.hud-stats`（帧率 / 网速 / 同城）在全屏键右侧 `left: 168px`；帧率只在这里显示。
- 调试读数（`main.ts` 的 `<output>`，仅 `body[data-debug]`）只写渲染调用 / 分块 / 字节，不再重复帧率；桌面放在左上「视野」调试键下方（`top: 146px`），不压全屏键、读数条和底中物品栏。

### 触屏防遮挡

`web/src/ui/hud-zones.css` 末尾的触屏规则（只在 `html[data-input-mode="touch"]` 下生效），在 390×844、568×320、667×375、740×360 上步行、骑电驴、游览飞行、聊天展开各状态实测零重叠：

- 触屏顶栏按钮按 42px 可点区加高，左上时辰条、同城读数、聊天气泡整体下移 6px；聊天面板展开时收起同城读数。
- 竖屏（宽 ≤ 430px）和窄横屏（高 ≤ 500px 且宽 ≤ 780px）收起顶栏「?」（Esc 菜单「玩法与按键」照样能开），宽 ≤ 700px 的横屏昵称只留头像，免得撞上顶部「¥ 接活」和竖屏右上小地图。
- 宽 ≤ 600px 的横屏把气血匣收窄（血条槽 44px、中线偏移 ±70px），让开右下寻车键；高 ≤ 360px 时聊天面板展开会盖到底部，气血匣先隐藏。
- 余额放到小地图 dock 下方（见「右上余额」）。
- 验收：手机尺寸进城后在控制台逐对比较可见 HUD 控件的 `getBoundingClientRect()`，除调试横幅外不应有相交。

### 触屏右手精简与物品栏竖排（IDOK-1226）

本批只动 `html[data-input-mode="touch"]`（桌面五区不变），核心是「左手摇杆全自动、右手只留必要键、底边让给气血」：

- **汽车右手精简**（`vehicle-controls.css`）：左摇杆已全自动前进 / 刹车（`walk.ts` 的 `rawForward` 叠加摇杆 + `car-gearbox.ts` 的 `pedals()` 自动刹车 / 倒挡），故收起油门 / 刹车两枚拇指键（`.vc-thumb--gas/--brake` 不再 `display:grid`），右手只留**手刹**（`.btn-wheelie` 挪到 A 黄金位，`syncCar` 写「手刹」中文小字 `.vc-wheelie-t`）与**视野**键。汽车功能匾 `.ride-hud` 上移到原气血位（竖屏摇杆正上方 `--stick-top + 12px`、横屏 `bottom: 76px`）。
- **物品栏右上竖排**（`hud-zones.css` + `hotbar.ts`）：入口是一枚竖排药丸「物品」（`writing-mode: vertical-rl`，只露两字，`aria-label` 带当前手持物），站在右上 dock / 余额 / 工具册页正下方——`hotbar.ts` 的 `placePill()` 量真实盒子写 `--hb-top`（`money-hud.ts` 同款 `ResizeObserver` + `MutationObserver` + resize + 懒加载重试）。点击展开的物品列在药丸正下方**竖排**（`flex-direction: column`），格子 ≥ 42px 热区；横屏整列左移到表情键左缘之外，矮屏限高 `overflow-y:auto` 防出屏；展开瞬间叫车键（H 槽）先藏。桌面仍由 `!important` 强制底中横排。
- **气血 / 体力贴底**（`combat.css`）：物品栏让出底边后，竖屏 `.cb-vitals` 贴屏幕最底边（`bottom: env(safe-area-inset-bottom)`，匣高 `20px * --k` 严格落在摇杆 / 拇指键底边之下），横屏仍居中贴底 `bottom: 8px`。
- **红字印右手位**：上车 / 下车 / 上岸 / 起身统一右手常用位（见上「主动作避让」）；倒地 / 翻车起身印放大、纸底红字。
- **停放电动车碰撞**（`walk/vehicles.ts` 的 `store()`）：未骑乘的电动车 / 自行车也注册碰撞 `Solid`（滑行中的除外），玩家不再穿过去；倒地车高度降到 `.5m` 可跳越。停放入格 / 倒地车转标记时先注销旧碰撞把手，防幽灵体积泄漏。
- 验收：`npm run verify:hud-layout`（含 `--ride car` / `--ride bike`）逐对量盒子零重叠；实拍 ≤ 3 张、宽 ≤ 1024px。视口含 `stylus-phone-873x403`（安卓手机 UA + `hasTouch:false`，媒体值等同带笔手机）；触屏视口一律用轻触或合成 `touchstart`，量之前确认 `data-input-mode="touch"`，否则 `--strict` 失败；`--only stylus,desktop` 只跑名字含这些片段的视口。

### 右上余额

`web/src/ui/money-hud.ts`（`mountMoneyHud`，由 `web/src/game/solo-layer.ts` 挂载，游览模式没有）在区 2 常驻显示钱包余额：不垫底牌，一行 26px 粗体白字 `¥1,234` 直接压在画面上，`¥` 和数字同一个字体（`--ui-num`）、同一个颜色，1.5px 黑描边 + 软投影保证亮天空下可读。

- 余额读 `getState().money`，每笔 `money:change` 用事件里的 `balance` 刷新。
- 每笔增减在余额正下方右对齐飘一枚 `+¥n`（绿，`--ui-money-gain`）/ `−¥n`（红，`--ui-money-loss`）签，和余额同字体、同描边，20px，停留 3.2s 后淡出自毁（`DELTA_MS`，CSS 动画，不起帧循环）；最多同时 3 枚，新的在上。同一 `reason`、同方向、相隔 < 600ms 的连续记账合并成一枚签，钓鱼连拉、牌局结算不刷屏。
- 整块 `pointer-events:none`，不进 `TOUCH_UI_SELECTOR`。触屏布局右上是小地图 dock（68–150px，键位编辑器可挪）：`ResizeObserver` 和 `data-input-mode` 变化时量一次 dock（dock 懒加载，没挂上时每 0.5 s 再量，最多 20 s），与余额相叠就写 `--mh-top` 把余额放到 dock 正下方 6px、仍贴右 18px（放 dock 左边会压住顶部「¥ 接活」和左上按钮条）；桌面 dock 在左下，回到右上角。
- 和接活牌同一批场景收起（主界面、拍照、商店、街头皮肤、十字街 / 机场 / 米粉室内、奶茶、拼车乘客、公交），清单在 `money-hud.css` 末尾；新增全屏副玩法要藏它时把 body 标记加进去。
- 验收：`?play=solo&verify` 进城后在控制台 `achievementsDebug.emit({type:'money:change',delta:-12,balance:138,reason:'x',txId:'t'})`（只发事件、不动钱包），右上出现 `−¥12` 并在约 3s 后消失。

### 大地图兴趣点

大地图（`web/src/play/map.ts`）上的商铺签（`web/src/game/shops.ts` 注册的服装店、电驴行、烟铺（十字街总店 + 全城各 7 家分店，见 [商铺与全城分店](shops.md)），加上田源米粉「粉」和王城商厦奶茶店「茶」）和全部钓点青圆**不受迷雾和区域解锁影响，一直显示**，可以点开、搜索、导航；迷雾先画、兴趣点后画，所以压在雾上。缩到城区总览（比例 < 0.09）也照画，只是图标缩小（商铺 15 px、钓点 12 px）、不写名；钓点名字在比例 ≥ 0.24 时才写。搜索框下的商铺 / 码头直达签：桌面换行排，`html[data-input-mode="touch"]` 下排成一行横向滑动，不在竖屏里叠成多行压住地图。右侧兴趣点列表里同一品牌的分店、全部钓点、我的电动车各合成一行，左右切换（箭头 / `←→` / 横滑），触屏箭头 42 px，见 [全城玩法地图图标](gameplay-map-pins.md)。

## 登录注册流程

登录是可选的，只用于提交反馈和接收回复提醒；每个账号页面底部都有“不登录也能玩 · 继续游玩”。

1. 登录 / 注册 两个标签页切换。
2. 注册：填写（邮箱、密码、昵称）→ 邮箱六位验证码 → 完成（自动登录）。进度条显示三步。
3. 忘记密码：输入邮箱 → 收验证码 → 设新密码 → 回到登录。
4. 重新发送验证码有 60 秒冷却。
5. 我的账号：头像字、昵称、邮箱、反馈邮件提醒开关、退出登录。

## Logo 与「关于」页（IDOK-148）

- Logo 是成员设计的像素画，原图 `docs/brand/logo-source.jpg`。`python3 scripts/brand-logo.py` 生成全部派生图：`public/brand/logo.webp`（关于页、进城加载卡）、`emblem.webp`（关于页 Logo 设计者卡）、`emblem-clear.webp`（外圈白底抠成透明，主界面书名落款）、`favicon-32.png` / `brand/favicon-64.png`、`apple-touch-icon.png`、`brand/icon-*.png`（manifest）。
- `logo.webp` / `emblem.webp` 底是白的：放在浅色/宣纸底上时给 `<img>` 加 `mix-blend-mode:multiply`，白底就透出底色；深色面上用 `emblem-clear.webp`，不要贴白底卡片。
- 「关于」页的贡献者名单在 `web/src/ui/contributors.ts`，按人列，每项贡献只写几个字（写代码 / 设计 / 实拍 / 反馈），不贴仓库 contributors。头像是该账号在游戏里的角色外形（`avatar` 字段，取自线上存档 `glol.avatar.v1`；没建角色的用默认外形），改完跑 `CHROMIUM=/usr/bin/chromium node scripts/contributor-portraits.mjs` 重新渲染 `public/contributors/*.webp`。玩家反馈处理完后，把反馈者的游戏昵称和反馈内容加进去（页面上写了「被采纳的反馈会署上你的昵称」）。只写昵称与公开主页。
