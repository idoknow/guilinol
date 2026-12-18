// Walker: [F] interaction context and arbiter wiring, travel state for the HUD, walker hotkeys (moved from walk/index.ts, IDOK-1128).
import {walkConfig as cfg} from './config'
import {getQuietZoneAt} from '../game/quiet-zones'
import {getPlayMode} from '../game/play-mode'
import {isModalOrOverlayOpen, isGlobalHotkeyBlocked} from './input-guard'
import {findNearbyShopTrigger, findNearbyServiceBay, getShop, shopOpensInAnyMode} from '../game/shops'
import {knockdown} from './knockdown'
import {enterYouchaDoor, YOUCHA_SHOP_ID, youchaDoorCandidate} from '../youcha/site'
import {enterRongdongDoor, RONGDONG_ID, rongdongDoorCandidate} from '../rongdong/site'
import {createInteractArbiter} from './interact-arbiter'
import {
  setPrompt,
  type PlayerMode,
  type ActiveVehicleState,
  getState as getGameState,
  updateTravel,
} from '../game/state'
import * as THREE from 'three'
import {getCarFreeAt} from '../game/car-free'
import {selectSlot} from '../ui/hotbar'
import {env} from '../look/time'
import type {WalkCtx} from './walker-ctx'
import {canDismount, DISMOUNT_MOVING_HINT} from './mount-seq'
import {FUJIA_SHOP_ID} from '../fujia/site'

