/**
 * IDOK-644 V1 一二三木头人（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 美国西部空地：起跑线到铁三角铃 18 m，铃后站着会转身的木头牛仔。
 * - 木头人背过身念「一 二 三 木 头 人」（每轮快慢、节奏都不定），念完转身；转身 0.3 s 后开始盯人，
 *   盯着时谁离「被盯那一刻」的位置超过 0.18 m 就算被看见，退 6 m（宿主领着走回去，不瞬移）。
 * - 跑到铃前按 F 敲铃 = 到达，先到先得；限时 45 s，没到的按走了多远排。
 * - 坐标全用跑道系：a = 离起跑线往铃走了多远，b = 横向偏移；宿主负责世界坐标换算。
 * - NPC：按手感掷这轮收不收得住脚，跑速 3–6 m/s。
 * - 同 seed + 同输入序列 → 同结果。
 */
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

export const FREEZE = {
  /** 起跑线到铃线。 */
  len: 18,
  /** 跑道半宽。 */
  half: 3.5,
  timeS: 45,
  /** 开局木头人先盯着大家站好（不抓人）。 */
  readyS: 1.6,
  /** 念一遍的时长。 */
  chantS: [1.0, 2.6] as const,
  /** 转身：这段里收脚不算。 */
  turnS: 0.3,
  /** 盯人。 */
  lookS: [1.2, 2.4] as const,
  /** 盯着时挪动超过这么远算动了。 */
  tol: 0.18,
  /** 被看见退多远。 */
  backM: 6,
  /** 铃在铃线后多远；离铃这么近按 F 能敲。 */
  bellD: 0.35,
  ringR: 1.3,
  said: ['一', '二', '三', '木', '头', '人'] as const,
  /** 名次分：第 k 个到 = finish − k；没到 = 走的比例 × 10（最多 9）。 */
  finish: 20,
  /** NPC：跑速 speed[0] + speed[1] × 准度；收不住脚概率 miss[0] − miss[1] × 准度；起步慢半拍。 */
  bot: { speed: [3, 3] as const, miss: [0.45, 0.3] as const, delay: [0.15, 0.4] as const, back: 4 },
} as const

export const FREEZE_ROOM: RoomRules = { min: 1, max: 8, spectators: 12, lobbyS: 8, countdownS: 3, resultS: 6, npcFill: 4, lateJoin: false }

/** 入座顺序 → 横向站位（中间先排）。 */
const LANES = [-0.45, 0.45, -1.35, 1.35, -2.25, 2.25, -3.1, 3.1] as const
export const laneB = (i: number) => LANES[i % LANES.length]

export type FreezePhase = 'ready' | 'go' | 'turn' | 'look' | 'done'
export type FreezeMode = 'run' | 'back' | 'done'

/** pos：宿主每帧报本机在跑道系的位置；ring：敲铃。 */
export type FreezeInput = { readonly kind: 'pos'; readonly a: number; readonly b: number } | { readonly kind: 'ring' }

export type FreezeFx = { readonly kind: 'caught'; readonly id: string; readonly backTo: number } | { readonly kind: 'ring'; readonly id: string; readonly order: number } | { readonly kind: 'turn'; readonly look: boolean }

export interface FreezeGame extends Minigame<FreezeInput, FreezeFx> {
  readonly phase: FreezePhase
  phaseLeft(): number
  timeLeft(): number
  /** 这遍念到第几个字（0–6）；不在念时 0。 */
  said(): number
  /** 木头人朝向：0 = 背身，1 = 正盯着（转身过渡里插值）。 */
  facing(): number
  /** 跑道系位置（NPC 是模拟值，真人是最后一次上报）。 */
  pos(id: string): { readonly a: number; readonly b: number }
  mode(id: string): FreezeMode
  /** 被看见后要退到的 a。 */
  backTo(id: string): number
  caught(id: string): number
  /** 第几个到（0 起；没到 −1）。 */
  order(id: string): number
  canRing(id: string): boolean
}

export interface FreezeOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
}

interface Runner {
  a: number
  b: number
  mode: FreezeMode
  backTo: number
  /** 盯人开始那刻的位置（只盯在跑的）。 */
  anchor: { a: number; b: number } | null
  caught: number
  order: number
}

interface Bot {
  readonly skill: BotSkill
  readonly speed: number
  /** 这遍念出几秒后起步。 */
  delay: number
  /** 这轮收不住脚。 */
  slip: boolean
}

/** 念字节奏：均匀 / 前慢后快 / 前快后慢。返回第 k 个字（0–5）在这遍里的时刻比例。 */
const BEATS = [
  (k: number) => k / 6,
  (k: number) => (k < 3 ? (k / 3) * 0.7 : 0.7 + ((k - 3) / 3) * 0.3),
  (k: number) => (k < 3 ? (k / 3) * 0.3 : 0.3 + ((k - 3) / 3) * 0.7),
] as const

