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
import { MLD_PARK, MLD_SITES, type MldSite } from '../contract.ts'
import { RELIEF_PARAPET_H, RELIEF_PARAPET_T, RELIEF_WALL_INNER, bindZoneClaims, deckAt, insideObstacle, planZoneAt, reliefWalls, type ReliefWall } from '../collision.ts'
import { volcanoScopes } from './relief.ts'
import { Bucket, Kit } from '../kit.ts'
import { TREE_KINDS, seeded, tagMesh, type ParkBuild, type TreeKind, type TreeSpot } from './build.ts'
import { P, PLAN } from './plan.ts'
import { distToPolyline, insideRing, type XZ } from './survey.ts'
import {
  COARSE, GRID, HILL, WALL_FOOT_Y, WATER_Y,
  canyonRock, coarseLines, coarseNodeHeight, groundHeight, hillHeight, inCanyon, mantuoluoSlope, noise2,
  inFineGrid, signedLand, smoothstep, surfaceAt, terrainCache, woodsAt,
} from './terrain.ts'
import { MLD_FOLIAGE, MLD_GROUND_STYLES, MLD_TERRAIN } from './style/palette.ts'
import { ROAD_HALF, S202_HALF, createGround, insideGroundMap, installHeightField } from './style/ground.ts'
import { buildSkyline } from './base/skyline.ts'
import { inGateSight } from './lands/gate/spec.ts'
import { LAMP_R, PARK_ROADS, SHOT_EYES, lampObstacle, lampSpots, roadDistance } from './dress/park-roads.ts'
import { mazeYield } from './dress/queue-maze.ts'
import { PHOTO_SITE } from './play/games/sites.ts'
import { nearPhoto } from './play/games/photo/rules.ts'
import { linearRgb } from './style/toon.ts'
import { TERRACE_SHORE_FACE, TERRACE_SHORE_WET, isMasonryShore, shoreKind, type ShoreKind } from './shore-kind.ts'
import { buildFloraTreeGeometry } from './flora/tree-geo.ts'
import { createFoliageMaterial } from './flora/foliage-mat.ts'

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

/** 城台驳岸立面色（shore-kind.ts，同压顶矮墙）。 */
const TERRACE_FACE = rgb(TERRACE_SHORE_FACE)
const TERRACE_WET = rgb(TERRACE_SHORE_WET)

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
 * 驳岸立面出网格（类别见 shore-kind.ts：青灰条石低岸 / 城台石砌驳岸 / 峡谷、灰岩崖壁）。
 * 4 m 网格逐三角切出的岸线段平均才 1.9 m；石砌段（6△ / 段，占九成）同类按交点首尾串成链，
 * 链上贪心并成直段：中间折点离直线 ≤ SHORE_MERGE_XZ、高差 ≤ SHORE_MERGE_Y，压顶内沿地面也贴着直线（同容差）才并。
 * 地面网格岸线不动，只是立面 + 压顶换成更长的直段：1365 段 → ≈ 620 段，驳岸网格 8.5k△ → 4.1k△（主画面 / 倒影 / 阴影三处）。
 * 崖壁段（2△ / 段、按层理换色）原样逐段出。
 */
function buildShoreWalls(walls: Stream, cuts: readonly ShoreCut[]): void {
  const UP: RGB = [0, 1, 0]
  const masonry = new Map<ShoreKind, ShoreCut[]>()
  for (const s of cuts) {
    if (Math.hypot(s.q.x - s.p.x, s.q.z - s.p.z) < 0.05) continue
    const kind = shoreKind(s.p, s.q)
    if (!isMasonryShore(kind)) {
      shoreWall(walls, s.p, s.q, s.wx, s.wz, UP, kind)
      continue
    }
    const group = masonry.get(kind)
    if (group) group.push(s)
    else masonry.set(kind, [s])
  }
  for (const [kind, low] of masonry) mergeShoreChains(walls, low, kind, UP)
}

