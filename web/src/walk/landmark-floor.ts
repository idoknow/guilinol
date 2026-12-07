// Walker: visual floor under the feet on landmark meshes (time-sliced triangle grid) and live sole height (moved from walk/index.ts, IDOK-1128).
import * as THREE from 'three'
import type {FloorGrid} from './walker-types'
import {openWellAt} from '../tunnels'
import type {WalkCtx} from './walker-ctx'

export function getLandmarkFloorGrid(ctx: WalkCtx, root: THREE.Group): FloorGrid | undefined {
  let entry = ctx.lmFloorCache.get(root)
  if (entry && 'grid' in entry) return entry
  const start = performance.now()
  if (start - ctx.floorSliceAt < ctx.FLOOR_SLICE_MS * 2) return
  if (!entry) {
    entry = ctx.buildLandmarkFloorGrid(root)
    ctx.lmFloorCache.set(root, entry)
  }
  let step = entry.next()
  while (!step.done && performance.now() - start < ctx.FLOOR_SLICE_MS) step = entry.next()
  ctx.floorSliceAt = performance.now()
  if (!step.done) return
  ctx.lmFloorCache.set(root, step.value)
  return step.value
}

export function* buildLandmarkFloorGrid(ctx: WalkCtx, root: THREE.Group): Generator<void, FloorGrid> {
  const grid = new Map<string, number[]>(),
    large: number[] = []
  root.updateMatrixWorld(true)
  const target = root.getObjectByName('lod0') ?? root
  const instance = new THREE.Matrix4()
  const addMeshTris = function* (
    pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
    idx: THREE.TypedArray | undefined,
    mat: THREE.Matrix4,
  ): Generator<void, void> {
    const triCount = idx ? idx.length / 3 : pos.count / 3
    for (let t = 0; t < triCount; t++) {
      if ((t & 255) === 255) yield
      const i0 = idx ? idx[t * 3] : t * 3,
        i1 = idx ? idx[t * 3 + 1] : t * 3 + 1,
        i2 = idx ? idx[t * 3 + 2] : t * 3 + 2
      ctx._va.fromBufferAttribute(pos, i0).applyMatrix4(mat)
      ctx._vb.fromBufferAttribute(pos, i1).applyMatrix4(mat)
      ctx._vc.fromBufferAttribute(pos, i2).applyMatrix4(mat)
      const e1x = ctx._vb.x - ctx._va.x,
        e1y = ctx._vb.y - ctx._va.y,
        e1z = ctx._vb.z - ctx._va.z
      const e2x = ctx._vc.x - ctx._va.x,
        e2y = ctx._vc.y - ctx._va.y,
        e2z = ctx._vc.z - ctx._va.z
      const nx = e1y * e2z - e1z * e2y,
        ny = e1z * e2x - e1x * e2z,
        nz = e1x * e2y - e1y * e2x
      const len = Math.hypot(nx, ny, nz)
      if (len < 1e-6 || Math.abs(ny) / len < 0.7) continue
      const gx0 = Math.floor(Math.min(ctx._va.x, ctx._vb.x, ctx._vc.x) / 4),
        gx1 = Math.floor(Math.max(ctx._va.x, ctx._vb.x, ctx._vc.x) / 4)
      const gz0 = Math.floor(Math.min(ctx._va.z, ctx._vb.z, ctx._vc.z) / 4),
        gz1 = Math.floor(Math.max(ctx._va.z, ctx._vb.z, ctx._vc.z) / 4)
      if ((gx1 - gx0 + 1) * (gz1 - gz0 + 1) > 16) {
        large.push(ctx._va.x, ctx._va.y, ctx._va.z, ctx._vb.x, ctx._vb.y, ctx._vb.z, ctx._vc.x, ctx._vc.y, ctx._vc.z)
        continue
      }
      for (let gx = gx0; gx <= gx1; gx++)
        for (let gz = gz0; gz <= gz1; gz++) {
          const k = `${gx},${gz}`
          let bucket = grid.get(k)
          if (!bucket) {
            bucket = []
            grid.set(k, bucket)
          }
          bucket.push(ctx._va.x, ctx._va.y, ctx._va.z, ctx._vb.x, ctx._vb.y, ctx._vb.z, ctx._vc.x, ctx._vc.y, ctx._vc.z)
        }
    }
  }
  const meshes: THREE.Mesh[] = []
  target.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    let p: THREE.Object3D | null = node
    while (p && p !== root) {
      if (/^collision/i.test(p.name) || p.userData.skipCollision) return
      p = p.parent
    }
    if (/^collision/i.test(node.name) || node.userData.skipCollision) return
    meshes.push(node)
  })
  for (const node of meshes) {
    const pos = node.geometry.getAttribute('position')
    if (!pos) continue
    const idx = (node.geometry.userData.fullIndex as THREE.TypedArray | undefined) ?? node.geometry.index?.array
    if (node instanceof THREE.InstancedMesh) {
      for (let i = 0; i < node.count; i++) {
        node.getMatrixAt(i, ctx._inst)
        instance.multiplyMatrices(node.matrixWorld, ctx._inst)
        yield* addMeshTris(pos, idx, instance)
        yield
      }
    } else yield* addMeshTris(pos, idx, node.matrixWorld)
  }
  return {grid, large}
}

