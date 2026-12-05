/**
 * IDOK-644 V1 海盗寻宝线索卷轴（L1 · DOM）：画面底部中间一条横卷轴，两头木轴。
 *
 * - 左头一枚热度印（凉 / 温 / 热 / 烫，越近越红），后面是本局真宝的线索；挖开的划掉、写上是谁挖的。
 * - 样式只用 --ui-* 令牌和共享 .mld-seal；不拦指针。
 */
export interface ScrollView {
  readonly heat: 0 | 1 | 2 | 3
  readonly clues: readonly { readonly clue: string; readonly by: string | null }[]
}

export interface TreasureScroll {
  set(v: ScrollView | null): void
  dispose(): void
}

const STYLE_ID = 'mld-treasure-style'
const HEAT = ['凉', '温', '热', '烫'] as const
const NUM = ['一', '二', '三', '四', '五', '六'] as const

const CSS = `
.mld-treasure-scroll {
  position: absolute;
  left: 50%;
  bottom: calc(66px + var(--ui-h) + 10px + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: min(560px, calc(100vw - 40px));
  padding: 6px 14px 6px 10px;
  border-block: 1px solid var(--ui-line-strong);
  background: var(--ui-surface-float);
  transform: translateX(-50%);
  pointer-events: none;
}
.mld-treasure-scroll::before,
.mld-treasure-scroll::after {
  content: '';
  position: absolute;
  top: -5px;
  bottom: -5px;
  width: 5px;
  border-radius: 2px;
  background: #5a3a22;
  box-shadow: inset -1px 0 rgba(0, 0, 0, 0.35);
}
.mld-treasure-scroll::before { left: -5px; }
.mld-treasure-scroll::after { right: -5px; }
.mld-treasure-scroll .mld-seal[data-heat='0'] { background: transparent; color: var(--ui-text-2); box-shadow: inset 0 0 0 1px var(--ui-line-strong); }
.mld-treasure-scroll .mld-seal[data-heat='1'] { background: var(--ui-seal-wash); color: var(--ui-seal-light); box-shadow: inset 0 0 0 1px var(--ui-seal); }
.mld-treasure-scroll .mld-seal[data-heat='3'] { background: var(--ui-seal-light); }
.mld-treasure-scroll ol {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.mld-treasure-scroll li {
  font: 600 14px / 1.35 var(--ui-serif);
  letter-spacing: 0.04em;
  white-space: nowrap;
}
.mld-treasure-scroll li i {
  margin-right: 4px;
  font-style: normal;
  color: var(--ui-seal-light);
}
.mld-treasure-scroll li[data-by] {
  color: var(--ui-text-3);
  text-decoration: line-through;
  text-decoration-color: var(--ui-seal);
}
.mld-treasure-scroll li[data-by]::after {
  content: attr(data-by);
  margin-left: 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-text-2);
  text-decoration: none;
  display: inline-block;
}
@media (max-width: 700px) {
  .mld-treasure-scroll {
    bottom: calc(24px + var(--ui-h) + 10px + env(safe-area-inset-bottom));
  }
  .mld-treasure-scroll li { font-size: 13px; }
}
`

export function createTreasureScroll(): TreasureScroll {
  if (typeof document === 'undefined') return { set() {}, dispose() {} }
  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }
  const box = document.createElement('div')
  box.className = 'mld-treasure-scroll'
  box.setAttribute('role', 'status')
  box.setAttribute('aria-label', '线索卷轴')
  const seal = document.createElement('span')
  seal.className = 'mld-seal'
  const list = document.createElement('ol')
  box.append(seal, list)
  let key = ''
  return {
    set(v) {
      if (!v) {
        box.remove()
        key = ''
        return
      }
      const host = document.querySelector<HTMLElement>('.mld-ui .mld-park')
      if (host && box.parentElement !== host) host.append(box)
      const k = `${v.heat}|${v.clues.map(c => `${c.clue}:${c.by ?? ''}`).join(',')}`
      if (k === key) return
      key = k
      seal.textContent = HEAT[v.heat]
      seal.dataset.heat = String(v.heat)
      seal.setAttribute('aria-label', `热度 ${HEAT[v.heat]}`)
      list.replaceChildren(
        ...v.clues.map((c, i) => {
          const li = document.createElement('li')
          const n = document.createElement('i')
          n.textContent = NUM[i] ?? String(i + 1)
          li.append(n, c.clue)
          if (c.by) li.dataset.by = c.by
          return li
        }),
      )
    },
    dispose() {
      box.remove()
      if (ownStyle) style?.remove()
    },
  }
}
