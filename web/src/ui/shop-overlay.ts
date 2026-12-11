/**
 * 商店抽屉（服装店 / 电驴行 / 烟铺，加上随身衣橱、个人车库、充修工位）：左边 360° 展台，右边一块深色圆角抽屉。
 *
 * 抽屉自上而下：店名 + 余额 + 离开键 → 状态条（我的车 / 随身烟盒）→ 页签 → 风格筛选（服装）→ 提示行 → 货架 → 底部主操作。
 * 货架读法在 `shop/cards.ts`，卡片画法在 `shop/card-view.ts`，服装工艺色卡在 `shop/outfit-craft.ts`；这里管开关、
 * 预览、试搭与买卖（原子购买、购买中禁用、已拥有改为穿戴 / 选用、关店回滚预览，见 docs/commerce-shops-spec.md §2.3–2.4）。
 * 自由试衣台（IDOK-674 R2）：服装店和衣橱共用一份跨槽位试搭 `previewDraft`，展台底部试搭条给随机混搭 / 还原 / 穿上这套。
 */

import './shop/outfit-craft.css'
import './shop-overlay.css'
import {mountBoutique} from '../boutique'
import type {FittingMood} from '../walk/fitting-stage'
import {getActiveSaveSnapshot} from '../game/save'
import {brandOf} from '../smoke/data'
import {
  DEFAULT_EQUIPPED_OUTFIT,
  EBIKE_VISUAL_CATALOG,
  OUTFIT_ITEMS,
  OUTFIT_ITEMS_BY_ID,
  OUTFIT_PRESETS,
  PERSONAL_EBIKE_MODELS,
  type EquippedOutfit,
  type OutfitItemDef,
  type OutfitSlot,
  type PersistedEbikeVisual,
  type PersonalEbikeModelId,
} from '../game/catalog'
import {
  equipOutfit,
  equipOutfitItem,
  equipOutfitPreset,
  executePurchase,
  quotePurchasePrice,
  revertEbikeSlot,
  selectActivePersonalVehicle,
  setAutoHelmetOnRide,
} from '../game/commerce'
import {getShop, MOD_GARAGE_SHOP_ID, nearestShopPhrase, SMOKE_SHOP_ID, type ShopTriggerDef} from '../game/shops'
import {emit, getState, onState, setActiveShop, type GameState} from '../game/state'
import {buildCards, isOutfitShelf, type RenderCard, type ShelfQuery} from './shop/cards'
import {cardElement, contextHtml, sectionElement} from './shop/card-view'
import {
  BENCH_TABS,
  type BenchFocus,
  benchCards,
  benchFlex,
  benchFocusOf,
  canRevert,
  renderBenchHead,
} from './shop/mod-bench'
import {
  craftSwatchHtml,
  fmtMoney,
  lumaOf,
  OUTFIT_SLOTS,
  OUTFIT_STYLES,
  type OutfitStyleId,
  outfitStyleOf,
  pickRandom,
  SLOT_LABELS,
  type StyleFilter,
  sameOutfit,
} from './shop/outfit-craft'

export {outfitStyleOf, type OutfitStyleId} from './shop/outfit-craft'

export type ShopOverlayMode = 'smoke' | 'shop' | 'service' | 'wardrobe' | 'garage'
export type ShopCloseReason = 'user' | 'esc' | 'fly' | 'teleport' | 'testride'

export interface ShopOverlayHooks {
  onBeforeOpen?: (shop: ShopTriggerDef | null, mode: ShopOverlayMode, stageEl: HTMLElement) => void
  onAfterClose?: (shopId: string, reason: ShopCloseReason) => void
  onOrbitDrag?: (dx: number, dy: number) => void
  onOrbitZoom?: (delta: number) => void
  onStageTabChange?: (tab: string) => void
  onViewPreset?: (preset: 'front' | 'back' | 'reset') => void
  onPreviewOutfit?: (equipped: EquippedOutfit) => void
  onPreviewRollback?: (equipped: EquippedOutfit) => void
  onPreviewEbike?: (preview: {modelId: PersonalEbikeModelId; visual: PersistedEbikeVisual}) => void
  onStartTestRide?: (shopId: string, modelId: PersonalEbikeModelId) => void
  onSummonVehicle?: (vehicleId?: string) => void
  /** 改装台：选中一件时镜头看向哪儿。 */
  onBenchFocus?: (focus: BenchFocus) => void
  /** 改装台：选中一件后的试演（烧胎烟循环试烧胎、喇叭响一声）；`slot` 为空表示停。 */
  onBenchDemo?: (slot: string | undefined, visual?: PersistedEbikeVisual) => void
  /** 改装台：装上 / 卸下一件之后（前后炫酷值，给火花、扳手声、升档）。 */
  onModInstalled?: (info: {before: number; after: number; focus: BenchFocus}) => void
  /** 改装台表头「出街炸街」（抽屉已关）。 */
  onStartStreetShow?: () => void
  /** 服装店（漓尚）专用：把一身预编译进渲染器，换装不卡帧。 */
  onWarmOutfit?: (equipped: EquippedOutfit) => Promise<void>
  /** 服装店街拍局：舞台调色 / 微震 / 截下一帧。 */
  onStageMood?: (mood: FittingMood | null) => void
  onStageKick?: (strength: number) => void
  onStageCapture?: (cb: (canvas: HTMLCanvasElement) => void) => boolean
}

export interface ShopOverlayHandle {
  root: HTMLElement
  openShop: (shopId: string, initialTab?: string) => boolean
  openServiceBay: (shopId: string) => boolean
  openSmoke: (message?: string, shopId?: string) => boolean // shopId：站着的那家烟铺，缺省十字街总店
  openWardrobe: () => boolean
  openGarage: () => boolean
  setFacingBack: (back: boolean) => void
  close: (reason?: ShopCloseReason) => void
  isOpen: () => boolean
  /** 店开着时主循环每帧调用（服装店街拍局计时）。 */
  tick: (dt: number) => void
  dispose: () => void
}

const SERVICE_VERB: Readonly<Record<string, string>> = {
  slow_charge: '免费充电',
  fast_charge: '快充',
  full_repair: '维修',
  full_service: '充电 + 维修',
}

/** 主按钮写清楚「点了会发生什么 + 多少钱」。 */
function buyLabel(card: RenderCard): string {
  const price = card.price > 0 ? ` · ${fmtMoney(card.price)}` : ''
  switch (card.itemType) {
    case 'ebike_upgrade':
      return `安装${price}`
    case 'ebike_visual':
      return `购买并装上${price}`
    case 'ebike_service':
      return `${SERVICE_VERB[card.itemId] ?? '确认'}${price}`
    case 'outfit_item':
    case 'outfit_preset':
      return card.price > 0 ? `购买并穿上${price}` : '免费领取并穿上'
    case 'cigarette_pack':
      return `买一包${price}`
    default:
      return card.price > 0 ? `购买${price}` : '免费领取'
  }
}

