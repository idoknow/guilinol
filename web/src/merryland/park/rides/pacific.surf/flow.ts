import type { RideFlowConfig } from '../../mods/host.ts'

// 规划系实站台约在 (114, 14.5)；旧机械盒 (98, 9) 落在空地。艇靠岸段另纳入站台边缘。
const flow: RideFlowConfig = {
  stationBox: { x: 113.1, z: 15, hw: 5.9, hd: 6.5, rot: 0 },
  load: [110.8, 16],
  unload: [111, 14],
  exit: [122, 20],
  camera: { mode: 'first', eyeY: 0.04, orbitM: 5.5 },
}

export default flow
