/**
 * 笑满天旅游专线 UI（山水印）：主城「去站台」小签 + 站台时刻表卡、票根换场幕、园区 HUD 与触屏操控。
 *
 * - 样式表按 xiaoxianggang 的做法用 <link> 懒挂（Node --experimental-strip-types 下导入本模块不会撞 CSS 导入）。
 * - 只读 theme.css 令牌；画布上方不开 backdrop-filter。
 * - 园区期间：窗口捕获阶段吞掉宿主热键（地图 / 拍照 / 飞行等），只保留 F1–F12 与带 Ctrl/⌘/Alt 的浏览器快捷键。
 * - DOM 只在文字变化时写，HUD 每帧调用也不触发布局。
 */
import { mldIcon } from './brand/icons.ts'
import { MLD_LINE } from './contract.ts'
import type { MapPose, ParkMapPainter } from './park/minimap.ts'
import type { TicketCaptureResult } from './park/play/ticket-postcard.ts'
import { createTicketViewer } from './photo/viewer.ts'
import { departHour } from './schedule.ts'
import { mountTouchKit, stickGait } from './touch/index.ts'
import { bindMerrylandGuide, merrylandGuideKey, openMerrylandGuide } from './guide/index.ts'
import { mldKeys } from './keys.ts'
import { mountSoundPop } from './sound-pop.ts'

export interface MldUiHandlers {
  goToStop(): void
  board(): void
  confirmReturn(): void
  interact(): void
  key(code: string, down: boolean): boolean
  look(dx: number, dy: number, touch: boolean): void
  stick(x: number, y: number): void
  run(on: boolean): void
  release(): void
  /** 珐琅条主按钮：非烟花时段 = 夜场预览 10s；烟花盛典中 = 传送灵湖烟花位。 */
  nightAction?(): void
  captureTicket?(): void
  goWaterfront?(): void
  /** 本机试玩时间调控：设置分钟数 [0..1439] 或 null 切回实时北京时间。 */
  setTimeMinutes?(minutes: number | null): void
  setTimePaused?(paused: boolean): void
  /** 触屏双指缩放 / 「视角」键：同滚轮 deltaY（正 = 拉远），返回当前想要的臂长（米）。 */
  zoom?(deltaY: number): number
  /** 触屏空格情境：合影中 = 换姿势；手牵气球够浮空 = 浮空；否则 null。 */
  spaceAct?(): 'pose' | 'float' | null
}

/** 顶部珐琅条：北京时间 + 营业状态 + 一枚情境主按钮 + 可选本机时间调控状态。 */
export interface ClockBarView {
  /** 如「北京 14:25」。 */
  readonly clock: string
  /** 如「日游 / 黄金晚霞 / 灵湖烟花盛典 / 清场中」。 */
  readonly status: string
  readonly night: boolean
  /** null = 藏起主按钮。 */
  readonly action: {
    readonly label: string
    readonly kind: 'preview' | 'live' | 'info'
    readonly disabled: boolean
  } | null
  /** 仅本机试玩开启；生产为 null。 */
  readonly timeControl?: {
    readonly minutes: number
    readonly custom: boolean
    readonly paused: boolean
  } | null
}

export interface PillView {
  title: string
  detail: string
  countdown: string
  urgent: boolean
}

export interface TimelineItem {
  label: string
  time: string
  state: 'done' | 'now' | 'next'
}

export interface CardView {
  title: string
  detail: string
  countdown: string
  boardable: boolean
  urgent: boolean
  /** 交互提示（如「按 F 上车」）。 */
  hint: string
  timeline: readonly TimelineItem[]
}

export interface HudView {
  zone: string
  zoneEn: string
  clock: string
  night: boolean
  /** 交互提示；null 隐藏。 */
  prompt: string | null
  /** R5 集印计数；缺省 / null / 0 枚不显示。 */
  stamps?: { readonly got: number; readonly total: number } | null
  /** R5 合影中：HUD 全部隐藏，触屏只留互动键（退出合影）。 */
  photo?: boolean
  /** 公交过场中（上车第三人称 / 下车第一人称）：HUD 全部隐藏，只留画面。 */
  cut?: boolean
  /** 触屏互动键文案；缺省「乘车」。 */
  act?: string | null
  /**
   * V1 乘坐流程进行中（排队 → 出闸）：摇杆 / 跑键藏起（角色按脚本走）；act = 互动键字（null = 这一阶段藏键）；
   * cam = 乘坐 / 停稳时的视角（出「视角匾」：环绕开关 + 回正），其余 null。
   * free = 这一阶段玩家自己走（自由排队 / 上座点前）：摇杆 / 跑键照常留着。
   */
  flow?: { readonly act: string | null; readonly cam: 'first' | 'orbit' | null; readonly free?: boolean } | null
  /** V2 乘坐中操控：插件要轴时的动作词——按键提示「W A S D 行走」换成它，触屏摇杆照常显示（跑键藏起）；null = 照旧。 */
  steer?: string | null
  /**
   * V2 小游戏收尾二：插件占用中给的底栏按键提示（如水枪上炮台「左键 喷水」「右键拖 转头」「S 下炮台」），
   * 整段换掉行走 / 跑 / 转头 / 锁定视角 / 互动几条，「M 地图」「Esc 返程」保留；缺省 / null = 默认底栏。
   */
  keys?: readonly HudKey[] | null
}

/** 底栏按键提示一条：键帽多键用空格隔开（「W A S D」），中文键帽 = 鼠标手势（带鼠标小像）。 */
export interface HudKey {
  readonly k: string
  readonly label: string
}

export interface TicketHandle {
  /** 幕布完全盖住画面。 */
  readonly covered: Promise<void>
  status(text: string): void
  /** 撕票、揭幕。 */
  reveal(): Promise<void>
}

export interface MldUi {
  setPill(view: PillView | null): void
  setCard(view: CardView | null): void
  ticket(direction: 'go' | 'back', instant: boolean): TicketHandle
  showPark(on: boolean): void
  setHud(view: HudView): void
  openSheet(open: boolean): void
  /** 园区地图画手（园区包加载后给；离园给 null）。 */
  setMap(painter: ParkMapPainter | null): void
  /** 每帧喂位置；小地图内部限频重绘。 */
  setMapPose(pose: MapPose): void
  /** 同步顶部珐琅条：北京时间 + 状态 + 夜场预览 / 烟花位 / 清场倒计时。 */
  setClockBar(view: ClockBarView): void
  /** 展示 / 关闭 9:16 复古纪念票根预览弹层。 */
  openPostcard?(result: TicketCaptureResult | null): void
  readonly postcardOpen?: boolean
  readonly sheetOpen: boolean
  /** 全园导览图展开中（期间不走路、不互动）。 */
  readonly mapOpen: boolean
  readonly pointerLocked: boolean
  dispose(): void
}

/** 触屏控件占位盒（px，相对 .mld-park 盒：x 从左边量到盒左缘，y 从底边量到盒底缘；含安全区）。 */
export interface TouchBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** touchLayVars 的输入（ui.ts 从实际 DOM 量出来；单测直接喂）。 */
export interface TouchLayIn {
  /** .mld-park 宽高（px）。 */
  readonly w: number
  readonly h: number
  /** 摇杆槽位（藏起时仍给槽位，附件位跟槽位走）；null = 不在触屏布局。 */
  readonly stick: TouchBox | null
  /** 摇杆此刻显示（乘坐流程 data-flow="1" / 合影中藏起 = false）。 */
  readonly stickOn: boolean
  /** 右下按键区此刻占位：互动键槽位（常驻，提示没出也占）、跑键（显示时）、乘坐视角匾（显示时）。 */
  readonly keys: readonly TouchBox[]
}

