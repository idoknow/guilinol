// @frame plan
/**
 * 破浪过山车时序（纯逻辑，node 可直接导入）：弧长 ↔ 时间、速度、侧倾，跑 COASTER_LAPS 圈。
 *
 * 展开里程 x（0 = 停站车头位，每圈 + 周长 L，末圈回到停站位）上逐段给速度律，积分 dt = dx / v 成时间表：
 * - 第 1 圈：出站起步（≤ 6.5 m/s 过回头弯）→ 链条 4.6 m/s 上坡 → 坡顶 2.2 m/s 起能量守恒滑行（摩擦 0.12 %/m，× EXAG 1.2）。
 * - 圈间：进站修剪到 11 m/s 穿站不停 → 回头弯 ≤ 13 m/s → 提升坡改直线电机弹射（12 m/s²），与「坡顶 6 m/s」能量律取小。
 * - 末圈：进站匀减速（4.2 m/s²）停稳。
 * 整表再按 COASTER_CYCLE − COASTER_DWELL 等比归一（双档采样密度不同，周长差 < 0.5 %）。
 * 侧倾：atan(v²κ / g)（三圈速度平均）限 ±62°，9 m 滑动平均（回环段不倾）；翻滚另加（coaster-frame rollAt）。
 */
import * as THREE from 'three'
import { COASTER_CYCLE, COASTER_DWELL } from '../../life/ride-phase.ts'
import { COASTER_LIFT_X, COASTER_LOOP_K, COASTER_ROLL_K, COASTER_STATION_Z } from './coaster-course.ts'
import { coasterShape, inLoop, rollAt, type CoasterShape } from './coaster-frame.ts'
import { mod, trackAt, trackTurn, type Track } from './track.ts'

/** 一班跑几圈（第 1 圈链条，其后弹射）。 */
export const COASTER_LAPS = 3
const G = 9.8
const LIFT_V = 4.6
/** 滑行段游戏感加速（真实能量律 × 1.2：顶速 ≈ 100 km/h）。 */
const EXAG = 1.2
const DEPART_A = 1.4
const HAIRPIN_V = 6.5
const CREST_V1 = 2.2
const CREST_V2 = 6
const FRICTION = 0.0012
const TRIM_V = 11
const TRIM_A = 6
const PASS_A = 1.5
const PASS_CAP = 13
const LAUNCH_A = 12
const BRAKE_A = 4.2
const BANK_MAX = (62 * Math.PI) / 180
const DX = 0.25

export interface CoasterLapEvents {
  /** 越顶（车头过坡顶）。 */
  readonly crest: number
  /** 首降坡底贴水（第一次破浪）。 */
  readonly splash1: number
  /** 零重力翻滚中点（倒挂）。 */
  readonly roll: number
  /** 湖心贴水（第二次破浪，紧接入环）。 */
  readonly splash2: number
  /** 回环顶（倒挂）。 */
  readonly loopTop: number
  /** 穿站（非末圈）/ 刹车起点（末圈）。 */
  readonly home: number
}

export interface CoasterTiming {
  readonly tr: Track
  readonly sh: CoasterShape
  readonly sStop: number
  readonly sCrest: number
  /** 展开总里程（= 圈数 × 周长）。 */
  readonly X: number
  /** 周期内时刻 c → 车头展开里程。 */
  headX(c: number): number
  /** 展开里程 → 周期内时刻（停站 0 → COASTER_DWELL 起算）。 */
  timeAtX(x: number): number
  /** 周期内时刻 c → 车速（m/s）。 */
  speed(c: number): number
  /** 闭合弧长 s → 侧倾 + 翻滚（rad；轨道与列车共用）。 */
  roll(s: number): number
  /** 弧长 → 展开里程上第 lap 圈（0 起）的位置。 */
  lapX(s: number, lap: number): number
  /** 各圈事件时刻（周期内秒，车头到点）。 */
  readonly laps: readonly CoasterLapEvents[]
  /** 未归一的自然跑完秒数（调参 / 单测核对用）。 */
  readonly natural: number
}

