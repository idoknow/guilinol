/**
 * 惊涛骇浪 pirate.storm 精装程序化几何工厂（DC1 静态雕塑 / DC2 海天特效 / DC3 动态 rig / DC5 玩法件）。
 *
 * 全部曲面放样（Loft / Lathe / Tube / 参数网格），逐顶点平滑法线（ weld 累积面积加权），
 * 顶点色带明暗过渡与贴地接触 AO；纯数据构建，Node 无 WebGL 环境可跑。
 * 属性：position / normal / color / aGlow(0..1) / aMat(0 木石 1 铸铜 2 暖灯 3 海蓝能量)；
 * DC3 另带 aPart(0..12)，DC2 另带 uv / aKind / aParam(vec3)，DC5 另带 aSlot(0..9)。
 * 输出统一为非索引三角形（tri = position.count / 3），DC1 末尾顶点段是可独立翻浪的小旗舰。
 */
import * as THREE from 'three'

export type StormTier = 'desktop' | 'mobile'

const TAU = Math.PI * 2
const DEG = Math.PI / 180

// ── 色板（古典海洋厚涂：深海墨青 / 孔雀翠 / 浪沫象牙 / 做旧红木 / 铸铜鎏金 / 琥珀灯火）──
const ROCK_D = 0x262b30
const ROCK_W = 0x3c434a
const GOLD = 0xd9a53f
const GOLD_L = 0xf5d073
const BRONZE = 0x8a6a2f
const COPPER = 0x7d3a24
const COPPER_D = 0x4a2318
const CHROME = 0xb9c2c9
const LAMP = 0xffb84d
const WINDOW = 0xffbd55
const WOOD_D = 0x3a2117
const WOOD = 0x573120
const WOOD_L = 0x8a5a34
const JADE = 0x247c74
const TENT_D = 0x0f2a34
const TENT_L = 0x1b5254
const TENT_GILD = 0xb58932
const SEA_D = 0x0e5f7c
const SEA_L = 0x1ea8a8
const FOAM = 0xf3efe3
const NAVY = 0x102438
const CRIMSON = 0xc8352b
const ENERGY = 0x2fb5a5
const BOLT = 0xdff6ff
const CANVAS = 0xf2ead8
const STONE_D = 0x3b2d22
const STONE = 0x5c4632

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x)
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const smooth = (x: number): number => {
  const u = clamp(x, 0, 1)
  return u * u * (3 - 2 * u)
}
/** 确定性噪声（无非确定性随机，保证两档与回放一致）。 */
const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453
  return s - Math.floor(s)
}
const noise1 = (x: number): number => {
  const i = Math.floor(x)
  return lerp(hash(i), hash(i + 1), smooth(x - i))
}

type V3 = [number, number, number]
type RGB = [number, number, number]

const COLOR_CACHE = new Map<number, RGB>()
function rgbOf(hex: number): RGB {
  let c = COLOR_CACHE.get(hex)
  if (!c) {
    const t = new THREE.Color(hex)
    c = [t.r, t.g, t.b]
    COLOR_CACHE.set(hex, c)
  }
  return c
}
function mixc(a: number | RGB, b: number | RGB, t: number): RGB {
  const x = typeof a === 'number' ? rgbOf(a) : a
  const y = typeof b === 'number' ? rgbOf(b) : b
  const u = clamp(t, 0, 1)
  return [lerp(x[0], y[0], u), lerp(x[1], y[1], u), lerp(x[2], y[2], u)]
}

/** 逐顶点涂装：颜色 / 明暗 / 自发光 / 材质类 /  shader 参数。 */
interface Coat {
  c?: number | RGB
  shade?: number
  glow?: number
  mat?: number
  param?: V3
}

interface LoftOpts {
  caps?: boolean
  flip?: boolean
  paint?: (ring: number, seg: number, p: V3) => Coat | undefined
}

const _q = new THREE.Quaternion()

/**
 * 合批构建器：顶点按位置 + 部件码 weld，三角形法线面积加权累积到顶点 → 平滑法线。
 * 输出非索引 BufferGeometry，三角形顺序 = 写入顺序（DC1 小旗舰段因此连续可独立更新）。
 */
class Sculptor {
  private px: number[] = []
  private nx: number[] = []
  private cr: number[] = []
  private gl: number[] = []
  private mt: number[] = []
  private pt: number[] = []
  private kd: number[] = []
  private sl: number[] = []
  private uv: number[] = []
  private pm: number[] = []
  private ix: number[] = []
  private weld = new Map<string, number>()
  private tmp = new THREE.Vector3()
  private ref = new THREE.Vector3()
  triCount = 0
  part = 0
  kind = 0
  slot = 0
  matrix: THREE.Matrix4 | null = null

  private want: {part?: boolean; kind?: boolean; slot?: boolean; uv?: boolean; param?: boolean}

  constructor(want: {part?: boolean; kind?: boolean; slot?: boolean; uv?: boolean; param?: boolean} = {}) {
    this.want = want
  }

  get count(): number {
    return this.px.length / 3
  }

  pxOf(i: number): V3 {
    return [this.px[i * 3], this.px[i * 3 + 1], this.px[i * 3 + 2]]
  }

  /** 局部参考点 → 世界系（定向判据必须和顶点同坐标系，否则子装配矩阵下法线会翻面）。 */
  world(p: V3): V3 {
    if (!this.matrix) return p
    this.ref.set(p[0], p[1], p[2]).applyMatrix4(this.matrix)
    return [this.ref.x, this.ref.y, this.ref.z]
  }

  v(x: number, y: number, z: number, coat: Coat = {}, uv?: [number, number]): number {
    if (this.matrix) {
      this.tmp.set(x, y, z).applyMatrix4(this.matrix)
      x = this.tmp.x
      y = this.tmp.y
      z = this.tmp.z
    }
    const part = this.part
    const kind = this.kind
    const slot = this.slot
    const key = `${Math.round(x * 8192)},${Math.round(y * 8192)},${Math.round(z * 8192)},${part},${kind},${slot}`
    const hit = this.weld.get(key)
    if (hit !== undefined) return hit
    const i = this.px.length / 3
    this.weld.set(key, i)
    this.px.push(x, y, z)
    this.nx.push(0, 0, 0)
    const c = coat.c === undefined ? rgbOf(0xffffff) : typeof coat.c === 'number' ? rgbOf(coat.c) : coat.c
    const sh = coat.shade ?? 1
    this.cr.push(c[0] * sh, c[1] * sh, c[2] * sh)
    this.gl.push(coat.glow ?? 0)
    this.mt.push(coat.mat ?? 0)
    this.pt.push(part)
    this.kd.push(kind)
    this.sl.push(slot)
    this.uv.push(uv ? uv[0] : 0, uv ? uv[1] : 0)
    const p = coat.param
    this.pm.push(p ? p[0] : 0, p ? p[1] : 0, p ? p[2] : 0)
    return i
  }

  tri(a: number, b: number, c: number): void {
    const p = this.px
    const ax = p[a * 3]
    const ay = p[a * 3 + 1]
    const az = p[a * 3 + 2]
    const ux = p[b * 3] - ax
    const uy = p[b * 3 + 1] - ay
    const uz = p[b * 3 + 2] - az
    const vx = p[c * 3] - ax
    const vy = p[c * 3 + 1] - ay
    const vz = p[c * 3 + 2] - az
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    for (const j of [a, b, c]) {
      this.nx[j * 3] += nx
      this.nx[j * 3 + 1] += ny
      this.nx[j * 3 + 2] += nz
    }
    this.ix.push(a, b, c)
    this.triCount++
  }

  /** 按参考点自动定向（凸壳外侧），保证封闭体法线朝外。 */
  quad(a: number, b: number, c: number, d: number, ref?: V3): void {
    if (ref) {
      const p = this.px
      const ax = p[a * 3]
      const ay = p[a * 3 + 1]
      const az = p[a * 3 + 2]
      const ux = p[b * 3] - ax
      const uy = p[b * 3 + 1] - ay
      const uz = p[b * 3 + 2] - az
      const vx = p[c * 3] - ax
      const vy = p[c * 3 + 1] - ay
      const vz = p[c * 3 + 2] - az
      const nx = uy * vz - uz * vy
      const ny = uz * vx - ux * vz
      const nz = ux * vy - uy * vx
      const r = this.world(ref)
      const cx = (ax + p[b * 3] + p[c * 3] + p[d * 3]) / 4 - r[0]
      const cy = (ay + p[b * 3 + 1] + p[c * 3 + 1] + p[d * 3 + 1]) / 4 - r[1]
      const cz = (az + p[b * 3 + 2] + p[c * 3 + 2] + p[d * 3 + 2]) / 4 - r[2]
      if (nx * cx + ny * cy + nz * cz < 0) {
        this.tri(a, c, b)
        this.tri(a, d, c)
        return
      }
    }
    this.tri(a, b, c)
    this.tri(a, c, d)
  }

  geometry(): THREE.BufferGeometry {
    const n = this.ix.length
    const pos = new Float32Array(n * 3)
    const nor = new Float32Array(n * 3)
    const col = new Float32Array(n * 3)
    const glow = new Float32Array(n)
    const mat = new Float32Array(n)
    const part = new Float32Array(n)
    const kind = new Float32Array(n)
    const slot = new Float32Array(n)
    const uv = new Float32Array(n * 2)
    const param = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const j = this.ix[i]
      pos[i * 3] = this.px[j * 3]
      pos[i * 3 + 1] = this.px[j * 3 + 1]
      pos[i * 3 + 2] = this.px[j * 3 + 2]
      let nx = this.nx[j * 3]
      let ny = this.nx[j * 3 + 1]
      let nz = this.nx[j * 3 + 2]
      const len = Math.hypot(nx, ny, nz)
      if (len > 1e-9) {
        nx /= len
        ny /= len
        nz /= len
      } else {
        nx = 0
        ny = 1
        nz = 0
      }
      nor[i * 3] = nx
      nor[i * 3 + 1] = ny
      nor[i * 3 + 2] = nz
      col[i * 3] = this.cr[j * 3]
      col[i * 3 + 1] = this.cr[j * 3 + 1]
      col[i * 3 + 2] = this.cr[j * 3 + 2]
      glow[i] = this.gl[j]
      mat[i] = this.mt[j]
      part[i] = this.pt[j]
      kind[i] = this.kd[j]
      slot[i] = this.sl[j]
      uv[i * 2] = this.uv[j * 2]
      uv[i * 2 + 1] = this.uv[j * 2 + 1]
      param[i * 3] = this.pm[j * 3]
      param[i * 3 + 1] = this.pm[j * 3 + 1]
      param[i * 3 + 2] = this.pm[j * 3 + 2]
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1))
    g.setAttribute('aMat', new THREE.BufferAttribute(mat, 1))
    if (this.want.part) g.setAttribute('aPart', new THREE.BufferAttribute(part, 1))
    if (this.want.kind) g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1))
    if (this.want.slot) g.setAttribute('aSlot', new THREE.BufferAttribute(slot, 1))
    if (this.want.uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    if (this.want.param) g.setAttribute('aParam', new THREE.BufferAttribute(param, 3))
    g.computeBoundingSphere()
    return g
  }
}

// ── 曲面工具 ────────────────────────────────────────────────────────────────

