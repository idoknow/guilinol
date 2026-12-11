/**
 * 威尼斯秘殿（europe.venice）统一 GLSL 材质库：穆拉诺琉璃 × 狂欢节秘殿。
 *
 * 6 套 ShaderMaterial / Points，全部 1 DrawCall，零外置贴图：
 *   createPalaceMaterial      殿堂主批 & 雕塑（消费 sculpt.ts mergeSculptParts 的 color + aMatId，6 种材质一批画完）
 *   createMuranoGlassMaterial 穆拉诺吹制琉璃（6 种大师镀层 uFinishMode）
 *   createCanalWaterMaterial  室内圣马可微缩运河镜面水池（贡多拉实时涟漪 / 揭幕液态黄金）
 *   createFurnaceLavaMaterial 星火熔炉玻璃液（黑体辐射色阶 + 完美吹制白金焰）
 *   createGodRayMaterial      玫瑰花窗丁达尔光束 / 揭幕圣光柱（Additive）
 *   createVeniceParticles     800 颗金尘 / 熔火 / 金箔雨三态粒子（单 Points，零新建几何）
 *
 * 色板集中在 VENICE_PALETTE（sRGB hex），模块加载时转 linear 注入 GLSL 常量，艺术总监改 hex 即全场生效。
 * 帧由宿主主循环驱动：材质只暴露 uniforms，粒子只暴露 step(dt, t)，本文件不自建任何动画循环。
 */
import * as THREE from 'three'

/** 威尼斯秘殿全局色板（sRGB hex，艺术总监终调入口）。 */
export const VENICE_PALETTE = {
  /** 威尼斯星夜穹顶蓝（cage-p 拍板 30% 冷顶基准）。 */
  nightDeep: '#16213f',
  nightMid: '#1e2e57',
  /** 奶油威尼托瓷白石（cage-p 拍板 30% 全场亮度基准）/ 温润珊瑚石。 */
  stoneCream: '#efe4cc',
  stoneCoral: '#e6a08e',
  /** 暗红威尼斯丝绒（cage-p 拍板 20% 降饱和，禁用纯朱砂铺面）。 */
  velvetRed: '#5e1d22',
  velvetDeep: '#3d1014',
  /** 24K 巴洛克鎏金 / 亮金高光（cage-p 拍板 6% 只描线脚）。 */
  goldBaroque: '#cfa14a',
  goldHi: '#ecd08a',
  /** 圣马可泻湖水青（cage-p 拍板 12% 偏青灰，禁用荧光青）。 */
  lagoonDeep: '#1d4d57',
  lagoonBright: '#2f6f78',
  /** 穆拉诺暖金窑火（cage-p 拍板 2% 全场最亮暖点）。 */
  furnaceWarm: '#ff8a3d',
  furnaceGlow: '#ffe7a8',
  /** 熔炉黑体辐射色阶：暗赤红 → 熔橘 → 琥珀金 → 炽白 → 星蓝。 */
  lavaEmber: '#7c1d10',
  lavaMolten: '#e85d1a',
  lavaAmber: '#ffba3b',
  lavaWhite: '#fff6d6',
  lavaStar: '#9ae6ff',
  /** 阿马尔菲棉纸（海报底）。 */
  paperAmalfi: '#f6eedc',
} as const

export type VenicePaletteKey = keyof typeof VENICE_PALETTE

function glslVec(hex: string): string {
  const c = new THREE.Color(hex)
  return `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`
}

/** 色板 → GLSL linear 常量（C_nightDeep 等），改 VENICE_PALETTE 即生效。 */
const PAL_GLSL = Object.entries(VENICE_PALETTE)
  .map(([k, v]) => `const vec3 C_${k} = ${glslVec(v)};`)
  .join('\n')

