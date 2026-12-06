// @frame survey
/**
 * 地形与绿化：
 * - 4 m 细网格（terrainCache 同一份高程，地面网格逐三角 = groundHeight，脚底零穿模），平坦区贪心合并大块；
 * - 岸线按有向岸距 marching-triangles 切出陆地片 + 青灰条石驳岸立面（峡谷 / 林丘处为红褐层理 / 灰白灰岩崖壁）；
 * - 48 m 粗网格外圈 + 远景地盘；喀斯特群峰剪影环见 base/skyline.ts（R2a）；
 * - 地面 1 DC（style/ground.ts：区号图 + 程序铺装 + 草坪色斑）；地图外 S202 / 园路补简化条带；路灯；
 *   实例化低多边形树（树冠顶亮底暗顶点渐变；林丘松林、南太棕榈、湖畔垂柳红枫、茶花谷）。
 */
import * as THREE from 'three'
import { MLD_PARK, MLD_SHOTS_ALL, MLD_SHOTS_LANDS, MLD_SHOTS_LANDS_6B, MLD_SITES, type MldSite } from '../contract.ts'
import { RELIEF_PARAPET_H, RELIEF_PARAPET_T, RELIEF_WALL_INNER, deckAt, insideObstacle, reliefWalls, zoneAt, type ReliefWall } from '../collision.ts'
import { Bucket, Kit } from '../kit.ts'
import { TREE_KINDS, seeded, tagMesh, type ParkBuild, type TreeKind, type TreeSpot } from './build.ts'
import { P, PLAN } from './plan.ts'
import { distToPolyline, insideRing, type XZ } from './survey.ts'
import {
  COARSE, GRID, HILL, WALL_FOOT_Y,
  canyonRock, coarseNodeHeight, groundHeight, hillHeight, inCanyon, mantuoluoSlope, noise2,
  signedLand, smoothstep, surfaceAt, terrainCache, woodsAt,
} from './terrain.ts'
import { MLD_FOLIAGE, MLD_GROUND_STYLES, MLD_TERRAIN } from './style/palette.ts'
import { ROAD_HALF, S202_HALF, createGround, insideGroundMap, installHeightField } from './style/ground.ts'
import { buildSkyline } from './base/skyline.ts'
import { inGateSight } from './lands/gate/spec.ts'
import { linearRgb } from './style/toon.ts'

// ── 色板（全部来自 style/palette.ts；sRGB 十六进制，入顶点色前转线性） ──────────

const GRASS_A = MLD_TERRAIN.grassA
const GRASS_B = MLD_TERRAIN.grassB
const FOREST = MLD_TERRAIN.forest
const TEA = MLD_TERRAIN.tea
const ROCK_RED = MLD_TERRAIN.rockRed
const ROCK_RED2 = MLD_TERRAIN.rockRed2
const LIME = MLD_TERRAIN.lime
const FIELD_A = MLD_TERRAIN.fieldA
const FIELD_B = MLD_TERRAIN.fieldB
const FIELD_C = MLD_TERRAIN.fieldC
const STONE = MLD_TERRAIN.stone
const STONE_WET = MLD_TERRAIN.stoneWet
const COPING = MLD_TERRAIN.coping
const RED_WET = MLD_TERRAIN.redWet
const LIME_WET = MLD_TERRAIN.limeWet

const _c = new THREE.Color()
type RGB = [number, number, number]
function rgb(hex: number): RGB {
  _c.setHex(hex)
  return [_c.r, _c.g, _c.b]
}
function mix(a: RGB, b: RGB, t: number): RGB {
  const u = Math.min(1, Math.max(0, t))
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]
}
const C = {
  grassA: rgb(GRASS_A), grassB: rgb(GRASS_B), forest: rgb(FOREST), tea: rgb(TEA),
  rockRed: rgb(ROCK_RED), rockRed2: rgb(ROCK_RED2), lime: rgb(LIME),
  fieldA: rgb(FIELD_A), fieldB: rgb(FIELD_B), fieldC: rgb(FIELD_C),
  stone: rgb(STONE), stoneWet: rgb(STONE_WET), coping: rgb(COPING), redWet: rgb(RED_WET), limeWet: rgb(LIME_WET),
}

/** 地表顶点色。s：0 水（陆地延拓）/ 1 园区 / 2 园外。 */
function groundColor(x: number, z: number, h: number, slope: number, s: number): RGB {
  const n1 = noise2(x * 0.045 + 1.7, z * 0.045 - 3.1)
  let c: RGB
  if (s === 2) {
    const f = noise2(Math.floor(x / 36) * 1.37 + 0.3, Math.floor(z / 28) * 1.91 - 0.7)
    c = f < 0.36 ? C.fieldA : f < 0.68 ? C.fieldC : C.fieldB
    c = mix(c, C.grassB, n1 * 0.35)
  } else {
    c = mix(C.grassA, C.grassB, n1)
    const hh = hillHeight(x, z)
    if (hh > 0.5) c = mix(c, C.forest, smoothstep(0.5, 4, hh))
    const cr = canyonRock(x, z)
    if (cr > 1.2) c = mix(c, Math.floor(h / 1.7) % 2 ? C.rockRed : C.rockRed2, smoothstep(1.2, 4, cr))
    if (mantuoluoSlope(x, z) > 1) c = mix(c, C.tea, 0.55)
  }
  if (slope > 0.75) c = mix(c, inCanyon(x, z) ? C.rockRed2 : C.lime, smoothstep(0.75, 1.4, slope) * 0.85)
  return c
}

// ── 顶点流 ──────────────────────────────────────────────────────────────

class Stream {
  readonly p: number[] = []
  readonly n: number[] = []
  readonly c: number[] = []
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, col: RGB): void {
    this.p.push(x, y, z)
    this.n.push(nx, ny, nz)
    this.c.push(col[0], col[1], col[2])
  }
  /** 平面三角（自动按期望朝向调整绕序，法线取面法线）。 */
  flatTri(a: number[], b: number[], c: number[], want: RGB, ca: RGB, cb: RGB, cc: RGB): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) return
    nx /= len
    ny /= len
    nz /= len
    if (nx * want[0] + ny * want[1] + nz * want[2] < 0) {
      this.vert(a[0], a[1], a[2], -nx, -ny, -nz, ca)
      this.vert(c[0], c[1], c[2], -nx, -ny, -nz, cc)
      this.vert(b[0], b[1], b[2], -nx, -ny, -nz, cb)
    } else {
      this.vert(a[0], a[1], a[2], nx, ny, nz, ca)
      this.vert(b[0], b[1], b[2], nx, ny, nz, cb)
      this.vert(c[0], c[1], c[2], nx, ny, nz, cc)
    }
  }
  geometry(): THREE.BufferGeometry | null {
    if (!this.p.length) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3))
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }
}

interface TV {
  x: number
  z: number
  y: number
  s: number
  c: RGB
  n: RGB
}

function lerpTV(a: TV, b: TV, t: number): TV {
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    y: a.y + (b.y - a.y) * t,
    s: 0,
    c: mix(a.c, b.c, t),
    n: mix(a.n, b.n, t),
  }
}

// ── 细网格地形 + 驳岸 ────────────────────────────────────────────────────

const MERGE_MAX = 8