function centroid(ring: V3[]): V3 {
  let x = 0
  let y = 0
  let z = 0
  for (const p of ring) {
    x += p[0]
    y += p[1]
    z += p[2]
  }
  const n = Math.max(1, ring.length)
  return [x / n, y / n, z / n]
}

/** 多断面放样：rings 为等长闭合截面序列，自动朝外定向，可选首尾封盖。 */
function loft(s: Sculptor, rings: V3[][], coat: Coat | Coat[], o: LoftOpts = {}): void {
  if (rings.length < 2) return
  const segs = rings[0].length
  const coats: Coat[] = Array.isArray(coat) ? coat : rings.map(() => coat as Coat)
  const ids = rings.map((ring, i) =>
    ring.map((p, j) => {
      const c = (o.paint && o.paint(i, j, p)) || coats[i] || coats[0]
      return s.v(p[0], p[1], p[2], c)
    }),
  )
  const cen = rings.map(centroid)
  for (let i = 0; i < rings.length - 1; i++) {
    const ref: V3 = [(cen[i][0] + cen[i + 1][0]) / 2, (cen[i][1] + cen[i + 1][1]) / 2, (cen[i][2] + cen[i + 1][2]) / 2]
    for (let j = 0; j < segs; j++) {
      const k = (j + 1) % segs
      if (o.flip) s.quad(ids[i][j], ids[i + 1][j], ids[i + 1][k], ids[i][k], ref)
      else s.quad(ids[i][j], ids[i][k], ids[i + 1][k], ids[i + 1][j], ref)
    }
  }
  if (o.caps) {
    for (const end of [0, rings.length - 1]) {
      const ring = rings[end]
      const c = centroid(ring)
      const other = cen[end === 0 ? 1 : rings.length - 2]
      const cw = s.world(c)
      const ow = s.world(other)
      const dir: V3 = [cw[0] - ow[0], cw[1] - ow[1], cw[2] - ow[2]]
      const ci = s.v(c[0], c[1], c[2], (o.paint && o.paint(end, 0, c)) || coats[end] || coats[0])
      for (let j = 0; j < segs; j++) {
        const k = (j + 1) % segs
        const a = ids[end][j]
        const b = ids[end][k]
        const p = s.pxOf(a)
        const qq = s.pxOf(b)
        const nx = (p[1] - cw[1]) * (qq[2] - cw[2]) - (p[2] - cw[2]) * (qq[1] - cw[1])
        const ny = (p[2] - cw[2]) * (qq[0] - cw[0]) - (p[0] - cw[0]) * (qq[2] - cw[2])
        const nz = (p[0] - cw[0]) * (qq[1] - cw[1]) - (p[1] - cw[1]) * (qq[0] - cw[0])
        if (nx * dir[0] + ny * dir[1] + nz * dir[2] >= 0) s.tri(ci, a, b)
        else s.tri(ci, b, a)
      }
    }
  }
}

const _t0 = new THREE.Vector3()
const _t1 = new THREE.Vector3()
const _right = new THREE.Vector3()
const _up = new THREE.Vector3()
const _hint = new THREE.Vector3()

/** 沿折线平行传输标架的圆管（触手 / 浪柱 / 桅杆 / 炮口 / 扶手）。 */
function tube(
  s: Sculptor,
  path: V3[],
  radii: number[],
  radial: number,
  coat: Coat | Coat[],
  o: {caps?: boolean; loop?: boolean; paint?: (i: number, j: number, p: V3) => Coat | undefined} = {},
): void {
  const pts = o.loop ? [...path, path[0]] : path
  if (pts.length < 2) return
  const tans: THREE.Vector3[] = pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    const t = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    if (t.lengthSq() < 1e-10) t.set(0, 1, 0)
    return t.normalize()
  })
  _hint.set(0, 1, 0)
  if (Math.abs(tans[0].dot(_hint)) > 0.9) _hint.set(1, 0, 0)
  _right.crossVectors(_hint, tans[0]).normalize()
  const rings: V3[][] = []
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      _t0.copy(tans[i - 1])
      _t1.copy(tans[i])
      _q.setFromUnitVectors(_t0, _t1)
      _right.applyQuaternion(_q).normalize()
    }
    _up.crossVectors(tans[i], _right).normalize()
    const r = radii[Math.min(i, radii.length - 1)]
    const ring: V3[] = []
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * TAU
      const ca = Math.cos(a) * r
      const sa = Math.sin(a) * r
      ring.push([
        pts[i][0] + _right.x * ca + _up.x * sa,
        pts[i][1] + _right.y * ca + _up.y * sa,
        pts[i][2] + _right.z * ca + _up.z * sa,
      ])
    }
    rings.push(ring)
  }
  loft(s, rings, coat, {caps: o.caps ?? true, paint: o.paint})
}

interface GridVert {
  p: V3
  coat?: Coat
}

/** 参数曲面网格（u 可环绕）：漩涡海面 / 卷浪墙 / 帆 / 光锥 / 浮雕带。 */
function grid(
  s: Sculptor,
  cols: number,
  rows: number,
  fn: (u: number, v: number) => GridVert,
  o: {wrapU?: boolean; wrapV?: boolean; flip?: boolean; ref?: V3} = {},
): void {
  const nu = o.wrapU ? cols : cols + 1
  const nv = o.wrapV ? rows : rows + 1
  const ids: number[][] = []
  for (let i = 0; i < nu; i++) {
    const row: number[] = []
    const u = i / cols
    for (let j = 0; j < nv; j++) {
      const v = j / rows
      const g = fn(u, v)
      row.push(s.v(g.p[0], g.p[1], g.p[2], g.coat || {}, [u, v]))
    }
    ids.push(row)
  }
  for (let i = 0; i < cols; i++) {
    const i2 = (i + 1) % nu
    for (let j = 0; j < rows; j++) {
      const j2 = (j + 1) % nv
      const a = ids[i][j]
      const b = ids[i2][j]
      const c = ids[i2][j2]
      const d = ids[i][j2]
      if (o.ref) s.quad(a, b, c, d, o.ref)
      else if (o.flip) {
        s.tri(a, c, b)
        s.tri(a, d, c)
      } else {
        s.tri(a, b, c)
        s.tri(a, c, d)
      }
    }
  }
}

/** 水平圆环带（法线朝上）。 */
function annulus(s: Sculptor, r0: number, r1: number, y: number, segs: number, coat: Coat, arc0 = 0, arcL = TAU): void {
  grid(
    s,
    segs,
    1,
    (u, v) => {
      const a = arc0 + u * arcL
      const r = lerp(r0, r1, v)
      return {p: [Math.sin(a) * r, y, Math.cos(a) * r], coat}
    },
    {wrapU: Math.abs(arcL - TAU) < 1e-6, flip: true},
  )
}

/** 小灯珠 / 铆钉（两极收口的车削珠）。 */
function bead(s: Sculptor, r: number, x: number, y: number, z: number, segs: number, coat: Coat): void {
  const prof: [number, number][] = [
    [0, -r],
    [r, 0],
    [0, r],
  ]
  const rings: V3[][] = prof.map(([rr, yy]) => {
    const ring: V3[] = []
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU
      ring.push([x + Math.sin(a) * rr, y + yy, z + Math.cos(a) * rr])
    }
    return ring
  })
  const ids = rings.map(ring => ring.map(p => s.v(p[0], p[1], p[2], coat)))
  for (let j = 0; j < segs; j++) {
    const k = (j + 1) % segs
    s.tri(ids[0][j], ids[1][k], ids[1][j])
    s.tri(ids[2][j], ids[1][j], ids[1][k])
  }
}

/** 超椭圆闭合截面（n 越大越方，用于包覆旧盒体又不露方块棱）。 */
function superRing(
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  segs: number,
  n: number,
  axis: 'x' | 'y' = 'y',
): V3[] {
  const ring: V3[] = []
  const e = 2 / n
  for (let j = 0; j < segs; j++) {
    const a = (j / segs) * TAU
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const u = Math.sign(ca) * Math.abs(ca) ** e * rx
    const v = Math.sign(sa) * Math.abs(sa) ** e * ry
    if (axis === 'y') ring.push([cx + u, cy, cz + v])
    else ring.push([cx, cy + v, cz + u])
  }
  return ring
}

/** 贴地接触 AO：越靠近底面越暗。 */
const ao = (h: number, span: number, floor = 0.52): number => floor + (1 - floor) * smooth(h / span)

// ── DC1 静态精装雕塑 ─────────────────────────────────────────────────────────

export interface StaticSculptureOpts {
  cx: number
  cy: number
  cz: number
  eggX: number
  eggY: number
  eggZ: number
  photoX: number
  photoY: number
  photoZ: number
  tier: StormTier
}

export interface StaticSculpture {
  geo: THREE.BufferGeometry
  shipStartVertex: number
  shipVertexCount: number
  pivotY: number
  tri: number
}

/** 基台留空：东南上客闸 25°..43°、正南下客闸 −9°..+9°（角度自 +z 起算，与旧闸同口径）。 */
const REEF_ARCS: readonly (readonly [number, number])[] = [
  [9 * DEG, 25 * DEG],
  [43 * DEG, 351 * DEG],
]
const LAMP_ANGLES = [60, 100, 140, 185, 225, 265].map(d => d * DEG)

function reefAndSkirt(s: Sculptor, cx: number, cy: number, cz: number, desk: boolean): void {
  const cols = desk ? 54 : 22
  const rows = desk ? 3 : 2
  for (const [a0, a1] of REEF_ARCS) {
    const n = Math.max(3, Math.round((cols * (a1 - a0)) / TAU))
    // 玄武海礁外壁：错落石棱 + 底部接触 AO
    grid(
      s,
      n,
      rows,
      (u, v) => {
        const a = a0 + u * (a1 - a0)
        const cl = Math.floor(u * n)
        const h = 0.44 + 0.28 * hash(cl * 3.7 + a0)
        const bump = 0.05 * noise1(cl * 2.3 + v * 1.7)
        const r = 5.5 + 0.16 * (1 - v) + bump
        const y = cy + v * h
        const shade = ao(v * h, 0.5, 0.5) * (0.9 + 0.16 * hash(cl * 1.9))
        return {
          p: [cx + Math.sin(a) * r, y, cz + Math.cos(a) * r],
          coat: {c: mixc(ROCK_D, ROCK_W, 0.25 + 0.6 * v * hash(cl)), shade, mat: 0},
        }
      },
      {flip: false, ref: [cx, cy + 0.3, cz]},
    )
    // 礁顶面（向内接到旧八角台边）
    grid(
      s,
      n,
      1,
      (u, v) => {
        const a = a0 + u * (a1 - a0)
        const cl = Math.floor(u * n)
        const h = 0.44 + 0.28 * hash(cl * 3.7 + a0)
        const r = lerp(5.5 + 0.05 * noise1(cl * 2.3 + 1.7), 5.28, v)
        return {
          p: [cx + Math.sin(a) * r, cy + h, cz + Math.cos(a) * r],
          coat: {c: mixc(ROCK_W, ROCK_D, 0.35 * v), shade: 0.95, mat: 0},
        }
      },
      {flip: true},
    )
    // 鎏金波涛浮雕腰线环
    const gn = desk ? 40 : 20
    const m = Math.max(3, Math.round((gn * (a1 - a0)) / TAU))
    grid(
      s,
      m,
      desk ? 2 : 1,
      (u, v) => {
        const a = a0 + u * (a1 - a0)
        const w = Math.sin(a * 18)
        const r = 5.545 + 0.045 * w
        const y = cy + 0.3 + v * 0.14 + 0.028 * Math.sin(a * 18 + 1.1)
        return {
          p: [cx + Math.sin(a) * r, y, cz + Math.cos(a) * r],
          coat: {c: mixc(GOLD, GOLD_L, 0.3 + 0.4 * (0.5 + 0.5 * w)), shade: 0.9 + 0.2 * v, mat: 1},
        }
      },
      {ref: [cx, cy + 0.37, cz]},
    )
  }
}

