/**
 * IDOK-644 V1 小游戏面板（L2 · DOM）：一块「匾」+ 一条力度「签」。
 *
 * - 匾挂左上区名牌下：印（绣 / 圈）+ 名 + 一句状态（等人秒数 / 倒数大字 / 第几抛 / 剩几个圈 / 名次奖券），下面是座次或得分。
 * - 签只在套圈出手时出现，横在 F 提示条正上方：三段签柱色（近 1 / 中 2 / 远 3 分），朱砂刻度来回走。
 * - 舞龙换成「鼓点签」：同一位置，鼓点从右往左滑进朱砂印圈，落进圈那一下按 F；重拍金点；底沿一线金是全队气势，龙抬头时签框描金。
 * - 猜灯谜不走这里：谜面和引导在屏幕上沿的灯楼气泡（riddle/bubble.ts）。
 * - 合影打卡换成「快门签」（photo/cue.ts）：同一位置，3·2·1 倒数轨 + 金格「笑」+ 三格胶片，快门后盖成绩章。
 * - 匾上可带一句玩法说明（tip）：状态下面一行小字，开局前 / 第一张时讲清怎么玩。
 * - 样式只用笑满天「珐琅灯牌」令牌（--mld-*，挂在 .mld-ui 上），自带一段 <style>，dispose 一并摘掉；不碰 merryland-ui.css。
 * - 文本只在内容变化时重写；签的刻度每帧只改 transform。
 */
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { RINGTOSS } from './ringtoss/rules.ts'
import { SHUTTER_CSS, createShutterCue, type ShutterView } from './photo/cue.ts'

export interface PanelRow {
  readonly id: string
  readonly name: string
  readonly score: number | null
  readonly rank: number | null
  readonly me: boolean
}

export interface PanelView {
  readonly key: string
  readonly seal: string
  readonly title: string
  readonly status: string
  /** 倒数大字；null = 不在倒数。 */
  readonly count: number | null
  readonly rows: readonly PanelRow[]
  /** 套圈力度 0..1；null = 不显示签。 */
  readonly meter: number | null
  /** 舞龙鼓点签；缺省 / null = 不显示。 */
  readonly drum?: DrumView | null
  /** 合影快门签；缺省 / null = 不显示。 */
  readonly shutter?: ShutterView | null
  /** 玩法一句话；缺省 / null = 不显示。 */
  readonly tip?: string | null
}

export interface DrumView {
  /** 自己接下来的拍点：离现在几秒 + 重拍。 */
  readonly cues: readonly { readonly dt: number; readonly big: boolean }[]
  /** 全队气势 0..1。 */
  readonly qi: number
  readonly rising: boolean
  /** 最近一次举杆结果；at 每次 +1（同等级连着来也要再闪）。 */
  readonly grade: 'perfect' | 'good' | 'miss' | null
  readonly at: number
}

/** 鼓点签看得见多远的拍（秒）。 */
export const DRUM_AHEAD_S = 1.6
const DRUM_W = 224
const DRUM_HIT_X = 22
const DRUM_DOTS = 7

export interface GamePanel {
  set(view: PanelView | null): void
  dispose(): void
}

