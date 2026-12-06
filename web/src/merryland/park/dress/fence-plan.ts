/**
 * IDOK-644 项目护栏（纯数据，Node 可单测）：每个项目沿 MLD_SITES 占地外扩一圈矮栏，把项目地盘圈出来。
 *
 * - 圈线：圆形占地按 r + 1.2 m 取多边形，盒形占地按 (hw, hd) + 1.2 m 取矩形（含 rot），约 2.5 m 一段；
 * - 入口 / 出口各留一个口：离入口点 / 出口点最近的圈线位置，左右各 1.4 m 内的段不画；
 * - 不挡路：段的端点或中点落在园路路面（含 0.5 m 余量）、水面 / 建筑（walkable 不过）、排队折线 1 m 内、
 *   验收机位 3 m 内 —— 整段跳过。所以一圈常是几截，这是有意的：护栏只圈「空地」，从不横穿园路和排队通道。
 * - 商店（stall）与正门售票处不圈。
 * - 有排队迷宫（queue-maze.ts）时：段离迷宫任一栏 0.9 m 内、或落进迷宫禁入区（+0.4 m）也跳过 —— 护栏不与迷宫栏打架。
 * - V2-E 跟台：段上地面离中点高差 > FENCE_GROUND_DEV（斜穿台地挡墙带 / 陡坡）整段跳过 —— 栏是平的、按中点落地，
 *   跨坡就一头悬空一头埋土（海盗船东坡 0.86 m）。
 */
import { MLD_SHOTS_ALL, MLD_SITES, localToWorld, wallBox, type MldBoxObstacle, type MldSite } from '../../contract.ts'
import { walkable } from '../../collision.ts'
import { groundHeight } from '../terrain.ts'
import type { AttractionSpec, PathQuery } from '../core/types.ts'
import type { XZ } from '../survey.ts'
import { inZone, segSegDist, type MazePlan } from './queue-maze.ts'

export const FENCE_PAD_M = 1.2
export const FENCE_STEP_M = 2.5
/** 入口 / 出口口子半宽。 */
export const FENCE_DOOR_HALF_M = 1.4
const PATH_MARGIN_M = 0.5
const QUEUE_CLEAR_M = 1.0
const SHOT_CLEAR_M = 3
const MAZE_CLEAR_M = 0.9
const MAZE_ZONE_PAD_M = 0.4
/** 段上地面（5 点）离中点的最大高差（m）。 */
export const FENCE_GROUND_DEV = 0.25

export interface FenceSeg {
  readonly a: XZ
  readonly b: XZ
}

export interface FencePlan {
  readonly id: string
  readonly land: AttractionSpec['land']
  /** 整圈（闭合，不重复首点）。 */
  readonly ring: readonly XZ[]
  /** 实际要画的段。 */
  readonly segs: readonly FenceSeg[]
  /** 入口口 / 出口口在圈线上的位置。 */
  readonly doors: readonly XZ[]
}

export function fenced(a: AttractionSpec): boolean {
  if (a.kind === 'stall' || a.land === 'gate' || !a.site) return false
  return a.site in MLD_SITES
}

/** 占地外扩一圈，约 FENCE_STEP_M 一个点。 */
export function fenceRing(site: MldSite, pad = FENCE_PAD_M): XZ[] {
  const out: XZ[] = []
  const rot = site.rot ?? 0
  if (site.r !== undefined) {
    const R = site.r + pad
    const n = Math.max(12, Math.ceil((2 * Math.PI * R) / FENCE_STEP_M))
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2
      const p = localToWorld(site.x, site.z, rot, Math.cos(t) * R, Math.sin(t) * R)
      out.push([p.x, p.z])
    }
    return out
  }
  const hw = (site.hw ?? 0) + pad
  const hd = (site.hd ?? 0) + pad
  const corners: XZ[] = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]]
  for (let c = 0; c < 4; c++) {
    const [ax, az] = corners[c]
    const [bx, bz] = corners[(c + 1) % 4]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / FENCE_STEP_M))
    for (let i = 0; i < n; i++) {
      const p = localToWorld(site.x, site.z, rot, ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n)
      out.push([p.x, p.z])
    }
  }
  return out
}

