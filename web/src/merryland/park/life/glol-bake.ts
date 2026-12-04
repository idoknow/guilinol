/**
 * 主城桂林 OL 路人（带骨骼角色）→ 园区实例游客几何烘焙（L1 · THREE，纯同步，node 可测）。
 *
 * - 取路人克隆体当前姿势（待机），CPU 求蒙皮顶点（SkinnedMesh.getVertexPosition），落到园区人群局部系：
 *   脚底 y = 0、面朝 +z（主城 figure.glb 面朝 −z，按骨骼脚尖方向自动判，需要时绕 Y 转 180°）。
 * - 衣色在 CPU 上复刻主城 creator-ink 衣服着色器的分区规则（短袖 / 短裤 / 领口 / 凉鞋露肤、校服袖、裤侧条、
 *   常见花纹的主色块），写进固定顶点色（色码 0）：同捏脸、同穿搭，只是换成园区人群的实例化绘制。
 * - QEM 边折叠减面（simplifySoup）：只并同肢码的边（摆腿摆臂不撕裂），袖口 / 领口 / 五官轮廓加约束平面，
 *   四肢截面保住（不再被 0.1 m 级聚类格压成扁片 / 细条）。旧的顶点聚类（clusterToTarget）只留作对照。
 * - 肢码按最大权重骨骼：thigh/calf/foot/ball → 腿，upperarm/lowerarm/hand/手指 → 臂（_l/_r 分左右），
 *   关节点取 thigh / upperarm 骨骼位置；其余（含头发、五官、背包、裙子）不摆。
 * - 输出与 mesh.ts merge() 同格式：非索引 position / normal / color（线性）/ aLimb，直接用 crowdMaterial。
 */
import * as THREE from 'three'
import { LIMB_ARM_L, LIMB_ARM_R, LIMB_LEG_L, LIMB_LEG_R, LIMB_NONE, TINT_FIXED } from './guest-codes.ts'

/** 三角汤：每个角 3 位置 + 3 线性色 + 肢码 + 细网格标记（1 = 五官）。 */
export interface TriSoup {
  readonly pos: Float32Array
  readonly col: Float32Array
  readonly limb: Uint8Array
  readonly fine: Uint8Array
  readonly corners: number
}

export interface ClusterOut {
  readonly pos: Float32Array
  readonly col: Float32Array
  readonly limb: Uint8Array
  readonly tris: number
}

/** 五官网格边长 = 身体网格 × 该比例（下限 FINE_MIN_M）。 */
export const FINE_RATIO = 0.4
const FINE_MIN_M = 0.004
const CELL_MIN_M = 0.006
const CELL_MAX_M = 0.24
const GRID_OFF = 2048

function clusterIds(s: TriSoup, cell: number, fineCell: number, ids: Int32Array): number {
  const map = new Map<number, number>()
  let n = 0
  for (let c = 0; c < s.corners; c++) {
    const f = s.fine[c]
    const h = f ? fineCell : cell
    const ix = Math.min(4095, Math.max(0, Math.floor(s.pos[c * 3] / h) + GRID_OFF))
    const iy = Math.min(4095, Math.max(0, Math.floor(s.pos[c * 3 + 1] / h) + GRID_OFF))
    const iz = Math.min(4095, Math.max(0, Math.floor(s.pos[c * 3 + 2] / h) + GRID_OFF))
    const key = (((s.limb[c] * 2 + f) * 4096 + ix) * 4096 + iy) * 4096 + iz
    let id = map.get(key)
    if (id === undefined) {
      id = n++
      map.set(key, id)
    }
    ids[c] = id
  }
  return n
}

/** 同簇三角去重键（保持绕序：正反两面的薄片各留一面）。 */
function triKey(a: number, b: number, c: number, n: number): number {
  if (b < a && b < c) return (b * n + c) * n + a
  if (c < a && c < b) return (c * n + a) * n + b
  return (a * n + b) * n + c
}

/**
 * 按网格边长聚类减面。countOnly 只数三角（二分用）。
 * 同一簇三角合并时颜色按原面积加权。
 */
