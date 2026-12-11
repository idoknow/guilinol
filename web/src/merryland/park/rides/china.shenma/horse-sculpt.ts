/**
 * 神马影院（china.shenma）2.0 雕塑级「马踏飞云 · 玉麟飞天马」与圣光轮（L2 · 1 DC · GPU 顶点骨骼动画）。
 *
 * 彻底重构为唐代天马 / 马踏飞燕级雕塑体块（零海胆尖刺、零垂直木棍腿、零惨白平涂）：
 * - 躯干：10 段解剖样条放样——阔胸深膛、微凹马背鞍线、紧收马腹、饱满骏臀；
 * - 颈首：优雅天鹅高昂弓颈 + 温润颔首马首 + 立体耳廓与黑曜骏目；
 * - 四蹄：动感「前左蹄高抬曲膝踏云 + 前右蹄劲健前探 + 后双腿强劲蹬地」雕塑跃马姿，起飞后四拍真奔腾；
 * - 双翼：饱满连续拱形曲面叠羽双翼（9×5 双面流线翼面 + 贴合覆羽层 + 柔和 5 瓣大飞羽后缘），彻底杜绝放射尖刺，GPU 根到梢弹性波浪扇翅；
 * - 圣光轮：360° 醒目立式双层鎏金祥云背光大轮 + 12 道金芒 + 底座旋转祥云星阵，白天暗厅皆华丽清晰；
 * - 流体 S 形宽润长尾与多层如意祥云化形团，全部合批进 1 Draw Call，支持 5 款皮肤实时热切。
 */
import * as THREE from 'three'
import type { SkinId } from './catalog.ts'
import { SKIN_PALETTES } from './art-palette.ts'

const PART = {
  BODY: 0,
  NECK_HEAD: 1,
  WING_L: 2,
  WING_R: 3,
  LEG_FL: 4,
  LEG_FR: 5,
  LEG_BL: 6,
  LEG_BR: 7,
  MANE_TAIL: 8,
  CLOUD: 9,
  HALO: 10,
  HOOF_EYE: 11,
  GROUND_RING: 12,
} as const

interface Builder {
  pos: number[]
  nor: number[]
  part: number[]
  span: number[]
  shade: number[]
  pivot: number[]
}

function makeBuilder(): Builder {
  return { pos: [], nor: [], part: [], span: [], shade: [], pivot: [] }
}

function pushTri(
  b: Builder,
  a: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  part: number,
  sa: number,
  sc: number,
  sd: number,
  shadeA: number,
  shadeC: number,
  shadeD: number,
  piv: readonly [number, number, number],
): void {
  const ux = c[0] - a[0]
  const uy = c[1] - a[1]
  const uz = c[2] - a[2]
  const vx = d[0] - a[0]
  const vy = d[1] - a[1]
  const vz = d[2] - a[2]
  let nx = uy * vz - uz * vy
  let ny = uz * vx - ux * vz
  let nz = ux * vy - uy * vx
  const len = Math.hypot(nx, ny, nz) || 1
  nx /= len
  ny /= len
  nz /= len
  const verts = [
    [a, sa, shadeA],
    [c, sc, shadeC],
    [d, sd, shadeD],
  ] as const
  for (const [p, sp, sh] of verts) {
    b.pos.push(p[0], p[1], p[2])
    b.nor.push(nx, ny, nz)
    b.part.push(part)
    b.span.push(sp)
    b.shade.push(sh)
    b.pivot.push(piv[0], piv[1], piv[2])
  }
}

interface RingDef {
  readonly cx: number
  readonly cy: number
  readonly cz: number
  readonly rx: number
  readonly ryUp: number
  readonly ryDn: number
  readonly tiltX?: number
  readonly span: number
  readonly shade?: number
}

/** 非对称上下椭圆放样（可精准雕出阔胸、凹背、紧腹、饱满骏臀）。 */
function loft(
  b: Builder,
  rings: readonly RingDef[],
  segs: number,
  part: number,
  piv: readonly [number, number, number],
): void {
  const pts: [number, number, number][][] = []
  for (const r of rings) {
    const ct = Math.cos(r.tiltX ?? 0)
    const st = Math.sin(r.tiltX ?? 0)
    const ring: [number, number, number][] = []
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const lx = ca * r.rx
      const ly = sa * (sa >= 0 ? r.ryUp : r.ryDn)
      ring.push([r.cx + lx, r.cy + ly * ct, r.cz + ly * st])
    }
    pts.push(ring)
  }
  for (let k = 0; k < rings.length - 1; k++) {
    const r0 = rings[k]!
    const r1 = rings[k + 1]!
    const p0 = pts[k]!
    const p1 = pts[k + 1]!
    const sh0 = r0.shade ?? 1
    const sh1 = r1.shade ?? 1
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs
      pushTri(b, p0[i]!, p1[i]!, p1[j]!, part, r0.span, r1.span, r1.span, sh0, sh1, sh1, piv)
      pushTri(b, p0[i]!, p1[j]!, p0[j]!, part, r0.span, r1.span, r0.span, sh0, sh1, sh0, piv)
    }
  }
  const rS = rings[0]!
  const rE = rings[rings.length - 1]!
  const pS = pts[0]!
  const pE = pts[rings.length - 1]!
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs
    pushTri(b, [rS.cx, rS.cy, rS.cz], pS[j]!, pS[i]!, part, rS.span, rS.span, rS.span, 0.9, 0.9, 0.9, piv)
    pushTri(b, [rE.cx, rE.cy, rE.cz], pE[i]!, pE[j]!, part, rE.span, rE.span, rE.span, 0.95, 0.95, 0.95, piv)
  }
}

