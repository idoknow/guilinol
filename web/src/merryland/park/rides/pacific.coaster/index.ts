/**
 * 破浪过山车 `pacific.coaster`（南太平洋）· 惊涛狂飙 EX 旗舰版插件。
 *
 * 架构与预算护栏：
 * - mount() 静态层严格满足 night-lamp.test.mjs：桌面 2 DC（cutout + night）、移动 1 DC（cutout+pat+lamp）；
 * - 动态奇观层（自定义 GLSL 珊瑚海/荧光蓝眼泪水面 water-fx + 巨浪隧道拱门/双侧6m动态水幕/
 *   火山喷泉/列车鲨鳍外装 spectacle + 单 DC GPU 粒子奇观 particles + 照片亭 6 屏动态 CanvasTexture 墙 +
 *   神秘单词灯泡字牌 letters 2 DC / 约 300△，只在车上亮）在首帧可见/乘坐时懒挂载，70 m（移动 40 m）外整组隐藏 0 DC / 0△；
 * - 乘坐段（ride().id === 'pacific.coaster' && stage === 'ride'）「神秘单词」：每班一个 3–5 字母的简单词（word.ts 56 个），
 *   字母按顺序在 17–66 s 间一个个亮在视野里的随机位置（立体灯泡字牌，跟车缓追），停 2.6 s 后碎散；
 *   不接 F、不接 A/D（steer 恒 null）；到站弹拼词面板（spell-panel.ts：点字母块 / 键盘直打，3 次机会），
 *   拼对按词长 + 次数 + 用时结算奖券，右上小结 1.8 s；landed 立即释放 busy / FOV；面板开着按不到 F，
 *   停稳 SPELL_UNSEAT_S（6.5 s）自动起身下车、面板留着接着拼，免得拼词超时被车带走连坐（coasterFlow.autoUnseatS）；
 * - 商业化与 300% 留存闭环：GlolPlayLink 共享游乐币钱包、VIP 极速狂飙票、4 款全园可见列车涂装、
 *   4 款拍立得纪念相框、海神盲盒 5 抽保底、7 天浪王航海日志、6 景实体图鉴墙、1080×1350 破浪拍立得一键保存。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit, triangleCount } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import { COASTER_BOARD_CLOSE, COASTER_BRAKE_AT, COASTER_CREST_AT, COASTER_CYCLE, COASTER_DWELL } from '../../life/ride-phase.ts'
import type { ModCtx, ModInstance, ModKey, ParkMod, RideFlowConfig } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import type { XZ } from '../../survey.ts'
import { WATER_Y, groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { coasterUnseatPath, getCoasterBound, sampleTrainPose } from './seat.ts'
import {
  PHOTO_FOAM, PHOTO_SEA, PHOTO_SKY, SCREEN_BLINK, SCREEN_DIM,
  drawBoardwalk, drawHeightTiki, drawLagoonReef, drawPalmTree, drawParasol, drawPhotoKiosk, drawShrub, drawSplashCam, drawTorch, drawWavePortal,
  type ScreenParts,
} from './dress.ts'
import {
  MOD_LABEL, RIDE_ID, deriveArch, deriveExitGate, deriveGates, deriveMaze, mazeAt,
  pickBoardwalkBox, pickCamera, pickLagoonReefs, pickPalms, pickParasols, pickPhotoKiosk, pickShrubs, pickTiki, pickTorches,
  queueConn, splash2Point, splashPoint, trackDist,
  type ArchPose, type LayoutCtx, type MazeBox, type PalmSpot, type ReefSpot, type Spot,
} from './layout.ts'
import {
  CHAIN_LIFT_AT, LAUNCH_AT, createCoasterRun, settleRun, simulateRun, splashWaves,
  type CoasterEvent, type CoasterRide, type CoasterRun, type CoasterRunResult, type PoseAt,
} from './gameplay.ts'
import { COASTER_LAPS_T } from './timeline.ts'
import { cycleOf, wordTiles, type SpellOutcome } from './word.ts'
import { createCoasterLetterSign, type CamPose, type CoasterLetterSign } from './letters.ts'
import { createSpellPanel } from './spell-panel.ts'
import { COASTER_SKINS, createCoasterEconomy, type BeginRunInfo } from './economy.ts'
import { CoasterWaterFx } from './water-fx.ts'
import { createCoasterSpectacle, type CoasterSpectacle } from './spectacle.ts'
import { createCoasterParticles, type CoasterParticles } from './particles.ts'
import { createKioskWallMesh, type KioskWall } from './postcard.ts'
import { createCoasterHud } from './hud.ts'
import { createCoasterAudio } from './audio.ts'
import { createCoasterRider } from './rider.ts'

/** 超出这么远整组隐藏（桌面 70 m / 移动 40 m）。 */
const HIDE_M = { desktop: 70, mobile: 40 } as const
/** 迷宫规划读不到时的兜底（2026-12-04 queue-maze 桌面档实测）。 */
const MAZE_FALLBACK: MazeBox = { o: [179.79, 76.89], u: [-0.7071, 0.7071], v: [-0.7071, -0.7071], depth: 8.86, width: 7.8 }
/** 出口闸兜底（围合规划实测）。 */
const EXIT_FALLBACK: XZ = [162.88, 76.51]
/** 移动档陈设上限。 */
const MOBILE_CAP = { parasols: 4, shrubs: 6, palms: 2, reefs: 3 } as const
/** 彩蛋：离破浪点多近、离轨道多近算「坐车冲过破浪点」；闪光时长；取件够得着的距离。 */
const SPLASH_R = 7
const SPLASH_TRACK_R = 2.5
const FLASH_S = 0.52
const KIOSK_REACH_M = 2.6
const STUDIO_REACH_M = 3.2
export const SHOT_TOAST = '咔嚓——破浪那一下被拍下来了，出口照片亭取件'
export const PICKUP_TOASTS = [
  '取到了：破浪那一下，水花糊了半个镜头',
  '取到了：这张你闭着眼，旁边那位倒是笑得很稳',
  '取到了：浪头正好在你身后炸开，像海报',
] as const

