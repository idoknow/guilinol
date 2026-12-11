/**
 * 主体不消失（12-09 老板硬指标：任何模型主体在任何距离、任何降级档位都不许消失）——园区统一远看策略。
 *
 * 设施插件 / 节庆簇等「整组按距离藏」的根节点（HIDE_M、nearM 等）超距后由各自逻辑 visible = false：
 * 动画冻结、update 停掉，这一层照旧（省 CPU、省特效 DC）。这里只补一件事——根被藏起时，在原位画它的
 * 「静态主体代理」，保证远看轮廓永远在：
 *
 *  - 代理 = 根下实际可见的主体网格（非特效）烘成的顶点色三角汤，再按体素格（cellM）聚类减面：
 *    落进同一格的顶点并成一点，塌成点 / 线的三角形丢掉；但「细长件」（两点同格、最长边 ≥ 1.5 格，
 *    如护栏 / 轨道 / 立柱 / 缆绳）原样保留，远看骨架不断；
 *  - 每根烘两档：细档（cellM）与粗档（cellM × coarseK），离相机 coarseM 外用粗档；
 *  - 全园静止代理合成一张网格 1 DC（mld-far-keep:batch）：索引只列「藏着 + 在视锥内」的根、按距离取档，
 *    这组状态变了才重写（转头 / 走动跨档时，几十个包围球判定）；根自身在动的（大巴被开走等）单独 1 DC 跟随；
 *  - 特效不进代理（超距照藏）：粒子 / 精灵 / 线、加色混合、透明且不写深度、蒙皮（NPC / 吉祥物）、
 *    不在主画面层的、userData.mldFx = true 的；
 *  - 动画冻结在烘焙那一刻的姿态（远处动画可牺牲）；
 *  - userData.mldHideAll = true 的根（明确要求整组不画，如量 DC 差值）不画代理；
 *  - 近处保本体（keepM，12-09 全园体检）：各插件按自己的关键点（闸口 / 拍照点 / 场地中心）判远近，
 *    大件外沿离玩家可能只有二三十米却已经被藏、画成减面代理。代理包围盒离玩家水平 < keepM 的根改画本体：
 *    只在主画面那一次 render 里临时显示（keepShown），模块自己的显隐状态不动（动画照旧冻结）。
 *    动根（船、车架绕场走）按当前矩阵算包围盒，同样保本体，此时动根代理不画。
 *
 * 烘焙不在走动中现场做：进园 warm 时 prebake() 分片烘完全部已登记根；之后转远时只比对签名，
 * 根下网格集合变了（惰性升级本体）才排进后台队列，按每帧预算（budgetMs）分片重烘，旧代理先顶着。
 * 只有登记晚于 warm、从没烘过的根，才在首次转远时插队烘（同样分片）。
 */
import * as THREE from 'three'

export interface FarKeepStats {
  /** 登记的根数。 */
  readonly roots: number
  /** 本帧画着代理的根数。 */
  readonly shown: number
  /** 画着的代理三角形合计（合批后不做视锥剔除）。 */
  readonly tris: number
  /** 累计烘焙次数。 */
  readonly bakes: number
  /** 合批网格总三角形（全部静止代理）。 */
  readonly batchTris: number
  /** 减面前三角形合计（全部已烘代理）。 */
  readonly srcTris: number
  /** 跟随根变换、单独成 DC 的代理数。 */
  readonly moving: number
  /** 藏着却还没有代理的根（排队中 / 根下没有主体网格）——完整性自检，稳态应为空。 */
  readonly missing: readonly string[]
}

export interface FarKeepOptions {
  /** 减面体素格边长（米）；≤ 0 = 不减面。 */
  readonly cellM?: number
  /** 粗档体素格 = cellM × 此倍数（离相机 coarseM 以外用粗档）。 */
  readonly coarseK?: number
  /** 代理包围球离相机超过此距离（米）换粗档。 */
  readonly coarseM?: number
  /** 每帧烘焙预算（毫秒）。 */
  readonly budgetMs?: number
  /** 近处保本体：代理包围盒离玩家水平不到此距离（米）的根画本体不画代理；0 = 关。 */
  readonly keepM?: number
}

export interface FarKeep {
  /** 代理挂在这里（与被登记根同一局部系：parentSpace）。 */
  readonly group: THREE.Group
  /** 登记单个根。 */
  watch(root: THREE.Object3D): void
  /** 登记一个父节点：其直接子节点（含之后新挂上的）都按根处理。 */
  watchChildren(parent: THREE.Object3D): void
  /** 在所有根自身的 step 之后调用；给相机则合批索引按视锥剔除、按距离选粗细两档；给玩家位置（space 系）才做近处保本体。 */
  step(camera?: THREE.Camera, at?: { readonly x: number; readonly z: number }): void
  /** 主画面 render 前 true、后 false：近处保本体的根临时显示（模块读到的显隐不变）。 */
  keepShown(on: boolean): void
  /** 该根此刻是否被近处保本体（体检据此不算 hidden）。 */
  isKept(root: THREE.Object3D): boolean
  /** root 是否登记了远看代理（显示体检据此区分「整体收起」与「按玩法状态藏的子件」）。 */
  isWatched(root: THREE.Object3D): boolean
  /** 进园预烘：已登记的根不看当下显隐全部烘完（分片让出主线程）；结束时合批网格整体可见一帧供 warm 编译。 */
  prebake(sliceMs?: number): Promise<void>
  /** 调试：换体素格后全部重排烘焙。 */
  rebake(cellM?: number): void
  stats(): FarKeepStats
  /** 诊断：每根 [名, 细档三角, 粗档三角, 藏着, 当前档 0/1/2]。 */
  detail(): [string, number, number, boolean, number][]
  /** 显示体检：此刻画着代理、且代理顶点离 (x, z)（space 系）水平不到 r 米的根 [名, 最近距离 m, 档]。 */
  shownNear(x: number, z: number, r: number): [string, number, number][]
  dispose(): void
}

