/**
 * 簇部件路由与三档几何（R2b · 过渡期 LegacyLandAdapter 的 near / mid / far 生成）。
 *
 * 旧 ParkBuild 管线（lands/<区>/legacy.ts）照常往 solid / cloth 桶里画；core/park.ts 在 finalize 前把这些桶的部件
 * 按世界包围盒中心路由进簇（core/registry.ts 的 ClusterSpec；离所有簇外缘 > ROUTE_MARGIN_M 的散件进 80 m 网格簇），此后：
 * - near：簇内全部部件原样合批（布料烘正反两面，toon 1 DC），外加一份只在 CASTER_LAYER 的位置流阴影代理（= mid 部件）；
 *         簇带外缘子块（ClusterSpec.fringe）时近 / 中 toon 网格按 [核心 | 外缘] 排件，主相机每帧按两段包围球设 drawRange（仍 1 DC）；
 * - mid ：去小件（两大边几何平均 ≥ 1.2 m 或最长边 ≥ 3 m），按尺寸降序截到 5 000 tris，布料烘成正反两面，1 DC；
 * - far ：地标体量（≥ 4 m，或最长边 ≥ 12 m 且次长边 ≥ 0.6 m），截到 900 tris；全园远圈合成一张网格，
 *         索引重排只画远圈驻留簇（FarBatch，整园 1 DC；簇自报 0 DC）。
 * 部件 CPU 几何（Kit 模板 / owned 几何）在园区存续期保留，近圈 LRU 淘汰后可原样重建；它们从不上传 GPU。
 */
import * as THREE from 'three'
import type { Bucket } from '../../kit.ts'
import type { ToonSet } from '../style/toon.ts'
import type { ClusterFringe, LandBuildResult, LodRing, PieceJob } from './types.ts'

/** 水面倒影图层（与 build.ts REFLECT_LAYER 一致）。 */
const REFLECT_LAYER = 1
/** 阴影投射层：只有阴影专用 pass 的相机打开它（主相机 / 镜像相机都看不到）。 */
export const CASTER_LAYER = 2

export type BucketPart = Bucket['parts'][number]

export interface RoutedPart {
  readonly part: BucketPart
  readonly cloth: boolean
  /** 两大边几何平均（米）。 */
  readonly size: number
  /** 最长边 / 次长边（米）。 */
  readonly span: number
  readonly second: number
  /** 展开后的非索引顶点数（单面）。 */
  readonly verts: number
  readonly cx: number
  readonly cz: number
}

export interface RouteTarget {
  readonly key: string
  readonly x: number
  readonly z: number
  readonly r: number
  /** 外缘子块（只排件序、不改路由）。 */
  readonly fringe?: ClusterFringe
}

export interface PartGroup {
  readonly key: string
  /** 片区簇 = 预设簇心；网格簇 = 部件质心。 */
  cx: number
  cz: number
  /** 覆盖全部部件中心的半径（≥ 预设半径）。 */
  radius: number
  readonly cell: boolean
  /** 外缘子块（网格簇 / 未配置的簇为 null）。 */
  readonly fringe: ClusterFringe | null
  readonly parts: RoutedPart[]
  mid: readonly RoutedPart[]
  far: readonly RoutedPart[]
  nearTris: number
  midTris: number
  farTris: number
}

export const LOD_RULES = {
  midSize: 1.2,
  /** 3 m：路灯 / 旗杆这类细高件留在中圈，灯头（neon 常驻）不悬空。 */
  midSpan: 3,
  midCapTris: 5000,
  farSize: 4,
  farSpan: 12,
  farSecond: 0.6,
  farCapTris: 900,
  cellFarCapTris: 1200,
} as const

const YIELD_VERTS = 12_000

const _box = new THREE.Box3()
const _v = new THREE.Vector3()
const _n = new THREE.Vector3()
const _nm = new THREE.Matrix3()
const _c = new THREE.Color()

