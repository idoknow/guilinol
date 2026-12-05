/**
 * IDOK-644 V1 跟彩车（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 梦幻世界主路巡游：彩车从一头的停车位沿园路开到另一头，下一局反着开回来。
 * 车尾后面的路面亮一组「队形圈」，换阵时大家散开去抢新圈，哨响时站在圈里的定格得分。
 *
 * - 每阵先亮圈 runS 秒：走进空圈按 F 入位（一阵只能入一次，入了就跟着圈走）；0 号圈是金色 C 位。
 * - 哨响：在圈里的得分（普通 1 / C 位 3），记这一阵满员率；停 holdS 秒后换下一阵。
 * - 「少一个圈」的阵（PARADE.short）：圈比人少一个，抢不到的这阵不得分。
 * - 收队：全程平均满员率（热度）≥ teamHeat → 全员加 teamBonus 张奖券；终点放彩纸，热度越高越多。
 * - NPC：看清新阵要一会儿，挑最近的空圈（好手会去抢 C 位），路程秒数由宿主报；到了被人占了就改去别的空圈。
 * - 同 seed + 同输入序列 → 同结果（NPC 判断走种子随机数）。
 */
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

export type ParadeShape = 'block' | 'twin' | 'goose' | 'snake' | 'flower'

export const PARADE = {
  /** 彩车半长 / 半宽（米）。 */
  floatHL: 2.9,
  floatHW: 1.3,
  /** 车尾到第一排圈。 */
  gapM: 1.5,
  /** 开局：彩车起步、亮第一阵前。 */
  leadS: 3,
  /** 每阵：亮圈抢位 / 哨响后定格。 */
  runS: 6.5,
  holdS: 2.5,
  /** 起步 / 进站缓加减速（秒）。 */
  easeS: 3,
  /** 到站后放彩纸、收队。 */
  finS: 4,
  formations: ['block', 'goose', 'twin', 'snake', 'flower', 'goose'] as readonly ParadeShape[],
  /** 第几阵（0 起）圈比人少一个（人数 ≥ 3 才少）。 */
  short: [3, 5] as readonly number[],
  /** 站进圈心多近能按 F 入位（米）。 */
  slotR: 0.8,
  points: { ring: 1, c: 3 },
  maxSlots: 12,
  /** 平均热度 ≥ 这个：全员加奖。 */
  teamHeat: 0.8,
  teamBonus: 2,
  bot: {
    /** 看清新阵秒数（另加反应 × 1.5）。 */
    readS: [0.7, 1.8] as const,
    /** 每阵发呆走慢的概率、多耽误几秒。 */
    dawdle: 0.08,
    dawdleS: [2.5, 4.5] as const,
    /** 好手（准度 ≥ cAim）在 C 位比最近的圈多花 ≤ cExtraS 秒时去抢 C 位。 */
    cAim: 0.7,
    cExtraS: 1.4,
    /** 撞圈（到了被占）后重新挑圈的反应。 */
    retryS: 0.45,
    /** 宿主没报路程时按这个算。 */
    travelS: 2.5,
  },
} as const

export const PARADE_ROOM: RoomRules = { min: 3, max: PARADE.maxSlots, spectators: 12, lobbyS: 8, countdownS: 3.5, resultS: 6, npcFill: 8, lateJoin: false }

// ── 路线 ──

export type XZ = readonly [number, number]

export interface RoutePose {
  readonly x: number
  readonly z: number
  /** 前进方向（单位）。 */
  readonly hx: number
  readonly hz: number
}

export interface ParadeRoute {
  readonly pts: readonly XZ[]
  /** 各点累计弧长。 */
  readonly cum: readonly number[]
  readonly length: number
  /** 弧长 s 处的位置与前进方向；s 超出两端沿端点切线外推。 */
  at(s: number): RoutePose
  /** 离 (x, z) 最近的弧长。 */
  project(x: number, z: number): number
}

