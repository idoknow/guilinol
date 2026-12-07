// Walker: samples street-traffic instances into moving boxes so a passing car can knock the player down (moved from walk/index.ts, IDOK-1128).
import type * as THREE from 'three'
import {walkConfig as cfg} from './config'
import type {WalkCtx} from './walker-ctx'

export function readTrafficGeomBounds(ctx: WalkCtx, visuals: THREE.BatchedMesh, slot: number) {
  const geomId = (visuals as unknown as {getGeometryIdAt?: (idx: number) => number}).getGeometryIdAt?.(slot)
  if (typeof geomId === 'number' && geomId >= 0) {
    const cached = ctx.trafficGeomCache.get(geomId)
    if (cached) return cached
    const b = (
      visuals as unknown as {getBoundingBoxAt?: (id: number, target: THREE.Box3) => THREE.Box3 | null}
    ).getBoundingBoxAt?.(geomId, ctx.trafficGeomBoxTmp)
    if (b && !b.isEmpty()) {
      const dim = {
        hw: Math.max(0.28, Math.max(-b.min.x, b.max.x)),
        hl: Math.max(0.45, Math.max(-b.min.z, b.max.z)),
        h: Math.max(0.8, b.max.y),
      }
      ctx.trafficGeomCache.set(geomId, dim)
      return dim
    }
  }
  return null
}

export function updateTrafficActorVelocities(ctx: WalkCtx) {
  ctx.trafficCountMesh ??= ctx.scene.getObjectByName('G2 traffic') as THREE.InstancedMesh | undefined
  ctx.trafficVisualsMesh ??= ctx.scene.getObjectByName('G2 traffic visuals') as THREE.BatchedMesh | undefined
  const visuals = ctx.trafficVisualsMesh
  const count = Math.min(320, ctx.trafficCountMesh?.count ?? 0)
  const nowSec = performance.now() * 0.001
  if (!visuals || count <= 0) {
    ctx.trafficTracker.step(ctx.trafficSamples, 0, nowSec)
    return
  }
  let outCount = 0
  const visibleFn: ((idx: number) => boolean) | undefined = (
    visuals as unknown as {getVisibleAt?: (idx: number) => boolean}
  ).getVisibleAt
  for (let i = 0; i < count; i++) {
    if (visibleFn && !visibleFn.call(visuals, i)) continue
    visuals.getMatrixAt(i, ctx.trafficMatTmp)
    const e = ctx.trafficMatTmp.elements
    const sx = Math.hypot(e[0], e[1], e[2]),
      sz = Math.hypot(e[8], e[9], e[10])
    if (sx < 0.25 || sz < 0.25) continue
    const rLen = Math.hypot(e[0], e[2]),
      aLen = Math.hypot(e[8], e[10])
    if (rLen < 0.25 || aLen < 0.25) continue
    const dim = ctx.readTrafficGeomBounds(visuals, i)
    const avgScale = (sx + sz) * 0.5
    if (dim && dim.hw * sx < 0.26 && dim.hl * sz < 0.4) continue
    let dst = ctx.trafficSamples[outCount]
    if (!dst) {
      dst = {x: 0, y: 0, z: 0, rx: 1, rz: 0, ax: 0, az: 1, hw: 0.92, hl: 2.1, h: 1.6}
      ctx.trafficSamples.push(dst)
    }
    dst.x = e[12]
    dst.y = e[13]
    dst.z = e[14]
    dst.rx = e[0] / rLen
    dst.rz = e[2] / rLen
    dst.ax = e[8] / aLen
    dst.az = e[10] / aLen
    dst.hw = (dim?.hw ?? 0.92) * sx
    dst.hl = (dim?.hl ?? 2.1) * sz
    dst.h = (dim?.h ?? 1.6) * avgScale
    outCount++
  }
  ctx.trafficTracker.step(ctx.trafficSamples, outCount, nowSec)
}

export function findMovingTrafficHitAt(
  ctx: WalkCtx,
  preX: number,
  preZ: number,
  nextX: number,
  footY: number,
  nextZ: number,
  pushX: number,
  pushZ: number,
) {
  return ctx.trafficTracker.findHit(
    preX,
    preZ,
    nextX,
    footY,
    nextZ,
    pushX,
    pushZ,
    cfg.radius,
    performance.now() * 0.001,
  )
}
