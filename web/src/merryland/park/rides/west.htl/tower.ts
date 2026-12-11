/**
 * 轰天雷塔本体（V4，从 lands/west/rides.ts 搬来；片区那边只留一行调用）。对照笑满天实景：
 * - 橙钢方塔：四角立柱 + 每节横杆 + 三面 X 斜杆，斜杆上挂一串暖白灯泡（白天是灯泡色点，夜里亮成串，不做霓虹）。
 * - 下段 19 m 彩绘图腾：四节方截面面具（青 / 红 / 蓝 / 黄），大圆眼、黑眉、红嘴白牙，眼睛是漆不是灯。
 * - 塔顶黑色操作舱 + 一圈栏杆 + 碟形天线 + 桅杆红色航空灯；塔背中段检修小平台。
 * - 背后一对红褐 A 字斜撑（座架背面敞口，脚位与碰撞不变）。
 * - 红褐八角站台 + 青白菱纹裙边 + 深红木栏；拆掉粉紫雨棚，招牌挂到图腾顶上方的塔正面。
 * - 座架（运转层骨）：红褐 U 框 + 青底菱纹檐板；16 座朝外（座表 / 走位 / 离座 = seat.ts，几何常量与这里互锁）。
 * 碰撞（站台 r 4.7 / 操作亭 / 木栅 / 斜撑脚）与旧版逐个相同；高大件进常驻层，五官 / 栏 / 菱纹进片区近景层。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { htlLift, rideBone, rideHeightK, rideStatic } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import { booth, fenceLine, palisade, steps } from '../../kits/ride-parts-west-dream.ts'
import { bm, glow, place, sign, signH, world, type ParkBuild } from '../../kits/legacy.ts'
import type { Kit } from '../../../kit.ts'
import { HTL_YAW } from '../../lands/west/spec.ts'
import { MLD_LAND_TONES } from '../../style/palette.ts'
import htlFlow from './flow.ts'
import { HTL_DECK, htlSeat } from './seat.ts'

const TONE = MLD_LAND_TONES.west
/** 塔身半宽（立柱中心）、图腾顶高。 */
const TW = 1.5
const TT = 19.6
/** 座架内净半宽（seat.ts IN 镜像）。 */
const IN = 1.95

const BROWN = 0x7a3524
const WOOD = 0x6b2a1e
const CREAM = 0xefe6d2
const TEAL = 0x2f8f8b
const RED = 0xb9382c
const GOLD = 0xe2b03a
const INK = 0x1e1e22
/** 座椅（座面 / 靠背）。 */
const SEAT_C = 0x3b4252
const BULB = 0xf6e2a4

/** 图腾四节（下 → 上）：身色、眉檐、眼圈、喙、嘴。 */
const TOTEM: readonly { h: number; body: number; brow: number; ring: number; beak: number; mouth: number }[] = [
  { h: 5.0, body: TEAL, brow: GOLD, ring: CREAM, beak: RED, mouth: INK },
  { h: 4.4, body: RED, brow: TEAL, ring: GOLD, beak: GOLD, mouth: CREAM },
  { h: 4.8, body: 0x2e5d8c, brow: RED, ring: CREAM, beak: GOLD, mouth: RED },
  { h: 4.8, body: GOLD, brow: INK, ring: TEAL, beak: RED, mouth: INK },
]

/** 竖直圆片（法线朝局部 +z，从 z 往外长 h）。 */
/**
 * 桌面护肩座（座面、靠背尺寸同 kits harnessSeat）：两根细护肩杆从肩后斜下，下端接腰腹横杠成 U 形护具（手扶的那根，rider.ts BAR.desk 同位）。
 * 旧版胸前横杠 0.52 × 0.16 × 0.18 m 在眼下 50°：低头 35° 时自己和邻座的横杠连成一道金栏杆横过下半屏。
 * 现在横杠在腰腹（眼下约 72°），低头也压在画面下沿以外，画面里是自己悬空的腿和脚下的园子。
 */
