// @frame plan（骨的静止矩阵取自旧片区 Place / Kit 的世界矩阵，已在规划系）
/**
 * R1b-5 大设施运转层（SCALE-PLAN §4 B 层「6 件大设施代理：1 网格 + uniform mat4[]」）。
 *
 * 旧片区（lands/<区>/legacy.ts）的高空飞翔 / 蹦极 / 海盗船 / 轰天雷 / 过山车原本全是静态几何。现在：
 * - 静态塔架照旧画进 solid 桶（随簇流式）；
 * - 会动的部分（旋转冠 + 吊舱 / 蹦极绳 + 跳客 / 船身 / 座舱环 / 列车）画进 rideBone() 返回的「骨局部 Kit」，
 *   全园合成 1 个网格（1 DC，不随流式卸载 —— 远到 300 m 外的天际线也在动），顶点属性 aBone 选 uMldBones[i]。
 * - 相位函数 / 尖叫事件 / 高度系数在 ride-phase.ts（纯函数，可单测），此处整体再导出。
 *
 * 夸张高度（LandSpec.exaggeration.height 的 L1 大设施接线）：rideHeightK(锚点 id) = PLAN_ANCHORS[id].k（SCALE-PLAN §2）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../kit.ts'
import { createToonMaterial, type ToonSet } from '../style/toon.ts'
import { rideMoving, type BigRideId } from './ride-phase.ts'
import { mergeRideGeos } from './ride-merge.ts'
import { stationT } from '../cam-clear.ts'

export * from './ride-phase.ts'

/** 骨上限（uniform mat4 数组长度；移动档 16 × 4 = 64 个 vec4 uniform）。 */
export const RIDE_MAX_BONES = 16

// ── 骨 / 合成网格 ───────────────────────────────────────────────────────

interface BoneEntry {
  readonly ride: BigRideId
  readonly rest: THREE.Matrix4
  readonly bucket: Bucket
  readonly pose: (t: number, out: THREE.Matrix4) => void
}

const rigs = new WeakMap<object, BoneEntry[]>()

interface MoverEntry {
  readonly ride: BigRideId
  readonly at: (t: number, out: THREE.Vector3) => number
}
/** 不走 rideBone 的动件（partRig 画的蹦极绳 / 跳客、过山车列车）：只进运转统计，不画、不占骨。 */
const movers = new WeakMap<object, MoverEntry[]>()

/**
 * 登记一个画在别处（partRig）的大设施动件进 movingInView（atmos.ridesMovingInView）：
 * at(t, out) 写动件包围球心（root 局部系），返回半径（米）。运转判定同骨：rideMoving(ride, t)。
 */
export function rideMover(b: object, ride: BigRideId, at: (t: number, out: THREE.Vector3) => number): void {
  let list = movers.get(b)
  if (!list) {
    list = []
    movers.set(b, list)
  }
  list.push({ ride, at })
}
/** 常驻静态件（塔架 / 摆架 / 轨道）：末位骨 = 单位矩阵，和会动的部件同一网格常画，不随流式降级。 */
const statics = new WeakMap<object, Bucket>()
/** 末位骨留给静态件。 */
const STATIC_BONE = RIDE_MAX_BONES - 1

/** V2-CAMFIX：按停站位姿登记进镜头三角的动骨（海盗船船身 / 高空飞翔太阳冠转盘；player.occRigRegister 消费 userData.mldRideOcc）。 */
export const RIDE_OCC_TAGGED: readonly BigRideId[] = ['pirateShip', 'flyingTower']
/**
 * IDOK-644：大设施的静态塔架画进这个桶（`p.k.on(rideStatic(b))`，坐标仍是园区规划系）。
 * 原因：会动的骨常画，塔架却在 solid 桶随簇流式（中环外换远景代理） → 远看只剩绳子 / 吊舱悬空（「设备隐身」）。
 */
export function rideStatic(b: object): Bucket {
  let sb = statics.get(b)
  if (!sb) {
    sb = new Bucket()
    statics.set(b, sb)
  }
  return sb
}