/** 点到线段距离 + 最近点。 */
function closest(p: XZ, a: XZ, b: XZ): { d: number; q: XZ } {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L2 = dx * dx + dz * dz
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0
  const q: XZ = [a[0] + dx * t, a[1] + dz * t]
  return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), q }
}

/** 圈线上离 p 最近的点。 */
export function doorOn(ring: readonly XZ[], p: XZ): XZ {
  let best = { d: Infinity, q: ring[0] }
  for (let i = 0; i < ring.length; i++) {
    const c = closest(p, ring[i], ring[(i + 1) % ring.length])
    if (c.d < best.d) best = c
  }
  return best.q
}

/** 点 p 是否压在园路路面上。 */
export function onPath(paths: PathQuery, p: XZ, margin = PATH_MARGIN_M): boolean {
  const hit = paths.nearest(p[0], p[1], 10)
  if (!hit) return false
  return hit.dist < paths.graph.edges[hit.edge].widthM / 2 + margin
}

export function planFence(a: AttractionSpec, paths: PathQuery, mazes: MazePlan | readonly MazePlan[] = []): FencePlan | null {
  if (!fenced(a)) return null
  const site = (MLD_SITES as Record<string, MldSite>)[a.site!]
  const ring = fenceRing(site)
  const doors = [doorOn(ring, a.entrance), doorOn(ring, a.exit)]
  const queue = a.queue
  // 只看附近的迷宫（迷宫矩形中心离占地中心 60 m 内）
  const near = (Array.isArray(mazes) ? mazes : [mazes as MazePlan]).filter(m => Math.hypot(m.zones[0].x - site.x, m.zones[0].z - site.z) < 60)
  const blocked = (p: XZ): boolean => {
    if (onPath(paths, p)) return true
    if (!walkable(p[0], p[1], 0.2)) return true
    for (const s of MLD_SHOTS_ALL) if (Math.hypot(s.x - p[0], s.z - p[1]) < SHOT_CLEAR_M) return true
    for (let i = 0; i + 1 < queue.length; i++) if (closest(p, queue[i], queue[i + 1]).d < QUEUE_CLEAR_M) return true
    if (queue.length === 1 && Math.hypot(queue[0][0] - p[0], queue[0][1] - p[1]) < QUEUE_CLEAR_M) return true
    return false
  }
  const segs: FenceSeg[] = []
  for (let i = 0; i < ring.length; i++) {
    const A = ring[i]
    const B = ring[(i + 1) % ring.length]
    if (doors.some(d => closest(d, A, B).d < FENCE_DOOR_HALF_M)) continue
    const M: XZ = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]
    if (blocked(A) || blocked(M) || blocked(B)) continue
    if (near.some(m => mazeClash(m, A, B))) continue
    if (groundDev(A, B) > FENCE_GROUND_DEV) continue
    segs.push({ a: A, b: B })
  }
  return { id: a.id, land: a.land, ring, segs, doors }
}

/** 段 AB 上地面离中点高差（端点、四分点取大）。 */
export function groundDev(A: XZ, B: XZ): number {
  const at = (u: number) => groundHeight(A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u)
  const m = at(0.5)
  return Math.max(...[0, 0.25, 0.75, 1].map(u => Math.abs(at(u) - m)))
}

/** 护栏段 AB 是否压到迷宫（离任一栏 < 0.9 m，或端点 / 中点落进禁入区 + 0.4 m）。 */
export function mazeClash(maze: MazePlan, A: XZ, B: XZ): boolean {
  for (const r of maze.rails) if (segSegDist(A, B, r.a, r.b) < MAZE_CLEAR_M) return true
  const M: XZ = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]
  for (const z of maze.zones) for (const p of [A, M, B]) if (inZone(z, p[0], p[1], MAZE_ZONE_PAD_M)) return true
  return false
}

/** 护栏碰撞：每段一堵 0.16 m 厚的薄墙。 */
export function fenceObstacles(plan: FencePlan): MldBoxObstacle[] {
  return plan.segs.map(s => wallBox(s.a, s.b, 0.08, `fence:${plan.id}`))
}
