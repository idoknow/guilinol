/**
 * 破浪过山车 `pacific.coaster`（南太平洋）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座 + 上座走位在 ./seat.ts（片区 rides.ts 登记）。
 * 本文件只管陈设与彩蛋：迷宫外沿茅草伞、tiki 火把、热带灌木、牌坊旁身高尺图腾、出口照片取件亭（V2 钩子）、
 * 专属彩蛋「破浪快门」——首降坡底湖面相机桩，玩家坐车冲过破浪点那一下闪光拍照，出口照片亭按 F 取件，屏上逐张亮起。
 *
 * 预算：桌面 2 DC（静态 cutout + 夜灯 night），移动 1 DC；三角形见 coaster.test.mjs。
 * 陈设落点全由 layout.ts 从碰撞表 / 园路 / 轨道中心线算出，迷宫规划变了跟着走。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import { COASTER_BRAKE_AT, COASTER_CREST_AT, COASTER_CYCLE } from '../../life/ride-phase.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import type { XZ } from '../../survey.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { coasterUnseatPath } from './seat.ts'
import {
  PHOTO_FOAM, PHOTO_SEA, PHOTO_SKY, SCREEN_BLINK, SCREEN_DIM, drawHeightTiki, drawParasol, drawPhotoKiosk, drawShrub, drawSplashCam, drawTorch,
  type ScreenParts,
} from './dress.ts'
import {
  MOD_LABEL, RIDE_ID, deriveArch, deriveExitGate, deriveGates, deriveMaze, mazeAt, pickCamera, pickParasols, pickPhotoKiosk, pickShrubs, pickTiki,
  pickTorches, queueConn, splashPoint, trackDist, type ArchPose, type LayoutCtx, type MazeBox, type Spot,
} from './layout.ts'

/** 超出这么远整组隐藏（桌面 70 m / 移动 40 m）。 */
const HIDE_M = { desktop: 70, mobile: 40 } as const
/** 迷宫规划读不到时的兜底（2026-12-04 queue-maze 桌面档实测）。 */
const MAZE_FALLBACK: MazeBox = { o: [179.79, 76.89], u: [-0.7071, 0.7071], v: [-0.7071, -0.7071], depth: 8.86, width: 7.8 }
/** 出口闸兜底（围合规划实测）。 */
const EXIT_FALLBACK: XZ = [162.88, 76.51]
/** 移动档陈设上限。 */
const MOBILE_CAP = { parasols: 4, shrubs: 6 } as const
/** 彩蛋：离破浪点多近、离轨道多近算「坐车冲过破浪点」；闪光时长；取件够得着的距离。 */
const SPLASH_R = 7
const SPLASH_TRACK_R = 2.5
const FLASH_S = 0.45
const KIOSK_REACH_M = 2.6
export const SHOT_TOAST = '咔嚓——破浪那一下被拍下来了，出口照片亭取件'
export const PICKUP_TOASTS = [
  '取到了：破浪那一下，水花糊了半个镜头',
  '取到了：这张你闭着眼，旁边那位倒是笑得很稳',
  '取到了：浪头正好在你身后炸开，像海报',
] as const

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
}

/** 纯布局（单测直接调）：extra = 碰撞表（含迷宫栏 / 围合）。 */
export function planCoaster(extra: readonly MldObstacle[], edgeDist: LayoutCtx['edgeDist'], mobile = false, water: LayoutCtx['water'] = isWater): CoasterLayout {
  const ctx: LayoutCtx = { edgeDist, blocked: (x, z, r) => insideObstacle(x, z, r, extra) !== null, water }
  const maze = deriveMaze(extra) ?? MAZE_FALLBACK
  const arch = deriveArch(extra, maze)
  const g = deriveExitGate(extra)
  const exit: XZ = g ? [g.x, g.z] : EXIT_FALLBACK
  const gates = deriveGates(extra)
  // 不许挡的线：队首闸 → 迷宫角连接道、上客闸 → 上客点、下客点 → 出口闸 → 外
  const dm = (p: XZ) => Math.hypot(p[0] - maze.o[0], p[1] - maze.o[1])
  const head = gates.length ? gates.reduce((a, b) => (dm(b) < dm(a) ? b : a)) : null
  const [ux, uz] = flow.unload ?? exit
  const el = Math.hypot(exit[0] - ux, exit[1] - uz) || 1
  const avoid: XZ[][] = [[[ux, uz], exit, [exit[0] + ((exit[0] - ux) / el) * 1.5, exit[1] + ((exit[1] - uz) / el) * 1.5]]]
  if (head) avoid.push(queueConn(maze, head))
  for (const q of gates) if (q !== head && flow.load) avoid.push([q, flow.load])
  // 引道（闸 → 迷宫口）：V2 台阶互换后上客闸在东台阶，引道斜贴迷宫西沿进口；迷宫口位置不进碰撞表，按闸最近的两个迷宫角夹住引道
  for (const q of gates) {
    const cs = ([[0, 0], [maze.depth, 0], [0, maze.width], [maze.depth, maze.width]] as const).map(([s, t]) => mazeAt(maze, s, t))
    cs.sort((a, b) => Math.hypot(a[0] - q[0], a[1] - q[1]) - Math.hypot(b[0] - q[0], b[1] - q[1]))
    avoid.push([q, cs[0]], [q, cs[1]])
  }
  let parasols = pickParasols(ctx, maze, arch, avoid, 2.4)
  const torches = pickTorches(ctx, maze, arch, avoid)
  let shrubs = pickShrubs(ctx, maze, arch, avoid, 1.8, [...parasols, ...torches])
  if (mobile) {
    parasols = parasols.slice(0, MOBILE_CAP.parasols)
    shrubs = shrubs.filter((_, i) => i % 2 === 0).slice(0, MOBILE_CAP.shrubs)
  }
  const tiki = arch ? pickTiki(ctx, arch, maze, avoid) : null
  const photo = pickPhotoKiosk(ctx, exit, maze, avoid)
  const camera = pickCamera(ctx)
  return { maze, arch, exit, parasols, torches, shrubs, tiki, photo, camera }
}