/** 判断能不能下车用的车速（m/s）：汽车取纵向车速和平面速度里大的那个（甩尾横滑也算在走）。 */
function vehicleSpeed(ctx: WalkCtx) {
  const r = ctx.rides
  if (!r) return 0
  return r.car ? Math.max(Math.abs(r.speed), Math.hypot(r.carVelX, r.carVelZ)) : Math.abs(r.speed)
}
export function buildInteractionContext(ctx: WalkCtx) {
  const pos = ctx.rides?.boat?.position ?? ctx.sim.body.translation()
  const footY = ctx.rides?.boat ? pos.y : pos.y - cfg.height / 2
  const quietZone = getQuietZoneAt(pos.x, pos.z)
  const vSnap = ctx.rides?.getInteractSnapshot() ?? {
    aboardKind: null,
    tourDisembarkQueued: false,
    nearDownedVehicle: null,
    nearVehicle: null,
    nearDamagedVehicle: null,
    nearBoat: null,
  }
  const soloEnabled = getPlayMode() === 'solo'
  const handoverReady = Boolean(ctx.trafficDutyRef?.isHandoverReady?.())
  const modalOrOverlayBlocked =
    ctx.combat.f.down ||
    !!ctx.combat.f.helping ||
    isModalOrOverlayOpen() ||
    document.body.dataset.photo === 'on' ||
    !!ctx.shopOverlay?.isOpen() ||
    !!ctx.trafficDutyRef?.isStoryOpen() ||
    (!!ctx.trafficDutyRef?.isTerminalOpen() && !handoverReady)
  // The cigarette shop is the only place to buy cigarettes, so its door opens in every play mode (docs/smoking.md).
  // With a cigarette out, [F] belongs to it (tear / take / light / puff, and the gaps between puffs): no shop door.
  const shopHit = ctx.cigarette.active
    ? null
    : findNearbyShopTrigger(pos.x, pos.z, footY, {
        playerInQuietZone: !!quietZone,
        filter: shop => soloEnabled || shopOpensInAnyMode(shop),
      })
  const drinksCand = !shopHit ? (ctx.drinksBridge?.getCandidate() ?? null) : null
  const mldCand = !shopHit && !drinksCand ? (ctx.merrylandBridge?.getCandidate() ?? null) : null
  // 十字街桌游馆：任何玩法模式都开门，叼着烟时 [F] 归烟（同烟铺）。
  const fujiaCand =
    !shopHit && !drinksCand && !ctx.cigarette.active ? ctx.fujiaDoor.candidate(pos.x, pos.z, footY) : null
  // 解放西路金龍寨打油茶（docs/youcha.md）
  const youchaCand =
    !shopHit && !drinksCand && !mldCand && !ctx.cigarette.active ? youchaDoorCandidate(pos.x, pos.z, footY) : null
  // 普陀山西壁脚七彩溶洞（docs/rongdong.md）
  const rongdongCand =
    !shopHit && !drinksCand && !mldCand && !youchaCand && !ctx.cigarette.active
      ? rongdongDoorCandidate(pos.x, pos.z, footY)
      : null
  // 三多路三轮车行柜台：租车 / 还车（docs/tricycle-rental.md）
  const stallCand =
    !shopHit && !drinksCand && !mldCand && !fujiaCand && !youchaCand && !rongdongCand
      ? (ctx.stall?.candidate(pos.x, pos.z, footY) ?? null)
      : null
  const nearShop = shopHit
    ? {
        shopId: shopHit.shop.shopId,
        brandName: shopHit.shop.brandName,
        displayName:
          shopHit.shop.kind === 'smoke'
            ? `买烟 · ${shopHit.shop.brandName}`
            : shopHit.shop.kind === 'cards'
              ? `打牌 · ${shopHit.shop.brandName}`
              : shopHit.shop.displayName,
        distance: shopHit.distance,
        anyMode: shopOpensInAnyMode(shopHit.shop),
      }
    : drinksCand
      ? {
          shopId: drinksCand.shopId,
          brandName: drinksCand.brandName,
          displayName: drinksCand.actionLabel
            ? drinksCand.actionLabel
            : drinksCand.hasReadyOrder
              ? `取杯 · ${drinksCand.brandName}`
              : drinksCand.insideShop
                ? `点单 · ${drinksCand.brandName}`
                : drinksCand.brandName,
          // Inside the shop the counter always wins; out on the forecourt a car / bike parked next to the shop must
          // stay mountable (载具停在店门口上不了车), so the door yields to any rideable vehicle within reach.
          distance: drinksCand.insideShop ? 0 : drinksCand.distanceM,
          yieldsToVehicle: !drinksCand.insideShop,
        }
      : mldCand
        ? {
            shopId: mldCand.shopId,
            brandName: mldCand.brandName,
            displayName: mldCand.displayName,
            distance: mldCand.distance,
          }
        : (fujiaCand ?? youchaCand ?? rongdongCand ?? stallCand)
  const serviceHit = soloEnabled && findNearbyServiceBay(pos.x, pos.z, footY, {playerInQuietZone: !!quietZone})
  const nearServiceBay = serviceHit
    ? {shopId: serviceHit.shop.shopId, displayName: serviceHit.shop.displayName, distance: serviceHit.distance}
    : null
  const crashed = !!ctx.crashSession || document.body.dataset.rideCrash === '1' || knockdown.isDown
  const standingUp = !!ctx.standUpSession
  const pickingUpKind = ctx.pickupSession ? ctx.pickupSession.rec.kind : null
  const dutyCand =
    ctx.trafficDutyRef?.getInteractCandidate({
      active: ctx.active,
      modalOrOverlayBlocked,
      crashed,
      standingUp,
      pickingUpKind,
      aboardKind: vSnap.aboardKind,
      nearDownedVehicle: vSnap.nearDownedVehicle,
      nearShop,
      nearServiceBay,
    }) ?? null
  const nearTicketHandover =
    dutyCand?.action === 'handover_ticket'
      ? {label: dutyCand.label, distance: dutyCand.distance, canDeliverNow: dutyCand.canDeliverNow}
      : null
  const nearDutyOfficer =
    dutyCand?.action === 'talk_officer' ? {label: dutyCand.label, distance: dutyCand.distance} : null
  const nearTrafficViolator =
    dutyCand?.action === 'whistle_cite'
      ? {label: dutyCand.label, violation: dutyCand.violation, fineYuan: dutyCand.fineYuan, action: dutyCand.action}
      : null
  const deepSwim = ctx.inDeepSwim()
  return {
    active: ctx.active,
    soloEnabled,
    modalOrOverlayBlocked,
    crashed,
    canGetUp: knockdown.phase === 'mashing',
    standingUp,
    pickingUpKind,
    aboardKind: vSnap.aboardKind,
    tourDisembarkQueued: vSnap.tourDisembarkQueued,
    inQuietZone: !!quietZone,
    nearDownedVehicle: deepSwim ? null : vSnap.nearDownedVehicle,
    nearShop: deepSwim ? null : nearShop,
    nearServiceBay: deepSwim ? null : nearServiceBay,
    nearTicketHandover: deepSwim ? null : nearTicketHandover,
    nearTrafficViolator: deepSwim ? null : nearTrafficViolator,
    nearDutyOfficer: deepSwim ? null : nearDutyOfficer,
    nearVehicle: deepSwim ? null : vSnap.nearVehicle,
    nearDamagedVehicle: deepSwim ? null : (vSnap.nearDamagedVehicle ?? null),
    nearBoat: vSnap.nearBoat,
    nearSwimShore:
      !ctx.rides?.car && !ctx.rides?.bike && !ctx.rides?.boat ? (ctx.swim?.getShorePrompt() ?? null) : null,
  }
}

