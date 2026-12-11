/**
 * 笑满天 3D 构建工具：顶点色合批（一个材质一次 draw call）、共享着色器（霓虹 / 光晕 / 光池 / 水面倒影）、
 * CanvasTexture 记账与整树释放。主城站台、大巴与园区共用。
 */
import * as THREE from 'three'
import { atmo } from '../look/time'

// ── 变换 ────────────────────────────────────────────────────────────────

const _e = new THREE.Euler()
const _q = new THREE.Quaternion()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()

/** 平移 + YXZ 欧拉 + 缩放。 */
export function T(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  _e.set(rx, ry, rz, 'YXZ')
  _q.setFromEuler(_e)
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz))
}

export const mul = (a: THREE.Matrix4, b: THREE.Matrix4) => new THREE.Matrix4().multiplyMatrices(a, b)

// ── 合批桶 ──────────────────────────────────────────────────────────────

interface Part {
  geo: THREE.BufferGeometry
  m: THREE.Matrix4
  color: THREE.Color
  phase: number
  owned: boolean
  /** 程序纹样 id（park/style/toon.ts PATTERN_INDEX；0 = 无）。 */
  pat: number
}

const tmpColor = new THREE.Color()

/**
 * 收集若干几何（各自带矩阵与颜色），build() 时展开成一份非索引 BufferGeometry：
 * position / normal / color / aPhase（+ 可选 uv；任一部件 pat ≠ 0 时再出 aPat）。模板几何（缓存的单位体）不在这里释放。
 */
export class Bucket {
  readonly parts: Part[] = []
  readonly withUv: boolean
  /** 小灯珠（半径 ≤ BULB_R）的球分段上限 [经, 纬]；null = 不限。移动档霓虹桶用它压灯珠面数。 */
  readonly bulbSeg: readonly [number, number] | null
  constructor(opts: { uv?: boolean; bulbSeg?: readonly [number, number] } = {}) {
    this.withUv = Boolean(opts.uv)
    this.bulbSeg = opts.bulbSeg ?? null
  }
  add(geo: THREE.BufferGeometry, m: THREE.Matrix4, color: number | THREE.Color, phase = 0, owned = false, pat = 0): void {
    this.parts.push({ geo, m, color: color instanceof THREE.Color ? color.clone() : new THREE.Color(color), phase, owned, pat })
  }
  get empty(): boolean {
    return this.parts.length === 0
  }
  build(): THREE.BufferGeometry | null {
    if (!this.parts.length) return null
    let count = 0
    for (const p of this.parts) count += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
    const pos = new Float32Array(count * 3)
    const nor = new Float32Array(count * 3)
    const col = new Float32Array(count * 3)
    const pha = new Float32Array(count)
    const pats = this.parts.some(p => p.pat !== 0) ? new Float32Array(count) : null
    const uvs = this.withUv ? new Float32Array(count * 2) : null
    const nm = new THREE.Matrix3()
    const v = new THREE.Vector3()
    const n = new THREE.Vector3()
    let o = 0
    for (const p of this.parts) {
      const g = p.geo
      if (!g.attributes.normal) g.computeVertexNormals()
      const P = g.attributes.position
      const N = g.attributes.normal
      const U = g.attributes.uv
      // 自带顶点色的几何（地形条带 / 铺装流）：与部件色相乘；普通模板几何无此属性，行为不变。
      const VC = g.attributes.color
      const idx = g.index
      nm.getNormalMatrix(p.m)
      const len = idx ? idx.count : P.count
      tmpColor.copy(p.color)
      for (let i = 0; i < len; i++) {
        const k = idx ? idx.getX(i) : i
        v.fromBufferAttribute(P, k).applyMatrix4(p.m)
        n.fromBufferAttribute(N, k).applyMatrix3(nm).normalize()
        pos[o * 3] = v.x
        pos[o * 3 + 1] = v.y
        pos[o * 3 + 2] = v.z
        nor[o * 3] = n.x
        nor[o * 3 + 1] = n.y
        nor[o * 3 + 2] = n.z
        col[o * 3] = VC ? tmpColor.r * VC.getX(k) : tmpColor.r
        col[o * 3 + 1] = VC ? tmpColor.g * VC.getY(k) : tmpColor.g
        col[o * 3 + 2] = VC ? tmpColor.b * VC.getZ(k) : tmpColor.b
        pha[o] = p.phase
        if (pats) pats[o] = p.pat
        if (uvs) {
          uvs[o * 2] = U ? U.getX(k) : 0
          uvs[o * 2 + 1] = U ? U.getY(k) : 0
        }
        o++
      }
      if (p.owned) g.dispose()
    }
    const out = new THREE.BufferGeometry()
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
    out.setAttribute('color', new THREE.BufferAttribute(col, 3))
    out.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1))
    if (pats) out.setAttribute('aPat', new THREE.BufferAttribute(pats, 1))
    if (uvs) out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    out.computeBoundingSphere()
    out.computeBoundingBox()
    this.parts.length = 0
    return out
  }
}

