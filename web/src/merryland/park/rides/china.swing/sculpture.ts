/**
 * 疯狂秋千（china.swing）3D 精雕几何重铸 + 运行时无损升级器 + 精装静态陈设。
 *
 * 一、四象限图集 UV 约定（与 atlas.ts createSwingAtlasMaterials 对齐，单一真相源）：
 *   Q1 青花缠枝莲瓷瓶  u∈[0.01,0.49] v∈[0.51,0.99]
 *   Q2 孔雀开屏万花筒  u∈[0.51,0.99] v∈[0.51,0.99]（中心 0.75,0.75 半径 0.23）
 *   Q3 糖果贝壳卷草    u∈[0.01,0.49] v∈[0.01,0.38]（顶部 v∈[0.406,0.494] 为 0-DC 画亭书法匾额带）
 *   Q4 青花八宝罗盘    u∈[0.51,0.99] v∈[0.01,0.49]（中心 0.75,0.25 半径 0.23）
 *
 * 二、aPart 分区语义（与 atlas.ts 着色器对齐）：
 *   crownMat：0 = 釉彩（贴图 × 顶点色；UV 指素白釉底即纯色）；1 = 鎏金；2 = 暖金串灯珠（aPhase 环形渐变，入夜点亮）。
 *   chairMat：0 = 实例糖果色 × Q3 卷草；1 = 恒亮银链；2 = 鎏金压杠 / 挂钩 / 滚边；3 = 暖金星灯（椅底）。
 *   columnMat：0 = 图集彩绘（Q1 瓶身 / Q4 罗盘地毯）；1 = 鎏金；2 = 纯色（石座 / 蕉叶 / 朱红围裙）；3 = 书法匾额（自发光柔亮补光，背光不黑）。
 *   crown / column 片元一律 map × 顶点色：非彩绘表面 UV 固定指向 Q1 素白釉底点（UV_PLAIN），
 *   宝瓶剖面在分区交界处加零高重复环，避免 UV 扫过图集产生拉丝。
 *
 * 三、坐标系（与 lands/china/rides.ts 完全对齐）：
 *   伞冠局部原点 = 轮毂中心（吊点外圈 SWING_RIG.outerR / 内圈 innerR 在 y=0）；升降套管 y=-2.9..0。
 *   吊椅局部原点 = 吊点，链沿 -y 到 -SWING_RIG.chainL，座面朝 -z（前进方向），+x 径向朝外。
 *   宝瓶 + 站台局部原点 = 秋千中心地面（PLAT=0.6 / PR=7.9）。
 *
 * 四、三角预算（非索引顶点/3）：伞冠 桌面≤5200 / 移动≤2000；单椅 ≤160 / ≤78；宝瓶+站台 ≤2650 / ≤1050；
 *   移动档静态陈设夜灯（灯笼+角灯）≤600△（night-lamp.test.mjs 红线：灯必须走 lit / lampKit）。
 * 本文件不新建动画循环、不用 全局随机数；升级器只换 geometry/material，dispose 完整复原。
 */
import * as THREE from 'three'
import type {MldObstacle} from '../../../contract.ts'
import {T, type Kit} from '../../../kit.ts'
import {hipShape, paintRoof} from '../../kits/chinese.ts'
import {groundHeight} from '../../terrain.ts'
import {SWING_RIG} from '../../lands/china/spec.ts'
import {ATLAS_UV, createSwingAtlasMaterials} from './atlas.ts'
import {MOD_LABEL, mazePt, type ShadeStrip, type Spot, type SwingMaze} from './layout.ts'
import {SWING_PALETTE as P} from './palette.ts'

const TAU = Math.PI * 2
const L = SWING_RIG.chainL

// ── 四象限 UV 映射（矩形取自 atlas.ts ATLAS_UV，内缩 0.01 防渗色） ─────────

type UVFn = (u: number, v: number, x: number, y: number, z: number) => readonly [number, number]

const INSET = 0.01
const quad =
  (r: {u0: number; u1: number; v0: number; v1: number}): UVFn =>
  (u, v) => [r.u0 + INSET + (r.u1 - r.u0 - 2 * INSET) * u, r.v0 + INSET + (r.v1 - r.v0 - 2 * INSET) * v]

const uvQ1 = quad(ATLAS_UV.porcelain)
const uvQ2 = quad(ATLAS_UV.peacock)
const uvQ3 = quad(ATLAS_UV.chair)

/** Q1 整幅水平循环取样（宝瓶 4 个 90° 扇段各自 u 跑满 0..1，v 独立跑满鼓腹剖面）。 */
const uvQ1Loop: UVFn = (u, v) => [0.002 + 0.496 * u, 0.504 + 0.492 * v]

/** 画亭 0-DC 书法匾额：精准满采 kioskPlaque 带（不内缩，保住鎏金边框与字锋）。 */
const KP = ATLAS_UV.kioskPlaque
const uvPlaque: UVFn = (u, v) => [KP.u0 + (KP.u1 - KP.u0) * u, KP.v0 + (KP.v1 - KP.v0) * v]

/** 极坐标映 Q2 孔雀万花筒（R = 几何最大半径，中心 0.75,0.75 半径 0.23）。 */
const polarQ2 =
  (R: number): UVFn =>
  (_u, _v, x, _y, z) => {
    const rho = Math.min(1, Math.hypot(x, z) / R)
    const th = Math.atan2(z, x)
    return [0.75 + 0.23 * rho * Math.cos(th), 0.75 + 0.23 * rho * Math.sin(th)]
  }

/** 极坐标映 Q4 八宝罗盘（中心 0.75,0.25 半径 0.23）。 */
const polarQ4 =
  (R: number): UVFn =>
  (_u, _v, x, _y, z) => {
    const rho = Math.min(1, Math.hypot(x, z) / R)
    const th = Math.atan2(z, x)
    return [0.75 + 0.23 * rho * Math.cos(th), 0.25 + 0.23 * rho * Math.sin(th)]
  }

/** 素白釉底取样点（Q1 左缘中部，避开回纹边框 / 缠枝 / 开光）：鎏金 / 灯珠 / 纯色件乘此近白 texel。 */
const UV_PLAIN: UVFn = () => [ATLAS_UV.porcelain.u0 + 0.02, (ATLAS_UV.porcelain.v0 + ATLAS_UV.porcelain.v1) / 2]

// ── GeoBuilder：精细合并几何工具 ──────────────────────────────────────────

interface Paint {
  c?: number
  part?: number
  phase?: number
}
type PaintFn = (u: number, v: number, x: number, y: number, z: number) => Paint | null

interface PrimOpts {
  ry?: number
  rx?: number
  rz?: number
  phase?: number
  uvFn?: UVFn
  double?: boolean
}

/** Lathe 剖面点：[半径, 高度, 顶点色, aPart]。 */
type LathePt = readonly [number, number, number, number?]

const _v = new THREE.Vector3()
const _n = new THREE.Vector3()
const _nm = new THREE.Matrix3()
const _c = new THREE.Color()
const UP = new THREE.Vector3(0, 1, 0)

/**
 * 收集带 position/normal/uv/color/aPart/aPhase 的非索引三角，build() 输出单个 BufferGeometry。
 * 所有图元几何展开后即释放（CPU 侧模板，不上 GPU）。
 */
export class GeoBuilder {
  private readonly pos: number[] = []
  private readonly nor: number[] = []
  private readonly uvs: number[] = []
  private readonly col: number[] = []
  private readonly prt: number[] = []
  private readonly pha: number[] = []

  get triangles(): number {
    return this.pos.length / 9
  }

  /** 展开任意 THREE 几何（索引/非索引均可），应用矩阵、逐顶点上色与 UV 重映射；double = 双面。 */
  add(
    geo: THREE.BufferGeometry,
    m: THREE.Matrix4,
    color: number,
    part = 0,
    phase = 0,
    uvFn?: UVFn,
    paint?: PaintFn,
    double = false,
  ): void {
    if (!geo.attributes.normal) geo.computeVertexNormals()
    const PA = geo.attributes.position as THREE.BufferAttribute
    const NA = geo.attributes.normal as THREE.BufferAttribute
    const UA = geo.attributes.uv as THREE.BufferAttribute | undefined
    const idx = geo.index
    const count = idx ? idx.count : PA.count
    _nm.getNormalMatrix(m)
    const push = (k: number, flip: number): void => {
      _v.fromBufferAttribute(PA, k).applyMatrix4(m)
      _n.fromBufferAttribute(NA, k).applyMatrix3(_nm).normalize().multiplyScalar(flip)
      let u = UA ? UA.getX(k) : 0
      let v = UA ? UA.getY(k) : 0
      let cc = color
      let pp = part
      let ph = phase
      if (paint) {
        const r = paint(u, v, _v.x, _v.y, _v.z)
        if (r) {
          if (r.c !== undefined) cc = r.c
          if (r.part !== undefined) pp = r.part
          if (r.phase !== undefined) ph = r.phase
        }
      }
      if (uvFn) {
        const t = uvFn(u, v, _v.x, _v.y, _v.z)
        u = t[0]
        v = t[1]
      }
      _c.set(cc)
      this.pos.push(_v.x, _v.y, _v.z)
      this.nor.push(_n.x, _n.y, _n.z)
      this.uvs.push(u, v)
      this.col.push(_c.r, _c.g, _c.b)
      this.prt.push(pp)
      this.pha.push(ph)
    }
    for (let i = 0; i < count; i += 3) {
      const a = idx ? idx.getX(i) : i
      const b = idx ? idx.getX(i + 1) : i + 1
      const c = idx ? idx.getX(i + 2) : i + 2
      push(a, 1)
      push(b, 1)
      push(c, 1)
      if (double) {
        push(c, -1)
        push(b, -1)
        push(a, -1)
      }
    }
    geo.dispose()
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, c: number, part = 0, o: PrimOpts = {}): void {
    this.add(
      new THREE.BoxGeometry(w, h, d),
      T(x, y, z, o.ry ?? 0, o.rx ?? 0, o.rz ?? 0),
      c,
      part,
      o.phase ?? 0,
      o.uvFn,
      undefined,
      o.double,
    )
  }