function lampPosts(s: Sculptor, cx: number, cy: number, cz: number, desk: boolean): void {
  const segs = desk ? 6 : 4
  for (const a of LAMP_ANGLES) {
    const x = cx + Math.sin(a) * 5.56
    const z = cz + Math.cos(a) * 5.56
    const post: [number, number][] = desk
      ? [
          [0.13, 0],
          [0.085, 1.7],
          [0.065, 3.42],
          [0.1, 3.52],
        ]
      : [
          [0.12, 0],
          [0.07, 3.42],
          [0.1, 3.52],
        ]
    const rings: V3[][] = post.map(([r, y]) => {
      const ring: V3[] = []
      for (let j = 0; j < segs; j++) {
        const t = (j / segs) * TAU
        ring.push([x + Math.sin(t) * r, cy + y, z + Math.cos(t) * r])
      }
      return ring
    })
    loft(
      s,
      rings,
      {c: BRONZE, mat: 1},
      {
        caps: true,
        paint: (_i, _j, p) => ({
          c: mixc(COPPER_D, BRONZE, smooth((p[1] - cy) / 3.4)),
          shade: ao(p[1] - cy, 0.7, 0.55),
          mat: 1,
        }),
      },
    )
    // 顶挂暖琥珀海盗提灯
    const ly = cy + 3.62
    const lampProf: [number, number][] = desk
      ? [
          [0.02, 0],
          [0.16, 0.12],
          [0.13, 0.34],
          [0.02, 0.44],
        ]
      : [
          [0.02, 0],
          [0.16, 0.14],
          [0.02, 0.44],
        ]
    const lr: V3[][] = lampProf.map(([r, y]) => {
      const ring: V3[] = []
      for (let j = 0; j < segs; j++) {
        const t = (j / segs) * TAU
        ring.push([x + Math.sin(t) * r, ly + y, z + Math.cos(t) * r])
      }
      return ring
    })
    loft(s, lr, {c: LAMP, glow: 1, mat: 2}, {caps: false})
    // 灯帽
    if (desk) bead(s, 0.06, x, ly + 0.48, z, segs, {c: GOLD, mat: 1})
  }
}

/** 中心柱覆壳 + 3 条 S 型大弧度海兽触手（外张回钩缠船腹）+ 3 股螺旋浪柱（托举旗舰，遮盖旧圆筒）。 */
function tentacles(s: Sculptor, cx: number, cy: number, cz: number, desk: boolean): void {
  const colRings: V3[][] = [0.62, 0.58, 0.52].map((r, i) => {
    const y = cy + [0.58, 3.4, 7.42][i]
    const ring: V3[] = []
    const segs = desk ? 10 : 6
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU
      const rr = r * (1 + 0.05 * Math.sin(a * 3 + i))
      ring.push([cx + Math.sin(a) * rr, y, cz + Math.cos(a) * rr])
    }
    return ring
  })
  loft(
    s,
    colRings,
    {c: ROCK_D, mat: 0},
    {
      caps: true,
      paint: (_i, _j, p) => ({
        c: mixc(ROCK_D, TENT_D, smooth((p[1] - cy) / 7)),
        shade: ao(p[1] - cy, 1.2, 0.5),
        mat: 0,
      }),
    },
  )

  // 经典 S 型卷曲：粗根贴柱 → 优雅外张到 2.0..2.35 m 大弧 → 回钩上缠船腹 → 尖端向外打卷
  const nodes = desk ? 15 : 9
  const radial = desk ? 7 : 5
  for (let t = 0; t < 3; t++) {
    const a0 = (t / 3) * TAU + 0.4
    const arcR = 2.0 + 0.35 * hash(t * 7.7 + 2.1)
    const tipY = 8.3 + 0.5 * t
    const tipR = 1.16 + 0.1 * hash(t * 3.1 + 0.7)
    const pointAt = (u: number): {p: V3; r: number; rad: number; a: number} => {
      const flare = smooth(u / 0.52)
      const hook = smooth((u - 0.52) / 0.48)
      const curl = smooth((u - 0.84) / 0.16)
      const r = lerp(lerp(0.68, arcR, flare), tipR, hook) + 0.34 * curl
      const a = a0 + u * 1.5 * Math.PI + 0.6 * curl
      const y = cy + lerp(0.62, tipY, u ** 1.06)
      const rad = lerp(0.36, 0.07, u ** 0.9)
      return {p: [cx + Math.sin(a) * r, y, cz + Math.cos(a) * r], r, rad, a}
    }
    const path: V3[] = []
    const radii: number[] = []
    for (let i = 0; i < nodes; i++) {
      const {p, rad} = pointAt(i / (nodes - 1))
      path.push(p)
      radii.push(rad)
    }
    tube(
      s,
      path,
      radii,
      radial,
      {c: TENT_D, mat: 0},
      {
        caps: true,
        paint: (i, j) => {
          const u = i / (nodes - 1)
          const lit = 0.5 + 0.5 * Math.cos((j / radial) * TAU - a0)
          const ridge = smooth((lit - 0.78) / 0.22) * smooth((u - 0.12) / 0.4)
          return {
            c: mixc(mixc(TENT_D, TENT_L, 0.25 + 0.65 * u * lit), TENT_GILD, 0.6 * ridge),
            shade: 0.78 + 0.3 * lit,
            mat: ridge > 0.55 ? 1 : 0,
          }
        },
      },
    )
    // 内侧沿曲线镶嵌古铜鎏金圆环吸盘
    const suck = desk ? 7 : 3
    for (let k = 0; k < suck; k++) {
      const u = 0.16 + (k / (suck - 1)) * 0.68
      const {p, r, rad, a} = pointAt(u)
      const rs = r - rad * 0.8
      bead(s, lerp(0.12, 0.06, u), cx + Math.sin(a) * rs, p[1], cz + Math.cos(a) * rs, desk ? 5 : 4, {
        c: TENT_GILD,
        shade: 1.05,
        mat: 1,
      })
    }
  }
  // 3 股螺旋升腾浪柱
  const wn = desk ? 7 : 4
  const wRadial = desk ? 6 : 3
  for (let t = 0; t < 3; t++) {
    const a0 = (t / 3) * TAU + 1.9
    const path: V3[] = []
    const radii: number[] = []
    for (let i = 0; i < wn; i++) {
      const u = i / (wn - 1)
      const a = a0 - u * 1.9 * Math.PI
      const r = lerp(1.28, 0.66, smooth(u))
      path.push([cx + Math.sin(a) * r, cy + 2.5 + u * 4.3, cz + Math.cos(a) * r])
      radii.push(0.24 * (1 - 0.68 * u) + 0.035)
    }
    tube(
      s,
      path,
      radii,
      wRadial,
      {c: SEA_D, mat: 0},
      {
        caps: true,
        paint: (i, j) => {
          const u = i / (wn - 1)
          const lit = 0.5 + 0.5 * Math.cos((j / wRadial) * TAU + a0)
          return {
            c: mixc(mixc(SEA_D, SEA_L, u), FOAM, smooth((u - 0.62) / 0.38) * 0.85),
            shade: 0.8 + 0.3 * lit,
            mat: 0,
          }
        },
      },
    )
  }
}

/** 旗舰船壳断面：平底圆弧 + 平甲板，p 指数控制丰满度（保证吞没旧盒体且留净隙）。 */
const HULL_STATIONS: readonly (readonly [number, number, number, number])[] = [
  [-2.55, 0.86, -0.66, 1.34],
  [-2.05, 1.12, -0.92, 1.22],
  [-1.45, 1.17, -1.02, 1.18],
  [-0.7, 1.18, -1.06, 1.18],
  [0.1, 1.18, -1.06, 1.18],
  [0.9, 1.18, -1.05, 1.18],
  [1.7, 1.16, -1.0, 1.2],
  [2.3, 1.1, -0.86, 1.24],
  [2.9, 0.8, -0.56, 1.28],
  [3.45, 0.2, -0.16, 1.1],
]
const HULL_P = 0.42

function hullRing(x: number, w: number, yb: number, yt: number, k: number): V3[] {
  const ring: V3[] = []
  for (let j = 0; j <= k; j++) {
    const a = (j / k) * Math.PI
    const cz = Math.cos(a)
    const sy = Math.sin(a)
    ring.push([x, yt - (yt - yb) * sy ** HULL_P, -w * Math.sign(cz) * Math.abs(cz) ** HULL_P])
  }
  for (const f of [0.55, 0, -0.55]) ring.push([x, yt + 0.03 * (1 - f * f), w * f])
  return ring
}

function hullCoat(y: number, deck: boolean): Coat {
  if (deck) return {c: mixc(WOOD, WOOD_L, 0.45), shade: 1.04, mat: 0}
  if (y < -0.45)
    return {c: mixc(0x241209, WOOD_D, smooth((y + 1.1) / 0.65)), shade: 0.6 + 0.34 * smooth((y + 1.1) / 0.65), mat: 0}
  if (y < 0.34) return {c: mixc(WOOD_D, WOOD, smooth((y + 0.45) / 0.79)), shade: 0.94, mat: 0}
  if (y < 0.62) return {c: mixc(GOLD, GOLD_L, 0.25 + 0.3 * Math.sin(y * 46)), shade: 1.05, mat: 1}
  if (y < 0.92) return {c: WOOD, shade: 1, mat: 0}
  return {c: mixc(WOOD, JADE, smooth((y - 0.92) / 0.26)), shade: 1.02, mat: 0}
}

