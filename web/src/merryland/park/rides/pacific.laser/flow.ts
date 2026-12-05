import type { RideFlowConfig } from '../../mods/host.ts'

// 与 laserPool 木台共用压缩后的池心；木台宽 6 m、深 5.6 m。
const x = 99.295
const z = 83.859
const flow = {
  stationBox: { x, z, hw: 3, hd: 2.8 },
  load: [x + 1.8, z + 1],
  unload: [x - 1.3, z - 1],
  exit: [95.995, 80.859],
  camera: { mode: 'first', eyeY: 0, orbitM: 5 },
} as const satisfies RideFlowConfig

export default flow
