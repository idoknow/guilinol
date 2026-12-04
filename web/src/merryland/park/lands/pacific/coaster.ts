// @frame plan
/**
 * 破浪过山车（R1b-6 收尾）：中心线 coaster-course.ts（纯数据）→ 静态轨道 / 立柱 / 站房 + 会动的列车（部件交给 rides.ts 合 partRig）。
 *
 * - 造型照实拍（official_pacific_04 / mld_aerial_2_02）：锈棕双轨 + 方脊梁 + 弧形枕木，锈橙圆柱墩（高处 A 字架），
 *   黑车身红裙边、高靠背，红脸机车打头；墩脚围火山岩。
 * - 提升段 + 坡顶 + 首降画进常驻层（rideStatic：入园视廊远看即见坡顶），其余轨道 / 站房随南太平洋簇流式。
 * - 48 s 相位（life/ride-phase：COASTER_*）：0–8 s 停站 → 出站 + 回头弯 + 链条提升 → 23 s 越顶
 *   → 惯性滑行（速度 ∝ √(2gΔh)，整段按 21 s 归一）→ 44 s 进站刹车 → 48 s 停稳。车厢侧倾随弯道（±38°）。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { fringe, swallowtail, tapaBand } from '../../kits/polynesian.ts'
import { bm, glow, hip, isWater, place, rockGeo, shade, type Kit, type ParkBuild } from '../../kits/legacy.ts'
import { BAR_Y, CONCRETE, STEEL, barSeat, booth, fenceLine, litSign, rider, stairs } from '../../kits/ride-parts-pirate-pacific.ts'
import { COASTER_BRAKE_AT, COASTER_CREST_AT, COASTER_CYCLE, COASTER_DWELL, rideStatic } from '../../life/rides.ts'
import { BED_Y, groundHeight } from '../../terrain.ts'
import { pathClearance } from '../placing.ts'
import { COASTER_LIFT_X, COASTER_PTS, COASTER_STATION_Y, COASTER_STATION_Z } from './coaster-course.ts'
import { lerp, makeTrack, mod, smooth, sweep, trackAt, trackPose, trackPts, trackTurn, rect, type Prof, type Track } from './track.ts'
import { MLD_LAND_TONES } from '../../style/palette.ts'

const RAIL = 0xa8662e
const RAIL_D = 0x7a4420
const PIER = 0xa35a2a
const ROCK = 0x3c3a3a
const BODY = 0x1d1d1f
const TRIM = 0xc8202a
const THATCH = MLD_LAND_TONES.pacific.thatch.light
const THATCH_D = MLD_LAND_TONES.pacific.thatch.dark
const WOOD = 0x6b4a2a
const G = 9.8
/** 车厢沿轨间距 / 机车长（m）。 */
const CAR_L = 1.9
const LOCO_L = 3.0
/** 车底到轨面（m）。 */
const RIDE_LIFT = 0.32
const BANK_MAX = (38 * Math.PI) / 180

/** 立柱落脚高：水面落湖床、陆地落地面。 */
const footY = (x: number, z: number): number => (isWater(x, z) ? BED_Y : groundHeight(x, z))

export interface CoasterRide {
  readonly tr: Track
  /** 车厢数（不含机车）。 */
  readonly cars: number
  /** 部件 i 局部系画法（0 = 机车，1… = 客车）。 */
  draw(i: number, k: Kit): void
  /** 部件 i → 园区 root 局部系。 */
  pose(t: number, i: number, out: THREE.Matrix4): void
  /** 机车头部弧长（周期内）。 */
  head(t: number): number
}

// ── 相位：弧长 ↔ 时间 ───────────────────────────────────────────────────────

interface Timing {
  readonly sStop: number
  /** 链条起点（提升段坡脚）。 */
  readonly sLift: number
  readonly sCrest: number
  readonly sBrake: number
  /** 越顶后弧长表（等距 1 m）→ 累计秒（归一到 COASTER_BRAKE_AT − COASTER_CREST_AT）。 */
  readonly tAt: Float32Array
  readonly bank: Float32Array
}

