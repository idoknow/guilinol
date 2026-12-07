// Walker: e-bikes and bicycles lying on the road after a crash or tip-over, with their hazard flashers (moved from walk/index.ts, IDOK-1128).
import {buildLampClusterGeometry, LIGHT_PALETTE} from './vehicle-lights'
import * as THREE from 'three'
import type {DownedBikeEntry} from './walker-types'
import {stepTipOver, tipLift} from './kickstand'
import type {WalkCtx} from './walker-ctx'

export function makeDownedHazardGeo(_ctx: WalkCtx) {
  return buildLampClusterGeometry([
    ...([-1, 1] as const).map(side => ({
      channel: 0 as const,
      pos: [side * 0.17, 0.72, -0.54] as const,
      size: [0.075, 0.05, 0.06] as const,
      dir: [side * 0.35, 0.25, -0.9] as const,
      color: LIGHT_PALETTE.amberTurn,
      offColor: 0x4e3c1b,
      haloSize: 0.46,
    })),
    ...([-1, 1] as const).map(side => ({
      channel: 0 as const,
      pos: [side * 0.17, 0.64, 0.52] as const,
      size: [0.075, 0.05, 0.06] as const,
      dir: [side * 0.35, 0.25, 0.9] as const,
      color: LIGHT_PALETTE.amberTurn,
      offColor: 0x4e3c1b,
      haloSize: 0.48,
    })),
  ])
}

export function makeDownedDamagedHazardGeo(_ctx: WalkCtx) {
  return buildLampClusterGeometry([
    ...([-1, 1] as const).map(side => ({
      channel: 0 as const,
      pos: [side * 0.17, 0.72, -0.54] as const,
      size: [0.08, 0.055, 0.065] as const,
      dir: [side * 0.35, 0.25, -0.9] as const,
      color: 0xe64b32,
      offColor: 0x521d16,
      haloSize: 0.52,
    })),
    ...([-1, 1] as const).map(side => ({
      channel: 0 as const,
      pos: [side * 0.17, 0.64, 0.52] as const,
      size: [0.08, 0.055, 0.065] as const,
      dir: [side * 0.35, 0.25, 0.9] as const,
      color: 0xe64b32,
      offColor: 0x521d16,
      haloSize: 0.54,
    })),
  ])
}

export function attachDownedHazard(ctx: WalkCtx, mesh: THREE.Mesh, damaged = false) {
  const g = new THREE.Group()
  g.name = 'downed-hazard-flashers'
  const lamps = new THREE.Mesh(
    damaged ? ctx.downedDamagedHazardGeo : ctx.downedHazardGeo,
    ctx.downedHazardCluster.materials,
  )
  lamps.renderOrder = 3
  g.add(lamps)
  mesh.add(g)
  return g
}

export function removeDownedHazard(_ctx: WalkCtx, rec: DownedBikeEntry) {
  if (rec.hazardOverlay) {
    rec.hazardOverlay.removeFromParent()
    rec.hazardOverlay = undefined
  }
  if (rec.damagedSign) {
    rec.damagedSign.removeFromParent()
    rec.damagedSign = undefined
  }
}

export function recycleDownedDamagedEntry(ctx: WalkCtx, rec: DownedBikeEntry) {
  ctx.removeDownedHazard(rec)
  ctx.rides?.recycleDamagedBike(rec.mesh)
  ctx.downedBikes.delete(rec)
}

export function findDownedNear(ctx: WalkCtx, x: number, z: number, radius = 0.95): DownedBikeEntry | null {
  let best: DownedBikeEntry | null = null,
    bestD = radius
  for (const rec of ctx.downedBikes) {
    if (rec.tip || rec.damaged) continue
    const d = Math.hypot(rec.x - x, rec.z - z)
    if (d < bestD) {
      bestD = d
      best = rec
    }
  }
  return best
}

export function syncAllDownedPoses(ctx: WalkCtx, dt = 0, playerX?: number, playerZ?: number) {
  const flashOn = (performance.now() * 0.0018) % 1 < 0.5
  const cdt = Math.min(0.12, Math.max(0, dt))
  const pPos = ctx.sim.body.translation()
  for (const rec of ctx.downedBikes) {
    if (rec.damaged && playerX !== undefined && playerZ !== undefined) {
      if (Math.hypot(rec.x - playerX, rec.z - playerZ) > ctx.DAMAGED_BIKE_RECYCLE_DIST_M) {
        ctx.recycleDownedDamagedEntry(rec)
        continue
      }
    }
    if (rec.tip && cdt > 0) {
      const stepRes = stepTipOver(rec.tip, cdt)
      rec.roll = -rec.side * rec.tip.roll
      rec.lift = tipLift(rec.tip.roll, rec.tip.hop)
      if (stepRes && typeof stepRes === 'object') {
        ctx.ebikeAudio.playTipOverImpact(stepRes.impact)
        const dist = Math.hypot(rec.x - pPos.x, rec.z - pPos.z)
        if (dist < 6) ctx.bikeTipShake = Math.max(ctx.bikeTipShake, 0.12 * stepRes.impact)
        if (stepRes.bounce === 1) {
          if (rec.kind === 'bike' && rec.battery > 0 && !rec.hazardOverlay)
            rec.hazardOverlay = ctx.attachDownedHazard(rec.mesh)
          window.dispatchEvent(
            new CustomEvent('walk:ebike-tipover', {
              detail: {
                phase: 'impact',
                impact: stepRes.impact,
                bounce: stepRes.bounce,
                side: rec.side,
                wallLean: !!rec.wallLean,
              },
            }),
          )
          if (!ctx.verify || ctx.kickstandStrict || ctx.stuntMode)
            window.dispatchEvent(
              new CustomEvent('walk:toast', {detail: {text: '电动车倒了 · 靠近按 F 扶起', ms: 2400}}),
            )
        }
      }
      if (stepRes === 'rest' || rec.tip.phase === 'rest') {
        rec.roll = -rec.side * rec.tip.restRoll
        rec.lift = tipLift(rec.tip.restRoll, 0)
        rec.tip = undefined
        rec.mesh.userData.tipping = false
        window.dispatchEvent(
          new CustomEvent('walk:ebike-tipover', {detail: {phase: 'rest', side: rec.side, wallLean: !!rec.wallLean}}),
        )
      }
    }
    if (rec.hazardOverlay) rec.hazardOverlay.visible = true
    if (rec.damagedSign) {
      rec.damagedSign.visible = rec.mesh.visible
      rec.damagedSign.position.set(rec.x, rec.y + 1.1, rec.z)
    }
    if (ctx.pickupSession?.rec === rec) continue
    rec.mesh.visible = true
    rec.mesh.position.set(rec.x, rec.y + rec.lift, rec.z)
    rec.mesh.rotation.set(0, rec.yaw, rec.roll, 'YXZ')
  }
  ctx.downedHazardCluster.setChannel(0, flashOn ? 1.45 : 0)
}

export function clearAllDowned(ctx: WalkCtx) {
  for (const rec of [...ctx.downedBikes]) {
    if (rec.damaged) {
      ctx.recycleDownedDamagedEntry(rec)
      continue
    }
    ctx.removeDownedHazard(rec)
    rec.mesh.userData.downed = false
    rec.mesh.position.set(rec.x, rec.y, rec.z)
    rec.mesh.rotation.set(0, rec.yaw, 0, 'YXZ')
  }
  ctx.downedBikes.clear()
}
