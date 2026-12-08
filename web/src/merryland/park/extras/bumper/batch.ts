/**
 * 碰碰车动态件合批（L1 · THREE）：8 辆车、司机、火花、彩纸、两道闸杆塞进一份动态网格 = 1 个 draw call。
 *
 * - 布局固定：每个件建好就占一段顶点，不重排；藏起 = 该段写成退化三角形（全零），不动别的件。
 * - 后加的件追加在末尾，limit 只画前面一段（藏起的尾段不进三角数）。
 * - 每帧只重写矩阵动过的件，上传一段覆盖全部脏件的连续区间（一次 bufferSubData）。
 * - 件的局部系 = 关节 / 转轴；矩阵 = 园区局部（park root 下），由调用方算好。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'

export class DynPiece {
  readonly pos: Float32Array
  readonly nor: Float32Array
  readonly col: Float32Array
  readonly n: number
  readonly m = new THREE.Matrix4()
  /** 在合批缓冲里的起始顶点。 */
  at = 0
  on = false
  dirty = true
  constructor(geo: THREE.BufferGeometry) {
    const g = geo.index ? geo.toNonIndexed() : geo
    if (!g.attributes.normal) g.computeVertexNormals()
    this.n = g.attributes.position.count
    this.pos = Float32Array.from(g.attributes.position.array as ArrayLike<number>)
    this.nor = Float32Array.from(g.attributes.normal.array as ArrayLike<number>)
    const c = g.attributes.color
    this.col = c ? Float32Array.from(c.array as ArrayLike<number>) : new Float32Array(this.n * 3).fill(1)
    if (g !== geo) g.dispose()
  }
  /** 摆到 m（园区局部）并显示。 */
  set(m: THREE.Matrix4): void {
    this.m.copy(m)
    this.on = true
    this.dirty = true
  }
  hide(): void {
    if (!this.on) return
    this.on = false
    this.dirty = true
  }
}

const nm = new THREE.Matrix3()

export class DynBatch {
  readonly pieces: DynPiece[] = []
  mesh: THREE.Mesh | null = null
  private posA!: THREE.BufferAttribute
  private norA!: THREE.BufferAttribute
  private total = 0
  private drawEnd = Infinity

  add(geo: THREE.BufferGeometry): DynPiece {
    const p = new DynPiece(geo)
    p.at = this.total
    this.total += p.n
    this.pieces.push(p)
    return p
  }

  /** 用 kit 画一件（局部系 = 关节）。 */
  draw(paint: (k: Kit) => void): DynPiece {
    const b = new Bucket()
    paint(new Kit(b))
    const geo = b.build()
    if (!geo) throw new Error('bumper: empty piece')
    const p = this.add(geo)
    geo.dispose()
    return p
  }

  private makeGeo(): THREE.BufferGeometry {
    const n = this.total
    const geo = new THREE.BufferGeometry()
    this.posA = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)
    this.norA = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)
    const col = new Float32Array(n * 3)
    for (const p of this.pieces) col.set(p.col, p.at * 3)
    geo.setAttribute('position', this.posA)
    geo.setAttribute('normal', this.norA)
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    geo.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(n), 1))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
    if (this.drawEnd !== Infinity) geo.setDrawRange(0, this.drawEnd)
    return geo
  }

  /** 件全部加完后建网格（颜色一次写死）。 */
  build(material: (geo: THREE.BufferGeometry) => THREE.Material, name: string): THREE.Mesh {
    const geo = this.makeGeo()
    const mesh = new THREE.Mesh(geo, material(geo))
    mesh.name = name
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    this.mesh = mesh
    for (const p of this.pieces) p.dirty = true
    return mesh
  }

  /** build() 之后又加了新件：按新总顶点数重建几何缓冲并保留 limit 上限。 */
  grow(): void {
    if (!this.mesh) return
    const old = this.mesh.geometry
    this.mesh.geometry = this.makeGeo()
    old.dispose()
    for (const p of this.pieces) p.dirty = true
  }

  /** 只画前面一段顶点（Infinity = 全画）；值未变不动几何，零分配。 */
  limit(vertexEnd: number): void {
    if (vertexEnd === this.drawEnd) return
    this.drawEnd = vertexEnd
    this.mesh?.geometry.setDrawRange(0, vertexEnd)
  }

  get triangles(): number {
    return this.total / 3
  }

  /** 每帧一次：写脏件，上传覆盖它们的一段。 */
  flush(): void {
    if (!this.mesh) return
    let lo = Infinity
    let hi = -1
    for (const p of this.pieces) {
      if (!p.dirty) continue
      this.write(p)
      lo = Math.min(lo, p.at)
      hi = Math.max(hi, p.at + p.n)
    }
    this.posA.clearUpdateRanges()
    this.norA.clearUpdateRanges()
    if (hi < 0) return
    for (const a of [this.posA, this.norA]) {
      a.addUpdateRange(lo * 3, (hi - lo) * 3)
      a.needsUpdate = true
    }
  }

  private write(p: DynPiece): void {
    p.dirty = false
    const P = this.posA.array as Float32Array
    const N = this.norA.array as Float32Array
    const o = p.at * 3
    if (!p.on) {
      P.fill(0, o, o + p.n * 3)
      return
    }
    const e = p.m.elements
    nm.getNormalMatrix(p.m)
    const q = nm.elements
    for (let i = 0; i < p.n * 3; i += 3) {
      const x = p.pos[i]!
      const y = p.pos[i + 1]!
      const z = p.pos[i + 2]!
      P[o + i] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!
      P[o + i + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!
      P[o + i + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!
      const a = p.nor[i]!
      const b = p.nor[i + 1]!
      const c = p.nor[i + 2]!
      let nx = q[0]! * a + q[3]! * b + q[6]! * c
      let ny = q[1]! * a + q[4]! * b + q[7]! * c
      let nz = q[2]! * a + q[5]! * b + q[8]! * c
      const l = Math.hypot(nx, ny, nz) || 1
      nx /= l
      ny /= l
      nz /= l
      N[o + i] = nx
      N[o + i + 1] = ny
      N[o + i + 2] = nz
    }
  }

  dispose(): void {
    if (!this.mesh) return
    this.mesh.geometry.dispose()
    this.mesh.removeFromParent()
    this.mesh = null
  }
}
