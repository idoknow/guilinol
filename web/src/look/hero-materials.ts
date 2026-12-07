// IDOK-1156 Module F (Step-1 Hero Waterfront Slice):
// High-precision physical material upgrades for Guilin's iconic waterfront hero landmark:
//   `shanhu_pagodas` (杉湖日月双塔): real oxidized cast-bronze Sun Pagoda + glazed ceramic & dark barrel-tile
//   Moon Pagoda + carved granite/lotus pedestal with waterline wet darkening & dusk/night dual-tone wash.
// Composes cleanly after `nightLit()` and honors `uMaterialOverhaul` (`?materialOverhaul=0` restores exact baseline).
import * as THREE from 'three'
import {shareAtmosphere} from './atmosphere'
import {materialOverhaulUniforms} from './material-overhaul'
import {hdMaterialSet} from './hd-materials'

type Shader = THREE.WebGLProgramParametersWithUniforms

const GLSL_NOISE_HELPERS = `
float hmHash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float hmHash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float hmNoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hmHash2(i), hmHash2(i + vec2(1.0, 0.0)), f.x),
    mix(hmHash2(i + vec2(0.0, 1.0)), hmHash2(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float hmNoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hmHash3(i), hmHash3(i + vec3(1,0,0)), f.x),
        mix(hmHash3(i + vec3(0,1,0)), hmHash3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hmHash3(i + vec3(0,0,1)), hmHash3(i + vec3(1,0,1)), f.x),
        mix(hmHash3(i + vec3(0,1,1)), hmHash3(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
float hmFbm3(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * hmNoise3(p);
    p = p * 2.06 + vec3(13.1, 7.7, 5.3);
    a *= 0.5;
  }
  return s;
}
`

function ensureUniformDecl(src: string, name: string, type: string): string {
  const re = new RegExp(`\\buniform\\s+${type}\\s+${name}\\b`)
  return re.test(src) ? '' : `uniform ${type} ${name};\n`
}

