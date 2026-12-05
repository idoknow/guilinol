import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: -139.6, z: -104.9, hw: 5, hd: 5, rot: -Math.PI / 4 },
  load: [-136.5453, -107.9547],
  unload: [-134.5371, -105.9465],
  exit: [-132.21, -104.44],
  // 纯数据供围合规划直接读取，插件入口在同一份配置上挂参观位姿。
  camera: { mode: 'first', eyeY: 0, orbitM: 2.2 },
}
export default flow