function nearestS(tr: Track, x: number, z: number): number {
  let best = Infinity
  let bs = 0
  for (let i = 0; i < tr.n; i++) {
    const d = Math.hypot(tr.px[i] - x, tr.pz[i] - z)
    if (d < best) {
      best = d
      bs = tr.s[i]
    }
  }
  return bs
}

function timing(tr: Track): Timing {
  const P = new THREE.Vector3()
  // 停站：车头在站台东段（尾车不越过站台西端）
  const sStop = nearestS(tr, 165.5, COASTER_STATION_Z)
  const sLift = nearestS(tr, COASTER_LIFT_X[0], 66.5)
  let crestI = 0
  for (let i = 1; i < tr.n; i++) if (tr.py[i] > tr.py[crestI]) crestI = i
  const sCrest = tr.s[crestI] + 1.5
  // 刹车起点：车头到站台西端前 4 m
  const sBrake = mod(nearestS(tr, 149, COASTER_STATION_Z) - 4, tr.len)
  const run = mod(sBrake - sCrest, tr.len)
  const n = Math.ceil(run) + 1
  const tAt = new Float32Array(n)
  trackAt(tr, sCrest, P)
  const yc = P.y
  let acc = 0
  for (let i = 1; i < n; i++) {
    trackAt(tr, sCrest + i - 0.5, P)
    // 坡顶 2.2 m/s 起，摩擦按弧长衰减 0.18 %/m
    const v = Math.max(2.2, Math.sqrt(2.2 * 2.2 + 2 * G * Math.max(0, yc - P.y)) * (1 - 0.0018 * i))
    acc += 1 / v
    tAt[i] = acc
  }
  const k = (COASTER_BRAKE_AT - COASTER_CREST_AT) / acc
  for (let i = 0; i < n; i++) tAt[i] *= k
  // 侧倾：按归一后的速度与水平曲率，atan(v²κ/g)，限 ±38°，再 9 m 滑动平均
  const L = Math.ceil(tr.len)
  const raw = new Float32Array(L)
  for (let s = 0; s < L; s++) {
    const off = mod(s - sCrest, tr.len)
    let v = 3.5
    if (off < n - 1) {
      const i = Math.max(1, Math.floor(off))
      v = 1 / Math.max(1e-3, tAt[i] - tAt[i - 1])
    }
    raw[s] = Math.max(-BANK_MAX, Math.min(BANK_MAX, Math.atan((v * v * trackTurn(tr, s)) / G)))
  }
  const bank = new Float32Array(L)
  for (let s = 0; s < L; s++) {
    let sum = 0
    for (let d = -4; d <= 4; d++) sum += raw[mod(s + d, L)]
    bank[s] = sum / 9
  }
  return { sStop, sLift, sCrest, sBrake, tAt, bank }
}

/** 链条速度（m/s）。 */
const LIFT_V = 4.2

function headAt(tr: Track, T: Timing, t: number): number {
  const c = mod(t, COASTER_CYCLE)
  if (c < COASTER_DWELL) return T.sStop
  if (c < COASTER_CREST_AT) {
    // 出站 + 回头弯：静止起步、末速 = 链条速度（三次缓动 f = a x³ + b x²）；链条段匀速 LIFT_V 到坡顶
    const DA = mod(T.sLift - T.sStop, tr.len)
    const DB = mod(T.sCrest - T.sLift, tr.len)
    const tB = Math.min(DB / LIFT_V, COASTER_CREST_AT - COASTER_DWELL - 3)
    const tA = COASTER_CREST_AT - COASTER_DWELL - tB
    const u = c - COASTER_DWELL
    if (u >= tA) return mod(T.sLift + (DB * (u - tA)) / tB, tr.len)
    const r = Math.min(3, ((DB / tB) * tA) / DA)
    const x = u / tA
    return mod(T.sStop + DA * ((r - 2) * x * x * x + (3 - r) * x * x), tr.len)
  }
  if (c < COASTER_BRAKE_AT) {
    const want = c - COASTER_CREST_AT
    const a = T.tAt
    let lo = 0
    let hi = a.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (a[mid] <= want) lo = mid
      else hi = mid
    }
    const w = (want - a[lo]) / Math.max(1e-6, a[hi] - a[lo])
    return mod(T.sCrest + lo + w, tr.len)
  }
  // 刹车：匀减速停到停站点
  const D = mod(T.sStop - T.sBrake, tr.len)
  const u = (c - COASTER_BRAKE_AT) / (COASTER_CYCLE - COASTER_BRAKE_AT)
  return mod(T.sBrake + D * (1 - (1 - u) * (1 - u)), tr.len)
}

