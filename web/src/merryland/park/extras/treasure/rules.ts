/**
 * IDOK-644 V1 海盗寻宝规则（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测 rules.test.mjs）。
 *
 * 对抗局：2–6 人同场，13 个沙堆里同时埋着 3–4 箱真宝，大家拿同一张线索卷轴，谁先挖开算谁的。
 * - 挖：站在沙堆旁按 F，0.9 s 挖开（NPC 手慢些）；有宝 +1 箱，没宝翻出杂物（可能是会跑的小螃蟹，彩蛋）。
 * - 挖走一箱，船长就在别的沙堆另埋一箱（卷轴添一条新线索）；挖开的坑过一会儿被沙填平，还能再埋。
 * - 热度：离最近的未挖真宝越近越烫（凉 / 温 / 热 / 烫），卷轴上的印跟着变。
 * - NPC：开局先看卷轴，再按手感挑沙堆（准的直奔线索点，手潮的乱挖），步行过去再挖；全程走，不瞬移。
 * - 限时 75 s，按箱数排名（同分同名次，minigame.rankScores）。
 */
import { between, mulberry32, pickSkill, rankScores, type BotSkill } from '../../play/minigame.ts'
import type { RoomRules, ResultRow } from '../../play/session-room.ts'
import { DIG_REACH, MOUNDS, type XZ } from './sites.ts'

export const HUNT = {
  durationS: 75,
  digS: 0.9,
  /** NPC 手慢：挖一堆要这么多倍。 */
  npcDig: 1.6,
  /** NPC 开局看卷轴（秒）。 */
  npcRead: [2.5, 4.5] as const,
  /** NPC 挖完一堆再想一会儿（秒，另加手感反应）。 */
  npcThink: [2.2, 4.0] as const,
  /** NPC 步速（m/s，比玩家慢走稍快、比跑慢得多）。 */
  npcSpeed: [1.4, 1.9] as const,
  /** 挖开的坑多久被沙填平（秒）。 */
  refillS: 14,
  /** 卷轴上挖走的线索留几秒（划掉 + 谁挖的）。 */
  clueKeepS: 3,
  /** NPC 站到沙堆边多近开挖。 */
  npcStand: 0.85,
  /** 一局里出「螃蟹箱」的概率。 */
  crabChance: 0.4,
} as const

/** 线索卷轴开合（秒）：进结算卷起、下一局开局展开（index.ts 每帧推进，scroll.ts 只改 transform）。 */
export const SCROLL_ROLL_S = 0.45

/**
 * 卷轴卷开程度（0 卷起 … 1 展开）：open 时往展开推，否则往卷起推，匀速 SCROLL_ROLL_S 走完，不一帧跳。
 * 缓动交给界面（scroll.ts），这里只管进度。
 */
export function rollScroll(k: number, open: boolean, dt: number): number {
  return Math.min(1, Math.max(0, k + ((open ? 1 : -1) * Math.max(0, dt)) / SCROLL_ROLL_S))
}

/** 卷轴该不该展开：局在进行（没收局）且本机在场。 */
export const scrollOpen = (g: Pick<TreasureHunt, 'done'> | null, playing: boolean, near: boolean): boolean => !!g && playing && !g.done && near

/** 热度印：只在局进行中、本机在座时按离最近未挖真宝的距离显示；结算 / 观战 / 没开局 = null（印收起，不再显示「凉」）。 */
export function sealHeat(g: Pick<TreasureHunt, 'done' | 'heat'> | null, playing: boolean, sitting: boolean, x: number, z: number): 0 | 1 | 2 | 3 | null {
  return g && playing && sitting && !g.done ? g.heat(x, z) : null
}

export const HUNT_ROOM: RoomRules = { min: 2, max: 6, spectators: 10, lobbyS: 8, countdownS: 3, resultS: 7, npcFill: 4, lateJoin: false }

/** 真宝箱数：2–3 人 3 箱，4–6 人 4 箱。 */
export const goldCount = (n: number) => (n >= 4 ? 4 : 3)

export type MoundWhat = 'gold' | 'crab' | 'junk'
export type MoundState = 'sand' | 'dig' | 'open'

export interface MoundRt {
  readonly i: number
  readonly at: XZ
  what: MoundWhat
  state: MoundState
  /** 正在挖 / 挖开的人。 */
  by: string | null
  /** 挖的进度（秒）/ 开了多久（秒）。 */
  t: number
  /** 杂物名（junk / crab）。 */
  junk: string
}

export interface Bot {
  readonly id: string
  x: number
  z: number
  /** 面朝（世界向量）。 */
  fx: number
  fz: number
  mode: 'think' | 'walk' | 'dig' | 'cheer'
  target: number
  wait: number
  readonly speed: number
  readonly skill: BotSkill
}

