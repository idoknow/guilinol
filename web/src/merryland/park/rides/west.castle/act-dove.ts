// 第一、二幕「空手出鸽 → 藏鸽」纯逻辑（无 three）：开场白鸽从魔术师空手里变出来、飞到桌心被三顶帽扣住；
// 之后三轮洗帽，帽子一轮比一轮多（3 → 4 → 5），招式有对调、双换、三帽轮转、假动作（换到一半退回），末轮越洗越快。
// 时钟 t = 本幕本地时间：0 = 开场（空手出鸽）起点；t < 0 = 观众还在落座（帽子悬空待命）。
// 同一 seed 的洗帽序列处处相同（同班共用 seed）；押帽与结算只属于本机玩家。
import { clamp01, hatSize, lerp, magician, rng, smooth, stageTop, table } from './stage.ts'

/** 白鸽藏在 1 号帽（帽子长得一样，只是逻辑编号）；开场 1 号帽在三顶的正中。 */
export const DOVE_HAT = 1
export const MAX_HATS = 5

export interface DoveRound {
  /** 本轮桌上几顶帽。 */
  readonly hats: number
  /** 洗几手。 */
  readonly moves: number
  /** 第一手 / 最后一手用时（秒），中间线性加速。 */
  readonly fromS: number
  readonly toS: number
}
/** 三轮：帽子越来越多，招式越来越杂，越洗越快（末轮最后几手 0.3 s 一下）。 */
export const DOVE_ROUNDS: readonly DoveRound[] = [
  { hats: 3, moves: 6, fromS: 0.62, toS: 0.5 },
  { hats: 4, moves: 8, fromS: 0.56, toS: 0.4 },
  { hats: 5, moves: 10, fromS: 0.5, toS: 0.3 },
]

/** 开场「空手出鸽」：亮空手 → 一团烟白鸽站上手心 → 飞到桌心 → 三顶帽落下扣住。 */
export const OPEN = { puff: 1.0, leave: 2.2, land: 3.0, coverTo: 3.8 } as const
export const openS = 4.5
/** 加帽换位：上一轮的帽子保持先后顺序滑到新间距，新帽从半空落进空出的位子。 */
export const respaceS = 1.1
export const guessS = 3.2
export const revealS = 1.6
export const gapS = 0.4
/** 末轮揭晓后白鸽飞上大变活人柜顶歇着（帽子随后在下一幕开头升空消失）。 */
export const perchS = 1.0
/** 悬空待命高度（落座时 / 加帽时新帽的起点）。 */
export const hoverY = 0.62
/** 揭晓抬帽高度：白鸽那顶高些。 */
export const liftDove = 0.42
export const liftEmpty = 0.3

/** n 顶帽时相邻帽心间距（米）：五顶时帽檐间还留 7 cm。 */
const SPACING = [0, 0, 0, 0.78, 0.6, 0.48] as const
/** n 顶帽时第 i 个位置（观众看去从左数，0 起）的桌面 x。 */
export function spotX(n: number, i: number): number {
  return table.x + (i - (n - 1) / 2) * SPACING[n]
}

/** 第 r 轮第 k 手用时：从 fromS 线性加速到 toS。 */
export function moveS(r: number, k: number): number {
  const d = DOVE_ROUNDS[r]
  return d.moves < 2 ? d.fromS : lerp(d.fromS, d.toS, k / (d.moves - 1))
}
/** 假动作、三帽轮转只排在不快于这个用时的手上（太快看不清就不算骗）。 */
const SLOW_MOVE_S = 0.38