/** 同类石砌岸段串链并段（见 buildShoreWalls）。 */
function mergeShoreChains(walls: Stream, low: readonly ShoreCut[], kind: ShoreKind, UP: RGB): void {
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
      shoreWall(walls, p, q, (p.x + q.x) / 2 + sx, (p.z + q.z) / 2 + sz, UP, kind)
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

/** 驳岸 / 崖壁立面（+ 石砌岸压顶条石）。 */
function shoreWall(walls: Stream, p: TV, q: TV, wx: number, wz: number, up: RGB, kind: ShoreKind): void {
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
  const low = isMasonryShore(kind)
  const colTop = kind === 'quay' ? C.stone : kind === 'terrace' ? TERRACE_FACE : kind === 'canyon' ? (Math.floor(top / 1.7) % 2 ? C.rockRed : C.rockRed2) : C.lime
  const colBot = kind === 'quay' ? C.stoneWet : kind === 'terrace' ? TERRACE_WET : kind === 'canyon' ? C.redWet : C.limeWet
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

/**
 * §20 火山登顶矮墙：玄武岩（同 style/ground RELIEF_STONE.lavaA / lavaB 一族）+ 压顶略浅；观景台台沿加铁扶手（移动档不出扶手）。
 */
const VOLCANO_PAD = 'pacific-volcano:'
const VOLCANO_PARAPET = { face: 0x5a4f4a, faceLo: 0x403835, cap: 0x6e655e, rail: 0x2f2c2a } as const
/** 扶手离矮墙顶（m，矮墙 0.62 + 0.42 ≈ 1.05 m 护栏高）与扶手 / 立杆截面边长（m）。 */
const RAIL_H = 0.42
const RAIL_W = 0.06

/** 压顶矮墙并段：同一条边上相邻段顶高偏离直线不超过该值就并成一段（米）。 */
const PARAPET_MERGE_TOL = 0.05

/**
 * 台地挡土墙顶一圈压顶矮墙（collision.reliefWalls：碰撞盒同一张表，已去掉坡道口 / 台阶口 / 桥头 / 临水 / 骑城墙 / 落差 < 0.8 m 段；
 * 表尾的城台临水岸段 / 墙脚入水台边同样式出，见 shore-kind.shoreParapetWalls）：
 * 外立面下探 0.5 m 压住挡土墙坡面接缝，3 面 6 三角，进驳岸网格（同材质条石纹，0 新增 DC）。
 * 碰撞仍按 2 m 一段；渲染把同一条边上首尾相接、顶高近乎共线（偏差 ≤ PARAPET_MERGE_TOL）的段并成一段——条石纹按世界坐标，
 * 看不出差别；393 段 2.4k△ → 101 段 0.6k△，主画面 / 倒影 / 阴影三处都省（内侧面下沿多压 5 cm 盖住并段容差）。
 */
function buildParapets(walls: Stream, desktop: boolean): number {
  const stone = { face: rgb(0xb3a994), faceLo: rgb(0x8f8574), cap: C.coping }
  const basalt = { face: rgb(VOLCANO_PARAPET.face), faceLo: rgb(VOLCANO_PARAPET.faceLo), cap: rgb(VOLCANO_PARAPET.cap) }
  const iron = rgb(VOLCANO_PARAPET.rail)
  const up: RGB = [0, 1, 0]
  const o = PARAPET_IN
  const t = PARAPET_T
  const topAt = (p: XZ, nx: number, nz: number) => groundHeight(p[0] - nx * o, p[1] - nz * o)
  let n = 0
  /** 竖杆 + 扶手（观景台台沿）：矮墙顶上 RAIL_H 一道铁扶手，两端立杆。 */
  const rail = (a: XZ, b: XZ, ya: number, yb: number, nx: number, nz: number, postA: boolean, postB: boolean) => {
    const w = RAIL_W / 2
    const cx = (p: XZ) => [p[0] - nx * o, p[1] - nz * o]
    const [ax, az] = cx(a)
    const [bx, bz] = cx(b)
    const ta = ya + PARAPET_H
    const tb = yb + PARAPET_H
    const ra = ta + RAIL_H
    const rb = tb + RAIL_H
    // 扶手：顶面 + 内外两面
    const oA = [ax + nx * w, ra, az + nz * w]
    const oB = [bx + nx * w, rb, bz + nz * w]
    const iA = [ax - nx * w, ra, az - nz * w]
    const iB = [bx - nx * w, rb, bz - nz * w]
    const oA0 = [oA[0], ra - RAIL_W, oA[2]]
    const oB0 = [oB[0], rb - RAIL_W, oB[2]]
    const iA0 = [iA[0], ra - RAIL_W, iA[2]]
    const iB0 = [iB[0], rb - RAIL_W, iB[2]]
    walls.flatTri(oA, oB, iA, up, iron, iron, iron)
    walls.flatTri(oB, iB, iA, up, iron, iron, iron)
    walls.flatTri(oA, oA0, oB, [nx, 0, nz], iron, iron, iron)
    walls.flatTri(oB, oA0, oB0, [nx, 0, nz], iron, iron, iron)
    walls.flatTri(iA, iB, iA0, [-nx, 0, -nz], iron, iron, iron)
    walls.flatTri(iB, iB0, iA0, [-nx, 0, -nz], iron, iron, iron)
    n += 6
    const len = Math.hypot(bx - ax, bz - az) || 1
    const ux = (bx - ax) / len
    const uz = (bz - az) / len
    const post = (px: number, pz: number, y0: number, y1: number) => {
      const c: [number, number][] = [[-w, -w], [w, -w], [w, w], [-w, w]]
      for (let k = 0; k < 4; k++) {
        const [s0, l0] = c[k]
        const [s1, l1] = c[(k + 1) % 4]
        const p0 = [px + ux * s0 + nx * l0, y0, pz + uz * s0 + nz * l0]
        const p1 = [px + ux * s1 + nx * l1, y0, pz + uz * s1 + nz * l1]
        const q0 = [p0[0], y1, p0[2]]
        const q1 = [p1[0], y1, p1[2]]
        const mx = (s0 + s1) / 2
        const ml = (l0 + l1) / 2
        const want: RGB = [ux * mx + nx * ml, 0, uz * mx + nz * ml]
        walls.flatTri(p0, p1, q0, want, iron, iron, iron)
        walls.flatTri(p1, q1, q0, want, iron, iron, iron)
      }
      n += 8
    }
    if (postA) post(ax, az, ta, ra)
    if (postB) post(bx, bz, tb, rb)
  }
  const emit = (a: XZ, b: XZ, ya: number, yb: number, nx: number, nz: number, col: typeof stone, capA: boolean, capB: boolean) => {
    const { face, faceLo, cap } = col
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
    if (capA || capB) {
      const len = Math.hypot(bx - ax, bz - az) || 1
      const ux = (bx - ax) / len
      const uz = (bz - az) / len
      if (capA) {
        walls.flatTri(oA, iA, oA0, [-ux, 0, -uz], face, face, faceLo)
        walls.flatTri(iA, iA0, oA0, [-ux, 0, -uz], face, faceLo, faceLo)
        n += 2
      }
      if (capB) {
        walls.flatTri(oB, iB, oB0, [ux, 0, uz], face, face, faceLo)
        walls.flatTri(iB, iB0, oB0, [ux, 0, uz], face, faceLo, faceLo)
        n += 2
      }
    }
  }
  // 当前并段：首段 w（朝向 / 台地）、起止点、各节点（含起点）沿边距离 s 与顶高 y；首端 trimA/capA 与末端 trimB/capB 供全部矮墙渲染
  type Run = { w: ReliefWall; a: XZ; b: XZ; s: number[]; y: number[]; trimA: number; trimB: number; capA: boolean; capB: boolean }
  let run: Run | null = null
  // 观景台扶手立杆：每段起点一根，台沿断开（入口两头）处终点补一根
  let lastRailEnd: XZ | null = null
  const flush = () => {
    if (run) {
      const r: Run = run
      const volcano = r.w.pad.startsWith(VOLCANO_PAD)
      let a = r.a
      let b = r.b
      let ya = r.y[0]
      let yb = r.y[r.y.length - 1]
      if (r.trimA > 0 || r.trimB > 0) {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (len > r.trimA + r.trimB + 1e-4) {
          const ux = (b[0] - a[0]) / len
          const uz = (b[1] - a[1]) / len
          if (r.trimA > 0) {
            a = [a[0] + ux * r.trimA, a[1] + uz * r.trimA]
            ya = topAt(a, r.w.nx, r.w.nz)
          }
          if (r.trimB > 0) {
            b = [b[0] - ux * r.trimB, b[1] - uz * r.trimB]
            yb = topAt(b, r.w.nx, r.w.nz)
          }
        }
      }
      emit(a, b, ya, yb, r.w.nx, r.w.nz, volcano ? basalt : stone, r.capA, r.capB)
      if (desktop && volcano && r.w.pad.endsWith(':deck')) {
        const postA = !lastRailEnd || Math.hypot(lastRailEnd[0] - a[0], lastRailEnd[1] - a[1]) > 0.35
        rail(a, b, ya, yb, r.w.nx, r.w.nz, postA, true)
        lastRailEnd = b
      }
    }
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
        r.trimB = w.trimB ?? 0
        r.capB = Boolean(w.capB)
        continue
      }
    }
    flush()
    run = {
      w,
      a: w.a,
      b: w.b,
      s: [0, Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])],
      y: [topAt(w.a, w.nx, w.nz), yb],
      trimA: w.trimA ?? 0,
      trimB: w.trimB ?? 0,
      capA: Boolean(w.capA),
      capB: Boolean(w.capB),
    }
  }
  flush()
  n += buildScopes(walls)
  return n
}

