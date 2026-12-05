// @frame plan
/**
 * 南太平洋水上设备（R1b-6 收尾）：飞艇冲浪 + 镭射战船 + 蹦极回收艇。静态件画进片区 / 常驻桶，会动的船交给 rides.ts 合 partRig。
 *
 * - 飞艇冲浪（baidu_verified_airship_02）：码头 → 链条坡 → 灰岩火山顶 U 弯 → 西坡白滑槽俯冲 → 碧绿击水池 → 导流槽漂回码头；
 *   3 艘 4 排 × 4 座橘红大船，60 s 一轮错相 20 s。茅草双檐站房 + 红燕尾旗 + 竹栏栈台。
 * - 镭射战船（official_pacific_01）：Ø26 墨绿池 + 灰石驳岸 + 黄管栏杆 + 池心火山激光靶岛 + 西岸茅草顶木栈码头；
 *   黑胶圈黄船体黄顶棚碰碰船 12 艘（移动 10），绕靶岛游弋、自转、轻颠。
 * - 蹦极回收艇：红白小快艇，吊点下方候人 → 送岸边小码头 → 回位（相位同 life/ride-phase BUNGEE_*）。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { fringe } from '../../kits/polynesian.ts'
import { WOOD_D, bm, glow, hip, isWater, place, rockGeo, shade, triGeo, type Kit, type ParkBuild } from '../../kits/legacy.ts'
import { booth, fenceLine, gate, litSign, rider } from '../../kits/ride-parts-pirate-pacific.ts'
import { rideHeightK } from '../../life/rides.ts'
import { BED_Y, WATER_Y, groundHeight } from '../../terrain.ts'
import { lerp, makeTrack, mod, smooth, sweep, trackAt, trackPose, trackPts, rect, type P3, type Prof, type Track } from './track.ts'
import { laserDock, dockPoint } from '../../rides/pacific.laser/flow.ts'
import { berthAngle, LASER_CAPACITY, LASER_FLEET, LASER_RADIUS, LASER_RUN, laserHelm } from '../../rides/pacific.laser/seat.ts'
import { MLD_LAND_TONES } from '../../style/palette.ts'

const TAU = Math.PI * 2
const THATCH = MLD_LAND_TONES.pacific.thatch.light
const THATCH_D = MLD_LAND_TONES.pacific.thatch.dark
const FLAG_RED = 0xd8282a
const footY = (x: number, z: number): number => (isWater(x, z) ? BED_Y : groundHeight(x, z))

// ── 飞艇冲浪 ──────────────────────────────────────────────────────────────

export const SURF_CYCLE = 60
export const SURF_BOATS = 3
/** 槽截面（逆时针，U 形开口朝上，外宽 2.6、内宽 2.16、壁高 0.85）。 */
const TROUGH: Prof = [[-1.3, 0.85], [-1.3, -0.22], [1.3, -0.22], [1.3, 0.85], [1.08, 0.85], [1.08, 0.02], [-1.08, 0.02], [-1.08, 0.85]]
const SURF_HULL = 0xe2482a
const SURF_SEAT = 0x24468a
const SURF_ROWS = 4

export interface Surf {
  readonly tr: Track
  s(t: number): number
}