// ── 模板几何缓存（单位体，靠矩阵缩放） ────────────────────────────────────

const templates = new Map<string, THREE.BufferGeometry>()
function template(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = templates.get(key)
  if (!g) {
    g = make()
    templates.set(key, g)
  }
  return g
}

/** 构建结束后释放模板（只在 CPU 侧用过，从未上传 GPU）；曲面细分档复位为 1（主城站台 / 大巴不受园区档位影响）。 */
export function releaseTemplates(): void {
  for (const g of templates.values()) g.dispose()
  templates.clear()
  curveDetail = 1
}

// ── 近镜头让镜（R1b-5b：道具 / 树 / 招牌 / 灯具同人群避镜） ─────────────────

/** 近裁让镜深度上限（米）：相机 near 0.15 m，再近的片元会被近裁面切开，抖动淡掉。 */
export const CAM_NEAR_CLEAR_M = 1.2
/** 挡人视锥在玩家处的截面半宽 / 半高（米）：玩家肩宽约 0.45 m、身高约 1.75 m，各留余量。
 * 收紧评估（IDOK-644 阶段 1，默认建筑 / 树让镜未启用）：若要减少锥对玩家身边景物的误挖，
 * 可试 CLEAR_CONE_W 0.55 → 0.34、CLEAR_CONE_H 1.10 → 0.88（截面更贴玩家屏幕轮廓）；
 * NPC 人群材质已走 CAM_CLEAR_NPC_GLSL（?mldClearFix=1）彻底去锥，只留 0.55 m 近裁让镜。 */
export const CLEAR_CONE_W = 0.55
export const CLEAR_CONE_H = 1.1
/** 玩家胸口离脚底高度（米）：视锥轴线终点。 */
const CLEAR_CHEST_M = 0.9

/**
 * 全园共享 uniform（园区 core/park.ts 逐帧写；离园 / 倒影 pass 置 w = 0 关闭）：
 * - uMldClearP：xyz = 玩家脚底（世界系），w = 开关；
 * - uMldClearF：xyz = 相机前向（单位向量），w = 近裁让镜深度（米，= min(CAM_NEAR_CLEAR_M, 臂长 − 0.6)）。
 * 两种片元 4×4 Bayer 抖动丢弃，其余一律照画（站在玩家身后 / 身侧的人和物不再整片消失）：
 * 1. 贴镜头：视轴深度 < clearM（只防近裁面把模型切开，0.4·clearM 内全丢、到 clearM 渐显），脚面 0.1 m 以下不动；
 * 2. 挡人：落在「相机 → 玩家胸口」视锥里、且在玩家身前 0.5 m 以外的片元——锥截面 = 玩家屏幕轮廓
 *    （水平半宽 CLEAR_CONE_W、竖直半高 CLEAR_CONE_H，按到相机的距离线性缩放），所以只挖和玩家重叠的那一块；
 *    脚底 + 0.35 m 以下（台阶 / 桥面 / 铺装）不动。
 */
