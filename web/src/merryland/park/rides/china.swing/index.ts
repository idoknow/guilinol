/**
 * 疯狂秋千 `china.swing`（欢乐中国城）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座 + 台面外环走道上座在 ./seat.ts（片区 rides.ts 登记）。
 * 本文件只管陈设与彩蛋：迷宫上方青花凉棚（朱漆立柱立在栏线上 + 金枋 + 蓝白相间斜条棚 + 红垂边，桌面棚下挂小红灯笼），
 * 牌坊外两口青花大缸（种竹），出口闸外「照片取件 · 失物招领」小亭（V2 照片钩子），专属彩蛋「飞鞋」——
 * 满速段某把吊椅甩飞一只粉拖鞋（真弹道，落在园路上），走过去 F 捡起，送到失物招领亭 F 交还，柜台上摆出物归原主的拖鞋。
 *
 * 预算：桌面 2 DC（静态 cutout + 夜灯 night），移动 1 DC；拖鞋顶点并在静态网格末尾逐帧改写（不另起 DC）。
 * 移动档夜灯（V2-NIGHT）：棚下灯笼（盏数同桌面、球面从简）+ 取件亭角灯并进静态网格，记夜灯标记、入夜同样亮（kits/night-lamp.ts，0 DC）；
 * 取件亭样片、红垂边仍只桌面画。
 * 离秋千 / 迷宫 / 牌坊 / 取件亭 / 拖鞋都超 70 m（移动 40 m）整组隐藏。落点全由碰撞表 / 园路 / 水面现算。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import { SWING_CYCLE_S } from '../../lands/china/spec.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { swingLayout } from './kin.ts'
import {
  MOD_LABEL, RIDE_ID, SWING_C, mazePt, planSwing, slipperCycle, slipperTime, throwAt, throwFrom,
  type PlaceCtx, type ShadeStrip, type Spot, type SwingMaze, type Throw, type XZ,
} from './layout.ts'
import { swingNpcWalk, swingUnseatPath } from './seat.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const

const LACQUER = 0xb52a24
const GOLD = 0xd9a53f
const COBALT = 0x1d4e89
const PORC = 0xf5f7fa
const FRINGE = 0xd63228
const LANTERN = 0xe8442e
const BAMBOO = 0x5f9a3a
const LEAF = 0x3f7a2e
const STONE_D = 0xb9b2a4
const CREAM = 0xf2ead8
const TEAL_D = 0x166858
const SOLE = 0xf06aa0
const STRAP = 0xfff4e8

const EAVE_H = 2.75
const RIDGE_H = 3.1
const PICK_M = 1.8
const RETURN_M = 2.6
/** 拖鞋在地上躺这么久没人捡，园丁收走（秒）。 */
const LITTER_S = SWING_CYCLE_S * 2

// ── 绘制 ─────────────────────────────────────────────────────────────────

/** 青花凉棚一条：栏线上朱漆方柱 + 两檐金枋 + 双坡蓝白斜条棚 + 红垂边（桌面）；隔条在棚下中线挂小红灯笼（夜灯）。
 *  三角预算（桌面）：柱 12 × n + 枋 / 脊 / 垂边 60 + 斜条 24 × ⌈len / 2.2⌉ + 灯笼 36 × ⌊len / 5⌋ ≈ 350–460 / 条；
 *  移动档斜条 1 × 2、无垂边，灯笼同盏数、球面 5 × 3（20△ / 盏）。 */
function drawShade(k: Kit, lit: Kit, m: SwingMaze, st: ShadeStrip, mobile: boolean, lamps: boolean): void {
  const sc = (st.s0 + st.s1) / 2
  const tc = (st.t0 + st.t1) / 2
  const [cx, cz] = mazePt(m, sc, tc)
  const y0 = groundHeight(cx, cz)
  for (const [x, z] of st.posts) k.block(LACQUER, 0.15, EAVE_H + 0.1, 0.15, x, groundHeight(x, z), z)
  // 局部：+z = u（沿长栏），+x = −v
  const p = k.at(cx, y0, cz, Math.atan2(m.u[0], m.u[1]))
  const len = st.s1 - st.s0
  const half = (st.t1 - st.t0) / 2
  for (const e of [-1, 1]) p.box(GOLD, 0.12, 0.12, len + 0.3, e * half, EAVE_H + 0.06, 0)
  const span = half + 0.25
  const rise = RIDGE_H - EAVE_H
  const slope = Math.atan2(rise, span)
  const sl = Math.hypot(span, rise)
  const n = mobile ? 1 : Math.max(3, Math.round(len / 2.2))
  for (const e of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const f = -len / 2 + (i + 0.5) * (len / n)
      const col = mobile ? (e < 0 ? COBALT : PORC) : (i + (e < 0 ? 0 : 1)) % 2 ? PORC : COBALT
      p.at(e * (span / 2), EAVE_H + 0.12 + rise / 2, f, 0, 0, -e * slope).box(col, sl, 0.05, len / n + 0.01, 0, 0, 0)
    }
  }
  p.box(GOLD, 0.14, 0.12, len + 0.4, 0, RIDGE_H + 0.16, 0)
  if (!mobile) for (const e of [-1, 1]) p.box(FRINGE, 0.03, 0.2, len + 0.4, e * (span - 0.01), EAVE_H + 0.02, 0)
  if (!lamps) return
  const lp = lit.at(cx, y0, cz, Math.atan2(m.u[0], m.u[1]))
  const nl = Math.max(1, Math.floor(len / 5))
  for (let i = 0; i < nl; i++) {
    const f = -len / 2 + (i + 0.5) * (len / nl)
    lp.ball(LANTERN, 0.15, 0, EAVE_H - 0.25, f, mobile ? 5 : 6, mobile ? 3 : 4, 1.25)
  }
}

