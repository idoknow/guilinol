// @frame plan
/**
 * IDOK-644 海盗区设备：海盗船（大设施，骨 + 细节件）、惊涛骇浪（Disk'O 式公转盘 + 6 液压臂 + 翻滚座舱）。
 *
 * - 海盗船：A 字摆架（常驻层）不变；船身按真船重做——上翘船首船尾、阶梯座区 8 排 × 5 座（中间 6 排面朝船心、
 *   两端各 1 排「船头观景排」面朝船外）、整排黄色压腿杠、两舷 2.9 m 高上客站台 + 台阶 + 闸门 + 高台操作亭。
 *   摆动：45 s 一轮，满幅 70°、周期随摆幅变（ride-phase.pirateAngle）。座位 = +x 端观景排，朝船外。
 * - 惊涛骇浪：站位空地不够（四周园路 5.5–6.5 m），原地往高做：高铰 3.2 m、上客臂角 −20°（座舱落在转盘面上）、峰值 9.5 rpm、
 *   臂 38°↔52° 错相起伏、座舱 ±60° 前后翻；中央 22° 倾斜沉船 + 断桅高 ≈ 11 m。48 s 一轮。
 * 会动的细节（海盗船座椅 / 乘客 / 圆盾 + 惊涛骇浪转盘 / 6 臂 / 6 舱）合成 1 个 partRig（1 DC，180 m 外不画）。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { GOLD, WOOD_D, bm, glow, place, shade, sign, type Kit, type ParkBuild } from '../../kits/legacy.ts'
import {
  BAR_Y, CONCRETE, FENCE, barSeat, booth, bulbs, fenceArc, fenceLine, gate, litSign, partRig, rider, rigSeat, stairs,
} from '../../kits/ride-parts-pirate-pacific.ts'
import { pirateAngle, rideBone, rideHeightK, rideStatic } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import shipFlow from '../../rides/pirate.ship/flow.ts'
import { shipSeat } from '../../rides/pirate.ship/seat.ts'

const TAU = Math.PI * 2
const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}
const mod = (a: number, n: number): number => ((a % n) + n) % n

// ── 海盗船 ────────────────────────────────────────────────────────────────

const HULL = 0x4e342e
const HULL_RED = 0xc62828
const TRIM = 0xd4af37
const SAIL = 0xf4efe2
/** 上客站台面（离平台面）。 */
const PLAT_Y = 2.9
/** 船舷上沿（龙骨起算，x ≥ 0 半边；船首 / 船尾对称）。 */
const GUNWALE: readonly (readonly [number, number])[] = [[0, 2.6], [2, 2.75], [4, 3.3], [5.5, 3.8], [7, 4.3], [8.5, 5.0], [10, 5.9], [11.4, 7.0], [12.6, 8.4]]
/** 船底线（尖端 → 龙骨中点）。 */
const BILGE: readonly (readonly [number, number])[] = [[12.6, 8.4], [12.1, 6.2], [11.2, 4.0], [9.8, 2.2], [7.8, 0.9], [4.8, 0.15], [0, 0]]
/** 阶梯座区地板（x ≥ 0 半边，龙骨起算）：4 级 + 船尾甲板。 */
const FLOOR: readonly (readonly [number, number])[] = [[0, 1.6], [2.3, 1.6], [2.3, 2.05], [3.9, 2.05], [3.9, 2.5], [5.5, 2.5], [5.5, 2.95], [7.1, 2.95], [8.5, 3.3], [10, 3.9], [11.4, 5.0], [12.6, 8.4]]
const ROW_X = [1.5, 3.1, 4.7, 6.3] as const
const ROW_FLOOR = [1.6, 2.05, 2.5, 2.95] as const
const SEAT_Z = [-1.84, -0.92, 0, 0.92, 1.84] as const

function lerpCurve(c: readonly (readonly [number, number])[], x: number): number {
  const ax = Math.abs(x)
  for (let i = 1; i < c.length; i++) {
    if (ax <= c[i][0]) {
      const [x0, y0] = c[i - 1]
      const [x1, y1] = c[i]
      return y0 + ((y1 - y0) * (ax - x0)) / Math.max(1e-6, x1 - x0)
    }
  }
  return c[c.length - 1][1]
}

/** 侧剖面（x 沿船长、y 自龙骨）：底线 + 上沿（top 曲线自船尾回船首）。 */
function hullShape(top: readonly (readonly [number, number])[], y0: number): THREE.Shape {
  const sh = new THREE.Shape()
  const bottom = [...BILGE].map(([x, y]) => [-x, y] as const).concat([...BILGE].reverse().slice(1).map(([x, y]) => [x, y] as const))
  sh.moveTo(bottom[0][0], bottom[0][1] + y0)
  for (let i = 1; i < bottom.length; i++) sh.lineTo(bottom[i][0], bottom[i][1] + y0)
  const back = [...top].reverse().slice(1).concat(top.slice(1).map(([x, y]) => [-x, y] as const))
  for (const [x, y] of back) sh.lineTo(x, y + y0)
  sh.closePath()
  return sh
}