const STYLE_ID = 'mld-game-style'
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`
const DR = MLD_LAND_PALETTE.dream
const SEG = [DR.primary[2], DR.accent[4], DR.accent[3]].map(hex)
const GOLD = hex(MLD_LAND_PALETTE.gate.accent[1])
const CREAM = hex(MLD_LAND_PALETTE.china.primary[3])

const CSS = `
.mld-game {
  position: absolute;
  left: calc(14px + env(safe-area-inset-left));
  top: calc(88px + env(safe-area-inset-top));
  width: 200px;
  padding: 8px 10px 9px 8px;
  border-radius: var(--mld-r);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream);
  pointer-events: none;
  animation: mld-rise var(--mld-slow) var(--mld-ease) both;
}
.mld-game__head {
  display: flex;
  align-items: center;
  gap: var(--mld-s-2);
  min-height: 28px;
}
.mld-game__title {
  font: 700 var(--mld-fs-md) / 1 var(--mld-disp);
  line-height: 1;
  letter-spacing: var(--mld-track);
  white-space: nowrap;
}
.mld-game__status {
  margin-left: auto;
  padding-right: 3px;
  font: 500 var(--mld-fs-sm) / 1 var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-on-plate-2);
  white-space: nowrap;
}
.mld-game__status[data-count] {
  font: 700 26px / 1 var(--mld-num);
  color: var(--mld-bulb);
}
.mld-game__tip {
  margin: 5px 2px 0 3px;
  font-size: var(--mld-fs-sm);
  line-height: 1.35;
  color: var(--mld-mustard);
}
.mld-game__tip:empty {
  display: none;
}
.mld-game__rows {
  display: grid;
  margin: 6px 0 0 2px;
  padding: 5px 0 0;
  border-top: 1.5px dashed var(--mld-line-strong);
  list-style: none;
}
.mld-game__rows:empty {
  display: none;
}
.mld-game__row {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: center;
  height: 21px;
  padding: 0 4px 0 2px;
  font-size: var(--mld-fs-sm);
  line-height: 1;
}
.mld-game__row[data-me="1"] {
  box-shadow: inset 3px 0 var(--mld-mustard);
  color: var(--mld-bulb);
  font-weight: 600;
}
.mld-game__rank,
.mld-game__score {
  font-family: var(--mld-num);
  font-variant-numeric: tabular-nums;
  color: var(--mld-on-plate-2);
  text-align: center;
}
.mld-game__score {
  color: inherit;
}
.mld-game__name {
  overflow: hidden;
  padding-left: 4px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.mld-game-meter {
  position: absolute;
  left: 50%;
  bottom: calc(138px + env(safe-area-inset-bottom));
  width: 224px;
  height: 18px;
  border-radius: 5px;
  background: var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream), var(--mld-drop);
  transform: translateX(-50%);
  pointer-events: none;
}
.mld-game-meter__seg {
  position: absolute;
  top: 2px;
  bottom: 2px;
  display: grid;
  place-items: center;
  border-radius: 2px;
  font: 600 10px / 1 var(--mld-num);
  font-style: normal;
  color: rgba(20, 24, 26, 0.72);
}
.mld-game-meter__mark {
  position: absolute;
  inset: -4px 0;
  will-change: transform;
}
.mld-game-meter__mark::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 0;
  bottom: 0;
  width: 3px;
  border-radius: 1px;
  background: var(--mld-red);
}
.mld-game-drum {
  position: absolute;
  left: 50%;
  bottom: calc(138px + env(safe-area-inset-bottom));
  width: ${DRUM_W}px;
  height: 26px;
  overflow: hidden;
  border-radius: 6px;
  background: var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream), var(--mld-drop);
  transform: translateX(-50%);
  pointer-events: none;
}
.mld-game-drum[data-rise="1"] {
  box-shadow: inset 0 0 0 2px ${GOLD}, var(--mld-drop);
}
.mld-game-drum__hit {
  position: absolute;
  left: ${DRUM_HIT_X - 9}px;
  top: 3px;
  width: 18px;
  height: 18px;
  box-sizing: border-box;
  border: 2px solid var(--mld-red);
  border-radius: 50%;
}
.mld-game-drum__hit[data-grade="perfect"] { background: ${GOLD}; animation: mld-drum-hit 280ms var(--mld-ease) both; }
.mld-game-drum__hit[data-grade="good"] { background: ${CREAM}; animation: mld-drum-hit 280ms var(--mld-ease) both; }
.mld-game-drum__hit[data-grade="miss"] { border-color: var(--mld-on-plate-2); animation: none; }
@keyframes mld-drum-hit {
  from { transform: scale(1.35); }
  to { transform: scale(1); }
}
.mld-game-drum__dot {
  position: absolute;
  left: -5px;
  top: 8px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--mld-on-plate);
  will-change: transform;
}
.mld-game-drum__dot[data-big="1"] {
  left: -7px;
  top: 6px;
  width: 14px;
  height: 14px;
  background: ${GOLD};
}
.mld-game-drum__qi {
  position: absolute;
  left: 0;
  bottom: 0;
  width: 100%;
  height: 2px;
  background: ${GOLD};
  transform-origin: left;
  will-change: transform;
}
@media (max-width: 700px) {
  .mld-game-drum {
    bottom: calc(24px + var(--mld-h) + 10px + env(safe-area-inset-bottom));
  }
  .mld-game-meter {
    bottom: calc(24px + var(--mld-h) + 10px + env(safe-area-inset-bottom));
  }
}
@media (max-height: 480px) {
  .mld-game {
    top: calc(64px + env(safe-area-inset-top));
    width: 176px;
  }
  .mld-game__row {
    height: 18px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .mld-game,
  .mld-game-drum__hit[data-grade] {
    animation: none;
  }
}
${SHUTTER_CSS(GOLD, CREAM)}`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** 挂点：园区 HUD（.mld-ui .mld-park）；不在浏览器 / 没有 HUD 时返回空实现。 */
export function createGamePanel(host?: HTMLElement | null): GamePanel {
  if (typeof document === 'undefined') return { set() {}, dispose() {} }
  const mount = (): HTMLElement | null => host ?? document.querySelector<HTMLElement>('.mld-ui .mld-park')
  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = el('style', '')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  const box = el('div', 'mld-game')
  box.setAttribute('role', 'group')
  const head = el('div', 'mld-game__head')
  const seal = el('span', 'mld-seal')
  const title = el('b', 'mld-game__title')
  const status = el('span', 'mld-game__status')
  head.append(seal, title, status)
  const tip = el('p', 'mld-game__tip')
  const rows = el('ol', 'mld-game__rows')
  box.append(head, tip, rows)
  const shutter = createShutterCue()

  const meter = el('div', 'mld-game-meter')
  meter.setAttribute('aria-hidden', 'true')
  RINGTOSS.posts.forEach((p, i) => {
    const s = el('i', 'mld-game-meter__seg', String(p.points))
    s.style.left = `${p.lo * 100}%`
    s.style.width = `${(p.hi - p.lo) * 100}%`
    s.style.background = SEG[i]
    meter.append(s)
  })
  const mark = el('span', 'mld-game-meter__mark')
  meter.append(mark)

  const drum = el('div', 'mld-game-drum')
  drum.setAttribute('aria-hidden', 'true')
  const hit = el('span', 'mld-game-drum__hit')
  const dots = Array.from({ length: DRUM_DOTS }, () => el('i', 'mld-game-drum__dot'))
  const qiBar = el('span', 'mld-game-drum__qi')
  drum.append(hit, ...dots, qiBar)
  let drumAt = -1
  let drumQi = -1
  let drumRise = false
  const setDrum = (root: HTMLElement, d: DrumView | null | undefined) => {
    if (!d) {
      drum.remove()
      drumAt = -1
      drumQi = -1
      return
    }
    if (drum.parentElement !== root) root.append(drum)
    const span = DRUM_W - DRUM_HIT_X - 8
    dots.forEach((dot, i) => {
      const c = d.cues[i]
      if (!c || c.dt < -0.12) {
        dot.style.display = 'none'
        return
      }
      dot.style.display = ''
      if ((dot.dataset.big === '1') !== c.big) dot.dataset.big = c.big ? '1' : ''
      dot.style.transform = `translateX(${(DRUM_HIT_X + (c.dt / DRUM_AHEAD_S) * span).toFixed(1)}px)`
    })
    if (d.at !== drumAt) {
      drumAt = d.at
      if (d.grade) {
        delete hit.dataset.grade
        void hit.offsetWidth
        hit.dataset.grade = d.grade
      } else delete hit.dataset.grade
    }
    const q = Math.round(d.qi * 100) / 100
    if (q !== drumQi) {
      drumQi = q
      qiBar.style.transform = `scaleX(${q})`
    }
    if (d.rising !== drumRise) {
      drumRise = d.rising
      drum.dataset.rise = d.rising ? '1' : ''
    }
  }

  let last = ''
  let lastP = -1

  const render = (v: PanelView) => {
    box.dataset.key = v.key
    box.setAttribute('aria-label', v.title)
    seal.textContent = v.seal
    title.textContent = v.title
    tip.textContent = v.tip ?? ''
    if (v.count !== null) {
      status.dataset.count = '1'
      status.textContent = String(v.count)
    } else {
      delete status.dataset.count
      status.textContent = v.status
    }
    const scored = v.rows.some(r => r.score !== null)
    rows.replaceChildren(
      ...v.rows.map((r, i) => {
        const li = el('li', 'mld-game__row')
        if (r.me) li.dataset.me = '1'
        li.dataset.id = r.id
        li.append(
          el('span', 'mld-game__rank', scored ? String(r.rank ?? i + 1) : ''),
          el('span', 'mld-game__name', r.name),
          el('span', 'mld-game__score', r.score === null ? '' : String(r.score)),
        )
        return li
      }),
    )
  }

  return {
    set(v) {
      const root = mount()
      if (!v || !root) {
        box.remove()
        meter.remove()
        setDrum(document.body, null)
        shutter.set(null, null)
        last = ''
        lastP = -1
        return
      }
      if (box.parentElement !== root) root.append(box)
      const key = `${v.key}|${v.seal}|${v.title}|${v.status}|${v.count}|${v.tip ?? ''}|${v.rows.map(r => `${r.id}:${r.name}:${r.score}:${r.rank}:${r.me ? 1 : 0}`).join(',')}`
      if (key !== last) {
        last = key
        render(v)
      }
      if (v.meter === null) {
        meter.remove()
        lastP = -1
      } else {
        if (meter.parentElement !== root) root.append(meter)
        const p = Math.round(Math.min(1, Math.max(0, v.meter)) * 1000) / 1000
        if (p !== lastP) {
          lastP = p
          mark.style.transform = `translateX(${p * 100}%)`
        }
      }
      setDrum(root, v.drum)
      shutter.set(root, v.shutter)
    },
    dispose() {
      box.remove()
      meter.remove()
      drum.remove()
      shutter.dispose()
      if (ownStyle) style?.remove()
    },
  }
}
