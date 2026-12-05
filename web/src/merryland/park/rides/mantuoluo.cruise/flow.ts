import type { RideFlowConfig } from '../../mods/host.ts'

// 压缩后的站台中心 (-44.68, -186.58)，23 × 4 m；沿用同源 cruisePier 占地。
const flow: RideFlowConfig = {
  load: [-45.63, -186.39],
  unload: [-43.67, -186.78],
  exit: [-53.01, -184.92],
  camera: { mode: 'first', eyeY: 0, orbitM: 4 },
}
export default flow
