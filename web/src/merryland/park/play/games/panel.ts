/**
 * IDOK-644 V1 小游戏面板（L2 · DOM）：一块「匾」+ 一条力度「签」。
 *
 * - 匾挂左上区名牌下：印（绣 / 圈）+ 名 + 一句状态（等人秒数 / 倒数大字 / 第几抛 / 剩几个圈 / 名次奖券），下面是座次或得分。
 * - 签只在套圈出手时出现，横在 F 提示条正上方：三段签柱色（近 1 / 中 2 / 远 3 分），朱砂刻度来回走。
 * - 样式只用「山水印」令牌（--ui-*），自带一段 <style>，dispose 一并摘掉；不碰 merryland-ui.css。
 * - 文本只在内容变化时重写；签的刻度每帧只改 transform。
 */
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { RINGTOSS } from './ringtoss/rules.ts'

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
}

export interface GamePanel {
  set(view: PanelView | null): void
  dispose(): void
}

const STYLE_ID = 'mld-game-style'
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`
const DR = MLD_LAND_PALETTE.dream
const SEG = [DR.primary[2], DR.accent[4], DR.accent[3]].map(hex)

const CSS = `
.mld-game {
  position: absolute;
  left: calc(12px + env(safe-area-inset-left));
  top: calc(60px + env(safe-area-inset-top));
  width: 188px;
  padding: 5px 5px 6px;
  border: 1px solid var(--ui-line-strong);
  border-radius: var(--ui-r-sm);
  background: var(--ui-surface-float);
  pointer-events: none;
  animation: mld-rise var(--ui-slow) var(--ui-ease) both;
}
.mld-game__head {
  display: flex;
  align-items: center;
  gap: var(--ui-s-2);
  min-height: 28px;
}
.mld-game__title {
  font-size: var(--ui-fs-md);
  font-weight: 600;
  line-height: 1;
  letter-spacing: var(--ui-track);
  white-space: nowrap;
}
.mld-game__status {
  margin-left: auto;
  padding-right: 3px;
  font: 500 var(--ui-fs-sm) / 1 var(--ui-num);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-2);
  white-space: nowrap;
}
.mld-game__status[data-count] {
  font: 600 26px / 1 var(--ui-num);
  color: var(--ui-seal);
}
.mld-game__rows {
  display: grid;
  margin: 5px 0 0;
  padding: 4px 0 0;
  border-top: 1px solid var(--ui-line);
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
  font-size: var(--ui-fs-sm);
  line-height: 1;
}
.mld-game__row[data-me="1"] {
  box-shadow: inset 2px 0 var(--ui-seal);
  font-weight: 600;
}
.mld-game__rank,
.mld-game__score {
  font-family: var(--ui-num);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-2);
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
  bottom: calc(66px + var(--ui-h) + 10px + env(safe-area-inset-bottom));
  width: 224px;
  height: 16px;
  border: 1px solid var(--ui-line-strong);
  border-radius: var(--ui-r-xs);
  background: var(--ui-surface-float);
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
  font: 600 10px / 1 var(--ui-num);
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
  background: var(--ui-seal);
}
@media (max-width: 700px) {
  .mld-game-meter {
    bottom: calc(24px + var(--ui-h) + 10px + env(safe-area-inset-bottom));
  }
}
@media (max-height: 480px) {
  .mld-game {
    top: calc(58px + env(safe-area-inset-top));
    width: 168px;
  }
  .mld-game__row {
    height: 18px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .mld-game {
    animation: none;
  }
}
`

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
  const rows = el('ol', 'mld-game__rows')
  box.append(head, rows)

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

  let last = ''
  let lastP = -1

  const render = (v: PanelView) => {
    box.dataset.key = v.key
    box.setAttribute('aria-label', v.title)
    seal.textContent = v.seal
    title.textContent = v.title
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
        last = ''
        lastP = -1
        return
      }
      if (box.parentElement !== root) root.append(box)
      const key = `${v.key}|${v.seal}|${v.title}|${v.status}|${v.count}|${v.rows.map(r => `${r.id}:${r.name}:${r.score}:${r.rank}:${r.me ? 1 : 0}`).join(',')}`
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
    },
    dispose() {
      box.remove()
      meter.remove()
      if (ownStyle) style?.remove()
    },
  }
}