  /** 底面落在 y 的圆台（rb 底 / rt 顶）。 */
  cyl(
    rb: number,
    rt: number,
    h: number,
    seg: number,
    x: number,
    y: number,
    z: number,
    c: number,
    part = 0,
    o: PrimOpts & {open?: boolean} = {},
  ): void {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, o.open ?? false).translate(0, h / 2, 0)
    this.add(g, T(x, y, z, o.ry ?? 0, o.rx ?? 0, o.rz ?? 0), c, part, o.phase ?? 0, o.uvFn, undefined, o.double)
  }

  cone(
    r: number,
    h: number,
    seg: number,
    x: number,
    y: number,
    z: number,
    c: number,
    part = 0,
    o: PrimOpts = {},
  ): void {
    const g = new THREE.ConeGeometry(r, h, seg, 1).translate(0, h / 2, 0)
    this.add(g, T(x, y, z, o.ry ?? 0, o.rx ?? 0, o.rz ?? 0), c, part, o.phase ?? 0, o.uvFn, undefined, o.double)
  }

  torus(
    r: number,
    tube: number,
    rs: number,
    ts: number,
    x: number,
    y: number,
    z: number,
    c: number,
    part = 0,
    o: PrimOpts = {},
  ): void {
    this.add(
      new THREE.TorusGeometry(r, tube, rs, ts),
      T(x, y, z, o.ry ?? 0, o.rx ?? 0, o.rz ?? 0),
      c,
      part,
      o.phase ?? 0,
      o.uvFn,
    )
  }

  ball(
    r: number,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    c: number,
    part = 0,
    o: PrimOpts & {sy?: number} = {},
  ): void {
    const s = o.sy ?? 1
    this.add(new THREE.SphereGeometry(r, w, h), T(x, y, z, 0, 0, 0, 1, s, 1), c, part, o.phase ?? 0, o.uvFn)
  }

  /** 两点之间的细圆杆（链条 / 横撑）。 */
  rod(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    r: number,
    c: number,
    part = 0,
    seg = 3,
    phase = 0,
  ): void {
    const d = new THREE.Vector3(bx - ax, by - ay, bz - az)
    const len = d.length()
    if (len < 1e-5) return
    const q = new THREE.Quaternion().setFromUnitVectors(UP, d.normalize())
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2),
      q,
      new THREE.Vector3(1, 1, 1),
    )
    this.add(new THREE.CylinderGeometry(r, r, len, seg, 1, true), m, c, part, phase)
  }

  /** 旋转曲面：剖面自下而上（外法线），逐环顶点色 / aPart。 */
  lathe(profile: readonly LathePt[], seg: number, o: PrimOpts = {}): void {
    const pts = profile.map(p => new THREE.Vector2(p[0], p[1]))
    const n = profile.length
    const paint: PaintFn = (_u, v) => {
      const j = Math.max(0, Math.min(n - 1, Math.round(v * (n - 1))))
      return {c: profile[j][2], part: profile[j][3] ?? 0}
    }
    this.add(new THREE.LatheGeometry(pts, seg), T(0, 0, 0), 0xffffff, 0, o.phase ?? 0, o.uvFn, paint, o.double)
  }

  /** ribbon 曲面网格：rows[i][j] 世界点，法线 = (b-a)×(d-a)；colors 可为单色或逐点色表。 */
  grid(
    rows: readonly (readonly THREE.Vector3[])[],
    colors: number | readonly (readonly number[])[],
    part = 0,
    o: PrimOpts = {},
  ): void {
    const nr = rows.length
    const nc = rows[0].length
    const cAt = (i: number, j: number): number => (typeof colors === 'number' ? colors : colors[i][j])
    const e1 = new THREE.Vector3()
    const e2 = new THREE.Vector3()
    const nn = new THREE.Vector3()
    const emit = (p: THREE.Vector3, nrm: THREE.Vector3, u: number, v: number, cc: number, flip: number): void => {
      let uu = u
      let vv = v
      if (o.uvFn) {
        const t = o.uvFn(u, v, p.x, p.y, p.z)
        uu = t[0]
        vv = t[1]
      }
      _c.set(cc)
      this.pos.push(p.x, p.y, p.z)
      this.nor.push(nrm.x * flip, nrm.y * flip, nrm.z * flip)
      this.uvs.push(uu, vv)
      this.col.push(_c.r, _c.g, _c.b)
      this.prt.push(part)
      this.pha.push(o.phase ?? 0)
    }
    for (let i = 0; i < nr - 1; i++) {
      for (let j = 0; j < nc - 1; j++) {
        const a = rows[i][j]
        const b = rows[i][j + 1]
        const c = rows[i + 1][j + 1]
        const d = rows[i + 1][j]
        e1.subVectors(b, a)
        e2.subVectors(d, a)
        nn.crossVectors(e1, e2).normalize()
        const u0 = j / (nc - 1)
        const u1 = (j + 1) / (nc - 1)
        const v0 = i / (nr - 1)
        const v1 = (i + 1) / (nr - 1)
        emit(a, nn, u0, v0, cAt(i, j), 1)
        emit(b, nn, u1, v0, cAt(i, j + 1), 1)
        emit(c, nn, u1, v1, cAt(i + 1, j + 1), 1)
        emit(a, nn, u0, v0, cAt(i, j), 1)
        emit(c, nn, u1, v1, cAt(i + 1, j + 1), 1)
        emit(d, nn, u0, v1, cAt(i + 1, j), 1)
        if (o.double) {
          emit(c, nn, u1, v1, cAt(i + 1, j + 1), -1)
          emit(b, nn, u1, v0, cAt(i, j + 1), -1)
          emit(a, nn, u0, v0, cAt(i, j), -1)
          emit(d, nn, u0, v1, cAt(i + 1, j), -1)
          emit(c, nn, u1, v1, cAt(i + 1, j + 1), -1)
          emit(a, nn, u0, v0, cAt(i, j), -1)
        }
      }
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.prt, 1))
    g.setAttribute('aPhase', new THREE.Float32BufferAttribute(this.pha, 1))
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }
}

// ── 1. 精雕伞冠 ───────────────────────────────────────────────────────────

/** 波浪檐顶缘高度（24 段 12 波）。 */
const skirtTop = (a: number): number => 0.91 + 0.14 * Math.sin(12 * a)

/**
 * 精雕伞冠（局部原点 = 轮毂中心，吊点外圈 r=5.6 / 内圈在 y=0）：
 * 鎏金升降套管 + 孔雀万花筒曲面伞底与放射骨 + 波浪花边裙檐 + 斜挑孔雀尾羽花冠 +
 * 青花霁蓝莲瓣穹顶 + 暖金串灯珠瀑布 + 哪吒风火轮宝顶。桌面 ≤5200△ / 移动 ≤2000△。
 */
