/**
 * 福满云天 `mantuoluo.fuman`（曼佗罗园）—— 电影级祈福圣殿、三幕互动放灯与御赐签卡插件。
 *
 * - 视觉：6 层精装（雕梁画栋 + 飞檐宫灯 + 背墙青绿金箔动态照壁 + 反马赛克织锦地毯 +
 *   中庭悬空鎏金浑天云莲仪 + 孔明祈福天灯群 + 丁达尔光柱云海流雾 + GPU 金尘粒子）。
 * - 乘坐内三幕交互（busy / steer / axis / keys / interact）：
 *   首层 6 拍「采福共振」+ A/D 驭风引灯 → 右梯登云 → 二楼观澜平座「击云钟 · 放天灯」高潮 → 归藏领签。
 * - 出口御赐祈福印案（exitHook.kind = 'photo'）：
 *   实体龙印盖印 + 1080×1440 竖版烫金签卡一键存图 + 三档天灯供奉 / 续签再拓 / 万福天灯夜盛典 + 12 瑞兽百福图鉴。
 */
import * as THREE from 'three'
import { walkable } from '../../../collision.ts'
import { MLD_SITES } from '../../../contract.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import type { ModCtx, ModHud, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { createFumanAudio } from './audio.ts'
import flow from './flow.ts'
import { createFumanPanel, type FumanModalState, type FumanTab } from './panel.ts'
import { downloadBlessingPoster, type PosterInput } from './poster.ts'
import {
  FESTIVAL_COST,
  FESTIVAL_DURATION_S,
  FUMAN_BELL_START,
  FUMAN_SEALS,
  LANTERN_OFFERINGS,
  PITY_EPIC,
  PITY_LEGEND,
  RESEAL_COST,
  armLanternOffering,
  buyFestival,
  buyReseal,
  createFumanRound,
  createFumanStore,
  drawSeal,
  mulberry32,
  todayKey,
  touchDailyStreak,
  unlockedMilestones,
  type DrawSealResult,
  type FumanRound,
  type LanternTierId,
} from './rules.ts'
import { createFumanScene, type FumanSpot } from './scene.ts'
import { FUMAN_DURATION, fumanPhaseAt, tourSeat, type FumanChapter } from './seat.ts'

const ID = 'mantuoluo.fuman'
const SITE = MLD_SITES.fumanyuntian
const ARCH_AT = { x: -120.58, z: -109.48 }
const HIDE_M = { desktop: 75, mobile: 45 } as const
const DESK_REACH_M = 2.35
const SEAL_HOLD_S = 6

const CHAPTER_LABELS: Readonly<Record<FumanChapter, string>> = {
  atrium: '一幕 · 圣殿采福',
  ascend: '二幕 · 登云踏阶',
  terrace: '三幕 · 云天放灯',
  descend: '四幕 · 归藏收印',
  return: '四幕 · 归藏收印',
}

