/**
 * IDOK-644 V1 欢乐剧场演出（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 一场 = 一间房（session-room）。台上最多 3 位演员、其余都在台下当观众，一呼一应：
 * - 台上：节拍点上按 F 做动作（亮相上前一步 / 举扇 / 转身 / 谢幕），动作种类由节目单定，玩家只管踩点。
 * - 台下：台上做完一句，观众在应和拍上按 F 喝彩（举彩旗）。
 * - 判定：差 ≤ perfectS 漂亮、≤ goodS 稳、≤ missS 失手；更远的空按只掉一点热度。重拍（每小节第一拍 / 满堂幕观众拍）双倍分。
 * - 全场热度（共享 0..1）：漂亮 / 稳往上加，失手往下掉，平时慢慢凉。第一次攒满 = 满堂彩（宿主放彩蛋）。
 * - 表现分 = 自己拿到的分 / 自己这一路满分 × 100（台上台下拍数不同，按百分比排名才公平）。
 * - 开幕 8 拍（幕布拉开、演员走上台），四幕：亮相 → 扇舞 → 转身 → 满堂，每幕 6 小节，末小节谢幕；约 74 s。
 * - 同 seed + 同输入序列 → 同结果（NPC 手感走种子随机数）。
 */
import { mulberry32, pickSkill, rankScores, type BotSkill } from '../../play/minigame.ts'
import type { ResultRow, RoomRules } from '../../play/session-room.ts'

export const SHOW = {
  /** 一拍（秒）。 */
  beatS: 0.68,
  /** 开幕前几拍（幕布拉开、演员就位）。 */
  leadBeats: 8,
  barsPerAct: 6,
  /** 台上最多几位。 */
  stageMax: 3,
  perfectS: 0.09,
  goodS: 0.18,
  /** 早于 / 晚于拍点这么多以内按下都算这一拍（失手）；再远是空按。 */
  missS: 0.3,
  points: { perfect: 3, good: 1 },
  heat: { start: 0.22, perfect: 0.026, good: 0.012, miss: -0.022, stray: -0.008, decayPerS: 0.008 },
  /** NPC 拍对热度的分量（全场热度主要看真人带不带得动）。 */
  botWeight: 0.35,
  /** 收场热度 ≥ 这个：全员加奖。 */
  warmHeat: 0.7,
  warmBonus: 1,
  /** 谢幕拍后停多久出结果（看演员鞠躬、幕布合上）。 */
  endS: 3,
} as const

export const SHOW_ROOM: RoomRules = { min: 3, max: 8, spectators: 16, lobbyS: 8, countdownS: 3.5, resultS: 6, npcFill: 7, lateJoin: false }

export type Role = 'stage' | 'crowd'
export type Act = 'step' | 'prop' | 'turn' | 'bow' | 'cheer'
export type Grade = 'perfect' | 'good' | 'miss'

export const ACT_NAMES = ['亮相', '扇舞', '转身', '满堂'] as const

interface BarPat {
  readonly s: readonly (readonly [number, Act])[]
  readonly c: readonly number[]
}

/** 每幕两种小节轮着来。 */
const ACTS: readonly (readonly [BarPat, BarPat])[] = [
  [
    { s: [[0, 'step'], [2, 'prop']], c: [3] },
    { s: [[0, 'step'], [1, 'step'], [2, 'prop']], c: [3] },
  ],
  [
    { s: [[0, 'prop'], [1, 'prop'], [2, 'prop']], c: [3] },
    { s: [[0, 'prop'], [1.5, 'prop'], [2, 'step']], c: [3, 3.5] },
  ],
  [
    { s: [[0, 'turn'], [2, 'prop'], [2.5, 'prop']], c: [1.5, 3] },
    { s: [[0, 'step'], [1, 'turn'], [2.5, 'prop']], c: [3] },
  ],
  [
    { s: [[0, 'turn'], [0.5, 'prop'], [1, 'step'], [2, 'prop'], [2.5, 'prop']], c: [3, 3.5] },
    { s: [[0, 'prop'], [1, 'turn'], [1.5, 'prop'], [2, 'step']], c: [2.5, 3, 3.5] },
  ],
]
const FINALE: BarPat = { s: [[0, 'bow']], c: [1, 2, 3] }

export interface Cue {
  readonly t: number
  readonly role: Role
  readonly act: Act
  readonly big: boolean
  /** 第几幕（0 起）。 */
  readonly scene: number
}

/** 节目单（两路拍点按时间排好）。 */
export function buildChart(): Cue[] {
  const out: Cue[] = []
  const b = SHOW.beatS
  let t0 = SHOW.leadBeats * b
  ACTS.forEach((pats, scene) => {
    for (let bar = 0; bar < SHOW.barsPerAct; bar++) {
      const last = scene === ACTS.length - 1 && bar === SHOW.barsPerAct - 1
      const p = last ? FINALE : pats[bar % 2]!
      for (const [beat, act] of p.s) out.push({ t: t0 + beat * b, role: 'stage', act, big: beat === 0, scene })
      for (const beat of p.c) out.push({ t: t0 + beat * b, role: 'crowd', act: 'cheer', big: scene === ACTS.length - 1, scene })
      t0 += 4 * b
    }
  })
  return out.sort((p, q) => p.t - q.t)
}

