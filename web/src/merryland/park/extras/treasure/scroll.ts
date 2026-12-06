/**
 * IDOK-644 V1 海盗寻宝线索卷轴（L1 · DOM）：画面底部中间一块珐琅线索牌（V2-C 珐琅灯牌）；触屏时底边跟宿主触屏让位线走（--mld-touch-bottom）。
 *
 * - 左头一枚热度印（凉 / 温 / 热 / 烫，越近越红），后面是本局真宝的线索；挖开的划掉、写上是谁挖的。
 * - V2 卷合：roll 0 卷起 … 1 展开（进度由 rules.rollScroll 推），这里只改 transform（两头往中间合），不动布局；
 *   收局 / 观战时 heat = null，热度印收掉。
 * - 样式只用 --ui-* 令牌和共享 .mld-seal；不拦指针。
 */
export interface ScrollView {
  /** 热度印；null = 不显示（收局 / 观战）。 */
  readonly heat: 0 | 1 | 2 | 3 | null
  readonly clues: readonly { readonly clue: string; readonly by: string | null }[]
  /** 卷开程度 0 卷起 … 1 展开。 */
  readonly roll: number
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
  bottom: calc(138px + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: min(560px, calc(100vw - 40px));
  padding: 8px 16px 8px 10px;
  border-radius: var(--mld-r);
  background: var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream);
  transform: translateX(-50%);
  transform-origin: 50% 50%;
  pointer-events: none;
}
.mld-treasure-scroll .mld-seal[hidden] { display: none; }
.mld-treasure-scroll .mld-seal[data-heat='0'] { background: transparent; color: var(--mld-on-plate-2); box-shadow: inset 0 0 0 1px var(--mld-line-strong); }
.mld-treasure-scroll .mld-seal[data-heat='1'] { background: var(--mld-red-wash); color: var(--mld-red-lt); box-shadow: inset 0 0 0 1px var(--mld-red); }
.mld-treasure-scroll .mld-seal[data-heat='3'] { background: var(--mld-red-lt); }
.mld-treasure-scroll ol {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.mld-treasure-scroll li {
  font: 600 14px / 1.35 var(--mld-font);
  letter-spacing: 0.04em;
  white-space: nowrap;
}
.mld-treasure-scroll li i {
  margin-right: 4px;
  font-style: normal;
  color: var(--mld-red-lt);
}
.mld-treasure-scroll li[data-by] {
  color: var(--mld-on-plate-3);
  text-decoration: line-through;
  text-decoration-color: var(--mld-red);
}
.mld-treasure-scroll li[data-by]::after {
  content: attr(data-by);
  margin-left: 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--mld-on-plate-2);
  text-decoration: none;
  display: inline-block;
}
@media (max-width: 700px) {
  .mld-treasure-scroll {
    bottom: calc(24px + var(--mld-h) + 10px + env(safe-area-inset-bottom));
  }
  .mld-treasure-scroll li { font-size: 13px; }
}
/* 触屏：底边让到宿主发布的触屏让位线之上（摇杆 / 跑键 / 互动键 / 视角匾，已含安全区；见 park/extras/TOUCHLAY-PLAN.md）。
   桌面不吃这条（变量只在触屏布局发布），横屏 812×375 正好 124 + 14 = 138，与原位一致。 */
.mld-ui[data-touch="1"] .mld-treasure-scroll {
  bottom: calc(var(--mld-touch-bottom, 154px) + 14px);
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
  let rollKey = ''
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  return {
    set(v) {
      if (!v) {
        box.remove()
        key = ''
        rollKey = ''
        return
      }
      const host = document.querySelector<HTMLElement>('.mld-ui .mld-park')
      if (host && box.parentElement !== host) host.append(box)
      // 卷合：两头木轴往中间合（横向缩）+ 略压扁；减弱动效时只淡入淡出。
      const r = Math.min(1, Math.max(0, v.roll))
      const e = r * r * (3 - 2 * r)
      const rk = e.toFixed(3)
      if (rk !== rollKey) {
        rollKey = rk
        if (reduce) {
          box.style.transform = ''
          box.style.opacity = r < 1 ? rk : ''
        } else {
          box.style.transform = r < 1 ? `translateX(-50%) scale(${Math.max(0.02, e).toFixed(3)}, ${(0.82 + 0.18 * e).toFixed(3)})` : ''
          box.style.opacity = r < 1 ? Math.min(1, e * 3).toFixed(3) : ''
        }
      }
      const k = `${v.heat}|${v.clues.map(c => `${c.clue}:${c.by ?? ''}`).join(',')}`
      if (k === key) return
      key = k
      seal.hidden = v.heat === null
      if (v.heat !== null) {
        seal.textContent = HEAT[v.heat]
        seal.dataset.heat = String(v.heat)
        seal.setAttribute('aria-label', `热度 ${HEAT[v.heat]}`)
      }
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