/** 分段有机管道（四肢、流线丝带鬃尾、翼弓）。 */
function tube(
  b: Builder,
  nodes: readonly (readonly [number, number, number, number, number, number])[],
  segs: number,
  part: number,
  piv: readonly [number, number, number],
  shade = 1,
): void {
  const rings: [number, number, number][][] = []
  const spans: number[] = []
  const vUp = new THREE.Vector3(0, 0, 1)
  const vTan = new THREE.Vector3()
  const vRight = new THREE.Vector3()
  const vFwd = new THREE.Vector3()
  for (let k = 0; k < nodes.length; k++) {
    const prev = nodes[Math.max(0, k - 1)]!
    const next = nodes[Math.min(nodes.length - 1, k + 1)]!
    vTan.set(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2])
    if (vTan.lengthSq() < 1e-8) vTan.set(0, -1, 0)
    else vTan.normalize()
    vUp.set(Math.abs(vTan.z) > 0.9 ? 1 : 0, 0, Math.abs(vTan.z) > 0.9 ? 0 : 1)
    vRight.crossVectors(vUp, vTan).normalize()
    vFwd.crossVectors(vTan, vRight).normalize()
    const [cx, cy, cz, rx, rz, sp] = nodes[k]!
    const ring: [number, number, number][] = []
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2
      const ca = Math.cos(a) * rx
      const sa = Math.sin(a) * rz
      ring.push([
        cx + vRight.x * ca + vFwd.x * sa,
        cy + vRight.y * ca + vFwd.y * sa,
        cz + vRight.z * ca + vFwd.z * sa,
      ])
    }
    rings.push(ring)
    spans.push(sp)
  }
  for (let k = 0; k < nodes.length - 1; k++) {
    const p0 = rings[k]!
    const p1 = rings[k + 1]!
    const sp0 = spans[k]!
    const sp1 = spans[k + 1]!
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs
      pushTri(b, p0[i]!, p1[i]!, p1[j]!, part, sp0, sp1, sp1, shade, shade, shade, piv)
      pushTri(b, p0[i]!, p1[j]!, p0[j]!, part, sp0, sp1, sp0, shade, shade, shade, piv)
    }
  }
  const last = nodes[nodes.length - 1]!
  const cap: [number, number, number] = [last[0], last[1], last[2]]
  const lastRing = rings[rings.length - 1]!
  const lastSp = spans[spans.length - 1]!
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs
    pushTri(b, cap, lastRing[i]!, lastRing[j]!, part, lastSp, lastSp, lastSp, shade, shade, shade, piv)
  }
}

/**
 * 连续流线拱形叠羽翼面（彻底取代海胆尖刺）：
 * 沿翼展 u ∈ [0, 1] 与弦向 v ∈ [0, 1] 构造厚实双面流线翼面，
 * 前缘圆润上扬后掠，后缘自然雕刻出 5 瓣柔和饱满的大飞羽波浪廓形。
 */
function sculptedWing(b: Builder, side: -1 | 1, mobile: boolean): void {
  const part = side < 0 ? PART.WING_L : PART.WING_R
  const piv: [number, number, number] = [side * 0.24, 1.24, 0.16]
  const nu = mobile ? 7 : 10
  const nv = mobile ? 3 : 4
  const maxSpan = 0.96 // 精致展翼，不刺穿邻近亭檐

  const topGrid: [number, number, number][][] = []
  const botGrid: [number, number, number][][] = []
  const spanGrid: number[][] = []
  const shadeTop: number[][] = []
  const shadeBot: number[][] = []

  for (let iu = 0; iu <= nu; iu++) {
    const u = iu / nu // 0 = 翼根，1 = 翼梢
    // 前缘翼弓优雅上挑并向后收掠
    const leadX = side * (0.22 + maxSpan * Math.pow(u, 0.92))
    const leadY = 1.24 + 0.56 * Math.sin(u * Math.PI * 0.72) + 0.12 * u
    const leadZ = 0.24 - 0.52 * Math.pow(u, 1.3)

    // 弦长：中段丰盈饱满，翼梢优雅收尖，后缘带 5 瓣飞羽波浪起伏
    const featherScallop = 1.0 + 0.11 * Math.sin(u * Math.PI * 10.0) * Math.sin(u * Math.PI)
    const chord = (0.58 * Math.sin(Math.pow(u, 0.65) * Math.PI * 0.88) + 0.14 * (1 - u)) * featherScallop
    const thickMax = 0.045 * (1 - u * 0.72) + 0.01

    const tRow: [number, number, number][] = []
    const bRow: [number, number, number][] = []
    const sRow: number[] = []
    const shT: number[] = []
    const shB: number[] = []

    for (let iv = 0; iv <= nv; iv++) {
      const v = iv / nv // 0 = 前缘，1 = 后缘飞羽尖
      const camber = Math.sin(v * Math.PI) * (0.095 * (1 - 0.4 * u))
      const thick = Math.sin(Math.pow(v, 0.65) * Math.PI) * thickMax
      // 后缘略向下弯垂，形成雕塑感包裹羽翼
      const droop = -v * v * (0.18 + 0.14 * u)
      // 柔和羽片微棱起伏
      const rib = Math.sin(u * Math.PI * 10.0) * 0.012 * v * Math.sin(u * Math.PI)

      const x = leadX + side * v * 0.06
      const y = leadY + camber + droop + rib
      const z = leadZ - v * chord
      const sp = Math.min(1, u * 0.82 + v * 0.28)
      tRow.push([x, y + thick, z])
      bRow.push([x, y - thick * 0.65, z])
      sRow.push(sp)
      shT.push(0.95 + 0.12 * (1 - v) + rib * 3.5)
      shB.push(0.76 + 0.12 * (1 - v))
    }
    topGrid.push(tRow)
    botGrid.push(bRow)
    spanGrid.push(sRow)
    shadeTop.push(shT)
    shadeBot.push(shB)
  }

  // 缝合上下翼面与前后缘，确保完全实体无破缝
  for (let iu = 0; iu < nu; iu++) {
    for (let iv = 0; iv < nv; iv++) {
      const aT = topGrid[iu]![iv]!
      const bT = topGrid[iu + 1]![iv]!
      const cT = topGrid[iu + 1]![iv + 1]!
      const dT = topGrid[iu]![iv + 1]!
      const aB = botGrid[iu]![iv]!
      const bB = botGrid[iu + 1]![iv]!
      const cB = botGrid[iu + 1]![iv + 1]!
      const dB = botGrid[iu]![iv + 1]!

      const sA = spanGrid[iu]![iv]!
      const sB = spanGrid[iu + 1]![iv]!
      const sC = spanGrid[iu + 1]![iv + 1]!
      const sD = spanGrid[iu]![iv + 1]!
      const tA = shadeTop[iu]![iv]!
      const tB = shadeTop[iu + 1]![iv]!
      const tC = shadeTop[iu + 1]![iv + 1]!
      const tD = shadeTop[iu]![iv + 1]!
      const uA = shadeBot[iu]![iv]!
      const uB = shadeBot[iu + 1]![iv]!
      const uC = shadeBot[iu + 1]![iv + 1]!
      const uD = shadeBot[iu]![iv + 1]!

      if (side > 0) {
        pushTri(b, aT, dT, cT, part, sA, sD, sC, tA, tD, tC, piv)
        pushTri(b, aT, cT, bT, part, sA, sC, sB, tA, tC, tB, piv)
        pushTri(b, aB, cB, dB, part, sA, sC, sD, uA, uC, uD, piv)
        pushTri(b, aB, bB, cB, part, sA, sB, sC, uA, uB, uC, piv)
      } else {
        pushTri(b, aT, cT, dT, part, sA, sC, sD, tA, tC, tD, piv)
        pushTri(b, aT, bT, cT, part, sA, sB, sC, tA, tB, tC, piv)
        pushTri(b, aB, dB, cB, part, sA, sD, sC, uA, uD, uC, piv)
        pushTri(b, aB, cB, bB, part, sA, sC, sB, uA, uC, uB, piv)
      }
    }
  }

  // 主翼弓装饰浮雕骨（柔和贴合前缘，强化雕塑轮廓）
  tube(
    b,
    [
      [side * 0.24, 1.25, 0.22, 0.055, 0.05, 0.05],
      [side * 0.55, 1.54, 0.14, 0.044, 0.04, 0.35],
      [side * 0.88, 1.72, -0.02, 0.032, 0.03, 0.72],
      [side * 1.12, 1.74, -0.22, 0.016, 0.016, 0.98],
    ],
    mobile ? 4 : 6,
    part,
    piv,
    1.08,
  )
}

