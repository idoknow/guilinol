/**
 * 漓尚服饰的店面：右侧货架按「款」出卡（同款多色一张卡），按可用高度算一页放几张、左右翻页，不做长滚动。
 * 点卡即上身（先预编译再换装），点色点换色，主按钮买下 / 穿上；身上多件没买时给一键结账。
 */
import {OUTFIT_ITEMS_BY_ID, type EquippedOutfit, type OutfitItemDef, type OutfitPresetDef} from '../game/catalog'
import {equipOutfit, equipOutfitItem, equipOutfitPreset, executePurchase, quotePurchasePrice} from '../game/commerce'
import {getState} from '../game/state'
import {
  OUTFIT_SLOTS,
  OUTFIT_STYLES,
  STYLE_LABEL,
  fmtMoney,
  outfitItemTags,
  sameOutfit,
  type StyleFilter,
} from '../ui/shop/outfit-craft'
import type {BoutiqueCtx} from './context'
import {sfx} from './sfx'
import {el, esc} from './dom'
import {
  AISLES,
  CUT_OF,
  PIECE_COUNT,
  SETS,
  TONES,
  colorName,
  filterCuts,
  pickColorway,
  type Aisle,
  type Cut,
  type ToneFilter,
} from './stock'
import {itemFlat, lookFlat} from './swatch'

export const ICON = {
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5L8 12l6.5 6.5"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 5.5L16 12l-6.5 6.5"/></svg>',
  turn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 0 1 12-4.9M19 12a7 7 0 0 1-12 4.9"/><path d="M17.5 3.5v4h-4M6.5 20.5v-4h4"/></svg>',
  lens: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="12.8" r="3.4"/></svg>',
}

type Entry = {kind: 'cut'; cut: Cut} | {kind: 'set'; set: OutfitPresetDef}

const AISLE_TAB: Record<Exclude<Aisle, 'acc'>, string> = {top: 'top', bottom: 'bottom', shoes: 'shoes', sets: 'presets'}
const SOLD_COUNT: Record<Aisle, number> = {...PIECE_COUNT, sets: SETS.length}
const NONE: Record<string, string> = {hat: 'hat_none', bag: 'bag_none'}

const PURCHASE_FAIL: Record<string, string> = {
  INSUFFICIENT_FUNDS: '钱不够',
  IN_FLIGHT: '上一笔还在结',
  PRICE_MISMATCH: '价签刚换过，再点一次',
  PERSIST_FAILED: '存档没写进去，再试一次',
}

export interface ShopView {
  enter(aisle: Aisle): void
  leave(): void
  refresh(): void
  /** 当前货架对应的试衣台视角 */
  stageTab(): string
  key(event: KeyboardEvent): boolean
}

export function aisleForTab(tab: string | undefined): Aisle {
  switch (tab) {
    case 'bottom':
    case 'shoes':
      return tab
    case 'hat':
    case 'bag':
      return 'acc'
    case 'sets':
      return 'sets'
    default:
      return 'top'
  }
}

