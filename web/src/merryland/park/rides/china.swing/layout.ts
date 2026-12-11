/**
 * 疯狂秋千陈设与彩蛋的纯布局（单测直接调，不碰 three 场景）：
 * - 从碰撞表读迷宫栏（`queue:china.swing`）/ 牌坊柱 / 框架出口闸（`flow:china.swing`），迷宫规划变了跟着走；
 * - 凉棚：迷宫长栏按 2 条走道一跨挑出棚带，立柱只立在栏线上（不占走道、不压回折口）；
 * - 青花大缸：牌坊外两侧；照片取件 · 失物招领亭：出口闸外园路边（V2 钩子）；
 * - 飞鞋彩蛋：满速段每趟按趟号哈希约半数甩出一只拖鞋，真弹道落到园路上（离秋千 ≥ 12.5 m、可站、不在水里）。
 */
import { MLD_SITES, type MldObstacle } from '../../../contract.ts'
import { CHINA_SPEC, SWING_CYCLE_S, SWING_RIG } from '../../lands/china/spec.ts'
import * as THREE from 'three'
import { chairPoint, type SwingLayout } from './kin.ts'

export type XZ = readonly [number, number]

export const RIDE_ID = 'china.swing'
export const MOD_LABEL = `mod:${RIDE_ID}`
const QUEUE_LABEL = `queue:${RIDE_ID}`
const FLOW_LABEL = `flow:${RIDE_ID}`
const PILLAR_HALF = 0.25

export const SWING_C: XZ = [MLD_SITES.swing.x, MLD_SITES.swing.z]

const dot = (a: XZ, b: XZ) => a[0] * b[0] + a[1] * b[1]
/** rotation.y = r 的盒子局部 +x 轴在世界 xz 的方向。 */
const axisOf = (r: number): XZ => [Math.cos(r), -Math.sin(r)]

export interface RailLine {
  /** 横向坐标（沿 v）。 */
  readonly t: number
  /** 这条线上各段栏的纵向区间（沿 u）。 */
  readonly spans: readonly (readonly [number, number])[]
  readonly s0: number
  readonly s1: number
}

export interface SwingMaze {
  /** u = 长栏方向，v = 横向。 */
  readonly u: XZ
  readonly v: XZ
  readonly lines: readonly RailLine[]
}

export interface Arch {
  readonly x: number
  readonly z: number
  /** 两柱连线方向 / 朝外（背向迷宫）。 */
  readonly lat: XZ
  readonly out: XZ
}

/** 迷宫长栏：取栏数最多的那个朝向（端栏比单条长栏还长，不能按最长取）。 */
export function deriveMaze(extra: readonly MldObstacle[]): SwingMaze | null {
  const rails: { c: XZ; d: XZ; hw: number }[] = []
  for (const o of extra) {
    if (o.label !== QUEUE_LABEL || o.kind !== 'box') continue
    if (Math.abs(o.hd - 0.06) > 1e-3 || o.hw < 2) continue
    rails.push({ c: [o.x, o.z], d: axisOf(o.rot ?? 0), hw: o.hw })
  }
  if (rails.length < 3) return null
  let best: XZ = rails[0].d
  let bn = 0
  for (const r of rails) {
    const n = rails.filter(q => Math.abs(dot(q.d, r.d)) > 0.98).length
    if (n > bn) {
      bn = n
      best = r.d
    }
  }
  const u = best
  const v: XZ = [-u[1], u[0]]
  const raw = rails
    .filter(r => Math.abs(dot(r.d, u)) > 0.98)
    .map(r => ({ t: dot(r.c, v), s0: dot(r.c, u) - r.hw, s1: dot(r.c, u) + r.hw }))
    .sort((a, b) => a.t - b.t)
  const lines: RailLine[] = []
  for (const r of raw) {
    const last = lines[lines.length - 1]
    if (last && Math.abs(last.t - r.t) < 0.2) {
      lines[lines.length - 1] = { t: last.t, spans: [...last.spans, [r.s0, r.s1]], s0: Math.min(last.s0, r.s0), s1: Math.max(last.s1, r.s1) }
    } else lines.push({ t: r.t, spans: [[r.s0, r.s1]], s0: r.s0, s1: r.s1 })
  }
  return { u, v, lines }
}

export const mazePt = (m: SwingMaze, s: number, t: number): XZ => [m.u[0] * s + m.v[0] * t, m.u[1] * s + m.v[1] * t]