function addEllipsoid(
  b: Builder,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  wSeg: number,
  hSeg: number,
  part: number,
  span: number,
  shade: number,
  piv: readonly [number, number, number],
): void {
  const g = new THREE.SphereGeometry(1, wSeg, hSeg)
  const pos = g.attributes.position
  const idx = g.index
  const n = idx ? idx.count : pos.count
  const read = (i: number): [number, number, number] => {
    const k = idx ? idx.getX(i) : i
    return [cx + pos.getX(k) * rx, cy + pos.getY(k) * ry, cz + pos.getZ(k) * rz]
  }
  for (let i = 0; i < n; i += 3) {
    pushTri(b, read(i), read(i + 1), read(i + 2), part, span, span, span, shade, shade, shade, piv)
  }
  g.dispose()
}

/** 360° 醒目立式双层鎏金祥云背光大轮 + 12 道放射金芒 + 底座脚下旋转祥云金阵。 */
function addSacredHalos(b: Builder, mobile: boolean): void {
  // 1. 立式厚实背光大轮（后移至 z=-0.68 彻底脱离双翼与马尾根，45° 侧视亦留清晰呼吸间隙）
  const piv: [number, number, number] = [0, 1.72, -0.68]
  const segs = mobile ? 20 : 32
  const addVerticalRing = (rIn: number, rOut: number, thick: number, zOff: number, waveAmp: number) => {
    const zc = piv[2] + zOff
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2
      const a1 = ((i + 1) / segs) * Math.PI * 2
      const w0 = 1 + waveAmp * Math.sin(a0 * 8)
      const w1 = 1 + waveAmp * Math.sin(a1 * 8)
      const c0 = Math.cos(a0), s0 = Math.sin(a0)
      const c1 = Math.cos(a1), s1 = Math.sin(a1)
      const i0F: [number, number, number] = [c0 * rIn, piv[1] + s0 * rIn, zc + thick]
      const i1F: [number, number, number] = [c1 * rIn, piv[1] + s1 * rIn, zc + thick]
      const o0F: [number, number, number] = [c0 * rOut * w0, piv[1] + s0 * rOut * w0, zc + thick]
      const o1F: [number, number, number] = [c1 * rOut * w1, piv[1] + s1 * rOut * w1, zc + thick]
      const i0B: [number, number, number] = [i0F[0], i0F[1], zc - thick]
      const i1B: [number, number, number] = [i1F[0], i1F[1], zc - thick]
      const o0B: [number, number, number] = [o0F[0], o0F[1], zc - thick]
      const o1B: [number, number, number] = [o1F[0], o1F[1], zc - thick]
      const sp0 = i / segs
      const sp1 = (i + 1) / segs
      // 前面 + 背面 + 外侧厚边（侧面看依然是清晰金环，绝不纸片隐身！）
      pushTri(b, i0F, o0F, o1F, PART.HALO, sp0, sp0, sp1, 1.0, 1.15, 1.15, piv)
      pushTri(b, i0F, o1F, i1F, PART.HALO, sp0, sp1, sp1, 1.0, 1.15, 1.0, piv)
      pushTri(b, i0B, o1B, o0B, PART.HALO, sp0, sp1, sp0, 0.95, 1.1, 1.1, piv)
      pushTri(b, i0B, i1B, o1B, PART.HALO, sp0, sp1, sp1, 0.95, 0.95, 1.1, piv)
      pushTri(b, o0F, o0B, o1B, PART.HALO, sp0, sp0, sp1, 1.15, 1.05, 1.05, piv)
      pushTri(b, o0F, o1B, o1F, PART.HALO, sp0, sp1, sp1, 1.15, 1.05, 1.15, piv)
    }
  }
  addVerticalRing(0.84, 0.96, 0.032, 0, 0.04)
  if (!mobile) addVerticalRing(0.66, 0.72, 0.022, -0.02, 0.02)

  // 12 道星芒小金牙（点缀在大光轮外沿）
  const rays = mobile ? 8 : 12
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2
    const ca = Math.cos(a), sa = Math.sin(a)
    const tx = -sa * 0.045, ty = ca * 0.045
    const baseL: [number, number, number] = [ca * 0.94 + tx, piv[1] + sa * 0.94 + ty, piv[2]]
    const baseR: [number, number, number] = [ca * 0.94 - tx, piv[1] + sa * 0.94 - ty, piv[2]]
    const tipF: [number, number, number] = [ca * 1.16, piv[1] + sa * 1.16, piv[2] + 0.022]
    const tipB: [number, number, number] = [ca * 1.16, piv[1] + sa * 1.16, piv[2] - 0.022]
    const sp = i / rays
    pushTri(b, baseL, baseR, tipF, PART.HALO, sp, sp, sp, 1.0, 1.0, 1.2, piv)
    pushTri(b, baseR, baseL, tipB, PART.HALO, sp, sp, sp, 1.0, 1.0, 1.2, piv)
  }

  // 2. 底座脚下悬挑立体鎏金祥云星阵（外圈悬挑出 0.84m 须弥座顶沿 + 微仰斜坡与厚立边 + 八芒金尖，平视亦一眼清晰！）
  const gp: [number, number, number] = [0, 0.14, 0]
  const gSeg = mobile ? 16 : 24
  for (let i = 0; i < gSeg; i++) {
    const a0 = (i / gSeg) * Math.PI * 2
    const a1 = ((i + 1) / gSeg) * Math.PI * 2
    const w0 = 1 + 0.055 * Math.sin(a0 * 8)
    const w1 = 1 + 0.055 * Math.sin(a1 * 8)
    const r0 = 0.89, r1 = 1.06
    const yIn = 0.135, yOut = 0.195, yBot = 0.115
    const p0: [number, number, number] = [Math.cos(a0) * r0, yIn, Math.sin(a0) * r0]
    const p1: [number, number, number] = [Math.cos(a1) * r0, yIn, Math.sin(a1) * r0]
    const q0: [number, number, number] = [Math.cos(a0) * r1 * w0, yOut, Math.sin(a0) * r1 * w0]
    const q1: [number, number, number] = [Math.cos(a1) * r1 * w1, yOut, Math.sin(a1) * r1 * w1]
    const q0b: [number, number, number] = [q0[0] * 0.985, yBot, q0[2] * 0.985]
    const q1b: [number, number, number] = [q1[0] * 0.985, yBot, q1[2] * 0.985]
    const sp0 = i / gSeg
    const sp1 = (i + 1) / gSeg
    pushTri(b, p0, q1, q0, PART.GROUND_RING, sp0, sp1, sp0, 1.05, 1.18, 1.18, gp)
    pushTri(b, p0, p1, q1, PART.GROUND_RING, sp0, sp1, sp1, 1.05, 1.05, 1.18, gp)
    // 加厚外侧立面（平视也能看到闪耀金带）
    pushTri(b, q0, q1, q1b, PART.GROUND_RING, sp0, sp1, sp1, 1.18, 1.18, 0.88, gp)
    pushTri(b, q0, q1b, q0b, PART.GROUND_RING, sp0, sp1, sp0, 1.18, 0.88, 0.88, gp)
    // 内圈贴玉盘微抬环（托于深靛玄青玉盘之上形成双环反差）
    if (!mobile) {
      const ir0 = 0.50, ir1 = 0.62
      const ip0: [number, number, number] = [Math.cos(a0) * ir0, 0.085, Math.sin(a0) * ir0]
      const ip1: [number, number, number] = [Math.cos(a1) * ir0, 0.085, Math.sin(a1) * ir0]
      const iq0: [number, number, number] = [Math.cos(a0) * ir1, 0.095, Math.sin(a0) * ir1]
      const iq1: [number, number, number] = [Math.cos(a1) * ir1, 0.095, Math.sin(a1) * ir1]
      pushTri(b, ip0, iq1, iq0, PART.GROUND_RING, sp0, sp1, sp0, 1.0, 1.12, 1.12, gp)
      pushTri(b, ip0, ip1, iq1, PART.GROUND_RING, sp0, sp1, sp1, 1.0, 1.0, 1.12, gp)
    }
  }
  // 8 道外翘立体祥云星尖（进一步强化平视轮廓辨识度）
  const gRays = 8
  for (let i = 0; i < gRays; i++) {
    const a = (i / gRays) * Math.PI * 2
    const ca = Math.cos(a), sa = Math.sin(a)
    const tx = -sa * 0.065, tz = ca * 0.065
    const bL: [number, number, number] = [ca * 1.03 + tx, 0.165, sa * 1.03 + tz]
    const bR: [number, number, number] = [ca * 1.03 - tx, 0.165, sa * 1.03 - tz]
    const tip: [number, number, number] = [ca * 1.24, 0.255, sa * 1.24]
    const sp = i / gRays
    pushTri(b, bL, tip, bR, PART.GROUND_RING, sp, sp, sp, 1.05, 1.22, 1.05, gp)
    pushTri(b, bR, tip, bL, PART.GROUND_RING, sp, sp, sp, 0.92, 1.18, 0.92, gp)
  }
}