function buildFineTerrain(ground: Stream, walls: Stream): void {
  const { land, sdf, surf, fine } = terrainCache()
  const { x0, z0, step, nx, nz } = GRID
  const cnx = nx - 1
  const cnz = nz - 1

  const nodeN: RGB[] = new Array(nx * nz)
  const nodeC: RGB[] = new Array(nx * nz)
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i
      const hl = land[j * nx + Math.max(0, i - 1)]
      const hr = land[j * nx + Math.min(nx - 1, i + 1)]
      const hu = land[Math.max(0, j - 1) * nx + i]
      const hd = land[Math.min(nz - 1, j + 1) * nx + i]
      const dx = (hr - hl) / (step * (i > 0 && i < nx - 1 ? 2 : 1))
      const dz = (hd - hu) / (step * (j > 0 && j < nz - 1 ? 2 : 1))
      const len = Math.hypot(dx, 1, dz)
      nodeN[k] = [-dx / len, 1 / len, -dz / len]
      nodeC[k] = groundColor(x0 + i * step, z0 + j * step, land[k], Math.hypot(dx, dz), surf[k])
    }
  }
  // V2-E 台边加密格（terrain.fine，groundHeight 同一组三角）：三角面法线；碰到加密格的 4 m 网格点法线改按
  // 四周实际三角（加密格的重剖分三角 / 普通格的两三角）面积加权，加密格与普通格在网格点上光照连续。
  const faceN = (f: ArrayLike<number>, q: number): RGB => {
    const ux = f[q + 3] - f[q], uy = f[q + 4] - f[q + 1], uz = f[q + 5] - f[q + 2]
    const vx = f[q + 6] - f[q], vy = f[q + 7] - f[q + 1], vz = f[q + 8] - f[q + 2]
    let a = uy * vz - uz * vy
    let b = uz * vx - ux * vz
    let c = ux * vy - uy * vx
    if (b < 0) {
      a = -a
      b = -b
      c = -c
    }
    return [a, b, c]
  }
  if (fine.size) {
    const acc = new Map<number, RGB>()
    const add = (k: number, n: RGB) => {
      const o = acc.get(k)
      if (o) {
        o[0] += n[0]
        o[1] += n[1]
        o[2] += n[2]
      } else acc.set(k, [n[0], n[1], n[2]])
    }
    const near = new Set<number>()
    for (const c of fine.keys()) {
      const i = c % cnx
      const j = (c - i) / cnx
      for (const k of [j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1]) near.add(k)
    }
    for (const k of near) {
      const ni = k % nx
      const nj = (k - ni) / nx
      for (const [ci, cj] of [[ni - 1, nj - 1], [ni, nj - 1], [ni - 1, nj], [ni, nj]]) {
        if (ci < 0 || cj < 0 || ci >= cnx || cj >= cnz) continue
        const f = fine.get(cj * cnx + ci)
        const px = x0 + ni * step
        const pz = z0 + nj * step
        if (f) {
          for (let q = 0; q < f.length; q += 9) {
            for (let v = q; v < q + 9; v += 3) if (Math.abs(f[v] - px) < 1e-3 && Math.abs(f[v + 2] - pz) < 1e-3) add(k, faceN(f, q))
          }
          continue
        }
        const a = cj * nx + ci
        const tri = (p: number, q: number, r: number) => [x0 + (p % nx) * step, land[p], z0 + Math.floor(p / nx) * step, x0 + (q % nx) * step, land[q], z0 + Math.floor(q / nx) * step, x0 + (r % nx) * step, land[r], z0 + Math.floor(r / nx) * step]
        // 普通格对角线 b–c：(a, c, b) 含 a、b、c，(b, c, d) 含 b、c、d
        if (k !== a + nx + 1) add(k, faceN(tri(a, a + nx, a + 1), 0))
        if (k !== a) add(k, faceN(tri(a + 1, a + nx, a + nx + 1), 0))
      }
    }
    for (const [k, n] of acc) {
      const l = Math.hypot(n[0], n[1], n[2])
      if (l > 1e-9) nodeN[k] = [n[0] / l, n[1] / l, n[2] / l]
    }
  }
  const tv = (i: number, j: number): TV => {
    const k = j * nx + i
    return { x: x0 + i * step, z: z0 + j * step, y: land[k], s: sdf[k], c: nodeC[k], n: nodeN[k] }
  }
  const emit = (v: TV) => ground.vert(v.x, v.y, v.z, v.n[0], v.n[1], v.n[2], v.c)

  // 全陆地格（四角 sdf > 0）可合并。
  const full = new Uint8Array(cnx * cnz)
  for (let j = 0; j < cnz; j++) {
    for (let i = 0; i < cnx; i++) {
      const k = j * nx + i
      full[j * cnx + i] = sdf[k] > 0 && sdf[k + 1] > 0 && sdf[k + nx] > 0 && sdf[k + nx + 1] > 0 ? 1 : 0
    }
  }
  const used = new Uint8Array(cnx * cnz)
  for (const [c, f] of fine) {
    used[c] = 1
    const ci = c % cnx
    const s = surf[((c - ci) / cnx) * nx + ci]
    for (let q = 0; q < f.length; q += 9) {
      const n = faceN(f, q)
      const l = Math.hypot(n[0], n[1], n[2]) || 1
      const fn: RGB = [n[0] / l, n[1] / l, n[2] / l]
      const slope = Math.hypot(fn[0], fn[2]) / Math.max(1e-6, fn[1])
      for (let v = q; v < q + 9; v += 3) {
        const gi = (f[v] - x0) / step
        const gj = (f[v + 2] - z0) / step
        const ni = Math.round(gi)
        const nj = Math.round(gj)
        if (Math.abs(gi - ni) < 1e-3 && Math.abs(gj - nj) < 1e-3) emit(tv(ni, nj))
        else ground.vert(f[v], f[v + 1], f[v + 2], fn[0], fn[1], fn[2], groundColor(f[v], f[v + 2], f[v + 1], slope, s))
      }
    }
  }
  const free = (i: number, j: number) => full[j * cnx + i] === 1 && used[j * cnx + i] === 0
  const planar = (i: number, j: number, w: number, h: number): boolean => {
    const A = land[j * nx + i]
    const B = land[j * nx + i + w]
    const Cc = land[(j + h) * nx + i]
    const D = land[(j + h) * nx + i + w]
    let tol = 0.08
    for (let jj = j; jj <= j + h; jj++) {
      for (let ii = i; ii <= i + w; ii++) {
        const k = jj * nx + ii
        if (surf[k] !== 2) tol = 0.02
        const fx = (ii - i) / w
        const fz = (jj - j) / h
        const e = fx + fz <= 1 ? A + (B - A) * fx + (Cc - A) * fz : D + (Cc - D) * (1 - fx) + (B - D) * (1 - fz)
        if (Math.abs(land[k] - e) > tol) return false
      }
    }
    return true
  }

  for (let j = 0; j < cnz; j++) {
    for (let i = 0; i < cnx; i++) {
      if (!free(i, j)) continue
      let w = 1
      while (w < MERGE_MAX && i + w < cnx && free(i + w, j) && planar(i, j, w + 1, 1)) w++
      let h = 1
      grow: while (h < MERGE_MAX && j + h < cnz) {
        for (let ii = i; ii < i + w; ii++) if (!free(ii, j + h)) break grow
        if (!planar(i, j, w, h + 1)) break
        h++
      }
      for (let jj = j; jj < j + h; jj++) for (let ii = i; ii < i + w; ii++) used[jj * cnx + ii] = 1
      const a = tv(i, j)
      const b = tv(i + w, j)
      const c = tv(i, j + h)
      const d = tv(i + w, j + h)
      for (const v of [a, c, b, b, c, d]) emit(v)
    }
  }

  // 岸线格：逐三角按 sdf 裁出陆地片，交线拉驳岸立面（先收齐，低岸段并段后再出，见 buildShoreWalls）。
  const shore: ShoreCut[] = []
  for (let j = 0; j < cnz; j++) {
    for (let i = 0; i < cnx; i++) {
      if (full[j * cnx + i]) continue
      const a = tv(i, j)
      const b = tv(i + 1, j)
      const c = tv(i, j + 1)
      const d = tv(i + 1, j + 1)
      for (const tri of [[a, c, b], [b, c, d]]) {
        if (tri[0].s <= 0 && tri[1].s <= 0 && tri[2].s <= 0) continue
        const poly: TV[] = []
        const cut: TV[] = []
        for (let e = 0; e < 3; e++) {
          const p = tri[e]
          const q = tri[(e + 1) % 3]
          if (p.s > 0) poly.push(p)
          if (p.s > 0 !== q.s > 0) {
            const x = lerpTV(p, q, p.s / (p.s - q.s))
            poly.push(x)
            cut.push(x)
          }
        }
        for (let e = 1; e + 1 < poly.length; e++) {
          emit(poly[0])
          emit(poly[e])
          emit(poly[e + 1])
        }
        if (cut.length === 2) {
          const wet = tri.filter(v => v.s <= 0)
          let wx = 0
          let wz = 0
          for (const v of wet) {
            wx += v.x / wet.length
            wz += v.z / wet.length
          }
          shore.push({ p: cut[0], q: cut[1], wx, wz })
        }
      }
    }
  }
  buildShoreWalls(walls, shore)
}

