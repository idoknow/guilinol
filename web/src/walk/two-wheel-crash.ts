// Walker: two-wheeler crashes, standing up afterwards and the bike-slip knockdown (moved from walk/index.ts, IDOK-1128).
import {walkConfig as cfg} from './config'
import type {EbikeCrashReason, EbikeVehicleType} from './ebike-fx'
import {
  type KnockdownKind,
  knockdown,
  type BikeSlipKnockdownOptions,
  getUpAction,
  triggerBikeSlipKnockdown,
} from './knockdown'
import {type TwoWheelCrashCause, notifyDismountBlocked} from './ride'
import * as THREE from 'three'
import {soloServices} from '../game/play-mode'
import {SHARED_EBIKE_COMPENSATION_YUAN} from './shared-ebike-logic'
import {showCompensationBanner, createDamagedBikeSignSprite} from '../ui/compensation-banner'
import {emit as emitGameEvent} from '../game/state'
import {resolveTwoWheelTransition} from './ebike-state-coupling'
import {avatar} from '../look/avatar'
import type {DownedBikeEntry} from './walker-types'
import {clearAvatarPose} from './avatar-rig'
import type {WalkCtx} from './walker-ctx'

export function canPlaceCrashOffset(ctx: WalkCtx, x: number, z: number, refY: number, fromX?: number, fromZ?: number) {
  if (!ctx.sim.withinBounds(x, z)) return false
  if (ctx.sim.insideHouse(x, z, refY + 0.4)) return false
  const sup = ctx.supportAt(x, z, refY)
  if (!sup || Math.abs(sup.y - refY) > 1.25) return false
  const dryBridge =
    !!ctx.sim.surface(x, z, 'deck', refY + 0.4, 1.5) || !!ctx.sim.surface(x, z, 'landmark', refY + 0.4, 1.5)
  if (ctx.sim.wet(x, z) && !dryBridge) return false
  const cy = sup.y + cfg.height / 2 + 0.055
  if (ctx.sim.isBlockedAt(x, cy, z)) return false
  if (fromX !== undefined && fromZ !== undefined && ctx.sim.pathBlocked(fromX, fromZ, x, z, sup.y + 0.45)) return false
  return true
}

