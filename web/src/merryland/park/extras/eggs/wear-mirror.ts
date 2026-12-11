/**
 * 「象山水月」脚下水镜（L1）：所有戴传世环绕的人共用一个 InstancedMesh = 1 次 DC。
 *
 * - 贴地一块直径 3.4 m 的圆：浅蓝水面、三道外扩水纹、倒映一弯金色新月、外圈金色虚线边（领域感，白天石地上也看得清）；
 * - 只在片元里画，没有贴图；每人一个实例（位置 + 相位 + 透明度），封顶同常驻格（WEAR_CAP.orbits）。
 */
import * as THREE from 'three'

const VERT = /* glsl */ `
attribute vec2 aInfo;
varying vec2 vUv;
varying vec2 vInfo;
void main() {
  vUv = uv;
  vInfo = aInfo;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
}
`

const FRAG = /* glsl */ `
uniform float uClock;
uniform float uDark;
varying vec2 vUv;
varying vec2 vInfo;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length( p );
  if ( r > 1.0 || vInfo.y <= 0.0 ) discard;
  float t = uClock * 0.42 + vInfo.x;
  // 三道外扩水纹
  float ring = 0.0;
  for ( int k = 0; k < 3; k++ ) {
    float ph = fract( t + float( k ) / 3.0 );
    float w = 0.028 + 0.03 * ph;
    ring += smoothstep( w, 0.0, abs( r - ph * 0.92 ) ) * ( 1.0 - ph * 0.85 );
  }
  // 水面：中心亮、往外淡
  float base = ( 1.0 - smoothstep( 0.35, 0.95, r ) ) * 0.36;
  vec3 col = mix( vec3( 0.5, 0.74, 0.9 ), vec3( 0.86, 0.94, 1.0 ), 1.0 - r );
  float a = base;
  col = mix( col, vec3( 1.0 ), clamp( ring, 0.0, 1.0 ) * 0.85 );
  a = max( a, ring * 0.8 );
  // 外圈金色虚线边，慢转
  float ang = atan( p.y, p.x );
  float dash = step( 0.42, fract( ang * 3.8197 + uClock * 0.12 ) );
  float rim = smoothstep( 0.022, 0.0, abs( r - 0.95 ) ) * dash;
  col = mix( col, vec3( 0.95, 0.76, 0.3 ), rim );
  a = max( a, rim * 0.95 );
  // 倒映新月（随水纹微微晃）
  vec2 q = p - vec2( 0.0, 0.02 ) + vec2( sin( uClock * 1.3 + vInfo.x ) * 0.012, 0.0 );
  float cres = max( length( q ) - 0.2, -( length( q - vec2( 0.075, 0.06 ) ) - 0.16 ) );
  float moon = smoothstep( 0.02, 0.0, cres );
  col = mix( col, vec3( 1.0, 0.86, 0.48 ), moon );
  a = max( a, moon * 0.95 );
  a *= vInfo.y;
  if ( a < 0.01 ) discard;
  col *= 1.0 + uDark * 0.6;
  gl_FragColor = vec4( col, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export interface MirrorDiscs {
  readonly mesh: THREE.InstancedMesh
  /** 第 i 个实例摆到 (x, y, z)，seed 错相位，a 透明度（0 = 藏）。 */
  set(i: number, x: number, y: number, z: number, seed: number, a: number): void
  /** 这一帧用到第几个（之后的不画）。 */
  commit(count: number, t: number, night: number): void
  dispose(): void
}

export function createMirrorDiscs(cap: number): MirrorDiscs {
  const g = new THREE.PlaneGeometry(3.4, 3.4)
  g.rotateX(-Math.PI / 2)
  const info = new Float32Array(cap * 2)
  const infoAttr = new THREE.InstancedBufferAttribute(info, 2).setUsage(THREE.DynamicDrawUsage)
  g.setAttribute('aInfo', infoAttr)
  const uniforms = { uClock: { value: 0 }, uDark: { value: 0 } }
  const mat = new THREE.ShaderMaterial({
    name: 'mld-wear-mirror',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
  const mesh = new THREE.InstancedMesh(g, mat, cap)
  mesh.name = 'mld-wear-mirror'
  mesh.frustumCulled = false
  mesh.renderOrder = 6
  mesh.count = 0
  mesh.visible = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const m = new THREE.Matrix4()
  return {
    mesh,
    set(i, x, y, z, seed, a) {
      if (i < 0 || i >= cap) return
      m.makeTranslation(x, y + 0.03, z)
      mesh.setMatrixAt(i, m)
      info[i * 2] = seed
      info[i * 2 + 1] = a
    },
    commit(count, t, night) {
      mesh.count = Math.max(0, Math.min(cap, count))
      mesh.visible = mesh.count > 0
      uniforms.uClock.value = t
      uniforms.uDark.value = night
      if (mesh.visible) {
        mesh.instanceMatrix.needsUpdate = true
        infoAttr.needsUpdate = true
      }
    },
    dispose() {
      g.dispose()
      mat.dispose()
    },
  }
}
