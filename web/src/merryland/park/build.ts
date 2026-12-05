/**
 * 园区构建上下文：按材质分桶合批（静态实体按片区分桶，便于视锥剔除），霓虹 / 光晕 / 光池 / 接地阴影各一桶，
 * 树木走 InstancedMesh。各片区构建函数只往桶里画，最后 finalize() 一次性生成网格。
 *
 * 图层：0 = 主相机；REFLECT_LAYER = 水面镜像相机只看这一层（天空、地形、群峰、建筑、树、光晕），
 * 招牌 / 铺装 / 光池 / 角色 / 大巴不进倒影，省 draw call。
 *
 * R2a：实体 / 布料 / 铺装贴片 / 夜灯桶统一走 MldToon 共享材质组（style/toon.ts），招牌 / 霓虹 / 光晕 / 光池 / 水面不变。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../contract.ts'
import { Bucket, GlowSet, Kit, canvasTexture, glowMaterial, neonMaterial, washMaterial, withCamClear, type LitMaterial } from '../kit.ts'
import { drawContactShadow } from '../bus.ts'
import { createParkAtlas, createParkGlow } from './atlas.ts'
import { PATTERN_INDEX, createToonSet, type ToonSet } from './style/toon.ts'

export const REFLECT_LAYER = 1
/**
 * 倒影天际线层（R1b-7）：REFLECT_LAYER 的子集 —— 天空、太阳 / 天光、群峰剪影、远圈总表、驳岸、光晕。
 * 帧预算顶线时镜像相机按档收层（park/core/pass-yield.ts）：先让出角色与地标中圈代理，再让出桥梁镜像。
 * 层号避开 CASTER_LAYER（core/piece.ts = 2）。
 */
export const REFLECT_LEAN_LAYER = 3
/** 桥梁镜像代理（R1b-7）：倒影让位 1 档仍保留（天际线层 + 本层），2 档才让出。 */
export const REFLECT_BRIDGE_LAYER = 4

export type SolidGroup = 'gate' | 'china' | 'west' | 'dream' | 'pirate' | 'pacific' | 'europe' | 'mantuoluo' | 'bridges' | 'common'
export const SOLID_GROUPS: readonly SolidGroup[] = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo', 'bridges', 'common']

export interface TreeSpot {
  x: number
  z: number
  s: number
  rot: number
  /** 实例色乘数（1 = 原色）。 */
  tint: number
  /** 实例色（灌丛 / 茶花用，覆盖 tint）。 */
  color?: number
  /** 种植面高度，缺省按地形。 */
  y?: number
}

/** 不种树的圆区（广场、池、站台前空地）。 */
export interface ClearDisc {
  x: number
  z: number
  r: number
}

/** round 阔叶 / conifer 松 / palm 棕榈 / willow 垂柳 / maple 红枫 / bush 灌丛花坛（茶花按色调）。 */
export type TreeKind = 'round' | 'conifer' | 'palm' | 'willow' | 'maple' | 'bush'
export const TREE_KINDS: readonly TreeKind[] = ['round', 'conifer', 'palm', 'willow', 'maple', 'bush']

/** 招牌自发光强度：白天 = 牌面本色微亮（同旧版），入夜 = 灯光图满亮。 */
const SIGN_DAY = 0.1
const SIGN_NIGHT = 1

/**
 * 夜间真灯箱（招牌）：自发光 = mix(牌面 map, 灯光图 emissiveMap, 入夜进度)，入夜进度由 emissiveIntensity
 * 在 SIGN_DAY→SIGN_NIGHT 间的位置换算（park syncNight 只调强度）。白天进度 0 = 旧版「map 当 emissiveMap」逐像素同。
 * 先串接原有 onBeforeCompile（宿主 installAtmosphere 挂在 Material.prototype 上的雾 / 大气 uniform，漏了整牌发黑）；
 * 须在 withCamClear 之前挂：让镜包装会再串接本 onBeforeCompile 与缓存键。
 */
