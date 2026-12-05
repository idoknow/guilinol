/**
 * IDOK-644 V1 丢沙包（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 欢乐中国城西湖岸草坪：10 m × 5.2 m 场子，两头各站一个扔沙包的小孩，一只沙包来回扔。
 * - 场里的人躲：沙包擦身 0.45 m 内、高度在身上 = 挨一包，掉一条命；两条命起，挨光出局，走到场边看。
 * - 沙包朝自己飞来、离身 1.5 m 内按 F = 接住：+1 命（最多 3）+3 分，顺手抛给对面。
 * - 每扔完一包，还在场里的人 +1 分；限时 40 s，只剩一人时提前收局，留到最后的 +5。
 * - 扔的人挑场里的人瞄（真人权重高），按目标跑动方向提前量瞄；越到后面扔得越快。
 * - 坐标全用场地系：a = 沿长轴（−5…5），b = 横向（−2.6…2.6）；宿主负责世界坐标换算。
 * - 同 seed + 同输入序列 → 同结果。
 */
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

export const DODGE = {
  /** 场子半长 / 半宽。 */
  halfA: 5,
  halfB: 2.6,
  /** 扔的人站在端线外。 */
  throwA: 6.2,
  timeS: 40,
  readyS: 1.6,
  lives: 2,
  maxLives: 3,
  /** 挨中：沙包离身水平距离 / 身高范围。 */
  hitR: 0.45,
  hitY: [0.15, 1.75] as const,
  /** 接：朝自己飞、离身这么近按 F；按早了缓冲这么久。 */
  catchR: 1.5,
  catchY: [0.4, 2.0] as const,
  graceS: 0.2,
  /** 出手 / 接手高度。 */
  handY: 1.5,
  catchHandY: 1.05,
  /** 水平速度：开局 → 收局线性加快。 */
  speed: [6.5, 9] as const,
  /** 扔前停顿：开局 → 收局。 */
  holdS: [[0.9, 1.5], [0.45, 0.8]] as const,
  /** 扔的人横移速度、伸手够得着的横向距离。 */
  thrower: { speed: 3, reach: 0.9 },
  /** 挨中 / 接住后沙包抛向对面的时长。 */
  lobS: 0.9,
  /** 只瞄这个斜率以内的人（太斜扔出场外）。 */
  maxSlope: 0.6,
  pts: { dodge: 1, catch: 3, last: 5 },
  /** NPC：跑速 speed[0] + speed[1] × 准度；躲开概率 dodge[0] + dodge[1] × 准度；接住概率 catch[0] + catch[1] × 准度。 */
  bot: { speed: [3.2, 1.4] as const, react: [0.12, 0.4] as const, dodge: [0.45, 0.45] as const, catch: [0.04, 0.12] as const, wander: [1.2, 2.6] as const },
} as const

export const DODGE_ROOM: RoomRules = { min: 1, max: 8, spectators: 12, lobbyS: 8, countdownS: 3, resultS: 6, npcFill: 4, lateJoin: false }

export type DodgePhase = 'ready' | 'play' | 'done'
/** hold = 扔的人拿着；fly = 正扔（会打人）；lob = 挨中 / 接住后抛回（不打人）；ground = 掉地上等人捡。 */
export type BagState = 'hold' | 'fly' | 'lob' | 'ground'

export type DodgeInput = { readonly kind: 'pos'; readonly a: number; readonly b: number } | { readonly kind: 'catch' }

export type DodgeFx =
  | { readonly kind: 'throw'; readonly from: 0 | 1; readonly target: string }
  | { readonly kind: 'hit'; readonly id: string; readonly lives: number }
  | { readonly kind: 'catch'; readonly id: string; readonly lives: number }
  | { readonly kind: 'out'; readonly id: string }

export interface DodgeBag {
  readonly a: number
  readonly b: number
  readonly y: number
  readonly state: BagState
  /** 拿着 / 飞向哪头（0 = a 负端，1 = a 正端）。 */
  readonly side: 0 | 1
}

