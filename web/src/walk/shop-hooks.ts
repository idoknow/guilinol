// Walker: shop hint rings, showroom bikes, shop/garage/wardrobe overlay and its camera, free test rides (moved from walk/index.ts, IDOK-1128).
import {getShop, listShops, MOD_GARAGE_SHOP_ID, nearestShopPhrase, shopOpensInAnyMode} from '../game/shops'
import {flexTier} from '../game/emoto-flex'
import {playBurnoutRev, playTierUp, playWrench} from '../mod-garage/sfx'
import * as THREE from 'three'
import {ebikeBodyStyleFor, vehicleModel} from './vehicle-model'
import {twoWheelModelFor} from './two-wheel-models'
import {createInitialTwoWheelOpState} from './ebike-state-coupling'
import {getState as getGameState, onEvent as onGameEvent} from '../game/state'
import {knockdown} from './knockdown'
import {clearAvatarPose} from './avatar-rig'
import {avatar} from '../look/avatar'
import {soloServices, onPlayMode, getPlayMode} from '../game/play-mode'
import {walkConfig as cfg} from './config'
import {env} from '../look/time'
import {PERSONAL_EBIKE_MODELS, personalPaintIndex} from '../game/catalog'
import type {ShopCloseReason} from '../ui/shop-overlay'
import {isModalOrOverlayOpen} from './input-guard'
import {warmOutfit} from './outfit-warm'
import {setGarageMenuProvider} from '../ui/interaction-menu'
import {createAssetsView, type AssetsViewController, type OpenAssetsOptions} from '../ui/assets-view'
import type {WalkCtx} from './walker-ctx'

const assetsViews = new WeakMap<WalkCtx, AssetsViewController>()
/** 改装台连着装：8 s 内每装一件扳手的「叮」升一级。 */
const benchCombo = new WeakMap<WalkCtx, {at: number; step: number}>()
const showcasePos = new THREE.Vector3()

const benchPanelRect = () => document.querySelector('.shop-drawer')?.getBoundingClientRect()

/** 改装台开着时的反馈句柄（火花、镜头对焦）；别的店返回 undefined。 */
function benchFx(ctx: WalkCtx) {
  const fx = ctx.modGarageStorefront?.bench()
  return fx?.active ? fx : undefined
}
const assetsListeners = new WeakMap<WalkCtx, {assets: EventListener; garage: EventListener; wardrobe: EventListener}>()

function ensureAssetsView(ctx: WalkCtx): AssetsViewController {
  let ctrl = assetsViews.get(ctx)
  if (!ctrl) {
    ctrl = createAssetsView(ctx)
    assetsViews.set(ctx, ctrl)
  }
  return ctrl
}

export function openAssetsView(ctx: WalkCtx, opts?: OpenAssetsOptions | null): boolean {
  return ensureAssetsView(ctx).open(opts ?? undefined)
}
export function closeAssetsView(ctx: WalkCtx): void {
  assetsViews.get(ctx)?.close()
}
export function isAssetsViewOpen(ctx: WalkCtx): boolean {
  return Boolean(assetsViews.get(ctx)?.isOpen())
}
export function refreshAssetsViewClothing(ctx: WalkCtx): void {
  assetsViews.get(ctx)?.refreshClothing()
}
export function updateAssetsView(ctx: WalkCtx, dt: number): void {
  assetsViews.get(ctx)?.update(dt)
}
export function renderAssetsView(ctx: WalkCtx, renderer: THREE.WebGLRenderer): boolean {
  return Boolean(assetsViews.get(ctx)?.render(renderer))
}

export function makeShopRings(ctx: WalkCtx) {
  return listShops().map(shop => {
    const mat = new THREE.MeshBasicMaterial({
      color:
        shop.kind === 'clothing'
          ? 0xffc53d
          : shop.kind === 'smoke'
            ? 0xe0614a
            : shop.kind === 'cards'
              ? 0x35b878
              : 0x20d6c1,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    })
    const ring = new THREE.Mesh(ctx.shopRingGeo, mat)
    ring.renderOrder = 4
    ring.visible = false
    ctx.shopHintGroup.add(ring)
    return {shop, ring, mat}
  })
}

