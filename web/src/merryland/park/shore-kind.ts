/**
 * 驳岸立面分类（V2-E §7-5b 临水驳岸统一）：`landscape.ts buildShoreWalls` 与单测同一函数。
 *
 * - 城台临水边（岸线施工高 ≥ TERRACE_SHORE_R，含台边放坡入水的一段）：一律石砌驳岸，色同台边挡土墙 / 压顶矮墙；
 *   台面抬多高都不算崖（中国城北缘 2.0 m、以后加高的台也一样）。
 * - 其余按自然岸高（岸顶 − 施工高）：< SHORE_CLIFF_H 为青灰条石低岸；峡谷里为红褐层理崖壁，别处为灰白灰岩崖壁。
 *
 * 城台临水压顶矮墙（§18）：`shoreParapetWalls()` 进 `collision.reliefWalls()` 挡墙表——渲染（landscape.buildParapets）、
 * 碰撞盒（reliefObstacles）、镜头落点（cam-floor）同一张表；下水口子（桥头 / 栈道 / 码头 / 浮桥）按 MLD_DECKS 自动留开口。
 */
import { MLD_DECKS } from '../contract.ts'
import { RELIEF_PADS, padEdgeSegments, reliefHeight } from './relief.ts'
import { distToPolyline, insideRing, type XZ } from './survey.ts'
import { GRID, inCanyon, isWaterAt, terrainCache } from './terrain.ts'

export type ShoreKind = 'quay' | 'terrace' | 'canyon' | 'lime'

/** 自然岸顶高到这个值（米）起按崖壁出。 */
export const SHORE_CLIFF_H = 2.2
/** 岸线两端施工高取大到这个值（米）起算城台驳岸：对岸被台边放坡带起的 ≤ 0.4 m 仍是低岸。 */
export const TERRACE_SHORE_R = 0.5

/** 城台驳岸立面：顶 = 压顶矮墙立面色，水线以下压暗；压顶条石同低岸。 */
export const TERRACE_SHORE_FACE = 0xb3a994
export const TERRACE_SHORE_WET = 0x6b6558

interface ShorePt {
  readonly x: number
  readonly y: number
  readonly z: number
}

/** 一段岸线 p → q（交点高 y = 地面网格高）的立面类别。 */
export function shoreKind(p: ShorePt, q: ShorePt): ShoreKind {
  const rp = reliefHeight(p.x, p.z)
  const rq = reliefHeight(q.x, q.z)
  if (Math.max(rp, rq) >= TERRACE_SHORE_R) return 'terrace'
  if (inCanyon((p.x + q.x) / 2, (p.z + q.z) / 2)) return 'canyon'
  return Math.max(p.y - rp, q.y - rq) < SHORE_CLIFF_H ? 'quay' : 'lime'
}

/** 带压顶条石、可并段的石砌岸（低岸 / 城台）。 */
export function isMasonryShore(kind: ShoreKind): boolean {
  return kind === 'quay' || kind === 'terrace'
}

// ── V2-E §18 城台临水压顶矮墙 ──────────────────────────────────────────

/** 一段岸线：p → q 为 4 m 网格逐三角切出的水陆交线（y = 网格插值高），(wx, wz) 为该三角水侧顶点均值（定朝向）。 */
export interface ShoreCut {
  readonly p: ShorePt
  readonly q: ShorePt
  readonly wx: number
  readonly wz: number
}

let cutCache: readonly ShoreCut[] | null = null

