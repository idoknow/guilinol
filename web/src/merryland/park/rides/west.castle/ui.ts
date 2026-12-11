// 魔术城堡界面：只三件，全挂在笑满天园区 HUD（.mld-ui .mld-park）下，同一套 --mld-* 珐琅令牌。
//   1. 红丝绒换场幕：进门（seating）合幕 → 大厅开演开幕；散场合幕 → 出口拱门外开幕。幕中黄铜匾写本场节目 / 本场成绩。
//   2. 左上玩法签：排队 / 过闸 / 走向上座点时说清五个戏法、哪三关要你出手。
//   3. 底中操作板：字幕 + 五关成绩珠 + 当前这一关的键：
//      藏鸽 = 3–5 顶礼帽键（桌面键帽 1–5，触屏直接点）+ 倒计时条；飞牌 = 「喊停」键（F）；穿环 = 「按住上升」键（空格，触屏按住）+ 环里占比条。
// 自建 <style id="mld-west-castle-style">，dispose 全量摘除；Node 无 document 时返回 no-op。
import type { RideStage } from '../../play/ride-flow.ts'
import { MAX_HATS } from './act-dove.ts'
import { TOTAL_ITEMS, showSeconds } from './program.ts'
import type { CastleShowState } from './show.ts'
import { smooth } from './stage.ts'

export interface CastleUiView {
  /** 本机玩家在本项目的流程段；不在本项目 = 'idle'。 */
  readonly stage: RideStage
  readonly show: CastleShowState
}

export interface CastleUi {
  update(view: CastleUiView, dt: number): void
  hideAll(): void
  dispose(): void
}

export interface CastleUiActions {
  onPick(pos: number): void
  onStop(): void
  onHold(down: boolean): void
}

const STYLE_ID = 'mld-west-castle-style'
/** 合幕时长、开幕起止（本场时钟 / 散场计时，秒）。 */
const CLOSE_S = 0.45
const OPEN_AT = 0.25
const OPEN_END = 1.0
const END_FROM = showSeconds - 0.7
const END_TO = showSeconds - 0.2
const LAND_OPEN_AT = 0.25
const LAND_OPEN_END = 0.9

const HAT_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.6 16.4V6.3c0-.5.4-.8.9-.8h7c.5 0 .9.3.9.8v10.1M7.6 13.2h8.8M3.6 16.8c0 1.3 3.8 2.3 8.4 2.3s8.4-1 8.4-2.3c0-.5-.6-.9-1.6-1.2M5.2 15.6c-1 .3-1.6.7-1.6 1.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
/** 喊停：一张扑克牌被一只手掌按住。 */
const STOP_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3" width="10" height="14" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8.5 7.7c-.9-1.1-2.6-.3-2 1.1.5 1.1 2 2.2 2 2.2s1.5-1.1 2-2.2c.6-1.4-1.1-2.2-2-1.1z" fill="currentColor"/><path d="M14 21v-6.6a1.1 1.1 0 0 1 2.2 0v3.2-4.3a1.1 1.1 0 0 1 2.2 0v4.3-3.2a1.1 1.1 0 0 1 2.1 0V19c0 1.6-1.2 2.6-2.9 2.6h-1.6c-1 0-1.8-.5-2.4-1.3l-1.6-2.3a1 1 0 0 1 1.5-1.2l.5.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
/** 按住上升：一只铜环 + 向上的箭。 */
const RISE_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="16.5" rx="8" ry="2.6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 14V3.8M8 7.6l4-3.8 4 3.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'