export function makeShowroomBikes(ctx: WalkCtx) {
  return listShops().flatMap(shop =>
    (shop.displayStands ?? []).map((stand, idx) => {
      const visual = ctx.SHOWROOM_SIGNATURES[stand.modelId]
      const mesh = vehicleModel('bike', idx, {visual})
      mesh.name = `showroom-${stand.modelId}`
      mesh.position.set(stand.pos[0], stand.pos[1] + stand.plinthHeight, stand.pos[2])
      mesh.rotation.set(0, stand.yaw, 0, 'YXZ')
      mesh.userData.showroomStand = stand.id
      mesh.userData.modelId = stand.modelId
      mesh.userData.paintColor = visual.paintColor
      ctx.ebikeShowroomGroup.add(mesh)
      return {shop, stand, mesh, snapped: false}
    }),
  )
}

export function finishActiveTestRide(
  ctx: WalkCtx,
  reason: 'timeout' | 'out_of_bounds' | 'user' | 'dismount_far' | 'mode_switch' | 'purchase',
) {
  const trial = getGameState().garage.activeTestRide
  if (!trial || !ctx.rides) return
  ctx.testRideBrakeTimer = 0
  ctx.testRideOobSince = 0
  const restoreFoot = ctx.rides.bikeOwnership === 'test_ride' || (!ctx.rides.bike && !ctx.rides.car && !ctx.rides.boat)
  if (restoreFoot) {
    ctx.crashSession = null
    ctx.standUpSession = null
    ctx.pickupSession = null
    knockdown.reset()
    ctx.syncKnockdownDomState(false)
    ctx.resetAirTracker()
  }
  for (const rec of ctx.downedBikes) {
    if (rec.mesh.userData.instanceId !== trial.instanceId) continue
    ctx.removeDownedHazard(rec)
    ctx.downedBikes.delete(rec)
  }
  const ended = ctx.rides.endTestRide(reason)
  if (ended) {
    if (restoreFoot) {
      ctx.releaseDynamicBike()
      ctx.ridePose.reset()
      ctx.resetMotion()
      clearAvatarPose(ctx.figure)
      ctx.stopLocomotionActions()
      if (ctx.active) ctx.restoreFootLocomotion(avatar.clips.idle)
      ctx.twoWheelOp = createInitialTwoWheelOpState()
      ctx.input.clearRun()
      ctx.input.syncRideHud(null, null)
      ctx.applyFootController()
      ctx.wasBike = false
    }
    if ((!ctx.verify || ctx.stuntMode) && reason !== 'mode_switch' && reason !== 'purchase') {
      const label =
        reason === 'timeout'
          ? '试驾时间已到，车辆已安全归还车行'
          : reason === 'out_of_bounds'
            ? '超出试驾范围，车辆已安全归还车行'
            : reason === 'dismount_far'
              ? '已离开试驾车，试驾自动结束'
              : '已结束免费试驾，欢迎回「漓行电驴行」选购'
      window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: label, ms: 2800}}))
    }
  }
}

export function summonPersonalWithToast(ctx: WalkCtx, vehicleId?: string) {
  if (!soloServices() || !ctx.rides) return {ok: false as const, code: 'NOT_ON_FOOT' as const}
  const p = ctx.sim.body.translation()
  const res = ctx.rides.summonPersonalBike({x: p.x, y: p.y - cfg.height / 2, z: p.z}, ctx.yaw, vehicleId)
  if (!ctx.verify || ctx.stuntMode) {
    const msg = res.ok
      ? '个人电摩已送达路边（已挂 P 档并支好边撑），按 F 上车'
      : res.code === 'QUIET_ZONE_BLOCKED'
        ? '校园安静区内禁止召唤个人电摩，请走到校外路边'
        : res.code === 'COOLDOWN'
          ? `召唤冷却中（剩余 ${Math.ceil((res.cooldownRemainingMs ?? 0) / 1000)} 秒）`
          : res.code === 'NO_OWNED_VEHICLE'
            ? `车库暂空，前往${nearestShopPhrase('ebike')}选购个人电摩`
            : res.code === 'NOT_ON_FOOT'
              ? '请先下车到路边步行状态再召唤个人电摩'
              : res.code === 'IN_TEST_RIDE'
                ? '试驾进行中无法召唤个人电摩'
                : '当前周围空间不足，挪到开阔路边再试'
    window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: msg, ms: 2500}}))
  }
  return res
}