function patchShanhuSurfaces(mat: THREE.MeshStandardMaterial): void {
  if (mat.userData.__idok1156Patched) return
  mat.userData.__idok1156Patched = true
  mat.envMapIntensity = 1.22

  const previous = mat.onBeforeCompile
  const prevKey = mat.customProgramCacheKey()
  mat.customProgramCacheKey = () => `${prevKey}-idok1156-shanhu-v3`
  mat.onBeforeCompile = function (shader: Shader, renderer) {
    previous.call(this, shader, renderer)
    shareAtmosphere(shader)
    Object.assign(shader.uniforms, materialOverhaulUniforms)

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vShWorldNorm;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvShWorldNorm = normalize(mat3(modelMatrix) * objectNormal);',
      )

    const extraUniforms =
      ensureUniformDecl(shader.fragmentShader, 'uMaterialOverhaul', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uWaterLevel', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uTwilight', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uNight', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uRain', 'float')

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${extraUniforms}
varying vec3 vShWorldNorm;
float shRough;
float shMetal;
float shBumpH;
vec3 shExtraEmit;
${GLSL_NOISE_HELPERS}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
shRough = -1.0;
shMetal = -1.0;
shBumpH = 0.0;
shExtraEmit = vec3(0.0);
#if defined(USE_FOG) && defined(USE_MAP)
if (uMaterialOverhaul > 0.5) {
  vec2 cellCoord = clamp(floor(vMapUv * 4.0), vec2(0.0), vec2(3.0));
  float cellId = cellCoord.y * 4.0 + cellCoord.x;
  vec3 wp = vFogWorld;
  vec3 wn = normalize(vShWorldNorm);
  float dist = length(wp - cameraPosition);
  float nearFade = 1.0 - smoothstep(45.0, 210.0, dist);
  float duskWash = max(uNight, uTwilight * 0.92);
  float upFace = smoothstep(0.45, 0.85, abs(wn.y));
  float underEave = smoothstep(-0.15, -0.60, wn.y);
  // Roof planes facing the sky stay a dark bronze/tile silhouette at dusk (ref #07): no self-emission
  float roofUp = smoothstep(0.32, 0.55, wn.y);
  float wallMask = 1.0 - smoothstep(0.20, 0.45, abs(wn.y));
  // Corner/arris skeleton: normal discontinuity between flat pagoda faces (computed in uniform flow)
  float cornerEdge = smoothstep(0.10, 0.34, length(fwidth(vShWorldNorm))) * nearFade;

  // Storey rhythm (~3.4 m): crisp dark joint just above each eave + subtle soffit shadow under the next one
  float tierFrac = fract((wp.y - 151.0) / 3.4);
  float tierJoint = 1.0 - smoothstep(0.0, 0.11, tierFrac);
  float tierCrease = 1.0 - tierJoint * 0.42 - smoothstep(0.93, 1.0, tierFrac) * 0.18 * (1.0 - underEave);
  // Upward wall-wash cone: top 35% of each storey's facade, brightest right under the eave
  float washUp = smoothstep(0.62, 0.96, tierFrac);
  // Window / balustrade rhythm along each facade's horizontal tangent
  vec2 faceT = normalize(vec2(-wn.z, wn.x) + vec2(1e-4, 0.0));
  float faceU = dot(wp.xz, faceT);
  float winCol = 1.0 - smoothstep(0.16, 0.24, abs(fract(faceU * 0.62) - 0.5));
  float winRow = smoothstep(0.30, 0.36, tierFrac) * (1.0 - smoothstep(0.56, 0.62, tierFrac));
  float railRow = smoothstep(0.13, 0.16, tierFrac) * (1.0 - smoothstep(0.20, 0.23, tierFrac));
  float windowMask = max(winCol * winRow, railRow * 0.55) * wallMask;
  float aboveBase = smoothstep(149.5, 154.0, wp.y);
  // Shared structural gate: roofs, storey joints & corner arrises stay dark skeleton lines
  float emitGate = (1.0 - roofUp) * (1.0 - tierJoint * 0.85) * (1.0 - cornerEdge * 0.75) * aboveBase;

  if (cellId > 1.5 && cellId < 3.5) {
    // Cell 2 (bronze body) & Cell 3 (gold eaves/finial): Sun Pagoda (金铜日塔)
    // Real architectural oxidised bronze / gilt (#01): warm luminous antique bronze, never green or black.
    bool isGoldTrim = cellId > 2.5;
    float brushed = hmNoise2(vec2((wp.x + wp.z) * 3.8, wp.y * 1.4));
    float patina = hmFbm3(wp * 0.45);
    vec3 bronzeBase = isGoldTrim ? vec3(0.88, 0.63, 0.22) : vec3(0.62, 0.41, 0.16);
    vec3 bronzeLit = isGoldTrim ? vec3(0.99, 0.77, 0.32) : vec3(0.82, 0.56, 0.23);
    vec3 copperCol = mix(bronzeBase, bronzeLit, clamp(0.32 + 0.50 * patina + (brushed - 0.5) * 0.26, 0.0, 1.0));
    float texLum = clamp(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)) / 0.28, 0.88, 1.12);
    diffuseColor.rgb = copperCol * texLum * mix(1.0, tierCrease, 0.75);
    shMetal = isGoldTrim ? mix(0.74, 0.62, roofUp) : 0.66;
    shRough = isGoldTrim
      ? clamp(mix(0.28, 0.38, roofUp) + (0.5 - brushed) * 0.05 + (1.0 - patina) * 0.05, 0.26, 0.42)
      : clamp(mix(0.34, 0.42, roofUp) + (0.5 - brushed) * 0.07 + (1.0 - patina) * 0.08, 0.32, 0.48);
    float rib = sin((wp.x - wp.z) * 18.0) * upFace + sin((wp.x + wp.z) * 14.0) * (1.0 - upFace) * 0.5;
    shBumpH = (rib * 0.38 + (brushed - 0.5) * 0.55) * 0.14 * nearFade;

    // Dusk/night: saturated amber (#E88A18-#FFBC42) only in soffits, upper-wall wash & windows
    vec3 amber = mix(vec3(1.0, 0.44, 0.04), vec3(1.0, 0.58, 0.12), washUp * 0.55 + underEave * 0.25);
    float sunEmit = clamp(underEave * 0.52 + wallMask * washUp * 0.40 + windowMask * 0.34 + wallMask * 0.06, 0.0, 0.52);
    shExtraEmit += amber * duskWash * sunEmit * emitGate;
  } else if (cellId > 3.5 && cellId < 4.5) {
    // Cell 4 (plaster): Moon Pagoda (琉璃月塔) celadon-white glazed ceramic brickwork
    float brickU = fract(faceU * 2.2);
    float brickV = fract(wp.y * 4.5);
    float mortar = 1.0 - smoothstep(0.02, 0.08, min(min(brickU, 1.0 - brickU), min(brickV, 1.0 - brickV)));
    float glazeVar = hmNoise3(wp * 0.65);
    vec3 glazeCol = mix(vec3(0.68, 0.74, 0.79), vec3(0.84, 0.88, 0.91), glazeVar);
    diffuseColor.rgb = glazeCol * (1.0 - mortar * 0.12 * nearFade) * tierCrease;
    shMetal = 0.06;
    shRough = clamp(0.22 + mortar * 0.45 + (0.5 - glazeVar) * 0.10, 0.18, 0.65);
    shBumpH = ((glazeVar - 0.5) * 0.25 - mortar * 0.65) * 0.12 * nearFade;
    // Cool silver-white (#B8D6F4-#EAF4FF), same structured mask, a touch lower than the Sun Pagoda
    vec3 silver = mix(vec3(0.54, 0.76, 1.0), vec3(0.74, 0.88, 1.0), washUp * 0.5);
    float moonEmit = clamp(underEave * 0.40 + wallMask * washUp * 0.30 + windowMask * 0.26 + wallMask * 0.05, 0.0, 0.40);
    shExtraEmit += silver * duskWash * moonEmit * emitGate;
  } else if (cellId > 5.5 && cellId < 6.5) {
    // Cell 6 (slate): true Guilin charcoal-obsidian glazed barrel roof tiles (ref #01/#07, never navy blue!)
    float tilePhase = (wp.x * 0.72 + wp.z * 0.69) * 22.0;
    float tileRib = 0.5 + 0.5 * sin(tilePhase);
    float tileCourse = fract(wp.y * 5.2);
    float courseEdge = smoothstep(0.0, 0.18, tileCourse);
    float slateLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    vec3 neutralTile = vec3(slateLum * 0.94, slateLum * 0.96, slateLum * 0.98);
    diffuseColor.rgb = mix(neutralTile * 0.58, neutralTile * 1.12, tileRib * courseEdge);
    shMetal = 0.04;
    shRough = clamp(0.34 + (1.0 - tileRib) * 0.14, 0.28, 0.52);
    shBumpH = (cos(tilePhase) * 0.65 + (tileCourse - 0.5) * 0.4) * 0.18 * nearFade;
  } else if ((cellId > 4.5 && cellId < 5.5) || (cellId > 6.5 && cellId < 7.5)) {
    // Cell 5 (cinnabar vermilion lacquer) & Cell 7 (eave soffit: warm shadowed antique bronze-wood, not bright cyan-green)
    float grain = hmNoise2(vec2((wp.x + wp.z) * 4.0, wp.y * 9.0));
    if (cellId > 6.5) {
      vec3 antiqueSoffit = mix(diffuseColor.rgb, vec3(0.28, 0.21, 0.12), 0.68);
      diffuseColor.rgb = antiqueSoffit * (0.86 + 0.18 * grain) * tierCrease;
      shMetal = 0.35;
      shRough = 0.42 + (0.5 - grain) * 0.10;
    } else {
      diffuseColor.rgb *= (0.90 + 0.18 * grain) * tierCrease;
      shMetal = 0.04;
      shRough = 0.34 + (0.5 - grain) * 0.10;
    }
    shBumpH = (grain - 0.5) * 0.10 * nearFade;
    if (cellId > 4.5 && cellId < 5.5) {
      shExtraEmit += vec3(1.0, 0.40, 0.10) * duskWash * smoothstep(150.0, 155.0, wp.y) * (1.0 - roofUp) * wallMask * 0.08;
    }
  } else if (cellId < 1.5 || (cellId > 9.5 && cellId < 10.5)) {
    // Cell 0 (stone), Cell 1 (granite promenade), Cell 10 (lotus white marble pedestal)
    float stFine = hmFbm3(wp * 1.4);
    float stCoarse = hmFbm3(wp * 0.28);
    vec3 stoneTint = mix(vec3(0.76, 0.75, 0.71), vec3(0.94, 0.92, 0.88), stCoarse);
    diffuseColor.rgb *= stoneTint * (0.90 + 0.20 * stFine);
    shMetal = 0.0;
    shRough = clamp(0.72 + (0.5 - stFine) * 0.18, 0.50, 0.92);
    shBumpH = (stFine - 0.5) * 0.26 * nearFade;

    // Waterline 0..0.62 m capillary wet darkening, specular sheen & subtle river moss on lake pedestals
    float hAbove = wp.y - uWaterLevel;
    float jitter = (stCoarse - 0.5) * 0.14;
    float wetBand = 1.0 - smoothstep(0.02, 0.52, hAbove + jitter);
    if (hAbove < 0.72) {
      float mossMask = smoothstep(-0.05, 0.08, hAbove + jitter) * (1.0 - smoothstep(0.18, 0.44, hAbove + jitter))
        * smoothstep(0.42, 0.75, hmFbm3(wp * 1.9 + 3.1));
      diffuseColor.rgb *= mix(1.0, 0.46, wetBand);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.16, 0.08), mossMask * 0.55);
      shRough = mix(shRough, 0.15, wetBand * 0.88);
      shRough = mix(shRough, 0.48, mossMask * 0.5);
    }
    shExtraEmit += vec3(0.55, 0.48, 0.36) * duskWash * smoothstep(148.6, 150.5, wp.y) * (1.0 - smoothstep(151.5, 154.0, wp.y)) * 0.14;
  }

  if (uRain > 0.01 && shRough >= 0.0) {
    shRough *= mix(1.0, 0.55, uRain);
  }
}
#endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
if (shRough >= 0.0) roughnessFactor = clamp(shRough, 0.12, 0.96);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
if (shMetal >= 0.0) metalnessFactor = clamp(shMetal, 0.0, 0.96);`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
if (uMaterialOverhaul > 0.5 && abs(shBumpH) > 1e-5) {
  vec3 shDpx = dFdx(-vViewPosition), shDpy = dFdy(-vViewPosition);
  float shHx = dFdx(shBumpH), shHy = dFdy(shBumpH);
  if (abs(shHx) + abs(shHy) > 1e-5) {
    vec3 shR1 = cross(shDpy, normal), shR2 = cross(normal, shDpx);
    float shDet = dot(shDpx, shR1);
    if (abs(shDet) > 1e-7) {
      vec3 shGrad = shHx * shR1 + shHy * shR2;
      float shBound = max(abs(shDet), length(shGrad) * 3.5);
      normal = normalize(normal - sign(shDet) * shGrad / shBound);
    }
  }
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (uMaterialOverhaul > 0.5) {
  totalEmissiveRadiance += shExtraEmit;
}`,
      )
  }
  mat.needsUpdate = true
}

