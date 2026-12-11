/**
 * IDOK-644 V1 额外项目「水枪大战」落点与场内动线（L0 · 纯数据 · 零 THREE / DOM，Node 单测）。
 *
 * V2-E 地形：梦幻高地东缘台下、水世界北边的平草坪（V1 落点 (165.8, −49.5) 骑在高地南沿挡墙上；梦幻其余平地都被设施 / 迷宫 / 林丘坡占了）：
 * 场子长轴沿世界 x，进出口朝南，对着 25 m 外的水世界台阶脚（dream-water，台面下来的支路端）。
 * 局部系：u 沿长轴（+u = 世界 +x，东），v 横轴（+v = 世界 +z，南，进出口一侧）。
 * - 蓝队（team 0）守 −u 端（西），粉队（team 1）守 +u 端（东）；中线一道水渠（鸭子在里面漂）。
 * - 进口在东侧蓝半场、出口在东侧粉半场；两口之间、水渠尽头留一条横向过道。
 * - 每队 3 座固定水炮台，炮台后一条站岗走廊（|u| = STAND_U），炮台前 3 块泡泡靶。
 * 校验（watergun.test.mjs）：四周可走、不下水、全在 dream、地势平（reliefMark = 0、施工高度同场心、实际地面起伏 ≤ 0.3 m）、离设施占地 ≥ 3 m、不压园路、不压乘坐围合 / 小游戏占位，
 * 动线不穿自家障碍（围栏 / 水渠 / 炮台 / 靶架）。
 */

export type Team = 0 | 1
export type XZ = readonly [number, number]

export const WG_ID = 'extra.watergun'
export const WG_NAME = '水枪大战'

export interface WgSite {
  readonly id: typeof WG_ID
  readonly name: string
  readonly land: 'dream'
  /** 场心（世界）。 */
  readonly at: XZ
  /** 局部 → 世界旋转（同套圈：x = ox + u cos + v sin，z = oz − u sin + v cos）。 */
  readonly rot: number
  /** 半长（u）/ 半宽（v），围栏中线。 */
  readonly L: number
  readonly H: number
}

export const WG_SITE: WgSite = {
  id: WG_ID,
  name: WG_NAME,
  land: 'dream',
  // V1 在 (165.8, −49.5)，V2-E 高地挡墙落在场子中间；挪到台下水世界北边平草坪（场子 + 1 m 外沿地面起伏 0，门外直线走到台阶脚一路可走）。
  at: [277, -80],
  rot: 0,
  L: 7.5,
  H: 5,
}

/** 炮台 / 站岗位 / 靶子离场心（|u|）。 */
export const TURRET_U = 5.6
export const STAND_U = 6.45
export const BOARD_U = 3.4
/** 三座炮台 / 三块靶的 v。 */
export const TURRET_V = [-3.3, -0.9, 1.5] as const
export const BOARD_V = [-2.3, 0.3, 2.5] as const
/** 水渠半宽与北端（v 上限；再往 +v 是横向过道）。 */
export const CHANNEL_HW = 0.45
export const CHANNEL_V1 = 2.2
/** 进 / 出口门洞（u 区间，开在 v = +H 那面围栏上）。 */
export const GATE_IN: readonly [number, number] = [-2.4, -0.9]
export const GATE_OUT: readonly [number, number] = [0.9, 2.4]
/** 过道（站岗走廊与门之间）v。 */
export const AISLE_V = 3.75

/** 显示半径（超出整组隐藏）/ 入口加入半径 / 进场后离场心多远算离开。 */
export const WG_SHOW_M = { desktop: 70, mobile: 40 } as const
export const JOIN_R = 4.5
export const LEAVE_M = 20
/** 炮口高（地面上）/ 泡泡心高 / 人身中高。 */
export const NOZZLE_Y = 1.05
export const BUBBLE_Y = 1.0
export const BODY_Y = 1.15
export const TURRET_R = 0.4
export const BOARD_R = 0.32

export const POSTS = 6
export const teamOfPost = (post: number): Team => (post < 3 ? 0 : 1)
/** 队的符号：蓝 −1（守 −u），粉 +1。 */
export const sideOf = (t: Team) => (t === 0 ? -1 : 1)

export function toWorld(s: WgSite, u: number, v: number): [number, number] {
  const c = Math.cos(s.rot)
  const n = Math.sin(s.rot)
  return [s.at[0] + u * c + v * n, s.at[1] - u * n + v * c]
}

export function toLocal(s: WgSite, x: number, z: number): [number, number] {
  const c = Math.cos(s.rot)
  const n = Math.sin(s.rot)
  const dx = x - s.at[0]
  const dz = z - s.at[1]
  return [dx * c - dz * n, dx * n + dz * c]
}