export function clusterSoup(s: TriSoup, cell: number, fineCell = Math.max(FINE_MIN_M, cell * FINE_RATIO)): ClusterOut {
  const ids = new Int32Array(s.corners)
  const n = clusterIds(s, cell, fineCell, ids)
  // 簇心 = 成员平均
  const sum = new Float64Array(n * 3)
  const cnt = new Uint32Array(n)
  const limbOf = new Uint8Array(n)
  for (let c = 0; c < s.corners; c++) {
    const id = ids[c]
    sum[id * 3] += s.pos[c * 3]
    sum[id * 3 + 1] += s.pos[c * 3 + 1]
    sum[id * 3 + 2] += s.pos[c * 3 + 2]
    cnt[id]++
    limbOf[id] = s.limb[c]
  }
  for (let id = 0; id < n; id++) {
    const k = 1 / cnt[id]
    sum[id * 3] *= k
    sum[id * 3 + 1] *= k
    sum[id * 3 + 2] *= k
  }
  const big = n > 131071
  const index = new Map<number | string, number>()
  const tri: number[] = []
  const acc: number[] = []
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  for (let c = 0; c + 2 < s.corners; c += 3) {
    const a = ids[c]
    const b = ids[c + 1]
    const d = ids[c + 2]
    if (a === b || b === d || a === d) continue
    const p = c * 3
    e1.set(s.pos[p + 3] - s.pos[p], s.pos[p + 4] - s.pos[p + 1], s.pos[p + 5] - s.pos[p + 2])
    e2.set(s.pos[p + 6] - s.pos[p], s.pos[p + 7] - s.pos[p + 1], s.pos[p + 8] - s.pos[p + 2])
    const area = e1.cross(e2).length() * 0.5 + 1e-9
    const key = big ? `${triKey(a, b, d, 1)},${a},${b},${d}` : triKey(a, b, d, n)
    let t = index.get(key)
    if (t === undefined) {
      t = tri.length / 3
      index.set(key, t)
      tri.push(a, b, d)
      acc.push(0, 0, 0, 0)
    }
    const r = (s.col[p] + s.col[p + 3] + s.col[p + 6]) / 3
    const g = (s.col[p + 1] + s.col[p + 4] + s.col[p + 7]) / 3
    const bl = (s.col[p + 2] + s.col[p + 5] + s.col[p + 8]) / 3
    acc[t * 4] += r * area
    acc[t * 4 + 1] += g * area
    acc[t * 4 + 2] += bl * area
    acc[t * 4 + 3] += area
  }
  const T = tri.length / 3
  const pos = new Float32Array(T * 9)
  const col = new Float32Array(T * 9)
  const limb = new Uint8Array(T * 3)
  let w = 0
  for (let t = 0; t < T; t++) {
    const a = tri[t * 3]
    const b = tri[t * 3 + 1]
    const d = tri[t * 3 + 2]
    e1.set(sum[b * 3] - sum[a * 3], sum[b * 3 + 1] - sum[a * 3 + 1], sum[b * 3 + 2] - sum[a * 3 + 2])
    e2.set(sum[d * 3] - sum[a * 3], sum[d * 3 + 1] - sum[a * 3 + 1], sum[d * 3 + 2] - sum[a * 3 + 2])
    if (e1.cross(e2).lengthSq() < 1e-12) continue
    const k = 1 / acc[t * 4 + 3]
    for (let v = 0; v < 3; v++) {
      const id = tri[t * 3 + v]
      const o = (w * 3 + v) * 3
      pos[o] = sum[id * 3]
      pos[o + 1] = sum[id * 3 + 1]
      pos[o + 2] = sum[id * 3 + 2]
      col[o] = acc[t * 4] * k
      col[o + 1] = acc[t * 4 + 1] * k
      col[o + 2] = acc[t * 4 + 2] * k
      limb[w * 3 + v] = limbOf[id]
    }
    w++
  }
  return { pos: pos.subarray(0, w * 9), col: col.subarray(0, w * 9), limb: limb.subarray(0, w * 3), tris: w }
}

/** 二分网格边长，取三角数 ≤ target 的最细一档（原汤本就不超 target 时原样不减）。 */
export function clusterToTarget(s: TriSoup, target: number): ClusterOut {
  let lo = Math.log(CELL_MIN_M)
  let hi = Math.log(CELL_MAX_M)
  let best = clusterSoup(s, CELL_MAX_M)
  const fine = clusterSoup(s, CELL_MIN_M)
  if (fine.tris <= target) return fine
  for (let it = 0; it < 14; it++) {
    const mid = (lo + hi) / 2
    const out = clusterSoup(s, Math.exp(mid))
    if (out.tris <= target) {
      best = out
      hi = mid
    } else {
      lo = mid
    }
  }
  return best
}

// ── QEM 边折叠减面（Garland–Heckbert）────────────────────────────────────
//
// 网格聚类在 0.1 m 级格子上会把前臂（直径约 0.08 m）压成扁片 / 细条，单面材质下换个角度就成线（「骨架感」）。
// 边折叠按二次误差挑最不伤形的边先并，细长的四肢保住截面、袖口 / 领口 / 五官轮廓靠约束平面守住。

/** 焊接容差（米）：三角汤按坐标 + 肢码 + 五官标记焊回拓扑。 */
const WELD_M = 1e-4
/** 开放边界 / 色缝约束平面权重（× 边长²）：袖口、领口、裤脚、五官轮廓不被吃掉。 */
const SEAM_W = 8
/** 五官面二次误差倍数（眉眼嘴最后才减）。 */
const FINE_W = 16
/** 四肢面二次误差倍数：手臂细、面积小，不加权会先被躯干抢走三角预算。 */
const LIMB_W = 2
/** 色缝判据：相邻两面线性色差（最大分量）。 */
const SEAM_COLOR_EPS = 0.02
/** 折叠后相邻面法线与原法线夹角余弦下限（防翻面 / 起皱）；卡住时放宽重跑。 */
const FLIP_COS = [0.3, -0.2] as const

type Quadric = Float64Array

function addPlane(q: Quadric, o: number, a: number, b: number, c: number, d: number, w: number): void {
  q[o] += w * a * a
  q[o + 1] += w * a * b
  q[o + 2] += w * a * c
  q[o + 3] += w * a * d
  q[o + 4] += w * b * b
  q[o + 5] += w * b * c
  q[o + 6] += w * b * d
  q[o + 7] += w * c * c
  q[o + 8] += w * c * d
  q[o + 9] += w * d * d
}

function qCost(q: readonly number[] | Float64Array, x: number, y: number, z: number): number {
  return (
    q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x +
    q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y +
    q[7] * z * z + 2 * q[8] * z + q[9]
  )
}

interface HeapEntry {
  c: number
  u: number
  v: number
  su: number
  sv: number
  x: number
  y: number
  z: number
}

class MinHeap {
  private readonly a: HeapEntry[] = []
  get size(): number {
    return this.a.length
  }
  push(e: HeapEntry): void {
    const a = this.a
    a.push(e)
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (a[p].c <= e.c) break
      a[i] = a[p]
      i = p
    }
    a[i] = e
  }
  pop(): HeapEntry | undefined {
    const a = this.a
    const top = a[0]
    const last = a.pop()
    if (a.length > 0 && last) {
      let i = 0
      const n = a.length
      for (;;) {
        const l = i * 2 + 1
        if (l >= n) break
        const r = l + 1
        const m = r < n && a[r].c < a[l].c ? r : l
        if (a[m].c >= last.c) break
        a[i] = a[m]
        i = m
      }
      a[i] = last
    }
    return top
  }
}

