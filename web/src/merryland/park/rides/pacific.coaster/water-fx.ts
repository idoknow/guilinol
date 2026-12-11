/**
 * 破浪过山车「热带珊瑚礁 / 荧光蓝眼泪」湖湾自定义 Shader 水面（1 DC）。
 *
 * - 覆盖湖湾 x∈[122,170]、z∈[35,67]， sits WATER_Y + 0.035（polygonOffset 防 Z-fighting）。
 * - 顶点属性 aWater：waterMask 采样 + 矩形边缘 4 m 软羽化，100% 贴合湖岸零硬切边。
 * - 白天马尔代夫翡翠珊瑚海（卡通 3 阶量化 + 双层焦散 + 拍岸奶油白沫 + 碎金高光），
 *   夜晚深海靛青 + 纯正冰青荧光蓝眼泪（绝不发紫）+ 火把暖橘柔光。
 * - 列车双破浪点实时环形泡沫冲击波（3.5 s 扩散 2→14 m 双环）+ 湖心 Fever 七彩棱镜 + 车底 V 字尾流。
 */
import * as THREE from 'three'
import { atmo } from '../../../../look/time'
import type { MldTier } from '../../core/types.ts'
import { WATER_Y, isWaterAt } from '../../terrain.ts'

/** 湖湾矩形（世界系米）。 */
export const WATER_BAY = { x0: 122, x1: 170, z0: 35, z1: 67 } as const
export const WATER_FX_LIFT = 0.035
/** 首降 / 湖心破浪点（triggerSplash 缺省参考，实际坐标由调用方传入）。 */
export const SPLASH_SPOTS: readonly (readonly [number, number])[] = [[131.4, 50], [145.5, 57.7]]
/** 冲击波寿命（s）与扩散半径（m）。 */
const SPLASH_LIFE_S = 3.5
const SPLASH_R0 = 2
const SPLASH_R1 = 14

/** 昼夜色板（sRGB hex，集中精调；蓝眼泪必须是纯海洋发光藻青碧，不许偏紫）。 */
export const WATER_PALETTE = {
  dayShallow: 0x2ae8d4,
  dayDeep: 0x0f8ac8,
  foam: 0xf8fdfb,
  nightDeep: 0x09243c,
  nightGlow: 0x26fff4,
  torchWarm: 0xff9a3a,
} as const

const smooth01 = (x: number) => {
  const t = Math.max(0, Math.min(1, x))
  return t * t * (3 - 2 * t)
}

