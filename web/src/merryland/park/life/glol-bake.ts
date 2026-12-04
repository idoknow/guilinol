/**
 * 主城桂林 OL 路人（带骨骼角色）→ 园区实例游客几何烘焙（L1 · THREE，纯同步，node 可测）。
 *
 * - 取路人克隆体当前姿势（待机），CPU 求蒙皮顶点（SkinnedMesh.getVertexPosition），落到园区人群局部系：
 *   脚底 y = 0、面朝 +z（主城 figure.glb 面朝 −z，按骨骼脚尖方向自动判，需要时绕 Y 转 180°）。
 * - 衣色在 CPU 上复刻主城 creator-ink 衣服着色器的分区规则（短袖 / 短裤 / 领口 / 凉鞋露肤、校服袖、裤侧条、
 *   常见花纹的主色块），写进固定顶点色（色码 0）：同捏脸、同穿搭，只是换成园区人群的实例化绘制。
 * - 顶点聚类减面：按 肢码 + 网格坐标 归簇（四肢与躯干不并簇，摆腿摆臂不撕裂），二分网格边长到目标三角数；
 *   五官单独用细网格，远看也有眉眼。
 * - 肢码按最大权重骨骼：thigh/calf/foot/ball → 腿，upperarm/lowerarm/hand/手指 → 臂（_l/_r 分左右），
 *   关节点取 thigh / upperarm 骨骼位置；其余（含头发、五官、背包、裙子）不摆。
 * - 输出与 mesh.ts merge() 同格式：非索引 position / normal / color（线性）/ aLimb，直接用 crowdMaterial。
 */
import * as THREE from 'three'
import { LIMB_ARM_L, LIMB_ARM_R, LIMB_LEG_L, LIMB_LEG_R, LIMB_NONE, TINT_FIXED } from './guest-codes.ts'

/** 三角汤：每个角 3 位置 + 3 线性色 + 肢码 + 细网格标记（1 = 五官）。 */
export interface TriSoup {
  readonly pos: Float32Array
  readonly col: Float32Array
  readonly limb: Uint8Array
  readonly fine: Uint8Array
  readonly corners: number
}

export interface ClusterOut {
  readonly pos: Float32Array
  readonly col: Float32Array
  readonly limb: Uint8Array
  readonly tris: number
}

/** 五官网格边长 = 身体网格 × 该比例（下限 FINE_MIN_M）。 */
export const FINE_RATIO = 0.4
const FINE_MIN_M = 0.004
const CELL_MIN_M = 0.006
const CELL_MAX_M = 0.24
const GRID_OFF = 2048

function clusterIds(s: TriSoup, cell: number, fineCell: number, ids: Int32Array): number {
  const map = new Map<number, number>()
  let n = 0
  for (let c = 0; c < s.corners; c++) {
    const f = s.fine[c]
    const h = f ? fineCell : cell
    const ix = Math.min(4095, Math.max(0, Math.floor(s.pos[c * 3] / h) + GRID_OFF))
    const iy = Math.min(4095, Math.max(0, Math.floor(s.pos[c * 3 + 1] / h) + GRID_OFF))
    const iz = Math.min(4095, Math.max(0, Math.floor(s.pos[c * 3 + 2] / h) + GRID_OFF))
    const key = (((s.limb[c] * 2 + f) * 4096 + ix) * 4096 + iy) * 4096 + iz
    let id = map.get(key)
    if (id === undefined) {
      id = n++
      map.set(key, id)
    }
    ids[c] = id
  }
  return n
}

/** 同簇三角去重键（保持绕序：正反两面的薄片各留一面）。 */
function triKey(a: number, b: number, c: number, n: number): number {
  if (b < a && b < c) return (b * n + c) * n + a
  if (c < a && c < b) return (c * n + a) * n + b
  return (a * n + b) * n + c
}

/**
 * 按网格边长聚类减面。countOnly 只数三角（二分用）。
 * 同一簇三角合并时颜色按原面积加权。
 */
