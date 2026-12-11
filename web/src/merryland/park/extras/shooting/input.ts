/**
 * 牛仔打靶馆开枪输入 + 准星 / 飘分（L1 · DOM）。
 *
 * - 只在入座开局后「上膛」：鼠标点画面 = 朝光标开枪（准星跟手、藏系统光标，按下不再拖拽转头）；
 *   指针锁定时朝屏幕中心；触屏轻点（< 12 px、< 350 ms）= 朝点的位置开枪，拖动仍是转头。
 * - 挂在园区 HUD（.mld-ui .mld-park）里，捕获阶段拦截只针对画面层（.mld-park__layer），按钮 / 地图 / 弹窗照常。
 * - 准星：朱砂圆环 + 四刻 + 中心点（山水印令牌 --ui-seal）；上膛中变淡。飘分：数字从命中处上浮淡出，减弱动效时只淡出。
 * - 自带一段 <style>，dispose 一并摘掉；不碰 merryland-ui.css / ui.ts。
 */

const STYLE_ID = 'mld-shoot-style'
const TAP_PX = 12
const TAP_MS = 350
const POPS_MAX = 6

const CSS = `
.mld-ui .mld-park[data-shooting="1"] .mld-park__layer { cursor: none; }
.mld-shoot-aim {
  position: absolute;
  left: 0;
  top: 0;
  width: 30px;
  height: 30px;
  margin: -15px 0 0 -15px;
  border: 2px solid var(--mld-red);
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--mld-cream-dim), inset 0 0 0 1px var(--mld-cream-dim);
  pointer-events: none;
  transition: opacity var(--mld-fast) linear, border-color var(--mld-fast) linear;
}
.mld-shoot-aim::before {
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
.mld-shoot-aim::after {
  content: '';
  position: absolute;
  inset: -8px;
  background:
    linear-gradient(var(--mld-red), var(--mld-red)) 50% 0 / 2px 7px no-repeat,
    linear-gradient(var(--mld-red), var(--mld-red)) 50% 100% / 2px 7px no-repeat,
    linear-gradient(var(--mld-red), var(--mld-red)) 0 50% / 7px 2px no-repeat,
    linear-gradient(var(--mld-red), var(--mld-red)) 100% 50% / 7px 2px no-repeat;
}
.mld-shoot-aim[data-cool="1"] { opacity: 0.45; }
.mld-shoot-aim[data-hit="1"] { border-color: var(--mld-mustard); }
.mld-shoot-pop {
  position: absolute;
  transform: translate(-50%, -100%);
  font: 700 24px / 1 var(--mld-num);
  color: var(--mld-cream-hi);
  text-shadow: 1px 1px 0 var(--mld-navy-d), -1px 1px 0 var(--mld-navy-d), 1px -1px 0 var(--mld-navy-d), -1px -1px 0 var(--mld-navy-d), 0 2px 3px var(--mld-navy-d);
  pointer-events: none;
  animation: mld-shoot-rise 0.75s ease-out forwards;
}
.mld-shoot-pop[data-kind="gold"] { color: var(--mld-mustard); font-size: 30px; }
@keyframes mld-shoot-rise { from { opacity: 1; translate: 0 0; } 45% { opacity: 1; } to { opacity: 0; translate: 0 -26px; } }
@keyframes mld-shoot-fade { from { opacity: 1; } 45% { opacity: 1; } to { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .mld-shoot-pop { animation-name: mld-shoot-fade; }
}
`

export interface Ndc {
  readonly x: number
  readonly y: number
}

export interface ShootInput {
  /** 上膛 / 收枪（准星显隐、拦截开关）。 */
  arm(on: boolean): void
  readonly armed: boolean
  /** 取一发待开的枪（NDC）；没有返回 null。 */
  take(): Ndc | null
  /** 当前准星（NDC）。 */
  aim(): Ndc
  /** 上膛中（准星变淡）/ 刚打中（准星变金）。 */
  setCool(on: boolean): void
  flashHit(): void
  /** 飘分（NDC）。 */
  pop(at: Ndc, text: string, gold: boolean): void
  /** 每次按下画面（含没上膛时）：给音频解锁用。 */
  onGesture: (() => void) | null
  dispose(): void
}

