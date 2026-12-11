/**
 * 笑满天旅游专线运行时：主城站台（常驻轻量）+ 时刻表 + UI + 园区懒加载与换场状态机。
 *
 *   city ──上车──▶ aboard（票根盖幕、构建园区、预编译着色器）──▶ entering（园区接管画面、撕票揭幕）──▶ park
 *   park ──返程──▶ exiting（盖幕、园区整体释放、主城站台落地）──▶ city
 *
 * 全程幕布是宣纸色，园区就绪前宿主照常画主城，就绪后园区同帧接管，不出现黑场。
 */
import * as THREE from 'three'
import { env, setWeatherShelter } from '../look/time'
import { worldNow } from '../global-time'
import { isModalOrOverlayOpen } from '../walk/input-guard'
import { MLD_BUDGET, MLD_INTERACT_ID, MLD_LINE, MLD_PLAYER, MLD_STOP, MLD_ZONE_LABEL, stopLanding } from './contract.ts'
import { MLD_SCHEDULE, departHour, formatCountdown, rehearsalOffsetMs, scheduleAt, statusLine, type MldBusPhase, type MldScheduleSnapshot } from './schedule.ts'
import { parseBjTimeOverride } from './park/style/park-clock.ts'
import { createStation, dockedBusBox, stationStaticBoxes } from './station.ts'
import {
  DEPART,
  DOCKED_OPEN,
  LINGER_S,
  alightBusPose,
  boardBusPose,
  cityAlightEye,
  cityAlightLanding,
  cityBoardCamera,
  cityCamera,
  departBusPose,
  platformG,
  prefersCalm,
  stepBackFromEye,
  type CityCutKind,
} from './transit.ts'
import { ALIGHT, BOARD, mountBoardActor, type BoardActor } from './boarding.ts'
import { createCityFigure } from './city-figure.ts'
import { createMerrylandUi, type CardView, type ClockBarView, type TimelineItem } from './ui.ts'
import { renderTicketPostcard } from './park/play/ticket-postcard.ts'
import { takeTicketPhoto, ticketBusy } from './photo/ticket.ts'
import { normalizeRequest, onTicketRequest, type TicketRequestClean } from './photo/ticket-api.ts'
import { createTicketBook, type TicketRecord } from './photo/ticket-book.ts'
import { browserStampStorage } from './park/play/stamps.ts'
import { startPhotoWarm } from './photo/warm.ts'
import { WATERFRONT_VANTAGE } from './park/style/festival-mood.ts'
import { createSteerInput } from './park/mods/steer.ts'
import { createNpcDiag, mountNpcDiag } from './park/life/npc-diag.ts'
import { createToastGate } from './park/mods/host.ts'
import { touchSay } from './touch/say.ts'
import { createGroundReport } from './ground-report.ts'
import { barKeys, mldKeys } from './keys.ts'
import { setParkBgmDuck } from './park/audio/park-out.ts'
import type { ParkScene } from './park/index.ts'
import type {
  MldEnterOptions,
  MldHostContext,
  MldInteractCandidate,
  MldLeakReport,
  MldMetrics,
  MldProbe,
  MldRuntime,
  MldRuntimeOptions,
  MldShotNo,
  MldState,
  MldStateSnapshot,
} from './types.ts'

const S = MLD_STOP
const STOP_VOLUME = 'merryland-stop'
const BUS_VOLUME = 'merryland-bus'
/** 正式上车 / 返程的票根仪式最短时长（ms），instant 模式不等。 */
const BOARD_CEREMONY_MS = 2600
/** 12-10 手机进园提示（每个页面一次）：画质随负载自动调、拍票根满血（park/core/adapt.ts）。 */
export const MOBILE_FLUID_HINT = '流畅优先：画质随负载自动调节，拍票根满血画质'
let fluidHinted = false
const RETURN_CEREMONY_MS = 1700