function extrude(sh: THREE.Shape, z0: number, depth: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 4 })
  g.translate(0, 0, z0)
  return g
}

/** 沿曲线（两侧镜像）贴一条带：c 颜色、h 带高、dz 外表面 z、dy 相对曲线下移。 */
function trimAlong(kit: Kit, curve: readonly (readonly [number, number])[], y0: number, c: number, h: number, d: number, z: number, dy = 0, upto = 12.6): void {
  const pts: [number, number][] = []
  for (const [x, y] of curve) if (x <= upto) pts.push([x, y])
  for (const sx of [-1, 1]) {
    for (let i = 1; i < pts.length; i++) {
      const ax = sx * pts[i - 1][0]
      const bx = sx * pts[i][0]
      const ay = pts[i - 1][1] + y0 - dy
      const by = pts[i][1] + y0 - dy
      const len = Math.hypot(bx - ax, by - ay)
      for (const zz of [-z, z]) kit.box(c, len + 0.04, h, d, (ax + bx) / 2, (ay + by) / 2, zz, 0, 0, Math.atan2(by - ay, bx - ax))
    }
  }
}

interface ShipRig {
  readonly rest: THREE.Matrix4
}

function pirateShip(b: ParkBuild): ShipRig {
  const s = MLD_SITES.pirateShip
  const deck = 1.2
  const desk = b.toon.tier === 'desktop'
  const p = place(b, 'pirate', s.x, s.z, s.rot, deck)
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  // ── A 字摆架（常驻层，沿用 R1b-6a 古铜金粗管 + 腿外侧灯带 + 双角头盔圆盾）──
  const k = p.k.on(rideStatic(b)).at(0, 0, 0, 0, 0, 0, K)
  const neon = p.neon.at(0, 0, 0, 0, 0, 0, K)
  const FRAME = 0xb0832e
  const FRAME_D = 0x7a5a1e
  const PIV = 17
  for (const z of [-3.0, 3.0]) {
    bm(k, FRAME, -8.2, 0, z, 0, PIV, z * 0.88, 0.85)
    bm(k, FRAME, 8.2, 0, z, 0, PIV, z * 0.88, 0.85)
    k.box(FRAME_D, 8.4, 0.5, 0.5, 0, 8.0, z * 0.94)
    bm(k, FRAME_D, -8.2 * 0.75, PIV * 0.25, z * 0.97, -8.2 * 0.45, PIV * 0.55, z * 0.95, 0.28)
    bm(k, FRAME_D, 8.2 * 0.75, PIV * 0.25, z * 0.97, 8.2 * 0.45, PIV * 0.55, z * 0.95, 0.28)
    for (const e of [-1, 1]) {
      k.cyl(0x8a8478, 0.9, 0.9, 0.4, 8, e * 8.2, 0, z)
      bm(neon, 0xffd08a, e * 8.2, 0.4, z + Math.sign(z) * 0.46, e * 0.4, PIV - 0.6, z * 0.88 + Math.sign(z) * 0.46, 0.1)
    }
    neon.box(0xffd08a, 8.4, 0.1, 0.1, 0, 8.0, z * 0.94 + Math.sign(z) * 0.3)
  }
  k.box(0x3a3a3a, 1.0, 1.0, 6.4, 0, PIV, 0)
  for (const e of [-1, 1]) neon.at(0, PIV + 0.2, e * 3.3, e > 0 ? 0 : Math.PI).cyl(0xffd08a, 1.7, 1.7, 0.04, 16, 0, 0, -0.2, 0, Math.PI / 2)
  for (const e of [-1, 1]) {
    const sk = k.at(0, PIV + 0.2, e * 3.3, e > 0 ? 0 : Math.PI)
    sk.cyl(0x2e6b3a, 1.5, 1.5, 0.18, 16, 0, 0, -0.09, 0, Math.PI / 2)
    sk.cyl(GOLD, 1.6, 1.6, 0.1, 16, 0, 0, -0.14, 0, Math.PI / 2)
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU
      sk.ball(GOLD, 0.09, Math.sin(a) * 1.32, Math.cos(a) * 1.32, 0.1, 5, 3)
    }
    for (const sx of [-1, 1]) sk.at(sx * 1.05, 1.05, 0, 0, 0, -sx * 0.7).cone(0xe8dfc8, 0.26, 1.3, 7, 0, 0, 0)
  }
  for (const f of [-1, 1]) sign(p, 'jolly', 2.8 * K, 0, PIV * K, f * 3.45 * K, f > 0 ? 0 : Math.PI)
  glow(p, 0, PIVY + 0.8, 0, 0xffd08a, 1.4)

  // ── 船身（骨：远景剪影常画）：外舷 / 内舷红漆 / 阶梯座区实体 / 金边 / 红腰带 / 炮窗 / 摆臂 / 桅帆 / 船首兽头 ──
  const rest = p.k.at(0, PIVY, 0).m.clone()
  const hk = rideBone(b, 'pirateShip', rest, (t, m) => {
    m.makeRotationZ(pirateAngle(t))
  })
  const W = 2.7
  hk.geo(HULL, extrude(hullShape(GUNWALE, KEEL), W - 0.2, 0.2))
  hk.geo(HULL, extrude(hullShape(GUNWALE, KEEL), -W, 0.2))
  hk.geo(HULL_RED, extrude(hullShape(GUNWALE.map(([x, y]) => [x, y - 0.12] as const), KEEL), W - 0.26, 0.06))
  hk.geo(HULL_RED, extrude(hullShape(GUNWALE.map(([x, y]) => [x, y - 0.12] as const), KEEL), -W + 0.2, 0.06))
  hk.geo(WOOD_D, extrude(hullShape(FLOOR, KEEL), -W + 0.2, 2 * W - 0.4))
  trimAlong(hk, GUNWALE, KEEL, TRIM, 0.18, 0.5, W - 0.05)
  trimAlong(hk, GUNWALE, KEEL, HULL_RED, 0.36, 0.06, W + 0.01, 0.75, 11.4)
  trimAlong(hk, GUNWALE, KEEL, TRIM, 0.08, 0.06, W + 0.02, 1.05, 11.4)
  hk.box(0x2a1a12, 9.6, 0.3, 0.5, 0, KEEL - 0.1, 0)
  for (let i = 0; i < 6; i++) {
    const x = -6.25 + i * 2.5
    for (const z of [-W - 0.02, W + 0.02]) {
      hk.box(TRIM, 0.62, 0.52, 0.05, x, KEEL + lerpCurve(GUNWALE, x) - 1.6, z)
      hk.box(0x1a1210, 0.42, 0.34, 0.07, x, KEEL + lerpCurve(GUNWALE, x) - 1.6, z)
    }
  }
  // 摆臂：枢轴 → 船舷外挂耳（z ±2.85），两侧各一对 + X 撑
  const AZ = W + 0.15
  const ax = 4.4
  const ay = KEEL + lerpCurve(GUNWALE, ax) - 0.2
  for (const z of [-AZ, AZ]) {
    for (const e of [-1, 1]) bm(hk, 0x4a4a4a, 0, 0, z, e * ax, ay, z, 0.45)
    hk.box(0x4a4a4a, ax * 1.05, 0.3, 0.3, 0, ay * 0.5, z)
    bm(hk, 0x5a5a5a, -ax * 0.5, ay * 0.5, z, ax * 0.85, ay * 0.88, z, 0.22)
    bm(hk, 0x5a5a5a, ax * 0.5, ay * 0.5, z, -ax * 0.85, ay * 0.88, z, 0.22)
    for (const e of [-1, 1]) hk.box(TRIM, 0.7, 0.5, 0.3, e * ax, ay - 0.1, z)
  }
  // 桅 + 帆 + 瞭望台 + 骷髅旗
  const mastY = KEEL + 1.6
  hk.cyl(0x4a2a1a, 0.2, 0.14, 11.2, 7, 0, mastY, 0)
  hk.box(0x4a2a1a, 7.4, 0.2, 0.2, 0, mastY + 9.2, 0)
  hk.box(SAIL, 6.8, 4.4, 0.06, 0, mastY + 6.9, 0)
  for (const dy of [5.6, 8.2]) hk.box(HULL_RED, 6.84, 0.45, 0.08, 0, mastY + dy, 0)
  for (const z of [-0.05, 0.05]) {
    hk.cyl(0x1c1c1c, 0.95, 0.95, 0.02, 10, 0, mastY + 6.9, z * 2, 0, Math.PI / 2)
    hk.ball(0xf4f1ea, 0.42, 0, mastY + 7.0, z * 3, 7, 5)
  }
  hk.cyl(0x5a3a24, 0.55, 0.6, 0.6, 8, 0, mastY + 9.6, 0)
  hk.box(0x1c1c1c, 1.3, 0.85, 0.04, 0.7, mastY + 10.7, 0)
  // 船首海兽头（−x）+ 船尾卷尾（+x）
  const head = hk.at(-12.5, KEEL + 8.6, 0)
  head.ball(0x2e7d32, 0.75, 0, 0, 0, 8, 6, 1, 1.25, 0.9)
  head.box(0x2e7d32, 1.1, 0.35, 0.8, -0.75, -0.35, 0)
  head.box(0xf4f1ea, 0.9, 0.12, 0.7, -0.75, -0.18, 0)
  for (const e of [-1, 1]) {
    head.ball(0xffd400, 0.16, -0.45, 0.25, e * 0.45, 6, 4)
    head.at(0.1, 0.55, e * 0.35, 0, e * 0.5, 0.5).cone(TRIM, 0.16, 0.9, 6, 0, 0, 0)
  }
  const tail = hk.at(12.4, KEEL + 8.4, 0)
  for (let i = 0; i < 4; i++) {
    const a = 0.6 + i * 0.75
    tail.box(HULL, 0.5, 0.9, 0.5, Math.sin(a) * 0.55, 0.45 + (1 - Math.cos(a)) * 0.5, 0, 0, 0, -a)
  }
  tail.box(TRIM, 0.5, 0.16, 0.56, 0.2, 0.05, 0)

  // ── 两舷上客站台（台面 2.9 m）+ 台阶 + 闸门 + 栏杆 + 高台操作亭（solid 桶，近景）──
  const PZ0 = AZ + 0.4
  const PZ1 = PZ0 + 2.05
  for (const sz of [-1, 1]) {
    const zc = sz * (PZ0 + PZ1) / 2
    p.k.box(CONCRETE, 14.4, 0.25, PZ1 - PZ0, 0, PLAT_Y - 0.125, zc)
    p.k.box(0xd9cfb8, 14.4, 0.06, PZ1 - PZ0, 0, PLAT_Y + 0.03, zc)
    for (let i = 0; i < 4; i++) p.k.block(0x9e9482, 0.35, PLAT_Y - 0.25, 0.35, -6.6 + i * 4.4, 0, zc)
    // 台阶在外侧沿 +x 上升（西端，靠栈桥）；平台口小平台
    stairs(p.k, -9.0 + 0.0, sz * (PZ1 + 0.65), Math.PI / 2, 1.2, PLAT_Y, CONCRETE)
    p.k.box(CONCRETE, 1.7, 0.25, 1.35, -3.35, PLAT_Y - 0.125, sz * (PZ1 + 0.62))
    fenceLine(p.k, -2.5, sz * PZ1, 7.2, sz * PZ1, 1.1, PLAT_Y)
    fenceLine(p.k, -4.2, sz * (PZ1 + 1.3), -2.5, sz * (PZ1 + 1.3), 1.1, PLAT_Y)
    for (const e of [-1, 1]) fenceLine(p.k, e * 7.2, sz * PZ0, e * 7.2, sz * PZ1, 1.1, PLAT_Y)
    // 船舷侧：每排一道闸门（桌面），移动档一道整栏
    if (desk) {
      const gx = [...ROW_X].reverse().map(x => -x).concat([...ROW_X])
      for (const x of gx) gate(p.k, x, sz * (PZ0 + 0.05), 0, 0.95, PLAT_Y)
      const ends = [-7.2, ...gx.flatMap(x => [x - 0.5, x + 0.5]), 7.2]
      for (let i = 0; i < ends.length; i += 2) if (ends[i + 1] - ends[i] > 0.2) fenceLine(p.k, ends[i], sz * (PZ0 + 0.05), ends[i + 1], sz * (PZ0 + 0.05), 1.0, PLAT_Y)
    } else fenceLine(p.k, -7.2, sz * (PZ0 + 0.05), 7.2, sz * (PZ0 + 0.05), 1.0, PLAT_Y)
    // 站台下沿灯带（夜）
    p.neon.box(0xffd08a, 14.4, 0.08, 0.08, 0, PLAT_Y - 0.28, sz * (PZ1 + 0.03))
  }
  // 地面安全栏：船首 / 船尾下方禁入
  for (const e of [-1, 1]) fenceLine(p.k, e * 9.8, -3.1, e * 9.8, 3.1, 1.2, 0)
  // 高台操作亭（东端，站台同高看得到整船）
  p.k.block(0x9e9482, 2.6, PLAT_Y, 1.9, 8.9, 0, 6.3)
  booth(p, 8.9, 6.3, Math.PI, 2.6, 1.9, 2.4, 0x2e6b3a, TRIM, PLAT_Y)
  // 原名招牌：西（栈桥来向）/ 南 / 东三面，夜间发光
  litSign(p, 'pirateShip', 4.2, -12.3, 1.7, 0, -Math.PI / 2)
  for (const e of [-1, 1]) p.k.block(FENCE, 0.16, 1.2, 0.16, -12.25, 0, e * 1.6)
  litSign(p, 'pirateShip', 5.2, -0.5, 1.6, 7.35, 0)
  litSign(p, 'pirateShip', 5.2, 12.45, 1.6, 0, Math.PI / 2)
  for (const e of [-1, 1]) {
    p.k.block(FENCE, 0.16, 1.0, 0.16, -0.5 + e * 2.4, 0, 7.25)
    p.k.block(FENCE, 0.16, 1.0, 0.16, 12.35, 0, e * 2.4)
  }
  // 摆架顶跑马灯（A 字横梁）
  for (const e of [-1, 1]) bulbs(p.chase, -5.8 * K, 8.25 * K + 0.1, e * 2.82 * K, 5.8 * K, 8.25 * K + 0.1, e * 2.82 * K, 14)
  shade(p, 26, 12)
  return { rest }
}

