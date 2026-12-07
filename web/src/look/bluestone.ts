import * as THREE from 'three'
import {shareAtmosphere} from './atmosphere'
import {look} from './config'
import {lampUniforms} from './lamp-pools'
import {groundUpgradeUniforms} from './urban-ground'

// IDOK-1039: Guilin karst-limestone bluestone paving PBR shader system.
// Unifies landmark bluestone (`wangcheng_market`, `dongxixiang`, `duxiu`, `xiaoyao_tower`,
// `fubo`, `diecai`, `wangcheng_mall`), shared pedestrian streets (`streetSurfaceMat` vSurface ≈ 1),
// adjacent wet asphalt harmony, and historic-quarter urban setback blending with:
//   - 0 extra draw calls (chains cleanly after `nightStreets`, `tileMaterial`, `urbanGround`)
//   - 1 shared 512x512 opaque (A=255) mipmapped DataTexture (1 MB VRAM, 0 network requests)
//   - Zero conflicts with IDOK-1156 (avoids `tileMaterial` body & `urban-ground.ts`; auto-scales
//     analytic sky bounce under `#ifdef USE_ENVMAP` when PMREM IBL is present).

type Shader = THREE.WebGLProgramParametersWithUniforms
export type PavingQualityTier = 'low' | 'mid' | 'high'

export const BLUESTONE_STYLE = {
  MAIN_STREET: 0,
  NARROW_ALLEY: 1,
  RIVERSIDE: 2,
  COURTYARD: 3,
  EDGESTONE: 4,
  MODERN: 5,
  OLD_CITY_SIDEWALK: 6,
} as const

export type BluestoneStyle = (typeof BLUESTONE_STYLE)[keyof typeof BLUESTONE_STYLE]

export const pavingQualityUniform = {value: 1.0}

export function setPavingQuality(tier: PavingQualityTier): void {
  pavingQualityUniform.value = tier === 'high' ? 2.0 : tier === 'mid' ? 1.0 : 0.0
}

export function getPavingQuality(): number {
  return pavingQualityUniform.value
}

// Deterministic integer hash for seamless periodic texture synthesis (Node & browser safe).
function ihash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function addPeriodicOctave(
  out: Float32Array,
  size: number,
  freqX: number,
  freqY: number,
  amp: number,
  seed: number,
): void {
  const grid = new Float32Array(freqX * freqY)
  for (let gy = 0; gy < freqY; gy++) {
    for (let gx = 0; gx < freqX; gx++) {
      grid[gy * freqX + gx] = ihash(gx, gy, seed) - 0.5
    }
  }
  const ix0 = new Uint16Array(size)
  const ix1 = new Uint16Array(size)
  const fx = new Float32Array(size)
  for (let x = 0; x < size; x++) {
    const u = (x * freqX) / size
    const i = Math.floor(u)
    const t = u - i
    ix0[x] = i % freqX
    ix1[x] = (i + 1) % freqX
    fx[x] = t * t * (3 - 2 * t)
  }
  for (let y = 0; y < size; y++) {
    const v = (y * freqY) / size
    const j = Math.floor(v)
    const t = v - j
    const fy = t * t * (3 - 2 * t)
    const r0 = (j % freqY) * freqX
    const r1 = ((j + 1) % freqY) * freqX
    const row = y * size
    for (let x = 0; x < size; x++) {
      const a = grid[r0 + ix0[x]]
      const b = grid[r0 + ix1[x]]
      const d = grid[r1 + ix0[x]]
      const e = grid[r1 + ix1[x]]
      const top = a + (b - a) * fx[x]
      const bot = d + (e - d) * fx[x]
      out[row + x] += (top + (bot - top) * fy) * amp
    }
  }
}

function isLikelyMobile(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
}

let cachedBluestoneTex: THREE.DataTexture | null = null

// Shared 512x512 pure-opaque (A=255) tileable bluestone detail texture (1 MB VRAM, 0 fetches):
//   R: bush-hammered karst limestone chisel grain + gentle stone micro-undulation (never coarse salt-pepper)
//   G: fine white calcite mineral veins (>0.62) + sparse karst micro-pitting (<0.32), centered at 0.50
//   B: multi-octave smooth organic puddle basin / aging / moss distribution field
//   A: 255 everywhere (Metal / ANGLE / iOS mipmap safe)
export function sharedBluestoneTexture(): THREE.DataTexture {
  if (cachedBluestoneTex) return cachedBluestoneTex
  const size = 512
  const count = size * size
  const chisel = new Float32Array(count)
  const warpX = new Float32Array(count)
  const warpY = new Float32Array(count)
  const basin = new Float32Array(count)
  const pits = new Float32Array(count)

  // R: gentle slab undulation + fine directional bush-hammered chisel marks + limestone mineral grain
  addPeriodicOctave(chisel, size, 6, 6, 0.24, 17)
  addPeriodicOctave(chisel, size, 16, 16, 0.2, 43)
  addPeriodicOctave(chisel, size, 48, 96, 0.18, 89)
  addPeriodicOctave(chisel, size, 96, 64, 0.14, 137)
  addPeriodicOctave(chisel, size, 160, 160, 0.1, 193)

  // Domain warp fields for organic hairline calcite veins & micro-pitting
  addPeriodicOctave(warpX, size, 4, 4, 0.65, 233)
  addPeriodicOctave(warpX, size, 12, 12, 0.28, 277)
  addPeriodicOctave(warpY, size, 4, 4, 0.65, 313)
  addPeriodicOctave(warpY, size, 12, 12, 0.28, 367)
  addPeriodicOctave(pits, size, 32, 32, 0.55, 409)
  addPeriodicOctave(pits, size, 96, 96, 0.45, 457)

  // B: smooth organic puddle basins & macro weathering blotches
  addPeriodicOctave(basin, size, 4, 4, 0.42, 503)
  addPeriodicOctave(basin, size, 8, 8, 0.3, 563)
  addPeriodicOctave(basin, size, 20, 20, 0.2, 619)
  addPeriodicOctave(basin, size, 44, 44, 0.1, 683)

  const rgba = new Uint8Array(count * 4)
  const twoPi = Math.PI * 2
  for (let y = 0; y < size; y++) {
    const row = y * size
    const v = y / size
    for (let x = 0; x < size; x++) {
      const i = row + x
      const u = x / size
      const fineGrit = (ihash(x, y, 743) - 0.5) * 0.08
      const r = Math.max(0.08, Math.min(0.92, 0.5 + chisel[i] * 0.82 + fineGrit))

      // Seamless periodic calcite veins via warped diagonal phases (narrow crisp threads)
      const p1 = (u * 2.0 + v * 1.0 + warpX[i] * 0.42) * twoPi
      const p2 = (u * 1.0 - v * 3.0 + warpY[i] * 0.38) * twoPi
      const ridge1 = Math.max(0, 1.0 - Math.abs(Math.sin(p1)) * 11.5) ** 2.2
      const ridge2 = Math.max(0, 1.0 - Math.abs(Math.sin(p2 + 1.4)) * 13.0) ** 2.4 * 0.72
      const veinMask = Math.max(0, Math.min(1, 0.35 + basin[i] * 1.5))
      const vein = Math.min(1, (ridge1 + ridge2) * veinMask)
      // Sparse limestone dissolution pits
      const pitRaw = Math.max(0, -pits[i] - 0.19) * 2.4
      const pit = Math.min(0.42, pitRaw)
      const g = Math.max(0.06, Math.min(0.96, 0.5 + vein * 0.44 - pit))

      const b = Math.max(0.04, Math.min(0.96, 0.5 + basin[i] * 0.92))
      const o = i * 4
      rgba[o] = Math.round(r * 255)
      rgba[o + 1] = Math.round(g * 255)
      rgba[o + 2] = Math.round(b * 255)
      rgba[o + 3] = 255
    }
  }

  const tex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat, THREE.UnsignedByteType)
  tex.colorSpace = THREE.NoColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.generateMipmaps = true
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.anisotropy = isLikelyMobile() ? 4 : 8
  tex.needsUpdate = true
  cachedBluestoneTex = tex
  return tex
}

// Mirror of the GLSL world-space zone classifier for deterministic unit testing.
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

function softBox(
  x: number,
  z: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  feather: number,
): number {
  const wx = smoothstep(minX - feather, minX + feather, x) * (1 - smoothstep(maxX - feather, maxX + feather, x))
  const wz = smoothstep(minZ - feather, minZ + feather, z) * (1 - smoothstep(maxZ - feather, maxZ + feather, z))
  return wx * wz
}

export interface BluestoneZoneWeights {
  mainStreet: number
  narrowAlley: number
  courtyard: number
  riverside: number
  historic: number
  oldCitySidewalk: number
}

// World-space paving zone weights matching GLSL `bsZoneWeights(vec2 wp)` & `bsOldCityWeight`.
export function classifyBluestoneZone(x: number, z: number): BluestoneZoneWeights {
  // 1. Dongxixiang + Zhengyang Pedestrian Street + Wangcheng Market/Mall historic main-street corridor
  const zhengyangCore = softBox(x, z, -695, -510, -205, 220, 12)
  const dongxiPlaza = softBox(x, z, -650, -370, -215, -75, 10)
  const mainStreetRaw = Math.max(zhengyangCore, dongxiPlaza)

  // 2. Jiangnan Alley (dongxixiang narrow lanes) & east Dongxixiang side alleys
  const narrowAlley = softBox(x, z, -455, -355, -315, -155, 9)

  // 3. Jingjiang Princes' City + Duxiu Peak ancient royal courtyard
  const courtyard = softBox(x, z, -705, -455, -740, -215, 10)

  // 4. Riverside & lakeshore bluestone promenades: Ronghu/Gunanmen, Shanhu, Binjiang/Xiaoyao/Fubo
  const ronghuShore = softBox(x, z, -1620, -1180, 40, 260, 14)
  const shanhuShore = softBox(x, z, -1060, -760, 420, 720, 14)
  const binjiangShore = softBox(x, z, -340, -140, -760, 120, 14)
  const riverside = Math.max(ronghuShore, shanhuShore, binjiangShore)

  const mainStreet = mainStreetRaw * (1 - narrowAlley * 0.92) * (1 - courtyard * 0.85)
  const historic = Math.min(1, Math.max(mainStreet, narrowAlley, courtyard, riverside))

  // 5. Guilin old-city municipal sidewalks (Taiping/Lequn/Jiefang/Yiwu/Xinyi/Zhongshan/Shizijie/Wenming/Minzhu/Chuanshan)
  const oldCityRaw = softBox(x, z, -1820, 480, -1520, 1320, 24)
  const oldCitySidewalk = oldCityRaw * (1 - historic)
  return {mainStreet, narrowAlley, courtyard, riverside, historic, oldCitySidewalk}
}

