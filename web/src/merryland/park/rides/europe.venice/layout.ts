/**
 * 威尼斯商店布局与逛店路线（纯函数，无重依赖，单测直接 import；绘制在 dress.ts / index.ts，座位在 seat.ts）。
 *
 * 局部系：原点 = 商店占地中心，+z = 临街正面（门在 lz = hd），+x = 右。世界 = localToWorld(site.x, site.z, ry, lx, lz)。
 * 内壳：|lx| ≤ INNER_HW，|lz| ≤ INNER_HD（比占地外墙内缩 0.2 m，内衬画在这一圈）。
 */
export type XZ = readonly [number, number]

export const RIDE_ID = 'europe.venice'
export const MOD_LABEL = `mod:${RIDE_ID}`
export const HIDE_M = { desktop: 70, mobile: 40 } as const
export const CAPACITY = 12
/** 逛店总时长：与旧会话 clamp(cycleS × 0.6, 18, 40) 一致（cycleS = 45）。 */
export const TOUR_S = Math.min(40, Math.max(18, 45 * 0.6))
export const EYE = 1.62
export const FLOOR_Y = 0.12
export const CEIL_Y = 6.4

export interface Frame {
  readonly x: number
  readonly z: number
  /** 正面朝向（frontToRoad 结果，同 landmarks）。 */
  readonly ry: number
  readonly hw: number
  readonly hd: number
}

export const innerHW = (f: Frame) => f.hw - 0.2
export const innerHD = (f: Frame) => f.hd - 0.2
/** 门洞（前内墙缺口）半宽。 */
export const DOOR_HW = 1.5

export function toWorld(f: Frame, lx: number, lz: number): XZ {
  const c = Math.cos(f.ry)
  const s = Math.sin(f.ry)
  return [f.x + lx * c + lz * s, f.z - lx * s + lz * c]
}

export function toLocal(f: Frame, wx: number, wz: number): XZ {
  const c = Math.cos(f.ry)
  const s = Math.sin(f.ry)
  const dx = wx - f.x
  const dz = wz - f.z
  return [dx * c - dz * s, dx * s + dz * c]
}

/** 在店里（含门廊 1.8 m）：内壳显示用。 */
export function nearShop(f: Frame, wx: number, wz: number): boolean {
  const [lx, lz] = toLocal(f, wx, wz)
  return Math.abs(lx) < f.hw + 0.3 && lz > -f.hd - 0.3 && lz < f.hd + 1.8
}

// ── 陈设盒（局部系，(cx, cz, 半宽, 半深)）：路线避让 / 单测用 ─────────────────
export type Box2 = readonly [cx: number, cz: number, hw: number, hd: number]
export const SHOW_L: Box2 = [-3.55, 2.85, 0.85, 0.42]
export const SHOW_R: Box2 = [3.55, 2.85, 0.85, 0.42]
export const SHELF_L: Box2 = [-4.0, -0.5, 0.3, 1.95]
export const SHELF_R: Box2 = [4.0, -1.2, 0.3, 1.4]
export const COUNTER: Box2 = [0.6, -2.4, 2.1, 0.36]
export const PLINTH: Box2 = [2.5, 0.9, 0.45, 0.45]
export const OBSTACLES: readonly Box2[] = [SHOW_L, SHOW_R, SHELF_L, SHELF_R, COUNTER, PLINTH]

export interface Key {
  readonly t: number
  readonly p: XZ
  /** 视点（lx, lz, 高度）。 */
  readonly look: readonly [number, number, number]
}

/**
 * 路线：门前 → 进门 → 橱窗 → 货架 → 柜台 → 原门出（终点 = spec.exit = 门前 5 m，endRide 落地不瞬移）。
 * look 构图：进门第一帧微仰扫过大吊灯与运河水镜 → 左前橱窗 → 左侧面具展廊 → 后方总督圣坛 → 右侧星火熔炉 → 出门。
 * 前两角斜壁龛封死 |lx|>2.75 && lz>1.1（外部圆塔区），橱窗视点瞄墙内 (-2.7, 2.6) 展台，绝不怼墙角。
 */
export const KEYS: readonly Key[] = [
  { t: 1.6, p: [0, 5.2], look: [0, 1.8, 2.5] },
  { t: 3.6, p: [0, 3.3], look: [0, 0.1, 3.2] },
  { t: 5.2, p: [-0.7, 1.9], look: [-2.7, 2.6, 1.5] },
  { t: 9.6, p: [-1.2, 1.5], look: [-2.7, 2.6, 1.4] },
  { t: 11.6, p: [-1.7, 0.5], look: [-4.0, 0.2, 1.8] },
  { t: 16.0, p: [-1.7, -0.9], look: [-4.0, -1.5, 1.5] },
  { t: 18.4, p: [0.2, -0.6], look: [0.4, -2.4, 2.0] },
  { t: 22.0, p: [0.5, -0.6], look: [2.2, -1.6, 1.6] },
  { t: 23.4, p: [0.2, 1.2], look: [3.3, -0.55, 1.5] },
  { t: 24.8, p: [0, 3.4], look: [0, 7, 1.7] },
  { t: TOUR_S, p: [0, 5.0], look: [0, 9, 1.5] },
]

/** 工坊沉浸模式多机位相机锚点（商店局部系）。 */
export interface WorkshopCam {
  readonly eye: readonly [number, number, number]
  readonly look: readonly [number, number, number]
  readonly fov: number
}

