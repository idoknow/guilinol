/**
 * Pure oxygen meter view-model & zero-churn DOM binder (IDOK-951).
 *
 * Mirrors `web/src/combat/stamina-hud.ts`:
 * - Zero CSS import & zero Three.js in the pure helpers so Node tests run directly.
 * - Read-compare-write: 0 DOM writes when nothing changes.
 * - Mounts inside `.cb-vitals` (inheriting all desktop & mobile HUD avoidance boxes)
 *   and also drives the lightweight `.swim-underwater` screen tint veil when camera is submerged.
 */

import {DEFAULT_SWIM_CONFIG, type OxygenSnapshot, type OxygenTone} from './types'

export const WALK_SWIM_OXYGEN_EVENT = 'walk:swim-oxygen'

export interface OxygenMeterView {
  readonly fill: string
  readonly max: string
  readonly now: string
  readonly text: string
  readonly tone: OxygenTone
  readonly draining: '0' | '1'
  readonly recovering: '0' | '1'
  readonly exhausted: '0' | '1'
  readonly emergency: '0' | '1'
  readonly visible: boolean
}

type AttrKey = Exclude<keyof OxygenMeterView, 'fill' | 'visible'>

const ATTRS: ReadonlyArray<readonly [AttrKey, string]> = [
  ['max', 'aria-valuemax'],
  ['now', 'aria-valuenow'],
  ['text', 'aria-valuetext'],
  ['tone', 'data-oxygen-tone'],
  ['draining', 'data-oxygen-draining'],
  ['recovering', 'data-oxygen-recovering'],
  ['exhausted', 'data-oxygen-exhausted'],
  ['emergency', 'data-oxygen-emergency'],
]

