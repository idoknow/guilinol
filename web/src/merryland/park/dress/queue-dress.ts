/**
 * IDOK-644 排队迷宫画法 + 园区接线（queue-maze.ts 出规划，这里落笔 / 加碰撞 / 接管旧排队栏）。
 *
 * 全部画进所属片区 solid 桶（随簇流式，零新增 DC）；招牌进 sign 桶、灯带进 neon 桶、光晕进 glows（都是已有桶）。
 * - 栏：每跨 ≤ 1.8 m 一个 Place（部件小，只进近圈）：立柱 Ø80（端 / 角 Ø100）+ 柱帽、Ø56 扶手顶高 1.15 m、
 *   跨中片区主题板 + 两侧稀疏竖杆（不画横档）；截断活门画开启的门扇；
 * - 入口牌坊：双柱 + 横楣 + 图集招牌（正反两面，文字 = AttractionSpec.name）+ 片区顶饰 + 夜间灯带光晕；
 * - 测高尺（色带 + 小人图标，不写字）、操作亭（窗 + 操作台）、出口闸（三辊闸 + 箭头 / 禁行图标）；
 * - 移动档只画立柱 + 扶手 + 牌坊（碰撞也只加栏与牌坊柱）。
 * - V1 乘坐流程围合（enclosure.ts）：站台外围栏 / 引道栏 / 队首闸 / 上客闸 / 出口闸端柱。
 *   桌面 = 立柱 + 上横杆 + 下护板（每段 ≤ 2.5 m，36 △）；移动 = 同向段合并成一根横杆 + 转折处立柱。碰撞两档一致。
 */
import type { MldObstacle } from '../../contract.ts'
import type { LandSpec, MldTier, PathQuery } from '../core/types.ts'
import { GOLD, WHITE, glow, hip, place, shade, sign, signH, win, type ParkBuild, type Place, type SolidGroup } from '../kits/legacy.ts'
import { QUEUE_STYLE, deferQueueLanes, flushQueueLanes, type QueueTheme } from '../kits/props.ts'
import {
  ARCH_CLEAR_M, ARCH_PILLAR_M, MAZE_POST_STEP_M, MAZE_RAIL_H_M, inZone, mazeFloorY, mazeObstacles, mazePoolMisses, mazeSpecPool, obstaclePoints,
  planQueueMazes, type MazePlan, type MazeRail,
} from './queue-maze.ts'
import type { XZ } from '../survey.ts'
import { gaugeLine, legacyQueueId, mazeSign } from './queue-signs.ts'
import { enclosureObstacles, type Enclosure, type FenceSeg, type FlowGate } from './enclosure.ts'

export { QUEUE_SIGNS, gaugeLine, legacyQueueId, mazeSign, type QueueSign } from './queue-signs.ts'

// ── 园区接线 ────────────────────────────────────────────────────────────

/** 片区构建前调用：旧排队栏改为只登记、规划后再决定补不补画。 */
export function beginQueueMazes(): void {
  deferQueueLanes()
}

/** 障碍沿长轴的采样点（盒取中线 5 点，圆取圆心）。 */
function clashes(plans: ReadonlyMap<string, MazePlan>, obs: readonly MldObstacle[]): boolean {
  for (const p of plans.values()) {
    for (const o of obs) {
      for (const q of obstaclePoints(o)) if (p.zones.some(z => inZone(z, q[0], q[1], 0.15))) return true
    }
  }
  return false
}

export interface ParkMazes {
  readonly plans: ReadonlyMap<string, MazePlan>
  /** 保留旧排队栏的组数（没排上迷宫的项目）。 */
  readonly legacyGroups: number
  readonly planMs: number
}

/**
 * 片区构建后、种树 / 路边带之前调用：按当前占地 / 入口 / 碰撞规划迷宫，
 * 被迷宫取代的旧排队栏碰撞移出 b.extra、旧栏不补画；没排上的项目旧栏照画。
 * first = 片区落笔前已排好的同一份结果（core/park.ts，树 / 路灯按它让开），缺省现排。
 */