/** 海盗船细节件（随骨同摆）：座椅 + 压腿杠 + 乘客 + 舷外圆盾。部件局部系 = 骨局部系（原点 = 枢轴）。 */
function drawShipDetail(k: Kit, desk: boolean, KEEL: number): void {
  const W = 2.7
  let n = 0
  for (let j = 0; j < 4; j++) {
    for (const sx of [-1, 1]) {
      const x = sx * ROW_X[j]
      const fy = KEEL + ROW_FLOOR[j]
      // 中间 6 排面朝船心；两端观景排面朝船外
      const face = j === 3 ? sx : -sx
      const ry = face > 0 ? Math.PI / 2 : -Math.PI / 2
      const r = k.at(x, fy, 0, ry)
      // 局部：乘客朝 +z，座排沿 x
      r.box(HULL_RED, 4.7, 0.42, 0.5, 0, 0.21, 0)
      r.box(HULL_RED, 4.7, 0.8, 0.14, 0, 0.62, -0.3)
      r.box(TRIM, 4.72, 0.06, 0.16, 0, 1.04, -0.3)
      if (desk) {
        r.box(BAR_Y, 4.5, 0.1, 0.1, 0, 0.95, 0.32)
        for (const z of SEAT_Z) r.box(BAR_Y, 0.08, 0.5, 0.08, z, 0.7, 0.32)
      } else r.box(BAR_Y, 4.5, 0.1, 0.1, 0, 0.9, 0.3)
      if (desk) {
        for (let i = 0; i < 5; i++) {
          if ((i + j * 3 + (sx > 0 ? 1 : 0)) % 4 === 3) continue
          // 相机座位（+x 观景排 z = −0.92）留空：第一视角不撞自己的头
          if (j === 3 && sx > 0 && i === 1) continue
          rider(r, SEAT_Z[i], 0.28, 0.05, 0, n++, j >= 2 && i % 2 === 0)
        }
      } else if ((j + (sx > 0 ? 1 : 0)) % 2 === 0) {
        for (const i of [0, 2, 4]) {
          r.box(0xd8452f, 0.36, 0.45, 0.24, SEAT_Z[i], 0.7, -0.1)
          r.ball(0xf2d0b0, 0.15, SEAT_Z[i], 1.08, -0.08, 6, 4)
        }
      }
    }
  }
  if (!desk) return
  const SH = [0xc62828, TRIM, 0x2e6b3a] as const
  for (let i = 0; i < 7; i++) {
    const x = -6 + i * 2
    const y = KEEL + lerpCurve(GUNWALE, x) - 0.5
    for (const z of [-W - 0.08, W + 0.08]) {
      k.cyl(SH[i % 3], 0.48, 0.48, 0.08, 10, x, y, z, 0, Math.PI / 2)
      k.ball(TRIM, 0.13, x, y, z + Math.sign(z) * 0.06, 6, 4)
    }
  }
}

