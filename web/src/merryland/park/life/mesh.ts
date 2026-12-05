/**
 * 生命层网格（L1 · THREE）：实例化游客 / 中圈色块 / 接地圆影 / 吉祥物几何，全部共用一份 MldToon 变体 `crowd`。
 *
 * - 部位码（顶点属性 aLimb.w = 色码 + 10 × 肢码）：色码 1 上衣 / 2 裤 / 3 肤 / 4 帽 由逐实例属性染色，0 = 顶点固定色；
 *   肢码 1/2 = 右 / 左腿，3/4 = 右 / 左臂，绕 aLimb.xyz 关节点在顶点着色器里摆动（法线同转）。
 * - 逐实例：aShirt = 上衣 rgb（线性）+ 肤色档；aPants = 裤 rgb + 帽色档（< 0 无帽：帽顶点塌到头心）；aGait = 步相 / 摆幅（< 0 = 坐姿，腿在膝处折）/ 左臂前抬 / 左臂侧抬。
 * - 不用模板几何（kit 的 releaseTemplates 前后都能建），自有 THREE 几何合并后即释放。
 * - 局部系：脚底 y = 0、面朝 +z、右手在 −x。
 *
 * 三角形：游客 140 · 中圈色块 28 · 圆影 2 · 吉祥物 ≈ 610。
 */
import * as THREE from 'three'
import { canvasTexture } from '../../kit.ts'
import type { ToonSet } from '../style/toon.ts'
import { LIMB_ARM_L, LIMB_ARM_R, LIMB_LEG_L, LIMB_LEG_R, LIMB_NONE, TINT_FIXED, TINT_HAIR, TINT_HAT, TINT_PANTS, TINT_SHIRT, TINT_SKIN } from './guest-codes.ts'

// ── 部位码（定义在无依赖的 guest-codes.ts） ─────────────────────────────

export { LIMB_ARM_L, LIMB_ARM_R, LIMB_LEG_L, LIMB_LEG_R, LIMB_NONE, TINT_FIXED, TINT_HAIR, TINT_HAT, TINT_PANTS, TINT_SHIRT, TINT_SKIN }

/** 肤色档（sRGB）：与桂林 OL 捏脸 skinTones 同一套（lib/avatar.ts），着色器常量。 */
export const SKIN_TONES: readonly number[] = [0xf3d7bf, 0xe9c3a1, 0xdcb08a, 0xc99772, 0xa97b58]
/** 发色档（sRGB）：0–3 = 桂林 OL hairColors，4–6 = 主城老人花白发（traffic/crowd.ts AGE_PROFILES.elder）。 */
export const HAIR_TONES: readonly number[] = [0x1b1a1a, 0x2e2219, 0x4a3022, 0x5a4b44, 0x8d8a84, 0xb3afa7, 0xd3d0c8]
/** aShirt.w = 肤色档 + TONE_STRIDE × 发色档。 */
export const TONE_STRIDE = 8
/** 帽色档（sRGB）：草帽白 / 明黄 / 正红 / 宝蓝 / 草编。 */
export const HAT_TONES: readonly number[] = [0xf4f1ea, 0xf2d04a, 0xe8443a, 0x2f6fc0, 0xd8c08a]

const SHOE = 0x34343a

/** 游客几何尺寸（成人基准，按主城路人的写实身形收窄；实例缩放 0.88–1.04，儿童 ≈ 0.62）。 */
export const GUEST = {
  hipY: 0.86,
  shoulderY: 1.42,
  headY: 1.6,
  headR: 0.125,
  hatY: 1.68,
  /** 帽顶（基准高）。 */
  topY: 1.8,
} as const

// ── 几何合并 ────────────────────────────────────────────────────────────

type FaceFn = (cx: number, cy: number, cz: number) => readonly [tint: number, hex: number]

interface Prim {
  readonly geo: THREE.BufferGeometry
  readonly m: THREE.Matrix4
  readonly pivot: readonly [number, number, number]
  readonly limb: number
  readonly face: FaceFn
}

const solid = (tint: number, hex = 0xffffff): FaceFn => () => [tint, hex]

function mat(x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'))
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz))
}

/** 竖向两段的盒子：中环移到离底 split 处（上下两段逐面分色）。 */
function splitBox(w: number, h: number, d: number, split: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, 1, 2, 1)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) if (Math.abs(p.getY(i)) < 1e-6) p.setY(i, -h / 2 + split)
  return g
}

