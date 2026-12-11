// @frame plan
/**
 * 南太平洋区设备共用：轨道 / 水道采样表（CatmullRom 向心 + 累积弧长）、沿轨位姿、扫掠几何。
 * 从 rides.ts 拆出（R1b-6 收尾），过山车 / 飞艇冲浪 / 镭射战船共用；纯几何，不碰场景与材质。
 */
import * as THREE from 'three'

export type P3 = readonly [number, number, number]
/** 扫掠截面 [右 x, 上 y]（闭合截面逆时针 → 法线朝外）。 */
export type Prof = readonly (readonly [number, number])[]

/** 矩形截面（逆时针：左下 → 右下 → 右上 → 左上）。 */
export const rect = (x0: number, x1: number, y0: number, y1: number): Prof => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

export interface Track {
  readonly n: number
  readonly px: Float32Array
  readonly py: Float32Array
  readonly pz: Float32Array
  readonly s: Float32Array
  readonly len: number
  readonly closed: boolean
  /** 各控制点处弧长。 */
  readonly knots: readonly number[]
}

export const mod = (a: number, n: number): number => ((a % n) + n) % n
export const lerp = (a: number, b: number, u: number): number => a + (b - a) * u
export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))
export const smooth = (x: number): number => {
  const u = clamp01(x)
  return u * u * (3 - 2 * u)
}

/** 控制点 → 采样表（每段 per 个采样）。 */
export function makeTrack(pts: readonly P3[], closed: boolean, per: number): Track {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])), closed, 'centripetal')
  const segs = closed ? pts.length : pts.length - 1
  const n = segs * per + 1
  const px = new Float32Array(n)
  const py = new Float32Array(n)
  const pz = new Float32Array(n)
  const s = new Float32Array(n)
  const v = new THREE.Vector3()
  for (let i = 0; i < n; i++) {
    curve.getPoint(i / (n - 1), v)
    px[i] = v.x
    py[i] = v.y
    pz[i] = v.z
    if (i) s[i] = s[i - 1] + Math.hypot(px[i] - px[i - 1], py[i] - py[i - 1], pz[i] - pz[i - 1])
  }
  return { n, px, py, pz, s, len: s[n - 1], closed, knots: pts.map((_, k) => s[k * per]) }
}

/** 弧长 s 处的点（闭合轨按周长取模）。 */
export function trackAt(tr: Track, s: number, out: THREE.Vector3): THREE.Vector3 {
  const u = tr.closed ? mod(s, tr.len) : Math.min(tr.len, Math.max(0, s))
  let lo = 0
  let hi = tr.n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (tr.s[mid] <= u) lo = mid
    else hi = mid
  }
  const w = (u - tr.s[lo]) / Math.max(1e-6, tr.s[hi] - tr.s[lo])
  return out.set(lerp(tr.px[lo], tr.px[hi], w), lerp(tr.py[lo], tr.py[hi], w), lerp(tr.pz[lo], tr.pz[hi], w))
}

const TA = new THREE.Vector3()
const TB = new THREE.Vector3()
const EUL = new THREE.Euler()
/** 沿轨位姿：原点 = 轨心（s 处，沿局部 y 抬 lift），局部 +z = 前进方向，roll = 额外滚转。 */
export function trackPose(tr: Track, s: number, out: THREE.Matrix4, lift = 0, roll = 0, d = 0.7): THREE.Matrix4 {
  trackAt(tr, s - d, TA)
  trackAt(tr, s + d, TB)
  const dx = TB.x - TA.x
  const dz = TB.z - TA.z
  EUL.set(-Math.atan2(TB.y - TA.y, Math.hypot(dx, dz)), Math.atan2(dx, dz), roll, 'YXZ')
  out.makeRotationFromEuler(EUL)
  const e = out.elements
  out.setPosition((TA.x + TB.x) / 2 + e[4] * lift, (TA.y + TB.y) / 2 + e[5] * lift, (TA.z + TB.z) / 2 + e[6] * lift)
  return out
}

/** 轨道 [s0, s1] 等步长取点（含两端）。 */
export function trackPts(tr: Track, s0: number, s1: number, step: number, dy = 0): THREE.Vector3[] {
  const n = Math.max(1, Math.round(Math.abs(s1 - s0) / step))
  const out: THREE.Vector3[] = []
  for (let i = 0; i <= n; i++) {
    const v = trackAt(tr, s0 + ((s1 - s0) * i) / n, new THREE.Vector3())
    v.y += dy
    out.push(v)
  }
  return out
}

/** 水平曲率（1/m，带符号：左弯为正）：s 前后 d 米三点。 */
export function trackTurn(tr: Track, s: number, d = 2.5): number {
  trackAt(tr, s - d, TA)
  trackAt(tr, s + d, TB)
  const ax = TA.x
  const az = TA.z
  const bx = TB.x
  const bz = TB.z
  trackAt(tr, s, SV)
  const cross = (SV.x - ax) * (bz - az) - (SV.z - az) * (bx - ax)
  const a = Math.hypot(SV.x - ax, SV.z - az)
  const b = Math.hypot(bx - SV.x, bz - SV.z)
  const c = Math.hypot(bx - ax, bz - az)
  return a * b * c > 1e-9 ? (2 * cross) / (a * b * c) : 0
}

const SV = new THREE.Vector3()
const SS = new THREE.Vector3()
const SU = new THREE.Vector3()

/**
 * 沿折线扫掠截面（截面 [右 x, 上 y]，闭合截面须逆时针 → 法线朝外）；非索引平面法线。
 * 右向量水平（随坡俯仰、不随弯侧倾），bank(i) 给额外滚转。
 */
export function sweep(path: readonly THREE.Vector3[], prof: Prof, closedProf = true, closedPath = false, bank?: (i: number) => number): THREE.BufferGeometry {
  const n = path.length
  const m = prof.length
  const ring: number[][] = []
  for (let i = 0; i < n; i++) {
    const a = path[closedPath ? (i - 1 + n) % n : Math.max(0, i - 1)]
    const c = path[closedPath ? (i + 1) % n : Math.min(n - 1, i + 1)]
    SV.subVectors(c, a).normalize()
    SS.set(SV.z, 0, -SV.x).normalize()
    SU.crossVectors(SV, SS)
    const r = bank ? bank(i) : 0
    if (r) {
      SS.applyAxisAngle(SV, r)
      SU.applyAxisAngle(SV, r)
    }
    const row: number[] = []
    for (const [px, py] of prof) row.push(path[i].x + SS.x * px + SU.x * py, path[i].y + SS.y * px + SU.y * py, path[i].z + SS.z * px + SU.z * py)
    ring.push(row)
  }
  const segs = closedPath ? n : n - 1
  const edges = closedProf ? m : m - 1
  const pos = new Float32Array(segs * edges * 18)
  let o = 0
  const put = (r: number[], j: number) => {
    pos[o++] = r[j * 3]
    pos[o++] = r[j * 3 + 1]
    pos[o++] = r[j * 3 + 2]
  }
  for (let i = 0; i < segs; i++) {
    const A = ring[i]
    const B = ring[(i + 1) % n]
    for (let j = 0; j < edges; j++) {
      const j1 = (j + 1) % m
      put(A, j); put(A, j1); put(B, j1)
      put(A, j); put(B, j1); put(B, j)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}
