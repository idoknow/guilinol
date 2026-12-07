import type { RideFlowConfig } from '../../mods/host.ts'

// 八角台两道闸分别朝东南（34°）及正南；操作亭在台面西侧。
const flow: RideFlowConfig = {
  load: [46.38, -26.92],
  unload: [43.7, -26.1],
  exit: [43.7, -23.9],
  // 环绕吊在舱口正前方（index.ts orbitYaw），3.6 m 拍全同舱四人和身后转盘（第二段 A：4.5 → 3.6，停站时臂端贴着台边招牌，招牌占右 1/5–1/4）；
  // 第一视角抬 0.3 m（只抬镜头不抬人）：后排眼位离前排后脑 0.62 m，平视满屏头发，抬高后越过前排头顶看出舱口
  camera: { mode: 'first', eyeY: 0.3, orbitM: 3.6 },
}

export default flow