/** 岸线格切出的一段驳岸：p → q 为陆地片交线，(wx, wz) 为水侧参考点（定立面朝向）。 */
interface ShoreCut {
  p: TV
  q: TV
  wx: number
  wz: number
}

/** 低岸并段容差（V2-E 预算）：中间折点偏离并段直线的水平 / 竖直上限（米）——压顶条石外挑 6 cm、高出岸线 3.5 cm，盖得住。 */
const SHORE_MERGE_XZ = 0.03
const SHORE_MERGE_Y = 0.02
/** 并段最长（米）：阴影 / 视锥按整张网格算，长段只影响条石纹接缝位置。 */
const SHORE_MERGE_MAX = 24
/** 低岸压顶条石向陆侧宽（米）。 */
const COPING_W = 0.55

/** 低岸（顶 < 2.2 m、不在峡谷）：青灰条石 + 压顶；其余为崖壁立面。 */
function isLowShore(p: TV, q: TV): boolean {
  return Math.max(p.y, q.y) < 2.2 && !inCanyon((p.x + q.x) / 2, (p.z + q.z) / 2)
}

function shoreNormal(p: TV, q: TV, wx: number, wz: number): [number, number] {
  const len = Math.hypot(q.x - p.x, q.z - p.z)
  let nx = -(q.z - p.z) / len
  let nz = (q.x - p.x) / len
  if (nx * (wx - (p.x + q.x) / 2) + nz * (wz - (p.z + q.z) / 2) < 0) {
    nx = -nx
    nz = -nz
  }
  return [nx, nz]
}

/**
 * 驳岸立面出网格。4 m 网格逐三角切出的岸线段平均才 1.9 m；低岸段（6△ / 段，占九成）按交点首尾串成链，
 * 链上贪心并成直段：中间折点离直线 ≤ SHORE_MERGE_XZ、高差 ≤ SHORE_MERGE_Y，压顶内沿地面也贴着直线（同容差）才并。
 * 地面网格岸线不动，只是立面 + 压顶换成更长的直段：1365 段 → ≈ 620 段，驳岸网格 8.5k△ → 4.1k△（主画面 / 倒影 / 阴影三处）。
 * 崖壁段（峡谷 / 灰岩，2△ / 段、按层理换色）原样逐段出。
 */
function buildShoreWalls(walls: Stream, cuts: readonly ShoreCut[]): void {
  const UP: RGB = [0, 1, 0]
  const low: ShoreCut[] = []
  for (const s of cuts) {
    if (Math.hypot(s.q.x - s.p.x, s.q.z - s.p.z) < 0.05) continue
    if (isLowShore(s.p, s.q)) low.push(s)
    else shoreWall(walls, s.p, s.q, s.wx, s.wz, UP)
  }
  // 交点按毫米取键串链（相邻三角共边上的交点同值）
  const key = (v: TV) => `${Math.round(v.x * 1000)},${Math.round(v.z * 1000)}`
  const ends = new Map<string, number[]>()
  low.forEach((s, i) => {
    for (const k of [key(s.p), key(s.q)]) {
      const l = ends.get(k)
      if (l) l.push(i)
      else ends.set(k, [i])
    }
  })
  const used = new Uint8Array(low.length)
  for (let i = 0; i < low.length; i++) {
    if (used[i]) continue
    used[i] = 1
    const pts: TV[] = [low[i].p, low[i].q]
    const wet: XZ[] = [[low[i].wx, low[i].wz]]
    for (const fwd of [true, false]) {
      for (;;) {
        const tip = fwd ? pts[pts.length - 1] : pts[0]
        const n = ends.get(key(tip))?.find(m => !used[m])
        if (n === undefined) break
        used[n] = 1
        const s = low[n]
        const o = key(s.p) === key(tip) ? s.q : s.p
        if (fwd) {
          pts.push(o)
          wet.push([s.wx, s.wz])
        } else {
          pts.unshift(o)
          wet.unshift([s.wx, s.wz])
        }
      }
    }
    for (let a = 0; a < pts.length - 1; ) {
      let b = a + 1
      while (b + 1 < pts.length && shoreRun(pts, wet, a, b + 1)) b++
      const p = pts[a]
      const q = pts[b]
      let sx = 0
      let sz = 0
      for (let k = a; k < b; k++) {
        const [nx, nz] = shoreNormal(pts[k], pts[k + 1], wet[k][0], wet[k][1])
        sx += nx
        sz += nz
      }
      shoreWall(walls, p, q, (p.x + q.x) / 2 + sx, (p.z + q.z) / 2 + sz, UP, true)
      a = b
    }
  }
}

/** 链上 pts[a] → pts[b] 能否并成一段低岸直段（见 buildShoreWalls）。 */
function shoreRun(pts: readonly TV[], wet: readonly XZ[], a: number, b: number): boolean {
  const p = pts[a]
  const q = pts[b]
  const ex = q.x - p.x
  const ez = q.z - p.z
  const L = Math.hypot(ex, ez)
  if (L > SHORE_MERGE_MAX || L < 0.05) return false
  for (let k = a + 1; k < b; k++) {
    const v = pts[k]
    const t = ((v.x - p.x) * ex + (v.z - p.z) * ez) / (L * L)
    if (t <= 0 || t >= 1) return false
    if (Math.hypot(p.x + ex * t - v.x, p.z + ez * t - v.z) > SHORE_MERGE_XZ) return false
    if (Math.abs(p.y + (q.y - p.y) * t - v.y) > SHORE_MERGE_Y) return false
  }
  let sx = 0
  let sz = 0
  for (let k = a; k < b; k++) {
    const [nx, nz] = shoreNormal(pts[k], pts[k + 1], wet[k][0], wet[k][1])
    sx += nx
    sz += nz
  }
  let nx = -ez / L
  let nz = ex / L
  if (nx * sx + nz * sz < 0) {
    nx = -nx
    nz = -nz
  }
  const ia = Math.max(p.y, groundHeight(p.x - nx * COPING_W, p.z - nz * COPING_W))
  const ib = Math.max(q.y, groundHeight(q.x - nx * COPING_W, q.z - nz * COPING_W))
  const n = Math.ceil(L)
  for (let k = 1; k < n; k++) {
    const t = k / n
    const x = p.x + ex * t - nx * COPING_W
    const z = p.z + ez * t - nz * COPING_W
    const g = Math.max(p.y + (q.y - p.y) * t, groundHeight(x, z))
    if (Math.abs(g - (ia + (ib - ia) * t)) > SHORE_MERGE_Y) return false
  }
  return true
}