export function createFreeze(o: FreezeOptions): FreezeGame {
  const F = FREEZE
  const ids = [...o.ids].slice(0, LANES.length)
  const rng = mulberry32(o.seed)
  const board = createScoreBoard(ids)
  const dropped = new Set<string>()
  const run = new Map<string, Runner>(ids.map((id, i) => [id, { a: -1.2, b: laneB(i), mode: 'run', backTo: 0, anchor: null, caught: 0, order: -1 }]))
  const bots = new Map<string, Bot>()
  for (const id of ids) {
    if (!o.bots.has(id)) continue
    const skill = pickSkill(rng)
    bots.set(id, { skill, speed: F.bot.speed[0] + F.bot.speed[1] * skill.aim, delay: 0, slip: false })
  }
  let clock = 0
  let phase: FreezePhase = 'ready'
  let t0 = 0
  let dur: number = F.readyS
  let beat = 0
  let finished = 0
  let opened = false
  const ev: MinigameEvent<FreezeFx>[] = []
  const live = () => ids.filter(id => !dropped.has(id))
  const enter = (p: FreezePhase, d: number) => {
    phase = p
    t0 = clock
    dur = d
  }
  const ringable = (r: Runner) => r.mode === 'run' && Math.hypot(r.a - (F.len + F.bellD), r.b) <= F.ringR
  const ring = (id: string) => {
    const r = run.get(id)!
    r.mode = 'done'
    r.order = finished++
    const pts = F.finish - r.order
    ev.push({ type: 'score', id, delta: pts, total: board.add(id, pts) })
    ev.push({ type: 'fx', fx: { kind: 'ring', id, order: r.order } })
  }
  const catchIt = (id: string, r: Runner) => {
    r.caught++
    r.mode = 'back'
    r.backTo = Math.max(-0.6, r.a - F.backM)
    r.anchor = null
    ev.push({ type: 'fx', fx: { kind: 'caught', id, backTo: r.backTo } })
  }
  const startGo = () => {
    enter('go', between(rng, F.chantS[0], F.chantS[1]))
    beat = Math.floor(rng() * BEATS.length)
    for (const b of bots.values()) {
      b.delay = between(rng, F.bot.delay[0], F.bot.delay[1])
      b.slip = false
    }
  }
  const finish = () => {
    for (const id of live()) {
      const r = run.get(id)!
      if (r.mode === 'done') continue
      const pts = Math.min(9, Math.floor((Math.max(0, r.a) / F.len) * 10))
      if (pts) ev.push({ type: 'score', id, delta: pts, total: board.add(id, pts) })
    }
    phase = 'done'
    ev.push({ type: 'done', rows: board.rows() })
  }
  const moveBots = (dt: number) => {
    const e = clock - t0
    for (const [id, b] of bots) {
      if (dropped.has(id)) continue
      const r = run.get(id)!
      if (r.mode === 'back') {
        r.a = Math.max(r.backTo, r.a - F.bot.back * dt)
        if (r.a <= r.backTo + 1e-6) r.mode = 'run'
        continue
      }
      if (r.mode !== 'run') continue
      const moving = (phase === 'go' && e >= b.delay) || (b.slip && (phase === 'turn' || phase === 'look'))
      if (moving) r.a = Math.min(F.len + F.bellD - 0.4, r.a + b.speed * dt)
      if (ringable(r) || r.a >= F.len - 0.3) {
        r.a = Math.max(r.a, F.len - 0.3)
        ring(id)
      }
    }
  }
  return {
    players: ids,
    round: 1,
    rounds: 1,
    get done() {
      return phase === 'done'
    },
    get phase() {
      return phase
    },
    phaseLeft: () => (phase === 'done' ? 0 : Math.max(0, dur - (clock - t0))),
    timeLeft: () => Math.max(0, F.timeS - clock),
    said() {
      if (phase !== 'go') return 0
      const f = (clock - t0) / dur
      let n = 0
      for (let k = 0; k < 6; k++) if (BEATS[beat](k) <= f) n = k + 1
      return n
    },
    facing() {
      if (phase === 'look' || phase === 'ready') return 1
      if (phase === 'turn') return Math.min(1, (clock - t0) / F.turnS)
      return 0
    },
    pos(id) {
      const r = run.get(id)
      if (!r) return { a: 0, b: 0 }
      // NPC 快到铃时往中间收，敲得着铃
      const k = bots.has(id) ? Math.min(1, Math.max(0.25, (F.len - r.a) / 4)) : 1
      return { a: r.a, b: r.b * k }
    },
    mode: id => run.get(id)?.mode ?? 'done',
    backTo: id => run.get(id)?.backTo ?? 0,
    caught: id => run.get(id)?.caught ?? 0,
    order: id => run.get(id)?.order ?? -1,
    canRing(id) {
      const r = run.get(id)
      return !!r && phase !== 'done' && phase !== 'ready' && !bots.has(id) && !dropped.has(id) && ringable(r)
    },
    step(dt) {
      if (phase === 'done') return ev.splice(0)
      dt = Math.max(0, dt)
      clock += dt
      if (!opened) {
        opened = true
        ev.push({ type: 'round', round: 1, rounds: 1 })
      }
      moveBots(dt)
      // 被领回去的真人：退到位就能再跑
      for (const id of live()) {
        const r = run.get(id)!
        if (!bots.has(id) && r.mode === 'back' && r.a <= r.backTo + 0.35) r.mode = 'run'
      }
      const e = clock - t0
      if (phase === 'ready' && e >= dur) startGo()
      else if (phase === 'go' && e >= dur) {
        enter('turn', F.turnS)
        ev.push({ type: 'fx', fx: { kind: 'turn', look: true } })
        for (const [id, b] of bots) {
          const r = run.get(id)!
          b.slip = r.mode === 'run' && r.a > 0.5 && rng() < F.bot.miss[0] - F.bot.miss[1] * b.skill.aim
        }
      } else if (phase === 'turn' && e >= dur) {
        enter('look', between(rng, F.lookS[0], F.lookS[1]))
        for (const id of live()) {
          const r = run.get(id)!
          if (bots.get(id)?.slip && r.mode === 'run') catchIt(id, r)
          else r.anchor = r.mode === 'run' ? { a: r.a, b: r.b } : null
        }
      } else if (phase === 'look' && e >= dur) {
        for (const r of run.values()) r.anchor = null
        ev.push({ type: 'fx', fx: { kind: 'turn', look: false } })
        startGo()
      }
      const ls = live()
      if (clock >= F.timeS || ls.length === 0 || ls.every(id => run.get(id)!.mode === 'done')) finish()
      return ev.splice(0)
    },
    input(id, input) {
      if (phase === 'done' || dropped.has(id) || bots.has(id)) return false
      const r = run.get(id)
      if (!r || r.mode === 'done') return false
      if (input.kind === 'ring') {
        if (phase === 'ready' || !ringable(r)) return false
        ring(id)
        return true
      }
      r.a = input.a
      r.b = input.b
      if (phase === 'look' && r.anchor && Math.hypot(r.a - r.anchor.a, r.b - r.anchor.b) > F.tol) catchIt(id, r)
      return true
    },
    drop(id) {
      dropped.add(id)
    },
    scores: () => board.rows(),
  }
}

