/**
 * 规划系调和位移场求解器与诊断器（纯逻辑模块，零 THREE / DOM 依赖）。
 *
 * 在规则网格上求解椭圆型边值问题，满足：
 * 1) pins 多边形内位移恒为 (0, 0)（最高优先级）；
 * 2) 锚点刚性核内位移为 to − from；
 * 3) 外圈非 pin 边界格：默认对全部锚点做最小二乘仿射拟合 A·p + b（自动外扩保证包住全部锚点 to
 *    且留 ≥ 20 m 余量），并与南带 pin 侧边线性相容衔接；若显式传入 boundaryScale 则按绕 pivot 固定缩放；
 * 4) 其余自由格点采用几何多重网格残差修正 V(1,2)-cycle + 预编译无分支红黑松弛求解。
 */
import { distToRing, ringArea, type XZ } from '../survey.ts'
import type { PlanAnchor } from './anchors.ts'

export interface FieldFrame {
  x0: number
  z0: number
  step: number
  nx: number
  nz: number
}

/** 默认网格（与 terrain.ts GRID 一致：x −224..400，z −408..360，4 m 步长）。 */
export const DEFAULT_FIELD_FRAME: FieldFrame = {
  x0: -224,
  z0: -408,
  step: 4,
  nx: 157,
  nz: 193,
}

export interface FieldConstraints {
  anchors: readonly PlanAnchor[]
  pins: readonly (readonly XZ[])[]
  pivot: XZ
  boundaryScale?: number | undefined
}

export interface PlanField {
  frame: FieldFrame
  u: Float32Array
  v: Float32Array
  iterations: number
  ms: number
}

export interface PlanDiagnosis {
  minDetJ: number
  at: XZ
  folds: XZ[]
  anchorErr: number
  outside: string[]
}

interface Affine2D {
  axx: number
  axz: number
  bx: number
  azx: number
  azz: number
  bz: number
}

interface CompiledPin {
  coords: Float64Array
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  isAxisRect: boolean
}

interface CompiledPinSet {
  list: CompiledPin[]
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

interface FieldBoundaryMeta {
  aff: Affine2D
  pins: CompiledPinSet
}

/** 记录由 solveField 生成的解析边界包络，供 diagnosePlan 消除侧边 pin 线性过渡裙边导致的漏检。 */
const FIELD_META = new WeakMap<PlanField, FieldBoundaryMeta>()

const OUTER_MARGIN_M = 20
const STIFF_BY_DIST = [3.2, 2.6, 2.1, 1.65, 1.32, 1.12] as const

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

/** 预编译 pins 多边形包围盒、平铺顶点与轴对齐矩形标记，避免逐格重复跨模块查表与开方。 */
function compilePins(pins: readonly (readonly XZ[])[]): CompiledPinSet {
  const list: CompiledPin[] = []
  let allMinX = Infinity
  let allMaxX = -Infinity
  let allMinZ = Infinity
  let allMaxZ = -Infinity

  for (let i = 0; i < pins.length; i++) {
    const poly = pins[i]
    if (poly.length < 3) continue
    let m = poly.length
    if (Math.hypot(poly[0][0] - poly[m - 1][0], poly[0][1] - poly[m - 1][1]) < 1e-9) {
      m--
    }
    if (m < 3) continue

    const coords = new Float64Array(m * 2)
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (let k = 0; k < m; k++) {
      const px = poly[k][0]
      const pz = poly[k][1]
      coords[k * 2] = px
      coords[k * 2 + 1] = pz
      if (px < minX) minX = px
      if (px > maxX) maxX = px
      if (pz < minZ) minZ = pz
      if (pz > maxZ) maxZ = pz
    }

    let isAxisRect = false
    if (m === 4 && maxX > minX && maxZ > minZ) {
      let cornersMask = 0
      let ortho = true
      for (let k = 0; k < 4; k++) {
        const ax = coords[k * 2]
        const az = coords[k * 2 + 1]
        const nk = (k + 1) & 3
        const bx = coords[nk * 2]
        const bz = coords[nk * 2 + 1]
        const sameX = Math.abs(ax - bx) < 1e-9
        const sameZ = Math.abs(az - bz) < 1e-9
        if (sameX === sameZ) {
          ortho = false
          break
        }
        const onMinX = Math.abs(ax - minX) < 1e-9
        const onMaxX = Math.abs(ax - maxX) < 1e-9
        const onMinZ = Math.abs(az - minZ) < 1e-9
        const onMaxZ = Math.abs(az - maxZ) < 1e-9
        if ((!onMinX && !onMaxX) || (!onMinZ && !onMaxZ)) {
          ortho = false
          break
        }
        cornersMask |= 1 << ((onMaxX ? 1 : 0) | (onMaxZ ? 2 : 0))
      }
      isAxisRect = ortho && cornersMask === 0b1111
    }

    list.push({ coords, minX, maxX, minZ, maxZ, isAxisRect })
    if (minX < allMinX) allMinX = minX
    if (maxX > allMaxX) allMaxX = maxX
    if (minZ < allMinZ) allMinZ = minZ
    if (maxZ > allMaxZ) allMaxZ = maxZ
  }

  return { list, minX: allMinX, maxX: allMaxX, minZ: allMinZ, maxZ: allMaxZ }
}

function pointInSinglePin(pin: CompiledPin, x: number, z: number): boolean {
  if (x < pin.minX - 1e-4 || x > pin.maxX + 1e-4 || z < pin.minZ - 1e-4 || z > pin.maxZ + 1e-4) {
    return false
  }
  if (pin.isAxisRect) {
    if (x >= pin.minX && x <= pin.maxX && z >= pin.minZ && z <= pin.maxZ) return true
    const dx = x < pin.minX ? pin.minX - x : x > pin.maxX ? x - pin.maxX : 0
    const dz = z < pin.minZ ? pin.minZ - z : z > pin.maxZ ? z - pin.maxZ : 0
    return dx * dx + dz * dz < 1e-10
  }

  const c = pin.coords
  const n2 = c.length
  if (x >= pin.minX && x <= pin.maxX && z >= pin.minZ && z <= pin.maxZ) {
    let inside = false
    for (let i = 0, j = n2 - 2; i < n2; j = i, i += 2) {
      const xi = c[i]
      const zi = c[i + 1]
      const xj = c[j]
      const zj = c[j + 1]
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
        inside = !inside
      }
    }
    if (inside) return true
  }

  for (let i = 0, j = n2 - 2; i < n2; j = i, i += 2) {
    const ax = c[j]
    const az = c[j + 1]
    const dx = c[i] - ax
    const dz = c[i + 1] - az
    const l2 = dx * dx + dz * dz
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const ex = x - (ax + dx * t)
    const ez = z - (az + dz * t)
    if (ex * ex + ez * ez < 1e-10) return true
  }
  return false
}

function pointInCompiledPins(cpins: CompiledPinSet, x: number, z: number): boolean {
  const { list } = cpins
  if (list.length === 0) return false
  if (x < cpins.minX - 1e-4 || x > cpins.maxX + 1e-4 || z < cpins.minZ - 1e-4 || z > cpins.maxZ + 1e-4) {
    return false
  }
  for (let i = 0; i < list.length; i++) {
    if (pointInSinglePin(list[i], x, z)) return true
  }
  return false
}

/** 扫描竖直边界线 x = xLine 上进入 pins 的最小 z（无交点返回 Infinity）。 */
function findPinCutZ(cpins: CompiledPinSet, xLine: number, z0: number, zMax: number): number {
  if (cpins.list.length === 0 || xLine < cpins.minX - 1e-4 || xLine > cpins.maxX + 1e-4) return Infinity
  const samples = 256
  const dz = (zMax - z0) / samples
  for (let i = 0; i <= samples; i++) {
    const z = z0 + i * dz
    if (pointInCompiledPins(cpins, xLine, z)) {
      if (i === 0) return z0
      let lo = z0 + (i - 1) * dz
      let hi = z
      for (let k = 0; k < 14; k++) {
        const mid = 0.5 * (lo + hi)
        if (pointInCompiledPins(cpins, xLine, mid)) hi = mid
        else lo = mid
      }
      return hi
    }
  }
  return Infinity
}