function htlHarness(k: Kit, x: number, y: number, z: number, ry: number): void {
  const s = k.at(x, y, z, ry)
  s.box(SEAT_C, 0.56, 0.12, 0.5, 0, 0, 0)
  s.box(SEAT_C, 0.6, 1.05, 0.14, 0, 0.55, -0.27)
  for (const e of [-1, 1]) s.box(GOLD, 0.06, 0.6, 0.06, e * 0.27, 0.62, 0.02, 0, -0.35)
  s.box(GOLD, 0.6, 0.06, 0.07, 0, 0.31, 0.14)
}

function disc(k: Kit, c: number, r: number, h: number, seg: number, x: number, y: number, z: number): void {
  k.cyl(c, r, r, h, seg, x, y, z, 0, Math.PI / 2)
}

/** 一面面具：f = 贴在这面上的近景层（局部 +z 朝外），eyes = 常驻层（远看也有大圆眼）。 */
function mask(f: Kit, eyes: Kit, s: (typeof TOTEM)[number], w: number, full: boolean): void {
  const ey = s.h * 0.62
  const seg = full ? 8 : 6
  for (const sx of [-0.7, 0.7]) {
    disc(eyes, s.ring, 0.62, 0.06, seg, sx, ey, 0)
    disc(eyes, INK, 0.26, 0.12, seg, sx, ey, 0)
    if (full) disc(f, CREAM, 0.44, 0.09, seg, sx, ey, 0)
  }
  if (!full) return
  // 黑眉（内低外高）、喙、红嘴白牙、两侧彩条
  for (const e of [-1, 1]) f.box(INK, 1.2, 0.22, 0.12, e * 0.72, ey + 0.82, 0.06, 0, 0, e * 0.22)
  f.box(s.beak, 0.62, 1.25, 0.42, 0, s.h * 0.38, 0.18, 0, -0.28)
  f.box(s.mouth, 1.7, 0.42, 0.1, 0, s.h * 0.17, 0.05)
  for (let i = -3; i <= 3; i++) f.box(CREAM, 0.16, 0.16, 0.06, i * 0.22, s.h * 0.17 + 0.13, 0.12)
  for (const e of [-1, 1]) f.box(s.brow, 0.26, s.h * 0.62, 0.06, e * (w / 2 - 0.2), s.h * 0.08, 0.03)
}

/** 八角站台的一条裙边：奶白底带 + 青红相间菱块。 */
function skirt(k: Kit, a: number, full: boolean): void {
  const s = k.at(Math.sin(a) * 4.83, 0, Math.cos(a) * 4.83, a)
  s.box(CREAM, 3.9, 0.26, 0.04, 0, 0.3, 0)
  if (!full) return
  for (let i = 0; i < 8; i++) s.box(i % 2 ? RED : TEAL, 0.2, 0.2, 0.05, -1.68 + i * 0.48, 0.3, 0.02, 0, 0, Math.PI / 4)
}

