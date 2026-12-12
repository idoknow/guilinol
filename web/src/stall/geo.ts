/**
 * 摆摊 / 三轮车行共用的小几何工具：零件按「颜色 + 车辆材质类」写顶点属性后合批成一件，配 `vehicleMaterial()`
 * （look/vehicle-material.ts 的分层材质）一次绘制。贴图件另用 `uvQuad` 指到图集的一块。
 */
import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {VEHICLE_MAT, type VehicleMatClass} from '../look/vehicle-material'
import {finishPart} from '../walk/vehicle-parts'

export const M = VEHICLE_MAT
export type V3 = readonly [number, number, number]

const UP = new T.Vector3(0, 1, 0)
const DIR = new T.Vector3()
const Q = new T.Quaternion()

export type Kit = ReturnType<typeof kit>

export function kit() {
  const parts: T.BufferGeometry[] = []
  const add = (g: T.BufferGeometry, c: number, cls: VehicleMatClass, x = 0, y = 0, z = 0) => {
    parts.push(finishPart(g.translate(x, y, z), c, cls))
  }
  return {
    parts,
    add,
    box(w: number, h: number, d: number, x: number, y: number, z: number, c: number, cls: VehicleMatClass = M.PAINT) {
      add(new T.BoxGeometry(w, h, d), c, cls, x, y, z)
    },
    /** 绕 y 转 `ry` 的盒子（中心在 x, y, z）。 */
    boxY(
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      ry: number,
      c: number,
      cls: VehicleMatClass = M.PAINT,
    ) {
      add(new T.BoxGeometry(w, h, d).rotateY(ry), c, cls, x, y, z)
    },
    tube(r: number, a: V3, b: V3, c: number, cls: VehicleMatClass = M.PAINT, segs = 8) {
      DIR.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      const len = DIR.length()
      if (len < 1e-4) return
      const g = new T.CylinderGeometry(r, r, len, segs, 1, true)
      g.applyQuaternion(Q.setFromUnitVectors(UP, DIR.normalize()))
      add(g, c, cls, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
    },
    cyl(
      rt: number,
      rb: number,
      h: number,
      x: number,
      y: number,
      z: number,
      c: number,
      cls: VehicleMatClass = M.PAINT,
      segs = 12,
    ) {
      add(new T.CylinderGeometry(rt, rb, h, segs), c, cls, x, y, z)
    },
    merge() {
      const g = mergeGeometries(parts)
      for (const p of parts) p.dispose()
      parts.length = 0
      g.computeBoundingSphere()
      g.computeBoundingBox()
      return g
    },
  }
}

/**
 * 贴图件：宽 w、高 h 的竖直面（法线 +Z），UV 指到图集像素矩形 `[u, v, uw, vh]`（图集左上为原点，宽 `size`、高 `sizeY` 像素，不填高同宽）。
 */
export function uvQuad(
  w: number,
  h: number,
  rect: readonly [number, number, number, number],
  size: number,
  sizeY = size,
) {
  const g = new T.PlaneGeometry(w, h)
  const uv = g.attributes.uv as T.BufferAttribute
  const [u, v, uw, vh] = rect
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (u + uv.getX(i) * uw) / size, 1 - (v + (1 - uv.getY(i)) * vh) / sizeY)
  }
  return g
}

/** 把若干件摆好的几何合成一件（摆放用 `g.applyMatrix4` / `translate` 先做好）。 */
export function mergeAll(list: T.BufferGeometry[]) {
  const g = mergeGeometries(list)
  for (const p of list) p.dispose()
  g.computeBoundingSphere()
  return g
}