function merge(prims: readonly Prim[]): THREE.BufferGeometry {
  const flat: THREE.BufferGeometry[] = []
  let n = 0
  for (const p of prims) {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo
    if (!g.attributes.normal) g.computeVertexNormals()
    flat.push(g)
    n += g.attributes.position.count
  }
  const pos = new Float32Array(n * 3)
  const nor = new Float32Array(n * 3)
  const col = new Float32Array(n * 3)
  const limb = new Float32Array(n * 4)
  const v = new THREE.Vector3()
  const nn = new THREE.Vector3()
  const nm = new THREE.Matrix3()
  const c = new THREE.Color()
  let o = 0
  prims.forEach((p, pi) => {
    const g = flat[pi]
    const P = g.attributes.position
    const N = g.attributes.normal
    nm.getNormalMatrix(p.m)
    for (let i = 0; i + 2 < P.count; i += 3) {
      let cx = 0
      let cy = 0
      let cz = 0
      for (let k = 0; k < 3; k++) {
        const j = (o + k) * 3
        v.fromBufferAttribute(P, i + k).applyMatrix4(p.m)
        nn.fromBufferAttribute(N, i + k).applyMatrix3(nm).normalize()
        pos[j] = v.x
        pos[j + 1] = v.y
        pos[j + 2] = v.z
        nor[j] = nn.x
        nor[j + 1] = nn.y
        nor[j + 2] = nn.z
        cx += v.x / 3
        cy += v.y / 3
        cz += v.z / 3
      }
      const [tint, hex] = p.face(cx, cy, cz)
      c.setHex(hex)
      for (let k = 0; k < 3; k++) {
        const j = (o + k) * 3
        col[j] = c.r
        col[j + 1] = c.g
        col[j + 2] = c.b
        const q = (o + k) * 4
        limb[q] = p.pivot[0]
        limb[q + 1] = p.pivot[1]
        limb[q + 2] = p.pivot[2]
        limb[q + 3] = tint + 10 * p.limb
      }
      o += 3
    }
    if (g !== p.geo) g.dispose()
    p.geo.dispose()
  })
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  out.setAttribute('color', new THREE.BufferAttribute(col, 3))
  out.setAttribute('aLimb', new THREE.BufferAttribute(limb, 4))
  out.computeBoundingSphere()
  return out
}

// ── 游客（140 △；主城路人比例：窄肩、细四肢、小头） ───────────────────────────────────────────────────────

export function guestGeometry(): THREE.BufferGeometry {
  const prims: Prim[] = []
  const legFace: FaceFn = (_x, y) => (y < 0.09 ? [TINT_FIXED, SHOE] : [TINT_PANTS, 0xffffff])
  for (const side of [-1, 1] as const) {
    // 腿 + 鞋（离底 0.09 m 分段）：髋关节摆动
    prims.push({
      geo: splitBox(0.13, 0.88, 0.16, 0.09),
      m: mat(side * 0.09, 0.44, 0),
      pivot: [side * 0.09, GUEST.hipY, 0],
      limb: side < 0 ? LIMB_LEG_R : LIMB_LEG_L,
      face: legFace,
    })
    // 臂（上 0.2 m 袖子 = 上衣色，余下肤色）：肩关节摆动
    prims.push({
      geo: splitBox(0.085, 0.6, 0.1, 0.4),
      m: mat(side * 0.225, 1.13, 0),
      pivot: [side * 0.225, GUEST.shoulderY, 0],
      limb: side < 0 ? LIMB_ARM_R : LIMB_ARM_L,
      face: (_x, y) => (y > 1.23 ? [TINT_SHIRT, 0xffffff] : [TINT_SKIN, 0xffffff]),
    })
  }
  // 躯干
  prims.push({ geo: new THREE.BoxGeometry(0.36, 0.6, 0.2), m: mat(0, 1.16, 0), pivot: [0, 0, 0], limb: LIMB_NONE, face: solid(TINT_SHIRT) })
  // 头（6×4 球，顶盖与后脑逐面为发色）
  prims.push({
    geo: new THREE.SphereGeometry(GUEST.headR, 6, 4),
    m: mat(0, GUEST.headY, 0, 1, 1.06, 1),
    pivot: [0, GUEST.headY, 0],
    limb: LIMB_NONE,
    face: (_x, y, z) => {
      const dy = y - GUEST.headY
      return dy > 0.065 || (z < -0.03 && dy > -0.05) ? [TINT_HAIR, 0xffffff] : [TINT_SKIN, 0xffffff]
    },
  })
  // 遮阳帽（6 棱锥，帽檐外伸 0.1 m；无帽实例塌到头心）
  prims.push({
    geo: new THREE.ConeGeometry(0.2, 0.12, 6, 1).translate(0, 0.06, 0),
    m: mat(0, GUEST.hatY, 0, 1, 1, 1, 0, Math.PI / 6),
    pivot: [0, GUEST.headY, 0],
    limb: LIMB_NONE,
    face: solid(TINT_HAT),
  })
  return merge(prims)
}

