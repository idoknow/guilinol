/**
 * 摆摊底座 · 摊种插件接口（docs/stall.md）。
 *
 * 底座（B 路，`web/src/stall/`）负责：三轮车停稳后展开 / 收起摊位、选点合法性、客流与顾客（排队、点单、等、付款、评价）、
 * 钱箱与收摊结算入主钱包、联机广播。摊种只实现本文件的接口，放在 `web/src/stall/kinds/<id>/`：
 *
 *   kinds/<id>/meta.ts   默认导出 `StallKindMeta`（同步加载，摊种选择界面用，要很小）
 *   kinds/<id>/index.ts  默认导出 `StallKind`（选中后才动态加载：道具、制作交互）
 *
 * 底座用 `import.meta.glob` 自动发现这两个文件，摊种不用改任何公共登记文件。
 * 本文件只放类型和常量，不引运行时代码，摊种的 node 单测可以直接 import。
 * 改接口找 B 路商量，不要直接改。
 */
import type * as THREE from 'three'

/** 摊种 id：小写字母、数字、下划线，与目录名一致。 */
export type StallKindId = string

// ───────────────────────── 元数据（选择界面） ─────────────────────────

export interface StallKindMeta {
  id: StallKindId
  /** 显示名，如「酸野摊」。 */
  name: string
  /** 一句话卖点，≤ 14 字，显示在选择卡上。 */
  blurb: string
  /** 24×24 矢量图标（完整 `<svg>` 字符串，`currentColor` 描边/填充），禁止 emoji 和单字印章。 */
  icon: string
  /** 主题色（CSS 颜色），选择卡和招牌点缀用。 */
  accent: string
  /** 选择界面排序，小的在前。 */
  order: number
  /**
   * 进货：开摊时一次性扣的本钱（元，记 service，refId `stall_stock:<id>`）和可卖份数。
   * 卖完要收摊再进货。不填 = 不扣本钱、不限份数。
   */
  stock?: {cost: number; portions: number}
  /** 收摊结算用的 refId（不带来源前缀），固定为 `stall_<id>`；`lib/economy.ts` REWARD_RULES 登记 `mission_errand:stall_<id>`。 */
  settleRef: string
}

// ───────────────────────── 菜单与订单 ─────────────────────────

export interface StallMenuItem {
  /** 菜单项 id，小写字母数字下划线。 */
  id: string
  name: string
  /** 标价（元，整数）。按斤卖的写每斤价，订单里再按斤两算。 */
  price: number
  /** 价目牌上的单位，如「份」「斤」「串」「碗」。 */
  unit: string
  /** 价目牌上的小字，可空。 */
  note?: string
}

/** 订单：由摊种的 `order()` 生成，底座只读 `price`、`label`、`makeSeconds`，`spec` 原样交回摊种。 */
export interface StallOrder<Spec = unknown> {
  /** 底座分配，本次开摊内唯一。 */
  id: string
  /** 顾客 id（底座的人形）。 */
  customerId: string
  /** 应付金额（元，整数）。 */
  price: number
  /** 顾客气泡里说的话，≤ 16 字，如「青芒加辣，半斤」。 */
  label: string
  /** 正常手速做完要几秒，底座据此算顾客耐心。 */
  makeSeconds: number
  /** 摊种自己的订单内容（口味、斤两、份数……）。 */
  spec: Spec
  /** 底座填：顾客愿意等多久（秒，从轮到他开始算）。 */
  patience: number
  /** 底座填：点单时刻（performance.now() 毫秒）。 */
  placedAt: number
}

/** 生成订单时给摊种的上下文。 */
export interface StallOrderCtx {
  /** 可复现随机（`simRandom.stream('stall:<id>')`），订单内容只能用它摇。 */
  rng: () => number
  /** 游戏时刻 0–24。 */
  hour: number
  /** 是否下雨。 */
  rain: boolean
  /** 当前口碑 0–1（越高越容易点贵的）。 */
  rep: number
}

export type StallOrderDraft<Spec = unknown> = Pick<StallOrder<Spec>, 'price' | 'label' | 'makeSeconds' | 'spec'>

// ───────────────────────── 客流偏好 ─────────────────────────

/**
 * 客流 = 人流热度 × 时段潮汐 × 口碑 × 本表倍率（底座算，见 docs/stall.md「客流」）。
 * 不填的项按 1 处理；`hourly` 不填用底座默认夜市曲线（傍晚、晚上高）。
 */
