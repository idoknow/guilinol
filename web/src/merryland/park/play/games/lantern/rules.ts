/**
 * IDOK-644 V1 放河灯（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 曼陀罗湖北岸石埠：放灯窗口里走到石埠按 F 放灯（每人一盏，签上一句愿望）→ 河灯顺岸往北漂 →
 * 沿岸跟着走，别人的灯漂到身边（≤ likeR）按 F 点赞，每盏灯每人赞一次。
 *
 * - 计分：收到一个赞 +1，赞别人一盏 +1；没放灯也能赞。
 * - 结束：全部河灯漂过岸边段（likeTo），或到 maxS。之后灯继续往湖心漂（场景件管，不计分）。
 * - NPC：放灯时刻按种子抽，宿主报走到石埠几秒；放完跟着自己的灯沿岸走（模型位置 = 岸线上对应点），
 *   别人的灯进 likeR 时按手感掷一次决定赞不赞，隔一会儿才点。
 * - 同 seed + 同输入序列 → 同结果。
 */
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

type XZ = readonly [number, number]

export const LANTERN = {
  /** 开局先等多久才能放灯。 */
  leadS: 1.5,
  /** 放灯窗口。 */
  floatS: 12,
  /** 整局上限。 */
  maxS: 60,
  /** 漂速（米 / 秒），每盏按种子取。 */
  speed: [0.5, 0.62] as const,
  /** 石埠多近能放灯。 */
  floatR: 2.2,
  /** 灯离人多近能点赞。 */
  likeR: 5,
  /** NPC：放灯前犹豫秒数、赞的概率 = like[0] + like[1] × 准度、点赞前停顿。 */
  bot: { wait: [0.6, 6] as const, like: [0.3, 0.5] as const, delay: [0.4, 1.6] as const, travelS: 2.5 },
} as const

export const LANTERN_ROOM: RoomRules = { min: 1, max: 8, spectators: 12, lobbyS: 8, countdownS: 3, resultS: 6, npcFill: 5, lateJoin: false }

/** 愿望签（≤ 4 字，HUD 一行放得下）。 */
export const WISHES: readonly string[] = ['岁岁平安', '家和人安', '学业有成', '心想事成', '万事顺遂', '身体康健', '花好月圆', '年年有余', '前程似锦', '好运连连', '阖家团圆', '笑口常开']

/** 河灯水路与岸线（世界 xz）。 */
export interface LanternCourse {
  /** 石埠顶中心（岸上，放灯站位）。 */
  readonly steps: XZ
  /** 石埠朝水的单位向量。 */
  readonly n: XZ
  /** 水路折线：0 = 石埠前下水点 → 顺岸北漂 → 湖心。 */
  readonly drift: readonly XZ[]
  /** 水路前 likeTo 段贴岸（能点赞）；之后离岸。 */
  readonly likeTo: number
  /** 岸线（可走地面，与水路前 likeTo 段一一对应）。 */
  readonly bank: readonly XZ[]
}

const segLen = (p: readonly XZ[], i: number) => Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1])

export function pathLen(p: readonly XZ[], upTo = p.length - 1): number {
  let L = 0
  for (let i = 0; i < Math.min(upTo, p.length - 1); i++) L += segLen(p, i)
  return L
}

/** 折线上弧长 s 处的点与切向（s 夹在两端）。 */
export function pathAt(p: readonly XZ[], s: number): { x: number; z: number; hx: number; hz: number } {
  let left = Math.max(0, s)
  for (let i = 0; i < p.length - 1; i++) {
    const L = segLen(p, i)
    if (left <= L || i === p.length - 2) {
      const t = L > 0 ? Math.min(1, left / L) : 0
      const hx = L > 0 ? (p[i + 1][0] - p[i][0]) / L : 0
      const hz = L > 0 ? (p[i + 1][1] - p[i][1]) / L : 1
      return { x: p[i][0] + (p[i + 1][0] - p[i][0]) * t, z: p[i][1] + (p[i + 1][1] - p[i][1]) * t, hx, hz }
    }
    left -= L
  }
  return { x: p[0][0], z: p[0][1], hx: 0, hz: 1 }
}