// ── 中圈色块（28 △）：裤 / 上衣两段身 + 八面体头 ─────────────────────────

export function figureGeometry(): THREE.BufferGeometry {
  return merge([
    {
      geo: splitBox(0.38, 1.46, 0.21, GUEST.hipY),
      m: mat(0, 0.73, 0),
      pivot: [0, 0, 0],
      limb: LIMB_NONE,
      face: (_x, y) => (y < GUEST.hipY ? [TINT_PANTS, 0xffffff] : [TINT_SHIRT, 0xffffff]),
    },
    { geo: new THREE.OctahedronGeometry(0.145, 0), m: mat(0, GUEST.headY, 0, 1, 1.1, 1), pivot: [0, 0, 0], limb: LIMB_NONE, face: (_x, y) => (y > GUEST.headY + 0.02 ? [TINT_HAIR, 0xffffff] : [TINT_SKIN, 0xffffff]) },
  ])
}

// ── 吉祥物（皮索款：浅蓝圆头、藏青球衣胸标、白手套白鞋、藏青棒球帽；≈ 610 △） ──

const M_BLUE = 0x74bdeb
const M_BLUE_D = 0x5aa6dc
const M_NAVY = 0x1f3f9a
const M_WHITE = 0xf4f4f0
const M_MUZZLE = 0xd8eefa

export const MASCOT = { hipY: 0.56, shoulderY: 1.03, height: 2.15 } as const

export function mascotGeometry(): THREE.BufferGeometry {
  const prims: Prim[] = []
  const fixed = (hex: number) => solid(TINT_FIXED, hex)
  const still = (geo: THREE.BufferGeometry, m: THREE.Matrix4, hex: number): Prim => ({ geo, m, pivot: [0, 0, 0], limb: LIMB_NONE, face: fixed(hex) })
  for (const side of [-1, 1] as const) {
    const leg = side < 0 ? LIMB_LEG_R : LIMB_LEG_L
    const arm = side < 0 ? LIMB_ARM_R : LIMB_ARM_L
    const hip: [number, number, number] = [side * 0.14, MASCOT.hipY, 0]
    const sh: [number, number, number] = [side * 0.43, MASCOT.shoulderY, 0]
    prims.push({ geo: new THREE.SphereGeometry(1, 6, 3), m: mat(side * 0.14, 0.08, 0.05, 0.13, 0.08, 0.19), pivot: hip, limb: leg, face: fixed(M_WHITE) })
    prims.push({ geo: new THREE.BoxGeometry(0.17, 0.44, 0.17), m: mat(side * 0.14, 0.34, 0), pivot: hip, limb: leg, face: fixed(M_BLUE) })
    // 臂：上 0.12 m 藏青短袖
    prims.push({
      geo: splitBox(0.12, 0.42, 0.12, 0.3),
      m: mat(side * 0.43, 0.84, 0),
      pivot: sh,
      limb: arm,
      face: (_x, y) => [TINT_FIXED, y > 0.93 ? M_NAVY : M_BLUE],
    })
    prims.push({ geo: new THREE.SphereGeometry(0.1, 6, 3), m: mat(side * 0.43, 0.6, 0), pivot: sh, limb: arm, face: fixed(M_WHITE) })
    // 眼 / 瞳 / 耳
    prims.push(still(new THREE.SphereGeometry(1, 6, 3), mat(side * 0.15, 1.66, 0.42, 0.075, 0.095, 0.05), M_WHITE))
    prims.push(still(new THREE.SphereGeometry(0.035, 6, 3), mat(side * 0.14, 1.65, 0.465), 0x1a1a24))
    prims.push(still(new THREE.SphereGeometry(1, 6, 3), mat(side * 0.45, 1.68, 0, 0.07, 0.13, 0.11), M_BLUE_D))
  }
  // 球衣（8 棱台，正面为平面）+ 胸标（白底红心）
  prims.push(still(new THREE.CylinderGeometry(0.34, 0.41, 0.66, 8).translate(0, 0.33, 0), mat(0, 0.5, 0, 1, 1, 1, 0, Math.PI / 8), M_NAVY))
  prims.push(still(new THREE.CircleGeometry(0.11, 8), mat(0, 0.86, 0.36, 1, 1, 1, -0.106), M_WHITE))
  prims.push(still(new THREE.CircleGeometry(0.06, 6), mat(0, 0.86, 0.365, 1, 1, 1, -0.106), 0xd8343a))
  // 大圆头 + 口鼻 + 嘴
  prims.push(still(new THREE.SphereGeometry(0.47, 10, 6), mat(0, 1.6, 0), M_BLUE))
  prims.push(still(new THREE.SphereGeometry(1, 8, 4), mat(0, 1.47, 0.36, 0.22, 0.15, 0.17), M_MUZZLE))
  prims.push(still(new THREE.SphereGeometry(0.055, 6, 3), mat(0, 1.54, 0.52), 0x1c2a5a))
  prims.push(still(new THREE.BoxGeometry(0.12, 0.025, 0.03), mat(0, 1.4, 0.505), 0xc8323a))
  // 棒球帽：半球冠 + 前檐
  prims.push(still(new THREE.SphereGeometry(0.49, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2), mat(0, 1.76, -0.02, 1, 0.8, 1), M_NAVY))
  prims.push(still(new THREE.BoxGeometry(0.44, 0.03, 0.26), mat(0, 1.775, 0.5, 1, 1, 1, -0.12), M_NAVY))
  return merge(prims)
}