export function measurePart(p: BucketPart, cloth: boolean): RoutedPart {
  const g = p.geo
  if (!g.boundingBox) g.computeBoundingBox()
  _box.copy(g.boundingBox!).applyMatrix4(p.m)
  const e = [_box.max.x - _box.min.x, _box.max.y - _box.min.y, _box.max.z - _box.min.z].sort((a, b) => b - a)
  return {
    part: p,
    cloth,
    size: Math.sqrt(Math.max(0, e[0] * e[1])),
    span: e[0],
    second: e[1],
    verts: g.index ? g.index.count : g.attributes.position.count,
    cx: (_box.min.x + _box.max.x) / 2,
    cz: (_box.min.z + _box.max.z) / 2,
  }
}

const sides = (p: RoutedPart, flipCloth: boolean) => (flipCloth && p.cloth ? 2 : 1)

function pick(parts: readonly RoutedPart[], test: (p: RoutedPart) => boolean, cap: number): { list: RoutedPart[]; tris: number } {
  const cand = parts.filter(test).sort((a, b) => b.size - a.size || b.span - a.span)
  const list: RoutedPart[] = []
  let tris = 0
  for (const p of cand) {
    const t = (p.verts / 3) * sides(p, true)
    if (tris + t > cap && list.length) continue
    list.push(p)
    tris += t
  }
  return { list, tris }
}

const isMid = (p: RoutedPart) => p.size >= LOD_RULES.midSize || p.span >= LOD_RULES.midSpan
const isFar = (p: RoutedPart) => p.size >= LOD_RULES.farSize || (p.span >= LOD_RULES.farSpan && p.second >= LOD_RULES.farSecond)

/** 部件 → 最近簇（距簇外缘最小且 ≤ marginM），否则进 cellM 网格簇。返回非空分组（插入序 = 目标序 + 网格首见序）。 */
export function routeParts(
  sources: readonly { readonly parts: readonly BucketPart[]; readonly cloth: boolean }[],
  targets: readonly RouteTarget[],
  marginM: number,
  cellM: number,
): PartGroup[] {
  const groups = new Map<string, PartGroup>()
  const make = (key: string, x: number, z: number, r: number, cell: boolean, fringe: ClusterFringe | null): PartGroup => ({
    key, cx: x, cz: z, radius: r, cell, fringe, parts: [], mid: [], far: [], nearTris: 0, midTris: 0, farTris: 0,
  })
  for (const t of targets) groups.set(t.key, make(t.key, t.x, t.z, t.r, false, t.fringe ?? null))
  for (const src of sources) {
    for (const p of src.parts) {
      const rp = measurePart(p, src.cloth)
      let best: RouteTarget | null = null
      let bestD = Infinity
      for (const t of targets) {
        const d = Math.hypot(rp.cx - t.x, rp.cz - t.z) - t.r
        if (d < bestD) {
          bestD = d
          best = t
        }
      }
      let g: PartGroup | undefined
      if (best && bestD <= marginM) g = groups.get(best.key)
      if (!g) {
        const key = `dress/cell:${Math.floor(rp.cx / cellM)}:${Math.floor(rp.cz / cellM)}`
        g = groups.get(key)
        if (!g) {
          g = make(key, 0, 0, 0, true, null)
          groups.set(key, g)
        }
      }
      g.parts.push(rp)
    }
  }
  const out: PartGroup[] = []
  for (const g of groups.values()) {
    if (!g.parts.length) continue
    if (g.cell) {
      let sx = 0
      let sz = 0
      for (const p of g.parts) {
        sx += p.cx
        sz += p.cz
      }
      g.cx = sx / g.parts.length
      g.cz = sz / g.parts.length
    }
    let r = g.cell ? 8 : g.radius
    let near = 0
    for (const p of g.parts) {
      r = Math.max(r, Math.hypot(p.cx - g.cx, p.cz - g.cz) + Math.min(p.span, 24) * 0.5)
      near += (p.verts / 3) * sides(p, true)
    }
    g.radius = r
    g.nearTris = Math.round(near)
    // 网格散件簇（园路灯 / 围栏 / 散落摆件）不出中圈（省中圈 DC，预算让给地标簇）：远圈直接取细高件子集进全园远圈总表（0 DC）。
    const mid = g.cell ? { list: [] as RoutedPart[], tris: 0 } : pick(g.parts, isMid, LOD_RULES.midCapTris)
    const far = g.cell ? pick(g.parts, isMid, LOD_RULES.cellFarCapTris) : pick(g.parts, isFar, LOD_RULES.farCapTris)
    g.mid = mid.list
    g.midTris = Math.round(mid.tris)
    g.far = far.list
    g.farTris = Math.round(far.tris)
    out.push(g)
  }
  return out
}

