/**
 * 极限旋转本体（大摆锤），对照笑满天实拍 chinatown_rides_baidu_08；片区 lands/china/rides.ts 只留站台 / 围栏 / 招牌和骨登记。
 * - 橙红 A 字架（常驻层）：渐缩方腿 + 两道横撑 + 横轴金盖；腿外红绿月牙鳍、鳍缘灯泡（夜里沿腿往上跑）。
 * - 黄梯臂（骨 #2，只随摆）：渐缩双黄轨 + 灰紫扁踏板横档，顶轴毂金盖；黄底横梁 + 红钟罩扣在车盘轴承上（钟罩不自转）。
 * - 车盘（骨 #1，摆 + 自转）：黄碗 + 紫红火舌纹、腰带与防撞沿（照实拍）；深灰踏面 + 黄警示环；座背后红鼓 + 金箍 + 绿琉璃盔顶。
 * - 朝外座：红色玻璃钢桶椅（头枕、侧翼）+ 藏青软垫 + 细钢立柱 + 黄色过肩压杠（藏青护肩、胸前一对横向藏青握把）。
 * 座位尺寸与骑手（rider.ts）互锁：软垫顶 = SPIN_SEAT_Y + 0.22（骨盆落座面），握把中心 = SPIN_GRIP。
 */
import * as THREE from 'three'
import type {Kit} from '../../../kit.ts'
import {SPIN_RIG} from '../../lands/china/spec.ts'
import {SPIN_SEAT_Y} from './seat.ts'

const YEL = 0xf2b705
const PLUM = 0x5a2250
const RED = 0xc42a2a
const NAVY = 0x23305e
const STEEL = 0x262a33
const FLOOR = 0x3b3e45
const GOLD = 0xd9a63a
const LEG = 0xd2462a
const FIN = [0xc8282c, 0x2f8a3c] as const
const BULB = 0xfff4d6
const STONE = 0x8e8a82
const ROOF = 0x2a6f3e
const RUNG = 0x5d5670
const PI = Math.PI
const TAU = PI * 2

/** A 字架平面离摆面（m）：车盘 + 乘客外沿 ≤ 4.1；站台雨棚在 x ±5 内，架腿到雨棚高时已在 x ±8.7 外。 */
export const SPIN_AZ = 5.0
/** A 字架脚离摆心（m）。 */
export const SPIN_FOOT = 12
/** 梯臂长（轴心 → 底横梁）：底横梁在盘心上 2.3 m。 */
export const SPIN_ARM_L = SPIN_RIG.R - SPIN_RIG.hOff - 2.3
/** 握把中心（座位局部：x 左右、y 高、z 朝盘外离座心）：rider.ts 双手握这里。 */
export const SPIN_GRIP = {x: 0.2, y: SPIN_SEAT_Y + 0.65, z: 0.3} as const
/** 座椅外形（座位局部）：靠背外皮 z、侧翼半宽（rider / 测试用来核净空）。 */
export const SPIN_SHELL = {backZ: -0.56, halfW: 0.32, top: SPIN_SEAT_Y + 1.2} as const

const OCTA = new THREE.OctahedronGeometry(1)
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const Z_AXIS = new THREE.Vector3(0, 0, 1)

function bulb(k: Kit, r: number, x: number, y: number, z: number): void {
  k.geo(BULB, OCTA, x, y, z, 0, 0, 0, r, false)
}

/** a → b 渐缩方梁：a 端截面 w × d，b 端等比缩放 t；d 轴取 depth 去掉梁轴分量。 */
function taper(
  a: THREE.Vector3,
  b: THREE.Vector3,
  w: number,
  d: number,
  t: number,
  depth: THREE.Vector3,
): THREE.BufferGeometry {
  const len = a.distanceTo(b)
  const g = new THREE.BoxGeometry(w, len, d)
  const p = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * t, p.getY(i), p.getZ(i) * t)
  g.computeVertexNormals()
  const y = new THREE.Vector3().subVectors(b, a).normalize()
  const z = depth.clone().addScaledVector(y, -depth.dot(y)).normalize()
  const x = new THREE.Vector3().crossVectors(y, z)
  return g.applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z).setPosition(a.clone().lerp(b, 0.5)))
}

/** 回转面：剖面点 (r, y) 按 y 升 / 往里收的顺序给，正面朝外 / 朝上。 */
function lathe(pts: readonly (readonly [number, number])[], seg: number): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    pts.map(([r, y]) => new THREE.Vector2(r, y)),
    seg,
  )
}

