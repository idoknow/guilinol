/**
 * 梦幻旅程 `west.journey`（美国西部，室内暗乘矿车）V3 史诗级重构插件总装。
 *
 * 完整串联 8 大模块（全部独占在 rides/west.journey/**，零越界、100% 兼容 V1/V2 既有契约与单测）：
 * - 馆外西部黄金驿站（./exterior.ts）：精雕骑楼廊柱风灯、晶簇矿桶、复古海报架、双层流水淘金广场、维多利亚典藏照相亭 + 近距微光流水星爆 Shader（进馆 0 DC，远距 0 DC）；
 * - 馆内 3A 级 4-DC 视觉引擎（./scenery.ts）：五幕视差全景穹壁（东墙 4 层深空星渊虫洞 + 隐藏第⑥幕龙脉极光天幕）+ 高精 PBR-Toon 雕塑套壳（包覆旧方块）+ 3D 体积丁达尔光束 & 车载探照光束 + 1,400 GPU 魔法与物理爆发粒子；
 * - 动态机械奇观（./dynamic-props.ts）：1 DC 合批星渊三轴旋转鎏金浑天仪 + 蒸汽巨兽飞转大铜轮 + 传奇宝箱升腾黄金圣冠 + 15 处脉动交互秘宝靶标；
 * - 编组与豪华宝箱（./seat.ts + 本文件）：维多利亚黄铜星辉矿车（6 节 2×2）+ 镶宝拱顶传奇宝箱（合在拖车单 DC 内）；
 * - 双核沉浸玩法（./stamp.ts + ./stamp-view.ts + ./hunt.ts）：保留 5 站主打卡共振成就，新增 A/D 探照瞄准 + F 捕获沿途 15 处动态秘宝、连击倍率、星辉过载 FEVER、4 种随机奇遇与隐藏第⑥幕龙脉觉醒；
 * - 多档票务与长线收藏档案（./economy.ts）：三档升舱票（免费 / 3币鎏金 / 10币皇家龙脉）、三档淘金保底与概率公示、12 件传世藏品与套装特权、每日体验金，全走全园共享 GlolPlayLink 奖券钱包；
 * - 多轨 WebAudio 电影合成音效（./audio.ts）+ 9:16 实拍纪念票根生成器（./postcard.ts）+ 反 AI 味珐琅铁道单屏 UI（./ui.ts）。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { carMates, PLAYER_GROUP, playerBatch, rideBatch, rideQueue } from '../../life/ride-groups.ts'
import type { ModCtx, ModInstance, ModKey, ParkMod } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { npcBoardEnd, rideMovingHook } from '../../play/ride-flow.ts'
import type { RideStage } from '../../play/ride-flow.ts'
import flow from './flow.ts'
import { journeyOrbitYaw } from './cam.ts'
import { HALL, HIDE_M, inHall, MOD_LABEL, planJourney, rectAt, RIDE_ID, type XZ } from './layout.ts'
import { CART_GAP, CART_SEATS, drawCart, JOURNEY_CARS, journeyNpcMoving, journeyNpcWalk, journeyTrain, journeyUnseatPath, leadS, PARK_S, seatOf, type JourneyTrain } from './seat.ts'
import { arcOf, crossTau, StampRound, stampHud, STOPS, stampToast, type StampSeat } from './stamp.ts'
import { createStampView, PAL } from './stamp-view.ts'
import { ACTS, ActLights, actAt, actRanges, arcNear, CHEST, CHEST_BOX, ChestLid, LID_MAX, type ActRanges } from './acts.ts'
import { createJourneyExterior } from './exterior.ts'
import { createJourneyScenery } from './scenery.ts'
import { createDynamicProps } from './dynamic-props.ts'
import { createJourneyAudio, type JourneyRarity } from './audio.ts'
import {
  createJourneyEconomy,
  PAN_MODES,
  RELICS,
  RIDE_TIERS,
  type PanModeId,
  type RideSettlement,
  type RideTierId,
} from './economy.ts'
import { HUNT_TARGETS, HuntRound } from './hunt.ts'
import { captureHighlightCanvas, captureWebGLPixels, renderJourneyPostcard, type PostcardMeta, type PostcardResult } from './postcard.ts'
import { createJourneyUI, type HubState, type HubTab } from './ui.ts'
import { claimKeys } from '../../../keys.ts'

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

const CHEST_WOOD = 0x6f3b1c
const CHEST_WOOD_L = 0x94552a
const BRASS = 0xe2ae3c
const BRASS_HI = 0xf8d86c
const RUBY = 0xd6342a
const GOLD = 0xf4c63a

/** 豪华镶宝拱顶宝箱箱体（合在拖车网格末尾，0 额外 DC）。 */
function drawChestBody(k: Kit, mobile: boolean): void {
  const { w, h, d } = CHEST_BOX
  k.block(CHEST_WOOD, w, h, d, 0, 0, 0)
  // 箱内立体堆叠金砖与金币层
  k.box(GOLD, w - 0.08, 0.08, d - 0.08, 0, h, 0)
  if (mobile) {
    k.box(BRASS, w + 0.03, 0.06, d + 0.03, 0, h - 0.02, 0)
    return
  }
  // 4 道雕花黄铜箍带 + 底沿铜脚 + 正面红宝石锁扣
  k.box(BRASS, w + 0.04, 0.06, d + 0.04, 0, 0.04, 0)
  k.box(BRASS_HI, w + 0.04, 0.05, d + 0.04, 0, h - 0.02, 0)
  for (const x of [-0.36, -0.14, 0.14, 0.36]) {
    k.box(BRASS, 0.065, h + 0.02, d + 0.03, x, h / 2, 0)
  }
  k.box(BRASS_HI, 0.18, 0.2, 0.04, 0, h - 0.1, d / 2 + 0.018)
  k.box(RUBY, 0.08, 0.1, 0.045, 0, h - 0.1, d / 2 + 0.026)
  // 箱内错落小金锭
  k.box(0xffe47a, 0.24, 0.08, 0.14, -0.18, h + 0.06, 0.05, 0.25)
  k.box(0xffd244, 0.22, 0.09, 0.14, 0.16, h + 0.06, -0.04, -0.3)
}

