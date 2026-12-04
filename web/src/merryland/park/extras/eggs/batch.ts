/**
 * CPU 合批器（L1 · THREE）：五个彩蛋的全部场景件塞进一份动态网格 = 1 个 draw call。
 *
 * - 每个件（Piece）存一份局部顶点（位置 / 法线 / 颜色），带自己的矩阵与显隐。
 * - 只把「显示中」的件按顺序紧排进缓冲、drawRange 截到末尾：远处的彩蛋不占三角形。
 * - 显示集合变了 → 整段重排上传；没变 → 只重写矩阵动过的件（addUpdateRange 局部上传）。
 * - 局部系约定同 kit：件的原点 = 关节 / 转轴，矩阵 = 园区局部（park root 下）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'

export class Piece {
  readonly pos: Float32Array
  readonly nor: Float32Array
  readonly col: Float32Array
  readonly n: number
  readonly m = new THREE.Matrix4()
  /** 由 Batch 维护：紧排后的起始顶点；-1 = 未排入。 */
  at = -1
  show = true
  dirty = true
  colDirty = false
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
  get triangles(): number {
    return this.n / 3
  }
  /** 改矩阵后调用（或直接 set 后置 dirty）。 */
  place(m: THREE.Matrix4): void {
    this.m.copy(m)
    this.dirty = true
  }
  setShow(v: boolean): void {
    this.show = v
  }
  /** 整件换色（线性 rgb）。 */
  tint(r: number, g: number, b: number): void {
    for (let i = 0; i < this.n; i++) {
      this.col[i * 3] = r
      this.col[i * 3 + 1] = g
      this.col[i * 3 + 2] = b
    }
    this.colDirty = true
  }
}

const nm = new THREE.Matrix3()

export class Batch {
  readonly pieces: Piece[] = []
  mesh: THREE.Mesh | null = null
  private posA!: THREE.BufferAttribute
  private norA!: THREE.BufferAttribute
  private colA!: THREE.BufferAttribute
  private order: Piece[] = []
  private drawn = 0

  add(geo: THREE.BufferGeometry): Piece {
    const p = new Piece(geo)
    this.pieces.push(p)
    return p
  }

  /** 全部件加完后建网格；material 由调用方给（toon 槽）。 */
  build(material: (geo: THREE.BufferGeometry) => THREE.Material): THREE.Mesh {
    let n = 0
    for (const p of this.pieces) n += p.n
    const geo = new THREE.BufferGeometry()
    this.posA = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)
    this.norA = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)
    this.colA = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('position', this.posA)
    geo.setAttribute('normal', this.norA)
    geo.setAttribute('color', this.colA)
    geo.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(n), 1))
    geo.setDrawRange(0, 0)
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
    const mesh = new THREE.Mesh(geo, material(geo))
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.name = 'eggs:batch'
    this.mesh = mesh
    return mesh
  }

  /** 当前画出的三角形数。 */
  get triangles(): number {
    return this.drawn / 3
  }

  /** 每帧调用一次：显示集合变了整段重排，否则只写脏件。 */
  flush(): void {
    const mesh = this.mesh
    if (!mesh) return
    let same = true
    let k = 0
    for (const p of this.pieces) {
      if (!p.show) continue
      if (this.order[k] !== p) same = false
      k++
    }
    if (k !== this.order.length) same = false
    this.posA.clearUpdateRanges()
    this.norA.clearUpdateRanges()
    this.colA.clearUpdateRanges()
    if (!same) {
      this.order = this.pieces.filter(p => p.show)
      let at = 0
      for (const p of this.pieces) p.at = -1
      for (const p of this.order) {
        p.at = at
        this.write(p)
        this.writeColor(p)
        at += p.n
      }
      this.drawn = at
      mesh.geometry.setDrawRange(0, at)
      if (at > 0) {
        for (const a of [this.posA, this.norA, this.colA]) {
          a.addUpdateRange(0, at * 3)
          a.needsUpdate = true
        }
      }
      return
    }
    let any = false
    let anyCol = false
    for (const p of this.order) {
      if (p.dirty) {
        this.write(p)
        this.posA.addUpdateRange(p.at * 3, p.n * 3)
        this.norA.addUpdateRange(p.at * 3, p.n * 3)
        any = true
      }
      if (p.colDirty) {
        this.writeColor(p)
        this.colA.addUpdateRange(p.at * 3, p.n * 3)
        anyCol = true
      }
    }
    if (any) {
      this.posA.needsUpdate = true
      this.norA.needsUpdate = true
    }
    if (anyCol) this.colA.needsUpdate = true
  }

  private write(p: Piece): void {
    const e = p.m.elements
    nm.getNormalMatrix(p.m)
    const q = nm.elements
    const P = this.posA.array as Float32Array
    const N = this.norA.array as Float32Array
    const o = p.at * 3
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
    p.dirty = false
  }

  private writeColor(p: Piece): void {
    ;(this.colA.array as Float32Array).set(p.col, p.at * 3)
    p.colDirty = false
  }

  dispose(): void {
    if (!this.mesh) return
    this.mesh.geometry.dispose()
    this.mesh.removeFromParent()
    this.mesh = null
  }
}

/** 用 kit 画一件，进合批器。 */
export function kitPiece(batch: Batch, draw: (k: Kit) => void): Piece {
  const b = new Bucket()
  draw(new Kit(b))
  const geo = b.build()
  if (!geo) throw new Error('eggs: empty piece')
  const p = batch.add(geo)
  geo.dispose()
  return p
}
