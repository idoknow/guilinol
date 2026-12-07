import * as T from 'three'
import {shareAtmosphere} from './atmosphere'

// IDOK-1042 车辆分层材质：一张 MeshStandardMaterial 按顶点上的材质类别分出车漆清漆、玻璃、镀铬合金、
// 橡胶、哑光黑塑料与灯罩六层，并补一套解析环境反射（天空渐变 + 地平线亮带 + 地面反弹 + 太阳锐高光 +
// 夜间冷青天穹与暖金街灯掠影 + 雨天湿润光泽）。主场景没有 scene.environment（PMREM），没有这层反射时
// 金属发黑、玻璃死黑、车漆像塑料。不新增任何实时灯光；所有车（步行世界 Mesh、停车 InstancedMesh、
// 车流 BatchedMesh）共用同一段着色。
//
// 注入位置：片元着色器的车辆声明必须放在 `#include <fog_pars_fragment>` 之后。开雾（USE_FOG）时
// uHorizon 由 atmosphere.ts 的 fog_pars_fragment 声明，而 `#include <common>` 在它之前；放在 common
// 后面会引用未声明的 uHorizon，整个程序编译失败、主世界车辆全部隐形。

/** Material class written per vertex (`aMat` float in walk meshes, `aMask.w` in traffic batches). */
export const VEHICLE_MAT = {
  PAINT: 0,
  GLASS: 1,
  METAL: 2,
  RUBBER: 3,
  TRIM: 4,
  LAMP: 5,
  /** Non-vehicle stand-ins sharing the traffic batch (riders, pedestrians): plain matte, no coat. */
  PLAIN: 6,
} as const
export type VehicleMatClass = (typeof VEHICLE_MAT)[keyof typeof VEHICLE_MAT]

/** [roughness, metalness] per class, index = VEHICLE_MAT value. */
export const VEHICLE_MAT_PBR: readonly (readonly [number, number])[] = [
  [0.3, 0.1], // PAINT: base coat; the gloss comes from the analytic clear coat lobe on top
  [0.04, 0], // GLASS
  [0.18, 0.92], // METAL: alloy wheels, chrome, brake discs, silver fork
  [0.88, 0], // RUBBER: carbon-black tyres, no coat
  [0.72, 0], // TRIM: matte black plastic, seat leather, arch liners
  [0.12, 0], // LAMP
  [0.66, 0.04], // PLAIN
]

const f = (v: number) => v.toFixed(3)
const pick = (index: 0 | 1) =>
  `${VEHICLE_MAT_PBR.map((pbr, cls) => `vehMat < ${cls}.5 ? ${f(pbr[index])} :`).join(' ')} 0.6`