export function htlTower(b: ParkBuild): void {
  const s = MLD_SITES.hongtianlei
  const p = place(b, 'west', s.x, s.z, HTL_YAW)
  const mob = b.toon.tier !== 'desktop'
  const R = p.k.on(rideStatic(b))
  const k = p.k
  // R1b-5：锚点 k 1.5 → 塔高 45 m（SCALE-PLAN 视廊 lakeshore-htl）
  const H = 30 * rideHeightK('hongtianlei')
  const DECK = HTL_DECK
  const ORANGE = TONE.htlSteel[0]
  const ORANGE2 = TONE.htlSteel[1]
  const O8 = Math.PI / 8

  // ── 站台：红褐八角台 + 沙色台面 + 菱纹裙边；左前进站 / 正前出站各两级台阶
  k.cyl(BROWN, 5.2, 5.2, DECK - 0.08, 8, 0, 0, 0, O8)
  k.cyl(0xb9a68a, 5.25, 5.25, 0.08, 8, 0, DECK - 0.08, 0, O8)
  for (let i = 0; i < 8; i++) skirt(k, (i * Math.PI) / 4, !mob)
  steps(k, 0, 4.95, 0, 2.4, DECK, 2, 0x9a8a76, 0.3)
  steps(k, -3.5, 3.5, -Math.PI / 4, 1.8, DECK, 2, 0x9a8a76, 0.3)
  // 深红木栏（r 5.0 八角弦）：正前（出站）与左前（进站）两条边留口
  const V = (i: number): [number, number] => [Math.sin(O8 + (i * Math.PI) / 4) * 5.0, Math.cos(O8 + (i * Math.PI) / 4) * 5.0]
  const kd = k.at(0, DECK, 0)
  // 手机：两道横杆 + 角柱（旧版整块实心板挡满落地第一视角的下半屏）
  for (let i = 0; i < 6; i++) {
    const [ax, az] = V(i)
    const [bx, bz] = V(i + 1)
    if (mob) {
      const w = Math.hypot(bx - ax, bz - az)
      const ry = Math.atan2(bx - ax, bz - az) + Math.PI / 2
      for (const [y, h] of [[0.98, 0.12], [0.5, 0.08]] as const) kd.block(WOOD, w, h, 0.1, (ax + bx) / 2, y, (az + bz) / 2, ry)
    } else fenceLine(kd, ax, az, bx, bz, WOOD, WOOD, 1.15, 2.0)
  }
  if (mob) for (let i = 0; i <= 6; i++) kd.block(WOOD, 0.14, 1.1, 0.14, V(i)[0], 0, V(i)[1])

  // ── 塔：四角橙钢立柱（常驻）+ 图腾以上每节横杆（常驻）+ 三面 X 斜杆（桌面两根、手机一根）+ 斜杆灯泡串
  const C: readonly (readonly [number, number])[] = [[-TW, -TW], [TW, -TW], [TW, TW], [-TW, TW]]
  for (const [x, z] of C) R.block(ORANGE, 0.38, H - DECK, 0.38, x, DECK, z)
  const bay = 3.05
  /** 面 f：C[f] → C[f+1]；1 = 右面、2 = 正面、3 = 左面（0 = 背面，对着斜撑，不挂灯）。 */
  for (let y = TT; y < H - 4; y += bay) {
    const y1 = Math.min(y + bay, H - 4)
    for (let f = 0; f < 4; f++) {
      const [ax, az] = C[f]!
      const [cx, cz] = C[(f + 1) % 4]!
      bm(R, ORANGE2, ax, y, az, cx, y, cz, 0.2)
      bm(R, ORANGE2, ax, y, az, cx, y1, cz, 0.13)
      if (!mob) bm(k, ORANGE2, cx, y, cz, ax, y1, az, 0.13)
      if (f === 0 || (mob && f !== 2)) continue
      const n = mob ? 2 : 3
      for (const [x0, z0, x1, z1] of mob ? [[ax, az, cx, cz]] : [[ax, az, cx, cz], [cx, cz, ax, az]]) {
        for (let q = 1; q <= n; q++) {
          const u = q / (n + 1)
          const ox = (cx - ax === 0 ? Math.sign(ax) : 0) * 0.14
          const oz = (cz - az === 0 ? Math.sign(az) : 0) * 0.14
          p.chase.box(BULB, 0.17, 0.17, 0.17, x0 + (x1 - x0) * u + ox, y + (y1 - y) * u, z0 + (z1 - z0) * u + oz)
        }
      }
    }
  }
  // 塔背中段检修平台（对着斜撑）
  R.block(0x2a2a30, 3.4, 0.16, 1.3, 0, TT + 6.1, -TW - 0.75)
  if (!mob) {
    for (const e of [-1, 0, 1]) k.block(0x2a2a30, 0.06, 1.0, 0.06, e * 1.6, TT + 6.26, -TW - 1.35)
    k.box(0x2a2a30, 3.3, 0.06, 0.06, 0, TT + 7.2, -TW - 1.35)
  }

  // ── 图腾：四节方截面，眉檐常驻；正面大圆眼常驻，五官近景；桌面左右两面也画
  const TOTW = 3.3
  let ty = DECK
  for (const sg of TOTEM) {
    R.block(sg.body, TOTW, sg.h - 0.45, TOTW, 0, ty, 0)
    R.block(sg.brow, TOTW + 0.3, 0.45, TOTW + 0.3, 0, ty + sg.h - 0.45, 0)
    for (const ry of mob ? [0] : [0, Math.PI / 2, -Math.PI / 2]) {
      const fx = Math.sin(ry) * (TOTW / 2 + 0.01)
      const fz = Math.cos(ry) * (TOTW / 2 + 0.01)
      mask(k.at(fx, ty, fz, ry), (ry === 0 ? R : k).at(fx, ty, fz, ry), sg, TOTW, !mob)
    }
    ty += sg.h
  }
  // 招牌：图腾顶上方的塔正面（深木底板 + 原名牌），座架内净 1.94 之内
  const SW = 3.4
  const sh = signH('hongtianlei', SW)
  R.box(0x4a2f1f, SW + 0.3, sh + 0.3, 0.1, 0, TT + 1.7, TW + 0.12)
  sign(p, 'hongtianlei', SW, 0, TT + 1.7, TW + 0.19)

  // ── 塔顶：黑色操作舱 + 平台栏杆 + 碟形天线 + 桅杆红灯
  const top = H - 4
  R.block(0x2a2a30, 4.6, 0.25, 4.6, 0, top, 0)
  R.block(0x1f2024, 3.2, 2.6, 3.2, 0, top + 0.25, 0)
  R.block(0x2a2a30, 3.6, 0.22, 3.6, 0, top + 2.85, 0)
  k.box(0x4a5660, 2.4, 0.75, 0.06, 0, top + 1.75, 1.62)
  for (const e of [-1, 1]) k.box(0x4a5660, 0.06, 0.75, 2.4, e * 1.62, top + 1.75, 0)
  for (const e of [-1, 1]) {
    k.box(INK, 4.6, 0.07, 0.07, 0, top + 1.25, e * 2.27)
    k.box(INK, 0.07, 0.07, 4.6, e * 2.27, top + 1.25, 0)
    if (!mob) for (const q of [-1, 0, 1]) {
      k.block(INK, 0.06, 1.0, 0.06, q * 2.2, top + 0.25, e * 2.27)
      k.block(INK, 0.06, 1.0, 0.06, e * 2.27, top + 0.25, q * 2.2)
    }
  }
  R.cyl(0xd9d4c8, 0.85, 0.12, 0.38, mob ? 8 : 12, 1.75, top + 3.5, -0.9, 0, 0, -Math.PI / 2.6)
  R.cyl(0xc8c8c8, 0.06, 0.06, 0.9, 4, 1.1, top + 3.07, -0.9)
  R.cyl(0xc8c8c8, 0.07, 0.05, 3.4, 4, -0.8, top + 3.07, 0.6)
  k.ball(0xc0392b, 0.16, -0.8, top + 6.55, 0.6, 6, 4)

  // ── 背后 A 字斜撑（红褐，靠在塔背上；座架背面敞口让它穿过）：弦杆常驻、横撑 / 腹杆近景
  const FZ = -12.5
  const TY = 33
  for (const e of [-1, 1]) {
    bm(R, BROWN, e * 2.4, 0.4, FZ, e * 1.0, TY, -TW, 0.5)
    k.block(0x8a8478, 1.6, 0.5, 1.6, e * 2.4, 0, FZ)
    const foot = world(p, e * 2.4, FZ)
    b.extra.push({ kind: 'circle', x: foot.x, z: foot.z, r: 1.0, label: 'htl-brace-foot' })
  }
  const SEG = 8
  const lerpB = (u: number) => [2.4 + (1.0 - 2.4) * u, 0.4 + (TY - 0.4) * u, FZ + (-TW - FZ) * u] as const
  for (let q = 1; q < SEG; q++) {
    const [x, y, z] = lerpB(q / SEG)
    bm(q % 2 ? R : k, BROWN, -x, y, z, x, y, z, 0.26)
    if (!mob) {
      const [x1, y1, z1] = lerpB((q + 1) / SEG)
      bm(k, BROWN, -x, y, z, x1, y1, z1, 0.16)
    }
  }

  // ── 座架（运转层骨）：红褐 U 框套在图腾外，前 4 + 左右各 6 座朝外，背面敞口；顶上青底菱纹檐板
  const lift = (t: number, m: THREE.Matrix4) => {
    m.makeTranslation(0, htlLift(t) * (H - 9), 0)
  }
  const ck = rideBone(b, 'hongtianlei', R.m, lift)
  for (const y of [DECK + 0.5, DECK + 2.7]) {
    ck.box(BROWN, IN * 2 + 0.5, 0.26, 0.26, 0, y, IN + 0.12)
    for (const e of [-1, 1]) ck.box(BROWN, 0.26, 0.26, IN * 2 + 0.25, e * (IN + 0.12), y, 0)
  }
  for (const [x, z] of [[-IN, IN], [IN, IN], [-IN, -IN], [IN, -IN]] as const) ck.box(BROWN, 0.24, 2.6, 0.24, x + Math.sign(x) * 0.12, DECK + 1.6, z + Math.sign(z) * 0.12)
  const HY = DECK + 3.08
  ck.box(TEAL, IN * 2 + 0.7, 0.46, 0.07, 0, HY, IN + 0.3)
  for (const e of [-1, 1]) ck.box(TEAL, 0.07, 0.46, IN * 2 + 0.5, e * (IN + 0.3), HY, 0)
  if (!mob) {
    for (let i = 0; i < 9; i++) ck.box(i % 2 ? RED : CREAM, 0.24, 0.24, 0.05, -1.92 + i * 0.48, HY, IN + 0.35, 0, 0, Math.PI / 4)
    for (const e of [-1, 1]) for (let i = 0; i < 9; i++) ck.box(i % 2 ? RED : CREAM, 0.05, 0.24, 0.24, e * (IN + 0.35), HY, -1.92 + i * 0.48, 0, Math.PI / 4)
  }
  const SEAT_Y = DECK + 0.47
  const SEAT_D = IN + 0.42
  const XS = [-1.3, -0.43, 0.43, 1.3] as const
  const ZS = [-1.55, -0.93, -0.31, 0.31, 0.93, 1.55] as const
  // 座上的人 = 坐进来的游客（V2-A），不画假人
  if (!mob) {
    for (const x of XS) htlHarness(ck, x, SEAT_Y, SEAT_D, 0)
    for (const e of [-1, 1]) for (const z of ZS) htlHarness(ck, e * SEAT_D, SEAT_Y, -e * z, (e * Math.PI) / 2)
  } else {
    for (const [x, z, ry, w] of [[0, SEAT_D, 0, 3.5], [-SEAT_D, 0, -Math.PI / 2, 3.7], [SEAT_D, 0, Math.PI / 2, 3.7]] as const) {
      const bk = ck.at(x, SEAT_Y, z, ry)
      bk.block(SEAT_C, w, 1.0, 0.5, 0, -0.06, -0.12)
      bk.box(GOLD, w - 0.1, 0.16, 0.18, 0, 0.62, 0.26)
    }
  }
  registerSeat(b, 'west.htl', htlSeat(R.m, lift, !mob, htlFlow.load ?? null))

  // ── 夜：舱窗暖光 + 桅杆红灯（灯泡串本身在 chase 层）
  glow(p, 0, top + 1.75, 1.8, 0xffc98a, 1.6)
  glow(p, -0.8, top + 6.55, 0.6, 0xff3a2a, 1.0)

  // ── 操作亭（站台左侧、窗朝站台）
  booth(p, -7.4, -1.4, Math.PI / 2, 0x6e472b, 0x8a3a2a, GOLD, mob)
  const bw = world(p, -7.4, -1.4)
  b.extra.push({ kind: 'circle', x: bw.x, z: bw.z, r: 1.4, label: 'htl-booth' })
  // ── 背后尖头木栅
  palisade(k, 7.6, Math.PI * 0.62, Math.PI * 1.38, 4.2, 1.6, 0x8a6a46, 0x6a4a2e, mob)
  for (let a = Math.PI * 0.62; a <= Math.PI * 1.38 + 1e-6; a += (Math.PI * 0.76) / 6) {
    const w = world(p, Math.sin(a) * 7.6, Math.cos(a) * 7.6)
    b.extra.push({ kind: 'circle', x: w.x, z: w.z, r: 1.1, label: 'htl-palisade' })
  }
  // 站台碰撞：圆 r 4.7（入口点 HTL_IN 在 5.14，留 0.44 > 玩家半径）
  b.extra.push({ kind: 'circle', x: s.x, z: s.z, r: 4.7, label: 'htl-deck' })
  b.clear.push({ x: s.x, z: s.z, r: 9 })
  const bc = world(p, 0, -8)
  b.clear.push({ x: bc.x, z: bc.z, r: 5 })
}
