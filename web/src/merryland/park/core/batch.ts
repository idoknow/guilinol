/**
 * 合批打包桶与几何压缩工具（D6）：
 * - 在 kit.ts 的 Bucket 基础上提供索引化去重顶点 + 紧凑顶点属性：
 *   position Float32×3、normal Int8×3 (normalized=true)、color Uint8×3 (normalized=true)、
 *   可选 uv Float32×2、可选 aPhase Float32×1、可选 aPat Uint8×1 (normalized=false)。
 * - PackedBucket 继承 Bucket，Kit 画笔 API 零改动即可切到打包桶。
 * - three 0.180 WebGL2 兼容：BufferAttribute 默认 gpuType=FloatType，
 *   normalized=true 的 Int8/Uint8 通过 gl.vertexAttribPointer 硬件解包为 [-1,1]/[0,1] 浮点，
 *   MeshStandardMaterial 与自定义 ShaderMaterial 均直接兼容；aPat 设 normalized=false 以整数浮点读入。
 */
import * as THREE from 'three'
import { Bucket } from '../../kit.ts'
import type { PatternId } from './types.ts'
import { PATTERN_INDEX } from './types.ts'

// 唯一定义在 core/types.ts（style/toon.ts 同样转出），这里转出保持旧导入路径可用。
export { PATTERN_IDS, PATTERN_INDEX } from './types.ts'

export function patternIndex(pat: PatternId | number | undefined): number {
  if (pat === undefined) return 0
  if (typeof pat === 'number') {
    if (!Number.isFinite(pat) || pat <= 0) return 0
    return Math.min(255, Math.round(pat))
  }
  return PATTERN_INDEX[pat] ?? 0
}

export interface PackedBucketOptions {
  /** 是否保留 uv。 */
  readonly uv?: boolean
  /** true 始终输出 aPat；false 始终省略；缺省时仅在有非零纹样或输入几何带 aPat 时输出。 */
  readonly pattern?: boolean
  /** true 始终输出 aPhase；false 始终省略；缺省时仅在有非零 phase 或输入几何带 aPhase 时输出。 */
  readonly phase?: boolean
  /** 顶点焊接容差（米，默认 1e-4）。 */
  readonly weldTol?: number
  /** 初始程序纹样 id。 */
  readonly defaultPattern?: PatternId | number
}

export interface PackGeometryOptions {
  /** 顶点焊接容差（米，默认 1e-4）。 */
  readonly weldTol?: number
  /** 强制写入统一程序纹样 id；缺省时沿用输入几何的 aPat（若有）。 */
  readonly pattern?: PatternId | number
  /** 顶点色乘数；输入几何无 color 时填充此色，有 color 时逐通道相乘。 */
  readonly color?: number | THREE.Color
  /** 输入几何含 aPhase 时是否保留（默认 true）。 */
  readonly keepPhase?: boolean
}

const DEFAULT_WELD_TOL = 1e-4
const tmpColor = new THREE.Color()

/** 归一化 float [-1, 1] → 有符号 Int8 [-127, 127]（对应 WebGL2 GL_BYTE normalized=true）。 */
function packSnorm8(v: number): number {
  if (!(v >= -1)) return v < -1 ? -127 : 0
  if (v >= 1) return 127
  const q = Math.round(v * 127)
  return q === 0 ? 0 : q
}

/** 归一化 float [0, 1] → 无符号 Uint8 [0, 255]（对应 WebGL2 GL_UNSIGNED_BYTE normalized=true）。 */
function packUnorm8(v: number): number {
  if (!(v > 0)) return 0
  if (v >= 1) return 255
  return Math.round(v * 255)
}

function hashMix(h: number, v: number): number {
  h ^= v | 0
  return Math.imul(h, 0x01000193)
}

interface PackerConfig {
  readonly color: boolean
  readonly uv: boolean
  readonly phase: boolean
  readonly pat: boolean
  readonly weldTol: number
}

