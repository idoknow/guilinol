/**
 * 蹦极跳 `pacific.bungee`（南太平洋）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座 + 落站缓降在 ./seat.ts（片区 rides.ts 登记）。
 * 本文件只管陈设与彩蛋：
 * - 排队区两座「漂木茅草斜棚」——按迷宫栏现算，双柱在栏外、棚面向队道悬挑，桌面 2 座 / 移动 1 座；
 * - 专属彩蛋「回弹绳铃」——牌坊外一根漂木双柱挂铜铃，走近按 F 敲，铃身摆动 + 提示铃声沿蹦极绳传上塔顶并回弹；
 * - 出口闸外「照片取件」小亭（V2 照片钩子占位，无文案）。
 *
 * 预算：全部静态件合 1 个 cutout 网格（桌面 / 移动都 1 DC），顶点 ≈ 0.8k；离设施 / 牌坊 / 出口都超 70 m（移动 40 m）整组隐藏。
 * 落点全由碰撞表 / 园路 / 水面现算；铃摆只改写静态网格末尾那段顶点，不另起 DC。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { deriveArch, deriveExitGate, MOD_LABEL, pickBell, pickPhoto, pickShades, RIDE_ID, type PlaceCtx, type Spot, type XZ } from './layout.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const

const WOOD = 0x8a6a3f
const WOOD_D = 0x5e4327
const WOOD_L = 0xab8555
const THATCH = 0xc9a25a
const THATCH_D = 0xa98444
const ROPE = 0x6b5334
const BRASS = 0xc79a3b
const BRASS_D = 0x8f6a22
const STONE = 0x9d9689
const PHOTO = [0x9cc7e0, 0xf4c9a0, 0xb8d89a, 0xf6e08a] as const

/** 排队遮阳（局部 +z = 栏外方向，+x = 沿栏）：双柱在栏外，斜棚向队道悬挑 2.2 m。 */
function drawShade(k: Kit, s: Spot, mobile: boolean): void {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  const H = 2.5
  for (const e of [-1, 1]) {
    p.cyl(WOOD_D, 0.09, 0.07, H, mobile ? 5 : 6, e * 1.35, 0, 0)
    p.block(STONE, 0.34, 0.12, 0.34, e * 1.35, 0, 0)
    // 悬挑斜梁：柱顶 → 内侧棚沿（低 0.18 m）
    p.beam(WOOD, new THREE.Vector3(e * 1.35, H, 0), new THREE.Vector3(e * 1.35, H + 0.2, -1.75), 0.09)
  }
  p.box(WOOD_D, 2.95, 0.1, 0.1, 0, H - 0.03, 0)
  p.box(WOOD, 2.85, 0.08, 0.1, 0, H + 0.16, -1.7)
  // 茅草片：沿 x 排开、顺棚坡略倾（rx），留缝漏光；移动档减到 4 片
  const n = mobile ? 4 : 7
  const rx = Math.atan2(0.2, 1.75)
  for (let i = 0; i < n; i++) {
    const x = -1.35 + ((i + 0.5) * 2.7) / n
    p.box(i % 2 ? THATCH : THATCH_D, (2.7 / n) * 0.84, 0.06, 2.45, x, H + 0.26, -0.82, 0, rx)
  }
  // 檐口草束（低多边形小楔子）
  if (!mobile) for (let i = 0; i < n; i++) {
    const x = -1.35 + ((i + 0.5) * 2.7) / n
    p.box(THATCH_D, (2.7 / n) * 0.7, 0.12, 0.16, x, H + 0.12, 0.32)
  }
}

