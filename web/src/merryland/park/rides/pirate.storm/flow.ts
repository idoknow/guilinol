import type { RideFlowConfig } from '../../mods/host.ts'

/**
 * 第一视角视线避墙镜头区（V2-CAMFIX 第二段 C，ride-camera zones.clear）：转盘中心 (43.7, −30.9) 半径 6.5 m 罩住上客走位与全部座舱。
 * 座舱朝外随主盘转，每圈停转角漂约 187.6°，个别园区时钟 t（a2 t 188.0、slot 14）舱口正对 3–5 m 外邻楼顶，约占 40%（遗留 4）；
 * 区内第一视角按 G8 轮测视线空旷距离（8 m）偏到开阔处。只管第一视角：环绕仍不开 viewClear（第二段 A 招牌已过，不动）。
 */
const camera = {
  mode: 'first',
  eyeY: 0.3,
  orbitM: 3.6,
  zones: [{ x: 43.7, z: -30.9, r: 6.5, clear: 8 }],
} as const

// 八角台两道闸分别朝东南（34°）及正南；操作亭在台面西侧。
const flow: RideFlowConfig = {
  load: [46.38, -26.92],
  unload: [43.7, -26.1],
  exit: [43.7, -23.9],
  // 环绕吊在舱口正前方（index.ts orbitYaw），3.6 m 拍全同舱四人和身后转盘（第二段 A：4.5 → 3.6，停站时臂端贴着台边招牌，招牌占右 1/5–1/4）；
  // 第一视角抬 0.3 m（只抬镜头不抬人）：后排眼位离前排后脑 0.62 m，平视满屏头发，抬高后越过前排头顶看出舱口
  camera,
}

export default flow