/** 本地方向 (du, dv) → 世界方向。 */
export function dirWorld(s: WgSite, du: number, dv: number): [number, number] {
  const c = Math.cos(s.rot)
  const n = Math.sin(s.rot)
  return [du * c + dv * n, -du * n + dv * c]
}

/** heading 系朝向（atan2(dx, dz)）：从 a 看向 b。 */
export const headingTo = (ax: number, az: number, bx: number, bz: number) => Math.atan2(bx - ax, bz - az)

export interface Post {
  readonly i: number
  readonly team: Team
  /** 炮台（世界）。 */
  readonly turret: XZ
  /** 站岗位（世界，炮台正后方）。 */
  readonly stand: XZ
  /** 朝敌方的单位向量（世界）。 */
  readonly fwd: XZ
}

export function post(s: WgSite, i: number): Post {
  const team = teamOfPost(i)
  const sg = sideOf(team)
  const v = TURRET_V[i % 3]
  return { i, team, turret: toWorld(s, sg * TURRET_U, v), stand: toWorld(s, sg * STAND_U, v), fwd: dirWorld(s, -sg, 0) }
}

export interface Board {
  readonly i: number
  /** 这块靶属于哪队（被对方打）。 */
  readonly team: Team
  readonly at: XZ
}

export function board(s: WgSite, i: number): Board {
  const team = teamOfPost(i)
  return { i, team, at: toWorld(s, sideOf(team) * BOARD_U, BOARD_V[i % 3]) }
}

/** 鸭子在水渠里来回漂（局部）：v ∈ [−H + 0.9, CHANNEL_V1 − 0.6]。 */
export function duckLocal(s: WgSite, t: number): [number, number] {
  const lo = -s.H + 0.9
  const hi = CHANNEL_V1 - 0.6
  const k = 0.5 - 0.5 * Math.cos(t * 0.33)
  return [Math.sin(t * 1.1) * 0.08, lo + (hi - lo) * k]
}

export function duckAt(s: WgSite, t: number): [number, number] {
  const [u, v] = duckLocal(s, t)
  return toWorld(s, u, v)
}

/** 第 i 座炮台 / 站岗位 / 第 i 块靶的局部坐标。 */
export const turretLocal = (i: number): XZ => [sideOf(teamOfPost(i)) * TURRET_U, TURRET_V[i % 3]]
export const standLocal = (i: number): XZ => [sideOf(teamOfPost(i)) * STAND_U, TURRET_V[i % 3]]
export const boardLocal = (i: number): XZ => [sideOf(teamOfPost(i)) * BOARD_U, BOARD_V[i % 3]]

// ── 动线（局部点，场外点都在门外 1.5 m 以上） ──

export const gateMid = (g: readonly [number, number]) => (g[0] + g[1]) / 2
/** 进口门外 / 门内、出口门内 / 门外。 */
export const IN_OUT: XZ = [gateMid(GATE_IN), WG_SITE.H + 1.6]
export const IN_IN: XZ = [gateMid(GATE_IN), WG_SITE.H - 1.0]
export const OUT_IN: XZ = [gateMid(GATE_OUT), WG_SITE.H - 1.0]
export const OUT_OUT: XZ = [gateMid(GATE_OUT), WG_SITE.H + 1.9]

/** 局部点：t 队过道口 → 站岗走廊口 → 第 i 座站岗位。 */
function laneIn(i: number): XZ[] {
  const t = teamOfPost(i)
  const sg = sideOf(t)
  return [
    [sg * 4.4, AISLE_V],
    [sg * STAND_U, AISLE_V],
    [sg * STAND_U, TURRET_V[i % 3]],
  ]
}

/** 进场：门外 → 门内 → 过道 → 站岗位（局部）。 */
export function routeInLocal(i: number): XZ[] {
  return [IN_OUT, IN_IN, ...laneIn(i)]
}

/** 离场：站岗位 → 走廊口 → 过道 → 出口门内 → 门外（局部）。 */
export function routeOutLocal(i: number): XZ[] {
  const lane = laneIn(i)
  return [lane[1], lane[0], OUT_IN, OUT_OUT]
}

/** 从局部点 from 走到第 i 座站岗位：场外先绕到进口门外；已在场内就从过道走。 */
export function routeFrom(s: WgSite, i: number, from: XZ): XZ[] {
  if (insideLocal(s, from[0], from[1], 0.3)) return laneIn(i)
  const lead = aroundLocal(s, from, IN_OUT)
  return [...lead, ...routeInLocal(i).slice(1)]
}