const DEFAULT_CELL_M = 0.45
const DEFAULT_COARSE_K = 2.4
const DEFAULT_COARSE_M = 140
/** 粗细换档滞回（米）。 */
const COARSE_HYST_M = 15
/** 视锥判定放宽：上一帧相机矩阵 + 快速转头，包围球放大这么多（米）。 */
const CULL_PAD_M = 6
const DEFAULT_BUDGET_MS = 2
/** 两点同格的三角形，最长边 ≥ 此倍格长视为细长件原样保留。 */
const KEEP_LONG = 1.5
/** 藏着的根巡检：每帧查一个根的签名（惰性建好 / 升级的本体补烘），同一根两次重烘至少隔这么久。 */
const RECHECK_MS = 4000
/** 烘焙分片粒度（三角形 / 顶点数）。 */
const SLICE = 2048
const DEFAULT_RGB = [0.78, 0.74, 0.68] as const

/** 一档代理：根局部系三角汤（非索引，每面一色、面法线）。 */
interface Lod {
  readonly pos: Float32Array
  readonly nor: Int8Array
  readonly col: Uint8Array
}

interface Chunk {
  readonly fine: Lod
  /** 粗档；与细档差不多时为 null（直接用细档）。 */
  readonly coarse: Lod | null
  /** 减面前三角形数。 */
  readonly src: number
}

/** 近处保本体的滞回（米）：保着的根要离开 keepM + 此值才换回代理。 */
const KEEP_HYST_M = 4

/** 0 = 不画，1 = 细档，2 = 粗档。 */
type Pick = 0 | 1 | 2

interface Rec {
  readonly root: THREE.Object3D
  chunk: Chunk | null
  /** 烘焙时根下主体网格集合签名。 */
  sig: number
  /** 烘过但根下没有主体网格。 */
  empty: boolean
  hidden: boolean
  queued: boolean
  /** 烘焙时根在 space 系的变换（静止代理按它摆进合批网格）。 */
  readonly rel: THREE.Matrix4
  /** 合批网格里细 / 粗两档的顶点区间（moving 时无效）。 */
  fineStart: number
  fineCount: number
  coarseStart: number
  coarseCount: number
  /** 世界系包围球（合批时算）。 */
  readonly sphere: THREE.Sphere
  /** 索引里当前列的档。 */
  pick: Pick
  /** 根自身在动：单独一张网格跟随。 */
  moving: THREE.Mesh | null
  /** 上次烘完的时刻（ms）：藏着期间巡检重烘的节流。 */
  bakedAt: number
  /** 细档代理在根局部系的包围盒（烘完时算；动根也能按当前矩阵换到 space 系判远近）。 */
  readonly lbox: THREE.Box3
  /** 近处保本体：藏着但离玩家近，画本体不画代理。 */
  kept: boolean
  /** 已按 rel 摆进当前合批数组（[fineStart, fineStart + fine + coarse) 下次重建整段原样搬；重烘 / 转跟随时作废）。 */
  placed: boolean
  /** 细档代理在 space 系的包围球（摆放时算；重建时只换到世界系）。 */
  readonly lsphere: THREE.Sphere
}

interface Job {
  readonly rec: Rec
  readonly sig: number
  readonly it: Generator<void, Chunk | null, void>
}

/** GPU 摆位件的部件矩阵（userData.mldParts 显式登记，或 ShaderMaterial 的 uParts uniform）。 */
export function partMatsOf(mesh: THREE.Mesh): readonly THREE.Matrix4[] | null {
  const own = mesh.userData.mldParts as THREE.Matrix4[] | undefined
  if (Array.isArray(own)) return own
  const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as (THREE.Material & { uniforms?: Record<string, { value: unknown }> }) | undefined
  const v = mat?.uniforms?.uParts?.value
  return Array.isArray(v) ? (v as THREE.Matrix4[]) : null
}

/** 特效判定：超距可以藏的那一类。 */
export function isFxObject(o: THREE.Object3D): boolean {
  if (o.userData.mldFx === true) return true
  const any = o as THREE.Object3D & { isPoints?: boolean; isLine?: boolean; isSprite?: boolean; isSkinnedMesh?: boolean }
  if (any.isPoints || any.isLine || any.isSprite || any.isSkinnedMesh) return true
  const mat = (o as THREE.Mesh).material
  if (!mat) return false
  const list = Array.isArray(mat) ? mat : [mat]
  return list.length > 0 && list.every(isFxMaterial)
}

