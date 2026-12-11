/**
 * 破浪过山车「神秘单词」车上引擎（L0 纯逻辑 · 零 THREE / 零 DOM，确定性可单测）。
 *
 * 一趟 3 圈。按班号（opts.cycle）取一个简单英文词（word.ts），行驶段按顺序逐个亮出字母：
 * 每个字母弹出 0.35 s、停留 2.6 s、0.5 s 碎成光点消失；落点由显示层按视野换算（视野内随机位置）。
 * 车上不需要操作，看清记住即可（可自由拖屏转视角）；到站 run-finish 交出 CoasterRide，
 * 宿主弹拼词面板，玩家拼完用 settleRun(ride, outcome) 结算分数 / 评级 / 奖券。
 * 周期 / 圈时刻取自 life/ride-phase.ts 与 timeline.ts。
 * 宿主（index.ts）每帧 step(dt, cycleT)，读 read() 驱动 HUD 与 3D 字母牌；下车 / 回绕时 forceFinish()。
 */
import { COASTER_CYCLE, COASTER_DWELL } from '../../life/ride-phase.ts'
import { COASTER_LAPS_T, COASTER_LAP_COUNT, lapAt } from './timeline.ts'
import {
  LETTER_LIFE, letterPhase, planWord, wordRank, wordScore, wordTickets,
  type LetterPhase, type SpellOutcome, type WordPlan, type WordRank,
} from './word.ts'

export type PoseKind = 'pose-legend' | 'pose-cool' | 'pose-scream'
export type CoasterRank = WordRank
export type Vec3 = readonly [number, number, number]
/** 4×4 列主序矩阵（three.js Matrix4.elements 同序）。 */
export type Mat4Like = ArrayLike<number>
/** 列车姿态采样：part 0 车头、1.. 车厢；园区根局部坐标，+z 前 / +y 顶 / +x 乘客左手。 */
export type PoseAt = (t: number, part: number) => Mat4Like | null

/** 船首眼点（机车局部）：同 rider.ts 跟车第一视角眼位；相机缺席时的兜底视点。 */
export const SEAT_EYE: Vec3 = [0, 1.56, 1.56]

export const POSE_TITLES: Readonly<Record<PoseKind, string>> = {
  'pose-legend': '惊涛战神 · 脱手定格',
  'pose-cool': '踏浪比耶 · 稳稳拿捏',
  'pose-scream': '失重闭眼尖叫',
}

const RIVAL_NAMES = ['兴安阿浪', '漓江小渔', '七星岩车神', '象鼻山浪里白条', '两江四湖夜航员'] as const

export interface CoasterRival {
  name: string
  score: number
}

/** 到站交给拼词面板的这一趟（还没拼）。 */
export interface CoasterRide {
  cycle: number
  word: string
  /** 车上亮出过的字母数（中途下车会少于词长）。 */
  shown: number
  maxSpeedKmh: number
  maxG: number
  vip: boolean
  streakMult: number
  seed: number
}

export interface CoasterRunResult {
  score: number
  rank: CoasterRank
  word: string
  solved: boolean
  /** 用掉的次数（1..3）。 */
  tries: number
  /** 拼对用时（ms）；没拼对 null。 */
  spellMs: number | null
  /** 车上亮出过的字母数。 */
  shown: number
  poseKind: PoseKind
  poseTitle: string
  maxSpeedKmh: number
  maxG: number
  /** 一次拼对（沿用图鉴「海神双浪」格与明信片终极巨浪构图）。 */
  finaleBurst: boolean
  vip: boolean
  streakMult: number
  ticketReward: number
  rivals: readonly CoasterRival[]
  boardRank: number
  gapToNext: number
  gapText: string | null
}

export type CoasterEvent =
  | { kind: 'lap-start'; lap: number }
  | { kind: 'letter-show'; index: number; char: string; total: number }
  | { kind: 'letter-hide'; index: number }
  | { kind: 'run-finish'; ride: CoasterRide }

export interface LiveLetter {
  index: number
  char: string
  phase: Exclude<LetterPhase, 'hidden' | 'gone'>
  /** 阶段内进度 0..1。 */
  k: number
}

