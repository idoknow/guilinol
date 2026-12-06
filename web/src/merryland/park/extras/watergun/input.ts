/**
 * 水枪大战喷水输入 + 准星 / 飘分（L1 · DOM，照 shooting/input.ts 改成「按住喷」）。
 *
 * - 只在上了炮台后「上水」：鼠标在画面上移动 = 准星跟手（藏系统光标），按住左键 = 喷水，松开停；
 *   指针锁定时准星在屏幕中心。触屏按住 = 朝手指处喷，拖动 = 移准星。
 * - V2 转头：鼠标右键拖 → onLook（宿主交给玩家 look，再在炮台上夹 ±60° / ±15°）；指针锁定时宿主 ui 照常转；
 *   触屏第二指不拦，交给画面层原有的拖拽转头。
 * - V2 收尾二 触屏单指转头：上水且触屏布局时左下出一把「转头扇」（折扇匾，摇杆上方 / 横屏摇杆右侧），
 *   单指按住扇面拖 = 只转头不喷；画面上单指按住照旧 = 喷水 + 准星跟手；左手扇、右手喷可同时。
 *   触屏分流是纯逻辑 `createTouchRouter`（单测），扇面上的朱印跟着镜头转头量走（setTurn）。
 * - 鼠标左右键共用一个 pointerId：先按的键来 pointerdown，后按的键 / 先松的键只来 pointermove（规范的「和弦键」），
 *   最后一个键松开才来 pointerup。所以按 e.buttons 对齐「喷 / 转头」两路（`mouseChord`），边喷边转、松开顺序随意都不卡。
 * - 上水时画面层上的右键菜单在捕获阶段拦掉（macOS 按下即弹、Windows 松手才弹，拖到面板上松手也算）。
 * - 捕获阶段拦截只针对画面层（.mld-park__layer）和本插件的转头扇，按钮 / 地图 / 弹窗照常。
 * - 准星：朱砂圆环 + 四刻 + 中心点（--ui-seal）；喷水中圈变赭。飘分从命中处上浮淡出，减弱动效时只淡出。
 * - 自带一段 <style>（准星 / 飘分 / 转头扇），dispose 一并摘掉；不碰 merryland-ui.css。
 */

const STYLE_ID = 'mld-wg-style'
const POPS_MAX = 6
/** 右键拖完这么久内的 contextmenu 也拦（Windows 松手后才派发，可能落在面板上）。 */
const MENU_GRACE_MS = 500

/**
 * 鼠标两路状态（纯函数，单测 watergun.test.mjs）：按 buttons 位（1 = 左、2 = 右）算「喷 / 转头」此刻开不开。
 * own = 这只鼠标已在本插件手里（左或右按着）或这一下按在画面层上；没 own 的新按键不认领（按在面板上的不算）。
 * 指针锁定时右键交给宿主 ui（这里永远不转头）。
 */
export function mouseChord(buttons: number, own: boolean, locked: boolean, was: { readonly spray: boolean; readonly look: boolean }): { spray: boolean; look: boolean } {
  const l = (buttons & 1) !== 0
  const r = (buttons & 2) !== 0 && !locked
  return { spray: l && (was.spray || own), look: r && (was.look || own) }
}

/** 转头扇拖动增益（乘在触屏转头每像素弧度上）：扇面 160 px 宽，拖过一个扇宽约转 70°，±60° 一指拖得完。 */
export const FAN_GAIN = 1.5

/** 触屏按下落在哪：转头扇 / 画面层 / 别处（按钮、面板等）。 */
export type TouchOn = 'fan' | 'layer' | 'other'
/** 这一指归谁：转头 / 喷水 / 交给宿主（画面层拖拽转头或按钮）/ 吞掉（扇面已被一指占着）。 */
export type TouchRoute = 'turn' | 'spray' | 'host' | 'none'

/**
 * 触屏分流（纯逻辑，单测 watergun.test.mjs）：
 * - 扇面单指 = 转头（move 给出已乘增益的像素增量），不进喷水；扇面已有一指时再按吞掉；
 * - 画面层第一指 = 喷水 + 准星跟手（move 给 'aim'）；已有一指在喷时第二指交给宿主画面层拖拽转头（V2 旧手势不回退）；
 * - 扇面与喷水各占一指可同时（左手转、右手喷）。
 */
