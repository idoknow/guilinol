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
  /** 世界包围盒（支撑链判定用）。 */
  readonly x0: number
  readonly x1: number
  readonly y0: number
  readonly y1: number
  readonly z0: number
  readonly z1: number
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
    x0: _box.min.x,
    x1: _box.max.x,
    y0: _box.min.y,
    y1: _box.max.y,
    z0: _box.min.z,
    z1: _box.max.z,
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

/*
 * 12-09 支撑链（主体不碎）：中 / 远圈子集按大小截上限，曾只留屋顶 / 灯头、丢掉下面的柱子墙体 → 远处悬空碎片。
 * 子集里离地超过 FLOAT_M、下面又没有已选件托着的件，从簇内全部件里补一根支撑（底最低优先），沿链补到落地；
 * 补件最多吃到 cap × SUPPORT_CAP_K，补不起的悬空件宁可不进子集（近圈全量照常）。
 */
const FLOAT_M = 0.8
const SUPPORT_GAP_M = 0.35
const SUPPORT_PAD_M = 0.1
const SUPPORT_CAP_K = 2

export type GroundFn = (x: number, z: number) => number

const restsOn = (p: RoutedPart, c: RoutedPart) =>
  c !== p &&
  c.y1 >= p.y0 - SUPPORT_GAP_M &&
  c.y0 < p.y0 - 0.05 &&
  c.x0 <= p.x1 + SUPPORT_PAD_M &&
  c.x1 >= p.x0 - SUPPORT_PAD_M &&
  c.z0 <= p.z1 + SUPPORT_PAD_M &&
  c.z1 >= p.z0 - SUPPORT_PAD_M

function withSupports(
  sel: { list: RoutedPart[]; tris: number },
  pool: readonly RoutedPart[],
  cap: number,
  ground: GroundFn,
  /** true = 找不到支撑件的照留（全量里本来就这么摆，如浮码头），只补能补的支撑。 */
  keepUnheld = false,
): { list: RoutedPart[]; tris: number } {
  if (!sel.list.length) return sel
  const chosen = new Set(sel.list)
  const limit = cap * SUPPORT_CAP_K
  let tris = sel.tris
  const floating = (p: RoutedPart) => p.y0 > ground(p.cx, p.cz) + FLOAT_M
  const stack = sel.list.filter(floating)
  const dropped = new Set<RoutedPart>()
  while (stack.length) {
    const p = stack.pop()!
    let held = false
    for (const c of chosen) if (restsOn(p, c)) { held = true; break }
    if (held) continue
    let best: RoutedPart | null = null
    for (const c of pool) {
      if (chosen.has(c) || !restsOn(p, c)) continue
      if (!best || c.y0 < best.y0 - 0.01 || (Math.abs(c.y0 - best.y0) <= 0.01 && c.verts < best.verts)) best = c
    }
    const t = best ? (best.verts / 3) * sides(best, true) : 0
    if (!best || tris + t > limit) {
      if (!keepUnheld) dropped.add(p)
      continue
    }
    chosen.add(best)
    tris += t
    if (floating(best)) stack.push(best)
  }
  if (!dropped.size) return { list: [...chosen], tris }
  // 补不起支撑的悬空件不进子集；压在它们上面的件随之失去支撑，逐轮剔到稳定
  for (const p of dropped) chosen.delete(p)
  for (let changed = true; changed; ) {
    changed = false
    for (const p of chosen) {
      if (!floating(p)) continue
      let held = false
      for (const c of chosen) if (restsOn(p, c)) { held = true; break }
      if (!held) {
        chosen.delete(p)
        changed = true
      }
    }
  }
  let sum = 0
  for (const p of chosen) sum += (p.verts / 3) * sides(p, true)
  return { list: sel.list.filter(p => chosen.has(p)).concat([...chosen].filter(p => !sel.list.includes(p))), tris: sum }
}

const isMid = (p: RoutedPart) => p.size >= LOD_RULES.midSize || p.span >= LOD_RULES.midSpan
const isFar = (p: RoutedPart) => p.size >= LOD_RULES.farSize || (p.span >= LOD_RULES.farSpan && p.second >= LOD_RULES.farSecond)