/** 驳岸 / 崖壁立面（+ 低岸压顶条石）。 */
function shoreWall(walls: Stream, p: TV, q: TV, wx: number, wz: number, up: RGB, low = isLowShore(p, q)): void {
  const ex = q.x - p.x
  const ez = q.z - p.z
  const len = Math.hypot(ex, ez)
  if (len < 0.05) return
  let nx = -ez / len
  let nz = ex / len
  const mx = (p.x + q.x) / 2
  const mz = (p.z + q.z) / 2
  if (nx * (wx - mx) + nz * (wz - mz) < 0) {
    nx = -nx
    nz = -nz
  }
  const want: RGB = [nx, 0, nz]
  const top = Math.max(p.y, q.y)
  const canyon = inCanyon(mx, mz)
  const colTop = low ? C.stone : canyon ? (Math.floor(top / 1.7) % 2 ? C.rockRed : C.rockRed2) : C.lime
  const colBot = low ? C.stoneWet : canyon ? C.redWet : C.limeWet
  const pt = [p.x, p.y, p.z]
  const qt = [q.x, q.y, q.z]
  const pb = [p.x, WALL_FOOT_Y, p.z]
  const qb = [q.x, WALL_FOOT_Y, q.z]
  walls.flatTri(pt, pb, qt, want, colTop, colBot, colTop)
  walls.flatTri(qt, pb, qb, want, colTop, colBot, colBot)
  if (low) {
    const w = COPING_W
    const pi = [p.x - nx * w, Math.max(p.y, groundHeight(p.x - nx * w, p.z - nz * w)) + 0.035, p.z - nz * w]
    const qi = [q.x - nx * w, Math.max(q.y, groundHeight(q.x - nx * w, q.z - nz * w)) + 0.035, q.z - nz * w]
    const po = [p.x + nx * 0.06, p.y + 0.035, p.z + nz * 0.06]
    const qo = [q.x + nx * 0.06, q.y + 0.035, q.z + nz * 0.06]
    walls.flatTri(po, qo, pi, up, C.coping, C.coping, C.coping)
    walls.flatTri(qo, qi, pi, up, C.coping, C.coping, C.coping)
    // 压顶外沿立面
    const pd = [po[0], p.y - 0.12, po[2]]
    const qd = [qo[0], q.y - 0.12, qo[2]]
    walls.flatTri(po, pd, qo, want, C.coping, C.stone, C.coping)
    walls.flatTri(qo, pd, qd, want, C.coping, C.stone, C.stone)
  }
}

// ── V2-E 台地压顶矮墙（挡土墙顶护栏） ─────────────────────────────────────

const PARAPET_H = RELIEF_PARAPET_H
const PARAPET_T = RELIEF_PARAPET_T
/** 矮墙中线离台地边线：内侧面恰在碰撞盒内沿 RELIEF_WALL_INNER。 */
const PARAPET_IN = RELIEF_WALL_INNER - PARAPET_T / 2

/** 压顶矮墙并段：同一条边上相邻段顶高偏离直线不超过该值就并成一段（米）。 */
const PARAPET_MERGE_TOL = 0.05

/**
 * 台地挡土墙顶一圈压顶矮墙（collision.reliefWalls：碰撞盒同一张表，已去掉坡道口 / 台阶口 / 桥头 / 临水 / 骑城墙 / 落差 < 0.8 m 段）：
 * 外立面下探 0.5 m 压住挡土墙坡面接缝，3 面 6 三角，进驳岸网格（同材质条石纹，0 新增 DC）。
 * 碰撞仍按 2 m 一段；渲染把同一条边上首尾相接、顶高近乎共线（偏差 ≤ PARAPET_MERGE_TOL）的段并成一段——条石纹按世界坐标，
 * 看不出差别；393 段 2.4k△ → 101 段 0.6k△，主画面 / 倒影 / 阴影三处都省（内侧面下沿多压 5 cm 盖住并段容差）。
 */
function buildParapets(walls: Stream): number {
  const face = rgb(0xb3a994)
  const faceLo = rgb(0x8f8574)
  const cap = C.coping
  const up: RGB = [0, 1, 0]
  const o = PARAPET_IN
  const t = PARAPET_T
  const topAt = (p: XZ, nx: number, nz: number) => groundHeight(p[0] - nx * o, p[1] - nz * o)
  let n = 0
  const emit = (a: XZ, b: XZ, ya: number, yb: number, nx: number, nz: number) => {
    const [ax, az] = a
    const [bx, bz] = b
    const oA = [ax - nx * (o - t / 2), ya + PARAPET_H, az - nz * (o - t / 2)]
    const oB = [bx - nx * (o - t / 2), yb + PARAPET_H, bz - nz * (o - t / 2)]
    const iA = [ax - nx * (o + t / 2), ya + PARAPET_H, az - nz * (o + t / 2)]
    const iB = [bx - nx * (o + t / 2), yb + PARAPET_H, bz - nz * (o + t / 2)]
    const oA0 = [oA[0], ya - 0.5, oA[2]]
    const oB0 = [oB[0], yb - 0.5, oB[2]]
    const iA0 = [iA[0], ya - 0.1, iA[2]]
    const iB0 = [iB[0], yb - 0.1, iB[2]]
    const out: RGB = [nx, 0, nz]
    const inn: RGB = [-nx, 0, -nz]
    walls.flatTri(oA, oA0, oB, out, face, faceLo, face)
    walls.flatTri(oB, oA0, oB0, out, face, faceLo, faceLo)
    walls.flatTri(iA, iB, iA0, inn, face, face, faceLo)
    walls.flatTri(iB, iB0, iA0, inn, face, faceLo, faceLo)
    walls.flatTri(oA, oB, iA, up, cap, cap, cap)
    walls.flatTri(oB, iB, iA, up, cap, cap, cap)
    n += 6
  }
  // 当前并段：首段 w（朝向 / 台地）、起止点、各节点（含起点）沿边距离 s 与顶高 y
  type Run = { w: ReliefWall; a: XZ; b: XZ; s: number[]; y: number[] }
  let run: Run | null = null
  const flush = () => {
    if (run) emit(run.a, run.b, run.y[0], run.y[run.y.length - 1], run.w.nx, run.w.nz)
    run = null
  }
  for (const w of reliefWalls()) {
    const yb = topAt(w.b, w.nx, w.nz)
    if (run && run.w.pad === w.pad && run.b[0] === w.a[0] && run.b[1] === w.a[1] && Math.abs(run.w.nx - w.nx) < 1e-6 && Math.abs(run.w.nz - w.nz) < 1e-6) {
      const r: Run = run
      const sb = r.s[r.s.length - 1] + Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])
      const y0 = r.y[0]
      const k = (yb - y0) / sb
      if (r.y.every((y, i) => Math.abs(y0 + k * r.s[i] - y) <= PARAPET_MERGE_TOL)) {
        r.b = w.b
        r.s.push(sb)
        r.y.push(yb)
        continue
      }
    }
    flush()
    run = { w, a: w.a, b: w.b, s: [0, Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])], y: [topAt(w.a, w.nx, w.nz), yb] }
  }
  flush()
  return n
}