// ── 跑道几何（世界 xz）──

type XZ = readonly [number, number]

/** 木头人跑道：c = 起跑线中点，u = 朝铃的单位向量；横向 t = (u.z, −u.x)。 */
export interface FreezeSite {
  readonly id: 'game.freeze'
  readonly name: string
  readonly c: XZ
  readonly u: XZ
  readonly joinR: number
}

export const freezeT = (s: FreezeSite): XZ => [s.u[1], -s.u[0]]

export function laneOf(s: FreezeSite, x: number, z: number): { a: number; b: number } {
  const [tx, tz] = freezeT(s)
  const dx = x - s.c[0]
  const dz = z - s.c[1]
  return { a: dx * s.u[0] + dz * s.u[1], b: dx * tx + dz * tz }
}

export function laneAt(s: FreezeSite, a: number, b: number): { x: number; z: number } {
  const [tx, tz] = freezeT(s)
  return { x: s.c[0] + s.u[0] * a + tx * b, z: s.c[1] + s.u[1] * a + tz * b }
}

/** 候场 / 起跑位（起跑线后 1.2 m，按入座序横排）。 */
export function freezeHome(s: FreezeSite, i: number): { x: number; z: number; face: number } {
  const p = laneAt(s, -1.2, laneB(i))
  return { ...p, face: Math.atan2(s.u[0], s.u[1]) }
}

export const bellAt = (s: FreezeSite) => laneAt(s, FREEZE.len + FREEZE.bellD, 0)
/** 木头人站在铃后。 */
export const CALLER_D = 2.4
export const callerAt = (s: FreezeSite) => laneAt(s, FREEZE.len + CALLER_D, 0)

/** 在跑道范围（起跑线后 3 m 到木头人脚下、两侧各让 1 m）。 */
export function nearFreeze(s: FreezeSite, x: number, z: number, m = 0): boolean {
  const { a, b } = laneOf(s, x, z)
  return a >= -3 - m && a <= FREEZE.len + CALLER_D + m && Math.abs(b) <= FREEZE.half + 1 + m
}

/** 能入座：起跑线一带。 */
export function atFreezeStart(s: FreezeSite, x: number, z: number): boolean {
  const { a, b } = laneOf(s, x, z)
  return a >= -s.joinR && a <= 1.5 && Math.abs(b) <= FREEZE.half + 1
}
