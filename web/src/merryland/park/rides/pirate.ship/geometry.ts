/**
 * 海盗船码头陈设几何（12-10 重做：删 V3 叠画的第二条帆船 / 战帆 / 克拉肯 / 漩涡 / GPU 粒子与 shaders.ts 材质，
 * 船体只留片区 lands/pirate/rides.ts 那一条；码头删宝箱 / 礼炮 / 悬赏亭与发光琥珀）。
 *
 * drawUpgradedDock / drawUpgradedParrot / drawUpgradedWings 供 index.ts 画进现有静态桶（0 额外 DC）。
 */
import * as THREE from 'three'
import {floorAt} from '../../../collision.ts'
import type {Kit} from '../../../kit.ts'
import {rideHeightK} from '../../life/ride-phase.ts'
import type {PirateLayout} from './index.ts'

const WOOD = 0x3d2314
const WOOD_L = 0x5a3a22
const RED = 0xa8241d
const GOLD = 0xc9922c
const GOLD_HI = 0xf4d678
const IVORY = 0xf0e4ca
/** 票根藏青（--mld-navy #1c2b55）。 */
const NAVY = 0x1c2b55
const IRON = 0x252220
const ROPE = 0xc9a86a
const PARROT_BLUE = 0x2f5fa8

const TAU = Math.PI * 2

const SHIP_C: readonly [number, number] = [82, -28]
const DECK = 1.2

/** 三角彩旗（1△ / 面，owned 几何合批后释放）。 */
function bunting(k: Kit, a: THREE.Vector3, b: THREE.Vector3, sag: number, n: number): void {
  const colors = [RED, IVORY, NAVY, GOLD]
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n
    const x = a.x + (b.x - a.x) * u
    const y = a.y + (b.y - a.y) * u - sag * Math.sin(Math.PI * u)
    const z = a.z + (b.z - a.z) * u
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.14, 0, 0, 0.14, 0, 0, 0, -0.3, 0], 3))
    g.computeVertexNormals()
    k.geo(colors[i % colors.length], g, x, y, z, Math.atan2(b.x - a.x, b.z - a.z))
  }
}

/** 悬链线弧垂波浪帆布条（替代死板方盒）：8 段折线贴合弧垂 + 两道红条纹。 */
function catenaryCanopy(k: Kit, a: THREE.Vector3, b: THREE.Vector3, width: number, y: number): void {
  const SEG = 8
  const dx = b.x - a.x
  const dz = b.z - a.z
  const len = Math.hypot(dx, dz)
  const ry = Math.atan2(dx, dz)
  const sagAt = (u: number) => 0.42 * Math.sin(Math.PI * u) + 0.07 * Math.sin(u * Math.PI * 3)
  for (let i = 0; i < SEG; i++) {
    const u0 = i / SEG
    const u1 = (i + 1) / SEG
    const um = (u0 + u1) / 2
    const x = a.x + dx * um
    const z = a.z + dz * um
    const yy = y - sagAt(um)
    const slope = ((sagAt(u0) - sagAt(u1)) / len) * SEG
    const p = k.at(x, yy, z, ry, Math.atan(slope), 0)
    p.box(IVORY, width, 0.05, len / SEG + 0.06, 0, 0, 0)
    for (const f of [-0.28, 0.28]) p.box(RED, width * 0.12, 0.06, len / SEG + 0.06, f * width, 0.006, 0)
  }
}

/**
 * 码头陈设（世界系，画进 index.ts 静态桶）：A 字架底柱法兰 + 船锚、枢轴饰盘（真船顶上那只金色轮毂）、
 * 排队区悬链帆布遮阳篷 + 三角彩旗、酒桶 / 缆桩。
 */
