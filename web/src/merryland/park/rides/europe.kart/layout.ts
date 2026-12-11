/**
 * D式漂移陈设与彩蛋的纯布局（单测直接调，不碰 three 场景）：
 * - 从碰撞表读迷宫栏（`queue:europe.kart`）/ 牌坊柱 / 框架出口闸（`flow:europe.kart`），迷宫规划变了跟着走；
 * - 轮胎旗杆：迷宫最外两条长栏外侧 0.5 m，一摞轮胎（红白间色）+ 旗杆挂黑白格旗，沿栏每 ~5 m 一处（不压园路 / 水面 / 别的碰撞）；
 * - 照片取件亭：出口闸外园路边（V2 钩子位，现在只是占位小亭，挂 group.userData.exitHook）；
 * - 彩蛋「起跑灯试反应」：出口闸外另一侧一根五连起跑灯柱，F 起灯，灯灭瞬间再按 = 反应成绩，灯灭前抢按 = 抢跑。
 */
import { MLD_SITES, type MldObstacle } from '../../../contract.ts'

export type XZ = readonly [number, number]

export const RIDE_ID = 'europe.kart'
export const MOD_LABEL = `mod:${RIDE_ID}`
const QUEUE_LABEL = `queue:${RIDE_ID}`
const FLOW_LABEL = `flow:${RIDE_ID}`
const PILLAR_HALF = 0.25

export const KART_C: XZ = [MLD_SITES.kart.x, MLD_SITES.kart.z]

const dot = (a: XZ, b: XZ) => a[0] * b[0] + a[1] * b[1]
/** rotation.y = r 的盒子局部 +x 轴在世界 xz 的方向。 */
const axisOf = (r: number): XZ => [Math.cos(r), -Math.sin(r)]
export const faceTo = (x: number, z: number, tx: number, tz: number): number => Math.atan2(tx - x, tz - z)

export interface Spot {
  readonly x: number
  readonly z: number
  readonly ry: number
}

export interface PlaceCtx {
  /** 离园路路缘距离（路面内为负）。 */
  edgeDist(x: number, z: number): number
  blocked(x: number, z: number, r: number): boolean
  water(x: number, z: number): boolean
}

interface Rail {
  readonly c: XZ
  readonly d: XZ
  readonly hw: number
}

/** 迷宫长栏（hd 0.06、半长 ≥ 2 m 的 queue 栏）。 */
export function mazeRails(extra: readonly MldObstacle[]): Rail[] {
  const out: Rail[] = []
  for (const o of extra) {
    if (o.label !== QUEUE_LABEL || o.kind !== 'box') continue
    if (Math.abs(o.hd - 0.06) > 1e-3 || o.hw < 2) continue
    out.push({ c: [o.x, o.z], d: axisOf(o.rot ?? 0), hw: o.hw })
  }
  return out
}

export interface Arch {
  readonly x: number
  readonly z: number
  readonly lat: XZ
  readonly out: XZ
}

export function deriveArch(extra: readonly MldObstacle[]): Arch | null {
  const ps = extra.filter((o): o is Extract<MldObstacle, { kind: 'box' }> =>
    o.label === QUEUE_LABEL && o.kind === 'box' && Math.abs(o.hw - PILLAR_HALF) < 1e-3 && Math.abs(o.hd - PILLAR_HALF) < 1e-3)
  if (ps.length < 2) return null
  const [a, b] = ps
  const L = Math.hypot(b.x - a.x, b.z - a.z) || 1
  const lat: XZ = [(b.x - a.x) / L, (b.z - a.z) / L]
  const x = (a.x + b.x) / 2
  const z = (a.z + b.z) / 2
  const rails = mazeRails(extra)
  let out: XZ = [-lat[1], lat[0]]
  if (rails.length) {
    const cx = rails.reduce((s, r) => s + r.c[0], 0) / rails.length
    const cz = rails.reduce((s, r) => s + r.c[1], 0) / rails.length
    if (dot([cx - x, cz - z], out) > 0) out = [-out[0], -out[1]]
  }
  return { x, z, lat, out }
}

/** 框架出口闸（两根 r 0.12 闸柱中点）。 */
export function deriveExitGate(extra: readonly MldObstacle[]): XZ | null {
  const posts = extra.filter(o => o.label === FLOW_LABEL && o.kind === 'circle' && Math.abs(o.r - 0.12) < 1e-3)
  return posts.length >= 2 ? [(posts[0].x + posts[1].x) / 2, (posts[0].z + posts[1].z) / 2] : null
}

/**
 * 轮胎旗杆：取迷宫主朝向上最外两条长栏，沿栏每 ~5 m 一处，立在栏外 0.5 m（背向迷宫重心）；
 * 压园路（离路缘 < 0.2）/ 水面 / 别的碰撞就沿栏挪，挪不开就不立。ry = 朝迷宫。
 */
