/**
 * 极限旋转 `china.spin`（欢乐中国城）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座 + 上客梯走位 + 防晕视线在 ./seat.ts（片区 rides.ts 登记）。
 * 本文件只管陈设与彩蛋：迷宫外沿红油纸伞（竹杆 + 八瓣红伞面 + 金箍，伞面罩住走道），出口闸外「照片取件」红漆推车（V2 照片钩子），
 * 专属彩蛋「陪转不倒翁」——牌坊外石座上一只红袍不倒翁，跟着车盘同拍摇摆自转；走近 F 拨一下它晃回来，连拨三下转晕原地转两圈。
 *
 * 预算：两档都是 1 DC（静态 cutout）；不倒翁顶点并在静态网格末尾逐帧改写（不另起 DC）。
 * 离设施 / 迷宫 / 牌坊 / 推车都超 70 m（移动 40 m）整组隐藏。落点全由碰撞表 / 园路 / 水面现算。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { spinState } from '../../lands/china/spec.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import {
  DIZZY_S, MOD_LABEL, PUSH_CHAIN_S, RIDE_ID, SPIN_C, SPIN_ROT, TILT_K, deriveArch, deriveExitGate, dizzy, pickCart, pickParasols, pickTumbler, pushTilt,
  type PlaceCtx, type Spot, type XZ,
} from './layout.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const

const LACQUER = 0xb52a24
const GOLD = 0xd9a53f
const BAMBOO = 0x8a6a3a
const PAPER = 0xd8392b
const PAPER_IN = 0xf0b24a
const STONE = 0xb9b2a4
const WOOD = 0x6b4426
const CREAM = 0xf2ead8
const TEAL_D = 0x166858
const SKIN = 0xf3d2b4
const ROBE = 0xc8262a
const INK = 0x2a2226

const CANOPY_H = 2.7
const PLINTH_H = 0.52
const PUSH_M = 1.9

// ── 绘制 ─────────────────────────────────────────────────────────────────

/** 红油纸伞（局部 +z = 朝迷宫）：压脚石墩 + 竹杆（斜向迷宫）+ 八瓣伞面（外红内橙两层锥）+ 金箍 + 伞顶珠。 */
function drawParasol(k: Kit, s: Spot, mobile: boolean): void {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  p.cyl(STONE, 0.3, 0.24, 0.22, 6, 0, 0, 0)
  const stick = p.at(0, 0.2, 0, 0, Math.atan2(0.9, CANOPY_H))
  stick.cyl(BAMBOO, 0.045, 0.04, CANOPY_H + 0.1, 4, 0, 0, 0)
  const c = stick.at(0, CANOPY_H - 0.35, 0)
  const seg = mobile ? 6 : 8
  c.cone(PAPER, 1.75, 0.62, seg, 0, 0, 0)
  if (!mobile) c.cone(PAPER_IN, 1.7, 0.58, seg, 0, -0.03, 0, Math.PI / seg)
  c.cyl(GOLD, 1.76, 1.76, 0.06, seg, 0, -0.02, 0, 0, 0, 0, true)
  c.ball(GOLD, 0.08, 0, 0.66, 0, 5, 3)
}

/** 照片取件推车（局部 +z = 正面朝出口闸）：两轮木推车 + 红漆台面 + 后立柱 + 青瓦小顶 + 金框样片板。 */
function drawCart(k: Kit, s: Spot, mobile: boolean): MldObstacle {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  const W = 1.7
  const D = 0.9
  p.block(WOOD, W, 0.75, D, 0, 0.35, 0)
  p.box(LACQUER, W + 0.12, 0.08, D + 0.16, 0, 1.14, 0)
  for (const e of [-1, 1]) p.cyl(INK, 0.36, 0.36, 0.08, mobile ? 6 : 8, e * (W / 2 + 0.05), 0.36, 0, 0, 0, Math.PI / 2)
  for (const sx of [-1, 1]) p.block(LACQUER, 0.08, 1.35, 0.08, sx * (W / 2 - 0.06), 1.18, -D / 2 + 0.06)
  p.cone(TEAL_D, (W + 0.4) * 0.72, 0.45, 4, 0, 2.5, -0.05, Math.PI / 4, 1, 0.6)
  // 样片板：金框 + 四张样片（V2 接照片购买）
  p.box(GOLD, 1.05, 0.72, 0.04, 0, 1.75, -D / 2 + 0.1)
  const pics = [0x8fc4e8, 0xf4c9a0, 0xb8d89a, 0xf0a8b8]
  for (let i = 0; i < 4; i++) p.plane(pics[i], 0.42, 0.28, -0.24 + (i % 2) * 0.48, 1.9 - Math.floor(i / 2) * 0.32, -D / 2 + 0.125)
  p.box(CREAM, 0.5, 0.04, 0.34, 0.45, 1.2, 0.1)
  return { kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.15, hd: D / 2 + 0.2, rot: s.ry, label: MOD_LABEL }
}

