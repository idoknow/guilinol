import * as T from 'three'
import {shareAtmosphere} from './atmosphere'

// IDOK-1042 车辆分层材质：一张 MeshStandardMaterial 按顶点上的材质类别分出车漆、玻璃、镀铬合金、橡胶、
// 哑光黑塑料、灯罩与素色件七层，再补一套解析环境反射：天顶→地平线大气渐变、城市天际线亮带与其下方的
// 建筑剪影暗带（平滑高斯峰 + 低频方位渐变，不用周期条纹）、地面沥青反弹、太阳锐高光、夜间冷青天穹与暖金
// 街灯掠影、雨天湿润光泽。车漆是「金属底漆 + 汽车清漆」双层：底漆随视角明暗与冷暖翻转（金属漆 flop），
// 清漆是一层近镜面菲涅尔反射；最后经软膝限幅，珍珠白在正午不死白、曜石黑在背光面保留蓝灰轮廓反光。
// 主场景没有 scene.environment（PMREM），没有这层反射时金属发黑、玻璃死黑、车漆像塑料。不新增任何实时
// 灯光；所有车（步行世界 Mesh、停车 InstancedMesh、车流 BatchedMesh）共用同一段着色。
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
  /** Fixed-colour matte parts (contrast roofs, riders and pedestrians in the traffic batch): no clear coat. */
  PLAIN: 6,
} as const
export type VehicleMatClass = (typeof VEHICLE_MAT)[keyof typeof VEHICLE_MAT]

/** [roughness, metalness] per class, index = VEHICLE_MAT value. */
export const VEHICLE_MAT_PBR: readonly (readonly [number, number])[] = [
  [0.28, 0.26], // PAINT: tighter metallic base coat (deep blacks, not grey rubber); gloss from the clear coat on top
  [0.03, 0], // GLASS: mirror-sharp
  [0.16, 0.95], // METAL: alloy wheels, chrome, brake discs, silver skid plates
  [0.9, 0], // RUBBER: dusty warm carbon-black tyres, no coat
  [0.7, 0], // TRIM: semi-matte grained black plastic, arch liners, bed liners
  [0.1, 0], // LAMP
  [0.62, 0.04], // PLAIN
]

const f = (v: number) => v.toFixed(3)
const pick = (index: 0 | 1) =>
  `${VEHICLE_MAT_PBR.map((pbr, cls) => `vehMat < ${cls}.5 ? ${f(pbr[index])} :`).join(' ')} 0.6`