// Explicit landmark material whitelist for bluestone paving (never touches ruinGlass, walls, signs, or shanhu_pagodas).
const LANDMARK_PAVING_STYLES: Record<string, Record<string, BluestoneStyle>> = {
  wangcheng_market: {
    pave: BLUESTONE_STYLE.MAIN_STREET,
    edgeStone: BLUESTONE_STYLE.EDGESTONE,
  },
  dongxixiang: {
    pave: BLUESTONE_STYLE.NARROW_ALLEY,
  },
  duxiu: {
    pave: BLUESTONE_STYLE.COURTYARD,
  },
  xiaoyao_tower: {
    court_pave: BLUESTONE_STYLE.COURTYARD,
  },
  fubo: {
    pave: BLUESTONE_STYLE.RIVERSIDE,
  },
  diecai: {
    pave: BLUESTONE_STYLE.RIVERSIDE,
  },
  wangcheng_mall: {
    wangcheng_pave: BLUESTONE_STYLE.MAIN_STREET,
  },
}

export function resolveLandmarkBluestoneStyle(landmarkId: string, materialName: string): BluestoneStyle | null {
  const byMat = LANDMARK_PAVING_STYLES[landmarkId]
  if (!byMat) return null
  const style = byMat[materialName]
  return style === undefined ? null : style
}

const roadLampColor = new THREE.Color(look.roadLight)

function ensureUniformDecl(src: string, name: string, type: string): string {
  const re = new RegExp(`\\buniform\\s+${type}\\s+${name}\\b`)
  return re.test(src) ? '' : `uniform ${type} ${name};\n`
}

