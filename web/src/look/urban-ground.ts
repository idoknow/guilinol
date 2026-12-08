import * as THREE from 'three'
import {look} from './config'
import {materialOverhaulUniforms} from './material-overhaul'
import {hdMaterialSet} from './hd-materials'
import palette from '../../../pipeline/palette.json'

// IDOK-432: World-space urban ground, riverbank & slope PBR detail system.
// Eliminates flat untextured khaki bare ground (#b3b19c) and raw embankments across all 256m chunks
// and the overview terrain with 0 extra draw calls, seamless world-space coordinates (vFogWorld.xz),
// pure opaque RGB (A=255) mipmapped DataTexture, and strict preservation of out-of-region countryside.

type Shader = THREE.WebGLProgramParametersWithUniforms
const c = (hex:number|string)=>new THREE.Color(hex)

function readInitialEnabled():boolean {
  if(typeof location === 'undefined') return true
  const raw = new URLSearchParams(location.search).get('groundUpgrade')
  if(raw === '0' || raw === 'false') return false
  return true
}

export const groundUpgradeUniforms = {
  uGroundUpgrade: {value: readInitialEnabled() ? 1.0 : 0.0},
}

export function setGroundUpgradeEnabled(on:boolean):void {
  groundUpgradeUniforms.uGroundUpgrade.value = on ? 1.0 : 0.0
}

export function isGroundUpgradeEnabled():boolean {
  return groundUpgradeUniforms.uGroundUpgrade.value > 0.5
}

// Expose a lightweight test/QA handle for headless Before/After comparison without touching main.ts.
if(typeof globalThis !== 'undefined') {
  ;(globalThis as Record<string,unknown>).__glolGroundUpgrade = {
    isEnabled: isGroundUpgradeEnabled,
    setEnabled: setGroundUpgradeEnabled,
  }
}

// Fast deterministic integer hash for tileable periodic value noise (pure JS, works in Node & browser).
function ihash(x:number, y:number, seed:number):number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function addPeriodicOctave(
  out:Float32Array,
  size:number,
  freqX:number,
  freqY:number,
  amp:number,
  seed:number,
):void {
  const grid = new Float32Array(freqX * freqY)
  for(let gy = 0; gy < freqY; gy++) {
    for(let gx = 0; gx < freqX; gx++) {
      grid[gy * freqX + gx] = ihash(gx, gy, seed) - 0.5
    }
  }
  const ix0 = new Uint16Array(size), ix1 = new Uint16Array(size), fx = new Float32Array(size)
  for(let x = 0; x < size; x++) {
    const u = (x * freqX) / size
    const i = Math.floor(u)
    const t = u - i
    ix0[x] = i % freqX
    ix1[x] = (i + 1) % freqX
    fx[x] = t * t * (3 - 2 * t)
  }
  for(let y = 0; y < size; y++) {
    const v = (y * freqY) / size
    const j = Math.floor(v)
    const t = v - j
    const fy = t * t * (3 - 2 * t)
    const r0 = (j % freqY) * freqX
    const r1 = ((j + 1) % freqY) * freqX
    const row = y * size
    for(let x = 0; x < size; x++) {
      const a = grid[r0 + ix0[x]], b = grid[r0 + ix1[x]]
      const d = grid[r1 + ix0[x]], e = grid[r1 + ix1[x]]
      const top = a + (b - a) * fx[x]
      const bot = d + (e - d) * fx[x]
      out[row + x] += (top + (bot - top) * fy) * amp
    }
  }
}

let cachedTex:THREE.DataTexture | null = null

