/**
 * 海盗船（pirate.ship）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：船体低位扫掠包络。摆幅 70°、枢轴 23.8 m（K = 1.4）：船身离地 < 2.4 m 的部分只在 |x| ≤ 9.0 m 内，
 *   再罩两舷摆臂（hd 3.4）；更外侧的扫掠都在 2.4 m 以上（头顶），不必围；西端再外扩会吞进出口通道（单测漏点 71.9, −26.1）。
 *   坐标用压缩后的 MLD_SITES.pirateShip（82, −28）；原机械值（88.8, −90）是压缩前坐标，罩在了别处空地上。
 * - load：上座点 = 南侧高台下上客闸后（框架缺省推导值，写死给 seat.ts 走台阶用）。南台阶上船。
 * - V2 下船走北台（与南侧上客线分开）：stations = 北台西端台阶 + 平台口块（局部 x −9.7…−2.3、z −6.75…−5.35），
 *   unload = 北台阶脚（局部 (−9.6, −5.95)）= seat.ts SHIP_UNSEAT_EXIT；下客点落在这块上，出口通道从台阶脚沿西端往南回园路，
 *   不再从船与高台之间的空隙斜下（旧版隐形坡）。南侧台阶脚出不去：迷宫牌坊到园路的公共引道横在它和园路之间。
 * - 座位：片区 rides.ts 登记 seat.ts 的 shipSeat（按 slot 分空座 + 台阶走位），这里不覆盖；相机抬 0.2 m 越过压腿杠。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: 82, z: -28, hw: 9.4, hd: 3.4, rot: 0 },
  load: [83.43, -24.19],
  stations: [{ x: 76.0, z: -34.05, hw: 3.7, hd: 0.7, rot: 0 }],
  unload: [72.4, -33.95],
  camera: { mode: 'first', eyeY: 0.2, orbitM: 7 },
}

export default flow