/** §20 观景台投币望远镜漆色（铁件同扶手）。 */
const SCOPE_PAINT = 0x3d6b66

/**
 * §20 观景台投币望远镜（无字，两档均出，对应 collision.reliefAll 静态碰撞圆）：
 * 立柱 + 镜头箱 + 上仰镜筒（朝外）+ 目镜（朝锥心），4 个定向方盒直接进 walls 网格
 * （放进片区 kit 会按网格散件新开一簇 = 多 DC，因此进 walls 保持 0 新 DC），38△/架。
 */
function buildScopes(walls: Stream): number {
  const iron = rgb(VOLCANO_PARAPET.rail)
  const paint = rgb(SCOPE_PAINT)
  let n = 0
  /** 定向方盒：中心 c、三条互相垂直的半轴 a / s / h；caps = 出 ±h 哪几面（'none' / 'top' / 'both'）。 */
  const cuboid = (c: number[], a: number[], s: number[], h: number[], col: RGB, caps: 'none' | 'top' | 'both') => {
    const axes = [a, s, h]
    const at = (u: number[]) => [0, 1, 2].map((d) => c[d] + a[d] * u[0] + s[d] * u[1] + h[d] * u[2])
    const quad = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
    for (let ax = 0; ax < 3; ax++) {
      for (const sg of [-1, 1]) {
        if (ax === 2 && (caps === 'none' || (caps === 'top' && sg < 0))) continue
        const o = [(ax + 1) % 3, (ax + 2) % 3]
        const p = quad.map(([i, j]) => {
          const u = [0, 0, 0]
          u[ax] = sg
          u[o[0]] = i
          u[o[1]] = j
          return at(u)
        })
        const v = axes[ax]
        const want: RGB = [v[0] * sg, v[1] * sg, v[2] * sg]
        walls.flatTri(p[0], p[1], p[2], want, col, col, col)
        walls.flatTri(p[0], p[2], p[3], want, col, col, col)
        n += 2
      }
    }
  }
  const scale = (v: number[], k: number) => v.map((x) => x * k)
  for (const { x, z, ux, uz } of volcanoScopes()) {
    const y0 = groundHeight(x, z)
    const u = [ux, 0, uz]
    const v = [-uz, 0, ux]
    const up = [0, 1, 0]
    cuboid([x, y0 + 0.49, z], scale(u, 0.06), scale(v, 0.06), scale(up, 0.49), iron, 'none')
    cuboid([x, y0 + 1.08, z], scale(u, 0.15), scale(v, 0.16), scale(up, 0.12), paint, 'top')
    const p = 0.16
    const t = [ux * Math.cos(p), Math.sin(p), uz * Math.cos(p)]
    const tn = [-ux * Math.sin(p), Math.cos(p), -uz * Math.sin(p)]
    const tc = [x + t[0] * 0.24, y0 + 1.13 + t[1] * 0.24, z + t[2] * 0.24]
    cuboid(tc, scale(t, 0.2), scale(v, 0.065), scale(tn, 0.065), paint, 'top')
    cuboid([x - ux * 0.19, y0 + 1.13, z - uz * 0.19], scale(u, 0.04), scale(v, 0.11), scale(up, 0.045), iron, 'top')
  }
  return n
}

