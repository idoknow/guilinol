import * as THREE from 'three'
import {
  createDrinksBgmController,
  type DrinksAudioController,
  type DrinksBgmController,
  type DrinksBgmStats,
} from '../audio/index.ts'
import type { DrinkId } from '../props/catalog.ts'
import type { DrinksShopWorkZones } from '../shop/anchors.ts'
import type { DrinksSim } from '../sim/types.ts'
import { createDrinksBenchCameraController, type DrinksBenchCameraController } from './bench-camera.ts'
import type { CraftCupCompletion } from './craft.ts'
import type { CupWageBreakdown, ShiftSummaryData, StaffRewardCreditor } from './economy.ts'
import { mountDrinksStaffHud, type DrinksStaffHudController } from './hud.ts'
import { bindDrinksStaffInput, type DrinksStaffInputController } from './input.ts'
import { DrinksStaffShiftSession, type DrinksStaffSnapshot } from './shift.ts'
import { createDrinksStaffStage, type DrinksStaffStageController, type DrinksStaffStageMetrics } from './stage.ts'
import { createStaffUniformController, type StaffUniformController } from './uniform.ts'

export interface DrinksStaffControllerOptions {
  readonly parent: THREE.Object3D
  readonly workZones?: DrinksShopWorkZones | null
  readonly sim: Pick<
    DrinksSim,
    'getSnapshot' | 'getLayout' | 'setPlayerStaffMode' | 'claimOrderForStaff' | 'releaseStaffOrder' | 'completeStaffOrder'
  >
  readonly audio: DrinksAudioController
  readonly camera: THREE.Camera
  readonly getHour?: () => number
  readonly sampleLocalGroundY?: (lx: number, lz: number) => number
  readonly container?: HTMLElement | null
  readonly creditor?: StaffRewardCreditor
  readonly onDutyChange?: (onDuty: boolean) => void
  readonly onStaffGateOpenChange?: (open: boolean) => void
  readonly onEnterWorkstation?: () => Promise<boolean> | boolean
  /**
   * 走位驱动（IDOK-947）：宿主把 shop-local 方向转成世界方向交给步行器（`walker.drive` / `releaseDrive`），
   * 人物以真实步行动画走到每道工序的工位。缺省时不要求走位（每道工序直接判定到位）。
   */
  readonly locomotion?: DrinksStaffLocomotion | null
}

export interface DrinksStaffLocomotion {
  /** 步行器在场且步行中（不在车上）：只有这时才要求走位。 */
  isAvailable(): boolean
  /** 以 shop-local 单位方向 `(dx, dz)` 持续行走，直到 `release()`。 */
  drive(localDx: number, localDz: number, run: boolean): void
  release(): void
  /** 当前镜头朝向（shop-local，0 = +Z，π = −Z）；拿不到时返回 null。 */
  getFacing?(): number | null
  /** 镜头与人物一起转向 shop-local 朝向（`walker.face`）。 */
  face?(localYaw: number): void
}

/** 走位距离超过这个值时小跑。 */
const STAFF_RUN_DISTANCE_M = 2.2
/**
 * 到位后镜头连同人物转向工位的时长。前台（收银 / 取餐）朝 +Z、后场吧台朝 −Z：
 * 镜头始终在人物身后、留在后场走道里，不会被前台台面挡住塌进人物头里。
 */
const STAFF_FACE_TURN_SEC = 0.55
/** 转完后继续锁定朝向的时长。 */
const STAFF_FACE_HOLD_SEC = 0.8

