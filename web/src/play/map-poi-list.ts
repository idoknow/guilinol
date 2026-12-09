// 大地图右侧「兴趣点」列表（docs/gameplay-map-pins.md「兴趣点列表」）。一处一行；连锁分店、钓点、我的电动车这种
// 同类多处的，合成一行左右切换：行头写品牌 / 类别，下面一条「‹ 凤北路店 2/6 ›」。切换即选中（地图平移过去、弹出浮卡）。
// 键鼠：点箭头，或焦点在行上按 ← →（↑ ↓ 换行）；触屏：箭头可点区 42 px，也可以在行上左右滑。
// 只管 DOM 和本地的「当前是第几处」，选中后做什么、谁算选中都由 map.ts 决定。

import {formatDistance} from './gameplay-map-pins'

export interface PoiEntry {
  id: string
  x: number
  z: number
  /** 单独一行时的名字；合成一行时是切换条上的名字（如「凤北路店」「漓江·象鼻山段」）。 */
  name: string
  /** 悬停提示 */
  title: string
  /** 16 px 徽章 SVG */
  badge: string
  done?: boolean
  /** 赚钱 / 消费小图标 HTML 与读屏文字 */
  moneyHtml: string
  moneyText: string
}

export interface PoiRow {
  /** 合成一行时的标题（品牌 / 类别）；不给 = 普通行，entries 只有一个。 */
  carousel?: string
  entries: PoiEntry[]
}

export interface PoiSection {
  label: string
  rows: PoiRow[]
}

interface RowView {
  row: PoiRow
  idx: number
  main: HTMLButtonElement
  /** 整行元素：普通行就是 main，连锁行是外面的 .atlas-poi-cycle */
  el: HTMLElement
  at?: HTMLElement
  dist: HTMLElement
}

const SWIPE_PX = 36
const ARROW_L =
  '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M7.5 2.5 4 6l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
const ARROW_R =
  '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.5 2.5 8 6 4.5 9.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'

const esc = (s: string) =>
  s.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c] ?? c)