/** 水道：码头（南行）→ 链条坡 → 火山顶右弯 → 西向俯冲 → 池心击水 → 池东北口出 → 湖面绕回码头（闭环，园区坐标）。 */
export function surfRide(b: ParkBuild, desk: boolean): Surf {
  const W = WATER_Y - 0.2
  const top = groundHeight(108.6, -3.3) + 8 * rideHeightK('surfPool')
  const pts: P3[] = [
    [108.6, W, 21.6], [108.6, W, 16.0], [108.6, W + 0.12, 11.2], [108.6, top - 0.5, -1.4], [108.35, top, -3.3], [107.1, top, -4.55],
    [105.2, top - 0.45, -4.6], [101.2, top - 4.9, -4.0], [97.7, W + 1.2, -3.3], [94.6, W + 0.05, -2.7], [89.5, W, -1.6],
    [87.4, W, 2.0], [90.6, W, 5.2], [97.6, W, 4.6], [101.6, W, 8.6], [103.9, W, 14.2], [104.7, W, 20.4], [107.0, W, 23.8],
  ]
  const tr = makeTrack(pts, true, 10)
  const K = tr.knots
  // R1b-6：滑槽 / 立柱 / 火山随南太平洋簇流式（远看由远圈代理兜底，不占常驻层）
  const ks = b.solid.pacific
  // 滑槽：码头末端 → 链条坡 → 顶 → 俯冲 → 击水段（白槽 + 天蓝槽底 + 链条中缝）
  const sA = K[2] - 1.5
  const sB = K[9] + 1.0
  const path = trackPts(tr, sA, sB, desk ? 1.0 : 1.6)
  ks.geo(0xeef6fa, sweep(path, TROUGH), 0, 0, 0)
  ks.geo(0x3aa8e0, sweep(path, [[1.04, 0.05], [-1.04, 0.05]], false), 0, 0, 0)
  if (desk) ks.geo(0x37474f, sweep(trackPts(tr, K[2], K[3] + 1.5, 1.6), [[0.16, 0.08], [-0.16, 0.08]], false), 0, 0, 0)
  // 立柱（蓝 / 白 / 黄三色交替，落湖床或地面）+ 槽下横梁
  const COL = [0x1f5fd0, 0xffffff, 0xf2c81e] as const
  const v = new THREE.Vector3()
  const sv = new THREE.Vector3()
  const cols = [K[2] + 1.2, K[2] + 4.6, K[2] + 8.2, K[2] + 11.8, K[3] - 0.5, K[5], K[6] + 1.6, K[7], K[8] - 0.6]
  cols.forEach((s, i) => {
    trackAt(tr, s, v)
    const under = v.y - 0.3
    for (const e of [-0.95, 0.95]) {
      trackAt(tr, s + 0.01, sv)
      const dx = sv.x - v.x
      const dz = sv.z - v.z
      const l = Math.hypot(dx, dz) || 1
      const x = v.x + (dz / l) * e
      const z = v.z - (dx / l) * e
      const g = footY(x, z)
      if (under - g > 0.4) ks.cyl(COL[i % 3], 0.2, 0.2, under - g, 6, x, g, z, 0, 0, 0, true)
    }
    if (under - footY(v.x, v.z) > 0.4) ks.box(COL[(i + 1) % 3], 2.3, 0.22, 0.3, v.x, under, v.z, Math.atan2(sv.x - v.x, sv.z - v.z))
  })
  // 链条坡钢桁架（两侧弦杆 + 斜腹杆，照片里的灰色提升架）
  if (desk) {
    const a = new THREE.Vector3()
    const c = new THREE.Vector3()
    for (let s = K[2] + 1; s < K[3] - 0.5; s += 1.6) {
      trackAt(tr, s, a)
      trackAt(tr, s + 1.6, c)
      for (const e of [-1.45, 1.45]) {
        bm(ks, 0x9aa3ab, a.x + e, a.y + 0.9, a.z, c.x + e, c.y + 0.9, c.z, 0.08)
        bm(ks, 0x9aa3ab, a.x + e, a.y - 0.2, a.z, c.x + e, c.y + 0.9, c.z, 0.06)
      }
    }
  }
  // 陆上滑槽脚：两块包围盒（链条坡末段 / 俯冲坡脚）
  b.extra.push(
    { kind: 'box', x: 108.6, z: 3.4, hw: 1.5, hd: 5.6, rot: 0, label: 'surf-lift' },
    { kind: 'box', x: 104.1, z: -4.3, hw: 2.3, hd: 1.7, rot: 0, label: 'surf-drop' },
  )
  surfRock(b, desk, top)
  surfPool(b, desk, tr)
  surfStation(b, desk)
  const T0 = 10
  const T1 = 13
  const T2 = 25
  const T3 = 28
  const T4 = 30.4
  const T5 = 33.4
  return {
    tr,
    s(t) {
      const u = mod(t, SURF_CYCLE)
      if (u < T0) return K[1]
      if (u < T1) return lerp(K[1], K[2], smooth((u - T0) / (T1 - T0)))
      if (u < T2) return lerp(K[2], K[4], (u - T1) / (T2 - T1))
      if (u < T3) return lerp(K[4], K[6], smooth((u - T2) / (T3 - T2)))
      if (u < T4) return lerp(K[6], K[9], ((u - T3) / (T4 - T3)) ** 2)
      if (u < T5) return lerp(K[9], K[10], 1 - (1 - (u - T4) / (T5 - T4)) ** 2)
      return lerp(K[10], tr.len + K[1], smooth((u - T5) / (SURF_CYCLE - T5)))
    },
  }
}

