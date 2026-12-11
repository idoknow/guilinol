/**
 * 笑满天·游湖码头（mantuoluo.cruise）总装插件：「灵湖御舟 · 百灯画舫夜游盛典」。
 *
 * 100× 升级闭环：
 * - 视觉：博物馆级精雕曲率皇家画舫（sculpt.ts）+ Kelvin V 型水波与液金尾迹 Shader + 多形态 GPU 粒子 + 跃波金鲤与九瓣浮莲灯阵（fx.ts）；
 * - 玩法：岸上实时三档画舫换装预览 + 每日锦鲤翻桨赠券 + 航行中 F 放祈愿荷灯（五声古筝递增）+ G 即时加燃湖心礼花 + 湖心电影级实景合影；
 * - 商业与留存：真实联动 glol-link 奖券扣减/发放、三档消费阶梯（清风免费 / 鎏金 3 券 / 星河 8 券）、6 格昼夜奇遇图鉴（4 趟保底 SSR+）、5 级航主官印爵位；
 * - 裂变传播：帧末渲染管线零黑帧抓取实景 WebGL 画面，一键生成 9:16 宣纸烫金纪念画卷并实时裱入岸上「诗笺留影轩」3D 画框！
 */
import { BufferGeometry, Float32BufferAttribute, Group, Matrix4, Points, PointsMaterial, type WebGLRenderer } from 'three'
import { floorAt } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import { playerBatch } from '../../life/ride-groups.ts'
import type { ModCtx, ModInstance, ParkMod, RideNow } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import type { RideStage } from '../../play/ride-flow.ts'
import { createCruiseAudio } from './audio.ts'
import { boatFor, boatLights, ID } from './boat.ts'
import {
  cabinCrew,
  cabinOf,
  CruiseShot,
  flashK,
  inWindow,
  ORBIT_SHOT_PITCH,
  ORBIT_SHOT_PITCH_HIGH,
  seatLookYaw,
  SHOT_S,
  shotHud,
  shotPick,
  shotResult,
  shotToast,
  shotWeight,
  TURN_S,
  type CrewSeat,
} from './crew.ts'
import {
  CRUISE_TIERS,
  ENCOUNTERS,
  FIREWORK_SALVO_COST,
  PITY_THRESHOLD,
  createCruiseProfile,
  rankForScore,
  type CruiseTierId,
  type VoyageSettlement,
} from './economy.ts'
import flow from './flow.ts'
import { createCruiseFx } from './fx.ts'
import { paintPavilionFrame, renderCruisePostcard, type CruisePostcardMeta, type CruisePostcardResult } from './postcard.ts'
import { createCruiseBoatRig, createPierArtRig } from './sculpt.ts'
import { boatAct, boatMatrix, boatSpeed01 } from './seat.ts'
import { createCruiseUi, type CruiseCodexItem } from './ui.ts'
import { claimKeys } from '../../../keys.ts'

const paddle = { x: -52.0, z: -179.5, yaw: 0.75 }
const photo = { x: -55.5, z: -185, yaw: 1.76, kind: 'photo' }
const LANTERN_COOLDOWN_S = 0.45

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

const TAU = Math.PI * 2
const wrapPi = (a: number) => a - TAU * Math.round(a / TAU)
const parseHex = (h: string): number => {
  const n = Number.parseInt(h.replace('#', ''), 16)
  return Number.isFinite(n) ? n : 0xd9a234
}

type RideCam = RideNow & { readonly camera?: 'first' | 'orbit' | null }