export interface DodgeGame extends Minigame<DodgeInput, DodgeFx> {
  readonly phase: DodgePhase
  timeLeft(): number
  pos(id: string): { readonly a: number; readonly b: number }
  lives(id: string): number
  hits(id: string): number
  catches(id: string): number
  out(id: string): boolean
  bag(): DodgeBag
  /** 扔的人横向位置（0 = a 负端，1 = a 正端）；抬手 0–1（出手那一下）。 */
  thrower(k: 0 | 1): { readonly b: number; readonly arm: number }
  /** 正朝这人飞、会擦身而过（宿主据此亮「接」提示）。 */
  aimedAt(id: string): boolean
  canCatch(id: string): boolean
}

export interface DodgeOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
}

interface Player {
  a: number
  b: number
  /** 上一步位置（估跑动速度）。 */
  pa: number
  pb: number
  va: number
  vb: number
  lives: number
  hits: number
  catches: number
  out: boolean
  /** 这包已经结算过（挨中 / 接住 / 躲过）。 */
  done: boolean
  /** 按 F 的缓冲剩余。 */
  grab: number
}

interface Bot {
  readonly skill: BotSkill
  readonly speed: number
  ta: number
  tb: number
  /** 到点换下一个闲逛点。 */
  next: number
  /** 这包：躲（定好的躲点 + 起步时刻）/ 接 / 不理。 */
  plan: { kind: 'dodge'; at: number; a: number; b: number } | { kind: 'catch' } | null
}

/** 场内站位（中间往外两排）。 */
const HOMES = [
  [-1, -0.9],
  [1, 0.9],
  [-1, 0.9],
  [1, -0.9],
  [0, -1.9],
  [0, 1.9],
  [-2.4, 0],
  [2.4, 0],
] as const
export const dodgeSpot = (i: number) => ({ a: HOMES[i % HOMES.length][0], b: HOMES[i % HOMES.length][1] })

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const inCourt = (a: number, b: number, m = 0) => Math.abs(a) <= DODGE.halfA + m && Math.abs(b) <= DODGE.halfB + m