export interface TouchRouter {
  down(id: number, on: TouchOn, x: number, y: number): TouchRoute
  move(id: number, x: number, y: number): readonly [number, number] | 'aim' | null
  up(id: number): 'turn' | 'spray' | null
  owns(id: number): boolean
  readonly spraying: number
  readonly turning: boolean
  clear(): void
}

export function createTouchRouter(): TouchRouter {
  const spray = new Set<number>()
  // pointerId 是有符号整数（个别浏览器触屏会给负数），空位用 null 不用 −1
  let fan: number | null = null
  let fx = 0
  let fy = 0
  return {
    down(id, on, x, y) {
      if (on === 'fan') {
        if (fan !== null) return 'none'
        fan = id
        fx = x
        fy = y
        return 'turn'
      }
      if (on !== 'layer' || spray.size > 0) return 'host'
      spray.add(id)
      return 'spray'
    },
    move(id, x, y) {
      if (id === fan) {
        const d = [(x - fx) * FAN_GAIN, (y - fy) * FAN_GAIN] as const
        fx = x
        fy = y
        return d
      }
      return spray.has(id) ? 'aim' : null
    },
    up(id) {
      if (id === fan) {
        fan = null
        return 'turn'
      }
      return spray.delete(id) ? 'spray' : null
    },
    owns: id => id === fan || spray.has(id),
    get spraying() {
      return spray.size
    },
    get turning() {
      return fan !== null
    },
    clear() {
      spray.clear()
      fan = null
    },
  }
}

/**
 * 转头扇（SVG，160 × 96）：轴钉在底边正中 (80, 88)，扇面张 ±60°（= 炮台偏航范围）。
 * 外圈扇面 r 36..82 八折、深浅相间（珐琅蓝两色），内衬一道宣纸色细线（同 --mld-rule 的内双线）；
 * 轴心一段露出扇骨（铜色）；正中刻「转头」带左右两枚小折角；朱印在扇面上随镜头转头量走（偏航 = 角度，俯仰 = 半径微动）。
 */
const FAN_P = [80, 88] as const
const FAN_IN = 36
const FAN_OUT = 82
const FAN_SEAL_R = 70
const pol = (r: number, deg: number) => {
  const a = (deg * Math.PI) / 180
  return `${(FAN_P[0] + r * Math.sin(a)).toFixed(2)} ${(FAN_P[1] - r * Math.cos(a)).toFixed(2)}`
}
const sector = (r0: number, r1: number, a0: number, a1: number) =>
  `M${pol(r0, a0)}L${pol(r1, a0)}A${r1} ${r1} 0 0 1 ${pol(r1, a1)}L${pol(r0, a1)}A${r0} ${r0} 0 0 0 ${pol(r0, a0)}Z`
const FAN_SVG = (() => {
  const folds: string[] = []
  for (let i = 0; i < 8; i++) folds.push(`<path class="mld-wg-fan__fold${i % 2}" d="${sector(FAN_IN, FAN_OUT, -60 + i * 15, -45 + i * 15)}"/>`)
  const ribs: string[] = []
  for (let a = -60; a <= 60; a += 15) ribs.push(`M${pol(4, a)}L${pol(FAN_IN, a)}`)
  // 内衬线离外缘 / 两侧 4 px：两侧边按半径换算角度内收
  const ruleIn = 40
  const ruleOut = 78
  const ai = 60 - (Math.asin(4 / ruleIn) * 180) / Math.PI
  const ao = 60 - (Math.asin(4 / ruleOut) * 180) / Math.PI
  const rule = `M${pol(ruleOut, -ao)}A${ruleOut} ${ruleOut} 0 0 1 ${pol(ruleOut, ao)}L${pol(ruleIn, ai)}A${ruleIn} ${ruleIn} 0 0 0 ${pol(ruleIn, -ai)}Z`
  const s = FAN_SEAL_R
  return (
    `<svg viewBox="0 0 160 96" aria-hidden="true" focusable="false">` +
    `<path class="mld-wg-fan__guard" d="M${pol(0, 0)}L${pol(FAN_IN, -60)}A${FAN_IN} ${FAN_IN} 0 0 1 ${pol(FAN_IN, 60)}Z"/>` +
    `<path class="mld-wg-fan__ribs" d="${ribs.join('')}"/>` +
    folds.join('') +
    `<path class="mld-wg-fan__rule" d="${rule}"/>` +
    `<path class="mld-wg-fan__chev" d="M60 36.5l-4.5 4.5 4.5 4.5M100 36.5l4.5 4.5-4.5 4.5"/>` +
    `<text class="mld-wg-fan__label" x="80" y="46" text-anchor="middle">转头</text>` +
    `<g class="mld-wg-fan__seal"><rect x="${FAN_P[0] - 6.5}" y="${FAN_P[1] - s - 6.5}" width="13" height="13" rx="1.5"/>` +
    `<rect class="mld-wg-fan__seal-in" x="${FAN_P[0] - 4.5}" y="${FAN_P[1] - s - 4.5}" width="9" height="9" rx="0.5"/></g>` +
    `<circle class="mld-wg-fan__rivet" cx="${FAN_P[0]}" cy="${FAN_P[1]}" r="5"/>` +
    `<circle class="mld-wg-fan__pin" cx="${FAN_P[0]}" cy="${FAN_P[1]}" r="1.8"/>` +
    `</svg>`
  )
})()

