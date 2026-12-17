/**
 * 光路：在 xz 平面上追一束光，碰到镜石反射、穿过彩幔染色、照到灯芯停下、撞到石柱或洞壁熄灭。
 * 方向只有 45° 的倍数（镜石按 22.5° 一档转），所以每条路线都能在纸上画出来。
 * 高度：每个节点（光台、镜石、灯芯）在自己脚下地面 + BEAM_H，两节点之间按直线连，越过边石坝也不会擦地。
 * 撞墙用传进来的场函数（体素场或解析场）在 3D 线段上步进判定。纯逻辑，不引 three。
 */
import {floorY} from '../cave/field'
import {
  BEAM_H,
  FILTERS,
  MIRROR_HALF,
  MIRRORS,
  PILLARS,
  SOURCE,
  TARGETS,
  type BeamColor,
  type FilterDef,
  type Vec2,
} from '../cave/layout'

export type Field = (x: number, y: number, z: number) => number
export type P3 = [number, number, number]

export interface BeamSeg {
  a: P3
  b: P3
  color: BeamColor
}

export type BeamEnd = 'wall' | 'pillar' | 'target' | 'source' | 'open'

export interface Trace {
  segs: BeamSeg[]
  /** 照到的灯芯与到达时的颜色（一束光最多一个） */
  hit: {target: string; color: BeamColor} | null
  /** 依次反射过的镜石 id */
  via: string[]
  end: BeamEnd
}

const STEP_RAD = Math.PI / 8
const MAX_BOUNCE = 12
const MAX_RANGE = 70
/** 光束和镜面夹角太小（|d·n| 小于它）就当擦边而过 */
const GRAZE = 0.1
const SOURCE_R = 0.45

export function mirrorNormal(step: number): Vec2 {
  const a = (((step % 8) + 8) % 8) * STEP_RAD
  return [Math.cos(a), Math.sin(a)]
}

export function reflect(d: Vec2, n: Vec2): Vec2 {
  const k = 2 * (d[0] * n[0] + d[1] * n[1])
  const x = d[0] - k * n[0],
    z = d[1] - k * n[1]
  // 吸附回 45° 网格，免得浮点误差一路累积
  const l = Math.hypot(x, z)
  return [Math.round((x / l) * 1e6) / 1e6, Math.round((z / l) * 1e6) / 1e6]
}

/** 射线与线段 a–b：返回射线参数 s（未命中 null） */
function raySeg(o: Vec2, d: Vec2, a: Vec2, b: Vec2): number | null {
  const ex = b[0] - a[0],
    ez = b[1] - a[1]
  const den = d[0] * ez - d[1] * ex
  if (Math.abs(den) < 1e-9) return null
  const ax = a[0] - o[0],
    az = a[1] - o[1]
  const s = (ax * ez - az * ex) / den
  const u = (ax * d[1] - az * d[0]) / den
  if (s <= 1e-4 || u < 0 || u > 1) return null
  return s
}

/** 射线与圆：返回进入点的 s（未命中 null） */
function rayCircle(o: Vec2, d: Vec2, c: Vec2, r: number): number | null {
  const ox = o[0] - c[0],
    oz = o[1] - c[1]
  const b = ox * d[0] + oz * d[1]
  const cc = ox * ox + oz * oz - r * r
  const disc = b * b - cc
  if (disc < 0) return null
  const s = -b - Math.sqrt(disc)
  return s > 1e-4 ? s : null
}

export const nodeY = (p: Vec2): number => floorY(p[0], p[1]) + BEAM_H

/** 3D 线段 a→b 上第一次进入岩石的位置（比例 0–1），没撞返回 null。起点 0.35 m 内不判，免得节点贴墙误判 */
export function marchWall(a: P3, b: P3, field: Field): number | null {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2]
  const len = Math.hypot(dx, dy, dz)
  if (len < 1e-6) return null
  let t = Math.min(0.35, len)
  let prev = t
  while (t < len) {
    const f = field(a[0] + (dx * t) / len, a[1] + (dy * t) / len, a[2] + (dz * t) / len)
    if (f > 0) {
      let lo = prev,
        hi = t
      for (let i = 0; i < 10; i++) {
        const m = (lo + hi) / 2
        if (field(a[0] + (dx * m) / len, a[1] + (dy * m) / len, a[2] + (dz * m) / len) > 0) hi = m
        else lo = m
      }
      return lo / len
    }
    prev = t
    t += Math.max(0.12, -f * 0.7)
  }
  return null
}

