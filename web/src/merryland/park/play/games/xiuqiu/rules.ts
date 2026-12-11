/**
 * IDOK-644 V1 抢绣球（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 民俗广场东侧的绣球台：彩楼上把绣球抛向场子，地上先显出落点圈。
 * 跑到落点（Shift 跑）→ 绣球落到手边那一下（最后约 0.4–0.55 秒，落点圈变亮）按 F 接住；最早按到的人得分。
 * 早按 = 扑空，0.6 秒内不能再按。一局 6 抛，越抛越快；第 6 抛（压轴）2 分。
 *
 * - 位置：真人每帧 `setPos` 喂进来；NPC 由本局给目标点（`goal`，追落点 + 手感误差），宿主把游客目标设成它，
 *   NPC 位置按 crowd.ts 的追位公式（chase.ts）推进，与画面一致。
 * - 同 seed + 同输入序列 → 同结果（联网时权威端跑本局，客户端只放 fx）。
 * - 抛物线：从彩楼顶 (rack, launchH) 到落点 (land, 0)，顶点 H、总时长 T，闭式解 g / vy。
 */
import { between, createScoreBoard, lerp, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'
import { chaseStep } from '../chase.ts'

export interface XiuqiuCourt {
  /** 场子中心。 */
  readonly at: readonly [number, number]
  /** 场子半径（出了 r + 离场余量 = 弃权）。 */
  readonly r: number
  /** 彩楼（抛球架）位置，在场边。 */
  readonly rack: readonly [number, number]
}

export const XIUQIU = {
  tosses: 6,
  /** 每抛飞行秒数：首抛 → 末抛。 */
  flight: [2.8, 2.0],
  apex: [7, 8.5],
  /** 可接窗口（落地前最后几秒）。 */
  window: [0.55, 0.4],
  launchH: 3.6,
  catchR: 1.5,
  cooldownS: 0.6,
  gapS: 1.6,
  /** 落点离场心最远。 */
  landR: 4.5,
  landMinFromRack: 2.2,
  /** NPC 步速参数（喂给 crowd 追位式：v = 1.15·pace + 0.12·误差，封顶 5 m/s）。 */
  botPace: [2.2, 3.4],
  endS: 1,
  finalPoints: 2,
  /** 离场余量：离场心超过 r + leaveM 视为离场。 */
  leaveM: 3,
} as const

export const XIUQIU_ROOM: RoomRules = { min: 3, max: 8, spectators: 12, lobbyS: 6, countdownS: 3.5, resultS: 5, npcFill: 5, lateJoin: false }

export type XiuqiuFx =
  | { readonly kind: 'toss'; readonly round: number; readonly land: readonly [number, number]; readonly flight: number }
  | { readonly kind: 'catch'; readonly round: number; readonly id: string; readonly points: number }
  | { readonly kind: 'whiff'; readonly id: string }
  | { readonly kind: 'drop'; readonly round: number }

export type XiuqiuPhase = 'gap' | 'fly' | 'end'

export interface XiuqiuGame extends Minigame<'grab', XiuqiuFx> {
  readonly phase: XiuqiuPhase
  setPos(id: string, x: number, z: number): void
  pos(id: string): { readonly x: number; readonly z: number } | null
  /** 飞行中的绣球；不在飞返回 null。 */
  ball(): { readonly x: number; readonly y: number; readonly z: number } | null
  /** 落点圈：k = 显现程度 0..1，hot = 已进可接窗口。 */
  mark(): { readonly x: number; readonly z: number; readonly k: number; readonly hot: boolean } | null
  /** 该玩家的扑空冷却剩余秒。 */
  cooldown(id: string): number
  /** 该玩家现在按 F 能不能接住（HUD 提示用）。 */
  canCatch(id: string): boolean
  /** NPC 的目标点与步速参数（宿主照此摆游客）；不是 NPC 返回 null。 */
  goal(id: string): { readonly x: number; readonly z: number; readonly pace: number } | null
}

export interface XiuqiuOptions {
  readonly seed: number
  /** 入座顺序。 */
  readonly ids: readonly string[]
  /** 其中哪些是 NPC（本局替它们跑和按）。 */
  readonly bots: ReadonlySet<string>
  readonly court: XiuqiuCourt
  /** 开局时各人的位置（NPC 用画面位置，免得开局瞬移）；缺省站候场位。 */
  readonly start?: ReadonlyMap<string, readonly [number, number]>
}

interface Toss {
  readonly from: readonly [number, number]
  readonly land: readonly [number, number]
  readonly T: number
  readonly g: number
  readonly vy: number
  readonly win: number
}

interface Bot {
  readonly skill: BotSkill
  readonly pace: number
  /** 围着落点站的偏移（不叠在一点）。 */
  readonly ox: number
  readonly oz: number
  tx: number
  tz: number
  /** 当前目标（候场位或落点旁）。 */
  gx: number
  gz: number
  grabAt: number
}

export function inCourt(court: XiuqiuCourt, x: number, z: number, margin: number = XIUQIU.leaveM): boolean {
  return Math.hypot(x - court.at[0], z - court.at[1]) <= court.r + margin
}

/** 抛物线参数：起点高 h0、顶点 H、落地 0、总时长 T。 */
export function arc(h0: number, H: number, T: number): { g: number; vy: number } {
  const s = Math.sqrt(2 * (H - h0)) + Math.sqrt(2 * H)
  const g = (s / T) ** 2
  return { g, vy: Math.sqrt(2 * g * (H - h0)) }
}

/** 第 i 个座位的候场位：场子里离彩楼远的半圈上排开。 */
export function homeSpot(court: XiuqiuCourt, i: number, n: number): [number, number] {
  const back = Math.atan2(court.rack[0] - court.at[0], court.rack[1] - court.at[1]) + Math.PI
  const span = Math.PI * 1.1
  const a = back + (n <= 1 ? 0 : (i / (n - 1) - 0.5) * span)
  const r = court.r * 0.62
  return [court.at[0] + Math.sin(a) * r, court.at[1] + Math.cos(a) * r]
}

export function createXiuqiu(o: XiuqiuOptions): XiuqiuGame {
  const C = XIUQIU
  const court = o.court
  const ids = [...o.ids]
  const rng = mulberry32(o.seed)
  const board = createScoreBoard(ids)
  const pos = new Map<string, { x: number; z: number }>()
  ids.forEach((id, i) => {
    const h = o.start?.get(id) ?? homeSpot(court, i, ids.length)
    pos.set(id, { x: h[0], z: h[1] })
  })
  const bots = new Map<string, Bot>()
  ids.forEach((id, i) => {
    if (!o.bots.has(id)) return
    const a = (i / ids.length) * Math.PI * 2 + rng() * 0.6
    const rr = between(rng, 0.45, 0.85)
    const h = homeSpot(court, i, ids.length)
    bots.set(id, { skill: pickSkill(rng), pace: between(rng, C.botPace[0], C.botPace[1]), ox: Math.sin(a) * rr, oz: Math.cos(a) * rr, tx: 0, tz: 0, gx: h[0], gz: h[1], grabAt: Infinity })
  })
  const cd = new Map<string, number>()
  const out = new Set<string>()
  const pending: MinigameEvent<XiuqiuFx>[] = []
  let phase: XiuqiuPhase = 'gap'
  let t = 0
  let round = 0
  let done = false
  let toss: Toss | null = null

  const push = (e: MinigameEvent<XiuqiuFx>) => pending.push(e)
  const k = () => (C.tosses <= 1 ? 1 : (round - 1) / (C.tosses - 1))
  const inWindow = () => !!toss && phase === 'fly' && t >= toss.T - toss.win
  const reach = (id: string) => {
    const p = pos.get(id)
    return !!toss && !!p && Math.hypot(p.x - toss.land[0], p.z - toss.land[1]) <= C.catchR
  }

  const startToss = () => {
    round++
    const T = lerp(C.flight[0], C.flight[1], k())
    const H = lerp(C.apex[0], C.apex[1], k())
    const win = lerp(C.window[0], C.window[1], k())
    let land: [number, number] = [court.at[0], court.at[1]]
    for (let i = 0; i < 12; i++) {
      const a = rng() * Math.PI * 2
      const r = Math.sqrt(rng()) * C.landR
      const c: [number, number] = [court.at[0] + Math.sin(a) * r, court.at[1] + Math.cos(a) * r]
      land = c
      if (Math.hypot(c[0] - court.rack[0], c[1] - court.rack[1]) >= C.landMinFromRack) break
    }
    const { g, vy } = arc(C.launchH, H, T)
    toss = { from: court.rack, land, T, g, vy, win }
    phase = 'fly'
    t = 0
    for (const [id, b] of bots) {
      if (out.has(id)) continue
      const miss = (1 - b.skill.aim) * 2.2 * rng()
      const ma = rng() * Math.PI * 2
      b.tx = land[0] + b.ox + Math.sin(ma) * miss
      b.tz = land[1] + b.oz + Math.cos(ma) * miss
      // 手潮的有概率早按扑空；其余在窗口里按，手越稳按得越早。
      const early = rng() < (1 - b.skill.aim) * 0.4
      b.grabAt = early ? T - win - between(rng, 0.05, 0.45) : T - win + win * between(rng, 0.08, 0.35 + 0.6 * (1 - b.skill.aim))
    }
    push({ type: 'round', round, rounds: C.tosses })
    push({ type: 'fx', fx: { kind: 'toss', round, land, flight: T } })
  }

  const settle = () => {
    toss = null
    t = 0
    phase = round >= C.tosses ? 'end' : 'gap'
  }

  const grab = (id: string): boolean => {
    if (done || out.has(id) || !pos.has(id)) return false
    if ((cd.get(id) ?? 0) > 0) return false
    if (inWindow() && reach(id)) {
      const points = round >= C.tosses ? C.finalPoints : 1
      const total = board.add(id, points)
      push({ type: 'score', id, delta: points, total })
      push({ type: 'fx', fx: { kind: 'catch', round, id, points } })
      settle()
      return true
    }
    cd.set(id, C.cooldownS)
    push({ type: 'fx', fx: { kind: 'whiff', id } })
    return true
  }

  const moveBot = (id: string, b: Bot, dt: number) => {
    const p = pos.get(id)
    if (p) chaseStep(p, b.gx, b.gz, b.pace, dt)
  }

  return {
    players: ids,
    rounds: C.tosses,
    get round() {
      return round
    },
    get done() {
      return done
    },
    get phase() {
      return phase
    },
    step(dt) {
      const d = Math.max(0, dt)
      for (const [id, v] of cd) cd.set(id, Math.max(0, v - d))
      if (done) return pending.splice(0, pending.length)
      t += d
      if (phase === 'gap') {
        ids.forEach((id, i) => {
          const b = bots.get(id)
          if (!b || out.has(id)) return
          if (t >= 0.5) {
            const h = homeSpot(court, i, ids.length)
            b.gx = h[0]
            b.gz = h[1]
          }
          moveBot(id, b, d)
        })
        if (t >= (round === 0 ? 0.6 : C.gapS)) startToss()
      } else if (phase === 'fly' && toss) {
        for (const [id, b] of bots) {
          if (out.has(id)) continue
          if (t >= b.skill.react) {
            b.gx = b.tx
            b.gz = b.tz
          }
          moveBot(id, b, d)
          if (phase === 'fly' && t >= b.grabAt && (cd.get(id) ?? 0) <= 0) {
            if (!inWindow()) {
              grab(id)
              b.grabAt = t + C.cooldownS + between(rng, 0.02, 0.12)
            } else if (reach(id)) {
              grab(id)
            }
          }
        }
        if (phase === 'fly' && toss && t >= toss.T) {
          push({ type: 'fx', fx: { kind: 'drop', round } })
          settle()
        }
      } else if (phase === 'end' && t >= C.endS) {
        done = true
        push({ type: 'done', rows: board.rows() })
      }
      return pending.splice(0, pending.length)
    },
    input(id, input) {
      return input === 'grab' ? grab(id) : false
    },
    drop(id) {
      out.add(id)
    },
    scores: () => board.rows(),
    setPos(id, x, z) {
      const p = pos.get(id)
      if (p && !bots.has(id)) {
        p.x = x
        p.z = z
      }
    },
    pos: id => pos.get(id) ?? null,
    ball() {
      if (phase !== 'fly' || !toss) return null
      const p = Math.min(1, t / toss.T)
      return {
        x: lerp(toss.from[0], toss.land[0], p),
        y: Math.max(0, C.launchH + toss.vy * t - 0.5 * toss.g * t * t),
        z: lerp(toss.from[1], toss.land[1], p),
      }
    },
    mark() {
      if (phase !== 'fly' || !toss) return null
      return { x: toss.land[0], z: toss.land[1], k: Math.min(1, t / (toss.T * 0.5)), hot: inWindow() }
    },
    cooldown: id => cd.get(id) ?? 0,
    canCatch: id => !out.has(id) && (cd.get(id) ?? 0) <= 0 && inWindow() && reach(id),
    goal(id) {
      const b = bots.get(id)
      return b ? { x: b.gx, z: b.gz, pace: b.pace } : null
    },
  }
}
