/**
 * 高空飞翔（dream.flying）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - stationBox：飞椅低位运动包络。塔位 = 压缩后 MLD_SITES.flyingTower (115.4, −45)；挂点 5.9 m + 链 6.8 m，
 *   起转 / 落地段座底离地 < 2.4 m 时外摆最远 ≈ 8.3 m（ride-phase flyingTilt 实算）。盒取 x 109.9…123.1、z −51.8…−37.8：
 *   西沿收在支路端路缘内（再往西压支路端路面，上客闸 / 出口闸就立不起来），南沿贴迷宫北边栏（迷宫栏兼作围合）。
 *   codex 机械值 (134.57, −107.64) 是压缩前坐标，罩在 63 m 外空地上。
 * - load：框架缺省推导值（站台西沿进站 1 m，在台面上；V2 配 loadY 站在台面上），写死给 seat.ts 走环形走道用。
 * - 下客点 / 出口：缺省 = spec.exit（支路端北侧），出口闸直接回支路端。
 * - 座位：片区 rides.ts 登记 seat.ts 的 flyingSeat（按 slot 分飞椅 + 环形走道上座），这里不覆盖；相机第一人称，环绕 6 m。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: 116.5, z: -44.8, hw: 6.6, hd: 7.0, rot: 0 },
  load: [110.36, -46.73],
  /** = seat.ts FLY_DECK（flow.ts 只许 type import，单测互锁）：上座点在台面上。 */
  loadY: 0.4,
  camera: { mode: 'first', eyeY: 0, orbitM: 6 },
}

export default flow
