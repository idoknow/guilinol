/**
 * 笑满天正午「大太阳」眩光：两张相机朝向面片，顶点着色器按 cameraPosition + 天穹太阳方向（skySunDir）定位，CPU 每帧只写 4 个 uniform。
 *
 * uniform 名带 Glare 前缀：园区会给场景材质统一挂 uSun 等大气 uniform，同名会被顶掉。
 * - core（深度测试，放在远裁剪面内侧）：白金日核 + 大光晕 + 慢转光芒；太阳被建筑 / 设施挡住时整块跟着被挡掉；
 * - veil（不做深度测试，低强度）：暖色镜头眩光溢到前景上，太阳在画面边缘外也「晃眼」。
 *
 * 强度 = preset.sunGlare（日轨只在正午附近 > 0）；< 0.01 时整组隐藏，不占 draw call。
 * 不新增循环：festival-mood applyFrame 里 sync；面片挂在 festival-mood 的 group 下，随 ledger 一起释放。
 */
import * as THREE from 'three'

/** core 面片半张角（度）、veil 面片半张角（度）。 */
const CORE_HALF = 24
const VEIL_HALF = 55

const VERT = /* glsl */ `
uniform vec4 uGlareSun; // xyz = 太阳方向（世界），w = 面片距离
uniform float uGlareHalf; // tan(半张角)
varying vec2 vUv;
void main() {
  vUv = position.xy;
  vec4 mv = viewMatrix * vec4(cameraPosition + uGlareSun.xyz * uGlareSun.w, 1.0);
  mv.xy += position.xy * uGlareHalf * uGlareSun.w;
  gl_Position = projectionMatrix * mv;
}`

const CORE_FRAG = /* glsl */ `
uniform vec2 uGlareK; // x = 强度，y = 时间（秒）
varying vec2 vUv;
void main() {
  float r = length(vUv);
  float th = r * ${CORE_HALF.toFixed(1)};
  float a = atan(vUv.y, vUv.x);
  float core = 1.0 - smoothstep(1.3, 1.9, th);
  float bloom = exp(-th / 1.6) * 0.95 + exp(-th / 5.5) * 0.42;
  float rays = pow(0.5 + 0.5 * cos(a * 14.0 + uGlareK.y * 0.04), 20.0) * 0.55
    + pow(0.5 + 0.5 * cos(a * 9.0 - uGlareK.y * 0.027 + 1.7), 28.0) * 0.45
    + pow(0.5 + 0.5 * cos(a * 23.0 + 0.6), 40.0) * 0.25;
  rays *= exp(-th / 9.0) * smoothstep(1.2, 3.5, th);
  float edge = 1.0 - smoothstep(0.82, 1.0, r);
  vec3 c = vec3(1.0, 0.98, 0.9) * core * 1.8 + vec3(1.0, 0.8, 0.42) * bloom + vec3(1.0, 0.88, 0.58) * rays * 0.5;
  gl_FragColor = vec4(c * uGlareK.x * edge, 1.0);
}`

const VEIL_FRAG = /* glsl */ `
uniform vec2 uGlareK;
varying vec2 vUv;
void main() {
  float r = length(vUv);
  float th = r * ${VEIL_HALF.toFixed(1)};
  float g = exp(-th / 7.0) * 0.2 + exp(-th / 22.0) * 0.11;
  gl_FragColor = vec4(vec3(1.0, 0.8, 0.42) * g * uGlareK.x * (1.0 - smoothstep(0.8, 1.0, r)), 1.0);
}`

export interface SunGlarePreset {
  readonly sunGlare: number
  readonly skySunDir: readonly [number, number, number] | readonly number[]
}

export interface SunGlare {
  readonly holder: THREE.Group
  /** 每帧（applyFrame）调：写方向 / 距离 / 强度；强度 ≈ 0 或 p 为空时隐藏。 */
  sync(p: SunGlarePreset | null, camera: THREE.Camera, t: number): void
}

export function createSunGlare(group: THREE.Group): SunGlare {
  const geo = new THREE.PlaneGeometry(2, 2)
  const sun = {value: new THREE.Vector4(0, 1, 0, 100)}
  const k = {value: new THREE.Vector2()}
  const make = (name: string, half: number, frag: string, depthTest: boolean, order: number) => {
    const mat = new THREE.ShaderMaterial({
      name,
      vertexShader: VERT,
      fragmentShader: frag,
      uniforms: {uGlareSun: sun, uGlareK: k, uGlareHalf: {value: Math.tan((half * Math.PI) / 180)}},
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest,
      toneMapped: false,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = name
    mesh.frustumCulled = false
    mesh.renderOrder = order
    return mesh
  }
  const holder = new THREE.Group()
  holder.name = 'mld-sun-glare'
  holder.visible = false
  holder.add(
    make('mld-sun-glare-core', CORE_HALF, CORE_FRAG, true, 20),
    make('mld-sun-glare-veil', VEIL_HALF, VEIL_FRAG, false, 21),
  )
  group.add(holder)
  return {
    holder,
    sync(p, camera, t) {
      const g = p ? p.sunGlare : 0
      holder.visible = g > 0.01
      if (!holder.visible || !p) return
      const far = (camera as THREE.PerspectiveCamera).far || 1000
      sun.value.set(p.skySunDir[0], p.skySunDir[1], p.skySunDir[2], 0).normalize()
      sun.value.w = far * 0.9
      k.value.set(g, t)
    },
  }
}