/**
 * 宿主在 .mld-park 上发布的触屏占位变量（全是整数 px，已含安全区；不在触屏布局时整组移除）。
 * 插件只用这些变量 calc() 定位，见 park/extras/TOUCHLAY-PLAN.md。
 */
export const TOUCH_VARS = [
  /** 底部让位线：显示中的摇杆与右下按键区最高点离 park 底边的距离。 */
  '--mld-touch-bottom',
  /** 左侧让位：摇杆右缘离 park 左边（摇杆藏起 = 0）。 */
  '--mld-touch-left',
  /** 右侧让位：右下按键区最左缘离 park 右边。 */
  '--mld-touch-right',
  /** 摇杆槽位：左缘、底缘（从底量）、直径。 */
  '--mld-touch-stick-x',
  '--mld-touch-stick-y',
  '--mld-touch-stick-w',
  /** 摇杆旁附件位左下角：竖屏（h ≥ w）= 摇杆正上方隔 TOUCH_AUX_GAP、左缘对齐；横屏 = 摇杆右侧隔 TOUCH_AUX_GAP、底对齐。 */
  '--mld-touch-aux-x',
  '--mld-touch-aux-y',
] as const
export type TouchVar = (typeof TOUCH_VARS)[number]
/** 摇杆旁附件位与摇杆的间距（px）。 */
export const TOUCH_AUX_GAP = 14

/** 触屏占位计算（纯函数）：只在尺寸 / 横竖屏 / 控件显隐变化时调，不进帧循环。 */
export function touchLayVars(i: TouchLayIn): Record<TouchVar, string> | null {
  if (!i.stick || !(i.w > 0) || !(i.h > 0)) return null
  const { stick, stickOn } = i
  let bottom = stickOn ? stick.y + stick.h : 0
  let right = 0
  for (const k of i.keys) {
    const top = k.y + k.h
    if (top > bottom) bottom = top
    const r = i.w - k.x
    if (r > right) right = r
  }
  const left = stickOn ? stick.x + stick.w : 0
  const stacked = i.h >= i.w
  const auxX = stacked ? stick.x : stick.x + stick.w + TOUCH_AUX_GAP
  const auxY = stacked ? stick.y + stick.h + TOUCH_AUX_GAP : stick.y
  const px = (v: number) => `${Math.max(0, Math.round(v))}px`
  return {
    '--mld-touch-bottom': px(bottom),
    '--mld-touch-left': px(left),
    '--mld-touch-right': px(right),
    '--mld-touch-stick-x': px(stick.x),
    '--mld-touch-stick-y': px(stick.y),
    '--mld-touch-stick-w': px(stick.w),
    '--mld-touch-aux-x': px(auxX),
    '--mld-touch-aux-y': px(auxY),
  }
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = cls
  if (text !== undefined) node.textContent = text
  return node
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text
}

/** 片区名「主名 · 副名」拆成两段：窄竖屏只藏副名（正门广场 · 停车场 → 正门广场），整名不靠省略号截字；data-name 留整名给探针。 */
function setZoneName(node: HTMLElement, name: string): void {
  if (node.dataset.name === name) return
  node.dataset.name = name
  const cut = name.indexOf(' · ')
  if (cut < 0) {
    node.textContent = name
    return
  }
  const tail = document.createElement('span')
  tail.className = 'mld-zone__tail'
  tail.textContent = name.slice(cut)
  node.replaceChildren(name.slice(0, cut), tail)
}

function setHidden(node: HTMLElement, hidden: boolean): void {
  if (node.hidden !== hidden) node.hidden = hidden
}

const STYLE_ATTR = 'data-mld-style'

function ensureStyle(onReady: () => void): HTMLLinkElement | null {
  const existing = document.head.querySelector<HTMLLinkElement>(`link[${STYLE_ATTR}="1"]`)
  if (existing) {
    onReady()
    return null
  }
  try {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = new URL('./merryland-ui.css', import.meta.url).href
    link.setAttribute(STYLE_ATTR, '1')
    link.addEventListener('load', onReady, { once: true })
    link.addEventListener('error', onReady, { once: true })
    document.head.append(link)
    // 兜底：样式迟迟不到也别让 UI 一直隐身。
    setTimeout(onReady, 1800)
    return link
  } catch {
    onReady()
    return null
  }
}

const PASS_KEYS = /^F\d{1,2}$/

/** 建 UI 时定死的开关。 */
export interface MldUiOptions {
  /** 直达模式（direct.ts）：没有主城可回，不放「返程回桂林」键、Esc 不弹返程确认单。 */
  readonly noReturn?: boolean
}