/** 回弹绳铃（局部 +z 朝牌坊）：两根漂木柱 + 横梁 + 绳 + 铜铃 + 木槌。 */
function drawBell(k: Kit, s: Spot): void {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  for (const e of [-1, 1]) {
    p.cyl(WOOD_D, 0.085, 0.07, 2.25, 6, e * 0.56, 0, e * 0.05, 0, 0, e * -0.06)
    p.block(STONE, 0.3, 0.1, 0.3, e * 0.58, 0, 0)
  }
  p.box(WOOD, 1.3, 0.12, 0.14, 0, 2.22, 0)
  // 绳 + 铜铃（摆动段从这里开始，挂点在梁中）
  p.cyl(ROPE, 0.022, 0.022, 0.52, 4, 0, 1.96, 0)
  p.cyl(BRASS_D, 0.19, 0.12, 0.3, 8, 0, 1.56, 0)
  p.cyl(BRASS, 0.21, 0.19, 0.05, 8, 0, 1.53, 0)
  p.ball(BRASS_D, 0.07, 0, 1.44, 0, 6, 4)
  // 木槌：挂在铃侧，敲击点一眼看懂
  p.cyl(WOOD_L, 0.04, 0.04, 0.34, 5, 0.33, 1.62, 0, 0, 0, 0.35)
  p.ball(WOOD_D, 0.085, 0.42, 1.47, 0, 6, 4)
}

