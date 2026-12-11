/**
 * 园区 GPU 资源账本（L2 运行时）：登记 geometry / material / texture / renderTarget，
 * 按 owner（StreamOwner 或簇 key）分组并支持共享引用计数；release / releaseAll 对账返回 DisposeCounts，
 * 并可输出未释放清单用于离园泄漏归零验收。
 */
import * as THREE from 'three'
import type { DisposeCounts } from '../../kit.ts'
import type { StreamOwner } from './types.ts'

export type LedgerOwner = StreamOwner | (string & {})
export type LedgerResourceKind = 'geometry' | 'material' | 'texture' | 'renderTarget'

export interface LedgerResourceCount extends DisposeCounts {
  readonly renderTargets: number
}

export interface LedgerEntryInfo {
  readonly kind: LedgerResourceKind
  readonly owner: string
  readonly label: string
}

export interface LedgerReport {
  /** 当前仍存活未释放的唯一资源数（releaseAll 后应全为 0）。 */
  readonly active: LedgerResourceCount
  /** 累计登记过的唯一资源数。 */
  readonly totalTracked: LedgerResourceCount
  /** 累计实际调用 dispose() 释放的资源数。 */
  readonly totalDisposed: LedgerResourceCount
  /** 按 owner 分组的当前未释放计数。 */
  readonly byOwner: Readonly<Record<string, LedgerResourceCount>>
  /** 当前未释放条目明细（含 owner 与标签，便于排查泄漏源头）。 */
  readonly unreleased: readonly LedgerEntryInfo[]
  /** 全部四类资源是否归零。 */
  readonly clean: boolean
}

export interface TrackObjectOptions {
  /** 是否登记树中 BufferGeometry（默认 true）。 */
  readonly geometries?: boolean
  /** 是否登记树中 Material（默认 false，避免把共享材质错归到单簇）。 */
  readonly materials?: boolean
  /** 是否登记材质上挂载的 Texture（默认 false）。 */
  readonly textures?: boolean
  /** 调试标签前缀。 */
  readonly label?: string
}

export interface LedgerAudit {
  readonly untrackedGeometries: number
  readonly untrackedMaterials: number
  readonly untrackedTextures: number
}

interface TrackRecord {
  readonly owners: Set<string>
  label: string
  disposed: boolean
}

interface OwnerBucket {
  readonly geometries: Set<THREE.BufferGeometry>
  readonly materials: Set<THREE.Material>
  readonly textures: Set<THREE.Texture>
  readonly renderTargets: Set<THREE.WebGLRenderTarget>
  readonly instanced: Set<THREE.InstancedMesh>
}

interface MutableCount {
  geometries: number
  materials: number
  textures: number
  renderTargets: number
}

function zeroCount(): MutableCount {
  return { geometries: 0, materials: 0, textures: 0, renderTargets: 0 }
}

function freezeCount(c: MutableCount): LedgerResourceCount {
  return {
    geometries: c.geometries,
    materials: c.materials,
    textures: c.textures,
    renderTargets: c.renderTargets,
  }
}

function makeBucket(): OwnerBucket {
  return {
    geometries: new Set(),
    materials: new Set(),
    textures: new Set(),
    renderTargets: new Set(),
    instanced: new Set(),
  }
}

function collectMaterialTextures(mat: THREE.Material, out: Set<THREE.Texture>): void {
  for (const val of Object.values(mat as unknown as Record<string, unknown>)) {
    if (val instanceof THREE.Texture) out.add(val)
  }
  if (mat instanceof THREE.ShaderMaterial) {
    for (const u of Object.values(mat.uniforms)) {
      if (u && u.value instanceof THREE.Texture) out.add(u.value)
    }
  }
}