/** 共享噪声 / Voronoi / ACES 工具函数。 */
const COMMON_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}
float fbm2(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * noise2(p);
    p = p * 2.03 + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return s;
}
float fbm3(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * noise3(p);
    p = p * 2.07 + vec3(11.7, 5.3, 7.9);
    a *= 0.5;
  }
  return s;
}
/** Voronoi 胞元边缘距离（焦散网 / 金箔冰裂纹）。 */
float voroEdge(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float f1 = 8.0, f2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = vec2(hash21(i + g), hash21(i + g + 19.7));
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < f1) { f2 = f1; f1 = d; }
      else if (d < f2) { f2 = d; }
    }
  }
  return sqrt(f2) - sqrt(f1);
}
vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 spectral(float t) {
  return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
}
`

/* 威尼斯秘殿为封闭高定室内 + 70m 近景神龛，不挂宿主大气远雾，避免宿主魔改 fog_vertex 引用 transformed 导致编译失败。 */

/* ================================================================
 * 1. 殿堂主批 & 雕塑统一着色器（aMatId 0..5，1 DC）
 * ================================================================ */

const PALACE_VERT = /* glsl */ `
attribute float aMatId;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec2 vUv;
varying vec3 vColor;
varying float vMatId;
void main() {
  vUv = uv;
  vColor = color;
  vMatId = aMatId;
  vLocal = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
}
`

const PALACE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uNight;
uniform float uMoodGold;
uniform float uFurnaceHeat;
uniform float uDim;
uniform float uFinishMode;
uniform vec3 uCenterWorld;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec2 vUv;
varying vec3 vColor;
varying float vMatId;
${PAL_GLSL}
${COMMON_GLSL}

/** 双层错相 Voronoi + 正弦干涉焦散（中央运河向上折射）。 */
float causticWeb(vec2 p, float t) {
  float e1 = voroEdge(p * 1.35 + vec2(t * 0.16, t * 0.11));
  float e2 = voroEdge(p * 1.85 - vec2(t * 0.12, t * 0.19) + 4.7);
  float web = 1.0 - smoothstep(0.0, 0.22, min(e1, e2));
  float shimmer = 0.6 + 0.4 * sin(p.x * 3.1 + t * 0.8) * sin(p.y * 2.7 - t * 0.6);
  return web * web * shimmer;
}

/** 假环境：星夜穹顶 + 吊灯暖金顶斑 + 泻湖水线（金箔 / 琉璃反射用）。 */
vec3 cathedralEnv(vec3 R, float night) {
  float up = R.y * 0.5 + 0.5;
  vec3 env = mix(C_velvetDeep * 0.4, mix(C_nightMid, C_nightDeep, night), smoothstep(0.12, 0.8, up));
  env = mix(env, C_goldHi, pow(max(R.y, 0.0), 6.0) * 0.85);
  float ang = atan(R.x, R.z);
  env += C_goldBaroque * (0.5 + 0.5 * sin(ang * 7.0 + R.y * 4.0)) * 0.16 * smoothstep(0.0, 0.5, up);
  env += C_lagoonBright * pow(max(0.0, 1.0 - abs(R.y - 0.08) * 4.0), 3.0) * 0.10;
  return env;
}

struct Lit { vec3 diff; vec3 spec; };
Lit pointLight(vec3 lp, vec3 lcol, float inten, vec3 P, vec3 N, vec3 V, vec3 albedo, float specPow, float specAmt, vec3 specCol, float wrap) {
  Lit o;
  vec3 Ld = lp - P;
  float dist = length(Ld);
  vec3 L = Ld / max(dist, 0.001);
  float att = inten / (1.0 + 0.085 * dist * dist);
  float ndl = dot(N, L);
  float dif = mix(max(ndl, 0.0), clamp(ndl * 0.5 + 0.5, 0.0, 1.0), wrap);
  vec3 H = normalize(L + V);
  float sp = pow(max(dot(N, H), 0.0), specPow) * specAmt * step(0.0, ndl);
  o.diff = albedo * lcol * dif * att;
  o.spec = specCol * lcol * sp * att;
  return o;
}

void main() {
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorld);
  int mat = int(vMatId + 0.5);
  float fres = pow(1.0 - abs(dot(N, V)), 2.2);

  vec3 albedo = vColor;
  vec3 specCol = vec3(1.0, 0.97, 0.9);
  float specPow = 40.0;
  float specAmt = 0.25;
  float wrap = 0.0;
  vec3 emissive = vec3(0.0);
  vec3 sheen = vec3(0.0);
  float upness = clamp(N.y, 0.0, 1.0);

  if (mat == 0) {
    // 威尼斯大理石：温润天然微云纹；菱形拼花缝严格只出现在水平地面（upness > 0.7），绝不把墙壁画成瓷砖！
    vec2 mp = vLocal.xz * 0.75 + vLocal.y * 0.28;
    float warp = fbm2(mp * 1.4);
    float vein = smoothstep(0.88, 0.995, abs(sin((mp.x + mp.y) * 1.8 + warp * 4.0)));
    albedo = mix(albedo, albedo * 0.84 + C_stoneCoral * 0.06, vein * 0.42);
    float floorMask = smoothstep(0.65, 0.92, upness);
    vec2 rp = mat2(0.7071, -0.7071, 0.7071, 0.7071) * vLocal.xz;
    vec2 gp = abs(fract(rp * 0.95) - 0.5);
    float seam = smoothstep(0.47, 0.5, max(gp.x, gp.y)) * floorMask;
    albedo *= 1.0 - seam * 0.22;
    specPow = 120.0;
    specAmt = mix(0.28, 0.58, floorMask);
  } else if (mat == 1) {
    // 降饱和威尼斯深红/星夜蓝丝绒织锦：细腻微暗纹 + 柔和丝绒边缘光（彻底消灭土黄大斜格瓷砖！）
    float micro = fbm2(vLocal.xy * 6.5 + vLocal.z * 3.0);
    albedo *= 0.86 + 0.16 * micro;
    sheen = mix(albedo * 1.5, C_goldBaroque, 0.22) * fres * 0.42;
    wrap = 0.55;
    specPow = 14.0;
    specAmt = 0.08;
  } else if (mat == 2) {
    // 24K 金箔 / 黄铜：假环境反射 + 各向异性双高光 + 转镜头流光闪点
    vec3 R = reflect(-V, N);
    vec3 env = cathedralEnv(R, uNight);
    vec3 T = normalize(cross(N, vec3(0.0, 1.0, 0.0)) + vec3(0.001, 0.0, 0.0));
    vec3 L1 = normalize(vec3(0.0, 3.45, 0.0) - vLocal);
    vec3 H1 = normalize(L1 + V);
    float aniso = pow(sqrt(max(0.0, 1.0 - pow(dot(T, H1), 2.0))), 60.0);
    float sp2 = pow(max(dot(N, H1), 0.0), 90.0);
    float glint = step(0.986, hash21(floor(R.xz * 42.0 + R.y * 17.0)));
    glint *= 0.5 + 0.5 * sin(uTime * 4.0 + hash21(floor(R.xz * 42.0)) * 40.0);
    emissive = albedo * env * 1.15
      + C_goldHi * (aniso * 0.55 + sp2 * 0.8)
      + C_goldHi * glint * 0.9;
    albedo *= 0.3;
    specPow = 120.0;
    specAmt = 0.7;
  } else if (mat == 3) {
    // 古典胡桃木：顺纹木理 + 温润清漆
    float g = sin((vLocal.x * 2.0 + vLocal.y * 0.7 + vLocal.z * 0.4) * 22.0 + fbm2(vLocal.xz * 2.0) * 5.0);
    albedo = mix(albedo * 0.7, albedo * 1.1, smoothstep(-0.2, 0.6, g));
    specPow = 26.0;
    specAmt = 0.22;
    specCol = vec3(1.0, 0.9, 0.72);
  } else if (mat == 4) {
    // 穆拉诺彩绘珐琅：瓷釉锐高光 + 微弱薄膜珠光
    specPow = 160.0;
    specAmt = 0.9;
    vec3 pearl = spectral(fres * 1.4 + 0.15);
    pearl = mix(vec3(dot(pearl, vec3(0.3333))), pearl, 0.4);
    emissive = pearl * fres * 0.09;
  } else {
    // 星夜穹顶 / 彩窗 / 暖金提灯自发光：星夜宝石蓝提亮 + 金轨星座 + 玫瑰彩窗纹饰，彻底告别死黑天花板！
    float warm = clamp((vColor.r - vColor.b) * 2.2, 0.0, 1.0);
    vec3 dome = mix(C_nightDeep * 1.45, C_nightMid * 1.95, clamp(vLocal.y / 6.2, 0.0, 1.0));
    vec2 sg = vec2(atan(vLocal.x, vLocal.z) * 3.0, vLocal.y * 1.55) * 4.5;
    vec2 cell = floor(sg);
    vec2 f = fract(sg) - 0.5;
    float h = hash21(cell);
    vec2 soff = (vec2(hash21(cell + 7.1), hash21(cell + 3.7)) - 0.5) * 0.55;
    float star = smoothstep(0.14, 0.0, length(f - soff)) * step(0.68, h);
    float tw = 0.6 + 0.4 * sin(uTime * (1.6 + h * 3.0) + h * 40.0);
    float ringBand = smoothstep(0.22, 0.0, abs(vLocal.y - 5.15)) + smoothstep(0.16, 0.0, abs(vLocal.y - 5.85));
    float zodiac = ringBand * (0.45 + 0.55 * step(0.76, hash21(vec2(floor(atan(vLocal.x, vLocal.z) * 12.0), 5.0))));
    vec3 starry = dome + C_goldHi * (star * tw * 1.15 + zodiac * 0.42);
    // 门洞彩窗（靠前外墙 z > 3.2）：宝石蓝底 + 暖金哥特花窗纵深光晕，绝非平淡黄纸！
    float portalMask = smoothstep(3.2, 3.45, vLocal.z);
    float rad = length(vec2(mod(vLocal.x + 1.5, 3.0) - 1.5, vLocal.y - 2.15));
    float roseGlow = exp(-rad * 1.4) * (0.75 + 0.25 * cos(atan(vLocal.y - 2.15, vLocal.x) * 8.0));
    vec3 stained = mix(C_nightMid * 1.35, C_goldHi * 1.05, clamp(roseGlow, 0.0, 1.0)) + C_furnaceWarm * exp(-rad * 2.4) * 0.55;
    vec3 lamp = mix(vColor * (1.05 + uNight * 0.65 + uMoodGold * 0.8), stained, portalMask);
    emissive = mix(starry, lamp, warm) * (0.88 + 0.35 * uNight + 0.45 * uMoodGold);
    albedo *= 0.22;
    specPow = 30.0;
    specAmt = 0.1;
  }

  // 实体英雄藏品 6 种古董工艺镀层（uFinishMode 1..5，保证厚重实感 + 绝非空心线框！）
  int fm = int(uFinishMode + 0.5);
  if (fm > 0) {
    vec3 R2 = reflect(-V, N);
    vec3 env2 = cathedralEnv(R2, uNight);
    if (fm == 1) {
      albedo = mix(albedo, C_velvetRed * 1.25, 0.72);
      sheen += C_goldBaroque * fres * 0.45;
    } else if (fm == 2) {
      albedo = mix(albedo, mix(C_nightMid, C_lagoonBright, 0.55) * 1.4, 0.75);
      specPow = 150.0; specAmt = 0.85;
    } else if (fm == 3) {
      float ec = voroEdge(vLocal.xz * 7.0 + vLocal.y * 5.0);
      float cr = 1.0 - smoothstep(0.0, 0.09, ec);
      albedo = mix(C_goldBaroque * 0.85, C_goldHi, cr * 0.7);
      emissive += C_goldHi * (cr * 0.45 + env2 * 0.45);
      specPow = 140.0; specAmt = 0.9;
    } else if (fm == 4) {
      vec3 ir = spectral(1.4 + 2.2 * fres + 0.25 * sin(uTime * 0.5));
      ir = mix(vec3(dot(ir, vec3(0.3333))), ir, 0.55);
      albedo = mix(albedo, C_stoneCream * 0.9, 0.35);
      emissive += ir * (0.28 + fres * 0.55) + env2 * fres * 0.45;
      specPow = 180.0; specAmt = 0.95;
    } else if (fm == 5) {
      albedo = mix(vec3(0.05, 0.055, 0.075), C_goldBaroque, fres * 0.55);
      emissive += C_goldBaroque * fres * 0.65 + env2 * 0.35;
      specPow = 160.0; specAmt = 0.9;
    }
  }

  // ---- 多点物理感室内布光（商店局部系） ----
  float flick = 0.72 + 0.28 * noise2(vec2(uTime * 2.9, 3.7));
  float heat = 0.12 + uFurnaceHeat * 1.15;
  vec3 goldShift = C_goldHi;
  vec3 chandCol = mix(mix(C_furnaceGlow, C_goldBaroque, 0.3), goldShift, uMoodGold * 0.85);
  vec3 galleryCol = mix(mix(C_stoneCream, C_goldBaroque, 0.25), goldShift, uMoodGold * 0.85);
  vec3 furnaceCol = mix(mix(C_furnaceWarm, C_lavaMolten, 0.4), goldShift, uMoodGold * 0.7);
  float moodBoost = 1.0 + uMoodGold * 0.6;
  float dimAmb = 1.0 - 0.7 * uDim;

  // 室外神龛防强光过曝（z > 3.7 时收柔和自然日光，绝不泛白糊成一片）
  float isOutdoor = smoothstep(3.6, 4.1, vLocal.z);
  Lit l0 = pointLight(vec3(0.0, 3.85, -0.15), chandCol, (1.15 + uDim * 0.45) * moodBoost * (1.0 - 0.65 * isOutdoor), vLocal, N, V, albedo, specPow, specAmt, specCol, wrap);
  Lit l1 = pointLight(vec3(0.0, 2.55, -1.35), galleryCol, 0.85 * moodBoost * (1.0 - 0.8 * isOutdoor), vLocal, N, V, albedo, specPow, specAmt, specCol, wrap);
  Lit l2 = pointLight(vec3(2.55, 1.35, -0.55), furnaceCol, (0.45 + heat * 1.25) * flick * moodBoost * (1.0 - 0.85 * isOutdoor), vLocal, N, V, albedo, specPow, specAmt * 0.75, specCol, wrap);

  // 天顶星穹蓝调补光 + 环境
  vec3 zenL = normalize(vec3(0.15, 1.0, 0.1));
  vec3 zenCol = mix(C_stoneCream * 0.34, C_nightMid * 0.7, uNight);
  vec3 zen = albedo * zenCol * max(dot(N, zenL), 0.0) * dimAmb;
  vec3 ambient = mix(vec3(0.36, 0.32, 0.28), C_nightDeep * 1.75, uNight) * dimAmb;

  // 高度环境光遮蔽 + cage-p 拍板：屏幕导数曲率（凸边金箔磨损提亮 + 凹处微积灰，消除低模塑料感）
  float floorW = uCenterWorld.y + 0.12;
  float ao = 0.58 + 0.42 * smoothstep(floorW, floorW + 1.6, vWorld.y);
  ao *= 0.86 + 0.14 * smoothstep(0.0, 0.5, abs(vLocal.x));
  float curv = clamp(length(fwidth(N)) * 2.4, 0.0, 1.0);
  float crevice = smoothstep(0.35, 0.02, abs(N.y)) * (1.0 - smoothstep(0.0, 0.45, vWorld.y - floorW));
  ao *= (1.0 - 0.16 * crevice);
  vec3 edgeWear = (mat == 2 ? C_goldHi : mix(albedo, C_goldHi, 0.35)) * curv * (mat == 2 ? 0.24 : 0.09);

  vec3 col = albedo * ambient * ao + (l0.diff + l1.diff + l2.diff + zen) * ao
    + l0.spec + l1.spec + l2.spec + sheen + emissive + edgeWear;

  // 运河焦散：贴地面与拱柱下段晃动，世界坐标错相防多店同步
  if (mat == 0 || mat == 3) {
    vec2 cp = vLocal.xz * 1.15 + uCenterWorld.xz * 0.05;
    float cMask = exp(-max(0.0, vLocal.y - 0.12) * 0.85) * smoothstep(3.4, 1.1, abs(vLocal.x));
    col += C_lagoonBright * causticWeb(cp, uTime) * cMask * (0.3 + 0.35 * uNight) * (1.0 - uMoodGold * 0.5);
  }
  // 揭幕黄金圣光漫染
  col = mix(col, col * 0.6 + C_goldBaroque * (0.35 + 0.3 * fres), uMoodGold * 0.35);

  col = acesFilmic(col * 1.1);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`