export function triggerTwoWheelCrash(
  ctx: WalkCtx,
  reason: Exclude<EbikeCrashReason, ''>,
  side: -1 | 1,
  kdOpts?: {
    kind?: KnockdownKind
    reason?: string
    severity?: number
    dir?: {x: number; z: number}
    speedMs?: number
    suppressToast?: boolean
    crashCause?: TwoWheelCrashCause
    bypassCompGate?: boolean
  },
) {
  // The tick that seats the rider clears crashSession, so a crash before it would be half applied (IDOK-449).
  if (ctx.crashSession || !ctx.rides?.bike || !ctx.wasBike) return
  const kind = ctx.rides.rideKind === 'bicycle' ? 'bicycle' : 'bike'
  const p = ctx.sim.body.translation(),
    refY = p.y - cfg.height / 2
  const sideX = Math.cos(ctx.rides.heading) * side,
    sideZ = -Math.sin(ctx.rides.heading) * side
  const paint = (ctx.rides.bike.userData.paint as number | undefined) ?? 0
  const vehicleType: EbikeVehicleType =
    kind === 'bike'
      ? (ctx.rides.vehicleType ?? (ctx.rides.isShared || ctx.rides.bike.userData.shared ? 'shared' : 'normal'))
      : 'normal'
  const isSharedTurnSlip = kind === 'bike' && vehicleType === 'shared' && kdOpts?.crashCause === 'shared_turn_slip'
  const spawnKey = isSharedTurnSlip ? (ctx.rides.bikeSpawnKey ?? undefined) : undefined
  const battery = kind === 'bike' ? (ctx.rides.ebikeBattery ?? ctx.ebikeFx.battery) : 100
  const modPreset = kind === 'bike' ? ctx.ebikeFx.modPreset : 'stock'
  const fx = -Math.sin(ctx.rides.heading),
    fz = -Math.cos(ctx.rides.heading)
  const candidates: [number, number][] =
    reason === 'loopout'
      ? [
          [-fx * 0.95 - sideX * 0.45, -fz * 0.95 - sideZ * 0.45],
          [-sideX * 0.85, -sideZ * 0.85],
          [sideX * 0.85, sideZ * 0.85],
          [-fx * 0.95, -fz * 0.95],
          [-fx * 1.2 - sideX * 0.6, -fz * 1.2 - sideZ * 0.6],
          [fx * 0.95, fz * 0.95],
        ]
      : [
          [-sideX * 0.85 + fx * 0.18, -sideZ * 0.85 + fz * 0.18],
          [-sideX * 0.65, -sideZ * 0.65],
          [-sideX * 1.15, -sideZ * 1.15],
          [sideX * 0.85, sideZ * 0.85],
          [-fx * 0.95 - sideX * 0.45, -fz * 0.95 - sideZ * 0.45],
          [-fx * 0.95, -fz * 0.95],
          [fx * 0.95, fz * 0.95],
        ]
  for (const rad of [0.9, 1.3]) {
    for (let a = 0; a < 8; a++) {
      const ang = (a * Math.PI) / 4
      candidates.push([Math.cos(ang) * rad, Math.sin(ang) * rad])
    }
  }
  let rx = 0,
    rz = 0
  for (const [cx, cz] of candidates) {
    if (ctx.canPlaceCrashOffset(p.x + cx, p.z + cz, refY, p.x, p.z)) {
      rx = cx
      rz = cz
      break
    }
  }
  ctx.crashSession = {
    mesh: ctx.rides.bike as THREE.Mesh,
    kind,
    vehicleType,
    paint,
    modPreset,
    battery,
    side,
    heading: ctx.rides.heading,
    bikeOriginX: p.x,
    bikeOriginZ: p.z,
    bikeSlideX: 0,
    bikeSlideZ: 0,
    riderOffsetX: rx,
    riderOffsetZ: rz,
    slideSpeed: THREE.MathUtils.clamp(
      Math.max(isSharedTurnSlip ? 3.6 : 4.0, Math.abs(kdOpts?.speedMs ?? (ctx.prevTwoWheelSpeed || ctx.rides.speed))),
      isSharedTurnSlip ? 3.6 : 4.0,
      12.5,
    ),
    elapsed: 0,
    reason,
    damaged: isSharedTurnSlip,
    spawnKey,
  }
  ctx.rides.stop()
  const crashSeverity = THREE.MathUtils.clamp((ctx.crashSession.slideSpeed - 3.5) / 9, 0.1, 1)
  if (kind === 'bike') {
    if (isSharedTurnSlip) {
      ctx.rides.markCurrentBikeDamaged()
      const solo = soloServices()
      if (solo && spawnKey) {
        const compRes = solo.commerce.creditSharedEbikeCompensation({
          bikeKey: spawnKey,
          amount: SHARED_EBIKE_COMPENSATION_YUAN,
          bypassGate: Boolean(kdOpts?.bypassCompGate),
        })
        if (compRes.ok && compRes.credited > 0) {
          showCompensationBanner({
            amount: compRes.credited,
            balanceAfter: compRes.balanceAfter,
          })
        } else if (!ctx.verify || ctx.stuntMode) {
          window.dispatchEvent(
            new CustomEvent('walk:toast', {
              detail: {text: '共享电动车打滑摔坏无法继续骑行，本次暂未发放理赔', ms: 2600},
            }),
          )
        }
      }
    }
    ctx.rides.applyPersonalCrashDamage(crashSeverity)
    emitGameEvent({type: 'crash', severity: crashSeverity, vehicleId: ctx.rides.bikeInstanceId ?? undefined})
    ctx.rides.setEbikePark(false, true)
    ctx.rides.setEbikeHazard(true)
  } else {
    ctx.rides.setEbikeKickstand(false, true)
  }
  ctx.twoWheelOp = resolveTwoWheelTransition(ctx.twoWheelOp, {type: 'crash', kind}).state
  ctx.ebikeAudio.stopContinuous()
  ctx.ebikeAudio.playCrashImpact(ctx.crashSession.slideSpeed)
  ctx.emote.stop()
  ctx.cancelSmoke()
  ctx.jumpTimer = 0
  ctx.resetAirTracker(refY)
  ctx.figure.rotation.set(0, ctx.rides.heading, 0, 'YXZ')
  const kdKind: KnockdownKind = kdOpts?.kind ?? (reason === 'slip' ? 'ebike_slip' : 'bike_crash')
  const kdDir =
    kdOpts?.dir ??
    (reason === 'loopout'
      ? {x: Math.sin(ctx.rides.heading), z: Math.cos(ctx.rides.heading)}
      : reason === 'lowside' || reason === 'slip'
        ? {x: Math.cos(ctx.rides.heading) * side, z: -Math.sin(ctx.rides.heading) * side}
        : {x: Math.sin(ctx.rides.heading), z: Math.cos(ctx.rides.heading)})
  const kdSeverity = kdOpts?.severity ?? THREE.MathUtils.clamp((ctx.crashSession.slideSpeed - 2.4) / 8.5, 0.35, 1.0)
  knockdown.triggerKnockdown(kdKind, kdDir, kdSeverity, {
    yaw: ctx.rides.heading,
    side,
    reason: kdOpts?.reason ?? reason,
    impactSpeed: ctx.crashSession.slideSpeed,
    fromRide: true,
  })
  ctx.syncKnockdownDomState(true)
  if (kind === 'bike' && ctx.ebikeFx.crashPhase === 'none') {
    ctx.ebikeFx.triggerCrash(
      reason,
      side,
      ctx.rides.heading,
      ctx.crashSession.slideSpeed,
      Boolean(kdOpts?.suppressToast || isSharedTurnSlip),
    )
  } else if (!kdOpts?.suppressToast && !isSharedTurnSlip && (!ctx.verify || ctx.stuntMode)) {
    window.dispatchEvent(
      new CustomEvent('walk:toast', {
        detail: {
          text:
            reason === 'lowside'
              ? `压弯过低打滑摔车！${getUpAction()}站起来，再去扶车`
              : reason === 'slip'
                ? `急刹侧滑摔车！${getUpAction()}站起来，再去扶车`
                : reason === 'loopout'
                  ? `翘头过猛翻车！${getUpAction()}站起来，再去扶车`
                  : `撞击摔车倒地！${getUpAction()}站起来，再去扶车`,
          ms: 2600,
        },
      }),
    )
  }
}