/** 灰岩火山：滑槽脚下的大岩丘（U 弯落在丘顶）+ 后侧尖峰 + 火山口暖橙熔岩光。 */
function surfRock(b: ParkBuild, desk: boolean, top: number): void {
  const s = MLD_SITES.surfRock
  const k = b.solid.pacific
  const pal = [0x4a4746, 0x6b6866, 0x8d8a86] as const
  const d = desk ? 2 : 1
  k.geo(0xffffff, rockGeo(d, 31, 6.6, top - 0.9, 6.2, { pal, band: 1.6 }), s.x - 1.6, 0, s.z + 0.6)
  k.geo(0xffffff, rockGeo(d, 37, 4.0, top + 4.5, 3.8, { pal, band: 1.6 }), s.x + 2.4, 0, s.z - 2.2)
  if (desk) {
    k.geo(0xffffff, rockGeo(1, 41, 3.2, 2.6, 3.0, { pal, band: 1.2 }), s.x + 4.2, 0, s.z + 3.0)
    k.geo(0xffffff, rockGeo(1, 43, 2.6, 2.0, 2.4, { pal, band: 1.2 }), s.x - 5.4, 0, s.z - 3.6)
  }
  // 火山口：暗红内壁 + 熔岩橙（夜亮）+ 光晕
  const p = place(b, 'pacific', s.x + 2.4, s.z - 2.2, 0, 0)
  const cy = top + 4.1
  p.k.cyl(0x5a2018, 1.9, 1.2, 0.5, desk ? 10 : 6, 0, cy - 0.2, 0, 0, 0, 0, true)
  p.neon.cyl(0xff6a1a, 1.3, 1.3, 0.08, desk ? 10 : 6, 0, cy, 0)
  glow(p, 0, cy + 0.6, 0, 0xff7a2a, 2.6)
  b.clear.push({ x: s.x, z: s.z, r: 8 })
}

/** 击水池：蓝漆混凝土池沿（湖面上 0.35 m）+ 回码头导流槽木栏。 */
function surfPool(b: ParkBuild, desk: boolean, tr: Track): void {
  const s = MLD_SITES.surfPool
  const k = b.solid.pacific
  const ring: THREE.Vector3[] = []
  const n = desk ? 28 : 16
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU
    ring.push(new THREE.Vector3(s.x + Math.sin(a) * (s.r + 0.6), WATER_Y, s.z + Math.cos(a) * (s.r + 0.6)))
  }
  k.geo(0x2f86d8, sweep(ring, rect(-0.35, 0.35, -0.3, 0.35), true, true), 0, 0, 0)
  // 导流槽：池东口 → 码头，两侧木栏（桌面）
  if (desk) {
    const K = tr.knots
    const rail = trackPts(tr, K[12], K[17] + 2, 1.6)
    for (const e of [-1.35, 1.35]) {
      const side = rail.map(v => v.clone())
      k.geo(0x8a6a3a, sweep(side, rect(e - 0.08, e + 0.08, 0.25, 0.55)), 0, 0, 0)
    }
  }
}

