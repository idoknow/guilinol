/**
 * 牛仔打靶馆一局（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * - 1–4 人同场抢靶：后墙 5 个木牛仔轮流弹起、中排 2 条滑轨上跑小匪徒、前排架上 6 个酒瓶；谁先打中归谁。
 * - 真人每发 = 一条射线（馆内局部系，见 site.ts）；NPC 按手感（pickSkill）定时挑一个立着的靶开枪。
 * - 彩蛋：连中 SHOOT.streak 发 → 后墙顶上翻下一枚只认你的金色警长星（限时），打中 +5、敲响铜铃。
 * - 同一 seed + 同一输入序列 → 同一结果（联网时权威端跑、客户端只放 fx）。
 */
import type { RoomRules } from '../../play/session-room.ts'
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent, type ScoreRow } from '../../play/minigame.ts'

export const SHOOT = {
  durationS: 36,
  /** 最后几秒提速（靶站得短、匪徒跑得快）。 */
  rushS: 10,
  /** 每发间隔（上膛）。 */
  cooldownS: 0.3,
  /** 连中几发召警长。 */
  streak: 5,
  sheriffS: 3.2,
  sheriffCoolS: 5,
  points: { pop: 1, slide: 2, bottle: 1, sheriff: 5 },
} as const

export const SHOOT_ROOM: RoomRules = { min: 1, max: 4, spectators: 10, lobbyS: 6, countdownS: 3, resultS: 7, npcFill: 4, lateJoin: false }

/** 靶位（馆内局部系，米）。y = 靶底（警长 = 星心）。 */
export const LANE = {
  pop: { z: 5.55, xs: [-2.6, -1.3, 0, 1.3, 2.6], y: 1.0, w: 0.62, h: 1.05 },
  slide: { zs: [4.3, 3.95], y: 1.42, w: 0.38, h: 0.62, x: 3.25 },
  bottle: { z: 2.7, xs: [-2.5, -1.7, -0.9, 0.9, 1.7, 2.5], y: 1.0, r: 0.065, h: 0.32 },
  sheriff: { z: 5.9, x: 0, y: 2.4, r: 0.3, pivot: 2.82 },
  wall: { z: 5.98, halfW: 3.55, top: 2.95 },
} as const

/** 挡子弹的静物立面（前沿 z、x 区间、y 上下沿）：瓶架、滑轨裙板、两侧仙人掌挡板、弹起靶前的矮墙、警长星前的檐板。 */
export const BLOCKERS: readonly { readonly z: number; readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }[] = [
  { z: 2.52, x0: -3.3, x1: 3.3, y0: 0, y1: 1.0 },
  { z: 3.78, x0: -3.5, x1: 3.5, y0: 1.2, y1: 1.44 },
  { z: 3.7, x0: 2.98, x1: 3.55, y0: 1.2, y1: 2.2 },
  { z: 3.7, x0: -3.55, x1: -2.98, y0: 1.2, y1: 2.2 },
  { z: 5.2, x0: -3.55, x1: 3.55, y0: 2.62, y1: 2.95 },
  { z: 5.4, x0: -3.55, x1: 3.55, y0: 0, y1: 1.0 },
]

const RISE_S = 0.18
const SINK_S = 0.2
const FALL_S = { pop: 0.42, slide: 0.45, bottle: 0.25, sheriff: 0.5 } as const
const BOTTLE_RISE_S = 0.25
const SHERIFF_RISE_S = 0.3

export type TargetKind = 'pop' | 'slide' | 'bottle' | 'sheriff'
export type TargetPhase = 'down' | 'rise' | 'up' | 'sink' | 'fall'

export interface TargetView {
  readonly id: number
  readonly kind: TargetKind
  readonly slot: number
  readonly x: number
  readonly y: number
  readonly z: number
  readonly phase: TargetPhase
  /** 立起程度 0..1。 */
  readonly up: number
  /** 倒下进度 0..1（phase = fall）。 */
  readonly fall: number
  /** 滑靶方向（+1 / −1）。 */
  readonly dir: number
  /** 警长星：只认这位。 */
  readonly owner: string | null
  readonly hitBy: string | null
}

interface Target {
  id: number
  kind: TargetKind
  slot: number
  x: number
  y: number
  z: number
  phase: TargetPhase
  up: number
  fall: number
  t: number
  dir: number
  speed: number
  owner: string | null
  hitBy: string | null
}

export type Vec3 = readonly [number, number, number]

export interface ShootAim {
  /** 枪口 / 眼位（馆内局部系）。 */
  readonly from: Vec3
  readonly dir: Vec3
}

export type ShotSurface = 'wood' | 'glass' | 'gold' | 'wall'

