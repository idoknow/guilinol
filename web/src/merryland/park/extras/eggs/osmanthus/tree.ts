/**
 * 进门桂花古树（L1 · THREE）：门区三棵老桂树，1 个 draw call。
 *
 * - 树形照桂林老桂：矮粗多分叉的灰褐干、浓密圆冠深绿叶，冠面成片金桂叶簇（图集 osmanthus 格自带四瓣小桂花）。
 * - 材质借园区现成叶材质（landscape 建的 `mld-foliage:*`）：同一程序、同一张图集，不多传一张 5 MB 纹理；
 *   风摆 / 逆光透叶 / 夜里金桂星点暖光都由它带。找不到（单测 / 构建顺序变了）才自建一份。
 * - 摇树：整棵树绕根部阻尼摆（实例矩阵，CPU 三个矩阵），冠面金桂星点在花瓣层另外抖。
 * - 石砌树池 + 红绳祈福牌走彩蛋合批（同 1 个 toon draw call），树池即碰撞圆。
 */
import * as THREE from 'three'
import { floorAt } from '../../../../collision.ts'
import type { MldObstacle } from '../../../../contract.ts'
import { T } from '../../../../kit.ts'
import type { MldTier } from '../../../core/types.ts'
import { FLORA_TILES } from '../../../flora/atlas.ts'
import { createFoliageMaterial } from '../../../flora/foliage-mat.ts'
import { FloraGeoBuilder } from '../../../flora/tree-geo.ts'
import { kitPiece, type Batch } from '../batch.ts'
import { OSM_CROWN, OSM_GATE_IDS, OSM_POOL_R, OSM_TREE_SCALE, luckyTree, type OsmGateId } from './spec.ts'

export interface OsmTreeSpot {
  readonly id: OsmGateId
  readonly x: number
  /** 树根落点（园区局部，floorAt）。 */
  readonly y: number
  readonly z: number
  readonly s: number
  readonly ry: number
}

export interface OsmTrees {
  readonly mesh: THREE.InstancedMesh
  readonly spots: readonly OsmTreeSpot[]
  /** 冠下金桂摆幅（0..1，花瓣层冠面星点跟着抖）。 */
  readonly sway: Float32Array
  /** 每帧：首帧接上园区叶材质；推进摇摆（night 只给自建材质用）。 */
  step(dt: number, night: number): void
  /** 摇第 i 棵：从 (fx, fz) 方向推，力度 0..1。 */
  shake(i: number, fx: number, fz: number, power: number): void
  reset(): void
  dispose(): void
}

const BARK = 0x6e604f
const BARK_DARK = 0x56493b
/** 桂叶：深而亮（桂叶革质发亮）：内腔 / 中层 / 顶梢。 */
const LEAF = [0x2a4f26, 0x386630, 0x4f8238] as const
/** 金桂叶簇的底色：偏暖黄绿，图集里的四瓣桂花不被压成橄榄色。 */
const BLOOM_TINT = 0xdccf78
const STONE = 0xb4ab9c
const STONE_CAP = 0xcdc5b6
const SOIL = 0x4e3b2c
const RED = 0xb3272a
const TAG = 0xc79a5c

