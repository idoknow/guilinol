/**
 * 威尼斯商店 `europe.venice`（欧洲岛，kind = stall）100× 升级总控插件：
 * 「威尼斯秘殿 · 穆拉诺琉璃与狂欢节面具工坊」（Bottega di Venezia）。
 *
 * - 室外常驻（桌面 2 DC / 移动 2 DC）：门前「圣马可旋转金翼面具神龛亭」（按 F 循环试换 4 色太阳神面具 + 金面具跃升）
 *   + 三连拱门暖金穆拉诺彩窗欢迎幕（彻底消灭死黑门洞）。
 * - 室内奇观秘殿（仅进店/开坊显示，桌面 ≤ 9 Meshes / 16.3k△，移动 ≤ 5 Meshes / 7.8k△）：
 *   6.4m 挑高蓝金星夜穹顶、24 臂五彩穆拉诺大吊灯、圣马可微缩大运河镜面水池与游动黑金贡多拉、
 *   白石里亚托拱桥、丝绒面具展廊、穆拉诺星火熔炉、总督 360° 圣坛、720 颗 GPU 金尘/熔火/金箔雨粒子。
 * - 消费与 300% 留存闭环：接入全园共用游园券（GlolPlayLink），四档吹制窑（每日首窑免费 / 2券 / 6券 / 25券五连）
 *   + 吹气 QTE 黄金星辉区暴击 + SSR/UR 双保底 + 夜场 UR 暴率×2 + 6 种古董镀层/羽冠/4 字落款定制
 *   + 3 合 1 重复熔炼升阶 + 7 日签到 + 4 级贵宾徽阶 + 佩戴出游全园伴灵 + 1080×1920 文艺复兴铜版画典藏海报。
 */
