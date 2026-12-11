/**
 * 猜灯谜「灯楼气泡」（L2 · DOM）：灯楼在说话，谜面大字放在屏幕上沿，手机横屏也看得清。
 *
 * - 宣纸底 + 墨蓝描边 + 一道朱砂细框（同灯楼卷轴），底下尾巴跟着灯楼在屏幕上的横向位置走（有相机时；灯楼在身后就居中）。
 * - 谜目朱砂小签骑在上沿正中；谜面按逗号分句不断字；三盏灯的答案做成小宫灯签，排列同站在起步台望灯楼时的左右（一号灯在右）。
 * - 最底一句「下一步做什么」：要动时朱红 + 箭头（招呼上前 / 跑到灯下 / 按 F 挂签），等着时墨灰；触屏经 touchSay 改成「点互动键」。
 * - 作答时间是底沿一道金线，后三成转朱砂。
 * - 文案由 say.ts 算好（纯逻辑）；本文件只画。挂在 .mld-ui .mld-park，自带 <style>，dispose 摘掉。
 */
import type * as THREE from 'three'
import {Vector3} from 'three'
import {MLD_LAND_PALETTE} from '../../../style/palette.ts'
import {touchSay, touchSayOn} from '../../../../touch/say.ts'
import type {RiddleSay} from './say.ts'

