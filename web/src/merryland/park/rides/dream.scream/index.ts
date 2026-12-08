/**
 * 惊声尖叫 `dream.scream`（梦幻世界）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；24 座分座 + 前台台阶上座 + 防晕视线在 ./seat.ts
 * （片区 lands/dream/rides.ts 登记）。本文件只管陈设与彩蛋：迷宫上空两张粉 / 奶白条纹糖果遮阳篷（拐杖糖立柱）、
 * 迷宫四角软糖墩、出口外路肩上的蘑菇顶照片取件亭（V2 钩子占位）、专属彩蛋「尖叫计」。
 *
 * 彩蛋「尖叫计」：出口闸外路肩上一根糖果温度计。摆锤每荡到满幅正向顶点（座上人尖叫那一拍，ride-phase 尖叫 cue），
 * 红液柱自己蹿一截再慢慢回落；走近按 F 跟着喊——单喊只到一半，踩在摆锤顶点前后 1.2 s 内和座上人一起喊，液柱冲顶、
 * 顶上的糖果星转起来。
 *
 * 预算：桌面 2 DC（静态 cutout + 夜灯 night），移动 1 DC；液柱 / 星顶点并在静态网格末尾逐帧改写（不另起 DC）。
 * 离摆锤 / 迷宫中心 / 取件亭 / 尖叫计都超 70 m（移动 40 m）整组隐藏。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import { screamSwingCrossed } from '../../life/ride-phase.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { meterStep, MOD_LABEL, planScream, rectAt, RIDE_ID, RIDE_LEVEL, RIG_C, SHOUT_WIN_S, SOLO_LEVEL, type XZ } from './layout.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const
const USE_M = 2.2

const PINK = 0xf58cb8
const CREAM = 0xf6ecd8
const YEL = 0xffd02a
const RED = 0xe23a3a
const MINT = 0x8fd8b8
const WHITE = 0xfaf6f0
const INK = 0x3a2a3a
const LAMP = 0xffd890

const POST_H = 3.2
const BAR_Y0 = 0.5
const BAR_H = 1.9
const STAR_Y = 2.95

const SHOUT_HUD = { prompt: 'F 跟着尖叫', act: '尖叫' } as const
const TOAST_TOP = '和摆锤上的人一起喊——尖叫计冲到顶，糖果星转起来了'
const TOAST_SOLO = '差一拍：等摆锤荡到最高、座上的人尖叫时一起喊'

// ── 绘制 ─────────────────────────────────────────────────────────────────────

/** 拐杖糖立柱（白柱 + 粉环，桌面档加环）。 */
function drawPost(k: Kit, x: number, y: number, z: number, mobile: boolean): void {
  k.cyl(WHITE, 0.1, 0.09, POST_H + 0.2, mobile ? 5 : 6, x, y, z)
  if (!mobile) for (let i = 0; i < 4; i++) k.cyl(PINK, 0.115, 0.115, 0.16, 6, x, y + 0.5 + i * 0.75, z, 0, 0, 0, true)
}

/** 条纹遮阳帆：四角 a b c d，条纹沿 a→b 方向分段（粉 / 奶白交替）。 */
function drawSail(k: Kit, corners: readonly XZ[], y: number, mobile: boolean): void {
  const [a, b, , d] = corners
  const cx = (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) / 4
  const cz = (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) / 4
  const lx = Math.hypot(b[0] - a[0], b[1] - a[1])
  const lz = Math.hypot(d[0] - a[0], d[1] - a[1])
  const ry = Math.atan2(b[0] - a[0], b[1] - a[1])
  const p = k.at(cx, y, cz, ry)
  const n = mobile ? 1 : 5
  for (let i = 0; i < n; i++) {
    const f = -lx / 2 + (i + 0.5) * (lx / n)
    p.box(mobile || i % 2 === 0 ? PINK : CREAM, lz, 0.05, lx / n + 0.01, 0, 0, f)
  }
  if (!mobile) for (const e of [-1, 1]) p.box(YEL, lz + 0.1, 0.08, 0.1, 0, -0.02, e * (lx / 2))
}

/** 软糖墩（低多边形圆锥 + 糖粒）。 */
function drawDrop(k: Kit, x: number, y: number, z: number, c: number, mobile: boolean): void {
  k.cone(c, 0.42, 0.7, mobile ? 5 : 7, x, y, z)
  if (!mobile) k.ball(WHITE, 0.07, x, y + 0.7, z, 5, 3)
}