export interface FlattenOptions {
  /** 布料部件再出一份反绕序 + 反法线的背面（单面 toon 材质下保持双面观感）。 */
  readonly flipCloth?: boolean
  /** 只出 position（阴影代理）。 */
  readonly positionOnly?: boolean
}

/** 与 kit.Bucket.build 同口径展开（position / normal / color × 顶点色 / aPhase / 可选 aPat），每 ~12k 顶点 yield 一次；不释放部件几何。 */
export function* flattenParts(parts: readonly RoutedPart[], opts: FlattenOptions = {}): Generator<void, THREE.BufferGeometry | null, void> {
  const flipCloth = !!opts.flipCloth
  const posOnly = !!opts.positionOnly
  let count = 0
  for (const p of parts) count += p.verts * sides(p, flipCloth)
  if (count === 0) return null
  const pos = new Float32Array(count * 3)
  const nor = posOnly ? null : new Float32Array(count * 3)
  const col = posOnly ? null : new Float32Array(count * 3)
  const pha = posOnly ? null : new Float32Array(count)
  const pats = !posOnly && parts.some(p => p.part.pat !== 0) ? new Float32Array(count) : null
  let o = 0
  let since = 0
  for (const rp of parts) {
    const p = rp.part
    const g = p.geo
    if (!posOnly && !g.attributes.normal) g.computeVertexNormals()
    const P = g.attributes.position
    const N = g.attributes.normal
    const VC = g.attributes.color
    const idx = g.index
    const len = idx ? idx.count : P.count
    _nm.getNormalMatrix(p.m)
    _c.copy(p.color)
    const copies = sides(rp, flipCloth)
    for (let copy = 0; copy < copies; copy++) {
      const flip = copy === 1
      for (let i = 0; i < len; i++) {
        // 背面：每个三角形交换后两个顶点（绕序反转）
        const r = i % 3
        const ii = flip && r !== 0 ? (r === 1 ? i + 1 : i - 1) : i
        const k = idx ? idx.getX(ii) : ii
        _v.fromBufferAttribute(P, k).applyMatrix4(p.m)
        pos[o * 3] = _v.x
        pos[o * 3 + 1] = _v.y
        pos[o * 3 + 2] = _v.z
        if (nor) {
          _n.fromBufferAttribute(N, k).applyMatrix3(_nm).normalize()
          if (flip) _n.negate()
          nor[o * 3] = _n.x
          nor[o * 3 + 1] = _n.y
          nor[o * 3 + 2] = _n.z
        }
        if (col) {
          col[o * 3] = VC ? _c.r * VC.getX(k) : _c.r
          col[o * 3 + 1] = VC ? _c.g * VC.getY(k) : _c.g
          col[o * 3 + 2] = VC ? _c.b * VC.getZ(k) : _c.b
        }
        if (pha) pha[o] = p.phase
        if (pats) pats[o] = p.pat
        o++
      }
    }
    since += len * copies
    if (since >= YIELD_VERTS) {
      since = 0
      yield
    }
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  if (nor) out.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3))
  if (pha) out.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1))
  if (pats) out.setAttribute('aPat', new THREE.BufferAttribute(pats, 1))
  out.computeBoundingSphere()
  out.computeBoundingBox()
  return out
}

/** 同步跑完一个生成器（入园 base 合批 / 远圈总表用）。 */
export function runSync<T>(gen: Generator<void, T, void>): T {
  for (;;) {
    const r = gen.next()
    if (r.done) return r.value
  }
}

// ── 外缘子块：[核心 | 外缘] 两段剔除 ─────────────────────────────────────────

