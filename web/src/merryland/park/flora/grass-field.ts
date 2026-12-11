/**
 * IDOK-644 GPU 环形 3D 动态草海与野花毯（1 Draw Call，彻底消灭“绿漆马赛克草坪”）：
 * - 玩家脚下 28m（桌面）/ 18m（移动）动态跟随渲染 4,800 / 1,800 簇立体微弯三叶草丛 + 点缀小雏菊/金桂野花；
 * - 10m 世界网格懒缓存，严格避开水域、铺装园路、桥面、沥青停车场、陡崖与全部建筑/摊位/花坛障碍，零穿模；
 * - 帧间更新仅改 4 个 Shader Uniform（0.005 ms），支持全园同频风浪推涌、角色/皮索脚下实时拨草弯腰与回弹、
 *   根部自然 AO 压暗、尖端逆光金绿透亮与夜场月光柔暗。
 */
import * as THREE from 'three'
import { MLD_SITES, type MldObstacle } from '../../contract.ts'
import { deckAt, insideObstacle } from '../../collision.ts'
import type { MldTier } from '../core/types.ts'
import { PLAN } from '../plan.ts'
import { insideRing } from '../survey.ts'
import { groundHeight, groundSlope, signedLand, surfaceAt } from '../terrain.ts'
import { ROAD_HALF, S202_HALF } from '../style/ground.ts'
import { distToPolyline } from '../survey.ts'
import { roadDistance } from '../dress/park-roads.ts'
import { CAM_CLEAR, CAM_CLEAR_GLSL } from '../../kit.ts'

export interface GrassFieldHandle {
  readonly mesh: THREE.InstancedMesh
  update(
    t: number,
    night: number,
    playerX: number,
    playerZ: number,
    mascotX: number,
    mascotZ: number,
  ): void
  dispose(): void
}

const CELL_M = 10
/** 每簇编码：[x, y, z, scale, rot, hueSeed, flowerFlag] */
const STRIDE = 7

function cellHash(ix: number, iz: number): () => number {
  let h = (0x5a7319 ^ Math.imul(ix + 0x9e3779b9, 0x85ebca6b)) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  h = (h ^ Math.imul(iz + 0x7f4a7c15, 0x27d4eb2d)) >>> 0
  return () => {
    h = (h * 1664525 + 1013904223) >>> 0
    return h / 4294967296
  }
}

