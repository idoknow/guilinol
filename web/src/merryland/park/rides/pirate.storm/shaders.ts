/**
 * 惊涛骇浪 (pirate.storm) 自定义材质与粒子系统。
 * 古典海洋厚涂大片感：白天碧海翡翠 + 碎浪象牙白 + 铸铜鎏金；夜晚深海墨青磷光 + 暖琥珀灯火 + 青白金光暴风电弧。
 * 3 档消费阶级由 uTier (0 免费 / 1 金翼 / 2 海神) 与 uHeroArm 实时驱动。
 * 全部工厂 Node 单测安全（零 DOM / WebGL 依赖），材质 dispose() 彻底释放。
 */
import * as THREE from 'three'
import {glowScale} from '../../../kit.ts'

// ── 共享 GLSL ────────────────────────────────────────────────────────────

const NOISE_GLSL = /* glsl */ `
float stormHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float stormNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = stormHash21(i);
  float b = stormHash21(i + vec2(1.0, 0.0));
  float c = stormHash21(i + vec2(0.0, 1.0));
  float d = stormHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`

// 调色板（精确线性 RGB，配合 #include <colorspace_fragment> 避免发灰发白）：
// 翡翠蓝 #0e5f7c / 孔雀青 #1ea8a8 / 象牙白 #f3efe3 / 鎏金 #d9a53f / 深红木 #4e2a1b / 深海墨青 #082438 / 暖琥珀 #ffb84d / 电弧青白 #dff6ff / 金雷 #ffe49a
const PAL_GLSL = /* glsl */ `
const vec3 PAL_EMERALD = vec3(0.0044, 0.1144, 0.2016);
const vec3 PAL_PEACOCK = vec3(0.0130, 0.3916, 0.3916);
const vec3 PAL_IVORY = vec3(0.8963, 0.8632, 0.7682);
const vec3 PAL_GILT = vec3(0.6939, 0.3763, 0.0497);
const vec3 PAL_MAHOGANY = vec3(0.0762, 0.0232, 0.0110);
const vec3 PAL_ABYSS = vec3(0.0024, 0.0176, 0.0395);
const vec3 PAL_AMBER = vec3(1.0000, 0.4793, 0.0742);
const vec3 PAL_ARC = vec3(0.7379, 0.9216, 1.0000);
const vec3 PAL_THUNDER_GOLD = vec3(0.7800, 0.2900, 0.0030);
`

const LIGHT_UNIFORMS_GLSL = /* glsl */ `
uniform float uTime, uNight, uStorm, uTier, uLightning;
uniform vec3 uSunDir;
`

/** 卡通厚涂 3 阶硬软结合漫反射 + 昼夜光色。 */
const TOON_GLSL = /* glsl */ `
vec3 stormToon(vec3 base, vec3 n, vec3 sunDir, float night) {
  float ndl = dot(n, sunDir);
  float band = ndl > 0.55 ? 1.0 : (ndl > 0.12 ? 0.72 : 0.45);
  band = mix(band, smoothstep(-0.2, 0.9, ndl), 0.35);
  vec3 lightCol = mix(vec3(1.0, 0.95, 0.86), vec3(0.38, 0.52, 0.68), night);
  return base * lightCol * mix(0.5, 1.05, band);
}
`

function baseLightUniforms(): Record<string, THREE.IUniform> {
  return {
    uTime: {value: 0},
    uNight: {value: 0},
    uStorm: {value: 0},
    uTier: {value: 0},
    uLightning: {value: 0},
    uSunDir: {value: new THREE.Vector3(0.45, 0.78, 0.42).normalize()},
  }
}

// ── 1. DC1 静态精装雕塑合批 ──────────────────────────────────────────────

/**
 * 静态雕塑厚涂材质：aMat 0 木石厚涂 / 1 铸铜金属 / 2 暖琥珀船灯窗火 / 3 能量光纹。
 * aGlow 控制自发光强度；昼夜双态 + 闪电瞬时全场受光 + 轻量远雾。
 */