/** 近 / 中 toon 网格的分段剔除信息（userData.mldSplit）。 */
export interface SplitInfo {
  /** 核心段顶点数 = 外缘段起点（非索引几何，drawRange 按顶点计）。 */
  readonly at: number
  readonly total: number
  /** 两段各自的几何空间包围球（同 three computeBoundingSphere：包围盒中心 + 最远顶点），覆盖段内全部顶点。 */
  readonly core: THREE.Sphere
  readonly fringe: THREE.Sphere
}

export const inFringe = (p: RoutedPart, f: ClusterFringe): boolean => Math.hypot(p.cx - f.center[0], p.cz - f.center[1]) <= f.radius

/**
 * 件序：无外缘配置、或核心 / 外缘任一段为空 → 原数组原样返回、at = -1（产物与未配置时逐字节一致）；
 * 否则 [核心 | 外缘]（段内保持原序），at = 核心段顶点数（布料按 flipCloth 双面计）。
 */
export function fringeOrder(parts: readonly RoutedPart[], f: ClusterFringe | null): { list: readonly RoutedPart[]; at: number } {
  if (!f) return { list: parts, at: -1 }
  const core: RoutedPart[] = []
  const edge: RoutedPart[] = []
  let at = 0
  let rest = 0
  for (const p of parts) {
    if (inFringe(p, f)) {
      edge.push(p)
      rest += p.verts * sides(p, true)
    } else {
      core.push(p)
      at += p.verts * sides(p, true)
    }
  }
  // 按顶点数判空（0 顶点退化件不算一段），保证两段都非空：at ∈ (0, total)
  if (at === 0 || rest === 0) return { list: parts, at: -1 }
  return { list: core.concat(edge), at }
}

/** 顶点 [from, to) 的包围球（与 three BufferGeometry.computeBoundingSphere 同法）。 */
export function rangeSphere(pos: ArrayLike<number>, from: number, to: number, out = new THREE.Sphere()): THREE.Sphere {
  if (from >= to) return out.makeEmpty()
  let x0 = Infinity
  let y0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  let z1 = -Infinity
  for (let i = from; i < to; i++) {
    const x = pos[i * 3]
    const y = pos[i * 3 + 1]
    const z = pos[i * 3 + 2]
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
    if (z < z0) z0 = z
    if (z > z1) z1 = z
  }
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const cz = (z0 + z1) / 2
  let r2 = 0
  for (let i = from; i < to; i++) {
    const dx = pos[i * 3] - cx
    const dy = pos[i * 3 + 1] - cy
    const dz = pos[i * 3 + 2] - cz
    r2 = Math.max(r2, dx * dx + dy * dy + dz * dz)
  }
  out.center.set(cx, cy, cz)
  out.radius = Math.sqrt(r2)
  return out
}

export interface SplitRange {
  visible: boolean
  start: number
  count: number
}

/** 两段可见性 → 绘制范围：只一段可见画那段；两段都可见画全段（count = Infinity，同 three 默认）；都不可见隐藏（不发 count 0 的绘制）。 */
export function splitRange(core: boolean, fringe: boolean, at: number, total: number, out: SplitRange = { visible: false, start: 0, count: Infinity }): SplitRange {
  out.visible = core || fringe
  out.start = core || !fringe ? 0 : at
  out.count = core && fringe ? Infinity : core ? at : fringe ? total - at : Infinity
  return out
}

function markSplit(m: THREE.Mesh, at: number, onSplit?: (m: THREE.Mesh) => void): void {
  const pos = m.geometry.attributes.position
  if (!(at > 0 && at < pos.count)) return
  const info: SplitInfo = { at, total: pos.count, core: rangeSphere(pos.array, 0, at), fringe: rangeSphere(pos.array, at, pos.count) }
  m.userData.mldSplit = info
  onSplit?.(m)
}

const _splitSphere = new THREE.Sphere()
const _splitRange: SplitRange = { visible: false, start: 0, count: Infinity }