// ── 惊涛骇浪 ──────────────────────────────────────────────────────────────

const STORM_CYCLE = 48
const STORM_ARMS = 6
const STORM_HINGE = 3.2
const STORM_HUB = 0.95
const STORM_ARM = 3.3
const STORM_LOAD = (-20 * Math.PI) / 180
const DEG = Math.PI / 180
/** 主盘转速（rpm）分段：0–10 上客 → 10–15 预热到 4.5 → 15–22 加到 8 → 22–38 峰值 9.5 → 38–44 Quint 减停 → 44–48 下客。 */
function stormRpm(c: number): number {
  if (c < 10) return 0
  if (c < 15) return 4.5 * ((c - 10) / 5) ** 3
  if (c < 22) return 4.5 + 3.5 * smooth((c - 15) / 7)
  if (c < 24) return 8 + 1.5 * smooth((c - 22) / 2)
  if (c < 38) return 9.5
  if (c < 44) return 9.5 * (1 - (c - 38) / 6) ** 4
  return 0
}
const STORM_DT = 0.02
const STORM_N = Math.round(STORM_CYCLE / STORM_DT)
const STORM_SPIN = new Float64Array(STORM_N + 1)
for (let i = 1; i <= STORM_N; i++) STORM_SPIN[i] = STORM_SPIN[i - 1] + stormRpm((i - 0.5) * STORM_DT) * (TAU / 60) * STORM_DT
function stormSpin(t: number): number {
  const n = Math.floor(t / STORM_CYCLE)
  const f = mod(t, STORM_CYCLE) / STORM_DT
  const i = Math.min(STORM_N - 1, Math.floor(f))
  return mod(STORM_SPIN[STORM_N] * n + STORM_SPIN[i] + (STORM_SPIN[i + 1] - STORM_SPIN[i]) * (f - i), TAU)
}
/** 第 i 臂仰角（rad）：上客 −20° → 预热 −10° → 波浪 15→42°（相邻臂错相 60°）→ 峰值 38°↔52° → 降回 −35°。 */
function stormArm(t: number, i: number): number {
  const c = mod(t, STORM_CYCLE)
  const ph = Math.sin(TAU * 0.25 * c + (i * TAU) / STORM_ARMS)
  if (c < 10) return STORM_LOAD
  if (c < 15) return STORM_LOAD + (-10 * DEG - STORM_LOAD) * smooth((c - 10) / 5)
  if (c < 22) {
    const u = smooth((c - 15) / 7)
    return (-10 + 38.5 * u) * DEG + u * 13.5 * DEG * ph
  }
  if (c < 38) {
    const u = smooth((c - 22) / 3)
    return (28.5 + 16.5 * u) * DEG + (13.5 - 6.5 * u) * DEG * ph
  }
  if (c < 44) {
    const u = smooth((c - 38) / 6)
    return (45 * DEG + 7 * DEG * ph) * (1 - u) + STORM_LOAD * u
  }
  return STORM_LOAD
}
/** 座舱前后翻（rad）：波浪段 ±30°、峰值段 ±60°（0.2 Hz 错相），减速段弹簧回正。 */
function stormTumble(t: number, i: number): number {
  const c = mod(t, STORM_CYCLE)
  const ph = Math.sin(TAU * 0.2 * c + i * 1.7)
  if (c < 15 || c >= 44) return 0
  if (c < 22) return 30 * DEG * smooth((c - 15) / 7) * ph
  if (c < 38) return (30 + 30 * smooth((c - 22) / 4)) * DEG * ph
  const u = (c - 38) / 6
  return 60 * DEG * Math.exp(-3 * u) * Math.cos(9 * u) * (1 - u) * ph
}