const CSS = `
.mld-wc { position: absolute; inset: 0; pointer-events: none; }
.mld-wc [hidden] { display: none !important; }

/* ── 红丝绒换场幕 ── */
.mld-wc-curtain { position: absolute; inset: 0; z-index: 0; overflow: hidden; pointer-events: none; }
.mld-wc-curtain__half {
  position: absolute; top: 0; bottom: 0; width: 51%;
  background:
    linear-gradient(180deg, #0000 62%, rgba(24, 4, 10, 0.5)),
    repeating-linear-gradient(90deg, #5a1120 0, #7d1c2e 10px, #a3304a 21px, #8a2236 30px, #5a1120 44px);
  will-change: transform;
}
.mld-wc-curtain__half::after {
  content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 18px;
  background:
    linear-gradient(180deg, var(--mld-brass) 0 4px, #0000 4px),
    repeating-linear-gradient(90deg, #d9ad5c 0 2px, #0000 2px 5px);
  -webkit-mask: linear-gradient(180deg, #000 70%, #0000);
          mask: linear-gradient(180deg, #000 70%, #0000);
}
.mld-wc-curtain__half--l { left: 0; box-shadow: inset -26px 0 28px -14px rgba(20, 3, 8, 0.75); }
.mld-wc-curtain__half--r { right: 0; box-shadow: inset 26px 0 28px -14px rgba(20, 3, 8, 0.75); }
.mld-wc-curtain__top {
  position: absolute; left: 0; right: 0; top: 0; height: clamp(34px, 8vh, 64px);
  background:
    linear-gradient(180deg, #0000 calc(100% - 6px), var(--mld-brass) calc(100% - 6px) calc(100% - 3px), #0000 calc(100% - 3px)),
    repeating-linear-gradient(90deg, #6a1424 0, #8f2438 14px, #6a1424 28px);
  box-shadow: 0 6px 14px rgba(20, 3, 8, 0.45);
  will-change: transform;
}
.mld-wc-plate {
  position: absolute; left: 50%; top: 46%;
  display: grid; justify-items: center; gap: 6px;
  min-width: min(78vw, 300px); max-width: min(86vw, 440px);
  padding: 14px 26px 16px;
  border-radius: var(--mld-r-paper);
  background: var(--mld-cream);
  color: var(--mld-navy);
  box-shadow: inset 0 0 0 3px var(--mld-cream), inset 0 0 0 4.5px var(--mld-brass), 0 4px 0 #3a0c16, 0 18px 40px rgba(20, 3, 8, 0.5);
  -webkit-mask: var(--mld-notch); mask: var(--mld-notch);
  transform: translate(-50%, -50%);
  text-align: center;
}
.mld-wc-plate__kicker { font: 600 11px / 1 var(--mld-caps); letter-spacing: var(--mld-track-caps); color: var(--mld-red-d); }
.mld-wc-plate__title { font: 800 var(--mld-fs-xl) / 1.1 var(--mld-disp); letter-spacing: var(--mld-track-title); }
.mld-wc-plate__text { font: 500 var(--mld-fs-sm) / var(--mld-lh-tight) var(--mld-font); letter-spacing: var(--mld-track-body); color: var(--mld-navy-soft); }

/* ── 左上玩法签 ── */
.mld-wc-brief {
  position: absolute;
  left: calc(14px + env(safe-area-inset-left));
  top: calc(82px + env(safe-area-inset-top));
  display: grid; gap: 4px;
  max-width: min(62vw, 340px);
  padding: 10px 14px 11px;
  border-radius: var(--mld-r);
  background: var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream);
}
.mld-wc-brief__title { font: 700 var(--mld-fs-md) / 1.2 var(--mld-disp); letter-spacing: var(--mld-track); }
.mld-wc-brief__title b { color: var(--mld-bulb); font-weight: 700; }
.mld-wc-brief__text { font: 500 13px / 1.45 var(--mld-font); color: var(--mld-on-plate-2); }

/* ── 底中操作板 ── */
.mld-wc-dock {
  position: absolute; left: 50%; z-index: 1;
  bottom: calc(72px + env(safe-area-inset-bottom));
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  transform: translateX(-50%);
}
.mld-wc-line {
  display: flex; align-items: center; gap: 10px;
  height: 38px; max-width: calc(100vw - 32px); padding: 0 18px 0 14px;
  border-radius: var(--mld-r);
  background: var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream);
  font: 700 var(--mld-fs-md) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  white-space: nowrap;
}
.mld-wc-line__text { overflow: hidden; text-overflow: ellipsis; }
.mld-wc-line[data-tone="hit"] .mld-wc-line__text { color: var(--mld-bulb); }
.mld-wc-line[data-tone="miss"] .mld-wc-line__text { color: var(--mld-on-plate-2); }
.mld-wc-line[data-tone="gold"] { background: var(--mld-red); box-shadow: inset 0 0 0 3px var(--mld-red), inset 0 0 0 4.5px var(--mld-cream), var(--mld-drop); }
.mld-wc-pips { display: inline-flex; gap: 7px; flex: none; }
.mld-wc-pips i {
  width: 9px; height: 9px; transform: rotate(45deg);
  box-shadow: inset 0 0 0 1.5px var(--mld-line-strong);
}
.mld-wc-pips i[data-s="now"] { box-shadow: inset 0 0 0 1.5px var(--mld-bulb); }
.mld-wc-pips i[data-s="hit"] { background: var(--mld-mustard); box-shadow: none; }
.mld-wc-pips i[data-s="miss"] { background: var(--mld-navy-soft); box-shadow: none; }

.mld-wc-row { position: relative; display: flex; gap: 10px; padding-top: 8px; }
.mld-wc-btn {
  position: relative;
  display: grid; place-items: center; gap: 1px;
  height: 60px; padding: 6px 0 5px;
  border: 0; border-radius: var(--mld-r);
  background: var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream);
  font: 700 var(--mld-fs-sm) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
  user-select: none; -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: transform var(--mld-press-t) var(--mld-ease-press), background-color var(--mld-fast) var(--mld-ease);
}
.mld-wc-btn svg { width: 28px; height: 28px; }
.mld-wc-btn .mld-key { position: absolute; left: -7px; top: -7px; }
.mld-wc-btn:active, .mld-wc-btn[data-down="1"] { transform: scale(var(--mld-press-deep)); }
.mld-wc-btn:focus-visible { outline: var(--mld-focus-w) solid var(--mld-focus); outline-offset: 2px; }
.mld-wc-hat { width: 58px; }
.mld-wc-hat__n { display: none; }
.mld-wc-hat[data-picked="1"] { background: var(--mld-red); box-shadow: inset 0 0 0 3px var(--mld-red), inset 0 0 0 4.5px var(--mld-cream), var(--mld-drop); }
.mld-wc-hat[data-answer="1"] { box-shadow: inset 0 0 0 3px var(--mld-mustard), inset 0 0 0 4.5px var(--mld-cream), var(--mld-drop); color: var(--mld-bulb); }
.mld-wc-hat[data-picked="1"][data-answer="1"] { background: var(--mld-red); box-shadow: inset 0 0 0 3px var(--mld-mustard), inset 0 0 0 4.5px var(--mld-cream), var(--mld-drop); color: var(--mld-cream); }
.mld-wc-row[data-locked="1"] .mld-wc-btn { pointer-events: none; cursor: default; }
.mld-wc-row[data-locked="1"] .mld-wc-hat:not([data-picked="1"]):not([data-answer="1"]) { opacity: 0.55; }
.mld-wc-row[data-locked="1"] .mld-wc-stop { opacity: 0.55; }
.mld-wc-stop, .mld-wc-hold { width: 132px; grid-auto-flow: column; gap: 8px; }
.mld-wc-hold[data-in="1"] { box-shadow: inset 0 0 0 3px var(--mld-mustard), inset 0 0 0 4.5px var(--mld-cream), var(--mld-drop); color: var(--mld-bulb); }
.mld-wc-timer { position: absolute; left: 6px; right: 6px; top: 0; height: 4px; border-radius: 2px; background: var(--mld-line); overflow: hidden; }
.mld-wc-timer i { position: absolute; inset: 0; background: var(--mld-mustard); transform-origin: left center; will-change: transform; }
/* 穿环占比条：金 = 腰在环里的时长占比，白刻线 = 及格线 */
.mld-wc-holdbox { flex-direction: column; align-items: center; gap: 6px; }
.mld-wc-meter { position: relative; width: 132px; height: 8px; border-radius: 4px; background: var(--mld-line); overflow: hidden; }
.mld-wc-meter i { position: absolute; inset: 0; background: var(--mld-mustard); transform-origin: left center; transform: scaleX(0); will-change: transform; }
.mld-wc-meter b { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--mld-cream); }

html[data-input-mode="touch"] .mld-wc-btn .mld-key,
.mld-ui[data-touch="1"] .mld-wc-btn .mld-key { display: none; }
html[data-input-mode="touch"] .mld-wc-hat__n,
.mld-ui[data-touch="1"] .mld-wc-hat__n { display: block; }
/* 触屏：右下「环绕 / 回正」视角匾占 right 182px 起约 120px 宽，操作板整体左移让开（结果条最长约 340px），不压不贴。 */
html[data-input-mode="touch"] .mld-wc-dock,
.mld-ui[data-touch="1"] .mld-wc-dock {
  left: clamp(180px, calc(100% - 484px - env(safe-area-inset-right)), 50%);
  bottom: calc(12px + env(safe-area-inset-bottom));
}
html[data-input-mode="touch"] .mld-wc-btn,
.mld-ui[data-touch="1"] .mld-wc-btn { height: 56px; }
html[data-input-mode="touch"] .mld-wc-hat,
.mld-ui[data-touch="1"] .mld-wc-hat { width: 54px; }

@media (max-height: 460px) {
  .mld-wc-brief { top: calc(64px + env(safe-area-inset-top)); max-width: min(46vw, 300px); padding: 8px 12px 9px; }
  .mld-wc-brief__text { font-size: 12px; }
  .mld-wc-line { height: 34px; font-size: 15px; }
  .mld-wc-plate { padding: 10px 22px 12px; }
  .mld-wc-plate__title { font-size: 24px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-wc-btn { transition: none; }
}
`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: Element, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  n.className = cls
  if (text) n.textContent = text
  parent?.appendChild(n)
  return n
}