/** 零字符串分配的开链整型哈希去重打包器（保持首次出现顺序，完全确定性）。 */
class VertexPacker {
  private readonly hasColor: boolean
  private readonly hasUv: boolean
  private readonly hasPhase: boolean
  private readonly hasPat: boolean
  private readonly invTol: number
  private readonly mask: number
  private readonly heads: Int32Array
  private readonly next: Int32Array
  private readonly pos: Float32Array
  private readonly qPos: Int32Array
  private readonly nor: Int8Array
  private readonly col: Uint8Array | null
  private readonly uv: Float32Array | null
  private readonly qUv: Int32Array | null
  private readonly phase: Float32Array | null
  private readonly qPhase: Int32Array | null
  private readonly pat: Uint8Array | null
  count = 0

  constructor(maxVerts: number, cfg: PackerConfig) {
    this.hasColor = cfg.color
    this.hasUv = cfg.uv
    this.hasPhase = cfg.phase
    this.hasPat = cfg.pat
    this.invTol = 1 / Math.max(1e-6, cfg.weldTol)
    const target = Math.min(1 << 24, Math.max(16, maxVerts * 2))
    let cap = 16
    while (cap < target) cap <<= 1
    this.mask = cap - 1
    this.heads = new Int32Array(cap).fill(-1)
    this.next = new Int32Array(maxVerts)
    this.pos = new Float32Array(maxVerts * 3)
    this.qPos = new Int32Array(maxVerts * 3)
    this.nor = new Int8Array(maxVerts * 3)
    this.col = cfg.color ? new Uint8Array(maxVerts * 3) : null
    this.uv = cfg.uv ? new Float32Array(maxVerts * 2) : null
    this.qUv = cfg.uv ? new Int32Array(maxVerts * 2) : null
    this.phase = cfg.phase ? new Float32Array(maxVerts) : null
    this.qPhase = cfg.phase ? new Int32Array(maxVerts) : null
    this.pat = cfg.pat ? new Uint8Array(maxVerts) : null
  }

  addVertex(
    vx: number, vy: number, vz: number,
    nxF: number, nyF: number, nzF: number,
    r: number, g: number, b: number,
    u: number, v: number,
    ph: number,
    patId: number,
  ): number {
    const qx = Math.round(vx * this.invTol) | 0
    const qy = Math.round(vy * this.invTol) | 0
    const qz = Math.round(vz * this.invTol) | 0
    const nx = packSnorm8(nxF)
    const ny = packSnorm8(nyF)
    const nz = packSnorm8(nzF)
    const cr = this.hasColor ? packUnorm8(r) : 0
    const cg = this.hasColor ? packUnorm8(g) : 0
    const cb = this.hasColor ? packUnorm8(b) : 0
    const qu = this.hasUv ? (Math.round(u * 1e4) | 0) : 0
    const qv = this.hasUv ? (Math.round(v * 1e4) | 0) : 0
    const qp = this.hasPhase ? (Math.round(ph * 1e4) | 0) : 0
    const pv = this.hasPat ? (patId & 0xff) : 0

    let h = 0x811c9dc5 | 0
    h = hashMix(h, qx)
    h = hashMix(h, qy)
    h = hashMix(h, qz)
    h = hashMix(h, (nx & 0xff) | ((ny & 0xff) << 8) | ((nz & 0xff) << 16))
    if (this.hasColor) h = hashMix(h, cr | (cg << 8) | (cb << 16))
    if (this.hasUv) {
      h = hashMix(h, qu)
      h = hashMix(h, qv)
    }
    if (this.hasPhase) h = hashMix(h, qp)
    if (this.hasPat) h = hashMix(h, pv)

    const slot = h & this.mask
    let idx = this.heads[slot]
    while (idx !== -1) {
      const o3 = idx * 3
      if (
        this.qPos[o3] === qx &&
        this.qPos[o3 + 1] === qy &&
        this.qPos[o3 + 2] === qz &&
        this.nor[o3] === nx &&
        this.nor[o3 + 1] === ny &&
        this.nor[o3 + 2] === nz &&
        (!this.col || (this.col[o3] === cr && this.col[o3 + 1] === cg && this.col[o3 + 2] === cb)) &&
        (!this.qUv || (this.qUv[idx * 2] === qu && this.qUv[idx * 2 + 1] === qv)) &&
        (!this.qPhase || this.qPhase[idx] === qp) &&
        (!this.pat || this.pat[idx] === pv)
      ) {
        return idx
      }
      idx = this.next[idx]
    }

    const out = this.count++
    const o3 = out * 3
    this.pos[o3] = vx
    this.pos[o3 + 1] = vy
    this.pos[o3 + 2] = vz
    this.qPos[o3] = qx
    this.qPos[o3 + 1] = qy
    this.qPos[o3 + 2] = qz
    this.nor[o3] = nx
    this.nor[o3 + 1] = ny
    this.nor[o3 + 2] = nz
    if (this.col) {
      this.col[o3] = cr
      this.col[o3 + 1] = cg
      this.col[o3 + 2] = cb
    }
    if (this.uv && this.qUv) {
      const o2 = out * 2
      this.uv[o2] = u
      this.uv[o2 + 1] = v
      this.qUv[o2] = qu
      this.qUv[o2 + 1] = qv
    }
    if (this.phase && this.qPhase) {
      this.phase[out] = ph
      this.qPhase[out] = qp
    }
    if (this.pat) this.pat[out] = pv

    this.next[out] = this.heads[slot]
    this.heads[slot] = out
    return out
  }

