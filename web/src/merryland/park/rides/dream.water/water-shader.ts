/**
 * 梦幻水世界 DC #2 · 电影级四态光学水体系统（单 Mesh / 1 DC / 零外置贴图）。
 *
 * 通过顶点属性 `aKind` 与 `aParam` 在一次绘制调用中合批 4 种动态水体：
 *   0 = 主戏水池 + 浅水戏水坪（双层 Voronoi 焦散 + Schlick Fresnel + 太阳碎金高光 + 翻桶/入水 3D 冲击波涟漪）
 *   1 = 宝蓝 & 明黄双螺旋滑梯高速流动泡沫水膜（沿弧长 UV 奔涌 + 涡流冲刺香槟金光丝）
 *   2 = 假山 3 道常驻丝绸叠瀑 + 17 m 大水桶动态抛物线 3D 瀑布水幕（随翻桶前锋/尾锋真实下泻）
 *   3 = 8 尊鎏金海豚拱形喷泉水柱 + 北侧潮汐神坛双侧高压水炮弧（黄金潮汐秀自动冲天加高）
 */
import * as THREE from 'three'
import { WATER_ANCHORS, WATER_PALETTE, WATER_SITE } from './palette.ts'
import { blueSlide, goldSlide } from './seat.ts'
import { groundHeight } from '../../terrain.ts'

export interface WaterFluidUniformState {
  time: number
  night: number
  /** 大水桶瀑布冲泄前沿 (0..1.4) 与尾沿 (0..1.4)；二者相等时主瀑隐藏。 */
  bucketFront: number
  bucketTail: number
  /** 最近一次巨浪冲击（翻桶砸池或玩家入水）的已过秒数；> 4.5s 自动衰减。 */
  splashAge: number
  /** 冲击中心世界坐标 (x, z)。 */
  splashX: number
  splashZ: number
  /** 冲击强度 0..1.5。 */
  splashAmp: number
  /** 黄金潮汐秀强度 0..1。 */
  goldenShow: number
  /** 玩家涡流冲刺强度 0..1。 */
  boost: number
  /** 北侧潮汐神坛水炮喷射强度 0..1。 */
  padSpray: number
}

export interface WaterFluidSystem {
  readonly mesh: THREE.Mesh
  readonly triangles: number
  update(state: WaterFluidUniformState): void
  dispose(): void
}

interface FluidBuilder {
  pos: number[]
  nor: number[]
  uv: number[]
  kind: number[]
  param: number[]
  idx: number[]
}

function makeBuilder(): FluidBuilder {
  return { pos: [], nor: [], uv: [], kind: [], param: [], idx: [] }
}

function pushV(
  b: FluidBuilder,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  u: number,
  v: number,
  k: number,
  p0: number,
  p1: number,
): number {
  const id = b.pos.length / 3
  b.pos.push(x, y, z)
  b.nor.push(nx, ny, nz)
  b.uv.push(u, v)
  b.kind.push(k)
  b.param.push(p0, p1)
  return id
}

/** 同心细分圆盘（支持顶点波浪位移与径向岸线泡沫）。 */
function addDisk(
  b: FluidBuilder,
  cx: number,
  y: number,
  cz: number,
  radius: number,
  segAng: number,
  segRad: number,
  p0: number,
  p1: number,
): void {
  const base = b.pos.length / 3
  pushV(b, cx, y, cz, 0, 1, 0, 0, 0, 0, p0, p1)
  for (let r = 1; r <= segRad; r++) {
    const rn = r / segRad
    const rad = radius * rn
    for (let a = 0; a < segAng; a++) {
      const ang = (a / segAng) * Math.PI * 2
      pushV(b, cx + Math.cos(ang) * rad, y, cz + Math.sin(ang) * rad, 0, 1, 0, rn, a / segAng, 0, p0, p1)
    }
  }
  for (let a = 0; a < segAng; a++) {
    const a1 = (a + 1) % segAng
    b.idx.push(base, base + 1 + a1, base + 1 + a)
  }
  for (let r = 1; r < segRad; r++) {
    const row0 = base + 1 + (r - 1) * segAng
    const row1 = base + 1 + r * segAng
    for (let a = 0; a < segAng; a++) {
      const a1 = (a + 1) % segAng
      b.idx.push(row0 + a, row0 + a1, row1 + a1, row0 + a, row1 + a1, row1 + a)
    }
  }
}

