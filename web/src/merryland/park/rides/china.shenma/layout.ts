/**
 * 神马影院 `china.shenma` 陈设锚点（纯数据 + 纯函数，无 three）。
 *
 * 两套坐标：
 * - 影院局部（与 lands/china/rides.ts `shenma()` 同一 place：原点 = 占地中心地面，+z = 正立面朝外）。`hallToWorld` 换园区系。
 * - 迷宫系（queue-maze 规划出的迷宫框：o 角点，u 进深向，v 宽度向）。`mazeToWorld` 换园区系。
 * 迷宫框是 planQueueMazes 现算结果的抄值（现算一次 > 1 s，不在插件里重跑）；`shenma.test.mjs` 守着两边一致。
 */
import { MLD_SITES } from '../../../contract.ts'

export type XZ = readonly [number, number]

export const SITE = MLD_SITES.shenma

/** 影院本体尺寸：与 lands/china/rides.ts `shenma()` 同数（台基顶 Y0、首层宽深、墙厚、正立面 zF、檐柱线 zc、踏步起点 zP、腰檐出挑 OV）。 */
export const HALL = {
  Y0: 0.9,
  W1: 18,
  D1: 14,
  ZC: -1.6,
  H1: 5.6,
  T: 0.35,
  zF: 5.4,
  zB: -8.6,
  zc: 6.45,
  zP: 6.9,
  OV: 1.5,
  /** 正门半宽、檐柱 x。 */
  doorHalf: 1.6,
  columnsX: [-8.4, -5.0, -2.2, 2.2, 5.0, 8.4] as const,
  /** 侧出口门 x（= clamp(exit 局部 x, 4.4, W1/2 − 1.6)）。 */
  exitDoorX: 7.4,
} as const

/** 影院局部 → 园区 (x, z)。 */
export function hallToWorld(lx: number, lz: number): XZ {
  const c = Math.cos(SITE.rot)
  const s = Math.sin(SITE.rot)
  return [SITE.x + lx * c + lz * s, SITE.z - lx * s + lz * c]
}

/** 影院局部朝向 → 园区 yaw（kit T() 的 ry）。 */
export const hallYaw = (ry: number): number => SITE.rot + ry

/** 排队迷宫框（planQueueMazes('china.shenma').frame 抄值）与牌坊。 */
export const MAZE = {
  o: [141.29, 180.03] as XZ,
  u: [0, -1] as XZ,
  v: [-1, 0] as XZ,
  depth: 6,
  width: 7.92,
} as const
export const ARCH: XZ = [134.03, 180.93]

/** 迷宫系 (a 沿 u 进深, b 沿 v 宽度) → 园区 (x, z)。a < 0 = 迷宫前缘外（临街）。 */
export function mazeToWorld(a: number, b: number): XZ {
  return [MAZE.o[0] + MAZE.u[0] * a + MAZE.v[0] * b, MAZE.o[1] + MAZE.u[1] * a + MAZE.v[1] * b]
}

// ── 候场廊（迷宫上方遮阳）：6 柱立在迷宫外框栏线上，两坡琉璃顶 ──

export const GALLERY = {
  /** 柱位（迷宫系）：前后两排 × 三列。 */
  cols: [0, MAZE.depth].flatMap(a => [0, MAZE.width / 2, MAZE.width].map(b => [a, b] as const)),
  colR: 0.16,
  /** 额枋顶 / 檐口 / 正脊高（离地）。 */
  beamY: 3.1,
  eaveY: 3.3,
  ridgeY: 4.35,
  /** 前后出挑、两山出挑。 */
  overA: 0.35,
  overB: 0.4,
} as const

// ── 临街海报栏（迷宫前缘外、牌坊东侧那一跨，正面朝街）：彩蛋触发点 ──

export const STREET_BOARD = {
  /** 迷宫系：a = 前缘外 0.22 m，b 跨 [1.6, 3.7]。 */
  a: -0.22,
  b0: 1.6,
  b1: 3.7,
  /** 板面离地 [y0, y1]。 */
  y0: 1.0,
  y1: 2.45,
} as const
/** 海报栏正面朝向（园区 yaw，朝街 = +z）。 */
export const STREET_BOARD_YAW = 0
/** 站在这里按 F 看海报（板前 1.1 m，临街人行面）。 */
export const STREET_BOARD_SPOT: XZ = (() => {
  const [x, z] = mazeToWorld(STREET_BOARD.a, (STREET_BOARD.b0 + STREET_BOARD.b1) / 2)
  return [x, z + 1.1]
})()
export const STREET_BOARD_REACH_M = 2.2

// ── 迷宫后排海报墙（后缘栏外、朝迷宫里）：排队时看的 4 张片子 ──

export const BACK_WALL = { a: MAZE.depth + 0.12, posters: [1.15, 2.8, 5.12, 6.77], w: 1.0, h: 1.4, y0: 1.35 } as const

// ── 门廊：正门红毯 + 黄铜隔离柱（影院局部） ──

export const CARPET = {
  half: 1.1,
  /** 地面段终点（踏步脚外）。 */
  zEnd: 10.15,
  stanchionX: 1.4,
  stanchionZ: [9.05, 10.05] as const,
} as const

/** 门柱告示牌（「今日放映」，挂在正门观众右手那根檐柱正面）。 */
export const NOTICE = { lx: 2.2, y: 1.75 } as const

/** 检票台（上客闸旁、红毯左前）：影院局部 (lx, lz, ry)，正面朝上客点（局部 +x 偏外）。 */
export const PODIUM = { lx: -3.35, lz: 10.55, ry: Math.PI / 2 - 0.3 } as const

// ── 出口 V2 钩子位：古装照相取件亭（出口闸外、园路支线西侧，正面朝散场人流） ──

export interface ExitHook {
  readonly kind: 'photo-pickup'
  readonly x: number
  readonly z: number
  /** 正面朝向（园区 yaw）。 */
  readonly yaw: number
  readonly note: string
}

export const SHENMA_EXIT_HOOK: ExitHook = {
  kind: 'photo-pickup',
  x: 143.7,
  z: 190.3,
  yaw: Math.PI / 2,
  note: 'V2：散场照片取件（古装照相亭）。V1 占位：亭身 + 照片展板 + 盔甲衣架，柜台不营业。',
}

/** 取件亭占地半宽 / 半深（亭局部 x / z）。 */
export const KIOSK = { hw: 0.95, hd: 0.65 } as const
