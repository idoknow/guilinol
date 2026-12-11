/**
 * IDOK-644 V1 躲避球（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 欢乐中国城西湖岸草坪：半径 5.5 m 黄圈，圈外两个扔球的人、两只球，圈里的人躲。
 * - 扔的人两个：NPC 小孩，或开局时站在圈外的真人（自己选当扔的人）。球扔穿圈子，弹到对面那个扔的人手里；同一人两次出手至少隔 reloadS。
 * - NPC 躲得很灵：单球飞来几乎都侧身躲开；躲完要站稳 reelS，这段里再来一球就躲不开 = 得两个扔的人前后脚配合（补球）才砸得中。
 *   真人扔、NPC 小孩搭档会补；NPC 小孩先扔、目标侧身踉跄时真人补一球就中（lock().hot）。
 * - 真人躲：只躲不接（球只有扔的人接）。球擦身 0.38 m 内挨一下，掉一条命；两条命起，挨光出局，走到圈外看。
 * - 计分：扔的人砸中 +3、搭档补中算助攻 +2；躲的人躲过瞄自己的一球 +1、到点还在圈里 +3、留到最后一个 +5。限时 45 s。
 * - 坐标全用场地系：a = 沿 u，b = 横向，圆心在原点；宿主负责世界坐标换算。
 * - 同 seed + 同输入序列 → 同结果。
 */
import {
  between,
  createScoreBoard,
  mulberry32,
  pickSkill,
  type BotSkill,
  type Minigame,
  type MinigameEvent,
} from '../../minigame.ts'
import type {RoomRules} from '../../session-room.ts'

export const DODGE = {
  /** 黄圈半径：躲的人在圈里。 */
  r: 5.5,
  /** NPC 扔球的人站这一圈。 */
  throwR: 6.4,
  /** 出局的人退到这一圈看。 */
  sideR: 7.6,
  /** 圈外多远内能入座（站圈外入座 = 当扔的人）。 */
  joinM: 2,
  timeS: 45,
  readyS: 1.6,
  lives: 2,
  /** 挨中：球离身水平距离（真人放宽一点）/ 身高范围。 */
  hitR: 0.45,
  hitRHuman: 0.38,
  hitY: [0.15, 1.8] as const,
  /** 出手高度、每飞 1 m 下坠多少、最低。 */
  handY: 1.5,
  drop: 0.05,
  minY: 0.3,
  /** 水平速度：开局 → 收局线性加快；扔真人慢一档（真人默认步速 1.65 m/s，看见再躲来得及）。 */
  speed: [8.5, 10.5] as const,
  humanV: 0.8,
  /** 砸中 / 飞出圈后弹到对面扔的人手里的时长。 */
  lobS: 0.8,
  /** 同一个人两次出手的最短间隔（> NPC 踉跄窗口，一个人连扔两球补不上自己）。 */
  reloadS: 1.1,
  /** NPC 小孩拿着球多久自己扔（开局 → 收局）；搭档是真人时多留一会儿，好给真人补球。 */
  hold: {
    kid: [
      [1.0, 1.7],
      [0.6, 1.1],
    ] as const,
    withHuman: [
      [1.8, 2.8],
      [1.3, 2.1],
    ] as const,
  },
  /** NPC 小孩：沿圈横移速度、补球概率（搭档是 NPC / 真人）、看到目标踉跄到出手的反应。 */
  kid: {speed: 2.6, follow: 0.55, followHuman: 0.85, react: [0.08, 0.22] as const},
  /**
   * NPC 躲的人：闲逛速度与换点间隔；看见球（离最近点还有 see 秒）就侧跨 step 米（stepV m/s），跨完踉跄 reelS 秒；
   * 侧跨 + 踉跄期间躲不了下一球。单球躲失手概率 miss[0] − miss[1] × 准度（约 1.5%–5%）。
   */
  bot: {
    walk: 1.3,
    wander: [1.4, 2.8] as const,
    see: [0.32, 0.5] as const,
    step: 1.3,
    stepV: 5,
    reelS: 1.0,
    miss: [0.06, 0.05] as const,
  },
  /** 砸中 / 助攻 / 躲过瞄自己的一球 / 到点还在圈里 / 留到最后一个。 */
  pts: {hit: 3, assist: 2, dodge: 1, survive: 3, last: 5},
} as const