const CSS = `
.mld-ui .mld-park[data-watergun="1"] .mld-park__layer { cursor: none; touch-action: none; }
.mld-wg-aim {
  position: absolute;
  left: 0;
  top: 0;
  width: 34px;
  height: 34px;
  margin: -17px 0 0 -17px;
  border: 2px solid var(--mld-red);
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--mld-cream-dim), inset 0 0 0 1px var(--mld-cream-dim);
  pointer-events: none;
  transition: border-color var(--mld-fast) linear, opacity var(--mld-fast) linear;
}
.mld-wg-aim::before {
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  width: 4px;
  height: 4px;
  margin: -2px 0 0 -2px;
  border-radius: 50%;
  background: var(--mld-red);
}
.mld-wg-aim::after {
  content: '';
  position: absolute;
  inset: -8px;
  background:
    linear-gradient(var(--mld-red), var(--mld-red)) 50% 0 / 2px 7px no-repeat,
    linear-gradient(var(--mld-red), var(--mld-red)) 50% 100% / 2px 7px no-repeat,
    linear-gradient(var(--mld-red), var(--mld-red)) 0 50% / 7px 2px no-repeat,
    linear-gradient(var(--mld-red), var(--mld-red)) 100% 50% / 7px 2px no-repeat;
}
.mld-wg-aim[data-on="1"] { border-color: var(--mld-mustard); }
.mld-wg-aim[data-stun="1"] { opacity: 0.35; }
.mld-wg-pop {
  position: absolute;
  transform: translate(-50%, -100%);
  font: 700 24px / 1 var(--mld-num);
  color: var(--mld-cream-hi);
  text-shadow: 1px 1px 0 var(--mld-navy-d), -1px 1px 0 var(--mld-navy-d), 1px -1px 0 var(--mld-navy-d), -1px -1px 0 var(--mld-navy-d), 0 2px 3px var(--mld-navy-d);
  pointer-events: none;
  animation: mld-wg-rise 0.8s ease-out forwards;
}
.mld-wg-pop[data-kind="loss"] { color: var(--mld-red); font-size: 20px; }
/* 转头扇：只在触屏布局上水时出现（桌面右键拖转头，不占画面）。左下摇杆上方；横屏矮屏挪到摇杆右侧。 */
.mld-wg-fan { display: none; }
.mld-ui[data-touch="1"] .mld-park[data-watergun="1"] .mld-wg-fan {
  position: absolute;
  left: calc(12px + env(safe-area-inset-left));
  bottom: calc(168px + env(safe-area-inset-bottom));
  display: block;
  width: 160px;
  height: 96px;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
}
.mld-wg-fan svg { display: block; width: 100%; height: 100%; overflow: visible; filter: drop-shadow(0 3px 0 var(--mld-navy-d)); }
.mld-wg-fan__guard { fill: var(--mld-navy-d); }
.mld-wg-fan__ribs { fill: none; stroke: var(--mld-brass); stroke-width: 1.4; stroke-linecap: round; }
.mld-wg-fan__fold0 { fill: var(--mld-navy); transition: fill var(--mld-fast) linear; }
.mld-wg-fan__fold1 { fill: var(--mld-plate-hi); transition: fill var(--mld-fast) linear; }
.mld-wg-fan__rule { fill: none; stroke: var(--mld-cream); stroke-width: 1.3; stroke-linejoin: round; }
.mld-wg-fan__chev { fill: none; stroke: var(--mld-cream-dim); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.mld-wg-fan__label { font: 700 14px / 1 var(--mld-disp); letter-spacing: 0.1em; fill: var(--mld-cream); }
.mld-wg-fan__seal rect { fill: var(--mld-red); }
.mld-wg-fan__seal .mld-wg-fan__seal-in { fill: none; stroke: var(--mld-cream); stroke-width: 1; }
.mld-wg-fan__rivet { fill: var(--mld-brass); }
.mld-wg-fan__pin { fill: var(--mld-navy-d); }
.mld-wg-fan[data-on="1"] .mld-wg-fan__fold0 { fill: var(--mld-plate-hi); }
.mld-wg-fan[data-on="1"] .mld-wg-fan__fold1 { fill: var(--mld-navy-soft); }
@media (max-height: 480px) {
  .mld-ui[data-touch="1"] .mld-park[data-watergun="1"] .mld-wg-fan {
    left: calc(140px + env(safe-area-inset-left));
    bottom: calc(14px + env(safe-area-inset-bottom));
  }
}
@keyframes mld-wg-rise { from { opacity: 1; translate: 0 0; } 45% { opacity: 1; } to { opacity: 0; translate: 0 -26px; } }
@keyframes mld-wg-fade { from { opacity: 1; } 45% { opacity: 1; } to { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .mld-wg-pop { animation-name: mld-wg-fade; }
}
`