export function clusterSoup(s: TriSoup, cell: number, fineCell = Math.max(FINE_MIN_M, cell * FINE_RATIO)): ClusterOut {
  const ids = new Int32Array(s.corners)
  const n = clusterIds(s, cell, fineCell, ids)
  // 簇心 = 成员平均
  const sum = new Float64Array(n * 3)
  const cnt = new Uint32Array(n)
  const limbOf = new Uint8Array(n)
  for (let c = 0; c < s.corners; c++) {
    const id = ids[c]
    sum[id * 3] += s.pos[c * 3]
    sum[id * 3 + 1] += s.pos[c * 3 + 1]
    sum[id * 3 + 2] += s.pos[c * 3 + 2]
    cnt[id]++
    limbOf[id] = s.limb[c]
  }
  for (let id = 0; id < n; id++) {
    const k = 1 / cnt[id]
    sum[id * 3] *= k
    sum[id * 3 + 1] *= k
    sum[id * 3 + 2] *= k
  }
  const big = n > 131071
  const index = new Map<number | string, number>()
  const tri: number[] = []
  const acc: number[] = []
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  for (let c = 0; c + 2 < s.corners; c += 3) {
    const a = ids[c]
    const b = ids[c + 1]
    const d = ids[c + 2]
    if (a === b || b === d || a === d) continue
    const p = c * 3
    e1.set(s.pos[p + 3] - s.pos[p], s.pos[p + 4] - s.pos[p + 1], s.pos[p + 5] - s.pos[p + 2])
    e2.set(s.pos[p + 6] - s.pos[p], s.pos[p + 7] - s.pos[p + 1], s.pos[p + 8] - s.pos[p + 2])
    const area = e1.cross(e2).length() * 0.5 + 1e-9
    const key = big ? `${triKey(a, b, d, 1)},${a},${b},${d}` : triKey(a, b, d, n)
    let t = index.get(key)
    if (t === undefined) {
      t = tri.length / 3
      index.set(key, t)
      tri.push(a, b, d)
      acc.push(0, 0, 0, 0)
    }
    const r = (s.col[p] + s.col[p + 3] + s.col[p + 6]) / 3
    const g = (s.col[p + 1] + s.col[p + 4] + s.col[p + 7]) / 3
    const bl = (s.col[p + 2] + s.col[p + 5] + s.col[p + 8]) / 3
    acc[t * 4] += r * area
    acc[t * 4 + 1] += g * area
    acc[t * 4 + 2] += bl * area
    acc[t * 4 + 3] += area
  }
  const T = tri.length / 3
  const pos = new Float32Array(T * 9)
  const col = new Float32Array(T * 9)
  const limb = new Uint8Array(T * 3)
  let w = 0
  for (let t = 0; t < T; t++) {
    const a = tri[t * 3]
    const b = tri[t * 3 + 1]
    const d = tri[t * 3 + 2]
    e1.set(sum[b * 3] - sum[a * 3], sum[b * 3 + 1] - sum[a * 3 + 1], sum[b * 3 + 2] - sum[a * 3 + 2])
    e2.set(sum[d * 3] - sum[a * 3], sum[d * 3 + 1] - sum[a * 3 + 1], sum[d * 3 + 2] - sum[a * 3 + 2])
    if (e1.cross(e2).lengthSq() < 1e-12) continue
    const k = 1 / acc[t * 4 + 3]
    for (let v = 0; v < 3; v++) {
      const id = tri[t * 3 + v]
      const o = (w * 3 + v) * 3
      pos[o] = sum[id * 3]
      pos[o + 1] = sum[id * 3 + 1]
      pos[o + 2] = sum[id * 3 + 2]
      col[o] = acc[t * 4] * k
      col[o + 1] = acc[t * 4 + 1] * k
      col[o + 2] = acc[t * 4 + 2] * k
      limb[w * 3 + v] = limbOf[id]
    }
    w++
  }
  return { pos: pos.subarray(0, w * 9), col: col.subarray(0, w * 9), limb: limb.subarray(0, w * 3), tris: w }
}

/** 二分网格边长，取三角数 ≤ target 的最细一档（原汤本就不超 target 时原样不减）。 */
export function clusterToTarget(s: TriSoup, target: number): ClusterOut {
  let lo = Math.log(CELL_MIN_M)
  let hi = Math.log(CELL_MAX_M)
  let best = clusterSoup(s, CELL_MAX_M)
  const fine = clusterSoup(s, CELL_MIN_M)
  if (fine.tris <= target) return fine
  for (let it = 0; it < 14; it++) {
    const mid = (lo + hi) / 2
    const out = clusterSoup(s, Math.exp(mid))
    if (out.tris <= target) {
      best = out
      hi = mid
    } else {
      lo = mid
    }
  }
  return best
}

