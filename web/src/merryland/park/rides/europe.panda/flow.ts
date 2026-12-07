import type { RideFlowConfig } from '../../mods/host.ts'
import { ORBIT_TRAIL } from '../../ride-camera.ts'

/**
 * 环绕吊在行进方向后方（V2-CAMFIX）：走线转弯跟着转，不吊在墙外 / 厅外。
 * 视线避墙 viewClear 5 m（第二段 A，ride-camera）：螺旋坡上尾随方向 1–2 m 就是外塔壁，视线偏向塔心天井（坡道 / 中柱 / 上下层），不平视整面塔壁。
 * mods/host 的 camera 类型没有 viewClear：单独成对象再挂到 flow 上（同梦幻城堡），flow-session 原样透传给 ride-camera。
 */
const camera = { mode: 'first', eyeY: 0, orbitM: 2, orbitYaw: () => ORBIT_TRAIL, viewClear: 5 } as const

// blueCastle 压缩后的中心。正门两股人流沿台阶左右分行，出闸接门前支路。
const flow = {
  stationBox: { x: 17.2, z: -63.9, hw: 3.8, hd: 3.8 },
  load: [17.75, -60.25],
  unload: [16.55, -60.1],
  exit: [15.7, -57.9],
  camera,
} as const satisfies RideFlowConfig

export default flow
