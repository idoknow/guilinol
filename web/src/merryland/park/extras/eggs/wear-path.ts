/**
 * 随身「路标」（L1）：走过的路两边冒出标识，停留一阵再收回去——桂花小苗 / 一路花灯 / 一步一山。
 *
 * - 每款一个 InstancedMesh（全员共用、环形复用）= 每款至多 1 次 DC；只在冒出那一下写一个实例；
 * - 冒出 / 收回全在顶点着色器里按「出生时刻 + 寿命」算：小苗、花灯弹出来（回弹），山从地里长出来、到点沉回去；
 * - 两档卡通光，灯笼 / 旗 / 水面 aEmit 高，入夜自己亮。
 */
import * as THREE from 'three'
import { WEAR_PATH_SPEC } from './wear-catalog.ts'
import { bake, cyl, sph, type PartSpec } from './wear-pets.ts'

export type PathKind = 'path-sprout' | 'path-lantern' | 'path-karst'

const VERT = /* glsl */ `
attribute vec3 aCol;
attribute float aEmit;
attribute vec3 aInst;
uniform float uClock;
uniform float uSway;
uniform float uRise;
varying vec3 vN;
varying vec3 vC;
varying float vE;
varying float vY;
void main() {
  float age = uClock - aInst.x;
  float life = aInst.y;
  if ( age < 0.0 || age > life ) {
    gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
    return;
  }
  float g = clamp( age / 0.45, 0.0, 1.0 );
  float back = 1.0 + 2.70158 * pow( g - 1.0, 3.0 ) + 1.70158 * pow( g - 1.0, 2.0 );
  float out_ = 1.0 - smoothstep( life - 0.7, life, age );
  vec3 p = position;
  p.x += sin( uClock * 1.9 + aInst.z * 6.283 ) * uSway * max( 0.0, p.y );
  if ( uRise > 0.5 ) {
    // 山：从地里长出来，到点沉回去
    float up = 1.0 - pow( 1.0 - clamp( age / 0.8, 0.0, 1.0 ), 3.0 );
    p.y -= ( 1.0 - up * out_ ) * 1.25;
    p.xz *= 0.85 + 0.15 * up;
  } else {
    p *= max( 0.0, back * out_ );
  }
  mat4 mi = modelMatrix * instanceMatrix;
  vN = normalize( mat3( mi ) * normal );
  vC = aCol;
  vE = aEmit;
  vY = position.y;
  gl_Position = projectionMatrix * viewMatrix * mi * vec4( p, 1.0 );
}
`

