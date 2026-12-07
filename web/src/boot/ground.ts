// 按已加载分块的地面网格取高度（任务、米粉、执勤在角色未落地时用）。IDOK-1128 从 main.ts 拆出。
import * as THREE from 'three'
import type {Stream} from '../stream'
import type {Manifest} from '../world'

export function missionGroundSampler(manifest: Manifest, stream: Stream) {
  let missionGroundRay: THREE.Raycaster | undefined
  const sampleMissionGroundY = (x: number, z: number): number => {
    const tile = manifest.chunks.find(t => x >= t.x && x < t.x + 256 && z >= t.z && z < t.z + 256)
    const mesh = tile && stream.loaded.get(tile)?.groundMesh
    if (!mesh) return NaN
    missionGroundRay ??= new THREE.Raycaster(undefined, new THREE.Vector3(0, -1, 0))
    missionGroundRay.ray.origin.set(x, 3000, z)
    mesh.updateWorldMatrix(true, false)
    return missionGroundRay.intersectObject(mesh, false)[0]?.point.y ?? NaN
  }
  return sampleMissionGroundY
}
