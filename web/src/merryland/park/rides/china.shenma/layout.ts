/**
 * 神马影院 `china.shenma` 陈设锚点与彩蛋曲线（纯数据 + 纯函数，无 three，node 可测）。
 *
 * 两套坐标：
 * - 影院局部（与 lands/china/rides.ts `shenma()` 同一 place：原点 = 占地中心地面，+z = 正立面朝外；rot π → 正立面朝世界 −z 园路）。`hallToWorld` 换园区系。
 * - 迷宫系（queue-maze 规划出的迷宫框：o 角点，u 进深向，v 宽度向）。`mazeToWorld` 换园区系。
 * 迷宫框 / 牌坊是 planQueueMazes 现算结果的抄值（现算一次 > 1 s，不在插件里重跑）；shenma.test.mjs 守着两边一致。
 * 2026-12-04 动线框架合入后核过：压缩后占地 (148, 205.5)；围合上座点 (149.73, 196.09)、下客点 (140.52, 194.01)、出口闸 (145.81, 193.54)。
 */
import { MLD_SITES } from '../../../contract.ts'

export type XZ = readonly [number, number]

export const RIDE_ID = 'china.shenma'
export const MOD_LABEL = `mod:${RIDE_ID}`
export const SITE = MLD_SITES.shenma

/** 影院本体尺寸：与 lands/china/rides.ts `shenma()` 同数（台基顶 Y0、首层宽、正立面 zF、背墙 zB、银幕中心高 SY、银幕面 zbi）。 */
export const HALL = {
  Y0: 0.9,
  W1: 18,
  zF: 5.4,
  zB: -8.6,
  SY: 3.9,
  zbi: -8.24,
} as const

/**
 * 台基（影院局部系，中心 (0, cz)、半宽 hw / 半深 hd；lands/china/rides.ts `shenma()` 绘制）：后墙贴南城墙，后半落在中国城城台南缘放坡上，
 * 台基按占地最低地面下探（kits/legacy.ts sinkUnder），rides/ground.test 验底不悬空。
 */
export const HALL_BASE = { hw: 10, hd: 8.4, cz: -1.5 } as const

/** 影院局部 → 园区 (x, z)。 */
export function hallToWorld(lx: number, lz: number): XZ {
  const c = Math.cos(SITE.rot)
  const s = Math.sin(SITE.rot)
  return [SITE.x + lx * c + lz * s, SITE.z - lx * s + lz * c]
}

/** 园区点在不在影厅里（首层内墙围成的盒，留 0.2 m）。 */
export function inHall(x: number, z: number): boolean {
  const c = Math.cos(SITE.rot)
  const s = Math.sin(SITE.rot)
  const dx = x - SITE.x
  const dz = z - SITE.z
  const lx = dx * c - dz * s
  const lz = dx * s + dz * c
  return Math.abs(lx) < HALL.W1 / 2 - 0.2 && lz > HALL.zB + 0.2 && lz < HALL.zF - 0.2
}

/**
 * 排队迷宫框（planQueueMazes('china.shenma').frame 抄值）与牌坊。
 * 2026-12-10 重抄：中国城南长花池外移到 (124.0, 188.5) 后选址池变了，迷宫改落正门步行街西段——框近正（u ≈ +z）、进深 6、宽 14.52，
 * 牌坊在迷宫西端后角外（迷宫系 a 5.8、b 15.2）。旧抄值（斜 −22.5°）会把候场廊柱立在新队列上。
 */
export const MAZE = {
  o: [116.9090447, 196.13860478] as XZ,
  u: [0.03862468, 0.99925379] as XZ,
  v: [-0.99925379, 0.03862468] as XZ,
  depth: 6,
  width: 14.52,
} as const
export const ARCH: XZ = [101.70139961, 201.93031705]

/** 迷宫系 (a 沿 u 进深, b 沿 v 宽度) → 园区 (x, z)。a < 0 = 迷宫前缘外（临街）。 */
export function mazeToWorld(a: number, b: number): XZ {
  return [MAZE.o[0] + MAZE.u[0] * a + MAZE.v[0] * b, MAZE.o[1] + MAZE.u[1] * a + MAZE.v[1] * b]
}