export const DODGE_ROOM: RoomRules = {
  min: 1,
  max: 8,
  spectators: 12,
  lobbyS: 8,
  countdownS: 3,
  resultS: 6,
  npcFill: 6,
  lateJoin: false,
}

export type DodgePhase = 'ready' | 'play' | 'done'
export type DodgeRole = 'dodge' | 'throw'
/** hold = 扔的人拿着；fly = 正扔（会打人）；lob = 砸中 / 飞出圈后弹给另一个扔的人接（不打人）。 */
export type BallState = 'hold' | 'fly' | 'lob'

export type DodgeInput =
  | {readonly kind: 'pos'; readonly a: number; readonly b: number; readonly fa?: number; readonly fb?: number}
  | {readonly kind: 'act'}

export type DodgeFx =
  | {readonly kind: 'throw'; readonly from: 0 | 1; readonly target: string}
  | {readonly kind: 'dodge'; readonly id: string}
  | {readonly kind: 'hit'; readonly id: string; readonly lives: number; readonly by: 0 | 1; readonly combo: boolean}
  | {readonly kind: 'out'; readonly id: string}

export interface DodgeBall {
  readonly a: number
  readonly b: number
  readonly y: number
  readonly state: BallState
  /** hold：谁拿着；fly：谁扔的；lob：弹给谁（扔球位 0 / 1）。 */
  readonly k: 0 | 1
  /** hold 时是这人手里的第几只（0 = 手上，1 = 脚边）。 */
  readonly slot: number
}

export interface DodgeThrower {
  readonly a: number
  readonly b: number
  /** 真人 id；null = NPC 小孩。 */
  readonly human: string | null
  /** 手里几只球。 */
  readonly balls: number
  /** 抬手 0–1（出手那一下）。 */
  readonly arm: number
}

export interface DodgeLock {
  readonly id: string
  readonly a: number
  readonly b: number
  /** 现在扔、球到时目标正踉跄 = 补得中。 */
  readonly hot: boolean
}

export interface DodgeGame extends Minigame<DodgeInput, DodgeFx> {
  readonly phase: DodgePhase
  timeLeft(): number
  role(id: string): DodgeRole
  pos(id: string): {readonly a: number; readonly b: number}
  /** NPC 躲的人这会儿该用的步速（侧跨时快）。 */
  pace(id: string): number
  /** NPC 躲的人该面朝哪（场地系向量，看着拿球的人）。 */
  face(id: string): {readonly a: number; readonly b: number}
  lives(id: string): number
  hits(id: string): number
  /** 扔的人砸中几个。 */
  scored(id: string): number
  out(id: string): boolean
  balls(): readonly DodgeBall[]
  thrower(k: 0 | 1): DodgeThrower
  /** 真人扔的人现在出手会扔向谁；不能扔（不是扔的人 / 手里没球）返回 null。 */
  lock(id: string): DodgeLock | null
  canThrow(id: string): boolean
}

export interface DodgeOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
  /** 开局当扔的人的真人（最多 2 个；至少留一个躲的人，否则忽略）。 */
  readonly throwers?: readonly string[]
}

interface Player {
  a: number
  b: number
  pa: number
  pb: number
  va: number
  vb: number
  lives: number
  hits: number
  out: boolean
}

interface Bot {
  readonly skill: BotSkill
  ta: number
  tb: number
  next: number
  /** free = 闲逛能躲；step = 正侧跨；reel = 跨完踉跄。 */
  mode: 'free' | 'step' | 'reel'
  /** 侧跨落点、躲不了到哪一刻、哪个扔球位的球逼的、第几次躲（补球机会按次掷一回）。 */
  sa: number
  sb: number
  until: number
  cause: 0 | 1
  dodges: number
}

interface Slot {
  human: string | null
  a: number
  b: number
  /** 真人朝向（场地系单位向量）。 */
  fa: number
  fb: number
  /** 下次能出手的时刻。 */
  cd: number
  /** NPC：自己扔的时刻。 */
  next: number
  arm: number
  /** NPC：圈上想站的角度。 */
  want: number
  /** NPC：排好的补球（到点出手）。 */
  pend: {id: string; at: number} | null
  /** NPC：已掷过补球机会的（躲的人 → 第几次躲）。 */
  rolled: Map<string, number>
  hits: number
}