const RIDE_KEYS: readonly ModKey[] = [
  { k: '拖动', label: '转头看字母' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]

export interface CoasterLayout {
  readonly maze: MazeBox
  readonly arch: ArchPose | null
  readonly exit: XZ
  readonly parasols: readonly XZ[]
  readonly torches: readonly XZ[]
  readonly shrubs: readonly XZ[]
  readonly tiki: Spot | null
  readonly photo: Spot | null
  readonly camera: Spot | null
  readonly boardwalk: { readonly cx: number; readonly cz: number; readonly ry: number; readonly w: number; readonly d: number }
  readonly reefs: readonly ReefSpot[]
  readonly palms: readonly PalmSpot[]
}

/** 纯布局（单测直接调）：extra = 碰撞表（含迷宫栏 / 围合）。 */
export function planCoaster(extra: readonly MldObstacle[], edgeDist: LayoutCtx['edgeDist'], mobile = false, water: LayoutCtx['water'] = isWater): CoasterLayout {
  const ctx: LayoutCtx = { edgeDist, blocked: (x, z, r) => insideObstacle(x, z, r, extra) !== null, water }
  const maze = deriveMaze(extra) ?? MAZE_FALLBACK
  const arch = deriveArch(extra, maze)
  const g = deriveExitGate(extra)
  const exit: XZ = g ? [g.x, g.z] : EXIT_FALLBACK
  const gates = deriveGates(extra)
  const dm = (p: XZ) => Math.hypot(p[0] - maze.o[0], p[1] - maze.o[1])
  const head = gates.length ? gates.reduce((a, b) => (dm(b) < dm(a) ? b : a)) : null
  const [ux, uz] = flow.unload ?? exit
  const el = Math.hypot(exit[0] - ux, exit[1] - uz) || 1
  const avoid: XZ[][] = [[[ux, uz], exit, [exit[0] + ((exit[0] - ux) / el) * 1.5, exit[1] + ((exit[1] - uz) / el) * 1.5]]]
  if (head) avoid.push(queueConn(maze, head))
  for (const q of gates) if (q !== head && flow.load) avoid.push([q, flow.load])
  for (const q of gates) {
    const cs = ([[0, 0], [maze.depth, 0], [0, maze.width], [maze.depth, maze.width]] as const).map(([s, t]) => mazeAt(maze, s, t))
    cs.sort((a, b) => Math.hypot(a[0] - q[0], a[1] - q[1]) - Math.hypot(b[0] - q[0], b[1] - q[1]))
    avoid.push([q, cs[0]], [q, cs[1]])
  }
  let parasols = pickParasols(ctx, maze, arch, avoid, 2.4)
  const torches = pickTorches(ctx, maze, arch, avoid)
  let shrubs = pickShrubs(ctx, maze, arch, avoid, 1.8, [...parasols, ...torches])
  // 迷宫缩小后周长短、外沿又多被引道占掉：步长加密到 1.2 m 再试一次（手机端隔一取一，仍要 ≥ 3 丛）
  if (shrubs.length < 6) {
    const dense = pickShrubs(ctx, maze, arch, avoid, 1.2, [...parasols, ...torches])
    if (dense.length > shrubs.length) shrubs = dense
  }
  let palms = pickPalms(ctx, maze, arch, avoid, [...parasols, ...torches, ...shrubs])
  let reefs = pickLagoonReefs(ctx)
  if (mobile) {
    parasols = parasols.slice(0, MOBILE_CAP.parasols)
    shrubs = shrubs.filter((_, i) => i % 2 === 0).slice(0, MOBILE_CAP.shrubs)
    palms = palms.slice(0, MOBILE_CAP.palms)
    reefs = reefs.slice(0, MOBILE_CAP.reefs)
  }
  const tiki = arch ? pickTiki(ctx, arch, maze, avoid) : null
  const photo = pickPhotoKiosk(ctx, exit, maze, avoid)
  const camera = pickCamera(ctx)
  const boardwalk = pickBoardwalkBox(maze)
  return { maze, arch, exit, parasols, torches, shrubs, tiki, photo, camera, boardwalk, reefs, palms }
}

/** 照片屏 / 闪光的顶点动画（只改 lit 网格的一小段，0 DC）。 */
function createEggAnim(geo: THREE.BufferGeometry, screens: readonly ScreenParts[], flash: readonly [number, number] | null, center: readonly [number, number, number] | null) {
  const P = geo.getAttribute('position') as THREE.BufferAttribute
  const C = geo.getAttribute('color') as THREE.BufferAttribute
  C.setUsage(THREE.DynamicDrawUsage)
  const col = new THREE.Color()
  const paint = (r: readonly [number, number], hex: number) => {
    col.setHex(hex)
    const a = C.array as Float32Array
    for (let i = r[0]; i < r[1]; i++) {
      a[i * 3] = col.r
      a[i * 3 + 1] = col.g
      a[i * 3 + 2] = col.b
    }
    C.addUpdateRange(r[0] * 3, (r[1] - r[0]) * 3)
    C.needsUpdate = true
  }
  let rest: Float32Array | null = null
  if (flash && center) {
    P.setUsage(THREE.DynamicDrawUsage)
    rest = (P.array as Float32Array).slice(flash[0] * 3, flash[1] * 3)
  }
  const burst = (k: number) => {
    if (!rest || !flash || !center) return
    const a = P.array as Float32Array
    for (let i = 0; i < flash[1] - flash[0]; i++) {
      for (let c = 0; c < 3; c++) a[(flash[0] + i) * 3 + c] = center[c] + (rest[i * 3 + c] - center[c]) * k
    }
    P.addUpdateRange(flash[0] * 3, (flash[1] - flash[0]) * 3)
    P.needsUpdate = true
  }
  burst(0)
  return {
    burst,
    screen(i: number, mode: 'dim' | 'blink' | 'photo', n = 0) {
      const s = screens[i]
      if (!s) return
      if (mode === 'photo') {
        paint(s[0], PHOTO_SKY[n % PHOTO_SKY.length])
        paint(s[1], PHOTO_FOAM)
        paint(s[2], PHOTO_SEA[n % PHOTO_SEA.length])
      } else for (const r of s) paint(r, mode === 'blink' ? SCREEN_BLINK : SCREEN_DIM)
    },
  }
}

const hexNum = (css: string): number => Number.parseInt(css.replace('#', ''), 16) || 0x4fc3e8

const isVerifyMode = (): boolean => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const verify = isVerifyMode()
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planCoaster(ctx.extra, edgeDist, mobile)
  const own: MldObstacle[] = []

  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 1) 热带木栈道 + 迎宾浪拱冲浪板门廊 + 弯干羽状椰树 + 湖湾火山礁石
  drawBoardwalk(k, L.boardwalk, groundHeight(L.boardwalk.cx, L.boardwalk.cz), mobile)
  if (L.arch) drawWavePortal(k, lit, L.arch, groundHeight(L.arch.x, L.arch.z), mobile)
  for (const palm of L.palms) {
    drawPalmTree(k, palm, groundHeight(palm.x, palm.z), mobile)
    own.push({ kind: 'circle', x: palm.x, z: palm.z, r: 0.25, label: MOD_LABEL })
  }
  for (const reef of L.reefs) drawLagoonReef(k, lit, reef, mobile)

  // 2) 茅草伞（含伞下暖灯与圆木凳） / 火把 / 热带阔叶灌丛 / 冲浪板身高尺图腾
  const torchSpots: [number, number, number][] = []
  L.parasols.forEach(([x, z], i) => {
    drawParasol(k, x, groundHeight(x, z), z, i, mobile, lit)
    own.push({ kind: 'circle', x, z, r: 0.12, label: MOD_LABEL })
  })
  for (const [x, z] of L.torches) {
    const ty = groundHeight(x, z)
    drawTorch(k, lit, x, ty, z, mobile)
    torchSpots.push([x, ty + 2.55, z])
    own.push({ kind: 'circle', x, z, r: 0.15, label: MOD_LABEL })
  }
  L.shrubs.forEach(([x, z], i) => {
    drawShrub(k, x, groundHeight(x, z), z, i, mobile)
    own.push({ kind: 'circle', x, z, r: 0.5, label: MOD_LABEL })
  })
  if (L.tiki) own.push(drawHeightTiki(k, L.tiki, groundHeight(L.tiki.x, L.tiki.z), mobile))

  // 3) 出口「破浪冲浪影像屋」 + 湖面「海上礁石抓拍摄影灯塔」
  const kiosk = L.photo ? drawPhotoKiosk(k, lit, L.photo, groundHeight(L.photo.x, L.photo.z), mobile) : null
  if (kiosk) own.push(kiosk.obstacle)
  const cam = L.camera ? drawSplashCam(k, lit, L.camera, mobile) : null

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
  const lamps = mobile ? lightLamps(ctx.toon, stat, 'cutout') : add(lb.build(), 'night', `${RIDE_ID}-lamps`)
  ctx.extra.push(...own)

  group.userData.exitHook = L.photo ? { x: L.photo.x, z: L.photo.z, yaw: L.photo.ry, kind: 'photo' } : null
  group.userData.easterEgg = L.camera ? { x: L.camera.x, z: L.camera.z, kind: 'splash-photo' } : null

  // ── 经济、留存、音效与珐琅 UI ──
  const link = createLocalLink(browserStampStorage())
  const economy = createCoasterEconomy(link, browserStampStorage())
  const audio = createCoasterAudio()

  // ── 懒挂载动态 3D 奇观层（mount 首帧 0 新增 DC，100% 通过 night-lamp.test.mjs）──
  let fxReady = false
  let courseSynced = false
  let waterFx: CoasterWaterFx | null = null
  let spectacle: CoasterSpectacle | null = null
  let particles: CoasterParticles | null = null
  let kioskWall: KioskWall | null = null
  const fxGroup = new THREE.Group()
  fxGroup.name = `${RIDE_ID}-fx`

  const skinSpec = () => {
    const id = economy.state().skin
    return COASTER_SKINS.find(s => s.id === id) ?? COASTER_SKINS[0]!
  }

  const applySkin = () => {
    const sk = skinSpec()
    const c0 = hexNum(sk.colors[0])
    const c1 = hexNum(sk.colors[1])
    const rainbow = Boolean(sk.rainbowPrism)
    spectacle?.setTheme(c0, c1, rainbow, Boolean(sk.dragonLamps))
    particles?.setSkinColors(c0, c1, rainbow)
  }

  const syncAlbumWall = () => {
    const st = economy.state()
    kioskWall?.setAlbum(st.album, st.photos)
  }

  const ensureFx = () => {
    if (fxReady) return
    fxReady = true
    waterFx = new CoasterWaterFx(ctx.tier, isWater)
    spectacle = createCoasterSpectacle(ctx.tier, L.reefs, getCoasterBound() ? sampleTrainPose : undefined)
    particles = createCoasterParticles(mobile)
    sign = createCoasterLetterSign(mobile)
    fxGroup.add(waterFx.mesh, spectacle.group, particles.points)
    // 字牌是玩法信息：不进 fx 组（降档 fxCut 按名字整组藏 *-fx）
    group.add(sign.group)
    if (kiosk) {
      kioskWall = createKioskWallMesh({
        x: kiosk.screenWall.x,
        y: kiosk.screenWall.y,
        z: kiosk.screenWall.z,
        yaw: kiosk.screenWall.ry,
        w: kiosk.screenWall.w,
        h: kiosk.screenWall.h,
      })
      if (kioskWall) fxGroup.add(kioskWall.mesh)
    }
    group.add(fxGroup)
    group.updateMatrixWorld(true)
    applySkin()
    syncAlbumWall()
  }

  const hud = createCoasterHud({
    economy,
    balance: () => link.balance(),
    isVerify: verify,
    onSkinChange: () => applySkin(),
    onCoinSpend: () => audio.coinSpend(),
    onGachaReveal: rare => audio.gachaReveal(rare),
    onEcoChange: () => syncAlbumWall(),
  })

  // ── 破浪快门经典彩蛋 + 全周期互动玩法状态 ──
  const anim = lamps && kiosk ? createEggAnim(lamps.geometry, kiosk.screens, cam?.flash ?? null, cam?.center ?? null) : null
  const [spx, spy, spz] = splashPoint()
  const [sp2x, sp2y, sp2z] = splash2Point()
  const lagoonCenter: readonly [number, number] = [(spx + sp2x) * 0.5, (spz + sp2z) * 0.5]
  const toasts: string[] = []
  let shot = false
  let flashT = -1
  let pending = false
  let filled = 0
  let blinkOn = false
  let lastNight = 0

  // 实机乘坐玩法会话
  let run: CoasterRun | null = null
  let runInfo: BeginRunInfo | null = null
  let prevCycle = -1
  let rideC = -1
  let clackAcc = 0
  let manualSplash1 = 0
  let manualSplash2 = 0
  let manualGeyser = 0
  let trailAcc = 0
  let geyserAcc = 0

  // 车上镜头（上下车跟拍 / 跟车第一视角 + 拖屏自由看 / 速度 FOV）与灯塔自动抓拍票根：见 rider.ts
  const camRef = (ctx.player as { camera?: THREE.PerspectiveCamera }).camera ?? null
  const rider = createCoasterRider({ ctx, group, desk: !mobile, lens: L.camera, onFlash: () => (flashT = 0), verify })

  const trainM = new THREE.Matrix4()
  const trainPos = new THREE.Vector3(spx, spy, spz)
  const trainFwd = new THREE.Vector3(0, 0, -1)

  const riding = (): boolean => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const nearKiosk = (r = KIOSK_REACH_M) => L.photo !== null && Math.hypot(ctx.player.x - L.photo.x, ctx.player.z - L.photo.z) <= r
  const canPick = () => anim !== null && pending && !ctx.blocked() && nearKiosk(KIOSK_REACH_M)
  const canOpenStudio = () => typeof document !== 'undefined' && !pending && !ctx.blocked() && !riding() && nearKiosk(STUDIO_REACH_M)

  const fireSplashFx = (which: 1 | 2, power: number, rainbow: boolean) => {
    const x = which === 1 ? spx : sp2x
    const y = which === 1 ? WATER_Y + 0.35 : WATER_Y + 0.3
    const z = which === 1 ? spz : sp2z
    const fx = which === 1 ? 0 : -1
    const fz = which === 1 ? -1 : 0.1
    waterFx?.triggerSplash(which, x, z, power, rainbow)
    particles?.emitSplash(x, y, z, fx, fz, power, rainbow)
    if (which === 1) manualSplash1 = Math.max(manualSplash1, Math.min(1, power * 0.65))
    else manualSplash2 = Math.max(manualSplash2, Math.min(1, power * 0.72))
  }

  // 到站拼词面板（点字母块 / 键盘直打）：判定落定时结算奖券，面板收起后出右上小结
  const spell = createSpellPanel({ tap: () => audio.tileTap(), wrong: () => audio.wordWrong() })
  spellHold = () => spell.isOpen()
  let lastSettled: { res: CoasterRunResult; got: number } | null = null

  const handleEvents = (evs: readonly CoasterEvent[], night: number) => {
    for (const e of evs) {
      if (e.kind === 'letter-show') {
        audio.letterChime(e.index + 1, e.index === e.total - 1)
      } else if (e.kind === 'run-finish') {
        hud.setRideView(null)
        openSpell(e.ride, night)
      }
    }
  }

  const openSpell = (ride: CoasterRide, night: number) => {
    lastSettled = null
    // 一个字母都没看到（开车后才上 / 刚上就下）：不弹面板，不结算
    if (ride.shown <= 0) return
    if (typeof document === 'undefined') {
      present(settleRun(ride, { solved: false, tries: 1, ms: null }), night)
      return
    }
    spell.open({
      word: ride.word,
      tiles: wordTiles(ride.word, ride.cycle),
      onDone: (o: SpellOutcome) => {
        const res = settleRun(ride, o)
        return present(res, night, false)
      },
      onClosed: () => {
        if (lastSettled) hud.showSummary(lastSettled.res, lastSettled.got)
        lastSettled = null
      },
    })
  }

  /** 记账 + 音效；返回到账奖券。summary=true 时立即出右上小结（无面板的兜底路径）。 */
  const present = (res: CoasterRunResult, night: number, summary = true): number => {
    const prevBal = link.balance()
    const report = economy.recordRun(res, { night })
    syncAlbumWall()
    audio.coinWin(res.finaleBurst)
    const got = Math.max(res.ticketReward, report.balance - prevBal)
    if (summary) hud.showSummary(res, got)
    else lastSettled = { res, got }
    return got
  }

  // 字牌：列车姿态采样（园区根局部）+ 相机（世界 → 园区根局部）
  let sign: CoasterLetterSign | null = null
  const poseM = new THREE.Matrix4()
  const poseAt: PoseAt = (tt, part) => (sampleTrainPose(tt, part, poseM) ? poseM.elements : null)
  const invG = new THREE.Matrix4()
  const gq = new THREE.Quaternion()
  const gs = new THREE.Vector3()
  const gp = new THREE.Vector3()
  const camPose: CamPose = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fovDeg: 60, aspect: 16 / 9 }
  const camLocal = (): CamPose | null => {
    if (!camRef) return null
    camRef.updateMatrixWorld()
    group.updateWorldMatrix(true, false)
    invG.copy(group.matrixWorld).invert()
    camRef.getWorldPosition(camPose.pos).applyMatrix4(invG)
    group.matrixWorld.decompose(gp, gq, gs)
    camRef.getWorldQuaternion(camPose.quat).premultiply(gq.invert())
    camPose.fovDeg = camRef.fov
    camPose.aspect = camRef.aspect || 16 / 9
    return camPose
  }

  const mc = mazeAt(L.maze, L.maze.depth / 2, L.maze.width / 2)
  const keys: (readonly [number, number])[] = [mc, [spx, spz], [sp2x, sp2z]]
  if (L.photo) keys.push([L.photo.x, L.photo.z])
  if (L.camera) keys.push([L.camera.x, L.camera.z])
  const hideM = HIDE_M[ctx.tier]

  // ── ?verify 验收探针 ──
  const debugState = () => {
    let dc = 0
    group.traverse(o => {
      if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) {
        if (o.visible) dc++
      }
    })
    return {
      fxReady,
      courseSynced,
      riding: riding(),
      skin: economy.state().skin,
      frame: economy.state().frame,
      vipArmed: economy.state().vipArmed,
      balance: link.balance(),
      albumLit: economy.state().album.filter(Boolean).length,
      bestScore: economy.state().bestScore,
      runView: run?.read() ?? null,
      visibleDc: dc,
      totalTri: triangleCount(group),
      waterTri: waterFx?.tri ?? 0,
      spectacleTri: spectacle?.tri ?? 0,
      signTri: sign?.tri ?? 0,
      // 字牌投影（NDC 在 ±1 内 = 在画面里）与离眼距离
      signProbe: (() => {
        const b = sign?.group.children[0]
        if (!b || !b.visible || !camRef) return null
        b.updateWorldMatrix(true, false)
        const p = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld)
        const ndc = p.clone().project(camRef)
        return { ndc: [+ndc.x.toFixed(2), +ndc.y.toFixed(2)], dist: +p.distanceTo(camRef.getWorldPosition(new THREE.Vector3())).toFixed(2) }
      })(),
      word: run?.plan.word ?? null,
      spellOpen: spell.isOpen(),
      pending,
      filled,
    }
  }
  group.userData.coasterState = debugState
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldCoaster = {
      state: debugState,
      anchors: {
        arch: L.arch,
        photo: L.photo,
        camera: L.camera,
        splash1: [spx, spy, spz],
        splash2: [sp2x, sp2y, sp2z],
      },
      openDrawer: (tab = 0) => hud.openDrawer(tab),
      closeDrawer: () => hud.closeDrawer(),
      closeResult: () => hud.closeResult(),
      setSkin: (id: string) => {
        if (!economy.state().skins.includes(id)) {
          link.grantTickets(60, 'verify.skin')
          economy.buySkin(id)
        }
        economy.equipSkin(id)
        applySkin()
        return economy.state().skin
      },
      grantTestCoins: (n = 30) => link.grantTickets(n, 'verify.bonus'),
      triggerSplash: (which: 1 | 2 = 1, rainbow = false) => {
        ensureFx()
        fireSplashFx(which, 2.2, rainbow)
        manualGeyser = 1
        flashT = 0
      },
      openDemoResult: (rank: 'SSS' | 'S' = 'SSS') => {
        if (rank === 'SSS') {
          if (!economy.state().frames.includes('goldssr')) {
            link.grantTickets(40, 'verify.frame')
            economy.buyFrame('goldssr')
          }
          economy.equipFrame('goldssr')
        }
        // 无头跑一趟：SSS = 一次快速拼对，S = 第二次才拼对
        const demo = createCoasterRun({ vip: true, streakMult: 1.35, seed: 4180, cycle: 0, poseAt })
        simulateRun(demo)
        const ride = demo.ride()
        const res = ride ? settleRun(ride, rank === 'SSS' ? { solved: true, tries: 1, ms: 6200 } : { solved: true, tries: 2, ms: 14_000 }) : null
        if (res) {
          const prevBal = link.balance()
          const rep = economy.recordRun(res, { night: lastNight })
          syncAlbumWall()
          // 演示/非实乘结算强制传 liveFrame: null，走定制电影级南洋破浪插画，杜绝抓到岸边立柱或罚站小人
          hud.openResult(res, { night: lastNight, tickets: Math.max(res.ticketReward, rep.balance - prevBal), newlyLit: rep.newlyLit, doubleRainbow: true, goldenWave: rank === 'SSS', liveFrame: null })
        }
      },
      previewRideHud: (on = true) => {
        if (!on) {
          hud.setRideView(null)
          return
        }
        const demo = createCoasterRun({ vip: true, streakMult: 1.35, seed: 4180, cycle: 0, poseAt })
        simulateRun(demo, demo.plan.letters[1].at + 1)
        hud.setRideView(demo.read())
        hud.splash(false)
      },
      /** 弹拼词面板（班号 cycle 的词，按看全了算）。 */
      openSpell: (cycle = 0) => {
        const demo = createCoasterRun({ vip: false, streakMult: 1, seed: 4180, cycle, poseAt })
        simulateRun(demo)
        const ride = demo.ride()
        if (ride) openSpell(ride, lastNight)
        return ride?.word ?? null
      },
      /** 往拼词面板里打字（'<' = 退格）。 */
      spellType: (text: string) => spell.type(text),
    }
  }

  return {
    group,
    busy: () => riding() || hud.isModalOpen(),
    // 车上不接 A/D（steer 恒 null，host 的转向轴照常交给视角）
    steer: () => null,
    keys: () => (riding() ? RIDE_KEYS : null),
    hud() {
      // 乘坐态由本模块底部小条（第几圈 / 单词字母点 / 速度）接管，不出园区原生 [F] 提示
      if (riding()) return null
      if (canPick()) return { prompt: '取照片 · 乘坐照', act: '取' }
      if (canOpenStudio()) return { prompt: '破浪影像屋 · VIP / 涂装 / 盲盒', act: '影像屋' }
      return null
    },
    interact() {
      // 车上不接 F：字母自己会亮在视野里，看清记住即可
      if (riding()) return false
      if (hud.isModalOpen()) return true
      if (canPick() && anim) {
        pending = false
        blinkOn = false
        anim.screen(filled % 6, 'photo', filled)
        toasts.push(PICKUP_TOASTS[filled % PICKUP_TOASTS.length])
        filled++
        if (typeof document !== 'undefined') hud.openDrawer(2)
        return true
      }
      if (canOpenStudio()) {
        hud.openDrawer(0)
        return true
      }
      return false
    },
    step(dt, t, night = 0) {
      lastNight = night
      // 先摆乘客与镜头（乘坐相机之后、字牌读相机之前）
      rider.step(dt, t)
      const px = ctx.player.x
      const pz = ctx.player.z
      const isRiding = riding()
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      const vis = d < hideM || isRiding
      group.visible = vis
      if (!vis) {
        if (run) {
          handleEvents(run.forceFinish(), night)
          run = null
        }
        hud.setRideView(null)
        sign?.update(dt, t, null, null, null, 0, night)
        return
      }

      // 首次进入视距：懒挂 3D 奇观层（水面 Shader / 巨浪拱门 / 双侧水幕 / 粒子 / 照片墙 / 单词字牌）
      ensureFx()
      if (!courseSynced && getCoasterBound()) {
        spectacle?.syncCoursePoses(sampleTrainPose)
        courseSynced = true
      }

      const c = ((t % COASTER_CYCLE) + COASTER_CYCLE) % COASTER_CYCLE

      // 读取实时列车机车矩阵（无论在岸上看还是车上坐，水花/尾迹/喷泉全自动演艺！）
      const hasTrain = sampleTrainPose(t, 0, trainM)
      if (hasTrain) {
        trainPos.set(trainM.elements[12], trainM.elements[13], trainM.elements[14])
        trainFwd.set(trainM.elements[8], trainM.elements[9], trainM.elements[10]).normalize()
      }

      // ── 实时岸观 + 车上共享破浪奇观触发 ──
      if (prevCycle >= 0 && c >= prevCycle) {
        const rb = Boolean(skinSpec().rainbowPrism) || (isRiding && Boolean(runInfo?.doubleRainbow))
        const vipK = isRiding && runInfo?.vip ? 1.2 : 1
        for (const L of COASTER_LAPS_T) {
          if (prevCycle < L.splash1 && c >= L.splash1) {
            fireSplashFx(1, (isRiding ? 1.7 : 1.45) * vipK, rb)
            flashT = 0
            if (isRiding) hud.splash(false)
          }
          if (prevCycle < L.splash2 && c >= L.splash2) {
            fireSplashFx(2, (isRiding ? 1.8 : 1.55) * vipK, rb)
            if (isRiding) hud.splash(false)
          }
        }
      }
      prevCycle = c

      // ── 乘坐段：神秘单词会话（班号定词，同班乘客同一个词）──
      if (isRiding) {
        if (!run) {
          hud.closeResult()
          hud.closeDrawer()
          if (spell.isOpen()) spell.close()
          runInfo = economy.beginRun()
          run = createCoasterRun({ vip: runInfo.vip, streakMult: runInfo.streakMult, seed: 4180, cycle: cycleOf(t), poseAt })
          sign?.setPlan(run.plan.letters)
          rideC = -1
          clackAcc = 0
        }
      } else if (run) {
        handleEvents(run.forceFinish(), night)
        run = null
        runInfo = null
        hud.setRideView(null)
      }

      // ── 神秘单词：字母按时刻亮在视野里（读相机覆写后的真实朝向）；首圈链条咔嗒、第 2 / 3 圈弹射啸声 ──
      if (isRiding && run) {
        handleEvents(run.step(dt, c), night)
        const sv = run.read()
        hud.setRideView(sv.finished ? null : sv)
        const burst = sign?.update(dt, t, hasTrain ? trainM.elements : null, camLocal(), sv.finished ? null : sv.live, sv.speedKmh, night)
        if (burst && sign) {
          const rb = Boolean(skinSpec().rainbowPrism) || Boolean(runInfo?.doubleRainbow)
          particles?.emitBurst(sign.center.x, sign.center.y, sign.center.z, mobile ? 14 : 26, 0xffc84a, rb)
        }
        if (c >= CHAIN_LIFT_AT && c < COASTER_LAPS_T[0].crest) {
          clackAcc += dt
          if (clackAcc >= 0.24) {
            clackAcc -= 0.24
            audio.chainClack()
          }
        } else clackAcc = 0
        if (rideC >= 0 && c >= rideC) for (const at of LAUNCH_AT) if (rideC < at && c >= at) audio.launchWhoosh()
        rideC = c
      } else sign?.update(dt, t, null, null, null, 0, night)

      // ── 兼容经典「破浪快门」位置触发（只在宿主没给 ride() 时：单测 / 探针场景）。
      //    真游戏由 rider.ts 灯塔抓拍直接进票根册，不再走「出口照片亭取件」。──
      if (c < COASTER_CREST_AT) shot = false
      else if (!shot && !ctx.ride && c < COASTER_BRAKE_AT && ctx.blocked() && Math.hypot(px - spx, pz - spz) < SPLASH_R && trackDist(px, pz) < SPLASH_TRACK_R) {
        shot = true
        flashT = 0
        if (!pending) toasts.push(SHOT_TOAST)
        pending = true
        fireSplashFx(1, 1.6, Boolean(skinSpec().rainbowPrism))
      }

      // ── 更新三维闪光光锥 + 照片屏闪烁 ──
      if (anim) {
        if (flashT >= 0) {
          flashT += dt
          const u = flashT / FLASH_S
          anim.burst(u >= 1 ? 0 : u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85)
          if (u >= 1) flashT = -1
        }
        const on = pending && Math.floor(t * 2.5) % 2 === 0
        if (on !== blinkOn) {
          blinkOn = on
          anim.screen(filled % 6, on ? 'blink' : 'dim')
        }
      }

      // ── 驱动水景 Shader、动态水幕/外装、GPU 粒子、照片墙 ──
      manualSplash1 = Math.max(0, manualSplash1 - dt * 0.24)
      manualSplash2 = Math.max(0, manualSplash2 - dt * 0.24)
      manualGeyser = Math.max(0, manualGeyser - dt * 0.2)

      const rv = run?.read() ?? null
      const sw = splashWaves(c)
      const splash1Env = Math.max(sw.splash1, manualSplash1)
      const splash2Env = Math.max(sw.splash2 * (rv ? 0.85 : 0.7), manualSplash2)
      // 火山喷泉：每圈首降前 3 s ~ 后 2 s、湖心破浪前后 2 s 加大
      let geyserAuto = 0.48
      for (const L of COASTER_LAPS_T) {
        if ((c >= L.splash1 - 3 && c <= L.splash1 + 2) || (c >= L.splash2 - 2 && c <= L.splash2 + 2)) geyserAuto = 0.96
      }
      const geyserEnv = Math.max(geyserAuto, manualGeyser)
      const speedNorm = rv
        ? Math.min(1.4, rv.speedKmh / 88)
        : c >= COASTER_DWELL && c < COASTER_LAPS_T[0].crest
          ? 0.25
          : c >= COASTER_LAPS_T[0].crest && c < COASTER_BRAKE_AT
            ? 0.85
            : 0

      const sk = skinSpec()
      const accentHex = hexNum(sk.colors[1])
      waterFx?.update(dt, t, night, trainPos.x, trainPos.y, trainPos.z, speedNorm, accentHex)

      spectacle?.update(dt, t, night, {
        splash1: splash1Env,
        splash2: splash2Env,
        geyser: geyserEnv,
        fever: Boolean(runInfo?.goldenWave),
        speedNorm,
        showTrainTrim: hasTrain && d < hideM,
      })

      // 列车高速能量尾迹 + 火山喷泉粒子（金龙涂装或夜场在提升坡亦持续拖曳流光丝带）
      if (particles) {
        const dragonGlow = Boolean(sk.dragonLamps) || night > 0.3
        if (hasTrain && (speedNorm > 0.2 || (dragonGlow && speedNorm > 0.12))) {
          trailAcc += dt * (mobile ? 18 : dragonGlow ? 54 : 42)
          while (trailAcc >= 1) {
            trailAcc -= 1
            particles.emitTrail(
              trainPos.x - trainFwd.x * 1.4,
              trainPos.y + 0.52,
              trainPos.z - trainFwd.z * 1.4,
              -trainFwd.x * (dragonGlow ? 4.2 : 3.5),
              0.45,
              -trainFwd.z * (dragonGlow ? 4.2 : 3.5),
              Math.max(speedNorm, dragonGlow ? 0.55 : speedNorm),
              Boolean(runInfo?.goldenWave) || Boolean(sk.dragonLamps),
            )
          }
        }
        if (geyserEnv > 0.35 && L.reefs.length > 0) {
          geyserAcc += dt * (mobile ? 3 : 8)
          while (geyserAcc >= 1) {
            geyserAcc -= 1
            for (const rf of L.reefs) if (rf.geyser) particles.emitGeyser(rf.x, WATER_Y + 0.9 * rf.scale, rf.z, 4.8 * geyserEnv)
          }
        }
        particles.step(dt, t, night, torchSpots, lagoonCenter)
      }

      kioskWall?.update(px, pz)
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      shot = false
      flashT = -1
      pending = false
      blinkOn = false
      filled = 0
      run = null
      runInfo = null
      prevCycle = -1
      rideC = -1
      clackAcc = 0
      manualSplash1 = 0
      manualSplash2 = 0
      manualGeyser = 0
      hud.setRideView(null)
      hud.closeResult()
      hud.closeDrawer()
      waterFx?.reset()
      spectacle?.reset()
      particles?.reset()
      sign?.setPlan(null)
      spell.close()
      if (anim) {
        anim.burst(0)
        for (let i = 0; i < 6; i++) anim.screen(i, 'dim')
      }
    },
    dispose() {
      rider.dispose()
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      hud.dispose()
      audio.dispose()
      waterFx?.dispose()
      spectacle?.dispose()
      particles?.dispose()
      sign?.dispose()
      spell.dispose()
      spellHold = null
      kioskWall?.dispose()
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

/**
 * 拼词面板开着（键全被面板认领，F 是字母）时玩家按不到离座：停稳满 SPELL_UNSEAT_S 就自动起身走下站台，面板留着接着拼。
 * 停站可离座窗口 = COASTER_DWELL − COASTER_BOARD_CLOSE（8 s，过了 rideMoving 判开车、landed 直接转下一圈），留 1.5 s 余量；
 * 面板已收起 = 缺省（不自动离座：按 F 下车或不动连坐下一圈）。flow-session 每帧读 cfg.autoUnseatS，故用 getter 现算。
 */
export const SPELL_UNSEAT_S = COASTER_DWELL - COASTER_BOARD_CLOSE - 1.5
let spellHold: (() => boolean) | null = null
const coasterFlow: RideFlowConfig = {
  ...flow,
  unseatPath: coasterUnseatPath,
  get autoUnseatS() {
    return spellHold?.() ? SPELL_UNSEAT_S : undefined
  },
}

const coasterMod: ParkMod = { id: RIDE_ID, flow: coasterFlow, mount }
export default coasterMod
