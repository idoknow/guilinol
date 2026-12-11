/**
 * 旋转木马 `china.carousel`（欢乐中国城）100× 皇家星海盛典插件。
 *
 * 完整融合：
 * 1) 东方宫廷星海 3D 奇观与 GPU 粒子剧场（./fx.ts）：星海华盖内穹顶 + 水镜星盘 + 8 道柔和丁达尔暖金光柱 +
 *    720 颗 4 态 0△ GPU 粒子（檐口星帘 / 24 匹骏马星尘 / 本命神驹流星长尾 / 摘星烟花 / 32 盏孔明灯 / 高空锦鲤礼花）+
 *    骑乘动态 3D 摘星金环与本命神驹光羽双翼 / 琉璃鹿角 / 祥云光轮。
 * 2) 御苑陈设与彩蛋（./dress.ts, ./musicbox.ts）：御苑绣帷灯廊、铸铁鎏金宫灯柱、桂林山水玉兰花坛、
 *    天工鎏金八音盒亭（三曲轮奏《茉莉花》/《彩云追月》/《步步高》，三回镀金马赠 3 张游园奖券）、皇家御马留影画坊（可 F 交互）。
 * 3) 马背留影（12-10，./rider.ts, ./ride-hud.ts）：玩家本人（借 GLOL 角色）跨坐御马随起伏，F / 点签换五个姿势，
 *    P 倒数 3 秒从台外摄影位拍票根（每圈 3 张）；停稳礼毕放华盖礼花，这圈没拍过就自动补一张「礼毕留影」并弹票根。
 *    摘星（./game.ts）已下线：文件留给 fx 的座位几何。
 * 4) 300% 留存 × 商业化闭环（./stables.ts, ./ui.ts, ./postcard.ts）：九大瑞兽神驹图鉴与双保底祈愿、钦点试骑、
 *    觉醒镀金、万灯/世纪锦鲤星海包场盛典、9:16 电影级皇家烫金电子明信片（实时捕捉无 HUD 纯净 WebGL 画布）。
 *
 * 预算与测试护栏：
 * - 桌面：静态 cutout + 唯一 night 网格（lampVertexCount=0，严守 night-lamp.test.mjs）+ fx vault/rideFx(平时隐藏) + 0△ Points；
 * - 移动：唯一 cutout+lamp 静态网格（isMesh === 1，严守 night-lamp.test.mjs）+ 0△ Points；
 * - 超出 70 m / 40 m 整组隐藏，55 m / 35 m 外 fx 隐藏。
 */