function isFxMaterial(m: THREE.Material): boolean {
  // userData.mldFx：靠顶点着色器动画的不透明特效（节庆彩纸 / 逃逸气球），按静止位烘会成扁块
  if (m.userData.mldFx === true) return true
  return m.blending === THREE.AdditiveBlending || (m.transparent && (!m.depthWrite || m.opacity < 0.5))
}

const _spaceInv = new THREE.Matrix4()
const _rel = new THREE.Matrix4()
const _keepBox = new THREE.Box3()
const _nm = new THREE.Matrix3()
const _v = new THREE.Vector3()
const _pv = new THREE.Matrix4()
const _frustum = new THREE.Frustum()
const _cam = new THREE.Vector3()
const _sph = new THREE.Sphere()

/** 根下（不看根自身 visible）实际可见、可进代理的主体网格。 */
function collectBodies(root: THREE.Object3D, out: THREE.Mesh[]): void {
  out.length = 0
  const walk = (o: THREE.Object3D) => {
    for (const c of o.children) {
      if (!c.visible) continue
      const mesh = c as THREE.Mesh
      if (mesh.isMesh && (c.layers.mask & 1) !== 0 && !isFxObject(c) && mesh.geometry?.attributes.position) out.push(mesh)
      walk(c)
    }
  }
  walk(root)
}

function signature(list: readonly THREE.Mesh[]): number {
  let s = list.length
  for (const m of list) {
    const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1
    s = (Math.imul(s, 31) + m.geometry.id * 7 + (m.geometry.attributes.position.count | 0) + inst * 131) | 0
  }
  return s
}

/** 材质基色（顶点色乘它）。ShaderMaterial 取第一个颜色 uniform，没有就给中性石色。 */
function baseColor(mat: THREE.Material, out: THREE.Color): THREE.Color {
  const withColor = mat as THREE.Material & { color?: THREE.Color; uniforms?: Record<string, { value: unknown }> }
  if (withColor.color && (withColor.color as THREE.Color).isColor) return out.copy(withColor.color)
  if (withColor.uniforms) {
    for (const k in withColor.uniforms) {
      const v = withColor.uniforms[k]?.value as THREE.Color | undefined
      if (v && (v as THREE.Color).isColor) return out.copy(v)
    }
  }
  return out.setRGB(DEFAULT_RGB[0], DEFAULT_RGB[1], DEFAULT_RGB[2])
}

function triCount(mesh: THREE.Mesh): number {
  const g = mesh.geometry
  const n = g.index ? g.index.count : g.attributes.position.count
  const start = Math.max(0, g.drawRange.start)
  const end = Math.min(n, start + (Number.isFinite(g.drawRange.count) ? g.drawRange.count : n))
  const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1
  return Math.max(0, Math.floor((end - start) / 3)) * inst
}

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)))

/** 主体网格 → 根局部系三角汤（位置 + 顶点色），每 SLICE 个三角形让出一次。 */
function* soupOf(list: readonly THREE.Mesh[], rootInv: THREE.Matrix4): Generator<void, { pos: Float32Array; col: Uint8Array; n: number } | null, void> {
  let tris = 0
  for (const m of list) tris += triCount(m)
  if (tris <= 0) return null
  const pos = new Float32Array(tris * 9)
  const col = new Uint8Array(tris * 9)
  const m4 = new THREE.Matrix4()
  const mi = new THREE.Matrix4()
  const v = new THREE.Vector3()
  const c = new THREE.Color()
  const tint = new THREE.Color()
  let w = 0
  let budget = SLICE
  for (const mesh of list) {
    const g = mesh.geometry
    const p = g?.attributes.position as THREE.BufferAttribute | undefined
    // 分片之间网格可能被换掉 / 释放：跳过，签名不同下次转远再重烘
    if (!p) continue
    const cAttr = g.attributes.color as THREE.BufferAttribute | undefined
    // GPU 摆位的多件刚体（partRig / 风暴吊臂 / 冲浪艇：顶点 aPart 选 uParts[i]）：几何在部件局部系，按当前姿态摆好再烘，
    // 否则代理全堆在园区原点（12-09 西区原点附近的棕船体、红黄座椅块）
    const aPart = g.attributes.aPart as THREE.BufferAttribute | undefined
    const parts = aPart ? partMatsOf(mesh) : null
    const idx = g.index
    const n = idx ? idx.count : p.count
    const start = Math.max(0, g.drawRange.start)
    const end = Math.min(n, start + (Number.isFinite(g.drawRange.count) ? g.drawRange.count : n))
    const mats = Array.isArray(mesh.material) ? mesh.material : null
    const im = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null
    const ninst = im ? im.count : 1
    for (let i = 0; i < ninst; i++) {
      tint.setRGB(1, 1, 1)
      if (im?.instanceColor) im.getColorAt(i, tint)
      // 多材质：按 groups 取每段材质；单材质整段一色
      const ranges = mats && g.groups.length ? g.groups : [{ start, count: end - start, materialIndex: 0 }]
      for (const r of ranges) {
        const mat = mats ? mats[r.materialIndex ?? 0] : (mesh.material as THREE.Material)
        if (!mat || isFxMaterial(mat)) continue
        const vc = !!(mat as THREE.Material & { vertexColors?: boolean }).vertexColors && !!cAttr
        baseColor(mat, c).multiply(tint)
        const s0 = Math.max(start, r.start)
        const s1 = Math.min(end, r.start + r.count)
        // 每段开头（也是每次让出之后）重取矩阵：分片间根 / 网格可能在动
        m4.multiplyMatrices(rootInv, mesh.matrixWorld)
        if (im) {
          im.getMatrixAt(i, mi)
          m4.multiply(mi)
        }
        for (let k = s0; k + 2 < s1; k += 3) {
          if (w + 3 > tris * 3) break
          for (let j = 0; j < 3; j++) {
            const vi = idx ? idx.getX(k + j) : k + j
            v.fromBufferAttribute(p, vi)
            if (parts) {
              const pm = parts[Math.round(aPart!.getX(vi))]
              if (pm) v.applyMatrix4(pm)
            }
            v.applyMatrix4(m4)
            pos[w * 3] = v.x
            pos[w * 3 + 1] = v.y
            pos[w * 3 + 2] = v.z
            let r0 = c.r
            let g0 = c.g
            let b0 = c.b
            if (vc) {
              r0 *= cAttr!.getX(vi)
              g0 *= cAttr!.getY(vi)
              b0 *= cAttr!.getZ(vi)
            }
            col[w * 3] = clamp255(r0)
            col[w * 3 + 1] = clamp255(g0)
            col[w * 3 + 2] = clamp255(b0)
            w++
          }
          if (--budget <= 0) {
            budget = SLICE
            yield
            m4.multiplyMatrices(rootInv, mesh.matrixWorld)
            if (im) {
              im.getMatrixAt(i, mi)
              m4.multiply(mi)
            }
          }
        }
      }
    }
  }
  const n = Math.floor(w / 3)
  return n > 0 ? { pos, col, n } : null
}