interface Ball {
  state: BallState
  k: 0 | 1
  a: number
  b: number
  y: number
  sa: number
  sb: number
  da: number
  db: number
  v: number
  s: number
  len: number
  target: string
  /** 已结算（挨中 / 擦过）或看过的人。 */
  passed: Set<string>
  seen: Set<string>
  t: number
  la: number
  lb: number
  ly: number
}

/** 开局站位：圈心一个，往外两圈。 */
const HOMES = [
  [0, 0],
  [2.2, 0],
  [-1.1, 1.9],
  [-1.1, -1.9],
  [1.1, 1.9],
  [1.1, -1.9],
  [-2.2, 0],
  [3.6, 0],
] as const
export const dodgeSpot = (i: number) => ({a: HOMES[i % HOMES.length][0], b: HOMES[i % HOMES.length][1]})

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x))
/** 在圈里（m = 往外让）。 */
export const inRing = (a: number, b: number, m = 0) => Math.hypot(a, b) <= DODGE.r + m
/** 圈上 θ 角处（θ = atan2(b, a)）。 */
const onCircle = (r: number, th: number) => ({a: Math.cos(th) * r, b: Math.sin(th) * r})

export function createDodge(o: DodgeOptions): DodgeGame {
  const D = DODGE
  const ids = [...o.ids].slice(0, HOMES.length)
  let humans = (o.throwers ?? []).filter(id => ids.includes(id) && !o.bots.has(id)).slice(0, 2)
  if (ids.length - humans.length < 1) humans = []
  const throwIds = new Set(humans)
  const dodgers = ids.filter(id => !throwIds.has(id))
  const rng = mulberry32(o.seed)
  const board = createScoreBoard(ids)
  const dropped = new Set<string>()
  const ps = new Map<string, Player>(
    dodgers.map((id, i) => {
      const h = dodgeSpot(i)
      return [id, {a: h.a, b: h.b, pa: h.a, pb: h.b, va: 0, vb: 0, lives: D.lives, hits: 0, out: false}]
    }),
  )
  /** 躲的人（ids 里的都在 ps 里）。 */
  const pOf = (id: string) => ps.get(id) as Player
  const bots = new Map<string, Bot>()
  for (const id of dodgers) {
    if (!o.bots.has(id)) continue
    const p = pOf(id)
    bots.set(id, {
      skill: pickSkill(rng),
      ta: p.a,
      tb: p.b,
      next: between(rng, 0.4, 1.4),
      mode: 'free',
      sa: p.a,
      sb: p.b,
      until: 0,
      cause: 0,
      dodges: 0,
    })
  }
  const mkSlot = (k: 0 | 1, human: string | null): Slot => {
    const p = onCircle(D.throwR, k === 0 ? Math.PI : 0)
    return {
      human,
      a: p.a,
      b: p.b,
      fa: -Math.sign(p.a) || 1,
      fb: 0,
      cd: 0,
      next: D.readyS + between(rng, 0.2, 0.8) + k * 0.6,
      arm: 0,
      want: k === 0 ? Math.PI : 0,
      pend: null,
      rolled: new Map(),
      hits: 0,
    }
  }
  const slots: [Slot, Slot] = [mkSlot(0, humans[0] ?? null), mkSlot(1, humans[1] ?? null)]
  const slotOf = (id: string): 0 | 1 | null => (slots[0].human === id ? 0 : slots[1].human === id ? 1 : null)
  const mkBall = (k: 0 | 1): Ball => ({
    state: 'hold',
    k,
    a: 0,
    b: 0,
    y: D.handY,
    sa: 0,
    sb: 0,
    da: 1,
    db: 0,
    v: 0,
    s: 0,
    len: 0,
    target: '',
    passed: new Set(),
    seen: new Set(),
    t: 0,
    la: 0,
    lb: 0,
    ly: 0,
  })
  const balls: [Ball, Ball] = [mkBall(0), mkBall(1)]
  let clock = 0
  let phase: DodgePhase = 'ready'
  let opened = false
  let lastTarget = ''
  let streak = 0
  const startDodgers = dodgers.length
  const ev: MinigameEvent<DodgeFx>[] = []
  const progress = () => clamp(clock / D.timeS, 0, 1)
  const speedNow = () => D.speed[0] + (D.speed[1] - D.speed[0]) * progress()
  const live = () => dodgers.filter(id => !dropped.has(id) && !pOf(id).out)
  const held = (k: 0 | 1) => balls.filter(b => b.state === 'hold' && b.k === k)
  const award = (id: string | null, pts: number) => {
    if (id && pts && !dropped.has(id)) ev.push({type: 'score', id, delta: pts, total: board.add(id, pts)})
  }
  const holdS = (k: 0 | 1) => {
    const h = slots[1 - k].human ? D.hold.withHuman : D.hold.kid
    const t = progress()
    return between(rng, h[0][0] + (h[1][0] - h[0][0]) * t, h[0][1] + (h[1][1] - h[0][1]) * t)
  }
  const yAt = (s: number) => Math.max(D.minY, D.handY - D.drop * s)
  /** 点到这只球飞行线的最近点（路程 s、距离 d）。 */
  const closest = (bl: Ball, a: number, b: number) => {
    const s = clamp((a - bl.sa) * bl.da + (b - bl.sb) * bl.db, 0, bl.len)
    return {s, d: Math.hypot(bl.sa + bl.da * s - a, bl.sb + bl.db * s - b)}
  }

  /** 目标在 t 秒后的位置（NPC 正侧跨 / 踉跄 = 落点；否则按跑动提前 lead）。 */
  const predict = (id: string, t: number, lead: number) => {
    const bt = bots.get(id)
    if (bt && bt.mode !== 'free') return {a: bt.sa, b: bt.sb}
    const p = pOf(id)
    return {a: p.a + p.va * t * lead, b: p.b + p.vb * t * lead}
  }
  /** 从扔球位 k 扔向 id：瞄点、飞行时长。 */
  const speedTo = (id: string) => speedNow() * (bots.has(id) ? 1 : D.humanV)
  const aimAt = (k: 0 | 1, id: string, lead: number) => {
    const s = slots[k]
    const v = speedTo(id)
    let q = predict(id, Math.hypot(pOf(id).a - s.a, pOf(id).b - s.b) / v, lead)
    q = predict(id, Math.hypot(q.a - s.a, q.b - s.b) / v, lead)
    return {a: q.a, b: q.b, t: Math.hypot(q.a - s.a, q.b - s.b) / v}
  }
  /** 球 t 秒后到时 NPC 还躲不了（侧跨 / 踉跄中）。 */
  const pinned = (id: string, t: number) => {
    const bt = bots.get(id)
    return !!bt && bt.mode !== 'free' && clock + t <= bt.until - 0.05
  }

  const launch = (k: 0 | 1, id: string, lead: number) => {
    const ball = held(k)[0]
    const s = slots[k]
    if (!ball) return
    const q = aimAt(k, id, lead)
    let da = q.a - s.a
    let db = q.b - s.b
    const n = Math.hypot(da, db) || 1
    da /= n
    db /= n
    // 一直飞到圈子对面出圈：|start + d·s| = throwR + 0.5 的远根
    const E = D.throwR + 0.5
    const pd = s.a * da + s.b * db
    const disc = pd * pd - (s.a * s.a + s.b * s.b - E * E)
    const len = Math.max(3, disc >= 0 ? -pd + Math.sqrt(disc) : 3)
    Object.assign(ball, {
      state: 'fly' as BallState,
      k,
      sa: s.a,
      sb: s.b,
      da,
      db,
      v: speedTo(id),
      s: 0,
      len,
      a: s.a,
      b: s.b,
      y: D.handY,
      target: id,
      t: 0,
    })
    ball.passed.clear()
    ball.seen.clear()
    s.cd = clock + D.reloadS
    s.arm = 1
    s.pend = null
    if (!s.human) s.next = clock + holdS(k)
    if (id === lastTarget) streak++
    else streak = 1
    lastTarget = id
    ev.push({type: 'fx', fx: {kind: 'throw', from: k, target: id}})
  }

  /** NPC 小孩挑目标：圈里活着的；真人权重 1.5，连着瞄同一人三次就换。 */
  const pick = (): string | null => {
    const cand: [string, number][] = []
    for (const id of live()) {
      const p = pOf(id)
      if (!inRing(p.a, p.b, 0.3)) continue
      let w = bots.has(id) ? 1 : 1.3
      if (id === lastTarget && streak >= 2) w *= 0.1
      cand.push([id, w])
    }
    if (!cand.length) return null
    let r = rng() * cand.reduce((s, c) => s + c[1], 0)
    for (const [id, w] of cand) {
      r -= w
      if (r <= 0) return id
    }
    return cand[cand.length - 1][0]
  }

  /** 弹给 k 号扔球位。 */
  const lob = (ball: Ball, k: 0 | 1) => {
    Object.assign(ball, {state: 'lob' as BallState, k, la: ball.a, lb: ball.b, ly: ball.y, t: 0})
  }

  const hit = (ball: Ball, id: string, p: Player) => {
    p.lives--
    p.hits++
    const by = ball.k
    const bt = bots.get(id)
    const combo = !!bt && bt.mode !== 'free' && bt.cause !== by
    const thrower = slots[by]
    thrower.hits++
    award(thrower.human, D.pts.hit)
    if (bt && combo) award(slots[bt.cause].human, D.pts.assist)
    ev.push({type: 'fx', fx: {kind: 'hit', id, lives: p.lives, by, combo}})
    if (bt) {
      // 挨中愣一下（不算踉跄，别被连砸）
      bt.mode = 'free'
      bt.ta = p.a
      bt.tb = p.b
      bt.next = clock + 0.6
    }
    if (p.lives <= 0) {
      p.out = true
      ev.push({type: 'fx', fx: {kind: 'out', id}})
    }
  }

  /** NPC 看见球：侧跨躲（离线远的一侧，出圈就反过来）；失手就愣着。 */
  const see = (ball: Ball, id: string, bt: Bot, p: Player) => {
    ball.seen.add(id)
    if (rng() < D.bot.miss[0] - D.bot.miss[1] * bt.skill.aim) return
    const c = closest(ball, p.a, p.b)
    const na = -ball.db
    const nb = ball.da
    const off = (p.a - (ball.sa + ball.da * c.s)) * na + (p.b - (ball.sb + ball.db * c.s)) * nb
    let side = Math.abs(off) > 0.05 ? Math.sign(off) : -p.a * na - p.b * nb >= 0 ? 1 : -1
    const lim = D.r - 0.4
    let a = p.a + na * side * D.bot.step
    let b = p.b + nb * side * D.bot.step
    if (Math.hypot(a, b) > lim) {
      side = -side
      a = p.a + na * side * D.bot.step
      b = p.b + nb * side * D.bot.step
    }
    const m = Math.hypot(a, b)
    if (m > lim) {
      a *= lim / m
      b *= lim / m
    }
    const dur = Math.hypot(a - p.a, b - p.b) / D.bot.stepV
    Object.assign(bt, {
      mode: 'step',
      sa: a,
      sb: b,
      until: clock + dur + D.bot.reelS,
      cause: ball.k,
      dodges: bt.dodges + 1,
    })
    bt.ta = a
    bt.tb = b
    bt.next = bt.until + between(rng, 0.3, 1)
    ev.push({type: 'fx', fx: {kind: 'dodge', id}})
  }

  const moveBots = (dt: number) => {
    for (const [id, bt] of bots) {
      if (dropped.has(id)) continue
      const p = pOf(id)
      if (p.out) continue
      if (bt.mode === 'reel' && clock >= bt.until) bt.mode = 'free'
      if (bt.mode === 'free' && clock >= bt.next) {
        const rr = (D.r - 1) * Math.sqrt(rng())
        const th = rng() * Math.PI * 2
        bt.ta = Math.cos(th) * rr
        bt.tb = Math.sin(th) * rr
        bt.next = clock + between(rng, D.bot.wander[0], D.bot.wander[1])
      }
      const dx = bt.ta - p.a
      const dz = bt.tb - p.b
      const d = Math.hypot(dx, dz)
      const sp = bt.mode === 'step' ? D.bot.stepV : bt.mode === 'reel' ? 0 : D.bot.walk
      if (d > 1e-3 && sp > 0) {
        const k = Math.min(1, (sp * dt) / d)
        p.a += dx * k
        p.b += dz * k
      }
      if (bt.mode === 'step' && d <= sp * dt + 1e-3) bt.mode = 'reel'
    }
  }

  const stepSlots = (dt: number) => {
    for (const k of [0, 1] as const) {
      const s = slots[k]
      s.arm = Math.max(0, s.arm - dt * 3)
      if (s.human) continue
      const r0 = Math.hypot(s.a, s.b) || 1
      s.fa = -s.a / r0
      s.fb = -s.b / r0
      // 圈上走：站到搭档对面（两个都是小孩时 0 号慢慢换角度）
      const other = slots[1 - k]
      if (k === 0 && !other.human) {
        if (rng() < dt / 3) s.want = Math.PI + between(rng, -0.7, 0.7)
      } else s.want = Math.atan2(other.b, other.a) + Math.PI
      const th = Math.atan2(s.b, s.a)
      const step = (D.kid.speed / D.throwR) * dt
      const nth = th + clamp(wrap(s.want - th), -step, step)
      const p = onCircle(D.throwR, nth)
      s.a = p.a
      s.b = p.b
      if (phase !== 'play' || !held(k).length || clock < s.cd) continue
      if (s.pend) {
        if (clock >= s.pend.at) {
          const id = s.pend.id
          const tgt = ps.get(id)
          if (tgt && !tgt.out && !dropped.has(id) && pinned(id, aimAt(k, id, 0.6).t)) launch(k, id, 0.6)
          else s.pend = null
        }
        continue
      }
      // 补球：有人被搭档的球逼得侧跨 / 踉跄，现在扔得到
      let combo: string | null = null
      for (const [id, bt] of bots) {
        if (bt.mode === 'free' || bt.cause === k || dropped.has(id) || pOf(id).out) continue
        if (s.rolled.get(id) === bt.dodges) continue
        s.rolled.set(id, bt.dodges)
        if (rng() < (other.human ? D.kid.followHuman : D.kid.follow)) {
          combo = id
          break
        }
      }
      if (combo) {
        s.pend = {id: combo, at: clock + between(rng, D.kid.react[0], D.kid.react[1])}
        continue
      }
      if (clock >= s.next) {
        const id = pick()
        if (id) launch(k, id, between(rng, 0.3, 0.9))
        else s.next = clock + 0.5
      }
    }
  }

  const stepBalls = (dt: number) => {
    for (const ball of balls) {
      if (ball.state === 'hold') {
        const s = slots[ball.k]
        const i = held(ball.k).indexOf(ball)
        ball.a = s.a + s.fa * 0.35 * (i === 0 ? 1 : 0.5)
        ball.b = s.b + s.fb * 0.35 * (i === 0 ? 1 : 0.5)
        ball.y = i === 0 ? 1.1 : 0.17
        continue
      }
      if (ball.state === 'lob') {
        ball.t += dt
        const f = Math.min(1, ball.t / D.lobS)
        const s = slots[ball.k]
        ball.a = ball.la + (s.a - ball.la) * f
        ball.b = ball.lb + (s.b - ball.lb) * f
        ball.y = ball.ly + (1.1 - ball.ly) * f + 2 * f * (1 - f)
        if (f >= 1) {
          ball.state = 'hold'
          if (!s.human) s.next = Math.max(s.next, clock + holdS(ball.k))
        }
        continue
      }
      // fly：扫过这一段，看擦到谁；NPC 看见了就躲
      const s0 = ball.s
      const s1 = Math.min(ball.len, s0 + ball.v * dt)
      ball.s = s1
      ball.a = ball.sa + ball.da * s1
      ball.b = ball.sb + ball.db * s1
      ball.y = yAt(s1)
      const recv: 0 | 1 = ball.k === 0 ? 1 : 0
      let ended = false
      for (const id of live()) {
        if (ball.passed.has(id)) continue
        const p = pOf(id)
        const bt = bots.get(id)
        const c = closest(ball, p.a, p.b)
        const y = yAt(c.s)
        if (
          c.s >= s0 - 1e-6 &&
          c.s <= s1 + 1e-6 &&
          c.d <= (bt ? D.hitR : D.hitRHuman) &&
          y >= D.hitY[0] &&
          y <= D.hitY[1]
        ) {
          ball.passed.add(id)
          hit(ball, id, p)
          ball.a = ball.sa + ball.da * c.s
          ball.b = ball.sb + ball.db * c.s
          ball.y = y
          lob(ball, recv)
          ended = true
          break
        }
        if (c.s < s0 - 1e-6) ball.passed.add(id)
        else if (bt && bt.mode === 'free' && !ball.seen.has(id) && c.d <= D.hitR + 0.35) {
          const eta = (c.s - s1) / ball.v
          if (eta <= D.bot.see[0] + (D.bot.see[1] - D.bot.see[0]) * bt.skill.aim) see(ball, id, bt, p)
        }
      }
      if (ended) continue
      if (s1 >= ball.len) {
        // 出圈：瞄的那人没挨中就算躲过
        const t = ps.get(ball.target)
        if (t && !t.out && !dropped.has(ball.target) && inRing(t.a, t.b, 0.3)) award(ball.target, D.pts.dodge)
        lob(ball, recv)
      }
    }
  }
  /** 真人扔的人的锁定：朝向夹角最小的活人，能补的优先。 */
  const lockOf = (id: string): DodgeLock | null => {
    const k = slotOf(id)
    if (k === null || dropped.has(id)) return null
    const s = slots[k]
    let best: DodgeLock | null = null
    let score = Infinity
    for (const t of live()) {
      const p = pOf(t)
      if (!inRing(p.a, p.b, 0.3)) continue
      const q = aimAt(k, t, 0.6)
      const da = q.a - s.a
      const db = q.b - s.b
      const ang = Math.acos(clamp((da * s.fa + db * s.fb) / (Math.hypot(da, db) || 1), -1, 1))
      const hot = pinned(t, q.t)
      const sc = ang - (hot ? 0.5 : 0)
      if (sc < score) {
        score = sc
        best = {id: t, a: q.a, b: q.b, hot}
      }
    }
    return best
  }
  const canThrowNow = (id: string) => {
    const k = slotOf(id)
    if (k === null || phase !== 'play' || dropped.has(id) || clock < slots[k].cd || !held(k).length) return false
    const s = slots[k]
    return !inRing(s.a, s.b, 0.1) && live().length > 0
  }

  const finish = (last: string | null) => {
    if (last) award(last, D.pts.last)
    phase = 'done'
    ev.push({type: 'done', rows: board.rows()})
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
    role: id => (throwIds.has(id) ? 'throw' : 'dodge'),
    pos(id) {
      const k = slotOf(id)
      if (k !== null) return {a: slots[k].a, b: slots[k].b}
      const p = ps.get(id)
      return p ? {a: p.a, b: p.b} : {a: 0, b: 0}
    },
    pace: id => (bots.get(id)?.mode === 'step' ? D.bot.stepV : 2),
    face(id) {
      const p = ps.get(id)
      if (!p) return {a: 1, b: 0}
      // 看着拿球的扔球位（都没拿就看近的）
      let best: Slot = slots[0]
      let bd = Infinity
      for (const k of [0, 1] as const) {
        const s = slots[k]
        const d = Math.hypot(s.a - p.a, s.b - p.b) + (held(k).length ? 0 : 100)
        if (d < bd) {
          bd = d
          best = s
        }
      }
      const fa = best.a - p.a
      const fb = best.b - p.b
      const n = Math.hypot(fa, fb) || 1
      return {a: fa / n, b: fb / n}
    },
    lives: id => ps.get(id)?.lives ?? 0,
    hits: id => ps.get(id)?.hits ?? 0,
    scored: id => {
      const k = slotOf(id)
      return k !== null ? slots[k].hits : 0
    },
    out: id => (throwIds.has(id) ? false : (ps.get(id)?.out ?? true)),
    balls: () =>
      balls.map(b => ({
        a: b.a,
        b: b.b,
        y: b.y,
        state: b.state,
        k: b.k,
        slot: b.state === 'hold' ? held(b.k).indexOf(b) : 0,
      })),
    thrower: k => ({a: slots[k].a, b: slots[k].b, human: slots[k].human, balls: held(k).length, arm: slots[k].arm}),
    lock(id) {
      const k = slotOf(id)
      return k !== null && phase !== 'done' && held(k).length > 0 ? lockOf(id) : null
    },
    canThrow: canThrowNow,
    step(dt) {
      if (phase === 'done') return ev.splice(0)
      dt = Math.max(0, dt)
      clock += dt
      if (!opened) {
        opened = true
        ev.push({type: 'round', round: 1, rounds: 1})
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
      }
      stepSlots(dt)
      stepBalls(dt)
      const ls = live()
      if (clock >= D.timeS) {
        for (const id of ls) award(id, D.pts.survive)
        finish(ls.length === 1 && startDodgers >= 2 ? ls[0] : null)
      } else if (ls.length === 0) finish(null)
      else if (startDodgers >= 2 && ls.length === 1) finish(ls[0])
      return ev.splice(0)
    },
    input(id, input) {
      if (phase === 'done' || dropped.has(id) || o.bots.has(id)) return false
      const k = slotOf(id)
      if (k !== null) {
        const s = slots[k]
        if (input.kind === 'pos') {
          s.a = input.a
          s.b = input.b
          if (input.fa !== undefined && input.fb !== undefined) {
            const n = Math.hypot(input.fa, input.fb)
            if (n > 1e-6) {
              s.fa = input.fa / n
              s.fb = input.fb / n
            }
          }
          return true
        }
        if (!canThrowNow(id)) return false
        const l = lockOf(id)
        if (!l) return false
        launch(k as 0 | 1, l.id, 0.6)
        return true
      }
      const p = ps.get(id)
      if (!p || p.out) return false
      // 躲的人只躲不接
      if (input.kind === 'act') return false
      p.a = input.a
      p.b = input.b
      return true
    },
    drop(id) {
      dropped.add(id)
      // 扔的人走了：NPC 小孩接手这个位子
      const k = slotOf(id)
      if (k !== null) {
        slots[k].human = null
        slots[k].next = clock + 0.8
      }
    },
    scores: () => board.rows(),
  }
}