export interface StallDemand {
  /** 基础倍率，1 = 平均水平。 */
  base?: number
  /** 24 个整点的倍率（索引 = 小时，中间线性插值），会再乘城市人流潮汐。 */
  hourly?: readonly number[]
  /** 雨天倍率（城市行人本身已 ×0.58，这里再乘；热汤类可以 >1）。 */
  rain?: number
  /** 热点区偏好：`GUILIN_FLOW_ZONES` 的 zone id → 倍率（如学生多的地方酸野更好卖）。 */
  zones?: Readonly<Record<string, number>>
  /** 顾客等单耐心系数，1 = 默认（做单时长 × 4.4 + 24 s；耐心见底后还会再催 10 s 才走）。 */
  patience?: number
}

// ───────────────────────── 摊位挂点（3D） ─────────────────────────

/**
 * 三轮车后斗改成的摊位上的挂点，全部是 three.js `Object3D`，摊种把自己的道具 `add` 上去。
 * 每个挂点的局部坐标统一：x 沿摊位长边（向右为正），y 向上，**z 指向顾客**；单位米。
 * 底座保证挂点在展开动画里跟着车走、收摊时一起回收；摊种不要改挂点本身的变换。
 */
export interface StallRig {
  /** 柜台台面中心，台面尺寸见 `STALL_DIMS.counter`。放案板、玻璃柜、锅、烤炉。 */
  readonly counter: THREE.Object3D
  /** 雨棚下沿中心（离地 `STALL_DIMS.canopyY`）。挂灯笼、挂袋、菜单串。 */
  readonly canopy: THREE.Object3D
  /** 招牌板正面中心（面朝顾客），尺寸 `STALL_DIMS.sign`。底座按 `paintSign` 画字。 */
  readonly sign: THREE.Object3D
  /** 顾客一侧的地面中心（离车 `STALL_DIMS.groundGap`）。放折叠桌凳、垃圾桶、地上的箱子。 */
  readonly ground: THREE.Object3D
  /** 摊主站位（柜台背面地面）。底座把玩家放在这里，摊种一般不用。 */
  readonly vendor: THREE.Object3D
  /** 后斗底板中心（柜台下方）。放备货箱、水桶、煤气罐。 */
  readonly bed: THREE.Object3D
}

/** 挂点尺寸（米）。底座的车模按这个做，摊种按这个摆道具。 */
export const STALL_DIMS = {
  /** 台面：长 × 深，离地高。 */
  counter: {w: 1.5, d: 0.78, y: 0.96},
  /** 雨棚下沿离地高、雨棚展开后的长 × 深。 */
  canopyY: 2.15,
  canopy: {w: 2.3, d: 2.0},
  /** 招牌板：宽 × 高，板心离地高。 */
  sign: {w: 1.5, h: 0.42, y: 2.53},
  /** 顾客地面挂点离车身多远。 */
  groundGap: 1.1,
  /** 后斗底板：长 × 深，离地高。 */
  bed: {w: 1.5, d: 1.05, y: 0.62},
} as const

/** 展开动画各段的进度区间（0–1，底座约 2.4 s 走完；收摊倒放）。摊种的 `setUnfold` 可以按同一节奏动自己的道具。 */
export const STALL_UNFOLD = {
  /** 雨棚撑开。 */
  canopy: [0, 0.38],
  /** 招牌立起。 */
  sign: [0.3, 0.58],
  /** 桌凳落地、台面道具摆出。 */
  props: [0.5, 0.84],
  /** 灯串亮。 */
  lights: [0.8, 1],
} as const

/** 摊种挂上去的道具。 */
export interface StallProps {
  /** 展开进度 0–1（收摊时从 1 退回 0）。道具在 t < 区间起点时应收好或隐藏。 */
  setUnfold?(t: number): void
  /** 每帧展示（招揽动画、热气、炭火闪）。`night` 0–1 是夜色深浅，灯光类道具按它调亮度。 */
  update?(dt: number, night: number): void
  /** 释放自己建的几何、材质、贴图。挂点由底座回收。 */
  dispose(): void
}

export interface StallBuildOpts {
  /** 联机里别人的摊：只要好看，不会有工作台。 */
  remote: boolean
  /** 手机或低画质：道具面数、灯光、粒子要减。 */
  lite: boolean
}

// ───────────────────────── 制作交互 ─────────────────────────

/** 交付结果：摊种算出做得怎么样，底座据此算付款、小费、评价和口碑。 */
export interface StallServe {
  /** 做得多好 0–1：口味对不对、斤两准不准、火候好不好。 */
  quality: number
  /** 顾客收到时的一句点评（可空，底座按 quality 自己挑）。 */
  remark?: string
  /** 实收金额覆盖（元，整数；如称多了按实称收）。不填按 `order.price`。 */
  charge?: number
}