export function installShopEvents(ctx: WalkCtx) {
  onGameEvent(ev => {
    if (!soloServices()) return
    if (ev.type === 'shop:buy') {
      ctx.ebikeAudio.unlock()
      if (ev.itemType === 'ebike_model') {
        ctx.ebikeAudio.playVehicleUnlockFanfare()
        if (getGameState().garage.activeTestRide) ctx.finishActiveTestRide('purchase')
        const activeId = getGameState().garage.activeVehicleId
        if (activeId) ctx.rides?.spawnPersonalBikeAtBay(ev.shopId, activeId)
        if (!ctx.verify && ctx.active) {
          // 购入电动车后直接切入专属 3D「我的资产」提车庆祝动画
          openAssetsView(ctx, {category: 'vehicle', vehicleId: activeId ?? undefined, celebrate: true})
        } else if (!ctx.verify || ctx.stuntMode) {
          window.dispatchEvent(
            new CustomEvent('walk:toast', {
              detail: {text: `成交通知：已购入，当前余额 ¥${getGameState().money}`, ms: 2600},
            }),
          )
        }
      } else {
        ctx.ebikeAudio.playShopBuySuccess()
        if (!ctx.verify || ctx.stuntMode) {
          window.dispatchEvent(
            new CustomEvent('walk:toast', {
              detail: {text: `成交通知：已购入，当前余额 ¥${getGameState().money}`, ms: 2600},
            }),
          )
        }
      }
    } else if (ev.type === 'garage:mod' || ev.type === 'garage:service') {
      ctx.rides?.refreshPersonalBikeVisual(ev.vehicleId)
      const owned = getGameState().garage.vehicles[ev.vehicleId]
      if (owned && ctx.mountedStaticBike && ctx.mountedStaticBike.userData.instanceId === ev.vehicleId) {
        ctx.ebikeRig.applyMods(owned.visual, (ctx.mountedStaticBike.userData.paint as number | undefined) ?? 0)
      }
    } else if (ev.type === 'outfit:equip' || ev.type === 'save:loaded') {
      ctx.syncWalkOutfit(getGameState().wardrobe)
    }
  })
}

export function openSafeWardrobe(ctx: WalkCtx) {
  if (!ctx.active || !ctx.shopOverlay) return false
  if (
    ctx.rides?.car ||
    ctx.inDeepSwim() ||
    ctx.crashSession ||
    ctx.standUpSession ||
    ctx.pickupSession ||
    knockdown.isDown
  ) {
    if (!ctx.verify || ctx.stuntMode) {
      window.dispatchEvent(
        new CustomEvent('walk:toast', {detail: {text: '请先上岸、下车或站稳后再打开随身衣橱', ms: 2200}}),
      )
    }
    return false
  }
  return ctx.shopOverlay?.openWardrobe()
}

/** `dt`：展台相机每帧更新时传进来（胎烟、轮子空转、灯效呼吸要走时间）；换车型、换件时同步一下传 0。 */
export function syncShopShowcaseBike(ctx: WalkCtx, dt = 0) {
  if (!ctx.shopCam || !ctx.shopEbikeShowcaseRig.root.visible) return
  const fx = benchFx(ctx)
  const dy = fx?.bikeDy() ?? 0
  ctx.shopEbikeShowcaseRig.update({
    pos: dy ? showcasePos.copy(ctx.shopCam.stagePos).setY(ctx.shopCam.stagePos.y + dy) : ctx.shopCam.stagePos,
    heading: ctx.shopCam.subjectYaw,
    groundPitch: 0,
    lean: 0,
    wheelie: 0,
    steerInput: 0,
    speed: 0,
    headlight: env.night > 0.35 ? 'low' : 'off',
    night: env.night,
    burnout: fx?.burnout() ?? 0,
    dt,
  })
}