export const CAM_CLEAR: { readonly uMldClearP: { value: THREE.Vector4 }; readonly uMldClearF: { value: THREE.Vector4 } } = {
  uMldClearP: { value: new THREE.Vector4(0, 0, 0, 0) },
  uMldClearF: { value: new THREE.Vector4(0, 0, -1, CAM_NEAR_CLEAR_M) },
}

/**
 * 给 three 内建材质（招牌 MeshStandard 等）挂近镜头让镜：链式调用宿主 onBeforeCompile 后注入世界坐标 varying + 丢弃。
 * 程序缓存键加 '|mldclr'（npc 模式 '|mldclrnpc'），不与未挂的同类材质共用程序。
 * opts.npc = true：改用 CAM_CLEAR_NPC_GLSL（去相机→玩家视锥，近裁让镜收窄到 0.55 m，IDOK-644 阶段 1）。
 */
export function withCamClear<M extends THREE.Material>(mat: M, opts?: { npc?: boolean }): M {
  if (mat.userData.mldCamClear) return mat
  mat.userData.mldCamClear = true
  const npc = opts?.npc === true
  const prev = mat.customProgramCacheKey.bind(mat)
  // 宿主自带的 onBeforeCompile（主城角色 creator-ink 衣服 / 描边 / 五官着色器）先跑，再接让镜
  const host = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    host.call(mat, shader, renderer)
    Object.assign(shader.uniforms, CAM_CLEAR)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', () => '#include <common>\nvarying vec3 vMldCW;')
      .replace('#include <project_vertex>', () =>
        '#include <project_vertex>\n{ vec4 mldCw = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\nmldCw = instanceMatrix * mldCw;\n#endif\nvMldCW = ( modelMatrix * mldCw ).xyz; }')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', () => `#include <common>\nvarying vec3 vMldCW;\n${npc ? CAM_CLEAR_NPC_GLSL : CAM_CLEAR_GLSL}`)
      .replace('#include <clipping_planes_fragment>', () => '#include <clipping_planes_fragment>\nif ( mldClearCut( vMldCW ) ) discard;')
  }
  mat.customProgramCacheKey = () => `${prev()}${npc ? '|mldclrnpc' : '|mldclr'}`
  return mat
}

/** 片元段：uniform + mldClearCut(worldPos)（返回 true = 丢弃）。需要 three 内建 cameraPosition。 */
export const CAM_CLEAR_GLSL = /* glsl */ `
uniform vec4 uMldClearP;
uniform vec4 uMldClearF;
float mldBayer2( vec2 a ) { a = floor( a ); return fract( dot( a, vec2( 0.5, a.y * 0.75 ) ) ); }
float mldBayer4( vec2 a ) { return mldBayer2( 0.5 * a ) * 0.25 + mldBayer2( a ) + 0.03125; }
bool mldClearCut( vec3 w ) {
  if ( uMldClearP.w < 0.5 ) return false;
  float h = w.y - uMldClearP.y;
  vec3 rel = w - cameraPosition;
  // 1. 贴镜头（防近裁面切开）：脚面 0.1 m 以下不动
  float depth = dot( rel, uMldClearF.xyz );
  float a = h < 0.1 ? 0.0 : 1.0 - smoothstep( 0.4 * uMldClearF.w, uMldClearF.w, depth );
  // 2. 挡人：相机 → 玩家胸口视锥，截面 = 玩家屏幕轮廓（随距离线性缩放）
  float c = 0.0;
  vec3 axis = vec3( uMldClearP.x, uMldClearP.y + ${CLEAR_CHEST_M.toFixed(2)}, uMldClearP.z ) - cameraPosition;
  float L = length( axis );
  vec2 sxz = vec2( - axis.z, axis.x );
  float sl = length( sxz );
  if ( L > 0.8 && sl > 1e-3 && h >= 0.35 ) {
    vec3 ax = axis / L;
    float along = dot( rel, ax );
    float t = along / L;
    if ( t > 0.0 && t < 1.0 - 0.5 / L ) {
      vec3 perp = rel - ax * along;
      vec3 side = vec3( sxz.x / sl, 0.0, sxz.y / sl );
      float ps = dot( perp, side );
      float pu = length( perp - side * ps );
      float e = length( vec2( ps / ( ${CLEAR_CONE_W.toFixed(2)} * t ), pu / ( ${CLEAR_CONE_H.toFixed(2)} * t ) ) );
      c = 1.0 - smoothstep( 0.7, 1.0, e );
    }
  }
  return max( a, c ) > mldBayer4( gl_FragCoord.xy );
}
`

