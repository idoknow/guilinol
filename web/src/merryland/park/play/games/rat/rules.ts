/**
 * IDOK-644 V1 打竹鼠（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 梦幻世界摊位街：摊前地上一人一块 3×3 洞板，竹鼠从洞里冒头，走到那个洞上按 F 敲。
 * - 公平：同一局所有洞板的冒头序列相同（同种子），各敲各的，谁手快谁分高。
 * - 计分：普通竹鼠 1 分，金竹鼠 3 分；敲空锤子僵 missS 秒。
 * - 节奏：越到后面冒得越快、缩得越快。
 * - NPC：每只竹鼠冒头时按手感掷一次敲不敲得到；走一格多花 moveS（宿主按 goal 把人领到洞上）。
 * - 同 seed + 同输入序列 → 同结果。
 */
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

export const RAT = {
  /** 开局先等多久冒第一只。 */
  leadS: 2,
  /** 一局多长。 */
  playS: 45,
  /** 洞板边长（3 × 3）。 */
  side: 3,
  /** 冒头停留（秒）：开局 → 收尾线性收紧到 ×(1 − 0.35)。 */
  upS: [0.85, 1.35] as const,
  /** 两只之间隔（秒）：同样越来越密。 */
  gapS: [0.45, 0.9] as const,
  rush: 0.35,
  goldP: 0.12,
  gold: 3,
  /** 敲空僵直。 */
  missS: 0.35,
  /** NPC：命中率 = hit[0] + hit[1] × 准度；走一格多花几秒。 */
  bot: { hit: [0.45, 0.45] as const, moveS: 0.28 },
} as const

export const RAT_ROOM: RoomRules = { min: 1, max: 4, spectators: 10, lobbyS: 8, countdownS: 3, resultS: 6, npcFill: 3, lateJoin: false }

export const HOLES = RAT.side * RAT.side
/** 洞号 → 行列（行 0 = 离人最远）。 */
export const holeRC = (h: number): [number, number] => [Math.floor(h / RAT.side), h % RAT.side]
export const holeOf = (r: number, c: number) => r * RAT.side + c

export interface Pop {
  readonly t: number
  readonly hole: number
  readonly up: number
  readonly gold: boolean
}

/** 整局冒头序列（种子决定）；同一时刻不在同一个洞冒两只。 */
export function popPlan(seed: number): Pop[] {
  const R = RAT
  const rng = mulberry32(seed ^ 0x5eed)
  const end = R.leadS + R.playS
  const out: Pop[] = []
  let t = R.leadS
  while (t < end - 0.6) {
    const k = 1 - R.rush * ((t - R.leadS) / R.playS)
    const up = Math.min(end - t, between(rng, R.upS[0], R.upS[1]) * k)
    const busy = new Set(out.filter(p => p.t + p.up > t).map(p => p.hole))
    let hole = Math.floor(rng() * HOLES)
    for (let i = 0; i < HOLES && busy.has(hole); i++) hole = (hole + 1) % HOLES
    out.push({ t, hole, up, gold: rng() < R.goldP })
    t += between(rng, R.gapS[0], R.gapS[1]) * k
  }
  return out
}

export type RatPhase = 'lead' | 'play' | 'done'

/** aim：站到哪个洞上（宿主按位置算，−1 = 不在洞上）；hit：敲。 */
export type RatInput = { readonly kind: 'aim'; readonly hole: number } | { readonly kind: 'hit' }

export type RatFx =
  | { readonly kind: 'hit'; readonly id: string; readonly pop: number; readonly hole: number; readonly gold: boolean }
  | { readonly kind: 'miss'; readonly id: string; readonly hole: number }

/** 某人洞板上此刻露头的竹鼠；k = 冒头进度 0..1..0（升起 / 停留 / 缩回）。 */
export interface RatUp {
  readonly pop: number
  readonly hole: number
  readonly gold: boolean
  readonly k: number
}

export interface RatGame extends Minigame<RatInput, RatFx> {
  readonly phase: RatPhase
  readonly clock: number
  phaseLeft(): number
  /** 第几块洞板（入座顺序）。 */
  board(id: string): number
  cursor(id: string): number
  /** 该往哪个洞走（NPC = 下一只要敲的；人 = 当前站的）。 */
  goal(id: string): number
  /** 僵直剩余秒（敲空后）。 */
  stun(id: string): number
  ups(id: string): RatUp[]
  hits(id: string): number
}