const bankAt = (T: Timing, tr: Track, s: number): number => {
  const L = T.bank.length
  const u = mod(s, tr.len)
  const i = Math.floor(u)
  return lerp(T.bank[i % L], T.bank[(i + 1) % L], u - i)
}

// ── 静态：轨道 / 立柱 / 站房 ────────────────────────────────────────────────

/** 轨道截面：左右钢轨（6 / 4 边管）+ 中央方脊梁。 */
function railProf(desk: boolean, side: number): Prof {
  const r = desk ? 0.11 : 0.1
  const n = desk ? 6 : 4
  const out: [number, number][] = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (desk ? 0 : Math.PI / 4)
    out.push([side * 0.52 + Math.cos(a) * r, -0.05 + Math.sin(a) * r])
  }
  return out
}
const SPINE: Prof = rect(-0.2, 0.2, -0.82, -0.32)

function inStation(x: number, z: number): boolean {
  const s = MLD_SITES.coasterStation
  return Math.abs(x - s.x) < s.hw + 0.5 && Math.abs(z - s.z) < s.hd + 0.5
}

function drawTrack(b: ParkBuild, tr: Track, T: Timing, desk: boolean): void {
  const lift0 = nearestS(tr, COASTER_LIFT_X[0], 66.5) - 6
  const keep = mod(T.sCrest + 34 - lift0, tr.len)
  const always = rideStatic(b)
  const ks = b.solid.pacific
  const step = desk ? 1.2 : 3
  // 两段：常驻（提升 → 坡顶 → 首降）/ 流式（其余）；移动档整条走流式（远处由远圈代理兜底，常驻层不加三角）
  const runs: [number, number, Kit][] = desk
    ? [[lift0, lift0 + keep, ks.on(always)], [lift0 + keep, lift0 + tr.len, ks]]
    : [[lift0, lift0 + tr.len, ks]]
  for (const [s0, s1, k] of runs) {
    // 常驻段（远看剪影）钢轨一律 4 边、步长 2 m；流式近景段按档位
    const resident = k !== ks
    const path = trackPts(tr, s0, s1, resident ? 2 : step)
    const bk = (i: number) => bankAt(T, tr, s0 + ((s1 - s0) * i) / (path.length - 1))
    if (!desk) {
      // 移动档：双轨 + 脊梁合成一根箱形轨道梁（每采样 8 面），不画枕木（中圈代理按大件收，整条扫掠都会进中圈）
      k.geo(RAIL, sweep(path, rect(-0.62, 0.62, -0.62, 0.06), true, false, bk), 0, 0, 0)
      continue
    }
    for (const e of [-1, 1]) k.geo(RAIL, sweep(path, railProf(desk && !resident, e), true, false, bk), 0, 0, 0)
    k.geo(RAIL_D, sweep(path, SPINE, true, false, bk), 0, 0, 0)
    // 枕木（单块工字梁，每 2 m）
    const tie = 2
    const m = new THREE.Matrix4()
    for (let s = s0; s < s1; s += tie) {
      trackPose(tr, s, m, 0, bankAt(T, tr, s))
      const t = k.at()
      t.m.multiply(m)
      t.box(RAIL_D, 1.25, 0.14, 0.16, 0, -0.17, 0)
    }
  }
  // 链条（提升段中缝，深灰）+ 检修梯道（桌面）：近景细节，随簇流式
  const lift = trackPts(tr, lift0 + 4, T.sCrest - 1, desk ? 1 : 2)
  if (desk) {
    ks.geo(0x37474f, sweep(lift, rect(-0.09, 0.09, -0.06, 0.02)), 0, 0, 0)
    ks.geo(0x5d6670, sweep(lift, rect(0.95, 1.75, -0.38, -0.3)), 0, 0, 0)
    ks.geo(STEEL, sweep(lift, rect(1.72, 1.78, 0.72, 0.8)), 0, 0, 0)
  }
}

