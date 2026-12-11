/**
 * 随身宠物模型（L1）：罗汉果仔 / 漓江小鸬鹚 / 空游锦鲤，每只一个网格 = 1 次 DC。
 *
 * - 零件按颜色拼好后并成一份几何（同款共享），顶点带 aPart：0 不动，1–3 是能转的零件（翅膀 / 鳍 / 叶 / 尾）；
 * - 顶点着色器按零件绕各自支点转（uPiv / uAxis / uAng），CPU 每帧只写 3 个角度，不改顶点；
 * - 两档卡通光：太阳面亮、背光面压一档；aEmit 高的零件（锦鲤金鳍、鸬鹚绿眼）入夜自己发光。
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export type PetKind = 'pet-luohan' | 'pet-cormorant' | 'pet-koi'

const VERT = /* glsl */ `
attribute vec3 aCol;
attribute float aPart;
attribute float aEmit;
uniform vec3 uPiv[3];
uniform vec3 uAxis[3];
uniform float uAng[3];
varying vec3 vN;
varying vec3 vC;
varying float vE;
vec3 rotA( vec3 v, vec3 ax, float an ) {
  float c = cos( an ), s = sin( an );
  return v * c + cross( ax, v ) * s + ax * dot( ax, v ) * ( 1.0 - c );
}
void main() {
  vec3 p = position;
  vec3 n = normal;
  if ( aPart > 0.5 ) {
    int k = int( aPart + 0.5 ) - 1;
    vec3 pv = uPiv[ k ];
    vec3 ax = uAxis[ k ];
    float an = uAng[ k ];
    p = rotA( p - pv, ax, an ) + pv;
    n = rotA( n, ax, an );
  }
  vN = normalize( mat3( modelMatrix ) * n );
  vC = aCol;
  vE = aEmit;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4( p, 1.0 );
}
`