export function nearestS(tr: Track, x: number, z: number): number {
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

export function coasterTiming(tr: Track): CoasterTiming {
  const sh = coasterShape(tr)
  const L = tr.len
  const N = COASTER_LAPS
  const P = new THREE.Vector3()
  const sStop = nearestS(tr, 165.5, COASTER_STATION_Z)
  const sLift = nearestS(tr, COASTER_LIFT_X[0], 66.5)
  let crestI = 0
  for (let i = 1; i < tr.n; i++) if (tr.py[i] > tr.py[crestI]) crestI = i
  const sCrest = tr.s[crestI] + 1.5
  const sTrim = nearestS(tr, 156, COASTER_STATION_Z)
  trackAt(tr, sCrest, P)
  const yc = P.y
  const off = (s: number) => mod(s - sStop, L)
  const xLift = off(sLift)
  const xCrest = off(sCrest)
  const xTrim = off(sTrim)
  const X = N * L
  const y = (x: number) => trackAt(tr, sStop + x, P).y
  const vAt = (x: number, vFoot: number): number => {
    const k = Math.min(N - 1, Math.floor(x / L))
    const u = x - k * L
    // 起步 / 圈间加速段
    if (u < xCrest) {
      if (k === 0) {
        if (u < xLift) return Math.min(Math.sqrt(2 * DEPART_A * u + 0.09), HAIRPIN_V, Math.sqrt(LIFT_V * LIFT_V + 2 * 1.2 * (xLift - u)))
        return LIFT_V
      }
      const e2 = Math.sqrt(CREST_V2 * CREST_V2 + 2 * G * Math.max(0, yc - y(x))) * EXAG
      if (u < xLift) return Math.min(PASS_CAP, Math.sqrt(TRIM_V * TRIM_V + 2 * PASS_A * (u + L - xTrim)), e2)
      return Math.min(Math.sqrt(vFoot * vFoot + 2 * LAUNCH_A * (u - xLift)), e2)
    }
    const vc = k === 0 ? CREST_V1 : CREST_V2
    let v = Math.max(vc, Math.sqrt(vc * vc + 2 * G * Math.max(0, yc - y(x))) * (1 - FRICTION * (u - xCrest))) * EXAG
    if (k < N - 1) v = Math.min(v, Math.sqrt(TRIM_V * TRIM_V + 2 * TRIM_A * Math.max(0, L + xTrim - u)))
    else v = Math.min(v, Math.max(0.35, Math.sqrt(2 * BRAKE_A * Math.max(0, X - x))))
    return v
  }
  const n = Math.ceil(X / DX) + 1
  const tAt = new Float32Array(n)
  const vTab = new Float32Array(n)
  let acc = 0
  let vFoot = PASS_CAP
  for (let i = 0; i < n; i++) {
    const x = Math.min(X, i * DX)
    const u = x - Math.min(N - 1, Math.floor(x / L)) * L
    if (Math.abs(u - xLift) < DX) vFoot = vTab[Math.max(0, i - 1)] || vFoot
    vTab[i] = vAt(x, vFoot)
    if (i) acc += DX / Math.max(0.3, (vTab[i] + vTab[i - 1]) / 2)
    tAt[i] = acc
  }
  const k = (COASTER_CYCLE - COASTER_DWELL) / acc
  for (let i = 0; i < n; i++) {
    tAt[i] *= k
    vTab[i] /= k
  }
  // 侧倾表（闭合弧长每 1 m，三圈速度取平均：轨道几何与列车共用一份，车不离轨）
  const nb = Math.ceil(L)
  const raw = new Float32Array(nb)
  for (let i = 0; i < nb; i++) {
    let v = 0
    for (let lap = 0; lap < N; lap++) v += vTab[Math.min(n - 1, Math.round((lap * L + off(i)) / DX))]
    v /= N
    raw[i] = inLoop(sh, tr, i) ? 0 : Math.max(-BANK_MAX, Math.min(BANK_MAX, Math.atan((v * v * trackTurn(tr, i)) / G)))
  }
  const bank = new Float32Array(nb)
  for (let i = 0; i < nb; i++) {
    let sum = 0
    for (let d = -4; d <= 4; d++) sum += raw[mod(i + d, nb)]
    bank[i] = sum / 9
  }
  const timeAtX = (x: number): number => {
    const u = Math.max(0, Math.min(X, x)) / DX
    const i = Math.min(n - 2, Math.floor(u))
    return COASTER_DWELL + tAt[i] + (tAt[i + 1] - tAt[i]) * (u - i)
  }
  const headX = (c: number): number => {
    const w = mod(c, COASTER_CYCLE) - COASTER_DWELL
    if (w <= 0) return 0
    let lo = 0
    let hi = n - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (tAt[mid] <= w) lo = mid
      else hi = mid
    }
    return Math.min(X, (lo + (w - tAt[lo]) / Math.max(1e-6, tAt[hi] - tAt[lo])) * DX)
  }
  const lapX = (s: number, lap: number) => lap * L + off(s)
  const ev = (s: number, lap: number) => timeAtX(lapX(s, lap))
  const loopTopS = tr.knots[COASTER_LOOP_K[0] + (COASTER_LOOP_K[1] - COASTER_LOOP_K[0]) / 2]
  const laps: CoasterLapEvents[] = []
  for (let lap = 0; lap < N; lap++) {
    laps.push({
      crest: ev(sCrest, lap),
      splash1: ev(tr.knots[22], lap),
      roll: ev((tr.knots[COASTER_ROLL_K[0]] + tr.knots[COASTER_ROLL_K[1]]) / 2, lap),
      splash2: ev(tr.knots[COASTER_LOOP_K[0] - 1], lap),
      loopTop: ev(loopTopS, lap),
      home: lap < N - 1 ? timeAtX((lap + 1) * L) : timeAtX(X - 20),
    })
  }
  return {
    tr,
    sh,
    sStop,
    sCrest,
    X,
    headX,
    timeAtX,
    speed(c) {
      const x = headX(c)
      return mod(c, COASTER_CYCLE) < COASTER_DWELL ? 0 : vTab[Math.min(n - 1, Math.round(x / DX))]
    },
    roll(s) {
      const u = mod(s, L)
      const i = Math.floor(u)
      return bank[i % nb] + (bank[(i + 1) % nb] - bank[i % nb]) * (u - i) + rollAt(sh, tr, u)
    },
    lapX,
    laps,
    natural: acc,
  }
}
