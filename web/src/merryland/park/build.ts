/**
 * 园区构建上下文：按材质分桶合批（静态实体按片区分桶，便于视锥剔除），霓虹 / 光晕 / 光池 / 倒影 / 接地阴影各一桶，
 * 树木走 InstancedMesh。各片区构建函数只往桶里画，最后 finalize() 一次性生成网格。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../contract.ts'
import { Bucket, GlowSet, Kit, glowMaterial, neonMaterial, solidMaterial, washMaterial, type LitMaterial } from '../kit.ts'
import { drawContactShadow } from '../bus.ts'
import { canvasTexture } from '../kit.ts'
import { createParkAtlas } from './atlas.ts'

export type SolidGroup = 'gate' | 'lake' | 'dream' | 'china' | 'pirate' | 'west' | 'pacific' | 'common'
const SOLID_GROUPS: readonly SolidGroup[] = ['gate', 'lake', 'dream', 'china', 'pirate', 'west', 'pacific', 'common']

export interface TreeSpot {
  x: number
  z: number
  s: number
  rot: number
  tint: number
  /** 种植面高度（花坛土面等），缺省按地形。 */
  y?: number
}

export type TreeKind = 'round' | 'palm' | 'conifer' | 'bush' | 'flower'

export interface NightEmissive {
  mat: THREE.MeshStandardMaterial
  day: number
  night: number
}

export type Animator = (t: number, dt: number, night: number) => void