/** 候场廊（迷宫上方遮阳）：柱立在迷宫外框栏线外 0.3 m，两坡青瓦顶（脊沿迷宫宽度向）。 */
export const GALLERY = {
  /** 柱位（迷宫系）：前后两排 × 三列。 */
  cols: [-0.3, MAZE.depth + 0.3].flatMap(a => [-0.3, MAZE.width / 2, MAZE.width + 0.3].map(b => [a, b] as const)),
  colR: 0.15,
  beamY: 3.0,
  eaveY: 3.2,
  ridgeY: 4.1,
  /** 前后出挑、两山出挑。 */
  overA: 0.45,
  overB: 0.45,
  /** 后檐下挂的四张片子海报（迷宫系 b）与宽高。 */
  posters: [1.2, 3.0, 4.9, 6.7] as const,
  posterW: 1.0,
  posterH: 1.3,
} as const

/** 出口 V2 钩子位：照片取件亭（出口闸外、入口支路西侧空地，正面朝支路散场人流）。首选点，落点由 index.ts 现算避让。 */
export const KIOSK_PREF: XZ = [143.6, 190.4]
export const KIOSK = { hw: 0.95, hd: 0.65 } as const
/** 彩蛋「玉麟飞天马」圣坛首选点（全园实测空地：距典藏亭 3.61 m、距园路 2.88 m、距出口通道 3.8 m，零穿插）。 */
export const HORSE_PREF: XZ = [140.0, 190.2]
export const HORSE_REACH_M = 2.6
export const PLINTH_H = 0.46

// ── 彩蛋曲线：银幕神马 ─────────────────────────────────────────────────────

/** 「神马都是浮云」：摸一下 → 0.5 s 缩成一团白云 → 云升起飘一圈 → 10 s 后落回变回马。 */
export const POOF_S = 10
const sm = (x: number) => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}
/** 摸后 τ 秒：马的缩放（1 = 原样，0 = 收成云）、云的缩放与离石座高度 / 水平漂移。 */
export function poof(tau: number): { horse: number; cloud: number; rise: number; drift: number } {
  if (!(tau >= 0) || tau >= POOF_S) return { horse: 1, cloud: 0, rise: 0, drift: 0 }
  const back = sm((tau - (POOF_S - 0.8)) / 0.8)
  const horse = Math.max(1 - sm(tau / 0.5), back)
  const cloud = sm((tau - 0.2) / 0.5) * (1 - back)
  const rise = 0.3 + 1.3 * sm((tau - 0.3) / 2.2) * (1 - sm((tau - (POOF_S - 2.2)) / 1.6))
  const drift = Math.sin((tau / POOF_S) * Math.PI * 2) * 0.6
  return { horse, cloud, rise, drift }
}

/** 片中神马从银幕跃出、掠过观众头顶再回银幕：进厅后 hallT 秒 [起, 长]。 */
export const FLY = { t0: 14.5, d: 6.5 } as const
/**
 * 厅内飞行（影院局部）：u ∈ [0, 1]：银幕前 → 竖长圈掠过座排头顶 → 后横道上空折返 → 回银幕。
 * 返回 [lx, ly, lz, yaw(局部，马头朝向)]；u 超出 [0, 1] = null（不在片里飞）。
 */
export function flyAt(u: number): [number, number, number, number] | null {
  if (!(u >= 0 && u <= 1)) return null
  const zS = HALL.zbi + 0.6
  const zEnd = 3.0
  const ang = u * Math.PI * 2
  const z = zS + (zEnd - zS) * (1 - Math.cos(ang)) * 0.5
  const x = Math.sin(ang) * 2.4
  const y = HALL.Y0 + HALL.SY - 0.6 + Math.sin(Math.PI * u) * 0.7
  const dz = (zEnd - zS) * Math.sin(ang) * 0.5
  const dx = Math.cos(ang) * 2.4
  return [x, y, z, Math.atan2(dx, dz)]
}
