/**
 * 惊声尖叫 · 旗舰精雕外覆与实时顶点动画（dream.scream rig-mesh）。
 *
 * 与 lands/dream/rides.ts screamSwing 同一局部系（rigBase = site + groundHeight，朝向 flow.stationBox.rot，
 * 枢轴 (0, 16, -3)，摆长 14.5，座环半径 3.6）：双 A 架象牙烤漆套管 + 黄铜法兰、钟表发条轴承鼓、
 * 马戏金框招牌、悬链线糖果天幕、双反相机照相屋、水晶水银尖叫巨塔、液压升降月台、
 * 浑天仪配重冠 + 波浪金裙 + 12 芒太阳花星盘、24 颗座环追光钻灯、6 颗桂花金星环。
 *
 * 全部合批：桌面 = 静态 cutout + night 两个网格；移动 = 唯一 cutout 网格（灯件 lampKit(sb, true) 标记，
 * lightLamps 换夜灯变体）。动态件（月台 / 摆臂外覆 / 浑天仪 / 液柱 / 星风车 / 星环 / 追光钻灯）
 * 全部落在各网格末尾顶点区段，update() 逐帧改写 position/normal，0 额外 DC。
 * boundingSphere 扩到枢轴半径 24 m，罩住整台摆锤包络，防高空视锥误剔除。
 */
import * as THREE from 'three'
import { MLD_SITES, type MldObstacle } from '../../../contract.ts'
import { Bucket, Kit, T, mul, triangleCount } from '../../../kit.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import type { ModCtx } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { MOD_LABEL, rectAt, type ScreamLayout, type XZ } from './layout.ts'
import { STAR_ANGLES, type SkyStar } from './gameplay.ts'

/** 梦幻世界低饱和晴朗马卡龙童话色板（严禁赛博霓虹）。 */
export const SCREAM_PALETTE = {
  ivory: 0xf7f0e4,
  cream: 0xf6ecd8,
  brass: 0xd9a53f,
  brassDeep: 0x9c6d24,
  teal: 0x1e8c93,
  coral: 0xd8463c,
  rose: 0xf28db2,
  sky: 0x6ec6f0,
  lemon: 0xf6dc7a,
  mint: 0x8fd8b8,
  ink: 0x26324d,
  glass: 0xd8eef8,
  ruby: 0xd93232,
  bulbWarm: 0xffe4a0,
  bulbRose: 0xffb8d4,
  bulbGold: 0xffcf5c,
  bulbGreen: 0x6ce8b0,
} as const
const P = SCREAM_PALETTE

const H = 16.0
const AL = 14.5
const DR = 3.6
const Z0 = -3
const POST_H = 3.2
const PLAT_UP = 0.90
const PLAT_DOWN = 0.06
const BAR_Y0 = 0.55
const BAR_H = 2.0
const MILL_Y = 2.95

const UP = new THREE.Vector3(0, 1, 0)
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

export interface ScreamMeshRig {
  readonly group: THREE.Group
  readonly ownObstacles: readonly MldObstacle[]
  readonly triCount: number
  readonly dcCount: number
  readonly rigWorld: { readonly pivot: THREE.Vector3; readonly origin: THREE.Vector3; readonly ry: number }
  readonly photoPos: THREE.Vector3 | null
  readonly meterPos: THREE.Vector3 | null
  update(opts: {
    t: number
    swing: number
    spin: number
    drop01: number
    meterLevel: number
    starSpin: number
    starPulse: number
    riding: boolean
    fever: boolean
    stars: readonly SkyStar[]
    outDiscLeft: THREE.Vector3
    outDiscRight: THREE.Vector3
    outDiscCenter: THREE.Vector3
    outDiscNormal: THREE.Vector3
  }): void
  dispose(): void
}

// ── 自定义几何小工具（非索引 + 顶点色，Bucket 合批时与部件色相乘） ─────────────

function tri(
  pos: number[], nor: number[], col: number[],
  a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color,
): void {
  const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize()
  for (const p of [a, b, c]) {
    pos.push(p.x, p.y, p.z)
    nor.push(n.x, n.y, n.z)
    col.push(color.r, color.g, color.b)
  }
}

function geoOf(pos: number[], nor: number[], col: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

/** 两点之间的椭圆截面圆柱套管（rx / rz 为两半轴，open = 无盖；len > 0 = 从 a 沿轴向只画 len 长的箍）。 */
function tube(k: Kit, c: number, a: THREE.Vector3, b: THREE.Vector3, rx: number, rz: number, seg: number, open = false, len = 0): void {
  const d = new THREE.Vector3().subVectors(b, a)
  const full = d.length()
  const q = new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize())
  const h = len > 0 ? len : full
  const mid = len > 0 ? a.clone() : a.clone().add(b).multiplyScalar(0.5)
  const m = new THREE.Matrix4().compose(mid, q, V(rx, h, rz))
  const g = new THREE.CylinderGeometry(1, 1, 1, seg, 1, open).translate(0, len > 0 ? 0.5 : 0, 0)
  k.bucket.add(g, mul(k.m, m), c, k.phase, true, k.pat)
}

/** 悬链线垂坠系数：边 0、心 1。 */
const droop = (u: number) => (Math.cosh(1.2) - Math.cosh((u - 0.5) * 2.4)) / (Math.cosh(1.2) - 1)

/** 双曲面垂坠糖果条纹天幕（世界坐标，四角 a b c d 顺时针）+ 波浪底边裙摆。 */
function sailGeo(corners: readonly XZ[], yTop: number, nu: number, nv: number, sagU: number, sagV: number): THREE.BufferGeometry {
  const [a, b, c, d] = corners
  const pt = (u: number, v: number) => {
    const x = a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v + (a[0] - b[0] + c[0] - d[0]) * u * v
    const z = a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v + (a[1] - b[1] + c[1] - d[1]) * u * v
    return V(x, yTop - sagU * droop(u) - sagV * droop(v), z)
  }
  const pos: number[] = [], nor: number[] = [], col: number[] = []
  const cRose = new THREE.Color(P.rose), cCream = new THREE.Color(P.cream)
  const cCoral = new THREE.Color(P.coral), cLemon = new THREE.Color(P.lemon)
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const u0 = i / nu, u1 = (i + 1) / nu, v0 = j / nv, v1 = (j + 1) / nv
      const cc = Math.floor(((u0 + u1) / 2) * 6) % 2 === 0 ? cRose : cCream
      tri(pos, nor, col, pt(u0, v0), pt(u0, v1), pt(u1, v1), cc)
      tri(pos, nor, col, pt(u0, v0), pt(u1, v1), pt(u1, v0), cc)
    }
  }
  for (const v of [0, 1]) {
    for (let i = 0; i < nu; i++) {
      const u0 = i / nu, u1 = (i + 1) / nu
      const p0 = pt(u0, v), p1 = pt(u1, v)
      const q0 = p0.clone(); q0.y -= 0.22 + 0.08 * (0.5 + 0.5 * Math.sin(u0 * Math.PI * 7))
      const q1 = p1.clone(); q1.y -= 0.22 + 0.08 * (0.5 + 0.5 * Math.sin(u1 * Math.PI * 7))
      const cc = i % 2 === 0 ? cCoral : cLemon
      tri(pos, nor, col, p0, q0, q1, cc)
      tri(pos, nor, col, p0, q1, p1, cc)
    }
  }
  return geoOf(pos, nor, col)
}

