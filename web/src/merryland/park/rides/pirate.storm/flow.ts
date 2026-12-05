import type { RideFlowConfig } from '../../mods/host.ts'

// 八角台两道闸分别朝东南（34°）及正南；操作亭在台面西侧。
const flow: RideFlowConfig = {
  load: [46.38, -26.92],
  unload: [43.7, -26.1],
  exit: [43.7, -23.9],
  camera: { mode: 'first', eyeY: 0, orbitM: 7 },
}

export default flow