export function buildHorseSculptGeometry(mobile: boolean): THREE.BufferGeometry {
  const b = makeBuilder()
  const bodySeg = mobile ? 8 : 12
  const limbSeg = mobile ? 5 : 7
  const bodyPiv: [number, number, number] = [0, 1.05, 0]

  // 1. 唐马雕塑躯干：前胸厚阔上扬、背鞍优美微凹、腰腹紧收上提、骏臀饱满圆润
  loft(
    b,
    [
      { cx: 0, cy: 1.06, cz: -0.68, rx: 0.13, ryUp: 0.15, ryDn: 0.14, span: 0.05, shade: 0.88 },
      { cx: 0, cy: 1.12, cz: -0.52, rx: 0.30, ryUp: 0.29, ryDn: 0.25, span: 0.18, shade: 0.98 },
      { cx: 0, cy: 1.08, cz: -0.26, rx: 0.28, ryUp: 0.24, ryDn: 0.23, span: 0.38, shade: 0.96 },
      { cx: 0, cy: 1.05, cz: 0.02, rx: 0.25, ryUp: 0.22, ryDn: 0.21, span: 0.56, shade: 0.97 },
      { cx: 0, cy: 1.12, cz: 0.30, rx: 0.31, ryUp: 0.32, ryDn: 0.33, span: 0.78, shade: 1.05 },
      { cx: 0, cy: 1.18, cz: 0.52, rx: 0.26, ryUp: 0.27, ryDn: 0.28, span: 0.92, shade: 1.06 },
      { cx: 0, cy: 1.22, cz: 0.64, rx: 0.14, ryUp: 0.15, ryDn: 0.14, span: 1.0, shade: 1.02 },
    ],
    bodySeg,
    PART.BODY,
    bodyPiv,
  )

  // 2. 昂首天鹅弓颈 + 温润高贵马首（绝非尖嘴狐狸）
  const neckPiv: [number, number, number] = [0, 1.22, 0.42]
  loft(
    b,
    [
      { cx: 0, cy: 1.20, cz: 0.42, rx: 0.22, ryUp: 0.24, ryDn: 0.22, tiltX: -0.42, span: 0.05, shade: 1.02 },
      { cx: 0, cy: 1.44, cz: 0.52, rx: 0.18, ryUp: 0.22, ryDn: 0.18, tiltX: -0.78, span: 0.32, shade: 1.04 },
      { cx: 0, cy: 1.68, cz: 0.56, rx: 0.15, ryUp: 0.18, ryDn: 0.15, tiltX: -0.92, span: 0.62, shade: 1.05 },
      { cx: 0, cy: 1.88, cz: 0.58, rx: 0.14, ryUp: 0.16, ryDn: 0.14, tiltX: -0.45, span: 0.84, shade: 1.06 },
      // 宽润额颊 → 挺拔鼻梁 → 圆润马吻
      { cx: 0, cy: 1.92, cz: 0.70, rx: 0.15, ryUp: 0.16, ryDn: 0.17, tiltX: 0.42, span: 0.91, shade: 1.08 },
      { cx: 0, cy: 1.78, cz: 0.86, rx: 0.115, ryUp: 0.11, ryDn: 0.12, tiltX: 0.68, span: 0.96, shade: 1.02 },
      { cx: 0, cy: 1.66, cz: 0.98, rx: 0.095, ryUp: 0.095, ryDn: 0.095, tiltX: 0.75, span: 1.0, shade: 0.96 },
    ],
    bodySeg,
    PART.NECK_HEAD,
    neckPiv,
  )

  for (const sx of [-1, 1] as const) {
    tube(
      b,
      [
        [sx * 0.08, 1.98, 0.62, 0.04, 0.032, 0.88],
        [sx * 0.10, 2.11, 0.66, 0.024, 0.02, 0.96],
        [sx * 0.105, 2.19, 0.68, 0.008, 0.008, 1.0],
      ],
      4,
      PART.NECK_HEAD,
      neckPiv,
      1.06,
    )
    addEllipsoid(b, sx * 0.125, 1.88, 0.75, 0.028, 0.032, 0.032, 5, 4, PART.HOOF_EYE, 1, 0.24, neckPiv)
  }

  // 3. 动感雕塑四腿：前左腿高抬曲膝踏云，前右腿劲健前探，后双腿弯折蓄力！
  const legs: readonly { part: number; piv: [number, number, number]; nodes: readonly [number, number, number, number, number, number][] }[] = [
    {
      // 前左腿：优雅曲膝高抬踏云（标志性雕塑动态！）
      part: PART.LEG_FL,
      piv: [-0.19, 1.00, 0.40],
      nodes: [
        [-0.19, 1.00, 0.40, 0.11, 0.13, 0.0],
        [-0.21, 0.78, 0.64, 0.075, 0.085, 0.4],
        [-0.20, 0.56, 0.74, 0.056, 0.062, 0.72],
        [-0.19, 0.42, 0.62, 0.048, 0.054, 0.94],
      ],
    },
    {
      // 前右腿：稳健微倾支撑前探
      part: PART.LEG_FR,
      piv: [0.19, 1.00, 0.40],
      nodes: [
        [0.19, 1.00, 0.40, 0.11, 0.13, 0.0],
        [0.20, 0.68, 0.46, 0.074, 0.084, 0.38],
        [0.20, 0.36, 0.50, 0.056, 0.062, 0.72],
        [0.19, 0.11, 0.54, 0.05, 0.056, 0.94],
      ],
    },
    {
      // 后左腿：强健飞节曲折蹬地
      part: PART.LEG_BL,
      piv: [-0.21, 1.02, -0.44],
      nodes: [
        [-0.21, 1.02, -0.44, 0.135, 0.15, 0.0],
        [-0.22, 0.68, -0.60, 0.086, 0.095, 0.38],
        [-0.21, 0.38, -0.50, 0.058, 0.064, 0.72],
        [-0.20, 0.11, -0.44, 0.05, 0.056, 0.94],
      ],
    },
    {
      // 后右腿：有力后蹬蓄势
      part: PART.LEG_BR,
      piv: [0.21, 1.02, -0.44],
      nodes: [
        [0.21, 1.02, -0.44, 0.135, 0.15, 0.0],
        [0.22, 0.70, -0.54, 0.086, 0.095, 0.38],
        [0.21, 0.40, -0.62, 0.058, 0.064, 0.72],
        [0.20, 0.11, -0.58, 0.05, 0.056, 0.94],
      ],
    },
  ]
  for (const leg of legs) {
    tube(b, leg.nodes, limbSeg, leg.part, leg.piv, 0.98)
    const tip = leg.nodes[leg.nodes.length - 1]!
    tube(
      b,
      [
        [tip[0], tip[1] + 0.02, tip[2], 0.055, 0.062, 0.95],
        [tip[0], Math.max(0.01, tip[1] - 0.1), tip[2] + 0.015, 0.066, 0.074, 1.0],
      ],
      limbSeg,
      leg.part,
      leg.piv,
      1.35,
    )
  }

  // 4. 连续流线拱形叠羽双翼（零尖刺！）
  sculptedWing(b, -1, mobile)
  sculptedWing(b, 1, mobile)

  // 5. 宽厚流体雕塑鬃毛与优美内收 S 形祥云凤尾
  const manePiv: [number, number, number] = [0, 1.65, 0.46]
  tube(
    b,
    [
      [0, 1.96, 0.56, 0.06, 0.08, 0.08],
      [0, 1.78, 0.40, 0.072, 0.10, 0.42],
      [0, 1.54, 0.28, 0.065, 0.095, 0.75],
      [0, 1.32, 0.22, 0.03, 0.045, 1.0],
    ],
    mobile ? 5 : 6,
    PART.MANE_TAIL,
    manePiv,
    1.05,
  )

  const tailPiv: [number, number, number] = [0, 1.12, -0.66]
  tube(
    b,
    [
      [0, 1.12, -0.66, 0.075, 0.08, 0.0],
      [0, 1.06, -0.84, 0.105, 0.095, 0.28],
      [0, 0.80, -0.94, 0.095, 0.085, 0.6],
      [0, 0.48, -0.86, 0.065, 0.06, 0.85],
      [0, 0.32, -0.78, 0.022, 0.022, 1.0],
    ],
    mobile ? 5 : 7,
    PART.MANE_TAIL,
    tailPiv,
    1.08,
  )

  // 6. 如意祥云化形团
  const cloudPiv: [number, number, number] = [0, 0, 0]
  const cw = mobile ? 7 : 10
  const ch = mobile ? 5 : 7
  addEllipsoid(b, 0, 0.08, 0, 0.54, 0.36, 0.44, cw, ch, PART.CLOUD, 0.2, 1.05, cloudPiv)
  addEllipsoid(b, 0.44, -0.02, 0.08, 0.38, 0.28, 0.34, cw, ch, PART.CLOUD, 0.5, 1.0, cloudPiv)
  addEllipsoid(b, -0.44, -0.02, -0.04, 0.40, 0.29, 0.34, cw, ch, PART.CLOUD, 0.6, 1.0, cloudPiv)
  addEllipsoid(b, 0.16, 0.22, -0.22, 0.34, 0.26, 0.30, cw, ch, PART.CLOUD, 0.8, 1.08, cloudPiv)

  // 7. 360° 醒目背光圣光大轮 + 脚下祥云金阵
  addSacredHalos(b, mobile)

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3))
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(b.part, 1))
  g.setAttribute('aSpan', new THREE.Float32BufferAttribute(b.span, 1))
  g.setAttribute('aShade', new THREE.Float32BufferAttribute(b.shade, 1))
  g.setAttribute('aPivot', new THREE.Float32BufferAttribute(b.pivot, 3))
  g.computeBoundingSphere()
  return g
}