export interface ShotFx {
  readonly kind: 'shot'
  readonly id: string
  readonly seat: number
  readonly target: number | null
  readonly tkind: TargetKind | null
  readonly points: number
  /** 落点（局部）；打出馆外 = null。 */
  readonly at: Vec3 | null
  readonly surface: ShotSurface | null
  readonly streak: number
}

export interface SheriffFx {
  readonly kind: 'sheriff'
  readonly owner: string
}

export type ShootFx = ShotFx | SheriffFx

export interface ShootingGame extends Minigame<ShootAim, ShootFx> {
  readonly targets: readonly TargetView[]
  readonly elapsed: number
  timeLeft(): number
  seatOf(id: string): number
  streakOf(id: string): number
  /** [命中, 开枪]。 */
  tally(id: string): readonly [number, number]
  /** 只给测试 / 探针：直接跳到局终前 dt 秒。 */
  skipTo(t: number): void
}

export interface ShootingOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
}

/** 靶的命中面中心（局部）：NPC 瞄这里，探针 / 单测也用它。 */
export function centerOf(t: TargetView): [number, number, number] {
  if (t.kind === 'sheriff') return [t.x, t.y, t.z]
  const h = t.kind === 'pop' ? LANE.pop.h * Math.max(0.5, t.up) * 0.62 : t.kind === 'slide' ? LANE.slide.h * 0.55 : LANE.bottle.h * 0.45
  return [t.x, t.y + h, t.z]
}

const hittable = (t: Target, shooter: string) => {
  if (t.kind === 'sheriff') return t.owner === shooter && (t.phase === 'up' || (t.phase === 'rise' && t.up >= 0.6))
  if (t.kind === 'pop') return (t.phase === 'up' || t.phase === 'rise' || t.phase === 'sink') && t.up >= 0.5
  return t.phase === 'up'
}

const inRect = (t: Target, px: number, py: number) => {
  switch (t.kind) {
    case 'pop':
      return Math.abs(px - t.x) <= 0.27 && py >= t.y + 0.02 && py <= t.y + LANE.pop.h * t.up
    case 'slide':
      return Math.abs(px - t.x) <= LANE.slide.w / 2 + 0.04 && py >= t.y && py <= t.y + LANE.slide.h
    case 'bottle':
      return Math.abs(px - t.x) <= LANE.bottle.r + 0.035 && py >= t.y && py <= t.y + LANE.bottle.h
    case 'sheriff':
      return (px - t.x) ** 2 + (py - t.y) ** 2 <= (LANE.sheriff.r + 0.03) ** 2
  }
}

export interface RayHit {
  readonly target: TargetView | null
  readonly at: Vec3 | null
  readonly surface: ShotSurface | null
}

/** 一发子弹：最近的可打靶 / 挡板 / 后墙。纯函数（不改靶）。 */
export function rayHit(targets: readonly TargetView[], aim: ShootAim, shooter: string): RayHit {
  const [ox, oy, oz] = aim.from
  const [dx, dy, dz] = aim.dir
  if (!(dz > 1e-4)) return { target: null, at: null, surface: null }
  let best: TargetView | null = null
  let bestT = Infinity
  for (const t of targets as readonly Target[]) {
    if (!hittable(t, shooter)) continue
    const k = (t.z - oz) / dz
    if (k <= 0 || k >= bestT) continue
    if (inRect(t, ox + dx * k, oy + dy * k)) {
      best = t
      bestT = k
    }
  }
  let blockT = Infinity
  for (const b of BLOCKERS) {
    const k = (b.z - oz) / dz
    if (k <= 0 || k >= blockT) continue
    const px = ox + dx * k
    const py = oy + dy * k
    if (px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1) blockT = k
  }
  if (best && bestT < blockT) {
    const surface: ShotSurface = best.kind === 'bottle' ? 'glass' : best.kind === 'sheriff' ? 'gold' : 'wood'
    return { target: best, at: [ox + dx * bestT, oy + dy * bestT, oz + dz * bestT], surface }
  }
  if (blockT < Infinity) return { target: null, at: [ox + dx * blockT, oy + dy * blockT, oz + dz * blockT], surface: 'wood' }
  const k = (LANE.wall.z - oz) / dz
  const px = ox + dx * k
  const py = oy + dy * k
  if (k > 0 && Math.abs(px) <= LANE.wall.halfW && py >= 0 && py <= LANE.wall.top) return { target: null, at: [px, py, LANE.wall.z], surface: 'wall' }
  return { target: null, at: null, surface: null }
}

interface Bot {
  readonly skill: BotSkill
  next: number
}

