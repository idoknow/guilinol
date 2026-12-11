/**
 * 显示体检（__mldPerf.audit，DEV / ?verify）：玩家身边「该画却没画 / 画成代理 / 画成抖点」的全园统一自检。
 *
 * 不按地点、不按系统逐个查：从园区根节点整树扫一遍，凡玩家 r 米内的东西出下面任一情况都列出来：
 *  - hidden：节点 visible = false（不往下钻），子树里有主体网格（非特效），且离玩家水平 < r；
 *    传了 watched 时只有「按距离整体收起、该由远看代理 / 近处保本体兜底」的根算 hidden，
 *    其余（设施里按玩法状态藏的室内 / 海报 / 道具、离镜就藏的吉祥物、表情备件）记 stateHidden，只列不算错；
 *  - stuckDither：可见网格挂着流式淡入的 dither 克隆、却不在任何进行中的淡入里（残留抖点 / 隐形）；
 *  - layerOff：可见网格关了主画面层 0（只进倒影的代理除外）；
 *  - matHidden：可见网格材质 visible = false 或几乎全透明；
 *  - proxyNear：far-keep 远看代理此刻画在玩家 r 米内（本体被藏、近处却看到减面剪影）；
 *  - ringLag：簇整体落在近圈内却没驻留近档（近件没画出来，只剩中 / 远子集）；
 *  - stuckFade：流式交叉淡入走不完（同档→同档、被连环打断 ≥ 3 次、或超时 3 倍）——12-09 主因，近件永远挂抖点。
 * 距离按紧包围盒算：只计绘制范围内的非退化三角、非零缩放的实例（动态合批没用的槽位、藏起的实例常塌到原点，
 * 用几何自带包围盒会从园区原点一直拉到设施处，原点附近满屏误报）。
 * 全园扫描脚本逐点调用，结果为空才算过（stateHidden 除外）。
 */
import * as THREE from 'three'
import { isFxObject, partMatsOf } from './far-keep.ts'
import { isDitherClone, type StreamFadeInfo, type StreamUnitInfo } from './streamer.ts'

export interface DisplayAuditHit {
  readonly path: string
  /** 离玩家水平距离（米，包围盒最近点）。 */
  readonly d: number
  readonly meshes: number
  readonly tris: number
}

export interface DisplayAuditReport {
  readonly at: [number, number]
  readonly r: number
  readonly hidden: DisplayAuditHit[]
  /** 按玩法状态藏的子件 / 非代理兜底的节点（只列不算错，见头注释）。 */
  readonly stateHidden: DisplayAuditHit[]
  readonly stuckDither: DisplayAuditHit[]
  readonly layerOff: DisplayAuditHit[]
  readonly matHidden: DisplayAuditHit[]
  readonly proxyNear: [string, number, number][]
  readonly ringLag: [string, number, string, string][]
  /** [簇, 连环打断次数, 起档, 目标档, 已走秒数] */
  readonly stuckFade: [string, number, string, string, number][]
}

export interface DisplayAuditInput {
  readonly root: THREE.Object3D
  /** 玩家位置（root 局部系）。 */
  readonly x: number
  readonly z: number
  readonly r: number
  readonly nearR: number
  readonly stream: { units: StreamUnitInfo[]; fadingMeshes: Set<THREE.Mesh>; fades?: StreamFadeInfo[] }
  readonly proxyNear: (x: number, z: number, r: number) => [string, number, number][]
  /** 不扫的子树（远看代理组、远景合批等本就只在远处画的东西）。 */
  readonly skip?: (o: THREE.Object3D) => boolean
  /** 有远看代理兜底的根（far-keep 登记的设施 / 插件 / 大巴）；不传则所有隐藏节点都算 hidden。 */
  readonly watched?: (o: THREE.Object3D) => boolean
}

/** 流式簇件根（`<簇>:near` / `:mid` / `:far`）。 */
const STREAM_PIECE_RE = /:(near|mid|far)$/
/** 只投影的影子替身、只进倒影的镜像代理：本就不在主画面层。 */
const SHADOW_OR_MIRROR_RE = /caster|mirror|:mid$/

const _box = new THREE.Box3()
const _pbox = new THREE.Box3()
const _inv = new THREE.Matrix4()
const _m = new THREE.Matrix4()
const _mi = new THREE.Matrix4()
const _ta = new THREE.Vector3()
const _tb = new THREE.Vector3()
const _tc = new THREE.Vector3()
const EMPTY_BOX = new THREE.Box3()

const pathOf = (o: THREE.Object3D, stop: THREE.Object3D): string => {
  const names: string[] = []
  for (let n: THREE.Object3D | null = o; n && n !== stop; n = n.parent) names.push(n.name || n.type)
  return names.reverse().join('/')
}

const trisOf = (m: THREE.Mesh): number => {
  const g = m.geometry
  const n = g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)
  const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1
  return Math.round((n / 3) * inst)
}