export interface StallServeOutcome {
  /** 实收（元）。 */
  paid: number
  /** 小费（元）。 */
  tip: number
  /** 评价 1–5 星。 */
  stars: number
}

/** 指针事件：底座在制作视图里铺一层全屏捕获层，把指针转成这个交给工作台；摊种不要自己挂全局监听。 */
export interface StallPointer {
  type: 'down' | 'move' | 'up' | 'cancel'
  /** 指针 id（多指触屏区分手指）。 */
  id: number
  /** 视口像素坐标。 */
  x: number
  y: number
  /** 归一化设备坐标 −1…1，可直接 `raycaster.setFromCamera`。 */
  ndc: {x: number; y: number}
  /** 已按 ndc 和当前相机设好的射线。 */
  ray: THREE.Raycaster
}

export type StallSfx = 'coin' | 'pop' | 'chop' | 'sizzle' | 'shake' | 'pour' | 'bag' | 'ding' | 'cheer' | 'sigh' | 'tap'

/** 底座给工作台的服务。 */
export interface StallHost<Spec = unknown> {
  readonly kindId: StallKindId
  readonly rig: StallRig
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  /**
   * 底中分区的 DOM 容器（已在触屏防穿透名单里，固定视口、不滚动）。工作台的按钮、提示、进度都放这里，
   * 按 `theme.css` 令牌：深色圆角半透明 + 白字；可点区 ≥ 42 px；`html[data-input-mode="touch"]` 下隐藏键帽。
   */
  readonly panel: HTMLElement
  /**
   * 左侧一列（左上状态条下面，新手引导卡之后）：放订单列表这类竖排的东西，把台面中下部让给手上的活。
   * 不用就留空，空的时候不占位。旧摊种没有这个字段也照常工作。
   */
  readonly side?: HTMLElement
  /** 可复现随机（`simRandom.stream('stall:<id>')`）。纯视觉抖动可以用 `Math.random()` 并标 `// rng:visual`。 */
  readonly rng: () => number
  /** 排队中的订单，队首在前。 */
  orders(): readonly StallOrder<Spec>[]
  /** 交付一单。订单已不在（顾客走了）或没记上账（存档写不进）返回 null；没记上账时单子还在，可以再递。 */
  serve(orderId: string, result: StallServe): StallServeOutcome | null
  /** 进入 / 退出制作视图（镜头推到台面、锁住走动、指针交给工作台）。 */
  focus(on: boolean): void
  readonly focused: boolean
  /** 屏幕提示。 */
  toast(text: string, ms?: number): void
  /** 底座通用音效（摊种也可以自带音频，记得 dispose 时停）。 */
  sfx(name: StallSfx): void
  /** 当前时刻、夜色、天气。 */
  env(): {hour: number; night: number; rain: boolean}
  /** 当前是否触屏操作（以 `ui/input-mode.ts` 为准，会动态切换）。 */
  touch(): boolean
  // 以下是新手引导与镜头（底座都实现了；可选只为兼容摊种自带的离线测试 host）
  /** 做单视图里给可点的物件挂标注（名字 + 键帽，底座投到屏幕上）。整表替换，空表清掉。 */
  marks?(list: readonly StallMark[]): void
  /** 高亮一个标注：下一步该点它（脉冲圈 +「点这里」）。null 取消。 */
  hot?(id: string | null): void
  /** 新手引导卡（左列顶上）；null 收起。同样的内容重复传不会重画。玩家点卡上的 × 收起后，本次开摊不再显示。 */
  guide?(g: StallGuide | null): void
  /** 这次开摊还没做完一单：工作台据此开教学单（每次开摊都带一遍引导，做完第一单就收）。 */
  readonly rookie?: boolean
  /** 教学单做完：本次开摊不再引导，并记下「做过」（之后开摊不再停耐心）。 */
  graduate?(): void
  /** 开着时订单耐心不掉（教学单用，别一直开）。只对从没做完过一单的新手生效。 */
  calm?(on: boolean): void
  /** 已停用（12-12：不要视角自动锁定）：镜头只听玩家的，调用没有效果，留着兼容。 */
  aim?(at: readonly [number, number, number] | null): void
  /**
   * 台面上所有能点的东西（整表替换）。底座给每件画脚下光圈（一直淡淡亮着，`marks` 里的这一步要点的会跳），
   * 鼠标 / 准星对上时亮起并显示名字。工作台自己的 `onPointer` 判定照旧，id 用同一套。
   */
  clicks?(list: readonly StallClick[]): void
  /**
   * 屏幕按键。`mid`（底中，物品栏右边）和 `right`（右侧竖排）是桌面快捷键图，触屏不显示（手机去掉快捷键）；
   * `thumb` 是右下角右手拇指位的主操作键（空格同款）。触屏上准星对着能点的东西时，按它 = 点那件东西
   * （跟桌面锁鼠标时左键一样走 `onPointer`，按钮上显示那件东西的 `act`），否则按 `code` 交给 `onKey`。
   * 按下 / 松开按 `code` 转给 `onKey`，跟按键盘一样。整组替换，内容没变不会重画。
   */
  pads?(p: StallPads): void
  /**
   * 物品栏（底中，两端都显示）：手上拿什么工具。`held` 是拿着的那件的 id。点一件 / 滚轮切换时底座调 `onTool`，
   * 工作台自己决定换不换、再把新的 `held` 传回来。`instant` 的（垃圾桶）点了直接生效，不拿在手上。
   */
  tools?(list: readonly StallTool[], held: string | null): void
  /** 准星（桌面放出光标时是光标）现在对着的 `StallClick` id；没对着为 null。垃圾桶这类「对着什么就处理什么」的工具用。 */
  target?(): string | null
}