export interface HorseSculptHandle {
  readonly mesh: THREE.Mesh
  readonly tri: number
  setSkin(skin: SkinId): void
  update(opts: {
    hx: number
    hy: number
    hz: number
    yaw: number
    pitch: number
    roll: number
    horseScale: number
    cx: number
    cy: number
    cz: number
    cloudScale: number
    time: number
    flight: number
    indoor: number
    energy: number
    night: number
  }): void
  dispose(): void
}

const VERT = /* glsl */ `
attribute float aPart;
attribute float aSpan;
attribute float aShade;
attribute vec3 aPivot;

uniform float uTime;
uniform float uFlight;
uniform float uHorseScale;
uniform float uCloudScale;
uniform float uHalo;
uniform vec3 uHorsePos;
uniform vec3 uCloudPos;
uniform vec3 uHorseRot;

varying vec3 vNormalW;
varying vec3 vPosW;
varying float vPart;
varying float vSpan;
varying float vShade;

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, s, -s, c);
}

vec3 applyHorseTransform(vec3 p) {
  p *= uHorseScale;
  p.xy = rot2(uHorseRot.z) * p.xy;
  p.yz = rot2(uHorseRot.y) * p.yz;
  p.xz = rot2(-uHorseRot.x) * p.xz;
  return p + uHorsePos;
}

vec3 applyHorseDir(vec3 n) {
  n.xy = rot2(uHorseRot.z) * n.xy;
  n.yz = rot2(uHorseRot.y) * n.yz;
  n.xz = rot2(-uHorseRot.x) * n.xz;
  return normalize(n);
}

void main() {
  vPart = aPart;
  vSpan = aSpan;
  vShade = aShade;

  vec3 pos = position;
  vec3 nor = normal;

  // 祥云部件
  if (aPart > 8.5 && aPart < 9.5) {
    float puff = 1.0 + 0.045 * sin(uTime * 2.6 + aSpan * 6.2831);
    vec3 cp = pos * vec3(1.25, 1.0, 1.25) * puff * uCloudScale;
    cp.xz = rot2(uTime * 0.35) * cp.xz;
    vec3 wpos = cp + uCloudPos;
    vPosW = wpos;
    vNormalW = normalize((modelMatrix * vec4(nor, 0.0)).xyz);
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wpos, 1.0);
    return;
  }

  // 底座旋转祥云金阵（落地展陈显，飞行时自动收起）
  if (aPart > 11.5) {
    vec3 rel = pos - aPivot;
    rel.xz = rot2(uTime * 0.45) * rel.xz;
    float gScale = (1.0 - uFlight) * smoothstep(0.15, 0.45, uHalo);
    pos = aPivot + rel * gScale;
  }

  // 立式 360° 背光圣光大轮
  if (aPart > 9.5 && aPart < 10.5) {
    vec3 rel = pos - aPivot;
    rel.xy = rot2(uTime * (0.45 + uFlight * 1.4)) * rel.xy;
    float hScale = mix(0.68, 1.06, uHalo) * step(0.1, uHalo) * (0.96 + 0.04 * sin(uTime * 2.4));
    pos = aPivot + rel * hScale;
  }

  // 连续流线双翼波浪扇动
  if (aPart > 1.5 && aPart < 3.5) {
    float side = aPart < 2.5 ? -1.0 : 1.0;
    float flapFreq = mix(1.9, 8.2, uFlight);
    float flapAmp = mix(0.08, 0.52, uFlight);
    float bend = sin(uTime * flapFreq - aSpan * 1.35) * flapAmp * (0.28 + 0.72 * aSpan);
    vec3 rel = pos - aPivot;
    rel.xy = rot2(side * bend) * rel.xy;
    rel.z -= uFlight * aSpan * 0.12;
    pos = aPivot + rel;
    nor.xy = rot2(side * bend) * nor.xy;
  }

  // 四蹄飞奔周期（落地时前左高抬蹄轻缓呼吸，起飞后四拍疾驰）
  if (aPart > 3.5 && aPart < 7.5) {
    float phaseOff = aPart < 4.5 ? 0.0 : aPart < 5.5 ? 0.85 : aPart < 6.5 ? 3.1 : 3.95;
    float idleLift = aPart < 4.5 ? sin(uTime * 1.9) * 0.07 : 0.0;
    float swing = mix(idleLift, sin(uTime * 9.2 + phaseOff) * 0.52, uFlight) * (0.25 + 0.75 * aSpan);
    vec3 rel = pos - aPivot;
    rel.yz = rot2(swing) * rel.yz;
    pos = aPivot + rel;
    nor.yz = rot2(swing) * nor.yz;
  }

  // 颈首微昂呼吸
  if (aPart > 0.5 && aPart < 1.5 || (aPart > 10.5 && aPart < 11.5)) {
    float nod = mix(sin(uTime * 1.8) * 0.035, sin(uTime * 8.2 + 0.5) * 0.09 - 0.05, uFlight);
    vec3 rel = pos - aPivot;
    rel.yz = rot2(nod * aSpan) * rel.yz;
    pos = aPivot + rel;
    nor.yz = rot2(nod * aSpan) * nor.yz;
  }

  // 鬃尾飘舞
  if (aPart > 7.5 && aPart < 8.5) {
    float wave = sin(uTime * mix(2.6, 11.0, uFlight) - aSpan * 3.2) * mix(0.025, 0.11, uFlight) * aSpan;
    pos.x += wave;
  }

  vec3 wpos = applyHorseTransform(pos);
  vec3 wnor = applyHorseDir(nor);
  vPosW = (modelMatrix * vec4(wpos, 1.0)).xyz;
  vNormalW = normalize((modelMatrix * vec4(wnor, 0.0)).xyz);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wpos, 1.0);
}
`