export function planParkMazes(b: ParkBuild, specs: readonly LandSpec[], paths: PathQuery, first?: Map<string, MazePlan>): ParkMazes {
  const t0 = performance.now()
  const attractions = specs.flatMap(l => l.attractions)
  // V2-E 迷宫框统一：底池 = 片区 spec.obstacles（单测同一份）；城堡岩壁 / 过山车墩由 planQueueMazes 预占同款纯数据，树 / 路灯让迷宫。
  const base = mazeSpecPool(specs)
  let plans = first ?? planQueueMazes(attractions, paths, base)
  // 没排上迷宫的项目旧栏还在：新迷宫压到它们就带着这些旧栏重排（最多两轮）。
  for (let round = 0; round < 2; round++) {
    const kept = b.extra.filter(o => {
      const id = legacyQueueId(o.label)
      return id !== null && !plans.has(id)
    })
    if (!kept.length || !clashes(plans, kept)) break
    plans = planQueueMazes(attractions, paths, [...base, ...kept])
  }
  // 被取代项目的旧栏范围（组中心落在这些盒里 → 不补画）
  const boxes = new Map<string, [number, number, number, number]>()
  for (const o of b.extra) {
    const id = legacyQueueId(o.label)
    if (!id || !plans.has(id)) continue
    const bb = boxes.get(id) ?? [Infinity, Infinity, -Infinity, -Infinity]
    for (const [x, z] of obstaclePoints(o)) {
      bb[0] = Math.min(bb[0], x)
      bb[1] = Math.min(bb[1], z)
      bb[2] = Math.max(bb[2], x)
      bb[3] = Math.max(bb[3], z)
    }
    boxes.set(id, bb)
  }
  // 底池以外、片区落笔现画的碰撞压到迷宫 = 单测池漏项（单测框 ≠ 运行时框）：报错，verify 当 console 失败。
  for (const m of mazePoolMisses(plans, b.extra.filter(o => !legacyQueueId(o.label)))) {
    console.error(`[merryland] maze-pool-miss ${m.id} ← ${m.label} (${m.x.toFixed(1)}, ${m.z.toFixed(1)})`)
  }
  const keep = b.extra.filter(o => {
    const id = legacyQueueId(o.label)
    return !id || !plans.has(id)
  })
  b.extra.length = 0
  b.extra.push(...keep)
  const legacyGroups = flushQueueLanes((x, z) => {
    for (const bb of boxes.values()) if (x > bb[0] - 1 && x < bb[2] + 1 && z > bb[1] - 1 && z < bb[3] + 1) return true
    return false
  })
  return { plans, legacyGroups, planMs: performance.now() - t0 }
}

/** 迷宫碰撞（移动档保留栏、牌坊柱与出口闸机箱，确保双档体积碰撞一致）。 */
export function mazeColliders(plan: MazePlan, tier: MldTier): MldObstacle[] {
  const all = mazeObstacles(plan)
  if (tier === 'desktop') return all
  const base = all.slice(0, plan.rails.length + 2)
  if (plan.exitGate) base.push(all[all.length - 1]!)
  return base
}

/**
 * 画全部迷宫并加碰撞 + 清空区（种树 / 路边带避开）。种树、路边带、护栏之前调用。
 * 返回画了的跨数（调试 / 预算核对）。
 */
export function buildQueueMazes(b: ParkBuild, plans: ReadonlyMap<string, MazePlan>, tier: MldTier): { spans: number; posts: number } {
  let spans = 0
  let posts = 0
  for (const plan of plans.values()) {
    const st = QUEUE_STYLE[plan.land as QueueTheme]
    if (!st) continue
    const group = plan.land as SolidGroup
    const r = drawRails(b, plan, st, group, tier)
    spans += r.spans
    posts += r.posts
    drawArch(b, plan, st, group, tier)
    if (tier === 'desktop') {
      drawGauge(b, plan, group)
      if (plan.booth) drawBooth(b, plan, st, group)
    }
    if (plan.exitGate) drawExit(b, plan, group)
    b.extra.push(...mazeColliders(plan, tier))
    for (const z of plan.zones) clearZone(b, z.x, z.z, z.hw, z.hd, z.rot)
    if (plan.booth) b.clear.push({ x: plan.booth.x, z: plan.booth.z, r: 1.6 })
  }
  return { spans, posts }
}

/** 盒形禁入区 → 一串圆（种树判 b.clear 只认圆）。 */
function clearZone(b: ParkBuild, x: number, z: number, hw: number, hd: number, rot: number): void {
  const c = Math.cos(rot)
  const s = Math.sin(rot)
  const long = hd >= hw
  const L = long ? hd : hw
  const r = (long ? hw : hd) + 0.8
  const n = Math.max(1, Math.ceil((2 * L) / r))
  for (let i = 0; i < n; i++) {
    const t = -L + ((i + 0.5) * 2 * L) / n
    const px = long ? x + s * t : x + c * t
    const pz = long ? z + c * t : z - s * t
    b.clear.push({ x: px, z: pz, r: Math.hypot(r, L / n) })
  }
}

// ── 栏 ──────────────────────────────────────────────────────────────────

/** 迷宫部件落点：可铺迷宫的平台（海盗船白拱平台）上落台面高，其余落地形。 */
function mazePlace(b: ParkBuild, group: SolidGroup, x: number, z: number, ry = 0): Place {
  return place(b, group, x, z, ry, mazeFloorY(x, z))
}

type Style = (typeof QUEUE_STYLE)[QueueTheme]

const RAIL_TOP = MAZE_RAIL_H_M
const HAND_R = 0.028
const POST_R = 0.04
const POST_R_END = 0.05
const BAR_R = 0.012
/**
 * 桌面档方柱（V2-E 第 5 步削三角）：4 棱柱外接半径 = 原 6 棱半径 × SQ（面宽 ≈ 原 6 棱对边宽），面朝栏向；
 * 柱帽 = 无底四棱锥（4 △，原 6 棱锥 12 △），端柱底座方台。中间柱 24 → 12 △、端柱 36 → 20 △，全园 ≈ −20k△。
 */
const SQ = 1.2
const SQ_FACE = Math.PI / 4