/** GPU 摆位件：每个部件（aPart 下标）各自的局部包围盒，缓存在几何上。 */
const partBoxes = (g: THREE.BufferGeometry): Map<number, THREE.Box3> => {
  const cached = g.userData.mldPartBoxes as Map<number, THREE.Box3> | undefined
  if (cached) return cached
  const out = new Map<number, THREE.Box3>()
  const p = g.attributes.position as THREE.BufferAttribute
  const a = g.attributes.aPart as THREE.BufferAttribute
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    const k = Math.round(a.getX(i))
    let b = out.get(k)
    if (!b) out.set(k, (b = new THREE.Box3()))
    b.expandByPoint(v.fromBufferAttribute(p, i))
  }
  g.userData.mldPartBoxes = out
  return out
}

/**
 * 几何紧包围盒（局部系）：只算绘制范围内的非退化三角——动态合批没用的槽位三点塌成一点（常在原点），
 * 几何自带包围盒会把它们算进去。按 position 版本号缓存，动态缓冲每次改写后重算。
 */
export const tightBox = (g: THREE.BufferGeometry): THREE.Box3 => {
  const p = g.attributes.position as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined
  if (!p) return EMPTY_BOX
  const ver = (p as THREE.BufferAttribute).version ?? (p as THREE.InterleavedBufferAttribute).data?.version ?? 0
  const c = g.userData.mldTightBox as { v: number; n: number; s: number; box: THREE.Box3 } | undefined
  if (c && c.v === ver && c.n === g.drawRange.count && c.s === g.drawRange.start) return c.box
  const box = new THREE.Box3()
  const idx = g.index
  const n = idx ? idx.count : p.count
  const s0 = Math.max(0, g.drawRange.start)
  const s1 = Math.min(n, s0 + (Number.isFinite(g.drawRange.count) ? g.drawRange.count : n))
  for (let k = s0; k + 2 < s1; k += 3) {
    _ta.fromBufferAttribute(p, idx ? idx.getX(k) : k)
    _tb.fromBufferAttribute(p, idx ? idx.getX(k + 1) : k + 1)
    _tc.fromBufferAttribute(p, idx ? idx.getX(k + 2) : k + 2)
    if (_ta.equals(_tb) && _tb.equals(_tc)) continue
    box.expandByPoint(_ta).expandByPoint(_tb).expandByPoint(_tc)
  }
  g.userData.mldTightBox = { v: ver, n: g.drawRange.count, s: g.drawRange.start, box }
  return box
}

/** 网格（root 局部系）包围盒到 (x, z) 的水平最近距离。 */
const meshDist = (m: THREE.Mesh, x: number, z: number): number => {
  const g = m.geometry
  const tight = tightBox(g)
  if (tight.isEmpty()) return Infinity
  _box.copy(tight)
  if ((m as THREE.InstancedMesh).isInstancedMesh) {
    // 逐实例摆开；缩放为 0 的实例（藏起的槽位）不算
    const im = m as THREE.InstancedMesh
    _box.makeEmpty()
    for (let i = 0; i < im.count; i++) {
      im.getMatrixAt(i, _mi)
      if (Math.abs(_mi.determinant()) < HIDDEN_DET) continue
      _box.union(_pbox.copy(tight).applyMatrix4(_mi))
    }
    if (_box.isEmpty()) return Infinity
  }
  // GPU 摆位件：几何在部件局部系，按各部件当前矩阵摆开再并起来
  const parts = g.attributes.aPart ? partMatsOf(m) : null
  if (parts?.length) {
    _box.makeEmpty()
    partBoxes(g).forEach((b, i) => {
      // 缩成一点的部件（闲置的跳人 / 空车，矩阵行列式 0）不算，否则把包围盒拉到它的停放点
      if (parts[i] && Math.abs(parts[i].determinant()) >= HIDDEN_DET) _box.union(_pbox.copy(b).applyMatrix4(parts[i]))
    })
    if (_box.isEmpty()) return Infinity
  }
  _box.applyMatrix4(_m.multiplyMatrices(_inv, m.matrixWorld))
  const dx = Math.max(_box.min.x - x, 0, x - _box.max.x)
  const dz = Math.max(_box.min.z - z, 0, z - _box.max.z)
  return Math.hypot(dx, dz)
}

/** 缩到看不见的实例 / 部件：行列式低于此值（三轴各约 1 mm 以下，含 makeScale(1e-4) 的藏法）。 */
const HIDDEN_DET = 1e-9

/** 闲置停放判定的半径（米）：上一次 meshDist 算出的 root 局部包围盒整个落在原点 ±此值内。 */
const PARKED_M = 3
const parkedAtOrigin = (): boolean =>
  !_box.isEmpty() && Math.max(-_box.min.x, _box.max.x, -_box.min.z, _box.max.z) <= PARKED_M

