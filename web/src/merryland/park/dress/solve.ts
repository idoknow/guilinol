// @frame survey
/**
 * 路边带求解（L0 · 纯数据、确定性、无 three / DOM 依赖，可单测）。
 *
 * R3：覆盖正门 A / 欢乐中国城两区**全部**园路边（edge.land ∈ DRESS_LANDS），沿 core/paths 园路图按侧 / 间距 / 抖动 / 外偏
 * 求出 灯柱 · 旗 · 花坛 · 长椅 · 垃圾桶 · 气球摊（主路每 100 m ≥ 12 件，单测 lands-r3）。
 * R2b 的不锈钢栏杆 / 不锈钢排队栏已撤：正门广场乱向细管栏是宿主 R2b 反馈 #2 的根因；排队改由 lands/gate/build.ts
 * 按闸机通道成组画主题排队栏（朱红柱金帽翠绿扶手），中国城设施排队栏由 lands/china/build.ts 画。
 * 每件都校验：不落水、不上桥面、不压路（距最近园路中心线 ≥ 半宽 + 件半径）、不进静态 / 附加障碍 / 保留区、件间净距达标；
 * 高件（灯 / 旗 / 气球摊）避开验收机位 1（南落客广场 → A 票口）视线走廊，不挡门楼匾。
 */
import { MLD_PARK, MLD_SHOTS_ALL, MLD_SHOTS_LANDS, MLD_SHOTS_LANDS_6B, MLD_SHOTS_SAMPLE, returnDoorPoint, type MldObstacle } from '../../contract.ts'
import { deckAt, insideObstacle, isWater } from '../../collision.ts'
import { getPathQuery } from '../core/paths.ts'
import type { DressingItem, DressingKind, DressingRule, LandId, PathEdge, PathQuery } from '../core/types.ts'
import { inGateSight } from '../lands/gate/spec.ts'
import { P, PLAN } from '../plan.ts'
import { insideRing } from '../survey.ts'

export interface DressAnchor {
  readonly id: string
  readonly land: LandId
  readonly x: number
  readonly z: number
  readonly r: number
}

/** R2b 首批锚点（保留导出：R3 起覆盖改按片区全部园路，锚点只用于气球摊落位）。 */
export const DRESS_RADIUS_M = 30

const G = MLD_PARK.gate
const CG = MLD_PARK.chinaGate

export const DRESS_ANCHORS: readonly DressAnchor[] = [
  { id: 'arrival', land: 'gate', x: MLD_PARK.arrival.x, z: MLD_PARK.arrival.z, r: DRESS_RADIUS_M },
  { id: 'gateA', land: 'gate', x: G.x + 18, z: G.z, r: DRESS_RADIUS_M },
  { id: 'chinaGate', land: 'china', x: CG.x - 12, z: CG.z, r: DRESS_RADIUS_M },
]

/** R3 路边带覆盖的片区（R4 逐区追加）。 */
export const DRESS_LANDS: readonly LandId[] = ['gate', 'china']

/**
 * 下车点天际线视锥（R1b-5 宿主问题 8：旧 AABB 仍朝 R3 机位 1 (152, 254.7) 西望，落客点已移到 (136, 266)）：
 * 眼位 = 落客点，方位 318°–4°（机位 1 方位 322° 起，含蹦极 347° / 高空飞翔 356°）、50 m 内。灯 / 旗 / 气球摊不进。
 * 门头招牌视锥另由 inGateSight 管。
 */
const SKY = { x: MLD_PARK.arrival.x, z: MLD_PARK.arrival.z, from: 318, to: 4, r: 50 } as const
function inSkyline(x: number, z: number, r = 0): boolean {
  const dx = x - SKY.x
  const dz = z - SKY.z
  const d = Math.hypot(dx, dz)
  if (d < 1 || d > SKY.r) return false
  const brg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360
  // R1b-5b：按件的角半宽外扩（半径 + 1.5 m 伞 / 气球悬出）—— 旧版只测中心，4° 边上的气球摊整把伞挡住高空飞翔（356°）
  const pad = (Math.asin(Math.min(1, (r + 1.5) / d)) * 180) / Math.PI
  return brg >= SKY.from - pad || brg <= SKY.to + pad
}
/** 返程车门 / 下车点 / 站牌前的站立空地。 */
const KEEP_OUT: readonly { readonly x: number; readonly z: number; readonly r: number }[] = [
  { ...returnDoorPoint(), r: 4.5 },
  { x: MLD_PARK.arrival.x, z: MLD_PARK.arrival.z, r: 3.5 },
  // 吉祥物假山台合影位（台前 6 m 留空给游客拍照）
  { x: MLD_PARK.mascotRock.x + 6, z: MLD_PARK.mascotRock.z, r: 4 },
]