/**
 * NPC 专用让镜（IDOK-644 阶段 1，?mldClearFix=1 / mldNpcMode=a|b）：
 * 彻底移除相机→玩家大视锥 c（玩家身边 NPC 不再变网点幽灵），只留贴镜头近裁让镜，
 * 深度从 1.2 m 收窄到 0.55 m（smoothstep(0.20, 0.55, depth)，仅防 0.15 m 近裁面切穿头部；1–3 m 贴脸帧 100% 实心）。
 * 与 CAM_CLEAR_GLSL 同名函数（mldClearCut / mldBayer*），同一材质只注入其一。
 */
export const CAM_CLEAR_NPC_GLSL = /* glsl */ `
uniform vec4 uMldClearP;
uniform vec4 uMldClearF;
float mldBayer2( vec2 a ) { a = floor( a ); return fract( dot( a, vec2( 0.5, a.y * 0.75 ) ) ); }
float mldBayer4( vec2 a ) { return mldBayer2( 0.5 * a ) * 0.25 + mldBayer2( a ) + 0.03125; }
bool mldClearCut( vec3 w ) {
  if ( uMldClearP.w < 0.5 ) return false;
  float h = w.y - uMldClearP.y;
  vec3 rel = w - cameraPosition;
  float depth = dot( rel, uMldClearF.xyz );
  float a = h < 0.1 ? 0.0 : 1.0 - smoothstep( 0.20, 0.55, depth );
  return a > mldBayer4( gl_FragCoord.xy );
}
`

/**
 * R1b-5b 曲面细分档：1 = 原样；< 1 时圆柱 / 圆锥 ≥ 8 段、球 ≥ 7 经线的模板按比例减段（移动档 0.6）。
 * 只影响之后新建的模板（园区构建期由 core/park.ts 设、releaseTemplates 后复位）；≤ 6 段的六角 / 方柱造型不动。
 */
let curveDetail = 1
export function setKitDetail(scale: number): void {
  curveDetail = Math.min(1, Math.max(0.4, scale))
}
const segOf = (seg: number) => (curveDetail >= 1 || seg < 8 ? seg : Math.max(6, Math.round(seg * curveDetail)))
const sphW = (w: number) => (curveDetail >= 1 || w < 7 ? w : Math.max(6, Math.round(w * curveDetail)))
const sphH = (h: number) => (curveDetail >= 1 || h < 5 ? h : Math.max(4, Math.round(h * curveDetail)))

const unitBox = () => template('box', () => new THREE.BoxGeometry(1, 1, 1))
const unitCyl = (top: number, bottom: number, seg0: number, open: boolean) => {
  const seg = segOf(seg0)
  return template(`cyl:${top.toFixed(3)}:${bottom.toFixed(3)}:${seg}:${open ? 1 : 0}`, () =>
    new THREE.CylinderGeometry(top, bottom, 1, seg, 1, open).translate(0, 0.5, 0),
  )
}
const unitSphere = (w0: number, h0: number) => {
  const w = sphW(w0)
  const h = sphH(h0)
  return template(`sph:${w}:${h}`, () => new THREE.SphereGeometry(1, w, h))
}
const unitCone = (seg0: number) => {
  const seg = segOf(seg0)
  return template(`cone:${seg}`, () => new THREE.ConeGeometry(1, 1, seg, 1).translate(0, 0.5, 0))
}
const unitPlane = () => template('plane', () => new THREE.PlaneGeometry(1, 1))

