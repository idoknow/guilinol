/**
 * 漓尚服饰（服装店）：左边试衣台上的 3D 本人，右边货架；舞台左下「街拍局」进 60 秒搭配小游戏。
 * 由 `ui/shop-overlay.ts` 在服装店开门时委派进来，复用同一套试衣台钩子（walk/shop-hooks.ts）。
 * 拥有：试穿草稿（关店回滚）、店内模式（货架 / 街拍）；买卖只走 `game/commerce.ts` 的原子命令。
 */
import './boutique.css'
import {OUTFIT_ITEMS_BY_ID, OUTFIT_PRESETS_BY_ID, type EquippedOutfit} from '../game/catalog'
import type {ShopTriggerDef} from '../game/shops'
import {emit, getState, onState, setActiveShop} from '../game/state'
import type {BoutiqueCloseReason, BoutiqueCtx, BoutiqueHooks, BoutiqueMode} from './context'
import {sfx} from './sfx'
import {el} from './dom'
import {ICON, aisleForTab, createShopView} from './shop-view'
import {createSnapView, snapBest} from './snap/snap-view'

export type {BoutiqueHooks} from './context'

export interface BoutiqueHandle {
  readonly root: HTMLElement
  open(shop: ShopTriggerDef, initialTab?: string): boolean
  close(reason?: BoutiqueCloseReason): void
  isOpen(): boolean
  setFacingBack(back: boolean): void
  /** 主循环每帧（店开着时）喂进来：街拍局计时、分数滚动。 */
  tick(dt: number): void
  dispose(): void
}

const outfitKey = (eq: EquippedOutfit) => `${eq.top}|${eq.bottom}|${eq.shoes}`

