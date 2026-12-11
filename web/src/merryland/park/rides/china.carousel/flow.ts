/**
 * 旋转木马（china.carousel）V1 乘坐流程配置：纯数据（只许 type import），单测 park/dress/enclosure.test.mjs 自动扫描验围死。
 * 转圈类、占地即包络；下客点 / 出口按缺省推导（圆台沿 r 10.0 出口踏步顶）。
 *
 * V2 上下客（12-06）：
 * - load：沿入口踏步方位 aIn（−0.3805）放到汉白玉圆台上 r 9.4（台沿 10.0、台上围栏环 9.75 的闸口内 0.35 m），
 *   原缺省 (177.87, 111.07) 在台下 r 12.5 —— 站台下等、再「飞」上马。
 * - loadY 0.45 = 圆台面高（lands/china/rides.ts DECK）：过闸末 2.0 m 按 ≤ 1:3 抬上台、站在台面等上马；
 *   没给 unseatPath → 下马站回台面高（出口踏步顶），出口通道开头同坡走下来。两级踏步（0.68 m 进深）与坡的高差 ≤ 0.1 m。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  load: [179.01, 108.23],
  loadY: 0.45,
}

export default flow
