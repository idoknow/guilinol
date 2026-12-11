/**
 * 惊声尖叫陈设布局与彩蛋相位（纯函数，单测可直接调；绘制在 index.ts）。
 * 遮阳篷立柱 / 糖果软糖墩按碰撞表里本项目迷宫栏（`queue:dream.scream`）现算；照片取件亭与尖叫计在出口闸外、
 * 园路与围合外栏之间那条路肩上按候选点取第一个空位（不压园路、不碰栏 / 别家、不进水）。
 */
import { localToWorld, type MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'

export type XZ = readonly [number, number]

export const RIDE_ID = 'dream.scream'
export const MOD_LABEL = `mod:${RIDE_ID}`
const QLABEL = `queue:${RIDE_ID}`
/** 枢轴正下方（stationBox 盒心，压缩后坐标）。 */
export const RIG_C: XZ = [202.55, -67.92]
/** 出口闸（围合规划实测）与出口外园路点。 */
export const EXIT_GATE: XZ = [192.6, -59.79]
/** 路肩候选（围合外栏与园路之间，离出口闸由近到远；都避开梦幻巡游 / 套圈的游戏占位 ≥ 1 m，scream.test 验）。
 *  尖叫计在出口闸西侧路肩；照相取件亭在出口闸东侧、前台外栏与排队板栏夹出的路肩凹口里。 */
export const METER_AT: readonly XZ[] = [[190.75, -61.7], [190.3, -62.25], [189.8, -62.75], [191.2, -61.15]]
export const PHOTO_AT: readonly XZ[] = [[195.2, -58.9], [195.0, -59.1], [195.5, -58.7], [194.7, -58.6]]
/** 路肩若被路灯/长椅局部占用时的兜底候补（均保持在出口广场沿路肩且离小游戏占位 ≥ 1 m）。 */
const METER_EXTRA: readonly XZ[] = [[189.4, -63.3], [191.6, -60.6], [190.1, -60.9], [188.9, -62.2], [191.9, -62.1]]
const PHOTO_EXTRA: readonly XZ[] = [[196.1, -58.3], [194.2, -58.2], [196.6, -57.9], [193.6, -57.8], [195.8, -59.6]]
/**
 * 摆锤实体碰撞：双 A 字架脚 4 根、前后上客台、摆动通道安全包络（片区 place 局部系：site + ry，摆动面后退 3 m）。
 * lands/dream/rides.ts 落笔时推进 b.extra；dress/queue-maze.ts 选址前预占同一份，单测与运行时用同一障碍池。
 */
/** 操作亭在本体局部系的位置（x, z）：后台台阶西侧地面。body.ts 画、这里挡。 */
export const SCREAM_BOOTH: XZ = [-3.2, -3 - 8.8]
export function screamRigObstacles(x: number, z: number, ry: number): MldObstacle[] {
  const Z0 = -3
  const at = (lx: number, lz: number) => localToWorld(x, z, ry, lx, lz)
  const out: MldObstacle[] = []
  for (const e of [-1, 1]) {
    for (const s of [-1, 1]) {
      const f = at(s * 8.5, Z0 + e * 6.6)
      out.push({ kind: 'circle', x: f.x, z: f.z, r: 0.95, label: 'dream-scream-leg' })
    }
    const c = at(0, Z0 + e * 5.5)
    out.push({ kind: 'box', x: c.x, z: c.z, hw: 4.8, hd: 1.1, rot: ry, label: 'dream-scream-deck' })
  }
  const c = at(0, Z0)
  out.push({ kind: 'box', x: c.x, z: c.z, hw: 10.2, hd: 4.3, rot: ry, label: 'dream-scream-envelope' })
  // 操作亭：后台台阶西侧地面（12-10 从后台挪下来，离座环约 5 m，低摆时不贴脸）
  const b = at(SCREAM_BOOTH[0], SCREAM_BOOTH[1])
  out.push({ kind: 'circle', x: b.x, z: b.z, r: 1.3, label: 'dream-scream-booth' })
  return out
}
/** 摆臂低位扫掠（座环 5 m 以下的水平半径约 11.5 m）外再让 1 m：篷 / 墩不进这个圈。 */
const RIG_CLEAR_M = 12.5

export interface MazeRect {
  readonly o: XZ
  readonly u: XZ
  readonly v: XZ
  readonly depth: number
  readonly width: number
}

type Box = Extract<MldObstacle, { kind: 'box' }>
const isBox = (o: MldObstacle): o is Box => o.kind === 'box'
const dot = (a: XZ, b: XZ) => a[0] * b[0] + a[1] * b[1]

/** 碰撞表里本项目迷宫栏 → 外包矩形（u = 最长栏方向）。 */
export function deriveMazeRect(extra: readonly MldObstacle[]): MazeRect | null {
  const pts: XZ[] = []
  let u: XZ = [1, 0]
  let best = 0
  for (const o of extra) {
    if (o.label !== QLABEL || !isBox(o) || Math.abs(o.hd - 0.06) > 1e-3 || o.hw < 0.4) continue
    const r = o.rot ?? 0
    const d: XZ = [Math.cos(r), -Math.sin(r)]
    pts.push([o.x - d[0] * o.hw, o.z - d[1] * o.hw], [o.x + d[0] * o.hw, o.z + d[1] * o.hw])
    if (o.hw > best) {
      best = o.hw
      u = d
    }
  }
  if (pts.length < 6) return null
  const v: XZ = [-u[1], u[0]]
  let s0 = Infinity
  let s1 = -Infinity
  let t0 = Infinity
  let t1 = -Infinity
  for (const p of pts) {
    s0 = Math.min(s0, dot(p, u))
    s1 = Math.max(s1, dot(p, u))
    t0 = Math.min(t0, dot(p, v))
    t1 = Math.max(t1, dot(p, v))
  }
  return { o: [u[0] * s0 + v[0] * t0, u[1] * s0 + v[1] * t0], u, v, depth: s1 - s0, width: t1 - t0 }
}

export const rectAt = (m: MazeRect, s: number, t: number): XZ => [m.o[0] + m.u[0] * s + m.v[0] * t, m.o[1] + m.u[1] * s + m.v[1] * t]

export interface ScreamLayout {
  readonly maze: MazeRect | null
  /** 篷柱：长边两侧各 3 根（null = 那根没地方立）。 */
  readonly posts: readonly (XZ | null)[]
  /** 迷宫四角外的软糖墩。 */
  readonly drops: readonly XZ[]
  readonly photo: { readonly at: XZ; readonly ry: number } | null
  readonly meter: { readonly at: XZ; readonly ry: number } | null
}

/** 纯布局：extra = 碰撞表（含迷宫栏 / 围合栏），edgeDist = 园路有效路缘距离（< 0 在路面上）。 */
export function planScream(
  extra: readonly MldObstacle[],
  edgeDist: (x: number, z: number) => number,
  water: (x: number, z: number) => boolean = isWater,
): ScreamLayout {
  const maze = deriveMazeRect(extra)
  const own: MldObstacle[] = []
  const free = (p: XZ, r: number, road: number) =>
    edgeDist(p[0], p[1]) >= road && !water(p[0], p[1]) && insideObstacle(p[0], p[1], r, [...extra, ...own]) === null
  const offRig = (p: XZ) => Math.hypot(p[0] - RIG_C[0], p[1] - RIG_C[1]) >= RIG_CLEAR_M
  const posts: (XZ | null)[] = []
  const drops: XZ[] = []
  if (maze) {
    for (const s of [0, maze.depth / 2, maze.depth]) {
      for (const [t, sgn] of [[0, -1], [maze.width, 1]] as const) {
        let got: XZ | null = null
        for (const off of [0.35, 0.6, 0.9]) {
          const p = rectAt(maze, s, t + sgn * off)
          if (offRig(p) && free(p, 0.14, 0.1)) {
            got = p
            break
          }
        }
        posts.push(got)
        if (got) own.push({ kind: 'circle', x: got[0], z: got[1], r: 0.14, label: MOD_LABEL })
      }
    }
    for (const [s, t] of [[-1.1, -1.1], [maze.depth + 1.1, -1.1], [maze.depth + 1.1, maze.width + 1.1], [-1.1, maze.width + 1.1]] as const) {
      const p = rectAt(maze, s, t)
      if (!offRig(p) || !free(p, 0.45, 0.3)) continue
      drops.push(p)
      own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.45, label: MOD_LABEL })
    }
  }
  const pick = (cands: readonly XZ[], r: number, face: XZ) => {
    for (const p of cands) {
      if (!free(p, r, 0.2)) continue
      own.push({ kind: 'circle', x: p[0], z: p[1], r, label: MOD_LABEL })
      return { at: p, ry: Math.atan2(face[0] - p[0], face[1] - p[1]) }
    }
    return null
  }
  // 两件都面朝出口外的园路（主位被路边摆件占用时自动启用近邻路肩兜底，保证实机 100% 落位）
  const meter = pick([...METER_AT, ...METER_EXTRA], 0.42, [189.2, -60.2])
  const photo = pick([...PHOTO_AT, ...PHOTO_EXTRA], 0.82, [192.4, -57.2])
  return { maze, posts, drops, photo, meter }
}

// ── 彩蛋：尖叫计 ─────────────────────────────────────────────────────────────

/** 跟喊窗口：摆到满幅正向顶点（ride-phase 尖叫 cue）前后这么多秒内按 F 算「一起喊」。 */
export const SHOUT_WIN_S = 1.2
/** 自己喊的高度（没对上拍）与冲顶。 */
export const SOLO_LEVEL = 0.55
/** 尖叫 cue 时座上人喊出的高度。 */
export const RIDE_LEVEL = 0.82
/** 指针回落速度（每秒）。 */
export const FALL_PER_S = 0.35

/** 一帧的尖叫计液柱：cur 往 target 冲（快升）、target 按 FALL_PER_S 回落；返回 [cur, target]。 */
export function meterStep(cur: number, target: number, dt: number): [number, number] {
  const tgt = Math.max(0.04, target - FALL_PER_S * dt)
  const next = cur < tgt ? Math.min(tgt, cur + dt * 3.2) : Math.max(tgt, cur - FALL_PER_S * dt)
  return [next, tgt]
}