/** 计算网格边界点 (px, pz) 在给定仿射背景与侧边 pin 截断下的相容位移 (u, v)。 */
function evalBoundaryDisp(
  px: number,
  pz: number,
  onLeft: boolean,
  onRight: boolean,
  topOrBottom: boolean,
  x0: number,
  z0: number,
  xMax: number,
  zCutLeft: number,
  zCutRight: number,
  aff: Affine2D,
  out: [number, number],
): void {
  if (onLeft && !topOrBottom && Number.isFinite(zCutLeft) && zCutLeft > z0) {
    const tau = Math.max(0, Math.min(1, (zCutLeft - pz) / (zCutLeft - z0)))
    const uTop = aff.axx * x0 + aff.axz * z0 + aff.bx - x0
    const vTop = aff.azx * x0 + aff.azz * z0 + aff.bz - z0
    out[0] = tau * uTop
    out[1] = tau * vTop
    return
  }
  if (onRight && !topOrBottom && Number.isFinite(zCutRight) && zCutRight > z0) {
    const tau = Math.max(0, Math.min(1, (zCutRight - pz) / (zCutRight - z0)))
    const uTop = aff.axx * xMax + aff.axz * z0 + aff.bx - xMax
    const vTop = aff.azx * xMax + aff.azz * z0 + aff.bz - z0
    out[0] = tau * uTop
    out[1] = tau * vTop
    return
  }
  out[0] = aff.axx * px + aff.axz * pz + aff.bx - px
  out[1] = aff.azx * px + aff.azz * pz + aff.bz - pz
}

/** 闭合环有向绕数（x 东 z 南下，顺时针正向环内部绕数 > 0，反向折叠耳片绕数 ≤ 0）。 */
function ringWindingNumber(ring: readonly XZ[], x: number, z: number): number {
  const n = ring.length
  if (n < 3) return 0
  let wn = 0
  for (let i = 0; i < n; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    const az = a[1]
    const bz = b[1]
    if (az <= z) {
      if (bz > z && (b[0] - a[0]) * (z - az) - (bz - az) * (x - a[0]) > 0) wn++
    } else if (bz <= z && (b[0] - a[0]) * (z - az) - (bz - az) * (x - a[0]) < 0) {
      wn--
    }
  }
  return wn
}

/** 采样外圈像闭合环，用于检验锚点 to 包围余量。 */
function sampleBoundaryImageRing(
  frame: FieldFrame,
  cpins: CompiledPinSet,
  zCutLeft: number,
  zCutRight: number,
  aff: Affine2D,
): XZ[] {
  const { x0, z0, step, nx, nz } = frame
  const xMax = x0 + (nx - 1) * step
  const zMax = z0 + (nz - 1) * step
  const segs = 24
  const ring: XZ[] = []
  const tmp: [number, number] = [0, 0]

  const pushPt = (px: number, pz: number, onL: boolean, onR: boolean, onTB: boolean) => {
    if (pointInCompiledPins(cpins, px, pz)) {
      ring.push([px, pz])
    } else {
      evalBoundaryDisp(px, pz, onL, onR, onTB, x0, z0, xMax, zCutLeft, zCutRight, aff, tmp)
      ring.push([px + tmp[0], pz + tmp[1]])
    }
  }

  for (let i = 0; i < segs; i++) pushPt(x0 + ((xMax - x0) * i) / segs, z0, i === 0, false, true)
  for (let i = 0; i < segs; i++) pushPt(xMax, z0 + ((zMax - z0) * i) / segs, false, true, i === 0)
  for (let i = 0; i < segs; i++) pushPt(xMax - ((xMax - x0) * i) / segs, zMax, false, i === 0, true)
  for (let i = 0; i < segs; i++) pushPt(x0, zMax - ((zMax - z0) * i) / segs, true, false, i === 0)
  return ring
}

/** 原网格四角经纯背景仿射映射后的解析外框环（不含侧边 pin 截断斜拉裙边）。 */
function sampleAffineBoxRing(frame: FieldFrame, aff: Affine2D): XZ[] {
  const { x0, z0, step, nx, nz } = frame
  const xMax = x0 + (nx - 1) * step
  const zMax = z0 + (nz - 1) * step
  return [
    [aff.axx * x0 + aff.axz * z0 + aff.bx, aff.azx * x0 + aff.azz * z0 + aff.bz],
    [aff.axx * xMax + aff.axz * z0 + aff.bx, aff.azx * xMax + aff.azz * z0 + aff.bz],
    [aff.axx * xMax + aff.axz * zMax + aff.bx, aff.azx * xMax + aff.azz * zMax + aff.bz],
    [aff.axx * x0 + aff.axz * zMax + aff.bx, aff.azx * x0 + aff.azz * zMax + aff.bz],
  ]
}

function signedMarginToRing(ring: readonly XZ[], x: number, z: number): number {
  const d = distToRing(ring, x, z)
  return ringWindingNumber(ring, x, z) > 0 ? d : -d
}

function effectiveAnchorMargin(
  ring: readonly XZ[],
  affBox: readonly XZ[],
  cpins: CompiledPinSet,
  x: number,
  z: number,
): number {
  const mRing = signedMarginToRing(ring, x, z)
  if (pointInCompiledPins(cpins, x, z)) return mRing
  const mAff = signedMarginToRing(affBox, x, z)
  return mAff < mRing ? mAff : mRing
}

/**
 * 拟合外圈背景仿射变换 T(p) = A·p + b：
 * - 若显式指定 boundaryScale，退化为绕 pivot 的均匀缩放；
 * - 否则对全部锚点做最小二乘仿射拟合，并围绕锚点重心自动放大缩放部分，确保外圈像包住可动域内全部锚点 to 且留 ≥ 20 m 余量。
 */
function fitBoundaryAffine(
  c: FieldConstraints,
  frame: FieldFrame,
  cpins: CompiledPinSet,
  zCutLeft: number,
  zCutRight: number,
): Affine2D {
  if (c.boundaryScale !== undefined) {
    const s = c.boundaryScale
    return {
      axx: s,
      axz: 0,
      bx: (1 - s) * c.pivot[0],
      azx: 0,
      azz: s,
      bz: (1 - s) * c.pivot[1],
    }
  }

  const { anchors } = c
  const n = anchors.length
  if (n === 0) {
    return { axx: 1, axz: 0, bx: 0, azx: 0, azz: 1, bz: 0 }
  }

  let mx = 0
  let mz = 0
  let mX = 0
  let mZ = 0
  for (let i = 0; i < n; i++) {
    mx += anchors[i].from[0]
    mz += anchors[i].from[1]
    mX += anchors[i].to[0]
    mZ += anchors[i].to[1]
  }
  mx /= n
  mz /= n
  mX /= n
  mZ /= n

  let sxx = 0
  let sxz = 0
  let szz = 0
  let cXx = 0
  let cXz = 0
  let cZx = 0
  let cZz = 0
  for (let i = 0; i < n; i++) {
    const dx = anchors[i].from[0] - mx
    const dz = anchors[i].from[1] - mz
    const dX = anchors[i].to[0] - mX
    const dZ = anchors[i].to[1] - mZ
    sxx += dx * dx
    sxz += dx * dz
    szz += dz * dz
    cXx += dX * dx
    cXz += dX * dz
    cZx += dZ * dx
    cZz += dZ * dz
  }

  const trace = sxx + szz
  const detCov = sxx * szz - sxz * sxz
  let axx = 1
  let axz = 0
  let azx = 0
  let azz = 1

  if (n >= 3 && trace > 1e-6 && detCov > 1e-4 * trace * trace) {
    axx = (cXx * szz - cXz * sxz) / detCov
    axz = (cXz * sxx - cXx * sxz) / detCov
    azx = (cZx * szz - cZz * sxz) / detCov
    azz = (cZz * sxx - cZx * sxz) / detCov
  } else if (trace > 1e-6) {
    const alpha = (cXx + cZz) / trace
    const beta = (cXz - cZx) / trace
    axx = alpha
    axz = beta
    azx = -beta
    azz = alpha
  }

  // 保向安全钳制：若退化锚点拟合出近奇异或翻转矩阵，回退为极分解保向相似矩阵
  if (axx * azz - axz * azx < 0.05) {
    const theta = Math.atan2(axz - azx, axx + azz)
    const scale = Math.max(0.3, 0.5 * Math.hypot(axx + azz, axz - azx))
    axx = scale * Math.cos(theta)
    axz = scale * Math.sin(theta)
    azx = -scale * Math.sin(theta)
    azz = scale * Math.cos(theta)
  }

  const makeScaled = (gamma: number): Affine2D => {
    const gAxx = gamma * axx
    const gAxz = gamma * axz
    const gAzx = gamma * azx
    const gAzz = gamma * azz
    return {
      axx: gAxx,
      axz: gAxz,
      bx: mX - (gAxx * mx + gAxz * mz),
      azx: gAzx,
      azz: gAzz,
      bz: mZ - (gAzx * mx + gAzz * mz),
    }
  }

  const aff1 = makeScaled(1)
  const ring1 = sampleBoundaryImageRing(frame, cpins, zCutLeft, zCutRight, aff1)
  const box1 = sampleAffineBoxRing(frame, aff1)
  let minM1 = Infinity
  for (let i = 0; i < n; i++) {
    const m = effectiveAnchorMargin(ring1, box1, cpins, anchors[i].to[0], anchors[i].to[1])
    if (m < minM1) minM1 = m
  }
  if (minM1 >= OUTER_MARGIN_M) return aff1

  // 仅对放大可改善余量的锚点（排除被调用方故意塞到钉死 pin 底边之外的不可包锚点）二分求最小放大因子
  const aff2 = makeScaled(2)
  const ring2 = sampleBoundaryImageRing(frame, cpins, zCutLeft, zCutRight, aff2)
  const box2 = sampleAffineBoxRing(frame, aff2)
  const responsive: number[] = []
  for (let i = 0; i < n; i++) {
    const m1 = effectiveAnchorMargin(ring1, box1, cpins, anchors[i].to[0], anchors[i].to[1])
    if (m1 >= OUTER_MARGIN_M) continue
    const m2 = effectiveAnchorMargin(ring2, box2, cpins, anchors[i].to[0], anchors[i].to[1])
    if (m2 > m1 + 1) responsive.push(i)
  }
  if (responsive.length === 0) return aff1

  const meetsMargin = (gamma: number): boolean => {
    const affG = makeScaled(gamma)
    const ring = sampleBoundaryImageRing(frame, cpins, zCutLeft, zCutRight, affG)
    const box = sampleAffineBoxRing(frame, affG)
    for (let k = 0; k < responsive.length; k++) {
      const a = anchors[responsive[k]]
      if (effectiveAnchorMargin(ring, box, cpins, a.to[0], a.to[1]) < OUTER_MARGIN_M) return false
    }
    return true
  }

  let lo = 1
  let hi = 1.25
  while (hi < 4 && !meetsMargin(hi)) {
    lo = hi
    hi *= 1.4
  }
  if (hi > 4) hi = 4
  if (!meetsMargin(hi)) return makeScaled(hi)

  for (let iter = 0; iter < 16; iter++) {
    const mid = 0.5 * (lo + hi)
    if (meetsMargin(mid)) hi = mid
    else lo = mid
  }
  return makeScaled(hi)
}

