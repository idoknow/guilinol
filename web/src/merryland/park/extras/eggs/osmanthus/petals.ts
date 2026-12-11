/**
 * 进门桂花 · 花瓣层（L1 · THREE）：GPU 解析式粒子，1 个 draw call，CPU 每帧只改十几个 uniform。
 *
 * 六种粒子共用一份实例几何（顶点着色器按时间直接算位置，不回读、不写缓冲）：
 *   0 常落   三棵古树冠下一直在落的金桂小花（四瓣），打旋、随微风往门内飘，落地前淡出（花毯接住）
 *   1 冠面   冠面一簇簇金桂（4–5 朵一团），跟叶子一起风摆，摇树时抖，夜里自发暖光
 *   2 金粉   香气可视化：冠下慢慢升腾的金色微光尘，白天淡、夜里亮（加色）
 *   3 阵风   按墙钟的阵风时间表从冠上撕下一团，打着旋往下风处卷出去 6–10 m
 *   4 爆花   摇树：冠里炸开一大团金桂，往外往上抛、阻尼、打旋飘落、落地停一会儿再淡出
 *   5 爆粉   摇树：金粉往上散开（加色）
 * 爆发槽固定个数（桌面 12 / 手机 8），满了顶最老：十几个人同时摇，顶点数和帧时间都不变。
 *
 * 混色：预乘 alpha（ONE, ONE_MINUS_SRC_ALPHA）。花瓣出 (rgb·a, a)；金粉出 (rgb·a, 0) = 加色。一个材质两种混法。
 */
import * as THREE from 'three'
import type { MldTier } from '../../../core/types.ts'
import { OSM_BURST_LIFE, OSM_BURST_SLOTS, OSM_CROWN, OSM_RAIN, GUST, gustAt, gustEnvelope, pickSlot, rainShake, type OsmPalette } from './spec.ts'
import type { OsmTreeSpot } from './tree.ts'

/** 每棵树 / 每个槽的粒子数。 */
export const OSM_PETAL_COUNTS = {
  desktop: { fall: 560, bloom: 460, dust: 90, gust: 200, burst: 520, spark: 70 },
  mobile: { fall: 230, bloom: 200, dust: 36, gust: 84, burst: 220, spark: 28 },
} as const

export interface OsmPetals {
  readonly mesh: THREE.Mesh
  readonly instances: number
  /** 冠心 (x, yc, z)、缩放、调色、种子、力度：占一个爆发槽。 */
  burst(x: number, yc: number, z: number, scale: number, palette: OsmPalette, seed: number, power?: number): void
  /** 门区第 tree 棵摇了：整棵树花雨涨满几秒再退回平时的轻落。 */
  rain(tree: number): void
  /** 正在播的爆发数。 */
  active(): number
  step(dt: number, night: number, nowSec: number, sway: ArrayLike<number>, visible: boolean): void
  reset(): void
  dispose(): void
}