/** 关节点（园区人群局部系）。 */
export interface LimbPivots {
  readonly [limb: number]: readonly [number, number, number]
}

/** 聚类结果 → 与 mesh.ts merge() 同格式的非索引几何（色码全 0，平直法线）。 */
export function soupGeometry(c: ClusterOut, pivots: LimbPivots): THREE.BufferGeometry {
  const n = c.tris * 3
  const normal = new Float32Array(n * 3)
  const aLimb = new Float32Array(n * 4)
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  for (let t = 0; t < c.tris; t++) {
    const p = t * 9
    e1.set(c.pos[p + 3] - c.pos[p], c.pos[p + 4] - c.pos[p + 1], c.pos[p + 5] - c.pos[p + 2])
    e2.set(c.pos[p + 6] - c.pos[p], c.pos[p + 7] - c.pos[p + 1], c.pos[p + 8] - c.pos[p + 2])
    e1.cross(e2).normalize()
    for (let v = 0; v < 3; v++) {
      const q = t * 3 + v
      normal[q * 3] = e1.x
      normal[q * 3 + 1] = e1.y
      normal[q * 3 + 2] = e1.z
      const limb = c.limb[q]
      const pv = pivots[limb] ?? [0, 0, 0]
      aLimb[q * 4] = pv[0]
      aLimb[q * 4 + 1] = pv[1]
      aLimb[q * 4 + 2] = pv[2]
      aLimb[q * 4 + 3] = TINT_FIXED + 10 * (limb === LIMB_NONE || pivots[limb] ? limb : LIMB_NONE)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(c.pos), 3))
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c.col), 3))
  g.setAttribute('aLimb', new THREE.BufferAttribute(aLimb, 4))
  g.computeBoundingSphere()
  return g
}

// ── 从主城角色取三角汤 ───────────────────────────────────────────────────

/** 描边外壳 / 笑脸（待机不显示）等不进烘焙。 */
const SKIP_MESH = new Set(['creator-body-outline', 'creator-outline', 'laugh-face'])
const NO_SWING_MESH = new Set(['creator-skirt'])
const FACE_MESH = new Set(['rest-face'])
const FACE_PUSH_M = 0.004

/** 骨骼名 → 肢码（主城 66 骨 UE 命名：thigh_l / calf_r / upperarm_l / index_01_r …）。 */
export function limbOfBone(name: string): number {
  const side = name.endsWith('_l') ? 'l' : name.endsWith('_r') ? 'r' : ''
  if (!side) return LIMB_NONE
  if (/^(thigh|calf|foot|ball)/.test(name)) return side === 'r' ? LIMB_LEG_R : LIMB_LEG_L
  if (/^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)/.test(name)) return side === 'r' ? LIMB_ARM_R : LIMB_ARM_L
  return LIMB_NONE
}

interface ClothUniforms {
  sleeve?: { value: number }
  shortHem?: { value: number }
  sandal?: { value: number }
  schoolTop?: { value: number }
  schoolBlue?: { value: THREE.Color }
  skinTone?: { value: THREE.Color }
  pattern?: { value: number }
  legStripe?: { value: number }
  patA?: { value: THREE.Color }
  patB?: { value: THREE.Color }
}

const LEG_STRIPE = new THREE.Color(0.93, 0.93, 0.9)