export function buildRefinedCrownGeo(mobile: boolean): THREE.BufferGeometry {
  const b = new GeoBuilder()
  const seg = mobile ? 12 : 24
  const nSkirt = mobile ? 12 : 24
  const nFeather = mobile ? 12 : 24
  const nRib = mobile ? 8 : 16
  const bulbW = mobile ? 3 : 5
  const bulbH = mobile ? 2 : 3

  // a) 鎏金雕花升降套管 y=-2.9..0（回纹金箍）
  b.lathe(
    [
      [0.88, -2.9, P.gold, 1],
      [0.84, -2.6, P.gold, 1],
      [0.84, -0.3, P.goldBright, 1],
      [0.9, -0.12, P.gold, 1],
      [0.9, 0, P.goldBright, 1],
    ],
    seg,
    {uvFn: UV_PLAIN},
  )
  for (const y of [-2.0, -0.9]) b.cyl(0.9, 0.9, 0.14, seg, 0, y, 0, P.goldBright, 1, {open: true, uvFn: UV_PLAIN})

  // b) 优雅曲面伞底（仰视孔雀开屏万花筒，UV 极坐标 Q2）+ 放射鎏金悬臂骨
  b.lathe(
    [
      [1.0, -0.65, 0xffffff],
      [2.6, -0.52, 0xffffff],
      [4.4, -0.32, 0xffffff],
      [5.7, -0.12, 0xffffff],
      [6.35, 0.05, 0xffffff],
    ],
    seg,
    {uvFn: polarQ2(6.35)},
  )
  for (let i = 0; i < nRib; i++) {
    const a = (i / nRib) * TAU
    b.box(0.07, 0.05, 5.4, Math.sin(a) * 3.65, -0.35, Math.cos(a) * 3.65, P.gold, 1, {ry: a, rx: -0.13, uvFn: UV_PLAIN})
  }

  // c) 连续波浪花边裙檐（青花 / 孔雀开光相间，红金双边线）
  const skirtRows = (a0: number, a1: number): THREE.Vector3[][] => {
    const rows: THREE.Vector3[][] = []
    const hN = mobile ? 3 : 3
    for (let h = 0; h <= hN; h++) {
      const f = h / hN
      const row: THREE.Vector3[] = []
      for (let j = 0; j <= 1; j++) {
        const a = a0 + (a1 - a0) * j
        const r = 6.32 + 0.05 * Math.sin(Math.PI * f)
        row.push(new THREE.Vector3(Math.sin(a) * r, -0.65 + f * (skirtTop(a) + 0.65), Math.cos(a) * r))
      }
      rows.push(row)
    }
    return rows
  }
  for (let i = 0; i < nSkirt; i++) {
    const a0 = (i / nSkirt) * TAU
    const a1 = ((i + 1) / nSkirt) * TAU
    b.grid(skirtRows(a0, a1), 0xffffff, 0, {uvFn: i % 2 ? uvQ2 : uvQ1, double: !mobile})
  }
  // 红金双边线（沿波浪起伏的环带）
  const edgeRing = (yOf: (a: number) => number, c: number): void => {
    const n = mobile ? 24 : 48
    const rows: THREE.Vector3[][] = [[], []]
    for (let j = 0; j <= n; j++) {
      const a = (j / n) * TAU
      const y = yOf(a)
      rows[0].push(new THREE.Vector3(Math.sin(a) * 6.37, y - 0.035, Math.cos(a) * 6.37))
      rows[1].push(new THREE.Vector3(Math.sin(a) * 6.37, y + 0.035, Math.cos(a) * 6.37))
    }
    b.grid(rows, c, 0, {uvFn: UV_PLAIN})
  }
  edgeRing(() => -0.6, P.vermilion)
  edgeRing(a => skirtTop(a) - 0.02, P.goldBright)

  // d) 外圈斜挑宽舒上扬孔雀羽扇：弯曲扇形羽面精准映射 Q2 单根翎羽扇区（羽根扫到羽眼尖）
  //    + 羽尖倾斜鎏金羽眼环 / 宝石蓝羽芯，彻底摆脱平涂纸片感
  for (let i = 0; i < nFeather; i++) {
    const a = ((i + 0.5) / nFeather) * TAU
    const sa = Math.sin(a)
    const ca = Math.cos(a)
    const lenN = mobile ? 3 : 4
    const rows: THREE.Vector3[][] = []
    for (let j = 0; j <= 2; j++) {
      const off = j - 1
      const row: THREE.Vector3[] = []
      for (let k = 0; k <= lenN; k++) {
        const f = k / lenN
        const r = 6.15 + 1.05 * f
        const w = 0.34 * Math.sin(Math.PI * (0.15 + 0.85 * f))
        const y = 0.42 + 0.85 * f ** 1.4 + 0.06 * Math.abs(off) * (1 - f)
        row.push(new THREE.Vector3(sa * r + ca * off * w, y, ca * r - sa * off * w))
      }
      rows.push(row)
    }
    // Q2 第 (i%16) 根翎羽：u 沿羽长（羽根 ρ20 → 羽尖 ρ116），v 取羽轴两侧半宽
    const phi = ((i % 16) / 16) * TAU
    const sp = Math.sin(phi)
    const cp = Math.cos(phi)
    const uvFeather: UVFn = (u, v) => {
      const rho = (20 + 96 * u) / 512
      const lat = ((v - 0.5) * 34 * Math.sin(Math.PI * (0.15 + 0.85 * u))) / 512
      return [0.75 + lat * cp + rho * sp, 0.75 - lat * sp + rho * cp]
    }
    b.grid(rows, 0xffffff, 0, {double: true, uvFn: uvFeather})
    // 羽尖倾斜鎏金羽眼圆环（aPart=1）+ 宝石蓝羽芯
    const tipR = 7.12
    const tipY = 1.29
    const ex = sa * tipR
    const ez = ca * tipR
    const en = new THREE.Vector3(sa * 0.5, 0.85, ca * 0.5).normalize()
    const et = new THREE.Vector3(ca, 0, -sa)
    const ew = new THREE.Vector3().crossVectors(en, et)
    const ringN = mobile ? 6 : 8
    const ringRows: THREE.Vector3[][] = [[], []]
    for (let j = 0; j <= ringN; j++) {
      const phi = (j / ringN) * TAU
      const dx = et.x * Math.cos(phi) + ew.x * Math.sin(phi)
      const dy = et.y * Math.cos(phi) + ew.y * Math.sin(phi)
      const dz = et.z * Math.cos(phi) + ew.z * Math.sin(phi)
      ringRows[0].push(new THREE.Vector3(ex + dx * 0.07, tipY + dy * 0.07, ez + dz * 0.07))
      ringRows[1].push(new THREE.Vector3(ex + dx * 0.13, tipY + dy * 0.13, ez + dz * 0.13))
    }
    b.grid(ringRows, P.goldBright, 1, {double: true, uvFn: UV_PLAIN})
    b.ball(0.055, mobile ? 3 : 4, 2, ex + en.x * 0.012, tipY + en.y * 0.012, ez + en.z * 0.012, P.cobaltMid, 0, {
      uvFn: UV_PLAIN,
    })
  }

  // e) 青花霁蓝 × 天青瓷白相间莲瓣穹顶（圆润多段曲线 + 外翻莲瓣 + 鎏金瓣脊）
  b.lathe(
    [
      [6.55, 1.08, P.cobaltMid, 0],
      [5.6, 1.7, P.porcCool, 0],
      [4.2, 2.35, P.cobaltWash, 0],
      [2.6, 2.95, P.porcCool, 0],
      [1.3, 3.3, P.cobaltMid, 0],
      [0.8, 3.45, P.porcCool, 0],
    ],
    seg,
    {uvFn: UV_PLAIN},
  )
  const nPetal = mobile ? 8 : 16
  for (let i = 0; i < nPetal; i++) {
    const a = ((i + 0.5) / nPetal) * TAU
    const sa = Math.sin(a)
    const ca = Math.cos(a)
    const c = i % 2 ? P.cobaltMid : P.porcCool
    const prof: readonly (readonly [number, number])[] = [
      [5.7, 1.42],
      [6.3, 1.55],
      [6.68, 1.92],
    ]
    const rows: THREE.Vector3[][] = []
    const spine: THREE.Vector3[][] = []
    for (let j = 0; j <= 1; j++) {
      const off = (j - 0.5) * 2
      const row: THREE.Vector3[] = []
      for (let k = 0; k < prof.length; k++) {
        const w = 0.5 * (1 - k * 0.28)
        row.push(
          new THREE.Vector3(
            sa * prof[k][0] + ca * off * w,
            prof[k][1] + 0.05 * Math.abs(off),
            ca * prof[k][0] - sa * off * w,
          ),
        )
      }
      rows.push(row)
      const srow: THREE.Vector3[] = []
      const soff = (j - 0.5) * 0.14
      for (let k = 0; k < prof.length; k++) {
        srow.push(new THREE.Vector3(sa * prof[k][0] + ca * soff, prof[k][1] + 0.025, ca * prof[k][0] - sa * soff))
      }
      spine.push(srow)
    }
    b.grid(rows, c, 0, {double: true, uvFn: UV_PLAIN})
    b.grid(spine, P.goldBright, 1, {double: true, uvFn: UV_PLAIN})
  }

  // f) 暖金串灯珠（aPart=2，环形渐变 aPhase）：波浪檐 + 伞底放射骨 + 顶冠
  const nEdge = mobile ? 16 : 32
  for (let i = 0; i < nEdge; i++) {
    const a = (i / nEdge) * TAU
    b.ball(
      0.07,
      bulbW,
      bulbH,
      Math.sin(a) * 6.42,
      skirtTop(a) - 0.1,
      Math.cos(a) * 6.42,
      i % 2 ? P.lampWarm : P.lampGold,
      2,
      {phase: i / nEdge, uvFn: UV_PLAIN},
    )
  }
  const ribBulbs = mobile ? 2 : 4
  for (let i = 0; i < (mobile ? 8 : 8); i++) {
    const a = (i / 8) * TAU
    for (let j = 0; j < ribBulbs; j++) {
      const r = 1.6 + j * (mobile ? 2.8 : 1.4)
      const y = -0.65 + ((r - 1) / 5.35) * 0.7 - 0.08
      b.ball(0.06, bulbW, bulbH, Math.sin(a) * r, y, Math.cos(a) * r, P.lampWarm, 2, {
        phase: (i * ribBulbs + j) / (8 * ribBulbs),
        uvFn: UV_PLAIN,
      })
    }
  }
  const nTop = mobile ? 8 : 12
  for (let i = 0; i < nTop; i++) {
    const a = (i / nTop) * TAU
    b.ball(0.07, bulbW, bulbH, Math.sin(a) * 6.0, 1.22, Math.cos(a) * 6.0, P.lampGold, 2, {
      phase: i / nTop,
      uvFn: UV_PLAIN,
    })
  }

  // g) 哪吒风火轮宝顶 y=3.4..5.4（双层金环 + 镂空轮辐 + 朱红金焰）
  b.cyl(0.1, 0.12, 0.7, mobile ? 4 : 6, 0, 3.4, 0, P.gold, 1, {open: true, uvFn: UV_PLAIN})
  b.torus(0.6, 0.09, mobile ? 3 : 4, mobile ? 8 : 16, 0, 4.4, 0, P.goldBright, 1, {uvFn: UV_PLAIN})
  b.torus(0.42, 0.06, 3, mobile ? 6 : 12, 0, 4.4, 0, P.gold, 1, {uvFn: UV_PLAIN})
  b.ball(0.12, mobile ? 3 : 5, mobile ? 2 : 3, 0, 4.4, 0, P.goldBright, 1, {uvFn: UV_PLAIN})
  const nSpoke = mobile ? 4 : 8
  for (let i = 0; i < nSpoke; i++) {
    const a = (i / nSpoke) * TAU
    b.box(0.05, 0.52, 0.05, Math.cos(a) * 0.3, 4.4 + Math.sin(a) * 0.3, 0, P.gold, 1, {
      rz: a - Math.PI / 2,
      uvFn: UV_PLAIN,
    })
  }
  const nFlame = mobile ? 4 : 6
  for (let i = 0; i < nFlame; i++) {
    const a = (i / nFlame) * TAU + 0.3
    b.cone(0.12, 0.32, 4, Math.cos(a) * 0.62, 4.4 + Math.sin(a) * 0.62, 0, i % 2 ? P.peacockAmber : P.vermilion, 2, {
      rz: a - Math.PI / 2,
      phase: i / nFlame,
      uvFn: UV_PLAIN,
    })
  }
  return b.build()
}

