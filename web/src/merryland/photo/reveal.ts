/**
 * 出片时「远处设施用完整模型」（12-09）：远看代理（core/far-keep.ts）替身的那批根——设施插件、节庆簇、
 * 乘坐设施动态件、返程大巴——超距时被各自逻辑整组藏起、改画体素减面代理。出片这一帧把取景框视锥内的
 * 这类根临时亮回本体（判定口径与 far-keep 一致：藏着、仍挂在场景里、没标 mldHideAll），返回还原函数。
 *
 * 只改 visible，不动几何 / 材质 / 动画；出片在同一同步段里画完即还原，园区逻辑感知不到。
 */
import * as THREE from 'three'

const _frustum = new THREE.Frustum()
const _pv = new THREE.Matrix4()
const _box = new THREE.Box3()
const _sphere = new THREE.Sphere()

export function revealInView(roots: Iterable<THREE.Object3D | null | undefined>, camera: THREE.Camera, padM = 6): () => void {
  camera.updateMatrixWorld()
  _frustum.setFromProjectionMatrix(_pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
  const shown: THREE.Object3D[] = []
  for (const root of roots) {
    if (!root || root.visible || !root.parent || root.userData.mldHideAll === true) continue
    root.updateWorldMatrix(true, true)
    _box.setFromObject(root)
    if (_box.isEmpty()) continue
    _box.getBoundingSphere(_sphere)
    _sphere.radius += padM
    if (!_frustum.intersectsSphere(_sphere)) continue
    root.visible = true
    shown.push(root)
  }
  return () => {
    for (const r of shown) r.visible = false
    shown.length = 0
  }
}
