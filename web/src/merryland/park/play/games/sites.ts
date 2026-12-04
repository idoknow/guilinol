/**
 * IDOK-644 V1 小游戏落点（L0 · 纯数据 · 零 THREE / DOM，Node 单测）。
 *
 * 坐标是当前 PLAN 压缩系；都放在园路旁的空地上，不压设施、园路、水面（sites.test.mjs 校验）。
 * - 抢绣球：中国城民俗广场东半边，彩楼立在场子东沿、面朝广场（离广场穿行路线 ≥ 4 m，人流不擦彩楼）。
 * - 套圈：梦幻王国主路北侧，柜台面朝主路，玩家站在路肩与柜台之间。
 */
import type { LandId } from '../../core/types.ts'
import type { XiuqiuCourt } from './xiuqiu/rules.ts'

export interface XiuqiuSite {
  readonly id: 'game.xiuqiu'
  readonly name: string
  readonly land: LandId
  readonly court: XiuqiuCourt
}

export interface RingSite {
  readonly id: 'game.ringtoss'
  readonly name: string
  readonly land: LandId
  /** 柜台中线中点。 */
  readonly counter: readonly [number, number]
  /** 单位向量：从园路指向摊位里（签柱方向）。 */
  readonly n: readonly [number, number]
  readonly lanes: number
  readonly laneGap: number
  /** 站位离柜台（往园路那侧）。 */
  readonly standM: number
  /** 近 / 中 / 远签柱离柜台。 */
  readonly posts: readonly [number, number, number]
  /** 后栏离柜台。 */
  readonly depth: number
  /** 离站位线中点多近能 F 入座。 */
  readonly joinR: number
}

export const XIUQIU_SITE: XiuqiuSite = {
  id: 'game.xiuqiu',
  name: '抢绣球',
  land: 'china',
  court: { at: [204, 108], r: 6.5, rack: [210.8, 109.6] },
}

/** 主路 edge 11 在 (182.7, −62.3)，走向 (−0.96, −0.28)；摊位在路北。 */
export const RING_SITE: RingSite = {
  id: 'game.ringtoss',
  name: '套圈',
  land: 'dream',
  counter: [181.41, -57.88],
  n: [-0.28, 0.96],
  lanes: 4,
  laneGap: 1.7,
  standM: 0.9,
  posts: [1.8, 3.2, 4.6],
  depth: 5.4,
  joinR: 4.2,
}

/** 柜台走向（沿园路，n 顺时针转 90°）。 */
export const ringAlong = (s: RingSite): [number, number] => [s.n[1], -s.n[0]]

/** 第 i 道的站位与身体朝向（heading 系：atan2(dx, dz)，面朝签柱）。 */
export function ringLane(s: RingSite, i: number): { x: number; z: number; face: number } {
  const [ax, az] = ringAlong(s)
  const off = (i - (s.lanes - 1) / 2) * s.laneGap
  return {
    x: s.counter[0] + ax * off - s.n[0] * s.standM,
    z: s.counter[1] + az * off - s.n[1] * s.standM,
    face: Math.atan2(s.n[0], s.n[1]),
  }
}

/** 第 lane 道第 post 根签柱（0 近 / 1 中 / 2 远）。 */
export function ringPost(s: RingSite, lane: number, post: 0 | 1 | 2): [number, number] {
  const [ax, az] = ringAlong(s)
  const off = (lane - (s.lanes - 1) / 2) * s.laneGap
  const d = s.posts[post]
  return [s.counter[0] + ax * off + s.n[0] * d, s.counter[1] + az * off + s.n[1] * d]
}

/** 站位线中点。 */
export function ringFront(s: RingSite): [number, number] {
  return [s.counter[0] - s.n[0] * s.standM, s.counter[1] - s.n[1] * s.standM]
}

export const nearRing = (s: RingSite, x: number, z: number) => {
  const f = ringFront(s)
  return Math.hypot(x - f[0], z - f[1]) <= s.joinR
}