/**
 * 注册一根骨：rest = 骨原点的世界矩阵（通常是 Place.k.at(...).m），pose(t) 写骨局部运动（旋转 / 平移 / 缩放）。
 * 返回骨局部系 Kit（原点 = 骨原点），会动的部件画在这里。骨数超上限时退回静态桶（不动，但照常画出）。
 */
export function rideBone(b: object, ride: BigRideId, rest: THREE.Matrix4, pose: (t: number, out: THREE.Matrix4) => void): Kit {
  let list = rigs.get(b)
  if (!list) {
    list = []
    rigs.set(b, list)
  }
  if (list.length >= STATIC_BONE) {
    console.warn(`[mld-rides] 骨数超上限 ${STATIC_BONE}：${ride} 退回静态`)
    return new Kit(rideStatic(b), rest.clone())
  }
  const bucket = new Bucket()
  list.push({ ride, rest: rest.clone(), bucket, pose })
  return new Kit(bucket)
}

export interface RideLayer {
  /** 合成网格（无骨时为 null）；挂到园区 root（与静态几何同一局部系）。 */
  readonly mesh: THREE.Mesh | null
  readonly triangles: number
  /** 推进全部骨（t = atmo.uTime）。 */
  step(t: number): void
  /** 视锥内且此刻在运转的大设施 id（球心 = 各骨原点 / rideMover 登记的动件中心，世界系 = root 局部 + offset）。 */
  movingInView(frustum: THREE.Frustum, t: number, offset: THREE.Vector3, out: Set<string>): void
  /**
   * IDOK-644 第一视角乘坐：该设施首根骨上的座位点（root 局部系，随当前骨矩阵）。座位 = 骨局部离原点最远的顶点
   * （吊舱外缘 / 船头 / 跳客脚下），过山车取车厢原点。没有这根骨（超上限退回静态）返回 false。
   */
  seatOf(ride: BigRideId, out: THREE.Vector3): boolean
}

const VERT_PARS = /* glsl */ `
attribute float aBone;
uniform mat4 uMldBones[ ${RIDE_MAX_BONES} ];
`
const VERT_NORMAL = /* glsl */ `
vec3 objectNormal = mat3( uMldBones[ int( aBone + 0.5 ) ] ) * vec3( normal );
#ifdef USE_TANGENT
vec3 objectTangent = vec3( tangent.xyz );
#endif
`
const VERT_BEGIN = /* glsl */ `
vec3 transformed = ( uMldBones[ int( aBone + 0.5 ) ] * vec4( position, 1.0 ) ).xyz;
`

