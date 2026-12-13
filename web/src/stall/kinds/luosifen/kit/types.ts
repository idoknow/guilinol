import * as THREE from 'three'
import {atmo} from '../../../../look/time'

/**
 * C 路两个摊种（螺蛳粉 / 烧烤）共用的小类型。坐标按 `stall/contract.ts` 的挂点约定：
 * x 沿摊位长边（向右为正），y 向上，z 指向顾客，单位米。
 */

/** 进场动画用的小工具：t 在 [a, b] 里映射到 0..1。 */
export function seg(t: number, a: number, b: number): number {
  return Math.min(1, Math.max(0, (t - a) / (b - a)))
}

/** 回弹缓出（道具落地轻轻一弹）。 */
export function easeOutBack(x: number): number {
  const c1 = 1.4
  const c3 = c1 + 1
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2
}

export function smooth01(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

const tmpQ = new THREE.Quaternion()

/**
 * 城市风（`atmo.uWind`：xz 方向 + km/h）换算到某个挂点的局部坐标，再压到街面尺度：
 * 摊位夹在楼和车之间，体感风远小于气象风速。
 */
export function localWind(anchor: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
  const w = atmo.uWind.value
  const speed = Math.min(w.w / 3.6, 7) * 0.32 + 0.15
  out.set(w.x, 0, w.z).normalize().multiplyScalar(speed)
  anchor.getWorldQuaternion(tmpQ).invert()
  return out.applyQuaternion(tmpQ)
}

/** 制作视图机位（counter 局部坐标，米；fov 竖直角度）。 */
export interface BenchView {
  eye: [number, number, number]
  at: [number, number, number]
  fov: number
}