  finish(indices: Uint32Array, indexCount: number): THREE.BufferGeometry {
    const n = this.count
    const out = new THREE.BufferGeometry()
    // WebGL2 将 0xFFFF 保留为图元重启哨兵，顶点总数 <= 65535（最大索引 <= 65534）时安全使用 Uint16。
    if (n <= 65535) {
      const idx16 = new Uint16Array(indexCount)
      for (let i = 0; i < indexCount; i++) idx16[i] = indices[i]
      out.setIndex(new THREE.BufferAttribute(idx16, 1))
    } else {
      const idx32 = indices.length === indexCount ? indices : indices.slice(0, indexCount)
      out.setIndex(new THREE.BufferAttribute(idx32, 1))
    }
    out.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3))
    out.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, n * 3), 3, true))
    if (this.col) out.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, n * 3), 3, true))
    if (this.uv) out.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2))
    if (this.phase) out.setAttribute('aPhase', new THREE.BufferAttribute(this.phase.slice(0, n), 1))
    if (this.pat) out.setAttribute('aPat', new THREE.BufferAttribute(this.pat.slice(0, n), 1, false))
    if (n > 0) {
      out.computeBoundingSphere()
      out.computeBoundingBox()
    }
    return out
  }
}

/**
 * 打包合批桶：继承 Bucket，与 Kit 完全兼容。
 * 通过 `pattern` / `setPattern()` / `withPattern()` 为后续 Kit 绘制设置程序纹样 id（aPat）。
 */
export class PackedBucket extends Bucket {
  private readonly partPats: number[] = []
  private readonly patMode: boolean | 'auto'
  private readonly phaseMode: boolean | 'auto'
  private readonly weldTol: number
  private curPat: number

  constructor(opts: PackedBucketOptions = {}) {
    super({ uv: opts.uv })
    this.patMode = opts.pattern === undefined ? 'auto' : opts.pattern
    this.phaseMode = opts.phase === undefined ? 'auto' : opts.phase
    this.weldTol = opts.weldTol ?? DEFAULT_WELD_TOL
    this.curPat = patternIndex(opts.defaultPattern)
  }

  get pattern(): number {
    return this.curPat
  }

  set pattern(pat: PatternId | number) {
    this.curPat = patternIndex(pat)
  }

