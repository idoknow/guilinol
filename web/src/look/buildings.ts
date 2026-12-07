import * as THREE from 'three'
import { look } from './config'
import { tileMaterial } from './tiles'
import { shareAtmosphere } from './atmosphere'
import { cityUpgradeUniforms } from '../city-upgrade/state'
import { materialOverhaulUniforms } from './material-overhaul'

// M2.5 facades + Guilin City-Upgrade 12-Layer WebGL2 PBR Array (vKind >= 16)
// + IDOK-1041 8-Layer High-Density World-Space Wall Micro-PBR (青砖/红砖/水刷石/条砖/马赛克/水泥抹灰/涂料/干挂石材),
//   Non-Uniform Humid Guilin Weathering (墙脚水渍青苔/窗台雨痕/空调滴水锈痕/背阴霉斑),
//   Per-Unit Window Individualization (铝/塑钢/木窗框、窗帘、百叶、纱窗、物理天空菲涅尔反射),
//   & Per-Bay Ground Shopfront Variety (卷闸门/玻璃橱窗差异化).
// + IDOK-1156 Module D: Analytical 3D Glass Interior Mapping + Energy-Conserving Schlick Fresnel IBL
//   (interior*(1-F) + iblSpec*F, F0=0.04) + Hard-Edge Corner Micro-Bevel & Ground Contact AO (0 extra DC).

