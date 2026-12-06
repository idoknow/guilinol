/**
 * 轰天雷（west.htl）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：塔是原地升降，运动包络 = 八角站台（外接圆 5.2 m）+ 背后操作区；盒按压缩后的 MLD_SITES.hongtianlei (208.3, −27.9)
 *   取：朝向 = 站台朝向 HTL_YAW（正面对入口支路端），局部 x ±5.4、z −5.4…+4.5（前沿只到 4.5：再往前就压到支路端路面，
 *   单测漏点 213.3, −28.0）。codex 机械值 (234.8, −100.3) 是压缩前坐标，罩在 75 m 外空地上，
 *   白白多出一圈 39 段栏。
 * - load：框架缺省推导值（站台前沿进站 1 m，在台面上；V2 配 loadY 站在台面上），写死给 seat.ts 走位用；往外挪到台阶前会落在支路端路面上，闸就生成不出来。
 * - 下客点 / 出口：缺省 = spec.exit（左前出站台阶外），出口通道回到支路端。
 * - 座位：片区 rides.ts 登记 seat.ts 的 htlSeat（按 slot 分空座 + 上台走位），这里不覆盖；相机第一人称，环绕 7 m。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: 207.86, z: -27.8, hw: 5.4, hd: 4.95, rot: 1.8063 },
  load: [211.36, -29.56],
  /** = seat.ts HTL_DECK（flow.ts 只许 type import，单测互锁）：上座点在台面上。 */
  loadY: 0.6,
  camera: { mode: 'first', eyeY: 0.05, orbitM: 7 },
}

export default flow