/** 殿堂主批 & 雕塑统一 PBR 级材质（消费 mergeSculptParts 的 color + aMatId，1 DC）。 */
export function createPalaceMaterial(opts?: { doubleSide?: boolean }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'mld-venice-palace',
    uniforms: {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uMoodGold: { value: 0 },
      uFurnaceHeat: { value: 0 },
      uDim: { value: 0 },
      uFinishMode: { value: 0 },
      uCenterWorld: { value: new THREE.Vector3() },
    },
    vertexShader: PALACE_VERT,
    fragmentShader: PALACE_FRAG,
    vertexColors: true,
    side: opts?.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    fog: false,
  })
}

/* ================================================================
 * 2. 穆拉诺吹制琉璃（6 种大师镀层，1 DC）
 * ================================================================ */

const GLASS_VERT = /* glsl */ `
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec2 vUv;
varying vec3 vColor;
void main() {
  vUv = uv;
  vColor = color;
  vLocal = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
}
`

const GLASS_FRAG = /* glsl */ `
uniform float uTime;
uniform float uNight;
uniform float uPulse;
uniform float uIridescence;
uniform float uFinishMode;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec2 vUv;
varying vec3 vColor;
${PAL_GLSL}
${COMMON_GLSL}
void main() {
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = abs(dot(N, V));
  float F = pow(1.0 - ndv, 3.0);
  int m = int(uFinishMode + 0.5);

  vec3 base;
  float alphaBase;
  float metal = 0.0;
  float crackle = 0.0;
  float iridBoost = 0.0;
  if (m == 1) {
    base = C_velvetRed; alphaBase = 0.72;                 // 绯红丝绒漆
  } else if (m == 2) {
    base = mix(C_lagoonDeep, C_nightMid, 0.55); alphaBase = 0.7; // 钴蓝珐琅
  } else if (m == 3) {
    base = C_goldBaroque * 0.8; alphaBase = 0.82; metal = 0.6; crackle = 1.0; // 24K 金箔裂纹
  } else if (m == 4) {
    base = vec3(0.9, 0.91, 0.93); alphaBase = 0.5; iridBoost = 1.0; // 极光虹彩
  } else if (m == 5) {
    base = mix(C_velvetDeep, vec3(0.02, 0.018, 0.016), 0.7); alphaBase = 0.86; metal = 0.5; // 黑曜鎏金
  } else {
    float vcLum = dot(vColor, vec3(0.299, 0.587, 0.114));
    vec3 jewel = vcLum > 0.02 ? vColor : mix(C_lagoonBright, C_furnaceGlow, 0.25);
    base = mix(jewel, C_furnaceGlow, 0.16) * 0.96; alphaBase = 0.54; // 本色五彩穆拉诺琉璃
  }

  vec3 L1 = normalize(vec3(0.35, 0.8, 0.45));
  vec3 L2 = normalize(vec3(-0.5, 0.3, -0.6));
  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);
  float sp1 = pow(max(dot(N, H1), 0.0), 180.0);
  float sp2 = pow(max(dot(N, H2), 0.0), 60.0);

  // 物理薄膜干涉（柔珍珠母贝虹光，去饱和防霓虹）
  float filmT = 1.6 + 2.4 * F + 0.25 * sin(uTime * 0.4);
  vec3 film = spectral(filmT * 0.55);
  film = mix(vec3(dot(film, vec3(0.3333))), film, 0.45);
  float iridAmt = uIridescence * (0.22 + 0.5 * iridBoost);

  // 内部暖金次表面散射（背透窑火）
  float sss = pow(clamp(dot(V, -L1) * 0.5 + 0.5, 0.0, 1.0), 3.0) * (1.0 - F);
  vec3 sssCol = mix(C_furnaceWarm, C_furnaceGlow, 0.5) * sss * (0.45 + 0.3 * uPulse);

  // 假环境反射（吊灯暖金顶斑 + 星夜穹顶）
  vec3 R = reflect(-V, N);
  vec3 env = mix(C_nightDeep, C_nightMid, clamp(R.y * 0.5 + 0.5, 0.0, 1.0)) * (0.5 + 0.5 * uNight);
  env += C_goldHi * pow(max(R.y, 0.0), 7.0) * 0.9;
  env += C_lagoonBright * pow(max(0.0, 1.0 - abs(R.y - 0.1) * 4.0), 3.0) * 0.12;

  vec3 col = base * (0.3 + 0.35 * max(dot(N, L1), 0.0))
    + env * F * (0.7 + metal * 0.8)
    + film * iridAmt * (0.35 + F)
    + sssCol
    + C_goldHi * sp1 * 1.2
    + C_lagoonBright * sp2 * 0.4;

  // 24K 金箔冰裂纹（mode 3 表面涌现）
  if (crackle > 0.5) {
    float e = voroEdge(vLocal.xz * 5.0 + vLocal.y * 3.0);
    float crack = 1.0 - smoothstep(0.0, 0.085, e);
    col = mix(col, col * 0.55, crack * 0.5);
    col += C_goldHi * crack * (0.75 + 0.35 * sin(uTime * 2.0 + vLocal.y * 6.0));
  }
  // 黑曜鎏金边缘描金
  if (m == 5) col += C_goldBaroque * F * 0.8;
  // 吹制脉动内辉
  col += base * uPulse * (0.5 + 0.5 * sin(uTime * 5.0)) * 0.35;

  float alpha = clamp(alphaBase + F * 0.5 + sp1 * 0.35, 0.0, 0.96);
  col = acesFilmic(col * 1.05);
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`

