/**
 * 惊声尖叫本体（12-10 重做，照笑满天实拍 harvest_v3/04_dreamworld/dream_pendulum_baidu_01.jpg）：
 * 宝蓝方管双 A 字架（腿上红白糖果箍）+ 顶部蓝轴承箱与检修笼；红黄分段摆臂 → 绿圆顶毂 → 深红座环 + 24 张橙色朝外座（过肩压杠 + 黄握把）；
 * 青色红箍配重臂；绿色上客台 + 青蓝栏杆；两台之间地面绿场 + 白边菱形落地坑。
 *
 * 几何与 seat.ts（座位 / 走位）、layout.ts screamRigObstacles（碰撞）互锁，尺寸不改：枢轴 16 m、臂 14.5 m、盘半径 3.6 m、
 * 座心半径 3.25 m、盘面顶 = 枢轴下 14.1 m；上客台 0.9 m 高、前台步行线在局部 z = Z0 + 5.2。
 * 改动点（12-10 投诉）：操作亭从前台步行线上挪到后台西角（下客走线不再穿亭子）；招牌直接挂前 A 字架下横梁，撤掉挡座前的立柱；
 * 夜灯改暖白跑马灯（去紫霓虹）。整条摆臂（臂、毂、配重）都是绕臂轴回转体，自转骨 Ry 转起来看不出来，只有座环像在转。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import type { Kit } from '../../../kit.ts'
import { booth, fenceLine, steps } from '../../kits/ride-parts-west-dream.ts'
import { bm, faceRoad, glow, place, sign, world, type ParkBuild } from '../../kits/legacy.ts'
import { rideBone, rideStatic } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import flow from './flow.ts'
import { SCREAM_BOOTH, screamRigObstacles } from './layout.ts'
import { SCREAM_NS, screamSeat } from './seat.ts'
import { screamSwingAngle, screamSwingSpin } from './timing.ts'

const H = 16.0
const AL = 14.5
const DR = 3.6
const SEAT_R = DR - 0.35
const Z0 = -3

/** 配色（实拍取色）。 */
export const SCREAM_PAL = {
  blue: 0x1f4fb4,
  blueDk: 0x183c8a,
  white: 0xf1efe8,
  red: 0xd42a2a,
  yellow: 0xf4c21a,
  teal: 0x2bb3ad,
  tealCap: 0x46c7a2,
  green: 0x2fa357,
  deck: 0x5f9f50,
  pit: 0x2f7a45,
  floor: 0x8e9092,
  ringRed: 0x8a1f24,
  orange: 0xf08a1c,
  orangeDk: 0xc9660f,
  harness: 0x2a2a30,
  rail: 0x2f9fd3,
} as const

/**
 * 座位尺寸（座位系：原点 = 本座座心正下方的盘面顶，+z 朝盘外 = 骑手正前，+y 盘面法向）。rider.ts 按它摆骨架。
 * top = 座面顶；grip = 压杠黄握把中心（左右各 x）；back = 靠背前皮 z。
 */
export const SCREAM_SEAT = { top: 0.12, grip: { x: 0.2, y: 0.5, z: 0.3 }, back: -0.21 } as const

/** 一张座（s 原点 = 座心正下方盘面顶，+z 朝外）。 */
function drawSeat(s: Kit, desk: boolean): void {
  const P = SCREAM_PAL
  s.block(P.orangeDk, 0.52, SCREAM_SEAT.top, 0.46, 0, 0, 0)
  s.block(P.orange, 0.54, 1.0, 0.12, 0, 0, -0.27)
  s.box(P.yellow, 0.5, 0.07, 0.07, 0, SCREAM_SEAT.grip.y, SCREAM_SEAT.grip.z)
  if (!desk) return
  s.box(P.orange, 0.4, 0.22, 0.16, 0, 1.05, -0.25)
  for (const e of [-1, 1]) {
    // 过肩压杠：靠背顶 → 胸前 → 腰前，黄握把横在胸前
    bm(s, P.harness, e * 0.15, 0.98, -0.18, e * 0.15, 0.62, 0.22, 0.09)
    bm(s, P.harness, e * 0.15, 0.62, 0.22, e * 0.15, 0.3, 0.27, 0.08)
  }
}