/** 过点样条圆管。 */
function tube(
  pts: readonly (readonly [number, number, number])[],
  r: number,
  seg: number,
  rad: number,
): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => V(x, y, z))), seg, r, rad, false)
}

/** 闭合折线切一次角（Chaikin）：玻璃钢件的圆润外廓。 */
function smooth(pts: readonly (readonly [number, number])[], keep: ReadonlySet<number> = new Set()): THREE.Vector2[] {
  const out: THREE.Vector2[] = []
  for (const [i, [x0, y0]] of pts.entries()) {
    const [x1, y1] = pts[(i + 1) % pts.length] ?? [x0, y0]
    if (keep.has(i)) out.push(new THREE.Vector2(x0, y0))
    else out.push(new THREE.Vector2(0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1))
    out.push(new THREE.Vector2(0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1))
  }
  return out
}

/**
 * 侧剖面（座位局部 z 朝外 = 剖面 x，高 = 剖面 y）沿左右挤出宽 w，居中于 x = 0；bevel = 圆角（桌面档）。
 * ExtrudeGeometry 沿 +Z 挤：先移中再绕 y 转 −90°，剖面 x → 局部 z、挤出方向 → 局部 −x。
 */
function sideExtrude(outline: THREE.Vector2[], w: number, bevel: number, x = 0): THREE.BufferGeometry {
  const opts: THREE.ExtrudeGeometryOptions = {
    depth: w,
    curveSegments: 2,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
  }
  return new THREE.ExtrudeGeometry(new THREE.Shape(outline), opts)
    .translate(0, 0, -w / 2)
    .rotateY(-PI / 2)
    .translate(x, 0, 0)
}

export interface Part {
  readonly c: number
  readonly g: THREE.BufferGeometry
}

/** 一只座（座位局部系，原点 = 座心盘面高 y 0，z 朝盘外）；24 座共用模板。 */
export function seatParts(D: boolean): Part[] {
  const y0 = SPIN_SEAT_Y
  const bev = D ? 0.025 : 0
  // 桶椅壳：后背微仰 + 头枕 + 座盆前缘上卷；软垫贴在前面
  const shell = smooth(
    [
      [-0.52, y0 + 0.03],
      [-0.56, y0 + 0.95],
      [-0.54, y0 + 1.13],
      [-0.44, y0 + 1.15],
      [-0.42, y0 + 0.92],
      [-0.39, y0 + 0.35],
      [-0.33, y0 + 0.18],
      [0.18, y0 + 0.19],
      [0.27, y0 + 0.15],
      [0.22, y0 + 0.07],
      [-0.38, y0 + 0.03],
    ],
    new Set([0, 10]),
  )
  const pad = smooth(
    [
      [-0.425, y0 + 0.9],
      [-0.37, y0 + 0.91],
      [-0.34, y0 + 0.34],
      [-0.27, y0 + 0.225],
      [0.14, y0 + 0.23],
      [0.17, y0 + 0.195],
      [-0.3, y0 + 0.18],
      [-0.39, y0 + 0.32],
    ],
    new Set([5, 6]),
  )
  const wing = (
    [
      [-0.52, y0 + 0.05],
      [-0.55, y0 + 0.74],
      [-0.47, y0 + 0.8],
      [-0.3, y0 + 0.5],
      [0.04, y0 + 0.31],
      [0.2, y0 + 0.22],
      [0.16, y0 + 0.08],
    ] as const
  ).map(([x, y]) => new THREE.Vector2(x, y))
  const parts: Part[] = [
    {c: RED, g: sideExtrude(shell, 0.54, bev)},
    {c: NAVY, g: sideExtrude(pad, 0.44, 0)},
    {c: STEEL, g: new THREE.CylinderGeometry(0.07, 0.11, y0 - 0.22, D ? 6 : 4).translate(0, (y0 + 0.36) / 2, -0.16)},
  ]
  if (D) for (const e of [-1, 1]) parts.push({c: RED, g: sideExtrude(wing, 0.035, 0, e * (0.27 + bev))})
  // 过肩压杠：两股从头枕后上方的轴翻过肩、贴胸下到腹前横杆；护肩包藏青软套；握把从胸前伸到 SPIN_GRIP
  const tseg = D ? 8 : 5
  const trad = D ? 5 : 4
  const G = SPIN_GRIP
  for (const e of [-1, 1]) {
    const prong: [number, number, number][] = [
      [e * 0.11, y0 + 1.16, -0.49],
      [e * 0.17, y0 + 1.08, -0.31],
      [e * 0.19, y0 + 0.95, -0.12],
      [e * 0.18, y0 + 0.76, 0.03],
      [e * 0.15, y0 + 0.57, 0.13],
      [e * 0.12, y0 + 0.47, 0.19],
    ]
    parts.push({c: YEL, g: tube(prong, 0.042, tseg, trad)})
    if (D) parts.push({c: NAVY, g: tube(prong.slice(1, 4), 0.07, 4, trad)})
    parts.push({
      c: YEL,
      g: tube(
        [
          [e * 0.18, G.y + 0.03, 0.07],
          [e * 0.22, G.y + 0.01, 0.19],
          [e * (G.x + 0.08), G.y, G.z],
        ],
        0.026,
        3,
        trad,
      ),
    })
    parts.push({
      c: NAVY,
      g: new THREE.CylinderGeometry(0.032, 0.032, 0.1, trad).rotateZ(PI / 2).translate(e * G.x, G.y, G.z),
    })
  }
  parts.push({
    c: YEL,
    g: tube(
      [
        [-0.12, y0 + 0.47, 0.19],
        [0, y0 + 0.45, 0.21],
        [0.12, y0 + 0.47, 0.19],
      ],
      0.045,
      D ? 4 : 3,
      trad,
    ),
  })
  if (D)
    parts.push({
      c: STEEL,
      g: new THREE.CylinderGeometry(0.06, 0.06, 0.34, trad).rotateZ(PI / 2).translate(0, y0 + 1.16, -0.49),
    })
  return parts
}

