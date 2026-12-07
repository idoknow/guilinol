// biome-ignore-all lint/style/useTemplate: moved verbatim from walk/index.ts (IDOK-1128)
import * as THREE from 'three'

/** Bakes the loaded figure glTF into one skinned mesh and records foot metrics (moved from walk/index.ts, IDOK-1128). */
export function mergeAvatar(root: THREE.Group, tintHex: string | null) {
  if (root.userData.merged) return root.userData.skinned as THREE.SkinnedMesh | undefined
  root.userData.merged = true
  root.position.set(0, 0, 0)
  root.rotation.set(0, 0, 0)
  root.scale.setScalar(1)

  // Single-primitive glTF joint nodes (ThighL/R, ArmL/R) load as Mesh rather than Group; wrap them so joints stay live.
  const jointMeshes: THREE.Mesh[] = []
  root.traverse(n => {
    if (n instanceof THREE.Mesh && !(n instanceof THREE.SkinnedMesh) && n.name && !n.name.startsWith('mesh_'))
      jointMeshes.push(n)
  })
  for (const m of jointMeshes) {
    const grp = new THREE.Group()
    grp.name = m.name
    grp.position.copy(m.position)
    grp.quaternion.copy(m.quaternion)
    grp.scale.copy(m.scale)
    const prim = new THREE.Mesh(m.geometry, m.material)
    prim.name = 'mesh_' + m.name
    grp.add(prim)
    for (const c of [...m.children]) grp.add(c)
    m.parent?.add(grp)
    m.parent?.remove(m)
  }
  root.updateMatrixWorld(true)

  const bones: THREE.Bone[] = []
  const boneInverses: THREE.Matrix4[] = []
  const boneIndex = new Map<THREE.Object3D, number>()
  const posList: number[] = [],
    normList: number[] = [],
    colList: number[] = []
  const skinIdx: number[] = [],
    skinWgt: number[] = []
  const oldMeshes: THREE.Mesh[] = []
  const v = new THREE.Vector3(),
    n = new THREE.Vector3(),
    col = new THREE.Color()
  const override = tintHex ? new THREE.Color(tintHex) : null
  let bindMinY = Infinity
  const shinVerts = new Map<THREE.Object3D, THREE.Vector3[]>()

  root.traverse(node => {
    if (!(node instanceof THREE.Mesh) || node instanceof THREE.SkinnedMesh) return
    oldMeshes.push(node)
    const joint = node.parent ?? root
    let bIdx = boneIndex.get(joint)
    if (bIdx === undefined) {
      bIdx = bones.length
      boneIndex.set(joint, bIdx)
      bones.push(joint as unknown as THREE.Bone)
      boneInverses.push(joint.matrixWorld.clone().invert())
    }
    const g = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry
    const pos = g.getAttribute('position'),
      norm = g.getAttribute('normal')
    const mat = node.material as THREE.MeshStandardMaterial
    col.copy(override ?? mat.color)
    const isShin = joint.name === 'ShinL' || joint.name === 'ShinR'
    const invJoint = isShin ? joint.matrixWorld.clone().invert() : null
    const localPts = isShin ? (shinVerts.get(joint) ?? []) : null
    if (isShin && localPts && !shinVerts.has(joint)) shinVerts.set(joint, localPts)
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(node.matrixWorld)
      if (v.y < bindMinY) bindMinY = v.y
      if (localPts && invJoint) localPts.push(v.clone().applyMatrix4(invJoint))
      posList.push(v.x, v.y, v.z)
      if (norm) n.fromBufferAttribute(norm, i).transformDirection(node.matrixWorld)
      else n.set(0, 1, 0)
      normList.push(n.x, n.y, n.z)
      colList.push(col.r, col.g, col.b)
      skinIdx.push(bIdx, 0, 0, 0)
      skinWgt.push(1, 0, 0, 0)
    }
    if (g !== node.geometry) g.dispose()
  })
  const footProbes: {joint: THREE.Object3D; points: THREE.Vector3[]}[] = []
  for (const [joint, pts] of shinVerts) {
    let minY = Infinity
    for (const p of pts) if (p.y < minY) minY = p.y
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity
    for (const p of pts)
      if (p.y <= minY + 0.02) {
        if (p.x < minX) minX = p.x
        if (p.x > maxX) maxX = p.x
        if (p.z < minZ) minZ = p.z
        if (p.z > maxZ) maxZ = p.z
      }
    if (Number.isFinite(minX)) {
      footProbes.push({
        joint,
        points: [
          new THREE.Vector3(minX, minY, minZ),
          new THREE.Vector3(maxX, minY, minZ),
          new THREE.Vector3(minX, minY, maxZ),
          new THREE.Vector3(maxX, minY, maxZ),
        ],
      })
    }
  }
  if (!oldMeshes.length) {
    const box = new THREE.Box3().setFromObject(root, true)
    root.userData.footMetrics = {soleOffset: Number.isFinite(box.min.y) ? Math.max(0, -box.min.y) : 0, footProbes}
    return undefined
  }
  root.userData.footMetrics = {soleOffset: Number.isFinite(bindMinY) ? Math.max(0, -bindMinY) : 0, footProbes}
  for (const m of oldMeshes) {
    m.parent?.remove(m)
    m.geometry.dispose()
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(posList, 3))
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normList, 3))
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colList, 3))
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIdx, 4))
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWgt, 4))
  const mat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.95, metalness: 0})
  const skinned = new THREE.SkinnedMesh(geom, mat)
  skinned.frustumCulled = false
  root.add(skinned)
  skinned.bind(new THREE.Skeleton(bones, boneInverses), new THREE.Matrix4())
  root.userData.skinned = skinned
  return skinned
}