/** 围栏段（局部，进出口两个门洞留空）。 */
export function fenceSegs(s: WgSite): [XZ, XZ][] {
  const { L, H } = s
  return [
    [[-L, -H], [-L, H]],
    [[L, -H], [L, H]],
    [[-L, -H], [L, -H]],
    [[-L, H], [GATE_IN[0], H]],
    [[GATE_IN[1], H], [GATE_OUT[0], H]],
    [[GATE_OUT[1], H], [L, H]],
  ]
}

export interface WgBlock {
  readonly kind: 'box' | 'circle'
  /** 局部中心。 */
  readonly at: XZ
  /** box：沿 u / v 半长；circle：hu = 半径。 */
  readonly hu: number
  readonly hv: number
  readonly label: string
}

/** 自家障碍（局部）：围栏、水渠、炮台、靶架。index.ts 换成世界 MldObstacle 进碰撞表。 */
export function blocks(s: WgSite): WgBlock[] {
  const out: WgBlock[] = []
  for (const [a, b] of fenceSegs(s)) {
    const along = a[0] === b[0] ? 'v' : 'u'
    const at: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const half = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2
    out.push({ kind: 'box', at, hu: along === 'u' ? half : 0.08, hv: along === 'v' ? half : 0.08, label: 'watergun:fence' })
  }
  out.push({ kind: 'box', at: [0, (CHANNEL_V1 - s.H) / 2], hu: CHANNEL_HW + 0.14, hv: (CHANNEL_V1 + s.H) / 2 + 0.08, label: 'watergun:channel' })
  for (let i = 0; i < POSTS; i++) {
    out.push({ kind: 'circle', at: turretLocal(i), hu: TURRET_R, hv: TURRET_R, label: 'watergun:turret' })
    out.push({ kind: 'circle', at: boardLocal(i), hu: BOARD_R, hv: BOARD_R, label: 'watergun:board' })
  }
  return out
}

/** 局部点到障碍的有向距离（< 0 在里面）。 */
export function blockGap(b: WgBlock, u: number, v: number): number {
  const du = u - b.at[0]
  const dv = v - b.at[1]
  if (b.kind === 'circle') return Math.hypot(du, dv) - b.hu
  const ou = Math.abs(du) - b.hu
  const ov = Math.abs(dv) - b.hv
  return Math.hypot(Math.max(ou, 0), Math.max(ov, 0)) + Math.min(Math.max(ou, ov), 0)
}

/** 当前在场内（局部，留 margin）。 */
export function insideLocal(s: WgSite, u: number, v: number, margin = 0): boolean {
  return Math.abs(u) <= s.L - margin && Math.abs(v) <= s.H - margin
}

/**
 * 场外绕行：从场外点 from 走到场外点 to（都局部），线段若穿过围栏（外扩 pad 的矩形），
 * 依次试经过 1 个 / 2 个相邻外角，取最短且不穿场的折线。返回不含 from、含 to 的点列。
 */
export function aroundLocal(s: WgSite, from: XZ, to: XZ, pad = 1.3): XZ[] {
  const L = s.L + pad
  const H = s.H + pad
  const hits = (a: XZ, b: XZ) => segHitsRect(a, b, L - 0.05, H - 0.05)
  if (!hits(from, to)) return [to]
  const C: XZ[] = [
    [L, H],
    [-L, H],
    [-L, -H],
    [L, -H],
  ]
  let best: XZ[] | null = null
  let bestLen = Infinity
  const len = (pts: readonly XZ[]) => {
    let d = 0
    let p = from
    for (const q of pts) {
      d += Math.hypot(q[0] - p[0], q[1] - p[1])
      p = q
    }
    return d
  }
  const ok = (pts: readonly XZ[]) => {
    let p = from
    for (const q of pts) {
      if (hits(p, q)) return false
      p = q
    }
    return true
  }
  for (let i = 0; i < 4; i++) {
    const one: XZ[] = [C[i], to]
    if (ok(one) && len(one) < bestLen) {
      best = one
      bestLen = len(one)
    }
    for (const j of [(i + 1) % 4, (i + 3) % 4]) {
      const two: XZ[] = [C[i], C[j], to]
      if (ok(two) && len(two) < bestLen) {
        best = two
        bestLen = len(two)
      }
    }
  }
  return best ?? [to]
}

/** 线段与轴对齐矩形 |u| < hu、|v| < hv 是否相交（Liang–Barsky）。 */
export function segHitsRect(a: XZ, b: XZ, hu: number, hv: number): boolean {
  let t0 = 0
  let t1 = 1
  const du = b[0] - a[0]
  const dv = b[1] - a[1]
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }
  return clip(-du, a[0] + hu) && clip(du, hu - a[0]) && clip(-dv, a[1] + hv) && clip(dv, hv - a[1]) && t0 < t1
}