function drawRails(b: ParkBuild, plan: MazePlan, st: Style, group: SolidGroup, tier: MldTier): { spans: number; posts: number } {
  const desktop = tier === 'desktop'
  const posts = new Map<string, { x: number; z: number; end: boolean; ry: number }>()
  const post = (x: number, z: number, end: boolean, ry: number) => {
    const k = `${Math.round(x * 20)},${Math.round(z * 20)}`
    const o = posts.get(k)
    if (o) o.end ||= end
    else posts.set(k, { x, z, end, ry })
  }
  let spans = 0
  const rail = (r: MazeRail) => {
    const dx = r.b[0] - r.a[0]
    const dz = r.b[1] - r.a[1]
    const L = Math.hypot(dx, dz)
    if (L < 0.05) return
    const ry = Math.atan2(dx, dz)
    post(r.a[0], r.a[1], true, ry)
    post(r.b[0], r.b[1], true, ry)
    const n = Math.max(1, Math.ceil(L / MAZE_POST_STEP_M - 1e-6))
    const ls = L / n
    for (let i = 1; i < n; i++) post(r.a[0] + (dx * i) / n, r.a[1] + (dz * i) / n, false, ry)
    if (!desktop) {
      // 移动档：整条一根扶手（12 △）
      // 两端柱各落各的地面 → 扶手随坡倾斜，两头都搭在柱顶
      const p = mazePlace(b, group, (r.a[0] + r.b[0]) / 2, (r.a[1] + r.b[1]) / 2, ry)
      const dy = mazeFloorY(r.b[0], r.b[1]) - mazeFloorY(r.a[0], r.a[1])
      const ym = (mazeFloorY(r.b[0], r.b[1]) + mazeFloorY(r.a[0], r.a[1])) / 2 - mazeFloorY((r.a[0] + r.b[0]) / 2, (r.a[1] + r.b[1]) / 2)
      p.k.box(st.rail, 0.06, 0.06, Math.hypot(L, dy), 0, RAIL_TOP - 0.03 + ym, 0, 0, -Math.atan2(dy, L))
      return
    }
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n
      const xm = r.a[0] + dx * t
      const zm = r.a[1] + dz * t
      const p = mazePlace(b, group, xm, zm, ry)
      const ym = mazeFloorY(xm, zm)
      const y0 = mazeFloorY(r.a[0] + (dx * i) / n, r.a[1] + (dz * i) / n) - ym
      const y1 = mazeFloorY(r.a[0] + (dx * (i + 1)) / n, r.a[1] + (dz * (i + 1)) / n) - ym
      span(p.k, st, ls, y0, y1)
      spans++
    }
  }
  for (const r of plan.rails) rail(r)
  for (const pt of posts.values()) {
    const p = mazePlace(b, group, pt.x, pt.z)
    const k = p.k
    const r = pt.end ? POST_R_END : POST_R
    if (!desktop) {
      k.cyl(st.post, r, r, RAIL_TOP - 0.02, 4, 0, 0, 0, 0, 0, 0, true)
      continue
    }
    const face = pt.ry + SQ_FACE
    k.cyl(st.post, r * SQ, r * SQ, RAIL_TOP - 0.02, 4, 0, 0, 0, face, 0, 0, true)
    // 柱帽：无底四棱锥直接扣在柱顶（帽箍早已省掉）
    k.cyl(st.cap, (r + 0.014) * SQ, 0, 0.07, 4, 0, RAIL_TOP - 0.02, 0, face, 0, 0, true)
    // 端柱底座
    if (pt.end) k.cyl(st.cap, (r + 0.025) * SQ, (r + 0.025) * SQ, 0.05, 4, 0, 0, 0, face, 0, 0, true)
  }
  if (desktop) for (const g of plan.gates) gateLeaf(b, g, st, group)
  return { spans, posts: posts.size }
}

/**
 * 一跨（局部 +z 沿栏，长 ls）：扶手 + 跨中主题板 + 两侧各一根竖杆（32 △）。
 * y0 / y1 = 跨两端（两根柱脚）地面相对跨中落点的高差：扶手两头搭在柱顶、竖杆落到各自脚下地面，坡上不悬空不穿地。
 */
function span(k: Place['k'], st: Style, ls: number, y0 = 0, y1 = 0): void {
  const dy = y1 - y0
  const at = (z: number) => y0 + (dy * (z + ls / 2)) / ls
  k.cyl(st.rail, HAND_R, HAND_R, Math.hypot(ls, dy), 4, 0, RAIL_TOP - HAND_R + y0, -ls / 2, 0, Math.PI / 2 - Math.atan2(dy, ls), 0, true)
  const pw = ls * 0.56
  // 跨中主题板（压条已省：每跨 −12 △，桌面档 28 机位最坏 +47k → 预算留余量）：随坡同斜
  if (pw > 0.25) k.box(st.panel, 0.024, 0.5, pw, 0, 0.62 + at(0), 0, 0, -Math.atan2(dy, ls))
  // 竖杆贴主题板两侧边夹住板、从脚下地面（略埋 4 cm）直通扶手；无板时落在半跨中点
  const bz = pw > 0.25 ? pw / 2 + BAR_R : pw / 2 + (ls / 2 - pw / 2) / 2
  for (const e of [-1, 1]) {
    const yb = at(e * bz) - 0.04
    k.cyl(st.rail, BAR_R, BAR_R, RAIL_TOP - HAND_R + 0.04, 3, 0, yb, e * bz, 0, 0, 0, true)
  }
}

