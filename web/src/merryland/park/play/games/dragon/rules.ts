/**
 * IDOK-644 V1 舞龙（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 中国城龙场：一人一节龙，龙头带队沿「8 字游龙」阵线绕场，后面的人跟着走（走位由宿主接管，不用操心方向）。
 * 鼓手每拍一下，龙身从头到尾一节一节往上掀（人浪）：轮到自己那节的一瞬间按 F 举杆。
 *
 * - 判定：差 ≤ perfectS 漂亮、≤ goodS 稳、≤ missS 抢拍（算失手，乱按会把下一拍按掉）；更远的空按只扣一点气势。
 * - 气势（全队共享 0..1）：漂亮 / 稳往上加，失手往下掉。攒满 = 龙抬头：下一小节全是重拍（双倍分）。
 * - 收势时气势 ≥ teamQi：全员另得 teamBonus 张奖券（宿主发）。
 * - 节号 = 入座顺序（0 = 龙头）；第 i 节的拍点比龙头晚 i·waveS 秒。
 * - 同 seed + 同输入序列 → 同结果（鼓谱、NPC 手感都走种子随机数）。
 */
import { createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

export const DRAGON = {
  /** 最长龙身节数（= 座位数）。 */
  segs: 8,
  /** 相邻两杆沿阵线的间距（米）。 */
  gapM: 1.45,
  /** 龙头行进速度（m/s，宿主步行 1.65 能跟上）。 */
  speed: 1.0,
  /** 一拍（秒）。 */
  beatS: 0.72,
  /** 人浪：每往后一节晚多少秒。 */
  waveS: 0.07,
  /** 小节数（4 拍一小节）。 */
  bars: 10,
  /** 开局先走几拍再起鼓。 */
  leadBeats: 2,
  perfectS: 0.08,
  goodS: 0.17,
  /** 早于 / 晚于拍点这么多以内按下都算这一拍（失手）；再远是空按。 */
  missS: 0.3,
  points: { perfect: 3, good: 1 },
  qi: { start: 0.3, perfect: 0.035, good: 0.015, miss: -0.05, stray: -0.02, drop: -0.04 },
  /** 龙抬头后气势回落到这里。 */
  riseKeep: 0.55,
  /** 收势时气势 ≥ 这个：全员加奖。 */
  teamQi: 0.6,
  teamBonus: 2,
  /** 最后一拍后停多久出结果（看龙收势）。 */
  endS: 1.4,
} as const

export const DRAGON_ROOM: RoomRules = { min: 3, max: DRAGON.segs, spectators: 12, lobbyS: 6, countdownS: 3.5, resultS: 5, npcFill: DRAGON.segs, lateJoin: false }

/** 鼓谱：一小节 4 拍，拍位可落半拍。前两小节稳，末小节收势。 */
export const DRAGON_BARS: readonly (readonly number[])[] = [
  [0, 1, 2, 3],
  [0, 2],
  [0, 1, 1.5, 3],
  [0, 0.5, 1, 2],
  [0, 1, 2, 2.5, 3],
  [0, 1.5, 2, 3],
]
const OPEN = [1, 0] as const
const CLOSE = [0, 1, 2] as const

// ── 阵线：8 字（∞），场心原点，局部 x = 长轴 ──

export interface DragonCourt {
  /** 场心（世界 xz）。 */
  readonly at: readonly [number, number]
  /** 8 字长轴朝向：局部 +x 转到世界的角（弧度，绕 y，同 contract 约定）。 */
  readonly rot: number
  /** 长轴半宽 / 短轴全高（米）。 */
  readonly a: number
  readonly b: number
  /** 鼓架（世界 xz）。 */
  readonly drum: readonly [number, number]
  /** 入座判定半径。 */
  readonly joinR: number
}

export interface RoutePt {
  readonly x: number
  readonly z: number
  /** 前进方向（单位向量）。 */
  readonly hx: number
  readonly hz: number
}

export interface DragonRoute {
  readonly length: number
  /** 沿阵线 s 米处（自动取模，可为负）。 */
  at(s: number): RoutePt
}

const ROUTE_N = 384

/** 8 字阵线按弧长取点（世界坐标）。 */
export function dragonRoute(c: DragonCourt): DragonRoute {
  const cs = Math.cos(c.rot)
  const sn = Math.sin(c.rot)
  const xs = new Float64Array(ROUTE_N + 1)
  const zs = new Float64Array(ROUTE_N + 1)
  const cum = new Float64Array(ROUTE_N + 1)
  for (let k = 0; k <= ROUTE_N; k++) {
    const t = (k / ROUTE_N) * Math.PI * 2
    const lx = c.a * Math.sin(t)
    const lz = (c.b / 2) * Math.sin(2 * t)
    xs[k] = c.at[0] + lx * cs + lz * sn
    zs[k] = c.at[1] - lx * sn + lz * cs
    if (k) cum[k] = cum[k - 1] + Math.hypot(xs[k] - xs[k - 1], zs[k] - zs[k - 1])
  }
  const length = cum[ROUTE_N]
  return {
    length,
    at(s) {
      const u = ((s % length) + length) % length
      let lo = 0
      let hi = ROUTE_N
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1
        if (cum[m] <= u) lo = m
        else hi = m
      }
      const seg = cum[hi] - cum[lo] || 1
      const f = (u - cum[lo]) / seg
      const dx = xs[hi] - xs[lo]
      const dz = zs[hi] - zs[lo]
      const d = Math.hypot(dx, dz) || 1
      return { x: xs[lo] + dx * f, z: zs[lo] + dz * f, hx: dx / d, hz: dz / d }
    },
  }
}

