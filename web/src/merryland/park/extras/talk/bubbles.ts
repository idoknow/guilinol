/**
 * NPC 路遇对话 · 头顶气泡（DOM 池，最多 MAX_SLOTS 个）。
 *
 * - 走 UI 令牌：深色圆角半透明底、白字，单行，底下一个小尾巴；不加框、不加图标。
 * - 挂在 .mld-ui .mld-park 里（拍照 data-photo / 过场 data-cut 时整组藏起），pointer-events: none，不挡触屏。
 * - 每帧只改位置：支持 CSS Typed OM 时复用同一组 CSSUnitValue（0 分配）；不支持时退回字符串，且只在整数像素变了才写。
 * - 宽度只在换句时量一次；位置夹在屏内，不出边。
 */

const STYLE_ID = 'mld-talk-style'
export const MAX_SLOTS = 3
/** 气泡离屏幕边最少几 px。 */
const EDGE = 8
/** 纵向安全带（占屏高比例）：顶上留给地点牌 / 时钟，底下留给排队条 / 底栏 / 摇杆，气泡不压 HUD。 */
/** 两个气泡叠放的间距（px）。 */
const GAP = 4
const TOP_SAFE = 0.12
const BOTTOM_SAFE = 0.76

const CSS = `
.mld-talk {
  position: absolute;
  left: 0;
  top: 0;
  box-sizing: border-box;
  padding: 5px 11px 6px;
  border-radius: var(--ui-r-sm, 10px);
  background: var(--ui-surface-float, rgba(18, 20, 24, 0.62));
  color: var(--ui-text, #fff);
  font: 500 15px/1.3 var(--ui-sans, system-ui, sans-serif);
  letter-spacing: 0.02em;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 160ms ease-out, visibility 0s linear 160ms;
  will-change: transform, opacity;
}
.mld-talk[data-on="1"] {
  opacity: 1;
  visibility: visible;
  transition: opacity 160ms ease-out, visibility 0s;
}
.mld-talk::after {
  content: '';
  position: absolute;
  left: var(--mld-talk-tail, 50%);
  bottom: -6px;
  width: 0;
  height: 0;
  margin-left: -6px;
  border: 6px solid transparent;
  border-bottom: 0;
  border-top-color: var(--ui-surface-float, rgba(18, 20, 24, 0.62));
}
.mld-park[data-photo="1"] .mld-talk,
.mld-park[data-cut="1"] .mld-talk {
  display: none;
}
@media (max-height: 480px) {
  .mld-talk {
    padding: 4px 9px 5px;
    font-size: 13.5px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .mld-talk,
  .mld-talk[data-on="1"] {
    transition: none;
  }
}
`

interface TypedPos {
  readonly x: {value: number}
  readonly y: {value: number}
  readonly tf: unknown
}

interface Slot {
  readonly el: HTMLDivElement
  readonly typed: TypedPos | null
  w: number
  h: number
  on: boolean
  /** 当前亮着（JS 侧记，不每帧读 dataset）。 */
  shown: boolean
  lastX: number
  lastY: number
  /** 本帧摆好的左上角（叠放避让用）。 */
  px: number
  py: number
  tail: number
}

export interface TalkBubbles {
  /** 换句并亮起（量一次宽高）。 */
  say(slot: number, text: string): void
  /**
   * 把气泡尾巴尖放到屏幕 (x, y)（px，相对 .mld-park 盒左上）；visible = false 藏起（NPC 在身后 / 出屏）。
   * 每帧调；不分配。
   */
  place(slot: number, x: number, y: number, visible: boolean): void
  hide(slot: number): void
  /** .mld-park 盒宽高（px，resize 时更新）。 */
  readonly vw: number
  readonly vh: number
  dispose(): void
}

type CssNs = {
  px(v: number): {value: number}
}

function makeTyped(el: HTMLElement): TypedPos | null {
  const g = globalThis as unknown as {
    CSS?: CssNs
    CSSTranslate?: new (x: unknown, y: unknown) => unknown
    CSSTransformValue?: new (t: unknown[]) => unknown
  }
  const map = (el as unknown as {attributeStyleMap?: {set(p: string, v: unknown): void}}).attributeStyleMap
  if (!map || !g.CSS?.px || !g.CSSTranslate || !g.CSSTransformValue) return null
  try {
    const x = g.CSS.px(0)
    const y = g.CSS.px(0)
    const tf = new g.CSSTransformValue([new g.CSSTranslate(x, y)])
    map.set('transform', tf)
    return {x, y, tf}
  } catch {
    return null
  }
}

