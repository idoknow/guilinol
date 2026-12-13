import * as THREE from 'three'
import {shareAtmosphere} from '../../../../look/atmosphere'

/**
 * 摊灯：只照亮本摊位自己的材质（车身、锅、台面、桌凳、食材），不往场景里加真灯。
 * 场景里每加一盏 three.js 灯，全城材质都要换程序重编译，手机扛不住；这里是在本摊材质的着色器里
 * 叠最多 MAX_LAMPS 盏点光（世界坐标，二次衰减 + 半包裹漫反射），开销只落在摊位这几十个像素上。
 *
 * 同一个 StallLamps 的 uniform 对象被本摊所有材质共享：改一次灯，全摊跟着变。
 */
export const MAX_LAMPS = 3

export interface StallLamps {
  /** xyz 世界坐标、w 照射半径（米，≤0 表示这盏灭）。 */
  uLampPos: {value: THREE.Vector4[]}
  /** 线性颜色 × 强度。 */
  uLampCol: {value: THREE.Color[]}
  /** 0 收摊 … 1 开摊：灯泡、灯箱、炭火自发光和摊灯一起乘它。 */
  uStallOn: {value: number}
  /** 闪烁（炭火、钨丝）：每帧写，0..1。 */
  uFlicker: {value: number}
}

export function createLamps(): StallLamps {
  return {
    uLampPos: {value: Array.from({length: MAX_LAMPS}, () => new THREE.Vector4(0, 0, 0, 0))},
    uLampCol: {value: Array.from({length: MAX_LAMPS}, () => new THREE.Color(0, 0, 0))},
    uStallOn: {value: 0},
    uFlicker: {value: 0},
  }
}

export interface LitOpts {
  roughness?: number
  metalness?: number
  map?: THREE.Texture | null
  transparent?: boolean
  opacity?: number
  side?: THREE.Side
  /** 关掉平直着色（锅身、碗这种回转体想要顺一点时）。 */
  smooth?: boolean
  /** 不用顶点色（贴图材质）。 */
  noVertexColor?: boolean
  /** 贴图材质的整体自发光（灯箱面），乘 uStallOn 与夜间。 */
  mapGlow?: readonly [number, number]
  /** 自发光总倍率（炭火随热度变亮），由调用方持有并改 value。 */
  glowGain?: {value: number}
}

/** 本摊的标准材质：顶点色 + aGlow 自发光 + 摊灯 + 共享大气（雾、调色、uNight）。 */
export function stallMaterial(lamps: StallLamps, opts: LitOpts = {}): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: !opts.noVertexColor,
    flatShading: !opts.smooth,
    roughness: opts.roughness ?? 0.78,
    metalness: opts.metalness ?? 0,
    map: opts.map ?? null,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
  })
  const mapGlow = opts.mapGlow ?? [0, 0]
  const glowGain = opts.glowGain ?? {value: 1}
  mat.onBeforeCompile = shader => {
    shareAtmosphere(shader)
    Object.assign(shader.uniforms, lamps)
    shader.uniforms.uMapGlow = {value: new THREE.Vector2(mapGlow[0], mapGlow[1])}
    shader.uniforms.uGlowGain = glowGain
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aGlow;\nvarying vec2 vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNight;
uniform vec4 uLampPos[${MAX_LAMPS}];
uniform vec3 uLampCol[${MAX_LAMPS}];
uniform float uStallOn;
uniform float uFlicker;
uniform float uGlowGain;
uniform vec2 uMapGlow;
varying vec2 vGlow;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{ float flick = 1.0 - uFlicker * 0.18;
  totalEmissiveRadiance += diffuseColor.rgb * (vGlow.x + uNight * vGlow.y + uMapGlow.x + uNight * uMapGlow.y) * uStallOn * flick * uGlowGain; }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{ vec3 stallFrag = -vViewPosition;
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    vec4 lp = uLampPos[i];
    if (lp.w <= 0.0) continue;
    vec3 L = (viewMatrix * vec4(lp.xyz, 1.0)).xyz - stallFrag;
    float d = length(L);
    float att = clamp(1.0 - d / lp.w, 0.0, 1.0);
    att *= att;
    vec3 Ln = L / max(d, 1e-3);
    float ndl = max(dot(normal, Ln), 0.0) * 0.75 + 0.25;
    reflectedLight.directDiffuse += material.diffuseColor * uLampCol[i] * att * ndl * uStallOn;
    // 不锈钢、玻璃、油面在灯下要有亮点（Blinn-Phong，按粗糙度收放）
    vec3 Hv = normalize(Ln + normalize(vViewPosition));
    float sp = pow(max(dot(normal, Hv), 0.0), mix(6.0, 90.0, 1.0 - material.roughness));
    reflectedLight.directSpecular += material.specularColor * uLampCol[i] * att * sp * (1.0 - material.roughness) * 1.6 * uStallOn;
  } }`,
      )
  }
  mat.customProgramCacheKey = () => `glol-stall-c-lit-${opts.noVertexColor ? 'map' : 'vc'}`
  return mat
}

/** 地上一圈暖光（摊灯照在地面上的光斑），加法混合，不写深度。 */
export function createGlowPool(lamps: StallLamps, radius: number, color: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 2).rotateX(-Math.PI / 2)
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uColor: {value: new THREE.Color(color)},
      uStallOn: lamps.uStallOn,
      uFlicker: lamps.uFlicker,
      uStrength: {value: 1},
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uStallOn; uniform float uFlicker; uniform float uStrength; varying vec2 vUv;
      void main(){ vec2 p = vUv * 2. - 1.; float r = length(p * vec2(1., 1.18));
        float a = pow(clamp(1. - r, 0., 1.), 1.7) * uStallOn * uStrength * (1. - uFlicker * .2);
        gl_FragColor = vec4(uColor * a, 1.); }`,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.renderOrder = 2
  mesh.name = 'stall-glow-pool'
  return mesh
}

/** 每帧跟着时辰改光斑强度：白天几乎看不见，夜里满。 */
export function setGlowPoolStrength(pool: THREE.Mesh, night: number): void {
  const m = pool.material as THREE.ShaderMaterial
  m.uniforms.uStrength.value = 0.08 + 0.62 * night
}
