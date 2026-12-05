import type { RideFlowConfig } from '../../mods/host.ts'

/** Dock on west bank: MLD_SITES.laserPool = (126, 46, r=13), dock pivot = (111.8, 45.6). */
const flow: RideFlowConfig = {
  stationBox: { x: 112.8, z: 45.2, hw: 4.2, hd: 3.8 },
  load: [110.4, 45.6],
  unload: [110.4, 44.7],
  exit: [109.5, 42.6],
  camera: { mode: 'first', eyeY: 0, orbitM: 5 },
}

export default flow
