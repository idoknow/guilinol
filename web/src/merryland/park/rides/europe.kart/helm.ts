/**
 * D式漂移 V2 大奖赛接管钩子（零 three）：片区 lands/europe/karts.ts 的 riderPose 每辆乘坐车先问 pose(k, t, out, v1u)。
 * - 返回 null / 钩子没挂 = 照旧走 V1 路线（行为一字不变）；
 * - 返回 true / false = 位姿已写进 out（true = 在跑，false = 停在车位 → V1 照旧给怠速抖）。
 * v1u = V1 这辆车本趟「出发后秒数」（不在 V1 行程里 = NaN）：插件据此认同班、对齐出发时刻、判断何时交还 V1。
 * 车身网格、第一人称座位、座上游客读的都是同一个 riderPose，所以人跟车走。
 */
import type { KartPose } from '../../lands/europe/kart.ts'

export type KartHelmPose = (k: number, t: number, out: KartPose, v1u: number) => boolean | null
/**
 * 背景绕圈车（P06b 让道 / 独跑陪跑）：karts.ts 画第 i 辆绕圈车前先问 racer(i, t, out)；null = 照 V1 kartPose。
 * 场景车手读的是同一份车矩阵，所以人跟车走。钩子没挂（或 karts.ts 还没接这一行）时大奖赛照旧把绕圈车当推不动的障碍。
 */
export type KartHelmRacer = (i: number, t: number, out: KartPose) => boolean | null

export const kartHelm: { pose: KartHelmPose | null; racer?: KartHelmRacer | null } = { pose: null, racer: null }
