import type { Object3D } from 'three'
import {skipWhileHidden} from './static-freeze'

type Point = { x: number; z: number }
type Options = { hideBeyond: number; showWithin: number; keepIf?: () => boolean; anchor?: Point }
const props = new Map<Object3D, Options>()
let nextCheck = -Infinity
// IDOK-1173：街区细节距离倍率（0.5–1.5），改了马上重新判定一次。
let detailScale = 1
export function setFarPropScale(value: number) {
  detailScale = value
  nextCheck = -Infinity
}

export function registerFarProp(root: Object3D, options: Options) {
  props.set(root, options)
  // 藏起的远景道具连矩阵也不遍历（交警岗、直升机等，每帧省几百个节点）。
  const restore = skipWhileHidden(root)
  return () => {
    props.delete(root)
    restore()
  }
}

export function tickFarProps(eye: Point, now = performance.now()) {
  if (now < nextCheck) return
  nextCheck = now + 250
  for (const [root, options] of props) {
    const anchor = options.anchor ?? root.position
    const range = (root.visible ? options.hideBeyond : options.showWithin) * detailScale
    root.visible = !!options.keepIf?.() || (eye.x - anchor.x) ** 2 + (eye.z - anchor.z) ** 2 <= range ** 2
  }
}