export interface ParkBuild {
  readonly root: THREE.Group
  readonly solid: Record<SolidGroup, Kit>
  /** 铺装叠层（polygonOffset，压在地面上）。 */
  readonly pave: Kit
  /** 双面布料：旗、帆、横幅、遮阳篷。 */
  readonly cloth: Kit
  /** 常亮 / 微呼吸灯具（路灯、窗、檐灯、灯笼）。 */
  readonly neon: Kit
  /** 跑马彩灯（彩虹拱、霓虹描边）。 */
  readonly chase: Kit
  /** 图集招牌（uv）。 */
  readonly sign: Kit
  readonly glows: GlowSet
  readonly pools: Kit
  readonly streaks: Kit
  readonly shadows: Kit
  readonly trees: Record<TreeKind, TreeSpot[]>
  /** 附加碰撞（树干等）。 */
  readonly extra: MldObstacle[]
  readonly lit: LitMaterial[]
  readonly emissive: NightEmissive[]
  readonly animators: Animator[]
  readonly textures: THREE.Texture[]
  readonly atlas: THREE.CanvasTexture
  readonly signMat: THREE.MeshStandardMaterial
  readonly rng: () => number
  addMesh(geo: THREE.BufferGeometry | null, mat: THREE.Material | THREE.Material[], opts?: { order?: number; parent?: THREE.Object3D; name?: string; cull?: boolean }): THREE.Mesh | null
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

interface Internal {
  build: ParkBuild
  buckets: {
    solid: Record<SolidGroup, Bucket>
    pave: Bucket
    cloth: Bucket
    neon: Bucket
    chase: Bucket
    sign: Bucket
    pools: Bucket
    streaks: Bucket
    shadows: Bucket
  }
}

export function createBuild(root: THREE.Group): Internal {
  const solidB = Object.fromEntries(SOLID_GROUPS.map(g => [g, new Bucket()])) as Record<SolidGroup, Bucket>
  const buckets = {
    solid: solidB,
    pave: new Bucket(),
    cloth: new Bucket(),
    neon: new Bucket(),
    chase: new Bucket(),
    sign: new Bucket({ uv: true }),
    pools: new Bucket({ uv: true }),
    streaks: new Bucket({ uv: true }),
    shadows: new Bucket({ uv: true }),
  }
  const atlas = createParkAtlas()
  const signMat = new THREE.MeshStandardMaterial({ map: atlas, emissiveMap: atlas, emissive: 0xffffff, emissiveIntensity: 0.12, roughness: 0.6 })
  const build: ParkBuild = {
    root,
    solid: Object.fromEntries(SOLID_GROUPS.map(g => [g, new Kit(solidB[g])])) as Record<SolidGroup, Kit>,
    pave: new Kit(buckets.pave),
    cloth: new Kit(buckets.cloth),
    neon: new Kit(buckets.neon),
    chase: new Kit(buckets.chase),
    sign: new Kit(buckets.sign),
    glows: new GlowSet(),
    pools: new Kit(buckets.pools),
    streaks: new Kit(buckets.streaks),
    shadows: new Kit(buckets.shadows),
    trees: { round: [], palm: [], conifer: [], bush: [], flower: [] },
    extra: [],
    lit: [],
    // 夜间灯箱亮度 1.05 → 0.8：迎宾横幅 / 正门匾在洗墙光叠加下不再过曝发白。
    emissive: [{ mat: signMat, day: 0.12, night: 0.8 }],
    animators: [],
    textures: [atlas],
    atlas,
    signMat,
    rng: seeded(20261128),
    addMesh(geo, mat, opts = {}) {
      if (!geo) return null
      const mesh = new THREE.Mesh(geo, mat)
      mesh.renderOrder = opts.order ?? 0
      if (opts.name) mesh.name = opts.name
      if (opts.cull === false) mesh.frustumCulled = false
      ;(opts.parent ?? root).add(mesh)
      return mesh
    },
  }
  return { build, buckets }
}

/** 地面接地阴影贴片（kit 坐标下的水平椭圆）。 */
export function contactShadow(k: Kit, x: number, z: number, w: number, d: number, ry = 0, y = 0.05): void {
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

/** 错缝砖铺：32×16 px 一块（贴图 2 m 一周期 → 0.5 m × 0.25 m 砖），砖面轻微明暗、浅灰勾缝，四边无缝。 */
function drawPaving(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = 'rgb(206,206,206)'
  ctx.fillRect(0, 0, w, h)
  const rnd = seeded(7041)
  const bw = 32
  const bh = 16
  for (let r = 0; r * bh < h; r++) {
    const y = r * bh
    const off = (r % 2) * (bw / 2)
    for (let c = 0; c * bw < w; c++) {
      const v = 236 + Math.floor(rnd() * 19)
      ctx.fillStyle = `rgb(${v},${v},${v})`
      const x = c * bw + off
      ctx.fillRect(x + 1, y + 1, bw - 2, bh - 2)
      if (x + bw > w) ctx.fillRect(x - w + 1, y + 1, bw - 2, bh - 2)
    }
  }
}

/** 光池径向柔边渐变（中心实、外缘长尾羽化到 0，不再是硬边黄圆片）。 */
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

/** 生成所有桶的网格（树木实例化由 landscape 负责）。 */
export function finalize(internal: Internal): void {
  const { build: b, buckets } = internal
  const solidMat = solidMaterial({ roughness: 0.84 })
  for (const g of SOLID_GROUPS) b.addMesh(buckets.solid[g].build(), solidMat, { name: `mld-solid-${g}` })

  const paveTex = detailTexture(128, drawPaving)
  b.textures.push(paveTex)
  const paveMat = solidMaterial({ roughness: 0.92 })
  paveMat.map = paveTex
  paveMat.polygonOffset = true
  paveMat.polygonOffsetFactor = -1
  paveMat.polygonOffsetUnits = -2
  const paveGeo = buckets.pave.build()
  planarUv(paveGeo, 2)
  b.addMesh(paveGeo, paveMat, { name: 'mld-pave' })

  const clothMat = solidMaterial({ roughness: 0.9, side: THREE.DoubleSide })
  b.addMesh(buckets.cloth.build(), clothMat, { name: 'mld-cloth' })

  const neon = neonMaterial({ speed: 0.22, chase: 0.1, day: 0.62, gain: 2.5 })
  const chase = neonMaterial({ speed: 0.5, chase: 0.7, day: 0.85, gain: 2.9 })
  b.lit.push(neon, chase)
  b.addMesh(buckets.neon.build(), neon, { name: 'mld-neon' })
  b.addMesh(buckets.chase.build(), chase, { name: 'mld-chase' })

  b.addMesh(buckets.sign.build(), b.signMat, { name: 'mld-signs' })

  const shadowTex = canvasTexture(64, 64, drawContactShadow)
  b.textures.push(shadowTex)
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x000000, alphaMap: shadowTex, transparent: true, opacity: 0.42, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  })
  b.addMesh(buckets.shadows.build(), shadowMat, { order: 1, name: 'mld-contact-shadows' })

  const poolTex = canvasTexture(64, 64, drawSoftPool)
  poolTex.colorSpace = THREE.NoColorSpace
  b.textures.push(poolTex)
  const pools = washMaterial(0, { gain: 0.5, map: poolTex })
  const streaks = washMaterial(1, { gain: 0.85 })
  b.lit.push(pools, streaks)
  b.addMesh(buckets.pools.build(), pools, { order: 2, name: 'mld-pools' })
  b.addMesh(buckets.streaks.build(), streaks, { order: 2, name: 'mld-streaks' })

  const glowMat = glowMaterial()
  b.lit.push(glowMat)
  const pts = b.glows.build(glowMat)
  if (pts) {
    pts.name = 'mld-glows'
    b.root.add(pts)
  }
}