const NOOP: CastleUi = { update() {}, hideAll() {}, dispose() {} }

/** 按键：指针按下即触发（不等抬起）；键盘回车 / 读屏点按走 click（指针点按 detail > 0，跳过）。 */
function tap(b: HTMLButtonElement, fn: () => void) {
  b.addEventListener('pointerdown', e => {
    e.preventDefault()
    e.stopPropagation()
    fn()
  })
  b.addEventListener('click', e => {
    if (e.detail === 0) fn()
  })
}

export function createCastleUi(opts: CastleUiActions): CastleUi {
  if (typeof document === 'undefined') return NOOP

  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head.append(style)
  }
  style.textContent = CSS
  const host = document.querySelector<HTMLElement>('.mld-ui .mld-park') ?? document.querySelector<HTMLElement>('.mld-ui')
  const root = el('div', host ? 'mld-wc' : 'mld-wc mld-ui')
  ;(host ?? document.body).appendChild(root)

  // 1. 换场幕
  const curtain = el('div', 'mld-wc-curtain', root)
  curtain.hidden = true
  const halfL = el('div', 'mld-wc-curtain__half mld-wc-curtain__half--l', curtain)
  const halfR = el('div', 'mld-wc-curtain__half mld-wc-curtain__half--r', curtain)
  const top = el('div', 'mld-wc-curtain__top', curtain)
  const plate = el('div', 'mld-wc-plate', curtain)
  const plateKicker = el('div', 'mld-wc-plate__kicker', plate, 'MAGIC CASTLE')
  const plateTitle = el('div', 'mld-wc-plate__title', plate, '今晚五个戏法')
  const plateText = el('div', 'mld-wc-plate__text', plate)

  // 2. 左上玩法签
  const brief = el('div', 'mld-wc-brief', root)
  brief.hidden = true
  const briefTitle = el('div', 'mld-wc-brief__title', brief)
  briefTitle.innerHTML = '魔术城堡 · <b>五个戏法</b>'
  el('div', 'mld-wc-brief__text', brief, '藏鸽 3 → 4 → 5 顶帽，有假动作；飞牌看准就喊停；悬浮按住控高穿环。每成一关得券，五关全成白鸽来道谢。')

  // 3. 底中操作板
  const dock = el('div', 'mld-wc-dock', root)
  dock.hidden = true
  const line = el('div', 'mld-wc-line', dock)
  const pips = el('span', 'mld-wc-pips', line)
  const pipEls = Array.from({ length: TOTAL_ITEMS }, () => el('i', '', pips))
  const lineText = el('span', 'mld-wc-line__text', line)

  const hats = el('div', 'mld-wc-row', dock)
  hats.hidden = true
  const timer = el('div', 'mld-wc-timer', hats)
  const timerBar = el('i', '', timer)
  const hatBtns = Array.from({ length: MAX_HATS }, (_, i) => {
    const b = el('button', 'mld-wc-btn mld-wc-hat', hats)
    b.type = 'button'
    b.setAttribute('aria-label', `押左数第 ${i + 1} 顶帽子`)
    b.innerHTML = `${HAT_SVG}<span class="mld-wc-hat__n">${i + 1}</span>`
    el('span', 'mld-key', b, String(i + 1)).setAttribute('aria-hidden', 'true')
    tap(b, () => opts.onPick(i))
    return b
  })

  const stopRow = el('div', 'mld-wc-row', dock)
  stopRow.hidden = true
  const stopBtn = el('button', 'mld-wc-btn mld-wc-stop', stopRow)
  stopBtn.type = 'button'
  stopBtn.setAttribute('aria-label', '喊停')
  stopBtn.innerHTML = `${STOP_SVG}<span>喊停</span>`
  el('span', 'mld-key', stopBtn, 'F').setAttribute('aria-hidden', 'true')
  tap(stopBtn, () => opts.onStop())

  const holdRow = el('div', 'mld-wc-row mld-wc-holdbox', dock)
  holdRow.hidden = true
  const holdBtn = el('button', 'mld-wc-btn mld-wc-hold', holdRow)
  holdBtn.type = 'button'
  holdBtn.setAttribute('aria-label', '按住让她上升，松开下落')
  holdBtn.innerHTML = `${RISE_SVG}<span>按住上升</span>`
  el('span', 'mld-key mld-key--w', holdBtn, '空格').setAttribute('aria-hidden', 'true')
  const meter = el('div', 'mld-wc-meter', holdRow)
  const meterBar = el('i', '', meter)
  const meterPass = el('b', '', meter)
  let holdPointer = -1
  const release = () => {
    if (holdPointer < 0) return
    holdPointer = -1
    delete holdBtn.dataset.down
    opts.onHold(false)
  }
  holdBtn.addEventListener('pointerdown', e => {
    e.preventDefault()
    e.stopPropagation()
    holdPointer = e.pointerId
    try {
      holdBtn.setPointerCapture(e.pointerId)
    } catch {
      // 不支持捕获：靠 pointerup / pointercancel 兜底
    }
    holdBtn.dataset.down = '1'
    opts.onHold(true)
  })
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    holdBtn.addEventListener(ev, e => {
      if (e.pointerId === holdPointer) release()
    })
  }
  holdBtn.addEventListener('contextmenu', e => e.preventDefault())

  // 状态缓存：只在变化时写 DOM。
  let prevStage: RideStage = 'idle'
  let stageT = 0
  let sinceRide = 99
  const fresh = () => ({
    curtain: -1, plate: '', brief: false, dock: false, line: '', tone: '', pips: '', mode: '', locked: '', n: -1, picks: '',
    timer: -1, meter: -1, pass: -1, inside: '',
  })
  let cur = fresh()

  const setText = (n: HTMLElement, s: string) => {
    if (n.textContent !== s) n.textContent = s
  }

  function curtainAmount(stage: RideStage, s: CastleShowState): number {
    if (stage === 'seating') return Math.min(1, stageT / CLOSE_S)
    if (stage === 'ride') {
      const c = s.clock
      if (c < OPEN_AT) return 1
      if (c < OPEN_END) return 1 - smooth((c - OPEN_AT) / (OPEN_END - OPEN_AT))
      if (c >= END_FROM) return smooth(Math.min(1, (c - END_FROM) / (END_TO - END_FROM)))
      return 0
    }
    if (sinceRide < LAND_OPEN_AT) return 1
    if (sinceRide < LAND_OPEN_END) return 1 - smooth((sinceRide - LAND_OPEN_AT) / (LAND_OPEN_END - LAND_OPEN_AT))
    return 0
  }

  function paintCurtain(c: number, s: CastleShowState, stage: RideStage) {
    const q = Math.round(c * 1000) / 1000
    if (q === cur.curtain) return
    cur.curtain = q
    curtain.hidden = q <= 0
    if (q <= 0) return
    const off = (1 - q) * 102
    halfL.style.transform = `translate3d(${-off}%,0,0)`
    halfR.style.transform = `translate3d(${off}%,0,0)`
    top.style.transform = `translate3d(0,${-(1 - q) * 100}%,0)`
    plate.style.opacity = String(Math.max(0, (q - 0.55) / 0.45))
    // 幕前匾：开演前报节目单，散场后报成绩。
    const after = stage !== 'seating' && (stage !== 'ride' || s.clock > showSeconds / 2)
    const h = s.results.filter(Boolean).length
    const key = after ? `a${h}:${s.earned}` : 'b'
    if (key !== cur.plate) {
      cur.plate = key
      if (after) {
        setText(plateKicker, 'CURTAIN CALL')
        setText(plateTitle, h === TOTAL_ITEMS ? '五关全成' : `五关成 ${h} / ${TOTAL_ITEMS}`)
        setText(plateText, s.earned > 0 ? `本场 +${s.earned} 券 · 谢谢观礼` : '谢谢观礼 · 下一场再来')
      } else {
        setText(plateKicker, 'MAGIC CASTLE')
        setText(plateTitle, '今晚五个戏法')
        setText(plateText, '空手出鸽 · 三帽藏鸽 · 飞牌喊停 · 悬浮穿环 · 大变活人')
      }
    }
  }

  function paintDock(s: CastleShowState) {
    const show = s.riding && s.act !== 'out'
    if (show !== cur.dock) {
      cur.dock = show
      dock.hidden = !show
      if (!show) release()
    }
    if (!show) return
    if (s.line !== cur.line) {
      cur.line = s.line
      setText(lineText, s.line)
    }
    const tone = s.tone ?? ''
    if (tone !== cur.tone) {
      cur.tone = tone
      if (tone) line.dataset.tone = tone
      else delete line.dataset.tone
    }
    const pipKey = s.results.map((r, i) => (r === true ? 'hit' : r === false ? 'miss' : i === s.item ? 'now' : '')).join(',')
    if (pipKey !== cur.pips) {
      cur.pips = pipKey
      pipKey.split(',').forEach((v, i) => {
        if (v) pipEls[i].dataset.s = v
        else delete pipEls[i].dataset.s
      })
    }
    if (s.mode !== cur.mode) {
      cur.mode = s.mode
      hats.hidden = s.mode !== 'hats'
      stopRow.hidden = s.mode !== 'stop'
      holdRow.hidden = s.mode !== 'hold'
      if (s.mode !== 'hold') release()
    }
    const locked = s.live ? '0' : '1'
    if (locked !== cur.locked) {
      cur.locked = locked
      hats.dataset.locked = locked
      stopRow.dataset.locked = locked
      timer.hidden = locked === '1'
    }
    if (s.mode === 'hats') {
      if (s.hats !== cur.n) {
        cur.n = s.hats
        hatBtns.forEach((b, i) => {
          b.hidden = i >= s.hats
        })
      }
      const picks = `${s.pick}:${s.answer}`
      if (picks !== cur.picks) {
        cur.picks = picks
        hatBtns.forEach((b, i) => {
          b.dataset.picked = s.pick === i ? '1' : '0'
          b.dataset.answer = s.answer === i ? '1' : '0'
        })
      }
      if (s.live) {
        const u = Math.round(Math.max(0, Math.min(1, s.left / Math.max(0.01, s.window))) * 200) / 200
        if (u !== cur.timer) {
          cur.timer = u
          timerBar.style.transform = `scaleX(${u})`
        }
      }
    } else if (s.mode === 'hold') {
      const m = Math.round(s.ratio * 200) / 200
      if (m !== cur.meter) {
        cur.meter = m
        meterBar.style.transform = `scaleX(${m})`
      }
      if (s.pass !== cur.pass) {
        cur.pass = s.pass
        meterPass.style.left = `calc(${s.pass * 100}% - 1px)`
      }
      const inside = s.inside ? '1' : '0'
      if (inside !== cur.inside) {
        cur.inside = inside
        holdBtn.dataset.in = inside
      }
    }
  }

  function hideAll() {
    release()
    curtain.hidden = true
    brief.hidden = true
    dock.hidden = true
    cur = fresh()
    prevStage = 'idle'
    stageT = 0
    sinceRide = 99
  }

  return {
    update(view, dt) {
      const { stage, show: s } = view
      if (stage !== prevStage) {
        if (prevStage === 'ride') sinceRide = 0
        prevStage = stage
        stageT = 0
      } else {
        stageT += dt
      }
      if (stage !== 'ride') sinceRide = Math.min(99, sinceRide + dt)
      paintCurtain(curtainAmount(stage, s), s, stage)
      const b = stage === 'queue' || stage === 'gate' || stage === 'load'
      if (b !== cur.brief) {
        cur.brief = b
        brief.hidden = !b
      }
      paintDock(s)
    },
    hideAll,
    dispose() {
      release()
      root.remove()
      if (!document.querySelector('.mld-wc')) document.getElementById(STYLE_ID)?.remove()
    },
  }
}