const FRAG = /* glsl */ `
uniform vec3 uBody;
uniform vec3 uShadow;
uniform vec3 uWingBase;
uniform vec3 uWingTip;
uniform vec3 uMane;
uniform vec3 uRim;
uniform float uGlow;
uniform float uIndoor;
uniform float uEnergy;
uniform float uNight;
uniform float uTime;

varying vec3 vNormalW;
varying vec3 vPosW;
varying float vPart;
varying float vSpan;
varying float vShade;

void main() {
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vPosW);
  // 厅内开启正面暖金补光（从观众镜头前上方照亮马身，绝不发黑发褐！）
  vec3 Lout = normalize(vec3(0.45, 0.80, 0.36));
  vec3 Lin = normalize(V + vec3(0.18, 0.55, 0.12));
  vec3 L = normalize(mix(Lout, Lin, uIndoor));
  float ndl = dot(N, L) * 0.5 + 0.5;
  float shadeBand = mix(ndl, smoothstep(0.20, 0.78, ndl), 0.52);
  float fresnel = pow(1.0 - max(0.0, dot(N, V)), 2.3);

  if (vPart > 8.5 && vPart < 9.5) {
    vec3 cCol = mix(vec3(0.76, 0.84, 0.88), vec3(0.98, 0.96, 0.90), shadeBand);
    gl_FragColor = vec4(mix(cCol, uRim, fresnel * 0.38), 1.0);
    return;
  }

  // 背光圣光大轮 & 底座金阵（高饱和真鎏金金属色阶 + 流光波纹，室内外永不过曝成死白纸环！）
  if ((vPart > 9.5 && vPart < 10.5) || vPart > 11.5) {
    float shimmer = 0.5 + 0.5 * sin(uTime * 3.4 + vSpan * 18.84);
    vec3 bronzeEdge = vec3(0.46, 0.24, 0.05);
    vec3 pureGold = mix(vec3(0.90, 0.65, 0.16), uWingTip, 0.22);
    vec3 brightGold = vec3(0.98, 0.82, 0.34);
    float band = clamp(0.32 + 0.52 * shadeBand + 0.18 * shimmer, 0.0, 1.0);
    vec3 col = mix(bronzeEdge, mix(pureGold, brightGold, shimmer * 0.65), band);
    col *= 0.88 + uIndoor * 0.14 + uEnergy * 0.10;
    gl_FragColor = vec4(min(col, vec3(0.98, 0.84, 0.42)), 1.0);
    return;
  }

  // 黑曜骏目
  if (vPart > 10.5 && vPart < 11.5) {
    float spec = pow(max(0.0, dot(reflect(-L, N), V)), 28.0);
    gl_FragColor = vec4(vec3(0.07, 0.06, 0.08) + vec3(0.95, 0.92, 0.84) * spec, 1.0);
    return;
  }

  vec3 baseCol = uBody;
  float wingBonus = 0.0;
  if (vPart > 1.5 && vPart < 3.5) {
    baseCol = mix(uWingBase, uWingTip, smoothstep(0.18, 0.96, vSpan));
    wingBonus = smoothstep(0.5, 1.0, vSpan) * (0.14 + uEnergy * 0.20);
  } else if ((vPart > 7.5 && vPart < 8.5) || vShade > 1.25) {
    baseCol = mix(uMane, uWingTip, 0.35 + 0.35 * vSpan);
    wingBonus = 0.08;
  }

  // 自适应亮度保护：深色/金马在暗厅温润提亮，浅色青玉马严格压控防死白过曝，保住胸颈雕塑立体明暗
  float luma = dot(baseCol, vec3(0.299, 0.587, 0.114));
  float lightProtect = mix(1.0, 0.42, smoothstep(0.38, 0.82, luma));
  vec3 outShadow = mix(uShadow * 0.72, baseCol * uShadow * 1.12, 0.48);
  vec3 inShadow = mix(uShadow * 0.66, baseCol * 0.48, 0.45);
  vec3 darkTone = mix(outShadow, inShadow, uIndoor);
  vec3 lit = mix(darkTone, baseCol * clamp(vShade, 0.84, 1.08), shadeBand);
  float spec = pow(max(0.0, dot(normalize(L + V), N)), 24.0) * (0.20 + uIndoor * 0.12 * lightProtect);
  vec3 rimTint = mix(uShadow * 0.55, uRim, clamp(uIndoor * 0.85 + uNight * 0.55 + uEnergy * 0.45, 0.0, 1.0));
  float glowAmt = uGlow * lightProtect + uIndoor * 0.30 * lightProtect + uNight * 0.16 + uEnergy * 0.18 * lightProtect + wingBonus;
  vec3 col = lit * (0.86 + glowAmt * 0.36) + uRim * spec + rimTint * (fresnel * mix(0.24, 0.36 * lightProtect + 0.10, uIndoor));
  // 柔和胶片曲线杜绝 #FFFFFF 爆白
  col = col / (vec3(1.0) + col * 0.24);
  gl_FragColor = vec4(min(col, vec3(0.95)), 1.0);
}
`