/** 青花大缸（白胎 + 钴蓝缠枝带 + 口沿）种三竿竹。 */
function drawJar(k: Kit, s: Spot, mobile: boolean): void {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  const seg = mobile ? 6 : 10
  p.cyl(PORC, 0.36, 0.56, 0.48, seg, 0, 0, 0)
  p.cyl(PORC, 0.56, 0.44, 0.38, seg, 0, 0.48, 0)
  p.cyl(COBALT, 0.575, 0.575, 0.14, seg, 0, 0.42, 0, 0, 0, 0, true)
  p.cyl(COBALT, 0.47, 0.47, 0.07, seg, 0, 0.84, 0)
  if (!mobile) p.cyl(COBALT, 0.4, 0.4, 0.06, seg, 0, 0.06, 0, 0, 0, 0, true)
  const canes = mobile ? 2 : 3
  for (let i = 0; i < canes; i++) {
    const a = (i / canes) * Math.PI * 2 + 0.4
    const h = 2.1 + i * 0.35
    const bx = Math.sin(a) * 0.18
    const bz = Math.cos(a) * 0.18
    p.cyl(BAMBOO, 0.035, 0.028, h, 4, bx, 0.84, bz, 0, Math.sin(a) * 0.08, -Math.cos(a) * 0.08)
    if (!mobile) for (let j = 0; j < 2; j++) p.at(bx * 1.6, 0.84 + h * (0.72 + j * 0.2), bz * 1.6, a + j * 2).cone(LEAF, 0.32, 0.5, 4, 0, -0.25, 0, 0, 1, 0.35)
  }
}

/** 照片取件 · 失物招领亭（V2 照片钩子）：石台基 + 奶白亭身 + 朱漆角柱 + 青瓦四坡顶 + 正面取件窗 / 样片板 / 柜台。 */
function drawKiosk(k: Kit, lit: Kit, s: Spot, mobile: boolean): MldObstacle {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  const l = lit.at(s.x, y, s.z, s.ry)
  const W = 1.9
  const D = 1.3
  p.block(STONE_D, W + 0.2, 0.12, D + 0.2, 0, 0, 0)
  p.block(CREAM, W, 2.15, D, 0, 0.12, 0)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.block(LACQUER, 0.12, 2.25, 0.12, sx * (W / 2 + 0.02), 0.12, sz * (D / 2 + 0.02))
  p.box(LACQUER, W + 0.5, 0.1, D + 0.5, 0, 2.42, 0)
  p.cone(TEAL_D, (W + 0.6) * 0.72, 0.6, 4, 0, 2.46, 0, Math.PI / 4, 1, (D + 0.6) / (W + 0.6))
  p.ball(GOLD, 0.1, 0, 3.08, 0, 6, 4)
  // 正面（+z）：取件窗 + 柜台板（交还的拖鞋摆在柜台右端）
  p.box(0x3a2a24, 0.9, 0.7, 0.02, -0.4, 1.35, D / 2 + 0.01)
  p.box(LACQUER, 1.7, 0.08, 0.34, 0, 0.98, D / 2 + 0.14)
  // 样片板：金框 + 四张样片（桌面夜里亮）；角灯两档都画（移动档并进静态，夜灯标记）
  p.box(GOLD, 0.6, 0.8, 0.03, 0.5, 1.5, D / 2 + 0.015)
  if (!mobile) {
    const pics = [0x8fc4e8, 0xf4c9a0, 0xb8d89a, 0xf0a8b8]
    for (let i = 0; i < 4; i++) l.plane(pics[i], 0.22, 0.26, 0.37 + (i % 2) * 0.26, 1.67 - Math.floor(i / 2) * 0.32, D / 2 + 0.035)
  }
  l.box(0xffd9a0, 0.16, 0.2, 0.16, W / 2 + 0.02, 2.0, D / 2 + 0.16)
  return { kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.1, hd: D / 2 + 0.3, rot: s.ry, label: MOD_LABEL }
}