/**
 * 预处理各锚点的有效刚性核半径：对间距压缩较紧的相邻锚点对或锚点-pin 对做保序限幅，
 * 防止新系刚性核互相侵入导致局部雅可比挤压（虚拟区心 kind='land' 优先退让）。
 */
function computeEffectiveCores(c: FieldConstraints, cpins: CompiledPinSet): Float64Array {
  const { anchors, pins } = c
  const n = anchors.length
  const r = new Float64Array(n)
  for (let i = 0; i < n; i++) r[i] = Math.max(0, anchors[i].core)

  const minStretch = 0.45
  if (cpins.list.length > 0) {
    for (let i = 0; i < n; i++) {
      const a = anchors[i]
      if (pointInCompiledPins(cpins, a.from[0], a.from[1])) {
        r[i] = 0
        continue
      }
      let dOld = Infinity
      let dNew = Infinity
      const inPinTo = pointInCompiledPins(cpins, a.to[0], a.to[1])
      for (let p = 0; p < pins.length; p++) {
        const poly = pins[p]
        if (poly.length < 3) continue
        const d0 = distToRing(poly, a.from[0], a.from[1], 120)
        if (d0 < dOld) dOld = d0
        const d1 = inPinTo ? 0 : distToRing(poly, a.to[0], a.to[1], 120)
        if (d1 < dNew) dNew = d1
      }
      if (dOld < 120 && dNew < dOld) {
        const cap = Math.max(0, (dNew - minStretch * dOld) / (1 - minStretch))
        if (r[i] > cap) r[i] = cap
      }
    }
  }

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const ai = anchors[i]
      for (let j = i + 1; j < n; j++) {
        const aj = anchors[j]
        const dOld = Math.hypot(aj.from[0] - ai.from[0], aj.from[1] - ai.from[1])
        if (dOld < 1e-6) continue
        const dNew = Math.hypot(aj.to[0] - ai.to[0], aj.to[1] - ai.to[1])
        if (dNew >= dOld) continue
        const maxSum = Math.max(0, (dNew - minStretch * dOld) / (1 - minStretch))
        const curSum = r[i] + r[j]
        if (curSum <= maxSum || curSum <= 1e-9) continue

        const iLand = ai.kind === 'land'
        const jLand = aj.kind === 'land'
        if (iLand && !jLand) {
          const excess = curSum - maxSum
          const cut = Math.min(r[i], excess)
          r[i] -= cut
          if (r[i] + r[j] > maxSum) r[j] = Math.max(0, maxSum - r[i])
        } else if (jLand && !iLand) {
          const excess = curSum - maxSum
          const cut = Math.min(r[j], excess)
          r[j] -= cut
          if (r[i] + r[j] > maxSum) r[i] = Math.max(0, maxSum - r[j])
        } else {
          const scale = maxSum / curSum
          r[i] *= scale
          r[j] *= scale
        }
      }
    }
  }
  return r
}

/**
 * 多重网格单层结构：
 * - uv 交错存储 [u0, v0, u1, v1, ...]；
 * - 自由格点预先分拆为奇/偶 × 均匀/变权 4 组紧凑索引（存 k2 = idx << 1），平滑内层零分支。
 */
interface MgLevel {
  nx: number
  nz: number
  uv: Float64Array
  rhs: Float64Array
  res: Float64Array
  rowBuf: Float64Array
  fixed: Uint8Array
  stiff: Float32Array
  uniOdd: Int32Array
  uniEven: Int32Array
  varOdd: Int32Array
  varEven: Int32Array
  varOddW: Float32Array
  varEvenW: Float32Array
  freeCoarseK2: Int32Array
  restrictFineCenterK2: Int32Array
  restrictScale: Float64Array
}