export function createShooting(o: ShootingOptions): ShootingGame {
  const rng = mulberry32(o.seed)
  const ids = [...o.ids]
  const board = createScoreBoard(ids)
  const dropped = new Set<string>()
  const cool = new Map<string, number>()
  const streak = new Map<string, number>()
  const hits = new Map<string, number>()
  const shots = new Map<string, number>()
  const bots = new Map<string, Bot>()
  for (const id of ids) {
    if (!o.bots.has(id)) continue
    const skill = pickSkill(rng)
    bots.set(id, { skill, next: between(rng, 0.7, 1.5) + skill.react })
  }

  let nid = 0
  const mk = (kind: TargetKind, slot: number, x: number, y: number, z: number, phase: TargetPhase, t: number): Target => ({
    id: nid++,
    kind,
    slot,
    x,
    y,
    z,
    phase,
    up: phase === 'up' ? 1 : 0,
    fall: 0,
    t,
    dir: 1,
    speed: 0,
    owner: null,
    hitBy: null,
  })
  const targets: Target[] = []
  LANE.pop.xs.forEach((x, i) => targets.push(mk('pop', i, x, LANE.pop.y, LANE.pop.z, 'down', between(rng, 0.15, 1.4))))
  LANE.slide.zs.forEach((z, i) => {
    const s = mk('slide', i, 0, LANE.slide.y, z, 'down', i === 0 ? 0.6 : 2.4)
    s.dir = i === 0 ? 1 : -1
    s.x = -s.dir * LANE.slide.x
    targets.push(s)
  })
  LANE.bottle.xs.forEach((x, i) => targets.push(mk('bottle', i, x, LANE.bottle.y, LANE.bottle.z, 'up', 0)))
  const sheriff = mk('sheriff', 0, LANE.sheriff.x, LANE.sheriff.y, LANE.sheriff.z, 'down', 0)
  targets.push(sheriff)
  let sheriffCool = 0

  let elapsed = 0
  let done = false
  const out: MinigameEvent<ShootFx>[] = []
  const rush = () => elapsed >= SHOOT.durationS - SHOOT.rushS

  const spawnSheriff = (id: string) => {
    if (sheriff.phase !== 'down' || sheriffCool > 0) return
    sheriff.owner = id
    sheriff.phase = 'rise'
    sheriff.up = 0
    sheriff.fall = 0
    sheriff.hitBy = null
    sheriff.t = SHERIFF_RISE_S
    streak.set(id, 0)
    out.push({ type: 'fx', fx: { kind: 'sheriff', owner: id } })
  }

  const fire = (id: string, hit: RayHit) => {
    shots.set(id, (shots.get(id) ?? 0) + 1)
    cool.set(id, SHOOT.cooldownS)
    const t = hit.target ? targets.find(x => x.id === hit.target!.id) ?? null : null
    let points = 0
    if (t) {
      points = SHOOT.points[t.kind]
      t.phase = 'fall'
      t.fall = 0
      t.hitBy = id
      hits.set(id, (hits.get(id) ?? 0) + 1)
      streak.set(id, t.kind === 'sheriff' ? 0 : (streak.get(id) ?? 0) + 1)
      const total = board.add(id, points)
      out.push({ type: 'score', id, delta: points, total })
    } else streak.set(id, 0)
    const st = streak.get(id) ?? 0
    out.push({
      type: 'fx',
      fx: { kind: 'shot', id, seat: ids.indexOf(id), target: t ? t.id : null, tkind: t ? t.kind : null, points, at: hit.at, surface: hit.surface, streak: st },
    })
    if (t && t.kind !== 'sheriff' && st >= SHOOT.streak) spawnSheriff(id)
  }

  const stepTarget = (t: Target, dt: number) => {
    const fast = rush()
    if (t.phase === 'fall') {
      t.fall = Math.min(1, t.fall + dt / FALL_S[t.kind])
      if (t.fall < 1) return
      t.fall = 0
      t.up = 0
      t.hitBy = null
      t.phase = 'down'
      if (t.kind === 'pop') t.t = between(rng, 0.9, 2.0) * (fast ? 0.7 : 1)
      else if (t.kind === 'slide') {
        t.t = between(rng, 1.0, 2.4) * (fast ? 0.7 : 1)
        t.x = -t.dir * LANE.slide.x
      } else if (t.kind === 'bottle') t.t = between(rng, 3.5, 6)
      else {
        t.owner = null
        sheriffCool = SHOOT.sheriffCoolS
      }
      return
    }
    switch (t.kind) {
      case 'pop':
        if (t.phase === 'down') {
          t.t -= dt
          if (t.t <= 0) t.phase = 'rise'
        } else if (t.phase === 'rise') {
          t.up = Math.min(1, t.up + dt / RISE_S)
          if (t.up >= 1) {
            t.phase = 'up'
            t.t = between(rng, 1.5, 2.6) * (fast ? 0.75 : 1)
          }
        } else if (t.phase === 'up') {
          t.t -= dt
          if (t.t <= 0) t.phase = 'sink'
        } else if (t.phase === 'sink') {
          t.up = Math.max(0, t.up - dt / SINK_S)
          if (t.up <= 0) {
            t.phase = 'down'
            t.t = between(rng, 0.5, 2.0) * (fast ? 0.7 : 1)
          }
        }
        return
      case 'slide':
        if (t.phase === 'down') {
          t.t -= dt
          if (t.t <= 0) {
            t.phase = 'up'
            t.up = 1
            t.x = -t.dir * LANE.slide.x
            t.speed = between(rng, 1.15, 1.6) * (fast ? 1.25 : 1)
          }
        } else if (t.phase === 'up') {
          t.x += t.dir * t.speed * dt
          if (t.x * t.dir > LANE.slide.x) {
            t.phase = 'down'
            t.up = 0
            t.t = between(rng, 0.8, 2.6) * (fast ? 0.7 : 1)
          }
        }
        return
      case 'bottle':
        if (t.phase === 'down') {
          t.t -= dt
          if (t.t <= 0) t.phase = 'rise'
        } else if (t.phase === 'rise') {
          t.up = Math.min(1, t.up + dt / BOTTLE_RISE_S)
          if (t.up >= 1) t.phase = 'up'
        }
        return
      case 'sheriff':
        if (t.phase === 'rise') {
          t.up = Math.min(1, t.up + dt / SHERIFF_RISE_S)
          if (t.up >= 1) {
            t.phase = 'up'
            t.t = SHOOT.sheriffS
          }
        } else if (t.phase === 'up') {
          t.t -= dt
          if (t.t <= 0) t.phase = 'sink'
        } else if (t.phase === 'sink') {
          t.up = Math.max(0, t.up - dt / SINK_S)
          if (t.up <= 0) {
            t.phase = 'down'
            t.owner = null
            sheriffCool = SHOOT.sheriffCoolS
          }
        }
        return
    }
  }

  const botFire = (id: string, b: Bot) => {
    const open = targets.filter(t => hittable(t, id) && (t.kind !== 'pop' || t.up >= 0.9))
    if (!open.length) {
      b.next = 0.25
      return
    }
    // 警长星在就先打它；其余随机挑。
    const t = open.find(x => x.kind === 'sheriff') ?? open[Math.floor(rng() * open.length)]!
    const odds = b.skill.aim * (t.kind === 'slide' ? 0.6 : t.kind === 'sheriff' ? 0.75 : 0.88)
    const [cx, cy, cz] = centerOf(t)
    if (rng() < odds) fire(id, { target: t, at: [cx, cy, cz], surface: t.kind === 'bottle' ? 'glass' : t.kind === 'sheriff' ? 'gold' : 'wood' })
    else {
      const side = rng() < 0.5 ? -1 : 1
      fire(id, { target: null, at: [cx + side * between(rng, 0.35, 0.6), cy + between(rng, -0.2, 0.4), LANE.wall.z], surface: 'wall' })
    }
    b.next = between(rng, 0.6, 1.2) + b.skill.react * 0.5
  }

  const game: ShootingGame = {
    players: ids,
    get round() {
      return elapsed > 0 ? 1 : 0
    },
    rounds: 1,
    get done() {
      return done
    },
    get elapsed() {
      return elapsed
    },
    targets,
    timeLeft: () => Math.max(0, SHOOT.durationS - elapsed),
    seatOf: id => ids.indexOf(id),
    streakOf: id => streak.get(id) ?? 0,
    tally: id => [hits.get(id) ?? 0, shots.get(id) ?? 0],
    skipTo(t) {
      elapsed = Math.max(elapsed, Math.min(SHOOT.durationS, t))
    },
    step(dt) {
      if (done) return []
      const d = Math.max(0, Math.min(0.25, dt))
      if (elapsed === 0 && d > 0) out.push({ type: 'round', round: 1, rounds: 1 })
      elapsed += d
      if (sheriffCool > 0) sheriffCool = Math.max(0, sheriffCool - d)
      for (const [id, c] of cool) if (c > 0) cool.set(id, Math.max(0, c - d))
      for (const t of targets) stepTarget(t, d)
      for (const [id, b] of bots) {
        if (dropped.has(id)) continue
        b.next -= d
        if (b.next <= 0 && (cool.get(id) ?? 0) <= 0) botFire(id, b)
      }
      if (elapsed >= SHOOT.durationS) {
        done = true
        out.push({ type: 'done', rows: board.rows() })
      }
      return out.splice(0, out.length)
    },
    input(id, aim) {
      if (done || dropped.has(id) || bots.has(id) || !ids.includes(id)) return false
      if ((cool.get(id) ?? 0) > 0) return false
      fire(id, rayHit(targets, aim, id))
      return true
    },
    drop(id) {
      dropped.add(id)
    },
    scores: (): readonly ScoreRow[] => board.rows(),
  }
  return game
}