/** 蘑菇顶照片取件亭（局部 +z = 柜台朝园路）：奶白柜台 + 柱 + 红蘑菇顶白点 + 样片板（V2 钩子，无字）。 */
function drawPhoto(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  p.block(MINT, 1.9, 0.1, 1.5, 0, 0, 0)
  p.block(CREAM, 1.7, 1.0, 0.5, 0, 0.1, 0.45)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.cyl(WHITE, 0.07, 0.07, 2.2, 6, sx * 0.8, 0.1, sz * 0.6)
  p.ball(RED, 1.25, 0, 2.3, 0, mobile ? 7 : 9, mobile ? 4 : 5, 0.62)
  if (!mobile) for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3
    p.ball(WHITE, 0.16, Math.sin(a) * 0.8, 2.72, Math.cos(a) * 0.8, 5, 3, 0.5)
  }
  p.box(INK, 1.2, 0.8, 0.04, 0, 1.5, -0.6)
  if (!mobile) for (let i = 0; i < 4; i++) p.box([0xf4c9a0, 0x9cc7e0, 0xb8d89a, 0xf6e08a][i], 0.22, 0.26, 0.02, -0.42 + i * 0.28, 1.5, -0.57)
  lit.at(x, y, z, ry).box(LAMP, 0.16, 0.16, 0.16, 0.65, 2.05, 0.55)
}

/** 尖叫计静态部分（局部 +z = 正面朝园路）：粉底座 + 奶白刻度板 + 黄边框 + 红液泡。 */
function drawMeter(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  p.block(PINK, 0.9, 0.3, 0.6, 0, 0, 0)
  p.block(CREAM, 0.56, 2.45, 0.16, 0, 0.3, -0.04)
  for (const e of [-1, 1]) p.block(YEL, 0.08, 2.45, 0.2, e * 0.3, 0.3, -0.04)
  p.ball(RED, 0.19, 0, BAR_Y0, 0.08, mobile ? 6 : 8, mobile ? 4 : 5)
  if (!mobile) for (let i = 1; i <= 4; i++) p.box(INK, 0.14, 0.03, 0.02, 0.16, BAR_Y0 + (BAR_H * i) / 4.4, 0.05)
  p.cyl(YEL, 0.05, 0.05, 0.32, 5, 0, 2.75, -0.04)
  lit.at(x, y, z, ry).box(LAMP, 0.14, 0.14, 0.14, 0, 2.62, 0.08)
}

/** 液柱（局部，满格画；逐帧按液位压 y）。 */
function drawBar(k: Kit): void {
  k.box(RED, 0.16, BAR_H, 0.06, 0, BAR_Y0 + BAR_H / 2, 0.08)
}