/** 粉拖鞋（局部原点 = 鞋底中心，鞋头朝 +z）：鞋底 + 白宽带。 */
function drawSlipper(k: Kit): void {
  k.box(SOLE, 0.15, 0.045, 0.38, 0, 0, 0)
  k.box(STRAP, 0.17, 0.07, 0.13, 0, 0.045, 0.08)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 插件 ─────────────────────────────────────────────────────────────────

type EggState = 'none' | 'flying' | 'ground' | 'carried'

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const own: MldObstacle[] = []
  const pc: PlaceCtx = {
    edgeDist,
    blocked: (x, z, r) => insideObstacle(x, z, r, [...ctx.extra, ...own]) !== null,
    water: isWater,
  }
  const L = planSwing(ctx.extra, pc, mobile)
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  if (L.maze) L.shade.forEach((st, i) => drawShade(k, lit, L.maze!, st, mobile, i % 2 === 0))
  for (const j of L.jars) {
    drawJar(k, j, mobile)
    own.push({ kind: 'circle', x: j.x, z: j.z, r: 0.6, label: MOD_LABEL })
  }
  if (L.kiosk) own.push(drawKiosk(k, lit, L.kiosk, mobile))
  // 拖鞋两只：飞的那只 + 柜台上物归原主那只（都是静态网格末尾的顶点，逐帧改写）
  const fv0 = vcount(sb)
  drawSlipper(k.at(0, 0, 0))
  const fv1 = vcount(sb)
  drawSlipper(k.at(0, 0, 0))
  const rv1 = vcount(sb)
  /** 本插件三角数（Bucket 非索引：顶点 / 3），预算闸：桌面 ≤ 5k / 移动 ≤ 2.5k。 */
  const tri = Math.round((rv1 + (mobile ? 0 : vcount(lb))) / 3)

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
  // 拖鞋会飞出迷宫 / 亭子的包围球：交给整组显示半径管
  if (stat) stat.frustumCulled = false
  ctx.extra.push(...own)
  group.userData.exitHook = L.kiosk ? { x: L.kiosk.x, z: L.kiosk.z, yaw: L.kiosk.ry, kind: 'photo', gate: L.gate } : null
  group.userData.budget = { dc: meshes.length, tri }
  group.userData.easterEgg = { x: SWING_C[0], z: SWING_C[1], kind: 'slipper' }

  // ── 彩蛋：飞鞋 ──
  const geo = stat?.geometry ?? null
  const P = geo ? (geo.attributes.position as THREE.BufferAttribute) : null
  const base = P ? (P.array as Float32Array).slice(fv0 * 3, rv1 * 3) : null
  if (P && base) P.setUsage(THREE.DynamicDrawUsage)
  const q = new THREE.Quaternion()
  const eu = new THREE.Euler()
  const v = new THREE.Vector3()
  /** 写一只拖鞋（which 0 = 飞的，1 = 柜台上的；放大 1.4 倍好认）；s = 0 藏起来。 */
  const writeSlipper = (which: 0 | 1, x: number, y: number, z: number, yaw: number, roll: number, pitch: number, s = 1) => {
    if (!P || !base) return
    const a = P.array as Float32Array
    const v0 = which ? fv1 : fv0
    const v1 = which ? rv1 : fv1
    const b0 = v0 - fv0
    eu.set(pitch, yaw, roll, 'YXZ')
    q.setFromEuler(eu)
    for (let i = 0; i < v1 - v0; i++) {
      v.set(base[(b0 + i) * 3], base[(b0 + i) * 3 + 1], base[(b0 + i) * 3 + 2]).multiplyScalar(1.4 * s).applyQuaternion(q)
      const j = (v0 + i) * 3
      a[j] = x + v.x
      a[j + 1] = y + v.y
      a[j + 2] = z + v.z
    }
    P.clearUpdateRanges()
    P.addUpdateRange(fv0 * 3, (rv1 - fv0) * 3)
    P.needsUpdate = true
  }
  const gy = groundHeight(SWING_C[0], SWING_C[1])
  const hide = (which: 0 | 1) => writeSlipper(which, SWING_C[0], gy - 60, SWING_C[1], 0, 0, 0, 0)
  hide(0)
  hide(1)

  const lay = swingLayout(!mobile)
  let state: EggState = 'none'
  let th: Throw | null = null
  let t0 = 0
  let thrown = 0
  let returned = 0
  let doneCycle = -1
  let groundT = 0
  let landYaw = 0
  const toasts: string[] = []
  const near = (x: number, z: number, r: number) => Math.hypot(ctx.player.x - x, ctx.player.z - z) <= r
  const showReturned = () => {
    if (!L.kiosk || returned === 0) return
    const s = L.kiosk
    // 柜台右端（亭局部 x +0.55，z = 柜台中线）
    const lx = 0.55
    const lz = 1.3 / 2 + 0.14
    const x = s.x + Math.cos(s.ry) * lx + Math.sin(s.ry) * lz
    const z = s.z - Math.sin(s.ry) * lx + Math.cos(s.ry) * lz
    writeSlipper(1, x, groundHeight(s.x, s.z) + 1.05, z, s.ry + 0.4, 0, 0)
  }
  /** 满速甩鞋：椅前沿世界位置 + 数值速度 → 解弹道（落不到园路上这趟就不甩）。 */
  const tryThrow = (t: number): boolean => {
    th = throwFrom(t, lay, gy, groundHeight, pc)
    if (!th) return false
    t0 = t
    state = 'flying'
    thrown++
    landYaw = Math.atan2(th.v0[0], th.v0[2])
    const riding = ctx.blocked() && near(SWING_C[0], SWING_C[1], 12)
    if (riding) toasts.push('前面那把吊椅上，有人的拖鞋甩飞出去了！')
    else if (near(SWING_C[0], SWING_C[1], 45)) toasts.push('啪嗒——疯狂秋千上甩飞了一只拖鞋，掉在园路上')
    return true
  }
  const canPick = () => state === 'ground' && th !== null && near(th.land[0], th.land[2], PICK_M)
  const canReturn = () => state === 'carried' && L.kiosk !== null && near(L.kiosk.x, L.kiosk.z, RETURN_M)

  const hideM = HIDE_M[ctx.tier]
  const keys: XZ[] = [SWING_C]
  if (L.arch) keys.push(L.arch)
  if (L.maze && L.shade.length) {
    const st = L.shade[Math.floor(L.shade.length / 2)]
    keys.push(mazePt(L.maze, (st.s0 + st.s1) / 2, (st.t0 + st.t1) / 2))
  }
  if (L.kiosk) keys.push([L.kiosk.x, L.kiosk.z])

  /** 彩蛋状态（验收 / Agent 探针用，只读）。 */
  group.userData.eggState = () => ({ state, land: th?.land ?? null, kiosk: L.kiosk ? [L.kiosk.x, L.kiosk.z] : null, thrown, returned })

  return {
    group,
    hud() {
      if (ctx.blocked()) return null
      if (canPick()) return { prompt: '捡起拖鞋 · 疯狂秋千上甩下来的', act: '捡' }
      if (canReturn()) return { prompt: '交还拖鞋 · 失物招领', act: '交还' }
      return null
    },
    interact() {
      if (ctx.blocked()) return false
      if (canPick()) {
        state = 'carried'
        hide(0)
        toasts.push(L.kiosk ? '捡到一只粉拖鞋——送到出口旁的失物招领亭吧' : '捡到一只粉拖鞋')
        return true
      }
      if (canReturn()) {
        state = 'none'
        returned++
        showReturned()
        toasts.push(returned === 1 ? '物归原主：失主从秋千上下来，连声道谢' : `物归原主：这是第 ${returned} 只甩飞的拖鞋了`)
        return true
      }
      return false
    },
    step(_dt, t) {
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      if (th && (state === 'flying' || state === 'ground')) d = Math.min(d, Math.hypot(px - th.land[0], pz - th.land[2]))
      group.visible = d < hideM
      if (!base) return
      const n = Math.floor(t / SWING_CYCLE_S)
      // 每趟满速段：第一次必甩，之后按趟号哈希约半数；地上 / 手里已有一只就不甩
      if (state === 'none' && n !== doneCycle) {
        const ts = slipperTime(n)
        if (t >= ts && t < ts + 0.5) {
          doneCycle = n
          if (thrown === 0 || slipperCycle(n)) tryThrow(t)
        }
      }
      if (state === 'flying' && th) {
        const s = t - t0
        if (s >= th.T || s < 0) {
          state = 'ground'
          groundT = t
          writeSlipper(0, th.land[0], th.land[1] + 0.035, th.land[2], landYaw + 0.7, 0, 0)
        } else {
          const [x, y, z] = throwAt(th, s)
          writeSlipper(0, x, y, z, landYaw + s * 3, s * 9, s * 6)
        }
      } else if (state === 'ground' && t - groundT > LITTER_S) {
        state = 'none'
        hide(0)
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      if (state !== 'none') hide(0)
      state = 'none'
      th = null
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow: { ...flow, unseatPath: swingUnseatPath, npcWalk: swingNpcWalk }, mount }
export default mod