function lightboxSign(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const day = SIGN_DAY.toFixed(3)
  const span = (SIGN_NIGHT - SIGN_DAY).toFixed(3)
  const host = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    host.call(mat, shader, renderer)
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', () => `
#ifdef USE_EMISSIVEMAP
  float mldNight = clamp( ( emissive.r - ${day} ) / ${span}, 0.0, 1.0 );
  totalEmissiveRadiance *= mix( texture2D( map, vMapUv ).rgb, texture2D( emissiveMap, vEmissiveMapUv ).rgb, mldNight );
#endif`)
  }
  mat.customProgramCacheKey = () => 'mldLightbox'
  return mat
}

export interface NightEmissive {
  mat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial
  day: number
  night: number
}

export type Animator = (t: number, dt: number, night: number) => void

export interface MeshOpts {
  order?: number
  parent?: THREE.Object3D
  name?: string
  cull?: boolean
  /** 投 / 收太阳阴影。 */
  cast?: boolean
  receive?: boolean
  /** 进水面倒影。 */
  reflect?: boolean
}

export interface ParkBuild {
  readonly root: THREE.Group
  readonly solid: Record<SolidGroup, Kit>
  /** 铺装叠层（polygonOffset，压在地面上）。 */
  readonly pave: Kit
  /** 双面布料：旗、帆、遮阳伞、雨棚。 */
  readonly cloth: Kit
  /** 常亮 / 微呼吸灯具（路灯、窗、檐灯、灯笼）。 */
  readonly neon: Kit
  /** 跑马彩灯。 */
  readonly chase: Kit
  /** 夜灯自发光实体（MldToon night 槽：自发光 = 顶点色，日夜插值）。 */
  readonly night: Kit
  /** 图集招牌（uv，alphaTest 异形）。 */
  readonly sign: Kit
  readonly glows: GlowSet
  readonly pools: Kit
  readonly shadows: Kit
  readonly trees: Record<TreeKind, TreeSpot[]>
  /** 不种树的圆区。 */
  readonly clear: ClearDisc[]
  /** 附加碰撞（树干等）。 */
  readonly extra: MldObstacle[]
  readonly lit: LitMaterial[]
  readonly emissive: NightEmissive[]
  readonly animators: Animator[]
  readonly textures: THREE.Texture[]
  readonly atlas: THREE.CanvasTexture
  readonly signMat: THREE.MeshStandardMaterial
  /** MldToon 共享材质组（toon / cutout / night 三槽 + 地面 / 天际线 / 驳岸变体）。 */
  readonly toon: ToonSet
  readonly rng: () => number
  addMesh(geo: THREE.BufferGeometry | null, mat: THREE.Material | THREE.Material[], opts?: MeshOpts): THREE.Mesh | null
}

export function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface Internal {
  build: ParkBuild
  buckets: {
    solid: Record<SolidGroup, Bucket>
    pave: Bucket
    cloth: Bucket
    neon: Bucket
    chase: Bucket
    night: Bucket
    sign: Bucket
    pools: Bucket
    shadows: Bucket
  }
}

/** 给网格挂阴影 / 倒影标记。 */
export function tagMesh(mesh: THREE.Object3D, opts: MeshOpts): void {
  if (opts.cast) mesh.castShadow = true
  if (opts.receive) mesh.receiveShadow = true
  if (opts.reflect) mesh.layers.enable(REFLECT_LAYER)
}

