/**
 * 乐满地旅游专线运行时：主城站台（常驻轻量）+ 时刻表 + UI + 园区懒加载与换场状态机。
 *
 *   city ──上车──▶ aboard（票根盖幕、构建园区、预编译着色器）──▶ entering（园区接管画面、撕票揭幕）──▶ park
 *   park ──返程──▶ exiting（盖幕、园区整体释放、主城站台落地）──▶ city
 *
 * 全程幕布是宣纸色，园区就绪前宿主照常画主城，就绪后园区同帧接管，不出现黑场。
 */
import { env } from '../look/time'
import { worldNow } from '../global-time'
import { isModalOrOverlayOpen } from '../walk/input-guard'
import { MLD_BUDGET, MLD_INTERACT_ID, MLD_LINE, MLD_PLAYER, MLD_STOP, MLD_ZONE_LABEL, stopLanding } from './contract.ts'
import { MLD_SCHEDULE, departHour, formatCountdown, rehearsalOffsetMs, scheduleAt, statusLine, type MldBusPhase, type MldScheduleSnapshot } from './schedule.ts'
import { createStation, dockedBusBox, stationStaticBoxes } from './station.ts'
import { createMerrylandUi, type CardView, type TimelineItem } from './ui.ts'
import type { ParkScene } from './park/index.ts'
import type {
  MldEnterOptions,
  MldHostContext,
  MldInteractCandidate,
  MldMetrics,
  MldProbe,
  MldRuntime,
  MldRuntimeOptions,
  MldState,
  MldStateSnapshot,
} from './types.ts'