function compileFreeLists(
  nx: number,
  nz: number,
  fixed: Uint8Array,
  stiff: Float32Array,
  hasStiffBand: boolean,
): {
  uniOdd: Int32Array
  uniEven: Int32Array
  varOdd: Int32Array
  varEven: Int32Array
  varOddW: Float32Array
  varEvenW: Float32Array
  freeCount: number
} {
  let nUniOdd = 0
  let nUniEven = 0
  let nVarOdd = 0
  let nVarEven = 0

  if (!hasStiffBand) {
    for (let iz = 1; iz < nz - 1; iz++) {
      const row = iz * nx
      for (let ix = 1; ix < nx - 1; ix++) {
        if (fixed[row + ix] !== 0) continue
        if (((ix + iz) & 1) === 1) nUniOdd++
        else nUniEven++
      }
    }
    const uniOdd = new Int32Array(nUniOdd)
    const uniEven = new Int32Array(nUniEven)
    let pUO = 0
    let pUE = 0
    for (let iz = 1; iz < nz - 1; iz++) {
      const row = iz * nx
      for (let ix = 1; ix < nx - 1; ix++) {
        const idx = row + ix
        if (fixed[idx] !== 0) continue
        if (((ix + iz) & 1) === 1) uniOdd[pUO++] = idx << 1
        else uniEven[pUE++] = idx << 1
      }
    }
    const emptyI = new Int32Array(0)
    const emptyF = new Float32Array(0)
    return {
      uniOdd,
      uniEven,
      varOdd: emptyI,
      varEven: emptyI,
      varOddW: emptyF,
      varEvenW: emptyF,
      freeCount: nUniOdd + nUniEven,
    }
  }

  for (let iz = 1; iz < nz - 1; iz++) {
    const row = iz * nx
    for (let ix = 1; ix < nx - 1; ix++) {
      const idx = row + ix
      if (fixed[idx] !== 0) continue
      const isUni =
        stiff[idx] === 1 &&
        stiff[idx - 1] === 1 &&
        stiff[idx + 1] === 1 &&
        stiff[idx - nx] === 1 &&
        stiff[idx + nx] === 1
      const odd = ((ix + iz) & 1) === 1
      if (isUni) {
        if (odd) nUniOdd++
        else nUniEven++
      } else if (odd) {
        nVarOdd++
      } else {
        nVarEven++
      }
    }
  }

  const uniOdd = new Int32Array(nUniOdd)
  const uniEven = new Int32Array(nUniEven)
  const varOdd = new Int32Array(nVarOdd)
  const varEven = new Int32Array(nVarEven)
  const varOddW = new Float32Array(nVarOdd * 4)
  const varEvenW = new Float32Array(nVarEven * 4)

  let pUO = 0
  let pUE = 0
  let pVO = 0
  let pVE = 0
  for (let iz = 1; iz < nz - 1; iz++) {
    const row = iz * nx
    for (let ix = 1; ix < nx - 1; ix++) {
      const idx = row + ix
      if (fixed[idx] !== 0) continue
      const sC = stiff[idx]
      const sW = stiff[idx - 1]
      const sE = stiff[idx + 1]
      const sN = stiff[idx - nx]
      const sS = stiff[idx + nx]
      const odd = ((ix + iz) & 1) === 1
      const k2 = idx << 1
      if (sC === 1 && sW === 1 && sE === 1 && sN === 1 && sS === 1) {
        if (odd) uniOdd[pUO++] = k2
        else uniEven[pUE++] = k2
      } else {
        const wW = sC + sW
        const wE = sC + sE
        const wN = sC + sN
        const wS = sC + sS
        const inv = 1 / (wW + wE + wN + wS)
        if (odd) {
          const wBase = pVO * 4
          varOdd[pVO++] = k2
          varOddW[wBase] = wW * inv
          varOddW[wBase + 1] = wE * inv
          varOddW[wBase + 2] = wN * inv
          varOddW[wBase + 3] = wS * inv
        } else {
          const wBase = pVE * 4
          varEven[pVE++] = k2
          varEvenW[wBase] = wW * inv
          varEvenW[wBase + 1] = wE * inv
          varEvenW[wBase + 2] = wN * inv
          varEvenW[wBase + 3] = wS * inv
        }
      }
    }
  }

  return {
    uniOdd,
    uniEven,
    varOdd,
    varEven,
    varOddW,
    varEvenW,
    freeCount: nUniOdd + nUniEven + nVarOdd + nVarEven,
  }
}

function buildFineLevel(
  c: FieldConstraints,
  frame: FieldFrame,
  cpins: CompiledPinSet,
  effCores: Float64Array,
  zCutLeft: number,
  zCutRight: number,
  aff: Affine2D,
): MgLevel {
  const { x0, z0, step, nx, nz } = frame
  const size = nx * nz
  const uv = new Float64Array(size * 2)
  const fixed = new Uint8Array(size) // 0=自由, 1=锚点/外圈, 2=pin
  const bestDist = new Float64Array(size)
  bestDist.fill(Infinity)

  const { anchors } = c
  const xMax = x0 + (nx - 1) * step

  // 1) pins 多边形内 ≡ 0（利用全局与单多边形包围盒及矩形短路）
  if (cpins.list.length > 0) {
    for (let iz = 0; iz < nz; iz++) {
      const pz = z0 + iz * step
      if (pz < cpins.minZ - 1e-4 || pz > cpins.maxZ + 1e-4) continue
      const row = iz * nx
      for (let ix = 0; ix < nx; ix++) {
        const px = x0 + ix * step
        if (pointInCompiledPins(cpins, px, pz)) {
          fixed[row + ix] = 2
        }
      }
    }
  }

  // 2) 锚点核圆内格点 ≡ to − from
  for (let aIdx = 0; aIdx < anchors.length; aIdx++) {
    const a = anchors[aIdx]
    const rad = effCores[aIdx]
    if (rad <= 0) continue
    const du = a.to[0] - a.from[0]
    const dv = a.to[1] - a.from[1]
    const ixMin = Math.max(0, Math.ceil((a.from[0] - rad - x0) / step))
    const ixMax = Math.min(nx - 1, Math.floor((a.from[0] + rad - x0) / step))
    const izMin = Math.max(0, Math.ceil((a.from[1] - rad - z0) / step))
    const izMax = Math.min(nz - 1, Math.floor((a.from[1] + rad - z0) / step))
    const r2 = rad * rad
    for (let iz = izMin; iz <= izMax; iz++) {
      const dz = z0 + iz * step - a.from[1]
      const row = iz * nx
      for (let ix = ixMin; ix <= ixMax; ix++) {
        const idx = row + ix
        if (fixed[idx] === 2) continue
        const dx = x0 + ix * step - a.from[0]
        const d2 = dx * dx + dz * dz
        if (d2 <= r2 && d2 < bestDist[idx]) {
          fixed[idx] = 1
          bestDist[idx] = d2
          const k2 = idx << 1
          uv[k2] = du
          uv[k2 + 1] = dv
        }
      }
    }
  }

  // 最细层保底：确保每个 core > 0 的锚点圆心 ±0.65 m 差分邻域所在网格单元四角固定（地标/桥头优先于虚拟区心）
  if (nx >= 2 && nz >= 2) {
    const order: number[] = []
    for (let i = 0; i < anchors.length; i++) if (anchors[i].kind !== 'land') order.push(i)
    for (let i = 0; i < anchors.length; i++) if (anchors[i].kind === 'land') order.push(i)
    const hPad = 0.65

    for (let k = 0; k < order.length; k++) {
      const a = anchors[order[k]]
      if (a.core <= 0) continue
      const du = a.to[0] - a.from[0]
      const dv = a.to[1] - a.from[1]
      const pad = Math.min(hPad, 0.5 * a.core)
      const ixLo = Math.min(nx - 2, Math.max(0, Math.floor((a.from[0] - pad - x0) / step)))
      const ixHi = Math.min(nx - 1, Math.max(ixLo + 1, Math.floor((a.from[0] + pad - x0) / step) + 1))
      const izLo = Math.min(nz - 2, Math.max(0, Math.floor((a.from[1] - pad - z0) / step)))
      const izHi = Math.min(nz - 1, Math.max(izLo + 1, Math.floor((a.from[1] + pad - z0) / step) + 1))
      for (let iz = izLo; iz <= izHi; iz++) {
        const row = iz * nx
        for (let ix = ixLo; ix <= ixHi; ix++) {
          const idx = row + ix
          if (fixed[idx] !== 0) continue
          fixed[idx] = 1
          const k2 = idx << 1
          uv[k2] = du
          uv[k2 + 1] = dv
        }
      }
    }
  }

  // 3) 网格外圈（不在 pin 内的边界格）≡ 拟合仿射位移（侧边与南端 pin 线性相容归零）
  const bTmp: [number, number] = [0, 0]
  for (let iz = 0; iz < nz; iz++) {
    const pz = z0 + iz * step
    const row = iz * nx
    const topOrBottom = iz === 0 || iz === nz - 1
    for (let ix = 0; ix < nx; ix++) {
      if (!topOrBottom && ix !== 0 && ix !== nx - 1) continue
      const idx = row + ix
      if (fixed[idx] !== 0) continue
      const px = x0 + ix * step
      fixed[idx] = 1
      evalBoundaryDisp(px, pz, ix === 0, ix === nx - 1, topOrBottom, x0, z0, xMax, zCutLeft, zCutRight, aff, bTmp)
      const k2 = idx << 1
      uv[k2] = bTmp[0]
      uv[k2 + 1] = bTmp[1]
    }
  }

  // 4) 内部刚性核外围 5 格平滑衰减刚度过渡层（无内部固定点时严格退化为纯五点 Laplace）
  const dist = new Int16Array(size)
  dist.fill(-1)
  const queue = new Int32Array(size)
  let head = 0
  let tail = 0

  for (let iz = 1; iz < nz - 1; iz++) {
    const row = iz * nx
    for (let ix = 1; ix < nx - 1; ix++) {
      const idx = row + ix
      if (fixed[idx] !== 0) {
        dist[idx] = 0
        queue[tail++] = idx
      }
    }
  }

  const stiff = new Float32Array(size)
  if (tail === 0) {
    stiff.fill(1)
  } else {
    const maxBand = STIFF_BY_DIST.length - 1
    while (head < tail) {
      const cur = queue[head++]
      const d = dist[cur]
      if (d >= maxBand) continue
      const nd = d + 1
      const ix = cur % nx
      const iz = (cur - ix) / nx
      if (ix > 0 && dist[cur - 1] === -1) {
        dist[cur - 1] = nd
        queue[tail++] = cur - 1
      }
      if (ix + 1 < nx && dist[cur + 1] === -1) {
        dist[cur + 1] = nd
        queue[tail++] = cur + 1
      }
      if (iz > 0 && dist[cur - nx] === -1) {
        dist[cur - nx] = nd
        queue[tail++] = cur - nx
      }
      if (iz + 1 < nz && dist[cur + nx] === -1) {
        dist[cur + nx] = nd
        queue[tail++] = cur + nx
      }
    }
    for (let i = 0; i < size; i++) {
      const d = dist[i]
      stiff[i] = d >= 0 && d <= maxBand ? STIFF_BY_DIST[d] : 1.0
    }
  }

  const lists = compileFreeLists(nx, nz, fixed, stiff, tail > 0)
  const emptyI = new Int32Array(0)
  const emptyF = new Float64Array(0)

  return {
    nx,
    nz,
    uv,
    rhs: emptyF,
    res: new Float64Array(size * 2),
    rowBuf: emptyF,
    fixed,
    stiff,
    uniOdd: lists.uniOdd,
    uniEven: lists.uniEven,
    varOdd: lists.varOdd,
    varEven: lists.varEven,
    varOddW: lists.varOddW,
    varEvenW: lists.varEvenW,
    freeCoarseK2: emptyI,
    restrictFineCenterK2: emptyI,
    restrictScale: emptyF,
  }
}