/** 照片取件小亭（局部 +z 朝出口闸）：漂木台 + 双柱 + 茅草小顶 + 柜台 + 四张无名样片（V2 接照片）。 */
function drawPhoto(k: Kit, s: Spot, mobile: boolean): MldObstacle {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  p.block(WOOD_D, 1.8, 0.12, 1.1, 0, 0, 0)
  p.block(WOOD, 1.9, 0.85, 0.34, 0, 0.12, 0.42)
  for (const e of [-1, 1]) p.block(WOOD_D, 0.1, 2.0, 0.1, e * 0.82, 0.12, -0.45)
  p.box(WOOD_L, 2.0, 0.09, 1.25, 0, 2.14, -0.25, 0, 0.16)
  // 茅草顶：两层薄板 + 檐口
  p.box(THATCH, 2.1, 0.07, 1.3, 0, 2.2, -0.25, 0, 0.16)
  if (!mobile) p.box(THATCH_D, 2.2, 0.06, 1.4, 0, 2.12, -0.25, 0, 0.16)
  // 样片板：深木框 + 四张纯色样片（无字）
  p.box(WOOD_D, 1.15, 0.78, 0.06, 0, 1.45, -0.62)
  for (let i = 0; i < 4; i++) {
    const col = PHOTO[i] ?? PHOTO[0]
    p.plane(col, 0.42, 0.3, -0.25 + (i % 2) * 0.5, 1.58 - Math.floor(i / 2) * 0.36, -0.58)
  }
  return { kind: 'box', x: s.x, z: s.z, hw: 1.1, hd: 0.8, rot: s.ry, label: MOD_LABEL }
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

const BELL_NEAR_M = 2.2

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const own: MldObstacle[] = []
  const pc: PlaceCtx = {
    edgeDist,
    blocked: (x, z, r) => insideObstacle(x, z, r, [...ctx.extra, ...own]) !== null,
    water: isWater,
  }
  const arch = deriveArch(ctx.extra)
  const gate = deriveExitGate(ctx.extra)
  const bell = arch ? pickBell(pc, arch) : null
  const photo = gate ? pickPhoto(pc, gate, bell ? [[bell.x, bell.z] as XZ] : []) : null
  const shades = pickShades(ctx.extra, pc, arch, mobile ? 1 : 2, [...(bell ? [[bell.x, bell.z] as XZ] : []), ...(photo ? [[photo.x, photo.z] as XZ] : [])])

  const bucket = new Bucket()
  const k = new Kit(bucket)
  for (const s of shades) drawShade(k, s, mobile)
  let bv0 = 0
  let bv1 = 0
  if (bell) {
    bv0 = vcount(bucket)
    drawBell(k, bell)
    bv1 = vcount(bucket)
  }
  if (photo) drawPhoto(k, photo, mobile)

  // 碰撞：遮阳双柱 / 铃架 / 照片亭
  for (const s of shades) {
    const ax = Math.cos(s.ry)
    const az = -Math.sin(s.ry)
    for (const e of [-1, 1]) own.push({ kind: 'circle', x: s.x + ax * 1.35 * e, z: s.z + az * 1.35 * e, r: 0.16, label: MOD_LABEL })
  }
  if (bell) own.push({ kind: 'circle', x: bell.x, z: bell.z, r: 0.5, label: MOD_LABEL })
  if (photo) own.push({ kind: 'box', x: photo.x, z: photo.z, hw: 1.1, hd: 0.8, rot: photo.ry, label: MOD_LABEL })
  ctx.extra.push(...own)

  const geo = bucket.build()
  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  let mesh: THREE.Mesh | null = null
  if (geo) {
    mesh = new THREE.Mesh(geo, ctx.toon.slot('cutout', geo))
    mesh.name = `${RIDE_ID}-dress`
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    group.add(mesh)
  }
  group.userData.exitHook = photo ? { x: photo.x, z: photo.z, yaw: photo.ry, kind: 'photo' } : null
  group.userData.easterEgg = bell ? { x: bell.x, z: bell.z, kind: 'rebound-rope-bell' } : null

  // 铃摆：只改静态网格末尾那段顶点（bv0..bv1），不另起 DC。
  const P = geo ? (geo.attributes.position as THREE.BufferAttribute) : null
  const base = P && bv1 > bv0 ? (P.array as Float32Array).slice(bv0 * 3, bv1 * 3) : null
  if (P && base) P.setUsage(THREE.DynamicDrawUsage)
  const swing: XZ = bell ? [Math.cos(bell.ry), -Math.sin(bell.ry)] : [1, 0]
  let ringAt = -1
  let lastT = 0
  let lastAmp = 0
  const writeBell = (amp: number) => {
    if (!P || !base) return
    const a = P.array as Float32Array
    const ox = swing[0] * amp
    const oz = swing[1] * amp
    for (let i = 0; i < bv1 - bv0; i++) {
      a[(bv0 + i) * 3] = base[i * 3] + ox
      a[(bv0 + i) * 3 + 2] = base[i * 3 + 2] + oz
    }
    P.clearUpdateRanges()
    P.addUpdateRange(bv0 * 3, (bv1 - bv0) * 3)
    P.needsUpdate = true
  }

  const keys: XZ[] = [...(bell ? [[bell.x, bell.z] as XZ] : []), ...(photo ? [[photo.x, photo.z] as XZ] : []), ...shades.map(s => [s.x, s.z] as XZ)]
  if (arch) keys.push([arch.x, arch.z] as XZ)
  if (!keys.length) keys.push([ctx.player.x, ctx.player.z])
  const hideM = HIDE_M[ctx.tier]
  const toasts: string[] = []
  let hits = 0

  return {
    group,
    hud() {
      if (!bell) return null
      return Math.hypot(ctx.player.x - bell.x, ctx.player.z - bell.z) < BELL_NEAR_M ? { prompt: 'F 轻敲绳铃', act: '敲铃' } : null
    },
    interact() {
      if (!bell || Math.hypot(ctx.player.x - bell.x, ctx.player.z - bell.z) >= BELL_NEAR_M) return false
      hits++
      ringAt = lastT
      toasts.push(hits % 2 ? '铜铃一响，铃声顺着蹦极绳窜上塔顶。' : '塔顶那根绳跟着回弹了一下，铃声又落回铃铛里。')
      return true
    },
    step(_dt, t) {
      lastT = t
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(ctx.player.x - x, ctx.player.z - z))
      group.visible = d < hideM
      if (!base || !group.visible) return
      const age = t - ringAt
      const amp = ringAt >= 0 && age >= 0 && age < 4 ? 0.16 * Math.exp(-age * 1.3) * Math.sin(age * 13) : 0
      if (Math.abs(amp - lastAmp) < 1e-4) return
      lastAmp = amp
      writeBell(amp)
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      hits = 0
      ringAt = -1
      lastAmp = 0
      toasts.length = 0
      writeBell(0)
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      mesh?.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
