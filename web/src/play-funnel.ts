import {onEvent, type GameEvent} from './game/state'

/**
 * 新手漏斗的玩法步骤（IDOK-939，定义见 docs/telemetry.md「新手漏斗」）。
 * 每个页面会话每步只报一次，写成 `funnel` 行，`ms` 为页面打开起的 performance.now()。
 * 只看动作是否发生，不带位置、金额、任务名或任何账号信息。
 */
export type PlayStep = 'firstMove' | 'firstBoard' | 'firstJob' | 'firstMissionDone' | 'firstSpend'
export const PLAY_STEPS: readonly PlayStep[] = ['firstMove', 'firstBoard', 'firstJob', 'firstMissionDone', 'firstSpend']

type Sample = {mode: string; x: number; z: number}
type Record = (kind: 'funnel', fields: {step: PlayStep; ms: number}) => void
type Seat = () => boolean

/** 一秒内水平位移超过这个值视为传送或换位置，不算玩家自己走。 */
export const MOVE_JUMP_M = 30
/** 玩家自己移动累计超过这个距离记 firstMove。 */
export const MOVE_TOTAL_M = 5

/** 纯逻辑部分，Node 测试直接驱动。 */
export function createPlayFunnel(record: Record, now: () => number) {
  const reported = new Set<PlayStep>()
  let last: Sample | null = null
  let moved = 0
  let pendingSpend = ''
  const step = (name: PlayStep) => {
    if (reported.has(name)) return
    reported.add(name)
    record('funnel', {step: name, ms: Math.round(now())})
  }
  return {
    reported: () => [...reported],
    step,
    /** 每秒采样一次。walk/drive 下、不在公交/出租/直升机乘客座位上时累计位移。 */
    sample(s: Sample, passenger: boolean) {
      if (s.mode === 'drive' || passenger) step('firstBoard')
      const own = (s.mode === 'walk' || s.mode === 'drive') && !passenger
      if (own && last) {
        const d = Math.hypot(s.x - last.x, s.z - last.z)
        if (d <= MOVE_JUMP_M) moved += d
        if (moved >= MOVE_TOTAL_M) step('firstMove')
      }
      last = own ? s : null
    },
    event(e: GameEvent) {
      if (e.type === 'mission:start') step('firstJob')
      else if (e.type === 'mission:done') step('firstMissionDone')
      // 罚款同步先发 money:change 再发 fine：把扣款先挂起，同一轮里出现 fine 就不算消费。
      else if (e.type === 'money:change' && e.delta < 0) pendingSpend = e.txId
      else if (e.type === 'fine') pendingSpend = ''
    },
    /** 微任务里确认挂起的扣款不是罚款。 */
    settle() {
      if (pendingSpend) { pendingSpend = ''; step('firstSpend') }
    },
  }
}

const seated: Seat = () => {
  const d = document.body.dataset
  return !!(d.bus || d.taxiRide || d.helicopter)
}

/** 在 main.ts 里、遥测 instrument 之后调用一次。 */
export function trackPlayFunnel(record: Record, state: () => Sample): () => void {
  const funnel = createPlayFunnel(record, () => performance.now())
  const off = onEvent(e => {
    funnel.event(e)
    if (e.type === 'money:change' && e.delta < 0) queueMicrotask(funnel.settle)
  })
  const timer = setInterval(() => {
    if (document.hidden) return
    funnel.sample(state(), seated())
    if (funnel.reported().length === PLAY_STEPS.length) { clearInterval(timer); off() }
  }, 1000)
  return () => { clearInterval(timer); off() }
}
