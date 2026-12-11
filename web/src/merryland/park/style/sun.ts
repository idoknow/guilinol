/**
 * 移动档太阳摆位（IDOK-644 V2 darklift2，见 style/DARKLIFT-PLAN.md）：core/park.ts placeSun 的移动档分支。
 * 只摆方向：光源 = target + mldSunDir(env.sunDir)（零向量兜底、仰角下限，同桌面口径）。
 * 不碰阴影相机 / 阴影图 / 投影代理（移动档 castShadow = false，返回 false = 本帧无阴影 pass）。out 复用，零分配。
 */
import type * as THREE from 'three'
import { mldSunDir } from './toon.ts'

interface SunLike {
  readonly position: THREE.Vector3
  readonly target: { readonly position: THREE.Vector3 }
}

export function aimSun(light: SunLike, src: { x: number; y: number; z: number }, out: THREE.Vector3): false {
  mldSunDir(src, out)
  light.position.copy(light.target.position).add(out)
  return false
}