/** 部件 → 最近簇（距簇外缘最小且 ≤ marginM），否则进 cellM 网格簇。返回非空分组（插入序 = 目标序 + 网格首见序）。 */
export function routeParts(
  sources: readonly { readonly parts: readonly BucketPart[]; readonly cloth: boolean }[],
  targets: readonly RouteTarget[],
  marginM: number,
  cellM: number,
  /** 地面高度（簇局部同系）；不给 = 每簇最低件底当地面。 */
  ground?: GroundFn,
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
    let floor = Infinity
    if (!ground) for (const p of g.parts) floor = Math.min(floor, p.y0)
    const gr: GroundFn = ground ?? (() => floor)
    const mid = g.cell ? { list: [] as RoutedPart[], tris: 0 } : withSupports(pick(g.parts, isMid, LOD_RULES.midCapTris), g.parts, LOD_RULES.midCapTris, gr)
    const farCap = g.cell ? LOD_RULES.cellFarCapTris : LOD_RULES.farCapTris
    let farSel = g.cell ? pick(g.parts, isMid, farCap) : pick(g.parts, isFar, farCap)
    // 12-09 主体不消失：没有够大件的簇也要有远圈表示（退取中圈判据 → 任意件，按大小截上限）
    if (!farSel.list.length) farSel = pick(g.parts, isMid, farCap)
    if (!farSel.list.length) farSel = pick(g.parts, () => true, farCap)
    const far = withSupports(farSel, g.parts, farCap, gr)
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
  /** 全部桥件（装饰闸找托件用）：所在块 + 是否在远看版里。 */
  readonly carriers: readonly BridgeCarrier[]
}

export interface BridgeCarrier {
  readonly rp: RoutedPart
  readonly mesh: THREE.Mesh
  /** 块换远看版时仍画。 */
  readonly lean: boolean
}