function flagship(s: Sculptor, cx: number, cy: number, cz: number, desk: boolean): void {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(cx, cy + 7.4, cz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.5, 22 * DEG, 'YXZ')),
    new THREE.Vector3(1, 1, 1),
  )
  s.matrix = m
  const st = desk ? HULL_STATIONS : HULL_STATIONS.filter((_v, i) => i % 2 === 0 || i === HULL_STATIONS.length - 1)
  const k = desk ? 10 : 6
  const rings = st.map(([x, w, yb, yt]) => hullRing(x, w, yb, yt, k))
  loft(
    s,
    rings,
    {c: WOOD, mat: 0},
    {
      caps: true,
      paint: (_i, j, p) => hullCoat(p[1], j > k),
    },
  )
  // 鎏金舷缘扶手（沿甲板边线闭环）
  const rail: V3[] = []
  for (const [x, w, , yt] of st) rail.push([x, yt + 0.05, -w + 0.03])
  for (let i = st.length - 1; i >= 0; i--) {
    const [x, w, , yt] = st[i]
    rail.push([x, yt + 0.05, w - 0.03])
  }
  tube(s, rail, [0.045], desk ? 5 : 4, {c: GOLD, mat: 1}, {caps: false, loop: true})

  // 船尾尾楼
  const castleX = desk ? [-2.55, -2.15, -1.75, -1.35] : [-2.55, -1.95, -1.35]
  const cr = castleX.map((x, i) => {
    const t = i / (castleX.length - 1)
    return superRing(x, 1.56, 0, lerp(0.74, 0.6, t), 0.72, desk ? 8 : 6, 3.2, 'x')
  })
  loft(
    s,
    cr,
    {c: WOOD, mat: 0},
    {
      caps: true,
      paint: (_i, _j, p) => ({
        c: p[1] > 2.05 ? mixc(WOOD, GOLD, 0.55) : mixc(WOOD_D, WOOD, smooth((p[1] - 0.85) / 1.2)),
        shade: 0.86 + 0.22 * smooth((p[1] - 0.85) / 1.4),
        mat: p[1] > 2.05 ? 1 : 0,
      }),
    },
  )
  // 3 扇自发光拱形格窗（尾板外侧）
  for (const z of [-0.42, 0, 0.42]) {
    grid(
      s,
      desk ? 4 : 3,
      2,
      (u, v) => {
        const zz = z + (u - 0.5) * 0.3
        const arch = 1 - (2 * u - 1) ** 2
        const y = 1.22 + v * (0.5 + 0.2 * arch)
        return {p: [-2.585, y, zz], coat: {c: mixc(WINDOW, LAMP, 0.3 * v), glow: 1, mat: 2, shade: 0.9 + 0.2 * arch}}
      },
      {flip: true},
    )
  }
  // 双侧鎏金尾灯笼
  for (const z of [-0.8, 0.8]) {
    const prof: [number, number][] = [
      [0.02, 0],
      [0.11, 0.1],
      [0.02, 0.26],
    ]
    const rr = prof.map(([r, y]) => {
      const ring: V3[] = []
      for (let j = 0; j < 6; j++) {
        const a = (j / 6) * TAU
        ring.push([-2.35 + Math.sin(a) * r, 2.16 + y, z + Math.cos(a) * r])
      }
      return ring
    })
    loft(s, rr, {c: LAMP, glow: 1, mat: 2}, {})
  }

  // 船首斜桅 + 海龙首
  tube(
    s,
    [
      [2.8, 1.12, 0],
      [3.5, 1.42, 0],
      [4.4, 1.8, 0],
    ],
    [0.09, 0.065, 0.03],
    desk ? 6 : 5,
    {c: WOOD_D, mat: 0},
    {
      caps: true,
      paint: i => ({c: mixc(WOOD_D, GOLD, i === 2 ? 0.7 : 0.1), shade: 1, mat: i === 2 ? 1 : 0}),
    },
  )
  tube(
    s,
    [
      [3.0, 0.62, 0],
      [3.32, 0.86, 0],
      [3.62, 1.12, 0],
      [3.82, 1.34, 0],
    ],
    [0.2, 0.17, 0.12, 0.04],
    desk ? 6 : 5,
    {c: JADE, mat: 1},
    {
      caps: true,
      paint: (i, j) => ({
        c: mixc(TENT_D, JADE, 0.3 + 0.5 * (i / 3)),
        shade: 0.85 + 0.25 * (0.5 + 0.5 * Math.cos((j / 6) * TAU)),
        mat: 1,
      }),
    },
  )
  for (const sz of [-1, 1]) {
    tube(
      s,
      [
        [3.3, 1.0, sz * 0.1],
        [3.42, 1.28, sz * 0.2],
        [3.3, 1.5, sz * 0.26],
      ],
      [0.045, 0.03, 0.012],
      4,
      {c: GOLD, mat: 1},
      {caps: true},
    )
  }

  // 青铜炮口
  const guns = desk ? [-0.95, 0.15, 1.25] : [-0.6, 0.9]
  for (const x of guns) {
    const w = interpStation(x, 1)
    for (const sz of [-1, 1]) {
      const z0 = sz * (w * 0.9)
      tube(
        s,
        [
          [x, 0.34, z0],
          [x, 0.3, z0 + sz * 0.2],
          [x, 0.26, z0 + sz * 0.4],
        ],
        [0.1, 0.085, 0.07],
        desk ? 6 : 4,
        {c: BRONZE, mat: 1},
        {
          caps: true,
          paint: i => ({c: mixc(COPPER_D, BRONZE, 0.35 + 0.3 * i), shade: 1.02, mat: 1}),
        },
      )
    }
  }

  // 主桅 + 瞭望斗 + 鎏金灯塔灯笼座；前桅（包覆旧断桅）
  const mainProf: [number, number][] = desk
    ? [
        [0.2, 1.0],
        [0.16, 3.0],
        [0.12, 5.3],
      ]
    : [
        [0.2, 1.0],
        [0.12, 5.3],
      ]
  const mr = mainProf.map(([r, y]) => {
    const ring: V3[] = []
    const segs = desk ? 8 : 6
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU
      ring.push([-0.6 + Math.sin(a) * r, y, Math.cos(a) * r])
    }
    return ring
  })
  loft(
    s,
    mr,
    {c: WOOD_D, mat: 0},
    {caps: true, paint: (_i, _j, p) => ({c: mixc(WOOD_D, WOOD, smooth((p[1] - 1) / 4)), shade: 0.95, mat: 0})},
  )
  tube(
    s,
    [
      [1.2, 1.0, 0],
      [1.62, 2.3, 0],
      [2.03, 3.62, 0],
    ],
    [0.16, 0.13, 0.1],
    desk ? 6 : 5,
    {c: WOOD_D, mat: 0},
    {caps: true},
  )
  const nest: [number, number][] = [
    [0.17, 4.82],
    [0.44, 4.94],
    [0.4, 5.14],
  ]
  const nr = nest.map(([r, y]) => {
    const ring: V3[] = []
    const segs = desk ? 8 : 6
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU
      ring.push([-0.6 + Math.sin(a) * r, y, Math.cos(a) * r])
    }
    return ring
  })
  loft(
    s,
    nr,
    {c: WOOD, mat: 0},
    {caps: true, paint: (_i, _j, p) => ({c: p[1] > 5.05 ? GOLD : WOOD, shade: 1, mat: p[1] > 5.05 ? 1 : 0})},
  )
  const lampProf: [number, number][] = [
    [0.02, 5.34],
    [0.14, 5.46],
    [0.02, 5.66],
  ]
  const lr = lampProf.map(([r, y]) => {
    const ring: V3[] = []
    for (let j = 0; j < 6; j++) {
      const a = (j / 6) * TAU
      ring.push([-0.6 + Math.sin(a) * r, y, Math.cos(a) * r])
    }
    return ring
  })
  loft(s, lr, {c: LAMP, glow: 1, mat: 2}, {})
  s.matrix = null
}

function interpStation(x: number, field: 1 | 2 | 3): number {
  const st = HULL_STATIONS
  if (x <= st[0][0]) return st[0][field]
  for (let i = 1; i < st.length; i++) {
    if (x <= st[i][0]) {
      const t = (x - st[i - 1][0]) / (st[i][0] - st[i - 1][0])
      return lerp(st[i - 1][field], st[i][field], t)
    }
  }
  return st[st.length - 1][field]
}

/** ③ 出口「怒海留影阁」（ry = 0.8，占地半径 ≤ 0.48 m）。 */
function photoPavilion(s: Sculptor, x: number, y: number, z: number, desk: boolean): void {
  s.matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.8, 0, 'YXZ')),
    new THREE.Vector3(1, 1, 1),
  )
  const segs = desk ? 8 : 6
  const base = [superRing(0, 0.02, 0, 0.44, 0.3, segs, 4), superRing(0, 0.16, 0, 0.4, 0.27, segs, 4)]
  loft(
    s,
    base,
    {c: STONE_D, mat: 0},
    {
      caps: true,
      paint: (_i, _j, p) => ({c: mixc(STONE_D, STONE, smooth(p[1] / 0.16)), shade: ao(p[1], 0.16, 0.5), mat: 0}),
    },
  )
  for (const sx of [-0.3, 0.3]) {
    const prof: [number, number][] = desk
      ? [
          [0.06, 0.16],
          [0.045, 0.7],
          [0.055, 1.1],
          [0.07, 1.16],
        ]
      : [
          [0.06, 0.16],
          [0.05, 1.1],
          [0.07, 1.16],
        ]
    const rings = prof.map(([r, yy]) => {
      const ring: V3[] = []
      for (let j = 0; j < segs; j++) {
        const a = (j / segs) * TAU
        ring.push([sx + Math.sin(a) * r, yy, Math.cos(a) * r])
      }
      return ring
    })
    loft(
      s,
      rings,
      {c: GOLD, mat: 1},
      {
        caps: true,
        paint: (_i, _j, p) => ({
          c: mixc(BRONZE, GOLD_L, smooth((p[1] - 0.16) / 1)),
          shade: 0.9 + 0.18 * smooth(p[1] / 1.16),
          mat: 1,
        }),
      },
    )
  }
  // 弧形海浪额枋
  const arc: V3[] = []
  for (let i = 0; i <= (desk ? 5 : 3); i++) {
    const u = i / (desk ? 5 : 3)
    arc.push([lerp(-0.34, 0.34, u), 1.18 + 0.1 * Math.sin(u * Math.PI) + 0.02 * Math.sin(u * 9), 0])
  }
  tube(s, arc, [0.05], desk ? 5 : 4, {c: GOLD, mat: 1}, {caps: true})
  // 双面发光铜框展示画板
  const panel = [superRing(0, 0.78, 0.045, 0.26, 0.24, 6, 5, 'x'), superRing(0, 0.78, -0.045, 0.26, 0.24, 6, 5, 'x')]
  loft(
    s,
    panel,
    {c: WINDOW, glow: 0.55, mat: 2},
    {
      caps: true,
      paint: (_i, _j, p) => ({
        c: mixc(CANVAS, WINDOW, 0.4),
        glow: 0.55,
        mat: 2,
        shade: 0.85 + 0.25 * smooth((p[1] - 0.54) / 0.5),
      }),
    },
  )
  const frame: V3[] = [
    [-0.27, 0.55, 0],
    [0.27, 0.55, 0],
    [0.27, 1.02, 0],
    [-0.27, 1.02, 0],
  ]
  tube(s, frame, [0.028], 4, {c: GOLD, mat: 1}, {caps: false, loop: true})
  // 顶挂暖琥珀船灯
  const prof: [number, number][] = [
    [0.02, 1.3],
    [0.1, 1.4],
    [0.02, 1.54],
  ]
  const rr = prof.map(([r, yy]) => {
    const ring: V3[] = []
    for (let j = 0; j < 6; j++) {
      const a = (j / 6) * TAU
      ring.push([Math.sin(a) * r, yy, Math.cos(a) * r])
    }
    return ring
  })
  loft(s, rr, {c: LAMP, glow: 1, mat: 2}, {})
  s.matrix = null
}

