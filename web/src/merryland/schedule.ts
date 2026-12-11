/**
 * 笑满天旅游专线时刻表状态机（纯函数，零 THREE / DOM）。
 *
 * 真实环境采用双重匹配：
 *   1) 先校验真实北京时间处于笑满天营业时段（10:00–22:30，park-clock.ts）；北京时间 10:00 前或 22:30 后不开班。
 *   2) 北京时间 10:00 以后，再匹配全服世界时钟（global-time.ts worldNow → lib/world-time.ts，1 游戏小时 = 1 现实分钟）
 *      的每日上午 10:00 发车班次（08:30 进站 → 08:45 候客 → 09:45 催登 → 10:00 发车 → 10:21 驶离）。
 * 不读 sky.ts 的本地预览钟；`?merryland=bus` 彩排偏移（offsetMs）同样不碰 sky.ts。
 */
import { DAY_MS, EPOCH_MS, GAME_HOUR_MS } from '../../../lib/world-time.ts'
import { msUntilParkOpen, parkClockAt } from './park/style/park-clock.ts'

/** 发车整点（游戏上午 10:00）。单独一个常量，调班次只改这里。 */
export const departHour = 10

export const MLD_SCHEDULE = {
  departHour,
  /** 发车前多少游戏小时开始进站（1.5 h = 90 s 现实）。 */
  arriveLeadH: 1.5,
  /** 进站驶入耗时。 */
  approachH: 0.25,
  /** 发车前多少游戏小时进入检票催登。 */
  lastCallH: 0.25,
  /** 关门到起步。 */
  closeH: 5 / 60,
  /** 驶离耗时。 */
  leaveH: 0.35,
  /** 发车前多少游戏小时（= 现实分钟）在主城弹一次发车提醒。 */
  pillLeadH: 3,
  /** `?merryland=bus` / setRehearsalOffset() 默认把发车挪到多少秒之后（落在进站末段，马上开门候客）。 */
  rehearsalLeadS: 80,
} as const

export type MldBusPhase = 'idle' | 'arriving' | 'boarding' | 'lastCall' | 'closing' | 'departing'

export interface MldScheduleSnapshot {
  readonly phase: MldBusPhase
  /** 时刻表时间（= 世界时间 + 彩排偏移，epoch ms）。 */
  readonly scheduleNowMs: number
  readonly offsetMs: number
  /** 本阶段所属那一班的发车时刻（时刻表时间）。idle 时指下一班。 */
  readonly departAtMs: number
  /** 距发车的现实毫秒（已发车为负）。 */
  readonly msToDepart: number
  /** 距下一次进站开始的现实毫秒（站内有车时为 0）。 */
  readonly msToArrive: number
  /** 本阶段已过去的比例 0..1。 */
  readonly progress: number
  /** 当前时刻表的游戏小时（0..24）。 */
  readonly hour: number
  /** 可以登车（boarding / lastCall）。 */
  readonly boardable: boolean
  /** 站内（或进出站路上）有车。 */
  readonly busPresent: boolean
  /** 处在主城发车提醒窗口（发车前 pillLeadH 起至关门前）。 */
  readonly pillWindow: boolean
  /** 本阶段名（站牌与卡片用）。 */
  readonly label: string
  /** 真实北京时间未在 10:00–22:30 营业时段内（未开园或已闭园，暂停发班）。 */
  readonly parkClosed: boolean
  /** 闭园原因为「尚未到北京时间 10:00 开园」（false = 今日 22:30 已闭园）。 */
  readonly bjBeforeOpen: boolean
  /** 距下次北京时间 10:00 开园的现实毫秒数（营业中为 0）。 */
  readonly msToOpen: number
}

const H = GAME_HOUR_MS
const mod = (v: number, d: number) => ((v % d) + d) % d

const T = {
  arriveLead: MLD_SCHEDULE.arriveLeadH * H,
  approach: MLD_SCHEDULE.approachH * H,
  lastCall: MLD_SCHEDULE.lastCallH * H,
  close: MLD_SCHEDULE.closeH * H,
  leave: MLD_SCHEDULE.leaveH * H,
  pillLead: MLD_SCHEDULE.pillLeadH * H,
}

export const MLD_PHASE_LABEL: Record<MldBusPhase, string> = {
  idle: '停运候班',
  arriving: '专线进站',
  boarding: '候客上车',
  lastCall: '检票催登',
  closing: '关门发车',
  departing: '已发车',
}