export function updateShopShowcaseCamera(ctx: WalkCtx) {
  if (!ctx.shopCam) return
  const fx = benchFx(ctx)
  const lookShift = fx?.step(ctx.shopCam, ctx.shopCam.stagePos)
  const hold = fx?.burnoutBeat() ?? 0
  if (hold > 0.3) playBurnoutRev(hold)
  syncShopShowcaseBike(ctx, fx?.dt() ?? 0)
  const focusY = ctx.shopCam.stagePos.y + ctx.shopCam.targetHeightOffset
  ctx.shopLookTarget.set(ctx.shopCam.stagePos.x, focusY, ctx.shopCam.stagePos.z)
  if (lookShift) ctx.shopLookTarget.add(lookShift)
  const cosP = Math.cos(ctx.shopCam.orbitPitch)
  ctx.shopCamDir
    .set(Math.sin(ctx.shopCam.orbitYaw) * cosP, Math.sin(ctx.shopCam.orbitPitch), Math.cos(ctx.shopCam.orbitYaw) * cosP)
    .normalize()
  let dist = ctx.shopCam.orbitRadius
  ctx.shopRay.origin = {x: ctx.shopLookTarget.x, y: ctx.shopLookTarget.y, z: ctx.shopLookTarget.z}
  ctx.shopRay.dir = {x: ctx.shopCamDir.x, y: ctx.shopCamDir.y, z: ctx.shopCamDir.z}
  const rayHit = ctx.sim.world.castRay(
    ctx.shopRay,
    dist,
    true,
    undefined,
    undefined,
    ctx.sim.capsule,
    undefined,
    ctx.shopWallFilter,
  )
  if (rayHit) dist = Math.min(dist, Math.max(0.75, rayHit.timeOfImpact - 0.22))
  const shapeHit = ctx.sim.world.castShape(
    ctx.shopLookTarget,
    ctx.shopCamId,
    ctx.shopCamDir,
    ctx.shopBall,
    0.02,
    dist,
    false,
    undefined,
    undefined,
    ctx.sim.capsule,
    undefined,
    ctx.shopWallFilter,
  )
  if (shapeHit) dist = Math.min(dist, Math.max(0.75, shapeHit.time_of_impact - 0.05))
  ctx.camera.position.copy(ctx.shopLookTarget).addScaledVector(ctx.shopCamDir, dist)
  fx?.shake(ctx.camera.position, ctx.shopLookTarget)
  ctx.camera.lookAt(ctx.shopLookTarget)
  fx?.frame(ctx.camera, benchPanelRect)
}

