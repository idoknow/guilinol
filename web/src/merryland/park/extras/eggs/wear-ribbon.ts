/**
 * 「绣球彩绸」飘带（L1）：一条 Verlet 绳 + 一条带子网格 = 1 次 DC。
 *
 * - 绳头挂在后背，绳身近乎失重（像仙子披帛）：走起来顺着身后飘成长 S，停下来浮在身后波浪翻卷，永不拖地；
 * - 带子沿绳铺开，宽度方向随长度扭转（像舞绸翻面）；红绸金边、中线绣一串金点，尾梢渐隐；
 * - 只在 CPU 写 N 个点（桌面 26 / 手机 18），三角形 2(N-1)。
 */
import * as THREE from 'three'

const VERT = /* glsl */ `
attribute vec2 aUv;
attribute float aShade;
varying vec2 vUv;
varying float vSh;
void main() {
  vUv = aUv;
  vSh = aShade;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uAccent;
uniform float uDark;
uniform float uClock;
varying vec2 vUv;
varying float vSh;
void main() {
  float across = abs( vUv.y * 2.0 - 1.0 );
  vec3 c = mix( uColor, uColor * 0.78, vUv.x );
  // 金边
  c = mix( c, uAccent, smoothstep( 0.72, 0.86, across ) );
  // 中线一串金点（绣纹），沿带子缓缓流动
  float dots = smoothstep( 0.32, 0.12, length( vec2( fract( vUv.x * 11.0 - uClock * 0.6 ) - 0.5, ( vUv.y - 0.5 ) * 2.2 ) ) );
  c = mix( c, uAccent, dots * 0.85 );
  c *= vSh;
  c += uAccent * uDark * 0.18 * ( smoothstep( 0.72, 0.86, across ) + dots );
  float a = 1.0 - smoothstep( 0.72, 1.0, vUv.x );
  gl_FragColor = vec4( c, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export interface Ribbon {
  readonly mesh: THREE.Mesh
  /** 尾梢位置（挂绣球）。 */
  readonly tail: THREE.Vector3
  readonly n: number
  /** 第 i 个绳点。 */
  point(i: number, out: THREE.Vector3): THREE.Vector3
  /** 把整条绳摆到挂点（刚出现 / 传送后，防一帧拉成长线）。 */
  reset(x: number, y: number, z: number): void
  /** ax/ay/az 挂点（后背），bx/bz 身后方向（单位向量），floor 地面高度，t 时间，seed 每人错相位。 */
  step(dt: number, ax: number, ay: number, az: number, bx: number, bz: number, floor: number, t: number, seed: number, night: number): void
  dispose(): void
}

export function createRibbon(lo: boolean, color: number, accent: number): Ribbon {
  const N = lo ? 18 : 26
  const SEG = 3.0 / (N - 1)
  const W = 0.2
  const P = new Float32Array(N * 3)
  const Q = new Float32Array(N * 3)
  const pos = new Float32Array(N * 2 * 3)
  const shade = new Float32Array(N * 2).fill(1)
  const uv = new Float32Array(N * 2 * 2)
  for (let i = 0; i < N; i++) {
    uv[i * 4] = i / (N - 1)
    uv[i * 4 + 1] = 0
    uv[i * 4 + 2] = i / (N - 1)
    uv[i * 4 + 3] = 1
  }
  const idx: number[] = []
  for (let i = 0; i < N - 1; i++) {
    const a = i * 2
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
  }
  const g = new THREE.BufferGeometry()
  const pAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const sAttr = new THREE.BufferAttribute(shade, 1).setUsage(THREE.DynamicDrawUsage)
  g.setAttribute('position', pAttr)
  g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2))
  g.setAttribute('aShade', sAttr)
  g.setIndex(idx)
  const uniforms = {
    uColor: { value: new THREE.Color(color) },
    uAccent: { value: new THREE.Color(accent) },
    uDark: { value: 0 },
    uClock: { value: 0 },
  }
  const mat = new THREE.ShaderMaterial({
    name: 'mld-wear-ribbon',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  })
  const mesh = new THREE.Mesh(g, mat)
  mesh.name = 'mld-wear-ribbon'
  mesh.frustumCulled = false
  mesh.renderOrder = 8
  const tail = new THREE.Vector3()
  const dir = new THREE.Vector3()
  const side = new THREE.Vector3()
  const nrm = new THREE.Vector3()
  const UP = new THREE.Vector3(0, 1, 0)

  const reset = (x: number, y: number, z: number) => {
    for (let i = 0; i < N; i++) {
      const k = i * 3
      P[k] = Q[k] = x
      P[k + 1] = Q[k + 1] = y - i * SEG * 0.35
      P[k + 2] = Q[k + 2] = z
    }
  }
  reset(0, 0, 0)

  return {
    mesh,
    tail,
    n: N,
    point(i, out) {
      const k = Math.max(0, Math.min(N - 1, i)) * 3
      return out.set(P[k]!, P[k + 1]!, P[k + 2]!)
    },
    reset,
    step(dt, ax, ay, az, bx, bz, floor, t, seed, night) {
      const h = Math.min(Math.max(dt, 1 / 240), 1 / 30)
      uniforms.uDark.value = night
      uniforms.uClock.value = t
      // 离挂点太远（传送 / 刚出现）：整条重摆
      if (Math.hypot(P[0]! - ax, P[2]! - az) > 4) reset(ax, ay, az)
      // Verlet：近乎失重（越往尾越轻），空气阻力把它留在身后；身后一股微风 + 沿绸传下去的波浪（上下翻、左右摆）
      const sx0 = -bz
      const sz0 = bx
      for (let i = 1; i < N; i++) {
        const k = i * 3
        const u = i / (N - 1)
        const wave = Math.sin(t * 2.6 - i * 0.42 + seed)
        const sway = Math.sin(t * 1.7 - i * 0.3 + seed * 1.9)
        const back = 1.5 * u
        const wx = bx * back + sx0 * sway * 1.6 * u
        const wz = bz * back + sz0 * sway * 1.6 * u
        const wy = wave * 3.2 * u - 1.1 + 0.95 * u
        const x = P[k]!
        const y = P[k + 1]!
        const z = P[k + 2]!
        const damp = 0.93
        P[k] = x + (x - Q[k]!) * damp + wx * h * h
        P[k + 1] = y + (y - Q[k + 1]!) * damp + wy * h * h
        P[k + 2] = z + (z - Q[k + 2]!) * damp + wz * h * h
        Q[k] = x
        Q[k + 1] = y
        Q[k + 2] = z
      }
      P[0] = Q[0] = ax
      P[1] = Q[1] = ay
      P[2] = Q[2] = az
      for (let it = 0; it < 4; it++) {
        for (let i = 0; i < N - 1; i++) {
          const a = i * 3
          const b = a + 3
          const dx = P[b]! - P[a]!
          const dy = P[b + 1]! - P[a + 1]!
          const dz = P[b + 2]! - P[a + 2]!
          const d = Math.hypot(dx, dy, dz) || 1e-6
          const diff = (d - SEG) / d
          if (i === 0) {
            P[b] = P[b]! - dx * diff
            P[b + 1] = P[b + 1]! - dy * diff
            P[b + 2] = P[b + 2]! - dz * diff
          } else {
            P[a] = P[a]! + dx * diff * 0.5
            P[a + 1] = P[a + 1]! + dy * diff * 0.5
            P[a + 2] = P[a + 2]! + dz * diff * 0.5
            P[b] = P[b]! - dx * diff * 0.5
            P[b + 1] = P[b + 1]! - dy * diff * 0.5
            P[b + 2] = P[b + 2]! - dz * diff * 0.5
          }
        }
        for (let i = 1; i < N; i++) if (P[i * 3 + 1]! < floor + 0.3) P[i * 3 + 1] = floor + 0.3
      }
      // 带子：沿绳的切线，宽度方向绕切线扭转
      for (let i = 0; i < N; i++) {
        const k = i * 3
        const a = Math.max(0, i - 1) * 3
        const b = Math.min(N - 1, i + 1) * 3
        dir.set(P[b]! - P[a]!, P[b + 1]! - P[a + 1]!, P[b + 2]! - P[a + 2]!).normalize()
        side.crossVectors(dir, UP)
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
        side.normalize()
        nrm.crossVectors(side, dir)
        const tw = Math.sin(i * 0.32 - t * 2.4 + seed) * 1.25
        const cs = Math.cos(tw)
        const sn = Math.sin(tw)
        const sx = side.x * cs + nrm.x * sn
        const sy = side.y * cs + nrm.y * sn
        const sz = side.z * cs + nrm.z * sn
        const w = W * (1 - 0.35 * (i / (N - 1)))
        const o = i * 6
        pos[o] = P[k]! - sx * w * 0.5
        pos[o + 1] = P[k + 1]! - sy * w * 0.5
        pos[o + 2] = P[k + 2]! - sz * w * 0.5
        pos[o + 3] = P[k]! + sx * w * 0.5
        pos[o + 4] = P[k + 1]! + sy * w * 0.5
        pos[o + 5] = P[k + 2]! + sz * w * 0.5
        // 翻到侧面时压暗：做出丝绸翻面的明暗
        const lit = 0.62 + 0.38 * Math.abs(cs)
        shade[i * 2] = lit
        shade[i * 2 + 1] = lit
      }
      pAttr.needsUpdate = true
      sAttr.needsUpdate = true
      tail.set(P[(N - 1) * 3]!, P[(N - 1) * 3 + 1]!, P[(N - 1) * 3 + 2]!)
    },
    dispose() {
      g.dispose()
      mat.dispose()
    },
  }
}