// Shared 512x512 pure-opaque (A=255) 3-channel detail texture (1 MB VRAM, 0 network requests):
//   R: concrete / granite sand aggregate grain (urban setbacks, bridge deck, asphalt micro-grit)
//   G: organic turf / grass blade tufts & soil mottling (parks, green belts, median strips)
//   B: rough stratified limestone / embankment cobble & cast-concrete formwork grain (slopes, banks, bridge fascia)
//   A: 255 everywhere (never premultiplied, Metal/ANGLE & mobile mipmap safe)
export function sharedGroundDetailTexture():THREE.DataTexture {
  if(cachedTex) return cachedTex
  const size = 512
  const count = size * size
  const stone = new Float32Array(count)
  const grass = new Float32Array(count)
  const rock = new Float32Array(count)

  // R: brushed stone & fine quartz sand aggregate
  addPeriodicOctave(stone, size, 8, 8, 0.24, 11)
  addPeriodicOctave(stone, size, 24, 24, 0.22, 29)
  addPeriodicOctave(stone, size, 64, 64, 0.22, 53)
  addPeriodicOctave(stone, size, 128, 128, 0.18, 97)

  // G: subtropical turf tufts + subtle directional blade clumps + soil dapples
  addPeriodicOctave(grass, size, 6, 6, 0.28, 131)
  addPeriodicOctave(grass, size, 16, 16, 0.24, 173)
  addPeriodicOctave(grass, size, 48, 32, 0.20, 227)
  addPeriodicOctave(grass, size, 128, 96, 0.22, 281)

  // B: horizontally stratified karst limestone / wet embankment / concrete pour texture
  addPeriodicOctave(rock, size, 6, 12, 0.30, 311)
  addPeriodicOctave(rock, size, 16, 36, 0.26, 359)
  addPeriodicOctave(rock, size, 48, 96, 0.22, 419)
  addPeriodicOctave(rock, size, 96, 128, 0.16, 467)

  const rgba = new Uint8Array(count * 4)
  for(let y = 0; y < size; y++) {
    const row = y * size
    for(let x = 0; x < size; x++) {
      const i = row + x
      // Add crisp single-texel micro-grit (mean-zero) so close-up views stay tactile without blotchiness
      const gritR = (ihash(x, y, 521) - 0.5) * 0.18
      const gritG = (ihash(x, y, 613) - 0.5) * 0.16
      const gritB = (ihash(x, y, 709) - 0.5) * 0.14
      const r = Math.max(0.08, Math.min(0.92, 0.5 + stone[i] * 0.85 + gritR))
      const g = Math.max(0.08, Math.min(0.92, 0.5 + grass[i] * 0.88 + gritG))
      const b = Math.max(0.08, Math.min(0.92, 0.5 + rock[i] * 0.90 + gritB))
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
  tex.anisotropy = 4
  tex.needsUpdate = true
  cachedTex = tex
  return tex
}

let sharedUniforms:Record<string,THREE.IUniform> | null = null
function getUrbanGroundUniforms():Record<string,THREE.IUniform> {
  if(sharedUniforms) return sharedUniforms
  const ug = look.urbanGround
  sharedUniforms = {
    uUgTex: {value: sharedGroundDetailTexture()},
    uGroundUpgrade: groundUpgradeUniforms.uGroundUpgrade,
    uUgGround: {value: c(palette.ground)},
    uUgGreen: {value: c(palette.green)},
    uUgTrack: {value: c(palette.schoolTrack)},
    uUgCourt: {value: c(palette.schoolCourt)},
    uUgYard: {value: c('#bdbcb5')},
    uUgBareA: {value: c(ug.bareA)},
    uUgBareB: {value: c(ug.bareB)},
    uUgGrassA: {value: c(ug.grassA)},
    uUgGrassB: {value: c(ug.grassB)},
    uUgSoil: {value: c(ug.soil)},
    uUgRockA: {value: c(ug.rockA)},
    uUgRockB: {value: c(ug.rockB)},
  }
  return sharedUniforms
}

// Mount onto urban chunk terrain and overview terrain (call AFTER countryside(material) when present).
export function urbanGround(material:THREE.Material):void {
  if (material instanceof THREE.MeshStandardMaterial) {
    // Keep diffuse IBL restrained on terrain so HemisphereLight isn't double-counted, while wet shorelines still gleam.
    material.envMapIntensity = 0.28
  }
  const previous = material.onBeforeCompile
  const cache = material.customProgramCacheKey()
  material.customProgramCacheKey = ()=>cache + '-urban-ground-hd5'
  material.onBeforeCompile = function(shader:Shader, renderer) {
    previous.call(this, shader, renderer)
    Object.assign(shader.uniforms, getUrbanGroundUniforms(), materialOverhaulUniforms)
    // Stay <= 12/16 fragment texture units (leaves 3+ slots free for IDOK-1039 bluestone & shadow maps):
    // roads are drawn above terrain by streetSurfaceMat (with full 1K asphalt PBR), so terrain only needs Pave + Lawn!
    for (const [slot, kind] of [['Pave', 'granite'], ['Lawn', 'foliage']] as const) {
      const set = hdMaterialSet(kind)
      shader.uniforms[`uHd${slot}Color`] = set.color
      shader.uniforms[`uHd${slot}Normal`] = set.normal
      shader.uniforms[`uHd${slot}Arm`] = set.arm
      shader.uniforms[`uHd${slot}Ready`] = set.ready
    }
    const hasCountryside = Boolean(shader.uniforms.uRegion)
    const needRainDecl = !shader.fragmentShader.includes('uniform float uRain')

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vUgNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUgNormal = normalize(mat3(modelMatrix) * objectNormal);')

    const insideExpr = hasCountryside
      ? `vec2 ugRuv = (ugW - uRegionBox.xy) / uRegionBox.zw;
         float ugInside = smoothstep(0.08, 0.5, texture2D(uRegion, vec2(ugRuv.x, 1.0 - ugRuv.y)).r);`
      : `float ugInside = 1.0;`

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uUgTex;
uniform float uGroundUpgrade;
uniform float uMaterialOverhaul;
uniform float uWaterLevel;
${needRainDecl ? 'uniform float uRain;' : ''}
uniform vec3 uUgGround, uUgGreen, uUgTrack, uUgCourt, uUgYard;
uniform vec3 uUgBareA, uUgBareB, uUgGrassA, uUgGrassB, uUgSoil, uUgRockA, uUgRockB;
varying vec3 vUgNormal;
uniform sampler2D uHdPaveColor, uHdPaveNormal, uHdPaveArm;
uniform sampler2D uHdLawnColor, uHdLawnNormal, uHdLawnArm;
uniform bool uHdPaveReady, uHdLawnReady;
vec2 ugHdSlope;
float ugHdRough;
float ugHdCoverage;
float ugBumpH;
float ugRoughShift;
void ugHdLayer(
  sampler2D colorMap, sampler2D normalMap, sampler2D armMap,
  vec2 uv, vec2 dx, vec2 dy, float mask, vec3 tint, bool grass,
  inout vec3 rgb, inout vec2 gradient, inout float rough, inout float sum
) {
  if (mask < 0.009) return;
  vec3 albedo = textureGrad(colorMap, uv, dx, dy).rgb;
  vec3 arm = textureGrad(armMap, uv, dx, dy).rgb;
  float lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  // Mean-centered linear micro-contrast: keeps 100% of V2's clean bright architectural palette
  // without importing Poly Haven's dark linear average (granite ~0.16, forest_floor ~0.045).
  float refLum = grass ? 0.045 : 0.16;
  float rel = clamp((lum - refLum) / max(refLum, 0.02), -0.45, 0.45);
  float height = 0.55 * arm.r + 0.45 * clamp(0.5 + rel, 0.0, 1.0);
  float w = mask * mix(0.65, 1.32, height);
  vec3 toned = grass
    ? tint * clamp(0.98 + rel * 0.22, 0.86, 1.18)
    : tint * clamp(1.03 + rel * 0.20, 0.88, 1.20);
  rgb += toned * (0.90 + 0.10 * arm.r) * w;
  gradient += (textureGrad(normalMap, uv, dx, dy).xy * 2.0 - 1.0) * w;
  rough += clamp(arm.g, 0.56, 0.88) * w;
  sum += w;
}
float ugHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ugMacro(vec2 p){
  float a = sin(p.x * 0.73 + p.y * 0.51) * cos(p.y * 0.67 - p.x * 0.43);
  float b = sin(p.x * 1.91 - p.y * 1.37 + 1.4) * cos(p.x * 1.13 + p.y * 1.79);
  return a * 0.62 + b * 0.38;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
ugBumpH = 0.0;
ugRoughShift = 0.0;
ugHdSlope = vec2(0.0);
ugHdRough = 0.86;
ugHdCoverage = 0.0;
#ifdef USE_FOG
if (uGroundUpgrade > 0.5) {
  vec2 ugW = vFogWorld.xz;
  // Compute world-space pixel footprint once unconditionally to avoid quad derivative divergence.
  vec2 ugFw = max(fwidth(ugW), vec2(0.002));
  vec2 ugDx = dFdx(ugW), ugDy = dFdy(ugW);
  ${insideExpr}
  if (ugInside > 0.001) {
    float ugDist = length(vFogWorld - cameraPosition);
    float ugMicroFade = 1.0 - smoothstep(140.0, 380.0, ugDist);
    float ugJointFade = 1.0 - smoothstep(24.0, 82.0, ugDist);
    float ugBumpFade  = 1.0 - smoothstep(26.0, 105.0, ugDist);

    vec3 baseRgb = diffuseColor.rgb;
    float dGround = length(baseRgb - uUgGround);
    float dYard   = length(baseRgb - uUgYard);
    float dRoad   = length(baseRgb - uRoad);
    float dGreen  = length(baseRgb - uUgGreen);
    float dBank   = length(baseRgb - uBank);
    float dTrack  = length(baseRgb - uUgTrack);
    float dCourt  = length(baseRgb - uUgCourt);

    float wTrack = 1.0 - smoothstep(0.04, 0.14, dTrack);
    float wCourt = 1.0 - smoothstep(0.04, 0.14, dCourt);
    float wSpecial = clamp(wTrack + wCourt, 0.0, 1.0);
    float wGreen = (1.0 - smoothstep(0.05, 0.19, dGreen)) * (1.0 - wSpecial);
    float wBank  = (1.0 - smoothstep(0.04, 0.16, dBank)) * (1.0 - wSpecial);
    // Keep baked road underlay untouched beyond 270m so overview distant night street-grid glow stays intact.
    float nearRoadFade = 1.0 - smoothstep(150.0, 270.0, ugDist);
    float wRoadNear = (1.0 - smoothstep(0.04, 0.15, dRoad)) * nearRoadFade * (1.0 - wSpecial);
    float wYard = (1.0 - smoothstep(0.04, 0.14, dYard)) * (1.0 - wSpecial);
    float wBare = clamp((1.0 - smoothstep(0.05, 0.21, dGround)) + wYard * 0.78 + wRoadNear * 0.85, 0.0, 1.0)
      * (1.0 - wGreen) * (1.0 - wBank) * (1.0 - wSpecial);

    // Smooth vertex normal avoids low-poly triangle faceting on riverbanks and slopes.
    float ny = clamp(abs(normalize(vUgNormal).y), 0.0, 1.0);
    float slopeMid   = smoothstep(0.976, 0.905, ny);
    float slopeSteep = smoothstep(0.910, 0.770, ny);

    float m1 = ugMacro(ugW * 0.038);
    float m2 = ugMacro(ugW * 0.125 + 6.7);
    float macro01 = clamp(0.5 + 0.34 * m1 + 0.18 * m2, 0.0, 1.0);

    float gStone = 0.5, gGrass = 0.5, gRock = 0.5;
    if (ugMicroFade > 0.001) {
      vec3 tFine = texture2D(uUgTex, ugW / 5.4).rgb;
      vec2 rotW = mat2(0.8, -0.6, 0.6, 0.8) * ugW;
      vec3 tCoarse = texture2D(uUgTex, rotW / 17.3).rgb;
      gStone = mix(0.5, tFine.r * 0.68 + tCoarse.r * 0.32, ugMicroFade);
      gGrass = mix(0.5, tFine.g * 0.66 + tCoarse.g * 0.34, ugMicroFade);
      // Side-projected coords on steep embankments prevent vertical UV stretching.
      vec2 rockUvSlope = vec2((ugW.x + ugW.y) * 0.7071 / 6.2, vFogWorld.y / 3.0);
      float rockSlope = texture2D(uUgTex, rockUvSlope).b;
      float rockBlend = mix(tFine.b, rockSlope, max(slopeSteep, wBank * 0.65)) * 0.72 + tCoarse.b * 0.28;
      gRock = mix(0.5, rockBlend, ugMicroFade);
    }

    // 1. Urban hardened paving / building setbacks (replaces flat yellow-beige #b3b19c)
    // Restrained architectural 3.2m x 2.4m cast-concrete/granite slabs (faded on slopes so joints never stretch)
    vec3 urbanCol = mix(uUgBareA, uUgBareB, macro01);
    float jointDark = 0.0;
    float slabTone = 0.0;
    float flatJointMask = (1.0 - slopeMid) * ugJointFade;
    if (flatJointMask > 0.001) {
      vec2 pCell = ugW / vec2(3.2, 2.4);
      pCell.x += 0.5 * mod(floor(pCell.y), 2.0);
      vec2 pId = floor(pCell);
      vec2 pEdge = min(fract(pCell), 1.0 - fract(pCell));
      vec2 pFw = ugFw / vec2(3.2, 2.4);
      vec2 pLine = 1.0 - smoothstep(vec2(0.010), vec2(0.010) + pFw * 1.45, pEdge);
      float primaryJoint = max(pLine.x, pLine.y);
      float subFade = 1.0 - smoothstep(14.0, 42.0, ugDist);
      vec2 sCell = ugW / 0.8;
      vec2 sEdge = min(fract(sCell), 1.0 - fract(sCell));
      vec2 sFw = ugFw / 0.8;
      vec2 sLine = 1.0 - smoothstep(vec2(0.014), vec2(0.014) + sFw * 1.45, sEdge);
      float subJoint = max(sLine.x, sLine.y) * subFade * 0.24;
      jointDark = max(primaryJoint * 0.82, subJoint) * flatJointMask;
      slabTone = (ugHash(pId) - 0.5) * 0.055 * flatJointMask;
    }
    urbanCol *= 1.0 + slabTone + (gStone - 0.5) * 0.24 - jointDark * 0.115 + m2 * 0.038;

    // 2. Parks, green belts & grassy slopes (desaturated Guilin subtropical turf, never neon)
    vec3 grassCol = mix(uUgGrassA, uUgGrassB, clamp(macro01 * 0.72 + (gGrass - 0.5) * 0.56, 0.0, 1.0));
    float soilPatch = smoothstep(0.54, 0.82, 0.5 - m2 * 0.34 + (0.5 - gGrass) * 0.64);
    grassCol = mix(grassCol, uUgSoil, soilPatch * 0.36);
    grassCol *= 1.0 + (gGrass - 0.5) * 0.28 + m1 * 0.05;

    // 3. Steep slopes & river embankments (rough karst stone / damp earth, zero vertical smear)
    vec3 rockCol = mix(uUgRockA, uUgRockB, clamp(0.5 + (gRock - 0.5) * 0.96 + m1 * 0.24, 0.0, 1.0));
    rockCol *= mix(1.0, 0.85, wBank);
    rockCol *= 1.0 + (gRock - 0.5) * 0.30;

    // Resolve smooth class & slope blends
    vec3 bareResolved = mix(urbanCol, mix(grassCol, rockCol, 0.45), slopeMid * 0.90);
    bareResolved = mix(bareResolved, rockCol, slopeSteep * 0.92);
    vec3 greenResolved = mix(grassCol, rockCol, slopeSteep * 0.82);
    // IDOK-1172: gentle banks read as grass (缓坡草岸), steep ones as stone (石砌护岸, below)
    vec3 bankResolved = mix(rockCol, mix(grassCol, rockCol, 0.22), (1.0 - slopeSteep) * 0.78);

    vec3 targetCol = baseRgb;
    targetCol = mix(targetCol, bareResolved, wBare);
    targetCol = mix(targetCol, greenResolved, wGreen);
    targetCol = mix(targetCol, bankResolved, wBank);

    // IDOK-1172 Guilin river revetment: steep ground within ~8 m above the water is drawn as coursed grey limestone
    // (0.42 m courses, staggered 0.9 m blocks, per-block tone) instead of bare earth. Courses follow world height and
    // the slope's horizontal tangent, so they stay level along the bank and never stretch.
    float revetNear = 1.0 - smoothstep(60.0, 180.0, ugDist);
    float revet = slopeSteep * clamp(wBank + (1.0 - smoothstep(4.0, 9.0, vFogWorld.y - uWaterLevel)) * (wBare + wGreen), 0.0, 1.0)
      * (1.0 - wSpecial) * revetNear;
    if (revet > 0.001) {
      vec3 wn = normalize(vUgNormal);
      vec2 tan2 = normalize(vec2(-wn.z, wn.x) + vec2(1e-4, 0.0));
      float course = vFogWorld.y / 0.42;
      float along = dot(ugW, tan2) / 0.9 + 0.5 * mod(floor(course), 2.0);
      vec2 cell = vec2(along, course);
      vec2 edge = min(fract(cell), 1.0 - fract(cell));
      vec2 fw = max(fwidth(cell), vec2(1e-4));
      vec2 line = 1.0 - smoothstep(fw * 0.6, fw * 0.6 + vec2(0.045, 0.06), edge);
      float joint = max(line.x, line.y);
      float tone = ugHash(floor(cell)) - 0.5;
      vec3 stone = mix(vec3(0.43, 0.425, 0.39), vec3(0.36, 0.37, 0.35), 0.5 + 0.5 * m1) * (1.0 + tone * 0.16 + (gRock - 0.5) * 0.18);
      stone *= 1.0 - joint * 0.42;
      targetCol = mix(targetCol, stone, revet * 0.9);
    }

    // Preserve school tracks & sports courts while adding crisp fine texture
    if (wSpecial > 0.01) {
      targetCol *= 1.0 + ((gStone - 0.5) * 0.14 + m2 * 0.025) * wSpecial;
    }

    // Rain darkening on urban paving & embankments for harmony with wet streets
    if (uRain > 0.01) {
      float wetMask = clamp(wBare * (1.0 - slopeMid * 0.5) + wBank * 0.65 + wSpecial * 0.5, 0.0, 1.0);
      targetCol *= mix(1.0, 0.72, uRain * wetMask);
    }

    // IDOK-1156 + CC0 1K PBR Pool: height-weighted granite pave / foliage lawn detail (0 DC, 12/16 sampler cap)
    if (uMaterialOverhaul > 0.5) {
      float hdNear = (1.0 - smoothstep(105.0, 340.0, ugDist)) * (1.0 - slopeSteep) * ugInside;
      if (hdNear > 0.001) {
        vec2 hdUv = ugW + 0.23 * sin(ugW.yx * 0.115);
        float hdLawn = wGreen;
        float hdPave = wBare * (1.0 - wRoadNear) * (1.0 - slopeMid * 0.68);
        vec3 hdRgb = vec3(0.0);
        vec2 hdGrad = vec2(0.0);
        float hdRough = 0.0;
        float hdSum = 0.0;
        if (uHdPaveReady) ugHdLayer(uHdPaveColor, uHdPaveNormal, uHdPaveArm, hdUv * 0.33, ugDx * 0.33, ugDy * 0.33, hdPave, urbanCol, false, hdRgb, hdGrad, hdRough, hdSum);
        if (uHdLawnReady) ugHdLayer(uHdLawnColor, uHdLawnNormal, uHdLawnArm, hdUv * 0.48, ugDx * 0.48, ugDy * 0.48, hdLawn, grassCol, true, hdRgb, hdGrad, hdRough, hdSum);
        if (hdSum > 0.001) {
          ugHdCoverage = hdNear * clamp(hdPave + hdLawn, 0.0, 1.0) * (1.0 - wSpecial);
          targetCol = mix(targetCol, (hdRgb / hdSum) * (1.0 - 0.18 * uRain), ugHdCoverage * 0.56);
          ugHdSlope = (hdGrad / hdSum) * (0.28 * ugHdCoverage * ugBumpFade);
          ugHdRough = clamp((hdRough / hdSum) * (1.0 - 0.28 * uRain), 0.42, 0.90);
        }
      }
    }

    // IDOK-1156 Module C: tide marks — 0..0.45 m air-exposed wet dark stone (x0.40, rough 0.14) layered over a
    // 0.30..1.05 m damp moss/stain band (x0.68, rough 0.42). Submerged riverbed (hWater < -0.55 m) smoothly reverts
    // to matte underwater stone with zero hard depth cutoff and zero specular noise when diving.
    float shoreWetSplash = 0.0;
    float shoreWetCap = 0.0;
    float shoreMoss = 0.0;
    float uwMatteFade = 1.0;
    if (uMaterialOverhaul > 0.5) {
      float hWater = vFogWorld.y - uWaterLevel;
      uwMatteFade = smoothstep(-0.75, -0.05, hWater);
      if (hWater < 1.35) {
        // IDOK-1156 v3: Neutralize leftover bilinear cyan-teal baked-water fringe along shorelines & shallow bed
        float cyanBias = clamp((min(baseRgb.g, baseRgb.b) - baseRgb.r) * 6.5, 0.0, 1.0);
        float nearLine = 1.0 - smoothstep(-0.1, 0.95, hWater);
        float fringeMask = clamp(cyanBias * nearLine * 1.6 + (1.0 - smoothstep(-0.15, 0.30, hWater)) * 0.72 * uwMatteFade, 0.0, 1.0);
        targetCol = mix(targetCol, rockCol * 0.58, fringeMask * 0.88);
        // Smooth matte silt darkening on deep submerged riverbed (no depth cliff!)
        float subBed = 1.0 - uwMatteFade;
        targetCol = mix(targetCol, rockCol * 0.55, subBed * 0.48);

        float bankGate = clamp(wBank * 1.40 + slopeSteep * 0.90 + fringeMask * 1.20 + (1.0 - smoothstep(-0.2, 0.65, hWater)), 0.0, 1.0) * uwMatteFade;
        if (bankGate > 0.04) {
          float wJit = m1 * 0.13 + m2 * 0.07 + (gRock - 0.5) * 0.10;
          float hw = hWater + wJit;
          shoreWetSplash = (1.0 - smoothstep(0.30, 0.52, hw)) * bankGate;
          shoreWetCap = (1.0 - smoothstep(0.75, 1.15, hw)) * bankGate;
          float mossPatch = smoothstep(0.36, 0.72, gGrass * 0.55 + (0.5 + 0.5 * m2) * 0.45);
          shoreMoss = smoothstep(0.18, 0.38, hw) * (1.0 - smoothstep(0.80, 1.15, hw)) * mossPatch * bankGate;
          targetCol *= mix(1.0, 0.66, shoreWetCap);
          targetCol *= mix(1.0, 0.38 / 0.66, shoreWetSplash);
          targetCol = mix(targetCol, vec3(0.072, 0.108, 0.045), shoreMoss * 0.56);
        }
      }
    }

    diffuseColor.rgb = mix(baseRgb, targetCol, ugInside);

    // Per-material roughness variation
    float flatBare = wBare * (1.0 - slopeMid);
    float roughTarget = 0.94;
    roughTarget = mix(roughTarget, 0.84 + (0.5 - gStone) * 0.18 + jointDark * 0.14 - m2 * 0.06, flatBare);
    roughTarget = mix(roughTarget, 0.95 + (0.5 - gGrass) * 0.07, wGreen);
    roughTarget = mix(roughTarget, 0.88 + (0.5 - gRock) * 0.16, max(wBank, slopeSteep * (wBare + wGreen)));
    roughTarget = mix(roughTarget, 0.82 + (0.5 - gStone) * 0.10, wSpecial);
    if (ugHdCoverage > 0.001) {
      roughTarget = mix(roughTarget, ugHdRough, ugHdCoverage * 0.36);
    }
    if (uRain > 0.01) {
      roughTarget *= mix(1.0, 0.56, uRain * clamp(flatBare + wBank * 0.5, 0.0, 1.0) * uwMatteFade);
    }
    if (shoreWetCap > 0.01) {
      roughTarget = mix(roughTarget, 0.42, shoreWetCap * 0.85);
      roughTarget = mix(roughTarget, 0.14, shoreWetSplash * 0.92);
    }
    roughTarget = mix(0.95, roughTarget, uwMatteFade);
    ugHdSlope *= uwMatteFade;
    ugRoughShift = (roughTarget - 1.0) * ugInside;

    if (ugBumpFade > 0.001) {
      float hUrban = (gStone - 0.5) * 0.52 - jointDark * 0.55;
      float hGrass = (gGrass - 0.5) * 0.68;
      float hRock  = (gRock - 0.5) * 0.92;
      float slopeWeight = max(wBank, slopeSteep * (wBare + wGreen));
      float grassWeight = clamp(wGreen * (1.0 - slopeSteep) + wBare * slopeMid * (1.0 - slopeSteep), 0.0, 1.0);
      float h = hUrban * flatBare + hGrass * grassWeight + hRock * slopeWeight;
      ugBumpH = h * 0.23 * ugBumpFade * ugInside * mix(0.18, 1.0, uwMatteFade);
    }
  }
}
#endif`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + ugRoughShift, 0.13, 1.0);`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
if (uGroundUpgrade > 0.5) {
  vec3 ugDpx = dFdx(-vViewPosition), ugDpy = dFdy(-vViewPosition);
  float ugHx = dFdx(ugBumpH), ugHy = dFdy(ugBumpH);
  if (abs(ugHx) + abs(ugHy) > 1e-5) {
    vec3 ugR1 = cross(ugDpy, normal), ugR2 = cross(normal, ugDpx);
    float ugDet = dot(ugDpx, ugR1);
    if (abs(ugDet) > 1e-7) {
      vec3 gradient = ugHx * ugR1 + ugHy * ugR2;
      float boundedScale = max(abs(ugDet), length(gradient) * 4.);
      normal = normalize(normal - sign(ugDet) * gradient / mix(abs(ugDet), boundedScale, uNight));
    }
  }
  if (dot(ugHdSlope, ugHdSlope) > 1e-6) {
    vec3 hdSlopeV = mat3(viewMatrix) * vec3(ugHdSlope.x, 0.0, ugHdSlope.y);
    normal = normalize(normal + hdSlopeV - normal * dot(normal, hdSlopeV));
  }
}`)
  }
}