// ── 粗网格外圈 + 远景地盘 ─────────────────────────────────────────────────

const COARSE_PAD = 18

function buildCoarseRing(ground: Stream): THREE.Vector2 {
  const S = COARSE.step
  const fi = Math.round((GRID.nx - 1) * GRID.step / S)
  const fj = Math.round((GRID.nz - 1) * GRID.step / S)
  const i0 = -COARSE_PAD
  const i1 = fi + COARSE_PAD
  const j0 = -COARSE_PAD
  const j1 = fj + COARSE_PAD
  const node = (i: number, j: number): TV => {
    const x = GRID.x0 + i * S
    const z = GRID.z0 + j * S
    const edge = Math.min(i - i0, i1 - i, j - j0, j1 - j)
    const h = coarseNodeHeight(x, z) * smoothstep(0, 5, edge)
    const s = surfaceAt(x, z)
    return { x, z, y: h, s: s === 'water' ? -1 : 1, c: groundColor(x, z, h, 0, 2), n: [0, 1, 0] }
  }
  const grid: TV[][] = []
  for (let j = j0; j <= j1; j++) {
    const row: TV[] = []
    for (let i = i0; i <= i1; i++) row.push(node(i, j))
    grid.push(row)
  }
  const at = (i: number, j: number) => grid[j - j0][i - i0]
  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) {
      if (i >= 0 && i < fi && j >= 0 && j < fj) continue
      const a = at(i, j)
      const b = at(i + 1, j)
      const c = at(i, j + 1)
      const d = at(i + 1, j + 1)
      if (a.s < 0 && b.s < 0 && c.s < 0 && d.s < 0) continue
      for (const t of [[a, c, b], [b, c, d]]) {
        const [p, q, r] = t
        ground.flatTri([p.x, p.y, p.z], [q.x, q.y, q.z], [r.x, r.y, r.z], [0, 1, 0], p.c, q.c, r.c)
      }
    }
  }
  return new THREE.Vector2(GRID.x0 + (fi * S) / 2, GRID.z0 + (fj * S) / 2)
}

function buildFarDisc(center: THREE.Vector2): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(1100, 7000, 48, 2).rotateX(-Math.PI / 2)
  g.translate(center.x, -0.3, center.y)
  const far = rgb(MLD_TERRAIN.far)
  const n = g.attributes.position.count
  const col = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    col[i * 3] = far[0]
    col[i * 3 + 1] = far[1]
    col[i * 3 + 2] = far[2]
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return g
}

// ── 园路（地面铺装在 style/ground.ts 着色器里画；这里只留距离查询 + 地图外条带） ─────────

export const PARK_ROADS: readonly (readonly XZ[])[] = PLAN.internalRoads

/** 到最近园路中线的距离（cap 内）。 */
export function roadDistance(x: number, z: number, cap = 12): number {
  let d = cap
  for (const l of PARK_ROADS) {
    d = Math.min(d, distToPolyline(l, x, z, d))
    if (d <= 0.01) break
  }
  return d
}

function ribbon(s: Stream, line: readonly XZ[], half: number, col: RGB, lift: number, onLand: (x: number, z: number) => boolean, step = 3): void {
  const pts: [number, number][] = []
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
    for (let k = 0; k < n; k++) pts.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
  }
  const last = line[line.length - 1]
  pts.push([last[0], last[1]])
  const up: RGB = [0, 1, 0]
  let prev: number[][] | null = null
  for (let i = 0; i < pts.length; i++) {
    const p = pts[Math.max(0, i - 1)]
    const q = pts[Math.min(pts.length - 1, i + 1)]
    const tx = q[0] - p[0]
    const tz = q[1] - p[1]
    const tl = Math.hypot(tx, tz) || 1
    const nx = -tz / tl
    const nz = tx / tl
    const [x, z] = pts[i]
    const ok = onLand(x, z)
    if (!ok) {
      prev = null
      continue
    }
    // 地图外简化截面：只取两缘两点（每截 2 tris）；中线 / 半弦凸起量补到两缘，统一 +lift 压住粗网格折线。
    const g = (t: number) => groundHeight(x + nx * half * t, z + nz * half * t)
    const gL = g(1)
    const gR = g(-1)
    const mid = (gL + gR) / 2
    const bump = Math.max(0, g(0) - mid, g(0.5) - (gL + mid) / 2, g(-0.5) - (gR + mid) / 2)
    const cur = [
      [x + nx * half, gL + bump + lift, z + nz * half],
      [x - nx * half, gR + bump + lift, z - nz * half],
    ]
    if (prev && Math.abs(cur[0][1] - prev[0][1]) < 3 && Math.abs(cur[1][1] - prev[1][1]) < 3) {
      s.flatTri(prev[0], prev[1], cur[0], up, col, col, col)
      s.flatTri(prev[1], cur[1], cur[0], up, col, col, col)
    }
    prev = cur
  }
}

/** 地面样式表主色（与 ground.ts 同口径：sRGB 向白提亮 lift 后转线性）。 */
function styleRgb(key: string, fallback: number): RGB {
  const st = MLD_GROUND_STYLES.find(([k]) => k === key)?.[1]
  const [r, g, bl] = linearRgb(st ? st.colors[0] : fallback, st ? st.lift : 0)
  return [r, g, bl]
}

/** 地图外条带：12 m 一截（S202 ≈ 8 km → ≈ 1.4k tris）；地图边缘向内多铺 14 m（> 一截）与着色器铺装重叠，不留缝。 */
const OUTER_STEP = 12
const OUTER_OVERLAP = 14

/**
 * 地面铺装（园路 / S202 / 停车场 / 正门广场 / 车位线 / 港湾黄线）已并入 style/ground.ts 的 1-DC 地面着色器（R2a，−17.5k tris）；
 * 这里只补 ground 区号图（= GRID）之外的 S202 / 园路简化条带，并保留正门前清树圈。
 */
function buildPaving(b: ParkBuild): void {
  const s = new Stream()
  const outer = (x: number, z: number) => !insideGroundMap(x, z, OUTER_OVERLAP)
  const landOk = (x: number, z: number) => outer(x, z) && surfaceAt(x, z) !== 'water' && !deckAt(x, z)
  const road = styleRgb('road:gate', 0xb3a693)
  const asphalt = styleRgb('s202', 0x55585a)
  for (const l of PARK_ROADS) ribbon(s, l, ROAD_HALF, road, 0.15, landOk, OUTER_STEP)
  for (const l of PLAN.s202Roads) ribbon(s, l, S202_HALF, asphalt, 0.15, (x, z) => outer(x, z) && surfaceAt(x, z) !== 'water', OUTER_STEP)
  const pg = s.geometry()
  if (pg) {
    // 沥青 / 园路条带不带砖缝纹样（铺装 Kit 默认 brick）。
    const pat = b.pave.pat
    b.pave.pat = 0
    b.pave.geo(0xffffff, pg)
    b.pave.pat = pat
  }
  const g = MLD_PARK.gate
  b.clear.push({ x: g.x + 40, z: g.z, r: 30 }, { x: g.x - 20, z: g.z, r: 24 })
}

// ── 路灯 ────────────────────────────────────────────────────────────────

/** 验收机位的相机水平位置 + 朝向（与 player.ts 机位求法一致：target 后退 boom·cos(pitch)）。 */
// R3b：机位 6–9 也计入（随机树 / 园路老灯不进 R3 机位前景）；R1b-6a：三区机位 17–22 同样让出近景；R1b-6b：23–28 同
const SHOT_EYES = [...MLD_SHOTS_ALL, ...MLD_SHOTS_LANDS, ...MLD_SHOTS_LANDS_6B].map((s) => {
  const back = s.boom * Math.cos(s.pitch)
  return { x: s.x + Math.sin(s.yaw) * back, z: s.z + Math.cos(s.yaw) * back, fx: -Math.sin(s.yaw), fz: -Math.cos(s.yaw) }
})

