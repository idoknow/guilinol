/**
 * IDOK-644 阶段1 只读 NPC 诊断（?mldDiag=1 / ?verify 才挂 window.__mldDiag；阶段1 验收后还原 runtime/park 挂载）。
 *
 * - profileCityAvatar()：8 个固定路人样例，用当前真实 WebGLRenderer 在独立临时场景实测 native DC/△，
 *   逐子网格统计顶点 / 三角 / 几何字节 / 纹理字节 / 骨骼（含手指骨），再对比「去描边、去 laugh-face、
 *   去 BUILTIN_PACK、去/留 backpack、手指骨权重折叠进 hand_l/hand_r、合并单一 SkinnedMesh + MeshLambertMaterial」
 *   的假想单 DC 方案（同样实测）。临时资源全部当场 dispose，不改园区场景。
 * - crowdDiag()：园区场景可见人群网格（mld-crowd-glol* / baked / baked-hd / mid / shadow / mld-mascot*）
 *   按名字分桶的 DC 与 △（drawRange × InstancedMesh.count 口径同 core/park liveTriangles），附 crowdStats / frameStats。
 */
import * as THREE from 'three'

type CrowdModule = typeof import('../../../traffic/crowd.ts')
type OutfitModule = typeof import('../../../walk/outfits.ts')
type PasserbyLook = Parameters<CrowdModule['buildPasserby']>[0]

export interface NpcDiagHost {
  scene: THREE.Scene
  renderer: THREE.WebGLRenderer
  crowdStats(): { simulated: number; near: number; mid: number }
  frameStats(): unknown
  /** IDOK-644：人群只读位置快照（crowd.debugPositions → park.ts 注入）；缺省返回空。 */
  crowdPositions?: () => CrowdPosition[]
}

export interface CrowdPosition {
  x: number
  y: number
  z: number
  yaw: number
  activity: string
}

export interface DenseCluster {
  x: number
  y: number
  z: number
  count: number
  /** 其中排队 / 上客 / 坐姿活动的人数。 */
  queueCount: number
  radius: number
  /** 建议 teleportInPark 站位（聚落外 2.8 m，朝向聚落中心）。 */
  teleport: { x: number; z: number; yaw: number }
}

interface MeshStat {
  name: string
  visible: boolean
  isSkinned: boolean
  verts: number
  tris: number
  indexCount: number
  geomBytes: number
  texBytes: number
  bones?: number
  fingerBones?: number
}

interface MergedStat {
  drawCalls: number
  triangles: number
  verts: number
  bones: number
  foldedFingerBones: number
  indexedGeomBytes: number
  nonIndexedGeomBytes: number
  sources: string[]
}

interface SampleReport {
  id: string
  body: 'm' | 'f'
  age: string
  look: string
  note: string
  native: { drawCalls: number; triangles: number }
  meshes: MeshStat[]
  builtinPack: { builtinPackTris: number; bodyTrisNoPack: number; totalIndexCount: number; drawRangeCountBefore: number } | null
  mergedWithBackpack: MergedStat | null
  mergedNoBackpack: MergedStat | null
}

export interface CityAvatarProfileReport {
  samples: SampleReport[]
  rendererMemory: { geometriesBefore: number; geometriesAfter: number; texturesBefore: number; texturesAfter: number }
}

interface CrowdBucket {
  meshes: number
  dc: number
  tris: number
  byMeshName: Record<string, { meshes: number; dc: number; tris: number }>
}

export interface CrowdDiagReport {
  byName: Record<string, CrowdBucket>
  totalDc: number
  totalTris: number
  crowdStats: { simulated: number; near: number; mid: number }
  frameStats: unknown
}

export interface NpcDiag {
  profileCityAvatar(): Promise<CityAvatarProfileReport>
  crowdDiag(): CrowdDiagReport
  /** IDOK-644：当前场景所有活跃 NPC 的 {x,y,z,yaw,activity}（园区局部系，只读）。 */
  crowdPositions(): CrowdPosition[]
  /** IDOK-644：只读扫描最密集人群聚落（~13 人排队帧 / 贴脸帧稳定取景用），按人数降序。 */
  findDenseQueue(): DenseCluster[]
}