export interface DrinksStaffProbe {
  getState(): DrinksStaffSnapshot
  getBgmStats(): DrinksBgmStats
  getStageMetrics(): DrinksStaffStageMetrics
  getUniformTriangles(): number
  clockIn(force?: boolean): boolean
  enterWorkstation(): Promise<boolean>
  openCraft(ticketId?: string, preferredDrinkId?: DrinkId): boolean
  closeCraft(): boolean
  tapPrepSlot(slotIndex: number): boolean
  primaryDown(): boolean
  primaryUp(): void
  setDumpHolding(holding: boolean): void
  completeActiveCup(minDurationSec?: number): { completion: CraftCupCompletion; wage: CupWageBreakdown } | null
  openSettlement(): ShiftSummaryData | null
  resumeShift(): boolean
  clockOut(): ShiftSummaryData | null
  setLocalPos(x: number, z: number): void
  step(dtSec: number): DrinksStaffSnapshot
}

export interface DrinksStaffController {
  readonly session: DrinksStaffShiftSession
  readonly bgm: DrinksBgmController
  readonly uniform: StaffUniformController
  readonly stage: DrinksStaffStageController
  readonly benchCamera: DrinksBenchCameraController
  readonly hud: DrinksStaffHudController | null
  getInteractIntent(): { kind: 'recruit' | 'craft' | 'enter_station'; label: string } | null
  interact(): boolean
  enterWorkstation(): Promise<boolean>
  setHudVisible(visible: boolean): void
  update(opts: {
    dtSec: number
    playerLocalX: number | null
    playerLocalZ: number | null
    distanceM: number
    insideShop: boolean
    figure?: THREE.Object3D | null
    hudAllowed: boolean
  }): void
  getSnapshot(): DrinksStaffSnapshot
  getProbe(): DrinksStaffProbe
  dispose(): void
}

function syncBodyStaffFlags(snap: DrinksStaffSnapshot): void {
  if (typeof document === 'undefined' || !document.body?.dataset) return
  const ds = document.body.dataset
  if (snap.onDuty) ds.drinksStaff = '1'
  else delete ds.drinksStaff
  if (snap.craftingOpen) ds.drinksCraft = '1'
  else delete ds.drinksCraft
  if (snap.settlingOpen) ds.drinksSettling = '1'
  else delete ds.drinksSettling
}

function clearBodyStaffFlags(): void {
  if (typeof document === 'undefined' || !document.body?.dataset) return
  const ds = document.body.dataset
  delete ds.drinksStaff
  delete ds.drinksCraft
  delete ds.drinksSettling
}

/**
 * 蜜雪奶茶打工总控制器：
 * 统筹状态机（`shift.ts`）、3D 舞台与复用 `IDOK-317` 桌面杯（`stage.ts`）、
 * 员工红白围裙与帽（`uniform.ts`）、`setViewOffset` 镜头（`bench-camera.ts`）、
 * 116 BPM 店面 BGM 与操作音效（`bgm.ts` + `audio`）、键盘输入（`input.ts`）以及 Opus 山水印 HUD（`hud.ts`）。
 */
