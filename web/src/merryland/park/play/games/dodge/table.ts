/**
 * IDOK-644 V1 躲避球一桌（L2 · 宿主侧）：房间 + 规则（rules.ts）+ 场景件（view.ts）接到小游戏宿主。
 *
 * - 开局站位定角色：站黄圈外 = 扔的人（和 NPC 小孩一人一边，两人前后脚补球才砸得中），站圈里 = 躲的人。
 * - 扔：对准镜头朝向那一带的人（锁定圈：黄 = 单球，NPC 多半躲开；红 = 目标正踉跄，补一球必中），按扔。
 * - 躲：只躲不接；挨光出局，宿主接管走到场边看，到了交还。
 * - 站进能入座的范围就先亮匾说规则（tip）。
 */
import type {MldTier} from '../../../core/types.ts'
import type {ToonSet} from '../../../style/toon.ts'
import {createSessionRoom, type NpcOffer, type ResultRow} from '../../session-room.ts'
import type {Borrower} from '../borrow.ts'
import {DODGE_SITE} from '../sites.ts'
import {GAME_ME, isNpc, type GamePlayer, type Table} from '../table.ts'
import {
  DODGE,
  DODGE_ROOM,
  atDodge,
  courtAt,
  courtDir,
  courtOf,
  createDodge,
  dodgeSpot,
  inRing,
  nearDodge,
  sideline,
  throwSpot,
  type DodgeGame,
} from './rules.ts'
import {createDodgeView, type DodgeView} from './view.ts'

export interface DodgeTableCtx {
  readonly toon: ToonSet
  readonly tier: MldTier
  readonly player: GamePlayer
  readonly borrower: Borrower
  /** 宿主的借人补位（同桌不重名）。 */
  readonly fill: (
    near: readonly [number, number],
    seated: () => readonly {readonly name: string}[],
  ) => (n: number, taken: ReadonlySet<string>) => readonly NpcOffer[]
  readonly verify: boolean
  /** 观战半径（场边多远算在看）。 */
  readonly watchM: number
}

/** `?verify` 自动：stand = 站圈心挨；throw = 站圈外当扔的人、红圈就扔（拿球久了也扔）。 */
export type DodgeAuto = false | 'stand' | 'throw'

export interface DodgeTable {
  readonly table: Table
  readonly view: DodgeView
  setAuto(mode: DodgeAuto): void
  probe(): Record<string, unknown>
  dispose(): void
}

/** 自动扔：拿到球这么久还没红圈也扔。 */
const AUTO_HOLD_S = 1.6