export const CHART: readonly Cue[] = buildChart()
export const SHOW_S = SHOW.leadBeats * SHOW.beatS + ACTS.length * SHOW.barsPerAct * 4 * SHOW.beatS
export const TOTAL_S = SHOW_S + SHOW.endS

/** 一路的满分。 */
export function maxPoints(role: Role): number {
  let s = 0
  for (const c of CHART) if (c.role === role) s += SHOW.points.perfect * (c.big ? 2 : 1)
  return s
}

/** 分角色：想上台的真人先上（≤ stageMax），NPC 补满台上，其余台下；台上至少 1 人、台下至少 1 人（人够时）。 */
export function assignRoles(ids: readonly string[], wantStage: ReadonlySet<string>, isBot: (id: string) => boolean): Map<string, Role> {
  const out = new Map<string, Role>()
  const n = ids.length
  const stageN = Math.min(SHOW.stageMax, Math.max(1, n - 1))
  const humans = ids.filter(id => !isBot(id))
  let k = 0
  for (const id of [...humans.filter(id => wantStage.has(id)), ...ids.filter(isBot)]) {
    if (k >= stageN) break
    out.set(id, 'stage')
    k++
  }
  for (const id of ids) if (!out.has(id)) out.set(id, 'crowd')
  return out
}

export type ShowFx =
  /** 某人在某拍上的动作（台上 = 动作，台下 = 喝彩）。grade = miss 时不演动作。 */
  | { readonly kind: 'hit'; readonly id: string; readonly cue: number; readonly act: Act; readonly grade: Grade }
  /** 空按（不在任何拍附近）。 */
  | { readonly kind: 'stray'; readonly id: string }
  | { readonly kind: 'scene'; readonly scene: number }
  /** 热度第一次攒满：满堂彩。 */
  | { readonly kind: 'full' }

export type ShowEvent = { readonly type: 'fx'; readonly fx: ShowFx } | { readonly type: 'done'; readonly rows: readonly ResultRow[] }

export interface ShowOptions {
  readonly seed: number
  /** 入座顺序。 */
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
  /** 想上台的真人。 */
  readonly wantStage: ReadonlySet<string>
}

export interface Show {
  readonly done: boolean
  /** 开演后秒数。 */
  readonly t: number
  readonly heat: number
  /** 满堂彩放过没有。 */
  readonly full: boolean
  readonly roles: ReadonlyMap<string, Role>
  /** 同一路里的第几位（台上 = 站位号，台下 = 观众位号）。 */
  slot(id: string): number
  /** 当前第几幕（开幕前 0）。 */
  scene(): number
  timeLeft(): number
  /** 某人接下来 ahead 秒内的拍（距今秒数 + 重拍）。 */
  cues(id: string, ahead: number): { dt: number; big: boolean }[]
  /** 某人最近一次判定（at 每次 +1）。 */
  grade(id: string): { grade: Grade | null; at: number }
  /** 真人按 F；没在局 / 已弃权返回 false。 */
  input(id: string): boolean
  drop(id: string): void
  step(dt: number): ShowEvent[]
  scores(): ResultRow[]
  /** 截图 / 单测：跳到 t（中间的 NPC 拍照常结算，真人拍记失手）。 */
  skipTo(t: number): ShowEvent[]
  /** 截图 / 单测：直接设热度。 */
  setHeat(h: number): void
}

interface Plan {
  /** 本人的拍号（CHART 下标）。 */
  readonly cues: number[]
  /** 已判定到第几个（之前的都结算过）。 */
  next: number
  pts: number
  readonly bot: BotSkill | null
  /** NPC：每拍预抽的结果与按下时刻偏移。 */
  readonly plan: { grade: Grade; off: number }[]
  grade: Grade | null
  at: number
  dropped: boolean
}