function buildBayGeometry(segX: number, segZ: number, mask: (x: number, z: number) => boolean): THREE.BufferGeometry {
  const { x0, x1, z0, z1 } = WATER_BAY
  const nx = segX + 1
  const nz = segZ + 1
  const pos = new Float32Array(nx * nz * 3)
  const uv = new Float32Array(nx * nz * 2)
  const water = new Float32Array(nx * nz)
  const idx: number[] = []
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i
      const x = x0 + ((x1 - x0) * i) / segX
      const z = z0 + ((z1 - z0) * j) / segZ
      pos[k * 3] = x
      pos[k * 3 + 1] = 0
      pos[k * 3 + 2] = z
      uv[k * 2] = i / segX
      uv[k * 2 + 1] = j / segZ
      // 5 点采样平滑岸线 + 矩形边缘 4 m 径向软羽化
      let m = mask(x, z) ? 1 : 0
      m += mask(x - 0.9, z) ? 1 : 0
      m += mask(x + 0.9, z) ? 1 : 0
      m += mask(x, z - 0.9) ? 1 : 0
      m += mask(x, z + 0.9) ? 1 : 0
      const edge = Math.min(x - x0, x1 - x, z - z0, z1 - z)
      water[k] = (m / 5) * smooth01(edge / 4)
    }
  }
  for (let j = 0; j < segZ; j++) {
    for (let i = 0; i < segX; i++) {
      const a = j * nx + i
      const b = a + 1
      const c = a + nx
      const d = c + 1
      idx.push(a, c, b, b, c, d)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geo.setAttribute('aWater', new THREE.BufferAttribute(water, 1))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  geo.computeBoundingSphere()
  return geo
}

const VERT = /* glsl */ `
  attribute float aWater;
  uniform float uTime;
  uniform vec4 uSplash1;
  uniform vec4 uSplash2;
  varying float vWater;
  varying vec3 vWorld;
  #include <fog_pars_vertex>
  float splashBump(vec2 p, vec4 s) {
    if (s.w <= 0.0 || s.z < 0.0 || s.z >= ${SPLASH_LIFE_S.toFixed(1)}) return 0.0;
    float d = distance(p, s.xy);
    return exp(-d * d * 0.22) * exp(-s.z * 1.7) * s.w * 0.07;
  }
  void main() {
    vWater = aWater;
    vec3 p = position;
    vec2 q = p.xz;
    float lift = sin(q.x * 0.55 + uTime * 1.35) * cos(q.y * 0.62 - uTime * 1.05) * 0.032
               + sin(dot(q, vec2(0.31, 0.47)) * 1.7 - uTime * 1.9) * 0.02;
    lift += splashBump(q, uSplash1) + splashBump(q, uSplash2);
    p.y += lift * smoothstep(0.0, 0.25, aWater);
    vec3 transformed = p;
    vec4 wp = modelMatrix * vec4(transformed, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform float uRainbow;
  uniform vec4 uSplash1;
  uniform vec4 uSplash2;
  uniform vec4 uWake;
  uniform vec2 uWakeDir;
  uniform vec3 uShallow;
  uniform vec3 uDeep;
  uniform vec3 uFoam;
  uniform vec3 uNightDeep;
  uniform vec3 uNightGlow;
  uniform vec3 uTorchWarm;
  uniform vec3 uAccent;
  uniform vec3 uSun;
  uniform vec3 uSunColor;
  varying float vWater;
  varying vec3 vWorld;
  #include <fog_pars_fragment>

  float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
               mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  // 双层滚动菱形水下焦散
  float caustics(vec2 p, float t) {
    vec2 a = p * 0.85 + vec2(t * 0.22, -t * 0.16);
    vec2 b = p * 1.31 + vec2(-t * 0.18, t * 0.24);
    float w1 = sin(a.x * 2.2 + sin(a.y * 1.9 + t * 0.8));
    float w2 = sin(b.y * 2.5 + cos(b.x * 2.2 - t * 1.05));
    return pow(clamp(1.0 - abs(w1 + w2) * 0.5, 0.0, 1.0), 4.0);
  }
  vec3 prism(float h) {
    return clamp(0.62 + 0.42 * cos(6.2831853 * (h + vec3(0.0, 0.33, 0.67))), 0.0, 1.0);
  }
  // 单个破浪冲击波：双环白沫 + 可选七彩棱镜折射，返回 foam 强度并累加彩色光
  float splashRing(vec2 p, vec4 s, float rainbow, inout vec3 glow) {
    if (s.w <= 0.0 || s.z < 0.0 || s.z >= ${SPLASH_LIFE_S.toFixed(1)}) return 0.0;
    float k = s.z / ${SPLASH_LIFE_S.toFixed(1)};
    float ease = 1.0 - (1.0 - k) * (1.0 - k);
    float rad = ${SPLASH_R0.toFixed(1)} + ${(SPLASH_R1 - SPLASH_R0).toFixed(1)} * ease;
    vec2 d = p - s.xy;
    float dist = length(d);
    float fade = pow(1.0 - k, 1.5) * s.w;
    float ring1 = exp(-abs(dist - rad) * 1.85);
    float ring2 = exp(-abs(dist - rad * 0.60) * 2.5);
    float core = exp(-dist * 1.1) * pow(1.0 - k, 2.0);
    float foam = (ring1 * 1.35 + ring2 * 0.95 + core * 1.1) * fade;
    if (rainbow > 0.5) {
      float ang = atan(d.y, d.x) / 6.2831853;
      glow += prism(ang + rad * 0.09 + uTime * 0.12) * (ring1 + ring2 * 0.5) * fade * 0.55;
    }
    return foam;
  }
  void main() {
    if (vWater < 0.012) discard;
    vec2 p = vWorld.xz;
    float t = uTime;

    // 波面梯度 → 法线
    vec2 g = vec2(0.55, 0.0) * cos(p.x * 0.55 + t * 1.35) * cos(p.y * 0.62 - t * 1.05) * 0.05
           + vec2(0.31, 0.47) * cos(dot(p, vec2(0.31, 0.47)) * 1.7 - t * 1.9) * 0.045;
    float crest = sin(p.x * 0.55 + t * 1.35) * cos(p.y * 0.62 - t * 1.05);

    // 冲击波 + 尾流
    vec3 splashGlow = vec3(0.0);
    float foam = splashRing(p, uSplash1, 0.0, splashGlow)
               + splashRing(p, uSplash2, uRainbow, splashGlow);
    vec3 wakeGlow = vec3(0.0);
    if (uWake.w > 0.02 && uWake.z > 0.05) {
      vec2 d = p - uWake.xy;
      float along = -dot(d, uWakeDir);
      float side = abs(d.x * uWakeDir.y - d.y * uWakeDir.x);
      if (along > 0.3 && along < 6.0) {
        float w = 0.35 + along * 0.30;
        float arm = exp(-abs(side - w) * 4.6);
        float core = exp(-side * 3.2) * 0.5;
        float fade = smoothstep(0.3, 0.8, along) * smoothstep(6.0, 1.4, along);
        float rip = 0.65 + 0.35 * sin(along * 8.0 - t * 11.0);
        float wf = (arm + core) * fade * rip * min(1.3, uWake.z) * uWake.w;
        foam += wf * 0.8;
        wakeGlow = uAccent * core * fade * uWake.w * 0.2;
      }
    }

    vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
    vec3 V = normalize(cameraPosition - vWorld);
    float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);

    // 昼夜色彩：卡通 3 阶柔和量化（浅岸珊瑚碧绿 → 湖心南洋湛蓝）
    float depthK = smoothstep(0.18, 0.95, vWater);
    float q = depthK * 3.0;
    float band = (floor(q) + smoothstep(0.25, 0.75, fract(q))) / 3.0;
    vec3 dayCol = mix(uShallow, uDeep, band);
    vec3 col = mix(dayCol, uNightDeep, uNight);

    // 浅水焦散（热带珊瑚浅滩日光网纹，清透高对比）
    float shalMask = smoothstep(0.12, 0.30, vWater) * (1.0 - smoothstep(0.62, 0.85, vWater));
    float caust = caustics(p + N.xz * 1.4, t);
    col += mix(vec3(0.58, 1.0, 0.94), uNightGlow * 0.72, uNight) * caust * (0.24 + 0.42 * shalMask) * (1.0 - uNight * 0.2);

    // 柔和天光菲涅尔（控制低视角洗白，保住翡翠珊瑚海与蓝眼泪饱和度）
    vec3 skyRefl = mix(vec3(0.45, 0.82, 0.92), vec3(0.06, 0.14, 0.26), uNight);
    col = mix(col, skyRefl, fresnel * mix(0.28, 0.16, uNight));

    // 碎金高光（动画电影水面碎钻：锐瓣 + 台阶化闪烁）
    vec3 L = normalize(vec3(uSun.x, max(0.18, abs(uSun.y)), uSun.z));
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 180.0);
    float glint = (smoothstep(0.25, 0.70, spec) * 1.35 + spec * 0.55) * (1.0 - uNight * 0.75);
    col += uSunColor * glint;

    // 岸边拍岸呼吸白浪蕾丝带（aWater ∈ [0.06, 0.36]）
    float fn = vnoise(p * 2.3 + vec2(t * 0.24, -t * 0.17));
    float shoreBand = smoothstep(0.06, 0.14, vWater) * (1.0 - smoothstep(0.28, 0.38, vWater));
    float breathe = 0.55 + 0.45 * sin(t * 1.7 + fn * 6.0 + p.x * 0.4);
    float lace = smoothstep(0.32, 0.72, fn + shoreBand * 0.38);
    foam += shoreBand * breathe * lace * 0.9;

    // 夜景荧光蓝眼泪：岸带 + 波峰 + 焦散网格冰青自发光（纯青碧，绝不发紫）+ 火把暖橘柔光
    float bio = (shoreBand * 1.25 + smoothstep(0.28, 0.88, crest) * 0.88 + caust * (0.48 + 0.65 * shalMask));
    float bioPulse = 0.75 + 0.25 * sin(t * 2.1 + p.x * 0.7 + p.y * 0.5);
    col += uNightGlow * bio * bioPulse * uNight * 1.75;
    col += uTorchWarm * shoreBand * uNight * 0.18;

    // 白沫合成
    foam = clamp(foam, 0.0, 1.0);
    vec3 foamTint = mix(uFoam, vec3(0.75, 0.98, 1.0), uNight * 0.6);
    col = mix(col, foamTint, foam * 0.92);
    col += splashGlow * 1.25 + wakeGlow;
    col += uNightGlow * foam * uNight * 0.75;

    float alpha = (0.86 + foam * 0.14) * smoothstep(0.012, 0.1, vWater);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

interface SplashState {
  x: number
  z: number
  age: number
  power: number
}

export class CoasterWaterFx {
  readonly mesh: THREE.Mesh
  readonly tri: number
  private readonly geo: THREE.BufferGeometry
  private readonly mat: THREE.ShaderMaterial
  private readonly splashes: [SplashState, SplashState] = [
    { x: 0, z: 0, age: 99, power: 0 },
    { x: 0, z: 0, age: 99, power: 0 },
  ]
  private wakeW = 0
  private lastX = NaN
  private lastZ = NaN
  private readonly dir = new THREE.Vector2(0, -1)
  private readonly accent = new THREE.Color(0x4fc3e8)

  constructor(tier: MldTier, waterMask: (x: number, z: number) => boolean = isWaterAt) {
    const mobile = tier === 'mobile'
    this.geo = buildBayGeometry(mobile ? 14 : 24, mobile ? 10 : 18, waterMask)
    this.tri = Math.round((this.geo.index ? this.geo.index.count : this.geo.attributes.position.count) / 3)
    const c = (hex: number) => new THREE.Color(hex)
    this.mat = new THREE.ShaderMaterial({
      name: 'pacific-coaster-bay',
      fog: true,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...atmo,
        uTime: { value: 0 },
        uNight: { value: 0 },
        uRainbow: { value: 0 },
        uSplash1: { value: new THREE.Vector4(0, 0, 99, 0) },
        uSplash2: { value: new THREE.Vector4(0, 0, 99, 0) },
        uWake: { value: new THREE.Vector4(0, 0, 0, 0) },
        uWakeDir: { value: this.dir },
        uShallow: { value: c(WATER_PALETTE.dayShallow) },
        uDeep: { value: c(WATER_PALETTE.dayDeep) },
        uFoam: { value: c(WATER_PALETTE.foam) },
        uNightDeep: { value: c(WATER_PALETTE.nightDeep) },
        uNightGlow: { value: c(WATER_PALETTE.nightGlow) },
        uTorchWarm: { value: c(WATER_PALETTE.torchWarm) },
        uAccent: { value: this.accent },
        uSun: atmo.uSun,
        uSunColor: atmo.uSunColor,
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
    })
    this.mesh = new THREE.Mesh(this.geo, this.mat)
    this.mesh.name = 'pacific.coaster-water-fx'
    this.mesh.renderOrder = 2
    this.mesh.position.set(0, WATER_Y + WATER_FX_LIFT, 0)
    this.mesh.castShadow = false
    this.mesh.receiveShadow = false
  }

  triggerSplash(which: 1 | 2, x: number, z: number, power: number, rainbow = false): void {
    const s = this.splashes[which - 1]
    s.x = x
    s.z = z
    s.age = 0
    s.power = Math.max(0, Math.min(1.2, power))
    if (which === 2) this.mat.uniforms.uRainbow.value = rainbow ? 1 : 0
  }

  update(dt: number, t: number, night: number, trainX: number, trainY: number, trainZ: number, speedNorm: number, themeAccentHex?: number): void {
    const u = this.mat.uniforms
    u.uTime.value = t
    u.uNight.value = Math.max(0, Math.min(1, night))
    for (let i = 0; i < 2; i++) {
      const s = this.splashes[i]
      if (s.power > 0) {
        s.age += dt
        if (s.age >= SPLASH_LIFE_S) s.power = 0
      }
      const v = (i === 0 ? u.uSplash1 : u.uSplash2).value as THREE.Vector4
      v.set(s.x, s.z, s.age, s.power)
    }
    // 尾流朝向：按位移推车头方向（瞬移 / 停站不更新）
    if (Number.isFinite(this.lastX)) {
      const dx = trainX - this.lastX
      const dz = trainZ - this.lastZ
      const d = Math.hypot(dx, dz)
      if (d > 0.02 && d < 8) this.dir.set(dx / d, dz / d)
    }
    this.lastX = trainX
    this.lastZ = trainZ
    const skim = trainY < WATER_Y + 2.4 && speedNorm > 0.12 ? 1 : 0
    this.wakeW += (skim - this.wakeW) * Math.min(1, dt * 5)
    ;(u.uWake.value as THREE.Vector4).set(trainX, trainZ, Math.max(0, Math.min(1.5, speedNorm)), this.wakeW)
    if (themeAccentHex !== undefined) this.accent.setHex(themeAccentHex)
  }

  reset(): void {
    for (const s of this.splashes) {
      s.age = 99
      s.power = 0
    }
    this.wakeW = 0
    this.lastX = NaN
    this.lastZ = NaN
    this.mat.uniforms.uRainbow.value = 0
    ;(this.mat.uniforms.uSplash1.value as THREE.Vector4).set(0, 0, 99, 0)
    ;(this.mat.uniforms.uSplash2.value as THREE.Vector4).set(0, 0, 99, 0)
    ;(this.mat.uniforms.uWake.value as THREE.Vector4).set(0, 0, 0, 0)
  }

  dispose(): void {
    this.mesh.removeFromParent()
    this.geo.dispose()
    this.mat.dispose()
  }
}