/** 灯珠半径上限（m）：更大的球（灯笼、宝顶）不受 Bucket.bulbSeg 影响。 */
const BULB_R = 0.16

/**
 * 带变换栈的画笔：坐标都在当前局部系里，颜色为 sRGB 十六进制。
 * `at()` 派生子画笔（共享同一个桶）；`on()` 换桶保持变换。
 */
export class Kit {
  readonly bucket: Bucket
  readonly m: THREE.Matrix4
  phase = 0
  /** 之后画的部件的程序纹样 id（MldToon aPat；0 = 无，旧画法不受影响）。 */
  pat = 0
  constructor(bucket: Bucket, m: THREE.Matrix4 = new THREE.Matrix4()) {
    this.bucket = bucket
    this.m = m
  }
  at(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1): Kit {
    const k = new Kit(this.bucket, mul(this.m, T(x, y, z, ry, rx, rz, s, s, s)))
    k.phase = this.phase
    k.pat = this.pat
    return k
  }
  on(bucket: Bucket): Kit {
    const k = new Kit(bucket, this.m)
    k.phase = this.phase
    k.pat = this.pat
    return k
  }
  /** 以 (x, y, z) 为中心的盒子。 */
  box(c: number, w: number, h: number, d: number, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0): void {
    this.bucket.add(unitBox(), mul(this.m, T(x, y, z, ry, rx, rz, w, h, d)), c, this.phase, false, this.pat)
  }
  /** 底面落在 y 的盒子。 */
  block(c: number, w: number, h: number, d: number, x = 0, y = 0, z = 0, ry = 0): void {
    this.bucket.add(unitBox(), mul(this.m, mul(T(x, y, z, ry), T(0, h / 2, 0, 0, 0, 0, w, h, d))), c, this.phase, false, this.pat)
  }
  /** 底面落在 y 的圆台（rb 底半径，rt 顶半径）。 */
  cyl(c: number, rb: number, rt: number, h: number, seg: number, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, open = false): void {
    const r = Math.max(rb, rt, 1e-4)
    this.bucket.add(unitCyl(rt / r, rb / r, seg, open), mul(this.m, mul(T(x, y, z, ry, rx, rz), T(0, 0, 0, 0, 0, 0, r, h, r))), c, this.phase, false, this.pat)
  }
  /** 底面落在 y 的圆锥。 */
  cone(c: number, r: number, h: number, seg: number, x = 0, y = 0, z = 0, ry = 0, sx = 1, sz = 1): void {
    this.bucket.add(unitCone(seg), mul(this.m, mul(T(x, y, z, ry), T(0, 0, 0, 0, 0, 0, r * sx, h, r * sz))), c, this.phase, false, this.pat)
  }
  /** 以 (x, y, z) 为中心的（可压扁）球。 */
  ball(c: number, r: number, x = 0, y = 0, z = 0, w = 10, h = 7, sy = 1, sx = 1, sz = 1): void {
    const cap = r <= BULB_R ? this.bucket.bulbSeg : null
    if (cap) {
      w = Math.min(w, cap[0])
      h = Math.min(h, cap[1])
    }
    this.bucket.add(unitSphere(w, h), mul(this.m, T(x, y, z, 0, 0, 0, r * sx, r * sy, r * sz)), c, this.phase, false, this.pat)
  }
  /** 立面板（PlaneGeometry，法线朝局部 +z）。 */
  plane(c: number, w: number, h: number, x = 0, y = 0, z = 0, ry = 0, rx = 0): void {
    this.bucket.add(unitPlane(), mul(this.m, T(x, y, z, ry, rx, 0, w, h, 1)), c, this.phase, false, this.pat)
  }
  /** 任意几何（owned = 合批后释放）。 */
  geo(c: number, g: THREE.BufferGeometry, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1, owned = true): void {
    this.bucket.add(g, mul(this.m, T(x, y, z, ry, rx, rz, s, s, s)), c, this.phase, owned, this.pat)
  }
  /** 两点之间的方柱（梁、辐条、绳索段）。 */
  beam(c: number, a: THREE.Vector3, b: THREE.Vector3, thick: number, depth = thick): void {
    const d = new THREE.Vector3().subVectors(b, a)
    const len = d.length()
    if (len < 1e-5) return
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5)
    const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(thick, len, depth))
    this.bucket.add(unitBox(), mul(this.m, m), c, this.phase, false, this.pat)
  }
}

