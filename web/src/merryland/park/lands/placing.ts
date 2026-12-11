// @frame plan
/**
 * 片区摆件落点守卫（L0 · 纯数据 · R1b-6a 起各区共用）：片区卡里手写的摆件坐标在规划系里经 P() 非刚性映射后
 * 可能压到园路 / 建筑 / 水面，spec 生成期统一过一遍 —— 不合格的点直接剔除（确定性，单测与画法读同一份结果）。
 *
 * - pathClearance：到全园园路图各边「路面外沿」的最近距离（中线距离 − 半路宽），负值 = 在路面上；
 * - freeSpot：不落水、不进 contract 静态碰撞（建筑 / 设施占地）、离路面外沿 ≥ r + margin。
 */
import { insideObstacle, isWater, walkable, zoneAt } from '../../collision.ts'
import { MLD_SHOTS_PROBE_28, type MldObstacle } from '../../contract.ts'
import { getPathQuery } from '../core/paths.ts'
import type { XZ } from '../survey.ts'
import { queueAt, spurQueue, type QueueGroup } from './queues.ts'

/** 点到园路面外沿的最近距离（米；负值 = 压在路面上）。 */
export function pathClearance(x: number, z: number): number {
  let best = Infinity
  for (const e of getPathQuery().graph.edges) {
    const half = e.widthM / 2
    const pts = e.points
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1]
      const [bx, bz] = pts[i]
      const dx = bx - ax
      const dz = bz - az
      const L2 = dx * dx + dz * dz
      const t = L2 > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0
      const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t)) - half
      if (d < best) best = d
    }
  }
  return best
}

/** 验收机位 1–28 的相机眼位（与 player.ts 同求法：落位后退 boom·cos(pitch)）+ 落位。 */
const SHOT_CAMS = MLD_SHOTS_PROBE_28.map(s => {
  const back = s.boom * Math.cos(s.pitch)
  return { cx: s.x + Math.sin(s.yaw) * back, cz: s.z + Math.cos(s.yaw) * back, px: s.x, pz: s.z }
})

/**
 * 摆件会不会糊验收机位：离相机 < 4.5 m + r（近景虚焦），或压在相机 → 角色连线 1.2 m + r 内（相机避让胶囊镂空抖动）。
 */
export function nearShotCamera(x: number, z: number, r: number): boolean {
  for (const c of SHOT_CAMS) {
    if (Math.hypot(x - c.cx, z - c.cz) < 4.5 + r) return true
    const dx = c.px - c.cx
    const dz = c.pz - c.cz
    const L2 = dx * dx + dz * dz
    const t = L2 > 1e-9 ? Math.max(0, Math.min(1, ((x - c.cx) * dx + (z - c.cz) * dz) / L2)) : 0
    if (Math.hypot(x - (c.cx + dx * t), z - (c.cz + dz * t)) < 1.2 + r) return true
  }
  return false
}

/** 摆件可落：陆地、不进静态碰撞、离路面外沿 ≥ r + margin、不糊验收机位。 */
export function freeSpot(x: number, z: number, r: number, margin = 0.3, extra: readonly MldObstacle[] = []): boolean {
  if (isWater(x, z)) return false
  if (nearShotCamera(x, z, r)) return false
  if (!walkable(x, z, Math.max(0.05, r), extra)) return false
  return pathClearance(x, z) >= r + margin
}

/**
 * 入口支路排队栏组（queues.spurQueue）+ 落点校验：栏两端与中点、贴路栏与外栏都不落水、不进静态碰撞、不压别的园路面；
 * 先试 prefer 一侧，不行换另一侧，都不行返回 null（该设施只给入口点，不排队）。
 */
export function spurQueueFree(entrance: XZ, from: XZ, prefer: 1 | -1, rail0 = 1.8, maxLen = 11): QueueGroup | null {
  for (const side of [prefer, -prefer as 1 | -1]) {
    const g = spurQueue(entrance, from, side, rail0, maxLen)
    if (!g) return null
    let ok = true
    for (const s of [g.s0, (g.s0 + g.s1) / 2, g.s1]) {
      for (const off of [g.rails[0], g.rails[g.rails.length - 1]]) {
        const [x, z] = queueAt(g, s, off)
        if (isWater(x, z) || insideObstacle(x, z, 0.15) || pathClearance(x, z) < 0.1) ok = false
      }
    }
    if (ok) return g
  }
  return null
}

// 广场边（半宽 3 m）不排：外道中线 = 半宽 + 1.725 m 会超 lands 单测「排队折点离园路图 ≤ 4.5 m」口径。
const QUEUE_EDGE_KINDS: ReadonlySet<string> = new Set(['main', 'secondary'])

/**
 * R1b-6b：设施附近自动找排队段（不靠宿主探针回填坐标）——取离 target ≤ maxDist 的园路直段（主路 / 支路，
 * 长 ≥ 7.5 m），按「近端离 target」升序逐段试 spurQueueFree（队头在近端，栏先放朝 target 一侧、不行换另一侧；
 * 首栏离中线 = 半路宽 + 0.45，两道通道中线 ≤ 半路宽 + 1.73 m）；再剔掉糊验收机位 / 与 avoid 里已排队段重叠的。
 * 全部不行返回 null（该设施只给入口点）。确定性（图序 + 稳定排序）。
 */