/** 从上一层构建残差修正粗层：保核不外扩，保证小锚点核在粗层不漏穿且通道不堵塞。 */
function buildCoarseLevel(f: MgLevel): MgLevel | null {
  const { nx: fNx, nz: fNz, fixed: fFixed, stiff: fStiff } = f
  if (fNx < 11 || fNz < 11) return null

  const cNx = ((fNx - 1) >> 1) + 1 + ((fNx - 1) & 1)
  const cNz = ((fNz - 1) >> 1) + 1 + ((fNz - 1) & 1)
  if (cNx < 5 || cNz < 5) return null

  const cSize = cNx * cNz
  const cFixed = new Uint8Array(cSize)

  for (let ic = 0; ic < cNx; ic++) {
    cFixed[ic] = 1
    cFixed[(cNz - 1) * cNx + ic] = 1
  }
  for (let jc = 0; jc < cNz; jc++) {
    cFixed[jc * cNx] = 1
    cFixed[jc * cNx + (cNx - 1)] = 1
  }
  if ((fNx & 1) === 0) {
    for (let jc = 0; jc < cNz; jc++) cFixed[jc * cNx + (cNx - 2)] = 1
  }
  if ((fNz & 1) === 0) {
    const row = (cNz - 2) * cNx
    for (let ic = 0; ic < cNx; ic++) cFixed[row + ic] = 1
  }

  for (let jc = 1; jc < cNz - 1; jc++) {
    const fRow = (jc << 1) * fNx
    const cRow = jc * cNx
    for (let ic = 1; ic < cNx - 1; ic++) {
      if (fFixed[fRow + (ic << 1)] !== 0) {
        cFixed[cRow + ic] = 1
      }
    }
  }

  // 防孤立非偶固定点在粗化时漏穿（若相邻 2×2 粗点已有固定点则 0 外扩）
  for (let iz = 1; iz < fNz - 1; iz++) {
    const fRow = iz * fNx
    for (let ix = 1; ix < fNx - 1; ix++) {
      if (fFixed[fRow + ix] === 0 || ((ix | iz) & 1) === 0) continue
      const ic0 = ix >> 1
      const ic1 = Math.min(cNx - 1, (ix + 1) >> 1)
      const jc0 = iz >> 1
      const jc1 = Math.min(cNz - 1, (iz + 1) >> 1)
      if (
        cFixed[jc0 * cNx + ic0] === 0 &&
        cFixed[jc0 * cNx + ic1] === 0 &&
        cFixed[jc1 * cNx + ic0] === 0 &&
        cFixed[jc1 * cNx + ic1] === 0
      ) {
        cFixed[jc0 * cNx + ic0] = 1
      }
    }
  }

  const cStiff = new Float32Array(cSize)
  let hasStiffBand = false
  for (let jc = 0; jc < cNz; jc++) {
    const iz = Math.min(fNz - 1, jc << 1)
    const fRow = iz * fNx
    const cRow = jc * cNx
    for (let ic = 0; ic < cNx; ic++) {
      const ix = Math.min(fNx - 1, ic << 1)
      const s = fStiff[fRow + ix]
      cStiff[cRow + ic] = s
      if (s !== 1) hasStiffBand = true
    }
  }

  const lists = compileFreeLists(cNx, cNz, cFixed, cStiff, hasStiffBand)
  if (lists.freeCount === 0) return null

  const freeCoarseK2 = new Int32Array(lists.freeCount)
  const restrictFineCenterK2 = new Int32Array(lists.freeCount)
  const restrictScale = new Float64Array(lists.freeCount)
  let p = 0
  for (let jc = 1; jc < cNz - 1; jc++) {
    const cRow = jc * cNx
    const iz = jc << 1
    const fRow = iz * fNx
    for (let ic = 1; ic < cNx - 1; ic++) {
      const cIdx = cRow + ic
      if (cFixed[cIdx] !== 0) continue
      const ix = ic << 1
      const fIdx = fRow + ix
      let nearWall = 0
      if (fFixed[fIdx - 1] !== 0) nearWall++
      if (fFixed[fIdx + 1] !== 0) nearWall++
      if (fFixed[fIdx - fNx] !== 0) nearWall++
      if (fFixed[fIdx + fNx] !== 0) nearWall++
      freeCoarseK2[p] = cIdx << 1
      restrictFineCenterK2[p] = fIdx << 1
      restrictScale[p] = 0.5 / (1 + 0.75 * nearWall)
      p++
    }
  }

  return {
    nx: cNx,
    nz: cNz,
    uv: new Float64Array(cSize * 2),
    rhs: new Float64Array(cSize * 2),
    res: new Float64Array(cSize * 2),
    rowBuf: new Float64Array(cNx * 2),
    fixed: cFixed,
    stiff: cStiff,
    uniOdd: lists.uniOdd,
    uniEven: lists.uniEven,
    varOdd: lists.varOdd,
    varEven: lists.varEven,
    varOddW: lists.varOddW,
    varEvenW: lists.varEvenW,
    freeCoarseK2,
    restrictFineCenterK2,
    restrictScale,
  }
}

function buildMgHierarchy(fine: MgLevel): MgLevel[] {
  const levels: MgLevel[] = [fine]
  while (levels.length < 5) {
    const next = buildCoarseLevel(levels[levels.length - 1])
    if (!next) break
    levels.push(next)
  }
  return levels
}

function initFineFromAffine(lvl: MgLevel, frame: FieldFrame, zCutLeft: number, zCutRight: number, aff: Affine2D): void {
  const { x0, z0, step, nx, nz } = frame
  const { uv, fixed } = lvl
  const zCut = Math.min(zCutLeft, zCutRight)
  const hasCut = Number.isFinite(zCut) && zCut > z0
  for (let iz = 1; iz < nz - 1; iz++) {
    const pz = z0 + iz * step
    const row = iz * nx
    const tau = hasCut ? Math.max(0, Math.min(1, (zCut - pz) / (zCut - z0))) : 1
    for (let ix = 1; ix < nx - 1; ix++) {
      const idx = row + ix
      if (fixed[idx] !== 0) continue
      const px = x0 + ix * step
      const k2 = idx << 1
      if (hasCut && pz >= zCut) {
        uv[k2] = 0
        uv[k2 + 1] = 0
      } else if (hasCut) {
        uv[k2] = tau * (aff.axx * px + aff.axz * z0 + aff.bx - px)
        uv[k2 + 1] = tau * (aff.azx * px + aff.azz * z0 + aff.bz - z0)
      } else {
        uv[k2] = aff.axx * px + aff.axz * pz + aff.bx - px
        uv[k2 + 1] = aff.azx * px + aff.azz * pz + aff.bz - pz
      }
    }
  }
}

