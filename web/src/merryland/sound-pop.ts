/**
 * 笑满天顶栏「声音」小键 + 弹层：静音开关、总音量滑条、背景音乐署名（CC BY 4.0 要求游戏内可见）。
 *
 * 与主城设置共用同一份偏好（walk/ride-sound-pref.ts：glol.rideSoundMuted / glol.masterVolume），
 * 两边任一处改动都会通过事件 / storage 同步过来。直达模式（?merryland=direct）没有 Esc 设置，声音只能在这里调。
 * 外观复用时段弹层 .mld-timepop（珐琅蓝 + 黄铜线）；样式在这里注入，不加长 merryland-ui.css。
 */
import {
  masterVolume,
  RIDE_SOUND_EVENT,
  rideSoundMuted,
  setMasterVolume,
  setRideSoundMuted,
  VOLUME_EVENT,
} from '../walk/ride-sound-pref.ts'

/** 24 网格单 path，描边 1.7（同 brand/icons.ts 规范）。 */
const ICON_ON = 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9.2a4 4 0 0 1 0 5.6M18.2 6.5a7.8 7.8 0 0 1 0 11'
const ICON_OFF = 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9.5l5 5M20.5 9.5l-5 5'

export const BGM_CREDIT = '背景音乐《Roll Up》Yubatake · OpenGameArt.org · CC\u00a0BY\u00a04.0（已转码）'

const STYLE_ID = 'mld-soundpop-style'
const CSS = `
.mld-moodbar .mld-moodbar__sound { display: inline-flex; align-items: center; justify-content: center; padding: 4px 8px; }
.mld-moodbar .mld-moodbar__sound .mld-ic { width: 17px; height: 17px; }
.mld-moodbar .mld-moodbar__sound[aria-expanded="true"] { color: var(--mld-cream-hi); background: var(--mld-fill-2); }
.mld-moodbar .mld-moodbar__sound[data-muted="1"] { color: var(--mld-brass); }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__sound::before,
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__sound::after { display: none; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar .mld-moodbar__sound { min-width: 42px; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__sound .mld-ic { width: 18px; height: 18px; }
.mld-timepop.mld-soundpop { left: 0; transform: none; width: min(300px, calc(100vw - 24px)); gap: 9px; }
.mld-soundpop__credit { margin: 0; font: 500 10.5px / 1.4 var(--mld-font); color: var(--mld-on-plate-2); opacity: 0.78; }
.mld-ui[data-touch="1"] .mld-soundpop .mld-timepop__mini { min-height: 42px; padding: 0 14px; font-size: 13px; }
.mld-ui[data-touch="1"] .mld-soundpop .mld-timepop__slider { height: 42px; }
`

function svgIcon(): {svg: SVGSVGElement; path: SVGPathElement} {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'mld-ic')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const path = document.createElementNS(ns, 'path')
  svg.append(path)
  return {svg, path}
}

export interface SoundPop {
  close(): void
  dispose(): void
}