/** 茅草双檐站房 + 竹栏栈台（槽西侧上下船）+ 售票亭 + 原名木招牌 + 红燕尾旗。 */
function surfStation(b: ParkBuild, desk: boolean): void {
  const s = MLD_SITES.surfStation
  const p = place(b, 'pacific', s.x, s.z, 0)
  const k = p.k
  // 栈台面：地面 / 水面上 0.55 中取高（冲浪船舷 ≈ 水面 − 0.3，跨一步下船）
  const deckY = Math.max(WATER_Y + 0.55, p.y + 0.05) - p.y
  // 栈台：站房西沿 → 水槽东壁（x 109.9）
  const west = 109.95 - s.x
  k.block(0x9a6a40, s.hw - west, 0.2, s.hd * 2 - 1, (west + s.hw) / 2 - 0.0, deckY - 0.2, -0.5)
  for (let z = -s.hd + 0.8; z <= s.hd - 1.6; z += 1.8) k.cyl(WOOD_D, 0.12, 0.12, deckY + 0.6, 5, west + 0.3, -0.6, z)
  // 站房：柱 + 双檐茅草顶（上檐小、下檐大）+ 山墙黄竹编
  for (const [x, z] of [[-2.6, -4.6], [2.6, -4.6], [-2.6, 4.2], [2.6, 4.2]] as const) k.block(WOOD_D, 0.3, 3.6, 0.3, x, deckY, z)
  // R4：两叠草顶带 aPat thatch 草束纹；下檐一圈橙白鲨齿流苏（kits/polynesian fringe，桌面档，每齿 1 三角形）
  const th = k.at()
  th.pat = PATTERN_INDEX.thatch
  hip(th, THATCH, 7.4, 11.2, 1.9, 0, deckY + 3.6, -0.2)
  k.block(0xe6c45a, 3.6, 1.6, 0.2, 0, deckY + 4.3, -5.4)
  hip(th, THATCH_D, 4.6, 7.0, 2.2, 0, deckY + 5.4, -0.2)
  if (desk) {
    const fy = deckY + 3.6
    const fr: readonly [number, number] = [0xe8662a, 0xf4efe6]
    const ring: readonly (readonly [number, number])[] = [[3.7, -5.8], [3.7, 5.4], [-3.7, 5.4], [-3.7, -5.8]]
    ring.forEach(([ax, az], i) => {
      const [bx, bz] = ring[(i + 1) % 4]
      fringe(p.cloth, fr, [ax, fy, az], [bx, fy, bz], Math.round(Math.hypot(bx - ax, bz - az) / 0.56), 0.34)
    })
  }
  if (desk) for (let i = 0; i < 6; i++) k.box(0x2b2b2b, 0.12, 0.45, 0.08, -1.25 + i * 0.5, deckY + 4.6, -5.52)
  // 檐角红燕尾旗
  const c = p.cloth
  for (const [x, z] of [[-3.4, -5.6], [3.4, -5.6], [0, -3.6]] as const) {
    c.block(WOOD_D, 0.06, 2.2, 0.06, x, deckY + 5.2, z)
    c.geo(FLAG_RED, triGeo(0.7, 1.1), x + 0.55, deckY + 7.0, z, Math.PI / 2, 0, -Math.PI / 2)
  }
  // 竹栏（栈台东 / 北 / 南三面，西侧对水槽开口）
  for (const [ax, az, bx, bz] of [[s.hw - 0.2, -s.hd + 0.5, s.hw - 0.2, s.hd - 1.5], [west + 0.2, -s.hd + 0.5, s.hw - 0.2, -s.hd + 0.5]] as const) {
    fenceLine(k, ax, az, bx, bz, 1.0, deckY)
  }
  gate(k, west + 1.4, -1.0, Math.PI / 2, 1.2, deckY)
  booth(p, s.hw + 1.2, -s.hd + 2.0, -Math.PI / 2, 1.6, 1.6, 2.2, 0xf2e6c8, 0xc8402a)
  // 原名招牌：正面朝东（主路 30）
  litSign(p, 'surf', 3.6, s.hw - 0.1, deckY + 3.0, -0.2, Math.PI / 2, 0x3a2414, 0xffd08a)
  glow(p, 0, deckY + 3.3, 0, 0xffd08a, 1.4)
  shade(p, s.hw * 2 + 1, s.hd * 2 + 1)
  b.clear.push({ x: s.x, z: s.z, r: 7 })
}