export function createShow(o: ShowOptions): Show {
  const rng = mulberry32(o.seed)
  const roles = assignRoles(o.ids, o.wantStage, id => o.bots.has(id))
  const slots = new Map<string, number>()
  const count: Record<Role, number> = { stage: 0, crowd: 0 }
  for (const id of o.ids) {
    const r = roles.get(id)!
    slots.set(id, count[r]++)
  }
  const plans = new Map<string, Plan>()
  for (const id of o.ids) {
    const role = roles.get(id)!
    const cues = CHART.flatMap((c, i) => (c.role === role ? [i] : []))
    const bot = o.bots.has(id) ? pickSkill(rng) : null
    const plan = bot
      ? cues.map(() => {
          const r = rng()
          const pPerfect = bot.aim * 0.62
          const grade: Grade = r < pPerfect ? 'perfect' : r < pPerfect + 0.3 ? 'good' : 'miss'
          // 按下时刻只影响动作什么时候演：漂亮贴拍，稳的略早 / 略晚。
          const w = grade === 'perfect' ? SHOW.perfectS * 0.6 : SHOW.goodS * 0.8
          return { grade, off: (rng() * 2 - 1) * w }
        })
      : []
    plans.set(id, { cues, next: 0, pts: 0, bot, plan, grade: null, at: 0, dropped: false })
  }
  const n = o.ids.length
  /** 人越多每拍分到的热度越少（8 人 = ×0.5）。 */
  const share = 4 / Math.max(4, n)
  /** 台下拍少：按拍数折算，台上台下踩满都能把场子带满。 */
  const roleW: Record<Role, number> = { stage: 1, crowd: maxPoints('stage') / maxPoints('crowd') }
  const weight = (id: string) => (o.bots.has(id) ? SHOW.botWeight : 1) * roleW[roles.get(id)!] * share
  let t = 0
  let heat: number = SHOW.heat.start
  let full = false
  let done = false
  let scene = 0
  const out: ShowEvent[] = []

  const bump = (d: number) => {
    heat = Math.min(1, Math.max(0, heat + d))
    if (heat >= 1 && !full) {
      full = true
      out.push({ type: 'fx', fx: { kind: 'full' } })
    }
  }

  const judge = (id: string, p: Plan, k: number, grade: Grade) => {
    const ci = p.cues[k]!
    const c = CHART[ci]!
    const mul = c.big ? 2 : 1
    if (grade !== 'miss') p.pts += SHOW.points[grade] * mul
    bump(SHOW.heat[grade] * weight(id) * (grade === 'miss' ? 1 : mul))
    p.grade = grade
    p.at++
    out.push({ type: 'fx', fx: { kind: 'hit', id, cue: ci, act: c.act, grade } })
  }

  const advance = (to: number) => {
    while (t < to && !done) {
      const dt = Math.min(0.05, to - t)
      t += dt
      heat = Math.max(0, heat - SHOW.heat.decayPerS * dt)
      const sc = Math.max(0, Math.min(ACTS.length - 1, Math.floor((t - SHOW.leadBeats * SHOW.beatS) / (SHOW.barsPerAct * 4 * SHOW.beatS))))
      if (sc !== scene && t >= SHOW.leadBeats * SHOW.beatS) {
        scene = sc
        out.push({ type: 'fx', fx: { kind: 'scene', scene } })
      }
      for (const [id, p] of plans) {
        if (p.dropped) continue
        while (p.next < p.cues.length) {
          const c = CHART[p.cues[p.next]!]!
          if (p.bot) {
            const pl = p.plan[p.next]!
            const at = pl.grade === 'miss' ? c.t + SHOW.missS : c.t + pl.off
            if (t < at) break
            judge(id, p, p.next, pl.grade)
          } else {
            if (t <= c.t + SHOW.missS) break
            judge(id, p, p.next, 'miss')
          }
          p.next++
        }
      }
      if (t >= TOTAL_S) {
        done = true
        out.push({ type: 'done', rows: rows() })
      }
    }
  }

  const rows = (): ResultRow[] => {
    const m = new Map<string, number>()
    for (const [id, p] of plans) m.set(id, Math.round((100 * p.pts) / maxPoints(roles.get(id)!)))
    return rankScores(m, o.ids)
  }

  const flush = () => out.splice(0, out.length)

  return {
    get done() {
      return done
    },
    get t() {
      return t
    },
    get heat() {
      return heat
    },
    get full() {
      return full
    },
    roles,
    slot: id => slots.get(id) ?? -1,
    scene: () => scene,
    timeLeft: () => Math.max(0, SHOW_S - t),
    cues(id, ahead) {
      const p = plans.get(id)
      if (!p) return []
      const res: { dt: number; big: boolean }[] = []
      for (let k = p.next; k < p.cues.length; k++) {
        const c = CHART[p.cues[k]!]!
        const dt = c.t - t
        if (dt > ahead) break
        res.push({ dt, big: c.big })
      }
      return res
    },
    grade(id) {
      const p = plans.get(id)
      return p ? { grade: p.grade, at: p.at } : { grade: null, at: 0 }
    },
    input(id) {
      const p = plans.get(id)
      if (!p || p.dropped || p.bot || done) return false
      if (p.next < p.cues.length) {
        const c = CHART[p.cues[p.next]!]!
        const d = Math.abs(t - c.t)
        if (d <= SHOW.missS) {
          judge(id, p, p.next, d <= SHOW.perfectS ? 'perfect' : d <= SHOW.goodS ? 'good' : 'miss')
          p.next++
          return true
        }
      }
      bump(SHOW.heat.stray * weight(id))
      out.push({ type: 'fx', fx: { kind: 'stray', id } })
      return true
    },
    drop(id) {
      const p = plans.get(id)
      if (p) p.dropped = true
    },
    step(dt) {
      if (dt > 0) advance(t + dt)
      return flush()
    },
    scores: rows,
    skipTo(x) {
      advance(Math.min(x, TOTAL_S))
      return flush()
    },
    setHeat(h) {
      heat = Math.min(1, Math.max(0, h))
      if (heat >= 1 && !full) bump(0)
    },
  }
}

/** 名次之外的加奖：收场热度够（满座）全员 +warmBonus。 */
export const warmBonus = (heat: number) => (heat >= SHOW.warmHeat ? SHOW.warmBonus : 0)
