/**
 * 高空飞翔 `dream.flying`（梦幻世界）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座 + 环形走道上座在 ./seat.ts（片区 rides.ts 登记）。
 * 本文件只管陈设与彩蛋：迷宫南半红 / 奶白条纹遮阳篷（立柱都立在迷宫栏线上，不占走道；离塔 ≥ 10.5 m，让开飞椅低位外摆），
 * 迷宫远端三根城堡三角旗杆，出口外照片取件小亭（V2 钩子占位），专属彩蛋「热气球」——转盘升到塔顶那段，
 * 约三趟一趟远处林子后面升起一只红黄条纹热气球横飘过去；玩家第一次坐上去必见一次。
 *
 * 预算：桌面 2 DC（静态 cutout + 夜灯 night），移动 1 DC；热气球顶点并在静态网格末尾逐帧平移 / 缩放（不另起 DC）。
 * 离塔 / 迷宫中心 / 取件亭都超 70 m（移动 40 m）整组隐藏。落点全由碰撞表（迷宫栏 `queue:dream.flying`）/ 园路 / 水面现算。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { balloonCycle, balloonPose, flyC, flyCycle, MOD_LABEL, planFlying, rectAt, RIDE_ID, TOP_C0, TOP_C1, TOWER_C, towerDist, type XZ } from './layout.ts'
import { flyingUnseatPath, flyOrbitYaw } from './seat.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const

const RED = 0xe23a3a
const CREAM = 0xf6ecd8
const YEL = 0xffd02a
const BLUE = 0x1f5fd0
const PINK = 0xf58cb8
const POST = 0xeaf2fa
const POLE = 0x8a6a8a
const LAMP = 0xffd890
const WICKER = 0x8a5a2a

// ── 绘制 ─────────────────────────────────────────────────────────────────────

const EAVE_H = 3.3
const RIDGE_H = 4.3

/** 条纹遮阳篷（四角 a b c d：a→b 沿屋脊方向）：白立柱 + 两坡红 / 奶白条纹 + 黄屋脊 + 檐口三角旗边 + 檐下灯珠。 */
function drawAwning(k: Kit, lit: Kit, c: readonly XZ[], y0: number, mobile: boolean): void {
  const [a, b, , d] = c
  const cx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4
  const cz = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4
  const lx = Math.hypot(b[0] - a[0], b[1] - a[1]) // 沿屋脊
  const lz = Math.hypot(d[0] - a[0], d[1] - a[1]) // 跨度
  const ry = Math.atan2(b[0] - a[0], b[1] - a[1])
  // 局部：+z = 屋脊方向（a→b），x = 跨度
  const p = k.at(cx, y0, cz, ry)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.cyl(POST, 0.09, 0.09, EAVE_H, 6, sx * (lz / 2), 0, sz * (lx / 2))
  const half = lz / 2 + 0.25
  const rise = RIDGE_H - EAVE_H
  const slope = Math.atan2(rise, half)
  const sl = Math.hypot(half, rise)
  const n = mobile ? 1 : Math.max(5, Math.round(lx / 0.9))
  for (const e of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const f = -lx / 2 + (i + 0.5) * (lx / n)
      const col = mobile ? RED : i % 2 ? CREAM : RED
      p.at(e * (half / 2), EAVE_H + rise / 2, f, 0, 0, e * slope).box(col, sl, 0.06, lx / n + 0.01, 0, 0, 0)
    }
  }
  // 屋脊黄梁 + 两端黄球
  p.box(YEL, 0.16, 0.16, lx + 0.4, 0, RIDGE_H + 0.06, 0)
  for (const sz of [-1, 1]) p.ball(YEL, 0.2, 0, RIDGE_H + 0.24, sz * (lx / 2 + 0.2), 6, 4)
  if (mobile) return
  // 檐口三角旗边：沿两条长檐每 0.6 m 一面菱形（上半藏进檐板），黄蓝粉轮换
  const cols = [YEL, BLUE, PINK]
  for (const e of [-1, 1]) {
    p.box(CREAM, 0.05, 0.22, lx + 0.02, e * (half - 0.02), EAVE_H - 0.06, 0)
    const m = Math.floor(lx / 0.6)
    for (let i = 0; i < m; i++) {
      const f = -lx / 2 + (i + 0.5) * (lx / m)
      p.at(e * (half + 0.01), EAVE_H - 0.17, f, Math.PI / 2).box(cols[i % 3], 0.26, 0.26, 0.03, 0, 0, 0, 0, 0, Math.PI / 4)
    }
  }
  // 夜：檐下一串暖灯珠
  const ll = lit.at(cx, y0, cz, ry)
  for (const e of [-1, 1]) {
    const m = Math.floor(lx / 1.2)
    for (let i = 0; i < m; i++) ll.ball(LAMP, 0.07, e * (half - 0.12), EAVE_H - 0.3, -lx / 2 + (i + 0.5) * (lx / m), 5, 3)
  }
}

