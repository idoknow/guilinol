/**
 * IDOK-644 V1 额外项目「水枪大战」规则（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * - 座位按入座顺序轮流分蓝 / 粉两队，每队 3 座炮台（postOfSeat）。
 * - 开局后人人从场外走进场、走到自己炮台后上炮台（本机由宿主 walkTo；NPC 在这里逐帧步行）。
 * - 上了炮台按住喷水：水柱落点（局部 u, v）每 tickS 结算一次——
 *   先看水渠里的小黄鸭（彩蛋），再看对面泡泡靶（掉血，破了 +popPts、4 s 后重新吹起），
 *   再看对面在炮台上的人（+hitPts，被浇的人 −hitLoss、硬直 stunS，之后一小段免疫）。
 * - 小黄鸭被同一个人浇中 3 次（每次间隔 ≥ duckCoolS）：回头朝他喷一口水（硬直、不扣分）、叫一声潜水，过会儿再浮上来。
 * - 固定 durationS 收局：队分高的队全员第 1 名，平局都算第 1；奖券按队伍胜负 + 个人最高分（ticketsFor）。
 */
import type { ResultRow, RoomRules } from '../../play/session-room.ts'
import { between, mulberry32, pickSkill, type BotSkill } from '../../play/minigame.ts'
import {
  IN_OUT,
  POSTS,
  TURRET_U,
  WG_SITE,
  aroundLocal,
  boardLocal,
  duckLocal,
  routeInLocal,
  sideOf,
  standLocal,
  teamOfPost,
  turretLocal,
  type Team,
  type XZ,
} from './site.ts'

export const WG = {
  /** 一局（含走进场）。 */
  durationS: 80,
  tickS: 0.1,
  /** 炮口到落点最远。 */
  range: 13,
  boardHp: 8,
  boardRespawnS: 4,
  popPts: 3,
  hitPts: 1,
  hitLoss: 1,
  stunS: 1.4,
  immuneS: 2.6,
  /** 判定半径（落点到靶心 / 人 / 鸭）。 */
  boardHitR: 0.62,
  manHitR: 0.7,
  duckHitR: 0.55,
  duckHits: 3,
  duckCoolS: 0.4,
  duckDiveS: 7,
  /** 鸭子回喷：水到人身上要多久 / 喷多久 / 被喷的硬直。 */
  duckLagS: 0.35,
  duckSquirtS: 1.3,
  duckStunS: 0.9,
  /** F 一下喷多久。 */
  burstS: 0.9,
  /** 离站岗位多近能上炮台。 */
  mountR: 1.1,
  /**
   * 上了炮台后离站岗位这么远 = 下炮台（V2 0.8 → 0.5）：站岗位离身后围栏内侧只有 0.97 m，
   * 减去人身半径 0.35 只能退 0.62 m，0.8 时按 S 往后退被围栏挡住、永远走不开。
   */
  standOff: 0.5,
  /** NPC 步速范围。 */
  walk: [1.35, 1.75] as const,
} as const

export const WG_ROOM: RoomRules = { min: 2, max: 6, spectators: 10, lobbyS: 8, countdownS: 3, resultS: 7, npcFill: 4, lateJoin: false }

/** 第 i 个入座的人站哪座炮台：蓝粉轮流，队内先中间、再两边。 */
export function postOfSeat(i: number): number {
  const team = i % 2
  const k = [1, 0, 2][Math.floor(i / 2) % 3]!
  return team * 3 + k
}

/** 队伍结果 → 奖券：赢 4、平 3、输 2；全场个人最高分（可并列）+1。 */
export function ticketsFor(outcome: 1 | 0 | -1, mvp: boolean): number {
  return (outcome > 0 ? 4 : outcome === 0 ? 3 : 2) + (mvp ? 1 : 0)
}

export type HitKind = 'board' | 'man' | 'duck' | null

