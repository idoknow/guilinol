/**
 * D式漂移 `europe.kart`（欧洲岛）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座（维修道向西一字排开 6 辆，
 * 按 ctx.slot 坐，同班错时起步）+ 视线平滑在片区 lands/europe/karts.ts（registerSeat），赛道数学在 lands/europe/kart.ts。
 * 本文件只管陈设与彩蛋：
 *   - 迷宫外沿「轮胎旗杆」：红白间色轮胎摞 + 黑白格旗（赛场味，替代空地画线；红白轮胎 = 赛道路肩色）；
 *   - 出口闸外「照片取件亭」：小亭占位（V2 照片取件钩子，group.userData.exitHook）；
 *   - 彩蛋「起跑灯试反应」：出口外路边一根五连起跑灯柱，F 起灯（红灯逐盏亮满）→ 随机停一会 → 齐灭 → 灯灭瞬间再按 F 出反应成绩；
 *     灭灯前抢按 = 抢跑，五灯红黄闪罚一次；记本次最好成绩。
 *
 * 预算：两档都是 1 DC（静态 cutout，与起跑灯柱的五盏灯同一网格，灯色改顶点色，不另起 DC）；
 * 桌面 ≈ 0.9k △、移动 ≈ 0.4k △（另：乘坐车队桌面 +5 辆 ≈ 2.1k △、移动 +3 辆 ≈ 1.1k △，走原有两张 InstancedMesh，不增 DC）（`group.userData.budget` 实时给）。离设施 / 迷宫 / 牌坊 / 灯柱都超 70 m（移动 40 m）整组隐藏。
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
import {
  FAULT_S, KART_C, LIGHT_N, MOD_LABEL, REACT_MAX_S, RIDE_ID, deriveArch, deriveExitGate, faultAt, holdFor, lightsAt, pickBesideExit,
  pickPoles, reactionLabel, type LightState, type PlaceCtx, type Spot, type XZ,
} from './layout.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const
/** F 触发半径（米）。 */
const NEAR_M = 2.1

const RED = 0xd8262a
const WHITE = 0xf4f1ea
const INK = 0x1b1b1f
const STEEL = 0x8b9099
const ASPH = 0x3a3a3c
const YEL = 0xf2c21a
const BLUE = 0x2f7fd8
const CREAM = 0xf2ead8
const LIT_RED = 0xff2a20
const OFF = 0x3a1a18
const LIT_GREEN = 0x35e070
const LIT_AMBER = 0xffc21a

// ── 绘制 ─────────────────────────────────────────────────────────────

/** 轮胎旗杆（局部 +z = 朝迷宫）：三摞红白间色轮胎（每摞一只圆柱，色带按层）+ 钢杆 + 黑白格旗。 */
function drawPole(k: Kit, s: Spot, mobile: boolean): void {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  const seg = mobile ? 6 : 8
  const cols = [RED, WHITE, RED]
  for (let i = 0; i < cols.length; i++) p.cyl(i % 2 ? WHITE : cols[i], 0.4, 0.4, 0.2, seg, 0, i * 0.2, 0)
  p.cyl(INK, 0.2, 0.2, 0.04, seg, 0, 0.6, 0)
  p.cyl(STEEL, 0.035, 0.03, 2.3, 4, 0, 0.62, 0)
  // 旗：白底 + 两块黑格（四格对角），朝迷宫挑出
  const f = p.at(0.02, 2.25, 0.02)
  f.box(WHITE, 0.02, 0.4, 0.62, 0, 0, 0.32)
  f.box(INK, 0.024, 0.2, 0.31, 0, 0.1, 0.155)
  f.box(INK, 0.024, 0.2, 0.31, 0, -0.1, 0.465)
}