// ── 材质 ────────────────────────────────────────────────────────────────

export function solidMaterial(opts: { roughness?: number; metalness?: number; side?: THREE.Side } = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: opts.roughness ?? 0.82,
    metalness: opts.metalness ?? 0,
    side: opts.side ?? THREE.FrontSide,
  })
}

/**
 * 注意：宿主 installAtmosphere() 把 Material.prototype.onBeforeCompile 换成 Object.assign(uniforms, atmo)，
 * 会覆盖与 atmo 同名的 uniform（uNight / uSun …）。这里的夜灯开关因此叫 uLit，由各自主人逐帧写入。
 */
export interface NightUniforms {
  uLit: { value: number }
  uAlpha: { value: number }
}

export type LitMaterial = THREE.ShaderMaterial & { uniforms: NightUniforms & Record<string, THREE.IUniform> }

/**
 * 霓虹 / 灯具：白天是有颜色的灯罩与灯珠（不发光），入夜按 uLit 点亮，aPhase 驱动跑马与呼吸。
 * uSpeed = 0 为常亮；uChase 为明暗幅度。
 */
export function neonMaterial(opts: { speed?: number; chase?: number; day?: number; gain?: number } = {}): LitMaterial {
  const m = new THREE.ShaderMaterial({
    vertexColors: true,
    fog: false,
    uniforms: {
      uTime: atmo.uTime,
      uLit: { value: 0 },
      uAlpha: { value: 1 },
      uSpeed: { value: opts.speed ?? 0 },
      uChase: { value: opts.chase ?? 0 },
      uDay: { value: opts.day ?? 0.72 },
      uGain: { value: opts.gain ?? 2.4 },
      uMldClearP: CAM_CLEAR.uMldClearP,
      uMldClearF: CAM_CLEAR.uMldClearF,
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying vec3 vColor;
      varying float vPhase;
      varying vec3 vMldCW;
      void main() {
        vColor = color;
        vPhase = aPhase;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vMldCW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uLit, uSpeed, uChase, uDay, uGain, uAlpha;
      varying vec3 vColor;
      varying float vPhase;
      varying vec3 vMldCW;
      ${CAM_CLEAR_GLSL}
      void main() {
        if ( mldClearCut( vMldCW ) ) discard;
        float wave = 0.5 + 0.5 * sin((vPhase - uTime * uSpeed) * 6.2831853);
        float anim = mix(1.0, mix(1.0 - uChase, 1.0 + uChase, wave), uLit);
        vec3 c = vColor * mix(uDay, uGain, uLit) * anim;
        gl_FragColor = vec4(c, uAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  return m as LitMaterial
}

/** 光晕点精灵（加色，屏幕空间大小随距离衰减；白天几乎不可见）。 */
export function glowMaterial(opts: { day?: number; scale?: number } = {}): LitMaterial {
  const m = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {
      uTime: atmo.uTime,
      uLit: { value: 0 },
      uAlpha: { value: 1 },
      uDay: { value: opts.day ?? 0.04 },
      uScale: { value: 600 },
      uSize: { value: opts.scale ?? 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSize;
      uniform float uScale, uSize, uTime;
      varying vec3 vColor;
      varying float vTw;
      void main() {
        vColor = color;
        vTw = 0.82 + 0.18 * sin(uTime * 3.1 + aPhase * 37.0);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * uSize * uScale / max(0.5, -mv.z), 0.0, 180.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uLit, uDay, uAlpha;
      varying vec3 vColor;
      varying float vTw;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 9.0);
        float halo = exp(-r2 * 2.6) * 0.42;
        float a = (core + halo) * mix(uDay, 1.0, uLit) * vTw * uAlpha;
        gl_FragColor = vec4(vColor * a, a);
        #include <colorspace_fragment>
      }`,
  })
  return m as LitMaterial
}

/**
 * 地面光池 / 水面倒影（加色贴片，uv 驱动形状）。kind = 0：径向光池；1：竖向拉长、随波抖动的倒影。
 */
/**
 * 地面光池 / 墙面洗光 / 水面倒影条。
 * kind 0 传入 map（径向柔边渐变图，读 R 通道）时用贴图衰减，否则退回解析式衰减。
 */
export function washMaterial(kind: 0 | 1, opts: { day?: number; gain?: number; map?: THREE.Texture } = {}): LitMaterial {
  const m = new THREE.ShaderMaterial({
    defines: opts.map && kind === 0 ? { WASH_MAP: '' } : {},
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uTime: atmo.uTime,
      uLit: { value: 0 },
      uAlpha: { value: 1 },
      uDay: { value: opts.day ?? 0 },
      uGain: { value: opts.gain ?? 1 },
      uKind: { value: kind },
      uMap: { value: opts.map ?? null },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying vec3 vColor;
      varying vec2 vUv;
      varying float vPhase;
      void main() {
        vColor = color;
        vUv = uv;
        vPhase = aPhase;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uLit, uDay, uGain, uKind, uAlpha;
      #ifdef WASH_MAP
      uniform sampler2D uMap;
      #endif
      varying vec3 vColor;
      varying vec2 vUv;
      varying float vPhase;
      void main() {
        float a;
        if (uKind < 0.5) {
          #ifdef WASH_MAP
          a = texture2D(uMap, vUv).r;
          #else
          vec2 p = vUv * 2.0 - 1.0;
          a = pow(max(0.0, 1.0 - dot(p, p)), 2.2);
          #endif
        } else {
          float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
          float fall = pow(1.0 - vUv.y, 1.4);
          float ripple = 0.55 + 0.45 * sin(vUv.y * 46.0 - uTime * 2.3 + vPhase * 13.0) * sin(vUv.y * 17.0 + uTime * 1.1);
          float wob = abs(vUv.x - 0.5 - 0.08 * sin(vUv.y * 21.0 + uTime * 1.7 + vPhase * 5.0));
          a = pow(across, 2.0) * fall * ripple * smoothstep(0.5, 0.0, wob);
        }
        a *= mix(uDay, 1.0, uLit) * uGain * uAlpha;
        gl_FragColor = vec4(vColor * a, a);
        #include <colorspace_fragment>
      }`,
  })
  return m as LitMaterial
}

/** 光晕点集合：一次 draw call。 */
export class GlowSet {
  private readonly pos: number[] = []
  private readonly col: number[] = []
  private readonly size: number[] = []
  private readonly phase: number[] = []
  add(x: number, y: number, z: number, color: number, size: number, phase = Math.random()): void { // rng:visual
    tmpColor.set(color)
    this.pos.push(x, y, z)
    this.col.push(tmpColor.r, tmpColor.g, tmpColor.b)
    this.size.push(size)
    this.phase.push(phase)
  }
  addWorld(m: THREE.Matrix4, x: number, y: number, z: number, color: number, size: number, phase?: number): void {
    const v = new THREE.Vector3(x, y, z).applyMatrix4(m)
    this.add(v.x, v.y, v.z, color, size, phase)
  }
  get count(): number {
    return this.size.length
  }
  build(material: THREE.ShaderMaterial): THREE.Points | null {
    if (!this.size.length) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(this.size, 1))
    g.setAttribute('aPhase', new THREE.Float32BufferAttribute(this.phase, 1))
    g.computeBoundingSphere()
    const pts = new THREE.Points(g, material)
    pts.frustumCulled = false
    pts.renderOrder = 6
    return pts
  }
}

/** 光晕点的屏幕尺度：随画布高度与视场变化。 */
export function glowScale(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): number {
  const h = renderer.domElement.height || 720
  return (h * 0.5) / Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5) / 8
}

// ── 贴图 ────────────────────────────────────────────────────────────────

export function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, mipmaps = true): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (ctx) draw(ctx, w, h)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.generateMipmaps = mipmaps
  tex.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
  tex.needsUpdate = true
  return tex
}

export function textureBytes(tex: THREE.Texture): number {
  const img = tex.image as { width?: number; height?: number } | null
  const w = img?.width ?? 0
  const h = img?.height ?? 0
  // 8 位单 / 双通道数据贴图（地面 zone-id 图、高度场）按实际通道数计。
  const bpp = tex.format === THREE.RedFormat ? 1 : tex.format === THREE.RGFormat ? 2 : 4
  return Math.round(w * h * bpp * (tex.generateMipmaps ? 4 / 3 : 1))
}

/** 招牌 / 站牌字（历史名 SERIF；V2-C 珐琅灯牌起改黑体粗，不再用宋体）。 */
export const SERIF = '"Hiragino Sans GB","PingFang SC","Heiti SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif'
export const SANS = '"PingFang SC","HarmonyOS Sans SC","Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif'

// ── 释放 ────────────────────────────────────────────────────────────────

export interface DisposeCounts {
  geometries: number
  materials: number
  textures: number
}

/** 整树释放：几何、材质、材质上的贴图（含 ShaderMaterial 里的贴图 uniform）。 */
export function disposeTree(root: THREE.Object3D, extraTextures: Iterable<THREE.Texture> = []): DisposeCounts {
  const geos = new Set<THREE.BufferGeometry>()
  const mats = new Set<THREE.Material>()
  const texs = new Set<THREE.Texture>(extraTextures)
  root.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (mesh.geometry instanceof THREE.BufferGeometry) geos.add(mesh.geometry)
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(mat)) for (const m of mat) mats.add(m)
    else if (mat instanceof THREE.Material) mats.add(mat)
    if (obj instanceof THREE.InstancedMesh) obj.dispose()
  })
  for (const m of mats) {
    for (const value of Object.values(m)) if (value instanceof THREE.Texture) texs.add(value)
    if (m instanceof THREE.ShaderMaterial) {
      for (const u of Object.values(m.uniforms)) if (u && u.value instanceof THREE.Texture) texs.add(u.value)
    }
  }
  for (const g of geos) g.dispose()
  for (const t of texs) t.dispose()
  for (const m of mats) m.dispose()
  root.removeFromParent()
  return { geometries: geos.size, materials: mats.size, textures: texs.size }
}