export function mountOverlay(ctx: WalkCtx, mountShopOverlay: typeof import('../ui/shop-overlay').mountShopOverlay) {
  return mountShopOverlay({
    onBeforeOpen(shop, overlayMode, stageEl) {
      closeAssetsView(ctx)
      ctx.fishing?.suspend()
      ctx.input.clearTransientInput(true)
      ctx.holds.set('shop', true)
      ctx.external = null
      ctx.rides?.stop()
      ctx.vx = ctx.vz = 0
      ctx.savedStreetPose = {
        yaw: ctx.yaw,
        pitch: ctx.pitch,
        arm: ctx.arm,
        figurePos: ctx.figure.position.clone(),
        figureYaw: ctx.figure.rotation.y,
        camPos: ctx.camera.position.clone(),
        camQuat: ctx.camera.quaternion.clone(),
        fov: ctx.camera.fov,
      }
      ctx.smoking?.setFirstPerson(false)
      const isOutfitFitting = overlayMode === 'wardrobe' || shop?.kind === 'clothing'
      if (isOutfitFitting) {
        const curPos = ctx.sim.getCachedBodyPose()
        ctx.swim?.present(0, curPos.x, curPos.z, ctx.facing, ctx.camera.position, false)
        ctx.emote.reset()
        ctx.smoking?.resetPose()
        ctx.holdLayer.reset()
        ctx.locomotion.halt()
        if (ctx.rides?.bike || ctx.rides?.boat) clearAvatarPose(ctx.figure)
        ctx.restoreFootLocomotion(avatar.clips.idle)
        ctx.mixer.update(0)
        ctx.outfitController.applyEquipped(getGameState().wardrobe.equipped, {
          ridingEbike: false,
          autoHelmetOnRide: getGameState().wardrobe.autoHelmetOnRide,
        })
        ctx.shopCam = null
        ctx.shopEbikeShowcaseRig.root.visible = false
        ctx.ensureFittingStage().open(ctx.figure, {
          soleOffset: ctx.soleOffset,
          mode: overlayMode === 'wardrobe' ? 'wardrobe' : 'shop',
          initialTab: 'presets',
          stageEl,
          onFacingChange(back) {
            ctx.shopOverlay?.setFacingBack(back)
          },
        })
        document.body.dataset.shopFitting = '1'
        return
      }
      const isEbikeShowcase = shop?.kind === 'ebike' || overlayMode === 'garage' || overlayMode === 'service'
      if (shop) {
        const sx = shop.cameraRig.stagePos[0],
          sz = shop.cameraRig.stagePos[2]
        const sy = ctx.supportAt(sx, sz, shop.cameraRig.stagePos[1])?.y ?? ctx.figure.position.y
        ctx.shopCam = {
          stagePos: new THREE.Vector3(sx, sy, sz),
          subjectYaw: shop.facingYaw,
          orbitYaw: shop.cameraRig.stageYaw,
          orbitPitch: shop.cameraRig.pitchRad,
          orbitRadius: shop.cameraRig.orbitRadius,
          minRadius: shop.cameraRig.minRadius,
          maxRadius: shop.cameraRig.maxRadius,
          targetHeightOffset: shop.cameraRig.targetHeightOffset,
          fovDeg: shop.cameraRig.fovDeg,
        }
        if (isEbikeShowcase) {
          ctx.figure.visible = false
          ctx.shopEbikeShowcaseRig.root.visible = true
        }
        if (shop.shopId === MOD_GARAGE_SHOP_ID) {
          const fx = ctx.modGarageStorefront?.bench(true)
          if (fx) {
            fx.reset()
            ctx.shopEbikeShowcaseRig.clearSmoke()
            fx.active = true
            fx.focus('side')
          }
        }
        ctx.camera.fov = ctx.shopCam.fovDeg
        ctx.camera.updateProjectionMatrix()
        ctx.updateShopShowcaseCamera()
      } else {
        ctx.shopCam = {
          stagePos: ctx.figure.position.clone(),
          subjectYaw: ctx.yaw + Math.PI * 0.75,
          orbitYaw: ctx.yaw + Math.PI,
          orbitPitch: 0.18,
          orbitRadius: isEbikeShowcase ? 2.9 : 3.1,
          minRadius: 2.0,
          maxRadius: 4.6,
          targetHeightOffset: isEbikeShowcase ? 0.72 : 1.05,
          fovDeg: 44,
        }
        if (isEbikeShowcase) {
          ctx.figure.visible = false
          ctx.shopEbikeShowcaseRig.root.visible = true
        } else {
          ctx.shopEbikeShowcaseRig.root.visible = false
        }
        ctx.camera.fov = ctx.shopCam.fovDeg
        ctx.camera.updateProjectionMatrix()
        ctx.updateShopShowcaseCamera()
      }
    },
    onPreviewEbike(preview) {
      const paintIdx = personalPaintIndex(preview.modelId)
      ctx.shopEbikeShowcaseRig.setVehicleType('normal', paintIdx)
      ctx.shopEbikeShowcaseRig.applyMods(preview.visual, paintIdx)
      const style = ebikeBodyStyleFor(paintIdx, false, preview.modelId)
      ctx.shopEbikeShowcaseRig.setBodyStyle(
        style,
        twoWheelModelFor(style, false, ctx.SHOWROOM_SIGNATURES[preview.modelId]?.modelId),
      )
      ctx.syncShopShowcaseBike()
    },
    onStageTabChange(tab) {
      if (ctx.fittingStage?.isActive()) ctx.fittingStage.setTab(tab)
    },
    onViewPreset(preset) {
      if (ctx.fittingStage?.isActive()) ctx.fittingStage.turnTo(preset)
    },
    onOrbitDrag(dx, dy) {
      if (ctx.fittingStage?.isActive()) {
        ctx.fittingStage.drag(dx, dy)
        return
      }
      if (!ctx.shopCam) return
      benchFx(ctx)?.release()
      ctx.shopCam.orbitYaw -= dx * 0.008
      ctx.shopCam.orbitPitch = THREE.MathUtils.clamp(ctx.shopCam.orbitPitch + dy * 0.005, 0.04, 0.65)
      ctx.updateShopShowcaseCamera()
    },
    onOrbitZoom(delta) {
      if (ctx.fittingStage?.isActive()) {
        ctx.fittingStage.zoom(delta)
        return
      }
      if (!ctx.shopCam) return
      benchFx(ctx)?.release()
      ctx.shopCam.orbitRadius = THREE.MathUtils.clamp(
        ctx.shopCam.orbitRadius + delta * 0.003,
        ctx.shopCam.minRadius,
        ctx.shopCam.maxRadius,
      )
      ctx.updateShopShowcaseCamera()
    },
    onPreviewOutfit(equipped) {
      ctx.outfitController.setPreview(equipped)
      if (ctx.fittingStage?.isActive()) ctx.fittingStage.pulseSwap()
    },
    onWarmOutfit(equipped) {
      const stage = ctx.fittingStage
      return stage?.isActive() ? warmOutfit(ctx.figure, stage, equipped) : Promise.resolve()
    },
    onStageMood(mood) {
      ctx.fittingStage?.setMood(mood)
    },
    onStageKick(strength) {
      ctx.fittingStage?.kick(strength)
    },
    onStageCapture(cb) {
      const stage = ctx.fittingStage
      if (!stage?.isActive()) return false
      stage.captureNext(cb)
      return true
    },
    onPreviewRollback(equipped) {
      ctx.outfitController.clearPreview()
      ctx.outfitController.applyEquipped(equipped, {
        ridingEbike: !ctx.fittingStage?.isActive() && Boolean(ctx.rides?.bike && ctx.rides.rideKind !== 'bicycle'),
        autoHelmetOnRide: getGameState().wardrobe.autoHelmetOnRide,
      })
    },
    onStartTestRide(shopId, modelId) {
      if (!ctx.rides) return
      const res = ctx.rides.startTestRide(shopId, modelId)
      if (res.ok) {
        ctx.testRideBrakeTimer = 0
        ctx.testRideOobSince = 0
        if (!ctx.verify || ctx.stuntMode) {
          window.dispatchEvent(
            new CustomEvent('walk:toast', {
              detail: {
                text: `免费试驾「${PERSONAL_EBIKE_MODELS[modelId].name}」已发车（限时 90 秒 / 350 米范围）`,
                ms: 2800,
              },
            }),
          )
        }
      } else if (!ctx.verify || ctx.stuntMode) {
        window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: '当前无法开启试驾，请稍后重试', ms: 2200}}))
      }
    },
    onSummonVehicle(vehicleId) {
      ctx.summonPersonalWithToast(vehicleId)
    },
    onBenchFocus(focus) {
      benchFx(ctx)?.focus(focus)
    },
    onBenchDemo(slot, visual) {
      const fx = benchFx(ctx)
      fx?.demo(slot === 'smoke' ? 'burnout' : null)
      if (slot !== 'horn') return
      const tone = visual?.horn ?? 'stock'
      ctx.ebikeAudio.previewHorn(tone)
      fx?.honk(tone === 'tune' ? [0, 0.12, 0.24] : [0, 0.21])
    },
    onModInstalled({before, after, focus}) {
      const fx = benchFx(ctx)
      const up = flexTier(after).min > flexTier(before).min
      const now = performance.now()
      const combo = benchCombo.get(ctx)
      const step = combo && now - combo.at < 8000 ? combo.step + 1 : 0
      benchCombo.set(ctx, {at: now, step})
      fx?.focus(focus)
      fx?.hit(focus, after - before, up)
      playWrench(step, after < before)
      if (up) playTierUp()
      navigator.vibrate?.(up ? [18, 60, 32] : 12)
    },
    onStartStreetShow() {
      ctx.streetShow?.begin()
    },
    onAfterClose(_shopId, reason: ShopCloseReason) {
      const fx = ctx.modGarageStorefront?.bench()
      if (fx?.active) {
        fx.active = false
        fx.reset()
        ctx.shopEbikeShowcaseRig.clearSmoke()
      }
      const restored = ctx.savedStreetPose
      ctx.savedStreetPose = null
      const wasFitting = Boolean(ctx.fittingStage?.isActive())
      if (wasFitting) {
        ctx.fittingStage?.close(ctx.scene)
        delete document.body.dataset.shopFitting
      }
      ctx.shopCam = null
      ctx.shopEbikeShowcaseRig.root.visible = false
      ctx.firstPersonHidden = false
      ctx.figure.visible = ctx.active
      if (restored) {
        ctx.camera.fov = restored.fov
        ctx.camera.updateProjectionMatrix()
        if (wasFitting) {
          ctx.figure.position.copy(restored.figurePos)
          ctx.figure.rotation.set(0, restored.figureYaw, 0)
        }
        if (reason !== 'fly' && reason !== 'teleport' && reason !== 'testride') {
          ctx.yaw = restored.yaw
          ctx.pitch = restored.pitch
          ctx.arm = restored.arm
          ctx.figure.position.copy(restored.figurePos)
          ctx.figure.rotation.y = restored.figureYaw
          ctx.camera.position.copy(restored.camPos)
          ctx.camera.quaternion.copy(restored.camQuat)
          if (ctx.active) ctx.follow(0, true)
        }
      }
      if (wasFitting) {
        if (ctx.rides?.boat && !ctx.rides?.freeBoat) {
          ctx.sit()
        } else if (ctx.rides?.bike || ctx.rides?.freeBoat) {
          ctx.stopLocomotionActions()
        }
        ctx.syncWalkOutfit()
      }
      ctx.holds.set('shop', false)
      ctx.input.clearTransientInput(true)
      ctx.fishing?.resume()
    },
  })
}