/** 沿滑梯槽底扫掠一条微凹的贴槽高速水膜（UV.x=横宽 0..1, UV.y=弧长米数）。 */
function addSlideFilm(
  b: FluidBuilder,
  pts: readonly (readonly [number, number, number])[],
  ox: number,
  oy: number,
  oz: number,
  halfW: number,
  styleTag: number,
): void {
  const up = new THREE.Vector3(0, 1, 0)
  const v0 = new THREE.Vector3()
  const v1 = new THREE.Vector3()
  const tan = new THREE.Vector3()
  const side = new THREE.Vector3()
  const rows = pts.length
  const cols = 4 // 左槽壁微上翘 → 左底 → 右底 → 右槽壁微上翘
  const profX = [-1, -0.58, 0.58, 1]
  const profY = [0.22, 0.055, 0.055, 0.22]
  const start = b.pos.length / 3
  let arc = 0
  for (let i = 0; i < rows; i++) {
    const [px, py, pz] = pts[i]
    if (i > 0) {
      const [qx, qy, qz] = pts[i - 1]
      arc += Math.hypot(px - qx, py - qy, pz - qz)
    }
    const prev = pts[Math.max(0, i - 1)]
    const next = pts[Math.min(rows - 1, i + 1)]
    v0.set(prev[0], prev[1], prev[2])
    v1.set(next[0], next[1], next[2])
    tan.subVectors(v1, v0).normalize()
    side.crossVectors(up, tan)
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0)
    side.normalize()
    for (let c = 0; c < cols; c++) {
      const sx = profX[c] * halfW
      const sy = profY[c]
      const nx = -profX[c] * 0.22
      const ny = 0.97
      pushV(
        b,
        ox + px + side.x * sx,
        oy + py + sy,
        oz + pz + side.z * sx,
        side.x * nx,
        ny,
        side.z * nx,
        c / (cols - 1),
        arc,
        1,
        styleTag,
        i / Math.max(1, rows - 1),
      )
    }
  }
  for (let i = 0; i < rows - 1; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const r0 = start + i * cols + c
      const r1 = start + (i + 1) * cols + c
      b.idx.push(r0, r0 + 1, r1 + 1, r0, r1 + 1, r1)
    }
  }
}

/** 3D 抛物线宽幅水幕（用于 17m 大水桶主瀑及假山常驻叠瀑）。 */
function addWaterfallCurtain(
  b: FluidBuilder,
  top: readonly [number, number, number],
  bot: readonly [number, number, number],
  wTop: number,
  wBot: number,
  archBulge: number,
  segU: number,
  segV: number,
  isBucket: number,
  phase: number,
): void {
  const dx = bot[0] - top[0]
  const dz = bot[2] - top[2]
  const hLen = Math.hypot(dx, dz) || 1
  const fx = dx / hLen
  const fz = dz / hLen
  const rx = -fz
  const rz = fx
  const start = b.pos.length / 3
  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV // 0 = 顶, 1 = 底
    const width = wTop + (wBot - wTop) * v
    // 重力抛物线：水平推进略加速，竖直按 v^1.85 下坠
    const cx = top[0] + dx * Math.pow(v, 0.82)
    const cz = top[2] + dz * Math.pow(v, 0.82)
    const cy = top[1] + (bot[1] - top[1]) * Math.pow(v, 1.75)
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU // 0..1
      const s = (u - 0.5) * 2 // -1..1
      const bulge = Math.cos(s * Math.PI * 0.5) * archBulge * (0.5 + 0.5 * v)
      const x = cx + rx * s * (width * 0.5) + fx * bulge
      const z = cz + rz * s * (width * 0.5) + fz * bulge
      const nx = fx * 0.88 + rx * s * 0.4
      const nz = fz * 0.88 + rz * s * 0.4
      pushV(b, x, cy, z, nx, 0.25, nz, u, v, 2, isBucket, phase)
    }
  }
  const stride = segU + 1
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = start + iv * stride + iu
      const c = a + stride
      b.idx.push(a, a + 1, c + 1, a, c + 1, c)
    }
  }
}