const FRAG = /* glsl */ `
uniform vec3 uLight;
uniform float uDark;
varying vec3 vN;
varying vec3 vC;
varying float vE;
void main() {
  vec3 n = normalize( vN );
  float ndl = dot( n, uLight );
  float lit = mix( 0.64, 1.0, smoothstep( -0.04, 0.1, ndl ) );
  float sky = 0.5 + 0.5 * n.y;
  vec3 c = vC * ( lit * 0.86 + sky * 0.16 );
  c *= mix( 1.0, 0.58, uDark );
  c += vC * vE * ( 0.25 + uDark * 0.95 );
  gl_FragColor = vec4( c, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export interface PartSpec {
  readonly geo: THREE.BufferGeometry
  readonly hex: number
  readonly part?: 0 | 1 | 2 | 3
  readonly emit?: number
  readonly at?: readonly [number, number, number]
  readonly scale?: readonly [number, number, number]
  readonly rot?: readonly [number, number, number]
}

/** 每只宠物的零件支点 / 转轴（与 aPart 1..3 对应）。 */
export interface PetRigSpec {
  readonly piv: readonly (readonly [number, number, number])[]
  readonly axis: readonly (readonly [number, number, number])[]
}

export const sph = (r: number, w = 14, h = 10) => new THREE.SphereGeometry(r, w, h)
export const cyl = (rt: number, rb: number, h: number, n = 8) => new THREE.CylinderGeometry(rt, rb, h, n)

export function bake(parts: readonly PartSpec[]): THREE.BufferGeometry {
  const out: THREE.BufferGeometry[] = []
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const c = new THREE.Color()
  for (const p of parts) {
    const g0 = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone()
    g0.deleteAttribute('uv')
    const s = p.scale ?? [1, 1, 1]
    const r = p.rot ?? [0, 0, 0]
    const a = p.at ?? [0, 0, 0]
    m.compose(new THREE.Vector3(a[0], a[1], a[2]), q.setFromEuler(e.set(r[0], r[1], r[2])), new THREE.Vector3(s[0], s[1], s[2]))
    g0.applyMatrix4(m)
    const n = g0.attributes.position.count
    const col = new Float32Array(n * 3)
    c.setHex(p.hex)
    for (let i = 0; i < n; i++) {
      col[i * 3] = c.r
      col[i * 3 + 1] = c.g
      col[i * 3 + 2] = c.b
    }
    g0.setAttribute('aCol', new THREE.BufferAttribute(col, 3))
    g0.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(p.part ?? 0), 1))
    g0.setAttribute('aEmit', new THREE.BufferAttribute(new Float32Array(n).fill(p.emit ?? 0), 1))
    out.push(g0)
    p.geo.dispose()
  }
  const merged = mergeGeometries(out)!
  for (const g of out) g.dispose()
  merged.computeBoundingSphere()
  return merged
}

const INK = 0x1d2433

function luohan(lo: boolean): THREE.BufferGeometry {
  const w = lo ? 12 : 18
  const h = lo ? 9 : 13
  return bake([
    { geo: sph(0.17, w, h), hex: 0x9a7434, at: [0, 0.17, 0], scale: [1, 0.94, 1] },
    // 细竖纹：四条压暗的经线
    ...[0, 1, 2, 3].map(i => ({ geo: new THREE.TorusGeometry(0.168, 0.006, 4, lo ? 16 : 24, Math.PI), hex: 0x7c5a26, at: [0, 0.17, 0] as const, rot: [0, (i * Math.PI) / 4, Math.PI / 2] as const, scale: [1, 0.94, 1] as const })),
    { geo: sph(0.022, 8, 6), hex: INK, at: [-0.058, 0.205, 0.148] },
    { geo: sph(0.022, 8, 6), hex: INK, at: [0.058, 0.205, 0.148] },
    { geo: sph(0.008, 6, 4), hex: 0xffffff, emit: 0.4, at: [-0.052, 0.214, 0.166] },
    { geo: sph(0.008, 6, 4), hex: 0xffffff, emit: 0.4, at: [0.064, 0.214, 0.166] },
    { geo: sph(0.03, 8, 6), hex: 0xf59a8c, at: [-0.1, 0.165, 0.128], scale: [1, 0.6, 0.5] },
    { geo: sph(0.03, 8, 6), hex: 0xf59a8c, at: [0.1, 0.165, 0.128], scale: [1, 0.6, 0.5] },
    { geo: new THREE.TorusGeometry(0.018, 0.005, 4, 10, Math.PI), hex: 0x3a2414, at: [0, 0.17, 0.165], rot: [0, 0, Math.PI] },
    { geo: cyl(0.011, 0.014, 0.06, 6), hex: 0x5c7a2a, at: [0, 0.345, 0] },
    { geo: sph(0.05, 10, 6), hex: 0x6f9a36, part: 1, at: [0.055, 0.375, 0], scale: [1.4, 0.22, 0.7], rot: [0, 0, 0.35] },
    { geo: sph(0.035, 8, 6), hex: 0x6b4f22, at: [-0.075, 0.022, 0.04], scale: [1, 0.55, 1.4] },
    { geo: sph(0.035, 8, 6), hex: 0x6b4f22, at: [0.075, 0.022, 0.04], scale: [1, 0.55, 1.4] },
  ])
}
const LUOHAN_RIG: PetRigSpec = { piv: [[0, 0.36, 0], [0, 0, 0], [0, 0, 0]], axis: [[0, 0, 1], [0, 0, 1], [0, 0, 1]] }

function cormorant(lo: boolean): THREE.BufferGeometry {
  const w = lo ? 12 : 16
  const h = lo ? 8 : 11
  const body = 0x262a31
  const wing = 0x2f2b25
  return bake([
    { geo: sph(0.12, w, h), hex: body, scale: [0.82, 0.78, 1.6] },
    { geo: sph(0.1, w, h), hex: 0x3a3a3c, at: [0, -0.03, 0.04], scale: [0.8, 0.6, 1.3] },
    { geo: cyl(0.04, 0.05, 0.13, 8), hex: body, at: [0, 0.07, 0.16], rot: [-0.9, 0, 0] },
    { geo: sph(0.07, w, h), hex: body, at: [0, 0.12, 0.23] },
    { geo: sph(0.034, 8, 6), hex: 0xf4efe6, at: [-0.042, 0.1, 0.25], scale: [0.6, 1, 1] },
    { geo: sph(0.034, 8, 6), hex: 0xf4efe6, at: [0.042, 0.1, 0.25], scale: [0.6, 1, 1] },
    { geo: sph(0.014, 6, 4), hex: 0x5ad06a, emit: 0.9, at: [-0.05, 0.14, 0.26] },
    { geo: sph(0.014, 6, 4), hex: 0x5ad06a, emit: 0.9, at: [0.05, 0.14, 0.26] },
    { geo: cyl(0.005, 0.02, 0.13, 6), hex: 0xf2b630, at: [0, 0.11, 0.35], rot: [Math.PI / 2, 0, 0] },
    { geo: sph(0.012, 6, 4), hex: 0x4a3418, at: [0, 0.105, 0.415] },
    // 渔家系的红绳
    { geo: new THREE.TorusGeometry(0.046, 0.01, 5, 14), hex: 0xc8282e, emit: 0.2, at: [0, 0.075, 0.17], rot: [-0.7, 0, 0] },
    // 翅膀（零件 1 左 / 2 右）与尾（零件 3）
    { geo: sph(0.12, 12, 6), hex: wing, part: 1, at: [-0.15, 0.04, 0.0], scale: [1.25, 0.14, 0.95] },
    { geo: sph(0.12, 12, 6), hex: wing, part: 2, at: [0.15, 0.04, 0.0], scale: [1.25, 0.14, 0.95] },
    { geo: sph(0.08, 10, 6), hex: 0x1b1d22, part: 3, at: [0, 0.0, -0.25], scale: [0.7, 0.12, 1.3] },
  ])
}
const CORMORANT_RIG: PetRigSpec = {
  piv: [[-0.06, 0.04, 0], [0.06, 0.04, 0], [0, 0.0, -0.16]],
  axis: [[0, 0, 1], [0, 0, 1], [1, 0, 0]],
}

function koi(lo: boolean): THREE.BufferGeometry {
  const w = lo ? 14 : 20
  const h = lo ? 9 : 13
  const white = 0xfff6ea
  const red = 0xf04a30
  const gold = 0xffc13c
  return bake([
    { geo: sph(0.12, w, h), hex: white, scale: [0.82, 0.9, 3.1] },
    // 红斑（略鼓出体表）
    { geo: sph(0.09, w, h), hex: red, at: [0, 0.05, 0.16], scale: [0.86, 0.62, 1.6] },
    { geo: sph(0.08, w, h), hex: red, at: [0.01, 0.045, -0.1], scale: [0.86, 0.6, 1.5] },
    { geo: sph(0.05, 10, 8), hex: red, at: [0, 0.055, 0.31], scale: [0.95, 0.6, 1] },
    { geo: sph(0.02, 8, 6), hex: INK, at: [-0.072, 0.035, 0.29] },
    { geo: sph(0.02, 8, 6), hex: INK, at: [0.072, 0.035, 0.29] },
    { geo: sph(0.008, 6, 4), hex: 0xffffff, emit: 0.5, at: [-0.08, 0.043, 0.3] },
    { geo: sph(0.008, 6, 4), hex: 0xffffff, emit: 0.5, at: [0.08, 0.043, 0.3] },
    { geo: cyl(0.004, 0.006, 0.09, 4), hex: gold, emit: 0.6, at: [-0.035, -0.025, 0.39], rot: [1.2, 0, 0.4] },
    { geo: cyl(0.004, 0.006, 0.09, 4), hex: gold, emit: 0.6, at: [0.035, -0.025, 0.39], rot: [1.2, 0, -0.4] },
    // 金背鳍
    { geo: sph(0.1, 12, 6), hex: gold, emit: 0.7, at: [0, 0.12, 0.02], scale: [0.12, 0.62, 1.9] },
    // 胸鳍（零件 1 左 / 2 右）
    { geo: sph(0.07, 10, 6), hex: gold, emit: 0.6, part: 1, at: [-0.11, -0.05, 0.15], scale: [1.3, 0.14, 0.9] },
    { geo: sph(0.07, 10, 6), hex: gold, emit: 0.6, part: 2, at: [0.11, -0.05, 0.15], scale: [1.3, 0.14, 0.9] },
    // 尾鳍双叶（零件 3，左右摆）
    { geo: sph(0.1, 12, 8), hex: 0xf8794a, emit: 0.55, part: 3, at: [0, 0.07, -0.47], scale: [0.1, 1.05, 1.5], rot: [0.62, 0, 0] },
    { geo: sph(0.1, 12, 8), hex: 0xf8794a, emit: 0.55, part: 3, at: [0, -0.06, -0.47], scale: [0.1, 1.05, 1.5], rot: [-0.62, 0, 0] },
    { geo: sph(0.05, 8, 6), hex: white, part: 3, at: [0, 0, -0.35], scale: [0.7, 0.8, 1.4] },
  ])
}
const KOI_RIG: PetRigSpec = {
  piv: [[-0.07, -0.05, 0.15], [0.07, -0.05, 0.15], [0, 0, -0.3]],
  axis: [[0, 0, 1], [0, 0, 1], [0, 1, 0]],
}

export interface PetMesh {
  readonly mesh: THREE.Mesh
  readonly kind: PetKind
  /** 三个零件的转角（弧度）。 */
  setAngles(a1: number, a2: number, a3: number): void
  setLight(sun: THREE.Vector3, night: number): void
  dispose(): void
}

export interface PetKit {
  make(kind: PetKind): PetMesh
  /** 每款三角形数（验收用）。 */
  triangles(kind: PetKind): number
  dispose(): void
}

export function createPetKit(lo: boolean): PetKit {
  const geos = new Map<PetKind, THREE.BufferGeometry>()
  const rigs: Record<PetKind, PetRigSpec> = { 'pet-luohan': LUOHAN_RIG, 'pet-cormorant': CORMORANT_RIG, 'pet-koi': KOI_RIG }
  const build: Record<PetKind, (lo: boolean) => THREE.BufferGeometry> = { 'pet-luohan': luohan, 'pet-cormorant': cormorant, 'pet-koi': koi }
  const geoOf = (k: PetKind) => {
    let g = geos.get(k)
    if (!g) {
      g = build[k](lo)
      geos.set(k, g)
    }
    return g
  }
  const base = new THREE.ShaderMaterial({
    name: 'mld-wear-pet',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uPiv: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
      uAxis: { value: [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)] },
      uAng: { value: [0, 0, 0] },
      uLight: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
      uDark: { value: 0 },
    },
  })
  return {
    make(kind) {
      const rig = rigs[kind]
      const mat = base.clone()
      const u = mat.uniforms
      // clone 对数组只做浅拷贝：支点 / 转轴换成本只自己的向量，别和别款共用
      u.uPiv!.value = rig.piv.map(v => new THREE.Vector3(v[0], v[1], v[2]))
      u.uAxis!.value = rig.axis.map(v => new THREE.Vector3(v[0], v[1], v[2]).normalize())
      u.uAng!.value = [0, 0, 0]
      const mesh = new THREE.Mesh(geoOf(kind), mat)
      mesh.name = `mld-wear-${kind}`
      mesh.frustumCulled = true
      return {
        mesh,
        kind,
        setAngles(a1, a2, a3) {
          const a = u.uAng!.value as number[]
          a[0] = a1
          a[1] = a2
          a[2] = a3
        },
        setLight(sun, night) {
          ;(u.uLight!.value as THREE.Vector3).copy(sun)
          u.uDark!.value = night
        },
        dispose() {
          mat.dispose()
        },
      }
    },
    triangles: kind => geoOf(kind).attributes.position.count / 3,
    dispose() {
      for (const g of geos.values()) g.dispose()
      geos.clear()
      base.dispose()
    },
  }
}
