import type { RideFlowConfig } from '../../mods/host.ts'
import { ORBIT_TRAIL } from '../../ride-camera.ts'

// blueCastle 压缩后的中心。正门两股人流沿台阶左右分行，出闸接门前支路。
const flow = {
  stationBox: { x: 17.2, z: -63.9, hw: 3.8, hd: 3.8 },
  load: [17.75, -60.25],
  unload: [16.55, -60.1],
  exit: [15.7, -57.9],
  // 环绕吊在行进方向后方（V2-CAMFIX）：走线转弯跟着转，不吊在墙外 / 厅外
  camera: { mode: 'first', eyeY: 0, orbitM: 2, orbitYaw: () => ORBIT_TRAIL },
} as const satisfies RideFlowConfig

export default flow