/** 穆拉诺吹制琉璃 / 大吊灯 / 英雄琉璃器（transparent + depthWrite:true 防曲面穿帮）。 */
export function createMuranoGlassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'mld-venice-murano',
    uniforms: {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uPulse: { value: 0 },
      uIridescence: { value: 0.6 },
      uFinishMode: { value: 0 },
    },
    vertexShader: GLASS_VERT,
    fragmentShader: GLASS_FRAG,
    vertexColors: true,
    transparent: true,
    depthWrite: true,
    fog: false,
  })
}

/* ================================================================
 * 3. 室内圣马可微缩运河镜面水池（1 DC）
 * ================================================================ */

const CANAL_VERT = /* glsl */ `
uniform float uTime;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec2 vUv;
void main() {
  vUv = uv;
  vLocal = position;
  vec3 p = position;
  p.y += 0.012 * sin(p.x * 2.4 + uTime * 1.1) + 0.010 * sin(p.z * 2.9 - uTime * 0.9);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
}
`

const CANAL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uNight;
uniform vec2 uBoatLocal;
uniform float uGoldFlush;
uniform float uRipplePhase;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec2 vUv;
${PAL_GLSL}
${COMMON_GLSL}
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  float t = uTime;

  // 双层错向波纹扰动法线
  vec2 p = vLocal.xz;
  float w1 = noise2(p * 2.1 + vec2(t * 0.22, t * 0.15));
  float w2 = noise2(p * 3.4 - vec2(t * 0.18, t * 0.27) + 7.3);
  float gx = (w1 - 0.5) * 0.35 + (w2 - 0.5) * 0.22;
  float gz = (w2 - 0.5) * 0.35 - (w1 - 0.5) * 0.18;
  vec3 N = normalize(vec3(gx, 1.0, gz));

  // 贡多拉船尾：环形扩散涟漪 + V 形尾迹
  vec2 d = p - uBoatLocal;
  float r = length(d);
  float rings = (0.5 + 0.5 * sin(r * 16.0 - t * 6.0 - uRipplePhase)) * exp(-r * 0.9);
  float vee = exp(-10.0 * abs(abs(d.x) - 0.30 * abs(d.y))) * exp(-r * 0.45);
  float wake = clamp(rings * 0.6 + vee * 0.8, 0.0, 1.0);
  N = normalize(N + vec3(d.x, 0.0, d.y) * wake * 0.12);

  float F = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 R = reflect(-V, N);

  // 反射：蓝金穹顶 + 吊灯暖金光斑
  vec3 refl = mix(C_nightDeep, C_nightMid, clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 toCh = normalize(vec3(0.0, 3.4, 0.0) - vLocal);
  refl += C_goldHi * pow(max(dot(R, toCh), 0.0), 24.0) * (0.9 + 0.5 * uNight);
  refl += C_goldBaroque * (0.5 + 0.5 * sin(atan(R.x, R.z) * 6.0 + t * 0.3)) * 0.1 * smoothstep(0.0, 0.6, R.y);
  refl += C_lagoonBright * pow(max(0.0, 1.0 - abs(R.y - 0.15) * 3.5), 3.0) * 0.12;

  // 假折射：水底威尼斯蓝金马赛克
  vec2 mp = (p + N.xz * 0.18) * 2.6;
  vec2 cell = floor(mp);
  vec2 f = fract(mp);
  float h = hash21(cell);
  vec3 tile = mix(C_lagoonDeep, C_lagoonBright, step(0.5, h));
  tile = mix(tile, C_goldBaroque, step(0.93, h));
  tile = mix(tile, C_stoneCream, step(0.82, h) * step(h, 0.93));
  float grout = smoothstep(0.0, 0.06, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
  tile *= 0.5 + 0.5 * grout;
  vec3 refr = tile * mix(vec3(0.8, 0.9, 0.95), C_lagoonDeep * 1.6, 0.35 + 0.35 * uNight);

  vec3 H = normalize(normalize(vec3(0.2, 1.0, 0.3)) + V);
  float spec = pow(max(dot(N, H), 0.0), 140.0);
  vec3 col = mix(refr, refl, F) + C_goldHi * spec * 0.9;
  col += C_goldHi * wake * 0.3 * (0.4 + 0.6 * F);

  // 揭幕：整条运河化作流淌液态黄金
  float flow = fbm2(p * 2.0 + vec2(t * 0.4, -t * 0.25));
  vec3 gold = mix(C_goldBaroque, C_goldHi, flow) * (0.7 + 0.6 * spec + 0.4 * wake);
  col = mix(col, gold, uGoldFlush);

  col = acesFilmic(col * 1.05);
  gl_FragColor = vec4(col, 0.94);
  #include <colorspace_fragment>
}
`

/** 室内圣马可微缩大运河镜面水池 & 门前水镜环（1 DC）。 */
export function createCanalWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'mld-venice-canal',
    uniforms: {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uBoatLocal: { value: new THREE.Vector2(0, 0) },
      uGoldFlush: { value: 0 },
      uRipplePhase: { value: 0 },
    },
    vertexShader: CANAL_VERT,
    fragmentShader: CANAL_FRAG,
    transparent: true,
    depthWrite: true,
    fog: false,
  })
}

/* ================================================================
 * 4. 穆拉诺星火熔炉 & 吹管炽热玻璃液球（1 DC）
 * ================================================================ */

const LAVA_VERT = /* glsl */ `
uniform float uTime;
uniform float uHeat;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vLocal;
void main() {
  vLocal = position;
  // 顶点呼吸微鼓动
  vec3 p = position + normal * (0.015 + 0.045 * uHeat) * sin(uTime * 2.2 + position.y * 5.0 + position.x * 3.0);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
}
`

const LAVA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uHeat;
uniform float uPerfectFlash;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vLocal;
${PAL_GLSL}
${COMMON_GLSL}
void main() {
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorld);
  // 3D 噪声流动岩浆脉络（域扭曲）
  vec3 q = vLocal * 3.0 + vec3(0.0, -uTime * 0.35, 0.0);
  float warp = fbm3(q * 1.3 + uTime * 0.1);
  float veins = fbm3(q + warp * 1.6);
  float pulse = 0.08 * sin(uTime * 3.1 + vLocal.y * 4.0);
  float t = clamp(uHeat * 0.8 + veins * 0.45 - 0.1 + pulse, 0.0, 1.0);

  // 黑体辐射色阶跃迁
  vec3 col = mix(C_lavaEmber, C_lavaMolten, smoothstep(0.0, 0.35, t));
  col = mix(col, C_lavaAmber, smoothstep(0.35, 0.7, t));
  col = mix(col, C_lavaWhite, smoothstep(0.7, 0.95, t));
  col = mix(col, C_lavaStar, uPerfectFlash * 0.35 * smoothstep(0.5, 1.0, t));
  // 完美吹制：璀璨白金焰爆发
  col += C_goldHi * uPerfectFlash * (1.2 + 0.8 * sin(uTime * 20.0));
  col += C_lavaWhite * uPerfectFlash * pow(1.0 - abs(dot(N, V)), 2.0) * 1.5;
  col *= 1.0 + uHeat * 0.8;
  col = acesFilmic(col);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`

/** 穆拉诺星火熔炉 & 吹管炽热玻璃液球（uHeat 蓄力 / uPerfectFlash 白金焰）。 */
export function createFurnaceLavaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'mld-venice-furnace',
    uniforms: {
      uTime: { value: 0 },
      uHeat: { value: 0 },
      uPerfectFlash: { value: 0 },
    },
    vertexShader: LAVA_VERT,
    fragmentShader: LAVA_FRAG,
    fog: false,
  })
}

