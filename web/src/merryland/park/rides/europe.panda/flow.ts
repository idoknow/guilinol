import type { RideFlowConfig } from '../../mods/host.ts'
import { ORBIT_TRAIL } from '../../ride-camera.ts'

/**
 * 塔内镜头区（V2-CAMFIX 第二段 C，ride-camera zones）：塔轴 (17.2, −64.02)，螺旋坡眼位离轴 1.63 m、塔心横桥 0.43–0.87 m，
 * 入口平台 2.3 m、闸口 3.8 m —— 半径 2.0 m 只罩坡与横桥。
 * - first：塔内环绕改第一视角。厅宽约 5.8 m，臂任何方位都伸不出 1 m（遗留 1），环绕只剩满屏塔墙。
 * - aim 塔轴 × 0.5：坡上座位视线是螺旋切线，正对 2 m 外的角塔塔脚（满屏黄柱）；内收一半看斜穿大厅的最长视线（约 3.4 m）。
 *   横桥上眼位离轴 < 0.9 m 不偏（ride-camera AIM_NEAR0），过塔轴不甩头。
 * - pitch −0.12：头顶 0.5 m 就是上一层坡底 / 厅顶，略下看压掉顶上暗带。
 */
const camera = {
  mode: 'first',
  eyeY: 0,
  orbitM: 2,
  orbitYaw: () => ORBIT_TRAIL,
  zones: [{ x: 17.2, z: -64.02, r: 2.0, first: true, aim: [17.2, 0, -64.02], aimK: 0.5, pitch: -0.12 }],
} as const

// blueCastle 压缩后的中心。正门两股人流沿台阶左右分行，出闸接门前支路。
const flow = {
  stationBox: { x: 17.2, z: -63.9, hw: 3.8, hd: 3.8 },
  load: [17.75, -60.25],
  unload: [16.55, -60.1],
  exit: [15.7, -57.9],
  // 环绕吊在行进方向后方（V2-CAMFIX）：走线转弯跟着转，不吊在墙外 / 厅外；塔内见上
  camera,
} as const satisfies RideFlowConfig

export default flow