export function createDodge(o: DodgeOptions): DodgeGame {
  const D = DODGE
  const ids = [...o.ids].slice(0, HOMES.length)
  const rng = mulberry32(o.seed)
  const board = createScoreBoard(ids)
  const dropped = new Set<string>()
  const ps = new Map<string, Player>(
    ids.map((id, i) => {
      const h = dodgeSpot(i)
      return [id, { a: h.a, b: h.b, pa: h.a, pb: h.b, va: 0, vb: 0, lives: D.lives, hits: 0, catches: 0, out: false, done: false, grab: 0 }]
    }),
  )
  const bots = new Map<string, Bot>()
  for (const id of ids) {
    if (!o.bots.has(id)) continue
    const skill = pickSkill(rng)
    const p = ps.get(id)!
    bots.set(id, { skill, speed: D.bot.speed[0] + D.bot.speed[1] * skill.aim, ta: p.a, tb: p.b, next: between(rng, 0.4, 1.4), plan: null })
  }
  let clock = 0
  let phase: DodgePhase = 'ready'
  let opened = false
  let lastTarget = ''
  let streak = 0
  const throwers: { b: number; arm: number }[] = [
    { b: 0, arm: 0 },
    { b: 0, arm: 0 },
  ]
  // 沙包：起点 (sa, sb, sy)，方向 (da, db)，水平速度 v，走了 s / 全程 len；lob 时按时长插值
  const bag = { a: -D.throwA as number, b: 0, y: D.handY as number, state: 'hold' as BagState, side: 0 as 0 | 1, hold: D.readyS + 0.4, sa: 0, sb: 0, sy: 0, da: 1, db: 0, v: 0, s: 0, len: 0, ey: 0, t: 0, dur: 0, ea: 0, eb: 0 }
  let target = ''
  const ev: MinigameEvent<DodgeFx>[] = []
  const live = () => ids.filter(id => !dropped.has(id) && !ps.get(id)!.out)
  const progress = () => clamp(clock / D.timeS, 0, 1)
  const endA = (side: 0 | 1) => (side === 1 ? D.throwA : -D.throwA)

  const award = (id: string, pts: number) => {
    if (pts) ev.push({ type: 'score', id, delta: pts, total: board.add(id, pts) })
  }
  /** 挨中 / 接住后：沙包从 (a, b, y) 抛到 side 那头扔的人手里。 */
  const lob = (a: number, b: number, y: number) => {
    const side = bag.side
    Object.assign(bag, { state: 'lob' as BagState, sa: a, sb: b, sy: y, t: 0, dur: D.lobS, ea: endA(side), eb: clamp(b, -D.halfB, D.halfB) * 0.5 })
  }
  const endThrow = () => {
    // 这包结束：没挨中的在场人 +1
    for (const id of live()) {
      const p = ps.get(id)!
      if (!p.done && inCourt(p.a, p.b, 0.3)) award(id, D.pts.dodge)
      p.done = false
    }
    for (const b of bots.values()) b.plan = null
    target = ''
  }
  const hit = (id: string, p: Player) => {
    p.lives--
    p.hits++
    p.done = true
    ev.push({ type: 'fx', fx: { kind: 'hit', id, lives: p.lives } })
    if (p.lives <= 0) {
      p.out = true
      ev.push({ type: 'fx', fx: { kind: 'out', id } })
    }
  }
  const caught = (id: string, p: Player) => {
    p.lives = Math.min(D.maxLives, p.lives + 1)
    p.catches++
    p.done = true
    p.grab = 0
    award(id, D.pts.catch)
    ev.push({ type: 'fx', fx: { kind: 'catch', id, lives: p.lives } })
  }

  /** 挑目标：场里活着的、角度不太斜；真人权重 1.5，连着瞄同一人三次就换。 */
  const pick = (side: 0 | 1): string | null => {
    const a0 = endA(side)
    const tb = throwers[side].b
    const cand: [string, number][] = []
    for (const id of live()) {
      const p = ps.get(id)!
      if (!inCourt(p.a, p.b, 0.3)) continue
      const da = Math.abs(p.a - a0)
      if (da < 1.2 || Math.abs(p.b - tb) / da > D.maxSlope) continue
      let w = bots.has(id) ? 1 : 1.5
      if (id === lastTarget && streak >= 2) w *= 0.1
      cand.push([id, w])
    }
    if (!cand.length) return null
    let r = rng() * cand.reduce((s, c) => s + c[1], 0)
    for (const [id, w] of cand) if ((r -= w) <= 0) return id
    return cand[cand.length - 1][0]
  }

  const throwBag = () => {
    const side = bag.side
    const from: 0 | 1 = side
    const id = pick(from)
    const a0 = endA(from)
    const b0 = throwers[from].b
    const v = D.speed[0] + (D.speed[1] - D.speed[0]) * progress()
    let ta: number
    let tb: number
    if (id) {
      const p = ps.get(id)!
      const lead = between(rng, 0.3, 0.9)
      const t = Math.abs(p.a - a0) / v
      ta = clamp(p.a + p.va * t * lead, -D.halfA, D.halfA)
      tb = clamp(p.b + p.vb * t * lead, -D.halfB, D.halfB)
      if (id === lastTarget) streak++
      else streak = 1
      lastTarget = id
    } else {
      ta = 0
      tb = between(rng, -1, 1)
    }
    // 方向：从手里指向瞄点，一直飞到对面扔的人那条线
    let da = ta - a0
    let db = tb - b0
    const n = Math.hypot(da, db) || 1
    da /= n
    db /= n
    if (Math.abs(da) < 0.5) da = Math.sign(da || (from === 0 ? 1 : -1)) * 0.5
    const len = Math.abs((endA(from === 0 ? 1 : 0) - a0) / da)
    Object.assign(bag, { state: 'fly' as BagState, side: (from === 0 ? 1 : 0) as 0 | 1, sa: a0, sb: b0, sy: D.handY, da, db, v, s: 0, len, a: a0, b: b0, y: D.handY })
    throwers[from].arm = 1
    target = id ?? ''
    ev.push({ type: 'fx', fx: { kind: 'throw', from, target: target } })
    planBots()
  }
  /** 沙包在 s 处的高度：手 → 对面接手，略带弧。 */
  const yAt = (s: number) => D.handY + (D.catchHandY - D.handY) * (s / bag.len) + 0.004 * s * (bag.len - s)
  /** 点到这包飞行线的最近距离、到那儿要走的路程。 */
  const closest = (a: number, b: number) => {
    const s = clamp((a - bag.sa) * bag.da + (b - bag.sb) * bag.db, 0, bag.len)
    return { s, d: Math.hypot(bag.sa + bag.da * s - a, bag.sb + bag.db * s - b) }
  }

  const planBots = () => {
    for (const [id, b] of bots) {
      const p = ps.get(id)!
      b.plan = null
      if (p.out || dropped.has(id)) continue
      const c = closest(p.a, p.b)
      if (c.d > 0.95 || c.s <= bag.s) continue
      const r = rng()
      const pc = D.bot.catch[0] + D.bot.catch[1] * b.skill.aim
      const pd = D.bot.dodge[0] + D.bot.dodge[1] * b.skill.aim
      if (r < pc) b.plan = { kind: 'catch' }
      else if (r < pc + pd) {
        // 往离线远的一侧横跨 1.4 m，场边卡住就反过来
        const nx = -bag.db
        const nz = bag.da
        const side = (p.a - (bag.sa + bag.da * c.s)) * nx + (p.b - (bag.sb + bag.db * c.s)) * nz >= 0 ? 1 : -1
        let a = p.a + nx * side * 1.4
        let bb = p.b + nz * side * 1.4
        if (!inCourt(a, bb, -0.3)) {
          a = p.a - nx * side * 1.4
          bb = p.b - nz * side * 1.4
        }
        b.plan = { kind: 'dodge', at: clock + between(rng, D.bot.react[0], D.bot.react[1]) * (1.3 - b.skill.aim * 0.6), a: clamp(a, -D.halfA + 0.4, D.halfA - 0.4), b: clamp(bb, -D.halfB + 0.3, D.halfB - 0.3) }
      }
    }
  }

  const moveBots = (dt: number) => {
    for (const [id, b] of bots) {
      if (dropped.has(id)) continue
      const p = ps.get(id)!
      if (p.out) continue
      if (b.plan?.kind === 'dodge' && clock >= b.plan.at) {
        b.ta = b.plan.a
        b.tb = b.plan.b
        b.next = clock + between(rng, 0.8, 1.6)
      } else if (b.plan?.kind === 'catch') {
        b.ta = p.a
        b.tb = p.b
      } else if (clock >= b.next && !b.plan) {
        b.ta = between(rng, -D.halfA + 0.8, D.halfA - 0.8)
        b.tb = between(rng, -D.halfB + 0.5, D.halfB - 0.5)
        b.next = clock + between(rng, D.bot.wander[0], D.bot.wander[1])
      }
      const dx = b.ta - p.a
      const dz = b.tb - p.b
      const d = Math.hypot(dx, dz)
      // 闲逛慢走，躲时全速
      const sp = b.plan?.kind === 'dodge' ? b.speed : 1.4
      if (d > 1e-3) {
        const k = Math.min(1, (sp * dt) / d)
        p.a += dx * k
        p.b += dz * k
      }
    }
  }

  const stepBag = (dt: number) => {
    for (const t of throwers) t.arm = Math.max(0, t.arm - dt * 3)
    if (bag.state === 'hold') {
      bag.a = endA(bag.side)
      bag.b = throwers[bag.side].b
      bag.y = D.handY
      bag.hold -= dt
      if (bag.hold <= 0 && phase === 'play') throwBag()
      return
    }
    if (bag.state === 'ground') {
      // 扔的人横着走过去捡
      const t = throwers[bag.side]
      const d = bag.b - t.b
      t.b += clamp(d, -D.thrower.speed * dt, D.thrower.speed * dt)
      if (Math.abs(bag.b - t.b) < 0.05) toHold()
      return
    }
    if (bag.state === 'lob') {
      bag.t += dt
      const f = Math.min(1, bag.t / bag.dur)
      bag.a = bag.sa + (bag.ea - bag.sa) * f
      bag.b = bag.sb + (bag.eb - bag.sb) * f
      bag.y = bag.sy + (D.handY - bag.sy) * f + 2.4 * f * (1 - f)
      const t = throwers[bag.side]
      t.b += clamp(bag.eb - t.b, -D.thrower.speed * dt, D.thrower.speed * dt)
      if (f >= 1) {
        endThrow()
        toHold()
      }
      return
    }
    // fly：扫过这一段，看擦到谁 / 谁接住
    const s0 = bag.s
    const s1 = Math.min(bag.len, s0 + bag.v * dt)
    bag.s = s1
    bag.a = bag.sa + bag.da * s1
    bag.b = bag.sb + bag.db * s1
    bag.y = yAt(s1)
    // 对面扔的人往落点挪
    const t = throwers[bag.side]
    const eb = bag.sb + bag.db * bag.len
    t.b += clamp(clamp(eb, -D.halfB, D.halfB) - t.b, -D.thrower.speed * dt, D.thrower.speed * dt)
    for (const id of live()) {
      const p = ps.get(id)!
      if (p.done) continue
      const c = closest(p.a, p.b)
      const y = yAt(c.s)
      const swept = c.s >= s0 - 1e-6 && c.s <= s1 + 1e-6
      // 接：真人按了 F（缓冲内）且进了接手圈；NPC 定了要接
      const near = Math.hypot(bag.a - p.a, bag.b - p.b)
      const wantsCatch = bots.has(id) ? bots.get(id)!.plan?.kind === 'catch' : p.grab > 0
      if (wantsCatch && near <= D.catchR && bag.y >= D.catchY[0] && bag.y <= D.catchY[1] && approaching(p)) {
        caught(id, p)
        lob(bag.a, bag.b, bag.y)
        return
      }
      if (swept && c.d <= D.hitR && y >= D.hitY[0] && y <= D.hitY[1]) {
        hit(id, p)
        lob(bag.sa + bag.da * c.s, bag.sb + bag.db * c.s, y)
        return
      }
    }
    if (s1 >= bag.len) {
      // 到对面那条线：够得着就接，否则掉地上
      if (Math.abs(bag.b - t.b) <= D.thrower.reach) {
        endThrow()
        toHold()
      } else {
        endThrow()
        bag.state = 'ground'
        bag.y = 0.06
        bag.b = clamp(bag.b, -D.halfB - 1.5, D.halfB + 1.5)
      }
    }
  }
  const approaching = (p: Player) => (p.a - bag.a) * bag.da + (p.b - bag.b) * bag.db > -0.1
  const toHold = () => {
    bag.state = 'hold'
    const k = progress()
    const lo = D.holdS[0][0] + (D.holdS[1][0] - D.holdS[0][0]) * k
    const hi = D.holdS[0][1] + (D.holdS[1][1] - D.holdS[0][1]) * k
    bag.hold = between(rng, lo, hi)
  }

  const finish = (last: string | null) => {
    if (last) award(last, D.pts.last)
    phase = 'done'
    ev.push({ type: 'done', rows: board.rows() })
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
    timeLeft: () => Math.max(0, D.timeS - clock),
    pos(id) {
      const p = ps.get(id)
      return p ? { a: p.a, b: p.b } : { a: 0, b: 0 }
    },
    lives: id => ps.get(id)?.lives ?? 0,
    hits: id => ps.get(id)?.hits ?? 0,
    catches: id => ps.get(id)?.catches ?? 0,
    out: id => ps.get(id)?.out ?? true,
    bag: () => ({ a: bag.a, b: bag.b, y: bag.y, state: bag.state, side: bag.side }),
    thrower: k => ({ b: throwers[k].b, arm: throwers[k].arm }),
    aimedAt(id) {
      const p = ps.get(id)
      if (!p || bag.state !== 'fly' || p.done || p.out) return false
      const c = closest(p.a, p.b)
      return c.d <= 1.2 && c.s > bag.s
    },
    canCatch(id) {
      const p = ps.get(id)
      if (!p || phase !== 'play' || bag.state !== 'fly' || p.done || p.out || bots.has(id)) return false
      return Math.hypot(bag.a - p.a, bag.b - p.b) <= D.catchR && approaching(p)
    },
    step(dt) {
      if (phase === 'done') return ev.splice(0)
      dt = Math.max(0, dt)
      clock += dt
      if (!opened) {
        opened = true
        ev.push({ type: 'round', round: 1, rounds: 1 })
      }
      if (phase === 'ready' && clock >= D.readyS) phase = 'play'
      moveBots(dt)
      for (const p of ps.values()) {
        if (dt > 0) {
          p.va = (p.a - p.pa) / dt
          p.vb = (p.b - p.pb) / dt
        }
        p.pa = p.a
        p.pb = p.b
        p.grab = Math.max(0, p.grab - dt)
      }
      stepBag(dt)
      const ls = live()
      const many = ids.filter(id => !dropped.has(id)).length >= 2
      if (clock >= D.timeS || ls.length === 0) finish(null)
      else if (many && ls.length === 1) finish(ls[0])
      return ev.splice(0)
    },
    input(id, input) {
      if (phase === 'done' || dropped.has(id) || bots.has(id)) return false
      const p = ps.get(id)
      if (!p || p.out) return false
      if (input.kind === 'catch') {
        if (phase !== 'play' || p.done) return false
        p.grab = D.graceS
        return true
      }
      p.a = input.a
      p.b = input.b
      return true
    },
    drop(id) {
      dropped.add(id)
    },
    scores: () => board.rows(),
  }
}

