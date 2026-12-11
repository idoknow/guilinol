import type { RideFlowConfig } from '../../mods/host.ts'
import { ORBIT_TRAIL } from '../../ride-camera.ts'

const K = { x: 1.7, z: 4.1 } as const
const flow: RideFlowConfig = {
  stationBox: { x: K.x, z: K.z, hw: 26, hd: 10, rot: 0 },
  load: [K.x + 2.8, K.z - 9.75],
  unload: [K.x + 5.9, K.z - 9.7],
  exit: [K.x + 10.5, K.z - 11.8],
  // 12-10 自查：默认车后跟拍（吊臂跟行进方向，漂移甩尾时镜头不跟着车头甩进护墙，看得到自己的车怎么漂）；C 仍可切第一人称
  camera: { mode: 'orbit', eyeY: 0, orbitM: 4.4, orbitYaw: () => ORBIT_TRAIL },
  // 车回车位停稳 3 s 自动离座（框架缺省 20 s，干坐）
  autoUnseatS: 3,
}
export default flow
