/**
 * 疯狂秋千（china.swing）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：不填。压缩后占地 MLD_SITES.swing = (171.50, 133.99) r 10.3；吊椅最远外摆（12-10 四幕版高潮 9.2 rpm + 伞冠 15°
 *   倾斜低侧，kin.ts 逐帧实算含座深 0.3）：全部吊椅 9.36 m，玩家外道 + 冲刺 10.04 m < 10.3，占地圆 + 框架外扩 1.5 m 已罩住。
 * - load：框架缺省推导值（入口支路过街后进站 1 m，栅栏闸口外），写死给 seat.ts 走位用。
 * - 下客点 / 出口：缺省 = spec.exit（东北侧支路端），出口闸直接回园路。
 * - 座位：片区 lands/china/rides.ts 登记 ./seat.ts 的 swingSeat（按 slot 分 48 把吊椅 + 台面外环走道上座），这里不覆盖；
 *   相机第一人称，环绕 7 m（伞冠 Ø12.7，6 m 会钻进伞底）。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  load: [162.39, 126.52],
  camera: { mode: 'first', eyeY: 0, orbitM: 7 },
}

export default flow