export interface Ndc {
  readonly x: number
  readonly y: number
}

export interface WaterInput {
  /** 上水 / 收水（准星显隐、拦截开关）。 */
  arm(on: boolean): void
  readonly armed: boolean
  /** 按住中。 */
  held(): boolean
  /** 当前准星（NDC）。 */
  aim(): Ndc
  /** 准星状态：喷水中 / 被浇硬直。 */
  setState(on: boolean, stun: boolean): void
  /** 飘分（NDC）。 */
  pop(at: Ndc, text: string, loss: boolean): void
  /** 每次按下画面（含没上水时）：给音频解锁用。 */
  onGesture: (() => void) | null
  /** 镜头此刻的转头量（相对炮台基准，-1..1 = 夹限两端；偏航正 = 左转）：转头扇上的朱印跟着走。 */
  setTurn(yaw: number, pitch: number): void
  /** 上水时转头的像素增量：鼠标右键拖（touch = false）/ 触屏转头扇（touch = true，已乘 FAN_GAIN）。 */
  onLook: ((dx: number, dy: number, touch: boolean) => void) | null
  dispose(): void
}

export function createWaterInput(): WaterInput {
  const noop: WaterInput = {
    arm() {},
    armed: false,
    held: () => false,
    aim: () => ({ x: 0, y: 0 }),
    setState() {},
    pop() {},
    setTurn() {},
    onGesture: null,
    onLook: null,
    dispose() {},
  }
  if (typeof document === 'undefined' || typeof window === 'undefined') return noop

  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }
  const reticle = document.createElement('div')
  reticle.className = 'mld-wg-aim'
  reticle.setAttribute('aria-hidden', 'true')
  const fan = document.createElement('div')
  fan.className = 'mld-wg-fan'
  fan.setAttribute('role', 'slider')
  fan.setAttribute('aria-label', '炮台转头')
  fan.setAttribute('aria-orientation', 'horizontal')
  fan.setAttribute('aria-valuemin', '-60')
  fan.setAttribute('aria-valuemax', '60')
  fan.setAttribute('aria-valuenow', '0')
  fan.innerHTML = FAN_SVG
  const seal = fan.querySelector<SVGGElement>('.mld-wg-fan__seal')
  let sealKey = ''
  const pops: HTMLElement[] = []
  const touch = createTouchRouter()

  const park = () => document.querySelector<HTMLElement>('.mld-ui .mld-park')
  const layer = () => document.querySelector<HTMLElement>('.mld-ui .mld-park .mld-park__layer')
  const rect = () => (layer() ?? park())?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }

  let armed = false
  /** 准星在画面里的位置（px，相对画面层）；null = 中心偏下。 */
  let mouse: { x: number; y: number } | null = null
  /** 鼠标按住喷的指针（触屏喷水指在 touch 分流里）。 */
  const downs = new Set<number>()
  /** 右键拖转头的指针（−1 = 没有）与上一点。 */
  let lookId = -1
  let lookX = 0
  let lookY = 0
  let lookEnd = -Infinity

  const home = () => {
    const r = rect()
    return { x: r.width / 2, y: r.height * 0.55 }
  }
  const locked = () => !!document.pointerLockElement
  const here = () => (locked() ? { x: rect().width / 2, y: rect().height / 2 } : (mouse ?? home()))
  const toNdc = (p: { x: number; y: number }): Ndc => {
    const r = rect()
    return { x: (p.x / Math.max(1, r.width)) * 2 - 1, y: -((p.y / Math.max(1, r.height)) * 2 - 1) }
  }
  const place = () => {
    const p = here()
    reticle.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`
  }
  const local = (e: PointerEvent | MouseEvent) => {
    const r = rect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const onLayer = (e: Event) => {
    const l = layer()
    return !!l && e.target === l
  }
  const onFan = (e: Event) => armed && e.target instanceof Node && fan.contains(e.target)
  const fanOff = (id: number) => {
    delete fan.dataset.on
    try {
      if (fan.hasPointerCapture(id)) fan.releasePointerCapture(id)
    } catch {
      /* 指针已失效 */
    }
  }

  /** 鼠标：按 buttons 对齐喷 / 转头两路；返回这只鼠标此前或此刻是否在本插件手里。 */
  const syncMouse = (e: PointerEvent, own: boolean): boolean => {
    const id = e.pointerId
    const was = { spray: downs.has(id), look: lookId === id }
    // pointerdown 的 buttons 个别合成事件里没带上刚按的键，按 button 补上
    const b = e.type === 'pointerdown' ? e.buttons | (e.button === 0 ? 1 : e.button === 2 ? 2 : 0) : e.buttons
    const now = mouseChord(b, own, locked(), was)
    if (now.spray && !was.spray) {
      downs.add(id)
      if (!locked()) mouse = local(e)
      place()
    } else if (!now.spray && was.spray) downs.delete(id)
    if (now.look && !was.look) {
      lookId = id
      lookX = e.clientX
      lookY = e.clientY
    } else if (!now.look && was.look) {
      lookId = -1
      lookEnd = performance.now()
    }
    return was.spray || was.look || now.spray || now.look
  }

  const onDown = (e: PointerEvent) => {
    const on: TouchOn = onFan(e) ? 'fan' : onLayer(e) ? 'layer' : 'other'
    if (on === 'other') return
    api.onGesture?.()
    if (!armed) return
    if (e.pointerType === 'mouse') {
      if (on === 'layer') {
        // 左键 = 喷水；右键拖 = 转头（指针锁定时右键交给 ui，这里不管）；中键等不管
        if (e.button !== 0 && !(e.button === 2 && !locked())) return
        e.stopPropagation()
        e.preventDefault()
        syncMouse(e, true)
        return
      }
      // 触屏布局下用鼠标拖转头扇（触屏本带鼠标）：只认左键
      if (e.button !== 0) return
    } else if (on === 'layer' && downs.size > 0) return
    const r = touch.down(e.pointerId, on, e.clientX, e.clientY)
    // host：已有一指在喷，第二指交给画面层拖拽转头（V2 旧手势）；none：扇面已被占，吞掉
    if (r === 'host') return
    e.stopPropagation()
    e.preventDefault()
    if (r === 'turn') {
      fan.dataset.on = '1'
      try {
        fan.setPointerCapture(e.pointerId)
      } catch {
        /* 指针已失效 */
      }
    } else if (r === 'spray') {
      if (!locked()) mouse = local(e)
      place()
    }
  }
  const onUp = (e: PointerEvent) => {
    const id = e.pointerId
    if (e.pointerType === 'mouse' && !touch.owns(id)) {
      const had = downs.has(id) || lookId === id
      if (e.type === 'pointercancel') {
        downs.delete(id)
        if (lookId === id) {
          lookId = -1
          lookEnd = performance.now()
        }
      } else syncMouse(e, false) // 最后一个键松开才有 pointerup（buttons = 0）
      if (had && armed) e.stopPropagation()
      return
    }
    const r = touch.up(id)
    if (!r) return
    if (r === 'turn') fanOff(id)
    if (armed) e.stopPropagation()
  }
  const onMove = (e: PointerEvent) => {
    if (!armed) return
    const id = e.pointerId
    if (e.pointerType === 'mouse' && !touch.owns(id)) {
      // 和弦键：第二个键按下 / 先松的键只来 pointermove
      const had = downs.has(id) || lookId === id
      if (had) syncMouse(e, true)
      if (locked()) return
      if (lookId === id) {
        const dx = e.clientX - lookX
        const dy = e.clientY - lookY
        lookX = e.clientX
        lookY = e.clientY
        if (dx || dy) api.onLook?.(dx, dy, false)
      }
      if (had) e.stopPropagation()
      mouse = local(e)
      place()
      return
    }
    const m = touch.move(id, e.clientX, e.clientY)
    if (!m) return
    e.stopPropagation()
    if (m === 'aim') {
      if (locked()) return
      mouse = local(e)
      place()
    } else if (m[0] || m[1]) api.onLook?.(m[0], m[1], true) // 扇面增量已按触屏标定（FAN_GAIN），鼠标拖扇也按触屏走
  }
  /** 扇面丢了指针捕获却没来 pointerup（系统手势抢走等）：当松手。 */
  const onLost = (e: PointerEvent) => {
    if (touch.owns(e.pointerId) && touch.up(e.pointerId) === 'turn') delete fan.dataset.on
  }
  const onMenu = (e: MouseEvent) => {
    if (!armed || locked()) return
    if (onLayer(e) || onFan(e) || lookId >= 0 || performance.now() - lookEnd < MENU_GRACE_MS) e.preventDefault()
  }
  const onDbl = (e: MouseEvent) => {
    if (armed && (onLayer(e) || onFan(e))) e.stopPropagation()
  }

  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onUp, true)
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('dblclick', onDbl, true)
  window.addEventListener('contextmenu', onMenu, true)
  fan.addEventListener('lostpointercapture', onLost)

  const api: WaterInput = {
    arm(on) {
      if (on === armed) return
      armed = on
      downs.clear()
      touch.clear()
      lookId = -1
      delete fan.dataset.on
      const root = park()
      if (on) {
        mouse = null
        if (root) {
          root.dataset.watergun = '1'
          root.append(reticle, fan)
        }
        place()
      } else {
        if (root) delete root.dataset.watergun
        reticle.remove()
        fan.remove()
        delete reticle.dataset.on
        delete reticle.dataset.stun
      }
    },
    get armed() {
      return armed
    },
    held: () => armed && (downs.size > 0 || touch.spraying > 0),
    aim: () => toNdc(here()),
    setState(on, stun) {
      if (on) reticle.dataset.on = '1'
      else delete reticle.dataset.on
      if (stun) reticle.dataset.stun = '1'
      else delete reticle.dataset.stun
    },
    setTurn(yaw, pitch) {
      // 偏航正 = 左转；扇面上右为正，朱印往右 = 镜头往右
      const deg = Math.max(-1, Math.min(1, -yaw)) * 60
      const r = Math.max(-1, Math.min(1, pitch)) * 4
      const key = `${deg.toFixed(1)}|${r.toFixed(1)}`
      if (key === sealKey) return
      sealKey = key
      seal?.setAttribute('transform', `rotate(${deg.toFixed(1)} ${FAN_P[0]} ${FAN_P[1]}) translate(0 ${(-r).toFixed(1)})`)
      fan.setAttribute('aria-valuenow', String(Math.round(deg)))
    },
    pop(at, text, loss) {
      const root = park()
      if (!root) return
      const r = rect()
      const el = document.createElement('span')
      el.className = 'mld-wg-pop'
      if (loss) el.dataset.kind = 'loss'
      el.textContent = text
      el.style.left = `${(((at.x + 1) / 2) * r.width).toFixed(1)}px`
      el.style.top = `${(((1 - at.y) / 2) * r.height).toFixed(1)}px`
      el.setAttribute('aria-hidden', 'true')
      const drop = () => {
        el.remove()
        const i = pops.indexOf(el)
        if (i >= 0) pops.splice(i, 1)
      }
      el.addEventListener('animationend', drop, { once: true })
      window.setTimeout(drop, 1100)
      root.append(el)
      pops.push(el)
      while (pops.length > POPS_MAX) pops.shift()?.remove()
    },
    onGesture: null,
    onLook: null,
    dispose() {
      api.arm(false)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('dblclick', onDbl, true)
      window.removeEventListener('contextmenu', onMenu, true)
      fan.removeEventListener('lostpointercapture', onLost)
      for (const p of pops.splice(0)) p.remove()
      if (ownStyle) style?.remove()
    },
  }
  return api
}