/** 全园岸线段（landscape.buildFineTerrain 岸线格同口径：非全陆地格逐三角按有向岸距切交线）。 */
export function shoreCuts(): readonly ShoreCut[] {
  if (cutCache) return cutCache
  const { land, sdf } = terrainCache()
  const { x0, z0, step, nx, nz } = GRID
  const v = (i: number, j: number) => {
    const k = j * nx + i
    return { x: x0 + i * step, z: z0 + j * step, y: land[k], s: sdf[k] }
  }
  const out: ShoreCut[] = []
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = v(i, j)
      const b = v(i + 1, j)
      const c = v(i, j + 1)
      const d = v(i + 1, j + 1)
      if (a.s > 0 && b.s > 0 && c.s > 0 && d.s > 0) continue
      for (const tri of [[a, c, b], [b, c, d]]) {
        const cut: ShorePt[] = []
        for (let e = 0; e < 3; e++) {
          const p = tri[e]
          const q = tri[(e + 1) % 3]
          if (p.s > 0 !== q.s > 0) {
            const t = p.s / (p.s - q.s)
            cut.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t })
          }
        }
        if (cut.length !== 2) continue
        const wet = tri.filter(w => w.s <= 0)
        let wx = 0
        let wz = 0
        for (const w of wet) {
          wx += w.x / wet.length
          wz += w.z / wet.length
        }
        out.push({ p: cut[0], q: cut[1], wx, wz })
      }
    }
  }
  cutCache = out
  return out
}

/** 岸线段水平法线，指向水侧。 */
export function shoreCutNormal(c: ShoreCut): [number, number] {
  const len = Math.hypot(c.q.x - c.p.x, c.q.z - c.p.z) || 1
  let nx = -(c.q.z - c.p.z) / len
  let nz = (c.q.x - c.p.x) / len
  if (nx * (c.wx - (c.p.x + c.q.x) / 2) + nz * (c.wz - (c.p.z + c.q.z) / 2) < 0) {
    nx = -nx
    nz = -nz
  }
  return [nx, nz]
}

/** 陆侧这么远（米）取点判「岸顶即台面」。 */
export const SHORE_PARAPET_PROBE = 0.6
/** 台面平整判据（施工高坡度上限，= collision.RELIEF_MAX_SLOPE；更陡 = 挡墙坡脚入水，人上不去，不立矮墙）。 */
const SHORE_PARAPET_FLAT = 0.45
/** 岸线链折线化容差（米）：矮墙外侧面离岸线 0.12 m、压顶条石陆侧宽 0.55 m，0.08 m 内都还坐在压顶上。 */
const SHORE_PARAPET_TOL = 0.08
/** 岸线链首尾 / 折点视为同一点的距离（米），与串链 key 的 mm 取整同精度。 */
const SHORE_CHAIN_EPS = 1e-3
/** 碰撞按 ≤ 2 m 一段（同台边挡墙表）；渲染按共线并段。 */
const SHORE_PARAPET_SEG = 2
/**
 * 折点补角：矮墙按各段自己的法向往陆侧缩 RELIEF_WALL_INNER 内的位置出，岸线往水侧拐（陆侧是凹角，如湾东头）时两段在折点处张开一道楔口，
 * 露水、碰撞盒也留缝。两段各沿自己方向越过折点伸 内沿深 × tan(折角 / 2)，正好合上内侧面（外侧面重叠，同材质看不出）。
 * = collision.RELIEF_WALL_INNER（collision 引本文件，这里不能反引，单测守相等）；伸出量封顶 SHORE_PARAPET_MITER_MAX。
 */
export const SHORE_PARAPET_MITER_DEPTH = 0.48
const SHORE_PARAPET_MITER_MAX = 1
/** 下水口子留开口：岸段中点离桥 / 栈道轴线 ≤ 视觉半宽 + 该值，或离矩形栈台 / 码头 ≤ 该值（米）。 */
export const SHORE_OPEN_PAD = 1.5

/** 岸段陆侧点在城台台面上（施工高 ≥ TERRACE_SHORE_R 且不是挡墙坡）。 */
export function onTerraceTop(x: number, z: number): boolean {
  if (reliefHeight(x, z) < TERRACE_SHORE_R) return false
  const h = 0.25
  const gx = reliefHeight(x + h, z) - reliefHeight(x - h, z)
  const gz = reliefHeight(x, z + h) - reliefHeight(x, z - h)
  return Math.hypot(gx, gz) / (2 * h) <= SHORE_PARAPET_FLAT
}