/** 冲浪船（部件局部：原点 = 槽心，+z 前进）：4 排 × 4 座橘红大船 + 黄色防撞边 + 船头翘起。 */
export function drawSurfBoat(k: Kit, i: number, desk: boolean, boardingBoat: boolean): void {
  const L = 5.4
  k.box(SURF_HULL, 2.0, 0.6, L, 0, 0.35, 0)
  k.box(0xf2c81e, 2.06, 0.14, L + 0.06, 0, 0.62, 0)
  k.box(SURF_HULL, 2.0, 0.5, 0.9, 0, 0.75, L / 2 - 0.2, 0, -0.35)
  for (let r = 0; r < SURF_ROWS; r++) {
    const z = L / 2 - 1.3 - r * 1.05
    k.box(SURF_SEAT, 1.8, 0.5, 0.18, 0, 0.85, z - 0.35)
    if (boardingBoat) continue // Reserve all 16 seats for the current group.
    for (let c = 0; c < 4; c++) {
      const x = -0.67 + c * 0.45
      if (desk ? (r * 4 + c + i) % 3 !== 0 : (r + c + i) % 3 === 0) rider(k, x, 0.62, z, 0, i * 16 + r * 4 + c, r === 0)
    }
  }
}
/** 冲浪相机座位（0 号船前排左二座）。 */
export const SURF_SEAT_EYE = { eye: [-0.22, 0.62 + 0.75, 5.4 / 2 - 1.3] as const, look: [0, -0.18, 1] as const }

export function surfPose(sf: Surf, t: number, i: number, out: THREE.Matrix4): THREE.Matrix4 {
  return trackPose(sf.tr, sf.s(t - (i * SURF_CYCLE) / SURF_BOATS), out, 0.05, 0, 1.6)
}

// ── 镭射战船 ──────────────────────────────────────────────────────────────

const LASER_ISLAND_R = 3.6
export interface Laser {
  readonly x: number
  readonly z: number
  readonly boats: number
  departedAt: number
}