export function syncShopOverlay(ctx: WalkCtx) {
  ctx.shopOverlay?.dispose()
  const services = soloServices()
  const prevListeners = assetsListeners.get(ctx)
  if (prevListeners) {
    window.removeEventListener('game:open-assets', prevListeners.assets)
    window.removeEventListener('game:open-garage', prevListeners.garage)
    window.removeEventListener('game:open-wardrobe', prevListeners.wardrobe)
    assetsListeners.delete(ctx)
  }
  if (!ctx.shopHintGroup.parent) ctx.scene.add(ctx.shopHintGroup)
  if (services) {
    ctx.shopOverlay = ctx.mountOverlay(services.mountShopOverlay)
    ctx.scene.add(ctx.shopEbikeShowcaseRig.root)
    const onOpenAssets: EventListener = event => {
      const detail = (event as CustomEvent<OpenAssetsOptions | null | undefined>).detail
      openAssetsView(ctx, detail ?? undefined)
    }
    const onOpenGarage: EventListener = () => {
      if (ctx.verify) ctx.openGarage()
      else openAssetsView(ctx, {category: 'vehicle'})
    }
    const onOpenWardrobe: EventListener = () => {
      if (ctx.verify) ctx.openSafeWardrobe()
      else openAssetsView(ctx, {category: 'clothing'})
    }
    assetsListeners.set(ctx, {assets: onOpenAssets, garage: onOpenGarage, wardrobe: onOpenWardrobe})
    window.addEventListener('game:open-assets', onOpenAssets)
    window.addEventListener('game:open-garage', onOpenGarage)
    window.addEventListener('game:open-wardrobe', onOpenWardrobe)
    setGarageMenuProvider(garageMenuProvider(ctx))
  } else {
    setGarageMenuProvider(null)
    ctx.shopOverlay = undefined
    assetsViews.get(ctx)?.dispose()
    assetsViews.delete(ctx)
    if (ctx.fittingStage) {
      ctx.fittingStage.close(ctx.scene)
      ctx.fittingStage.dispose()
      ctx.fittingStage = undefined
    }
    delete document.body.dataset.shopFitting
    ctx.scene.remove(ctx.shopEbikeShowcaseRig.root)
  }
}