interface StormGeo {
  readonly x: number
  readonly y: number
  readonly z: number
}

function stormStatic(b: ParkBuild): StormGeo {
  const s = MLD_SITES.stormWaves
  const desk = b.toon.tier === 'desktop'
  const p = place(b, 'pirate', s.x, s.z, 0)
  const k = p.k
  const R = 5.4
  // 八角基台（石灰）+ 钴蓝裙边 + 金边
  k.cyl(0xd8d6ce, R, R + 0.1, 0.6, 8, 0, 0, 0, Math.PI / 8)
  k.cyl(0x0d47a1, R - 0.1, R - 0.1, 0.08, 8, 0, 0.6, 0, Math.PI / 8)
  p.neon.cyl(0x29b6f6, R + 0.03, R + 0.03, 0.08, 8, 0, 0.42, 0, Math.PI / 8, 0, 0, true)
  // 中心静柱 + 倾斜沉船 + 断桅破帆（≈ 11 m）
  k.cyl(0x5d4037, 0.55, 0.45, 6.8, 8, 0, 0.6, 0)
  const w = k.at(0, 7.4, 0, 0.5, 0, 22 * DEG)
  w.box(0xe8b931, 3.6, 1.5, 1.7, 0, 0, 0)
  w.box(0xc89a10, 4.0, 0.3, 1.9, 0, 0.78, 0)
  w.box(0x6d4c2f, 3.8, 0.25, 0.4, 0, -0.85, 0)
  w.at(1.8, 0, 0, 0, 0, -Math.PI / 2).cone(0xe8b931, 0.8, 1.0, 6, 0, 0, 0, 0, 1, 1.05)
  for (let i = 0; i < 3; i++) w.box(0x1a1210, 0.32, 0.32, 0.05, -1.1 + i * 1.0, 0.1, 0.87)
  w.cyl(0x5d4037, 0.14, 0.11, 4.2, 6, -0.6, 0.8, 0)
  w.cyl(0x5d4037, 0.12, 0.09, 2.8, 6, 1.2, 0.8, 0, 0, 0, -0.3)
  w.box(0xf2ead8, 0.05, 1.8, 1.6, -0.6, 3.2, 0, 0, 0.15, 0)
  w.box(0xf2ead8, 0.05, 1.0, 1.1, 1.5, 2.6, 0, 0, -0.2, -0.3)
  w.box(0x1c1c1c, 0.04, 0.6, 0.9, -0.6, 4.75, 0.5)
  sign(p, 'storm', 2.2, 0.2, 7.0, 0.98, 0)
  glow(p, 0, 9.4, 0, 0xffb300, 1.2)
  // 安全围栏：基台外沿一圈，南侧入口 / 出口两道闸门
  const fenceSeg = desk ? 20 : 10
  const gapA = [28 * DEG, 40 * DEG]
  const gapB = [-6 * DEG, 6 * DEG]
  const arcs: [number, number][] = [[gapA[1], gapB[0] + TAU], [gapB[1], gapA[0]]]
  for (const [a0, a1] of arcs) fenceArc(k, R - 0.15, a0, a1, Math.max(2, Math.round(((a1 - a0) / TAU) * fenceSeg)), 1.1, 0.6)
  for (const a of [34 * DEG, 0]) {
    gate(k, Math.sin(a) * (R - 0.15), Math.cos(a) * (R - 0.15), a, 1.0, 0.6)
    k.at(Math.sin(a) * (R + 0.35), 0, Math.cos(a) * (R + 0.35), a).block(CONCRETE, 1.2, 0.3, 0.9, 0, 0, 0)
  }
  // 石堡操作亭（垛口女儿墙）+ 原名招牌
  const bx = -5.1
  const bz = 3.9
  const ba = Math.atan2(-bx, -bz)
  booth(p, bx, bz, ba, 2.2, 1.8, 2.6, 0xd8d6ce, 0x8f8a80)
  const bk = k.at(bx, 2.6, bz, ba)
  for (let i = 0; i < 4; i++) bk.block(0xd8d6ce, 0.35, 0.4, 0.35, -0.9 + i * 0.6, 0.22, 0.95)
  litSign(p, 'storm', 2.6, bx - Math.sin(ba) * 0.2, 3.5, bz - Math.cos(ba) * 0.2, ba + Math.PI, 0x0d47a1, 0xffd54f)
  // 船灯柱 2 根（东 / 西，避开园路；夜：金 / 蓝）
  for (const [i, a] of [[0, 80 * DEG], [1, 270 * DEG]] as const) {
    const lx = Math.sin(a) * (R + 0.05)
    const lz = Math.cos(a) * (R + 0.05)
    k.block(0x263238, 0.16, 4.2, 0.16, lx, 0, lz)
    p.neon.ball(i ? 0x29b6f6 : 0xffb300, 0.24, lx, 4.35, lz, 7, 5)
    glow(p, lx, 4.4, lz, i ? 0x29b6f6 : 0xffb300, 1.0)
  }
  shade(p, 12, 12)
  return { x: p.x, y: p.y, z: p.z }
}