/** GLSL shared by every vehicle material: analytic sky / ground / sun environment in linear space. */
export const VEHICLE_ENV_GLSL = /* glsl */ `
#ifndef USE_FOG
uniform vec3 uHorizon;
#endif
uniform vec3 uSun; uniform vec3 uSunColor; uniform float uRain;
vec3 vehLin(vec3 c) { return pow(max(c, vec3(0.)), vec3(2.2)); }
// Gaussian bump exp(-(x/w)^2) without pow() on a negative base (undefined in GLSL, NaN on some drivers).
float vehGauss(float x, float w) { float d = x / w; return exp(-d * d); }
// Self-contained split-sum environment BRDF (Karis' analytic fit): three 0.180 removed EnvironmentBRDF().
vec2 vehEnvBRDF(float NdV, float rough) {
  const vec4 c0 = vec4(-1., -.0275, -.572, .022);
  const vec4 c1 = vec4(1., .0425, 1.04, -.04);
  vec4 r = rough * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * NdV)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a004 + r.zw;
}
// r: world-space reflection direction. rough: 0 (mirror) .. 1 (diffuse).
vec3 vehEnv(vec3 r, float rough) {
  vec3 hor = vehLin(uHorizon);
  float night = clamp(uNight, 0., 1.);
  // Night sky keeps a cool teal dome instead of going pitch black, so glass and paint still read.
  vec3 zen = mix(hor * vec3(.46, .64, 1.08), vec3(.018, .034, .05), night * .6);
  float soft = .05 + rough * .55;
  vec3 sky = mix(hor, zen, smoothstep(0., .78, r.y));
  // Warm asphalt / kerb bounce below the horizon; a wet road mirrors more of the sky.
  vec3 gnd = hor * vec3(.26, .24, .22) * (1. - night * .45);
  gnd = mix(gnd, hor * .62, uRain * .55);
  vec3 col = mix(gnd, sky, smoothstep(-soft, soft * .5, r.y));
  // Bright skyline band right at the horizon: the classic car-body reflection line, with a dark
  // tree / building line just under it for contrast.
  float bandW = .028 + rough * .35;
  float band = vehGauss(r.y - .04, bandW);
  float under = vehGauss(r.y + .02, bandW * 1.4);
  col += hor * band * .55 * (1. - rough);
  col *= 1. - under * .35 * (1. - rough);
  // Sun: tight glint on glossy layers, broad sheen on rough ones.
  float sd = max(dot(r, uSun), 0.);
  col += uSunColor * (pow(sd, mix(2200., 10., rough)) * mix(9., .3, rough) + pow(sd, 8.) * .07);
  // Night: warm street-lamp glints skimming the lower sky in broad soft pools, plus a cool sky rim.
  float lampBand = vehGauss(r.y - .11, .09 + rough * .22);
  float streak = .62 + .38 * sin(r.x * 5.2 + r.z * 3.8);
  col += vec3(1., .72, .4) * lampBand * streak * streak * night * (.38 - rough * .26);
  col += vec3(.04, .09, .12) * smoothstep(.1, .7, r.y) * night * (1. - rough * .6);
  return col;
}
// Glass: little uniform haze, high-contrast features. The broad sky is pulled down so a window reads as a
// dark ink-blue pane; on top sit a crisp skyline line, a sharp oblique sky streak (a building / frame edge
// catching light) and the sun glint; at night a deep-blue dome with soft warm-gold street-lamp reflections.
vec3 vehGlassEnv(vec3 r) {
  float night = clamp(uNight, 0., 1.);
  vec3 hor = vehLin(uHorizon);
  vec3 col = vehEnv(r, .02) * mix(.5, .62, night);
  col += hor * vehGauss(r.y - .05, .03) * .8 * (1. - night * .6);
  float diag = r.y * .82 + r.x * .47 + r.z * .31;
  float streak = vehGauss(fract(diag * 1.6 + .2) - .5, .04) * smoothstep(-.05, .3, r.y);
  col += mix(hor * 1.15, vec3(.05, .08, .15), night) * streak * .6;
  col += vec3(.01, .02, .055) * smoothstep(0., .6, r.y) * night;
  float flick = .55 + .45 * sin(r.x * 8.5 + r.z * 6.0);
  float lampLine = vehGauss(r.y - .1, .034) * flick * flick * flick;
  col += vec3(1., .7, .32) * lampLine * night * .82;
  return col;
}
`

/**
 * Saturation-preserving soft knee for lamp emission. White lamps may bloom up to ~2.2; saturated lenses
 * (ruby tails, amber, taxi-sign green / red) are capped near 1, so the tone mapper's highlight desaturation
 * never pushes a red tail lamp into fluorescent orange-pink.
 */
export const VEHICLE_LAMP_GLSL = /* glsl */ `
vec3 vehSoftKnee(vec3 c) {
  float m = max(max(c.r, c.g), c.b);
  if (m <= 1e-4) return c;
  float sat = 1. - min(min(c.r, c.g), c.b) / m;
  float cap = mix(2.2, .98, smoothstep(.35, .85, sat));
  float k = cap * .62;
  float mm = m < k ? m : k + (cap - k) * (1. - exp(-(m - k) / (cap - k)));
  return c * (mm / m);
}
`

export interface VehicleMaterialOptions {
  /** Traffic BatchedMesh: per-instance paint via batching colour, class in `aMask.w`, lamp/flash in `aMask.yz`. */
  batched?: boolean
  /** InstancedMesh (parked rows): same as walk meshes, documented for the cache key only. */
  instanced?: boolean
  /** How strongly LAMP lenses glow at night (walk parked cars: 0, driving traffic: via aMask.y). */
  lampNight?: number
}

