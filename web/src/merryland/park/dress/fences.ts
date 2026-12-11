/**
 * IDOK-644 项目护栏画法：fence-plan.ts 给段，这里按片区排队栏配色画「立柱 + 上扶手 + 下横档」矮栏，
 * 进该片区 solid 桶（随簇流式，零新增 DC），同时把薄墙碰撞推进 b.extra（玩家不穿栏）。
 *
 * 移动档不画也不加碰撞：移动档验收机位三角已贴 160k 红线（宁可少栏，也不让看不见的墙挡人）。
 */
import { getPathQuery } from '../core/paths.ts'
import type { LandSpec, MldTier } from '../core/types.ts'
import { place, type ParkBuild, type SolidGroup } from '../kits/legacy.ts'
import { QUEUE_STYLE, type QueueTheme } from '../kits/props.ts'
import { fenceObstacles, planFence, type FencePlan } from './fence-plan.ts'
import type { MazePlan } from './queue-maze.ts'

export interface FenceResult {
  readonly plans: readonly FencePlan[]
  readonly segments: number
}

/**
 * mazes：排队迷宫（有则护栏避开迷宫栏 / 禁入区；specs 应已换上迷宫队列 withMazeQueues）。
 * enclosed：已有 V1 乘坐流程围合的项目（围合栏取代这圈护栏，不重复画）。
 */
export function buildFences(
  b: ParkBuild,
  specs: readonly LandSpec[],
  tier: MldTier,
  mazes?: ReadonlyMap<string, MazePlan>,
  enclosed?: ReadonlySet<string>,
): FenceResult {
  if (tier !== 'desktop') return { plans: [], segments: 0 }
  const paths = getPathQuery()
  const plans: FencePlan[] = []
  const mazeList = mazes ? [...mazes.values()] : []
  let segments = 0
  for (const land of specs) {
    for (const a of land.attractions) {
      if (enclosed?.has(a.id)) continue
      const plan = planFence(a, paths, mazeList)
      if (!plan || !plan.segs.length) continue
      plans.push(plan)
      const st = QUEUE_STYLE[a.land as QueueTheme]
      const group = a.land as SolidGroup
      plan.segs.forEach((s, i) => {
        const dx = s.b[0] - s.a[0]
        const dz = s.b[1] - s.a[1]
        const L = Math.hypot(dx, dz)
        const p = place(b, group, (s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2, Math.atan2(dx, dz))
        const k = p.k
        k.block(st.post, 0.12, 1.05, 0.12, 0, 0, -L / 2)
        // 一截的末段补收尾立柱（下一段被跳过或是另一截的开头）
        const next = plan.segs[i + 1]
        if (!next || next.a !== s.b) k.block(st.post, 0.12, 1.05, 0.12, 0, 0, L / 2)
        k.box(st.rail, 0.08, 0.08, L, 0, 0.98, 0)
        k.box(st.panel, 0.05, 0.12, L, 0, 0.48, 0)
      })
      b.extra.push(...fenceObstacles(plan))
      segments += plan.segs.length
    }
  }
  return { plans, segments }
}