export interface RoundTimes {
  /** 本轮起点（第 2、3 轮 = 加帽换位开始）。 */
  readonly start: number
  /** 开洗。 */
  readonly moving: number
  /** 洗完（开猜）。 */
  readonly shuffled: number
  /** 猜完（揭晓）。 */
  readonly guessed: number
  readonly revealed: number
  /** 本轮结束（下一轮起点 / 末轮白鸽上柜顶后）。 */
  readonly end: number
  /** 每手的起点。 */
  readonly moveAt: readonly number[]
}
export const roundTimes: readonly RoundTimes[] = (() => {
  const out: RoundTimes[] = []
  let t = openS
  DOVE_ROUNDS.forEach((d, r) => {
    const start = t
    const moving = start + (r === 0 ? 0 : respaceS)
    const moveAt: number[] = []
    let m = moving
    for (let k = 0; k < d.moves; k++) {
      moveAt.push(m)
      m += moveS(r, k)
    }
    const shuffled = m
    const guessed = shuffled + guessS
    const revealed = guessed + revealS
    const end = revealed + (r === DOVE_ROUNDS.length - 1 ? perchS : gapS)
    out.push({ start, moving, shuffled, guessed, revealed, end, moveAt })
    t = end
  })
  return out
})()
/** 本幕（含开场）总长。 */
export const doveSeconds = roundTimes[roundTimes.length - 1].end

export type MoveKind = 'swap' | 'double' | 'cycle' | 'feint'
/** 一顶帽的一段走位：from → to（位置下标）。 */
export interface Leg {
  readonly from: number
  readonly to: number
}
export interface Move {
  readonly kind: MoveKind
  readonly legs: readonly Leg[]
}
export interface RoundPlan {
  readonly hats: number
  /** 本轮新帽落进的位置（第 1 轮 = -1）。 */
  readonly insert: number
  readonly moves: readonly Move[]
  /** at[k][hat] = 做完 k 手后 hat 号帽在哪个位置；at[0] = 加帽换位后。只列本轮在桌上的帽。 */
  readonly at: readonly (readonly number[])[]
}
export interface DovePlan {
  readonly seed: number
  readonly rounds: readonly RoundPlan[]
}

/** 一手走完后各帽位置（假动作不改位置）。 */
export function applyMove(pos: readonly number[], m: Move): number[] {
  if (m.kind === 'feint') return [...pos]
  return pos.map(p => m.legs.find(l => l.from === p)?.to ?? p)
}

const KIND_WEIGHT: readonly (readonly [MoveKind, number][])[] = [
  [['swap', 0.55], ['cycle', 0.25], ['feint', 0.2]],
  [['swap', 0.4], ['double', 0.25], ['cycle', 0.15], ['feint', 0.2]],
  [['swap', 0.3], ['double', 0.3], ['cycle', 0.2], ['feint', 0.2]],
]
/** 每轮招式下限：[双换, 轮转, 假动作, 其中碰白鸽那顶的假动作]。 */
const KIND_MIN: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 1, 0],
  [1, 1, 1, 1],
  [2, 2, 2, 1],
]
/** 白鸽那顶每轮至少被真动几手。 */
const DOVE_TOUCH_MIN = [2, 3, 4] as const
/** 每轮最多试几次凑齐约束（纯函数、每场只算一次，0.x ms）。 */
const TRIES = 400

function pickKind(r: number, slow: boolean, n: number, next: () => number): MoveKind {
  for (let tries = 0; tries < 8; tries++) {
    let x = next()
    let kind: MoveKind = 'swap'
    for (const [k, w] of KIND_WEIGHT[r]) {
      if ((x -= w) < 0) {
        kind = k
        break
      }
    }
    if (!slow && (kind === 'cycle' || kind === 'feint')) continue
    if (kind === 'double' && n < 4) continue
    return kind
  }
  return 'swap'
}

/** 从 0..n-1 里不重复挑 m 个、升序；prefer = 尽量带上的位置（-1 = 不偏好）。 */
function pickSpots(n: number, m: number, prefer: number, next: () => number): number[] {
  const all = Array.from({ length: n }, (_, i) => i)
  const out: number[] = []
  if (prefer >= 0) {
    out.push(prefer)
    all.splice(prefer, 1)
  }
  while (out.length < m) out.push(all.splice(Math.floor(next() * all.length) % all.length, 1)[0])
  return out.sort((a, b) => a - b)
}

