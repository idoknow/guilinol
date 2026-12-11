import type { RideFlowConfig } from '../../mods/host.ts'
import { ORBIT_TRAIL } from '../../ride-camera.ts'

// 压缩后的树屋、楼梯与池岸。座位由 waterWorld 用实际建造矩阵登记。
const flow: RideFlowConfig = {
  stationBox: { x: 285.3, z: -55.35, hw: 10.5, hd: 12, rot: 0 },
  load: [275.82, -53.875],
  unload: [276.97, -54.335],
  // 出口落台阶脚支路端（lands/dream/spec.ts WATER_EXIT 同值）：前坪被排队迷宫占满，原西墙出口 (274, −55.72) 压在迷宫上。
  exit: [270.6, -46],
  // 环绕吊在行进方向后方（V2-CAMFIX）：走线转弯跟着转，不吊在墙外 / 厅外
  camera: { mode: 'first', eyeY: 0, orbitM: 4.4, orbitYaw: () => ORBIT_TRAIL },
}
export default flow
