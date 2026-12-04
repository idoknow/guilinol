// @frame plan
/**
 * 正门 → 中国城 湖滨步道（R1b-6a 修 2：t15 / t20 门区与中国城之间的空草坪）—— L0 纯数据。
 *
 * 主动线 PLAN_ENTRY_ROUTE 门内广场 → 湖滨路 B4 → 翡翠湾桥南头 一段铺成整幅步道（promenade 地面样式），东侧草坪整片铺成
 * 带状小广场、西侧铺到观景绿带边；沿线花坛 / 小卖亭 / 气球摊 / 指路牌 / 三角彩旗 / 长椅 / 双头灯。
 * 落点一律过 placing.freeSpot（不压园路面 / 建筑 / 水 / 验收机位近景与镂空胶囊），彼此按半径 + 0.6 m 互斥；
 * 高件（亭 / 摊 / 旗 / 灯 / 指路牌）再让开 PLAN_VISTAS 设施视廊（±容差 + 3°）与验收机位主视轴（±5°，45 m 内）；
 * 整组离北八角阁 ≥ 7.6 m（noon_13 白柱教训：机位 → 角色连线上的近景件会被避让镂空抖动）。
 * 道具一律无字（红线 1）。画法在 gate/build.ts（place(b, 'gate')，部件按几何进柱廊簇，0 新 DC）。
 */
import { MLD_SHOTS_PROBE_ALL, type MldObstacle } from '../../../contract.ts'
import { PLAN_ENTRY_ROUTE, PLAN_VISTAS } from '../../plan/anchors.ts'
import type { XZ } from '../../survey.ts'
import { CHINA_SPEC } from '../china/spec.ts'
import type { LandPaveSet } from '../pave.ts'
import { freeSpot } from '../placing.ts'
import { GATE_SPEC } from './spec.ts'

export type PromenadeKind = 'flowerbed' | 'kiosk' | 'balloon' | 'signpost' | 'pennant' | 'bench' | 'lamp'

export interface PromenadeProp {
  readonly kind: PromenadeKind
  readonly at: XZ
  /** rotation.y（正面 = 局部 +z，朝步道）。 */
  readonly yaw: number
  /** 色序号（亭篷 / 旗 / 竖幅轮换）。 */
  readonly tone: number
}

export const PROMENADE_PROP_R: Readonly<Record<PromenadeKind, number>> = {
  flowerbed: 1.2, kiosk: 1.9, balloon: 1.25, signpost: 0.2, pennant: 0.15, bench: 1.0, lamp: 0.25,
}

const TALL: ReadonlySet<PromenadeKind> = new Set<PromenadeKind>(['kiosk', 'balloon', 'signpost', 'pennant', 'lamp'])

// ── 线形 ────────────────────────────────────────────────────────────────────────────

/** 门内广场北口 → 湖滨路 B4 弯 → 翡翠湾桥南头前 → 桥南头。 */
const C = PLAN_ENTRY_ROUTE[4]
const A = PLAN_ENTRY_ROUTE[5]
const B = PLAN_ENTRY_ROUTE[6]
const E = PLAN_ENTRY_ROUTE[7]

interface Seg {
  readonly a: XZ
  readonly u: XZ
  /** 行进方向右手侧（向北走时 = 东）。 */
  readonly n: XZ
  readonly len: number
}

function seg(a: XZ, b: XZ): Seg {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  const u: XZ = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
  return { a, u, n: [-u[1], u[0]], len }
}

const SEGS: readonly Seg[] = [seg(C, A), seg(A, B)]
const along = (g: Seg, s: number, off: number): XZ => [g.a[0] + g.u[0] * s + g.n[0] * off, g.a[1] + g.u[1] * s + g.n[1] * off]

// ── 让位 ────────────────────────────────────────────────────────────────────────────

/** 北八角阁（门楼北端）+ 2 m。 */
const PAVILION: XZ = [104.4, 234.2]
const PAVILION_KEEP = 7.6