export function createSculptureMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    fog: false,
    uniforms: {
      ...baseLightUniforms(),
      uFogColor: {value: new THREE.Color(0x9fb8c4)},
      uFogRange: {value: new THREE.Vector2(60, 240)},
    },
    vertexShader: /* glsl */ `
      attribute float aGlow;
      attribute float aMat;
      varying vec3 vColor;
      varying float vGlow;
      varying float vMat;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        vColor = color;
        vGlow = aGlow;
        vMat = aMat;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${LIGHT_UNIFORMS_GLSL}
      uniform vec3 uFogColor;
      uniform vec2 uFogRange;
      varying vec3 vColor;
      varying float vGlow;
      varying float vMat;
      varying vec3 vNormal;
      varying vec3 vWorld;
      ${PAL_GLSL}
      ${NOISE_GLSL}
      ${TOON_GLSL}
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(cameraPosition - vWorld);
        vec3 col = stormToon(vColor, n, uSunDir, uNight);
        float ndl = max(dot(n, uSunDir), 0.0);
        // aMat 1: cast bronze spec + warm gilt fresnel rim
        float metal = step(0.5, vMat) * step(vMat, 1.5);
        vec3 h = normalize(uSunDir + v);
        float spec = pow(max(dot(n, h), 0.0), 42.0);
        float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        col += metal * (spec * vec3(1.0, 0.85, 0.55) * 1.3 + fres * PAL_GILT * 0.65);
        // aMat 2: amber ship lamps / window fire, weak day, breathing strong night
        float lamp = step(1.5, vMat) * step(vMat, 2.5);
        float breathe = 0.82 + 0.18 * sin(uTime * 2.2 + vWorld.x * 0.7 + vWorld.z * 0.5);
        col += lamp * PAL_AMBER * mix(0.22, 2.6, uNight) * breathe * (0.35 + vGlow);
        // aMat 3: energy veins, gilt in poseidon tier
        float energy = step(2.5, vMat);
        float flow = 0.5 + 0.5 * sin(vWorld.y * 6.0 + vWorld.x * 2.0 - uTime * (3.0 + 6.0 * uStorm));
        vec3 energyCol = mix(PAL_PEACOCK, PAL_GILT, clamp(uTier - 1.0, 0.0, 1.0));
        col += energy * energyCol * (0.35 + 0.65 * flow) * (0.5 + vGlow) * mix(0.7, 1.7, uNight);
        // poseidon tier: golden gilt armor and thunder veins on flagship sculpture
        float poseidon = step(1.5, uTier);
        float vein = smoothstep(0.64, 0.78, stormNoise(vWorld.xz * 1.7 + vWorld.y * 0.9 - uTime * 0.55));
        col += poseidon * (fres * PAL_GILT * 0.75 + vein * PAL_THUNDER_GOLD * (0.42 + 0.35 * uNight));
        // gentle lightning flash without white washout
        col += uLightning * mix(PAL_ARC, PAL_THUNDER_GOLD, poseidon * 0.65) * (0.12 + 0.24 * ndl);
        col *= 1.0 - 0.14 * uStorm * (1.0 - uNight);
        col = col / (1.0 + col * 0.45);
        // light aerial distance fog, blends into the hand-painted park map
        float dist = distance(cameraPosition, vWorld);
        float fogF = smoothstep(uFogRange.x, uFogRange.y, dist);
        vec3 fogCol = mix(uFogColor, PAL_ABYSS, uNight * 0.7);
        col = mix(col, fogCol, fogF * 0.85);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

// ── 2. DC3 动态吊臂座舱 GPU 覆壳（uParts[13]，1 DC）───────────────────────

/**
 * 13 部件刚体矩阵全部在顶点着色器完成变换，0 CPU 顶点拷贝。
 * aPart 部件索引；能量导流槽 (aMat > 2.5) 流速随 uStorm / uCombo 飙升；
 * 玩家座舱 / 吊臂在 uTier >= 1 或 uOverdrive > 0.2 时镀流动鎏金 + 炽金尾喷脉冲。
 */
export function createDynamicRigMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    fog: false,
    uniforms: {
      ...baseLightUniforms(),
      uParts: {value: Array.from({length: 13}, () => new THREE.Matrix4())},
      uHeroArm: {value: -1},
      uCombo: {value: 0},
      uOverdrive: {value: 0},
    },
    vertexShader: /* glsl */ `
      uniform mat4 uParts[13];
      attribute float aPart;
      attribute float aMat;
      varying vec3 vColor;
      varying float vMat;
      varying float vPart;
      varying vec3 vLocal;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        mat4 part = uParts[int(aPart + 0.5)];
        mat4 m = modelMatrix * part;
        vec4 wp = m * vec4(position, 1.0);
        vColor = color;
        vMat = aMat;
        vPart = aPart;
        vLocal = position;
        vWorld = wp.xyz;
        vNormal = normalize(mat3(m) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${LIGHT_UNIFORMS_GLSL}
      uniform float uHeroArm, uCombo, uOverdrive;
      varying vec3 vColor;
      varying float vMat;
      varying float vPart;
      varying vec3 vLocal;
      varying vec3 vNormal;
      varying vec3 vWorld;
      ${PAL_GLSL}
      ${NOISE_GLSL}
      ${TOON_GLSL}
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(cameraPosition - vWorld);
        vec3 col = stormToon(vColor, n, uSunDir, uNight);
        float ndl = max(dot(n, uSunDir), 0.0);
        float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        // cast bronze spec
        float metal = step(0.5, vMat) * step(vMat, 1.5);
        vec3 h = normalize(uSunDir + v);
        col += metal * pow(max(dot(n, h), 0.0), 42.0) * vec3(1.0, 0.85, 0.55) * 1.2;
        // energy channels: ripples racing along the flow lines
        float channel = step(2.5, vMat);
        float speed = 2.5 + uStorm * 9.0 + uCombo * 11.0;
        float flow = pow(0.5 + 0.5 * sin(vLocal.y * 9.0 + vLocal.x * 3.0 - uTime * speed), 3.0);
        vec3 channelCol = mix(PAL_PEACOCK, PAL_GILT, clamp(uTier - 1.0, 0.0, 1.0));
        col += channel * channelCol * flow * mix(0.8, 2.2, uNight) * (1.0 + uCombo);
        // hero cabin / arm: flowing gilt coat + tail-burn pulse
        float heroMask = (abs(vPart - (1.0 + uHeroArm)) < 0.1 || abs(vPart - (7.0 + uHeroArm)) < 0.1) ? 1.0 : 0.0;
        float hero = heroMask * ((uTier >= 1.0 || uOverdrive > 0.2) ? 1.0 : 0.0);
        float giltFlow = 0.5 + 0.5 * sin(vLocal.x * 5.0 + vLocal.y * 7.0 - uTime * (4.0 + 8.0 * uOverdrive));
        col += hero * (fres * PAL_GILT * (1.4 + 1.6 * uOverdrive) + PAL_THUNDER_GOLD * giltFlow * 0.45);
        col += hero * PAL_GILT * pow(0.5 + 0.5 * sin(uTime * 10.0), 4.0) * (0.4 + uOverdrive);
        // night gunwale lamps: 6 airships like spinning gilt pirate starships
        float lamp = step(1.5, vMat) * step(vMat, 2.5);
        float breathe = 0.8 + 0.2 * sin(uTime * 2.6 + vPart * 1.3);
        col += lamp * PAL_AMBER * mix(0.25, 3.0, uNight) * breathe;
        // poseidon tier: deep obsidian-bronze + molten gold seams without blow-out
        float poseidon = step(1.5, uTier);
        float vein = smoothstep(0.64, 0.78, stormNoise(vLocal.xy * 3.4 + vPart * 7.0 - uTime * 0.9));
        col = mix(col, col * 0.38 + PAL_GILT * (0.32 + 0.48 * ndl), poseidon * 0.56);
        col += poseidon * (fres * PAL_GILT * 0.72 + vein * PAL_THUNDER_GOLD * 0.58);
        col += uLightning * mix(PAL_ARC, PAL_THUNDER_GOLD, poseidon * 0.65) * (0.12 + 0.24 * ndl);
        col *= 1.0 - 0.12 * uStorm * (1.0 - uNight);
        col = col / (1.0 + col * 0.52);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

// ── 3A. DC2 实心水帆（漩涡海面 + 卷浪墙 + 鼓风裂帆，1 DC 不透底）──────────

/**
 * 不透明 DoubleSide：aKind 0 漩涡海面 / 1 立体卷浪墙 / 2 鼓风双主帆与战旗。
 * 100% 实心遮挡旧蓝锯齿锥与旧平板帆，绝不露底穿帮。aParam.xy 为帆面 / 浪墙参数坐标。
 */
export function createOceanSailMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    fog: false,
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
    uniforms: baseLightUniforms(),
    vertexShader: /* glsl */ `
      uniform float uTime, uStorm;
      attribute float aKind;
      attribute vec2 aParam;
      varying float vKind;
      varying vec2 vParam;
      varying vec3 vLocal;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying float vCrest;
      void main() {
        vec3 p = position;
        vec3 n = normal;
        float crest = 0.0;
        if (aKind < 0.5) {
          // multi-frequency spiral Gerstner swell + analytic normal
          float amp = 0.12 + 0.55 * uStorm;
          float r = max(length(p.xz), 0.3);
          float ang = atan(p.z, p.x);
          float ph1 = r * 2.1 - uTime * 2.4 + ang * 3.0;
          float ph2 = r * 4.7 - uTime * 3.7 - ang * 5.0 + 1.7;
          float ph3 = p.x * 1.3 + p.z * 1.1 + uTime * 1.9;
          float h = (sin(ph1) * 0.55 + sin(ph2) * 0.3 + sin(ph3) * 0.15) * amp;
          p.y += h;
          crest = h / max(amp, 0.001);
          float ir = 1.0 / r;
          float ir2 = ir * ir;
          float dhx = amp * (0.55 * cos(ph1) * (2.1 * p.x * ir - 3.0 * p.z * ir2)
                           + 0.3 * cos(ph2) * (4.7 * p.x * ir + 5.0 * p.z * ir2)
                           + 0.15 * cos(ph3) * 1.3);
          float dhz = amp * (0.55 * cos(ph1) * (2.1 * p.z * ir + 3.0 * p.x * ir2)
                           + 0.3 * cos(ph2) * (4.7 * p.z * ir - 5.0 * p.x * ir2)
                           + 0.15 * cos(ph3) * 1.1);
          n = normalize(vec3(-dhx, 1.0, -dhz));
        } else if (aKind < 1.5) {
          // outer curling wave wall: crests racing around the rim
          float ang = atan(p.z, p.x);
          float roll = sin(ang * 6.0 - uTime * (2.0 + 3.5 * uStorm));
          float curl = aParam.y * aParam.y * (0.35 + 0.5 * uStorm);
          vec2 dir = normalize(p.xz + vec2(0.0001, 0.0));
          p.xz += dir * roll * curl * 0.6;
          p.y += roll * 0.28 * aParam.y * (0.5 + uStorm);
          crest = roll * 0.5 + 0.5;
          n = normalize(n + vec3(dir.x, 0.3, dir.y) * roll * 0.4);
        } else {
          // wind-billowed torn sails: bulge + high-frequency edge flutter
          float u = aParam.x;
          float vv = aParam.y;
          float billow = sin(u * 3.14159) * sin(vv * 3.14159);
          float wind = 0.35 + 0.65 * uStorm;
          float flutter = sin(u * 22.0 + uTime * (6.0 + 10.0 * uStorm)) * sin(vv * 17.0 - uTime * 7.3);
          float edge = smoothstep(0.6, 1.0, max(abs(u - 0.5), abs(vv - 0.5)) * 2.0);
          p += n * (billow * 0.45 * wind + flutter * 0.06 * edge * (0.4 + uStorm));
          p.x += flutter * 0.03 * edge;
          crest = billow;
        }
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vKind = aKind;
        vParam = aParam;
        vLocal = position;
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * n);
        vCrest = crest;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${LIGHT_UNIFORMS_GLSL}
      varying float vKind;
      varying vec2 vParam;
      varying vec3 vLocal;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying float vCrest;
      ${PAL_GLSL}
      ${NOISE_GLSL}
      // analytic multi-octave water ripple normal perturbation (eliminates faceted crystal look)
      vec3 stormWaterNormal(vec3 baseN, vec3 wp, float t, float storm) {
        vec2 p1 = wp.xz * 1.45 + vec2(t * 0.55, -t * 0.42);
        vec2 p2 = wp.xz * 3.30 + vec2(-t * 0.92, t * 0.78) + vec2(wp.y * 1.1);
        float e = 0.08;
        float h0 = stormNoise(p1) * 0.65 + stormNoise(p2) * 0.35;
        float hx = stormNoise(p1 + vec2(e, 0.0)) * 0.65 + stormNoise(p2 + vec2(e, 0.0)) * 0.35;
        float hz = stormNoise(p1 + vec2(0.0, e)) * 0.65 + stormNoise(p2 + vec2(0.0, e)) * 0.35;
        float k = 0.52 + 0.35 * storm;
        return normalize(baseN + vec3((h0 - hx) * k / e * 0.06, 0.0, (h0 - hz) * k / e * 0.06));
      }
      // analytic sky-horizon reflection; true low-blue 24K molten gold metallic albedo
      vec3 stormSkyReflect(vec3 refl, float night, float goldMode) {
        float up = clamp(refl.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 daySky = mix(vec3(0.16, 0.40, 0.54), vec3(0.012, 0.08, 0.24), smoothstep(0.38, 0.94, up));
        vec3 nightSky = mix(vec3(0.03, 0.09, 0.18), vec3(0.005, 0.015, 0.05), smoothstep(0.42, 0.92, up));
        vec3 base = mix(daySky, nightSky, night);
        vec3 goldEnv = mix(vec3(0.38, 0.13, 0.001), vec3(0.025, 0.008, 0.0002), smoothstep(0.35, 0.90, up)) * (1.0 - 0.32 * night);
        vec3 goldHorizon = vec3(0.72, 0.27, 0.002) * pow(1.0 - abs(refl.y), 3.0) * 0.32;
        return mix(base, goldEnv + goldHorizon, goldMode);
      }
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(cameraPosition - vWorld);
        float goldMode = step(1.5, uTier);
        if (vKind < 1.5) n = stormWaterNormal(n, vWorld, uTime, uStorm);
        float ndv = max(dot(n, v), 0.0);
        float fres = 0.05 + 0.95 * pow(1.0 - ndv, 4.0);
        float ndl = max(dot(n, uSunDir), 0.0);
        vec3 refl = reflect(-v, n);
        vec3 skyRefl = stormSkyReflect(refl, uNight, goldMode);
        float sunGlint = pow(max(dot(refl, uSunDir), 0.0), 140.0);
        vec3 col;
        if (vKind < 0.5) {
          // vortex sea: deep abyss refraction + emerald SSS + glossy sky reflection + sharp sun glint
          float r = length(vLocal.xz);
          float ang = atan(vLocal.z, vLocal.x);
          float h01 = clamp(vCrest * 0.5 + 0.5, 0.0, 1.0);
          vec3 waterBody = mix(PAL_ABYSS * 1.4, PAL_EMERALD * 1.35, h01);
          float caustic = pow(0.5 + 0.5 * sin(r * 3.4 - ang * 4.0 - uTime * 2.2), 6.0)
                        * pow(0.5 + 0.5 * sin(r * 5.7 + ang * 7.0 + uTime * 3.1), 4.0);
          waterBody += caustic * PAL_PEACOCK * 0.9 * (1.0 - uNight * 0.4);
          // molten obsidian + liquid gold magma tide for 5-coin poseidon
          vec3 magmaDark = vec3(0.014, 0.011, 0.008);
          float magma = smoothstep(0.52, 0.82, stormNoise(vec2(r * 2.4 - uTime * 1.2, ang * 3.0 + uTime * 0.6)));
          vec3 goldSea = mix(magmaDark, PAL_GILT * 1.3, magma * (0.45 + 0.55 * h01)) + caustic * PAL_THUNDER_GOLD * 1.1;
          waterBody = mix(waterBody, goldSea, goldMode);
          col = mix(waterBody, skyRefl, fres * mix(0.68, 0.82, goldMode));
          col += sunGlint * mix(vec3(1.0, 0.95, 0.85), PAL_THUNDER_GOLD, goldMode) * (2.6 - 1.6 * uNight);
          float foamRatio = mix(0.14, 0.42, uStorm);
          float foamNoise = stormNoise(vWorld.xz * 2.8 + uTime * 0.9) * 0.16;
          float foam = smoothstep(1.0 - foamRatio, 1.0, h01 + foamNoise);
          col = mix(col, mix(PAL_IVORY, PAL_THUNDER_GOLD, goldMode * 0.72), foam * 0.82);
          float phos = pow(0.5 + 0.5 * sin(r * 7.5 - ang * 5.0 - uTime * 1.8), 7.0);
          col += uNight * phos * mix(vec3(0.06, 0.48, 0.56), PAL_AMBER * 0.65, goldMode) * 0.75;
        } else if (vKind < 1.5) {
          // glossy translucent curling wave wall: deep oceanic trough -> glowing emerald subsurface mid -> mirror sky reflection -> crisp foam crest
          float hh = clamp(vParam.y, 0.0, 1.0);
          vec3 trough = mix(PAL_ABYSS * 1.1, vec3(0.018, 0.012, 0.006), goldMode);
          vec3 body = mix(PAL_EMERALD * 1.45, vec3(0.24, 0.11, 0.015), goldMode);
          vec3 sssTint = mix(PAL_PEACOCK * 1.35, PAL_GILT * 1.45, goldMode);
          // translucent subsurface glow concentrated at thin upper wave lip
          float thinLip = smoothstep(0.25, 0.82, hh) * (1.0 - smoothstep(0.84, 1.0, hh));
          float backLit = 0.35 + 0.65 * pow(clamp(dot(-v, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 2.0);
          vec3 liquid = mix(trough, body, smoothstep(0.0, 0.55, hh));
          liquid += sssTint * thinLip * backLit * mix(0.85, 0.45, uNight);
          // high-contrast liquid magma veins on poseidon wave wall (not flat yellow foil)
          float flowVein = smoothstep(0.58, 0.82, stormNoise(vec2(vParam.x * 22.0 - uTime * 0.95, hh * 6.5 - uTime * 0.4)));
          float flowRip = pow(0.5 + 0.5 * sin(vParam.x * 44.0 - uTime * (2.4 + 2.6 * uStorm) + hh * 8.0), 5.0);
          liquid += mix(PAL_PEACOCK * 0.32 * flowRip, PAL_THUNDER_GOLD * (flowVein * 1.25 + flowRip * 0.45), goldMode);
          // true mirror sky reflection via Fresnel + razor-sharp metallic/water glint
          col = mix(liquid, skyRefl, fres * mix(0.65, 0.78, goldMode));
          col += sunGlint * mix(vec3(0.92, 0.98, 1.0), vec3(0.95, 0.36, 0.003), goldMode) * (2.0 - 1.3 * uNight);
          // crisp lacy seafoam restricted strictly to thin upper curling lip
          float lacy = stormNoise(vWorld.xz * 5.2 + vec2(uTime * 0.75, -uTime * 0.55));
          float foamBand = smoothstep(0.86, 0.98, hh + lacy * 0.09);
          vec3 crestCol = mix(PAL_IVORY, vec3(0.82, 0.32, 0.004), goldMode * 0.94);
          col = mix(col, crestCol, foamBand * (0.54 + 0.30 * vCrest));
          // night rim: deep translucent emerald or burnished 24K molten amber
          vec3 nightGlow = mix(vec3(0.008, 0.14, 0.22), vec3(0.28, 0.09, 0.001), goldMode);
          col += uNight * nightGlow * (0.20 + 0.60 * thinLip);
        } else {
          // aged off-white canvas + deep red pirate stripes + anchor emblem silhouette
          float weave = stormNoise(vParam * 90.0) * 0.1 + stormNoise(vParam * 7.0) * 0.12;
          col = PAL_IVORY * (0.82 + weave);
          float stripe = step(0.5, fract(vParam.y * 3.0 + 0.25));
          col = mix(col, PAL_MAHOGANY * 1.6, stripe * 0.85);
          vec2 ap = (vParam - 0.5) * 2.0;
          float ring = 1.0 - smoothstep(0.015, 0.03, abs(length(ap - vec2(0.0, 0.52)) - 0.1));
          float shaft = (1.0 - smoothstep(0.02, 0.035, abs(ap.x))) * step(-0.42, ap.y) * step(ap.y, 0.44);
          float bar = (1.0 - smoothstep(0.018, 0.032, abs(ap.y - 0.18))) * (1.0 - smoothstep(0.24, 0.28, abs(ap.x)));
          float fluke = (1.0 - smoothstep(0.02, 0.04, abs(length(ap - vec2(0.0, -0.08)) - 0.34))) * step(ap.y, -0.08);
          float anchor = clamp(ring + shaft + bar + fluke, 0.0, 1.0);
          col = mix(col, PAL_MAHOGANY * 0.9, anchor * 0.9);
          col += goldMode * anchor * PAL_THUNDER_GOLD * 0.9;
          float shade = 0.55 + 0.45 * ndl;
          col *= mix(vec3(shade), PAL_AMBER * (0.45 + 0.55 * ndl) * 1.15, uNight * 0.72);
          col += fres * mix(vec3(0.18), PAL_AMBER * 0.38, uNight);
        }
        col += uLightning * mix(PAL_ARC, PAL_THUNDER_GOLD, goldMode * 0.7) * 0.22;
        col = col / (1.0 + col * 0.44);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

// ── 3B. DC2 加色光锥闪电（1 DC，白天平时可 visible=false 省 DC）───────────

/**
 * 加色混合：aKind 3 灯塔旋转体积光锥（昼弱夜强，雷暴加速扫射）/ 4 劈桅闪电弧。
 * 闪电平时 alpha=0，uLightning > 0.02 瞬间炸亮白炽核心 + 青白 / 金色电弧。
 */
export function createBeamLightningMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    fog: false,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    uniforms: baseLightUniforms(),
    vertexShader: /* glsl */ `
      uniform float uTime, uStorm, uLightning;
      attribute float aKind;
      attribute vec2 aParam;
      varying float vKind;
      varying vec2 vParam;
      varying vec3 vWorld;
      varying vec3 vNormal;
      ${NOISE_GLSL}
      void main() {
        vec3 p = position;
        vec3 n = normal;
        if (aKind < 3.5) {
          // lighthouse cone sweeping around the main mast, faster in storm
          float rot = uTime * (0.25 + 1.3 * uStorm);
          float cs = cos(rot);
          float sn = sin(rot);
          p.xz = mat2(cs, -sn, sn, cs) * p.xz;
          n.xz = mat2(cs, -sn, sn, cs) * n.xz;
        } else if (uLightning > 0.02) {
          // lightning arc column jitter
          float jag = stormNoise(vec2(aParam.y * 14.0, floor(uTime * 30.0))) - 0.5;
          float jag2 = stormNoise(vec2(aParam.y * 23.0 + 7.0, floor(uTime * 41.0))) - 0.5;
          p.x += jag * 0.55 * uLightning;
          p.z += jag2 * 0.55 * uLightning;
        }
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vKind = aKind;
        vParam = aParam;
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * n);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${LIGHT_UNIFORMS_GLSL}
      varying float vKind;
      varying vec2 vParam;
      varying vec3 vWorld;
      varying vec3 vNormal;
      ${PAL_GLSL}
      ${NOISE_GLSL}
      void main() {
        float a = 0.0;
        vec3 col = PAL_AMBER;
        if (vKind < 3.5) {
          // true volumetric lighthouse cone: zero hard edge, smooth Fresnel & axial decay, never burns white
          vec3 vDir = normalize(cameraPosition - vWorld);
          float softEdge = pow(abs(dot(normalize(vNormal), vDir)), 2.35);
          float along = clamp(vParam.y, 0.0, 1.0);
          float fall = smoothstep(0.0, 0.14, along) * pow(1.0 - along, 1.55);
          float dust = 0.82 + 0.18 * stormNoise(vParam * 5.0 + uTime * 0.35);
          float goldMode = step(1.5, uTier);
          a = softEdge * fall * dust * mix(0.04, 0.34, uNight) * (1.0 + 0.22 * uStorm);
          col = mix(vec3(0.95, 0.54, 0.10), vec3(0.18, 0.62, 0.88), 0.35 * (1.0 - goldMode));
        } else {
          // razor-sharp branched mast-splitting lightning bolt with crisp cyan/gold rim
          if (uLightning <= 0.02) {
            gl_FragColor = vec4(0.0);
            return;
          }
          float edgeDist = abs(vParam.x - 0.5) * 2.0;
          float core = 1.0 - smoothstep(0.0, 0.45, edgeDist);
          float halo = (1.0 - smoothstep(0.22, 1.0, edgeDist)) * 0.55;
          float flicker = 0.82 + 0.18 * sin(vParam.y * 32.0 + uTime * 55.0);
          a = clamp((core * 1.15 + halo * 0.75) * flicker * uLightning, 0.0, 0.92);
          col = mix(vec3(0.32, 0.84, 1.0), vec3(1.0, 0.68, 0.12), step(1.5, uTier) * 0.72);
          col = mix(col, vec3(0.96, 0.98, 1.0), core * 0.68);
        }
        gl_FragColor = vec4(col * a, a);
        #include <colorspace_fragment>
      }`,
  })
}

/** DC2 复合奇观：实心水帆 (1 DC) + 加色光锥闪电 (1 DC)。白天平时可将 beams.visible = false 省 1 DC。 */
export function createOceanAndSkyFxMaterial(): {
  sail: THREE.ShaderMaterial
  beams: THREE.ShaderMaterial
  dispose: () => void
} {
  const sail = createOceanSailMaterial()
  const beams = createBeamLightningMaterial()
  return {
    sail,
    beams,
    dispose() {
      sail.dispose()
      beams.dispose()
    },
  }
}

// ── 4. DC4 史诗粒子奇观（1 Points，0 三角形）──────────────────────────────

export interface StormParticlesOpts {
  cx: number
  cy: number
  cz: number
  tier: 'desktop' | 'mobile'
}

export interface StormStepOpts {
  /** 转速归一化 0..1+，驱动离心飞溅强度。 */
  rpmNorm?: number
  /** 雷暴强度 0..1。 */
  storm?: number
  /** 消费阶级 0/1/2。 */
  tier?: number
  /** 闪电瞬时强度 0..1。 */
  lightning?: number
}

export type StormBurstKind = 'splash' | 'perfect' | 'gold' | 'boss'

export interface StormParticles {
  points: THREE.Points
  count: number
  step: (dt: number, t: number, night: number, opts?: StormStepOpts) => void
  triggerBurst: (wx: number, wy: number, wz: number, kind: StormBurstKind) => void
  triggerGeyser: (power: number) => void
  reset: () => void
  dispose: () => void
}

const TAU = Math.PI * 2
const GRAVITY = 9.8

/**
 * 4 生态粒子池：A 环形浪墙离心飞溅水幕 / B 低空涡流海雾与夜间磷光海萤（海神档金色星雨）/
 * C 瞬时爆发池 / D 中心喷泉水柱。step 热路径零每帧对象分配，全部预分配 Float32Array 复用。
 */
export function createStormParticles(opts: StormParticlesOpts): StormParticles {
  const {cx, cy, cz} = opts
  const desktop = opts.tier === 'desktop'
  const count = desktop ? 640 : 260
  // 池划分：A 飞溅 / B 海雾海萤 / C 爆发 / D 喷泉
  const poolA = desktop ? 240 : 100
  const poolB = desktop ? 160 : 60
  const poolC = desktop ? 160 : 60
  const endA = poolA
  const endB = poolA + poolB
  const endC = poolA + poolB + poolC

  const pos = new Float32Array(count * 3)
  const vel = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const size = new Float32Array(count)
  const shape = new Float32Array(count)
  const life = new Float32Array(count)
  const ttl = new Float32Array(count)
  const seed = new Float32Array(count)
  const seed2 = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    seed[i] = Math.random() // rng:visual
    seed2[i] = Math.random() // rng:visual
    pos[i * 3] = cx
    pos[i * 3 + 1] = cy - 50
    pos[i * 3 + 2] = cz
  }

  const geo = new THREE.BufferGeometry()
  const posAttr = new THREE.BufferAttribute(pos, 3)
  const colAttr = new THREE.BufferAttribute(col, 3)
  const sizeAttr = new THREE.BufferAttribute(size, 1)
  const shapeAttr = new THREE.BufferAttribute(shape, 1)
  const lifeAttr = new THREE.BufferAttribute(life, 1)
  geo.setAttribute('position', posAttr)
  geo.setAttribute('color', colAttr)
  geo.setAttribute('aSize', sizeAttr)
  geo.setAttribute('aShape', shapeAttr)
  geo.setAttribute('aLife', lifeAttr)

  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    fog: false,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    uniforms: {
      uTime: {value: 0},
      uScale: {value: 600},
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aShape;
      attribute float aLife;
      uniform float uScale, uTime;
      varying vec3 vColor;
      varying float vShape;
      varying float vFade;
      varying float vSeed;
      void main() {
        vColor = color;
        vShape = aShape;
        vSeed = position.x * 0.37 + position.z * 0.73;
        vFade = clamp(aLife, 0.0, 1.0);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float s = aSize * (0.4 + 0.6 * vFade);
        gl_PointSize = clamp(s * uScale / max(1.2, -mv.z), 0.0, 11.0) * step(0.001, aLife);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vColor;
      varying float vShape;
      varying float vFade;
      varying float vSeed;
      void main() {
        if (vFade <= 0.001) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float a = 0.0;
        if (vShape < 0.5) {
          // ultra-soft mist veil, never snow dots
          a = exp(-r2 * 6.0) * 0.09;
        } else if (vShape < 1.5) {
          // fine water droplet streak
          vec2 q = vec2(p.x * 3.0, p.y * 0.8 + 0.15);
          a = exp(-dot(q, q) * 6.2) * 0.42;
        } else if (vShape < 2.5) {
          // delicate diamond gilt spark
          float d = abs(p.x) + abs(p.y);
          a = (smoothstep(0.7, 0.12, d) + pow(max(0.0, 1.0 - r2), 8.0) * 0.5) * 0.44;
          a *= 0.75 + 0.25 * sin(uTime * 9.0 + vSeed * 40.0);
        } else {
          // sharp electric spark
          float ang = atan(p.y, p.x);
          float rays = 0.55 + 0.45 * sin(ang * 5.0 + vSeed * 31.0 + uTime * 22.0);
          a = pow(max(0.0, 1.0 - sqrt(r2)), 2.2) * rays * 0.65;
        }
        a *= vFade;
        gl_FragColor = vec4(vColor * a, a);
        #include <colorspace_fragment>
      }`,
  })

  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  points.renderOrder = 7
  points.onBeforeRender = (renderer, _scene, camera) => {
    const cam = camera as THREE.PerspectiveCamera
    if (cam.isPerspectiveCamera) mat.uniforms.uScale.value = glowScale(renderer, cam)
  }

  let spin = 0
  let lastTier = 0

  function spawnSplash(i: number, rpm: number, t: number): void {
    const k = Math.floor(Math.random() * 6) // rng:visual
    const ang = spin + (k * Math.PI) / 3
    const cs = Math.cos(ang)
    const sn = Math.sin(ang)
    const r = 3.85
    pos[i * 3] = cx + cs * r
    pos[i * 3 + 1] = cy + 1.65 + Math.sin(t * 2 + k) * 0.35
    pos[i * 3 + 2] = cz + sn * r
    const out = 0.45 + rpm * 1.65 + Math.random() * 0.45 // rng:visual
    vel[i * 3] = cs * out - sn * (0.55 + rpm * 1.2)
    vel[i * 3 + 1] = 1.5 + Math.random() * 1.2 // rng:visual
    vel[i * 3 + 2] = sn * out + cs * (0.55 + rpm * 1.2)
    ttl[i] = 0.55 + Math.random() * 0.38 // rng:visual
    life[i] = 1
    shape[i] = lastTier >= 2 ? 2 : 1 // rng:visual
    size[i] = 0.24 + Math.random() * 0.22 // rng:visual
    if (lastTier >= 2) {
      col[i * 3] = 0.94
      col[i * 3 + 1] = 0.62
      col[i * 3 + 2] = 0.12
    } else {
      col[i * 3] = 0.18
      col[i * 3 + 1] = 0.68
      col[i * 3 + 2] = 0.76
    }
  }

  function step(dt: number, t: number, night: number, opts: StormStepOpts = {}): void {
    if (!Number.isFinite(dt)) dt = 0
    dt = Math.min(Math.max(dt, 0), 0.1)
    if (!Number.isFinite(t)) t = 0
    const rpmRaw = opts.rpmNorm ?? 0
    const stormRaw = opts.storm ?? 0
    const tierRaw = opts.tier ?? 0
    const lightningRaw = opts.lightning ?? 0
    const rpm = Number.isFinite(rpmRaw) ? Math.min(Math.max(rpmRaw, 0), 1.5) : 0
    const storm = Number.isFinite(stormRaw) ? Math.min(Math.max(stormRaw, 0), 1) : 0
    const tier = Number.isFinite(tierRaw) ? tierRaw : 0
    const lightning = Number.isFinite(lightningRaw) ? lightningRaw : 0
    lastTier = tier
    spin += dt * (0.35 + rpm * 2.4)
    mat.uniforms.uTime.value = t
    const goldMode = tier >= 2

    for (let i = 0; i < count; i++) {
      const i3 = i * 3
      if (i < endA) {
        // A: centrifugal splash off the wave wall, scales with rpm
        if (life[i] <= 0) {
          if (Math.random() < dt * (0.4 + rpm * 9.0 + storm * 2.0)) spawnSplash(i, rpm, t) // rng:visual
          continue
        }
        life[i] -= dt / ttl[i]
        vel[i3 + 1] -= GRAVITY * dt
        pos[i3] += vel[i3] * dt
        pos[i3 + 1] += vel[i3 + 1] * dt
        pos[i3 + 2] += vel[i3 + 2] * dt
      } else if (i < endB) {
        // B: low mist / night phosphor fireflies / poseidon gold star rain (analytic spiral)
        life[i] = 1
        const s1 = seed[i]
        const s2 = seed2[i]
        const ang = s1 * TAU + t * (0.25 + 0.2 * s2)
        if (goldMode) {
          const fall = (t * (1.2 + s2) + s1 * 11.0) % 8.2
          const rad = 1.5 + s2 * 3.1
          pos[i3] = cx + Math.cos(ang) * rad
          pos[i3 + 1] = cy + 8.8 - fall
          pos[i3 + 2] = cz + Math.sin(ang) * rad
          shape[i] = 2
          size[i] = 0.24 + s2 * 0.26
          col[i3] = 0.94
          col[i3 + 1] = 0.58
          col[i3 + 2] = 0.10
        } else if (night > 0.45) {
          const rise = (t * (0.3 + 0.25 * s2) + s1 * 7.0) % 3.2
          const rad = 1.6 + s2 * 2.8
          pos[i3] = cx + Math.cos(ang) * rad
          pos[i3 + 1] = cy + 0.8 + rise
          pos[i3 + 2] = cz + Math.sin(ang) * rad
          shape[i] = 2
          size[i] = 0.20 + s2 * 0.22
          col[i3] = 0.08
          col[i3 + 1] = 0.56
          col[i3 + 2] = 0.62
        } else {
          // daytime calm: keep ambient sky completely clean without floating white dots
          life[i] = 0
          size[i] = 0
        }
      } else {
        // C burst pool / D geyser: gravity parabola
        if (life[i] <= 0) continue
        life[i] -= dt / ttl[i]
        vel[i3 + 1] -= GRAVITY * dt
        pos[i3] += vel[i3] * dt
        pos[i3 + 1] += vel[i3 + 1] * dt
        pos[i3 + 2] += vel[i3 + 2] * dt
      }
    }

    // storm climax: mast-top sparks + auto central geyser
    const hitSpark = lightning > 0.5 && Math.random() < dt * 6.0 // rng:visual
    if (hitSpark) triggerBurst(cx, cy + 7.0, cz, 'boss')
    const hitGeyser = storm > 0.85 && Math.random() < dt * 0.8 // rng:visual
    if (hitGeyser) triggerGeyser(0.7 + storm * 0.3)

    posAttr.needsUpdate = true
    colAttr.needsUpdate = true
    sizeAttr.needsUpdate = true
    shapeAttr.needsUpdate = true
    lifeAttr.needsUpdate = true
  }

  function triggerBurst(wx: number, wy: number, wz: number, kind: StormBurstKind): void {
    if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return
    let n: number
    if (kind === 'boss')
      n = 70 + Math.floor(Math.random() * 21) // rng:visual
    else if (kind === 'gold')
      n = 60 + Math.floor(Math.random() * 21) // rng:visual
    else if (kind === 'perfect')
      n = 50 + Math.floor(Math.random() * 21) // rng:visual
    else n = 40 + Math.floor(Math.random() * 21) // rng:visual
    for (let i = endB; i < endC && n > 0; i++) {
      if (life[i] > 0) continue
      n--
      const i3 = i * 3
      const th = Math.random() * TAU // rng:visual
      const ph = Math.acos(2 * Math.random() - 1) // rng:visual
      const sp = (kind === 'boss' ? 5.0 : 3.0) + Math.random() * (kind === 'boss' ? 6.0 : 4.0) // rng:visual
      const sx = Math.sin(ph) * Math.cos(th)
      const sy = Math.abs(Math.cos(ph)) * 0.9 + 0.35
      const sz = Math.sin(ph) * Math.sin(th)
      pos[i3] = wx
      pos[i3 + 1] = wy
      pos[i3 + 2] = wz
      vel[i3] = sx * sp
      vel[i3 + 1] = sy * sp
      vel[i3 + 2] = sz * sp
      ttl[i] = 0.5 + Math.random() * 0.6 // rng:visual
      life[i] = 1
      if (kind === 'splash') {
        shape[i] = Math.random() < 0.6 ? 1 : 0 // rng:visual
        size[i] = 1.0 + Math.random() * 1.2 // rng:visual
        col[i3] = 0.953
        col[i3 + 1] = 0.937
        col[i3 + 2] = 0.89
      } else if (kind === 'boss') {
        shape[i] = Math.random() < 0.7 ? 3 : 2 // rng:visual
        size[i] = 1.0 + Math.random() * 1.4 // rng:visual
        const gold = Math.random() < 0.4 // rng:visual
        col[i3] = gold ? 1.0 : 0.875
        col[i3 + 1] = gold ? 0.894 : 0.965
        col[i3 + 2] = gold ? 0.604 : 1.0
      } else {
        shape[i] = 2
        size[i] = 1.2 + Math.random() * 1.2 // rng:visual
        col[i3] = 1.0
        col[i3 + 1] = kind === 'perfect' ? 0.95 : 0.894
        col[i3 + 2] = kind === 'perfect' ? 0.75 : 0.604
      }
    }
    posAttr.needsUpdate = true
    colAttr.needsUpdate = true
    sizeAttr.needsUpdate = true
    shapeAttr.needsUpdate = true
    lifeAttr.needsUpdate = true
  }

  function triggerGeyser(power: number): void {
    const p = Number.isFinite(power) ? Math.min(Math.max(power, 0), 1) : 0.5
    // 12 m parabolic water column: v = sqrt(2 g h)
    const vUp = Math.sqrt(2 * GRAVITY * 12) * (0.55 + 0.45 * p)
    for (let i = endC; i < count; i++) {
      const i3 = i * 3
      const th = Math.random() * TAU // rng:visual
      const rad = Math.random() * 0.5 // rng:visual
      pos[i3] = cx + Math.cos(th) * rad
      pos[i3 + 1] = cy + 0.5
      pos[i3 + 2] = cz + Math.sin(th) * rad
      const up = vUp * (0.85 + Math.random() * 0.3) // rng:visual
      vel[i3] = Math.cos(th) * (0.4 + Math.random() * 1.2) // rng:visual
      vel[i3 + 1] = up
      vel[i3 + 2] = Math.sin(th) * (0.4 + Math.random() * 1.2) // rng:visual
      ttl[i] = (2 * up) / GRAVITY + 0.3
      life[i] = 1
      const gold = lastTier >= 2 && Math.random() < 0.72 // rng:visual
      shape[i] = gold ? 2 : 1 // rng:visual
      size[i] = 0.45 + Math.random() * 0.52 // rng:visual
      col[i3] = gold ? 0.98 : 0.42
      col[i3 + 1] = gold ? 0.66 : 0.82
      col[i3 + 2] = gold ? 0.16 : 0.94
    }
    posAttr.needsUpdate = true
    colAttr.needsUpdate = true
    sizeAttr.needsUpdate = true
    shapeAttr.needsUpdate = true
    lifeAttr.needsUpdate = true
  }

  function reset(): void {
    life.fill(0)
    vel.fill(0)
    spin = 0
    for (let i = 0; i < count; i++) {
      pos[i * 3] = cx
      pos[i * 3 + 1] = cy - 50
      pos[i * 3 + 2] = cz
    }
    posAttr.needsUpdate = true
    lifeAttr.needsUpdate = true
  }

  function dispose(): void {
    geo.dispose()
    mat.dispose()
    points.visible = false
  }

  return {points, count, step, triggerBurst, triggerGeyser, reset, dispose}
}

