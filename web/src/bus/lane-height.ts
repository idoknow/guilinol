/**
 * 运行期路网车道高程查询（IDOK-1105）。
 *
 * 复用当前已加载 512 m 交通分块（`roads/<cell>.json.gz`）里每条机动车道烘焙好的真实纵断面
 * （`floor` 优先，其次 `heights`），为公交四轮贴地提供与普通车流一致的高程提示：
 * - 立交桥与跨线桥（如上海路立交桥 +7.7 m、桂林北站立交等）不会被拉回桥下地面或被旧烘焙高程压进桥体；
 * - 下穿通道（如翠竹路/芦笛路下穿）保持在通道底板，不受上方桥面或地面主路干扰；
 * - 无纵断面数据的山体隧道等路段返回 `undefined`，回退 `routes-data.json` 烘焙高程。
 *
 * 零每帧内存分配，仅在 512 m 分块切换时构建一次 32 m 空间网格。
 */

import {axleHeight, type LaneSurface} from '../traffic/lane-surface.ts'

export interface LaneHeightNode {
  id: number
  x: number
  y: number
  z: number
}

export interface LaneHeightLane {
  from: number
  to: number
  offset?: number
  kind: string
  heights?: number[]
  floor?: string
}

export interface LaneHeightGraph {
  nodes: readonly LaneHeightNode[]
  lanes: readonly LaneHeightLane[]
}

export interface LaneHeightIndex {
  sample(x: number, z: number, ux: number, uz: number, fallbackY?: number): number | undefined
}

interface IndexedLane extends LaneSurface {
  ax: number
  az: number
  ay: number
  by: number
  ux: number
  uz: number
  heights?: number[]
  hasFloor: boolean
}

const CELL_SIZE = 32
const MAX_LATERAL_M = 2.8
const END_PAD_M = 0.6
const MIN_HEADING_DOT = 0.8

function cellKey(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768)
}

/** Sample lane elevation at arc distance `dist` along a lane: `floor` > `heights` > linear endpoints. */
export function sampleLaneProfileHeight(
  lane: {floor?: string; knots?: Int32Array; heights?: number[]; length: number; ay: number; by: number},
  dist: number,
): number {
  if (lane.floor) return axleHeight(lane, dist)
  const fraction = lane.length > 1e-6 ? Math.min(1, Math.max(0, dist / lane.length)) : 0
  const heights = lane.heights
  if (!heights || heights.length < 4) return lane.ay + (lane.by - lane.ay) * fraction
  let lo = 0
  let hi = heights.length / 2 - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (heights[mid * 2] <= fraction) lo = mid
    else hi = mid
  }
  const i = lo * 2
  const span = heights[i + 2] - heights[i]
  const u = span > 1e-9 ? Math.min(1, Math.max(0, (fraction - heights[i]) / span)) : 0
  return heights[i + 1] + (heights[i + 3] - heights[i + 1]) * u
}

export function createLaneHeightIndex(graph: LaneHeightGraph): LaneHeightIndex {
  const steps = laneHeightIndexSteps(graph)
  for (;;) {
    const next = steps.next()
    if (next.done) return next.value
  }
}

/** `createLaneHeightIndex` a few hundred lanes per `next()` (traffic/index.ts builds it while entering a cell); same index. */
export function* laneHeightIndexSteps(graph: LaneHeightGraph): Generator<void, LaneHeightIndex> {
  const nodes = new Map<number, LaneHeightNode>()
  for (let i = 0; i < graph.nodes.length; i++) {
    if ((i & 1023) === 1023) yield
    const n = graph.nodes[i]
    nodes.set(n.id, n)
  }

  const bins = new Map<number, IndexedLane[]>()
  for (let i = 0; i < graph.lanes.length; i++) {
    if ((i & 255) === 255) yield
    const l = graph.lanes[i]
    if (l.kind !== 'motor' && l.kind !== 'bus') continue
    const hasFloor = typeof l.floor === 'string' && l.floor.length > 0
    const hasHeights = Array.isArray(l.heights) && l.heights.length >= 4
    // Only index lanes with an explicit surveyed/drawn vertical profile; unprofiled tunnels keep baked route Y.
    if (!hasFloor && !hasHeights) continue
    const a = nodes.get(l.from)
    const b = nodes.get(l.to)
    if (!a || !b) continue
    const dx = b.x - a.x
    const dz = b.z - a.z
    const length = Math.hypot(dx, dz)
    if (length < 0.25) continue
    const ux = dx / length
    const uz = dz / length
    const off = l.offset || 0
    const ax = a.x - uz * off
    const az = a.z + ux * off
    const bx = b.x - uz * off
    const bz = b.z + ux * off
    const entry: IndexedLane = {
      ax,
      az,
      ay: a.y,
      by: b.y,
      ux,
      uz,
      length,
      floor: hasFloor ? l.floor : undefined,
      heights: hasHeights ? l.heights : undefined,
      hasFloor,
    }
    const c0 = Math.floor((Math.min(ax, bx) - MAX_LATERAL_M) / CELL_SIZE)
    const c1 = Math.floor((Math.max(ax, bx) + MAX_LATERAL_M) / CELL_SIZE)
    const r0 = Math.floor((Math.min(az, bz) - MAX_LATERAL_M) / CELL_SIZE)
    const r1 = Math.floor((Math.max(az, bz) + MAX_LATERAL_M) / CELL_SIZE)
    for (let cx = c0; cx <= c1; cx++) {
      for (let cz = r0; cz <= r1; cz++) {
        const k = cellKey(cx, cz)
        let bucket = bins.get(k)
        if (!bucket) {
          bucket = []
          bins.set(k, bucket)
        }
        bucket.push(entry)
      }
    }
  }

  return {
    sample(x: number, z: number, ux: number, uz: number, fallbackY?: number): number | undefined {
      const bucket = bins.get(cellKey(Math.floor(x / CELL_SIZE), Math.floor(z / CELL_SIZE)))
      if (!bucket) return undefined
      let bestScore = Infinity
      let bestY: number | undefined
      for (let i = 0; i < bucket.length; i++) {
        const lane = bucket[i]
        const dot = lane.ux * ux + lane.uz * uz
        if (dot < MIN_HEADING_DOT) continue
        const rx = x - lane.ax
        const rz = z - lane.az
        const along = rx * lane.ux + rz * lane.uz
        if (along < -END_PAD_M || along > lane.length + END_PAD_M) continue
        const dist = Math.max(0, Math.min(lane.length, along))
        const px = lane.ax + lane.ux * dist
        const pz = lane.az + lane.uz * dist
        const d = Math.hypot(x - px, z - pz)
        if (d > MAX_LATERAL_M) continue
        const y = sampleLaneProfileHeight(lane, dist)
        // Prefer closest lateral match; surveyed `floor` wins tiny ties over stale `heights`,
        // and fallbackY breaks ties only if two lanes sit vertically stacked on the same centerline.
        const yTie = fallbackY !== undefined ? Math.min(1, Math.abs(y - fallbackY) * 0.02) : 0
        const score = d + (lane.hasFloor ? 0 : 0.15) + yTie * 0.05
        if (score < bestScore) {
          bestScore = score
          bestY = y
        }
      }
      return bestY
    },
  }
}