/** 复刻 creator-ink 衣服着色器的露肤 / 主色块规则（rest = 绑定姿势坐标，zone = 面分区）。out 为输入底色、就地改写。 */
export function clothColor(out: THREE.Color, zone: number, rx: number, ry: number, rz: number, u: ClothUniforms): THREE.Color {
  const x = Math.abs(rx)
  const sleeve = u.sleeve?.value ?? 1
  const shortHem = u.shortHem?.value ?? 0
  const skin = u.skinTone?.value
  const pat = Math.round(u.pattern?.value ?? 0)
  const front = rz > 0 && x < 0.2
  if ((u.schoolTop?.value ?? 0) > 0.5 && zone === 1 && (x > 0.19 || ry > 1.37) && u.schoolBlue) out.copy(u.schoolBlue.value)
  if (pat > 0 && zone === 1) {
    if (pat === 2 && u.patB) out.lerp(u.patB.value, 0.18)
    if ((pat === 1 || pat === 2) && front && ry < 1.4 && u.patA) {
      if (x < 0.05) out.copy(u.patA.value)
      else if (x < 0.062) out.multiplyScalar(0.78)
    }
    if (pat === 3 && u.patA && ((x > 0.2 && ry > 1.475) || (front && x < 0.006))) out.copy(u.patA.value)
    if (pat === 4 && u.patA && ((ry > 1.31 && x < 0.34) || (front && x < 0.007))) out.copy(u.patA.value)
    if (pat === 5 && front && x < 0.105 && ry > 1.0 && ry < 1.13) out.multiplyScalar(ry > 1.118 ? 0.7 : 0.88)
    if (pat === 6 && u.patB) {
      const arm = x > 0.2
      if ((!arm && (ry < 0.968 || (x < 0.085 && ry > 1.445))) || (arm && x > 0.705)) out.copy(u.patB.value).multiplyScalar(0.95)
    }
  }
  if ((u.legStripe?.value ?? 0) > 0.5 && zone === 2 && x > 0.15 && Math.abs(rz + 0.014) < 0.022) out.copy(LEG_STRIPE)
  const neck = sleeve < 0.2 && rz > -0.015 && ry > 1.365 + 0.102 * Math.pow(Math.min(1, x / 0.074), 2)
  if (skin && ((zone === 1 && (x > sleeve || neck)) || (zone === 2 && ry < shortHem))) out.copy(skin)
  if (skin && zone === 3 && (u.sandal?.value ?? 0) > 0.5 && ry > 0.026) {
    const strap = Math.abs(rz - 0.1 + Math.abs(x - 0.092) * 0.7)
    if (strap < 0.013) out.setRGB(0.13, 0.12, 0.1)
    else out.copy(skin)
  }
  return out
}

export interface GlolBakeSource {
  readonly soup: TriSoup
  readonly pivots: LimbPivots
  /** 原模型朝向：+1 = 面朝 +z，−1 = 面朝 −z（已在汤里转正）。 */
  readonly facing: 1 | -1
  /** 上衣 / 裤子区按面积平均的线性色（中圈色块用）。 */
  readonly shirt: readonly [number, number, number]
  readonly pants: readonly [number, number, number]
  /** 头顶高（米）。 */
  readonly top: number
  /** 逐网格统计（调试 / 验收用）。 */
  readonly parts: readonly { name: string; tris: number }[]
}

function facingOf(bonePos: ReadonlyMap<string, THREE.Vector3>): 1 | -1 {
  let fwd = 0
  for (const s of ['l', 'r']) {
    const foot = bonePos.get(`foot_${s}`)
    const ball = bonePos.get(`ball_${s}`)
    if (foot && ball) fwd += ball.z - foot.z
  }
  return fwd < 0 ? -1 : 1
}

/** 主城角色朝向（脚尖 ball 在脚踝 foot 前方）：+1 = 面朝 +z，−1 = 面朝 −z。坐标系 = root 父节点系，调用前须 updateMatrixWorld。 */
export function glolFacing(root: THREE.Object3D): 1 | -1 {
  const toLocal = new THREE.Matrix4()
  if (root.parent) toLocal.copy(root.parent.matrixWorld).invert()
  const bonePos = new Map<string, THREE.Vector3>()
  root.traverse(o => {
    if ((o as THREE.Bone).isBone && /^(foot|ball)_[lr]$/.test(o.name)) {
      bonePos.set(o.name, new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(toLocal))
    }
  })
  return facingOf(bonePos)
}

function materialAt(mesh: THREE.Mesh, triStart: number): THREE.Material | undefined {
  const m = mesh.material
  if (!Array.isArray(m)) return m
  for (const g of mesh.geometry.groups) {
    if (triStart >= g.start && triStart < g.start + g.count) return m[g.materialIndex ?? 0]
  }
  return m[0]
}

function boneAncestor(obj: THREE.Object3D): THREE.Bone | null {
  for (let p = obj.parent; p; p = p.parent) if ((p as THREE.Bone).isBone) return p as THREE.Bone
  return null
}

/**
 * 主城角色当前姿势 → 三角汤（坐标系 = root 的父节点系；root 应在原点、无旋转——路人克隆体即如此）。
 * 调用前须已推进动画（mixer.update）并 root.updateMatrixWorld(true)。
 */