declare global {
  interface Window {
    __mldDiag?: NpcDiag
  }
}

export function npcDiagEnabled(): boolean {
  if (typeof location === 'undefined') return false
  const q = new URLSearchParams(location.search)
  return q.get('mldDiag') === '1' || q.has('verify')
}

export function mountNpcDiag(diag: NpcDiag): void {
  if (npcDiagEnabled()) window.__mldDiag = diag
}

export function unmountNpcDiag(): void {
  if (typeof window !== 'undefined') delete window.__mldDiag
}

const FINGER = /^(index|middle|pinky|ring|thumb)_/
const SKIP_MESH = new Set(['creator-body-outline', 'creator-outline', 'laugh-face'])
const BACKPACK_NAME = 'passer-by backpack'
const CROWD_NAME = /^mld-crowd-glol|^mld-crowd-gpu-skin|^mld-crowd-protob|^mld-crowd-mid$|^mld-crowd-shadow$|^mld-mascot/
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'specularMap', 'envMap', 'lightMap'] as const

const SAMPLES: readonly { id: string; body: 'm' | 'f'; age: PasserbyLook['age']; look: PasserbyLook['look']; note: string }[] = [
  { id: 'a', body: 'm', age: 'young', look: 'basic', note: 'm + young + basic' },
  { id: 'b', body: 'm', age: 'student', look: 'campus', note: 'm + student + campus（passer-by backpack）' },
  { id: 'c', body: 'm', age: 'young', look: 'hoodie', note: 'm + young + hoodie（starterDetails 帽兜）' },
  { id: 'd', body: 'm', age: 'middle', look: 'office', note: 'm + middle + office（starterDetails 领子/翻领）' },
  { id: 'e', body: 'm', age: 'young', look: 'denim', note: 'm + young + denim（starterDetails 翻领）' },
  { id: 'f', body: 'f', age: 'young', look: 'basic', note: 'f + young + basic' },
  { id: 'g', body: 'f', age: 'young', look: 'outdoor', note: 'f + young + outdoor（creator-skirt）' },
  { id: 'h', body: 'f', age: 'middle', look: 'knit', note: 'f + middle + knit（creator-skirt）' },
]

function geomBytes(g: THREE.BufferGeometry): number {
  let n = g.getIndex()?.array.byteLength ?? 0
  for (const key of Object.keys(g.attributes)) {
    const a = g.attributes[key] as THREE.BufferAttribute | THREE.InterleavedBufferAttribute
    n += a.array.byteLength
  }
  return n
}

function drawnTris(g: THREE.BufferGeometry): number {
  const idx = g.getIndex()
  const total = idx ? idx.count : g.getAttribute('position')?.count ?? 0
  const from = Math.max(0, g.drawRange.start)
  const drawn = Math.max(0, Math.min(total, from + g.drawRange.count) - from)
  return (Number.isFinite(drawn) ? drawn : total) / 3
}

function texBytesOf(material: THREE.Material): number {
  let n = 0
  const rec = material as unknown as Record<string, unknown>
  for (const key of TEX_KEYS) {
    const t = rec[key]
    if (t instanceof THREE.Texture) {
      const img = t.image as { width?: number; height?: number } | undefined
      n += (img?.width ?? 0) * (img?.height ?? 0) * 4
    }
  }
  return n
}

function meshStats(root: THREE.Object3D): MeshStat[] {
  const out: MeshStat[] = []
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return
    const g = o.geometry
    const idx = g.getIndex()
    const entry: MeshStat = {
      name: o.name || '(unnamed)',
      visible: o.visible,
      isSkinned: o instanceof THREE.SkinnedMesh,
      verts: g.getAttribute('position')?.count ?? 0,
      tris: drawnTris(g),
      indexCount: idx?.count ?? 0,
      geomBytes: geomBytes(g),
      texBytes: (Array.isArray(o.material) ? o.material : [o.material]).reduce((s, m) => s + texBytesOf(m), 0),
    }
    if (o instanceof THREE.SkinnedMesh) {
      entry.bones = o.skeleton.bones.length
      entry.fingerBones = o.skeleton.bones.filter(b => FINGER.test(b.name)).length
    }
    out.push(entry)
  })
  return out
}

