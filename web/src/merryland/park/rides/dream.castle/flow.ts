import type { RideFlowConfig } from '../../mods/host.ts'

// 左右门洞分流，坐标为压缩后的园区米数。
const flow = {
  load: [225.95, -62.3],
  unload: [227.85, -62.3],
  exit: [228, -60],
  camera: { mode: 'first', eyeY: 0, orbitM: 3 },
} as const satisfies RideFlowConfig

export default flow