export function soupFromCharacter(root: THREE.Object3D): GlolBakeSource {
  const toLocal = new THREE.Matrix4()
  if (root.parent) toLocal.copy(root.parent.matrixWorld).invert()
  const v = new THREE.Vector3()
  const bonePos = new Map<string, THREE.Vector3>()
  root.traverse(o => {
    if ((o as THREE.Bone).isBone) bonePos.set(o.name, new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(toLocal))
  })
  const facing = facingOf(bonePos)
  const flip = (p: THREE.Vector3) => (facing < 0 ? p.set(-p.x, p.y, -p.z) : p)
  const headBone = bonePos.get('head')
  const head = headBone ? flip(headBone.clone()) : null

  const pos: number[] = []
  const col: number[] = []
  const limb: number[] = []
  const fine: number[] = []
  const parts: { name: string; tris: number }[] = []
  const shirt = [0, 0, 0, 0]
  const pants = [0, 0, 0, 0]
  const base = new THREE.Color()
  const vc = new THREE.Color()
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  const meshes: THREE.Mesh[] = []
  root.traverseVisible(o => {
    if ((o as THREE.Mesh).isMesh && !SKIP_MESH.has(o.name)) meshes.push(o as THREE.Mesh)
  })
  for (const mesh of meshes) {
    const geo = mesh.geometry
    const P = geo.getAttribute('position')
    if (!P) continue
    const C = geo.getAttribute('color')
    const Z = geo.getAttribute('clothZone')
    const SI = geo.getAttribute('skinIndex')
    const SW = geo.getAttribute('skinWeight')
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh && !!SI && !!SW
    const bones = skinned ? (mesh as THREE.SkinnedMesh).skeleton.bones : []
    const rigidLimb = NO_SWING_MESH.has(mesh.name) ? LIMB_NONE : limbOfBone(boneAncestor(mesh)?.name ?? '')
    const isFace = FACE_MESH.has(mesh.name) ? 1 : 0
    // 逐顶点：落位 + 肢码
    const vp = new Float32Array(P.count * 3)
    const vl = new Uint8Array(P.count)
    for (let i = 0; i < P.count; i++) {
      mesh.getVertexPosition(i, v)
      v.applyMatrix4(mesh.matrixWorld).applyMatrix4(toLocal)
      flip(v)
      // 五官贴脸只差几毫米：减面后头皮簇心会内收，五官沿头心外推 4 mm，免得陷进脸里。
      if (isFace && head) v.sub(head).setLength(v.length() + FACE_PUSH_M).add(head)
      vp[i * 3] = v.x
      vp[i * 3 + 1] = v.y
      vp[i * 3 + 2] = v.z
      if (skinned && !NO_SWING_MESH.has(mesh.name)) {
        let best = 0
        let bw = -1
        for (let k = 0; k < 4; k++) {
          const wk = SW.getComponent(i, k)
          if (wk > bw) {
            bw = wk
            best = SI.getComponent(i, k)
          }
        }
        vl[i] = limbOfBone(bones[best]?.name ?? '')
      } else {
        vl[i] = rigidLimb
      }
    }
    const idx = geo.getIndex()
    const triCount = (idx ? idx.count : P.count) / 3
    const start = geo.drawRange.start
    const end = Math.min(triCount * 3, geo.drawRange.count === Infinity ? triCount * 3 : start + geo.drawRange.count)
    let kept = 0
    for (let c = start; c + 2 < end; c += 3) {
      const mat = materialAt(mesh, c) as (THREE.Material & { color?: THREE.Color; map?: THREE.Texture | null }) | undefined
      if (!mat || !mat.visible || mat.side === THREE.BackSide) continue
      const i0 = idx ? idx.getX(c) : c
      const i1 = idx ? idx.getX(c + 1) : c + 1
      const i2 = idx ? idx.getX(c + 2) : c + 2
      // 底色 = 材质色 × 顶点色（三角均值）
      base.set(1, 1, 1)
      if (mat.color) base.copy(mat.color)
      if (C) {
        vc.setRGB(
          (C.getX(i0) + C.getX(i1) + C.getX(i2)) / 3,
          (C.getY(i0) + C.getY(i1) + C.getY(i2)) / 3,
          (C.getZ(i0) + C.getZ(i1) + C.getZ(i2)) / 3,
        )
        base.multiply(vc)
      }
      const clothing = (mat.userData as { clothing?: ClothUniforms }).clothing
      let zone = -1
      if (Z) {
        zone = Math.round(Z.getX(i2)) // flat 插值取三角最后一个顶点（WebGL2 provoking vertex）
        if (clothing) {
          const rx = (P.getX(i0) + P.getX(i1) + P.getX(i2)) / 3
          const ry = (P.getY(i0) + P.getY(i1) + P.getY(i2)) / 3
          const rz = (P.getZ(i0) + P.getZ(i1) + P.getZ(i2)) / 3
          clothColor(base, zone, rx, ry, rz, clothing)
        }
      }
      for (const i of [i0, i1, i2]) {
        pos.push(vp[i * 3], vp[i * 3 + 1], vp[i * 3 + 2])
        col.push(base.r, base.g, base.b)
        limb.push(vl[i])
        fine.push(isFace)
      }
      if (zone === 1 || zone === 2) {
        e1.set(vp[i1 * 3] - vp[i0 * 3], vp[i1 * 3 + 1] - vp[i0 * 3 + 1], vp[i1 * 3 + 2] - vp[i0 * 3 + 2])
        e2.set(vp[i2 * 3] - vp[i0 * 3], vp[i2 * 3 + 1] - vp[i0 * 3 + 1], vp[i2 * 3 + 2] - vp[i0 * 3 + 2])
        const a = e1.cross(e2).length()
        const accum = zone === 1 ? shirt : pants
        accum[0] += base.r * a
        accum[1] += base.g * a
        accum[2] += base.b * a
        accum[3] += a
      }
      kept++
    }
    parts.push({ name: mesh.name || mesh.parent?.name || '?', tris: kept })
  }
  const pivots: Record<number, readonly [number, number, number]> = {}
  const pv = (limbCode: number, bone: string) => {
    const p = bonePos.get(bone)
    if (p) {
      const q = flip(p.clone())
      pivots[limbCode] = [q.x, q.y, q.z]
    }
  }
  pv(LIMB_LEG_R, 'thigh_r')
  pv(LIMB_LEG_L, 'thigh_l')
  pv(LIMB_ARM_R, 'upperarm_r')
  pv(LIMB_ARM_L, 'upperarm_l')
  let top = 0
  for (let i = 1; i < pos.length; i += 3) top = Math.max(top, pos[i])
  const mean = (a: number[]): [number, number, number] => (a[3] > 0 ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]] : [0.5, 0.5, 0.5])
  return {
    soup: {
      pos: new Float32Array(pos),
      col: new Float32Array(col),
      limb: new Uint8Array(limb),
      fine: new Uint8Array(fine),
      corners: limb.length,
    },
    pivots,
    facing,
    shirt: mean(shirt),
    pants: mean(pants),
    top,
    parts,
  }
}