export function createDrinksStaffController(opts: DrinksStaffControllerOptions): DrinksStaffController {
  const bgm = createDrinksBgmController()
  const session = new DrinksStaffShiftSession({
    workZones: opts.workZones,
    sim: opts.sim,
    getHour: opts.getHour,
    getBeatPhase: () => bgm.getBeatPhase(),
    creditor: opts.creditor,
  })
  const uniform = createStaffUniformController()
  const stage = createDrinksStaffStage({
    parent: opts.parent,
    anchors: session.anchors,
    sampleLocalGroundY: opts.sampleLocalGroundY,
  })
  const benchCamera = createDrinksBenchCameraController(opts.camera)

  let hud: DrinksStaffHudController | null = null
  let input: DrinksStaffInputController | null = null
  let lastOnDuty = false
  let lastGateOpen = false
  let lastFigure: THREE.Object3D | null = null
  let hudAllowed = true
  let disposed = false
  const locomotion = opts.locomotion ?? null
  let driving = false
  let faced = ''
  let turn: { from: number; to: number; t: number; hold: number } | null = null

  function releaseDrive(): void {
    turn = null
    if (!driving) return
    driving = false
    locomotion?.release()
  }

  function wrapAngle(a: number): number {
    return Math.atan2(Math.sin(a), Math.cos(a))
  }

  /** 制作台打开且人物不在本工序工位：朝站点走；到位：镜头和人物一起转向台面；其余时间不占用步行器。 */
  function stepLocomotion(snap: DrinksStaffSnapshot, dtSec: number, px: number | null, pz: number | null): void {
    if (!locomotion) return
    session.setChoreography(locomotion.isAvailable())
    const travel = snap.craftingOpen ? snap.travel : null
    if (!travel || snap.bench?.paused || px === null || pz === null) {
      releaseDrive()
      faced = ''
      return
    }
    const spot = travel.spot
    const key = `${snap.activeTicketId}|${spot.id}`
    if (!travel.atSpot) {
      turn = null
      faced = ''
      const dx = spot.x - px
      const dz = spot.z - pz
      const d = Math.hypot(dx, dz)
      if (d > 0.04) {
        locomotion.drive(dx / d, dz / d, d > STAFF_RUN_DISTANCE_M)
        driving = true
      }
      return
    }
    if (driving) {
      driving = false
      locomotion.release()
    }
    if (faced !== key) {
      faced = key
      const from = locomotion.getFacing?.() ?? null
      if (from !== null && locomotion.face) {
        const diff = wrapAngle(spot.faceYaw - from)
        turn = { from, to: from + diff, t: Math.abs(diff) < 0.05 ? 1 : 0, hold: STAFF_FACE_HOLD_SEC }
      }
    }
    if (turn && locomotion.face) {
      const dt = Math.max(0, dtSec)
      if (turn.t < 1) {
        turn.t = Math.min(1, turn.t + dt / STAFF_FACE_TURN_SEC)
      } else {
        // 转完后再稳住一小段：步行器刚停下的余速会把镜头往回带
        turn.hold -= dt
      }
      const e = turn.t < 0.5 ? 2 * turn.t * turn.t : 1 - Math.pow(-2 * turn.t + 2, 2) / 2
      locomotion.face(turn.from + (turn.to - turn.from) * e)
      if (turn.t >= 1 && turn.hold <= 0) turn = null
    }
  }

  function flushSounds(): void {
    const sounds = session.drainSounds()
    for (const sid of sounds) {
      opts.audio.play(sid)
    }
  }

  function syncGateState(snap: DrinksStaffSnapshot): void {
    // 与翻板门视觉同源（值班中、在后场或下班出门滞回期间保持放行，绝不在 60fps 走出门洞时把玩家弹回后场）
    const wantOpen = snap.staffGateOpen
    if (wantOpen !== lastGateOpen) {
      lastGateOpen = wantOpen
      opts.onStaffGateOpenChange?.(wantOpen)
    }
  }

  async function enterWorkstation(): Promise<boolean> {
    if (disposed) return false
    const snap = session.getSnapshot()
    if (!snap.onDuty) return false
    syncGateState(snap)
    if (opts.onEnterWorkstation) {
      const ok = await opts.onEnterWorkstation()
      if (ok) {
        const spot = session.anchors.teaMilkStation
        session.updatePlayerLocalPos(spot.x, spot.z)
        syncGateState(session.getSnapshot())
      }
      return Boolean(ok)
    }
    const spot = session.anchors.teaMilkStation
    session.updatePlayerLocalPos(spot.x, spot.z)
    syncGateState(session.getSnapshot())
    return true
  }

  function syncRuntimeFromSnapshot(snap: DrinksStaffSnapshot): void {
    if (disposed) return
    syncBodyStaffFlags(snap)
    if (!snap.craftingOpen) releaseDrive()
    input?.setActive(snap.craftingOpen || snap.settlingOpen)
    benchCamera.setActive(snap.craftingOpen)
    if (snap.onDuty !== lastOnDuty) {
      lastOnDuty = snap.onDuty
      if (snap.onDuty) {
        if (lastFigure) uniform.equip(lastFigure)
        bgm.start()
      } else {
        uniform.unequip()
        stage.resetCharacterPose(lastFigure)
      }
      opts.onDutyChange?.(snap.onDuty)
    } else if (snap.onDuty && lastFigure && !uniform.isEquipped()) {
      uniform.equip(lastFigure)
    }
    syncGateState(snap)
    flushSounds()
    hud?.setVisible(hudAllowed)
    hud?.sync(snap)
  }

  const unsubscribe = session.subscribe(syncRuntimeFromSnapshot)

  if (opts.container && typeof document !== 'undefined') {
    hud = mountDrinksStaffHud({
      container: opts.container,
      getSnapshot: () => session.getSnapshot(),
      getBeatPhase: () => bgm.getBeatPhase(),
      onSelectTicket: ticketId => {
        if (!session.getSnapshot().inBackstage) void enterWorkstation()
        session.openCraftBench(ticketId)
      },
      onOpenCraft: () => {
        if (!session.getSnapshot().inBackstage) void enterWorkstation()
        session.openCraftBench()
      },
      onCloseCraft: () => {
        session.closeCraftBench()
      },
      onTapPrepSlot: slotIndex => {
        session.tapPrepSlot(slotIndex)
      },
      onPrimaryDown: () => {
        session.primaryPressDown()
      },
      onPrimaryUp: () => {
        session.primaryPressUp()
      },
      onDumpHoldChange: holding => {
        session.setDumpHolding(holding)
      },
      onOpenSettlement: () => {
        session.openSettlement()
      },
      onConfirmClockOut: () => {
        session.confirmClockOut()
      },
      onResumeShift: () => {
        session.resumeShiftFromSettlement()
      },
      onToggleBgmMute: () => {
        bgm.setMuted(!bgm.isMuted())
        hud?.sync(session.getSnapshot())
      },
      isBgmMuted: () => bgm.isMuted(),
      onEnterWorkstation: () => {
        void enterWorkstation()
      },
    })

    input = bindDrinksStaffInput({
      session,
      onAfterInput: () => {
        flushSounds()
      },
    })
  }

  function getInteractIntent(): { kind: 'recruit' | 'craft' | 'enter_station'; label: string } | null {
    if (disposed) return null
    return session.getStaffInteractIntent()
  }

  function interact(): boolean {
    if (disposed) return false
    const intent = session.getStaffInteractIntent()
    if (!intent) return false
    if (intent.kind === 'recruit') {
      const ok = session.clockIn()
      flushSounds()
      return ok
    }
    if (intent.kind === 'enter_station') {
      void enterWorkstation()
      flushSounds()
      return true
    }
    if (intent.kind === 'craft') {
      const ok = session.openCraftBench()
      flushSounds()
      return ok
    }
    return false
  }

  function update(params: {
    dtSec: number
    playerLocalX: number | null
    playerLocalZ: number | null
    distanceM: number
    insideShop: boolean
    figure?: THREE.Object3D | null
    hudAllowed: boolean
  }): void {
    if (disposed) return
    hudAllowed = params.hudAllowed
    lastFigure = params.figure ?? lastFigure

    if (params.playerLocalX !== null && params.playerLocalZ !== null) {
      session.updatePlayerLocalPos(params.playerLocalX, params.playerLocalZ)
    }

    session.step(params.dtSec)
    flushSounds()

    const snap = session.getSnapshot()
    stepLocomotion(snap, params.dtSec, params.playerLocalX, params.playerLocalZ)
    syncGateState(snap)
    if (snap.onDuty && lastFigure && !uniform.isEquipped()) {
      uniform.equip(lastFigure)
    }

    // 门店前（<25m）温和外放蜜雪主题曲，进店/值班淡入满响，出街随距离衰减至 26m 静音
    const inFullPresence = snap.onDuty || params.insideShop
    const inStorefrontRange = Number.isFinite(params.distanceM) && params.distanceM < 25
    const shouldBgmBeAudible = inFullPresence || inStorefrontRange
    if (shouldBgmBeAudible && !bgm.isPlaying()) {
      bgm.start()
    } else if (!shouldBgmBeAudible && bgm.isPlaying()) {
      bgm.stop()
    }
    bgm.setDistance(params.distanceM)
    if (inFullPresence) {
      bgm.setShopPresence(true, 0.75)
    } else if (inStorefrontRange) {
      bgm.setShopPresence(false, 0.85)
      bgm.setFadeTarget(0.58, 0.85)
    } else {
      bgm.setShopPresence(false, 0.75)
    }
    bgm.step(params.dtSec)

    benchCamera.setActive(snap.craftingOpen)
    benchCamera.step(params.dtSec)
    stage.sync(snap, params.dtSec, lastFigure)

    hud?.setVisible(hudAllowed)
    hud?.sync(snap)
  }

  const probe: DrinksStaffProbe = {
    getState: () => session.getSnapshot(),
    getBgmStats: () => bgm.getStats(),
    getStageMetrics: () => stage.getMetrics(),
    getUniformTriangles: () => uniform.getTriangles(),
    clockIn(force = true) {
      const ok = session.clockIn({ force })
      flushSounds()
      return ok
    },
    enterWorkstation,
    openCraft(ticketId?: string, preferredDrinkId?: DrinkId) {
      const ok = session.openCraftBench(ticketId, preferredDrinkId ? { preferredDrinkId } : undefined)
      flushSounds()
      return ok
    },
    closeCraft() {
      const ok = session.closeCraftBench()
      flushSounds()
      return ok
    },
    tapPrepSlot(slotIndex: number) {
      const ok = session.tapPrepSlot(slotIndex)
      flushSounds()
      return ok
    },
    primaryDown() {
      const ok = session.primaryPressDown()
      flushSounds()
      return ok
    },
    primaryUp() {
      session.primaryPressUp()
      flushSounds()
    },
    setDumpHolding(holding: boolean) {
      session.setDumpHolding(holding)
      flushSounds()
    },
    completeActiveCup(minDurationSec = 4.0) {
      const res = session.completeActiveCupDeterministic(minDurationSec)
      flushSounds()
      return res
    },
    openSettlement() {
      const res = session.openSettlement()
      flushSounds()
      return res
    },
    resumeShift() {
      const ok = session.resumeShiftFromSettlement()
      flushSounds()
      return ok
    },
    clockOut() {
      const res = session.confirmClockOut()
      flushSounds()
      return res
    },
    setLocalPos(x: number, z: number) {
      session.updatePlayerLocalPos(x, z)
    },
    step(dtSec: number) {
      session.step(dtSec)
      bgm.step(dtSec)
      benchCamera.step(dtSec)
      stage.sync(session.getSnapshot(), dtSec, lastFigure)
      flushSounds()
      return session.getSnapshot()
    },
  }

  return {
    session,
    bgm,
    uniform,
    stage,
    benchCamera,
    hud,
    getInteractIntent,
    interact,
    enterWorkstation,
    setHudVisible(visible: boolean) {
      hudAllowed = Boolean(visible)
      hud?.setVisible(hudAllowed)
    },
    update,
    getSnapshot: () => session.getSnapshot(),
    getProbe: () => probe,
    dispose() {
      if (disposed) return
      disposed = true
      releaseDrive()
      unsubscribe()
      input?.dispose()
      hud?.dispose()
      benchCamera.dispose()
      stage.resetCharacterPose(lastFigure)
      stage.dispose()
      uniform.dispose()
      bgm.dispose()
      clearBodyStaffFlags()
      if (lastOnDuty) {
        lastOnDuty = false
        opts.sim.setPlayerStaffMode(false)
        opts.onDutyChange?.(false)
      }
    },
  }
}