/** 在顶栏 bar 的 before 前插一枚声音键，弹层挂到 host（园区根节点）。 */
export function mountSoundPop(bar: HTMLElement, before: Element | null, host: HTMLElement): SoundPop {
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'mld-moodbar__btn mld-moodbar__sound'
  btn.setAttribute('aria-haspopup', 'dialog')
  btn.setAttribute('aria-expanded', 'false')
  const icon = svgIcon()
  btn.append(icon.svg)
  bar.insertBefore(btn, before)

  const pop = document.createElement('div')
  pop.className = 'mld-timepop mld-soundpop'
  pop.hidden = true
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', '声音')
  const head = document.createElement('div')
  head.className = 'mld-timepop__head'
  const readout = document.createElement('strong')
  readout.className = 'mld-timepop__readout'
  const muteBtn = document.createElement('button')
  muteBtn.type = 'button'
  muteBtn.className = 'mld-timepop__mini'
  head.append(readout, muteBtn)
  const slider = document.createElement('input')
  slider.type = 'range'
  slider.className = 'mld-timepop__slider'
  slider.min = '0'
  slider.max = '100'
  slider.step = '1'
  slider.setAttribute('aria-label', '总音量')
  const credit = document.createElement('p')
  credit.className = 'mld-soundpop__credit'
  credit.textContent = BGM_CREDIT
  pop.append(head, slider, credit)
  host.append(pop)

  const render = (): void => {
    const muted = rideSoundMuted()
    const pct = Math.round(masterVolume() * 100)
    icon.path.setAttribute('d', muted || pct === 0 ? ICON_OFF : ICON_ON)
    btn.dataset.muted = muted ? '1' : '0'
    btn.setAttribute('aria-label', muted ? '声音（已静音）' : `声音（音量 ${pct}%）`)
    readout.textContent = muted ? '已静音' : `音量 ${pct}%`
    muteBtn.textContent = muted ? '取消静音' : '静音'
    muteBtn.dataset.active = muted ? '1' : '0'
    if (document.activeElement !== slider) slider.value = String(pct)
  }

  let open = false
  const place = (): void => {
    const hb = host.getBoundingClientRect()
    const bb = btn.getBoundingClientRect()
    const w = pop.offsetWidth
    const h = pop.offsetHeight
    const left = Math.max(8, Math.min(hb.width - w - 8, bb.left + bb.width / 2 - hb.left - w / 2))
    const below = bb.bottom - hb.top + 8
    // 拍照模式顶栏沉到底部：弹层改到键上方
    const top = below + h + 8 > hb.height ? bb.top - hb.top - h - 8 : below
    pop.style.left = `${left}px`
    pop.style.top = `${Math.max(8, top)}px`
  }
  const setOpen = (next: boolean): void => {
    if (open === next) return
    open = next
    pop.hidden = !next
    btn.setAttribute('aria-expanded', next ? 'true' : 'false')
    if (next) {
      render()
      place()
      if (document.pointerLockElement) document.exitPointerLock()
    }
  }

  btn.addEventListener('click', e => {
    e.stopPropagation()
    setOpen(!open)
  })
  muteBtn.addEventListener('click', () => setRideSoundMuted(!rideSoundMuted()))
  slider.addEventListener('input', () => {
    const v = Number(slider.value) / 100
    if (!Number.isFinite(v)) return
    if (v > 0 && rideSoundMuted()) setRideSoundMuted(false)
    setMasterVolume(v)
  })
  slider.addEventListener('change', () => slider.blur())
  // 弹层上的按下 / 滚轮不穿透到 3D 视角
  for (const ev of ['pointerdown', 'mousedown', 'touchstart', 'wheel'] as const) {
    pop.addEventListener(ev, e => e.stopPropagation(), {passive: true})
    btn.addEventListener(ev, e => e.stopPropagation(), {passive: true})
  }

  const onOutside = (e: Event): void => {
    if (!open) return
    const t = e.target as Node | null
    if (t && (pop.contains(t) || btn.contains(t))) return
    setOpen(false)
  }
  const onKey = (e: KeyboardEvent): void => {
    if (open && e.key === 'Escape') {
      e.stopPropagation()
      setOpen(false)
    }
  }
  const onResize = (): void => {
    if (open) place()
  }
  const onStorage = (e: StorageEvent): void => {
    if (e.key === 'glol.rideSoundMuted' || e.key === 'glol.masterVolume') render()
  }
  document.addEventListener('pointerdown', onOutside, true)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('resize', onResize)
  window.addEventListener(RIDE_SOUND_EVENT, render)
  window.addEventListener(VOLUME_EVENT, render)
  window.addEventListener('storage', onStorage)
  render()

  return {
    close: () => setOpen(false),
    dispose() {
      document.removeEventListener('pointerdown', onOutside, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', onResize)
      window.removeEventListener(RIDE_SOUND_EVENT, render)
      window.removeEventListener(VOLUME_EVENT, render)
      window.removeEventListener('storage', onStorage)
      btn.remove()
      pop.remove()
    },
  }
}