export function pickPoles(extra: readonly MldObstacle[], c: PlaceCtx, max: number): Spot[] {
  const rails = mazeRails(extra)
  if (rails.length < 2) return []
  let best = rails[0].d
  let bn = 0
  for (const r of rails) {
    const n = rails.filter(o => Math.abs(dot(o.d, r.d)) > 0.98).length
    if (n > bn) {
      bn = n
      best = r.d
    }
  }
  const long = rails.filter(r => Math.abs(dot(r.d, best)) > 0.98)
  const v: XZ = [-best[1], best[0]]
  const cx = rails.reduce((s, r) => s + r.c[0], 0) / rails.length
  const cz = rails.reduce((s, r) => s + r.c[1], 0) / rails.length
  const tv = (p: XZ) => dot([p[0] - cx, p[1] - cz], v)
  long.sort((a, b) => tv(a.c) - tv(b.c))
  const edges = [long[0], long[long.length - 1]]
  const out: Spot[] = []
  const per = Math.ceil(max / 2)
  for (const r of edges) {
    const side = Math.sign(tv(r.c)) || 1
    const n = Math.max(1, Math.round((r.hw * 2) / 5))
    const cap = Math.min(max, out.length + per)
    for (let i = 0; i < n && out.length < cap; i++) {
      const f0 = -r.hw + ((i + 0.5) * (r.hw * 2)) / n
      for (const df of [0, 0.8, -0.8, 1.6, -1.6]) {
        const f = Math.max(-r.hw + 0.4, Math.min(r.hw - 0.4, f0 + df))
        const x = r.c[0] + r.d[0] * f + v[0] * side * 0.7
        const z = r.c[1] + r.d[1] * f + v[1] * side * 0.7
        if (c.edgeDist(x, z) < 0.35 || c.water(x, z) || c.blocked(x, z, 0.4)) continue
        if (out.some(p => Math.hypot(p.x - x, p.z - z) < 3.5)) continue
        out.push({ x, z, ry: Math.atan2(-v[0] * side, -v[1] * side) })
        break
      }
    }
  }
  return out
}

/** 占地外留空（站台区外扩 1.5 m + 围栏 + 余量）。 */
export const SITE_KEEP_M = 2.6

/** 出口闸外 10 m 内、路边（离路缘 0.8–3.5 m）找一处，面朝出口闸；avoid 内的点留 minD 米。 */
export function pickBesideExit(c: PlaceCtx, gate: XZ, avoid: readonly XZ[], minD: number, clear = 1.2, rMin = 2.2): Spot | null {
  const K = MLD_SITES.kart
  let best: Spot | null = null
  let bd = Infinity
  for (let r = rMin; r <= 10; r += 0.4) {
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2
      const x = gate[0] + Math.sin(a) * r
      const z = gate[1] + Math.cos(a) * r
      const ed = c.edgeDist(x, z)
      if (ed < 0.8 || ed > 3.5 || c.blocked(x, z, clear) || c.water(x, z)) continue
      // 站台区 = 占地外扩 1.5 m + 围栏：占地内 / 外扩 2.6 m 内不摆（出口闸就贴着占地北沿）
      if (Math.abs(x - K.x) < K.hw + SITE_KEEP_M && Math.abs(z - K.z) < K.hd + SITE_KEEP_M) continue
      if (avoid.some(p => Math.hypot(p[0] - x, p[1] - z) < minD)) continue
      const d = r + Math.abs(ed - 1.5)
      if (d < bd) {
        bd = d
        best = { x, z, ry: faceTo(x, z, gate[0], gate[1]) }
      }
    }
  }
  return best
}

// ── 彩蛋：起跑灯试反应 ───────────────────────────────────────────────────

/** 五连灯：每 STEP_S 亮一盏，全亮后随机保持 HOLD_S 再齐灭（GO）。 */
export const LIGHT_N = 5
export const LIGHT_STEP_S = 0.55
/** 灭灯后多久还算「这一把」的反应（超过 = 太慢，不记成绩）。 */
export const REACT_MAX_S = 2.5
/** 抢跑罚闪 / 成绩牌停留。 */
export const FAULT_S = 1.8
export const RESULT_S = 4

/** 第 n 次起灯的保持秒数（确定性伪随机 0.8–2.2 s，免得背节奏）。 */
export function holdFor(n: number): number {
  const x = Math.sin(n * 12.9898 + 4.1414) * 43758.5453
  return 0.8 + (x - Math.floor(x)) * 1.4
}

export type LightPhase = 'idle' | 'count' | 'go' | 'fault'

export interface LightState {
  readonly phase: LightPhase
  /** 亮着几盏（count / fault）。 */
  readonly lit: number
  /** go 阶段：灭灯后经过的秒数。 */
  readonly since: number
}

/** 起灯后 s 秒（含 holdS）的灯态；s < 0 / 超出一轮 = idle。 */
export function lightsAt(s: number, holdS: number): LightState {
  if (!(s >= 0)) return { phase: 'idle', lit: 0, since: 0 }
  const full = LIGHT_N * LIGHT_STEP_S
  if (s < full) return { phase: 'count', lit: Math.floor(s / LIGHT_STEP_S) + 1, since: 0 }
  if (s < full + holdS) return { phase: 'count', lit: LIGHT_N, since: 0 }
  const since = s - full - holdS
  if (since < REACT_MAX_S + RESULT_S) return { phase: 'go', lit: 0, since }
  return { phase: 'idle', lit: 0, since: 0 }
}

/** 抢跑后 s 秒：五灯红黄交替闪 3 下（FAULT_S 内），之后熄。 */
export function faultAt(s: number): LightState {
  if (!(s >= 0 && s < FAULT_S)) return { phase: 'idle', lit: 0, since: 0 }
  return { phase: 'fault', lit: Math.floor(s / 0.3) % 2 === 0 ? LIGHT_N : 0, since: s }
}

/** 反应成绩评语（秒）。 */
export function reactionLabel(sec: number): string {
  if (sec < 0.18) return '神反应，职业车手水准'
  if (sec < 0.28) return '起步够快，能抢到头位'
  if (sec < 0.45) return '正常发挥，不错'
  return '再快一点，后面的车要超你了'
}