  setPattern(pat: PatternId | number): this {
    this.curPat = patternIndex(pat)
    return this
  }

  /** 在作用域内切换纹样 id，退出后自动恢复。 */
  withPattern<R>(pat: PatternId | number, fn: () => R): R {
    const prev = this.curPat
    this.curPat = patternIndex(pat)
    try {
      return fn()
    } finally {
      this.curPat = prev
    }
  }

  override add(
    geo: THREE.BufferGeometry,
    m: THREE.Matrix4,
    color: number | THREE.Color,
    phase = 0,
    owned = false,
    pattern?: PatternId | number,
  ): void {
    super.add(geo, m, color, phase, owned)
    this.partPats.push(pattern === undefined ? this.curPat : patternIndex(pattern))
  }

  /** 未 build 前中止构筑时释放暂存的 owned 几何并清空桶。 */
  dispose(): void {
    for (const p of this.parts) {
      if (p.owned) p.geo.dispose()
    }
    this.parts.length = 0
    this.partPats.length = 0
  }

  override build(): THREE.BufferGeometry | null {
    if (!this.parts.length) return null
    let totalCorners = 0
    let anyPhase = false
    let anyPat = false
    for (let pi = 0; pi < this.parts.length; pi++) {
      const p = this.parts[pi]
      const g = p.geo
      totalCorners += g.index ? g.index.count : g.attributes.position.count
      if (p.phase !== 0 || g.attributes.aPhase) anyPhase = true
      if ((this.partPats[pi] ?? 0) !== 0 || g.attributes.aPat) anyPat = true
    }

    const emitPhase = this.phaseMode === true || (this.phaseMode === 'auto' && anyPhase)
    const emitPat = this.patMode === true || (this.patMode === 'auto' && anyPat)
    const packer = new VertexPacker(totalCorners, {
      color: true,
      uv: this.withUv,
      phase: emitPhase,
      pat: emitPat,
      weldTol: this.weldTol,
    })
    const indices = new Uint32Array(totalCorners)
    const nm = new THREE.Matrix3()
    const v = new THREE.Vector3()
    const n = new THREE.Vector3()
    let outIdx = 0

    for (let pi = 0; pi < this.parts.length; pi++) {
      const p = this.parts[pi]
      const g = p.geo
      if (!g.attributes.normal) g.computeVertexNormals()
      const P = g.attributes.position
      const N = g.attributes.normal
      const U = g.attributes.uv
      const VC = g.attributes.color
      const APH = g.attributes.aPhase
      const AP = g.attributes.aPat
      const idx = g.index
      const len = idx ? idx.count : P.count
      const partPat = this.partPats[pi] ?? 0
      nm.getNormalMatrix(p.m)
      tmpColor.copy(p.color)

      for (let i = 0; i < len; i++) {
        const k = idx ? idx.getX(i) : i
        v.fromBufferAttribute(P, k).applyMatrix4(p.m)
        n.fromBufferAttribute(N, k).applyMatrix3(nm)
        const nLenSq = n.lengthSq()
        if (nLenSq > 1e-12) n.multiplyScalar(1 / Math.sqrt(nLenSq))
        else n.set(0, 1, 0)

        const r = VC ? tmpColor.r * VC.getX(k) : tmpColor.r
        const gCol = VC ? tmpColor.g * VC.getY(k) : tmpColor.g
        const bCol = VC ? tmpColor.b * VC.getZ(k) : tmpColor.b
        const u = U ? U.getX(k) : 0
        const vv = U ? U.getY(k) : 0
        const ph = p.phase !== 0 ? p.phase : (APH ? APH.getX(k) : 0)
        const pat = partPat !== 0 ? partPat : (AP ? Math.round(AP.getX(k)) & 0xff : 0)

        indices[outIdx++] = packer.addVertex(v.x, v.y, v.z, n.x, n.y, n.z, r, gCol, bCol, u, vv, ph, pat)
      }
      if (p.owned) g.dispose()
    }

    this.parts.length = 0
    this.partPats.length = 0
    return packer.finish(indices, outIdx)
  }
}