export function buildBridgeMeshes(parts: readonly BucketPart[], toon: ToonSet, cellM = 120, mirrorCapTris = 6000, ground?: GroundFn): BridgeMeshes {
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
  const carriers: BridgeCarrier[] = []
  for (const [key, l] of cellsByKey) {
    const geo = runSync(flattenParts(l))
    if (!geo) continue
    const m = new THREE.Mesh(geo, toon.slot('toon', geo))
    m.name = `mld-bridges:${key}`
    m.castShadow = true
    m.receiveShadow = true
    m.layers.enable(CASTER_LAYER)
    cells.push(m)
    // 12-09 不悬空：远看版只留中圈件时，栏杆横档 / 灯头下面的矮望柱、桩被去掉 → 上部结构悬空、码头只剩平板；补支撑链
    let floor = Infinity
    if (!ground) for (const p of l) floor = Math.min(floor, p.y0)
    const keep = withSupports({ list: l.filter(isMid), tris: 0 }, l, Infinity, ground ?? (() => floor), true).list
    const far = keep.length && keep.length < l.length ? runSync(flattenParts(keep)) : null
    const kept = far ? new Set(keep) : null
    for (const rp of l) carriers.push({ rp, mesh: m, lean: !kept || kept.has(rp) })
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
  return { cells, lod, mirror, carriers }
}

/**
 * 诊断（__mldPerf.floating）：中 / 远圈子集里离地 > FLOAT_M 且子集内无件托着的悬空件。
 * legacy = 按 12-09 前的截上限选法（无支撑链）重算子集，用于对照旧构建。
 */
export function diagFloating(groups: readonly PartGroup[], ground: GroundFn, legacy: boolean): [string, string, number, number, number, number, string][] {
  const out: [string, string, number, number, number, number, string][] = []
  for (const g of groups) {
    const mid = legacy ? (g.cell ? [] : pick(g.parts, isMid, LOD_RULES.midCapTris).list) : g.mid
    const far = legacy ? (g.cell ? pick(g.parts, isMid, LOD_RULES.cellFarCapTris).list : pick(g.parts, isFar, LOD_RULES.farCapTris).list) : g.far
    for (const [ring, list] of [['mid', mid], ['far', far]] as const) {
      const set = new Set(list)
      for (const p of list) {
        if (p.y0 <= ground(p.cx, p.cz) + FLOAT_M) continue
        let held = false
        for (const c of set) if (restsOn(p, c)) { held = true; break }
        if (!held) out.push([g.key, ring, Math.round(p.cx), Math.round(p.y0 * 10) / 10, Math.round(p.cz), Math.round(p.span * 10) / 10, `#${p.part.color.getHexString()}`])
      }
    }
  }
  return out
}

// ── 常驻装饰闸（霓虹 / 跑马灯 / 招牌字面） ────────────────────────────────

/*
 * 12-09 不悬空：灯笼灯面、霓虹字、招牌字面在 mld-neon / mld-chase / mld-signs 三张全园常驻网格里（1 桶 1 DC），
 * 托着它们的灯杆 / 灯框 / 牌板却随簇流式——簇在中 / 远圈只画子集，托件不在子集里 → 灯面、字面悬在半空（远看纯色方块）。
 * 这里给三张网格加动态索引：每个装饰件找出与它相碰的托件（簇件 / 跨水桥件），托件一件都没画出来时不画它；
 * 贴地件（离地 ≤ FLOAT_M）与找不到托件的（挂在设施插件 / 动件层上，那边自管显隐）照常画。
 * 簇驻留档 / 桥块远近变了才重写索引（走动跨圈时几次 / 分钟）。
 */
const DECO_PAD_M = 0.12
const DECO_GRID_M = 4

/** 大号装饰（招牌字面 / 灯牌）最长边门槛：够大的远处要看得见，托件补进中 / 远子集；小灯头远处随托件省掉。 */
export const DECO_ADOPT_SPAN_M = 1.2

const decoTouches = (c: RoutedPart, d: RoutedPart) =>
  c.x0 <= d.x1 + DECO_PAD_M && c.x1 >= d.x0 - DECO_PAD_M &&
  c.y0 <= d.y1 + DECO_PAD_M && c.y1 >= d.y0 - DECO_PAD_M &&
  c.z0 <= d.z1 + DECO_PAD_M && c.z1 >= d.z0 - DECO_PAD_M

/**
 * 12-09 不缺件：大号常驻装饰（最长边 ≥ minSpan）在簇的中 / 远子集里一件托件都没有时，挑最省的一件托件补进该子集，
 * 再沿支撑链补到落地（接不到地的补件不要）——远处照样「牌 + 柱 + 字」，不悬空也不整块消失。
 * 须在 buildFarBatch / 流式登记 / buildDecoGate 之前调用（改 g.mid / g.far）。返回补进的件数与三角形。
 */
export function adoptDecoCarriers(groups: readonly PartGroup[], deco: readonly BucketPart[], ground: GroundFn, minSpan = DECO_ADOPT_SPAN_M): { mid: number; far: number; tris: number } {
  const grid = new Map<number, [number, RoutedPart][]>()
  const key = (i: number, j: number) => (i + 8192) * 16384 + (j + 8192)
  groups.forEach((g, gi) => {
    for (const p of g.parts) {
      for (let i = Math.floor((p.x0 - DECO_PAD_M) / DECO_GRID_M); i <= Math.floor((p.x1 + DECO_PAD_M) / DECO_GRID_M); i++) {
        for (let j = Math.floor((p.z0 - DECO_PAD_M) / DECO_GRID_M); j <= Math.floor((p.z1 + DECO_PAD_M) / DECO_GRID_M); j++) {
          const k = key(i, j)
          const l = grid.get(k)
          if (l) l.push([gi, p])
          else grid.set(k, [[gi, p]])
        }
      }
    }
  })
  const sets = new Map<PartGroup, { mid: Set<RoutedPart>; far: Set<RoutedPart> }>()
  const setsOf = (g: PartGroup) => {
    let s = sets.get(g)
    if (!s) sets.set(g, (s = { mid: new Set(g.mid), far: new Set(g.far) }))
    return s
  }
  const adds = new Map<PartGroup, { mid: Set<RoutedPart>; far: Set<RoutedPart> }>()
  for (const bp of deco) {
    const d = measurePart(bp, false)
    if (d.span < minSpan || d.y0 <= ground(d.cx, d.cz) + FLOAT_M) continue
    const byGroup = new Map<number, RoutedPart[]>()
    const seen = new Set<RoutedPart>()
    for (let i = Math.floor((d.x0 - DECO_PAD_M) / DECO_GRID_M); i <= Math.floor((d.x1 + DECO_PAD_M) / DECO_GRID_M); i++) {
      for (let j = Math.floor((d.z0 - DECO_PAD_M) / DECO_GRID_M); j <= Math.floor((d.z1 + DECO_PAD_M) / DECO_GRID_M); j++) {
        for (const [gi, c] of grid.get(key(i, j)) ?? []) {
          if (seen.has(c) || !decoTouches(c, d)) continue
          seen.add(c)
          const l = byGroup.get(gi)
          if (l) l.push(c)
          else byGroup.set(gi, [c])
        }
      }
    }
    for (const [gi, cs] of byGroup) {
      const g = groups[gi]
      const have = setsOf(g)
      for (const ring of ['mid', 'far'] as const) {
        // 本来没有这一圈（网格簇无中圈 / 小簇远处整簇不画）就不凭空加圈，避免改流式圈层
        if (!(ring === 'mid' ? g.mid : g.far).length) continue
        if (cs.some(c => have[ring].has(c))) continue
        let best = cs[0]
        for (const c of cs) if (c.verts < best.verts) best = c
        let a = adds.get(g)
        if (!a) adds.set(g, (a = { mid: new Set(), far: new Set() }))
        a[ring].add(best)
        have[ring].add(best)
      }
    }
  }
  let mid = 0
  let far = 0
  let tris = 0
  for (const [g, a] of adds) {
    for (const ring of ['mid', 'far'] as const) {
      if (!a[ring].size) continue
      const base = ring === 'mid' ? g.mid : g.far
      const baseTris = ring === 'mid' ? g.midTris : g.farTris
      let addTris = 0
      for (const p of a[ring]) addTris += (p.verts / 3) * sides(p, true)
      const cap = ring === 'mid' ? LOD_RULES.midCapTris : g.cell ? LOD_RULES.cellFarCapTris : LOD_RULES.farCapTris
      // 已有子集 + 补件为起点，支撑链最多再吃一份本圈上限；补件往下接不到地（吊在上方梁下的挂钩等）就不补——
      // 原子集本身已稳定（每件都有托），剔掉的只会是这次补进来的；那块装饰在本圈照旧由装饰闸藏掉（远处简化，不悬空）
      const sel = withSupports({ list: [...base, ...a[ring]], tris: baseTris + addTris }, g.parts, (baseTris + addTris + cap) / SUPPORT_CAP_K, ground)
      const added = sel.list.length - base.length
      if (ring === 'mid') {
        mid += added
        tris += sel.tris - g.midTris
        g.mid = sel.list
        g.midTris = Math.round(sel.tris)
      } else {
        far += added
        tris += sel.tris - g.farTris
        g.far = sel.list
        g.farTris = Math.round(sel.tris)
      }
    }
  }
  return { mid, far, tris: Math.round(tris) }
}

export interface DecoLayer {
  readonly name: string
  readonly mesh: THREE.Mesh
  /** 与 mesh 几何同序（kit.Bucket.build：部件依次展开、非索引）。 */
  readonly parts: readonly BucketPart[]
}

export interface DecoGate {
  /** residency = 簇当前驻留档；bridgeLean = 该桥块此刻画的是远看版。状态变了才重写索引。 */
  update(residency: (key: string) => string, bridgeLean: (mesh: THREE.Mesh) => boolean): void
  stats(): { parts: number; gated: number; hidden: number; writes: number }
  /** 诊断：当前藏掉的装饰件 [层, 托件所在簇, x, y0, z, 最长边, 色]。 */
  hiddenList(): [string, string, number, number, number, number, string][]
  /** 诊断：(x, z) 半径 r 内的装饰件及其托件（簇 / 是否在中、远子集）。 */
  probe(x: number, z: number, r: number): { layer: string; x: number; y0: number; z: number; span: number; col: string; shown: boolean; carriers: [string, boolean, boolean, number, number][] }[]
}

interface DecoCarrier {
  readonly rp: RoutedPart
  /** 簇序号；桥件 = −1。 */
  readonly gi: number
  readonly mid: boolean
  readonly far: boolean
  /** 桥块序号；簇件 = −1。 */
  readonly bi: number
  readonly lean: boolean
}

interface DecoMesh {
  readonly name: string
  readonly geo: THREE.BufferGeometry
  readonly index: THREE.BufferAttribute
  readonly start: Int32Array
  readonly len: Int32Array
  /** 托件表区间 [refAt[i], refAt[i + 1])；空 = 常画。 */
  readonly refAt: Int32Array
  readonly refs: Int32Array
  readonly info: { x: number; y0: number; z: number; span: number; col: string }[]
  readonly shown: Uint8Array
}

export function buildDecoGate(
  layers: readonly DecoLayer[],
  groups: readonly PartGroup[],
  bridges: readonly BridgeCarrier[],
  ground: GroundFn,
): DecoGate {
  const carriers: DecoCarrier[] = []
  groups.forEach((g, gi) => {
    const mid = new Set(g.mid)
    const far = new Set(g.far)
    for (const rp of g.parts) carriers.push({ rp, gi, mid: mid.has(rp), far: far.has(rp), bi: -1, lean: true })
  })
  const bridgeMeshes: THREE.Mesh[] = []
  for (const b of bridges) {
    let bi = bridgeMeshes.indexOf(b.mesh)
    if (bi < 0) bi = bridgeMeshes.push(b.mesh) - 1
    carriers.push({ rp: b.rp, gi: -1, mid: true, far: true, bi, lean: b.lean })
  }
  // 平面网格哈希（4 m）：托件包围盒（外扩 PAD）覆盖到的格都登记
  const grid = new Map<number, number[]>()
  const cellKey = (i: number, j: number) => (i + 8192) * 16384 + (j + 8192)
  carriers.forEach((c, ci) => {
    const p = c.rp
    const i0 = Math.floor((p.x0 - DECO_PAD_M) / DECO_GRID_M)
    const i1 = Math.floor((p.x1 + DECO_PAD_M) / DECO_GRID_M)
    const j0 = Math.floor((p.z0 - DECO_PAD_M) / DECO_GRID_M)
    const j1 = Math.floor((p.z1 + DECO_PAD_M) / DECO_GRID_M)
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = cellKey(i, j)
        const l = grid.get(k)
        if (l) l.push(ci)
        else grid.set(k, [ci])
      }
    }
  })
  const stamp = new Int32Array(carriers.length).fill(-1)
  let stampAt = 0
  const usedGroups = new Set<number>()
  const usedBridges = new Set<number>()
  const meshes: DecoMesh[] = []
  let total = 0
  let gated = 0
  for (const layer of layers) {
    const geo = layer.mesh.geometry
    const pos = geo.attributes.position
    if (!pos || geo.index) continue
    let count = 0
    for (const p of layer.parts) count += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
    // 与 Bucket.build 不同口径（几何被换过）就不闸，宁可原样常画
    if (count !== pos.count) continue
    const n = layer.parts.length
    const start = new Int32Array(n)
    const len = new Int32Array(n)
    const refAt = new Int32Array(n + 1)
    const refs: number[] = []
    const info: DecoMesh['info'] = []
    let at = 0
    for (let i = 0; i < n; i++) {
      const bp = layer.parts[i]
      const l = bp.geo.index ? bp.geo.index.count : bp.geo.attributes.position.count
      start[i] = at
      len[i] = l
      at += l
      refAt[i] = refs.length
      const d = measurePart(bp, false)
      info.push({ x: Math.round(d.cx), y0: Math.round(d.y0 * 10) / 10, z: Math.round(d.cz), span: Math.round(d.span * 10) / 10, col: `#${bp.color.getHexString()}` })
      total++
      if (d.y0 <= ground(d.cx, d.cz) + FLOAT_M) continue
      stampAt++
      const i0 = Math.floor((d.x0 - DECO_PAD_M) / DECO_GRID_M)
      const i1 = Math.floor((d.x1 + DECO_PAD_M) / DECO_GRID_M)
      const j0 = Math.floor((d.z0 - DECO_PAD_M) / DECO_GRID_M)
      const j1 = Math.floor((d.z1 + DECO_PAD_M) / DECO_GRID_M)
      for (let gi = i0; gi <= i1; gi++) {
        for (let gj = j0; gj <= j1; gj++) {
          const cand = grid.get(cellKey(gi, gj))
          if (!cand) continue
          for (const ci of cand) {
            if (stamp[ci] === stampAt) continue
            stamp[ci] = stampAt
            const c = carriers[ci].rp
            if (
              c.x0 <= d.x1 + DECO_PAD_M && c.x1 >= d.x0 - DECO_PAD_M &&
              c.y0 <= d.y1 + DECO_PAD_M && c.y1 >= d.y0 - DECO_PAD_M &&
              c.z0 <= d.z1 + DECO_PAD_M && c.z1 >= d.z0 - DECO_PAD_M
            ) refs.push(ci)
          }
        }
      }
      if (refs.length > refAt[i]) {
        gated++
        for (let r = refAt[i]; r < refs.length; r++) {
          const c = carriers[refs[r]]
          if (c.gi >= 0) usedGroups.add(c.gi)
          else usedBridges.add(c.bi)
        }
      }
    }
    refAt[n] = refs.length
    const index = new THREE.BufferAttribute(new Uint32Array(pos.count), 1)
    index.setUsage(THREE.DynamicDrawUsage)
    const arr = index.array as Uint32Array
    for (let v = 0; v < pos.count; v++) arr[v] = v
    geo.setIndex(index)
    meshes.push({ name: layer.name, geo, index, start, len, refAt, refs: Int32Array.from(refs), info, shown: new Uint8Array(n).fill(1) })
  }
  // 驻留档码：0 未画 / 1 近 / 2 中 / 3 远
  const ring = new Uint8Array(groups.length).fill(1)
  const lean = new Uint8Array(bridgeMeshes.length)
  const gList = [...usedGroups]
  const bList = [...usedBridges]
  let hidden = 0
  let writes = 0
  const code = (r: string) => (r === 'near' ? 1 : r === 'mid' ? 2 : r === 'far' ? 3 : 0)
  const drawn = (ci: number): boolean => {
    const c = carriers[ci]
    if (c.bi >= 0) return lean[c.bi] ? c.lean : true
    const r = ring[c.gi]
    return r === 1 || (r === 2 && c.mid) || (r === 3 && c.far)
  }
  const rewrite = () => {
    hidden = 0
    for (const m of meshes) {
      const arr = m.index.array as Uint32Array
      let w = 0
      let changed = false
      for (let i = 0; i < m.start.length; i++) {
        let show = true
        const a = m.refAt[i]
        const b = m.refAt[i + 1]
        if (b > a) {
          show = false
          for (let r = a; r < b; r++) {
            if (drawn(m.refs[r])) {
              show = true
              break
            }
          }
        }
        if ((m.shown[i] === 1) !== show) changed = true
        m.shown[i] = show ? 1 : 0
        if (!show) {
          hidden++
          continue
        }
        const s0 = m.start[i]
        const l = m.len[i]
        for (let v = 0; v < l; v++) arr[w++] = s0 + v
      }
      if (!changed) continue
      m.geo.setDrawRange(0, w)
      m.index.clearUpdateRanges()
      if (w > 0) {
        m.index.addUpdateRange(0, w)
        m.index.needsUpdate = true
      }
      writes++
    }
  }
  return {
    update(residency, bridgeLean) {
      let dirty = false
      for (const gi of gList) {
        const r = code(residency(groups[gi].key))
        if (ring[gi] !== r) {
          ring[gi] = r
          dirty = true
        }
      }
      for (const bi of bList) {
        const l = bridgeLean(bridgeMeshes[bi]) ? 1 : 0
        if (lean[bi] !== l) {
          lean[bi] = l
          dirty = true
        }
      }
      if (dirty) rewrite()
    },
    stats: () => ({ parts: total, gated, hidden, writes }),
    probe(x, z, r) {
      const out: ReturnType<DecoGate['probe']> = []
      for (const m of meshes) {
        for (let i = 0; i < m.start.length; i++) {
          const f = m.info[i]
          if (Math.hypot(f.x - x, f.z - z) > r) continue
          const cs: [string, boolean, boolean, number, number][] = []
          for (let k = m.refAt[i]; k < m.refAt[i + 1]; k++) {
            const c = carriers[m.refs[k]]
            cs.push([c.gi >= 0 ? groups[c.gi].key : 'bridge', c.mid, c.far, Math.round(c.rp.y0 * 10) / 10, Math.round(c.rp.span * 10) / 10])
          }
          out.push({ layer: m.name, ...f, shown: m.shown[i] === 1, carriers: cs })
        }
      }
      return out
    },
    hiddenList() {
      const out: [string, string, number, number, number, number, string][] = []
      for (const m of meshes) {
        for (let i = 0; i < m.start.length; i++) {
          if (m.shown[i]) continue
          const c = carriers[m.refs[m.refAt[i]]]
          const f = m.info[i]
          out.push([m.name, c.gi >= 0 ? groups[c.gi].key : 'bridge', f.x, f.y0, f.z, f.span, f.col])
        }
      }
      return out
    },
  }
}