function smoothFineHalf(
  uv: Float64Array,
  stride: number,
  uni: Int32Array,
  vari: Int32Array,
  varW: Float32Array,
): void {
  for (let i = 0, n = uni.length; i < n; i++) {
    const k = uni[i]
    uv[k] = 0.25 * (uv[k - 2] + uv[k + 2] + uv[k - stride] + uv[k + stride])
    uv[k + 1] = 0.25 * (uv[k - 1] + uv[k + 3] + uv[k - stride + 1] + uv[k + stride + 1])
  }
  for (let i = 0, j = 0, n = vari.length; i < n; i++, j += 4) {
    const k = vari[i]
    const wW = varW[j]
    const wE = varW[j + 1]
    const wN = varW[j + 2]
    const wS = varW[j + 3]
    uv[k] = wW * uv[k - 2] + wE * uv[k + 2] + wN * uv[k - stride] + wS * uv[k + stride]
    uv[k + 1] = wW * uv[k - 1] + wE * uv[k + 3] + wN * uv[k - stride + 1] + wS * uv[k + stride + 1]
  }
}

/** 细层完整一趟红黑 Gauss-Seidel（先奇后偶，偶格更新后残差精确归零）。 */
function smoothFineGS(lvl: MgLevel): void {
  const stride = lvl.nx << 1
  const { uv } = lvl
  smoothFineHalf(uv, stride, lvl.uniOdd, lvl.varOdd, lvl.varOddW)
  smoothFineHalf(uv, stride, lvl.uniEven, lvl.varEven, lvl.varEvenW)
}

function smoothFineHalfCheck(
  uv: Float64Array,
  stride: number,
  uni: Int32Array,
  vari: Int32Array,
  varW: Float32Array,
): number {
  let maxRes = 0
  for (let i = 0, n = uni.length; i < n; i++) {
    const k = uni[i]
    const nu = 0.25 * (uv[k - 2] + uv[k + 2] + uv[k - stride] + uv[k + stride])
    const nv = 0.25 * (uv[k - 1] + uv[k + 3] + uv[k - stride + 1] + uv[k + stride + 1])
    const du = nu >= uv[k] ? nu - uv[k] : uv[k] - nu
    const dv = nv >= uv[k + 1] ? nv - uv[k + 1] : uv[k + 1] - nv
    uv[k] = nu
    uv[k + 1] = nv
    if (du > maxRes) maxRes = du
    if (dv > maxRes) maxRes = dv
  }
  for (let i = 0, j = 0, n = vari.length; i < n; i++, j += 4) {
    const k = vari[i]
    const wW = varW[j]
    const wE = varW[j + 1]
    const wN = varW[j + 2]
    const wS = varW[j + 3]
    const nu = wW * uv[k - 2] + wE * uv[k + 2] + wN * uv[k - stride] + wS * uv[k + stride]
    const nv = wW * uv[k - 1] + wE * uv[k + 3] + wN * uv[k - stride + 1] + wS * uv[k + stride + 1]
    const du = nu >= uv[k] ? nu - uv[k] : uv[k] - nu
    const dv = nv >= uv[k + 1] ? nv - uv[k + 1] : uv[k + 1] - nv
    uv[k] = nu
    uv[k + 1] = nv
    if (du > maxRes) maxRes = du
    if (dv > maxRes) maxRes = dv
  }
  return maxRes
}

/** 细层带点态最大残差检测的一趟红黑 GS。 */
function smoothFineCheck(lvl: MgLevel): number {
  const stride = lvl.nx << 1
  const { uv } = lvl
  const r1 = smoothFineHalfCheck(uv, stride, lvl.uniOdd, lvl.varOdd, lvl.varOddW)
  const r2 = smoothFineHalfCheck(uv, stride, lvl.uniEven, lvl.varEven, lvl.varEvenW)
  return r1 > r2 ? r1 : r2
}

function smoothCoarseHalf(
  uv: Float64Array,
  rhs: Float64Array,
  stride: number,
  uni: Int32Array,
  vari: Int32Array,
  varW: Float32Array,
): void {
  for (let i = 0, n = uni.length; i < n; i++) {
    const k = uni[i]
    uv[k] = rhs[k] + 0.25 * (uv[k - 2] + uv[k + 2] + uv[k - stride] + uv[k + stride])
    uv[k + 1] = rhs[k + 1] + 0.25 * (uv[k - 1] + uv[k + 3] + uv[k - stride + 1] + uv[k + stride + 1])
  }
  for (let i = 0, j = 0, n = vari.length; i < n; i++, j += 4) {
    const k = vari[i]
    const wW = varW[j]
    const wE = varW[j + 1]
    const wN = varW[j + 2]
    const wS = varW[j + 3]
    uv[k] = rhs[k] + wW * uv[k - 2] + wE * uv[k + 2] + wN * uv[k - stride] + wS * uv[k + stride]
    uv[k + 1] = rhs[k + 1] + wW * uv[k - 1] + wE * uv[k + 3] + wN * uv[k - stride + 1] + wS * uv[k + stride + 1]
  }
}

function smoothCoarseGS(lvl: MgLevel): void {
  const stride = lvl.nx << 1
  const { uv, rhs } = lvl
  smoothCoarseHalf(uv, rhs, stride, lvl.uniOdd, lvl.varOdd, lvl.varOddW)
  smoothCoarseHalf(uv, rhs, stride, lvl.uniEven, lvl.varEven, lvl.varEvenW)
}

/** 偶格刚更新后残差恒为 0，仅需计算奇格自由点残差即可精确完成全加权半步限制。 */
function computeFineOddRes(lvl: MgLevel): void {
  const stride = lvl.nx << 1
  const { uv, res, uniOdd, varOdd, varOddW } = lvl
  for (let i = 0, n = uniOdd.length; i < n; i++) {
    const k = uniOdd[i]
    res[k] = 0.25 * (uv[k - 2] + uv[k + 2] + uv[k - stride] + uv[k + stride]) - uv[k]
    res[k + 1] = 0.25 * (uv[k - 1] + uv[k + 3] + uv[k - stride + 1] + uv[k + stride + 1]) - uv[k + 1]
  }
  for (let i = 0, j = 0, n = varOdd.length; i < n; i++, j += 4) {
    const k = varOdd[i]
    const wW = varOddW[j]
    const wE = varOddW[j + 1]
    const wN = varOddW[j + 2]
    const wS = varOddW[j + 3]
    res[k] = wW * uv[k - 2] + wE * uv[k + 2] + wN * uv[k - stride] + wS * uv[k + stride] - uv[k]
    res[k + 1] = wW * uv[k - 1] + wE * uv[k + 3] + wN * uv[k - stride + 1] + wS * uv[k + stride + 1] - uv[k + 1]
  }
}

function computeCoarseOddRes(lvl: MgLevel): void {
  const stride = lvl.nx << 1
  const { uv, rhs, res, uniOdd, varOdd, varOddW } = lvl
  for (let i = 0, n = uniOdd.length; i < n; i++) {
    const k = uniOdd[i]
    res[k] = rhs[k] + 0.25 * (uv[k - 2] + uv[k + 2] + uv[k - stride] + uv[k + stride]) - uv[k]
    res[k + 1] = rhs[k + 1] + 0.25 * (uv[k - 1] + uv[k + 3] + uv[k - stride + 1] + uv[k + stride + 1]) - uv[k + 1]
  }
  for (let i = 0, j = 0, n = varOdd.length; i < n; i++, j += 4) {
    const k = varOdd[i]
    const wW = varOddW[j]
    const wE = varOddW[j + 1]
    const wN = varOddW[j + 2]
    const wS = varOddW[j + 3]
    res[k] = rhs[k] + wW * uv[k - 2] + wE * uv[k + 2] + wN * uv[k - stride] + wS * uv[k + stride] - uv[k]
    res[k + 1] = rhs[k + 1] + wW * uv[k - 1] + wE * uv[k + 3] + wN * uv[k - stride + 1] + wS * uv[k + stride + 1] - uv[k + 1]
  }
}