/** ④ 入口「海神罗盘起浪台」（占地半径 ≤ 0.48 m，末尾小旗舰另段）。 */
function compassPlatform(s: Sculptor, x: number, y: number, z: number, desk: boolean): void {
  s.matrix = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1))
  const segs = desk ? 12 : 6
  const body = [
    superRing(0, 0.02, 0, 0.46, 0.29, segs, 6),
    superRing(0, 0.46, 0, 0.45, 0.285, segs, 6),
    superRing(0, 0.9, 0, 0.44, 0.28, segs, 6),
  ]
  loft(
    s,
    body,
    {c: BRONZE, mat: 1},
    {
      caps: true,
      paint: (_i, _j, p) => ({
        c: mixc(COPPER_D, BRONZE, 0.3 + 0.5 * smooth(p[1] / 0.9)),
        shade: ao(p[1], 0.5, 0.5),
        mat: 1,
      }),
    },
  )
  // 罗盘刻度环
  annulus(s, 0.3, 0.42, 0.905, segs, {c: GOLD_L, mat: 1, shade: 1.05})
  // 深海雕浪槽（吞没旧钴蓝浪纹盖）
  const trough = [superRing(0, 0.92, 0, 0.475, 0.335, segs, 8), superRing(0, 1.12, 0, 0.45, 0.31, segs, 8)]
  loft(
    s,
    trough,
    {c: SEA_D, mat: 0},
    {
      caps: true,
      paint: (i, j, p) => {
        const w = 0.5 + 0.5 * Math.sin((j / segs) * TAU * 4)
        return {
          c: mixc(mixc(SEA_D, SEA_L, 0.4 + 0.4 * w), FOAM, i === 1 ? 0.55 * w : 0.1),
          shade: 0.85 + 0.25 * w,
          mat: 0,
        }
      },
    },
  )
  // 侧面青铜摇柄（含旧摇柄护罩）
  const housing = [superRing(0.44, 0.88, 0.07, 0.1, 0.11, 6, 4, 'x'), superRing(0.5, 0.88, 0.07, 0.06, 0.07, 6, 4, 'x')]
  loft(s, housing, {c: BRONZE, mat: 1}, {caps: true})
  tube(
    s,
    [
      [0.46, 0.88, 0.07],
      [0.47, 0.74, 0.07],
      [0.4, 0.7, 0.07],
    ],
    [0.028, 0.024, 0.02],
    desk ? 5 : 4,
    {c: GOLD, mat: 1},
    {caps: true},
  )
  // 顶侧暖橙提灯
  tube(
    s,
    [
      [-0.3, 1.1, -0.16],
      [-0.3, 1.34, -0.16],
    ],
    [0.025],
    4,
    {c: BRONZE, mat: 1},
    {caps: true},
  )
  const prof: [number, number][] = [
    [0.02, 1.34],
    [0.09, 1.43],
    [0.02, 1.55],
  ]
  const rr = prof.map(([r, yy]) => {
    const ring: V3[] = []
    for (let j = 0; j < 6; j++) {
      const a = (j / 6) * TAU
      ring.push([-0.3 + Math.sin(a) * r, yy, -0.16 + Math.cos(a) * r])
    }
    return ring
  })
  loft(s, rr, {c: LAMP, glow: 1, mat: 2}, {})
  s.matrix = null
}

/** 末尾顶点段：可独立翻浪的小型曲面海盗旗舰（绕 (eggX, eggY+1.24, eggZ) 摇摆）。 */
function miniFlagship(s: Sculptor, x: number, pivotY: number, z: number, desk: boolean): void {
  s.matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(x, pivotY, z),
    new THREE.Quaternion(),
    new THREE.Vector3(1, 1, 1),
  )
  const st: [number, number, number, number][] = desk
    ? [
        [-0.4, 0.1, -0.05, 0.07],
        [-0.24, 0.17, -0.13, 0.09],
        [0.0, 0.19, -0.16, 0.09],
        [0.24, 0.17, -0.13, 0.1],
        [0.46, 0.06, -0.03, 0.13],
      ]
    : [
        [-0.4, 0.11, -0.06, 0.08],
        [0.0, 0.19, -0.16, 0.09],
        [0.46, 0.06, -0.03, 0.13],
      ]
  const k = desk ? 6 : 3
  const rings = st.map(([xx, w, yb, yt]) => hullRing(xx, w, yb, yt, k))
  loft(
    s,
    rings,
    {c: WOOD, mat: 0},
    {
      caps: true,
      paint: (_i, j, p) => {
        if (j > k) return {c: mixc(WOOD, WOOD_L, 0.5), shade: 1.05, mat: 0}
        if (p[1] < -0.06) return {c: WOOD_D, shade: 0.7, mat: 0}
        if (p[1] < 0.02) return {c: GOLD, shade: 1.05, mat: 1}
        return {c: WOOD, shade: 1, mat: 0}
      },
    },
  )
  // 双桅
  for (const [mx, top] of [
    [-0.07, 0.52],
    [0.2, 0.36],
  ] as const) {
    const prof: [number, number][] = [
      [0.035, 0.05],
      [0.022, top],
    ]
    const rr = prof.map(([r, yy]) => {
      const ring: V3[] = []
      for (let j = 0; j < (desk ? 6 : 4); j++) {
        const a = (j / (desk ? 6 : 4)) * TAU
        ring.push([mx + Math.sin(a) * r, yy, Math.cos(a) * r])
      }
      return ring
    })
    loft(s, rr, {c: WOOD_D, mat: 0}, {caps: true})
  }
  // 弧形鼓风帆（双面闭合透镜，吞没旧平板帆）
  for (const [cx0, w, y0, y1] of [
    [-0.05, 0.21, 0.16, 0.46],
    [0.2, 0.13, 0.14, 0.32],
  ] as const) {
    const cols = desk ? 3 : 2
    const rows = desk ? 2 : 1
    for (const sz of [-1, 1]) {
      grid(
        s,
        cols,
        rows,
        (u, v) => {
          const xx = cx0 + (u - 0.5) * 2 * w
          const yy = lerp(y0, y1, v)
          const bulge = 0.05 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI) + 0.032
          return {
            p: [xx, yy, sz * bulge],
            coat: {c: mixc(CANVAS, FOAM, 0.3 + 0.4 * v), shade: sz > 0 ? 1.05 : 0.82, mat: 0},
          }
        },
        {flip: sz < 0},
      )
    }
  }
  // 红旗
  grid(
    s,
    desk ? 3 : 2,
    1,
    (u, v) => ({
      p: [-0.07 + u * 0.2, 0.5 + v * 0.09 - 0.02 * Math.sin(u * 6), 0.012 * Math.sin(u * 7)],
      coat: {c: mixc(CRIMSON, 0x8e1f16, 0.3 * u), shade: 1.05, mat: 0},
    }),
    {},
  )
  s.matrix = null
}

export function buildStaticSculptureGeo(opts: StaticSculptureOpts): StaticSculpture {
  const desk = opts.tier === 'desktop'
  const s = new Sculptor()
  reefAndSkirt(s, opts.cx, opts.cy, opts.cz, desk)
  lampPosts(s, opts.cx, opts.cy, opts.cz, desk)
  tentacles(s, opts.cx, opts.cy, opts.cz, desk)
  flagship(s, opts.cx, opts.cy, opts.cz, desk)
  photoPavilion(s, opts.photoX, opts.photoY, opts.photoZ, desk)
  compassPlatform(s, opts.eggX, opts.eggY, opts.eggZ, desk)
  const shipStartVertex = s.triCount * 3
  const pivotY = opts.eggY + 1.24
  miniFlagship(s, opts.eggX, pivotY, opts.eggZ, desk)
  const shipVertexCount = s.triCount * 3 - shipStartVertex
  const geo = s.geometry()
  return {geo, shipStartVertex, shipVertexCount, pivotY, tri: s.triCount}
}

// ── DC3 动态 rig（aPart 0..12 对应 stormPose 的 13 个部件）─────────────────────

export interface RigGeo {
  geo: THREE.BufferGeometry
  tri: number
}

/** aPart = 0：八棱铸铜海神动力塔 + 鎏金齿轮环 + 能量导流管 + 外缘铆接护环。 */
function rigCore(s: Sculptor, desk: boolean): void {
  s.part = 0
  const segs = desk ? 8 : 6
  const tower: [number, number][] = desk
    ? [
        [1.38, 0.42],
        [1.3, 1.1],
        [1.34, 2.0],
        [1.36, 3.18],
      ]
    : [
        [1.38, 0.42],
        [1.3, 1.6],
        [1.36, 3.18],
      ]
  const rings = tower.map(([r, y]) => {
    const ring: V3[] = []
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU + Math.PI / 8
      ring.push([Math.sin(a) * r, y, Math.cos(a) * r])
    }
    return ring
  })
  loft(
    s,
    rings,
    {c: BRONZE, mat: 1},
    {
      caps: true,
      paint: (_i, j, p) => {
        const lit = 0.5 + 0.5 * Math.cos((j / segs) * TAU)
        return {
          c: mixc(COPPER_D, BRONZE, 0.35 + 0.45 * lit),
          shade: ao(p[1] - 0.42, 0.9, 0.55) * (0.9 + 0.16 * lit),
          mat: 1,
        }
      },
    },
  )
  // 3 层错落鎏金齿轮环
  for (const [y, r] of [
    [0.95, 1.42],
    [1.85, 1.38],
    [2.72, 1.44],
  ] as const) {
    const seg = desk ? 10 : 6
    const prof: [number, number][] = [
      [r - 0.1, y],
      [r + 0.04, y + 0.05],
      [r - 0.1, y + 0.11],
    ]
    const rr = prof.map(([rr2, yy]) => {
      const ring: V3[] = []
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * TAU
        const tooth = j % 2 === 0 ? 0.05 : 0
        ring.push([Math.sin(a) * (rr2 + tooth), yy, Math.cos(a) * (rr2 + tooth)])
      }
      return ring
    })
    loft(s, rr, {c: GOLD, mat: 1}, {paint: (_i, j) => ({c: mixc(GOLD, GOLD_L, (j % 2) * 0.5), shade: 1.02, mat: 1})})
  }
  // 6 条竖向发光能量导流管
  for (let j = 0; j < 6; j++) {
    const a = (j / 6) * TAU + 0.26
    const r = 1.345
    const x = Math.sin(a) * r
    const z = Math.cos(a) * r
    tube(
      s,
      desk
        ? [
            [x, 0.62, z],
            [x * 1.01, 1.9, z * 1.01],
            [x, 3.05, z],
          ]
        : [
            [x, 0.62, z],
            [x, 3.05, z],
          ],
      [0.045, 0.05, 0.045],
      4,
      {c: ENERGY, glow: 0.85, mat: 3},
      {caps: true},
    )
  }
  // 顶部鎏金铰盘皇冠
  const crown: [number, number][] = desk
    ? [
        [1.2, 3.18],
        [1.42, 3.34],
        [0.5, 3.52],
        [0.16, 3.62],
      ]
    : [
        [1.2, 3.18],
        [1.42, 3.34],
        [0.16, 3.62],
      ]
  const cr = crown.map(([r, y]) => {
    const ring: V3[] = []
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU + Math.PI / 8
      ring.push([Math.sin(a) * r, y, Math.cos(a) * r])
    }
    return ring
  })
  loft(s, cr, {c: GOLD, mat: 1}, {caps: true, paint: i => ({c: mixc(GOLD, GOLD_L, i / 3), shade: 1.06, mat: 1})})
  // 转盘外缘鎏金铜铆接压边护环
  const rimSeg = desk ? 16 : 12
  grid(
    s,
    rimSeg,
    desk ? 2 : 1,
    (u, v) => {
      const a = u * TAU
      const r = lerp(4.62, 4.78, v)
      const y = 0.12 + v * 0.42 + 0.03 * Math.sin(a * 12)
      return {
        p: [Math.sin(a) * r, y, Math.cos(a) * r],
        coat: {c: mixc(BRONZE, GOLD, 0.4 + 0.4 * v), shade: 0.85 + 0.25 * v, mat: 1},
      }
    },
    {wrapU: true, ref: [0, 0.3, 0]},
  )
  annulus(s, 4.6, 4.79, 0.545, rimSeg, {c: GOLD_L, mat: 1, shade: 1.04})
  const rivets = desk ? 8 : 0
  for (let j = 0; j < rivets; j++) {
    const a = (j / rivets) * TAU
    bead(s, 0.055, Math.sin(a) * 4.7, 0.56, Math.cos(a) * 4.7, 4, {c: GOLD_L, mat: 1})
  }
}