/** 贴岸段长度（米）。 */
export const likeLen = (c: LanternCourse) => pathLen(c.drift, c.likeTo)

/** 灯漂到 s 时，岸上对着它的点（按贴岸段比例映到岸线；离岸后停在岸线末端）。 */
export function bankAt(c: LanternCourse, s: number): { x: number; z: number } {
  const k = Math.max(0, Math.min(1, s / likeLen(c)))
  const p = pathAt(c.bank, k * pathLen(c.bank))
  return { x: p.x, z: p.z }
}

export interface Spot {
  readonly x: number
  readonly z: number
  /** 朝向（atan2(dx, dz)）。 */
  readonly face: number
}

/** 沿岸方向（石埠处，指向北漂方向）。 */
const along = (c: LanternCourse): XZ => {
  const p = pathAt(c.bank, 0)
  return [p.hx, p.hz]
}

/** 石埠上第 k 个放灯站位（沿岸左右错开），面朝水。 */
export function stepsSpot(c: LanternCourse, k: number): Spot {
  const [tx, tz] = along(c)
  const off = (((k % 3) - 1) * 0.7)
  return { x: c.steps[0] + tx * off, z: c.steps[1] + tz * off, face: Math.atan2(c.n[0], c.n[1]) }
}

/** 大厅站位：石埠后一排，面朝水。 */
export function homeSpot(c: LanternCourse, i: number, n: number): Spot {
  const [tx, tz] = along(c)
  const off = (i - (Math.max(1, n) - 1) / 2) * 0.9
  return { x: c.steps[0] - c.n[0] * 1.9 + tx * off, z: c.steps[1] - c.n[1] * 1.9 + tz * off, face: Math.atan2(c.n[0], c.n[1]) }
}

/** 点到折线的最近距离。 */
export function polyDist(p: readonly XZ[], x: number, z: number): number {
  let best = Infinity
  for (let i = 0; i < p.length - 1; i++) {
    const [ax, az] = p[i]
    const dx = p[i + 1][0] - ax
    const dz = p[i + 1][1] - az
    const L2 = dx * dx + dz * dz || 1
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2))
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}

/** 入座：石埠周围；在座：沿岸带里（跟灯走不算离座）。 */
export const nearSteps = (c: LanternCourse, x: number, z: number, r: number = LANTERN.floatR) => Math.hypot(x - c.steps[0], z - c.steps[1]) <= r
export const onBank = (c: LanternCourse, x: number, z: number, margin = 0) => polyDist(c.bank, x, z) <= 4.5 + margin

// ── 一局 ──

export type LanternPhase = 'lead' | 'float' | 'drift' | 'done'

export type LanternFx =
  | { readonly kind: 'float'; readonly id: string; readonly idx: number; readonly wish: string }
  | { readonly kind: 'like'; readonly from: string; readonly idx: number; readonly n: number }

export interface Lantern {
  readonly owner: string
  readonly wish: string
  /** 放灯时刻（局内钟）。 */
  readonly t0: number
  readonly v: number
  readonly likes: ReadonlySet<string>
}

export type LanternTarget =
  | { readonly kind: 'float'; readonly wish: string }
  | { readonly kind: 'like'; readonly idx: number; readonly owner: string; readonly wish: string }

export interface LanternGame extends Minigame<{ readonly x: number; readonly z: number }, LanternFx> {
  readonly phase: LanternPhase
  readonly clock: number
  /** 本局放下的灯（下标 = 放灯先后）。 */
  lanterns(): readonly Lantern[]
  /** 第 i 盏灯漂到的弧长 / 位置。 */
  sOf(i: number): number
  at(i: number): { x: number; z: number; hx: number; hz: number }
  /** 某人的愿望签（开局按种子抽）。 */
  wish(id: string): string
  /** 某人那盏灯的下标；没放 −1。 */
  mine(id: string): number
  /** NPC 该往石埠走了（还没放）。 */
  going(id: string): boolean
  /** 站在 (x, z) 按 F 会做什么。 */
  target(id: string, x: number, z: number): LanternTarget | null
  given(id: string): number
  received(id: string): number
  phaseLeft(): number
}