/** 墨绿池（湖中石砌圆池）+ 黄管栏杆 + 火山靶岛（激光靶灯）+ 西岸茅草顶木栈码头 + 原名招牌。 */
export function laserPool(b: ParkBuild, desk: boolean): Laser {
  const s = MLD_SITES.laserPool
  const k = b.solid.pacific
  const n = desk ? 36 : 12
  const ring: THREE.Vector3[] = []
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + 0.19 + (i / (n - 1)) * (TAU - 0.38)
    ring.push(new THREE.Vector3(s.x + Math.sin(a) * s.r, WATER_Y, s.z + Math.cos(a) * s.r))
  }
  // 灰石驳岸（水面上 0.9 m）+ 黄管扶手
  k.geo(0x7d7a74, sweep(ring, rect(-0.45, 0.45, -0.5, 0.9), true, false), 0, 0, 0)
  if (desk) {
    const rail = ring.map(v => v.clone())
    k.geo(0xe0b020, sweep(rail, rect(-0.07, 0.07, 1.61, 1.75), true, false), 0, 0, 0)
    for (let i = 0; i < n; i += 2) k.cyl(0xe0b020, 0.05, 0.05, 0.85, 5, ring[i].x, WATER_Y + 0.9, ring[i].z)
  }
  // 墨绿池水（压在湖面上 1 cm）
  k.cyl(0x1f5a48, s.r - 0.4, s.r - 0.4, 0.02, desk ? 28 : 16, s.x, WATER_Y + 0.01, s.z)
  // 靶岛：火山岩 + 三色激光靶（夜亮）
  const pal = [0x3a3836, 0x5c5956, 0x7a2a1a] as const
  k.geo(0xffffff, rockGeo(desk ? 2 : 1, 53, LASER_ISLAND_R, 3.2, LASER_ISLAND_R, { pal, band: 1.1 }), s.x, WATER_Y - 0.6, s.z)
  const ip = place(b, 'pacific', s.x, s.z, 0, WATER_Y)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU
    const c = [0xff2a2a, 0x2aff6a, 0xffe14a][i % 3]
    ip.neon.ball(c, 0.22, Math.sin(a) * (LASER_ISLAND_R - 0.4), 1.6 + (i % 2) * 0.9, Math.cos(a) * (LASER_ISLAND_R - 0.4), 6, 4)
  }
  glow(ip, 0, 3.6, 0, 0xff4a2a, 2.2)
  // 木台顶面与可走甲板同高。北端是有顶站台，折返队列占用南段。
  const { x, z, hw, hd, rot, deckY } = laserDock
  const dock = place(b, 'pacific', x, z, rot, deckY)
  const dk = dock.k
  dk.block(0x9a6a40, hw * 2, 0.18, hd * 2, 0, -0.18, 0)
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) dk.cyl(WOOD_D, 0.12, 0.12, deckY - BED_Y, 5, side * (hw - 0.25), BED_Y - deckY, end * (hd - 0.25))
    for (const offset of [0.25, 3.75]) dk.block(WOOD_D, 0.2, 2.6, 0.2, side * (hw - 0.25), 0, offset - hd)
  }
  hip(dk, THATCH, hw * 2, 4.4, 1.6, 0, 2.6, 2 - hd)
  litSign(dock, 'laser', 3, -hw + 0.15, 2.2, 2 - hd, -Math.PI / 2)
  if (desk) {
    for (let i = 0; i < 3; i++) dk.cyl(0x1a1a1a, 0.9, 0.9, 0.4, 10, hw - 0.3, WATER_Y - deckY + 0.05, 0.9 + i * 1.4 - hd)
  }
  for (let u = -hd + hw; u < hd + hw; u += 2 * hw) {
    const [cx, cz] = dockPoint(0, Math.min(u, hd - hw))
    b.clear.push({ x: cx, z: cz, r: hw * Math.SQRT2 })
  }
  return { x: s.x, z: s.z, boats: LASER_FLEET[desk ? 'desktop' : 'mobile'], departedAt: -Infinity }
}

/** 碰碰船（部件局部：原点 = 水面，+z 船头）：黑胶圈 + 黄船体 + 黄顶棚 + 编号牌 + 驾驶员。 */
export function drawLaserBoat(k: Kit, i: number, desk: boolean): void {
  const seg = desk ? 12 : 8
  k.cyl(0x1b1b1d, 1.05, 1.05, 0.45, seg, 0, -0.05, 0)
  k.cyl(0xf2c81e, 0.86, 0.75, 0.5, seg, 0, 0.3, 0)
  k.box(0xf2c81e, 0.7, 0.35, 0.6, 0, 0.75, 0.35)
  k.box(0x2a2a2e, 0.5, 0.45, 0.4, 0, 0.6, -0.35)
  k.cyl(0xd0d0d0, 0.035, 0.035, 1.25, 4, 0, 0.75, -0.65)
  k.cyl(0xf2c81e, 0.75, 0.6, 0.12, seg, 0, 1.95, -0.25)
  if (desk) {
    k.ball(0xff2a2a, 0.06, -0.18, 1.95, 0.48, 4, 3)
    k.ball(0xff2a2a, 0.06, 0.18, 1.95, 0.48, 4, 3)
    k.cyl(0x2a6ad8, 0.16, 0.16, 0.02, 8, 0, 0.42, 0.98, 0, Math.PI / 2, 0)
    // 水枪（激光炮）
    k.cyl(0x2aff6a, 0.06, 0.04, 0.5, 5, 0.25, 0.95, 0.55, 0, Math.PI / 2.4, 0)
  }
  if (i >= LASER_CAPACITY) rider(k, 0, 0.55, -0.35, 0, 40 + i, false)
}
/** 镭射相机座位（0 号船驾驶位）。 */
export const LASER_SEAT_EYE = { eye: [0, 0.55 + 0.75, -0.3] as const, look: [0, -0.15, 1] as const }