const keepBox = (cx: number, cz: number, hx: number, hz: number) => {
  const [x, z] = P(cx, cz)
  return { x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz }
}

/**
 * 片区 build 自画主题件的保留区（世界 AABB）：A 票口前排队区 + 门内广场导览区、中国城城门洞前、民俗广场圆心。
 * 求解器不在这些框里落任何件，避免与成组排队栏 / 导览图牌 / 广场伞阵打架。
 */
export const DRESS_KEEP_BOXES: readonly { readonly x0: number; readonly x1: number; readonly z0: number; readonly z1: number }[] = [
  { x0: G.x - 1, x1: G.x + 14.5, z0: G.z - 11.5, z1: G.z + 11.5 },
  keepBox(83, 254.5, 9, 7.5),
  { x0: CG.x - 9, x1: CG.x + 1, z0: CG.z - 6, z1: CG.z + 6 },
  keepBox(215, 80, 19, 19),
]

export const DRESS_RULES: readonly DressingRule[] = [
  { kind: 'lamp', side: 'alternate', spacingM: 13, jitterM: 1.2, offsetM: 0.7, edgeKinds: ['main', 'secondary', 'plaza'], clearM: 2.6, nearOnly: false, priority: 1, solid: true },
  { kind: 'flag', side: 'both', spacingM: 8.5, jitterM: 0.5, offsetM: 0.45, edgeKinds: ['main', 'plaza'], minWidthM: 4, clearM: 2.2, nearOnly: true, priority: 2, solid: true },
  { kind: 'flowerbed', side: 'alternate', spacingM: 10, jitterM: 1.6, offsetM: 1.5, edgeKinds: ['main', 'secondary', 'plaza'], clearM: 3.4, nearOnly: true, priority: 3, solid: true },
  { kind: 'bench', side: 'alternate', spacingM: 21, jitterM: 1.5, offsetM: 0.55, edgeKinds: ['main', 'secondary', 'plaza'], clearM: 2.4, nearOnly: true, priority: 4, solid: true },
  { kind: 'bin', side: 'alternate', spacingM: 27, jitterM: 2, offsetM: 0.4, edgeKinds: ['main', 'secondary', 'plaza'], clearM: 1.4, nearOnly: true, priority: 5, solid: true },
]

/** 件半径（落位净空 / 碰撞）。栏杆为沿路段长。 */
export const DRESS_RADIUS: Readonly<Partial<Record<DressingKind, number>>> = {
  lamp: 0.22,
  flag: 0.16,
  flowerbed: 1.15,
  bench: 0.9,
  bin: 0.32,
  railing: 0.08,
  'balloon-stall': 1.35,
}
export const RAILING_LEN_M = 3.6

const TALL = new Set<DressingKind>(['lamp', 'flag', 'balloon-stall'])

/** 验收机位相机眼位 + 朝向（落点 + 吊臂后退）。R1b-5b：入园 30 秒样板 7 格（机位 10–16）一并让出近场。 */
const SHOT_EYES = [...MLD_SHOTS_ALL, ...MLD_SHOTS_SAMPLE, ...MLD_SHOTS_LANDS, ...MLD_SHOTS_LANDS_6B].map(s => {
  const back = s.boom * Math.cos(s.pitch)
  const fx = -Math.sin(s.yaw)
  const fz = -Math.cos(s.yaw)
  return { x: s.x - fx * back, z: s.z - fz * back, fx, fz }
})

/** 机位近场（R3b）：相机前 7 m 内、水平半视角 ≈ 47° 的画框里不落任何件（防灯杆 / 旗杆 / 花坛贴脸）。 */
function inShotNearField(x: number, z: number, r: number): boolean {
  for (const e of SHOT_EYES) {
    const vx = x - e.x
    const vz = z - e.z
    const along = vx * e.fx + vz * e.fz
    if (along < -0.5 || along > 7) continue
    if (Math.abs(vx * e.fz - vz * e.fx) < 0.8 + r + Math.max(0, along) * 1.07) return true
  }
  return false
}
const OLD_LAMP_GAP_M = 7