/** 拐杖糖螺旋绶带（世界坐标，绕柱一条）。 */
function helixGeo(x: number, y0: number, z: number, h: number, r: number, turns: number, seg: number, off: number, w: number): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = []
  const cc = new THREE.Color(0xffffff)
  const pt = (t: number, dy: number) => {
    const a = off + t * turns * Math.PI * 2
    return V(x + Math.cos(a) * r, y0 + t * h + dy, z + Math.sin(a) * r)
  }
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg, t1 = (i + 1) / seg
    tri(pos, nor, col, pt(t0, 0), pt(t1, 0), pt(t1, w), cc)
    tri(pos, nor, col, pt(t0, 0), pt(t1, w), pt(t0, w), cc)
  }
  return geoOf(pos, nor, col)
}

/** 波浪金属裙边（枢轴局部，绕座环外缘 R = 3.74，底边正弦波）。 */
function skirtGeo(seg: number): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = []
  const cA = new THREE.Color(P.brass), cB = new THREE.Color(P.brassDeep)
  const R = DR + 0.14
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2
    const top = -AL + 0.43
    const b0 = -AL - 0.44 + 0.04 * Math.sin(a0 * 6)
    const b1 = -AL - 0.44 + 0.04 * Math.sin(a1 * 6)
    const p0 = V(Math.sin(a0) * R, top, Math.cos(a0) * R)
    const p1 = V(Math.sin(a1) * R, top, Math.cos(a1) * R)
    const q0 = V(Math.sin(a0) * R, b0, Math.cos(a0) * R)
    const q1 = V(Math.sin(a1) * R, b1, Math.cos(a1) * R)
    const cc = i % 2 === 0 ? cA : cB
    tri(pos, nor, col, p0, q0, q1, cc)
    tri(pos, nor, col, p0, q1, p1, cc)
  }
  return geoOf(pos, nor, col)
}

/** N 芒彩绘星盘（扇形三角，法线朝 -Y，地面仰视）。 */
function starFanGeo(points: number, rOut: number, rIn: number, y: number, colors: readonly number[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = []
  const n = points * 2
  const cs = colors.map(c => new THREE.Color(c))
  const center = V(0, y, 0)
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2
    const r0 = i % 2 === 0 ? rOut : rIn
    const r1 = i % 2 === 0 ? rIn : rOut
    tri(pos, nor, col, center, V(Math.sin(a1) * r1, y, Math.cos(a1) * r1), V(Math.sin(a0) * r0, y, Math.cos(a0) * r0), cs[i % cs.length])
  }
  return geoOf(pos, nor, col)
}

/** 马戏波浪尖顶（红白交替锥面，世界坐标局部原点 = 檐口中心）。 */
function tentGeo(r: number, h: number, lobes = 12): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = []
  const cA = new THREE.Color(P.coral), cB = new THREE.Color(P.ivory)
  const apex = V(0, h, 0)
  for (let i = 0; i < lobes; i++) {
    const a0 = (i / lobes) * Math.PI * 2, a1 = ((i + 1) / lobes) * Math.PI * 2
    const amid = (a0 + a1) / 2
    const p0 = V(Math.sin(a0) * r, 0, Math.cos(a0) * r)
    const p1 = V(Math.sin(a1) * r, 0, Math.cos(a1) * r)
    const pm = V(Math.sin(amid) * r * 1.06, -0.09, Math.cos(amid) * r * 1.06)
    const cc = i % 2 === 0 ? cA : cB
    tri(pos, nor, col, p0, pm, apex, cc)
    tri(pos, nor, col, pm, p1, apex, cc)
  }
  return geoOf(pos, nor, col)
}

/** 双层夹心法式马卡龙雕塑（底层饼壳 + 瓷白奶油夹心 + 顶层圆顶饼壳，分段上色，局部原点 = 底心）。 */
function macaronGeo(seg: number, shellHex: number, mobile: boolean): THREE.BufferGeometry {
  const rings: readonly (readonly [number, number, number])[] = mobile
    ? [
        [0.01, 0.0, shellHex],
        [0.45, 0.06, shellHex],
        [0.46, 0.22, shellHex],
        [0.49, 0.3, P.ivory],
        [0.46, 0.38, shellHex],
        [0.45, 0.54, shellHex],
        [0.01, 0.64, shellHex],
      ]
    : [
        [0.01, 0.0, shellHex],
        [0.42, 0.03, shellHex],
        [0.48, 0.13, shellHex],
        [0.44, 0.23, shellHex],
        [0.49, 0.31, P.ivory],
        [0.44, 0.39, shellHex],
        [0.48, 0.5, shellHex],
        [0.34, 0.6, shellHex],
        [0.01, 0.66, shellHex],
      ]
  const pos: number[] = [], nor: number[] = [], col: number[] = []
  for (let k = 0; k < rings.length - 1; k++) {
    const [r0, y0, c0] = rings[k]
    const [r1, y1, c1] = rings[k + 1]
    const cc = new THREE.Color(c0 === P.ivory || c1 === P.ivory ? P.ivory : shellHex)
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2
      const p00 = V(Math.sin(a0) * r0, y0, Math.cos(a0) * r0)
      const p10 = V(Math.sin(a1) * r0, y0, Math.cos(a1) * r0)
      const p01 = V(Math.sin(a0) * r1, y1, Math.cos(a0) * r1)
      const p11 = V(Math.sin(a1) * r1, y1, Math.cos(a1) * r1)
      tri(pos, nor, col, p00, p10, p11, cc)
      tri(pos, nor, col, p00, p11, p01, cc)
    }
  }
  return geoOf(pos, nor, col)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 动态顶点区段 ─────────────────────────────────────────────────────────────

type DynKind = 'arm' | 'armillary' | 'chase' | 'platform' | 'platformLamp' | 'bar' | 'mill' | 'star'
interface Seg { bucket: Bucket; kind: DynKind; v0: number; v1: number; idx: number }
interface ResolvedSeg {
  kind: DynKind
  idx: number
  v0: number
  v1: number
  geo: THREE.BufferGeometry
  attrP: THREE.BufferAttribute
  attrN: THREE.BufferAttribute
  baseP: Float32Array
  baseN: Float32Array
}