export type HuntFx =
  | { readonly kind: 'dig'; readonly id: string; readonly i: number }
  | { readonly kind: 'open'; readonly id: string; readonly i: number; readonly what: MoundWhat; readonly junk: string }

export type HuntEvent = { readonly type: 'fx'; readonly fx: HuntFx } | { readonly type: 'done'; readonly rows: readonly ResultRow[] }

export interface HuntOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
  /** NPC 开局位置（画面上此刻在哪，借来时的追位镜像）。 */
  readonly start?: (id: string) => XZ | null
}

export interface TreasureHunt {
  readonly mounds: readonly MoundRt[]
  readonly bots: ReadonlyMap<string, Bot>
  readonly done: boolean
  timeLeft(): number
  /** 卷轴：真宝线索（挖开后带挖到的人）。 */
  clues(): readonly { readonly i: number; readonly clue: string; readonly by: string | null }[]
  /** 本局一共挖走几箱真宝 / 同时埋着几箱。 */
  found(): readonly [number, number]
  /** (x, z) 离最近未挖真宝的热度 0 凉 / 1 温 / 2 热 / 3 烫。 */
  heat(x: number, z: number): 0 | 1 | 2 | 3
  /** (x, z) 够得着的最近未挖沙堆（−1 = 没有）。 */
  reach(x: number, z: number): number
  /** 真人开挖（id 站在 (x, z)）；接住返回沙堆号，否则 −1。 */
  dig(id: string, x: number, z: number): number
  /** 有人离局：正在挖的沙堆放回。 */
  drop(id: string): void
  scores(): ResultRow[]
  step(dt: number): HuntEvent[]
  /** 探针：时间快进到 t 秒。 */
  skipTo(t: number): void
}

const JUNK = ['半只人字拖', '空椰子壳', '一团海草', '生锈鱼钩', '缺口瓷碗', '旧船钉', '贝壳一把', '漂流瓶（空的）'] as const