const b = look.buildings
export const windowLight = { value: 0 }
export const buildingMaterial = new THREE.MeshStandardMaterial({
  vertexColors: true, roughness: look.roughness, metalness: look.metalness, side: THREE.DoubleSide,
  envMapIntensity: 0.88,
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
    uMaterialOverhaul: materialOverhaulUniforms.uMaterialOverhaul,
    uTwilight: materialOverhaulUniforms.uTwilight,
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
uniform float uMaterialOverhaul;
uniform float uTwilight;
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
    if (bVar < 0.5)      { microLayer = 6.0; scaleM = 1.65; tintMod = vec3(1.01, 0.99, 0.95); weatherAmp = 0.84; }
    else if (bVar < 1.5) { microLayer = 3.0; scaleM = 1.25; tintMod = vec3(0.97, 0.98, 1.00); weatherAmp = 0.88; }
    else if (bVar < 2.5) { microLayer = 6.0; scaleM = 1.55; tintMod = vec3(0.94, 0.95, 0.92); weatherAmp = 0.82; }
    else                 { microLayer = 7.0; scaleM = 2.30; tintMod = vec3(0.99, 0.96, 0.90); weatherAmp = 0.78; }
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

// Analytical 3D box-ray Interior Mapping (0 extra textures, 0 extra DC).
// Casts camera ray into a per-window 3D room [0,1]x[0,1]x[0,roomDepth] and shades bright recessed ceiling light panels,
// back wall architecture/shelves/furniture silhouettes, shadowed side walls, and timber/tile floors with strong 3D parallax.
void evalInteriorRoom(
  vec2 winUv, vec3 rayW, vec3 wallN, vec3 wallT,
  float h1, float h2, bool isShop, bool isModern, vec3 lampTint, float litAmt,
  out vec3 roomDayCol, out vec3 roomEmitCol
) {
  // Compact architectural room aspect (0.50..0.82) ensures ceiling, floor & side walls stay clearly visible at 15-45 deg street angles!
  float roomDepth = isShop ? (0.58 + 0.28 * h2) : (0.48 + 0.34 * h2);
  float rx = dot(rayW, wallT);
  float ry = rayW.y;
  float rz = max(abs(dot(rayW, wallN)), 0.12);
  vec2 p0 = clamp(winUv, vec2(0.01), vec2(0.99));
  float tx = (rx >= 0.0 ? (1.0 - p0.x) : p0.x) / max(abs(rx), 1e-4);
  float ty = (ry >= 0.0 ? (1.0 - p0.y) : p0.y) / max(abs(ry), 1e-4);
  float tz = roomDepth / rz;
  float tMin = min(tz, min(tx, ty));
  vec3 hit = vec3(clamp(p0.x + rx * tMin, 0.0, 1.0), clamp(p0.y + ry * tMin, 0.0, 1.0), clamp(rz * tMin, 0.0, roomDepth));

  float edgeX = min(hit.x, 1.0 - hit.x);
  float edgeY = min(hit.y, 1.0 - hit.y);
  float cornerAo = mix(0.42, 1.0, smoothstep(0.0, 0.16, edgeX) * smoothstep(0.0, 0.14, edgeY));
  float depthAtten = exp(-hit.z * 0.72);
  float revealAo = mix(0.55, 1.0, smoothstep(0.0, 0.14, hit.z));
  // Subtle recessed window-frame perimeter shadow right behind the glass pane
  float paneRim = mix(0.62, 1.0, smoothstep(0.0, 0.09, min(min(p0.x, 1.0 - p0.x), min(p0.y, 1.0 - p0.y))));

  vec3 wallPal = isShop
    ? mix(vec3(0.48, 0.40, 0.30), vec3(0.38, 0.42, 0.45), step(0.60, h1))
    : (isModern
      ? mix(vec3(0.36, 0.41, 0.46), vec3(0.46, 0.43, 0.37), h2)
      : mix(vec3(0.46, 0.41, 0.34), vec3(0.34, 0.38, 0.35), h2));

  vec3 surfCol = wallPal;
  float fixtureGlow = 0.0;
  float wallWash = 0.0;

  if (tz <= tx && tz <= ty) {
    // Back wall: crisp downward ceiling-light cone + unmistakable furniture / shelving / partition silhouettes
    float vGrad = mix(0.36, 1.24, smoothstep(0.06, 0.94, hit.y));
    float coneX = 1.0 - 0.35 * pow((hit.x - 0.5) * 2.0, 2.0);
    float sil = 1.0;
    if (isShop) {
      float shelf = 1.0 - 0.48 * (1.0 - smoothstep(0.0, 0.055, abs(fract(hit.y * 3.5) - 0.5)));
      float counter = mix(0.28, 1.0, smoothstep(0.28, 0.34, hit.y));
      sil = shelf * counter;
      wallWash = smoothstep(0.22, 0.96, hit.y) * coneX * 1.15;
    } else if (isModern) {
      float mullion = 1.0 - 0.34 * (1.0 - smoothstep(0.0, 0.05, abs(fract(hit.x * 2.0) - 0.5)));
      float desk = mix(0.32, 1.0, smoothstep(0.24, 0.30, hit.y));
      sil = mullion * desk;
      wallWash = smoothstep(0.22, 0.96, hit.y) * coneX * 1.05;
    } else {
      float frame = step(0.28, hit.x) * step(hit.x, 0.72) * step(0.48, hit.y) * step(hit.y, 0.80) * step(0.35, h1);
      float furn = mix(0.30, 1.0, smoothstep(0.22, 0.29, hit.y));
      sil = furn * mix(1.0, 0.52, frame);
      wallWash = smoothstep(0.24, 0.96, hit.y) * coneX * 0.95;
    }
    surfCol = wallPal * vGrad * coneX * sil;
  } else if (ty <= tx) {
    if (ry > 0.0) {
      // Bright recessed ceiling + glowing LED office strip or warm pendant lamp
      surfCol = vec3(0.62, 0.60, 0.56);
      float cz = hit.z / max(roomDepth, 0.2);
      if (isModern || isShop) {
        float panel = (1.0 - smoothstep(0.20, 0.28, abs(hit.x - 0.5))) * (1.0 - smoothstep(0.16, 0.24, abs(cz - 0.45)));
        fixtureGlow = panel * 2.15;
      } else {
        float r2 = length(vec2((hit.x - 0.5) * 1.15, cz - 0.46));
        fixtureGlow = (1.0 - smoothstep(0.14, 0.28, r2)) * 1.85;
      }
      wallWash = 0.85;
    } else {
      // Darker hardwood floor / honed tile (clear contrast vs ceiling & backwall!)
      float plank = 0.88 + 0.12 * sin(hit.z * 26.0 + h1 * 12.0);
      surfCol = (isModern || isShop) ? vec3(0.24, 0.25, 0.26) : vec3(0.22, 0.16, 0.11) * plank;
      wallWash = 0.34;
    }
  } else {
    // Shaded side walls (accentuates 3D box recess depth unmistakably!)
    surfCol = wallPal * 0.58 * revealAo;
    wallWash = smoothstep(0.18, 0.94, hit.y) * 0.55;
  }

  float dayIndoor = isShop ? 0.62 : (isModern ? 0.44 : 0.34);
  roomDayCol = surfCol * cornerAo * depthAtten * paneRim * dayIndoor;
  if (fixtureGlow > 0.01 && (isShop || (isModern && h1 > 0.30))) {
    roomDayCol += lampTint * fixtureGlow * 0.45;
  }

  roomEmitCol = lampTint * litAmt * paneRim * (fixtureGlow * 1.75 + surfCol * wallWash * cornerAo * depthAtten * 2.25);
}

float winMask; float winHash; vec3 neonGlow;
bool spActive; float spRough; float spMetal; vec3 spTanNorm; vec2 spUvDeriv; float spGlass; vec3 spExtraEmissive;`)

    .replace('#include <color_fragment>', `#include <color_fragment>
winMask = 0.; winHash = 0.; neonGlow = vec3(0.);
spActive = false; spRough = -1.; spMetal = 0.0; spTanNorm = vec3(0., 0., 1.); spUvDeriv = vec2(0.); spGlass = 0.; spExtraEmissive = vec3(0.);

// Continuous world-wall metric UV & edge derivatives computed in uniform control flow (zero seam spikes!)
vec2 wallMetricUv = vec2(vFacade, vFloor * 3.1);
vec2 wallMetricDx = dFdx(wallMetricUv);
vec2 wallMetricDy = dFdy(wallMetricUv);
float wallBevelEdge = smoothstep(0.10, 0.38, length(fwidth(vWallWorldNormal)));
vec3 wallNUnit = normalize(vec3(vWallWorldNormal.x, 0.0, vWallWorldNormal.z) + vec3(1e-5, 0.0, 0.0));
vec3 wallTUnit = normalize(vec3(-wallNUnit.z, 0.0, wallNUnit.x));
#ifdef USE_FOG
{
  float uSign = dot(dFdx(vFogWorld), wallTUnit) * wallMetricDx.x + dot(dFdy(vFogWorld), wallTUnit) * wallMetricDy.x;
  if (uSign < 0.0) wallTUnit = -wallTUnit;
}
#endif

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
    float roomFade = 1.0 - smoothstep(95.0, 185.0, camDist);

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
    // (small alley shops layer==11 mix ~40% crisp galvanized/painted rolling shutters — full & half-raised — with glazed doors!)
    float shutterCover = 0.0;
    float shutterProb = (layer > 10.5 && layer < 11.5) ? 0.40 : 0.24;
    if (isGroundShop && layer != 9.0 && shopBayHash < shutterProb && baseUv.y > 0.22 && baseUv.y < 0.96) {
      float subU = fract(vFacade / (bayW * 0.5));
      // Half of alley shutters are pulled half-down (baseUv.y < 0.56), half fully closed to street!
      float halfOpen = step(shutterProb * 0.52, shopBayHash);
      float yMaxShutter = mix(0.96, 0.56, halfOpen);
      if (subU > 0.08 && subU < 0.92 && baseUv.y < yMaxShutter) {
        shutterCover = 1.0;
        float slatPhase = (baseUv.y - 0.22) * 165.0;
        float rib = sin(slatPhase);
        // Bright galvanized silver-grey, weathered cream-grey, & muted slate-blue (low metalness avoids dark shade crush!)
        vec3 shutterTone = shopBayHash < 0.14 ? vec3(0.56, 0.59, 0.62) : (shopBayHash < 0.28 ? vec3(0.60, 0.58, 0.53) : vec3(0.38, 0.46, 0.55));
        float grDust = mix(0.76, 1.0, 1.0 - smoothstep(0.62, 0.96, baseUv.y));
        // Top roller shutter hood box band + bottom steel lock rail for crisp street-level readability
        bool isHood = baseUv.y < 0.28;
        bool isBottomRail = baseUv.y > (yMaxShutter - 0.045);
        col = isHood
          ? vec3(0.62, 0.64, 0.66) * (0.92 + 0.08 * (1.0 - smoothstep(0.22, 0.28, baseUv.y)))
          : (isBottomRail ? shutterTone * 0.62 : shutterTone * (0.76 + 0.26 * rib) * grDust);
        spTanNorm = isHood ? vec3(0.0, 0.12, 0.99) : normalize(vec3(0.0, cos(slatPhase) * 0.65, 0.76));
        spGlass = 0.0;
        spRough = 0.36;
        spMetal = 0.26;
        wallTintMask = 0.0;
      }
    }

    // === 4-Layer Non-Uniform Humid Guilin Weathering & Stains (NOT uniform noise!) ===
    #ifdef USE_FOG
    if (wallTintMask > 0.05 && weatherAmp > 0.05) {
      float wGain = weatherAmp * wallTintMask;
      // 1) Ground capillary rising damp & Guilin moss band along street foot (vFloor < 0.85)
      float dampWave = wallFbm2(vec2(vFacade * 0.24, vCell.x * 0.37 + vCell.y * 0.51));
      float dampTop = (isGroundShop ? 0.28 : 0.42) + 0.46 * dampWave;
      float dampMask = (1.0 - smoothstep(0.0, dampTop, max(0.0, vFloor))) * smoothstep(-0.15, 0.02, vFloor);
      float mossPatch = smoothstep(0.32, 0.70, wallFbm2(vec2(vFacade * 0.65 + 4.1, max(0.0, vFloor) * 3.2)));
      float dampCrev = dampMask * (0.68 + 0.32 * crevice);
      vec3 dampCol = mix(vec3(0.075, 0.075, 0.068), vec3(0.075, 0.185, 0.060), mossPatch * 0.88);
      col = mix(col, col * 0.24 + dampCol * 0.46, clamp(dampCrev * 0.90 * wGain, 0.0, 0.88));
      spRough = mix(spRough, 0.96, dampCrev * 0.60 * wGain);

      // 2) Vertical rain runoff streaks below window sills & storey bands (non-uniform narrow drips)
      float sillBand = (1.0 - smoothstep(0.28, 0.42, floorFrac)) * smoothstep(0.0, 0.10, floorFrac);
      float topBand = smoothstep(0.84, 0.99, floorFrac);
      float streakFreq = vNoise2(vec2(vFacade * 3.4, fi * 1.7 + bldgVar * 5.0)) * 0.6
                       + vNoise2(vec2(vFacade * 9.8, fi * 0.7)) * 0.4;
      float dripMask = smoothstep(0.44, 0.78, streakFreq) * max(sillBand * 1.0, topBand * 0.72);
      float dripLen = exp(-max(0.0, 0.36 - floorFrac) * (3.2 + (1.0 - streakFreq) * 4.2));
      float runoff = dripMask * max(dripLen, topBand * 0.62) * (0.70 + 0.30 * crevice);
      col = mix(col, col * vec3(0.35, 0.34, 0.31), clamp(runoff * 0.72 * wGain, 0.0, 0.62));

      // 3) AC condensate rust/soot vertical drip lines beside residential window piers
      if (!isGroundShop && upperLayer < 3.5) {
        float subU = fract(vFacade / bayW);
        float acMid = (subU - 0.485) / 0.052;
        float acEdge = (min(subU, 1.0 - subU) - 0.050) / 0.044;
        float dMid = exp(-(acMid * acMid));
        float dEdge = exp(-(acEdge * acEdge));
        float acLine = max(dMid * step(0.24, unitHash2), dEdge * step(0.32, unitHash)) * (1.0 - smoothstep(0.16, 0.68, floorFrac));
        float acWob = 0.52 + 0.48 * vNoise2(vec2(vFacade * 10.5, vFloor * 4.2));
        float acStain = acLine * acWob * (0.48 + 0.52 * floorFrac);
        vec3 rustTone = mix(vec3(0.11, 0.075, 0.055), vec3(0.30, 0.125, 0.050), smoothstep(0.26, 0.78, acWob));
        col = mix(col, rustTone, clamp(acStain * 0.94 * wGain, 0.0, 0.78));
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

    // Visible Guilin humid splash & olive-moss capillary band at bottom 0.95m of ground shopfront piers & plinths
    if (isGroundShop && vFloor >= 0.0 && vFloor < 0.34) {
      float footSplash = (1.0 - smoothstep(0.0, 0.34, vFloor)) * (1.0 - spGlass);
      float footMoss = smoothstep(0.34, 0.72, wallFbm2(vec2(vFacade * 0.75 + 2.3, vFloor * 5.2)));
      col = mix(col, mix(col * 0.38, vec3(0.085, 0.175, 0.065), footMoss * 0.72), footSplash * 0.72);
    }

    float groundAo = uMaterialOverhaul > 0.5
      ? mix(0.60, 1.0, smoothstep(0.0, 0.28, vFloor)) * mix(0.88, 1.0, smoothstep(0.22, 0.50, vFloor))
      : mix(0.80, 1.0, smoothstep(0.0, 0.35, vFloor));
    col *= groundAo;
    if (vFloor < 0.0) { col = diffuseColor.rgb * 0.62; spGlass = 0.0; spRough = 0.92; spMetal = 0.0; }

    // Subtle sunlit micro-bevel catchlight along architectural wall corners & reveals (0 extra DC)
    float wallSunPre = clamp(dot(normalize(vWallWorldNormal), normalize(uSun)), 0.0, 1.0);
    if (uMaterialOverhaul > 0.5 && wallBevelEdge > 0.01 && spGlass < 0.5) {
      float bv = wallBevelEdge * nearFade;
      col *= 1.0 + bv * (0.04 + 0.06 * wallSunPre);
      spRough = mix(spRough, max(0.34, spRough * 0.84), bv * 0.65);
    }

    // Night per-window randomized warm amber / warm ivory / cool TV-office interior glow parameters
    float shopOpen = step(0.24, shopBayHash) * (1.0 - shutterCover);
    float litProb = isGroundShop ? 1.0 : ((upperLayer > 4.5 && upperLayer < 5.5) ? (0.48 + 0.22 * bldgHash) : (0.30 + 0.28 * bldgHash));
    float isLit = isGroundShop ? mix(0.03, 1.0, shopOpen) : step(1.0 - litProb, unitHash);
    float shopTone = fract(shopBayHash * 29.7 + bldgHash * 7.3);
    vec3 shopWarmAmber = vec3(1.0, 0.58, 0.20);
    vec3 shopWarmIvory = vec3(0.98, 0.82, 0.52);
    vec3 shopCoolStore = vec3(0.58, 0.82, 0.96);
    vec3 shopTint = shopTone < 0.44 ? shopWarmAmber : (shopTone < 0.76 ? shopWarmIvory : shopCoolStore);
    float coolCutoff = (upperLayer > 4.5 && upperLayer < 5.5) ? 0.88 : 0.68;
    vec3 roomTint = isGroundShop
      ? shopTint
      : mix(vec3(1.0, 0.72, 0.34), vec3(0.64, 0.85, 1.0), step(coolCutoff, fract(unitHash * 17.3)));
    float duskRoomLit = max(uWindowLight, uTwilight * 0.75);

    // === Per-Window 3D Interior Mapping + Curtains / Blinds / Screens + Physical Schlick Fresnel IBL ===
    float curtainTransmit = 1.0;
    float room3dUsed = 0.0;
    if (spGlass > 0.22) {
      vec2 winUv = isGroundShop
        ? vec2(fract(vFacade / (bayW * 0.5)), clamp((floorFrac - 0.05) / 0.72, 0.0, 1.0))
        : vec2(fract(vFacade / (bayW * 0.5)), clamp((floorFrac - 0.28) / 0.56, 0.0, 1.0));
      float ndv = 0.55;
      vec3 rayW = vec3(0.0, 0.0, -1.0);
      #ifdef USE_FOG
      vec3 Vw = normalize(cameraPosition - vFogWorld);
      rayW = -Vw;
      ndv = clamp(abs(dot(normalize(vWallWorldNormal), Vw)), 0.0, 1.0);
      #endif
      float schlickF = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);

      vec3 room3dDay = col * 0.62;
      vec3 room3dEmit = vec3(0.0);
      if (uMaterialOverhaul > 0.5 && roomFade > 0.01) {
        bool isModernRoom = (upperLayer > 3.5 && upperLayer < 4.5) || (upperLayer > 2.5 && upperLayer < 3.5);
        evalInteriorRoom(
          winUv, rayW, wallNUnit, wallTUnit,
          unitHash, unitHash2, isGroundShop, isModernRoom, roomTint, isLit * duskRoomLit,
          room3dDay, room3dEmit
        );
        room3dUsed = roomFade;
        col = mix(col, room3dDay, spGlass * room3dUsed);
      }

      if (!isGroundShop) {
        if (unitHash < 0.26) {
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
          float dropLine = 0.18 + 0.45 * unitHash2;
          float inBlind = step(dropLine, winUv.y);
          float slat = 0.62 + 0.38 * sin(winUv.y * 88.0);
          vec3 blindCol = vec3(0.48, 0.49, 0.47) * slat;
          col = mix(col, blindCol * (1.0 - uWindowLight * 0.5), inBlind * spGlass * 0.65);
          curtainTransmit = mix(1.0, 0.38 + 0.24 * slat, inBlind);
        } else if (unitHash < 0.62) {
          float screenSide = unitHash2 > 0.5 ? step(0.5, winUv.x) : step(winUv.x, 0.5);
          col = mix(col, col * 0.42 + vec3(0.02, 0.025, 0.028), screenSide * spGlass * 0.75);
          spRough = mix(spRough, 0.48, screenSide * 0.65);
        } else if (unitHash < 0.74) {
          float pleat = 0.88 + 0.12 * sin(winUv.x * 58.0);
          col = mix(col, vec3(0.54, 0.53, 0.50) * pleat * (1.0 - uWindowLight * 0.45), spGlass * 0.56);
          curtainTransmit = 0.62;
        }
      }

      if (uMaterialOverhaul > 0.5) {
        // Energy-conserving Fresnel contract: interior * (1 - F) while live PMREM IBL supplies outer mirror reflection * F
        col *= mix(1.0, (1.0 - schlickF), spGlass);
        spRough = mix(spRough, 0.055, spGlass);
        spMetal = mix(spMetal, 0.0, spGlass);
        if (room3dUsed > 0.01) {
          float seamM = isGroundShop ? smoothstep(0.015, 0.055, baseUv.y) * smoothstep(0.015, 0.055, 1.0 - baseUv.y) : 1.0;
          spExtraEmissive += room3dEmit * curtainTransmit * (1.0 - schlickF) * seamM * (1.0 - shutterCover) * spGlass * room3dUsed * 0.92;
        }
      } else {
        float fresnel = pow(1.0 - ndv, 3.2);
        float reflY = clamp(winUv.y + (1.0 - ndv) * 0.18, 0.0, 1.0);
        float cloudBand = 0.5 + 0.5 * sin(vFacade * 0.45 + reflY * 7.5);
        vec3 streetSil = vec3(0.08, 0.11, 0.13);
        vec3 horizonSky = mix(vec3(0.52, 0.68, 0.78), vec3(0.76, 0.84, 0.90), cloudBand * 0.45);
        vec3 zenithSky = vec3(0.24, 0.46, 0.68);
        vec3 skyReflDay = reflY < 0.34
          ? mix(streetSil, horizonSky, smoothstep(0.12, 0.34, reflY))
          : mix(horizonSky, zenithSky, smoothstep(0.34, 0.95, reflY));
        vec3 skyReflNight = mix(vec3(0.05, 0.06, 0.08), vec3(0.02, 0.04, 0.07), reflY);
        vec3 skyRefl = mix(skyReflDay, skyReflNight, uWindowLight);
        float reflAmt = (0.28 + 0.58 * fresnel) * (1.0 - uWindowLight * 0.65);
        col *= mix(1.0, 0.62, spGlass * (1.0 - uWindowLight * 0.5));
        col = mix(col, skyRefl, spGlass * reflAmt);
        spRough = mix(spRough, 0.06, spGlass);
        spMetal = max(spMetal, 0.24 * spGlass);
      }
    }

    // Shade-aware day sky-bounce + night streetlamp bounce floor so shaded alley walls show brick/mosaic/curtains clearly
    float wallSun = wallSunPre;
    vec3 dayBounceTint = mix(vec3(0.88, 0.94, 1.04), vec3(1.0, 0.98, 0.94), wallSun);
    float dayBounce = mix(0.095, 0.038, smoothstep(0.05, 0.60, wallSun));
    vec3 nightBounceTint = mix(vec3(1.08, 0.98, 0.88), vec3(0.88, 0.95, 1.08), smoothstep(0.4, 3.0, max(0.0, vFloor)));
    float nightBounce = mix(0.072, 0.034, smoothstep(0.2, 2.8, max(0.0, vFloor)));
    spExtraEmissive += col * ((dayBounce * dayBounceTint * (1.0 - uWindowLight)) + nightBounce * uWindowLight * nightBounceTint);

    float shopDepthMod = 1.0;
    if (isGroundShop) {
      vec2 sUv = vec2(fract(vFacade / (bayW * 0.5)), clamp((floorFrac - 0.05) / 0.70, 0.0, 1.0));
      float downlight = mix(0.36, 1.24, smoothstep(0.06, 0.88, sUv.y));
      float counterSil = 1.0 - 0.40 * smoothstep(0.28, 0.35, sUv.y) * (1.0 - smoothstep(0.39, 0.47, sUv.y));
      float sDx = (sUv.x - 0.5) * 2.0;
      float sideVig = 1.0 - 0.32 * (sDx * sDx);
      float spotRib = 0.86 + 0.14 * cos((sUv.x - 0.5) * 9.42);
      shopDepthMod = downlight * counterSil * sideVig * spotRib;
    }
    float shopPower = mix(0.42, 0.84, fract(shopBayHash * 11.3 + bldgHash * 4.7)) * shopDepthMod;
    float roomPower = isGroundShop ? shopPower : (1.18 + 0.74 * fract(unitHash * 7.1));
    float seamMask = isGroundShop ? smoothstep(0.015, 0.055, baseUv.y) * smoothstep(0.015, 0.055, 1.0 - baseUv.y) : 1.0;
    float legacyGlowScale = mix(1.0, 0.06, room3dUsed);
    spExtraEmissive += roomTint * props.g * isLit * roomPower * curtainTransmit * seamMask * (1.0 - shutterCover) * uWindowLight * legacyGlowScale;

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
    bool legacyMicroOn = uCityUpgradeEnabled > 0.5 && uWallMicroReady;
    float lNear = legacyMicroOn ? (1.0 - smoothstep(32.0, 90.0, lCamDist)) : 0.0;
    vec4 lAlb = legacyMicroOn
      ? textureGrad(uWallMicroAlb, vec3(wallMetricUv / lScale, lMicro), wallMetricDx / lScale, wallMetricDy / lScale)
      : vec4(0.5, 0.5, 0.5, 1.0);
    vec4 lNrm = legacyMicroOn
      ? textureGrad(uWallMicroNrm, vec3(wallMetricUv / lScale, lMicro), wallMetricDx / lScale, wallMetricDy / lScale)
      : vec4(0.5, 0.5, 0.6, 1.0);
    float lCrev = legacyMicroOn ? (1.0 - smoothstep(0.24, 0.56, lNrm.b)) : 0.0;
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
    // Enable normal/roughness + 3D Interior Mapping + Fresnel IBL upgrade for legacy masonry & glazed towers too
    float lRoomFade = 1.0 - smoothstep(85.0, 175.0, lCamDist);
    if (lNear > 0.02 || (uMaterialOverhaul > 0.5 && lRoomFade > 0.02 && winMask > 0.15)) {
      spActive = true;
      spUvDeriv = wallMetricUv;
      spTanNorm = normalize(vec3((lNrm.rg * 2.0 - 1.0) * (0.85 * lNear * (1.0 - winMask)), 0.72));
      if (uMaterialOverhaul > 0.5 && winMask > 0.15 && lRoomFade > 0.02) {
        vec3 rayWL = vec3(0.0, 0.0, -1.0);
        float ndvL = 0.55;
        #ifdef USE_FOG
        vec3 VwL = normalize(cameraPosition - vFogWorld);
        rayWL = -VwL;
        ndvL = clamp(abs(dot(normalize(vWallWorldNormal), VwL)), 0.0, 1.0);
        #endif
        float fL = 0.04 + 0.96 * pow(1.0 - ndvL, 5.0);
        vec3 legDay = diffuseColor.rgb;
        vec3 legEmit = vec3(0.0);
        float legLit = step(0.42, winHash) * max(uWindowLight, uTwilight * 0.75);
        vec3 legTint = mix(uWarm, vec3(0.66, 0.86, 1.0), step(0.68, fract(winHash * 13.7)));
        evalInteriorRoom(
          vec2(bx, clamp((fl - 0.28) / 0.54, 0.0, 1.0)),
          rayWL, wallNUnit, wallTUnit,
          winHash, fract(winHash * 7.31), fi < 0.5 && !glazed, glazed || rawKind > 3.5,
          legTint, legLit, legDay, legEmit
        );
        diffuseColor.rgb = mix(diffuseColor.rgb, legDay * (1.0 - fL), winMask * lRoomFade);
        spRough = mix(microLayerRoughness(lMicro, lCrev), 0.055, winMask);
        spMetal = 0.0;
        spExtraEmissive += legEmit * (1.0 - fL) * winMask * lRoomFade * 0.95 + neonGlow * uWindowLight;
      } else {
        spRough = mix(microLayerRoughness(lMicro, lCrev), 0.14, winMask);
        spMetal = mix(0.0, 0.18, winMask);
        spExtraEmissive += uWarm * uWindowLight * step(.45, winHash) * winMask + neonGlow * uWindowLight;
      }
    }
  }
} else if (mod(vKind, 64.0) >= 15.5) {
  #ifdef USE_FOG
  float roofNoise = spMacroNoise(vFogWorld * 1.3);
  vec3 rN = normalize(vWallWorldNormal);
  if (rN.y < 0.0) rN = -rN;
  // Sloped pitched Guilin roofs (Xiaoqingwa small grey tiles & glazed green tiles): perturbed tile-rib normals + weathered clay tone
  if (rN.y > 0.22 && rN.y < 0.96) {
    float rDist = distance(vFogWorld, cameraPosition);
    float rNear = 1.0 - smoothstep(45.0, 140.0, rDist);
    vec2 eaveDir = normalize(vec2(-rN.z, rN.x) + vec2(1e-4, 0.0));
    float alongEave = dot(vFogWorld.xz, eaveDir);
    float upSlope = vFogWorld.y * 2.15;
    float ribPhase = alongEave * 23.5;
    float rib = sin(ribPhase);
    float ridgeCrest = pow(max(0.0, 0.5 + 0.5 * rib), 1.4);
    float courseFrac = fract(upSlope * 3.2);
    float courseShadow = smoothstep(0.0, 0.22, courseFrac);
    float tileShade = mix(1.0, 0.52 + 0.68 * ridgeCrest * (0.64 + 0.36 * courseShadow), rNear);
    float mossBit = smoothstep(0.56, 0.86, wallFbm2(vFogWorld.xz * 0.52)) * rNear;
    // Authentic Guilin Xiaoqingwa weathered grey-terracotta clay base with bright rib crests & dark valleys
    vec3 baseRoof = max(diffuseColor.rgb * 2.15, vec3(0.11, 0.12, 0.135));
    diffuseColor.rgb = mix(baseRoof * tileShade, vec3(0.14, 0.19, 0.11), mossBit * 0.30);
    diffuseColor.rgb *= 1.0 + roofNoise * 0.09;
    spActive = true;
    spUvDeriv = vec2(alongEave, upSlope);
    spTanNorm = normalize(vec3(cos(ribPhase) * 0.88 * rNear, (courseFrac - 0.5) * 0.52 * rNear, 0.48));
    spRough = mix(0.68, 0.92, mossBit);
    spMetal = 0.05;
    float roofGlint = (0.09 + 0.14 * ridgeCrest * courseShadow) * (1.0 - uWindowLight);
    spExtraEmissive += diffuseColor.rgb * (roofGlint + 0.032 * uWindowLight);
  } else {
    diffuseColor.rgb *= 1.0 + roofNoise * 0.08;
  }
  #endif
}`)

    // Write physical roughness & metalness AFTER tiles.ts's roughnessmap_fragment clamp(0.32..1.0)
    // so glass stays truly glossy (0.08..0.15) and aluminum/stainless/shutters gleam realistically!
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
if (spActive) {
  if (spRough >= 0.0) roughnessFactor = clamp(spRough, 0.05, 0.96);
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
buildingMaterial.customProgramCacheKey = () => 'guilinol-facade-city-upgrade-6'
tileMaterial(buildingMaterial, true)

// Vertex colours for GL04 building meshes: roofs by kind, parapets and roof boxes keep the wall colour.
const walls = b.walls.map(hex), roofs = b.roofs.map(hex)
export function buildingColor(kind: number, roof: boolean, normalY: number, out: number[], index: number) {
  const set = roof && normalY > .5 ? roofs : walls
  ;(set[kind & 63] ?? set[0]).toArray(out, index)
}