export function mountBoutique(hooks: BoutiqueHooks): BoutiqueHandle {
  const root = document.createElement('section')
  root.className = 'shop-overlay bq'
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', '漓尚服饰')
  root.dataset.mode = 'shop'
  root.innerHTML = `
    <div class="bq-stage">
      <div class="bq-top" data-stage-top>
        <p class="bq-brand" data-shop-only><b>漓尚</b><span>服饰</span></p>
      </div>
      <div class="bq-foot" data-stage-foot>
        <button type="button" class="bq-snap-go" data-shop-only>${ICON.lens}<span>街拍局</span><small></small></button>
        <button type="button" class="bq-icon bq-turn" aria-label="看背面" aria-pressed="false">${ICON.turn}</button>
      </div>
    </div>
    <aside class="bq-panel">
      <div class="bq-shop"></div>
      <div class="bq-snap"></div>
    </aside>
    <div class="bq-layer"></div>`
  document.body.append(root)

  const stage = el<HTMLElement>(root, '.bq-stage')
  const top = el<HTMLElement>(root, '.bq-top')
  const snapGo = el<HTMLButtonElement>(root, '.bq-snap-go')
  const bestEl = el<HTMLElement>(snapGo, 'small')
  const turnBtn = el<HTMLButtonElement>(root, '.bq-turn')

  let open = false
  let mode: BoutiqueMode = 'shop'
  let shop: ShopTriggerDef | null = null
  let draft: EquippedOutfit = {...getState().wardrobe.equipped}
  let facingBack = false
  let trySeq = 0
  const warmQueue: EquippedOutfit[] = []
  let warming = false

  const owns = (id: string): boolean => {
    const w = getState().wardrobe
    const preset = OUTFIT_PRESETS_BY_ID[id]
    if (preset)
      return w.ownedPresetIds.includes(id) || Object.values(preset.items).every(i => w.ownedItemIds.includes(i))
    return w.ownedItemIds.includes(id) || Boolean(OUTFIT_ITEMS_BY_ID[id]?.defaultOwned)
  }

  async function pumpWarm(): Promise<void> {
    if (warming) return
    warming = true
    try {
      while (open && warmQueue.length) {
        const next = warmQueue.shift()
        if (!next) break
        try {
          await hooks.onWarmOutfit?.(next)
        } catch {
          // 预编译失败只是退回到换装时现编，不影响试穿
        }
      }
    } finally {
      warming = false
    }
  }

  const ctx: BoutiqueCtx = {
    root,
    stage,
    hooks,
    shopId: () => shop?.shopId ?? 'shop_nikoniko_apparel',
    real: () => ({...getState().wardrobe.equipped}),
    draft: () => draft,
    async tryOn(next) {
      draft = {...next}
      const my = ++trySeq
      try {
        await hooks.onWarmOutfit?.(draft)
      } catch {
        // 同上：编不了就直接换
      }
      if (my !== trySeq || !open) return false
      hooks.onPreviewOutfit?.(draft)
      return true
    },
    warm(next) {
      if (!hooks.onWarmOutfit) return
      const key = outfitKey(next)
      if (warmQueue.some(q => outfitKey(q) === key)) return
      warmQueue.push({...next})
      if (warmQueue.length > 8) warmQueue.splice(0, warmQueue.length - 8)
      void pumpWarm()
    },
    owns,
    setMode(next) {
      mode = next
      root.dataset.mode = next
      if (next === 'shop') {
        shopView.refresh()
        hooks.onStageTabChange?.(shopView.stageTab())
        syncBest()
      }
    },
    close: reason => close(reason),
  }

  const shopView = createShopView(ctx, el<HTMLElement>(root, '.bq-shop'))
  const snapView = createSnapView(ctx, {
    top,
    panel: el<HTMLElement>(root, '.bq-snap'),
    layer: el<HTMLElement>(root, '.bq-layer'),
  })

  function syncBest(): void {
    const best = snapBest()
    bestEl.textContent = best > 0 ? `最高 ${best.toLocaleString('zh-CN')}` : ''
  }

  function syncTurn(): void {
    turnBtn.setAttribute('aria-pressed', String(facingBack))
    turnBtn.setAttribute('aria-label', facingBack ? '看正面' : '看背面')
  }

  function close(reason: BoutiqueCloseReason = 'user'): void {
    if (!open) return
    if (snapView.running()) snapView.leave()
    open = false
    warmQueue.length = 0
    trySeq++
    const shopId = shop?.shopId ?? 'shop_nikoniko_apparel'
    root.classList.remove('show')
    delete document.body.dataset.shopOpen
    hooks.onStageMood?.(null)
    shopView.leave()
    hooks.onPreviewRollback?.({...getState().wardrobe.equipped})
    setActiveShop(null)
    emit({type: 'shop:close', shopId, reason})
    shop = null
    hooks.onAfterClose?.(shopId, reason)
  }

  snapGo.addEventListener('click', () => {
    if (!open) return
    sfx.tap()
    ctx.setMode('snap')
    snapView.start()
  })
  turnBtn.addEventListener('click', () => {
    if (!open) return
    facingBack = !facingBack
    syncTurn()
    hooks.onViewPreset?.(facingBack ? 'back' : 'front')
  })

  // 舞台：单指拖转身、双指捏合 / 滚轮缩放、双击复位。
  const pointers = new Map<number, {x: number; y: number}>()
  let pinch = 0
  const pinchDist = () => {
    const [a, b] = [...pointers.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  stage.addEventListener('pointerdown', event => {
    if (!open || (event.target instanceof Element && event.target.closest('button'))) return
    event.stopPropagation()
    try {
      stage.setPointerCapture(event.pointerId)
    } catch {
      // 已被别的元素捕获时照样记录指针
    }
    pointers.set(event.pointerId, {x: event.clientX, y: event.clientY})
    if (pointers.size === 2) pinch = pinchDist()
  })
  stage.addEventListener('pointermove', event => {
    const prev = pointers.get(event.pointerId)
    if (!open || !prev) return
    const dx = event.clientX - prev.x
    const dy = event.clientY - prev.y
    prev.x = event.clientX
    prev.y = event.clientY
    if (pointers.size === 1) hooks.onOrbitDrag?.(dx, dy)
    else if (pointers.size === 2) {
      const next = pinchDist()
      if (pinch > 0 && next > 0) hooks.onOrbitZoom?.((pinch - next) * 1.4)
      pinch = next
    }
  })
  const release = (event: PointerEvent) => {
    pointers.delete(event.pointerId)
    pinch = pointers.size === 2 ? pinchDist() : 0
  }
  stage.addEventListener('pointerup', release)
  stage.addEventListener('pointercancel', release)
  stage.addEventListener('lostpointercapture', release)
  stage.addEventListener('dblclick', event => {
    if (!open || (event.target instanceof Element && event.target.closest('button'))) return
    facingBack = false
    syncTurn()
    hooks.onViewPreset?.('reset')
  })
  stage.addEventListener(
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
    const target = event.target as HTMLElement | null
    if (target?.closest?.('input,textarea,[contenteditable="true"]')) return
    if (event.code === 'Escape') {
      if (event.repeat) return
      event.preventDefault()
      event.stopPropagation()
      if (mode === 'snap') snapView.leave()
      else close('esc')
      return
    }
    const handled = mode === 'snap' ? snapView.key(event) : shopView.key(event)
    if (handled) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  window.addEventListener('keydown', onKeyDown, {capture: true})

  const offState = onState((_, changed) => {
    if (!open) return
    if (changed.has('money') || changed.has('wardrobe') || changed.has('walletSeq')) {
      if (mode === 'shop') shopView.refresh()
      else snapView.refresh()
    }
  })

  return {
    root,
    open(next, initialTab) {
      if (open) close('user')
      open = true
      shop = next
      mode = 'shop'
      root.dataset.mode = 'shop'
      draft = {...getState().wardrobe.equipped}
      facingBack = false
      syncTurn()
      syncBest()
      root.classList.add('show')
      document.body.dataset.shopOpen = '1'
      hooks.onBeforeOpen?.(next, 'shop', stage)
      setActiveShop({shopId: next.shopId, kind: next.kind, openedAt: Date.now()})
      emit({type: 'shop:open', shopId: next.shopId, kind: next.kind})
      shopView.enter(aisleForTab(initialTab))
      hooks.onStageTabChange?.(shopView.stageTab())
      return true
    },
    close,
    isOpen: () => open,
    setFacingBack(back) {
      if (!open || facingBack === back) return
      facingBack = back
      syncTurn()
    },
    tick(dt) {
      if (open && mode === 'snap') snapView.tick(dt)
    },
    dispose() {
      close('user')
      offState()
      window.removeEventListener('keydown', onKeyDown, {capture: true})
      root.remove()
    },
  }
}