export function drawUpgradedDock(k: Kit, layout: PirateLayout, mobile: boolean): void {
  const K = rideHeightK('pirateShip')
  const seg = mobile ? 6 : 8
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  // A 字架 4 根底柱脚部铸铁铆钉法兰包座 + 船锚
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = SHIP_C[0] + sx * 8.2 * K
      const z = SHIP_C[1] + sz * 3.0 * K
      const y = DECK
      k.cyl(IRON, 1.0, 1.1, 0.28, seg, x, y, z)
      if (!mobile)
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * TAU
          k.ball(0x4a4642, 0.07, x + Math.sin(a) * 0.85, y + 0.28, z + Math.cos(a) * 0.85, 4, 3)
        }
      // 锻铁巨型船锚：落于 A 字架外侧安全台面（x∈[71.47, 92.53]，z∈[-33.35, -22.65]，100% 在平台内且远离楼梯与栏杆！）
      const ax = x - sx * 0.95
      const az = z + sz * 1.15
      const anc = k.at(ax, y, az, sx > 0 ? Math.PI : 0, 0, 0)
      anc.cyl(IRON, 0.085, 0.08, 1.55, 6, 0, 0.08, 0, 0, 0, 0.18)
      anc.box(WOOD, 0.14, 0.14, 0.92, -0.22, 1.32, 0)
      anc.at(0.05, 0.2, 0, 0, 0, Math.PI / 2).cyl(IRON, 0.075, 0.075, 0.98, 6, 0, 0, 0)
      for (const e of [-1, 1]) anc.at(0.05, 0.2, e * 0.48, 0, e * 0.85, 0).cone(IRON, 0.13, 0.52, 5, 0, 0, 0)
      anc.cyl(GOLD, 0.18, 0.18, 0.07, 8, -0.28, 1.62, 0, 0, Math.PI / 2, 0, true)
    }
  }
  // A 字架顶部枢轴古铜舵轮罗盘冠冕
  const py = DECK + 17 * K
  k.at(SHIP_C[0], py + 0.75, SHIP_C[1], 0, Math.PI / 2, 0).cyl(GOLD, 0.52, 0.52, 0.1, seg, 0, 0, 0)
  k.ball(GOLD_HI, 0.16, SHIP_C[0], py + 0.75, SHIP_C[1], 6, 4)
  if (!mobile)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU
      k.beam(
        GOLD,
        V(SHIP_C[0], py + 0.75, SHIP_C[1]),
        V(SHIP_C[0] + Math.sin(a) * 0.72, py + 0.75 + Math.cos(a) * 0.72, SHIP_C[1]),
        0.05,
      )
    }
  // 排队区：悬链线弧垂波浪大帆布遮阳篷（用 floorAt 精准立在 1.2 m 平台面，垂底 ≥ 3.0 m 绝不压头！）
  const m = layout.maze
  if (m) {
    const P = layout.posts
    const rectAt = (s: number, t: number): [number, number] => [
      m.o[0] + m.u[0] * s + m.v[0] * t,
      m.o[1] + m.u[1] * s + m.v[1] * t,
    ]
    const yTop = floorAt(...rectAt(m.depth / 2, m.width / 2)) + 3.55
    for (const [s0, s1] of [
      [0, m.depth / 2],
      [m.depth / 2, m.depth],
    ] as const) {
      const [ax, az] = rectAt(s0 + 0.15, m.width / 2)
      const [bx, bz] = rectAt(s1 - 0.15, m.width / 2)
      catenaryCanopy(k, V(ax, yTop, az), V(bx, yTop, bz), m.width + 0.4, yTop)
    }
    for (let i = 0; i + 1 < P.length; i += 2) {
      const pa = P[i]
      const pb = P[i + 1]
      if (!pa || !pb) continue
      const ya = floorAt(pa[0], pa[1]) + 3.5
      const yb = floorAt(pb[0], pb[1]) + 3.5
      bunting(k, V(pa[0], ya, pa[1]), V(pb[0], yb, pb[1]), 0.32, mobile ? 3 : 6)
    }
  }
  // 外沿陈设升级：鼓腹橡木酒桶 / 铸铁棘轮缆桩（全部用 floorAt 贴合平台面）
  for (const pr of layout.props) {
    const [x, z] = pr.at
    const y = floorAt(x, z)
    const p = k.at(x, y, z, pr.ry)
    if (pr.kind === 'barrels') {
      const put = (bx: number, by: number, bz: number) => {
        p.cyl(WOOD_L, 0.26, 0.3, 0.26, seg, bx, by, bz)
        p.cyl(WOOD, 0.3, 0.34, 0.28, seg, bx, by + 0.26, bz)
        p.cyl(WOOD_L, 0.34, 0.26, 0.26, seg, bx, by + 0.54, bz)
        if (!mobile) for (const hy of [0.2, 0.56]) p.cyl(IRON, 0.345, 0.345, 0.05, seg, bx, by + hy, bz, 0, 0, 0, true)
      }
      put(-0.34, 0, 0)
      put(0.34, 0, 0)
      put(0, 0.79, 0)
    } else if (pr.kind === 'bollard') {
      p.cyl(IRON, 0.2, 0.17, 0.72, seg, 0, 0, 0)
      p.cyl(IRON, 0.27, 0.27, 0.1, seg, 0, 0.72, 0)
      p.ball(0x4a4642, 0.12, 0, 0.86, 0, 5, 3)
      p.cyl(ROPE, 0.24, 0.24, 0.1, seg, 0, 0.26, 0, 0, 0, 0, true)
      if (!mobile) p.cyl(ROPE, 0.22, 0.22, 0.1, seg, 0, 0.42, 0, 0, 0, 0, true)
    }
  }
}

