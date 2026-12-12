/**
 * 摊种选择单（docs/stall.md「出摊」）：车停好按 F 弹出，一行一个摊种（图标 · 名字 · 一句卖点 · 进货价和份数 · 口碑），
 * 选一个确认就扣进货钱开摊。模态 `<dialog>`：步行输入、Esc 暂停菜单、触屏穿透照 `dialog[open]` 规则让路。
 * 键盘：↑↓ / W S 挑，F / 回车确认，Esc 取消；刚按 F 打开的那一下不算确认。
 */
import {safeShowModal} from '../../lib/dom-guards'
import type {StallKindMeta} from '../contract'
import './stall.css'

export interface PickRow {
  meta: StallKindMeta
  /** 口碑 0–1。 */
  rep: number
  /** 钱不够进货。 */
  short: boolean
}

let open = false
export const isPickerOpen = () => open

/** 返回选中的摊种 id，取消返回 null。 */
export function pickKind(rows: readonly PickRow[], balance: number): Promise<string | null> {
  if (open || !rows.length) return Promise.resolve(null)
  const dlg = document.createElement('dialog')
  dlg.className = 'stall-ui stall-sheet stall-pick'
  dlg.setAttribute('aria-label', '摆什么摊')
  const card = document.createElement('div')
  card.className = 'stall-sheet__card'
  const head = document.createElement('header')
  head.className = 'stall-sheet__head'
  const h = document.createElement('h2')
  h.textContent = '摆什么摊'
  const sub = document.createElement('span')
  sub.textContent = `余额 ¥${Math.floor(balance)}`
  head.append(h, sub)
  const list = document.createElement('div')
  list.className = 'stall-pick__list'
  list.setAttribute('role', 'listbox')
  const items: HTMLButtonElement[] = []
  for (const r of rows) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'stall-pick__row'
    b.setAttribute('role', 'option')
    b.style.setProperty('--accent', r.meta.accent)
    b.disabled = r.short
    const ico = document.createElement('i')
    ico.className = 'stall-pick__ico'
    ico.innerHTML = r.meta.icon
    const txt = document.createElement('span')
    txt.className = 'stall-pick__txt'
    const name = document.createElement('b')
    name.textContent = r.meta.name
    const blurb = document.createElement('small')
    blurb.textContent = r.short ? '钱不够进货' : r.meta.blurb
    txt.append(name, blurb)
    const cost = document.createElement('span')
    cost.className = 'stall-pick__cost'
    const s = r.meta.stock
    cost.innerHTML = s ? `<b>¥${s.cost}</b><small>${s.portions} 份</small>` : '<b>免本钱</b>'
    const stars = document.createElement('span')
    stars.className = 'stall-pick__rep'
    stars.textContent = `口碑 ${(1 + r.rep * 4).toFixed(1)}`
    cost.append(stars)
    b.append(ico, txt, cost)
    list.append(b)
    items.push(b)
  }
  const acts = document.createElement('div')
  acts.className = 'stall-sheet__acts'
  const no = document.createElement('button')
  no.type = 'button'
  no.className = 'stall-btn'
  no.textContent = '算了'
  const ok = document.createElement('button')
  ok.type = 'button'
  ok.className = 'stall-btn is-primary'
  ok.innerHTML = '<span>进货开摊</span><kbd>F</kbd>'
  acts.append(no, ok)
  card.append(head, list, acts)
  dlg.append(card)
  document.body.append(dlg)
  document.exitPointerLock?.()
  if (!safeShowModal(dlg)) {
    dlg.remove()
    return Promise.resolve(null)
  }
  open = true
  const openedAt = performance.now()
  let sel = Math.max(
    0,
    rows.findIndex(r => !r.short),
  )
  const paint = () => {
    items.forEach((b, i) => {
      b.classList.toggle('is-on', i === sel)
      b.setAttribute('aria-selected', String(i === sel))
    })
    ok.disabled = !rows[sel] || rows[sel].short
  }
  paint()
  items[sel]?.focus({preventScroll: true})

  return new Promise(resolve => {
    let done = false
    const close = (pick: string | null) => {
      if (done) return
      done = true
      removeEventListener('keydown', onKey, true)
      dlg.close()
      dlg.remove()
      open = false
      resolve(pick)
    }
    const confirm = () => {
      const r = rows[sel]
      if (r && !r.short) close(r.meta.id)
    }
    const move = (d: number) => {
      for (let k = 1; k <= rows.length; k++) {
        const i = (sel + d * k + rows.length * 4) % rows.length
        if (!rows[i].short) {
          sel = i
          break
        }
      }
      paint()
      items[sel]?.focus({preventScroll: true})
    }
    const onKey = (e: KeyboardEvent) => {
      const c = e.code
      if (c === 'KeyF' || c === 'Enter' || c === 'NumpadEnter') {
        e.preventDefault()
        e.stopPropagation()
        if (e.repeat || performance.now() - openedAt < 280) return
        confirm()
      } else if (c === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close(null)
      } else if (c === 'ArrowDown' || c === 'KeyS') {
        e.preventDefault()
        e.stopPropagation()
        move(1)
      } else if (c === 'ArrowUp' || c === 'KeyW') {
        e.preventDefault()
        e.stopPropagation()
        move(-1)
      }
    }
    addEventListener('keydown', onKey, true)
    dlg.addEventListener('cancel', e => {
      e.preventDefault()
      close(null)
    })
    items.forEach((b, i) => {
      b.addEventListener('click', () => {
        if (rows[i].short) return
        if (sel === i) confirm()
        else {
          sel = i
          paint()
        }
      })
    })
    ok.addEventListener('click', confirm)
    no.addEventListener('click', () => close(null))
    dlg.addEventListener('click', e => {
      if (e.target === dlg) close(null)
    })
  })
}