// uniform 名避开 look/time.ts 的 atmo（uTime / uNight / uRain …）：atmosphere.ts 编译时 Object.assign 会把同名 uniform 换成全局的
const VERT = /* glsl */ `
attribute vec4 aA; // kind, 树 / 槽下标, r1, r2
attribute vec4 aB; // r3, r4, r5, 色
uniform float uOsmTime;
uniform float uOsmNight;
uniform vec4 uTrees[3];
uniform vec3 uSway;
uniform vec3 uTurb;
uniform vec4 uGust;
uniform float uGustTree;
uniform vec2 uBreeze;
uniform vec3 uRainT;
uniform vec3 uRainE;
uniform vec4 uBurst[NB];
uniform vec4 uBurstB[NB];
varying vec2 vQ;
varying vec3 vCol;
varying float vA;
varying float vShape;
varying float vAdd;
varying float vGlow;
varying float vGlint;
#include <fog_pars_vertex>

const float PI = 3.14159265;
const float TAU = 6.2831853;
const float CY = ${OSM_CROWN.y.toFixed(3)};
const vec3 CR = vec3(${OSM_CROWN.rx.toFixed(3)}, ${OSM_CROWN.ry.toFixed(3)}, ${OSM_CROWN.rx.toFixed(3)});
const float LIFE = ${OSM_BURST_LIFE.toFixed(2)};
const float RAIN_IDLE = ${OSM_RAIN.idle.toFixed(3)};
const float RAIN_GUST = ${OSM_RAIN.gust.toFixed(3)};
const float RAIN_DUST = ${OSM_RAIN.dust.toFixed(3)};
const float RAIN_RISE = ${OSM_RAIN.rise.toFixed(3)};
const float RAIN_FALL = ${OSM_RAIN.fall.toFixed(3)};

// 同 spec.ts rainLevel
float rainLevel(float t, float T, float E) {
  if (t < T) return 0.0;
  if (t < T + RAIN_RISE) return (t - T) / RAIN_RISE;
  if (t < E) return 1.0;
  float k = clamp((t - E) / RAIN_FALL, 0.0, 1.0);
  return 1.0 - k * k * (3.0 - 2.0 * k);
}

vec3 h3(float n) {
  return fract(sin(vec3(n, n + 17.31, n + 41.97)) * vec3(43758.5453, 22578.1459, 19642.349));
}

vec3 pal(float mode, float k) {
  vec3 c;
  if (mode < 0.5) {
    if (k < 0.12) c = vec3(0.93, 0.46, 0.15);
    else if (k < 0.22) c = vec3(0.98, 0.93, 0.72);
    else c = mix(vec3(0.96, 0.66, 0.18), vec3(1.0, 0.84, 0.36), (k - 0.22) / 0.78);
  } else if (mode < 1.5) c = mix(vec3(1.0, 0.68, 0.79), vec3(1.0, 0.92, 0.94), k);
  else if (mode < 2.5) c = mix(vec3(0.82, 0.14, 0.19), vec3(0.98, 0.5, 0.52), k);
  else c = mix(vec3(0.95, 0.97, 0.89), vec3(0.75, 0.87, 0.57), k);
  return pow(c, vec3(2.2));
}

vec3 shell(vec3 C, vec3 R, float az, float el, float k) {
  float ce = sqrt(max(0.0, 1.0 - el * el));
  return C + vec3(cos(az) * ce, el * (el < 0.0 ? 0.72 : 1.0), sin(az) * ce) * R * k;
}

void main() {
  float kind = aA.x;
  int idx = int(aA.y + 0.5);
  vec3 p = vec3(0.0);
  float a = 0.0;
  float size = 0.04;
  float shape = 0.0;
  float add = 0.0;
  float glow = 0.12;
  float spin = 0.0;
  float flip = 1.0;
  vec3 col = pal(0.0, aB.w);
  if (kind < 3.5) {
    vec4 T = uTrees[idx];
    float s = T.w;
    vec3 C = vec3(T.x, T.y + CY * s, T.z);
    vec3 R = CR * s;
    float ground = T.y + 0.1;
    float turb = idx == 0 ? uTurb.x : (idx == 1 ? uTurb.y : uTurb.z);
    float sw = idx == 0 ? uSway.x : (idx == 1 ? uSway.y : uSway.z);
    float rT = idx == 0 ? uRainT.x : (idx == 1 ? uRainT.y : uRainT.z);
    float rE = idx == 0 ? uRainE.x : (idx == 1 ? uRainE.y : uRainE.z);
    if (kind < 0.5) {
      float P = mix(5.5, 9.5, aA.w);
      float u = uOsmTime / P + aA.z;
      float cyc = floor(u);
      float ph = fract(u);
      vec3 hh = h3(cyc * 13.7 + aB.x * 91.3);
      vec3 p0 = shell(C, R, hh.x * TAU, mix(-0.62, 0.5, hh.y), mix(0.78, 1.04, hh.z));
      float H = max(0.4, p0.y - ground);
      p = p0;
      p.y -= H * (ph * ph * 0.25 + ph * 0.75);
      float w = mix(1.5, 3.0, aB.y);
      float rad = (0.1 + 0.32 * ph) * (1.0 + turb * 2.4);
      p.xz += vec2(cos(uOsmTime * w + aB.z * TAU), sin(uOsmTime * w * 0.83 + aB.z * TAU)) * rad;
      p.xz += uBreeze * ph * P;
      a = smoothstep(0.0, 0.06, ph) * (1.0 - smoothstep(0.9, 1.0, ph));
      // 平时只落两成；摇后按本轮出发时刻的雨量补满；阵风再多吹下来 15 %
      float frac = min(1.0, RAIN_IDLE + rainLevel((cyc - aA.z) * P, rT, rE));
      float sel = fract(aB.x * 7.31 + aB.z * 3.17 + cyc * 0.618);
      if (sel > frac) a *= step(sel, frac + 0.15) * clamp(turb * 1.6, 0.0, 1.0);
      size = mix(0.055, 0.09, aB.x);
      spin = uOsmTime * mix(1.5, 4.0, aB.z) + aB.y * TAU;
      flip = cos(uOsmTime * mix(2.0, 5.0, aB.y) + aB.z * 9.0);
      glow = 0.32;
    } else if (kind < 1.5) {
      float el = mix(-0.22, 0.95, aA.w);
      p = shell(C, R, aA.z * TAU, el, mix(0.97, 1.07, aB.x));
      float ph = aB.y * TAU;
      float hi = 0.5 + 0.5 * el;
      p.x += (sin(uOsmTime * 1.65 - p.x * 0.085 - p.z * 0.065) * 0.65 + sin(uOsmTime * 2.85 + ph) * 0.35) * 0.07 * hi;
      p.z += cos(uOsmTime * 1.35 + ph * 0.7) * 0.05 * hi;
      p += vec3(sin(uOsmTime * 23.0 + ph * 5.0), sin(uOsmTime * 19.0 + ph * 3.0) * 0.5, cos(uOsmTime * 21.0 + ph * 4.0)) * sw * 0.16;
      a = 1.0;
      size = mix(0.085, 0.14, aB.z) * s;
      shape = 1.0;
      glow = 0.42;
    } else if (kind < 2.5) {
      float P = mix(6.0, 10.0, aA.w);
      float u = uOsmTime / P + aA.z;
      float cyc = floor(u);
      float ph = fract(u);
      vec3 hh = h3(cyc * 7.13 + aB.x * 53.1);
      float az = hh.x * TAU;
      float rr = mix(0.4, R.x * 1.3, sqrt(hh.z));
      p = vec3(T.x + cos(az) * rr, T.y + mix(0.5, CY * s + R.y * 0.4, hh.y), T.z + sin(az) * rr);
      p.y += ph * 1.3;
      p.x += sin(uOsmTime * 0.7 + aB.y * TAU) * 0.35;
      p.z += cos(uOsmTime * 0.6 + aB.z * TAU) * 0.35;
      p.xz += uBreeze * ph * P * 1.2;
      a = sin(ph * PI) * mix(0.5, 1.0, uOsmNight) * (0.72 + 0.28 * sin(uOsmTime * 3.3 + aB.z * 40.0));
      if (fract(aB.y * 5.17 + cyc * 0.618) > min(1.0, RAIN_DUST + rainLevel((cyc - aA.z) * P, rT, rE))) a = 0.0;
      size = mix(0.05, 0.085, aB.y);
      shape = 2.0;
      add = 1.0;
      glow = 1.0;
      col = mix(pal(0.0, 0.62), vec3(1.0, 0.78, 0.42), 0.35);
    } else {
      bool mine = (uGustTree < -0.5 || abs(uGustTree - aA.y) < 0.5) && fract(aB.z * 5.3 + aB.x * 2.1) < RAIN_GUST;
      float age = uOsmTime - uGust.x - aA.z * uGust.y * 0.75;
      if (mine && age > 0.0 && age < 5.5) {
        vec2 D = vec2(cos(uGust.z), sin(uGust.z));
        vec2 N = vec2(-D.y, D.x);
        float pw = uGust.w;
        float az = aA.w * TAU;
        float el = mix(-0.2, 0.8, aB.x);
        float ce = sqrt(1.0 - el * el);
        vec3 dir = normalize(vec3(cos(az) * ce + D.x * 0.9, el, sin(az) * ce + D.y * 0.9));
        vec3 p0 = C + dir * R * 0.9;
        float dist = (1.4 + 3.4 * pw) * (1.0 - exp(-0.5 * age)) / 0.5;
        float ang = age * mix(1.8, 2.8, aB.z) + aB.y * TAU;
        float rad = (0.3 + 0.8 * aB.z) * (0.55 + 0.3 * age);
        p = p0;
        p.xz += D * dist + N * cos(ang) * rad;
        p.y += 0.8 * pw * sin(min(age, 1.4) / 1.4 * PI * 0.5) - 0.42 * pow(max(age - 0.8, 0.0), 1.15) + sin(ang) * rad * 0.5;
        p.y = max(p.y, ground);
        a = smoothstep(0.0, 0.25, age) * (1.0 - smoothstep(4.2, 5.5, age));
      }
      size = mix(0.06, 0.095, aB.y);
      spin = uOsmTime * mix(2.0, 5.0, aB.z) + aB.x * TAU;
      flip = cos(uOsmTime * mix(3.0, 6.0, aB.y) + aB.z * 9.0);
    }
  } else {
    vec4 B = uBurst[idx];
    vec4 BB = uBurstB[idx];
    float age = uOsmTime - B.w;
    float s = BB.x;
    vec3 C = B.xyz;
    vec3 R = CR * s;
    float ground = C.y - CY * s + 0.1;
    float pw = BB.w;
    vec3 hh = h3(aA.z * 91.7 + BB.z * 13.1);
    col = pal(BB.y, aB.w);
    if (kind < 4.5) {
      if (age > 0.0 && age < LIFE) {
        float az = hh.x * TAU;
        float el = mix(-0.45, 0.85, hh.y);
        float ce = sqrt(1.0 - el * el);
        vec3 dir = vec3(cos(az) * ce, el, sin(az) * ce);
        vec3 p0 = C + dir * R * mix(0.78, 1.06, hh.z);
        vec3 v0 = (vec3(dir.x, 0.0, dir.z) * mix(2.4, 6.0, aB.x) + vec3(0.0, mix(1.0, 3.6, aB.y), 0.0)) * pw;
        p = p0 + v0 * (1.0 - exp(-1.25 * age)) / 1.25;
        p.y -= mix(0.45, 0.75, aA.w) * age;
        float w = mix(1.6, 3.2, aB.z);
        p.xz += vec2(cos(age * w + hh.x * 20.0), sin(age * w * 0.8 + hh.y * 20.0)) * (0.08 + 0.3 * min(age, 3.0) / 3.0);
        p.xz += uBreeze * age;
        p.y = max(p.y, ground);
        a = smoothstep(0.0, 0.06, age) * (1.0 - smoothstep(LIFE - 1.8, LIFE, age));
      }
      bool clump = aA.w > 0.86;
      size = mix(0.065, 0.11, aB.x) * (clump ? 1.7 : 1.0);
      shape = clump ? 1.0 : 0.0;
      spin = age * mix(2.0, 6.0, aB.z) + hh.z * TAU;
      flip = clump ? 1.0 : cos(age * mix(3.0, 7.0, aB.y) + hh.x * 9.0);
      glow = 0.36;
    } else {
      float L = 4.2;
      if (age > 0.0 && age < L) {
        float az = hh.x * TAU;
        float rr = mix(0.2, R.x * 0.9, hh.z);
        vec3 p0 = C + vec3(cos(az) * rr, (hh.y - 0.5) * R.y * 1.2, sin(az) * rr);
        p = p0 + vec3(cos(az) * 0.5, mix(0.7, 1.4, aB.x), sin(az) * 0.5) * age * pw;
        p.x += sin(age * 2.3 + aB.y * TAU) * 0.25;
        p.z += cos(age * 2.0 + aB.z * TAU) * 0.25;
        a = smoothstep(0.0, 0.2, age) * (1.0 - smoothstep(L * 0.55, L, age)) * (0.6 + 0.4 * sin(age * 13.0 + aB.y * 30.0));
      }
      size = mix(0.08, 0.15, aB.y);
      shape = 2.0;
      add = 1.0;
      glow = 1.0;
      col = mix(col, vec3(1.0, 0.82, 0.5), 0.45);
    }
  }
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  float dist = -mvPosition.z;
  bool crownLayer = shape > 0.5 && shape < 1.5;
  a *= smoothstep(0.45, 1.1, dist) * (1.0 - smoothstep(crownLayer ? 70.0 : 40.0, crownLayer ? 90.0 : 58.0, dist));
  if (a < 0.004) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vA = 0.0;
    return;
  }
  // 远处不缩成亚像素闪烁：10 m 外每米放大 3 %（近大远小保留）
  size *= 1.0 + max(0.0, dist - 10.0) * 0.03;
  vec2 c = position.xy;
  c.x *= mix(0.3, 1.0, abs(flip));
  float cs = cos(spin);
  float sn = sin(spin);
  c = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  mvPosition.xy += c * size * 2.0;
  gl_Position = projectionMatrix * mvPosition;
  vec3 transformed = p;
  vQ = position.xy * 2.0;
  vCol = col;
  vA = a;
  vShape = shape;
  vAdd = add;
  vGlow = glow;
  // 翻到侧面那一下迎光一闪（金色光感），只白天
  vGlint = shape < 0.5 ? smoothstep(0.86, 1.0, 1.0 - abs(flip)) * (1.0 - uOsmNight) * 0.7 : 0.0;
  #include <fog_vertex>
}
`