/** GPU 资源账本：同一资源可由多个 owner 共享，最后一个 owner 释放时才真正 dispose。 */
export class ResourceLedger {
  private readonly geometries = new Map<THREE.BufferGeometry, TrackRecord>()
  private readonly materials = new Map<THREE.Material, TrackRecord>()
  private readonly textures = new Map<THREE.Texture, TrackRecord>()
  private readonly renderTargets = new Map<THREE.WebGLRenderTarget, TrackRecord>()
  private readonly owners = new Map<string, OwnerBucket>()
  private readonly tracked: MutableCount = zeroCount()
  private readonly disposed: MutableCount = zeroCount()

  private bucket(owner: LedgerOwner): OwnerBucket {
    let b = this.owners.get(owner)
    if (!b) {
      b = makeBucket()
      this.owners.set(owner, b)
    }
    return b
  }

  private addResource<T>(
    table: Map<T, TrackRecord>,
    bucketSet: Set<T>,
    owner: LedgerOwner,
    resource: T,
    counterKey: keyof MutableCount,
    label: string,
  ): T {
    let rec = table.get(resource)
    if (!rec) {
      rec = { owners: new Set(), label, disposed: false }
      table.set(resource, rec)
      this.tracked[counterKey]++
    } else if (!rec.label && label) {
      rec.label = label
    }
    rec.owners.add(owner)
    bucketSet.add(resource)
    return resource
  }

  trackGeometry<T extends THREE.BufferGeometry>(owner: LedgerOwner, geo: T, label = geo.name || 'geometry'): T {
    return this.addResource<THREE.BufferGeometry>(this.geometries, this.bucket(owner).geometries, owner, geo, 'geometries', label) as T
  }

  trackMaterial<T extends THREE.Material>(owner: LedgerOwner, mat: T, label = mat.name || mat.type || 'material'): T {
    return this.addResource<THREE.Material>(this.materials, this.bucket(owner).materials, owner, mat, 'materials', label) as T
  }

  trackTexture<T extends THREE.Texture>(owner: LedgerOwner, tex: T, label = tex.name || 'texture'): T {
    return this.addResource<THREE.Texture>(this.textures, this.bucket(owner).textures, owner, tex, 'textures', label) as T
  }

  trackRenderTarget<T extends THREE.WebGLRenderTarget>(owner: LedgerOwner, rt: T, label = 'renderTarget'): T {
    return this.addResource<THREE.WebGLRenderTarget>(this.renderTargets, this.bucket(owner).renderTargets, owner, rt, 'renderTargets', label) as T
  }

  /** 遍历 Object3D 批量登记几何（及可选材质、贴图与 InstancedMesh 实例缓冲）。 */
  trackObject(owner: LedgerOwner, root: THREE.Object3D, opts: TrackObjectOptions = {}): void {
    const trackGeo = opts.geometries ?? true
    const trackMat = opts.materials ?? false
    const trackTex = opts.textures ?? false
    const prefix = opts.label ? `${opts.label}:` : ''
    const b = this.bucket(owner)
    const matSet = new Set<THREE.Material>()

    root.traverse(obj => {
      const name = obj.name || obj.type
      if (obj instanceof THREE.InstancedMesh) {
        b.instanced.add(obj)
      }
      const mesh = obj as THREE.Mesh
      if (trackGeo && mesh.geometry instanceof THREE.BufferGeometry) {
        this.trackGeometry(owner, mesh.geometry, `${prefix}${name}`)
      }
      if (trackMat || trackTex) {
        const m = mesh.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(m)) {
          for (const item of m) if (item instanceof THREE.Material) matSet.add(item)
        } else if (m instanceof THREE.Material) {
          matSet.add(m)
        }
      }
    })

