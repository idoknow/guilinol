// biome-ignore-all lint/suspicious/noAssignInExpressions: moved verbatim from walk/index.ts (IDOK-1128)
// Walker: placing the player on walkable ground and entering the city at a spot (moved from walk/index.ts, IDOK-1128).
import {breadcrumb} from '../sentry'
import {walkConfig as cfg} from './config'
import {nearestPlayable} from '../../../lib/play-region'
import * as THREE from 'three'
import {record} from '../telemetry'
import {resolveDutyTeleportDeckY} from '../traffic-duty'
import {avatar} from '../look/avatar'
import {takeCigaretteIntent, smokeEnabled} from '../citizen/use-item'
import type {WalkCtx} from './walker-ctx'
import {checkVehicleCollisionReady} from './collision-ready'

export function place(
  ctx: WalkCtx,
  x: number,
  z: number,
  reason: string,
  override = false,
  prefound?: ReturnType<WalkCtx['sim']['findWalkableSpawn']>,
  reject?: Parameters<WalkCtx['sim']['findWalkableSpawn']>[5],
) {
  let candidateCount = 0
  const normal =
    prefound ??
    ctx.sim.findWalkableSpawn(x, z, override, false, undefined, (...args) => {
      candidateCount++
      reject?.(...args)
    })
  if (!normal && reason.startsWith('solo'))
    breadcrumb('soloSpawnSearchFailed', {x, z, grid: 2, radius: cfg.search, candidateCount, reason})
  const found = normal ?? (reason === 'solo-safe' ? (ctx.sim.findFlatGround(x, z) ?? ctx.sim.fixedSoloLanding()) : null)
  if (ctx.verify)
    ctx.spawns.push({
      reason,
      from: [x, z],
      to: found ? [found.x, found.z] : null,
      distance: found ? Math.hypot(found.x - x, found.z - z) : null,
      rule: found?.rule ?? 'none',
    })
  if (!found) return false
  ctx.swim?.reset()
  ctx.wasDeepSwim = false
  ctx.sim.body.setTranslation(found, true)
  ctx.sim.body.setNextKinematicTranslation(found)
  ctx.sim.safeStep('place')
  ctx.safe.set(found.x, found.y, found.z)
  ctx.resetMotion()
  return true
}

export function vehicleCollisionReady(ctx: WalkCtx, x: number, y: number, z: number) {
  return checkVehicleCollisionReady(ctx, x, y, z)
}

