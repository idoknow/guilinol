/**
 * 蹦极跳 `pacific.bungee`（南太平洋）V3 顶级游乐项目插件。
 *
 * 架构闭环（全部收口在本目录，零侵入共享文件）：
 * - 3D 雕塑与特效（scene.ts）：63 m 塔顶战神双翼羽冠 + 悬空玻璃绝壁板 + 湖心勇者靶心涟漪坛与 4 座 Tiki 火盆 +
 *   南洋雕木茅草排队廊道 + 回弹战鼓铜钟（敲响窜顶声波金环）+ 极跃冲印吧（3D 实时海报画框）+
 *   乘坐段 5 座自转空中火环 / 熔金弹性主绳 / 8 m 黄金水冠 + 1 DC GPU 粒子引擎；
 * - 五幕心跳玩法（gameplay.ts + seat.ts）：接管 flow.seat / steer / axis / interact / keys，
 *   支持 4 档消费加注（glol-link 共用奖券钱包）、绝壁脉搏起跳、WASD 空中穿环、厘米级蜻蜓点水定格抓拍、
 *   高 G 弹性双回弹空中特技、无断档回收艇凯旋入港；
 * - 主动镜头动力学：自由落体 FOV 冲刺（+20°）、点水 0.35 s 焦距定格、风切微震与滑翔滚转，离座 / 复位 100% 复原；
 * - 留存与社交裂变（poster.ts + ui.ts）：900×1200 三版式电影级典藏纪念海报（含 WebGL 实景抓拍与版画兜底）、
 *   一键存图与炫耀战报、固定单屏四 Tab 冲印馆（海报/选档/拖尾与图鉴/英雄榜）与 9 声部程序化 WebAudio（audio.ts）。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import type { ModCtx, ModHud, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import type { ParkPlayer } from '../../player.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { groundHeight, WATER_Y } from '../../terrain.ts'
import { createBungeeAudio } from './audio.ts'
import {
  BG_RY,
  BUNGEE_FRAMES,
  BUNGEE_TIERS,
  BUNGEE_TRAILS,
  bungeeTier,
  computeTowerGeom,
  dropAnchorWorld,
  TOWER_FX,
  TOWER_FZ,
  towerToWorld,
  type BungeeFrameId,
  type BungeeTierId,
  type BungeeTrailId,
} from './constants.ts'
import flow from './flow.ts'
import {
  createBungeeProfile,
  createBungeeSession,
  type BungeePhase,
  type BungeeRunSummary,
  type BungeeSession,
  type BungeeState,
} from './gameplay.ts'
import {
  deriveArch,
  deriveExitGate,
  MOD_LABEL,
  pickBell,
  pickPhoto,
  pickShades,
  RIDE_ID,
  type PlaceCtx,
  type XZ,
} from './layout.ts'
import { buildShareCopy, captureWebglFrame, downloadPosterPng, renderBungeePoster } from './poster.ts'
import { createBungeeScene } from './scene.ts'
import { createBungeeRun, LIFT_S, UNSEAT_AFTER_S } from './run.ts'
import { bungeeLive, bungeeOrbitYaw, createBungeeSeat } from './seat.ts'
import { createBungeeUI, type BungeePavilionData, type PavilionTab } from './ui.ts'
import { claimKeys } from '../../../keys.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const
const BELL_NEAR_M = 2.4
const PHOTO_NEAR_M = 2.8
const COS_RY = Math.cos(BG_RY)
const SIN_RY = Math.sin(BG_RY)

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const rotXZ = (x: number, z: number): readonly [number, number] => [x * COS_RY + z * SIN_RY, -x * SIN_RY + z * COS_RY]

function dayKeyNow(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 台口：F 由宿主红签「F 纵身跃下」给，底栏不重复。 */
const RIDE_KEYS_LEDGE: readonly ModKey[] = [
  { k: '1 2 3 4', label: '切挑战档' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]

/** 开场（笼爬升 / 走台口）：只能选档、看风景。 */
const RIDE_KEYS_INTRO: readonly ModKey[] = [
  { k: '1 2 3 4', label: '切挑战档' },
  { k: 'C', label: '换视角' },
]

const RIDE_KEYS_AIR: readonly ModKey[] = [
  { k: 'W A S D', label: '空中滑翔' },
  { k: 'F', label: '点水 · 特技' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]

const PAVILION_KEYS: readonly ModKey[] = [{ k: 'Esc', label: '关闭冲印馆' }]

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const baseY = groundHeight(TOWER_FX, TOWER_FZ)
  bungeeLive.baseY = baseY
  const geom = computeTowerGeom(baseY)
  const drop = dropAnchorWorld(baseY)
  // 玩家这一趟的升降笼 / 回收艇编排：艇候位取吊点侧方 7 m 的水面（让开落点，又在镜头里）
  const standby = (
    [
      [0, 7],
      [0, -7],
      [7, 0],
    ] as const
  )
    .map(([ox, oz]) => [drop.anchor[0] + ox, drop.anchor[2] + oz] as const)
    .find(([x, z]) => isWater(x, z) && isWater(x + 2, z) && isWater(x - 2, z) && isWater(x, z + 2) && isWater(x, z - 2)) ?? [drop.anchor[0], drop.anchor[2] + 7]
  const run = createBungeeRun({ wait: [drop.anchor[0], drop.anchor[2]], dock: drop.pierWait, standby: [standby[0], standby[1]] })
  bungeeLive.run = run
  const crownWorld = towerToWorld(baseY, 0, geom.ty + 4.5, geom.tz + 2.0)

  // 按碰撞表推导牌坊 / 出口闸 / 铜钟 / 冲印吧 / 排队廊道落点
  const placed: MldObstacle[] = []
  const pc: PlaceCtx = {
    edgeDist,
    blocked: (x, z, r) => insideObstacle(x, z, r, [...ctx.extra, ...placed]) !== null,
    water: isWater,
  }
  const arch = deriveArch(ctx.extra)
  const gate = deriveExitGate(ctx.extra)
  const bell = arch ? pickBell(pc, arch) : null
  const photo = gate ? pickPhoto(pc, gate, bell ? [[bell.x, bell.z] as XZ] : []) : null
  const shades = pickShades(ctx.extra, pc, arch, mobile ? 1 : 2, [
    ...(bell ? [[bell.x, bell.z] as XZ] : []),
    ...(photo ? [[photo.x, photo.z] as XZ] : []),
  ])

  const scene = createBungeeScene(ctx, { arch, gate, bell, photo, shades })
  ctx.extra.push(...scene.ownObstacles)

  const group = scene.group
  group.name = `mod:${RIDE_ID}`
  group.userData.exitHook = photo ? { x: photo.x, z: photo.z, yaw: photo.ry, kind: 'photo' } : null
  group.userData.easterEgg = bell ? { x: bell.x, z: bell.z, kind: 'rebound-rope-bell' } : null
  group.userData.bungeeStats = scene.stats

  const storage = browserStampStorage()
  const link = createLocalLink(storage)
  const profile = createBungeeProfile(storage)
  const audio = createBungeeAudio()

  // ── 业务与运行态 ──
  const toasts: ModToast[] = []
  let session: BungeeSession | null = null
  let sessionFinalized = false
  let sessionTierPaid = false
  let activeTier: BungeeTierId = profile.get().selectedTier
  let previewState: BungeeState | null = null
  let previewTier: BungeeTierId | null = null
  let previewCam: { readonly eye: readonly [number, number, number]; readonly target: readonly [number, number, number]; readonly fov: number } | null = null
  let rounds = 0
  let axisX = 0
  let axisY = 0
  let clock = 0
  let lastNight = 0
  let bellAt = -10
  let bellHits = 0
  let kissAt = -10
  let shutterFlash = 0
  let captureLabel: string | null = null
  let heartAcc = 0
  let glassCracked = false
  let diveSnapTaken = false
  let latestSnapshot: HTMLCanvasElement | null = null
  let latestRun: BungeeRunSummary | null = profile.get().recentRuns[0] ?? null
  let latestPoster: HTMLCanvasElement | null = null

  // ── 主动镜头状态（只读 ParkPlayer.camera，离开 100% 复原） ──
  const pl = ctx.player as unknown as Partial<ParkPlayer>
  const cam = pl.camera ?? null
  let camOwned = false
  let camBaseFov = cam ? cam.fov : 62
  let camCurFov = camBaseFov

  const restoreCamera = () => {
    if (!camOwned || !cam) return
    cam.fov = camBaseFov
    cam.updateProjectionMatrix()
    camOwned = false
    camCurFov = camBaseFov
  }

  const trailOf = (id: BungeeTrailId) => BUNGEE_TRAILS.find(t => t.id === id) ?? BUNGEE_TRAILS[0]

  const rebuildPoster = (run: BungeeRunSummary | null): HTMLCanvasElement | null => {
    if (!run || typeof document === 'undefined') return null
    const p = profile.get()
    const rank = profile.getRank(p.xp)
    const canvas = renderBungeePoster({
      summary: run,
      rankName: rank.name,
      streak: p.streak,
      frameId: p.equippedFrame,
      snapshot: latestSnapshot,
      capturedAt: new Date(),
    })
    latestPoster = canvas
    scene.setBoothPoster(canvas)
    return canvas
  }

  // 若已有历史战绩，先渲染到 3D 冲印吧画框，让玩家走近就有成就感（仅在浏览器端）
  if (latestRun && typeof document !== 'undefined') rebuildPoster(latestRun)

  const pavilionData = (): BungeePavilionData => {
    const p = profile.get()
    return {
      profile: p,
      balance: link.balance(),
      rank: profile.getRank(p.xp),
      daily: profile.getDailyChallenge(dayKeyNow()),
      leaderboard: profile.getLeaderboard(),
      latestRun,
      posterCanvas: latestPoster,
    }
  }

  const pickTier = (id: BungeeTierId, quiet = false) => {
    const t = bungeeTier(id)
    if (t.cost > 0 && link.balance() < t.cost) {
      if (!quiet) toasts.push(`奖券不足：${t.name}需 ${t.cost} 券（当前余 ${link.balance()} 券）`)
      return
    }
    profile.selectTier(id)
    activeTier = id
    // 若正在起跳前绝壁倒数且未扣费，实时切换本次会话的档位规格
    if (session && !sessionTierPaid && session.state().phase === 'ledge') {
      const r = ctx.ride?.()
      session = createBungeeSession({
        tier: activeTier,
        seed: (rounds + 1) * 7919 + ((r?.slot ?? 0) | 0),
        dropHeightM: drop.dropHeightM,
        night: lastNight >= 0.45,
        streak: profile.get().streak,
        paidCost: 0,
        slot: r?.slot ?? 0,
      })
      bungeeLive.state = session.state()
      glassCracked = false
    }
    if (!quiet) toasts.push(`已选「${t.name}」${t.cost > 0 ? `（起跳扣 ${t.cost} 券 · ${t.rewardMult}×回报）` : '（免费体验）'}`)
    if (ui.pavilionOpen) ui.updatePavilion(pavilionData())
  }

  const ui = createBungeeUI({
    onSelectTier: id => pickTier(id),
    onAction: () => {
      if (session) session.triggerAction()
    },
    onPickFrame: (id: BungeeFrameId) => {
      const res = profile.unlockOrEquipFrame(id, link)
      const frameName = BUNGEE_FRAMES.find(f => f.id === id)?.name ?? id
      if (!res.ok) {
        toasts.push(res.reason || `${frameName}奖券不足`)
      } else {
        audio.coinWin(false)
        toasts.push(`版式已切换：${frameName}`)
        rebuildPoster(latestRun)
      }
      ui.updatePavilion(pavilionData())
    },
    onPickTrail: (id: BungeeTrailId) => {
      const res = profile.unlockOrEquipTrail(id, link)
      const trailName = trailOf(id).name
      if (!res.ok) {
        toasts.push(res.reason || `${trailName}奖券不足`)
      } else {
        audio.coinWin(false)
        toasts.push(`空中尾焰已装备：${trailName}`)
      }
      ui.updatePavilion(pavilionData())
    },
    onDownloadPoster: () => {
      const c = latestPoster ?? rebuildPoster(latestRun)
      if (!c || !latestRun) {
        toasts.push('完成一跳即可冲印专属高清大片')
        return
      }
      downloadPosterPng(c, `merryland-bungee-${latestRun.serialNo.replace('#', '')}.png`)
      audio.coinWin(false)
      toasts.push('高清纪念海报已保存')
    },
    onCopyShare: () => {
      if (!latestRun) {
        toasts.push('先体验一跳即可生成炫耀战报')
        return
      }
      const rank = profile.getRank(profile.get().xp)
      const text = buildShareCopy(latestRun, rank.name)
      const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
      if (clip && typeof clip.writeText === 'function') {
        void clip.writeText(text).then(
          () => toasts.push('战报文案已复制，直接发小红书 / 朋友圈'),
          () => toasts.push('已生成战报文案'),
        )
      } else {
        toasts.push('已生成战报文案')
      }
    },
    onClosePavilion: () => {
      ui.closePavilion()
    },
  })

  // ── 键位监听：seating/ledge 阶段按 1-4 快速切挑战档 ──
  const rideNow = () => ctx.ride?.()
  const isSeating = () => {
    const r = rideNow()
    return !!r && r.id === RIDE_ID && r.stage === 'seating'
  }
  const isRiding = () => {
    const r = rideNow()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const canPickTierNow = () => isSeating() || (isRiding() && !session) || (isRiding() && !!session && !sessionTierPaid && session.state().phase === 'ledge')

  const offKeys = claimKeys('pacific.bungee', {
    tier: 'ride',
    codes: ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4'],
    active: () => canPickTierNow(),
    down: e => {
      const idx = Number(e.code.slice(-1)) - 1
      const tier = BUNGEE_TIERS[idx]
      if (tier) pickTier(tier.id)
    },
  })

  // ── 铃铛与冲印吧地面互动判定（任何乘坐 / 上座 / 预览态一律严禁弹出地面提示） ──
  const inAnyRide = () => isSeating() || isRiding() || !!previewState
  const nearBell = () => !!bell && !ctx.blocked() && !inAnyRide() && Math.hypot(ctx.player.x - bell.x, ctx.player.z - bell.z) < BELL_NEAR_M
  const nearPhoto = () => !!photo && !ctx.blocked() && !inAnyRide() && Math.hypot(ctx.player.x - photo.x, ctx.player.z - photo.z) < PHOTO_NEAR_M

  const triggerBell = () => {
    bellHits++
    bellAt = clock
    scene.emitCrownSpark()
    audio.bellWave(0)
    const bless = profile.claimBellBlessing(dayKeyNow(), link)
    if (bless.ok && bless.tickets > 0) {
      audio.coinWin(false)
      toasts.push(`战鼓铜铃响彻云端！声波直冲 63m 塔冠 · 每日勇气祈福 +${bless.tickets} 券`)
    } else {
      toasts.push(
        bellHits % 2
          ? '铜铃一响，金色声波顺着蹦极塔直窜 63m 塔冠！'
          : '塔冠星火回弹落下，南洋海风捎来勇者回音。',
      )
    }
  }

  // ── 乘坐会话启停 ──
  const ringWorld = (lx: number, lz: number, depthM: number): readonly [number, number, number] => {
    const [ox, oz] = rotXZ(lx, lz)
    return [drop.anchor[0] + ox, Math.max(WATER_Y + 0.6, drop.anchor[1] - depthM), drop.anchor[2] + oz]
  }

  const startSession = () => {
    const r = rideNow()
    const p = profile.get()
    activeTier = p.selectedTier
    // 若余额已不够此前选中的档，自动回落免费档并提示
    const chosen = bungeeTier(activeTier)
    if (chosen.cost > 0 && link.balance() < chosen.cost) {
      activeTier = 'free'
      profile.selectTier('free')
      toasts.push('奖券不足，本跳自动切回免费体验档（赢高分即可赚券）')
    }
    rounds++
    sessionFinalized = false
    sessionTierPaid = false
    glassCracked = false
    diveSnapTaken = false
    kissAt = -10
    heartAcc = 0
    latestSnapshot = null
    captureLabel = null
    session = createBungeeSession({
      tier: activeTier,
      seed: rounds * 7919 + ((r?.slot ?? 0) | 0) * 131 + Math.floor(clock * 17),
      dropHeightM: drop.dropHeightM,
      night: lastNight >= 0.45,
      streak: p.streak,
      paidCost: 0,
      slot: r?.slot ?? 0,
    })
    bungeeLive.active = true
    bungeeLive.state = session.state()
  }

  const chargeTierOnLeap = () => {
    if (sessionTierPaid || !session) return
    sessionTierPaid = true
    const t = bungeeTier(activeTier)
    if (t.cost <= 0) return
    const left = link.spendTickets(t.cost, 'merryland:pacific.bungee')
    if (left === null) {
      activeTier = 'free'
      profile.selectTier('free')
      toasts.push('余额变动，本跳按免费体验档结算')
      return
    }
    audio.coinWin(false)
  }

  const finishSession = () => {
    if (!session || sessionFinalized) return
    sessionFinalized = true
    const raw = session.finalize()
    const t = bungeeTier(activeTier)
    const paid = sessionTierPaid ? t.cost : 0
    const summary: BungeeRunSummary =
      raw.tier === activeTier
        ? { ...raw, netProfit: raw.ticketsWon - paid }
        : { ...raw, tier: activeTier, netProfit: raw.ticketsWon - paid }
    const rec = profile.recordRun(summary, link, dayKeyNow())
    latestRun = summary
    // 至尊档自动临时用黑金战神版式冲印大片（未解锁也可享受当次尊享成片）
    if (summary.tier === 'sovereign' && typeof document !== 'undefined') {
      const p = profile.get()
      const rank = profile.getRank(p.xp)
      latestPoster = renderBungeePoster({
        summary,
        rankName: rank.name,
        streak: p.streak,
        frameId: 'blackgold',
        snapshot: latestSnapshot,
        capturedAt: new Date(),
      })
      scene.setBoothPoster(latestPoster)
    } else {
      rebuildPoster(summary)
    }
    audio.coinWin(summary.grade === 'SSS' || summary.grade === 'SS' || summary.tier === 'sovereign')
    const extras: string[] = []
    if (rec.rankUp) extras.push(`晋升「${profile.getRank(profile.get().xp).name}」`)
    if (rec.dailyCompleted) extras.push('今日特训达成')
    if (rec.unlockedAlbum.length > 0) extras.push(`新图鉴×${rec.unlockedAlbum.length}`)
    const tail = extras.length ? ` · ${extras.join(' · ')}` : ''
    toasts.push(
      `${summary.grade} 级 · ${summary.score} 分 · 贴水 ${summary.clearanceM.toFixed(2)}m · 奖券 +${rec.ticketsGranted}${tail}（下岸到冲印吧按 F 领高清大片）`,
    )
  }

  const stopSession = () => {
    if (session && !sessionFinalized) finishSession()
    session = null
    bungeeLive.active = false
    bungeeLive.state = null
    axisX = 0
    axisY = 0
    ui.setRideHud(null)
    restoreCamera()
  }

  // ── 距离剔除关键点 ──
  const keys: XZ[] = [
    [TOWER_FX, TOWER_FZ],
    [drop.anchor[0], drop.anchor[2]],
    ...(bell ? [[bell.x, bell.z] as XZ] : []),
    ...(photo ? [[photo.x, photo.z] as XZ] : []),
    ...shades.map(s => [s.x, s.z] as XZ),
  ]
  if (arch) keys.push([arch.x, arch.z])
  const hideM = HIDE_M[ctx.tier]

  // ── ?verify 探针与自动化验收钩子 ──
  const verify = (() => {
    try {
      return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
    } catch {
      return false
    }
  })()

  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldBungee = {
      stats: () => scene.stats,
      spots: () => ({ tower: [TOWER_FX, TOWER_FZ], drop: drop.anchor, bell, photo, shades, arch, gate }),
      /** NPC 站进本项目栏板 / 闸柱 / 围合碰撞体（r = 人体半径）：穿模体检。 */
      npcHits: (r = 0.2) => {
        const own = ctx.extra.filter(o => o.label.includes(RIDE_ID) || o.label === MOD_LABEL)
        const out: { id: number; act: string; x: number; z: number; hit: string }[] = []
        for (const a of ctx.agents) {
          if (Math.hypot(a.x - TOWER_FX, a.z - TOWER_FZ) > 40) continue
          const hit = insideObstacle(a.x, a.z, r, own)
          if (hit) out.push({ id: a.id, act: String(a.activity), x: +a.x.toFixed(2), z: +a.z.toFixed(2), hit })
        }
        return out
      },
      obstacles: () => ctx.extra.filter(o => o.label.includes(RIDE_ID) || o.label === MOD_LABEL),
      agentsNear: () =>
        ctx.agents
          .filter(a => Math.hypot(a.x - TOWER_FX, a.z - TOWER_FZ) <= 40)
          .map(a => [a.id, String(a.activity), +a.x.toFixed(2), +a.z.toFixed(2)]),
      state: () => ({
        riding: isRiding(),
        seating: isSeating(),
        pavilionOpen: ui.pavilionOpen,
        balance: link.balance(),
        tier: activeTier,
        profile: profile.get(),
        session: session?.state() ?? previewState,
        latestRun,
        hasPoster: !!latestPoster,
        run: { cageK: run.cageK, boat: [run.boatX, run.boatZ], introT: run.introT, landT: run.landT, hideDemo: run.hideDemo },
      }),
      openPavilion: (tab: PavilionTab = 'poster') => {
        if (!latestRun) {
          // 验收直开海报页时若暂无记录，跑一局确定性 SSS 示范以便验海报与四 Tab
          const demo = createBungeeSession({
            tier: 'sovereign',
            seed: 644,
            dropHeightM: drop.dropHeightM,
            night: lastNight >= 0.45,
            streak: 2,
            paidCost: 10,
            slot: 0,
          })
          for (let i = 0; i < 600; i++) {
            const st = demo.state()
            if (st.phase === 'ledge' && st.inPulseSweet) demo.triggerAction()
            if (st.waterWindow && st.waterSweet > 0.85) demo.triggerAction()
            if (st.stuntWindow) demo.triggerAction()
            demo.step(0.05, 0, 0)
          }
          latestRun = demo.finalize()
          rebuildPoster(latestRun)
        }
        ui.openPavilion(pavilionData(), tab)
        return true
      },
      closePavilion: () => {
        ui.closePavilion()
        return true
      },
      ringBell: () => {
        triggerBell()
        return true
      },
      selectTier: (id: BungeeTierId) => {
        pickTier(id, true)
        return activeTier
      },
      grantVerifyTickets: (n: number) => link.grantTickets(n, 'merryland:verify'),
      previewRide: (phase: BungeePhase | null) => {
        if (!phase) {
          previewState = null
          previewTier = null
          previewCam = null
          ui.setRideHud(null)
          restoreCamera()
          return null
        }
        const sim = createBungeeSession({
          tier: 'sovereign',
          seed: 6442026,
          dropHeightM: drop.dropHeightM,
          night: lastNight >= 0.45,
          streak: 3,
          paidCost: 10,
          slot: 0,
        })
        for (let i = 0; i < 600; i++) {
          const st = sim.state()
          if (phase === 'ledge' && st.runT > 1.2) break
          if (phase === 'dive' && st.phase === 'dive' && st.depthM > 6 && st.depthM < 16) break
          if (phase === 'kiss' && st.waterKissed) break
          if (phase === 'rebound' && st.phase === 'rebound' && st.stuntsDone >= 1) break
          if (phase === 'skiff' && st.phase === 'skiff') break
          if (st.phase === 'ledge' && st.inPulseSweet) sim.triggerAction()
          if (st.waterWindow && st.waterSweet > 0.85) sim.triggerAction()
          if (st.stuntWindow) sim.triggerAction()
          sim.step(0.05, 0, 0)
        }
        previewState = sim.state()
        previewTier = 'sovereign'
        if (phase === 'kiss') {
          kissAt = clock
          scene.emitWaterCrown(drop.anchor[0], WATER_Y, drop.anchor[2], true)
        }
        if (phase === 'skiff') {
          scene.emitFirework(crownWorld[0], crownWorld[1] + 8, crownWorld[2], [0xe8aa36, 0xcf3a2b, 0xffe6a0])
        }
        if (phase === 'dive') {
          const rg0 = previewState.rings[1]
          if (rg0) {
            const [wx, wy, wz] = ringWorld(rg0.x, rg0.z, rg0.depthM)
            scene.emitRingBurst(wx, wy, wz, [0xff9a3a, 0xffd26a, 0xe84a20])
          }
        }
        ui.setRideHud({
          stage: 'ride',
          state: previewState,
          tierId: 'sovereign',
          balance: link.balance(),
          streak: 3,
          shutterFlash: phase === 'kiss' ? 0.55 : 0,
          captureLabel: phase === 'kiss' ? `离水面 ${previewState.clearanceM.toFixed(2)}m · 抓拍成功` : null,
          canPickTier: phase === 'ledge',
        })
        return previewState
      },
      /** ?verify 专用：将预览镜头锁定到真实 63m 空中 / 地标黄金构图机位（仅验图，零影响玩家）。 */
      aimPreviewCam: (eye: readonly [number, number, number] | null, target?: readonly [number, number, number], fov = 68) => {
        if (!eye || !target) {
          previewCam = null
          restoreCamera()
          return true
        }
        previewCam = { eye, target, fov }
        return true
      },
      posterDataUrl: () => (latestPoster ? latestPoster.toDataURL('image/png') : null),
    }
  }

  return {
    group,
    busy: () => isRiding() || ui.pavilionOpen,
    steer: () => {
      if (!isRiding() || !session) return null
      const ph = session.state().phase
      return ph === 'dive' || ph === 'kiss' || ph === 'rebound' ? '滑翔' : null
    },
    axis(x, y) {
      axisX = x
      axisY = y
    },
    keys() {
      if (ui.pavilionOpen) return PAVILION_KEYS
      if (!isRiding()) return null
      if (!session) return RIDE_KEYS_INTRO
      return session.state().phase === 'ledge' ? RIDE_KEYS_LEDGE : RIDE_KEYS_AIR
    },
    hud(): ModHud | null {
      // 冲印馆已自带右上 × 与 Esc/遮罩关闭，绝不在底部再压一条冗余 F/Esc 条（桌面与移动端均干净）
      if (ui.pavilionOpen) return null
      const liveSt = isRiding() && session ? session.state() : previewState
      if (liveSt) {
        if (liveSt.phase === 'ledge') {
          return { prompt: liveSt.inPulseSweet ? 'F 完美破风跃出！' : 'F 纵身跃下', act: '跃下' }
        }
        if (liveSt.waterWindow) return { prompt: 'F 蜻蜓点水 · 抓拍瞬间！', act: '点水' }
        if (liveSt.stuntWindow) return { prompt: 'F 空中翻腾特技！', act: '特技' }
        if (liveSt.phase === 'dive') return { prompt: 'WASD 穿火环', act: '点水' }
        if (liveSt.phase === 'rebound') return { prompt: '高 G 回弹', act: '特技' }
        return null
      }
      if (isSeating()) return null
      if (nearPhoto()) return { prompt: 'F 打开极跃冲印馆', act: '冲印馆' }
      if (nearBell()) return { prompt: 'F 敲响战鼓铜铃', act: '敲铃' }
      return null
    },
    interact(): boolean {
      if (ui.pavilionOpen) {
        ui.closePavilion()
        return true
      }
      if (isRiding() && session) {
        session.triggerAction()
        return true
      }
      if (nearPhoto()) {
        ui.openPavilion(pavilionData(), latestRun ? 'poster' : 'tiers')
        return true
      }
      if (nearBell()) {
        triggerBell()
        return true
      }
      return false
    },
    step(dt, t, night) {
      clock = t
      lastNight = night
      const seating = isSeating()
      const riding = isRiding()
      {
        const r = rideNow()
        const ss = session?.state()
        run.step(dt, t, {
          stage: r && r.id === RIDE_ID ? r.stage : 'idle',
          phase: ss?.phase ?? null,
          skiffU: ss?.skiffU ?? 0,
          done: sessionFinalized && !!session,
        })
      }
      const intro = riding && !session && !run.introDone
      const d = keys.reduce((minD, [x, z]) => Math.min(minD, Math.hypot(ctx.player.x - x, ctx.player.z - z)), Infinity)
      const visible = d < hideM || riding || seating || !!previewState

      // 快门白闪衰减
      if (shutterFlash > 0) shutterFlash = Math.max(0, shutterFlash - dt * 2.6)

      if (riding && intro) {
        // 开场：笼爬升 → 出笼走台口（座位按 run 编排走，玩法等走到台口再开）
        if (ui.pavilionOpen) ui.closePavilion()
        activeTier = profile.get().selectedTier
        const climbing = run.introT < LIFT_S
        ui.setRideHud({
          stage: 'seating',
          state: null,
          tierId: activeTier,
          balance: link.balance(),
          streak: profile.get().streak,
          shutterFlash: 0,
          captureLabel: null,
          canPickTier: true,
          altM: climbing ? (Number.isFinite(run.cageK) ? run.cageK : 0) * drop.dropHeightM : drop.dropHeightM,
          phaseLabel: climbing ? '升降笼登塔' : '走上台口',
        })
      } else if (riding) {
        if (ui.pavilionOpen) ui.closePavilion()
        if (!session) startSession()
        if (session) {
          const prevPhase = session.state().phase
          const events = session.step(dt, axisX, axisY)
          const st = session.state()
          bungeeLive.state = st

          // 绝壁心跳与极限玻璃应力声
          if (st.phase === 'ledge') {
            heartAcc += dt
            const interval = clamp(0.88 - st.runT * 0.14, 0.42, 0.88)
            if (heartAcc >= interval) {
              heartAcc = 0
              audio.heartbeat(clamp(0.45 + st.runT * 0.18, 0.45, 1))
            }
            if (!glassCracked && bungeeTier(activeTier).glassCrack && st.runT > 0.7) {
              glassCracked = true
              audio.glassCrack()
            }
          }

          // 若从 ledge 进入 dive，确保扣券
          if (prevPhase === 'ledge' && st.phase !== 'ledge') chargeTierOnLeap()

          // 兜底抓拍：若下坠过半且未触发过点水抓拍，先抓一张保底实景帧
          if (!diveSnapTaken && st.phase === 'dive' && st.depthM > drop.dropHeightM * 0.52) {
            diveSnapTaken = true
            const snap = captureWebglFrame()
            if (snap) latestSnapshot = snap
          }

          const trail = trailOf(profile.get().equippedTrail)
          for (const ev of events) {
            if (ev.type === 'leap') {
              chargeTierOnLeap()
              audio.leap(ev.grade === 'perfect')
              scene.emitCrownSpark()
              if (ev.grade === 'perfect') toasts.push('完美破风跃出！+500')
            } else if (ev.type === 'ring') {
              const rg = st.rings[ev.index]
              if (rg) {
                const [wx, wy, wz] = ringWorld(rg.x, rg.z, rg.depthM)
                scene.emitRingBurst(wx, wy, wz, trail.colors)
              }
              audio.ringHit(ev.combo)
            } else if (ev.type === 'water-kiss') {
              kissAt = t
              audio.waterKiss(ev.perfect)
              scene.emitWaterCrown(drop.anchor[0], WATER_Y, drop.anchor[2], ev.perfect)
              const snap = captureWebglFrame()
              if (snap) latestSnapshot = snap
              shutterFlash = 1
              captureLabel = `离水面 ${ev.clearanceM.toFixed(2)}m · ${ev.perfect ? '传说神贴抓拍' : '蜻蜓点水抓拍'}`
              toasts.push(captureLabel)
            } else if (ev.type === 'stunt') {
              const [wx, wy, wz] = ringWorld(st.latX, st.latZ, st.depthM)
              scene.emitRingBurst(wx, wy, wz, [0xe8aa36, 0xffe6a0, 0xcf3a2b])
              audio.stunt(ev.count - 1)
              toasts.push(`空中特技 · ${ev.name} +${ev.score}`)
            } else if (ev.type === 'orb') {
              const orb = st.orbs[ev.index]
              if (orb) {
                const [wx, wy, wz] = ringWorld(orb.x, orb.z, orb.depthM)
                scene.emitRingBurst(wx, wy, wz, [0xffe6a0, 0xe8aa36, 0xf7edd5])
              }
              audio.ringHit(5)
            } else if (ev.type === 'firework') {
              const ang = (t * 2.1) % (Math.PI * 2)
              scene.emitFirework(
                crownWorld[0] + Math.cos(ang) * 7,
                crownWorld[1] + 5 + (Math.sin(t * 3.7) * 0.5 + 0.5) * 9,
                crownWorld[2] + Math.sin(ang) * 7,
                trail.colors,
              )
              audio.firework()
            } else if (ev.type === 'done') {
              finishSession()
            }
          }

          // ── 主动镜头动力学（ride.update 之后执行，不破坏 ride-camera 状态） ──
          if (cam) {
            if (!camOwned) {
              camBaseFov = cam.fov
              camCurFov = cam.fov
              camOwned = true
            }
            let targetFov = camBaseFov
            if (st.phase === 'ledge') targetFov = camBaseFov - 2
            else if (st.freezeLeft > 0) targetFov = Math.max(46, camBaseFov - 6)
            else if (st.phase === 'dive' || st.phase === 'kiss') targetFov = Math.min(94, camBaseFov + clamp(st.speedMps / 28, 0, 1) * 20)
            else if (st.phase === 'rebound') targetFov = Math.min(84, camBaseFov + clamp(st.speedMps / 32, 0, 1) * 10)
            camCurFov += (targetFov - camCurFov) * Math.min(1, dt * 8)
            if (Math.abs(cam.fov - camCurFov) > 0.05) {
              cam.fov = camCurFov
              cam.updateProjectionMatrix()
            }
            // 风切微震 + 滑翔滚转（下一帧 ride-camera 会从座位朝向重写四元数，绝不累积漂移）
            const shakeAmp = st.phase === 'dive' ? clamp(st.speedMps / 36, 0, 1) * 0.008 : 0
            const roll = st.rollAngle * 0.42 + (shakeAmp > 0 ? Math.sin(t * 47) * shakeAmp : 0)
            if (Math.abs(roll) > 1e-4) cam.rotateZ(roll)
          }

          ui.setRideHud({
            stage: 'ride',
            state: st,
            tierId: activeTier,
            balance: link.balance(),
            streak: profile.get().streak,
            shutterFlash,
            captureLabel: shutterFlash > 0.05 ? captureLabel : null,
            canPickTier: !sessionTierPaid && st.phase === 'ledge',
          })
        }
      } else {
        if (session) stopSession()
        if (seating) {
          if (ui.pavilionOpen) ui.closePavilion()
          activeTier = profile.get().selectedTier
          ui.setRideHud({
            stage: 'seating',
            state: null,
            tierId: activeTier,
            balance: link.balance(),
            streak: profile.get().streak,
            shutterFlash: 0,
            captureLabel: null,
            canPickTier: true,
            altM: 0,
          })
        } else if (!previewState) {
          ui.setRideHud(null)
          restoreCamera()
        }
      }

      const activeState = session?.state() ?? previewState
      const activeTierId = previewTier ?? activeTier
      const tierCfg = bungeeTier(activeTierId)
      const bellAge = t - bellAt >= 0 && t - bellAt < 4 ? t - bellAt : -1
      const kissAge = t - kissAt >= 0 && t - kissAt < 2 ? t - kissAt : -1

      if (previewCam && cam) {
        if (!camOwned) {
          camBaseFov = cam.fov
          camOwned = true
        }
        const parkY = 152
        cam.position.set(previewCam.eye[0], previewCam.eye[1] + parkY, previewCam.eye[2])
        cam.lookAt(previewCam.target[0], previewCam.target[1] + parkY, previewCam.target[2])
        if (Math.abs(cam.fov - previewCam.fov) > 0.05) {
          cam.fov = previewCam.fov
          cam.updateProjectionMatrix()
        }
      }

      scene.update(dt, t, night, {
        riding: riding || !!previewState,
        state: activeState,
        trailId: profile.get().equippedTrail,
        tierId: activeTierId,
        bellAge,
        kissAge,
        vipShow: (riding || !!previewState) && tierCfg.vipShow,
        visible,
      })
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      stopSession()
      run.reset()
      previewState = null
      previewTier = null
      previewCam = null
      ui.closePavilion()
      bellAt = -10
      bellHits = 0
      kissAt = -10
      shutterFlash = 0
      captureLabel = null
      toasts.length = 0
      scene.reset()
    },
    dispose() {
      offKeys()
      stopSession()
      if (bungeeLive.run === run) bungeeLive.run = null
      ui.dispose()
      audio.dispose()
      scene.dispose()
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
    },
  }
}

const mod: ParkMod = {
  id: RIDE_ID,
  flow: {
    ...flow,
    seat: createBungeeSeat(),
    // 玩家这一趟按自己的时钟：笼降到底才进笼、爬升 + 玩法全程算「在动」、下艇即停稳；下艇走到岸端自动离座
    playerMoving: stage => bungeeLive.run?.moving(stage) ?? null,
    autoUnseatS: UNSEAT_AFTER_S,
    camera: { ...flow.camera, orbitYaw: bungeeOrbitYaw },
  },
  mount,
}

export default mod
