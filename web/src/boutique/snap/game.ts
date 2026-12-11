/**
 * 街拍局一局的状态机（不碰 DOM、不碰时钟源）：界面每帧把 dt 喂进 `update`，玩家点选调 `choose`，
 * 两者都返回本步发生的事件，界面只按事件播动画和音效。60 秒共享时钟只在选衣服时走，出题、拍照、看片时停表。
 */
import type {OutfitItemDef} from '../../game/catalog'
import {
  ROUND_SECONDS,
  CLOCK_CAP,
  SNAP_SLOTS,
  timeBonus,
  GRADE_KEEP,
  comboMult,
  judge,
  makeRound,
  payFor,
  perfect,
  scoreShot,
  type PickVerdict,
  type Rng,
  type ShotScore,
  type SnapRound,
  type SnapSlot,
} from './rules'

export const BRIEF_S = 1.05
export const SHOOT_S = 0.9
export const SHUTTER_AT_S = 0.55
export const REVIEW_S = 1.45

export type SnapPhase = 'idle' | 'brief' | 'pick' | 'shoot' | 'review' | 'over'

export interface ShotResult {
  readonly index: number
  readonly round: SnapRound
  readonly picks: Readonly<Record<SnapSlot, OutfitItemDef>>
  readonly score: ShotScore
  readonly points: number
  readonly streak: number
  readonly mult: number
  readonly bonus: number
  readonly seconds: number
}

export interface SnapSummary {
  readonly score: number
  readonly shots: readonly ShotResult[]
  readonly best: ShotResult | null
  readonly sCount: number
  readonly bestStreak: number
  readonly pay: number
}

export type SnapEvent =
  | {type: 'brief'; round: SnapRound; index: number}
  | {type: 'slot'; slot: SnapSlot; candidates: readonly OutfitItemDef[]}
  | {type: 'pick'; slot: SnapSlot; item: OutfitItemDef; verdict: PickVerdict; step: number}
  | {type: 'focus'}
  | {type: 'shutter'; shot: ShotResult}
  | {type: 'tick'; seconds: number}
  | {type: 'over'; summary: SnapSummary}

export interface SnapGame {
  readonly phase: SnapPhase
  readonly clock: number
  readonly score: number
  readonly streak: number
  readonly round: SnapRound | null
  readonly slot: SnapSlot | null
  readonly picks: Partial<Record<SnapSlot, OutfitItemDef>>
  start(): SnapEvent[]
  update(dt: number): SnapEvent[]
  choose(item: OutfitItemDef): SnapEvent[]
}

export function createSnapGame(rng: Rng): SnapGame {
  let phase: SnapPhase = 'idle'
  let clock = ROUND_SECONDS
  let phaseT = 0
  let pickT = 0
  let score = 0
  let streak = 0
  let bestStreak = 0
  let step = 0
  let slotIndex = 0
  let round: SnapRound | null = null
  let picks: Partial<Record<SnapSlot, OutfitItemDef>> = {}
  let pending: ShotResult | null = null
  let lastWhole = Math.ceil(clock)
  const shots: ShotResult[] = []

  const nextRound = (): SnapEvent[] => {
    round = makeRound(rng, shots.length, round?.brief.spot)
    picks = {}
    slotIndex = 0
    pickT = 0
    phase = 'brief'
    phaseT = 0
    return [{type: 'brief', round, index: shots.length}]
  }

  const finish = (): SnapEvent[] => {
    phase = 'over'
    const best = shots.reduce<ShotResult | null>((a, s) => (!a || s.score.total > a.score.total ? s : a), null)
    return [
      {
        type: 'over',
        summary: {
          score,
          shots: [...shots],
          best,
          sCount: shots.filter(s => s.score.grade === 'S').length,
          bestStreak,
          pay: payFor(score),
        },
      },
    ]
  }

  const game: SnapGame = {
    get phase() {
      return phase
    },
    get clock() {
      return clock
    },
    get score() {
      return score
    },
    get streak() {
      return streak
    },
    get round() {
      return round
    },
    get slot() {
      return phase === 'pick' ? SNAP_SLOTS[slotIndex] : null
    },
    get picks() {
      return picks
    },

    start() {
      clock = ROUND_SECONDS
      score = 0
      streak = 0
      bestStreak = 0
      step = 0
      shots.length = 0
      round = null
      lastWhole = Math.ceil(clock)
      return nextRound()
    },

    update(dt) {
      const out: SnapEvent[] = []
      if (phase === 'idle' || phase === 'over' || !round) return out
      phaseT += dt
      if (phase === 'brief' && phaseT >= BRIEF_S) {
        phase = 'pick'
        phaseT = 0
        out.push({type: 'slot', slot: SNAP_SLOTS[0], candidates: round.candidates[SNAP_SLOTS[0]]})
      } else if (phase === 'pick') {
        clock = Math.max(0, clock - dt)
        pickT += dt
        const whole = Math.ceil(clock)
        if (whole < lastWhole) {
          lastWhole = whole
          if (whole <= 5 && whole > 0) out.push({type: 'tick', seconds: whole})
        }
        if (clock <= 0) out.push(...finish())
      } else if (phase === 'shoot') {
        if (pending && phaseT >= SHUTTER_AT_S) {
          out.push({type: 'shutter', shot: pending})
          pending = null
        }
        if (phaseT >= SHOOT_S) {
          phase = 'review'
          phaseT = 0
        }
      } else if (phase === 'review' && phaseT >= REVIEW_S) {
        // 扣时扣到 0：这张看完就收尾，不再出新题
        out.push(...(clock <= 0 ? finish() : nextRound()))
      }
      return out
    },

    choose(item) {
      if (phase !== 'pick' || !round) return []
      const slot = SNAP_SLOTS[slotIndex]
      if (!round.candidates[slot].includes(item)) return []
      const verdict = judge(item, slot, round.brief)
      step = perfect(verdict) ? step + 1 : 0
      picks = {...picks, [slot]: item}
      const out: SnapEvent[] = [{type: 'pick', slot, item, verdict, step}]
      slotIndex++
      if (slotIndex < SNAP_SLOTS.length) {
        const next = SNAP_SLOTS[slotIndex]
        out.push({type: 'slot', slot: next, candidates: round.candidates[next]})
        return out
      }
      const full = picks as Record<SnapSlot, OutfitItemDef>
      const shot = scoreShot(full, round.brief, pickT)
      const good = shot.grade === 'S' || shot.grade === 'A'
      streak = good ? streak + 1 : 0
      bestStreak = Math.max(bestStreak, streak)
      const mult = good ? comboMult(streak) : 1
      const points = Math.round(shot.total * GRADE_KEEP[shot.grade] * mult)
      score += points
      const bonus = timeBonus(shot.grade, shots.length)
      clock = Math.max(0, Math.min(CLOCK_CAP, clock + bonus))
      lastWhole = Math.ceil(clock)
      pending = {index: shots.length, round, picks: full, score: shot, points, streak, mult, bonus, seconds: pickT}
      shots.push(pending)
      phase = 'shoot'
      phaseT = 0
      out.push({type: 'focus'})
      return out
    },
  }
  return game
}