const shotClear = (x: number, z: number, r: number): { readonly x: number; readonly z: number; readonly r: number } => {
  const [px, pz] = P(x, z)
  return { x: px, z: pz, r }
}

/** 验收机位视线走廊：圆内不种随机树（机位脚下 + 前方坡面 / 远景主体连线）。 */
const SHOT_TREE_CLEAR: readonly { readonly x: number; readonly z: number; readonly r: number }[] = [
  // ③ 林丘东肩 → 全园俯瞰（156,-96 向西南西望海盗村/双内湾/欧洲区/风雨侗桥/灵湖）：清出机位与前方下坡视线走廊
  shotClear(172, -102, 10),
  shotClear(156, -96, 14),
  shotClear(138, -89, 16),
  shotClear(118, -81, 14),
  // ④ 欧洲区西岸 → 风雨桥 / 画舫
  shotClear(-31, -113, 6),
  shotClear(-25, -108, 5),
  // ⑤ 彩虹桥中段 → 海盗船 / 石堡 / 骷髅崖 / 飞艇冲浪
  shotClear(131, -13.6, 7),
  shotClear(122, -35, 6),
  shotClear(112, -51, 6),
  shotClear(101, -69, 6),
]

/** 随机树是否落在验收机位近景（相机前 12 m 视锥、两侧放宽 3 m）或视线走廊里。 */
function blocksShot(x: number, z: number): boolean {
  if (SHOT_TREE_CLEAR.some(c => Math.hypot(x - c.x, z - c.z) < c.r)) return true
  for (const e of SHOT_EYES) {
    const vx = x - e.x
    const vz = z - e.z
    const along = vx * e.fx + vz * e.fz
    if (along < -3 || along > 12) continue
    if (Math.abs(vx * e.fz - vz * e.fx) < Math.max(0, along) * 1.25 + 3) return true
  }
  return false
}

/** 灯杆是否落在某个验收机位的前景画框里（前方 0–32 m、半视角 ≈ 50° 内）。 */
function inShotForeground(x: number, z: number): { lat: number; e: (typeof SHOT_EYES)[number] } | null {
  for (const e of SHOT_EYES) {
    const vx = x - e.x
    const vz = z - e.z
    const along = vx * e.fx + vz * e.fz
    if (along < -1 || along > 32) continue
    const lat = vx * e.fz - vz * e.fx
    if (Math.abs(lat) < Math.max(0, along) * 1.2 + 1.5) return { lat, e }
  }
  return null
}

/** 贴地暖白光晕（4×4 细分平面逐顶点贴 groundHeight，夜间点亮；全部进 pools 桶 = 1 draw call）。 */
function groundHalo(b: ParkBuild, color: number, size: number, cx: number, cz: number, lift: number): void {
  const g = new THREE.PlaneGeometry(size, size, 4, 4).rotateX(-Math.PI / 2)
  const pos = g.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = cx + pos.getX(i)
    const z = cz + pos.getZ(i)
    pos.setXYZ(i, x, groundHeight(x, z) + lift, z)
  }
  b.pools.geo(color, g)
}

const LAMP_POLE = 0x4a565c

function buildLamps(b: ParkBuild): void {
  const k = b.solid.common
  const rnd = seeded(913)
  let count = 0
  const okAt = (x: number, z: number) =>
    surfaceAt(x, z) !== 'water' && !deckAt(x, z) && !insideObstacle(x, z, 1.6, b.extra) && signedLand(x, z, 3) >= 1 && roadDistance(x, z, 4) > ROAD_HALF + 0.4 &&
    !inGateSight(x, z, 0.8)
  for (const l of PARK_ROADS) {
    let acc = rnd() * 20
    for (let i = 0; i + 1 < l.length && count < 150; i++) {
      const [ax, az] = l[i]
      const [bx, bz] = l[i + 1]
      const len = Math.hypot(bx - ax, bz - az)
      if (len < 1e-3) continue
      const nx = -(bz - az) / len
      const nz = (bx - ax) / len
      while (acc < len) {
        const t = acc / len
        const side = count % 2 ? 1 : -1
        let x = ax + (bx - ax) * t + nx * side * (ROAD_HALF + 0.7)
        let z = az + (bz - az) * t + nz * side * (ROAD_HALF + 0.7)
        acc += 26
        // 机位前景灯杆：沿路法向外移 3.5 m（取离视轴更远的一侧），仍在前景 / 落点不可用则不立。
        const hit = inShotForeground(x, z)
        if (hit) {
          const out = Math.sign(hit.lat || 1) * Math.sign((nx * side) * hit.e.fz - (nz * side) * hit.e.fx || 1)
          x += nx * side * 3.5 * out
          z += nz * side * 3.5 * out
          if (inShotForeground(x, z)) continue
        }
        if (!okAt(x, z)) continue
        const y = groundHeight(x, z)
        const hx = x - nx * side * 0.62
        const hz = z - nz * side * 0.62
        k.cyl(LAMP_POLE, 0.1, 0.075, 3.9, 6, x, y, z)
        k.cyl(LAMP_POLE, 0.16, 0.16, 0.4, 6, x, y, z)
        k.box(LAMP_POLE, 0.08, 0.08, 0.7, x - nx * side * 0.3, y + 3.85, z - nz * side * 0.3, Math.atan2(nx, nz))
        k.box(LAMP_POLE, 0.36, 0.08, 0.36, hx, y + 3.87, hz)
        b.neon.box(0xffe2a8, 0.3, 0.16, 0.3, hx, y + 3.75, hz)
        b.glows.add(hx, y + 3.7, hz, 0xffd9a0, 0.9, rnd())
        groundHalo(b, 0xffd8a6, 6.5, hx, hz, 0.16)
        b.extra.push({ kind: 'circle', x, z, r: 0.16, label: 'lamp' })
        count++
      }
      acc -= len
    }
  }
}

// ── 树 ──────────────────────────────────────────────────────────────────

/**
 * 两段式下垂羽状棕榈叶（沿局部 +x 伸出 3.3 m）：中肋 R0→R1 上扬、R1→R3 下垂，两侧叶片略低于中肋成 V 折；
 * 正反两面各一份三角（双面可见，flat 法线）。
 */