export function makeInteractArbiter(ctx: WalkCtx) {
  return createInteractArbiter({
    getContext: ctx.buildInteractionContext,
    startRescue: limit => ctx.combat.start(limit),
    stopRescue: () => ctx.combat.stop(),
    onOpenShop(shopId) {
      if (shopId === 'wangcheng_drinks_shop') {
        ctx.drinksBridge?.interact()
        return
      }
      if (shopId === 'merryland_bus_stop') {
        ctx.merrylandBridge?.interact()
        return
      }
      if (shopId === YOUCHA_SHOP_ID) {
        enterYouchaDoor()
        return
      }
      if (shopId === RONGDONG_ID) {
        enterRongdongDoor()
        return
      }
      if (ctx.stall?.interact(shopId)) return
      if (shopId === FUJIA_SHOP_ID) {
        void ctx.fujiaDoor.enter()
        return
      }
      const shop = getShop(shopId)
      if (!shop) return
      if (shop.kind === 'smoke') {
        void ctx.openSmokeShop()
        return
      }
      if (shop.kind === 'cards') {
        window.dispatchEvent(
          new CustomEvent('glol:cards-open', {detail: {shopId: shop.shopId, name: shop.displayName}}),
        )
        return
      }
      ctx.shopOverlay?.openShop(shop.shopId)
    },
    onOpenService(shopId) {
      ctx.shopOverlay?.openServiceBay(shopId)
    },
    onHandoverTicket() {
      void ctx.trafficDutyRef?.interact()
    },
    onTalkOfficer() {
      void ctx.trafficDutyRef?.interact()
    },
    onWhistleCite() {
      void ctx.trafficDutyRef?.interact()
    },
    onVehicleOrBoatInteract() {
      // The tick has not finished getting off yet; boarding another vehicle now would charge and skip its mount (IDOK-449).
      if ((ctx.wasBike && !ctx.rides?.bike) || (ctx.wasCar && !ctx.rides?.car)) return
      // 车在走就先给红字（入座后边关门边起步时也要提示），再看动画锁（IDOK-1227）。
      if ((ctx.rides?.car || ctx.rides?.bike) && !canDismount(vehicleSpeed(ctx))) {
        window.dispatchEvent(
          new CustomEvent('walk:toast', {detail: {text: DISMOUNT_MOVING_HINT, ms: 1800, tone: 'warn'}}),
        )
        return
      }
      // 上下车动画（含关门、跨上）播完之前不接新的 F，免得门半开又被重开或人瞬移。
      if (
        ctx.driverPose.busy ||
        ctx.dismountLock.busy ||
        ctx.twoWheelDismount.active ||
        (ctx.rides?.bike && !ctx.ridePose.mounted)
      )
        return
      if (ctx.rides?.car || ctx.rides?.bike) {
        const pNow = ctx.sim.body.translation()
        ctx.poseInterp.snap(pNow.x, pNow.y, pNow.z, ctx.rides.heading)
        ctx.follow(0, true)
      }
      ctx.rides?.interact()
      ctx.publishMountedEbike()
    },
    onSwimClimbShore() {
      ctx.swim?.climbShore()
    },
    onDamagedVehicleInteract() {
      const now = performance.now()
      if (now - ctx.lastDamagedHintAt < 1800) return
      ctx.lastDamagedHintAt = now
      window.dispatchEvent(
        new CustomEvent('walk:toast', {detail: {text: '该共享电动车已摔坏报废，无法再次解锁或骑行', ms: 2200}}),
      )
    },
    onSoftHint(text) {
      window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text, ms: 2200}}))
    },
    onGetUp() {
      window.dispatchEvent(new CustomEvent('walk:knockdown-mash'))
    },
    onDecisionChange(decision) {
      if (decision.label && !decision.disabled) {
        const kind =
          decision.action === 'open_shop'
            ? 'shop'
            : decision.action === 'open_service'
              ? 'service'
              : decision.action === 'dismount'
                ? 'dismount'
                : decision.action === 'pickup_downed'
                  ? 'pickup'
                  : decision.action === 'board_boat' || decision.action === 'climb_shore'
                    ? 'boat'
                    : decision.action === 'get_up' ||
                        decision.action === 'handover_ticket' ||
                        decision.action === 'whistle_cite' ||
                        decision.action === 'talk_officer'
                      ? 'hint'
                      : 'vehicle'
        setPrompt({key: decision.key ?? 'F', text: decision.label, kind})
      } else {
        setPrompt(null)
      }
    },
  })
}