/**
 * 主相机每帧一次（core/park.ts prepare）：两段包围球（随网格世界矩阵）判视锥 → drawRange / visible。
 * 几何整体包围球保持两段的并集，three 自己的视锥剔除照常；这里只在并集可见时再细分到段。
 */
export function cullSplitMesh(m: THREE.Mesh, frustum: THREE.Frustum): void {
  const s = m.userData.mldSplit as SplitInfo | undefined
  if (!s) return
  m.updateWorldMatrix(true, false)
  const a = frustum.intersectsSphere(_splitSphere.copy(s.core).applyMatrix4(m.matrixWorld))
  const b = frustum.intersectsSphere(_splitSphere.copy(s.fringe).applyMatrix4(m.matrixWorld))
  const r = splitRange(a, b, s.at, s.total, _splitRange)
  m.visible = r.visible
  if (r.visible) m.geometry.setDrawRange(r.start, r.count)
}

// ── 簇三档作业 ───────────────────────────────────────────────────────────

/** 流式器兼容扩展（core/streamer.ts MountedBuildResult）：附带场景节点，流式器自动挂接 + 几何入账。 */
interface MountedPiece extends LandBuildResult {
  readonly object: THREE.Object3D | null
}

export interface PieceMaterials {
  readonly toon: ToonSet
  /** 阴影代理共享材质（FrontSide，与 toon 同 → 阴影 pass 画背面；布料已烘正反两面）。 */
  readonly caster: THREE.Material
}

/**
 * R4 预算收尾：附加 pass 让位第 4 级（pass-yield peakAt）时，每簇阴影代理只画最大的这一截（三角形上限）。
 * 代理几何按「峰值截 + 其余」排好，第 4 级只改 drawRange，不重建、不加 DC；其余档照画全量中圈子集。
 */
export const CASTER_PEAK_TRIS = 2000

/** 阴影代理件序：先按中圈子集原序（大件在前）贪心取 CASTER_PEAK_TRIS 内的件，再接其余；verts = 峰值截的顶点数。 */
export function casterOrder(src: readonly RoutedPart[]): { list: RoutedPart[]; verts: number } {
  const head: RoutedPart[] = []
  const rest: RoutedPart[] = []
  let tris = 0
  let verts = 0
  for (const p of src) {
    const v = p.verts * sides(p, true)
    if (tris + v / 3 > CASTER_PEAK_TRIS && head.length) {
      rest.push(p)
      continue
    }
    head.push(p)
    tris += v / 3
    verts += v
  }
  return { list: head.concat(rest), verts }
}

function* nearJob(g: PartGroup, mats: PieceMaterials, casters: boolean, onSplit?: (m: THREE.Mesh) => void): PieceJob {
  // cutout 槽 = toon 槽 + DoubleSide：布料烘成正反两面并进同一 toon 网格，光照 / 描边 / 阴影覆盖与双面材质等价，近圈每簇 1 DC。
  const order = fringeOrder(g.parts, g.fringe)
  const sg = yield* flattenParts(order.list, { flipCloth: true })
  // 阴影代理 = 中圈子集（网格簇无中圈，取其细高件远圈子集）。
  const ko = casters ? casterOrder(g.cell ? g.far : g.mid) : null
  const kg = ko ? yield* flattenParts(ko.list, { positionOnly: true, flipCloth: true }) : null
  const group = new THREE.Group()
  group.name = `${g.key}:near`
  let dc = 0
  if (sg) {
    const m = new THREE.Mesh(sg, mats.toon.slot('toon', sg))
    m.name = `${g.key}:near:toon`
    m.receiveShadow = true
    if (order.at > 0) markSplit(m, order.at, onSplit)
    group.add(m)
    dc++
  }
  if (kg) {
    const m = new THREE.Mesh(kg, mats.caster)
    m.name = `${g.key}:near:caster`
    m.castShadow = true
    m.layers.set(CASTER_LAYER)
    m.userData.mldCaster = true
    m.userData.mldCasterPeak = ko?.verts ?? 0
    group.add(m)
  }
  const res: MountedPiece = { object: group, animators: [], cost: { drawCalls: dc, triangles: g.nearTris } }
  return res
}