function palmFrond(): THREE.BufferGeometry {
  const R0 = [0, 0, 0]
  const R1 = [1.5, 0.42, 0]
  const R2 = [2.55, -0.1, 0]
  const R3 = [3.3, -1.05, 0]
  const L1 = [1.38, 0.16, 0.62]
  const L2 = [2.45, -0.38, 0.5]
  const m = (p: number[]) => [p[0], p[1], -p[2]]
  const tris: number[][][] = [
    [R0, L1, R1], [R1, L1, L2], [R1, L2, R2], [R2, L2, R3],
    [R0, R1, m(L1)], [R1, m(L2), m(L1)], [R1, R2, m(L2)], [R2, R3, m(L2)],
  ]
  const pos: number[] = []
  for (const [a, b, c] of tris) pos.push(...a, ...b, ...c, ...a, ...c, ...b)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** 树冠竖向明暗（R2a 去白模感）：冠底 crownBottom → 冠顶 crownTop 线性乘到顶点色上（0 额外三角 / 0 贴图）。 */
function shadeCrown(g: THREE.BufferGeometry): void {
  g.computeBoundingBox()
  const bb = g.boundingBox
  const P = g.attributes.position
  const C = g.attributes.color
  if (!bb || !C) return
  const y0 = bb.min.y
  const span = Math.max(0.01, bb.max.y - y0)
  const { crownBottom: lo, crownTop: hi } = MLD_FOLIAGE
  for (let i = 0; i < P.count; i++) {
    const m = lo + (hi - lo) * Math.min(1, Math.max(0, (P.getY(i) - y0) / span))
    C.setXYZ(i, C.getX(i) * m, C.getY(i) * m, C.getZ(i) * m)
  }
  C.needsUpdate = true
}

function treeGeometry(kind: TreeKind): THREE.BufferGeometry {
  // 树干一桶、树冠一桶：只给冠做顶亮底暗渐变，再并回单几何（实例化 DC 不变）。
  const trunkB = new Bucket()
  const crownB = new Bucket()
  const t = new Kit(trunkB)
  const k = new Kit(crownB)
  const trunk = 0x6b4a32
  switch (kind) {
    case 'round':
      t.cyl(trunk, 0.2, 0.14, 2.4, 5, 0, 0, 0, 0, 0, 0, true)
      k.geo(0x4f8a3a, new THREE.IcosahedronGeometry(1.9, 0), 0, 3.5, 0)
      k.geo(0x5c9a44, new THREE.IcosahedronGeometry(1.35, 0), 0.7, 4.5, 0.35)
      break
    case 'maple':
      t.cyl(0x5a3a28, 0.18, 0.12, 2.2, 5, 0, 0, 0, 0, 0, 0, true)
      k.geo(0xc4462a, new THREE.IcosahedronGeometry(1.7, 0), 0, 3.2, 0)
      k.geo(0xdc6a2e, new THREE.IcosahedronGeometry(1.2, 0), -0.5, 4.1, 0.3)
      break
    case 'conifer':
      t.cyl(0x5a3e2a, 0.16, 0.1, 1.6, 5, 0, 0, 0, 0, 0, 0, true)
      k.cone(0x2f5a35, 2.0, 3.2, 7, 0, 1.1, 0)
      k.cone(0x37663b, 1.55, 2.8, 7, 0, 2.7, 0)
      k.cone(0x417244, 1.05, 2.4, 7, 0, 4.2, 0)
      break
    case 'palm': {
      let y = 0
      let x = 0
      for (let i = 0; i < 3; i++) {
        t.cyl(0x8a6a48, 0.2 - i * 0.03, 0.17 - i * 0.03, 2.2, 6, x, y, 0, 0, 0, -0.08 * (i + 1), true)
        y += 2.18
        x += 0.18 * (i + 1)
      }
      // 冠：8 片两段式下垂羽状叶（内段上扬 → 外段下垂）+ 2 片上举嫩叶 + 冠心
      k.ball(0x6a5a3a, 0.32, x, y + 0.05, 0, 6, 4, 0.8)
      for (let f = 0; f < 8; f++) {
        const a = (f / 8) * Math.PI * 2 + (f % 2) * 0.18
        k.at(x, y + 0.08, 0, a, 0, f % 3 === 0 ? 0.12 : -0.04, f % 2 ? 0.9 : 1.06).geo(f % 2 ? 0x3d8636 : 0x4f9a42, palmFrond())
      }
      for (let f = 0; f < 2; f++) k.at(x, y + 0.15, 0, f * Math.PI + 0.7, 0, 0.75, 0.62).geo(0x6aae4c, palmFrond())
      break
    }
    case 'willow':
      t.cyl(0x5e4632, 0.22, 0.15, 2.6, 5, 0, 0, 0, 0, 0, 0, true)
      k.geo(0x7aa24e, new THREE.IcosahedronGeometry(1.9, 0), 0, 3.9, 0)
      k.cyl(0x86ac58, 2.5, 1.5, 3.0, 8, 0, 1.2, 0, 0, 0, 0, true)
      break
    case 'bush':
      k.geo(0xffffff, new THREE.IcosahedronGeometry(1, 0).scale(1, 0.72, 1), 0, 0.55, 0)
      break
  }
  const crown = crownB.build()
  if (crown) {
    shadeCrown(crown)
    trunkB.add(crown, new THREE.Matrix4(), 0xffffff, 0, true)
  }
  const g = trunkB.build()
  return g ?? new THREE.BufferGeometry()
}

const TREE_CAP: Record<TreeKind, number> = { round: 175, conifer: 130, palm: 54, willow: 40, maple: 40, bush: 210 }
const FLOWER = [0xe05a78, 0xc8304a, 0xf08aa0, 0xffffff] as const
const BUSH_GREEN = [0x4f8a3a, 0x5a9444, 0x46803a] as const

/** 非实心占地（广场 / 池 / 赛道）不种树。 */
const NO_TREE_SITES: readonly MldSite[] = [
  MLD_SITES.folkPlaza, MLD_SITES.marcoPlaza, MLD_SITES.surfPool, MLD_SITES.laserPool, MLD_SITES.magicCastle,
  MLD_SITES.canyonCave, MLD_SITES.kart, MLD_SITES.cruisePier,
]

function inSite(s: MldSite, x: number, z: number, pad: number): boolean {
  if (s.r !== undefined) return Math.hypot(x - s.x, z - s.z) < s.r + pad
  const c = Math.cos(s.rot ?? 0)
  const sn = Math.sin(s.rot ?? 0)
  const dx = x - s.x
  const dz = z - s.z
  const lx = dx * c - dz * sn
  const lz = dx * sn + dz * c
  return Math.abs(lx) < (s.hw ?? 1) + pad && Math.abs(lz) < (s.hd ?? 1) + pad
}

export function plantTrees(b: ParkBuild): void {
  const rnd = seeded(77101)
  const cand: Record<TreeKind, TreeSpot[]> = { round: [], conifer: [], palm: [], willow: [], maple: [], bush: [] }
  const [mtX, mtZ] = P(-40, -120)
  const pacCorners: readonly XZ[] = [P(60, -75), P(175, -75), P(60, 60), P(175, 60)]
  let pacMinX = Infinity
  let pacMaxX = -Infinity
  let pacMinZ = Infinity
  let pacMaxZ = -Infinity
  for (const [cx, cz] of pacCorners) {
    if (cx < pacMinX) pacMinX = cx
    if (cx > pacMaxX) pacMaxX = cx
    if (cz < pacMinZ) pacMinZ = cz
    if (cz > pacMaxZ) pacMaxZ = cz
  }
  const SP = 7
  for (let z = GRID.z0 + 3; z < GRID.z0 + (GRID.nz - 1) * GRID.step - 3; z += SP) {
    for (let x = GRID.x0 + 3; x < GRID.x0 + (GRID.nx - 1) * GRID.step - 3; x += SP) {
      const px = x + (rnd() - 0.5) * SP * 0.9
      const pz = z + (rnd() - 0.5) * SP * 0.9
      const roll = rnd()
      const roll2 = rnd()
      const surf = surfaceAt(px, pz)
      if (surf === 'water') continue
      if (insideRing(PLAN.parkingLot, px, pz)) continue
      const sl = signedLand(px, pz, 8)
      if (sl < 1.4) continue
      if (deckAt(px, pz)) continue
      if (b.clear.some(c => Math.hypot(px - c.x, pz - c.z) < c.r)) continue
      if (blocksShot(px, pz) || inGateSight(px, pz, 3)) continue
      if (NO_TREE_SITES.some(s => inSite(s, px, pz, 1.5))) continue
      if (insideObstacle(px, pz, 1.4, b.extra)) continue
      const rd = roadDistance(px, pz, 8)
      if (rd < ROAD_HALF + 1.4) continue
      if (surf === 'outer') {
        if (PLAN.s202Roads.some(l => distToPolyline(l, px, pz, 8) < S202_HALF + 2)) continue
        const grove = noise2(px * 0.012 + 4, pz * 0.012 - 2)
        if (roll < (grove > 0.68 ? 0.22 : 0.025)) cand.round.push(spot(px, pz, 0.9 + roll2 * 0.5, rnd))
        continue
      }
      const dh = Math.hypot(px - HILL.x, pz - HILL.z)
      if (dh < HILL.r - 2) {
        if (dh < 9) continue
        if (roll < 0.85) (roll2 < 0.8 ? cand.conifer : cand.round).push(spot(px, pz, 0.9 + rnd() * 0.5, rnd))
        continue
      }
      if (canyonRock(px, pz) > 3) {
        if (roll < 0.22) (roll2 < 0.6 ? cand.conifer : cand.bush).push(spot(px, pz, 0.7 + rnd() * 0.4, rnd, BUSH_GREEN))
        continue
      }
      if (woodsAt(px, pz) > 0) {
        if (roll < 0.7) (roll2 < 0.75 ? cand.round : cand.conifer).push(spot(px, pz, 0.9 + rnd() * 0.5, rnd))
        continue
      }
      const shoreBand = sl < 6
      const west = px < mtX
      if (west && pz < mtZ) {
        // 曼佗罗园：茶花谷 / 红枫步道 / 岸边垂柳
        if (shoreBand && roll < 0.3) cand.willow.push(spot(px, pz, 0.9 + rnd() * 0.3, rnd))
        else if (roll < 0.38) {
          if (roll2 < 0.5) cand.bush.push(spot(px, pz, 0.8 + rnd() * 0.5, rnd, FLOWER))
          else if (roll2 < 0.78) cand.maple.push(spot(px, pz, 0.85 + rnd() * 0.35, rnd))
          else cand.round.push(spot(px, pz, 0.9 + rnd() * 0.4, rnd))
        }
        continue
      }
      const pacific = px > pacMinX && px < pacMaxX && pz > pacMinZ && pz < pacMaxZ
      if (pacific) {
        if (roll < (shoreBand ? 0.3 : 0.14)) cand.palm.push(spot(px, pz, 0.85 + rnd() * 0.35, rnd))
        else if (roll < 0.2) cand.bush.push(spot(px, pz, 0.8 + rnd() * 0.4, rnd, BUSH_GREEN))
        continue
      }
      if (shoreBand && roll < 0.14) {
        ;(roll2 < 0.6 ? cand.willow : cand.maple).push(spot(px, pz, 0.85 + rnd() * 0.3, rnd))
        continue
      }
      if (roll < 0.06) cand.round.push(spot(px, pz, 0.85 + rnd() * 0.45, rnd))
      else if (roll < 0.13) {
        // R3b：gate / china 草坪上的单色花丛（红 / 粉二十面体）远看像倒地的伞 / 怪石 —— 两区改绿灌丛，花色交给花坛件。
        // spot() 无论色板都消耗同样多的随机数，树位与其他区花丛逐位不变。
        const zone = zoneAt(px, pz)
        const plain = zone === 'gate' || zone === 'china'
        cand.bush.push(spot(px, pz, 0.7 + rnd() * 0.5, rnd, roll2 < 0.3 && !plain ? FLOWER : BUSH_GREEN))
      }
    }
  }
  for (const kind of TREE_KINDS) {
    const list = cand[kind]
    // 均匀抽样到上限（避免按扫描顺序截断造成南北偏置）。
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      const t = list[i]
      list[i] = list[j]
      list[j] = t
    }
    const keep = list.slice(0, TREE_CAP[kind])
    b.trees[kind].push(...keep)
    if (kind !== 'bush') {
      for (const t of keep) if (surfaceAt(t.x, t.z) === 'park') b.extra.push({ kind: 'circle', x: t.x, z: t.z, r: 0.28 * t.s, label: 'tree' })
    }
  }
  buildTreeMeshes(b)
}