/** 腿（a → b）上的红白糖果箍：每 step 米一组白 + 红两道。 */
function candyBands(k: Kit, a: THREE.Vector3, b: THREE.Vector3, t: number, step: number, desk: boolean): void {
  const P = SCREAM_PAL
  const d = new THREE.Vector3().subVectors(b, a)
  const len = d.length()
  d.normalize()
  const n = Math.floor((len - 1.2) / step)
  const p0 = new THREE.Vector3()
  const p1 = new THREE.Vector3()
  for (let i = 0; i < n; i++) {
    const s = 1.0 + i * step
    k.beam(P.white, p0.copy(a).addScaledVector(d, s), p1.copy(a).addScaledVector(d, s + 0.34), t + 0.06, t + 0.06)
    if (desk) k.beam(P.red, p0.copy(a).addScaledVector(d, s + 0.5), p1.copy(a).addScaledVector(d, s + 0.7), t + 0.06, t + 0.06)
  }
}

/** 片区建造（lands/dream/rides.ts screamSwing 调）。 */
export function screamSwingBuild(b: ParkBuild): void {
  const P = SCREAM_PAL
  const s = MLD_SITES.screamSwing
  const p = place(b, 'dream', s.x, s.z, faceRoad(s.x, s.z, s.r + 4))
  const desk = b.toon.tier === 'desktop'
  const R = p.k.on(rideStatic(b))
  const k = p.k
  const seg = desk ? 24 : 16

  // ── 双 A 字架（常驻层）：脚 (±8.5, Z0 ± 6.6)，顶 (±0.4, H, Z0 ± 5.0)；红白糖果箍在近景层
  const va = new THREE.Vector3()
  const vb = new THREE.Vector3()
  for (const e of [-1, 1]) {
    const zf = Z0 + e * 6.6
    const zt = Z0 + e * 5.0
    for (const x of [-1, 1]) {
      bm(R, P.blue, x * 8.5, 0, zf, x * 0.4, H, zt, 0.9)
      k.cyl(0x8a8478, 0.95, 0.95, 0.4, 8, x * 8.5, 0, zf)
      candyBands(k, va.set(x * 8.5, 0, zf), vb.set(x * 0.4, H, zt), 0.9, desk ? 1.7 : 3.2, desk)
    }
    for (const [y, res] of [[7, true], [12, false]] as const) {
      if (!res && !desk) continue
      const u = y / H
      bm(res ? R : k, P.blue, -8.5 * (1 - u), y, zf + (zt - zf) * u, 8.5 * (1 - u), y, zf + (zt - zf) * u, 0.5)
    }
    // 轴承箱 + 顶上检修笼
    R.box(P.blue, 2.0, 2.0, 1.5, 0, H + 0.2, zt)
    R.box(P.blueDk, 2.4, 0.14, 2.0, 0, H + 1.27, zt)
    if (desk) {
      for (const cx of [-1.1, 1.1]) {
        for (const cz of [-0.9, 0.9]) k.block(P.blue, 0.08, 1.2, 0.08, cx, H + 1.34, zt + cz)
        k.box(P.blue, 0.06, 0.06, 1.88, cx, H + 2.5, zt)
        k.box(P.blue, 0.06, 0.06, 1.88, cx, H + 1.95, zt)
      }
      for (const cz of [-0.9, 0.9]) {
        k.box(P.blue, 2.28, 0.06, 0.06, 0, H + 2.5, zt + cz)
        k.box(P.blue, 2.28, 0.06, 0.06, 0, H + 1.95, zt + cz)
      }
      // 笼角小旗（红 / 青）
      k.block(P.white, 0.04, 1.0, 0.04, -1.1, H + 2.5, zt + e * 0.9)
      k.box(e > 0 ? P.red : P.teal, 0.04, 0.4, 0.62, -1.1, H + 3.25, zt + e * 0.9 + e * 0.31)
    }
  }
  R.box(0x3a3a44, 0.9, 0.9, 10.6, 0, H, Z0)

  // ── 摆臂 + 配重 + 座环（运转层骨：Rz 摆 × Ry 自转；臂和配重都是回转体，自转只看得出座环在转）
  const SPIN = new THREE.Matrix4()
  const pose = (t: number, m: THREE.Matrix4) => {
    m.makeRotationZ(screamSwingAngle(t)).multiply(SPIN.makeRotationY(screamSwingSpin(t)))
  }
  const rest = R.at(0, H, Z0).m
  const arm = rideBone(b, 'screamSwing', rest, pose)
  const aseg = desk ? 12 : 8
  // 枢轴毂
  arm.cyl(0x4a4c55, 0.95, 0.95, 1.6, aseg, 0, -0.8, 0)
  // 主臂：红管 + 黄箍（从毂下到绿顶）
  const armTop = -0.8
  const armBot = -AL + 1.3
  arm.cyl(P.red, 0.62, 0.55, armTop - armBot, aseg, 0, armBot, 0)
  const bands = desk ? 6 : 3
  for (let i = 0; i < bands; i++) {
    const y = armBot + ((i + 0.5) * (armTop - armBot)) / bands
    arm.cyl(P.yellow, 0.64, 0.64, desk ? 0.7 : 1.0, aseg, 0, y - 0.35, 0)
  }
  // 配重臂：青管 + 红箍 + 青绿端头
  arm.cyl(P.teal, 0.5, 0.5, 3.2, aseg, 0, 0.6, 0)
  for (const y of desk ? [1.2, 2.0, 2.8] : [1.8]) arm.cyl(P.red, 0.53, 0.53, 0.36, aseg, 0, y, 0)
  arm.cyl(P.tealCap, 1.15, 1.15, 1.5, aseg, 0, 3.4, 0)
  arm.cyl(P.tealCap, 1.15, 0.6, 0.35, aseg, 0, 4.9, 0)
  // 绿圆顶毂
  arm.cyl(P.green, 1.3, 0.85, 1.0, aseg, 0, -AL + 0.4, 0)
  arm.ball(P.green, 0.85, 0, -AL + 1.4, 0, aseg, desk ? 6 : 4, 0.75)
  // 座环：深红底盘 + 灰色盘面（顶 = 盘面顶 −AL + 0.4）+ 橙色口沿
  arm.cyl(P.ringRed, DR - 0.6, DR, 0.5, seg, 0, -AL - 0.5, 0)
  arm.cyl(P.floor, DR - 0.05, DR - 0.05, 0.4, seg, 0, -AL, 0)
  if (desk) arm.cyl(P.orange, DR + 0.06, DR + 0.06, 0.14, seg, 0, -AL + 0.24, 0)
  // 24 座朝外（= capacity，两档同数）；座上的人 = 坐进来的游客 / 玩家本人，不画假人
  for (let i = 0; i < SCREAM_NS; i++) {
    const a = (i / SCREAM_NS) * Math.PI * 2
    drawSeat(arm.at(Math.sin(a) * SEAT_R, -AL + 0.4, Math.cos(a) * SEAT_R, a), desk)
  }
  registerSeat(b, 'dream.scream', screamSeat(rest, pose, screamSwingAngle, desk, flow.load ?? null))

  // ── 地面：两台之间绿场 + 白边菱形落地坑
  k.block(P.deck, 17.6, 0.36, 8.4, 0, -0.28, Z0)
  k.box(P.white, 5.7, 0.04, 5.7, 0, 0.1, Z0, Math.PI / 4)
  k.box(P.pit, 5.2, 0.04, 5.2, 0, 0.12, Z0, Math.PI / 4)
  k.box(P.floor, 2.2, 0.04, 2.2, 0, 0.14, Z0, Math.PI / 4)

  // ── 上客台（摆动面两侧，台面 0.9 m）+ 黄边 + 台阶 + 青蓝栏杆
  for (const e of [-1, 1]) {
    const zc = Z0 + e * 5.5
    k.block(P.deck, 9.6, 0.9, 2.2, 0, 0, zc)
    k.box(P.yellow, 9.6, 0.06, 0.22, 0, 0.9, Z0 + e * 4.5)
    const top = k.at(0, 0.9, 0)
    const zo = Z0 + e * 6.5
    // 前台两口：入口（对支路端）+ 出口（西端，下台直通主路）；后台一口（备用疏散）
    const gaps = e > 0 ? [-3.8, 2.6] : [0]
    if (desk) {
      let x0 = -4.8
      for (const g of gaps) {
        fenceLine(top, x0, zo, g - 0.8, zo, P.blue, P.rail, 1.0)
        x0 = g + 0.8
      }
      fenceLine(top, x0, zo, 4.8, zo, P.blue, P.rail, 1.0)
    }
    for (const g of gaps) steps(k, g, Z0 + e * 7.35, e > 0 ? 0 : Math.PI, 1.4, 0.9, 3, 0x6f8f66, 0.3)
  }
  // 操作亭：后台台阶西侧地面（站在台上离座环只有 2 m，低摆时贴脸；前台步行线是上下座走线，不能放东西）
  booth(p, SCREAM_BOOTH[0], SCREAM_BOOTH[1], 0, 0xf2efe6, P.blue, P.yellow, !desk)
  // 招牌：直接挂在前 A 字架下横梁上（不立柱）
  {
    const zs = Z0 + 6.6 + (5.0 - 6.6) * (7.6 / H) + 0.35
    k.box(P.blue, 6.6, 1.9, 0.16, 0, 7.6, zs - 0.1)
    k.box(P.yellow, 6.9, 0.14, 0.2, 0, 8.6, zs - 0.1)
    k.box(P.yellow, 6.9, 0.14, 0.2, 0, 6.6, zs - 0.1)
    sign(p, 'scream', 6.0, 0, 7.6, zs)
  }
  // 架脚 / 上客台 / 摆动通道安全包络（整条不让走）：与迷宫选址预占同一份（./layout.ts）
  b.extra.push(...screamRigObstacles(p.x, p.z, p.ry))
  // ── 夜：前 A 字架两腿暖白跑马灯 + 下横梁一排 + 轴承箱 / 上客台暖光
  const zLo = Z0 + 6.95
  const zHi = Z0 + 5.3
  for (const x of [-1, 1]) {
    for (let i = 0; i <= 10; i++) {
      const u = 0.04 + (i / 10) * 0.9
      p.chase.box(0xffe08a, 0.2, 0.2, 0.2, x * (8.95 + (0.85 - 8.95) * u), 0.4 + (H - 1.0) * u, zLo + (zHi - zLo) * u)
    }
  }
  for (let i = 0; i < 9; i++) p.chase.box(0xffe08a, 0.22, 0.22, 0.22, -4.2 + i * 1.05, 7.32, Z0 + 6.6 + (5.0 - 6.6) * (7 / H) + 0.3)
  for (const e of [-1, 1]) glow(p, 0, H + 0.6, Z0 + e * 5.0, 0xffd9a0, 1.4)
  glow(p, 0, 1.6, Z0 + 5.5, 0xffe2b0, 2.2)
  glow(p, 0, 1.6, Z0 - 5.5, 0xffe2b0, 1.8)
  b.clear.push({ x: world(p, 0, Z0).x, z: world(p, 0, Z0).z, r: 19 })
}
