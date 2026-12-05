/**
 * 画舫同游 V2「同舱合影」纯逻辑（无 three，单测直跑）。
 *
 * - 座号口径：24 座 = 3 舱 × 2 排 × 2 张双人凳；slot = 舱 × 8 + 凳 × 2 + 座（同 ride-groups SEAT_LAYOUT `{ car: 8, row: 2 }`）。
 *   一排 4 座左起 x = −1.78 / −0.92 | 0.92 / 1.78，凳 = 相邻两座；排距 2.2 m，前舱在船头（+z）。
 * - 合影窗：船时钟（run.elapsed）在远岸直航段 [WIN_OPEN, WIN_CLOSE]，窗内 F = 合影；窗外按不算、不扣分。
 * - 镜头：转向同舱的人（优先同排、后排，看得到脸），定格 HOLD_S，再转回原来的朝向；玩家一拖动就交还。
 * - 结算：离开乘坐段一行 toast；成就 本人拍到 → ACH_PHOTO，同舱 ≥ 2 名真人一起入镜 → ACH_CREW。
 */
import { carMates, type BatchKind, type RideBatch } from '../../life/ride-groups.ts'

export const CRUISE_ID = 'mantuoluo.cruise'
export const SEATS = 24
/** 每舱座数（ride-groups SEAT_LAYOUT car）。 */
export const CABIN_SEATS = 8
/** 每张双人凳座数（ride-groups SEAT_LAYOUT row）。 */
export const BENCH_SEATS = 2
export const SEAT_X = [-1.78, -0.92, 0.92, 1.78] as const
export const ROW_GAP = 2.2

const wrapSlot = (slot: number) => ((Math.floor(slot) % SEATS) + SEATS) % SEATS

/** 座位在船体局部的 x / z（+z 船头）。 */
export function seatXZ(slot: number): [number, number] {
  const i = wrapSlot(slot)
  return [SEAT_X[i % 4], (2.5 - Math.floor(i / 4)) * ROW_GAP]
}
export const cabinOf = (slot: number) => Math.floor(wrapSlot(slot) / CABIN_SEATS)
export const benchOf = (slot: number) => Math.floor(wrapSlot(slot) / BENCH_SEATS)

/** 合影窗（船时钟，秒）：南回转弧出弯后的远岸直航段，船离码头 50 m 上下，回望能看到曼陀罗岸和桥群。 */
export const WIN_OPEN = 16.8
export const WIN_CLOSE = 21.6
export const inWindow = (rt: number) => rt >= WIN_OPEN && rt <= WIN_CLOSE

/** 镜头：转过去 / 定格 / 转回（秒）。 */
export const TURN_S = 0.55
export const HOLD_S = 1.0
export const BACK_S = 0.6
export const SHOT_S = TURN_S + HOLD_S + BACK_S
/** 闪光（灯笼 + 本舱木作提亮）衰减时长。 */
export const FLASH_S = 0.4

const ease = (k: number) => k * k * (3 - 2 * k)

/** 按下 F 之后 t 秒镜头偏向目标的权重（0 = 原朝向，1 = 对着同舱）。 */
export function shotWeight(t: number): number {
  if (!(t > 0)) return 0
  if (t < TURN_S) return ease(t / TURN_S)
  if (t < TURN_S + HOLD_S) return 1
  if (t < SHOT_S) return ease(1 - (t - TURN_S - HOLD_S) / BACK_S)
  return 0
}

/** 闪光强度：定格那一刻打满，FLASH_S 内退到 0。 */
export function flashK(t: number): number {
  const u = t - TURN_S
  return u < 0 || u > FLASH_S ? 0 : 1 - u / FLASH_S
}

/** 一次乘坐的合影：只认窗内第一下。 */
export class CruiseShot {
  /** 按下时的船时钟（没拍 = NaN）。 */
  at = NaN
  get shot(): boolean {
    return Number.isFinite(this.at)
  }
  press(rt: number): 'shot' | 'again' | 'closed' {
    if (!inWindow(rt)) return 'closed'
    if (this.shot) return 'again'
    this.at = rt
    return 'shot'
  }
}

export interface CrewSeat {
  readonly seat: number
  readonly kind: BatchKind
}