export function createShootInput(): ShootInput {
  const noop: ShootInput = {
    arm() {},
    armed: false,
    take: () => null,
    aim: () => ({ x: 0, y: 0 }),
    setCool() {},
    flashHit() {},
    pop() {},
    onGesture: null,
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
  reticle.className = 'mld-shoot-aim'
  reticle.setAttribute('aria-hidden', 'true')
  const pops: HTMLElement[] = []

  const park = () => document.querySelector<HTMLElement>('.mld-ui .mld-park')
  const layer = () => document.querySelector<HTMLElement>('.mld-ui .mld-park .mld-park__layer')
  const rect = () => (layer() ?? park())?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }

  let armed = false
  let queued: Ndc | null = null
  /** 准星在画面里的位置（px，相对画面层）；null = 居中。 */
  let mouse: { x: number; y: number } | null = null
  const taps = new Map<number, { x: number; y: number; t: number }>()
  let hitTimer = 0

  const centre = () => {
    const r = rect()
    return { x: r.width / 2, y: r.height / 2 }
  }
  const locked = () => !!document.pointerLockElement
  const here = () => (locked() || !mouse ? centre() : mouse)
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
    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return
      // 鼠标按下 = 开枪，不再交给画面层做拖拽转头。
      e.stopPropagation()
      e.preventDefault()
      if (!locked()) mouse = local(e)
      queued = toNdc(here())
      place()
    } else taps.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() })
  }
  const onUp = (e: PointerEvent) => {
    const s = taps.get(e.pointerId)
    if (!s) return
    taps.delete(e.pointerId)
    if (!armed) return
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < TAP_PX && performance.now() - s.t < TAP_MS) {
      mouse = local(e)
      queued = toNdc(mouse)
      place()
    }
  }
  const onCancel = (e: PointerEvent) => {
    taps.delete(e.pointerId)
  }
  const onMove = (e: PointerEvent) => {
    if (!armed || e.pointerType !== 'mouse' || locked()) return
    mouse = local(e)
    place()
  }
  const onDbl = (e: MouseEvent) => {
    // 连点两枪不该触发指针锁定。
    if (armed && onLayer(e)) e.stopPropagation()
  }

  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onCancel, true)
  window.addEventListener('pointermove', onMove, { capture: true, passive: true })
  window.addEventListener('dblclick', onDbl, true)

  const api: ShootInput = {
    arm(on) {
      if (on === armed) return
      armed = on
      queued = null
      taps.clear()
      const root = park()
      if (on) {
        mouse = null
        if (root) {
          root.dataset.shooting = '1'
          root.append(reticle)
        }
        place()
      } else {
        if (root) delete root.dataset.shooting
        reticle.remove()
        delete reticle.dataset.cool
        delete reticle.dataset.hit
      }
    },
    get armed() {
      return armed
    },
    take() {
      const q = queued
      queued = null
      return q
    },
    aim: () => toNdc(here()),
    setCool(on) {
      if (on) reticle.dataset.cool = '1'
      else delete reticle.dataset.cool
    },
    flashHit() {
      reticle.dataset.hit = '1'
      window.clearTimeout(hitTimer)
      hitTimer = window.setTimeout(() => delete reticle.dataset.hit, 140)
    },
    pop(at, text, gold) {
      const root = park()
      if (!root) return
      const r = rect()
      const el = document.createElement('span')
      el.className = 'mld-shoot-pop'
      if (gold) el.dataset.kind = 'gold'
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
      window.setTimeout(drop, 1000)
      root.append(el)
      pops.push(el)
      while (pops.length > POPS_MAX) pops.shift()?.remove()
    },
    onGesture: null,
    dispose() {
      api.arm(false)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('dblclick', onDbl, true)
      window.clearTimeout(hitTimer)
      for (const p of pops.splice(0)) p.remove()
      if (ownStyle) style?.remove()
    },
  }
  return api
}