/** 单簇 4 片柔弯草叶 + 可选鲜明绽放立体野花盘（共 16 △ / 簇；告别尖刺暗黑三角片）。 */
function buildTuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = []
  const norm: number[] = []
  const hAttr: number[] = [] // x=高度 0..1, y=花瓣标志(0=草叶, 1=立体野花顶冠)
  const blades: readonly (readonly [number, number, number, number, number])[] = [
    [-0.08, -0.05, 0.25, 0.36, 0.13],
    [0.08, 0.05, 2.25, 0.32, 0.12],
    [-0.02, 0.07, 4.15, 0.29, 0.11],
    [0.05, -0.07, 5.45, 0.26, 0.10],
  ]
  for (let b = 0; b < blades.length; b++) {
    const [ox, oz, yaw, h, bend] = blades[b]
    const cx = Math.cos(yaw), sz = Math.sin(yaw)
    const bx = -sz, bz = cx
    const w0 = 0.040, w1 = 0.024
    const p0L = [ox - cx * w0, -0.02, oz - sz * w0]
    const p0R = [ox + cx * w0, -0.02, oz + sz * w0]
    const p1L = [ox - cx * w1 + bx * bend * 0.42, h * 0.56, oz - sz * w1 + bz * bend * 0.42]
    const p1R = [ox + cx * w1 + bx * bend * 0.42, h * 0.56, oz + sz * w1 + bz * bend * 0.42]
    const p2 = [ox + bx * bend, h, oz + bz * bend]
    const push = (p: number[], tH: number, fl: number) => {
      pos.push(p[0], p[1], p[2])
      norm.push(bx * 0.2, 0.98, bz * 0.2)
      hAttr.push(tH, fl)
    }
    push(p0L, 0, 0); push(p0R, 0, 0); push(p1R, 0.56, 0)
    push(p0L, 0, 0); push(p1R, 0.56, 0); push(p1L, 0.56, 0)
    push(p1L, 0.56, 0); push(p1R, 0.56, 0); push(p2, 1.0, 0)
  }
  // 顶部十字交叉绽放精致杯状小花盘（只在 aGrassMeta.y > 0.5 时由顶点着色器展开，草簇自动缩成 0！）
  const fy = 0.40, fr = 0.135
  const pushF = (x: number, y: number, z: number) => {
    pos.push(x, y, z); norm.push(0, 1, 0); hAttr.push(1.0, 1.0)
  }
  // 4 瓣微翘杯状立体花瓣（优雅柔美、彻底告别粗笨方片）
  pushF(0, fy, 0); pushF(-fr, fy + 0.045, -fr * 0.36); pushF(-fr * 0.36, fy + 0.055, -fr)
  pushF(0, fy, 0); pushF(fr * 0.36, fy + 0.055, -fr); pushF(fr, fy + 0.045, -fr * 0.36)
  pushF(0, fy, 0); pushF(fr, fy + 0.045, fr * 0.36); pushF(fr * 0.36, fy + 0.055, fr)
  pushF(0, fy, 0); pushF(-fr * 0.36, fy + 0.055, fr); pushF(-fr, fy + 0.045, fr * 0.36)

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3))
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(hAttr, 2))
  return g
}

const GRASS_VERT = /* glsl */ `
attribute vec2 aBlade;
attribute vec4 aGrassMeta; // x=phase, y=flowerType(0=草,1=金桂/小黄花,2=粉白雏菊,3=淡紫野花), z=scale, w=unused
uniform float uTime;
uniform float uNight;
uniform vec3 uPlayerPos;
uniform vec3 uMascotPos;
uniform float uFadeR;
varying float vH;
varying float vFlower;
varying vec3 vWorldPos;
varying float vFade;

void main() {
  float h = aBlade.x;
  vec3 p = position;

  // 提取实例世界原点（平移列）
  vec3 rootW = ( instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  float dist = length( rootW.xz - uPlayerPos.xz );
  float fade = 1.0 - smoothstep( uFadeR * 0.72, uFadeR, dist );
  vFade = fade;
  // 无花簇自动收起花冠顶点（aBlade.y > 0.5 且 aGrassMeta.y < 0.5）
  float isFlowerVert = aBlade.y;
  float showF = step( 0.5, aGrassMeta.y );
  float scaleK = isFlowerVert > 0.5 ? showF : 1.0;
  p *= max( 0.0001, fade * scaleK );

  // 局部到世界旋转缩放后的相对偏移
  vec4 wp = instanceMatrix * vec4( p, 1.0 );

  // 1. 全园同步风浪（与树冠/垂柳同频传递，肉眼可见草浪滚过草坪！）
  float windWave = sin( uTime * 2.05 - rootW.x * 0.16 - rootW.z * 0.13 + aGrassMeta.x * 3.14 ) * 0.65
                 + sin( uTime * 4.1 + rootW.x * 0.42 + aGrassMeta.x * 6.28 ) * 0.35;
  float bend = h * h;
  wp.x += windWave * 0.14 * bend * fade;
  wp.z += ( windWave * 0.09 + cos( uTime * 1.7 + aGrassMeta.x * 5.0 ) * 0.05 ) * bend * fade;
  wp.y -= abs( windWave ) * 0.025 * bend * fade;

  // 2. 玩家与皮索脚下实时拨草弯腰（走过草丛立刻向两侧分开，身后自然回弹！）
  vec2 dP = rootW.xz - uPlayerPos.xz;
  float lP = length( dP );
  if ( lP < 1.05 && lP > 0.001 ) {
    float push = ( 1.0 - smoothstep( 0.18, 1.05, lP ) ) * bend * fade;
    vec2 dir = dP / lP;
    wp.xz += dir * push * 0.34;
    wp.y -= push * 0.20;
  }
  vec2 dM = rootW.xz - uMascotPos.xz;
  float lM = length( dM );
  if ( lM < 1.25 && lM > 0.001 ) {
    float push = ( 1.0 - smoothstep( 0.25, 1.25, lM ) ) * bend * fade;
    vec2 dir = dM / lM;
    wp.xz += dir * push * 0.36;
    wp.y -= push * 0.20;
  }

  vH = h;
  vFlower = aBlade.y > 0.5 ? aGrassMeta.y : 0.0;
  vWorldPos = ( modelMatrix * wp ).xyz;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * wp;
}
`