/** 本舱的人（含自己，按座号）：名单不是本项目布局或本舱没有玩家 = 只有自己。 */
export function cabinCrew(batch: RideBatch | null, slot: number): CrewSeat[] {
  const me = wrapSlot(slot)
  const c = cabinOf(me)
  const out: CrewSeat[] = [{ seat: me, kind: 'player' }]
  if (batch && batch.layout.car === CABIN_SEATS && batch.seats.some(s => s.kind === 'player' && cabinOf(s.seat) === c)) {
    for (const s of carMates(batch, me)) if (s.kind !== 'player' && s.seat !== me) out.push({ seat: s.seat, kind: s.kind })
  }
  return out.sort((a, b) => a.seat - b.seat)
}

/**
 * 合影要对着的人：座位都朝船头，同排看得到侧脸、后排看得到正脸，前排只剩后脑勺；
 * 所以优先同排和后排，全在前排才对着前排。
 */
export function shotTargets(crew: readonly CrewSeat[], slot: number): CrewSeat[] {
  const me = wrapSlot(slot)
  const mz = seatXZ(me)[1]
  const others = crew.filter(s => s.seat !== me)
  const facing = others.filter(s => seatXZ(s.seat)[1] <= mz + 1e-6)
  return facing.length ? facing : others
}

/**
 * 第一视角镜头相对船头的偏航（rad，ParkPlayer yaw 口径：0 = 看船头，+ = 往左转）。
 * 对着 shotTargets 的座位中心；舱里只有自己就朝舷外看湖。
 */
export function aimYaw(crew: readonly CrewSeat[], slot: number): number {
  const [mx, mz] = seatXZ(slot)
  let n = 0
  let cx = 0
  let cz = 0
  for (const s of shotTargets(crew, slot)) {
    const [x, z] = seatXZ(s.seat)
    cx += x
    cz += z
    n++
  }
  if (!n) return mx < 0 ? -Math.PI / 2 : Math.PI / 2
  return Math.atan2(cx / n - mx, cz / n - mz)
}

/** 环绕镜头：站到同舱人群的另一侧回看（吊臂方位，船体局部；ParkPlayer 环绕 yaw = 它 + 船头方位角）。 */
export function orbitYaw(crew: readonly CrewSeat[], slot: number): number {
  return aimYaw(crew, slot) + Math.PI
}

export const ACH_PHOTO = 'merryland.cruise.photo'
export const ACH_CREW = 'merryland.cruise.crew'
export const ACH_LABEL: Readonly<Record<string, string>> = { [ACH_PHOTO]: '湖上合影', [ACH_CREW]: '同舟' }

export interface ShotResult {
  readonly shot: boolean
  /** 同舱人数（含自己）。 */
  readonly n: number
  /** 其中真人（玩家 + 同房间同伴）。 */
  readonly real: number
  readonly awards: readonly string[]
}

export function shotResult(shot: boolean, crew: readonly CrewSeat[]): ShotResult {
  const real = crew.filter(s => s.kind !== 'npc').length
  const awards = shot ? (real >= 2 ? [ACH_PHOTO, ACH_CREW] : [ACH_PHOTO]) : []
  return { shot, n: crew.length, real, awards }
}

/** 到站一行 toast；fresh = 这次新拿到的成就。 */
export function shotToast(r: ShotResult, fresh: readonly string[] = []): string {
  if (!r.shot) return '湖心那张没拍上，下回到了就按 F'
  const tail = fresh.map(a => ACH_LABEL[a]).filter(Boolean)
  return `湖心合影 · ${r.n > 1 ? `同舱 ${r.n} 人` : '一人一舱'}${tail.length ? ` · 成就「${tail.join('」「')}」` : ''}`
}

/** 乘坐段 HUD（窗外 null，交回框架的视角提示）。 */
export function shotHud(shot: CruiseShot, rt: number, n: number): { prompt: string; act: string } | null {
  if (shot.shot) return { prompt: n > 1 ? `拍好了 · 同舱 ${n} 人` : '拍好了', act: '合影' }
  return inWindow(rt) ? { prompt: '到湖心了 · F 合影', act: '合影' } : null
}