function drawPiers(b: ParkBuild, tr: Track, T: Timing, desk: boolean): void {
  const lift0 = nearestS(tr, COASTER_LIFT_X[0], 66.5) - 6
  const keepEnd = lift0 + mod(T.sCrest + 34 - lift0, tr.len)
  const P = new THREE.Vector3()
  const Q = new THREE.Vector3()
  const gap = desk ? 6.5 : 12
  for (let s0 = 0; s0 < tr.len; s0 += gap) {
    // 落脚：压园路 / 站房内就沿轨挪 ±1 … ±3 m，挪不开就跳过（跨度 ≤ 2 倍间距）
    let s: number | null = null
    for (const d of [0, 1, -1, 2, -2, 3, -3]) {
      trackAt(tr, s0 + d, P)
      if (P.y < 1.0 || inStation(P.x, P.z)) break
      if (pathClearance(P.x, P.z) > 0.6) {
        s = s0 + d
        break
      }
    }
    if (s === null) continue
    trackAt(tr, s, P)
    trackAt(tr, s + 0.8, Q)
    const yaw = Math.atan2(Q.x - P.x, Q.z - P.z)
    const resident = desk && mod(s - lift0, tr.len) < keepEnd - lift0
    const k = resident ? b.solid.pacific.on(rideStatic(b)) : b.solid.pacific
    const top = P.y - 0.82
    const g = footY(P.x, P.z)
    const h = top - g
    if (h < 0.4) continue
    const c = k.at(P.x, g, P.z, yaw)
    if (h < 16 || !desk) {
      c.cyl(PIER, 0.34, 0.3, h, desk ? 8 : 4, 0, 0, 0)
      c.box(RAIL_D, 1.1, 0.22, 0.4, 0, h - 0.11, 0)
    } else {
      // A 字架（≥ 16 m）：两腿外撇（横向 ±(0.6 + 0.07h)），每 7 m 一道横撑
      const spread = 0.6 + 0.07 * h
      for (const e of [-1, 1]) bm(c, PIER, e * spread, 0, 0, e * 0.35, h, 0, 0.36)
      for (let y = 6; y < h - 2; y += 7) {
        const w = 0.35 + (spread - 0.35) * (1 - y / h)
        c.box(RAIL_D, w * 2, 0.22, 0.22, 0, y, 0)
      }
      c.box(RAIL_D, 1.3, 0.26, 0.45, 0, h - 0.13, 0)
    }
    // 陆上墩：登记碰撞 + 清树 + 火山岩墩脚（桌面隔一个）
    if (!isWater(P.x, P.z)) {
      const r = h < 16 ? 0.45 : 0.6 + 0.07 * h * 0.6
      b.extra.push({ kind: 'circle', x: P.x, z: P.z, r, label: 'coaster-support' })
      b.clear.push({ x: P.x, z: P.z, r: 2.2 })
      if (desk && Math.round(s0 / gap) % 2 === 0) {
        b.solid.pacific.geo(ROCK, rockGeo(1, Math.round(s * 7), 1.4, 0.9, 1.2), P.x + 0.9, g, P.z - 0.6, yaw)
      }
    }
  }
}