export interface Shooter {
  readonly id: string
  readonly post: number
  readonly team: Team
  readonly bot: boolean
  mounted: boolean
  /** 按住喷水。 */
  hold: boolean
  /** F 点一下剩余喷水秒数。 */
  burst: number
  /** 水柱落点（局部）。 */
  aim: [number, number]
  stun: number
  immune: number
  score: number
  pops: number
  soaks: number
  wet: number
  /** 上一次结算落在什么上（画面决定水柱落点高度）。 */
  hit: HitKind
  acc: number
}

export interface BoardRt {
  readonly i: number
  readonly team: Team
  readonly at: XZ
  hp: number
  /** 破了多久（秒）；−1 = 还在。 */
  pop: number
  /** 挨水抖动（秒）。 */
  wob: number
}

export interface DuckRt {
  u: number
  v: number
  /** 潜水剩余秒；0 = 浮着。 */
  dive: number
  /** 正在回喷谁（局部目标点）；null = 没喷。 */
  squirt: { readonly id: string; readonly at: XZ; t: number; hit: boolean } | null
  /** 挨水抖动（秒）。 */
  flinch: number
  /** 被浇累计（按人）。 */
  readonly hits: Map<string, number>
  readonly cool: Map<string, number>
}

export type BotMode = 'walk' | 'mount' | 'rest' | 'spray'

export interface BotRt {
  readonly id: string
  readonly skill: BotSkill
  readonly speed: number
  mode: BotMode
  /** 局部位置 / 朝向（局部方向）。 */
  u: number
  v: number
  fu: number
  fv: number
  path: XZ[]
  t: number
  /** 想打的点（局部）+ 手抖偏移。 */
  want: [number, number]
  jitter: [number, number]
  jt: number
  target: { kind: 'board'; i: number } | { kind: 'man'; id: string } | { kind: 'duck' } | null
}

export type WgFx =
  | { readonly kind: 'pop'; readonly by: string; readonly board: number }
  | { readonly kind: 'soak'; readonly by: string; readonly who: string }
  | { readonly kind: 'duckHit'; readonly by: string; readonly n: number }
  | { readonly kind: 'duck'; readonly by: string }
  | { readonly kind: 'duckSoak'; readonly who: string }
  | { readonly kind: 'mount'; readonly id: string }

export type WgEvent = { readonly type: 'fx'; readonly fx: WgFx } | { readonly type: 'done'; readonly rows: readonly ResultRow[] }

export interface WaterFightOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
  /** NPC 开局时所在的局部点（借来的游客画面位置）；null = 门外。 */
  readonly start?: (id: string) => XZ | null
}

export interface WaterFight {
  readonly shooters: ReadonlyMap<string, Shooter>
  readonly bots: ReadonlyMap<string, BotRt>
  readonly boards: readonly BoardRt[]
  readonly duck: DuckRt
  readonly done: boolean
  readonly clock: number
  timeLeft(): number
  /** 两队总分 [蓝, 粉]。 */
  teamScores(): [number, number]
  /** 个人行：score = 个人分，rank = 按队伍胜负（赢队 1，输队 2，平局都 1）。 */
  rows(): ResultRow[]
  /** 某人的队伍结果：1 赢 / 0 平 / −1 输。 */
  outcome(id: string): 1 | 0 | -1
  /** 个人最高分（可并列）。 */
  mvp(id: string): boolean
  /** (u, v) 离 id 的站岗位够近能上炮台。 */
  canMount(id: string, u: number, v: number): boolean
  mount(id: string): boolean
  /** 设落点（局部，自动夹进可打范围）。 */
  aim(id: string, u: number, v: number): void
  hold(id: string, on: boolean): void
  burst(id: string): boolean
  /** 正在喷水（上了炮台、没硬直、按住或 burst 中）。 */
  spraying(id: string): boolean
  drop(id: string): void
  step(dt: number): WgEvent[]
  /** 探针：时钟直接跳到 t。 */
  skipTo(t: number): void
}