/** 截断活门（开启，贴端盖内侧）：细框 + 扶手 + 板。 */
function gateLeaf(b: ParkBuild, g: MazeRail, st: Style, group: SolidGroup): void {
  const dx = g.b[0] - g.a[0]
  const dz = g.b[1] - g.a[1]
  const L = Math.hypot(dx, dz)
  if (L < 0.1) return
  const xm = (g.a[0] + g.b[0]) / 2
  const zm = (g.a[1] + g.b[1]) / 2
  const p = mazePlace(b, group, xm, zm, Math.atan2(dx, dz))
  const k = p.k
  // 两根门框各落各的地面（坡上不悬空），扶手与门板随坡同斜
  const ym = mazeFloorY(xm, zm)
  const ya = mazeFloorY(g.a[0], g.a[1]) - ym
  const dy = mazeFloorY(g.b[0], g.b[1]) - ym - ya
  const tilt = Math.atan2(dy, L)
  for (const e of [-1, 1]) k.cyl(st.post, 0.022, 0.022, 1.08, 4, 0, (e < 0 ? ya : ya + dy) - 0.03, (e * L) / 2, 0, 0, 0, true)
  k.cyl(st.rail, 0.022, 0.022, Math.hypot(L, dy), 4, 0, 1.05 + ya, -L / 2, 0, Math.PI / 2 - tilt, 0, true)
  k.box(st.panel, 0.02, 0.42, L - 0.12, 0, 0.6 + ya + dy / 2, 0, 0, -tilt)
}

// ── 入口牌坊 ────────────────────────────────────────────────────────────

const STONE = 0xb9b2a4
const PILLAR_X = ARCH_CLEAR_M / 2 + ARCH_PILLAR_M / 2
const ARCH_H = 2.9
const NEON_OF: Partial<Record<QueueTheme, number>> = {
  china: 0xffc46a, west: 0xffb04a, dream: 0xff8ad8, pirate: 0xffc46a,
  pacific: 0x7af0e0, europe: 0xfff0b0, mantuoluo: 0xffd27a,
}

function drawArch(b: ParkBuild, plan: MazePlan, st: Style, group: SolidGroup, tier: MldTier): void {
  const A = plan.arch
  const p = mazePlace(b, group, A.x, A.z, A.yaw)
  const k = p.k
  const land = plan.land as QueueTheme
  const desktop = tier === 'desktop'
  const s = mazeSign(plan)
  const vertical = !!s?.vertical
  const sw = vertical ? 0.62 : 2.9
  const sh = s ? signH(s.key, sw) : 0.62
  const lintelW = 2 * PILLAR_X + 0.7
  // 柱 + 柱础
  for (const e of [-1, 1]) {
    const x = e * PILLAR_X
    k.block(STONE, ARCH_PILLAR_M + 0.16, 0.32, ARCH_PILLAR_M + 0.16, x, 0, 0)
    pillar(k, land, st, x, desktop)
  }
  // 横楣
  k.block(st.post, lintelW, 0.34, 0.56, 0, ARCH_H, 0)
  k.block(st.cap, lintelW + 0.06, 0.06, 0.6, 0, ARCH_H + 0.34, 0)
  // 招牌（底板 + 正反两面）
  const by = ARCH_H + 0.4
  const cy = by + 0.1 + sh / 2
  k.block(desktop ? 0x2a2420 : st.post, sw + 0.24, sh + 0.2, 0.14, 0, by, 0)
  if (s) {
    sign(p, s.key, sw, 0, cy, 0.075)
    sign(p, s.key, sw, 0, cy, -0.075, Math.PI)
  } else {
    // 对不上项目名：挂空白牌（宁空勿错）
    k.box(st.panel, sw, sh, 0.16, 0, cy, 0)
  }
  const top = by + sh + 0.2
  const neon = NEON_OF[land] ?? 0xfff0c8
  if (desktop) {
    for (const z of [0.09, -0.09]) p.neon.box(neon, sw + 0.3, 0.035, 0.035, 0, by - 0.02, z)
    crown(p, land, st, top, sw, lintelW)
  } else {
    k.block(st.cap, sw + 0.34, 0.08, 0.2, 0, top, 0)
  }
  for (const e of [-1, 1]) glow(p, e * PILLAR_X, ARCH_H + 0.2, 0.4, neon, 1.1)
  glow(p, 0, cy, 0.5, 0xfff0d0, vertical ? 1.2 : 1.6)
  if (desktop) for (const e of [-1, 1]) shade({ ...p, x: p.x + Math.cos(A.yaw) * e * PILLAR_X, z: p.z - Math.sin(A.yaw) * e * PILLAR_X }, 0.9, 0.9)
}

