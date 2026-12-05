/**
 * IDOK-644 V1 斗陀螺（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 曼陀罗湖岸草坪：地上一个 2.4 m 的白灰圈，每人一只陀螺在圈里转。
 * - 陀螺一直掉转速；人追着自己的陀螺，离得够近按 F 抽一鞭：转速回升，陀螺朝「人 → 陀螺」方向冲出去。
 * - 两只陀螺相撞：互相弹开，转得慢的掉得多、被弹得远；转得快的算撞赢 +1。
 * - 转速掉到 0 = 倒了，滑出圈 = 出局；被撞出圈记给撞它的人 +3。
 * - 限时 45 s；只剩一只在转提前收局，它 +5；到点还在转的各 +2。
 * - 坐标全用场地系：a / b 是圈心为原点的平面坐标（a 沿 u）；宿主负责世界坐标换算。
 * - 同 seed + 同输入序列 → 同结果。
 */
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

export const TOP = {
  /** 白灰圈半径；人开局站在 standR 上。 */
  ringR: 2.4,
  standR: 3.4,
  /** 陀螺开局离圈心。 */
  startR: 1.3,
  /** 陀螺碰撞半径。 */
  topR: 0.2,
  timeS: 45,
  readyS: 1.6,
  spin0: 0.85,
  /** 每秒掉转速：开局 → 收局线性加快。 */
  decay: [0.055, 0.1] as const,
  /** 抽一鞭：人离陀螺 reach 内；转速 +add（上限 1）；朝人 → 陀螺方向冲 push m/s；冷却 cdS。 */
  whip: { reach: 1.7, add: 0.34, push: 1.5, cdS: 0.5 },
  /** 速度每秒衰减系数；转得越慢越晃（随机加速度 wobble × (1 − 转速)²）；转得越快越绕圈（orbit × 转速）。 */
  friction: 1.8,
  wobble: 1.4,
  orbit: 0.35,
  /** 相撞：弹开速度 push[0] + push[1] × 对方转速；慢的掉 lose[1]、快的掉 lose[0]；同一对 cdS 内只算一次。 */
  bump: { push: [0.35, 1.1] as const, lose: [0.03, 0.1] as const, cdS: 1.2, credit: 1.5, close: 0.45 },
  /** 人在圈外这么远内能走（场子边界）。 */
  roamR: 4.4,
  pts: { bump: 1, knock: 3, last: 5, alive: 2 },
  /** NPC：走速 speed[0] + speed[1] × 准度；转速低于 low 就去抽；抽空概率 miss[0] − miss[1] × 准度。 */
  bot: { speed: [2.2, 1.2] as const, low: [0.42, 0.62] as const, miss: [0.32, 0.26] as const, attackR: 2.2 },
} as const

export const TOP_ROOM: RoomRules = { min: 1, max: 8, spectators: 12, lobbyS: 8, countdownS: 3, resultS: 6, npcFill: 4, lateJoin: false }

export type TopPhase = 'ready' | 'play' | 'done'
export type TopOut = 'fall' | 'ring'

export type TopInput = { readonly kind: 'pos'; readonly a: number; readonly b: number } | { readonly kind: 'whip' }

export type TopFx =
  | { readonly kind: 'whip'; readonly id: string; readonly miss: boolean }
  | { readonly kind: 'bump'; readonly win: string; readonly lose: string; readonly a: number; readonly b: number }
  | { readonly kind: 'out'; readonly id: string; readonly why: TopOut; readonly by: string | null }

export interface TopState {
  readonly a: number
  readonly b: number
  /** 0–1；0 = 倒了。 */
  readonly spin: number
  readonly out: TopOut | null
  /** 晃的方向（弧度，画面用来歪陀螺）。 */
  readonly lean: number
}

export interface TopGame extends Minigame<TopInput, TopFx> {
  readonly phase: TopPhase
  timeLeft(): number
  /** 人站哪。 */
  pos(id: string): { readonly a: number; readonly b: number }
  top(id: string): TopState
  out(id: string): boolean
  bumps(id: string): number
  whips(id: string): number
  /** 离自己的陀螺够近、冷却好了（宿主据此亮「抽」提示）。 */
  canWhip(id: string): boolean
  /** 最近一鞭（画面画鞭梢）：谁、离现在几秒。 */
  lastWhip(id: string): number
}

export interface TopOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
}

interface Top {
  a: number
  b: number
  va: number
  vb: number
  spin: number
  out: TopOut | null
  lean: number
  /** 最后撞它的人、撞的时刻（撞出圈记功）。 */
  by: string | null
  byAt: number
}

