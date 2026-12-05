/**
 * 神马影院（china.shenma）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：不填。已核压缩后占地 MLD_SITES.shenma = (148, 205.5) hw 10 × hd 10（rot π，正立面朝 −z 园路），
 *   就是 lands/china/rides.ts shenma() 画台基 / 首层 / 影厅的那个 place 系；设施不甩出占地，框架占地外扩 1.5 m 已罩住台基与两组踏步。
 * - load：框架推导值（排队迷宫队首闸 → 横穿主路 → 入口支路 → 上客闸，落在正门踏步脚前 0.5 m），写死给 seat.ts 走正门进场用。
 * - unload：框架缺省 = spec.exit (140.52, 194.01)，正落在侧出口踏步下 3 m；seat.ts 散场先走到侧出口门外台基，F 离座直线下踏步到这里，不穿墙。
 * - 出口：缺省 spec.exit → 出口通道沿台基前向东 → 单向出口闸 (145.81, 193.54) → 入口支路。
 * - 座位：片区 rides.ts 登记 ./seat.ts 的 shenmaSeat（5 排 × 10 座按 slot 分座 + 进出场走位 + 4D 抖动），这里不覆盖；
 *   相机第一人称看银幕，环绕 3.5 m（厅内净高 5.6 m、座排进深 6 m，更大会钻出墙 / 顶）。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  load: [149.73, 196.09],
  camera: { mode: 'first', eyeY: 0, orbitM: 3.5 },
}

export default flow