/** 牌坊柱（片区材质）：中国城朱漆方柱、西部原木、梦幻糖条圆柱、海盗黑木缠绳、南太竹柱、欧洲铸铁、曼陀罗深木。 */
function pillar(k: Place['k'], land: QueueTheme, st: Style, x: number, desktop: boolean): void {
  const h = ARCH_H - 0.32
  const y0 = 0.32
  switch (land) {
    case 'west':
    case 'pacific': {
      k.cyl(st.post, 0.24, 0.21, h, desktop ? 8 : 6, x, y0, 0)
      if (desktop) for (const yy of [0.6, 1.5, 2.3]) k.cyl(land === 'west' ? 0x2a2a2e : st.cap, 0.25, 0.25, 0.07, 8, x, y0 + yy, 0, 0, 0, 0, true)
      return
    }
    case 'dream': {
      const n = desktop ? 5 : 1
      for (let i = 0; i < n; i++) k.cyl(i % 2 ? st.panel : st.post, 0.24, 0.24, h / n, desktop ? 10 : 6, x, y0 + (i * h) / n, 0, 0, 0, 0, i > 0)
      return
    }
    case 'pirate': {
      k.block(0x3a2a1e, 0.42, h, 0.42, x, y0, 0)
      if (desktop) for (const yy of [0.5, 0.65, 2.1, 2.25]) k.cyl(st.rail, 0.25, 0.25, 0.06, 8, x, y0 + yy, 0, 0, 0, 0, true)
      return
    }
    case 'europe': {
      k.block(st.post, 0.3, h, 0.3, x, y0, 0)
      if (desktop) {
        k.block(st.cap, 0.36, 0.08, 0.36, x, y0 + 0.4, 0)
        k.block(st.cap, 0.36, 0.08, 0.36, x, y0 + h - 0.3, 0)
      }
      return
    }
    default: {
      k.block(st.post, ARCH_PILLAR_M - 0.06, h, ARCH_PILLAR_M - 0.06, x, y0, 0)
      if (desktop && land === 'china') {
        // 雀替：柱头两侧金色托木
        for (const e of [-1, 1]) k.box(GOLD, 0.5, 0.12, 0.3, x + e * 0.38, ARCH_H - 0.08, 0)
      }
    }
  }
}

/** 牌坊顶饰（top = 招牌底板顶面高）。 */
function crown(p: Place, land: QueueTheme, st: Style, top: number, sw: number, lintelW: number): void {
  const k = p.k
  switch (land) {
    case 'china': {
      hip(k, 0x2f5a46, lintelW + 0.9, 1.3, 0.75, 0, top, 0)
      k.block(GOLD, lintelW + 0.3, 0.06, 0.12, 0, top - 0.02, 0.62)
      for (const e of [-1, 1]) k.cone(GOLD, 0.12, 0.42, 6, e * (lintelW / 2 - 0.2), top + 0.6, 0)
      return
    }
    case 'west': {
      k.cyl(st.rail, 0.2, 0.2, lintelW + 0.4, 8, -lintelW / 2 - 0.2, top + 0.2, 0, 0, 0, -Math.PI / 2)
      for (const e of [-1, 1]) k.cone(0x2a2a2e, 0.1, 0.35, 6, e * (sw / 2 + 0.25), top + 0.4, 0)
      return
    }
    case 'dream': {
      for (const e of [-1, 1]) {
        k.cone(0xb07ad6, 0.36, 1.0, 8, e * PILLAR_X, ARCH_H + 0.4, 0)
        k.ball(st.cap, 0.1, e * PILLAR_X, ARCH_H + 1.45, 0, 8, 6)
      }
      for (let i = -2; i <= 2; i++) k.ball(i % 2 ? st.panel : st.cap, 0.16, i * (sw / 5), top + 0.1, 0, 8, 6)
      return
    }
    case 'pirate': {
      k.block(0x3a2a1e, sw + 0.5, 0.16, 0.3, 0, top, 0)
      k.cyl(0x3a2a1e, 0.04, 0.04, 1.2, 4, 0, top + 0.16, 0, 0, 0, 0, true)
      p.cloth.box(0xb3231e, 0.02, 0.4, 0.62, 0, top + 1.05, 0.32)
      for (const e of [-1, 1]) {
        p.neon.box(0xffb040, 0.16, 0.24, 0.16, e * PILLAR_X, ARCH_H - 0.35, 0.36)
        glow(p, e * PILLAR_X, ARCH_H - 0.35, 0.36, 0xffb040, 0.9)
      }
      return
    }
    case 'pacific': {
      for (const e of [-1, 1]) k.cone(0xc8a060, 0.55, 0.7, 6, e * PILLAR_X, ARCH_H + 0.34, 0)
      for (let i = -3; i <= 3; i++) k.box(i % 2 ? st.cap : 0xf2e6c8, 0.22, 0.22, 0.6, i * 0.55, ARCH_H + 0.17, 0, Math.PI / 4)
      return
    }
    case 'europe': {
      // 铸铁拱：5 段折线近似弧
      const R = lintelW / 2
      let px = -R
      let py = top - 0.1
      for (let i = 1; i <= 6; i++) {
        const t = Math.PI - (i * Math.PI) / 6
        const nx = Math.cos(t) * R
        const ny = top - 0.1 + Math.sin(t) * 0.7
        const dx = nx - px
        const dy = ny - py
        k.box(st.post, Math.hypot(dx, dy) + 0.04, 0.08, 0.1, (px + nx) / 2, (py + ny) / 2, 0, 0, 0, Math.atan2(dy, dx))
        px = nx
        py = ny
      }
      for (const e of [-1, 1]) {
        k.ball(st.cap, 0.12, e * PILLAR_X, ARCH_H + 0.5, 0, 8, 6)
        p.neon.ball(0xfff0b0, 0.13, e * PILLAR_X, ARCH_H + 0.82, 0, 8, 6)
      }
      return
    }
    case 'mantuoluo': {
      k.cone(0x2e2e30, lintelW * 0.62, 0.55, 4, 0, top, 0, Math.PI / 4, 1, 0.32)
      k.cone(0x2e2e30, lintelW * 0.42, 0.5, 4, 0, top + 0.45, 0, Math.PI / 4, 1, 0.32)
      k.cone(GOLD, 0.1, 0.9, 6, 0, top + 0.85, 0)
      return
    }
    default:
      k.block(st.cap, sw + 0.34, 0.1, 0.24, 0, top, 0)
  }
}