function mount(ctx: ModCtx): ModInstance {
  const boat = boatFor(ctx.toon)
  if (!boat) throw new Error('游湖码头未建造')
  const { run, root } = boat
  const mobile = ctx.tier === 'mobile'
  const range = mobile ? 52 : 90

  // ── 1. 博物馆级 3D 画舫 + 岸上精雕双景 + 自定义 GLSL 尾迹/粒子/三幕水景剧场 ──
  const boatRig = createCruiseBoatRig(ctx.toon, mobile)
  const pierRig = createPierArtRig(
    ctx.toon,
    mobile,
    { x: paddle.x, y: floorAt(paddle.x, paddle.z), z: paddle.z, yaw: paddle.yaw },
    { x: photo.x, y: floorAt(photo.x, photo.z), z: photo.z, yaw: photo.yaw },
  )
  const fx = createCruiseFx(ctx.toon, mobile)
  const lights = boatLights(root.getObjectByName('mld-glows') as Points | undefined)

  // 初始化留影轩迎宾水墨画
  if (pierRig.photoCanvas) {
    paintPavilionFrame(pierRig.photoCanvas, null, null)
    pierRig.refreshPhotoTexture()
  }

  // 帧末零黑帧抓图哨兵：平时 visible=false（0 DC），仅在抓实景湖心画卷的那 1 帧渲染完后拷贝 WebGL 画布
  let pendingCapture: ((src: HTMLCanvasElement) => void) | null = null
  const captureGeo = new BufferGeometry()
  captureGeo.setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3))
  const captureMat = new PointsMaterial({ size: 0.001, transparent: true, opacity: 0, depthWrite: false, depthTest: false })
  const captureSentinel = new Points(captureGeo, captureMat)
  captureSentinel.name = 'mld-signs-cruise-capture'
  captureSentinel.frustumCulled = false
  captureSentinel.renderOrder = 99
  captureSentinel.visible = false
  captureSentinel.onAfterRender = (renderer: WebGLRenderer) => {
    const cb = pendingCapture
    pendingCapture = null
    captureSentinel.visible = false
    if (cb && renderer?.domElement) cb(renderer.domElement)
  }

  // 离屏实景截图暂存画布（抓到湖心最美瞬间，靠岸结算合入 9:16 纪念画卷）
  let snapshotCanvas: HTMLCanvasElement | null = null
  let hasLiveSnapshot = false
  if (typeof document !== 'undefined') {
    snapshotCanvas = document.createElement('canvas')
    snapshotCanvas.width = 960
    snapshotCanvas.height = 720
  }

  const requestFrameCapture = (after?: (src: HTMLCanvasElement) => void) => {
    if (!snapshotCanvas) return
    pendingCapture = (glCanvas: HTMLCanvasElement) => {
      try {
        const c2d = snapshotCanvas!.getContext('2d')
        if (c2d && glCanvas.width > 0 && glCanvas.height > 0) {
          c2d.drawImage(glCanvas, 0, 0, snapshotCanvas!.width, snapshotCanvas!.height)
          hasLiveSnapshot = true
        }
      } catch {
        // 跨域或无上下文安全忽略，自动走水墨兜底
      }
      after?.(snapshotCanvas!)
    }
    captureSentinel.visible = true
  }

  const group = new Group()
  group.name = 'mld-solid-cruise-root'
  group.add(boatRig.group, pierRig.group, fx.group, captureSentinel)
  group.userData.exitHook = photo
  group.userData.easterEgg = { x: paddle.x, z: paddle.z, kind: 'fish-paddle' }

  // ── 2. 经济留存档案 + 声景 + 珐琅灯牌 UI ──
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const link = createLocalLink(storage)
  const profile = createCruiseProfile(storage, link)
  const audio = createCruiseAudio()

  // ── 3. 运行态状态 ──
  const boatMat = new Matrix4()
  const prevMat = new Matrix4().makeScale(0, 0, 0)
  const toasts: string[] = []

  let stage: RideStage = 'idle'
  let camMode: 'first' | 'orbit' | null = null
  let yaw0 = 0
  let slot = 0
  let crew: CrewSeat[] = []
  let shot: CruiseShot | null = null
  let lastResult: ReturnType<typeof shotResult> | null = null
  let lastSettlement: VoyageSettlement | null = null
  let lastPostcard: { result: CruisePostcardResult; meta: CruisePostcardMeta; settlement: VoyageSettlement } | null = null

  /** 码头选中的期望档位（所见即所得实时变装；登船瞬间真正扣券）。 */
  let armedTier: CruiseTierId = 'standard'
  /** 本趟实际启航档位。 */
  let activeTier: CruiseTierId = 'standard'
  let visualTier: CruiseTierId = 'standard'

  let rt = -1
  let clock = 0
  let lastNight = 0
  let flash = 0
  let glowLit = false
  let swing = 0
  let prevAngle = NaN
  let prevBoatVis = false

  /** 航程互动计数与三幕剧场触发标记。 */
  let lanterns = 0
  let salvos = 0
  let lastLanternT = -10
  let departFired = false
  let midShowFired = false
  let returnShowFired = false
  let snapCapturedThisShot = false
  let forceDockUi = false
  let verifyRtOverride: number | null = null

  let anim: { t0: number; y0: number; p0: number; dy: number; p1: number; yaw: number; pitch: number; drive: boolean } | null = null

  const myRide = (): RideCam | null => {
    const r = ctx.ride?.()
    return r && r.id === ID ? (r as RideCam) : null
  }
  const riding = () => myRide()?.stage === 'ride'
  const nearPaddle = () => !ctx.blocked() && Math.hypot(ctx.player.x - paddle.x, ctx.player.z - paddle.z) < 2.2
  const nearPhoto = () => !ctx.blocked() && !!lastPostcard && Math.hypot(ctx.player.x - photo.x, ctx.player.z - photo.z) < 2.3
  const nearDockArea = () => {
    const r = myRide()
    if (r && (r.stage === 'queue' || r.stage === 'gate' || r.stage === 'load')) return true
    // 12-09 码头券条只给明确互动的人：按 F 入队后，或站在锦鲤木桨的 F 圈里；路过码头 19 m 内不再自动弹（原 DOCK_UI_RADIUS）。
    return nearPaddle()
  }

  function applyVisualTier(tier: CruiseTierId) {
    if (visualTier === tier) return
    visualTier = tier
    boatRig.setTier(tier)
  }

  function buildCodexModal() {
    const st = profile.state()
    const score = st.voyages * 10 + st.totalLanterns * 2 + st.codex.length * 25
    const rInfo = rankForScore(score)
    const items: CruiseCodexItem[] = ENCOUNTERS.map(e => ({
      id: e.id,
      name: e.name,
      rarity: e.rarity,
      unlocked: st.codex.includes(e.id),
      timeHint: e.timeHint,
      poem: e.poem,
      rewardTickets: e.rewardTickets,
    }))
    ui.openCodex({
      rankTitle: rInfo.rank.name,
      nextRankTitle: rInfo.nextRank?.name ?? null,
      rankProgress01: rInfo.progress,
      voyages: st.voyages,
      totalLanterns: st.totalLanterns,
      pity: st.pity,
      pityMax: PITY_THRESHOLD,
      balance: st.balance,
      freeRoyalPasses: st.freeRoyalPasses,
      items,
    })
  }

  function openLastPostcardModal() {
    if (!lastPostcard) return
    const st = profile.state()
    const { result, meta, settlement } = lastPostcard
    ui.openPostcard({
      result,
      tierName: meta.tierName,
      encounterName: settlement.encounter.name,
      encounterRarity: settlement.encounter.rarity,
      isNewDiscovery: settlement.isNewDiscovery,
      bonusTickets: settlement.bonusTickets,
      rankTitle: settlement.rank.name,
      rankUp: settlement.rankUp,
      poem: settlement.poem,
      balance: st.balance,
      canUpgradeRoyal: st.balance >= CRUISE_TIERS.royal.cost || st.freeRoyalPasses > 0,
    })
  }

  function selectDockTier(tier: CruiseTierId) {
    const spec = CRUISE_TIERS[tier]
    const st = profile.state()
    const affordable =
      tier === 'standard' ||
      (tier === 'royal' && (st.freeRoyalPasses > 0 || st.balance >= spec.cost)) ||
      st.balance >= spec.cost

    // 无论余额是否充足，均即时展示精雕变装预览，拉满消费向往！
    applyVisualTier(tier)
    audio.playTierUpgrade(tier)
    if (tier !== 'standard') {
      fx.burstPaddleSparkles(boatMat.elements[12]!, 2.8, boatMat.elements[14]!)
    }

    if (affordable) {
      armedTier = tier
      if (tier === 'standard') toasts.push('已选「清风画舫」· 免费雅游')
      else if (tier === 'royal' && st.freeRoyalPasses > 0) toasts.push('已选「鎏金御舟」· 登船免券抵用通行证')
      else toasts.push(`已选「${spec.name}」· 登船扣 ${spec.cost} 券（余 ${st.balance} 券）`)
    } else {
      armedTier = 'standard'
      toasts.push(`「${spec.name}」需 ${spec.cost} 券（当前余 ${st.balance} 券）· 翻锦鲤桨可领每日好运券`)
    }
  }

  function triggerInRideSalvo() {
    if (!riding()) return
    const res = profile.buyFireworkSalvo()
    if (!res.ok) {
      toasts.push(`奖券不足 · 湖心礼花需 ${FIREWORK_SALVO_COST} 券（余 ${res.balance} 券）`)
      return
    }
    salvos++
    fx.launchFirework(boatMat, activeTier, 3)
    audio.playFireworkSalvo()
    toasts.push(`燃放湖心黄金瀑布礼花（-${FIREWORK_SALVO_COST} 券，余 ${res.balance} 券）`)
  }

  const ui = createCruiseUi({
    onSelectTier: selectDockTier,
    onFireSalvo: triggerInRideSalvo,
    onOpenCodex: buildCodexModal,
    onCloseModals() {
      ui.openPostcard(null)
      ui.openCodex(null)
    },
    onUpgradeReplay() {
      ui.openPostcard(null)
      const st = profile.state()
      const next: CruiseTierId =
        st.balance >= CRUISE_TIERS.celestial.cost
          ? 'celestial'
          : st.balance >= CRUISE_TIERS.royal.cost || st.freeRoyalPasses > 0
            ? 'royal'
            : 'standard'
      selectDockTier(next)
    },
  })

  // 轻量化键盘快捷响应（码头 1/2/3 实时切画舫外观；航行中 G 燃放湖心礼花）
  const offKeys = [
    claimKeys('mantuoluo.cruise', {
      tier: 'ride',
      codes: ['KeyG'],
      active: () => riding(),
      down: e => {
        if (!e.repeat) triggerInRideSalvo()
      },
    }),
    claimKeys('mantuoluo.cruise', {
      tier: 'zone',
      codes: ['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3'],
      active: () => !riding() && nearDockArea() && !ui.isModalOpen(),
      dist: () => Math.hypot(ctx.player.x - paddle.x, ctx.player.z - paddle.z),
      down: e => {
        if (e.repeat) return
        const n = e.code.slice(-1)
        if (n === '1') selectDockTier('standard')
        else if (n === '2') selectDockTier('royal')
        else if (n === '3') selectDockTier('celestial')
      },
    }),
  ]

  // ── 4. 湖心合影与结算逻辑（完全兼容 V2 crew.ts 零网点选角） ──
  function startShot() {
    const P = ctx.player
    if (typeof P.yaw !== 'number' || typeof P.pitch !== 'number') return
    let y1 = P.yaw
    let p1 = P.pitch
    let drive = true
    const occupied = playerBatch(ID)?.seats.map(s => s.seat) ?? crew.map(c => c.seat)
    const pick = camMode ? shotPick(crew, slot, occupied, camMode) : null
    if (!pick) drive = false
    else if (camMode === 'first') {
      y1 = yaw0 + pick.yaw - seatLookYaw(slot)
      p1 = 0
    } else {
      const m = boatMat.elements
      y1 = pick.yaw + Math.atan2(m[8]!, m[10]!)
      p1 = pick.fade.length ? ORBIT_SHOT_PITCH_HIGH : ORBIT_SHOT_PITCH
    }
    snapCapturedThisShot = false
    anim = { t0: clock, y0: P.yaw, p0: P.pitch, dy: wrapPi(y1 - P.yaw), p1, yaw: P.yaw, pitch: P.pitch, drive }
    audio.playShutterChord()
    // 合影瞬间送上一簇温柔的星火礼花映照水面
    fx.launchFirework(boatMat, activeTier, activeTier === 'standard' ? 1 : 2)
  }

  function stepShot() {
    if (!anim) return
    const P = ctx.player
    const te = clock - anim.t0
    if (anim.drive && typeof P.yaw === 'number' && typeof P.pitch === 'number') {
      if (Math.abs(wrapPi(P.yaw - anim.yaw)) > 1e-5 || Math.abs(P.pitch - anim.pitch) > 1e-5) anim.drive = false
      else {
        const w = shotWeight(te)
        anim.yaw = P.yaw = anim.y0 + anim.dy * w
        anim.pitch = P.pitch = anim.p0 + (anim.p1 - anim.p0) * w
      }
    }
    flash = flashK(te)
    // 定格最美瞬间抓取实时 WebGL 湖心画卷
    if (!snapCapturedThisShot && te >= TURN_S + 0.12) {
      snapCapturedThisShot = true
      requestFrameCapture()
    }
    if (te >= SHOT_S) anim = null
  }

  function startVoyageBooking() {
    const booked = profile.bookTier(armedTier)
    if (booked.ok) {
      activeTier = booked.tier
      if (booked.tier !== 'standard') {
        const msg = booked.usedFreePass
          ? `「${CRUISE_TIERS[booked.tier].name}」启航 · 已抵用免费御舟通行证`
          : `「${CRUISE_TIERS[booked.tier].name}」启航 · 扣 ${booked.spent} 券（余 ${booked.balance} 券）`
        toasts.push(msg)
      }
    } else {
      activeTier = 'standard'
      armedTier = 'standard'
      toasts.push('奖券不足，本趟已自动切换「清风画舫」免费雅游')
    }
    applyVisualTier(activeTier)
    lanterns = 0
    salvos = 0
    departFired = false
    midShowFired = false
    returnShowFired = false
    hasLiveSnapshot = false
    snapCapturedThisShot = false
  }

  function finishVoyage() {
    audio.stepWaterBed(0, false)
    if (!shot) return
    const res = shotResult(shot.shot, crew)
    lastResult = res
    const freshCrewAwards = res.awards.filter(a => link.achievement(a))

    const settlement = profile.settleVoyage({
      tier: activeTier,
      night: lastNight,
      lanterns,
      salvos,
      shot: res.shot,
      crewCount: crew.length,
    })
    lastSettlement = settlement

    const baseToast = shotToast(res, freshCrewAwards)
    const enc = settlement.encounter
    const discTag = settlement.isNewDiscovery ? ` · 新图鉴 +${settlement.bonusTickets}券` : ''
    const rankTag = settlement.rankUp ? ` · 晋升「${settlement.rank.name}」` : ''
    toasts.push(`${baseToast} ｜ 奇遇【${enc.rarity}·${enc.name}】${discTag}${rankTag}`)

    const meta: CruisePostcardMeta = {
      tier: activeTier,
      tierName: CRUISE_TIERS[activeTier].name,
      encounterName: enc.name,
      encounterRarity: enc.rarity,
      poem: settlement.poem,
      rankTitle: settlement.rank.name,
      crewCount: crew.length,
      lanterns,
      salvos,
      night: lastNight,
      accentHex: parseHex(enc.accentHex),
    }

    const finalizePostcard = (src: HTMLCanvasElement | null) => {
      const card = renderCruisePostcard(src, meta)
      lastPostcard = { result: card, meta, settlement }
      if (pierRig.photoCanvas) {
        paintPavilionFrame(pierRig.photoCanvas, src, meta)
        pierRig.refreshPhotoTexture()
      }
      // 玩家游览结束自动展示精美的 9:16 宣纸纪念画卷（?verify 自动化跑图下静默不抢屏）
      if (!verify && (res.shot || activeTier !== 'standard' || settlement.isNewDiscovery)) {
        openLastPostcardModal()
      }
    }

    if (typeof document !== 'undefined') {
      if (hasLiveSnapshot && snapshotCanvas) {
        finalizePostcard(snapshotCanvas)
      } else {
        // 即使未在湖心窗内拍，也在靠岸瞬间抓一帧实时画卷（兜底水墨）
        requestFrameCapture(src => finalizePostcard(src))
      }
    }
    shot = null
  }

  // ── 5. 验收与 Agent 探针 ──
  const cruiseState = () => {
    const st = profile.state()
    return {
      stage,
      rt: +rt.toFixed(2),
      window: rt >= 0 && inWindow(rt),
      shot: shot ? (shot.shot ? +shot.at.toFixed(2) : null) : (lastResult?.shot ?? null),
      slot,
      cabin: cabinOf(slot),
      crew: crew.map(c => `${c.seat}:${c.kind}`),
      cam: camMode,
      anim: anim ? { t: +(clock - anim.t0).toFixed(2), drive: anim.drive, aim: +wrapPi(anim.y0 + anim.dy - yaw0).toFixed(2) } : null,
      flash: +flash.toFixed(2),
      framed: !!lastPostcard,
      result: lastResult,
      tier: activeTier,
      armedTier,
      visualTier,
      lanterns,
      salvos,
      balance: st.balance,
      rank: st.rank.name,
      codex: st.codex,
      pity: st.pity,
      settlement: lastSettlement ? { encounter: lastSettlement.encounter.id, rarity: lastSettlement.encounter.rarity, isNew: lastSettlement.isNewDiscovery } : null,
      budget: {
        boatTri: boatRig.triBoat,
        pierTri: pierRig.triPier,
        fxTri: fx.triFx,
        totalTri: boatRig.triBoat + pierRig.triPier + fx.triFx,
      },
    }
  }
  group.userData.cruiseState = cruiseState
  let verifyDropSeq = 0
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldCruise = {
      cruiseState,
      batch: () => playerBatch(ID),
      setTier: (t: CruiseTierId) => {
        armedTier = t
        activeTier = t
        applyVisualTier(t)
      },
      setVerifyRt: (overrideRt: number | null) => {
        verifyRtOverride = overrideRt
      },
      boatPos: () => [boatMat.elements[12], boatMat.elements[13], boatMat.elements[14], Math.atan2(boatMat.elements[8]!, boatMat.elements[10]!)],
      triggerFirework: () => fx.launchFirework(boatMat, visualTier, 2),
      dropLantern: (side?: number) => fx.dropLantern(boatMat, side ?? (verifyDropSeq++ % 2 === 0 ? 1 : -1)),
      openDockUi: (on: boolean) => {
        forceDockUi = on
      },
      openCodex: (on: boolean) => {
        if (on) buildCodexModal()
        else ui.openCodex(null)
      },
      openSamplePostcard: () => {
        const enc = ENCOUNTERS[5]! // UR 龙舫星河夜宴样片
        const meta: CruisePostcardMeta = {
          tier: visualTier,
          tierName: CRUISE_TIERS[visualTier].name,
          encounterName: enc.name,
          encounterRarity: enc.rarity,
          poem: enc.poem,
          rankTitle: profile.state().rank.name,
          crewCount: 6,
          lanterns: 5,
          salvos: 2,
          night: lastNight,
          accentHex: parseHex(enc.accentHex),
        }
        requestFrameCapture(src => {
          const card = renderCruisePostcard(src, meta)
          if (pierRig.photoCanvas) {
            paintPavilionFrame(pierRig.photoCanvas, src, meta)
            pierRig.refreshPhotoTexture()
          }
          ui.openPostcard({
            result: card,
            tierName: meta.tierName,
            encounterName: enc.name,
            encounterRarity: enc.rarity,
            isNewDiscovery: true,
            bonusTickets: enc.rewardTickets,
            rankTitle: meta.rankTitle,
            rankUp: false,
            poem: enc.poem,
            balance: profile.state().balance,
            canUpgradeRoyal: true,
          })
        })
      },
      grantTestTickets: (n: number) => link.grantTickets(n, 'merryland:cruise:verify'),
    }
  }

  // ── 6. 逐帧驱动 ──
  function step(dt: number, t: number, night = 0) {
    clock = t
    lastNight = night
    const now = myRide()
    const st: RideStage = now ? now.stage : 'idle'
    const mode = now?.camera ?? null
    if (mode === 'first' && camMode !== 'first' && typeof ctx.player.yaw === 'number') yaw0 = ctx.player.yaw
    camMode = mode

    if (now && st === 'seating' && stage !== 'seating') {
      slot = now.slot
      crew = cabinCrew(playerBatch(ID), slot)
      shot = new CruiseShot()
      lastResult = null
      anim = null
      ui.openPostcard(null)
      ui.openCodex(null)
      startVoyageBooking()
    }
    if (now && st === 'ride' && stage !== 'ride') {
      slot = now.slot
      crew = cabinCrew(playerBatch(ID), slot)
      if (!shot) {
        shot = new CruiseShot()
        startVoyageBooking()
      }
    }
    if (stage === 'ride' && st !== 'ride') finishVoyage()
    stage = st

    const elapsed = verifyRtOverride !== null ? verifyRtOverride : run.elapsed(t)
    rt = st === 'ride' || verifyRtOverride !== null ? Math.min(40, Math.max(0, elapsed)) : -1
    stepShot()
    if (st !== 'ride') {
      anim = null
      flash = 0
    }

    // 船体位姿与速度
    boatMatrix(elapsed, boatMat)
    const speed01 = boatSpeed01(elapsed)
    const p = boatMat.elements
    const shipVisible = Math.hypot(ctx.player.x - p[12]!, ctx.player.z - p[14]!) <= range || verifyRtOverride !== null
    const pierVisible = Math.hypot(ctx.player.x - photo.x, ctx.player.z - photo.z) <= range

    // 12-09 主体不消失：整组超距时两套本体保持可见标记（父组藏着不画、零 DC），core/far-keep 才烘得到画舫与码头静态代理
    const far = !shipVisible && !pierVisible && st !== 'ride'
    boatRig.setVisible(shipVisible || far)
    pierRig.setVisible(pierVisible || far)
    group.visible = !far

    const moved = !prevMat.equals(boatMat)
    if (moved || shipVisible !== prevBoatVis) boatRig.setMatrix(boatMat)
    boatRig.setDynamics(speed01, night, t)
    boatRig.setFlash(cabinOf(slot), flash)

    // 共享灯笼光晕同步（升舱时加大柔晕）
    const glowBoost = visualTier === 'celestial' ? 1.55 : visualTier === 'royal' ? 1.28 : 1.0
    if (moved || shipVisible !== prevBoatVis || flash > 0 || glowLit) {
      lights(boatMat, shipVisible, flash, glowBoost)
    }
    glowLit = flash > 0

    // 航程三幕自动高潮演出
    if (st === 'ride') {
      audio.stepWaterBed(speed01, speed01 > 0.05)
      // 启航鸣钟 + 迎宾荷灯
      if (!departFired && rt >= 6.1) {
        departFired = true
        audio.playDepartureGong()
        const welcome = activeTier === 'celestial' ? 4 : activeTier === 'royal' ? 2 : 1
        for (let i = 0; i < welcome; i++) fx.dropLantern(boatMat, i % 2 === 0 ? 1 : -1)
        if (activeTier === 'celestial') {
          fx.launchFirework(boatMat, activeTier, 2)
          audio.playFireworkSalvo()
        }
      }
      // 湖心高潮盛典（鎏金/星河档自动绽放黄金瀑布冷焰火！）
      if (!midShowFired && rt >= 17.1) {
        midShowFired = true
        if (activeTier === 'royal') {
          fx.launchFirework(boatMat, activeTier, 2)
          audio.playFireworkSalvo()
        } else if (activeTier === 'celestial') {
          fx.launchFirework(boatMat, activeTier, 4)
          audio.playFireworkSalvo()
        }
      }
      // 归航压轴星河礼花（星河龙舫专属）
      if (!returnShowFired && rt >= 26.2) {
        returnShowFired = true
        if (activeTier === 'celestial') {
          fx.launchFirework(boatMat, activeTier, 3)
          audio.playFireworkSalvo()
        }
      }
    }

    // 特效步进（尾迹、荷灯、烟花、花雨、跃波金鲤、湖心莲台）
    const fxOut = fx.step({
      dt,
      t,
      rt,
      riding: st === 'ride' || verifyRtOverride !== null,
      boatVisible: shipVisible,
      boatMat,
      speed01,
      night,
      tier: visualTier,
      flash,
    })
    if (fxOut.koiSplash && st === 'ride') audio.playKoiSplash()

    // 锦鲤木桨绕销丝滑翻转（仅转动独立矩阵，0 CPU 顶点遍历）
    swing = Math.max(0, swing - dt)
    const angle = Math.PI * 2 * (1 - swing / 2.4)
    if (angle !== prevAngle) {
      pierRig.setPaddleAngle(angle)
      prevAngle = angle
    }

    // UI 同步（文本不变零 DOM 抖动；?verify 默认隐藏浮动条保持基线整洁，除非探针显式开启）
    const pState = profile.state()
    const showDock = (forceDockUi || (!verify && nearDockArea())) && st !== 'ride' && st !== 'seating' && !ui.isModalOpen()
    if (showDock) {
      ui.setDock({
        visible: true,
        selectedTier: visualTier,
        balance: pState.balance,
        freeRoyalPasses: pState.freeRoyalPasses,
        codexCount: pState.codex.length,
        codexTotal: ENCOUNTERS.length,
        rankTitle: pState.rank.name,
        paddleClaimedToday: pState.lastPaddleDay !== null,
      })
    } else {
      ui.setDock(null)
    }

    if (st === 'ride' && (!verify || forceDockUi)) {
      const act = boatAct(rt)
      ui.setRideBar({
        visible: true,
        actLabel: act.label,
        tierName: CRUISE_TIERS[activeTier].name,
        lanterns,
        inShotWindow: inWindow(rt),
        shotTaken: !!shot?.shot,
        canSalvo: pState.balance >= FIREWORK_SALVO_COST,
        salvoCost: FIREWORK_SALVO_COST,
        balance: pState.balance,
        progress01: Math.min(1, Math.max(0, (rt - 6) / 27)),
      })
    } else {
      ui.setRideBar(null)
    }

    prevMat.copy(boatMat)
    prevBoatVis = shipVisible
  }

  step(0, 0, 0)

  const props: MldObstacle[] = [paddle, photo].map(({ x, z }) => ({
    kind: 'circle',
    x,
    z,
    r: 0.65,
    label: ID + '-prop',
  }))
  ctx.extra.push(...props)

  return {
    group,
    step,
    // 整个乘坐段接住 F（湖心窗内 = 合影，窗外航行 = 放祈愿荷灯）；landed 起立刻交还框架离座！
    busy: () => riding(),
    hud() {
      if (riding()) {
        if (rt >= 0 && inWindow(rt) && shot) return shotHud(shot, rt, crew.length)
        if (rt >= 6 && rt <= 33) {
          return {
            prompt: lanterns > 0 ? `F 放祈愿荷灯（已放 ${lanterns} 盏） · G 燃湖心礼花` : 'F 放祈愿荷灯 · G 燃湖心礼花 · C 换视角',
            act: '放灯',
          }
        }
        return rt < 6 ? { prompt: '步入画舫雅座 · 即将鸣钟启航', act: '放灯' } : { prompt: '画舫归泊 · 准备登岸赏画卷', act: '赏卷' }
      }
      if (nearPhoto()) return { prompt: '细赏灵湖游记画卷（可保存发圈）', act: '赏卷' }
      if (nearPaddle()) {
        const claimed = profile.state().lastPaddleDay !== null
        return { prompt: claimed ? '翻动金鳞锦鲤船桨' : '翻动锦鲤船桨 · 领今日好运券 (+2)', act: '翻桨' }
      }
      return null
    },
    interact() {
      if (riding()) {
        // 湖心合影窗内：优先拍照合影
        if (shot && inWindow(rt)) {
          const r = shot.press(rt)
          if (r === 'shot') {
            startShot()
            return true
          }
        }
        // 航行段其余时刻：亲手放下祈愿荷花河灯！
        if (rt >= 5.5 && rt <= 33.5 && clock - lastLanternT >= LANTERN_COOLDOWN_S) {
          lastLanternT = clock
          lanterns++
          fx.dropLantern(boatMat, lanterns % 2 === 0 ? 1 : -1)
          audio.playLanternDrop(lanterns)
          if (lanterns === 1) toasts.push('一盏祈愿荷灯落入灵湖，随波漾开金光')
          else if (lanterns === 5) toasts.push('五灯连波 · 满船福气引锦鲤同行')
        }
        return true
      }
      if (nearPhoto()) {
        openLastPostcardModal()
        return true
      }
      if (!nearPaddle()) return false
      swing = 2.4
      fx.burstPaddleSparkles(paddle.x, floorAt(paddle.x, paddle.z) + 1.25, paddle.z)
      const res = profile.claimDailyPaddle()
      audio.playPaddleFlip(res.claimed)
      if (res.claimed) {
        toasts.push(`木桨翻金鳞 · 每日祈福 +${res.reward} 券（余 ${res.balance} 券）· ${res.fortune}`)
      } else {
        toasts.push(`木桨翻身，桨底闪出一尾金鳞 · ${res.fortune}`)
      }
      return true
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      run.reset()
      fx.reset()
      audio.stepWaterBed(0, false)
      ui.setDock(null)
      ui.setRideBar(null)
      ui.openPostcard(null)
      ui.openCodex(null)
      swing = 0
      toasts.length = 0
      stage = 'idle'
      camMode = null
      shot = null
      anim = null
      flash = 0
      lanterns = 0
      salvos = 0
      lastResult = null
      forceDockUi = false
      verifyRtOverride = null
      step(0, 0, 0)
    },
    dispose() {
      for (const off of offKeys) off()
      if (verify) delete (globalThis as Record<string, unknown>).__mldCruise
      for (const prop of props) {
        const i = ctx.extra.indexOf(prop)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      audio.dispose()
      ui.dispose()
      boatRig.dispose()
      pierRig.dispose()
      fx.dispose()
      captureGeo.dispose()
      captureMat.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: ID, flow, mount }
export default mod