/** 某一时刻之前（含）最近一班的发车时刻。 */
function lastDepartureAtOrBefore(t: number): number {
  const anchor = EPOCH_MS + departHour * H
  return t - mod(t - anchor, DAY_MS)
}

export function scheduleAt(
  worldNowMs: number,
  offsetMs = 0,
  bjNowMs?: number,
  bjOverrideMin: number | null = null,
): MldScheduleSnapshot {
  const now = Number.isFinite(worldNowMs) ? worldNowMs + (Number.isFinite(offsetMs) ? offsetMs : 0) : EPOCH_MS
  const off = Number.isFinite(offsetMs) ? offsetMs : 0
  const last = lastDepartureAtOrBefore(now)
  const sinceLast = now - last
  const next = last + DAY_MS
  const untilNext = next - now

  // 真实环境双重匹配：非彩排（offsetMs === 0）且传入真实北京时间时，北京时间 < 10:00 或 >= 22:30 暂停开班。
  if (off === 0 && bjNowMs !== undefined && Number.isFinite(bjNowMs)) {
    const bj = parkClockAt(bjNowMs, bjOverrideMin)
    if (bj.shouldForceExit) {
      const msToOpen = msUntilParkOpen(bjNowMs, bjOverrideMin)
      return {
        phase: 'idle',
        scheduleNowMs: now,
        offsetMs: off,
        departAtMs: next,
        msToDepart: untilNext,
        msToArrive: Math.max(0, next - T.arriveLead - now),
        progress: 0,
        hour: mod(now - EPOCH_MS, DAY_MS) / H,
        boardable: false,
        busPresent: false,
        pillWindow: false,
        label: bj.beforeOpen ? '未到开园' : '今日已闭园',
        parkClosed: true,
        bjBeforeOpen: bj.beforeOpen,
        msToOpen,
      }
    }
  }

  let phase: MldBusPhase
  let departAt: number
  let progress: number
  if (sinceLast < T.close) {
    phase = 'closing'
    departAt = last
    progress = sinceLast / T.close
  } else if (sinceLast < T.close + T.leave) {
    phase = 'departing'
    departAt = last
    progress = (sinceLast - T.close) / T.leave
  } else if (untilNext <= T.arriveLead) {
    departAt = next
    const sinceArrive = T.arriveLead - untilNext
    if (sinceArrive < T.approach) {
      phase = 'arriving'
      progress = sinceArrive / T.approach
    } else if (untilNext > T.lastCall) {
      phase = 'boarding'
      progress = (sinceArrive - T.approach) / (T.arriveLead - T.approach - T.lastCall)
    } else {
      phase = 'lastCall'
      progress = 1 - untilNext / T.lastCall
    }
  } else {
    phase = 'idle'
    departAt = next
    const idleStart = last + T.close + T.leave
    const idleSpan = next - T.arriveLead - idleStart
    progress = idleSpan > 0 ? (now - idleStart) / idleSpan : 0
  }
  const msToDepart = departAt - now
  const msToArrive = phase === 'idle' ? Math.max(0, departAt - T.arriveLead - now) : 0
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
  return {
    phase,
    scheduleNowMs: now,
    offsetMs: off,
    departAtMs: departAt,
    msToDepart,
    msToArrive,
    progress: clamp01(progress),
    hour: mod(now - EPOCH_MS, DAY_MS) / H,
    boardable: phase === 'boarding' || phase === 'lastCall',
    busPresent: phase !== 'idle',
    pillWindow: phase === 'arriving' || phase === 'boarding' || phase === 'lastCall' || (phase === 'idle' && msToDepart <= T.pillLead),
    label: MLD_PHASE_LABEL[phase],
    parkClosed: false,
    bjBeforeOpen: false,
    msToOpen: 0,
  }
}

/**
 * 彩排偏移：让「下一班」在 secondsToDepart 秒后发车。默认落在进站末段（马上开门候客）。
 * 返回要叠加到世界时间上的 offsetMs。
 */
export function rehearsalOffsetMs(worldNowMs: number, secondsToDepart: number = MLD_SCHEDULE.rehearsalLeadS): number {
  const lead = Math.max(0, Math.min(DAY_MS / 1000 - 1, Number.isFinite(secondsToDepart) ? secondsToDepart : MLD_SCHEDULE.rehearsalLeadS))
  const target = worldNowMs + lead * 1000
  // 找到 >= target 的最近发车时刻 D，偏移量让 D 对齐 target：schedule(now + off) 的下一班正好在 lead 秒后。
  const d = lastDepartureAtOrBefore(target) + (mod(target - (EPOCH_MS + departHour * H), DAY_MS) === 0 ? 0 : DAY_MS)
  return d - target
}