export function createTalkBubbles(host: () => HTMLElement | null): TalkBubbles {
  const slots: Slot[] = []
  let root: HTMLElement | null = null
  let vw = typeof innerWidth === 'number' ? innerWidth : 1280
  let vh = typeof innerHeight === 'number' ? innerHeight : 720
  const measure = () => {
    if (root) {
      vw = root.clientWidth || vw
      vh = root.clientHeight || vh
    }
  }
  const onResize = () => {
    measure()
    for (const s of slots) if (s.on) s.w = 0
  }
  if (typeof addEventListener === 'function') addEventListener('resize', onResize)

  const ensure = (): boolean => {
    if (root?.isConnected && slots.length) return true
    const r = host()
    if (!r) return false
    if (typeof document !== 'undefined' && !document.getElementById(STYLE_ID)) {
      const st = document.createElement('style')
      st.id = STYLE_ID
      st.textContent = CSS
      document.head.appendChild(st)
    }
    root = r
    // 插在拖拽层后面：别的 HUD（提示、按键、地图）后画，压在气泡上面。
    const layer = r.querySelector(':scope > .mld-park__layer')
    for (let i = 0; i < MAX_SLOTS; i++) {
      let s = slots[i]
      if (!s) {
        const el = document.createElement('div')
        el.className = 'mld-talk'
        el.setAttribute('aria-hidden', 'true')
        s = {
          el,
          typed: makeTyped(el),
          w: 0,
          h: 0,
          on: false,
          shown: false,
          lastX: -1e9,
          lastY: -1e9,
          px: 0,
          py: 0,
          tail: 50,
        }
        slots.push(s)
      }
      if (layer?.nextSibling) r.insertBefore(s.el, layer.nextSibling)
      else r.appendChild(s.el)
    }
    measure()
    return true
  }

  const writePos = (s: Slot, x: number, y: number) => {
    if (s.typed) {
      s.typed.x.value = x
      s.typed.y.value = y
      ;(s.el as unknown as {attributeStyleMap: {set(p: string, v: unknown): void}}).attributeStyleMap.set(
        'transform',
        s.typed.tf,
      )
      return
    }
    const ix = Math.round(x)
    const iy = Math.round(y)
    if (ix === s.lastX && iy === s.lastY) return
    s.lastX = ix
    s.lastY = iy
    s.el.style.transform = `translate(${ix}px,${iy}px)`
  }

  return {
    get vw() {
      return vw
    },
    get vh() {
      return vh
    },
    say(i, text) {
      if (!ensure()) return
      const s = slots[i]
      if (!s) return
      s.el.textContent = text
      s.w = 0
      s.on = true
      s.shown = true
      s.el.dataset.on = '1'
    },
    place(i, x, y, visible) {
      const s = slots[i]
      if (!s?.on) return
      if (!visible) {
        if (s.shown) {
          s.shown = false
          s.el.dataset.on = '0'
        }
        return
      }
      if (!s.shown) {
        s.shown = true
        s.el.dataset.on = '1'
      }
      if (s.w === 0) {
        // 换句 / resize 后量一次。
        s.w = s.el.offsetWidth || 120
        s.h = s.el.offsetHeight || 28
      }
      const half = s.w / 2
      let left = x - half
      const maxLeft = vw - s.w - EDGE
      if (left < EDGE) left = EDGE
      else if (left > maxLeft) left = maxLeft
      // 头顶投影太低（人在镜头和玩家之间）就把气泡抬到安全带底沿，尾巴仍朝下指着人。
      let top = y - s.h - 6
      const maxTop = vh * BOTTOM_SAFE - s.h
      const minTop = Math.max(EDGE, vh * TOP_SAFE)
      if (top > maxTop) top = maxTop
      if (top < minTop) top = minTop
      // 和本帧先摆好的气泡（序号更小的）重叠就叠到它上面，顶不下就放它下面；最多 3 个，两轮够了。
      for (let pass = 0; pass < 2; pass++) {
        for (let j = 0; j < i; j++) {
          const o = slots[j]
          if (!o.shown || o.w === 0) continue
          if (left >= o.px + o.w || left + s.w <= o.px || top >= o.py + o.h + GAP || top + s.h + GAP <= o.py) continue
          const up = o.py - s.h - GAP
          top = up >= minTop ? up : o.py + o.h + GAP
        }
      }
      s.px = left
      s.py = top
      writePos(s, left, top)
      // 尾巴跟着 NPC 横向位置走（气泡被夹到屏边时尾巴不离开头顶）；整数百分比变了才写。
      const tail = Math.max(12, Math.min(88, Math.round(((x - left) / s.w) * 100)))
      if (tail !== s.tail) {
        s.tail = tail
        s.el.style.setProperty('--mld-talk-tail', `${tail}%`)
      }
    },
    hide(i) {
      const s = slots[i]
      if (!s?.on) return
      s.on = false
      s.shown = false
      s.el.dataset.on = '0'
    },
    dispose() {
      if (typeof removeEventListener === 'function') removeEventListener('resize', onResize)
      for (const s of slots) s.el.remove()
      slots.length = 0
      root = null
      // 样式表留给下次进园复用（同灯谜气泡）；全园只有一份。
    },
  }
}
