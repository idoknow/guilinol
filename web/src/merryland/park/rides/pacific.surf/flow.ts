import type { RideFlowConfig } from '../../mods/host.ts'

// 规划系实站台约在 (114, 14.5)；旧机械盒 (98, 9) 落在空地。艇靠岸段另纳入站台边缘。
const flow: RideFlowConfig = {
  stationBox: { x: 112, z: 19, hw: 5, hd: 6, rot: 0 },
  load: [112, 20],
  unload: [118, 15],
  exit: [122, 20],
  camera: { mode: 'first', eyeY: 0.04, orbitM: 5.5 },
}

export default flow