/** 设施视廊（只看仰角 > 0 的大设施视廊；湖窗视廊已被围墙花带压低，不约束）。 */
const RIDE_VISTAS = PLAN_VISTAS.filter(v => v.minElevDeg > 0)

export function inRideVista(x: number, z: number, padDeg = 3): boolean {
  for (const v of RIDE_VISTAS) {
    const dx = x - v.from[0]
    const dz = z - v.from[1]
    const d = Math.hypot(dx, dz)
    if (d < 1 || d > 90) continue
    const brg = (Math.atan2(dx, -dz) * 180) / Math.PI
    const diff = Math.abs(((((brg - v.bearingDeg) % 360) + 540) % 360) - 180)
    if (diff < v.bearingTolDeg + padDeg) return true
  }
  return false
}

/** 验收机位主视轴：角色前方 45 m 内、±5° + 1.5 m 的楔形（player.ts：朝向 = −(sin yaw, cos yaw)）。 */
const SHOT_AXES = MLD_SHOTS_PROBE_ALL.map(s => ({ x: s.x, z: s.z, fx: -Math.sin(s.yaw), fz: -Math.cos(s.yaw) }))
const AXIS_TAN = Math.tan((5 * Math.PI) / 180)

export function onShotAxis(x: number, z: number): boolean {
  for (const a of SHOT_AXES) {
    const dx = x - a.x
    const dz = z - a.z
    const fwd = dx * a.fx + dz * a.fz
    if (fwd < 0 || fwd > 45) continue
    if (Math.abs(dx * a.fz - dz * a.fx) < 1.5 + fwd * AXIS_TAN) return true
  }
  return false
}

// ── 版式 ────────────────────────────────────────────────────────────────────────────

/** [件, 段（0 = 门内北口→B4 弯，1 = B4 弯→桥南头前）, 弧长, 侧（+1 东 / −1 西）, 排（1 = 路缘，2 = 草坪内）]。 */
type Want = readonly [PromenadeKind, 0 | 1, number, 1 | -1, 1 | 2]

const WANTS: readonly Want[] = [
  // 门内北口 → B4 弯：八角阁以北的东侧角地 + 西侧绿带
  ['lamp', 0, 16.5, 1, 1],
  ['flowerbed', 0, 19.5, 1, 1],
  ['pennant', 0, 15, -1, 1],
  ['flowerbed', 0, 19, -1, 1],
  // B4 弯 → 桥南头前：东侧草坪整条做成摊位 / 花坛带
  ['signpost', 1, 1.5, 1, 1],
  ['flowerbed', 1, 3.5, 1, 1],
  ['pennant', 1, 4.5, 1, 2],
  ['lamp', 1, 6, 1, 1],
  ['kiosk', 1, 7.5, 1, 2],
  ['bench', 1, 9.5, 1, 1],
  ['flowerbed', 1, 11, 1, 2],
  ['lamp', 1, 12.5, 1, 1],
  ['balloon', 1, 13.8, 1, 2],
  ['bench', 1, 15.5, 1, 1],
  ['pennant', 1, 17, 1, 2],
  ['flowerbed', 1, 18.5, 1, 1],
  ['kiosk', 1, 20.5, 1, 2],
  ['lamp', 1, 20, 1, 1],
  // 西侧（湖侧绿带）：旗 / 灯 / 花坛 / 长椅
  ['lamp', 1, 2, -1, 1],
  ['pennant', 1, 5, -1, 1],
  ['flowerbed', 1, 8, -1, 1],
  ['pennant', 1, 11, -1, 1],
  ['bench', 1, 14, -1, 1],
  ['lamp', 1, 17, -1, 1],
  ['pennant', 1, 20, -1, 1],
  // 补位：门内北口段东西两侧再各一组（R1b-6a 收尾，保步行带 ≥ 12 件且不贴死门区 / 中国城障碍）
  ['balloon', 0, 6, 1, 2],
  ['bench', 0, 9, 1, 1],
  ['lamp', 0, 4, -1, 1],
  ['flowerbed', 0, 10, -1, 2],
  ['signpost', 0, 12.5, 1, 1],
]

