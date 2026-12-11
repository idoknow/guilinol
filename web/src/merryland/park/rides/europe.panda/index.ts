/**
 * 熊猫城堡（europe.panda · IDOK-644）皇家星耀幻境旗舰项目插件。
 *
 * 独占范围：仅 web/src/merryland/park/rides/europe.panda/**。
 * - 视觉架构（仅 3 常态 DC / 4 高潮 DC；远处 >70m 桌面 / >40m 移动整体 0 DC / 0△）：
 *   1) sculpt.ts：高精有机曲面雕塑合批（暖玉红毯双螺旋玉廊、鎏金鹊桥、门口活态圆宝亲王 & 竹韵公主、
 *      室内汉白玉莲池/三联魔镜金框/翡翠竹影画屏、玉竹机关亭与皇冠幼崽、皇家拍照拱门、仪仗旌旗），
 *      标 userData.mldCamOcc = true，严守身体 ±0.20m 与头顶 1.66m 净空；
 *   2) shaders.ts：5 合 1 电影级自定义 GLSL 奇观（星穹折射水晶球、三生 6 折万花筒魔镜、星河极光苍穹、
 *      三重公转星象仪环+22m 塔顶极光皇冠+神光柱、昼夜暖金轮廓灯带）+ GPU 星尘竹灵粒子 + 活态星钥/全息熊猫仙官。
 * - 玩法与留存闭环：
 *   - 36s 三幕剧《幻境星钥大寻宝 & 皇家祈愿大典》（F 共鸣 + WASD 棱镜聚焦 + 五声阶交响音效）；
 *   - 真钱包消费升舱（5 券皇家星耀场全厅鎏金极光变身 / 3 券星运加护签 / 2 券限定画报框）+ 8 款皇家藏品保底图鉴 + 连签；
 *   - 零黑屏抓帧 + 1080×1440 电影感复古珐琅烫金竖版画报 + 小红书/抖音/朋友圈爆款文案一键复制。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { frontToRoad } from '../../kits/legacy.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import type { ModCtx, ModHud, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { groundHeight } from '../../terrain.ts'
import { createPandaAudio } from './audio.ts'
import flow from './flow.ts'
import {
  createPandaShow,
  createPandaVault,
  PANDA_ACT_TITLES,
  PANDA_ECONOMY,
  PANDA_FORTUNES,
  PANDA_RELICS,
  type PandaFortune,
  type PandaRunReceipt,
  type PandaShow,
} from './gameplay.ts'
import { createPandaHud } from './hud.ts'
import { createFrameSnapper, type PandaFrameId } from './postcard.ts'
import {
  buildPandaSculpt,
  PANDA_KNOCKER,
  PANDA_PHOTO,
  PANDA_STANDARD,
  type VertRange,
} from './sculpt.ts'
import { createPandaShaders, type StarVisual } from './shaders.ts'

export const RIDE_ID = 'europe.panda'
const RIDE_KEYS: readonly ModKey[] = [
  { k: 'F', label: '星钥共鸣' },
  { k: 'A D', label: '棱镜聚焦' },
  { k: 'C', label: '切视角' },
  { k: 'R', label: '回正' },
]

/** 叩门幼崽弹跃动画总时长（秒；匹配 panda.test.mjs 在 0.5s 高点、2.5s 完整归位契约）。 */
const KNOCK_DUR = 2.4
const KNOCK_LIFT = 0.56

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const smooth = (x: number) => {
  const c = clamp01(x)
  return c * c * (3 - 2 * c)
}

interface RangeCache {
  readonly range: VertRange
  readonly rest: Float32Array
}

function captureRange(pos: THREE.BufferAttribute, range: VertRange): RangeCache {
  const rest = new Float32Array(range.count * 3)
  for (let i = 0; i < range.count; i++) {
    const idx = range.start + i
    rest[i * 3] = pos.getX(idx)
    rest[i * 3 + 1] = pos.getY(idx)
    rest[i * 3 + 2] = pos.getZ(idx)
  }
  return { range, rest }
}

