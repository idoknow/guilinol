/**
 * 旋转木马 `china.carousel`（欢乐中国城）V1 项目插件：23 个项目的样板。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；
 * 本文件只管陈设与彩蛋：排队区遮阳廊 + 灯笼串、铸铁宫灯柱、站台外绿篱、出口照片取件亭（V2 钩子）、专属彩蛋「八音盒」。
 *
 * 预算：桌面 2 DC（静态 cutout + 夜灯 night），移动 1 DC；三角形见 carousel.test.mjs。
 * 陈设落点全由 layout.ts 从碰撞表 / 园路算出，迷宫规划变了跟着走。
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
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { CAROUSEL_ORBIT_M, carouselOrbitYaw, setCarouselCamTier } from './cam.ts'
import { MOD_LABEL, drawHedge, drawLampPost, drawPergola, drawPhotoKiosk } from './dress.ts'
import {
  RIDE_ID, deriveArch, deriveFlowGates, deriveMaze, faceTo, flowFenceDist, hedgeArcs, mazeAt, orientArch, pickLampPosts, pickMusicBox, pickPhotoKiosk,
  type LayoutCtx, type MazeBox, type Ride, type Spot,
} from './layout.ts'
import {
  GOLD_AFTER, MUSICBOX_R, MUSICBOX_REACH_M, MUSICBOX_SPIN_S, MUTE_KEY, createRotorAnim, drawMusicBox, musicGain, playJasmine, spinEnvelope,
} from './musicbox.ts'

/** 超出这么远整组隐藏（桌面 70 m / 移动 40 m）。 */
const HIDE_M = { desktop: 70, mobile: 40 } as const
/** 迷宫规划读不到时的兜底（2026-12-04 queue-maze 实测）。 */
const MAZE_FALLBACK: MazeBox = { o: [186.67, 112.69], u: [0.99989, 0.01483], v: [-0.01483, 0.99989], depth: 20, width: 8.86 }
/** 八音盒转速（rad/s，满速）与小马起伏频率倍数。 */
const BOX_OMEGA = 1.25
const BOB_PER_REV = 3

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
  // 开了框架围合：照片亭贴真实出口闸（出口通道终点），绿篱同时让开真实上客闸 / 出口闸
  const gates = deriveFlowGates(extra, ride.c)
  const photo = pickPhotoKiosk(ctx, gates.exit ? { ...ride, exit: gates.exit } : ride, maze, musicBox ? [[musicBox.x, musicBox.z]] : [])
  const lamps = pickLampPosts(ctx, maze)
  const ang = (p: readonly [number, number]) => Math.atan2(p[0] - ride.c[0], p[1] - ride.c[1])
  const gapAt = [ride.head, ride.exit, ...(gates.load ? [gates.load] : []), ...(gates.exit ? [gates.exit] : [])].map(ang)
  // 细采样（≈ 0.5 m）防围栏从两采样点之间穿过；绿篱半厚 0.28 + 留缝 0.2 → 中线离围栏 ≥ 0.5 m
  const hedge = hedgeArcs(ctx, ride, maze, gapAt, 0.42, 0.05, (x, z) => flowFenceDist(extra, x, z) < 0.5)
  return { maze, musicBox, photo, lamps, hedge, ride, gates }
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  setCarouselCamTier(mobile)
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planCarousel(ctx.extra, edgeDist)
  const own: MldObstacle[] = []
  const blockedNow = (x: number, z: number, r: number) => insideObstacle(x, z, r, [...ctx.extra, ...own]) !== null

  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 1) 八音盒（先占位，遮阳廊柱让开它）
  let mbGeo: ReturnType<typeof drawMusicBox> | null = null
  if (L.musicBox) {
    const m = L.musicBox
    const y = groundHeight(m.x, m.z)
    mbGeo = drawMusicBox(k.at(m.x, y, m.z, m.ry), m.x, m.z, y, mobile)
    own.push({ kind: 'circle', x: m.x, z: m.z, r: MUSICBOX_R, label: MOD_LABEL })
  }
  // 2) 遮阳廊 + 灯笼串（柱压牌坊 / 彩蛋 / 路就不立）
  // 迷宫外栏离柱只有 0.3 m，所以只用小半径查碰撞；牌坊柱 / 八音盒另按 1 m 让开
  const keepOff = [
    ...ctx.extra.filter(o => o.label === `queue:${RIDE_ID}` && o.kind === 'box' && Math.abs(o.hw - 0.25) < 1e-3).map(o => [o.x, o.z, 1.0] as const),
    ...(L.musicBox ? [[L.musicBox.x, L.musicBox.z, MUSICBOX_R + 0.7] as const] : []),
  ]
  const colSkip = (x: number, z: number) =>
    edgeDist(x, z) < 0.15 || blockedNow(x, z, 0.15) || keepOff.some(([ax, az, r]) => Math.hypot(x - ax, z - az) < r)
  const pg = drawPergola(k, lit, L.maze, groundHeight, colSkip, mobile)
  for (const [x, z] of pg.cols) own.push({ kind: 'circle', x, z, r: 0.17, label: MOD_LABEL })
  // 3) 铸铁宫灯柱：宫灯挑向迷宫中心
  const mc = mazeAt(L.maze, L.maze.depth / 2, L.maze.width / 2)
  for (const [x, z] of L.lamps) {
    if (blockedNow(x, z, 0.2)) continue
    drawLampPost(k, lit, x, groundHeight(x, z), z, faceTo(x, z, mc[0], mc[1]), mobile)
    own.push({ kind: 'circle', x, z, r: 0.2, label: MOD_LABEL })
  }
  // 4) 站台外绿篱
  own.push(...drawHedge(k, L.ride.c, L.ride.r + 0.5, L.hedge, groundHeight, mobile))
  // 5) 出口照片取件亭（V2 钩子）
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

  // 出口 V2 钩子：纪念品店 / 照片取件接这里
  group.userData.exitHook = L.photo ? { x: L.photo.x, z: L.photo.z, yaw: L.photo.ry, kind: 'photo', gate: L.gates.exit } : null
  group.userData.easterEgg = L.musicBox ? { x: L.musicBox.x, z: L.musicBox.z, kind: 'musicbox' } : null

  // ── 彩蛋：八音盒 ──
  const anim = stat && mbGeo ? createRotorAnim(stat.geometry, mbGeo) : null
  let spinT = -1
  let angle = 0
  let crank = 0
  let plays = 0
  let golden = false
  let voice: { gain: GainNode; end: number } | null = null
  const toasts: string[] = []
  const near = () => L.musicBox !== null && Math.hypot(ctx.player.x - L.musicBox.x, ctx.player.z - L.musicBox.z) <= MUSICBOX_REACH_M
  const stopVoice = () => {
    if (!voice) return
    try {
      voice.gain.disconnect()
    } catch {
      // 已断开
    }
    voice = null
  }
  const startVoice = () => {
    let muted = false
    try {
      muted = localStorage.getItem(MUTE_KEY) === '1'
    } catch {
      // 无存储 = 不静音
    }
    const ac = existingCityAudio()
    if (muted || !ac) return
    void resumeCityAudio(ac)
    stopVoice()
    voice = playJasmine(ac, (c, d, t, m, v, dur) => playNote(c, d, 'musicbox', t, m, v, dur))
  }

  const keys: (readonly [number, number])[] = [mc, L.ride.c]
  if (L.musicBox) keys.push([L.musicBox.x, L.musicBox.z])
  if (L.photo) keys.push([L.photo.x, L.photo.z])
  const hideM = HIDE_M[ctx.tier]

  return {
    group,
    hud() {
      if (!anim || spinT >= 0 || ctx.blocked() || !near()) return null
      return { prompt: '摇一摇 · 八音盒', act: '摇' }
    },
    interact() {
      if (!anim || spinT >= 0 || ctx.blocked() || !near()) return false
      spinT = 0
      startVoice()
      toasts.push(plays === 0 ? '叮咚——八音盒转起来了，奏的是《茉莉花》' : '八音盒又转起来了')
      return true
    },
    step(dt) {
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
      // 曲子按距离调音量，奏完断开
      if (voice && L.musicBox) {
        const now = voice.gain.context.currentTime
        if (now >= voice.end) stopVoice()
        else voice.gain.gain.setTargetAtTime(musicGain(Math.hypot(px - L.musicBox.x, pz - L.musicBox.z)) * 0.5, now, 0.12)
      }
      if (!anim || spinT < 0) return
      spinT += dt
      const w = BOX_OMEGA * spinEnvelope(spinT)
      angle += w * dt
      crank += w * BOB_PER_REV * dt
      if (group.visible) anim.pose(angle, crank)
      if (spinT >= MUSICBOX_SPIN_S) {
        spinT = -1
        plays++
        if (plays === GOLD_AFTER && !golden) {
          golden = true
          anim.gild(0)
          toasts.push('第三回转完：一匹小木马镀成了金马')
        }
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      spinT = -1
      stopVoice()
    },
    dispose() {
      stopVoice()
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const carouselMod: ParkMod = { id: RIDE_ID, flow: { ...flow, camera: { ...flow.camera, orbitM: CAROUSEL_ORBIT_M, orbitYaw: carouselOrbitYaw } }, mount }
export default carouselMod