export function createBuild(root: THREE.Group): Internal {
  const solidB = Object.fromEntries(SOLID_GROUPS.map(g => [g, new Bucket()])) as Record<SolidGroup, Bucket>
  const toon = createToonSet()
  const buckets = {
    solid: solidB,
    pave: new Bucket(),
    cloth: new Bucket(),
    // 移动档灯珠 4×2 段（8 面双四棱锥；手机上 1–3 px，白天看不出棱角；夜里靠发光）。R1b-6：4×3 → 4×2，给南太平洋设备腾三角预算。
    neon: new Bucket(toon.tier === 'mobile' ? { bulbSeg: [4, 2] } : {}),
    chase: new Bucket(),
    night: new Bucket(),
    sign: new Bucket({ uv: true }),
    pools: new Bucket({ uv: true }),
    shadows: new Bucket({ uv: true }),
  }
  // 铺装贴片默认砖缝纹样（aPat）；地图外 S202 沥青条带临时置 0。
  const pave = new Kit(buckets.pave)
  pave.pat = PATTERN_INDEX.brick
  // 移动档图集半分辨率（≤ 8 MB 贴图预算；招牌字在手机屏上仍清晰）
  const atlas = createParkAtlas(toon.tier === 'mobile' ? 0.5 : 1)
  // 夜间灯光图：同版式半分辨率，黑底只画灯泡 / 灯管（移动 0.25 → 0.7 MB，仍在 8 MB 内）
  const glow = createParkGlow(toon.tier === 'mobile' ? 0.25 : 0.5)
  // R1b-5b：招牌 / 灯笼字牌也同道具一起近镜头让镜（不糊脸）
  const signMat = withCamClear(lightboxSign(new THREE.MeshStandardMaterial({
    map: atlas, emissiveMap: glow, emissive: 0xffffff, emissiveIntensity: SIGN_DAY, roughness: 0.6, alphaTest: 0.5, side: THREE.DoubleSide,
  })))
  const build: ParkBuild = {
    root,
    solid: Object.fromEntries(SOLID_GROUPS.map(g => [g, new Kit(solidB[g])])) as Record<SolidGroup, Kit>,
    pave,
    cloth: new Kit(buckets.cloth),
    neon: new Kit(buckets.neon),
    // R1b-6a：移动档跑马灯并进霓虹桶（同一 neonMaterial，近圈每簇省 1 DC；失去追逐相位，夜景仍亮）
    chase: new Kit(toon.tier === 'mobile' ? buckets.neon : buckets.chase),
    night: new Kit(buckets.night),
    sign: new Kit(buckets.sign),
    glows: new GlowSet(),
    pools: new Kit(buckets.pools),
    shadows: new Kit(buckets.shadows),
    trees: { round: [], conifer: [], palm: [], willow: [], maple: [], bush: [] },
    clear: [],
    extra: [],
    lit: [],
    emissive: [{ mat: signMat, day: SIGN_DAY, night: SIGN_NIGHT }],
    animators: [],
    textures: [atlas, glow],
    atlas,
    signMat,
    toon,
    rng: seeded(20261129),
    addMesh(geo, mat, opts = {}) {
      if (!geo) return null
      const mesh = new THREE.Mesh(geo, mat)
      mesh.renderOrder = opts.order ?? 0
      if (opts.name) mesh.name = opts.name
      if (opts.cull === false) mesh.frustumCulled = false
      tagMesh(mesh, opts)
      ;(opts.parent ?? root).add(mesh)
      return mesh
    },
  }
  return { build, buckets }
}

/** 地面接地阴影贴片（kit 坐标下的水平椭圆）。 */
export function contactShadow(k: Kit, x: number, z: number, w: number, d: number, ry = 0, y = 0.11): void {
  k.plane(0xffffff, w, d, x, y, z, ry, -Math.PI / 2)
}

/**
 * 按法线主轴投影的平面 uv（铺装 / 草地贴程序纹理用）：水平面取 xz，立面取 zy / xy。
 * 不走 onBeforeCompile（宿主已全局接管该钩子），只补几何 uv。
 */