export function resolveSafeRiderSpot(
  ctx: WalkCtx,
  rx: number,
  rz: number,
  bx: number,
  bz: number,
  refY: number,
  yawTarget: number,
) {
  const trySpot = (tx: number, tz: number) => {
    const sup = ctx.supportAt(tx, tz, refY)
    if (!sup || Math.abs(sup.y - refY) > 1.2 || ctx.sim.pathBlocked(rx, rz, tx, tz, refY + 0.5)) return null
    const cy = sup.y + cfg.height / 2 + 0.055
    if (ctx.sim.insideHouse(tx, tz)) return null
    if (
      ctx.sim.wet(tx, tz) &&
      !ctx.sim.surface(tx, tz, 'deck', refY + 0.6, 1.8) &&
      !ctx.sim.surface(tx, tz, 'landmark', refY + 0.6, 1.8)
    )
      return null
    if (!ctx.sim.freeCapsule(tx, cy, tz)) return null
    return {x: tx, y: cy, z: tz, heading: yawTarget, rule: 'crash-rider'}
  }
  const direct = trySpot(rx, rz)
  if (direct) return direct
  for (const rad of [0.45, 0.9, 1.35]) {
    for (let a = 0; a < 8; a++) {
      const ang = (a * Math.PI) / 4
      const alt = trySpot(rx + Math.cos(ang) * rad, rz + Math.sin(ang) * rad)
      if (alt) return alt
    }
  }
  const local = ctx.sim.findLocalDismount(bx, bz, ctx.crashSession?.heading ?? 0, refY)
  if (local && !ctx.sim.pathBlocked(rx, rz, local.x, local.z, refY + 0.5)) return {...local, heading: yawTarget}
  return trySpot(ctx.safe.x, ctx.safe.z)
}

