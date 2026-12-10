/**
 * 渔利面板（`web/src/fishing/drawer.ts`）：右侧抽屉，四个分区「商店 / 背包 / 图鉴 / 地图」，商店下再分五类。
 * 样式走 theme.css 令牌（深色面板 + 白字、选中是宣纸签、唯一主动作朱红、金额赭石、数字等宽），见 fishing.css「渔利」段。
 * 底栏用 div 不用 <footer>：hud.css 把裸 footer 当右下署名（fixed + pointer-events:none），会把按钮拽走且点不了。
 */
import {getActiveSaveSnapshot} from '../game/save'
import {BAG_CAPACITY} from './limits'
import {dailyIncomeLimit, species, tabs, waters, xpThresholds} from './config'
import {buy, certification, inventory, journal, removeCatch, shop} from './inventory'
import {fishThumb} from './fish-model'

export const gradeClass = (grade: string) =>
  grade === 'legendary' ? 'g-l' : grade === 'high' ? 'g-r' : grade === 'junk' ? 'g-j' : 'g-c'
export const zoneName = {red: '红区 · 传说出没', blue: '蓝区 · 高级鱼', green: '绿区 · 常见鱼'} as Record<
  string,
  string
>
export const esc = (text: string) =>
  text.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c] ?? c)

const SECTIONS = ['商店', '背包', '图鉴', '地图'] as const
type Section = (typeof SECTIONS)[number]
const SHOP_TABS: readonly string[] = tabs

const ICON = {
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.8h5V7M6.8 7l.9 12.2h8.6l.9-12.2M10.2 10.5v5.6M13.8 10.5v5.6"/></svg>',
  eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>',
}

const SAY: Record<string, string> = {
  locked: '段位不够，先去钓几条',
  INSUFFICIENT_FUNDS: '钱不够',
  ALREADY_OWNED: '已经有了',
  PERSIST_FAILED: '存档失败，稍后再试',
  INVALID_ITEM: '这件已经不在背包里了',
}

type Deps = {
  /** 玩家当前所在钓点 id（地图上标「你在这」） */
  here: () => string | undefined
  /** 打开前：清掉抛竿输入 */
  beforeOpen: () => void
  /** 买了饵 / 装备之后：刷新钓鱼栏的饵下拉 */
  afterBuy: () => void
  /** 背包件数变了：刷新渔利按钮角标 */
  onChange: () => void
  inspect: (id: string) => void
}