export interface RatOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
}

interface Bot {
  readonly skill: BotSkill
  /** 已掷过的冒头；排好的敲（时刻 → 冒头号）。 */
  next: number
  due: { at: number; pop: number }[]
}

/** 冒头进度：前 0.15 s 升、后 0.15 s 缩。 */
const rise = (age: number, up: number) => Math.max(0, Math.min(1, age / 0.15, (up - age) / 0.15))

export function createRat(o: RatOptions): RatGame {
  const R = RAT
  const ids = [...o.ids]
  const rng = mulberry32(o.seed)
  const plan = popPlan(o.seed)
  const board = createScoreBoard(ids)
  const cur = new Map(ids.map(id => [id, holeOf(1, 1)]))
  const stunUntil = new Map(ids.map(id => [id, 0]))
  const whacked = new Map(ids.map(id => [id, new Set<number>()]))
  const dropped = new Set<string>()
  const bots = new Map<string, Bot>()
  for (const id of ids) if (o.bots.has(id)) bots.set(id, { skill: pickSkill(rng), next: 0, due: [] })
  let clock = 0
  let phase: RatPhase = 'lead'
  let round = 0
  const ev: MinigameEvent<RatFx>[] = []
  const end = R.leadS + R.playS
  const live = (id: string, i: number) => {
    const p = plan[i]
    return clock >= p.t && clock < p.t + p.up && !whacked.get(id)!.has(i)
  }
  const whack = (id: string) => {
    if (phase !== 'play' || dropped.has(id) || !cur.has(id)) return false
    if (clock < stunUntil.get(id)!) return false
    const h = cur.get(id)!
    if (h < 0) return false
    for (let i = 0; i < plan.length; i++) {
      const p = plan[i]
      if (p.t > clock) break
      if (p.hole !== h || !live(id, i)) continue
      whacked.get(id)!.add(i)
      const pts = p.gold ? R.gold : 1
      ev.push({ type: 'score', id, delta: pts, total: board.add(id, pts) })
      ev.push({ type: 'fx', fx: { kind: 'hit', id, pop: i, hole: h, gold: p.gold } })
      return true
    }
    stunUntil.set(id, clock + R.missS)
    ev.push({ type: 'fx', fx: { kind: 'miss', id, hole: h } })
    return true
  }
  const stepBots = () => {
    for (const [id, b] of bots) {
      if (dropped.has(id)) continue
      while (b.next < plan.length && plan[b.next].t <= clock) {
        const i = b.next++
        const p = plan[i]
        const [r0, c0] = holeRC(Math.max(0, b.due.length ? plan[b.due[b.due.length - 1].pop].hole : cur.get(id)!))
        const [r1, c1] = holeRC(p.hole)
        const at = p.t + b.skill.react * between(rng, 0.8, 1.25) + (Math.abs(r1 - r0) + Math.abs(c1 - c0)) * R.bot.moveS
        if (rng() < R.bot.hit[0] + R.bot.hit[1] * b.skill.aim && at < p.t + p.up) b.due.push({ at, pop: i })
      }
      b.due = b.due.filter(d => {
        if (d.at > clock) return true
        if (live(id, d.pop) && clock >= stunUntil.get(id)!) {
          cur.set(id, plan[d.pop].hole)
          whack(id)
        }
        return false
      })
    }
  }
  return {
    players: ids,
    get round() {
      return round
    },
    rounds: 1,
    get done() {
      return phase === 'done'
    },
    get phase() {
      return phase
    },
    get clock() {
      return clock
    },
    phaseLeft: () => (phase === 'lead' ? R.leadS - clock : phase === 'play' ? end - clock : 0),
    board: id => ids.indexOf(id),
    cursor: id => cur.get(id) ?? -1,
    goal(id) {
      const b = bots.get(id)
      const d = b?.due.find(x => live(id, x.pop))
      return d ? plan[d.pop].hole : (cur.get(id) ?? -1)
    },
    stun: id => Math.max(0, (stunUntil.get(id) ?? 0) - clock),
    ups(id) {
      if (!whacked.has(id) || phase === 'done') return []
      const out: RatUp[] = []
      for (let i = 0; i < plan.length; i++) {
        const p = plan[i]
        if (p.t > clock) break
        if (live(id, i)) out.push({ pop: i, hole: p.hole, gold: p.gold, k: rise(clock - p.t, p.up) })
      }
      return out
    },
    hits: id => whacked.get(id)?.size ?? 0,
    step(dt) {
      if (phase === 'done') return ev.splice(0)
      clock += Math.max(0, dt)
      if (phase === 'lead' && clock >= R.leadS) {
        phase = 'play'
        round = 1
        ev.push({ type: 'round', round: 1, rounds: 1 })
      }
      if (phase === 'play') stepBots()
      if (phase === 'play' && (clock >= end || ids.every(id => dropped.has(id)))) {
        phase = 'done'
        ev.push({ type: 'done', rows: board.rows() })
      }
      return ev.splice(0)
    },
    input(id, input) {
      if (phase !== 'play' || dropped.has(id) || !cur.has(id) || bots.has(id)) return false
      if (input.kind === 'hit') return whack(id)
      if (!Number.isInteger(input.hole) || input.hole < -1 || input.hole >= HOLES) return false
      cur.set(id, input.hole)
      return true
    },
    drop(id) {
      dropped.add(id)
    },
    scores: () => board.rows(),
  }
}

