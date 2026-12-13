/**
 * 做单视图的屏幕按键（docs/stall.md「做单」）：底中一排主料、右侧一列调料（这两组只在桌面显示，当快捷键图），
 * 右下右手拇指位一个主操作大键（两端都有）。按下 / 松开按 `code` 交给工作台的 `onKey`，跟按键盘走同一条路；
 * 主操作键先问 `thumbHit`：触屏准星正对着能点的东西时，它接手当「点准星」用，不再发键。
 */
import type {StallPad, StallPads} from '../contract'

type Send = (code: string, down: boolean) => void
/** 主操作键按下 / 松开：返回 true 表示底座接手（点准星），这一按不再当键发。 */
type ThumbHit = (down: boolean) => boolean

function padSig(p: StallPad | null | undefined): string {
  return p
    ? `${p.code}|${p.text}|${p.key ?? ''}|${p.color ?? ''}|${p.icon ? p.icon.length : 0}|${p.hot ? 1 : 0}${p.dim ? 1 : 0}`
    : ''
}

export function createPads(send: Send, thumbHit?: ThumbHit) {
  const mid = document.createElement('div')
  mid.className = 'stall-pads stall-pads--mid'
  const right = document.createElement('div')
  right.className = 'stall-pads stall-pads--right'
  const thumb = document.createElement('div')
  thumb.className = 'stall-thumb'

  // 一根手指 / 鼠标按着哪个键：松开、取消、丢捕获都要发 up（主操作键被接手的记成 AIM）
  const AIM = '\u0000aim'
  const pressed = new Map<number, string>()
  const up = (id: number) => {
    const code = pressed.get(id)
    if (code == null) return
    pressed.delete(id)
    if (code === AIM) thumbHit?.(false)
    else send(code, false)
  }
  const wire = (host: HTMLElement) => {
    host.addEventListener('pointerdown', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-code]')
      if (!b || pressed.has(e.pointerId)) return
      // 不抢焦点：键盘还在做单视图上
      e.preventDefault()
      try {
        b.setPointerCapture(e.pointerId)
      } catch {
        // 指针已经没了（极快的轻点）：照样按一下，松手由 pointerup 收
      }
      const code = b.dataset.code as string
      b.classList.add('is-down')
      if (host === thumb && thumbHit?.(true)) {
        pressed.set(e.pointerId, AIM)
        return
      }
      pressed.set(e.pointerId, code)
      send(code, true)
    })
    const release = (e: PointerEvent) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-code]')
      b?.classList.remove('is-down')
      up(e.pointerId)
    }
    host.addEventListener('pointerup', release)
    host.addEventListener('pointercancel', release)
    host.addEventListener('lostpointercapture', release)
    host.addEventListener('contextmenu', e => e.preventDefault())
  }
  wire(mid)
  wire(right)
  wire(thumb)

  // 原地更新：按住倒秤时字在变，按钮不能换成新的（会丢指针捕获）
  const fill = (host: HTMLElement, list: readonly StallPad[], cls: string) => {
    while (host.children.length > list.length) host.lastElementChild?.remove()
    list.forEach((p, i) => {
      let b = host.children[i] as HTMLButtonElement | undefined
      if (!b) {
        b = document.createElement('button')
        b.type = 'button'
        b.tabIndex = -1
        b.className = cls
        b.append(document.createElement('i'), document.createElement('span'), document.createElement('kbd'))
        host.append(b)
      }
      const [ic, t, k] = Array.from(b.children) as HTMLElement[]
      if (b.dataset.code !== p.code) b.dataset.code = p.code
      b.classList.toggle('is-hot', !!p.hot)
      b.classList.toggle('is-dim', !!p.dim)
      const icKey = p.icon ?? `dot:${p.color ?? ''}`
      if (ic.dataset.k !== icKey) {
        ic.dataset.k = icKey
        ic.className = p.icon ? 'stall-pad__ic' : 'stall-pad__ic is-dot'
        ic.innerHTML = p.icon ?? ''
        if (p.color) ic.style.setProperty('--dot', p.color)
      }
      if (t.textContent !== p.text) t.textContent = p.text
      if (k.textContent !== (p.key ?? '')) k.textContent = p.key ?? ''
      k.hidden = !p.key
    })
  }

  let midSig = ''
  let rightSig = ''
  let thumbSig = ''
  return {
    mid,
    right,
    thumb,
    set(p: StallPads) {
      const ms = (p.mid ?? []).map(padSig).join('/')
      if (ms !== midSig) {
        midSig = ms
        fill(mid, p.mid ?? [], 'stall-pad')
      }
      const rs = (p.right ?? []).map(padSig).join('/')
      if (rs !== rightSig) {
        rightSig = rs
        fill(right, p.right ?? [], 'stall-pad')
      }
      const ts = padSig(p.thumb)
      if (ts !== thumbSig) {
        thumbSig = ts
        fill(thumb, p.thumb ? [p.thumb] : [], 'stall-thumb__btn')
      }
    },
    /** 视图关掉：按着的全部松开。 */
    releaseAll() {
      for (const id of [...pressed.keys()]) up(id)
      for (const b of [mid, right, thumb])
        for (const el of Array.from(b.querySelectorAll('.is-down'))) el.classList.remove('is-down')
    },
    clear() {
      this.releaseAll()
      midSig = rightSig = thumbSig = ''
      mid.textContent = ''
      right.textContent = ''
      thumb.textContent = ''
    },
  }
}