export function queueNear(target: XZ, maxDist = 30, maxLen = 10, avoid: readonly XZ[] = [], zone?: string): QueueGroup | null {
  const cands: { d: number; a: XZ; b: XZ; half: number; i: number }[] = []
  let idx = 0
  for (const e of getPathQuery().graph.edges) {
    if (!QUEUE_EDGE_KINDS.has(e.kind)) continue
    const half = e.widthM / 2
    for (let i = 1; i < e.points.length; i++) {
      const a = e.points[i - 1]
      const b = e.points[i]
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 7.5) continue
      if (zone && zoneAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) !== zone) continue
      const da = Math.hypot(a[0] - target[0], a[1] - target[1])
      const db = Math.hypot(b[0] - target[0], b[1] - target[1])
      const d = Math.min(da, db)
      if (d > maxDist) continue
      cands.push(da <= db ? { d, a, b, half, i: idx++ } : { d, a: b, b: a, half, i: idx++ })
    }
  }
  cands.sort((p, q) => p.d - q.d || p.i - q.i)
  for (const c of cands) {
    const ux = c.b[0] - c.a[0]
    const uz = c.b[1] - c.a[1]
    // 左手法线 (u.z, −u.x)（= queues.queueAt side +1）
    const prefer: 1 | -1 = (target[0] - c.a[0]) * uz - (target[1] - c.a[1]) * ux >= 0 ? 1 : -1
    const g = spurQueueFree(c.a, c.b, prefer, c.half + 0.45, maxLen)
    if (!g) continue
    const outer = g.rails[g.rails.length - 1]
    const midOff = (g.rails[0] + outer) / 2
    const pts = [queueAt(g, g.s0, midOff), queueAt(g, (g.s0 + g.s1) / 2, midOff), queueAt(g, g.s1, midOff)]
    if (pts.some(p => nearShotCamera(p[0], p[1], outer - g.rails[0]))) continue
    const halfLen = (g.s1 - g.s0) / 2
    if (avoid.some(p => Math.hypot(p[0] - pts[1][0], p[1] - pts[1][1]) < halfLen + 7)) continue
    return g
  }
  return null
}

/**
 * R1b-6b：跨路门 / 图腾门落位 —— 沿园路折线 line 自弧长 fromM 到 toM 每 1 m 试一处：两根门柱在路左右 span 米处，
 * 都可走（不落水 / 不进静态碰撞 / 不贴岸）、不压别的园路面、不糊验收机位才算数。返回门心 + 朝向（局部 +z = 沿路），找不到 null。
 */
export function gatePosts(line: readonly XZ[], fromM: number, toM: number, span: number, r: number): { at: XZ; yaw: number; posts: readonly [XZ, XZ] } | null {
  let acc = 0
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]
    const [bx, bz] = line[i]
    const L = Math.hypot(bx - ax, bz - az)
    if (L < 1e-6) continue
    const ux = (bx - ax) / L
    const uz = (bz - az) / L
    for (let s = Math.max(0, Math.ceil(fromM - acc)); s <= L && acc + s <= toM; s++) {
      const at: XZ = [ax + ux * s, az + uz * s]
      const posts: [XZ, XZ] = [[at[0] + uz * span, at[1] - ux * span], [at[0] - uz * span, at[1] + ux * span]]
      // 门柱占地（半径 r）不压任何园路面（含本路；调用方取 span ≥ 本路半宽 + r − 0.3）
      const ok = posts.every(p => walkable(p[0], p[1], r) && !nearShotCamera(p[0], p[1], r) && pathClearance(p[0], p[1]) >= Math.max(0.15, r - 0.3))
      if (ok) return { at, yaw: Math.atan2(ux, uz), posts }
    }
    acc += L
  }
  return null
}

/** 吉祥物巡游线：候选弦点只留可走的（贴岸 / 陡坡点剔除，保持原序）；不足 3 点时原样返回（让单测报出来）。 */
export function walkableLoop(cands: readonly XZ[]): readonly XZ[] {
  const ok = cands.filter(p => walkable(p[0], p[1]))
  return ok.length >= 3 ? ok : cands
}

/** 排队栏组中点（queueNear 的 avoid 口径）。 */
export function queueMid(g: QueueGroup): XZ {
  return queueAt(g, (g.s0 + g.s1) / 2, (g.rails[0] + g.rails[g.rails.length - 1]) / 2)
}

/** 园路图上离 (x, z) 最近的点（只看 filter 通过的边；桥 / 栈道端头接地用）。 */
export function nearestOnPaths(x: number, z: number, filter: (kind: string, deck: string | undefined) => boolean): XZ | null {
  let best: XZ | null = null
  let bd = Infinity
  for (const e of getPathQuery().graph.edges) {
    if (!filter(e.kind, e.deck)) continue
    const pts = e.points
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1]
      const [bx, bz] = pts[i]
      const dx = bx - ax
      const dz = bz - az
      const L2 = dx * dx + dz * dz
      const t = L2 > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0
      const qx = ax + dx * t
      const qz = az + dz * t
      const d = Math.hypot(x - qx, z - qz)
      if (d < bd) {
        bd = d
        best = [qx, qz]
      }
    }
  }
  return best
}

/** 两点间线性插值（规划系园路弦上取点：园路在规划系是逐点 P() 后的直弦，中间点不能再 P()）。 */
export const lerpXZ = (a: XZ, b: XZ, t: number): XZ => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

/** 按 freeSpot 过滤（保持原序）。 */
export function keepFree<T extends { readonly at: XZ }>(items: readonly T[], radius: (t: T) => number, margin = 0.3): T[] {
  return items.filter(t => freeSpot(t.at[0], t.at[1], radius(t), margin))
}