/**
 * 体素聚类减面（Rossignac-Borrel 顶点聚类 + 细长件保留）：
 *  - 三点落三格 → 三点换成各格均值，同三格的面只留一张（双面材质，正反面合一）；
 *  - 两点同格 → 最长边 ≥ KEEP_LONG 格的原样保留（护栏 / 轨道 / 立柱等细长骨架），否则丢；
 *  - 三点同格 → 丢（小于一格的碎件远看本就不到一两个像素）。
 * cell ≤ 0 时不减面，只换面法线。
 */
function* simplify(pos: Float32Array, col: Uint8Array, n: number, cell: number): Generator<void, Lod | null, void> {
  const outPos = new Float32Array(n * 9)
  const outNor = new Int8Array(n * 9)
  const outCol = new Uint8Array(n * 9)
  let w = 0
  const emit = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, t: number) => {
    const ax = x1 - x0, ay = y1 - y0, az = z1 - z0
    const bx = x2 - x0, by = y2 - y0, bz = z2 - z0
    let nx = ay * bz - az * by
    let ny = az * bx - ax * bz
    let nz = ax * by - ay * bx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) return
    nx /= len
    ny /= len
    nz /= len
    const o = w * 9
    outPos[o] = x0; outPos[o + 1] = y0; outPos[o + 2] = z0
    outPos[o + 3] = x1; outPos[o + 4] = y1; outPos[o + 5] = z1
    outPos[o + 6] = x2; outPos[o + 7] = y2; outPos[o + 8] = z2
    const qx = Math.round(nx * 127), qy = Math.round(ny * 127), qz = Math.round(nz * 127)
    const ci = t * 9
    const r = Math.round((col[ci] + col[ci + 3] + col[ci + 6]) / 3)
    const g = Math.round((col[ci + 1] + col[ci + 4] + col[ci + 7]) / 3)
    const b = Math.round((col[ci + 2] + col[ci + 5] + col[ci + 8]) / 3)
    for (let j = 0; j < 3; j++) {
      outNor[o + j * 3] = qx; outNor[o + j * 3 + 1] = qy; outNor[o + j * 3 + 2] = qz
      outCol[o + j * 3] = r; outCol[o + j * 3 + 1] = g; outCol[o + j * 3 + 2] = b
    }
    w++
  }
  if (!(cell > 0)) {
    for (let t = 0; t < n; t++) {
      const o = t * 9
      emit(pos[o], pos[o + 1], pos[o + 2], pos[o + 3], pos[o + 4], pos[o + 5], pos[o + 6], pos[o + 7], pos[o + 8], t)
      if ((t & (SLICE - 1)) === SLICE - 1) yield
    }
  } else {
    const inv = 1 / cell
    const ids = new Int32Array(n * 3)
    const cells = new Map<number, number>()
    const sum: number[] = []
    let nc = 0
    for (let v = 0; v < n * 3; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2]
      const key = ((Math.floor(x * inv) + 32768) * 65536 + (Math.floor(y * inv) + 32768)) * 65536 + (Math.floor(z * inv) + 32768)
      let id = cells.get(key)
      if (id === undefined) {
        id = nc++
        cells.set(key, id)
        sum.push(0, 0, 0, 0)
      }
      ids[v] = id
      sum[id * 4] += x
      sum[id * 4 + 1] += y
      sum[id * 4 + 2] += z
      sum[id * 4 + 3]++
      if ((v & (SLICE * 2 - 1)) === SLICE * 2 - 1) yield
    }
    const rep = new Float32Array(nc * 3)
    for (let i = 0; i < nc; i++) {
      const k = sum[i * 4 + 3]
      rep[i * 3] = sum[i * 4] / k
      rep[i * 3 + 1] = sum[i * 4 + 1] / k
      rep[i * 3 + 2] = sum[i * 4 + 2] / k
    }
    const seen = new Set<number | string>()
    const numericKey = nc < 131072
    const longSq = (KEEP_LONG * cell) ** 2
    for (let t = 0; t < n; t++) {
      const a = ids[t * 3], b = ids[t * 3 + 1], c = ids[t * 3 + 2]
      const o = t * 9
      if (a !== b && b !== c && a !== c) {
        const lo = Math.min(a, b, c), hi = Math.max(a, b, c), mid = a + b + c - lo - hi
        const key = numericKey ? (lo * 131072 + mid) * 131072 + hi : `${lo},${mid},${hi}`
        if (!seen.has(key)) {
          seen.add(key)
          emit(rep[a * 3], rep[a * 3 + 1], rep[a * 3 + 2], rep[b * 3], rep[b * 3 + 1], rep[b * 3 + 2], rep[c * 3], rep[c * 3 + 1], rep[c * 3 + 2], t)
        }
      } else if (a !== b || b !== c) {
        const d01 = (pos[o] - pos[o + 3]) ** 2 + (pos[o + 1] - pos[o + 4]) ** 2 + (pos[o + 2] - pos[o + 5]) ** 2
        const d12 = (pos[o + 3] - pos[o + 6]) ** 2 + (pos[o + 4] - pos[o + 7]) ** 2 + (pos[o + 5] - pos[o + 8]) ** 2
        const d20 = (pos[o + 6] - pos[o]) ** 2 + (pos[o + 7] - pos[o + 1]) ** 2 + (pos[o + 8] - pos[o + 2]) ** 2
        if (Math.max(d01, d12, d20) >= longSq) {
          emit(pos[o], pos[o + 1], pos[o + 2], pos[o + 3], pos[o + 4], pos[o + 5], pos[o + 6], pos[o + 7], pos[o + 8], t)
        }
      }
      if ((t & (SLICE - 1)) === SLICE - 1) yield
    }
  }
  if (w === 0) return null
  return { pos: outPos.slice(0, w * 9), nor: outNor.slice(0, w * 9), col: outCol.slice(0, w * 9) }
}