const pad2 = (n: number) => String(n).padStart(2, '0')
/** 游戏小时 → HH:MM。 */
function clockText(hour: number): string {
  const h = ((hour % 24) + 24) % 24
  const total = Math.floor(h * 60 + 1e-6)
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`
}

const nextFrame = () =>
  new Promise<void>(resolve => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve()
    }
    requestAnimationFrame(() => finish())
    setTimeout(finish, 120)
  })

const sleepUntil = (t: number) => new Promise<void>(resolve => setTimeout(resolve, Math.max(0, t - performance.now())))

const STEP_ORDER: readonly MldBusPhase[] = ['arriving', 'boarding', 'lastCall', 'closing']

function timeline(snap: MldScheduleSnapshot): TimelineItem[] {
  const D = departHour
  const items: { label: string; hour: number; phase: MldBusPhase }[] = [
    { label: '进站', hour: D - MLD_SCHEDULE.arriveLeadH, phase: 'arriving' },
    { label: '候客', hour: D - MLD_SCHEDULE.arriveLeadH + MLD_SCHEDULE.approachH, phase: 'boarding' },
    { label: '检票', hour: D - MLD_SCHEDULE.lastCallH, phase: 'lastCall' },
    { label: '发车', hour: D, phase: 'closing' },
  ]
  const at = snap.phase === 'departing' ? STEP_ORDER.length : snap.phase === 'idle' ? -1 : STEP_ORDER.indexOf(snap.phase)
  return items.map((it, i) => ({
    label: it.label,
    time: clockText(it.hour),
    state: i < at ? 'done' : i === at ? 'now' : 'next',
  }))
}

export function createMerrylandRuntime(ctx: MldHostContext, opts: MldRuntimeOptions = {}): MldRuntime {
  const debug = Boolean(opts.debug)
  /** `?merryland=direct` 直达（direct.ts 宿主，没有主城）：不放上车驶离运镜，返程入口全关，失败不回主城。 */
  const direct = opts.autostart === 'direct'
  /** ?verify / ?mldDiag 自动化：不弹闭园强制返程，免得打断验收流程。 */
  const automated =
    typeof location !== 'undefined' &&
    (new URLSearchParams(location.search).has('verify') || new URLSearchParams(location.search).get('mldDiag') === '1')
  /** 本地 dev 试玩允许不限时段随时在站台上车（生产构建自动关闭，严格要求北京时间 >= 10:00 开园后再匹配游戏 10:00 发车）。 */
  const localAnytime = Boolean(import.meta.env.DEV)
  const bjTimeOverride = parseBjTimeOverride(typeof location !== 'undefined' ? location.search : '')
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches

  let state: MldState = 'city'
  let disposed = false
  let offsetMs = 0
  if (opts.autostart === 'rehearsal' || opts.rehearsalLeadS !== undefined) {
    offsetMs = rehearsalOffsetMs(worldNow(), opts.rehearsalLeadS ?? MLD_SCHEDULE.rehearsalLeadS)
  }
  const busSnapNow = () => scheduleAt(worldNow(), offsetMs, Date.now(), bjTimeOverride)
  let snap = busSnapNow()
  let lastPhase: MldBusPhase = snap.phase
  /** 已弹过发车提醒的那一班（发车时刻）。 */
  let remindedDepart = -1

  // ── 主城站台 ─────────────────────────────────────────────────────────
  const station = createStation({ groundAt: (x, z, refY) => ctx.groundAt(x, z, refY) })
  ctx.worldScene.add(station.group)
  /** 返程落点：候车区，脚踩站台铺装面（站台局部 y = 0.12），宿主据此原地续步、不做落点搜索。 */
  const returnPose = () => ({ ...stopLanding(), footY: station.grade + 0.12 })

  let obstacleGrade = Number.NaN
  let busBoxOn = false
  let hadWalker = false
  const syncObstacles = (force = false) => {
    if (!ctx.setObstacles) return
    const g = station.grade
    const origin: [number, number, number] = [S.world.x, g, S.world.z]
    if (force || g !== obstacleGrade) {
      obstacleGrade = g
      ctx.setObstacles(STOP_VOLUME, stationStaticBoxes(), origin, S.yaw)
      busBoxOn = false
      ctx.removeObstacles?.(BUS_VOLUME)
    }
    const want = station.docked
    if (want !== busBoxOn) {
      busBoxOn = want
      if (want) ctx.setObstacles(BUS_VOLUME, [dockedBusBox()], origin, S.yaw)
      else ctx.removeObstacles?.(BUS_VOLUME)
    }
  }

  // ── 园区 ─────────────────────────────────────────────────────────────
  let park: ParkScene | null = null
  let parkModule: Promise<typeof import('./park/index.ts')> | null = null
  const loadParkModule = () => {
    parkModule ??= import('./park/index.ts').catch(err => {
      parkModule = null
      throw err
    })
    return parkModule
  }

  // ── 度量 ─────────────────────────────────────────────────────────────
  let parkBuilds = 0
  let parkDisposes = 0
  let lastBuildMs = 0
  let lastSwapMs = 0
  let lastDisposed = { geometries: 0, materials: 0, textures: 0 }
  let lastLeak: MldLeakReport | undefined
  /** R2b 离园对账：renderer.info.memory 在 park.dispose() 前后各取一次（差值 = 园区释放量；之后的回涨属宿主恢复渲染）。 */
  const disposePark = (p: ParkScene) => {
    const mem = ctx.renderer.info.memory
    const before = { geometries: mem.geometries, textures: mem.textures }
    const counts = p.dispose()
    const after = { geometries: mem.geometries, textures: mem.textures }
    const leak = p.leakReport()
    if (leak) lastLeak = { ...leak, rendererBefore: before, rendererAfter: after }
    return counts
  }
  let lastCalls = 0
  let lastTris = 0
  let fps = 0
  let fpsFrames = 0
  let fpsSince = 0

  // ── UI ───────────────────────────────────────────────────────────────
  let nearStop: number | null = null
  let cardPinned = false

  // ── 公交连续过渡（主城一侧，transit.ts）：上车驶离 / 返程进站的大巴姿态与运镜 ──
  // 笑满天接管期间（state ≠ city）宿主不跑步行 tick、不写相机，这里每帧直接摆 worldCamera，宿主照常画主城。
  /** held：车窗遮罩还盖着，时间不走（返程下车等揭幕才开门）。 */
  let cityCut: { kind: CityCutKind; t: number; until: number; reached: (() => void) | null; actor: BoardActor | null; busY: number; held: boolean } | null = null
  /** 上车过场用的桂林 OL 角色（主城形象）：走近站台时预载，过场完释放。 */
  const cityFigure = createCityFigure()
  /** 返程落地后大巴停站计时（秒，−1 = 不在停）；时刻表此刻没车时先停一会儿再关门驶离，不凭空消失。 */
  let linger = -1
  function playCity(kind: CityCutKind, until: number, actor: BoardActor | null = null, held = false): Promise<void> {
    return new Promise(resolve => {
      cityCut = { kind, t: 0, until, reached: resolve, actor, busY: station.bus.group.position.y, held }
      stepCityCut(0)
    })
  }
  function stepCityCut(dt: number): void {
    const c = cityCut
    if (!c) return
    const h = c.held ? 0 : Math.min(0.05, Math.max(0, dt))
    c.t += h
    const pose = c.kind === 'board' ? boardBusPose(c.t) : c.kind === 'alight' ? alightBusPose(c.t) : departBusPose(c.t)
    station.override(pose)
    station.update(snap, { camera: ctx.worldCamera, renderer: ctx.renderer, night: env.night, dt })
    if (c.kind === 'board') {
      c.actor?.update(c.t, h, platformG(c.busY))
      cityBoardCamera(c.t, pose.s, c.actor?.pose ?? null, c.busY, station.group, ctx.worldCamera)
    } else if (c.kind === 'alight') cityAlightEye(c.t, station.bus, prefersCalm(), ctx.worldCamera)
    else cityCamera(c.t, pose.s, station.group, station.laneY, ctx.worldCamera)
    if (c.reached && c.t >= c.until) {
      const done = c.reached
      c.reached = null
      done()
    }
  }
  const endCityCut = () => {
    const c = cityCut
    cityCut = null
    if (c?.actor) {
      c.actor.detach()
      cityFigure.drop()
    }
    c?.reached?.()
  }
  /** 公交过场（上车 → 载入 → 园区下车 / 离园上车 → 主城下车）：body 打标，主城 HUD 残留（钱包角标）随之淡出，只留画面。 */
  let cutMarked = false
  const markCut = (on: boolean) => {
    if (on === cutMarked) return
    cutMarked = on
    if (on) document.body.dataset.merrylandCut = '1'
    else delete document.body.dataset.merrylandCut
  }
  /** 返程运镜 → 步行跟拍的交接（秒，−1 = 无）：步行 tick 先写相机，这里再从运镜终点缓过去，不硬切。 */
  const HANDOFF_S = 0.9
  let handoff = -1
  const handPos = new THREE.Vector3()
  const handQuat = new THREE.Quaternion()
  function beginHandoff(): void {
    handPos.copy(ctx.worldCamera.position)
    handQuat.copy(ctx.worldCamera.quaternion)
    handoff = 0
  }
  function stepHandoff(dt: number): void {
    if (handoff < 0) return
    handoff += Math.min(0.05, Math.max(0, dt))
    const u = Math.min(1, handoff / HANDOFF_S)
    const w = u * u * (3 - 2 * u)
    const cam = ctx.worldCamera
    cam.position.lerpVectors(handPos, cam.position, w)
    cam.quaternion.slerpQuaternions(handQuat, cam.quaternion, w)
    cam.updateMatrixWorld()
    if (u >= 1) handoff = -1
  }
  let busy = false
  let photoSpaceDown = false
  let photoSnapDown = false
  // V2 乘坐中操控：WASD / 方向键 + 触屏摇杆一直记着；插件要轴（park.mods.steer() 给词）时轴归插件，不再驱动玩家。
  const steerIn = createSteerInput()

  // 票根簿（photo/ticket-book.ts）：每位玩家一本，本机 = 'local'（园内联机接入后换玩家 id）。
  const ticketBook = createTicketBook(browserStampStorage())
  const SNAP_REQ = normalizeRequest({ source: 'snap' })
  let pendingTicket = 0

  /** 拍一张票根：拍票根键 / 按钮走 SNAP_REQ，别的玩法经 photo/ticket-api.ts requestTicket 进来。返回是否受理。 */
  function captureTicket(req: TicketRequestClean = SNAP_REQ, onDone?: (rec: TicketRecord | null) => void): boolean {
    if (!park || state !== 'park' || ticketBusy() || pendingTicket || !ticketBook.canAdd()) return false
    const shotPark = park
    const alive = () => !disposed && park === shotPark && state === 'park'
    const fire = () => {
      pendingTicket = 0
      if (!alive() || ticketBusy()) return onDone?.(null)
      // 皮索同框定格只给拍票根键；玩法自带印记时不抢戏
      const mascotBonus = req.source === 'snap' ? shotPark.prepareTicketSnap() : null
      const z = shotPark.zone()
      const p = shotPark.pose()
      const st = shotPark.play.count()
      const nearWaterfront = Math.hypot(p.x - WATERFRONT_VANTAGE.x, p.z - WATERFRONT_VANTAGE.z) < 5.5 && p.z < 181
      const nearEmeraldBridge = Math.hypot(p.x - 105.5, p.z - 174) < 15
      const zoneName = nearWaterfront ? '灵湖亲水观景台' : nearEmeraldBridge ? '翡翠湾廊桥' : MLD_ZONE_LABEL[z].name
      const mood = shotPark.mood.mode
      const meta = {
        mood,
        zoneName,
        zoneEn: MLD_ZONE_LABEL[z].en,
        land: z,
        stampsGot: st?.got,
        stampsTotal: st?.total,
        mascotBonus,
        title: req.title ?? null,
        line: req.line ?? null,
        stamp: req.stamp ?? null,
      }
      let rec: TicketRecord | null = null
      // 12-09 超清出片（photo/ticket.ts）：离屏 2.25× 渲染、快门白闪 +「冲洗中…」；失败回落截实时画布
      void takeTicketPhoto({
        renderer: ctx.renderer,
        park: shotPark,
        meta,
        frame: req.frame,
        alive,
        record: () => {
          rec = ticketBook.add({
            source: req.source,
            land: z,
            spot: zoneName.split(' · ')[0],
            mood,
            title: req.title,
            line: req.line,
            stamp: req.stamp,
            mascot: mascotBonus?.poseLabel,
            stamps: st ? [st.got, st.total] : undefined,
            tag: req.tag,
          })
          return rec ? { no: rec.no, at: rec.at } : null
        },
        fallback: m => {
          shotPark.render(ctx.renderer)
          return renderTicketPostcard(ctx.renderer.domElement, m)
        },
      }).then(res => {
        const ok = !!res && alive()
        if (res && ok && req.open) ui.openPostcard?.(res)
        else if (res) {
          if (res.dataUrl.startsWith('blob:')) URL.revokeObjectURL(res.dataUrl)
          if (ok) toast(`票根已收进票根册 · ${res.serial}`, 2200)
        }
        onDone?.(ok ? rec : null)
      })
    }
    if (req.delayMs > 0) pendingTicket = window.setTimeout(fire, req.delayMs)
    else fire()
    return true
  }

  // 通用「记一张票根」（photo/ticket-api.ts）；旧气球事件 mld:wish-snap 照旧可用（= source 'balloon'）。
  const offTicketReq = onTicketRequest(raw => captureTicket(normalizeRequest(raw), typeof raw.onDone === 'function' ? raw.onDone : undefined))
  const onWishSnap = (ev: Event) => {
    const detail = (ev as CustomEvent<{ wishText?: string; balloonStamp?: string }>).detail
    captureTicket(normalizeRequest({ source: 'balloon', line: detail?.wishText, stamp: detail?.balloonStamp ?? '灵湖许愿放飞' }))
  }
  window.addEventListener('mld:wish-snap', onWishSnap)

  const ui = (opts.createUi ?? createMerrylandUi)({
    board: () => {
      void board({})
    },
    confirmReturn: () => {
      void exitPark(false)
    },
    interact: () => {
      interactInPark()
    },
    key: (code, down) => {
      if (!park) return false
      if (park.inTransit) {
        if (state === 'exiting') return true
        if (down) park.skipTransit()
      }
      if (code === 'Space') {
        if (!down) {
          photoSpaceDown = false
        } else if (state === 'park' && park.play.photo && !photoSpaceDown) {
          photoSpaceDown = true
          const msg = park.cyclePhotoPose()
          if (msg) toast(msg, 1800)
          return true
        }
      }
      if (code === 'KeyP') {
        if (!down) {
          photoSnapDown = false
        } else if (state === 'park' && park.play.photo && !photoSnapDown) {
          photoSnapDown = true
          captureTicket()
          return true
        } else if (state === 'park' && !photoSnapDown && groundReport.send()) {
          // 拍照模式外：P = 地基问题单（只在本机服务应答时启用，见 ground-report.ts）
          photoSnapDown = true
          return true
        }
      }
      if (steerIn.key(code, down) && park.mods.steer()) {
        // 松键照样告诉玩家，免得要轴前按住的键粘在玩家身上
        if (!down) park.player.key(code, false)
        return true
      }
      return park.player.key(code, down)
    },
    look: (dx, dy, touch) => {
      if (park?.inTransit) {
        if (state === 'exiting') return
        park.skipTransit()
      }
      park?.player.look(dx, dy, touch)
    },
    stick: (x, y) => {
      if (park?.inTransit) {
        if (state === 'exiting') return
        if (x !== 0 || y !== 0) park.skipTransit()
      }
      steerIn.stick(x, y)
      if (park?.mods.steer()) return
      park?.player.stick(x, y)
    },
    run: on => park?.player.setRun(on),
    zoom: dy => {
      park?.player.zoom(dy)
      return park?.player.boomWant ?? 0
    },
    spaceAct: () => (!park || state !== 'park' ? null : park.play.photo ? 'pose' : park.player.canFloat ? 'float' : null),
    release: () => {
      photoSpaceDown = false
      photoSnapDown = false
      steerIn.release()
      park?.player.release()
    },
    nightAction: () => {
      if (!park || state !== 'park') return
      if (park.mood.getPreviewRemainingS() > 0) return
      const cv = park.mood.getClockView()
      if (cv.fireworksLive) {
        if (park.inTransit || park.ride.busy || park.games.busy || park.mods.busy || park.play.photo) {
          toast('请先结束当前项目或合影，再前往灵湖烟花位', 2400)
          return
        }
        park.mood.goWaterfront()
        park.mood.triggerFinale()
        return
      }
      if (cv.phase === 'day' || cv.phase === 'dusk' || cv.phase === 'evening') park.mood.startPreview10s()
    },
    captureTicket: () => {
      captureTicket()
    },
    goWaterfront: () => {
      if (!park || state !== 'park') return
      if (park.inTransit || park.ride.busy || park.games.busy || park.mods.busy || park.play.photo) {
        toast('请先结束当前项目或合影，再前往灵湖烟花位', 2400)
        return
      }
      const cv = park.mood.getClockView()
      if (!cv.fireworksLive && park.mood.getPreviewRemainingS() <= 0) park.mood.startPreview10s()
      park.mood.goWaterfront()
      park.mood.triggerFinale()
    },
    setTimeMinutes: minutes => {
      if (!park || state !== 'park') return
      park.mood.setTimeMinutes(minutes)
    },
    setTimePaused: paused => {
      if (!park || state !== 'park') return
      park.mood.setTimePaused(paused)
    },
  })

  // 触屏改写层（touch/say.ts）：触屏时把吐司里的「按 F / 按 G / 空格」等桌面键名换成触屏说法，桌面原样。
  const toast = (text: string, ms = 2600) => ctx.toast?.(touchSay(text), ms)
  /** 园内提示优先级门控：玩家反馈立即显示，NPC / 环境播报让路。 */
  const toastGate = createToastGate()
  const groundReport = createGroundReport({
    park: () => park,
    renderer: ctx.renderer,
    active: () => state === 'park' && !!park && !park.inTransit && !park.play.photo,
    toast,
  })
  let toastPark: ParkScene | null = null
  /** 22:30 闭园：控制器回调置位，等换场空闲再真正返程。 */
  let forceExitPending = false
  /** 清场广播已播到第几级（0..3；-1 = 未在清场）。 */
  let lastClearingStage = -1

  const setBodyFlag = (on: boolean) => {
    if (on) document.body.dataset[ctx.bodyFlag] = '1'
    else delete document.body.dataset[ctx.bodyFlag]
  }

  function stopDistance(): number | null {
    const w = ctx.getWalker()
    if (!w) return null
    return Math.hypot(w.position.x - S.world.x, w.position.z - S.world.z)
  }

  function cardView(near: boolean): CardView {
    const st = statusLine(snap)
    const canBoard = snap.boardable || localAnytime
    let hint: string
    if (!near) hint = '走到站台即可候车上车'
    else if (snap.boardable) hint = coarse ? '点按右侧按钮或「上车」' : '按 F 或点「上车」'
    else if (localAnytime) hint = coarse ? '本地试玩不限时 · 点「上车」随时发车' : '本地试玩不限时 · 按 F 或点「上车」'
    else if (snap.parkClosed) hint = snap.bjBeforeOpen ? `北京时间 10:00 开园 · ${formatCountdown(snap.msToOpen)} 后开放` : '今日已闭园 · 明日北京时间 10:00 开园'
    else if (snap.phase === 'idle') hint = `${formatCountdown(snap.msToArrive)} 后专线进站`
    else if (snap.phase === 'arriving') hint = '专线正在进站，请在黄线内候车'
    else hint = `本班已发车 · 下一班游戏 ${pad2(departHour)}:00`
    return {
      title: st.title,
      detail: st.detail,
      countdown: st.countdown,
      boardable: canBoard && near,
      urgent: snap.phase === 'lastCall' || snap.phase === 'closing',
      hint,
      timeline: timeline(snap),
    }
  }

  function phaseToasts(prev: MldBusPhase, next: MldBusPhase): void {
    if (prev === next || nearStop === null) return
    if (next === 'arriving' && nearStop < 400) toast(`${MLD_LINE.name}进站中 · ${pad2(departHour)}:00 发车`, 3200)
    else if (next === 'lastCall' && nearStop < 120) toast('检票催登：专线即将关门发车', 3000)
    else if (next === 'closing' && nearStop < 40) toast(`本班已关门 · 明日 ${pad2(departHour)}:00 再来`, 3000)
  }

  function stepCity(dt: number): void {
    // 离园回到主城时复位门控并释放旧园区引用。
    if (toastPark) {
      toastGate.reset()
      toastPark = null
    }
    snap = busSnapNow()
    // 本地 dev 非彩排模式下，非发车时段也让大巴常驻站台开门候客，随时可体验登车。
    const stationSnap: MldScheduleSnapshot =
      localAnytime && offsetMs === 0 && !snap.busPresent
        ? { ...snap, phase: 'boarding', boardable: true, busPresent: true, progress: 0.5, label: '候客上车' }
        : snap
    if (linger >= 0) {
      linger += dt
      if (stationSnap.busPresent || linger > LINGER_S + 12) {
        linger = -1
        station.override(null)
      } else station.override(linger < LINGER_S ? DOCKED_OPEN : departBusPose(linger - LINGER_S, true))
    }
    station.update(stationSnap, { camera: ctx.worldCamera, renderer: ctx.renderer, night: env.night, dt })
    const walkerNow = ctx.getWalker()
    const appeared = !!walkerNow && !hadWalker
    hadWalker = !!walkerNow
    syncObstacles(appeared)
    nearStop = walkerNow ? Math.hypot(walkerNow.position.x - S.world.x, walkerNow.position.z - S.world.z) : null
    if (!prefersCalm()) cityFigure.near(nearStop)
    // 执勤中 / 室内 / 拍照：小签、时刻卡、进站播报一律不出（世界未就绪即视为不在主城可交互态）。
    const worldReady = ctx.isWorldReady() && document.body.dataset.photo !== 'on'
    if (worldReady) phaseToasts(lastPhase, snap.phase)
    lastPhase = snap.phase

    const ready = !!walkerNow && walkerNow.onFoot && worldReady && !busy && !isModalOrOverlayOpen()
    if (cardPinned && (nearStop === null || nearStop > S.cardRadius * 2.5)) cardPinned = false
    const near = nearStop !== null && nearStop <= S.interactRadius
    const showCard = ready && nearStop !== null && (nearStop <= S.cardRadius || cardPinned)
    ui.setCard(showCard ? cardView(near) : null)

    // 发车前 3 分钟（pillLeadH 游戏小时 = 现实分钟）起每班只提醒一次；已在站台附近不提醒。
    // 执勤 / 室内 / 拍照 / 弹层期间先不弹，回到主城可交互态且仍未发车时补上。
    if (worldReady && !busy && nearStop !== null && snap.pillWindow && snap.msToDepart > 0 && remindedDepart !== snap.departAtMs && !isModalOrOverlayOpen()) {
      remindedDepart = snap.departAtMs
      if (nearStop > S.pillHideRadius) {
        const min = Math.ceil(snap.msToDepart / 60_000)
        toast(`${MLD_LINE.name}${min > 1 ? ` ${min} 分钟后发车` : '即将发车'} · 请到${MLD_LINE.from}北沿站台候车`, 5200)
      }
    }
  }

  /** 刚下车就站在车门边：先走开一次，返程提示和 F 上车才生效，免得一落地就被问「回桂林？」。 */
  let returnArmed = false
  const mapPose = { x: 0, z: 0, yaw: 0, heading: 0 }

  function stepPark(dt: number): void {
    if (!park) return
    // 首次进园或园区实例切换时复位门控，避免沿用上次入园的冷却或未播 NPC 提示。
    if (park !== toastPark) {
      toastGate.reset()
      toastPark = park
      lastClearingStage = -1
    }
    // 揭幕后（遮罩盖着时 entering 也在步进）再提示，免得手机玩家看不到
    if (!fluidHinted && state === 'park' && park.tier === 'mobile' && !park.inTransit) {
      fluidHinted = true
      toastGate.push(MOBILE_FLUID_HINT, performance.now())
    }
    snap = busSnapNow()
    // 乘坐中操控：轴在 step 之前交给要轴的插件（没人要就不给，乘坐照旧）
    if (state === 'park' && !park.inTransit && park.mods.steer()) {
      const a = steerIn.axis()
      park.mods.axis(a.x, a.y)
    }
    park.step(dt)
    // R5 集印：park.step 内已推进（接驳运镜期间不判），盖到就作为玩家提示入队，印名只用片区卡原名。
    const now = performance.now()
    const play = park.play
    const stamped = play.takeStamp()
    if (stamped) {
      const c = play.count()
      toastGate.push(`${stamped.name} · 集印 ${c.got}/${c.total}`, now)
    }
    // 本帧把小游戏与项目插件提示都取空（每帧上限 8 条防死循环），按优先级门控放行。
    for (let n = 0; n < 8; n++) {
      const t = park.games.takeToast()
      if (!t) break
      toastGate.push(t, now)
    }
    for (let n = 0; n < 8; n++) {
      const t = park.mods.takeToast()
      if (!t) break
      toastGate.push(t, now)
    }
    for (let n = 0; n < 4; n++) {
      const t = park.takeMascotToast()
      if (!t) break
      toastGate.push(t, now)
    }
    // 北京时间营业闭环：清场广播分级播报 + 22:30 闭园自动返程
    const cv = park.mood.getClockView()
    if (cv.phase === 'clearing') {
      if (cv.clearingStage > lastClearingStage) {
        lastClearingStage = cv.clearingStage
        if (cv.clearingBroadcast) toastGate.push(cv.clearingBroadcast, now)
      }
    } else lastClearingStage = -1
    if (forceExitPending && state === 'park' && !busy) {
      forceExitPending = false
      toast('笑满天已于 22:30 闭园，专车送您返回桂林市区', 4200)
      void exitPark(false)
    }
    // 公交过场（下车第一人称 / 上车）只留画面：提示排队到过场结束再出
    const show = park.inTransit ? null : toastGate.pull(now)
    if (show) toast(show.text, show.ms)
    const dist = park.returnDistance()
    if (!direct && !returnArmed && !park.inTransit && dist > MLD_PLAYER.returnRadius + 1) returnArmed = true
    const near = returnArmed && dist <= MLD_PLAYER.returnRadius
    const zone = park.zone()
    setParkBgmDuck(state === 'park' && !park.inTransit && (park.ride.state().phase === 'ride' || park.games.busy || park.mods.busy))
    // F 提示优先级与 interactInPark 一致：合影中 → 排队 / 乘坐 → 返程站 → 项目入口 → 合影点。
    let prompt: string | null = null
    let act: string | null = null
    if (state === 'park' && !park.inTransit) {
      // 小游戏优先，其次项目插件（park/mods：围合彩蛋、额外互动项目）。
      const modHud = park.mods.busy || !near ? park.mods.hud() : null
      const game = park.games.busy || !near ? park.games.hud() ?? (modHud ? { prompt: modHud.prompt, act: modHud.act ?? '互动' } : null) : null
      if (play.photo) {
        prompt = play.hud()
        act = '退出'
      } else if (park.games.busy || park.mods.busy) {
        prompt = game?.prompt ?? null
        act = game?.act ?? null
      } else if (park.ride.busy || !near) {
        prompt = park.ride.hud()
        // 流程项目排队口（idle 时 F = 排队）：触屏互动键写「排队」（缺省「乘车」）
        if (prompt && !park.ride.busy) act = park.flow.touch().act
        if (!prompt && game) {
          prompt = game.prompt
          act = game.act
        } else if (!prompt) {
          const masc = park.mascotHud()
          if (masc) {
            prompt = masc.prompt
            act = masc.act
          } else {
            prompt = play.hud()
            if (prompt) act = '合影'
          }
        }
      } else prompt = '乘返程专线回桂林'
    }
    // V1 乘坐流程：触屏互动键按阶段换字 / 藏起，乘坐中给视角匾
    const flow = state === 'park' && !park.inTransit && park.flow.busy ? park.flow.touch() : null
    if (flow && !play.photo && !park.games.busy && !park.mods.busy) act = flow.act
    const steer = flow ? park.mods.steer() : null
    ui.setHud({
      zone: MLD_ZONE_LABEL[zone].name,
      zoneEn: MLD_ZONE_LABEL[zone].en,
      clock: cv.clockLabel,
      night: cv.night,
      prompt,
      stamps: play.count(),
      photo: play.photo,
      cut: park.inTransit,
      act,
      flow,
      steer,
      // 底栏按键提示按状态切：行走默认段 / 插件占用（水枪上炮台等）/ 排队（F 有事才放）/ 乘坐中（项目登记的操作 + 视角）
      keys: barKeys({
        flow: flow && !play.photo && !park.games.busy ? { act, cam: flow.cam } : null,
        steer,
        ride: flow ? mldKeys.rideHints(park.flow.state().id) : null,
        // 插件占用（水枪上炮台 / 乘坐内互动）给的整段提示：乘坐中也认（各项目 RIDE_KEYS 含视角 / 回正）
        mod: state === 'park' && !park.inTransit && park.mods.busy && !park.games.busy && !play.photo ? park.mods.keys() : null,
      }),
    })
    const remaining = park.mood.getPreviewRemainingS()
    const timeControl = park.mood.timeControlEnabled ? park.mood.getTimeControlState() : null
    let action: ClockBarView['action']
    if (remaining > 0) action = { label: `预览中 ${remaining}s…`, kind: 'preview', disabled: true }
    else if (cv.fireworksLive) action = { label: '灵湖烟花位', kind: 'live', disabled: false }
    else if (cv.phase === 'clearing') {
      const mins = Math.max(1, Math.ceil((cv.secondsToClose ?? 60) / 60))
      action = { label: `清场 · ${mins}分后返城`, kind: 'info', disabled: true }
    } else if (cv.phase === 'closed' && !(timeControl?.custom && cv.beforeOpen)) {
      action = { label: cv.beforeOpen ? '10:00 开园' : '22:30 已闭园', kind: 'info', disabled: true }
    } else action = { label: '夜场预览 10s', kind: 'preview', disabled: false }
    const shortStatus =
      cv.phase === 'clearing'
        ? ''
        : cv.phase === 'closed'
          ? timeControl?.custom && cv.beforeOpen
            ? '晨光'
            : ''
          : cv.statusLabel
    ui.setClockBar({ clock: cv.clockLabel, status: shortStatus, night: cv.night && !(timeControl?.custom && cv.beforeOpen), action, timeControl })
    const p = park.pose()
    mapPose.x = p.x
    mapPose.z = p.z
    mapPose.yaw = p.yaw
    mapPose.heading = park.player.heading
    ui.setMapPose(mapPose)
  }

  function interactInPark(): boolean {
    // 项目面板开着（keys.ts 仲裁）：F / 触屏互动键不做世界互动
    if (state !== 'park' || !park || ui.sheetOpen || ui.mapOpen || ui.postcardOpen || mldKeys.panelOpen()) return false
    if (park.inTransit) {
      park.skipTransit()
      return true
    }
    // 排队 / 乘坐中 F 归项目（离队 / 提前下来）；乘坐内互动插件 busy 时先给插件，没接住再回乘坐流程。否则返程站优先，再到项目入口
    if (park.ride.busy) return (park.mods.busy && park.mods.interact()) || park.ride.interact()
    // 合影中 F / Esc / 触屏「退出」都先退出合影。
    if (park.play.photo) return park.play.interact()
    if (park.games.busy) return park.games.interact()
    if (park.mods.busy) return park.mods.interact()
    if (returnArmed && park.returnDistance() <= MLD_PLAYER.returnRadius) {
      void exitPark(false)
      return true
    }
    return park.ride.interact() || park.games.interact() || park.mods.interact() || park.mascotInteract() || park.play.interact()
  }

  // ── 换场 ─────────────────────────────────────────────────────────────

  async function board(o: MldEnterOptions & { force?: boolean }): Promise<boolean> {
    if (disposed) return false
    if (state === 'park' || state === 'entering') {
      if (o.at && park) park.teleport(o.at.x, o.at.z, o.at.yaw)
      return true
    }
    if (state !== 'city' || busy) return false
    if (!o.force) {
      // 双重守卫：执勤中 / 室内 / 换场时即便串进 F 或按钮也不上车。
      if (!ctx.isWorldReady()) return false
      if (!snap.boardable && !localAnytime) {
        toast(`${statusLine(snap).title} · ${statusLine(snap).detail}`)
        return false
      }
      const d = stopDistance()
      if (d === null || d > S.interactRadius) {
        toast('请先走到笑满天旅游专线站台')
        return false
      }
    }
    const instant = Boolean(o.instant)
    busy = true
    state = 'aboard'
    const t0 = performance.now()
    ui.setCard(null)
    cardPinned = false
    if (document.pointerLockElement) document.exitPointerLock()
    const modulePromise = loadParkModule()
    // 驶离运镜期间模块可能先失败：先挂空 catch 免得报未处理拒绝，真正的错误在下面 await 时照常走 catch。
    modulePromise.catch(() => {})
    if (!instant && !prefersCalm() && !direct) {
      // 上车：桂林 OL 同款角色走进车门、坐到靠窗座位，关门起步，车窗遮罩在驶离途中接上；
      // 角色 1.2 s 内没加载出来就退回旧段（人已在车里，车门关上驶出站台）。
      linger = -1
      const w = ctx.getWalker()
      const figure = await cityFigure.take(1200)
      if (disposed) {
        figure?.dispose()
        busy = false
        return false
      }
      ctx.suspendWorld()
      setBodyFlag(true)
      if (figure) {
        station.group.updateMatrixWorld(true)
        const at = w ? station.bus.group.worldToLocal(new THREE.Vector3(w.position.x, w.position.y, w.position.z)) : null
        const start = at && Math.hypot(at.x - 3.3, at.z + 4) < 2.5 ? { x: at.x, z: at.z } : undefined
        await playCity('board', BOARD.veilAt, mountBoardActor(figure, station.bus, start))
      } else await playCity('depart', DEPART.veilAtS)
      if (disposed) {
        busy = false
        return false
      }
    }
    const veil = ui.ticket('go', instant)
    try {
      await veil.covered
      endCityCut()
      station.override(null)
      if (disposed) return false
      // 盖幕之下切到中性晴朗基线：园内不带城市天气，日夜交给 park/style。
      setWeatherShelter(true)
      ctx.suspendWorld()
      setBodyFlag(true)
      veil.status('专线驶出桂林，前往兴安灵湖…')
      const mod = await modulePromise
      if (disposed) return false
      await nextFrame()
      const built = mod.createPark()
      parkBuilds++
      lastBuildMs = built.buildMs
      if (o.at) built.teleport(o.at.x, o.at.z, o.at.yaw)
      park = built
      forceExitPending = false
      lastClearingStage = -1
      built.mood.onPreviewEnd(() => {
        toast('烟花预览结束 · 每晚 20:00–22:00（北京时间）灵湖准点上演，欢迎今晚 8 点再来玩！', 5200)
      })
      built.mood.onForceExit(() => {
        if (!automated && !direct && !built.mood.timeControlEnabled) forceExitPending = true
      })
      // IDOK-644 阶段1 只读诊断：仅 ?mldDiag=1 / ?verify 挂 window.__mldDiag（阶段1 验收后还原本挂载）。
      mountNpcDiag(createNpcDiag({ scene: built.scene, renderer: ctx.renderer, crowdStats: () => built.crowdStats(), frameStats: () => built.frameStats(), crowdPositions: () => built.crowdPositions() }))
      await built.warm(ctx.renderer)
      if (disposed) return false
      // 拍票根出片用的着色器变体（移动档的投影 / 倒影）趁幕还盖着一并发起编译，首拍不现编
      startPhotoWarm(ctx.renderer, built)
      if (!instant) {
        veil.status('前方到站：兴安灵湖笑满天')
        // 直达：幕从开页就挂着，最短仪式按开页起算（performance 时间原点）。
        await sleepUntil((direct ? 0 : t0) + BOARD_CEREMONY_MS)
      }
      state = 'entering'
      fpsFrames = 0
      fpsSince = performance.now()
      ui.setMap(mod.createParkMap(built.tier))
      ui.showPark(true)
      // 入园运镜：遮罩盖着时定在驶入起点，遮罩开始淡出才开车，玩家看得到整段驶入。
      returnArmed = false
      let roll = (): void => {}
      const rolling = new Promise<void>(r => (roll = r))
      // 直达：不演大巴驶入下车，揭幕即站在下车点（正门广场）可走，只留可跳过的望天际线开场镜头。
      if (!instant && !prefersCalm() && !o.at && !direct) void built.arrive(rolling)
      stepPark(0)
      await nextFrame()
      await nextFrame()
      const revealed = veil.reveal()
      roll()
      await revealed
      if (disposed) return false
      state = 'park'
      lastSwapMs = performance.now() - t0
      return true
    } catch (err) {
      console.warn('Merryland park unavailable', err)
      if (park) {
        lastDisposed = disposePark(park)
        parkDisposes++
        park = null
      }
      toastGate.reset()
      toastPark = null
      setWeatherShelter(false)
      ui.showPark(false)
      ui.setMap(null)
      setBodyFlag(false)
      endCityCut()
      station.override(null)
      state = 'city'
      // 直达：没有主城可落，幕留着，由 direct.ts 提示轻点重试。
      if (!disposed && !direct) {
        await ctx.resumeWorldAt(returnPose()).catch(() => false)
        await veil.reveal()
        toast('笑满天暂时无法进入，请稍后再试')
      }
      return false
    } finally {
      busy = false
    }
  }

  async function exitPark(instant: boolean): Promise<boolean> {
    if (direct || disposed || busy || (state !== 'park' && state !== 'entering')) return false
    busy = true
    state = 'exiting'
    toastGate.reset()
    forceExitPending = false
    lastClearingStage = -1
    if (!instant && !prefersCalm() && park) {
      try {
        await park.depart()
      } catch (err) {
        console.warn('Merryland depart ceremony failed', err)
      }
      if (disposed) {
        busy = false
        return false
      }
    }
    const t0 = performance.now()
    const veil = ui.ticket('back', instant)
    try {
      await veil.covered
      ui.showPark(false)
      ui.setMap(null)
      if (park) {
        lastDisposed = disposePark(park)
        parkDisposes++
        park = null
      }
      // 园区已释放：盖幕之下把城市的时辰、天气和后处理原样交还。
      setWeatherShelter(false)
      lastCalls = lastTris = 0
      veil.status('返程专线到站：桂林中心广场')
      if (!instant && !prefersCalm()) {
        // 返程：遮罩揭开时人已在停稳的大巴车门里，开门、第一人称走下踏步落到站台，再交还步行。
        if (!disposed) await sleepUntil(t0 + RETURN_CEREMONY_MS)
        if (disposed) return false
        const arrived = playCity('alight', ALIGHT.handAt, null, true)
        await nextFrame()
        await nextFrame()
        const revealed = veil.reveal()
        if (cityCut) cityCut.held = false
        await revealed
        await arrived
        if (disposed) return false
        endCityCut()
        station.override(DOCKED_OPEN)
        linger = 0
        setBodyFlag(false)
        stepBackFromEye(ctx.worldCamera)
        beginHandoff()
        const landing = { ...cityAlightLanding(station.bus), footY: station.grade + 0.12 }
        let ok = await ctx.resumeWorldAt(landing).catch(err => {
          console.warn('Merryland return landing failed', err)
          return false
        })
        // 宿主原地续步失败（站台一带物理还没就绪，重负载偶发）会退回出生选点，可能被挪出几十米：
        // 等两帧物理就绪后按车门落点再放一次，不让下车第一人称接到别处。
        const off = (w = ctx.getWalker()) => (w ? Math.hypot(w.position.x - landing.x, w.position.z - landing.z) : 0)
        if (!disposed && off() > 4) {
          await nextFrame()
          await nextFrame()
          if (!disposed && off() > 4) ok = await ctx.resumeWorldAt(landing).catch(() => ok)
        }
        if (disposed) return ok
        state = 'city'
        hadWalker = false
        lastSwapMs = performance.now() - t0
        return ok
      }
      setBodyFlag(false)
      const ok = await ctx.resumeWorldAt(returnPose()).catch(err => {
        console.warn('Merryland return landing failed', err)
        return false
      })
      if (!instant) await sleepUntil(t0 + RETURN_CEREMONY_MS)
      if (disposed) return ok
      state = 'city'
      hadWalker = false
      await nextFrame()
      await nextFrame()
      await veil.reveal()
      lastSwapMs = performance.now() - t0
      return ok
    } finally {
      busy = false
    }
  }

  /** force：DEV / `?verify` 探针直传（跳过就绪与 canTravel）；线上 / 玩家入口一律 force = false。 */
  async function teleportToStop(o: { force?: boolean } = {}): Promise<boolean> {
    if (disposed) return false
    if (state !== 'city') {
      // 园区内：正常离园，返程本就落在站台。
      const ok = await exitPark(true)
      return ok
    }
    if (busy) return false
    if (!o.force) {
      const travel = ctx.canTravel()
      if (!ctx.isWorldReady() || !travel) {
        // 单人模式 / 执勤中绝不调 walkTo（walkTo 会跨区 abandonDuty、单人模式不许瞬移），只温和提示。
        if (!travel) toast(ctx.travelBlockedHint?.() ?? '单人模式请步行或骑车前往中心广场北沿站台', 3200)
        return false
      }
    }
    const l = stopLanding()
    cardPinned = true
    const ok = await ctx.walkTo(l.x, l.z, l.yaw, S.name).catch(() => false)
    return ok
  }

  // ── 自动启动（?merryland）─────────────────────────────────────────────
  // 一直等到世界可玩（玩家可能在首页停留很久）；不超时硬闯，免得园区盖在首页 / 落地遮罩上。
  let pendingAutostart = opts.autostart ?? null
  function runAutostart(): void {
    if (!pendingAutostart || busy || state !== 'city') return
    if (!ctx.isWorldReady()) return
    const mode = pendingAutostart
    pendingAutostart = null
    if (mode === 'park') void board({ force: true, instant: true })
    else if (mode === 'direct') void board({ force: true })
    else void teleportToStop()
  }

  // ── 探针 ─────────────────────────────────────────────────────────────
  function stateSnapshot(): MldStateSnapshot {
    let player: MldStateSnapshot['player'] = null
    if (park && (state === 'park' || state === 'entering' || state === 'exiting')) {
      const p = park.pose()
      player = { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch }
    } else {
      const w = ctx.getWalker()
      if (w) player = { x: w.position.x, y: w.position.y, z: w.position.z, yaw: w.yaw, pitch: w.pitch ?? 0 }
    }
    const zone = park ? park.zone() : null
    return {
      state,
      loaded: true,
      parkResident: !!park,
      zone,
      zoneName: zone ? MLD_ZONE_LABEL[zone].name : null,
      player,
      schedule: snap,
      rehearsalOffsetMs: offsetMs,
      nearStop: state === 'city' ? nearStop : null,
      night: env.night,
    }
  }

  function metrics(): MldMetrics {
    const mem = ctx.renderer.info.memory
    return {
      drawCalls: park ? lastCalls : 0,
      triangles: park ? lastTris : 0,
      textureBytes: park ? park.textureBytes : 0,
      parkResident: !!park,
      parkBuilds,
      parkDisposes,
      lastBuildMs,
      lastSwapMs,
      lastDisposed: { ...lastDisposed },
      rendererGeometries: mem.geometries,
      rendererTextures: mem.textures,
      fps: park ? fps : 0,
      budget: { drawCalls: MLD_BUDGET.drawCalls, triangles: MLD_BUDGET.triangles, textureBytes: MLD_BUDGET.textureBytes },
      ...(park ? { stream: park.streamStats(), tier: park.tier, crowd: park.crowdStats(), atmos: park.atmosStats(), frame: park.frameStats(), flow: park.flow.state() } : {}),
      ...(lastLeak ? { leak: { ...lastLeak, unreleased: [...lastLeak.unreleased] } } : {}),
    }
  }

  const probe: MldProbe = Object.freeze({
    getState: stateSnapshot,
    getMetrics: metrics,
    getSchedule: () => snap,
    enter: (o?: MldEnterOptions) => {
      if (debug) return board({ ...o, force: true })
      return board({ ...o })
    },
    exit: () => exitPark(true),
    teleportToStop: () => teleportToStop({ force: debug }),
    teleportInPark(x: number, z: number, yaw?: number): boolean {
      if (!park || (state !== 'park' && state !== 'entering')) return false
      if (!Number.isFinite(x) || !Number.isFinite(z)) return false
      park.teleport(x, z, yaw)
      return true
    },
    shot(n: MldShotNo): boolean {
      if (!park || (state !== 'park' && state !== 'entering')) return false
      return park.shot(n)
    },
    async setRehearsalOffset(sec?: number | null): Promise<MldScheduleSnapshot> {
      if (sec === null) offsetMs = 0
      else offsetMs = rehearsalOffsetMs(worldNow(), sec ?? MLD_SCHEDULE.rehearsalLeadS)
      snap = busSnapNow()
      lastPhase = snap.phase
      return snap
    },
    boardBus: () => board({ force: debug }),
    leaveBus: () => exitPark(false),
  })

  return {
    get state() {
      return state
    },
    step(dt: number): void {
      if (disposed) return
      if (pendingAutostart) runAutostart()
      switch (state) {
        case 'city':
          stepCity(dt)
          stepHandoff(dt)
          break
        case 'aboard':
          snap = busSnapNow()
          stepCityCut(dt)
          break
        case 'entering':
        case 'park':
        case 'exiting':
          stepPark(dt)
          if (state === 'exiting') stepCityCut(dt)
          break
        default:
          break
      }
      markCut(state === 'aboard' || state === 'entering' || state === 'exiting' || (state === 'park' && !!park?.inTransit))
    },
    render(): boolean {
      if (disposed || !park) return false
      if (state !== 'entering' && state !== 'park' && state !== 'exiting') return false
      const st = park.render(ctx.renderer)
      lastCalls = st.calls
      lastTris = st.triangles
      fpsFrames++
      const now = performance.now()
      if (now - fpsSince >= 1000) {
        fps = Math.round((fpsFrames * 1000) / (now - fpsSince))
        fpsFrames = 0
        fpsSince = now
      }
      return true
    },
    isActive: () => !disposed && state !== 'city' && state !== 'disposed' && state !== 'unmounted',
    getInteractCandidate(): MldInteractCandidate | null {
      if (disposed || state !== 'city' || busy || nearStop === null || nearStop > S.interactRadius) return null
      // 执勤中 / 室内 / 拍照：不出「上车 / 时刻表」F 候选，F 留给执勤（防串键）。
      if (!ctx.isWorldReady() || document.body.dataset.photo === 'on') return null
      const w = ctx.getWalker()
      if (!w || !w.onFoot) return null
      return {
        shopId: MLD_INTERACT_ID,
        brandName: MLD_LINE.name,
        displayName: (snap.boardable || localAnytime) ? `上车 · ${MLD_LINE.short}` : `时刻表 · ${MLD_LINE.short}`,
        distance: nearStop,
      }
    },
    interact(): boolean {
      if (disposed) return false
      if (state === 'park') return interactInPark()
      if (state !== 'city' || nearStop === null || nearStop > S.interactRadius) return false
      if (busy || !ctx.isWorldReady()) return false
      if (snap.boardable || localAnytime) {
        void board({})
        return true
      }
      cardPinned = true
      const st = statusLine(snap)
      toast(`${st.title} · ${st.detail}`)
      return true
    },
    probe,
    dispose(): void {
      if (disposed) return
      const wasAway = state !== 'city'
      disposed = true
      state = 'disposed'
      setWeatherShelter(false)
      window.removeEventListener('mld:wish-snap', onWishSnap)
      offTicketReq()
      groundReport.dispose()
      clearTimeout(pendingTicket)
      endCityCut()
      markCut(false)
      cityFigure.dispose()
      if (park) {
        park.dispose()
        park = null
      }
      station.dispose()
      ctx.removeObstacles?.(STOP_VOLUME)
      ctx.removeObstacles?.(BUS_VOLUME)
      ui.dispose()
      setBodyFlag(false)
      if (wasAway) void ctx.resumeWorldAt(returnPose()).catch(() => false)
    },
  }
}
