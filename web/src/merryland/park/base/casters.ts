/**
 * 阴影代理（base 常驻，只在 CASTER_LAYER）：阴影专用 pass 的相机只开这一层，主画面 / 镜像都看不到它们。
 * - 树：全园 InstancedMesh 本体不再投影；每次重画阴影图时，把「光源系方框内 + 距框心 reach 内」的树（不含灌丛）
 *   写进一张预分配的位置流网格（1 DC，drawRange 截断）。黄昏太阳贴地时阴影框沿光线拉长到 ~900 m，
 *   旧做法会把整排远树都画进阴影图（R2a 黄昏 350k tris 的主因之一），这里按地面距离截断。
 * - 静态体（返程大巴车身 / 车轮）：烘成一张位置流网格，车门 / 车轮动画不影响投影轮廓。
 */
import * as THREE from 'three'

const _m = new THREE.Matrix4()
const _w = new THREE.Matrix4()
const _v = new THREE.Vector3()

function templatePositions(geo: THREE.BufferGeometry): Float32Array {
  const P = geo.attributes.position
  const idx = geo.index
  const n = idx ? idx.count : P.count
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const k = idx ? idx.getX(i) : i
    out[i * 3] = P.getX(k)
    out[i * 3 + 1] = P.getY(k)
    out[i * 3 + 2] = P.getZ(k)
  }
  return out
}

export interface TreeCaster {
  readonly mesh: THREE.Mesh
  /** keep(x, y, z) = 树根（父节点坐标）是否进本次阴影图；返回写入三角形数。 */
  update(keep: (x: number, y: number, z: number) => boolean): number
}

export function createTreeCaster(trees: readonly THREE.InstancedMesh[], material: THREE.Material, layer: number): TreeCaster | null {
  // R3b：实例矩阵建时快照（base/treecull.ts 会按视锥压缩主画面实例，阴影代理不能跟着丢树）
  const kinds = trees.map(t => ({
    mesh: t,
    tpl: templatePositions(t.geometry),
    n: t.count,
    mats: Float32Array.from((t.instanceMatrix.array as Float32Array).subarray(0, t.count * 16)),
  }))
  let cap = 0
  for (const k of kinds) cap += k.tpl.length * k.n
  if (cap === 0) return null
  const pos = new Float32Array(cap)
  const attr = new THREE.BufferAttribute(pos, 3)
  attr.setUsage(THREE.DynamicDrawUsage)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', attr)
  geo.setDrawRange(0, 0)
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1)
  const mesh = new THREE.Mesh(geo, material)
  mesh.name = 'mld-trees-caster'
  mesh.castShadow = true
  mesh.layers.set(layer)
  mesh.visible = false
  const lo = new THREE.Vector3()
  const hi = new THREE.Vector3()
  return {
    mesh,
    update(keep) {
      let o = 0
      lo.set(Infinity, Infinity, Infinity)
      hi.set(-Infinity, -Infinity, -Infinity)
      for (const k of kinds) {
        const t = k.mesh
        for (let i = 0; i < k.n; i++) {
          _m.fromArray(k.mats, i * 16)
          const e = _m.elements
          if (!keep(e[12], e[13], e[14])) continue
          _w.multiplyMatrices(t.matrix, _m)
          const tpl = k.tpl
          for (let j = 0; j < tpl.length; j += 3) {
            _v.set(tpl[j], tpl[j + 1], tpl[j + 2]).applyMatrix4(_w)
            pos[o++] = _v.x
            pos[o++] = _v.y
            pos[o++] = _v.z
            lo.min(_v)
            hi.max(_v)
          }
        }
      }
      const verts = o / 3
      geo.setDrawRange(0, verts)
      attr.clearUpdateRanges()
      if (o > 0) {
        attr.addUpdateRange(0, o)
        attr.needsUpdate = true
        geo.boundingSphere!.center.addVectors(lo, hi).multiplyScalar(0.5)
        geo.boundingSphere!.radius = lo.distanceTo(hi) / 2 + 0.5
      }
      mesh.visible = verts > 0
      return Math.round(verts / 3)
    },
  }
}

/** 把若干网格（含 InstancedMesh）烘成一张 relativeTo 坐标系下的位置流网格。 */
export function bakeStaticCaster(meshes: readonly THREE.Mesh[], relativeTo: THREE.Object3D, material: THREE.Material, layer: number, name: string): THREE.Mesh | null {
  relativeTo.updateMatrixWorld(true)
  const inv = new THREE.Matrix4().copy(relativeTo.matrixWorld).invert()
  const chunks: Float32Array[] = []
  let total = 0
  const add = (tpl: Float32Array, m: THREE.Matrix4) => {
    const out = new Float32Array(tpl.length)
    for (let j = 0; j < tpl.length; j += 3) {
      _v.set(tpl[j], tpl[j + 1], tpl[j + 2]).applyMatrix4(m)
      out[j] = _v.x
      out[j + 1] = _v.y
      out[j + 2] = _v.z
    }
    chunks.push(out)
    total += out.length
  }
  for (const mesh of meshes) {
    const tpl = templatePositions(mesh.geometry)
    const base = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld)
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
      const im = mesh as THREE.InstancedMesh
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, _m)
        add(tpl, _w.multiplyMatrices(base, _m))
      }
    } else {
      add(tpl, base)
    }
  }
  if (total === 0) return null
  const pos = new Float32Array(total)
  let o = 0
  for (const c of chunks) {
    pos.set(c, o)
    o += c.length
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.computeBoundingSphere()
  const out = new THREE.Mesh(geo, material)
  out.name = name
  out.castShadow = true
  out.layers.set(layer)
  return out
}