export function buildScreamRigMesh(ctx: ModCtx, layout: ScreamLayout): ScreamMeshRig {
  const mobile = ctx.tier !== 'desktop'
  const s = MLD_SITES.screamSwing
  const ry = flow.stationBox?.rot ?? 5.8905
  const gy = groundHeight(s.x, s.z)
  const base = T(s.x, gy, s.z, ry)
  const rest = mul(base, T(0, H, Z0))
  const restInv = rest.clone().invert()
  const baseRot = new THREE.Matrix4().extractRotation(base)
  const baseRotInv = baseRot.clone().invert()
  const pivotWorld = V(0, H, Z0).applyMatrix4(base)

  const sb = new Bucket(mobile ? { bulbSeg: [4, 3] } : {})
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb, base)
  const wk = new Kit(sb)
  const lit = lampKit(lb, mobile)
  const segs: Seg[] = []
  const own: MldObstacle[] = []

  const armK = k.at(0, H, Z0)

  // ── 1. 双 A 字架精雕外覆（全包 0.9m 紫方梁与 y=7/12 横梁，零露紫，顶内净空 4.33m > 4.30m）──
  const legPt = (sx: number, e: number, y: number) => {
    const u = y / H
    return V(sx * (8.5 - 8.1 * u), y, Z0 + e * (6.6 - 1.6 * u))
  }
  const legSeg = mobile ? 8 : 12
  for (const e of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const a = legPt(sx, e, 0)
      const b = legPt(sx, e, H)
      tube(k, P.ivory, a, b, 0.76, 0.67, legSeg)
      const nF = mobile ? 2 : 4
      for (let i = 0; i < nF; i++) {
        const t = 0.14 + (i / Math.max(1, nF - 1)) * 0.62
        const p = a.clone().lerp(b, t)
        const rr = 0.81 - 0.015 * i
        tube(k, i % 2 === 0 ? P.brass : P.brassDeep, p, b, rr, 0.7, legSeg, true, 0.14)
      }
      // 八角糖果瓷砖铆钉基座 + 桌面档暖金地灯环（照亮夜场广场）
      const fx = sx * 8.5, fz = Z0 + e * 6.6
      k.cyl(P.cream, 1.35, 1.12, 0.42, 8, fx, 0, fz)
      k.cyl(P.teal, 1.2, 1.2, 0.1, 8, fx, 0.42, fz, 0, 0, 0, true)
      if (!mobile) {
        k.cyl(P.brass, 1.14, 1.14, 0.07, 8, fx, 0.52, fz, 0, 0, 0, true)
        const lkBase = new Kit(lb, base)
        for (let bIdx = 0; bIdx < 4; bIdx++) {
          const ba = (bIdx / 4) * Math.PI * 2 + Math.PI / 4
          lkBase.phase = bIdx / 4
          lkBase.ball(P.bulbWarm, 0.11, fx + Math.sin(ba) * 1.28, 0.46, fz + Math.cos(ba) * 1.28, 5, 3)
        }
        lkBase.phase = 0
      }
    }
    // 包覆底模 y=7（双档）与 y=12（桌面档）紫色横梁（0.58×0.56 象牙烤漆横梁，零遮招牌面）
    for (const [cy, deskOnly] of [[7, false], [12, true]] as const) {
      if (deskOnly && mobile) continue
      const u = cy / H
      const halfX = 8.5 * (1 - u)
      const cz = Z0 + e * (6.6 - 1.6 * u)
      k.box(P.ivory, halfX * 2 + 0.1, 0.58, 0.56, 0, cy, cz)
      if (!mobile) {
        for (const sx of [-0.65, 0.65]) k.box(P.brass, 0.24, 0.62, 0.6, sx * halfX, cy, cz)
      }
    }
    // 双 A 腿间 Art-Deco 暖金/象牙交叉斜拉桁架（与米金主架色系统一）
    const nX = mobile ? 1 : 4
    for (let i = 0; i < nX; i++) {
      const y0 = 3.8 + i * (9.2 / nX)
      const y1 = y0 + 9.2 / nX
      const c = i % 2 === 0 ? P.brass : P.ivory
      k.beam(c, legPt(-1, e, y0), legPt(1, e, y1), 0.1)
      k.beam(c, legPt(1, e, y0), legPt(-1, e, y1), 0.1)
    }
    // 夜间主 A 架暖香槟金轮廓追光灯珠（告别夜场死黑轮廓，零赛博紫蓝）
    {
      const lk = new Kit(lb, base)
      lk.pat = mobile ? lit.pat : 0
      const nLegLamp = mobile ? 2 : 5
      for (const sx of [-1, 1]) {
        const a = legPt(sx, e, 1.5)
        const b = legPt(sx, e, H - 1.2)
        for (let i = 0; i < nLegLamp; i++) {
          const u = i / Math.max(1, nLegLamp - 1)
          const p = a.clone().lerp(b, u)
          lk.phase = u
          const ox = sx * 0.62
          const oz = e * 0.54
          if (mobile) lk.box(P.bulbGold, 0.22, 0.22, 0.22, p.x + ox, p.y, p.z + oz)
          else lk.ball(i % 2 === 0 ? P.bulbGold : P.bulbWarm, 0.16, p.x + ox, p.y, p.z + oz, 5, 3)
        }
      }
      lk.phase = 0
    }
    // 复古钟表发条轴承鼓（横置圆筒，包住原黄方盒）
    const zt = Z0 + e * 5.0
    const drum = k.at(0, H, zt, 0, Math.PI / 2)
    drum.cyl(P.ivory, 1.28, 1.28, 2.4, mobile ? 8 : 12, 0, -1.2, 0)
    drum.cyl(P.coral, 1.32, 1.32, 0.12, mobile ? 8 : 12, 0, -1.2, 0, 0, 0, 0, true)
    drum.cyl(P.coral, 1.32, 1.32, 0.12, mobile ? 8 : 12, 0, 1.08, 0, 0, 0, 0, true)
    const nTeeth = mobile ? 0 : 8
    for (let i = 0; i < nTeeth; i++) {
      const a = (i / nTeeth) * Math.PI * 2
      k.box(P.brass, 0.26, 0.2, 0.1, Math.sin(a) * 0.95, H + Math.cos(a) * 0.95, zt + e * 1.24, 0, 0, -a)
    }
    if (!mobile) k.ball(P.brassDeep, 0.3, 0, H, zt + e * 1.26, 8, 5)
    // 顶部对称双翼星冠 + 宝顶球（前机匣侧抬升至机匣顶上方，零穿模）
    const crownBaseY = e > 0 ? H + 1.77 : H + 1.28
    for (const wx of [-0.9, 0.9]) {
      const st = k.at(wx, crownBaseY + 0.34, zt)
      const nBlade = mobile ? 2 : 3
      for (let i = 0; i < nBlade; i++) st.box(P.lemon, 0.52, 0.1, 0.06, 0, 0, 0, 0, 0, (i / nBlade) * Math.PI)
      st.ball(P.brass, 0.09, 0, 0, 0.04, mobile ? 5 : 6, mobile ? 3 : 4)
    }
    k.cone(P.brass, 0.1, 0.5, 6, 0, crownBaseY, zt)
    k.ball(P.brass, 0.17, 0, crownBaseY + 0.58, zt, mobile ? 6 : 8, mobile ? 4 : 5)
  }
  // 中央轴脊套管（包住原黑灰长盒）+ 顶部机匣
  tube(k, P.ivory, V(0, H, Z0 - 5.3), V(0, H, Z0 + 5.3), 0.72, 0.72, mobile ? 8 : 10)
  for (const e of [-1, 1]) tube(k, P.brass, V(0, H, Z0 + e * 3.4), V(0, H, Z0 + e * 5.2), 0.76, 0.76, mobile ? 8 : 10, true, 0.16)
  k.box(P.cream, 1.5, 1.3, 1.7, 0, H + 1.1, Z0 + 5.0)
  k.box(P.brass, 1.54, 0.1, 1.74, 0, H + 1.72, Z0 + 5.0)

  // 前 A 字架招牌：背板覆藏紫框 + 马戏金框 + 涡卷耳翼（内收避腿）+ 皇冠灯楣（不遮文字区）
  const zs = Z0 + 6.6 + (5.0 - 6.6) * (7.6 / H) + 0.35
  k.box(P.ink, 6.72, 2.02, 0.19, 0, 7.6, zs - 0.105)
  k.box(P.brass, 7.1, 0.18, 0.22, 0, 8.64, zs - 0.1)
  k.box(P.brass, 7.1, 0.18, 0.22, 0, 6.56, zs - 0.1)
  k.box(P.brass, 0.18, 2.26, 0.22, -3.46, 7.6, zs - 0.1)
  k.box(P.brass, 0.18, 2.26, 0.22, 3.46, 7.6, zs - 0.1)
  if (!mobile) {
    for (const e of [-1, 1]) k.geo(P.brass, new THREE.TorusGeometry(0.2, 0.06, 5, 8), e * 3.58, 7.6, zs - 0.1)
    k.box(P.brassDeep, 7.0, 0.12, 0.18, 0, 8.82, zs - 0.1)
  }
  {
    const lk = new Kit(lb, base)
    lk.pat = mobile ? lit.pat : 0
    for (let i = 0; i < 9; i++) {
      lk.phase = i / 9
      lk.ball(P.bulbGold, 0.09, -3.2 + i * 0.8, 8.95, zs, 5, 3)
    }
    lk.phase = 0
  }

  // 前后上客台整块奶油象牙石材外覆（彻底遮去底模老灰紫侧面）+ 珊瑚礼宾压边 + 黄铜阶梯条 + 操控亭红白马戏顶冠
  for (const e of [-1, 1]) {
    const zc = Z0 + e * 5.5
    k.box(P.cream, 9.68, 0.915, 2.28, 0, 0.4575, zc)
    if (!mobile) k.box(P.ink, 9.72, 0.18, 2.32, 0, 0.09, zc)
    k.box(P.coral, 9.7, 0.05, 0.14, 0, 0.92, zc - 1.07)
    k.box(P.coral, 9.7, 0.05, 0.14, 0, 0.92, zc + 1.07)
    const gaps = e > 0 ? [-3.8, 2.6] : [0]
    for (const g of gaps) {
      const nS = mobile ? 1 : 3
      for (let i = 0; i < nS; i++) k.box(P.brass, 1.44, 0.025, 0.08, g, 0.3 * (i + 1) + 0.01, Z0 + e * (7.2 - i * 0.3))
    }
  }
  // 覆罩前台操控亭灰紫墙体与紫色四坡尖顶，统一为奶油象牙石材墙 + 黄铜檐口 + 红白马戏穹顶（保留正面亮窗）
  {
    const bp = k.at(-1.4, 0.9, Z0 + 5.6, Math.PI)
    bp.block(P.cream, 1.88, 2.32, 1.54, 0, 0.24, -0.05)
    bp.box(P.brass, 2.02, 0.15, 1.82, 0, 2.53, 0)
    if (mobile) {
      bp.cone(P.coral, 1.76, 1.0, 4, 0, 2.52, 0, Math.PI / 4)
    } else {
      bp.geo(0xffffff, tentGeo(1.76, 1.04, 12), 0, 2.52, 0)
      bp.ball(P.brass, 0.14, 0, 3.62, 0, 6, 4)
      // 前台上客台沿暖金地脚串灯（夜场照亮整片上客台与广场前景）
      const lkDeck = new Kit(lb, base)
      for (let i = 0; i < 7; i++) {
        lkDeck.phase = i / 7
        lkDeck.ball(P.bulbWarm, 0.09, -4.2 + i * 1.4, 0.98, Z0 + 6.56, 5, 3)
      }
      lkDeck.phase = 0
    }
  }

  // ── 2. 排队区：悬链线天幕 + 拐杖糖双螺旋柱 + 马卡龙软糖墩 ──────────────────
  if (layout.maze) {
    const m = layout.maze
    for (const p of layout.posts) {
      if (!p) continue
      const [x, z] = p
      const y = groundHeight(x, z)
      wk.cyl(P.ivory, 0.11, 0.1, POST_H + 0.2, 6, x, y, z)
      wk.cyl(P.cream, 0.24, 0.2, 0.16, mobile ? 6 : 8, x, y, z)
      wk.geo(P.coral, helixGeo(x, y + 0.15, z, POST_H - 0.1, 0.13, 3.5, mobile ? 6 : 14, 0, 0.07))
      if (!mobile) wk.geo(P.brass, helixGeo(x, y + 0.15, z, POST_H - 0.1, 0.13, 3.5, 14, Math.PI, 0.07))
      wk.ball(P.brass, 0.13, x, y + POST_H + 0.28, z, mobile ? 6 : 8, mobile ? 4 : 5)
      own.push({ kind: 'circle', x, z, r: 0.14, label: MOD_LABEL })
    }
    const yTop = groundHeight(...rectAt(m, m.depth / 2, m.width / 2)) + POST_H
    const nu = mobile ? 4 : 12, nv = mobile ? 2 : 6
    for (const [s0, s1] of [[0, m.depth / 2], [m.depth / 2, m.depth]] as const) {
      const corners = [rectAt(m, s0 + 0.15, -0.2), rectAt(m, s1 - 0.15, -0.2), rectAt(m, s1 - 0.15, m.width + 0.2), rectAt(m, s0 + 0.15, m.width + 0.2)]
      wk.geo(0xffffff, sailGeo(corners, yTop, nu, nv, 0.55, 0.35))
      // 天幕下两排马戏灯泡串
      const nB = mobile ? 3 : 5
      const lk = new Kit(lb)
      lk.pat = mobile ? lit.pat : 0
      for (const [row, vv] of [[0, 0.3], [1, 0.7]] as const) {
        for (let i = 0; i < nB; i++) {
          const u = (i + 0.5) / nB
          const [bx, bz] = rectAt(m, s0 + 0.15 + (s1 - s0 - 0.3) * u, vv * m.width)
          lk.phase = u + row * 0.5
          if (mobile) lk.box(row === 0 ? P.bulbWarm : P.bulbRose, 0.12, 0.12, 0.12, bx, yTop - 0.55 * droop(u) - 0.35 * droop(vv) - 0.14, bz)
          else lk.ball(row === 0 ? P.bulbWarm : P.bulbRose, 0.08, bx, yTop - 0.55 * droop(u) - 0.35 * droop(vv) - 0.14, bz, 5, 3)
        }
      }
      lk.phase = 0
    }
  }
  const DROP_C = [P.rose, P.mint, P.lemon, P.sky]
  layout.drops.forEach((p, i) => {
    const [x, z] = p
    const y = groundHeight(x, z)
    const d = wk.at(x, y, z)
    d.geo(0xffffff, macaronGeo(mobile ? 6 : 10, DROP_C[i % DROP_C.length], mobile))
    if (!mobile) {
      d.geo(P.cream, new THREE.TorusGeometry(0.12, 0.05, 4, 8), 0, 0.68, 0, 0, Math.PI / 2)
      d.ball(P.coral, 0.07, 0, 0.75, 0, 5, 3)
    } else d.ball(P.coral, 0.06, 0, 0.68, 0, 4, 3)
    own.push({ kind: 'circle', x, z, r: 0.45, label: MOD_LABEL })
  })

  // ── 3. 出口复古双反相机照相屋 ─────────────────────────────────────────────
  let photoPos: THREE.Vector3 | null = null
  if (layout.photo) {
    const [x, z] = layout.photo.at
    const y = groundHeight(x, z)
    photoPos = V(x, y, z)
    const p = wk.at(x, y, z, layout.photo.ry)
    const pl = new Kit(lb, T(x, y, z, layout.photo.ry))
    pl.pat = mobile ? lit.pat : 0
    p.block(P.mint, 2.1, 0.12, 1.7, 0, 0, 0)
    p.block(P.cream, 1.8, 1.0, 0.5, 0, 0.12, 0.5)
    p.box(P.teal, 1.8, 0.12, 0.02, 0, 0.5, 0.76)
    if (!mobile) p.box(P.teal, 1.8, 0.12, 0.02, 0, 0.8, 0.76)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      p.cyl(P.ivory, 0.07, 0.07, 2.2, 6, sx * 0.85, 0.12, sz * 0.65)
      p.cyl(P.brass, 0.09, 0.09, 0.06, 6, sx * 0.85, 2.26, sz * 0.65, 0, 0, 0, true)
    }
    p.geo(0xffffff, tentGeo(1.35, 1.0, mobile ? 8 : 12), 0, 2.32, 0)
    p.ball(P.brass, 0.14, 0, 3.4, 0, mobile ? 6 : 8, mobile ? 4 : 5)
    // 立体复古双反胶片相机雕塑
    const cam = p.at(0, 3.42, 0)
    cam.box(P.ivory, 0.56, 0.72, 0.32, 0, 0.36, 0)
    cam.box(P.ink, 0.58, 0.1, 0.34, 0, 0.72, 0)
    for (const ly of [0.52, 0.24]) {
      cam.cyl(P.brass, 0.16, 0.16, 0.07, mobile ? 6 : 10, 0, ly, 0.16, 0, Math.PI / 2)
      if (!mobile) {
        cam.cyl(P.ink, 0.115, 0.115, 0.05, 8, 0, ly, 0.2, 0, Math.PI / 2)
        cam.cyl(P.glass, 0.07, 0.07, 0.03, 6, 0, ly, 0.23, 0, Math.PI / 2)
      }
    }
    for (const sx of [-1, 1]) cam.cyl(P.brass, 0.09, 0.09, 0.06, mobile ? 6 : 8, sx * 0.32, 0.66, 0, 0, 0, Math.PI / 2)
    cam.ball(P.glass, 0.16, 0, 0.92, 0, mobile ? 6 : 8, mobile ? 4 : 5, 0.55)
    pl.ball(P.bulbWarm, 0.07, 0, 3.42 + 0.92, 0.1, 5, 3)
    // 柜台后背发光麻绳照片墙：5 张微倾拍立得
    p.beam(P.ink, V(-0.8, 1.9, -0.62), V(0.8, 1.86, -0.62), 0.02)
    const PIC_C = [P.sky, P.rose, P.lemon, P.mint, P.coral]
    for (let i = 0; i < 5; i++) {
      const px = -0.64 + i * 0.32
      const tilt = (i % 2 === 0 ? 1 : -1) * 0.06
      p.box(P.cream, 0.24, 0.3, 0.02, px, 1.68, -0.6, 0, 0, tilt)
      p.plane(PIC_C[i], 0.18, 0.2, px, 1.7, -0.585, 0, 0)
      pl.phase = i / 5
      pl.ball(P.bulbWarm, 0.045, px, 1.92, -0.58, 5, 3)
    }
    pl.phase = 0
    own.push({ kind: 'circle', x, z, r: 1.0, label: MOD_LABEL })
  }

  // ── 4. 出口水晶水银星芒尖叫巨塔（静态部分） ────────────────────────────────
  let meterPos: THREE.Vector3 | null = null
  const meter = layout.meter
  const mx = meter?.at[0] ?? 0
  const mz = meter?.at[1] ?? 0
  const my = meter ? groundHeight(mx, mz) : 0
  const mry = meter?.ry ?? 0
  if (meter) {
    meterPos = V(mx, my, mz)
    const p = wk.at(mx, my, mz, mry)
    p.cyl(P.coral, 0.52, 0.44, 0.18, 8, 0, 0, 0)
    p.cyl(P.brass, 0.42, 0.36, 0.14, 8, 0, 0.18, 0)
    p.ball(P.ruby, 0.22, 0, BAR_Y0, 0, mobile ? 6 : 10, mobile ? 4 : 7)
    p.cyl(P.glass, 0.15, 0.15, BAR_H + 0.3, mobile ? 8 : 10, 0, BAR_Y0, 0, 0, 0, 0, true)
    const nRings = mobile ? 3 : 5
    for (let i = 1; i <= nRings; i++) p.cyl(P.brass, 0.18, 0.18, 0.05, mobile ? 6 : 10, 0, BAR_Y0 + (BAR_H * i) / (nRings + 0.5), 0, 0, 0, 0, true)
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5
      p.cyl(P.brass, 0.03, 0.03, 1.0, mobile ? 4 : 6, Math.sin(a) * 0.36, 0.3, Math.cos(a) * 0.36)
      p.ball(P.brass, 0.05, Math.sin(a) * 0.36, 1.32, Math.cos(a) * 0.36, 4, 3)
    }
    if (!mobile) for (let i = 1; i <= 4; i++) p.box(P.ink, 0.12, 0.03, 0.02, 0.2, BAR_Y0 + (BAR_H * i) / 4.4, 0.14)
    own.push({ kind: 'circle', x: mx, z: mz, r: 0.45, label: MOD_LABEL })
  }

  // ── 5. 动态区段（各网格末尾，逐帧改写） ────────────────────────────────────
  // 液压升降月台（摆动通道正下方，PLAT_UP=0.90 严格低于红盘底 1.00 与金裙底 1.02）
  const pv0 = vcount(sb)
  const platSeg = mobile ? 8 : 24
  k.cyl(P.ivory, 3.95, 3.95, 0.12, platSeg, 0, PLAT_UP - 0.12, Z0)
  k.cyl(P.brass, 3.97, 3.97, 0.14, platSeg, 0, PLAT_UP - 0.14, Z0, 0, 0, 0, true)
  k.cyl(P.teal, 2.6, 2.6, 0.02, platSeg, 0, PLAT_UP, Z0, 0, 0, 0, true)
  k.geo(0xffffff, starFanGeo(mobile ? 6 : 8, 2.9, 1.4, 0, [P.teal, P.sky]), 0, PLAT_UP + 0.012, Z0)
  segs.push({ bucket: sb, kind: 'platform', v0: pv0, v1: vcount(sb), idx: 0 })
  {
    const plv0 = vcount(lb)
    const lk = new Kit(lb, base)
    lk.pat = mobile ? lit.pat : 0
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      lk.phase = i / 8
      if (mobile) lk.box(P.bulbGreen, 0.09, 0.09, 0.09, Math.sin(a) * 3.8, PLAT_UP + 0.03, Z0 + Math.cos(a) * 3.8)
      else lk.ball(P.bulbGreen, 0.055, Math.sin(a) * 3.8, PLAT_UP + 0.03, Z0 + Math.cos(a) * 3.8, 5, 3)
    }
    lk.phase = 0
    segs.push({ bucket: lb, kind: 'platformLamp', v0: plv0, v1: vcount(lb), idx: 0 })
  }
  // 摆臂外覆（rest * Rz(swing) * Ry(spin) 逐帧跟随；全包 1.2m 黄臂、1.0m 紫配重轴、1.5m 紫球、整圈紫甲板与中毂）
  const av0 = vcount(sb)
  const armSeg = mobile ? 8 : 10
  const discSeg = mobile ? 10 : 24
  tube(armK, P.ivory, V(0, -0.6, 0), V(0, -AL + 0.4, 0), 0.98, 0.98, armSeg)
  const nRing = mobile ? 3 : 4
  for (let i = 0; i < nRing; i++) {
    const ring = armK.at(0, -2.5 - i * (mobile ? 3.8 : 3.0), 0, 0, 0, 0.35)
    ring.cyl(i % 2 === 0 ? P.coral : P.brass, 1.02, 1.02, 0.18, armSeg, 0, -0.09, 0, 0, 0, 0, true)
  }
  armK.cyl(P.ivory, 0.82, 0.82, 3.04, armSeg, 0, -0.12, 0)
  armK.ball(P.cream, 1.62, 0, 3.4, 0, mobile ? 8 : 10, mobile ? 5 : 7)
  // 实心象牙圆鼓完整封死底模紫甲板（r=3.55, y=-AL..-AL+0.40）外周与顶面 + 黄铜顶沿收口，任何仰俯角零露紫
  armK.cyl(P.ivory, DR + 0.12, DR + 0.12, 0.48, discSeg, 0, -AL - 0.02, 0)
  armK.cyl(P.brass, DR + 0.15, DR + 0.15, 0.08, discSeg, 0, -AL + 0.38, 0, 0, 0, 0, true)
  armK.cyl(P.ivory, 1.48, 0.98, 1.66, mobile ? 8 : 12, 0, -AL - 0.12, 0)
  armK.geo(0xffffff, skirtGeo(discSeg))
  armK.geo(0xffffff, starFanGeo(mobile ? 8 : 12, 3.3, 1.6, -AL - 0.515, [P.coral, P.lemon, P.teal, P.rose]))
  segs.push({ bucket: sb, kind: 'arm', v0: av0, v1: vcount(sb), idx: 0 })
  // 浑天仪配重冠（双正交金环，额外自转）
  const gv0 = vcount(sb)
  armK.geo(P.brass, new THREE.TorusGeometry(1.95, 0.09, mobile ? 4 : 6, mobile ? 8 : 20), 0, 3.4, 0, 0, 1.1, 0.4)
  armK.geo(P.brass, new THREE.TorusGeometry(2.22, 0.09, mobile ? 4 : 6, mobile ? 8 : 20), 0, 3.4, 0, Math.PI / 2, -0.6, 0)
  armK.cone(P.brass, 0.12, 0.7, 6, 0, 5.7, 0)
  armK.ball(P.lemon, 0.12, 0, 6.44, 0, mobile ? 5 : 6, mobile ? 3 : 4)
  segs.push({ bucket: sb, kind: 'armillary', v0: gv0, v1: vcount(sb), idx: 0 })
  // 尖叫巨塔：水银液柱 + 双层八芒星风车
  if (meter) {
    const bv0 = vcount(sb)
    const mb = wk.at(mx, my, mz, mry)
    mb.cyl(P.ruby, 0.09, 0.09, BAR_H, mobile ? 6 : 8, 0, BAR_Y0, 0)
    segs.push({ bucket: sb, kind: 'bar', v0: bv0, v1: vcount(sb), idx: 0 })
    const mv0 = vcount(sb)
    const mill = wk.at(mx, my + MILL_Y, mz, mry)
    const nBlade = mobile ? 4 : 8
    for (let layer = 0; layer < 2; layer++) {
      for (let i = 0; i < nBlade; i++) {
        mill.box(layer === 0 ? P.brass : P.lemon, 0.62, 0.08, 0.04, 0, layer * 0.14, 0, 0, 0, ((i + layer * 0.5) / nBlade) * Math.PI)
      }
    }
    mill.ball(P.bulbGold, 0.12, 0, 0.07, 0, mobile ? 4 : 6, mobile ? 3 : 4)
    segs.push({ bucket: sb, kind: 'mill', v0: mv0, v1: vcount(sb), idx: 0 })
    const mlv0 = vcount(lb)
    const ml = new Kit(lb, T(mx, my + MILL_Y, mz, mry))
    ml.pat = mobile ? lit.pat : 0
    ml.ball(P.bulbGold, 0.09, 0, 0.07, 0.05, 5, 3)
    segs.push({ bucket: lb, kind: 'mill', v0: mlv0, v1: vcount(lb), idx: 0 })
  }
  // 6 颗桂花金星环（沿摆动弧线悬浮，乘坐中未摘取才显现）
  const starCenters: THREE.Vector3[] = []
  for (let i = 0; i < STAR_ANGLES.length; i++) {
    const a = STAR_ANGLES[i]
    const c = V(Math.sin(a) * AL, -Math.cos(a) * AL, 0).applyMatrix4(rest)
    starCenters.push(c)
    const sv0 = vcount(sb)
    const st = new Kit(sb, mul(rest, T(Math.sin(a) * AL, -Math.cos(a) * AL, 0)))
    st.geo(P.brass, new THREE.TorusGeometry(0.42, 0.06, mobile ? 4 : 5, mobile ? 6 : 10))
    st.box(P.lemon, 0.36, 0.09, 0.05, 0, 0, 0, 0, 0, Math.PI / 4)
    if (!mobile) st.box(P.lemon, 0.36, 0.09, 0.05, 0, 0, 0, 0, 0, -Math.PI / 4)
    st.ball(P.bulbGold, 0.07, 0, 0, 0.03, mobile ? 4 : 5, 3)
    segs.push({ bucket: sb, kind: 'star', v0: sv0, v1: vcount(sb), idx: i })
  }
  // 24 颗座环外沿钻石追光灯 + 摆臂与配重皇冠夜灯（夜灯桶，随摆臂矩阵同频；移动档 10 颗控面数）
  {
    const cv0 = vcount(lb)
    const ck = new Kit(lb, rest)
    ck.pat = mobile ? lit.pat : 0
    const nChase = mobile ? 10 : 24
    for (let i = 0; i < nChase; i++) {
      const a = (i / nChase) * Math.PI * 2
      const x = Math.sin(a) * (DR + 0.22)
      const z = Math.cos(a) * (DR + 0.22)
      const c = i % 2 === 0 ? P.bulbGold : P.bulbRose
      ck.phase = i / nChase
      if (mobile) ck.box(c, 0.16, 0.16, 0.16, x, -AL - 0.22, z, a, Math.PI / 4)
      else {
        ck.cone(c, 0.11, 0.15, 4, x, -AL - 0.22, z)
        ck.at(x, -AL - 0.22, z, 0, Math.PI).cone(c, 0.11, 0.15, 4)
      }
    }
    // 桌面档加摆臂暖金灯点与顶部浑天仪星冠灯标，夜场 30m 剪影璀璨可辨
    if (!mobile) {
      for (let i = 0; i < 4; i++) {
        ck.phase = i / 4
        const ly = -2.5 - i * 3.0
        for (const sz of [-1.05, 1.05]) ck.ball(P.bulbGold, 0.14, 0, ly, sz, 5, 3)
      }
      ck.phase = 0.25
      ck.ball(P.bulbWarm, 0.22, 0, 6.46, 0, 6, 4)
    }
    ck.phase = 0
    segs.push({ bucket: lb, kind: 'chase', v0: cv0, v1: vcount(lb), idx: 0 })
  }

  // ── 合批成网格 ─────────────────────────────────────────────────────────────
  const group = new THREE.Group()
  group.name = 'mod:dream.scream:rig'
  const meshes: THREE.Mesh[] = []
  const add = (g: THREE.BufferGeometry | null, slot: 'cutout' | 'night', name: string) => {
    if (!g) return null
    const mesh = new THREE.Mesh(g, ctx.toon.slot(slot, g))
    mesh.name = name
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    mesh.geometry.boundingSphere = new THREE.Sphere(pivotWorld.clone(), 24)
    group.add(mesh)
    meshes.push(mesh)
    return mesh
  }
  const stat = add(sb.build(), 'cutout', 'dream.scream-rig-dress')
  const lampMesh = mobile ? null : add(lb.build(), 'night', 'dream.scream-rig-lamps')
  if (mobile) lightLamps(ctx.toon, stat, 'cutout')

  // 区段解析：截取基准顶点；摆臂系区段转进枢轴局部系
  const geoOfBucket = (b: Bucket) => (b === sb ? stat?.geometry : lampMesh?.geometry) ?? null
  const armRotInv = new THREE.Matrix4().extractRotation(restInv)
  const resolved: ResolvedSeg[] = []
  const dynMin = new Map<THREE.BufferGeometry, number>()
  const tv = new THREE.Vector3()
  for (const seg of segs) {
    const geo = geoOfBucket(seg.bucket)
    if (!geo || seg.v1 <= seg.v0) continue
    const attrP = geo.attributes.position as THREE.BufferAttribute
    const attrN = geo.attributes.normal as THREE.BufferAttribute
    const baseP = (attrP.array as Float32Array).slice(seg.v0 * 3, seg.v1 * 3)
    const baseN = (attrN.array as Float32Array).slice(seg.v0 * 3, seg.v1 * 3)
    if (seg.kind === 'arm' || seg.kind === 'armillary' || seg.kind === 'chase') {
      for (let i = 0; i < baseP.length; i += 3) {
        tv.set(baseP[i], baseP[i + 1], baseP[i + 2]).applyMatrix4(restInv)
        baseP[i] = tv.x; baseP[i + 1] = tv.y; baseP[i + 2] = tv.z
        tv.set(baseN[i], baseN[i + 1], baseN[i + 2]).applyMatrix4(armRotInv)
        baseN[i] = tv.x; baseN[i + 1] = tv.y; baseN[i + 2] = tv.z
      }
    }
    resolved.push({ kind: seg.kind, idx: seg.idx, v0: seg.v0, v1: seg.v1, geo, attrP, attrN, baseP, baseN })
    dynMin.set(geo, Math.min(dynMin.get(geo) ?? seg.v0, seg.v0))
  }
  for (const mesh of meshes) {
    const start = dynMin.get(mesh.geometry)
    if (start !== undefined) {
      ;(mesh.geometry.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
      ;(mesh.geometry.attributes.normal as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    }
  }

  // ── 逐帧顶点动画 ───────────────────────────────────────────────────────────
  const Rz = new THREE.Matrix4()
  const Ry = new THREE.Matrix4()
  const armM = new THREE.Matrix4()
  const armN = new THREE.Matrix4()
  const extraM = new THREE.Matrix4()
  const extraR = new THREE.Matrix4()
  const tmpM = new THREE.Matrix4()
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()
  const barWorldY = my + BAR_Y0
  const millC = V(mx, my + MILL_Y, mz)
  let lastKey = ''

  const writeSeg = (s: ResolvedSeg, o: Parameters<ScreamMeshRig['update']>[0]) => {
    const aP = s.attrP.array as Float32Array
    const aN = s.attrN.array as Float32Array
    const count = s.v1 - s.v0
    switch (s.kind) {
      case 'platform':
      case 'platformLamp': {
        const dy = (PLAT_UP + (PLAT_DOWN - PLAT_UP) * o.drop01) - PLAT_UP
        for (let i = 0; i < count; i++) aP[(s.v0 + i) * 3 + 1] = s.baseP[i * 3 + 1] + dy
        return
      }
      case 'bar': {
        const lv = Math.max(0.04, Math.min(1, o.meterLevel))
        for (let i = 0; i < count; i++) aP[(s.v0 + i) * 3 + 1] = barWorldY + (s.baseP[i * 3 + 1] - barWorldY) * lv
        return
      }
      case 'arm':
      case 'chase':
      case 'armillary': {
        const useExtra = s.kind === 'armillary'
        for (let i = 0; i < count; i++) {
          p.set(s.baseP[i * 3], s.baseP[i * 3 + 1], s.baseP[i * 3 + 2])
          n.set(s.baseN[i * 3], s.baseN[i * 3 + 1], s.baseN[i * 3 + 2])
          if (useExtra) { p.applyMatrix4(extraM); n.transformDirection(extraR) }
          p.applyMatrix4(armM)
          n.transformDirection(armN)
          const j = (s.v0 + i) * 3
          aP[j] = p.x; aP[j + 1] = p.y; aP[j + 2] = p.z
          aN[j] = n.x; aN[j + 1] = n.y; aN[j + 2] = n.z
        }
        return
      }
      case 'mill': {
        const sc = 1 + 0.35 * o.starPulse
        const c = Math.cos(o.starSpin), sn = Math.sin(o.starSpin)
        for (let i = 0; i < count; i++) {
          const lx = (s.baseP[i * 3] - millC.x) * sc
          const ly = (s.baseP[i * 3 + 1] - millC.y) * sc
          const lz = (s.baseP[i * 3 + 2] - millC.z) * sc
          const j = (s.v0 + i) * 3
          aP[j] = millC.x + lx * c + lz * sn
          aP[j + 1] = millC.y + ly
          aP[j + 2] = millC.z - lx * sn + lz * c
          const nx = s.baseN[i * 3], nz = s.baseN[i * 3 + 2]
          aN[j] = nx * c + nz * sn
          aN[j + 1] = s.baseN[i * 3 + 1]
          aN[j + 2] = -nx * sn + nz * c
        }
        return
      }
      case 'star': {
        const star = o.stars[s.idx]
        const vis = o.riding && star && !star.collected
        const pulse = star?.pulse ?? 0
        const sc = vis ? 1 + 0.1 * Math.sin(o.t * 2.2 + s.idx * 1.3) + 0.45 * pulse + (o.fever ? 0.12 : 0) : 0
        const ang = o.starSpin * (1 + s.idx * 0.13) + s.idx
        const c = Math.cos(ang), sn = Math.sin(ang)
        const C = starCenters[s.idx]
        for (let i = 0; i < count; i++) {
          p.set(s.baseP[i * 3], s.baseP[i * 3 + 1], s.baseP[i * 3 + 2]).sub(C).applyMatrix4(baseRotInv)
          n.set(s.baseN[i * 3], s.baseN[i * 3 + 1], s.baseN[i * 3 + 2]).applyMatrix4(baseRotInv)
          const lx = (p.x * c - p.y * sn) * sc
          const ly = (p.x * sn + p.y * c) * sc
          const lz = p.z * sc
          p.set(lx, ly, lz).applyMatrix4(baseRot).add(C)
          const nx = n.x * c - n.y * sn
          const ny = n.x * sn + n.y * c
          n.set(nx, ny, n.z).applyMatrix4(baseRot)
          const j = (s.v0 + i) * 3
          aP[j] = p.x; aP[j + 1] = p.y; aP[j + 2] = p.z
          aN[j] = n.x; aN[j + 1] = n.y; aN[j + 2] = n.z
        }
        return
      }
    }
  }

  const update: ScreamMeshRig['update'] = o => {
    Rz.makeRotationZ(o.swing)
    Ry.makeRotationY(o.spin)
    armM.copy(rest).multiply(Rz).multiply(Ry)
    armN.copy(baseRot).multiply(Rz).multiply(Ry)
    // 总是写回当前帧座环左右外缘、中心与法线（供 fx.ts 拉丝绸光带与破空环）
    o.outDiscCenter.set(0, -AL - 0.22, 0).applyMatrix4(armM)
    o.outDiscLeft.set(-(DR + 0.25), -AL - 0.22, 0).applyMatrix4(armM)
    o.outDiscRight.set(DR + 0.25, -AL - 0.22, 0).applyMatrix4(armM)
    o.outDiscNormal.set(0, 1, 0).transformDirection(armN).normalize()
    const starKey = o.stars.map(st => `${st.collected ? 1 : 0}:${st.pulse.toFixed(2)}`).join(',')
    const tKey = o.riding ? o.t.toFixed(2) : '0'
    const key = `${tKey}|${o.swing.toFixed(4)}|${o.spin.toFixed(4)}|${o.drop01.toFixed(3)}|${o.meterLevel.toFixed(3)}|${o.starSpin.toFixed(3)}|${o.starPulse.toFixed(2)}|${o.riding ? 1 : 0}|${o.fever ? 1 : 0}|${starKey}`
    if (key === lastKey) return
    lastKey = key
    extraR.makeRotationY(o.t * (o.fever ? 1.6 : 0.9))
    extraM.makeTranslation(0, 3.4, 0).multiply(extraR).multiply(tmpM.makeTranslation(0, -3.4, 0))
    const touched = new Set<THREE.BufferGeometry>()
    for (const s of resolved) {
      writeSeg(s, o)
      touched.add(s.geo)
    }
    for (const geo of touched) {
      const start = dynMin.get(geo) ?? 0
      for (const name of ['position', 'normal'] as const) {
        const attr = geo.attributes[name] as THREE.BufferAttribute
        attr.clearUpdateRanges()
        attr.addUpdateRange(start * 3, (attr.count - start) * 3)
        attr.needsUpdate = true
      }
    }
  }

  update({
    t: 0, swing: 0, spin: 0, drop01: 0, meterLevel: 0.04, starSpin: 0, starPulse: 0,
    riding: false, fever: false, stars: [],
    outDiscLeft: V(0, 0, 0), outDiscRight: V(0, 0, 0), outDiscCenter: V(0, 0, 0), outDiscNormal: V(0, 0, 1),
  })

  return {
    group,
    ownObstacles: own,
    triCount: triangleCount(group),
    dcCount: meshes.length,
    rigWorld: { pivot: pivotWorld, origin: V(s.x, gy, s.z), ry },
    photoPos,
    meterPos,
    update,
    dispose() {
      for (const m of meshes) m.geometry.dispose()
      group.clear()
      group.removeFromParent()
    },
  }
}