// ── 粗网格外圈 + 远景地盘 ─────────────────────────────────────────────────

function buildCoarseRing(ground: Stream): THREE.Vector2 {
  const S = COARSE.step
  const xs = coarseLines('x')
  const zs = coarseLines('z')
  const node = (i: number, j: number): TV => {
    const x = xs[i]
    const z = zs[j]
    const edge = Math.min(i, xs.length - 1 - i, j, zs.length - 1 - j)
    const s = surfaceAt(x, z)
    // 园外灵湖湖底压到水面下（洞边节点仍取 coarseNodeHeight，与细网格边对缝）：岸线由水面切出斜线，不是 48 m 方格锯齿
    const h = s === 'water' && !inFineGrid(x, z) ? WATER_Y - 1.5 : coarseNodeHeight(x, z) * smoothstep(0, 5, edge)
    return { x, z, y: h, s: s === 'water' ? -1 : 1, c: groundColor(x, z, h, 0, 2), n: [0, 1, 0] }
  }
  const grid = zs.map((_, j) => xs.map((_, i) => node(i, j)))
  for (let j = 0; j + 1 < zs.length; j++) {
    for (let i = 0; i + 1 < xs.length; i++) {
      if (inFineGrid(xs[i], zs[j]) && inFineGrid(xs[i + 1], zs[j + 1])) continue
      const a = grid[j][i]
      const b = grid[j][i + 1]
      const c = grid[j + 1][i]
      const d = grid[j + 1][i + 1]
      if (a.s < 0 && b.s < 0 && c.s < 0 && d.s < 0) continue
      for (const t of [[a, c, b], [b, c, d]]) {
        const [p, q, r] = t
        ground.flatTri([p.x, p.y, p.z], [q.x, q.y, q.z], [r.x, r.y, r.z], [0, 1, 0], p.c, q.c, r.c)
      }
    }
  }
  // 远景地盘圆心沿用原 round 洞口中心（不随插线挪）
  return new THREE.Vector2(GRID.x0 + (Math.round((GRID.nx - 1) * GRID.step / S) * S) / 2, GRID.z0 + (Math.round((GRID.nz - 1) * GRID.step / S) * S) / 2)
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

// 园路距离 / 路灯位是纯数据（dress/park-roads.ts，迷宫规划预占同一份灯位）。
export { PARK_ROADS, roadDistance } from './dress/park-roads.ts'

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
  for (const l of lampSpots(b.extra)) {
    // 灯杆压到排队迷宫就不立（迷宫先排，dress/queue-maze mazeYield；其余灯位逐盏不变）
    if (mazeYield(l.x, l.z, LAMP_R)) continue
    const { x, z, hx, hz, nx, nz, side } = l
    const y = groundHeight(x, z)
    k.cyl(LAMP_POLE, 0.1, 0.075, 3.9, 6, x, y, z)
    k.cyl(LAMP_POLE, 0.16, 0.16, 0.4, 6, x, y, z)
    k.box(LAMP_POLE, 0.08, 0.08, 0.7, x - nx * side * 0.3, y + 3.85, z - nz * side * 0.3, Math.atan2(nx, nz))
    k.box(LAMP_POLE, 0.36, 0.08, 0.36, hx, y + 3.87, hz)
    b.neon.box(0xffe2a8, 0.3, 0.16, 0.3, hx, y + 3.75, hz)
    b.glows.add(hx, y + 3.7, hz, 0xffd9a0, 0.9, l.phase)
    groundHalo(b, 0xffd8a6, 6.5, hx, hz, 0.16)
    b.extra.push(lampObstacle(l))
  }
}

// ── 树 ──────────────────────────────────────────────────────────────────

/**
 * M3 精细植被：每类模板 ≈ 150–360△（全园 InstancedMesh，DC 不变）。
 * 球化树冠用 Foliage Normal Transfer（foliageNormals）：低模球簇的法线朝冠心外方向混合，
 * 受光如一整颗蓬松大球（旷野之息 / 宫崎骏树冠），轮廓靠多团错落 + 顶亮底暗色差撑起来。
 */

/** 树冠法线球化：把顶点法线朝「冠心 → 顶点」外向混合 strength；minY 以下的顶点（垂柳柳条等）保持原法线。 */
function foliageNormals(g: THREE.BufferGeometry, cx: number, cy: number, cz: number, strength: number, minY = -Infinity): void {
  const P = g.attributes.position
  const N = g.attributes.normal
  for (let i = 0; i < P.count; i++) {
    if (P.getY(i) < minY) continue
    let rx = P.getX(i) - cx
    let ry = P.getY(i) - cy
    let rz = P.getZ(i) - cz
    const rl = Math.hypot(rx, ry, rz) || 1
    rx /= rl
    ry /= rl
    rz /= rl
    let nx = N.getX(i) + (rx - N.getX(i)) * strength
    let ny = N.getY(i) + (ry - N.getY(i)) * strength
    let nz = N.getZ(i) + (rz - N.getZ(i)) * strength
    const nl = Math.hypot(nx, ny, nz) || 1
    N.setXYZ(i, nx / nl, ny / nl, nz / nl)
  }
  N.needsUpdate = true
}

/**
 * 5 段弧弯羽状棕榈叶（沿局部 +x 伸出 3.4 m）：中肋先上扬后自然下垂；
 * 每段两侧各一枚锯齿小叶（长短交错 = 羽裂轮廓），叶尖随段序下垂；双面各一份三角。20△ / 片。
 */