// ── 5. DC5 乘坐段玩法目标（uSlots[10] + uSlotColor[10]，1 DC）─────────────

/**
 * 浪峰门 / 黄金宝箱 / Boss 冲击波环合批：aSlot 选槽，uSlotColor.a 控制显隐（0 隐藏并塌缩顶点），
 * rgb 为基色；脉动高亮 + 昼夜双态 + 闪电受光。
 */
export function createGameplayPropsMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    fog: false,
    uniforms: {
      ...baseLightUniforms(),
      uSlots: {value: Array.from({length: 10}, () => new THREE.Matrix4())},
      uSlotColor: {value: Array.from({length: 10}, () => new THREE.Vector4(1, 1, 1, 0))},
    },
    vertexShader: /* glsl */ `
      uniform mat4 uSlots[10];
      uniform vec4 uSlotColor[10];
      attribute float aSlot;
      varying vec4 vSlot;
      varying float vSlotId;
      varying vec3 vLocal;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        int idx = int(aSlot + 0.5);
        vec4 sc = uSlotColor[idx];
        float vis = step(0.01, sc.a);
        mat4 m = modelMatrix * uSlots[idx];
        vec4 wp = m * vec4(position * vis, 1.0);
        vSlot = sc;
        vSlotId = aSlot;
        vLocal = position;
        vWorld = wp.xyz;
        vNormal = normalize(mat3(m) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${LIGHT_UNIFORMS_GLSL}
      varying vec4 vSlot;
      varying float vSlotId;
      varying vec3 vLocal;
      varying vec3 vNormal;
      varying vec3 vWorld;
      ${PAL_GLSL}
      ${NOISE_GLSL}
      ${TOON_GLSL}
      void main() {
        if (vSlot.a < 0.01) discard;
        vec3 n = normalize(vNormal);
        vec3 v = normalize(cameraPosition - vWorld);
        vec3 col = stormToon(vSlot.rgb, n, uSunDir, uNight);
        float fres = pow(1.0 - max(dot(n, v), 0.0), 2.5);
        // pulsing highlight, phase-offset per slot
        float pulse = 0.5 + 0.5 * sin(uTime * 3.0 + vSlotId * 1.7);
        col += fres * mix(PAL_PEACOCK, PAL_GILT, clamp(uTier, 0.0, 1.0)) * (0.5 + 0.9 * pulse);
        col += PAL_THUNDER_GOLD * pulse * 0.25 * (0.5 + uNight);
        // energy veins flowing across the surface
        float vein = smoothstep(0.7, 0.8, stormNoise(vLocal.xy * 4.0 + vSlotId * 3.0 - uTime * 0.8));
        col += vein * PAL_GILT * 0.4 * step(0.5, uTier);
        col += uLightning * PAL_ARC * 0.6;
        gl_FragColor = vec4(col, vSlot.a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}