export function createShopView(ctx: BoutiqueCtx, panel: HTMLElement): ShopView {
  panel.innerHTML = `
    <nav class="bq-aisles" role="tablist">${AISLES.map(
      a =>
        `<button type="button" role="tab" data-aisle="${a.id}">${a.label}<small>${SOLD_COUNT[a.id]}</small></button>`,
    ).join('')}
      <button type="button" class="bq-icon bq-close" aria-label="离开">${ICON.close}</button>
    </nav>
    <div class="bq-filters">
      <div class="bq-styles">${['all', ...OUTFIT_STYLES.map(s => s.id)]
        .map(
          id =>
            `<button type="button" data-style="${id}">${id === 'all' ? '全部' : STYLE_LABEL[id as keyof typeof STYLE_LABEL]}</button>`,
        )
        .join('')}</div>
      <div class="bq-tones">${TONES.map(
        t =>
          `<button type="button" data-tone="${t.id}" style="--c:${t.dot}" aria-label="${t.label}" title="${t.label}"></button>`,
      ).join('')}</div>
    </div>
    <div class="bq-grid" role="list"></div>
    <div class="bq-pager">
      <button type="button" class="bq-icon" data-page="-1" aria-label="上一页">${ICON.prev}</button>
      <span class="bq-page-no"></span>
      <button type="button" class="bq-icon" data-page="1" aria-label="下一页">${ICON.next}</button>
    </div>
    <section class="bq-detail" aria-live="polite">
      <div class="bq-d-head"><b class="bq-d-name"></b><span class="bq-d-color"></span></div>
      <div class="bq-d-tags"></div>
      <div class="bq-colors"></div>
      <div class="bq-bag"></div>
      <div class="bq-d-act">
        <span class="bq-wallet"><small>余额</small><b></b></span>
        <button type="button" class="bq-buy"></button>
      </div>
    </section>`

  const grid = el<HTMLElement>(panel, '.bq-grid')
  const pageNo = el<HTMLElement>(panel, '.bq-page-no')
  const pager = el<HTMLElement>(panel, '.bq-pager')
  const filters = el<HTMLElement>(panel, '.bq-filters')
  const detail = el<HTMLElement>(panel, '.bq-detail')
  const nameEl = el<HTMLElement>(panel, '.bq-d-name')
  const colorEl = el<HTMLElement>(panel, '.bq-d-color')
  const tagsEl = el<HTMLElement>(panel, '.bq-d-tags')
  const colorsEl = el<HTMLElement>(panel, '.bq-colors')
  const bagEl = el<HTMLElement>(panel, '.bq-bag')
  const walletEl = el<HTMLElement>(panel, '.bq-wallet b')
  const buyBtn = el<HTMLButtonElement>(panel, '.bq-buy')

  let aisle: Aisle = 'top'
  let style: StyleFilter = 'all'
  let tone: ToneFilter = 'all'
  let page = 0
  let cols = 3
  let rows = 2
  let entries: Entry[] = []
  let selItem: OutfitItemDef | null = null
  let selSet: OutfitPresetDef | null = null
  let status: {text: string; tone: 'ok' | 'warn'} | null = null
  let nonce = 0
  let swiped = false

  const pageSize = () => Math.max(1, cols * rows)
  const pages = () => Math.max(1, Math.ceil(entries.length / pageSize()))

  function load(): void {
    entries =
      aisle === 'sets'
        ? SETS.map(set => ({kind: 'set', set}))
        : filterCuts(aisle, aisle === 'acc' ? 'all' : style, aisle === 'acc' ? 'all' : tone).map(cut => ({
            kind: 'cut',
            cut,
          }))
    page = Math.min(page, pages() - 1)
  }

  /** 进货架时默认选中身上那件，详情区不空着。 */
  function selectWorn(): void {
    selSet = null
    selItem = null
    if (aisle === 'sets') {
      const draft = ctx.draft()
      selSet = SETS.find(s => sameOutfit({...draft, ...s.items}, draft)) ?? null
      return
    }
    const slots = aisle === 'acc' ? (['hat', 'bag'] as const) : ([aisle] as const)
    for (const slot of slots) {
      const item = OUTFIT_ITEMS_BY_ID[ctx.draft()[slot]]
      if (item && CUT_OF.has(item.id)) {
        selItem = item
        return
      }
    }
  }

  function measure(): void {
    const w = grid.clientWidth
    const h = grid.clientHeight
    if (w < 40 || h < 40) return
    const touch = document.documentElement.dataset.inputMode === 'touch'
    // 矮屏（手机横屏）卡片只留名字，价钱看详情区
    const low = window.innerHeight <= 520
    const minW = low ? 100 : touch ? 96 : 118
    const gap = touch || low ? 8 : 10
    const nextCols = Math.max(2, Math.floor((w + gap) / (minW + gap)))
    const cardW = (w - gap * (nextCols - 1)) / nextCols
    const cardH = cardW * 0.84 + (low ? 20 : touch ? 34 : 44)
    const nextRows = Math.max(1, Math.floor((h + gap) / (cardH + gap)))
    // 行高撑满货架，不留底部空带
    grid.style.setProperty('--row-h', `${((h - gap * (nextRows - 1)) / nextRows).toFixed(1)}px`)
    if (nextCols === cols && nextRows === rows) return
    const first = page * pageSize()
    cols = nextCols
    rows = nextRows
    page = Math.floor(first / pageSize())
    grid.style.setProperty('--cols', String(cols))
    renderGrid(false)
  }
  const ro = new ResizeObserver(measure)

  function cardHtml(entry: Entry, index: number, local: number): string {
    const draft = ctx.draft()
    if (entry.kind === 'set') {
      const set = entry.set
      const on = sameOutfit({...draft, ...set.items}, draft)
      const owned = ctx.owns(set.id)
      return `<button type="button" role="listitem" class="bq-card${on ? ' is-on' : ''}${selSet === set ? ' is-sel' : ''}" data-i="${index}" style="--d:${local}">
        <span class="bq-tile">${lookFlat(set.items)}${owned ? '<em>已有</em>' : ''}</span>
        <span class="bq-name">${esc(set.name)}</span>
        <span class="bq-meta"><span>${esc(set.tag)}</span><b>${fmtMoney(set.price)}</b></span>
      </button>`
    }
    const cut = entry.cut
    const worn = cut.items.find(i => draft[i.slot] === i.id)
    const shown = worn ?? pickColorway(cut, tone)
    const owned = cut.items.some(i => ctx.owns(i.id))
    const sel = selItem && CUT_OF.get(selItem.id) === cut
    const dots = cut.items
      .slice(0, 6)
      .map(i => `<i style="--c:${i.colorHex}"></i>`)
      .join('')
    return `<button type="button" role="listitem" class="bq-card${worn ? ' is-on' : ''}${sel ? ' is-sel' : ''}" data-i="${index}" style="--d:${local}">
      <span class="bq-tile">${itemFlat(shown)}${owned ? '<em>已有</em>' : ''}</span>
      <span class="bq-name">${esc(cut.name)}</span>
      <span class="bq-meta"><span class="bq-dots">${dots}${cut.items.length > 6 ? '<i class="more"></i>' : ''}</span><b>${fmtMoney(cut.price)}</b></span>
    </button>`
  }

  function renderGrid(animate: boolean): void {
    const start = page * pageSize()
    const slice = entries.slice(start, start + pageSize())
    grid.classList.toggle('is-flip', animate)
    grid.innerHTML = slice.length
      ? slice.map((e, i) => cardHtml(e, start + i, i)).join('')
      : `<p class="bq-empty">这个风格下没有${TONES.find(t => t.id === tone)?.label ?? ''}的款，换个色系看看</p>`
    pageNo.textContent = `${page + 1} / ${pages()}`
    pager.classList.toggle('is-single', pages() <= 1)
  }

  function renderChrome(): void {
    for (const b of Array.from(panel.querySelectorAll<HTMLElement>('[data-aisle]'))) {
      b.setAttribute('aria-selected', String(b.dataset.aisle === aisle))
    }
    filters.hidden = aisle === 'acc' || aisle === 'sets'
    for (const b of Array.from(panel.querySelectorAll<HTMLElement>('[data-style]')))
      b.classList.toggle('is-on', b.dataset.style === style)
    for (const b of Array.from(panel.querySelectorAll<HTMLElement>('[data-tone]')))
      b.classList.toggle('is-on', b.dataset.tone === tone)
  }

  function unownedInDraft(): OutfitItemDef[] {
    const draft = ctx.draft()
    return OUTFIT_SLOTS.map(s => OUTFIT_ITEMS_BY_ID[draft[s]]).filter(
      (i): i is OutfitItemDef => Boolean(i) && i.price > 0 && !ctx.owns(i.id),
    )
  }

  function renderDetail(): void {
    const money = getState().money
    walletEl.textContent = fmtMoney(money)
    buyBtn.disabled = false
    buyBtn.className = 'bq-buy'
    if (selSet) {
      const set = selSet
      const owned = ctx.owns(set.id)
      nameEl.textContent = set.name
      colorEl.textContent = set.tag
      tagsEl.textContent = set.summary
      colorsEl.innerHTML = ''
      const worn = sameOutfit({...ctx.real(), ...set.items}, ctx.real())
      if (owned) {
        buyBtn.textContent = worn ? '已穿上' : '穿上整套'
        buyBtn.disabled = worn
        buyBtn.classList.add('is-quiet')
      } else if (money < set.price) {
        buyBtn.textContent = `还差 ${fmtMoney(set.price - money)}`
        buyBtn.disabled = true
      } else buyBtn.textContent = `买下整套 ${fmtMoney(set.price)}`
    } else if (selItem) {
      const item = selItem
      const cut = CUT_OF.get(item.id)
      nameEl.textContent = cut?.name ?? item.name
      colorEl.textContent = colorName(item)
      tagsEl.textContent = outfitItemTags(item, cut?.style ?? null).join(' · ')
      colorsEl.innerHTML = (cut?.items ?? [item])
        .map(
          i =>
            `<button type="button" class="bq-sw${i === item ? ' is-on' : ''}${ctx.owns(i.id) ? ' is-own' : ''}" data-item="${i.id}" style="--c:${i.colorHex}" aria-label="${esc(colorName(i) || i.name)}" title="${esc(colorName(i) || i.name)}"></button>`,
        )
        .join('')
      const owned = ctx.owns(item.id)
      const worn = ctx.real()[item.slot] === item.id
      if (owned) {
        buyBtn.textContent = worn ? '已穿上' : '穿上'
        buyBtn.disabled = worn
        buyBtn.classList.add('is-quiet')
      } else if (money < item.price) {
        buyBtn.textContent = `还差 ${fmtMoney(item.price - money)}`
        buyBtn.disabled = true
      } else buyBtn.textContent = `买下 ${fmtMoney(item.price)}`
    } else {
      nameEl.textContent = '挑一件上身看看'
      colorEl.textContent = ''
      tagsEl.textContent = ''
      colorsEl.innerHTML = ''
      buyBtn.textContent = '买下'
      buyBtn.disabled = true
    }
    detail.dataset.empty = String(!selSet && !selItem)

    const unowned = unownedInDraft()
    const total = unowned.reduce((n, i) => n + i.price, 0)
    const draft = ctx.draft()
    if (status) bagEl.innerHTML = `<span class="bq-status is-${status.tone}">${esc(status.text)}</span>`
    else if (unowned.length >= 2)
      bagEl.innerHTML = `<span>身上 ${unowned.length} 件没买 · ${fmtMoney(total)}</span><button type="button" class="bq-bag-buy"${money < total ? ' disabled' : ''}>${money < total ? '钱不够' : '全部买下'}</button>`
    else if (!unowned.length && !sameOutfit(draft, ctx.real()))
      bagEl.innerHTML = `<span>这身都是你的</span><button type="button" class="bq-bag-wear">穿上这身</button>`
    else bagEl.innerHTML = ''
  }

  function renderAll(animate = false): void {
    renderChrome()
    renderGrid(animate)
    renderDetail()
  }

  function say(text: string, tone: 'ok' | 'warn'): void {
    status = {text, tone}
    renderDetail()
    window.setTimeout(() => {
      if (status?.text !== text) return
      status = null
      renderDetail()
    }, 2200)
  }

  function wear(item: OutfitItemDef, quiet = false): void {
    selItem = item
    selSet = null
    const draft = ctx.draft()
    const next = {
      ...draft,
      [item.slot]: draft[item.slot] === item.id && NONE[item.slot] && aisle === 'acc' ? NONE[item.slot] : item.id,
    }
    ctx.hooks.onStageTabChange?.(item.slot)
    void ctx.tryOn(next).then(() => renderGrid(false))
    if (!quiet) sfx.swish(0)
    renderGrid(false)
    renderDetail()
  }

  function wearSet(set: OutfitPresetDef): void {
    selSet = set
    selItem = null
    ctx.hooks.onStageTabChange?.('presets')
    void ctx.tryOn({...ctx.draft(), ...set.items}).then(() => renderGrid(false))
    sfx.swish(2)
    renderGrid(false)
    renderDetail()
  }

  function purchase(itemType: 'outfit_item' | 'outfit_preset', itemId: string, price: number): boolean {
    const shopId = ctx.shopId()
    const res = executePurchase({
      shopId,
      itemType,
      itemId,
      expectedPrice: quotePurchasePrice(itemType, itemId) ?? price,
      idempotencyKey: `${shopId}:${itemType}:${itemId}:${Date.now().toString(36)}${++nonce}`,
    })
    if (res.ok) return true
    sfx.miss()
    say(PURCHASE_FAIL[res.code] ?? '没买成，再试一次', 'warn')
    return false
  }

  function onBuy(): void {
    if (selSet) {
      const set = selSet
      if (ctx.owns(set.id)) {
        if (equipOutfitPreset(set.id)) sfx.tap()
        return
      }
      if (purchase('outfit_preset', set.id, set.price)) {
        equipOutfitPreset(set.id)
        sfx.till()
        say(`买下「${set.name}」，已穿上`, 'ok')
      }
      return
    }
    const item = selItem
    if (!item) return
    if (ctx.owns(item.id)) {
      if (equipOutfitItem(item.id)) sfx.tap()
      if (ctx.draft()[item.slot] !== item.id) void ctx.tryOn({...ctx.draft(), [item.slot]: item.id})
      return
    }
    if (ctx.draft()[item.slot] !== item.id) void ctx.tryOn({...ctx.draft(), [item.slot]: item.id})
    if (purchase('outfit_item', item.id, item.price)) {
      sfx.till()
      say(`买下 ${item.name}`, 'ok')
    }
  }

  function onBuyBag(): void {
    const list = unownedInDraft()
    let bought = 0
    for (const item of list) {
      if (!purchase('outfit_item', item.id, item.price)) break
      bought++
    }
    if (bought === list.length) equipOutfit(ctx.draft() as EquippedOutfit)
    if (bought) {
      sfx.till()
      if (bought === list.length) say(`${bought} 件全部买下，穿上了`, 'ok')
    }
  }

  function turnPage(dir: number): void {
    const next = Math.min(pages() - 1, Math.max(0, page + dir))
    if (next === page) return
    page = next
    sfx.page()
    renderGrid(true)
  }

  panel.addEventListener('click', event => {
    const t = event.target as HTMLElement
    const aisleBtn = t.closest<HTMLElement>('[data-aisle]')
    if (aisleBtn) {
      const next = aisleBtn.dataset.aisle as Aisle
      if (next === aisle) return
      aisle = next
      page = 0
      load()
      selectWorn()
      ctx.hooks.onStageTabChange?.(view.stageTab())
      sfx.tap()
      renderAll(true)
      return
    }
    if (t.closest('.bq-close')) return ctx.close('user')
    const styleBtn = t.closest<HTMLElement>('[data-style]')
    if (styleBtn) {
      style = styleBtn.dataset.style as StyleFilter
      page = 0
      load()
      sfx.tap()
      renderAll(true)
      return
    }
    const toneBtn = t.closest<HTMLElement>('[data-tone]')
    if (toneBtn) {
      const next = toneBtn.dataset.tone as ToneFilter
      tone = tone === next ? 'all' : next
      page = 0
      load()
      sfx.tap()
      renderAll(true)
      return
    }
    const pageBtn = t.closest<HTMLElement>('[data-page]')
    if (pageBtn) return turnPage(Number(pageBtn.dataset.page))
    const card = t.closest<HTMLElement>('.bq-card')
    if (card) {
      if (swiped) return
      const entry = entries[Number(card.dataset.i)]
      if (!entry) return
      if (entry.kind === 'set') return wearSet(entry.set)
      const worn = entry.cut.items.find(i => ctx.draft()[i.slot] === i.id)
      return wear(worn && aisle !== 'acc' ? worn : (worn ?? pickColorway(entry.cut, tone)))
    }
    const sw = t.closest<HTMLElement>('.bq-sw')
    if (sw) {
      const item = OUTFIT_ITEMS_BY_ID[sw.dataset.item ?? '']
      if (!item) return
      const idx = CUT_OF.get(item.id)?.items.indexOf(item) ?? 0
      sfx.swish(idx % 5)
      return wear(item, true)
    }
    if (t.closest('.bq-buy')) return onBuy()
    if (t.closest('.bq-bag-buy')) return onBuyBag()
    if (t.closest('.bq-bag-wear')) {
      if (equipOutfit(ctx.draft() as EquippedOutfit)) sfx.tap()
    }
  })

  // 桌面悬停预编译：鼠标停在卡上就先把那身衣服的着色器编好。
  grid.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse') return
    const card = (event.target as HTMLElement).closest<HTMLElement>('.bq-card')
    const entry = card && entries[Number(card.dataset.i)]
    if (!entry) return
    if (entry.kind === 'set') ctx.warm({...ctx.draft(), ...entry.set.items})
    else {
      const item = pickColorway(entry.cut, tone)
      ctx.warm({...ctx.draft(), [item.slot]: item.id})
    }
  })

  // 触屏横扫翻页。
  let sx = 0
  let sy = 0
  grid.addEventListener('pointerdown', event => {
    sx = event.clientX
    sy = event.clientY
    swiped = false
  })
  grid.addEventListener('pointerup', event => {
    const dx = event.clientX - sx
    const dy = event.clientY - sy
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swiped = true
      turnPage(dx < 0 ? 1 : -1)
      window.setTimeout(() => (swiped = false), 0)
    }
  })

  const view: ShopView = {
    enter(next) {
      aisle = next
      style = 'all'
      tone = 'all'
      page = 0
      status = null
      load()
      selectWorn()
      ro.observe(grid)
      renderAll(false)
      measure()
    },
    leave() {
      ro.disconnect()
      grid.innerHTML = ''
    },
    refresh() {
      renderGrid(false)
      renderDetail()
    },
    stageTab() {
      if (aisle === 'acc') return selItem?.slot ?? 'hat'
      return AISLE_TAB[aisle]
    },
    key(event) {
      if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
        turnPage(event.code === 'ArrowLeft' ? -1 : 1)
        return true
      }
      return false
    },
  }
  return view
}
