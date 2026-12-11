/**
 * 蹦极跳 `pacific.bungee` 陈设 / 彩蛋的纯布局（单测直接调，不碰 three 场景）：
 * - 从碰撞表读迷宫栏（`queue:pacific.bungee`）/ 牌坊柱（同 label 0.5 m 方柱）/ 框架出口闸（`flow:pacific.bungee` 的 r 0.12 闸柱）；
 * - 排队遮阳：迷宫最外两条长栏外侧立两座「漂木茅草斜棚」（双柱悬挑，柱不占队道）；
 * - 彩蛋「回弹绳铃」：牌坊外 5.6–7.6 m 找一处，避开排队 F（牌坊 3.5 m 触发半径）；
 * - 照片取件点：出口闸外路边（V2 钩子占位，无文案）。
 */
import type { MldObstacle } from '../../../contract.ts'

export type XZ = readonly [number, number]

export const RIDE_ID = 'pacific.bungee'
export const MOD_LABEL = `mod:${RIDE_ID}`
const QUEUE_LABEL = `queue:${RIDE_ID}`
const FLOW_LABEL = `flow:${RIDE_ID}`
const PILLAR_HALF = 0.25

const dot = (a: XZ, b: XZ) => a[0] * b[0] + a[1] * b[1]
/** rotation.y = r 的盒子局部 +x 轴在世界 xz 的方向。 */
const axisOf = (r: number): XZ => [Math.cos(r), -Math.sin(r)]
const dist = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1])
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

/** 牌坊：两根 0.5 m 方柱中点；out 指向迷宫外侧（远离栏重心）。 */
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
 * 排队遮阳：取迷宫主朝向上最外两条长栏，各在栏外 0.45–0.9 m 找一处立双柱茅草斜棚（棚面向内悬挑罩住队道）。
 * 柱位离路缘 ≥ 0.2 m、不落水面 / 别的碰撞、离牌坊 / 已选点 ≥ 2.6 m。找不到就少立，不硬塞。
 */
export function pickShades(extra: readonly MldObstacle[], c: PlaceCtx, arch: Arch | null, max: number, avoid: readonly XZ[] = []): Spot[] {
  const rails = mazeRails(extra)
  if (rails.length < 2 || max < 1) return []
  // 主朝向：平行栏最多的方向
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
  const cx = long.reduce((s, r) => s + r.c[0], 0) / long.length
  const cz = long.reduce((s, r) => s + r.c[1], 0) / long.length
  const tv = (p: XZ) => dot([p[0] - cx, p[1] - cz], v)
  long.sort((a, b) => tv(a.c) - tv(b.c))
  const edges = long.length > 1 ? [long[0], long[long.length - 1]] : [long[0]]
  const out: Spot[] = []
  for (const r of edges) {
    if (out.length >= max) break
    const side = Math.sign(tv(r.c)) || 1
    let got: Spot | null = null
    for (const f0 of [0.34, 0.6, 0.46]) {
      const f = -r.hw + f0 * r.hw * 2
      for (const off of [0.5, 0.7, 0.9]) {
        const x = r.c[0] + r.d[0] * f + v[0] * side * off
        const z = r.c[1] + r.d[1] * f + v[1] * side * off
        if (c.edgeDist(x, z) < 0.2 || c.water(x, z)) continue
        // 棚顶坡面（局部 −z 方向伸 2.1 m）朝园外：只罩栏外看台，不压到车道上方挡镜头
        const ry = Math.atan2(-side * v[0], -side * v[1])
        const ax = Math.cos(ry)
        const az = -Math.sin(ry)
        const posts: XZ[] = [[x + ax * 1.45, z + az * 1.45], [x - ax * 1.45, z - az * 1.45]]
        if (posts.some(p => c.edgeDist(p[0], p[1]) < 0.2 || c.water(p[0], p[1]) || c.blocked(p[0], p[1], 0.18))) continue
        if (arch && dist([x, z], [arch.x, arch.z]) < 2.6) continue
        if (avoid.some(p => dist([x, z], p) < 2.6)) continue
        if (out.some(s => dist([x, z], [s.x, s.z]) < 5)) continue
        got = { x, z, ry }
        break
      }
      if (got) break
    }
    if (got) out.push(got)
  }
  return out
}

/** 牌坊附近 F 提示不打架：蹦极 F 触发半径 3.5 m，铃离牌坊 ≥ 5.6 m。 */
export const BELL_ARCH_M = 5.6

/** 回弹绳铃：牌坊外 5.6–7.6 m 环扫，离路缘 ≥ 0.2、不落水 / 不压栏，脸朝牌坊。 */
export function pickBell(c: PlaceCtx, arch: Arch, avoid: readonly XZ[] = []): Spot | null {
  for (let r = BELL_ARCH_M; r <= 7.6; r += 0.4) {
    for (let kk = 0; kk < 16; kk++) {
      const a = (kk / 16) * Math.PI * 2
      const x = arch.x + Math.sin(a) * r
      const z = arch.z + Math.cos(a) * r
      if (c.edgeDist(x, z) < 0.2 || c.water(x, z) || c.blocked(x, z, 0.45)) continue
      if (avoid.some(p => dist([x, z], p) < 2.2)) continue
      return { x, z, ry: faceTo(x, z, arch.x, arch.z) }
    }
  }
  return null
}

/** 照片取件点：出口闸外 2.2–10 m、路边（离路缘 0.8–3.5 m）、不落水 / 不压栏，面朝出口闸。 */
export function pickPhoto(c: PlaceCtx, gate: XZ, avoid: readonly XZ[] = []): Spot | null {
  let best: Spot | null = null
  let bd = Infinity
  for (let r = 2.2; r <= 10; r += 0.4) {
    for (let kk = 0; kk < 32; kk++) {
      const a = (kk / 32) * Math.PI * 2
      const x = gate[0] + Math.sin(a) * r
      const z = gate[1] + Math.cos(a) * r
      const ed = c.edgeDist(x, z)
      if (ed < 0.8 || ed > 3.5 || c.water(x, z) || c.blocked(x, z, 1.0)) continue
      if (avoid.some(p => dist([x, z], p) < 2.5)) continue
      const sc = r + Math.abs(ed - 1.5)
      if (sc < bd) {
        bd = sc
        best = { x, z, ry: faceTo(x, z, gate[0], gate[1]) }
      }
    }
  }
  return best
}