export interface MldBusPose {
  /** 车是否可见。 */
  readonly visible: boolean
  /** 沿车道相对停靠点的位移（米，负 = 还没到，正 = 已开过）。 */
  readonly s: number
  /** 车门开度 0..1。 */
  readonly door: number
  /** 两端淡入淡出 0..1。 */
  readonly alpha: number
  /** 当前速度（m/s），车轮转速与刹车灯用。 */
  readonly speed: number
  /** 刹车灯：进站减速与停靠。 */
  readonly braking: boolean
}

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3
const easeInQuad = (t: number) => t * t
const smooth = (t: number) => t * t * (3 - 2 * t)

/** 时刻表 → 主城大巴姿态（纯函数，approach / leave / fadeSpan 来自 MLD_STOP）。 */
export function busPoseAt(snap: MldScheduleSnapshot, approach: number, leave: number, fadeSpan: number): MldBusPose {
  const fade = (s: number, span: number) => Math.min(1, Math.max(0, (span - Math.abs(s)) / fadeSpan))
  switch (snap.phase) {
    case 'idle':
      return { visible: false, s: -approach, door: 0, alpha: 0, speed: 0, braking: false }
    case 'arriving': {
      const t = snap.progress
      const s = -approach * (1 - easeOutCubic(t))
      const speed = (3 * approach * (1 - t) ** 2) / (T.approach / 1000)
      return { visible: true, s, door: 0, alpha: fade(s, approach), speed, braking: t > 0.35 }
    }
    case 'boarding': {
      // 停稳后 2.5 s 内开门。
      const openMs = 2500
      const sinceStart = snap.progress * (T.arriveLead - T.approach - T.lastCall)
      return { visible: true, s: 0, door: smooth(Math.min(1, sinceStart / openMs)), alpha: 1, speed: 0, braking: true }
    }
    case 'lastCall':
      return { visible: true, s: 0, door: 1, alpha: 1, speed: 0, braking: true }
    case 'closing':
      return { visible: true, s: 0, door: 1 - smooth(Math.min(1, snap.progress * 1.6)), alpha: 1, speed: 0, braking: snap.progress < 0.8 }
    case 'departing': {
      const t = snap.progress
      const s = leave * easeInQuad(t)
      const speed = (2 * leave * t) / (T.leave / 1000)
      return { visible: true, s, door: 0, alpha: fade(s, leave), speed, braking: false }
    }
  }
}

/** mm:ss（负数按 0）；超过 1 小时显示 HhMMm（供北京时间开园倒计时）。 */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  if (total >= 3600) {
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    return `${h}小时${String(m).padStart(2, '0')}分`
  }
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** 站牌 / 卡片状态行：阶段 + 倒计时。 */
export function statusLine(snap: MldScheduleSnapshot): { title: string; detail: string; countdown: string } {
  const depart = `${String(departHour).padStart(2, '0')}:00`
  if (snap.parkClosed) {
    return {
      title: snap.bjBeforeOpen ? '未到开园时间' : '今日已闭园',
      detail: `北京时间 10:00 开园后再匹配游戏 ${depart} 发车`,
      countdown: formatCountdown(snap.msToOpen),
    }
  }
  switch (snap.phase) {
    case 'idle':
      return { title: '停运候班', detail: `下一班 游戏 ${depart} 发车`, countdown: formatCountdown(snap.msToDepart) }
    case 'arriving':
      return { title: '专线进站', detail: `游戏 ${depart} 发车 · 请到站台候车`, countdown: formatCountdown(snap.msToDepart) }
    case 'boarding':
      return { title: '候客上车', detail: `游戏 ${depart} 准点发车`, countdown: formatCountdown(snap.msToDepart) }
    case 'lastCall':
      return { title: '检票催登', detail: '即将关门 · 请尽快上车', countdown: formatCountdown(snap.msToDepart) }
    case 'closing':
      return { title: '关门发车', detail: '本班已停止检票', countdown: '00:00' }
    case 'departing':
      return { title: '已发车', detail: `下一班 游戏次日 ${depart}`, countdown: formatCountdown(snap.departAtMs + DAY_MS - snap.scheduleNowMs) }
  }
}