/** 碗底火舌：从黄带往盘底舔的黄三角，略旋（转起来像实拍的火焰斑）；每舌 5 △，贴碗面外 1.5 cm。 */
function flameGeo(n: number): THREE.BufferGeometry {
  // 碗面直段（r, y）：(1.05, −1.5) → (2.45, −0.78)，外法线 (0.457, −0.889)
  const at = (u: number, a: number, out: THREE.Vector3) => {
    const r = 1.05 + 1.4 * u + 0.457 * 0.015
    return out.set(Math.sin(a) * r, -1.5 + 0.72 * u - 0.889 * 0.015, Math.cos(a) * r)
  }
  const rows: readonly (readonly [number, number, number])[] = [
    [1, 1, 0],
    [0.8, 0.72, 0.03],
    [0.56, 0.38, 0.08],
    [0.26, 0, 0.15],
  ]
  const pos: number[] = []
  const nrm = new THREE.Vector3()
  const ab = new THREE.Vector3()
  const ac = new THREE.Vector3()
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ang: number) => {
    nrm.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a))
    const outward = Math.sin(ang) * 0.457 * nrm.x - 0.889 * nrm.y + Math.cos(ang) * 0.457 * nrm.z
    const [p, q] = outward >= 0 ? [b, c] : [c, b]
    pos.push(a.x, a.y, a.z, p.x, p.y, p.z, q.x, q.y, q.z)
  }
  const hw = (TAU / n) * 0.27
  const L = [V(0, 0, 0), V(0, 0, 0)]
  const R = [V(0, 0, 0), V(0, 0, 0)]
  for (let i = 0; i < n; i++) {
    const a0 = (i + 0.5) * (TAU / n)
    for (let k = 0; k < rows.length - 1; k++) {
      const [u0, w0, s0] = rows[k] ?? [1, 1, 0]
      const [u1, w1, s1] = rows[k + 1] ?? [0, 0, 0]
      at(u0, a0 + s0 - w0 * hw, L[0] ?? V(0, 0, 0))
      at(u0, a0 + s0 + w0 * hw, R[0] ?? V(0, 0, 0))
      at(u1, a0 + s1 - w1 * hw, L[1] ?? V(0, 0, 0))
      at(u1, a0 + s1 + w1 * hw, R[1] ?? V(0, 0, 0))
      const [l0, r0, l1, r1] = [L[0], R[0], L[1], R[1]] as THREE.Vector3[]
      if (!l0 || !r0 || !l1 || !r1) continue
      tri(l0, r0, r1, a0)
      if (w1 > 0) tri(l0, r1, l1, a0)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/**
 * 车盘（骨 #1 局部系：原点 = 盘心，踏面 y 0.3，座位 slot i 在方位 i / n · 2π、半径 seatR、朝外）。
 * 碗底 / 黄带 / 红沿 / 踏面 / 中鼓 / 盔顶都是回转面；座椅按模板逐座摆。
 */
export function drawSpinGondola(bk: Kit, D: boolean, nSeat: number): void {
  const {discR, seatR} = SPIN_RIG
  const seg = D ? 40 : 24
  const rim = discR + 0.08
  bk.geo(
    YEL,
    lathe(
      [
        [0.001, -1.66],
        [0.62, -1.63],
        [1.05, -1.5],
        [2.45, -0.78],
      ],
      seg,
    ),
  )
  bk.geo(
    PLUM,
    lathe(
      [
        [2.45, -0.78],
        [2.78, -0.6],
      ],
      seg,
    ),
  )
  bk.geo(
    YEL,
    lathe(
      [
        [2.78, -0.6],
        [3.1, -0.44],
        [3.5, -0.22],
        [3.7, -0.06],
      ],
      seg,
    ),
  )
  bk.geo(
    PLUM,
    lathe(
      [
        [3.7, -0.06],
        [rim, 0.08],
        [rim - 0.01, 0.24],
        [discR - 0.02, 0.34],
        [discR - 0.12, 0.3],
      ],
      seg,
    ),
  )
  bk.geo(
    YEL,
    lathe(
      [
        [discR - 0.12, 0.3],
        [3.38, 0.3],
      ],
      seg,
    ),
  )
  bk.geo(
    FLOOR,
    lathe(
      [
        [3.38, 0.3],
        [2.58, 0.3],
      ],
      seg,
    ),
  )
  bk.geo(PLUM, flameGeo(D ? 24 : 12))
  // 座背后的中鼓（红）+ 金箍 + 绿琉璃盔顶 + 金口 + 轴承盖（梯臂红钟罩扣在上面）
  bk.geo(
    RED,
    lathe(
      [
        [2.58, 0.3],
        [2.6, 0.9],
        [2.58, 1.48],
      ],
      seg,
    ),
  )
  bk.geo(
    GOLD,
    lathe(
      [
        [2.58, 1.48],
        [2.66, 1.54],
        [2.66, 1.62],
        [2.62, 1.66],
      ],
      seg,
    ),
  )
  bk.geo(
    ROOF,
    lathe(
      [
        [2.62, 1.66],
        [2.2, 1.75],
        [1.6, 1.86],
        [1.12, 1.99],
        [0.9, 2.08],
      ],
      seg,
    ),
  )
  bk.geo(
    GOLD,
    lathe(
      [
        [0.9, 2.08],
        [0.9, 2.15],
        [0.8, 2.18],
        [0.001, 2.18],
      ],
      D ? 20 : 12,
    ),
  )
  const parts = seatParts(D)
  for (let i = 0; i < nSeat; i++) {
    const a = (i / nSeat) * TAU
    const sk = bk.at(Math.sin(a) * seatR, 0, Math.cos(a) * seatR, a)
    for (const p of parts) sk.geo(p.c, p.g, 0, 0, 0, 0, 0, 0, 1, false)
  }
}

/** 黄梯臂（骨 #2 局部系：原点 = 摆轴心，臂沿 −y；只随摆）。 */
export function drawSpinArm(ak: Kit, D: boolean): void {
  const AL = SPIN_ARM_L
  for (const z of [-0.9, 0.9]) ak.geo(YEL, taper(V(0, -AL, z), V(0, 0, z), 0.36, 0.28, 1.4, Z_AXIS))
  const nr = D ? 13 : 7
  for (let i = 1; i <= nr; i++) ak.box(RUNG, 0.1, 0.34, 1.6, 0, -(i / (nr + 1)) * AL, 0)
  // 顶轴毂 + 两侧金盖
  ak.cyl(STEEL, 0.7, 0.7, 2.4, D ? 16 : 10, 0, 0, -1.2, 0, PI / 2)
  for (const z of [-1.32, 1.2]) ak.cyl(GOLD, 0.82, 0.82, 0.12, D ? 16 : 10, 0, 0, z, 0, PI / 2)
  // 底横梁 + 红钟罩 + 金箍（钟罩底口 = 车盘轴承盖顶）
  ak.cyl(YEL, 0.26, 0.26, 2.2, D ? 10 : 6, 0, -AL + 0.08, -1.1, 0, PI / 2)
  const seg = D ? 20 : 12
  ak.geo(
    RED,
    lathe(
      [
        [0.86, -0.15],
        [0.82, 0.02],
        [0.62, 0.2],
        [0.38, 0.34],
        [0.001, 0.38],
      ],
      seg,
    ),
    0,
    -AL,
    0,
  )
  ak.geo(
    GOLD,
    lathe(
      [
        [0.9, -0.17],
        [0.9, -0.07],
      ],
      seg,
    ),
    0,
    -AL,
    0,
  )
}

/** 月牙鳍（A 字架平面 xy 内）：两尖在 (x0, y0) / (x1, y1)，向 (nx, ny) 鼓 w；厚 depth 居中于 z = 0。 */
function spinFin(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  nx: number,
  ny: number,
  w: number,
  depth: number,
): THREE.BufferGeometry {
  const n = 8
  const pt = (s: number, k: number) => {
    const b = 4 * s * (1 - s) * w * k
    return new THREE.Vector2(x0 + (x1 - x0) * s + nx * b, y0 + (y1 - y0) * s + ny * b)
  }
  const pts: THREE.Vector2[] = []
  for (let i = 0; i <= n; i++) pts.push(pt(i / n, 1))
  for (let i = n - 1; i >= 1; i--) pts.push(pt(i / n, 0.36))
  return new THREE.ExtrudeGeometry(new THREE.Shape(pts), {depth, bevelEnabled: false, curveSegments: 1}).translate(
    0,
    0,
    -depth / 2,
  )
}

/**
 * A 字架（片区局部系：原点 = 摆心地面，摆面 xy，两榀在 z ±SPIN_AZ）。st = 常驻层，ground = 近景层（脚墩），chase = 跑马灯桶。
 */
export function drawSpinFrame(st: Kit, ground: Kit, chase: Kit, D: boolean): void {
  const CY = SPIN_RIG.bottomY + SPIN_RIG.R
  const TOP = CY + 0.4
  const xAt = (y: number) => SPIN_FOOT + (0.6 - SPIN_FOOT) * (y / TOP)
  const legLen = Math.hypot(SPIN_FOOT - 0.6, TOP)
  const dx = (0.6 - SPIN_FOOT) / legLen
  const dy = TOP / legLen
  const fins: readonly (readonly [number, number])[] = D
    ? [
        [0.1, 0.35],
        [0.39, 0.64],
        [0.68, 0.9],
      ]
    : [
        [0.18, 0.47],
        [0.55, 0.84],
      ]
  const finBulbs = D ? [0.2, 0.4, 0.6, 0.8] : [0.25, 0.5, 0.75]
  const cs = D ? 16 : 10
  st.cyl(0x4a4f5a, 0.42, 0.42, 2 * SPIN_AZ, 10, 0, CY, -SPIN_AZ, 0, PI / 2)
  let leg = 0
  for (const e of [-1, 1]) {
    const z = e * SPIN_AZ
    st.cyl(STEEL, 0.78, 0.78, 1.3, cs, 0, CY, z - 0.65, 0, PI / 2)
    st.cyl(GOLD, 0.6, 0.6, 0.14, cs, 0, CY, e > 0 ? z + 0.65 : z - 0.79, 0, PI / 2)
    for (const y of [8.2, 14]) st.beam(LEG, V(-xAt(y), y, z), V(xAt(y), y, z), 0.28, 0.26)
    for (const sx of [-1, 1]) {
      st.geo(LEG, taper(V(sx * SPIN_FOOT, 0, z), V(sx * 0.6, TOP, z), 0.98, 0.7, 0.62, Z_AXIS))
      ground.block(STONE, 1.8, 0.35, 1.0, sx * SPIN_FOOT, -0.05, z)
      ground.box(STEEL, 1.15, 0.06, 0.8, sx * SPIN_FOOT, 0.33, z)
      // 架外法向（腿平面内，背离 A 字中线）
      const ldx = sx * dx
      const nx = sx * dy
      const ny = -sx * ldx
      for (const [fi, [u0, u1]] of fins.entries()) {
        const bx = (u: number) => sx * SPIN_FOOT + ldx * legLen * u + nx * 0.3
        const by = (u: number) => dy * legLen * u + ny * 0.3
        const w = 1.25
        st.geo(FIN[(leg + fi) % 2] ?? LEG, spinFin(bx(u0), by(u0), bx(u1), by(u1), nx, ny, w, 0.16), 0, 0, z)
        for (const sb of finBulbs) {
          const u = u0 + (u1 - u0) * sb
          const out = 4 * sb * (1 - sb) * w + 0.06
          chase.phase = u
          bulb(chase, 0.22, bx(u) + nx * out, by(u) + ny * out, z)
        }
        if (D)
          for (const sb of [0.3, 0.5, 0.7]) {
            const u = u0 + (u1 - u0) * sb
            const out = 2.2 * sb * (1 - sb) * w + 0.04
            chase.phase = u
            bulb(chase, 0.2, bx(u) + nx * out, by(u) + ny * out, z)
          }
      }
      leg++
    }
  }
  chase.phase = 0
}