// ── 逐实例属性 ──────────────────────────────────────────────────────────

export interface GuestAttrs {
  readonly shirt: THREE.InstancedBufferAttribute
  readonly pants: THREE.InstancedBufferAttribute
  readonly gait: THREE.InstancedBufferAttribute
}

export function addGuestAttributes(geo: THREE.BufferGeometry, count: number): GuestAttrs {
  const mk = (name: string) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count) * 4), 4)
    a.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute(name, a)
    return a
  }
  return { shirt: mk('aShirt'), pants: mk('aPants'), gait: mk('aGait') }
}

// ── 材质（toon 'crowd' 变体 + 部位染色 / 四肢摆动 / 夜间提亮） ─────────────

function inject(src: string, anchor: string, after: string): string {
  if (!src.includes(anchor)) {
    console.warn(`[mld-crowd] 着色器锚点缺失：${anchor}`)
    return src
  }
  return src.replace(anchor, () => `${anchor}${after}`)
}

function glslLinear(hex: number): string {
  const c = new THREE.Color(hex)
  return `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`
}

function paletteFn(name: string, tones: readonly number[]): string {
  const body = tones.map((t, i) => (i < tones.length - 1 ? `  if ( i == ${i} ) return ${glslLinear(t)};` : `  return ${glslLinear(t)};`))
  return `vec3 ${name}( int i ) {\n${body.join('\n')}\n}`
}

const VERT_PARS = /* glsl */ `
attribute vec4 aLimb;
attribute vec4 aShirt;
attribute vec4 aPants;
attribute vec4 aGait;
${paletteFn('mldSkinTone', SKIN_TONES)}
${paletteFn('mldHatTone', HAT_TONES)}
${paletteFn('mldHairTone', HAIR_TONES)}
mat3 mldRotX( float a ) { float c = cos( a ); float s = sin( a ); return mat3( 1.0, 0.0, 0.0, 0.0, c, s, 0.0, - s, c ); }
mat3 mldRotZ( float a ) { float c = cos( a ); float s = sin( a ); return mat3( c, s, 0.0, - s, c, 0.0, 0.0, 0.0, 1.0 ); }
mat3 mldLimbRot( int limb ) {
  float sw = max( aGait.y, 0.0 ) * sin( aGait.x );
  if ( limb == 1 ) return mldRotX( sw );
  if ( limb == 2 ) return mldRotX( - sw );
  if ( limb == 3 ) return mldRotX( - 0.8 * sw );
  if ( limb == 4 ) return mldRotZ( aGait.w ) * mldRotX( 0.8 * sw + aGait.z );
  return mat3( 1.0 );
}
`

const VERT_TINT = /* glsl */ `
{
  int mldCode = int( aLimb.w + 0.5 );
  int mldTint = mldCode - ( mldCode / 10 ) * 10;
  if ( mldTint == 1 ) vColor.rgb *= aShirt.rgb;
  else if ( mldTint == 2 ) vColor.rgb *= aPants.rgb;
  else if ( mldTint == 3 || mldTint == 5 ) {
    int mldTone = int( max( aShirt.w, 0.0 ) + 0.5 );
    int mldHair = mldTone / ${TONE_STRIDE};
    vColor.rgb *= mldTint == 3 ? mldSkinTone( mldTone - mldHair * ${TONE_STRIDE} ) : mldHairTone( mldHair );
  }
  else if ( mldTint == 4 ) vColor.rgb *= mldHatTone( int( max( aPants.w, 0.0 ) + 0.5 ) );
}
`