/** 照片取件亭（局部 +z = 正面朝出口闸）：矮柜台 + 两侧立柱 + 蓝顶 + 黑白格檐饰 + 样片板（V2 接照片购买）。 */
function drawKiosk(k: Kit, s: Spot, mobile: boolean): MldObstacle {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  const W = 1.8
  const D = 0.9
  p.block(ASPH, W, 1.0, D, 0, 0.5, 0)
  p.box(CREAM, W + 0.1, 0.06, D + 0.1, 0, 1.03, 0)
  for (const e of [-1, 1]) p.block(STEEL, 0.07, 1.4, 0.07, e * (W / 2 - 0.05), 1.7, -D / 2 + 0.07)
  p.box(BLUE, W + 0.3, 0.12, D + 0.35, 0, 2.45, -0.05)
  if (!mobile) for (let i = 0; i < 6; i++) p.box(i % 2 ? INK : WHITE, (W + 0.3) / 6, 0.1, 0.03, -(W + 0.3) / 2 + ((i + 0.5) * (W + 0.3)) / 6, 2.3, D / 2 + 0.14)
  p.box(YEL, 1.1, 0.7, 0.04, 0, 1.75, -D / 2 + 0.12)
  const pics = [0x8fc4e8, 0xf4c9a0, 0xb8d89a, 0xf0a8b8]
  for (let i = 0; i < 4; i++) p.plane(pics[i], 0.42, 0.28, -0.24 + (i % 2) * 0.48, 1.9 - Math.floor(i / 2) * 0.32, -D / 2 + 0.15)
  return { kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.15, hd: D / 2 + 0.2, rot: s.ry, label: MOD_LABEL }
}

/** 起跑灯柱静态部分（局部 +z = 朝出口闸）：圆墩 + 钢杆 + 黑灯排壳（五盏灯另画，顶点色逐帧改）。 */
function drawLightPost(k: Kit, s: Spot, mobile: boolean): { readonly gy: number; readonly ry: number } {
  const gy = groundHeight(s.x, s.z)
  const p = k.at(s.x, gy, s.z, s.ry)
  p.cyl(ASPH, 0.34, 0.38, 0.18, mobile ? 6 : 8, 0, 0, 0)
  p.cyl(STEEL, 0.05, 0.05, 1.8, 4, 0, 0.18, 0)
  p.box(INK, 1.0, 0.3, 0.14, 0, 2.15, 0)
  p.box(YEL, 1.06, 0.05, 0.16, 0, 2.33, 0)
  p.box(YEL, 1.06, 0.05, 0.16, 0, 1.97, 0)
  return { gy, ry: s.ry }
}