/** 拱形管状喷泉水柱（8 尊海豚喷泉 + 北侧神坛水炮共用）。 */
function addFountainArc(
  b: FluidBuilder,
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  apexH: number,
  radius: number,
  segLen: number,
  segRad: number,
  jetMode: number,
  phase: number,
): void {
  const start = b.pos.length / 3
  const p = new THREE.Vector3()
  const pNext = new THREE.Vector3()
  const tan = new THREE.Vector3()
  const right = new THREE.Vector3()
  const up = new THREE.Vector3()
  const worldUp = new THREE.Vector3(0, 1, 0)
  const evalPt = (t: number, out: THREE.Vector3) => {
    out.set(
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t + Math.sin(Math.PI * t) * apexH,
      from[2] + (to[2] - from[2]) * t,
    )
  }
  for (let i = 0; i <= segLen; i++) {
    const t = i / segLen
    evalPt(t, p)
    evalPt(Math.min(1, t + 0.02), pNext)
    if (i === segLen) {
      evalPt(Math.max(0, t - 0.02), pNext)
      tan.subVectors(p, pNext).normalize()
    } else {
      tan.subVectors(pNext, p).normalize()
    }
    right.crossVectors(tan, worldUp)
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0)
    right.normalize()
    up.crossVectors(right, tan).normalize()
    // 末端微微发散成雾柱
    const r = radius * (0.78 + 0.52 * t)
    for (let j = 0; j < segRad; j++) {
      const ang = (j / segRad) * Math.PI * 2
      const ca = Math.cos(ang)
      const sa = Math.sin(ang)
      const nx = right.x * ca + up.x * sa
      const ny = right.y * ca + up.y * sa
      const nz = right.z * ca + up.z * sa
      pushV(b, p.x + nx * r, p.y + ny * r, p.z + nz * r, nx, ny, nz, j / segRad, t, 3, jetMode, phase)
    }
  }
  for (let i = 0; i < segLen; i++) {
    const r0 = start + i * segRad
    const r1 = start + (i + 1) * segRad
    for (let j = 0; j < segRad; j++) {
      const j1 = (j + 1) % segRad
      b.idx.push(r0 + j, r0 + j1, r1 + j1, r0 + j, r1 + j1, r1 + j)
    }
  }
}

const VERT_SHADER = /* glsl */ `
attribute float aKind;
attribute vec2 aParam;

uniform float uTime;
uniform float uBucketFront;
uniform float uBucketTail;
uniform float uSplashAge;
uniform vec2 uSplashPos;
uniform float uSplashAmp;
uniform float uGoldenShow;
uniform float uPadSpray;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vKind;
varying vec2 vParam;
varying float vWaveH;
varying float vFade;

#include <fog_pars_vertex>

void main() {
  vec3 p = position;
  vec3 n = normal;
  vUv = uv;
  vKind = aKind;
  vParam = aParam;
  vWaveH = 0.0;
  vFade = 1.0;

  // 0: 戏水池与浅水坪 —— 细腻微浪 + 翻桶/入水同心 3D 扩散波峰
  if (aKind < 0.5) {
    float ripple = sin(p.x * 1.45 + uTime * 2.4) * cos(p.z * 1.35 - uTime * 1.9) * 0.022;
    float dSplash = length(p.xz - uSplashPos);
    float shock = 0.0;
    if (uSplashAmp > 0.01 && uSplashAge < 4.5) {
      float waveFront = uSplashAge * 4.4;
      float ring = exp(-pow((dSplash - waveFront) * 0.95, 2.0));
      float damp = exp(-uSplashAge * 0.85) * exp(-dSplash * 0.14);
      shock = sin(dSplash * 4.8 - uSplashAge * 13.5) * (0.14 * ring + 0.055) * damp * uSplashAmp;
    }
    // 浅水坪振幅缩小避免穿透地面
    float scale = aParam.x > 0.5 ? 1.0 : 0.35;
    p.y += (ripple + shock) * scale;
    vWaveH = shock * scale;
  }
  // 2: 大水桶主瀑 —— 随 uBucketFront / uBucketTail 实时伸缩舒展，平时坍缩为 0
  else if (aKind > 1.5 && aKind < 2.5 && aParam.x > 0.5) {
    float span = max(0.0, uBucketFront - uBucketTail);
    if (span < 0.01) {
      p = vec3(p.x, -50.0, p.z);
      vFade = 0.0;
    } else {
      float head = smoothstep(uBucketFront + 0.04, uBucketFront - 0.14, uv.y);
      float tail = smoothstep(uBucketTail - 0.08, uBucketTail + 0.12, uv.y);
      vFade = head * tail;
      // 下坠波纹晃动
      float sway = sin(uv.y * 16.0 - uTime * 15.0 + uv.x * 6.0) * 0.12 * uv.y;
      p.x += sway;
      p.z += cos(uv.y * 12.0 - uTime * 12.0) * 0.08 * uv.y;
    }
  }
  // 3: 喷泉水柱 —— 黄金潮汐秀自动冲天加高；北侧神坛水炮随 uPadSpray 开关
  else if (aKind > 2.5) {
    if (aParam.x > 1.5) {
      // 北侧潮汐神坛双侧水炮
      float on = smoothstep(0.02, 0.25, uPadSpray);
      if (on < 0.01) {
        p = vec3(p.x, -50.0, p.z);
        vFade = 0.0;
      } else {
        float hBoost = sin(uv.y * 3.14159265) * (0.4 + 1.2 * uGoldenShow);
        p.y += hBoost * on;
        vFade = on;
      }
    } else {
      // 8 尊海豚喷泉：平时优雅拱泉，黄金秀冲天加高形成水穹
      float lift = sin(uv.y * 3.14159265) * (2.6 * uGoldenShow + 0.16 * sin(uTime * 3.2 + aParam.y * 6.283));
      p.y += lift;
    }
  }

  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * n);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const FRAG_SHADER = /* glsl */ `