export function beginStandUpFromCrash(ctx: WalkCtx, withStandUpAnim = true) {
  if (!ctx.crashSession || !ctx.rides?.bike) return false
  const c = ctx.crashSession
  const p = ctx.sim.body.translation(),
    refY = p.y - cfg.height / 2
  let bx = c.bikeOriginX + c.bikeSlideX,
    bz = c.bikeOriginZ + c.bikeSlideZ
  const rawBy = ctx.supportAt(bx, bz, refY)?.y ?? refY
  let by = Math.abs(rawBy - refY) <= 1.2 ? rawBy : refY
  const rx = c.bikeOriginX + c.riderOffsetX,
    rz = c.bikeOriginZ + c.riderOffsetZ
  const riderYaw = c.heading + c.side * 0.45
  const lookToBikeYaw = Math.atan2(rx - bx, rz - bz) + avatar.yaw
  const resolvedSpot = ctx.resolveSafeRiderSpot(rx, rz, bx, bz, by, lookToBikeYaw)
  if (!resolvedSpot && withStandUpAnim) {
    notifyDismountBlocked('这里太窄了，暂时无法起身')
    return false
  }
  const fallbackFootY = ctx.supportAt(rx, rz, by)?.y ?? by
  const spot = resolvedSpot ?? {
    x: rx,
    y: fallbackFootY + cfg.height / 2 + 0.055,
    z: rz,
    heading: lookToBikeYaw,
    rule: 'crash-rider-fallback',
  }
  if (!ctx.canPlaceCrashOffset(bx, bz, by)) {
    if (ctx.canPlaceCrashOffset(c.bikeOriginX, c.bikeOriginZ, refY)) {
      bx = c.bikeOriginX
      bz = c.bikeOriginZ
      by = ctx.supportAt(bx, bz, refY)?.y ?? refY
    } else {
      bx = spot.x
      bz = spot.z
      by = spot.y - cfg.height / 2
    }
  }
  if (!ctx.place(spot.x, spot.z, 'crash-standup', true, spot)) {
    if (withStandUpAnim) return false
    const bodyDest = {x: spot.x, y: spot.y, z: spot.z}
    ctx.sim.body.setTranslation(bodyDest, true)
    ctx.sim.body.setNextKinematicTranslation(bodyDest)
    ctx.sim.safeStep('dismount')
    ctx.safe.set(bodyDest.x, bodyDest.y, bodyDest.z)
    ctx.resetMotion()
  }
  ctx.grounded = true
  if (withStandUpAnim) {
    knockdown.forceRise(true)
    ctx.syncKnockdownDomState(false)
  }
  const isDamaged = Boolean(c.damaged || c.mesh.userData.damaged)
  const damagedSign = isDamaged ? createDamagedBikeSignSprite() : undefined
  if (damagedSign) {
    damagedSign.position.set(bx, by + 1.1, bz)
    ctx.scene.add(damagedSign)
  }
  const entry: DownedBikeEntry = {
    mesh: c.mesh,
    kind: c.kind,
    x: bx,
    y: by,
    z: bz,
    yaw: c.heading + c.side * 0.18,
    side: c.side,
    roll: -c.side * 1.43,
    lift: 0.19,
    vehicleType: c.vehicleType,
    battery: c.battery,
    modPreset: c.modPreset,
    paint: c.paint,
    hazardOverlay:
      c.kind === 'bike' && (isDamaged || c.battery > 0) ? ctx.attachDownedHazard(c.mesh, isDamaged) : undefined,
    damaged: isDamaged,
    damagedSign,
    spawnKey: c.spawnKey,
  }
  if (c.kind === 'bike') ctx.rides.resetEbikeGearOnRecover()
  ctx.rides.dismountDownedBike(bx, by, bz, entry.yaw, entry.roll, entry.lift, isDamaged)
  entry.mesh.userData.downedSide = c.side
  ctx.downedBikes.add(entry)
  if (isDamaged) {
    const damagedList = [...ctx.downedBikes].filter(item => item.damaged)
    while (damagedList.length > ctx.MAX_WORLD_DAMAGED_BIKES) {
      const oldest = damagedList.shift()
      if (oldest && oldest !== entry) ctx.recycleDownedDamagedEntry(oldest)
    }
  }
  ctx.twoWheelOp = resolveTwoWheelTransition(ctx.twoWheelOp, {type: 'standup', kind: c.kind}).state
  ctx.releaseDynamicBike()
  ctx.input.syncRideHud(null, null)
  ctx.facing = spot.heading
  ctx.figure.rotation.set(0, ctx.facing, 0, 'YXZ')
  ctx.input.clearRun()
  ctx.crashSession = null
  if (withStandUpAnim) {
    ctx.standUpSession = {
      elapsed: 0,
      duration: 0.68,
      side: c.side,
      x: spot.x,
      y: spot.y - cfg.height / 2,
      z: spot.z,
      startYaw: riderYaw,
      targetYaw: lookToBikeYaw,
    }
    ctx.stopLocomotionActions()
  } else {
    ctx.standUpSession = null
    clearAvatarPose(ctx.figure)
    ctx.restoreFootLocomotion(avatar.clips.idle)
  }
  if (ctx.traveller) ctx.traveller.rotation.set(0, 0, 0)
  if (!ctx.verify || ctx.stuntMode) {
    window.dispatchEvent(
      new CustomEvent('walk:toast', {
        detail: {
          text: isDamaged
            ? '已起身站稳，该共享电动车已摔坏报废，无法再次骑行'
            : `已起身站稳，走近按 F 扶起${c.kind === 'bicycle' ? '单车' : '电动车'}`,
          ms: 2200,
        },
      }),
    )
  }
  return true
}

