/**
 * 树实例视锥压缩（R3b，base 层）。
 *
 * 全园每种树 1 个 InstancedMesh，包围球覆盖整园 → 旧做法每帧整批画（≈ 3.3 万 △，与视线无关）。
 * 这里在相机变化时把视锥内（且在 maxDistM 内）的实例拷到缓冲前段、count 截断：DC 不变，
 * 三角形只算看得见的树；某种树一棵都看不见时整网格隐藏（省 1 DC）。
 *
 * - 原始矩阵 / 颜色在创建时快照一次（CPU 数组，不入 GPU 账本）；阴影代理（base/casters.ts）读它自己的快照。
 * - 视锥在父节点局部系求（P · V · M），实例包围球 = 几何包围球 × 实例变换（均匀缩放）。
 * - 相机投影 × 视图矩阵与上次相同则跳过（机位静止时零开销）。
 */
import * as THREE from 'three'

export interface TreeCull {
  /** 相机已 updateMatrixWorld；返回本帧画出的树实例数。 */
  update(camera: THREE.Camera, parent: THREE.Object3D): number
  /** 改距离上限（米；≤ 0 = 不截），下一次 update 强制重算。 */
  setMaxDist(m: number): void
}

interface Kind {
  readonly mesh: THREE.InstancedMesh
  readonly n: number
  readonly mats: Float32Array
  readonly cols: Float32Array | null
  /** 实例包围球（父节点局部系）：中心 xyz + 半径。 */
  readonly bs: Float32Array
}

const _m = new THREE.Matrix4()
const _c = new THREE.Vector3()

export function createTreeCull(meshes: readonly THREE.InstancedMesh[], maxDistM: number): TreeCull | null {
  const kinds: Kind[] = []
  for (const mesh of meshes) {
    const n = mesh.count
    if (n <= 0) continue
    const geo = mesh.geometry
    if (!geo.boundingSphere) geo.computeBoundingSphere()
    const gs = geo.boundingSphere
    if (!gs) continue
    const mats = Float32Array.from((mesh.instanceMatrix.array as Float32Array).subarray(0, n * 16))
    const cols = mesh.instanceColor ? Float32Array.from((mesh.instanceColor.array as Float32Array).subarray(0, n * 3)) : null
    const bs = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      _m.fromArray(mats, i * 16)
      _c.copy(gs.center).applyMatrix4(_m)
      const e = _m.elements
      const s = Math.hypot(e[0], e[1], e[2])
      bs[i * 4] = _c.x
      bs[i * 4 + 1] = _c.y
      bs[i * 4 + 2] = _c.z
      bs[i * 4 + 3] = gs.radius * s + 0.5
    }
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.instanceColor?.setUsage(THREE.DynamicDrawUsage)
    kinds.push({ mesh, n, mats, cols, bs })
  }
  if (!kinds.length) return null

  const frustum = new THREE.Frustum()
  const pvm = new THREE.Matrix4()
  const sphere = new THREE.Sphere()
  const camLocal = new THREE.Vector3()
  const inv = new THREE.Matrix4()
  const last = new Float32Array(16).fill(NaN)
  let max2 = maxDistM > 0 ? maxDistM * maxDistM : Infinity
  let drawn = 0

  return {
    setMaxDist(m) {
      const next = m > 0 ? m * m : Infinity
      if (next === max2 || Math.abs(next - max2) < 1) return
      max2 = next
      last.fill(NaN)
    },
    update(camera, parent) {
      pvm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(parent.matrixWorld)
      const pe = pvm.elements
      let same = true
      for (let i = 0; i < 16; i++) {
        // last 初值 NaN：NaN 比较恒为 false，写成「不 ≤」首帧才会算（IDOK-975 查出旧写法让裁剪从未生效）
        if (!(Math.abs(pe[i] - last[i]) <= 1e-6)) {
          same = false
          break
        }
      }
      if (same) return drawn
      last.set(pe)
      frustum.setFromProjectionMatrix(pvm)
      camLocal.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv.copy(parent.matrixWorld).invert())
      drawn = 0
      for (const k of kinds) {
        const arr = k.mesh.instanceMatrix.array as Float32Array
        const carr = k.mesh.instanceColor ? (k.mesh.instanceColor.array as Float32Array) : null
        let o = 0
        for (let i = 0; i < k.n; i++) {
          const b = i * 4
          const dx = k.bs[b] - camLocal.x
          const dz = k.bs[b + 2] - camLocal.z
          if (dx * dx + dz * dz > max2) continue
          sphere.center.set(k.bs[b], k.bs[b + 1], k.bs[b + 2])
          sphere.radius = k.bs[b + 3]
          if (!frustum.intersectsSphere(sphere)) continue
          // 总是从快照写（缓冲前段可能是上一帧压缩后的别的树）
          arr.set(k.mats.subarray(i * 16, i * 16 + 16), o * 16)
          if (carr && k.cols) carr.set(k.cols.subarray(i * 3, i * 3 + 3), o * 3)
          o++
        }
        k.mesh.count = o
        k.mesh.visible = o > 0
        k.mesh.instanceMatrix.clearUpdateRanges()
        if (o > 0) {
          k.mesh.instanceMatrix.addUpdateRange(0, o * 16)
          k.mesh.instanceMatrix.needsUpdate = true
          if (k.mesh.instanceColor) {
            k.mesh.instanceColor.clearUpdateRanges()
            k.mesh.instanceColor.addUpdateRange(0, o * 3)
            k.mesh.instanceColor.needsUpdate = true
          }
        }
        drawn += o
      }
      return drawn
    },
  }
}