/** 「L」互动菜单首页的「我的电动车」：列出车库里的车，一键召唤到身边；「打开车库」直达专属 3D 资产展厅车辆页。 */
function garageMenuProvider(ctx: WalkCtx) {
  const garage = () => getGameState().garage
  return {
    vehicles: () =>
      Object.values(garage().vehicles)
        .sort((a, b) => a.purchasedAt - b.purchasedAt)
        .map(v => ({
          id: v.id,
          name: v.nickname?.trim() || PERSONAL_EBIKE_MODELS[v.modelId]?.name || '个人电动车',
          batteryPct: v.batteryPct,
        })),
    defaultId: () => {
      const g = garage()
      return g.activeVehicleId && g.vehicles[g.activeVehicleId]
        ? g.activeVehicleId
        : (Object.keys(g.vehicles)[0] ?? null)
    },
    cooldownMs: () => Math.max(0, garage().summonCooldownUntil - Date.now()),
    summon: (vehicleId?: string) => {
      ctx.summonPersonalWithToast(vehicleId)
    },
    openGarage: () => {
      if (ctx.verify) ctx.openGarage()
      else openAssetsView(ctx, {category: 'vehicle'})
    },
  }
}

export function installPlayModeSwitch(ctx: WalkCtx) {
  onPlayMode(mode => {
    if (mode === 'tour') {
      closeAssetsView(ctx)
      ctx.shopHintGroup.visible = false
      if (getGameState().garage.activeTestRide) ctx.finishActiveTestRide('mode_switch')
    } else if (
      mode === 'solo' &&
      ctx.rides?.bike &&
      ctx.rides.rideKind === 'bike' &&
      ctx.rides.bikeOwnership === 'shared'
    ) {
      // Dismount any unpaid tour-mode roadside e-bike so switching Tour -> Solo cannot bypass ¥2 unlock & 18 km/h cap.
      const pNow = ctx.sim.body.translation()
      ctx.poseInterp.snap(pNow.x, pNow.y, pNow.z, ctx.rides.heading)
      ctx.follow(0, true)
      ctx.rides.interact()
      if (ctx.rides.bike) ctx.rides.dismount()
    }
    ctx.syncShopOverlay()
  })
}