import * as THREE from 'three'
import { MLD_SITES, type MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { frontToRoad } from '../../kits/legacy.ts'
import type { ModCtx, ModHud, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import type { ParkPlayer } from '../../player.ts'
import { MLD_TICKET_STORAGE_KEY, createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { groundHeight } from '../../terrain.ts'
import { createVeniceAudio } from './audio.ts'
import { createVeniceScene, type VeniceHeroSpec } from './dress.ts'
import { claimKeys } from '../../../keys.ts'
import {
  VENICE_CATALOG,
  VENICE_CRESTS,
  VENICE_FINISHES,
  VENICE_KILNS,
  createVeniceEconomy,
  type ForgePull,
  type VeniceArtifact,
  type VeniceKilnId,
  type VeniceRarity,
} from './economy.ts'
import flow from './flow.ts'
import {
  HIDE_M,
  MASK_COLORS,
  MASK_GOLD_AT,
  MASK_TOASTS,
  MOD_LABEL,
  RIDE_ID,
  WORKSHOP_CAMS,
  chooseStand,
  nearShop,
  toWorld,
  type Frame,
} from './layout.ts'
import { renderVenicePoster, type VenicePosterResult } from './poster.ts'
import { isVeniceTourActive, noteApproach, resetSeat } from './seat.ts'
import {
  createVeniceUi,
  type VeniceForgeStage,
  type VeniceUiState,
  type VeniceUiTab,
} from './ui.ts'

const STAND_INTERACT_M = 2.35
const CAM_IN_S = 0.72
const CAM_OUT_S = 0.55
const SHAKE_S = 0.36
const BLOW_SPEED = 0.72

const SERIES_LABEL: Readonly<Record<VeniceArtifact['series'], string>> = {
  mask: '威尼斯狂欢节面具',
  murano: '穆拉诺手工吹制琉璃',
  gondola: '威尼斯贡多拉微缩典藏',
  collab: '桂林 × 威尼斯双城联名秘宝',
}

const RARITY_RANK: Readonly<Record<VeniceRarity, number>> = { R: 0, SR: 1, SSR: 2, UR: 3 }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (k: number) => k * k * (3 - 2 * k)

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

function catalogById(id: string | null): VeniceArtifact | null {
  if (!id) return null
  return VENICE_CATALOG.find(a => a.id === id) ?? null
}

function crestOf(id: string | undefined): 'none' | 'peacock' | 'sunburst' | 'laurel' {
  if (id === 'peacock' || id === 'sunburst' || id === 'laurel') return id
  return 'none'
}

function toHeroSpec(
  artifact: VeniceArtifact,
  finishId = 'default',
  crestId?: string,
): VeniceHeroSpec {
  return {
    shape: artifact.shape,
    baseHex: artifact.baseHex,
    accentHex: artifact.accentHex,
    glowHex: artifact.glowHex,
    finishId,
    crestId: crestOf(crestId),
  }
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const pl = ctx.player as unknown as ParkPlayer
  const cam = pl.camera
  const ph = MLD_SITES.pinkHouse
  const frame: Frame = {
    x: ph.x,
    z: ph.z,
    ry: frontToRoad(ph.x, ph.z, ph.rot, ph.hd),
    hw: ph.hw,
    hd: ph.hd,
  }
  const gy = groundHeight(ph.x, ph.z)

  // 门前神龛落点（优先左前开阔处，避开右拱门树与既有障碍）
  const spot = chooseStand(
    frame,
    (x, z, r) => isWater(x, z) || insideObstacle(x, z, r, ctx.extra) !== null,
  )
  const rig = createVeniceScene({ frame, gy, standPos: spot, mobile })
  const group = rig.group
  group.name = MOD_LABEL

  const ownObstacles: MldObstacle[] = [
    { kind: 'circle', x: spot.x, z: spot.z, r: 0.44, label: MOD_LABEL },
  ]
  ctx.extra.push(...ownObstacles)

  // V2 钩子与彩蛋位置保留兼容
  const [hx, hz] = toWorld(frame, spot.lx < 0 ? 5.6 : -5.6, 5.2)
  group.userData.exitHook = { x: hx, z: hz, kind: 'photo' }
  group.userData.easterEgg = { x: spot.x, z: spot.z, kind: 'carnival-mask' }

  // 经济系统（共用笑满天全园钱包 mld.tickets.v1）+ 音效
  const storage = browserStampStorage()
  const link = createLocalLink(storage, MLD_TICKET_STORAGE_KEY)
  const economy = createVeniceEconomy({
    link,
    storage,
    onRecharge: async (packId) => {
      const hook = (globalThis as Record<string, unknown>).__mldVeniceRecharge
      if (typeof hook === 'function') {
        const ok = await (hook as (id: string) => boolean | Promise<boolean>)(packId)
        return Boolean(ok)
      }
      return true
    },
  })
  const audio = createVeniceAudio()

  // 恢复玩家已佩戴出游的伴灵
  const syncCompanion = () => {
    const snap = economy.snapshot()
    if (!snap.equippedId) {
      rig.setCompanion(null)
      return
    }
    const art = catalogById(snap.equippedId)
    const item = snap.owned.find(o => o.catalogId === snap.equippedId)
    if (art) rig.setCompanion(toHeroSpec(art, item?.finish ?? 'default', item?.crest ?? 'none'))
    else rig.setCompanion(null)
  }
  syncCompanion()

  // ── 运行时状态 ──────────────────────────────────────────────────────────
  let standPresses = 0
  let workshopOpen = false
  let tab: VeniceUiTab = 'forge'
  let forgeStage: VeniceForgeStage = 'select'
  let selectedKiln: VeniceKilnId = economy.canFreeToday() ? 'free' : 'standard'
  let blowing = false
  let blowDir = 1
  let heat01 = 0
  let perfectFlash = 0
  let lastGradeLabel: string | null = null
  let pulls: ForgePull[] = []
  let activePullIdx = 0
  let inspectCatalogId: string | null = economy.snapshot().owned[0]?.catalogId ?? VENICE_CATALOG[0]!.id
  let modal: VeniceUiState['modal'] = null
  let notice: string | null = null
  let noticeT = 0
  let nightNow = 0
  let tourActive = false
  let camOverrideKey: keyof typeof WORKSHOP_CAMS | null = null
  let heroYaw = 0
  let heroPitch = 0
  let shakeT = 0
  let shakeAmp = 0
  let walkingHold = false
  let uiDirty = true

  const toasts: ModToast[] = []
  const hideM = HIDE_M[ctx.tier]
  const [doorOutX, doorOutZ] = toWorld(frame, 0, frame.hd + 1.5)

  const setNotice = (msg: string, sec = 2.8) => {
    notice = msg
    noticeT = sec
    uiDirty = true
  }

  const syncHeroFromCatalog = (catalogId: string | null, overrideFinish?: string, overrideCrest?: string) => {
    const art = catalogById(catalogId)
    if (!art) {
      rig.showHero(null)
      return
    }
    const item = economy.snapshot().owned.find(o => o.catalogId === art.id)
    const fin = overrideFinish ?? item?.finish ?? 'default'
    const cr = overrideCrest ?? item?.crest ?? (art.shape === 'solare' ? 'sunburst' : 'none')
    rig.showHero(toHeroSpec(art, fin, cr))
  }

  const targetCamKey = (): keyof typeof WORKSHOP_CAMS => {
    if (camOverrideKey) return camOverrideKey
    if (tab === 'forge') {
      if (forgeStage === 'blowing') return 'furnace'
      if (forgeStage === 'reveal') return 'altar'
      return 'overview'
    }
    if (tab === 'craft') return 'altar'
    return inspectCatalogId ? 'altar' : 'canal'
  }

  const openWorkshop = () => {
    audio.wake()
    workshopOpen = true
    camOverrideKey = null
    tab = 'forge'
    forgeStage = 'select'
    selectedKiln = economy.canFreeToday() ? 'free' : 'standard'
    blowing = false
    heat01 = 0
    modal = null
    audio.setAmbience(true, nightNow)
    syncHeroFromCatalog(inspectCatalogId)
    uiDirty = true
  }

  const closeWorkshop = () => {
    if (!workshopOpen) return
    workshopOpen = false
    blowing = false
    heat01 = 0
    modal = null
    camOverrideKey = null
    audio.setBlowHeat(false, 0)
    audio.setAmbience(false, nightNow)
    rig.setFurnaceState({ blowing: false, heat01: 0, perfectFlash: 0 })
    if (walkingHold) {
      pl.stopWalk()
      walkingHold = false
    }
    pl.avatar.visible = true
    uiDirty = true
  }

  const executeForge = (kilnId: VeniceKilnId, heatVal: number) => {
    blowing = false
    audio.setBlowHeat(false, 0)
    const res = economy.forge(kilnId, heatVal, nightNow)
    if (!res.ok) {
      forgeStage = 'select'
      rig.setFurnaceState({ blowing: false, heat01: 0, perfectFlash: 0 })
      if (res.reason === 'balance') {
        setNotice('游园券不足，可前往银庄补给或去园内小游戏赢券')
        modal = { kind: 'bank' }
      } else if (res.reason === 'free-used') {
        selectedKiln = 'standard'
        setNotice('今日免费首窑已使用，已切至寻常琉璃窑')
      } else {
        setNotice('当前窑炉暂不可用')
      }
      uiDirty = true
      return
    }

    audio.playStrike(res.grade.grade)
    if (res.grade.grade === 'perfect') perfectFlash = 1
    lastGradeLabel = res.grade.label
    pulls = res.pulls
    // 选出本轮最高稀有度展示在圣坛 C 位
    let bestIdx = 0
    let bestRarity: VeniceRarity = 'R'
    for (let i = 0; i < pulls.length; i++) {
      const r = pulls[i]!.artifact.rarity
      if (RARITY_RANK[r] > RARITY_RANK[bestRarity]) {
        bestRarity = r
        bestIdx = i
      }
    }
    activePullIdx = bestIdx
    const featured = pulls[bestIdx]!
    inspectCatalogId = featured.artifact.id
    heroYaw = 0
    heroPitch = 0
    forgeStage = 'reveal'
    camOverrideKey = null

    syncHeroFromCatalog(featured.artifact.id)
    rig.setFurnaceState({ blowing: false, heat01: heatVal, perfectFlash })
    rig.triggerReveal(bestRarity)
    audio.playReveal(bestRarity)
    shakeT = SHAKE_S
    shakeAmp = bestRarity === 'UR' ? 0.055 : bestRarity === 'SSR' ? 0.036 : 0.018

    if (bestRarity === 'UR') {
      toasts.push(`神话降临 · 威尼斯秘殿吹出「${featured.artifact.name}」`)
    } else if (bestRarity === 'SSR') {
      toasts.push(`传说问世 · 威尼斯秘殿吹出「${featured.artifact.name}」`)
    } else if (res.grade.grade === 'perfect') {
      setNotice(`大师火候暴击 · 获得「${featured.artifact.name}」`)
    }
    if (!economy.canFreeToday() && selectedKiln === 'free') selectedKiln = 'standard'
    uiDirty = true
  }

  const openPosterForCurrent = (): VenicePosterResult | null => {
    const art = catalogById(inspectCatalogId) ?? VENICE_CATALOG[0]!
    const snap = economy.snapshot()
    const item = snap.owned.find(o => o.catalogId === art.id)
    const fin = VENICE_FINISHES.find(f => f.id === (item?.finish ?? 'default'))?.name ?? '原窑本色'
    const cr = VENICE_CRESTS.find(c => c.id === (item?.crest ?? 'none'))?.name ?? '无羽冠'
    const canvas = typeof document !== 'undefined' ? (document.querySelector('canvas') as HTMLCanvasElement | null) : null
    const result = renderVenicePoster(canvas, {
      artifactName: art.name,
      italName: art.ital,
      rarity: art.rarity,
      seriesLabel: SERIES_LABEL[art.series],
      finishName: fin,
      crestName: cr,
      serial: item?.serial ?? 'VNZ-26-0000',
      inscription: item?.inscription || undefined,
      score: art.score,
      lore: art.lore,
      isPerfect: item?.isPerfect ?? false,
      vipTitle: snap.vipName,
    })
    modal = { kind: 'poster', result }
    uiDirty = true
    return result
  }

  // ── UI 实例与回调绑定 ────────────────────────────────────────────────────
  const ui = createVeniceUi({
    onEnterWorkshop: () => openWorkshop(),
    onExitWorkshop: () => closeWorkshop(),
    onTab: (nextTab) => {
      audio.wake()
      tab = nextTab
      camOverrideKey = null
      if (nextTab === 'forge' && forgeStage === 'blowing') {
        blowing = false
        forgeStage = 'select'
        audio.setBlowHeat(false, 0)
        rig.setFurnaceState({ blowing: false, heat01: 0, perfectFlash: 0 })
      }
      if (nextTab === 'craft' || nextTab === 'codex') {
        const snap = economy.snapshot()
        if (!inspectCatalogId || !snap.owned.some(o => o.catalogId === inspectCatalogId)) {
          inspectCatalogId = snap.owned[0]?.catalogId ?? VENICE_CATALOG[0]!.id
        }
        syncHeroFromCatalog(inspectCatalogId)
      }
      uiDirty = true
    },
    onSelectKiln: (kilnId) => {
      audio.wake()
      const kiln = VENICE_KILNS.find(k => k.id === kilnId)
      if (!kiln) return
      if (kilnId === 'free' && !economy.canFreeToday()) {
        setNotice('今日首窑免费已用，请选其他窑炉')
        return
      }
      if (kiln.cost > economy.snapshot().balance) {
        setNotice(`需 ${kiln.cost} 游园券，当前余额 ${economy.snapshot().balance}`)
        modal = { kind: 'bank' }
        uiDirty = true
        return
      }
      selectedKiln = kilnId
      forgeStage = 'blowing'
      blowing = false
      heat01 = 0.08
      blowDir = 1
      camOverrideKey = null
      audio.playCoin()
      rig.setFurnaceState({ blowing: false, heat01, perfectFlash: 0 })
      uiDirty = true
    },
    onBlowStart: () => {
      if (forgeStage !== 'blowing') return
      audio.wake()
      blowing = true
      blowDir = 1
      if (heat01 < 0.05 || heat01 > 0.96) heat01 = 0.08
      audio.setBlowHeat(true, heat01)
      uiDirty = true
    },
    onBlowRelease: () => {
      if (forgeStage !== 'blowing' || !blowing) return
      executeForge(selectedKiln, heat01)
    },
    onContinueForge: () => {
      forgeStage = 'select'
      camOverrideKey = null
      if (!economy.canFreeToday() && selectedKiln === 'free') selectedKiln = 'standard'
      uiDirty = true
    },
    onPickPull: (idx) => {
      const p = pulls[idx]
      if (!p) return
      activePullIdx = idx
      inspectCatalogId = p.artifact.id
      heroYaw = 0
      heroPitch = 0
      syncHeroFromCatalog(p.artifact.id)
      uiDirty = true
    },
    onInspect: (catalogId) => {
      audio.wake()
      inspectCatalogId = catalogId
      heroYaw = 0
      heroPitch = 0
      syncHeroFromCatalog(catalogId)
      if (tab === 'codex') camOverrideKey = 'altar'
      uiDirty = true
    },
    onApplyFinish: (catalogId, finishId) => {
      audio.wake()
      const res = economy.customizeFinish(catalogId, finishId)
      if (!res.ok) {
        if (res.reason === 'balance') {
          setNotice('游园券不足，无法换釉镀金')
          modal = { kind: 'bank' }
        } else if (res.reason === 'not-owned') {
          setNotice('请先吹制获得此藏品后再定制')
        }
        uiDirty = true
        return
      }
      audio.playCraft()
      syncHeroFromCatalog(catalogId)
      syncCompanion()
      setNotice('已换上新古董工艺釉面')
    },
    onApplyCrest: (catalogId, crestId, inscription) => {
      audio.wake()
      const res = economy.customizeCrest(catalogId, crestId, inscription)
      if (!res.ok) {
        if (res.reason === 'balance') {
          setNotice('游园券不足，无法镶嵌羽冠')
          modal = { kind: 'bank' }
        } else if (res.reason === 'not-owned') {
          setNotice('请先吹制获得此藏品后再铭刻')
        } else if (res.reason === 'bad-inscription') {
          setNotice('落款请控制在 4 个字以内')
        }
        uiDirty = true
        return
      }
      audio.playCraft()
      syncHeroFromCatalog(catalogId)
      syncCompanion()
      setNotice('羽冠与专属落款已铭刻完成')
    },
    onTransmute: (catalogId) => {
      audio.wake()
      const res = economy.transmute(catalogId)
      if (!res.ok) {
        setNotice(res.reason === 'max-rarity' ? '已是最高神话阶藏品' : '需至少拥有 4 件同款（含 3 件重复）方可升阶熔炼')
        return
      }
      inspectCatalogId = res.artifact.id
      tab = 'forge'
      forgeStage = 'reveal'
      lastGradeLabel = '三合一高阶重铸'
      pulls = [{ artifact: res.artifact, item: res.item, duplicate: false, upgraded: true, pity: null }]
      activePullIdx = 0
      syncHeroFromCatalog(res.artifact.id)
      rig.triggerReveal(res.artifact.rarity)
      audio.playReveal(res.artifact.rarity)
      shakeT = SHAKE_S
      shakeAmp = 0.04
      toasts.push(`重铸升阶 · 融炼出「${res.artifact.name}」`)
      uiDirty = true
    },
    onEquip: (catalogId) => {
      audio.wake()
      const res = economy.equip(catalogId)
      if (!res.ok) {
        setNotice('请先吹制获得该藏品')
        return
      }
      audio.playCraft()
      syncCompanion()
      setNotice(catalogId ? '已佩戴出游 · 伴灵将在全园随行展示' : '已收起出游伴灵')
    },
    onCheckIn: () => {
      audio.wake()
      const res = economy.dailyCheckIn()
      if (!res.ok) {
        setNotice('今日狂欢节印章已领取')
        return
      }
      audio.playCoin()
      const bonus = res.bonusItem ? ` · 并获限定「${res.bonusItem.name}」` : ''
      toasts.push(`第 ${res.day} 日威尼斯签到 · 游园券 +${res.tickets}${bonus}`)
      setNotice(`签到成功 · 游园券 +${res.tickets}${bonus}`)
    },
    onToggleMute: () => {
      audio.wake()
      audio.setMuted(!audio.isMuted())
      uiDirty = true
    },
    onOpenBank: () => {
      audio.wake()
      modal = { kind: 'bank' }
      uiDirty = true
    },
    onRecharge: (packId) => {
      audio.wake()
      void economy.exchangeCoins(packId).then(res => {
        if (!res.ok) {
          setNotice(res.hint || '兑换未完成')
          return
        }
        audio.playCoin()
        modal = null
        toasts.push(`威尼斯银庄 · 游园券 +${res.tickets}${res.demo ? '（本机演示）' : ''}`)
        setNotice(`已入账 ${res.tickets} 游园券`)
      })
    },
    onOpenPoster: () => {
      audio.wake()
      openPosterForCurrent()
    },
    onCloseModal: () => {
      modal = null
      uiDirty = true
    },
    onDragRotate: (dx, dy) => {
      heroYaw += dx * 0.011
      heroPitch = clamp(heroPitch + dy * 0.008, -0.52, 0.52)
      rig.setHeroAngles(heroYaw, heroPitch)
    },
  })

  // ── 相机平滑接管（工坊模式多机位运镜 + 揭幕微震） ────────────────────────
  const cv = {
    k: 0,
    on: false,
    baseFov: 60,
    curEye: new THREE.Vector3(),
    curLook: new THREE.Vector3(),
    curFov: 55,
    seeded: false,
  }
  const tmpEye = new THREE.Vector3()
  const tmpLook = new THREE.Vector3()
  const lookMat = new THREE.Matrix4()
  const eyeQ = new THREE.Quaternion()
  const upVec = new THREE.Vector3(0, 1, 0)

  const stepCamera = (dt: number, t: number) => {
    const want = workshopOpen
    if (want && cv.k === 0) cv.baseFov = cam.fov
    cv.k = clamp(cv.k + (want ? dt / CAM_IN_S : -dt / CAM_OUT_S), 0, 1)
    if (cv.k <= 0) {
      if (cv.on) {
        cam.fov = cv.baseFov
        cam.updateProjectionMatrix()
      }
      cv.on = false
      cv.seeded = false
      return
    }
    cv.on = true
    group.updateWorldMatrix(true, false)
    const spec = WORKSHOP_CAMS[targetCamKey()]
    // 微妙呼吸悬浮感，让画面活起来不呆板
    const breathX = Math.sin(t * 0.55) * 0.035
    const breathY = Math.cos(t * 0.78) * 0.022
    tmpEye.set(spec.eye[0] + breathX, spec.eye[1] + breathY, spec.eye[2]).applyMatrix4(group.matrixWorld)
    tmpLook.set(spec.look[0], spec.look[1], spec.look[2]).applyMatrix4(group.matrixWorld)
    if (cam.parent) {
      cam.parent.worldToLocal(tmpEye)
      cam.parent.worldToLocal(tmpLook)
    }
    if (!cv.seeded) {
      cv.curEye.copy(tmpEye)
      cv.curLook.copy(tmpLook)
      cv.curFov = spec.fov
      cv.seeded = true
    } else {
      const a = 1 - Math.exp(-dt * 5.2)
      cv.curEye.lerp(tmpEye, a)
      cv.curLook.lerp(tmpLook, a)
      cv.curFov += (spec.fov - cv.curFov) * a
    }

    // 揭幕瞬间微震 + FOV 呼吸冲量
    let fovImpulse = 0
    if (shakeT > 0) {
      shakeT = Math.max(0, shakeT - dt)
      const decay = shakeT / SHAKE_S
      const sh = shakeAmp * decay * decay
      cv.curEye.x += Math.sin(t * 48) * sh
      cv.curEye.y += Math.cos(t * 53) * sh * 0.7
      fovImpulse = -3.5 * Math.sin(decay * Math.PI)
    }

    lookMat.lookAt(cv.curEye, cv.curLook, upVec)
    eyeQ.setFromRotationMatrix(lookMat)
    const s = smooth(cv.k)
    cam.position.lerp(cv.curEye, s)
    cam.quaternion.slerp(eyeQ, s)
    cam.fov = cv.baseFov + (cv.curFov + fovImpulse - cv.baseFov) * s
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    if (s > 0.35) pl.avatar.visible = false
  }

  // ── 键盘快捷监听（仅逛店或工坊开启时响应） ───────────────────────────────


  const offKeys = [
    claimKeys('europe.venice', {
      tier: 'ride',
      codes: ['KeyE'],
      active: () => tourActive && !workshopOpen,
      down: () => { openWorkshop() },
    }),
    claimKeys('europe.venice', {
      tier: 'panel',
      active: () => workshopOpen,
      close: () => {
        if (modal) {
          modal = null
          uiDirty = true
        } else {
          closeWorkshop()
        }
      },
      down: ev => {
        if (ev.code === 'Space' && tab === 'forge' && forgeStage === 'blowing') {
          if (!ev.repeat) {
            audio.wake()
            blowing = true
            blowDir = 1
            if (heat01 < 0.05 || heat01 > 0.96) heat01 = 0.08
            audio.setBlowHeat(true, heat01)
            uiDirty = true
          }
          return true
        }
        if (ev.code === 'KeyP' && !ev.repeat) {
          openPosterForCurrent()
          return true
        }
        return false
      },
      up: ev => {
        if (!workshopOpen) return
        if (ev.code === 'Space' && tab === 'forge' && forgeStage === 'blowing' && blowing) {
          executeForge(selectedKiln, heat01)
        }
      },
    }),
  ]

  const nearStand = () =>
    !workshopOpen &&
    !ctx.blocked() &&
    Math.hypot(pl.x - spot.x, pl.z - spot.z) < STAND_INTERACT_M

  const triggerStandEgg = () => {
    audio.wake()
    const i = standPresses % MASK_COLORS.length
    standPresses++
    rig.setStandColor(MASK_COLORS[i]!)
    const isGold = i === MASK_GOLD_AT - 1
    if (isGold) rig.triggerStandHop()
    audio.playMaskChime(i, isGold)
    toasts.push(MASK_TOASTS[i]!)
    return true
  }

  const keysHint: readonly ModKey[] = [
    { k: 'Space', label: '吹气定型' },
    { k: '拖动', label: '360°鉴赏' },
    { k: 'P', label: '典藏海报' },
    { k: 'Esc', label: '离店' },
  ]

  const canCheckInNow = () => {
    const snap = economy.snapshot()
    const d = new Date()
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return snap.checkInDay !== today
  }

  const flushUi = () => {
    const mode: VeniceUiState['mode'] = workshopOpen ? 'workshop' : tourActive ? 'tour' : 'hidden'
    ui.render({
      mode,
      tab,
      forgeStage,
      selectedKiln,
      heat01,
      lastGradeLabel,
      pulls,
      activePullIdx,
      inspectCatalogId,
      snapshot: economy.snapshot(),
      night: nightNow,
      muted: audio.isMuted(),
      canCheckIn: canCheckInNow(),
      modal,
      notice,
    })
    uiDirty = false
  }

  const inst: ModInstance = {
    group,
    busy: () => workshopOpen,
    keys: () => (workshopOpen ? keysHint : null),
    hud(): ModHud | null {
      // 工坊开启时由高定黄铜 UI 自身承担离店与吹气引导，不再让宿主在底栏弹出冲突的红色 F 条
      if (workshopOpen) return null
      if (nearStand()) {
        const nextGold = standPresses % MASK_COLORS.length === MASK_GOLD_AT - 1
        return { prompt: nextGold ? 'F 换金面具' : 'F 换面具', act: '换' }
      }
      return null
    },
    interact() {
      if (workshopOpen) {
        if (tab === 'forge' && forgeStage === 'blowing') {
          if (!blowing) {
            blowing = true
            blowDir = 1
            audio.setBlowHeat(true, heat01)
          } else {
            executeForge(selectedKiln, heat01)
          }
          return true
        }
        return true
      }
      if (nearStand()) return triggerStandEgg()
      return false
    },
    step(dt, t, night) {
      nightNow = night
      const { x, z } = pl
      noteApproach(x, z, t)

      const wasTour = tourActive
      tourActive = isVeniceTourActive(t)
      if (tourActive !== wasTour) {
        if (tourActive && !workshopOpen) audio.setAmbience(true, night)
        else if (!tourActive && !workshopOpen) audio.setAmbience(false, night)
        uiDirty = true
      }

      // 若被外部强切（例如公交接驳/合影）且不在逛店，平滑收起工坊
      if (workshopOpen && !tourActive && ctx.blocked()) {
        closeWorkshop()
      }

      // 吹气 QTE 温度平滑步进（高频仅动刻针 transform 与 3D 熔球，不重建 DOM！）
      if (workshopOpen && tab === 'forge' && forgeStage === 'blowing' && blowing) {
        heat01 += blowDir * dt * BLOW_SPEED
        if (heat01 >= 1) {
          heat01 = 1
          blowDir = -1
        } else if (heat01 <= 0.06) {
          heat01 = 0.06
          blowDir = 1
        }
        ui.setHeat(heat01)
        audio.setBlowHeat(true, heat01)
      }
      if (perfectFlash > 0) perfectFlash = Math.max(0, perfectFlash - dt * 1.6)
      rig.setFurnaceState({
        blowing: workshopOpen && tab === 'forge' && forgeStage === 'blowing' && blowing,
        heat01,
        perfectFlash,
      })

      if (noticeT > 0) {
        noticeT = Math.max(0, noticeT - dt)
        if (noticeT === 0 && notice) {
          notice = null
          uiDirty = true
        }
      }

      // 站位锁定：工坊开启时让角色稳稳停在门前（不乱走动触发离开）
      if (workshopOpen && !tourActive) {
        pl.walkTo(doorOutX, doorOutZ, frame.ry + Math.PI)
        walkingHold = true
      } else if (walkingHold) {
        pl.stopWalk()
        walkingHold = false
      }

      // 可见性与 3D 场景更新
      const d = Math.hypot(x - ph.x, z - ph.z)
      const inRange = d < hideM
      const inside = workshopOpen || tourActive || nearShop(frame, x, z)
      rig.setVisibility({ inRange: inRange || workshopOpen, inside, workshopOpen })
      rig.step(dt, t, night, { x, y: groundHeight(x, z), z, yaw: pl.yaw ?? 0 })

      // 相机推进与微震
      stepCamera(dt, t)

      if (uiDirty || (workshopOpen && Math.abs(night - nightNow) > 0.05)) flushUi()
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      closeWorkshop()
      standPresses = 0
      toasts.length = 0
      pulls = []
      modal = null
      notice = null
      noticeT = 0
      tourActive = false
      rig.setStandColor(MASK_COLORS[0])
      rig.reset()
      economy.resetSession()
      syncCompanion()
      resetSeat()
      flushUi()
    },
    dispose() {
      inst.reset?.()
      for (let i = ctx.extra.length - 1; i >= 0; i--) {
        if (ctx.extra[i]!.label === MOD_LABEL) ctx.extra.splice(i, 1)
      }
      for (const off of offKeys) off()
      ui.dispose()
      audio.dispose()
      rig.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldVenice
    },
  }

  // ── ?verify 自动化验收探针 ──────────────────────────────────────────────
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldVenice = {
      state: () => ({
        workshopOpen,
        tab,
        forgeStage,
        tourActive,
        balance: economy.snapshot().balance,
        ownedCount: economy.snapshot().owned.length,
        equippedId: economy.snapshot().equippedId,
        camK: cv.k,
        stats: rig.stats(),
      }),
      openWorkshop() {
        openWorkshop()
        flushUi()
        return true
      },
      closeWorkshop() {
        closeWorkshop()
        flushUi()
        return true
      },
      setTab(nextTab: VeniceUiTab) {
        tab = nextTab
        camOverrideKey = null
        if (nextTab === 'craft') {
          const snap = economy.snapshot()
          if (!snap.owned.some(o => o.catalogId === inspectCatalogId) && snap.owned.length > 0) {
            inspectCatalogId = snap.owned[snap.owned.length - 1]!.catalogId
          }
        }
        syncHeroFromCatalog(inspectCatalogId)
        flushUi()
        return tab
      },
      setCam(key: keyof typeof WORKSHOP_CAMS | null) {
        camOverrideKey = key
        return camOverrideKey
      },
      fund(n: number) {
        const target = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : link.balance()
        const diff = target - link.balance()
        if (diff > 0) link.grantTickets(diff, 'merryland:venice:verify')
        else if (diff < 0) link.spendTickets(-diff, 'merryland:venice:verify')
        uiDirty = true
        flushUi()
        return link.balance()
      },
      previewBlow(h = 0.74) {
        if (!workshopOpen) openWorkshop()
        tab = 'forge'
        forgeStage = 'blowing'
        blowing = false
        heat01 = clamp(h, 0, 1)
        camOverrideKey = 'furnace'
        rig.setFurnaceState({ blowing: true, heat01, perfectFlash: h >= 0.66 && h <= 0.82 ? 0.65 : 0 })
        flushUi()
        ui.setHeat(heat01)
        return heat01
      },
      demoForge(kilnId: VeniceKilnId = 'gilded', h = 0.74) {
        if (!workshopOpen) openWorkshop()
        tab = 'forge'
        selectedKiln = kilnId
        executeForge(kilnId, h)
        flushUi()
        return pulls.map(p => ({ id: p.artifact.id, rarity: p.artifact.rarity, serial: p.item.serial }))
      },
      showCatalogHero(catalogId: string, finishId = 'default', crestId = 'none') {
        inspectCatalogId = catalogId
        syncHeroFromCatalog(catalogId, finishId, crestId)
        flushUi()
        return true
      },
      openPoster() {
        const r = openPosterForCurrent()
        flushUi()
        return r ? { ok: true, length: r.dataUrl.length, filename: r.filename } : { ok: false, length: 0 }
      },
      triggerStand: () => triggerStandEgg(),
    }
  }

  return inst
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