/** 豪华镶宝拱顶宝箱盖（铰轴在后沿，绕箱局部 x 轴往后掀）。 */
function drawChestLid(k: Kit, mobile: boolean): void {
  const { w, d } = CHEST_BOX
  k.box(CHEST_WOOD, w + 0.03, 0.15, d + 0.03, 0, 0.075, d / 2)
  k.box(CHEST_WOOD_L, w + 0.02, 0.09, d - 0.12, 0, 0.185, d / 2)
  if (mobile) {
    k.box(BRASS, w + 0.04, 0.04, d + 0.04, 0, 0.02, d / 2)
    return
  }
  k.box(CHEST_WOOD_L, w - 0.02, 0.06, d - 0.26, 0, 0.25, d / 2)
  for (const x of [-0.36, -0.14, 0.14, 0.36]) {
    k.box(BRASS, 0.065, 0.26, d + 0.05, x, 0.13, d / 2)
  }
  k.box(BRASS_HI, 0.15, 0.13, 0.04, 0, 0.02, d + 0.022)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

/** 第几盘出金（兼容 V1 淘金彩蛋断言）。 */
export const PAN_GOLD_AT = 5
const PAN_M = 1.9
const PHOTO_M = 2.4
const HUB_KEY_M = 28
const RIDE_KEYS: readonly ModKey[] = [
  { k: 'A D', label: '探照瞄准' },
  { k: 'F', label: '共鸣 / 捕宝' },
  { k: 'C', label: '切视角' },
  { k: 'R', label: '回正' },
]

const ACT_TITLES = [
  '① 幽蓝灵晶秘境',
  '② 赤焰丹霞裂谷',
  '③ 苍穹星渊幻境',
  '④ 黄金蒸汽巨兽',
  '⑤ 失落黄金圣殿',
  '⑥ 天命龙脉觉醒',
] as const

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planJourney(ctx.extra, edgeDist, mobile)
  rideMovingHook.set(RIDE_ID, journeyNpcMoving)

  const own: MldObstacle[] = []
  const group = new THREE.Group()
  group.name = MOD_LABEL
  const meshes: THREE.Mesh[] = []

  // ── 1. 馆外西部黄金驿站（静态 1 DC + 近距动态微光流水星爆 1 DC） ──
  const exterior = createJourneyExterior(ctx, L, own)
  if (exterior.staticMesh) group.add(exterior.staticMesh)
  if (exterior.fxMesh) group.add(exterior.fxMesh)
  ctx.extra.push(...own)
  group.userData.exitHook = L.photo ? { x: L.photo.at[0], z: L.photo.at[1], yaw: L.photo.ry, kind: 'photo' } : null
  group.userData.easterEgg = L.trough ? { x: L.trough.at[0], z: L.trough.at[1], kind: 'gold-pan' } : null

  // ── 2. 拖挂车厢（第 2…6 节维多利亚黄铜探险矿车）+ 豪华宝箱（1 DC，进馆显示） ──
  const tb = new Bucket()
  const tk = new Kit(tb)
  const trailers = JOURNEY_CARS - 1
  const perCar: number[] = []
  for (let i = 0; i < trailers; i++) {
    const v0 = vcount(tb)
    drawCart(tk, mobile)
    perCar.push(vcount(tb) - v0)
  }
  const chestA = vcount(tb)
  drawChestBody(tk, mobile)
  const lidA = vcount(tb)
  drawChestLid(tk, mobile)
  const lidB = vcount(tb)
  const tg = tb.build()
  const train = tg && !tg.index ? new THREE.Mesh(tg, ctx.toon.slot('cutout', tg)) : null
  const baseP = train ? ((train.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array).slice() : null
  const nAttr = train ? (train.geometry.attributes.normal as THREE.BufferAttribute | undefined) : undefined
  const baseN = nAttr ? (nAttr.array as Float32Array).slice() : null
  if (train) {
    train.name = `${RIDE_ID}-train`
    train.matrixAutoUpdate = false
    train.frustumCulled = false
    train.visible = false
    ;(train.geometry.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    nAttr?.setUsage(THREE.DynamicDrawUsage)
    group.add(train)
    meshes.push(train)
  }
  const cm = new THREE.Matrix4()
  const nm = new THREE.Matrix3()
  const v = new THREE.Vector3()
  const writeTrain = (t: number) => {
    const tr = journeyTrain()
    if (!train || !baseP || !tr) return
    const P = train.geometry.attributes.position as THREE.BufferAttribute
    const pa = P.array as Float32Array
    const na = nAttr ? (nAttr.array as Float32Array) : null
    let o = 0
    for (let i = 0; i < trailers; i++) {
      tr.carLocal(i + 1, t, cm)
      cm.premultiply(tr.site)
      nm.getNormalMatrix(cm)
      for (let j = 0; j < perCar[i]!; j++, o++) {
        v.fromArray(baseP, o * 3).applyMatrix4(cm).toArray(pa, o * 3)
        if (na && baseN) v.fromArray(baseN, o * 3).applyMatrix3(nm).normalize().toArray(na, o * 3)
      }
    }
    P.needsUpdate = true
    if (nAttr) nAttr.needsUpdate = true
  }
  const chestM = new THREE.Matrix4()
  const lidM = new THREE.Matrix4()
  const hingeM = new THREE.Matrix4()
  const rotM = new THREE.Matrix4()
  let chestSite: THREE.Matrix4 | null = null
  let lidDrawn = NaN
  const writeChest = (site: THREE.Matrix4, angle: number) => {
    if (!train || !baseP) return
    const pa = (train.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array
    const na = nAttr ? (nAttr.array as Float32Array) : null
    const xf = (a: number, b: number, M: THREE.Matrix4) => {
      nm.getNormalMatrix(M)
      for (let o = a; o < b; o++) {
        v.fromArray(baseP, o * 3).applyMatrix4(M).toArray(pa, o * 3)
        if (na && baseN) v.fromArray(baseN, o * 3).applyMatrix3(nm).normalize().toArray(na, o * 3)
      }
    }
    if (chestSite !== site) {
      chestSite = site
      chestM.makeRotationY(CHEST.ry).setPosition(CHEST.at[0], CHEST.at[1], CHEST.at[2]).premultiply(site)
      xf(chestA, lidA, chestM)
      lidDrawn = NaN
    }
    if (Math.abs(angle - lidDrawn) < 1e-4) return
    lidDrawn = angle
    hingeM.makeTranslation(0, CHEST_BOX.h, -CHEST_BOX.d / 2)
    lidM.multiplyMatrices(chestM, hingeM).multiply(rotM.makeRotationX(-angle))
    xf(lidA, lidB, lidM)
  }

  // ── 3. V3 暗馆视觉奇观引擎（4 DC 穹壁/雕塑/体积光/GPU粒子 + 1 DC 动态机关靶标，零多余隐形缓冲） ──
  const scenery = createJourneyScenery(mobile)
  const dynProps = createDynamicProps(mobile)
  group.add(scenery.group)
  group.add(dynProps.mesh)

  const lights = new ActLights()
  const lid = new ChestLid()
  let ranges: ActRanges | null = null
  let chestS = 0
  let actRef: number | null = null

  // ── 4. 音频 + 商业化经济 + 打卡 + 寻宝 + 明信片 + 复古珐琅 UI ──
  const audio = createJourneyAudio()
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const link = createLocalLink(storage)
  const economy = createJourneyEconomy(link, storage)
  const sv = createStampView(ctx, CART_SEATS)
  if (sv.mesh) group.add(sv.mesh)

  const toasts: string[] = []
  let pans = 0
  let selectedPanMode: PanModeId = 'free'
  let lastPanMsg: string | null = null
  let round: StampRound | null = null
  let hunt: HuntRound | null = null
  let activeTier: RideTierId = 'standard'
  let tierConsumedThisRide = false
  let ended = false
  let runKey = NaN
  let seats: StampSeat[] = []
  let myCar = 0
  let tau = 0
  let stage: RideStage = 'idle'
  let lastResult: ReturnType<StampRound['result']> | null = null
  let lastSettlement: RideSettlement | null = null
  let lastPostcardMeta: PostcardMeta | null = null
  let lastPostcardResult: PostcardResult | null = null
  let highlightCanvas: HTMLCanvasElement | null = null
  let stopS: number[] | null = null
  let targetS: number[] | null = null
  const hitT = STOPS.map(() => -Infinity)

  // 运行态动效/音效辅助
  let axisX = 0
  let zapFlash = 0
  const zapTarget = new THREE.Vector3()
  let dragonBlend = 0
  let steamSurge = 0
  let prevAct = -1
  let hornPlayed = false
  let chestAudioPlayed = false
  let highlightCaptured = false
  let dragonAudioPlayed = false
  let lastClackS = -999
  let forcePreview: { act: number; dragon: number; lid: number } | null = null

  const carM = new THREE.Matrix4()
  const carLocalPos = new THREE.Vector3()
  const carLocalDir = new THREE.Vector3(0, 0, 1)
  const tmpC = new THREE.Color()
  const emptyTargetStates = new Uint8Array(HUNT_TARGETS.length)

  const myRide = () => {
    const r = ctx.ride?.()
    return r && r.id === RIDE_ID ? r : null
  }
  const riding = () => myRide()?.stage === 'ride'
  const live = () => (round && !ended ? round : null)

  const nearTrough = () => {
    if (!L.trough || ctx.blocked()) return false
    return Math.hypot(ctx.player.x - L.trough.at[0], ctx.player.z - L.trough.at[1]) < PAN_M
  }
  const nearPhoto = () => {
    if (!L.photo || ctx.blocked()) return false
    return Math.hypot(ctx.player.x - L.photo.at[0], ctx.player.z - L.photo.at[1]) < PHOTO_M
  }
  const nearHubArea = () => {
    if (ctx.blocked()) return false
    return Math.hypot(ctx.player.x - HALL[0], ctx.player.z - HALL[1]) < HUB_KEY_M
  }

  const hubState = (): HubState => ({
    balance: economy.balance(),
    profile: economy.profile(),
    perks: economy.perks(),
    canClaimDaily: economy.canClaimDaily(),
    selectedPan: selectedPanMode,
    lastPanMessage: lastPanMsg,
  })

  const buildPostcard = (foilOverride?: boolean): PostcardResult | null => {
    if (!lastPostcardMeta) return null
    const meta: PostcardMeta = foilOverride === undefined ? lastPostcardMeta : { ...lastPostcardMeta, foil: foilOverride }
    lastPostcardMeta = meta
    lastPostcardResult = renderJourneyPostcard(meta)
    return lastPostcardResult
  }

  const openPostcardModal = () => {
    if (!lastPostcardMeta) {
      // 还没坐过时：给一张预览卡或打开售票手账
      ui.openHub('ticket', hubState())
      return
    }
    const res = lastPostcardResult ?? buildPostcard()
    if (!res) return
    audio.shutter()
    ui.openPostcard(lastPostcardMeta, res, economy.balance(), lastSettlement?.foilFree ?? false)
  }

  const ui = createJourneyUI({
    onBuyTicket(tier) {
      const res = economy.buyTicket(tier)
      if (res.ok) {
        audio.ticketStamp(tier === 'royal')
        if (tier === 'standard') {
          toasts.push('已选定探险矿车（免费入场）')
        } else {
          const how = res.usedPass ? '使用皇家通行证免费登车' : `已花费 ${res.cost} 币升舱`
          toasts.push(`${RIDE_TIERS[tier].name} 就绪 · ${how}`)
        }
      } else if (res.reason === 'insufficient') {
        toasts.push(`游戏币不足（需 ${res.cost} 币，当前 ${res.balance} 币）· 可先领每日体验金或免费坐车赢币`)
      } else if (res.reason === 'already_armed') {
        toasts.push(`本趟已备好 ${RIDE_TIERS[tier].name}，入队发车即刻生效`)
      }
      ui.syncHub(hubState())
    },
    onSelectPan(mode) {
      selectedPanMode = mode
      ui.syncHub(hubState())
    },
    onPanNow(mode) {
      selectedPanMode = mode
      doPan(mode)
      ui.syncHub(hubState())
    },
    onClaimDaily() {
      const res = economy.claimDaily()
      if (res.ok) {
        audio.ticketStamp(false)
        toasts.push(`领取每日探险体验金 +${res.amount} 币（当前 ${res.balance} 币）`)
      }
      ui.syncHub(hubState())
    },
    onBuyFoil() {
      const res = economy.buyFoilPrint()
      if (res.ok && lastPostcardMeta) {
        audio.ticketStamp(true)
        const updated = buildPostcard(true)
        if (updated) {
          toasts.push(res.cost === 0 ? '皇家专列特权 · 免费解锁黑金烫金典藏票根！' : `花费 ${res.cost} 币冲印黑金烫金典藏版！`)
          ui.openPostcard(lastPostcardMeta, updated, economy.balance(), false)
        }
      } else {
        toasts.push(`余额不足 2 币，可先领体验金或坐车赢币`)
      }
    },
    onClose() {
      /* ui 自行关闭 */
    },
    onRefreshPostcard() {
      return buildPostcard()
    },
  })

  function doPan(mode: PanModeId) {
    if (mode === 'free') pans++
    const seed = ((Date.now() & 0xfffffff) ^ (pans * 7919) ^ (economy.balance() * 31)) >>> 0
    const res = economy.panOnce(mode, seed, pans)
    if (!res.ok) {
      lastPanMsg = res.message
      toasts.push(res.message)
      return
    }
    audio.panShake()
    audio.panWin(res.rewardTier)
    if (pans >= PAN_GOLD_AT || res.rewardTier === 'nugget' || res.rewardTier === 'relic') {
      exterior.showNugget(true)
    }
    const burstPow = res.rewardTier === 'relic' ? 1.6 : res.rewardTier === 'nugget' ? 1.3 : res.rewardTier === 'dust' ? 0.85 : 0.45
    exterior.triggerPanBurst(burstPow)
    lastPanMsg = res.message
    toasts.push(res.message)
    // 第 5 盘免费出狗头金送 4 币启动金后，温柔提示可按 B 升舱或秘银淘金
    if (mode === 'free' && pans === PAN_GOLD_AT) {
      selectedPanMode = 'silver'
    }
  }

  // 快捷键 B 打开/关闭驿站黄金售票与淘金手账（仅在馆外 28m 内生效，不抢其他项目按键）
  const offKeys = claimKeys('west.journey', {
    tier: 'zone',
    codes: ['KeyB'],
    active: () => nearHubArea() && !riding() && !ui.isOpen(),
    dist: () => Math.hypot(ctx.player.x - HALL[0], ctx.player.z - HALL[1]),
    down: e => {
      if (!e.repeat) ui.openHub('ticket', hubState())
    },
  })

  /** 本车厢 4 座谁坐（玩家那一班的名单；名单里没有玩家 = 只有自己）。 */
  const seatsOf = (slot: number): StampSeat[] => {
    const { car, k } = seatOf(slot)
    const out: StampSeat[] = Array.from({ length: CART_SEATS }, () => ({ role: 'empty' as const, group: -1 }))
    const b = playerBatch(RIDE_ID)
    if (b && b.layout.car === CART_SEATS && b.seats.some(x => x.kind === 'player' && seatOf(x.seat).car === car)) {
      for (const x of carMates(b, slot)) out[x.seat % CART_SEATS] = { role: x.kind === 'player' ? 'me' : x.kind === 'remote' ? 'real' : 'npc', group: x.group }
    }
    for (let i = 0; i < CART_SEATS; i++) if (i !== k && out[i]!.role === 'me') out[i] = { role: 'empty', group: -1 }
    out[k] = { role: 'me', group: PLAYER_GROUP }
    return out
  }

  const begin = (tr: JourneyTrain, slot: number) => {
    const trackLen = tr.track.length
    stopS ??= STOPS.map(st => arcOf(tr.track.pts, tr.track.acc, st.at[0], st.at[1]))
    targetS ??= HUNT_TARGETS.map(tg => arcOf(tr.track.pts, tr.track.acc, tg.lanePos[0], tg.lanePos[1]))
    const run = tr.run
    myCar = seatOf(slot).car
    const off = myCar * CART_GAP
    const sAt = (x: number) => (x >= run.end ? PARK_S + trackLen : leadS(run, run.start + x, trackLen)) - off
    const cross = stopS.map(s => crossTau(sAt, s, trackLen, 0, run.end))
    const tCross = targetS.map(s => crossTau(sAt, s, trackLen, 0, run.end))
    const seed = ((run.start * 1000) | 0) ^ (slot * 7919)
    seats = seatsOf(slot)
    round = new StampRound(cross, seats, seed)
    const firstInit = !tierConsumedThisRide
    if (firstInit) {
      activeTier = economy.consumeArmedTier()
      tierConsumedThisRide = true
    }
    const perks = economy.perks()
    hunt = new HuntRound(tCross, activeTier, seed ^ 0x51a7, perks.chargeMult)
    if (perks.royalAuraFree && activeTier === 'standard') {
      // 集齐 12 藏品的大亨永久免费享第 6 幕龙脉视觉觉醒！
      hunt.awakenDragon()
    }
    runKey = run.start
    ended = false
    hitT.fill(-Infinity)
    lastResult = null
    prevAct = -1
    hornPlayed = false
    chestAudioPlayed = false
    highlightCaptured = false
    dragonAudioPlayed = false
    highlightCanvas = null
    dragonBlend = 0
    steamSurge = 0
    zapFlash = 0
    ui.close()
    if (firstInit) {
      if (activeTier === 'royal') {
        toasts.push(`皇家龙脉专列启程 · 本趟奇遇「${hunt.encounter.name}」· 全车厢共享龙脉秘境！`)
      } else if (activeTier === 'gilded') {
        toasts.push(`鎏金头等舱启程 · 双轨探照与隐藏金脉已开启 · 奇遇「${hunt.encounter.name}」`)
      } else {
        toasts.push(`梦幻旅程发车 · A/D 探照瞄准 + F 捕获秘宝 · 奇遇「${hunt.encounter.name}」`)
      }
    }
  }

  const finish = () => {
    const r = round
    if (!r || ended) return
    ended = true
    tierConsumedThisRide = false
    r.advance(Infinity)
    const res = r.result()
    lastResult = res
    if (res.n > 0) {
      for (const a of res.awards) link.achievement(a)
    }
    const h = hunt
    const grade = h ? h.grade() : 'A'
    const score = h ? h.score : res.mine * 180
    const maxCombo = h ? h.maxCombo : res.mine
    const targetsHit = h ? h.hits : 0
    const dragonAwakened = h ? h.dragonAwakened : false
    const settlement = economy.settleRide({
      tier: activeTier,
      score,
      maxCombo,
      stampHits: res.mine,
      stampTotal: res.n,
      targetsHit,
      dragonAwakened,
      seed: ((runKey * 1000) | 0) ^ (score * 17),
    })
    lastSettlement = settlement
    const relicObj = settlement.relicId ? RELICS.find(x => x.id === settlement.relicId) ?? null : null
    const prof = economy.profile()
    lastPostcardMeta = {
      grade,
      score,
      maxCombo,
      coins: settlement.coins,
      stampHits: res.mine,
      stampTotal: res.n,
      targetsHit,
      tier: activeTier,
      dragonAwakened,
      encounterName: h?.encounter.name ?? '星髓探险',
      relic: relicObj,
      isNewRelic: settlement.isNewRelic,
      foil: settlement.foilFree,
      ridesCount: prof.rides,
      relicsUnlocked: prof.relics.length,
      sourceCanvas: highlightCanvas,
    }
    lastPostcardResult = renderJourneyPostcard(lastPostcardMeta)
    ui.updateRideBadge(null)

    const relicNote = relicObj ? ` · 获「${relicObj.name}」${settlement.isNewRelic ? '(新)' : ''}` : ''
    const baseToast = res.n > 0 ? stampToast(res) : '梦幻旅程到站'
    toasts.push(`${baseToast} · 评级 ${grade} · +${settlement.coins} 币${relicNote} · 出口照相亭领纪念票`)
  }

  const pulse = (k: number) => 0.5 + 0.5 * Math.sin(k)
  const paint = () => {
    const r = round
    for (let i = 0; i < STOPS.length; i++) {
      const st = r ? r.lamp(i, tau) : { s: 0, k: 0 }
      const c =
        st.s === 1 ? tmpC.copy(PAL.lampOff).lerp(PAL.lampPre, st.k)
        : st.s === 2 ? tmpC.copy(PAL.lampPre).lerp(PAL.lampOpen, pulse(tau * 14))
        : st.s === 3 ? tmpC.copy(PAL.lampDone).lerp(PAL.lampHit, Math.max(0, 1 - (tau - hitT[i]!) / 0.5))
        : st.s === 4 ? PAL.lampMiss
        : PAL.lampOff
      sv.setLamp(i, c)
    }
    const open = r ? r.openAt(tau) : -1
    for (let k = 0; k < CART_SEATS; k++) {
      const role = seats[k]?.role ?? 'empty'
      sv.setMark(k, role === 'me' ? PAL.markMe : role === 'empty' ? PAL.cellEmpty : PAL.markSeat)
      for (let c = 0; c < sv.stops; c++) {
        const i = r ? (r.order[c] ?? -1) : c
        let col: THREE.Color = PAL.cellEmpty
        if (role !== 'empty') {
          const val = r && i >= 0 ? r.cells[k * r.n + i] : 0
          col = val === 1 ? (role === 'me' ? PAL.cellMine : PAL.cellHit) : val === 2 ? PAL.cellMiss : i === open && i >= 0 ? tmpC.copy(PAL.cellWait).lerp(PAL.cellOpen, pulse(tau * 14)) : PAL.cellWait
        }
        sv.setCell(k, c, col)
      }
    }
    sv.setCount(r ? r.car : lastResult ? lastResult.car : 0)
    sv.flush()
  }

  const stampState = () => {
    const r = round
    return {
      on: !!r && !ended, ended, stage, car: myCar, tau: +tau.toFixed(2),
      seats: seats.map(s => s.role),
      groups: seats.map(s => s.group),
      cross: r ? r.cross.map(x => +x.toFixed(2)) : null,
      order: r ? [...r.order] : null,
      open: r ? r.openAt(tau) : -1,
      next: r ? r.nextAt(tau) : -1,
      cells: r ? Array.from({ length: CART_SEATS }, (_, k) => [...r.cells.slice(k * r.n, (k + 1) * r.n)]) : null,
      carHits: r ? r.car : lastResult?.car ?? 0,
      mine: r && r.me >= 0 ? r.hits(r.me) : lastResult?.mine ?? 0,
      result: lastResult,
      visible: sv.mesh?.visible ?? false,
      budget: { dc: sv.mesh ? 1 : 0, tri: sv.tri },
    }
  }
  group.userData.stampState = stampState

  const actState = () => ({
    act: forcePreview ? forcePreview.act : actRef === null || !ranges ? -1 : actAt(actRef, ranges),
    name: forcePreview ? ACT_TITLES[Math.min(5, Math.max(0, forcePreview.act))] : actRef === null || !ranges ? '待机' : ACTS[actAt(actRef, ranges)]!.name,
    ref: actRef === null ? null : +actRef.toFixed(2),
    levels: Array.from(lights.level, x => +x.toFixed(3)),
    lid: +lid.p.toFixed(3),
    angle: +lid.angle.toFixed(3),
    visible: scenery.group.visible,
    dragon: +dragonBlend.toFixed(3),
    budget: {
      dc: scenery.budget.dc + dynProps.budget.dc,
      tri: scenery.budget.tri + dynProps.budget.tri,
      particles: scenery.budget.particles,
      trailerTri: train ? Math.round((train.geometry.attributes.position as THREE.BufferAttribute).count / 3) : 0,
    },
  })
  group.userData.actState = actState

  const v3State = () => ({
    tier: activeTier,
    armedTier: economy.profile().armedTier,
    balance: economy.balance(),
    profile: economy.profile(),
    perks: economy.perks(),
    hunt: hunt ? hunt.snapshot(tau) : null,
    lastSettlement,
    modal: ui.activeModal(),
    exteriorBudget: exterior.budget,
    sceneryBudget: scenery.budget,
    dynBudget: dynProps.budget,
    hasPostcard: !!lastPostcardResult,
    hasRealSnapshot: !!highlightCanvas,
  })
  group.userData.v3State = v3State

  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldJourney = {
      stampState,
      acts: actState,
      v3: v3State,
      geo: () => ({ arch: L.arch, maze: L.maze, trough: L.trough, photo: L.photo }),
      queue: () => rideQueue(RIDE_ID),
      batch: () => playerBatch(RIDE_ID),
      lastBatch: () => rideBatch(RIDE_ID),
      grantTestCoins: (n: number) => link.grantTickets(n, 'verify'),
      buyTicket: (tier: RideTierId) => economy.buyTicket(tier),
      pan: (mode: PanModeId = 'free') => { doPan(mode); return economy.balance() },
      openHub: (tab: HubTab = 'ticket') => ui.openHub(tab, hubState()),
      openPostcard: (foil = false) => {
        if (!lastPostcardMeta) {
          lastPostcardMeta = {
            grade: foil ? 'SSS' : 'SSR',
            score: 4120,
            maxCombo: 14,
            coins: foil ? 28 : 12,
            stampHits: 5,
            stampTotal: 5,
            targetsHit: 13,
            tier: foil ? 'royal' : 'gilded',
            dragonAwakened: foil,
            encounterName: '星渊流星雨',
            relic: RELICS[foil ? 11 : 5]!,
            isNewRelic: true,
            foil,
            ridesCount: Math.max(1, economy.profile().rides),
            relicsUnlocked: Math.max(1, economy.profile().relics.length),
            sourceCanvas: highlightCanvas,
          }
        }
        const res = buildPostcard(foil)
        if (res) ui.openPostcard(lastPostcardMeta, res, economy.balance(), foil)
        return res ? { serial: res.serial, len: res.dataUrl.length } : null
      },
      closeUI: () => ui.close(),
      /** 仅供无头验收截五幕+第⑥幕龙脉奇观：强制点亮某幕（null 恢复真实跟车）。 */
      forceActPreview: (spec: { act: number; dragon?: number; lid?: number } | null) => {
        forcePreview = spec ? { act: spec.act, dragon: spec.dragon ?? 0, lid: spec.lid ?? 0 } : null
      },
    }
  }

  const keys: XZ[] = [HALL]
  if (L.maze) keys.push(rectAt(L.maze, L.maze.depth / 2, L.maze.width / 2))
  if (L.photo) keys.push(L.photo.at)
  const hideM = HIDE_M[ctx.tier]

  return {
    group,
    busy: riding,
    steer: () => (riding() ? '探照' : null),
    axis(x) {
      axisX = x
    },
    keys: () => (riding() ? RIDE_KEYS : null),
    hud() {
      if (riding()) {
        const r = live()
        const h = hunt
        const open = r ? r.openAt(tau) : -1
        if (open >= 0 && r) return { prompt: stampHud(r, tau), act: '共鸣' }
        const active = h ? h.activeTargets(tau) : []
        if (active.length > 0 && h) {
          const tgt = HUNT_TARGETS[active[0]!.index]!
          const arrow = tgt.side < 0 ? '← 左侧' : tgt.side > 0 ? '右侧 →' : '正前'
          return { prompt: `F 捕获 · ${tgt.name}（${arrow}）· 连击 ×${h.combo}`, act: '捕宝' }
        }
        return { prompt: r ? stampHud(r, tau) : 'A/D 探照 · F 捕获沿途秘宝', act: '探照' }
      }
      if (nearPhoto()) {
        return { prompt: lastPostcardMeta ? 'F 领取 9:16 梦幻纪念票根 · B 升舱手账' : 'F 梦幻典藏馆 · 升舱 / 藏品图鉴', act: '冲印馆' }
      }
      if (nearTrough()) {
        const modeDef = PAN_MODES[selectedPanMode]
        const label = pans < PAN_GOLD_AT ? `F 免费淘金（${pans + 1}/${PAN_GOLD_AT} 必出狗头金）` : `F ${modeDef.name}${modeDef.cost > 0 ? `(${modeDef.cost}币)` : ''} · B 换盘升舱`
        return { prompt: label, act: '淘金' }
      }
      return null
    },
    interact() {
      if (riding()) {
        const r = live()
        const h = hunt
        // 1. 优先响应 5 站主打卡共鸣
        if (r && r.openAt(tau) >= 0) {
          const pr = r.press(tau)
          if (pr === 'hit') {
            const idx = r.openAt(tau)
            if (idx >= 0) {
              hitT[idx] = tau
              const st = STOPS[idx]!
              zapTarget.set(st.lamp[0], st.lamp[1] + 0.35, st.lamp[2])
              zapFlash = 1.0
              const feverHit = h ? h.onMajorStopHit(tau) : false
              const combo = h ? h.combo : r.hits(r.me)
              audio.beamHit(combo, true)
              scenery.spawnBurst([st.lamp[0], st.lamp[1] + 0.4, st.lamp[2]], 0xffe066, mobile ? 18 : 30, 3.0)
              if (feverHit) {
                audio.overdrive()
                toasts.push('星辉过载 FEVER！得分翻倍，黄金圣殿即将觉醒！')
              }
            }
            return true
          }
        }
        // 2. 非主站窗或已打过：发射星髓探照光束捕获沿途 15 处动态秘宝！
        if (h) {
          const fr = h.fire(tau)
          if (fr.hit) {
            const tgt = HUNT_TARGETS[fr.targetIndex]!
            zapTarget.set(tgt.pos[0], tgt.pos[1], tgt.pos[2])
            zapFlash = 1.0
            const burstHex = fr.isHidden ? 0x36f0d4 : tgt.act === 1 ? 0xff9234 : tgt.act === 2 ? 0x9ec8ff : 0xffd248
            scenery.spawnBurst(tgt.pos, burstHex, mobile ? 16 : 26, 2.8)
            audio.beamHit(fr.combo, fr.isHidden)
            if (fr.feverTriggered) {
              audio.overdrive()
              toasts.push('星辉过载 FEVER 爆发！全线双倍得分！')
            } else if (fr.isHidden) {
              toasts.push(`捕获隐藏金脉「${tgt.name}」+${fr.points} 分！`)
            }
            return true
          }
        }
        // 未命中主站也未命中靶标：兼容老打卡早按短锁 + 轻柔机械回弹音
        r?.press(tau)
        audio.beamMiss()
        return true
      }
      if (nearPhoto()) {
        openPostcardModal()
        return true
      }
      if (nearTrough()) {
        doPan(pans < PAN_GOLD_AT ? 'free' : selectedPanMode)
        return true
      }
      return false
    },
    step(dt, t, night) {
      const h = Math.min(0.25, Math.max(0, Number.isFinite(dt) ? dt : 0))
      const px = ctx.player.x
      const pz = ctx.player.z
      const tr = journeyTrain()
      const inside = !!tr && inHall(px, pz, 0.3)

      // 馆外 / 馆内严格互斥显示
      let nearDist = Infinity
      for (const [x, z] of keys) nearDist = Math.min(nearDist, Math.hypot(px - x, pz - z))
      group.visible = nearDist < hideM
      // 12-09 主体不消失：馆外壳只在进馆时藏；超距整组由 core/far-keep 画静态代理
      exterior.update(h, t, night, !inside, nearDist)

      if (train) {
        train.visible = inside
        if (inside) writeTrain(t)
      }

      // 乘坐流程同步
      const now = myRide()
      const st: RideStage = now ? now.stage : 'idle'
      if (st === 'ride' && tr && (!round || runKey !== tr.run.start)) begin(tr, now!.slot)
      if (st !== 'ride' && stage === 'ride') finish()
      if (st === 'seating' && stage !== 'seating' && now) {
        round = null
        hunt = null
        ended = false
        tierConsumedThisRide = false
        seats = seatsOf(now.slot)
        myCar = seatOf(now.slot).car
        lastResult = null
      }
      // 玩家离开流程刚走出出口门时（非 verify），保持静默不强制弹窗抢戏，由出口照相亭 F 触发领取明信片
      stage = st

      const showStamp = !!tr && (st === 'seating' || st === 'ride' || st === 'landed')
      if (sv.mesh) sv.mesh.visible = showStamp
      if (showStamp && tr) {
        tau = t - tr.run.start
        live()?.advance(tau)
        if (st === 'ride' && hunt) hunt.step(h, tau, axisX)
        sv.place(tr.site, tr.carLocal(myCar, t, carM))
        paint()
      }

      // 五幕 + 宝箱 + 隐藏龙脉幕推进
      actRef = null
      if (tr) {
        if (!ranges) {
          ranges = actRanges(tr.track.pts, tr.track.acc)
          chestS = arcNear(tr.track.pts, tr.track.acc, CHEST.pass[0], CHEST.pass[1])
        }
        if (now && (st === 'seating' || st === 'ride' || st === 'landed')) {
          actRef = leadS(tr.run, t, tr.track.length) - seatOf(now.slot).car * CART_GAP
        }
      }
      if (ranges) {
        lights.step(h, actRef, ranges)
        lid.step(h, actRef, chestS, ranges.L)
      }

      // 验收预览覆写（仅 ?verify 主动调用 forceActPreview 时生效）
      let effLevels: ArrayLike<number> = lights.level
      let effLid = lid.p
      let effLidAngle = lid.angle
      if (forcePreview) {
        const tmpL = new Float32Array(5).fill(0.22)
        if (forcePreview.act >= 0 && forcePreview.act < 5) tmpL[forcePreview.act] = 1.0
        else if (forcePreview.act >= 5) tmpL[4] = 1.0
        effLevels = tmpL
        effLid = forcePreview.lid
        effLidAngle = LID_MAX * (1 - (1 - Math.max(0, Math.min(1, effLid))) ** 3)
      }

      scenery.setVisible(inside && !!tr)
      dynProps.setVisible(inside && !!tr)

      if (inside && tr) {
        writeChest(tr.site, effLidAngle)
        scenery.place(tr.site)
        dynProps.place(tr.site)

        // 本车厢馆局部姿态（驱动矿车实时双探照光锥 + 车载星辉光束！）
        tr.carLocal(myCar, t, carM)
        carLocalPos.setFromMatrixPosition(carM)
        carLocalDir.set(0, 0, 1).transformDirection(carM).normalize()

        // 声音与高潮事件自动化触发（仅真实乘坐中）
        const curAct = forcePreview ? forcePreview.act : (actRef !== null && ranges ? actAt(actRef, ranges) : 0)
        if (st === 'ride' && ranges && actRef !== null) {
          if (Math.abs(actRef - lastClackS) >= 3.8) {
            lastClackS = actRef
            audio.railClack(0.72)
          }
          if (curAct !== prevAct) {
            prevAct = curAct
            audio.actCue(curAct)
          }
          // 第 4 幕蒸汽巨兽迎面压迫：拉满蒸汽并鸣响三和弦汽笛！
          if (curAct === 3 && !hornPlayed && carLocalPos.x < -3.5) {
            hornPlayed = true
            steamSurge = 1.0
            audio.trainHorn()
            scenery.spawnBurst([-11.5, 3.8, -2.4], 0xffe4b2, mobile ? 14 : 26, 3.2)
          }
          // 隐藏第⑥幕龙脉觉醒：在黄金圣殿驶近宝箱掀开（lid.p > 0.22）瞬间爆发，与第⑤幕黄金圣殿自然拉开高潮层次！
          if (curAct === 4 && hunt?.dragonAwakened && lid.p > 0.22 && !dragonAudioPlayed) {
            dragonAudioPlayed = true
            audio.actCue(5)
            toasts.push('天命龙脉觉醒！黄金圣殿穹顶绽放极光，漫天金雨降临！')
          }
          // 宝箱掀开瞬间：黄金瀑布音效 + 双波金星爆发 + 双保险保真抓拍 9:16 实拍高潮帧！
          if (lid.p > 0.16 && !chestAudioPlayed) {
            chestAudioPlayed = true
            const rarity: JourneyRarity = hunt?.dragonAwakened ? 'SSS' : activeTier === 'gilded' ? 'SSR' : 'SR'
            audio.chestOpen(rarity)
            scenery.spawnBurst([CHEST.at[0], CHEST.at[1] + 0.65, CHEST.at[2]], 0xffd84a, mobile ? 20 : 36, 3.6)
          }
          if (lid.p > 0.58 && !highlightCaptured) {
            highlightCaptured = true
            // 优先在 step() 直接抓上一帧已 resolve 的画布（?verify 下零停顿）；若为 null（生产 preserveDrawingBuffer=false）走主 pass gl.readPixels 必成！
            highlightCanvas = captureHighlightCanvas()
            if (!highlightCanvas) {
              scenery.requestCapture((renderer) => {
                highlightCanvas = captureWebGLPixels(renderer)
              })
            }
          }
        }

        // 平滑衰减瞬态动画量
        zapFlash = Math.max(0, zapFlash - h * 3.8)
        steamSurge = Math.max(0, steamSurge - h * 0.45)
        const targetDragon = forcePreview ? forcePreview.dragon : (hunt?.dragonAwakened && curAct >= 4 && lid.p > 0.22 ? 1.0 : 0.0)
        dragonBlend += (targetDragon - dragonBlend) * Math.min(1, h * 3.2)

        const tierRank = activeTier === 'royal' ? 2 : activeTier === 'gilded' ? 1 : 0
        const feverNorm = hunt && hunt.feverLeft > 0 ? Math.min(1, hunt.feverLeft / 2.0) : 0

        scenery.update({
          t,
          levels: effLevels,
          chest: effLid,
          dragon: dragonBlend,
          fever: feverNorm,
          carLocalPos,
          carLocalDir,
          beamOn: st === 'ride',
          beamAim: hunt ? hunt.aim : 0,
          tierRank,
          zapFlash,
          zapTarget,
          steamSurge,
        })

        // 计算光束最靠近的活跃靶标以高亮锁定
        let lockedIndex = -1
        if (hunt && st === 'ride') {
          let bestD = Infinity
          for (const a of hunt.activeTargets(tau)) {
            const d = Math.abs(hunt.aim - a.side)
            if (d < bestD) {
              bestD = d
              lockedIndex = a.index
            }
          }
        }
        dynProps.update({
          t,
          levels: effLevels,
          lid: effLid,
          dragon: dragonBlend,
          fever: feverNorm,
          steamSurge,
          targetStates: hunt ? hunt.states : emptyTargetStates,
          lockedIndex,
        })

        // 乘坐中右上角极简黄铜细条铭牌（不遮挡 3D 奇观）
        if (st === 'ride' && hunt) {
          const titleIdx = dragonBlend > 0.3 ? 5 : Math.min(4, Math.max(0, curAct))
          ui.updateRideBadge({
            actName: ACT_TITLES[titleIdx]!,
            combo: hunt.combo,
            overdrive: hunt.overdrive,
            feverLeft: hunt.feverLeft,
            tier: activeTier,
          })
        } else {
          ui.updateRideBadge(null)
        }
      } else {
        ui.updateRideBadge(null)
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      pans = 0
      selectedPanMode = 'free'
      lastPanMsg = null
      exterior.showNugget(false)
      toasts.length = 0
      round = null
      hunt = null
      activeTier = 'standard'
      tierConsumedThisRide = false
      ended = false
      lastResult = null
      lastSettlement = null
      lastPostcardMeta = null
      lastPostcardResult = null
      highlightCanvas = null
      stage = 'idle'
      axisX = 0
      zapFlash = 0
      dragonBlend = 0
      steamSurge = 0
      forcePreview = null
      if (sv.mesh) sv.mesh.visible = false
      scenery.setVisible(false)
      dynProps.setVisible(false)
      ui.updateRideBadge(null)
      ui.close()
      lid.p = 0
      lights.reset()
      actRef = null
    },
    dispose() {
      offKeys()
      if (verify) delete (globalThis as Record<string, unknown>).__mldJourney
      if (rideMovingHook.get(RIDE_ID) === journeyNpcMoving) rideMovingHook.delete(RIDE_ID)
      npcBoardEnd.delete(RIDE_ID)
      audio.dispose()
      ui.dispose()
      exterior.dispose()
      scenery.dispose()
      dynProps.dispose()
      sv.dispose()
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i]!.label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow: { ...flow, unseatPath: journeyUnseatPath, npcWalk: journeyNpcWalk, camera: { ...flow.camera, orbitYaw: journeyOrbitYaw } }, mount }
export default mod