/**
 * QEM 边折叠减面到 ≤ target 个三角（原汤本就不超 target 时原样返回）。
 * - 只折叠同肢码、同五官标记的边：四肢摆动的关节归属不串；
 * - 开放边界与色缝（短袖 / 短裤 / 领口 / 鞋口 / 五官轮廓）加垂直约束平面；
 * - 面色按面保留（被折叠掉的面整面消失，不混色）。
 * 输出与 clusterSoup 同格式。
 */
export function simplifySoup(s: TriSoup, target: number): ClusterOut {
  // 焊接
  const inv = 1 / WELD_M
  const vmap = new Map<string, number>()
  const vp: number[] = []
  const vl: number[] = []
  const vf: number[] = []
  const cv = new Int32Array(s.corners)
  for (let c = 0; c < s.corners; c++) {
    const x = s.pos[c * 3]
    const y = s.pos[c * 3 + 1]
    const z = s.pos[c * 3 + 2]
    const key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)},${s.limb[c]},${s.fine[c]}`
    let id = vmap.get(key)
    if (id === undefined) {
      id = vl.length
      vmap.set(key, id)
      vp.push(x, y, z)
      vl.push(s.limb[c])
      vf.push(s.fine[c])
    }
    cv[c] = id
  }
  const nV = vl.length
  const pos = new Float64Array(vp)
  // 面（同绕序重复面去重，后画的颜色胜出——同深度时 three 默认 LessEqual 后画覆盖）
  const fmap = new Map<string, number>()
  const fv: number[] = []
  const fc: number[] = []
  const ff: number[] = []
  for (let c = 0; c + 2 < s.corners; c += 3) {
    let a = cv[c]
    let b = cv[c + 1]
    let d = cv[c + 2]
    if (a === b || b === d || a === d) continue
    if (b < a && b < d) [a, b, d] = [b, d, a]
    else if (d < a && d < b) [a, b, d] = [d, a, b]
    const key = `${a},${b},${d}`
    const r = (s.col[c * 3] + s.col[c * 3 + 3] + s.col[c * 3 + 6]) / 3
    const g = (s.col[c * 3 + 1] + s.col[c * 3 + 4] + s.col[c * 3 + 7]) / 3
    const bl = (s.col[c * 3 + 2] + s.col[c * 3 + 5] + s.col[c * 3 + 8]) / 3
    const at = fmap.get(key)
    if (at !== undefined) {
      fc[at * 3] = r
      fc[at * 3 + 1] = g
      fc[at * 3 + 2] = bl
      continue
    }
    fmap.set(key, ff.length)
    fv.push(a, b, d)
    fc.push(r, g, bl)
    ff.push(s.fine[c])
  }
  const nF = ff.length
  if (nF <= target) return emitFaces(pos, vl, fv, fc, new Uint8Array(nF).fill(1))

  const fAlive = new Uint8Array(nF).fill(1)
  const vAlive = new Uint8Array(nV).fill(1)
  const stamp = new Int32Array(nV)
  const vFaces: number[][] = Array.from({ length: nV }, () => [])
  const Q: Quadric = new Float64Array(nV * 10)
  const fn = new Float64Array(nF * 3)
  for (let f = 0; f < nF; f++) {
    const a = fv[f * 3]
    const b = fv[f * 3 + 1]
    const d = fv[f * 3 + 2]
    vFaces[a].push(f)
    vFaces[b].push(f)
    vFaces[d].push(f)
    const e1x = pos[b * 3] - pos[a * 3]
    const e1y = pos[b * 3 + 1] - pos[a * 3 + 1]
    const e1z = pos[b * 3 + 2] - pos[a * 3 + 2]
    const e2x = pos[d * 3] - pos[a * 3]
    const e2y = pos[d * 3 + 1] - pos[a * 3 + 1]
    const e2z = pos[d * 3 + 2] - pos[a * 3 + 2]
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-14) continue
    nx /= len
    ny /= len
    nz /= len
    fn[f * 3] = nx
    fn[f * 3 + 1] = ny
    fn[f * 3 + 2] = nz
    const dd = -(nx * pos[a * 3] + ny * pos[a * 3 + 1] + nz * pos[a * 3 + 2])
    const w = 0.5 * len * (ff[f] ? FINE_W : vl[a] !== LIMB_NONE && vl[a] === vl[b] && vl[a] === vl[d] ? LIMB_W : 1)
    for (const v of [a, b, d]) addPlane(Q, v * 10, nx, ny, nz, dd, w)
  }
  // 边 → 相邻面；开放边界 / 色缝加约束平面
  const edges = new Map<number, number[]>()
  for (let f = 0; f < nF; f++) {
    for (let k = 0; k < 3; k++) {
      const a = fv[f * 3 + k]
      const b = fv[f * 3 + ((k + 1) % 3)]
      const key = a < b ? a * nV + b : b * nV + a
      let l = edges.get(key)
      if (!l) edges.set(key, (l = []))
      l.push(f)
    }
  }
  for (const [key, l] of edges) {
    let seam = l.length === 1
    for (let i = 1; i < l.length && !seam; i++) {
      for (let k = 0; k < 3; k++) if (Math.abs(fc[l[i] * 3 + k] - fc[l[0] * 3 + k]) > SEAM_COLOR_EPS) seam = true
    }
    if (!seam) continue
    const a = Math.floor(key / nV)
    const b = key - a * nV
    const ex = pos[b * 3] - pos[a * 3]
    const ey = pos[b * 3 + 1] - pos[a * 3 + 1]
    const ez = pos[b * 3 + 2] - pos[a * 3 + 2]
    const el2 = ex * ex + ey * ey + ez * ez
    for (const f of l) {
      let mx = ey * fn[f * 3 + 2] - ez * fn[f * 3 + 1]
      let my = ez * fn[f * 3] - ex * fn[f * 3 + 2]
      let mz = ex * fn[f * 3 + 1] - ey * fn[f * 3]
      const ml = Math.hypot(mx, my, mz)
      if (ml < 1e-14) continue
      mx /= ml
      my /= ml
      mz /= ml
      const dd = -(mx * pos[a * 3] + my * pos[a * 3 + 1] + mz * pos[a * 3 + 2])
      const w = SEAM_W * el2 * (ff[f] ? FINE_W : 1)
      addPlane(Q, a * 10, mx, my, mz, dd, w)
      addPlane(Q, b * 10, mx, my, mz, dd, w)
    }
  }

  const q = new Float64Array(10)
  const evalEdge = (u: number, v: number): HeapEntry => {
    for (let k = 0; k < 10; k++) q[k] = Q[u * 10 + k] + Q[v * 10 + k]
    const ux = pos[u * 3]
    const uy = pos[u * 3 + 1]
    const uz = pos[u * 3 + 2]
    const wx = pos[v * 3]
    const wy = pos[v * 3 + 1]
    const wz = pos[v * 3 + 2]
    const mx = (ux + wx) / 2
    const my = (uy + wy) / 2
    const mz = (uz + wz) / 2
    const len2 = (ux - wx) ** 2 + (uy - wy) ** 2 + (uz - wz) ** 2
    let bx = mx
    let by = my
    let bz = mz
    let best = Infinity
    // 最优点：解 A x = −b
    const a00 = q[0], a01 = q[1], a02 = q[2], a11 = q[4], a12 = q[5], a22 = q[7]
    const c00 = a11 * a22 - a12 * a12
    const c01 = a02 * a12 - a01 * a22
    const c02 = a01 * a12 - a02 * a11
    const det = a00 * c00 + a01 * c01 + a02 * c02
    const tr = a00 + a11 + a22
    if (Math.abs(det) > 1e-9 * tr * tr * tr && tr > 0) {
      const c11 = a00 * a22 - a02 * a02
      const c12 = a01 * a02 - a00 * a12
      const c22 = a00 * a11 - a01 * a01
      const k = -1 / det
      const x = k * (c00 * q[3] + c01 * q[6] + c02 * q[8])
      const y = k * (c01 * q[3] + c11 * q[6] + c12 * q[8])
      const z = k * (c02 * q[3] + c12 * q[6] + c22 * q[8])
      // 病态解（离边中点过远）不用，防尖刺
      if ((x - mx) ** 2 + (y - my) ** 2 + (z - mz) ** 2 <= len2) {
        best = qCost(q, x, y, z)
        bx = x
        by = y
        bz = z
      }
    }
    for (const [x, y, z] of [[mx, my, mz], [ux, uy, uz], [wx, wy, wz]] as const) {
      const c = qCost(q, x, y, z)
      if (c < best) {
        best = c
        bx = x
        by = y
        bz = z
      }
    }
    // 平面区代价≈0：短边先并，三角形更匀
    return { c: Math.max(0, best) + 1e-9 * len2, u, v, su: stamp[u], sv: stamp[v], x: bx, y: by, z: bz }
  }

  const tag = new Int32Array(nV)
  const tag2 = new Int32Array(nV)
  let epoch = 0
  const liveFaces = (v: number): number[] => {
    const l = vFaces[v]
    let w = 0
    for (let i = 0; i < l.length; i++) if (fAlive[l[i]]) l[w++] = l[i]
    l.length = w
    return l
  }
  const hasV = (f: number, v: number) => fv[f * 3] === v || fv[f * 3 + 1] === v || fv[f * 3 + 2] === v
  const flipOk = (f: number, moved: number, x: number, y: number, z: number, minCos: number): boolean => {
    const p = [0, 0, 0, 0, 0, 0, 0, 0, 0]
    for (let k = 0; k < 3; k++) {
      const v = fv[f * 3 + k]
      if (v === moved) {
        p[k * 3] = x
        p[k * 3 + 1] = y
        p[k * 3 + 2] = z
      } else {
        p[k * 3] = pos[v * 3]
        p[k * 3 + 1] = pos[v * 3 + 1]
        p[k * 3 + 2] = pos[v * 3 + 2]
      }
    }
    const e1x = p[3] - p[0], e1y = p[4] - p[1], e1z = p[5] - p[2]
    const e2x = p[6] - p[0], e2y = p[7] - p[1], e2z = p[8] - p[2]
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-12) return false
    return (nx * fn[f * 3] + ny * fn[f * 3 + 1] + nz * fn[f * 3 + 2]) / len >= minCos
  }

  let live = nF
  const pushNeighbors = (heap: MinHeap, u: number) => {
    epoch++
    for (const f of liveFaces(u)) {
      for (let k = 0; k < 3; k++) {
        const w = fv[f * 3 + k]
        if (w === u || tag[w] === epoch) continue
        tag[w] = epoch
        if (vAlive[w] && vl[w] === vl[u] && vf[w] === vf[u]) heap.push(evalEdge(u, w))
      }
    }
  }

  for (const minCos of FLIP_COS) {
    if (live <= target) break
    const heap = new MinHeap()
    for (const key of edges.keys()) {
      const a = Math.floor(key / nV)
      const b = key - a * nV
      if (vAlive[a] && vAlive[b] && vl[a] === vl[b] && vf[a] === vf[b]) heap.push(evalEdge(a, b))
    }
    edges.clear()
    while (live > target && heap.size > 0) {
      const e = heap.pop()!
      const { u, v } = e
      if (!vAlive[u] || !vAlive[v] || stamp[u] !== e.su || stamp[v] !== e.sv) continue
      const fu = liveFaces(u)
      const fw = liveFaces(v)
      // 拓扑：公共邻点数须等于公共面数（流形条件，防折出鳍片 / 重面）
      let shared = 0
      epoch++
      for (const f of fu) {
        if (hasV(f, v)) shared++
        for (let k = 0; k < 3; k++) tag[fv[f * 3 + k]] = epoch
      }
      if (shared === 0) continue
      let common = 0
      for (const f of fw) {
        for (let k = 0; k < 3; k++) {
          const w = fv[f * 3 + k]
          if (w !== u && w !== v && tag[w] === epoch && tag2[w] !== epoch) {
            tag2[w] = epoch
            common++
          }
        }
      }
      if (common !== shared) continue
      let ok = true
      for (const f of fu) if (!hasV(f, v) && !flipOk(f, u, e.x, e.y, e.z, minCos)) { ok = false; break }
      if (ok) for (const f of fw) if (!hasV(f, u) && !flipOk(f, v, e.x, e.y, e.z, minCos)) { ok = false; break }
      if (!ok) continue
      // 折叠 v → u
      pos[u * 3] = e.x
      pos[u * 3 + 1] = e.y
      pos[u * 3 + 2] = e.z
      for (let k = 0; k < 10; k++) Q[u * 10 + k] += Q[v * 10 + k]
      vAlive[v] = 0
      stamp[u]++
      stamp[v]++
      for (const f of fw) {
        if (hasV(f, u)) {
          fAlive[f] = 0
          live--
          continue
        }
        for (let k = 0; k < 3; k++) if (fv[f * 3 + k] === v) fv[f * 3 + k] = u
        fu.push(f)
      }
      vFaces[v] = []
      liveFaces(u)
      // 保留面法线跟着更新（下一次翻面判据以当前形为准）
      for (const f of vFaces[u]) {
        const a = fv[f * 3], b = fv[f * 3 + 1], d = fv[f * 3 + 2]
        const e1x = pos[b * 3] - pos[a * 3], e1y = pos[b * 3 + 1] - pos[a * 3 + 1], e1z = pos[b * 3 + 2] - pos[a * 3 + 2]
        const e2x = pos[d * 3] - pos[a * 3], e2y = pos[d * 3 + 1] - pos[a * 3 + 1], e2z = pos[d * 3 + 2] - pos[a * 3 + 2]
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x
        const len = Math.hypot(nx, ny, nz)
        if (len > 1e-14) {
          fn[f * 3] = nx / len
          fn[f * 3 + 1] = ny / len
          fn[f * 3 + 2] = nz / len
        }
      }
      pushNeighbors(heap, u)
    }
    // 下一轮（放宽翻面判据）重建候选边
    if (live > target) {
      for (let f = 0; f < nF; f++) {
        if (!fAlive[f]) continue
        for (let k = 0; k < 3; k++) {
          const a = fv[f * 3 + k]
          const b = fv[f * 3 + ((k + 1) % 3)]
          edges.set(a < b ? a * nV + b : b * nV + a, [])
        }
      }
    }
  }
  return emitFaces(pos, vl, fv, fc, fAlive)
}

function emitFaces(pos: Float64Array, vl: readonly number[], fv: readonly number[], fc: readonly number[], alive: Uint8Array): ClusterOut {
  const T = alive.length
  const out = new Float32Array(T * 9)
  const col = new Float32Array(T * 9)
  const limb = new Uint8Array(T * 3)
  let w = 0
  for (let f = 0; f < T; f++) {
    if (!alive[f]) continue
    const a = fv[f * 3], b = fv[f * 3 + 1], d = fv[f * 3 + 2]
    const e1x = pos[b * 3] - pos[a * 3], e1y = pos[b * 3 + 1] - pos[a * 3 + 1], e1z = pos[b * 3 + 2] - pos[a * 3 + 2]
    const e2x = pos[d * 3] - pos[a * 3], e2y = pos[d * 3 + 1] - pos[a * 3 + 1], e2z = pos[d * 3 + 2] - pos[a * 3 + 2]
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x
    if (cx * cx + cy * cy + cz * cz < 1e-12) continue
    for (let k = 0; k < 3; k++) {
      const v = fv[f * 3 + k]
      const o = (w * 3 + k) * 3
      out[o] = pos[v * 3]
      out[o + 1] = pos[v * 3 + 1]
      out[o + 2] = pos[v * 3 + 2]
      col[o] = fc[f * 3]
      col[o + 1] = fc[f * 3 + 1]
      col[o + 2] = fc[f * 3 + 2]
      limb[w * 3 + k] = vl[v]
    }
    w++
  }
  return { pos: out.subarray(0, w * 9), col: col.subarray(0, w * 9), limb: limb.subarray(0, w * 3), tris: w }
}

/** 关节点（园区人群局部系）。 */
export interface LimbPivots {
  readonly [limb: number]: readonly [number, number, number]
}

/** 聚类结果 → 与 mesh.ts merge() 同格式的非索引几何（色码全 0，平直法线）。 */
export function soupGeometry(c: ClusterOut, pivots: LimbPivots): THREE.BufferGeometry {
  const n = c.tris * 3
  const normal = new Float32Array(n * 3)
  const aLimb = new Float32Array(n * 4)
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  for (let t = 0; t < c.tris; t++) {
    const p = t * 9
    e1.set(c.pos[p + 3] - c.pos[p], c.pos[p + 4] - c.pos[p + 1], c.pos[p + 5] - c.pos[p + 2])
    e2.set(c.pos[p + 6] - c.pos[p], c.pos[p + 7] - c.pos[p + 1], c.pos[p + 8] - c.pos[p + 2])
    e1.cross(e2).normalize()
    for (let v = 0; v < 3; v++) {
      const q = t * 3 + v
      normal[q * 3] = e1.x
      normal[q * 3 + 1] = e1.y
      normal[q * 3 + 2] = e1.z
      const limb = c.limb[q]
      const pv = pivots[limb] ?? [0, 0, 0]
      aLimb[q * 4] = pv[0]
      aLimb[q * 4 + 1] = pv[1]
      aLimb[q * 4 + 2] = pv[2]
      aLimb[q * 4 + 3] = TINT_FIXED + 10 * (limb === LIMB_NONE || pivots[limb] ? limb : LIMB_NONE)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(c.pos), 3))
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c.col), 3))
  g.setAttribute('aLimb', new THREE.BufferAttribute(aLimb, 4))
  g.computeBoundingSphere()
  return g
}

// ── 从主城角色取三角汤 ───────────────────────────────────────────────────

/** 描边外壳 / 笑脸（待机不显示）等不进烘焙。 */
const SKIP_MESH = new Set(['creator-body-outline', 'creator-outline', 'laugh-face'])
const NO_SWING_MESH = new Set(['creator-skirt'])
const FACE_MESH = new Set(['rest-face'])
const FACE_PUSH_M = 0.004

/** 骨骼名 → 肢码（主城 66 骨 UE 命名：thigh_l / calf_r / upperarm_l / index_01_r …）。 */
export function limbOfBone(name: string): number {
  const side = name.endsWith('_l') ? 'l' : name.endsWith('_r') ? 'r' : ''
  if (!side) return LIMB_NONE
  if (/^(thigh|calf|foot|ball)/.test(name)) return side === 'r' ? LIMB_LEG_R : LIMB_LEG_L
  if (/^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)/.test(name)) return side === 'r' ? LIMB_ARM_R : LIMB_ARM_L
  return LIMB_NONE
}

interface ClothUniforms {
  sleeve?: { value: number }
  shortHem?: { value: number }
  sandal?: { value: number }
  schoolTop?: { value: number }
  schoolBlue?: { value: THREE.Color }
  skinTone?: { value: THREE.Color }
  pattern?: { value: number }
  legStripe?: { value: number }
  patA?: { value: THREE.Color }
  patB?: { value: THREE.Color }
}

const LEG_STRIPE = new THREE.Color(0.93, 0.93, 0.9)

/** 复刻 creator-ink 衣服着色器的露肤 / 主色块规则（rest = 绑定姿势坐标，zone = 面分区）。out 为输入底色、就地改写。 */
export function clothColor(out: THREE.Color, zone: number, rx: number, ry: number, rz: number, u: ClothUniforms): THREE.Color {
  const x = Math.abs(rx)
  const sleeve = u.sleeve?.value ?? 1
  const shortHem = u.shortHem?.value ?? 0
  const skin = u.skinTone?.value
  const pat = Math.round(u.pattern?.value ?? 0)
  const front = rz > 0 && x < 0.2
  if ((u.schoolTop?.value ?? 0) > 0.5 && zone === 1 && (x > 0.19 || ry > 1.37) && u.schoolBlue) out.copy(u.schoolBlue.value)
  if (pat > 0 && zone === 1) {
    if (pat === 2 && u.patB) out.lerp(u.patB.value, 0.18)
    if ((pat === 1 || pat === 2) && front && ry < 1.4 && u.patA) {
      if (x < 0.05) out.copy(u.patA.value)
      else if (x < 0.062) out.multiplyScalar(0.78)
    }
    if (pat === 3 && u.patA && ((x > 0.2 && ry > 1.475) || (front && x < 0.006))) out.copy(u.patA.value)
    if (pat === 4 && u.patA && ((ry > 1.31 && x < 0.34) || (front && x < 0.007))) out.copy(u.patA.value)
    if (pat === 5 && front && x < 0.105 && ry > 1.0 && ry < 1.13) out.multiplyScalar(ry > 1.118 ? 0.7 : 0.88)
    if (pat === 6 && u.patB) {
      const arm = x > 0.2
      if ((!arm && (ry < 0.968 || (x < 0.085 && ry > 1.445))) || (arm && x > 0.705)) out.copy(u.patB.value).multiplyScalar(0.95)
    }
  }
  if ((u.legStripe?.value ?? 0) > 0.5 && zone === 2 && x > 0.15 && Math.abs(rz + 0.014) < 0.022) out.copy(LEG_STRIPE)
  const neck = sleeve < 0.2 && rz > -0.015 && ry > 1.365 + 0.102 * Math.pow(Math.min(1, x / 0.074), 2)
  if (skin && ((zone === 1 && (x > sleeve || neck)) || (zone === 2 && ry < shortHem))) out.copy(skin)
  if (skin && zone === 3 && (u.sandal?.value ?? 0) > 0.5 && ry > 0.026) {
    const strap = Math.abs(rz - 0.1 + Math.abs(x - 0.092) * 0.7)
    if (strap < 0.013) out.setRGB(0.13, 0.12, 0.1)
    else out.copy(skin)
  }
  return out
}

export interface GlolBakeSource {
  readonly soup: TriSoup
  readonly pivots: LimbPivots
  /** 原模型朝向：+1 = 面朝 +z，−1 = 面朝 −z（已在汤里转正）。 */
  readonly facing: 1 | -1
  /** 上衣 / 裤子区按面积平均的线性色（中圈色块用）。 */
  readonly shirt: readonly [number, number, number]
  readonly pants: readonly [number, number, number]
  /** 头顶高（米）。 */
  readonly top: number
  /** 逐网格统计（调试 / 验收用）。 */
  readonly parts: readonly { name: string; tris: number }[]
}

function facingOf(bonePos: ReadonlyMap<string, THREE.Vector3>): 1 | -1 {
  let fwd = 0
  for (const s of ['l', 'r']) {
    const foot = bonePos.get(`foot_${s}`)
    const ball = bonePos.get(`ball_${s}`)
    if (foot && ball) fwd += ball.z - foot.z
  }
  return fwd < 0 ? -1 : 1
}

/** 主城角色朝向（脚尖 ball 在脚踝 foot 前方）：+1 = 面朝 +z，−1 = 面朝 −z。坐标系 = root 父节点系，调用前须 updateMatrixWorld。 */
export function glolFacing(root: THREE.Object3D): 1 | -1 {
  const toLocal = new THREE.Matrix4()
  if (root.parent) toLocal.copy(root.parent.matrixWorld).invert()
  const bonePos = new Map<string, THREE.Vector3>()
  root.traverse(o => {
    if ((o as THREE.Bone).isBone && /^(foot|ball)_[lr]$/.test(o.name)) {
      bonePos.set(o.name, new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(toLocal))
    }
  })
  return facingOf(bonePos)
}

function materialAt(mesh: THREE.Mesh, triStart: number): THREE.Material | undefined {
  const m = mesh.material
  if (!Array.isArray(m)) return m
  for (const g of mesh.geometry.groups) {
    if (triStart >= g.start && triStart < g.start + g.count) return m[g.materialIndex ?? 0]
  }
  return m[0]
}

function boneAncestor(obj: THREE.Object3D): THREE.Bone | null {
  for (let p = obj.parent; p; p = p.parent) if ((p as THREE.Bone).isBone) return p as THREE.Bone
  return null
}

/**
 * 主城角色当前姿势 → 三角汤（坐标系 = root 的父节点系；root 应在原点、无旋转——路人克隆体即如此）。
 * 调用前须已推进动画（mixer.update）并 root.updateMatrixWorld(true)。
 */
export function soupFromCharacter(root: THREE.Object3D): GlolBakeSource {
  const toLocal = new THREE.Matrix4()
  if (root.parent) toLocal.copy(root.parent.matrixWorld).invert()
  const v = new THREE.Vector3()
  const bonePos = new Map<string, THREE.Vector3>()
  root.traverse(o => {
    if ((o as THREE.Bone).isBone) bonePos.set(o.name, new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(toLocal))
  })
  const facing = facingOf(bonePos)
  const flip = (p: THREE.Vector3) => (facing < 0 ? p.set(-p.x, p.y, -p.z) : p)
  const headBone = bonePos.get('head')
  const head = headBone ? flip(headBone.clone()) : null

  const pos: number[] = []
  const col: number[] = []
  const limb: number[] = []
  const fine: number[] = []
  const parts: { name: string; tris: number }[] = []
  const shirt = [0, 0, 0, 0]
  const pants = [0, 0, 0, 0]
  const base = new THREE.Color()
  const vc = new THREE.Color()
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  const meshes: THREE.Mesh[] = []
  root.traverseVisible(o => {
    if ((o as THREE.Mesh).isMesh && !SKIP_MESH.has(o.name)) meshes.push(o as THREE.Mesh)
  })
  for (const mesh of meshes) {
    const geo = mesh.geometry
    const P = geo.getAttribute('position')
    if (!P) continue
    const C = geo.getAttribute('color')
    const Z = geo.getAttribute('clothZone')
    const SI = geo.getAttribute('skinIndex')
    const SW = geo.getAttribute('skinWeight')
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh && !!SI && !!SW
    const bones = skinned ? (mesh as THREE.SkinnedMesh).skeleton.bones : []
    const rigidLimb = NO_SWING_MESH.has(mesh.name) ? LIMB_NONE : limbOfBone(boneAncestor(mesh)?.name ?? '')
    const isFace = FACE_MESH.has(mesh.name) ? 1 : 0
    // 逐顶点：落位 + 肢码
    const vp = new Float32Array(P.count * 3)
    const vl = new Uint8Array(P.count)
    for (let i = 0; i < P.count; i++) {
      mesh.getVertexPosition(i, v)
      v.applyMatrix4(mesh.matrixWorld).applyMatrix4(toLocal)
      flip(v)
      // 五官贴脸只差几毫米：减面后头皮簇心会内收，五官沿头心外推 4 mm，免得陷进脸里。
      if (isFace && head) v.sub(head).setLength(v.length() + FACE_PUSH_M).add(head)
      vp[i * 3] = v.x
      vp[i * 3 + 1] = v.y
      vp[i * 3 + 2] = v.z
      if (skinned && !NO_SWING_MESH.has(mesh.name)) {
        let best = 0
        let bw = -1
        for (let k = 0; k < 4; k++) {
          const wk = SW.getComponent(i, k)
          if (wk > bw) {
            bw = wk
            best = SI.getComponent(i, k)
          }
        }
        vl[i] = limbOfBone(bones[best]?.name ?? '')
      } else {
        vl[i] = rigidLimb
      }
    }
    const idx = geo.getIndex()
    const triCount = (idx ? idx.count : P.count) / 3
    const start = geo.drawRange.start
    const end = Math.min(triCount * 3, geo.drawRange.count === Infinity ? triCount * 3 : start + geo.drawRange.count)
    let kept = 0
    for (let c = start; c + 2 < end; c += 3) {
      const mat = materialAt(mesh, c) as (THREE.Material & { color?: THREE.Color; map?: THREE.Texture | null }) | undefined
      if (!mat || !mat.visible || mat.side === THREE.BackSide) continue
      const i0 = idx ? idx.getX(c) : c
      const i1 = idx ? idx.getX(c + 1) : c + 1
      const i2 = idx ? idx.getX(c + 2) : c + 2
      // 底色 = 材质色 × 顶点色（三角均值）
      base.set(1, 1, 1)
      if (mat.color) base.copy(mat.color)
      if (C) {
        vc.setRGB(
          (C.getX(i0) + C.getX(i1) + C.getX(i2)) / 3,
          (C.getY(i0) + C.getY(i1) + C.getY(i2)) / 3,
          (C.getZ(i0) + C.getZ(i1) + C.getZ(i2)) / 3,
        )
        base.multiply(vc)
      }
      const clothing = (mat.userData as { clothing?: ClothUniforms }).clothing
      let zone = -1
      if (Z) {
        zone = Math.round(Z.getX(i2)) // flat 插值取三角最后一个顶点（WebGL2 provoking vertex）
        if (clothing) {
          const rx = (P.getX(i0) + P.getX(i1) + P.getX(i2)) / 3
          const ry = (P.getY(i0) + P.getY(i1) + P.getY(i2)) / 3
          const rz = (P.getZ(i0) + P.getZ(i1) + P.getZ(i2)) / 3
          clothColor(base, zone, rx, ry, rz, clothing)
        }
      }
      for (const i of [i0, i1, i2]) {
        pos.push(vp[i * 3], vp[i * 3 + 1], vp[i * 3 + 2])
        col.push(base.r, base.g, base.b)
        limb.push(vl[i])
        fine.push(isFace)
      }
      if (zone === 1 || zone === 2) {
        e1.set(vp[i1 * 3] - vp[i0 * 3], vp[i1 * 3 + 1] - vp[i0 * 3 + 1], vp[i1 * 3 + 2] - vp[i0 * 3 + 2])
        e2.set(vp[i2 * 3] - vp[i0 * 3], vp[i2 * 3 + 1] - vp[i0 * 3 + 1], vp[i2 * 3 + 2] - vp[i0 * 3 + 2])
        const a = e1.cross(e2).length()
        const accum = zone === 1 ? shirt : pants
        accum[0] += base.r * a
        accum[1] += base.g * a
        accum[2] += base.b * a
        accum[3] += a
      }
      kept++
    }
    parts.push({ name: mesh.name || mesh.parent?.name || '?', tris: kept })
  }
  const pivots: Record<number, readonly [number, number, number]> = {}
  const pv = (limbCode: number, bone: string) => {
    const p = bonePos.get(bone)
    if (p) {
      const q = flip(p.clone())
      pivots[limbCode] = [q.x, q.y, q.z]
    }
  }
  pv(LIMB_LEG_R, 'thigh_r')
  pv(LIMB_LEG_L, 'thigh_l')
  pv(LIMB_ARM_R, 'upperarm_r')
  pv(LIMB_ARM_L, 'upperarm_l')
  let top = 0
  for (let i = 1; i < pos.length; i += 3) top = Math.max(top, pos[i])
  const mean = (a: number[]): [number, number, number] => (a[3] > 0 ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]] : [0.5, 0.5, 0.5])
  return {
    soup: {
      pos: new Float32Array(pos),
      col: new Float32Array(col),
      limb: new Uint8Array(limb),
      fine: new Uint8Array(fine),
      corners: limb.length,
    },
    pivots,
    facing,
    shirt: mean(shirt),
    pants: mean(pants),
    top,
    parts,
  }
}

export interface GlolBaked {
  readonly geometry: THREE.BufferGeometry
  readonly tris: number
  readonly srcTris: number
  readonly facing: 1 | -1
  readonly shirt: readonly [number, number, number]
  readonly pants: readonly [number, number, number]
  readonly top: number
  readonly parts: readonly { name: string; tris: number }[]
}

/** 主城路人克隆体（已摆好待机姿势）→ 园区实例游客几何。 */
export function bakeGlolFigure(root: THREE.Object3D, targetTris: number): GlolBaked {
  return bakeGlolFigureTiers(root, [targetTris])[0]
}

/** 同一克隆体按多个目标三角数各烘一份（蒙皮取汤只做一次）；返回顺序同 targets。 */
export function bakeGlolFigureTiers(root: THREE.Object3D, targets: readonly number[]): GlolBaked[] {
  const src = soupFromCharacter(root)
  return targets.map(target => {
    const out = simplifySoup(src.soup, target)
    return {
      geometry: soupGeometry(out, src.pivots),
      tris: out.tris,
      srcTris: src.soup.corners / 3,
      facing: src.facing,
      shirt: src.shirt,
      pants: src.pants,
      top: src.top,
      parts: src.parts,
    }
  })
}

/** 外观 → 模板：同年龄档里按外观散列挑（儿童用学生模板缩小）；该档没有模板时全体里挑。 */
export function templateOfLook(lookAge: number, look: number, ages: readonly number[]): number {
  if (ages.length === 0) return -1
  const want = lookAge === 4 ? 0 : lookAge
  let n = 0
  for (const a of ages) if (a === want) n++
  const h = (Math.imul(look + 0x2b, 0x9e3779b1) >>> 0) >>> 8
  if (n === 0) return h % ages.length
  let k = h % n
  for (let t = 0; t < ages.length; t++) if (ages[t] === want && k-- === 0) return t
  return 0
}
