/**
 * IDOK-644 V1 套圈（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 梦幻王国园路边的套圈摊：4 条道，每道近 / 中 / 远三根签柱（1 / 2 / 3 分）。
 * 一键计时：力度签在 0→1→0 之间往复，按 F 出手，落在哪段就套哪根；落在段边上一半概率擦边弹走；冲过顶 = 飞过头。
 * 每人 5 个圈，限时 30 秒，全员扔完提前结束。
 *
 * - 力度 p(t) = 0.5 − 0.5·cos(2πt / 周期)：中段走得快、两头慢，所以中签（2 分）段放得比远签宽。
 * - 同 seed + 同输入序列 → 同结果（NPC 手感、擦边判定都走种子随机数）。
 */
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

export const RINGTOSS = {
  rings: 5,
  limitS: 30,
  periodS: 1.8,
  /** 出手后重新拿圈。 */
  reloadS: 0.6,
  /** 签柱分段：近 1 分、中 2 分、远 3 分（力度区间）。 */
  posts: [
    { lo: 0.16, hi: 0.36, points: 1 },
    { lo: 0.48, hi: 0.66, points: 2 },
    { lo: 0.86, hi: 0.97, points: 3 },
  ],
  /** 段边多宽算擦边（擦边一半概率弹走）。 */
  edge: 0.02,
  /** NPC 两次出手间隔。 */
  botGap: [1.6, 2.8],
  /** 全员扔完后停多久出结果（看最后一个圈落下）。 */
  endS: 1.2,
} as const

export const RINGTOSS_ROOM: RoomRules = { min: 2, max: 4, spectators: 10, lobbyS: 5, countdownS: 3, resultS: 5, npcFill: 3, lateJoin: false }

export interface RingThrow {
  readonly kind: 'throw'
  readonly id: string
  /** 道号 = 入座顺序。 */
  readonly lane: number
  readonly p: number
  /** 套中的签柱（0 近 / 1 中 / 2 远）；null = 没套中。 */
  readonly post: 0 | 1 | 2 | null
  /** 没中时圈落在哪：擦边弹走 / 落在两柱之间 / 飞过头。 */
  readonly miss: 'bounce' | 'short' | 'over' | null
  readonly points: number
}

export type RingFx = RingThrow

export interface RingTossGame extends Minigame<'throw', RingFx> {
  /** 力度签当前值 0..1（拿圈中返回 0）。 */
  meter(id: string): number
  left(id: string): number
  timeLeft(): number
  /** 手里有圈、能出手。 */
  armed(id: string): boolean
  lane(id: string): number
}

export interface RingTossOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
}

/** 力度落点 → 签柱与是否擦边。 */
export function judge(p: number): { post: 0 | 1 | 2 | null; edge: boolean; miss: 'short' | 'over' | null } {
  const P = RINGTOSS.posts
  for (let i = 0; i < P.length; i++) {
    const s = P[i]
    if (p >= s.lo && p <= s.hi) {
      const edge = p - s.lo < RINGTOSS.edge || s.hi - p < RINGTOSS.edge
      return { post: i as 0 | 1 | 2, edge, miss: null }
    }
  }
  return { post: null, edge: false, miss: p > P[P.length - 1].hi ? 'over' : 'short' }
}

export const meterAt = (t: number) => 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / RINGTOSS.periodS)

interface Hand {
  rings: number
  /** 力度签计时（出手后清零重摆）。 */
  t: number
  reload: number
}

interface Bot {
  readonly skill: BotSkill
  next: number
}

export function createRingToss(o: RingTossOptions): RingTossGame {
  const R = RINGTOSS
  const ids = [...o.ids]
  const rng = mulberry32(o.seed)
  const board = createScoreBoard(ids)
  const hands = new Map<string, Hand>(ids.map(id => [id, { rings: R.rings, t: 0, reload: 0 }]))
  const bots = new Map<string, Bot>()
  for (const id of ids) if (o.bots.has(id)) bots.set(id, { skill: pickSkill(rng), next: between(rng, 0.6, 1.8) })
  const out = new Set<string>()
  const pending: MinigameEvent<RingFx>[] = []
  let clock = 0
  let endAt = Infinity
  let done = false

  const live = (id: string) => !out.has(id) && (hands.get(id)?.rings ?? 0) > 0
  const throwAt = (id: string, p: number): boolean => {
    const h = hands.get(id)
    if (done || !h || out.has(id) || h.rings <= 0 || h.reload > 0 || clock >= R.limitS) return false
    const j = judge(p)
    const bounce = j.post !== null && j.edge && rng() < 0.5
    const post = bounce ? null : j.post
    const points = post === null ? 0 : R.posts[post].points
    h.rings--
    h.t = 0
    h.reload = R.reloadS
    if (points) pending.push({ type: 'score', id, delta: points, total: board.add(id, points) })
    pending.push({ type: 'fx', fx: { kind: 'throw', id, lane: ids.indexOf(id), p, post, miss: bounce ? 'bounce' : j.miss, points } })
    return true
  }

  /** NPC 想扔哪根：手稳的冲远签，手潮的求稳扔近签。 */
  const botAim = (b: Bot): number => {
    const r = rng()
    const want = b.skill.aim > 0.75 ? (r < 0.6 ? 2 : 1) : b.skill.aim > 0.45 ? (r < 0.25 ? 2 : r < 0.75 ? 1 : 0) : r < 0.7 ? 0 : 1
    const s = R.posts[want]
    const sd = 0.03 + (1 - b.skill.aim) * 0.08
    const noise = (rng() + rng() + rng() - 1.5) * sd * 2
    return Math.max(0, Math.min(1, (s.lo + s.hi) / 2 + noise))
  }

  return {
    players: ids,
    rounds: 1,
    get round() {
      return 1
    },
    get done() {
      return done
    },
    step(dt) {
      const d = Math.max(0, dt)
      if (done) return pending.splice(0, pending.length)
      if (clock === 0) pending.push({ type: 'round', round: 1, rounds: 1 })
      clock += d
      for (const h of hands.values()) {
        if (h.reload > 0) h.reload = Math.max(0, h.reload - d)
        else h.t += d
      }
      for (const [id, b] of bots) {
        if (!live(id) || clock < b.next) continue
        if (throwAt(id, botAim(b))) b.next = clock + between(rng, R.botGap[0], R.botGap[1])
      }
      if (endAt === Infinity && (clock >= R.limitS || !ids.some(live))) endAt = clock + (clock >= R.limitS ? 0 : R.endS)
      if (clock >= endAt) {
        done = true
        pending.push({ type: 'done', rows: board.rows() })
      }
      return pending.splice(0, pending.length)
    },
    input(id, input) {
      if (input !== 'throw') return false
      const h = hands.get(id)
      return !!h && !bots.has(id) && throwAt(id, meterAt(h.t))
    },
    drop(id) {
      out.add(id)
    },
    scores: () => board.rows(),
    meter(id) {
      const h = hands.get(id)
      return h && h.reload <= 0 && h.rings > 0 ? meterAt(h.t) : 0
    },
    left: id => hands.get(id)?.rings ?? 0,
    timeLeft: () => Math.max(0, R.limitS - clock),
    armed(id) {
      const h = hands.get(id)
      return !!h && !done && !out.has(id) && h.rings > 0 && h.reload <= 0 && clock < R.limitS
    },
    lane: id => ids.indexOf(id),
  }
}