const ROW_OFFS: Readonly<Record<1 | 2, readonly number[]>> = { 1: [5.0, 5.8, 6.8, 7.8], 2: [9.5, 11, 12.5, 14] }
const S_JITTER = [0, 1.2, -1.2, 2.4, -2.4] as const

function settle(): { props: PromenadeProp[]; obstacles: MldObstacle[] } {
  const taken: MldObstacle[] = [...GATE_SPEC.obstacles, ...CHINA_SPEC.obstacles]
  const props: PromenadeProp[] = []
  const obstacles: MldObstacle[] = []
  const tones: Partial<Record<PromenadeKind, number>> = {}
  for (const [kind, si, s, side, row] of WANTS) {
    const g = SEGS[si]
    const r = PROMENADE_PROP_R[kind]
    const tall = TALL.has(kind)
    let hit: XZ | null = null
    search: for (const off of ROW_OFFS[row]) {
      for (const ds of S_JITTER) {
        const ss = s + ds
        if (ss < 0.5 || ss > g.len - 0.5) continue
        const [x, z] = along(g, ss, off * side)
        if (Math.hypot(x - PAVILION[0], z - PAVILION[1]) < PAVILION_KEEP + r) continue
        if (tall && (inRideVista(x, z) || onShotAxis(x, z))) continue
        if (!freeSpot(x, z, r, 0.4, taken)) continue
        hit = [x, z]
        break search
      }
    }
    if (!hit) continue
    const tone = tones[kind] ?? 0
    tones[kind] = tone + 1
    // 正面朝步道：−n·side
    props.push({ kind, at: hit, yaw: Math.atan2(-g.n[0] * side, -g.n[1] * side), tone })
    obstacles.push({ kind: 'circle', x: hit[0], z: hit[1], r, label: `promenade-${kind}` })
    taken.push({ kind: 'circle', x: hit[0], z: hit[1], r: r + 0.6, label: 'promenade-spacing' })
  }
  return { props, obstacles }
}

const SETTLED = settle()

export const PROMENADE_LAYOUT: { readonly props: readonly PromenadeProp[] } = { props: SETTLED.props }

/** 摆件碰撞（gate/build.ts 推进 b.extra：人群 / 树 / dress 都绕开）。 */
export const PROMENADE_OBSTACLES: readonly MldObstacle[] = SETTLED.obstacles

// ── 铺装 ────────────────────────────────────────────────────────────────────────────

const [segCA, segAB] = SEGS

/**
 * 步道铺装（prio 2：压普通园路带，让正门广场 4 / 民俗广场 5）：主动线整幅半宽 3.6 m + 东侧草坪带状广场（离路心 8 m、半宽 4.6）+
 * 西侧绿带（离路心 −6.5、半宽 3）+ 两个弯口小广场；岸线由 rasterGround 统一内缩（不铺进水）。
 */
export const PROMENADE_PAVE: readonly LandPaveSet[] = [
  {
    style: 'promenade',
    prio: 2,
    circles: [
      { x: A[0], z: A[1], r: 6 },
      { x: B[0], z: B[1], r: 5.5 },
    ],
    lines: [
      { line: [C, A, B, E], half: 3.6 },
      { line: [along(segCA, 16, 7.5), along(segAB, 0, 8), along(segAB, segAB.len - 0.5, 7.5)], half: 4.6 },
      { line: [along(segAB, 0.5, -6.5), along(segAB, segAB.len - 1, -6.5)], half: 3 },
    ],
  },
]

/** 铺装带不种树（build 推进 b.clear）：沿东侧广场带每 4 m 一个清空圆。 */
export const PROMENADE_CLEAR: readonly { readonly x: number; readonly z: number; readonly r: number }[] = (() => {
  const out: { x: number; z: number; r: number }[] = []
  for (let s = 0; s <= segAB.len; s += 4) {
    const [x, z] = along(segAB, s, 8)
    out.push({ x, z, r: 5 })
  }
  return out
})()