/** 本网格顶点数（Bucket 非索引累计：part 的 index.count 之和）。 */
function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 插件 ─────────────────────────────────────────────────────────────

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

  const poles = pickPoles(ctx.extra, pc, mobile ? 1 : 3)
  for (const s of poles) {
    drawPole(k, s, mobile)
    own.push({ kind: 'circle', x: s.x, z: s.z, r: 0.45, label: MOD_LABEL })
  }
  const kiosk = gate ? pickBesideExit(pc, gate, arch ? [[arch.x, arch.z]] : [], 6) : null
  if (kiosk) own.push(drawKiosk(k, kiosk, mobile))
  // 灯柱：离亭 ≥ 3.5 m、离牌坊 ≥ 7 m（两个 F 不抢）、离闸 ≥ 3 m（别堵出口）
  const avoid: XZ[] = []
  if (arch) avoid.push([arch.x, arch.z])
  const post = gate
    ? pickBesideExit(pc, gate, kiosk ? [...avoid, [kiosk.x, kiosk.z]] : avoid, kiosk ? 3.5 : 7, 0.9, 3)
    : null
  let postY = 0
  const lights: { v0: number; v1: number }[] = []
  if (post) {
    own.push({ kind: 'circle', x: post.x, z: post.z, r: 0.4, label: MOD_LABEL })
    const info = drawLightPost(k, post, mobile)
    postY = info.gy
    // 五盏灯（最后画，顶点色逐帧改写）：灯排局部系 x = −0.4…0.4，间距 0.2，贴灯排壳正面
    const pk = k.at(post.x, info.gy, post.z, post.ry)
    for (let i = 0; i < LIGHT_N; i++) {
      const v0 = vcount(sb)
      pk.box(OFF, 0.14, 0.14, 0.05, -0.4 + i * 0.2, 2.15, 0.09)
      lights.push({ v0, v1: vcount(sb) })
    }
  }
  const tri = Math.round(vcount(sb) / 3)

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
  group.userData.exitHook = kiosk ? { x: kiosk.x, z: kiosk.z, yaw: kiosk.ry, kind: 'photo', gate } : null
  group.userData.budget = { dc: meshes.length, tri }
  group.userData.easterEgg = post ? { x: post.x, z: post.z, y: postY, kind: 'start-lights' } : null

  // ── 彩蛋：起跑灯试反应 ──
  const C = stat ? (stat.geometry.attributes.color as THREE.BufferAttribute) : null
  const tmp = new THREE.Color()
  let lastKey = ''
  /** 五盏灯着色：lit 盏亮 hex 色，其余熄；key 没变不重写。 */
  const paint = (lit: number, hex: number) => {
    if (!C) return
    const key = `${lit}:${hex}`
    if (key === lastKey) return
    lastKey = key
    const a = C.array as Float32Array
    for (let i = 0; i < lights.length; i++) {
      tmp.setHex(i < lit ? hex : OFF)
      for (let v = lights[i].v0; v < lights[i].v1; v++) {
        a[v * 3] = tmp.r
        a[v * 3 + 1] = tmp.g
        a[v * 3 + 2] = tmp.b
      }
    }
    const first = lights[0].v0 * 3
    C.clearUpdateRanges()
    C.addUpdateRange(first, lights[lights.length - 1].v1 * 3 - first)
    C.needsUpdate = true
  }

  let clock = 0
  let startT = -Infinity
  let hold = 1
  let faultT = -Infinity
  let winT = -Infinity
  let runs = 0
  let faults = 0
  let wins = 0
  let best = Infinity
  let last = Infinity
  const toasts: string[] = []
  const near = (x: number, z: number, r: number) => Math.hypot(ctx.player.x - x, ctx.player.z - z) <= r
  const canUse = () => post !== null && !ctx.blocked() && near(post.x, post.z, NEAR_M)
  const stateNow = (): LightState => {
    if (clock - faultT < FAULT_S) return faultAt(clock - faultT)
    return lightsAt(clock - startT, hold)
  }
  const eggState = () => {
    const s = stateNow()
    return { at: post ? [post.x, post.z] : null, phase: s.phase, lit: s.lit, runs, faults, wins, best: Number.isFinite(best) ? best : null, last: Number.isFinite(last) ? last : null, poles: poles.length, kiosk: kiosk ? [kiosk.x, kiosk.z] : null }
  }
  group.userData.eggState = eggState
  if (verify) (globalThis as Record<string, unknown>).__mldKart = { eggState }

  const hideM = HIDE_M[ctx.tier]
  const keys: XZ[] = [KART_C]
  if (arch) keys.push([arch.x, arch.z])
  for (const s of poles) keys.push([s.x, s.z])
  if (kiosk) keys.push([kiosk.x, kiosk.z])
  if (post) keys.push([post.x, post.z])

  return {
    group,
    hud() {
      if (!canUse()) return null
      const s = stateNow()
      if (s.phase === 'count') return { prompt: '灯还没灭——别抢跑', act: '按' }
      if (s.phase === 'go' && s.since < REACT_MAX_S) return { prompt: '灯灭了！按', act: '起跑' }
      return { prompt: runs === 0 ? '起跑灯试反应 · 五灯全灭的瞬间再按一下' : '再来一把 · 起跑灯试反应', act: '起灯' }
    },
    interact() {
      if (!canUse()) return false
      const s = stateNow()
      if (s.phase === 'count') {
        // 抢跑
        faultT = clock
        startT = -Infinity
        faults++
        toasts.push(faults === 1 ? '抢跑！五灯一起闪——灯灭才能走，再来一把' : '又抢跑了，罚站')
        return true
      }
      if (s.phase === 'go') {
        startT = -Infinity
        if (s.since >= REACT_MAX_S) {
          toasts.push('灯早灭了——慢了，再来一把')
          return true
        }
        last = s.since
        wins++
        winT = clock
        const record = last < best
        if (record) best = last
        toasts.push(`反应 ${last.toFixed(2)} 秒 · ${reactionLabel(last)}${record && wins > 1 ? ' · 新纪录' : ''}`)
        return true
      }
      if (s.phase === 'fault') return true
      runs++
      hold = holdFor(runs)
      startT = clock
      faultT = -Infinity
      winT = -Infinity
      if (runs === 1) toasts.push('五盏红灯逐盏亮满、齐灭的瞬间再按 F——越快越好，灭灯前按算抢跑')
      return true
    },
    step(_dt, t) {
      clock = t
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
      if (!group.visible || !C) return
      const s = stateNow()
      if (s.phase === 'fault') paint(s.lit, Math.floor((clock - faultT) / 0.15) % 2 ? LIT_AMBER : LIT_RED)
      else if (clock - winT < 1.6) paint(LIGHT_N, LIT_GREEN)
      else paint(s.phase === 'count' ? s.lit : 0, LIT_RED)
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      startT = -Infinity
      faultT = -Infinity
      winT = -Infinity
      paint(0, LIT_RED)
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldKart
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