// Shared GLSL core: anti-tiled Guilin karst bluestone lattice, physical roughness/normal,
// non-uniform rain puddles, subtle rain ripples, and linear Schlick Fresnel sky + warm lantern streaks.
const BLUESTONE_COMMON_GLSL = `
float bsHash1(float p) {
  return fract(sin(p * 127.1 + 311.7) * 43758.5453123);
}
float bsHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec2 bsHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float bsSoftBox(vec2 p, vec2 bMin, vec2 bMax, float f) {
  vec2 s = smoothstep(bMin - f, bMin + f, p) * (1.0 - smoothstep(bMax - f, bMax + f, p));
  return s.x * s.y;
}

// World-space historic zone weights: x=mainStreet, y=narrowAlley, z=courtyard, w=riverside.
vec4 bsZoneWeights(vec2 wp) {
  float zy = bsSoftBox(wp, vec2(-695.0, -205.0), vec2(-510.0, 220.0), 12.0);
  float dx = bsSoftBox(wp, vec2(-650.0, -215.0), vec2(-370.0, -75.0), 10.0);
  float mainRaw = max(zy, dx);
  float alley = bsSoftBox(wp, vec2(-455.0, -315.0), vec2(-355.0, -155.0), 9.0);
  float court = bsSoftBox(wp, vec2(-705.0, -740.0), vec2(-455.0, -215.0), 10.0);
  float rh = bsSoftBox(wp, vec2(-1620.0, 40.0), vec2(-1180.0, 260.0), 14.0);
  float sh = bsSoftBox(wp, vec2(-1060.0, 420.0), vec2(-760.0, 720.0), 14.0);
  float bj = bsSoftBox(wp, vec2(-340.0, -760.0), vec2(-140.0, 120.0), 14.0);
  float river = max(rh, max(sh, bj));
  float mainS = mainRaw * (1.0 - alley * 0.92) * (1.0 - court * 0.85);
  return vec4(mainS, alley, court, river);
}

float bsOldCityEnvelope(vec2 wp) {
  return bsSoftBox(wp, vec2(-1820.0, -1520.0), vec2(480.0, 1320.0), 24.0);
}

float bsOldCityWeight(vec2 wp, float scenicHist) {
  return bsOldCityEnvelope(wp) * (1.0 - scenicHist);
}

struct BsEval {
  vec3 albedo;
  vec3 worldNormal;
  float roughness;
  float puddle;
  float joint;
  float wet;
  float historic;
};

// Style parameters packed cleanly per paving archetype:
//   0 MAIN_STREET, 1 NARROW_ALLEY, 2 RIVERSIDE, 3 COURTYARD, 4 EDGESTONE, 5 MODERN, 6 OLD_CITY_SIDEWALK
BsEval bsEvalPaving(
  vec2 wp,
  vec2 wpFw,
  float dist,
  float flatG,
  float styleF,
  float historicWeight,
  float rain,
  float pavingQuality,
  float uTimeVal
) {
  BsEval o;
  o.historic = historicWeight;
  float nearFade = 1.0 - smoothstep(140.0, 340.0, dist);
  float microFade = 1.0 - smoothstep(26.0, 95.0, dist);
  float chipFade = 1.0 - smoothstep(6.0, 20.0, dist);

  // Per-style physical dimensions & material properties (R3 calibrated against Guilin refs #01/#09/#10)
  float rowW = 0.42;
  float colL = 0.96;
  float halfJoint = 0.0065;
  float bevelW = 0.018;
  float tiltAmp = 0.026;
  float warpAmp = 0.004;
  float mossAmt = 0.05;
  float patinaStrength = 0.72;
  float baseDryRough = 0.56;
  float edgeDryRough = 0.90;
  float blockVarAmp = 0.18;
  // Warm-neutral Guilin limestone (R≈G≈B so gradeDay 1.22x saturation never turns shaded slabs blue)
  vec3 colBase = vec3(0.242, 0.246, 0.244);     // neutral-warm Guilin bluestone anchor
  vec3 colWarm = vec3(0.284, 0.276, 0.260);     // sunlit weathered limestone
  vec3 colDark = vec3(0.168, 0.172, 0.174);     // natural darker slate slab (never harsh black)
  vec3 colLight = vec3(0.314, 0.316, 0.312);    // sun-bleached mineral slab

  if (styleF > 0.5 && styleF < 1.5) {
    // 1: NARROW_ALLEY (Daxu / Jiangnan ancient flagstones)
    rowW = 0.52;
    colL = 0.88;
    halfJoint = 0.0094;
    bevelW = 0.024;
    tiltAmp = 0.040;
    warpAmp = 0.015;
    mossAmt = 0.42;
    patinaStrength = 0.95;
    baseDryRough = 0.42;
    edgeDryRough = 0.90;
    blockVarAmp = 0.20;
    colBase = vec3(0.178, 0.184, 0.186);
    colWarm = vec3(0.218, 0.212, 0.198);
    colDark = vec3(0.122, 0.128, 0.132);
    colLight = vec3(0.252, 0.256, 0.252);
  } else if (styleF >= 1.5 && styleF < 2.5) {
    // 2: RIVERSIDE (Ronghu / Binjiang / Lijiang promenade)
    rowW = 0.39;
    colL = 0.84;
    halfJoint = 0.0056;
    bevelW = 0.016;
    tiltAmp = 0.022;
    warpAmp = 0.003;
    mossAmt = 0.18;
    patinaStrength = 0.56;
    baseDryRough = 0.56;
    edgeDryRough = 0.88;
    blockVarAmp = 0.16;
    colBase = vec3(0.218, 0.226, 0.226);
    colWarm = vec3(0.254, 0.250, 0.236);
    colDark = vec3(0.154, 0.160, 0.164);
    colLight = vec3(0.286, 0.290, 0.288);
  } else if (styleF >= 2.5 && styleF < 3.5) {
    // 3: COURTYARD (Jingjiang Princes' City / Duxiu / Xiaoyao ceremonial slabs)
    rowW = 0.58;
    colL = 0.98;
    halfJoint = 0.0046;
    bevelW = 0.012;
    tiltAmp = 0.014;
    warpAmp = 0.001;
    mossAmt = 0.03;
    patinaStrength = 0.50;
    baseDryRough = 0.58;
    edgeDryRough = 0.86;
    blockVarAmp = 0.12;
    colBase = vec3(0.250, 0.254, 0.252);
    colWarm = vec3(0.280, 0.275, 0.264);
    colDark = vec3(0.192, 0.196, 0.198);
    colLight = vec3(0.304, 0.306, 0.302);
  } else if (styleF >= 3.5 && styleF < 4.5) {
    // 4: EDGESTONE (bush-hammered kerb granite strips)
    rowW = 0.30;
    colL = 0.95;
    halfJoint = 0.0048;
    bevelW = 0.014;
    tiltAmp = 0.012;
    warpAmp = 0.002;
    mossAmt = 0.03;
    patinaStrength = 0.18;
    baseDryRough = 0.78;
    edgeDryRough = 0.92;
    blockVarAmp = 0.13;
    colBase = vec3(0.256, 0.258, 0.254);
    colWarm = vec3(0.282, 0.278, 0.266);
    colDark = vec3(0.200, 0.204, 0.204);
    colLight = vec3(0.306, 0.308, 0.304);
  } else if (styleF >= 4.5 && styleF < 5.5) {
    // 5: MODERN (outer-city granite sidewalks — clean anti-tiled light-neutral granite)
    rowW = 0.56;
    colL = 0.84;
    halfJoint = 0.0038;
    bevelW = 0.008;
    tiltAmp = 0.008;
    warpAmp = 0.0;
    mossAmt = 0.0;
    patinaStrength = 0.28;
    baseDryRough = 0.66;
    edgeDryRough = 0.88;
    blockVarAmp = 0.11;
    colBase = vec3(0.274, 0.278, 0.278);
    colWarm = vec3(0.298, 0.294, 0.284);
    colDark = vec3(0.222, 0.226, 0.228);
    colLight = vec3(0.326, 0.328, 0.326);
  } else if (styleF >= 5.5) {
    // 6: OLD_CITY_SIDEWALK (Guilin municipal 20-year foot-worn Devonian limestone — Taiping/Lequn/Zhongshan/Jiefang)
    rowW = 0.44;
    colL = 0.80;
    halfJoint = 0.0050;
    bevelW = 0.012;
    tiltAmp = 0.014;
    warpAmp = 0.0012;
    mossAmt = 0.02;
    patinaStrength = 0.84;
    baseDryRough = 0.56;
    edgeDryRough = 0.82;
    blockVarAmp = 0.08;
    // Calm weathered matte Guilin limestone in dry day (matches ref #08; plunges dramatically in rain!)
    colBase = vec3(0.244, 0.248, 0.248);
    colWarm = vec3(0.262, 0.258, 0.250);
    colDark = vec3(0.204, 0.208, 0.210);
    colLight = vec3(0.284, 0.288, 0.287);
  }
  bool isOldCity = styleF >= 5.5;

  // Multi-scale golden-angle rotated sampling of shared 512x512 bluestone texture (zero tiling at 25m+)
  const mat2 rot37 = mat2(0.7986, -0.6018, 0.6018, 0.7986);
  const mat2 rot73 = mat2(0.2924, -0.9563, 0.9563, 0.2924);
  vec2 wpRot1 = rot37 * wp;
  vec2 wpRot2 = rot73 * wp;

  // Macro weathering & organic basin fields (coprime periods: 13.7m, 39.1m, 4.3m)
  float macroA = texture2D(uBluestoneTex, wp / 13.7).b;
  float macroB = texture2D(uBluestoneTex, wpRot1 / 39.1).b;
  float macroC = texture2D(uBluestoneTex, wpRot2 / 83.7).b;
  float basinFine = texture2D(uBluestoneTex, wpRot1 / 4.3).b;
  float macroField = macroA * 0.48 + macroB * 0.34 + macroC * 0.18;

  // Fine bush-hammered chisel grain + calcite mineral veins (skipped at far distance or low quality secondary tap)
  vec3 fineSample = vec3(0.5);
  float fineChisel2 = 0.5;
  if (nearFade > 0.001) {
    fineSample = texture2D(uBluestoneTex, wp / 1.35).rgb;
    if (pavingQuality >= 0.5 && microFade > 0.001) {
      fineChisel2 = texture2D(uBluestoneTex, wpRot1 / 3.45).r;
    } else {
      fineChisel2 = fineSample.r;
    }
  }
  float microGrain = mix(
    0.5,
    isOldCity ? (fineSample.r * 0.44 + fineChisel2 * 0.56) : (fineSample.r * 0.66 + fineChisel2 * 0.34),
    nearFade
  );
  float veinAndPit = mix(0.5, fineSample.g, microFade);

  // Subtle organic hand-dressed coordinate warp (prevents ruler-straight joints in ancient alleys)
  vec2 warp = (vec2(basinFine, macroA) - 0.5) * warpAmp * (1.0 - smoothstep(14.0, 42.0, dist));
  vec2 p = wp + warp;

  // Anti-tiled irregular flagstone lattice:
  //   - Per-row subtle width variance via smooth cumulative row index
  //   - Per-row non-uniform stagger & length scale
  //   - Twin-block asymmetric split per super-cell so consecutive slabs vary naturally in length
  float rowCoord = p.y / rowW;
  float rowId = floor(rowCoord);
  float rowFrac = fract(rowCoord);
  float rowRandA = bsHash1(rowId * 1.37 + 19.1);
  float rowRandB = bsHash1(rowId * 2.13 + 7.3);
  float rowLenScale = isOldCity ? mix(0.95, 1.05, rowRandB) : mix(0.84, 1.22, rowRandB);
  float rowShift = isOldCity ? (rowRandA - 0.5) * 0.14 : (rowRandA * 0.72 + 0.31 * mod(rowId, 3.0));

  float pairLen = colL * 2.0 * rowLenScale;
  float pairCoord = p.x / pairLen + rowShift;
  float pairId = floor(pairCoord);
  float pairFrac = fract(pairCoord);
  float split = isOldCity
    ? mix(0.46, 0.54, bsHash21(vec2(pairId, rowId) + 11.7))
    : mix(0.37, 0.63, bsHash21(vec2(pairId, rowId) + 11.7));

  float subId = pairFrac < split ? 0.0 : 1.0;
  float colId = pairId * 2.0 + subId;
  float subStart = subId < 0.5 ? 0.0 : split;
  float subSpan = subId < 0.5 ? split : (1.0 - split);
  float colFrac = (pairFrac - subStart) / max(subSpan, 0.01);
  float slabLenM = pairLen * subSpan;

  vec2 slabId = vec2(colId, rowId);
  vec2 slabH1 = bsHash22(slabId + 3.17);
  vec2 slabH2 = bsHash22(slabId * 1.73 + 41.9);

  // Physical distance in metres to nearest horizontal / vertical joint
  float distY = min(rowFrac, 1.0 - rowFrac) * rowW;
  float distX = min(colFrac, 1.0 - colFrac) * slabLenM;
  float chipJitter = (microGrain - 0.5) * (halfJoint * 0.85) * chipFade;
  float dY = max(0.0, distY + chipJitter);
  float dX = max(0.0, distX - chipJitter * 0.85);

  // Energy-conserving analytical anti-aliased joint coverage (eliminates 6m-25m moire completely)
  vec2 aa = max(wpFw * 1.18, vec2(0.0012));
  float covX = clamp(halfJoint / max(halfJoint, aa.x), 0.0, 1.0);
  float covY = clamp(halfJoint / max(halfJoint, aa.y), 0.0, 1.0);
  float jX = (1.0 - smoothstep(max(0.0, halfJoint - aa.x * 0.35), max(halfJoint, aa.x) + aa.x * 0.65, dX)) * covX;
  float jY = (1.0 - smoothstep(max(0.0, halfJoint - aa.y * 0.35), max(halfJoint, aa.y) + aa.y * 0.65, dY)) * covY;
  float joint = max(jX, jY);
  // Pre-integrated far-field joint luminance convergence (prevents brightening when joints sub-pixel fade)
  float avgJointRatio = clamp(halfJoint / rowW + halfJoint / colL, 0.0, 0.14);
  float farIntegrate = 1.0 - min(covX, covY);

  // Stone albedo: natural per-block variation (readable slab diversity without harsh checkerboard)
  float warmPick = clamp(slabH1.y * 0.72 + (macroA - 0.5) * 0.28, 0.0, 1.0);
  vec3 slabCol = mix(colBase, colWarm, warmPick * 0.52);
  if (slabH2.x < 0.13) {
    slabCol = mix(slabCol, colDark, 0.38);
  } else if (slabH2.x > 0.88) {
    slabCol = mix(slabCol, colLight, 0.30);
  }
  float blockVal = 1.0 + (slabH1.x - 0.5) * blockVarAmp;
  // Clear contrast between smooth foot-worn slab center and dusty bush-hammered perimeter
  float minEdgeDist = min(distX, distY);
  float centerWear = smoothstep(0.028, 0.145, minEdgeDist);
  float edgeWearAO = mix(isOldCity ? 0.93 : 0.88, isOldCity ? 1.02 : 1.04, centerWear);
  float bevelLipHighlight = smoothstep(halfJoint, halfJoint + bevelW * 0.45, minEdgeDist)
    * (1.0 - smoothstep(halfJoint + bevelW * 0.45, halfJoint + bevelW * 1.35, minEdgeDist))
    * (1.0 - rain * 0.60) * microFade;

  // Limestone calcite hairline veins + calm chisel grain (crisp diagonal Devonian calcite veins on old-city slabs; no circular artifacts!)
  float veinRaw = smoothstep(isOldCity ? 0.58 : 0.60, isOldCity ? 0.84 : 0.86, veinAndPit)
    * smoothstep(isOldCity ? 0.22 : 0.30, 0.78, slabH2.y);
  if (isOldCity && microFade > 0.01) {
    float diagCoord = dot(wp, vec2(0.76, 0.65)) * 1.9 + (macroA - 0.5) * 1.8 + (slabH1.x - 0.5) * 0.9;
    float diagLine = 1.0 - smoothstep(0.008, 0.032, abs(fract(diagCoord) - 0.5));
    float diagMask = smoothstep(0.42, 0.76, fineChisel2) * smoothstep(0.24, 0.78, slabH1.y);
    veinRaw = max(veinRaw, diagLine * diagMask * 0.95);
  }
  float pitRaw = smoothstep(0.36, 0.12, veinAndPit);
  float grainContrast = isOldCity
    ? mix(0.09, 0.04, centerWear * patinaStrength)
    : mix(0.22, 0.12, centerWear * patinaStrength);
  slabCol *= blockVal * edgeWearAO * (1.0 + (microGrain - 0.5) * grainContrast - pitRaw * (isOldCity ? 0.03 : 0.15) + bevelLipHighlight * 0.08);
  slabCol = mix(slabCol, isOldCity ? vec3(0.50, 0.52, 0.53) : colLight * 1.14, veinRaw * (isOldCity ? 0.38 : 0.30) * microFade);

  // Large-scale non-repeating weathering blotches (very calm on old-city matte slabs -> zero sponge-noise!)
  slabCol *= 1.0 + (macroField - 0.5) * (isOldCity ? 0.05 : 0.16);

  // Joint recessed mortar groove: crisp dark warm-grey mortar (stays legible in bright sun, never pure black)
  vec3 jointDark = vec3(0.056, 0.054, 0.051);
  vec3 jointDust = vec3(0.128, 0.120, 0.108);
  vec3 jointMoss = vec3(0.046, 0.064, 0.030);
  float dustMix = smoothstep(0.22, 0.76, macroA * 0.58 + slabH2.y * 0.42) * (1.0 - rain * 0.55);
  vec3 jointCol = mix(jointDark, jointDust, 0.18 + dustMix * 0.44);
  float mossPatch = smoothstep(0.48, 0.78, macroB * 0.55 + basinFine * 0.45) * mossAmt;
  jointCol = mix(jointCol, jointMoss, mossPatch);
  float edgeMoss = (1.0 - smoothstep(halfJoint, halfJoint + 0.022, minEdgeDist)) * mossPatch * 0.30 * microFade;
  slabCol = mix(slabCol, jointMoss * 1.20, edgeMoss);

  // Merge slab with joint + far-field average darkening so brightness never shifts with distance
  vec3 dryAlbedo = mix(slabCol, jointCol, joint * 0.94);
  dryAlbedo *= 1.0 - avgJointRatio * farIntegrate * 0.44;

  // Dry roughness: clear contrast between foot-polished center (0.56/0.42) and rough chiseled border (0.90)
  float dryRough = mix(edgeDryRough, baseDryRough, centerWear * patinaStrength);
  dryRough += (0.5 - microGrain) * mix(0.14, 0.06, centerWear * patinaStrength) + (slabH2.y - 0.5) * 0.07 + pitRaw * 0.10;
  dryRough = mix(dryRough, 0.94, joint);
  dryRough = clamp(dryRough, 0.36, 0.96);

  // Analytical world-space normal (denoised high-frequency slope -> zero white sparkle dots in close-ups!):
  //   1) Per-slab settling micro-tilt
  //   2) Rounded chamfer bevel sloping into each joint
  //   3) Restrained chisel relief (stronger on rough borders, polished smooth in slab center)
  float normalFade = 1.0 - smoothstep(20.0, 68.0, dist);
  vec2 slabTilt = (slabH2 - 0.5) * 2.0 * tiltAmp * normalFade;

  float bevelX = (1.0 - smoothstep(halfJoint, halfJoint + bevelW, distX)) * covX;
  float bevelY = (1.0 - smoothstep(halfJoint, halfJoint + bevelW, distY)) * covY;
  float signX = colFrac < 0.5 ? -1.0 : 1.0;
  float signY = rowFrac < 0.5 ? -1.0 : 1.0;
  vec2 bevelSlope = vec2(signX * bevelX, signY * bevelY) * 0.48 * normalFade;

  vec2 microSlope = vec2(0.0);
  if (microFade > 0.001) {
    float eps = 0.022;
    float hC = fineSample.r;
    float hX = texture2D(uBluestoneTex, (wp + vec2(eps, 0.0)) / 1.35).r;
    float hZ = texture2D(uBluestoneTex, (wp + vec2(0.0, eps)) / 1.35).r;
    // Flat foot-worn old-city sawn slabs stay planar in direct sun (prevents sponge-cloud specular blotches!)
    float microGain = mix(isOldCity ? 0.16 : 0.46, isOldCity ? 0.05 : 0.14, centerWear * patinaStrength) * microFade;
    microSlope = vec2(hX - hC, hZ - hC) * microGain * 6.0;
    if (pavingQuality >= 0.5) {
      float eps2 = 0.065;
      float cX = texture2D(uBluestoneTex, (wpRot1 + vec2(eps2, 0.0)) / 3.45).r;
      float cZ = texture2D(uBluestoneTex, (wpRot1 + vec2(0.0, eps2)) / 3.45).r;
      microSlope += vec2(cX - fineChisel2, cZ - fineChisel2) * (isOldCity ? 0.35 : 2.2) * microFade;
    }
  }

  vec2 totalSlope = slabTilt + bevelSlope + microSlope;
  vec3 dryWorldN = normalize(vec3(-totalSlope.x, 1.0, -totalSlope.y));

  // Rain wetness: softly feathered puddles (0.44..0.72 -> no hard snow patches!), unified wet film
  float puddle = 0.0;
  float wet = 0.0;
  vec3 albedo = dryAlbedo;
  float rough = dryRough;
  vec3 worldN = dryWorldN;

  if (rain > 0.01 && flatG > 0.01) {
    float slabSettle = 1.0 - slabH1.x;
    // Match Dongxixiang's proven organic puddle field (no +0.12 chalky bloat!), using subtle 0.03 slab settling on old-city
    // so wet sheen flows continuously across joints without checkerboard jumps or milky fog patches under trees!
    float basinH = macroA * 0.46 + basinFine * 0.36 + (macroB - 0.5) * 0.18
      + slabSettle * (isOldCity ? 0.03 : 0.14)
      + joint * 0.06;
    wet = clamp(rain * mix(0.76, 1.0, smoothstep(0.20, 0.56, basinH)), 0.0, 1.0) * flatG;
    // Softly feathered organic puddle mask identical to Dongxixiang benchmark (zero hard snow/chalky blotches!)
    float puddleRaw = smoothstep(0.44, 0.72, basinH + (rain - 0.55) * 0.08);
    puddle = puddleRaw * smoothstep(0.12, 0.65, rain) * flatG;

    // Porous karst limestone absorbs rainwater: scenic darkens ~56%, 20-year polished old-city bluestone drops ~72% to deep ink-charcoal (#20242A)
    float wetDarken = mix(1.0, isOldCity ? 0.28 : 0.44, wet);
    float puddleDarken = mix(1.0, isOldCity ? 0.80 : 0.78, puddle);
    vec3 wetBaseAlbedo = isOldCity ? mix(dryAlbedo, mix(colBase * 0.94, jointCol, joint * 0.94), wet * 0.62) : dryAlbedo;
    albedo = wetBaseAlbedo * wetDarken * puddleDarken;
    float wetLum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    albedo = mix(albedo, vec3(wetLum * 0.96, wetLum * 0.99, wetLum * 1.02), wet * 0.22);
    if (isOldCity) {
      albedo = mix(albedo, vec3(0.17, 0.19, 0.21), veinRaw * 0.24 * wet * microFade * (1.0 - joint));
    }

    // Cohesive wet roughness: scenic chiseled stone 0.23..0.34; old-city 20-year polished stone forms a
    // glossy continuous wet patina (0.11..0.155 -> pure steep Schlick Fresnel sky mirror, zero milky fog!).
    float slabRoughJitter = (slabH1.x - 0.5) * 0.010 + (slabH2.y - 0.5) * 0.006;
    float wetStoneRough = isOldCity
      ? mix(0.155, 0.112, centerWear * 0.40 + wet * 0.60) + slabRoughJitter + (0.5 - microGrain) * 0.008
      : mix(0.34, 0.23, centerWear * 0.55 + wet * 0.45) + (0.5 - microGrain) * 0.03;
    wetStoneRough = mix(wetStoneRough, isOldCity ? 0.50 : 0.58, joint * (1.0 - puddle * 0.78));
    rough = mix(dryRough, clamp(wetStoneRough, isOldCity ? 0.095 : 0.21, 0.64), wet);
    rough = mix(rough, (isOldCity ? 0.032 : 0.035) + (1.0 - puddle) * 0.025, puddle);

    // Keep slab tilt & bevel gentle enough to avoid pillow edges in day while giving rich dancing reflection facets at night
    vec2 wetSlope = slabTilt * (isOldCity ? 0.95 : 0.96)
      + bevelSlope * (isOldCity ? 0.30 : 0.46)
      + microSlope * mix(1.0, isOldCity ? 0.04 : 0.08, wet);
    vec2 finalSlope = mix(wetSlope, vec2(0.0), smoothstep(0.20, 0.78, puddle));

    // Subtle raindrop micro-ripples inside puddles (mid/high quality, < 18m only)
    if (pavingQuality >= 0.5 && puddle > 0.35 && dist < 18.0) {
      float ripFade = (1.0 - smoothstep(8.0, 18.0, dist)) * smoothstep(0.35, 0.78, puddle) * rain;
      vec2 ripG = vec2(0.0);
      for (int ri = 0; ri < 2; ri++) {
        vec2 rq = wp / 1.18 + float(ri) * 0.53;
        vec2 rc = floor(rq);
        vec2 rCenter = rc + 0.22 + 0.56 * bsHash22(rc + float(ri) * 17.3);
        float life = fract(uTimeVal * 0.90 + bsHash21(rc + float(ri) * 31.1));
        float rad = life * 0.44;
        vec2 dv = rq - rCenter;
        float dd = length(dv);
        float ring = sin((dd - rad) * 28.0) * exp(-abs(dd - rad) * 16.0) * (1.0 - life) * smoothstep(0.015, 0.06, dd);
        ripG += (dv / max(dd, 0.002)) * ring;
      }
      finalSlope += ripG * 0.022 * ripFade;
    }
    worldN = normalize(vec3(-finalSlope.x, 1.0, -finalSlope.y));
  }

  o.albedo = albedo;
  o.worldNormal = worldN;
  o.roughness = rough;
  o.puddle = puddle;
  o.joint = joint;
  o.wet = wet;
  return o;
}

// Physical linear Schlick Fresnel sky dome + night cool-sky / warm-lantern broken streaks.
// Automatically scales analytic sky bounce down when USE_ENVMAP (IDOK-1156 PMREM IBL) is active.
vec3 bsAnalyticReflection(
  vec3 worldPos,
  vec3 worldN,
  float rough,
  float puddle,
  float joint,
  float wet,
  float historic,
  float flatG,
  float rain,
  float night,
  vec3 horizonSRGB,
  vec3 hazeFarSRGB,
  vec3 sunDir,
  vec3 sunColorLin,
  vec4 lampTexel,
  vec2 lampVec,
  float lampPool,
  float lampDetail,
  vec3 lampCol
) {
  if (flatG < 0.02) return vec3(0.0);
  vec3 V = normalize(cameraPosition - worldPos);
  float NoV = clamp(dot(worldN, V), 0.002, 1.0);
  vec3 R = reflect(-V, worldN);
  float up = clamp(R.y, 0.0, 1.0);

  // Decode display-sRGB atmosphere uniforms back to linear HDR space!
  vec3 horLin = pow(max(horizonSRGB, vec3(0.0)), vec3(2.2));
  vec3 farLin = pow(max(hazeFarSRGB, vec3(0.0)), vec3(2.2));

  // Schlick Fresnel with roughness-aware grazing attenuation
  float F0 = mix(0.036, 0.022, puddle);
  float gloss = clamp(1.0 - rough, 0.0, 1.0);
  float F = F0 + (max(gloss * gloss, F0) - F0) * pow(1.0 - NoV, 5.0);

  // Overcast calm silver-grey sky by rainy day (never blown-out white snow!);
  // Desaturated dark charcoal-slate night sky (B/R <= 1.25 -> zero glowing blue ice sheets at night!)
  vec3 skyRef = mix(horLin * 0.92, mix(farLin, horLin * 0.98, 0.45), pow(up, 0.65));
  float skyRefL = dot(skyRef, vec3(0.2126, 0.7152, 0.0722));
  vec3 rainyDaySky = mix(skyRef, vec3(skyRefL) * vec3(0.97, 0.99, 1.02), 0.52) * 0.88;
  vec3 nightHorCalm = mix(vec3(dot(horLin, vec3(0.2126, 0.7152, 0.0722))), horLin, 0.18);
  vec3 rainyNightSky = mix(nightHorCalm * 0.34, vec3(0.018, 0.020, 0.023), 0.78);
  vec3 envSky = mix(rainyDaySky, rainyNightSky, night);

  // Architectural canyon/eave occlusion bands along reflection ray so puddles mirror street sky corridors
  float az = atan(R.z, R.x);
  float skyline = 0.48 + 0.52 * smoothstep(0.04, 0.30, up + 0.08 * sin(az * 4.0 + worldPos.x * 0.04) * cos(az * 3.0 - worldPos.z * 0.04));
  envSky *= mix(0.78, skyline, 0.65);

  // Avoid double-counting diffuse/sky specular when IDOK-1156 PMREM IBL (USE_ENVMAP) is enabled
  #ifdef USE_ENVMAP
    float skyIblScale = 0.38;
  #else
    float skyIblScale = 1.0;
  #endif

  // Pure physical Schlick Fresnel sky dome (aligned cleanly with Dongxixiang 9.5/10 benchmark -> ZERO milky fog blotches!).
  // Glossy old-city continuous wet patina (rough 0.11..0.15) naturally elevates grazing Fresnel F into a sleek dark mirror!
  float filmGloss = smoothstep(0.22, 0.10, rough) * wet;
  float drySheen = (1.0 - rain) * historic * 0.10 * smoothstep(0.55, 0.08, NoV);
  float grazingLift = 0.24 + 0.76 * pow(1.0 - NoV, 2.2);
  float wetSkyDay = wet * mix(0.38, 1.08, max(puddle, filmGloss * 0.55)) * grazingLift;
  float wetSkyNight = wet * mix(0.34, 0.86, max(puddle, filmGloss * 0.35)) * grazingLift;
  float wetSkyGain = mix(wetSkyDay, wetSkyNight, night);
  float jointBreak = 1.0 - joint * (1.0 - puddle * 0.68) * 0.94;
  vec3 spec = envSky * F * (drySheen + wetSkyGain) * skyIblScale * jointBreak;
  if (rain > 0.1 && night < 0.55 && filmGloss > 0.12 && historic > 0.25) {
    // Subtle rainy-day overcast shopfront sign reflection glaze along Guilin commercial sidewalks
    float signWave = sin(worldPos.x * 0.18 + worldPos.z * 0.14) * cos(worldPos.z * 0.11 - worldPos.x * 0.09);
    vec3 shopGlaze = mix(vec3(0.68, 0.24, 0.16), vec3(0.74, 0.50, 0.20), smoothstep(-0.3, 0.5, signWave));
    float dayShopMask = (1.0 - smoothstep(0.25, 0.55, night)) * smoothstep(0.12, 0.62, signWave + 0.4);
    spec += shopGlaze * F * filmGloss * historic * dayShopMask * pow(1.0 - NoV, 2.4) * 0.24 * skyIblScale * jointBreak;
  }

  // Crisp solar / lunar grazing sparkle on damp stone (fades cleanly to zero in overcast heavy rain -> no isolated white sun dot!)
  if (wet > 0.02) {
    vec3 halfRaw = normalize(sunDir) + V;
    vec3 H = dot(halfRaw, halfRaw) > 1e-6 ? normalize(halfRaw) : worldN;
    float NoH = max(dot(worldN, H), 0.0);
    float expPow = mix(28.0, 260.0, gloss * gloss);
    float normEnergy = mix(0.04, 0.28, gloss * gloss);
    float sunVis = 1.0 - smoothstep(0.15, 0.72, rain);
    spec += sunColorLin * pow(NoH, expPow) * normEnergy * F * wet * jointBreak * sunVis;
  }

  // Rainy night: razor-elongated warm lantern/shopfront + cool-white signage vertical shafts colliding with wet dark stone!
  if (rain > 0.01 && night > 0.01) {
    vec2 viewDelta = worldPos.xz - cameraPosition.xz;
    vec2 viewXZ = dot(viewDelta, viewDelta) > 1e-8 ? normalize(viewDelta) : vec2(0.0, 1.0);
    // Per-slab world normal tilts shatter the reflection streak into dancing fish-scale specular glints
    float tiltPerturb = mix(0.72, 0.08, puddle);
    vec2 vdRaw = viewXZ + worldN.xz * tiltPerturb;
    vec2 vd = dot(vdRaw, vdRaw) > 1e-8 ? normalize(vdRaw) : viewXZ;
    float distXZ = length(viewDelta);
    float nearFade = 1.0 - smoothstep(55.0, 220.0, distXZ);
    // Softly attenuate raw streetlamp foot ovals < 2.8m from camera (prevents clipped orange ovals in close-up bottom corners!)
    float lampFootGuard = smoothstep(1.2, 3.4, distXZ);

    // 1) Real streetlamp reflections from uLampMap (tight longitudinal shafts, soft-capped so close-ups never clip into orange blobs)
    float along = dot(lampVec, vd);
    float across = dot(lampVec, vec2(-vd.y, vd.x));
    float widthSq = mix(0.0016, 0.00048, puddle);
    float streakCore = exp(-(across * across) / widthSq)
      * smoothstep(-0.54, -0.10, along)
      * (1.0 - smoothstep(-0.02, 0.06, along))
      * smoothstep(0.04, 0.28, lampTexel.b)
      * lampFootGuard;

    vec3 lanternRedAmber = vec3(1.08, 0.44, 0.14);   // ~2400K Guilin old-street red-amber lantern
    vec3 shopGold = vec3(1.04, 0.68, 0.30);          // ~3000K warm timber shopfront light
    vec3 streetStreakCol = mix(lampCol, mix(shopGold, lanternRedAmber, smoothstep(0.35, 0.80, lampTexel.a)), historic * 0.68);
    float streetGain = mix(0.85, 1.95, puddle) * (0.42 + 0.58 * pow(1.0 - NoV, 1.5));

    // 2) Historic street eave lanterns & old-city 3.8m shopfront-bay virtual reflections:
    //    3.8m bay spacing matches real Guilin narrow storefronts so even 3.5m wide sidewalks (Zhongshan/Shizijie/Jiefang)
    //    always catch rich, slender, broken warm-gold + cool-white vertical storefront shafts across foreground & midground!
    vec3 historicStreaks = vec3(0.0);
    if (historic > 0.05 && nearFade > 0.01) {
      float cellSize = 3.9;
      vec2 baseCell = floor(worldPos.xz / cellSize);
      vec2 rightXZ = vec2(-vd.y, vd.x);
      float lanWidth = mix(0.36, 0.16, puddle);
      for (int ox = -1; ox <= 1; ox++) {
        for (int oz = -1; oz <= 1; oz++) {
          vec2 cId = baseCell + vec2(float(ox), float(oz));
          vec2 jitter = bsHash22(cId * 1.91 + 13.7);
          float presence = bsHash21(cId * 2.37 + 5.1);
          if (presence > 0.36) {
            vec2 lightPos = (cId + 0.20 + 0.60 * jitter) * cellSize;
            vec2 toLight = lightPos - worldPos.xz;
            float lAlong = dot(toLight, vd);
            float lAcross = dot(toLight, rightXZ);
            float shaftLong = smoothstep(0.55, 2.2, lAlong) * exp(-max(lAlong - 1.3, 0.0) * 0.18);
            float shaftCross = exp(-(lAcross * lAcross) / (lanWidth * lanWidth * (0.76 + 0.06 * max(lAlong, 0.0))));
            float shaft = shaftLong * shaftCross;
            if (shaft > 0.005) {
              vec3 lanCol = mix(shopGold, lanternRedAmber, smoothstep(0.42, 0.80, jitter.x));
              // Balanced cool-white commercial storefront signage accent on ~44% bays (warm+cool night balance!)
              if (jitter.y > 0.56) lanCol = vec3(0.76, 0.84, 0.94);
              historicStreaks += lanCol * shaft;
            }
          }
        }
      }
      // Subtle cool-silver wet sky/city reflection across every slab facet (B/R = 1.10 -> crisp dark wet charcoal + cool sky sheen!)
      float facetGlint = 0.58 + 0.58 * smoothstep(-0.025, 0.025, dot(worldN.xz, vd));
      float nightSkyF = 0.07 + 0.93 * pow(1.0 - NoV, 2.3);
      vec3 ambientCityBounce = vec3(0.088, 0.092, 0.097) * facetGlint * nightSkyF * (0.55 + 0.45 * filmGloss);
      float histGain = historic * mix(0.68, 1.48, max(puddle, filmGloss * 0.42)) * (0.44 + 0.56 * pow(1.0 - NoV, 1.4)) * nearFade;
      historicStreaks = historicStreaks * histGain + ambientCityBounce * historic * nearFade;
    }

    vec3 rawNightSpec = streetStreakCol * streakCore * streetGain * nearFade * lampDetail + historicStreaks;
    // Soft highlight knee prevents close-up lamp/shopfront overlaps from clipping into harsh orange pancakes
    spec += rain * night * jointBreak * (rawNightSpec / (vec3(1.0) + rawNightSpec * 0.45));
  }

  return spec * flatG;
}
`