/** 本轮每手的招式：先把双换 / 轮转 / 假动作的下限随机摆进能摆的手（轮转、假动作只摆慢手），其余按权重抽。 */
function planKinds(r: number, n: number, next: () => number): MoveKind[] {
  const d = DOVE_ROUNDS[r]
  const kinds: (MoveKind | null)[] = Array.from({ length: d.moves }, () => null)
  const all = kinds.map((_, k) => k)
  const slow = all.filter(k => moveS(r, k) >= SLOW_MOVE_S)
  const place = (kind: MoveKind, count: number, pool: readonly number[]) => {
    for (let i = 0; i < count; i++) {
      const free = pool.filter(k => kinds[k] === null)
      if (!free.length) return
      kinds[free[Math.floor(next() * free.length) % free.length]] = kind
    }
  }
  const [dMin, cMin, fMin] = KIND_MIN[r]
  place('cycle', cMin, slow)
  place('feint', fMin, slow)
  if (n >= 4) place('double', dMin, all)
  return kinds.map((k, i) => k ?? pickKind(r, slow.includes(i), n, next))
}

function makeMove(kind: MoveKind, n: number, dovePos: number, next: () => number, force = false): Move {
  // 约四成的手直接动白鸽那顶；force = 这一手一定带上白鸽那顶
  const prefer = force || next() < 0.42 ? dovePos : -1
  if (kind === 'double') {
    // 两对不交错（区间不重叠），同时对调：p↔q、r↔s
    const [p, q, r, s] = pickSpots(n, 4, prefer, next)
    return { kind, legs: [{ from: p, to: q }, { from: q, to: p }, { from: r, to: s }, { from: s, to: r }] }
  }
  if (kind === 'cycle') {
    const [a, b, c] = pickSpots(n, 3, prefer, next)
    // 右转：a→b→c→a；左转：a→c→b→a
    return next() < 0.5
      ? { kind, legs: [{ from: a, to: b }, { from: b, to: c }, { from: c, to: a }] }
      : { kind, legs: [{ from: a, to: c }, { from: c, to: b }, { from: b, to: a }] }
  }
  const [a, b] = pickSpots(n, 2, prefer, next)
  return { kind, legs: [{ from: a, to: b }, { from: b, to: a }] }
}

const touches = (m: Move, spot: number) => m.kind !== 'feint' && m.legs.some(l => l.from === spot)
const sameMove = (a: Move, b: Move) =>
  a.kind === b.kind && a.legs.length === b.legs.length && a.legs.every((l, i) => l.from === b.legs[i].from && l.to === b.legs[i].to)

/**
 * 三轮洗帽序列。每轮：白鸽那顶至少被真动 2 / 3 / 4 手、且最后三手里至少动一次；第 2、3 轮白鸽最后一定挪了位置；
 * 双换 / 轮转 / 假动作按轮次凑够下限（第 2、3 轮至少一次假动作骗的就是白鸽那顶）；不连着三手一模一样。
 */