function* midJob(g: PartGroup, mats: PieceMaterials, onSplit?: (m: THREE.Mesh) => void): PieceJob {
  const order = fringeOrder(g.mid, g.fringe)
  const geo = yield* flattenParts(order.list, { flipCloth: true })
  let obj: THREE.Object3D | null = null
  if (geo) {
    const m = new THREE.Mesh(geo, mats.toon.slot('toon', geo))
    m.name = `${g.key}:mid`
    m.receiveShadow = true
    obj = m
    if (order.at > 0) {
      // 分段剔除改网格自身 visible，流式器改 piece.object 的 visible：包一层组，两边互不覆盖
      const host = new THREE.Group()
      host.name = `${g.key}:mid`
      host.add(m)
      markSplit(m, order.at, onSplit)
      obj = host
    }
  }
  const res: MountedPiece = { object: obj, animators: [], cost: { drawCalls: geo ? 1 : 0, triangles: g.midTris } }
  return res
}

// eslint-disable-next-line require-yield
function* farJob(g: PartGroup): PieceJob {
  // 远圈几何在 FarBatch 里常驻；这里只向调度器自报三角形（DC 由总表 1 次承担）。
  const res: MountedPiece = { object: null, animators: [], cost: { drawCalls: 0, triangles: g.farTris } }
  return res
}

/** 簇的 produce(ring)（交给 Streamer.register）。casters = 桌面档且该簇投影；onSplit = 分段网格建好时登记（主相机每帧 cullSplitMesh）。 */
export function pieceProducer(g: PartGroup, mats: PieceMaterials, casters: boolean, onSplit?: (m: THREE.Mesh) => void): (ring: LodRing) => PieceJob {
  return ring => (ring === 'near' ? nearJob(g, mats, casters, onSplit) : ring === 'mid' ? midJob(g, mats, onSplit) : farJob(g))
}

/** 簇提供的档（缺档由流式器取更粗一档）。 */
export function groupRings(g: PartGroup): LodRing[] {
  const rings: LodRing[] = ['near']
  if (g.mid.length) rings.push('mid')
  if (g.far.length) rings.push('far')
  return rings
}

/** 阴影代理：近圈件里的 CASTER_LAYER 网格（流式器 applyRingFlags 会把整棵树开回 layer 0，这里每次构建后复位）。 */
export function pinCasterLayers(root: THREE.Object3D, cast: boolean, peak = false): void {
  root.traverse(o => {
    if (!o.userData.mldCaster) return
    o.layers.set(CASTER_LAYER)
    o.castShadow = cast
    // 让位第 4 级：只画峰值截（casterOrder）；其余档恢复全量
    const n = o.userData.mldCasterPeak
    if (typeof n === 'number' && n > 0) (o as THREE.Mesh).geometry.setDrawRange(0, peak ? n : Infinity)
  })
}

// ── 远圈总表 ─────────────────────────────────────────────────────────────

export interface FarBatch {
  readonly mesh: THREE.Mesh | null
  readonly totalTris: number
  /** 只画给定簇的远圈件（集合变化时才重写索引）；返回本次绘制三角形数。 */
  show(isShown: (key: string) => boolean): number
}

