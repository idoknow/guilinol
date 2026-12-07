import type { RideFlowConfig } from '../../mods/host.ts'
import { ORBIT_TRAIL } from '../../ride-camera.ts'

// 左右门洞分流，坐标为压缩后的园区米数。
const flow = {
  load: [225.95, -62.3],
  unload: [227.85, -62.3],
  exit: [228, -60],
  // 环绕吊在行进方向后方（V2-CAMFIX）：走线转弯跟着转，不吊在墙外 / 厅外
  camera: { mode: 'first', eyeY: 0, orbitM: 3, orbitYaw: () => ORBIT_TRAIL },
} as const satisfies RideFlowConfig

export default flow
