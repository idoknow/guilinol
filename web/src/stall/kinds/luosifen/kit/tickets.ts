import './bench.css'

/**
 * 制作面板（螺蛳粉、烧烤共用）：订单小票（当前在做的那张描亮，点别的小票改做那张）、一行下一步提示、一个出餐键。
 * 给了 `side`（底座的左列）就把小票竖排进左列、提示留在底中，出餐交给拇指键（`serve: false` 不画出餐键）；
 * 没给就跟以前一样整块放进 `host.panel`。每帧调 `render`，只改变了的节点才写 DOM。
 */
export interface TicketChip {
  text: string
  /** 空 = 还没做到；done 做对了；bad 做错了（说了不要的放了）。 */
  state?: 'done' | 'bad'
}

export interface TicketView {
  id: string
  label: string
  price: number
  chips: readonly TicketChip[]
  /** 剩余耐心 0..1。 */
  patience: number
}

interface TicketEl {
  root: HTMLDivElement
  label: HTMLSpanElement
  price: HTMLSpanElement
  chips: HTMLDivElement
  bar: HTMLElement
  key: string
  chipKey: string
}

export const ICON_BOWL =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 11h17a8.5 7 0 0 1-17 0Z"/><path d="M9 19.5h6"/><path d="M14 4.5l-3 6M17.5 5l-4 5.5"/></svg>'
export const ICON_PLATE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="16" rx="9" ry="3.5"/><path d="M5 12.5 17 6M7 14.5 19 8.5"/><path d="M8.5 11.7l3-1.5M10.5 13.6l3-1.5"/></svg>'

export class TicketPanel {
  readonly root: HTMLDivElement
  private readonly row: HTMLDivElement
  private readonly hint: HTMLDivElement
  private readonly serveBtn: HTMLButtonElement
  private readonly serveText: HTMLSpanElement
  private readonly serveAmt: HTMLSpanElement
  private readonly els = new Map<string, TicketEl>()
  private target = ''
  private hintText = ''
  private serveKey = ''

  private readonly sideRoot: HTMLDivElement | null = null

  constructor(
    panel: HTMLElement,
    icon: string,
    private readonly on: {serve(): void; pick(orderId: string): void},
    opts: {side?: HTMLElement | null; serve?: boolean} = {},
  ) {
    this.root = document.createElement('div')
    this.root.className = 'stc'
    this.row = document.createElement('div')
    this.row.className = 'stc-row'
    const foot = document.createElement('div')
    foot.className = 'stc-foot'
    this.hint = document.createElement('div')
    this.hint.className = 'stc-hint'
    this.serveBtn = document.createElement('button')
    this.serveBtn.type = 'button'
    this.serveBtn.className = 'stc-serve'
    this.serveBtn.innerHTML = icon
    this.serveText = document.createElement('span')
    this.serveText.textContent = '出餐'
    this.serveAmt = document.createElement('span')
    this.serveAmt.className = 'stc-amt'
    const key = document.createElement('span')
    key.className = 'stc-key'
    key.textContent = 'Enter'
    this.serveBtn.append(this.serveText, this.serveAmt, key)
    this.serveBtn.addEventListener('click', () => this.on.serve())
    foot.append(this.hint)
    if (opts.serve !== false) foot.append(this.serveBtn)
    if (opts.side) {
      this.sideRoot = document.createElement('div')
      this.sideRoot.className = 'stc is-side'
      this.sideRoot.append(this.row)
      opts.side.append(this.sideRoot)
      this.root.append(foot)
    } else this.root.append(this.row, foot)
    panel.append(this.root)
  }

  /** 刷新小票。`target` 是当前在做的那一单。 */
  render(list: readonly TicketView[], target: string): void {
    const seen = new Set<string>()
    for (const t of list) {
      seen.add(t.id)
      let el = this.els.get(t.id)
      if (!el) {
        el = this.make(t.id)
        this.els.set(t.id, el)
        this.row.append(el.root)
        const root = el.root
        requestFrame(() => root.classList.remove('is-new'))
      }
      if (el.root.parentElement !== this.row) this.row.append(el.root)
      const key = `${t.label}|${t.price}`
      if (key !== el.key) {
        el.key = key
        el.label.textContent = t.label
        el.price.textContent = `¥${t.price}`
      }
      const chipKey = t.chips.map(c => `${c.text}:${c.state ?? ''}`).join('|')
      if (chipKey !== el.chipKey) {
        el.chipKey = chipKey
        el.chips.replaceChildren(
          ...t.chips.map(c => {
            const s = document.createElement('span')
            s.className = c.state ? `stc-chip is-${c.state}` : 'stc-chip'
            s.textContent = c.text
            return s
          }),
        )
      }
      el.bar.style.transform = `scaleX(${Math.max(0, Math.min(1, t.patience)).toFixed(3)})`
      el.root.classList.toggle('is-hurry', t.patience < 0.45 && t.patience >= 0.2)
      el.root.classList.toggle('is-leaving', t.patience < 0.2)
    }
    // 小票顺序跟队列
    let i = 0
    for (const t of list) {
      const el = this.els.get(t.id)
      if (el && this.row.children[i] !== el.root) this.row.insertBefore(el.root, this.row.children[i] ?? null)
      i++
    }
    for (const [id, el] of this.els) {
      if (seen.has(id)) continue
      this.els.delete(id)
      el.root.classList.add('is-gone')
      setTimeout(() => el.root.remove(), 320)
    }
    if (target !== this.target) {
      this.target = target
      for (const [id, el] of this.els) el.root.classList.toggle('is-target', id === target)
    }
  }

  setHint(text: string): void {
    if (text === this.hintText) return
    this.hintText = text
    this.hint.textContent = text
  }

  setServe(enabled: boolean, amount: number | null, label = '出餐'): void {
    const key = `${enabled}|${amount}|${label}`
    if (key === this.serveKey) return
    this.serveKey = key
    this.serveBtn.disabled = !enabled
    this.serveText.textContent = label
    this.serveAmt.textContent = amount == null ? '' : `¥${amount}`
  }

  dispose(): void {
    this.root.remove()
    this.sideRoot?.remove()
    this.els.clear()
  }

  private make(id: string): TicketEl {
    const root = document.createElement('div')
    root.className = 'stc-ticket is-new'
    root.setAttribute('role', 'button')
    const top = document.createElement('div')
    top.className = 'stc-ticket-top'
    const label = document.createElement('span')
    label.className = 'stc-label'
    const price = document.createElement('span')
    price.className = 'stc-price'
    top.append(label, price)
    const chips = document.createElement('div')
    chips.className = 'stc-chips'
    const wait = document.createElement('div')
    wait.className = 'stc-wait'
    const bar = document.createElement('i')
    wait.append(bar)
    root.append(top, chips, wait)
    root.addEventListener('pointerdown', e => {
      e.stopPropagation()
      this.on.pick(id)
    })
    return {root, label, price, chips, bar, key: '', chipKey: ''}
  }
}

/** 下一帧再去掉进场类，让过渡生效（不起动画循环，只借一次浏览器排帧）。 */
function requestFrame(fn: () => void): void {
  setTimeout(fn, 16)
}