export interface GlolBaked {
  readonly geometry: THREE.BufferGeometry
  readonly tris: number
  readonly srcTris: number
  readonly facing: 1 | -1
  readonly shirt: readonly [number, number, number]
  readonly pants: readonly [number, number, number]
  readonly top: number
  readonly parts: readonly { name: string; tris: number }[]
}

/** 主城路人克隆体（已摆好待机姿势）→ 园区实例游客几何。 */
export function bakeGlolFigure(root: THREE.Object3D, targetTris: number): GlolBaked {
  const src = soupFromCharacter(root)
  const out = clusterToTarget(src.soup, targetTris)
  return {
    geometry: soupGeometry(out, src.pivots),
    tris: out.tris,
    srcTris: src.soup.corners / 3,
    facing: src.facing,
    shirt: src.shirt,
    pants: src.pants,
    top: src.top,
    parts: src.parts,
  }
}

/** 外观 → 模板：同年龄档里按外观散列挑（儿童用学生模板缩小）；该档没有模板时全体里挑。 */
export function templateOfLook(lookAge: number, look: number, ages: readonly number[]): number {
  if (ages.length === 0) return -1
  const want = lookAge === 4 ? 0 : lookAge
  let n = 0
  for (const a of ages) if (a === want) n++
  const h = (Math.imul(look + 0x2b, 0x9e3779b1) >>> 0) >>> 8
  if (n === 0) return h % ages.length
  let k = h % n
  for (let t = 0; t < ages.length; t++) if (ages[t] === want && k-- === 0) return t
  return 0
}