const APPLY_NORMAL_GLSL = `
if (bsActive > 0.5) {
  vec3 bsViewN = normalize(mat3(viewMatrix) * bsWorldN);
  if (dot(bsViewN, normal) < 0.0) bsViewN = -bsViewN;
  normal = normalize(mix(normal, bsViewN, bsNormalWeight));
}
`

// 1) Mount onto landmark bluestone materials (`wangcheng_market` pave/edgeStone, `dongxixiang` pave,
//    `duxiu` pave, `xiaoyao_tower` court_pave, `fubo`/`diecai` pave, `wangcheng_mall` wangcheng_pave).
export function bluestoneLandmarkMaterial(material: THREE.Material, style: BluestoneStyle): boolean {
  if (!(material instanceof THREE.MeshStandardMaterial)) return false
  if (material.userData.__bluestonePatched) return false
  material.userData.__bluestonePatched = true
  // Keep PMREM IBL balanced when IDOK-1156 merges (avoids over-brightening matte dry stone).
  material.envMapIntensity = 0.62

  const previous = material.onBeforeCompile
  const prevKey = material.customProgramCacheKey()
  material.customProgramCacheKey = () => `${prevKey}-bluestone-lm-s${style}-v1`

  material.onBeforeCompile = function (shader: Shader, renderer) {
    previous.call(this, shader, renderer)
    shareAtmosphere(shader)
    const hasNightLamp = shader.fragmentShader.includes('glolLampPool')
    Object.assign(shader.uniforms, {
      uBluestoneTex: {value: sharedBluestoneTexture()},
      uGroundUpgrade: groundUpgradeUniforms.uGroundUpgrade,
      uPavingQuality: pavingQualityUniform,
      uBsStyle: {value: style},
    })
    if (!hasNightLamp) {
      Object.assign(shader.uniforms, lampUniforms, {uLamp: {value: roadLampColor}})
    }

    const extraUniforms =
      ensureUniformDecl(shader.fragmentShader, 'uBluestoneTex', 'sampler2D') +
      ensureUniformDecl(shader.fragmentShader, 'uGroundUpgrade', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uPavingQuality', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uBsStyle', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uRain', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uNight', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uTime', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uSun', 'vec3') +
      ensureUniformDecl(shader.fragmentShader, 'uSunColor', 'vec3') +
      (hasNightLamp
        ? ''
        : ensureUniformDecl(shader.fragmentShader, 'uLampMap', 'sampler2D') +
          ensureUniformDecl(shader.fragmentShader, 'uLampRect', 'vec3') +
          ensureUniformDecl(shader.fragmentShader, 'uLamp', 'vec3'))

    const lampLookup = hasNightLamp
      ? [
          'vec4 bsLampTexel = glolLampTexel;',
          'vec2 bsLampVec = glolLampVec;',
          'float bsLampPool = glolLampPool;',
          'float bsLampDetail = glolLampDetail;',
        ].join(' ')
      : `vec4 bsLampTexel = texture2D(uLampMap, (vFogWorld.xz - uLampRect.xy) * uLampRect.z);
         vec2 bsLampVec = (bsLampTexel.rg * 255.0 - 128.0) / 127.0 * 0.5;
         float bsLampDetail = (1.0 - smoothstep(18.0, 65.0, abs(cameraPosition.y - vFogWorld.y)))
           * (1.0 - smoothstep(55.0, 150.0, distance(cameraPosition, vFogWorld)));
         float bsLampPool = mix(0.184, 0.14 + 0.72 * bsLampTexel.b, bsLampDetail);`

    const setWetOverride = hasNightLamp ? 'glolPavingWetOverride = 1.0;' : ''

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${extraUniforms}
float bsActive;
float bsNormalWeight;
float bsPuddle;
float bsJoint;
float bsWet;
float bsFlatG;
float bsHistoric;
vec3 bsWorldN;
${BLUESTONE_COMMON_GLSL}`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
bsActive = 0.0;
bsNormalWeight = 0.0;
bsPuddle = 0.0;
bsJoint = 0.0;
bsWet = 0.0;
bsFlatG = 0.0;
bsHistoric = 1.0;
bsWorldN = vec3(0.0, 1.0, 0.0);
#ifdef USE_FOG
if (uGroundUpgrade > 0.5) {
  vec3 bsGeoC = cross(dFdx(vFogWorld), dFdy(vFogWorld));
  float bsGeoLen = length(bsGeoC);
  float bsAbsNy = bsGeoLen > 1e-10 ? abs(bsGeoC.y) / bsGeoLen : 1.0;
  bsFlatG = smoothstep(0.78, 0.94, bsAbsNy);
  vec2 bsFw = max(fwidth(vFogWorld.xz), vec2(0.0005));
  float bsDist = length(vFogWorld - cameraPosition);
  BsEval bsRes = bsEvalPaving(vFogWorld.xz, bsFw, bsDist, bsFlatG, uBsStyle, 1.0, uRain, uPavingQuality, uTime);
  // Side / vertical kerb faces: bush-hammered side-projected stone (zero stretched top UVs, zero puddles)
  vec2 bsSideUv = abs(bsGeoC.x) > abs(bsGeoC.z) ? vFogWorld.zy : vFogWorld.xy;
  float bsSideGrain = texture2D(uBluestoneTex, bsSideUv / 1.8).r;
  vec3 bsSideCol = vec3(0.190, 0.198, 0.202) * (0.84 + bsSideGrain * 0.28) * mix(1.0, 0.68, uRain);
  diffuseColor.rgb = mix(bsSideCol, bsRes.albedo, bsFlatG);
  roughnessFactor = mix(clamp(0.84 + (0.5 - bsSideGrain) * 0.14, 0.60, 0.96), bsRes.roughness, bsFlatG);
  metalnessFactor = mix(metalnessFactor, 0.0, bsFlatG);
  bsWorldN = bsRes.worldNormal;
  bsPuddle = bsRes.puddle;
  bsJoint = bsRes.joint;
  bsWet = bsRes.wet;
  bsNormalWeight = bsFlatG;
  bsActive = 1.0;
  ${setWetOverride}
}
#endif`,
      )
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\n${APPLY_NORMAL_GLSL}`)
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
#ifdef USE_FOG
if (bsActive > 0.5 && bsFlatG > 0.02) {
  ${lampLookup}
  reflectedLight.indirectSpecular += bsAnalyticReflection(
    vFogWorld, bsWorldN, roughnessFactor, bsPuddle, bsJoint, bsWet, bsHistoric, bsFlatG,
    uRain, uNight, uHorizon, uHazeFar, uSun, uSunColor,
    bsLampTexel, bsLampVec, bsLampPool, bsLampDetail, uLamp
  );
}
#endif`,
      )
  }
  material.needsUpdate = true
  return true
}