const S = WG_SITE

/**
 * V2 炮台转头：上了炮台后拖动（鼠标右键拖 / 指针锁定移动 / 触屏第二指拖）转镜头，
 * 偏航 ±60°、俯仰 ±15°（相对上炮台时的朝向），松手不回弹；镜头按 damp 指数阻尼追，不一帧跳。
 * 瞄准不另算：准星仍是屏幕点，射线从转过的镜头打出去，再经 clampAim 夹进能打的范围（落点自然跟着转）。
 */
export const LOOK = { yaw: Math.PI / 3, pitch: Math.PI / 12, damp: 10 } as const

const wrapA = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/** 玩家此刻 yaw / pitch 相对上炮台基准的转头量，夹进 LOOK 范围（宿主把夹过的写回玩家，拖过头不攒暗量）。 */
export function clampLook(baseYaw: number, yaw: number, basePitch: number, pitch: number): [number, number] {
  const dy = Math.max(-LOOK.yaw, Math.min(LOOK.yaw, wrapA(yaw - baseYaw)))
  const dp = Math.max(-LOOK.pitch, Math.min(LOOK.pitch, pitch - basePitch))
  return [dy, dp]
}

/** 镜头追目标转头量（指数阻尼）。 */
export const dampLook = (cur: number, want: number, dt: number) => cur + (want - cur) * (1 - Math.exp(-LOOK.damp * Math.max(0, dt)))

/**
 * 上炮台自动站正（settle）：离站岗位 > near 米或身体没转正（> face 弧度）就继续自动走；最多 maxS 秒，
 * 过时一律交还移动键（直线被炮台 / 围栏挡住时不至于一直吞键盘；交还后还离得远，宿主照「走开」下炮台）。
 */
export const SETTLE = { near: 0.15, face: 0.12, maxS: 2.5 } as const
export const settling = (d: number, face: number, heading: number, t: number): boolean =>
  t < SETTLE.maxS && (d > SETTLE.near || Math.abs(wrapA(face - heading)) > SETTLE.face)

/** 把落点夹进 post 能打的范围：场内、炮台前方、射程内。 */
export function clampAim(post: number, u: number, v: number): [number, number] {
  const sg = sideOf(teamOfPost(post))
  const [tu, tv] = turretLocal(post)
  let cu = Math.max(-S.L + 0.3, Math.min(S.L - 0.3, u))
  let cv = Math.max(-S.H + 0.3, Math.min(S.H - 0.3, v))
  // 炮台前方（朝对面）至少 1.2 m
  if (sg * cu > TURRET_U - 1.2) cu = sg * (TURRET_U - 1.2)
  const du = cu - tu
  const dv = cv - tv
  const d = Math.hypot(du, dv)
  if (d > WG.range) {
    cu = tu + (du / d) * WG.range
    cv = tv + (dv / d) * WG.range
  }
  return [cu, cv]
}