export function syncGameTravelState(ctx: WalkCtx) {
  const pos = ctx.rides?.boat?.position ?? ctx.sim.body.translation()
  const quietZone = getQuietZoneAt(pos.x, pos.z)
  let mode: PlayerMode = 'foot'
  let vehicleState: ActiveVehicleState | null = null
  if (ctx.rides?.car) {
    mode = 'car'
    const tel = ctx.rides.carTelemetry
    vehicleState = {
      kind: 'car',
      id: `car_world:${ctx.rides.car.uuid}`,
      speedKmh: tel?.kmh ?? Math.round(Math.abs(ctx.rides.speed) * 3.6),
      gear: tel?.gearLabel === 'R' ? 'R' : tel?.gearLabel === 'N' ? 'N' : 'D',
      damage: 0,
    }
  } else if (ctx.rides?.bike) {
    const isBicycle = ctx.rides.rideKind === 'bicycle'
    mode = isBicycle ? 'bike' : 'ebike'
    const tel = ctx.rides.ebikeTelemetry
    const ownership =
      (ctx.rides.bike.userData.ownership as ActiveVehicleState['ownership'] | undefined) ??
      (ctx.rides.isShared ? 'shared' : 'personal')
    const gearLabel = tel?.gearLabel as ActiveVehicleState['gearLabel'] | undefined
    const instanceId = ctx.rides.bikeInstanceId
    const ownedDur = instanceId ? getGameState().garage.vehicles[instanceId]?.durabilityPct : undefined
    const durabilityPct = ownedDur ?? ctx.rides.bikeDurabilityPct
    vehicleState = {
      kind: isBicycle ? 'bike' : 'ebike',
      id: instanceId ?? `${ctx.rides.isShared ? 'shared_ebike' : 'world_ebike'}:${ctx.rides.bike.uuid}`,
      speedKmh: tel?.kmh ?? Math.round(Math.abs(ctx.rides.speed) * 3.6),
      gear: 'D',
      damage: THREE.MathUtils.clamp(1 - durabilityPct / 100, 0, 1),
      ownership,
      modelId: ctx.rides.bikeModelId ?? undefined,
      gearLabel,
      batteryPct: tel?.batteryPct ?? ctx.rides.ebikeBattery,
      durabilityPct,
      parkLocked: false,
    }
  } else if (ctx.rides?.boat) {
    mode = 'boat'
    vehicleState = {
      kind: 'boat',
      id: ctx.rides.freeKind ?? 'tour_boat',
      speedKmh: Math.round(Math.abs(ctx.rides.speed) * 3.6),
      damage: 0,
    }
  }
  ctx.outfitController.setRidingEbike(Boolean(ctx.rides?.bike && ctx.rides.rideKind !== 'bicycle'))
  updateTravel(mode, vehicleState, {quiet: !!quietZone, name: quietZone?.name, carFree: !!getCarFreeAt(pos.x, pos.z)})
}

export function installWalkKeys(ctx: WalkCtx) {
  window.addEventListener('keydown', event => {
    if (
      ctx.active &&
      ctx.cigarette.active &&
      !event.repeat &&
      !isGlobalHotkeyBlocked(event.target) &&
      !isModalOrOverlayOpen()
    ) {
      if (event.code === 'Escape') {
        selectSlot('hand')
      }
    }
    if (ctx.active) ctx.ebikeAudio.unlock()
    if (ctx.active && ctx.rides?.car && !event.repeat && !isGlobalHotkeyBlocked(event.target)) {
      if (event.code === 'KeyK') {
        event.preventDefault()
        ctx.handleCarGearboxResult(ctx.carGearbox.ignition(undefined, ctx.rides.speed))
        return
      }
      if (event.code === 'Digit0') {
        event.preventDefault()
        ctx.handleCarGearboxResult(ctx.carGearbox.shift('P', {speedMs: ctx.rides.speed, brake: ctx.lastCarBraking}))
        return
      }
      if (event.code === 'KeyB') {
        event.preventDefault()
        const on = ctx.carGearbox.toggleHazard()
        if (!ctx.verify || ctx.stuntMode)
          window.dispatchEvent(
            new CustomEvent('walk:toast', {detail: {text: on ? '轿车双闪已开启' : '轿车双闪已关闭', ms: 1400}}),
          )
        return
      }
    }
    if (
      ctx.active &&
      ctx.rides?.boat &&
      !event.repeat &&
      !isGlobalHotkeyBlocked(event.target) &&
      event.code === 'KeyL'
    ) {
      event.preventDefault()
      const lit = ctx.rides.toggleBoatLight(env.night)
      ctx.boatLightCached = lit
      ctx.boatLightDirty = false
      ctx.boatLightNightPrev = env.night > 0.12
      window.dispatchEvent(new CustomEvent('walk:boat-light', {detail: {lit, manual: true}}))
      if (!ctx.verify || ctx.stuntMode)
        window.dispatchEvent(
          new CustomEvent('walk:toast', {detail: {text: lit ? '船灯已点亮' : '船灯已关闭', ms: 1400}}),
        )
      return
    }
    // 步行时 L 归快捷互动菜单（ui/interaction-menu.ts），寻车在菜单里
  })
}