// ── 摊位几何（世界 xz）──

type XZ = readonly [number, number]

/** 摊位：柜台中心 c，n = 人面朝摊里（背对园路）；洞板沿 t = (n.z, −n.x) 一字排开铺在摊前地上。 */
export interface RatSite {
  readonly id: 'game.rat'
  readonly name: string
  readonly c: XZ
  readonly n: XZ
  /** 洞距 / 板距（板心到板心）。 */
  readonly hole: number
  readonly pitch: number
  readonly joinR: number
}

export const ratT = (s: RatSite): XZ => [s.n[1], -s.n[0]]

/** 第 k 块板中心。 */
export function boardAt(s: RatSite, k: number): { x: number; z: number } {
  const [tx, tz] = ratT(s)
  const o = (k - 1.5) * s.pitch
  return { x: s.c[0] + tx * o, z: s.c[1] + tz * o }
}

/** 第 k 块板第 h 个洞（行 0 靠摊、行 2 靠路；列 0 在 t 负向）。 */
export function holeAt(s: RatSite, k: number, h: number): { x: number; z: number } {
  const b = boardAt(s, k)
  const [r, c] = holeRC(h)
  const [tx, tz] = ratT(s)
  const a = (1 - r) * s.hole
  const l = (c - 1) * s.hole
  return { x: b.x + s.n[0] * a + tx * l, z: b.z + s.n[1] * a + tz * l }
}

/** 站在 (x, z) 踩着第 k 块板哪个洞（离洞心 ≤ 0.42 × 洞距）；不在洞上 −1。 */
export function holeUnder(s: RatSite, k: number, x: number, z: number): number {
  const b = boardAt(s, k)
  const [tx, tz] = ratT(s)
  const dx = x - b.x
  const dz = z - b.z
  const r = Math.round(1 - (dx * s.n[0] + dz * s.n[1]) / s.hole) || 0
  const c = Math.round((dx * tx + dz * tz) / s.hole + 1) || 0
  if (r < 0 || r > 2 || c < 0 || c > 2) return -1
  const h = holeOf(r, c)
  const p = holeAt(s, k, h)
  return Math.hypot(x - p.x, z - p.z) <= s.hole * 0.42 ? h : -1
}

/** 摊前大厅站位：第 i 位（板前 1.6 m）。 */
export function ratFront(s: RatSite, k: number): { x: number; z: number; face: number } {
  const b = boardAt(s, k)
  const d = s.hole * 1.5 + 0.9
  return { x: b.x - s.n[0] * d, z: b.z - s.n[1] * d, face: Math.atan2(s.n[0], s.n[1]) }
}

export const nearRatStall = (s: RatSite, x: number, z: number, margin = 0) => {
  const [tx, tz] = ratT(s)
  const dx = x - s.c[0]
  const dz = z - s.c[1]
  return Math.abs(dx * tx + dz * tz) <= s.pitch * 2 + margin && Math.abs(dx * s.n[0] + dz * s.n[1] + 0.5) <= s.joinR + margin
}