// ── 场地几何（世界 xz）──

type XZ = readonly [number, number]

/** 躲避球：c = 圈心，u = 场地系 a 轴单位向量；横向 t = (u.z, −u.x)。 */
export interface DodgeSite {
  readonly id: 'game.dodge'
  readonly name: string
  readonly c: XZ
  readonly u: XZ
}

export const dodgeT = (s: DodgeSite): XZ => [s.u[1], -s.u[0]]

export function courtOf(s: DodgeSite, x: number, z: number): {a: number; b: number} {
  const [tx, tz] = dodgeT(s)
  const dx = x - s.c[0]
  const dz = z - s.c[1]
  return {a: dx * s.u[0] + dz * s.u[1], b: dx * tx + dz * tz}
}

export function courtAt(s: DodgeSite, a: number, b: number): {x: number; z: number} {
  const [tx, tz] = dodgeT(s)
  return {x: s.c[0] + s.u[0] * a + tx * b, z: s.c[1] + s.u[1] * a + tz * b}
}

/** 世界方向向量 → 场地系方向。 */
export function courtDir(s: DodgeSite, dx: number, dz: number): {a: number; b: number} {
  const [tx, tz] = dodgeT(s)
  return {a: dx * s.u[0] + dz * s.u[1], b: dx * tx + dz * tz}
}

/** 出局位：同方向退到看台圈。 */
export function sideline(a: number, b: number): {a: number; b: number} {
  const th = Math.hypot(a, b) > 0.05 ? Math.atan2(b, a) : Math.PI / 2
  return onCircle(DODGE.sideR, th)
}

/** 在场子一带（含扔的人、看台圈，再让 m）。 */
export function nearDodge(s: DodgeSite, x: number, z: number, m = 0): boolean {
  const {a, b} = courtOf(s, x, z)
  return Math.hypot(a, b) <= DODGE.sideR + 0.6 + m
}

/** 能入座：圈里或圈外 joinM 内。 */
export function atDodge(s: DodgeSite, x: number, z: number): boolean {
  const {a, b} = courtOf(s, x, z)
  return Math.hypot(a, b) <= DODGE.r + DODGE.joinM
}

/** 开局站在这儿 = 选当扔的人（圈外、黄线外 0.2 m 起）。 */
export function throwSpot(s: DodgeSite, x: number, z: number): boolean {
  const {a, b} = courtOf(s, x, z)
  return Math.hypot(a, b) > DODGE.r + 0.2
}