function* bakeJob(list: THREE.Mesh[], rootInv: THREE.Matrix4, cell: number, coarseK: number): Generator<void, Chunk | null, void> {
  const soup = yield* soupOf(list, rootInv)
  if (!soup) return null
  const fine = yield* simplify(soup.pos, soup.col, soup.n, cell)
  if (!fine) return null
  let coarse = cell > 0 && coarseK > 1 ? yield* simplify(soup.pos, soup.col, soup.n, cell * coarseK) : null
  // 粗档省不了多少（或被吃空）就不要，远处也用细档
  if (coarse && coarse.pos.length > fine.pos.length * 0.8) coarse = null
  return { fine, coarse, src: soup.n }
}

function lodGeometry(lod: Lod): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(lod.pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(lod.nor, 3, true))
  geo.setAttribute('color', new THREE.BufferAttribute(lod.col, 3, true))
  geo.computeBoundingSphere()
  return geo
}

const sameMatrix = (a: THREE.Matrix4, b: THREE.Matrix4) => {
  const x = a.elements
  const y = b.elements
  for (let i = 0; i < 16; i++) if (Math.abs(x[i] - y[i]) > 1e-4) return false
  return true
}

export function createFarKeep(material: THREE.Material, space: THREE.Object3D, opts: FarKeepOptions = {}): FarKeep {
  const group = new THREE.Group()
  group.name = 'mld-far-keep'
  let cell = opts.cellM ?? DEFAULT_CELL_M
  const coarseK = opts.coarseK ?? DEFAULT_COARSE_K
  const coarseM = opts.coarseM ?? DEFAULT_COARSE_M
  const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS
  const keepM = opts.keepM ?? 0
  const keptBefore = new Set<Rec>()
  const recs: Rec[] = []
  const byRoot = new Map<THREE.Object3D, Rec>()
  const parents: THREE.Object3D[] = []
  const scratch: THREE.Mesh[] = []
  const queue: Rec[] = []
  let job: Job | null = null
  let bakes = 0
  let disposed = false
  let batchDirty = false
  let visDirty = false
  let patrol = 0

  // 合批网格：全园静止代理 1 DC；索引只列此刻藏着（且在视锥内）的根、按距离取档的顶点区间
  const batch = new THREE.Mesh(new THREE.BufferGeometry(), material)
  batch.name = 'mld-far-keep:batch'
  batch.frustumCulled = false
  batch.visible = false
  batch.matrixAutoUpdate = false
  group.add(batch)
  let batchVerts = 0

  const watch = (root: THREE.Object3D) => {
    if (byRoot.has(root) || root === group) return
    const rec: Rec = {
      root, chunk: null, sig: 0, empty: false, hidden: false, queued: false, rel: new THREE.Matrix4(), lbox: new THREE.Box3(), kept: false,
      fineStart: 0, fineCount: 0, coarseStart: 0, coarseCount: 0, sphere: new THREE.Sphere(), pick: 0, moving: null, bakedAt: -Infinity,
      placed: false, lsphere: new THREE.Sphere(),
    }
    byRoot.set(root, rec)
    recs.push(rec)
  }

  const enqueue = (rec: Rec, front: boolean) => {
    if (rec.queued) {
      if (front && job?.rec !== rec) {
        const i = queue.indexOf(rec)
        if (i > 0) {
          queue.splice(i, 1)
          queue.unshift(rec)
        }
      }
      return
    }
    rec.queued = true
    if (front) queue.unshift(rec)
    else queue.push(rec)
  }

  const startJob = (rec: Rec): Job => {
    rec.root.updateMatrixWorld(true)
    collectBodies(rec.root, scratch)
    const sig = signature(scratch)
    const rootInv = new THREE.Matrix4().copy(rec.root.matrixWorld).invert()
    return { rec, sig, it: bakeJob(scratch.slice(), rootInv, cell, coarseK) }
  }

  const finishJob = (j: Job, chunk: Chunk | null) => {
    const rec = j.rec
    rec.queued = false
    rec.sig = j.sig
    rec.bakedAt = performance.now()
    bakes++
    rec.empty = !chunk
    rec.chunk = chunk
    rec.placed = false
    rec.lbox.makeEmpty()
    if (chunk) for (let i = 0; i < chunk.fine.pos.length; i += 3) rec.lbox.expandByPoint(_v.fromArray(chunk.fine.pos, i))
    rec.rel.multiplyMatrices(_spaceInv.copy(space.matrixWorld).invert(), rec.root.matrixWorld)
    if (rec.moving) {
      rec.moving.geometry.dispose()
      if (chunk) rec.moving.geometry = lodGeometry(chunk.fine)
      else {
        group.remove(rec.moving)
        rec.moving = null
      }
    }
    batchDirty = true
  }

  /** 在 deadline 前推进烘焙队列。 */
  const pump = (deadline: number) => {
    while (performance.now() < deadline) {
      if (!job) {
        const rec = queue.shift()
        if (!rec) return
        if (!rec.root.parent && rec.root !== space) {
          rec.queued = false
          continue
        }
        job = startJob(rec)
      }
      let r: IteratorResult<void, Chunk | null>
      try {
        r = job.it.next()
      } catch (err) {
        console.warn('[mld-far-keep] 烘焙失败', job.rec.root.name, err)
        r = { done: true, value: null }
      }
      if (r.done) {
        finishJob(job, r.value)
        job = null
      }
    }
  }

  /** 一档代理按根变换摆进 space 系写进合批数组，返回写入的顶点数。 */
  const place = (lod: Lod, m: THREE.Matrix4, pos: Float32Array, nor: Int8Array, col: Uint8Array, o: number): number => {
    const verts = lod.pos.length / 3
    _nm.getNormalMatrix(m)
    for (let i = 0; i < verts; i++) {
      _v.fromArray(lod.pos, i * 3).applyMatrix4(m)
      pos[(o + i) * 3] = _v.x
      pos[(o + i) * 3 + 1] = _v.y
      pos[(o + i) * 3 + 2] = _v.z
      _v.set(lod.nor[i * 3], lod.nor[i * 3 + 1], lod.nor[i * 3 + 2]).applyMatrix3(_nm).normalize()
      nor[(o + i) * 3] = Math.round(_v.x * 127)
      nor[(o + i) * 3 + 1] = Math.round(_v.y * 127)
      nor[(o + i) * 3 + 2] = Math.round(_v.z * 127)
    }
    col.set(lod.col, o * 3)
    return verts
  }

  /**
   * 静止代理按烘焙时的根变换摆进 space 系，拼成合批网格（只在有代理烘完 / 转为跟随时）。
   * 增量：没重烘的根从上一版数组整段搬（逐顶点矩阵 + 法线全园重摆实测 80+ ms、整网格包围球 30 ms，传送后正撞上）。
   */
  const rebuild = () => {
    batchDirty = false
    visDirty = true
    let total = 0
    for (const rec of recs) {
      if (!rec.chunk || rec.moving) continue
      total += rec.chunk.fine.pos.length / 3 + (rec.chunk.coarse ? rec.chunk.coarse.pos.length / 3 : 0)
    }
    const pos = new Float32Array(total * 3)
    const nor = new Int8Array(total * 3)
    const col = new Uint8Array(total * 3)
    const old = batch.geometry
    const pos0 = old.getAttribute('position')?.array as Float32Array | undefined
    const nor0 = old.getAttribute('normal')?.array as Int8Array | undefined
    const col0 = old.getAttribute('color')?.array as Uint8Array | undefined
    const box = new THREE.Box3()
    const all = new THREE.Box3()
    space.updateMatrixWorld()
    let o = 0
    for (const rec of recs) {
      rec.pick = 0
      const ch = rec.chunk
      if (!ch || rec.moving) {
        rec.fineCount = rec.coarseCount = 0
        rec.placed = false
        continue
      }
      if (rec.placed && pos0 && nor0 && col0) {
        const a = rec.fineStart * 3
        const e = (rec.fineStart + rec.fineCount + rec.coarseCount) * 3
        pos.set(pos0.subarray(a, e), o * 3)
        nor.set(nor0.subarray(a, e), o * 3)
        col.set(col0.subarray(a, e), o * 3)
        rec.fineStart = o
        rec.coarseStart = o + rec.fineCount
      } else {
        rec.fineStart = o
        rec.fineCount = place(ch.fine, rec.rel, pos, nor, col, o)
        rec.coarseStart = o + rec.fineCount
        rec.coarseCount = ch.coarse ? place(ch.coarse, rec.rel, pos, nor, col, rec.coarseStart) : 0
        box.makeEmpty()
        for (let i = rec.fineStart; i < rec.fineStart + rec.fineCount; i++) box.expandByPoint(_v.fromArray(pos, i * 3))
        box.getBoundingSphere(rec.lsphere)
        rec.placed = true
      }
      o += rec.fineCount + rec.coarseCount
      rec.sphere.copy(rec.lsphere).applyMatrix4(space.matrixWorld)
      if (rec.fineCount > 0) {
        all.expandByPoint(_v.copy(rec.lsphere.center).addScalar(rec.lsphere.radius))
        all.expandByPoint(_v.copy(rec.lsphere.center).addScalar(-rec.lsphere.radius))
      }
    }
    old.dispose()
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true))
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true))
    const index = new THREE.BufferAttribute(new Uint32Array(Math.max(3, total)), 1)
    index.setUsage(THREE.DynamicDrawUsage)
    geo.setIndex(index)
    geo.setDrawRange(0, 0)
    // 合批不做视锥剔除（frustumCulled = false），包围球只供排序：各根球的并集即可，免整网格逐顶点再扫一遍
    geo.boundingSphere = all.isEmpty() ? new THREE.Sphere() : all.getBoundingSphere(new THREE.Sphere())
    batch.geometry = geo
    batchVerts = total
  }

  /** 按各根 pick 重写合批索引。 */
  const writeIndex = () => {
    visDirty = false
    const geo = batch.geometry
    const index = geo.index
    if (!index || batchVerts === 0) {
      batch.visible = false
      return
    }
    const idx = index.array as Uint32Array
    let n = 0
    for (const rec of recs) {
      if (rec.moving || rec.pick === 0) continue
      const coarse = rec.pick === 2 && rec.coarseCount > 0
      const start = coarse ? rec.coarseStart : rec.fineStart
      const count = coarse ? rec.coarseCount : rec.fineCount
      for (let i = 0; i < count; i++) idx[n++] = start + i
    }
    geo.setDrawRange(0, n)
    index.clearUpdateRanges()
    index.addUpdateRange(0, Math.max(n, 1))
    index.needsUpdate = true
    batch.visible = n > 0
  }

  /** 每根该列哪档：没相机 = 藏着就列细档；有相机 = 视锥外不列、远处列粗档（带滞回）。 */
  const pickAll = (camera: THREE.Camera | undefined) => {
    if (camera) {
      camera.updateMatrixWorld()
      _frustum.setFromProjectionMatrix(_pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      camera.getWorldPosition(_cam)
    }
    for (const rec of recs) {
      let want: Pick = 0
      if (rec.hidden && !rec.kept && !rec.moving && rec.fineCount > 0) {
        want = 1
        if (camera) {
          _sph.copy(rec.sphere)
          _sph.radius += CULL_PAD_M
          if (!_frustum.intersectsSphere(_sph)) want = 0
          else if (rec.coarseCount > 0) {
            const d = _cam.distanceTo(rec.sphere.center) - rec.sphere.radius
            if (d > coarseM + (rec.pick === 2 ? -COARSE_HYST_M : COARSE_HYST_M)) want = 2
          }
        }
      }
      if (want !== rec.pick) {
        rec.pick = want
        visDirty = true
      }
    }
  }

  const scanParents = () => {
    for (const p of parents) {
      if (p.children.length === 0) continue
      for (const c of p.children) if (!byRoot.has(c)) watch(c)
    }
  }

  const toMoving = (rec: Rec) => {
    if (!rec.chunk || rec.moving) return
    const mesh = new THREE.Mesh(lodGeometry(rec.chunk.fine), material)
    mesh.name = `mld-far-keep:${rec.root.name || rec.root.type}`
    mesh.matrixAutoUpdate = false
    mesh.visible = false
    group.add(mesh)
    rec.moving = mesh
    batchDirty = true
  }

  return {
    group,
    watch,
    watchChildren(parent) {
      if (!parents.includes(parent)) parents.push(parent)
      for (const c of parent.children) watch(c)
    },
    step(camera, at) {
      if (disposed) return
      scanParents()
      const t0 = performance.now()
      _spaceInv.copy(space.matrixWorld).invert()
      keptBefore.clear()
      for (const rec of recs) if (rec.kept) keptBefore.add(rec)
      for (const rec of recs) {
        const root = rec.root
        const hide = !root.visible && root.parent !== null && root.userData.mldHideAll !== true
        if (hide !== rec.hidden) {
          rec.hidden = hide
          if (hide && !rec.queued) {
            // 转远：只比签名（一次树遍历），变了才排后台重烘；从没烘过的插队
            if (!rec.chunk && !rec.empty) enqueue(rec, true)
            else {
              collectBodies(root, scratch)
              if (signature(scratch) !== rec.sig) enqueue(rec, !rec.chunk)
            }
          }
        }
        rec.kept = false
        if (!hide || !rec.chunk) {
          if (rec.moving) rec.moving.visible = false
          continue
        }
        _rel.multiplyMatrices(_spaceInv, root.matrixWorld)
        if (at && keepM > 0 && !rec.lbox.isEmpty()) {
          // 静根、动根（船 / 车架绕场）一样：按当前矩阵换到 space 系（12-09 手机扫描：动根漏保，5 m 内只剩代理）
          const b = _keepBox.copy(rec.lbox).applyMatrix4(_rel)
          const d = Math.hypot(Math.max(b.min.x - at.x, 0, at.x - b.max.x), Math.max(b.min.z - at.z, 0, at.z - b.max.z))
          rec.kept = d < keepM + (keptBefore.has(rec) ? KEEP_HYST_M : 0)
        }
        if (!rec.moving && !sameMatrix(_rel, rec.rel)) toMoving(rec)
        if (rec.moving) {
          rec.moving.visible = !rec.kept
          rec.moving.matrix.copy(_rel)
          rec.moving.matrixWorldNeedsUpdate = true
        }
      }
      // 巡检一个藏着的根：进园后才惰性建好 / 升级的本体（签名变了）后台补烘，旧代理先顶着
      if (recs.length) {
        const rec = recs[(patrol = (patrol + 1) % recs.length)]
        if (rec.hidden && !rec.queued && t0 - rec.bakedAt > RECHECK_MS) {
          collectBodies(rec.root, scratch)
          if (signature(scratch) !== rec.sig) enqueue(rec, !rec.chunk)
        }
      }
      if (queue.length || job) pump(t0 + budgetMs)
      if (batchDirty) rebuild()
      pickAll(camera)
      if (visDirty) writeIndex()
    },
    async prebake(sliceMs = 12) {
      scanParents()
      space.updateMatrixWorld(true)
      for (const rec of recs) if (!rec.chunk) enqueue(rec, false)
      while (!disposed && (queue.length || job)) {
        pump(performance.now() + sliceMs)
        if (queue.length || job) await new Promise<void>(r => setTimeout(r, 0))
      }
      if (disposed) return
      if (batchDirty) rebuild()
      // warm 的 compileAsync 只编可见物：合批网格整体亮一帧，下一次 step 按显隐重写索引
      for (const rec of recs) rec.pick = rec.fineCount > 0 && !rec.moving ? 1 : 0
      writeIndex()
      for (const rec of recs) rec.pick = 0
      visDirty = true
    },
    rebake(cellM) {
      if (cellM !== undefined) cell = cellM
      job = null
      queue.length = 0
      for (const rec of recs) {
        rec.queued = false
        enqueue(rec, rec.hidden)
      }
    },
    stats() {
      let shown = 0
      let tris = batch.visible ? batch.geometry.drawRange.count / 3 : 0
      let srcTris = 0
      let moving = 0
      const missing: string[] = []
      for (const rec of recs) {
        if (rec.chunk) srcTris += rec.chunk.src
        if (rec.moving) {
          moving++
          if (rec.moving.visible) tris += rec.moving.geometry.attributes.position.count / 3
        }
        if (!rec.hidden) continue
        if (rec.chunk) shown++
        else missing.push(rec.root.name || rec.root.type)
      }
      return { roots: recs.length, shown, tris: Math.round(tris), bakes, batchTris: Math.round(batchVerts / 3), srcTris, moving, missing }
    },
    detail() {
      return recs.map(r => [r.root.name || r.root.type, r.fineCount / 3, r.coarseCount / 3, r.hidden, r.pick])
    },
    keepShown(on) {
      for (const rec of recs) if (rec.kept && rec.hidden) rec.root.visible = on
    },
    isKept(root) {
      return byRoot.get(root)?.kept === true
    },
    isWatched(root) {
      return byRoot.has(root)
    },
    shownNear(x, z, r) {
      const out: [string, number, number][] = []
      const pos = batch.geometry.getAttribute('position') as THREE.BufferAttribute | undefined
      for (const rec of recs) {
        if (rec.pick === 0 && !rec.moving?.visible) continue
        let best = Infinity
        if (rec.moving?.visible) {
          const p = rec.moving.geometry.getAttribute('position') as THREE.BufferAttribute
          for (let i = 0; i < p.count; i++) {
            _v.fromBufferAttribute(p, i).applyMatrix4(rec.moving.matrix)
            best = Math.min(best, Math.hypot(_v.x - x, _v.z - z))
          }
        } else if (pos) {
          const coarse = rec.pick === 2 && rec.coarseCount > 0
          const start = coarse ? rec.coarseStart : rec.fineStart
          const count = coarse ? rec.coarseCount : rec.fineCount
          for (let i = start; i < start + count; i++) best = Math.min(best, Math.hypot(pos.getX(i) - x, pos.getZ(i) - z))
        }
        if (best < r) out.push([rec.root.name || rec.root.type, Math.round(best * 10) / 10, rec.moving ? 3 : rec.pick])
      }
      return out.sort((a, b) => a[1] - b[1])
    },
    dispose() {
      disposed = true
      job = null
      queue.length = 0
      batch.geometry.dispose()
      for (const rec of recs) rec.moving?.geometry.dispose()
      group.clear()
      recs.length = 0
      byRoot.clear()
    },
  }
}