/** GLSL shared by every vehicle material: analytic city sky / skyline / ground / sun environment in linear space. */
export const VEHICLE_ENV_GLSL = /* glsl */ `
#ifndef USE_FOG
uniform vec3 uHorizon;
#endif
uniform vec3 uSun; uniform vec3 uSunColor; uniform float uRain;
vec3 vehLin(vec3 c) { return pow(max(c, vec3(0.)), vec3(2.2)); }
float vehLuma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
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
// 0 (facing away from the sun) .. 1 (toward the sun) on the horizontal plane; low frequency, never striped.
float vehToSun(vec3 r) {
  vec2 a = normalize(r.xz + vec2(1e-4, 0.)), b = normalize(uSun.xz + vec2(1e-4, 0.));
  return dot(a, b) * .5 + .5;
}
// Slow azimuth gradient that varies skyline height and street-lamp density around the car (no sine, no fract).
float vehAz(vec3 r) {
  vec2 a = normalize(r.xz + vec2(1e-4, 0.));
  return smoothstep(-.95, .95, a.x * .8 + a.y * .6);
}
// r: world-space reflection direction. rough: 0 (mirror) .. 1 (diffuse).
vec3 vehEnv(vec3 r, float rough) {
  vec3 hor = vehLin(uHorizon);
  float night = clamp(uNight, 0., 1.), day = 1. - night, sharp = 1. - rough;
  float toSun = vehToSun(r), az = vehAz(r);
  // Night keeps a cool teal dome instead of going pitch black, so glass and paint still read.
  vec3 zen = mix(hor * vec3(.42, .6, 1.1), vec3(.016, .03, .046), night * .62);
  vec3 low = hor * mix(vec3(.95, 1., 1.07), vec3(1.07, 1., .9), toSun);
  float soft = .05 + rough * .55;
  vec3 sky = mix(low, zen, smoothstep(0., .8, r.y));
  // Warm asphalt / kerb bounce below the horizon (sills and lower doors read darker); a wet road mirrors the sky.
  vec3 gnd = hor * vec3(.22, .21, .2) * (1. - night * .5);
  gnd = mix(gnd, hor * .6, uRain * .55);
  vec3 col = mix(gnd, sky, smoothstep(-soft, soft * .5, r.y));
  // City skyline (r.y ≈ -0.04 .. 0.22): a crisp bright line just above the rooftops with a soft haze glow over
  // it, warm toward the sun and cool away from it, and a slightly darker building silhouette band beneath.
  // This is the bright fold line real cars show along the belt, hood edge and rear shoulder.
  float bw = .028 + rough * .32;
  float line = vehGauss(r.y - .06 - az * .025, bw);
  float glow = vehGauss(r.y - .14, bw * 1.8 + .02);
  float city = vehGauss(r.y - .012 - az * .02, bw * 1.25);
  vec3 tint = mix(vec3(.88, .97, 1.12), vec3(1.1, .98, .84), toSun);
  col += hor * tint * (line * .6 + glow * .16) * sharp * (.35 + day * .65);
  col *= 1. - city * (.3 + az * .12) * sharp;
  // Sun: tight glint on glossy layers, broad sheen on rough ones.
  float sd = max(dot(r, uSun), 0.);
  col += uSunColor * (pow(sd, mix(2200., 10., rough)) * mix(9., .3, rough) + pow(sd, 8.) * .07);
  // Night: warm street-lamp pools skimming the lower sky (density follows the azimuth gradient), cool sky rim.
  float lampBand = vehGauss(r.y - .1, .08 + rough * .22);
  col += vec3(1., .72, .4) * lampBand * (.45 + .55 * az) * night * (.4 - rough * .27);
  col += vec3(.04, .09, .12) * smoothstep(.1, .7, r.y) * night * (1. - rough * .6);
  return col;
}
// Glass: little uniform haze, high-contrast features. The broad sky is pulled down so a window reads as a deep
// ink-teal tinted pane; on top sit a crisp skyline line, one broad oblique sky streak (a building edge catching
// light) and the sun glint; at night a deep-blue dome with soft warm-gold street-lamp reflections.
vec3 vehGlassEnv(vec3 r) {
  float night = clamp(uNight, 0., 1.);
  vec3 hor = vehLin(uHorizon);
  // Vertical side glass reflects r.y ≈ 0: the broad low sky is pulled down to a deep ink green-blue there, and the
  // bright sky only takes over in r.y 0.18 .. 0.55 (a clean upper skyline glance, never a milky waist band).
  float up = smoothstep(.18, .55, r.y);
  vec3 deep = mix(vec3(.42, .55, .56), vec3(.8, .85, .9), night);
  vec3 col = vehEnv(r, .02) * mix(.46, .6, night) * mix(deep, vec3(1.), up);
  col += hor * vehGauss(r.y - .06, .028) * .8 * .48 * (1. - night * .6);
  float diag = r.y * .82 + r.x * .47 + r.z * .31;
  float streak = vehGauss(diag - .36, .06) * up;
  col += mix(hor * 1.1, vec3(.05, .08, .15), night) * streak * .5;
  // Thin two-tone horizon line (warm toward the sun, cool away from it) with a dark ground edge right under it,
  // so side glass still reads as a mirror rather than black plastic; half strength keeps it a line, not a band.
  float band = vehGauss(r.y - .015, .018);
  col += hor * mix(vec3(.72, .86, 1.08), vec3(1.12, .96, .76), vehToSun(r)) * band * .55 * .48 * (1. - night * .7);
  col *= 1. - vehGauss(r.y + .04, .03) * .35;
  col += vec3(.008, .018, .05) * smoothstep(0., .6, r.y) * night;
  col += vec3(1., .7, .32) * vehGauss(r.y - .1, .034) * (.3 + .7 * vehAz(r)) * night * .8;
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
// Paint highlight knee: compresses the brightest channel above ~0.72 toward 1.32, hue kept, so pearl white keeps
// clear light / shade facets at noon (never flat plaster) and sun glints stay crisp without burning flat.
vec3 vehPaintKnee(vec3 c) {
  float m = max(max(c.r, c.g), c.b);
  if (m <= .72) return c;
  float mm = .72 + .6 * (1. - exp(-(m - .72) / .6));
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
  // Paint finish override (roughness, metalness) for the painted class only; negative keeps the class table.
  const finish = {value: new T.Vector2(-1, -1)}
  material.userData.finish = finish
  material.onBeforeCompile = shader => {
    shareAtmosphere(shader)
    shader.uniforms.uVehLampNight = lampNight
    shader.uniforms.uVehFinish = finish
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
uniform float uNight; uniform float uTime; uniform float uVehLampNight; uniform vec2 uVehFinish;
varying float vVehMat;
${batched ? 'varying vec3 vVehMask;' : ''}
${VEHICLE_ENV_GLSL}
${VEHICLE_LAMP_GLSL}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float vehMat = floor(vVehMat + .5);
float roughnessFactor = ${pick(0)};
if (vehMat < .5 && uVehFinish.x >= 0.) roughnessFactor = uVehFinish.x;
float vehRain = uRain * (vehMat < 2.5 ? 1. : .55);
roughnessFactor = mix(roughnessFactor, roughnessFactor * .55, vehRain);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `float metalnessFactor = ${pick(1)};
if (vehMat < .5 && uVehFinish.y >= 0.) metalnessFactor = uVehFinish.y;
// Glass: deep ink-teal tinted body (never milky grey); the look comes from the Fresnel mirror below.
if (vehMat > .5 && vehMat < 1.5) diffuseColor.rgb = diffuseColor.rgb * .1 + vec3(.0008, .0022, .0042);
// Light paints: cap the base-coat albedo (~0.9× at pearl white) so whites keep their shading under the sun.
if (vehMat < .5) diffuseColor.rgb *= 1. - .1 * smoothstep(.45, .85, vehLuma(diffuseColor.rgb));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float vehDusk = smoothstep(0., 1., clamp(uNight, 0., 1.));
if (vehMat > 4.5 && vehMat < 5.5) {
  ${batched ? 'float vehGlow = vVehMask.y * (.12 + vehDusk * 1.73);' : 'float vehGlow = .16 + vehDusk * uVehLampNight;'}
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
  float vehGraze = 1. - vehNdV;
  // Faces pointing at the road see less sky: cheap occlusion keeps sills, rocker panels and wheel wells dark.
  float vehOcc = .32 + .68 * clamp(vehWN.y * .5 + .6, 0., 1.);
  vec3 vehSky = vehEnv(vehR, material.roughness);
  if (vehMat > .5 && vehMat < 1.5) {
    // Glass: dark face-on, mirror-bright at grazing angles (steep Fresnel), high-contrast skyline reflections.
    float fg = .045 + .955 * pow(vehGraze, 4.6);
    reflectedLight.indirectSpecular += vehGlassEnv(vehR) * fg * 2.1 * vehOcc;
    // A faint deep-blue floor so night glass reads as glass, not a dead black hole.
    reflectedLight.indirectDiffuse += vec3(.004, .008, .018) * vehNight;
  } else {
    vec2 vehAB = vehEnvBRDF(vehNdV, material.roughness);
    vec3 vehF = material.specularColor * vehAB.x + material.specularF90 * vehAB.y;
    // Black / deep paints: the broad base-coat sky lobe is held back (the sharp clear coat below still draws the
    // skyline), so a black hood reads as deep piano lacquer instead of washing out grey-blue under the sky.
    float vehWide = vehMat < .5 ? mix(.16, 1., smoothstep(.03, .25, vehLuma(diffuseColor.rgb))) : 1.;
    reflectedLight.indirectSpecular += vehSky * vehF * vehOcc * vehWide;
  }
  if (vehMat < .5) {
    // Base coat flop: metallic flakes face the viewer head-on (full, slightly warm) and turn away at grazing
    // angles (darker, cooler), so curved doors and fenders shade from face to edge like real metallic paint.
    float flop = vehGraze * vehGraze;
    float vehLum = vehLuma(diffuseColor.rgb);
    vec3 flopTint = mix(vec3(1.04, 1.02, 1.), mix(vec3(.74, .78, .86), vec3(.84, .86, .92), vehLum), flop);
    // Clear coat: a second near-mirror lobe (F0 0.045, roughness 0.025); rain makes it wetter. Light the coat
    // reflects never reaches the base coat.
    float fc = .045 + .955 * pow(vehGraze, 5.);
    float dark = 1. - smoothstep(.04, .35, vehLum);
    reflectedLight.directDiffuse *= flopTint * (1. - fc * .6);
    reflectedLight.indirectDiffuse *= flopTint * (1. - fc * .6);
    // Upward panels (hood, roof) on dark paints hold back broad sky coat and oversized broad direct spec so
    // overhead views stay deep piano lacquer instead of washing out silvery grey-white.
    float vehUp = smoothstep(.52, .9, vehWN.y);
    float vehCoatGain = mix(1.05 + dark * .15, mix(.24, .82, smoothstep(.03, .24, vehLum)), vehUp);
    reflectedLight.directSpecular *= mix(1., mix(.42, .95, smoothstep(.03, .24, vehLum)), vehUp);
    reflectedLight.indirectSpecular += vehEnv(vehR, mix(.022, .012, dark)) * fc * (vehCoatGain + uRain * .45) * vehOcc;
    // Dark paints keep a cool blue-grey contour on their shaded side instead of melting into a black hole.
    // Upward faces (hood, roof) skip it: they would turn blue-grey under the open sky.
    float vehSide = 1. - smoothstep(.45, .85, vehWN.y) * .8;
    reflectedLight.indirectSpecular += vec3(.03, .045, .068) * pow(vehGraze, 2.5) * dark * vehSide * vehOcc * (1. - vehNight * .5);
  } else if (vehMat > 2.5 && vehMat < 4.5) {
    // Rubber / trim: a faint ambient floor and grazing rim, so tyres and black plastic keep their silhouette
    // against a dark road at night (wheels never look like floating spokes). Tyres stay rougher and warmer.
    float tyre = vehMat < 3.5 ? 1. : 0.;
    float rim = pow(vehGraze, 3.) * (tyre > .5 ? .08 + vehNight * .1 : .16);
    vec3 floorTint = tyre > .5 ? vec3(.11, .105, .1) : vec3(.1, .12, .15);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * floorTint * (.35 + vehNight * (.65 + tyre * .4));
    reflectedLight.indirectSpecular += vehEnv(vehR, tyre > .5 ? .75 : .55) * rim * vehOcc;
  }
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `if (vehMat < .5) outgoingLight = vehPaintKnee(outgoingLight);
#include <opaque_fragment>`,
      )
  }
  material.customProgramCacheKey = () =>
    `guilinol-vehicle-r6-${batched ? 'batched' : options.instanced ? 'instanced' : 'mesh'}`
  return material
}

let sharedWalkMaterial: T.MeshStandardMaterial | undefined
/** One shared walk-world vehicle material (static cars, parked bikes, rider rigs' unpainted parts). */
export function vehicleMaterial(): T.MeshStandardMaterial {
  if (!sharedWalkMaterial) sharedWalkMaterial = createVehicleMaterial()
  return sharedWalkMaterial
}
