// Walker: cigarette slot, smoke shop and the on-duty no-smoking rule (moved from walk/index.ts, IDOK-1128).
import {mpJoining} from '../ui/mp-pref'
import {isModalOrOverlayOpen, isGlobalHotkeyBlocked} from './input-guard'
import {showSmokeDiscard, hotbarSlot, selectSlot} from '../ui/hotbar'
import {DUTY_NO_SMOKING_TOAST} from '../smoke/session'
import {smokeEnabled} from '../citizen/use-item'
import {isDutyScopeActive, hits} from '../input/keymap'
import {getActiveSaveSnapshot, takeFromPack, openPack} from '../game/save'
import {smokeVisual} from '../smoke/visual'
import {findNearbyShopTrigger, nearestShopPhrase, type ShopTriggerDef} from '../game/shops'
import {walkConfig as cfg} from './config'
import type {WalkCtx} from './walker-ctx'

/** Toast when the player reaches for cigarettes with none left: names the 桂香烟酒 nearest to the player. */
export function noPacksToast(ctx: WalkCtx) {
  const p = ctx.sim.body.translation()
  return `没有香烟了，去${nearestShopPhrase('smoke', {x: p.x, z: p.z})}买`
}

/** The cigarette shop whose trigger ring the walker stands in (十字街总店或任一分店), if any. */
export function smokeShopHere(ctx: WalkCtx): ShopTriggerDef | null {
  const pos = ctx.sim.body.translation()
  const hit = findNearbyShopTrigger(pos.x, pos.z, pos.y - cfg.height / 2, {filter: shop => shop.kind === 'smoke'})
  return hit?.inReach ? hit.shop : null
}

/** True while the walker stands inside a cigarette shop's trigger ring (the only places cigarettes are sold). */
export function atSmokeShop(ctx: WalkCtx) {
  return !!smokeShopHere(ctx)
}

export function usable(ctx: WalkCtx) {
  return (
    ctx.active &&
    !mpJoining() &&
    !ctx.combat.f.down &&
    !ctx.rides?.bike &&
    !ctx.rides?.car &&
    !ctx.rides?.boat &&
    !ctx.inDeepSwim() &&
    !isModalOrOverlayOpen() &&
    !document.body.dataset.shopOpen &&
    document.body.dataset.photo !== 'on'
  )
}

export function cancelSmoke(ctx: WalkCtx) {
  showSmokeDiscard(false)
  ctx.cigarette.stop()
  ctx.smokeHint.hidden = true
  ctx.updateSmokePrompt('')
  ctx.smokeMeter?.hide()
}

export function notifyDutyNoSmoking(_ctx: WalkCtx) {
  window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: DUTY_NO_SMOKING_TOAST, ms: 2200}}))
}

export function cancelSmokeForDuty(ctx: WalkCtx, notify: boolean, dt = 0) {
  const wasActive = ctx.cigarette.active
  const wasSmokeSlot = hotbarSlot() === 'smoke'
  if (wasActive) {
    ctx.cancelSmoke()
    ctx.smoking?.tick(dt, ctx.cigarette.view(), false)
  }
  if (wasSmokeSlot) selectSlot('hand')
  if (notify && (wasActive || wasSmokeSlot)) ctx.notifyDutyNoSmoking()
}

export async function openSmokeShop(ctx: WalkCtx, message?: string) {
  const shop = smokeShopHere(ctx)
  if (!ctx.usable() || !smokeEnabled() || !shop) return
  if (isDutyScopeActive()) {
    ctx.cancelSmokeForDuty(false)
    ctx.notifyDutyNoSmoking()
    return
  }
  if (!ctx.shopOverlay) {
    const {mountShopOverlay} = await import('../ui/shop-overlay')
    if (!ctx.usable() || isDutyScopeActive()) return
    ctx.shopOverlay ??= ctx.mountOverlay(mountShopOverlay)
  }
  ctx.smokeHint.hidden = true
  ctx.updateSmokePrompt('')
  ctx.smokeMeter?.hide()
  ctx.shopOverlay.openSmoke(message, shop.shopId)
}

export function chooseSmoke(ctx: WalkCtx) {
  if (ctx.isPassengerRiding()) return
  if (!ctx.usable() || !smokeEnabled()) return
  if (isDutyScopeActive()) {
    ctx.cancelSmokeForDuty(false)
    ctx.notifyDutyNoSmoking()
    return
  }
  selectSlot('smoke')
  if (ctx.cigarette.inMouth) {
    ctx.smoking?.drop(ctx.cigarette.length)
    ctx.dropSeq = (ctx.dropSeq + 1) % 1000
    ctx.cancelSmoke()
    return
  }
  if (ctx.cigarette.active) return
  const pack = getActiveSaveSnapshot().packs[0]
  if (!ctx.cigarette.start(pack?.brand, pack?.remaining, pack?.opened)) {
    selectSlot('hand')
    if (atSmokeShop(ctx)) void ctx.openSmokeShop('没有香烟了，挑一包吧')
    else window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: noPacksToast(ctx), ms: 3600}}))
    return
  }
  ctx.smoking ??= smokeVisual(ctx.scene, ctx.figure, ctx.camera)
  window.dispatchEvent(new CustomEvent('glol:smoke-lit', {detail: {brand: pack?.brand}}))
}

export function smokeAction(ctx: WalkCtx) {
  if (isDutyScopeActive()) {
    ctx.cancelSmokeForDuty(false)
    ctx.notifyDutyNoSmoking()
    return
  }
  if (!ctx.usable() || !ctx.cigarette.prompt) return
  const puffs = ctx.cigarette.puffs
  ctx.cigarette.act(
    () => takeFromPack(ctx.cigarette.brand),
    () => openPack(ctx.cigarette.brand),
  )
  if (ctx.cigarette.puffs !== puffs) ctx.puffSeq = (ctx.puffSeq + 1) % 1000
  ctx.smokeHint.hidden = true
  ctx.updateSmokePrompt('')
}

export function installSmokeInteractKey(ctx: WalkCtx) {
  window.addEventListener(
    'keydown',
    event => {
      if (ctx.smokeHint.hidden || !ctx.usable() || isGlobalHotkeyBlocked(event.target) || !hits(event.code, 'interact'))
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) ctx.smokeAction()
    },
    true,
  )
}
