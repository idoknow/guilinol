/**
 * IDOK-644 V1 合影打卡一桌（L2 · 宿主侧）：房间 + 规则（rules.ts）+ 场景件（view.ts）+ 快门签（cue.ts）+ 音效（audio.ts）接到小游戏宿主。
 *
 * 让「拍照打卡」像个游戏（12-10 老板：莫名其妙、要提示、要有体验感）：
 * - 站进场子先亮匾说规则（tip）；入座开拍后镜头缓转到木箱相机一侧（看得见大家正脸），散场还原；玩家自己拖视角就不再抢。
 * - 每张：换位时签上写「等大家站好 · 还差 n 人」，NPC 真到位（按借来游客的画面位置报给规则）才倒数；
 *   倒数 3·2·1 一拍一声木鱼，指针走进金格时按笑；笑了脸上真笑，笑早了笑容僵住（换表情几何，不加网格）。
 * - 快门：咔嚓 + 镁光盘闪 + 白闪，签上盖成绩章，笑得正好再响两声小铃。
 * - 第三张快门那一刻：从木箱相机机位出一张全员合影票根（photo/ticket-api.ts requestTicket，frame 固定机位）。
 * 本机在座才转镜 / 出声 / 出票；观战只看场景件。
 */
import type {ToonSet} from '../../../style/toon.ts'
import type {MldTier} from '../../../core/types.ts'
import {floorAt} from '../../../../collision.ts'
import {MLD_PARK_Y} from '../../../../contract.ts'
import {TICKET_PHOTO_ASPECT} from '../../../../photo/plan.ts'
import {requestTicket, type TicketFrame} from '../../../../photo/ticket-api.ts'
import {createSessionRoom, type NpcOffer, type ResultRow} from '../../session-room.ts'
import type {Borrower} from '../borrow.ts'
import {PHOTO_SITE} from '../sites.ts'
import {GAME_ME, isNpc, type GamePlayer, type Table} from '../table.ts'
import {createPhotoAudio} from './audio.ts'
import type {ShutterView} from './cue.ts'
import {
  PHOTO,
  PHOTO_ROOM,
  SMILE_U,
  camAt,
  createPhoto,
  nearPhoto,
  onSpot,
  photoHome,
  photoT,
  spotAt,
  spotOf,
  type PhotoGame,
  type ShotGrade,
} from './rules.ts'
import {createPhotoView, type PhotoView} from './view.ts'

