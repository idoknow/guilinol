import { MLD_SITES, localToWorld } from '../../../contract.ts'
import type { RideFlowConfig } from '../../mods/host.ts'
import { ORBIT_TRAIL, type RideCamZone } from '../../ride-camera.ts'

const site = MLD_SITES.fumanyuntian
const yaw = site.rot + Math.PI
const firstZone = (lx: number, lz: number, r: number): RideCamZone => {
  const p = localToWorld(site.x, site.z, yaw, lx, lz)
  return { x: p.x, z: p.z, r, first: true }
}

/**
 * 环绕吊在行进方向后方（V2-CAMFIX）：走线转弯跟着转，不吊在墙外 / 厅外。
 * - 不启用 orbitDive（实拍验证：有顶阁楼内开 orbitDive 会把环绕相机顶进二层飞檐并 -0.75 俯拍屋顶外草坪）；
 * - 室内环绕臂长收至 1.50 m + viewClear 4.0 m；
 * - 左右窄梯井与背墙四角贴墙区（|x| 贴墙或 z < -2.2）配置 first: true 镜头区，
 *   环绕在这些狭角内平滑过渡为第一视角，彻底根治穿出外墙 / 卡屋檐点阵 / 丢失角色；
 *   走出狭角进入中庭开阔区与二楼临湖平座后自动平滑恢复环绕。
 */
const camera = {
  mode: 'first' as const,
  eyeY: 0.08,
  orbitM: 2.15,
  orbitYaw: () => ORBIT_TRAIL,
  viewClear: 4.0,
  zones: [
    // 右梯井 & 东南/东北角
    firstZone(3.4, -2.6, 1.8),
    firstZone(3.58, -0.4, 1.55),
    firstZone(3.58, 1.8, 1.55),
    // 左梯井 & 西南/西北角
    firstZone(-3.4, -2.6, 1.8),
    firstZone(-3.58, -0.4, 1.55),
    firstZone(-3.58, 1.8, 1.55),
    // 背墙中段贴墙拐角（防环绕背穿照壁）
    firstZone(1.6, -2.8, 1.45),
    firstZone(-1.6, -2.8, 1.45),
    // 二楼前廊双柱夹缝区（x=±1.167, z=3.93 附近防柱劈中路；大殿中轴开阔区 x=0, z∈[0,3] 保持丝滑过肩环绕！）
    firstZone(1.17, 3.55, 1.1),
    firstZone(-1.17, 3.55, 1.1),
  ] as readonly RideCamZone[],
}

const flow = {
  stationBox: { x: -139.6, z: -104.9, hw: 5, hd: 5, rot: -Math.PI / 4 },
  load: [-136.5453, -107.9547],
  unload: [-134.5371, -105.9465],
  exit: [-132.21, -104.44],
  // 纯数据供围合规划直接读取，插件入口在同一份配置上挂参观位姿。
  camera,
} satisfies RideFlowConfig

export default flow
