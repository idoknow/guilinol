/**
 * 碰碰车驾驶输入 + 飘分（L1 · DOM）。
 *
 * - 坐上车才接管键：W / S / ↑ / ↓ 油门倒车，A / D / ← / → 打方向，空格 / Shift 冲刺，R 镜头回正；
 *   走 ParkPlayer.rideKeys 链（先装的流程钩子照旧往下传，dispose 时还原）。触屏摇杆读 ParkPlayer 当前摇杆。
 * - 失焦清键；任意按键 / 按下画面都给音频解锁。
 * - 飘分：「+N」从自己车头上方上浮淡出（三连撞用赭金大字），减弱动效时只淡出；自带 <style>，dispose 摘掉。
 */
import type { ParkPlayer } from '../../player.ts'

const STYLE_ID = 'mld-bump-style'
const POPS_MAX = 5

const CSS = `
.mld-bump-pop {
  position: absolute;
  transform: translate(-50%, -100%);
  font: 700 26px / 1 var(--mld-num);
  color: var(--mld-cream-hi);
  text-shadow: 1px 1px 0 var(--mld-navy-d), -1px 1px 0 var(--mld-navy-d), 1px -1px 0 var(--mld-navy-d), -1px -1px 0 var(--mld-navy-d), 0 2px 3px var(--mld-navy-d);
  pointer-events: none;
  animation: mld-bump-rise 0.8s ease-out forwards;
}
.mld-bump-pop[data-kind="combo"] { color: var(--mld-mustard); font-size: 32px; }
@keyframes mld-bump-rise { from { opacity: 1; translate: 0 0; } 45% { opacity: 1; } to { opacity: 0; translate: 0 -30px; } }
@keyframes mld-bump-fade { from { opacity: 1; } 45% { opacity: 1; } to { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .mld-bump-pop { animation-name: mld-bump-fade; }
}
`

const UP = new Set(['KeyW', 'ArrowUp'])
const DOWN = new Set(['KeyS', 'ArrowDown'])
const LEFT = new Set(['KeyA', 'ArrowLeft'])
const RIGHT = new Set(['KeyD', 'ArrowRight'])
const BOOST = new Set(['Space', 'ShiftLeft', 'ShiftRight'])

export interface Ndc {
  readonly x: number
  readonly y: number
}

export interface BumpKeys {
  /** 坐上车 = 接管驾驶键；下车松开并清键。 */
  attach(on: boolean): void
  /** 当前油门（前 +）与方向（右 +），−1..1。 */
  read(): { throttle: number; steer: number }
  /** 取一次冲刺 / 回正请求。 */
  takeBoost(): boolean
  takeRecenter(): boolean
  /** 飘分（NDC）。 */
  pop(at: Ndc, text: string, combo: boolean): void
  /** 每次按键 / 按下画面：给音频解锁用。 */
  onGesture: (() => void) | null
  dispose(): void
}

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v))

export function createBumpKeys(pl: ParkPlayer): BumpKeys {
  const held = new Set<string>()
  let on = false
  let boost = false
  let recenter = false
  const stick = pl as unknown as { stickX?: number; stickY?: number }

  const prev = pl.rideKeys
  const hook = (code: string, down: boolean): boolean => {
    if (on && (UP.has(code) || DOWN.has(code) || LEFT.has(code) || RIGHT.has(code) || BOOST.has(code) || code === 'KeyR')) {
      if (down) {
        if (BOOST.has(code) && !held.has(code)) boost = true
        if (code === 'KeyR') recenter = true
        held.add(code)
      } else held.delete(code)
      return true
    }
    return prev ? prev(code, down) : false
  }
  pl.rideKeys = hook

  const any = (s: ReadonlySet<string>) => {
    for (const c of s) if (held.has(c)) return true
    return false
  }

  const dom = typeof document !== 'undefined' && typeof window !== 'undefined'
  let style: HTMLElement | null = null
  let ownStyle = false
  const pops: HTMLElement[] = []
  const park = () => (dom ? document.querySelector<HTMLElement>('.mld-ui .mld-park') : null)
  const layer = () => (dom ? document.querySelector<HTMLElement>('.mld-ui .mld-park .mld-park__layer') : null)

  const onBlur = () => {
    held.clear()
    boost = false
  }
  const onGesture = () => api.onGesture?.()
  if (dom) {
    style = document.getElementById(STYLE_ID)
    ownStyle = !style
    if (!style) {
      style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      document.head.append(style)
    }
    window.addEventListener('blur', onBlur)
    window.addEventListener('keydown', onGesture, { capture: true, passive: true })
    window.addEventListener('pointerdown', onGesture, { capture: true, passive: true })
  }

  const api: BumpKeys = {
    attach(v) {
      if (v === on) return
      on = v
      held.clear()
      boost = false
      recenter = false
    },
    read() {
      if (!on) return { throttle: 0, steer: 0 }
      const kt = (any(UP) ? 1 : 0) - (any(DOWN) ? 1 : 0)
      const ks = (any(RIGHT) ? 1 : 0) - (any(LEFT) ? 1 : 0)
      return { throttle: clamp1(kt + (stick.stickY ?? 0)), steer: clamp1(ks + (stick.stickX ?? 0)) }
    },
    takeBoost() {
      const b = boost
      boost = false
      return on && b
    },
    takeRecenter() {
      const r = recenter
      recenter = false
      return r
    },
    pop(at, text, combo) {
      const root = park()
      if (!root) return
      const r = (layer() ?? root).getBoundingClientRect()
      const el = document.createElement('span')
      el.className = 'mld-bump-pop'
      if (combo) el.dataset.kind = 'combo'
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
    dispose() {
      api.attach(false)
      if (pl.rideKeys === hook) pl.rideKeys = prev
      if (!dom) return
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('keydown', onGesture, true)
      window.removeEventListener('pointerdown', onGesture, true)
      for (const p of pops.splice(0)) p.remove()
      if (ownStyle) style?.remove()
    },
  }
  return api
}