export function triggerBikeSlipKnockdownAction(ctx: WalkCtx, opts?: BikeSlipKnockdownOptions) {
  if (ctx.trafficDutyRef && !ctx.trafficDutyRef.canStartKnockdown()) return knockdown.getSnapshot()
  if (ctx.crashSession || knockdown.isDown) return knockdown.getSnapshot()
  if (ctx.rides?.bike) {
    const side: -1 | 1 = opts?.side ?? (ctx.rides.lean >= 0 ? 1 : -1)
    if (opts?.yaw !== undefined) ctx.figure.rotation.set(0, opts.yaw, 0, 'YXZ')
    ctx.triggerTwoWheelCrash('slip', side, {
      kind: 'ebike_slip',
      reason: opts?.reason ?? 'slip',
      severity: opts?.severity,
      dir: typeof opts?.dir === 'object' ? opts.dir : undefined,
      speedMs: opts?.speedMs,
    })
    return knockdown.getSnapshot()
  }
  const refYaw = opts?.yaw ?? ctx.figure.rotation.y
  const snap = triggerBikeSlipKnockdown({
    side: 1,
    ...opts,
    yaw: refYaw,
    fromRide: opts?.fromRide ?? false,
    controller: knockdown,
  })
  ctx.emote.stop()
  ctx.cancelSmoke()
  ctx.jumpTimer = 0
  ctx.crouching = false
  ctx.resetAirTracker()
  ctx.syncKnockdownDomState(knockdown.isDown)
  return snap
}