// ── 2. 精雕贝壳吊椅 ───────────────────────────────────────────────────────

/**
 * 低肩圆润玻璃钢贝壳吊椅（吊点原点，链沿 -y 到 -4.9，座面朝 -z，+x 向外）。
 * aPart：0 贝壳（实例糖果色 × Q3）/ 1 亮银双 V 链 / 2 鎏金 U 型压杠挂钩 / 3 椅底暖金星灯。
 * 侧翼内抱加深包裹感；靠背顶边扇贝收弧（两侧略低于中间），顶 ≤ -L+0.48，不挡第一视角（眼位 -L+0.8）。桌面 ≤160△ / 移动 ≤78△。
 */
export function buildRefinedChairGeo(mobile: boolean): THREE.BufferGeometry {
  const b = new GeoBuilder()
  // a) 贝壳吊椅：流线剖面 × 内抱式护翼（外缘上抬 + 顶部向内微抱前扣），双面
  const prof: readonly (readonly [number, number])[] = mobile
    ? [
        [-0.3, 0.02],
        [-0.05, -0.06],
        [0.22, 0.1],
        [0.24, 0.42],
      ]
    : [
        [-0.3, 0.02],
        [-0.12, -0.06],
        [0.1, -0.04],
        [0.22, 0.1],
        [0.27, 0.3],
        [0.24, 0.42],
      ]
  const widths = mobile ? [-0.28, 0, 0.28] : [-0.3, -0.12, 0.12, 0.3]
  const rows: THREE.Vector3[][] = []
  for (let i = 0; i < prof.length; i++) {
    const row: THREE.Vector3[] = []
    const back = Math.max(0, (i - (prof.length - 3)) / 2)
    const top = i === prof.length - 1
    for (const x of widths) {
      const side = Math.abs(x) > 0.2
      // 顶边扇贝收弧：两侧下沉、中央微隆，圆润贝壳轮廓（顶 0.45 ≤ 0.48）
      const wing = top ? (side ? -0.045 : 0.03) : side ? 0.025 + back * 0.05 : 0
      const xx = side ? x * (1 - back * 0.16) : x
      const zz = prof[i][0] - (side ? back * 0.05 : 0)
      row.push(new THREE.Vector3(xx, -L + prof[i][1] + wing, zz))
    }
    rows.push(row)
  }
  b.grid(rows, 0xffffff, 0, {uvFn: uvQ3, double: true})

  // b) 四根双 V 银链（r=0.018，远景无亚像素虚线）+ 顶部横撑 + 中段平衡连杆 + 吊耳环扣
  for (const e of [-1, 1]) {
    b.rod(e * 0.26, 0, 0.03, e * 0.26, -L + 0.12, 0.24, 0.018, P.silverChain, 1)
    b.rod(e * 0.26, 0, -0.03, e * 0.26, -L + 0.02, -0.26, 0.018, P.silverChain, 1)
  }
  b.rod(-0.26, 0, 0, 0.26, 0, 0, 0.016, P.silverChain, 1)
  if (!mobile) {
    b.rod(-0.26, -L * 0.52, 0, 0.26, -L * 0.52, 0, 0.011, P.silverChain, 1)
    for (const e of [-1, 1]) b.cyl(0.03, 0.03, 0.05, 3, e * 0.26, -L + 0.0, -0.26, P.silverChain, 1, {open: true})
    b.cyl(0.04, 0.04, 0.08, 3, 0, -0.02, 0, P.gold, 2, {open: true})
  }

  // c) 管状赤金水平安全压杠：前横杠 + 两侧短水平扶手杆向后紧扣座椅侧翼（绝不斜翘悬空）
  const barY = -L + 0.25
  const barZ = -0.26
  b.rod(-0.26, barY, barZ, 0.26, barY, barZ, 0.018, P.goldBright, 2, mobile ? 3 : 4)
  for (const e of [-1, 1]) b.rod(e * 0.26, barY, barZ, e * 0.26, -L + 0.23, 0.08, 0.018, P.goldBright, 2, 3)

  // d) 椅底中央暖金星灯（入夜 48 把飞椅拉出空中银河星环）
  b.ball(0.045, mobile ? 3 : 4, 2, 0, -L - 0.12, 0, P.lampWarm, 3, {phase: 0.5})
  return b.build()
}

// ── 3. 三段式青花大宝瓶 + 八宝罗盘站台 ────────────────────────────────────

/**
 * 宝瓶外罩 + 站台地毯（局部原点 = 秋千中心地面，PLAT=0.6 / PR=7.9）。
 * 两段鼓腹各由 4 个独立 90° 扇段拼成（水平 u 干净循环 4 遍、垂直 v 独立跑满剖面），
 * 8 倍清析度青花缠枝莲 + 双开光山水；鎏金双腰箍 / 须弥石座 / 云肩莲瓣保留。
 * kioskSpot（相对原点的画亭局部坐标，仅桌面）：正门檐下合入 1 块 2△ 书法匾额平面（0 新增 DC）。
 * 桌面 ≤2650△ / 移动 ≤1050△。
 */