export function deriveArch(extra: readonly MldObstacle[]): Arch | null {
  const ps = extra.filter((o): o is Extract<MldObstacle, { kind: 'box' }> =>
    o.label === QUEUE_LABEL && o.kind === 'box' && Math.abs(o.hw - PILLAR_HALF) < 1e-3 && Math.abs(o.hd - PILLAR_HALF) < 1e-3)
  if (ps.length < 2) return null
  const [a, b] = ps
  const L = Math.hypot(b.x - a.x, b.z - a.z) || 1
  const lat: XZ = [(b.x - a.x) / L, (b.z - a.z) / L]
  const x = (a.x + b.x) / 2
  const z = (a.z + b.z) / 2
  // 朝外 = 背向迷宫栏重心
  let cx = 0
  let cz = 0
  let n = 0
  for (const o of extra) {
    if (o.label !== QUEUE_LABEL || o.kind !== 'box' || o.hw < 2) continue
    cx += o.x
    cz += o.z
    n++
  }
  let out: XZ = [-lat[1], lat[0]]
  if (n && dot([cx / n - x, cz / n - z], out) > 0) out = [-out[0], -out[1]]
  return { x, z, lat, out }
}

/** 框架出口闸（两根 r 0.12 闸柱中点）。 */
export function deriveExitGate(extra: readonly MldObstacle[]): XZ | null {
  const posts = extra.filter(o => o.label === FLOW_LABEL && o.kind === 'circle' && Math.abs(o.r - 0.12) < 1e-3)
  return posts.length >= 2 ? [(posts[0].x + posts[1].x) / 2, (posts[0].z + posts[1].z) / 2] : null
}

// ── 凉棚 ─────────────────────────────────────────────────────────────────

export interface ShadeStrip {
  /** 两条栏线横向坐标（棚带两檐）与纵向区间。 */
  readonly t0: number
  readonly t1: number
  readonly s0: number
  readonly s1: number
  /** 立柱（世界 xz），都在栏线上。 */
  readonly posts: readonly XZ[]
}

const POST_STEP_M = 4.4

/** 每跨 2 条走道（栏线间距 2.2–3.4 m）出一条棚带；立柱沿栏线每 4.4 m 一根，只立在真有栏的段上（不压回折口）。 */
export function planShade(m: SwingMaze, mobile: boolean): ShadeStrip[] {
  const pick: RailLine[] = []
  for (const l of m.lines) {
    const last = pick[pick.length - 1]
    if (!last || l.t - last.t >= 2.2) pick.push(l)
  }
  const out: ShadeStrip[] = []
  for (let i = 1; i < pick.length; i++) {
    const a = pick[i - 1]
    const b = pick[i]
    if (b.t - a.t > 3.4) continue
    const s0 = Math.max(a.s0, b.s0) + 0.3
    const s1 = Math.min(a.s1, b.s1) - 0.3
    if (s1 - s0 < 3) continue
    const posts: XZ[] = []
    const n = Math.max(1, Math.round((s1 - s0) / POST_STEP_M))
    for (const l of [a, b]) {
      for (let j = 0; j <= n; j++) {
        const s = s0 + ((s1 - s0) * j) / n
        if (l.spans.some(([p, q]) => s >= p + 0.25 && s <= q - 0.25)) posts.push(mazePt(m, s, l.t))
      }
    }
    if (posts.length < 3) continue
    out.push({ t0: a.t, t1: b.t, s0, s1, posts })
    if (mobile && out.length >= 3) break
  }
  return out
}

// ── 青花大缸 / 取件亭 ───────────────────────────────────────────────────

export interface Spot {
  readonly x: number
  readonly z: number
  readonly ry: number
}

export interface PlaceCtx {
  /** 到路缘距离（< 0 = 在路面上）。 */
  readonly edgeDist: (x: number, z: number) => number
  /** 圆 (x, z, r) 压不压已有碰撞体。 */
  readonly blocked: (x: number, z: number, r: number) => boolean
  readonly water: (x: number, z: number) => boolean
}

export const faceTo = (x: number, z: number, tx: number, tz: number): number => Math.atan2(tx - x, tz - z)