export function planarUv(geo: THREE.BufferGeometry | null, tile: number): void {
  if (!geo) return
  const P = geo.attributes.position
  const N = geo.attributes.normal
  const uv = new Float32Array(P.count * 2)
  for (let i = 0; i < P.count; i++) {
    const nx = N ? Math.abs(N.getX(i)) : 0
    const ny = N ? Math.abs(N.getY(i)) : 1
    const nz = N ? Math.abs(N.getZ(i)) : 0
    const top = ny >= nx && ny >= nz
    uv[i * 2] = (top || nz >= nx ? P.getX(i) : P.getZ(i)) / tile
    uv[i * 2 + 1] = (top ? P.getZ(i) : P.getY(i)) / tile
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
}

/** 线性灰度贴图（乘在顶点色上，NoColorSpace：灰值即乘数）。 */
export function detailTexture(size: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const tex = canvasTexture(size, size, draw)
  tex.colorSpace = THREE.NoColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  return tex
}

/** 光池径向柔边渐变。 */
function drawSoftPool(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
  const stops: ReadonlyArray<readonly [number, number]> = [
    [0, 255], [0.15, 206], [0.3, 130], [0.45, 70], [0.6, 31], [0.75, 11], [0.9, 2], [1, 0],
  ]
  for (const [t, v] of stops) g.addColorStop(t, `rgb(${v},${v},${v})`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
}

export interface FinalizeOptions {
  /**
   * R2b：实体 / 布料桶已由 core/park.ts 按簇路由（core/piece.ts 生成近 / 中 / 远三档），这里跳过；
   * 灯具 / 窗光 / 霓虹 / 跑马灯不再进倒影层（镜面只留天际线、地标代理与驳岸，夜景湖面灯影由光晕承担）。
   */
  readonly routed?: boolean
}

/** 生成所有桶的网格（树木实例化由 landscape 负责）。 */
export function finalize(internal: Internal, opts: FinalizeOptions = {}): void {
  const { build: b, buckets } = internal
  const routed = !!opts.routed
  // 实体：MldToon toon 槽（按几何是否带 aPat 取共享变体），每片区一桶一 DC 不变。
  if (!routed) {
    for (const g of SOLID_GROUPS) {
      const geo = buckets.solid[g].build()
      b.addMesh(geo, b.toon.slot('toon', geo), { name: `mld-solid-${g}`, cast: true, receive: true, reflect: true })
    }
  }

  // 铺装贴片（片区广场 / 赛道 / 池底 + 地图外园路条带）：按 aPat 逐部件砖缝 / 素面，深度偏移压在地面上（林丘坡道零 Z-fighting）。
  const paveGeo = buckets.pave.build()
  const pavePat = !!paveGeo?.hasAttribute('aPat')
  const paveMat = b.toon.make({ key: pavePat ? 'pave+pat' : 'pave', pattern: pavePat, polygonOffset: [-2, -4] })
  b.addMesh(paveGeo, paveMat, { name: 'mld-pave', receive: true })

  if (!routed) {
    const clothGeo = buckets.cloth.build()
    b.addMesh(clothGeo, b.toon.slot('cutout', clothGeo), { name: 'mld-cloth', cast: true, reflect: true })
  }

  // 夜灯自发光实体（有人画才建网格）：白天 0、入夜 0.9 × 顶点色。
  const nightGeo = buckets.night.build()
  if (nightGeo) {
    const nightMat = b.toon.slot('night', nightGeo)
    b.emissive.push({ mat: nightMat, day: 0, night: 0.9 })
    b.addMesh(nightGeo, nightMat, { name: 'mld-night', reflect: !routed })
  }

  const neon = neonMaterial({ speed: 0.22, chase: 0.1, day: 0.62, gain: 2.5 })
  const chase = neonMaterial({ speed: 0.5, chase: 0.7, day: 0.85, gain: 2.9 })
  b.lit.push(neon, chase)
  // 旧管线：灯笼 / 窗光 / 霓虹 / 跑马灯全部进倒影层（REFLECT_LAYER）；R2b 路由模式只留光晕进倒影。
  b.addMesh(buckets.neon.build(), neon, { name: 'mld-neon', reflect: !routed })
  b.addMesh(buckets.chase.build(), chase, { name: 'mld-chase', reflect: !routed })

  b.addMesh(buckets.sign.build(), b.signMat, { name: 'mld-signs' })

  const shadowTex = canvasTexture(64, 64, drawContactShadow)
  b.textures.push(shadowTex)
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x000000, alphaMap: shadowTex, transparent: true, opacity: 0.38, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  })
  b.addMesh(buckets.shadows.build(), shadowMat, { order: 1, name: 'mld-contact-shadows' })

  const poolTex = canvasTexture(64, 64, drawSoftPool)
  poolTex.colorSpace = THREE.NoColorSpace
  b.textures.push(poolTex)
  const pools = washMaterial(0, { gain: 0.5, map: poolTex })
  b.lit.push(pools)
  b.addMesh(buckets.pools.build(), pools, { order: 2, name: 'mld-pools' })

  const glowMat = glowMaterial()
  b.lit.push(glowMat)
  const pts = b.glows.build(glowMat)
  if (pts) {
    pts.name = 'mld-glows'
    tagMesh(pts, { reflect: true })
    b.root.add(pts)
  }
}