/** 下水口子：返回命中的 MLD_DECKS id（桥头 / 栈道 / 浮桥 / 码头 / 栈台），否则 null。 */
export function shoreOpeningAt(x: number, z: number): string | null {
  for (const d of MLD_DECKS) {
    if (d.kind === 'line') {
      if (distToPolyline(d.axis, x, z, d.outerHalf + SHORE_OPEN_PAD + 1) <= d.outerHalf + SHORE_OPEN_PAD) return d.id
      continue
    }
    const c = Math.cos(d.rot)
    const s = Math.sin(d.rot)
    const dx = x - d.x
    const dz = z - d.z
    const u = dx * c - dz * s
    const w = dx * s + dz * c
    if (Math.abs(u) <= d.hw + SHORE_OPEN_PAD && Math.abs(w) <= d.hd + SHORE_OPEN_PAD) return d.id
  }
  return null
}

/** 城台临水岸段（矮墙该立的地方，开口另判）：城台驳岸类，陆侧 SHORE_PARAPET_PROBE 处是台面。 */
export function terraceShoreCuts(): ShoreCut[] {
  return shoreCuts().filter(c => {
    if (Math.hypot(c.q.x - c.p.x, c.q.z - c.p.z) < 0.05 || shoreKind(c.p, c.q) !== 'terrace') return false
    const [nx, nz] = shoreCutNormal(c)
    return onTerraceTop((c.p.x + c.q.x) / 2 - nx * SHORE_PARAPET_PROBE, (c.p.z + c.q.z) / 2 - nz * SHORE_PARAPET_PROBE)
  })
}

/** 一段压顶矮墙（collision.ReliefWall 同形）：a–b 在岸线 / 台边线上，(nx, nz) 指向台外（水侧）。 */
export interface ShoreParapet {
  readonly a: XZ
  readonly b: XZ
  readonly nx: number
  readonly nz: number
  readonly pad: string
}

/** 一段折线化矮墙（补角伸出后的端点）：a–b 在岸线上，(nx, nz) 指向水侧。 */
export interface ParapetLine {
  readonly a: XZ
  readonly b: XZ
  readonly nx: number
  readonly nz: number
}

/** 二维 Douglas–Peucker：保留点下标（含首尾）。 */
function simplify(pts: readonly XZ[], tol: number): number[] {
  const keep = [0]
  const rec = (i0: number, i1: number) => {
    const [ax, az] = pts[i0]
    const [bx, bz] = pts[i1]
    const L = Math.hypot(bx - ax, bz - az)
    let worst = -1
    let e = tol
    for (let k = i0 + 1; k < i1; k++) {
      const d = L > SHORE_CHAIN_EPS
        ? Math.abs((pts[k][0] - ax) * (bz - az) - (pts[k][1] - az) * (bx - ax)) / L
        : Math.hypot(pts[k][0] - ax, pts[k][1] - az)
      if (d > e) {
        e = d
        worst = k
      }
    }
    if (worst < 0) return
    rec(i0, worst)
    keep.push(worst)
    rec(worst, i1)
  }
  rec(0, pts.length - 1)
  keep.push(pts.length - 1)
  return keep.sort((a, b) => a - b)
}

/**
 * 一条岸线链 → 折线化矮墙线（未切段、未判开口）：xz 为链上交点（闭合环首尾同点），normals[m] 为 xz[m]→xz[m+1] 那段岸线朝水法向。
 * 折线化（Douglas–Peucker，SHORE_PARAPET_TOL）、按所含岸段法向和定朝向、往水侧拐的折点补角（含闭合环首尾那个折点）。
 */