/** aPart = 1..6：蒸汽龙骨液压臂（局部 +x ∈ [0, 3.3]，包覆旧红箱梁）。 */
function rigArm(s: Sculptor, part: number, desk: boolean): void {
  s.part = part
  const stations = desk ? [0.02, 1.0, 2.1, 3.28] : [0.02, 3.28]
  const rings = stations.map(x => {
    const t = x / 3.3
    const ry = lerp(0.35, 0.26, t)
    const rz = lerp(0.28, 0.2, t)
    return superRing(x, 0.04 + 0.08 * Math.sin(t * Math.PI) - 0.06 * t * t, 0, rz, ry, 6, lerp(4.5, 2.9, t), 'x')
  })
  loft(
    s,
    rings,
    {c: COPPER, mat: 1},
    {
      caps: true,
      paint: (_i, j, p) => {
        const up = p[1] > 0.2
        const down = p[1] < -0.16
        if (up || down) return {c: mixc(GOLD, GOLD_L, up ? 0.4 : 0.1), shade: up ? 1.08 : 0.8, mat: 1}
        const side = Math.abs(p[2]) > 0.16
        if (side) return {c: ENERGY, glow: 0.9, mat: 3, shade: 0.95}
        return {
          c: mixc(COPPER_D, COPPER, 0.4 + 0.4 * smooth((p[1] + 0.31) / 0.7)),
          shade: 0.88 + 0.16 * smooth((p[1] + 0.31) / 0.7),
          mat: 1,
        }
      },
    },
  )
  // 下侧双镀铬液压缸套
  for (const sz of [-0.16, 0.16]) {
    const path: V3[] = desk
      ? [
          [0.5, -0.3, sz],
          [1.5, -0.36, sz],
          [2.5, -0.3, sz],
        ]
      : [
          [0.5, -0.3, sz],
          [2.5, -0.3, sz],
        ]
    tube(
      s,
      path,
      [0.075, 0.065, 0.055],
      desk ? 5 : 4,
      {c: CHROME, mat: 1},
      {
        caps: true,
        paint: i => ({c: mixc(0x6d767d, CHROME, 0.4 + 0.3 * i), shade: 1.05, mat: 1}),
      },
    )
  }
  // 末端八角铸铜万向节护罩
  const joint: [number, number][] = desk
    ? [
        [0.2, 3.16],
        [0.3, 3.24],
        [0.14, 3.46],
      ]
    : [
        [0.22, 3.16],
        [0.14, 3.46],
      ]
  const jr = joint.map(([r, x]) => {
    const ring: V3[] = []
    for (let j = 0; j < 6; j++) {
      const a = (j / 6) * TAU
      ring.push([x, 0.04 + Math.sin(a) * r, Math.cos(a) * r])
    }
    return ring
  })
  loft(s, jr, {c: BRONZE, mat: 1}, {caps: true, paint: i => ({c: mixc(BRONZE, GOLD, i / 2), shade: 1, mat: 1})})
}

/**
 * aPart = 7..12：破浪飞艇战船座舱（局部系同旧 drawStormPart，原点 = 铰点）。
 * 第一人称净空红线：x ∈ [-0.64,0.76], y ∈ [-0.52,1.20], z ∈ [-0.80,0.80] 内 0 顶点；
 * 船首冲角（x ≥ 0.84）顶部 y ≤ -0.20，绝不遮挡朝 +x 的舱口视线。
 */
function rigCabin(s: Sculptor, part: number, desk: boolean): void {
  s.part = part
  const segs = desk ? 5 : 4
  // 船底流线弧形龙骨外壳（吞没旧底板 y = -0.75）
  const bx = desk ? [-0.9, -0.3, 0.35, 1.15] : [-0.9, 1.15]
  const bottom = bx.map(x => {
    const t = (x + 0.9) / 2.05
    const w = 1.02 * Math.sin(Math.PI * clamp(t, 0.02, 0.98)) ** 0.42
    const ring: V3[] = []
    for (let j = 0; j <= segs; j++) {
      const a = (j / segs) * Math.PI
      const cz = Math.cos(a)
      const sy = Math.sin(a)
      ring.push([x, -0.7 - 0.22 * sy ** 0.6, -w * Math.sign(cz) * Math.abs(cz) ** 0.5])
    }
    ring.push([x, -0.7, w * 0.5], [x, -0.7, 0], [x, -0.7, -w * 0.5])
    return ring
  })
  loft(
    s,
    bottom,
    {c: NAVY, mat: 0},
    {
      caps: true,
      paint: (_i, j, p) => {
        if (j > segs) return {c: mixc(NAVY, 0x1b3a5c, 0.4), shade: 0.8, mat: 0}
        const keel = p[1] < -0.86
        return {
          c: keel ? GOLD : mixc(0x0a1c30, NAVY, smooth((p[1] + 0.92) / 0.22)),
          shade: keel ? 1.05 : 0.62 + 0.3 * smooth((p[1] + 0.92) / 0.22),
          mat: keel ? 1 : 0,
        }
      },
    },
  )
  // 左右流线曲面船舷（吞没旧 z = ±0.88 黄板）+ 外侧鎏金破浪水翼鳍
  const sheer = (x: number): number => lerp(-0.06, -0.34, smooth((x - 0.2) / 0.8))
  for (const sz of [-1, 1]) {
    const gx = desk ? [-0.88, -0.35, 0.25, 1.0] : [-0.88, 1.0]
    const gun = gx.map(x => {
      const top = sheer(x)
      const bot = -0.78 + 0.05 * Math.sin(((x + 0.88) / 1.88) * Math.PI)
      const zi = sz * 0.96
      const zo = sz * (1.06 + 0.04 * Math.sin(((x + 0.88) / 1.88) * Math.PI))
      return [
        [x, bot, zi],
        [x, bot + 0.03, zo],
        [x, lerp(bot, top, 0.52), zo + sz * 0.05],
        [x, top, zo - sz * 0.02],
        [x, top - 0.03, zi],
      ] as V3[]
    })
    loft(
      s,
      gun,
      {c: WOOD, mat: 0},
      {
        caps: true,
        paint: (_i, j, p) => {
          if (j === 2) return {c: GOLD_L, shade: 1.12, mat: 1}
          if (j === 3 || j === 4) return {c: mixc(GOLD, GOLD_L, 0.3), shade: 1.06, mat: 1}
          return {
            c: mixc(0x2b150d, WOOD, smooth((p[1] + 0.78) / 0.7)),
            shade: 0.74 + 0.26 * smooth((p[1] + 0.78) / 0.7),
            mat: 0,
          }
        },
      },
    )
    if (desk) {
      // 上层大展弦比水翼鳍（外缘顶点直接带发光，省一条独立几何）
      const fx = [-0.4, 0.04, 0.5]
      const fin = fx.map((x, i) => {
        const t = i / (fx.length - 1)
        const y0 = -0.6 + 0.1 * Math.sin(t * Math.PI)
        const y1 = -0.16 - 0.14 * t
        const z0 = sz * 1.04
        const z1 = sz * (1.42 - 0.08 * t)
        return [
          [x, y0, z0],
          [x, y0 + 0.05, z1],
          [x, y1, z1 - sz * 0.03],
          [x, y1 - 0.05, z0],
        ] as V3[]
      })
      loft(
        s,
        fin,
        {c: GOLD, mat: 1},
        {
          caps: true,
          paint: (_i, j) =>
            j === 1 || j === 2
              ? {c: ENERGY, glow: 0.9, mat: 3, shade: 1.05}
              : {c: mixc(BRONZE, GOLD, 0.5), shade: 0.95, mat: 1},
        },
      )
      // 下层铜金副水翼（双层流线剪影）
      const lx = [-0.26, 0.4]
      const foil2 = lx.map((x, i) => {
        const t = i / (lx.length - 1)
        const z0 = sz * 1.02
        const z1 = sz * (1.34 - 0.1 * t)
        return [
          [x, -0.68, z0],
          [x, -0.64, z1],
          [x, -0.72, z1 - sz * 0.03],
          [x, -0.76, z0],
        ] as V3[]
      })
      loft(
        s,
        foil2,
        {c: BRONZE, mat: 1},
        {
          paint: (_i, j) =>
            j === 1 || j === 2
              ? {c: mixc(BRONZE, GOLD, 0.6), shade: 1.02, mat: 1}
              : {c: COPPER_D, shade: 0.85, mat: 1},
        },
      )
      for (const x of [-0.52, 0.0, 0.52]) {
        bead(s, 0.065, x, sheer(x) - 0.09, sz * 1.085, 5, {c: LAMP, glow: 1, mat: 2})
      }
    } else {
      const f0 = s.v(-0.3, -0.56, sz * 1.04, {c: GOLD, mat: 1})
      const f1 = s.v(0.45, -0.5, sz * 1.4, {c: ENERGY, glow: 0.9, mat: 3})
      const f2 = s.v(0.45, -0.3, sz * 1.36, {c: ENERGY, glow: 0.9, mat: 3})
      const f3 = s.v(-0.3, -0.62, sz * 1.04, {c: GOLD, mat: 1})
      s.quad(f0, f1, f2, f3, [0, -0.45, sz * 3])
      const g0 = s.v(-0.24, -0.68, sz * 1.02, {c: BRONZE, mat: 1})
      const g1 = s.v(0.36, -0.64, sz * 1.3, {c: GOLD, mat: 1})
      const g2 = s.v(0.36, -0.72, sz * 1.27, {c: GOLD, mat: 1})
      const g3 = s.v(-0.24, -0.76, sz * 1.02, {c: COPPER_D, mat: 1})
      s.quad(g0, g1, g2, g3, [0, -0.7, sz * 3])
      for (const x of [-0.52, 0.0, 0.52]) {
        const y = sheer(x) - 0.09
        const z = sz * 1.09
        const a = s.v(x - 0.06, y, z, {c: LAMP, glow: 1, mat: 2})
        const b = s.v(x, y + 0.06, z, {c: LAMP, glow: 1, mat: 2})
        const c = s.v(x + 0.06, y, z, {c: LAMP, glow: 1, mat: 2})
        const d = s.v(x, y - 0.06, z, {c: LAMP, glow: 1, mat: 2})
        if (sz > 0) {
          s.tri(a, b, c)
          s.tri(a, c, d)
        } else {
          s.tri(a, c, b)
          s.tri(a, d, c)
        }
      }
    }
  }
  // 船首冲角（鎏金龙骨破浪艏，拉长至 x=1.48 向上收尖，顶部 y ≤ -0.20）
  const ramSt = desk ? [0.78, 1.06, 1.28, 1.48] : [0.78, 1.48]
  const ram = ramSt.map((x, i) => {
    const t = i / (ramSt.length - 1)
    const yb = lerp(-0.86, -0.28, smooth(t))
    const yt = lerp(-0.52, -0.2, smooth(t))
    const w = lerp(0.5, 0.02, t)
    return superRing(x, (yb + yt) / 2, 0, w, (yt - yb) / 2, desk ? 6 : 5, 2.6, 'x')
  })
  loft(
    s,
    ram,
    {c: GOLD, mat: 1},
    {
      caps: true,
      paint: (_i, _j, p) => ({
        c: mixc(BRONZE, GOLD_L, smooth((p[1] + 0.86) / 0.62)),
        shade: 0.92 + 0.16 * smooth((p[1] + 0.86) / 0.62),
        mat: 1,
      }),
    },
  )
  // 双侧上翘铜金鳍刃（贴冲角两翼，顶端 y ≤ -0.21 不遮视线）
  for (const sz of [-1, 1]) {
    const r0 = s.v(0.86, -0.62, sz * 0.3, {c: COPPER_D, mat: 1})
    const r1 = s.v(0.86, -0.44, sz * 0.34, {c: BRONZE, mat: 1})
    const r2 = s.v(1.36, -0.21, sz * 0.08, {c: GOLD_L, mat: 1, shade: 1.08})
    const r3 = s.v(1.2, -0.36, sz * 0.12, {c: GOLD, mat: 1})
    s.quad(r0, r1, r2, r3, [1.0, -0.4, sz * 2])
  }
  // 船尾弧形海盗盾牌靠背（吞没旧 x = -0.70 蓝背板，顶环鎏金压冠吞没旧黄横杆）
  const by = desk ? [-0.72, -0.1, 0.66] : [-0.72, 0.66]
  const back = by.map(y => {
    const t = (y + 0.72) / 1.38
    const zo = lerp(0.9, 0.98, Math.sin(t * Math.PI))
    const xo = -0.96 + 0.05 * Math.sin(t * Math.PI)
    const xi = -0.78
    return [
      [xo, y, -zo],
      [xo - 0.03, y, -zo * 0.5],
      [xo - 0.03, y, zo * 0.5],
      [xo, y, zo],
      [xi, y, zo * 0.92],
      [xi, y, -zo * 0.92],
    ] as V3[]
  })
  loft(
    s,
    back,
    {c: NAVY, mat: 0},
    {
      caps: true,
      paint: (i, j, p) => {
        if (i === by.length - 1) return {c: mixc(GOLD, GOLD_L, 0.4), shade: 1.08, mat: 1}
        if (j >= 4) return {c: mixc(NAVY, 0x24406a, 0.5), shade: 0.86, mat: 0}
        return {
          c: mixc(0x0a1c30, NAVY, smooth((p[1] + 0.72) / 1.38)),
          shade: 0.7 + 0.3 * smooth((p[1] + 0.72) / 1.38),
          mat: 0,
        }
      },
    },
  )
  // 背面鎏金海浪浮雕盾徽
  if (desk) {
    const shield = [
      superRing(-0.985, -0.05, 0, 0.02, 0.3, 6, 2.6, 'x'),
      superRing(-1.015, -0.05, 0, 0.02, 0.22, 6, 2.6, 'x'),
    ]
    loft(s, shield, {c: GOLD, mat: 1}, {caps: true})
  }
  // 双尾喷射涡流灯环
  for (const sz of [-0.55, 0.55]) {
    const seg = desk ? 8 : 5
    const rings: V3[][] = [0.19, 0.13].map(r => {
      const ring: V3[] = []
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * TAU
        ring.push([-1.0, -0.35 + Math.sin(a) * r, sz + Math.cos(a) * r])
      }
      return ring
    })
    loft(s, rings, {c: ENERGY, glow: 1, mat: 3}, {})
    const ci = s.v(-1.005, -0.35, sz, {c: BOLT, glow: 1, mat: 3})
    const inner: number[] = []
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * TAU
      inner.push(s.v(-1.005, -0.35 + Math.sin(a) * 0.1, sz + Math.cos(a) * 0.1, {c: BOLT, glow: 1, mat: 3}))
    }
    for (let j = 0; j < seg; j++) s.tri(ci, inner[j], inner[(j + 1) % seg])
  }
}