/** 牌坊外两侧各一口大缸（离路缘 ≥ 0.15 m、不压栏）；找不到就往侧外挪。 */
export function pickJars(c: PlaceCtx, arch: Arch): Spot[] {
  const out: Spot[] = []
  for (const side of [-1, 1]) {
    for (const [lat, fwd] of [[2.1, 0.9], [2.6, 0.6], [2.6, 1.4], [3.2, 0.9], [2.1, -0.6], [1.7, 1.8], [2.4, 2.3], [3.6, 1.9], [4.2, 0.9], [1.7, 2.9]] as const) {
      const x = arch.x + arch.lat[0] * side * lat + arch.out[0] * fwd
      const z = arch.z + arch.lat[1] * side * lat + arch.out[1] * fwd
      if (c.edgeDist(x, z) < 0.15 || c.blocked(x, z, 0.75) || c.water(x, z)) continue
      out.push({ x, z, ry: faceTo(x, z, x + arch.out[0], z + arch.out[1]) })
      break
    }
    if (out.length && Math.sign((out[out.length - 1].x - arch.x) * arch.lat[0] + (out[out.length - 1].z - arch.z) * arch.lat[1]) === side) continue
    // 兜底：这一侧半平面里 r 2–4.4 m 扫一圈，取第一个空地
    scan: for (let r = 2; r <= 4.4; r += 0.6) {
      for (let k = 0; k <= 8; k++) {
        const th = (k / 8 - 0.5) * Math.PI * 0.9
        const lx = Math.cos(th) * r * side
        const fz = Math.sin(th) * r
        const x = arch.x + arch.lat[0] * lx + arch.out[0] * fz
        const z = arch.z + arch.lat[1] * lx + arch.out[1] * fz
        if (c.edgeDist(x, z) < 0.15 || c.blocked(x, z, 0.75) || c.water(x, z)) continue
        out.push({ x, z, ry: faceTo(x, z, x + arch.out[0], z + arch.out[1]) })
        break scan
      }
    }
  }
  return out
}

/** 取件亭：出口闸外 10 m 内、路边（亭心离路缘 0.9–3.5 m），离秋千中心 ≥ 13 m，面朝出口闸。 */
export function pickKiosk(c: PlaceCtx, gate: XZ, avoid: readonly XZ[] = []): Spot | null {
  let best: Spot | null = null
  let bd = Infinity
  for (let r = 2.4; r <= 10; r += 0.4) {
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2
      const x = gate[0] + Math.sin(a) * r
      const z = gate[1] + Math.cos(a) * r
      if (Math.hypot(x - SWING_C[0], z - SWING_C[1]) < 13) continue
      const ed = c.edgeDist(x, z)
      if (ed < 0.9 || ed > 3.5 || c.blocked(x, z, 1.3) || c.water(x, z)) continue
      if (avoid.some(p => Math.hypot(p[0] - x, p[1] - z) < 2.5)) continue
      const d = r + Math.abs(ed - 1.6)
      if (d < bd) {
        bd = d
        best = { x, z, ry: faceTo(x, z, gate[0], gate[1]) }
      }
    }
  }
  return best
}

// ── 飞鞋彩蛋 ───────────────────────────────────────────────────────────

/** 浪摆幕满速满倾段（周期内 32–48 s，lands/china/spec SWING_SEGS）里甩鞋的时刻（周期内秒；单测守在段内）；玩法金履音符在其后 2 s（gameplay.ts SLIPPER_NOTE_TAU）。 */
export const SLIPPER_TAU = 40
/** 甩鞋的吊椅：外圈 5 号（乘客自己第一视角看得到前面几把）。 */
export const SLIPPER_CHAIR = 5
const G = 9.81

/** 第 n 趟是否甩鞋（趟号哈希约半数）。 */
export function slipperCycle(n: number): boolean {
  const h = Math.sin(n * 91.73 + 17.1) * 43758.5453
  return h - Math.floor(h) < 0.5
}

/** 绝对时钟 t 所在趟的甩鞋时刻。 */
export const slipperTime = (n: number): number => n * SWING_CYCLE_S + SLIPPER_TAU

export interface Throw {
  readonly p0: readonly [number, number, number]
  readonly v0: readonly [number, number, number]
  /** 落地时长（s）与落点。 */
  readonly T: number
  readonly land: readonly [number, number, number]
}

