/**
 * 飞艇冲浪水道节奏（12-10 重做）：3 条船同一个时钟连续循环，每条 60 s 一圈、前后错 20 s，有没有人坐都在跑。
 *
 * 一圈（u = 本船相位，秒；0 = 停进码头）：
 *   0 – 11     码头停靠（0.4 – 8 s 可上座）
 *   11 – 15    出坞，挂上链条
 *   15 – 30    链条坡慢爬约 10.7 m
 *   30 – 35.2  坡顶右弯，一路减速（1.1 → 0.5 m/s）
 *   35.2 – 36.8 坡沿慢挪 1.6 m，船头探出去往下看
 *   36.8 – 39.2 俯冲 15.8 m 白滑槽（匀加速，落水约 42 km/h）
 *   39.2 – 40.3 冲进击水池，水墙炸开，船速 11.7 → 1 m/s
 *   40.3 – 60   漂出池口、沿导流槽绕湖漂回码头
 *
 * 位置按分段三次 Hermite（各段首尾速度对齐，全程速度连续、不倒退）。纯函数，不碰场景。
 */
import {mod} from '../../lands/pacific/track.ts'

export const SURF_CYCLE = 60
export const SURF_BOATS = 3
export const SURF_GAP = SURF_CYCLE / SURF_BOATS
/** 码头停靠时长：u < SURF_DWELL 船停在码头。 */
export const SURF_DWELL = 11
/** 可上座窗：u ∈ [SURF_BOARD_FROM, SURF_BOARD_TO]（离港前留 3 s 坐稳）。 */
export const SURF_BOARD_FROM = 0.4
export const SURF_BOARD_TO = SURF_DWELL - 3
/** 关键时刻（u）。 */
export const SURF_T = {
  out: SURF_DWELL,
  lift: 15,
  top: 30,
  brink: 35.2,
  tip: 36.8,
  splash: 39.2,
  calm: 40.3,
  glide: 43.4,
  berth: 56,
} as const
/** 一趟乘坐（离港 → 回港）秒数。 */
export const SURF_RIDE_S = SURF_CYCLE - SURF_DWELL

export type SurfPhase = 'dock' | 'out' | 'lift' | 'crest' | 'brink' | 'drop' | 'splash' | 'drift'

/** 船 boat 在乘坐时钟 t 时的相位 u ∈ [0, 60)。 */
export const surfU = (t: number, boat: number): number => mod(t - boat * SURF_GAP, SURF_CYCLE)

export function surfPhase(u: number): SurfPhase {
  const T = SURF_T
  if (u < T.out) return 'dock'
  if (u < T.lift) return 'out'
  if (u < T.top) return 'lift'
  if (u < T.brink) return 'crest'
  if (u < T.tip) return 'brink'
  if (u < T.splash) return 'drop'
  if (u < T.calm) return 'splash'
  return 'drift'
}

/** 停在码头（不能开走、可以上下人）。 */
export const surfDocked = (u: number): boolean => u < SURF_DWELL
/** 此刻能上这条船。 */
export const surfBoardable = (u: number): boolean => u >= SURF_BOARD_FROM && u <= SURF_BOARD_TO

interface Seg {
  readonly t0: number
  readonly t1: number
  readonly s0: number
  readonly s1: number
  readonly v0: number
  readonly v1: number
}

export interface SurfTimeline {
  /** 相位 u（秒）→ 水道弧长（m，闭环，未取模，范围 K1 .. len + K1）。 */
  s(u: number): number
  /** 相位 u 处船速（m/s）。 */
  v(u: number): number
  /** 落水瞬间速度（m/s）。 */
  readonly splashV: number
}

/**
 * K = 水道控制点弧长（boats.ts surfRide 的 18 点），len = 闭环周长。
 * 关键点：K1 码头、K2 链条坡脚、K3 坡顶、K6 俯冲起点、K9 池面。
 */
export function surfTimeline(K: readonly number[], len: number): SurfTimeline {
  const T = SURF_T
  const K1 = K[1]!
  const K2 = K[2]!
  const K3 = K[3]!
  const K6 = K[6]!
  const K9 = K[9]!
  const brinkS = K6 - 1.6
  const vLift = (K3 - K2) / (T.top - T.lift)
  const vBrink0 = 0.5
  const vTip = (2 * (K6 - brinkS)) / (T.tip - T.brink) - vBrink0
  // 俯冲匀加速：(vTip + vD) / 2 × 时长 = 滑槽长
  const vD = (2 * (K9 - K6)) / (T.splash - T.tip) - vTip
  // 击水：vD → 1 m/s 匀减速
  const vCalm = 1
  const sCalm = K9 + ((vD + vCalm) / 2) * (T.calm - T.splash)
  // 漂回：加速 vCalm → vc、匀速、末 4 s 减速到 0，正好停在 len + K1
  const end = len + K1
  const tg = T.glide - T.calm
  const tc = T.berth - T.glide
  const tb = SURF_CYCLE - T.berth
  const vc = (end - sCalm - (vCalm / 2) * tg) / (tg / 2 + tc + tb / 2)
  const sGlide = sCalm + ((vCalm + vc) / 2) * tg
  const sBerth = sGlide + vc * tc
  const segs: Seg[] = [
    {t0: 0, t1: T.out, s0: K1, s1: K1, v0: 0, v1: 0},
    {t0: T.out, t1: T.lift, s0: K1, s1: K2, v0: 0, v1: vLift},
    {t0: T.lift, t1: T.top, s0: K2, s1: K3, v0: vLift, v1: vLift},
    {t0: T.top, t1: T.brink, s0: K3, s1: brinkS, v0: vLift, v1: vBrink0},
    {t0: T.brink, t1: T.tip, s0: brinkS, s1: K6, v0: vBrink0, v1: vTip},
    {t0: T.tip, t1: T.splash, s0: K6, s1: K9, v0: vTip, v1: vD},
    {t0: T.splash, t1: T.calm, s0: K9, s1: sCalm, v0: vD, v1: vCalm},
    {t0: T.calm, t1: T.glide, s0: sCalm, s1: sGlide, v0: vCalm, v1: vc},
    {t0: T.glide, t1: T.berth, s0: sGlide, s1: sBerth, v0: vc, v1: vc},
    {t0: T.berth, t1: SURF_CYCLE, s0: sBerth, s1: end, v0: vc, v1: 0},
  ]
  const find = (u: number): Seg => {
    for (let i = segs.length - 1; i >= 0; i--) if (u >= segs[i]!.t0) return segs[i]!
    return segs[0]!
  }
  return {
    splashV: vD,
    s(u) {
      const g = find(u)
      const h = g.t1 - g.t0
      if (h <= 0) return g.s1
      const x = Math.min(1, Math.max(0, (u - g.t0) / h))
      const x2 = x * x
      const x3 = x2 * x
      return (
        g.s0 * (2 * x3 - 3 * x2 + 1) + g.v0 * h * (x3 - 2 * x2 + x) + g.s1 * (3 * x2 - 2 * x3) + g.v1 * h * (x3 - x2)
      )
    },
    v(u) {
      const g = find(u)
      const h = g.t1 - g.t0
      if (h <= 0) return 0
      const x = Math.min(1, Math.max(0, (u - g.t0) / h))
      const x2 = x * x
      return (
        (g.s0 * (6 * x2 - 6 * x) +
          g.v0 * h * (3 * x2 - 4 * x + 1) +
          g.s1 * (6 * x - 6 * x2) +
          g.v1 * h * (3 * x2 - 2 * x)) /
        h
      )
    },
  }
}
