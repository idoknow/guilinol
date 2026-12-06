import * as THREE from 'three'
import { look } from './config'
import { tileMaterial } from './tiles'
import { shareAtmosphere } from './atmosphere'
import { cityUpgradeUniforms } from '../city-upgrade/state'

// M2.5 facades + Guilin City-Upgrade 12-Layer WebGL2 PBR Array (vKind >= 16)
// + IDOK-1041 8-Layer High-Density World-Space Wall Micro-PBR (青砖/红砖/水刷石/条砖/马赛克/水泥抹灰/涂料/干挂石材),
//   Non-Uniform Humid Guilin Weathering (墙脚水渍青苔/窗台雨痕/空调滴水锈痕/背阴霉斑),
//   Per-Unit Window Individualization (铝/塑钢/木窗框、窗帘、百叶、纱窗、物理天空菲涅尔反射),
//   & Per-Bay Ground Shopfront Variety (卷闸门/玻璃橱窗差异化).

const b = look.buildings
export const windowLight = { value: 0 }
export const buildingMaterial = new THREE.MeshStandardMaterial({
  vertexColors: true, roughness: look.roughness, metalness: look.metalness, side: THREE.DoubleSide,
})
const hex = (v: number) => new THREE.Color(v)

buildingMaterial.onBeforeCompile = shader => {
  shareAtmosphere(shader)
  Object.assign(shader.uniforms, {
    uGlass: { value: hex(b.glass) }, uGlassLit: { value: hex(b.glassLit) }, uTimber: { value: hex(b.timber) },
    uShop: { value: hex(b.shop) }, uLine: { value: b.floorLine }, uWindowLight: windowLight,
    uSigns: { value: b.signs.map(hex) }, uNeon: { value: b.neon.map(hex) }, uShopGlow: { value: hex(b.shopGlow) }, uWarm: { value: hex(b.windowWarm) },
    uCityUpgradeEnabled: cityUpgradeUniforms.uCityUpgradeEnabled,
    uFacadeReady: cityUpgradeUniforms.uFacadeReady,
    uWallMicroReady: cityUpgradeUniforms.uWallMicroReady,
    uFacadeParallax: cityUpgradeUniforms.uFacadeParallax,
    uFacadeAlbedo: cityUpgradeUniforms.uFacadeAlbedo,
    uFacadeNormH: cityUpgradeUniforms.uFacadeNormH,
    uFacadeProps: cityUpgradeUniforms.uFacadeProps,
    uWallMicroAlb: cityUpgradeUniforms.uWallMicroAlb,
    uWallMicroNrm: cityUpgradeUniforms.uWallMicroNrm,
  })
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute float aKind; attribute float aFloor; attribute float aFacade; attribute float aRoof;
varying float vKind; varying float vFloor; varying float vFacade; varying float vRoof;
varying vec3 vWallWorldNormal; flat varying vec2 vCell;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
vKind = aKind; vFloor = aFloor; vFacade = aFacade; vRoof = aRoof;
vWallWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
vec4 bw = modelMatrix * vec4(position, 1.); vCell = floor(bw.xz / 23.);`)

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
precision highp sampler2DArray;
uniform vec3 uGlass; uniform vec3 uGlassLit; uniform vec3 uTimber; uniform vec3 uShop; uniform vec3 uWarm;
uniform vec3 uSigns[6]; uniform vec3 uNeon[6]; uniform vec3 uShopGlow; uniform float uLine; uniform float uWindowLight;
uniform vec3 uSun; uniform float uNight;
uniform float uCityUpgradeEnabled;
uniform bool uFacadeReady;
uniform bool uWallMicroReady;
uniform float uFacadeParallax;
uniform sampler2DArray uFacadeAlbedo;
uniform sampler2DArray uFacadeNormH;
uniform sampler2DArray uFacadeProps;
uniform sampler2DArray uWallMicroAlb;
uniform sampler2DArray uWallMicroNrm;
varying float vKind; varying float vFloor; varying float vFacade; varying float vRoof;
varying vec3 vWallWorldNormal; flat varying vec2 vCell;

float facadeHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float box1(float x, float a, float b) { return step(a, x) * step(x, b); }

float vNoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float wallFbm2(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * vNoise2(p);
    p = p * 2.07 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return s;
}

float spMacroNoise(vec3 p) {
  float a = sin(p.x * 0.085 + p.z * 0.063) * cos(p.z * 0.091 - p.y * 0.14);
  float b = sin(p.x * 0.23 - p.y * 0.31 + p.z * 0.19);
  return 0.65 * a + 0.35 * b;
}

// Select physical micro-material layer [0..7], world repeat scale (m), and masonry hue/value shift
// per building upperStyle (0..7) and per-building stable variant (0..3):
//   0: 青砖, 1: 红砖, 2: 水刷石, 3: 条形瓷砖, 4: 马赛克, 5: 水泥抹灰, 6: 外墙涂料/真石漆, 7: 干挂石材
void pickWallMaterial(float upper, float bVar, float floorFrac, out float microLayer, out float scaleM, out vec3 tintMod, out float weatherAmp) {
  microLayer = 3.0; scaleM = 1.20; tintMod = vec3(1.0); weatherAmp = 0.85;
  if (upper < 0.5) {
    // Old downtown commercial-residential: ceramic strip tiles / mosaic / repainted stucco
    if (bVar < 0.5)      { microLayer = 3.0; scaleM = 1.24; tintMod = vec3(0.98, 0.99, 1.02); weatherAmp = 0.90; }
    else if (bVar < 1.5) { microLayer = 3.0; scaleM = 1.12; tintMod = vec3(1.03, 1.00, 0.94); weatherAmp = 0.85; }
    else if (bVar < 2.5) { microLayer = 4.0; scaleM = 0.92; tintMod = vec3(0.93, 0.96, 1.00); weatherAmp = 1.00; }
    else                 { microLayer = 6.0; scaleM = 1.60; tintMod = vec3(1.01, 0.97, 0.90); weatherAmp = 0.72; }
  } else if (upper < 1.5) {
    // Old residential: mosaic / authentic weathered red brick / aged ceramic tile
    if (bVar < 0.5)      { microLayer = 4.0; scaleM = 0.90; tintMod = vec3(0.98, 0.97, 0.95); weatherAmp = 1.05; }
    else if (bVar < 1.5) { microLayer = 1.0; scaleM = 1.44; tintMod = vec3(0.88, 0.68, 0.58); weatherAmp = 1.15; } // 红砖砌筑
    else if (bVar < 2.5) { microLayer = 4.0; scaleM = 0.86; tintMod = vec3(1.02, 0.97, 0.88); weatherAmp = 1.10; }
    else                 { microLayer = 3.0; scaleM = 1.18; tintMod = vec3(0.90, 0.93, 0.95); weatherAmp = 1.00; }
  } else if (upper < 2.5) {
    // 80s-90s walk-up flats: washed pebble aggregate (水刷石) / troweled cement plaster (水泥抹灰) / weathered red brick
    if (bVar < 0.5)      { microLayer = 2.0; scaleM = 1.05; tintMod = vec3(0.95, 0.94, 0.91); weatherAmp = 1.25; } // 水刷石
    else if (bVar < 1.5) { microLayer = 5.0; scaleM = 2.00; tintMod = vec3(0.97, 0.94, 0.88); weatherAmp = 1.20; } // 水泥抹灰
    else if (bVar < 2.5) { microLayer = 2.0; scaleM = 0.96; tintMod = vec3(1.00, 0.97, 0.90); weatherAmp = 1.18; } // 暖水刷石
    else                 { microLayer = 1.0; scaleM = 1.44; tintMod = vec3(0.82, 0.64, 0.55); weatherAmp = 1.28; } // 旧红砖
  } else if (upper < 3.5) {
    // Refurbished commercial podium: architectural paint / strip tile / cut stone
    if (bVar < 0.5)      { microLayer = 6.0; scaleM = 1.65; tintMod = vec3(1.01, 0.99, 0.95); weatherAmp = 0.62; }
    else if (bVar < 1.5) { microLayer = 3.0; scaleM = 1.25; tintMod = vec3(0.97, 0.98, 1.00); weatherAmp = 0.68; }
    else if (bVar < 2.5) { microLayer = 6.0; scaleM = 1.55; tintMod = vec3(0.94, 0.95, 0.92); weatherAmp = 0.60; }
    else                 { microLayer = 7.0; scaleM = 2.30; tintMod = vec3(0.99, 0.96, 0.90); weatherAmp = 0.52; }
  } else if (upper < 4.5) {
    // Modern stone/glass curtain wall
    microLayer = 7.0; scaleM = 2.40;
    tintMod = bVar < 1.5 ? vec3(0.97, 0.98, 1.00) : vec3(1.01, 0.98, 0.93);
    weatherAmp = 0.34;
  } else if (upper < 5.5) {
    // Guilin / Dongxixiang traditional blue-brick & lime-plaster vernacular
    if (bVar < 0.5 || bVar >= 2.5) {
      // Full Qingzhuan blue-grey brick masonry!
      microLayer = 0.0; scaleM = 1.44; tintMod = vec3(0.56, 0.59, 0.62); weatherAmp = 1.10;
    } else if (bVar < 1.5) {
      // Lower blue-brick dado + upper traditional lime plaster
      if (floorFrac < 0.34) { microLayer = 0.0; scaleM = 1.40; tintMod = vec3(0.58, 0.61, 0.64); }
      else                  { microLayer = 5.0; scaleM = 1.90; tintMod = vec3(0.98, 0.96, 0.92); }
      weatherAmp = 0.98;
    } else {
      // Warm historic stucco & plaster (Republic/Guilin vernacular)
      microLayer = 5.0; scaleM = 1.85; tintMod = vec3(1.00, 0.94, 0.80); weatherAmp = 0.95;
    }
  } else if (upper < 6.5) {
    // Institutional / school / hospital: cement plaster / washstone / institutional strip tile
    if (bVar < 0.5)      { microLayer = 5.0; scaleM = 2.00; tintMod = vec3(0.97, 0.97, 0.95); weatherAmp = 0.85; }
    else if (bVar < 1.5) { microLayer = 2.0; scaleM = 1.08; tintMod = vec3(0.96, 0.96, 0.93); weatherAmp = 0.90; }
    else if (bVar < 2.5) { microLayer = 3.0; scaleM = 1.24; tintMod = vec3(0.98, 0.99, 1.00); weatherAmp = 0.72; }
    else                 { microLayer = 6.0; scaleM = 1.70; tintMod = vec3(0.99, 0.97, 0.91); weatherAmp = 0.68; }
  } else {
    // Modern warm stone-coat residential
    if (bVar < 2.5) {
      microLayer = 6.0; scaleM = 1.60;
      tintMod = bVar < 0.5 ? vec3(1.02, 0.97, 0.89) : (bVar < 1.5 ? vec3(0.97, 0.93, 0.87) : vec3(0.95, 0.96, 0.94));
      weatherAmp = 0.45;
    } else {
      microLayer = 7.0; scaleM = 2.25; tintMod = vec3(0.99, 0.95, 0.88); weatherAmp = 0.40;
    }
  }
}

// Derive physical wall roughness from microLayer [0..7] and recessed crevice/grout mask [0..1]
float microLayerRoughness(float microLayer, float crevice) {
  // Glazed ceramic strip tiles (3) & mosaic (4) contrast glossy tile face vs matte grout
  if (microLayer > 2.5 && microLayer < 4.5) return mix(0.35, 0.92, crevice);
  // Dry-hung cut stone (7) semi-honed granite slab vs deep chamfered joint
  if (microLayer > 6.5) return mix(0.50, 0.90, crevice);
  // Architectural stone-coat / paint (6)
  if (microLayer > 5.5) return mix(0.75, 0.90, crevice);
  // Washed pebble aggregate (2): smooth round river pebbles vs matte cement binder
  if (microLayer > 1.5 && microLayer < 2.5) return mix(0.76, 0.95, crevice);
  // Blue brick (0), red brick (1), cement plaster (5): authentic porous matte masonry
  return mix(0.86, 0.96, crevice);
}

float winMask; float winHash; vec3 neonGlow;
bool spActive; float spRough; float spMetal; vec3 spTanNorm; vec2 spUvDeriv; float spGlass; vec3 spExtraEmissive;`)

    .replace('#include <color_fragment>', `#include <color_fragment>
winMask = 0.; winHash = 0.; neonGlow = vec3(0.);
spActive = false; spRough = -1.; spMetal = 0.0; spTanNorm = vec3(0., 0., 1.); spUvDeriv = vec2(0.); spGlass = 0.; spExtraEmissive = vec3(0.);

// Continuous world-wall metric UV derivatives computed in uniform control flow (zero seam spikes!)
vec2 wallMetricUv = vec2(vFacade, vFloor * 3.1);
vec2 wallMetricDx = dFdx(wallMetricUv);
vec2 wallMetricDy = dFdy(wallMetricUv);

if (vRoof < .5) {
  float bldgVar = floor(vKind / 64.0);
  float rawKind = mod(vKind, 64.0);

  if (rawKind >= 15.5 && uFacadeReady && uCityUpgradeEnabled > 0.5) {
    spActive = true;
    bool hasShop = rawKind >= 31.5;
    float upperLayer = hasShop ? mod(floor(rawKind - 31.5), 8.0) : floor(rawKind - 15.5);
    float shopLayer = hasShop ? (8.0 + floor((rawKind - 31.5) / 8.0)) : upperLayer;
    bool isGroundShop = hasShop && vFloor >= -0.05 && vFloor < 1.0;
    float layer = clamp(isGroundShop ? shopLayer : upperLayer, 0.0, 11.0);
    float bayW = 6.0;
    vec2 contUv = vec2(vFacade / bayW, -vFloor);
    vec2 uvDx = dFdx(contUv);
    vec2 uvDy = dFdy(contUv);
    float floorFrac = fract(max(0.0, vFloor));
    if (hasShop && vFloor >= 1.0 && vFloor < 2.0) {
      floorFrac = vFloor < 1.44
        ? mix(0.012, 0.048, (vFloor - 1.0) / 0.44)
        : mix(0.38, 1.0, (vFloor - 1.44) / 0.56);
    }
    vec2 baseUv = vec2(vFacade / bayW, clamp(1.0 - floorFrac, 0.006, 0.994));
    spUvDeriv = contUv;

    float camDist = 40.0;
    #ifdef USE_FOG
    camDist = distance(vFogWorld, cameraPosition);
    #endif
    float nearFade = 1.0 - smoothstep(45.0, 115.0, camDist);
    float microFade = 1.0 - smoothstep(32.0, 92.0, camDist);

    // Near-field relief parallax with continuous UV derivatives
    vec2 sampleUv = baseUv;
    #ifdef USE_FOG
    if (uFacadeParallax > 0.5 && nearFade > 0.01) {
      float h0 = textureGrad(uFacadeNormH, vec3(baseUv, layer), uvDx, uvDy).b;
      vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
      float det = uvDx.x * uvDy.y - uvDx.y * uvDy.x;
      if (abs(det) > 1e-6) {
        vec3 T = normalize((dpx * uvDy.y - dpy * uvDx.y) / det);
        vec3 B = normalize((-dpx * uvDy.x + dpy * uvDx.x) / det);
        vec3 V = normalize(-vViewPosition);
        vec2 pDir = vec2(dot(V, T), dot(V, B));
        float pScale = (0.72 - h0) * 0.030 * nearFade;
        sampleUv = baseUv - clamp(pDir * pScale, vec2(-0.028), vec2(0.028));
        sampleUv.y = clamp(sampleUv.y, 0.006, 0.994);
      }
    }
    #endif

    vec4 albTex = textureGrad(uFacadeAlbedo, vec3(sampleUv, layer), uvDx, uvDy);
    vec4 normH = textureGrad(uFacadeNormH, vec3(sampleUv, layer), uvDx, uvDy);
    vec4 props = textureGrad(uFacadeProps, vec3(sampleUv, layer), uvDx, uvDy);

    // Decode sRGB -> linear
    vec3 albLin = pow(max(albTex.rgb, vec3(0.0)), vec3(2.2));
    vec2 nxy = normH.rg * 2.0 - 1.0;
    spTanNorm = vec3(nxy, sqrt(max(0.04, 1.0 - dot(nxy, nxy))));
    spRough = props.r;
    // Material bands from props.r: glass [0.10..0.21], metal trim/shutter [0.25..0.34], wood/stone trim [0.36..0.48], masonry [0.56..0.96]
    spGlass = 1.0 - smoothstep(0.20, 0.25, props.r);
    float metalBand = smoothstep(0.24, 0.27, props.r) * (1.0 - smoothstep(0.33, 0.36, props.r));
    spMetal = metalBand * 0.64;
    float frameTintMask = smoothstep(0.22, 0.27, props.b) * (1.0 - smoothstep(0.42, 0.48, props.b));
    float signMask = smoothstep(0.62, 0.72, props.b);
    float wallTintMask = smoothstep(0.50, 0.58, props.r) * (1.0 - signMask);

    float bayIdx = floor(vFacade / (bayW * 0.5));
    float fi = floor(max(0.0, vFloor));
    float bldgHash = fract(bldgVar * 0.25 + facadeHash(vec3(vCell.x, vCell.y, 19.3)) * 0.25);
    float unitHash = facadeHash(vec3(bayIdx, fi, bldgVar * 31.0 + vCell.x * 11.0 + vCell.y * 137.0));
    float unitHash2 = facadeHash(vec3(bayIdx + 7.3, fi * 1.9 + 3.1, bldgVar * 53.0 + vCell.x * 17.0));
    float shopBayHash = facadeHash(vec3(bayIdx * 1.7 + 3.1, bldgVar * 29.0 + vCell.x * 23.0 + 7.0, vCell.y * 59.0 + 13.0));

    // Per-building masonry tint + world-space 8-layer high-density PBR micro-material
    float microLayer = 3.0, microScale = 1.2, weatherAmp = 0.85;
    vec3 matTintMod = vec3(1.0);
    pickWallMaterial(upperLayer, bldgVar, floorFrac, microLayer, microScale, matTintMod, weatherAmp);
    // Ground-floor piers use durable stone/brick/tile rather than delicate upper paint
    if (isGroundShop && microLayer > 5.5) { microLayer = (bldgVar < 1.5) ? 7.0 : 3.0; microScale = (bldgVar < 1.5) ? 2.2 : 1.2; }

    vec2 microUv = wallMetricUv / microScale;
    vec4 microAlb = uWallMicroReady
      ? textureGrad(uWallMicroAlb, vec3(microUv, microLayer), wallMetricDx / microScale, wallMetricDy / microScale)
      : vec4(0.5, 0.5, 0.5, 1.0);
    vec4 microNrm = uWallMicroReady
      ? textureGrad(uWallMicroNrm, vec3(microUv, microLayer), wallMetricDx / microScale, wallMetricDy / microScale)
      : vec4(0.5, 0.5, 0.6, 1.0);
    float crevice = uWallMicroReady ? (1.0 - smoothstep(0.24, 0.56, microNrm.b)) : 0.0;

    // Combine base facade color with per-building tint & high-frequency brick/stone/tile albedo
    vec3 wallCol = albLin * diffuseColor.rgb * matTintMod;
    vec3 microMul = mix(vec3(1.0), microAlb.rgb * 2.0, microFade * (uWallMicroReady ? 1.0 : 0.0));
    wallCol *= mix(vec3(1.0), microMul, 0.92);

    vec3 col = mix(albLin, wallCol, wallTintMask);

    // Merge high-density micro-material tangent normals & physical roughness onto masonry pixels
    if (wallTintMask > 0.05 && uWallMicroReady) {
      vec2 mn = (microNrm.rg * 2.0 - 1.0) * (1.18 * microFade * wallTintMask);
      spTanNorm = normalize(vec3(spTanNorm.xy + mn, max(0.28, spTanNorm.z)));
      spRough = mix(spRough, microLayerRoughness(microLayer, crevice), microFade * wallTintMask);
    }

    // Per-building window frame material individualization (silver alu / dark bronze alu / white uPVC / warm timber)
    if (frameTintMask > 0.25 && !isGroundShop) {
      if (bldgVar < 0.5) {
        // Silver brushed aluminum
        col = mix(col, vec3(0.42, 0.45, 0.49), frameTintMask * 0.72);
        spMetal = max(spMetal, 0.66 * frameTintMask);
        spRough = mix(spRough, 0.28, frameTintMask);
      } else if (bldgVar < 1.5) {
        // Dark charcoal thermally-broken aluminum
        col = mix(col, vec3(0.06, 0.068, 0.078), frameTintMask * 0.78);
        spMetal = max(spMetal, 0.52 * frameTintMask);
        spRough = mix(spRough, 0.32, frameTintMask);
      } else if (bldgVar < 2.5) {
        // White uPVC sash frame
        col = mix(col, vec3(0.60, 0.62, 0.64), frameTintMask * 0.76);
        spMetal = mix(spMetal, 0.04, frameTintMask);
        spRough = mix(spRough, 0.42, frameTintMask);
      } else {
        // Aged brown-walnut wood or bronze aluminum frame
        col = mix(col, vec3(0.11, 0.065, 0.042), frameTintMask * 0.80);
        spMetal = mix(spMetal, 0.08, frameTintMask);
        spRough = mix(spRough, 0.58, frameTintMask);
      }
    }

    // Per-bay ground-floor shutter variation so neighboring shops on the same block never repeat identically
    float procShutterMask = 0.0;
    if (isGroundShop && layer != 9.0 && shopBayHash < 0.22 && baseUv.y > 0.26 && baseUv.y < 0.96) {
      float subU = fract(vFacade / (bayW * 0.5));
      if (subU > 0.08 && subU < 0.92) {
        procShutterMask = 1.0;
        float slatPhase = (baseUv.y - 0.26) * 165.0;
        float rib = sin(slatPhase);
        vec3 shutterTone = shopBayHash < 0.08 ? vec3(0.16, 0.21, 0.28) : (shopBayHash < 0.15 ? vec3(0.28, 0.30, 0.32) : vec3(0.24, 0.27, 0.24));
        float grDust = mix(0.76, 1.0, smoothstep(0.96, 0.62, baseUv.y));
        col = shutterTone * (0.86 + 0.18 * rib) * grDust;
        spTanNorm = normalize(vec3(0.0, cos(slatPhase) * 0.55, 0.84));
        spGlass = 0.0;
        spRough = 0.32;
        spMetal = 0.62;
        wallTintMask = 0.0;
      }
    }

    // === 4-Layer Non-Uniform Humid Guilin Weathering & Stains (NOT uniform noise!) ===
    #ifdef USE_FOG
    if (wallTintMask > 0.05 && weatherAmp > 0.05) {
      float wGain = weatherAmp * wallTintMask;
      // 1) Ground capillary rising damp & Guilin moss band along street foot (vFloor < 0.72)
      float dampWave = wallFbm2(vec2(vFacade * 0.24, vCell.x * 0.37 + vCell.y * 0.51));
      float dampTop = 0.28 + 0.44 * dampWave;
      float dampMask = (1.0 - smoothstep(0.0, dampTop, max(0.0, vFloor))) * smoothstep(-0.15, 0.02, vFloor);
      float mossPatch = smoothstep(0.36, 0.72, wallFbm2(vec2(vFacade * 0.65 + 4.1, max(0.0, vFloor) * 3.4)));
      float dampCrev = dampMask * (0.65 + 0.35 * crevice);
      vec3 dampCol = mix(vec3(0.09, 0.088, 0.078), vec3(0.085, 0.175, 0.068), mossPatch * 0.85);
      col = mix(col, col * 0.30 + dampCol * 0.46, clamp(dampCrev * 0.86 * wGain, 0.0, 0.84));
      spRough = mix(spRough, 0.95, dampCrev * 0.56 * wGain);

      // 2) Vertical rain runoff streaks below window sills & storey bands (non-uniform narrow drips)
      float sillBand = smoothstep(0.42, 0.28, floorFrac) * smoothstep(0.0, 0.10, floorFrac);
      float topBand = smoothstep(0.84, 0.99, floorFrac);
      float streakFreq = vNoise2(vec2(vFacade * 3.4, fi * 1.7 + bldgVar * 5.0)) * 0.6
                       + vNoise2(vec2(vFacade * 9.8, fi * 0.7)) * 0.4;
      float dripMask = smoothstep(0.46, 0.80, streakFreq) * max(sillBand * 1.0, topBand * 0.70);
      float dripLen = exp(-max(0.0, 0.36 - floorFrac) * (3.6 + (1.0 - streakFreq) * 4.5));
      float runoff = dripMask * max(dripLen, topBand * 0.60) * (0.68 + 0.32 * crevice);
      col = mix(col, col * vec3(0.38, 0.37, 0.34), clamp(runoff * 0.68 * wGain, 0.0, 0.58));

      // 3) AC condensate rust/soot vertical drip line beside residential window bays
      if (!isGroundShop && upperLayer < 3.5) {
        float subU = fract(vFacade / bayW);
        float acLine = exp(-pow((subU - 0.485) / 0.042, 2.0)) * smoothstep(0.58, 0.30, floorFrac) * step(0.32, unitHash2);
        float acWob = 0.58 + 0.42 * vNoise2(vec2(vFacade * 10.5, vFloor * 4.2));
        float acStain = acLine * acWob * (0.45 + 0.55 * floorFrac);
        vec3 rustTone = mix(vec3(0.11, 0.09, 0.08), vec3(0.24, 0.115, 0.06), smoothstep(0.35, 0.85, acWob));
        col = mix(col, rustTone, clamp(acStain * 0.82 * wGain, 0.0, 0.68));
      }

      // 4) Clustered Guilin humid mildew patches (thresholded organic clusters, stronger on shaded walls)
      float sunFace = clamp(dot(normalize(vWallWorldNormal), normalize(uSun)), 0.0, 1.0);
      float shadeBias = mix(1.42, 0.72, sunFace);
      float cluster = wallFbm2(vec2(vFacade * 0.16 + vCell.x * 1.3, vFloor * 0.42 + vCell.y * 0.9));
      float patchEdge = wallFbm2(vec2(vFacade * 0.75, vFloor * 1.85));
      float mildew = smoothstep(0.60, 0.84, cluster * 0.75 + patchEdge * 0.25) * shadeBias;
      col = mix(col, col * vec3(0.54, 0.55, 0.51), clamp(mildew * 0.48 * wGain * (0.65 + 0.35 * crevice), 0.0, 0.46));

      // Subtle broad architectural patina so wide walls never look flat
      float macro = spMacroNoise(vFogWorld);
      col *= 1.0 + macro * (0.045 * wallTintMask);
    }
    #endif

    if (signMask > 0.35) {
      vec3 signRgb = col * (0.94 + 0.16 * unitHash);
      col = signRgb;
      spExtraEmissive += signRgb * signMask * uWindowLight * 0.78;
    }

    // Subtle splash & moss darkening at very bottom 0.65m of shopfront stone plinths too
    if (isGroundShop && vFloor >= 0.0 && vFloor < 0.24) {
      float footSplash = (1.0 - smoothstep(0.0, 0.24, vFloor)) * (1.0 - spGlass);
      float footMoss = smoothstep(0.46, 0.82, wallFbm2(vec2(vFacade * 0.8 + 2.3, vFloor * 6.0)));
      col = mix(col, mix(col * 0.52, vec3(0.08, 0.13, 0.065), footMoss * 0.55), footSplash * 0.58);
    }

    float groundAo = mix(0.80, 1.0, smoothstep(0.0, 0.35, vFloor));
    col *= groundAo;
    if (vFloor < 0.0) { col = diffuseColor.rgb * 0.62; spGlass = 0.0; spRough = 0.92; spMetal = 0.0; }

    // === Per-Window Curtains / Blinds / Screens + Physical Sky Fresnel Reflection ===
    float curtainTransmit = 1.0;
    if (spGlass > 0.22) {
      vec2 winUv = vec2(fract(vFacade / (bayW * 0.5)), clamp((floorFrac - 0.28) / 0.56, 0.0, 1.0));
      float ndv = 0.55;
      #ifdef USE_FOG
      vec3 Vw = normalize(cameraPosition - vFogWorld);
      ndv = clamp(abs(dot(normalize(vWallWorldNormal), Vw)), 0.0, 1.0);
      #endif
      float fresnel = pow(1.0 - ndv, 3.2);

      if (!isGroundShop) {
        if (unitHash < 0.26) {
          // Parted fabric curtains on left/right sides with soft vertical pleat folds
          float openHalf = 0.16 + 0.22 * unitHash2;
          float inCurtain = 1.0 - smoothstep(openHalf - 0.03, openHalf + 0.03, abs(winUv.x - 0.5));
          float isFabric = 1.0 - inCurtain;
          float pleat = 0.86 + 0.16 * sin(winUv.x * 46.0 + unitHash * 12.0);
          vec3 curtCol = unitHash2 < 0.35 ? vec3(0.56, 0.52, 0.45)
                       : (unitHash2 < 0.65 ? vec3(0.36, 0.44, 0.50)
                       : (unitHash2 < 0.85 ? vec3(0.42, 0.47, 0.40) : vec3(0.48, 0.38, 0.32)));
          col = mix(col, curtCol * pleat * (1.0 - uWindowLight * 0.45), isFabric * spGlass * 0.72);
          curtainTransmit = mix(1.0, 0.48, isFabric);
        } else if (unitHash < 0.46) {
          // Horizontal Venetian blinds (crisp fine slats, partial or full drop)
          float dropLine = 0.18 + 0.45 * unitHash2;
          float inBlind = step(dropLine, winUv.y);
          float slat = 0.62 + 0.38 * sin(winUv.y * 88.0);
          vec3 blindCol = vec3(0.48, 0.49, 0.47) * slat;
          col = mix(col, blindCol * (1.0 - uWindowLight * 0.5), inBlind * spGlass * 0.65);
          curtainTransmit = mix(1.0, 0.38 + 0.24 * slat, inBlind);
        } else if (unitHash < 0.62) {
          // Half-open sliding window with dark fine mosquito mesh screen on one half
          float screenSide = unitHash2 > 0.5 ? step(0.5, winUv.x) : step(winUv.x, 0.5);
          col = mix(col, col * 0.42 + vec3(0.02, 0.025, 0.028), screenSide * spGlass * 0.75);
          spRough = mix(spRough, 0.48, screenSide * 0.65);
        } else if (unitHash < 0.74) {
          // Full sheer white/ivory net curtain with gentle pleats
          float pleat = 0.88 + 0.12 * sin(winUv.x * 58.0);
          col = mix(col, vec3(0.54, 0.53, 0.50) * pleat * (1.0 - uWindowLight * 0.45), spGlass * 0.56);
          curtainTransmit = 0.62;
        }
      }

      // Realistic sky zenith + horizon + street bounce reflection driven by view angle Fresnel
      vec3 skyReflDay = mix(vec3(0.18, 0.30, 0.38), vec3(0.56, 0.72, 0.84), clamp(0.25 + winUv.y * 0.75, 0.0, 1.0));
      vec3 skyReflNight = vec3(0.04, 0.06, 0.10);
      vec3 skyRefl = mix(skyReflDay, skyReflNight, uWindowLight);
      float reflAmt = (0.14 + 0.56 * fresnel) * (1.0 - uWindowLight * 0.55);
      col = mix(col, skyRefl, spGlass * reflAmt);
      spRough = mix(spRough, 0.10, spGlass);
      spMetal = max(spMetal, 0.18 * spGlass);
    }

    // Shade-aware day sky-bounce + night streetlamp bounce floor so shaded alley walls show brick/mosaic/curtains clearly
    float wallSun = clamp(dot(normalize(vWallWorldNormal), normalize(uSun)), 0.0, 1.0);
    vec3 dayBounceTint = mix(vec3(0.88, 0.94, 1.04), vec3(1.0, 0.98, 0.94), wallSun);
    float dayBounce = mix(0.095, 0.038, smoothstep(0.05, 0.60, wallSun));
    vec3 nightBounceTint = mix(vec3(1.08, 0.98, 0.88), vec3(0.88, 0.95, 1.08), smoothstep(0.4, 3.0, max(0.0, vFloor)));
    float nightBounce = mix(0.072, 0.034, smoothstep(0.2, 2.8, max(0.0, vFloor)));
    spExtraEmissive += col * ((dayBounce * dayBounceTint * (1.0 - uWindowLight)) + nightBounce * uWindowLight * nightBounceTint);

    // Night per-window randomized warm amber / warm ivory / cool TV-office interior glow filtered through curtains/blinds
    float shopOpen = step(0.28, shopBayHash) * (1.0 - procShutterMask);
    float litProb = isGroundShop ? 1.0 : (0.30 + 0.28 * bldgHash);
    float isLit = isGroundShop ? mix(0.04, 1.0, shopOpen) : step(1.0 - litProb, unitHash);
    float shopTone = fract(shopBayHash * 29.7 + bldgHash * 7.3);
    vec3 shopWarmAmber = vec3(1.0, 0.56, 0.18);
    vec3 shopWarmIvory = vec3(1.0, 0.84, 0.54);
    vec3 shopCoolStore = vec3(0.62, 0.86, 1.0);
    vec3 shopTint = shopTone < 0.42 ? shopWarmAmber : (shopTone < 0.74 ? shopWarmIvory : shopCoolStore);
    // Traditional Guilin vernacular wooden windows (upperLayer == 5) strongly favor warm lantern amber at night
    float coolCutoff = (upperLayer > 4.5 && upperLayer < 5.5) ? 0.86 : 0.68;
    vec3 roomTint = isGroundShop
      ? shopTint
      : mix(vec3(1.0, 0.72, 0.34), vec3(0.64, 0.85, 1.0), step(coolCutoff, fract(unitHash * 17.3)));
    float shopPower = mix(0.56, 1.28, fract(shopBayHash * 11.3 + bldgHash * 4.7));
    float roomPower = isGroundShop ? shopPower : (1.28 + 0.82 * fract(unitHash * 7.1));
    float seamMask = isGroundShop ? smoothstep(0.015, 0.055, baseUv.y) * smoothstep(0.015, 0.055, 1.0 - baseUv.y) : 1.0;
    spExtraEmissive += roomTint * props.g * isLit * roomPower * curtainTransmit * seamMask * uWindowLight;

    diffuseColor.rgb = col;
  } else {
    // Non-shard / legacy GL04 buildings: also upgraded with micro-PBR brick/tile/plaster normals, damp & window reflections!
    bool old = rawKind > .5 && rawKind < 1.5, glazed = rawKind > 1.5 && rawKind < 2.5, school = rawKind > 2.5 && rawKind < 3.5;
    float bay = old ? 2.8 : glazed ? 2.4 : 3.6;
    float f = vFloor, fl = fract(f), fi = floor(f), u = vFacade / bay, bx = fract(u), bi = floor(u);
    float h = facadeHash(vec3(bi, fi, vCell.x * 7. + vCell.y * 131.));
    float bVarLegacy = floor(facadeHash(vec3(vCell.x, vCell.y, 11.7)) * 4.0);

    vec3 wall = diffuseColor.rgb;
    // Apply world-space micro-material onto legacy masonry walls too so close-ups never look flat
    float lMicro = old ? (bVarLegacy < 2.0 ? 0.0 : 5.0) : (school ? 5.0 : (glazed ? 7.0 : (bVarLegacy < 1.5 ? 3.0 : (bVarLegacy < 2.5 ? 2.0 : 4.0))));
    float lScale = (lMicro < 1.5) ? 1.44 : (lMicro < 2.5 ? 1.05 : (lMicro < 4.5 ? 1.15 : 1.9));
    float lCamDist = 50.0;
    #ifdef USE_FOG
    lCamDist = distance(vFogWorld, cameraPosition);
    #endif
    float lNear = (1.0 - smoothstep(32.0, 90.0, lCamDist)) * (uWallMicroReady ? 1.0 : 0.0);
    vec4 lAlb = uWallMicroReady
      ? textureGrad(uWallMicroAlb, vec3(wallMetricUv / lScale, lMicro), wallMetricDx / lScale, wallMetricDy / lScale)
      : vec4(0.5, 0.5, 0.5, 1.0);
    vec4 lNrm = uWallMicroReady
      ? textureGrad(uWallMicroNrm, vec3(wallMetricUv / lScale, lMicro), wallMetricDx / lScale, wallMetricDy / lScale)
      : vec4(0.5, 0.5, 0.6, 1.0);
    float lCrev = uWallMicroReady ? (1.0 - smoothstep(0.24, 0.56, lNrm.b)) : 0.0;
    wall *= mix(vec3(1.0), lAlb.rgb * 2.0, lNear * 0.85);
    // Ground rising damp along foot
    float lDamp = (1.0 - smoothstep(0.0, 0.38, max(0.0, f))) * smoothstep(-0.1, 0.02, f);
    wall *= mix(1.0, 0.66, lDamp * (0.6 + 0.4 * lCrev));

    vec3 glass = mix(uGlass, uGlassLit, h * h);
    // Subtle curtain/blind tint inside legacy windows
    if (h < 0.35 && abs(bx - 0.5) > 0.14) glass = mix(glass, vec3(0.45, 0.43, 0.38), 0.45);
    float win = 0., cover = 0., frameM = 0.;
    if (old) {
      win = box1(fl, .34, .74) * box1(bx, .30, .70);
      frameM = box1(fl, .31, .77) * box1(bx, .27, .73) * (1.0 - win);
      glass = mix(uTimber, uGlass, .45); cover = .16;
    } else if (glazed) {
      win = box1(fl, .28, .80) * box1(bx, .22, .78);
      frameM = box1(fl, .25, .83) * box1(bx, .19, .81) * (1.0 - win);
      cover = .29;
    } else {
      win = box1(fl, .34, .80) * box1(bx, .08, .92);
      frameM = box1(fl, .31, .83) * box1(bx, .05, .95) * (1.0 - win);
      cover = .41;
      if (h > .8) glass = mix(wall * .78, glass, box1(fl, .34, .62));
    }
    vec3 frameC = old ? uTimber : vec3(0.28, 0.31, 0.34);
    vec3 c = mix(wall, frameC, frameM);
    c = mix(c, glass, win);
    bool cuSuppressLegacySigns = uCityUpgradeEnabled > 0.5 && uFacadeReady;
    float bayHash = facadeHash(vec3(bi, 7., vCell.x * 7. + vCell.y * 131.));
    if (!cuSuppressLegacySigns && !glazed && !school && rawKind < 3.5 && bayHash > .83 && f > 1.15 && f < 3.9) {
      float blade = box1(bx, .43, .57) * step(.14, fract(f * 2.));
      int bladeIdx = int(min(5., floor(fract(bayHash * 13.7) * 6.)));
      c = mix(c, mix(uSigns[bladeIdx], vec3(1.), .12), blade);
      neonGlow += uNeon[bladeIdx] * blade * 1.5 + uNeon[bladeIdx] * .05;
    }
    c = mix(c, wall * uLine, 1. - step(.045, fl));
    vec3 avg = mix(wall, glass, cover) * mix(1., uLine, .045);
    if (f < 0.) { c = wall * .74; avg = c; }
    else if (rawKind >= 4.5 && rawKind < 7.5) {
      float band = rawKind < 5.5 ? box1(fl, .32, .77) : box1(fl, .68, .87);
      win = band * step(.04, fract(vFacade / (rawKind < 5.5 ? 12. : 20.)));
      c = mix(wall, glass, win); cover = rawKind < 5.5 ? .42 : .17; avg = mix(wall, glass, cover);
    } else if (rawKind > 3.5 && rawKind < 15.5) {
      float strip = box1(fract(vFacade / 34.), .055, .14);
      win = max(strip, box1(fl, .31, .85) * box1(bx, .15, .85));
      glass = mix(glass, vec3(.23, .51, .52), strip);
      c = mix(wall, glass, win);
      c = mix(c, wall * 1.17, max(box1(bx, .92, .99), box1(fl, .92, .98)) * (1. - strip));
      cover = .42; avg = mix(wall, glass, cover);
    } else if (school) {
      c = mix(c, uGlass, box1(fl, .12, .19));
      c = mix(c, wall, box1(fl, .2, .46) * max(step(.94, fract(u * 4.)), box1(fl, .42, .45)));
    } else if (fi < .5 && !glazed) {
      float front = box1(fl, .08, .64) * box1(bx, .06, .94);
      c = mix(uShop, mix(uGlassLit, uShop, .4), front);
      if (cuSuppressLegacySigns) {
        c = mix(c, wall * .88, box1(fl, .7, .88) * box1(bx, .03, .97));
        avg = mix(uShop, wall * .9, .25); win = front;
        neonGlow += uShopGlow * front * .55;
      } else {
        int signIdx = int(min(5., floor(fract(h * 7.31) * 6.)));
        vec3 sign = uSigns[signIdx];
        float band = box1(fl, .7, .88) * box1(bx, .03, .97) * step(.3, h);
        c = mix(c, h > .3 ? mix(sign, wall, .08) : wall * .9, box1(fl, .7, .88) * box1(bx, .03, .97));
        avg = mix(uShop, sign, .25); win = front;
        float tube = band * max(box1(fl, .7, .72) + box1(fl, .86, .88), box1(bx, .03, .05) + box1(bx, .95, .97));
        neonGlow += uNeon[signIdx] * (band * 1.1 + tube * 2.2) + uShopGlow * front * .6 + uNeon[signIdx] * .12;
      }
    }
    float fw = max(fwidth(u), fwidth(f));
    neonGlow *= 1. - .8 * smoothstep(.18, .45, fw);
    diffuseColor.rgb = mix(c, avg, smoothstep(.18, .45, fw));
    winMask = mix(win, cover, smoothstep(.18, .45, fw)); winHash = h;
    // Enable normal/roughness upgrade for close legacy masonry & windows too
    if (lNear > 0.02) {
      spActive = true;
      spUvDeriv = wallMetricUv;
      spTanNorm = normalize(vec3((lNrm.rg * 2.0 - 1.0) * (0.85 * lNear * (1.0 - winMask)), 0.72));
      spRough = mix(microLayerRoughness(lMicro, lCrev), 0.14, winMask);
      spMetal = mix(0.0, 0.18, winMask);
      spExtraEmissive += uWarm * uWindowLight * step(.45, winHash) * winMask + neonGlow * uWindowLight;
    }
  }
} else if (mod(vKind, 64.0) >= 15.5) {
  #ifdef USE_FOG
  float roofNoise = spMacroNoise(vFogWorld * 1.3);
  vec3 rN = normalize(vWallWorldNormal);
  // Sloped pitched Guilin roofs (Xiaoqingwa small grey tiles & glazed green tiles): crisp corrugated tile ribs & courses
  if (rN.y > 0.22 && rN.y < 0.96) {
    float rDist = distance(vFogWorld, cameraPosition);
    float rNear = 1.0 - smoothstep(38.0, 110.0, rDist);
    vec2 eaveDir = normalize(vec2(-rN.z, rN.x) + vec2(1e-4, 0.0));
    float alongEave = dot(vFogWorld.xz, eaveDir);
    float upSlope = vFogWorld.y * 2.15;
    float rib = sin(alongEave * 25.0);
    float course = smoothstep(0.0, 0.16, fract(upSlope * 3.4));
    float tileShade = mix(1.0, 0.78 + 0.26 * (0.5 + 0.5 * rib) * (0.72 + 0.28 * course), rNear);
    float mossBit = smoothstep(0.62, 0.88, wallFbm2(vFogWorld.xz * 0.45)) * rNear;
    diffuseColor.rgb = mix(diffuseColor.rgb * tileShade, vec3(0.11, 0.14, 0.10), mossBit * 0.26);
    diffuseColor.rgb *= 1.0 + roofNoise * 0.08;
    spActive = true;
    spRough = 0.80;
    spMetal = 0.03;
    spExtraEmissive += diffuseColor.rgb * (0.055 * (1.0 - uWindowLight) + 0.025 * uWindowLight);
  } else {
    diffuseColor.rgb *= 1.0 + roofNoise * 0.08;
  }
  #endif
}`)

    // Write physical roughness & metalness AFTER tiles.ts's roughnessmap_fragment clamp(0.32..1.0)
    // so glass stays truly glossy (0.08..0.15) and aluminum/stainless/shutters gleam realistically!
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
if (spActive) {
  if (spRough >= 0.0) roughnessFactor = clamp(spRough, 0.08, 0.96);
  metalnessFactor = clamp(spMetal, 0.0, 0.85);
}`)

    .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
if (spActive) {
  #ifdef USE_FOG
  float nFade = 1.0 - smoothstep(55.0, 145.0, distance(vFogWorld, cameraPosition));
  if (nFade > 0.01) {
    vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
    vec2 duvx = dFdx(spUvDeriv), duvy = dFdy(spUvDeriv);
    float det = duvx.x * duvy.y - duvx.y * duvy.x;
    if (abs(det) > 1e-7) {
      vec3 T = normalize((dpx * duvy.y - dpy * duvx.y) / det);
      vec3 B = normalize((-dpx * duvy.x + dpy * duvx.x) / det);
      vec3 tn = normalize(vec3(spTanNorm.xy * (0.86 * nFade), max(0.28, spTanNorm.z)));
      vec3 perturbed = normalize(T * tn.x + B * tn.y + normal * tn.z);
      if (dot(perturbed, normal) > 0.18) normal = perturbed;
    }
  }
  #endif
}`)

    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (spActive) {
  totalEmissiveRadiance += spExtraEmissive;
} else {
  totalEmissiveRadiance += uWarm * uWindowLight * step(.45, winHash) * winMask + neonGlow * uWindowLight;
}`)
}
buildingMaterial.customProgramCacheKey = () => 'guilinol-facade-city-upgrade-5'
tileMaterial(buildingMaterial, true)

// Vertex colours for GL04 building meshes: roofs by kind, parapets and roof boxes keep the wall colour.
const walls = b.walls.map(hex), roofs = b.roofs.map(hex)
export function buildingColor(kind: number, roof: boolean, normalY: number, out: number[], index: number) {
  const set = roof && normalY > .5 ? roofs : walls
  ;(set[kind & 63] ?? set[0]).toArray(out, index)
}