/** 不倒翁石座（静态）：八角石墩 + 金线。 */
function drawPlinth(k: Kit, s: Spot): void {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  p.cyl(STONE, 0.48, 0.42, PLINTH_H, 8, 0, 0, 0)
  p.cyl(GOLD, 0.44, 0.44, 0.04, 8, 0, PLINTH_H, 0, 0, 0, 0, true)
}

/** 不倒翁本体（k 原点 = 圆底着地点，正脸朝 +z）：红袍圆身 + 金腰带 + 白脸圆头 + 金冠 + 黑眼 / 红嘴。 */
function drawTumbler(k: Kit, mobile: boolean): void {
  const w = mobile ? 6 : 8
  k.ball(ROBE, 0.3, 0, 0.29, 0, w, mobile ? 4 : 6, 0.95)
  k.ball(GOLD, 0.31, 0, 0.32, 0, w, 2, 0.12)
  k.ball(SKIN, 0.19, 0, 0.72, 0, w, mobile ? 4 : 5)
  k.cone(GOLD, 0.16, 0.2, 6, 0, 0.84, 0)
  k.box(INK, 0.05, 0.05, 0.02, -0.07, 0.75, 0.18)
  k.box(INK, 0.05, 0.05, 0.02, 0.07, 0.75, 0.18)
  if (!mobile) k.box(LACQUER, 0.12, 0.03, 0.02, 0, 0.66, 0.18)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 插件 ─────────────────────────────────────────────────────────────────

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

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
  const sb = new Bucket()
  const k = new Kit(sb)

  const tumbler = arch ? pickTumbler(pc, arch) : null
  if (tumbler) {
    drawPlinth(k, tumbler)
    own.push({ kind: 'circle', x: tumbler.x, z: tumbler.z, r: 0.5, label: MOD_LABEL })
  }
  const parasols = pickParasols(ctx.extra, pc, mobile ? 2 : 4)
  for (const s of parasols) {
    drawParasol(k, s, mobile)
    own.push({ kind: 'circle', x: s.x, z: s.z, r: 0.3, label: MOD_LABEL })
  }
  const cart = gate ? pickCart(pc, gate, tumbler ? [[tumbler.x, tumbler.z]] : []) : null
  if (cart) own.push(drawCart(k, cart, mobile))
  // 不倒翁顶点放最后（逐帧改写）：画在石座顶上，基准顶点存相对座顶的偏移
  const top = tumbler ? new THREE.Vector3(tumbler.x, groundHeight(tumbler.x, tumbler.z) + PLINTH_H + 0.02, tumbler.z) : null
  const tv0 = vcount(sb)
  if (top) drawTumbler(k.at(top.x, top.y, top.z), mobile)
  const tv1 = vcount(sb)
  /** 本插件三角数（Bucket 非索引：顶点 / 3），预算闸：桌面 ≤ 3k / 移动 ≤ 1.5k。 */
  const tri = Math.round(tv1 / 3)

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const meshes: THREE.Mesh[] = []
  const g = sb.build()
  const stat = g ? new THREE.Mesh(g, ctx.toon.slot('cutout', g)) : null
  if (stat) {
    stat.name = `${RIDE_ID}-dress`
    stat.matrixAutoUpdate = false
    stat.castShadow = false
    group.add(stat)
    meshes.push(stat)
  }
  ctx.extra.push(...own)
  group.userData.exitHook = cart ? { x: cart.x, z: cart.z, yaw: cart.ry, kind: 'photo', gate } : null
  group.userData.budget = { dc: meshes.length, tri }
  group.userData.easterEgg = tumbler ? { x: tumbler.x, z: tumbler.z, kind: 'tumbler' } : null

  // ── 彩蛋：陪转不倒翁 ──
  const P = stat ? (stat.geometry.attributes.position as THREE.BufferAttribute) : null
  let base: Float32Array | null = null
  if (P && top && tv1 > tv0) {
    base = (P.array as Float32Array).slice(tv0 * 3, tv1 * 3)
    for (let i = 0; i < base.length; i += 3) {
      base[i] -= top.x
      base[i + 1] -= top.y
      base[i + 2] -= top.z
    }
    P.setUsage(THREE.DynamicDrawUsage)
  }
  const M = new THREE.Matrix4()
  const T = new THREE.Matrix4()
  const v = new THREE.Vector3()
  const faceYaw = tumbler?.ry ?? 0
  /** 写不倒翁：同车盘结构 Ry(rot) · Rz(摆) · Ry(自转)，再叠拨动倾角（背向拨的人倒）。 */
  const write = (tilt: number, spin: number, push: number, pushYaw: number) => {
    if (!P || !base || !top) return
    M.makeTranslation(top.x, top.y, top.z)
    M.multiply(T.makeRotationY(pushYaw)).multiply(T.makeRotationX(push)).multiply(T.makeRotationY(-pushYaw))
    M.multiply(T.makeRotationY(SPIN_ROT)).multiply(T.makeRotationZ(tilt)).multiply(T.makeRotationY(spin + faceYaw - SPIN_ROT))
    const a = P.array as Float32Array
    for (let i = 0; i < tv1 - tv0; i++) {
      v.set(base[i * 3], base[i * 3 + 1], base[i * 3 + 2]).applyMatrix4(M)
      const j = (tv0 + i) * 3
      a[j] = v.x
      a[j + 1] = v.y
      a[j + 2] = v.z
    }
    P.clearUpdateRanges()
    P.addUpdateRange(tv0 * 3, (tv1 - tv0) * 3)
    P.needsUpdate = true
  }

  let pushT = -Infinity
  let pushYaw = 0
  let chain = 0
  let dizzyT = -Infinity
  let clock = 0
  let pushes = 0
  let dizzies = 0
  let sawSync = false
  const toasts: string[] = []
  const near = (x: number, z: number, r: number) => Math.hypot(ctx.player.x - x, ctx.player.z - z) <= r
  const canPush = () => tumbler !== null && !ctx.blocked() && near(tumbler.x, tumbler.z, PUSH_M)

  const hideM = HIDE_M[ctx.tier]
  const keys: XZ[] = [SPIN_C]
  if (arch) keys.push([arch.x, arch.z])
  for (const s of parasols) keys.push([s.x, s.z])
  if (cart) keys.push([cart.x, cart.z])

  /** 彩蛋状态（验收 / Agent 探针用，只读）；?verify 下另挂 globalThis.__mldSpin。 */
  const eggState = () => ({
    at: tumbler ? [tumbler.x, tumbler.z] : null, pushes, dizzies, dizzy: clock - dizzyT <= DIZZY_S,
    cart: cart ? [cart.x, cart.z] : null, parasols: parasols.length,
  })
  group.userData.eggState = eggState
  if (verify) (globalThis as Record<string, unknown>).__mldSpin = { eggState }

  return {
    group,
    hud() {
      if (!canPush()) return null
      const again = chain >= 2 && clock - pushT <= PUSH_CHAIN_S
      return { prompt: again ? '再拨一下不倒翁 · 看它转不转得晕' : '拨一下不倒翁 · 它跟着极限旋转一起晃', act: '拨' }
    },
    interact() {
      if (!canPush() || !tumbler) return false
      chain = clock - pushT <= PUSH_CHAIN_S ? chain + 1 : 1
      pushT = clock
      pushYaw = Math.atan2(tumbler.x - ctx.player.x, tumbler.z - ctx.player.z)
      pushes++
      if (chain >= 3) {
        chain = 0
        dizzyT = clock
        dizzies++
        toasts.push(dizzies === 1 ? '不倒翁被拨得原地转了两圈——晃了晃，照样站得稳稳的' : '不倒翁又转晕了一回，还是没倒')
      } else if (pushes === 1) toasts.push('不倒翁晃了几下又站直了——再连拨两下试试')
      return true
    },
    step(_dt, t) {
      clock = t
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
      if (!group.visible || !base) return
      const ss = spinState(t)
      const dz = dizzy(t - dizzyT)
      write(ss.phi * TILT_K, ss.psi + (t - dizzyT <= DIZZY_S ? dz.spin : 0), pushTilt(t - pushT) + dz.wob, pushYaw)
      if (!sawSync && tumbler && ss.amp >= 0.8 && near(tumbler.x, tumbler.z, 14) && !ctx.blocked()) {
        sawSync = true
        toasts.push('牌坊边的不倒翁跟着极限旋转一起大摆、一起转')
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      pushT = -Infinity
      dizzyT = -Infinity
      chain = 0
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldSpin
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