function palmFrond(): THREE.BufferGeometry {
  const rib = [
    [0, 0, 0], [0.72, 0.36, 0], [1.5, 0.44, 0], [2.25, 0.2, 0], [2.92, -0.34, 0], [3.38, -1.08, 0],
  ]
  const pos: number[] = []
  for (let i = 0; i < 5; i++) {
    const a = rib[i]
    const b = rib[i + 1]
    const mx = (a[0] + b[0]) / 2
    const my = (a[1] + b[1]) / 2
    const len = (0.66 - i * 0.085) * (i % 2 ? 0.76 : 1)
    const droop = 0.1 + i * 0.07
    for (const s of [-1, 1]) {
      const tip = [mx + 0.16, my - droop, s * len]
      pos.push(...a, ...b, ...tip, ...a, ...tip, ...b)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** 松针裙摆：顶心扇面 + 交错锯齿外缘（针尖下垂 / 缺口上收）+ 底面暗色扇（树下仰视不穿帮）。40△ / 层。 */
function needleSkirt(r: number, h: number, tips = 10): THREE.BufferGeometry {
  const n = tips * 2
  const ring: number[][] = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const tip = i % 2 === 0
    const rr = tip ? r : r * 0.78
    ring.push([Math.cos(a) * rr, tip ? -0.16 : 0.1, Math.sin(a) * rr])
  }
  const apex = [0, h, 0]
  const under = [0, h * 0.5, 0]
  const pos: number[] = []
  const col: number[] = []
  for (let i = 0; i < n; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    pos.push(...apex, ...b, ...a)
    col.push(1, 1, 1, 1, 1, 1, 1, 1, 1)
    pos.push(...under, ...a, ...b)
    col.push(0.42, 0.42, 0.42, 0.42, 0.42, 0.42, 0.42, 0.42, 0.42)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.computeVertexNormals()
  return g
}

/** 垂柳柳条：2 段微弯外展薄条（双面），8△ / 条；shadeCrown 再把条梢压暗。 */
function willowStrand(len: number): THREE.BufferGeometry {
  const w = 0.09
  const A = [[0, 0, -w], [0.14, -len * 0.55, -w * 0.8], [0.34, -len, -w * 0.5]]
  const B = [[0, 0, w], [0.14, -len * 0.55, w * 0.8], [0.34, -len, w * 0.5]]
  const pos: number[] = []
  for (let i = 0; i < 2; i++) {
    const a0 = A[i], b0 = B[i], a1 = A[i + 1], b1 = B[i + 1]
    pos.push(...a0, ...b0, ...a1, ...b0, ...b1, ...a1)
    pos.push(...a0, ...a1, ...b0, ...b0, ...a1, ...b1)
  }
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
  // 树干一桶、树冠一桶：冠先做球化法线再做顶亮底暗渐变，并回单几何（实例化 DC 不变）。
  const trunkB = new Bucket()
  const crownB = new Bucket()
  const t = new Kit(trunkB)
  const k = new Kit(crownB)
  // 冠心 / 球化强度 / 球化下限（垂柳柳条不参与）
  let cc: [number, number, number] = [0, 3.6, 0]
  let cs = 0.85
  let cMinY = -Infinity
  switch (kind) {
    case 'round':
    case 'maple': {
      const maple = kind === 'maple'
      const bark = maple ? 0x5a3a28 : 0x6b4a32
      // 根基外扩 + 主干 + 三根分叉枝
      t.cyl(bark, 0.5, 0.26, 0.55, 7, 0, 0, 0, 0, 0, 0, true)
      t.cyl(bark, 0.26, 0.15, 2.5, 6, 0, 0.4, 0, 0, 0, 0, true)
      for (const [ry, y, rz] of [[0.4, 2.2, -0.6], [2.5, 2.45, -0.52], [4.5, 2.3, -0.66]] as const) {
        t.at(0, y, 0, ry, 0, rz).cyl(bark, 0.1, 0.045, 1.4, 5, 0, 0, 0, 0, 0, 0, true)
      }
      // 7 团高低错落球化冠簇：内腔深色 / 顶梢亮色（maple 红橙同构）
      const blobs: readonly (readonly [number, number, number, number, number])[] = maple
        ? [
            [0, 3.3, 0, 1.5, 0xa83a22], [1.05, 3.6, 0.35, 1.0, 0xc4462a], [-1.0, 3.5, -0.3, 1.05, 0xb03a24],
            [0.3, 3.7, -1.0, 0.95, 0xc4462a], [-0.35, 3.65, 0.95, 0.9, 0xd05a2c],
            [0.55, 4.55, 0.2, 0.9, 0xdc6a2e], [-0.45, 4.6, -0.25, 0.8, 0xe07a34],
          ]
        : [
            [0, 3.3, 0, 1.5, 0x3f7a30], [1.05, 3.6, 0.35, 1.0, 0x4f8a3a], [-1.0, 3.5, -0.3, 1.05, 0x46803a],
            [0.3, 3.7, -1.0, 0.95, 0x4f8a3a], [-0.35, 3.65, 0.95, 0.9, 0x5c9a44],
            [0.55, 4.55, 0.2, 0.9, 0x6fae4e], [-0.45, 4.6, -0.25, 0.8, 0x7fbc58],
          ]
      for (const [x, y, z, r, c] of blobs) k.ball(c, r, x, y, z, 10, 7)
      break
    }
    case 'conifer': {
      t.cyl(0x5a3e2a, 0.34, 0.16, 0.5, 7, 0, 0, 0, 0, 0, 0, true)
      t.cyl(0x5a3e2a, 0.16, 0.09, 2.2, 6, 0, 0.3, 0, 0, 0, 0, true)
      // 5 层柔和下垂松针裙摆（交错锯齿外缘 + 暗底扇），层间错位半齿
      const layers: readonly (readonly [number, number, number, number])[] = [
        [0.9, 2.2, 1.9, 0x24482c], [1.9, 1.85, 1.8, 0x2f5a35], [2.9, 1.5, 1.7, 0x37663b],
        [3.9, 1.15, 1.6, 0x417244], [4.8, 0.8, 1.5, 0x4c7e4a],
      ]
      layers.forEach(([y, r, h, c], i) => k.at(0, y, 0, i * 0.31).geo(c, needleSkirt(r, h)))
      k.cone(0x558a50, 0.34, 0.9, 6, 0, 5.9, 0)
      cc = [0, 3.4, 0]
      cs = 0.5
      break
    }
    case 'palm': {
      // 6 段环纹弯干：每段底扩顶收，邻段叠出环脊；干身随高度自然倾斜
      const pts: [number, number][] = [[0, 0]]
      let lean = 0.05
      for (let i = 1; i <= 6; i++) {
        lean += 0.028
        const [px, py] = pts[i - 1]
        pts.push([px + Math.sin(lean) * 1.12, py + Math.cos(lean) * 1.12])
      }
      for (let i = 0; i < 6; i++) {
        const [x0, y0] = pts[i]
        const [x1, y1] = pts[i + 1]
        const ri = 0.24 - i * 0.016
        t.cyl(i % 2 ? 0x7d5f40 : 0x8a6a48, ri * 1.1, ri * 0.9, Math.hypot(x1 - x0, y1 - y0) + 0.03, 6, x0, y0, 0, 0, 0, -Math.atan2(x1 - x0, y1 - y0), true)
      }
      const [cx, cy] = pts[6]
      // 纤维状冠座 + 3 颗椰果
      k.cone(0x6a5238, 0.4, 0.55, 7, cx, cy - 0.42, 0)
      for (const [dx, dz] of [[0.2, 0.12], [-0.16, 0.18], [0.02, -0.22]] as const) k.ball(0x5a4028, 0.15, cx + dx, cy - 0.28, dz, 4, 3)
      // 11 片羽状复叶双层错落：6 外垂 + 4 内举 + 1 中心嫩枪；向阳嫩绿 / 背阴深绿
      const greens = [0x2f6e2c, 0x3d8636, 0x4f9a42, 0x63ac4a]
      for (let f = 0; f < 6; f++) {
        const a = (f / 6) * Math.PI * 2 + 0.26
        const sun = 0.5 + 0.5 * Math.sin(a)
        k.at(cx, cy + 0.05, 0, a, 0, -0.06 - (f % 2) * 0.14).geo(greens[Math.min(3, Math.floor(sun * 4))], palmFrond())
      }
      for (let f = 0; f < 4; f++) {
        const a = (f / 4) * Math.PI * 2 + 0.9
        k.at(cx, cy + 0.12, 0, a, 0, 0.3 + (f % 2) * 0.12, 0.78).geo(f % 2 ? 0x5aa64a : 0x6ab454, palmFrond())
      }
      k.at(cx, cy + 0.16, 0, 0.7, 0, 0.85, 0.5).geo(0x7cc25c, palmFrond())
      cs = 0
      break
    }
    case 'willow': {
      // 自然倾干（两段折线）+ 根基
      t.cyl(0x5e4632, 0.46, 0.24, 0.5, 7, 0, 0, 0, 0, 0, 0, true)
      t.cyl(0x5e4632, 0.24, 0.17, 2.3, 6, 0, 0.35, 0, 0, 0, -0.1, true)
      t.cyl(0x5e4632, 0.17, 0.11, 1.8, 6, 0.23, 2.6, 0, 0, 0, -0.22, true)
      // 柔和顶冠 3 团（平滑细分去棱角）
      k.ball(0x7aa24e, 1.5, 0.55, 4.3, 0, 10, 7)
      k.ball(0x86ac58, 1.0, -0.35, 4.05, 0.5, 9, 6)
      k.ball(0x93b866, 1.05, 1.25, 4.15, -0.45, 9, 6)
      // 双层柳条幕：外圈 8 条长垂 + 内圈 6 条短垂，微弯外展
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.2
        k.at(0.55 + Math.cos(a) * 1.75, 3.95, Math.sin(a) * 1.75, -a).geo(i % 2 ? 0x86ac58 : 0x7aa24e, willowStrand(3.1 + (i % 3) * 0.25))
      }
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.7
        k.at(0.55 + Math.cos(a) * 1.15, 4.15, Math.sin(a) * 1.15, -a).geo(i % 2 ? 0x93b866 : 0x9ac06a, willowStrand(2.3 + (i % 2) * 0.3))
      }
      cc = [0.55, 4.3, 0]
      cs = 0.8
      cMinY = 3.6
      break
    }
    case 'bush': {
      // 饱满不规则绿丛（实例色 = 花丛色调，几何留白让 tint 上色）+ 2 组四瓣立体花簇
      k.ball(0xffffff, 0.85, 0, 0.52, 0, 9, 6, 0.72)
      k.ball(0xf0f0f0, 0.55, 0.48, 0.42, 0.26, 8, 5, 0.7)
      k.ball(0xe6e6e6, 0.5, -0.44, 0.44, -0.2, 8, 5, 0.72)
      for (const [fx, fy, fz] of [[0.3, 0.98, 0.18], [-0.34, 0.92, -0.12]] as const) {
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + 0.4
          k.ball(0xffffff, 0.1, fx + Math.cos(a) * 0.1, fy, fz + Math.sin(a) * 0.1, 4, 2, 0.5)
        }
        k.ball(0xf2c94a, 0.06, fx, fy + 0.03, fz, 4, 2)
      }
      cc = [0, 0.55, 0]
      cs = 0.8
      break
    }
  }
  const crown = crownB.build()
  if (crown) {
    if (cs > 0) foliageNormals(crown, cc[0], cc[1], cc[2], cs, cMinY)
    shadeCrown(crown)
    trunkB.add(crown, new THREE.Matrix4(), 0xffffff, 0, true)
  }
  const g = trunkB.build()
  return g ?? new THREE.BufferGeometry()
}