export function buildDynamicRigGeo(tier: StormTier): RigGeo {
  const desk = tier === 'desktop'
  const s = new Sculptor({part: true})
  rigCore(s, desk)
  for (let i = 1; i <= 6; i++) rigArm(s, i, desk)
  for (let i = 7; i <= 12; i++) rigCabin(s, i, desk)
  const geo = s.geometry()
  return {geo, tri: s.triCount}
}

// ── DC2 海天特效（供复合 GLSL：aKind 0 漩涡海面 1 卷浪墙 2 帆旗 3 光锥 4 雷电）──

export interface FxOpts {
  cx: number
  cy: number
  cz: number
  tier: StormTier
}

export interface FxGeo {
  geo: THREE.BufferGeometry
  tri: number
}

export function buildOceanAndSkyFxGeo(opts: FxOpts): FxGeo {
  const desk = opts.tier === 'desktop'
  const {cx, cy, cz} = opts
  const s = new Sculptor({kind: true, uv: true, param: true})

  // aKind = 0：螺旋漩涡海面盘（shader 做 Gerstner 螺旋涌浪）
  s.kind = 0
  const seaCols = desk ? 36 : 20
  const seaRows = desk ? 7 : 4
  grid(
    s,
    seaCols,
    seaRows,
    (u, v) => {
      const a = u * TAU
      const r = lerp(1.24, 4.95, v)
      return {
        p: [cx + Math.sin(a) * r, cy + 1.06, cz + Math.cos(a) * r],
        coat: {param: [a, r, v]},
      }
    },
    {wrapU: true, flip: true},
  )

  // aKind = 1：外圈 C 形内卷浪墙（精确外包吞没旧 24 个 r≤4.90 / y≤2.20 锯齿锥，且距 5.25 m 木围栏留 0.21 m 净空）
  s.kind = 1
  const wallCols = desk ? 44 : 24
  const wallRows = desk ? 5 : 2
  const profile: [number, number][] = desk
    ? [
        [5.04, 0.58],
        [5.0, 1.48],
        [4.74, 2.18],
        [4.24, 2.44],
        [3.9, 2.08],
      ]
    : [
        [5.04, 0.58],
        [4.84, 1.88],
        [4.24, 2.44],
      ]
  grid(
    s,
    wallCols,
    wallRows,
    (u, v) => {
      const a = u * TAU
      const fi = v * (profile.length - 1)
      const i0 = Math.min(profile.length - 2, Math.floor(fi))
      const t = smooth(fi - i0)
      const r = lerp(profile[i0][0], profile[i0 + 1][0], t)
      const y = lerp(profile[i0][1], profile[i0 + 1][1], t)
      const crest = 0.06 * Math.sin(a * 6) * smooth(v)
      return {
        p: [cx + Math.sin(a) * (r + crest), cy + y + crest * 0.6, cz + Math.cos(a) * (r + crest)],
        coat: {param: [a, r, v]},
      }
    },
    {wrapU: true, ref: [cx, cy + 1.2, cz]},
  )

  // aKind = 2：沉船局部系前后两桅鼓风帆 + 桅顶长尾战旗
  s.kind = 2
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(cx, cy + 7.4, cz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.5, 22 * DEG, 'YXZ')),
    new THREE.Vector3(1, 1, 1),
  )
  s.matrix = m
  const sails: [number, number, number, number, number, number][] = desk
    ? [
        [-0.6, 3.2, 0.92, 1.0, 0.15, 0],
        [1.5, 2.6, 0.66, 0.62, -0.2, -0.3],
      ]
    : [
        [-0.6, 3.2, 0.92, 1.0, 0.15, 0],
        [1.5, 2.6, 0.66, 0.62, -0.2, -0.3],
      ]
  const sc = desk ? 7 : 4
  const sr = desk ? 5 : 3
  for (const [sx, sy, hw, hh, ry, rz] of sails) {
    const lm = new THREE.Matrix4().compose(
      new THREE.Vector3(sx, sy, 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz, 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    )
    const prev: THREE.Matrix4 | null = s.matrix
    s.matrix = m.clone().multiply(lm)
    grid(
      s,
      sc,
      sr,
      (u, v) => {
        const zz = (u - 0.5) * 2 * hw
        const yy = (v - 0.5) * 2 * hh
        const bulge = 0.2 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI) + 0.06 * Math.sin(v * Math.PI)
        return {p: [bulge, yy, zz], coat: {param: [u, v, sx]}}
      },
      {flip: false},
    )
    s.matrix = prev
  }
  // 桅顶长尾战旗
  const fc = desk ? 6 : 4
  grid(
    s,
    fc,
    desk ? 3 : 2,
    (u, v) => {
      const tail = 1 - 0.3 * u ** 1.5
      return {
        p: [-0.6 + 0.06 * Math.sin(u * 7), 4.72 + v * 0.62 * tail, 0.5 + u * 1.15],
        coat: {param: [u, v, 2]},
      }
    },
    {flip: true},
  )
  s.matrix = null

  // aKind = 3：主桅顶灯塔 2 束 16.5 m 定向探照光锥（起点收尖、末端张开，内置更紧亮核心光柱）
  s.kind = 3
  const triBeforeCones = s.triCount
  const top = new THREE.Vector3(-0.6, 5.5, 0).applyMatrix4(m)
  const coneSeg = desk ? 12 : 8
  const coneLen = 16.5
  for (const dir of [0.9, 0.9 + Math.PI]) {
    const axis = new THREE.Vector3(Math.cos(dir), -0.34, Math.sin(dir)).normalize()
    const side = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(0, 1, 0)).normalize()
    const upv = new THREE.Vector3().crossVectors(side, axis).normalize()
    const layers: [number, number, number][] = desk
      ? [
          [0.22, 3.4, 3],
          [0.1, 1.35, 2],
        ]
      : [
          [0.22, 3.4, 2],
          [0.1, 1.35, 1],
        ]
    for (const [r0, r1, rows] of layers) {
      grid(
        s,
        coneSeg,
        rows,
        (u, v) => {
          const a = u * TAU
          const r = lerp(r0, r1, v)
          const px = top.x + axis.x * coneLen * v + side.x * Math.cos(a) * r + upv.x * Math.sin(a) * r
          const py = top.y + axis.y * coneLen * v + side.y * Math.cos(a) * r + upv.y * Math.sin(a) * r
          const pz = top.z + axis.z * coneLen * v + side.z * Math.cos(a) * r + upv.z * Math.sin(a) * r
          return {p: [px, py, pz], coat: {param: [a, v, dir]}}
        },
        {wrapU: true, ref: [top.x + axis.x * 4, top.y + axis.y * 4, top.z + axis.z * 4]},
      )
    }
  }
  // index.ts 按 beams 流顶点奇偶映射闪电横向 0/1，记录光锥段后的起始奇偶
  const beamParity = (s.triCount - triBeforeCones) & 1

  // aKind = 4：3 道高空劈桅分叉树枝状闪电（3 主干 + 6 条斜向下支脉，交叉双面 360° 锐利）
  s.kind = 4
  const targets: V3[] = [
    [top.x, top.y, top.z],
    [cx + 4.4, cy + 1.9, cz + 1.2],
    [cx - 3.6, cy + 1.9, cz - 2.8],
  ]
  const zn = desk ? 8 : 5
  // 闪电光带：每四边形 6 顶点不改变 beams 流奇偶；按起始奇偶排顶点，
  // 使 index.ts 的 (vi & 1) 横向映射与真实左右缘一致（亮核心落在带中央）。
  const ribbon = (path: V3[], widths: number[], lane0: number): void => {
    for (const plane of [0, 1]) {
      const lane = lane0 + plane
      for (let i = 0; i < path.length - 1; i++) {
        const t0 = i / (path.length - 1)
        const t1 = (i + 1) / (path.length - 1)
        const edge = (p: V3, w: number, sgn: number, t: number, e: number): number =>
          plane === 0
            ? s.v(p[0] + sgn * w, p[1], p[2], {param: [e, t, lane]})
            : s.v(p[0], p[1], p[2] + sgn * w, {param: [e, t, lane]})
        const l0 = edge(path[i], widths[i], -1, t0, 0)
        const r0 = edge(path[i], widths[i], 1, t0, 1)
        const l1 = edge(path[i + 1], widths[i + 1], -1, t1, 0)
        const r1 = edge(path[i + 1], widths[i + 1], 1, t1, 1)
        if (beamParity === 0) {
          s.tri(l0, r0, l1)
          s.tri(r0, l1, r1)
        } else {
          s.tri(r0, l0, r1)
          s.tri(l0, r1, l1)
        }
      }
    }
  }
  for (let b = 0; b < 3; b++) {
    const tx = targets[b][0]
    const ty = targets[b][1]
    const tz = targets[b][2]
    const sx0 = cx + (b - 1) * 4.8
    const sz0 = cz + (b === 1 ? -3.2 : 2.8)
    const path: V3[] = []
    const widths: number[] = []
    for (let i = 0; i < zn; i++) {
      const t = i / (zn - 1)
      // 折线急拐：交替符号 + 清晰大摆幅，端点锚定
      const jag = (i % 2 === 0 ? 1 : -1) * (0.65 + 0.55 * hash(b * 9.1 + i * 3.7)) * 1.45 * Math.sin(t * Math.PI)
      path.push([lerp(sx0, tx, t) + jag, lerp(cy + 20.5, ty, t), lerp(sz0, tz, t) + jag * 0.65])
      widths.push(0.28 + 0.14 * Math.sin(t * Math.PI))
    }
    ribbon(path, widths, 0)
    // 中途 2 条大张角斜向下分叉支电弧（清晰离开主干形成肉眼一目了然的树枝状分叉）
    const bn = desk ? 4 : 3
    for (let br = 0; br < 2; br++) {
      const t0 = 0.28 + 0.3 * br
      const fi = t0 * (zn - 1)
      const i0 = Math.min(zn - 2, Math.floor(fi))
      const ft = fi - i0
      const start: V3 = [
        lerp(path[i0][0], path[i0 + 1][0], ft),
        lerp(path[i0][1], path[i0 + 1][1], ft),
        lerp(path[i0][2], path[i0 + 1][2], ft),
      ]
      const baseAng = b * 2.1 + (br === 0 ? 0.85 : -1.15)
      const dx = Math.cos(baseAng)
      const dz = Math.sin(baseAng)
      const blen = desk ? 4.2 : 3.2
      const bpath: V3[] = []
      const bwidths: number[] = []
      for (let k = 0; k < bn; k++) {
        const q = k / (bn - 1)
        const zig = (k % 2 === 0 ? 1 : -1) * 0.42 * Math.sin(q * Math.PI)
        bpath.push([
          start[0] + dx * blen * q - dz * zig,
          start[1] - blen * 0.68 * q,
          start[2] + dz * blen * q + dx * zig,
        ])
        bwidths.push(lerp(0.22, 0.06, q))
      }
      ribbon(bpath, bwidths, 2 + 2 * br)
    }
  }

  const geo = s.geometry()
  return {geo, tri: s.triCount}
}

