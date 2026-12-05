/**
 * 极限旋转（china.spin）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：不填。已核压缩后占地 MLD_SITES.extremeSpin = (220.6, 155.6) hw 20 × hd 5.5（rot 0.984），
 *   就是 lands/china/rides.ts 画 U 轨 / 站台的那个 place 系（不是压缩前 (234.6, 152.6)）。车盘满摆 58°：
 *   盘心水平外移 18.15 sin 58° ≈ 15.4 m + 盘半径 3.7 ≈ 19.1 < 20；横向座椅 + 靠背 ≤ 4.0 < 5.5；A 型支腿脚 |z| ≤ 3.1。
 *   占地盒 + 框架外扩 1.5 m 已罩住全部运动包络。
 * - load：框架缺省推导值（入口支路过街后进站 1 m，场内围栏进口外），写死给 seat.ts 走上客梯用。
 * - 下客点 / 出口：缺省 = spec.exit（西端支路），出口闸直接回园路。
 * - 座位：片区 lands/china/rides.ts 登记 ./seat.ts 的 spinSeat（按 slot 分 24 座 + 上客梯走位 + 防晕视线），这里不覆盖；
 *   相机第一人称，环绕 8 m（车盘 Ø7.4 + 中心武士 2.6 m 高，6 m 会钻进盘心）。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  load: [216.37, 147.56],
  camera: { mode: 'first', eyeY: 0, orbitM: 8 },
}

export default flow