export async function enter(
  ctx: WalkCtx,
  x: number,
  z: number,
  heading: number,
  reason: string,
  override = false,
  signal?: AbortSignal,
  progress?: (fraction: number, detail: string) => void,
  targetY?: number,
) {
  const started = performance.now()
  ctx.lastEnterFailureCause = null
  function fail(cause: string, detail: object = {}) {
    ctx.lastEnterFailureCause = cause
    console.warn(
      'walk:enter-failed',
      JSON.stringify({
        reason,
        x,
        z,
        cause,
        elapsedMs: Math.round(performance.now() - started),
        loaded: ctx.stream.loaded.size,
        queued: ctx.stream.queuedTiles,
        pending: ctx.stream.pending.size,
        ...detail,
      }),
    )
    return false
  }
  if (!ctx.sim.withinBounds(x, z)) {
    if (!ctx.manifest.region) return fail('outside-bounds')
    const point = nearestPlayable(ctx.manifest, x, z)
    x = point.x
    z = point.z
  }
  if (ctx.shopOverlay?.isOpen()) ctx.shopOverlay?.close('teleport')
  const target = new THREE.Vector3(x, 0, z)
  ctx.destination = target
  ctx.stream.prioritize(x, z)
  const needed = ctx.manifest.chunks.filter(
    tile =>
      Math.hypot(Math.max(0, Math.abs(x - tile.x - 128) - 128), Math.max(0, Math.abs(z - tile.z - 128) - 128)) <=
      cfg.search,
  )
  // Register nearby collision surfaces before placing the capsule. The palace
  // forecourt is a 17 cm slab above GL04, and can stream in under a new walker.
  const supports = (ctx.manifest.landmarks ?? []).filter(entry => {
    if (entry.collision === 'none') return false
    const [cx, , cz, r] = entry.sphere,
      a = (entry.rotation * Math.PI) / 180
    const ex = entry.position[0] + cx * Math.cos(a) + cz * Math.sin(a)
    const ez = entry.position[2] - cx * Math.sin(a) + cz * Math.cos(a)
    return Math.hypot(ex - x, ez - z) <= r + cfg.search
  })
  const deadline = performance.now() + (signal ? 60000 : 15000)
  let reported = ''
  const collisionReady = (entry: (typeof supports)[number]) => ctx.stream.collisionLandmarks.has(entry)
  while (
    (needed.some(tile => !ctx.stream.loaded.has(tile)) || !supports.every(collisionReady)) &&
    performance.now() < deadline
  ) {
    if (signal?.aborted) {
      if (ctx.destination === target) ctx.destination = null
      return fail('aborted')
    }
    if (ctx.destination !== target) return fail('superseded')
    if (progress) {
      const tiles = needed.filter(tile => ctx.stream.loaded.has(tile)).length,
        landmarks = supports.filter(collisionReady).length
      const key = `${tiles}:${landmarks}`
      if (key !== reported) {
        reported = key
        progress(
          0.3 + (0.6 * tiles) / Math.max(1, needed.length) + (0.1 * landmarks) / Math.max(1, supports.length),
          `街区 ${tiles} / ${needed.length}`,
        )
      }
    }
    target.y = 0
    ctx.stream.tick(target)
    for (const entry of supports)
      if (!collisionReady(entry)) {
        target.y = entry.position[1]
        ctx.stream.updateLandmarks?.(target, entry)
      }
    await new Promise(resolve => setTimeout(resolve, 12))
  }
  if (ctx.destination !== target) return fail('superseded')
  ctx.destination = null
  if (signal?.aborted) return fail('aborted')
  const missingTiles = needed.filter(tile => !ctx.stream.loaded.has(tile)).map(tile => tile.file),
    missingLandmarks = supports.filter(entry => !collisionReady(entry)).map(entry => entry.id)
  if (missingTiles.length || missingLandmarks.length) {
    record('collisionTimeout', {
      ms: Math.round(performance.now() - started),
      missingLandmarks: missingLandmarks
        .filter(id => /^[a-zA-Z0-9_-]{1,64}$/.test(id))
        .slice(0, 12)
        .join(','),
    })
    if (reason === 'flight')
      window.dispatchEvent(
        new CustomEvent('walk:toast', {detail: {text: '附近街区和建筑还在加载，请稍后再点「落地步行」', ms: 5000}}),
      )
    return fail('collision-load-timeout', {missingTiles, missingLandmarks})
  }
  let gpsSpot: ReturnType<WalkCtx['sim']['findWalkableSpawn']> | undefined
  if (reason === 'geolocation') {
    ctx.syncSceneObstacleVolumes()
    ctx.sim.sync(x, z)
    gpsSpot = ctx.sim.findWalkableSpawn(x, z, false, true)
    if (!gpsSpot) {
      const current = ctx.sim.body.translation()
      ctx.sim.sync(current.x, current.z)
      return false
    }
  }
  // IDOK-593: 复位只是把人挪到平地，试驾车和其他载具一样留在原地，不能当成切换模式收走。
  const keepTestRide = reason === 'unstuck'
  const wasActive = ctx.active
  if (ctx.active) ctx.resetWalk(keepTestRide)
  ctx.syncSceneObstacleVolumes()
  const rejected: Record<string, {count: number; x: number; z: number; hitY: number | null; slope?: number}> = {}
  ctx.sim.sync(x, z)
  if (
    !ctx.place(x, z, reason, override, gpsSpot, (why, cx, cz, hitY, slope) => {
      const sample = (rejected[why] ??= {count: 0, x: cx, z: cz, hitY: hitY ?? null, slope})
      sample.count++
    })
  ) {
    // IDOK-1119: 复位落点没找到时，resetWalk 已经把步行态和方向键收掉；原地恢复，别让人僵在原处。
    if (wasActive) {
      ctx.active = true
      ctx.rides?.show(true)
      ctx.figure.visible = true
      ctx.firstPersonHidden = false
      ctx.input.show(true)
      ctx.resetWalkClock()
      ctx.rig.reset(ctx.arm)
      ctx.restoreFootLocomotion(avatar.clips.idle)
      ctx.emitStamina(ctx.stamina.reset(), true)
      ctx.syncGameTravelState()
      ctx.camera.near = 0.08
      ctx.camera.updateProjectionMatrix()
      ctx.follow(0, true)
      ctx.resetPoseSpeed()
      return fail('no-walkable-support', {rejected, restored: true})
    }
    if (keepTestRide) ctx.finishActiveTestRide('mode_switch')
    ctx.disconnect()
    window.dispatchEvent(new CustomEvent('walk:spawn-failed', {detail: {x, z, reason: 'no-walkable-support'}}))
    return fail('no-walkable-support', {rejected})
  }
  if (targetY !== undefined && Number.isFinite(targetY)) {
    const cur = ctx.sim.body.translation(),
      curFootY = cur.y - cfg.height / 2
    if (Math.abs(curFootY - targetY) > 0.5 || Math.hypot(cur.x - x, cur.z - z) > 0.8) {
      const sampledY = ctx.carSupportAt(x, z, targetY)?.y
      const deckY = resolveDutyTeleportDeckY(sampledY, targetY)
      const clampedTarget = {x, y: deckY + 0.055 + cfg.height / 2, z}
      ctx.sim.body.setTranslation(clampedTarget, true)
      ctx.sim.body.setNextKinematicTranslation(clampedTarget)
      ctx.sim.safeStep('enter:clamp')
      ctx.safe.set(clampedTarget.x, clampedTarget.y, clampedTarget.z)
    }
  }
  ctx.active = true
  ctx.rides?.show(true)
  requestAnimationFrame(() => requestAnimationFrame(ctx.loadRides))
  ctx.figure.visible = true
  ctx.firstPersonHidden = false
  ctx.yaw = heading
  ctx.facing = ctx.yaw + avatar.yaw
  ctx.figure.rotation.y = ctx.facing
  ctx.input.show(true)
  ctx.resetWalkClock()
  ctx.rig.reset(ctx.arm)
  ctx.restoreFootLocomotion(avatar.clips.idle)
  ctx.emitStamina(ctx.stamina.reset(), true)
  ctx.syncGameTravelState()
  ctx.camera.near = 0.08
  ctx.camera.updateProjectionMatrix()
  ctx.follow(0, true)
  ctx.resetPoseSpeed()
  if (takeCigaretteIntent(sessionStorage) && smokeEnabled()) {
    ctx.chooseSmoke()
  }
  ctx.attachMp()
  return true
}