const VARIANT: Readonly<Record<string, Partial<Record<DressingKind, string>>>> = {
  gate: { lamp: 'candy', flag: 'pennant', flowerbed: 'round', bench: 'wood', bin: 'gate', railing: 'marble', 'balloon-stall': 'cart' },
  china: { lamp: 'palace', flag: 'banner', flowerbed: 'planter', bench: 'stone', bin: 'china', railing: 'marble', 'balloon-stall': 'cart' },
}
const variantOf = (land: LandId, kind: DressingKind) => VARIANT[land]?.[kind] ?? VARIANT.gate[kind] ?? 'default'

/** mulberry32（与 build.seeded 同算法，独立种子：不扰动旧构建共享 rng 的取数序列）。 */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Sample {
  readonly x: number
  readonly z: number
  readonly dx: number
  readonly dz: number
  readonly s: number
}

export function edgeLength(e: PathEdge): number {
  let L = 0
  for (let i = 1; i < e.points.length; i++) L += Math.hypot(e.points[i][0] - e.points[i - 1][0], e.points[i][1] - e.points[i - 1][1])
  return L
}

function sampleAt(e: PathEdge, s: number): Sample | null {
  let acc = 0
  for (let i = 1; i < e.points.length; i++) {
    const [ax, az] = e.points[i - 1]
    const [bx, bz] = e.points[i]
    const seg = Math.hypot(bx - ax, bz - az)
    if (seg < 1e-6) continue
    if (acc + seg >= s) {
      const t = (s - acc) / seg
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / seg, dz: (bz - az) / seg, s }
    }
    acc += seg
  }
  return null
}

/** 该园路边是否归 R3 覆盖片区。 */
export function dressEdge(e: PathEdge): boolean {
  return DRESS_LANDS.includes(e.land) && e.kind !== 'bridge' && e.kind !== 'ferry' && e.kind !== 'stairs'
}

interface Placed {
  readonly x: number
  readonly z: number
  readonly clear: number
}

export interface DressSolveInput {
  /** 已有附加碰撞（片区 b.extra）；求解只读。 */
  readonly extra?: readonly MldObstacle[]
  readonly query?: PathQuery
  readonly seed?: number
}