/** 第 i 节开局站位的弧长（龙头在最前，尾巴在 0）。 */
export const startS = (i: number) => (DRAGON.segs - 1 - i) * DRAGON.gapM

// ── 判定 ──

export type Grade = 'perfect' | 'good' | 'miss'

/** 按下时刻离拍点的差 → 等级；超出 missS 返回 null（空按）。 */
export function gradeOf(dt: number): Grade | null {
  const a = Math.abs(dt)
  if (a <= DRAGON.perfectS) return 'perfect'
  if (a <= DRAGON.goodS) return 'good'
  if (a <= DRAGON.missS) return 'miss'
  return null
}

export interface DragonCue {
  /** 龙头的拍点（秒，从开局算）。 */
  readonly t: number
  readonly bar: number
  /** 重拍（龙抬头小节），双倍分。 */
  big: boolean
}

/** 按 seed 排鼓谱：第一小节 OPEN 套路、末小节 CLOSE，中间从 DRAGON_BARS 抽（不连抽同一个）。 */
export function dragonScore(seed: number): DragonCue[] {
  const rng = mulberry32(seed ^ 0x6d72)
  const out: DragonCue[] = []
  let prev = -1
  for (let bar = 0; bar < DRAGON.bars; bar++) {
    let pick: number
    if (bar === 0) pick = OPEN[0]
    else if (bar === 1) pick = OPEN[1]
    else {
      pick = Math.floor(rng() * DRAGON_BARS.length)
      if (pick === prev) pick = (pick + 1) % DRAGON_BARS.length
    }
    prev = pick
    const pat = bar === DRAGON.bars - 1 ? CLOSE : DRAGON_BARS[pick]
    for (const b of pat) out.push({ t: (DRAGON.leadBeats + bar * 4 + b) * DRAGON.beatS, bar, big: false })
  }
  return out
}

// ── 一局 ──

export type DragonFx =
  /** 龙头拍点到了（鼓手敲）。 */
  | { readonly kind: 'beat'; readonly bar: number; readonly big: boolean }
  /** 第 seg 节举杆结果。 */
  | { readonly kind: 'hit'; readonly id: string; readonly seg: number; readonly grade: Grade; readonly big: boolean }
  /** 气势攒满：下一小节龙抬头。 */
  | { readonly kind: 'rise'; readonly bar: number }
  /** 收势：team = 全员加奖。 */
  | { readonly kind: 'finale'; readonly team: boolean }