/** 碰碰船游弋：绕靶岛的外圈八艘从西岸泊位同速绕岛一圈，内圈背景船持续游弋。 */
export function laserPose(L: Laser, t: number, i: number, out: THREE.Matrix4, tmp = new THREE.Matrix4()): THREE.Matrix4 {
  const passenger = i < LASER_CAPACITY
  // V2 对战：玩家本班乘坐段由 rides/pacific.laser 插件开船（laserHelm），其余时候照旧绕岛
  if (laserHelm.pose?.(i, out)) return out
  const u = Math.min(1, Math.max(0, (t - L.departedAt) / LASER_RUN))
  const lap = u * u * (3 - 2 * u)
  const underway = passenger ? Math.sin(Math.PI * u) : 1
  const a = passenger
    ? berthAngle(i) + TAU * lap
    : TAU * (i - LASER_CAPACITY) / (L.boats - LASER_CAPACITY) + 0.21 * t
  const r = passenger ? LASER_RADIUS : 6.7 + 0.35 * Math.sin(t * 0.32 + i)
  const yaw = a + Math.PI / 2 + underway * 0.08 * Math.sin(0.6 * t + i)
  out.makeRotationY(yaw)
  out.multiply(tmp.makeRotationX(underway * 0.018 * Math.sin(t + i)))
  out.setPosition(L.x + Math.sin(a) * r, WATER_Y + 0.05 + underway * 0.025 * Math.sin(2 * t + i), L.z + Math.cos(a) * r)
  return out
}

// ── 蹦极回收艇 ──────────────────────────────────────────────────────────────

/** 回收艇（部件局部：原点 = 水面，+z 船头）：红船身 + 白甲板 + 舷外机 + 驾驶员。 */
export function drawRescueBoat(k: Kit, desk: boolean): void {
  k.box(0xd32f2f, 1.5, 0.6, 3.2, 0, 0.15, 0)
  k.cone(0xd32f2f, 0.75, 0.9, desk ? 6 : 4, 0, 0.15, 1.6, 0, 1, 0.8)
  k.box(0xf5f5f5, 1.4, 0.08, 2.6, 0, 0.48, -0.1)
  k.box(0xbfe6ff, 1.1, 0.4, 0.06, 0, 0.75, 0.6, 0, -0.4)
  k.box(0x263238, 0.35, 0.7, 0.4, 0, 0.3, -1.75)
  rider(k, -0.3, 0.5, -0.6, 0, 7, false)
}

/** 回收艇位置（园区 root 局部 xz）：0–16.5 s 候在吊点下 → 21.5 s 到岸边码头 → 23 s 起返航 → 29 s 回位。 */
export function rescueAt(wait: readonly [number, number], pier: readonly [number, number], t: number, cycle: number): { x: number; z: number; yaw: number } {
  const c = mod(t, cycle)
  let u = 0
  let out = true
  if (c >= 16.5 && c < 21.5) u = smooth((c - 16.5) / 5)
  else if (c >= 21.5 && c < 23) u = 1
  else if (c >= 23 && c < 29) {
    u = 1 - smooth((c - 23) / 6)
    out = false
  }
  const x = lerp(wait[0], pier[0], u)
  const z = lerp(wait[1], pier[1], u)
  const yaw = Math.atan2(pier[0] - wait[0], pier[1] - wait[1]) + (out ? 0 : Math.PI)
  return { x, z, yaw }
}