/** 照片屏 / 闪光的顶点动画（只改 lit 网格的一小段，0 DC）。更新区间由渲染器上传后自己清。 */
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
    /** 第 i 块屏：dim 灭屏 / blink 闪屏 / photo 第 n 张破浪照（天 · 浪 · 海）。 */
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

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planCoaster(ctx.extra, edgeDist, mobile)
  const own: MldObstacle[] = []

  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 1) 茅草伞 / 火把 / 灌木 / 身高尺图腾
  L.parasols.forEach(([x, z], i) => {
    drawParasol(k, x, groundHeight(x, z), z, i, mobile)
    own.push({ kind: 'circle', x, z, r: 0.12, label: MOD_LABEL })
  })
  for (const [x, z] of L.torches) {
    drawTorch(k, lit, x, groundHeight(x, z), z, mobile)
    own.push({ kind: 'circle', x, z, r: 0.15, label: MOD_LABEL })
  }
  L.shrubs.forEach(([x, z], i) => {
    drawShrub(k, x, groundHeight(x, z), z, i, mobile)
    own.push({ kind: 'circle', x, z, r: 0.5, label: MOD_LABEL })
  })
  if (L.tiki) own.push(drawHeightTiki(k, L.tiki, groundHeight(L.tiki.x, L.tiki.z), mobile))
  // 2) 出口照片取件亭（V2 钩子）
  const kiosk = L.photo ? drawPhotoKiosk(k, lit, L.photo, groundHeight(L.photo.x, L.photo.z), mobile) : null
  if (kiosk) own.push(kiosk.obstacle)
  // 3) 彩蛋相机桩（湖里，不进碰撞表）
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

  // 出口 V2 钩子：纪念品店 / 照片取件接这里
  group.userData.exitHook = L.photo ? { x: L.photo.x, z: L.photo.z, yaw: L.photo.ry, kind: 'photo' } : null
  group.userData.easterEgg = L.camera ? { x: L.camera.x, z: L.camera.z, kind: 'splash-photo' } : null

  // ── 彩蛋：破浪快门 ──
  const anim = lamps && kiosk ? createEggAnim(lamps.geometry, kiosk.screens, cam?.flash ?? null, cam?.center ?? null) : null
  const [spx, , spz] = splashPoint()
  const toasts: string[] = []
  let shot = false
  let flashT = -1
  let pending = false
  let filled = 0
  let blinkOn = false
  const nearKiosk = () => L.photo !== null && Math.hypot(ctx.player.x - L.photo.x, ctx.player.z - L.photo.z) <= KIOSK_REACH_M
  const canPick = () => anim !== null && pending && !ctx.blocked() && nearKiosk()

  const mc = mazeAt(L.maze, L.maze.depth / 2, L.maze.width / 2)
  const keys: (readonly [number, number])[] = [mc, [spx, spz]]
  if (L.photo) keys.push([L.photo.x, L.photo.z])
  if (L.camera) keys.push([L.camera.x, L.camera.z])
  const hideM = HIDE_M[ctx.tier]

  return {
    group,
    hud() {
      return canPick() ? { prompt: '取照片 · 乘坐照', act: '取' } : null
    },
    interact() {
      if (!canPick() || !anim) return false
      pending = false
      blinkOn = false
      anim.screen(filled % 6, 'photo', filled)
      toasts.push(PICKUP_TOASTS[filled % PICKUP_TOASTS.length])
      filled++
      return true
    },
    step(dt, t) {
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
      if (!anim) return
      // 坐车冲过破浪点：越顶后、刹车前，玩家（乘坐时被流程牵着走）贴着轨道进了破浪点 SPLASH_R 内
      const c = ((t % COASTER_CYCLE) + COASTER_CYCLE) % COASTER_CYCLE
      if (c < COASTER_CREST_AT) shot = false
      else if (!shot && c < COASTER_BRAKE_AT && ctx.blocked() && Math.hypot(px - spx, pz - spz) < SPLASH_R && trackDist(px, pz) < SPLASH_TRACK_R) {
        shot = true
        flashT = 0
        if (!pending) toasts.push(SHOT_TOAST)
        pending = true
      }
      if (flashT >= 0) {
        flashT += dt
        const u = flashT / FLASH_S
        anim.burst(u >= 1 ? 0 : u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85)
        if (u >= 1) flashT = -1
      }
      // 待取的那张：屏一闪一闪
      const on = pending && Math.floor(t * 2.5) % 2 === 0
      if (on !== blinkOn) {
        blinkOn = on
        anim.screen(filled % 6, on ? 'blink' : 'dim')
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      shot = false
      flashT = -1
      pending = false
      blinkOn = false
      filled = 0
      if (anim) {
        anim.burst(0)
        for (let i = 0; i < 6; i++) anim.screen(i, 'dim')
      }
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const coasterMod: ParkMod = { id: RIDE_ID, flow: { ...flow, unseatPath: coasterUnseatPath }, mount }
export default coasterMod