export interface DragonGame extends Minigame<'lift', DragonFx> {
  /** 节号（入座顺序；不在局 −1）。 */
  seg(id: string): number
  /** 第 seg 节此刻该站在阵线哪（龙头行进 + 节距）。 */
  goal(seg: number): RoutePt
  /** 全队气势 0..1。 */
  readonly qi: number
  /** 当前小节是龙抬头。 */
  readonly rising: boolean
  /** id 接下来 horizon 秒内的拍点：离现在几秒 + 是否重拍（给鼓点签）。 */
  upcoming(id: string, horizon: number): readonly { readonly dt: number; readonly big: boolean }[]
  /** 收势时全员加奖（局终才有意义）。 */
  readonly team: boolean
  /** 连击（本人）。 */
  combo(id: string): number
  timeLeft(): number
  readonly clock: number
}

export interface DragonOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
  readonly route: DragonRoute
}

interface Bot {
  readonly skill: BotSkill
  /** 已排到第几个拍点。 */
  next: number
  /** 排好的按键时刻。 */
  at: number
}

export function createDragon(o: DragonOptions): DragonGame {
  const D = DRAGON
  const ids = [...o.ids]
  const segOf = new Map(ids.map((id, i) => [id, i]))
  const rng = mulberry32(o.seed)
  const cues = dragonScore(o.seed)
  const board = createScoreBoard(ids)
  /** 每人每拍：null 未判。 */
  const judged = new Map<string, (Grade | null)[]>(ids.map(id => [id, cues.map(() => null)]))
  /** 每人还没过期的最早拍点下标。 */
  const head = new Map<string, number>(ids.map(id => [id, 0]))
  const combos = new Map<string, number>(ids.map(id => [id, 0]))
  const bots = new Map<string, Bot>()
  for (const id of ids) if (o.bots.has(id)) bots.set(id, { skill: pickSkill(rng), next: 0, at: Infinity })
  const out = new Set<string>()
  const pending: MinigameEvent<DragonFx>[] = []
  const last = cues[cues.length - 1].t + (ids.length - 1) * D.waveS
  const endT = last + D.missS + D.endS
  let clock = 0
  let qi: number = D.qi.start
  let beatAt = 0
  let riseBar = -1
  let started = false
  let done = false
  let team = false

  const cueT = (k: number, seg: number) => cues[k].t + seg * D.waveS
  /** 龙头此刻在第几小节（起鼓前 < 0）。 */
  const barNow = () => Math.floor((clock / D.beatS - D.leadBeats) / 4)
  const addQi = (d: number) => {
    qi = Math.max(0, Math.min(1, qi + d))
    const nb = Math.max(0, barNow() + 1)
    if (qi >= 1 && riseBar < 0 && nb < D.bars) {
      // 龙抬头：下一个整小节全重拍。
      riseBar = nb
      for (const c of cues) if (c.bar === nb) c.big = true
      qi = D.riseKeep
      pending.push({ type: 'fx', fx: { kind: 'rise', bar: nb } })
    }
  }
  const mark = (id: string, k: number, g: Grade) => {
    const row = judged.get(id)!
    row[k] = g
    const big = cues[k].big
    const seg = segOf.get(id)!
    if (g === 'miss') combos.set(id, 0)
    else {
      combos.set(id, (combos.get(id) ?? 0) + 1)
      const p = D.points[g] * (big ? 2 : 1)
      pending.push({ type: 'score', id, delta: p, total: board.add(id, p) })
    }
    addQi(D.qi[g])
    pending.push({ type: 'fx', fx: { kind: 'hit', id, seg, grade: g, big } })
  }
  /** id 在 at 时刻举杆。 */
  const press = (id: string, at: number): boolean => {
    if (done || out.has(id) || !segOf.has(id)) return false
    const seg = segOf.get(id)!
    const row = judged.get(id)!
    let best = -1
    let bestD = Infinity
    for (let k = head.get(id)!; k < cues.length; k++) {
      const d = at - cueT(k, seg)
      if (d < -D.missS) break
      if (row[k] !== null) continue
      if (Math.abs(d) < bestD) {
        bestD = Math.abs(d)
        best = k
      }
    }
    if (best < 0) {
      addQi(D.qi.stray)
      combos.set(id, 0)
      return true
    }
    mark(id, best, gradeOf(at - cueT(best, seg)) ?? 'miss')
    return true
  }

  /** NPC 对第 k 拍的按键时刻：多数在拍上，偶尔走神漏一拍。 */
  const botPlan = (b: Bot, seg: number, k: number): number => {
    const sd = 0.025 + (1 - b.skill.aim) * 0.09
    if (rng() > 0.8 + 0.18 * b.skill.aim) return Infinity
    const noise = (rng() + rng() + rng() - 1.5) * sd * 2
    return cueT(k, seg) + noise + (b.skill.react - 0.45) * 0.04
  }

  return {
    players: ids,
    rounds: D.bars,
    get round() {
      return started ? Math.max(1, Math.min(D.bars, barNow() + 1)) : 0
    },
    get done() {
      return done
    },
    get qi() {
      return qi
    },
    get rising() {
      return riseBar >= 0 && barNow() === riseBar
    },
    get team() {
      return team
    },
    get clock() {
      return clock
    },
    step(dt) {
      const d = Math.max(0, dt)
      if (done) return pending.splice(0, pending.length)
      if (!started) {
        started = true
        pending.push({ type: 'round', round: 1, rounds: D.bars })
      }
      clock += d
      // 龙头拍点 → 鼓手
      while (beatAt < cues.length && clock >= cues[beatAt].t) {
        const c = cues[beatAt++]
        pending.push({ type: 'fx', fx: { kind: 'beat', bar: c.bar, big: c.big } })
      }
      if (riseBar >= 0 && cues.every(c => c.bar !== riseBar || clock > c.t + (ids.length - 1) * D.waveS + D.missS)) riseBar = -1
      // NPC 排键、按键
      for (const [id, b] of bots) {
        if (out.has(id)) continue
        const seg = segOf.get(id)!
        while (b.at === Infinity && b.next < cues.length && cueT(b.next, seg) - clock < 0.6) {
          b.at = botPlan(b, seg, b.next)
          if (b.at === Infinity) b.next++
        }
        if (clock >= b.at) {
          const at = b.at
          b.at = Infinity
          b.next++
          press(id, at)
        }
      }
      // 过期没按的拍 = 失手（掉气势、断连击）
      for (const id of ids) {
        if (out.has(id)) continue
        const seg = segOf.get(id)!
        const row = judged.get(id)!
        let h = head.get(id)!
        while (h < cues.length && clock > cueT(h, seg) + D.missS) {
          if (row[h] === null) {
            row[h] = 'miss'
            combos.set(id, 0)
            addQi(D.qi.drop)
            pending.push({ type: 'fx', fx: { kind: 'hit', id, seg, grade: 'miss', big: cues[h].big } })
          }
          h++
        }
        head.set(id, h)
      }
      if (clock >= endT) {
        done = true
        team = qi >= D.teamQi
        pending.push({ type: 'fx', fx: { kind: 'finale', team } })
        pending.push({ type: 'done', rows: board.rows() })
      }
      return pending.splice(0, pending.length)
    },
    input(id, input) {
      if (input !== 'lift' || bots.has(id)) return false
      return press(id, clock)
    },
    drop(id) {
      out.add(id)
    },
    scores: () => board.rows(),
    seg: id => segOf.get(id) ?? -1,
    goal(seg) {
      return o.route.at(startS(seg) + D.speed * Math.min(clock, endT - D.endS))
    },
    upcoming(id, horizon) {
      const seg = segOf.get(id)
      if (seg === undefined || done) return []
      const row = judged.get(id)!
      const res: { dt: number; big: boolean }[] = []
      for (let k = head.get(id)!; k < cues.length; k++) {
        const d = cueT(k, seg) - clock
        if (d > horizon) break
        if (row[k] === null) res.push({ dt: d, big: cues[k].big })
      }
      return res
    },
    combo: id => combos.get(id) ?? 0,
    timeLeft: () => Math.max(0, endT - clock),
  }
}

/** 宿主给第几名多少券之外，全队加奖（team = 收势时气势够）。 */
export const dragonTeamBonus = (team: boolean) => (team ? DRAGON.teamBonus : 0)

/** 开局前每节站位（大厅 / 倒数时摆人）。 */
export function lobbySpot(route: DragonRoute, seg: number): RoutePt {
  return route.at(startS(seg))
}
