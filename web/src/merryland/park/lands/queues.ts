/**
 * 主题排队栏组（L0 · 纯数据 · R4 各区共用）：一组 = 贴一条园路直段、在路的一侧并排 N 道 S 形回折的排队通道。
 *
 * 同一份 QueueGroup 派生三样东西，口径永远一致：
 * - `queueLanesArgs` → kits/props.queueLanes 的画法参数（Place 原点 / 朝向 / 栏位）；
 * - `queueRailObstacles` → 栏杆碰撞（spec.obstacles，玩家与路边带求解都避开）；
 * - `queueSnake` → 人群模拟排队折线（AttractionSpec.queue，队头在前；所有折点离园路中线 ≤ 4 m —— lands-r3 单测）。
 *
 * 坐标：u = 沿路单位向量，left = (u.z, −u.x)（面朝 u 的左手侧）；side = +1 栏在左、−1 栏在右；
 * rails = 各条栏离路中线的距离（升序）；s0..s1 = 栏沿路的起止弧长（自 origin 起）；内栏回折口在 gapAt 一端。
 */
import { wallBox, type MldBoxObstacle } from '../../contract.ts'
import type { XZ } from '../survey.ts'

export interface QueueGroup {
  readonly origin: XZ
  readonly u: XZ
  readonly side: 1 | -1
  readonly rails: readonly number[]
  readonly s0: number
  readonly s1: number
  /** 内栏回折口所在端。 */
  readonly gapAt: 's0' | 's1'
  readonly gapM: number
}

/** 由路段两端点给出单位向量。 */
export function unitOf(a: XZ, b: XZ): XZ {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1])
  return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]
}

/** 组内坐标（沿路 s、离中线 off，off 正值朝栏一侧）→ 世界。 */
export function queueAt(g: QueueGroup, s: number, off: number): XZ {
  const nx = g.side * g.u[1]
  const nz = -g.side * g.u[0]
  return [g.origin[0] + g.u[0] * s + nx * off, g.origin[1] + g.u[1] * s + nz * off]
}

/** 第 i 道（0 = 贴路那道）中线离路距离。 */
export function laneOffset(g: QueueGroup, i: number): number {
  return (g.rails[i] + g.rails[i + 1]) / 2
}

/** S 形排队折线：队头在第 0 道 sHead，沿第 0 道走到回折处 sTurn，跨到第 1 道，退回 sTail（队尾）。 */
export function queueSnake(g: QueueGroup, sHead: number, sTurn: number, sTail: number): XZ[] {
  const c0 = laneOffset(g, 0)
  if (g.rails.length < 3) return [queueAt(g, sHead, c0), queueAt(g, sTail, c0)]
  const c1 = laneOffset(g, 1)
  return [queueAt(g, sHead, c0), queueAt(g, sTurn, c0), queueAt(g, sTurn, c1), queueAt(g, sTail, c1)]
}

export interface QueueLanesArgs {
  readonly x: number
  readonly z: number
  /** Place rotation.y（局部 +z = 栏走向）。 */
  readonly yaw: number
  readonly x0: number
  readonly dirX: 1 | -1
  readonly lanes: number
  readonly pitch: number
  readonly z0: number
  readonly z1: number
}

/** props.queueLanes 在 z1 端留回折口：gapAt = s0 时把局部 z 反向（z = s0 + s1 − s）。栏距取 rails 首两条之差。 */
export function queueLanesArgs(g: QueueGroup): QueueLanesArgs {
  const flip = g.gapAt === 's0'
  const wx = flip ? -g.u[0] : g.u[0]
  const wz = flip ? -g.u[1] : g.u[1]
  const L = g.s0 + g.s1
  const ox = flip ? g.origin[0] + g.u[0] * L : g.origin[0]
  const oz = flip ? g.origin[1] + g.u[1] * L : g.origin[1]
  // 局部 +x = (w.z, −w.x)；栏一侧法线 N = side · (u.z, −u.x)
  const sign = (wz * g.side * g.u[1] + -wx * -g.side * g.u[0]) >= 0 ? 1 : -1
  return {
    x: ox, z: oz, yaw: Math.atan2(wx, wz),
    x0: sign * g.rails[0], dirX: sign as 1 | -1,
    lanes: g.rails.length - 1, pitch: g.rails[1] - g.rails[0],
    z0: g.s0, z1: g.s1,
  }
}

/**
 * R1b-6a：沿设施入口支路（entrance = 支路入口端、from = 支路另一端）一侧排栏。规划系支路长度随 P() 映射浮动，
 * 栏组起止按实际支路长度取：队头离入口 ≥ 0.8 m、队尾离接主路端 ≥ 3.2 m（栏不横进主路面）；支路太短（< 3 m 可排）返回 null。
 * 栏离支路中线 rail0 起每 0.85 m 一道 —— 两道排队通道中线 ≤ rail0 + 1.275 m（≤ 4 m 单测口径）。
 */
export function spurQueue(entrance: XZ, from: XZ, side: 1 | -1, rail0 = 1.8, maxLen = 11): QueueGroup | null {
  const L = Math.hypot(from[0] - entrance[0], from[1] - entrance[1])
  const s0 = Math.max(0.8, Math.min(2, L * 0.1))
  const s1 = Math.min(L - 3.2, s0 + maxLen)
  if (!(s1 - s0 >= 3)) return null
  const rails = s1 - s0 >= 5 ? [rail0, rail0 + 0.85, rail0 + 1.7] : [rail0, rail0 + 0.85]
  return { origin: entrance, u: unitOf(entrance, from), side, rails, s0, s1, gapAt: 's1', gapM: 1.2 }
}

/** spurQueue 的排队折线：队头靠入口，第 0 道走到回折口（s1 端），跨第 1 道退回。 */
export function spurSnake(g: QueueGroup): XZ[] {
  if (g.rails.length < 3) return queueSnake(g, g.s0 + 0.4, g.s1 - 0.4, g.s1 - 0.4)
  return queueSnake(g, g.s0 + 0.4, g.s1 - 0.6, g.s0 + 0.6)
}

/** 栏杆碰撞（与 props.queueLanes 同形：外侧两条全长，内栏奇数条在 gapAt 端缩 gapM）。 */
export function queueRailObstacles(g: QueueGroup, label: string): MldBoxObstacle[] {
  const out: MldBoxObstacle[] = []
  const last = g.rails.length - 1
  g.rails.forEach((off, i) => {
    let a = g.s0
    let b = g.s1
    if (i !== 0 && i !== last) {
      if (i % 2 === 1) {
        if (g.gapAt === 's1') b -= g.gapM
        else a += g.gapM
      } else if (g.gapAt === 's1') a += g.gapM
      else b -= g.gapM
    }
    out.push(wallBox(queueAt(g, a, off), queueAt(g, b, off), 0.08, label))
  })
  return out
}