type Hit = {s: number; kind: 'mirror' | 'target' | 'pillar' | 'source'; id: string; p: Vec2}

/** steps：每块镜石当前档位（下标对应 MIRRORS） */
export function traceBeam(steps: readonly number[], field: Field): Trace {
  const segs: BeamSeg[] = []
  const via: string[] = []
  let o: Vec2 = SOURCE.p
  let d: Vec2 = SOURCE.dir
  let oy = nodeY(SOURCE.p)
  let color: BeamColor = 'white'
  let from = SOURCE.id
  for (let bounce = 0; bounce <= MAX_BOUNCE; bounce++) {
    let best: Hit | null = null
    const take = (h: Hit): void => {
      if (!best || h.s < best.s) best = h
    }
    MIRRORS.forEach((m, i) => {
      if (m.id === from) return
      const n = mirrorNormal(steps[i] ?? m.start)
      if (Math.abs(d[0] * n[0] + d[1] * n[1]) < GRAZE) return
      const t: Vec2 = [-n[1] * MIRROR_HALF, n[0] * MIRROR_HALF]
      const s = raySeg(o, d, [m.p[0] - t[0], m.p[1] - t[1]], [m.p[0] + t[0], m.p[1] + t[1]])
      if (s !== null) take({s, kind: 'mirror', id: m.id, p: m.p})
    })
    for (const tg of TARGETS) {
      const s = rayCircle(o, d, tg.p, tg.r)
      if (s !== null) take({s, kind: 'target', id: tg.id, p: tg.p})
    }
    for (const pl of PILLARS) {
      const s = rayCircle(o, d, pl.p, pl.r)
      if (s !== null) take({s, kind: 'pillar', id: pl.id, p: pl.p})
    }
    if (from !== SOURCE.id) {
      const s = rayCircle(o, d, SOURCE.p, SOURCE_R)
      if (s !== null) take({s, kind: 'source', id: SOURCE.id, p: SOURCE.p})
    }
    const h = best as Hit | null
    const s2d = h ? Math.min(h.s, MAX_RANGE) : MAX_RANGE
    const endY = h && (h.kind === 'mirror' || h.kind === 'target' || h.kind === 'source') ? nodeY(h.p) : oy
    const A: P3 = [o[0], oy, o[1]]
    let B: P3 = [o[0] + d[0] * s2d, endY, o[1] + d[1] * s2d]
    let end: BeamEnd | null = h ? (h.kind === 'mirror' ? null : h.kind) : 'open'
    const w = marchWall(A, B, field)
    let frac = 1
    if (w !== null) {
      frac = w
      B = [A[0] + (B[0] - A[0]) * w, A[1] + (B[1] - A[1]) * w, A[2] + (B[2] - A[2]) * w]
      end = 'wall'
    }
    // 彩幔：按穿过的先后切段换色
    const cross: {s: number; f: FilterDef}[] = []
    for (const f of FILTERS) {
      const s = raySeg(o, d, f.a, f.b)
      if (s !== null && s < s2d * frac) cross.push({s, f})
    }
    cross.sort((x, y) => x.s - y.s)
    let segA = A
    for (const c of cross) {
      const t = c.s / s2d
      const P: P3 = [
        A[0] + (B[0] - A[0]) * (t / frac),
        A[1] + (B[1] - A[1]) * (t / frac),
        A[2] + (B[2] - A[2]) * (t / frac),
      ]
      segs.push({a: segA, b: P, color})
      segA = P
      color = c.f.color
    }
    segs.push({a: segA, b: B, color})
    if (end === 'target' && h) return {segs, hit: {target: h.id, color}, via, end}
    if (end !== null) return {segs, hit: null, via, end}
    // 镜石反射
    const mh = h as Hit
    const mi = MIRRORS.findIndex(m => m.id === mh.id)
    via.push(mh.id)
    o = [o[0] + d[0] * mh.s, o[1] + d[1] * mh.s]
    oy = endY
    d = reflect(d, mirrorNormal(steps[mi] ?? MIRRORS[mi].start))
    from = mh.id
  }
  return {segs, hit: null, via, end: 'open'}
}