/** Chaikin 倒角（保留两端点）：折线拐角磨圆，彩车转弯不突变、队形横排不交叉。 */
export function chaikin(pts: readonly XZ[], iters: number): XZ[] {
  let p: XZ[] = [...pts]
  for (let k = 0; k < iters; k++) {
    if (p.length < 3) break
    const q: XZ[] = [p[0]]
    for (let i = 0; i + 1 < p.length; i++) {
      const [ax, az] = p[i]
      const [bx, bz] = p[i + 1]
      if (i > 0) q.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25])
      if (i + 2 < p.length) q.push([ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75])
    }
    q.push(p[p.length - 1])
    p = q
  }
  return p
}

export function makeRoute(raw: readonly XZ[], iters = 3): ParadeRoute {
  const pts = chaikin(raw, iters)
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const length = cum[cum.length - 1]
  const dirOf = (i: number): [number, number] => {
    const dx = pts[i + 1][0] - pts[i][0]
    const dz = pts[i + 1][1] - pts[i][1]
    const l = Math.hypot(dx, dz) || 1
    return [dx / l, dz / l]
  }
  const at = (s: number): RoutePose => {
    const n = pts.length
    if (s <= 0) {
      const [hx, hz] = dirOf(0)
      return { x: pts[0][0] + hx * s, z: pts[0][1] + hz * s, hx, hz }
    }
    if (s >= length) {
      const [hx, hz] = dirOf(n - 2)
      return { x: pts[n - 1][0] + hx * (s - length), z: pts[n - 1][1] + hz * (s - length), hx, hz }
    }
    let lo = 0
    let hi = n - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (cum[mid] <= s) lo = mid
      else hi = mid
    }
    const seg = cum[lo + 1] - cum[lo] || 1
    const t = (s - cum[lo]) / seg
    const [hx, hz] = dirOf(lo)
    return { x: pts[lo][0] + (pts[lo + 1][0] - pts[lo][0]) * t, z: pts[lo][1] + (pts[lo + 1][1] - pts[lo][1]) * t, hx, hz }
  }
  const project = (x: number, z: number) => {
    let best = 0
    let bd = Infinity
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i]
      const dx = pts[i + 1][0] - ax
      const dz = pts[i + 1][1] - az
      const L2 = dx * dx + dz * dz || 1
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2))
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t)
      if (d < bd) {
        bd = d
        best = cum[i] + (cum[i + 1] - cum[i]) * t
      }
    }
    return best
  }
  return { pts, cum, length, at, project }
}

/** 一趟：路线（带两头尾巴）+ 彩车起止弧长（from < to）。 */
export interface ParadeCourse {
  readonly route: ParadeRoute
  readonly from: number
  readonly to: number
}

/**
 * 路线原始折线 raw（A 尾 … A 站 … 园路 … B 站 … B 尾）+ 两站点 → 正反两趟。
 * dir 0 = A → B；1 = B → A（折线整条反过来，尾巴互换）。
 */
export function paradeCourse(raw: readonly XZ[], a: XZ, b: XZ, dir: 0 | 1): ParadeCourse {
  const route = makeRoute(dir === 0 ? raw : [...raw].reverse())
  const [p, q] = dir === 0 ? [a, b] : [b, a]
  return { route, from: route.project(p[0], p[1]), to: route.project(q[0], q[1]) }
}

/** 一趟总行驶秒数（开局 + 各阵；最后一阵定格完正好进站）。 */
export const travelS = () => PARADE.leadS + PARADE.formations.length * (PARADE.runS + PARADE.holdS)
/** 一局总长。 */
export const paradeS = () => travelS() + PARADE.finS