const FRAG = /* glsl */ `
uniform float uOsmNight;
varying vec2 vQ;
varying vec3 vCol;
varying float vA;
varying float vShape;
varying float vAdd;
varying float vGlow;
varying float vGlint;
#include <fog_pars_fragment>

float floret(vec2 q, float rad) {
  float r = length(q) / rad;
  float th = atan(q.y, q.x);
  float d = r / (0.55 + 0.45 * abs(cos(2.0 * th)));
  return 1.0 - smoothstep(0.72, 0.96, d);
}

void main() {
  if (vA < 0.004) discard;
  vec2 q = vQ;
  float r = length(q);
  vec3 col = vCol;
  float cov;
  if (vShape < 0.5) {
    cov = floret(q, 1.0);
    col *= mix(0.8, 1.08, 1.0 - r * 0.6);
    col = mix(col * vec3(0.9, 0.55, 0.28), col, smoothstep(0.0, 0.24, r));
  } else if (vShape < 1.5) {
    cov = max(max(floret(q - vec2(-0.36, -0.22), 0.46), floret(q - vec2(0.34, -0.3), 0.42)),
              max(floret(q - vec2(0.0, 0.34), 0.46), max(floret(q - vec2(0.42, 0.32), 0.36), floret(q - vec2(-0.4, 0.36), 0.34))));
    col *= 0.9 + 0.18 * (q.y * 0.5 + 0.5);
  } else {
    if (r > 1.0) discard;
    cov = exp(-r * r * 4.2);
  }
  float a = vA * cov;
  if (a < 0.01) discard;
  vec3 lit;
  if (vAdd > 0.5) {
    lit = col * (0.7 + 1.3 * uOsmNight);
  } else {
    lit = col * mix(vec3(1.0, 0.97, 0.9), vec3(0.2, 0.22, 0.32), uOsmNight);
    lit += col * vGlow * (0.1 + 0.85 * uOsmNight);
    lit += vec3(1.0, 0.86, 0.55) * vGlint;
  }
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  vec3 preFog = gl_FragColor.rgb;
  #include <fog_fragment>
  // 加色（金粉）不上雾：只在近处出现，远处已按距离淡出
  if (vAdd > 0.5) gl_FragColor.rgb = preFog;
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - vAdd));
}
`

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface OsmPetalOptions {
  readonly tier: MldTier
  readonly trees: readonly OsmTreeSpot[]
}