function restrictFromOdd(f: MgLevel, c: MgLevel): void {
  const fRes = f.res
  const fStride = f.nx << 1
  const cUv = c.uv
  const cRhs = c.rhs
  const cK2 = c.freeCoarseK2
  const fCenter = c.restrictFineCenterK2
  const rScale = c.restrictScale
  for (let i = 0, n = cK2.length; i < n; i++) {
    const kc = cK2[i]
    const kf = fCenter[i]
    const s = rScale[i]
    cRhs[kc] = s * (fRes[kf - 2] + fRes[kf + 2] + fRes[kf - fStride] + fRes[kf + fStride])
    cRhs[kc + 1] = s * (fRes[kf - 1] + fRes[kf + 3] + fRes[kf - fStride + 1] + fRes[kf + fStride + 1])
    cUv[kc] = 0
    cUv[kc + 1] = 0
  }
}

/** 分离行缓冲双线性延拓：将粗层误差修正量累加到细层自由点。 */
function prolongateAdd(c: MgLevel, f: MgLevel): void {
  const { nx: fNx, nz: fNz, uv: fUv, fixed: fFixed } = f
  const cNx2 = c.nx << 1
  const cUv = c.uv
  const rBuf = c.rowBuf
  for (let iz = 1; iz < fNz - 1; iz++) {
    const jc = iz >> 1
    const cRow0 = jc * cNx2
    if ((iz & 1) === 0) {
      for (let m = 0; m < cNx2; m++) rBuf[m] = cUv[cRow0 + m]
    } else {
      const cRow1 = cRow0 + cNx2
      for (let m = 0; m < cNx2; m++) rBuf[m] = 0.5 * (cUv[cRow0 + m] + cUv[cRow1 + m])
    }
    const fRow = iz * fNx
    for (let ix = 1; ix < fNx - 1; ix++) {
      const idx = fRow + ix
      if (fFixed[idx] !== 0) continue
      const k = idx << 1
      const ic2 = (ix >> 1) << 1
      if ((ix & 1) === 0) {
        fUv[k] += rBuf[ic2]
        fUv[k + 1] += rBuf[ic2 + 1]
      } else {
        fUv[k] += 0.5 * (rBuf[ic2] + rBuf[ic2 + 2])
        fUv[k + 1] += 0.5 * (rBuf[ic2 + 1] + rBuf[ic2 + 3])
      }
    }
  }
}

function vCycleCoarse(levels: MgLevel[], l: number): void {
  const lvl = levels[l]
  if (l === levels.length - 1) {
    for (let k = 0; k < 16; k++) smoothCoarseGS(lvl)
    return
  }
  smoothCoarseGS(lvl)
  smoothCoarseGS(lvl)
  computeCoarseOddRes(lvl)
  const next = levels[l + 1]
  restrictFromOdd(lvl, next)
  vCycleCoarse(levels, l + 1)
  prolongateAdd(next, lvl)
  smoothCoarseGS(lvl)
  smoothCoarseGS(lvl)
}

/** 兜底无分支红黑 SOR（小网格或极端输入保障严格收敛）。 */
function relaxFineSOR(lvl: MgLevel, omega: number, tol: number, maxIter: number): number {
  const stride = lvl.nx << 1
  const { uv, uniOdd, uniEven, varOdd, varEven, varOddW, varEvenW } = lvl
  let iter = 0
  for (; iter < maxIter; iter++) {
    let maxDiff = 0
    const check = (iter & 3) === 3 || iter === maxIter - 1

    const stepHalf = (uni: Int32Array, vari: Int32Array, varW: Float32Array) => {
      if (!check) {
        for (let i = 0, n = uni.length; i < n; i++) {
          const k = uni[i]
          uv[k] += omega * (0.25 * (uv[k - 2] + uv[k + 2] + uv[k - stride] + uv[k + stride]) - uv[k])
          uv[k + 1] += omega * (0.25 * (uv[k - 1] + uv[k + 3] + uv[k - stride + 1] + uv[k + stride + 1]) - uv[k + 1])
        }
        for (let i = 0, j = 0, n = vari.length; i < n; i++, j += 4) {
          const k = vari[i]
          const wW = varW[j]
          const wE = varW[j + 1]
          const wN = varW[j + 2]
          const wS = varW[j + 3]
          uv[k] += omega * (wW * uv[k - 2] + wE * uv[k + 2] + wN * uv[k - stride] + wS * uv[k + stride] - uv[k])
          uv[k + 1] +=
            omega * (wW * uv[k - 1] + wE * uv[k + 3] + wN * uv[k - stride + 1] + wS * uv[k + stride + 1] - uv[k + 1])
        }
      } else {
        for (let i = 0, n = uni.length; i < n; i++) {
          const k = uni[i]
          const du = omega * (0.25 * (uv[k - 2] + uv[k + 2] + uv[k - stride] + uv[k + stride]) - uv[k])
          const dv = omega * (0.25 * (uv[k - 1] + uv[k + 3] + uv[k - stride + 1] + uv[k + stride + 1]) - uv[k + 1])
          uv[k] += du
          uv[k + 1] += dv
          const adU = du < 0 ? -du : du
          const adV = dv < 0 ? -dv : dv
          if (adU > maxDiff) maxDiff = adU
          if (adV > maxDiff) maxDiff = adV
        }
        for (let i = 0, j = 0, n = vari.length; i < n; i++, j += 4) {
          const k = vari[i]
          const wW = varW[j]
          const wE = varW[j + 1]
          const wN = varW[j + 2]
          const wS = varW[j + 3]
          const du = omega * (wW * uv[k - 2] + wE * uv[k + 2] + wN * uv[k - stride] + wS * uv[k + stride] - uv[k])
          const dv =
            omega * (wW * uv[k - 1] + wE * uv[k + 3] + wN * uv[k - stride + 1] + wS * uv[k + stride + 1] - uv[k + 1])
          uv[k] += du
          uv[k + 1] += dv
          const adU = du < 0 ? -du : du
          const adV = dv < 0 ? -dv : dv
          if (adU > maxDiff) maxDiff = adU
          if (adV > maxDiff) maxDiff = adV
        }
      }
    }

    stepHalf(uniOdd, varOdd, varOddW)
    stepHalf(uniEven, varEven, varEvenW)
    if (check && maxDiff < tol) {
      iter++
      break
    }
  }
  return iter
}

export function solveField(
  c: FieldConstraints,
  frame: FieldFrame = DEFAULT_FIELD_FRAME,
  opts?: { tol?: number | undefined; maxIter?: number | undefined },
): PlanField {
  const t0 = nowMs()
  const tol = opts?.tol ?? 1e-3
  const maxIter = opts?.maxIter ?? 600

  const cpins = compilePins(c.pins)
  const xMax = frame.x0 + (frame.nx - 1) * frame.step
  const zMax = frame.z0 + (frame.nz - 1) * frame.step
  const zCutLeft = findPinCutZ(cpins, frame.x0, frame.z0, zMax)
  const zCutRight = findPinCutZ(cpins, xMax, frame.z0, zMax)
  const effCores = computeEffectiveCores(c, cpins)
  const aff = fitBoundaryAffine(c, frame, cpins, zCutLeft, zCutRight)

  const fine = buildFineLevel(c, frame, cpins, effCores, zCutLeft, zCutRight, aff)
  initFineFromAffine(fine, frame, zCutLeft, zCutRight, aff)

  // 原版 ω=1.84 下停机 |ω·r| < tol 等效于点态残差 |r| < 0.543·tol；取 0.5·tol 确保精度不降
  const stopRes = tol * 0.5
  let iterations = 0
  let maxRes = Infinity

  if (maxIter > 0) {
    maxRes = smoothFineCheck(fine)
    iterations = 1

    if (maxRes >= stopRes && iterations < maxIter) {
      const levels = buildMgHierarchy(fine)
      if (levels.length > 1) {
        while (iterations + 3 <= maxIter) {
          const prevRes = maxRes
          smoothFineGS(fine)
          computeFineOddRes(fine)
          restrictFromOdd(fine, levels[1])
          vCycleCoarse(levels, 1)
          prolongateAdd(levels[1], fine)
          smoothFineGS(fine)
          maxRes = smoothFineCheck(fine)
          iterations += 3
          if (maxRes < stopRes || maxRes > 0.85 * prevRes) break
        }
      }
      if (maxRes >= stopRes && iterations < maxIter) {
        iterations += relaxFineSOR(fine, 1.84, tol, maxIter - iterations)
      }
    }
  }

  const size = frame.nx * frame.nz
  const uOut = new Float32Array(size)
  const vOut = new Float32Array(size)
  const { uv } = fine
  for (let i = 0, k = 0; i < size; i++, k += 2) {
    uOut[i] = uv[k]
    vOut[i] = uv[k + 1]
  }

  const result: PlanField = {
    frame,
    u: uOut,
    v: vOut,
    iterations,
    ms: nowMs() - t0,
  }
  FIELD_META.set(result, { aff, pins: cpins })
  return result
}

