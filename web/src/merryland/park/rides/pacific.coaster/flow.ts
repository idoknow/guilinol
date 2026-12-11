/**
 * 破浪过山车（pacific.coaster）V1 乘坐流程配置：纯数据（只许 type import），park/dress/enclosure.test.mjs 自动扫描验围死。
 * stationBox 只罩站房 + 列车停站段（整圈轨道跨园路 / 湖面，罩不得）。
 * V2 台阶互换（12-06）：上座点在东台阶脚（迷宫在东，引道只在东台阶前），下客点在西台阶脚（x 156.5 让开 x 157 立柱），出口闸在其正北；
 * 出口线与上客线 / 引道零交叉（互换前两条在西台阶脚交叉，见 dress/ENCL-PLAN「越界建议」）。
 * 相机抬 0.4 m：车斗高靠背 / 机车锅炉顶与坐姿眼位齐平，不抬第一视角一半是前车黑背板（上座走位里扣回，走台阶时仍是站立眼高）。
 * V2-CAMFIX 第二段 B：0.4 → 0.75（只抬镜头）：0.4 时机车烟囱顶 / 前车高靠背仍压到画面中线、乘坐中车头挡约 40%；
 *   0.75 越过烟囱顶约 0.35 m，前车靠背 + 乘客、机车锅炉都落到下半屏（站台顶棚檐 deck + 3.4，坐姿镜头 deck + 2.17，净空 1.2 m）。
 */
import type { RideFlowConfig } from '../../mods/host.ts'

const flow: RideFlowConfig = {
  stationBox: { x: 160, z: 87, hw: 14, hd: 4 },
  load: [164, 79.0],
  unload: [156.5, 79.0],
  camera: { mode: 'first', eyeY: 0.75 },
}

export default flow