export function buildColumnAndDeckGeo(
  mobile: boolean,
  kioskSpot?: {x: number; z: number; ry: number; y: number} | null,
): THREE.BufferGeometry {
  const b = new GeoBuilder()
  const seg = mobile ? 12 : 24
  const dSeg = mobile ? 20 : 32
  // 鼓腹 4 扇段：每段 LatheGeometry 自带 u∈[0,1] / v∈[0,1]，整幅 Q1 水平循环 4 遍
  const belly = (rings: readonly (readonly [number, number])[]): void => {
    const pts = rings.map(p => new THREE.Vector2(p[0], p[1]))
    const segQ = mobile ? 3 : 6
    for (let q = 0; q < 4; q++) {
      b.add(new THREE.LatheGeometry(pts, segQ, (q * Math.PI) / 2, Math.PI / 2), T(0, 0, 0), 0xffffff, 0, 0, uvQ1Loop)
    }
  }
  // 须弥石座
  b.lathe(
    [
      [1.82, 0.6, P.stone, 2],
      [1.78, 0.72, P.stoneWarm, 2],
      [1.52, 1.05, P.stoneWarm, 2],
    ],
    seg,
    {uvFn: UV_PLAIN},
  )
  // 下鼓腹（青花缠枝莲 + 双开光）
  belly([
    [1.52, 1.05],
    [1.62, 1.35],
    [1.86, 1.95],
    [1.72, 2.7],
    [1.42, 3.35],
  ])
  // 鎏金双腰箍
  b.lathe(
    [
      [1.42, 3.35, P.gold, 1],
      [1.56, 3.42, P.goldBright, 1],
      [1.56, 3.58, P.gold, 1],
    ],
    seg,
    {uvFn: UV_PLAIN},
  )
  // 上鼓腹（第二遍青花）
  belly([
    [1.38, 3.65],
    [1.68, 4.55],
    [1.5, 5.2],
    [1.26, 5.65],
  ])
  // 蕉叶束颈 + 如意云肩
  b.lathe(
    [
      [1.26, 5.65, P.tealRoof, 2],
      [1.3, 6.1, P.tealRoof, 2],
      [1.52, 6.6, P.lotusLight, 2],
      [1.52, 6.6, P.goldBright, 1],
      [1.48, 6.85, P.goldBright, 1],
    ],
    seg,
    {uvFn: UV_PLAIN},
  )
  // 青花八宝罗盘站台地毯（极坐标 Q4，法线朝上：剖面自外向内）
  b.lathe(
    [
      [7.88, 0.618, 0xffffff],
      [5.2, 0.618, 0xffffff],
      [2.6, 0.618, 0xffffff],
      [0, 0.618, 0xffffff],
    ],
    dSeg,
    {uvFn: polarQ4(7.88)},
  )
  // 鎏金雕花朱红围裙带 + 回纹金箍
  b.cyl(7.93, 7.93, 0.605, dSeg, 0, 0.02, 0, P.lacquer, 2, {open: true, uvFn: UV_PLAIN})
  b.cyl(7.95, 7.95, 0.12, dSeg, 0, 0.3, 0, P.gold, 1, {open: true, uvFn: UV_PLAIN})
  b.cyl(7.95, 7.95, 0.06, dSeg, 0, 0.59, 0, P.goldBright, 1, {open: true, uvFn: UV_PLAIN})
  if (!mobile) {
    b.cyl(7.95, 7.95, 0.05, dSeg, 0, 0.02, 0, P.gold, 1, {open: true, uvFn: UV_PLAIN})
    // 须弥座八宝莲瓣 + 云肩外翻莲瓣
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU
      const sa = Math.sin(a)
      const ca = Math.cos(a)
      const rows: THREE.Vector3[][] = []
      for (let j = 0; j <= 1; j++) {
        const off = (j - 0.5) * 0.5
        rows.push([
          new THREE.Vector3(sa * 1.7 + ca * off, 0.66, ca * 1.7 - sa * off),
          new THREE.Vector3(sa * 1.84 + ca * off * 0.6, 0.86, ca * 1.84 - sa * off * 0.6),
        ])
      }
      b.grid(rows, P.stoneWarm, 2, {double: true, uvFn: UV_PLAIN})
    }
    for (let i = 0; i < 12; i++) {
      const a = ((i + 0.5) / 12) * TAU
      const sa = Math.sin(a)
      const ca = Math.cos(a)
      const rows: THREE.Vector3[][] = []
      for (let j = 0; j <= 1; j++) {
        const off = (j - 0.5) * 0.34
        rows.push([
          new THREE.Vector3(sa * 1.36 + ca * off, 6.32, ca * 1.36 - sa * off),
          new THREE.Vector3(sa * 1.56 + ca * off * 0.6, 6.62, ca * 1.56 - sa * off * 0.6),
        ])
      }
      b.grid(rows, i % 2 ? P.lotusLight : P.porcCool, 2, {double: true, uvFn: UV_PLAIN})
    }
  }
  // 画亭正门檐下 0-DC 高清书法匾额（2△ 平面 1.08×0.34m，aPart=3 自发光补光，精准满采 kioskPlaque 带）
  if (!mobile && kioskSpot) {
    const px = kioskSpot.x + Math.sin(kioskSpot.ry) * 0.738
    const pz = kioskSpot.z + Math.cos(kioskSpot.ry) * 0.738
    b.add(new THREE.PlaneGeometry(1.08, 0.34), T(px, kioskSpot.y + 2.18, pz, kioskSpot.ry), 0xffffff, 3, 0, uvPlaque)
  }
  return b.build()
}

// ── 4. 精装静态陈设（Kit / Bucket，供 index.ts mount 调用） ────────────────

const EAVE_H = 2.75
const RIDGE_H = 3.1

/**
 * 朱漆方柱（汉白玉础 + 鎏金雀替）+ 暖白藻井平顶 + 天青瓷白釉瓦双坡檐 + 鎏金宝脊 +
 * 桌面朱红垂帘 + 八角宫灯（灯芯走 lit；移动档并入静态夜灯，总灯三角 ≤550）。
 */
export function drawRefinedShade(
  k: Kit,
  lit: Kit,
  m: SwingMaze,
  st: ShadeStrip,
  mobile: boolean,
  lamps: boolean,
): void {
  const sc = (st.s0 + st.s1) / 2
  const tc = (st.t0 + st.t1) / 2
  const [cx, cz] = mazePt(m, sc, tc)
  const y0 = groundHeight(cx, cz)
  for (const [x, z] of st.posts) {
    const gy = groundHeight(x, z)
    k.block(P.stoneWarm, 0.3, 0.16, 0.3, x, gy, z)
    k.block(P.lacquer, 0.15, EAVE_H - 0.06, 0.15, x, gy + 0.16, z)
    k.box(P.gold, 0.24, 0.1, 0.24, x, gy + EAVE_H + 0.05, z)
    if (!mobile) k.box(P.goldBright, 0.46, 0.07, 0.1, x, gy + EAVE_H - 0.1, z)
  }
  const p = k.at(cx, y0, cz, Math.atan2(m.u[0], m.u[1]))
  const len = st.s1 - st.s0
  const half = (st.t1 - st.t0) / 2
  const span = half + 0.25
  const rise = RIDGE_H - EAVE_H
  const slope = Math.atan2(rise, span)
  const sl = Math.hypot(span, rise)
  for (const e of [-1, 1]) p.box(P.gold, 0.12, 0.12, len + 0.3, e * half, EAVE_H + 0.06, 0)
  // 明亮瓷白藻井平顶板（微降贴住格栅，根治棚底发黑 / 共面闪烁）
  p.box(0xfdfbf6, span * 2 - 0.1, 0.05, len + 0.2, 0, EAVE_H + 0.08, 0)
  if (!mobile) {
    // 苏式青花藻井格栅：0.13 m 宽 × 0.08 m 厚木格紧贴棚底下方，仰看鲜明立体投影 + 醒目鎏金内框线
    const nb = Math.max(2, Math.round(len / 2.2))
    for (let i = 0; i <= nb; i++) {
      const f = -len / 2 + (i * len) / nb
      p.box(P.cobaltMid, span * 2 - 0.24, 0.08, 0.13, 0, EAVE_H + 0.01, f)
    }
    for (const e of [-1, 1]) {
      p.box(P.cobaltMid, 0.13, 0.08, len + 0.1, e * span * 0.45, EAVE_H + 0.01, 0)
      p.box(P.goldBright, 0.045, 0.02, len + 0.1, e * (span * 0.45 - 0.11), EAVE_H - 0.02, 0)
    }
  }
  const n = mobile ? 1 : Math.max(3, Math.round(len / 2.2))
  for (const e of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const f = -len / 2 + (i + 0.5) * (len / n)
      const col = (i + (e < 0 ? 0 : 1)) % 2 ? P.canopyTileWhite : P.canopyTileBlue
      p.at(e * (span / 2), EAVE_H + 0.16 + rise / 2, f, 0, 0, -e * slope).box(col, sl, 0.05, len / n + 0.01, 0, 0, 0)
    }
  }
  p.box(P.goldBright, 0.14, 0.12, len + 0.4, 0, RIDGE_H + 0.16, 0)
  if (!mobile) {
    for (const e of [-1, 1]) {
      p.box(P.gold, 0.18, 0.2, 0.16, 0, RIDGE_H + 0.24, e * (len / 2 + 0.14))
      p.box(P.vermilion, 0.03, 0.2, len + 0.4, e * (span - 0.01), EAVE_H + 0.02, 0)
      p.box(P.goldBright, 0.035, 0.03, len + 0.4, e * (span - 0.01), EAVE_H - 0.09, 0)
    }
  }
  if (!lamps) return
  const lp = lit.at(cx, y0, cz, Math.atan2(m.u[0], m.u[1]))
  const nl = Math.max(1, Math.floor(len / 5))
  for (let i = 0; i < nl; i++) {
    const f = -len / 2 + (i + 0.5) * (len / nl)
    // 八角宫灯：金顶盖 + 红绢八棱灯身 + 金底托（移动档 32△/盏）+ 桌面红流苏
    if (!mobile) lp.box(P.gold, 0.02, 0.12, 0.02, 0, EAVE_H - 0.06, f)
    lp.cone(P.goldBright, 0.17, 0.08, mobile ? 4 : 8, 0, EAVE_H - 0.16, f)
    lp.cyl(P.lanternSilk, 0.14, 0.14, 0.22, 8, 0, EAVE_H - 0.38, f, 0, 0, 0, true)
    lp.cyl(P.gold, 0.05, 0.12, 0.06, 4, 0, EAVE_H - 0.44, f, 0, 0, 0, true)
    if (!mobile) lp.box(P.lanternSilk, 0.03, 0.12, 0.03, 0, EAVE_H - 0.52, f)
  }
}