/** 求解 R3 路边带（纯函数：同输入同输出）。 */
export function solveDressing(input: DressSolveInput = {}): DressingItem[] {
  const q = input.query ?? getPathQuery()
  const extra = input.extra ?? []
  const rnd = rng(input.seed ?? 0x6d1d0644)
  const edges = q.graph.edges
  const out: DressingItem[] = []
  const placed: Placed[] = []
  // 旧园路灯（landscape.buildLamps）已在 extra 里：新灯与之拉开，避免同一段路灯柱成对。
  const oldLamps = extra.filter(o => o.kind === 'circle' && o.label === 'lamp')

  const offRoad = (x: number, z: number, r: number): boolean => {
    const hit = q.nearest(x, z, 12)
    if (!hit) return true
    return hit.dist >= edges[hit.edge].widthM / 2 + r + 0.1
  }
  const kept = (x: number, z: number, r: number): boolean => {
    for (const k of KEEP_OUT) if (Math.hypot(x - k.x, z - k.z) < k.r + r) return true
    for (const b of DRESS_KEEP_BOXES) if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return true
    return false
  }
  const free = (x: number, z: number, r: number, clear: number, tall: boolean): boolean => {
    if (inShotNearField(x, z, r)) return false
    if (tall && inSkyline(x, z, r)) return false
    // B0 视线走廊（落客点 / 机位 1 → 门头招牌视锥）：灯 / 旗 / 气球摊不进
    if (tall && inGateSight(x, z, 1.2)) return false
    if (kept(x, z, r)) return false
    for (const p of placed) if (Math.hypot(x - p.x, z - p.z) < (p.clear + clear) / 2) return false
    if (isWater(x, z) || deckAt(x, z)) return false
    // 停车场沥青面内不放花坛 / 长椅 / 垃圾桶（只留路灯 / 旗沿外缘）
    if (!tall && insideRing(PLAN.parkingLot, x, z)) return false
    if (insideObstacle(x, z, r + 0.3, extra)) return false
    return offRoad(x, z, r)
  }
  const push = (item: DressingItem, clear: number) => {
    out.push(item)
    placed.push({ x: item.x, z: item.z, clear })
  }

  // 1) 规则件：按优先级沿边布点（边序 = 图序，确定性）。
  const rules = [...DRESS_RULES].sort((a, b) => a.priority - b.priority)
  const cand = edges.filter(dressEdge)
  for (const rule of rules) {
    const r = DRESS_RADIUS[rule.kind] ?? 0.3
    const tall = TALL.has(rule.kind)
    for (const e of cand) {
      if (!rule.edgeKinds.includes(e.kind)) continue
      if (rule.minWidthM !== undefined && e.widthM < rule.minWidthM) continue
      const L = edgeLength(e)
      // 路口喇叭口留空：两端各 3 m 不放。
      const s0 = 3
      const s1 = L - 3
      if (s1 <= s0) continue
      let n = 0
      for (let s = s0 + rule.spacingM * 0.5; s <= s1; s += rule.spacingM, n++) {
        const js = Math.min(s1, Math.max(s0, s + (rnd() - 0.5) * 2 * rule.jitterM))
        const p = sampleAt(e, js)
        if (!p) continue
        const sides = rule.side === 'both' ? [-1, 1] : rule.side === 'left' ? [-1] : rule.side === 'right' ? [1] : [n % 2 === 0 ? -1 : 1]
        for (const sd of sides) {
          // 左法线 (−dz, dx)
          const off = e.widthM / 2 + rule.offsetM + r
          const x = p.x - p.dz * off * sd
          const z = p.z + p.dx * off * sd
          if (rule.kind === 'lamp' && oldLamps.some(o => Math.hypot(x - o.x, z - o.z) < OLD_LAMP_GAP_M)) continue
          if (!free(x, z, r, rule.clearM, tall)) continue
          // 长椅座面沿路（局部 +x 沿路、背朝路外）；其余件局部 +z 朝路。
          const yaw = Math.atan2(p.x - x, p.z - z)
          push({ kind: rule.kind, variant: variantOf(e.land, rule.kind), land: e.land, edge: e.id, x, z, yaw }, rule.clearM)
        }
      }
    }
  }

  // 2) 气球摊：下车点往票口方向 ~10 m 的路边、门内广场、中国城城门前各一，取第一个合法位（按到目标点距离排序，确定性）。
  const arrival = MLD_PARK.arrival
  const [innerPlazaX, innerPlazaZ] = P(92, 246)
  const stallTargets: readonly [number, number, LandId][] = [
    [arrival.x - 10, arrival.z - 5, 'gate'],
    [innerPlazaX, innerPlazaZ, 'gate'],
    [CG.x - 14, CG.z + 9, 'china'],
  ]
  const rStall = DRESS_RADIUS['balloon-stall'] ?? 1.35
  for (const [tx, tz, land] of stallTargets) {
    const spots: { x: number; z: number; e: number; yaw: number; d: number }[] = []
    for (const e of cand) {
      const L = edgeLength(e)
      for (let s = 2; s <= L - 2; s += 2) {
        const p = sampleAt(e, s)
        if (!p) continue
        for (const sd of [-1, 1]) {
          const off = e.widthM / 2 + 0.6 + rStall
          const x = p.x - p.dz * off * sd
          const z = p.z + p.dx * off * sd
          const d = Math.hypot(x - tx, z - tz)
          if (d > 14) continue
          spots.push({ x, z, e: e.id, yaw: Math.atan2(p.x - x, p.z - z), d })
        }
      }
    }
    spots.sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z)
    for (const sp of spots) {
      if (!free(sp.x, sp.z, rStall, 4.5, true)) continue
      push({ kind: 'balloon-stall', variant: variantOf(land, 'balloon-stall'), land, edge: sp.e, x: sp.x, z: sp.z, yaw: sp.yaw }, 4.5)
      break
    }
  }

  return out
}

/** 求解结果的碰撞体（灯 / 旗 / 花坛 / 长椅 / 垃圾桶 / 气球摊 = 圆；栏杆 = 薄盒）。 */
export function dressingObstacles(items: readonly DressingItem[]): MldObstacle[] {
  const out: MldObstacle[] = []
  for (const it of items) {
    if (it.kind === 'railing') {
      // 局部 +z 沿栏走向：世界方向 (sin yaw, cos yaw)；box.rot 与 wallBox 同约定 atan2(−dz, dx)。
      const dx = Math.sin(it.yaw)
      const dz = Math.cos(it.yaw)
      out.push({ kind: 'box', x: it.x, z: it.z, hw: RAILING_LEN_M / 2, hd: 0.07, rot: Math.atan2(-dz, dx), label: `dress-${it.kind}` })
      continue
    }
    const r = DRESS_RADIUS[it.kind]
    if (r === undefined) continue
    out.push({ kind: 'circle', x: it.x, z: it.z, r, label: `dress-${it.kind}` })
  }
  return out
}