export function createTreasureHunt(o: HuntOptions): TreasureHunt {
  const rng = mulberry32(o.seed >>> 0 || 1)
  const n = o.ids.length
  const k = goldCount(n)
  // 洗牌：前 k 个埋真宝；剩下的里按概率埋一只螃蟹箱。
  const order = MOUNDS.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  const gold = new Set(order.slice(0, k))
  const crab = rng() < HUNT.crabChance ? order[k]! : -1
  const mounds: MoundRt[] = MOUNDS.map((m, i) => ({
    i,
    at: m.at,
    what: gold.has(i) ? 'gold' : i === crab ? 'crab' : 'junk',
    state: 'sand',
    by: null,
    t: 0,
    junk: i === crab ? '会跑的小螃蟹' : JUNK[Math.floor(rng() * JUNK.length)]!,
  }))
  /** 卷轴顺序：埋下的先后。 */
  const buried: number[] = order.slice(0, k)
  let dug = 0
  const score = new Map(o.ids.map(id => [id, 0]))
  const bots = new Map<string, Bot>()
  for (const id of o.ids) {
    if (!o.bots.has(id)) continue
    const s = o.start?.(id) ?? ([56, 12.4] as XZ)
    bots.set(id, {
      id,
      x: s[0],
      z: s[1],
      fx: -1,
      fz: 0,
      mode: 'think',
      target: -1,
      wait: between(rng, HUNT.npcRead[0], HUNT.npcRead[1]),
      speed: between(rng, HUNT.npcSpeed[0], HUNT.npcSpeed[1]),
      skill: pickSkill(rng),
    })
  }
  let t = 0
  let done = false
  /** 挖走一箱：在别的（没在挖、不是螃蟹箱的）沙堆另埋一箱。 */
  const rebury = () => {
    const free = mounds.filter(m => m.state === 'sand' && m.what === 'junk')
    if (!free.length) return
    const m = free[Math.floor(rng() * free.length)]!
    m.what = 'gold'
    buried.push(m.i)
  }

  const start = (id: string, m: MoundRt) => {
    m.state = 'dig'
    m.by = id
    m.t = 0
  }

  const reach = (x: number, z: number) => {
    let best = -1
    let bd = DIG_REACH
    for (const m of mounds) {
      if (m.state !== 'sand') continue
      const d = Math.hypot(x - m.at[0], z - m.at[1])
      if (d <= bd) {
        bd = d
        best = m.i
      }
    }
    return best
  }

  /** NPC 挑下一个沙堆：准的按线索直奔真宝，否则挑附近随便一个。 */
  const pick = (b: Bot): number => {
    const free = mounds.filter(m => m.state === 'sand' && ![...bots.values()].some(x => x !== b && x.target === m.i))
    if (!free.length) return -1
    const golds = free.filter(m => m.what === 'gold')
    if (golds.length && rng() < b.skill.aim * 0.35) return golds[Math.floor(rng() * golds.length)]!.i
    free.sort((a, c) => Math.hypot(a.at[0] - b.x, a.at[1] - b.z) - Math.hypot(c.at[0] - b.x, c.at[1] - b.z))
    return free[Math.floor(rng() * Math.min(3, free.length))]!.i
  }

  const stepBot = (b: Bot, dt: number, out: HuntEvent[]) => {
    if (b.mode === 'cheer') return
    if (b.mode === 'think') {
      b.wait -= dt
      if (b.wait > 0) return
      b.target = pick(b)
      if (b.target < 0) {
        b.wait = 1
        return
      }
      b.mode = 'walk'
    }
    const m = mounds[b.target]!
    if (b.mode === 'walk') {
      if (m.state !== 'sand') {
        b.mode = 'think'
        b.wait = b.skill.react
        return
      }
      const dx = m.at[0] - b.x
      const dz = m.at[1] - b.z
      const d = Math.hypot(dx, dz)
      if (d > 1e-6) {
        b.fx = dx / d
        b.fz = dz / d
      }
      if (d <= HUNT.npcStand) {
        start(b.id, m)
        b.mode = 'dig'
        out.push({ type: 'fx', fx: { kind: 'dig', id: b.id, i: m.i } })
        return
      }
      const s = Math.min(d - HUNT.npcStand * 0.9, b.speed * dt)
      b.x += (dx / d) * s
      b.z += (dz / d) * s
      return
    }
    if (b.mode === 'dig' && m.by !== b.id) {
      b.mode = 'think'
      b.wait = b.skill.react
    }
  }

  const finish = (out: HuntEvent[]) => {
    if (done) return
    done = true
    for (const b of bots.values()) b.mode = 'cheer'
    out.push({ type: 'done', rows: rankScores(score, o.ids) })
  }

  const game: TreasureHunt = {
    mounds,
    bots,
    get done() {
      return done
    },
    timeLeft: () => Math.max(0, HUNT.durationS - t),
    clues: () =>
      buried
        .filter(i => {
          const m = mounds[i]!
          return m.what === 'gold' && (m.state !== 'open' || m.t < HUNT.clueKeepS || done)
        })
        .slice(-(k + 2))
        .map(i => ({ i, clue: MOUNDS[i]!.clue, by: mounds[i]!.state === 'open' ? mounds[i]!.by : null })),
    found: () => [dug, k],
    heat(x, z) {
      let d = Infinity
      for (const m of mounds) if (m.what === 'gold' && m.state !== 'open') d = Math.min(d, Math.hypot(x - m.at[0], z - m.at[1]))
      return d < 2.2 ? 3 : d < 4.5 ? 2 : d < 7.5 ? 1 : 0
    },
    reach,
    dig(id, x, z) {
      if (done || !score.has(id)) return -1
      if (mounds.some(m => m.state === 'dig' && m.by === id)) return -1
      const i = reach(x, z)
      if (i < 0) return -1
      start(id, mounds[i]!)
      return i
    },
    drop(id) {
      score.delete(id)
      bots.delete(id)
      for (const m of mounds) {
        if (m.state === 'dig' && m.by === id) {
          m.state = 'sand'
          m.by = null
          m.t = 0
        }
      }
    },
    scores: () => rankScores(score, o.ids.filter(id => score.has(id))),
    step(dt) {
      const out: HuntEvent[] = []
      if (done) {
        for (const m of mounds) if (m.state === 'open') m.t += dt
        return out
      }
      t += dt
      for (const m of mounds) {
        if (m.state === 'open') {
          m.t += dt
          if (m.t >= HUNT.refillS) {
            // 坑被沙填平：成了空沙堆，之后可能再埋宝。
            m.state = 'sand'
            m.what = 'junk'
            m.by = null
            m.t = 0
            m.junk = JUNK[Math.floor(rng() * JUNK.length)]!
          }
        } else if (m.state === 'dig') {
          m.t += dt
          const by = m.by!
          if (m.t >= HUNT.digS * (bots.has(by) ? HUNT.npcDig : 1)) {
            m.state = 'open'
            m.t = 0
            if (m.what === 'gold') {
              if (score.has(by)) score.set(by, score.get(by)! + 1)
              dug++
              rebury()
            }
            out.push({ type: 'fx', fx: { kind: 'open', id: by, i: m.i, what: m.what, junk: m.junk } })
            const b = bots.get(by)
            if (b) {
              b.mode = 'think'
              b.wait = b.skill.react + between(rng, HUNT.npcThink[0], HUNT.npcThink[1])
            }
          }
        }
      }
      for (const b of bots.values()) stepBot(b, dt, out)
      if (t >= HUNT.durationS) finish(out)
      return out
    },
    skipTo(x) {
      t = Math.max(t, x)
    },
  }
  return game
}