/** 圆润鼓腹青花大陶缸（纯亮白釉 + 多道细钴蓝弦纹 + 卷口边）种三段外弯粗翠竹与 3 簇 × 6 片飘垂竹叶。 */
export function drawRefinedJar(k: Kit, s: Spot, mobile: boolean): void {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  const seg = mobile ? 8 : 14
  // 缸体：圈足 → 鼓腹 → 收肩 → 卷口
  p.cyl(P.porcWhite, 0.3, 0.36, 0.14, seg, 0, 0, 0)
  p.cyl(P.porcWhite, 0.36, 0.58, 0.42, seg, 0, 0.14, 0)
  p.cyl(P.porcWhite, 0.58, 0.5, 0.3, seg, 0, 0.56, 0)
  p.cyl(P.porcWhite, 0.5, 0.53, 0.1, seg, 0, 0.86, 0)
  // 细腻多道细钴蓝弦纹（随鼓腹曲面走，去掉笨重粗宽带感）+ 卷口边
  p.cyl(P.cobaltMid, 0.396, 0.407, 0.022, seg, 0, 0.2, 0, 0, 0, 0, true)
  p.cyl(P.cobaltDeep, 0.45, 0.461, 0.022, seg, 0, 0.3, 0, 0, 0, 0, true)
  p.cyl(P.cobaltMid, 0.512, 0.523, 0.022, seg, 0, 0.42, 0, 0, 0, 0, true)
  p.cyl(P.cobaltDeep, 0.554, 0.565, 0.022, seg, 0, 0.5, 0, 0, 0, 0, true)
  p.cyl(P.cobaltMid, 0.568, 0.563, 0.02, seg, 0, 0.62, 0, 0, 0, 0, true)
  p.cyl(P.cobaltMid, 0.547, 0.541, 0.02, seg, 0, 0.7, 0, 0, 0, 0, true)
  p.cyl(P.cobaltDeep, 0.517, 0.528, 0.03, seg, 0, 0.9, 0, 0, 0, 0, true)
  // 披针形细长竹叶（ base → 最宽处 → 尖锐叶尖，双面 4△）
  const leaf = (): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry()
    const w = 0.046
    const l = 0.38
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          0,
          0,
          0,
          -w,
          l * 0.38,
          0,
          0,
          l,
          0,
          0,
          0,
          0,
          0,
          l,
          0,
          w,
          l * 0.38,
          0,
          0,
          l,
          0,
          -w,
          l * 0.38,
          0,
          0,
          0,
          0,
          0,
          l,
          0,
          0,
          0,
          0,
          w,
          l * 0.38,
          0,
        ],
        3,
      ),
    )
    g.computeVertexNormals()
    return g
  }
  const canes = mobile ? 2 : 3
  for (let i = 0; i < canes; i++) {
    const a = (i / canes) * TAU + 0.4
    const h = 2.0 + i * 0.35
    const bx = Math.sin(a) * 0.18
    const bz = Math.cos(a) * 0.18
    // 竹竿 2–3 段逐级加大外弯弧度的自然弧线（增粗 r0=0.042，带细竹节环）
    const segsN = mobile ? 2 : 3
    let px = bx
    let pz = bz
    let py = 0.9
    for (let sg = 0; sg < segsN; sg++) {
      const sh = h / segsN
      const t = 0.08 + sg * 0.12
      const r0 = 0.042 - sg * 0.006
      p.cyl(P.jadeBamboo, r0, r0 - 0.006, sh, 4, px, py, pz, 0, Math.cos(a) * t, -Math.sin(a) * t)
      if (!mobile && sg > 0) p.cyl(P.jadeLeaf, r0 + 0.008, r0 + 0.008, 0.025, 4, px, py - 0.012, pz, 0, 0, 0, true)
      px += Math.sin(a) * t * sh
      pz += Math.cos(a) * t * sh
      py += sh
    }
    // 桌面每竿 3 簇 × 6 片错落飘垂的披针竹叶（深翠 / 嫩绿交替，斜倾 60°–110°）
    const clusters = mobile ? 1 : 3
    const leaves = mobile ? 3 : 6
    for (let c = 0; c < clusters; c++) {
      const ly = py - h * (0.3 - c * 0.14)
      const lx = px - Math.sin(a) * (0.12 - c * 0.05)
      const lz = pz - Math.cos(a) * (0.12 - c * 0.05)
      for (let j = 0; j < leaves; j++) {
        const la = a + j * (TAU / leaves) + c * 0.7
        const tilt = 1.05 + (j % 3) * 0.3 + c * 0.12
        const col = (j + c) % 2 ? 0x74b455 : P.jadeLeaf
        p.geo(col, leaf(), lx + Math.sin(la) * 0.05, ly + (j % 2) * 0.05, lz + Math.cos(la) * 0.05, la, tilt, 0)
      }
    }
  }
}

/**
 * 「云端留影 · 失物招领」古风飞檐画亭：青石台基 + 奶白粉墙 + 朱漆角柱木格花窗 +
 * 背面朱漆月洞假窗 / 侧面窗棂围裙板（360° 无死墙）+ 翘角双层青瓦攒尖飞檐 + 鎏金宝顶 +
 * 暖光「留影」灯箱（lit）+ 样片橱窗与招领柜台。
 * 碰撞盒与原契约兼容（宽 1.9 深 1.3）。
 */
