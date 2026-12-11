/**
 * 轰天雷 V4 · 落底「轰」的气炮扬尘（唯一视效）：座架底下一圈土黄烟团往外翻，1.4 s 散尽。不发光、不常驻。
 *
 * - 一个 THREE.Points（两档 0 Mesh，守 night-lamp 单测「移动档 1 个网格」），自带圆点 shader（uniform 带 uHtlDust 前缀，不撞 atmo 名）。
 * - 池子 = 3 下 × 每下颗数（桌面 28 / 移动 12）；没在飘的时候 drawRange = 0，不画。
 * - 抖动用下标哈希，不用 全局随机数。
 */
import * as THREE from 'three'

export interface HtlDust {
  readonly group: THREE.Object3D
  /** 在 (x, y, z)（园区局部）喷一圈，power 0..1。 */
  burst(x: number, y: number, z: number, power: number): void
  step(dt: number, night: number): void
  stats(): { readonly meshes: number; readonly points: number; readonly live: number }
  reset(): void
  dispose(): void
}

const LIFE_S = 1.4
const hash = (i: number, s: number) => {
  const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453
  return x - Math.floor(x)
}

const VERT = /* glsl */ `
attribute float aHtlDustA;
attribute float aHtlDustS;
uniform float uHtlDustPx;
varying float vHtlDustA;
void main() {
  vHtlDustA = aHtlDustA;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aHtlDustS * uHtlDustPx / max(0.5, -mv.z);
}`
const FRAG = /* glsl */ `
uniform vec3 uHtlDustC;
varying float vHtlDustA;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = vHtlDustA * (1.0 - smoothstep(0.45, 1.0, r));
  if (a < 0.01) discard;
  gl_FragColor = vec4(uHtlDustC, a);
}`

export function createHtlDust(mobile: boolean): HtlDust {
  const per = mobile ? 12 : 28
  const N = per * 3
  const pos = new Float32Array(N * 3)
  const alpha = new Float32Array(N)
  const size = new Float32Array(N)
  const vel = new Float32Array(N * 3)
  const age = new Float32Array(N).fill(LIFE_S)
  const s0 = new Float32Array(N)
  const geo = new THREE.BufferGeometry()
  const pa = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const aa = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage)
  const sa = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', pa)
  geo.setAttribute('aHtlDustA', aa)
  geo.setAttribute('aHtlDustS', sa)
  geo.setDrawRange(0, 0)
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  const base = new THREE.Color(0xd9c39c)
  const mat = new THREE.ShaderMaterial({
    name: 'west.htl-dust',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { uHtlDustPx: { value: 600 }, uHtlDustC: { value: base.clone() } },
    transparent: true,
    depthWrite: false,
  })
  const pts = new THREE.Points(geo, mat)
  pts.name = 'west.htl-dust'
  pts.frustumCulled = false
  pts.visible = false
  const _sz = new THREE.Vector2()
  pts.onBeforeRender = (r, _s, cam) => {
    const fov = (cam as THREE.PerspectiveCamera).fov ?? 50
    r.getDrawingBufferSize(_sz)
    mat.uniforms.uHtlDustPx!.value = _sz.y / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2))
  }
  let next = 0
  let live = 0
  let bursts = 0

  return {
    group: pts,
    burst(x, y, z, power) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return
      const p = Math.max(0.2, Math.min(1, Number.isFinite(power) ? power : 1))
      bursts++
      for (let j = 0; j < per; j++) {
        const i = next
        next = (next + 1) % N
        const a = ((j + hash(j, bursts) * 0.6) / per) * Math.PI * 2
        const r = 2.3 + hash(j, bursts + 7) * 0.5
        pos[i * 3] = x + Math.cos(a) * r
        pos[i * 3 + 1] = y + hash(j, bursts + 3) * 0.4
        pos[i * 3 + 2] = z + Math.sin(a) * r
        const v = (2.2 + hash(j, bursts + 11) * 1.6) * p
        vel[i * 3] = Math.cos(a) * v
        vel[i * 3 + 1] = (0.4 + hash(j, bursts + 13) * 0.9) * p
        vel[i * 3 + 2] = Math.sin(a) * v
        age[i] = 0
        s0[i] = (0.9 + hash(j, bursts + 17) * 0.7) * (0.6 + 0.4 * p)
      }
      live = 0
      for (let i = 0; i < N; i++) if (age[i]! < LIFE_S) live++
      pts.visible = true
    },
    step(dt, night) {
      if (!pts.visible) return
      const d = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0
      const drag = Math.exp(-d * 2.6)
      live = 0
      let hi = 0
      for (let i = 0; i < N; i++) {
        if (age[i]! >= LIFE_S) {
          alpha[i] = 0
          continue
        }
        age[i] = age[i]! + d
        const u = Math.min(1, age[i]! / LIFE_S)
        vel[i * 3] = vel[i * 3]! * drag
        vel[i * 3 + 1] = vel[i * 3 + 1]! * drag - 0.15 * d
        vel[i * 3 + 2] = vel[i * 3 + 2]! * drag
        pos[i * 3] = pos[i * 3]! + vel[i * 3]! * d
        pos[i * 3 + 1] = pos[i * 3 + 1]! + vel[i * 3 + 1]! * d
        pos[i * 3 + 2] = pos[i * 3 + 2]! + vel[i * 3 + 2]! * d
        size[i] = s0[i]! * (1 + 1.6 * u)
        alpha[i] = 0.55 * (1 - u) * (1 - u) * Math.min(1, u * 12)
        live++
        hi = i + 1
      }
      const c = mat.uniforms.uHtlDustC!.value as THREE.Color
      c.copy(base).multiplyScalar(1 - 0.6 * (Number.isFinite(night) ? Math.max(0, Math.min(1, night)) : 0))
      geo.setDrawRange(0, hi)
      pa.needsUpdate = true
      aa.needsUpdate = true
      sa.needsUpdate = true
      if (live === 0) pts.visible = false
    },
    stats() {
      return { meshes: 0, points: N, live }
    },
    reset() {
      age.fill(LIFE_S)
      alpha.fill(0)
      live = 0
      geo.setDrawRange(0, 0)
      pts.visible = false
    },
    dispose() {
      pts.removeFromParent()
      geo.dispose()
      mat.dispose()
    },
  }
}
