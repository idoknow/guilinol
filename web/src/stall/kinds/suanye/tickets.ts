/**
 * 酸嘢摊的面板：左列订单票（要什么果、什么粉、甩匀、斤两，做到哪样哪样打勾，耐心条），
 * 底部步骤条（夹果 切块 撒粉 摇匀 称重 打包）+ 提示条。
 */
import type {StallHost, StallOrder} from '../../contract'
import {EXACT, FRUITS, type FruitId, SEASONS, type SeasonId, SHAKES, type SuanyeSpec, weightName} from './sim'
import {type Step, STEPS} from './steps'
import type {SyState} from './state'

const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
const fruitName = (id: FruitId) => FRUITS.find(f => f.id === id)?.name ?? id
const seasonName = (id: SeasonId) => (SEASONS.find(s => s.id === id)?.name ?? id).replace('粉', '')

interface TixRow {
  el: HTMLElement
  bar: HTMLElement
  chips: HTMLElement[]
  keys: string[]
  left: number
}

export function createPanel(host: StallHost<SuanyeSpec>, onPick: (id: string) => void) {
  const root = document.createElement('div')
  root.className = 'sy'
  root.innerHTML = `
    <div class="sy-tix"></div>
    <ol class="sy-steps">${STEPS.map((t, i) => `<li data-n="${i + 1}"><span>${t}</span></li>`).join('')}<li class="sy-steps__wait"><span></span></li></ol>`
  host.panel.append(root)
  const tix = root.querySelector('.sy-tix') as HTMLElement
  // 订单搬到左列（底座有的话），底部只留一行步骤条：当前一步直接写这一步要干什么（不另起一行提示，免得压住台面）
  host.side?.append(tix)
  const stepRow = root.querySelector('.sy-steps') as HTMLElement
  const stepEls = Array.from(stepRow.querySelectorAll<HTMLElement>('li:not(.sy-steps__wait)'))
  const waitT = stepRow.querySelector('.sy-steps__wait span') as HTMLElement
  tix.addEventListener('click', e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')
    if (t?.dataset.id) onPick(t.dataset.id)
  })

  let tixKey = ''
  const rows = new Map<string, TixRow>()
  function renderTickets(list: readonly StallOrder<SuanyeSpec>[], sel: string | null) {
    const key = `${list.map(o => o.id).join(',')}|${sel}`
    if (key === tixKey) return
    tixKey = key
    rows.clear()
    tix.innerHTML = ''
    for (const o of list) {
      const s = o.spec
      const el = document.createElement('button')
      el.type = 'button'
      el.className = `sy-tk${o.id === sel ? ' is-sel' : ''}`
      el.dataset.id = o.id
      const chipKeys = [...s.fruits.map(f => `f:${f}`), ...s.season.map(x => `s:${x}`), 'shake', 'w']
      const chipText = [
        ...s.fruits.map(fruitName),
        ...s.season.map(seasonName),
        '甩匀',
        `${weightName(s.grams)} ${s.grams}克`,
      ]
      el.innerHTML = `<span class="sy-tk__top"><b>${esc(o.label)}</b><em>¥${o.price}</em></span><span class="sy-tk__chips">${chipText
        .map((t, i) => `<i data-k="${chipKeys[i]}">${esc(t)}</i>`)
        .join('')}</span><span class="sy-tk__bar"><i></i></span>`
      tix.append(el)
      rows.set(o.id, {
        el,
        bar: el.querySelector('.sy-tk__bar i') as HTMLElement,
        chips: Array.from(el.querySelectorAll<HTMLElement>('.sy-tk__chips i')),
        keys: chipKeys,
        left: -1,
      })
    }
  }

  let hintKey = ''
  let lastN = -1
  function render(
    s: SyState,
    st: Step,
    list: readonly StallOrder<SuanyeSpec>[],
    sel: string | null,
    waited: (id: string) => number,
  ) {
    renderTickets(list, sel)
    const hk = `${st.n}|${st.text}`
    if (hk !== hintKey) {
      hintKey = hk
      stepRow.classList.toggle('is-idle', !st.n)
      waitT.textContent = st.n ? '' : st.text
      stepEls.forEach((el, i) => {
        const t = i + 1 === st.n ? st.text : STEPS[i]
        const sp = el.firstElementChild as HTMLElement
        if (sp.textContent !== t) sp.textContent = t
      })
    }
    if (st.n !== lastN) {
      lastN = st.n
      stepEls.forEach((el, i) => {
        el.classList.toggle('is-done', i + 1 < st.n)
        el.classList.toggle('is-now', i + 1 === st.n)
      })
    }
    const cur = s.tubs[s.cur]
    const bag = s.bag
    for (const ord of list) {
      const r = rows.get(ord.id)
      if (!r) continue
      const left = Math.max(0, 1 - waited(ord.id) / Math.max(1, ord.patience))
      const lq = Math.round(left * 50) / 50
      if (lq !== r.left) {
        r.left = lq
        r.bar.style.setProperty('--left', String(lq))
        r.el.classList.toggle('is-late', lq < 0.3)
      }
      if (ord.id !== sel) continue
      const sp = ord.spec
      r.keys.forEach((key, i) => {
        let ok = false
        if (key.startsWith('f:'))
          ok = cur.fruits.has(key.slice(2) as FruitId) || bag.fruits.has(key.slice(2) as FruitId)
        else if (key.startsWith('s:'))
          ok = cur.season.has(key.slice(2) as SeasonId) || bag.season.has(key.slice(2) as SeasonId)
        else if (key === 'shake') ok = (cur.grams > 0 && cur.shakes >= SHAKES) || (bag.grams > 0 && bag.shake >= 1)
        else {
          ok = Math.abs(bag.grams - sp.grams) <= sp.grams * EXACT
          // 倒秤时这一格跟着秤走：已倒 / 要多少
          const wt =
            bag.grams >= 1 ? `${Math.round(bag.grams)} / ${sp.grams}克` : `${weightName(sp.grams)} ${sp.grams}克`
          if (r.chips[i].textContent !== wt) r.chips[i].textContent = wt
        }
        if (r.chips[i].classList.contains('is-ok') !== ok) r.chips[i].classList.toggle('is-ok', ok)
      })
    }
  }

  return {
    render,
    /** 重新进来时整张重画。 */
    reset() {
      tixKey = ''
    },
    dispose() {
      root.remove()
      tix.remove()
    },
  }
}