uniform float uTime;
uniform float uNight;
uniform float uSplashAge;
uniform vec2 uSplashPos;
uniform float uSplashAmp;
uniform float uGoldenShow;
uniform float uBoost;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uFoam;
uniform vec3 uCaustic;
uniform vec3 uNightGlow;
uniform vec3 uGoldGlow;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vKind;
varying vec2 vParam;
varying float vWaveH;
varying float vFade;

#include <fog_pars_fragment>

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// 经典双层平滑 Voronoi 焦散场（移动/桌面通用，极低开销、零贴图依赖）
float voronoiEdge(vec2 x, float t) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      o = 0.5 + 0.45 * sin(t + 6.2831 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      md = min(md, d);
    }
  }
  return sqrt(md);
}

float caustics(vec2 p, float t) {
  float c1 = voronoiEdge(p * 1.15 + vec2(t * 0.18, -t * 0.12), t * 1.25);
  float c2 = voronoiEdge(p * 1.65 - vec2(t * 0.14, t * 0.21), t * 1.05 + 2.3);
  float v = min(c1, c2);
  return smoothstep(0.28, 0.78, v) * smoothstep(0.22, 0.72, c1 * 0.6 + c2 * 0.55);
}

void main() {
  if (vFade < 0.01) discard;
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 sunDir = normalize(vec3(0.45, 0.78, 0.42));

  // ── 0. 戏水池 & 浅水戏水坪（焦散 + Fresnel + 碎金高光 + 同心巨浪白沫）──
  if (vKind < 0.5) {
    bool isPool = vParam.x > 0.5;
    vec2 wp = vWorld.xz * (isPool ? 0.82 : 0.62);
    float c = caustics(wp, uTime);

    // 三向微涟漪法线
    float w1 = sin(vWorld.x * 3.1 + uTime * 2.9 + vWorld.z * 1.7);
    float w2 = cos(vWorld.x * 2.2 - vWorld.z * 3.4 - uTime * 2.3);
    float w3 = sin((vWorld.x - vWorld.z) * 5.0 + uTime * 4.1);
    vec3 N = normalize(vec3((w1 + w3 * 0.45) * 0.11, 1.0, (w2 - w3 * 0.45) * 0.11));

    // 水深梯度：中心深邃宝石蓝，外缘清澈孔雀青绿
    float radial = vUv.x;
    vec3 baseCol = mix(uDeep, uShallow, smoothstep(0.15, 0.95, radial));
    if (!isPool) baseCol = mix(uShallow, uDeep, 0.22);

    // 焦散叠加（白天高对比明亮冰青光网，夜场柔和青金荧光，黄金秀暖金流辉）
    float cSharp = pow(c, 0.72) * 1.35 + pow(c, 2.2) * 0.85;
    vec3 causticTint = mix(uCaustic, uNightGlow * 1.55, uNight * 0.72);
    causticTint = mix(causticTint, uGoldGlow * 1.45, uGoldenShow * 0.75);
    vec3 col = baseCol + causticTint * (cSharp * (isPool ? 0.68 : 0.46));

    // Schlick Fresnel 反射天光 / 夜空暖金灯火
    float ndv = max(dot(N, V), 0.0);
    float fresnel = 0.08 + 0.92 * pow(1.0 - ndv, 3.2);
    vec3 skyRefl = mix(vec3(0.80, 0.95, 1.0), vec3(0.18, 0.36, 0.56), uNight);
    skyRefl = mix(skyRefl, uGoldGlow, uGoldenShow * 0.48);
    col = mix(col, skyRefl, fresnel * (isPool ? 0.64 : 0.50));

    // 双层太阳碎金高光
    vec3 H = normalize(sunDir + V);
    float specBroad = pow(max(dot(N, H), 0.0), 22.0) * 0.42;
    float specSharp = pow(max(dot(N, H), 0.0), 110.0) * 1.45;
    vec3 specCol = mix(vec3(1.0, 0.98, 0.90), uGoldGlow, max(uNight * 0.7, uGoldenShow));
    col += specCol * (specBroad + specSharp) * (1.0 - uNight * 0.35 + uGoldenShow * 0.45);

    // 池边柔白泡沫 + 翻桶/入水同心冲击白浪环
    float edgeFoam = smoothstep(0.84, 0.985, radial) * (0.55 + 0.45 * sin(vUv.y * 44.0 + uTime * 2.5));
    float dSplash = length(vWorld.xz - uSplashPos);
    float ringFoam = 0.0;
    if (uSplashAmp > 0.01 && uSplashAge < 4.2) {
      float wf = uSplashAge * 4.4;
      float ring = exp(-pow((dSplash - wf) * 1.5, 2.0)) * exp(-uSplashAge * 0.75);
      float core = exp(-dSplash * 0.42) * exp(-uSplashAge * 1.35);
      ringFoam = clamp((ring * 1.15 + core * 0.9) * uSplashAmp, 0.0, 1.0);
    }
    float foamAmt = clamp(edgeFoam * (isPool ? 0.85 : 0.35) + ringFoam + max(0.0, vWaveH) * 5.0, 0.0, 1.0);
    col = mix(col, mix(uFoam, uGoldGlow, uGoldenShow * 0.35), foamAmt * 0.88);

    // 夜间温润翡翠发光底韵（避免夜场水池死黑）
    col += uNightGlow * (0.24 * uNight * (isPool ? 1.0 : 0.45));
    col += uGoldGlow * (0.18 * uGoldenShow * (0.4 + 0.6 * c));

    // 浅水坪外缘柔和淡出与地面无缝融合
    float alpha = isPool ? (0.82 + 0.16 * foamAmt) : (0.58 * (1.0 - smoothstep(0.86, 1.0, radial)) + 0.25 * foamAmt);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
  }
  // ── 1. 双螺旋滑梯高速流动泡沫水膜 ──
  else if (vKind < 1.5) {
    float flowV = vUv.y * 1.4 - uTime * (4.6 + 2.8 * uBoost);
    float streak1 = sin(vUv.x * 18.0 + sin(flowV * 2.2) * 1.4) * 0.5 + 0.5;
    float streak2 = sin(flowV * 5.5 + vUv.x * 9.0) * 0.5 + 0.5;
    float foam = smoothstep(0.58, 0.94, streak1 * 0.6 + streak2 * 0.55);
    float wallEdge = smoothstep(0.68, 0.98, abs(vUv.x - 0.5) * 2.0);
    vec3 tint = vParam.x < 0.5 ? mix(uShallow, uDeep, 0.32) : mix(uShallow, uGoldGlow, 0.35);
    vec3 col = mix(tint, uFoam, clamp(foam * 0.72 + wallEdge * 0.58, 0.0, 1.0));
    // 冲刺 / 黄金秀 / 夜间顺槽流金光丝
    float pulse = pow(0.5 + 0.5 * sin(vUv.y * 2.2 - uTime * 9.0), 4.0);
    float glowAmt = max(uBoost * 0.85, max(uGoldenShow * 0.75, uNight * 0.42));
    vec3 glowTint = uBoost > 0.1 || uGoldenShow > 0.1 ? uGoldGlow : uNightGlow;
    col += glowTint * (wallEdge * 0.6 + pulse * 0.45) * glowAmt;
    float alpha = clamp(0.46 + foam * 0.34 + wallEdge * 0.22 + glowAmt * 0.15, 0.0, 0.92);
    gl_FragColor = vec4(col, alpha);
  }
  // ── 2. 假山丝绸叠瀑 & 17m 大水桶抛物线瀑布水幕 ──
  else if (vKind < 2.5) {
    bool isBucket = vParam.x > 0.5;
    float speed = isBucket ? 6.8 : 2.9;
    float f1 = sin(vUv.x * 26.0 + sin(vUv.y * 9.0 - uTime * speed) * 1.2) * 0.5 + 0.5;
    float f2 = sin(vUv.y * 24.0 - uTime * (speed * 1.7) + vParam.y * 11.0) * 0.5 + 0.5;
    float silk = smoothstep(0.22, 0.88, f1 * 0.55 + f2 * 0.55);
    float sideSoft = 1.0 - smoothstep(0.62, 1.0, abs(vUv.x - 0.5) * 2.0);
    float endSoft = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y) * 0.35);
    vec3 baseCol = mix(uShallow, uFoam, 0.42 + silk * 0.52);
    // 底部撞击区更白更厚
    baseCol = mix(baseCol, uFoam, smoothstep(0.68, 1.0, vUv.y) * 0.65);
    baseCol += uNightGlow * (0.28 * uNight);
    baseCol += uGoldGlow * (0.35 * uGoldenShow * (0.5 + 0.5 * silk));
    float alpha = (isBucket ? 0.88 : 0.74) * sideSoft * endSoft * (0.58 + 0.42 * silk) * vFade;
    gl_FragColor = vec4(baseCol, clamp(alpha, 0.0, 0.95));
  }
  // ── 3. 海豚拱泉水柱 & 潮汐神坛水炮 ──
  else {
    float flow = sin(vUv.y * 28.0 - uTime * 14.0 + vParam.y * 12.0) * 0.5 + 0.5;
    float rim = pow(1.0 - max(dot(normalize(vNormal), V), 0.0), 1.8);
    vec3 col = mix(uShallow, uFoam, 0.45 + 0.42 * flow + 0.3 * rim);
    col += uNightGlow * (0.35 * uNight);
    col += uGoldGlow * (0.48 * uGoldenShow * (0.5 + 0.5 * flow));
    float tipSoft = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.85, 1.0, vUv.y) * 0.45);
    float alpha = (0.68 + 0.24 * flow) * tipSoft * vFade;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
  }

  #include <fog_fragment>
  #include <colorspace_fragment>
}
`

export function createWaterFluid(mobile: boolean): WaterFluidSystem {
  const b = makeBuilder()
  const sx = WATER_SITE.x
  const sz = WATER_SITE.z
  const sy = groundHeight(sx, sz)
  const A = WATER_ANCHORS

  // 0a. 主戏水池光学水面（覆盖旧死蓝盘 r=4.5, y=0.45）
  addDisk(b, sx + A.poolX, sy + A.poolWaterY, sz + A.poolZ, 4.66, mobile ? 18 : 28, mobile ? 3 : 6, 1, 0)
  // 0b. 浅水戏水坪微光水膜（覆盖旧纯蓝圆地坪 r=9.8, y=0.04）
  addDisk(b, sx, sy + A.plazaWaterY, sz, A.plazaR, mobile ? 18 : 30, mobile ? 2 : 3, 0, 0)

  // 1. 宝蓝 & 明黄双螺旋滑梯贴槽激流水膜
  addSlideFilm(b, blueSlide(mobile), sx, sy + 0.08, sz, 0.56, 0)
  addSlideFilm(b, goldSlide(mobile), sx, sy + 0.08, sz, 0.56, 1)

  // 2a. 17m 大水桶动态抛物线 3D 瀑布水幕（桶口 → 戏水池心，厚重宽幅更震撼）
  addWaterfallCurtain(
    b,
    [sx, sy + A.bucketY - 0.5, sz + A.bucketZ + 1.05],
    [sx + A.poolX * 0.85, sy + A.poolWaterY - 0.05, sz + A.poolZ - 0.35],
    3.4,
    5.4,
    0.95,
    mobile ? 5 : 8,
    mobile ? 8 : 14,
    1,
    0,
  )

  // 2b. 假山晶簇 3 道常驻丝绸叠瀑水帘（顺东侧礁岩泻入水坪）
  const cascades: readonly [readonly [number, number, number], readonly [number, number, number], number, number][] = [
    [[sx + 7.5, sy + 3.4, sz - 7.3], [sx + 5.7, sy + 0.09, sz - 5.9], 1.1, 1.55],
    [[sx + 7.9, sy + 2.8, sz - 3.6], [sx + 6.4, sy + 0.09, sz - 2.9], 0.95, 1.35],
    [[sx + 7.2, sy + 3.1, sz + 6.7], [sx + 5.3, sy + 0.42, sz + 6.1], 1.15, 1.6],
  ]
  cascades.forEach(([top, bot, wt, wb], i) => {
    addWaterfallCurtain(b, top, bot, wt, wb, 0.25, mobile ? 3 : 4, mobile ? 5 : 7, 0, i * 0.37)
  })

  // 3a. 8 尊鎏金海豚弧形喷泉水柱（围绕戏水池沿优雅拱向池心）
  const dolphinN = mobile ? 6 : 8
  for (let i = 0; i < dolphinN; i++) {
    const a = (i / dolphinN) * Math.PI * 2 + Math.PI / 8
    const px = sx + A.poolX + Math.cos(a) * 4.55
    const pz = sz + A.poolZ + Math.sin(a) * 4.55
    const tx = sx + A.poolX + Math.cos(a) * 0.95
    const tz = sz + A.poolZ + Math.sin(a) * 0.95
    addFountainArc(b, [px, sy + 1.05, pz], [tx, sy + A.poolWaterY, tz], 2.25, mobile ? 0.055 : 0.068, mobile ? 6 : 9, mobile ? 4 : 5, 1, i / dolphinN)
  }

  // 3b. 北侧潮汐神坛双侧高压水炮弧（平时隐藏，踩踏板或黄金秀交叉劲射）
  const padY = groundHeight(A.wetPad.x, A.wetPad.z)
  for (const side of [-1, 1] as const) {
    addFountainArc(
      b,
      [A.wetPad.x + side * 1.15, padY + 0.65, A.wetPad.z],
      [A.wetPad.x - side * 0.45, padY + 0.12, A.wetPad.z],
      2.35,
      mobile ? 0.06 : 0.075,
      mobile ? 6 : 8,
      mobile ? 4 : 5,
      2,
      side > 0 ? 0.2 : 0.7,
    )
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2))
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(b.kind, 1))
  geo.setAttribute('aParam', new THREE.Float32BufferAttribute(b.param, 2))
  geo.setIndex(b.idx)
  geo.computeBoundingSphere()

  const uniforms = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    uTime: { value: 0 },
    uNight: { value: 0 },
    uBucketFront: { value: 0 },
    uBucketTail: { value: 0 },
    uSplashAge: { value: 10 },
    uSplashPos: { value: new THREE.Vector2(sx + A.poolX, sz + A.poolZ) },
    uSplashAmp: { value: 0 },
    uGoldenShow: { value: 0 },
    uBoost: { value: 0 },
    uPadSpray: { value: 0 },
    uShallow: { value: new THREE.Color(WATER_PALETTE.waterShallow) },
    uDeep: { value: new THREE.Color(WATER_PALETTE.waterDeep) },
    uFoam: { value: new THREE.Color(WATER_PALETTE.waterFoam) },
    uCaustic: { value: new THREE.Color(WATER_PALETTE.waterCaustic) },
    uNightGlow: { value: new THREE.Color(WATER_PALETTE.waterNightGlow) },
    uGoldGlow: { value: new THREE.Color(WATER_PALETTE.waterGoldGlow) },
  }

  const mat = new THREE.ShaderMaterial({
    name: 'dream-water-fluid',
    uniforms,
    vertexShader: VERT_SHADER,
    fragmentShader: FRAG_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'dream.water-fluid'
  mesh.renderOrder = 3
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false

  return {
    mesh,
    triangles: Math.round(b.idx.length / 3),
    update(s) {
      uniforms.uTime.value = s.time
      uniforms.uNight.value = s.night
      uniforms.uBucketFront.value = s.bucketFront
      uniforms.uBucketTail.value = s.bucketTail
      uniforms.uSplashAge.value = s.splashAge
      uniforms.uSplashPos.value.set(s.splashX, s.splashZ)
      uniforms.uSplashAmp.value = s.splashAmp
      uniforms.uGoldenShow.value = s.goldenShow
      uniforms.uBoost.value = s.boost
      uniforms.uPadSpray.value = s.padSpray
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
