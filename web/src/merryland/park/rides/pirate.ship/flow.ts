/**
 * 海盗船（pirate.ship）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：船体低位扫掠包络。摆幅 70°、枢轴 23.8 m（K = 1.4）：船身离地 < 2.4 m 的部分只在 |x| ≤ 9.0 m 内，
 *   再罩两舷摆臂（hd 3.4）；更外侧的扫掠都在 2.4 m 以上（头顶），不必围；西端再外扩会吞进出口通道（单测漏点 71.9, −26.1）。
 *   坐标用压缩后的 MLD_SITES.pirateShip（82, −28）；原机械值（88.8, −90）是压缩前坐标，罩在了别处空地上。
 * - load：上座点 = 南侧高台下上客闸后（框架缺省推导值，写死给 seat.ts 走台阶用）。
 * - 座位：片区 rides.ts 登记 seat.ts 的 shipSeat（按 slot 分空座 + 台阶走位），这里不覆盖；相机抬 0.2 m 越过压腿杠。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: 82, z: -28, hw: 9.4, hd: 3.4, rot: 0 },
  load: [83.43, -24.19],
  camera: { mode: 'first', eyeY: 0.2, orbitM: 7 },
}

export default flow
