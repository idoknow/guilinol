/**
 * 大设施骨骼网格合并（只依赖 three，Node 单测可直接加载）：life/rides.ts 的 finishRideLayer 用它把各骨的桶几何拼成 1 个网格。
 */
import * as THREE from 'three'

export interface RideGeo {
  readonly g: THREE.BufferGeometry
  /** 骨序号（写进 aBone）。 */
  readonly bone: number
}

/**
 * 拼接 position / normal / color，并写 aBone；任一输入带 aPat（Kit.pat 程序纹样）时再出 aPat。
 * aPat 只保留给 patBone（静态件骨，恒为单位矩阵）：卡通着色器按世界坐标出纹样，挂在会动的骨上
 * 纹样会在部件表面滑动，所以运动骨的顶点 aPat 置 0（与修复前一样不出纹样）。
 * 输入几何拷贝后释放。
 */
export function mergeRideGeos(geos: readonly RideGeo[], patBone: number): THREE.BufferGeometry {
  let count = 0
  for (const { g } of geos) count += g.attributes.position.count
  const pos = new Float32Array(count * 3)
  const nor = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const bone = new Float32Array(count)
  const pat = geos.some(({ g, bone: bi }) => bi === patBone && g.hasAttribute('aPat')) ? new Float32Array(count) : null
  let o = 0
  for (const { g, bone: bi } of geos) {
    const n = g.attributes.position.count
    pos.set(g.attributes.position.array as Float32Array, o * 3)
    nor.set(g.attributes.normal.array as Float32Array, o * 3)
    col.set(g.attributes.color.array as Float32Array, o * 3)
    bone.fill(bi, o, o + n)
    const ap = g.attributes.aPat
    if (pat && ap && bi === patBone) pat.set(ap.array as Float32Array, o)
    o += n
    g.dispose()
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  geo.setAttribute('aBone', new THREE.BufferAttribute(bone, 1))
  if (pat) geo.setAttribute('aPat', new THREE.BufferAttribute(pat, 1))
  geo.computeBoundingSphere()
  return geo
}
