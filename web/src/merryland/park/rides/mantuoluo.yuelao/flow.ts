import type { RideFlowConfig } from '../../mods/host.ts'
import { ORBIT_TRAIL } from '../../ride-camera.ts'

// 压缩后阁心，正面朝 +z，东面朝 +x。
const x = -80.3
const z = -165.2
export default {
  stationBox: { x, z, hw: 4.6, hd: 4.6 },
  load: [x, z + 3.15],
  unload: [x + 5.28, z + 1.65],
  exit: [x + 4.6, z + 8.7],
  // 环绕吊在行进方向后方（V2-CAMFIX）：走线转弯跟着转，不吊在墙外 / 厅外
  camera: { mode: 'first', eyeY: 0, orbitM: 3.2, orbitYaw: () => ORBIT_TRAIL },
} as const satisfies RideFlowConfig
