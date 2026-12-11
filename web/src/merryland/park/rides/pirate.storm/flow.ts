/**
 * 惊涛骇浪（pirate.storm）乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - 设备中心 MLD_SITES.stormWaves（压缩后 43.7, −30.9），台面 R 5.4 × 0.6 m；上客闸朝 34°、出口闸朝 0°。
 * - load / unload 都在台面上（闸内 r 4.8）：loadY 0.6 让过闸末段平缓上台、站在台面等；上下座走台沿走道（seat.ts）。
 * - 座位：片区 lands/pirate/rides.ts 登记 ./seat.ts 的 stormSeat（按 slot 分 6 舱 × 4 座 + 走道走位 + 防晕视线）。
 * - 相机：插件 index.ts 覆盖为环绕（吊在骑手正前回看），C 切第一视角；单排朝外座，第一视角前方没有前排后脑勺，eyeY 0。
 *   zones：第一视角在台面一圈内按视线空旷距离偏到开阔处（座舱朝外随转，个别停转角正对邻楼）。
 */
import type {RideFlowConfig} from '../../mods/host.ts'

/** zones 由 ride-camera 读（RideFlowConfig 的 camera 类型没列它，拆常量免多余属性检查，同其他项目写法）。 */
const camera = {
  mode: 'first',
  eyeY: 0,
  orbitM: 5,
  zones: [{x: 43.7, z: -30.9, r: 6.5, clear: 8}],
} as const

const flow: RideFlowConfig = {
  load: [46.38, -26.92],
  unload: [43.7, -26.1],
  exit: [43.7, -23.9],
  loadY: 0.6,
  camera,
}

export default flow