/** 站房：高台（轨面 + 0.15）+ 茅草四坡顶 + 木柱 + 入口 / 出口台阶 + 操作亭 + 原名夜光招牌。 */
function drawStation(b: ParkBuild, desk: boolean): void {
  const s = MLD_SITES.coasterStation
  const p = place(b, 'pacific', s.x, s.z, 0, 0)
  const k = p.k
  const zt = COASTER_STATION_Z - s.z
  const top = COASTER_STATION_Y + 0.15
  // 站台（北侧上客，北沿离车身 0.1 m）+ 轨下承台墙 + 南侧窄检修台；台下竹编裙板
  k.block(CONCRETE, 22, top, 3.2, 0, 0, zt - 2.45)
  k.block(0xa0764a, 22, 0.06, 3.2, 0, top - 0.06, zt - 2.45)
  k.block(0x8a8478, 23, COASTER_STATION_Y - 0.82, 0.7, 0, 0, zt)
  k.block(CONCRETE, 22, top - 0.2, 1.0, 0, 0, zt + 1.3)
  k.box(0xf5c400, 22, 0.02, 0.12, 0, top + 0.01, zt - 1.0)
  if (desk) for (let x = -10.5; x <= 10.5; x += 0.7) k.box(0xb08a4a, 0.08, top - 0.3, 0.06, x, (top - 0.3) / 2, zt - 4.07)
  // 柱 + 茅草顶
  for (let x = -11; x <= 11; x += 5.5) {
    for (const z of [zt - 4.0, zt + 1.7]) k.block(WOOD, 0.3, 3.4 + top, 0.3, x, 0, z)
  }
  const ry = top + 3.4
  k.box(0x8a6a3a, 24.2, 0.22, 6.6, 0, ry, zt - 1.15)
  // R4 波利尼西亚长屋：草顶带 aPat thatch 草束纹（两档，0 三角形）。
  // 桌面档另加：上叠小草顶（双叠剪影）+ 脊端交叉角梁 + 红燕尾叉旗 + 站台北沿 tapa 橙黑三角纹饰带（避开北立面招牌）+
  // 北檐鲨齿流苏（kits/polynesian）。移动档一件不加：上叠草顶是 ≥ 4 m 体量件会进远圈代理，机位 14（湖滨路北望）
  // 移动档余量只剩约 0.2k，站房在视野里。
  const th = k.at()
  th.pat = PATTERN_INDEX.thatch
  hip(th, THATCH, 25.4, 7.8, 2.8, 0, ry + 0.1, zt - 1.15)
  k.box(TRIM, 24.4, 0.18, 0.1, 0, ry - 0.08, zt - 4.5)
  if (desk) {
    const y2 = ry + 0.1 + 1.6
    hip(th, THATCH_D, 21.6, 4.2, 1.5, 0, y2, zt - 1.15)
    const rx = (21.6 - 4.2) / 2
    const ryTop = y2 + 1.5
    for (const e of [-1, 1]) {
      for (const s of [-1, 1]) bm(k, WOOD, e * rx, ryTop - 0.35, zt - 1.15 + s * 0.55, e * (rx + 0.5), ryTop + 1.05, zt - 1.15 - s * 0.55, 0.12)
      p.cloth.block(WOOD, 0.06, 2.0, 0.06, e * (rx - 0.6), ryTop - 0.2, zt - 1.15)
      p.cloth.geo(0xe02a2a, swallowtail(0.8), e * (rx - 0.6), ryTop + 1.75, zt - 1.15, e > 0 ? 0 : Math.PI)
    }
    tapaBand(k, [0xe8662a, 0x1c1c1c], 22, 0.3, 0, top - 0.15, zt - 4.12, Math.PI)
    fringe(p.cloth, [0xe8662a, 0xf4efe6], [12.7, ry + 0.1, zt - 5.05], [-12.7, ry + 0.1, zt - 5.05], 44, 0.36)
  }
  // 入口台阶（北，上客闸处）/ 出口台阶（东北）：自北侧地面向南上台；台沿栏杆在两处台阶口断开
  // 移动档：台阶改一块斜坡（15 级台阶整组进中圈代理，省 ≈ 330 面）
  for (const [sx, sw] of [[0, 1.8], [7, 1.6]] as const) {
    if (desk) stairs(k, sx, zt - 4.1 - 4.5, 0, sw, top)
    else k.box(CONCRETE, sw, 0.2, Math.hypot(4.5, top), sx, top / 2 - 0.1, zt - 4.1 - 2.25, 0, -Math.atan2(top, 4.5))
  }
  for (const [a, c] of [[-10.8, -1.0], [1.0, 6.1], [7.9, 10.8]] as const) fenceLine(k, a, zt - 4.0, c, zt - 4.0, 1.0, top)
  // 操作亭（站台东端）+ 招牌（北立面朝园路；西山墙朝主路 32）
  booth(p, 9.6, zt - 2.8, Math.PI, 1.8, 1.6, 2.2, 0xf2e6c8, TRIM, top)
  litSign(p, 'coaster', 5.2, 0, ry - 0.9, zt - 4.6, Math.PI)
  litSign(p, 'coaster', 3.6, -12.3, ry - 0.9, zt - 1.15, -Math.PI / 2)
  glow(p, -8, ry - 0.4, zt - 2, 0xffd08a, 1.4)
  glow(p, 8, ry - 0.4, zt - 2, 0xffd08a, 1.4)
  shade(p, 26, 9)
  b.clear.push({ x: s.x, z: s.z, r: 14 })
}