export function createDovePlan(seed: number): DovePlan {
  const s = Math.floor(Number.isFinite(seed) ? seed : 0) >>> 0
  const next = rng(s ^ 0x9e3779b9)
  const rounds: RoundPlan[] = []
  let pos = [0, 1, 2]
  DOVE_ROUNDS.forEach((round, r) => {
    const n = round.hats
    let insert = -1
    if (r > 0) {
      // 加帽：新帽落进 0..旧帽数 任一位置，旧帽保持先后顺序往后让
      insert = Math.floor(next() * n) % n
      pos = [...pos.map(p => (p >= insert ? p + 1 : p)), insert]
    }
    const start = pos
    let best: { moves: Move[]; at: number[][] } | null = null
    for (let tries = 0; tries < TRIES && !best; tries++) {
      const moves: Move[] = []
      const at = [start]
      let p = start
      const kinds = planKinds(r, n, next)
      // 第 2、3 轮的第一个假动作骗的就是白鸽那顶
      const lure = KIND_MIN[r][3] > 0 ? kinds.indexOf('feint') : -1
      for (let k = 0; k < round.moves; k++) {
        let m = makeMove(kinds[k], n, p[DOVE_HAT], next, k === lure)
        if (k >= 2 && sameMove(m, moves[k - 1]) && sameMove(m, moves[k - 2])) m = makeMove('swap', n, -1, next)
        moves.push(m)
        p = applyMove(p, m)
        at.push(p)
      }
      const touched = moves.filter((m, k) => touches(m, at[k][DOVE_HAT])).length
      const late = moves.slice(-3).some((m, j) => touches(m, at[moves.length - 3 + j][DOVE_HAT]))
      const moved = p[DOVE_HAT] !== start[DOVE_HAT]
      const count = (k: MoveKind) => moves.filter(m => m.kind === k).length
      const doveFeint = moves.some((m, k) => m.kind === 'feint' && m.legs.some(l => l.from === at[k][DOVE_HAT]))
      const [dMin, cMin, fMin, dfMin] = KIND_MIN[r]
      const ok = touched >= DOVE_TOUCH_MIN[r] && late && (r === 0 || moved) &&
        count('double') >= dMin && count('cycle') >= cMin && count('feint') >= fMin && (dfMin === 0 || doveFeint)
      if (ok || tries === TRIES - 1) best = { moves, at }
    }
    rounds.push({ hats: n, insert, moves: best!.moves, at: best!.at })
    pos = best!.at[best!.at.length - 1]
  })
  return { seed: s, rounds }
}

/** 第 r 轮揭晓时白鸽所在位置。 */
export function doveAnswer(plan: DovePlan, r: number): number {
  const at = plan.rounds[r].at
  return at[at.length - 1][DOVE_HAT]
}

export type DovePhase = 'hover' | 'open' | 'respace' | 'shuffle' | 'guess' | 'reveal' | 'gap' | 'perch' | 'done'
export interface DoveBeat {
  readonly phase: DovePhase
  /** 第几轮（0..2）；开场前后 = -1。 */
  readonly round: number
  /** 洗帽中第几手（其余 = -1）。 */
  readonly move: number
  /** 本段进度 0..1。 */
  readonly u: number
  /** 本段剩余秒数。 */
  readonly left: number
}

const seg = (phase: DovePhase, round: number, move: number, t: number, a: number, b: number): DoveBeat =>
  ({ phase, round, move, u: clamp01((t - a) / Math.max(1e-6, b - a)), left: Math.max(0, b - t) })

export function doveBeat(t: number): DoveBeat {
  if (t < 0) return seg('hover', -1, -1, t, t, 0)
  if (t < openS) return seg('open', -1, -1, t, 0, openS)
  for (let r = 0; r < roundTimes.length; r++) {
    const k = roundTimes[r]
    if (t < k.moving) return seg('respace', r, -1, t, k.start, k.moving)
    if (t < k.shuffled) {
      let m = k.moveAt.length - 1
      while (m > 0 && t < k.moveAt[m]) m--
      return seg('shuffle', r, m, t, k.moveAt[m], k.moveAt[m] + moveS(r, m))
    }
    if (t < k.guessed) return seg('guess', r, -1, t, k.shuffled, k.guessed)
    if (t < k.revealed) return seg('reveal', r, -1, t, k.guessed, k.revealed)
    if (t < k.end) return seg(r === roundTimes.length - 1 ? 'perch' : 'gap', r, -1, t, k.revealed, k.end)
  }
  return seg('done', -1, -1, t, doveSeconds, doveSeconds)
}

