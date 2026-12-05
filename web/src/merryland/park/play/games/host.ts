/**
 * IDOK-644 V1 小游戏宿主（L2）：抢绣球 / 套圈 / 舞龙 / 猜灯谜 / 跟彩车 / 放河灯 / 打竹鼠 / 合影打卡各个场子 = 房间（session-room）+ 借游客（borrow）+ 本局规则 + 场景件 + 面板。
 *
 * - 本机玩家 id = 'me'，只是参与者之一；空位开局前从附近游客借，借不够 min 就退回大厅。
 * - core/park.ts 建一次、每帧 step；runtime 只用 busy / hud / interact / takeToast。
 * - 套圈 / 舞龙入座后接管走位（walkTo 站到自己那道 / 跟着龙阵走），F 离座或局终交还；抢绣球 / 猜灯谜在场内自由跑，走出场地 = 离座。
 * - 跟彩车：自由跑去抢圈，入了圈宿主接管走位跟着圈走，换阵交还；彩车会动，不登记碰撞，按车身把本机推开、车前路人借来让道。
 * - 联网（V2）：同一房间放权威端，本机经 RoomTransport 发 join / ready / input，收快照 restore；这里不改。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import type { GuestAgent, MldTier, PathQuery } from '../../core/types.ts'
import type { ToonSet } from '../../style/toon.ts'
import { createSessionRoom, type RoomEvent, type ResultRow, type SessionRoom } from '../session-room.ts'
import { npcName, rewardFor } from '../minigame.ts'
import { createLocalLink } from '../glol-link.ts'
import { browserStampStorage, type StampStorage } from '../stamps.ts'
import { walkable } from '../../../collision.ts'
import { createBorrower } from './borrow.ts'
import { asideSpot, camLine, laneSide } from './cam-lane.ts'
import { DODGE_SITE, TOP_SITE, DRAGON_SITE, FREEZE_SITE, LANTERN_SITE, PARADE_SITE, PHOTO_SITE, RAT_SITE, RIDDLE_SITE, RING_SITE, XIUQIU_SITE, nearRing, ringClear, ringFront, ringLane } from './sites.ts'
import { XIUQIU_ROOM, createXiuqiu, homeSpot, inCourt, type XiuqiuGame } from './xiuqiu/rules.ts'
import { createXiuqiuView } from './xiuqiu/view.ts'
import { RINGTOSS_ROOM, createRingToss, type RingTossGame } from './ringtoss/rules.ts'
import { createRingView } from './ringtoss/view.ts'
import { DRAGON, DRAGON_ROOM, createDragon, dragonRoute, dragonTeamBonus, lobbySpot, type DragonGame, type Grade } from './dragon/rules.ts'
import { createDragonView, type DragonHolder } from './dragon/view.ts'
import { RIDDLE, RIDDLE_ROOM, createRiddle, homeSpot as riddleHome, inRiddle, lanternSpot, nearLantern, type RiddleGame } from './riddle/rules.ts'
import { createRiddleView } from './riddle/view.ts'
import { PARADE, PARADE_ROOM, createParade, cruiseV, floatS, homeSpot as paradeHome, inFloat, paradeCourse, paradeTeamBonus, travelS as paradeTravelS, type ParadeCourse, type ParadeGame } from './parade/rules.ts'
import { createParadeView, type ParadeRing } from './parade/view.ts'
import { LANTERN, LANTERN_ROOM, bankAt, createLantern, homeSpot as lanternHome, likeLen, nearSteps, onBank, stepsSpot, type LanternGame } from './lantern/rules.ts'
import { createLanternView } from './lantern/view.ts'
import { RAT, RAT_ROOM, createRat, holeAt, holeUnder, nearRatStall, ratFront, type RatGame } from './rat/rules.ts'
import { createRatView } from './rat/view.ts'
import { PHOTO, PHOTO_ROOM, createPhoto, nearPhoto, onSpot, photoHome, spotAt, spotOf, type PhotoGame, type ShotGrade } from './photo/rules.ts'
import { createPhotoView } from './photo/view.ts'
import { FREEZE, FREEZE_ROOM, atFreezeStart, bellAt, callerAt, createFreeze, freezeHome, laneAt, laneOf as freezeLane, nearFreeze, type FreezeGame } from './freeze/rules.ts'
import { createFreezeView } from './freeze/view.ts'
import { DODGE, DODGE_ROOM, atDodge, courtAt, courtOf, createDodge, dodgeSpot, inCourt as inDodge, nearDodge, sideline, type DodgeGame } from './dodge/rules.ts'
import { createDodgeView } from './dodge/view.ts'
import { TOP, TOP_ROOM, atTop, createTop, nearTop, ringAt, ringOf, topSpot, type TopGame } from './top/rules.ts'
import { createTopView } from './top/view.ts'
import { DRUM_AHEAD_S, createGamePanel, type DrumView, type PanelRow, type PanelView, type RiddleCard } from './panel.ts'

export const GAME_ME = 'me'
const ME_NAME = '我'
/** 场景件显示半径（移动档收近，守预算）。 */
const SHOW_M = { desktop: 70, mobile: 40 } as const
/** 借游客半径。 */
const BORROW_M = 45
/** 附近借不满时远处补人：这么远内、直线可走（不穿水 / 房）的游客走过来。 */
const BORROW_FAR = { reach: 90, clear: (x: number, z: number) => walkable(x, z, 0.3) } as const
/** 观战半径（场边多远算在看）。 */
const WATCH_M = 6
/** 游客步速（估 NPC 走到灯下几秒）。 */
const GUEST_WALK = 1.6

/** 宿主只用到玩家的这几样（ParkPlayer 满足）。x / z 可写：彩车开过来把人推出车身。 */
export interface GamePlayer {
  x: number
  z: number
  walkTo(x: number, z: number, face: number): void
  stopWalk(): void
  /** 舞龙开舞抬镜用（ParkPlayer 有；没有就不动镜头）。 */
  pitch?: number
  zoom?(deltaY: number): void
  /** 结算让镜推镜头位置用（ParkPlayer 有；没有就不让）。 */
  yaw?: number
  cameraDistance?(): number
}

export interface GameHud {
  readonly prompt: string
  readonly act: string
}

export interface GameHostOptions {
  readonly toon: ToonSet
  readonly tier: MldTier
  readonly player: GamePlayer
  /** 人流（crowd.sim.agents）。 */
  readonly agents: readonly GuestAgent[]
  readonly paths: PathQuery | null
  /** 碰撞表（b.extra）：彩楼 / 鼓架 / 柜台 / 栏杆追加进去。 */
  readonly extra: MldObstacle[]
  /** 接驳 / 排队 / 乘坐 / 合影中：不能入座，已在座的离座。 */
  readonly blocked: () => boolean
  /** 奖券钱包存储；默认 localStorage，null = 只记内存。 */
  readonly storage?: StampStorage | null
}

export type GameKey = 'xiuqiu' | 'ringtoss' | 'dragon' | 'riddle' | 'parade' | 'lantern' | 'rat' | 'photo' | 'freeze' | 'dodge' | 'top'

export interface GameHostState {
  readonly xiuqiu: string
  readonly ringtoss: string
  readonly dragon: string
  readonly riddle: string
  readonly parade: string
  readonly lantern: string
  readonly rat: string
  readonly photo: string
  readonly freeze: string
  readonly dodge: string
  readonly top: string
  /** 舞龙全队气势（不在局 null）。 */
  readonly qi: number | null
  readonly seated: GameKey | null
  readonly tickets: number
  readonly mark: { readonly x: number; readonly z: number; readonly hot: boolean } | null
  readonly meter: number | null
  readonly borrowed: number
  /** 套圈柜台实际落点（避开园景后）。 */
  readonly ringAt: readonly [number, number]
}

export interface GameHost {
  readonly group: THREE.Group
  /** 本机在座（F 先给这里）。 */
  readonly busy: boolean
  /** 场景件三角形（桌面 / 移动按档建好的实数，含圈实例满载）。 */
  readonly triangles: number
  hud(): GameHud | null
  interact(): boolean
  step(dt: number): void
  /** 取一条待出的 toast（结算 / 借不到人），没有返回 null。 */
  takeToast(): string | null
  /** 探针：两个房间阶段、本机在哪桌、奖券余额、绣球落点、套圈力度。 */
  state(): GameHostState
  /** 离园：清房、放回游客、交还走位（奖券保留）。 */
  reset(): void
  dispose(): void
}

interface Table {
  readonly key: GameKey
  readonly name: string
  readonly seal: string
  readonly room: SessionRoom
  readonly at: readonly [number, number]
  /** 本机站在能入座的地方。 */
  canJoin(x: number, z: number): boolean
  /** 本机在座时是否已经走出场子。 */
  wandered(x: number, z: number): boolean
  /** 入座后宿主接管本机走位（walkTo）。 */
  readonly walks: boolean
  /** 场边多远算在看。 */
  readonly watchR: number
  /** 本局里弃权。 */
  drop(id: string): void
  /** 名次奖券之外的全员加奖。 */
  bonus(): number
  /** 鼓点签（只有舞龙有）。 */
  drum(): DrumView | null
  /** 谜签（只有猜灯谜有；观战也看得到）。 */
  card?(): RiddleCard | null
  /** 名次之外的本局成就（猜灯谜全中）：成就 id + toast 尾注。 */
  feat?(): { readonly id: string; readonly label: string } | null
  begin(seed: number, ids: readonly string[]): void
  end(): void
  /** playing 中每帧；局终返回成绩。 */
  stepGame(dt: number): readonly ResultRow[] | null
  /** 大厅 / 倒数 / 结算：摆座位上的游客。 */
  stepLobby(): void
  stepView(dt: number): void
  input(): boolean
  playHud(): GameHud | null
  playStatus(): string
  scores(): readonly ResultRow[] | null
  meter(): number | null
  setVisible(v: boolean): void
  result: { rank: number; tickets: number } | null
}

const isNpc = (id: string) => id.startsWith('npc:')