    if (trackMat) {
      for (const m of matSet) {
        this.trackMaterial(owner, m, `${prefix}${m.name || m.type}`)
      }
    }
    if (trackTex) {
      const texSet = new Set<THREE.Texture>()
      for (const m of matSet) collectMaterialTextures(m, texSet)
      for (const t of texSet) {
        this.trackTexture(owner, t, `${prefix}${t.name || 'texture'}`)
      }
    }
  }

  /** 解除某 owner 对指定资源的记账归属但不调用 dispose（用于所有权移交）。 */
  untrack(
    owner: LedgerOwner,
    resource: THREE.BufferGeometry | THREE.Material | THREE.Texture | THREE.WebGLRenderTarget,
  ): boolean {
    const b = this.owners.get(owner)
    if (!b) return false
    if (resource instanceof THREE.BufferGeometry) {
      return this.detachOne(this.geometries, b.geometries, owner, resource)
    }
    if (resource instanceof THREE.Material) {
      return this.detachOne(this.materials, b.materials, owner, resource)
    }
    if (resource instanceof THREE.Texture) {
      return this.detachOne(this.textures, b.textures, owner, resource)
    }
    return this.detachOne(this.renderTargets, b.renderTargets, owner, resource)
  }

  private detachOne<T>(table: Map<T, TrackRecord>, bucketSet: Set<T>, owner: string, resource: T): boolean {
    if (!bucketSet.delete(resource)) return false
    const rec = table.get(resource)
    if (!rec) return false
    rec.owners.delete(owner)
    if (rec.owners.size === 0) table.delete(resource)
    return true
  }

  private releaseOne<T extends { dispose(): void }>(
    table: Map<T, TrackRecord>,
    owner: string,
    resource: T,
    counterKey: keyof MutableCount,
  ): boolean {
    const rec = table.get(resource)
    if (!rec) return false
    rec.owners.delete(owner)
    if (rec.owners.size > 0 || rec.disposed) return false
    rec.disposed = true
    table.delete(resource)
    resource.dispose()
    this.disposed[counterKey]++
    return true
  }

  /** 释放单个 owner 独占的全部 GPU 资源；返回本次实际释放的 DisposeCounts（renderTarget 计入 textures）。 */
  release(owner: LedgerOwner): DisposeCounts {
    const b = this.owners.get(owner)
    if (!b) return { geometries: 0, materials: 0, textures: 0 }
    this.owners.delete(owner)

    let geometries = 0
    let materials = 0
    let textures = 0

    for (const im of b.instanced) im.dispose()
    b.instanced.clear()

    // 先释放 RT，同时清理可能被重复登记在同一 owner 下的 RT 内部纹理避免二次释放。
    for (const rt of b.renderTargets) {
      if (b.textures.has(rt.texture)) {
        this.detachOne(this.textures, b.textures, owner, rt.texture)
      }
      if (this.releaseOne(this.renderTargets, owner, rt, 'renderTargets')) textures++
    }
    for (const geo of b.geometries) {
      if (this.releaseOne(this.geometries, owner, geo, 'geometries')) geometries++
    }
    for (const tex of b.textures) {
      if (this.releaseOne(this.textures, owner, tex, 'textures')) textures++
    }
    for (const mat of b.materials) {
      if (this.releaseOne(this.materials, owner, mat, 'materials')) materials++
    }

    b.geometries.clear()
    b.materials.clear()
    b.textures.clear()
    b.renderTargets.clear()
    return { geometries, materials, textures }
  }

  /** 释放所有以指定前缀开头的 owner（如整片区或单簇的多档子 owner）。 */
  releasePrefix(prefix: string): DisposeCounts {
    const matched: string[] = []
    for (const key of this.owners.keys()) {
      if (key === prefix || key.startsWith(prefix)) matched.push(key)
    }
    let geometries = 0
    let materials = 0
    let textures = 0
    for (const key of matched) {
      const c = this.release(key)
      geometries += c.geometries
      materials += c.materials
      textures += c.textures
    }
    return { geometries, materials, textures }
  }

  /** 释放全部已登记资源并清空账本（离园调用）。 */
  releaseAll(): DisposeCounts {
    const keys = [...this.owners.keys()]
    let geometries = 0
    let materials = 0
    let textures = 0
    for (const key of keys) {
      const c = this.release(key)
      geometries += c.geometries
      materials += c.materials
      textures += c.textures
    }
    // 兜底清理任何孤立引用，保证对账清零。
    for (const rt of [...this.renderTargets.keys()]) {
      rt.dispose()
      this.renderTargets.delete(rt)
      this.disposed.renderTargets++
      textures++
    }
    for (const geo of [...this.geometries.keys()]) {
      geo.dispose()
      this.geometries.delete(geo)
      this.disposed.geometries++
      geometries++
    }
    for (const tex of [...this.textures.keys()]) {
      tex.dispose()
      this.textures.delete(tex)
      this.disposed.textures++
      textures++
    }
    for (const mat of [...this.materials.keys()]) {
      mat.dispose()
      this.materials.delete(mat)
      this.disposed.materials++
      materials++
    }
    return { geometries, materials, textures }
  }

  /** 当前是否尚有指定 owner 的未释放项。 */
  hasOwner(owner: LedgerOwner): boolean {
    const b = this.owners.get(owner)
    if (!b) return false
    return b.geometries.size > 0 || b.materials.size > 0 || b.textures.size > 0 || b.renderTargets.size > 0
  }

  /** 账本对账报告：汇总存活项、按 owner 分布与未释放明细。 */
  report(): LedgerReport {
    const active: LedgerResourceCount = {
      geometries: this.geometries.size,
      materials: this.materials.size,
      textures: this.textures.size,
      renderTargets: this.renderTargets.size,
    }
    const byOwner: Record<string, LedgerResourceCount> = {}
    const unreleased: LedgerEntryInfo[] = []

    const sortedOwners = [...this.owners.keys()].sort()
    for (const owner of sortedOwners) {
      const b = this.owners.get(owner)
      if (!b) continue
      const c: LedgerResourceCount = {
        geometries: b.geometries.size,
        materials: b.materials.size,
        textures: b.textures.size,
        renderTargets: b.renderTargets.size,
      }
      if (c.geometries + c.materials + c.textures + c.renderTargets === 0) continue
      byOwner[owner] = c
      for (const g of b.geometries) {
        unreleased.push({ kind: 'geometry', owner, label: this.geometries.get(g)?.label ?? 'geometry' })
      }
      for (const m of b.materials) {
        unreleased.push({ kind: 'material', owner, label: this.materials.get(m)?.label ?? 'material' })
      }
      for (const t of b.textures) {
        unreleased.push({ kind: 'texture', owner, label: this.textures.get(t)?.label ?? 'texture' })
      }
      for (const rt of b.renderTargets) {
        unreleased.push({ kind: 'renderTarget', owner, label: this.renderTargets.get(rt)?.label ?? 'renderTarget' })
      }
    }

    const clean =
      active.geometries === 0 &&
      active.materials === 0 &&
      active.textures === 0 &&
      active.renderTargets === 0

    return {
      active,
      totalTracked: freezeCount(this.tracked),
      totalDisposed: freezeCount(this.disposed),
      byOwner,
      unreleased,
      clean,
    }
  }

  /** 扫描场景子树，核查是否存在未入账的几何 / 材质 / 贴图（离园前自检用）。 */
  auditScene(root: THREE.Object3D): LedgerAudit {
    const geos = new Set<THREE.BufferGeometry>()
    const mats = new Set<THREE.Material>()
    const texs = new Set<THREE.Texture>()
    root.traverse(obj => {
      const mesh = obj as THREE.Mesh
      if (mesh.geometry instanceof THREE.BufferGeometry && !this.geometries.has(mesh.geometry)) {
        geos.add(mesh.geometry)
      }
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(mat)) {
        for (const m of mat) if (m instanceof THREE.Material) mats.add(m)
      } else if (mat instanceof THREE.Material) {
        mats.add(mat)
      }
    })
    let untrackedMaterials = 0
    for (const m of mats) {
      if (!this.materials.has(m)) untrackedMaterials++
      collectMaterialTextures(m, texs)
    }
    let untrackedTextures = 0
    for (const t of texs) {
      if (!this.textures.has(t)) untrackedTextures++
    }
    return {
      untrackedGeometries: geos.size,
      untrackedMaterials,
      untrackedTextures,
    }
  }
}

export function createResourceLedger(): ResourceLedger {
  return new ResourceLedger()
}
