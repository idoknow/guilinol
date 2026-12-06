/**
 * 水枪大战喷水输入 + 准星 / 飘分（L1 · DOM，照 shooting/input.ts 改成「按住喷」）。
 *
 * - 只在上了炮台后「上水」：鼠标在画面上移动 = 准星跟手（藏系统光标），按住左键 = 喷水，松开停；
 *   指针锁定时准星在屏幕中心。触屏按住 = 朝手指处喷，拖动 = 移准星。
 * - V2 转头：鼠标右键拖 → onLook（宿主交给玩家 look，再在炮台上夹 ±60° / ±15°）；指针锁定时宿主 ui 照常转；
 *   触屏第二指不拦，交给画面层原有的拖拽转头。
 * - 捕获阶段拦截只针对画面层（.mld-park__layer），按钮 / 地图 / 弹窗照常。
 * - 准星：朱砂圆环 + 四刻 + 中心点（--ui-seal）；喷水中圈变赭。飘分从命中处上浮淡出，减弱动效时只淡出。
 * - 自带一段 <style>，dispose 一并摘掉；不碰 merryland-ui.css / ui.ts。
 */

const STYLE_ID = 'mld-wg-style'
const POPS_MAX = 6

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
  /** 上水时右键拖的像素增量（转头）。 */
  onLook: ((dx: number, dy: number) => void) | null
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
  const pops: HTMLElement[] = []

  const park = () => document.querySelector<HTMLElement>('.mld-ui .mld-park')
  const layer = () => document.querySelector<HTMLElement>('.mld-ui .mld-park .mld-park__layer')
  const rect = () => (layer() ?? park())?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }

  let armed = false
  /** 准星在画面里的位置（px，相对画面层）；null = 中心偏下。 */
  let mouse: { x: number; y: number } | null = null
  const downs = new Set<number>()
  /** 右键拖转头的指针（−1 = 没有）与上一点。 */
  let lookId = -1
  let lookX = 0
  let lookY = 0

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

  const onDown = (e: PointerEvent) => {
    if (!onLayer(e)) return
    api.onGesture?.()
    if (!armed) return
    if (e.pointerType === 'mouse' && e.button === 2) {
      // 右键拖 = 转头（指针锁定时 ui 自己转，这里不管）
      if (locked()) return
      e.stopPropagation()
      e.preventDefault()
      lookId = e.pointerId
      lookX = e.clientX
      lookY = e.clientY
      return
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return
    // 触屏已有一指在喷：第二指交给画面层拖拽转头。
    if (e.pointerType !== 'mouse' && downs.size > 0) return
    // 按下 = 喷水，不再交给画面层做拖拽转头。
    e.stopPropagation()
    e.preventDefault()
    if (!locked()) mouse = local(e)
    downs.add(e.pointerId)
    place()
  }
  const onUp = (e: PointerEvent) => {
    if (e.pointerId === lookId && (e.pointerType !== 'mouse' || e.button === 2 || e.type === 'pointercancel')) {
      lookId = -1
      if (armed) e.stopPropagation()
      return
    }
    if (!downs.delete(e.pointerId)) return
    if (armed) e.stopPropagation()
  }
  const onMove = (e: PointerEvent) => {
    if (!armed || locked()) return
    if (e.pointerId === lookId) {
      if (!(e.buttons & 2)) lookId = -1
      else {
        const dx = e.clientX - lookX
        const dy = e.clientY - lookY
        lookX = e.clientX
        lookY = e.clientY
        if (dx || dy) api.onLook?.(dx, dy)
      }
    }
    if (e.pointerType !== 'mouse' && !downs.has(e.pointerId)) return
    if (downs.has(e.pointerId)) e.stopPropagation()
    mouse = local(e)
    place()
  }
  const onDbl = (e: MouseEvent) => {
    if (armed && onLayer(e)) e.stopPropagation()
  }

  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onUp, true)
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('dblclick', onDbl, true)

  const api: WaterInput = {
    arm(on) {
      if (on === armed) return
      armed = on
      downs.clear()
      lookId = -1
      const root = park()
      if (on) {
        mouse = null
        if (root) {
          root.dataset.watergun = '1'
          root.append(reticle)
        }
        place()
      } else {
        if (root) delete root.dataset.watergun
        reticle.remove()
        delete reticle.dataset.on
        delete reticle.dataset.stun
      }
    },
    get armed() {
      return armed
    },
    held: () => armed && downs.size > 0,
    aim: () => toNdc(here()),
    setState(on, stun) {
      if (on) reticle.dataset.on = '1'
      else delete reticle.dataset.on
      if (stun) reticle.dataset.stun = '1'
      else delete reticle.dataset.stun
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
      for (const p of pops.splice(0)) p.remove()
      if (ownStyle) style?.remove()
    },
  }
  return api
}
