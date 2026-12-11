// 笑满天触屏「键位」编辑层：盖一层半透明幕，按住摇杆 / 互动键 / 乘坐视角拖动挪位，点选后调大小；透明度全局。
// 竖屏、横屏各存一套（当前朝向编辑哪套就改哪套）。保存写 localStorage（touch/layout.ts），取消回滚。
import {
  TK_ALPHA_MIN,
  TK_LABEL,
  TK_S_MIN,
  type TkId,
  type TkLayout,
  defaultLayout,
  orientOf,
  tkSMax,
  withItem,
} from './layout.ts'

export interface EditorCtx {
  readonly park: HTMLElement
  /** 可编辑控件（按叠放从下到上）。 */
  readonly controls: ReadonlyArray<{ readonly id: TkId; readonly el: HTMLElement }>
  readonly get: () => TkLayout
  /** 预览：写变量并重排（不存盘）。 */
  readonly preview: (l: TkLayout) => void
  /** 保存并关闭。 */
  readonly commit: (l: TkLayout) => void
}

const EDGE = 6

function mk<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

/** 打开编辑层；返回关闭函数（等同取消）。 */
export function openTouchEditor(c: EditorCtx): () => void {
  const { park } = c
  const start = c.get()
  let cur = start
  let sel: TkId = c.controls[0]?.id ?? 'stick'

  const ov = mk('div', 'mld-tk-ed')
  ov.setAttribute('role', 'dialog')
  ov.setAttribute('aria-label', '调整键位')
  const bar = mk('div', 'mld-tk-ed__bar')
  const title = mk('div', 'mld-tk-ed__title', '拖动按键调位置')
  const sizeRow = mk('label', 'mld-tk-ed__row')
  const sizeName = mk('span', '')
  const size = mk('input', '')
  size.type = 'range'
  size.min = String(TK_S_MIN * 100)
  size.step = '5'
  const sizeOut = mk('output', '')
  sizeRow.append(sizeName, size, sizeOut)
  const alphaRow = mk('label', 'mld-tk-ed__row')
  const alpha = mk('input', '')
  alpha.type = 'range'
  alpha.min = String(TK_ALPHA_MIN * 100)
  alpha.max = '100'
  alpha.step = '5'
  const alphaOut = mk('output', '')
  alphaRow.append(mk('span', '', '不透明'), alpha, alphaOut)
  const acts = mk('div', 'mld-tk-ed__acts')
  const resetBtn = mk('button', '', '恢复默认')
  const cancelBtn = mk('button', '', '取消')
  const saveBtn = mk('button', 'mld-tk-ed__save', '保存')
  for (const b of [resetBtn, cancelBtn, saveBtn]) b.type = 'button'
  acts.append(resetBtn, cancelBtn, saveBtn)
  bar.append(title, sizeRow, alphaRow, acts)
  ov.append(bar)

  const orient = () => orientOf(park.clientWidth, park.clientHeight)
  const elOf = (id: TkId) => c.controls.find(k => k.id === id)?.el ?? null

  function paint(): void {
    const it = cur[orient()][sel]
    sizeName.textContent = `${TK_LABEL[sel]}大小`
    size.max = String(Math.round(tkSMax(orient(), sel) * 100))
    size.value = String(Math.round(it.s * 100))
    sizeOut.textContent = `${Math.round(it.s * 100)}%`
    alpha.value = String(Math.round(cur.alpha * 100))
    alphaOut.textContent = `${Math.round(cur.alpha * 100)}%`
    for (const k of c.controls) {
      if (k.id === sel) k.el.dataset.tkSel = '1'
      else delete k.el.dataset.tkSel
    }
  }
  function set(l: TkLayout): void {
    cur = l
    c.preview(cur)
    paint()
  }
  /** 尺寸变化后把出界的控件推回画内。 */
  function fit(id: TkId): void {
    const el = elOf(id)
    if (!el) return
    const r = el.getBoundingClientRect()
    const p = park.getBoundingClientRect()
    if (!r.width || !p.width) return
    let mx = 0
    let my = 0
    if (r.left < p.left + EDGE) mx = p.left + EDGE - r.left
    else if (r.right > p.right - EDGE) mx = p.right - EDGE - r.right
    if (r.top < p.top + EDGE) my = p.top + EDGE - r.top
    else if (r.bottom > p.bottom - EDGE) my = p.bottom - EDGE - r.bottom
    if (!mx && !my) return
    const o = orient()
    const it = cur[o][id]
    set(withItem(cur, o, id, { dx: it.dx + mx, dy: it.dy - my }))
  }

  // ── 拖动 ──
  let drag: { id: number; who: TkId; x0: number; y0: number; dx0: number; dy0: number; lo: number; hi: number; up: number; dn: number } | null = null
  const hit = (x: number, y: number): TkId | null => {
    for (let i = c.controls.length - 1; i >= 0; i--) {
      const k = c.controls[i]
      const r = k.el.getBoundingClientRect()
      if (!r.width) continue
      if (x >= r.left - 10 && x <= r.right + 10 && y >= r.top - 10 && y <= r.bottom + 10) return k.id
    }
    return null
  }
  ov.addEventListener('pointerdown', e => {
    if (bar.contains(e.target as Node)) return
    const who = hit(e.clientX, e.clientY)
    e.preventDefault()
    if (!who || drag) return
    sel = who
    paint()
    const el = elOf(who)
    if (!el) return
    const r = el.getBoundingClientRect()
    const p = park.getBoundingClientRect()
    const it = cur[orient()][who]
    drag = {
      id: e.pointerId,
      who,
      x0: e.clientX,
      y0: e.clientY,
      dx0: it.dx,
      dy0: it.dy,
      lo: p.left + EDGE - r.left,
      hi: p.right - EDGE - r.right,
      up: p.top + EDGE - r.top,
      dn: p.bottom - EDGE - r.bottom,
    }
    try {
      ov.setPointerCapture(e.pointerId)
    } catch {
      /* 指针已失效 */
    }
  })
  ov.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return
    const mx = Math.min(drag.hi, Math.max(drag.lo, e.clientX - drag.x0))
    const my = Math.min(drag.dn, Math.max(drag.up, e.clientY - drag.y0))
    set(withItem(cur, orient(), drag.who, { dx: drag.dx0 + mx, dy: drag.dy0 - my }))
  })
  const endDrag = (e: PointerEvent) => {
    if (drag && e.pointerId === drag.id) drag = null
  }
  ov.addEventListener('pointerup', endDrag)
  ov.addEventListener('pointercancel', endDrag)
  // 编辑层不吃宿主快捷键与右键。
  ov.addEventListener('contextmenu', e => e.preventDefault())

  size.addEventListener('input', () => {
    set(withItem(cur, orient(), sel, { s: Number(size.value) / 100 }))
    fit(sel)
  })
  alpha.addEventListener('input', () => set({ ...cur, alpha: Number(alpha.value) / 100 }))
  resetBtn.addEventListener('click', () => {
    const o = orient()
    set({ ...cur, alpha: 1, [o]: defaultLayout()[o] } as TkLayout)
  })

  let closed = false
  function close(save: boolean): void {
    if (closed) return
    closed = true
    ov.remove()
    delete park.dataset.tkEditing
    for (const k of c.controls) delete k.el.dataset.tkSel
    if (save) c.commit(cur)
    else c.preview(start)
  }
  cancelBtn.addEventListener('click', () => close(false))
  saveBtn.addEventListener('click', () => close(true))

  park.dataset.tkEditing = '1'
  park.append(ov)
  paint()
  return () => close(false)
}