function drawStormPart(k: Kit, i: number, desk: boolean): void {
  if (i === 0) {
    // 转盘：钴蓝盘 + 24 片浪尖裙 + 中心铰环
    k.cyl(0x1565c0, 4.55, 4.6, 0.45, desk ? 24 : 12, 0, 0, 0)
    k.cyl(0xe3f2fd, 4.6, 4.6, 0.06, desk ? 24 : 12, 0, 0.45, 0)
    const n = desk ? 24 : 12
    for (let j = 0; j < n; j++) {
      const a = (j / n) * TAU
      const r = 4.35
      k.at(Math.sin(a) * r, 0.4, Math.cos(a) * r, a).cone(j % 2 ? 0x1e88e5 : 0xe3f2fd, 0.55, j % 2 ? 0.9 : 1.2, 4, 0, 0, 0, 0, 1.4, 0.6)
    }
    k.cyl(0xb71c1c, 1.15, 1.15, 2.7, 10, 0, 0.45, 0)
    k.cyl(0xd4a017, 1.2, 1.2, 0.25, 10, 0, 3.05, 0)
    return
  }
  if (i <= STORM_ARMS) {
    // 吊臂：局部 +x 沿臂（原点 = 铰点）；红箱梁 + 黄边 + 液压缸
    k.box(0xb71c1c, STORM_ARM, 0.5, 0.42, STORM_ARM / 2, 0, 0)
    k.box(0xd4a017, STORM_ARM, 0.1, 0.46, STORM_ARM / 2, 0.28, 0)
    k.cyl(0x9aa0a6, 0.12, 0.12, 1.6, 6, 1.4, -0.3, 0, 0, 0, 1.2)
    k.box(0x263238, 0.5, 0.6, 0.6, STORM_ARM, 0, 0)
    return
  }
  // 座舱：局部 +x 朝外（乘客面朝外），2 × 2 座 + U 形压肩；舱心在铰点下 0.2
  const c = i - STORM_ARMS - 1
  const sk = k.at(0, -0.2, 0)
  sk.box(0x1a237e, 1.55, 0.25, 1.7, 0.05, -0.55, 0)
  sk.box(0x1a237e, 0.2, 1.2, 1.7, -0.7, 0.05, 0)
  sk.box(0xffb300, 0.24, 0.1, 1.74, -0.7, 0.68, 0)
  for (const z of [-0.88, 0.88]) sk.box(0xffb300, 1.6, 0.6, 0.08, 0.05, -0.3, z)
  sk.box(0xffb300, 0.12, 0.5, 1.7, 0.8, -0.4, 0)
  for (const row of [0, 1]) {
    for (const z of [-0.42, 0.42]) {
      const x = -0.35 + row * 0.62
      const y = -0.43 + row * 0.12
      if (desk) barSeat(sk, x, y, z, Math.PI / 2, 0x283593, BAR_Y, true, 0.62)
      else sk.box(0x283593, 0.55, 0.14, 0.6, x, y + 0.07, z)
      const seatIdx = row * 2 + (z > 0 ? 1 : 0)
      // 相机座位（0 号舱前排左）留空
      if (c === 0 && row === 1 && z < 0) continue
      if (desk ? (seatIdx + c) % 3 !== 2 : seatIdx === 0) rider(sk, x, y + 0.14, z, Math.PI / 2, c * 4 + seatIdx, desk && row === 1)
    }
  }
}

