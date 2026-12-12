/**
 * 摆摊 / 车行的确认单（docs/tricycle-rental.md）：一张深色圆角小单，几行「名目 · 金额」，一句说明，确认 / 取消两个键。
 * 走原生 `<dialog>` 模态：开着时步行输入、Esc 暂停菜单、触屏穿透都按已有的 `dialog[open]` 规则让路。
 * 键盘：F / 回车确认，Esc 取消；刚按 F 打开的那一下不算确认。
 */
import {safeShowModal} from '../../lib/dom-guards'
import './stall.css'

export interface SheetRow {
  label: string
  value: string
  sum?: boolean
}

export interface SheetSpec {
  title: string
  sub?: string
  rows: SheetRow[]
  note?: string
  ok: string
  cancel?: string
}

let open: HTMLDialogElement | null = null

export const isSheetOpen = () => !!open

/** 弹出确认单；确认返回 true，取消 / 关掉返回 false。已经开着一张就直接返回 false。 */
export function confirmSheet(spec: SheetSpec): Promise<boolean> {
  if (open) return Promise.resolve(false)
  const dlg = document.createElement('dialog')
  dlg.className = 'stall-ui stall-sheet'
  dlg.setAttribute('aria-label', spec.title)
  const card = document.createElement('div')
  card.className = 'stall-sheet__card'
  const head = document.createElement('header')
  head.className = 'stall-sheet__head'
  const h = document.createElement('h2')
  h.textContent = spec.title
  head.append(h)
  if (spec.sub) {
    const s = document.createElement('span')
    s.textContent = spec.sub
    head.append(s)
  }
  const list = document.createElement('dl')
  list.className = 'stall-sheet__rows'
  for (const r of spec.rows) {
    const row = document.createElement('div')
    if (r.sum) row.className = 'is-sum'
    const dt = document.createElement('dt')
    dt.textContent = r.label
    const dd = document.createElement('dd')
    dd.textContent = r.value
    row.append(dt, dd)
    list.append(row)
  }
  card.append(head, list)
  if (spec.note) {
    const p = document.createElement('p')
    p.className = 'stall-sheet__note'
    p.textContent = spec.note
    card.append(p)
  }
  const acts = document.createElement('div')
  acts.className = 'stall-sheet__acts'
  const ok = document.createElement('button')
  ok.type = 'button'
  ok.className = 'stall-btn is-primary'
  ok.innerHTML = '<span></span><kbd>F</kbd>'
  ;(ok.firstChild as HTMLElement).textContent = spec.ok
  const no = document.createElement('button')
  no.type = 'button'
  no.className = 'stall-btn'
  no.textContent = spec.cancel ?? '算了'
  acts.append(no, ok)
  card.append(acts)
  dlg.append(card)
  document.body.append(dlg)
  document.exitPointerLock?.()
  if (!safeShowModal(dlg)) {
    dlg.remove()
    return Promise.resolve(false)
  }
  open = dlg
  const openedAt = performance.now()
  ok.focus({preventScroll: true})

  return new Promise(resolve => {
    let done = false
    const close = (yes: boolean) => {
      if (done) return
      done = true
      removeEventListener('keydown', onKey, true)
      dlg.close()
      dlg.remove()
      open = null
      resolve(yes)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyF' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault()
        e.stopPropagation()
        if (e.repeat || performance.now() - openedAt < 280) return
        close(true)
      } else if (e.code === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close(false)
      }
    }
    addEventListener('keydown', onKey, true)
    dlg.addEventListener('cancel', e => {
      e.preventDefault()
      close(false)
    })
    ok.addEventListener('click', () => close(true))
    no.addEventListener('click', () => close(false))
    dlg.addEventListener('click', e => {
      if (e.target === dlg) close(false)
    })
  })
}