// ── 测高尺 ──────────────────────────────────────────────────────────────

const DARK = 0x22252a
const RED = 0xd8352a
const GREEN = 0x2fa35a
const YELLOW = 0xffd21f

/** 白底立尺：线下红、线上绿，线位黄色横臂；顶上黄圆牌 + 小人头顶横杠图标（纯图形）。正面朝局部 +z。 */
function drawGauge(b: ParkBuild, plan: MazePlan, group: SolidGroup): void {
  const g = plan.gauge
  const p = mazePlace(b, group, g.x, g.z, g.yaw)
  const k = p.k
  const line = gaugeLine(plan.thrill)
  k.block(0x5a5d60, 0.44, 0.06, 0.3, 0, 0, 0)
  k.block(WHITE, 0.3, 1.78, 0.06, 0, 0.06, 0)
  k.box(RED, 0.22, line - 0.16, 0.012, 0, (0.16 + line) / 2 + 0.0, 0.036)
  k.box(GREEN, 0.22, 1.74 - line, 0.012, 0, (line + 1.74) / 2, 0.036)
  for (let y = 0.4; y < 1.75; y += 0.2) k.box(DARK, 0.08, 0.012, 0.012, 0.1, y, 0.044)
  // 线位横臂（伸向通道，局部 −x）
  k.box(YELLOW, 0.42, 0.045, 0.06, -0.33, line, 0.0)
  k.box(YELLOW, 0.34, 0.03, 0.03, 0, line, 0.045)
  // 顶牌：黄圆 + 小人 + 头顶横杠
  k.cyl(YELLOW, 0.2, 0.2, 0.03, 10, 0, 2.0, 0.0, 0, Math.PI / 2)
  k.cyl(DARK, 0.032, 0.032, 0.012, 8, 0, 2.06, 0.03, 0, Math.PI / 2)
  k.box(DARK, 0.07, 0.11, 0.012, 0, 1.97, 0.036)
  for (const e of [-1, 1]) {
    k.box(DARK, 0.024, 0.1, 0.012, e * 0.02, 1.87, 0.036)
    k.box(DARK, 0.022, 0.09, 0.012, e * 0.055, 1.98, 0.036, 0, 0, e * 0.35)
  }
  k.box(DARK, 0.16, 0.014, 0.012, 0, 2.115, 0.036)
  shade(p, 0.5, 0.4)
}

// ── 操作亭 ──────────────────────────────────────────────────────────────

/** 1.6 m 见方岗亭：窗（夜间亮）朝上客闸，窗下操作台（三色按钮），片区色屋顶。 */
function drawBooth(b: ParkBuild, plan: MazePlan, st: Style, group: SolidGroup): void {
  const B = plan.booth!
  const p = mazePlace(b, group, B.x, B.z, B.yaw)
  const k = p.k
  const land = plan.land as QueueTheme
  k.block(0x8a8a86, 1.72, 0.12, 1.72, 0, 0, 0)
  k.block(st.panel, 1.46, 2.2, 1.46, 0, 0.12, 0)
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.block(st.post, 0.12, 2.24, 0.12, ex * 0.73, 0.12, ez * 0.73)
  // 正面窗 + 侧窗
  k.box(st.cap, 1.1, 0.06, 0.08, 0, 1.12, 0.75)
  k.box(st.cap, 1.1, 0.06, 0.08, 0, 1.82, 0.75)
  win(p, 0, 1.47, 0.74, 1.0, 0.62)
  win(p, 0.74, 1.47, 0, 0.6, 0.5, Math.PI / 2)
  // 操作台：台面 + 斜面控制板 + 三色按钮
  k.block(st.rail, 1.2, 0.08, 0.34, 0, 1.0, 0.9)
  k.box(DARK, 0.56, 0.1, 0.24, 0.18, 1.13, 0.9, 0, -0.35)
  for (const [i, c] of [RED, YELLOW, GREEN].entries()) k.cyl(c, 0.025, 0.025, 0.03, 6, 0.04 + i * 0.1, 1.17, 0.88, 0, -0.35)
  // 屋顶
  if (land === 'china' || land === 'mantuoluo') hip(k, land === 'china' ? 0x2f5a46 : 0x2e2e30, 2.1, 2.1, 0.6, 0, 2.32, 0, 0, 0.2)
  else if (land === 'pacific') k.cone(0xc8a060, 1.4, 0.9, 6, 0, 2.32, 0)
  else if (land === 'dream') {
    k.cone(0xb07ad6, 1.2, 0.9, 8, 0, 2.32, 0)
    k.ball(st.cap, 0.1, 0, 3.26, 0, 8, 6)
  } else {
    k.block(st.cap, 2.0, 0.14, 2.0, 0, 2.32, 0)
    k.block(st.post, 1.7, 0.1, 1.7, 0, 2.46, 0)
  }
  glow(p, 0, 2.1, 0.95, 0xfff0d0, 0.9)
  shade(p, 2.0, 2.0)
}

