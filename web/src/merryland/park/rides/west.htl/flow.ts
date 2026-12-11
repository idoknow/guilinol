/**
 * 轰天雷（west.htl）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：塔是原地升降，运动包络 = 八角站台（外接圆 5.2 m，由占地圆外扩罩住）+ 背后操作区 + 座架；盒按压缩后的
 *   MLD_SITES.hongtianlei (208.3, −27.9) 取：朝向 = 站台朝向 HTL_YAW（正面对入口支路端），局部 x ±5.4、z −5.4…+3.2。
 *   V2 前沿从 4.5 收到 3.2（前排座 + 垂腿到 2.9）：左前台阶改上客后入口 E 在台阶脚 (−4.0, 4.0)，盒的左前角罩住公共排队端，
 *   单测漏点 213.3, −23.9。codex 机械值 (234.8, −100.3) 是压缩前坐标，罩在 75 m 外空地上，白白多出一圈 39 段栏。
 * - V2 台阶互换（旧版左前台阶下客，出口通道横穿上客引道）：左前台阶上客、正前台阶下客。
 * - load：上座点 = 左前台阶内侧台面（局部 (−2.9, 2.9)），loadY 站在台面上；写死给 seat.ts 走位用。
 * - unload：正前台阶左侧台阶外地面（局部 (−2.7, 5.5)）= seat.ts HTL_UNSEAT_EXIT（单测互锁）；出口通道从这里回支路端，
 *   与左前台阶的上客线 / 引道零交叉。spec.exit 同步挪到局部 (−3.2, 8.4)。
 * - 座位：片区 rides.ts 登记 seat.ts 的 htlSeat（按 slot 分空座 + 上台走位），这里不覆盖；相机第一人称，环绕 7 m。
 * - autoUnseatS：停稳 8 s 自动离座，小于停站窗 14.12 s，不会被连坐。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: 207.2296, z: -27.6486, hw: 5.4, hd: 4.3, rot: 1.8063 },
  load: [211.7967, -25.7569],
  unload: [214.2782, -26.5581],
  /** = seat.ts HTL_DECK（flow.ts 只许 type import，单测互锁）：上座点在台面上。 */
  loadY: 0.6,
  camera: { mode: 'first', eyeY: 0.05, orbitM: 7 },
  /**
   * 停稳 8 s 不按 F 就自动起身下台：停站窗只有 14.12 s（timing.ts HTL_CYCLE − HTL_END），框架缺省 AUTO_UNSEAT_S 20 s
   * 比它长，玩家不按离座会被连坐下一趟。8 s 够看落地票根，再留约 6 s 起身走出座位区（unseat.test.mjs 互锁）。
   */
  autoUnseatS: 8,
}

export default flow