function sampleFieldInto(f: PlanField, x: number, z: number, out: [number, number]): void {
  const { x0, z0, step, nx, nz } = f.frame
  const xMax = x0 + (nx - 1) * step
  const zMax = z0 + (nz - 1) * step
  const cx = x <= x0 ? x0 : x >= xMax ? xMax : x
  const cz = z <= z0 ? z0 : z >= zMax ? zMax : z
  const fx = (cx - x0) / step
  const fz = (cz - z0) / step
  const ix = nx <= 1 ? 0 : Math.min(nx - 2, Math.max(0, Math.floor(fx)))
  const iz = nz <= 1 ? 0 : Math.min(nz - 2, Math.max(0, Math.floor(fz)))
  const tx = nx <= 1 ? 0 : fx - ix
  const tz = nz <= 1 ? 0 : fz - iz
  const i00 = iz * nx + ix
  const i10 = i00 + (nx > 1 ? 1 : 0)
  const i01 = i00 + (nz > 1 ? nx : 0)
  const i11 = i01 + (nx > 1 ? 1 : 0)
  const u0 = f.u[i00] + (f.u[i10] - f.u[i00]) * tx
  const u1 = f.u[i01] + (f.u[i11] - f.u[i01]) * tx
  const v0 = f.v[i00] + (f.v[i10] - f.v[i00]) * tx
  const v1 = f.v[i01] + (f.v[i11] - f.v[i01]) * tx
  out[0] = u0 + (u1 - u0) * tz
  out[1] = v0 + (v1 - v0) * tz
}

/** 双线性插值采样位移 (u, v)；域外截断到最近边界格位移。 */
export function sampleField(f: PlanField, x: number, z: number): [number, number] {
  const out: [number, number] = [0, 0]
  sampleFieldInto(f, x, z, out)
  return out
}

const detPxp: [number, number] = [0, 0]
const detPxm: [number, number] = [0, 0]
const detPzp: [number, number] = [0, 0]
const detPzm: [number, number] = [0, 0]

function fieldDetJAt(field: PlanField, x: number, z: number, h: number): number {
  const { x0, z0, step, nx, nz } = field.frame
  const xMax = x0 + (nx - 1) * step
  const zMax = z0 + (nz - 1) * step
  const xLo = Math.max(x0, x - h)
  const xHi = Math.min(xMax, x + h)
  const zLo = Math.max(z0, z - h)
  const zHi = Math.min(zMax, z + h)
  const dx = xHi - xLo || 1
  const dz = zHi - zLo || 1

  sampleFieldInto(field, xHi, z, detPxp)
  sampleFieldInto(field, xLo, z, detPxm)
  sampleFieldInto(field, x, zHi, detPzp)
  sampleFieldInto(field, x, zLo, detPzm)

  const jxx = 1 + (detPxp[0] - detPxm[0]) / dx
  const jzx = (detPxp[1] - detPxm[1]) / dx
  const jxz = (detPzp[0] - detPzm[0]) / dz
  const jzz = 1 + (detPzp[1] - detPzm[1]) / dz
  return jxx * jzz - jxz * jzx
}

function extractOuterImageRing(field: PlanField): XZ[] {
  const { x0, z0, step, nx, nz } = field.frame
  const ring: XZ[] = []
  if (nx < 2 || nz < 2) return ring

  for (let ix = 0; ix < nx; ix++) {
    const idx = ix
    ring.push([x0 + ix * step + field.u[idx], z0 + field.v[idx]])
  }
  for (let iz = 1; iz < nz; iz++) {
    const idx = iz * nx + (nx - 1)
    ring.push([x0 + (nx - 1) * step + field.u[idx], z0 + iz * step + field.v[idx]])
  }
  for (let ix = nx - 2; ix >= 0; ix--) {
    const idx = (nz - 1) * nx + ix
    ring.push([x0 + ix * step + field.u[idx], z0 + (nz - 1) * step + field.v[idx]])
  }
  for (let iz = nz - 2; iz >= 1; iz--) {
    const idx = iz * nx
    ring.push([x0 + field.u[idx], z0 + iz * step + field.v[idx]])
  }
  return ring
}

/** 检验目标点是否落在保向离散外圈像内（有向绕数 > 0，抵抗自交与反向翻折耳片）。 */
function insideDiscreteOuterImage(outerRing: readonly XZ[], ringOrientedArea: number, tx: number, tz: number): boolean {
  if (ringWindingNumber(outerRing, tx, tz) > 0) return true
  return ringOrientedArea > 0 && distToRing(outerRing, tx, tz, 1e-4) < 1e-5
}

/** 检验目标点是否落在解析边界映射包络 T(frame) ∪ (frame ∩ pins) 内。 */
function insideAnalyticEnvelope(frame: FieldFrame, meta: FieldBoundaryMeta, tx: number, tz: number): boolean {
  const { x0, z0, step, nx, nz } = frame
  const xMax = x0 + (nx - 1) * step
  const zMax = z0 + (nz - 1) * step

  if (
    tx >= x0 - 1e-5 &&
    tx <= xMax + 1e-5 &&
    tz >= z0 - 1e-5 &&
    tz <= zMax + 1e-5 &&
    pointInCompiledPins(meta.pins, tx, tz)
  ) {
    return true
  }

  const { aff } = meta
  const det = aff.axx * aff.azz - aff.axz * aff.azx
  if (det <= 1e-12) return false
  const dx = tx - aff.bx
  const dz = tz - aff.bz
  const px = (aff.azz * dx - aff.axz * dz) / det
  const pz = (-aff.azx * dx + aff.axx * dz) / det
  return px >= x0 - 1e-5 && px <= xMax + 1e-5 && pz >= z0 - 1e-5 && pz <= zMax + 1e-5
}

/**
 * 诊断规划位移场：检查全网格最小雅可比行列式、折叠位置（det J ≤ 0）、最大锚点到位误差及落入外圈像之外的锚点。
 */
export function diagnosePlan(field: PlanField, anchors: readonly PlanAnchor[]): PlanDiagnosis {
  const { x0, z0, step, nx, nz } = field.frame
  const h = Math.min(0.5, 0.25 * step)
  let minDetJ = Infinity
  let minAt: XZ = [x0, z0]
  const folds: XZ[] = []

  // 扫描全部单元中心与内部格点
  for (let iz = 0; iz < nz - 1; iz++) {
    const cz = z0 + (iz + 0.5) * step
    for (let ix = 0; ix < nx - 1; ix++) {
      const cx = x0 + (ix + 0.5) * step
      const det = fieldDetJAt(field, cx, cz, h)
      if (det < minDetJ) {
        minDetJ = det
        minAt = [cx, cz]
      }
      if (det <= 0) folds.push([cx, cz])
    }
  }
  for (let iz = 1; iz < nz - 1; iz++) {
    const gz = z0 + iz * step
    for (let ix = 1; ix < nx - 1; ix++) {
      const gx = x0 + ix * step
      const det = fieldDetJAt(field, gx, gz, h)
      if (det < minDetJ) {
        minDetJ = det
        minAt = [gx, gz]
      }
      if (det <= 0) folds.push([gx, gz])
    }
  }

  let anchorErr = 0
  const sTmp: [number, number] = [0, 0]
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i]
    sampleFieldInto(field, a.from[0], a.from[1], sTmp)
    const err = Math.hypot(a.from[0] + sTmp[0] - a.to[0], a.from[1] + sTmp[1] - a.to[1])
    if (err > anchorErr) anchorErr = err
  }

  const outerRing = extractOuterImageRing(field)
  const meta = FIELD_META.get(field)
  const outside: string[] = []
  if (outerRing.length >= 3) {
    const area = ringArea(outerRing)
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i]
      const tx = a.to[0]
      const tz = a.to[1]
      const inDisc = insideDiscreteOuterImage(outerRing, area, tx, tz)
      const inEnv = meta ? insideAnalyticEnvelope(field.frame, meta, tx, tz) : true
      if (!inDisc || !inEnv) {
        outside.push(a.id)
      }
    }
  }

  return {
    minDetJ: Number.isFinite(minDetJ) ? minDetJ : 1,
    at: minAt,
    folds,
    anchorErr,
    outside,
  }
}