function patchShanhuGlowLit(mat: THREE.MeshStandardMaterial): void {
  if (mat.userData.__idok1156Patched) return
  mat.userData.__idok1156Patched = true
  mat.envMapIntensity = 1.1
  const previous = mat.onBeforeCompile
  const prevKey = mat.customProgramCacheKey()
  mat.customProgramCacheKey = () => `${prevKey}-idok1156-shanhu-glow-v3`
  mat.onBeforeCompile = function (shader: Shader, renderer) {
    previous.call(this, shader, renderer)
    shareAtmosphere(shader)
    Object.assign(shader.uniforms, materialOverhaulUniforms)
    const extraUniforms =
      ensureUniformDecl(shader.fragmentShader, 'uMaterialOverhaul', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uTwilight', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uNight', 'float')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${extraUniforms}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (uMaterialOverhaul > 0.5) {
  float duskRamp = max(uTwilight * 0.90, uNight) - uNight;
  // Separate warm gold Sun Pagoda glow vs crisp cool silver-white Moon Pagoda glow via vertex/albedo chroma
  float isCoolMoon = smoothstep(-0.02, 0.04, diffuseColor.b - diffuseColor.r * 0.92);
  vec3 tintScale = mix(vec3(1.06, 0.88, 0.66), vec3(0.74, 0.92, 1.20), isCoolMoon);
  if (duskRamp > 0.005) {
    totalEmissiveRadiance += diffuseColor.rgb * emissive * tintScale * duskRamp * 0.72;
  }
  totalEmissiveRadiance *= tintScale;
  float glLum = dot(totalEmissiveRadiance, vec3(0.2126, 0.7152, 0.0722));
  totalEmissiveRadiance = max(mix(vec3(glLum), totalEmissiveRadiance, 1.10), vec3(0.0));
  float glPeak = max(max(totalEmissiveRadiance.r, totalEmissiveRadiance.g), totalEmissiveRadiance.b);
  if (glPeak > 1.25) totalEmissiveRadiance *= (1.25 + (glPeak - 1.25) * 0.25) / glPeak;
}`,
      )
  }
  mat.needsUpdate = true
}

function patchArchitecturalHero(
  mat: THREE.MeshStandardMaterial,
  kind: 'xiaoyao_joinery' | 'xiaoyao_stone' | 'xiaoyao_brick' | 'dongxi_brick' | 'dongxi_surfaces',
): void {
  if (mat.userData.__idok1156Patched) return
  mat.userData.__idok1156Patched = true
  mat.envMapIntensity = kind === 'xiaoyao_joinery' ? 0.92 : kind === 'xiaoyao_stone' ? 0.34 : 0.45

  const previous = mat.onBeforeCompile
  const prevKey = mat.customProgramCacheKey()
  mat.customProgramCacheKey = () => `${prevKey}-idok1156-hero-${kind}-v2`
  mat.onBeforeCompile = function (shader: Shader, renderer) {
    previous.call(this, shader, renderer)
    shareAtmosphere(shader)
    Object.assign(shader.uniforms, materialOverhaulUniforms)
    if (kind === 'xiaoyao_joinery') {
      const hdWood = hdMaterialSet('wood')
      Object.assign(shader.uniforms, {
        uHdWoodColor: hdWood.color,
        uHdWoodArm: hdWood.arm,
        uHdWoodReady: hdWood.ready,
      })
    }

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHrWorldNorm;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvHrWorldNorm = normalize(mat3(modelMatrix) * objectNormal);',
      )

    const extraUniforms =
      ensureUniformDecl(shader.fragmentShader, 'uMaterialOverhaul', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uWaterLevel', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uTwilight', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uNight', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uRain', 'float') +
      (kind === 'xiaoyao_joinery' ? 'uniform sampler2D uHdWoodColor, uHdWoodArm;\nuniform bool uHdWoodReady;\n' : '')

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${extraUniforms}
varying vec3 vHrWorldNorm;
float hrRough;
float hrMetal;
float hrBumpH;
vec3 hrExtraEmit;
${GLSL_NOISE_HELPERS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
hrRough = -1.0;
hrMetal = -1.0;
hrBumpH = 0.0;
hrExtraEmit = vec3(0.0);
#ifdef USE_FOG
if (uMaterialOverhaul > 0.5) {
  vec3 wp = vFogWorld;
  vec3 wn = normalize(vHrWorldNorm);
  float dist = length(wp - cameraPosition);
  float nearFade = 1.0 - smoothstep(45.0, 210.0, dist);
  float duskWash = max(uNight, uTwilight * 0.88);
  float roofUp = smoothstep(0.35, 0.65, wn.y);
  float underEave = smoothstep(-0.15, -0.58, wn.y);
  float fineN = hmFbm3(wp * 2.1);
  float coarseN = hmFbm3(wp * 0.42);
  ${
    kind === 'xiaoyao_joinery'
      ? `
  // Tang-style cinnabar vermilion timber lacquer + antique gilt cornice wash + 1K Poly Haven wood grain PBR
  float woodGrain = hmNoise2(vec2((wp.x + wp.z) * 4.5, wp.y * 11.0));
  diffuseColor.rgb *= (0.88 + 0.22 * woodGrain) * (0.93 + 0.14 * coarseN);
  hrMetal = 0.08;
  hrRough = clamp(0.32 + (0.5 - woodGrain) * 0.12, 0.24, 0.50);
  if (uHdWoodReady && nearFade > 0.02) {
    vec2 wUv = vec2((wp.x + wp.z) * 0.42, wp.y * 0.65);
    vec3 wAlb = texture2D(uHdWoodColor, wUv).rgb;
    vec3 wArm = texture2D(uHdWoodArm, wUv).rgb;
    float wLum = dot(wAlb, vec3(0.2126, 0.7152, 0.0722));
    diffuseColor.rgb *= mix(1.0, clamp(0.99 + (wLum - 0.09) * 2.2, 0.84, 1.18), 0.36 * nearFade) * mix(1.0, wArm.r, 0.14 * nearFade);
    hrRough = mix(hrRough, clamp(wArm.g * 0.62, 0.22, 0.56), 0.45 * nearFade);
  }
  hrBumpH = (woodGrain - 0.5) * 0.14 * nearFade;
  hrExtraEmit += vec3(1.0, 0.52, 0.14) * duskWash * (underEave * 0.46 + (1.0 - roofUp) * 0.12);
  `
      : kind === 'xiaoyao_stone'
        ? `
  // Carved white marble/granite terrace balustrades with restrained warm stone tone & bottom damp contact
  diffuseColor.rgb *= mix(vec3(0.80, 0.79, 0.75), vec3(0.95, 0.94, 0.90), coarseN) * (0.91 + 0.18 * fineN);
  hrMetal = 0.0;
  hrRough = clamp(0.68 + (0.5 - fineN) * 0.16, 0.50, 0.88);
  hrBumpH = (fineN - 0.5) * 0.22 * nearFade;
  float hB = wp.y - uWaterLevel;
  if (hB < 1.15) {
    float wb = 1.0 - smoothstep(0.05, 0.55, hB + (coarseN - 0.5) * 0.14);
    diffuseColor.rgb *= mix(1.0, 0.48, wb);
    hrRough = mix(hrRough, 0.16, wb * 0.85);
  }
  `
        : kind === 'xiaoyao_brick' || kind === 'dongxi_brick'
          ? `
  // Authentic Guilin Tang/Ming weathered blue-grey brick courses & dark charcoal glazed barrel roof tiles
  float isRoof = roofUp;
  float brickRow = fract(wp.y * 5.6);
  float brickCol = fract((wp.x + wp.z) * 2.4 + floor(wp.y * 5.6) * 0.5);
  float mortar = 1.0 - smoothstep(0.02, 0.09, min(min(brickRow, 1.0 - brickRow), min(brickCol, 1.0 - brickCol)));
  float tileRib = 0.5 + 0.5 * sin((wp.x * 0.72 + wp.z * 0.69) * 20.0);
  if (isRoof > 0.5) {
    float lumR = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    vec3 charTile = vec3(lumR * 0.94, lumR * 0.96, lumR * 0.98);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(charTile * 0.65, charTile * 1.12, tileRib), 0.75);
    hrMetal = 0.04;
    hrRough = clamp(0.36 + (1.0 - tileRib) * 0.14, 0.28, 0.54);
    hrBumpH = (tileRib - 0.5) * 0.20 * nearFade;
  } else {
    diffuseColor.rgb *= (0.86 + 0.24 * fineN) * (1.0 - mortar * 0.18 * nearFade);
    hrMetal = 0.0;
    hrRough = clamp(0.82 + mortar * 0.12 + (0.5 - fineN) * 0.10, 0.68, 0.95);
    hrBumpH = ((fineN - 0.5) * 0.35 - mortar * 0.55) * 0.20 * nearFade;
  }
  `
          : `
  // Dongxixiang timber/plaster/roof architectural surfaces (leaves ground pave 100% to IDOK-1039)
  float grainD = hmNoise2(vec2((wp.x + wp.z) * 4.2, wp.y * 7.5));
  diffuseColor.rgb *= (0.91 + 0.18 * grainD);
  hrMetal = 0.02;
  hrRough = mix(0.68, 0.38, roofUp) + (0.5 - grainD) * 0.12;
  hrBumpH = (grainD - 0.5) * 0.14 * nearFade;
  hrExtraEmit += vec3(1.0, 0.56, 0.18) * duskWash * underEave * 0.28;
  `
  }
  if (uRain > 0.01 && hrRough >= 0.0) {
    hrRough *= mix(1.0, 0.56, uRain);
  }
}
#endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
if (hrRough >= 0.0) roughnessFactor = clamp(hrRough, 0.12, 0.96);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
if (hrMetal >= 0.0) metalnessFactor = clamp(hrMetal, 0.0, 0.95);`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
if (uMaterialOverhaul > 0.5 && abs(hrBumpH) > 1e-5) {
  vec3 hrDpx = dFdx(-vViewPosition), hrDpy = dFdy(-vViewPosition);
  float hrHx = dFdx(hrBumpH), hrHy = dFdy(hrBumpH);
  if (abs(hrHx) + abs(hrHy) > 1e-5) {
    vec3 hrR1 = cross(hrDpy, normal), hrR2 = cross(normal, hrDpx);
    float hrDet = dot(hrDpx, hrR1);
    if (abs(hrDet) > 1e-7) {
      vec3 hrGrad = hrHx * hrR1 + hrHy * hrR2;
      float hrBound = max(abs(hrDet), length(hrGrad) * 3.5);
      normal = normalize(normal - sign(hrDet) * hrGrad / hrBound);
    }
  }
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (uMaterialOverhaul > 0.5) {
  totalEmissiveRadiance += hrExtraEmit;
}`,
      )
  }
  mat.needsUpdate = true
}

/** Called from landmarks.ts after nightLit() on decoded landmark scenes (leaves bluestone pave 100% to IDOK-1039). */
export function upgradeHeroLandmark(entryId: string, root: THREE.Object3D): void {
  const seen = new Set<THREE.Material>()
  if (entryId === 'shanhu_pagodas') {
    root.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return
      for (const mat of [node.material].flat()) {
        if (!(mat instanceof THREE.MeshStandardMaterial) || seen.has(mat)) continue
        seen.add(mat)
        if (mat.name === 'd_surfaces') patchShanhuSurfaces(mat)
        else if (mat.name === 'glow_lit') patchShanhuGlowLit(mat)
      }
    })
  } else if (entryId === 'xiaoyao_tower') {
    root.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return
      for (const mat of [node.material].flat()) {
        if (!(mat instanceof THREE.MeshStandardMaterial) || seen.has(mat)) continue
        seen.add(mat)
        if (mat.name === 'joinery_lit') patchArchitecturalHero(mat, 'xiaoyao_joinery')
        else if (mat.name === 'stone_lit') patchArchitecturalHero(mat, 'xiaoyao_stone')
        else if (mat.name === 'brick_lit') patchArchitecturalHero(mat, 'xiaoyao_brick')
      }
    })
  } else if (entryId === 'dongxixiang') {
    root.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return
      for (const mat of [node.material].flat()) {
        if (!(mat instanceof THREE.MeshStandardMaterial) || seen.has(mat)) continue
        seen.add(mat)
        if (mat.name === 'brick') patchArchitecturalHero(mat, 'dongxi_brick')
        else if (mat.name === 'A_surfaces') patchArchitecturalHero(mat, 'dongxi_surfaces')
      }
    })
  }
}