function seededRnd(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 老桂树几何（缩放 1：高 ≈ 6.2 m，冠幅 ≈ 6 m，冠底 ≈ 2.1 m 不碰头）。 */
export function buildOsmTreeGeometry(lo: boolean): THREE.BufferGeometry {
  const b = new FloraGeoBuilder()
  const rnd = seededRnd(0x0a5a17)
  const seg = lo ? 6 : 8
  // 根盘：五条板根贴地外撇
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.4
    b.addTrunkSeg(Math.cos(a) * 0.62, -0.06, Math.sin(a) * 0.62, Math.cos(a) * 0.14, 0.5, Math.sin(a) * 0.14, 0.15, 0.1, 5, BARK_DARK)
  }
  // 主干：矮粗，略歪
  b.addTrunkSeg(0, -0.08, 0, 0.06, 1.12, 0.03, 0.44, 0.35, seg, BARK)
  // 四条主枝分叉 + 梢枝伸进冠里
  const leaders: readonly (readonly [number, number, number, number, number, number])[] = [
    [1.0, 2.45, 0.35, 1.7, 3.45, 0.62],
    [-0.88, 2.55, 0.5, -1.55, 3.55, 0.95],
    [0.22, 2.62, -0.95, 0.42, 3.65, -1.62],
    [-0.32, 2.85, -0.18, -0.38, 4.3, -0.3],
  ]
  for (const [mx, my, mz, ex, ey, ez] of leaders) {
    b.addTrunkSeg(0.06, 1.02, 0.02, mx, my, mz, 0.27, 0.17, seg - 1, BARK)
    b.addTrunkSeg(mx, my, mz, ex, ey, ez, 0.17, 0.07, 5, BARK)
  }
  // 圆冠：椭球壳上斐波那契撒叶团（下半压扁，冠底不低于 2.1 m），内腔补几团防透光
  const cc: readonly [number, number, number] = [0, OSM_CROWN.y, 0]
  const shell = lo ? 34 : 48
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < shell; i++) {
    const v = 1 - ((i + 0.5) / shell) * 1.7 // 1 → −0.7：顶密、底留空
    const r = Math.sqrt(Math.max(0, 1 - v * v))
    const a = i * golden
    const k = 0.86 + rnd() * 0.14
    const x = Math.cos(a) * r * OSM_CROWN.rx * k
    const z = Math.sin(a) * r * OSM_CROWN.rx * k
    const y = OSM_CROWN.y + v * OSM_CROWN.ry * (v < 0 ? 0.72 : 1) * k
    const top = v > 0.35 ? 2 : v > -0.2 ? 1 : 0
    // 金桂叶簇：上半和朝外侧多，约 45 %
    const bloom = rnd() < (top === 2 ? 0.55 : top === 1 ? 0.48 : 0.3)
    const size = 1.5 + rnd() * 0.42
    b.addFluffCluster(
      x, y, z, size,
      rnd() * Math.PI * 2,
      (rnd() - 0.5) * 0.5,
      bloom ? FLORA_TILES.osmanthus : FLORA_TILES.broadleaf,
      bloom ? BLOOM_TINT : LEAF[top],
      cc,
      0.045 + top * 0.026 + rnd() * 0.015,
      rnd(),
      bloom ? 0.3 : 0,
    )
  }
  const inner = lo ? 6 : 10
  for (let i = 0; i < inner; i++) {
    const a = (i / inner) * Math.PI * 2 + rnd()
    const rr = 0.9 + rnd() * 0.7
    b.addFluffCluster(Math.cos(a) * rr, OSM_CROWN.y - 0.2 + rnd() * 0.9, Math.sin(a) * rr, 1.85, rnd() * 6.28, 0.2, FLORA_TILES.broadleaf, LEAF[0], cc, 0.035, rnd(), 0)
  }
  return b.build()
}

/** 门区三棵古树的站位（园区局部）。 */
export function osmTreeSpots(): OsmTreeSpot[] {
  return OSM_GATE_IDS.map((id, i) => {
    const t = luckyTree(id)!
    return { id, x: t.x, y: floorAt(t.x, t.z) - 0.05, z: t.z, s: OSM_TREE_SCALE[id], ry: 0.7 + i * 2.1 }
  })
}

export interface OsmTreeOptions {
  readonly tier: MldTier
  readonly extra: MldObstacle[]
  readonly batch: Batch
  /** 找园区现成叶材质用（eggs 的 group，step 时往上找到场景根）。 */
  readonly anchor: THREE.Object3D
}

