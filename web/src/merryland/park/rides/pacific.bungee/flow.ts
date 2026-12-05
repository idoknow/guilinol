import type { RideFlowConfig } from '../../mods/host.ts'

// SCALE-PLAN 压缩后站点为 (79.60, 44.20)；塔支撑延伸到局部 z=-26，包络中心沿塔轴后移。
const flow: RideFlowConfig = {
  stationBox: { x: 70.9, z: 40.6, hw: 9, hd: 18, rot: 1.1781 },
  stations: [{ x: 102.1, z: 58.3, hw: 3.2, hd: 1.5 }],
  load: [85.7, 44],
  unload: [102.1, 58.3],
  camera: { mode: 'first', eyeY: 0, orbitM: 7 },
}

export default flow