const S = MLD_STOP
const STOP_VOLUME = 'merryland-stop'
const BUS_VOLUME = 'merryland-bus'
/** 正式上车 / 返程的票根仪式最短时长（ms），instant 模式不等。 */
const BOARD_CEREMONY_MS = 2600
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
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches

  let state: MldState = 'city'
  let disposed = false
  let offsetMs = 0
  if (opts.autostart === 'rehearsal' || opts.rehearsalLeadS !== undefined) {
    offsetMs = rehearsalOffsetMs(worldNow(), opts.rehearsalLeadS ?? MLD_SCHEDULE.rehearsalLeadS)
  }
  let snap = scheduleAt(worldNow(), offsetMs)
  let lastPhase: MldBusPhase = snap.phase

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
  let lastCalls = 0
  let lastTris = 0
  let fps = 0
  let fpsFrames = 0
  let fpsSince = 0

  // ── UI ───────────────────────────────────────────────────────────────
  let nearStop: number | null = null
  let cardPinned = false
  let busy = false

  const ui = createMerrylandUi({
    goToStop: () => {
      void teleportToStop()
    },
    board: () => {
      void board({})
    },
    confirmReturn: () => {
      void exitPark(false)
    },
    interact: () => {
      interactInPark()
    },
    key: (code, down) => park?.player.key(code, down) ?? false,
    look: (dx, dy, touch) => park?.player.look(dx, dy, touch),
    stick: (x, y) => park?.player.stick(x, y),
    run: on => park?.player.setRun(on),
    release: () => park?.player.release(),
  })

  const toast = (text: string, ms = 2600) => ctx.toast?.(text, ms)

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
    let hint: string
    if (!near) hint = '走到站台即可候车上车'
    else if (snap.boardable) hint = coarse ? '点按右侧按钮或「上车」' : '按 F 或点「上车」'
    else if (snap.phase === 'idle') hint = `${formatCountdown(snap.msToArrive)} 后专线进站`
    else if (snap.phase === 'arriving') hint = '专线正在进站，请在黄线内候车'
    else hint = `本班已发车 · 明日 ${pad2(departHour)}:00`
    return {
      title: st.title,
      detail: st.detail,
      countdown: st.countdown,
      boardable: snap.boardable && near,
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
    snap = scheduleAt(worldNow(), offsetMs)
    station.update(snap, { camera: ctx.worldCamera, renderer: ctx.renderer, night: env.night, dt })
    const walkerNow = ctx.getWalker()
    const appeared = !!walkerNow && !hadWalker
    hadWalker = !!walkerNow
    syncObstacles(appeared)
    nearStop = walkerNow ? Math.hypot(walkerNow.position.x - S.world.x, walkerNow.position.z - S.world.z) : null
    // 执勤中 / 室内 / 拍照：小签、时刻卡、进站播报一律不出（世界未就绪即视为不在主城可交互态）。
    const worldReady = ctx.isWorldReady() && document.body.dataset.photo !== 'on'
    if (worldReady) phaseToasts(lastPhase, snap.phase)
    lastPhase = snap.phase

    const ready = !!walkerNow && walkerNow.onFoot && worldReady && !busy && !isModalOrOverlayOpen()
    if (cardPinned && (nearStop === null || nearStop > S.cardRadius * 2.5)) cardPinned = false
    const near = nearStop !== null && nearStop <= S.interactRadius
    const showCard = ready && nearStop !== null && (nearStop <= S.cardRadius || cardPinned)
    ui.setCard(showCard ? cardView(near) : null)

    const showPill = ready && snap.pillWindow && nearStop !== null && nearStop > S.pillHideRadius
    if (showPill) {
      const st = statusLine(snap)
      ui.setPill({
        title: `${MLD_LINE.short} · 去站台`,
        detail: snap.phase === 'idle' ? `${pad2(departHour)}:00 发车 · ${MLD_LINE.from}` : `${st.title} · ${MLD_LINE.from}`,
        countdown: st.countdown,
        urgent: snap.phase === 'lastCall',
      })
    } else ui.setPill(null)
  }

  function stepPark(dt: number): void {
    if (!park) return
    snap = scheduleAt(worldNow(), offsetMs)
    park.step(dt)
    const near = park.returnDistance() <= MLD_PLAYER.returnRadius
    const zone = park.zone()
    ui.setHud({
      zone: MLD_ZONE_LABEL[zone].name,
      zoneEn: MLD_ZONE_LABEL[zone].en,
      clock: `${clockText(env.hour)}${env.night > 0.35 ? ' · 夜场' : ''}`,
      night: env.night > 0.35,
      prompt: near && state === 'park' ? '乘返程专线回桂林' : null,
    })
  }

  function interactInPark(): boolean {
    if (state !== 'park' || !park || ui.sheetOpen) return false
    if (park.returnDistance() <= MLD_PLAYER.returnRadius) {
      void exitPark(false)
      return true
    }
    return false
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
      if (!snap.boardable) {
        toast(`${statusLine(snap).title} · ${statusLine(snap).detail}`)
        return false
      }
      const d = stopDistance()
      if (d === null || d > S.interactRadius) {
        toast('请先走到乐满地旅游专线站台')
        return false
      }
    }
    const instant = Boolean(o.instant)
    busy = true
    state = 'aboard'
    const t0 = performance.now()
    ui.setPill(null)
    ui.setCard(null)
    cardPinned = false
    if (document.pointerLockElement) document.exitPointerLock()
    const modulePromise = loadParkModule()
    const veil = ui.ticket('go', instant)
    try {
      await veil.covered
      if (disposed) return false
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
      await built.warm(ctx.renderer)
      if (disposed) return false
      if (!instant) {
        veil.status('前方到站：兴安灵湖乐满地')
        await sleepUntil(t0 + BOARD_CEREMONY_MS)
      }
      state = 'entering'
      fpsFrames = 0
      fpsSince = performance.now()
      ui.showPark(true)
      stepPark(0)
      await nextFrame()
      await nextFrame()
      await veil.reveal()
      if (disposed) return false
      state = 'park'
      lastSwapMs = performance.now() - t0
      return true
    } catch (err) {
      console.warn('Merryland park unavailable', err)
      if (park) {
        lastDisposed = park.dispose()
        parkDisposes++
        park = null
      }
      ui.showPark(false)
      setBodyFlag(false)
      state = 'city'
      if (!disposed) {
        await ctx.resumeWorldAt(returnPose()).catch(() => false)
        await veil.reveal()
        toast('乐满地暂时无法进入，请稍后再试')
      }
      return false
    } finally {
      busy = false
    }
  }

  async function exitPark(instant: boolean): Promise<boolean> {
    if (disposed || busy || (state !== 'park' && state !== 'entering')) return false
    busy = true
    state = 'exiting'
    const t0 = performance.now()
    const veil = ui.ticket('back', instant)
    try {
      await veil.covered
      ui.showPark(false)
      if (park) {
        lastDisposed = park.dispose()
        parkDisposes++
        park = null
      }
      lastCalls = lastTris = 0
      setBodyFlag(false)
      veil.status('返程专线到站：桂林中心广场')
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
    async setRehearsalOffset(sec?: number | null): Promise<MldScheduleSnapshot> {
      if (sec === null) offsetMs = 0
      else offsetMs = rehearsalOffsetMs(worldNow(), sec ?? MLD_SCHEDULE.rehearsalLeadS)
      snap = scheduleAt(worldNow(), offsetMs)
      lastPhase = snap.phase
      return snap
    },
    boardBus: () => board({ force: debug }),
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
          break
        case 'aboard':
          snap = scheduleAt(worldNow(), offsetMs)
          break
        case 'entering':
        case 'park':
        case 'exiting':
          stepPark(dt)
          break
        default:
          break
      }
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
        displayName: snap.boardable ? `上车 · ${MLD_LINE.short}` : `时刻表 · ${MLD_LINE.short}`,
        distance: nearStop,
      }
    },
    interact(): boolean {
      if (disposed) return false
      if (state === 'park') return interactInPark()
      if (state !== 'city' || nearStop === null || nearStop > S.interactRadius) return false
      if (busy || !ctx.isWorldReady()) return false
      if (snap.boardable) {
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
