import type { RideFlowConfig } from '../../mods/host.ts'
import { ORBIT_TRAIL } from '../../ride-camera.ts'

/**
 * 环绕吊在行进方向后方（V2-CAMFIX）：走线转弯跟着转，不吊在墙外 / 厅外。
 * 视线避墙 viewClear 6 m（第二段 A，ride-camera）：廊下 / 楼梯脚拐角处视线正对 3.6 m 外后墙与紫门时，偏到看得见庭院 / 前面游客的方向。
 * 环绕俯拍让位 orbitDive（第二段 A，ride-camera G7，显式开）：廊内 / 楼梯脚尾随臂被挡时从头顶往下拍。
 * mods/host 的 camera 类型没有 viewClear / orbitDive：单独成对象再挂到 flow 上（不触发字面量多余属性检查），flow-session 原样透传给 ride-camera。
 */
const camera = {
  mode: 'first',
  eyeY: 0,
  orbitM: 3,
  orbitYaw: () => ORBIT_TRAIL,
  viewClear: 6,
  orbitDive: true,
  /**
   * 二层观景阳台黄金构图区：穿过中庭阳台时，将第一视角温柔带向喷泉水晶浑天仪与浮空吊灯，
   * 玩家仍可随时拖动鼠标 360° 自由环视，离开阳台平滑复原。
   */
  zones: [
    {
      box: [222.4, -69.4, 231.4, -67.6] as const,
      aim: [226.9, 8.6, -65.95] as const,
      aimK: 0.42,
      aimCone: 1.65,
      aimPitch: true,
    },
  ],
} as const

// 左右门洞分流，坐标为压缩后的园区米数。
const flow = {
  load: [225.95, -62.3],
  unload: [227.85, -62.3],
  exit: [228, -60],
  camera,
} as const satisfies RideFlowConfig

export default flow
