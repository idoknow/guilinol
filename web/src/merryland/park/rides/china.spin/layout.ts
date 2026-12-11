/**
 * 极限旋转陈设与彩蛋的纯布局（单测直接调，不碰 three 场景）：
 * - 从碰撞表读迷宫栏（`queue:china.spin`）/ 牌坊柱 / 框架出口闸（`flow:china.spin`），迷宫规划变了跟着走；
 * - 红油纸伞：迷宫最外两条长栏外侧 0.5 m 立杆，伞面罩住走道（不占走道、不压园路 / 水面）；
 * - 不倒翁石座：牌坊外侧一边（彩蛋）；照片取件推车：出口闸外园路边（V2 钩子）。
 */
import {MLD_SITES, type MldObstacle} from '../../../contract.ts'

export type XZ = readonly [number, number]

export const RIDE_ID = 'china.spin'
export const MOD_LABEL = `mod:${RIDE_ID}`
const QUEUE_LABEL = `queue:${RIDE_ID}`
const FLOW_LABEL = `flow:${RIDE_ID}`
const PILLAR_HALF = 0.25

export const SPIN_C: XZ = [MLD_SITES.extremeSpin.x, MLD_SITES.extremeSpin.z]
export const SPIN_ROT = MLD_SITES.extremeSpin.rot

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
    out.push({c: [o.x, o.z], d: axisOf(o.rot ?? 0), hw: o.hw})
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
  const ps = extra.filter(
    (o): o is Extract<MldObstacle, {kind: 'box'}> =>
      o.label === QUEUE_LABEL &&
      o.kind === 'box' &&
      Math.abs(o.hw - PILLAR_HALF) < 1e-3 &&
      Math.abs(o.hd - PILLAR_HALF) < 1e-3,
  )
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
  return {x, z, lat, out}
}

/** 框架出口闸（两根 r 0.12 闸柱中点）。 */
export function deriveExitGate(extra: readonly MldObstacle[]): XZ | null {
  const posts = extra.filter(o => o.label === FLOW_LABEL && o.kind === 'circle' && Math.abs(o.r - 0.12) < 1e-3)
  return posts.length >= 2 ? [(posts[0].x + posts[1].x) / 2, (posts[0].z + posts[1].z) / 2] : null
}

/**
 * 红油纸伞：取迷宫主朝向上最外两条长栏，沿栏每 ~5 m 一把，杆立在栏外 0.5 m（背向迷宫重心）；
 * 杆位压园路（离路缘 < 0.2）/ 水面 / 别的碰撞就沿栏挪，挪不开就不立。
 */
export function pickParasols(extra: readonly MldObstacle[], c: PlaceCtx, max: number): Spot[] {
  const rails = mazeRails(extra)
  if (rails.length < 2) return []
  // 主朝向：栏数最多的那个方向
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
        const x = r.c[0] + r.d[0] * f + v[0] * side * 0.5
        const z = r.c[1] + r.d[1] * f + v[1] * side * 0.5
        if (c.edgeDist(x, z) < 0.2 || c.water(x, z) || c.blocked(x, z, 0.22)) continue
        if (out.some(p => Math.hypot(p.x - x, p.z - z) < 3.5)) continue
        // 伞面朝迷宫一侧偏 0.9 m（罩住走道）
        out.push({x, z, ry: Math.atan2(-v[0] * side, -v[1] * side)})
        break
      }
    }
  }
  return out
}

/** 牌坊「排队乘坐」F 提示半径 + 拨不倒翁半径 + 余量：不倒翁离牌坊至少这么远，两个 F 不抢。 */
export const TUMBLER_ARCH_M = 5.8