/* ================================================================
 * 5. 玫瑰花窗丁达尔体积光束 / 揭幕圣光柱（Additive，1 DC）
 * ================================================================ */

const GODRAY_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const GODRAY_FRAG = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform vec3 uTint;
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorld;
${COMMON_GLSL}
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  // 纵向柔和衰减（uv.y 沿光柱高度）
  float fade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.5, vUv.y);
  // 掠射角淡出：轮廓边缘柔化，防切面硬边
  float graze = smoothstep(0.0, 0.42, abs(dot(N, V)));
  // 周期无缝闭合的缓慢漂移光丝（2π 整数倍 + 环形噪声，彻底消除柱面竖直接缝）
  float drift = uTime * 0.16;
  float ang = vUv.x * 6.2831853;
  float strands = 0.76 + 0.24 * sin(ang * 6.0 + drift * 2.0 + sin(vUv.y * 6.0 + drift) * 1.2);
  strands *= 0.86 + 0.14 * noise2(vec2(cos(ang), sin(ang)) * 2.2 + vec2(0.0, vUv.y * 2.6 - drift));
  float a = uIntensity * fade * graze * strands * 0.32;
  gl_FragColor = vec4(uTint * a, a);
}
`

/** 彩绘哥特玫瑰花窗丁达尔光束 + 揭幕冲天圣光柱（Additive / DoubleSide / 无雾）。 */
export function createGodRayMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'mld-venice-godray',
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1 },
      uTint: { value: new THREE.Color(VENICE_PALETTE.furnaceGlow) },
    },
    vertexShader: GODRAY_VERT,
    fragmentShader: GODRAY_FRAG,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    side: THREE.DoubleSide,
    fog: false,
  })
}

/* ================================================================
 * 6. 三态粒子：金尘 / 熔火 / 揭幕金箔雨（单 Points，1 DC，零新建几何）
 * ================================================================ */

export type VeniceRarity = 'R' | 'SR' | 'SSR' | 'UR'

export interface VeniceParticles {
  readonly points: THREE.Points
  readonly mat: THREE.ShaderMaterial
  triggerBurst(origin: THREE.Vector3, rarity: VeniceRarity): void
  setFurnaceMode(heat01: number, origin: THREE.Vector3): void
  step(dt: number, t: number): void
  dispose(): void
}

const PARTICLE_VERT = /* glsl */ `
attribute vec4 aInfo;
attribute vec4 aSeed;
uniform float uScale;
varying vec4 vInfo;
varying vec4 vSeed;
void main() {
  vInfo = aInfo;
  vSeed = aSeed;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aInfo.y * uScale / max(0.2, -mvPosition.z), 1.0, 60.0);
  gl_Position = projectionMatrix * mvPosition;
}
`

const PARTICLE_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uBurstTint;
varying vec4 vInfo;
varying vec4 vSeed;
${PAL_GLSL}
void main() {
  vec2 pc = gl_PointCoord - 0.5;
  float flip = sin(uTime * (2.0 + vSeed.y * 5.0) + vSeed.x * 40.0);
  // 一半粒子是 3D 翻转金箔纸屑（旋转窄矩形），一半是柔光星尘（圆盘）
  float ang = vSeed.z * 6.28318 + uTime * (0.5 + vSeed.y);
  float ca = cos(ang), sa = sin(ang);
  vec2 rp = mat2(ca, -sa, sa, ca) * pc;
  float rect = step(abs(rp.x), 0.42 * max(0.14, abs(flip))) * step(abs(rp.y), 0.3);
  float disc = smoothstep(0.5, 0.1, length(pc));
  float shape = mix(disc, rect, step(0.5, vSeed.w));

  vec3 gold = mix(C_goldBaroque, C_goldHi, vSeed.x);
  vec3 cool = mix(C_lagoonBright, C_stoneCream, vSeed.y);
  vec3 col = mix(gold, cool, step(0.72, vSeed.z));
  if (vInfo.w > 1.5) {
    col = mix(col, uBurstTint, 0.65);            // 揭幕：稀有度圣光染色
  } else if (vInfo.w > 0.5) {
    col = mix(C_furnaceWarm, C_lavaWhite, vSeed.x); // 熔炉炽热火花
  }
  float twinkle = 0.7 + 0.3 * sin(uTime * (3.0 + vSeed.z * 6.0) + vSeed.x * 50.0);
  float a = shape * vInfo.x * twinkle;
  if (a < 0.004) discard;
  gl_FragColor = vec4(col * (0.8 + 0.6 * abs(flip)), a);
}
`