export function parapetChainLines(xz: readonly XZ[], normals: readonly (readonly [number, number])[]): ParapetLine[] {
  if (xz.length < 2) return []
  const keep = simplify(xz, SHORE_PARAPET_TOL)
  // 折线段：端点、单位方向、朝水法向（各段岸线切口法向和定向）
  const lines: { a: XZ; b: XZ; dx: number; dz: number; nx: number; nz: number }[] = []
  for (let k = 0; k + 1 < keep.length; k++) {
    const [ax, az] = xz[keep[k]]
    const [bx, bz] = xz[keep[k + 1]]
    const L = Math.hypot(bx - ax, bz - az)
    if (L < 0.05) continue
    let sx = 0
    let sz = 0
    for (let m = keep[k]; m < keep[k + 1]; m++) {
      const [mx, mz] = normals[m]
      sx += mx
      sz += mz
    }
    let nx = -(bz - az) / L
    let nz = (bx - ax) / L
    if (nx * sx + nz * sz < 0) {
      nx = -nx
      nz = -nz
    }
    lines.push({ a: [ax, az], b: [bx, bz], dx: (bx - ax) / L, dz: (bz - az) / L, nx, nz })
  }
  // 折点补角：往水侧拐的折点，两段各越过折点伸出（含闭合环首尾那个折点，见 SHORE_PARAPET_MITER_DEPTH）
  const extA = lines.map(() => 0)
  const extB = lines.map(() => 0)
  for (let k = 0; k < lines.length && lines.length > 1; k++) {
    const p = (k + lines.length - 1) % lines.length
    const u = lines[p]
    const v = lines[k]
    if (Math.hypot(u.b[0] - v.a[0], u.b[1] - v.a[1]) > SHORE_CHAIN_EPS) continue
    if (v.dx * u.nx + v.dz * u.nz <= 1e-6) continue
    const cos = Math.max(-1, Math.min(1, u.dx * v.dx + u.dz * v.dz))
    const e = Math.min(SHORE_PARAPET_MITER_MAX, SHORE_PARAPET_MITER_DEPTH * Math.tan(Math.acos(cos) / 2))
    extB[p] = e
    extA[k] = e
  }
  const out: ParapetLine[] = []
  for (let k = 0; k < lines.length; k++) {
    const { dx, dz, nx, nz } = lines[k]
    const ax = lines[k].a[0] - dx * extA[k]
    const az = lines[k].a[1] - dz * extA[k]
    const bx = lines[k].b[0] + dx * extB[k]
    const bz = lines[k].b[1] + dz * extB[k]
    out.push({ a: [ax, az], b: [bx, bz], nx, nz })
  }
  return out
}

function padOf(x: number, z: number): string {
  return RELIEF_PADS.find(p => insideRing(p.ring, x, z))?.id ?? 'shore'
}

/** 城台临水岸线矮墙：临水岸段按交点串链、折线化、≤ 2 m 切段，下水口子留开口。 */
function shoreLineParapets(): ShoreParapet[] {
  const cuts = terraceShoreCuts()
  const key = (v: ShorePt) => `${Math.round(v.x * 1000)},${Math.round(v.z * 1000)}`
  const ends = new Map<string, number[]>()
  cuts.forEach((c, i) => {
    for (const k of [key(c.p), key(c.q)]) {
      const l = ends.get(k)
      if (l) l.push(i)
      else ends.set(k, [i])
    }
  })
  const used = new Uint8Array(cuts.length)
  const out: ShoreParapet[] = []
  for (let i = 0; i < cuts.length; i++) {
    if (used[i]) continue
    used[i] = 1
    const pts: ShorePt[] = [cuts[i].p, cuts[i].q]
    const segs: ShoreCut[] = [cuts[i]]
    for (const fwd of [true, false]) {
      for (;;) {
        const tip = fwd ? pts[pts.length - 1] : pts[0]
        const n = ends.get(key(tip))?.find(m => !used[m])
        if (n === undefined) break
        used[n] = 1
        const c = cuts[n]
        const o = key(c.p) === key(tip) ? c.q : c.p
        if (fwd) {
          pts.push(o)
          segs.push(c)
        } else {
          pts.unshift(o)
          segs.unshift(c)
        }
      }
    }
    const xz: XZ[] = pts.map(p => [p.x, p.z])
    for (const line of parapetChainLines(xz, segs.map(shoreCutNormal))) {
      const [ax, az] = line.a
      const [bx, bz] = line.b
      const { nx, nz } = line
      const L = Math.hypot(bx - ax, bz - az)
      const pad = padOf((ax + bx) / 2 - nx * SHORE_PARAPET_PROBE, (az + bz) / 2 - nz * SHORE_PARAPET_PROBE)
      const n = Math.max(1, Math.ceil(L / SHORE_PARAPET_SEG))
      for (let s = 0; s < n; s++) {
        const a: XZ = [ax + ((bx - ax) * s) / n, az + ((bz - az) * s) / n]
        const b: XZ = [ax + ((bx - ax) * (s + 1)) / n, az + ((bz - az) * (s + 1)) / n]
        if (shoreOpeningAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) continue
        out.push({ a, b, nx, nz, pad })
      }
    }
  }
  return out
}