export function createOsmTrees(o: OsmTreeOptions): OsmTrees {
  const lo = o.tier === 'mobile'
  const spots = osmTreeSpots()
  const geo = buildOsmTreeGeometry(lo)
  // 占位材质：接上园区叶材质前不画
  const placeholder = new THREE.MeshBasicMaterial({ visible: false })
  const mesh = new THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material>(geo, placeholder, spots.length)
  mesh.name = 'mld-eggs-osm-trees'
  mesh.visible = false
  // 跟 landscape 的树一样挂实例色（同一着色器变体，不多编一个程序）
  const col = new THREE.Color()
  spots.forEach((s, i) => mesh.setColorAt(i, col.setRGB(1, 1, 1)))
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  mesh.castShadow = !lo
  mesh.receiveShadow = true
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)

  // 树池 + 红绳祈福牌（彩蛋合批）+ 碰撞
  for (const s of spots) {
    const R = OSM_POOL_R
    kitPiece(o.batch, k => {
      const side = 2 * R * Math.tan(Math.PI / 8)
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        const ry = -a + Math.PI / 2
        k.block(STONE, side + 0.06, 0.34, 0.24, Math.cos(a) * R, 0, Math.sin(a) * R, ry)
        k.block(STONE_CAP, side + 0.1, 0.06, 0.3, Math.cos(a) * R, 0.34, Math.sin(a) * R, ry)
      }
      k.cyl(SOIL, R - 0.1, R - 0.1, 0.03, lo ? 10 : 16, 0, 0.0, 0)
      // 树干上一道红绳
      k.cyl(RED, 0.385, 0.375, 0.07, lo ? 8 : 12, 0.055, 1.0, 0.03)
      // 三块祈福小木牌挂在主枝下
      const tags: readonly (readonly [number, number, number])[] = [
        [0.62, 1.9, 0.21],
        [-0.55, 1.95, 0.32],
        [0.15, 2.0, -0.6],
      ]
      for (const [tx, ty, tz] of tags) {
        k.box(RED, 0.014, 0.3, 0.014, tx, ty - 0.15, tz)
        k.box(TAG, 0.1, 0.16, 0.016, tx, ty - 0.38, tz, Math.atan2(tx, tz))
        k.box(RED, 0.1, 0.025, 0.018, tx, ty - 0.31, tz, Math.atan2(tx, tz))
      }
    }).place(T(s.x, s.y + 0.05, s.z, s.ry, 0, 0, s.s, s.s, s.s))
    o.extra.push({ kind: 'circle', x: s.x, z: s.z, r: (OSM_POOL_R + 0.12) * s.s, label: `eggs:osm-${s.id}` })
  }

  // 摇摆：角度 = A · e^(−3t) · sin(13t)，绕「推力方向 × 上」的水平轴
  const amp = new Float32Array(spots.length)
  const age = new Float32Array(spots.length).fill(99)
  const axis = spots.map(() => new THREE.Vector3(1, 0, 0))
  const sway = new Float32Array(spots.length)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const qy = new THREE.Quaternion()
  const qt = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const pos = new THREE.Vector3()
  const scl = new THREE.Vector3()
  const place = (i: number, angle: number) => {
    const s = spots[i]!
    qy.setFromAxisAngle(up, s.ry)
    qt.setFromAxisAngle(axis[i]!, angle)
    q.multiplyQuaternions(qt, qy)
    m.compose(pos.set(s.x, s.y, s.z), q, scl.setScalar(s.s))
    mesh.setMatrixAt(i, m)
  }
  spots.forEach((_, i) => place(i, 0))
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()

  let own: ReturnType<typeof createFoliageMaterial> | null = null
  let bound = false
  let tries = 0
  let wait = 0
  const bind = (dt: number) => {
    wait -= dt
    if (wait > 0) return
    wait = 0.5
    tries++
    let root: THREE.Object3D = o.anchor
    while (root.parent) root = root.parent
    const hit: { m: THREE.Material | null } = { m: null }
    if (root !== o.anchor) {
      root.traverse(obj => {
        if (hit.m) return
        const mm = (obj as THREE.Mesh).material
        if (mm && !Array.isArray(mm) && mm.name.startsWith('mld-foliage:')) hit.m = mm
      })
    }
    if (!hit.m && tries < 6) return
    if (!hit.m) {
      own = createFoliageMaterial(o.tier)
      hit.m = own.material
    }
    mesh.material = hit.m
    mesh.visible = true
    bound = true
  }

  let clock = 0
  return {
    mesh,
    spots,
    sway,
    step(dt, night) {
      if (!bound) bind(dt)
      clock += dt
      if (own) {
        own.uniforms.uWindTime.value = clock
        own.uniforms.uMldNight.value = night
      }
      let dirty = false
      for (let i = 0; i < spots.length; i++) {
        if (age[i]! > 4) {
          sway[i] = 0
          continue
        }
        age[i] = age[i]! + dt
        const t = age[i]!
        const env = Math.exp(-3 * t)
        place(i, amp[i]! * env * Math.sin(13 * t))
        sway[i] = Math.min(1, env * 1.4)
        dirty = true
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true
    },
    shake(i, fx, fz, power) {
      const s = spots[i]
      if (!s) return
      const dx = s.x - fx
      const dz = s.z - fz
      const d = Math.hypot(dx, dz) || 1
      // 推力水平方向 (dx, dz) → 绕 (dz, 0, −dx) 转
      axis[i]!.set(dz / d, 0, -dx / d)
      amp[i] = 0.045 * Math.max(0.3, Math.min(1, power))
      age[i] = 0
    },
    reset() {
      age.fill(99)
      sway.fill(0)
      spots.forEach((_, i) => place(i, 0))
      mesh.instanceMatrix.needsUpdate = true
    },
    dispose() {
      geo.dispose()
      placeholder.dispose()
      if (own) {
        own.material.dispose()
        own.texture.dispose()
      }
    },
  }
}