// ── 列车（部件局部系：原点 = 轨心，+z = 前进方向） ─────────────────────────

function drawLoco(k: Kit, desk: boolean): void {
  const y = RIDE_LIFT
  k.box(BODY, 1.5, 0.55, LOCO_L - 0.2, 0, y + 0.28, 0)
  k.box(TRIM, 1.56, 0.14, LOCO_L - 0.1, 0, y + 0.06, 0)
  // 车头：圆锅炉 + 红脸 + 前灯 + 牛角
  k.cyl(BODY, 0.5, 0.5, 1.4, desk ? 10 : 6, 0, y + 0.95, 0.35, 0, Math.PI / 2, 0)
  k.cyl(TRIM, 0.52, 0.52, 0.14, desk ? 10 : 6, 0, y + 0.95, 1.1, 0, Math.PI / 2, 0)
  k.box(TRIM, 1.0, 0.5, 0.12, 0, y + 0.55, LOCO_L / 2 - 0.05)
  k.ball(0xfff3c0, 0.16, 0, y + 0.95, 1.2, desk ? 8 : 5, desk ? 6 : 4)
  if (desk) for (const e of [-1, 1]) k.cone(0xf2e6c8, 0.08, 0.45, 5, e * 0.45, y + 1.3, 0.6, 0)
  k.cyl(0x333333, 0.14, 0.18, 0.55, 6, 0, y + 1.35, 0.6)
  // 司机座（机车后半，空座）
  if (desk) barSeat(k, 0, y + 0.55, -0.7, 0, BODY, BAR_Y, false, 0.9)
}

function drawCar(k: Kit, i: number, desk: boolean, camSeat: boolean): void {
  const y = RIDE_LIFT
  // 黑车斗 + 红裙边 + 高靠背；两座并排，乘客面朝 +z
  k.box(BODY, 1.45, 0.5, CAR_L - 0.25, 0, y + 0.3, 0)
  k.box(TRIM, 1.5, 0.12, CAR_L - 0.2, 0, y + 0.07, 0)
  k.box(BODY, 1.4, 0.75, 0.16, 0, y + 0.85, -0.6)
  for (const e of [-1, 1]) {
    const x = e * 0.34
    if (desk) barSeat(k, x, y + 0.42, -0.1, 0, 0x2a2a2e, BAR_Y, false, 0.58)
    if (camSeat && e < 0) continue
    if (desk ? (i + (e > 0 ? 1 : 0)) % 2 === 0 : e > 0 && i % 2 === 0) rider(k, x, y + 0.5, -0.1, 0, i * 2 + (e > 0 ? 1 : 0), true)
  }
}

export function coasterRide(b: ParkBuild, desk: boolean): CoasterRide {
  const tr = makeTrack(COASTER_PTS, true, desk ? 14 : 10)
  const cars = desk ? 8 : 5
  const T = timing(tr)
  drawTrack(b, tr, T, desk)
  drawPiers(b, tr, T, desk)
  drawStation(b, desk)
  const offs = [0, ...Array.from({ length: cars }, (_, i) => -(LOCO_L / 2 + CAR_L / 2 + 0.1 + i * CAR_L))]
  return {
    tr,
    cars,
    head: t => headAt(tr, T, t),
    draw(i, k) {
      if (i === 0) drawLoco(k, desk)
      else drawCar(k, i - 1, desk, i === 1)
    },
    pose(t, i, out) {
      const s = headAt(tr, T, t) + (offs[i] ?? 0)
      trackPose(tr, s, out, 0, bankAt(T, tr, s), i === 0 ? 1.2 : 0.8)
    },
  }
}

/** 相机座位（1 号车左座，部件局部系）：眼睛 + 视线。 */
export const COASTER_SEAT = { part: 1, eye: [-0.34, RIDE_LIFT + 0.5 + 0.75, -0.05] as const, look: [0, -0.12, 1] as const }