import * as THREE from 'three'
import { MLD_SITES, type MldObstacle } from '../../../contract.ts'
import { insideObstacle } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import { playNote } from '../../audio/voices.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import { CHINA_SPEC } from '../../lands/china/spec.ts'
import type { ModCtx, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { groundHeight } from '../../terrain.ts'
import { playFeverFanfare, playGalaBurst, playMusicBoxTrack, playStarHit, playWishReveal, wake } from './audio.ts'
import { CAROUSEL_ORBIT_M, CAROUSEL_RINGS, carouselMyOrbitYaw, setCarouselCamTier } from './cam.ts'
import { carouselMySpot } from './game.ts'
import { createCarouselFinale } from './finale.ts'
import { MOD_LABEL, drawHedge, drawLampPost, drawPergola, drawPhotoKiosk } from './dress.ts'
import flow from './flow.ts'
import { createCarouselFx } from './fx.ts'
import { createCarouselRider, RIDER_POSES, type RiderPose } from './rider.ts'
import { createCarouselRideHud } from './ride-hud.ts'
import { MLD_PARK_Y } from '../../../contract.ts'
import { requestTicket } from '../../../photo/ticket-api.ts'
import { claimKeys } from '../../../keys.ts'
import { provideTouchKeys } from '../../../touch/ctx.ts'
import {
  RIDE_ID, deriveArch, deriveFlowGates, deriveMaze, faceTo, flowFenceDist, hedgeArcs, mazeAt, orientArch, pickLampPosts, pickMusicBox, pickPhotoKiosk,
  type LayoutCtx, type MazeBox, type Ride, type Spot,
} from './layout.ts'
import {
  GOLD_AFTER, MUSICBOX_R, MUSICBOX_REACH_M, MUSICBOX_SPIN_S, MUTE_KEY, createRotorAnim, drawMusicBox, musicGain, playJasmine, spinEnvelope,
} from './musicbox.ts'
import { createCarouselFrameSnapper, renderCarouselPostcard, type CarouselPostcardResult, type PostcardStyleId } from './postcard.ts'
import { createCarouselStables, steedById, type GalaKind, type SteedId } from './stables.ts'
import { createCarouselUi, type CarouselTab, type SettlementBanner } from './ui.ts'

/** 超出这么远整组隐藏（桌面 70 m / 移动 40 m）。 */
const HIDE_M = { desktop: 70, mobile: 40 } as const
/** 迷宫规划读不到时的兜底（2026-12-04 queue-maze 实测）。 */
const MAZE_FALLBACK: MazeBox = { o: [186.67, 112.69], u: [0.99989, 0.01483], v: [-0.01483, 0.99989], depth: 20, width: 8.86 }
/** 八音盒转速与起伏倍数。 */
const BOX_OMEGA = 1.25
const BOB_PER_REV = 3
/** 留影画坊 / 祈愿典藏阁互动距离（米）。 */
const KIOSK_REACH_M = 3.1
const RIDE_KEYS: readonly ModKey[] = [
  { k: 'F', label: '换姿势' },
  { k: 'P', label: '拍票根' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]
/** 马背抓拍：倒数秒、每圈手动上限、落马礼毕自动留影提前量（停稳后倒数）。 */
const SHOT_COUNT_S = 3
const SHOTS_PER_RIDE = 3
/** 票面一句（≤ 28 字），按快门那刻的姿势。 */
const POSE_LINE: Readonly<Record<RiderPose, string>> = {
  hold: '扶着金杆，随御马一起一伏',
  wave: '在马背上朝你挥手',
  cheer: '御马腾跃，欢呼一声',
  wings: '张开双臂，像在星海里飞',
  heart: '马背上比一个大大的心',
}

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

export interface CarouselLayout {
  readonly maze: MazeBox
  readonly musicBox: Spot | null
  readonly photo: Spot | null
  readonly lamps: readonly (readonly [number, number])[]
  readonly hedge: readonly (readonly [number, number])[]
  readonly ride: Ride
  /** 框架围合的上客闸 / 出口闸（没开围合为 null）。 */
  readonly gates: ReturnType<typeof deriveFlowGates>
}

/** 纯布局（单测直接调）：extra = 碰撞表（含迷宫栏）。 */
export function planCarousel(extra: readonly MldObstacle[], edgeDist: LayoutCtx['edgeDist']): CarouselLayout {
  const a = CHINA_SPEC.attractions.find(x => x.id === RIDE_ID)
  const s = MLD_SITES.carousel
  const ride: Ride = { c: [s.x, s.z], r: s.r ?? 10, head: a?.entrance ?? [184.65, 113.98], exit: a?.exit ?? [191.6, 110.4] }
  const ctx: LayoutCtx = { edgeDist, blocked: (x, z, r) => insideObstacle(x, z, r, extra) !== null }
  const maze = deriveMaze(extra) ?? MAZE_FALLBACK
  const arch0 = deriveArch(extra)
  const arch = arch0 ? orientArch(arch0, maze) : null
  const musicBox = arch ? pickMusicBox(ctx, ride, maze, arch) : null
  const gates = deriveFlowGates(extra, ride.c)
  const photo = pickPhotoKiosk(ctx, gates.exit ? { ...ride, exit: gates.exit } : ride, maze, musicBox ? [[musicBox.x, musicBox.z]] : [])
  const lamps = pickLampPosts(ctx, maze)
  const ang = (p: readonly [number, number]) => Math.atan2(p[0] - ride.c[0], p[1] - ride.c[1])
  const gapAt = [ride.head, ride.exit, ...(gates.load ? [gates.load] : []), ...(gates.exit ? [gates.exit] : [])].map(ang)
  const hedge = hedgeArcs(ctx, ride, maze, gapAt, 0.42, 0.05, (x, z) => flowFenceDist(extra, x, z) < 0.5)
  return { maze, musicBox, photo, lamps, hedge, ride, gates }
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const horseRings = mobile ? CAROUSEL_RINGS.mobile : CAROUSEL_RINGS.desk
  setCarouselCamTier(mobile)
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planCarousel(ctx.extra, edgeDist)
  const own: MldObstacle[] = []
  const blockedNow = (x: number, z: number, r: number) => insideObstacle(x, z, r, [...ctx.extra, ...own]) !== null

  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 1) 天工鎏金八音盒亭（先占位，遮阳廊柱让开它）
  let mbGeo: ReturnType<typeof drawMusicBox> | null = null
  if (L.musicBox) {
    const m = L.musicBox
    const y = groundHeight(m.x, m.z)
    mbGeo = drawMusicBox(k.at(m.x, y, m.z, m.ry), m.x, m.z, y, mobile)
    own.push({ kind: 'circle', x: m.x, z: m.z, r: MUSICBOX_R, label: MOD_LABEL })
  }
  // 2) 御苑绣帷灯廊 + 立体宫灯串
  const keepOff = [
    ...ctx.extra.filter(o => o.label === `queue:${RIDE_ID}` && o.kind === 'box' && Math.abs(o.hw - 0.25) < 1e-3).map(o => [o.x, o.z, 1.0] as const),
    ...(L.musicBox ? [[L.musicBox.x, L.musicBox.z, MUSICBOX_R + 0.7] as const] : []),
  ]
  // 立柱 / 灯柱离 flow 通道栏表面 ≥ 0.4 m（柱半径 0.17–0.2 + 0.15 余量）：迷宫框会随排队区重排贴近上客通道（12-10 缩到 4 道）
  const nearFlow = (x: number, z: number) => flowFenceDist(ctx.extra, x, z) < 0.4
  const colSkip = (x: number, z: number) =>
    edgeDist(x, z) < 0.15 || blockedNow(x, z, 0.15) || nearFlow(x, z) || keepOff.some(([ax, az, r]) => Math.hypot(x - ax, z - az) < r)
  const pg = drawPergola(k, lit, L.maze, groundHeight, colSkip, mobile)
  for (const [x, z] of pg.cols) own.push({ kind: 'circle', x, z, r: 0.17, label: MOD_LABEL })
  // 3) 铸铁鎏金宫灯柱
  const mc = mazeAt(L.maze, L.maze.depth / 2, L.maze.width / 2)
  for (const [x, z] of L.lamps) {
    if (blockedNow(x, z, 0.2) || nearFlow(x, z)) continue
    drawLampPost(k, lit, x, groundHeight(x, z), z, faceTo(x, z, mc[0], mc[1]), mobile)
    own.push({ kind: 'circle', x, z, r: 0.2, label: MOD_LABEL })
  }
  // 4) 桂林山水玉兰花坛
  own.push(...drawHedge(k, L.ride.c, L.ride.r + 0.5, L.hedge, groundHeight, mobile))
  // 5) 皇家御马留影画坊（V2 出口交互点）
  if (L.photo) own.push(drawPhotoKiosk(k, lit, L.photo, groundHeight(L.photo.x, L.photo.z), mobile))

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const meshes: THREE.Mesh[] = []
  const add = (g: THREE.BufferGeometry | null, slot: 'cutout' | 'night', name: string) => {
    if (!g) return null
    const mesh = new THREE.Mesh(g, ctx.toon.slot(slot, g))
    mesh.name = name
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    group.add(mesh)
    meshes.push(mesh)
    return mesh
  }
  const stat = add(sb.build(), 'cutout', `${RIDE_ID}-dress`)
  if (!mobile) add(lb.build(), 'night', `${RIDE_ID}-lamps`)
  else lightLamps(ctx.toon, stat, 'cutout')
  ctx.extra.push(...own)

  // 6) 100× 电影级星海华盖 Shader 与 0△ GPU 粒子剧场
  const rideGy = groundHeight(L.ride.c[0], L.ride.c[1])
  const fx = createCarouselFx({ cx: L.ride.c[0], cz: L.ride.c[1], gy: rideGy, mobile, rings: horseRings })
  group.add(fx.group)
  // 礼毕彩纸雨（第一次撒才建网格）：落点 = 转盘面（Ø14，盘面 0.613）/ 汉白玉台面（0.45）
  const finale = createCarouselFinale({
    parent: group,
    cx: L.ride.c[0],
    cz: L.ride.c[1],
    mobile,
    floorY: (x, z) => rideGy + (Math.hypot(x - L.ride.c[0], z - L.ride.c[1]) < 7 ? 0.613 : 0.45),
  })

  // 零黑屏抓帧器：挂在 fx.particles.onAfterRender（renderOrder=999，renderer.getRenderTarget()===null）+ frame-tap 双保险，
  // 并在无有效帧时自动切换精绘版画兜底，彻底杜绝「尚未留影」空框与黑帧。
  const snapper = createCarouselFrameSnapper()
  fx.setRenderCapture(cv => { snapper.feedCanvas(cv) })

  group.userData.exitHook = L.photo ? { x: L.photo.x, z: L.photo.z, yaw: L.photo.ry, kind: 'photo', gate: L.gates.exit } : null
  group.userData.easterEgg = L.musicBox ? { x: L.musicBox.x, z: L.musicBox.z, kind: 'musicbox' } : null

  // ── 商业化图鉴 / 摘星玩法 / 珐琅灯牌 UI ──
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const link = createLocalLink(storage)
  const stables = createCarouselStables(link, storage)
  const toasts: ModToast[] = []
  const rider = createCarouselRider({ ctx, group, mobile })

  let clockT = 0
  let nightVal = 0
  let rideActive = false
  let rideSlot = 0
  let demoSpotlightS = 0
  let pendingSettlement: SettlementBanner | null = null
  let lastScore = 0
  let lastMaxCombo = 0
  let lastGrade: SettlementBanner['grade'] = 'NONE'
  let currentPostcard: CarouselPostcardResult | null = null
  let currentPostcardStyle: PostcardStyleId = 'classic'

  const buildPostcardFromCanvas = (canvas: HTMLCanvasElement | null, style: PostcardStyleId): CarouselPostcardResult => {
    currentPostcardStyle = style
    const snap = stables.getSnapshot()
    const act = stables.activeSteed()
    currentPostcard = renderCarouselPostcard(canvas, {
      style,
      steedName: act.def.name,
      steedTitle: act.def.title,
      steedRarity: act.def.rarity,
      gilded: act.gilded,
      fortune: act.def.fortune,
      score: lastScore,
      maxCombo: lastMaxCombo,
      grade: lastGrade !== 'NONE' ? lastGrade : snap.bestGrade,
      galaHost: snap.galaHosted > 0,
      night: nightVal,
    })
    return currentPostcard
  }

  /** 异步电影级零黑屏抓帧：优先触发 fx 离屏竖屏 9:16 专属英雄机位（无背影/无遮阳伞），超时/回退走主帧与大师版画兜底。 */
  const requestPostcardCapture = (style: PostcardStyleId, onReady?: (res: CarouselPostcardResult) => void): CarouselPostcardResult | null => {
    if (typeof document === 'undefined') return null
    currentPostcardStyle = style
    const cached = snapper.getSnapshot()
    const immediate = cached ? buildPostcardFromCanvas(cached, style) : null
    let done = false
    const finish = (frame: HTMLCanvasElement | null) => {
      if (done) return
      done = true
      const res = buildPostcardFromCanvas(frame, style)
      onReady?.(res)
    }
    fx.requestHeroSnapshot(hero => {
      if (hero) finish(hero)
      else snapper.grabNow(finish)
    })
    setTimeout(() => {
      if (!done) snapper.grabNow(finish)
    }, 220)
    return immediate
  }

  const ui = createCarouselUi({
    allowPreviewTopup: verify,
    onEquip(id) {
      wake()
      if (stables.equip(id)) {
        const def = steedById(id)
        if (def) {
          demoSpotlightS = Math.max(demoSpotlightS, 2.2)
          fx.emitBurst(L.ride.c[0], rideGy + 2.4, L.ride.c[1], def.accentHex, 24, false)
          toasts.push(`已钦点「${def.name}」为本命坐骑`)
        }
      }
      ui.syncSnapshot(stables.getSnapshot())
    },
    onWish(count) {
      wake()
      const res = stables.wish(count)
      if (!res.ok) {
        ui.syncSnapshot(stables.getSnapshot(), { insufficient: { need: res.need, balance: res.balance } })
        return
      }
      const bestOrder = { R: 0, SR: 1, SSR: 2, UR: 3 } as const
      let top = res.results[0]
      for (const r of res.results) if (bestOrder[r.rarity] > bestOrder[top.rarity]) top = r
      const topDef = steedById(top.id)
      playWishReveal(top.rarity)
      demoSpotlightS = top.rarity === 'UR' || top.rarity === 'SSR' ? 5.0 : 2.8
      fx.emitWishCelebration(top.rarity, topDef?.accentHex ?? 0xffe49e)
      if (topDef) {
        toasts.push(
          top.rarity === 'UR' || top.rarity === 'SSR'
            ? `星海降瑞！祈得 ${top.rarity} 神驹「${topDef.name}」`
            : `祈愿唤得「${topDef.name}」`,
        )
      }
      ui.syncSnapshot(stables.getSnapshot(), { wishResults: res.results })
    },
    onTrial(id) {
      wake()
      const res = stables.rentTrial(id)
      if (!res.ok) {
        if (res.reason === 'insufficient_tickets') {
          ui.syncSnapshot(stables.getSnapshot(), { insufficient: { need: res.need, balance: res.balance } })
        }
        return
      }
      const def = steedById(id)
      if (def) {
        playWishReveal(def.rarity)
        demoSpotlightS = 3.5
        fx.emitWishCelebration(def.rarity, def.accentHex)
        toasts.push(res.trial ? `已钦点「${def.name}」本局试骑，上马即现专属华彩` : `已切回「${def.name}」`)
      }
      ui.syncSnapshot(stables.getSnapshot(), { notice: def ? `本局坐骑已定为「${def.name}」` : null })
    },
    onGala(kind) {
      wake()
      const res = stables.triggerGala(kind, clockT)
      if (!res.ok) {
        ui.syncSnapshot(stables.getSnapshot(), { insufficient: { need: res.need, balance: res.balance } })
        return
      }
      const royal = kind === 'royal'
      playGalaBurst(royal)
      fx.emitGalaWave(royal)
      demoSpotlightS = royal ? 6.5 : 4.5
      toasts.push(
        royal
          ? '世纪锦鲤烟花秀启幕！90秒礼花 · 奖券×2.5 · 赠鎏金票根'
          : '万灯星海盛典启幕！60秒孔明灯海 · 奖券×2',
      )
      ui.syncSnapshot(stables.getSnapshot(), { notice: royal ? '世纪锦鲤烟花秀已点亮' : '万灯星海盛典已点亮' })
    },
    onUnlockPostcard(style) {
      wake()
      const res = stables.unlockPostcardStyle(style)
      if (!res.ok) {
        ui.syncSnapshot(stables.getSnapshot(), { insufficient: { need: res.need, balance: res.balance } })
        return
      }
      playStarHit('jade', 'perfect', 5, false)
      const noticeMsg = style === 'gilded' ? '已永久解锁「鎏金夜宴」票根' : '已永久解锁「九色鹿」典藏票根'
      const shot = requestPostcardCapture(style, fresh => {
        ui.syncSnapshot(stables.getSnapshot(), { postcard: fresh, notice: noticeMsg })
      })
      ui.syncSnapshot(stables.getSnapshot(), { postcard: shot, notice: noticeMsg })
    },
    onCapturePostcard(style) {
      wake()
      const shot = requestPostcardCapture(style, fresh => {
        ui.syncSnapshot(stables.getSnapshot(), { postcard: fresh })
      })
      if (shot) ui.syncSnapshot(stables.getSnapshot(), { postcard: shot })
    },
    onQuickSnap() {
      wake()
      const snap = stables.getSnapshot()
      const pref: PostcardStyleId = snap.postcardsUnlocked.includes('gilded')
        ? 'gilded'
        : snap.postcardsUnlocked.includes('deer')
          ? 'deer'
          : currentPostcardStyle
      // 骑乘中静默定格画面、不弹面板打断摘星连击；非骑乘直接打开票根页
      if (rideActive) {
        requestPostcardCapture(pref)
        toasts.push('已定格星海瞬间，下马即可在留影票根珍藏')
        return
      }
      const shot = requestPostcardCapture(pref, fresh => {
        if (ui.open) ui.syncSnapshot(stables.getSnapshot(), { postcard: fresh })
      })
      ui.openPanel('postcard', snap, { postcard: shot })
    },
    onPreviewTopup(amount) {
      if (!verify) return
      wake()
      const bal = stables.grantPreviewBonus(amount)
      playStarHit('feast', 'perfect', 6, false)
      toasts.push(`预览体验到账 +${amount} 券（当前 ${bal} 券）`)
      ui.syncSnapshot(stables.getSnapshot(), { notice: `预览试充 +${amount} 券已到账` })
    },
    onClose() {
      pendingSettlement = null
    },
  })

  // ── 彩蛋：天工鎏金八音盒（三曲轮奏，第三回镀金马 + 赠 3 张游园奖券） ──
  const anim = stat && mbGeo ? createRotorAnim(stat.geometry, mbGeo) : null
  let spinT = -1
  let spinDur = MUSICBOX_SPIN_S
  let angle = 0
  let crank = 0
  let plays = 0
  let golden = false
  let voice: { gain: GainNode; end: number } | null = null

  const nearMusicBox = () =>
    L.musicBox !== null && Math.hypot(ctx.player.x - L.musicBox.x, ctx.player.z - L.musicBox.z) <= MUSICBOX_REACH_M
  const nearPhotoKiosk = () =>
    L.photo !== null && Math.hypot(ctx.player.x - L.photo.x, ctx.player.z - L.photo.z) <= KIOSK_REACH_M

  const stopVoice = () => {
    if (!voice) return
    try {
      voice.gain.disconnect()
    } catch {
      // 已断开
    }
    voice = null
  }
  const startVoice = (trackIdx: 0 | 1 | 2): string => {
    let muted = false
    try {
      muted = localStorage.getItem(MUTE_KEY) === '1'
    } catch {
      // 无存储 = 不静音
    }
    const ac = existingCityAudio()
    const fallbackTitles = ['茉莉花', '彩云追月', '步步高'] as const
    if (muted || !ac) {
      spinDur = MUSICBOX_SPIN_S
      return fallbackTitles[trackIdx]
    }
    void resumeCityAudio(ac)
    stopVoice()
    if (trackIdx === 0) {
      voice = playJasmine(ac, (c, d, t, m, v, dur) => playNote(c, d, 'musicbox', t, m, v, dur))
      spinDur = MUSICBOX_SPIN_S
      return '茉莉花'
    }
    const tr = playMusicBoxTrack(ac, trackIdx)
    voice = { gain: tr.gain, end: tr.end }
    spinDur = Math.max(12, tr.durationS + 1.2)
    return tr.title
  }

  const ridingNow = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }

  // ── 马背：姿势 / 抓拍 / 礼毕 ──
  let shotT = -1
  let shotAuto = false
  let shots = 0
  const posesUsed = new Set<RiderPose>()
  const pickPose = (p: RiderPose) => {
    if (!rider.seated || p === rider.pose) return
    wake()
    rider.setPose(p)
    posesUsed.add(p)
    playStarHit('jade', 'good', 1, false)
  }
  const cyclePose = () => {
    const i = RIDER_POSES.findIndex(x => x.id === rider.pose)
    pickPose(RIDER_POSES[(i + 1) % RIDER_POSES.length]!.id)
  }
  const hud = createCarouselRideHud({ onPick: pickPose })
  /** 开始倒数；auto = 礼毕自动留影（不占手动张数、出片弹票根）。 */
  const shoot = (auto: boolean): void => {
    if (shotT >= 0 || !rider.seated || ui.open) return
    if (!auto && shots >= SHOTS_PER_RIDE) {
      toasts.push(`这一圈已拍 ${SHOTS_PER_RIDE} 张，下一圈再来`)
      return
    }
    wake()
    shotT = SHOT_COUNT_S
    shotAuto = auto
    if (!auto) shots++
  }
  const fireShot = (t: number) => {
    const frame = rider.shotFrame(t + 0.05)
    if (!frame) return
    rider.holdVisible(0.9)
    hud?.flash()
    requestTicket({
      source: 'carousel',
      title: '御马旋转木马',
      line: POSE_LINE[rider.pose],
      stamp: shotAuto ? '礼毕留影' : '马背留影',
      open: shotAuto,
      frame,
    })
  }
  /** 礼毕：华盖礼花 + 骑手头顶一簇金箔。 */
  const finaleBurst = () => {
    const act = stables.activeSteed()
    fx.emitGalaWave(false)
    const c = rider.clearAt()
    finale.fire(c ? c.x : NaN, c ? c.z : NaN)
    if (c) fx.emitBurst(c.x, c.y - MLD_PARK_Y + 1.6, c.z, act.def.accentHex, 26, true)
    fx.emitBurst(L.ride.c[0], rideGy + 4.2, L.ride.c[1], 0xffd25a, 30, true)
    playWishReveal('SR')
  }

  function startRideSession(slot: number): void {
    rideActive = true
    // 座表下标（玩家分到站位已换到同序马背，见 carouselSlotSwap）：fx / 明信片同口径
    rideSlot = carouselMySpot(slot, horseRings, !mobile)
    pendingSettlement = null
    shots = 0
    shotT = -1
    posesUsed.clear()
    rider.setPose('hold')
  }

  function endRideSession(): void {
    if (!rideActive) return
    rideActive = false
    ui.updateRideHud(null, null, 0, null)
    // 停稳礼毕：拍过 / 换过三个以上姿势 = A，坐完一圈 = B（奖券走 stables，同旧口径）
    const grade: SettlementBanner['grade'] = shots > 0 || posesUsed.size >= 3 ? 'A' : 'B'
    lastScore = 0
    lastMaxCombo = 0
    lastGrade = grade
    const gala = stables.activeGala(clockT)
    const actBefore = stables.activeSteed()
    const out = stables.recordRideResult(0, 0, grade, gala.kind)
    // 礼成朱印（ride-hud）代替 toast；没 DOM（单测）才落回 toast
    const line = out.reward > 0 ? `御马礼毕 · 奖券 ×${out.reward}${out.newlyGilded ? ` · ${actBefore.def.name}鎏金` : ''}` : '御马礼毕'
    if (hud) hud.finale(line)
    else if (out.reward > 0) toasts.push(`礼毕 · 获赠 ${out.reward} 张奖券${out.newlyGilded ? ` · 「${actBefore.def.name}」觉醒鎏金` : ''}`)
    finaleBurst()
    // 这圈没拍过：停稳后补一张礼毕留影（倒数时按 F 下马 = 作废）
    if (shots === 0) shoot(true)
  }

  const keys: (readonly [number, number])[] = [mc, L.ride.c]
  if (L.musicBox) keys.push([L.musicBox.x, L.musicBox.z])
  if (L.photo) keys.push([L.photo.x, L.photo.z])
  const hideM = HIDE_M[ctx.tier]

  // ── Agent / 老板验收探针（仅 ?verify 挂载，零污染生产） ──
  const probeState = () => ({
    riding: rideActive,
    slot: rideSlot,
    panelOpen: ui.open,
    stables: stables.getSnapshot(),
    gala: stables.activeGala(clockT),
    rider: { seated: rider.seated, onHorse: rider.onHorse, pose: rider.pose, shots, shotT, at: rider.clearAt() },
    shotFrame: () => rider.shotFrame(clockT),
    fx: fx.stats(),
    photo: L.photo,
    musicBox: L.musicBox,
    musicBoxPlays: plays,
    musicBoxGolden: golden,
  })
  group.userData.carouselState = probeState

  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldCarousel = {
      state: probeState,
      openPanel(tab: CarouselTab = 'steeds') {
        const snap = stables.getSnapshot()
        const shot = tab === 'postcard'
          ? requestPostcardCapture(currentPostcardStyle, fresh => {
              if (ui.open) ui.syncSnapshot(stables.getSnapshot(), { postcard: fresh })
            }) ?? currentPostcard
          : currentPostcard
        ui.openPanel(tab, snap, { settlement: pendingSettlement, postcard: shot })
      },
      closePanel: () => ui.closePanel(),
      triggerGala(kind: 'lantern' | 'royal' = 'royal') {
        const bal = stables.getSnapshot().balance
        if (bal < 30) stables.grantPreviewBonus(50)
        const res = stables.triggerGala(kind, clockT)
        if (res.ok) {
          fx.emitGalaWave(kind === 'royal')
          demoSpotlightS = 8
        }
        return res
      },
      equipSteed(id: SteedId) {
        if (!stables.equip(id)) {
          if (stables.getSnapshot().balance < 20) stables.grantPreviewBonus(50)
          stables.rentTrial(id)
        }
        demoSpotlightS = 5
        return stables.activeSteed()
      },
      grantTickets: (n: number) => stables.grantPreviewBonus(n),
      captureView(preset: 'hero' | 'interior' = 'interior'): Promise<string> {
        return new Promise(resolve => {
          fx.requestHeroSnapshot(cv => {
            try { resolve(cv ? cv.toDataURL('image/png') : '') } catch { resolve('') }
          }, preset)
        })
      },
    }
  }

  // P：马背上拍票根（乘坐层认领，拍照模式外的地基上报让路）；触屏一枚「拍照」情境键，换姿势走互动键 / 点签
  const offKeys = claimKeys('china.carousel', {
    tier: 'ride',
    codes: ['KeyP'],
    active: () => ridingNow() && rider.seated && !ui.open,
    down: e => {
      if (!e.repeat) shoot(false)
    },
  })
  const offTouch = provideTouchKeys('china.carousel.photo', () =>
    ridingNow() && rider.seated && !ui.open ? { id: 'carousel.photo', label: '拍照', icon: 'photo', run: () => shoot(false) } : null,
  )

  return {
    group,
    busy: () => ridingNow() || ui.open,
    keys: () => (ridingNow() && !ui.open ? RIDE_KEYS : null),
    clearAt: () => rider.clearAt(),
    hud() {
      if (ui.open) return null
      // 马背：签条（可点）+ 底栏键位已说清，不再叠提示带 / 触屏互动键
      if (ridingNow()) return null
      if (ctx.blocked()) return null
      if (anim && spinT < 0 && nearMusicBox()) return { prompt: '摇一摇 · 八音盒', act: '摇' }
      if (nearPhotoKiosk()) return { prompt: '御马典藏阁 · 祈愿 / 盛典 / 留影', act: '打开' }
      return null
    },
    interact() {
      if (ui.open) return true
      if (ridingNow()) {
        cyclePose()
        return true
      }
      if (ctx.blocked()) return false
      if (anim && spinT < 0 && nearMusicBox()) {
        wake()
        spinT = 0
        const trackIdx = (plays % 3) as 0 | 1 | 2
        const title = startVoice(trackIdx)
        if (L.musicBox) fx.emitBurst(L.musicBox.x, groundHeight(L.musicBox.x, L.musicBox.z) + 1.5, L.musicBox.z, 0xffe49e, 16, false)
        toasts.push(plays === 0 ? `叮咚——八音盒转起来了，奏的是《${title}》` : `八音盒又转起来了，曲目《${title}》`)
        return true
      }
      if (nearPhotoKiosk()) {
        wake()
        const snap = stables.getSnapshot()
        const tab: CarouselTab = pendingSettlement ? 'postcard' : 'steeds'
        const shot = tab === 'postcard'
          ? requestPostcardCapture(currentPostcardStyle, fresh => {
              if (ui.open) ui.syncSnapshot(stables.getSnapshot(), { postcard: fresh })
            }) ?? currentPostcard
          : currentPostcard
        ui.openPanel(tab, snap, { settlement: pendingSettlement, postcard: shot })
        return true
      }
      return false
    },
    step(dt, t, night) {
      clockT = t
      nightVal = night
      if (demoSpotlightS > 0) demoSpotlightS = Math.max(0, demoSpotlightS - dt)

      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM || ridingNow() || demoSpotlightS > 0

      // 乘坐状态机衔接：进入 ride 开局，离开 ride（到 landed / idle）立刻结算并归还 F 离座
      const rState = ctx.ride?.()
      const isRiding = !!rState && rState.id === RIDE_ID && rState.stage === 'ride'
      if (isRiding && !rideActive) startRideSession(rState.slot)
      else if (!isRiding && rideActive) endRideSession()

      // 离座走出出口回到 idle 时：若有新鲜战绩且面板未开，自动弹一次结算典藏条（留存与出片黄金触点！）
      if (pendingSettlement && rState && rState.stage === 'idle' && !ui.open && typeof document !== 'undefined') {
        const snap = stables.getSnapshot()
        const shot = currentPostcard ?? requestPostcardCapture(currentPostcardStyle, fresh => {
          if (ui.open) ui.syncSnapshot(stables.getSnapshot(), { postcard: fresh })
        })
        ui.openPanel('postcard', snap, { settlement: pendingSettlement, postcard: shot })
      }

      // 马背本人 + 签条 + 快门倒数（倒数中下马 = 作废）
      rider.step(dt, t)
      if (shotT >= 0) {
        shotT -= dt
        if (!rider.seated) shotT = -1
        else if (shotT <= 0) {
          shotT = -1
          fireShot(t)
        }
      }
      hud?.sync(rider.seated && !ui.open && !!rState && rState.id === RIDE_ID, rider.pose, shotT >= 0 ? Math.ceil(shotT) : 0)

      // 推进 3D 奇观 Shader 与 0△ GPU 粒子剧场
      const gala = stables.activeGala(t)
      const actSteed = stables.activeSteed()
      const distRide = Math.hypot(px - L.ride.c[0], pz - L.ride.c[1])
      finale.update(dt, night, (ctx.player as { camera?: THREE.Camera }).camera)
      fx.update({
        dt,
        t,
        night,
        dist: distRide,
        riding: rideActive,
        riderSlot: rideSlot,
        riderLane: 0,
        steed: actSteed.def,
        gilded: actSteed.gilded,
        fever: false,
        feverIntensity: 0,
        gala: gala.kind as GalaKind,
        rings: [],
        demoSpotlightS,
      })

      // 八音盒音频衰减与转子动画
      if (voice && L.musicBox) {
        const now = voice.gain.context.currentTime
        if (now >= voice.end) stopVoice()
        else voice.gain.gain.setTargetAtTime(musicGain(Math.hypot(px - L.musicBox.x, pz - L.musicBox.z)) * 0.5, now, 0.12)
      }
      if (!anim || spinT < 0) return
      spinT += dt
      const envT = spinDur > 0 ? (spinT / spinDur) * MUSICBOX_SPIN_S : spinT
      const w = BOX_OMEGA * spinEnvelope(envT)
      angle += w * dt
      crank += w * BOB_PER_REV * dt
      if (group.visible) anim.pose(angle, crank)
      if (spinT >= spinDur) {
        spinT = -1
        plays++
        if (plays === GOLD_AFTER && !golden) {
          golden = true
          anim.gild(0)
          link.grantTickets(3, 'carousel:musicbox-gold')
          if (L.musicBox) fx.emitBurst(L.musicBox.x, groundHeight(L.musicBox.x, L.musicBox.z) + 1.6, L.musicBox.z, 0xf4c84a, 28, true)
          toasts.push('第三回转完：一匹小木马镀成了金马，获赠 3 张星运奖券！')
        }
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      spinT = -1
      rideActive = false
      shotT = -1
      demoSpotlightS = 0
      pendingSettlement = null
      ui.updateRideHud(null, null, 0, null)
      ui.closePanel()
      stopVoice()
    },
    dispose() {
      stopVoice()
      offKeys()
      offTouch()
      hud?.dispose()
      rider.dispose()
      finale.dispose()
      snapper.dispose()
      ui.dispose()
      fx.dispose()
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
      if (verify) delete (globalThis as Record<string, unknown>).__mldCarousel
    },
  }
}

const carouselMod: ParkMod = {
  id: RIDE_ID,
  // 马背看得见自己：乘坐相机默认环绕（C 仍可切第一视角）
  flow: { ...flow, camera: { ...flow.camera, mode: 'orbit', orbitM: CAROUSEL_ORBIT_M, orbitYaw: carouselMyOrbitYaw } },
  mount,
}
export default carouselMod
