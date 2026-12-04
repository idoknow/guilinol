// @frame plan
/**
 * 片区真铺装（L0 · 纯数据 · R1b-6a）：圆 / 折线带 + 地面样式键，由 style/ground.ts groundShapes 栅格化进 zone-id 图
 * （0 三角形、贴地形）。LandSpec.paving 只是声明、不进栅格 —— 要真铺必须出一份 LandPaveSet 并在 groundShapes 里登记。
 * 坐标一律规划系（片区卡里用 P() / Pline() / MLD_SITES 生成）。
 */
import type { XZ } from '../survey.ts'
import type { GroundStyleKey } from '../style/palette.ts'

export interface PaveCircle {
  readonly x: number
  readonly z: number
  readonly r: number
}

export interface PaveLine {
  readonly line: readonly XZ[]
  readonly half: number
}

export interface LandPaveSet {
  readonly style: GroundStyleKey
  /** 重叠时大者胜（园路 1 / S202 2 / 停车场 3 / 正门广场 4 / 民俗广场 5）。 */
  readonly prio: number
  readonly circles: readonly PaveCircle[]
  readonly lines: readonly PaveLine[]
}