/** 仅移动某顶点段的 Y + 可选绕枢轴 Y 旋转（零分配）。 */
function transformRangeY(
  pos: THREE.BufferAttribute,
  cache: RangeCache,
  dy: number,
  yawRad = 0,
): void {
  const { start, count, pivot } = cache.range
  const r = cache.rest
  const c = Math.cos(yawRad)
  const s = Math.sin(yawRad)
  for (let i = 0; i < count; i++) {
    const rx = r[i * 3] - pivot[0]
    const ry = r[i * 3 + 1]
    const rz = r[i * 3 + 2] - pivot[2]
    const idx = start + i
    pos.setXYZ(idx, pivot[0] + rx * c - rz * s, ry + dy, pivot[2] + rx * s + rz * c)
  }
  pos.addUpdateRange(start * 3, count * 3)
  pos.needsUpdate = true
}

/** 仅绕枢轴 Z/X 轻摆迎宾手臂（零分配）。 */
function waveArm(pos: THREE.BufferAttribute, cache: RangeCache, angle: number): void {
  const { start, count, pivot } = cache.range
  const r = cache.rest
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  for (let i = 0; i < count; i++) {
    const rx = r[i * 3] - pivot[0]
    const ry = r[i * 3 + 1] - pivot[1]
    const rz = r[i * 3 + 2]
    const idx = start + i
    pos.setXYZ(idx, pivot[0] + rx * c - ry * s, pivot[1] + rx * s + ry * c, rz)
  }
  pos.addUpdateRange(start * 3, count * 3)
  pos.needsUpdate = true
}