/** 不倒翁石座：牌坊外两侧 5.8–7.5 m 找一处（离路缘 ≥ 0.15、不压栏）；找不到环扫兜底。 */
export function pickTumbler(c: PlaceCtx, arch: Arch): Spot | null {
  for (const side of [1, -1]) {
    for (const [lat, fwd] of [
      [5.9, 0.6],
      [6.4, 0.3],
      [6.4, 1.2],
      [7.0, 0.6],
      [5.9, -0.5],
      [7.4, 1.4],
    ] as const) {
      const x = arch.x + arch.lat[0] * side * lat + arch.out[0] * fwd
      const z = arch.z + arch.lat[1] * side * lat + arch.out[1] * fwd
      if (c.edgeDist(x, z) < 0.15 || c.blocked(x, z, 0.65) || c.water(x, z)) continue
      return {x, z, ry: faceTo(x, z, x + arch.out[0], z + arch.out[1])}
    }
  }
  for (let r = TUMBLER_ARCH_M; r <= 9; r += 0.6) {
    for (let k = 0; k <= 12; k++) {
      const th = (k / 12) * Math.PI * 2
      const x = arch.x + Math.sin(th) * r
      const z = arch.z + Math.cos(th) * r
      if (c.edgeDist(x, z) < 0.15 || c.blocked(x, z, 0.65) || c.water(x, z)) continue
      return {x, z, ry: faceTo(x, z, arch.x + arch.out[0] * 3, arch.z + arch.out[1] * 3)}
    }
  }
  return null
}

/** 照片取件推车：出口闸外 10 m 内、路边开阔处（离路缘 1.25–3.8 m，障碍净空 1.55 m），面朝出口闸，绝不夹在闸机与石墙间。 */
export function pickCart(c: PlaceCtx, gate: XZ, avoid: readonly XZ[] = []): Spot | null {
  let best: Spot | null = null
  let bd = Infinity
  for (let r = 3.0; r <= 10.5; r += 0.4) {
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2
      const x = gate[0] + Math.sin(a) * r
      const z = gate[1] + Math.cos(a) * r
      const ed = c.edgeDist(x, z)
      if (ed < 1.25 || ed > 3.8 || c.blocked(x, z, 1.55) || c.water(x, z)) continue
      if (avoid.some(p => Math.hypot(p[0] - x, p[1] - z) < 2.8)) continue
      const d = r + Math.abs(ed - 1.9)
      if (d < bd) {
        bd = d
        best = {x, z, ry: faceTo(x, z, gate[0], gate[1])}
      }
    }
  }
  if (best) return best
  // 兜底放宽一点但仍远离闸机柱
  for (let r = 2.4; r <= 10.5; r += 0.4) {
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2
      const x = gate[0] + Math.sin(a) * r
      const z = gate[1] + Math.cos(a) * r
      const ed = c.edgeDist(x, z)
      if (ed < 0.85 || ed > 3.6 || c.blocked(x, z, 1.25) || c.water(x, z)) continue
      if (avoid.some(p => Math.hypot(p[0] - x, p[1] - z) < 2.5)) continue
      const d = r + Math.abs(ed - 1.5)
      if (d < bd) {
        bd = d
        best = {x, z, ry: faceTo(x, z, gate[0], gate[1])}
      }
    }
  }
  return best
}

// ── 彩蛋：陪转不倒翁 ─────────────────────────────────────────────────────

/** 不倒翁跟着车盘：摆角取 TILT_K 倍（到不了躺平），自转同角。 */
export const TILT_K = 0.42
/** 拨一下：初始倾角 / 衰减 / 角频率。 */
export const PUSH_A = 0.55
export const PUSH_DAMP = 1.1
export const PUSH_W = 6.2
/** 连拨三下（间隔 ≤ PUSH_CHAIN_S）转晕：转两圈 + 晃 DIZZY_S 秒。 */
export const PUSH_CHAIN_S = 6
export const DIZZY_S = 3.2

/** 拨动后 s 秒的附加倾角（阻尼振荡）。 */
export const pushTilt = (s: number): number =>
  !(s >= 0 && s < 8)
    ? 0
    : PUSH_A * Math.exp(-PUSH_DAMP * s) * Math.sin(PUSH_W * s + Math.PI / 2) * (s < 0.12 ? s / 0.12 : 1)

/** 转晕 s 秒的附加自转（ease-out 两圈）与晃动倾角。 */
export function dizzy(s: number): {spin: number; wob: number} {
  if (s < 0 || s > DIZZY_S) return {spin: s > DIZZY_S ? Math.PI * 4 : 0, wob: 0}
  const u = s / DIZZY_S
  const e = 1 - (1 - u) * (1 - u) * (1 - u)
  return {spin: e * Math.PI * 4, wob: 0.3 * (1 - u) * Math.sin(s * 9)}
}
