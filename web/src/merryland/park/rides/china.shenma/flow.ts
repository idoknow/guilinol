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
import type {RideFlowConfig} from '../../mods/host.ts'

/**
 * 侧阶梯走道镜头区（V2-CAMFIX 第二段 C，ride-camera zones）：两条侧阶梯走道（影院局部 x = ±6.8，世界 x 154.8 / 141.2；连侧平台 z 200.8–208.3）。
 * 走道里座位视线顺着走道，座排端占右下约 40%（遗留 3）；区内第一视角转向银幕中心并上抬（aim = 银幕中心 (148, 213.74)、高 = 台基 2 + 3.9），
 * 只改镜头、眼位不动（上次抬眼 0.45 m 手机镜头钻出厅外，已撤）。aimCone 1.4：散场背向银幕沿侧阶梯走道往上走时不回头；后横道横走时不偏。
 * mods/host 的 camera 类型没有 zones：单独成对象再挂到 flow 上，flow-session 原样透传。
 */
const camera = {
  mode: 'first',
  eyeY: 0,
  orbitM: 3.5,
  zones: [
    {box: [154.2, 200.8, 155.4, 208.3], aim: [148, 5.9, 213.74], aimK: 1, aimCone: 1.4, aimPitch: true},
    {box: [140.6, 200.8, 141.8, 208.3], aim: [148, 5.9, 213.74], aimK: 1, aimCone: 1.4, aimPitch: true},
  ],
} as const

const flow: RideFlowConfig = {
  load: [149.73, 196.09],
  camera,
}

export default flow