export function createOsmPetals(o: OsmPetalOptions): OsmPetals {
  const lo = o.tier === 'mobile'
  const n = lo ? OSM_PETAL_COUNTS.mobile : OSM_PETAL_COUNTS.desktop
  const slots = lo ? OSM_BURST_SLOTS.mobile : OSM_BURST_SLOTS.desktop
  const perTree = n.fall + n.bloom + n.dust + n.gust
  const perSlot = n.burst + n.spark
  const total = perTree * o.trees.length + perSlot * slots
  const aA = new Float32Array(total * 4)
  const aB = new Float32Array(total * 4)
  const rnd = rng(0x0a5a2025)
  let k = 0
  const push = (kind: number, idx: number) => {
    aA.set([kind, idx, rnd(), rnd()], k * 4)
    aB.set([rnd(), rnd(), rnd(), rnd()], k * 4)
    k++
  }
  o.trees.forEach((_, i) => {
    for (let j = 0; j < n.fall; j++) push(0, i)
    for (let j = 0; j < n.bloom; j++) push(1, i)
    for (let j = 0; j < n.dust; j++) push(2, i)
    for (let j = 0; j < n.gust; j++) push(3, i)
  })
  for (let s = 0; s < slots; s++) {
    for (let j = 0; j < n.burst; j++) push(4, s)
    for (let j = 0; j < n.spark; j++) push(5, s)
  }

  const geo = new THREE.InstancedBufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3))
  geo.setIndex([0, 1, 2, 0, 2, 3])
  geo.setAttribute('aA', new THREE.InstancedBufferAttribute(aA, 4))
  geo.setAttribute('aB', new THREE.InstancedBufferAttribute(aB, 4))
  geo.instanceCount = total
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)

  const trees = [0, 1, 2].map(i => {
    const t = o.trees[i]
    return t ? new THREE.Vector4(t.x, t.y, t.z, t.s) : new THREE.Vector4(0, -1e4, 0, 1)
  })
  const bursts = Array.from({ length: slots }, () => new THREE.Vector4(0, -1e4, 0, -1e9))
  const burstsB = Array.from({ length: slots }, () => new THREE.Vector4(1, 0, 0, 1))
  const starts = new Float64Array(slots).fill(-1e9)
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uOsmTime: { value: 0 },
      uOsmNight: { value: 0 },
      uTrees: { value: trees },
      uSway: { value: new THREE.Vector3() },
      uTurb: { value: new THREE.Vector3() },
      uGust: { value: new THREE.Vector4(-1e4, 4, 0, 0) },
      uGustTree: { value: -1 },
      uBreeze: { value: new THREE.Vector2(Math.cos(GUST.dir), Math.sin(GUST.dir)).multiplyScalar(0.2) },
      uBurst: { value: bursts },
      uBurstB: { value: burstsB },
      uRainT: { value: new THREE.Vector3(-1e9, -1e9, -1e9) },
      uRainE: { value: new THREE.Vector3(-1e9, -1e9, -1e9) },
    },
  ])
  const mat = new THREE.ShaderMaterial({
    name: `mld-eggs-osm-petals:${o.tier}`,
    vertexShader: VERT.replace(/NB\]/g, `${slots}]`),
    fragmentShader: FRAG,
    uniforms,
    fog: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-eggs-osm-petals'
  mesh.frustumCulled = false
  mesh.renderOrder = 7
  mesh.visible = false

  const U = mat.uniforms as unknown as {
    uOsmTime: { value: number }
    uOsmNight: { value: number }
    uSway: { value: THREE.Vector3 }
    uTurb: { value: THREE.Vector3 }
    uGust: { value: THREE.Vector4 }
    uGustTree: { value: number }
    uBurst: { value: THREE.Vector4[] }
    uBurstB: { value: THREE.Vector4[] }
    uRainT: { value: THREE.Vector3 }
    uRainE: { value: THREE.Vector3 }
  }
  let clock = 0
  const live = () => {
    let c = 0
    for (let i = 0; i < slots; i++) if (clock - starts[i]! < OSM_BURST_LIFE) c++
    return c
  }

  return {
    mesh,
    instances: total,
    burst(x, yc, z, scale, palette, seed, power = 1) {
      const i = pickSlot(starts, clock)
      starts[i] = clock
      U.uBurst.value[i]!.set(x, yc, z, clock)
      U.uBurstB.value[i]!.set(scale, palette, (Math.abs(seed) % 9973) / 97, power)
    },
    rain(tree) {
      if (tree < 0 || tree > 2) return
      const T = U.uRainT.value
      const E = U.uRainE.value
      const [t, e] = rainShake(T.getComponent(tree), E.getComponent(tree), clock)
      T.setComponent(tree, t)
      E.setComponent(tree, e)
    },
    active: live,
    step(dt, night, nowSec, sway, visible) {
      clock += dt
      U.uOsmTime.value = clock
      U.uOsmNight.value = night
      U.uSway.value.set(sway[0] ?? 0, sway[1] ?? 0, sway[2] ?? 0)
      const g = gustAt(nowSec)
      const env = gustEnvelope(g, nowSec)
      if (g) {
        U.uGust.value.set(clock - (nowSec - g.t0), g.dur, g.dir, g.power)
        U.uGustTree.value = g.tree
        U.uTurb.value.set(g.tree < 0 || g.tree === 0 ? env : 0, g.tree < 0 || g.tree === 1 ? env : 0, g.tree < 0 || g.tree === 2 ? env : 0)
      } else {
        U.uGust.value.x = -1e4
        U.uTurb.value.set(0, 0, 0)
      }
      mesh.visible = visible || live() > 0
    },
    reset() {
      starts.fill(-1e9)
      for (const b of U.uBurst.value) b.set(0, -1e4, 0, -1e9)
      U.uRainT.value.set(-1e9, -1e9, -1e9)
      U.uRainE.value.set(-1e9, -1e9, -1e9)
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