export const WORKSHOP_CAMS: Readonly<Record<'overview' | 'furnace' | 'altar' | 'canal', WorkshopCam>> = {
  // 大厅全景（配合 interiorGroup.position.y = +0.42 越过室外地形拱起）：同步尽收璀璨大吊灯、星夜穹顶、2.1m 碧蓝大运河、里亚托桥、贡多拉、圣坛与熔炉！
  overview: { eye: [-0.35, 2.86, 2.82], look: [0.22, 1.72, -1.75], fov: 56 },
  // 星火熔炉特写：正对高台大炉口熊熊熔岩与膨胀吹管液球，炉火稳落黄金右 1/3！
  furnace: { eye: [0.62, 2.04, 0.88], look: [2.75, 1.80, -0.68], fov: 40 },
  // 总督圣坛 360° 鉴赏与揭幕大片机位：微退完整框进白石深蓝圣坛基座 + 黄金展托盘 + 完整羽冠实体雕塑，绝不裁顶！
  altar: { eye: [0.0, 2.38, 0.18], look: [0.0, 2.10, -2.25], fov: 42 },
  // 运河水镜与黑金贡多拉赏景
  canal: { eye: [-1.45, 2.58, 1.65], look: [0.25, 1.14, -0.45], fov: 50 },
}

/** 商店局部 (lx, ly, lz) → 世界 (x, gy + ly, z)。 */
export function localPos3(f: Frame, gy: number, lx: number, ly: number, lz: number): [number, number, number] {
  const [x, z] = toWorld(f, lx, lz)
  return [x, gy + ly, z]
}

/** 店内站位错开（局部偏移，slot 0 = 本机玩家零偏移）：3 排 × 4 列的松散队形，远离柜台与货架。 */
export const SLOT_OFFSETS: readonly XZ[] = [
  [0, 0], [0.6, 0], [-0.6, 0], [0, -0.55],
  [0.6, -0.55], [-0.6, -0.55], [1.2, 0], [-0.9, 0.55],
  [0.9, 0.55], [0, 0.55], [1.2, -0.55], [-1.2, 0],
]

/** 停靠权重：门廊 / 过门为 0（单人过门不挤），店内各站为 1。 */
export function stopWeight(u: number): number {
  const ramp = (a: number, b: number, x: number) => Math.min(1, Math.max(0, (x - a) / (b - a)))
  return ramp(3.6, 5.2, u) * (1 - ramp(22.0, 23.4, u))
}

const ease = (x: number) => x * x * (3 - 2 * x)
const mix = (a: number, b: number, w: number) => a + (b - a) * w

export interface Pose {
  readonly lx: number
  readonly lz: number
  readonly look: readonly [number, number, number]
  /** 眼高（相对地面）。 */
  readonly eye: number
}

/** 逛店位姿（局部系）。u = 开始后秒；from = 玩家按 F 时的位置（局部，无则直接从门前起步）。 */
export function tourPose(u: number, slot = 0, from?: XZ | null): Pose {
  const uu = Math.min(TOUR_S, Math.max(0, u))
  const k0 = KEYS[0]
  const start: XZ = from && Math.hypot(from[0] - k0.p[0], from[1] - k0.p[1]) < 14 ? from : k0.p
  let pa: XZ = start
  let la: readonly [number, number, number] = [start[0] * 0.5, k0.look[1], k0.look[2]]
  let ta = 0
  let kb = k0
  for (let i = 0; i < KEYS.length; i++) {
    if (uu <= KEYS[i].t || i === KEYS.length - 1) {
      kb = KEYS[i]
      break
    }
    pa = KEYS[i].p
    la = KEYS[i].look
    ta = KEYS[i].t
  }
  const w = ease(Math.min(1, Math.max(0, (uu - ta) / Math.max(1e-6, kb.t - ta))))
  const off = SLOT_OFFSETS[((slot % CAPACITY) + CAPACITY) % CAPACITY]
  const sw = stopWeight(uu)
  return {
    lx: mix(pa[0], kb.p[0], w) + off[0] * sw,
    lz: mix(pa[1], kb.p[1], w) + off[1] * sw,
    look: [mix(la[0], kb.look[0], w), mix(la[1], kb.look[1], w), mix(la[2], kb.look[2], w)],
    eye: EYE,
  }
}

/** 面具展架候选（门前两侧靠立面，局部）；取第一个没被占的。 */
export const STAND_SPOTS: readonly XZ[] = [[-3.5, 5.0], [3.5, 5.0], [-5.4, 4.6], [5.4, 4.6], [-3.5, 6.0], [3.5, 6.0]]

export function chooseStand(f: Frame, blocked: (x: number, z: number, r: number) => boolean): { x: number; z: number; lx: number; lz: number } {
  for (const [lx, lz] of STAND_SPOTS) {
    const [x, z] = toWorld(f, lx, lz)
    if (!blocked(x, z, 0.7)) return { x, z, lx, lz }
  }
  const [lx, lz] = STAND_SPOTS[2]
  const [x, z] = toWorld(f, lx, lz)
  return { x, z, lx, lz }
}

export const MASK_COLORS = [0xc8452f, 0x2f5fa8, 0x3e8e5a, 0xf0c030] as const
export const MASK_TOASTS = [
  '换上一副绛红面具：威尼斯狂欢节开场',
  '换成靛蓝面具',
  '换成翠绿面具',
  '金面具！展架上这副镶金边的狂欢节面具，只有威尼斯商店才有',
] as const
export const MASK_GOLD_AT = MASK_COLORS.length