/**
 * 纯几何打包工具：对任意 BufferGeometry 执行顶点去重索引化、法线 Int8 归一化、颜色 Uint8 归一化与可选 aPat。
 * 不修改也不释放输入几何。
 */
export function packGeometry(geo: THREE.BufferGeometry, opts: PackGeometryOptions = {}): THREE.BufferGeometry {
  const srcPos = geo.attributes.position
  if (!srcPos || srcPos.count === 0) {
    const empty = new THREE.BufferGeometry()
    empty.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3))
    return empty
  }

  let src = geo
  let cloned = false
  if (!geo.attributes.normal) {
    src = geo.clone()
    src.computeVertexNormals()
    cloned = true
  }

  try {
    const P = src.attributes.position
    const N = src.attributes.normal
    const U = src.attributes.uv
    const VC = src.attributes.color
    const APH = opts.keepPhase === false ? undefined : src.attributes.aPhase
    const AP = src.attributes.aPat
    const idx = src.index
    const len = idx ? idx.count : P.count

    const hasTint = opts.color !== undefined
    if (hasTint) {
      if (opts.color instanceof THREE.Color) tmpColor.copy(opts.color)
      else tmpColor.set(opts.color)
    }
    const emitColor = Boolean(VC) || hasTint
    const hasPatOverride = opts.pattern !== undefined
    const fixedPat = hasPatOverride ? patternIndex(opts.pattern) : 0
    const emitPat = hasPatOverride || Boolean(AP)

    const packer = new VertexPacker(len, {
      color: emitColor,
      uv: Boolean(U),
      phase: Boolean(APH),
      pat: emitPat,
      weldTol: opts.weldTol ?? DEFAULT_WELD_TOL,
    })
    const indices = new Uint32Array(len)

    for (let i = 0; i < len; i++) {
      const k = idx ? idx.getX(i) : i
      const vx = P.getX(k)
      const vy = P.getY(k)
      const vz = P.getZ(k)
      let nx = N.getX(k)
      let ny = N.getY(k)
      let nz = N.getZ(k)
      const nLenSq = nx * nx + ny * ny + nz * nz
      if (nLenSq > 1e-12) {
        const inv = 1 / Math.sqrt(nLenSq)
        nx *= inv
        ny *= inv
        nz *= inv
      } else {
        nx = 0
        ny = 1
        nz = 0
      }

      let r = 1
      let gCol = 1
      let bCol = 1
      if (VC && hasTint) {
        r = VC.getX(k) * tmpColor.r
        gCol = VC.getY(k) * tmpColor.g
        bCol = VC.getZ(k) * tmpColor.b
      } else if (VC) {
        r = VC.getX(k)
        gCol = VC.getY(k)
        bCol = VC.getZ(k)
      } else if (hasTint) {
        r = tmpColor.r
        gCol = tmpColor.g
        bCol = tmpColor.b
      }

      const u = U ? U.getX(k) : 0
      const vv = U ? U.getY(k) : 0
      const ph = APH ? APH.getX(k) : 0
      const pat = hasPatOverride ? fixedPat : (AP ? Math.round(AP.getX(k)) & 0xff : 0)

      indices[i] = packer.addVertex(vx, vy, vz, nx, ny, nz, r, gCol, bCol, u, vv, ph, pat)
    }

    const out = packer.finish(indices, len)
    for (const grp of geo.groups) out.addGroup(grp.start, grp.count, grp.materialIndex)
    return out
  } finally {
    if (cloned) src.dispose()
  }
}

/** 估算几何占用顶点 + 索引缓冲区字节数（预算排查用）。 */
export function geometryBytes(geo: THREE.BufferGeometry): number {
  let bytes = geo.index ? geo.index.array.byteLength : 0
  for (const attr of Object.values(geo.attributes)) {
    bytes += attr.array.byteLength
  }
  return bytes
}