export function upgradeBluestoneLandmark(landmarkId: string, group: THREE.Object3D): number {
  const byMat = LANDMARK_PAVING_STYLES[landmarkId]
  if (!byMat) return 0
  let count = 0
  const seen = new Set<THREE.Material>()
  group.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    for (const mat of [node.material].flat()) {
      if (!mat || seen.has(mat)) continue
      seen.add(mat)
      const style = byMat[mat.name]
      if (style !== undefined && bluestoneLandmarkMaterial(mat, style)) {
        count++
      }
    }
  })
  return count
}

// 2) Mount onto shared `streetSurfaceMat` AFTER `nightStreets()` and `tileMaterial(..., false)`.
//    Upgrades all horizontal pedestrian paving (`vSurface ≈ 1 && !stIsMedianGrass && !stIsVertical`)
//    with zone-matched Guilin bluestone (or anti-tiled modern granite outside historic quarters),
//    and synchronizes wet asphalt (`vSurface < 0.5`) rain sheen for seamless street-to-curb harmony.
//    Leaves markings (`vSurface ≈ 2`), riverbanks (`vSurface ≈ 3`, owned by IDOK-1156), grass medians,
//    rail ballast, and station plazas completely untouched.
export function bluestoneStreetSurface(material: THREE.Material): void {
  if (material.userData.__bluestoneStreetPatched) return
  material.userData.__bluestoneStreetPatched = true
  if (material instanceof THREE.MeshStandardMaterial) {
    material.envMapIntensity = 0.58
  }

  const previous = material.onBeforeCompile
  const prevKey = material.customProgramCacheKey()
  material.customProgramCacheKey = () => `${prevKey}-bluestone-street-v2`

  material.onBeforeCompile = function (shader: Shader, renderer) {
    previous.call(this, shader, renderer)
    shareAtmosphere(shader)
    Object.assign(shader.uniforms, {
      uBluestoneTex: {value: sharedBluestoneTexture()},
      uGroundUpgrade: groundUpgradeUniforms.uGroundUpgrade,
      uPavingQuality: pavingQualityUniform,
    })

    const has1156Overhaul = shader.fragmentShader.includes('uMaterialOverhaul')
    const asphaltOverhaulGuard = has1156Overhaul ? 'uMaterialOverhaul < 0.5 && ' : ''
    const extraUniforms =
      ensureUniformDecl(shader.fragmentShader, 'uBluestoneTex', 'sampler2D') +
      ensureUniformDecl(shader.fragmentShader, 'uGroundUpgrade', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uPavingQuality', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uTime', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uSun', 'vec3') +
      ensureUniformDecl(shader.fragmentShader, 'uSunColor', 'vec3')

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${extraUniforms}
float bsActive;
float bsNormalWeight;
float bsPuddle;
float bsJoint;
float bsWet;
float bsFlatG;
float bsHistoric;
vec3 bsTacNightLift;
vec3 bsWorldN;
${BLUESTONE_COMMON_GLSL}`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
bsActive = 0.0;
bsNormalWeight = 0.0;
bsPuddle = 0.0;
bsJoint = 0.0;
bsWet = 0.0;
bsFlatG = 0.0;
bsHistoric = 0.0;
bsTacNightLift = vec3(0.0);
bsWorldN = vec3(0.0, 1.0, 0.0);
#ifdef USE_FOG
// Compute screen-space derivatives unconditionally in uniform control flow (GLSL ES 3.00 / ANGLE / Metal safe -> zero quad spikes on thin subdivided tactile triangles!)
vec2 bsDxW = dFdx(vFogWorld.xz);
vec2 bsDyW = dFdy(vFogWorld.xz);
vec2 bsFw = max(abs(bsDxW) + abs(bsDyW), vec2(0.0005));
float bsDuX = dFdx(vAlong);
float bsDuY = dFdy(vAlong);
float bsFwU = max(abs(bsDuX) + abs(bsDuY), 0.002);
float bsFwXZSum = max(bsFw.x + bsFw.y, 0.001);
if (uGroundUpgrade > 0.5) {
  float bsGeoLen = length(stGeoC);
  float bsAbsNy = bsGeoLen > 1e-10 ? abs(stGeoC.y) / bsGeoLen : 1.0;
  bsFlatG = smoothstep(0.78, 0.94, bsAbsNy);

  if (vSurface >= 0.5 && vSurface < 1.5 && !stIsMedianGrass && !stIsVertical) {
    vec4 zw = bsZoneWeights(vFogWorld.xz);
    float histW = clamp(max(max(zw.x, zw.y), max(zw.z, zw.w)), 0.0, 1.0);
    float oldCityW = bsOldCityWeight(vFogWorld.xz, histW);
    float modW = max(0.0, 1.0 - histW - oldCityW);
    // Select dominant scenic historic archetype cleanly (Dongxixiang/Zhengyang/Jiangnan/Jingjiang/Ronghu/Binjiang)
    float histStyle = 0.0;
    float bestW = zw.x;
    if (zw.y > bestW) { bestW = zw.y; histStyle = 1.0; }
    if (zw.w > bestW) { bestW = zw.w; histStyle = 2.0; }
    if (zw.z > bestW) { bestW = zw.z; histStyle = 3.0; }

    BsEval bsRes;
    if (histW > 0.96) {
      bsRes = bsEvalPaving(vFogWorld.xz, bsFw, stDist, bsFlatG, histStyle, 1.0, uRain, uPavingQuality, uTime);
    } else if (oldCityW > 0.96) {
      bsRes = bsEvalPaving(vFogWorld.xz, bsFw, stDist, bsFlatG, 6.0, 0.90, uRain, uPavingQuality, uTime);
    } else if (modW > 0.96) {
      bsRes = bsEvalPaving(vFogWorld.xz, bsFw, stDist, bsFlatG, 5.0, 0.0, uRain, uPavingQuality, uTime);
    } else if (histW >= modW) {
      float t = clamp(histW / max(histW + oldCityW, 0.001), 0.0, 1.0);
      BsEval bOld = bsEvalPaving(vFogWorld.xz, bsFw, stDist, bsFlatG, 6.0, 0.90, uRain, uPavingQuality, uTime);
      BsEval bHist = bsEvalPaving(vFogWorld.xz, bsFw, stDist, bsFlatG, histStyle, 1.0, uRain, uPavingQuality, uTime);
      bsRes.albedo = mix(bOld.albedo, bHist.albedo, t);
      bsRes.worldNormal = normalize(mix(bOld.worldNormal, bHist.worldNormal, t));
      bsRes.roughness = mix(bOld.roughness, bHist.roughness, t);
      bsRes.puddle = mix(bOld.puddle, bHist.puddle, t);
      bsRes.joint = mix(bOld.joint, bHist.joint, t);
      bsRes.wet = mix(bOld.wet, bHist.wet, t);
      bsRes.historic = mix(0.90, 1.0, t);
    } else {
      float t = clamp(oldCityW / max(oldCityW + modW, 0.001), 0.0, 1.0);
      BsEval bMod = bsEvalPaving(vFogWorld.xz, bsFw, stDist, bsFlatG, 5.0, 0.0, uRain, uPavingQuality, uTime);
      BsEval bOld = bsEvalPaving(vFogWorld.xz, bsFw, stDist, bsFlatG, 6.0, 0.90, uRain, uPavingQuality, uTime);
      bsRes.albedo = mix(bMod.albedo, bOld.albedo, t);
      bsRes.worldNormal = normalize(mix(bMod.worldNormal, bOld.worldNormal, t));
      bsRes.roughness = mix(bMod.roughness, bOld.roughness, t);
      bsRes.puddle = mix(bMod.puddle, bOld.puddle, t);
      bsRes.joint = mix(bMod.joint, bOld.joint, t);
      bsRes.wet = mix(bMod.wet, bOld.wet, t);
      bsRes.historic = 0.90 * t;
    }

    diffuseColor.rgb = bsRes.albedo;
    roughnessFactor = bsRes.roughness;
    metalnessFactor = 0.0;
    // Suppress legacy tile_sidewalk dFdx bump so only clean analytical bluestone normals apply
    gDetail = 1.0;
    bsWorldN = bsRes.worldNormal;
    bsPuddle = bsRes.puddle;
    bsJoint = bsRes.joint;
    bsWet = bsRes.wet;
    bsHistoric = bsRes.historic;
    bsNormalWeight = bsFlatG;
    bsActive = 1.0;
    glolPavingWetOverride = 1.0;
  } else if (vSurface >= 5.5 && vSurface < 6.5 && !stIsVertical && bsFlatG > 0.1) {
    float oldCityWT = bsOldCityEnvelope(vFogWorld.xz);
    if (oldCityWT > 0.04) {
      // Guilin signature old-city blind path: 10cm pale-yellow narrow stone divider + same-material dark bluestone 5-rib tactile strip
      float nearT = 1.0 - smoothstep(85.0, 220.0, stDist);
      float tGrain = mix(0.5, texture2D(uBluestoneTex, vFogWorld.xz / 1.35).r, nearT);
      float tBasin = texture2D(uBluestoneTex, vFogWorld.xz / 11.3).b * 0.62
        + texture2D(uBluestoneTex, (mat2(0.8, -0.6, 0.6, 0.8) * vFogWorld.xz) / 4.1).b * 0.38;

      float detW = bsDxW.x * bsDyW.y - bsDxW.y * bsDyW.x;
      vec2 gradU = abs(detW) > 1e-10
        ? vec2(bsDuX * bsDyW.y - bsDuY * bsDxW.y, bsDxW.x * bsDuY - bsDyW.x * bsDuX) / detW
        : vec2(0.0);
      float gradLen = length(gradU);
      bool hasStrip = (vAlong >= -0.05 && vAlong <= 1.05 && gradLen > 0.35 && gradLen < 20.0);

      vec3 tacCol;
      float tacDryRough;
      float tacWetRough;
      float tacJoint = 0.0;
      vec2 tacSlope = vec2(0.0);

      if (hasStrip) {
        vec2 acrossDir = gradU / gradLen;
        vec2 alongDir = vec2(-acrossDir.y, acrossDir.x);
        float alongM = dot(vFogWorld.xz, alongDir);
        // Derive along-strip & cross-rib footprints analytically from hoisted uniform derivatives (zero corner quad spikes!)
        float fwU = bsFwU;
        float fwAlong = max(abs(dot(bsDxW, alongDir)) + abs(dot(bsDyW, alongDir)), 0.002);

        // Pale-yellow narrow divider band (vAlong < 0.26) paired with 5-rib dark bluestone strip (vAlong >= 0.26)
        float divEdge = smoothstep(0.26 - fwU, 0.26 + fwU, vAlong);
        float divSeam = (1.0 - smoothstep(0.012, 0.012 + fwU * 1.4, abs(vAlong - 0.26))) * clamp(0.02 / max(0.02, fwU), 0.0, 1.0);
        float outerSeam = (1.0 - smoothstep(0.015, 0.015 + fwU * 1.4, min(vAlong, 1.0 - vAlong))) * clamp(0.02 / max(0.02, fwU), 0.0, 1.0);

        float divCutDist = min(fract(alongM / 0.64), 1.0 - fract(alongM / 0.64)) * 0.64;
        float divCrossJ = (1.0 - smoothstep(0.003, 0.003 + fwAlong * 1.2, divCutDist)) * clamp(0.005 / max(0.005, fwAlong), 0.0, 1.0);
        float divTileH = bsHash1(floor(alongM / 0.64) * 3.17 + 7.3);
        vec3 divDry = vec3(0.495, 0.448, 0.328) * (0.95 + divTileH * 0.08 + (tGrain - 0.5) * 0.05);
        vec3 divWet = vec3(0.385, 0.330, 0.225) * (0.96 + divTileH * 0.06 + (tGrain - 0.5) * 0.015);
        vec3 divCol = mix(divDry, divWet, uRain * bsFlatG);

        float tacU = clamp((vAlong - 0.26) / 0.74, 0.0, 1.0);
        float ribCoord = tacU * 5.0;
        float ribF = fract(ribCoord);
        float fwRib = max(fwU * (5.0 / 0.74), 0.025);
        float ribAA = clamp(0.34 / max(0.34, fwRib), 0.0, 1.0);
        // Clean 5-rib flat-topped carved bluestone ridges (uniform-flow AA -> all 5 ribs stay razor-sharp & cleanly separated!)
        float rise = smoothstep(0.18 - fwRib * 0.5, 0.30 + fwRib * 0.5, ribF);
        float fall = 1.0 - smoothstep(0.70 - fwRib * 0.5, 0.82 + fwRib * 0.5, ribF);
        float ribCrown = mix(0.50, rise * fall, ribAA);
        float riseSlope = smoothstep(0.14, 0.24, ribF) * (1.0 - smoothstep(0.26, 0.36, ribF));
        float fallSlope = smoothstep(0.64, 0.74, ribF) * (1.0 - smoothstep(0.76, 0.86, ribF));
        float ribSlopeMag = (riseSlope - fallSlope) * 0.42 * ribAA * (1.0 - smoothstep(14.0, 42.0, stDist));

        float tacCutDist = min(fract(alongM / 0.38), 1.0 - fract(alongM / 0.38)) * 0.38;
        float tacCrossJ = (1.0 - smoothstep(0.003, 0.003 + fwAlong * 1.2, tacCutDist)) * clamp(0.005 / max(0.005, fwAlong), 0.0, 1.0);
        float tacTileH = bsHash1(floor(alongM / 0.38) * 5.71 + 19.3);

        // Deep wet ink-charcoal carved bluestone ribs: crisp separation between all 5 gleaming crowns & dark wet grooves day & night!
        vec3 stoneDry = vec3(0.165, 0.170, 0.174) * (0.95 + tacTileH * 0.07 + (tGrain - 0.5) * 0.04) * mix(0.60, 1.15, ribCrown);
        vec3 stoneWet = vec3(0.038, 0.041, 0.045) * (0.96 + tacTileH * 0.06 + (tGrain - 0.5) * 0.015) * mix(0.24, 1.38, ribCrown);
        // Subtle crisp wet sky rim across all 5 flat crowns (readable even in deep tree/building shade in rain_day!)
        stoneWet += vec3(0.032, 0.034, 0.037) * ribCrown * ribAA * uRain * bsFlatG;
        vec3 ribCol = mix(stoneDry, stoneWet, uRain * bsFlatG);

        tacCol = mix(divCol, ribCol, divEdge);
        tacJoint = max(max(divSeam, outerSeam), mix(divCrossJ, tacCrossJ, divEdge));
        // Dark carved grooves stay un-flooded (0.92 break -> all 5 ribs stay crisply separated even inside puddles & bright streetlamps!)
        float ribTroughBreak = (1.0 - ribCrown) * divEdge * ribAA * 0.92;
        vec3 seamCol = mix(vec3(0.044, 0.042, 0.040), vec3(0.010, 0.011, 0.013), uRain * bsFlatG);
        tacCol = mix(tacCol, seamCol, tacJoint * 0.94);

        tacDryRough = mix(0.62, mix(0.72, 0.46, ribCrown), divEdge);
        tacWetRough = mix(0.145, mix(0.36, 0.078, ribCrown), divEdge);
        tacWetRough = mix(tacWetRough, 0.52, tacJoint);
        tacJoint = max(tacJoint, ribTroughBreak);
        tacSlope = acrossDir * ribSlopeMag * divEdge * mix(1.0, 0.55, uRain * bsFlatG);
        // Clean night readability: 5 distinct gleaming rib crowns + warm pale-yellow divider stone (zero merging into 3 bands!)
        vec3 divNightGlow = vec3(0.056, 0.046, 0.028) * (1.0 - divEdge) * (1.0 - tacJoint);
        vec3 ribNightGlint = vec3(0.072, 0.076, 0.082) * ribCrown * ribAA * divEdge * (1.0 - tacCrossJ);
        bsTacNightLift = (divNightGlow + ribNightGlint) * uNight * uRain * bsFlatG * oldCityWT * (1.0 - smoothstep(18.0, 52.0, stDist));
      } else {
        float dots = length(fract(vFogWorld.xz * 12.0) - 0.5);
        float dotAA = 1.0 - smoothstep(0.02, 0.08, bsFwXZSum);
        float dome = (1.0 - smoothstep(0.16, 0.30, dots)) * dotAA;
        vec3 dDry = vec3(0.132, 0.138, 0.142) * (0.92 + (tGrain - 0.5) * 0.12) * mix(0.84, 1.14, dome);
        vec3 dWet = vec3(0.032, 0.036, 0.042) * (0.92 + (tGrain - 0.5) * 0.06) * mix(0.76, 1.18, dome);
        tacCol = mix(dDry, dWet, uRain * bsFlatG);
        tacDryRough = mix(0.58, 0.34, dome);
        tacWetRough = mix(0.14, 0.052, dome);
      }

      float tWet = uRain * bsFlatG;
      // Raised carved stone ribs stand above thin surface puddles (cap bsPuddle at 0.12 so grooves NEVER flood/merge ribs #4+#5!)
      float tPuddle = smoothstep(0.46, 0.74, tBasin + (uRain - 0.55) * 0.08) * smoothstep(0.14, 0.65, uRain) * bsFlatG * 0.12;
      float tacRough = mix(tacDryRough, mix(tacWetRough, 0.048, tPuddle), tWet);

      diffuseColor.rgb = mix(diffuseColor.rgb, tacCol, oldCityWT);
      roughnessFactor = mix(roughnessFactor, tacRough, oldCityWT);
      metalnessFactor = mix(metalnessFactor, 0.0, oldCityWT);
      gDetail = mix(gDetail, 1.0, oldCityWT);
      bsWorldN = normalize(vec3(-tacSlope.x, 1.0, -tacSlope.y));
      bsPuddle = tPuddle * oldCityWT;
      bsJoint = tacJoint * oldCityWT;
      bsWet = tWet * oldCityWT;
      bsHistoric = 0.65 * oldCityWT;
      bsNormalWeight = bsFlatG * oldCityWT;
      bsActive = 1.0;
      glolPavingWetOverride = max(glolPavingWetOverride, oldCityWT);
    }
  } else if (${asphaltOverhaulGuard}vSurface < 0.5 && uRain > 0.01 && bsFlatG > 0.1) {
    // Harmonize wet carriageway asphalt next to bluestone sidewalks (subtle tyre-track puddles + sky Fresnel)
    float rBasin = texture2D(uBluestoneTex, vFogWorld.xz / 12.7).b * 0.58
      + texture2D(uBluestoneTex, (mat2(0.8, -0.6, 0.6, 0.8) * vFogWorld.xz) / 4.9).b * 0.42;
    float rPuddle = smoothstep(0.60, 0.78, rBasin) * smoothstep(0.15, 0.70, uRain) * bsFlatG;
    float rWet = uRain * bsFlatG;
    diffuseColor.rgb *= mix(1.0, ${look.streets.wetDarken.toFixed(2)}, rWet);
    roughnessFactor = mix(roughnessFactor, mix(0.32, 0.06, rPuddle), rWet * 0.82);
    bsPuddle = rPuddle * 0.85;
    bsWet = rWet * 0.78;
    bsJoint = 0.0;
    bsHistoric = 0.0;
    bsWorldN = vec3(0.0, 1.0, 0.0);
    bsNormalWeight = rPuddle * 0.75;
    bsActive = 1.0;
    glolPavingWetOverride = 1.0;
  }
}
#endif`,
      )
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\n${APPLY_NORMAL_GLSL}`)
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
#ifdef USE_FOG
if (bsActive > 0.5 && bsFlatG > 0.02) {
  float bsRefGain = vSurface < 0.5 ? 0.62 : 1.0;
  reflectedLight.indirectSpecular += bsRefGain * bsAnalyticReflection(
    vFogWorld, bsWorldN, roughnessFactor, bsPuddle, bsJoint, bsWet, bsHistoric, bsFlatG,
    uRain, uNight, uHorizon, uHazeFar, uSun, uSunColor,
    glolLampTexel, glolLampVec, glolLampPool, glolLampDetail, uLamp
  ) + bsTacNightLift;
}
#endif`,
      )
  }
  material.needsUpdate = true
}