interface Player {
  a: number
  b: number
  top: Top
  cd: number
  bumps: number
  whips: number
  whipAt: number
}

interface Bot {
  readonly skill: BotSkill
  readonly speed: number
  readonly low: number
  /** 反应计时：看到该抽了，过 react 秒才出手。 */
  wait: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const MAX = 8

/** 第 i 个人开局站位（圈外一周均分，0 号在 −a 侧）与他的陀螺。 */
export function topSpot(i: number, n: number): { a: number; b: number; ta: number; tb: number } {
  const k = Math.max(1, Math.min(MAX, n))
  const th = Math.PI + (i % k) * ((Math.PI * 2) / k)
  const c = Math.cos(th)
  const s = Math.sin(th)
  return { a: c * TOP.standR, b: s * TOP.standR, ta: c * TOP.startR, tb: s * TOP.startR }
}

export function createTop(o: TopOptions): TopGame {
  const T = TOP
  const ids = [...o.ids].slice(0, MAX)
  const rng = mulberry32(o.seed)
  const board = createScoreBoard(ids)
  const dropped = new Set<string>()
  const ps = new Map<string, Player>(
    ids.map((id, i) => {
      const h = topSpot(i, ids.length)
      const top: Top = { a: h.ta, b: h.tb, va: 0, vb: 0, spin: T.spin0, out: null, lean: rng() * Math.PI * 2, by: null, byAt: -9 }
      return [id, { a: h.a, b: h.b, top, cd: 0, bumps: 0, whips: 0, whipAt: -9 }]
    }),
  )
  const bots = new Map<string, Bot>()
  for (const id of ids) {
    if (!o.bots.has(id)) continue
    const skill = pickSkill(rng)
    bots.set(id, { skill, speed: T.bot.speed[0] + T.bot.speed[1] * skill.aim, low: between(rng, T.bot.low[0], T.bot.low[1]), wait: -1 })
  }
  const pairCd = new Map<string, number>()
  let clock = 0
  let phase: TopPhase = 'ready'
  let opened = false
  const ev: MinigameEvent<TopFx>[] = []
  const live = () => ids.filter(id => !dropped.has(id) && !ps.get(id)!.top.out)
  const progress = () => clamp(clock / T.timeS, 0, 1)
  const award = (id: string, pts: number) => {
    if (pts) ev.push({ type: 'score', id, delta: pts, total: board.add(id, pts) })
  }
  const reachOk = (p: Player) => Math.hypot(p.top.a - p.a, p.top.b - p.b) <= T.whip.reach
  const canWhip = (id: string) => {
    const p = ps.get(id)
    return !!p && phase === 'play' && !dropped.has(id) && !p.top.out && p.cd <= 0 && reachOk(p)
  }

  const knockOut = (id: string, why: TopOut) => {
    const t = ps.get(id)!.top
    t.out = why
    t.spin = Math.max(0, t.spin)
    const by = why === 'ring' && t.by && clock - t.byAt <= T.bump.credit ? t.by : null
    if (by) award(by, T.pts.knock)
    ev.push({ type: 'fx', fx: { kind: 'out', id, why, by } })
  }

  /** 抽一鞭：miss = NPC 抽空（只进冷却）。 */
  const whip = (id: string, miss: boolean) => {
    const p = ps.get(id)!
    p.cd = T.whip.cdS
    p.whipAt = clock
    p.whips++
    ev.push({ type: 'fx', fx: { kind: 'whip', id, miss } })
    if (miss) return
    const t = p.top
    const dx = t.a - p.a
    const db = t.b - p.b
    const n = Math.hypot(dx, db) || 1
    t.spin = Math.min(1, t.spin + T.whip.add)
    t.va += (dx / n) * T.whip.push
    t.vb += (db / n) * T.whip.push
  }

  const finish = (last: string | null) => {
    if (phase === 'done') return
    if (last) award(last, T.pts.last)
    else for (const id of live()) award(id, T.pts.alive)
    phase = 'done'
    ev.push({ type: 'done', rows: board.rows() })
  }

  const stepBot = (id: string, b: Bot, dt: number) => {
    const p = ps.get(id)!
    const t = p.top
    if (t.out) return
    // 找最近的对手陀螺：够近就绕到「对手 → 自己陀螺」延长线后面，抽过去撞；否则站在陀螺外侧（往圈心抽，安全）
    let foe: Top | null = null
    let fd: number = T.bot.attackR
    for (const [oid, q] of ps) {
      if (oid === id || q.top.out || dropped.has(oid)) continue
      const d = Math.hypot(q.top.a - t.a, q.top.b - t.b)
      if (d < fd) {
        fd = d
        foe = q.top
      }
    }
    let ga: number
    let gb: number
    if (foe && t.spin > 0.35) {
      ga = foe.a - t.a
      gb = foe.b - t.b
    } else {
      ga = -t.a
      gb = -t.b
    }
    const gn = Math.hypot(ga, gb) || 1
    const back = 1.0
    const wa = t.a - (ga / gn) * back
    const wb = t.b - (gb / gn) * back
    const da = wa - p.a
    const dbb = wb - p.b
    const dn = Math.hypot(da, dbb)
    const step = Math.min(dn, b.speed * dt)
    if (dn > 1e-6) {
      p.a += (da / dn) * step
      p.b += (dbb / dn) * step
    }
    const lined = dn < 0.45
    const want = t.spin < b.low || (!!foe && lined && t.spin > 0.35)
    if (want && canWhip(id)) {
      if (b.wait < 0) b.wait = b.skill.react * 0.6
      b.wait -= dt
      if (b.wait <= 0) {
        b.wait = -1
        whip(id, rng() < T.bot.miss[0] - T.bot.miss[1] * b.skill.aim)
      }
    } else b.wait = -1
  }

  const stepTops = (dt: number) => {
    const decay = T.decay[0] + (T.decay[1] - T.decay[0]) * progress()
    const tops = live().map(id => [id, ps.get(id)!.top] as const)
    for (const [id, t] of tops) {
      t.spin -= decay * dt
      if (t.spin <= 0) {
        t.spin = 0
        knockOut(id, 'fall')
        continue
      }
      const r = Math.hypot(t.a, t.b) || 1
      const wob = T.wobble * (1 - t.spin) * (1 - t.spin)
      const ang = rng() * Math.PI * 2
      t.va += ((-t.b / r) * T.orbit * t.spin + Math.cos(ang) * wob) * dt
      t.vb += ((t.a / r) * T.orbit * t.spin + Math.sin(ang) * wob) * dt
      const f = Math.exp(-T.friction * dt)
      t.va *= f
      t.vb *= f
      t.a += t.va * dt
      t.b += t.vb * dt
      t.lean += dt * (2 + 6 * (1 - t.spin))
    }
    // 相撞
    const alive = tops.filter(([, t]) => !t.out)
    for (let i = 0; i < alive.length; i++)
      for (let j = i + 1; j < alive.length; j++) {
        const [ia, A] = alive[i]
        const [ib, B] = alive[j]
        const dx = B.a - A.a
        const dz = B.b - A.b
        const d = Math.hypot(dx, dz)
        if (d >= T.topR * 2 || d < 1e-6) continue
        const nx = dx / d
        const nz = dz / d
        // 先推开不重叠
        const over = T.topR * 2 - d
        A.a -= (nx * over) / 2
        A.b -= (nz * over) / 2
        B.a += (nx * over) / 2
        B.b += (nz * over) / 2
        // 贴着磨（迎面速度不够）：只卸掉相向速度，不算撞、不记分
        const close = (A.va - B.va) * nx + (A.vb - B.vb) * nz
        const key = ia < ib ? `${ia}|${ib}` : `${ib}|${ia}`
        if (close < T.bump.close || (pairCd.get(key) ?? -9) > clock) {
          if (close > 0) {
            A.va -= (nx * close) / 2
            A.vb -= (nz * close) / 2
            B.va += (nx * close) / 2
            B.vb += (nz * close) / 2
          }
          continue
        }
        pairCd.set(key, clock + T.bump.cdS)
        A.va -= nx * (T.bump.push[0] + T.bump.push[1] * B.spin)
        A.vb -= nz * (T.bump.push[0] + T.bump.push[1] * B.spin)
        B.va += nx * (T.bump.push[0] + T.bump.push[1] * A.spin)
        B.vb += nz * (T.bump.push[0] + T.bump.push[1] * A.spin)
        const aWin = A.spin >= B.spin
        const win = aWin ? ia : ib
        const lose = aWin ? ib : ia
        const W = aWin ? A : B
        const L = aWin ? B : A
        W.spin = Math.max(0, W.spin - T.bump.lose[0])
        L.spin = Math.max(0, L.spin - T.bump.lose[1])
        L.by = win
        L.byAt = clock
        W.by = lose
        W.byAt = clock
        ps.get(win)!.bumps++
        award(win, T.pts.bump)
        ev.push({ type: 'fx', fx: { kind: 'bump', win, lose, a: (A.a + B.a) / 2, b: (A.b + B.b) / 2 } })
      }
    for (const [id, t] of alive) if (!t.out && Math.hypot(t.a, t.b) > T.ringR + T.topR * 0.5) knockOut(id, 'ring')
  }

  return {
    players: ids,
    get round() {
      return opened ? 1 : 0
    },
    rounds: 1,
    get done() {
      return phase === 'done'
    },
    get phase() {
      return phase
    },
    timeLeft: () => (phase === 'ready' ? T.timeS : Math.max(0, T.timeS - clock)),
    pos: id => {
      const p = ps.get(id)
      return p ? { a: p.a, b: p.b } : { a: 0, b: 0 }
    },
    top: id => {
      const t = ps.get(id)?.top
      return t ? { a: t.a, b: t.b, spin: t.spin, out: t.out, lean: t.lean } : { a: 0, b: 0, spin: 0, out: 'fall', lean: 0 }
    },
    out: id => !!ps.get(id)?.top.out || dropped.has(id),
    bumps: id => ps.get(id)?.bumps ?? 0,
    whips: id => ps.get(id)?.whips ?? 0,
    canWhip,
    lastWhip: id => clock - (ps.get(id)?.whipAt ?? -9),
    step(dt) {
      if (phase === 'done') return ev.splice(0)
      if (!opened) {
        opened = true
        ev.push({ type: 'round', round: 1, rounds: 1 })
      }
      if (phase === 'ready') {
        clock += dt
        for (const p of ps.values()) p.top.lean += dt * 2
        if (clock >= T.readyS) {
          phase = 'play'
          clock = 0
        }
        return ev.splice(0)
      }
      // 大步拆小步，碰撞不穿
      let left = dt
      while (left > 1e-6 && phase === 'play') {
        const h = Math.min(left, 1 / 30)
        left -= h
        clock += h
        for (const p of ps.values()) p.cd = Math.max(0, p.cd - h)
        for (const [id, b] of bots) if (!dropped.has(id)) stepBot(id, b, h)
        stepTops(h)
        const ls = live()
        const many = ids.filter(id => !dropped.has(id)).length >= 2
        if (ls.length === 0) finish(null)
        else if (many && ls.length === 1) finish(ls[0])
        else if (clock >= T.timeS) finish(null)
      }
      return ev.splice(0)
    },
    input(id, input) {
      if (phase === 'done' || dropped.has(id) || bots.has(id)) return false
      const p = ps.get(id)
      if (!p) return false
      if (input.kind === 'whip') {
        if (!canWhip(id)) return false
        whip(id, false)
        return true
      }
      const r = Math.hypot(input.a, input.b)
      const k = r > T.roamR ? T.roamR / r : 1
      p.a = input.a * k
      p.b = input.b * k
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

/** 斗陀螺：c = 圈心，u = 场地 a 轴单位向量；b 轴 t = (u.z, −u.x)。 */
export interface TopSite {
  readonly id: 'game.top'
  readonly name: string
  readonly c: XZ
  readonly u: XZ
  readonly joinR: number
}

export const topT = (s: TopSite): XZ => [s.u[1], -s.u[0]]

export function ringOf(s: TopSite, x: number, z: number): { a: number; b: number } {
  const [tx, tz] = topT(s)
  const dx = x - s.c[0]
  const dz = z - s.c[1]
  return { a: dx * s.u[0] + dz * s.u[1], b: dx * tx + dz * tz }
}

export function ringAt(s: TopSite, a: number, b: number): { x: number; z: number } {
  const [tx, tz] = topT(s)
  return { x: s.c[0] + s.u[0] * a + tx * b, z: s.c[1] + s.u[1] * a + tz * b }
}

/** 在场子一带（圈 + 人走的一圈，再让 m）。 */
export function nearTop(s: TopSite, x: number, z: number, m = 0): boolean {
  const { a, b } = ringOf(s, x, z)
  return Math.hypot(a, b) <= TOP.roamR + 0.4 + m
}

/** 能入座：站到人走的那一圈里（含圈内）。 */
export function atTop(s: TopSite, x: number, z: number): boolean {
  const { a, b } = ringOf(s, x, z)
  return Math.hypot(a, b) <= TOP.standR + s.joinR
}