const TONE_LABELS: Record<OxygenTone, string> = {
  full: '氧气充沛',
  normal: '水下屏息',
  low: '氧气偏低',
  critical: '氧气告急',
  recovering: '换气恢复',
  exhausted: '缺氧上浮中',
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const flag = (on: boolean): '0' | '1' => (on ? '1' : '0')

export function oxygenValueText(tone: OxygenTone, nowSec: number): string {
  const label = TONE_LABELS[tone] ?? TONE_LABELS.normal
  return `${label} ${nowSec}s`
}

export function oxygenMeterView(s: OxygenSnapshot): OxygenMeterView {
  const max = Number.isFinite(s.max) && s.max > 0 ? s.max : DEFAULT_SWIM_CONFIG.oxygenMaxSec
  const value = clamp(Number.isFinite(s.value) ? s.value : max, 0, max)
  const ratio = clamp(Number.isFinite(s.ratio) ? s.ratio : value / max, 0, 1)
  const nowSec = Math.ceil(value)
  const tone: OxygenTone = s.tone in TONE_LABELS ? s.tone : 'normal'
  return {
    fill: String(Math.round(ratio * 1000) / 1000),
    max: String(max),
    now: String(nowSec),
    text: oxygenValueText(tone, nowSec),
    tone,
    draining: flag(Boolean(s.draining)),
    recovering: flag(Boolean(s.recovering)),
    exhausted: flag(Boolean(s.exhausted)),
    emergency: flag(Boolean(s.emergencySurfacing)),
    visible: Boolean(s.visible),
  }
}

export const OXYGEN_METER_FULL: OxygenMeterView = oxygenMeterView({
  value: DEFAULT_SWIM_CONFIG.oxygenMaxSec,
  max: DEFAULT_SWIM_CONFIG.oxygenMaxSec,
  ratio: 1,
  tone: 'full',
  draining: false,
  recovering: false,
  exhausted: false,
  emergencySurfacing: false,
  visible: false,
})

/**
 * Ink-jade oxygen plaque HTML following「山水印」tokens (no emojis, no slogans).
 */
export function oxygenMeterHtml(view: OxygenMeterView = OXYGEN_METER_FULL): string {
  const attrs = ATTRS.map(([key, attr]) => ` ${attr}="${view[key]}"`).join('')
  const hiddenAttr = view.visible ? '' : ' hidden'
  return (
    `<div class="swim-o2" role="meter" aria-label="氧气" aria-valuemin="0"${attrs}${hiddenAttr}>` +
    '<span class="swim-o2-label" aria-hidden="true">氧</span>' +
    '<span class="swim-o2-track"><i class="swim-o2-fill"></i></span>' +
    `<span class="swim-o2-text">${view.now}s</span>` +
    '</div>'
  )
}

export interface OxygenMeterTarget {
  hidden: boolean
  setAttribute(name: string, value: string): void
  readonly style: {setProperty(name: string, value: string): void}
  querySelector?(selector: string): {textContent: string | null} | null
}

export interface OxygenMeterBinding {
  apply(s: OxygenSnapshot): number
  readonly view: OxygenMeterView
}

export function bindOxygenMeter(
  el: OxygenMeterTarget,
  initial: OxygenMeterView = OXYGEN_METER_FULL,
): OxygenMeterBinding {
  let last = initial
  const textEl = el.querySelector?.('.swim-o2-text') ?? null
  return {
    apply(s) {
      const next = oxygenMeterView(s)
      let writes = 0
      if (next.visible !== last.visible) {
        el.hidden = !next.visible
        writes++
      }
      if (next.fill !== last.fill) {
        el.style.setProperty('--o2', next.fill)
        writes++
      }
      if (next.now !== last.now && textEl) {
        textEl.textContent = `${next.now}s`
        writes++
      }
      for (const [key, attr] of ATTRS) {
        if (next[key] !== last[key]) {
          el.setAttribute(attr, next[key])
          writes++
        }
      }
      last = next
      return writes
    },
    get view() {
      return last
    },
  }
}

export interface SwimHudHandle {
  updateOxygen(snapshot: OxygenSnapshot): void
  updateUnderwater(submergedDepth: number, tone: OxygenTone): void
  hide(): void
  dispose(): void
}

/**
 * Mounts the oxygen plaque into `.cb-vitals` (re-parenting automatically if combat HUD mounts later)
 * and manages the lightweight underwater depth veil.
 */
export function createSwimHud(): SwimHudHandle {
  const wrap = document.createElement('div')
  wrap.innerHTML = oxygenMeterHtml(OXYGEN_METER_FULL)
  const meterEl = wrap.firstElementChild as HTMLElement
  let fallbackHost: HTMLElement | null = null

  function ensureMounted(): void {
    const vitals = document.querySelector<HTMLElement>('.cb-vitals')
    if (vitals) {
      if (meterEl.parentElement !== vitals) {
        vitals.append(meterEl)
      }
      if (fallbackHost) {
        fallbackHost.remove()
        fallbackHost = null
      }
      return
    }
    if (!fallbackHost) {
      fallbackHost = document.createElement('div')
      fallbackHost.className = 'swim-vitals-fallback'
      fallbackHost.append(meterEl)
      document.body.append(fallbackHost)
    }
  }

  ensureMounted()
  const binding = bindOxygenMeter(meterEl, OXYGEN_METER_FULL)

  const veil = document.createElement('div')
  veil.className = 'swim-underwater'
  veil.hidden = true
  veil.setAttribute('aria-hidden', 'true')
  document.body.append(veil)

  let lastVeilVisible = false
  let lastVeilDepth = ''
  let lastVeilTone: OxygenTone = 'full'

  return {
    updateOxygen(snapshot: OxygenSnapshot) {
      ensureMounted()
      binding.apply(snapshot)
    },
    updateUnderwater(submergedDepth: number, tone: OxygenTone) {
      const show = submergedDepth > 0.04
      if (show !== lastVeilVisible) {
        lastVeilVisible = show
        veil.hidden = !show
      }
      if (!show) return
      const depthNorm = clamp(submergedDepth / 3.2, 0, 1)
      const alpha = (0.14 + depthNorm * 0.14).toFixed(3)
      if (alpha !== lastVeilDepth) {
        lastVeilDepth = alpha
        veil.style.setProperty('--uw-a', alpha)
      }
      if (tone !== lastVeilTone) {
        lastVeilTone = tone
        veil.dataset.o2Tone = tone
      }
    },
    hide() {
      binding.apply({
        ...OXYGEN_METER_FULL,
        value: DEFAULT_SWIM_CONFIG.oxygenMaxSec,
        max: DEFAULT_SWIM_CONFIG.oxygenMaxSec,
        ratio: 1,
        tone: 'full',
        draining: false,
        recovering: false,
        exhausted: false,
        emergencySurfacing: false,
        visible: false,
      })
      if (lastVeilVisible) {
        lastVeilVisible = false
        veil.hidden = true
      }
    },
    dispose() {
      meterEl.remove()
      fallbackHost?.remove()
      veil.remove()
    },
  }
}