/** 彩车 t 秒走到的弧长：缓起 → 匀速 → 缓停（梯形速度）。 */
export function floatS(c: ParadeCourse, t: number): number {
  const D = c.to - c.from
  const T = travelS()
  const a = PARADE.easeS
  const v = D / (T - a)
  const tt = Math.max(0, Math.min(T, t))
  let s: number
  if (tt < a) s = (v * tt * tt) / (2 * a)
  else if (tt <= T - a) s = v * (tt - a / 2)
  else s = D - (v * (T - tt) * (T - tt)) / (2 * a)
  return c.from + s
}

/** 匀速段车速（m/s）。 */
export const cruiseV = (c: ParadeCourse) => (c.to - c.from) / (travelS() - PARADE.easeS)

// ── 队形 ──

/** 队形圈：lat = 横向（米，+ = 前进方向右手），back = 离车尾后第一排多远（米）。下标 0 = C 位。 */
export interface SlotLocal {
  readonly lat: number
  readonly back: number
}

const ROW = 1.4
const COL = 1.3

function shapeAll(shape: ParadeShape): SlotLocal[] {
  const s = (lat: number, back: number): SlotLocal => ({ lat, back })
  switch (shape) {
    case 'block': {
      const out: SlotLocal[] = []
      for (let r = 0; r < 4; r++) for (const c of [0, -1, 1]) out.push(s(c * COL, r * ROW))
      return out
    }
    case 'twin': {
      const out = [s(0, 0)]
      for (let r = 0; r < 6; r++) for (const c of [-0.9, 0.9]) out.push(s(c, 1.3 + r * 1.3))
      return out
    }
    case 'goose':
      return [s(0, 0), s(-0.9, 1), s(0.9, 1), s(-1.8, 2), s(1.8, 2), s(0, 3), s(-0.9, 4), s(0.9, 4), s(-1.8, 5), s(1.8, 5), s(0, 6), s(-0.9, 7)]
    case 'snake':
      return Array.from({ length: 12 }, (_, k) => s(0, k * 1.3))
    case 'flower': {
      // C 在花心；花瓣绕一圈，其余在后面补一排
      const cb = 2.6
      const r = 1.75
      const out = [s(0, cb)]
      const p = 8
      for (let j = 0; j < p; j++) out.push(s(r * Math.sin((j * Math.PI * 2) / p), cb - r * Math.cos((j * Math.PI * 2) / p)))
      for (const c of [0, -1, 1]) out.push(s(c * COL, cb + r + 1.4))
      return out
    }
  }
}

/** 某阵 m 个圈（局部）：按优先顺序取前 m 个；花瓣按 m 均分一圈。 */
export function shapeSlots(shape: ParadeShape, m: number): SlotLocal[] {
  const k = Math.max(0, Math.min(PARADE.maxSlots, m))
  if (shape === 'flower') {
    const cb = 2.6
    const r = 1.75
    const p = Math.min(8, Math.max(0, k - 1))
    const out: SlotLocal[] = k > 0 ? [{ lat: 0, back: cb }] : []
    for (let j = 0; j < p; j++) out.push({ lat: r * Math.sin((j * Math.PI * 2) / p), back: cb - r * Math.cos((j * Math.PI * 2) / p) })
    const tail = [0, -1, 1]
    for (let j = 0; out.length < k; j++) out.push({ lat: tail[j] * COL, back: cb + r + 1.4 })
    return out
  }
  return shapeAll(shape).slice(0, k)
}

/** 这一阵几个圈：人数 n（少圈阵少一个，n ≥ 3 才少）。 */
export function slotCount(round: number, n: number): number {
  const m = Math.min(PARADE.maxSlots, n)
  return PARADE.short.includes(round) && n >= 3 ? m - 1 : m
}

export interface Spot {
  readonly x: number
  readonly z: number
  /** 朝向（atan2(dx, dz)）= 彩车前进方向。 */
  readonly face: number
}

/** 局部圈 → 世界（车心在弧长 sf）。 */
export function slotWorld(c: ParadeCourse, sf: number, l: SlotLocal): Spot {
  const p = c.route.at(sf - PARADE.floatHL - PARADE.gapM - l.back)
  // 右手 = 前进方向顺时针转 90°（俯视 +z 朝上时）：(hz, −hx)
  return { x: p.x + p.hz * l.lat, z: p.z - p.hx * l.lat, face: Math.atan2(p.hx, p.hz) }
}