function stormPose(g: StormGeo): (t: number, i: number, out: THREE.Matrix4) => void {
  const base = new THREE.Matrix4()
  const tmp = new THREE.Matrix4()
  return (t, i, out) => {
    const spin = stormSpin(t)
    base.makeTranslation(g.x, g.y + 0.6, g.z)
    if (i === 0) {
      out.copy(base).multiply(tmp.makeRotationY(spin))
      return
    }
    const a = (i - 1) % STORM_ARMS
    const ang = stormArm(t, a)
    out.copy(base).multiply(tmp.makeRotationY(spin + (a * TAU) / STORM_ARMS))
    out.multiply(tmp.makeTranslation(STORM_HUB, STORM_HINGE - 0.6, 0)).multiply(tmp.makeRotationZ(ang))
    if (i <= STORM_ARMS) return
    out.multiply(tmp.makeTranslation(STORM_ARM, 0, 0)).multiply(tmp.makeRotationZ(-ang + stormTumble(t, a)))
  }
}

/** 片区入口调用：海盗船 + 惊涛骇浪（静态件 + 1 个 partRig + 2 个座位）。 */
export function pirateRides(b: ParkBuild): void {
  const desk = b.toon.tier === 'desktop'
  const ship = pirateShip(b)
  const storm = stormStatic(b)
  const K = rideHeightK('pirateShip')
  const KEEL = -(17 * K - 1.0)
  const tmp = new THREE.Matrix4()
  const shipPose = (t: number, out: THREE.Matrix4) => {
    out.copy(ship.rest).multiply(tmp.makeRotationZ(pirateAngle(t)))
  }
  const sPose = stormPose(storm)
  const pose = (t: number, i: number, out: THREE.Matrix4) => {
    if (i === 0) shipPose(t, out)
    else sPose(t, i - 1, out)
  }
  const sx = MLD_SITES.pirateShip
  const cx = (sx.x + storm.x) / 2
  const cz = (sx.z + storm.z) / 2
  const half = Math.hypot(sx.x - storm.x, sx.z - storm.z) / 2
  partRig(
    b,
    { name: 'pirate', parts: 1 + 1 + STORM_ARMS * 2, center: [cx, 12, cz], radius: half + 26, hideFar: true, updateM: 150 },
    (i, k) => {
      if (i === 0) drawShipDetail(k, desk, KEEL)
      else drawStormPart(k, i - 1, desk)
    },
    pose,
  )
  // 海盗船：按 ctx.slot 分到空座（+x 观景排相机座第一），上座走西端台阶上高台（rides/pirate.ship/seat.ts）
  const plat = ship.rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  registerSeat(b, 'pirate.ship', shipSeat(shipPose, plat, KEEL, desk, shipFlow.load ?? null))
  // 惊涛骇浪：0 号舱前排左座，朝外
  registerSeat(b, 'pirate.storm', rigSeat(pose, 1 + 1 + STORM_ARMS, [0.27 + 0.05, -0.2 - 0.31 + 0.14 + 0.75, -0.42], [1, -0.15, 0]))
}