// 坐姿（aGait.y < 0，life/seated.ts）：腿在膝处折——大腿（髋下 0.5 × 髋高以内）绕髋转向前平伸，小腿保持竖直、整体前移到膝下。
const VERT_NORMAL = /* glsl */ `
int mldPart = int( aLimb.w + 0.5 );
int mldLimbI = mldPart / 10;
bool mldSitLeg = aGait.y < - 0.5 && ( mldLimbI == 1 || mldLimbI == 2 );
float mldKnee = aLimb.y * 0.5;
bool mldThigh = mldSitLeg && aLimb.y - position.y <= mldKnee;
mat3 mldLimbR = mldSitLeg ? ( mldThigh ? mat3( 1.0, 0.0, 0.0, 0.0, 0.0, - 1.0, 0.0, 1.0, 0.0 ) : mat3( 1.0 ) ) : mldLimbRot( mldLimbI );
objectNormal = mldLimbR * objectNormal;
`

const VERT_POS = /* glsl */ `
transformed = aLimb.xyz + mldLimbR * ( transformed - aLimb.xyz );
if ( mldSitLeg && ! mldThigh ) transformed += vec3( 0.0, mldKnee, mldKnee );
if ( mldPart - ( mldPart / 10 ) * 10 == 4 && aPants.w < - 0.5 ) transformed = aLimb.xyz;
`

export interface CrowdMaterial {
  readonly material: THREE.MeshLambertMaterial
  /** 夜间自发光提亮（0–0.2）：脸不黑。 */
  readonly lift: THREE.IUniform<number>
}

export function crowdMaterial(toon: ToonSet): CrowdMaterial {
  const lift: THREE.IUniform<number> = { value: 0 }
  // clear：贴镜头 / 挡在相机与玩家之间的部分逐片元抖动渐隐（kit.mldClearCut），CPU 不再整人剔除
  const material = toon.make({ key: 'crowd', uniforms: { uMldCrowdLift: lift }, clear: true })
  const prior = material.userData.mldCrowdLift as THREE.IUniform<number> | undefined
  if (prior) return { material, lift: prior }
  material.userData.mldCrowdLift = lift
  const base = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer)
    let v = shader.vertexShader
    v = inject(v, '#include <common>', `\n${VERT_PARS}`)
    v = inject(v, '#include <color_vertex>', `\n${VERT_TINT}`)
    v = inject(v, '#include <beginnormal_vertex>', `\n${VERT_NORMAL}`)
    v = inject(v, '#include <begin_vertex>', `\n${VERT_POS}`)
    shader.vertexShader = v
    let f = shader.fragmentShader
    f = inject(f, '#include <common>', '\nuniform float uMldCrowdLift;\n')
    f = inject(f, '#include <aomap_fragment>', '\ntotalEmissiveRadiance += diffuseColor.rgb * uMldCrowdLift;\n')
    shader.fragmentShader = f
  }
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => `${key}|life-v2`
  material.needsUpdate = true
  return { material, lift }
}

// ── 接地圆影 ────────────────────────────────────────────────────────────

export function blobTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.55, 'rgba(255,255,255,0.6)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  })
  tex.name = 'mld-crowd-blob'
  return tex
}

export function shadowMesh(count: number, tex: THREE.Texture): THREE.InstancedMesh {
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const m = new THREE.MeshBasicMaterial({ color: 0x1c1a24, map: tex, transparent: true, depthWrite: false, opacity: 0.38 })
  m.name = 'mld-crowd-shadow'
  m.polygonOffset = true
  m.polygonOffsetFactor = -2
  m.polygonOffsetUnits = -2
  const mesh = new THREE.InstancedMesh(geo, m, Math.max(1, count))
  mesh.name = 'mld-crowd-shadow'
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.renderOrder = 1
  mesh.count = 0
  mesh.visible = false
  return mesh
}

/** 列主序写 T · Ry · S（均匀缩放 k，可另给 y 向缩放）。 */
export function writeMatrix(arr: Float32Array | number[], i: number, x: number, y: number, z: number, ry: number, k: number, ky = k): void {
  const o = i * 16
  const c = Math.cos(ry)
  const s = Math.sin(ry)
  arr[o] = c * k
  arr[o + 1] = 0
  arr[o + 2] = -s * k
  arr[o + 3] = 0
  arr[o + 4] = 0
  arr[o + 5] = ky
  arr[o + 6] = 0
  arr[o + 7] = 0
  arr[o + 8] = s * k
  arr[o + 9] = 0
  arr[o + 10] = c * k
  arr[o + 11] = 0
  arr[o + 12] = x
  arr[o + 13] = y
  arr[o + 14] = z
  arr[o + 15] = 1
}