/** 开猜中的轮次（-1 = 不在猜测窗）。 */
export function guessRound(t: number): number {
  const b = doveBeat(t)
  return b.phase === 'guess' ? b.round : -1
}

/** t 时刻桌上几顶帽（加帽换位时已算上新帽）。 */
export function hatsAt(t: number): number {
  const b = doveBeat(t)
  return b.round >= 0 ? DOVE_ROUNDS[b.round].hats : b.phase === 'done' ? DOVE_ROUNDS[DOVE_ROUNDS.length - 1].hats : 3
}

/** 一顶帽子的位姿（大厅局部系）：帽口中心 x / y / z，绕竖轴转角，lift = 离桌高，scale 0 = 不在桌上，tilt = 揭帽时帽口朝观众翻。 */
export interface HatPose {
  x: number
  y: number
  z: number
  spin: number
  lift: number
  scale: number
  tilt: number
}

/**
 * 走位一段：先侧移出列（往右挪的从前面绕、往左挪的从后面绕）、再横移、再归位；隔位越远绕得越深越高。
 * feint = 假动作：出列后横移过交叉点到 78% 停一下，再原路退回、归位。
 */
function legPose(n: number, leg: Leg, u: number, feint: boolean, out: HatPose) {
  const dist = Math.abs(leg.to - leg.from)
  const side = leg.to > leg.from ? 1 : -1
  const depth = dist >= 2 ? 0.46 : 0.3
  let xu: number, zu: number
  if (feint) {
    xu = u < 0.45 ? 0.78 * smooth((u - 0.1) / 0.35) : u < 0.55 ? 0.78 : 0.78 * (1 - smooth((u - 0.55) / 0.35))
    zu = smooth(u / 0.2) * (1 - smooth((u - 0.85) / 0.15))
  } else {
    xu = smooth((u - 0.15) / 0.7)
    zu = smooth(u / 0.3) * (1 - smooth((u - 0.7) / 0.3))
  }
  out.x = lerp(spotX(n, leg.from), spotX(n, leg.to), xu)
  out.z = table.z + side * depth * zu
  out.lift = (dist >= 2 ? 0.14 : 0.05) * zu
  out.spin = side * 0.5 * zu
}

/** 第 r 轮开洗前 hat 号帽的位置（本轮新加的帽 = 新位置）。 */
function startSpot(plan: DovePlan, r: number, hat: number): number {
  return plan.rounds[r].at[0][hat]
}