/** 城堡长尾三角旗杆（参考图城墙上的旗）。 */
function drawFlag(k: Kit, x: number, y: number, z: number, ry: number, i: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  p.cyl(POLE, 0.06, 0.05, 5.2, mobile ? 4 : 6, 0, 0, 0)
  p.ball(YEL, 0.12, 0, 5.28, 0, 6, 4)
  const col = [RED, BLUE, PINK][i % 3]
  p.box(col, 1.2, 0.5, 0.03, 0.62, 4.7, 0, 0, 0, -0.12)
  if (!mobile) p.box(col, 0.4, 0.26, 0.03, 1.3, 4.62, 0, 0, 0, -0.25)
}

function drawPhoto(k: Kit, lit: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  // 糖果小亭：粉台基 + 奶白柜台 / 柱 / 檐 + 粉红四坡尖顶 + 样片板（V2 照片取件钩子，无字）
  p.block(PINK, 1.9, 0.1, 1.5, 0, 0, 0)
  p.block(CREAM, 1.7, 1.0, 0.5, 0, 0.1, 0.45)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.cyl(POST, 0.07, 0.07, 2.2, 6, sx * 0.82, 0.1, sz * 0.62)
  p.block(CREAM, 1.9, 0.18, 1.5, 0, 2.3, 0)
  p.cone(PINK, 1.15, 1.0, 4, 0, 2.48, 0, Math.PI / 4)
  p.ball(YEL, 0.12, 0, 3.5, 0, 6, 4)
  p.box(0x2b2a40, 1.2, 0.8, 0.04, 0, 1.6, -0.62)
  if (!mobile) for (let i = 0; i < 4; i++) p.box([0xf4c9a0, 0x9cc7e0, 0xb8d89a, 0xf6e08a][i], 0.22, 0.26, 0.02, -0.42 + i * 0.28, 1.6, -0.59)
  lit.at(x, y, z, ry).box(LAMP, 0.16, 0.16, 0.16, 0.7, 2.1, 0.6)
}

/** 热气球（局部：原点 = 球囊中心，未缩放）：红黄分瓣球囊 + 红裙 + 吊篮 + 吊绳。 */
function drawBalloon(k: Kit, mobile: boolean): void {
  const n = mobile ? 4 : 8
  for (let i = 0; i < n; i++) {
    const g = new THREE.SphereGeometry(5, mobile ? 2 : 2, mobile ? 5 : 7, (i / n) * Math.PI * 2, (Math.PI * 2) / n, 0, Math.PI * 0.72)
    k.geo(i % 2 ? YEL : RED, g, 0, 0, 0)
  }
  k.cone(RED, 2.2, 3.4, mobile ? 6 : 8, 0, -7.2, 0)
  k.block(WICKER, 1.2, 0.9, 1.2, 0, -9.6, 0)
  if (!mobile) {
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      k.beam(0x5a4a3a, new THREE.Vector3(sx * 0.55, -8.7, sz * 0.55), new THREE.Vector3(sx * 1.4, -6.4, sz * 1.4), 0.05)
    }
  }
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