export function createHorseSculpt(mobile: boolean, hallCenter: THREE.Vector3, initialSkin: SkinId = 'jade'): HorseSculptHandle {
  const geo = buildHorseSculptGeometry(mobile)
  geo.boundingSphere = new THREE.Sphere(hallCenter.clone(), 36)
  const tri = Math.round(geo.attributes.position.count / 3)

  const pal = SKIN_PALETTES[initialSkin]
  const mat = new THREE.ShaderMaterial({
    name: 'china.shenma-horse-mat',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: { value: 0 },
      uFlight: { value: 0 },
      uHorseScale: { value: 1 },
      uCloudScale: { value: 0 },
      uHalo: { value: pal.halo },
      uHorsePos: { value: new THREE.Vector3() },
      uCloudPos: { value: new THREE.Vector3() },
      uHorseRot: { value: new THREE.Vector3() },
      uBody: { value: new THREE.Color(pal.body) },
      uShadow: { value: new THREE.Color(pal.shadow) },
      uWingBase: { value: new THREE.Color(pal.wingBase) },
      uWingTip: { value: new THREE.Color(pal.wingTip) },
      uMane: { value: new THREE.Color(pal.mane) },
      uRim: { value: new THREE.Color(pal.rim) },
      uGlow: { value: pal.glow },
      uIndoor: { value: 0 },
      uEnergy: { value: 0 },
      uNight: { value: 0 },
    },
  })

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'china.shenma-horse'
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  mesh.frustumCulled = false

  return {
    mesh,
    tri,
    setSkin(skin) {
      const p = SKIN_PALETTES[skin] ?? SKIN_PALETTES.jade
      mat.uniforms.uBody.value.setHex(p.body)
      mat.uniforms.uShadow.value.setHex(p.shadow)
      mat.uniforms.uWingBase.value.setHex(p.wingBase)
      mat.uniforms.uWingTip.value.setHex(p.wingTip)
      mat.uniforms.uMane.value.setHex(p.mane)
      mat.uniforms.uRim.value.setHex(p.rim)
      mat.uniforms.uHalo.value = p.halo
      mat.uniforms.uGlow.value = p.glow
    },
    update(o) {
      mat.uniforms.uHorsePos.value.set(o.hx, o.hy, o.hz)
      mat.uniforms.uCloudPos.value.set(o.cx, o.cy, o.cz)
      mat.uniforms.uHorseRot.value.set(o.yaw, o.pitch, o.roll)
      mat.uniforms.uHorseScale.value = o.horseScale
      mat.uniforms.uCloudScale.value = o.cloudScale
      mat.uniforms.uTime.value = o.time
      mat.uniforms.uFlight.value = o.flight
      mat.uniforms.uIndoor.value = o.indoor
      mat.uniforms.uEnergy.value = o.energy
      mat.uniforms.uNight.value = o.night
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
