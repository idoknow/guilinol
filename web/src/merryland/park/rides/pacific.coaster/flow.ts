/**
 * 破浪过山车（pacific.coaster）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 * stationBox 只罩站房 + 列车停站段（整圈轨道跨园路 / 湖面，罩不得）；上座点让开迷宫操作亭，下客点在出口台阶脚。
 * 相机抬 0.4 m：车斗高靠背 / 机车锅炉顶与坐姿眼位齐平，不抬第一视角一半是前车黑背板（上座走位里扣回，走台阶时仍是站立眼高）。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: 160, z: 87, hw: 14, hd: 4 },
  load: [155.4, 79.1],
  unload: [164, 78.9],
  camera: { mode: 'first', eyeY: 0.4 },
}

export default flow