/** 大厅站位 = 车停站时第一阵（方阵）的圈位。 */
export function homeSpot(c: ParadeCourse, i: number): Spot {
  const all = shapeAll(PARADE.formations[0])
  return slotWorld(c, c.from, all[Math.max(0, Math.min(all.length - 1, i))])
}

/** 车心在 sf 时的车身四角外 pad 米内（玩家推出车身用）。 */
export function inFloat(c: ParadeCourse, sf: number, x: number, z: number, pad = 0): boolean {
  const p = c.route.at(sf)
  const dx = x - p.x
  const dz = z - p.z
  const along = dx * p.hx + dz * p.hz
  const side = dx * p.hz - dz * p.hx
  return Math.abs(along) <= PARADE.floatHL + pad && Math.abs(side) <= PARADE.floatHW + pad
}

// ── 一局 ──

export type ParadePhase = 'lead' | 'run' | 'hold' | 'fin' | 'done'

export type ParadeFx =
  /** 换阵：m 个圈，short = 少圈阵。 */
  | { readonly kind: 'form'; readonly round: number; readonly shape: ParadeShape; readonly m: number; readonly short: boolean }
  | { readonly kind: 'claim'; readonly id: string; readonly slot: number }
  /** 哨响：在圈里的人（按圈号）、这阵满员率。 */
  | { readonly kind: 'whistle'; readonly round: number; readonly posed: readonly string[]; readonly heat: number }
  /** 到站：全程平均热度。 */
  | { readonly kind: 'finale'; readonly heat: number }

export interface ParadeGame extends Minigame<number, ParadeFx> {
  readonly phase: ParadePhase
  readonly clock: number
  readonly course: ParadeCourse
  /** 彩车此刻弧长 / 位姿。 */
  floatAt(): number
  floatPose(): RoutePose
  /** 当前阵（lead / fin / done 为 null）。 */
  formation(): { readonly shape: ParadeShape; readonly m: number; readonly short: boolean } | null
  /** 当前阵第 i 个圈此刻的世界位置；没有返回 null。 */
  slot(i: number): Spot | null
  /** 第 i 个圈谁站着；空 null。 */
  holder(i: number): string | null
  /** 某人本阵站的圈；没有 −1。 */
  slotOf(id: string): number
  /** NPC 本阵要去的圈；没定 / 不是 NPC −1。 */
  aim(id: string): number
  /** (x, z) 够得着的最近空圈；没有 −1。 */
  freeNear(x: number, z: number): number
  /** 已响过哨的平均满员率（0..1；一阵没响 0）。 */
  heat(): number
  /** 本局定格几次。 */
  posed(id: string): number
  /** 本局站过几次 C 位。 */
  centers(id: string): number
  phaseLeft(): number
  timeLeft(): number
}

export interface ParadeOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
  readonly course: ParadeCourse
  /** NPC 从现在的位置走到第 slot 个圈要几秒（宿主按实际位置算）。 */
  readonly travelS?: (id: string, slot: number) => number
}

interface Bot {
  readonly skill: BotSkill
  /** 本阵：看清阵形的时刻 / 要去的圈 / 到圈时刻 / 发呆多耽误。 */
  decideAt: number
  slot: number
  arriveAt: number
  slow: number
}

/** 全员加奖（热度够）。 */
export const paradeTeamBonus = (heat: number) => (heat >= PARADE.teamHeat ? PARADE.teamBonus : 0)