const STYLE_ID = 'mld-rbub-style'
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`
const GOLD = hex(MLD_LAND_PALETTE.gate.accent[1])
const NUMERALS = ['一', '二', '三'] as const
/** 尾巴离气泡左右边最近多少 px。 */
const TAIL_PAD = 30

const CSS = `
.mld-rbub {
  --rb-paper: var(--mld-cream-hi);
  position: absolute;
  top: calc(64px + env(safe-area-inset-top));
  left: 0;
  right: 0;
  box-sizing: border-box;
  /* 两侧各让出左上计分匾（约 232 px）的宽度，窄窗也不压它 */
  width: clamp(300px, calc(100vw - 480px), 600px);
  margin: 0 auto;
  padding: 12px 20px 13px;
  border-radius: 14px;
  background: var(--rb-paper);
  box-shadow:
    inset 0 0 0 2.5px var(--mld-navy),
    inset 0 0 0 6px var(--rb-paper),
    inset 0 0 0 7px rgba(207, 58, 43, 0.5),
    0 4px 0 var(--mld-navy-d),
    0 16px 32px rgba(16, 25, 52, 0.26);
  color: var(--mld-navy);
  pointer-events: none;
  animation: mld-rbub-in 260ms var(--mld-ease) both;
}
.mld-rbub[data-pop="1"] {
  animation: mld-rbub-pop 240ms var(--mld-ease) both;
}
@keyframes mld-rbub-in {
  from { opacity: 0; transform: translateY(-6px) scale(0.98); }
  to { opacity: 1; transform: none; }
}
@keyframes mld-rbub-pop {
  from { transform: scale(0.97); }
  to { transform: none; }
}
.mld-rbub__tail {
  position: absolute;
  fill: var(--rb-paper);
  bottom: -13px;
  left: 0;
  width: 26px;
  height: 15px;
  overflow: visible;
  will-change: transform;
}
.mld-rbub__tail path {
  stroke: var(--mld-navy);
  stroke-width: 2.5;
  stroke-linejoin: round;
}
.mld-rbub__opts[hidden] {
  display: none;
}
/* 谜目：朱砂小签骑在气泡上沿正中。 */
.mld-rbub__kind {
  position: absolute;
  top: -11px;
  left: 50%;
  padding: 5px 10px 4px;
  border-radius: 3px;
  background: var(--mld-red);
  color: var(--mld-cream);
  font: 700 13px / 1 var(--mld-disp);
  letter-spacing: 0.14em;
  white-space: nowrap;
  box-shadow: inset 0 0 0 1px rgba(247, 237, 213, 0.5), 0 2px 0 var(--mld-red-d);
  transform: translateX(-50%);
}
.mld-rbub__kind:empty {
  display: none;
}
.mld-rbub[data-mode="riddle"] {
  padding-top: 18px;
}
.mld-rbub__q {
  margin: 0;
  font: 700 28px / 1.34 var(--mld-disp);
  letter-spacing: 0.06em;
  text-align: center;
  text-wrap: balance;
}
.mld-rbub__q span {
  display: inline-block;
  white-space: nowrap;
}
.mld-rbub[data-mode="say"] .mld-rbub__q {
  font-size: 24px;
}
.mld-rbub__opts {
  display: flex;
  flex-direction: row-reverse;
  gap: 8px;
  margin-top: 10px;
}
.mld-rbub__opt {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 44px;
  padding: 0 8px;
  border-radius: 8px;
  background: var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px var(--mld-line-strong), 0 2px 0 var(--mld-navy-d);
  color: var(--mld-cream);
  font: 700 19px / 1 var(--mld-disp);
  letter-spacing: 0.04em;
  white-space: nowrap;
  transition:
    background var(--mld-fast) var(--mld-ease),
    opacity var(--mld-fast) var(--mld-ease),
    box-shadow var(--mld-fast) var(--mld-ease),
    transform var(--mld-fast) var(--mld-ease);
}
.mld-rbub__opt b {
  overflow: hidden;
  text-overflow: ellipsis;
}
.mld-rbub__lamp {
  position: relative;
  flex: none;
  width: 22px;
  height: 20px;
  border-radius: 50% / 46%;
  background: radial-gradient(circle at 38% 34%, var(--mld-red-hi), var(--mld-red) 58%, var(--mld-red-d));
  color: var(--mld-cream);
  font: 700 11px / 20px var(--mld-disp);
  font-style: normal;
  text-align: center;
}
.mld-rbub__lamp::before,
.mld-rbub__lamp::after {
  content: "";
  position: absolute;
  left: 6px;
  width: 10px;
  height: 3px;
  border-radius: 1px;
  background: ${GOLD};
}
.mld-rbub__lamp::before { top: -2px; }
.mld-rbub__lamp::after { bottom: -2px; }
.mld-rbub__opt[data-near] {
  background: var(--mld-plate-hi);
  box-shadow:
    inset 0 0 0 2.5px var(--mld-bulb),
    0 0 0 3px rgba(255, 214, 120, 0.5),
    0 0 16px 3px rgba(255, 200, 90, 0.55),
    0 2px 0 var(--mld-navy-d);
  transform: translateY(-2px);
}
.mld-rbub__opt[data-near] .mld-rbub__lamp {
  box-shadow: 0 0 10px 3px rgba(255, 170, 70, 0.75);
}
.mld-rbub__opt[data-pick] {
  background: var(--mld-red);
  box-shadow: inset 0 0 0 1.5px rgba(247, 237, 213, 0.6), 0 2px 0 var(--mld-red-d);
}
.mld-rbub__opt[data-pick] .mld-rbub__lamp {
  background: var(--mld-cream);
  color: var(--mld-red);
}
.mld-rbub__opt[data-right] {
  background: ${GOLD};
  box-shadow: inset 0 0 0 2px var(--mld-navy), 0 2px 0 var(--mld-navy-d);
  color: var(--mld-navy);
}
.mld-rbub__opt[data-wrong] {
  opacity: 0.36;
}
.mld-rbub__tip {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin: 9px 0 0;
  font: 600 15px / 1.3 var(--mld-disp);
  letter-spacing: 0.06em;
  color: var(--mld-navy-soft);
}
.mld-rbub__tip[data-tone="go"] {
  color: var(--mld-red);
  font-weight: 700;
}
.mld-rbub__tip[data-tone="go"]::before {
  content: "";
  flex: none;
  width: 7px;
  height: 7px;
  border: solid currentColor;
  border-width: 0 2.5px 2.5px 0;
  transform: rotate(-45deg);
  animation: mld-rbub-nudge 1.1s var(--mld-ease) infinite;
}
.mld-rbub__tip[data-tone="ok"] {
  color: var(--mld-teal);
  font-weight: 700;
}
@keyframes mld-rbub-nudge {
  0%, 100% { translate: 0 0; }
  50% { translate: 3px 0; }
}
.mld-rbub__time {
  position: absolute;
  left: 22px;
  right: 22px;
  bottom: 8px;
  height: 2.5px;
  border-radius: 2px;
  background: ${GOLD};
  transform-origin: center;
  will-change: transform;
}
.mld-rbub__time[hidden] {
  display: none;
}
.mld-rbub__time[data-low="1"] {
  background: var(--mld-red);
}
.mld-park[data-photo="1"] .mld-rbub,
.mld-park[data-cut="1"] .mld-rbub {
  display: none;
}
@media (max-height: 480px) {
  .mld-rbub {
    top: calc(50px + env(safe-area-inset-top));
    /* 手机横屏：左上计分匾到 ~207 px，两侧各让 216 px */
    width: clamp(260px, calc(100vw - 432px), 500px);
    padding: 8px 14px 10px;
    border-radius: 12px;
  }
  .mld-rbub__kind {
    top: -10px;
    padding: 4px 8px 3px;
    font-size: 12px;
  }
  .mld-rbub[data-mode="riddle"] {
    padding-top: 13px;
  }
  .mld-rbub__q {
    font-size: 21px;
    line-height: 1.3;
  }
  .mld-rbub[data-mode="say"] .mld-rbub__q {
    font-size: 19px;
  }
  .mld-rbub__opts {
    gap: 6px;
    margin-top: 7px;
  }
  .mld-rbub__opt {
    height: 34px;
    gap: 6px;
    font-size: 16px;
  }
  .mld-rbub__lamp {
    width: 19px;
    height: 17px;
    font-size: 10px;
    line-height: 17px;
  }
  .mld-rbub__lamp::before,
  .mld-rbub__lamp::after {
    left: 5px;
    width: 9px;
  }
  .mld-rbub__tip {
    margin-top: 6px;
    font-size: 13px;
  }
  .mld-rbub__time {
    bottom: 5px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .mld-rbub,
  .mld-rbub[data-pop="1"],
  .mld-rbub__tip[data-tone="go"]::before {
    animation: none;
  }
}
`

export interface RiddleBubble {
  /** 每帧：说什么（null = 收起）；尾巴要指的世界点（灯楼顶）。 */
  set(say: RiddleSay | null, aim?: {readonly x: number; readonly y: number; readonly z: number} | null): void
  dispose(): void
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** 谜面按中文逗号分句（逗号留在句尾），每句不断开。 */
export function sayClauses(q: string): string[] {
  return q.split(/(?<=[，,！!])/).filter(Boolean)
}

/** 挂点：园区 HUD（.mld-ui .mld-park）；不在浏览器时返回空实现。camera：尾巴跟灯楼用，没有就居中。 */
export function createRiddleBubble(camera?: THREE.Camera | null, host?: HTMLElement | null): RiddleBubble {
  if (typeof document === 'undefined') return {set() {}, dispose() {}}
  const mount = (): HTMLElement | null => host ?? document.querySelector<HTMLElement>('.mld-ui .mld-park')
  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = el('style', '')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  const box = el('div', 'mld-rbub')
  box.setAttribute('role', 'status')
  box.setAttribute('aria-live', 'polite')
  const kind = el('span', 'mld-rbub__kind')
  const q = el('p', 'mld-rbub__q')
  const opts = el('div', 'mld-rbub__opts')
  const chips = NUMERALS.map(n => {
    const o = el('span', 'mld-rbub__opt')
    o.append(el('i', 'mld-rbub__lamp', n), el('b', ''))
    return o
  })
  opts.append(...chips)
  const tip = el('p', 'mld-rbub__tip')
  const time = el('span', 'mld-rbub__time')
  const NS = 'http://www.w3.org/2000/svg'
  const tail = document.createElementNS(NS, 'svg')
  tail.setAttribute('class', 'mld-rbub__tail')
  tail.setAttribute('viewBox', '0 0 26 15')
  tail.setAttribute('aria-hidden', 'true')
  // 先一块纸色盖住气泡底边那段描边，再画两条斜边（不闭合，顶边不描）。
  const cover = document.createElementNS(NS, 'rect')
  cover.setAttribute('x', '2.5')
  cover.setAttribute('y', '-6')
  cover.setAttribute('width', '21')
  cover.setAttribute('height', '8.5')
  const tri = document.createElementNS(NS, 'path')
  tri.setAttribute('d', 'M1.5 0.5 L13 13.5 L24.5 0.5')
  tail.append(cover, tri)
  box.append(kind, q, opts, tip, time, tail)

  let lastKey = ''
  let lastQ = ''
  let lastTime = Number.NaN
  let lastTail = Number.NaN
  const v3 = new Vector3()

  const render = (s: RiddleSay) => {
    const opening = !box.isConnected
    box.dataset.mode = s.opts ? 'riddle' : 'say'
    kind.textContent = s.kind ?? ''
    if (s.big !== lastQ) {
      lastQ = s.big
      q.replaceChildren(...sayClauses(s.big).map(c => el('span', '', c)))
      if (!opening) {
        delete box.dataset.pop
        void box.offsetWidth
        box.dataset.pop = '1'
      }
    }
    opts.hidden = !s.opts
    chips.forEach((o, i) => {
      ;(o.lastChild as HTMLElement).textContent = s.opts?.[i] ?? ''
      const flag = (k: string, on: boolean) => o.toggleAttribute(`data-${k}`, on)
      flag('near', s.answer < 0 && s.pick < 0 && s.near === i)
      flag('pick', s.answer < 0 && s.pick === i)
      flag('right', s.answer === i)
      flag('wrong', s.answer >= 0 && s.answer !== i)
    })
    tip.textContent = touchSay(s.tip)
    tip.dataset.tone = s.tone
    box.setAttribute(
      'aria-label',
      s.opts ? `${s.big}（${s.kind}）· ${tip.textContent}` : `${s.big} · ${tip.textContent}`,
    )
  }

  /** 气泡在屏幕上的左沿 / 宽：内容变了或窗口变了才重量（不每帧读布局）。 */
  let geo: {left: number; w: number} | null = null
  const onResize = () => {
    geo = null
  }
  window.addEventListener('resize', onResize)
  const placeTail = (aim: {readonly x: number; readonly y: number; readonly z: number} | null | undefined) => {
    if (!geo) {
      // offsetLeft 不吃入场动画的 transform
      const p = box.offsetParent as HTMLElement | null
      geo = {left: box.offsetLeft + (p ? p.getBoundingClientRect().left : 0), w: box.offsetWidth}
    }
    const {left, w} = geo
    if (!w) return
    let x = w / 2
    if (camera && aim) {
      v3.set(aim.x, aim.y, aim.z).project(camera)
      // z > 1：灯楼在镜头身后，尾巴居中
      if (v3.z <= 1) x = Math.min(w - TAIL_PAD, Math.max(TAIL_PAD, ((v3.x + 1) / 2) * window.innerWidth - left))
    }
    const px = Math.round(x - 13)
    if (px !== lastTail) {
      lastTail = px
      tail.style.transform = `translateX(${px}px)`
    }
  }

  return {
    set(s, aim) {
      const root = mount()
      if (!s || !root) {
        if (box.isConnected) box.remove()
        lastKey = ''
        lastQ = ''
        lastTime = Number.NaN
        lastTail = Number.NaN
        delete box.dataset.pop
        return
      }
      const key = `${s.big}|${s.kind}|${s.opts?.join(',')}|${s.pick}|${s.near}|${s.answer}|${s.tip}|${s.tone}|${s.round}|${touchSayOn() ? 1 : 0}`
      if (key !== lastKey) {
        lastKey = key
        render(s)
        geo = null
      }
      if (box.parentElement !== root) {
        root.append(box)
        geo = null
      }
      const t = s.left === null ? -1 : Math.round(s.left * 200) / 200
      if (t !== lastTime) {
        lastTime = t
        time.hidden = t < 0
        if (t >= 0) {
          time.style.transform = `scaleX(${t})`
          if ((time.dataset.low === '1') !== t < 0.3) time.dataset.low = t < 0.3 ? '1' : ''
        }
      }
      placeTail(aim)
    },
    dispose() {
      window.removeEventListener('resize', onResize)
      box.remove()
      if (ownStyle) style?.remove()
    },
  }
}