export function updateShopHintRings(ctx: WalkCtx, x: number, z: number, footY: number) {
  let anyShowroomVisible = false
  for (const item of ctx.showroomBikes) {
    const d = Math.hypot(item.stand.pos[0] - x, item.stand.pos[2] - z)
    const show = ctx.active && d < 115
    item.mesh.visible = show
    if (show) {
      anyShowroomVisible = true
      if (!item.snapped) {
        const lmHit = ctx.sim.surface(item.stand.pos[0], item.stand.pos[2], 'landmark', item.stand.pos[1] + 1.2, 2.4)
        if (lmHit) {
          item.mesh.position.y = lmHit.y
          item.snapped = true
        } else {
          const baseY = ctx.supportAt(item.stand.pos[0], item.stand.pos[2], footY)?.y ?? item.stand.pos[1]
          item.mesh.position.y = baseY + item.stand.plinthHeight
        }
      }
    }
  }
  ctx.ebikeShowroomGroup.visible = anyShowroomVisible
  const solo = getPlayMode() === 'solo'
  const onFoot =
    ctx.active &&
    !ctx.rides?.car &&
    !ctx.rides?.bike &&
    !ctx.rides?.boat &&
    !ctx.shopOverlay?.isOpen() &&
    !isAssetsViewOpen(ctx)
  ctx.shopHintGroup.visible = onFoot
  if (!onFoot) return
  const wave = 0.5 + 0.5 * Math.sin(performance.now() * 0.0045)
  for (const item of ctx.shopRings) {
    // 分店落位后会按实测店门改触发点（play/branch-storefronts.ts），每帧读商铺表里的最新一份。
    const shop = getShop(item.shop.shopId) ?? item.shop
    if (!solo && !shopOpensInAnyMode(shop)) {
      item.ring.visible = false
      continue
    }
    const dist = Math.hypot(shop.triggerPos[0] - x, shop.triggerPos[2] - z)
    if (dist > shop.hintRadius) {
      item.ring.visible = false
      continue
    }
    const gy = ctx.supportAt(shop.triggerPos[0], shop.triggerPos[2], footY)?.y ?? shop.triggerPos[1]
    const inReach = dist <= shop.triggerRadius
    item.ring.visible = true
    item.ring.position.set(shop.triggerPos[0], gy + 0.08, shop.triggerPos[2])
    item.ring.scale.setScalar(inReach ? 1 + 0.06 * wave : 1.05 + 0.08 * wave)
    item.mat.opacity = inReach ? 0.72 + 0.18 * wave : 0.28 + 0.15 * wave
  }
}

export function locateParkedBike(ctx: WalkCtx) {
  if (
    !ctx.active ||
    isModalOrOverlayOpen() ||
    ctx.shopOverlay?.isOpen() ||
    isAssetsViewOpen(ctx) ||
    !ctx.rides ||
    ctx.rides.bike ||
    ctx.rides.car ||
    ctx.rides.boat
  )
    return false
  const {x, z} = ctx.sim.body.translation()
  const target = ctx.rides.locateBike(x, z)
  if (target) window.dispatchEvent(new CustomEvent('walk:locate-bike', {detail: target}))
  else window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: '没有可定位的电动车', ms: 2400}}))
  return true
}