export function sampleFloorTris(_ctx: WalkCtx, tris: number[], x: number, z: number, baseY: number, best: number) {
  for (let i = 0; i < tris.length; i += 9) {
    const ax = tris[i],
      ay = tris[i + 1],
      az = tris[i + 2],
      bx = tris[i + 3],
      by = tris[i + 4],
      bz = tris[i + 5],
      cx2 = tris[i + 6],
      cy = tris[i + 7],
      cz2 = tris[i + 8]
    const det = (bx - ax) * (cz2 - az) - (cx2 - ax) * (bz - az)
    if (Math.abs(det) < 1e-6) continue
    const w1 = ((x - ax) * (cz2 - az) - (cx2 - ax) * (z - az)) / det,
      w2 = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / det
    if (w1 < -1e-3 || w2 < -1e-3 || w1 + w2 > 1 + 1e-3) continue
    const y = ay + w1 * (by - ay) + w2 * (cy - ay)
    if (y > best && y <= baseY + 0.15) best = y
  }
  return best
}

export function visualFloorAt(ctx: WalkCtx, x: number, z: number, baseY: number) {
  // Open-well treads are visual only; snapping onto each tread top bobs the figure and the first-person eye per riser.
  if (openWellAt(x, z, baseY)) return baseY
  let best = baseY
  const cellKey = `${Math.floor(x / 4)},${Math.floor(z / 4)}`
  for (const [entry, root] of ctx.stream.landmarks) {
    if (!root.visible) continue
    const [cx, , cz, r] = entry.sphere,
      a = (entry.rotation * Math.PI) / 180
    const ex = entry.position[0] + cx * Math.cos(a) + cz * Math.sin(a)
    const ez = entry.position[2] - cx * Math.sin(a) + cz * Math.cos(a)
    if (Math.hypot(ex - x, ez - z) > r + 2) continue
    const floor = ctx.getLandmarkFloorGrid(root)
    if (!floor) continue
    const {grid, large} = floor
    const tris = grid.get(cellKey)
    if (tris) best = ctx.sampleFloorTris(tris, x, z, baseY, best)
    if (large.length) best = ctx.sampleFloorTris(large, x, z, baseY, best)
  }
  return best
}

export function liveSoleLocalY(ctx: WalkCtx) {
  if (!ctx.footMetrics.footProbes.length) return -ctx.soleOffset
  let minY = Infinity
  for (const entry of ctx.footMetrics.footProbes) {
    for (const pt of entry.points) {
      ctx.footTmp.copy(pt)
      let cur: THREE.Object3D | null = entry.joint
      while (cur && cur !== ctx.figure) {
        cur.updateMatrix()
        ctx.footTmp.applyMatrix4(cur.matrix)
        cur = cur.parent
      }
      const y = ctx.footTmp.y * ctx.figure.scale.y
      if (y < minY) minY = y
    }
  }
  return Number.isFinite(minY) ? minY : -ctx.soleOffset
}