export function drawRefinedKiosk(k: Kit, lit: Kit, s: Spot, mobile: boolean): MldObstacle {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  const l = lit.at(s.x, y, s.z, s.ry)
  const W = 1.9
  const D = 1.3
  const roof = {tile: P.canopyTileBlue, under: P.canopyCeiling, ridge: P.gold}
  // 青石须弥座（下枋 + 上枋）
  p.block(P.stone, W + 0.3, 0.12, D + 0.3, 0, 0, 0)
  p.block(P.stoneWarm, W + 0.18, 0.08, D + 0.18, 0, 0.12, 0)
  // 粉白墙身
  p.block(P.porcWarm, W, 1.9, D, 0, 0.2, 0)
  // 青花钴蓝回纹裙板（正面下缘：白釉底 + 双弦 + 回纹竖块）
  p.box(P.porcWhite, W - 0.1, 0.32, 0.03, 0, 0.38, D / 2 + 0.008)
  p.box(P.cobaltMid, W - 0.1, 0.025, 0.034, 0, 0.25, D / 2 + 0.01)
  p.box(P.cobaltMid, W - 0.1, 0.025, 0.034, 0, 0.51, D / 2 + 0.01)
  if (!mobile) for (let i = 0; i < 7; i++) p.box(P.cobaltDeep, 0.06, 0.18, 0.034, -0.72 + i * 0.24, 0.38, D / 2 + 0.01)
  // 四角朱漆立柱 + 鎏金斗拱 / 雀替
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const px = sx * (W / 2 + 0.02)
      const pz = sz * (D / 2 + 0.02)
      p.block(P.lacquer, 0.13, 2.28, 0.13, px, 0.12, pz)
      p.box(P.gold, 0.26, 0.09, 0.26, px, 2.44, pz)
      if (!mobile) p.box(P.goldBright, 0.42, 0.06, 0.09, px, 2.36, pz)
    }
  // 正面左：朱漆雕花冰裂格月窗（桌面棂条 + 暖光窗纸；移动档素纸）
  p.box(P.lacquer, 0.86, 0.88, 0.03, -0.42, 1.42, D / 2 + 0.005)
  p.box(0x2a1a16, 0.72, 0.74, 0.024, -0.42, 1.42, D / 2 + 0.018)
  if (!mobile) {
    for (let i = 0; i < 3; i++) p.box(0x8a5a34, 0.028, 0.74, 0.026, -0.66 + i * 0.24, 1.42, D / 2 + 0.045)
    for (let j = 0; j < 2; j++) p.box(0x8a5a34, 0.72, 0.028, 0.026, -0.42, 1.18 + j * 0.48, D / 2 + 0.045)
    p.box(0x8a5a34, 0.024, 0.5, 0.026, -0.54, 1.54, D / 2 + 0.045, 0, 0, 0.62)
    p.box(0x8a5a34, 0.024, 0.5, 0.026, -0.3, 1.3, D / 2 + 0.045, 0, 0, -0.62)
    l.plane(P.lampWarm, 0.17, 0.17, -0.54, 1.66, D / 2 + 0.032)
    l.plane(P.lampWarm, 0.17, 0.17, -0.3, 1.42, D / 2 + 0.032)
    l.plane(P.lampWarm, 0.17, 0.17, -0.54, 1.18, D / 2 + 0.032)
  } else {
    p.box(0xf3e2c0, 0.66, 0.68, 0.01, -0.42, 1.42, D / 2 + 0.03)
  }
  // 正面右：朱漆鎏金立轴橱窗 + 米白宣纸 + 钴蓝三层远山剪影 + 鎏金满月
  p.box(P.lacquer, 0.64, 0.9, 0.03, 0.5, 1.5, D / 2 + 0.008)
  p.box(0xf7f2e4, 0.54, 0.78, 0.02, 0.5, 1.5, D / 2 + 0.026)
  p.box(P.goldBright, 0.68, 0.05, 0.05, 0.5, 1.97, D / 2 + 0.03)
  p.box(P.goldBright, 0.68, 0.05, 0.05, 0.5, 1.03, D / 2 + 0.03)
  p.cone(P.cobaltWash, 0.17, 0.24, 4, 0.38, 1.24, D / 2 + 0.042, Math.PI / 4, 1, 0.1)
  p.cone(P.cobaltMid, 0.2, 0.32, 4, 0.54, 1.2, D / 2 + 0.05, Math.PI / 4, 1, 0.1)
  p.cone(P.cobaltDeep, 0.15, 0.2, 4, 0.66, 1.18, D / 2 + 0.058, Math.PI / 4, 1, 0.1)
  p.ball(P.goldBright, 0.05, 0.62, 1.76, D / 2 + 0.05, 6, 4, 1, 1, 0.35)
  // 失物招领柜台（交还的拖鞋摆右端，y+1.05）
  p.box(P.lacquer, 1.7, 0.08, 0.34, 0, 0.98, D / 2 + 0.14)
  if (!mobile) p.box(P.gold, 1.7, 0.03, 0.02, 0, 0.95, D / 2 + 0.31)
  // 上楣匾额托：靛蓝漆底 + 鎏金双边框（桌面由 0-DC 书法匾额覆面 1.08×0.34；移动档鎏金回纹雕饰）
  p.box(0x1b2450, 1.14, 0.4, 0.05, 0, 2.18, D / 2 + 0.05)
  p.box(P.goldBright, 1.18, 0.04, 0.05, 0, 2.37, D / 2 + 0.06)
  p.box(P.goldBright, 1.18, 0.04, 0.05, 0, 1.99, D / 2 + 0.06)
  p.box(P.goldBright, 0.04, 0.42, 0.05, -0.57, 2.18, D / 2 + 0.06)
  p.box(P.goldBright, 0.04, 0.42, 0.05, 0.57, 2.18, D / 2 + 0.06)
  if (mobile) {
    p.box(P.goldBright, 0.98, 0.02, 0.046, 0, 2.18, D / 2 + 0.078)
    for (const mx of [-0.36, -0.12, 0.12, 0.36]) p.box(P.gold, 0.05, 0.16, 0.046, mx, 2.18, D / 2 + 0.078)
    p.box(P.goldBright, 0.08, 0.08, 0.046, 0, 2.18, D / 2 + 0.081, 0, 0, Math.PI / 4)
  }
  // 背面：青花白底钴蓝双弦围裙板 + 朱漆月洞假窗框（360° 无灰白死墙，全静态件不增夜灯三角）
  p.box(P.porcWhite, W - 0.1, 0.32, 0.03, 0, 0.38, -D / 2 - 0.008)
  p.box(P.cobaltMid, W - 0.1, 0.025, 0.034, 0, 0.25, -D / 2 - 0.01)
  p.box(P.cobaltMid, W - 0.1, 0.025, 0.034, 0, 0.51, -D / 2 - 0.01)
  if (!mobile) for (let i = 0; i < 7; i++) p.box(P.cobaltDeep, 0.06, 0.18, 0.034, -0.72 + i * 0.24, 0.38, -D / 2 - 0.01)
  const moonSeg = mobile ? 8 : 12
  p.cyl(P.lacquer, 0.47, 0.47, 0.03, moonSeg, 0, 1.42, -D / 2 - 0.006, 0, -Math.PI / 2)
  p.cyl(P.porcWhite, 0.41, 0.41, 0.03, moonSeg, 0, 1.42, -D / 2 - 0.012, 0, -Math.PI / 2)
  if (!mobile) {
    // 月洞窗内钴蓝冰裂格 + 中央青花雕花菱心
    for (const [ox, hh] of [
      [-0.2, 0.7],
      [0, 0.8],
      [0.2, 0.7],
    ] as const)
      p.box(P.cobaltMid, 0.026, hh, 0.02, ox, 1.42, -D / 2 - 0.046)
    for (const oy of [-0.18, 0.18]) p.box(P.cobaltMid, 0.72, 0.026, 0.02, 0, 1.42 + oy, -D / 2 - 0.046)
    p.box(P.cobaltDeep, 0.12, 0.12, 0.022, 0, 1.42, -D / 2 - 0.05, 0, 0, Math.PI / 4)
  } else {
    p.box(P.cobaltMid, 0.03, 0.78, 0.02, 0, 1.42, -D / 2 - 0.046)
    p.box(P.cobaltMid, 0.78, 0.03, 0.02, 0, 1.42, -D / 2 - 0.046)
  }
  // 左右侧面：对称青花围裙板 + 朱漆木框窗棂暖白窗纸
  for (const sx of [-1, 1]) {
    p.box(P.porcWhite, 0.03, 0.32, D - 0.1, sx * (W / 2 + 0.008), 0.38, 0)
    p.box(P.cobaltMid, 0.034, 0.025, D - 0.1, sx * (W / 2 + 0.01), 0.25, 0)
    p.box(P.cobaltMid, 0.034, 0.025, D - 0.1, sx * (W / 2 + 0.01), 0.51, 0)
    p.box(P.lacquer, 0.03, 0.84, 0.78, sx * (W / 2 + 0.005), 1.42, 0)
    p.box(0xf3e2c0, 0.024, 0.72, 0.66, sx * (W / 2 + 0.018), 1.42, 0)
    if (!mobile) {
      for (const oz of [-0.22, 0, 0.22]) p.box(0x8a5a34, 0.026, 0.72, 0.028, sx * (W / 2 + 0.032), 1.42, oz)
      for (const oy of [-0.2, 0.2]) p.box(0x8a5a34, 0.026, 0.028, 0.66, sx * (W / 2 + 0.032), 1.42 + oy, 0)
    }
  }
  // 重檐青瓦翘角屋顶（凹曲坡面 + 暖白檐底 + 鎏金正脊，paintRoof 真曲面）
  paintRoof(
    p,
    {
      ...hipShape(W + 0.7, D + 0.7, W - 0.2),
      h: 0.5,
      curl: 0.26,
      flare: 0.16,
      thick: 0.2,
      tMax: 0.55,
      rows: 2,
      cols: mobile ? 2 : 4,
    },
    roof,
    0,
    2.48,
    0,
  )
  p.block(P.porcWarm, W + 0.06, 0.24, D + 0.06, 0, 2.68, 0)
  paintRoof(
    p,
    {
      ...hipShape(W + 0.24, D + 0.24, W - 0.5),
      h: 0.46,
      curl: 0.3,
      flare: 0.18,
      thick: 0.22,
      rows: mobile ? 1 : 2,
      cols: mobile ? 2 : 4,
    },
    roof,
    0,
    2.92,
    0,
  )
  p.box(P.goldBright, W - 0.2, 0.1, 0.12, 0, 3.38, 0)
  p.ball(P.goldBright, 0.11, 0, 3.5, 0, 6, 4)
  p.cone(P.gold, 0.05, 0.16, 6, 0, 3.6, 0)
  // 前檐角两盏八角红绢宫灯（桌面全件 / 移动档简芯，走 lit 夜灯桶）
  for (const sx of [-1, 1]) {
    const lx = sx * (W / 2 + 0.12)
    const lz = D / 2 + 0.18
    if (!mobile) l.box(P.gold, 0.02, 0.12, 0.02, lx, 2.22, lz)
    l.cone(P.goldBright, 0.13, 0.07, mobile ? 4 : 8, lx, 2.09, lz)
    l.cyl(P.lanternSilk, 0.11, 0.11, 0.18, mobile ? 4 : 8, lx, 1.91, lz, 0, 0, 0, true)
    if (!mobile) {
      l.cyl(P.gold, 0.04, 0.09, 0.05, 4, lx, 1.86, lz, 0, 0, 0, true)
      l.box(P.lanternSilk, 0.025, 0.1, 0.025, lx, 1.8, lz)
    }
  }
  return {kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.1, hd: D / 2 + 0.3, rot: s.ry, label: MOD_LABEL}
}

