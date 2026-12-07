import {getMissionById} from './missions'
import {getState, onEvent, onState, type GameEvent} from './game/state'

/**
 * 玩法循环遥测（IDOK-938，定义见 docs/telemetry.md「玩法循环」）。
 * 每次接单、送达、失败、放弃各报一行 `mission`，同一单的几行带同一个 n（本页面会话里第几次接单）。
 * 只带线路、任务编号、结果、原因、汤量、用时和页面时间，不带位置以外的任何账号信息（位置格子由 record 统一加）。
 */
export type MissionOutcome = 'start' | 'done' | 'fail' | 'abandon'
export type MissionFields = {
  line: string
  mission: string
  outcome: MissionOutcome
  n: number
  ms: number
  reason?: string
  soup?: number
  sec?: number
}
type Record = (kind: 'mission', fields: MissionFields) => void

/** 失败原因归成几类，和管理页的失败结构一致。 */
export function failReason(reason: string): string {
  if (reason === 'timeout') return 'timeout'
  if (reason.includes('crash')) return 'crash'
  if (reason.includes('brake')) return 'brake'
  if (reason.includes('spill')) return 'spill'
  return 'other'
}

/** 纯逻辑部分，Node 测试直接驱动。soup() 返回当前任务条的汤量（0–1），没有汤条时返回 undefined。 */
export function createMissionTelemetry(record: Record, now: () => number, lineOf: (id: string) => string | undefined) {
  let n = 0
  let active: {id: string; line: string; n: number; startedAt: number} | null = null
  let lastSoup: number | undefined
  const end = (outcome: Exclude<MissionOutcome, 'start'>, id: string, reason?: string) => {
    if (!active || active.id !== id) return
    const fields: MissionFields = {line: active.line, mission: id, outcome, n: active.n, ms: Math.round(now()),
      sec: Math.max(0, Math.round((now() - active.startedAt) / 1000))}
    if (reason) fields.reason = reason
    // 洒光判失败时任务条来不及刷新，汤量按 0 记
    if (outcome === 'fail' && reason && reason !== 'timeout' && reason !== 'other') lastSoup = 0
    if (lastSoup !== undefined) fields.soup = Math.round(Math.max(0, Math.min(1, lastSoup)) * 100)
    record('mission', fields)
    active = null
    lastSoup = undefined
  }
  return {
    soup(value: number | undefined) {
      if (active && value !== undefined && Number.isFinite(value)) lastSoup = value
    },
    event(e: GameEvent) {
      if (e.type === 'mission:start') {
        const line = lineOf(e.id)
        if (!line) return
        n += 1
        active = {id: e.id, line, n, startedAt: now()}
        lastSoup = undefined
        record('mission', {line, mission: e.id, outcome: 'start', n, ms: Math.round(now())})
      } else if (e.type === 'mission:done') end('done', e.id)
      else if (e.type === 'mission:fail') end('fail', e.id, failReason(e.reason))
      else if (e.type === 'mission:abandon') end('abandon', e.id, 'user')
    },
  }
}

/** 在 main.ts 里、遥测 instrument 之后调用一次。 */
export function trackMissions(record: Record): () => void {
  const t = createMissionTelemetry(record, () => performance.now(), id => getMissionById(id)?.line)
  const offState = onState(s => t.soup(s.mission?.meter?.value))
  const offEvent = onEvent(e => {
    // 结束事件发出前任务条已清空：用上一次记下的汤量
    t.event(e)
    if (e.type === 'mission:start') t.soup(getState().mission?.meter?.value)
  })
  return () => { offState(); offEvent() }
}