/**
 * 解弹道：p0 / vc = 椅前沿世界位置与速度（vc 已含伞冠转动的切向速度），ground = 地面高。
 * 依次试径向外甩加速度（0–7 m/s）与上抛（0–3 m/s），取第一条落在园路上、离秋千 ≥ 12.5 m、可站、不在水里的；都不行返回 null。
 */
export function solveThrow(
  p0: readonly [number, number, number],
  vc: readonly [number, number, number],
  ground: (x: number, z: number) => number,
  c: PlaceCtx,
): Throw | null {
  const rx = p0[0] - SWING_C[0]
  const rz = p0[2] - SWING_C[1]
  const rl = Math.hypot(rx, rz) || 1
  for (const up of [1.5, 3, 0]) {
    for (let kick = 0; kick <= 7; kick += 1) {
      const v: [number, number, number] = [vc[0] + (rx / rl) * kick, vc[1] + up, vc[2] + (rz / rl) * kick]
      const g0 = ground(p0[0], p0[2])
      const dy = p0[1] - g0
      const T = (v[1] + Math.sqrt(v[1] * v[1] + 2 * G * Math.max(0, dy))) / G
      const x = p0[0] + v[0] * T
      const z = p0[2] + v[2] * T
      if (Math.hypot(x - SWING_C[0], z - SWING_C[1]) < 12.5) continue
      if (c.edgeDist(x, z) > -0.3 || c.water(x, z) || c.blocked(x, z, 0.3)) continue
      return { p0, v0: v, T, land: [x, ground(x, z), z] }
    }
  }
  return null
}

const FRONT = new THREE.Vector3(0, -SWING_RIG.chainL + 0.05, -0.3)
const _pa = new THREE.Vector3()
const _pb = new THREE.Vector3()
/**
 * t 时刻甩鞋：从 SLIPPER_CHAIR 起按 5 把一跳轮询外圈吊椅，取第一把椅前沿（真速度）能落到园路上的；都不行 null。
 * gy = 设施地面高；chair 回传是哪把椅甩的。
 */
export function throwFrom(
  t: number, lay: SwingLayout, gy: number, ground: (x: number, z: number) => number, c: PlaceCtx,
): (Throw & { readonly chair: number }) | null {
  for (let j = 0; j < lay.nOut; j++) {
    const i = (SLIPPER_CHAIR + j * 5) % lay.nOut
    chairPoint(t, i, lay, FRONT, _pa)
    chairPoint(t + 0.02, i, lay, FRONT, _pb)
    const p0: [number, number, number] = [SWING_C[0] + _pa.x, gy + _pa.y, SWING_C[1] + _pa.z]
    const vc: [number, number, number] = [(_pb.x - _pa.x) / 0.02, (_pb.y - _pa.y) / 0.02, (_pb.z - _pa.z) / 0.02]
    const th = solveThrow(p0, vc, ground, c)
    if (th) return { ...th, chair: i }
  }
  return null
}

/** 弹道上 s 秒处的位置。 */
export function throwAt(th: Throw, s: number): [number, number, number] {
  const u = Math.min(s, th.T)
  if (u >= th.T) return [th.land[0], th.land[1], th.land[2]]
  return [th.p0[0] + th.v0[0] * u, th.p0[1] + th.v0[1] * u - 0.5 * G * u * u, th.p0[2] + th.v0[2] * u]
}

// ── 汇总 ─────────────────────────────────────────────────────────────────

export interface SwingDress {
  readonly maze: SwingMaze | null
  readonly shade: readonly ShadeStrip[]
  readonly jars: readonly Spot[]
  readonly kiosk: Spot | null
  readonly arch: XZ | null
  readonly gate: XZ | null
}

/** 纯布局（单测直接调）：extra = 碰撞表（含迷宫栏 / 框架围合）。 */
export function planSwing(extra: readonly MldObstacle[], c: PlaceCtx, mobile: boolean): SwingDress {
  const maze = deriveMaze(extra)
  const arch = deriveArch(extra)
  const a = CHINA_SPEC.attractions.find(x => x.id === RIDE_ID)
  const gate = deriveExitGate(extra) ?? a?.exit ?? null
  const jars = arch ? pickJars(c, arch) : []
  const kiosk = gate ? pickKiosk(c, gate, jars.map(j => [j.x, j.z] as XZ)) : null
  return { maze, shade: maze ? planShade(maze, mobile) : [], jars, kiosk, arch: arch ? [arch.x, arch.z] : null, gate }
}