/** 圆润粉红拱桥拖鞋（原点 = 鞋底中心，鞋头朝 +z；分段弧底 + 五段拱带 + 珍珠蝶扣，顶点少便于每帧改写）。 */
export function drawRefinedSlipper(k: Kit): void {
  // 弧形鞋底：圆跟 → 收腰足弓 → 圆翘鞋头 + 白釉滚边
  k.box(P.slipperSole, 0.115, 0.03, 0.1, 0, 0.004, -0.12)
  k.box(P.slipperSole, 0.09, 0.028, 0.05, 0, 0.004, -0.175)
  k.box(P.slipperSole, 0.1, 0.028, 0.12, 0, 0.002, -0.02)
  k.box(P.slipperSole, 0.135, 0.03, 0.12, 0, 0.004, 0.09)
  k.box(P.slipperSole, 0.11, 0.028, 0.07, 0, 0.014, 0.175, 0, -0.18, 0)
  k.box(P.porcWhite, 0.145, 0.014, 0.4, 0, -0.012, 0.005)
  // 五段柔和拱起的宽鞋带（柔粉拱桥）
  for (let j = 0; j < 5; j++) {
    const x = -0.064 + j * 0.032
    const y = 0.03 + 0.028 * Math.cos((x / 0.075) * (Math.PI / 2))
    k.box(P.slipperStrap, 0.037, 0.014, 0.075, x, y, 0.1, 0, 0, -(x / 0.075) * 0.85)
  }
  // 中央奶油金珍珠蝴蝶扣
  k.box(P.slipperBow, 0.03, 0.012, 0.022, -0.018, 0.062, 0.1, 0.5)
  k.box(P.slipperBow, 0.03, 0.012, 0.022, 0.018, 0.062, 0.1, -0.5)
  k.box(0xfff6e0, 0.014, 0.014, 0.014, 0, 0.064, 0.1)
}

// ── 5. 运行时无损升级挂载器 ───────────────────────────────────────────────

export interface SwingRuntimeUpgrade {
  /** 向上找园区 root，原地升级伞冠 / 吊椅并挂宝瓶覆层；只成功执行一次。Node 单测无 parent → false 零副作用。 */
  tryAttach(group: THREE.Object3D): boolean
  /** 逐帧：atlas 时间 / 夜景 uniform；phoenix / nezha 皮肤把玩家吊椅实例色瞬切尊享金，离座还原。 */
  update(t: number, night: number, visible: boolean, playerChairIdx: number, skinId: string): void
  /** 完整复原原始 geometry / material / 实例色，移除宝瓶覆层，释放全部新建资源。 */
  dispose(): void
}

/** 星河哪吒轮尊享座色（赤焰金）。 */
const NEZHA_SEAT = 0xff9a3d
/** 鎏金凤凰尊享座色（璀璨帝王赤金）。 */
const PHOENIX_SEAT = 0xffcf40

export function createSwingRuntimeUpgrade(opts: {
  mobile: boolean
  originX: number
  originY: number
  originZ: number
  /** 画亭世界坐标（含地面高与朝向）；桌面据此在宝瓶覆层上挂 0-DC 书法匾额。缺省 = 不挂匾。 */
  kiosk?: {x: number; y: number; z: number; ry: number} | null
}): SwingRuntimeUpgrade {
  const {mobile, originX, originY, originZ, kiosk} = opts
  let atlas: ReturnType<typeof createSwingAtlasMaterials> | null = null
  let crown: THREE.Mesh | null = null
  let chairs: THREE.InstancedMesh | null = null
  let vase: THREE.Mesh | null = null
  let crownGeo: THREE.BufferGeometry | null = null
  let chairGeo: THREE.BufferGeometry | null = null
  let vaseGeo: THREE.BufferGeometry | null = null
  let crownOldGeo: THREE.BufferGeometry | null = null
  let crownOldMat: THREE.Material | THREE.Material[] | null = null
  let chairOldGeo: THREE.BufferGeometry | null = null
  let chairOldMat: THREE.Material | THREE.Material[] | null = null
  let colorSnap: Float32Array | null = null
  let paintedIdx = -1
  let paintedHex = -1
  let attached = false
  let disposed = false
  const tmp = new THREE.Color()

  const tryAttach = (group: THREE.Object3D): boolean => {
    if (attached || disposed || !group.parent) return false
    let root: THREE.Object3D = group
    while (root.parent) root = root.parent
    let c: THREE.Mesh | null = null
    let ch: THREE.InstancedMesh | null = null
    root.traverse(o => {
      if (!c && o.name === 'mld-china-swing-crown' && o instanceof THREE.Mesh) c = o
      if (!ch && o.name === 'mld-china-swing-chairs' && o instanceof THREE.InstancedMesh) ch = o
    })
    if (!c || !ch) return false
    const crownMesh: THREE.Mesh = c
    const chairInst: THREE.InstancedMesh = ch
    const rig = chairInst.parent ?? root.getObjectByName('mld-china-swing')
    if (!rig) return false
    crown = crownMesh
    chairs = chairInst
    crownOldGeo = crownMesh.geometry
    crownOldMat = crownMesh.material
    chairOldGeo = chairInst.geometry
    chairOldMat = chairInst.material
    if (chairInst.instanceColor) {
      colorSnap = (chairInst.instanceColor.array as Float32Array).slice()
      for (let i = 0; i < chairInst.count; i++)
        chairInst.setColorAt(i, tmp.setHex(P.chairGlazes[i % P.chairGlazes.length]))
      chairInst.instanceColor.needsUpdate = true
    }
    atlas = createSwingAtlasMaterials(mobile)
    crownGeo = buildRefinedCrownGeo(mobile)
    chairGeo = buildRefinedChairGeo(mobile)
    const kioskLocal = kiosk ? {x: kiosk.x - originX, z: kiosk.z - originZ, ry: kiosk.ry, y: kiosk.y - originY} : null
    vaseGeo = buildColumnAndDeckGeo(mobile, kioskLocal)
    crownMesh.geometry = crownGeo
    crownMesh.material = atlas.crownMat
    crownMesh.frustumCulled = false
    chairInst.geometry = chairGeo
    chairInst.material = atlas.chairMat
    vase = new THREE.Mesh(vaseGeo, atlas.columnMat)
    vase.name = 'mld-china-swing-vase'
    if (rig === root) vase.position.set(originX, originY, originZ)
    vase.castShadow = !mobile
    vase.matrixAutoUpdate = false
    vase.updateMatrix()
    rig.add(vase)
    attached = true
    return true
  }

  const update = (t: number, night: number, _visible: boolean, playerChairIdx: number, skinId: string): void => {
    if (!attached || !atlas) return
    atlas.update(t, night)
    // 12-09 主体不消失：塔柱与平台挂在常画的设施动态件下，不再按距离藏（否则远看只剩悬空的顶冠和吊椅）
    if (vase) vase.visible = true
    if (!chairs?.instanceColor || !colorSnap) return
    const n = chairs.count
    const hex = skinId === 'phoenix' ? PHOENIX_SEAT : skinId === 'nezha' ? NEZHA_SEAT : -1
    const idx = hex >= 0 && playerChairIdx >= 0 && playerChairIdx < n ? playerChairIdx : -1
    if (idx === paintedIdx && hex === paintedHex) return
    if (paintedIdx >= 0 && paintedIdx < n) {
      tmp.setHex(P.chairGlazes[paintedIdx % P.chairGlazes.length])
      chairs.setColorAt(paintedIdx, tmp)
    }
    if (idx >= 0) chairs.setColorAt(idx, tmp.set(hex))
    chairs.instanceColor.needsUpdate = true
    paintedIdx = idx
    paintedHex = hex
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    if (attached && crown && chairs) {
      if (crownOldGeo) crown.geometry = crownOldGeo
      if (crownOldMat) crown.material = crownOldMat
      if (chairOldGeo) chairs.geometry = chairOldGeo
      if (chairOldMat) chairs.material = chairOldMat
      if (colorSnap && chairs.instanceColor) {
        ;(chairs.instanceColor.array as Float32Array).set(colorSnap)
        chairs.instanceColor.needsUpdate = true
      }
      vase?.removeFromParent()
    }
    crownGeo?.dispose()
    chairGeo?.dispose()
    vaseGeo?.dispose()
    atlas?.dispose()
    atlas = null
    crown = null
    chairs = null
    vase = null
    crownGeo = null
    chairGeo = null
    vaseGeo = null
    crownOldGeo = null
    crownOldMat = null
    chairOldGeo = null
    chairOldMat = null
    colorSnap = null
    attached = false
    paintedIdx = -1
    paintedHex = -1
  }

  return {tryAttach, update, dispose}
}