/** Shared material for all vehicle meshes. Smooth shading; hard edges come from per-part normals. */
export function createVehicleMaterial(options: VehicleMaterialOptions = {}): T.MeshStandardMaterial {
  const batched = !!options.batched
  const material = new T.MeshStandardMaterial({vertexColors: true, flatShading: false, roughness: 0.6, metalness: 0})
  const lampNight = {value: options.lampNight ?? 0}
  material.userData.lampNight = lampNight
  material.onBeforeCompile = shader => {
    shareAtmosphere(shader)
    shader.uniforms.uVehLampNight = lampNight
    const attr = batched ? 'attribute vec4 aMask; varying vec3 vVehMask;' : 'attribute float aMat;'
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${attr}
varying float vVehMat;`,
      )
      .replace(
        '#include <color_vertex>',
        batched
          ? `vColor = vec3(1.0);
#ifdef USE_COLOR
vColor *= color;
#endif
#ifdef USE_BATCHING_COLOR
vColor = mix(vColor, vColor * getBatchingColor( getIndirectIndex( gl_DrawID ) ).rgb, aMask.x);
#endif
vVehMask = aMask.xyz;
vVehMat = aMask.w;`
          : `#include <color_vertex>
vVehMat = aMat;`,
      )
    // After fog_pars_fragment (see header): with fog on, uHorizon is already declared there.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <fog_pars_fragment>',
        `#include <fog_pars_fragment>
uniform float uNight; uniform float uTime; uniform float uVehLampNight;
varying float vVehMat;
${batched ? 'varying vec3 vVehMask;' : ''}
${VEHICLE_ENV_GLSL}
${VEHICLE_LAMP_GLSL}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float vehMat = floor(vVehMat + .5);
float roughnessFactor = ${pick(0)};
float vehRain = uRain * (vehMat < 2.5 ? 1. : .55);
roughnessFactor = mix(roughnessFactor, roughnessFactor * .55, vehRain);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `float metalnessFactor = ${pick(1)};
// Glass: deep charcoal ink-blue body (no milky haze); the look comes from the Fresnel mirror below.
if (vehMat > .5 && vehMat < 1.5) diffuseColor.rgb = diffuseColor.rgb * .14 + vec3(.001, .002, .005);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (vehMat > 4.5 && vehMat < 5.5) {
  ${batched ? 'float vehGlow = vVehMask.y * (.32 + uNight * 1.7);' : 'float vehGlow = .16 + uNight * uVehLampNight;'}
  totalEmissiveRadiance += vehSoftKnee(diffuseColor.rgb * vehGlow);
}
${
  batched
    ? `{ float beat = sin(uTime * 13.);
  totalEmissiveRadiance += vehSoftKnee(vColor * max(0., vVehMask.z * beat) * 2.4) * 1.3; }`
    : ''
}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
if (vehMat < 5.5) {
  vec3 vehN = normalize(normal);
  vec3 vehV = normalize(vViewPosition);
  vec3 vehWN = normalize((vec4(vehN, 0.) * viewMatrix).xyz);
  vec3 vehR = normalize((vec4(reflect(-vehV, vehN), 0.) * viewMatrix).xyz);
  float vehNdV = clamp(dot(vehN, vehV), 0., 1.);
  float vehNight = clamp(uNight, 0., 1.);
  // Faces pointing at the road see less sky: cheap occlusion keeps sills and wheel wells dark.
  float vehOcc = .45 + .55 * clamp(vehWN.y * .5 + .6, 0., 1.);
  vec3 vehSky = vehEnv(vehR, material.roughness);
  if (vehMat > .5 && vehMat < 1.5) {
    // Glass: dark face-on, mirror-bright at grazing angles (steep Fresnel), high-contrast reflections.
    float fg = .04 + .96 * pow(1. - vehNdV, 4.8);
    reflectedLight.indirectSpecular += vehGlassEnv(vehR) * fg * 2. * vehOcc;
    // A faint deep-blue floor so night glass reads as glass, not a dead black hole.
    reflectedLight.indirectDiffuse += vec3(.004, .008, .018) * vehNight;
  } else {
    vec2 vehAB = vehEnvBRDF(vehNdV, material.roughness);
    reflectedLight.indirectSpecular += vehSky * (material.specularColor * vehAB.x + material.specularF90 * vehAB.y) * vehOcc;
  }
  if (vehMat < .5) {
    // Clear coat on paint: a second, near-mirror lobe; rain makes it wetter.
    float fc = .045 + .955 * pow(1. - vehNdV, 5.);
    reflectedLight.indirectSpecular += vehEnv(vehR, .03) * fc * (1.05 + uRain * .5) * vehOcc;
  } else if (vehMat > 2.5 && vehMat < 4.5) {
    // Rubber / trim: a faint ambient floor and grazing rim, so tyres and black plastic keep their
    // silhouette against a dark road at night instead of merging into one black blob.
    // Tyres get a little extra rim and floor at night so they never melt into a dark road (wheels never
    // look like floating spokes).
    float tyre = vehMat < 3.5 ? 1. : 0.;
    float rim = pow(1. - vehNdV, 3.) * (tyre > .5 ? .1 + vehNight * .12 : .16);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(.1, .12, .15) * (.35 + vehNight * (.65 + tyre * .45));
    reflectedLight.indirectSpecular += vehEnv(vehR, .6) * rim * vehOcc;
  }
}`,
      )
  }
  material.customProgramCacheKey = () =>
    `guilinol-vehicle-r3-${batched ? 'batched' : options.instanced ? 'instanced' : 'mesh'}`
  return material
}

let sharedWalkMaterial: T.MeshStandardMaterial | undefined
/** One shared walk-world vehicle material (static cars, parked bikes, rider rigs' unpainted parts). */
export function vehicleMaterial(): T.MeshStandardMaterial {
  if (!sharedWalkMaterial) sharedWalkMaterial = createVehicleMaterial()
  return sharedWalkMaterial
}