export interface PhotoTableCtx {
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

export interface PhotoTable {
  readonly table: Table
  readonly view: PhotoView
  /** `?verify`：倒数最后 0.3 s 自动笑。 */
  setAuto(on: boolean): void
  probe(): Record<string, unknown>
  dispose(): void
}

/** 入座开拍的镜头：俯一点、吊臂收到 3.4 m 看正脸（不低于 followMin 3.2，还原才对得上）。 */
const CAM = {pitch: -0.1, boom: 3.4, rate: 4} as const
/** NPC 离站位心多近算到位（借来游客追位比玩家松）。 */
const NPC_AT = 0.7
const NPC_RUSH = 3
const TIP_LOBBY = '连拍三张 · 指针走进金格就笑'
const TIP_PLAY = '指针走进金格就笑，笑早会僵'
const LINE = ['老照相馆合影留念', '一张笑得正好', '两张笑得正好', '三张都笑得正好'] as const

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const pointsOf = (g: ShotGrade, all: boolean) =>
  (g === 'good' ? PHOTO.good : g === 'stiff' ? PHOTO.stiff : 0) + (all ? PHOTO.all : 0)

export function createPhotoTable(ctx: PhotoTableCtx): PhotoTable {
  const hs = PHOTO_SITE
  const pl = ctx.player
  const view = createPhotoView(ctx.toon, ctx.tier, hs)
  const audio = createPhotoAudio()
  let hg: PhotoGame | null = null
  let auto = false
  /** 本机每张成绩 / 上一张全员齐与得分（快门签）。 */
  const mine: (ShotGrade | null)[] = Array.from({length: PHOTO.shots}, () => null)
  let lastAll = false
  let lastPts = 0
  /** 最后一张已交给票根出片（签不再自己白闪）。 */
  let ticketed = false
  let lastTick = 0

  /** 第 i 位入座者此刻该站哪（结算时退到排后散开）。 */
  const target = (id: string, i: number, n: number) => {
    if (room.phase === 'result') return photoHome(hs, i)
    return spotAt(hs, hg && !hg.done ? hg.spot(id) : spotOf(i, 0, n))
  }

  /** 全员合影机位：木箱相机镜头前 0.4 m、镜头高，看站人那段排的胸口；视角框下全排 + 头顶留白。 */
  const groupFrame = (g: PhotoGame): TicketFrame => {
    const [tx, tz] = photoT(hs)
    let lo = Infinity
    let hi = -Infinity
    for (const id of g.players) {
      const p = spotAt(hs, g.spot(id))
      const a = (p.x - hs.c[0]) * tx + (p.z - hs.c[1]) * tz
      lo = Math.min(lo, a)
      hi = Math.max(hi, a)
    }
    const mid = Number.isFinite(lo) ? (lo + hi) / 2 : 0
    const w = (Number.isFinite(lo) ? hi - lo : 0) + 1.8
    const cam = camAt(hs)
    const ex = cam.x - hs.n[0] * 0.4
    const ez = cam.z - hs.n[1] * 0.4
    const ax = hs.c[0] + tx * mid
    const az = hs.c[1] + tz * mid
    const ga = MLD_PARK_Y + floorAt(ax, az)
    const d = Math.hypot(ax - ex, az - ez)
    const fitW = 2 * Math.atan(w / 2 / d / TICKET_PHOTO_ASPECT)
    const fitH = 2 * Math.atan(1.25 / d)
    const fovDeg = Math.min(70, Math.max(30, (Math.max(fitW, fitH) * 180) / Math.PI) * 1.22)
    return {
      eye: [ex, MLD_PARK_Y + floorAt(ex, ez) + 1.45, ez],
      at: [ax, ga + 1.02, az],
      fovDeg,
    }
  }

  const groupTicket = (g: PhotoGame) => {
    const goods = mine.filter(x => x === 'good').length
    ticketed = requestTicket({
      source: 'photo-group',
      title: hs.name,
      line: LINE[Math.min(LINE.length - 1, goods)],
      stamp: '老照相馆',
      tag: {goods, people: g.players.length},
      frame: groupFrame(g),
    })
  }

  // ── 镜头：入座开拍（倒数 / 进行中）缓转到相机一侧看正脸，离座 / 结算还原俯仰与吊臂 ──
  let camOn = false
  let camEase = false
  let camP0 = 0
  let zoomD = 0
  /** 吊臂按相对量缩放（ParkPlayer.zoom 单次夹 ±400，分段施加，还原时原样反向）。 */
  const zoomBy = (d: number) => {
    for (let left = d; Math.abs(left) > 1e-3; ) {
      const step = Math.max(-400, Math.min(400, left))
      pl.zoom?.(step)
      left -= step
    }
  }
  let lastYaw = 0
  let lastPitch = 0
  const camOff = () => {
    if (!camOn) return
    camOn = false
    camEase = false
    zoomBy(-zoomD)
    zoomD = 0
    if (pl.pitch !== undefined) pl.pitch = camP0
  }
  const camStep = (dt: number) => {
    if (pl.yaw === undefined || pl.pitch === undefined || !pl.zoom || !pl.cameraDistance) return
    const ph = room.phase
    const on = !!room.seat(GAME_ME) && (ph === 'countdown' || ph === 'playing')
    if (on && !camOn) {
      camOn = true
      camEase = true
      camP0 = pl.pitch
      const b = pl.cameraDistance()
      zoomD = b > 0.5 ? Math.log(CAM.boom / b) / 0.0015 : 0
      zoomBy(zoomD)
      lastYaw = pl.yaw
      lastPitch = pl.pitch
    } else if (!on && camOn) camOff()
    if (!camOn || !camEase) return
    // 玩家自己拖过视角就不再抢
    if (Math.abs(wrap(pl.yaw - lastYaw)) > 0.03 || Math.abs(pl.pitch - lastPitch) > 1e-3) {
      camEase = false
      return
    }
    const seats = room.seats()
    const ids = hg ? hg.players : seats.map(s => s.id)
    const i = ids.indexOf(GAME_ME)
    const me = i >= 0 ? target(GAME_ME, i, ids.length) : {x: pl.x, z: pl.z}
    const c = camAt(hs)
    const k = 1 - Math.exp(-CAM.rate * dt)
    pl.yaw = wrap(pl.yaw + wrap(Math.atan2(c.x - me.x, c.z - me.z) - pl.yaw) * k)
    pl.pitch += (CAM.pitch - pl.pitch) * k
    lastYaw = pl.yaw
    lastPitch = pl.pitch
  }

  /** 本机脸：按了笑就笑，笑过了快门还没到就僵住；快门后按这张成绩定格。 */
  const face = (): 'neutral' | 'smile' | 'serious' => {
    const g = hg
    if (!g || g.done || !room.seat(GAME_ME)) return 'neutral'
    if (g.phase === 'count') return g.pressU(GAME_ME) === null ? 'neutral' : g.smiling(GAME_ME) ? 'smile' : 'serious'
    if (g.phase === 'flash') {
      const gr = mine[g.shot]
      return gr === 'good' ? 'smile' : gr === 'stiff' ? 'serious' : 'neutral'
    }
    return 'neutral'
  }

  const room = createSessionRoom({
    rules: PHOTO_ROOM,
    fill: ctx.fill(hs.c, () => room.seats()),
  })
  const table: Table = {
    key: 'photo',
    name: hs.name,
    seal: '影',
    room,
    at: hs.c,
    canJoin: (x, z) => nearPhoto(hs, x, z),
    wandered: () => false,
    walks: true,
    watchR: hs.joinR + ctx.watchM,
    drop: id => hg?.drop(id),
    bonus: () => 0,
    drum: () => null,
    feat: () => (hg && hg.goods(GAME_ME) === PHOTO.shots ? {id: 'merryland.photo.smile', label: '张张都笑'} : null),
    tip() {
      const ph = room.phase
      if (ph === 'open' || ph === 'countdown') return TIP_LOBBY
      return ph === 'playing' && hg && !hg.done && hg.shot === 0 && hg.phase !== 'flash' && room.seat(GAME_ME)
        ? TIP_PLAY
        : null
    },
    shutter(): ShutterView | null {
      const g = hg
      if (!g || g.done || !room.seat(GAME_ME)) return null
      return {
        shot: g.shot,
        shots: PHOTO.shots,
        phase: g.phase === 'move' ? 'wait' : g.phase === 'count' ? 'count' : 'flash',
        u: g.countU(),
        gold: SMILE_U,
        press: g.pressU(GAME_ME),
        waiting: g.waiting(),
        grades: mine,
        all: lastAll,
        pts: lastPts,
        flash: !(ticketed && g.shot === PHOTO.shots - 1),
      }
    },
    begin(seed, ids) {
      view.clear()
      hg = createPhoto({seed, ids, bots: new Set(ids.filter(isNpc))})
      mine.fill(null)
      lastAll = false
      lastPts = 0
      ticketed = false
      lastTick = 0
    },
    end() {
      hg = null
      view.clear()
      if (!room.seat(GAME_ME)) camOff()
    },
    stepGame(dt) {
      const g = hg
      if (!g) return null
      const seated = !!room.seat(GAME_ME)
      if (seated) {
        g.input(GAME_ME, {
          kind: 'at',
          ok: onSpot(hs, g.spot(GAME_ME), pl.x, pl.z),
        })
        if (ctx.verify && auto && g.phase === 'count' && g.phaseLeft() < 0.3) g.input(GAME_ME, {kind: 'smile'})
      }
      // NPC 到没到位按借来游客的画面位置报（规则等全员到齐才倒数）
      for (const id of g.players) {
        if (!isNpc(id)) continue
        const b = ctx.borrower.get(id)
        const p = spotAt(hs, g.spot(id))
        g.place(id, !b || Math.hypot(b.vis.x - p.x, b.vis.z - p.z) <= NPC_AT)
      }
      let rows: readonly ResultRow[] | null = null
      for (const e of g.step(dt)) {
        if (e.type === 'fx' && e.fx.kind === 'shutter') {
          view.shutter()
          const gr = e.fx.grades.get(GAME_ME) ?? null
          if (seated && gr) {
            mine[e.fx.shot] = gr
            lastAll = e.fx.all
            lastPts = pointsOf(gr, e.fx.all)
            audio.shutter()
            if (gr === 'good') audio.good()
            if (e.fx.shot === PHOTO.shots - 1) groupTicket(g)
          }
        } else if (e.type === 'done') rows = e.rows
      }
      const c = seated && g.phase === 'count' ? g.count() : 0
      if (c !== lastTick) {
        lastTick = c
        if (c) audio.tick(c === 1)
      }
      table.stepLobby()
      return rows
    },
    stepLobby() {
      const seats = room.seats()
      const ids = hg ? hg.players : seats.map(s => s.id)
      const rush = hg || room.phase === 'countdown' ? NPC_RUSH : undefined
      for (const s of seats) {
        const i = ids.indexOf(s.id)
        if (i < 0 || i >= PHOTO.spots) continue
        const p = target(s.id, i, ids.length)
        if (s.kind === 'npc') ctx.borrower.steer(s.id, p.x, p.z, Math.sin(p.face), Math.cos(p.face), rush)
        else if (s.id === GAME_ME && room.phase !== 'result') pl.walkTo(p.x, p.z, p.face)
      }
    },
    stepView(dt) {
      const g = hg && !hg.done ? hg : null
      const ph = room.phase
      const seats = room.seats()
      view.step(
        dt,
        g
          ? g.players.map(id => ({
              spot: g.spot(id),
              mine: id === GAME_ME,
              smile: g.smiling(id),
            }))
          : ph === 'open' || ph === 'countdown'
            ? seats.slice(0, PHOTO.spots).map((s, i) => ({
                spot: spotOf(i, 0, seats.length),
                mine: s.id === GAME_ME,
                smile: false,
              }))
            : [],
      )
      camStep(dt)
      pl.setFace?.(face())
    },
    input: () => !!hg && hg.input(GAME_ME, {kind: 'smile'}),
    playHud() {
      const g = hg
      if (!g || g.done || g.phase !== 'count') return null
      if (g.pressU(GAME_ME) !== null)
        return {
          prompt: g.smiling(GAME_ME) ? '笑着别动' : '笑早了，僵住了',
          act: '笑',
        }
      return {
        prompt: g.countU() >= SMILE_U ? '现在笑！' : '等指针进金格',
        act: '笑',
      }
    },
    playStatus: () => (hg ? `第 ${Math.min(PHOTO.shots, hg.shot + 1)}/${PHOTO.shots} 张` : ''),
    scores: () => hg?.scores() ?? null,
    meter: () => null,
    setVisible(v) {
      view.group.visible = v
    },
    result: null,
  }

  return {
    table,
    view,
    setAuto(on) {
      auto = on
    },
    probe: () => ({
      c: hs.c,
      n: hs.n,
      cam: [hs.c[0] + hs.n[0] * hs.camD, hs.c[1] + hs.n[1] * hs.camD],
      spots: Array.from({length: PHOTO.spots}, (_, j) => spotAt(hs, j)),
      tri: view.triangles,
      meshes: view.group.children.length,
      phase: hg?.phase ?? null,
      shot: hg?.shot ?? -1,
      spot: hg ? hg.spot(GAME_ME) : -1,
      grade: hg?.grade(GAME_ME) ?? null,
      goods: hg ? hg.goods(GAME_ME) : 0,
      scores: hg?.scores() ?? [],
      waiting: hg ? hg.waiting() : 0,
      u: hg ? hg.countU() : 0,
      mine: [...mine],
      ticketed,
      camRig: {on: camOn, ease: camEase, zoomD: Math.round(zoomD)},
      frame: hg ? groupFrame(hg) : null,
      view: view.probe(),
    }),
    dispose() {
      camOff()
      pl.setFace?.('neutral')
      audio.dispose()
      view.dispose()
    },
  }
}