const isVerifyMode = (): boolean => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const site = MLD_SITES.blueCastle
  const baseY = groundHeight(site.x, site.z)
  const ry = frontToRoad(site.x, site.z, site.rot, site.hd)
  const ky = rideHeightK('marcoPlaza')

  // 1) 主雕塑实体网格（1 DC，userData.mldCamOcc = true，必居 group.children[0]）
  const sculpt = buildPandaSculpt({ site, baseY, ry, ky, mobile })
  const mesh = new THREE.Mesh(sculpt.geo, ctx.toon.slot('cutout', sculpt.geo))
  mesh.name = 'europe.panda-sculpt'
  mesh.userData.mldCamOcc = true

  // 2) 5 合 1 GLSL 奇观 + GPU 粒子 + 活态星钥/全息熊猫（2 常态 DC / 3 高潮 DC）
  const shaders = createPandaShaders({
    site: { x: site.x, z: site.z },
    baseY,
    ry,
    ky,
    mobile,
    lampAnchors: sculpt.lampAnchors,
  })

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  group.add(mesh, shaders.group)
  group.userData.exitHook = PANDA_PHOTO
  group.userData.easterEgg = { ...PANDA_KNOCKER, kind: 'panda-knocker' }
  group.userData.budget = {
    dc: 3,
    activeDc: 4,
    tri: sculpt.triangles + shaders.triangles.wonder,
    activeTri: shaders.triangles.active,
    particles: shaders.particleCount,
  }

  // 门外三处实体碰撞圈
  const props = [PANDA_KNOCKER, PANDA_PHOTO, PANDA_STANDARD].map(({ x, z }) => ({
    kind: 'circle' as const,
    x,
    z,
    r: 0.42,
    label: 'europe.panda-dress',
  }))
  ctx.extra.push(...props)

  // 动态顶点区间缓存（零分配逐帧更新）
  const positions = sculpt.geo.getAttribute('position') as THREE.BufferAttribute
  positions.setUsage(THREE.DynamicDrawUsage)
  const headCache = captureRange(positions, sculpt.knockerHead)
  const lidCache = captureRange(positions, sculpt.knockerLid)
  const princeArmCache = captureRange(positions, sculpt.princeArm)
  const princessArmCache = captureRange(positions, sculpt.princessArm)

  // 门前左阶圆宝亲王「皇家礼遇台」交互锚点（避开右侧上客点 (17.75, -60.25) 与出口）
  const concierge = {
    x: site.x + Math.cos(ry) * -1.45 + Math.sin(ry) * 3.75,
    z: site.z - Math.sin(ry) * -1.45 + Math.cos(ry) * 3.75,
  }

  // 3) 经济档案、音效、零黑屏抓帧、珐琅 HUD
  const storage = browserStampStorage()
  const link = createLocalLink(storage)
  const vault = createPandaVault(storage)
  const audio = createPandaAudio()
  const snapper = createFrameSnapper()

  let vipQueued = false
  let blessingQueued = false
  let vipShowcaseUntil = 0 // 皇家星耀场结束后广场延续 45s 鎏金极光秀（全园围观炫耀！）
  let lobbyOpen = false
  let galleryOpen = false
  let lastReceipt: PandaRunReceipt | null = null
  let lastFortune: PandaFortune | null = null
  let lastFeverTriggered = false
  let pendingGalleryAuto = false
  let pendingAutoDelay = 0
  let knockElapsed = Infinity
  let runSeq = 0
  let clock = 0
  let lastNight = 0
  let show: PandaShow | null = null
  let rideElapsed = 0
  let axisX = 0
  let axisY = 0
  let hitSeq = 0
  let lastHitLabel = ''
  let hitLabelAge = 9
  let vipVisual = 0
  let feverVisual = 0
  const mirrorPulse: [number, number, number] = [0, 0, 0]
  let beamState: { active: boolean; age: number; from: [number, number, number]; to: [number, number, number] } | null = null
  const toasts: ModToast[] = []
  const pushToast = (text: string) => toasts.push({ text, prio: 'self' })

  const makeShowcaseReceipt = (): PandaRunReceipt => {
    const snap = vault.snapshot()
    const ownedId = Object.keys(snap.relics).find(id => (snap.relics[id] ?? 0) > 0)
    const relic = PANDA_RELICS.find(r => r.id === ownedId) ?? PANDA_RELICS[0]!
    return {
      score: Math.max(snap.bestScore, 1680),
      grade: snap.bestScore >= 2600 ? 'SSS' : snap.bestScore >= 1800 ? 'S' : 'A',
      maxCombo: Math.max(snap.bestCombo, 8),
      hits: 10,
      perfects: 7,
      goods: 3,
      misses: 2,
      totalNodes: 12,
      accuracy: 0.83,
      vip: snap.vipShows > 0 || vipQueued,
      blessed: false,
      tickets: 0,
      baseTickets: 0,
      vipBonus: 0,
      streakBonus: 0,
      draws: [{ relic, isNew: false, count: snap.relics[relic.id] ?? 1, serial: `PD-${String(snap.serialSeq).padStart(6, '0')}` }],
      topRelic: relic,
      topSerial: `PD-${String(snap.serialSeq).padStart(6, '0')}`,
      achievements: [],
      frameId: snap.selectedFrame,
      streakDays: Math.max(1, snap.streakDays),
      rides: snap.rides,
      balance: link.balance(),
    }
  }

  const refreshLobby = () => {
    if (!lobbyOpen) return
    hud.setLobbyCard({
      balance: link.balance(),
      blessed: blessingQueued,
      vipOwned: vipQueued,
      vault: vault.snapshot(),
    })
  }

  const refreshGallery = () => {
    if (!galleryOpen) return
    const receipt = lastReceipt ?? makeShowcaseReceipt()
    hud.setGalleryModal({
      receipt,
      vault: vault.snapshot(),
      fortune: lastFortune,
      feverTriggered: lastFeverTriggered || receipt.vip,
      sourceCanvas: snapper.getSnapshot(),
    })
  }

  const hud = createPandaHud({
    onBuyVip() {
      if (vipQueued) {
        pushToast('金竹密匙已备好，请入队检票开启皇家星耀场。')
        return
      }
      const res = vault.buyVipPass(link)
      if (!res.ok) {
        pushToast(`奖券不足 · 需 ${PANDA_ECONOMY.VIP_PASS_COST} 券，余 ${res.balance} 券（可叩竹亭或玩小游戏赢券）`)
        refreshLobby()
        return
      }
      vipQueued = true
      vipShowcaseUntil = Math.max(vipShowcaseUntil, clock + 90)
      audio.vipActivate()
      shaders.burst([0, 2.2, 2.8], 0xffbf4d)
      pushToast(`皇家星耀场已开启！余 ${res.balance} 券 · 全厅已切帝王鎏金极光`)
      refreshLobby()
    },
    onToggleBlessing(on) {
      if (on && !blessingQueued) {
        const res = vault.buyBlessing(link)
        if (!res.ok) {
          pushToast(`奖券不足 · 星运加护签需 ${PANDA_ECONOMY.BLESSING_COST} 券，余 ${res.balance} 券`)
          refreshLobby()
          return
        }
        blessingQueued = true
        audio.vipActivate()
        pushToast(`已挂星运加护签！结算多抽 1 枚藏品 · 余 ${res.balance} 券`)
      } else if (!on && blessingQueued) {
        pushToast('本局加护签已生效，登廊结算将自动双抽。')
      }
      refreshLobby()
    },
    onCloseLobby() {
      lobbyOpen = false
      hud.setLobbyCard(null)
    },
    onSelectFrame(frameId: PandaFrameId) {
      const res = vault.unlockFrame(frameId, link)
      if (!res.ok) {
        pushToast(`解锁相框需 ${PANDA_ECONOMY.FRAME_COST} 券，余 ${res.balance} 券`)
        return false
      }
      if (!res.already) {
        audio.relicReveal('SR')
        pushToast(`已永久解锁典藏画报框 · 余 ${res.balance} 券`)
      }
      if (lastReceipt) lastReceipt = { ...lastReceipt, frameId, balance: link.balance() }
      refreshGallery()
      return true
    },
    onRebookVip() {
      if (vipQueued) {
        pushToast('下一班金竹密匙已就绪，请前往入队检票！')
        return true
      }
      const res = vault.buyVipPass(link)
      if (!res.ok) {
        pushToast(`奖券不足 · 需 ${PANDA_ECONOMY.VIP_PASS_COST} 券，余 ${res.balance} 券`)
        return false
      }
      vipQueued = true
      vipShowcaseUntil = Math.max(vipShowcaseUntil, clock + 90)
      audio.vipActivate()
      shaders.burst([0, 2.2, 2.8], 0xffbf4d)
      pushToast(`已备好下一班皇家星耀场！余 ${res.balance} 券`)
      refreshGallery()
      return true
    },
    onCloseGallery() {
      galleryOpen = false
      hud.setGalleryModal(null)
    },
  })

  // ── 空间距离与乘坐态判定 ──
  const riding = (): boolean => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const nearKnocker = () => !ctx.blocked() && Math.hypot(ctx.player.x - PANDA_KNOCKER.x, ctx.player.z - PANDA_KNOCKER.z) <= 1.75
  const nearPhoto = () => !ctx.blocked() && Math.hypot(ctx.player.x - PANDA_PHOTO.x, ctx.player.z - PANDA_PHOTO.z) <= 2.1
  const nearConcierge = () => !ctx.blocked() && Math.hypot(ctx.player.x - concierge.x, ctx.player.z - concierge.z) <= 1.85

  const visibility = () => {
    const range = mobile ? 40 : 70
    const d = Math.min(
      Math.hypot(ctx.player.x - site.x, ctx.player.z - site.z),
      Math.hypot(ctx.player.x - PANDA_KNOCKER.x, ctx.player.z - PANDA_KNOCKER.z),
    )
    group.visible = d <= range
  }
  visibility()

  const worldToLocal = (wx: number, wy: number, wz: number): [number, number, number] => {
    const dx = wx - site.x
    const dz = wz - site.z
    const c = Math.cos(-ry)
    const s = Math.sin(-ry)
    return [dx * c + dz * s, (wy - baseY) / Math.max(0.01, ky), -dx * s + dz * c]
  }

  const triggerKnock = (): boolean => {
    const dist = Math.hypot(ctx.player.x - PANDA_KNOCKER.x, ctx.player.z - PANDA_KNOCKER.z)
    if (knockElapsed === Infinity) knockElapsed = 0
    audio.knock(dist)
    shaders.burst(worldToLocal(PANDA_KNOCKER.x, groundHeight(PANDA_KNOCKER.x, PANDA_KNOCKER.z) + 1.25, PANDA_KNOCKER.z), 0x48cfa8)
    const res = vault.recordKnock(link, Math.floor((clock + 1) * 1000) + runSeq * 97 + 17)
    lastFortune = res.fortune
    if (res.firstToday) {
      pushToast(`叩响玉竹亭！圆宝幼崽赠 ${res.granted} 券（连签第 ${res.streakDays} 天）· 「${res.fortune.tier}」${res.fortune.verse}`)
    } else {
      pushToast(`「${res.fortune.tier}」${res.fortune.verse} — ${res.fortune.tip}`)
    }
    return true
  }

  const finishShow = () => {
    if (!show) return
    const summary = show.summary()
    const wasVip = show.vip
    const wasBlessed = blessingQueued
    lastFeverTriggered = summary.feverTriggered || wasVip
    const receipt = vault.settleRun(summary, { vip: wasVip, blessed: wasBlessed, seed: 0x50414e + runSeq * 7919 }, link)
    lastReceipt = receipt
    vipQueued = false
    blessingQueued = false
    if (wasVip || summary.feverTriggered) vipShowcaseUntil = Math.max(vipShowcaseUntil, clock + 45)
    audio.relicReveal(receipt.topRelic.rarity)
    const drawText = receipt.draws.map(d => `${d.relic.rarity}·${d.relic.name}${d.isNew ? '(新)' : ''}`).join(' + ')
    pushToast(`熊猫城堡 ${receipt.grade} 级 · 得 ${receipt.score} 分 +${receipt.tickets} 券 · 获「${drawText}」`)
    show = null
    rideElapsed = 0
    axisX = 0
    axisY = 0
    beamState = null
    hud.setRideHud(null)
    pendingGalleryAuto = true
    pendingAutoDelay = 1.4
  }

  // ── ?verify 探针（便于自动化视觉验收与回归测试） ──
  if (isVerifyMode()) {
    ;(globalThis as Record<string, unknown>).__mldPanda = {
      getState: () => ({
        visible: group.visible,
        riding: riding(),
        vipQueued,
        blessingQueued,
        vipVisual: +vipVisual.toFixed(2),
        feverVisual: +feverVisual.toFixed(2),
        lobbyOpen,
        galleryOpen,
        balance: link.balance(),
        vault: vault.snapshot(),
        budget: group.userData.budget,
      }),
      openLobby: () => {
        lobbyOpen = true
        galleryOpen = false
        hud.setGalleryModal(null)
        refreshLobby()
      },
      openGallery: (grantDemo = false) => {
        if (grantDemo && link.balance() < 10) link.grantTickets(10, 'panda.verify')
        lastFortune = lastFortune ?? PANDA_FORTUNES[0]!
        lastFeverTriggered = true
        lobbyOpen = false
        hud.setLobbyCard(null)
        snapper.grabNow(() => {
          galleryOpen = true
          refreshGallery()
        })
      },
      setVipShowcase: (on: boolean) => {
        vipShowcaseUntil = on ? clock + 300 : 0
        vipVisual = on ? 1 : 0
        feverVisual = on ? 0.95 : 0
        if (on) shaders.burst([0, 2.1, -0.9], 0xffbf4d)
      },
      triggerKnock: () => triggerKnock(),
      closePanels: () => {
        lobbyOpen = false
        galleryOpen = false
        hud.setLobbyCard(null)
        hud.setGalleryModal(null)
      },
    }
  }

  const starVisuals: StarVisual[] = []

  return {
    group,
    busy: riding,
    steer: () => (riding() ? '聚焦星镜' : null),
    axis(x, y) {
      axisX = x
      axisY = y
    },
    keys: () => (riding() ? RIDE_KEYS : null),
    hud(): ModHud | null {
      if (riding()) {
        if (!show) return { prompt: '踏入熊猫幻境 · 准备星钥共鸣', act: '共鸣' }
        const actTitle = PANDA_ACT_TITLES[show.act] ?? '竹影寻光'
        const feverTag = show.feverActive ? ' · 极光盛典' : ''
        return {
          prompt: `${actTitle}${feverTag} · F 星钥共鸣（连击 ×${show.combo}）`,
          act: '共鸣',
        }
      }
      if (nearKnocker()) {
        return vault.canDailyKnock()
          ? { prompt: `竹节门环 · 每日首叩赠 ${PANDA_ECONOMY.KNOCK_DAILY_REWARD} 券`, act: '叩门' }
          : { prompt: '竹节门环 · 抽熊猫灵签', act: '叩门' }
      }
      if (nearConcierge()) {
        return vipQueued
          ? { prompt: '圆宝亲王 · 金竹密匙已备好，请入队登廊', act: '礼遇' }
          : { prompt: `圆宝亲王 · 皇家星耀场 (${PANDA_ECONOMY.VIP_PASS_COST} 券)`, act: '礼遇' }
      }
      if (nearPhoto()) {
        return {
          prompt: lastReceipt ? '皇家拍照亭 · 领取 1080×1440 典藏画报' : '皇家拍照亭 · 熊猫城堡纪念画报',
          act: '画报',
        }
      }
      return null
    },
    interact() {
      if (riding()) {
        if (!show) return true
        const res = show.trigger(rideElapsed)
        if (res.hit) {
          audio.resonate(res.combo, res.grade, res.focused)
          if (res.node.kind === 'mirror' && res.node.mirrorIndex !== undefined) {
            audio.mirrorChime(res.node.mirrorIndex)
            mirrorPulse[res.node.mirrorIndex] = 1
          }
          if (res.feverTriggered) {
            audio.feverBloom()
            shaders.burst([0, 2.2, -0.9], 0xffbf4d)
            pushToast('三生魔镜极光绽放！全厅星河盛典开启')
          }
          shaders.burst(res.node.pos, res.grade === 'perfect' ? 0xffbf4d : 0x48cfa8)
          const fromLocal = worldToLocal(ctx.player.x, baseY + 1.8, ctx.player.z)
          beamState = {
            active: true,
            age: 0,
            from: fromLocal,
            to: [res.node.pos[0], res.node.pos[1], res.node.pos[2]],
          }
          hitSeq++
          lastHitLabel = res.grade === 'perfect'
            ? (res.focused ? '神韵金绝 +50%' : '金韵完美')
            : '星钥合拍'
          hitLabelAge = 0
        } else if (res.ripple) {
          audio.ripple()
          hitSeq++
          lastHitLabel = '星尘涟漪'
          hitLabelAge = 0
        }
        return true
      }
      if (nearKnocker()) return triggerKnock()
      if (nearConcierge()) {
        lobbyOpen = !lobbyOpen
        if (lobbyOpen) {
          galleryOpen = false
          hud.setGalleryModal(null)
          refreshLobby()
        } else {
          hud.setLobbyCard(null)
        }
        return true
      }
      if (nearPhoto()) {
        lobbyOpen = false
        hud.setLobbyCard(null)
        pendingGalleryAuto = false
        if (snapper.getSnapshot()) {
          galleryOpen = true
          refreshGallery()
        } else {
          snapper.grabNow(() => {
            galleryOpen = true
            refreshGallery()
          })
          if (typeof document === 'undefined') galleryOpen = true
        }
        return true
      }
      return false
    },
    step(dt, t = clock + dt, night = lastNight) {
      const safeDt = Number.isFinite(dt) && dt >= 0 ? Math.min(dt, 0.25) : 0
      clock = Number.isFinite(t) ? t : clock + safeDt
      lastNight = Number.isFinite(night) ? clamp01(night) : lastNight
      visibility()

      // 离远自动收起门前票根
      if (lobbyOpen && Math.hypot(ctx.player.x - concierge.x, ctx.player.z - concierge.z) > 3.6) {
        lobbyOpen = false
        hud.setLobbyCard(null)
      }

      // 叩门探头动画（即使在单测里传 step(0.5) / step(2) 也要精准生效，不受 safeDt 0.25 截断！）
      const rawDt = Number.isFinite(dt) && dt > 0 ? dt : 0
      if (knockElapsed !== Infinity) {
        knockElapsed += rawDt
        const f = Math.max(0, Math.min(1, knockElapsed / 0.45, (KNOCK_DUR - knockElapsed) / 0.6))
        const ease = smooth(f)
        positions.clearUpdateRanges()
        transformRangeY(positions, headCache, KNOCK_LIFT * ease, Math.sin(ease * Math.PI * 1.5) * 0.24)
        transformRangeY(positions, lidCache, 0.24 * ease, ease * 0.9)
        if (knockElapsed >= KNOCK_DUR) {
          knockElapsed = Infinity
          transformRangeY(positions, headCache, 0, 0)
          transformRangeY(positions, lidCache, 0, 0)
        }
      }

      if (!group.visible && !riding()) return

      // 门口圆宝亲王 & 竹韵公主柔和迎宾挥手动画（每帧只改 168 顶点，0 额外 DC）
      if (group.visible && safeDt > 0) {
        if (knockElapsed === Infinity) positions.clearUpdateRanges()
        const wave = Math.sin(clock * 2.1) * 0.16
        waveArm(positions, princeArmCache, wave)
        waveArm(positions, princessArmCache, -wave * 0.85)
      }

      // 乘坐段三幕剧步进
      if (riding()) {
        if (lobbyOpen) {
          lobbyOpen = false
          hud.setLobbyCard(null)
        }
        if (galleryOpen) {
          galleryOpen = false
          hud.setGalleryModal(null)
        }
        pendingGalleryAuto = false
        if (!show) {
          runSeq++
          rideElapsed = 0
          snapper.clear()
          show = createPandaShow({
            vip: vipQueued,
            blessed: blessingQueued,
            seed: 0x50414e + runSeq * 3571,
            duration: rideDuration(60),
          })
          if (vipQueued) {
            audio.vipActivate()
            shaders.burst([0, 2.2, -0.9], 0xffbf4d)
          }
        }
        show.setAim(axisX, axisY, safeDt)
        rideElapsed += safeDt
        const events = show.step(rideElapsed, safeDt)
        for (const ev of events) {
          if (ev.type === 'fever') {
            audio.feverBloom()
            shaders.burst([0, 2.2, -0.9], 0xffbf4d)
            pushToast('极光穹顶绽放！全厅星河盛典开启')
          } else if (ev.type === 'photo-moment') {
            snapper.arm()
          }
        }
        hitLabelAge += safeDt

        // 寻找下一枚临近节点供底部星钥韵律尺显示
        let rhythm: { progress: number; aimX: number; focused: boolean } | null = null
        let bestDelta = Infinity
        starVisuals.length = 0
        for (let i = 0; i < show.nodes.length; i++) {
          const n = show.nodes[i]!
          const remain = n.hitT - rideElapsed
          const active = n.state === 'active' || (n.state === 'pending' && remain <= 1.8 && remain >= -0.6)
          const ringScale = active ? clamp01(1 - remain / 1.8) : 0
          if (n.state === 'active' && Math.abs(remain) < bestDelta) {
            bestDelta = Math.abs(remain)
            rhythm = { progress: clamp01(1 - (remain + 0.55) / 2.35), aimX: show.aimX, focused: show.focused }
          }
          starVisuals.push({
            id: i,
            pos: n.pos,
            active: n.state === 'active' || n.state === 'perfect' || n.state === 'good',
            ringScale,
            state: n.state,
            focused: show.focused && n.state === 'active',
          })
        }
        hud.setRideHud({
          actTitle: PANDA_ACT_TITLES[show.act] ?? '竹影寻光',
          vip: show.vip,
          score: show.score,
          combo: show.combo,
          fever: show.fever,
          feverActive: show.feverActive,
          rhythm,
          hit: hitLabelAge < 0.75 && lastHitLabel ? { label: lastHitLabel, seq: hitSeq } : null,
        })
      } else if (show) {
        finishShow()
      } else if (pendingGalleryAuto && !ctx.blocked()) {
        pendingAutoDelay -= safeDt
        if (pendingAutoDelay <= 0) {
          pendingGalleryAuto = false
          galleryOpen = true
          refreshGallery()
        }
      }

      // 视觉状态平滑插值与着色器 uniform 驱动
      const targetVip = (show?.vip || vipQueued || clock < vipShowcaseUntil) ? 1 : 0
      const targetFever = show ? show.auroraIntensity : (clock < vipShowcaseUntil ? 0.75 : 0)
      const kLerp = 1 - Math.exp(-safeDt * 3.5)
      vipVisual += (targetVip - vipVisual) * kLerp
      feverVisual += (targetFever - feverVisual) * kLerp
      for (let i = 0; i < 3; i++) mirrorPulse[i] = Math.max(0, mirrorPulse[i]! - safeDt * 1.8)
      if (beamState?.active) {
        beamState.age += safeDt
        if (beamState.age >= 0.42) beamState.active = false
      }

      shaders.update({
        time: clock,
        night: lastNight,
        vip: vipVisual,
        fever: feverVisual,
        combo: show?.combo ?? 0,
        aimX: show?.aimX ?? 0,
        riding: riding(),
        mirrorPulse,
        stars: show ? starVisuals : [],
        beam: beamState,
      }, safeDt)
    },
    takeToast() {
      return toasts.shift() ?? null
    },
    reset() {
      knockElapsed = Infinity
      positions.clearUpdateRanges()
      transformRangeY(positions, headCache, 0, 0)
      transformRangeY(positions, lidCache, 0, 0)
      waveArm(positions, princeArmCache, 0)
      waveArm(positions, princessArmCache, 0)
      show = null
      rideElapsed = 0
      axisX = 0
      axisY = 0
      beamState = null
      lobbyOpen = false
      galleryOpen = false
      pendingGalleryAuto = false
      hud.setRideHud(null)
      hud.setLobbyCard(null)
      hud.setGalleryModal(null)
      toasts.length = 0
    },
    dispose() {
      for (const prop of props) {
        const i = ctx.extra.indexOf(prop)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      audio.dispose()
      snapper.dispose()
      hud.dispose()
      shaders.dispose()
      sculpt.geo.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