/** 糖果星（局部原点 = 星心）：四片交叉薄片 + 黄心。 */
function drawStar(k: Kit, mobile: boolean): void {
  const n = mobile ? 2 : 4
  for (let i = 0; i < n; i++) k.box(PINK, 0.62, 0.12, 0.06, 0, 0, 0, 0, 0, (i / n) * Math.PI)
  k.ball(YEL, 0.11, 0, 0, 0.02, 5, 3)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planScream(ctx.extra, edgeDist)
  const own: MldObstacle[] = []
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 遮阳篷：立柱 0..5 = 三排 × 两侧；两张帆盖迷宫两半
  if (L.maze) {
    for (const p of L.posts) {
      if (!p) continue
      drawPost(k, p[0], groundHeight(p[0], p[1]), p[1], mobile)
      own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.14, label: MOD_LABEL })
    }
    const m = L.maze
    const yTop = groundHeight(...rectAt(m, m.depth / 2, m.width / 2)) + POST_H
    for (const [s0, s1] of [[0, m.depth / 2], [m.depth / 2, m.depth]] as const) {
      drawSail(k, [rectAt(m, s0 + 0.15, -0.2), rectAt(m, s1 - 0.15, -0.2), rectAt(m, s1 - 0.15, m.width + 0.2), rectAt(m, s0 + 0.15, m.width + 0.2)], yTop, mobile)
    }
  }
  const DROP_C = [PINK, MINT, YEL, 0xf6a04a]
  L.drops.forEach((p, i) => {
    drawDrop(k, p[0], groundHeight(p[0], p[1]), p[1], DROP_C[i % DROP_C.length], mobile)
    own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.42, label: MOD_LABEL })
  })
  if (L.photo) {
    const [x, z] = L.photo.at
    drawPhoto(k, lit, x, groundHeight(x, z), z, L.photo.ry, mobile)
    own.push({ kind: 'circle', x, z, r: 1.0, label: MOD_LABEL })
  }
  // 尖叫计：静态件 → 液柱 → 星（液柱与星在静态网格末尾，逐帧改写）
  const meter = L.meter
  const my = meter ? groundHeight(meter.at[0], meter.at[1]) : 0
  let bv0 = 0
  let sv0 = 0
  let sv1 = 0
  if (meter) {
    const [x, z] = meter.at
    drawMeter(k, lit, x, my, z, meter.ry, mobile)
    own.push({ kind: 'circle', x, z, r: 0.45, label: MOD_LABEL })
    bv0 = vcount(sb)
    drawBar(k.at(x, my, z, meter.ry))
    sv0 = vcount(sb)
    drawStar(k.at(x, my + STAR_Y, z, meter.ry), mobile)
    sv1 = vcount(sb)
  }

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
  group.userData.exitHook = L.photo ? { x: L.photo.at[0], z: L.photo.at[1], yaw: L.photo.ry, kind: 'photo' } : null
  group.userData.easterEgg = meter ? { x: meter.at[0], z: meter.at[1], kind: 'scream-meter' } : null

  // 液柱 / 星：改写静态网格末尾那段顶点
  const geo = stat?.geometry ?? null
  const P = geo && meter && sv1 > bv0 ? (geo.attributes.position as THREE.BufferAttribute) : null
  const base = P ? (P.array as Float32Array).slice(bv0 * 3, sv1 * 3) : null
  if (P) P.setUsage(THREE.DynamicDrawUsage)
  const cx = meter?.at[0] ?? 0
  const cz = meter?.at[1] ?? 0
  const barY0 = my + BAR_Y0
  const starY = my + STAR_Y
  const write = (level: number, spin: number, pulse: number) => {
    if (!P || !base) return
    const a = P.array as Float32Array
    for (let i = 0; i < sv0 - bv0; i++) {
      const y = base[i * 3 + 1]
      a[(bv0 + i) * 3 + 1] = barY0 + (y - barY0) * level
    }
    const c = Math.cos(spin)
    const s = Math.sin(spin)
    for (let i = sv0 - bv0; i < sv1 - bv0; i++) {
      const lx = base[i * 3] - cx
      const lz = base[i * 3 + 2] - cz
      a[(bv0 + i) * 3] = cx + lx * c + lz * s
      a[(bv0 + i) * 3 + 2] = cz - lx * s + lz * c
      a[(bv0 + i) * 3 + 1] = starY + (base[i * 3 + 1] - starY) * (1 + 0.3 * pulse)
    }
    P.clearUpdateRanges()
    P.addUpdateRange(bv0 * 3, (sv1 - bv0) * 3)
    P.needsUpdate = true
  }

  let level = 0.04
  let target = 0.04
  let spinT = 0
  let spin = 0
  let lastT = 0
  let lastCue = -Infinity
  let pending = -1
  let drawn = -1
  const toasts: string[] = []
  const nearMeter = () => !!meter && Math.hypot(ctx.player.x - cx, ctx.player.z - cz) < USE_M
  const top = () => {
    target = 1
    spinT = 2.6
    pending = -1
    toasts.push(TOAST_TOP)
  }

  const keys: XZ[] = [RIG_C]
  if (L.maze) keys.push(rectAt(L.maze, L.maze.depth / 2, L.maze.width / 2))
  if (L.photo) keys.push(L.photo.at)
  if (meter) keys.push(meter.at)
  const hideM = HIDE_M[ctx.tier]
  write(level, 0, 0)

  return {
    group,
    hud: () => (nearMeter() ? SHOUT_HUD : null),
    interact() {
      if (!nearMeter()) return false
      if (lastT - lastCue <= SHOUT_WIN_S) top()
      else {
        target = Math.max(target, SOLO_LEVEL)
        pending = lastT
      }
      return true
    },
    step(dt, t) {
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
      const prevT = lastT
      lastT = t
      if (screamSwingCrossed(prevT, t)) {
        lastCue = t
        target = Math.max(target, RIDE_LEVEL)
        if (pending >= 0 && t - pending <= SHOUT_WIN_S) top()
      }
      if (pending >= 0 && t - pending > SHOUT_WIN_S) {
        pending = -1
        toasts.push(TOAST_SOLO)
      }
      ;[level, target] = meterStep(level, target, dt)
      if (spinT > 0) {
        spinT = Math.max(0, spinT - dt)
        spin += dt * 9 * Math.min(1, spinT)
      }
      if (!group.visible || !base) return
      const pulse = Math.min(1, spinT)
      const key = Math.round(level * 200) * 1e6 + Math.round(spin * 50) * 100 + Math.round(pulse * 50)
      if (key === drawn) return
      drawn = key
      write(level, spin, pulse)
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      level = 0.04
      target = 0.04
      spinT = 0
      spin = 0
      pending = -1
      drawn = -1
      toasts.length = 0
      write(level, 0, 0)
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
