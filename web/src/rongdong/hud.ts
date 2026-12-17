/**
 * 七彩溶洞的界面：左上出洞，右上三盏灯芯和洞册，靠近镜石时底部出两个转向键（触屏挪到右下拇指区），
 * 走近沉积弹一张小卡，洞册面板列八种沉积。演出时整层淡出。
 */
import {SPECIMENS, TARGETS} from './cave/layout'

const SVG = (body: string): string =>
  `<svg class="rd-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

const ICON = {
  // 洞口拱 + 往外的箭头
  leave: SVG('<path d="M4.5 20v-7.5a7.5 7.5 0 0 1 15 0V20"/><path d="M15 15.5H8.5"/><path d="M11 13l-2.5 2.5L11 18"/>'),
  // 书脊 + 一根钟乳
  book: SVG(
    '<path d="M5.5 18.5V5.6A1.6 1.6 0 0 1 7.1 4h10.4v12.4H7.3a1.8 1.8 0 0 0-1.8 2.1 1.8 1.8 0 0 0 1.8 1.5h10.2"/><path d="M10 7.5h4.5l-2.25 5z"/>',
  ),
  ccw: SVG('<path d="M7 8.6a6.6 6.6 0 1 1-1.4 6.2"/><path d="M7.4 4.2l-.4 4.4 4.4.4"/>'),
  cw: SVG('<path d="M17 8.6a6.6 6.6 0 1 0 1.4 6.2"/><path d="M16.6 4.2l.4 4.4-4.4.4"/>'),
  close: SVG('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>'),
}

const WICK_CSS: Record<string, string> = {red: '#ff5a3a', green: '#3dffa0', violet: '#9a6bff'}

/** 自己拼的 DOM，元素一定在；缺了直接报错 */
function pick(root: ParentNode, sel: string): HTMLElement {
  const el = root.querySelector<HTMLElement>(sel)
  if (!el) throw new Error(`rongdong hud: missing ${sel}`)
  return el
}
export type CaveHud = ReturnType<typeof createHud>

export function createHud(
  root: HTMLElement,
  hooks: {leave(): void; turn(dir: 1 | -1): void; book(open: boolean): void},
) {
  const hud = document.createElement('div')
  hud.className = 'rd-hud'
  hud.innerHTML = `
    <button class="rd-leave" type="button">${ICON.leave}<span>出洞</span><kbd>Esc</kbd></button>
    <div class="rd-top">
      <div class="rd-wicks">${TARGETS.map(t => `<i class="rd-wick" style="--c:${WICK_CSS[t.color]}" data-id="${t.id}"></i>`).join('')}</div>
      <button class="rd-book-btn" type="button" aria-label="洞册">${ICON.book}<span></span></button>
    </div>
    <div class="rd-line"></div>
    <div class="rd-card"><b></b><span></span></div>
    <div class="rd-turn">
      <button type="button" data-dir="-1" aria-label="左转镜石">${ICON.ccw}<kbd>Q</kbd></button>
      <button type="button" data-dir="1" aria-label="右转镜石"><kbd>E</kbd>${ICON.cw}</button>
    </div>
    <div class="rd-book" role="dialog" aria-label="洞册">
      <div class="rd-book-panel">
        <div class="rd-book-head"><h2>洞册<small></small></h2><button class="rd-book-close" type="button" aria-label="合上">${ICON.close}</button></div>
        <ol>${SPECIMENS.map((s, i) => `<li data-id="${s.id}" data-found="0"><i>${String(i + 1).padStart(2, '0')}</i><b></b><span></span></li>`).join('')}</ol>
      </div>
    </div>`
  root.appendChild(hud)
  const stick = document.createElement('div')
  stick.className = 'rd-stick'
  root.appendChild(stick)
  const veil = document.createElement('div')
  veil.className = 'rd-veil'
  root.appendChild(veil)

  const q = <E extends HTMLElement>(s: string): E => hud.querySelector(s) as E
  const leave = q<HTMLButtonElement>('.rd-leave')
  const bookBtn = q<HTMLButtonElement>('.rd-book-btn')
  const bookCount = pick(bookBtn, 'span')
  const line = q<HTMLElement>('.rd-line')
  const card = q<HTMLElement>('.rd-card')
  const turn = q<HTMLElement>('.rd-turn')
  const book = q<HTMLElement>('.rd-book')
  const bookSmall = pick(book, 'small')
  const stop = (e: Event): void => e.stopPropagation()
  hud.querySelectorAll('button').forEach(b => {
    b.addEventListener('pointerdown', stop)
  })
  leave.addEventListener('click', () => hooks.leave())
  let bookOpen = false
  const setBook = (on: boolean): void => {
    bookOpen = on
    book.dataset.on = on ? '1' : '0'
    hooks.book(on)
  }
  bookBtn.addEventListener('click', () => setBook(!bookOpen))
  book.addEventListener('pointerdown', e => {
    e.stopPropagation()
    if (e.target === book) setBook(false)
  })
  q<HTMLButtonElement>('.rd-book-close').addEventListener('click', () => setBook(false))
  turn.querySelectorAll<HTMLButtonElement>('button').forEach(b => {
    b.addEventListener('click', () => hooks.turn(Number(b.dataset.dir) as 1 | -1))
  })

  let lineT = 0
  let cardT = 0
  const queue: {name: string; text: string}[] = []
  const showCard = (c: {name: string; text: string}): void => {
    pick(card, 'b').textContent = c.name
    pick(card, 'span').textContent = c.text
    card.dataset.on = '1'
    cardT = 3.4
  }

  return {
    stick,
    get bookOpen() {
      return bookOpen
    },
    setBook,
    setLit(lit: ReadonlySet<string>): void {
      hud.querySelectorAll<HTMLElement>('.rd-wick').forEach(w => {
        w.dataset.lit = lit.has(w.dataset.id ?? '') ? '1' : '0'
      })
    },
    setFound(found: ReadonlySet<string>, pop = false): void {
      bookCount.textContent = `${found.size}/${SPECIMENS.length}`
      bookSmall.textContent = `${found.size}/${SPECIMENS.length}`
      book.querySelectorAll<HTMLElement>('li').forEach(li => {
        const s = SPECIMENS.find(x => x.id === li.dataset.id)
        if (!s) return
        const on = found.has(s.id)
        li.dataset.found = on ? '1' : '0'
        pick(li, 'b').textContent = on ? s.name : '未见'
        pick(li, 'span').textContent = on ? s.line : ''
      })
      if (pop) {
        bookBtn.dataset.pop = '0'
        void bookBtn.offsetWidth
        bookBtn.dataset.pop = '1'
      }
    },
    showTurn(on: boolean): void {
      const v = on ? '1' : '0'
      if (turn.dataset.on !== v) turn.dataset.on = v
    },
    line(text: string, sec: number): void {
      line.textContent = text
      line.dataset.on = '1'
      lineT = sec
    },
    card(name: string, text: string): void {
      if (cardT > 0) queue.push({name, text})
      else showCard({name, text})
    },
    cine(on: boolean): void {
      root.dataset.cine = on ? '1' : '0'
    },
    progress(k: number): void {
      veil.style.setProperty('--p', `${Math.round(k * 100)}%`)
    },
    reveal(): void {
      veil.dataset.off = '1'
    },
    cover(): void {
      veil.dataset.off = '0'
    },
    update(dt: number): void {
      if (lineT > 0) {
        lineT -= dt
        if (lineT <= 0) line.dataset.on = '0'
      }
      const cardWas = cardT
      if (cardT > 0) cardT -= dt
      if (cardWas > 0 && cardT <= 0) {
        card.dataset.on = '0'
        const next = queue.shift()
        if (next) setTimeout(() => showCard(next), 450)
      }
    },
    dispose(): void {
      hud.remove()
      stick.remove()
      veil.remove()
    },
  }
}