export function createNpcDiag(host: NpcDiagHost): NpcDiag {
  /** 真实 renderer 实测一次 render 的精确 DC/△（借 autoReset 与渲染目标，用完还原）。 */
  const measure = (scene: THREE.Scene, cam: THREE.Camera): { drawCalls: number; triangles: number } => {
    const r = host.renderer
    const info = r.info
    const prevAuto = info.autoReset
    const prevTarget = r.getRenderTarget()
    info.autoReset = false
    try {
      r.setRenderTarget(null)
      info.reset()
      r.render(scene, cam)
      return { drawCalls: info.render.calls, triangles: info.render.triangles }
    } finally {
      info.autoReset = prevAuto
      r.setRenderTarget(prevTarget)
    }
  }

  const tmpSetup = (): { tmp: THREE.Scene; cam: THREE.PerspectiveCamera } => {
    const tmp = new THREE.Scene()
    const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 200)
    cam.position.set(0, 1.2, 4)
    cam.lookAt(0, 0.9, 0)
    cam.updateMatrixWorld()
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.1)
    const sun = new THREE.DirectionalLight(0xffffff, 1.6)
    sun.position.set(2, 4, 3)
    tmp.add(hemi, sun)
    return { tmp, cam }
  }

  /**
   * 合并假想方案：可见子网格（去描边 / laugh-face，可选去 backpack）→ 单一索引 SkinnedMesh。
   * 手指骨权重折叠进 hand_l/hand_r（26 核骨）；刚性件（头发 / 五官 / 细节 / 背包）整顶点挂最近祖先骨。
   * 顶点取当前节点变换落位（诊断口径：DC/△/字节精确，姿势仅供目测）。
   */
  const mergedMeasure = (
    instance: THREE.Object3D,
    body: THREE.SkinnedMesh,
    bodyIndexCount: number,
    keepBackpack: boolean,
    tmp: THREE.Scene,
    cam: THREE.Camera,
  ): MergedStat => {
    const coreBones: THREE.Bone[] = []
    const coreInverses: THREE.Matrix4[] = []
    body.skeleton.bones.forEach((b, i) => {
      if (!FINGER.test(b.name)) {
        coreBones.push(b)
        coreInverses.push(body.skeleton.boneInverses[i])
      }
    })
    const coreIndex = new Map(coreBones.map((b, i) => [b.name, i] as const))
    const foldedFingerBones = body.skeleton.bones.length - coreBones.length
    const targetName = (name: string): string => (FINGER.test(name) ? 'hand_' + (name.endsWith('_l') ? 'l' : 'r') : name)

    const sources: THREE.Mesh[] = []
    instance.traverseVisible(o => {
      if (!(o instanceof THREE.Mesh) || SKIP_MESH.has(o.name)) return
      if (!keepBackpack && o.name === BACKPACK_NAME) return
      sources.push(o)
    })

    const invRoot = new THREE.Matrix4().copy(instance.matrixWorld).invert()
    const invBodyRel = new THREE.Matrix4().multiplyMatrices(invRoot, body.matrixWorld).invert()
    const pos: number[] = [], norm: number[] = [], col: number[] = [], si: number[] = [], sw: number[] = [], indices: number[] = []
    const v = new THREE.Vector3(), n = new THREE.Vector3()
    const white = new THREE.Color(1, 1, 1)

    for (const mesh of sources) {
      const g = mesh.geometry
      const P = g.getAttribute('position') as THREE.BufferAttribute | undefined
      if (!P) continue
      if (!g.getAttribute('normal')) g.computeVertexNormals()
      const N = g.getAttribute('normal') as THREE.BufferAttribute
      const C = g.getAttribute('color') as THREE.BufferAttribute | undefined
      const SI = g.getAttribute('skinIndex') as THREE.BufferAttribute | undefined
      const SW = g.getAttribute('skinWeight') as THREE.BufferAttribute | undefined
      const skinnedMesh = mesh instanceof THREE.SkinnedMesh && SI && SW ? mesh : null
      const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material & { color?: THREE.Color }
      const matColor = mat.color ?? white
      const rel = new THREE.Matrix4().multiplyMatrices(invBodyRel, new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld))
      const nmat = new THREE.Matrix3().getNormalMatrix(rel)
      const idxAttr = g.getIndex()
      const total = idxAttr ? idxAttr.count : P.count
      const from = Math.max(0, g.drawRange.start)
      let end = Math.min(total, from + g.drawRange.count)
      if (!Number.isFinite(end)) end = total
      if (mesh === body) end = Math.min(end, bodyIndexCount) // 去 BUILTIN_PACK（partition 后 pack 三角在尾部）
      const remap = new Map<number, number>()
      const pushVert = (i: number): number => {
        const hit = remap.get(i)
        if (hit !== undefined) return hit
        const out = pos.length / 3
        remap.set(i, out)
        v.fromBufferAttribute(P, i).applyMatrix4(rel)
        pos.push(v.x, v.y, v.z)
        n.fromBufferAttribute(N, i).applyMatrix3(nmat).normalize()
        norm.push(n.x, n.y, n.z)
        if (C) col.push(matColor.r * C.getX(i), matColor.g * C.getY(i), matColor.b * C.getZ(i))
        else col.push(matColor.r, matColor.g, matColor.b)
        const acc = new Map<number, number>()
        const add = (boneName: string, w: number): void => {
          if (w <= 0) return
          const ci = coreIndex.get(targetName(boneName))
          if (ci === undefined) return
          acc.set(ci, (acc.get(ci) ?? 0) + w)
        }
        if (skinnedMesh && SI && SW) {
          for (let k = 0; k < 4; k++) {
            const b = skinnedMesh.skeleton.bones[Math.round(SI.getComponent(i, k))]
            if (b) add(b.name, SW.getComponent(i, k))
          }
        } else {
          let anc: THREE.Object3D | null = mesh.parent
          while (anc && !(anc as THREE.Bone).isBone) anc = anc.parent
          add(anc?.name ?? 'pelvis', 1)
        }
        const top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)
        const sum = top.reduce((s, [, w]) => s + w, 0) || 1
        for (let k = 0; k < 4; k++) {
          si.push(top[k]?.[0] ?? 0)
          sw.push(top[k] ? top[k][1] / sum : 0)
        }
        return out
      }
      for (let c = from; c + 2 < end; c += 3) {
        const a = idxAttr ? idxAttr.getX(c) : c
        const b = idxAttr ? idxAttr.getX(c + 1) : c + 1
        const d = idxAttr ? idxAttr.getX(c + 2) : c + 2
        indices.push(pushVert(a), pushVert(b), pushVert(d))
      }
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4))
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4))
    geometry.setIndex(indices)
    const material = new THREE.MeshLambertMaterial({ vertexColors: true })
    const merged = new THREE.SkinnedMesh(geometry, material)
    merged.bind(new THREE.Skeleton(coreBones, coreInverses), body.bindMatrix)
    merged.frustumCulled = false
    instance.visible = false
    tmp.add(merged)
    const m = measure(tmp, cam)
    tmp.remove(merged)
    instance.visible = true
    const indexedGeomBytes = geomBytes(geometry)
    const ni = geometry.toNonIndexed()
    const nonIndexedGeomBytes = geomBytes(ni)
    ni.dispose()
    merged.skeleton.dispose()
    geometry.dispose()
    material.dispose()
    return {
      drawCalls: m.drawCalls,
      triangles: m.triangles,
      verts: pos.length / 3,
      bones: coreBones.length,
      foldedFingerBones,
      indexedGeomBytes,
      nonIndexedGeomBytes,
      sources: sources.map(s => s.name || '(unnamed)'),
    }
  }

  const disposeTree = (root: THREE.Object3D): void => {
    const geos = new Set<THREE.BufferGeometry>()
    const mats = new Set<THREE.Material>()
    root.traverse(o => {
      if (o instanceof THREE.Mesh) {
        geos.add(o.geometry)
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m)
      }
      if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose()
    })
    // 纹理不 dispose：laugh-face 的 CanvasTexture 是模块级共享缓存（creator-face sharedLaugh）。
    geos.forEach(g => g.dispose())
    mats.forEach(m => m.dispose())
  }

  const profileSample = async (
    s: (typeof SAMPLES)[number],
    crowdMod: CrowdModule,
    outfitsMod: OutfitModule,
  ): Promise<SampleReport> => {
    const profile = crowdMod.AGE_PROFILES[s.age]
    const [lo, hi] = profile.height
    const look: PasserbyLook = {
      v: 1,
      body: s.body,
      skin: 2,
      face: 0,
      brows: 0,
      eyes: 0,
      hair: s.body === 'm' ? 'm_crop' : 'f_pony',
      hairColor: 0,
      look: s.look,
      createdAt: 1,
      age: s.age,
      height: ((lo + hi) / 2) * (s.body === 'f' ? 0.96 : 1),
      girth: profile.girth,
    }
    const tpl = await crowdMod.buildPasserby(look, () => 0.25)
    const gait = crowdMod.passerbyInstance(tpl, 0)
    const { tmp, cam } = tmpSetup()
    try {
      tmp.add(gait.instance)
      tmp.updateMatrixWorld(true)
      const native = measure(tmp, cam)
      const meshes = meshStats(gait.instance)
      const skinned: THREE.SkinnedMesh[] = []
      gait.instance.traverse(o => {
        if (o instanceof THREE.SkinnedMesh) skinned.push(o)
      })
      skinned.sort((a, b) => b.skeleton.bones.length - a.skeleton.bones.length)
      const body = skinned[0] ?? null
      let builtinPack: SampleReport['builtinPack'] = null
      let mergedWithBackpack: MergedStat | null = null
      let mergedNoBackpack: MergedStat | null = null
      if (body) {
        const drawRangeCountBefore = body.geometry.drawRange.count
        // partition 会重排索引并把 drawRange 放开到全量：native 读数与逐网格统计已先取。
        const partition = outfitsMod.partitionCityWalkerGeometry(body)
        if (partition) {
          builtinPack = {
            builtinPackTris: (partition.totalIndexCount - partition.bodyIndexCount) / 3,
            bodyTrisNoPack: partition.bodyIndexCount / 3,
            totalIndexCount: partition.totalIndexCount,
            drawRangeCountBefore,
          }
          mergedWithBackpack = mergedMeasure(gait.instance, body, partition.bodyIndexCount, true, tmp, cam)
          mergedNoBackpack = mergedMeasure(gait.instance, body, partition.bodyIndexCount, false, tmp, cam)
        }
      }
      return { id: s.id, body: s.body, age: s.age, look: s.look, note: s.note, native, meshes, builtinPack, mergedWithBackpack, mergedNoBackpack }
    } finally {
      gait.mixer.stopAllAction()
      gait.mixer.uncacheRoot(gait.instance)
      tmp.remove(gait.instance)
      disposeTree(tpl.scene)
      disposeTree(gait.instance)
      tmp.clear()
    }
  }

  return {
    async profileCityAvatar(): Promise<CityAvatarProfileReport> {
      const crowdMod = await import('../../../traffic/crowd.ts')
      const outfitsMod = await import('../../../walk/outfits.ts')
      const mem = host.renderer.info.memory
      const geometriesBefore = mem.geometries
      const texturesBefore = mem.textures
      const samples: SampleReport[] = []
      for (const s of SAMPLES) samples.push(await profileSample(s, crowdMod, outfitsMod))
      return {
        samples,
        rendererMemory: { geometriesBefore, geometriesAfter: mem.geometries, texturesBefore, texturesAfter: mem.textures },
      }
    },

    crowdDiag(): CrowdDiagReport {
      const byName: Record<string, CrowdBucket> = {}
      let totalDc = 0
      let totalTris = 0
      host.scene.traverseVisible(obj => {
        if (!(obj instanceof THREE.Mesh)) return
        if (!obj.layers.isEnabled(0)) return
        let key: string | null = null
        for (let p: THREE.Object3D | null = obj; p; p = p.parent) {
          if (CROWD_NAME.test(p.name)) {
            key = p.name
            break
          }
        }
        if (!key) return
        const inst = obj instanceof THREE.InstancedMesh
        const dc = inst ? (obj.count > 0 ? 1 : 0) : 1
        const tris = Math.round(drawnTris(obj.geometry) * (inst ? obj.count : 1))
        const bucket = (byName[key] ??= { meshes: 0, dc: 0, tris: 0, byMeshName: {} })
        bucket.meshes++
        bucket.dc += dc
        bucket.tris += tris
        const meshName = obj.name || '(unnamed)'
        const sub = (bucket.byMeshName[meshName] ??= { meshes: 0, dc: 0, tris: 0 })
        sub.meshes++
        sub.dc += dc
        sub.tris += tris
        totalDc += dc
        totalTris += tris
      })
      return { byName, totalDc, totalTris, crowdStats: host.crowdStats(), frameStats: host.frameStats() }
    },

    crowdPositions(): CrowdPosition[] {
      return host.crowdPositions ? host.crowdPositions() : []
    },

    findDenseQueue(): DenseCluster[] {
      const pts = (host.crowdPositions ? host.crowdPositions() : []).map(p => ({ ...p }))
      const R = 2.5
      const R2 = R * R
      const CELL = 3
      const out: DenseCluster[] = []
      const isQueue = (a: string) => a === 'queue' || a === 'board' || a === 'sit' || a === 'ride'
      while (pts.length > 0 && out.length < 12) {
        // 网格桶里找 3×3 邻域人数最多的种子格。
        const cells = new Map<string, number[]>()
        pts.forEach((p, i) => {
          const key = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`
          const list = cells.get(key)
          if (list) list.push(i)
          else cells.set(key, [i])
        })
        let bestKey = ''
        let bestN = -1
        for (const key of cells.keys()) {
          const [cx, cz] = key.split(',').map(Number)
          let n = 0
          for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) n += cells.get(`${cx + dx},${cz + dz}`)?.length ?? 0
          if (n > bestN) {
            bestN = n
            bestKey = key
          }
        }
        const seed = pts[cells.get(bestKey)![0]]
        const members: typeof pts = []
        const rest: typeof pts = []
        for (const p of pts) {
          const dx = p.x - seed.x
          const dz = p.z - seed.z
          if (dx * dx + dz * dz <= R2) members.push(p)
          else rest.push(p)
        }
        let cx = 0
        let cy = 0
        let cz = 0
        let queueCount = 0
        for (const p of members) {
          cx += p.x
          cy += p.y
          cz += p.z
          if (isQueue(p.activity)) queueCount++
        }
        cx /= members.length
        cy /= members.length
        cz /= members.length
        let radius = 0
        for (const p of members) radius = Math.max(radius, Math.hypot(p.x - cx, p.z - cz))
        // 建议站位：聚落外 2.8 m，黄金角散开多个聚落的取景方向，朝向聚落中心。
        const a = out.length * 2.399963
        const tx = cx + Math.sin(a) * 2.8
        const tz = cz + Math.cos(a) * 2.8
        out.push({ x: cx, y: cy, z: cz, count: members.length, queueCount, radius, teleport: { x: tx, z: tz, yaw: Math.atan2(cx - tx, cz - tz) } })
        pts.length = 0
        pts.push(...rest)
      }
      out.sort((a, b) => b.count - a.count)
      return out
    },
  }
}