// 3) Chain cleanly AFTER `urbanGround(material)` (mounted in `world.ts`, zero edits to `urban-ground.ts`).
//    Harmonizes bare setback slabs inside Guilin historic quarters with cool-neutral bluestone tone
//    and upgrades rainy urban setbacks from flat uniform darkening to organic puddles + sky Fresnel.
export function bluestoneUrbanGround(material: THREE.Material): void {
  if (material.userData.__bluestoneUrbanPatched) return
  material.userData.__bluestoneUrbanPatched = true

  const previous = material.onBeforeCompile
  const prevKey = material.customProgramCacheKey()
  material.customProgramCacheKey = () => `${prevKey}-bluestone-ug-v1`

  material.onBeforeCompile = function (shader: Shader, renderer) {
    previous.call(this, shader, renderer)
    shareAtmosphere(shader)
    Object.assign(shader.uniforms, lampUniforms, {
      uBluestoneTex: {value: sharedBluestoneTexture()},
      uGroundUpgrade: groundUpgradeUniforms.uGroundUpgrade,
    })

    const hasUrbanBump = shader.fragmentShader.includes('ugBumpH')
    const dampenUgBump = hasUrbanBump ? 'ugBumpH *= mix(1.0, mix(0.28, 0.04, bsUgPuddle), uRain * bsUgBareMask);' : ''
    const extraUniforms =
      ensureUniformDecl(shader.fragmentShader, 'uBluestoneTex', 'sampler2D') +
      ensureUniformDecl(shader.fragmentShader, 'uGroundUpgrade', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uRain', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uNight', 'float') +
      ensureUniformDecl(shader.fragmentShader, 'uLampMap', 'sampler2D') +
      ensureUniformDecl(shader.fragmentShader, 'uLampRect', 'vec3')

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${extraUniforms}
float bsUgPuddle;
float bsUgFlat;
float bsUgBareMask;
float bsUgJoint;
float bsUgSoftBox(vec2 p, vec2 bMin, vec2 bMax, float f) {
  vec2 s = smoothstep(bMin - f, bMin + f, p) * (1.0 - smoothstep(bMax - f, bMax + f, p));
  return s.x * s.y;
}`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
bsUgPuddle = 0.0;
bsUgFlat = 0.0;
bsUgBareMask = 0.0;
bsUgJoint = 0.0;
#ifdef USE_FOG
vec2 bsUgFw = max(fwidth(vFogWorld.xz), vec2(0.002));
if (uGroundUpgrade > 0.5) {
  float bsNy = clamp(abs(normalize(vUgNormal).y), 0.0, 1.0);
  bsUgFlat = smoothstep(0.92, 0.985, bsNy);
  if (bsUgFlat > 0.02) {
    // Identify neutral stone/paving setbacks cleanly without touching grass, tracks, courts or riverbanks
    float maxC = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
    float minC = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
    float sat = (maxC - minC) / max(maxC, 0.001);
    float isGreen = smoothstep(0.03, 0.11, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
    bsUgBareMask = (1.0 - smoothstep(0.14, 0.28, sat)) * (1.0 - isGreen) * smoothstep(0.06, 0.14, maxC) * bsUgFlat;

    // Softly harmonize setback paving across Guilin old city so shopfront aprons never clash dry or wet with bluestone sidewalks
    float oldCitySetback = bsUgSoftBox(vFogWorld.xz, vec2(-1820.0, -1520.0), vec2(480.0, 1320.0), 24.0);
    float histSetback = max(
      bsUgSoftBox(vFogWorld.xz, vec2(-735.0, -740.0), vec2(-345.0, 240.0), 18.0),
      bsUgSoftBox(vFogWorld.xz, vec2(-1600.0, 45.0), vec2(-1180.0, 250.0), 18.0)
    );
    if (oldCitySetback > 0.01 && bsUgBareMask > 0.01) {
      float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      vec3 neutralStone = vec3(lum * 0.96, lum * 0.97, lum * 0.96);
      diffuseColor.rgb = mix(diffuseColor.rgb, neutralStone, max(histSetback * 0.80, oldCitySetback * 0.55) * bsUgBareMask);
    }

    // Crisp 0.8m & 3.2m paving tile joints on wet aprons (keeps shopfront tiles razor-sharp at night without flat mud fill!)
    float ugDist = length(vFogWorld - cameraPosition);
    float ugJFade = 1.0 - smoothstep(16.0, 56.0, ugDist);
    if (uRain > 0.01 && bsUgBareMask > 0.01) {
      if (ugJFade > 0.01) {
        vec2 jCell = vFogWorld.xz / 0.8;
        vec2 jEdge = min(fract(jCell), 1.0 - fract(jCell));
        vec2 jFw = bsUgFw / 0.8;
        vec2 jLine = 1.0 - smoothstep(vec2(0.014), vec2(0.014) + jFw * 1.4, jEdge);
        bsUgJoint = max(jLine.x, jLine.y) * ugJFade;
      }
      float ugB1 = texture2D(uBluestoneTex, vFogWorld.xz / 13.1).b;
      float ugB2 = texture2D(uBluestoneTex, (mat2(0.8, -0.6, 0.6, 0.8) * vFogWorld.xz) / 4.7).b;
      float ugBasin = ugB1 * 0.58 + ugB2 * 0.42;
      bsUgPuddle = smoothstep(0.48, 0.75, ugBasin) * smoothstep(0.15, 0.68, uRain) * bsUgBareMask;
      // Darken wet stone setbacks coherently to deep charcoal stone (preserves crisp tile joints day & night!)
      float ugWetDarken = mix(1.0, mix(0.76, 0.52, oldCitySetback), uRain * bsUgBareMask);
      diffuseColor.rgb *= ugWetDarken * mix(1.0, 0.80, bsUgPuddle) * (1.0 - bsUgJoint * 0.48);
      // Keep minimum roughness >= 0.16 and flatten ugBumpH under rain film/puddles -> ZERO blue-white GGX moonlight fireflies!
      roughnessFactor = mix(roughnessFactor, mix(mix(0.32, 0.24, oldCitySetback), 0.16, bsUgPuddle), uRain * bsUgBareMask * 0.85);
      roughnessFactor = mix(roughnessFactor, 0.68, bsUgJoint * (1.0 - bsUgPuddle * 0.6));
      ${dampenUgBump}
    }
  }
}
#endif`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
#ifdef USE_FOG
if (uGroundUpgrade > 0.5 && uRain > 0.01 && bsUgBareMask > 0.02) {
  vec3 ugV = normalize(cameraPosition - vFogWorld);
  float ugNoV = clamp(ugV.y, 0.005, 1.0);
  float ugGloss = clamp(1.0 - roughnessFactor, 0.0, 1.0);
  float ugF = 0.028 + (max(ugGloss * ugGloss, 0.028) - 0.028) * pow(1.0 - ugNoV, 3.6);
  vec3 ugHor = pow(max(uHorizon, vec3(0.0)), vec3(2.2));
  // Neutral overcast silver-slate by day, dark charcoal wet stone with crisp organic puddle contrast & storefront reflections at night
  float ugHorL = dot(ugHor, vec3(0.2126, 0.7152, 0.0722));
  vec3 ugDaySky = mix(mix(ugHor, vec3(ugHorL), 0.52) * 0.85, vec3(0.14, 0.15, 0.16), 0.35);
  float ugOldCity = bsUgSoftBox(vFogWorld.xz, vec2(-1820.0, -1520.0), vec2(480.0, 1320.0), 24.0);
  float ugNear = 1.0 - smoothstep(45.0, 160.0, length(vFogWorld.xz - cameraPosition.xz));
  float ugJointBreak = 1.0 - bsUgJoint * (1.0 - bsUgPuddle * 0.55) * 0.88;
  vec3 ugNightSky = vec3(0.048, 0.049, 0.052);
  vec3 ugSky = mix(ugDaySky, ugNightSky, uNight);
  #ifdef USE_ENVMAP
    float ugIblScale = 0.35;
  #else
    float ugIblScale = 1.0;
  #endif
  float ugGain = mix(mix(0.32, 0.88, bsUgPuddle), mix(0.45, 1.35, bsUgPuddle), uNight) * uRain * bsUgBareMask * ugIblScale * ugJointBreak;
  reflectedLight.indirectSpecular += ugSky * ugF * ugGain;
  // Pure specular wet lamp & 4.0m storefront window reflections on old-city shopfront aprons (zero flat mud-brown, zero fireflies!)
  if (uNight > 0.02 && ugOldCity > 0.02 && ugNear > 0.01) {
    vec4 ugLamp = texture2D(uLampMap, (vFogWorld.xz - uLampRect.xy) * uLampRect.z);
    vec2 ugLVec = (ugLamp.rg * 255.0 - 128.0) / 127.0 * 0.5;
    vec2 ugDelta = vFogWorld.xz - cameraPosition.xz;
    vec2 ugVd = dot(ugDelta, ugDelta) > 1e-8 ? normalize(ugDelta) : vec2(0.0, 1.0);
    vec2 ugRight = vec2(-ugVd.y, ugVd.x);
    float ugAlong = dot(ugLVec, ugVd);
    float ugAcross = dot(ugLVec, ugRight);
    float ugStreak = exp(-(ugAcross * ugAcross) / mix(0.0020, 0.0006, bsUgPuddle))
      * smoothstep(-0.54, -0.08, ugAlong) * (1.0 - smoothstep(0.0, 0.08, ugAlong))
      * smoothstep(0.02, 0.25, ugLamp.b);
    vec2 ugCell = floor(vFogWorld.xz / 4.0);
    vec3 ugShopRef = vec3(0.0);
    for (int ox = -1; ox <= 1; ox++) {
      for (int oz = -1; oz <= 1; oz++) {
        vec2 cid = ugCell + vec2(float(ox), float(oz));
        float h1 = fract(sin(dot(cid, vec2(127.1, 311.7))) * 43758.5453);
        if (h1 > 0.34) {
          float h2 = fract(sin(dot(cid, vec2(269.5, 183.3))) * 43758.5453);
          vec2 lp = (cid + vec2(0.2 + 0.6 * h1, 0.2 + 0.6 * h2)) * 4.0;
          vec2 toL = lp - vFogWorld.xz;
          float la = dot(toL, ugVd);
          float lc = dot(toL, ugRight);
          float w = mix(0.42, 0.20, bsUgPuddle);
          float sh = smoothstep(0.45, 2.0, la) * exp(-max(la - 1.1, 0.0) * 0.20) * exp(-(lc * lc) / (w * w));
          vec3 col = h2 > 0.56 ? vec3(0.52, 0.56, 0.62) : vec3(0.78, 0.50, 0.22);
          ugShopRef += col * sh;
        }
      }
    }
    float ugSpecF = 0.09 + 0.91 * pow(1.0 - ugNoV, 2.2);
    vec3 ugLampSpec = vec3(0.85, 0.58, 0.26) * ugStreak * mix(0.45, 1.25, bsUgPuddle);
    vec3 ugPuddleSheen = (vec3(0.068, 0.065, 0.062) * (0.45 + 0.55 * ugLamp.b) + ugShopRef * 0.65) * ugSpecF * mix(0.38, 1.25, bsUgPuddle);
    vec3 ugTotalSpec = (ugLampSpec + ugPuddleSheen) * ugJointBreak * ugOldCity * bsUgBareMask * uNight * uRain * ugNear;
    reflectedLight.indirectSpecular += ugTotalSpec / (vec3(1.0) + ugTotalSpec * 0.75);
  }
}
#endif`,
      )
  }
  material.needsUpdate = true
}