/** 线段上从 from 往 to 走，第一个陆地点（0.05 m 精度）；全在水里返回 null。 */
function firstLand(from: XZ, to: XZ, isWater: (x: number, z: number) => boolean = isWaterAt): XZ | null {
  if (!isWater(from[0], from[1])) return from
  let lo = 0
  let hi = 1
  if (isWater(to[0], to[1])) return null
  const L = Math.hypot(to[0] - from[0], to[1] - from[1])
  while ((hi - lo) * L > 0.05) {
    const m = (lo + hi) / 2
    if (isWater(from[0] + (to[0] - from[0]) * m, from[1] + (to[1] - from[1]) * m)) lo = m
    else hi = m
  }
  return [from[0] + (to[0] - from[0]) * hi, from[1] + (to[1] - from[1]) * hi]
}

/**
 * 台边线段中点在陆上、墙脚（台外 3 m）入水的台边（collision.reliefWalls 按「临水」去掉的那几段）：台顶边照样立矮墙，
 * 端点落水的截到岸线。欧洲山城台北缘 x −46…−42、中国城湾东北角斜边首段。
 * 台面与开口都按截断后的 a–b 中点判（墙实际立在 a–b）：台内 SHORE_PARAPET_PROBE 处不是城台台面（低垫 / 挡墙坡，同 terraceShoreCuts 判据）不立，
 * 中点在下水口子里不立。参数默认取园区实数据；单测注入合成台边段 / 水面 / 台面 / 开口判定。
 */
export function edgeOverWaterParapets(
  segs: readonly { readonly a: XZ; readonly b: XZ; readonly pad: string }[] = padEdgeSegments(),
  env: {
    readonly isWater?: (x: number, z: number) => boolean
    readonly terraceTop?: (x: number, z: number) => boolean
    readonly opening?: (x: number, z: number) => string | null
  } = {},
): ShoreParapet[] {
  const isWater = env.isWater ?? isWaterAt
  const terraceTop = env.terraceTop ?? onTerraceTop
  const opening = env.opening ?? shoreOpeningAt
  const out: ShoreParapet[] = []
  for (const seg of segs) {
    const pad = RELIEF_PADS.find(p => p.id === seg.pad)
    if (!pad) continue
    const [ax, az] = seg.a
    const [bx, bz] = seg.b
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 0.2) continue
    let nx = -(bz - az) / len
    let nz = (bx - ax) / len
    const mx = (ax + bx) / 2
    const mz = (az + bz) / 2
    if (insideRing(pad.ring, mx + nx * 0.5, mz + nz * 0.5)) {
      nx = -nx
      nz = -nz
    }
    if (isWater(mx, mz) || !isWater(mx + nx * 3, mz + nz * 3)) continue
    const a = firstLand(seg.a, [mx, mz], isWater)
    const b = firstLand(seg.b, [mx, mz], isWater)
    if (!a || !b || Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.2) continue
    const cx = (a[0] + b[0]) / 2
    const cz = (a[1] + b[1]) / 2
    if (!terraceTop(cx - nx * SHORE_PARAPET_PROBE, cz - nz * SHORE_PARAPET_PROBE) || opening(cx, cz)) continue
    out.push({ a, b, nx, nz, pad: seg.pad })
  }
  return out
}

let parapetCache: readonly ShoreParapet[] | null = null

/** 城台临水压顶矮墙全表（岸线段 + 墙脚入水的台边段），进 collision.reliefWalls。 */
export function shoreParapetWalls(): readonly ShoreParapet[] {
  return (parapetCache ??= [...shoreLineParapets(), ...edgeOverWaterParapets()])
}