const FRAG = /* glsl */ `
uniform vec3 uLight;
uniform float uDark;
uniform float uGrad;
varying vec3 vN;
varying vec3 vC;
varying float vE;
varying float vY;
void main() {
  vec3 n = normalize( vN );
  float ndl = dot( n, uLight );
  float lit = mix( 0.64, 1.0, smoothstep( -0.04, 0.1, ndl ) );
  float sky = 0.5 + 0.5 * n.y;
  vec3 c = vC * ( lit * 0.86 + sky * 0.16 );
  // 山体：脚下深、峰顶翠
  c *= mix( 1.0 - uGrad * 0.32, 1.0 + uGrad * 0.24, smoothstep( 0.05, 0.9, vY ) );
  c *= mix( 1.0, 0.58, uDark );
  c += vC * vE * ( 0.22 + uDark * 1.05 );
  gl_FragColor = vec4( c, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

function sprout(lo: boolean): THREE.BufferGeometry {
  const parts: PartSpec[] = [
    { geo: sph(0.1, 10, 6), hex: 0x7a5a36, scale: [1, 0.32, 1] },
    { geo: cyl(0.012, 0.017, 0.34, 5), hex: 0x5c7a2a, at: [0, 0.17, 0] },
    { geo: sph(0.07, 8, 5), hex: 0x6f9a36, at: [0.06, 0.2, 0], scale: [0.9, 0.16, 0.45], rot: [0, 0, 0.5] },
    { geo: sph(0.07, 8, 5), hex: 0x7fae3e, at: [-0.06, 0.25, 0], scale: [0.9, 0.16, 0.45], rot: [0, 0, -0.5] },
  ]
  const fl: readonly (readonly [number, number, number])[] = [
    [0, 0.37, 0],
    [0.04, 0.34, 0.03],
    [-0.04, 0.35, -0.02],
    [0.01, 0.33, -0.045],
    [-0.02, 0.32, 0.045],
  ]
  for (const [i, a] of fl.entries()) parts.push({ geo: sph(0.04, lo ? 6 : 8, lo ? 4 : 6), hex: i % 2 ? 0xffc93c : 0xf2b324, at: a, emit: 0.35 })
  return bake(parts)
}

function lantern(lo: boolean): THREE.BufferGeometry {
  const s = lo ? 8 : 12
  return bake([
    { geo: cyl(0.016, 0.02, 0.74, 6), hex: 0x9a7a3a, at: [0, 0.37, 0] },
    { geo: cyl(0.01, 0.01, 0.2, 5), hex: 0x9a7a3a, at: [0.09, 0.72, 0], rot: [0, 0, Math.PI / 2] },
    { geo: cyl(0.004, 0.004, 0.06, 4), hex: 0x2f2b25, at: [0.18, 0.69, 0] },
    { geo: sph(0.11, s, s - 2), hex: 0xd8282e, at: [0.18, 0.55, 0], scale: [1, 1.12, 1], emit: 0.95 },
    { geo: cyl(0.05, 0.062, 0.035, s), hex: 0xf2c14e, at: [0.18, 0.675, 0], emit: 0.4 },
    { geo: cyl(0.062, 0.05, 0.035, s), hex: 0xf2c14e, at: [0.18, 0.425, 0], emit: 0.4 },
    { geo: cyl(0.006, 0.014, 0.13, 5), hex: 0xf2c14e, at: [0.18, 0.34, 0], emit: 0.3 },
  ])
}

/** 桂林拇指峰：陡壁、微收腰、圆顶（旋转体）。 */
function peak(seg: number): THREE.BufferGeometry {
  const prof = [
    [0.2, 0],
    [0.215, 0.1],
    [0.195, 0.36],
    [0.172, 0.6],
    [0.138, 0.77],
    [0.085, 0.89],
    [0.03, 0.94],
    [0, 0.95],
  ].map(([r, y]) => new THREE.Vector2(r, y))
  return new THREE.LatheGeometry(prof, seg)
}

function karst(lo: boolean): THREE.BufferGeometry {
  const seg = lo ? 9 : 12
  return bake([
    // 漓江青绿水面 + 一只竹筏
    { geo: cyl(0.5, 0.5, 0.02, lo ? 14 : 20), hex: 0x63b2a6, at: [0, 0.012, 0], emit: 0.18 },
    { geo: new THREE.BoxGeometry(0.2, 0.014, 0.07), hex: 0xc9a25a, at: [0.12, 0.03, 0.33], rot: [0, 0.4, 0] },
    // 远峰青灰，近峰翠绿，主峰最高
    { geo: peak(seg - 3), hex: 0x7c9ea0, at: [-0.1, 0, -0.27], scale: [0.62, 0.82, 0.62] },
    { geo: peak(seg), hex: 0x4f8a5e, scale: [1, 1, 1] },
    { geo: peak(seg - 2), hex: 0x3f7a55, at: [0.27, 0, 0.07], scale: [0.72, 0.66, 0.72] },
    { geo: peak(seg - 3), hex: 0x5c9a6a, at: [-0.25, 0, 0.04], scale: [0.58, 0.48, 0.58] },
    // 峰顶红旗
    { geo: cyl(0.007, 0.007, 0.24, 4), hex: 0x2f2b25, at: [0, 1.06, 0] },
    { geo: new THREE.BoxGeometry(0.17, 0.095, 0.008), hex: 0xd8282e, at: [0.09, 1.12, 0], emit: 0.6 },
    { geo: sph(0.02, 6, 4), hex: 0xf2c14e, at: [0, 1.185, 0], emit: 0.6 },
  ])
}

/** 每款同时最多几座（全员共用、环形复用）。 */
export const PATH_CAP: Readonly<Record<PathKind, { desktop: number; mobile: number }>> = {
  'path-sprout': { desktop: 120, mobile: 48 },
  'path-lantern': { desktop: 96, mobile: 40 },
  'path-karst': { desktop: 60, mobile: 24 },
}

export const PATH_SPEC = WEAR_PATH_SPEC as Readonly<Record<PathKind, { gap: number; side: number; life: number; both: boolean }>>

interface KindMesh {
  readonly mesh: THREE.InstancedMesh
  readonly inst: Float32Array
  readonly attr: THREE.InstancedBufferAttribute
  readonly cap: number
  /** 画到第几个实例（最高活实例 + 1） */
  hi: number
  until: number
  dirty: boolean
}

export interface PathMarks {
  readonly group: THREE.Group
  /** 冒一座：在 (x, y, z)、朝向 yaw、缩放 s；t 当前时刻。 */
  spawn(kind: PathKind, x: number, y: number, z: number, yaw: number, s: number, t: number): void
  step(t: number, sun: THREE.Vector3, night: number): void
  /** 还亮着的实例数（验收用）。 */
  alive(t: number): number
  readonly drawCalls: number
  triangles(kind: PathKind): number
  dispose(): void
}

export function createPathMarks(lo: boolean): PathMarks {
  const group = new THREE.Group()
  group.name = 'mld-wear-path'
  // 不叫 uTime / uNight / uSun：宿主 installAtmosphere 编译时把同名 uniform 换成全局 atmo 对象，写它等于改全园时钟
  const shared = { uClock: { value: 0 }, uLight: { value: new THREE.Vector3(0.4, 0.8, 0.3) }, uDark: { value: 0 } }
  const geos: Record<PathKind, THREE.BufferGeometry> = { 'path-sprout': sprout(lo), 'path-lantern': lantern(lo), 'path-karst': karst(lo) }
  const look: Record<PathKind, { sway: number; rise: number; grad: number }> = {
    'path-sprout': { sway: 0.12, rise: 0, grad: 0 },
    'path-lantern': { sway: 0.05, rise: 0, grad: 0 },
    'path-karst': { sway: 0, rise: 1, grad: 1 },
  }
  const kinds = {} as Record<PathKind, KindMesh>
  const mats: THREE.ShaderMaterial[] = []
  for (const k of Object.keys(geos) as PathKind[]) {
    const cap = PATH_CAP[k][lo ? 'mobile' : 'desktop']
    const g = geos[k]
    const inst = new Float32Array(cap * 3)
    for (let i = 0; i < cap; i++) inst[i * 3] = -1e6
    const attr = new THREE.InstancedBufferAttribute(inst, 3).setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('aInst', attr)
    const mat = new THREE.ShaderMaterial({
      name: `mld-wear-${k}`,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { ...shared, uSway: { value: look[k].sway }, uRise: { value: look[k].rise }, uGrad: { value: look[k].grad } },
    })
    mats.push(mat)
    const mesh = new THREE.InstancedMesh(g, mat, cap)
    mesh.name = `mld-wear-${k}`
    mesh.frustumCulled = false
    mesh.visible = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    group.add(mesh)
    kinds[k] = { mesh, inst, attr, cap, hi: 0, until: -1, dirty: false }
  }
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const v = new THREE.Vector3()
  const sc = new THREE.Vector3()
  const UP = new THREE.Vector3(0, 1, 0)
  let seed = 0x2545f491
  return {
    group,
    spawn(kind, x, y, z, yaw, s, t) {
      const k = kinds[kind]
      // 复用最低位的已谢空槽：活实例挤在低位，count 只画到最高活实例，谢掉的不再跑顶点
      let i = -1
      let old = 0
      for (let j = 0; j < k.cap; j++) {
        const born = k.inst[j * 3]!
        if (t - born > k.inst[j * 3 + 1]!) {
          i = j
          break
        }
        if (born < k.inst[old * 3]!) old = j
      }
      if (i < 0) i = old
      k.hi = Math.max(k.hi, i + 1)
      m.compose(v.set(x, y, z), q.setFromAxisAngle(UP, yaw), sc.set(s, s, s))
      k.mesh.setMatrixAt(i, m)
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const life = PATH_SPEC[kind].life
      k.inst[i * 3] = t
      k.inst[i * 3 + 1] = life
      k.inst[i * 3 + 2] = seed / 4294967296
      k.until = Math.max(k.until, t + life)
      k.dirty = true
    },
    step(t, sun, night) {
      shared.uClock.value = t
      shared.uLight.value.copy(sun)
      shared.uDark.value = night
      for (const k of Object.values(kinds)) {
        if (t >= k.until) k.hi = 0
        else {
          let hi = k.hi
          while (hi > 0 && t - k.inst[(hi - 1) * 3]! > k.inst[(hi - 1) * 3 + 1]!) hi--
          k.hi = hi
        }
        k.mesh.count = k.hi
        k.mesh.visible = k.hi > 0
        if (k.dirty) {
          k.mesh.instanceMatrix.needsUpdate = true
          k.attr.needsUpdate = true
          k.dirty = false
        }
      }
    },
    alive(t) {
      let n = 0
      for (const k of Object.values(kinds)) for (let i = 0; i < k.cap; i++) if (t - k.inst[i * 3]! <= k.inst[i * 3 + 1]!) n++
      return n
    },
    get drawCalls() {
      let n = 0
      for (const k of Object.values(kinds)) if (k.mesh.visible) n++
      return n
    },
    triangles(kind) {
      const g = geos[kind]
      return (g.index ? g.index.count : g.attributes.position!.count) / 3
    },
    dispose() {
      for (const k of Object.values(kinds)) k.mesh.dispose()
      for (const g of Object.values(geos)) g.dispose()
      for (const mat of mats) mat.dispose()
    },
  }
}