export function buildFarBatch(groups: readonly PartGroup[], toon: ToonSet): FarBatch {
  const list = groups.filter(g => g.far.length > 0)
  const all: RoutedPart[] = []
  const ranges: { key: string; start: number; count: number }[] = []
  let at = 0
  for (const g of list) {
    let n = 0
    for (const p of g.far) {
      all.push(p)
      n += p.verts * sides(p, true)
    }
    ranges.push({ key: g.key, start: at, count: n })
    at += n
  }
  const geo = all.length ? runSync(flattenParts(all, { flipCloth: true })) : null
  if (!geo) return { mesh: null, totalTris: 0, show: () => 0 }
  const index = new THREE.BufferAttribute(new Uint32Array(at), 1)
  index.setUsage(THREE.DynamicDrawUsage)
  geo.setIndex(index)
  geo.setDrawRange(0, 0)
  const mesh = new THREE.Mesh(geo, toon.slot('toon', geo))
  mesh.name = 'mld-far'
  mesh.layers.enable(REFLECT_LAYER)
  mesh.visible = false
  let sig = ''
  let drawn = 0
  return {
    mesh,
    totalTris: Math.round(at / 3),
    show(isShown) {
      let s = ''
      for (const r of ranges) s += isShown(r.key) ? '1' : '0'
      if (s === sig) return drawn
      sig = s
      const arr = index.array as Uint32Array
      let n = 0
      for (let i = 0; i < ranges.length; i++) {
        if (s.charCodeAt(i) !== 49) continue
        const r = ranges[i]
        for (let v = 0; v < r.count; v++) arr[n++] = r.start + v
      }
      geo.setDrawRange(0, n)
      index.clearUpdateRanges()
      if (n > 0) {
        index.addUpdateRange(0, n)
        index.needsUpdate = true
      }
      mesh.visible = n > 0
      drawn = Math.round(n / 3)
      return drawn
    },
  }
}

// ── 跨水桥梁（base 常驻） ─────────────────────────────────────────────────

export interface BridgeMeshes {
  /** 按 cellM 网格分块：主画面 + 阴影 pass（CASTER_LAYER），阴影相机逐块视锥剔除。 */
  readonly cells: THREE.Mesh[]
  /**
   * 远看版（V2-E 预算）：只留中圈件（LOD_RULES.midSize / midSpan：桥面、拱、栏杆横档、高柱），去掉矮望柱、小饰件。
   * 键 = cells 里的块；块离相机远过近圈时 park.ts 换上它（同一网格换几何，0 新增 DC）。没有可去的件就不给。
   */
  readonly lod: ReadonlyMap<THREE.Mesh, { readonly full: THREE.BufferGeometry; readonly far: THREE.BufferGeometry }>
  /** 大件镜面代理（只在 REFLECT_LAYER）。 */
  readonly mirror: THREE.Mesh | null
}

export function buildBridgeMeshes(parts: readonly BucketPart[], toon: ToonSet, cellM = 120, mirrorCapTris = 6000): BridgeMeshes {
  const cellsByKey = new Map<string, RoutedPart[]>()
  const routed: RoutedPart[] = []
  for (const p of parts) {
    const rp = measurePart(p, false)
    routed.push(rp)
    const key = `${Math.floor(rp.cx / cellM)}:${Math.floor(rp.cz / cellM)}`
    let l = cellsByKey.get(key)
    if (!l) {
      l = []
      cellsByKey.set(key, l)
    }
    l.push(rp)
  }
  const cells: THREE.Mesh[] = []
  const lod = new Map<THREE.Mesh, { full: THREE.BufferGeometry; far: THREE.BufferGeometry }>()
  for (const [key, l] of cellsByKey) {
    const geo = runSync(flattenParts(l))
    if (!geo) continue
    const m = new THREE.Mesh(geo, toon.slot('toon', geo))
    m.name = `mld-bridges:${key}`
    m.castShadow = true
    m.receiveShadow = true
    m.layers.enable(CASTER_LAYER)
    cells.push(m)
    const keep = l.filter(isMid)
    const far = keep.length && keep.length < l.length ? runSync(flattenParts(keep)) : null
    if (far) {
      far.name = `mld-bridges-lod:${key}`
      // 换几何不重算包围球：远看版沿用整块的，视锥 / 阴影逐块剔除口径不变
      if (!geo.boundingSphere) geo.computeBoundingSphere()
      far.boundingSphere = geo.boundingSphere!.clone()
      lod.set(m, { full: geo, far })
    }
  }
  const big = pick(routed, p => p.size >= 2 || p.span >= 6, mirrorCapTris).list
  const mg = big.length ? runSync(flattenParts(big)) : null
  let mirror: THREE.Mesh | null = null
  if (mg) {
    mirror = new THREE.Mesh(mg, toon.slot('toon', mg))
    mirror.name = 'mld-bridges-mirror'
    mirror.layers.set(REFLECT_LAYER)
  }
  return { cells, lod, mirror }
}