const BALLOON_TOAST = '升到塔顶时，远处林子后面飘起一只红黄条纹热气球'

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planFlying(ctx.extra, edgeDist, mobile)
  const own: MldObstacle[] = []
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 遮阳篷（立柱在栏线上，不另加碰撞）
  if (L.maze) {
    const m = L.maze
    for (const aw of L.awnings) {
      const c = [rectAt(m, aw.s0, aw.t0), rectAt(m, aw.s1, aw.t0), rectAt(m, aw.s1, aw.t1), rectAt(m, aw.s0, aw.t1)]
      const mid = rectAt(m, (aw.s0 + aw.s1) / 2, (aw.t0 + aw.t1) / 2)
      drawAwning(k, lit, c, groundHeight(mid[0], mid[1]), mobile)
    }
  }
  L.flags.forEach((p, i) => {
    const ry = Math.atan2(TOWER_C[0] - p[0], TOWER_C[1] - p[1]) + Math.PI / 2
    drawFlag(k, p[0], groundHeight(p[0], p[1]), p[1], ry, i, mobile)
    own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.2, label: MOD_LABEL })
  })
  if (L.photo) {
    const [x, z] = L.photo.at
    drawPhoto(k, lit, x, groundHeight(x, z), z, L.photo.ry, mobile)
    own.push({ kind: 'circle', x, z, r: 1.0, label: MOD_LABEL })
  }
  // 热气球：最后画（顶点在静态网格末尾），逐帧整体平移 + 缩放
  const hv0 = vcount(sb)
  drawBalloon(k.at(0, 0, 0), mobile)
  const hv1 = vcount(sb)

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
  // 气球会飘到塔外 50 m 高空：包围球装不下，交给整组显示半径管
  if (stat) stat.frustumCulled = false
  ctx.extra.push(...own)
  group.userData.exitHook = L.photo ? { x: L.photo.at[0], z: L.photo.at[1], yaw: L.photo.ry, kind: 'photo' } : null
  group.userData.easterEgg = { x: TOWER_C[0], z: TOWER_C[1], kind: 'balloon' }

  const geo = stat?.geometry ?? null
  const P = geo ? (geo.attributes.position as THREE.BufferAttribute) : null
  const base = P && hv1 > hv0 ? (P.array as Float32Array).slice(hv0 * 3, hv1 * 3) : null
  if (P && base) P.setUsage(THREE.DynamicDrawUsage)
  const gy = groundHeight(TOWER_C[0], TOWER_C[1])
  let shown = -1 // 当前显示的那一趟（-1 = 没有）
  let lastU = -1
  let seen = 0
  let forced = -1
  const toasts: string[] = []
  const writeBalloon = (x: number, y: number, z: number, s: number) => {
    if (!P || !base) return
    const a = P.array as Float32Array
    for (let i = 0; i < hv1 - hv0; i++) {
      const j = (hv0 + i) * 3
      a[j] = x + base[i * 3] * s
      a[j + 1] = y + base[i * 3 + 1] * s
      a[j + 2] = z + base[i * 3 + 2] * s
    }
    P.clearUpdateRanges()
    P.addUpdateRange(hv0 * 3, (hv1 - hv0) * 3)
    P.needsUpdate = true
  }
  const hideBalloon = () => writeBalloon(TOWER_C[0], gy - 60, TOWER_C[1], 0)
  hideBalloon()

  const keys: XZ[] = [TOWER_C]
  if (L.maze) keys.push(rectAt(L.maze, L.maze.depth / 2, L.maze.width / 2))
  if (L.photo) keys.push(L.photo.at)
  const hideM = HIDE_M[ctx.tier]

  return {
    group,
    step(_dt, t) {
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
      if (!base || !group.visible) return
      const n = flyCycle(t)
      const c = flyC(t)
      // 玩家在飞椅上（流程锁着、人在塔边）：第一次坐必见
      const riding = ctx.blocked() && towerDist([px, pz]) < 14
      if (riding && seen === 0 && c < TOP_C0) forced = n
      const on = c >= TOP_C0 && c < TOP_C1 && (balloonCycle(n) || forced === n)
      if (!on) {
        if (shown !== -1) {
          shown = -1
          hideBalloon()
        }
        return
      }
      if (shown !== n) {
        shown = n
        if (riding) {
          seen++
          toasts.push(BALLOON_TOAST)
        }
      }
      const u = (c - TOP_C0) / (TOP_C1 - TOP_C0)
      if (Math.abs(u - lastU) < 1e-3) return
      lastU = u
      const b = balloonPose(n, u)
      writeBalloon(TOWER_C[0] + b.x, gy + b.y, TOWER_C[1] + b.z, b.s * 0.6)
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      shown = -1
      seen = 0
      forced = -1
      lastU = -1
      hideBalloon()
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow: { ...flow, unseatPath: flyingUnseatPath, camera: { ...flow.camera, orbitYaw: flyOrbitYaw } }, mount }
export default mod