const TREE_CAP: Record<TreeKind, number> = { round: 215, conifer: 135, palm: 62, willow: 46, maple: 46, bush: 260 }
const FLOWER = [0xe86488, 0xffd24a, 0xf696b4, 0xfff6e8, 0xa88ef2, 0xff8a5c] as const
const BUSH_GREEN = [0x549442, 0x62a44c, 0x48883e] as const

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

/** 候选格 (ix, iz) 的 32 位哈希种子：每格独立随机流，避免局部避让改动洗牌远处机位树位。 */
function treeCellSeed(ix: number, iz: number): number {
  let h = (77101 ^ Math.imul(ix + 0x9e3779b9, 0x85ebca6b)) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  h = (h ^ Math.imul(iz + 0x7f4a7c15, 0x27d4eb2d)) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

export function plantTrees(b: ParkBuild): void {
  type RankedSpot = { readonly spot: TreeSpot; readonly key: number }
  const cand: Record<TreeKind, RankedSpot[]> = { round: [], conifer: [], palm: [], willow: [], maple: [], bush: [] }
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
  const zEnd = GRID.z0 + (GRID.nz - 1) * GRID.step - 3
  const xEnd = GRID.x0 + (GRID.nx - 1) * GRID.step - 3
  // 每格按 (ix, iz) 独立设种，并在任何过滤 continue 前固定取完本格所有随机数与截断排序键；
  // 过去全园共用一条随机流，局部增删 clear / 障碍会错位后续全园树位并洗牌远处机位（台阶街、火山都吃过亏）。
  for (let iz = 0, z = GRID.z0 + 3; z < zEnd; iz++, z += SP) {
    for (let ix = 0, x = GRID.x0 + 3; x < xEnd; ix++, x += SP) {
      const rnd = seeded(treeCellSeed(ix, iz))
      const px = x + (rnd() - 0.5) * SP * 0.9
      const pz = z + (rnd() - 0.5) * SP * 0.9
      const roll = rnd()
      const roll2 = rnd()
      const scaleR = rnd()
      const rotR = rnd()
      const tintR = rnd()
      const colR = rnd()
      const rank = rnd()
      const add = (kind: TreeKind, s: number, palette?: readonly number[]) => {
        cand[kind].push({ spot: spot(px, pz, s, rotR, tintR, colR, palette), key: rank })
      }
      const surf = surfaceAt(px, pz)
      if (surf === 'water') continue
      if (insideRing(PLAN.parkingLot, px, pz)) continue
      const sl = signedLand(px, pz, 8)
      if (sl < 1.4) continue
      if (deckAt(px, pz)) continue
      if (b.clear.some(c => Math.hypot(px - c.x, pz - c.z) < c.r)) continue
      if (blocksShot(px, pz) || inGateSight(px, pz, 3)) continue
      if (NO_TREE_SITES.some(s => inSite(s, px, pz, 1.5))) continue
      // 合影打卡：站位排到木箱相机之间不种（灌木挡在人和镜头中间）；小游戏占位在种树之后才进碰撞表，这里按场地几何直接让
      if (nearPhoto(PHOTO_SITE, px, pz, 1.2)) continue
      if (insideObstacle(px, pz, 1.4, b.extra)) continue
      const rd = roadDistance(px, pz, 8)
      if (rd < ROAD_HALF + 1.4) continue
      if (surf === 'outer') {
        if (PLAN.s202Roads.some(l => distToPolyline(l, px, pz, 8) < S202_HALF + 2)) continue
        const nearArrival = Math.hypot(px - 148, pz - 252) < 58
        const grove = noise2(px * 0.012 + 4, pz * 0.012 - 2)
        if (nearArrival) {
          if (roll < 0.28) add(roll2 < 0.72 ? 'round' : 'maple', 0.95 + scaleR * 0.45)
          else if (roll < 0.46) add('bush', 0.78 + scaleR * 0.45, roll2 < 0.55 ? FLOWER : BUSH_GREEN)
        } else if (roll < (grove > 0.68 ? 0.24 : 0.04)) {
          add('round', 0.9 + roll2 * 0.5)
        }
        continue
      }
      const dh = Math.hypot(px - HILL.x, pz - HILL.z)
      if (dh < HILL.r - 2) {
        if (dh < 9) continue
        if (roll < 0.85) add(roll2 < 0.8 ? 'conifer' : 'round', 0.9 + scaleR * 0.5)
        continue
      }
      if (canyonRock(px, pz) > 3) {
        if (roll < 0.22) add(roll2 < 0.6 ? 'conifer' : 'bush', 0.7 + scaleR * 0.4, BUSH_GREEN)
        continue
      }
      if (woodsAt(px, pz) > 0) {
        if (roll < 0.7) add(roll2 < 0.75 ? 'round' : 'conifer', 0.9 + scaleR * 0.5)
        continue
      }
      const shoreBand = sl < 6
      const west = px < mtX
      if (west && pz < mtZ) {
        // 曼佗罗园：茶花谷 / 红枫步道 / 岸边垂柳
        if (shoreBand && roll < 0.3) add('willow', 0.9 + scaleR * 0.3)
        else if (roll < 0.38) {
          if (roll2 < 0.5) add('bush', 0.8 + scaleR * 0.5, FLOWER)
          else if (roll2 < 0.78) add('maple', 0.85 + scaleR * 0.35)
          else add('round', 0.9 + scaleR * 0.4)
        }
        continue
      }
      const pacific = px > pacMinX && px < pacMaxX && pz > pacMinZ && pz < pacMaxZ
      if (pacific) {
        if (roll < (shoreBand ? 0.3 : 0.14)) add('palm', 0.85 + scaleR * 0.35)
        else if (roll < 0.2) add('bush', 0.8 + scaleR * 0.4, BUSH_GREEN)
        continue
      }
      if (shoreBand && roll < 0.14) {
        add(roll2 < 0.6 ? 'willow' : 'maple', 0.85 + scaleR * 0.3)
        continue
      }
      if (roll < 0.06) add('round', 0.85 + scaleR * 0.45)
      else if (roll < 0.13) {
        // R3b：gate / china 草坪上的单色花丛（红 / 粉二十面体）远看像倒地的伞 / 怪石 —— 两区改绿灌丛，花色交给花坛件。
        // spot() 无论色板都使用预取好的固定随机数，树位与其他区花丛逐位不变。
        const zone = planZoneAt(px, pz)
        const plain = zone === 'gate' || zone === 'china'
        add('bush', 0.7 + scaleR * 0.5, roll2 < 0.3 && !plain ? FLOWER : BUSH_GREEN)
      }
    }
  }
  for (const kind of TREE_KINDS) {
    const list = cand[kind]
    // 按每格独立排序键升序截断到上限（避免南北扫描偏置，且局部增删候选最多只动表尾边界一两个入选者）
    list.sort((a, b) => a.key - b.key)
    const keep = list.slice(0, TREE_CAP[kind]).map(e => e.spot)
    b.trees[kind].push(...keep)
    if (kind !== 'bush') {
      for (const t of keep) if (surfaceAt(t.x, t.z) === 'park') b.extra.push({ kind: 'circle', x: t.x, z: t.z, r: 0.28 * t.s, label: 'tree' })
    }
  }
  buildTreeMeshes(b)
}

function spot(x: number, z: number, s: number, rotR: number, tintR: number, colR: number, palette?: readonly number[]): TreeSpot {
  const t: TreeSpot = { x, z, s, rot: rotR * Math.PI * 2, tint: 0.86 + tintR * 0.24 }
  if (palette) t.color = palette[Math.floor(colR * palette.length)]
  return t
}

function buildTreeMeshes(b: ParkBuild): void {
  // IDOK-644 活体植物管线：程序化叶簇图集 + GPU 风浪 + 逆光透叶 SSS + 夜场金桂星火，不增 DC 且比旧球体省 3× 三角！
  const foliage = createFoliageMaterial(b.toon.tier)
  const mat = foliage.material
  b.textures.push(foliage.texture)
  b.animators.push((t, _dt, night) => {
    foliage.uniforms.uWindTime.value = t
    foliage.uniforms.uMldNight.value = night
  })
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const pos = new THREE.Vector3()
  const scl = new THREE.Vector3()
  const col = new THREE.Color()
  for (const kind of TREE_KINDS) {
    const spots = b.trees[kind]
    if (!spots.length) continue
    const geo = buildFloraTreeGeometry(kind)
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
  /** 地面铺装 SDF 栅格图与变换（供 3D 草海 100% 避开所有广场砖面与园路）。 */
  readonly groundTex: THREE.DataTexture
  readonly groundXf: THREE.Vector4
}

export function buildLandscape(b: ParkBuild): Landscape {
  // 绑定活障碍表给 HUD 项目认领区（迷宫 / 围合随后 push 进来；dispose 清空后自动退回 Voronoi）。
  // afterBuild：本轮同步构建跑完才生效，构建期 zoneAt 照旧走规划口径（装饰 / 围栏 / 撒树不换解）。
  bindZoneClaims(b.extra, { afterBuild: true })
  const groundS = new Stream()
  const wallS = new Stream()
  buildFineTerrain(groundS, wallS)
  buildParapets(wallS, b.toon.tier !== 'mobile')
  const center = buildCoarseRing(groundS)

  // R2a：地面 1 DC（区号图 RG8 + 程序铺装 / 草坪色斑 / 路缘线）；墙脚 AO 高度场供全部 MldToon 共用。
  b.textures.push(installHeightField(b.toon, b.root.position.y))
  const { material: groundMat, texture: groundTex, groundXf, night: groundNight, time: groundTime } = createGround(b.toon)
  b.textures.push(groundTex)
  b.animators.push(t => { groundTime.value = t })
  const ground = b.addMesh(groundS.geometry(), groundMat, { name: 'mld-terrain', receive: true, reflect: true })

  // 驳岸 / 崖壁：条石纹样（世界坐标、随距离淡出），深度偏移压住与地面的接缝。
  const wallMat = b.toon.make({ key: 'wall', fixedPattern: 'ashlar', polygonOffset: [-1, -1] })
  const walls = b.addMesh(wallS.geometry(), wallMat, { name: 'mld-shore-walls', cast: true, receive: true, reflect: true })

  b.addMesh(buildFarDisc(center), groundMat, { name: 'mld-far-ground', reflect: false })

  // 群峰剪影环（≤ 3k tris，替换 ≈ 16k 的立体孤峰）：近峰深青绿、远峰淡紫灰，进倒影层。
  const skyline = b.addMesh(buildSkyline(), b.toon.make({ key: 'skyline', side: THREE.DoubleSide }), { name: 'mld-skyline', reflect: true })

  buildPaving(b)
  buildLamps(b)
  return { ground, walls, skyline, groundNight, groundTex, groundXf }
}