/** 物品栏里的一件（见 `StallHost.tools`）。 */
export interface StallTool {
  id: string
  text: string
  /** 24×24 内联 SVG（`currentColor`）。 */
  icon: string
  /** 桌面键帽（触屏不显示）。键由工作台的 `onKey` 自己处理。 */
  key?: string
  /** 点了直接生效（垃圾桶：倒掉准星对着的 / 当前的盒子），不拿在手上，滚轮也跳过它。 */
  instant?: boolean
  /** 这一步该换它：发光。 */
  hot?: boolean
  /** 现在用不上：变暗。 */
  dim?: boolean
}

/** 做单视图里一个物件的标注。 */
export interface StallMark {
  id: string
  /** 挂在哪个 3D 物件上（取它的世界位置）。 */
  at: THREE.Object3D
  /** 往上抬多少米（标在物件顶上）。 */
  lift?: number
  text: string
  /** 桌面键帽（触屏不显示）。 */
  key?: string
}

/** 台面上一件能点的东西（见 `StallHost.clicks`）。 */
export interface StallClick {
  id: string
  /** 光圈跟着它走（取它的世界位置）。 */
  at: THREE.Object3D
  /** 准星检测用的件（不给用 `at`；隐形碰撞盒也行）。 */
  hit?: THREE.Object3D
  /** 光圈半径（米）。 */
  r: number
  /** 光圈比 `at` 的原点低多少米（贴台面）。 */
  drop?: number
  text: string
  /** 桌面键帽。 */
  key?: string
  /**
   * 拿着现在的工具点它会怎样（如「夹一只」「切」「选这盒」）：准星对上时写在名字前面，触屏右下主操作键也显示它。
   * 空串 = 现在点它没用（准星变灰）。不填只显示名字。
   */
  act?: string
}

/** 一个屏幕按键（见 `StallHost.pads`）。 */
export interface StallPad {
  /** 按下 / 松开时当作这个键交给 `onKey`（如 `Digit1`、`KeyQ`、`Space`）。 */
  code: string
  text: string
  /** 桌面键帽上的字。 */
  key?: string
  /** 图标（摊种自己画的 24×24 内联 SVG）；没有就用 `color` 画个色点。 */
  icon?: string
  color?: string
  /** 这一步用得上：亮起来。 */
  hot?: boolean
  /** 现在点了没用：变暗（还能点，点了工作台自己提示）。 */
  dim?: boolean
}

export interface StallPads {
  mid?: readonly StallPad[]
  right?: readonly StallPad[]
  thumb?: StallPad | null
}

/** 新手引导：第几步、做什么、点哪里。 */
export interface StallGuide {
  step: number
  of: number
  title: string
  text: string
  /** 要高亮的标注 id（同 `hot`）。 */
  target?: string
  /** 桌面按键说明（触屏不显示）。 */
  key?: string
}