/** 收尾：把本次构建登记的骨合成 1 个网格（材质 = 卡通专用变体 + 骨矩阵顶点段）。 */
export function finishRideLayer(b: object, toon: ToonSet): RideLayer {
  const list = rigs.get(b) ?? []
  rigs.delete(b)
  const mv = movers.get(b) ?? []
  movers.delete(b)
  const geos: { g: THREE.BufferGeometry; bone: number }[] = []
  const seats = list.map(() => new THREE.Vector3())
  list.forEach((e, i) => {
    const g = e.bucket.build()
    if (!g) return
    geos.push({ g, bone: i })
    if (e.ride === 'coaster') return
    const a = g.attributes.position.array as Float32Array
    let best = -1
    for (let j = 0; j < a.length; j += 3) {
      const d = a[j] * a[j] + a[j + 1] * a[j + 1] + a[j + 2] * a[j + 2]
      if (d > best) {
        best = d
        seats[i].set(a[j], a[j + 1], a[j + 2])
      }
    }
    // 海盗船最远点是船头龙骨底：往摆轴收 18%，落到船头甲板上（否则镜头埋在船壳里）
    if (e.ride === 'pirateShip') seats[i].multiplyScalar(0.82)
  })
  const sb = statics.get(b)
  statics.delete(b)
  const sg = sb?.build()
  if (sg) geos.push({ g: sg, bone: STATIC_BONE })
  const bones = Array.from({ length: RIDE_MAX_BONES }, () => new THREE.Matrix4())
  const local = new THREE.Matrix4()
  const sphere = new THREE.Sphere()
  /** 最近一次 step 的时刻（镜头三角停站门控 live() 读它，与骨矩阵同一时钟）。 */
  let now = 0
  const step = (t: number) => {
    now = t
    for (let i = 0; i < list.length; i++) {
      local.identity()
      list[i].pose(t, local)
      bones[i].multiplyMatrices(list[i].rest, local)
    }
  }
  const movingInView = (frustum: THREE.Frustum, t: number, offset: THREE.Vector3, out: Set<string>) => {
    for (let i = 0; i < list.length; i++) {
      const id = list[i].ride
      if (out.has(id) || !rideMoving(id, t)) continue
      sphere.center.setFromMatrixPosition(bones[i]).add(offset)
      sphere.radius = 8
      if (frustum.intersectsSphere(sphere)) out.add(id)
    }
    for (let i = 0; i < mv.length; i++) {
      const id = mv[i].ride
      if (out.has(id) || !rideMoving(id, t)) continue
      sphere.radius = mv[i].at(t, sphere.center)
      sphere.center.add(offset)
      if (frustum.intersectsSphere(sphere)) out.add(id)
    }
  }
  const seatOf = (ride: BigRideId, out: THREE.Vector3): boolean => {
    const i = list.findIndex(e => e.ride === ride)
    if (i < 0) return false
    out.copy(seats[i]).applyMatrix4(bones[i])
    return true
  }
  if (!geos.length) return { mesh: null, triangles: 0, step, movingInView, seatOf }

  // 静态件骨（单位矩阵）带的程序纹样 aPat 一并合入（R4-final 修：此前只拷 position / normal / color，纹样丢失）
  const geo = mergeRideGeos(geos, STATIC_BONE)
  const count = geo.attributes.position.count
  const pattern = geo.hasAttribute('aPat')

  const uBones = { value: bones }
  const mat = createToonMaterial(toon.tier, { key: pattern ? 'ride-rig+pat' : 'ride-rig', ink: true, soffit: true, pattern, uniforms: { uMldBones: uBones } }, toon.uniforms)
  const toonCompile = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    toonCompile.call(mat, shader, renderer)
    let v = shader.vertexShader
    v = v.replace('#include <common>', () => `#include <common>\n${VERT_PARS}`)
    v = v.replace('#include <beginnormal_vertex>', () => VERT_NORMAL)
    v = v.replace('#include <begin_vertex>', () => VERT_BEGIN)
    shader.vertexShader = v
  }
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-ride-rig'
  // 骨把部件带离静止包围球（摆臂 / 坠落）：整网格常画（1 DC）。
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.matrixAutoUpdate = false
  mesh.updateMatrix()
  // V2-CAMFIX：船身 / 飞翔转盘按停站位姿进镜头三角（m = 骨局部 → 网格局部 = rest × pose(首段停站窗中点)），开走时 live() = false 停用。
  // 飞翔转盘每圈停站角差 −6°（FLY_TURN mod 2π），但箍 / 花瓣是 8 / 16 重对称、周向连续的环，三角面位置与停站角无关。
  const occ: { bone: number; m: Float32Array; live: () => boolean }[] = []
  const rest = new THREE.Matrix4()
  list.forEach((e, i) => {
    // 只收动骨槽（末位 STATIC_BONE 是静态件，骨矩阵不随 pose 走）
    if (i >= STATIC_BONE || !RIDE_OCC_TAGGED.includes(e.ride) || !geos.some(g => g.bone === i)) return
    const ride = e.ride
    const ts = stationT(t => rideMoving(ride, t))
    if (ts === null) return
    local.identity()
    e.pose(ts, local)
    occ.push({ bone: i, m: Float32Array.from(rest.multiplyMatrices(e.rest, local).elements), live: () => !rideMoving(ride, now) })
  })
  if (occ.length) mesh.userData.mldRideOcc = occ
  step(0)
  return { mesh, triangles: count / 3, step, movingInView, seatOf }
}