/** 确定性 PRNG（纯视觉粒子，可复现，不触碰模拟随机流）。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const BURST_COUNT: Record<VeniceRarity, number> = { R: 180, SR: 320, SSR: 560, UR: 800 }
const BURST_TINT: Record<VeniceRarity, string> = {
  R: '#b08d57',
  SR: '#28a8b8',
  SSR: '#e8b84b',
  UR: '#3a5bd9',
}
const BURST_SPEED: Record<VeniceRarity, number> = { R: 3.2, SR: 4.2, SSR: 5.4, UR: 6.8 }

/** GPU 渲染 800 颗星尘 / 熔火 / 狂欢金箔雨；CPU 仅做 800 颗轻量积分（< 0.05 ms），全程 1 个 Points DC。 */
export function createVeniceParticles(opts: { count: number; radius: number; height: number }): VeniceParticles {
  const count = Math.min(800, Math.max(64, Math.floor(opts.count)))
  const radius = Math.max(0.5, opts.radius)
  const height = Math.max(1, opts.height)
  const rand = mulberry32(0x5eed7e11)

  const pos = new Float32Array(count * 3)
  const info = new Float32Array(count * 4)
  const seed = new Float32Array(count * 4)
  const vel = new Float32Array(count * 3)
  const life = new Float32Array(count)
  const maxLife = new Float32Array(count)
  const mode = new Uint8Array(count) // 0 金尘 1 熔火 2 爆彩

  function initAmbient(i: number): void {
    const a = rand() * Math.PI * 2
    const r = Math.sqrt(rand()) * radius
    pos[i * 3] = Math.cos(a) * r
    pos[i * 3 + 1] = rand() * height
    pos[i * 3 + 2] = Math.sin(a) * r
    vel[i * 3] = 0
    vel[i * 3 + 1] = 0.05 + rand() * 0.1
    vel[i * 3 + 2] = 0
    mode[i] = 0
    info[i * 4] = 0.16 + rand() * 0.18
    info[i * 4 + 1] = 0.025 + rand() * 0.03
    info[i * 4 + 2] = rand()
    info[i * 4 + 3] = 0
  }

  for (let i = 0; i < count; i++) {
    seed[i * 4] = rand()
    seed[i * 4 + 1] = rand()
    seed[i * 4 + 2] = rand()
    seed[i * 4 + 3] = rand()
    initAmbient(i)
  }

  const geo = new THREE.BufferGeometry()
  const posAttr = new THREE.BufferAttribute(pos, 3)
  const infoAttr = new THREE.BufferAttribute(info, 4)
  posAttr.setUsage(THREE.DynamicDrawUsage)
  infoAttr.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posAttr)
  geo.setAttribute('aInfo', infoAttr)
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4))

  const mat = new THREE.ShaderMaterial({
    name: 'mld-venice-particles',
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 320 },
      uBurstTint: { value: new THREE.Color(VENICE_PALETTE.goldBaroque) },
    },
    vertexShader: PARTICLE_VERT,
    fragmentShader: PARTICLE_FRAG,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    fog: false,
  })

  const points = new THREE.Points(geo, mat)
  points.name = 'mld-venice-particles'
  points.frustumCulled = false

  let furnaceHeat = 0
  const furnaceOrigin = new THREE.Vector3()

  function spawnFurnace(i: number): void {
    const a = rand() * Math.PI * 2
    const r = rand() * 0.12
    pos[i * 3] = furnaceOrigin.x + Math.cos(a) * r
    pos[i * 3 + 1] = furnaceOrigin.y + rand() * 0.1
    pos[i * 3 + 2] = furnaceOrigin.z + Math.sin(a) * r
    vel[i * 3] = Math.cos(a) * 0.35
    vel[i * 3 + 1] = 0.9 + rand() * 1.4
    vel[i * 3 + 2] = Math.sin(a) * 0.35
    life[i] = 0
    maxLife[i] = 0.8 + rand() * 0.9
    mode[i] = 1
    info[i * 4] = 0.7
    info[i * 4 + 1] = 0.035 + rand() * 0.035
    info[i * 4 + 3] = 1
  }

  const api: VeniceParticles = {
    points,
    mat,
    triggerBurst(origin: THREE.Vector3, rarity: VeniceRarity): void {
      const n = Math.min(count, BURST_COUNT[rarity])
      const speed = BURST_SPEED[rarity]
      ;(mat.uniforms.uBurstTint.value as THREE.Color).set(BURST_TINT[rarity])
      let spawned = 0
      for (let i = 0; i < count && spawned < n; i++) {
        if (mode[i] === 1) continue
        const a = rand() * Math.PI * 2
        const up = 0.35 + rand() * 0.65
        const horiz = Math.sqrt(Math.max(0, 1 - up * up))
        const s = speed * (0.45 + rand() * 0.75)
        pos[i * 3] = origin.x + (rand() - 0.5) * 0.2
        pos[i * 3 + 1] = origin.y + (rand() - 0.5) * 0.2
        pos[i * 3 + 2] = origin.z + (rand() - 0.5) * 0.2
        vel[i * 3] = Math.cos(a) * horiz * s
        vel[i * 3 + 1] = up * s
        vel[i * 3 + 2] = Math.sin(a) * horiz * s
        life[i] = 0
        maxLife[i] = 2.2 + rand() * 1.8
        mode[i] = 2
        info[i * 4] = 0.9
        info[i * 4 + 1] = 0.06 + rand() * 0.07
        info[i * 4 + 3] = 2
        spawned++
      }
    },
    setFurnaceMode(heat01: number, origin: THREE.Vector3): void {
      furnaceHeat = Math.min(1, Math.max(0, heat01))
      furnaceOrigin.copy(origin)
    },
    step(dt: number, t: number): void {
      const step = Math.min(dt, 0.05)
      mat.uniforms.uTime.value = t
      const furnaceWant = Math.floor(Math.min(count * 0.35, 260) * furnaceHeat)
      const swirl = step * 0.06
      const cs = Math.cos(swirl)
      const sn = Math.sin(swirl)
      for (let i = 0; i < count; i++) {
        const i3 = i * 3
        const i4 = i * 4
        if (mode[i] === 1 && i >= furnaceWant) initAmbient(i)
        else if (mode[i] === 0 && i < furnaceWant) spawnFurnace(i)

        if (mode[i] === 0) {
          // 慢旋上升金尘 + 运河微光，顶部回卷
          const x = pos[i3]
          const z = pos[i3 + 2]
          pos[i3] = x * cs - z * sn
          pos[i3 + 2] = x * sn + z * cs
          pos[i3 + 1] += vel[i3 + 1] * step
          if (pos[i3 + 1] > height) pos[i3 + 1] -= height
          info[i4] = (0.14 + 0.14 * seed[i4]) * (0.7 + 0.3 * Math.sin(t * (0.8 + seed[i4 + 1]) + seed[i4 + 2] * 20))
        } else if (mode[i] === 1) {
          // 炉口火花螺旋上升
          life[i] += step
          if (life[i] >= maxLife[i]) {
            spawnFurnace(i)
            continue
          }
          vel[i3 + 1] += 1.4 * step
          vel[i3] += Math.sin(t * 6 + seed[i4] * 20) * 1.8 * step
          vel[i3 + 2] += Math.cos(t * 5.3 + seed[i4 + 1] * 20) * 1.8 * step
          pos[i3] += vel[i3] * step
          pos[i3 + 1] += vel[i3 + 1] * step
          pos[i3 + 2] += vel[i3 + 2] * step
          const k = life[i] / maxLife[i]
          info[i4] = 0.75 * (1 - k * k)
        } else {
          // 揭幕爆彩：重力 + 空气阻力 + 翻转闪烁
          life[i] += step
          if (life[i] >= maxLife[i]) {
            initAmbient(i)
            continue
          }
          vel[i3 + 1] -= 3.4 * step
          const drag = Math.max(0, 1 - 1.5 * step)
          vel[i3] *= drag
          vel[i3 + 1] *= drag
          vel[i3 + 2] *= drag
          pos[i3] += vel[i3] * step
          pos[i3 + 1] += vel[i3 + 1] * step
          pos[i3 + 2] += vel[i3 + 2] * step
          const k = life[i] / maxLife[i]
          info[i4] = 0.9 * (k < 0.08 ? k / 0.08 : 1 - (k - 0.08) / 0.92)
        }
      }
      posAttr.needsUpdate = true
      infoAttr.needsUpdate = true
    },
    dispose(): void {
      geo.dispose()
      mat.dispose()
    },
  }
  return api
}