export interface CoasterView {
  t: number
  /** 当前圈（0 起）。 */
  lap: number
  lapCount: number
  speedKmh: number
  gForce: number
  splash1Wave: number
  splash2Wave: number
  /** 词长。 */
  total: number
  /** 已亮出（含正在亮）的字母数。 */
  shown: number
  /** 每个字母：0 未出 / 1 正亮 / 2 已消失 / 3 错过（上车晚了）。 */
  seen: readonly number[]
  live: LiveLetter | null
  finished: boolean
}

export interface CoasterRunOpts {
  vip?: boolean
  streakMult?: number
  seed?: number
  /** 班号（cycleOf(全局时钟)）：决定单词与字母落点，同班乘客一致。 */
  cycle?: number
  poseAt?: PoseAt
}

export interface CoasterRun {
  readonly plan: WordPlan
  step(dt: number, cycleT: number): CoasterEvent[]
  forceFinish(): CoasterEvent[]
  read(): CoasterView
  ride(): CoasterRide | null
  reset(): void
}

// ── 纯函数 ────────────────────────────────────────────────────────────

const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}

/** 破浪水幕爆发包络（0..1）：贴水前 0.35 s 起爆、贴水后 2.4 s 衰减。 */
export function splashWave(t: number, at: number): number {
  if (t < at - 0.35 || t > at + 2.4) return 0
  const up = smooth((t - (at - 0.35)) / 0.45)
  const down = 1 - smooth((t - at) / 2.4)
  return Math.min(up, down)
}

/** 三圈两次破浪的合成包络。 */
export function splashWaves(t: number): { splash1: number; splash2: number } {
  let a = 0
  let b = 0
  for (const L of COASTER_LAPS_T) {
    a = Math.max(a, splashWave(t, L.splash1))
    b = Math.max(b, splashWave(t, L.splash2))
  }
  return { splash1: a, splash2: b }
}

/** 首圈链条爬坡起点（coaster-timing 实测：坡顶前 8.36 s，约 16 km/h）。 */
export const CHAIN_LIFT_AT = COASTER_LAPS_T[0].crest - 8.36
/** 第 2 / 3 圈站台弹射起点（coaster-timing 实测：坡顶前 2.73 s）。 */
export const LAUNCH_AT: readonly number[] = COASTER_LAPS_T.slice(1).map(L => L.crest - 2.73)

/** 第 lap 圈起点（第 1 圈 = 停站结束）。 */
export const lapStart = (lap: number): number => (lap <= 0 ? COASTER_DWELL : COASTER_LAPS_T[Math.min(lap, COASTER_LAP_COUNT) - 1].home)

const xf = (m: Mat4Like, x: number, y: number, z: number): [number, number, number] => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
]

/**
 * 兜底视线（相机缺席时）= rider.ts 跟车第一视角不拖屏时的视线：船首 (0, 1.56, 1.56) 望向车头 1 s 后位置上方 1.75 m；
 * 停站 / 慢爬（1 s 前进 < 6 m）按前进距离 2→6 m 渐入，之前用车头朝向。
 */