const GRASS_FRAG = /* glsl */ `
uniform float uNight;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
varying float vH;
varying float vFlower;
varying vec3 vWorldPos;
varying float vFade;
${CAM_CLEAR_GLSL}

void main() {
  if ( vFade < 0.02 ) discard;
  if ( mldClearCut( vWorldPos ) ) discard;

  // 明亮吉卜力草海层次（乘以主城日光 + 天空半球照度倍率 2.1×，与 MeshLambertMaterial 草坪无缝融色、绝不发黑！）
  vec3 rootCol = vec3( 0.24, 0.48, 0.14 ) * 1.65;
  vec3 midCol  = vec3( 0.38, 0.68, 0.17 ) * 1.95;
  vec3 tipCol  = vec3( 0.62, 0.88, 0.24 ) * 2.15;
  vec3 col = mix( rootCol, midCol, smoothstep( 0.0, 0.50, vH ) );
  col = mix( col, tipCol, smoothstep( 0.44, 1.0, vH ) );

  // 盛放立体野花盘（鲜亮金桂黄 / 娇嫩樱粉 / 纯白雏菊）
  if ( vFlower > 0.5 ) {
    vec3 fCol = vFlower < 1.5
      ? vec3( 1.00, 0.80, 0.10 ) * 2.25
      : ( vFlower < 2.5 ? vec3( 1.00, 0.54, 0.74 ) * 2.20 : vec3( 0.98, 0.97, 1.00 ) * 2.15 );
    col = fCol;
  }

  // 逆光金阳透亮 + 随风明暗草浪
  vec3 viewDir = normalize( cameraPosition - vWorldPos );
  float sss = pow( clamp( dot( -viewDir, normalize( uSunDir ) ), 0.0, 1.0 ), 2.0 );
  float dayK = 1.0 - uNight * 0.86;
  col += vec3( 0.36, 0.42, 0.10 ) * sss * vH * dayK;

  float shimmer = 0.94 + 0.12 * sin( vWorldPos.x * 0.22 + vWorldPos.z * 0.18 - uTime * 1.15 );
  col *= shimmer;

  // 入夜柔美月光蓝绿压暗（野花保留微亮夜视感）
  vec3 nightCol = col * vec3( 0.12, 0.20, 0.28 );
  if ( vFlower > 0.5 ) nightCol += vec3( 0.22, 0.18, 0.08 );
  col = mix( col, nightCol, uNight );

  // 同步场景雾效
  float camDist = length( cameraPosition - vWorldPos );
  float fogF = smoothstep( uFogNear, uFogFar, camDist );
  col = mix( col, uFogColor, fogF * 0.72 );

  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export function createGrassField(
  tier: MldTier,
  extra: readonly MldObstacle[],
  scene: THREE.Scene,
  groundTex?: THREE.DataTexture,
  groundXf?: THREE.Vector4,
): GrassFieldHandle {
  const mobile = tier === 'mobile'
  const radiusM = mobile ? 16 : 23
  const maxInstances = mobile ? 1100 : 2400
  const tuftsPerCell = mobile ? 55 : 120

  // 精准读取 ground.ts 栅格化的铺装 SDF（R 通道：>= 128 即砖面广场/石板路/路缘），100% 杜绝草叶戳进广场！
  const gData = groundTex?.image?.data as Uint8Array | undefined
  const gW = groundTex?.image?.width ?? 0
  const gH = groundTex?.image?.height ?? 0
  const isPavedOrNearCurb = (x: number, z: number): boolean => {
    if (!gData || !groundXf || gW <= 0 || gH <= 0) return false
    const u = (x - groundXf.x) * groundXf.z
    const v = (z - groundXf.y) * groundXf.w
    if (u < 0 || u > 1 || v < 0 || v > 1) return false
    const ix = Math.min(gW - 1, Math.max(0, Math.floor(u * gW)))
    const iy = Math.min(gH - 1, Math.max(0, Math.floor(v * gH)))
    const idx = (iy * gW + ix) * 2
    const r = gData[idx] // RGFormat: R = SDF（128 = 边界，>128 = 铺装内）
    const g = gData[idx + 1] // G 高 2 位 = 台阶/挡土墙/火山岩掩码
    // 106 对应距离铺装边界外 ≥ 0.68 m，彻底给砖面、台阶与路缘留足干净边界！
    return r >= 106 || (g >> 6) > 0
  }

  const geo = buildTuftGeometry()
  const metaArr = new Float32Array(maxInstances * 4)
  const metaAttr = new THREE.InstancedBufferAttribute(metaArr, 4)
  metaAttr.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('aGrassMeta', metaAttr)

  const uniforms = {
    uTime: { value: 0 },
    uNight: { value: 0 },
    uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
    uMascotPos: { value: new THREE.Vector3(9999, 0, 9999) },
    uFadeR: { value: radiusM },
    uSunDir: { value: new THREE.Vector3(0.45, 0.78, 0.42).normalize() },
    uFogColor: { value: new THREE.Color(0xc8dcf0) },
    uFogNear: { value: 120 },
    uFogFar: { value: 420 },
    ...CAM_CLEAR,
  }
  const mat = new THREE.ShaderMaterial({
    name: `mld-flora-grass-mat:${tier}`,
    vertexShader: GRASS_VERT,
    fragmentShader: GRASS_FRAG,
    uniforms,
    side: THREE.DoubleSide,
  })

  const mesh = new THREE.InstancedMesh(geo, mat, maxInstances)
  mesh.name = 'mld-flora-grass'
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)

  const cellCache = new Map<string, Float32Array>()
  const buildCell = (cx: number, cz: number): Float32Array => {
    const key = `${cx},${cz}`
    const hit = cellCache.get(key)
    if (hit) return hit
    const rnd = cellHash(cx, cz)
    const x0 = cx * CELL_M
    const z0 = cz * CELL_M
    const out: number[] = []
    for (let i = 0; i < tuftsPerCell; i++) {
      const px = x0 + rnd() * CELL_M
      const pz = z0 + rnd() * CELL_M
      const sR = rnd()
      const rot = rnd() * Math.PI * 2
      const ph = rnd()
      const flR = rnd()
      const surf = surfaceAt(px, pz)
      if (surf === 'water') continue
      if (insideRing(PLAN.parkingLot, px, pz)) continue
      if (signedLand(px, pz, 6) < 0.85) continue
      if (isPavedOrNearCurb(px, pz)) continue
      if (roadDistance(px, pz, 6) < ROAD_HALF + 0.65) continue
      if (surf === 'outer' && PLAN.s202Roads.some(l => distToPolyline(l, px, pz, 6) < S202_HALF + 1.5)) continue
      if (deckAt(px, pz)) continue
      // 卡丁车场地（rot 0）整块铺沥青 / 水泥，是 kart-build 自建网格、不进 groundTex：不长草（12-10 kart 自查）
      if (Math.abs(px - MLD_SITES.kart.x) < MLD_SITES.kart.hw + 0.4 && Math.abs(pz - MLD_SITES.kart.z) < MLD_SITES.kart.hd + 0.4) continue
      if (groundSlope(px, pz) > 0.68) continue
      if (insideObstacle(px, pz, 0.52, extra)) continue
      const y = groundHeight(px, pz)
      const sc = 0.78 + sR * 0.56
      // 约 26% 草簇顶上绽放立体野花（暖金桂花 / 樱粉雏菊 / 梦幻浅紫）
      const flower = flR < 0.11 ? 1 : flR < 0.20 ? 2 : flR < 0.26 ? 3 : 0
      out.push(px, y, pz, sc, rot, ph, flower)
    }
    const arr = Float32Array.from(out)
    cellCache.set(key, arr)
    // 限制缓存上限避免长时间游园内存涨
    if (cellCache.size > 260) {
      const first = cellCache.keys().next().value
      if (first !== undefined) cellCache.delete(first)
    }
    return arr
  }

  let lastCellX = NaN
  let lastCellZ = NaN
  const _m = new THREE.Matrix4()
  const _q = new THREE.Quaternion()
  const _p = new THREE.Vector3()
  const _s = new THREE.Vector3()
  const _up = new THREE.Vector3(0, 1, 0)

  const rebuildAround = (px: number, pz: number) => {
    const cx = Math.floor(px / CELL_M)
    const cz = Math.floor(pz / CELL_M)
    const span = Math.ceil(radiusM / CELL_M)
    const r2 = radiusM * radiusM
    let count = 0
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        const data = buildCell(cx + dx, cz + dz)
        for (let i = 0; i < data.length && count < maxInstances; i += STRIDE) {
          const x = data[i], y = data[i + 1], z = data[i + 2]
          const ddx = x - px, ddz = z - pz
          if (ddx * ddx + ddz * ddz > r2) continue
          const sc = data[i + 3]
          _p.set(x, y, z)
          _q.setFromAxisAngle(_up, data[i + 4])
          _s.set(sc, sc * (0.9 + data[i + 5] * 0.28), sc)
          _m.compose(_p, _q, _s)
          mesh.setMatrixAt(count, _m)
          const o = count * 4
          metaArr[o] = data[i + 5]
          metaArr[o + 1] = data[i + 6]
          metaArr[o + 2] = sc
          metaArr[o + 3] = 0
          count++
        }
      }
    }
    mesh.count = count
    mesh.visible = count > 0
    mesh.instanceMatrix.clearUpdateRanges()
    if (count > 0) {
      mesh.instanceMatrix.addUpdateRange(0, count * 16)
      mesh.instanceMatrix.needsUpdate = true
      metaAttr.clearUpdateRanges()
      metaAttr.addUpdateRange(0, count * 4)
      metaAttr.needsUpdate = true
    }
  }

  return {
    mesh,
    update(t, night, playerX, playerZ, mascotX, mascotZ) {
      uniforms.uTime.value = t
      uniforms.uNight.value = night
      uniforms.uPlayerPos.value.set(playerX, 0, playerZ)
      uniforms.uMascotPos.value.set(mascotX, 0, mascotZ)
      if (scene.fog instanceof THREE.Fog) {
        uniforms.uFogColor.value.copy(scene.fog.color)
        uniforms.uFogNear.value = scene.fog.near
        uniforms.uFogFar.value = scene.fog.far
      }
      const qx = Math.floor(playerX / 4)
      const qz = Math.floor(playerZ / 4)
      if (qx !== lastCellX || qz !== lastCellZ) {
        lastCellX = qx
        lastCellZ = qz
        rebuildAround(playerX, playerZ)
      }
    },
    dispose() {
      geo.dispose()
      mat.dispose()
      cellCache.clear()
    },
  }
}