export interface LanternOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
  readonly course: LanternCourse
  /** NPC 从现在位置走到石埠几秒（宿主按实际位置算）。 */
  readonly travelS?: (id: string) => number
}

interface Bot {
  readonly skill: BotSkill
  /** 起身去放灯的时刻 / 放灯时刻。 */
  goAt: number
  floatAt: number
  /** 已掷过的灯；排了队的赞（灯下标 → 时刻）。 */
  seen: Set<number>
  due: Map<number, number>
}

export function createLantern(o: LanternOptions): LanternGame {
  const R = LANTERN
  const c = o.course
  const ids = [...o.ids]
  const rng = mulberry32(o.seed)
  const LL = likeLen(c)
  const board = createScoreBoard(ids)
  const deck = WISHES.map((_, i) => i)
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  const wishes = new Map(ids.map((id, i) => [id, WISHES[deck[i % deck.length]]]))
  const bots = new Map<string, Bot>()
  for (const id of ids) {
    if (!o.bots.has(id)) continue
    const goAt = R.leadS + between(rng, R.bot.wait[0], R.bot.wait[1])
    bots.set(id, { skill: pickSkill(rng), goAt, floatAt: Infinity, seen: new Set(), due: new Map() })
  }
  const travel = o.travelS ?? (() => R.bot.travelS)
  const out = new Set<string>()
  const lamps: { owner: string; wish: string; t0: number; v: number; likes: Set<string> }[] = []
  const given = new Map<string, number>(ids.map(id => [id, 0]))
  const recv = new Map<string, number>(ids.map(id => [id, 0]))
  const pending: MinigameEvent<LanternFx>[] = []
  let phase: LanternPhase = 'lead'
  let clock = 0
  let done = false

  const sOf = (i: number) => Math.max(0, (clock - lamps[i].t0) * lamps[i].v)
  const at = (i: number) => pathAt(c.drift, sOf(i))
  const mine = (id: string) => lamps.findIndex(l => l.owner === id)

  const float = (id: string) => {
    const idx = lamps.length
    const wish = wishes.get(id) ?? WISHES[0]
    lamps.push({ owner: id, wish, t0: clock, v: between(rng, R.speed[0], R.speed[1]), likes: new Set() })
    pending.push({ type: 'fx', fx: { kind: 'float', id, idx, wish } })
  }

  const like = (from: string, idx: number) => {
    const l = lamps[idx]
    l.likes.add(from)
    given.set(from, (given.get(from) ?? 0) + 1)
    recv.set(l.owner, (recv.get(l.owner) ?? 0) + 1)
    pending.push({ type: 'score', id: from, delta: 1, total: board.add(from, 1) })
    if (!out.has(l.owner)) pending.push({ type: 'score', id: l.owner, delta: 1, total: board.add(l.owner, 1) })
    pending.push({ type: 'fx', fx: { kind: 'like', from, idx, n: l.likes.size } })
  }

  /** 站在 (x, z) 够得着、还没赞过的最近一盏别人的灯。 */
  const likeable = (id: string, x: number, z: number) => {
    let best = -1
    let bd: number = R.likeR
    lamps.forEach((l, i) => {
      if (l.owner === id || l.likes.has(id)) return
      const p = at(i)
      const d = Math.hypot(x - p.x, z - p.z)
      if (d <= bd) {
        bd = d
        best = i
      }
    })
    return best
  }

  /** NPC 的模型位置：放完灯跟着自己的灯，没放在大厅 / 石埠。 */
  const botPos = (id: string): { x: number; z: number } => {
    const m = mine(id)
    if (m >= 0) return bankAt(c, sOf(m) - 1)
    return { x: c.steps[0] - c.n[0] * 1.9, z: c.steps[1] - c.n[1] * 1.9 }
  }

  const canFloat = (id: string) => (phase === 'float' || phase === 'lead') && mine(id) < 0 && !out.has(id)

  return {
    players: ids,
    get round() {
      return phase === 'lead' ? 0 : 1
    },
    rounds: 1,
    get done() {
      return done
    },
    get phase() {
      return phase
    },
    get clock() {
      return clock
    },
    step(dt) {
      if (done) return []
      clock += dt
      if (phase === 'lead' && clock >= R.leadS) {
        phase = 'float'
        pending.push({ type: 'round', round: 1, rounds: 1 })
      }
      if (phase === 'float' || phase === 'drift') {
        for (const [id, b] of bots) {
          if (out.has(id)) continue
          if (phase === 'float' && mine(id) < 0) {
            if (b.floatAt === Infinity && clock >= b.goAt) b.floatAt = b.goAt + Math.max(0.4, travel(id))
            if (clock >= b.floatAt) float(id)
          }
          const p = botPos(id)
          lamps.forEach((l, i) => {
            if (l.owner === id || b.seen.has(i)) return
            const q = at(i)
            if (Math.hypot(p.x - q.x, p.z - q.z) > R.likeR) return
            b.seen.add(i)
            if (rng() < R.bot.like[0] + R.bot.like[1] * b.skill.aim) b.due.set(i, clock + between(rng, R.bot.delay[0], R.bot.delay[1]) + b.skill.react)
          })
          for (const [i, t] of b.due) {
            if (clock < t) continue
            b.due.delete(i)
            if (!lamps[i].likes.has(id)) like(id, i)
          }
        }
        const allFloated = ids.every(id => out.has(id) || mine(id) >= 0)
        if (phase === 'float' && (allFloated || clock >= R.leadS + R.floatS)) phase = 'drift'
        if (phase === 'drift') {
          const passed = lamps.every((_, i) => sOf(i) >= LL)
          if (passed || clock >= R.maxS) {
            phase = 'done'
            done = true
            pending.push({ type: 'done', rows: board.rows() })
          }
        }
      }
      return pending.splice(0)
    },
    input(id, p) {
      if (done || bots.has(id) || out.has(id) || !ids.includes(id)) return false
      if (canFloat(id) && phase === 'float' && nearSteps(c, p.x, p.z)) {
        float(id)
        return true
      }
      if (phase !== 'float' && phase !== 'drift') return false
      const i = likeable(id, p.x, p.z)
      if (i < 0) return false
      like(id, i)
      return true
    },
    drop(id) {
      out.add(id)
    },
    scores: () => board.rows(),
    lanterns: () => lamps,
    sOf,
    at,
    wish: id => wishes.get(id) ?? '',
    mine,
    going(id) {
      const b = bots.get(id)
      return !!b && phase === 'float' && mine(id) < 0 && clock >= b.goAt
    },
    target(id, x, z) {
      if (done || out.has(id)) return null
      if (phase === 'float' && mine(id) < 0 && nearSteps(c, x, z)) return { kind: 'float', wish: wishes.get(id) ?? '' }
      if (phase !== 'float' && phase !== 'drift') return null
      const i = likeable(id, x, z)
      return i < 0 ? null : { kind: 'like', idx: i, owner: lamps[i].owner, wish: lamps[i].wish }
    },
    given: id => given.get(id) ?? 0,
    received: id => recv.get(id) ?? 0,
    phaseLeft() {
      if (done) return 0
      if (phase === 'lead') return R.leadS - clock
      if (phase === 'float') return Math.max(0, R.leadS + R.floatS - clock)
      return Math.max(0, R.maxS - clock)
    },
  }
}
