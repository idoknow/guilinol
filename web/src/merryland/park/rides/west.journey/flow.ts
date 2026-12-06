/**
 * 梦幻旅程（west.journey）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 *
 * - 站台在馆里（实体占地 magicalJourney 内，矿车停在 A 道），馆墙本身就是围合；占地外没有甩出物，不填 stationBox
 *   （codex 机械值没填；框架用占地外扩 1.5 m，核过罩在压缩后的真实馆位 (234.6, −15.6) 上）。
 * - load：框架推导值（立面右前、支路西侧，上客闸后），写死给 seat.ts 走位用：上客点 → 入口门 → 馆内走道 → 本座。
 * - 下客点 / 出口：缺省 = spec.exit（出口门外 4.2 m）→ 出口闸 → 支路。头车停在出口门背后，前排下车直线出门。
 * - 座位：片区 rides.ts 登记 seat.ts 的编组座位（6 节 × 4 座，按 slot 分座）；相机第一人称，环绕 4 m（馆内窄）。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  load: [239.61, -17.04],
  camera: { mode: 'first', eyeY: 0, orbitM: 3.2 },
}

export default flow
