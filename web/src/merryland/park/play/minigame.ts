/**
 * IDOK-644 V1 小游戏通用件（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * - `Minigame<I, F>`：回合 + 计分接口。房间开局（session-room 的 start 事件）时按 seed 建一局，宿主每帧 step、把按键转成 input。
 *   同一 seed + 同一输入序列 → 同一结果（联网时权威端跑、客户端只放 fx）。
 * - `mulberry32`：种子随机数；`rankScores`：并列同名次；`rewardFor`：按名次给奖券（桂林ol 货币对接点，见 glol-link.ts）。
 * - `BotSkill`：NPC 手感（反应时间 + 准度），每局抽一次。
 */

export interface ScoreRow {
  readonly id: string
  readonly score: number
  /** 1 起；同分同名次（1, 1, 3）。 */
  readonly rank: number
}

export type MinigameEvent<F = never> =
  | { readonly type: 'round'; readonly round: number; readonly rounds: number }
  | { readonly type: 'score'; readonly id: string; readonly delta: number; readonly total: number }
  | { readonly type: 'done'; readonly rows: readonly ScoreRow[] }
  | { readonly type: 'fx'; readonly fx: F }

export interface Minigame<I, F = never> {
  readonly players: readonly string[]
  /** 当前回合（1 起；开局前 0）。 */
  readonly round: number
  readonly rounds: number
  readonly done: boolean
  step(dt: number): readonly MinigameEvent<F>[]
  /** 某位玩家的一次操作；无效（冷却中、已出局、不在局）返回 false。 */
  input(id: string, input: I): boolean
  /** 中途离场 = 弃权（分数保留、不再参与）。 */
  drop(id: string): void
  scores(): readonly ScoreRow[]
}

/** 32 位种子随机数，返回 [0, 1)。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const between = (rng: () => number, a: number, b: number) => lerp(a, b, rng())

/** 按分数从高到低排，同分同名次；同分内保持 order 里的先后（入座顺序）。 */
export function rankScores(scores: ReadonlyMap<string, number>, order: readonly string[] = [...scores.keys()]): ScoreRow[] {
  const idx = new Map(order.map((id, i) => [id, i]))
  const rows = [...scores.entries()].map(([id, score]) => ({ id, score }))
  rows.sort((a, b) => b.score - a.score || (idx.get(a.id) ?? 1e9) - (idx.get(b.id) ?? 1e9))
  const out: ScoreRow[] = []
  rows.forEach((r, i) => {
    const rank = i > 0 && rows[i - 1].score === r.score ? out[i - 1].rank : i + 1
    out.push({ id: r.id, score: r.score, rank })
  })
  return out
}

export interface ScoreBoard {
  add(id: string, delta: number): number
  get(id: string): number
  rows(): ScoreRow[]
}

export function createScoreBoard(ids: readonly string[]): ScoreBoard {
  const m = new Map(ids.map(id => [id, 0]))
  return {
    add(id, delta) {
      const v = (m.get(id) ?? 0) + delta
      m.set(id, v)
      return v
    },
    get: id => m.get(id) ?? 0,
    rows: () => rankScores(m, ids),
  }
}

/** NPC 手感：反应（秒）与准度（0 = 乱扔，1 = 神手）。 */
export interface BotSkill {
  readonly react: number
  readonly aim: number
}

/** 抽一个游客的手感：多数普通，少数好手 / 手潮。 */
export function pickSkill(rng: () => number): BotSkill {
  const r = rng()
  const aim = r < 0.15 ? between(rng, 0.25, 0.45) : r > 0.85 ? between(rng, 0.8, 0.92) : between(rng, 0.5, 0.75)
  return { react: between(rng, 0.25, 0.7), aim }
}

/** 名次奖券：第 1 名 5 张、第 2 名 3 张、第 3 名 2 张，其余 1 张；单人局只给 1 张（防刷）。 */
export function rewardFor(rank: number, n: number): number {
  if (n <= 1) return 1
  return rank === 1 ? 5 : rank === 2 ? 3 : rank === 3 ? 2 : 1
}

/** 游客昵称池（NPC 补位用，按 id 取，同一游客一局内名字不变）。 */
export const MLD_NPC_NAMES = ['阿桂', '小漓', '阿秀', '老表', '阿峰', '小榕', '阿梅', '阿山', '阿妹', '小象', '阿伏', '小叠'] as const

/** 按 id 取名；给了 used 就顺延到第一个没被占的名字（池用尽才重名）。 */
export function npcName(id: number, used?: ReadonlySet<string>): string {
  const n = MLD_NPC_NAMES.length
  const at = ((id % n) + n) % n
  for (let k = 0; k < n; k++) {
    const name = MLD_NPC_NAMES[(at + k) % n]
    if (!used?.has(name)) return name
  }
  return MLD_NPC_NAMES[at]
}