export function mountShopOverlay(hooks: ShopOverlayHooks = {}): ShopOverlayHandle {
  const boutique = mountBoutique(hooks)
  const root = document.createElement('section')
  root.className = 'shop-overlay'
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', '商圈店铺')
  root.innerHTML = `
    <div class="shop-stage" aria-label="360度展示台">
      <div class="shop-stage-top">
        <span class="shop-orbit-pill"><span class="shop-orbit-desktop">拖动旋转 · 滚轮缩放</span><span class="shop-orbit-touch">拖动旋转 · 双指缩放</span></span>
        <div class="shop-stage-views" role="group" aria-label="试衣视角" hidden>
          <button type="button" class="shop-view-btn shop-view-flip" aria-pressed="false">看背面</button>
          <button type="button" class="shop-view-btn shop-view-reset">复位</button>
        </div>
      </div>
      <div class="shop-stage-foot">
        <div class="shop-preview-banner" hidden></div>
        <div class="shop-outfit-bar" role="group" aria-label="当前试搭" hidden>
          <div class="shop-outfit-chips"></div>
          <div class="shop-outfit-acts">
            <button type="button" class="shop-outfit-btn shop-outfit-random">随机混搭</button>
            <button type="button" class="shop-outfit-btn shop-outfit-revert">还原</button>
            <button type="button" class="shop-outfit-btn shop-outfit-wear">穿上这套</button>
          </div>
        </div>
      </div>
    </div>
    <aside class="shop-drawer">
      <div class="shop-head">
        <div class="shop-title-wrap">
          <span class="shop-badge"></span>
          <h2 class="shop-title"></h2>
        </div>
        <div class="shop-wallet" title="桂林币余额">
          <small>余额</small>
          <span class="shop-wallet-val">¥0</span>
        </div>
        <button type="button" class="shop-close shop-act-close" aria-label="离开（Esc）" title="离开（Esc）"></button>
      </div>
      <div class="shop-context" hidden></div>
      <div class="shop-tabs" role="tablist"></div>
      <div class="shop-style-filter" role="toolbar" aria-label="风格筛选" hidden></div>
      <div class="shop-wardrobe-opts" hidden>
        <button type="button" class="shop-edit-character">修改外形</button><span class="shop-wardrobe-summary"></span>
        <button type="button" class="shop-helmet-toggle" aria-pressed="true">骑行自动头盔：开</button>
      </div>
      <div class="shop-status-msg" role="status" hidden></div>
      <div class="shop-list" role="listbox"></div>
      <div class="shop-footer">
        <button type="button" class="shop-btn shop-btn--secondary shop-act-secondary" hidden></button>
        <button type="button" class="shop-btn shop-btn--primary shop-act-primary"></button>
      </div>
    </aside>
  `
  document.body.append(root)

  const stageEl = root.querySelector<HTMLElement>('.shop-stage')!
  const stageViewsEl = root.querySelector<HTMLElement>('.shop-stage-views')!
  const viewFlipBtn = root.querySelector<HTMLButtonElement>('.shop-view-flip')!
  const viewResetBtn = root.querySelector<HTMLButtonElement>('.shop-view-reset')!
  const previewBannerEl = root.querySelector<HTMLElement>('.shop-preview-banner')!
  const badgeEl = root.querySelector<HTMLElement>('.shop-badge')!
  const titleEl = root.querySelector<HTMLElement>('.shop-title')!
  const walletValEl = root.querySelector<HTMLElement>('.shop-wallet-val')!
  const tabsEl = root.querySelector<HTMLElement>('.shop-tabs')!
  const contextEl = root.querySelector<HTMLElement>('.shop-context')!
  root.querySelector<HTMLButtonElement>('.shop-edit-character')!.onclick = async () => {
    close()
    await (await import('./account')).editCharacter()
  }
  const wardrobeOptsEl = root.querySelector<HTMLElement>('.shop-wardrobe-opts')!
  const wardrobeSummaryEl = root.querySelector<HTMLElement>('.shop-wardrobe-summary')!
  const helmetToggleBtn = root.querySelector<HTMLButtonElement>('.shop-helmet-toggle')!
  const statusMsgEl = root.querySelector<HTMLElement>('.shop-status-msg')!
  const styleFilterEl = root.querySelector<HTMLElement>('.shop-style-filter')!
  const outfitBarEl = root.querySelector<HTMLElement>('.shop-outfit-bar')!
  const outfitChipsEl = root.querySelector<HTMLElement>('.shop-outfit-chips')!
  const randomBtn = root.querySelector<HTMLButtonElement>('.shop-outfit-random')!
  const revertBtn = root.querySelector<HTMLButtonElement>('.shop-outfit-revert')!
  const wearBtn = root.querySelector<HTMLButtonElement>('.shop-outfit-wear')!
  const listEl = root.querySelector<HTMLElement>('.shop-list')!
  const secondaryBtn = root.querySelector<HTMLButtonElement>('.shop-act-secondary')!
  const primaryBtn = root.querySelector<HTMLButtonElement>('.shop-act-primary')!
  const closeBtn = root.querySelector<HTMLButtonElement>('.shop-act-close')!

  let open = false
  let mode: ShopOverlayMode = 'shop'
  let currentShop: ShopTriggerDef | null = null,
    smokeShop: ShopTriggerDef | null = null
  let activeTab = 'presets'
  let selectedKey: string | null = null
  let previewSnapshot: EquippedOutfit | null = null
  let previewingLabel = ''
  const packStage = document.createElement('div')
  packStage.className = 'pack-stage'
  const packPreview = document.createElement('div')
  packPreview.className = 'pack-preview'
  for (let i = 0; i < 6; i++) packPreview.append(document.createElement('span'))
  packStage.append(packPreview)
  stageEl.append(packStage)
  let packYaw = -18,
    packPitch = -10
  const orientPack = () => {
    packPreview.style.transform = `rotateX(${packPitch}deg) rotateY(${packYaw}deg)`
  }
  orientPack()
  let clickSessionNonce = Date.now()
  let busyPurchasing = false
  let statusMessage = ''
  let statusTone: 'ok' | 'warn' = 'ok'
  let facingBack = false

  /** 乐群路桂火改装：同一个电驴店抽屉，换成改装台的页签、表头和反馈。 */
  const isBench = () => mode === 'shop' && currentShop?.shopId === MOD_GARAGE_SHOP_ID

  /** 改装台装上 / 卸下之后：表头数字闪一下，3D 侧放火花和扳手声。 */
  function benchInstalled(before: number, card: RenderCard): void {
    hooks.onModInstalled?.({before, after: benchFlex(getState()), focus: benchFocusOf(card)})
    contextEl.classList.remove('mb-flash')
    void contextEl.offsetWidth
    contextEl.classList.add('mb-flash')
  }

  contextEl.addEventListener('click', ev => {
    if (!isBench() || !(ev.target as HTMLElement).closest('[data-act="street"]')) return
    close('user')
    hooks.onStartStreetShow?.()
  })

  function syncViewButtons(): void {
    const outfitMode = isOutfitMode()
    stageViewsEl.hidden = !outfitMode
    viewFlipBtn.textContent = facingBack ? '看正面' : '看背面'
    viewFlipBtn.setAttribute('aria-pressed', String(facingBack))
  }

  /** Cross-slot try-on draft: survives tab / filter switches and purchases, discarded on close. */
  let previewDraft: EquippedOutfit = {...DEFAULT_EQUIPPED_OUTFIT}
  let styleFilter: StyleFilter = 'all'
  /** Set by tab / filter / draft jumps: the next render scrolls the selected card into view instead of keeping the offset. */
  let revealSelected = false

  function setStatus(msg: string, tone: 'ok' | 'warn' = 'ok'): void {
    statusMessage = msg
    statusTone = tone
    statusMsgEl.textContent = msg
    // R4-Final: phone landscape clips the status line to one ellipsised row; the full text stays on hover / long-press
    statusMsgEl.title = msg
    statusMsgEl.dataset.tone = tone
    statusMsgEl.hidden = !msg
  }

  const isOutfitMode = () => isOutfitShelf({mode, shopKind: currentShop?.kind})

  /** Card key of the draft's piece for the active tab (the matching set on 整套 / 已购套装). */
  function draftKeyForTab(): string | null {
    if (!isOutfitMode()) return null
    if (activeTab === 'presets') {
      const preset = OUTFIT_PRESETS.find(p => sameOutfit(p.items, previewDraft))
      return preset ? `outfit_preset:${preset.id}` : null
    }
    const id = previewDraft[activeTab as OutfitSlot]
    return id ? `outfit_item:${id}` : null
  }

  /** Puts the draft on the figure: a preview while it differs from what is worn, else the worn outfit itself. */
  function pushDraftPreview(): void {
    const equipped = {...getState().wardrobe.equipped}
    if (sameOutfit(previewDraft, equipped)) hooks.onPreviewRollback?.(equipped)
    else hooks.onPreviewOutfit?.({...previewDraft})
  }

  function draftChanges(s: Readonly<GameState>): {slot: OutfitSlot; item: OutfitItemDef; owned: boolean}[] {
    const owned = new Set(s.wardrobe.ownedItemIds)
    const changes: {slot: OutfitSlot; item: OutfitItemDef; owned: boolean}[] = []
    for (const slot of OUTFIT_SLOTS) {
      const id = previewDraft[slot]
      if (id === s.wardrobe.equipped[slot]) continue
      const item = OUTFIT_ITEMS_BY_ID[id]
      if (item) changes.push({slot, item, owned: owned.has(id)})
    }
    return changes
  }

  function randomPool(slot: OutfitSlot, s: Readonly<GameState>): OutfitItemDef[] {
    const owned = new Set(s.wardrobe.ownedItemIds)
    const base = OUTFIT_ITEMS.filter(
      item =>
        item.slot === slot &&
        !item.id.endsWith('_none') &&
        !item.costume &&
        (mode !== 'wardrobe' || owned.has(item.id)) &&
        // 劝导反光背心这类志愿装只在「通勤」筛选下参与随机
        (styleFilter === 'commute' || !item.id.includes('_traffic_')),
    )
    const styled = styleFilter === 'all' ? base : base.filter(item => outfitStyleOf(item) === styleFilter)
    return styled.length ? styled : base
  }

  /** 随机混搭：换上衣 / 下装 / 鞋，头饰和背饰保持；跟随当前风格筛选，上下装明度尽量拉开。 */
  function randomizeDraft(): void {
    if (!open || !isOutfitMode()) return
    const s = getState()
    const pools = {top: randomPool('top', s), bottom: randomPool('bottom', s), shoes: randomPool('shoes', s)}
    let next: EquippedOutfit | null = null
    for (let attempt = 0; attempt < 16; attempt++) {
      const candidate: EquippedOutfit = {...previewDraft}
      for (const slot of ['top', 'bottom', 'shoes'] as const) {
        if (pools[slot].length) candidate[slot] = pickRandom(pools[slot]).id
      }
      if (sameOutfit(candidate, previewDraft)) continue
      next = candidate
      const top = OUTFIT_ITEMS_BY_ID[candidate.top]
      const bottom = OUTFIT_ITEMS_BY_ID[candidate.bottom]
      if (top && bottom && Math.abs(lumaOf(top.colorHex) - lumaOf(bottom.colorHex)) >= 0.12) break
    }
    if (!next) {
      setStatus('可混搭的单品还太少，去商圈服装店逛逛吧', 'warn')
      return
    }
    previewDraft = next
    selectedKey = draftKeyForTab()
    revealSelected = true
    pushDraftPreview()
    emit({type: 'shop:preview', shopId: currentShop?.shopId ?? mode, itemType: 'outfit', itemId: next.top})
    setStatus(
      `随机混搭：${OUTFIT_ITEMS_BY_ID[next.top]?.name ?? ''} × ${OUTFIT_ITEMS_BY_ID[next.bottom]?.name ?? ''}`,
      'ok',
    )
    render()
  }

  function revertDraft(): void {
    if (!open || !isOutfitMode()) return
    const equipped = {...getState().wardrobe.equipped}
    previewDraft = {...equipped}
    selectedKey = draftKeyForTab()
    revealSelected = true
    hooks.onPreviewRollback?.(equipped)
    setStatus('已还原为当前穿着', 'ok')
    render()
  }

  /** 穿上这套：改动的槽位全部已拥有才真正穿上；有未购单品就跳到第一件未购单品等用户购买。 */
  function wearDraft(): void {
    if (!open || !isOutfitMode() || busyPurchasing) return
    const changes = draftChanges(getState())
    if (!changes.length) return
    const unowned = changes.filter(c => !c.owned)
    if (unowned.length) {
      const first = unowned[0]
      const firstStyle = outfitStyleOf(first.item)
      activeTab = first.slot
      if (activeTab === 'bag') facingBack = true
      else if (activeTab === 'presets' || activeTab === 'top' || activeTab === 'hat') facingBack = false
      syncViewButtons()
      hooks.onStageTabChange?.(activeTab)
      if (styleFilter !== 'all' && firstStyle !== null && firstStyle !== styleFilter) styleFilter = 'all'
      selectedKey = `outfit_item:${first.item.id}`
      revealSelected = true
      setStatus(
        `还有 ${unowned.length} 件未购（${unowned.map(c => c.item.name).join('、')}），买下后即可一键穿上`,
        'warn',
      )
      render()
      return
    }
    const preset = OUTFIT_PRESETS.find(p => sameOutfit(p.items, previewDraft))
    const ok = (preset ? equipOutfitPreset(preset.id) : false) || equipOutfit(previewDraft)
    const committed = {...getState().wardrobe.equipped}
    previewSnapshot = committed
    pushDraftPreview()
    setStatus(ok ? '已穿上这套试搭' : '有单品没能穿上，请再试一次', ok ? 'ok' : 'warn')
    render()
  }

  function withDraftPiece(itemId: string): EquippedOutfit {
    const item = OUTFIT_ITEMS_BY_ID[itemId]
    return item ? {...previewDraft, [item.slot]: item.id} : {...previewDraft}
  }

  function resetToDefaultOutfit(): void {
    if (!equipOutfitPreset('outfit_default')) return
    const committed = {...getState().wardrobe.equipped}
    previewSnapshot = committed
    previewDraft = {...committed}
    selectedKey = draftKeyForTab()
    hooks.onPreviewRollback?.(committed)
    setStatus('已恢复桂林默认初始穿搭', 'ok')
    render()
  }

  function renderStyleFilter(allCards: readonly RenderCard[]): void {
    const show = isOutfitMode()
    styleFilterEl.hidden = !show
    if (!show) {
      styleFilterEl.innerHTML = ''
      return
    }
    const counts = new Map<OutfitStyleId, number>()
    for (const card of allCards) if (card.styleId) counts.set(card.styleId, (counts.get(card.styleId) ?? 0) + 1)
    const chips: {id: StyleFilter; label: string; n: number}[] = [
      {id: 'all', label: '全部', n: allCards.length},
      ...OUTFIT_STYLES.filter(st => counts.has(st.id) || st.id === styleFilter).map(st => ({
        id: st.id,
        label: st.label,
        n: counts.get(st.id) ?? 0,
      })),
    ]
    const scrollLeft = styleFilterEl.scrollLeft
    styleFilterEl.innerHTML = ''
    for (const chip of chips) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `shop-style-chip${chip.id === styleFilter ? ' on' : ''}`
      btn.dataset.style = chip.id
      btn.setAttribute('aria-pressed', String(chip.id === styleFilter))
      btn.innerHTML = `${chip.label}<b>${chip.n}</b>`
      btn.onclick = () => {
        if (styleFilter === chip.id) return
        styleFilter = chip.id
        selectedKey = draftKeyForTab()
        revealSelected = true
        setStatus('')
        render()
      }
      styleFilterEl.append(btn)
    }
    styleFilterEl.scrollLeft = scrollLeft
  }

  /** Stage-foot draft bar + the 试穿 banner above it. */
  function renderOutfitBar(s: Readonly<GameState>): void {
    const show = isOutfitMode()
    outfitBarEl.hidden = !show
    if (!show) return
    const changes = draftChanges(s)
    const unowned = changes.filter(c => !c.owned)
    const stateOf = (slot: OutfitSlot) =>
      unowned.some(c => c.slot === slot) ? 'unowned' : changes.some(c => c.slot === slot) ? 'draft' : 'worn'
    outfitChipsEl.innerHTML = OUTFIT_SLOTS.map(slot => {
      const item = OUTFIT_ITEMS_BY_ID[previewDraft[slot]]
      const state = stateOf(slot)
      const name = item?.name ?? SLOT_LABELS[slot]
      const note =
        state === 'unowned' ? ` · 未购 ${fmtMoney(item?.price ?? 0)}` : state === 'draft' ? ' · 试搭中' : ' · 穿着中'
      return `<span class="shop-outfit-chip" data-slot="${slot}" data-state="${state}" data-item-id="${item?.id ?? ''}" title="${SLOT_LABELS[slot]} · ${name}${note}">${craftSwatchHtml(item, ' shop-craft--mini', slot)}<span class="shop-outfit-chip-name">${name}</span></span>`
    }).join('')
    const total = unowned.reduce((sum, c) => sum + c.item.price, 0)
    randomBtn.disabled = busyPurchasing
    revertBtn.disabled = busyPurchasing || !changes.length
    wearBtn.disabled = busyPurchasing || !changes.length
    if (!changes.length) {
      wearBtn.textContent = '已穿上'
      wearBtn.dataset.tone = 'idle'
      wearBtn.title = '试搭和身上穿的一致'
    } else if (unowned.length) {
      wearBtn.textContent = `需购 ${unowned.length} 件`
      wearBtn.dataset.tone = 'warn'
      wearBtn.title = `未购合计 ${fmtMoney(total)}，点一下跳到未购单品`
    } else {
      wearBtn.textContent = '穿上这套'
      wearBtn.dataset.tone = 'go'
      wearBtn.title = '把试搭整套穿上并保存'
    }
    previewingLabel =
      unowned.length === 1
        ? `试穿预览：${unowned[0].item.name}（离开自动还原）`
        : unowned.length > 1
          ? `试穿预览：${unowned.length} 件未购 · 合计 ${fmtMoney(total)}（离开自动还原）`
          : ''
    previewBannerEl.textContent = previewingLabel
    previewBannerEl.hidden = !previewingLabel
  }

  function tabsForMode(): {id: string; label: string}[] {
    if (mode === 'smoke') return [{id: 'packs', label: '香烟'}]
    if (isOutfitMode()) {
      return [
        {id: 'presets', label: mode === 'wardrobe' ? '我的套装' : '整套'},
        {id: 'top', label: '上衣'},
        {id: 'bottom', label: '下装'},
        {id: 'shoes', label: '鞋履'},
        {id: 'hat', label: '头饰'},
        {id: 'bag', label: '背饰'},
      ]
    }
    if (mode === 'garage') {
      return [
        {id: 'models', label: '我的车'},
        {id: 'service', label: '车况'},
      ]
    }
    if (mode === 'service') return [{id: 'service', label: '充电维修'}]
    if (isBench()) return [...BENCH_TABS]
    return [
      {id: 'models', label: '选车'},
      {id: 'upgrades', label: '改动力'},
      {id: 'visuals', label: '改外观'},
      {id: 'service', label: '充电维修'},
    ]
  }

  function shelfQuery(): ShelfQuery {
    return {
      mode,
      shopKind: currentShop?.kind,
      tab: activeTab,
      draft: previewDraft,
      packs: mode === 'smoke' ? getActiveSaveSnapshot().packs.length : 0,
    }
  }

  function applyPreview(card: RenderCard): void {
    const s = getState()
    const shopId = currentShop?.shopId ?? mode
    // Outfit pieces write into the cross-slot draft (a set replaces it); the banner is drawn by renderOutfitBar.
    if (card.itemType === 'outfit_preset') {
      const preset = OUTFIT_PRESETS.find(p => p.id === card.itemId)
      if (!preset) return
      previewDraft = {...preset.items}
      pushDraftPreview()
      emit({type: 'shop:preview', shopId, itemType: 'outfit_preset', itemId: card.itemId})
      return
    } else if (card.itemType === 'outfit_item') {
      const item = OUTFIT_ITEMS_BY_ID[card.itemId]
      if (!item) return
      previewDraft = {...previewDraft, [item.slot]: item.id}
      pushDraftPreview()
      emit({type: 'shop:preview', shopId, itemType: 'outfit', itemId: card.itemId})
      return
    } else if (card.itemType === 'ebike_model') {
      const modelId = card.itemId as PersonalEbikeModelId
      const owned = card.targetVehicleId ? s.garage.vehicles[card.targetVehicleId] : undefined
      const visual: PersistedEbikeVisual = owned ? {...owned.visual} : {...PERSONAL_EBIKE_MODELS[modelId].defaultVisual}
      hooks.onPreviewEbike?.({modelId, visual})
      previewingLabel = card.owned ? '' : `展台预览：${card.name}`
      emit({type: 'shop:preview', shopId, itemType: 'ebike', itemId: card.itemId})
    } else if (card.itemType === 'ebike_visual' || card.itemType === 'ebike_upgrade') {
      const ownedVehicles = Object.values(s.garage.vehicles)
      const activeVeh =
        (card.targetVehicleId ? s.garage.vehicles[card.targetVehicleId] : undefined) ??
        (s.garage.activeVehicleId ? s.garage.vehicles[s.garage.activeVehicleId] : ownedVehicles[0])
      const baseModelId: PersonalEbikeModelId = activeVeh?.modelId ?? 'xiangshan_gt'
      const baseVisual: PersistedEbikeVisual = activeVeh
        ? {...activeVeh.visual}
        : {...PERSONAL_EBIKE_MODELS[baseModelId].defaultVisual}
      if (card.itemType === 'ebike_visual') {
        const visDef = EBIKE_VISUAL_CATALOG.find(v => v.id === card.itemId)
        if (visDef) Object.assign(baseVisual, visDef.patch)
      }
      hooks.onPreviewEbike?.({modelId: baseModelId, visual: baseVisual})
      if (isBench()) {
        hooks.onBenchFocus?.(benchFocusOf(card))
        hooks.onBenchDemo?.(card.itemType === 'ebike_visual' ? card.slotKey : undefined, baseVisual)
      }
      previewingLabel = `方案预览：${card.name}`
      emit({type: 'shop:preview', shopId, itemType: 'ebike_mod', itemId: card.itemId})
    } else if (card.itemType === 'ebike_service') {
      const ownedVehicles = Object.values(s.garage.vehicles)
      const activeVeh =
        (card.targetVehicleId ? s.garage.vehicles[card.targetVehicleId] : undefined) ??
        (s.garage.activeVehicleId ? s.garage.vehicles[s.garage.activeVehicleId] : ownedVehicles[0])
      if (activeVeh) hooks.onPreviewEbike?.({modelId: activeVeh.modelId, visual: {...activeVeh.visual}})
      previewingLabel = ''
    } else {
      previewingLabel = ''
    }
    previewBannerEl.textContent = previewingLabel
    previewBannerEl.hidden = !previewingLabel
  }

  function render(): void {
    if (!open) return
    const s = getState()
    const shop = mode === 'smoke' ? smokeShop : currentShop
    badgeEl.textContent =
      mode === 'wardrobe'
        ? '随身'
        : mode === 'garage'
          ? '车库'
          : mode === 'service'
            ? '充修工位'
            : (shop?.mapMarker.badge ?? '商圈')
    titleEl.textContent =
      mode === 'wardrobe' ? '我的衣橱' : mode === 'garage' ? '我的电摩车库' : (shop?.displayName ?? '桂林商圈')
    walletValEl.textContent = fmtMoney(s.money)

    const tabs = tabsForMode()
    if (!tabs.some(t => t.id === activeTab)) activeTab = tabs[0].id
    const isWardrobe = mode === 'wardrobe'
    wardrobeOptsEl.hidden = !isWardrobe
    if (isWardrobe) {
      const ownedCount = s.wardrobe.ownedItemIds.length
      wardrobeSummaryEl.textContent = `已解锁 ${ownedCount} 件`
      const helmetOn = s.wardrobe.autoHelmetOnRide
      helmetToggleBtn.textContent = `骑行自动头盔：${helmetOn ? '开' : '关'}`
      helmetToggleBtn.setAttribute('aria-pressed', String(helmetOn))
      helmetToggleBtn.classList.toggle('on', helmetOn)
      helmetToggleBtn.onclick = () => {
        const next = !getState().wardrobe.autoHelmetOnRide
        setAutoHelmetOnRide(next)
        setStatus(next ? '已开启骑电驴自动佩戴安全头盔（下车恢复原造型）' : '已关闭骑电驴自动头盔联动', 'ok')
        render()
      }
    } else {
      helmetToggleBtn.onclick = null
    }
    tabsEl.innerHTML = ''
    tabsEl.hidden = tabs.length < 2
    tabsEl.style.setProperty('--tabs', String(tabs.length))
    for (const tab of tabs) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `shop-tab${tab.id === activeTab ? ' on' : ''}`
      btn.dataset.tab = tab.id
      btn.setAttribute('role', 'tab')
      btn.setAttribute('aria-selected', String(tab.id === activeTab))
      btn.textContent = tab.label
      btn.onclick = () => {
        if (activeTab === tab.id) return
        activeTab = tab.id
        if (isOutfitMode()) {
          if (activeTab === 'bag') facingBack = true
          else if (activeTab === 'presets' || activeTab === 'top' || activeTab === 'hat') facingBack = false
          syncViewButtons()
          hooks.onStageTabChange?.(activeTab)
        }
        if (isBench()) hooks.onBenchDemo?.(undefined)
        // Outfit tabs land on the draft's piece for that slot, so switching 上衣 → 下装 never drops the try-on.
        selectedKey = draftKeyForTab()
        revealSelected = true
        setStatus('')
        render()
      }
      tabsEl.append(btn)
    }

    const query = shelfQuery()
    const bench = isBench()
    if (!bench) {
      const ctx = contextHtml(query, s)
      delete contextEl.dataset.bench
      contextEl.classList.remove('mb-flash')
      contextEl.hidden = !ctx
      contextEl.innerHTML = ctx
    }
    const allCards = bench ? benchCards(activeTab, s) : buildCards(query, s)
    renderStyleFilter(allCards)
    renderOutfitBar(s)
    const cards =
      isOutfitMode() && styleFilter !== 'all'
        ? allCards.filter(c => c.styleId === styleFilter || c.styleId === null)
        : allCards
    if (!selectedKey || !cards.some(c => c.key === selectedKey)) {
      selectedKey = cards[0]?.key ?? null
    }
    if (bench) {
      contextEl.hidden = false
      renderBenchHead(contextEl, s, cards.find(c => c.key === selectedKey) ?? null)
    }

    const keepScroll = listEl.scrollTop
    listEl.innerHTML = ''
    listEl.dataset.layout = cards.length && cards.every(c => c.thumbHtml) ? 'tiles' : 'rows'
    if (!cards.length) {
      const empty = document.createElement('p')
      empty.className = 'shop-empty'
      empty.textContent =
        mode === 'garage'
          ? `车库还是空的，去${nearestShopPhrase('ebike')}挑一辆个人电摩吧。`
          : allCards.length
            ? '这个风格暂时没有这类单品，换个风格看看。'
            : '这里暂时没有可选的东西。'
      listEl.append(empty)
    }
    let section: string | undefined
    for (const card of cards) {
      if (card.section && card.section !== section) {
        section = card.section
        listEl.append(sectionElement(card.section, card.sectionMeta))
      }
      const el = cardElement(card, card.key === selectedKey, s.money)
      el.onclick = () => {
        selectedKey = card.key
        setStatus('')
        applyPreview(card)
        render()
      }
      listEl.append(el)
    }
    // Rebuilding the list must not throw a long (26+) list back to the top on every pick.
    // Open / tab / style-filter switches start from the top (scrollTop 0); only when the selected card is cut off do
    // we scroll, and then only to a row boundary (one grid gap above a row, never past the max scroll) — centring
    // left a few-px sliver of the previous row under the filter bar (shanshui landscape 844×390).
    if (revealSelected) {
      revealSelected = false
      listEl.scrollTop = 0
      const sel = listEl.querySelector<HTMLElement>('.shop-card.selected')
      const view = listEl.clientHeight
      if (sel && view > 0) {
        const base = listEl.getBoundingClientRect().top + listEl.clientTop
        const selBottom = sel.getBoundingClientRect().bottom - base
        if (selBottom > view) {
          const gap = parseFloat(getComputedStyle(listEl).rowGap) || 0
          const maxScroll = listEl.scrollHeight - view
          let target = 0
          for (const c of Array.from(listEl.querySelectorAll<HTMLElement>('.shop-card, .shop-section'))) {
            // ceil: a sub-pixel stop must hide the previous row entirely rather than leave a 1 px line of it
            const stop = Math.ceil(c.getBoundingClientRect().top - base - gap)
            if (stop > maxScroll) break
            if (stop > target) target = stop
            if (selBottom + gap - stop <= view || c === sel) break
          }
          listEl.scrollTop = target
        }
      }
    } else {
      listEl.scrollTop = keepScroll
    }

    const activeCard = cards.find(c => c.key === selectedKey) ?? null
    if (mode === 'smoke' && activeCard) {
      const b = brandOf(activeCard.itemId)
      packPreview.style.setProperty('--pack', b.pack)
      packPreview.style.setProperty('--lid', b.lid)
      // 正反两面印同一张包装（真烟盒也是两面同图），侧面和顶底用包装主色。
      for (const face of Array.from(packPreview.children).slice(0, 2) as HTMLElement[]) {
        face.textContent = b.faceTexture ? '' : b.name
        face.style.backgroundImage = b.faceTexture ? `url("${b.faceTexture}")` : ''
        face.style.backgroundSize = '100% 100%'
      }
    }
    const isDefaultOutfit = (Object.keys(DEFAULT_EQUIPPED_OUTFIT) as OutfitSlot[]).every(
      slot => s.wardrobe.equipped[slot] === DEFAULT_EQUIPPED_OUTFIT[slot],
    )
    if (!activeCard) {
      if (mode === 'wardrobe') {
        secondaryBtn.hidden = false
        secondaryBtn.textContent = '恢复默认'
        secondaryBtn.disabled = busyPurchasing || isDefaultOutfit
        secondaryBtn.onclick = resetToDefaultOutfit
      } else {
        secondaryBtn.hidden = true
        secondaryBtn.onclick = null
      }
      primaryBtn.disabled = true
      primaryBtn.className = 'shop-btn shop-btn--primary shop-act-primary'
      primaryBtn.textContent = '暂无可操作项'
      return
    }

    // Secondary action: reset to default in wardrobe, summon owned personal e-bike, or free test ride in e-bike shop
    if (mode === 'wardrobe') {
      secondaryBtn.hidden = false
      secondaryBtn.textContent = '恢复默认'
      secondaryBtn.disabled = busyPurchasing || isDefaultOutfit
      secondaryBtn.onclick = resetToDefaultOutfit
    } else if (
      activeCard.itemType === 'ebike_model' &&
      activeCard.owned &&
      activeCard.targetVehicleId &&
      hooks.onSummonVehicle
    ) {
      secondaryBtn.hidden = false
      secondaryBtn.textContent = '召唤提车'
      secondaryBtn.disabled = busyPurchasing
      secondaryBtn.onclick = () => {
        const targetId = activeCard.targetVehicleId!
        selectActivePersonalVehicle(targetId)
        close('user')
        hooks.onSummonVehicle?.(targetId)
      }
    } else if (activeCard.testRideModelId && currentShop && hooks.onStartTestRide) {
      secondaryBtn.hidden = false
      secondaryBtn.textContent = '免费试驾'
      secondaryBtn.disabled = busyPurchasing
      secondaryBtn.onclick = () => {
        const shopId = currentShop!.shopId
        const modelId = activeCard.testRideModelId!
        close('testride')
        hooks.onStartTestRide?.(shopId, modelId)
      }
    } else if (isBench() && canRevert(activeCard, s)) {
      secondaryBtn.hidden = false
      secondaryBtn.textContent = '卸回原厂'
      secondaryBtn.disabled = busyPurchasing
      secondaryBtn.onclick = () => {
        const before = benchFlex(getState())
        const vehicleId = activeCard.targetVehicleId ?? ''
        if (!revertEbikeSlot(vehicleId, activeCard.slotKey ?? '')) {
          setStatus('没卸下来，再点一次试试', 'warn')
          return
        }
        const veh = getState().garage.vehicles[vehicleId]
        if (veh) hooks.onPreviewEbike?.({modelId: veh.modelId, visual: {...veh.visual}})
        previewingLabel = ''
        previewBannerEl.hidden = true
        benchInstalled(before, activeCard)
        setStatus(`卸回原厂：${activeCard.name}（件还是你的，随时免费装回）`, 'ok')
        render()
      }
    } else {
      secondaryBtn.hidden = true
      secondaryBtn.onclick = null
    }

    // Primary action: already owned -> equip/select; insufficient -> warning; affordable -> atomic buy
    primaryBtn.disabled = busyPurchasing || !!activeCard.disabledReason
    if (activeCard.disabledReason) {
      primaryBtn.className = `shop-btn ${activeCard.owned ? 'shop-btn--equip' : 'shop-btn--warn'} shop-act-primary`
      primaryBtn.textContent = activeCard.disabledReason
      primaryBtn.onclick = null
    } else if (activeCard.owned) {
      primaryBtn.className = 'shop-btn shop-btn--equip shop-act-primary'
      if (activeCard.itemType === 'outfit_preset' || activeCard.itemType === 'outfit_item') {
        primaryBtn.textContent = activeCard.active ? '正在穿戴' : '立即穿戴'
        primaryBtn.disabled = activeCard.active
        primaryBtn.onclick = () => {
          const ok =
            activeCard.itemType === 'outfit_preset'
              ? equipOutfitPreset(activeCard.itemId)
              : equipOutfitItem(activeCard.itemId)
          if (ok) {
            const committed = {...getState().wardrobe.equipped}
            previewSnapshot = committed
            // A set replaces the draft; a single piece lands in its slot and the other tried-on slots stay.
            previewDraft = activeCard.itemType === 'outfit_preset' ? {...committed} : withDraftPiece(activeCard.itemId)
            pushDraftPreview()
            setStatus(`已切换穿搭：${activeCard.name}`, 'ok')
            render()
          }
        }
      } else if (activeCard.itemType === 'ebike_model' && activeCard.targetVehicleId) {
        primaryBtn.textContent = activeCard.active ? '已是常用车' : '设为常用车'
        primaryBtn.disabled = activeCard.active
        primaryBtn.onclick = () => {
          if (selectActivePersonalVehicle(activeCard.targetVehicleId!)) {
            setStatus(`已设为常用车：${activeCard.name}，召唤时会叫它来`, 'ok')
            render()
          }
        }
      } else if (activeCard.itemType === 'ebike_visual' && activeCard.targetVehicleId) {
        primaryBtn.textContent = activeCard.active
          ? isBench()
            ? (activeCard.ownedLabel ?? '已装上')
            : '正在使用'
          : '装上（已买过，不收费）'
        primaryBtn.disabled = busyPurchasing || activeCard.active
        primaryBtn.onclick = () => {
          if (busyPurchasing) return
          busyPurchasing = true
          primaryBtn.disabled = true
          try {
            const before = benchFlex(getState())
            const shopId = currentShop?.shopId ?? mode
            const res = executePurchase({
              shopId,
              itemType: 'ebike_visual',
              itemId: activeCard.itemId,
              targetVehicleId: activeCard.targetVehicleId,
              expectedPrice: activeCard.price,
              idempotencyKey: `${shopId}:ebike_visual:${activeCard.itemId}:${++clickSessionNonce}`,
            })
            if (res.code === 'ALREADY_OWNED') {
              previewingLabel = ''
              previewBannerEl.hidden = true
              if (isBench()) benchInstalled(before, activeCard)
              setStatus(`已装上：${activeCard.name}（已拥有，不再收费）`, 'ok')
            } else {
              setStatus(`操作未完成（${res.code}）`, 'warn')
            }
          } finally {
            busyPurchasing = false
            render()
          }
        }
      } else {
        primaryBtn.textContent =
          activeCard.itemType === 'ebike_upgrade' ? (activeCard.ownedLabel ?? '已安装') : '已拥有'
        primaryBtn.disabled = true
        primaryBtn.onclick = null
      }
    } else if (s.money < activeCard.price) {
      const deficit = activeCard.price - s.money
      primaryBtn.className = 'shop-btn shop-btn--warn shop-act-primary'
      primaryBtn.disabled = false
      primaryBtn.textContent = `余额不足 · 还差 ${fmtMoney(deficit)}`
      primaryBtn.onclick = () => {
        setStatus(`还差 ${fmtMoney(deficit)}，去接桂林米粉外卖或打卡观景点赚桂林币吧！`, 'warn')
      }
    } else {
      primaryBtn.className = 'shop-btn shop-btn--primary shop-act-primary'
      primaryBtn.textContent = buyLabel(activeCard)
      primaryBtn.onclick = () => {
        if (busyPurchasing) return
        busyPurchasing = true
        primaryBtn.disabled = true
        try {
          const before = benchFlex(getState())
          const shopId = currentShop?.shopId ?? mode
          const quoted = quotePurchasePrice(activeCard.itemType, activeCard.itemId, activeCard.targetVehicleId)
          const res = executePurchase({
            shopId,
            itemType: activeCard.itemType,
            itemId: activeCard.itemId,
            targetVehicleId: activeCard.targetVehicleId,
            expectedPrice: quoted ?? activeCard.price,
            idempotencyKey: `${shopId}:${activeCard.itemType}:${activeCard.itemId}:${++clickSessionNonce}`,
          })
          if (res.ok && res.code === 'OK') {
            const committed = {...getState().wardrobe.equipped}
            previewSnapshot = committed
            if (activeCard.itemType === 'outfit_preset' || activeCard.itemType === 'outfit_item') {
              // Bought pieces are worn now; anything else still being tried on stays on the figure.
              previewDraft =
                activeCard.itemType === 'outfit_preset' ? {...committed} : withDraftPiece(activeCard.itemId)
              pushDraftPreview()
            } else {
              previewingLabel = ''
              previewBannerEl.hidden = true
              hooks.onPreviewRollback?.(committed)
              if (isBench()) benchInstalled(before, activeCard)
            }
            setStatus(
              activeCard.itemType === 'cigarette_pack'
                ? `买好了一包${activeCard.name}，花了 ${fmtMoney(res.charged)}，已放进随身烟盒`
                : `买好了：${activeCard.name}，花了 ${fmtMoney(res.charged)}，余额 ${fmtMoney(res.balanceAfter)}`,
              'ok',
            )
          } else if (res.code === 'ALREADY_OWNED') {
            setStatus('您已拥有该项，已为您切换为可用状态。', 'ok')
          } else if (res.code === 'INSUFFICIENT_FUNDS') {
            setStatus(`余额不足，还差 ${fmtMoney(res.deficit ?? 0)}。`, 'warn')
          } else if (res.code === 'ALREADY_FULL') {
            setStatus(
              mode === 'smoke' ? '随身烟盒已经装满 3 包了，抽完一包再来。' : '电量和车况都满了，不用再处理。',
              'ok',
            )
          } else {
            setStatus(`操作未完成（${res.code}）`, 'warn')
          }
        } finally {
          busyPurchasing = false
          render()
        }
      }
    }
  }

  function openInternal(nextMode: ShopOverlayMode, shop: ShopTriggerDef | null, initialTab?: string): boolean {
    if (open) close('user')
    boutique.close('user')
    mode = nextMode
    packStage.hidden = mode !== 'smoke'
    currentShop = shop
    activeTab =
      initialTab ??
      (shop?.shopId === MOD_GARAGE_SHOP_ID
        ? 'body'
        : nextMode === 'service'
          ? 'service'
          : shop?.kind === 'ebike' || nextMode === 'garage'
            ? 'models'
            : 'presets')
    previewSnapshot = {...getState().wardrobe.equipped}
    previewDraft = {...previewSnapshot}
    styleFilter = 'all'
    revealSelected = true
    selectedKey = draftKeyForTab()
    previewingLabel = ''
    previewBannerEl.hidden = true
    setStatus('')
    open = true

    root.dataset.mode = nextMode
    root.dataset.kind = shop?.kind ?? nextMode
    if (isBench()) root.dataset.bench = '1'
    else delete root.dataset.bench
    root.classList.toggle('wardrobe-overlay', nextMode === 'wardrobe')
    root.classList.toggle('garage-overlay', nextMode === 'garage')
    root.classList.toggle('shop-overlay--fitting', isOutfitMode())
    facingBack = activeTab === 'bag'
    syncViewButtons()
    root.classList.add('show')
    document.body.dataset.shopOpen = '1'
    hooks.onBeforeOpen?.(shop, nextMode, stageEl)
    if (isOutfitMode()) hooks.onStageTabChange?.(activeTab)

    if (shop) {
      setActiveShop({shopId: shop.shopId, kind: shop.kind, openedAt: Date.now()})
      emit({type: 'shop:open', shopId: shop.shopId, kind: shop.kind})
    }
    render()
    if (shop?.kind === 'ebike' || nextMode === 'garage' || nextMode === 'service') {
      const s = getState()
      const owned = s.garage.activeVehicleId
        ? s.garage.vehicles[s.garage.activeVehicleId]
        : Object.values(s.garage.vehicles)[0]
      const initModelId: PersonalEbikeModelId = owned?.modelId ?? 'lijiang_light'
      const initVisual: PersistedEbikeVisual = owned
        ? {...owned.visual}
        : {...PERSONAL_EBIKE_MODELS[initModelId].defaultVisual}
      hooks.onPreviewEbike?.({modelId: initModelId, visual: initVisual})
    }
    return true
  }

  function close(reason: ShopCloseReason = 'user'): void {
    boutique.close(reason)
    if (!open) return
    const closedShopId = currentShop?.shopId ?? mode
    open = false
    root.classList.remove('show', 'wardrobe-overlay', 'garage-overlay', 'shop-overlay--fitting')
    delete root.dataset.mode
    delete root.dataset.kind
    delete root.dataset.bench
    stageViewsEl.hidden = true
    delete document.body.dataset.shopOpen

    // Strict rollback of any unpurchased preview back to real persisted equipped state
    const realEquipped = {...getState().wardrobe.equipped}
    if (previewSnapshot) {
      hooks.onPreviewRollback?.(realEquipped)
      previewSnapshot = null
    }
    previewingLabel = ''
    previewBannerEl.hidden = true
    setStatus('')

    if (currentShop) {
      setActiveShop(null)
      emit({type: 'shop:close', shopId: closedShopId, reason})
    }
    currentShop = null
    hooks.onAfterClose?.(closedShopId, reason)
  }

  closeBtn.onclick = () => close('user')
  randomBtn.onclick = randomizeDraft
  revertBtn.onclick = revertDraft
  wearBtn.onclick = wearDraft
  viewFlipBtn.onclick = () => {
    if (!open || !isOutfitMode()) return
    facingBack = !facingBack
    syncViewButtons()
    hooks.onViewPreset?.(facingBack ? 'back' : 'front')
  }
  viewResetBtn.onclick = () => {
    if (!open || !isOutfitMode()) return
    facingBack = activeTab === 'bag'
    syncViewButtons()
    hooks.onViewPreset?.('reset')
  }

  // 360° orbit drag & wheel/pinch zoom on the 3D preview stage
  const stagePointers = new Map<number, {x: number; y: number}>()
  let stagePinch = 0
  const pinchDist = () => {
    const [a, b] = [...stagePointers.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  stageEl.addEventListener('pointerdown', event => {
    if (!open) return
    event.stopPropagation()
    // The draft bar & stage view controls live on the stage: capturing their pointer would swallow button clicks.
    if (event.target instanceof Element && event.target.closest('.shop-outfit-bar, .shop-stage-views')) return
    try {
      stageEl.setPointerCapture(event.pointerId)
    } catch {}
    stagePointers.set(event.pointerId, {x: event.clientX, y: event.clientY})
    if (stagePointers.size === 2) stagePinch = pinchDist()
  })
  stageEl.addEventListener('dblclick', event => {
    if (!open || !isOutfitMode()) return
    if (event.target instanceof Element && event.target.closest('.shop-outfit-bar, .shop-stage-views')) return
    facingBack = activeTab === 'bag'
    syncViewButtons()
    hooks.onViewPreset?.('reset')
  })
  stageEl.addEventListener('pointermove', event => {
    if (!open) return
    const prev = stagePointers.get(event.pointerId)
    if (!prev) return
    const dx = event.clientX - prev.x
    const dy = event.clientY - prev.y
    prev.x = event.clientX
    prev.y = event.clientY
    if (stagePointers.size === 1) {
      if (mode === 'smoke') {
        packYaw += dx * 0.8
        packPitch = Math.max(-80, Math.min(80, packPitch - dy * 0.5))
        orientPack()
      } else hooks.onOrbitDrag?.(dx, dy)
    } else if (stagePointers.size === 2) {
      const next = pinchDist()
      if (stagePinch > 0 && next > 0) hooks.onOrbitZoom?.((stagePinch - next) * 1.4)
      stagePinch = next
    }
  })
  const releaseStage = (event: PointerEvent) => {
    stagePointers.delete(event.pointerId)
    stagePinch = stagePointers.size === 2 ? pinchDist() : 0
  }
  stageEl.addEventListener('pointerup', releaseStage)
  stageEl.addEventListener('pointercancel', releaseStage)
  stageEl.addEventListener('lostpointercapture', releaseStage)
  stageEl.addEventListener(
    'wheel',
    event => {
      if (!open) return
      event.preventDefault()
      event.stopPropagation()
      hooks.onOrbitZoom?.(event.deltaY)
    },
    {passive: false},
  )

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) return
    if (event.code === 'Escape' && !event.repeat) {
      event.preventDefault()
      event.stopPropagation()
      close('esc')
    }
  }
  window.addEventListener('keydown', onKeyDown, {capture: true})

  const offState = onState((_, changed) => {
    if (!open) return
    if (changed.has('money') || changed.has('wardrobe') || changed.has('garage') || changed.has('walletSeq')) {
      render()
    }
  })

  return {
    root,
    openShop(shopId: string, initialTab?: string) {
      const shop = getShop(shopId)
      if (!shop) return false
      if (shop.kind === 'clothing') {
        if (open) close('user')
        return boutique.open(shop, initialTab)
      }
      return openInternal('shop', shop, initialTab)
    },
    openServiceBay(shopId: string) {
      const shop = getShop(shopId)
      if (!shop) return false
      return openInternal('service', shop, 'service')
    },
    openSmoke(message, shopId) {
      smokeShop = getShop(shopId ?? SMOKE_SHOP_ID) ?? null
      const opened = openInternal('smoke', null, 'packs')
      if (message) setStatus(message, 'warn')
      return opened
    },
    openWardrobe() {
      return openInternal('wardrobe', null, 'presets')
    },
    openGarage() {
      return openInternal('garage', null, 'models')
    },
    setFacingBack(back: boolean) {
      boutique.setFacingBack(back)
      if (!open || !isOutfitMode()) return
      if (facingBack === back) return
      facingBack = back
      syncViewButtons()
    },
    close,
    isOpen: () => open || boutique.isOpen(),
    tick: dt => boutique.tick(dt),
    dispose() {
      close('user')
      boutique.dispose()
      offState()
      window.removeEventListener('keydown', onKeyDown, {capture: true})
      root.remove()
    },
  }
}