// ── 出口闸 ──────────────────────────────────────────────────────────────

const STEEL = 0xb8bcc0

/** 出口三辊闸（机箱在出口点左侧 + 对侧不锈钢限位挡柱）+ 绿底白箭头（朝里）/ 红圈禁行（朝外）。
 *  三根旋转不锈钢闸杆改由 exit-turnstiles.ts 动态 InstancedMesh 统一接管（顺向放人转动 120°、逆行卡滞抖动）。 */
function drawExit(b: ParkBuild, plan: MazePlan, group: SolidGroup): void {
  const X = plan.exitGate!
  const p = mazePlace(b, group, X.x, X.z, X.yaw)
  const k = p.k
  const cx = -0.75
  // 机箱：底座护裙 + 拉丝不锈钢箱体 + 黑色防滑顶盖 + 进/出状态指示灯
  k.block(DARK, 0.36, 0.08, 1.3, cx, 0, 0)
  k.block(STEEL, 0.32, 0.92, 1.24, cx, 0.08, 0)
  k.block(DARK, 0.36, 0.05, 1.28, cx, 1.0, 0)
  // 里侧绿灯（允许出站）、外侧红灯（禁止进入）
  p.neon.box(0x3ce87a, 0.12, 0.04, 0.02, cx, 0.9, -0.63)
  p.neon.box(0xf03838, 0.12, 0.04, 0.02, cx, 0.9, 0.63)
  // 通道右侧限位护柱（配成规整单人通道，对应 enclosure 出口右端柱碰撞）
  k.cyl(STEEL, 0.05, 0.05, 0.96, 8, 0.78, 0, 0)
  k.ball(DARK, 0.055, 0.78, 0.97, 0, 6, 4)
  // 图标牌：立杆 + 双面牌
  k.cyl(DARK, 0.03, 0.03, 1.0, 4, cx, 1.04, 0, 0, 0, 0, true)
  k.box(GREEN, 0.5, 0.5, 0.04, cx, 2.25, 0)
  // 里侧（−z）：白色上箭头
  k.box(WHITE, 0.07, 0.26, 0.012, cx, 2.19, -0.026)
  for (const e of [-1, 1]) k.box(WHITE, 0.07, 0.17, 0.012, cx + e * 0.055, 2.34, -0.026, 0, 0, e * 0.7)
  // 外侧（+z）：红圈白横杠（此路不进）
  k.cyl(RED, 0.2, 0.2, 0.012, 12, cx, 2.25, 0.02, 0, Math.PI / 2)
  k.box(WHITE, 0.26, 0.06, 0.012, cx, 2.25, 0.039)
  glow(p, cx, 2.25, -0.2, 0x6aff9a, 0.8)
  shade(p, 1.8, 1.4)
}

// ── V1 乘坐流程围合 ─────────────────────────────────────────────────────

const ENC_TOP = 1.05
const GATE_BAR = YELLOW

/**
 * 画全部围合并加碰撞（两档一致）+ 清空区（上客路 / 出口通道 / 上下客点不种树、不摆路边带）。
 * 迷宫之后、种树之前调用。返回段数（预算核对）。
 */
export function buildEnclosures(b: ParkBuild, enc: ReadonlyMap<string, Enclosure>, plans: ReadonlyMap<string, MazePlan>, tier: MldTier): { segs: number; runs: number } {
  let segs = 0
  let runs = 0
  for (const e of enc.values()) {
    const plan = plans.get(e.id)
    const st = plan ? QUEUE_STYLE[plan.land as QueueTheme] : undefined
    if (!plan || !st) continue
    const group = plan.land as SolidGroup
    const all = [...e.fence, ...e.corridor]
    if (tier === 'desktop') {
      for (const s of all) encSpan(b, s, st, group)
      segs += all.length
    } else {
      const r = mergeRuns(all)
      for (const s of r) encRun(b, s, st, group)
      runs += r.length
    }
    for (const g of e.gates) encGate(b, g, st, group, tier)
    b.extra.push(...enclosureObstacles(e))
    for (const p of [...e.board, ...e.exitPath]) b.clear.push({ x: p[0], z: p[1], r: 1.0 })
    for (const pts of [e.board, e.exitPath]) {
      for (let i = 1; i < pts.length; i++) {
        const L = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
        const n = Math.ceil(L / 1.5)
        for (let k = 1; k < n; k++) b.clear.push({ x: pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / n, z: pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / n, r: 1.0 })
      }
    }
    for (const p of [e.load, e.unload]) b.clear.push({ x: p[0], z: p[1], r: 1.6 })
  }
  return { segs, runs }
}