function spot(x: number, z: number, s: number, rnd: () => number, palette?: readonly number[]): TreeSpot {
  const t: TreeSpot = { x, z, s, rot: rnd() * Math.PI * 2, tint: 0.86 + rnd() * 0.24 }
  if (palette) t.color = palette[Math.floor(rnd() * palette.length)]
  return t
}

function buildTreeMeshes(b: ParkBuild): void {
  const mat = b.toon.toon
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const pos = new THREE.Vector3()
  const scl = new THREE.Vector3()
  const col = new THREE.Color()
  for (const kind of TREE_KINDS) {
    const spots = b.trees[kind]
    if (!spots.length) continue
    const geo = treeGeometry(kind)
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length)
    mesh.name = `mld-trees-${kind}`
    spots.forEach((t, i) => {
      q.setFromAxisAngle(up, t.rot)
      pos.set(t.x, (t.y ?? groundHeight(t.x, t.z)) - 0.05, t.z)
      scl.setScalar(t.s)
      m.compose(pos, q, scl)
      mesh.setMatrixAt(i, m)
      if (t.color !== undefined) col.setHex(t.color).multiplyScalar(t.tint)
      else col.setRGB(t.tint, t.tint, t.tint)
      mesh.setColorAt(i, col)
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
    tagMesh(mesh, { cast: kind !== 'bush', receive: true, reflect: kind !== 'bush' })
    b.root.add(mesh)
  }
}

// ── 入口 ────────────────────────────────────────────────────────────────

export interface Landscape {
  readonly ground: THREE.Mesh | null
  readonly walls: THREE.Mesh | null
  readonly skyline: THREE.Mesh | null
  /** 地面着色器夜度（R3b：草地随夜压暗）。 */
  readonly groundNight: { value: number }
}

export function buildLandscape(b: ParkBuild): Landscape {
  const groundS = new Stream()
  const wallS = new Stream()
  buildFineTerrain(groundS, wallS)
  buildParapets(wallS)
  const center = buildCoarseRing(groundS)

  // R2a：地面 1 DC（区号图 RG8 + 程序铺装 / 草坪色斑 / 路缘线）；墙脚 AO 高度场供全部 MldToon 共用。
  b.textures.push(installHeightField(b.toon, b.root.position.y))
  const { material: groundMat, texture: groundTex, night: groundNight } = createGround(b.toon)
  b.textures.push(groundTex)
  const ground = b.addMesh(groundS.geometry(), groundMat, { name: 'mld-terrain', receive: true, reflect: true })

  // 驳岸 / 崖壁：条石纹样（世界坐标、随距离淡出），深度偏移压住与地面的接缝。
  const wallMat = b.toon.make({ key: 'wall', fixedPattern: 'ashlar', polygonOffset: [-1, -1] })
  const walls = b.addMesh(wallS.geometry(), wallMat, { name: 'mld-shore-walls', cast: true, receive: true, reflect: true })

  b.addMesh(buildFarDisc(center), groundMat, { name: 'mld-far-ground', reflect: false })

  // 群峰剪影环（≤ 3k tris，替换 ≈ 16k 的立体孤峰）：近峰深青绿、远峰淡紫灰，进倒影层。
  const skyline = b.addMesh(buildSkyline(), b.toon.make({ key: 'skyline', side: THREE.DoubleSide }), { name: 'mld-skyline', reflect: true })

  buildPaving(b)
  buildLamps(b)
  return { ground, walls, skyline, groundNight }
}