export function createYuliDrawer(deps: Deps) {
  const el = document.createElement('aside')
  el.className = 'fx-drawer'
  el.hidden = true
  el.setAttribute('aria-label', '渔利')
  el.innerHTML = `<div class="yl-head">
      <div class="yl-title"><h2>渔利</h2><p class="yl-rank"><b></b><span class="yl-lv"></span><span class="yl-xp" aria-hidden="true"><i></i></span><span class="yl-xpn"></span></p></div>
      <div class="yl-wallet"><small>余额</small><b></b></div>
      <button type="button" class="yl-x" aria-label="关闭渔利">${ICON.close}</button>
    </div>
    <nav class="yl-tabs" aria-label="渔利分区">${SECTIONS.map(name => `<button type="button" data-sec="${name}" aria-label="${name}">${name}<span class="yl-badge" hidden></span></button>`).join('')}</nav>
    <nav class="yl-sub" aria-label="商店分类">${SHOP_TABS.map(name => `<button type="button" data-tab="${name}">${name}</button>`).join('')}</nav>
    <div class="yl-body"></div>
    <div class="yl-foot" hidden></div>`
  document.body.append(el)
  const $ = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel) as T
  const body = $('.yl-body'),
    foot = $('.yl-foot'),
    sub = $('.yl-sub')

  let section: Section = '商店',
    shopTab = SHOP_TABS[0],
    note: {text: string; tone: 'ok' | 'warn'} | undefined,
    mapPick = ''
  const filters: {rarity?: string; size?: string; water?: string; method?: string} = {}

  function open(tab?: string) {
    if (tab) select(tab)
    deps.beforeOpen()
    el.hidden = false
    document.body.dataset.fishMenu = '1'
    render()
  }
  function close() {
    el.hidden = true
    delete document.body.dataset.fishMenu
  }
  /** 「背包」「图鉴」「地图」是分区；「鱼饵」等商店分类落到商店分区 */
  function select(tab: string) {
    if ((SECTIONS as readonly string[]).includes(tab)) section = tab as Section
    else if (SHOP_TABS.includes(tab)) {
      section = '商店'
      shopTab = tab
    }
  }

  function render() {
    const save = getActiveSaveSnapshot(),
      fish = inventory(),
      rank = certification()
    const lo = xpThresholds[rank.level - 1] ?? 0,
      hi = xpThresholds[rank.level]
    $('.yl-rank b').textContent = rank.rank
    $('.yl-lv').textContent = `Lv ${rank.level}`
    $('.yl-xp i').style.transform =
      `scaleX(${hi === undefined ? 1 : Math.min(1, (fish.xp - lo) / Math.max(1, hi - lo)).toFixed(3)})`
    $('.yl-xpn').textContent = hi === undefined ? '满级' : `${fish.xp} / ${hi}`
    $('.yl-wallet b').textContent = `¥${save.money.toLocaleString('zh-CN')}`
    for (const b of Array.from(el.querySelectorAll<HTMLElement>('[data-sec]'))) {
      const on = b.dataset.sec === section
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', String(on))
    }
    const badge = $('[data-sec="背包"] .yl-badge')
    badge.hidden = !fish.bag.length
    badge.textContent = String(fish.bag.length)
    sub.hidden = section !== '商店'
    for (const b of Array.from(sub.querySelectorAll<HTMLElement>('[data-tab]'))) {
      const on = b.dataset.tab === shopTab
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', String(on))
    }
    foot.hidden = true
    foot.replaceChildren()
    const msg = note ? `<p class="yl-note ${note.tone}" role="status">${esc(note.text)}</p>` : ''
    note = undefined
    el.dataset.sec = section
    if (section === '背包') renderBag(msg)
    else if (section === '图鉴') renderBook()
    else if (section === '地图') renderMap()
    else renderShop(msg)
    deps.onChange()
  }

  function renderShop(msg: string) {
    const rows = shop(shopTab),
      fish = inventory()
    if (!rows.length) {
      body.innerHTML = `${msg}<p class="yl-empty">礼盒和特殊饵料陆续上架，敬请期待。</p>`
      return
    }
    body.innerHTML = `${msg}<ul class="yl-list">${rows
      .map(item => {
        const owned = item.tab !== '鱼饵' && fish.owned.includes(item.id),
          stock = item.tab === '鱼饵' ? (fish.bait[item.id] ?? 0) : 0
        const kind = 'kind' in item ? String(item.kind) : 'tier' in item ? `强度 ${item.tier} 级` : '配件'
        const effect = 'biteBonus' in item ? '咬口窗口加长' : 'redBonus' in item ? '红区多撑 0.4 秒' : ''
        const side = owned
          ? '<span class="yl-owned">已拥有</span>'
          : item.locked
            ? `<span class="yl-lockto">${esc(item.unlock)} 解锁</span>`
            : `<button type="button" class="yl-buy" data-buy="${item.id}" aria-label="买 ${esc(item.name)} ${item.price} 元">¥${item.price}</button>`
        return `<li class="yl-item${item.locked ? ' locked' : ''}">
          <div class="yl-info"><b>${esc(item.name)}</b><span>${esc(kind)}${effect ? ` · ${effect}` : ''}</span></div>
          <div class="yl-side">${stock ? `<span class="yl-stock">库存 ${stock}</span>` : ''}${side}</div></li>`
      })
      .join('')}</ul>`
  }

  function renderBag(msg: string) {
    const fish = inventory(),
      bag = fish.bag
    const total = bag.reduce((sum, item) => sum + item.price, 0)
    const todayLeft = Math.max(0, dailyIncomeLimit - (fish.day === today() ? fish.income : 0))
    const meter = `<div class="yl-cap"><span>背包 <b>${bag.length}</b> / ${BAG_CAPACITY}</span><span class="yl-capbar" aria-hidden="true"><i style="transform:scaleX(${(bag.length / BAG_CAPACITY).toFixed(3)})"></i></span><span>今日还能卖 ¥${todayLeft}</span></div>`
    if (!bag.length) {
      body.innerHTML = `${msg}${meter}<p class="yl-empty">背包空空。站到岸点抛一竿试试。</p>`
      return
    }
    body.innerHTML = `${msg}${meter}<ul class="yl-list">${bag
      .slice()
      .reverse()
      .map(item => {
        const row = species.find(s => s.id === item.speciesId),
          water = waters.find(w => w.id === item.water)
        const rare = !!row && ['high', 'legendary'].includes(item.grade)
        return `<li class="yl-item yl-fish ${gradeClass(item.grade)}">
          <span class="yl-thumb">${row ? `<img alt="" src="${fishThumb(row.id)}">` : '<i class="yl-junk"></i>'}</span>
          <div class="yl-info"><b>${esc(item.name)}</b>
            <span>${row ? `<i class="yl-tag">${row.rarity}</i>${row.size} · ${item.weight} kg` : '<i class="yl-tag">杂物</i>不入图鉴'}</span>
            <span class="yl-where">${esc(water?.name ?? '')}${item.method ? ` · ${esc(item.method)}` : ''}</span></div>
          <div class="yl-side">
            ${rare ? `<button type="button" class="yl-icon" data-inspect="${item.id}" aria-label="检视 ${esc(item.name)}" title="检视">${ICON.eye}</button>` : ''}
            <button type="button" class="yl-icon" data-drop="${item.id}" aria-label="丢弃 ${esc(item.name)}" title="丢弃">${ICON.trash}</button>
            <button type="button" class="yl-sell" data-sell="${item.id}" aria-label="卖 ${item.price} 元 · ${esc(item.name)}">卖 <b>¥${item.price}</b></button>
          </div></li>`
      })
      .join('')}</ul>`
    foot.hidden = false
    foot.innerHTML = `<div class="yl-sum"><small>共 ${bag.length} 件</small><b>¥${total}</b></div>
      <button type="button" class="yl-ghost" data-drop-all>全部丢弃</button>
      <button type="button" class="yl-cta" data-sell-all>全部卖出</button>`
  }

  function renderBook() {
    const book = journal(filters)
    const sel = (key: keyof typeof filters, label: string, opts: [string, string][]) =>
      `<select data-filter="${key}" aria-label="${label}"><option value="">${label}</option>${opts
        .map(([v, t]) => `<option value="${v}"${filters[key] === v ? ' selected' : ''}>${esc(t)}</option>`)
        .join('')}</select>`
    body.innerHTML = `<div class="yl-filters">${sel('rarity', '全部稀有度', [
      ['常见', '常见'],
      ['稀有', '稀有'],
      ['典藏', '典藏'],
    ])}${sel(
      'size',
      '全部体型',
      ['巨型', '大型', '中型', '小型', '微型'].map(s => [s, s]),
    )}${sel(
      'water',
      '全部水域',
      waters.map(w => [w.id, w.name]),
    )}${sel('method', '全部钓法', [
      ['路亚', '路亚'],
      ['台钓', '台钓'],
    ])}</div>
      <p class="yl-count"><span>已收集 <b>${book.collected}</b> / ${book.total} 种 · 显示 ${book.rows.length} 种</span></p>
      <div class="yl-grid">${book.rows
        .map(
          row =>
            `<button type="button" class="yl-card ${gradeClass(row.grade)}${row.collected ? '' : ' unknown'}" ${row.collected ? `data-inspect="${row.id}"` : 'disabled'}><img alt="" src="${fishThumb(row.id)}"><span>${row.number}</span><b>${row.collected ? esc(row.name) : '？？？'}</b><i class="yl-tag">${row.rarity}</i></button>`,
        )
        .join('')}</div>`
  }

  function renderMap() {
    const xs = waters.map(w => w.circle.x),
      zs = waters.map(w => w.circle.z)
    const x0 = Math.min(...xs) - 160,
      x1 = Math.max(...xs) + 160,
      z0 = Math.min(...zs) - 140,
      z1 = Math.max(...zs) + 140
    const W = 320,
      H = Math.max(160, Math.round((W * (z1 - z0)) / (x1 - x0)))
    const px = (x: number) => (((x - x0) / (x1 - x0)) * W).toFixed(1),
      pz = (z: number) => (((z - z0) / (z1 - z0)) * H).toFixed(1),
      here = deps.here()
    const pick = waters.find(w => w.id === mapPick) ?? waters.find(w => w.id === here) ?? waters[0]
    const fish = inventory()
    body.innerHTML = `<svg class="yl-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="钓鱼地图">${waters
      .map(
        w =>
          `<g class="fm-pt z-${w.zone}${w.id === pick.id ? ' on' : ''}" data-water="${w.id}"><circle cx="${px(w.circle.x)}" cy="${pz(w.circle.z)}" r="${w.id === pick.id ? 9 : 6}"/>${w.id === here ? `<circle class="fm-here" cx="${px(w.circle.x)}" cy="${pz(w.circle.z)}" r="13"/>` : ''}</g>`,
      )
      .join('')}</svg>
      <p class="yl-legend"><i class="z-red"></i>红 · 传说 3%<i class="z-blue"></i>蓝 · 高级<i class="z-green"></i>绿 · 常见为主</p>
      <div class="yl-water"><b>${esc(pick.name)}</b><span>${zoneName[pick.zone]} · 水深 ${pick.depth[0]}–${pick.depth[1]} m · ${pick.methods.join(' / ')}${pick.id === here ? ' · 你在这' : ''}</span>
      <div class="yl-chips">${pick.fish
        .map(id => {
          const row = species.find(s => s.id === id)
          return row
            ? `<i class="${gradeClass(row.grade)}">${fish.collected.includes(id) ? esc(row.name) : '？？？'}</i>`
            : ''
        })
        .join('')}</div></div>`
  }

  const say = (code: string, ok: string) => {
    note = code === 'OK' ? {text: ok, tone: 'ok'} : {text: SAY[code] ?? code, tone: 'warn'}
  }
  function sell(ids: string[]) {
    const bag = inventory().bag,
      picked = bag.filter(item => ids.includes(item.id)),
      sum = picked.reduce((s, item) => s + item.price, 0)
    say(
      removeCatch(ids, true).code,
      picked.length === 1 ? `卖出 ${picked[0].name} · +¥${sum}` : `卖出 ${picked.length} 件 · +¥${sum}`,
    )
  }

  el.addEventListener('change', event => {
    const target = event.target as HTMLSelectElement,
      key = target.dataset.filter as keyof typeof filters | undefined
    if (key) {
      filters[key] = target.value || undefined
      render()
    }
  })
  el.addEventListener('click', event => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('button,[data-water]')
    if (!target) return
    const d = target.dataset
    if (target.classList.contains('yl-x')) return close()
    if (d.sec) select(d.sec)
    else if (d.tab) select(d.tab)
    else if (d.water) mapPick = d.water
    else if (d.buy) {
      const name = shop(shopTab).find(item => item.id === d.buy)?.name ?? ''
      say(buy(d.buy).code, `已买入 ${name}`)
      deps.afterBuy()
    } else if (d.sell) sell([d.sell])
    else if ('sellAll' in d) sell(inventory().bag.map(item => item.id))
    else if (d.drop) say(removeCatch([d.drop], false).code, '已丢弃')
    else if ('dropAll' in d) {
      if (!confirm('丢弃背包里全部渔获？丢掉的不会返还。')) return
      say(
        removeCatch(
          inventory().bag.map(item => item.id),
          false,
        ).code,
        '背包已清空',
      )
    } else if (d.inspect) return deps.inspect(d.inspect)
    else return
    render()
  })

  return {
    el,
    open,
    close,
    render,
    get isOpen() {
      return !el.hidden
    },
  }
}

/** 渔获收入按北京时间自然日清零（同 inventory.ts removeCatch） */
function today() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
}