// ── 场地几何（世界 xz）──

type XZ = readonly [number, number]

/** 丢沙包：c = 场心，u = 长轴单位向量（a 正方向）；横向 t = (u.z, −u.x)。 */
export interface DodgeSite {
  readonly id: 'game.dodge'
  readonly name: string
  readonly c: XZ
  readonly u: XZ
  readonly joinR: number
}

export const dodgeT = (s: DodgeSite): XZ => [s.u[1], -s.u[0]]

export function courtOf(s: DodgeSite, x: number, z: number): { a: number; b: number } {
  const [tx, tz] = dodgeT(s)
  const dx = x - s.c[0]
  const dz = z - s.c[1]
  return { a: dx * s.u[0] + dz * s.u[1], b: dx * tx + dz * tz }
}

export function courtAt(s: DodgeSite, a: number, b: number): { x: number; z: number } {
  const [tx, tz] = dodgeT(s)
  return { x: s.c[0] + s.u[0] * a + tx * b, z: s.c[1] + s.u[1] * a + tz * b }
}

/** 场边出局位：同 a，退到边线外 1.5 m。 */
export function sideline(a: number, b: number): { a: number; b: number } {
  return { a: clamp(a, -DODGE.halfA + 0.5, DODGE.halfA - 0.5), b: (b < 0 ? -1 : 1) * (DODGE.halfB + 1.5) }
}

/** 在场子一带（含扔的人、场边，两侧再让 m）。 */
export function nearDodge(s: DodgeSite, x: number, z: number, m = 0): boolean {
  const { a, b } = courtOf(s, x, z)
  return Math.abs(a) <= DODGE.throwA + 0.6 + m && Math.abs(b) <= DODGE.halfB + 1.8 + m
}

/** 能入座：场里或边线外 joinR 内。 */
export function atDodge(s: DodgeSite, x: number, z: number): boolean {
  const { a, b } = courtOf(s, x, z)
  return Math.abs(a) <= DODGE.halfA + 0.5 && Math.abs(b) <= DODGE.halfB + s.joinR
}