export function createParade(o: ParadeOptions): ParadeGame {
  const P = PARADE
  const ids = [...o.ids]
  const rng = mulberry32(o.seed)
  const course = o.course
  const rounds = P.formations.length
  const board = createScoreBoard(ids)
  const bots = new Map<string, Bot>()
  for (const id of ids) if (o.bots.has(id)) bots.set(id, { skill: pickSkill(rng), decideAt: Infinity, slot: -1, arriveAt: Infinity, slow: 0 })
  const travel = o.travelS ?? (() => P.bot.travelS)
  const out = new Set<string>()
  const poses = new Map<string, number>(ids.map(id => [id, 0]))
  const cs = new Map<string, number>(ids.map(id => [id, 0]))
  const heats: number[] = []
  const pending: MinigameEvent<ParadeFx>[] = []
  /** 圈 → 谁；人 → 圈。 */
  let holders: (string | null)[] = []
  const at = new Map<string, number>()
  let locals: SlotLocal[] = []
  let phase: ParadePhase = 'lead'
  let round = 0
  let clock = 0
  let phaseEnd: number = P.leadS
  let done = false

  const live = () => ids.filter(id => !out.has(id))
  const free = (i: number) => i >= 0 && i < holders.length && holders[i] === null

  const claim = (id: string, i: number) => {
    holders[i] = id
    at.set(id, i)
    pending.push({ type: 'fx', fx: { kind: 'claim', id, slot: i } })
  }

  /** NPC 挑圈：没人要的空圈里路程最短；好手在 C 位不太远时抢 C 位；少数时候不管别人要不要。 */
  const choose = (id: string, b: Bot): number => {
    const taken = new Set<number>()
    for (const [oid, ob] of bots) if (oid !== id && !out.has(oid) && ob.slot >= 0 && !at.has(oid)) taken.add(ob.slot)
    const ignore = rng() < 0.25
    let best = -1
    let bt = Infinity
    for (let i = 0; i < holders.length; i++) {
      if (!free(i) || (!ignore && taken.has(i))) continue
      const t = travel(id, i)
      if (t < bt) {
        bt = t
        best = i
      }
    }
    if (best < 0) for (let i = 0; i < holders.length; i++) if (free(i)) return i
    if (best > 0 && free(0) && b.skill.aim >= P.bot.cAim && (ignore || !taken.has(0)) && travel(id, 0) <= bt + P.bot.cExtraS) return 0
    return best
  }

  const form = () => {
    round++
    phase = 'run'
    const t0 = phaseEnd
    phaseEnd = t0 + P.runS
    const k = round - 1
    const shape = P.formations[k]
    const m = slotCount(k, live().length)
    locals = shapeSlots(shape, m)
    holders = Array.from({ length: m }, () => null)
    at.clear()
    for (const [id, b] of bots) {
      b.slot = -1
      b.arriveAt = Infinity
      b.slow = rng() < P.bot.dawdle ? between(rng, P.bot.dawdleS[0], P.bot.dawdleS[1]) : 0
      b.decideAt = out.has(id) ? Infinity : t0 + between(rng, P.bot.readS[0], P.bot.readS[1]) + b.skill.react * 1.5
    }
    pending.push({ type: 'round', round, rounds })
    pending.push({ type: 'fx', fx: { kind: 'form', round, shape, m, short: m < Math.min(P.maxSlots, live().length) } })
  }

  const whistle = () => {
    phase = 'hold'
    phaseEnd = phaseEnd + P.holdS
    const posed: string[] = []
    holders.forEach((id, i) => {
      if (!id || out.has(id)) return
      posed.push(id)
      poses.set(id, (poses.get(id) ?? 0) + 1)
      if (i === 0) cs.set(id, (cs.get(id) ?? 0) + 1)
      const d = i === 0 ? P.points.c : P.points.ring
      pending.push({ type: 'score', id, delta: d, total: board.add(id, d) })
    })
    const heat = holders.length ? posed.length / holders.length : 0
    heats.push(heat)
    pending.push({ type: 'fx', fx: { kind: 'whistle', round, posed, heat } })
  }

  const meanHeat = () => (heats.length ? heats.reduce((a, b) => a + b, 0) / heats.length : 0)
  const sf = () => floatS(course, clock)

  return {
    players: ids,
    get round() {
      return round
    },
    rounds,
    get done() {
      return done
    },
    get phase() {
      return phase
    },
    get clock() {
      return clock
    },
    course,
    step(dt) {
      if (done) return []
      clock += dt
      if (phase === 'run') {
        // NPC：看清阵形 → 挑圈 → 宿主报路程 → 到点入位；到了被占就重挑。
        const due: [string, Bot][] = []
        for (const [id, b] of bots) {
          if (out.has(id) || at.has(id)) continue
          if (b.slot < 0 && clock >= b.decideAt) {
            b.slot = choose(id, b)
            b.arriveAt = b.slot >= 0 ? b.decideAt + Math.max(0.3, travel(id, b.slot)) + b.slow : Infinity
            b.slow = 0
          }
          if (b.slot >= 0 && b.arriveAt <= Math.min(clock, phaseEnd)) due.push([id, b])
        }
        due.sort((p, q) => p[1].arriveAt - q[1].arriveAt)
        for (const [id, b] of due) {
          if (free(b.slot)) claim(id, b.slot)
          else {
            b.decideAt = b.arriveAt + P.bot.retryS
            b.slot = -1
            b.arriveAt = Infinity
          }
        }
        if (clock >= phaseEnd) whistle()
      } else if (phase === 'lead' || phase === 'hold') {
        if (clock >= phaseEnd) {
          if (round < rounds) form()
          else {
            phase = 'fin'
            phaseEnd = travelS() + P.finS
            locals = []
            holders = []
            at.clear()
            pending.push({ type: 'fx', fx: { kind: 'finale', heat: meanHeat() } })
          }
        }
      } else if (phase === 'fin' && clock >= phaseEnd) {
        phase = 'done'
        done = true
        pending.push({ type: 'done', rows: board.rows() })
      }
      return pending.splice(0)
    },
    input(id, i) {
      if (phase !== 'run' || bots.has(id) || out.has(id) || !ids.includes(id)) return false
      if (!Number.isInteger(i) || !free(i) || at.has(id)) return false
      claim(id, i)
      return true
    },
    drop(id) {
      out.add(id)
      const i = at.get(id)
      if (i !== undefined) {
        holders[i] = null
        at.delete(id)
      }
      const b = bots.get(id)
      if (b) b.slot = -1
    },
    scores: () => board.rows(),
    floatAt: sf,
    floatPose: () => course.route.at(sf()),
    formation() {
      if (phase !== 'run' && phase !== 'hold') return null
      const k = round - 1
      return { shape: P.formations[k], m: holders.length, short: holders.length < Math.min(P.maxSlots, live().length) }
    },
    slot(i) {
      if ((phase !== 'run' && phase !== 'hold') || i < 0 || i >= locals.length) return null
      return slotWorld(course, sf(), locals[i])
    },
    holder: i => holders[i] ?? null,
    slotOf: id => at.get(id) ?? -1,
    aim(id) {
      const b = bots.get(id)
      if (!b || phase !== 'run') return -1
      return at.get(id) ?? b.slot
    },
    freeNear(x, z) {
      if (phase !== 'run') return -1
      let best = -1
      let bd: number = P.slotR
      const s = sf()
      for (let i = 0; i < locals.length; i++) {
        if (!free(i)) continue
        const p = slotWorld(course, s, locals[i])
        const d = Math.hypot(x - p.x, z - p.z)
        if (d <= bd) {
          bd = d
          best = i
        }
      }
      return best
    },
    heat: meanHeat,
    posed: id => poses.get(id) ?? 0,
    centers: id => cs.get(id) ?? 0,
    phaseLeft: () => (done ? 0 : Math.max(0, phaseEnd - clock)),
    timeLeft: () => (done ? 0 : Math.max(0, paradeS() - clock)),
  }
}
