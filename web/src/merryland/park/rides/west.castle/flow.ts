import type { RideFlowConfig } from '../../mods/host.ts'

// 圆形场地已含跌水池前场；站台盒只补后排城堡两角。
const flow: RideFlowConfig = {
  stationBox: { x: 219.74, z: 55.74, hw: 10.6, hd: 5.6, rot: Math.PI / 4 },
  load: [225, 68],
  unload: [220.7, 68.2],
  exit: [221, 71.2],
  camera: { mode: 'first', eyeY: 0, orbitM: 1.5 },
}
export default flow