const RIDE_KEYS: readonly ModKey[] = [
  { k: 'F', label: '采福 / 击钟放灯' },
  { k: 'A D', label: '驭风引灯' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

/** 园路边的陈设面向来客：同时校验占地圆与伸手按 F 的落脚点。 */
function verge(ctx: ModCtx, x: number, z: number, outside: (x: number, z: number) => boolean): FumanSpot | null {
  const edge = pathEdgeDist(ctx.paths ?? getPathQuery())
  for (let r = 1.8; r <= 8; r += 0.45) {
    for (let i = 0; i < 32; i++) {
      const yaw = (i * Math.PI) / 16
      const dx = Math.sin(yaw)
      const dz = Math.cos(yaw)
      const px = x - r * dx
      const pz = z - r * dz
      if (
        outside(px, pz) &&
        edge(px, pz) >= 0.72 &&
        edge(px, pz) < 2 &&
        walkable(px, pz, 0.8, ctx.extra) &&
        walkable(px + dx * 1.25, pz + dz * 1.25, 0.4, ctx.extra)
      ) {
        return { x: px, z: pz, yaw }
      }
    }
  }
  return null
}

function tierIndex(t: LanternTierId): 0 | 1 | 2 {
  return t === 'dragon' ? 2 : t === 'gilded' ? 1 : 0
}

function mount(ctx: ModCtx): ModInstance {
  const [ex, ez] = flow.exit!
  const desk = verge(ctx, ex, ez, (x, z) => x > ex + 0.5 && z > ez)
  const screen = verge(ctx, ARCH_AT.x, ARCH_AT.z, () => true)
  const spots: FumanSpot[] = [desk, screen].filter((p): p is FumanSpot => p !== null)

  const scene = createFumanScene(ctx, { desk, screen })
  const group = scene.group
  group.userData.exitHook = desk ? { ...desk, kind: 'photo' } : null
  group.userData.budget = scene.budget

  const storage = browserStampStorage()
  const link = createLocalLink(storage)
  const store = createFumanStore(storage)
  const audio = createFumanAudio()

  // 确定性种子随局递增，不污染 全局随机数
  let drawSeq = 0x66_75_6d ^ (store.get().serial * 2654435761)
  const nextRng = () => mulberry32((drawSeq = (drawSeq + 0x9e3779b9) >>> 0))

  const toasts: ModToast[] = []
  let streakTouched = false
  let lastNight = 0
  let sealSeconds = 0
  let festivalLeftS = 0

  // ── 乘坐内回合态 ──
  let inRide = false
  let rideT = 0
  let steerX = 0
  let activeTier: LanternTierId = 'plain'
  let round: FumanRound | null = null
  let lastRoundScore = 0
  let lastRoundCombo = 0
  let pendingFreeSeal: { tier: LanternTierId; score: number; maxCombo: number; comboBonus: number } | null = null

  // ── 出口御赐签卡弹板态 ──
  let modalOpen = false
  let modalTab: FumanTab = 'slip'
  let currentPoster: PosterInput | null = null
  let modalNotice: string | null = null

  const touchStreakOnce = () => {
    if (streakTouched) return
    streakTouched = true
    const res = touchDailyStreak(store.get(), todayKey())
    if (res.isNewDay) {
      store.save(res.profile)
      if (res.milestoneText) toasts.push(res.milestoneText)
    }
  }

  const distToHall = () => Math.hypot(ctx.player.x - SITE.x, ctx.player.z - SITE.z)
  const riding = () => {
    const r = ctx.ride?.()
    return Boolean(r && r.id === ID && r.stage === 'ride')
  }
  const nearDesk = () => Boolean(desk && !ctx.blocked() && !riding() && Math.hypot(ctx.player.x - desk.x, ctx.player.z - desk.z) < DESK_REACH_M)

  const makePoster = (res: DrawSealResult, score: number, combo: number): PosterInput => {
    const prof = res.profile
    const ms = unlockedMilestones(prof)
    return {
      sealName: res.seal.name,
      rarity: res.seal.rarity,
      rarityLabel: res.seal.rarityLabel,
      sealChar: res.seal.sealChar,
      motif: res.seal.motif,
      poem: res.seal.poem,
      serial: res.serial,
      score,
      combo,
      totalLanterns: prof.totalLanterns,
      night: lastNight >= 0.4,
      streakDays: Math.max(1, prof.streakDays),
      albumCount: ms.albumCount,
      albumTotal: FUMAN_SEALS.length,
    }
  }

  const syncModal = () => {
    if (!modalOpen) {
      panel.setModal(null)
      return
    }
    const prof = store.get()
    const ms = unlockedMilestones(prof)
    const state: FumanModalState = {
      open: true,
      tab: modalTab,
      poster: currentPoster,
      balance: link.balance(),
      armedTier: prof.armedTier,
      freeVouchers: prof.freeGildedVouchers,
      pityEpic: prof.pityEpic,
      pityEpicMax: PITY_EPIC,
      pityLegend: prof.pityLegend,
      pityLegendMax: PITY_LEGEND,
      festivalLeftS: Math.ceil(festivalLeftS),
      streakDays: Math.max(1, prof.streakDays),
      seals: FUMAN_SEALS.map(s => ({
        id: s.id,
        code: s.code,
        name: s.name,
        sealChar: s.sealChar,
        rarity: s.rarity,
        rarityLabel: s.rarityLabel,
        count: prof.seals[s.id] ?? 0,
        accentHex: s.accentHex,
      })),
      milestones: ms,
      notice: modalNotice,
    }
    panel.setModal(state)
  }

  const applyDrawRewards = (res: DrawSealResult) => {
    store.save(res.profile)
    if (res.bonusTickets > 0) link.grantTickets(res.bonusTickets, 'merryland.fuman.crit')
    for (const ach of res.achievements) link.achievement(ach)
  }

  const panel = createFumanPanel({
    onClose() {
      modalOpen = false
      modalNotice = null
      panel.setModal(null)
    },
    onTab(tab) {
      modalTab = tab
      modalNotice = null
      syncModal()
    },
    onDownloadPoster() {
      if (!currentPoster) return
      const ok = downloadBlessingPoster(currentPoster)
      if (ok) {
        audio.coinUpgrade(0)
        modalNotice = `1080×1440 烫金签卡已保存（第 ${currentPoster.serial} 盏）`
      } else {
        modalNotice = '当前环境不支持导出签图'
      }
      syncModal()
    },
    onReseal() {
      const res = buyReseal(store, link, {
        night: lastNight >= 0.4,
        rng: nextRng(),
        comboBonus: Math.min(1, lastRoundCombo / 6),
      })
      if (!res.ok || !res.result) {
        modalNotice = `奖券不足 · 续签需 ${RESEAL_COST} 券（当前 ${res.balance} 券）`
        audio.miss(0)
        syncModal()
        return
      }
      const d = res.result
      audio.sealStamp(d.seal.rarity, 0)
      scene.stampSeal(d.seal.rarity)
      sealSeconds = SEAL_HOLD_S
      currentPoster = makePoster(d, lastRoundScore, lastRoundCombo)
      modalTab = 'slip'
      modalNotice = `${d.seal.rarityLabel} · ${d.seal.name}${d.isNew ? '（新收录）' : ''}${d.bonusTickets > 0 ? ` · 暴击 +${d.bonusTickets} 券` : ''}`
      syncModal()
    },
    onSelectTier(tier) {
      const res = armLanternOffering(store, link, tier)
      if (!res.ok) {
        if (res.reason === 'already-armed') {
          modalNotice = `当前已供奉 ${LANTERN_OFFERINGS[tier].title}，无需重复扣券`
        } else if (res.reason === 'already-higher') {
          modalNotice = `已供奉更高档 ${LANTERN_OFFERINGS[store.get().armedTier].title}，登阁后自动启放`
        } else {
          modalNotice = `奖券不足 · 需 ${res.cost} 券（当前 ${res.balance} 券）`
          audio.miss(0)
        }
        syncModal()
        return
      }
      const spec = LANTERN_OFFERINGS[tier]
      audio.coinUpgrade(0)
      modalNotice = res.usedVoucher
        ? `已抵扣连签鎏金券 · 下趟启放 ${spec.title}`
        : res.cost > 0
          ? `已供奉 ${spec.title}（-${res.cost} 券）· 下趟登阁升空`
          : `已切换为 ${spec.title}`
      syncModal()
    },
    onFestival() {
      const res = buyFestival(store, link)
      if (!res.ok) {
        modalNotice = `奖券不足 · 盛典需 ${FESTIVAL_COST} 券（当前 ${res.balance} 券）`
        audio.miss(0)
        syncModal()
        return
      }
      festivalLeftS = FESTIVAL_DURATION_S
      audio.cloudBell(0)
      audio.harmonicChord(0)
      audio.lanternLaunch(2, 0)
      scene.triggerFestivalBurst()
      modalNotice = '万福天灯夜盛典启幕 · 漫天金龙天灯正升上灵湖'
      toasts.push('福满云天 · 万福天灯夜盛典启幕！漫天金灯映灵湖')
      syncModal()
    },
  })

  const countBatchNpcs = () => {
    let n = 0
    for (const a of ctx.agents) {
      if (a.activity === 'ride' && Math.hypot(a.x - SITE.x, a.z - SITE.z) < 18) n++
    }
    return Math.min(19, n)
  }

  const startRideRound = () => {
    touchStreakOnce()
    const prof = store.get()
    activeTier = prof.armedTier
    if (prof.armedTier !== 'plain') {
      store.save({ ...prof, armedTier: 'plain' })
    }
    const ms = unlockedMilestones(store.get())
    round = createFumanRound({
      tier: activeTier,
      npcCount: countBatchNpcs(),
      seed: (drawSeq = (drawSeq + 0x517cc1b7) >>> 0),
      milestones: ms,
    })
    rideT = 0
    steerX = 0
    modalOpen = false
    panel.setModal(null)
    if (activeTier === 'dragon') {
      toasts.push('九霄金龙御灯启幕 · 首层采福共振，二楼平座放飞十八盏金龙灯')
    } else if (activeTier === 'gilded') {
      toasts.push('鎏金瑞灯已就位 · 随莲台金环按 F 采福共振')
    } else if (ms.phoenixRain) {
      toasts.push('云天福主驾临 · 万灯朝凤瑞光已启')
    }
  }

  const finishRideRound = () => {
    if (!round) return
    const snap = round.snapshot(FUMAN_DURATION)
    const earned = round.settleTickets()
    if (earned > 0) link.grantTickets(earned, 'merryland.fuman.resonance')
    const prof = store.get()
    if (snap.score > prof.bestScore) store.save({ ...prof, bestScore: snap.score })
    lastRoundScore = snap.score
    lastRoundCombo = snap.maxCombo
    pendingFreeSeal = {
      tier: activeTier,
      score: snap.score,
      maxCombo: snap.maxCombo,
      comboBonus: snap.totalBeats > 0 ? snap.hits / snap.totalBeats : 0,
    }
    toasts.push(
      `登阁礼成 · 共鸣 ${snap.score} 分${earned > 0 ? ` · 奖券 +${earned}` : ''} · 出口印案按 F 领御赐签卡`,
    )
    round = null
    activeTier = 'plain'
    steerX = 0
    panel.setRideHud(null)
  }

  const triggerDeskSeal = () => {
    touchStreakOnce()
    const pending = pendingFreeSeal
    pendingFreeSeal = null
    const drawTier: LanternTierId = pending?.tier ?? 'plain'
    const score = pending?.score ?? lastRoundScore
    const combo = pending?.maxCombo ?? lastRoundCombo
    const comboBonus = pending?.comboBonus ?? 0
    const res = drawSeal(store.get(), {
      tier: drawTier,
      night: lastNight >= 0.4,
      comboBonus,
      rng: nextRng(),
    })
    applyDrawRewards(res)
    audio.sealStamp(res.seal.rarity, 0)
    scene.stampSeal(res.seal.rarity)
    sealSeconds = SEAL_HOLD_S
    currentPoster = makePoster(res, score, combo)
    modalTab = 'slip'
    modalNotice =
      res.seal.rarity >= 2
        ? `${res.seal.rarityLabel}降临 · ${res.seal.name}${res.bonusTickets > 0 ? ` · 暴击 +${res.bonusTickets} 券` : ''}`
        : res.isNew
          ? `新收录 · ${res.seal.name}`
          : null
    if (typeof document !== 'undefined') {
      modalOpen = true
      syncModal()
    }
    if (res.seal.rarity === 3) {
      toasts.push(`传说御签 · ${res.seal.name}！全阁金辉相庆`)
    }
  }

  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldFuman = {
      state: () => {
        const prof = store.get()
        const ms = unlockedMilestones(prof)
        const r = ctx.ride?.()
        const ph = r && r.id === ID ? fumanPhaseAt(r.slot, rideT, r.stage) : null
        return {
          budget: scene.budget,
          visible: group.visible,
          festivalLeftS: +festivalLeftS.toFixed(2),
          balance: link.balance(),
          armedTier: prof.armedTier,
          albumCount: ms.albumCount,
          streakDays: prof.streakDays,
          rideActive: inRide,
          chapter: ph?.chapter ?? null,
          localX: ph ? +ph.localX.toFixed(2) : null,
          localZ: ph ? +ph.localZ.toFixed(2) : null,
          modalOpen,
        }
      },
      triggerSpectacle: (tier: LanternTierId = 'dragon') => {
        festivalLeftS = FESTIVAL_DURATION_S
        scene.strikeBell(tier, 0)
        scene.triggerFestivalBurst()
      },
      openPreviewModal: () => {
        if (!currentPoster) {
          touchStreakOnce()
          lastRoundScore = 1280
          lastRoundCombo = 6
          const res = drawSeal(store.get(), {
            tier: 'dragon',
            night: lastNight >= 0.4,
            comboBonus: 1,
            rng: nextRng(),
          })
          applyDrawRewards(res)
          currentPoster = makePoster(res, 1280, 6)
        }
        modalTab = 'slip'
        modalOpen = true
        syncModal()
      },
      setModalTab: (tab: FumanTab) => {
        modalTab = tab
        if (modalOpen) syncModal()
      },
      closeModal: () => {
        modalOpen = false
        panel.setModal(null)
      },
    }
  }

  return {
    group,
    busy: () => riding() || modalOpen,
    steer: () => (riding() ? '驭风引灯' : null),
    axis(x) {
      steerX = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0
    },
    keys: () => (riding() ? RIDE_KEYS : null),
    hud(): ModHud | null {
      if (modalOpen) return null
      if (riding() && round) {
        const snap = round.snapshot(rideT)
        const r = ctx.ride?.()
        const ph = r && r.id === ID ? fumanPhaseAt(r.slot, rideT, r.stage) : null
        const ch = ph?.chapter ?? 'atrium'
        if (ch === 'terrace') {
          if (!snap.bellStruck) return { prompt: '云天平座 · 按 F 击云钟放天灯', act: '击钟放灯' }
          return { prompt: 'A / D 驭风旋绕天灯河 · 俯瞰灵湖全景', act: '驭风' }
        }
        if (ch === 'descend' || ch === 'return') {
          return { prompt: '归藏收印 · 离阁后出口印案按 F 领御赐签卡', act: '归藏' }
        }
        if (ch === 'ascend') {
          return { prompt: '登云踏阶 · 即将步入二楼观澜平座', act: '登阁' }
        }
        if (snap.inBeatWindow) {
          return { prompt: `金环共振 · 按 F 采福（连击 ${snap.combo}）`, act: '采福' }
        }
        return { prompt: `圣殿采福 · 随金环按 F 共振（${snap.score} 分）`, act: '采福' }
      }
      if (nearDesk()) {
        if (sealSeconds === 0 || pendingFreeSeal) {
          return { prompt: pendingFreeSeal ? '领御赐云天签 · 盖龙印晒图' : '拓下楼影 · 御赐签卡与百福册', act: '拓印' }
        }
        return { prompt: '查看御赐签卡 · 请灯 / 百福册', act: '签卡' }
      }
      return null
    },
    interact() {
      if (modalOpen) return true
      if (riding() && round) {
        const r = ctx.ride?.()
        const ph = r && r.id === ID ? fumanPhaseAt(r.slot, rideT, r.stage) : null
        const preSnap = round.snapshot(rideT)
        const pressT = ph?.chapter === 'terrace' && !preSnap.bellStruck && !preSnap.inBellWindow
          ? FUMAN_BELL_START + 0.5
          : rideT
        const res = round.press(pressT)
        const snap = round.snapshot(rideT)
        if (res.kind === 'perfect' || res.kind === 'good') {
          audio.chime(res.combo, 0)
          scene.pulseBeat(res.combo)
        } else if (res.kind === 'bell-launch') {
          const spec = LANTERN_OFFERINGS[activeTier]
          audio.cloudBell(0)
          audio.lanternLaunch(tierIndex(activeTier), 0)
          scene.strikeBell(activeTier, snap.windBias)
          toasts.push(`钟鸣灵湖 · ${spec.title}（${spec.count} 盏）腾云而起`)
        } else if (res.kind === 'wind-pulse') {
          audio.chime(0, 0)
          scene.pulseBeat(1)
        } else if (res.kind === 'miss') {
          audio.miss(0)
        }
        return true
      }
      if (!nearDesk()) return false
      if (sealSeconds > 0 && !pendingFreeSeal) {
        if (typeof document !== 'undefined') {
          modalOpen = true
          syncModal()
        }
        return true
      }
      triggerDeskSeal()
      return true
    },
    step(dt, t, night) {
      const rawDt = Math.max(0, Number.isFinite(dt) ? dt : 0)
      const d = Math.min(0.1, rawDt)
      lastNight = Number.isFinite(night) ? Math.max(0, Math.min(1, night)) : 0

      if (sealSeconds > 0) sealSeconds = Math.max(0, sealSeconds - rawDt)
      if (festivalLeftS > 0) festivalLeftS = Math.max(0, festivalLeftS - rawDt)

      // 乘坐内回合起止与步进
      const nowRide = riding()
      if (nowRide && !inRide) startRideRound()
      else if (!nowRide && inRide) finishRideRound()
      inRide = nowRide

      let resonance = 0
      let windBias = 0
      if (nowRide && round) {
        rideT += rawDt
        const ev = round.step(rideT, rawDt, steerX)
        const snap = round.snapshot(rideT)
        resonance = snap.houseQi
        windBias = snap.windBias
        if (ev.goldenAuraTriggered) {
          audio.harmonicChord(0)
          scene.pulseBeat(8)
          toasts.push('全阁同祈破八成 · 金顶瑞光大放')
        }
        if (ev.autoLaunch) {
          const spec = LANTERN_OFFERINGS[activeTier]
          audio.cloudBell(0)
          audio.lanternLaunch(tierIndex(activeTier), 0)
          scene.strikeBell(activeTier, windBias)
          toasts.push(`云钟自鸣 · ${spec.title}随风升上灵湖`)
        }
        const r = ctx.ride?.()
        const ph = fumanPhaseAt(r?.slot ?? 0, rideT, 'ride')
        const beatGlow = Number.isFinite(snap.nextBeatDt)
          ? Math.max(0, 1 - Math.abs(snap.nextBeatDt) / 1.1)
          : 0
        panel.setRideHud({
          active: true,
          chapterLabel: CHAPTER_LABELS[ph.chapter],
          score: snap.score,
          combo: snap.combo,
          houseQi: snap.houseQi,
          goldenAura: snap.goldenAura,
          beatGlow,
          inBeatWindow: snap.inBeatWindow,
          inBellWindow: snap.inBellWindow || ph.chapter === 'terrace',
          bellStruck: snap.bellStruck,
          tierLabel: LANTERN_OFFERINGS[activeTier].title,
        })
      }

      // 玩家走出印案较远自动收起弹板
      if (modalOpen && desk && Math.hypot(ctx.player.x - desk.x, ctx.player.z - desk.z) > 6.5) {
        modalOpen = false
        panel.setModal(null)
      }

      const radius = HIDE_M[ctx.tier]
      const nearAny =
        distToHall() <= radius ||
        spots.some(p => Math.hypot(ctx.player.x - p.x, ctx.player.z - p.z) <= radius)

      const festK = festivalLeftS > 0 ? Math.min(1, festivalLeftS / 2) : 0
      scene.step(d, t, {
        night: lastNight,
        resonance,
        festival: festK,
        windBias,
        sealGlow: sealSeconds > 0 ? Math.min(1, sealSeconds / 1.2) : 0,
        visible: nearAny,
      })
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      sealSeconds = 0
      festivalLeftS = 0
      inRide = false
      rideT = 0
      steerX = 0
      round = null
      pendingFreeSeal = null
      modalOpen = false
      modalNotice = null
      panel.setRideHud(null)
      panel.setModal(null)
      scene.reset()
    },
    dispose() {
      modalOpen = false
      panel.dispose()
      audio.dispose()
      scene.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldFuman
    },
  }
}

const mod: ParkMod = {
  id: ID,
  flow: { ...flow, seat: tourSeat },
  mount,
}

export default mod