export function createGameHost(o: GameHostOptions): GameHost {
  const verifyProbe = typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  const mobile = o.tier === 'mobile'
  const showM = SHOW_M[o.tier]
  const group = new THREE.Group()
  group.name = 'games'
  const link = createLocalLink(o.storage === undefined ? browserStampStorage() : o.storage)
  const borrower = createBorrower(o.agents, o.paths)
  const toasts: string[] = []
  const panel = createGamePanel()
  /** 从 near 附近借游客补位；名字避开本桌已有座位（同桌不重名）。 */
  const fill = (near: readonly [number, number], seated: () => readonly { readonly name: string }[]) => (n: number, taken: ReadonlySet<string>) => {
    const used = new Set(seated().map(s => s.name))
    return borrower.take(n, near, BORROW_M, taken, BORROW_FAR).map(b => {
      const name = npcName(b.agent.id, used)
      used.add(name)
      return { id: b.id, name }
    })
  }
  const startPos = (ids: readonly string[]) => {
    const m = new Map<string, readonly [number, number]>()
    for (const id of ids) {
      if (id === GAME_ME) m.set(id, [o.player.x, o.player.z])
      const b = borrower.get(id)
      if (b) m.set(id, [b.vis.x, b.vis.z])
    }
    return m
  }

  // ── 抢绣球 ──
  const xs = XIUQIU_SITE
  const court = xs.court
  const xView = createXiuqiuView(o.toon, o.tier, court)
  group.add(xView.group)
  let xg: XiuqiuGame | null = null
  const xiuqiu: Table = {
    key: 'xiuqiu',
    name: xs.name,
    seal: '绣',
    room: createSessionRoom({ rules: XIUQIU_ROOM, fill: fill(court.at, () => xiuqiu.room.seats()) }),
    at: court.at,
    canJoin: (x, z) => inCourt(court, x, z, 0),
    wandered: (x, z) => !inCourt(court, x, z),
    walks: false,
    watchR: court.r + WATCH_M,
    drop: id => xg?.drop(id),
    bonus: () => 0,
    drum: () => null,
    begin(seed, ids) {
      xg = createXiuqiu({ seed, ids, bots: new Set(ids.filter(isNpc)), court, start: startPos(ids) })
    },
    end() {
      xg = null
    },
    stepGame(dt) {
      if (!xg) return null
      if (xiuqiu.room.seat(GAME_ME)) xg.setPos(GAME_ME, o.player.x, o.player.z)
      let rows: readonly ResultRow[] | null = null
      for (const e of xg.step(dt)) {
        if (e.type === 'fx') xView.fx(e.fx, xg)
        else if (e.type === 'done') rows = e.rows
      }
      const m = xg.mark()
      for (const id of xg.players) {
        const g = xg.goal(id)
        if (!g) continue
        const [fx, fz] = m ? [m.x, m.z] : court.rack
        borrower.steer(id, g.x, g.z, fx - g.x, fz - g.z, g.pace)
      }
      return rows
    },
    stepLobby() {
      const seats = xiuqiu.room.seats()
      seats.forEach((s, i) => {
        if (s.kind !== 'npc') return
        const [hx, hz] = homeSpot(court, i, seats.length)
        borrower.steer(s.id, hx, hz, court.rack[0] - hx, court.rack[1] - hz)
      })
    },
    stepView(dt) {
      xView.step(xg, dt)
    },
    input: () => !!xg && xg.input(GAME_ME, 'grab'),
    playHud: () => (xg && !xg.done ? { prompt: `接绣球 · ${xs.name}`, act: '接' } : null),
    playStatus: () => (xg ? `第 ${Math.max(1, xg.round)}/${xg.rounds} 抛` : ''),
    scores: () => xg?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      xView.group.visible = v
    },
    result: null,
  }

  // ── 套圈 ──
  // 园景（灯杆 / 长椅等）先于小游戏落地：按实际碰撞件沿路挪开摊位，不压它们。
  const rs = ringClear(
    RING_SITE,
    o.extra.map(e => (e.kind === 'circle' ? { x: e.x, z: e.z, r: e.r } : { x: e.x, z: e.z, hw: e.hw, hd: e.hd })),
  )
  const rView = createRingView(o.toon, o.tier, rs)
  group.add(rView.group)
  let rg: RingTossGame | null = null
  const laneOf = (id: string) => (rg ? rg.lane(id) : ringtoss.room.seats().findIndex(s => s.id === id))
  const ringtoss: Table = {
    key: 'ringtoss',
    name: rs.name,
    seal: '圈',
    room: createSessionRoom({ rules: RINGTOSS_ROOM, fill: fill(ringFront(rs), () => ringtoss.room.seats()) }),
    at: ringFront(rs),
    canJoin: (x, z) => nearRing(rs, x, z),
    wandered: () => false,
    walks: true,
    watchR: rs.joinR + WATCH_M,
    drop: id => rg?.drop(id),
    bonus: () => 0,
    drum: () => null,
    begin(seed, ids) {
      rView.clear()
      rg = createRingToss({ seed, ids, bots: new Set(ids.filter(isNpc)) })
    },
    end() {
      rg = null
      rView.clear()
    },
    stepGame(dt) {
      if (!rg) return null
      let rows: readonly ResultRow[] | null = null
      for (const e of rg.step(dt)) {
        if (e.type === 'fx') rView.fx(e.fx)
        else if (e.type === 'done') rows = e.rows
      }
      ringtoss.stepLobby()
      return rows
    },
    stepLobby() {
      for (const s of ringtoss.room.seats()) {
        const i = laneOf(s.id)
        if (i < 0 || i >= rs.lanes) continue
        const l = ringLane(rs, i)
        if (s.kind === 'npc') borrower.steer(s.id, l.x, l.z, rs.n[0], rs.n[1])
        else if (s.id === GAME_ME && ringtoss.room.phase !== 'result') o.player.walkTo(l.x, l.z, l.face)
      }
    },
    stepView(dt) {
      rView.step(dt)
    },
    input: () => !!rg && rg.input(GAME_ME, 'throw'),
    playHud: () => (rg && !rg.done && rg.left(GAME_ME) > 0 ? { prompt: `出手 · 第 ${rg.lane(GAME_ME) + 1} 道`, act: '出手' } : null),
    playStatus: () => (rg ? `圈 ${rg.left(GAME_ME)} · ${Math.ceil(rg.timeLeft())} 秒` : ''),
    scores: () => rg?.scores() ?? null,
    meter: () => (rg && !rg.done && rg.left(GAME_ME) > 0 ? rg.meter(GAME_ME) : null),
    setVisible(v) {
      rView.group.visible = v
    },
    result: null,
  }

  // ── 舞龙 ──
  const ds = DRAGON_SITE
  const dc = ds.court
  const dRoute = dragonRoute(dc)
  const dView = createDragonView(o.toon, o.tier, dc, dRoute)
  group.add(dView.group)
  let dgm: DragonGame | null = null
  /** 本机最近一次举杆（鼓点签闪一下）。 */
  let myLift: { grade: Grade; at: number } | null = null
  let liftN = 0
  /** `?verify` 自动踩点（截图验收用）。 */
  let autoLift = false
  // 开舞抬镜：默认机位（离地 2.5 m）正好在龙身高度，持杆时龙身从镜头里穿过；入局抬到俯 0.5 rad、吊臂拉长约 1.5 倍看全龙，散场还原。
  const CAM_PITCH = -0.5
  const CAM_ZOOM = 250
  const CAM_EASE_S = 1.2
  let camOn = false
  let camP0 = 0
  let camLast = 0
  let camT = CAM_EASE_S
  const camStep = (dt: number) => {
    const pl = o.player
    if (pl.pitch === undefined || !pl.zoom) return
    const ph = dragon.room.phase
    const on = !!dragon.room.seat(GAME_ME) && ph !== 'open'
    if (on !== camOn) {
      camOn = on
      camT = 0
      if (on) camP0 = pl.pitch
      pl.zoom(on ? CAM_ZOOM : -CAM_ZOOM)
      camLast = pl.pitch
    }
    if (camT >= CAM_EASE_S) return
    // 玩家自己拖过视角就不再抢
    if (Math.abs(pl.pitch - camLast) > 1e-4) {
      camT = CAM_EASE_S
      return
    }
    camT += dt
    const want = camOn ? Math.min(camP0, CAM_PITCH) : camP0
    pl.pitch += (want - pl.pitch) * (1 - Math.exp(-6 * dt))
    camLast = pl.pitch
  }
  /** 整体复位（返程 / 释放）：镜头直接回原样。 */
  const camReset = () => {
    if (!camOn) return
    camOn = false
    camT = CAM_EASE_S
    o.player.zoom?.(-CAM_ZOOM)
    if (o.player.pitch !== undefined) o.player.pitch = camP0
  }
  const dSeg = (id: string) => (dgm ? dgm.seg(id) : dragon.room.seats().findIndex(s => s.id === id))
  const dGoal = (i: number) => (dgm ? dgm.goal(i) : lobbySpot(dRoute, i))
  const dragon: Table = {
    key: 'dragon',
    name: ds.name,
    seal: '龙',
    room: createSessionRoom({ rules: DRAGON_ROOM, fill: fill(dc.at, () => dragon.room.seats()) }),
    at: dc.at,
    canJoin: (x, z) => Math.hypot(x - dc.at[0], z - dc.at[1]) <= dc.joinR,
    wandered: () => false,
    walks: true,
    watchR: dc.joinR + WATCH_M,
    drop: id => dgm?.drop(id),
    bonus: () => (dgm ? dragonTeamBonus(dgm.team) : 0),
    drum: () =>
      dgm && !dgm.done
        ? { cues: dgm.upcoming(GAME_ME, DRUM_AHEAD_S), qi: dgm.qi, rising: dgm.rising, grade: myLift?.grade ?? null, at: myLift?.at ?? 0 }
        : null,
    begin(seed, ids) {
      myLift = null
      dgm = createDragon({ seed, ids, bots: new Set(ids.filter(isNpc)), route: dRoute })
    },
    end() {
      dgm = null
    },
    stepGame(dt) {
      if (!dgm) return null
      if (verifyProbe && autoLift && dragon.room.seat(GAME_ME)) {
        const u = dgm.upcoming(GAME_ME, 0.05)[0]
        if (u && u.dt <= 0.017) dgm.input(GAME_ME, 'lift')
      }
      let rows: readonly ResultRow[] | null = null
      for (const e of dgm.step(dt)) {
        if (e.type === 'fx') {
          dView.fx(e.fx)
          if (e.fx.kind === 'hit' && e.fx.id === GAME_ME) myLift = { grade: e.fx.grade, at: ++liftN }
        } else if (e.type === 'done') rows = e.rows
      }
      dragon.stepLobby()
      return rows
    },
    stepLobby() {
      const live = dragon.room.phase === 'playing'
      for (const s of dragon.room.seats()) {
        const i = dSeg(s.id)
        if (i < 0 || i >= DRAGON.segs) continue
        const g = dGoal(i)
        if (s.kind === 'npc') borrower.steer(s.id, g.x, g.z, g.hx, g.hz, live ? DRAGON.speed : undefined)
        else if (s.id === GAME_ME && dragon.room.phase !== 'result') o.player.walkTo(g.x, g.z, Math.atan2(g.hx, g.hz))
      }
    },
    stepView(dt) {
      camStep(dt)
      if (!dView.group.visible) return
      const holders: (DragonHolder | null)[] = Array.from({ length: DRAGON.segs }, () => null)
      for (const s of dragon.room.seats()) {
        const i = dSeg(s.id)
        if (i < 0 || i >= DRAGON.segs) continue
        const p = s.id === GAME_ME ? { x: o.player.x, z: o.player.z } : borrower.get(s.id)?.vis
        if (!p) continue
        const g = dGoal(i)
        // 大厅里还没走到墩边的不算拿起杆
        if (!dgm && Math.hypot(p.x - g.x, p.z - g.z) > 1.6) continue
        holders[i] = { x: p.x, z: p.z, hx: g.hx, hz: g.hz }
      }
      if (dgm) {
        // 局中有人弃权：那节杆跟着阵线走，不飞回墩上
        for (let i = 0; i < dgm.players.length; i++) {
          if (holders[i]) continue
          const g = dGoal(i)
          holders[i] = { x: g.x, z: g.z, hx: g.hx, hz: g.hz }
        }
      }
      dView.step(dt, { n: dgm ? dgm.players.length : DRAGON.segs, holders, live: dragon.room.phase === 'playing', rising: !!dgm?.rising })
    },
    input: () => !!dgm && dgm.input(GAME_ME, 'lift'),
    playHud: () => {
      if (!dgm || dgm.done) return null
      const i = dgm.seg(GAME_ME)
      return { prompt: i === 0 ? '举龙头' : `举龙 · 第 ${i + 1} 节`, act: '举' }
    },
    playStatus: () => {
      if (!dgm) return ''
      const c = dgm.combo(GAME_ME)
      return c > 1 ? `连 ${c}` : `${Math.ceil(dgm.timeLeft())} 秒`
    },
    scores: () => dgm?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      dView.group.visible = v
    },
    result: null,
  }

  // ── 猜灯谜 ──
  const gs = RIDDLE_SITE
  const gc = gs.court
  const gView = createRiddleView(o.toon, o.tier, gc)
  group.add(gView.group)
  let gg: RiddleGame | null = null
  /** `?verify` 自动答题：走到谜底灯下挂签（截图验收用）。 */
  let autoAnswer = false
  /** NPC 在灯前的站位：签前 0.9 m，同灯按座次左右错开、四人一排往后退。 */
  const lampStand = (opt: number, seat: number) => {
    const l = lanternSpot(gc, opt)
    const fx = Math.sin(l.face)
    const fz = Math.cos(l.face)
    const side = ((seat % 4) - 1.5) * 0.42
    const back = 0.9 + Math.floor(seat / 4) * 0.5
    return { x: l.x + fx * back + fz * side, z: l.z + fz * back - fx * side, l }
  }
  const riddle: Table = {
    key: 'riddle',
    name: gs.name,
    seal: '谜',
    room: createSessionRoom({ rules: RIDDLE_ROOM, fill: fill(gc.at, () => riddle.room.seats()) }),
    at: gc.at,
    canJoin: (x, z) => inRiddle(gc, x, z),
    wandered: (x, z) => !inRiddle(gc, x, z, 1),
    walks: false,
    watchR: gc.r + WATCH_M,
    drop: id => gg?.drop(id),
    bonus: () => 0,
    drum: () => null,
    card() {
      const c = gg?.current()
      if (!gg || !c) return null
      const sitting = !!riddle.room.seat(GAME_ME)
      return {
        q: c.riddle.q,
        kind: c.riddle.kind,
        opts: c.opts,
        pick: sitting ? gg.pick(GAME_ME) : -1,
        near: sitting && gg.phase === 'ask' ? nearLantern(gc, o.player.x, o.player.z) : -1,
        answer: c.answer,
      }
    },
    feat: () => (gg && gg.right(GAME_ME) === gg.rounds ? { id: 'merryland.riddle.all', label: '题题全中' } : null),
    begin(seed, ids) {
      gg = createRiddle({
        seed,
        ids,
        bots: new Set(ids.filter(isNpc)),
        travelS(id, opt) {
          const b = borrower.get(id)
          if (!b) return RIDDLE.bot.travelS
          const s = lanternSpot(gc, opt)
          return Math.hypot(b.vis.x - s.x, b.vis.z - s.z) / GUEST_WALK
        },
      })
    },
    end() {
      gg = null
    },
    stepGame(dt) {
      if (!gg) return null
      if (verifyProbe && autoAnswer && riddle.room.seat(GAME_ME) && gg.phase === 'ask' && gg.pick(GAME_ME) < 0) {
        const c = gg.current()!
        const ans = c.opts.indexOf(c.riddle.opts[0])
        if (nearLantern(gc, o.player.x, o.player.z) === ans) gg.input(GAME_ME, ans)
        else {
          const p = lampStand(ans, 1)
          o.player.walkTo(p.x, p.z, Math.atan2(p.l.x - p.x, p.l.z - p.z))
        }
      }
      let rows: readonly ResultRow[] | null = null
      for (const e of gg.step(dt)) {
        if (e.type === 'fx') gView.fx(e.fx)
        else if (e.type === 'done') rows = e.rows
      }
      riddle.stepLobby()
      return rows
    },
    stepLobby() {
      const seats = riddle.room.seats()
      const per = [0, 0, 0]
      seats.forEach((s, i) => {
        if (s.kind !== 'npc') return
        const a = gg ? gg.aim(s.id) : -1
        if (a >= 0) {
          const p = lampStand(a, per[a]++)
          borrower.steer(s.id, p.x, p.z, p.l.x - p.x, p.l.z - p.z)
          return
        }
        // 没定灯：回起步台看灯楼
        const h = riddleHome(gc, i, seats.length)
        borrower.steer(s.id, h.x, h.z, Math.sin(h.face), Math.cos(h.face))
      })
    },
    stepView(dt) {
      if (!gView.group.visible) return
      const c = gg?.current() ?? null
      gView.step(dt, {
        riddle: c?.riddle ?? null,
        opts: c?.opts ?? null,
        answer: c?.answer ?? -1,
        hung: gg ? [gg.hung(0), gg.hung(1), gg.hung(2)] : [0, 0, 0],
      })
    },
    input() {
      if (!gg) return false
      const i = nearLantern(gc, o.player.x, o.player.z)
      return i >= 0 && gg.input(GAME_ME, i)
    },
    playHud() {
      if (!gg || gg.phase !== 'ask' || gg.pick(GAME_ME) >= 0) return null
      const i = nearLantern(gc, o.player.x, o.player.z)
      const c = gg.current()
      return i >= 0 && c ? { prompt: `挂签 · ${c.opts[i]}`, act: '挂' } : null
    },
    playStatus: () => {
      if (!gg || gg.round < 1) return ''
      const n = `${gg.round}/${gg.rounds}`
      return gg.phase === 'ask' ? `${n} · ${Math.ceil(gg.phaseLeft())} 秒` : n
    },
    scores: () => gg?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      gView.group.visible = v
    },
    result: null,
  }

  // ── 跟彩车 ──
  const ps = PARADE_SITE
  const courses: readonly [ParadeCourse, ParadeCourse] = [paradeCourse(ps.raw, ps.stations[0], ps.stations[1], 0), paradeCourse(ps.raw, ps.stations[0], ps.stations[1], 1)]
  const pView = createParadeView(o.toon, o.tier)
  group.add(pView.group)
  let pg: ParadeGame | null = null
  /** 下一趟往哪开（0 = 西站 → 东站）；跑完一趟翻面。 */
  let pDir: 0 | 1 = 0
  /** 局中真人全走光（房间中止）：彩车照原速开到站再翻面，不瞬移回出发站。 */
  let coast: { course: ParadeCourse; t: number } | null = null
  /** `?verify` 自动跟游：跑去最近的空圈入位（截图验收用）。 */
  let autoParade = false
  /** NPC 抢圈步速（米 / 秒）。 */
  const NPC_RUN = 2.6
  /** 车前让道的路人：id → 让到哪侧。 */
  const yielders = new Map<string, number>()
  const pCourse = () => pg?.course ?? coast?.course ?? courses[pDir]
  /** 彩车此刻车心弧长；coast 时按同一条梯形速度曲线开完。 */
  const pSf = () => (pg ? pg.floatAt() : coast ? floatS(coast.course, coast.t) : courses[pDir].from)
  const pPose = () => pCourse().route.at(pSf())
  const pAt = (): readonly [number, number] => {
    const p = pPose()
    return [p.x, p.z]
  }
  const pSlotDist = (id: string, slot: number) => {
    const b = borrower.get(id)
    const w = pg?.slot(slot)
    if (!b || !w) return PARADE.bot.travelS
    return Math.hypot(b.vis.x - w.x, b.vis.z - w.z) / (NPC_RUN - cruiseV(pCourse()) * 0.5)
  }
  const yieldRelease = () => {
    if (!yielders.size) return
    borrower.release([...yielders.keys()])
    yielders.clear()
  }
  /** 车前 0–7 m、车身宽度内的路人借来让到路缘，车队过去 16 m 后放回。 */
  const giveWay = () => {
    const moving = (pg && (pg.phase === 'lead' || pg.phase === 'run' || pg.phase === 'hold')) || (coast && coast.t < paradeTravelS())
    if (!moving) {
      yieldRelease()
      return
    }
    const c = pCourse()
    const f = pPose()
    for (const [id] of yielders) {
      const b = borrower.get(id)
      if (!b) {
        yielders.delete(id)
        continue
      }
      const along = (b.agent.x - f.x) * f.hx + (b.agent.z - f.z) * f.hz
      if (along < -(PARADE.floatHL + PARADE.gapM + 16)) {
        borrower.release([id])
        yielders.delete(id)
      }
    }
    for (const a of o.agents) {
      if (yielders.size >= 6) break
      if (a.activity !== 'walk' && a.activity !== 'linger' && a.activity !== 'photo') continue
      const dx = a.x - f.x
      const dz = a.z - f.z
      const along = dx * f.hx + dz * f.hz
      if (along < -PARADE.floatHL || along > PARADE.floatHL + 7) continue
      const side = dx * f.hz - dz * f.hx
      if (Math.abs(side) > PARADE.floatHW + 0.6) continue
      const got = borrower.take(1, [a.x, a.z], 0.01)[0]
      if (!got) continue
      const r = c.route.at(c.route.project(a.x, a.z))
      const sg = side >= 0 ? 1 : -1
      let spot: readonly [number, number] | null = null
      for (const lat of [2.9 * sg, -2.9 * sg, 2.5 * sg, -2.5 * sg]) {
        const x = r.x + r.hz * lat
        const z = r.z - r.hx * lat
        if (walkable(x, z, 0.3)) {
          spot = [x, z]
          break
        }
      }
      if (!spot) {
        borrower.release([got.id])
        continue
      }
      yielders.set(got.id, sg)
      borrower.steer(got.id, spot[0], spot[1], f.x - spot[0], f.z - spot[1], GUEST_WALK * 1.6)
    }
  }
  /** 本机被车身压住：沿车身横向推到车外。 */
  const pushOut = () => {
    const c = pCourse()
    const sf = pSf()
    if (!inFloat(c, sf, o.player.x, o.player.z, 0.35)) return
    const f = c.route.at(sf)
    const dx = o.player.x - f.x
    const dz = o.player.z - f.z
    const along = dx * f.hx + dz * f.hz
    const side = dx * f.hz - dz * f.hx
    const lat = (side >= 0 ? 1 : -1) * (PARADE.floatHW + 0.4)
    o.player.x = f.x + f.hx * along + f.hz * lat
    o.player.z = f.z + f.hz * along - f.hx * lat
  }
  const parade: Table = {
    key: 'parade',
    name: ps.name,
    seal: '游',
    room: createSessionRoom({ rules: PARADE_ROOM, fill: (n, taken) => fill(pAt(), () => parade.room.seats())(n, taken) }),
    get at() {
      return pAt()
    },
    canJoin: (x, z) => {
      if (coast) return false
      const [fx, fz] = pAt()
      return Math.hypot(x - fx, z - fz) <= 7
    },
    wandered: (x, z) => {
      const [fx, fz] = pAt()
      return Math.hypot(x - fx, z - fz) > (pg ? 24 : 12)
    },
    get walks() {
      return !!pg && pg.slotOf(GAME_ME) >= 0
    },
    watchR: 14,
    drop: id => pg?.drop(id),
    bonus: () => (pg ? paradeTeamBonus(pg.heat()) : 0),
    drum: () => null,
    feat: () => (pg && pg.posed(GAME_ME) === pg.rounds ? { id: 'merryland.parade.all', label: '巡游一员' } : null),
    begin(seed, ids) {
      coast = null
      pView.clear()
      pg = createParade({ seed, ids, bots: new Set(ids.filter(isNpc)), course: courses[pDir], travelS: pSlotDist })
    },
    end() {
      if (pg && !pg.done) coast = { course: pg.course, t: pg.clock }
      else if (pg) pDir = pDir === 0 ? 1 : 0
      pg = null
    },
    stepGame(dt) {
      if (!pg) return null
      if (verifyProbe && autoParade && parade.room.seat(GAME_ME) && pg.phase === 'run' && pg.slotOf(GAME_ME) < 0) {
        const i = pg.freeNear(o.player.x, o.player.z)
        if (i >= 0) pg.input(GAME_ME, i)
        else {
          let best = -1
          let bd = Infinity
          const f = pg.formation()
          for (let k = 0; f && k < f.m; k++) {
            if (pg.holder(k)) continue
            const w = pg.slot(k)!
            const d = Math.hypot(w.x - o.player.x, w.z - o.player.z) - (k === 0 ? 1.5 : 0)
            if (d < bd) {
              bd = d
              best = k
            }
          }
          const w = best >= 0 ? pg.slot(best) : null
          if (w) o.player.walkTo(w.x, w.z, w.face)
        }
      }
      let rows: readonly ResultRow[] | null = null
      for (const e of pg.step(dt)) {
        if (e.type === 'fx') pView.fx(e.fx)
        else if (e.type === 'done') rows = e.rows
      }
      parade.stepLobby()
      return rows
    },
    stepLobby() {
      const seats = parade.room.seats()
      if (!pg) {
        if (coast) return
        const c = courses[pDir]
        seats.forEach((s, i) => {
          if (s.kind !== 'npc') return
          const h = paradeHome(c, i)
          borrower.steer(s.id, h.x, h.z, Math.sin(h.face), Math.cos(h.face))
        })
        return
      }
      // 入了圈：跟着圈走；挑好圈：跑过去；还在看阵：站着看（彩车慢慢拉开，等会儿跑着追）
      const follow = Math.max(GUEST_WALK, cruiseV(pg.course) * 1.8)
      for (const s of seats) {
        const at = pg.slotOf(s.id)
        if (s.id === GAME_ME) {
          const w = at >= 0 ? pg.slot(at) : null
          if (w && parade.room.phase !== 'result') o.player.walkTo(w.x, w.z, w.face)
          continue
        }
        if (s.kind !== 'npc') continue
        const k = at >= 0 ? at : pg.aim(s.id)
        const w = k >= 0 ? pg.slot(k) : null
        if (w) borrower.steer(s.id, w.x, w.z, Math.sin(w.face), Math.cos(w.face), at >= 0 ? follow : NPC_RUN)
      }
    },
    stepView(dt) {
      if (coast) {
        coast.t += dt
        if (coast.t >= paradeTravelS()) {
          pDir = coast.course === courses[0] ? 1 : 0
          coast = null
        }
      }
      giveWay()
      pushOut()
      if (!pView.group.visible) return
      const f = pPose()
      const rings: ParadeRing[] = []
      const fm = pg?.formation()
      if (pg && fm) {
        for (let i = 0; i < fm.m; i++) {
          const w = pg.slot(i)
          if (!w) continue
          const h = pg.holder(i)
          rings.push({ x: w.x, z: w.z, c: i === 0, held: !!h, mine: h === GAME_ME })
        }
      } else if (!pg && !coast) {
        const seats = parade.room.seats()
        seats.forEach((_, i) => {
          const h = paradeHome(courses[pDir], i)
          rings.push({ x: h.x, z: h.z, c: false, held: false, mine: false })
        })
      }
      pView.step(dt, { x: f.x, z: f.z, yaw: Math.atan2(f.hx, f.hz), rings })
    },
    input() {
      if (!pg) return false
      const i = pg.freeNear(o.player.x, o.player.z)
      return i >= 0 && pg.input(GAME_ME, i)
    },
    playHud() {
      if (!pg || pg.phase !== 'run' || pg.slotOf(GAME_ME) >= 0) return null
      const i = pg.freeNear(o.player.x, o.player.z)
      return i >= 0 ? { prompt: i === 0 ? '入位 · C 位' : '入位', act: '入' } : null
    },
    playStatus: () => {
      if (!pg) return ''
      const n = `${Math.max(1, pg.round)}/${pg.rounds}`
      if (pg.phase === 'lead') return '出发'
      if (pg.phase === 'run') return `${n} · ${Math.ceil(pg.phaseLeft())} 秒`
      if (pg.phase === 'hold') return `${n} · 定格`
      return `热度 ${Math.round(pg.heat() * 100)}%`
    },
    scores: () => pg?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      pView.group.visible = v
    },
    result: null,
  }

  // ── 放河灯 ──
  const ls = LANTERN_SITE
  const lc = ls.course
  const lView = createLanternView(o.toon, o.tier, lc)
  group.add(lView.group)
  let lgm: LanternGame | null = null
  /** `?verify` 自动放灯：走上石埠放灯，再沿岸追别人的灯点赞（截图验收用）。 */
  let autoLantern = false
  const lLike = likeLen(lc)
  const lName = (id: string) => (id === GAME_ME ? ME_NAME : (lantern.room.seats().find(s => s.id === id)?.name ?? '游客'))
  const lMine = (g: LanternGame) => `赞 ${g.given(GAME_ME)} · 收 ${g.received(GAME_ME)}`
  const autoLanternStep = (g: LanternGame) => {
    const px = o.player.x
    const pz = o.player.z
    if (g.mine(GAME_ME) < 0) {
      if (g.phase === 'float' && nearSteps(lc, px, pz)) g.input(GAME_ME, { x: px, z: pz })
      else if (!nearSteps(lc, px, pz, 1)) {
        const p = stepsSpot(lc, 1)
        o.player.walkTo(p.x, p.z, p.face)
      }
      return
    }
    if (g.target(GAME_ME, px, pz)?.kind === 'like') {
      g.input(GAME_ME, { x: px, z: pz })
      return
    }
    const i = g.lanterns().findIndex((l, k) => l.owner !== GAME_ME && !l.likes.has(GAME_ME) && g.sOf(k) < lLike)
    if (i < 0) return
    const p = bankAt(lc, g.sOf(i))
    const q = g.at(i)
    o.player.walkTo(p.x, p.z, Math.atan2(q.x - p.x, q.z - p.z))
  }
  const lantern: Table = {
    key: 'lantern',
    name: ls.name,
    seal: '灯',
    room: createSessionRoom({ rules: LANTERN_ROOM, fill: fill(lc.steps, () => lantern.room.seats()) }),
    at: lc.steps,
    canJoin: (x, z) => nearSteps(lc, x, z, 4),
    wandered: (x, z) => !onBank(lc, x, z, 2),
    walks: false,
    watchR: 12,
    drop: id => lgm?.drop(id),
    bonus: () => 0,
    drum: () => null,
    feat: () => (lgm && lgm.mine(GAME_ME) >= 0 ? { id: 'merryland.lantern.wish', label: '许愿' } : null),
    begin(seed, ids) {
      lgm = createLantern({
        seed,
        ids,
        bots: new Set(ids.filter(isNpc)),
        course: lc,
        travelS(id) {
          const b = borrower.get(id)
          return b ? Math.hypot(b.vis.x - lc.steps[0], b.vis.z - lc.steps[1]) / GUEST_WALK : LANTERN.bot.travelS
        },
      })
    },
    end() {
      lgm = null
    },
    stepGame(dt) {
      const g = lgm
      if (!g) return null
      if (verifyProbe && autoLantern && lantern.room.seat(GAME_ME)) autoLanternStep(g)
      let rows: readonly ResultRow[] | null = null
      for (const e of g.step(dt)) {
        if (e.type === 'fx') {
          if (e.fx.kind === 'float') lView.add(e.fx.id === GAME_ME, g.lanterns()[e.fx.idx].v)
          else lView.like(e.fx.idx)
        } else if (e.type === 'done') rows = e.rows
      }
      lantern.stepLobby()
      return rows
    },
    stepLobby() {
      const seats = lantern.room.seats()
      const g = lgm
      seats.forEach((s, i) => {
        if (s.kind !== 'npc') return
        const k = g ? g.mine(s.id) : -1
        if (g && k >= 0) {
          // 放了灯：沿岸跟着自己的灯走
          const p = bankAt(lc, Math.max(0, g.sOf(k) - 1))
          const q = g.at(k)
          borrower.steer(s.id, p.x, p.z, q.x - p.x, q.z - p.z)
          return
        }
        const h = g?.going(s.id) ? stepsSpot(lc, i) : lanternHome(lc, i, seats.length)
        borrower.steer(s.id, h.x, h.z, Math.sin(h.face), Math.cos(h.face))
      })
    },
    stepView(dt) {
      const g = lgm && !lgm.done ? lgm : null
      lView.step(dt, g ? g.lanterns().map((l, i) => ({ s: g.sOf(i), likes: l.likes.size })) : null)
    },
    input: () => !!lgm && lgm.input(GAME_ME, { x: o.player.x, z: o.player.z }),
    playHud() {
      const t = lgm?.target(GAME_ME, o.player.x, o.player.z)
      if (!t) return null
      return t.kind === 'float' ? { prompt: `放灯 · ${t.wish}`, act: '放' } : { prompt: `点赞 · ${lName(t.owner)}：${t.wish}`, act: '赞' }
    },
    playStatus: () => {
      if (!lgm) return ''
      return lgm.mine(GAME_ME) < 0 && lgm.phase !== 'drift' ? `放灯 ${Math.ceil(lgm.phaseLeft())} 秒` : lMine(lgm)
    },
    scores: () => lgm?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      lView.group.visible = v
    },
    result: null,
  }

  // ── 打竹鼠 ──
  const ts = RAT_SITE
  const tView = createRatView(o.toon, o.tier, ts)
  group.add(tView.group)
  let tg: RatGame | null = null
  /** `?verify` 自动敲：走到露头最久的那只上面敲（截图验收用）。 */
  let autoRat = false
  const tBoard = (id: string) => (tg ? tg.board(id) : rat.room.seats().findIndex(s => s.id === id))
  const autoRatStep = (g: RatGame) => {
    const k = g.board(GAME_ME)
    const up = g.ups(GAME_ME).find(u => u.k > 0.4)
    if (!up) return
    if (g.cursor(GAME_ME) === up.hole) {
      if (g.stun(GAME_ME) === 0) g.input(GAME_ME, { kind: 'hit' })
      return
    }
    const p = holeAt(ts, k, up.hole)
    o.player.walkTo(p.x, p.z, Math.atan2(ts.n[0], ts.n[1]))
  }
  const rat: Table = {
    key: 'rat',
    name: ts.name,
    seal: '鼠',
    room: createSessionRoom({ rules: RAT_ROOM, fill: fill(ts.c, () => rat.room.seats()) }),
    at: ts.c,
    canJoin: (x, z) => nearRatStall(ts, x, z),
    wandered: (x, z) => !nearRatStall(ts, x, z, 3),
    walks: false,
    watchR: ts.joinR + WATCH_M,
    drop: id => tg?.drop(id),
    bonus: () => 0,
    drum: () => null,
    begin(seed, ids) {
      tView.clear()
      tg = createRat({ seed, ids, bots: new Set(ids.filter(isNpc)) })
    },
    end() {
      tg = null
      tView.clear()
    },
    stepGame(dt) {
      const g = tg
      if (!g) return null
      if (verifyProbe && autoRat && rat.room.seat(GAME_ME)) autoRatStep(g)
      if (rat.room.seat(GAME_ME)) g.input(GAME_ME, { kind: 'aim', hole: holeUnder(ts, g.board(GAME_ME), o.player.x, o.player.z) })
      let rows: readonly ResultRow[] | null = null
      for (const e of g.step(dt)) {
        if (e.type === 'fx') {
          if (e.fx.kind === 'hit') tView.hit(g.board(e.fx.id), e.fx.hole, e.fx.gold)
        } else if (e.type === 'done') rows = e.rows
      }
      rat.stepLobby()
      return rows
    },
    stepLobby() {
      const g = tg
      for (const s of rat.room.seats()) {
        if (s.kind !== 'npc') continue
        const k = tBoard(s.id)
        if (k < 0 || k > 3) continue
        const h = g && g.phase === 'play' ? g.goal(s.id) : -1
        const p = h >= 0 ? holeAt(ts, k, h) : ratFront(ts, k)
        borrower.steer(s.id, p.x, p.z, ts.n[0], ts.n[1], h >= 0 ? 3 : undefined)
      }
    },
    stepView(dt) {
      const g = tg && !tg.done ? tg : null
      const ids = g ? g.players : []
      tView.step(
        dt,
        g ? ids.flatMap(id => g.ups(id).map(u => ({ board: g.board(id), hole: u.hole, gold: u.gold, k: u.k }))) : [],
        [0, 1, 2, 3].map(k => (g && ids[k] ? g.cursor(ids[k]) : -1)),
        g ? g.board(GAME_ME) : -1,
      )
    },
    input: () => !!tg && tg.input(GAME_ME, { kind: 'hit' }),
    playHud() {
      const g = tg
      if (!g || g.done || g.phase !== 'play') return null
      return g.cursor(GAME_ME) >= 0 ? { prompt: g.stun(GAME_ME) > 0 ? '手麻了' : '敲', act: '敲' } : { prompt: `站上第 ${g.board(GAME_ME) + 1} 块洞板`, act: '敲' }
    },
    playStatus: () => (tg ? (tg.phase === 'lead' ? `${Math.ceil(tg.phaseLeft())} 秒后冒头` : `${Math.ceil(tg.phaseLeft())} 秒`) : ''),
    scores: () => tg?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      tView.group.visible = v
    },
    result: null,
  }

  // ── 合影打卡 ──
  const hs = PHOTO_SITE
  const hView = createPhotoView(o.toon, o.tier, hs)
  group.add(hView.group)
  let hg: PhotoGame | null = null
  /** `?verify` 自动笑：倒数最后 0.3 s 按（截图验收用）。 */
  let autoPhoto = false
  const GRADE: Record<ShotGrade, string> = { good: '笑得正好', stiff: '笑僵了', blank: '走神了', out: '出框了' }
  /** 第 i 位入座者此刻该站哪（结算时退到排后散开）。 */
  const hSpot = (id: string, i: number, n: number) => {
    if (photo.room.phase === 'result') return photoHome(hs, i)
    return spotAt(hs, hg && !hg.done ? hg.spot(id) : spotOf(i, 0, n))
  }
  const photo: Table = {
    key: 'photo',
    name: hs.name,
    seal: '影',
    room: createSessionRoom({ rules: PHOTO_ROOM, fill: fill(hs.c, () => photo.room.seats()) }),
    at: hs.c,
    canJoin: (x, z) => nearPhoto(hs, x, z),
    wandered: () => false,
    walks: true,
    watchR: hs.joinR + WATCH_M,
    drop: id => hg?.drop(id),
    bonus: () => 0,
    drum: () => null,
    feat: () => (hg && hg.goods(GAME_ME) === PHOTO.shots ? { id: 'merryland.photo.smile', label: '张张都笑' } : null),
    begin(seed, ids) {
      hView.clear()
      hg = createPhoto({ seed, ids, bots: new Set(ids.filter(isNpc)) })
    },
    end() {
      hg = null
      hView.clear()
    },
    stepGame(dt) {
      const g = hg
      if (!g) return null
      if (photo.room.seat(GAME_ME)) {
        g.input(GAME_ME, { kind: 'at', ok: onSpot(hs, g.spot(GAME_ME), o.player.x, o.player.z) })
        if (verifyProbe && autoPhoto && g.phase === 'count' && g.phaseLeft() < 0.3) g.input(GAME_ME, { kind: 'smile' })
      }
      let rows: readonly ResultRow[] | null = null
      for (const e of g.step(dt)) {
        if (e.type === 'fx' && e.fx.kind === 'shutter') hView.shutter()
        else if (e.type === 'done') rows = e.rows
      }
      photo.stepLobby()
      return rows
    },
    stepLobby() {
      const seats = photo.room.seats()
      const ids = hg ? hg.players : seats.map(s => s.id)
      for (const s of seats) {
        const i = ids.indexOf(s.id)
        if (i < 0 || i >= PHOTO.spots) continue
        const p = hSpot(s.id, i, ids.length)
        if (s.kind === 'npc') borrower.steer(s.id, p.x, p.z, Math.sin(p.face), Math.cos(p.face), hg ? 3 : undefined)
        else if (s.id === GAME_ME && photo.room.phase !== 'result') o.player.walkTo(p.x, p.z, p.face)
      }
    },
    stepView(dt) {
      const g = hg && !hg.done ? hg : null
      const ph = photo.room.phase
      const seats = photo.room.seats()
      hView.step(
        dt,
        g
          ? g.players.map(id => ({ spot: g.spot(id), mine: id === GAME_ME, smile: g.smiling(id) }))
          : ph === 'open' || ph === 'countdown'
            ? seats.slice(0, PHOTO.spots).map((s, i) => ({ spot: spotOf(i, 0, seats.length), mine: s.id === GAME_ME, smile: false }))
            : [],
      )
    },
    input: () => !!hg && hg.input(GAME_ME, { kind: 'smile' }),
    playHud() {
      const g = hg
      if (!g || g.done || g.phase !== 'count') return null
      return { prompt: g.smiling(GAME_ME) ? '笑着别动' : `笑 · ${g.count()}`, act: '笑' }
    },
    playStatus() {
      const g = hg
      if (!g) return ''
      const k = `第 ${g.shot + 1} 张`
      const gr = g.grade(GAME_ME)
      return g.phase === 'flash' && gr ? `${k} · ${GRADE[gr]}` : g.phase === 'move' ? `${k} · 换位` : k
    },
    scores: () => hg?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      hView.group.visible = v
    },
    result: null,
  }

  // ── 一二三木头人 ──
  const fs = FREEZE_SITE
  const fView = createFreezeView(o.toon, o.tier, fs)
  group.add(fView.group)
  let fg: FreezeGame | null = null
  /** 本机正被这桌 walkTo（被看见领回去 / 验收自动跑）。 */
  let fWalk = false
  /** `?verify` 自动跑：念字时往铃走、转身就停、够得着就敲；greedy = 盯着也不停（截「被看见」用）。 */
  let autoFreeze: false | 'safe' | 'greedy' = false
  const fFace = Math.atan2(fs.u[0], fs.u[1])
  const fRelease = () => {
    if (!fWalk) return
    fWalk = false
    o.player.stopWalk()
  }
  const fWalkTo = (a: number, b: number) => {
    const p = laneAt(fs, a, b)
    o.player.walkTo(p.x, p.z, fFace)
    fWalk = true
  }
  const autoFreezeStep = (g: FreezeGame) => {
    if (g.canRing(GAME_ME)) {
      fRelease()
      g.input(GAME_ME, { kind: 'ring' })
      return
    }
    const ph = g.phase
    if (ph === 'go' || (autoFreeze === 'greedy' && (ph === 'turn' || ph === 'look'))) fWalkTo(FREEZE.len + FREEZE.bellD - 0.9, 0)
    else fRelease()
  }
  const freeze: Table = {
    key: 'freeze',
    name: fs.name,
    seal: '木',
    room: createSessionRoom({ rules: FREEZE_ROOM, fill: fill(fs.c, () => freeze.room.seats()) }),
    at: [laneAt(fs, FREEZE.len / 2, 0).x, laneAt(fs, FREEZE.len / 2, 0).z],
    canJoin: (x, z) => atFreezeStart(fs, x, z),
    wandered: (x, z) => !nearFreeze(fs, x, z, 3),
    walks: false,
    watchR: FREEZE.len / 2 + WATCH_M,
    drop: id => fg?.drop(id),
    bonus: () => 0,
    drum: () => null,
    feat: () => (fg && fg.order(GAME_ME) >= 0 && fg.caught(GAME_ME) === 0 ? { id: 'merryland.freeze.still', label: '一次没被看见' } : null),
    begin(seed, ids) {
      fView.clear()
      fRelease()
      fg = createFreeze({ seed, ids, bots: new Set(ids.filter(isNpc)) })
    },
    end() {
      fg = null
      fRelease()
      fView.clear()
    },
    stepGame(dt) {
      const g = fg
      if (!g) return null
      if (freeze.room.seat(GAME_ME)) {
        const me = freezeLane(fs, o.player.x, o.player.z)
        g.input(GAME_ME, { kind: 'pos', a: me.a, b: me.b })
        const m = g.mode(GAME_ME)
        // 被看见：按步行速度领回 6 m（不瞬移），退到位交还
        if (m === 'back') fWalkTo(g.backTo(GAME_ME), me.b)
        else if (verifyProbe && autoFreeze && m === 'run') autoFreezeStep(g)
        else fRelease()
      } else fRelease()
      let rows: readonly ResultRow[] | null = null
      for (const e of g.step(dt)) {
        if (e.type === 'fx' && e.fx.kind === 'ring') fView.ring()
        else if (e.type === 'done') rows = e.rows
      }
      freeze.stepLobby()
      return rows
    },
    stepLobby() {
      const g = fg
      const seats = freeze.room.seats()
      const ids = g ? g.players : seats.map(s => s.id)
      for (const s of seats) {
        if (s.kind !== 'npc') continue
        const i = ids.indexOf(s.id)
        if (i < 0) continue
        if (g) {
          const q = g.pos(s.id)
          const p = laneAt(fs, q.a, q.b)
          borrower.steer(s.id, p.x, p.z, fs.u[0], fs.u[1], 4.5)
        } else {
          const h = freezeHome(fs, i)
          borrower.steer(s.id, h.x, h.z, Math.sin(h.face), Math.cos(h.face))
        }
      }
    },
    stepView(dt) {
      const g = fg && !fg.done ? fg : null
      fView.step(dt, g ? g.facing() : 1, g ? g.phase : null)
    },
    input: () => !!fg && fg.input(GAME_ME, { kind: 'ring' }),
    playHud: () => (fg && !fg.done && fg.canRing(GAME_ME) ? { prompt: '敲铃', act: '敲' } : null),
    playStatus() {
      const g = fg
      if (!g) return ''
      const m = g.mode(GAME_ME)
      if (m === 'done') return `第 ${g.order(GAME_ME) + 1} 个敲到铃`
      if (m === 'back') return '被看见了 · 退回去'
      const t = `${Math.ceil(g.timeLeft())} 秒`
      if (g.phase === 'ready') return `站好 · ${t}`
      if (g.phase === 'go') return `${FREEZE.said.slice(0, g.said()).join('')} · ${t}`
      return `别动 · ${t}`
    },
    scores: () => fg?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      fView.group.visible = v
    },
    result: null,
  }

  // ── 丢沙包 ──
  const sd = DODGE_SITE
  const sView = createDodgeView(o.toon, o.tier, sd)
  group.add(sView.group)
  let sg: DodgeGame | null = null
  /** 本机正被这桌 walkTo（出局走到场边 / 验收站位）。 */
  let sWalk = false
  /** `?verify` 自动：catch = 站定、飞到跟前按 F 接；stand = 站着挨。 */
  let autoDodge: false | 'catch' | 'stand' = false
  const sRelease = () => {
    if (!sWalk) return
    sWalk = false
    o.player.stopWalk()
  }
  const sWalkTo = (a: number, b: number) => {
    const p = courtAt(sd, a, b)
    const q = courtAt(sd, 0, 0)
    o.player.walkTo(p.x, p.z, Math.atan2(q.x - p.x, q.z - p.z))
    sWalk = true
  }
  const dodge: Table = {
    key: 'dodge',
    name: sd.name,
    seal: '包',
    room: createSessionRoom({ rules: DODGE_ROOM, fill: fill(sd.c, () => dodge.room.seats()) }),
    at: sd.c,
    canJoin: (x, z) => atDodge(sd, x, z),
    wandered: (x, z) => !nearDodge(sd, x, z, 3),
    walks: false,
    watchR: DODGE.throwA + WATCH_M,
    drop: id => sg?.drop(id),
    bonus: () => 0,
    drum: () => null,
    feat: () => (sg && sg.done && !sg.out(GAME_ME) && sg.hits(GAME_ME) === 0 ? { id: 'merryland.dodge.clean', label: '一包没挨' } : null),
    begin(seed, ids) {
      sView.clear()
      sRelease()
      sg = createDodge({ seed, ids, bots: new Set(ids.filter(isNpc)) })
    },
    end() {
      sg = null
      sRelease()
      sView.clear()
    },
    stepGame(dt) {
      const g = sg
      if (!g) return null
      if (dodge.room.seat(GAME_ME)) {
        const me = courtOf(sd, o.player.x, o.player.z)
        if (g.out(GAME_ME)) {
          // 出局：按步行速度走到场边看，到了交还
          const sl = sideline(g.pos(GAME_ME).a, g.pos(GAME_ME).b)
          if (inDodge(me.a, me.b, 0.6)) sWalkTo(sl.a, sl.b)
          else sRelease()
        } else {
          g.input(GAME_ME, { kind: 'pos', a: me.a, b: me.b })
          if (verifyProbe && autoDodge) {
            const h = dodgeSpot(0)
            if (Math.hypot(me.a - h.a, me.b - h.b) > 0.3) sWalkTo(h.a, h.b)
            else sRelease()
            if (autoDodge === 'catch' && g.canCatch(GAME_ME)) g.input(GAME_ME, { kind: 'catch' })
          } else sRelease()
        }
      } else sRelease()
      let rows: readonly ResultRow[] | null = null
      for (const e of g.step(dt)) if (e.type === 'done') rows = e.rows
      dodge.stepLobby()
      return rows
    },
    stepLobby() {
      const g = sg
      const seats = dodge.room.seats()
      const ids = g ? g.players : seats.map(s => s.id)
      const mid = courtAt(sd, 0, 0)
      for (const s of seats) {
        if (s.kind !== 'npc') continue
        const i = ids.indexOf(s.id)
        if (i < 0) continue
        const q = g ? (g.out(s.id) ? sideline(g.pos(s.id).a, g.pos(s.id).b) : g.pos(s.id)) : dodgeSpot(i)
        const p = courtAt(sd, q.a, q.b)
        const fx = mid.x - p.x
        const fz = mid.z - p.z
        const n = Math.hypot(fx, fz) || 1
        borrower.steer(s.id, p.x, p.z, fx / n, fz / n, g && !g.out(s.id) ? 4.6 : undefined)
      }
    },
    stepView(dt) {
      const g = sg && !sg.done ? sg : null
      sView.step(dt, g ? g.bag() : null, g ? k => g.thrower(k) : null)
    },
    input: () => !!sg && sg.input(GAME_ME, { kind: 'catch' }),
    playHud: () => (sg && !sg.done && !sg.out(GAME_ME) && sg.aimedAt(GAME_ME) ? { prompt: '接沙包', act: '接' } : null),
    playStatus() {
      const g = sg
      if (!g) return ''
      if (g.out(GAME_ME)) return '出局 · 场边看'
      const t = `${Math.ceil(g.timeLeft())} 秒`
      if (g.phase === 'ready') return `站进场里 · ${t}`
      const me = courtOf(sd, o.player.x, o.player.z)
      if (!inDodge(me.a, me.b, 0.3)) return `回场里 · ${t}`
      return `${'●'.repeat(g.lives(GAME_ME))} · ${t}`
    },
    scores: () => sg?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      sView.group.visible = v
    },
    result: null,
  }

  // ── 斗陀螺 ──
  const td = TOP_SITE
  const ttView = createTopView(o.toon, o.tier, td)
  group.add(ttView.group)
  let ttg: TopGame | null = null
  /** 本机正被这桌 walkTo（验收自动追陀螺）。 */
  let ttWalk = false
  /** `?verify` 自动：追到自己陀螺外侧、转速低于 0.6 就抽。 */
  let autoTop = false
  const ttRelease = () => {
    if (!ttWalk) return
    ttWalk = false
    o.player.stopWalk()
  }
  const top: Table = {
    key: 'top',
    name: td.name,
    seal: '陀',
    room: createSessionRoom({ rules: TOP_ROOM, fill: fill(td.c, () => top.room.seats()) }),
    at: td.c,
    canJoin: (x, z) => atTop(td, x, z),
    wandered: (x, z) => !nearTop(td, x, z, 3),
    walks: false,
    watchR: TOP.roamR + WATCH_M,
    drop: id => ttg?.drop(id),
    bonus: () => 0,
    drum: () => null,
    feat: () => (ttg && ttg.done && !ttg.out(GAME_ME) && ttg.players.length >= 2 ? { id: 'merryland.top.last', label: '转到最后' } : null),
    begin(seed, ids) {
      ttView.clear()
      ttRelease()
      ttg = createTop({ seed, ids, bots: new Set(ids.filter(isNpc)) })
    },
    end() {
      ttg = null
      ttRelease()
      ttView.clear()
    },
    stepGame(dt) {
      const g = ttg
      if (!g) return null
      if (top.room.seat(GAME_ME)) {
        const me = ringOf(td, o.player.x, o.player.z)
        g.input(GAME_ME, { kind: 'pos', a: me.a, b: me.b })
        if (verifyProbe && autoTop && !g.out(GAME_ME) && g.phase === 'play') {
          const t = g.top(GAME_ME)
          const r = Math.hypot(t.a, t.b) || 1
          const w = { a: t.a + (t.a / r) * 1.0, b: t.b + (t.b / r) * 1.0 }
          if (Math.hypot(me.a - w.a, me.b - w.b) > 0.4) {
            const p = ringAt(td, w.a, w.b)
            const q = ringAt(td, t.a, t.b)
            o.player.walkTo(p.x, p.z, Math.atan2(q.x - p.x, q.z - p.z))
            ttWalk = true
          } else ttRelease()
          if (t.spin < 0.6 && g.canWhip(GAME_ME)) g.input(GAME_ME, { kind: 'whip' })
        } else ttRelease()
      } else ttRelease()
      let rows: readonly ResultRow[] | null = null
      for (const e of g.step(dt)) if (e.type === 'done') rows = e.rows
      top.stepLobby()
      return rows
    },
    stepLobby() {
      const g = ttg
      const seats = top.room.seats()
      const ids = g ? g.players : seats.map(s => s.id)
      for (const s of seats) {
        if (s.kind !== 'npc') continue
        const i = ids.indexOf(s.id)
        if (i < 0) continue
        const h = topSpot(i, ids.length)
        const q = g ? g.pos(s.id) : h
        const t = g ? g.top(s.id) : { a: h.ta, b: h.tb }
        const p = ringAt(td, q.a, q.b)
        const f = ringAt(td, t.a, t.b)
        const fx = f.x - p.x
        const fz = f.z - p.z
        const n = Math.hypot(fx, fz) || 1
        borrower.steer(s.id, p.x, p.z, fx / n, fz / n, g && !g.out(s.id) ? 3.6 : undefined)
      }
    },
    stepView(dt) {
      const g = ttg && !ttg.done ? ttg : null
      ttView.step(dt, g ? g.players.map(id => ({ top: g.top(id), who: id === GAME_ME ? ringOf(td, o.player.x, o.player.z) : g.pos(id), lash: g.lastWhip(id) })) : null)
    },
    input: () => !!ttg && ttg.input(GAME_ME, { kind: 'whip' }),
    playHud: () => (ttg && !ttg.done && !ttg.out(GAME_ME) && ttg.canWhip(GAME_ME) ? { prompt: '抽一鞭', act: '抽' } : null),
    playStatus() {
      const g = ttg
      if (!g) return ''
      const t = g.top(GAME_ME)
      if (t.out) return t.out === 'ring' ? '出圈了 · 场边看' : '倒了 · 场边看'
      const left = `${Math.ceil(g.timeLeft())} 秒`
      if (g.phase === 'ready') return `放陀螺 · ${left}`
      return `转速 ${'●'.repeat(Math.max(1, Math.ceil(t.spin * 5)))} · ${left}`
    },
    scores: () => ttg?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      ttView.group.visible = v
    },
    result: null,
  }

  const tables = [xiuqiu, ringtoss, dragon, riddle, parade, lantern, rat, photo, freeze, dodge, top] as const
  const obstacles: MldObstacle[] = [...xView.obstacles, ...rView.obstacles, ...dView.obstacles, ...gView.obstacles, ...lView.obstacles, ...tView.obstacles, ...hView.obstacles, ...fView.obstacles, ...sView.obstacles, ...ttView.obstacles]
  o.extra.push(...obstacles)
  const triangles = xView.triangles + rView.triangles + dView.triangles + gView.triangles + pView.triangles + lView.triangles + tView.triangles + hView.triangles + fView.triangles + sView.triangles + ttView.triangles
  /** 本机正被套圈 / 舞龙接管走位。 */
  let walking = false

  const seated = (): Table | null => tables.find(t => t.room.seat(GAME_ME)) ?? null

  const leave = (t: Table) => {
    t.drop(GAME_ME)
    t.room.leave(GAME_ME)
  }

  const reward = (t: Table, rows: readonly ResultRow[]) => {
    const mine = rows.find(r => r.id === GAME_ME)
    if (!mine || !t.room.seat(GAME_ME)) return
    const bonus = t.bonus()
    const n = rewardFor(mine.rank, rows.length) + bonus
    link.grantTickets(n, `merryland:${t.key}`)
    const first = mine.rank === 1 && rows.length > 1 && link.achievement(`merryland.${t.key}.win`)
    if (bonus) link.achievement(`merryland.${t.key}.team`)
    const feat = t.feat?.() ?? null
    if (feat) link.achievement(feat.id)
    t.result = { rank: mine.rank, tickets: n }
    toasts.push(`${t.name} · 第 ${mine.rank} 名 · 奖券 +${n}${bonus ? `（全队 +${bonus}）` : ''}${feat ? ` · ${feat.label}` : ''}${first ? ' · 首胜' : ''}`)
  }

  const onRoom = (t: Table, evs: readonly RoomEvent[]) => {
    for (const e of evs) {
      if (e.type === 'released') borrower.release(e.ids)
      else if (e.type === 'start') {
        t.result = null
        t.begin(e.seed, e.ids)
      } else if (e.type === 'end') reward(t, e.rows)
      else if (e.type === 'abort') t.end()
      else if (e.type === 'phase' && e.phase === 'open') {
        // 结算 / 中止回 open 时座位已清；本机还在座 = 倒数到点借不够游客，提示一次。
        if (t.room.seat(GAME_ME)) toasts.push(`${t.name} · 附近人少，再等等`)
        t.result = null
        t.end()
      }
    }
  }

  const rowsOf = (t: Table): PanelRow[] => {
    const seats = t.room.seats()
    const nameOf = (id: string) => (id === GAME_ME ? ME_NAME : (seats.find(s => s.id === id)?.name ?? '游客'))
    const sc = t.room.phase === 'playing' || t.room.phase === 'result' ? t.scores() : null
    const rows: PanelRow[] = sc
      ? [...sc].sort((a, b) => a.rank - b.rank).map(r => ({ id: r.id, name: nameOf(r.id), score: r.score, rank: r.rank, me: r.id === GAME_ME }))
      : seats.map(s => ({ id: s.id, name: nameOf(s.id), score: null, rank: null, me: s.id === GAME_ME }))
    const cap = mobile ? 4 : 8
    if (rows.length <= cap) return rows
    const head = rows.slice(0, cap - 1)
    const me = rows.find(r => r.me)
    return me && !head.includes(me) ? [...head, me] : rows.slice(0, cap)
  }

  const viewOf = (t: Table, sitting: boolean): PanelView => {
    const ph = t.room.phase
    const seat = t.room.seat(GAME_ME)
    let status = ''
    if (ph === 'open') status = seat?.ready ? `开局 ${Math.ceil(t.room.remaining())} 秒` : `等人 ${Math.ceil(t.room.remaining())} 秒`
    else if (ph === 'playing') status = sitting ? t.playStatus() : '观战'
    else if (ph === 'result') status = t.result ? `奖券 +${t.result.tickets}` : '结算'
    return {
      key: t.key,
      seal: t.seal,
      title: t.name,
      status,
      count: ph === 'countdown' ? Math.max(1, Math.ceil(t.room.remaining())) : null,
      rows: rowsOf(t),
      meter: sitting && ph === 'playing' ? t.meter() : null,
      drum: sitting && ph === 'playing' ? t.drum() : null,
      riddle: ph === 'playing' || ph === 'result' ? (t.card?.() ?? null) : null,
    }
  }

  // ── 结算让镜（cam-lane.ts）：本机在座或在看的场子结算时，挡在镜头 → 玩家之间的 NPC 让到走廊外，面朝场心 ──
  /** 已让开的 NPC → 让到哪（结算期每帧盖过场子自己的站位目标）。 */
  const aside = new Map<string, readonly [number, number]>()
  const giveCam = () => {
    const l = camLine(o.player)
    const keep = new Set<string>()
    if (l) {
      for (const t of tables) {
        if (t.room.phase !== 'result') continue
        if (!t.room.seat(GAME_ME) && Math.hypot(o.player.x - t.at[0], o.player.z - t.at[1]) > t.watchR) continue
        for (const s of t.room.seats()) {
          if (s.kind !== 'npc') continue
          const b = borrower.get(s.id)
          if (!b) continue
          let spot = aside.get(s.id) ?? null
          if (spot && laneSide(l, spot[0], spot[1]) !== null) spot = null
          spot ??= asideSpot(l, b.vis.x, b.vis.z, (x, z) => walkable(x, z, 0.3))
          if (!spot) continue
          keep.add(s.id)
          aside.set(s.id, spot)
          borrower.steer(s.id, spot[0], spot[1], t.at[0] - spot[0], t.at[1] - spot[1])
        }
      }
    }
    for (const id of aside.keys()) if (!keep.has(id)) aside.delete(id)
  }

  const host: GameHost = {
    group,
    triangles,
    get busy() {
      return seated() !== null
    },
    hud() {
      if (o.blocked()) return null
      const t = seated()
      if (t) {
        const ph = t.room.phase
        if (ph === 'playing') return t.playHud()
        if (ph === 'result') return null
        return ph === 'open' && !t.room.seat(GAME_ME)?.ready ? { prompt: `准备 · ${t.name}`, act: '准备' } : { prompt: `离座 · ${t.name}`, act: '离座' }
      }
      for (const t of tables) {
        const ph = t.room.phase
        if ((ph === 'open' || ph === 'countdown') && t.canJoin(o.player.x, o.player.z)) return { prompt: `一起玩 · ${t.name}`, act: '入座' }
      }
      return null
    },
    interact() {
      if (o.blocked()) return false
      const t = seated()
      if (t) {
        const ph = t.room.phase
        if (ph === 'playing') return t.input()
        if (ph === 'result') return false
        if (ph === 'open' && !t.room.seat(GAME_ME)?.ready) return t.room.setReady(GAME_ME, true)
        leave(t)
        return true
      }
      for (const t of tables) {
        const ph = t.room.phase
        if ((ph === 'open' || ph === 'countdown') && t.canJoin(o.player.x, o.player.z)) return t.room.join(GAME_ME, 'local', ME_NAME) === 'ok'
      }
      return false
    },
    step(dt) {
      const px = o.player.x
      const pz = o.player.z
      const blocked = o.blocked()
      let shown: PanelView | null = null
      for (const t of tables) {
        if (t.room.seat(GAME_ME) && (blocked || t.wandered(px, pz))) leave(t)
        onRoom(t, t.room.step(dt))
        if (t.room.phase === 'playing') {
          const rows = t.stepGame(dt)
          if (rows) t.room.finish(rows)
        } else t.stepLobby()
        t.stepView(dt)
        const d = Math.hypot(px - t.at[0], pz - t.at[1])
        t.setVisible(d <= showM)
        const sitting = !!t.room.seat(GAME_ME)
        const live = t.room.phase === 'playing' || t.room.phase === 'result'
        const near = live && !sitting && d <= t.watchR
        if (near) t.room.watch(GAME_ME)
        else t.room.unwatch(GAME_ME)
        if (sitting) shown = viewOf(t, true)
        else if (near && !shown) shown = viewOf(t, false)
      }
      giveCam()
      borrower.step(dt)
      const hold = tables.some(t => t.walks && !!t.room.seat(GAME_ME) && t.room.phase !== 'result')
      if (walking && !hold) o.player.stopWalk()
      walking = hold
      panel.set(blocked ? null : shown)
    },
    takeToast: () => toasts.shift() ?? null,
    state: () => {
      const m = xg?.mark() ?? null
      return {
        xiuqiu: xiuqiu.room.phase,
        ringtoss: ringtoss.room.phase,
        dragon: dragon.room.phase,
        riddle: riddle.room.phase,
        parade: parade.room.phase,
        lantern: lantern.room.phase,
        rat: rat.room.phase,
        photo: photo.room.phase,
        freeze: freeze.room.phase,
        dodge: dodge.room.phase,
        top: top.room.phase,
        qi: dgm ? Math.round(dgm.qi * 100) / 100 : null,
        seated: seated()?.key ?? null,
        tickets: link.balance(),
        mark: m ? { x: m.x, z: m.z, hot: m.hot } : null,
        meter: ringtoss.meter(),
        borrowed: borrower.count,
        ringAt: rs.counter,
      }
    },
    reset() {
      for (const t of tables) {
        borrower.release(t.room.abort())
        t.result = null
        t.end()
      }
      yielders.clear()
      aside.clear()
      coast = null
      pView.clear()
      lView.clear()
      tView.clear()
      hView.clear()
      fView.clear()
      sView.clear()
      borrower.releaseAll()
      camReset()
      if (walking) o.player.stopWalk()
      walking = false
      toasts.length = 0
      panel.set(null)
    },
    dispose() {
      host.reset()
      for (const ob of obstacles) {
        const i = o.extra.indexOf(ob)
        if (i >= 0) o.extra.splice(i, 1)
      }
      if (verifyProbe) delete (globalThis as { __mldGames?: unknown }).__mldGames
      panel.dispose()
      xView.dispose()
      rView.dispose()
      dView.dispose()
      gView.dispose()
      pView.dispose()
      lView.dispose()
      tView.dispose()
      hView.dispose()
      fView.dispose()
      sView.dispose()
      group.removeFromParent()
    },
  }
  // `?verify` 无头验收：只读探针挂 globalThis.__mldGames（state / hud），线上不挂。
  if (verifyProbe) {
    Object.assign(globalThis, {
      __mldGames: {
        state: host.state,
        hud: host.hud,
        /** 舞龙：本机每拍自动踩准（截图看龙抬头用）。 */
        autoLift(on = true) {
          autoLift = on
        },
        /** 舞龙场心 / 鼓架 / 起步站位（取景用）。 */
        dragonAt: () => ({ at: dc.at, drum: dc.drum, rot: dc.rot, head: lobbySpot(dRoute, 0), tri: dView.triangles, meshes: dView.group.children.length }),
        /** 猜灯谜：本机自动走到谜底灯下挂签。 */
        autoAnswer(on = true) {
          autoAnswer = on
        },
        /** 跟彩车：本机自动跑去最近的空圈入位。 */
        autoParade(on = true) {
          autoParade = on
        },
        /** 跟彩车：彩车位姿 / 方向 / 阶段 / 当前阵 / 本机圈位 / 热度（取景用）。 */
        paradeAt: () => {
          const p = pPose()
          const fm = pg?.formation() ?? null
          return {
            x: p.x,
            z: p.z,
            hx: p.hx,
            hz: p.hz,
            dir: pDir,
            coast: !!coast,
            phase: pg?.phase ?? null,
            round: pg?.round ?? 0,
            shape: fm?.shape ?? null,
            m: fm?.m ?? 0,
            slots: fm && pg ? Array.from({ length: fm.m }, (_, i) => ({ ...pg!.slot(i)!, holder: pg!.holder(i) })) : [],
            mine: pg?.slotOf(GAME_ME) ?? -1,
            posed: pg?.posed(GAME_ME) ?? 0,
            heat: pg ? Math.round(pg.heat() * 100) / 100 : null,
            yielders: yielders.size,
            stations: ps.stations,
            home: paradeHome(courses[pDir], 0),
            tri: pView.triangles,
            meshes: pView.group.children.length,
            view: pView.probe(),
          }
        },
        /** 借游客诊断：near 周围可借游客数（45 m 内 / 90 m 内 / 90 m 内直线可走）。 */
        lendable(x: number, z: number) {
          const ok = (a: (typeof o.agents)[number]) => a.activity === 'walk' || a.activity === 'linger' || a.activity === 'photo'
          const all = o.agents.filter(ok).map(a => ({ a, d: Math.hypot(a.x - x, a.z - z) }))
          return { total: o.agents.length, lendable: all.length, near: all.filter(c => c.d <= BORROW_M).length, far: all.filter(c => c.d > BORROW_M && c.d <= BORROW_FAR.reach).length, held: borrower.count }
        },
        /** 结算让镜：已让开几个、此刻还在镜头 → 玩家走廊里的借来 NPC（画面位置）。 */
        camLane: () => {
          const l = camLine(o.player)
          const inLane: string[] = []
          if (l) for (const t of tables) for (const s of t.room.seats()) {
            const b = s.kind === 'npc' ? borrower.get(s.id) : null
            if (b && laneSide(l, b.vis.x, b.vis.z) !== null) inLane.push(`${t.key}:${s.id}`)
          }
          return { line: l && { cx: +l.cx.toFixed(2), cz: +l.cz.toFixed(2), len: +l.len.toFixed(2) }, aside: aside.size, inLane }
        },
        /** 选址用：(x, z) 周围 r 米内的小件（实例逐个、普通网格按包围球；灌丛等无碰撞件占位表看不到）。树实例按视锥压缩，先把镜头对准那片再查。 */
        sceneryNear(x: number, z: number, r = 12) {
          let root: THREE.Object3D = group
          while (root.parent) root = root.parent
          const out: { kind: string; x: number; z: number; s: number }[] = []
          const m = new THREE.Matrix4()
          const sp = new THREE.Sphere()
          root.traverse(ob => {
            if (ob instanceof THREE.Mesh && !(ob instanceof THREE.InstancedMesh) && ob.geometry) {
              if (!ob.geometry.boundingSphere) ob.geometry.computeBoundingSphere()
              sp.copy(ob.geometry.boundingSphere!).applyMatrix4(ob.matrixWorld)
              if (sp.radius < 6 && Math.hypot(sp.center.x - x, sp.center.z - z) <= r) out.push({ kind: ob.name || ob.parent?.name || '?', x: +sp.center.x.toFixed(2), z: +sp.center.z.toFixed(2), s: +sp.radius.toFixed(2) })
            }
            if (!(ob instanceof THREE.InstancedMesh)) return
            for (let i = 0; i < ob.count; i++) {
              ob.getMatrixAt(i, m)
              const e = m.elements
              if (Math.hypot(e[12] - x, e[14] - z) <= r) out.push({ kind: ob.name, x: +e[12].toFixed(2), z: +e[14].toFixed(2), s: +Math.hypot(e[0], e[1], e[2]).toFixed(2) })
            }
          })
          return out
        },
        /** 打竹鼠：本机自动走洞敲。 */
        autoRat(on = true) {
          autoRat = on
        },
        /** 打竹鼠摊位 / 洞板 / 本局（取景用）。 */
        ratAt: () => ({
          c: ts.c,
          n: ts.n,
          front: [0, 1, 2, 3].map(k => ratFront(ts, k)),
          tri: tView.triangles,
          meshes: tView.group.children.length,
          phase: tg?.phase ?? null,
          board: tg ? tg.board(GAME_ME) : -1,
          cursor: tg ? tg.cursor(GAME_ME) : -1,
          hits: tg ? tg.players.map(id => tg!.hits(id)) : [],
          scores: tg?.scores() ?? [],
          view: tView.probe(),
        }),
        /** 合影打卡：本机倒数最后 0.3 s 自动笑。 */
        autoPhoto(on = true) {
          autoPhoto = on
        },
        /** 合影打卡站位 / 相机 / 本局（取景用）。 */
        photoAt: () => ({
          c: hs.c,
          n: hs.n,
          cam: [hs.c[0] + hs.n[0] * hs.camD, hs.c[1] + hs.n[1] * hs.camD],
          spots: Array.from({ length: PHOTO.spots }, (_, j) => spotAt(hs, j)),
          tri: hView.triangles,
          meshes: hView.group.children.length,
          phase: hg?.phase ?? null,
          shot: hg?.shot ?? -1,
          spot: hg ? hg.spot(GAME_ME) : -1,
          grade: hg?.grade(GAME_ME) ?? null,
          goods: hg ? hg.goods(GAME_ME) : 0,
          scores: hg?.scores() ?? [],
          view: hView.probe(),
        }),
        /** 丢沙包：本机自动站中间（catch = 飞到跟前按 F 接 / stand = 站着挨；false 关）。 */
        autoDodge(mode: false | 'catch' | 'stand' = 'catch') {
          autoDodge = mode
        },
        /** 丢沙包场子 / 两头扔的人 / 本局（取景用）。 */
        dodgeAt: () => {
          const g = sg
          return {
            c: sd.c,
            u: sd.u,
            throwA: DODGE.throwA,
            home: courtAt(sd, dodgeSpot(0).a, dodgeSpot(0).b),
            tri: sView.triangles,
            meshes: sView.group.children.length,
            phase: g?.phase ?? null,
            me: g ? { ...g.pos(GAME_ME), lives: g.lives(GAME_ME), hits: g.hits(GAME_ME), catches: g.catches(GAME_ME), out: g.out(GAME_ME) } : null,
            players: g ? g.players.map(id => ({ id, ...g.pos(id), lives: g.lives(id), out: g.out(id) })) : [],
            bag: g?.bag() ?? null,
            scores: g?.scores() ?? [],
            view: sView.probe(),
          }
        },
        /** 斗陀螺：本机自动追自己的陀螺、转速低就抽（false 关）。 */
        autoTop(on = true) {
          autoTop = on
        },
        /** 斗陀螺圈 / 本局（取景用）。 */
        topAt: () => {
          const g = ttg
          return {
            c: td.c,
            ringR: TOP.ringR,
            home: ringAt(td, topSpot(0, 5).a, topSpot(0, 5).b),
            tri: ttView.triangles,
            meshes: ttView.group.children.length,
            phase: g?.phase ?? null,
            me: g ? { ...g.pos(GAME_ME), top: g.top(GAME_ME), whips: g.whips(GAME_ME), bumps: g.bumps(GAME_ME), out: g.out(GAME_ME), can: g.canWhip(GAME_ME) } : null,
            players: g ? g.players.map(id => ({ id, ...g.top(id) })) : [],
            scores: g?.scores() ?? [],
            view: ttView.probe(),
          }
        },
        /** 一二三木头人：本机自动跑（safe 转身就停 / greedy 盯着也跑；false 关）。 */
        autoFreeze(mode: false | 'safe' | 'greedy' = 'safe') {
          autoFreeze = mode
        },
        /** 一二三木头人跑道 / 铃 / 木头人 / 本局（取景用）。 */
        freezeAt: () => {
          const g = fg
          return {
            c: fs.c,
            u: fs.u,
            len: FREEZE.len,
            home: freezeHome(fs, 0),
            bell: bellAt(fs),
            caller: callerAt(fs),
            tri: fView.triangles,
            meshes: fView.group.children.length,
            phase: g?.phase ?? null,
            said: g?.said() ?? 0,
            facing: g?.facing() ?? null,
            me: g ? { ...g.pos(GAME_ME), mode: g.mode(GAME_ME), caught: g.caught(GAME_ME), order: g.order(GAME_ME), back: g.backTo(GAME_ME) } : null,
            runners: g ? g.players.map(id => ({ id, ...g.pos(id), mode: g.mode(id), order: g.order(id) })) : [],
            scores: g?.scores() ?? [],
            view: fView.probe(),
          }
        },
        /** 放河灯：本机自动放灯 + 沿岸点赞。 */
        autoLantern(on = true) {
          autoLantern = on
        },
        /** 放河灯石埠 / 水路 / 岸线 / 本局（取景用）。 */
        lanternAt: () => ({
          steps: lc.steps,
          n: lc.n,
          drift: lc.drift,
          bank: lc.bank,
          home: lanternHome(lc, 0, 1),
          tri: lView.triangles,
          meshes: lView.group.children.length,
          phase: lgm?.phase ?? null,
          wish: lgm?.wish(GAME_ME) ?? null,
          mine: lgm?.mine(GAME_ME) ?? -1,
          given: lgm?.given(GAME_ME) ?? 0,
          received: lgm?.received(GAME_ME) ?? 0,
          lamps: lgm ? lgm.lanterns().map((l, i) => ({ owner: l.owner, likes: l.likes.size, ...lgm!.at(i) })) : [],
          view: lView.probe(),
        }),
        /** 猜灯谜场心 / 三盏灯 / 灯楼 / 本题（取景用）。 */
        riddleAt: () => {
          const c = gg?.current() ?? null
          return {
            at: gc.at,
            rot: gc.rot,
            lamps: [0, 1, 2].map(i => lanternSpot(gc, i)),
            home: riddleHome(gc, 0, 1),
            tri: gView.triangles,
            meshes: gView.group.children.length,
            phase: gg?.phase ?? null,
            round: gg?.round ?? 0,
            q: c?.riddle.q ?? null,
            opts: c?.opts ?? null,
            answer: c?.answer ?? -1,
            pick: gg?.pick(GAME_ME) ?? -1,
            right: gg?.right(GAME_ME) ?? 0,
            lamp: gView.probe(),
          }
        },
      },
    })
  }
  return host
}