/** t 时刻 hat 号帽的位姿（写 out 并返回）。不在桌上的帽 scale = 0。 */
export function hatPose(plan: DovePlan, t: number, hat: number, out: HatPose): HatPose {
  const b = doveBeat(t)
  out.spin = 0
  out.z = table.z
  out.lift = 0
  out.scale = 1
  out.tilt = 0
  if (b.phase === 'hover' || b.phase === 'open') {
    // 三顶悬在各自位置上方缓缓转；白鸽落桌后落下扣住
    out.x = spotX(3, Math.min(hat, 2))
    const bob = 0.03 * Math.sin(t * 2.1 + hat * 2.1)
    const down = smooth((t - OPEN.land) / (OPEN.coverTo - OPEN.land))
    out.lift = (hoverY + bob) * (1 - down)
    out.spin = (1 - down) * (t * 0.7 + hat * 2.09)
    out.scale = hat < 3 ? 1 : 0
  } else if (b.phase === 'done') {
    // 下一幕开头：五顶一起升空转着缩没（一团烟收走）
    const last = plan.rounds[plan.rounds.length - 1]
    const n = last.hats
    out.x = spotX(n, last.at[last.at.length - 1][hat])
    const u = clamp01((t - doveSeconds) / 0.8)
    out.lift = (hoverY + 0.25) * smooth(u)
    out.spin = u * 6
    out.scale = 1 - smooth((u - 0.5) / 0.5)
  } else {
    const r = b.round
    const rp = plan.rounds[r]
    const n = rp.hats
    if (hat >= n) {
      out.x = spotX(n, n - 1)
      out.scale = 0
    } else if (b.phase === 'respace') {
      const prev = plan.rounds[r - 1]
      const to = startSpot(plan, r, hat)
      if (hat >= prev.hats) {
        // 新帽从半空转着落进空位：旧帽先让开（前 70%），新帽后落（后 70%）
        const k = smooth((b.u - 0.3) / 0.7)
        out.x = spotX(n, to)
        out.lift = hoverY * (1 - k)
        out.spin = (1 - k) * 5
      } else {
        out.x = lerp(spotX(prev.hats, prev.at[prev.at.length - 1][hat]), spotX(n, to), smooth(b.u / 0.7))
      }
    } else if (b.phase === 'shuffle') {
      const m = rp.moves[b.move]
      const from = rp.at[b.move][hat]
      const leg = m.legs.find(l => l.from === from)
      if (leg) legPose(n, leg, b.u, m.kind === 'feint', out)
      else out.x = spotX(n, from)
    } else {
      out.x = spotX(n, rp.at[rp.at.length - 1][hat])
      if (b.phase === 'reveal') {
        // 0–0.25 抬起，停住，0.8–1 落回；帽口朝观众翻一点，看得见帽里有没有白鸽
        const up = smooth(b.u / 0.25) * (1 - smooth((b.u - 0.8) / 0.2))
        out.lift = up * (hat === DOVE_HAT ? liftDove : liftEmpty)
        out.tilt = -0.5 * up
      }
    }
  }
  out.y = table.top + out.lift
  return out
}

/** 白鸽：位置（脚底）、朝向、扇翅 0..1、是否露在外面。 */
export interface DovePose {
  x: number
  y: number
  z: number
  yaw: number
  flap: number
  visible: boolean
}

/** 开场白鸽从魔术师空手里冒出来的位置（举杖手前上方）。 */
export const dovePalm = { x: magician.x + 0.3, y: stageTop + 1.3, z: magician.z + 0.42 }
/** 末轮之后白鸽歇脚处：大变活人柜顶（由调用方给，避免本模块依赖柜子摆位）。 */
export interface Perch {
  readonly x: number
  readonly y: number
  readonly z: number
}

/**
 * 本幕内白鸽位姿（t ≤ doveSeconds；之后歇在 perch）。扣在帽下（洗帽 / 猜测 / 加帽换位）时 visible = false。
 */