/** 桌面一段：起点立柱落真实地面 + 横杆/下护板沿斜坡倾角铺设（台阶/坡道不埋地不浮空）。 */
function encSpan(b: ParkBuild, s: FenceSeg, st: Style, group: SolidGroup): void {
  const dx = s.b[0] - s.a[0]
  const dz = s.b[1] - s.a[1]
  const L = Math.hypot(dx, dz)
  if (L < 0.05) return
  const mx = (s.a[0] + s.b[0]) / 2
  const mz = (s.a[1] + s.b[1]) / 2
  const ya = mazeFloorY(s.a[0], s.a[1])
  const yb = mazeFloorY(s.b[0], s.b[1])
  const my = (ya + yb) / 2
  const dy = yb - ya
  const slopeL = Math.hypot(L, dy)
  const rx = Math.abs(dy) > 0.01 ? -Math.atan2(dy, L) : 0
  const postDip = Math.abs(dy) > 0.01 ? 0.15 : 0
  const railL = Math.abs(dy) > 0.01 ? slopeL + 0.04 : slopeL
  const k = place(b, group, mx, mz, Math.atan2(dx, dz), my).k
  k.block(st.post, 0.1, ENC_TOP + 0.05 + postDip, 0.1, 0, ya - my - postDip, -L / 2)
  k.box(st.rail, 0.07, 0.07, railL, 0, ENC_TOP, 0, 0, rx)
  k.box(st.panel, 0.04, 0.3, railL, 0, 0.3, 0, 0, rx)
}

/** 移动一根：沿斜坡横杆 + 落真实地面起点立柱（24 △）。 */
function encRun(b: ParkBuild, s: FenceSeg, st: Style, group: SolidGroup): void {
  const dx = s.b[0] - s.a[0]
  const dz = s.b[1] - s.a[1]
  const L = Math.hypot(dx, dz)
  if (L < 0.05) return
  const mx = (s.a[0] + s.b[0]) / 2
  const mz = (s.a[1] + s.b[1]) / 2
  const ya = mazeFloorY(s.a[0], s.a[1])
  const yb = mazeFloorY(s.b[0], s.b[1])
  const my = (ya + yb) / 2
  const dy = yb - ya
  const slopeL = Math.hypot(L, dy)
  const rx = Math.abs(dy) > 0.01 ? -Math.atan2(dy, L) : 0
  const postDip = Math.abs(dy) > 0.01 ? 0.15 : 0
  const railL = Math.abs(dy) > 0.01 ? slopeL + 0.04 : slopeL
  const k = place(b, group, mx, mz, Math.atan2(dx, dz), my).k
  k.block(st.post, 0.1, ENC_TOP + 0.05 + postDip, 0.1, 0, ya - my - postDip, -L / 2)
  k.box(st.rail, 0.07, 0.07, railL, 0, ENC_TOP, 0, 0, rx)
}

/** 同向且同坡首尾相接的段合并（移动档少画：一根横杆一条直线，斜坡与平台拐点不断错）。 */
function mergeRuns(segs: readonly FenceSeg[]): FenceSeg[] {
  const out: { a: XZ; b: XZ }[] = []
  for (const s of segs) {
    const last = out[out.length - 1]
    if (last && Math.hypot(last.b[0] - s.a[0], last.b[1] - s.a[1]) < 1e-3) {
      const l0 = Math.hypot(last.b[0] - last.a[0], last.b[1] - last.a[1])
      const l1 = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1])
      const dot = ((last.b[0] - last.a[0]) * (s.b[0] - s.a[0]) + (last.b[1] - last.a[1]) * (s.b[1] - s.a[1])) / (l0 * l1 || 1)
      const s0 = (mazeFloorY(last.b[0], last.b[1]) - mazeFloorY(last.a[0], last.a[1])) / (l0 || 1)
      const s1 = (mazeFloorY(s.b[0], s.b[1]) - mazeFloorY(s.a[0], s.a[1])) / (l1 || 1)
      if (dot > 0.999 && Math.abs(s0 - s1) < 0.03) {
        last.b = s.b
        continue
      }
    }
    out.push({ a: s.a, b: s.b })
  }
  return out
}

/** 闸：队首闸 / 上客闸 = 两端柱（按各自真实地面下探防斜坡悬空）+ 黄色实心横杆；出口闸 = 两端柱。 */
function encGate(b: ParkBuild, g: FlowGate, st: Style, group: SolidGroup, tier: MldTier): void {
  const dx = g.b[0] - g.a[0]
  const dz = g.b[1] - g.a[1]
  const L = Math.hypot(dx, dz)
  const yc = mazeFloorY(g.x, g.z)
  const k = place(b, group, g.x, g.z, Math.atan2(dx, dz), yc).k
  for (const e of [-1, 1]) {
    const ye = e < 0 ? mazeFloorY(g.a[0], g.a[1]) : mazeFloorY(g.b[0], g.b[1])
    const base = Math.min(0, ye - yc) - (Math.abs(ye - yc) > 0.01 ? 0.15 : 0)
    k.block(st.post, 0.14, ENC_TOP + 0.15 - base, 0.14, 0, base, (e * L) / 2)
  }
  if (g.kind === 'exit') return
  k.box(GATE_BAR, 0.08, 0.08, L - 0.14, 0, 0.95, 0)
  if (tier === 'desktop') k.box(DARK, 0.03, 0.36, L * 0.5, 0, 0.6, 0)
}