/** 工作台：开摊期间一直活着（可以同时做多单，比如烤炉上并排几串）。帧由底座的 PlayModule 给，不自己起循环。 */
export interface StallWorkbench {
  /** 固定步 1/60 s：计时、火候、物理。 */
  fixedUpdate?(dt: number): void
  /** 每帧展示：动画、DOM 刷新。 */
  update?(dt: number, alpha: number): void
  /** 新来一单（已进 `host.orders()` 队尾）。 */
  onOrder?(order: StallOrder): void
  /** 顾客等不及走了，这单作废。 */
  onCancel?(orderId: string): void
  /** 制作视图开 / 关（底座在 `host.focus` 之后回调）。 */
  onFocus?(on: boolean): void
  /** 制作视图里的指针。`down` 返回 false 表示没点到东西：底座接管这次拖动，让摊主左右环顾（不返回 = 工作台全权处理）。 */
  onPointer?(e: StallPointer): boolean | undefined
  /** 制作视图里的按键（`KeyboardEvent.code`）。Esc、F 被底座占用，不会传进来。返回 true 表示已处理。 */
  onKey?(code: string, down: boolean): boolean
  /** 物品栏点了一件（或滚轮切到它）：换工具，`instant` 的直接用。 */
  onTool?(id: string): void
  /** 此刻的味浓度 0–1（配合摊种的 `aura`）：底座按它缩放招客倍率，路人闻到的距离和反应也跟着变。不填按 1。 */
  aura?(): number
  /** 收摊：停音效、移 DOM、释放自己建的 3D。 */
  dispose(): void
}

/** 制作视图机位：`counter` 挂点的局部坐标（z 指向顾客，所以摊主一侧是 −z）。不填用底座默认（摊主身后斜看台面）。 */
export interface StallBenchView {
  eye: readonly [number, number, number]
  at: readonly [number, number, number]
  /** 竖直视场角（度）。 */
  fov: number
  /** 拖动环顾的最大角度（弧度）：左右 yaw、上下 pitch。不填 0.9 / 0.35。 */
  look?: {yaw: number; pitch: number}
}

/**
 * 开摊 CG 的一个镜头（见 `StallKind.tour`）。坐标是 `counter` 挂点局部（同 `StallBenchView`），`eye` `at` 各给起止两个点，
 * 镜头在 `len` 秒里缓动过去。`focus` 是这时要亮光圈的 `StallClick` id。
 */
export interface StallTourShot {
  len: number
  eye: readonly [readonly [number, number, number], readonly [number, number, number]]
  at: readonly [readonly [number, number, number], readonly [number, number, number]]
  fov?: number
  title: string
  text: string
  focus?: string
}

/** 气味 / 烟火招人或劝退：半径内路过的行人被拐来的概率加 `lure`；`repel` 是其中掉头走开的比例（螺蛳粉的味道）。 */
export interface StallAura {
  /** 米。 */
  radius: number
  /** 0–1。 */
  lure: number
  /** 0–1。 */
  repel: number
}

// ───────────────────────── 摊种本体 ─────────────────────────

export interface StallKind<Spec = unknown> {
  readonly meta: StallKindMeta
  /** 价目牌（底座画在招牌旁的小牌上，也用于选择界面）。 */
  readonly menu: readonly StallMenuItem[]
  readonly demand?: StallDemand
  /** 制作视图机位。 */
  readonly benchView?: StallBenchView
  /**
   * 开摊 CG：每次开摊第一次进做单视图先播（上下黑边 + 字幕，随时跳过），讲这个摊怎么做；播完接教学单的引导卡。
   * 底座播，镜头用台面局部坐标。不填不播。
   */
  readonly tour?: readonly StallTourShot[]
  /** 气味招客 / 劝退。 */
  readonly aura?: StallAura
  /** 招牌：底座在 `STALL_DIMS.sign` 大小的画布上调用（像素宽高按 512 × 144 给）。不填用底座默认字样。 */
  paintSign?(ctx: CanvasRenderingContext2D, w: number, h: number): void
  /** 往挂点上加道具。联机里别人的摊也会调，`opts.remote` 时只建展示用的部分。 */
  buildProps(rig: StallRig, opts: StallBuildOpts): StallProps
  /** 生成一张订单（顾客走到摊前时调用）。 */
  order(ctx: StallOrderCtx): StallOrderDraft<Spec>
  /** 顾客买完拿在手里走的东西（可空）：底座挂在人形右手。 */
  takeaway?(spec: Spec): THREE.Object3D | null
  /** 开摊：建工作台。 */
  open(host: StallHost<Spec>): StallWorkbench
}

/** 收摊结算 refId 的规则键：`mission_errand:stall_<id>`。 */
export function stallSettleRef(id: StallKindId): string {
  return `stall_${id}`
}