// ── DC5 玩法件（aSlot 0..9，仅乘坐期可见，逐槽矩阵驱动）──────────────────────

export interface PropsGeo {
  geo: THREE.BufferGeometry
  slotCount: number
  tri: number
}

export function buildGameplayPropsGeo(tier: StormTier): PropsGeo {
  const desk = tier === 'desktop'
  const s = new Sculptor({slot: true})
  const slotCount = 10

  // slot 0..5：立体弧形破浪光门 / 浪峰拱环（内圈发光浪标直接画在拱管内壁顶点上）
  for (let k = 0; k < 6; k++) {
    s.slot = k
    const seg = desk ? 5 : 4
    const radial = desk ? 4 : 3
    const arc: V3[] = []
    for (let i = 0; i <= seg; i++) {
      const a = Math.PI * (i / seg)
      arc.push([Math.cos(a) * 1.5, Math.sin(a) * 1.9 + 0.1, 0])
    }
    tube(
      s,
      arc,
      [0.12],
      radial,
      {c: SEA_L, mat: 0},
      {
        caps: false,
        paint: (i, j) => {
          const inward = 0.5 + 0.5 * Math.cos((j / radial) * TAU)
          return {
            c: mixc(mixc(SEA_D, SEA_L, 0.4 + 0.4 * (i / seg)), FOAM, inward * 0.5),
            glow: inward > 0.72 ? 0.9 : 0,
            mat: inward > 0.72 ? 3 : 0,
            shade: 0.85 + 0.3 * inward,
          }
        },
      },
    )
    // 两侧鎏金标柱
    for (const sx of [-1.5, 1.5]) {
      const ps = desk ? 4 : 3
      const prof: [number, number][] = [
        [0.13, -0.1],
        [0.1, 0.62],
      ]
      const rr = prof.map(([r, y]) => {
        const ring: V3[] = []
        for (let j = 0; j < ps; j++) {
          const a = (j / ps) * TAU
          ring.push([sx + Math.sin(a) * r, y, Math.cos(a) * r])
        }
        return ring
      })
      loft(s, rr, {c: GOLD, mat: 1}, {caps: desk, paint: i => ({c: mixc(BRONZE, GOLD_L, i), shade: 1.02, mat: 1})})
    }
  }

  // slot 6..7：漂浮深海黄金宝箱（弧形盖 + 鎏金锁扣 + 光环）
  for (let k = 6; k < 8; k++) {
    s.slot = k
    const segs = desk ? 6 : 4
    const body = [superRing(0, 0.18, 0, 0.42, 0.26, segs, 3.6), superRing(0, 0.44, 0, 0.44, 0.28, segs, 3.6)]
    loft(
      s,
      body,
      {c: WOOD, mat: 0},
      {
        caps: true,
        paint: (_i, _j, p) => ({
          c: mixc(WOOD_D, WOOD, smooth(p[1] / 0.44)),
          shade: 0.75 + 0.3 * smooth(p[1] / 0.44),
          mat: 0,
        }),
      },
    )
    const lid: V3[] = []
    const lid2: V3[] = []
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU
      const cz = Math.cos(a)
      const sy = Math.sin(a)
      lid.push([
        Math.sign(cz) * Math.abs(cz) ** 0.6 * 0.44,
        0.44 + Math.max(0, sy) * 0.26,
        Math.sign(sy) * Math.abs(sy) ** 0.6 * 0.28,
      ])
      lid2.push([
        Math.sign(cz) * Math.abs(cz) ** 0.6 * 0.4,
        0.44 + Math.max(0, sy) * 0.2,
        Math.sign(sy) * Math.abs(sy) ** 0.6 * 0.24,
      ])
    }
    loft(
      s,
      [lid, lid2],
      {c: GOLD, mat: 1},
      {
        caps: true,
        paint: (_i, j, p) => {
          const lock = j === 0 || j === 1
          return {
            c: mixc(BRONZE, GOLD_L, smooth((p[1] - 0.44) / 0.26)),
            shade: lock ? 1.15 : 1.04,
            glow: lock ? 0.35 : 0,
            mat: 1,
          }
        },
      },
    )
    annulus(s, 0.56, 0.72, 0.06, desk ? 8 : 5, {c: ENERGY, glow: 0.85, mat: 3})
  }

  // slot 8：海神巨浪 Boss 冲击波环（半径 5.8 m）
  s.slot = 8
  const bossSeg = desk ? 14 : 8
  const bossProf: [number, number][] = desk
    ? [
        [5.5, 0],
        [5.8, 0.22],
        [6.05, 0],
        [5.8, -0.16],
      ]
    : [
        [5.5, 0],
        [5.8, 0.22],
        [6.05, 0],
      ]
  const bossRings = bossProf.map(([r, y]) => {
    const ring: V3[] = []
    for (let j = 0; j < bossSeg; j++) {
      const a = (j / bossSeg) * TAU
      ring.push([Math.sin(a) * r, y, Math.cos(a) * r])
    }
    return ring
  })
  loft(
    s,
    [...bossRings, bossRings[0]],
    {c: ENERGY, glow: 0.9, mat: 3},
    {
      paint: (i, j) => ({
        c: mixc(SEA_L, BOLT, 0.3 + 0.4 * (0.5 + 0.5 * Math.sin((j / bossSeg) * TAU * 6))),
        glow: 0.9,
        mat: 3,
        shade: 0.9 + 0.2 * (i / bossProf.length),
      }),
    },
  )
  annulus(s, 5.2, 5.48, 0.02, bossSeg, {c: FOAM, glow: 0.6, mat: 3})

  // slot 9：玩家专属破浪光刃 / 护盾弧（船首亮起）
  s.slot = 9
  const bladeSeg = desk ? 5 : 3
  const blade: V3[] = []
  for (let i = 0; i <= bladeSeg; i++) {
    const a = Math.PI * (0.15 + (i / bladeSeg) * 0.7)
    blade.push([Math.cos(a) * 1.15 + 0.5, Math.sin(a) * 0.8 - 0.35, 0])
  }
  tube(s, blade, [0.07], desk ? 4 : 3, {c: BOLT, glow: 1, mat: 3}, {caps: false})
  const shieldArc: V3[] = []
  const shieldSeg = desk ? 3 : 2
  for (let i = 0; i <= shieldSeg; i++) {
    const a = Math.PI * (0.1 + (i / shieldSeg) * 0.8)
    shieldArc.push([Math.cos(a) * 0.95 + 0.55, Math.sin(a) * 0.62 - 0.3, 0.1])
  }
  tube(s, shieldArc, [0.04], 3, {c: GOLD_L, glow: 0.9, mat: 3}, {caps: false})

  const geo = s.geometry()
  return {geo, slotCount, tri: s.triCount}
}