export function seatRay(t: number, poseAt: PoseAt): { eye: Vec3; dir: Vec3 } | null {
  const head = poseAt(t, 0)
  if (!head) return null
  const [px, py, pz] = xf(head, SEAT_EYE[0], SEAT_EYE[1], SEAT_EYE[2])
  const hx = head[12]
  const hy = head[13]
  const hz = head[14]
  let fx = head[8]
  let fy = head[9]
  let fz = head[10]
  const fn = Math.hypot(fx, fy, fz) || 1
  fx /= fn
  fy /= fn
  fz /= fn
  const ahead = poseAt(t + 1, 0)
  if (!ahead) return null
  const run = (ahead[12] - hx) * fx + (ahead[13] - hy) * fy + (ahead[14] - hz) * fz
  const k = Math.max(0, Math.min(1, (run - 2) / 4))
  const w = k * k * (3 - 2 * k)
  const [qx, qy, qz] = xf(ahead, 0, 1.75, 0)
  const n = Math.hypot(qx - px, qy - py, qz - pz) || 1
  const dx = fx + ((qx - px) / n - fx) * w
  const dy = fy + ((qy - py) / n - fy) * w
  const dz = fz + ((qz - pz) / n - fz) * w
  const m = Math.hypot(dx, dy, dz) || 1
  return { eye: [px, py, pz], dir: [dx / m, dy / m, dz / m] }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 一趟结算：拼词结果 → 分数 / 评级 / 抓拍表情 / 奖券 / 同场浪王。 */
export function settleRun(ride: CoasterRide, o: SpellOutcome): CoasterRunResult {
  const score = wordScore(ride.word.length, o)
  const rank = wordRank(o)
  const rng = mulberry32(ride.seed ^ Math.imul(ride.cycle, 0x9e3779b1))
  const rivals = RIVAL_NAMES.map(name => ({ name, score: 1000 + Math.floor(rng() * 3001) })).sort((a, b) => b.score - a.score)
  const above = rivals.filter(r => r.score > score)
  const next = above.length > 0 ? above[above.length - 1] : null
  const gapToNext = next ? next.score - score : 0
  let poseKind: PoseKind = rank === 'SSS' || rank === 'SS' ? 'pose-legend' : rank === 'B' ? 'pose-scream' : 'pose-cool'
  // VIP「防闭眼抓拍保底」：尖叫升级为比耶。
  if (ride.vip && poseKind === 'pose-scream') poseKind = 'pose-cool'
  return {
    score,
    rank,
    word: ride.word,
    solved: o.solved,
    tries: o.tries,
    spellMs: o.solved ? o.ms : null,
    shown: ride.shown,
    poseKind,
    poseTitle: POSE_TITLES[poseKind],
    maxSpeedKmh: ride.maxSpeedKmh,
    maxG: ride.maxG,
    finaleBurst: o.solved && o.tries <= 1,
    vip: ride.vip,
    streakMult: ride.streakMult,
    ticketReward: wordTickets(ride.word.length, o, ride.vip, ride.streakMult),
    rivals,
    boardRank: above.length + 1,
    gapToNext,
    gapText: next ? `距「${next.name}」仅差 ${gapToNext} 分，再冲一趟反超！` : null,
  }
}

/** 无列车姿态时的速度兜底（km/h，按 lap 事件粗插值）。 */
function speedFallback(t: number): number {
  if (t < COASTER_DWELL) return 0
  const L = COASTER_LAPS_T[lapAt(t)]
  if (t < L.crest) return lapAt(t) === 0 ? 16 : 60
  if (t < L.home) return 80
  return 20
}

// ── 引擎 ─────────────────────────────────────────────────────────────

interface RunState {
  t: number
  lapSeen: number
  /** 每个字母：0 未出 / 1 正亮 / 2 已消失 / 3 错过（上车晚了）。 */
  seen: number[]
  shown: number
  speed: number
  g: number
  maxSpeedKmh: number
  maxG: number
  finished: boolean
  ride: CoasterRide | null
}

const H = 0.1
const G0 = 9.81

export function createCoasterRun(opts: CoasterRunOpts = {}): CoasterRun {
  const vip = opts.vip === true
  const streakMult = opts.streakMult ?? 1
  const poseAt = opts.poseAt ?? null
  const plan = planWord(opts.cycle ?? 0)
  const n = plan.letters.length

  const init = (): RunState => ({
    t: -1,
    lapSeen: -1,
    seen: plan.letters.map(() => 0),
    shown: 0,
    speed: 0,
    g: 1,
    maxSpeedKmh: 0,
    maxG: 1,
    finished: false,
    ride: null,
  })
  let s = init()

  // 速度 / G：车头中心差分（3 次姿态采样 / 帧，G = (a + g)·车顶 / g，体感软压 + 0.15 s 平滑）。
  const motion = (t: number, dt: number): void => {
    if (!poseAt) {
      s.speed = speedFallback(t)
      return
    }
    const a = poseAt(t - H, 0)
    if (!a) {
      s.speed = speedFallback(t)
      return
    }
    const ax = a[12]
    const ay = a[13]
    const az = a[14]
    const b = poseAt(t, 0)
    if (!b) return
    const bx = b[12]
    const by = b[13]
    const bz = b[14]
    const ux = b[4]
    const uy = b[5]
    const uz = b[6]
    const c = poseAt(t + H, 0)
    if (!c) return
    const v = Math.hypot(c[12] - ax, c[13] - ay, c[14] - az) / (2 * H)
    const accX = (c[12] - 2 * bx + ax) / (H * H)
    const accY = (c[13] - 2 * by + ay) / (H * H) + G0
    const accZ = (c[14] - 2 * bz + az) / (H * H)
    const un = Math.hypot(ux, uy, uz) || 1
    // 园区轨道按「要像不要比例」压缩，回环曲率偏紧，物理值会冲到 6 G；按体感软压到约 -1 ~ 4.5 G。
    const g = 1 + 3.5 * Math.tanh(((accX * ux + accY * uy + accZ * uz) / un / G0 - 1) / 3.5)
    const k = 1 - Math.exp(-Math.max(0, dt) / 0.15)
    s.speed = v * 3.6
    s.g += (g - s.g) * k
  }

  const finish = (ev: CoasterEvent[]): void => {
    if (s.finished) return
    for (let i = 0; i < n; i++) {
      if (s.seen[i] === 1) {
        s.seen[i] = 2
        ev.push({ kind: 'letter-hide', index: i })
      }
    }
    s.ride = {
      cycle: plan.cycle,
      word: plan.word,
      shown: s.shown,
      maxSpeedKmh: Math.round(s.maxSpeedKmh * 10) / 10,
      maxG: Math.round(s.maxG * 100) / 100,
      vip,
      streakMult,
      seed: opts.seed ?? 4180,
    }
    s.finished = true
    ev.push({ kind: 'run-finish', ride: s.ride })
  }

  const live = (c: number): LiveLetter | null => {
    for (const L of plan.letters) {
      const p = letterPhase(L, c)
      if (p.phase === 'in' || p.phase === 'hold' || p.phase === 'out') return { index: L.index, char: L.char, phase: p.phase, k: p.k }
    }
    return null
  }

  return {
    plan,
    step(dt, cycleT) {
      const ev: CoasterEvent[] = []
      if (s.finished) return ev
      const prev = s.t
      // 周期回绕（越过 COASTER_CYCLE 回到停站）= 这趟已结束。
      if (prev >= 0 && (cycleT < prev - 1 || cycleT >= COASTER_CYCLE)) {
        finish(ev)
        return ev
      }
      s.t = cycleT
      const d = Math.min(0.1, Math.max(0, dt))

      const lap = lapAt(cycleT)
      if (cycleT >= lapStart(lap) && lap > s.lapSeen) {
        s.lapSeen = lap
        ev.push({ kind: 'lap-start', lap })
      }

      motion(cycleT, d)
      if (cycleT >= COASTER_DWELL) {
        s.maxSpeedKmh = Math.max(s.maxSpeedKmh, s.speed)
        s.maxG = Math.max(s.maxG, s.g)
      }

      // 字母按时刻出 / 收（中途上车：已过期的字母直接记消失，不补亮）
      for (const L of plan.letters) {
        const i = L.index
        if (s.seen[i] >= 2) continue
        const dt0 = cycleT - L.at
        if (s.seen[i] === 0 && dt0 >= 0) {
          if (dt0 >= LETTER_LIFE) {
            s.seen[i] = 3
            continue
          }
          s.seen[i] = 1
          s.shown++
          ev.push({ kind: 'letter-show', index: i, char: L.char, total: n })
        }
        if (s.seen[i] === 1 && dt0 >= LETTER_LIFE) {
          s.seen[i] = 2
          ev.push({ kind: 'letter-hide', index: i })
        }
      }
      return ev
    },

    forceFinish() {
      const ev: CoasterEvent[] = []
      finish(ev)
      return ev
    },

    read() {
      const t = Math.max(0, s.t)
      const w = splashWaves(t)
      return {
        t,
        lap: Math.max(0, s.lapSeen),
        lapCount: COASTER_LAP_COUNT,
        speedKmh: s.speed,
        gForce: s.g,
        splash1Wave: w.splash1,
        splash2Wave: w.splash2,
        total: n,
        shown: s.shown,
        seen: [...s.seen],
        live: s.finished || s.t < 0 ? null : live(s.t),
        finished: s.finished,
      }
    },

    ride: () => s.ride,
    reset: () => {
      s = init()
    },
  }
}

/** 无头驱动一趟（验收探针 / 单测用）：从停站结束跑到 until（默认整周期，回绕即结算），返回全部事件。 */
export function simulateRun(run: CoasterRun, until = COASTER_CYCLE, dt = 1 / 30, from = COASTER_DWELL): CoasterEvent[] {
  const ev: CoasterEvent[] = []
  for (let t = from; t < until; t += dt) ev.push(...run.step(dt, t))
  if (until >= COASTER_CYCLE) ev.push(...run.forceFinish())
  return ev
}