/** 升级版多层次立体羽翼红蓝金刚鹦鹉（原点 = 脚，朝 +z；身体段，供 index.ts 替换 drawParrot）。 */
export function drawUpgradedParrot(k: Kit, mobile: boolean): void {
  const seg = mobile ? 5 : 6
  k.ball(0xd7261e, 0.13, 0, 0.16, 0, seg, 4, 1, 1, 1.25)
  k.ball(0xd7261e, 0.09, 0, 0.33, 0.08, seg, 4)
  k.ball(PARROT_BLUE, 0.075, 0, 0.2, -0.06, seg, 3, 1.1, 1.2, 1)
  // 羽冠 + 弯喙
  for (let i = 0; i < 3; i++)
    k.at(0, 0.4, 0.04 - i * 0.03, 0, -0.5 - i * 0.25, 0).cone(i === 1 ? GOLD : 0xd7261e, 0.02, 0.1, 4, 0, 0, 0)
  k.cone(IVORY, 0.035, 0.09, 4, 0, 0.31, 0.18, 0, 1, 1)
  k.at(0, 0.285, 0.2, 0, 0.7, 0).cone(0x2b2420, 0.022, 0.05, 4, 0, 0, 0)
  // 三色长尾羽
  k.box(0xd7261e, 0.05, 0.025, 0.36, 0, 0.1, -0.26, 0, 0.35)
  k.box(PARROT_BLUE, 0.04, 0.02, 0.32, 0.03, 0.09, -0.24, 0.12, 0.4)
  k.box(GOLD, 0.04, 0.02, 0.3, -0.03, 0.085, -0.23, -0.12, 0.42)
}

/** 升级鹦鹉双折翼（停栖时自然收拢下垂贴身，非 T-pose；飞行时 index.ts 展开扇动）。 */
export function drawUpgradedWings(k: Kit): void {
  for (const e of [-1, 1]) {
    k.box(PARROT_BLUE, 0.055, 0.19, 0.16, e * 0.135, 0.145, -0.02, 0, 0.15, e * 0.18)
    k.box(0xd7261e, 0.04, 0.13, 0.13, e * 0.145, 0.11, -0.06, 0, 0.22, e * 0.24)
  }
}
