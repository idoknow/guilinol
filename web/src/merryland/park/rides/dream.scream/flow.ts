/**
 * 惊声尖叫（dream.scream）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：摆锤真实位置 = 压缩后 MLD_SITES.screamSwing (201.4, −65.15)，整台朝园路 ry = 5.8905、后退 3 m，
 *   盒心 = 枢轴正下方 (202.55, −67.92)。hw 9.0 罩双 A 字架脚（±8.5 m，柱半径 0.95）；hd 7.8 罩前后上客台与台阶。
 *   西侧再外扩就压主路与套圈之间的巡游车道；座环摆出 9 m 以外时已在 4.5 m 以上（头顶），不必罩。codex 机械值 (242.5, −154.8) 是压缩前坐标，罩在 90 m 外空地上。
 * - load：前台入口台阶脚（place 局部 (2.6, 4.75)），seat.ts 从这里走台阶上台、跨进座位。
 * - unload：前台西端出口台阶脚（place 局部 (−3.8, 4.75)），下台直走出口通道回园路。
 * - exit：V2-E 起出口从下客点朝东北出到尖叫支路（≈ (200.7, −58.4)）。默认出口 spec.exit 朝西南斜出到 (191.6, −59.1)，
 *   正好卡在套圈东角与尖叫西栏之间，梦幻巡游东移后彩车和队形圈要从这道口子拐上台南空场，让开。
 * - 座位：片区 rides.ts 登记 seat.ts 的 screamSeat（24 座按 slot 分座 + 台阶走位 + 防晕视线），这里不覆盖；
 *   相机第一人称、眼位抬 0.12 m 越过过肩护杠，环绕 12.2 m（框住整台 30 m 大摆锤摆动面）。
 *   下客走线 screamUnseatPath / 环绕首选角 screamOrbitYaw 在 seat.ts 导出（本文件保持纯数据），由 index.ts 挂到 mod.flow。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: 202.55, z: -67.92, hw: 9.0, hd: 7.8, rot: 5.8905 },
  load: [201.98, -59.77],
  unload: [196.07, -62.22],
  exit: [201.6, -56.6],
  camera: { mode: 'first', eyeY: 0.12, orbitM: 12.2 },
}

export default flow