/** 网格三角形数（非索引几何按顶点 / 3）。 */
export function triangleCount(root: THREE.Object3D): number {
  let n = 0
  root.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (!(mesh.geometry instanceof THREE.BufferGeometry) || obj instanceof THREE.Points) return
    const g = mesh.geometry
    const tris = (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3
    n += obj instanceof THREE.InstancedMesh ? tris * obj.count : tris
  })
  return Math.round(n)
}

/** 按网格名分项的三角形数（与 triangleCount 同口径；无名网格记到父节点名下），从大到小排序，预算排查用。 */
export function triangleBreakdown(root: THREE.Object3D): ReadonlyArray<readonly [string, number]> {
  const out = new Map<string, number>()
  root.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (!(mesh.geometry instanceof THREE.BufferGeometry) || obj instanceof THREE.Points) return
    const g = mesh.geometry
    const tris = (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3
    const n = obj instanceof THREE.InstancedMesh ? tris * obj.count : tris
    const key = obj.name || obj.parent?.name || '(unnamed)'
    out.set(key, (out.get(key) ?? 0) + n)
  })
  return [...out.entries()].map(([k, v]) => [k, Math.round(v)] as const).sort((a, b) => b[1] - a[1])
}

/** 白天 / 夜晚统一驱动一组材质的 uLit。 */
export function setNight(mats: readonly { uniforms: NightUniforms }[], night: number): void {
  for (const m of mats) m.uniforms.uLit.value = night
}