export function createDodgeTable(ctx: DodgeTableCtx): DodgeTable {
  const s = DODGE_SITE
  const pl = ctx.player
  const view = createDodgeView(ctx.toon, ctx.tier, s)
  const mid = courtAt(s, 0, 0)
  let g: DodgeGame | null = null
  let auto: DodgeAuto = false
  let autoHeld = 0
  /** 本机正被这桌 walkTo（出局走到场边 / 验收站位）。 */
  let walking = false
  const release = () => {
    if (!walking) return
    walking = false
    pl.stopWalk()
  }
  const walkTo = (a: number, b: number) => {
    const p = courtAt(s, a, b)
    pl.walkTo(p.x, p.z, Math.atan2(mid.x - p.x, mid.z - p.z))
    walking = true
  }
  /** 验收站位：到了就交还。 */
  const autoWalk = (a: number, b: number) => {
    const me = courtOf(s, pl.x, pl.z)
    if (Math.hypot(me.a - a, me.b - b) > 0.3) walkTo(a, b)
    else release()
  }
  const autoSpot = () => (auto === 'throw' ? {a: 0, b: DODGE.throwR} : dodgeSpot(0))
  /** 场地系方向 → 世界。 */
  const worldDir = (a: number, b: number) => {
    const p = courtAt(s, a, b)
    return {x: p.x - mid.x, z: p.z - mid.z}
  }

  /** 借来的游客（躲的人）站位：在局按规则走、出局退到场边、大厅站开局位。扔的 NPC 小孩是场景件，不借人。 */
  const steerNpcs = () => {
    const seats = room.seats()
    const ids = g ? g.players : seats.map(x => x.id)
    for (const seat of seats) {
      if (seat.kind !== 'npc') continue
      const i = ids.indexOf(seat.id)
      if (i < 0) continue
      const live = !!g && !g.out(seat.id)
      const q = g ? (live ? g.pos(seat.id) : sideline(g.pos(seat.id).a, g.pos(seat.id).b)) : dodgeSpot(i)
      const p = courtAt(s, q.a, q.b)
      let fx = mid.x - p.x
      let fz = mid.z - p.z
      if (live && g && !g.done) {
        const f = g.face(seat.id)
        const w = worldDir(f.a, f.b)
        fx = w.x
        fz = w.z
      }
      const n = Math.hypot(fx, fz) || 1
      ctx.borrower.steer(seat.id, p.x, p.z, fx / n, fz / n, live && g && !g.done ? g.pace(seat.id) : undefined)
    }
  }

  /** 本机朝向（场地系）：镜头前向；没有镜头就朝圈心。 */
  const myFace = (a: number, b: number) => {
    if (pl.yaw !== undefined) return courtDir(s, -Math.sin(pl.yaw), -Math.cos(pl.yaw))
    return {a: -a, b: -b}
  }

  const stepMe = (dt: number, gm: DodgeGame) => {
    if (!room.seat(GAME_ME)) return release()
    const me = courtOf(s, pl.x, pl.z)
    if (gm.role(GAME_ME) === 'throw') {
      const f = auto === 'throw' ? {a: -me.a, b: -me.b} : myFace(me.a, me.b)
      gm.input(GAME_ME, {kind: 'pos', a: me.a, b: me.b, fa: f.a, fb: f.b})
      if (ctx.verify && auto === 'throw') {
        autoWalk(0, DODGE.throwR)
        autoHeld = gm.canThrow(GAME_ME) ? autoHeld + dt : 0
        if (gm.canThrow(GAME_ME) && (gm.lock(GAME_ME)?.hot || autoHeld > AUTO_HOLD_S)) {
          gm.input(GAME_ME, {kind: 'act'})
          autoHeld = 0
        }
      } else release()
      return
    }
    if (gm.out(GAME_ME)) {
      // 出局：按步行速度走到场边看，到了交还
      const sl = sideline(gm.pos(GAME_ME).a, gm.pos(GAME_ME).b)
      if (inRing(me.a, me.b, 0.6)) walkTo(sl.a, sl.b)
      else release()
      return
    }
    gm.input(GAME_ME, {kind: 'pos', a: me.a, b: me.b})
    if (ctx.verify && auto === 'stand') autoWalk(0, 0)
    else release()
  }

  const room = createSessionRoom({rules: DODGE_ROOM, fill: ctx.fill(s.c, () => room.seats())})

  const table: Table = {
    key: 'dodge',
    name: s.name,
    seal: '球',
    room,
    at: s.c,
    canJoin: (x, z) => atDodge(s, x, z),
    wandered: (x, z) => !nearDodge(s, x, z, 3),
    walks: false,
    watchR: DODGE.sideR + ctx.watchM,
    drop: id => g?.drop(id),
    bonus: () => 0,
    drum: () => null,
    tip() {
      const ph = room.phase
      const seated = !!room.seat(GAME_ME)
      if (ph === 'open' || ph === 'countdown') {
        if (!seated) return '圈里躲球 · 圈外当扔的人'
        return throwSpot(s, pl.x, pl.z) ? '你扔 · 跟搭档补球才砸得中' : '你躲 · 想扔就退到黄圈外'
      }
      if (ph === 'playing' && g && seated) {
        if (g.role(GAME_ME) === 'throw') return '对准谁扔谁 · 红圈补一球必中'
        return g.out(GAME_ME) ? null : '侧身躲开 · 挨两下出局'
      }
      return null
    },
    feat() {
      if (!g?.done) return null
      if (g.role(GAME_ME) === 'throw')
        return g.scored(GAME_ME) >= 3 ? {id: 'merryland.dodge.ace', label: '砸中三个'} : null
      return !g.out(GAME_ME) && g.hits(GAME_ME) === 0 ? {id: 'merryland.dodge.clean', label: '一球没挨'} : null
    },
    begin(seed, ids) {
      view.clear()
      release()
      autoHeld = 0
      const me = !!room.seat(GAME_ME) && ids.includes(GAME_ME)
      const others = ids.some(id => id !== GAME_ME)
      const throwers = me && others && throwSpot(s, pl.x, pl.z) ? [GAME_ME] : []
      g = createDodge({seed, ids, bots: new Set(ids.filter(isNpc)), throwers})
    },
    end() {
      g = null
      release()
      view.clear()
    },
    stepGame(dt) {
      const gm = g
      if (!gm) return null
      stepMe(dt, gm)
      let rows: readonly ResultRow[] | null = null
      for (const e of gm.step(dt)) if (e.type === 'done') rows = e.rows
      steerNpcs()
      return rows
    },
    stepLobby() {
      const ph = room.phase
      if (ctx.verify && auto && room.seat(GAME_ME) && (ph === 'open' || ph === 'countdown')) {
        const p = autoSpot()
        autoWalk(p.a, p.b)
      }
      steerNpcs()
    },
    stepView(dt) {
      const gm = g && !g.done ? g : null
      view.step(dt, gm, gm && room.seat(GAME_ME) ? gm.lock(GAME_ME) : null)
    },
    input() {
      if (!g || g.done) return false
      return g.input(GAME_ME, {kind: 'act'})
    },
    playHud() {
      if (!g || g.done) return null
      if (g.role(GAME_ME) === 'throw') {
        if (!g.canThrow(GAME_ME)) return null
        return {prompt: g.lock(GAME_ME)?.hot ? '补一球' : '扔球', act: '扔'}
      }
      return null
    },
    playStatus() {
      if (!g) return ''
      const t = `${Math.ceil(g.timeLeft())} 秒`
      const me = courtOf(s, pl.x, pl.z)
      if (g.role(GAME_ME) === 'throw') {
        if (inRing(me.a, me.b, 0.1)) return `退到圈外 · ${t}`
        const k = g.thrower(0).human === GAME_ME ? 0 : 1
        return `球 ${g.thrower(k).balls} · 砸中 ${g.scored(GAME_ME)} · ${t}`
      }
      if (g.out(GAME_ME)) return '出局 · 场边看'
      if (g.phase === 'ready') return `站进圈里 · ${t}`
      if (!inRing(me.a, me.b, 0.3)) return `回圈里 · ${t}`
      return `${'●'.repeat(g.lives(GAME_ME))} · ${t}`
    },
    scores: () => g?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      view.group.visible = v
    },
    result: null,
  }

  return {
    table,
    view,
    setAuto(mode) {
      auto = mode
      if (!mode) release()
    },
    probe() {
      const gm = g
      return {
        c: s.c,
        u: s.u,
        r: DODGE.r,
        throwR: DODGE.throwR,
        home: courtAt(s, 0, 0),
        throwAt: courtAt(s, 0, DODGE.throwR),
        tri: view.triangles,
        meshes: view.group.children.length,
        phase: gm?.phase ?? null,
        role: gm ? gm.role(GAME_ME) : null,
        me: gm
          ? {
              ...gm.pos(GAME_ME),
              lives: gm.lives(GAME_ME),
              hits: gm.hits(GAME_ME),
              out: gm.out(GAME_ME),
              scored: gm.scored(GAME_ME),
            }
          : null,
        players: gm
          ? gm.players.map(id => ({id, role: gm.role(id), ...gm.pos(id), lives: gm.lives(id), out: gm.out(id)}))
          : [],
        throwers: gm ? ([0, 1] as const).map(k => gm.thrower(k)) : [],
        balls: gm?.balls() ?? [],
        lock: gm ? gm.lock(GAME_ME) : null,
        scores: gm?.scores() ?? [],
        view: view.probe(),
      }
    },
    dispose() {
      release()
      view.dispose()
    },
  }
}