export function dovePose(plan: DovePlan, t: number, perch: Perch, out: DovePose): DovePose {
  const b = doveBeat(t)
  out.yaw = 0
  out.flap = 0
  out.z = table.z
  out.visible = true
  const mid = spotX(3, 1)
  if (b.phase === 'hover' || (b.phase === 'open' && t < OPEN.puff)) {
    out.x = dovePalm.x
    out.y = dovePalm.y
    out.z = dovePalm.z
    out.visible = false
    return out
  }
  if (b.phase === 'open') {
    if (t < OPEN.leave) {
      // 手心一团烟里冒出来：先扑两下翅膀
      out.x = dovePalm.x
      out.y = dovePalm.y + 0.05 * Math.sin(Math.PI * clamp01((t - OPEN.puff) / 0.3))
      out.z = dovePalm.z
      const f1 = clamp01((t - OPEN.puff) / 0.5), f2 = clamp01((t - OPEN.puff - 0.7) / 0.4)
      out.flap = Math.max(Math.sin(Math.PI * f1), Math.sin(Math.PI * f2))
      out.yaw = 0.4 * Math.sin(t * 1.3)
      return out
    }
    if (t < OPEN.land) {
      const k = smooth((t - OPEN.leave) / (OPEN.land - OPEN.leave))
      out.x = lerp(dovePalm.x, mid, k)
      out.y = lerp(dovePalm.y, table.top, k) + 0.35 * Math.sin(Math.PI * k)
      out.z = lerp(dovePalm.z, table.z, k)
      out.flap = 1
      out.yaw = Math.atan2(mid - dovePalm.x, table.z - dovePalm.z)
      return out
    }
    out.x = mid
    out.y = table.top
    out.yaw = 0.3 * Math.sin(t * 0.9)
    out.visible = t < OPEN.coverTo - 0.05
    return out
  }
  if (b.phase === 'done') {
    out.x = perch.x
    out.y = perch.y
    out.z = perch.z
    out.yaw = 0.6 + 0.3 * Math.sin(t * 0.7)
    return out
  }
  const r = b.round
  const rp = plan.rounds[r]
  const n = rp.hats
  const ans = spotX(n, doveAnswer(plan, r))
  if (b.phase === 'reveal' || b.phase === 'perch') {
    out.x = ans
    out.y = table.top
    if (b.phase === 'reveal') {
      const show = clamp01((b.u - 0.12) / 0.15) * (r === plan.rounds.length - 1 ? 1 : 1 - clamp01((b.u - 0.86) / 0.1))
      out.visible = show > 0
      // 帽子抬起时白鸽蹦起扑翅
      const hop = Math.sin(Math.PI * clamp01((b.u - 0.15) / 0.5))
      out.y += 0.16 * hop
      out.flap = hop
      return out
    }
    // 末轮揭晓后飞上柜顶
    const k = smooth(b.u)
    out.x = lerp(ans, perch.x, k)
    out.y = lerp(table.top, perch.y, k) + 0.4 * Math.sin(Math.PI * k)
    out.z = lerp(table.z, perch.z, k)
    out.flap = b.u < 0.95 ? 1 : 0
    out.yaw = Math.atan2(perch.x - ans, perch.z - table.z)
    return out
  }
  // 扣在帽下：跟着 1 号帽走，不画
  const p = b.phase === 'respace' ? rp.at[0][DOVE_HAT] : b.phase === 'shuffle' ? rp.at[b.move][DOVE_HAT] : doveAnswer(plan, r)
  out.x = spotX(n, p)
  out.y = table.top
  out.visible = false
  return out
}

/** 本机玩家押帽：每轮押了哪个位置（-1 = 没押）与是否已结算。 */
export interface DoveGuesses {
  picks: number[]
  hits: number
  settled: boolean[]
}
export function createDoveGuesses(): DoveGuesses {
  return { picks: DOVE_ROUNDS.map(() => -1), hits: 0, settled: DOVE_ROUNDS.map(() => false) }
}

/** 在猜测窗里押位置（0..本轮帽数-1）；不在窗内或位置非法返回 false。窗内可改押。 */
export function pickHat(g: DoveGuesses, t: number, pos: number): boolean {
  const r = guessRound(t)
  if (r < 0 || !Number.isInteger(pos) || pos < 0 || pos >= DOVE_ROUNDS[r].hats) return false
  g.picks[r] = pos
  return true
}

export interface DoveSettled {
  readonly round: number
  readonly hit: boolean
  readonly pick: number
  readonly answer: number
}

/** 推进结算：返回本帧刚揭晓的轮次结果（同一轮只返回一次），没有新揭晓返回 null。 */
export function settleDove(g: DoveGuesses, plan: DovePlan, t: number): DoveSettled | null {
  for (let r = 0; r < DOVE_ROUNDS.length; r++) {
    if (g.settled[r] || t < roundTimes[r].guessed) continue
    g.settled[r] = true
    const a = doveAnswer(plan, r)
    const hit = g.picks[r] === a
    if (hit) g.hits++
    return { round: r, hit, pick: g.picks[r], answer: a }
  }
  return null
}

/** 帽檐直径（测试用：两顶帽心间距不低于它才不重叠）。 */
export const brimGap = hatSize.brim * 2