export function createPoiList(opts: {
  list: HTMLElement
  count: HTMLElement | null
  here(): {x: number; z: number}
  select(entry: PoiEntry): void
}) {
  const {list, count} = opts
  let views: RowView[] = []
  let byId = new Map<string, RowView>()
  let distX = Number.NaN,
    distZ = Number.NaN

  const cur = (v: RowView) => v.row.entries[v.idx]
  const distOf = (e: PoiEntry, p: {x: number; z: number}) => formatDistance(Math.hypot(e.x - p.x, e.z - p.z))

  function paint(v: RowView) {
    const e = cur(v)
    v.main.dataset.poiId = e.id
    v.main.title = v.row.carousel ? `${v.row.carousel} · ${e.title}` : e.title
    v.dist.textContent = distOf(e, opts.here())
    if (v.at) {
      const n = v.row.entries.length
      v.at.innerHTML = `<span class="atlas-poi-at-name">${esc(e.name)}</span><span class="atlas-poi-at-n ui-num">${v.idx + 1}/${n}</span>`
      v.at.setAttribute('aria-label', `第 ${v.idx + 1} 处，共 ${n} 处：${e.name}`)
    }
  }

  function cycle(v: RowView, step: number) {
    const n = v.row.entries.length
    if (n < 2) return
    v.idx = (v.idx + step + n) % n
    paint(v)
    opts.select(cur(v))
  }

  function rowEl(row: PoiRow, p: {x: number; z: number}): RowView {
    const e = row.entries[0]
    const main = document.createElement('button')
    main.type = 'button'
    main.className = 'atlas-poi-item'
    main.setAttribute('role', 'option')
    main.setAttribute('aria-selected', 'false')
    const name = row.carousel ?? e.name
    main.innerHTML = `<i class="atlas-poi-badge is-svg${e.done ? ' is-done' : ''}" aria-hidden="true">${e.badge}</i><span class="atlas-poi-name">${esc(name)}</span><span class="atlas-poi-money"${e.moneyText ? ` aria-label="${e.moneyText}"` : ''}>${e.moneyHtml}</span><span class="atlas-poi-dist ui-num">${distOf(e, p)}</span>`
    const v: RowView = {row, idx: 0, main, el: main, dist: main.querySelector('.atlas-poi-dist') as HTMLElement}
    main.onclick = () => opts.select(cur(v))
    if (!row.carousel || row.entries.length < 2) {
      paint(v)
      return v
    }
    // 连锁行：标题按钮 + 切换条。
    const box = document.createElement('div')
    box.className = 'atlas-poi-cycle'
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', `${row.carousel}，${row.entries.length} 处，左右切换`)
    const pager = document.createElement('div')
    pager.className = 'atlas-poi-pager'
    pager.innerHTML = `<button type="button" class="atlas-poi-arrow" data-step="-1" aria-label="上一处">${ARROW_L}</button><span class="atlas-poi-at" aria-live="polite"></span><button type="button" class="atlas-poi-arrow" data-step="1" aria-label="下一处">${ARROW_R}</button>`
    v.at = pager.querySelector('.atlas-poi-at') as HTMLElement
    v.at.onclick = () => opts.select(cur(v))
    for (const b of Array.from(pager.querySelectorAll<HTMLButtonElement>('.atlas-poi-arrow')))
      b.onclick = () => cycle(v, Number(b.dataset.step))
    main.addEventListener('keydown', ev => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return
      ev.preventDefault()
      ev.stopPropagation()
      cycle(v, ev.key === 'ArrowRight' ? 1 : -1)
    })
    // 横滑切换（触屏 / 触控板拖动）；竖向留给列表滚动。滑过之后吞掉随之而来的 click。
    let sx = 0,
      sy = 0,
      id = -1,
      swiped = false
    box.addEventListener('pointerdown', ev => {
      id = ev.pointerId
      sx = ev.clientX
      sy = ev.clientY
      swiped = false
    })
    box.addEventListener('pointerup', ev => {
      if (ev.pointerId !== id) return
      id = -1
      const dx = ev.clientX - sx,
        dy = ev.clientY - sy
      if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return
      swiped = true
      cycle(v, dx < 0 ? 1 : -1)
    })
    box.addEventListener('pointercancel', () => {
      id = -1
    })
    box.addEventListener(
      'click',
      ev => {
        if (!swiped) return
        swiped = false
        ev.stopPropagation()
        ev.preventDefault()
      },
      true,
    )
    box.append(main, pager)
    v.el = box
    paint(v)
    return v
  }

  return {
    /** 重建整张列表；连锁行默认显示 rows 里的第一处（调用方按近到远排好）。 */
    render(sections: readonly PoiSection[]) {
      const p = opts.here()
      distX = p.x
      distZ = p.z
      list.innerHTML = ''
      views = []
      byId = new Map()
      let total = 0
      for (const section of sections) {
        if (!section.rows.length) continue
        const sec = document.createElement('section')
        sec.className = 'atlas-pois-group'
        const h = document.createElement('h4')
        h.textContent = section.label
        sec.append(h)
        for (const row of section.rows) {
          const v = rowEl(row, p)
          views.push(v)
          for (const e of row.entries) byId.set(e.id, v)
          total += row.entries.length
          sec.append(v.el)
        }
        list.append(sec)
      }
      if (count) count.textContent = `${total}`
    },
    /** 走出 15 m 再刷新距离。 */
    syncDistances(force = false) {
      const p = opts.here()
      if (!force && Math.hypot(p.x - distX, p.z - distZ) < 15) return
      distX = p.x
      distZ = p.z
      for (const v of views) v.dist.textContent = distOf(cur(v), p)
    },
    /** 地图上选中了某处：所在行高亮，连锁行切到这一处。 */
    syncSelection(activeId: string | undefined, scrollIntoView = false) {
      const hit = activeId ? byId.get(activeId) : undefined
      if (hit && cur(hit).id !== activeId) {
        hit.idx = hit.row.entries.findIndex(e => e.id === activeId)
        paint(hit)
      }
      for (const v of views) {
        const active = v === hit
        v.main.setAttribute('aria-selected', String(active))
        v.main.classList.toggle('is-active', active)
        if (v.el !== v.main) v.el.classList.toggle('is-active', active)
        if (active && scrollIntoView) v.el.scrollIntoView({block: 'nearest'})
      }
    },
    /** 所有点位（含连锁行里没显示的），给「按位置找选中项」用。 */
    entries: () => views.flatMap(v => v.row.entries),
  }
}