export function createMerrylandUi(h: MldUiHandlers, o: MldUiOptions = {}): MldUi {
  // 两个根：城中小签 / 时刻卡挂 .mld-city-ui（与宿主普通 HUD 同级，压在全屏地图 / 室内 / 拍照之下）；
  // 票根幕与园区 HUD 挂 .mld-ui（换场 / 园区期间要盖住整个主城）。
  const cityRoot = el('div', 'mld-city-ui')
  const root = el('div', 'mld-ui')
  // 样式表到位前整层隐身（内联，CSS 还没来时也生效），避免无样式闪一下。
  for (const r of [cityRoot, root]) {
    r.dataset.ready = '0'
    r.style.visibility = 'hidden'
  }
  let styleLink: HTMLLinkElement | null = null
  styleLink = ensureStyle(() => {
    for (const r of [cityRoot, root]) {
      r.dataset.ready = '1'
      r.style.removeProperty('visibility')
    }
  })

  // ── 主城：去站台小签 ─────────────────────────────────────────────────
  const pill = el('button', 'mld-pill')
  pill.type = 'button'
  pill.hidden = true
  const pillSeal = el('span', 'mld-seal mld-pill__seal', '游')
  const pillText = el('span', 'mld-pill__text')
  const pillTitle = el('b', 'mld-pill__title')
  const pillDetail = el('em', 'mld-pill__detail')
  pillText.append(pillTitle, pillDetail)
  const pillCount = el('span', 'mld-pill__count')
  pill.append(pillSeal, pillText, pillCount)
  pill.addEventListener('click', () => h.goToStop())

  // ── 主城：站台时刻表卡 ───────────────────────────────────────────────
  const card = el('section', 'mld-card')
  card.hidden = true
  card.setAttribute('role', 'region')
  card.setAttribute('aria-label', `${MLD_LINE.name}时刻表`)
  const cardHead = el('header', 'mld-card__head')
  const cardSeal = el('span', 'mld-seal mld-card__seal', '乐')
  const cardHeadText = el('div', 'mld-card__headtext')
  cardHeadText.append(el('h2', 'mld-card__name', MLD_LINE.name), el('p', 'mld-card__route', `${MLD_LINE.from} → ${MLD_LINE.to}`))
  cardHead.append(cardSeal, cardHeadText)
  const cardStatus = el('div', 'mld-card__status')
  const cardPhase = el('span', 'mld-card__phase')
  const cardCount = el('span', 'mld-card__count')
  cardStatus.append(cardPhase, cardCount)
  const cardDetail = el('p', 'mld-card__detail')
  const cardLine = el('ol', 'mld-card__timeline')
  const cardNote = el(
    'p',
    'mld-card__note',
    `北京时间 10:00 开园后再匹配游戏 ${String(departHour).padStart(2, '0')}:00 准点发车 · 园内随时可乘返程专线`,
  )
  // div 而非 footer：hud.css 对裸 <footer>（署名胶囊）有全局 fixed / 玻璃底 / opacity 样式。
  const cardFoot = el('div', 'mld-card__foot')
  const cardHint = el('span', 'mld-card__hint')
  const cardBoard = el('button', 'mld-btn mld-btn--seal mld-card__board', '上车 · 前往笑满天')
  cardBoard.type = 'button'
  cardBoard.addEventListener('click', () => h.board())
  cardFoot.append(cardHint, cardBoard)
  card.append(cardHead, cardStatus, cardDetail, cardLine, cardNote, cardFoot)
  let lastTimeline = ''

  // ── 票根换场幕 ───────────────────────────────────────────────────────
  const veil = el('div', 'mld-veil')
  veil.hidden = true
  veil.setAttribute('aria-hidden', 'true')
  // 车窗（R1b-6 公交连续过渡）：窗外峰林 + 路边护栏向后掠过；票根拿在窗前。
  const pane = el('div', 'mld-veil__window')
  pane.append(el('div', 'mld-veil__hills'), el('div', 'mld-veil__posts'))
  const ticket = el('div', 'mld-ticket')
  const tMain = el('div', 'mld-ticket__main')
  const tLine = el('p', 'mld-ticket__line', `${MLD_LINE.name} · ${MLD_LINE.en}`)
  const tRoute = el('div', 'mld-ticket__route')
  const tFrom = el('span', 'mld-ticket__stop')
  const tTrack = el('span', 'mld-ticket__track')
  const tBus = el('i', 'mld-ticket__bus')
  tTrack.append(tBus)
  const tTo = el('span', 'mld-ticket__stop')
  tRoute.append(tFrom, tTrack, tTo)
  const tMeta = el('p', 'mld-ticket__meta')
  tMain.append(tLine, tRoute, tMeta)
  const tStub = el('div', 'mld-ticket__stub')
  const tStamp = el('span', 'mld-ticket__stamp', '笑满天')
  const tStubText = el('p', 'mld-ticket__stubtext', '副券')
  tStub.append(tStamp, tStubText)
  ticket.append(tMain, tStub)
  const veilStatus = el('p', 'mld-veil__status')
  veil.append(pane, ticket, veilStatus)

  // ── 园区 HUD ─────────────────────────────────────────────────────────
  const park = el('div', 'mld-park')
  park.hidden = true
  const layer = el('div', 'mld-park__layer')
  const zone = el('div', 'mld-zone')
  // 珐琅片区匾 + 瓷白票根（时刻 / 集印）。
  const zoneText = el('div', 'mld-zone__text')
  const zoneName = el('b', 'mld-zone__name')
  const zoneEn = el('em', 'mld-zone__en')
  zoneText.append(zoneName, zoneEn)
  const zoneClock = el('span', 'mld-zone__clock')
  const zoneStamps = el('span', 'mld-zone__stamps')
  zoneStamps.hidden = true
  const zoneTicket = el('div', 'mld-zone__ticket')
  zoneTicket.append(zoneClock, zoneStamps)
  zone.append(zoneText, zoneTicket)
  // 右上角小地图：桌面随视角转的方框（GTA 手感，同主城 IDOK-605），触屏上北圆盘；点开 = 全园导览。
  const mapBtn = el('button', 'mld-map')
  mapBtn.type = 'button'
  mapBtn.hidden = true
  mapBtn.setAttribute('aria-label', '打开园区地图（M）')
  mapBtn.title = '园区地图（M）'
  const mapCanvas = el('canvas', 'mld-map__canvas')
  const mapNorth = el('i', 'mld-map__north', 'N')
  mapNorth.setAttribute('aria-hidden', 'true')
  mapBtn.append(mapCanvas, mapNorth)
  const atlas = el('div', 'mld-atlas')
  atlas.hidden = true
  atlas.setAttribute('role', 'dialog')
  atlas.setAttribute('aria-modal', 'true')
  atlas.setAttribute('aria-label', '笑满天园区图')
  atlas.tabIndex = -1
  const atlasPaper = el('div', 'mld-atlas__paper')
  const atlasCanvas = el('canvas', 'mld-atlas__canvas')
  const atlasLegend = el('p', 'mld-atlas__legend')
  const atlasBus = el('span', 'mld-atlas__bus')
  atlasBus.append(mldIcon('bus'))
  atlasLegend.append(atlasBus, el('span', '', o.noReturn ? '专线车站' : '返程专线'))
  const atlasClose = el('button', 'mld-atlas__close')
  atlasClose.append(mldIcon('close'))
  atlasClose.type = 'button'
  atlasClose.setAttribute('aria-label', '收起地图（M）')
  atlasPaper.append(atlasCanvas, atlasLegend, atlasClose)
  atlas.append(atlasPaper)
  mapBtn.addEventListener('click', () => openAtlas(true))
  atlasClose.addEventListener('click', () => openAtlas(false))
  atlas.addEventListener('pointerdown', e => {
    if (e.target === atlas) openAtlas(false)
  })
  const back = el('button', 'mld-btn mld-return')
  back.type = 'button'
  back.append(mldIcon('bus', 'mld-return__glyph'), el('span', 'mld-return__text', '返程回桂林'))
  back.addEventListener('click', () => openSheet(true))
  if (o.noReturn) back.hidden = true
  const prompt = el('div', 'mld-prompt')
  prompt.hidden = true
  const promptKey = el('kbd', 'mld-key', 'F')
  const promptText = el('span', 'mld-prompt__text')
  prompt.append(promptKey, promptText)
  const keys = el('div', 'mld-keys')
  const keyItem = (k: string, label: string) => {
    const item = el('span', 'mld-keys__item')
    for (const part of k.split(' ')) {
      // 单字母 = 打字机圆键；多字 = 圆角长键；中文（鼠标手势）带一枚鼠标图标。
      const zh = /[\u4e00-\u9fff]/.test(part)
      const cap = el('kbd', part.length > 1 ? (zh ? 'mld-key mld-key--w mld-key--zh' : 'mld-key mld-key--w') : 'mld-key')
      if (zh) cap.append(mldIcon('mouse'), part)
      else cap.textContent = part
      item.append(cap)
    }
    item.append(el('span', 'mld-keys__label', label))
    return item
  }
  const walkKeys = keyItem('W A S D', '行走')
  const walkLabel = walkKeys.lastElementChild as HTMLElement
  // 窄屏（≤ 860）先藏的次要一条
  const lockKeys = keyItem('双击', '锁定视角')
  lockKeys.classList.add('mld-keys__item--minor')
  // 底栏 = 可换段（插件占用时整段换成它给的提示，见 HudView.keys）+ 固定尾段
  const baseKeys = [walkKeys, keyItem('Shift', '跑'), keyItem('拖拽', '转头'), lockKeys, keyItem('F', '互动')]
  // 直达没有返程：Esc 只关面板 / 弹层，底栏不放「Esc 返程」。
  const tailKeys = [keyItem('M', '地图'), keyItem('H', '攻略'), ...(o.noReturn ? [] : [keyItem('Esc', '返程')])]
  keys.append(...baseKeys, ...tailKeys)
  let keysKey = ''
  const setKeys = (list: readonly HudKey[] | null) => {
    const k = list ? `1:${list.map(x => `${x.k}:${x.label}`).join(',')}` : ''
    if (k === keysKey) return
    keysKey = k
    keys.replaceChildren(...(list ? list.map(x => keyItem(x.k, x.label)) : baseKeys), ...tailKeys)
    if (list) keys.dataset.mod = '1'
    else delete keys.dataset.mod
  }
  const stick = el('div', 'mld-stick')
  const knob = el('i', 'mld-stick__knob')
  stick.append(knob)
  const runBtn = el('button', 'mld-touch mld-touch--run', '跑')
  runBtn.type = 'button'
  runBtn.setAttribute('aria-pressed', 'false')
  const actBtn = el('button', 'mld-touch mld-touch--act', '乘车')
  actBtn.type = 'button'
  actBtn.hidden = true
  // 乘坐视角匾（触屏）：环绕开关（开着 = 宣纸签）+ 回正，各一枚刻线小像，等同键盘 C / R
  const camPlaque = el('div', 'mld-ridecam')
  camPlaque.hidden = true
  camPlaque.setAttribute('role', 'group')
  camPlaque.setAttribute('aria-label', '乘坐视角')
  const orbitBtn = el('button', 'mld-ridecam__key mld-ridecam__key--orbit', '环绕')
  orbitBtn.type = 'button'
  orbitBtn.dataset.key = 'KeyC'
  orbitBtn.setAttribute('aria-pressed', 'false')
  orbitBtn.setAttribute('aria-keyshortcuts', 'C')
  const recenterBtn = el('button', 'mld-ridecam__key mld-ridecam__key--recenter', '回正')
  recenterBtn.type = 'button'
  recenterBtn.dataset.key = 'KeyR'
  recenterBtn.setAttribute('aria-keyshortcuts', 'R')
  camPlaque.append(orbitBtn, recenterBtn)
  const sheet = el('div', 'mld-sheet')
  sheet.hidden = true
  sheet.setAttribute('role', 'dialog')
  sheet.setAttribute('aria-modal', 'true')
  sheet.setAttribute('aria-label', '返程回桂林')
  const sheetPaper = el('div', 'mld-sheet__paper')
  const sheetTitle = el('h2', 'mld-sheet__title', '返程回桂林')
  const sheetBody = el('p', 'mld-sheet__body', `${MLD_LINE.name}返程车随到随走，送你回到${MLD_LINE.from}站台。`)
  const sheetActions = el('div', 'mld-sheet__actions')
  const stay = el('button', 'mld-btn mld-btn--ghost', '继续游园')
  stay.type = 'button'
  const go = el('button', 'mld-btn mld-btn--seal', '返程')
  go.type = 'button'
  sheetActions.append(stay, go)
  sheetPaper.append(sheetTitle, sheetBody, sheetActions)
  sheet.append(sheetPaper)
  stay.addEventListener('click', () => openSheet(false))
  go.addEventListener('click', () => {
    openSheet(false)
    h.confirmReturn()
  })
  sheet.addEventListener('pointerdown', e => {
    if (e.target === sheet) openSheet(false)
  })

  // ── 顶部珐琅条：北京时间 + 夜场预览 / 灵湖烟花位 + 一键拍票根（V2-C 珐琅蓝板 + 黄铜铆钉 + 马戏红主动作） ──
  const vignette = el('div', 'mld-vignette')
  vignette.setAttribute('aria-hidden', 'true')

  const moodBar = el('div', 'mld-moodbar')
  moodBar.setAttribute('role', 'toolbar')
  moodBar.setAttribute('aria-label', '北京时间与留念')
  const clockChip = el('button', 'mld-moodbar__clock')
  clockChip.type = 'button'
  clockChip.disabled = true
  const clockTime = el('b', 'mld-moodbar__time')
  const clockStatus = el('em', 'mld-moodbar__status')
  const clockCaret = el('span', 'mld-moodbar__caret', '▾')
  clockCaret.hidden = true
  clockCaret.setAttribute('aria-hidden', 'true')
  clockChip.append(clockTime, clockStatus, clockCaret)
  const nightBtn = el('button', 'mld-moodbar__btn mld-moodbar__night', '夜场预览 10s')
  nightBtn.type = 'button'
  nightBtn.addEventListener('click', () => h.nightAction?.())
  const moodSep = el('span', 'mld-moodbar__sep')
  moodSep.setAttribute('aria-hidden', 'true')
  const snapBtn = el('button', 'mld-moodbar__btn mld-moodbar__snap', '拍票根')
  snapBtn.type = 'button'
  snapBtn.addEventListener('click', () => h.captureTicket?.())
  moodBar.append(clockChip, nightBtn, moodSep, snapBtn)
  const soundPop = mountSoundPop(moodBar, moodSep, park) // 声音键 + 弹层（直达模式没有 Esc 设置）
  let lastClockBar = ''

  // ── 本机时间调控浮层（点击顶栏时钟芯片展开，生产构建默认关闭、零冗余占位） ──
  const TIME_PRESETS = [
    { label: '10:00 早晨', min: 10 * 60 },
    { label: '14:30 午后', min: 14 * 60 + 30 },
    { label: '17:45 晚霞', min: 17 * 60 + 45 },
    { label: '19:20 蓝调', min: 19 * 60 + 20 },
    { label: '20:30 烟花', min: 20 * 60 + 30 },
    { label: '22:10 清场', min: 22 * 60 + 10 },
  ] as const
  const timePop = el('div', 'mld-timepop')
  timePop.hidden = true
  timePop.setAttribute('role', 'dialog')
  timePop.setAttribute('aria-label', '笑满天时间调控')
  const timePopHead = el('div', 'mld-timepop__head')
  const timePopReadout = el('strong', 'mld-timepop__readout', '10:00')
  const timePopActions = el('div', 'mld-timepop__actions')
  const timePauseBtn = el('button', 'mld-timepop__mini', '暂停')
  timePauseBtn.type = 'button'
  const timeRealBtn = el('button', 'mld-timepop__mini', '实时')
  timeRealBtn.type = 'button'
  timePopActions.append(timePauseBtn, timeRealBtn)
  timePopHead.append(timePopReadout, timePopActions)
  const timeSlider = document.createElement('input')
  timeSlider.type = 'range'
  timeSlider.className = 'mld-timepop__slider'
  timeSlider.min = '0'
  timeSlider.max = '1439'
  timeSlider.step = '1'
  timeSlider.value = '600'
  timeSlider.setAttribute('aria-label', '拖动调整园内时间')
  const timePresetsEl = el('div', 'mld-timepop__presets')
  const timePresetBtns = TIME_PRESETS.map(p => {
    const b = el('button', 'mld-timepop__preset', p.label)
    b.type = 'button'
    b.addEventListener('click', () => h.setTimeMinutes?.(p.min))
    timePresetsEl.append(b)
    return { btn: b, min: p.min }
  })
  timePop.append(timePopHead, timeSlider, timePresetsEl)

  let timePopOpen = false
  let timeSliderDragging = false
  let lastTimePaused = false
  const openTimePop = (open: boolean) => {
    if (timePopOpen === open) return
    timePopOpen = open
    setHidden(timePop, !open)
    clockChip.setAttribute('aria-expanded', open ? 'true' : 'false')
    if (open && document.pointerLockElement) document.exitPointerLock()
  }
  clockChip.addEventListener('click', e => {
    if (clockChip.disabled) return
    e.stopPropagation()
    openTimePop(!timePopOpen)
  })
  timePauseBtn.addEventListener('click', () => h.setTimePaused?.(!lastTimePaused))
  timeRealBtn.addEventListener('click', () => h.setTimeMinutes?.(null))
  timeSlider.addEventListener('pointerdown', () => {
    timeSliderDragging = true
  })
  timeSlider.addEventListener('pointerup', () => {
    timeSliderDragging = false
  })
  timeSlider.addEventListener('change', () => {
    timeSliderDragging = false
  })
  timeSlider.addEventListener('input', () => {
    const min = Number(timeSlider.value)
    if (Number.isFinite(min)) h.setTimeMinutes?.(min)
  })
  for (const ev of ['pointerdown', 'mousedown', 'wheel'] as const) {
    timePop.addEventListener(ev, e => e.stopPropagation())
  }

  // ── 横版纪念票根相册（photo/viewer.ts：固定一屏、保存 / 分享 / 翻页 / 关闭，按键 44 px 双端同一套） ──
  let postcardOpen = false
  const ticketView = createTicketViewer({
    onOpen: () => {
      postcardOpen = true
      park.dataset.postcard = '1'
      openAtlas(false)
      openSheet(false)
      h.release()
      if (document.pointerLockElement) document.exitPointerLock()
    },
    onClose: () => {
      postcardOpen = false
      delete park.dataset.postcard
    },
  })
  const postcard = ticketView.root
  const openPostcard = (result: TicketCaptureResult | null) => (result ? ticketView.show(result) : ticketView.close())

  park.append(vignette, layer, zone, moodBar, timePop, mapBtn, back, prompt, keys, stick, runBtn, actBtn, camPlaque, atlas, sheet, postcard)

  cityRoot.append(pill, card)
  root.append(park, veil)
  document.body.append(cityRoot, root)

  // ── 触屏占位变量：量实际控件，写到 .mld-park 上给插件 calc() 用（见 park/extras/TOUCHLAY-PLAN.md）──
  const pxOf = (s: string): number | null => (s.endsWith('px') ? parseFloat(s) : null)
  /** 显示中：读布局（offset*，不吃按下的 transform）；display:none：读计算样式里的槽位（px）；读不出 = null。 */
  const boxOf = (e: HTMLElement, pw: number, ph: number): TouchBox | null => {
    if (e.offsetParent === park) return { x: e.offsetLeft, y: ph - e.offsetTop - e.offsetHeight, w: e.offsetWidth, h: e.offsetHeight }
    const cs = getComputedStyle(e)
    if (cs.position !== 'absolute') return null
    const w = pxOf(cs.width)
    const h = pxOf(cs.height)
    const y = pxOf(cs.bottom)
    if (w === null || h === null || y === null) return null
    const l = pxOf(cs.left)
    const r = pxOf(cs.right)
    // 键位自定义用外边距挪位（touch/），藏起时也要算进去。
    const m = (v: string) => pxOf(v) ?? 0
    const x = l !== null ? l + m(cs.marginLeft) : r === null ? null : pw - r - w - m(cs.marginRight)
    return x === null ? null : { x, y: y + m(cs.marginBottom), w, h }
  }
  const shown = (e: HTMLElement) => e.offsetParent === park
  let touchKey = ''
  /** 重算并发布触屏占位变量；值没变不写 style。只在尺寸 / 触屏切换 / 流程·合影·跑键·视角匾显隐变化时调。 */
  function relayoutTouch(): void {
    const pw = park.clientWidth
    const ph = park.clientHeight
    if (!pw || !ph) return
    let v: Record<TouchVar, string> | null = null
    if (root.dataset.touch === '1') {
      const boxes: TouchBox[] = []
      const add = (e: HTMLElement) => {
        const b = boxOf(e, pw, ph)
        if (b) boxes.push(b)
      }
      add(actBtn)
      if (shown(runBtn)) add(runBtn)
      if (shown(camPlaque)) add(camPlaque)
      // 右拇指弧形快捷键（touch/arc.ts）：同互动键一起抬底部让位线
      const arc = park.querySelector<HTMLElement>('.mld-tk-arc')
      if (arc && shown(arc)) add(arc)
      v = touchLayVars({ w: pw, h: ph, stick: boxOf(stick, pw, ph), stickOn: shown(stick), keys: boxes })
    }
    const vars = v
    const k = vars ? TOUCH_VARS.map(n => vars[n]).join(' ') : ''
    if (k === touchKey) return
    touchKey = k
    if (vars) {
      for (const n of TOUCH_VARS) park.style.setProperty(n, vars[n])
    } else {
      for (const n of TOUCH_VARS) park.style.removeProperty(n)
    }
  }
  const touchRo = typeof ResizeObserver === 'function' ? new ResizeObserver(() => relayoutTouch()) : null
  touchRo?.observe(park)
  // 180° 横屏翻转时宽高不变不触发 ResizeObserver，且 orientationchange 常早于 safe-area 重算，故 rAF + 300ms 补测
  let orientRaf = 0
  let orientTimer: ReturnType<typeof setTimeout> | undefined
  function onOrient(): void {
    relayoutTouch()
    cancelAnimationFrame(orientRaf)
    clearTimeout(orientTimer)
    orientRaf = requestAnimationFrame(() => { orientRaf = 0; relayoutTouch() })
    orientTimer = setTimeout(() => { orientTimer = undefined; relayoutTouch() }, 300)
  }

  // ── 园区输入 ─────────────────────────────────────────────────────────
  let parkOn = false
  /** R5 合影中（setHud 写入）：Esc 退出合影而不是弹返程，M 不开地图。 */
  let photoOn = false
  let sheetOpen = false
  let locked = false
  let lockChangedAt = 0
  /** 最近两次按下各自拖了多少像素（[上一次, 这一次]）：双击锁定只认原地双击。 */
  const lockDrag = [0, 0]
  const LOCK_DRAG_PX = 6
  /** 上一帧有没有面板开着（项目面板由按键 / 点击打开，开的那一刻松开园区输入、退指针锁定）。 */
  let panelWas = false
  let lookId: number | null = null
  let lookX = 0
  let lookY = 0
  let stickId: number | null = null
  let running = false
  let atlasOpen = false
  let painter: ParkMapPainter | null = null
  let mapPose: MapPose | null = null
  let miniAt = 0
  let atlasAt = 0
  let miniKey = ''

  const markTouch = (touch: boolean) => {
    const v = touch ? '1' : '0'
    if (root.dataset.touch !== v) {
      root.dataset.touch = v
      relayoutTouch()
    }
  }
  // 触屏判定跟主城 input-mode 走；键位编辑 / 首入提示 / 竖屏放行在 touch/ 里。
  const touchKit = mountTouchKit({ root, park, layer, stick, h, relayout: () => relayoutTouch(), onTouch: markTouch, release: () => h.release() })
  // 笑满天攻略（guide/**）：桌面 H 键 / 触屏顶栏「攻略」键 / 券气泡「看攻略」共用；打开前松开园区输入。
  const guide = bindMerrylandGuide({
    root,
    release: () => {
      h.release()
      resetStick()
      lookId = null
      if (document.pointerLockElement) document.exitPointerLock()
      openAtlas(false)
      if (timePopOpen) openTimePop(false)
    },
    painter: () => painter,
    pose: () => mapPose,
    status: () => clockStatus.textContent ?? '',
    direct: !!o.noReturn,
  })

  function openSheet(open: boolean): void {
    if (open && o.noReturn) return
    if (open === sheetOpen) return
    sheetOpen = open
    setHidden(sheet, !open)
    if (open) {
      openAtlas(false)
      h.release()
      if (document.pointerLockElement) document.exitPointerLock()
      go.focus({ preventScroll: true })
    } else if (document.activeElement instanceof HTMLElement && sheet.contains(document.activeElement)) {
      document.activeElement.blur()
    }
  }

  const mapDpr = () => Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)
  /** 桌面（精确指针）走随视角转的方框；触屏上北圆盘。 */
  const mapSpins = () => root.dataset.touch !== '1' && typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches

  function drawMini(force: boolean): void {
    if (!painter || !mapPose || mapBtn.hidden) return
    const size = mapCanvas.clientWidth
    if (!size) return
    const dpr = mapDpr()
    const px = Math.round(size * dpr)
    if (mapCanvas.width !== px) mapCanvas.width = mapCanvas.height = px
    const spin = mapSpins()
    mapBtn.dataset.spin = spin ? '1' : '0'
    // 位置 / 朝向没变就不重画（站着不动 = 零开销）。
    const key = `${px}|${spin}|${mapPose.x.toFixed(1)}|${mapPose.z.toFixed(1)}|${mapPose.yaw.toFixed(3)}|${mapPose.heading.toFixed(2)}`
    if (!force && key === miniKey) return
    miniKey = key
    const g = mapCanvas.getContext('2d')
    if (!g) return
    const theta = painter.mini(g, size, dpr, mapPose, spin)
    mapBtn.style.setProperty('--north-angle', `${theta.toFixed(4)}rad`)
    mapBtn.style.setProperty('--north-r', `${Math.max(10, size / 2 - 11)}px`)
  }

  function drawAtlas(): void {
    if (!painter || !mapPose || !atlasOpen) return
    const w = atlasCanvas.clientWidth
    const hh = atlasCanvas.clientHeight
    if (!w || !hh) return
    const dpr = mapDpr()
    const pw = Math.round(w * dpr)
    const ph = Math.round(hh * dpr)
    if (atlasCanvas.width !== pw || atlasCanvas.height !== ph) {
      atlasCanvas.width = pw
      atlasCanvas.height = ph
    }
    const g = atlasCanvas.getContext('2d')
    if (g) painter.atlas(g, w, hh, dpr, mapPose)
  }

  function openAtlas(open: boolean): void {
    if (open && (!painter || sheetOpen || postcardOpen)) return
    if (open === atlasOpen) return
    atlasOpen = open
    root.dataset.map = open ? '1' : '0'
    setHidden(atlas, !open)
    mapBtn.setAttribute('aria-expanded', open ? 'true' : 'false')
    if (open) {
      h.release()
      resetStick()
      lookId = null
      if (document.pointerLockElement) document.exitPointerLock()
      atlasPaper.style.setProperty('--atlas-aspect', String(painter?.aspect ?? 1))
      drawAtlas()
      // 焦点落在对话框本身（不在「收」上画焦点框）；Tab 一下就到「收」。
      atlas.focus({ preventScroll: true })
    } else if (document.activeElement instanceof HTMLElement && atlas.contains(document.activeElement)) {
      document.activeElement.blur()
    }
  }

  const textTarget = (t: EventTarget | null) => t instanceof Element && !!t.closest('input,textarea,select,[contenteditable]')

  // 宿主弹层也走按键仲裁（keys.ts）：和项目面板排同一个「最上层」，Esc 一次只关一层。
  const hostKeys = [
    mldKeys.claim('host.time', { tier: 'panel', modal: false, active: () => timePopOpen, close: () => openTimePop(false) }),
    mldKeys.claim('host.postcard', { tier: 'panel', active: () => postcardOpen, close: () => openPostcard(null), down: e => ticketView.key(e) }),
    mldKeys.claim('host.map', {
      tier: 'panel',
      active: () => atlasOpen,
      close: () => openAtlas(false),
      down: e => {
        if (e.code !== 'KeyM') return false
        if (!e.repeat) openAtlas(false)
        return true
      },
    }),
    mldKeys.claim('host.return', {
      tier: 'panel',
      active: () => sheetOpen,
      close: () => openSheet(false),
      down: e => {
        if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return false
        openSheet(false)
        h.confirmReturn()
        return true
      },
    }),
  ]

  const onKeyDown = (e: KeyboardEvent) => {
    if (!parkOn) return
    if (PASS_KEYS.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return
    if (textTarget(e.target)) return
    e.stopPropagation()
    if (merrylandGuideKey(e)) return
    // 面板 > 正在乘坐的项目 > 所在项目区 > 下面的园区全局；一个键只给一家
    if (mldKeys.down(e) !== null) return
    if (e.code === 'Escape') {
      e.preventDefault()
      if (e.repeat) return
      // Esc 顺序：（面板已在上面关过）→ 退指针锁定 → 退合影 → 返程菜单。刚由 Esc 退出锁定的那一下不再往下走。
      if (locked) {
        document.exitPointerLock()
        return
      }
      if (performance.now() - lockChangedAt < 250) return
      if (photoOn) {
        h.interact()
        return
      }
      openSheet(true)
      return
    }
    if (e.code === 'KeyM' && !photoOn) {
      e.preventDefault()
      if (!e.repeat) openAtlas(true)
      return
    }
    if (e.code === 'KeyH' && !photoOn) {
      e.preventDefault()
      if (!e.repeat) openMerrylandGuide()
      return
    }
    if (e.code === 'KeyF' || e.code === 'KeyE' || e.code === 'Enter') {
      e.preventDefault()
      if (!e.repeat) h.interact()
      return
    }
    if (h.key(e.code, true) || e.code === 'Space') e.preventDefault()
  }
  const onKeyUp = (e: KeyboardEvent) => {
    if (!parkOn) return
    if (PASS_KEYS.test(e.key)) return
    // 松键先还给接了按下的项目，再一律转给玩家（按住 W 时按了 Ctrl / 开了面板也要能松开）。
    if (mldKeys.up(e) !== null) e.preventDefault()
    if (h.key(e.code, false)) e.preventDefault()
    if (!e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation()
  }
  const onBlur = () => {
    h.release()
    lookId = null
    resetStick()
  }
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') onBlur()
  }
  const onLockChange = () => {
    locked = document.pointerLockElement === layer
    lockChangedAt = performance.now()
    root.dataset.locked = locked ? '1' : '0'
  }
  const onMouseMove = (e: MouseEvent) => {
    if (!parkOn || !locked || sheetOpen || atlasOpen || postcardOpen) return
    h.look(e.movementX, e.movementY, false)
  }

  layer.addEventListener('pointerdown', e => {
    if (timePopOpen) openTimePop(false)
    if (!parkOn || sheetOpen || atlasOpen || postcardOpen) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    markTouch(e.pointerType === 'touch' || e.pointerType === 'pen')
    if (locked || lookId !== null) return
    lockDrag[0] = lockDrag[1]
    lockDrag[1] = 0
    lookId = e.pointerId
    lookX = e.clientX
    lookY = e.clientY
    try {
      layer.setPointerCapture(e.pointerId)
    } catch {
      /* 指针已失效 */
    }
    e.preventDefault()
  })
  layer.addEventListener('pointermove', e => {
    if (e.pointerId !== lookId || locked) return
    const dx = e.clientX - lookX
    const dy = e.clientY - lookY
    lockDrag[1] += Math.abs(dx) + Math.abs(dy)
    lookX = e.clientX
    lookY = e.clientY
    if (dx || dy) h.look(dx, dy, e.pointerType !== 'mouse')
  })
  const endLook = (e: PointerEvent) => {
    if (e.pointerId === lookId) lookId = null
  }
  layer.addEventListener('pointerup', endLook)
  layer.addEventListener('pointercancel', endLook)
  layer.addEventListener('dblclick', () => {
    // 锁定视角只认「原地双击」：拖拽转头时连点两下不算（免得 Chrome「按 Esc 显示光标」横幅反复弹）；
    // 刚解锁 1.5 s 内不再锁；有面板 / 弹层开着不锁。
    if (!parkOn || sheetOpen || atlasOpen || postcardOpen || root.dataset.touch === '1' || mldKeys.panelOpen()) return
    if (lockDrag[0] > LOCK_DRAG_PX || lockDrag[1] > LOCK_DRAG_PX || performance.now() - lockChangedAt < 1500) return
    try {
      const req = layer.requestPointerLock() as unknown
      if (req instanceof Promise) req.catch(() => {})
    } catch {
      /* 浏览器拒绝指针锁定：拖拽转头照常可用 */
    }
  })
  layer.addEventListener('contextmenu', e => e.preventDefault())

  // 摇杆：按下处即中心偏移，半径 52 px。
  const STICK_R = 52
  let stickR = STICK_R
  let stickCx = 0
  let stickCy = 0
  function resetStick(): void {
    stickId = null
    knob.style.transform = ''
    stick.dataset.active = '0'
    h.stick(0, 0)
    if (stick.dataset.run === '1') {
      stick.dataset.run = '0'
      running = false
      h.run(false)
    }
  }
  stick.addEventListener('pointerdown', e => {
    if (!parkOn || sheetOpen || atlasOpen || stickId !== null) return
    markTouch(true)
    const r = stick.getBoundingClientRect()
    stickCx = r.left + r.width / 2
    stickCy = r.top + r.height / 2
    stickR = STICK_R * touchKit.stickScale()
    stickId = e.pointerId
    stick.dataset.active = '1'
    try {
      stick.setPointerCapture(e.pointerId)
    } catch {
      /* noop */
    }
    moveStick(e)
    e.preventDefault()
  })
  function moveStick(e: PointerEvent): void {
    let dx = e.clientX - stickCx
    let dy = e.clientY - stickCy
    const len = Math.hypot(dx, dy)
    if (len > stickR) {
      dx *= stickR / len
      dy *= stickR / len
    }
    knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`
    // 一个摇杆管走和跑：浅推走、推过 72% 自动跑（滞回），见 touch/gait.ts。
    const g = stickGait(dx, dy, stickR, stick.dataset.run === '1')
    if ((stick.dataset.run === '1') !== g.run) {
      stick.dataset.run = g.run ? '1' : '0'
      running = g.run
      h.run(g.run)
    }
    h.stick(g.x, g.y)
  }
  stick.addEventListener('pointermove', e => {
    if (e.pointerId === stickId) moveStick(e)
  })
  const endStick = (e: PointerEvent) => {
    if (e.pointerId === stickId) resetStick()
  }
  stick.addEventListener('pointerup', endStick)
  stick.addEventListener('pointercancel', endStick)

  runBtn.addEventListener('click', () => {
    running = !running
    runBtn.setAttribute('aria-pressed', running ? 'true' : 'false')
    h.run(running)
  })
  actBtn.addEventListener('click', () => h.interact())
  const tapKey = (code: string) => {
    h.key(code, true)
    h.key(code, false)
  }
  orbitBtn.addEventListener('click', () => tapKey('KeyC'))
  recenterBtn.addEventListener('click', () => tapKey('KeyR'))

  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('blur', onBlur)
  window.addEventListener('orientationchange', onOrient)
  document.addEventListener('visibilitychange', onVisibility)
  document.addEventListener('pointerlockchange', onLockChange)
  document.addEventListener('mousemove', onMouseMove)

  // ── 视图写入 ─────────────────────────────────────────────────────────
  let lastPill = ''
  let lastCard = ''
  let lastHud = ''
  let hudLay = -1

  return {
    setPill(view) {
      if (!view) {
        setHidden(pill, true)
        lastPill = ''
        return
      }
      const key = `${view.title}|${view.detail}|${view.countdown}|${view.urgent}`
      if (key === lastPill && !pill.hidden) return
      lastPill = key
      setText(pillTitle, view.title)
      setText(pillDetail, view.detail)
      setText(pillCount, view.countdown)
      pill.dataset.urgent = view.urgent ? '1' : '0'
      pill.setAttribute('aria-label', `${view.title}，${view.detail}，${view.countdown}`)
      setHidden(pill, false)
    },
    setCard(view) {
      if (!view) {
        setHidden(card, true)
        lastCard = ''
        return
      }
      const key = `${view.title}|${view.detail}|${view.countdown}|${view.boardable}|${view.urgent}|${view.hint}`
      if (key !== lastCard || card.hidden) {
        lastCard = key
        setText(cardPhase, view.title)
        setText(cardCount, view.countdown)
        setText(cardDetail, view.detail)
        setText(cardHint, view.hint)
        card.dataset.urgent = view.urgent ? '1' : '0'
        card.dataset.boardable = view.boardable ? '1' : '0'
        cardBoard.disabled = !view.boardable
        setText(cardBoard, view.boardable ? '上车 · 前往笑满天' : '未到检票时间')
      }
      const tl = view.timeline.map(t => `${t.label}${t.time}${t.state}`).join('|')
      if (tl !== lastTimeline) {
        lastTimeline = tl
        cardLine.replaceChildren(
          ...view.timeline.map(t => {
            const li = el('li', 'mld-card__step')
            li.dataset.state = t.state
            li.append(el('span', 'mld-card__steptime', t.time), el('span', 'mld-card__steplabel', t.label))
            return li
          }),
        )
      }
      setHidden(card, false)
    },
    ticket(direction, instant) {
      const going = direction === 'go'
      setText(tFrom, going ? MLD_LINE.from : MLD_LINE.to)
      setText(tTo, going ? MLD_LINE.to : MLD_LINE.from)
      setText(tMeta, going ? `每日 ${String(departHour).padStart(2, '0')}:00 · 自由席 · No.0644` : '返程专线 · 随到随走 · No.0644')
      setText(veilStatus, going ? '专线驶出桂林，沿桂黄公路北上…' : '返程专线驶回桂林中心广场…')
      setText(tStamp, going ? '笑满天' : '桂林')
      // 同向的幕已经盖着（直达模式开页就挂上去程幕，runtime 上车时再要一次）：接着用，不重播入场。
      const keep = !veil.hidden && veil.dataset.dir === direction && veil.classList.contains('is-in') && !veil.classList.contains('is-out')
      if (!keep) {
        veil.dataset.dir = direction
        veil.dataset.instant = instant ? '1' : '0'
        veil.classList.remove('is-out', 'is-in')
        setHidden(veil, false)
        // 强制回流，让 is-in 的过渡从 0 开始。
        void veil.offsetWidth
        veil.classList.add('is-in')
      }
      const covered = wait(keep ? 0 : instant ? 180 : 460)
      return {
        covered,
        status(text: string) {
          setText(veilStatus, text)
        },
        async reveal() {
          veil.classList.add('is-out')
          await wait(instant ? 200 : 640)
          veil.classList.remove('is-in', 'is-out')
          setHidden(veil, true)
        },
      }
    },
    showPark(on) {
      parkOn = on
      setHidden(park, !on)
      if (on) {
        setHidden(pill, true)
        setHidden(card, true)
        lastPill = lastCard = ''
        relayoutTouch()
      } else {
        openTimePop(false)
        openPostcard(null)
        openSheet(false)
        openAtlas(false)
        onBlur()
        running = false
        runBtn.setAttribute('aria-pressed', 'false')
        h.run(false)
        if (document.pointerLockElement === layer) document.exitPointerLock()
        lastHud = ''
        lastClockBar = ''
        setKeys(null)
        photoOn = false
        delete park.dataset.photo
        delete park.dataset.cut
        hudLay = -1
      }
    },
    setHud(view) {
      // 项目面板刚打开：停走、收摇杆、退指针锁定（宿主自己的弹层在各自 open* 里已做）
      const panelNow = mldKeys.panelOpen()
      if (panelNow && !panelWas) {
        h.release()
        resetStick()
        lookId = null
        if (document.pointerLockElement === layer) document.exitPointerLock()
      }
      if (panelNow !== panelWas) setHidden(keys, panelNow) // 面板开着：底栏键全被面板吞，整条收起（面板自带关闭）
      panelWas = panelNow
      const st = view.stamps
      const fl = view.flow ?? null
      const key = `${view.zone}|${view.zoneEn}|${view.clock}|${view.night}|${view.prompt ?? ''}|${st ? `${st.got}/${st.total}` : ''}|${view.photo ? 1 : 0}${view.cut ? 1 : 0}|${view.act ?? ''}|${fl ? `${fl.act ?? '-'}/${fl.cam ?? '-'}/${fl.free ? 1 : 0}` : ''}|${view.steer ?? ''}|${view.keys ? `1:${view.keys.map(x => `${x.k}:${x.label}`).join(',')}` : ''}`
      if (key === lastHud) return
      lastHud = key
      setKeys(view.keys ?? null)
      setZoneName(zoneName, view.zone)
      setText(zoneEn, view.zoneEn)
      setText(zoneClock, view.clock)
      zone.dataset.night = view.night ? '1' : '0'
      setHidden(zoneStamps, !st || st.got <= 0)
      if (st && st.got > 0) setText(zoneStamps, `印 ${st.got}/${st.total}`)
      photoOn = !!view.photo
      if (photoOn) park.dataset.photo = '1'
      else delete park.dataset.photo
      if (view.cut) park.dataset.cut = '1'
      else delete park.dataset.cut
      // 模态项目面板开着（如镭射战报）：F 归面板，世界互动提示一起收，免得两个 F
      setHidden(prompt, !view.prompt || panelNow)
      // 乘坐流程里 F 没事可做（被动排队信息、乘坐中只看视角提示）：提示条不放 F 键帽，触屏互动键藏起
      setHidden(promptKey, fl !== null && view.act === null)
      setHidden(actBtn, !view.prompt || panelNow || (fl !== null && view.act === null))
      if (view.prompt) setText(promptText, view.prompt)
      setText(actBtn, view.act ?? '乘车')
      // 乘坐流程：角色按脚本走，摇杆 / 跑键藏起；乘坐 / 停稳才出视角匾。插件要轴（steer）时摇杆留着给它（flow = steer），只藏跑键
      const steer = fl ? view.steer ?? null : null
      setText(walkLabel, steer ?? '行走')
      setHidden(runBtn, steer !== null)
      const mode = steer ? 'steer' : '1'
      // 自由排队 / 上座点前（fl.free）：人自己走，摇杆 / 跑键不藏
      const scripted = fl !== null && !fl.free
      if (scripted && park.dataset.flow !== mode) {
        park.dataset.flow = mode
        resetStick()
        if (running) {
          running = false
          runBtn.setAttribute('aria-pressed', 'false')
          h.run(false)
        }
      } else if (!scripted && park.dataset.flow) delete park.dataset.flow
      setHidden(camPlaque, !fl?.cam)
      orbitBtn.setAttribute('aria-pressed', fl?.cam === 'orbit' ? 'true' : 'false')
      // 摇杆 / 跑键 / 视角匾显隐变了才重算占位（整数位码比较，不分配）
      const lay = (park.dataset.flow === '1' ? 1 : park.dataset.flow === 'steer' ? 2 : 0) | (photoOn ? 4 : 0) | (runBtn.hidden ? 8 : 0) | (camPlaque.hidden ? 0 : 16)
      if (lay !== hudLay) {
        hudLay = lay
        relayoutTouch()
      }
    },
    openSheet,
    setMap(next) {
      if (next === painter) return
      if (!next) openAtlas(false)
      painter?.dispose()
      painter = next
      mapPose = null
      miniKey = ''
      setHidden(mapBtn, !next)
    },
    setMapPose(pose) {
      if (!painter) return
      mapPose = pose
      const now = performance.now()
      // 小地图 ≈30 fps、展开图 ≈5 fps：够跟手，又不和 3D 抢帧。
      if (now - miniAt >= 33) {
        miniAt = now
        drawMini(false)
      }
      if (atlasOpen && now - atlasAt >= 200) {
        atlasAt = now
        drawAtlas()
      }
    },
    setClockBar(view) {
      const a = view.action
      const tc = view.timeControl ?? null
      const key = `${view.clock}|${view.status}|${view.night ? 1 : 0}|${a ? `${a.kind}:${a.label}:${a.disabled ? 1 : 0}` : ''}|${tc ? `${tc.minutes}:${tc.custom ? 1 : 0}:${tc.paused ? 1 : 0}` : ''}`
      if (key === lastClockBar) return
      lastClockBar = key
      setText(clockTime, view.clock)
      setText(clockStatus, view.status)
      clockChip.dataset.night = view.night ? '1' : '0'
      const editable = Boolean(tc)
      clockChip.disabled = !editable
      clockChip.dataset.editable = editable ? '1' : '0'
      clockChip.title = editable ? '点击调控笑满天时间' : ''
      setHidden(clockCaret, !editable)
      if (!editable && timePopOpen) openTimePop(false)
      if (tc) {
        lastTimePaused = tc.paused
        setText(timePopReadout, `${view.clock}${view.status ? ` · ${view.status}` : ''}`)
        if (!timeSliderDragging) timeSlider.value = String(tc.minutes)
        setText(timePauseBtn, tc.paused ? '继续' : '暂停')
        timePauseBtn.dataset.active = tc.paused ? '1' : '0'
        timeRealBtn.dataset.active = tc.custom ? '0' : '1'
        for (const p of timePresetBtns) {
          p.btn.dataset.active = tc.custom && Math.abs(tc.minutes - p.min) <= 10 ? '1' : '0'
        }
      }
      setHidden(nightBtn, !a)
      if (a) {
        setText(nightBtn, a.label)
        nightBtn.dataset.kind = a.kind
        nightBtn.disabled = a.disabled
        nightBtn.setAttribute('aria-label', a.label)
      }
    },
    openPostcard,
    get postcardOpen() {
      return postcardOpen
    },
    get sheetOpen() {
      return sheetOpen
    },
    get mapOpen() {
      return atlasOpen
    },
    get pointerLocked() {
      return locked
    },
    dispose() {
      parkOn = false
      for (const off of hostKeys) off()
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('orientationchange', onOrient)
      cancelAnimationFrame(orientRaf)
      clearTimeout(orientTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      document.removeEventListener('pointerlockchange', onLockChange)
      document.removeEventListener('mousemove', onMouseMove)
      if (document.pointerLockElement === layer) document.exitPointerLock()
      painter?.dispose()
      painter = null
      touchRo?.disconnect()
      touchKit.dispose()
      guide.dispose()
      ticketView.dispose()
      soundPop.dispose()
      cityRoot.remove()
      root.remove()
      styleLink?.remove()
      styleLink = null
    },
  }
}
