/**
 * 轰天雷 V4 · 一趟的玩法（纯逻辑，Node 单测；不碰 three / DOM）。
 *
 * - 塔顶报数（htlCalls）：到顶说「数到三就放」，然后一、二、三——短悬停轮数到二就放，长悬停轮数完三还不放、再干等一下。
 *   台词跟 timing.ts 每轮的悬停时长走：同一轮全园一样，谁坐都对得上。
 * - 「举手到底」：整段自由落体举着手（≥ 85% 时长）→ 奖券 +1，一趟最多一次。没做到不罚。
 * - 落体抓拍：「放」后 0.3 s 记一张票根（index.ts 接 requestTicket），一趟一张。
 * 一趟 = 本机在座（flow 'ride'）期间跨过的那一轮。
 */
import type { HtlPose } from './rider.ts'
import { HTL_CYCLE, HTL_DROP_S, HTL_END, HTL_RISE, htlDropAt, htlHold } from './timing.ts'

/** 「放」后多久按快门（s）。 */
export const HTL_SHOT_LAG = 0.3
/** 快门窗（s）：卡顿跨过「放后 0.3 s」也补拍，过了窗就算错过。 */
export const HTL_SHOT_WIN = 2.5
/** 举手到底：落体段至少这么大比例举着手。 */
export const HTL_RAISE_NEED = 0.85
/** 举手到底奖券。 */
export const HTL_RAISE_REWARD = 1

export type HtlCallKind = 'two' | 'three' | 'long'

export interface HtlLine {
  /** 周期内起止（s）。 */
  readonly at: number
  readonly until: number
  readonly text: string
  /** 报数（大字）还是一句话。 */
  readonly count: boolean
}

/** 第 k 轮怎么报：悬停短 = 数到二就放，中 = 数到三放，长 = 数完三再等一下。 */
export function htlCallKind(k: number): HtlCallKind {
  const h = htlHold(k)
  return h < 3.2 ? 'two' : h < 4.4 ? 'three' : 'long'
}

const COUNT = ['一', '二', '三'] as const
const lineCache = new Map<number, readonly HtlLine[]>()

/** 第 k 轮的全部台词（周期内时刻升序）。 */
export function htlCalls(k: number): readonly HtlLine[] {
  const hit = lineCache.get(k)
  if (hit) return hit
  const D = htlDropAt(k)
  const kind = htlCallKind(k)
  const out: HtlLine[] = [
    { at: 0.4, until: 3.0, text: '护肩压好——走了！', count: false },
    { at: HTL_RISE - 0.8, until: HTL_RISE + 0.7, text: '到顶了。数到三就放。', count: false },
  ]
  const n = kind === 'two' ? 2 : 3
  const last = kind === 'long' ? D - 1.6 : D
  for (let i = 0; i < n; i++) {
    const at = last - (n - 1 - i)
    out.push({ at, until: at + 0.8, text: COUNT[i]!, count: true })
  }
  if (kind === 'two') out.push({ at: D + HTL_DROP_S + 2.4, until: D + HTL_DROP_S + 4.8, text: '我说到三了吗？', count: false })
  out.push({ at: HTL_END - 3.4, until: HTL_END - 0.6, text: '欢迎回到地面。', count: false })
  if (lineCache.size > 8) lineCache.clear()
  lineCache.set(k, out)
  return out
}

/** t 时刻在说的那句（没有 = null）。 */
export function htlLineAt(t: number): HtlLine | null {
  if (!Number.isFinite(t)) return null
  const k = Math.floor(t / HTL_CYCLE)
  const c = t - k * HTL_CYCLE
  for (const l of htlCalls(k)) if (c >= l.at && c < l.until) return l
  return null
}

export type HtlTripEvent =
  | { readonly kind: 'shot'; readonly t: number; readonly pose: HtlPose; readonly call: HtlCallKind }
  | { readonly kind: 'raise'; readonly ok: boolean; readonly share: number }

export interface HtlTripState {
  /** 'idle' 没坐 / 'wait' 在座未落 / 'drop' 落体中 / 'done' 这趟落完。 */
  readonly phase: 'idle' | 'wait' | 'drop' | 'done'
  /** 落体段举手占比（0..1，落体中实时）。 */
  readonly share: number
  readonly shots: number
  readonly raised: boolean | null
}

export interface HtlTrip {
  /** riding = 本机在座且 flow 'ride'。 */
  step(t: number, dt: number, riding: boolean, pose: HtlPose): void
  /** 取一个待处理事件（按发生先后）。 */
  take(): HtlTripEvent | null
  state(): HtlTripState
  reset(): void
}

export function createHtlTrip(): HtlTrip {
  const queue: HtlTripEvent[] = []
  let phase: HtlTripState['phase'] = 'idle'
  let winK = NaN
  let winT = 0
  let raiseT = 0
  let shotK = NaN
  let shots = 0
  let raised: boolean | null = null
  /** 上一帧乘坐时钟、落体窗已量到的时刻：落体窗按乘坐时钟量，不按帧 dt 累计。 */
  let lastT = Number.NEGATIVE_INFINITY
  let from = 0

  const clear = () => {
    phase = 'idle'
    winK = NaN
    winT = 0
    raiseT = 0
    shotK = NaN
    raised = null
    lastT = Number.NEGATIVE_INFINITY
  }

  return {
    step(t, _dt, riding, pose) {
      if (!riding || !Number.isFinite(t)) {
        if (phase !== 'idle') clear()
        return
      }
      const k = Math.floor(t / HTL_CYCLE)
      const c = t - k * HTL_CYCLE
      const D = htlDropAt(k)
      if (phase === 'idle') phase = c < D ? 'wait' : 'done'
      // 防御：停站窗里就进了 ride（钩子兜底 null / fastFlow）→ 那一轮判 done；进下一轮、本趟还没落过 → 等这一轮的落（否则整趟不拍不判）
      else if (phase === 'done' && !Number.isFinite(winK) && c < D) phase = 'wait'
      // 掉帧、截图、切后台卡一下（哪怕整段落体被跳过）也照样判，不吞「举手到底」
      if (phase === 'wait' && c >= D) {
        phase = 'drop'
        winK = k
        winT = 0
        raiseT = 0
        from = Math.max(lastT, k * HTL_CYCLE + D)
      }
      if (phase === 'drop') {
        const end = winK * HTL_CYCLE + htlDropAt(winK) + HTL_DROP_S
        const to = Math.min(t, end)
        const d = Math.max(0, to - from)
        from = to
        winT += d
        if (pose === 'raise') raiseT += d
        if (k !== winK || t >= end) {
          const share = winT > 0 ? Math.min(1, raiseT / winT) : 0
          raised = share >= HTL_RAISE_NEED && winT >= HTL_DROP_S * 0.6
          queue.push({ kind: 'raise', ok: raised, share })
          phase = 'done'
        }
      }
      if (shotK !== k && c >= D + HTL_SHOT_LAG && c < D + HTL_SHOT_LAG + HTL_SHOT_WIN && (phase === 'drop' || phase === 'done') && winK === k) {
        shotK = k
        shots++
        queue.push({ kind: 'shot', t, pose, call: htlCallKind(k) })
      }
      lastT = t
    },
    take() {
      return queue.shift() ?? null
    },
    state() {
      return { phase, share: winT > 0 ? Math.min(1, raiseT / winT) : 0, shots, raised }
    },
    reset() {
      queue.length = 0
      shots = 0
      clear()
    },
  }
}