const matsOf = (m: THREE.Mesh): THREE.Material[] => (Array.isArray(m.material) ? m.material : m.material ? [m.material] : [])

export function auditDisplay(input: DisplayAuditInput): DisplayAuditReport {
  const { root, x, z, r } = input
  root.updateMatrixWorld(true)
  _inv.copy(root.matrixWorld).invert()
  const hidden: DisplayAuditHit[] = []
  const stateHidden: DisplayAuditHit[] = []
  const stuckDither: DisplayAuditHit[] = []
  const layerOff: DisplayAuditHit[] = []
  const matHidden: DisplayAuditHit[] = []
  const hit = (list: DisplayAuditHit[], o: THREE.Object3D, d: number, meshes: number, tris: number) =>
    list.push({ path: pathOf(o, root), d: Math.round(d * 10) / 10, meshes, tris })

  /**
   * 子树主体网格（非特效）里离玩家最近的距离 / 网格数 / 三角数。只算根显示时真会画出来的：
   * 子件自己也藏着（暗轨内景、按状态收起的部件）不算；闲置停在园区原点的件（车厢 / 空车 / 纸牌，
   * 包围盒整个落在原点 ±PARKED_M 内）不算——12-09 手机扫描这两类占了剩余隐藏报告的全部。
   */
  const bodyOf = (o: THREE.Object3D): [number, number, number] => {
    let d = Infinity
    let n = 0
    let t = 0
    const visit = (c: THREE.Object3D, top: boolean) => {
      if (!top && !c.visible) return
      const m = c as THREE.Mesh
      if (m.isMesh && !isFxObject(m)) {
        const md = meshDist(m, x, z)
        if (!(Number.isFinite(md) && parkedAtOrigin())) {
          n++
          t += trisOf(m)
          d = Math.min(d, md)
        }
      }
      for (const k of c.children) visit(k, false)
    }
    visit(o, true)
    return [d, n, t]
  }

  const walk = (o: THREE.Object3D) => {
    for (const c of o.children) {
      if (input.skip?.(c)) continue
      if (!c.visible) {
        // 流式簇件的非驻留档归 ringLag 判（中档常驻做倒影代理、近档换中档都是正常态）
        if (STREAM_PIECE_RE.test(c.name)) continue
        const [d, n, t] = bodyOf(c)
        if (n > 0 && d < r) hit(!input.watched || input.watched(c) ? hidden : stateHidden, c, d, n, t)
        continue
      }
      const m = c as THREE.Mesh
      const skinnedOrLine = (m as THREE.Object3D & { isSkinnedMesh?: boolean }).isSkinnedMesh
      if (m.isMesh && !skinnedOrLine) {
        const mats = matsOf(m)
        const body = !isFxObject(m)
        const dither = body && mats.some(isDitherClone) && !input.stream.fadingMeshes.has(m)
        const offLayer = body && !m.layers.isEnabled(0) && !SHADOW_OR_MIRROR_RE.test(m.name) && !/:mid$/.test(m.parent?.name ?? '')
        // 透明且近乎全透的网格会被当成特效（isFxObject），这里不分主体特效都查：被某段逻辑淡到 0 的主体也算隐形
        const matOff = mats.length > 0 && mats.every(mt => !mt.visible || (mt.transparent && mt.opacity < 0.02 && mt.blending !== THREE.AdditiveBlending))
        if (dither || offLayer || matOff) {
          const d = meshDist(m, x, z)
          if (d < r) {
            const t = trisOf(m)
            if (dither) hit(stuckDither, m, d, 1, t)
            if (offLayer) hit(layerOff, m, d, 1, t)
            if (matOff) hit(matHidden, m, d, 1, t)
          }
        }
      }
      walk(c)
    }
  }
  walk(root)

  const ringLag: [string, number, string, string][] = []
  for (const u of input.stream.units) {
    if (!u.rings.includes('near')) continue
    const d = Math.hypot(u.cx - x, u.cz - z) - u.r
    if (d < input.nearR * 0.6 && u.resident !== 'near') ringLag.push([u.key, Math.round(d), u.resident, u.want])
  }

  const stuckFade: [string, number, string, string, number][] = []
  for (const f of input.stream.fades ?? []) {
    if (f.from === f.to || f.chain >= 3 || f.elapsed > f.duration * 3 + 0.5) stuckFade.push([f.key, f.chain, f.from, f.to, Math.round(f.elapsed * 100) / 100])
  }

  const byD = (a: DisplayAuditHit, b: DisplayAuditHit) => a.d - b.d
  return {
    at: [Math.round(x * 10) / 10, Math.round(z * 10) / 10],
    r,
    hidden: hidden.sort(byD),
    stateHidden: stateHidden.sort(byD),
    stuckDither: stuckDither.sort(byD),
    layerOff: layerOff.sort(byD),
    matHidden: matHidden.sort(byD),
    proxyNear: input.proxyNear(x, z, r),
    ringLag,
    stuckFade,
  }
}