export function createWaterFight(o: WaterFightOptions): WaterFight {
  const rng = mulberry32(o.seed)
  const shooters = new Map<string, Shooter>()
  const bots = new Map<string, BotRt>()
  o.ids.forEach((id, n) => {
    const post = postOfSeat(n)
    const team = teamOfPost(post)
    const sg = sideOf(team)
    const sh: Shooter = {
      id,
      post,
      team,
      bot: o.bots.has(id),
      mounted: false,
      hold: false,
      burst: 0,
      aim: [-sg * 3.4, 0],
      stun: 0,
      immune: 0,
      score: 0,
      pops: 0,
      soaks: 0,
      wet: 0,
      hit: null,
      acc: 0,
    }
    shooters.set(id, sh)
    if (!sh.bot) return
    const from = o.start?.(id) ?? [IN_OUT[0] + between(rng, -1.5, 1.5), IN_OUT[1] + between(rng, 0.5, 2.5)]
    const path = [...aroundLocal(S, from, IN_OUT), ...routeInLocal(post).slice(1)]
    bots.set(id, {
      id,
      skill: pickSkill(rng),
      speed: between(rng, WG.walk[0], WG.walk[1]),
      mode: 'walk',
      u: from[0],
      v: from[1],
      fu: -sg,
      fv: 0,
      path,
      t: between(rng, 0, 0.8),
      want: [-sg * 3.4, 0],
      jitter: [0, 0],
      jt: 0,
      target: null,
    })
  })

  const boards: BoardRt[] = Array.from({ length: POSTS }, (_, i) => ({ i, team: teamOfPost(i), at: boardLocal(i), hp: WG.boardHp, pop: -1, wob: 0 }))
  const d0 = duckLocal(S, 0)
  const duck: DuckRt = { u: d0[0], v: d0[1], dive: 0, squirt: null, flinch: 0, hits: new Map(), cool: new Map() }
  let clock = 0
  let duckClock = 0
  let done = false

  const teamScores = (): [number, number] => {
    const t: [number, number] = [0, 0]
    for (const s of shooters.values()) t[s.team] += s.score
    return t
  }
  const outcome = (id: string): 1 | 0 | -1 => {
    const s = shooters.get(id)
    if (!s) return -1
    const [a, b] = teamScores()
    if (a === b) return 0
    return (a > b ? 0 : 1) === s.team ? 1 : -1
  }
  const best = () => Math.max(0, ...[...shooters.values()].map(s => s.score))
  const rows = (): ResultRow[] => [...shooters.values()].map(s => ({ id: s.id, score: s.score, rank: outcome(s.id) >= 0 ? 1 : 2 }))

  const spraying = (s: Shooter) => s.mounted && s.stun <= 0 && (s.hold || s.burst > 0)

  const soak = (s: Shooter, stun: number) => {
    s.stun = Math.max(s.stun, stun)
    s.immune = WG.immuneS
    s.hold = false
    s.burst = 0
  }

  /** 一发水落在 s.aim：鸭 → 对面泡泡靶 → 对面炮台上的人。 */
  const resolve = (s: Shooter, out: WgEvent[]) => {
    const [u, v] = s.aim
    s.hit = null
    if (duck.dive <= 0 && Math.hypot(u - duck.u, v - duck.v) < WG.duckHitR) {
      s.hit = 'duck'
      duck.flinch = 0.25
      if ((duck.cool.get(s.id) ?? 0) > 0) return
      duck.cool.set(s.id, WG.duckCoolS)
      const n = (duck.hits.get(s.id) ?? 0) + 1
      duck.hits.set(s.id, n)
      out.push({ type: 'fx', fx: { kind: 'duckHit', by: s.id, n } })
      if (n >= WG.duckHits) {
        duck.hits.clear()
        duck.squirt = { id: s.id, at: standLocal(s.post), t: 0, hit: false }
        out.push({ type: 'fx', fx: { kind: 'duck', by: s.id } })
      }
      return
    }
    for (const b of boards) {
      if (b.team === s.team || b.pop >= 0) continue
      if (Math.hypot(u - b.at[0], v - b.at[1]) >= WG.boardHitR) continue
      s.hit = 'board'
      b.wob = 0.3
      b.hp -= 1
      if (b.hp <= 0) {
        b.pop = 0
        s.score += WG.popPts
        s.pops++
        out.push({ type: 'fx', fx: { kind: 'pop', by: s.id, board: b.i } })
      }
      return
    }
    for (const t of shooters.values()) {
      if (t.team === s.team || !t.mounted) continue
      const [su, sv] = standLocal(t.post)
      if (Math.hypot(u - su, v - sv) >= WG.manHitR) continue
      s.hit = 'man'
      if (t.immune > 0) return
      soak(t, WG.stunS)
      t.score = Math.max(0, t.score - WG.hitLoss)
      t.wet++
      s.score += WG.hitPts
      s.soaks++
      out.push({ type: 'fx', fx: { kind: 'soak', by: s.id, who: t.id } })
      return
    }
  }

  // ── NPC ──
  const pickTarget = (b: BotRt, s: Shooter): BotRt['target'] => {
    const r = rng()
    const foes = [...shooters.values()].filter(t => t.team !== s.team && t.mounted)
    if (r < 0.1 && duck.dive <= 0) return { kind: 'duck' }
    if (r < 0.36 && foes.length) return { kind: 'man', id: foes[Math.floor(rng() * foes.length)]!.id }
    const alive = boards.filter(x => x.team !== s.team && x.pop < 0)
    if (alive.length) return { kind: 'board', i: alive[Math.floor(rng() * alive.length)]!.i }
    return foes.length ? { kind: 'man', id: foes[Math.floor(rng() * foes.length)]!.id } : null
  }
  const targetPt = (t: BotRt['target']): XZ | null => {
    if (!t) return null
    if (t.kind === 'duck') return duck.dive <= 0 ? [duck.u, duck.v] : null
    if (t.kind === 'board') {
      const b = boards[t.i]!
      return b.pop < 0 ? b.at : null
    }
    const f = shooters.get(t.id)
    return f && f.mounted ? standLocal(f.post) : null
  }

  const stepBot = (b: BotRt, s: Shooter, dt: number, out: WgEvent[]) => {
    b.t -= dt
    if (b.mode === 'walk') {
      let left = b.speed * dt
      while (left > 0 && b.path.length) {
        const [tu, tv] = b.path[0]!
        const du = tu - b.u
        const dv = tv - b.v
        const d = Math.hypot(du, dv)
        if (d <= left) {
          b.u = tu
          b.v = tv
          left -= d
          b.path.shift()
        } else {
          b.u += (du / d) * left
          b.v += (dv / d) * left
          left = 0
        }
        if (d > 1e-3) {
          b.fu = du / d
          b.fv = dv / d
        }
      }
      if (!b.path.length) {
        b.mode = 'mount'
        b.t = between(rng, 0.3, 0.7)
        b.fu = -sideOf(s.team)
        b.fv = 0
      }
      return
    }
    if (b.mode === 'mount') {
      if (b.t <= 0) {
        s.mounted = true
        out.push({ type: 'fx', fx: { kind: 'mount', id: s.id } })
        b.mode = 'rest'
        b.t = b.skill.react + between(rng, 0.2, 0.8)
      }
      return
    }
    // 手抖：每 0.35 s 换一次偏移，准度越高偏得越少
    b.jt -= dt
    if (b.jt <= 0) {
      b.jt = 0.35
      const k = (1 - b.skill.aim) * 2.4
      b.jitter = [(rng() - 0.5) * k, (rng() - 0.5) * k]
    }
    const p = targetPt(b.target)
    if (p) b.want = [p[0] + b.jitter[0], p[1] + b.jitter[1]]
    const a = Math.min(1, dt * (2 + b.skill.aim * 3))
    const [cu, cv] = clampAim(s.post, s.aim[0] + (b.want[0] - s.aim[0]) * a, s.aim[1] + (b.want[1] - s.aim[1]) * a)
    s.aim = [cu, cv]
    if (b.mode === 'rest') {
      s.hold = false
      if (b.t <= 0 && s.stun <= 0) {
        b.target = pickTarget(b, s)
        b.mode = 'spray'
        b.t = between(rng, 1.2, 2.6)
      }
      return
    }
    // spray：先瞄差不多再开水；目标没了 / 时间到 / 被浇 → 歇
    const tp = targetPt(b.target)
    s.hold = !!tp && Math.hypot(b.want[0] - s.aim[0], b.want[1] - s.aim[1]) < 1.4
    if (b.t <= 0 || !tp || s.stun > 0) {
      s.hold = false
      b.mode = 'rest'
      b.t = between(rng, 0.5, 1.4) + (1 - b.skill.aim) * 0.6
    }
  }

  const step = (dt: number): WgEvent[] => {
    const out: WgEvent[] = []
    if (done) return out
    clock += dt
    // 鸭子：浮着就沿水渠漂；回喷中停住；潜水倒数
    if (duck.squirt) {
      const q = duck.squirt
      q.t += dt
      if (!q.hit && q.t >= WG.duckLagS) {
        q.hit = true
        const s = shooters.get(q.id)
        if (s && s.mounted) {
          soak(s, WG.duckStunS)
          out.push({ type: 'fx', fx: { kind: 'duckSoak', who: s.id } })
        }
      }
      if (q.t >= WG.duckSquirtS) {
        duck.squirt = null
        duck.dive = WG.duckDiveS
      }
    } else if (duck.dive > 0) {
      duck.dive = Math.max(0, duck.dive - dt)
      duckClock += dt
    } else duckClock += dt
    const dl = duckLocal(S, duckClock)
    duck.u = dl[0]
    duck.v = dl[1]
    duck.flinch = Math.max(0, duck.flinch - dt)
    for (const [k, c] of duck.cool) duck.cool.set(k, Math.max(0, c - dt))

    for (const b of boards) {
      b.wob = Math.max(0, b.wob - dt)
      if (b.pop >= 0) {
        b.pop += dt
        if (b.pop >= WG.boardRespawnS) {
          b.pop = -1
          b.hp = WG.boardHp
        }
      }
    }
    for (const s of shooters.values()) {
      s.stun = Math.max(0, s.stun - dt)
      s.immune = Math.max(0, s.immune - dt)
      const b = bots.get(s.id)
      if (b) stepBot(b, s, dt, out)
      if (spraying(s)) {
        s.acc += dt
        while (s.acc >= WG.tickS) {
          s.acc -= WG.tickS
          resolve(s, out)
        }
      } else {
        s.acc = WG.tickS * 0.99
        s.hit = null
      }
      s.burst = Math.max(0, s.burst - dt)
    }
    if (clock >= WG.durationS) {
      done = true
      for (const s of shooters.values()) {
        s.hold = false
        s.burst = 0
      }
      out.push({ type: 'done', rows: rows() })
    }
    return out
  }

  return {
    shooters,
    bots,
    boards,
    duck,
    get done() {
      return done
    },
    get clock() {
      return clock
    },
    timeLeft: () => Math.max(0, WG.durationS - clock),
    teamScores,
    rows,
    outcome,
    mvp: id => {
      const s = shooters.get(id)
      return !!s && s.score > 0 && s.score === best()
    },
    canMount(id, u, v) {
      const s = shooters.get(id)
      if (!s || s.mounted || done) return false
      const [su, sv] = standLocal(s.post)
      return Math.hypot(u - su, v - sv) <= WG.mountR
    },
    mount(id) {
      const s = shooters.get(id)
      if (!s || s.mounted || done) return false
      s.mounted = true
      return true
    },
    aim(id, u, v) {
      const s = shooters.get(id)
      if (s) s.aim = clampAim(s.post, u, v)
    },
    hold(id, on) {
      const s = shooters.get(id)
      if (s) s.hold = on && s.mounted && !done
    },
    burst(id) {
      const s = shooters.get(id)
      if (!s || !s.mounted || s.stun > 0 || done) return false
      s.burst = WG.burstS
      return true
    },
    spraying: id => {
      const s = shooters.get(id)
      return !!s && spraying(s)
    },
    drop(id) {
      const s = shooters.get(id)
      if (!s) return
      s.mounted = false
      s.hold = false
      s.burst = 0
    },
    step,
    skipTo(t) {
      if (t > clock) clock = t - 1e-6
    },
  }
}
