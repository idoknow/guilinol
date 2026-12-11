/**
 * 飞艇冲浪 W2B-2 史诗 GLSL 特效系统（严格 2 DC）：
 * 子节点 1 fxMesh —— 1 个合并 BufferGeometry（aKind/aUv/aMeta）+ 1 个透明 ShaderMaterial，
 *   同屏渲染 7 种液态奇观：火山熔岩穹膜 / 裂隙 / 翡翠瀑布帘（kind0）、西坡滑槽流光水膜（kind1）、
 *   双翼海啸落水巨浪水幕（kind2）、击水池翡翠焦散光池 + 冲击波纹环（kind3）、
 *   0 号船 V 形破浪尾流（kind4，CPU 仅维护 18 个控制点）、4 座涡流加速光环（kind5）、
 *   F 键翡翠潮汐捞网浪弧（kind6，绑船体矩阵）。
 * 子节点 2 particles —— 1 个 THREE.Points（桌面 320 / 移动 140 粒，0 △），
 *   常驻火山火星 + 火把摇曳火星 + 落水水珠 / 破浪溅沫 + 拾珠穿环星爆 + 凯旋礼花。
 * fxMesh 另挂 3 盏夜场 PointLight（火山炽红 / 水池翡翠 / 岸坡暖金，0 DC / 0 △，白天隐藏）。
 * 坐标 = 园区 root 局部（与 surfPose / route 同系）。随机全部走内置确定性 LCG，不用 全局随机数。
 */
import * as THREE from 'three'
import {MLD_SITES} from '../../../contract.ts'
import type {ModCtx} from '../../mods/host.ts'
import {rockGeo, type ParkBuild} from '../../kits/legacy.ts'
import {surfRide} from '../../lands/pacific/boats.ts'
import {trackPose} from '../../lands/pacific/track.ts'
import {rideHeightK} from '../../life/ride-phase.ts'
import {WATER_Y, groundHeight, isWaterAt} from '../../terrain.ts'
import {sample, worldOf, type RingGate, type Route} from './haul.ts'

export interface SurfVfxState {
  readonly t: number
  readonly dt: number
  readonly night: number
  readonly riding: boolean
  readonly u: number
  readonly s: number
  readonly helmLat: number
  readonly helmV: number
  readonly boost: number
  readonly fever: number
  readonly wavePulse: number
  readonly archSpray: number | null
  readonly wakeHex: number
  readonly fireworkMode: 'none' | 'jade' | 'gold' | 'royal'
  readonly rings: readonly RingGate[]
  readonly ringPassed: readonly boolean[]
}

export interface SurfVfx {
  readonly group: THREE.Group
  readonly tri: number
  burstPickup(x: number, y: number, z: number, rarity: 'normal' | 'gold' | 'relic'): void
  burstSplash(x: number, z: number, power?: number): void
  burstRing(x: number, z: number): void
  burstFirework(x: number, y: number, z: number, mode: 'jade' | 'gold' | 'royal'): void
  burstDock(x: number, y: number, z: number): void
  update(
    poseFn: (boat: number, out: THREE.Matrix4) => void,
    phaseFn: (boat: number) => number,
    state: SurfVfxState,
  ): void
  setVisible(v: boolean): void
  dispose(): void
}

const CRATER = {x: 113.4, y: 16.05, z: -6.7}
const FALLS = [
  {z: -2.0, top: 6.6},
  {z: -6.5, top: 5.8},
] as const
const DROP = {x: 94.6, z: -2.7}
const K10 = {x: 89.5, z: -1.6}
const TORCHES = [
  [118.2, 9.2],
  [118.2, 19.6],
  [110.2, 9.2],
  [110.5, 19.1],
] as const
const SPLASH_U0 = 30.1
const SPLASH_U1 = 33.8
const SPLASH_DUR = 2.45
const WAKE_N = 9

const EMBER_HEX = [0xff7a2a, 0xffa03a, 0xffd08a]
const DROP_HEX = [0xdff4ff, 0xbfe9f5]
const FW_HEX: Record<'jade' | 'gold' | 'royal', readonly number[]> = {
  jade: [0x2fa58a, 0x8fd8b8, 0xeafff4],
  gold: [0xffc94a, 0xff9a3a, 0xfff2c8],
  royal: [0xe02a2a, 0xffc94a, 0x2fa58a, 0xf4efe6],
}

/** 确定性 LCG（视觉随机，不走 simRandom，也不碰 全局随机数）。 */
function makeRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

type V3 = [number, number, number]
type V4 = [number, number, number, number]

/** 非索引合并网格收集器：position + aKind + aUv + aMeta。 */
class FxBuf {
  readonly pos: number[] = []
  readonly kind: number[] = []
  readonly uv: number[] = []
  readonly meta: number[] = []
  vert(p: V3, k: number, u: number, v: number, m: V4): void {
    this.pos.push(p[0], p[1], p[2])
    this.kind.push(k)
    this.uv.push(u, v)
    this.meta.push(m[0], m[1], m[2], m[3])
  }
  tri(a: V3, b: V3, c: V3, k: number, ua: [number, number], ub: [number, number], uc: [number, number], m: V4): void {
    this.vert(a, k, ua[0], ua[1], m)
    this.vert(b, k, ub[0], ub[1], m)
    this.vert(c, k, uc[0], uc[1], m)
  }
  quad(
    a: V3,
    b: V3,
    c: V3,
    d: V3,
    k: number,
    uvs: [[number, number], [number, number], [number, number], [number, number]],
    m: V4,
  ): void {
    this.tri(a, b, c, k, uvs[0], uvs[1], uvs[2], m)
    this.tri(a, c, d, k, uvs[0], uvs[2], uvs[3], m)
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.kind, 1))
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('aMeta', new THREE.Float32BufferAttribute(this.meta, 4))
    return g
  }
}

const FX_VERT = /* glsl */ `
attribute float aKind;
attribute vec2 aUv;
attribute vec4 aMeta;
uniform float uTime;
uniform float uSplashT;
uniform float uWavePulse;
uniform vec4 uRingState;
uniform mat4 uBoatMat;
varying float vKind;
varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vWorld;
varying float vFade;
void main() {
  vKind = aKind;
  vUv = aUv;
  vMeta = aMeta;
  vec3 p = position;
  float fade = 1.0;
  if (aKind > 1.5 && aKind < 2.5) {
    float rise = smoothstep(0.0, 0.05, uSplashT);
    float fall = 1.0 - smoothstep(0.42, 1.0, uSplashT);
    float h = rise * fall;
    float curl = sin(clamp(uSplashT / 0.42, 0.0, 1.0) * 3.14159265);
    p.y = (${WATER_Y.toFixed(3)}) + (position.y - (${WATER_Y.toFixed(3)})) * h;
    p.xz += aMeta.zw * curl * aUv.y * aUv.y * 1.25;
    fade = h;
  } else if (aKind > 2.5 && aKind < 3.5 && aMeta.x > 0.5) {
    float rt = clamp(uSplashT * 1.5 - aMeta.y, 0.0, 1.0);
    float r = mix(0.4, 8.5, rt);
    p.xz = aMeta.zw + (position.xz - aMeta.zw) * r;
    fade = (1.0 - rt) * step(0.001, rt);
  } else if (aKind > 4.5 && aKind < 5.5) {
    float pr = aMeta.x < 0.5 ? uRingState.x : (aMeta.x < 1.5 ? uRingState.y : (aMeta.x < 2.5 ? uRingState.z : uRingState.w));
    vec3 c = aMeta.yzw;
    p = c + (position - c) * (1.0 + pr * 0.9);
    fade = 1.0 - pr;
  } else if (aKind > 5.5) {
    float sc = uWavePulse > 0.001 ? (0.5 + 0.9 * (1.0 - uWavePulse)) : 0.0;
    vec3 lp = vec3(position.x * sc, position.y, position.z * sc);
    p = (uBoatMat * vec4(lp, 1.0)).xyz;
    fade = uWavePulse;
  }
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vFade = fade;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
}
`

const FX_FRAG = /* glsl */ `
uniform float uTime;
uniform float uNight;
uniform float uVolcanoPulse;
uniform float uBoost;
uniform float uFever;
uniform float uHelmV;
uniform float uWakeFade;
uniform vec3 uWakeColor;
varying float vKind;
varying vec2 vUv;
varying vec4 vMeta;
varying vec3 vWorld;
varying float vFade;
float h21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec3 col = vec3(1.0);
  float a = 0.0;
  float t = uTime;
  if (vKind < 0.5) {
    if (vMeta.x < 0.5) {
      float n = vnoise(vUv * 6.0 + vec2(t * 0.25, -t * 0.18));
      float n2 = vnoise(vUv * 13.0 - vec2(t * 0.4, t * 0.3));
      float heat = clamp(n * 0.65 + n2 * 0.5, 0.0, 1.0) * uVolcanoPulse;
      col = mix(vec3(0.35, 0.05, 0.02), vec3(1.0, 0.32, 0.06), heat);
      col = mix(col, vec3(1.0, 0.8, 0.3), smoothstep(0.75, 1.05, heat));
      float rim = 1.0 - smoothstep(0.32, 0.5, length(vUv - 0.5));
      a = 0.85 * rim;
    } else if (vMeta.x < 1.5) {
      float flow = vnoise(vec2(vUv.x * 3.0, vUv.y * 7.0 + t * 0.9) + vMeta.y * 7.0);
      float heat = clamp(flow * 1.15, 0.0, 1.0) * uVolcanoPulse;
      col = mix(vec3(0.68, 0.06, 0.01), vec3(1.45, 0.36, 0.04), heat);
      col = mix(col, vec3(1.85, 0.96, 0.20), smoothstep(0.75, 1.05, heat));
      col *= 1.0 + 0.25 * uNight;
      float edge = 1.0 - abs(vUv.x * 2.0 - 1.0);
      a = 0.88 * smoothstep(0.0, 0.32, edge);
    } else if (vMeta.x < 2.5) {
      float streak = vnoise(vec2(vUv.x * 9.0, vUv.y * 4.0 + t * 2.6) + vMeta.y * 3.0);
      float streak2 = vnoise(vec2(vUv.x * 17.0, vUv.y * 9.0 + t * 4.2));
      float foam = clamp(streak * 0.65 + streak2 * 0.45, 0.0, 1.0);
      vec3 dayF = mix(vec3(0.08, 0.56, 0.48), vec3(0.74, 0.95, 0.90), foam * 0.78);
      vec3 nightF = mix(vec3(0.03, 0.38, 0.32), vec3(0.16, 0.88, 0.74), foam * 0.85);
      col = mix(dayF, nightF, uNight);
      float edge = 1.0 - abs(vUv.x * 2.0 - 1.0);
      float foot = smoothstep(0.18, 0.0, vUv.y);
      a = clamp((0.36 + 0.30 * foam + 0.16 * foot) * smoothstep(0.0, 0.22, edge), 0.0, 0.74);
    } else if (vMeta.x < 3.5) {
      float rr = length(vUv - 0.5) * 2.0;
      float foam = vnoise(vUv * 9.0 + vec2(t * 0.8, -t * 0.6));
      float ring = smoothstep(1.0, 0.55, rr) * smoothstep(0.1, 0.4, rr);
      col = mix(vec3(0.14, 0.68, 0.58), vec3(0.82, 0.96, 0.94), foam * 0.7);
      col = mix(col, vec3(0.12, 0.76, 0.64), uNight * 0.55);
      a = (0.28 + 0.24 * foam) * ring;
    } else {
      float flame = vnoise(vec2(vUv.x * 6.0, vUv.y * 4.0 - t * 2.2));
      float flame2 = vnoise(vec2(vUv.x * 13.0 + 5.0, vUv.y * 8.0 - t * 3.6));
      float heat = clamp(flame * 0.68 + flame2 * 0.45, 0.0, 1.0) * uVolcanoPulse;
      col = mix(vec3(0.72, 0.08, 0.01), vec3(1.55, 0.40, 0.05), heat);
      col = mix(col, vec3(1.90, 1.05, 0.24), smoothstep(0.78, 1.1, heat));
      col *= 1.0 + 0.28 * uNight;
      float edge = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
      float tip = 1.0 - smoothstep(0.45, 1.0, vUv.y);
      a = clamp((0.48 + 0.34 * heat) * edge * tip, 0.0, 0.85);
    }
  } else if (vKind < 1.5) {
    float flow = vnoise(vec2(vUv.x * 5.0, vUv.y * 10.0 + t * 3.4));
    float ribbon = smoothstep(0.55, 0.85, vnoise(vec2(vUv.x * 3.0 + 4.0, vUv.y * 6.0 + t * 2.2)));
    vec3 day1 = mix(vec3(0.16, 0.56, 0.62), vec3(0.84, 0.96, 0.96), flow * 0.75);
    day1 = mix(day1, vec3(0.96, 0.99, 1.0), ribbon * 0.55);
    float edge = smoothstep(0.14, 0.0, min(vUv.x, 1.0 - vUv.x));
    vec3 night1 = mix(vec3(0.03, 0.26, 0.28), vec3(0.16, 0.82, 0.72), edge * 0.8 + ribbon * 0.35);
    col = mix(day1, night1, uNight);
    a = clamp(0.42 + 0.22 * flow + 0.16 * ribbon, 0.0, 0.74);
  } else if (vKind < 2.5) {
    vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)) + vec3(0.0, 1e-6, 0.0));
    vec3 vdir = normalize(cameraPosition - vWorld);
    float fres = pow(1.0 - abs(dot(n, vdir)), 2.0);
    float foam = vnoise(vec2(vUv.x * 8.0, vUv.y * 5.0 - t * 1.6));
    float foam2 = vnoise(vec2(vUv.x * 16.0 + 3.0, vUv.y * 11.0 - t * 2.8));
    float f = clamp(foam * 0.58 + foam2 * 0.50, 0.0, 1.0);
    vec3 day = mix(vec3(0.12, 0.56, 0.54), vec3(0.92, 0.98, 0.98), f * 0.84);
    vec3 night = mix(vec3(0.04, 0.36, 0.34), vec3(0.24, 0.82, 0.72), f * 0.88);
    col = mix(day, night, uNight);
    col += fres * mix(vec3(0.12, 0.20, 0.18), vec3(0.08, 0.32, 0.28), uNight);
    float bow = smoothstep(0.55, 0.9, vUv.y) * (1.0 - uNight);
    col += bow * 0.08 * vec3(0.9 + 0.1 * sin(vUv.x * 20.0), 0.9 + 0.1 * sin(vUv.x * 20.0 + 2.1), 0.9 + 0.1 * sin(vUv.x * 20.0 + 4.2));
    float edge = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
    float topFade = 1.0 - smoothstep(0.72, 1.0, vUv.y) * 0.45;
    float aDay = clamp((0.34 + 0.34 * f + 0.14 * fres) * edge * smoothstep(0.0, 0.08, vUv.y) * topFade, 0.0, 0.72);
    float aNight = clamp((0.38 + 0.32 * f) * edge * smoothstep(0.0, 0.08, vUv.y) * topFade, 0.0, 0.70);
    a = mix(aDay, aNight, uNight);
  } else if (vKind < 3.5) {
    if (vMeta.x < 0.5) {
      vec2 p = vUv * 14.0;
      float c1 = vnoise(p + vec2(t * 0.35, t * 0.22));
      float c2 = vnoise(p * 1.7 - vec2(t * 0.28, t * 0.4));
      float ca = pow(clamp(1.0 - abs(c1 - c2) * 2.2, 0.0, 1.0), 3.0);
      float rim = 1.0 - smoothstep(0.36, 0.5, length(vUv - 0.5));
      vec3 day3 = mix(vec3(0.10, 0.54, 0.48), vec3(0.38, 0.86, 0.76), ca);
      vec3 night3 = mix(vec3(0.03, 0.36, 0.32), vec3(0.12, 0.86, 0.72), ca);
      col = mix(day3, night3, uNight);
      a = mix((0.20 + 0.18 * ca) * rim, (0.48 + 0.24 * ca) * rim, uNight);
    } else {
      float band = 1.0 - abs(vUv.x * 2.0 - 1.0);
      col = vec3(0.84, 0.96, 0.94);
      a = 0.52 * smoothstep(0.0, 0.4, band);
    }
  } else if (vKind < 4.5) {
    float foam = vnoise(vec2(vUv.x * 6.0, vUv.y * 9.0 - t * 2.4));
    float feather = 1.0 - vUv.y;
    float side = uHelmV * (vUv.x - 0.5);
    float churn = clamp(foam + max(0.0, side) * 0.8, 0.0, 1.0);
    float glow = clamp(uBoost + uFever, 0.0, 1.0);
    col = mix(vec3(0.88, 0.96, 0.98), uWakeColor, glow * 0.65);
    col = mix(col * 0.72, col, churn);
    float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
    a = clamp((0.52 + 0.26 * churn) * feather * edge, 0.0, 0.78) * uWakeFade;
  } else if (vKind < 5.5) {
    float ang = vUv.x * 6.2831853;
    float spin = 0.5 + 0.5 * sin(ang * 3.0 - t * 4.2);
    col = mix(vec3(0.08, 0.68, 0.56), vec3(1.18, 0.78, 0.16), spin);
    col = mix(col, vec3(1.25, 0.88, 0.28), uNight * 0.25);
    a = 0.68 + 0.18 * spin;
  } else {
    float rad = vUv.x;
    float shimmer = vnoise(vec2(vUv.y * 8.0, rad * 4.0 - t * 3.0));
    col = mix(vec3(0.2, 0.75, 0.6), vec3(0.85, 1.0, 0.9), shimmer);
    col = mix(col, vec3(1.0, 0.85, 0.45), 0.25);
    a = (1.0 - rad * 0.7) * 0.55;
  }
  a *= vFade;
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const PT_VERT = /* glsl */ `
attribute float aSize;
attribute float aKind;
attribute vec3 aColor;
attribute float aPhase;
uniform float uScale;
uniform float uTime;
varying vec3 vColor;
varying float vKind;
varying float vTw;
void main() {
  vColor = aColor;
  vKind = aKind;
  vTw = 0.8 + 0.2 * sin(uTime * 3.4 + aPhase * 6.2831853);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uScale / max(1.2, -mv.z), 0.0, 96.0);
}
`

const PT_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vKind;
varying float vTw;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(uv, uv);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);
  float a;
  vec3 col = vColor;
  if (vKind < 0.5) {
    float core = exp(-r2 * 7.0);
    float halo = pow(max(0.0, 1.0 - r), 2.8);
    a = clamp((halo * 0.5 + core * 0.75) * vTw, 0.0, 0.95);
    col = mix(col, vec3(1.0, 0.95, 0.8), core * 0.35);
  } else if (vKind < 1.5) {
    float body = 1.0 - smoothstep(0.55, 0.95, r);
    vec2 sp = uv - vec2(-0.3, -0.3);
    float spec = exp(-dot(sp, sp) * 22.0);
    a = clamp(body * 0.55 + spec * 0.6, 0.0, 0.9);
    col = mix(col, vec3(1.0), spec * 0.7);
  } else if (vKind < 2.5) {
    float core = exp(-r2 * 8.0);
    float cross = exp(-abs(uv.x) * 7.0) + exp(-abs(uv.y) * 7.0);
    a = clamp(core * 0.8 + cross * 0.22 * (1.0 - r), 0.0, 0.95) * vTw;
    col = mix(col, vec3(1.0, 0.98, 0.9), core * 0.4);
  } else {
    float core = exp(-r2 * 6.0);
    float halo = pow(max(0.0, 1.0 - r), 2.2);
    a = clamp((core * 0.75 + halo * 0.4) * vTw, 0.0, 0.95);
    col = mix(col, vec3(1.0, 0.96, 0.85), core * 0.3);
  }
  gl_FragColor = vec4(col * a, 1.0);
  #include <colorspace_fragment>
}
`

/** 真实灰岩体（与 boats.ts surfRock 同参同种子重建）：裂隙 / 瀑布逐顶点贴面用。 */
interface RockBody {
  pos: Float32Array
  ox: number
  oz: number
}

function surfRocks(mobile: boolean): RockBody[] {
  const s = MLD_SITES.surfRock
  const top = groundHeight(108.6, -3.3) + 8 * rideHeightK('surfPool')
  const d = mobile ? 1 : 2
  const specs: [number, number, number, number, number, number, number][] = [
    [d, 31, 6.6, top - 0.9, 6.2, s.x - 1.6, s.z + 0.6],
    [d, 37, 4.0, top + 4.5, 3.8, s.x + 2.4, s.z - 2.2],
  ]
  if (!mobile) {
    specs.push([1, 41, 3.2, 2.6, 3.0, s.x + 4.2, s.z + 3.0], [1, 43, 2.6, 2.0, 2.4, s.x - 5.4, s.z - 3.6])
  }
  return specs.map(([det, seed, sx, sy, sz, ox, oz]) => {
    const g = rockGeo(det, seed, sx, sy, sz)
    const pos = g.getAttribute('position').array as Float32Array
    g.dispose()
    return {pos, ox, oz}
  })
}

/** (x, z) 处最高岩面点 + 该面法线（朝上）；不在任何岩体上返回 null。 */
function rockTop(rocks: RockBody[], x: number, z: number): {y: number; nx: number; ny: number; nz: number} | null {
  let best: {y: number; nx: number; ny: number; nz: number} | null = null
  for (const r of rocks) {
    const P = r.pos
    for (let i = 0; i < P.length; i += 9) {
      const ax = P[i] + r.ox
      const az = P[i + 2] + r.oz
      const bx = P[i + 3] + r.ox
      const bz = P[i + 5] + r.oz
      const cx = P[i + 6] + r.ox
      const cz = P[i + 8] + r.oz
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
      if (Math.abs(det) < 1e-9) continue
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det
      const l3 = 1 - l1 - l2
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue
      const y = l1 * P[i + 1] + l2 * P[i + 4] + l3 * P[i + 7]
      if (best && y <= best.y) continue
      const ux = bx - ax
      const uy = P[i + 4] - P[i + 1]
      const uz = bz - az
      const vx = cx - ax
      const vy = P[i + 7] - P[i + 1]
      const vz = cz - az
      let nx = uy * vz - uz * vy
      let ny = uz * vx - ux * vz
      let nz = ux * vy - uy * vx
      const nl = Math.hypot(nx, ny, nz) || 1
      nx /= nl
      ny /= nl
      nz /= nl
      if (ny < 0) {
        nx = -nx
        ny = -ny
        nz = -nz
      }
      best = {y, nx, ny, nz}
    }
  }
  return best
}

/** 从 (fromX, y, z) 向西 (-x) 水平射线打到的最西岩面 x；打不到返回 null。 */
function rockWestX(rocks: RockBody[], y: number, z: number, fromX: number): number | null {
  let best: number | null = null
  for (const r of rocks) {
    const P = r.pos
    for (let i = 0; i < P.length; i += 9) {
      const ay = P[i + 1]
      const az = P[i + 2] + r.oz
      const by = P[i + 4]
      const bz = P[i + 5] + r.oz
      const cy = P[i + 7]
      const cz = P[i + 8] + r.oz
      const det = (by - cy) * (az - cz) + (cz - bz) * (ay - cy)
      if (Math.abs(det) < 1e-9) continue
      const l1 = ((by - cy) * (z - cz) + (cz - bz) * (y - cy)) / det
      const l2 = ((cy - ay) * (z - cz) + (az - cz) * (y - cy)) / det
      const l3 = 1 - l1 - l2
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue
      const x = l1 * (P[i] + r.ox) + l2 * (P[i + 3] + r.ox) + l3 * (P[i + 6] + r.ox)
      if (x < fromX && (best === null || x < best)) best = x
    }
  }
  return best
}

function buildFxGeometry(
  route: Route,
  rings: readonly RingGate[],
  mobile: boolean,
): {geo: THREE.BufferGeometry; wakeStart: number; wakeMap: number[]; craterY: number} {
  const b = new FxBuf()
  const M = new THREE.Matrix4()
  const P = new THREE.Vector3()

  const rocks = surfRocks(mobile)
  const rockCX = MLD_SITES.surfRock.x - 1.6
  // 桌面尖峰实测顶面 16.00，穹膜 16.05 露出岩口；移动档岩体更矮，按实测峰顶 +0.05 贴合不悬空
  let spireTop = 0
  for (let i = 1; i < rocks[1].pos.length; i += 3) spireTop = Math.max(spireTop, rocks[1].pos[i])
  const craterY = mobile ? spireTop + 0.05 : CRATER.y

  // ── kind0 · 火山口熔岩穹膜（峰顶岩口之上）+ 高温溢流环 ──
  const domeSeg = mobile ? 8 : 12
  for (let i = 0; i < domeSeg; i++) {
    const a0 = (i / domeSeg) * Math.PI * 2
    const a1 = ((i + 1) / domeSeg) * Math.PI * 2
    const c: V3 = [CRATER.x, craterY + 0.18, CRATER.z]
    const r0: V3 = [CRATER.x + Math.cos(a0) * 1.25, craterY, CRATER.z + Math.sin(a0) * 1.25]
    const r1: V3 = [CRATER.x + Math.cos(a1) * 1.25, craterY, CRATER.z + Math.sin(a1) * 1.25]
    b.tri(
      c,
      r0,
      r1,
      0,
      [0.5, 0.5],
      [Math.cos(a0) * 0.5 + 0.5, Math.sin(a0) * 0.5 + 0.5],
      [Math.cos(a1) * 0.5 + 0.5, Math.sin(a1) * 0.5 + 0.5],
      [0, 0, 0, 0],
    )
  }
  for (let i = 0; i < domeSeg; i++) {
    const a0 = (i / domeSeg) * Math.PI * 2
    const a1 = ((i + 1) / domeSeg) * Math.PI * 2
    const pt = (a: number, rr: number, dy: number): V3 => [
      CRATER.x + Math.cos(a) * rr,
      craterY + dy,
      CRATER.z + Math.sin(a) * rr,
    ]
    const v0 = i / domeSeg
    const v1 = (i + 1) / domeSeg
    b.quad(
      pt(a0, 1.2, 0.06),
      pt(a0, 1.8, 0.01),
      pt(a1, 1.8, 0.01),
      pt(a1, 1.2, 0.06),
      0,
      [
        [0, v0],
        [1, v0],
        [1, v1],
        [0, v1],
      ],
      [1, 0, 0, 0],
    )
  }
  // ── kind0 · 火山口 2 片正交弧形垂直熔岩光幕（craterY → +3.6m，地面仰望可见炽红翻涌）──
  const crownCols = mobile ? 5 : 8
  const crownRows = mobile ? 1 : 2
  for (let plane = 0; plane < 2; plane++) {
    const cpt = (a: number, h: number): V3 => {
      const ca = Math.cos(a) * 1.25
      const sa = Math.sin(a) * 0.4
      return plane === 0
        ? [CRATER.x + ca, craterY + 0.05 + 3.55 * h, CRATER.z + sa]
        : [CRATER.x + sa, craterY + 0.05 + 3.55 * h, CRATER.z + ca]
    }
    for (let i = 0; i < crownCols; i++) {
      for (let j = 0; j < crownRows; j++) {
        const a0 = (i / crownCols) * Math.PI
        const a1 = ((i + 1) / crownCols) * Math.PI
        const h0 = j / crownRows
        const h1 = (j + 1) / crownRows
        b.quad(
          cpt(a0, h0),
          cpt(a1, h0),
          cpt(a1, h1),
          cpt(a0, h1),
          0,
          [
            [i / crownCols, h0],
            [(i + 1) / crownCols, h0],
            [(i + 1) / crownCols, h1],
            [i / crownCols, h1],
          ],
          [4, plane, 0, 0],
        )
      }
    }
  }
  // ── kind0 · 3 条宽幅岩浆河：沿西 / 西南坡真实岩面逐顶点外偏 0.36，下沿收在山脚地面上 0.3 ──
  const cracks = [
    {x0: 112.3, z0: -5.6, x1: 102.6, z1: -3.0},
    {x0: 112.0, z0: -7.2, x1: 102.9, z1: -6.2},
    {x0: 112.8, z0: -8.0, x1: 104.0, z1: -10.8},
  ]
  const crackSeg = mobile ? 4 : 6
  cracks.forEach((c, ci) => {
    const dx = c.x1 - c.x0
    const dz = c.z1 - c.z0
    const len = Math.hypot(dx, dz) || 1
    const px = -dz / len
    const pz = dx / len
    for (let i = 0; i < crackSeg; i++) {
      const t0 = i / crackSeg
      const t1 = (i + 1) / crackSeg
      const pt = (t: number, side: number): V3 => {
        const x = c.x0 + dx * t + px * side * 0.68
        const z = c.z0 + dz * t + pz * side * 0.68
        const foot = groundHeight(x, z) + 0.3
        const hit = rockTop(rocks, x, z)
        if (hit && hit.y + hit.ny * 0.36 > foot) {
          const vx = x + hit.nx * 0.36
          const vz = z + hit.nz * 0.36
          let vy = hit.y + hit.ny * 0.36
          // 粗棱面法线外偏后可能落到相邻更高棱面下方：按落点岩面再校一次
          const over = rockTop(rocks, vx, vz)
          if (over && vy < over.y + 0.12) vy = over.y + 0.36
          return [vx, vy, vz]
        }
        return [x, foot, z]
      }
      b.quad(
        pt(t0, -1),
        pt(t0, 1),
        pt(t1, 1),
        pt(t1, -1),
        0,
        [
          [0, t0],
          [1, t0],
          [1, t1],
          [0, t1],
        ],
        [1, ci, 0, 0],
      )
    }
  })
  // ── kind0 · 西坡双道翡翠瀑布：锚点西向射线贴真实崖面破崖而出，帘面逐行贴坡流到坡脚 ──
  const fallCols = mobile ? 3 : 4
  const fallRows = mobile ? 4 : 6
  const haloSeg = mobile ? 8 : 12
  FALLS.forEach((f, fi) => {
    const cols: {z: number; footX: number; bottom: number}[] = []
    for (let i = 0; i <= fallCols; i++) {
      const z = f.z - 1.7 + (3.4 * i) / fallCols
      const footX = (rockWestX(rocks, 0.25, z, rockCX) ?? 103.5) - 0.1
      const bottom = isWaterAt(footX, z) ? WATER_Y - 0.02 : Math.max(WATER_Y, groundHeight(footX, z)) + 0.02
      cols.push({z, footX, bottom})
    }
    const grid: V3[][] = cols.map(c => {
      const row: V3[] = []
      for (let j = 0; j <= fallRows; j++) {
        const v = j / fallRows
        const y = c.bottom + (f.top - c.bottom) * v
        const x = (rockWestX(rocks, y, c.z, rockCX) ?? c.footX) - 0.1 - 0.1 * Math.sin(v * Math.PI)
        row.push([x, y, c.z])
      }
      return row
    })
    for (let i = 0; i < fallCols; i++) {
      for (let j = 0; j < fallRows; j++) {
        const u0 = i / fallCols
        const u1 = (i + 1) / fallCols
        const v0 = j / fallRows
        const v1 = (j + 1) / fallRows
        b.quad(
          grid[i][j],
          grid[i + 1][j],
          grid[i + 1][j + 1],
          grid[i][j + 1],
          0,
          [
            [u0, v0],
            [u1, v0],
            [u1, v1],
            [u0, v1],
          ],
          [2, fi, 0, 0],
        )
      }
    }
    // 落点翡翠溅沫光环（坡脚地面上）
    const hx = cols.reduce((s, c) => s + c.footX, 0) / cols.length - 0.3
    const hy = cols.reduce((s, c) => s + c.bottom, 0) / cols.length + 0.02
    for (let i = 0; i < haloSeg; i++) {
      const a0 = (i / haloSeg) * Math.PI * 2
      const a1 = ((i + 1) / haloSeg) * Math.PI * 2
      const c: V3 = [hx, hy, f.z]
      const r0: V3 = [hx + Math.cos(a0) * 2.4, hy, f.z + Math.sin(a0) * 2.4]
      const r1: V3 = [hx + Math.cos(a1) * 2.4, hy, f.z + Math.sin(a1) * 2.4]
      b.tri(
        c,
        r0,
        r1,
        0,
        [0.5, 0.5],
        [Math.cos(a0) * 0.5 + 0.5, Math.sin(a0) * 0.5 + 0.5],
        [Math.cos(a1) * 0.5 + 0.5, Math.sin(a1) * 0.5 + 0.5],
        [3, fi, 0, 0],
      )
    }
  })

  // ── kind1 · 西坡俯冲滑槽流光水膜：surfRide 真轨 d=0.1 致密采样（高加速段加密），贴蓝槽底上方 0.09 ──
  const sinkBuild = (): ParkBuild => {
    const p: unknown = new Proxy(() => {}, {
      get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : p),
      apply: () => p,
    })
    return p as ParkBuild
  }
  const sf = surfRide(sinkBuild(), !mobile)
  const spans: [number, number, number][] = mobile
    ? [
        [27.5, 28.4, 2],
        [28.4, 30.5, 11],
        [30.5, 30.6, 1],
      ]
    : [
        [27.5, 28.4, 4],
        [28.4, 30.5, 22],
        [30.5, 30.6, 2],
      ]
  const chuteUs: number[] = [27.5]
  for (const [a, bb, n] of spans) for (let k = 1; k <= n; k++) chuteUs.push(a + ((bb - a) * k) / n)
  const chuteN = chuteUs.length - 1
  const chutePts: [V3, V3][] = []
  for (const u of chuteUs) {
    trackPose(sf.tr, sf.s(u), M, 0, 0, 0.1)
    const side = (sx: number): V3 => {
      P.set(sx, 0.14, 0).applyMatrix4(M)
      return [P.x, P.y, P.z]
    }
    chutePts.push([side(-0.975), side(0.975)])
  }
  for (let i = 0; i < chuteN; i++) {
    const v0 = i / chuteN
    const v1 = (i + 1) / chuteN
    b.quad(
      chutePts[i][0],
      chutePts[i][1],
      chutePts[i + 1][1],
      chutePts[i + 1][0],
      1,
      [
        [0, v0],
        [1, v0],
        [1, v1],
        [0, v1],
      ],
      [0, 0, 0, 0],
    )
  }

  // ── kind2 · 双翼海啸落水巨浪水幕（K9 → K10 落水区，外翼 13.8 / 内层白沫 10.5 / 中央浪冠 14.8，翼展 18.4）──
  let fx = K10.x - DROP.x
  let fz = K10.z - DROP.z
  const fl = Math.hypot(fx, fz) || 1
  fx /= fl
  fz /= fl
  const rx = -fz
  const rz = fx
  const cx = (DROP.x + K10.x) / 2
  const cz = (DROP.z + K10.z) / 2
  const wallCols = mobile ? 4 : 6
  const wallRows = mobile ? 3 : 4
  const layers = mobile ? 1 : 2
  for (const side of [-1, 1]) {
    for (let layer = 0; layer < layers; layer++) {
      const shrink = layer === 0 ? 1 : 0.8
      const pt = (t: number, h: number): V3 => {
        // V 字双翼外分展翅（中央留空让后方 16m 火山熔岩冠与 3 条岩浆河霸气露脸，绝不白幕遮死！）
        const hMax = layer === 0 ? 5.8 + 2.4 * Math.sin(t * Math.PI * 0.75) : 4.6
        const lat = side * (2.0 + 5.2 * t) * shrink
        const fwd = -1.8 * t * t + layer * 0.5
        return [cx + rx * lat + fx * fwd, WATER_Y + hMax * h, cz + rz * lat + fz * fwd]
      }
      for (let i = 0; i < wallCols; i++) {
        for (let j = 0; j < wallRows; j++) {
          const t0 = i / wallCols
          const t1 = (i + 1) / wallCols
          const h0 = j / wallRows
          const h1 = (j + 1) / wallRows
          b.quad(
            pt(t0, h0),
            pt(t1, h0),
            pt(t1, h1),
            pt(t0, h1),
            2,
            [
              [t0, h0],
              [t1, h0],
              [t1, h1],
              [t0, h1],
            ],
            [side, layer, rx * side, rz * side],
          )
        }
      }
    }
  }

  // ── kind3 · 击水池翡翠焦散光池 ──
  const pool = MLD_SITES.surfPool
  const poolSeg = mobile ? 16 : 24
  for (let i = 0; i < poolSeg; i++) {
    const a0 = (i / poolSeg) * Math.PI * 2
    const a1 = ((i + 1) / poolSeg) * Math.PI * 2
    const c: V3 = [pool.x, WATER_Y + 0.03, pool.z]
    const r0: V3 = [pool.x + Math.cos(a0) * pool.r, WATER_Y + 0.03, pool.z + Math.sin(a0) * pool.r]
    const r1: V3 = [pool.x + Math.cos(a1) * pool.r, WATER_Y + 0.03, pool.z + Math.sin(a1) * pool.r]
    b.tri(
      c,
      r0,
      r1,
      3,
      [0.5, 0.5],
      [Math.cos(a0) * 0.5 + 0.5, Math.sin(a0) * 0.5 + 0.5],
      [Math.cos(a1) * 0.5 + 0.5, Math.sin(a1) * 0.5 + 0.5],
      [0, 0, 0, 0],
    )
  }
  // ── kind3 · 2 道冲击扩散波纹环（单位环，顶点着色器按 uSplashT 扩张）──
  const ringSeg = mobile ? 16 : 24
  for (let ri = 0; ri < 2; ri++) {
    for (let i = 0; i < ringSeg; i++) {
      const a0 = (i / ringSeg) * Math.PI * 2
      const a1 = ((i + 1) / ringSeg) * Math.PI * 2
      const pt = (a: number, rr: number): V3 => [DROP.x + Math.cos(a) * rr, WATER_Y + 0.05, DROP.z + Math.sin(a) * rr]
      b.quad(
        pt(a0, 0.94),
        pt(a0, 1),
        pt(a1, 1),
        pt(a1, 0.94),
        3,
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        [ri + 1, ri * 0.25, DROP.x, DROP.z],
      )
    }
  }

  // ── kind4 · 0 号船 V 形尾流带（(WAKE_N-1)×6 顶点，CPU 每帧按控制点映射回填）──
  const wakeStart = b.pos.length / 3
  const wakeMap: number[] = []
  for (let i = 0; i < WAKE_N - 1; i++) {
    const v0 = i / (WAKE_N - 1)
    const v1 = (i + 1) / (WAKE_N - 1)
    const q = [i * 2, i * 2 + 1, (i + 1) * 2 + 1, i * 2, (i + 1) * 2 + 1, (i + 1) * 2]
    const uvs: [number, number][] = [
      [0, v0],
      [1, v0],
      [1, v1],
      [0, v0],
      [1, v1],
      [0, v1],
    ]
    for (let j = 0; j < 6; j++) {
      b.vert([0, WATER_Y + 0.04, 0], 4, uvs[j][0], uvs[j][1], [0, 0, 0, 0])
      wakeMap.push(q[j])
    }
  }

  // ── kind5 · 4 座浮水涡流加速光环（直径 3.7，管径 0.22，圆心水面上 1.55，环面垂直航线切向）──
  const torusA = mobile ? 8 : 12
  const torusB = mobile ? 3 : 4
  rings.slice(0, 4).forEach((ring, ri) => {
    const [rcx, rcz] = worldOf(route, ring.s, ring.lat)
    const rcy = WATER_Y + 1.55
    const tx = sample(route, route.rz, ring.s)
    const tz = -sample(route, route.rx, ring.s)
    const tl = Math.hypot(tx, tz) || 1
    const fwx = tx / tl
    const fwz = tz / tl
    const rxx = -fwz
    const rzz = fwx
    const pt = (a: number, bb: number): V3 => {
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const cb = Math.cos(bb)
      const sb = Math.sin(bb)
      const rr = 1.85 + 0.22 * cb
      return [rcx + rxx * ca * rr + fwx * 0.22 * sb, rcy + sa * rr, rcz + rzz * ca * rr + fwz * 0.22 * sb]
    }
    for (let i = 0; i < torusA; i++) {
      for (let j = 0; j < torusB; j++) {
        const a0 = (i / torusA) * Math.PI * 2
        const a1 = ((i + 1) / torusA) * Math.PI * 2
        const b0 = (j / torusB) * Math.PI * 2
        const b1 = ((j + 1) / torusB) * Math.PI * 2
        b.quad(
          pt(a0, b0),
          pt(a1, b0),
          pt(a1, b1),
          pt(a0, b1),
          5,
          [
            [i / torusA, j / torusB],
            [(i + 1) / torusA, j / torusB],
            [(i + 1) / torusA, (j + 1) / torusB],
            [i / torusA, (j + 1) / torusB],
          ],
          [ri, rcx, rcy, rcz],
        )
      }
    }
  })

  // ── kind6 · F 键翡翠潮汐捞网浪弧（船体局部，两侧扇面，半径 2.2）──
  const fanSeg = mobile ? 6 : 8
  for (const side of [-1, 1]) {
    const origin: V3 = [side * 0.6, 0.12, 0.4]
    for (let i = 0; i < fanSeg; i++) {
      const a0 = -0.9 + (1.8 * i) / fanSeg
      const a1 = -0.9 + (1.8 * (i + 1)) / fanSeg
      const arc = (a: number): V3 => [side * (0.6 + Math.cos(a) * 2.2), 0.12, 0.4 + Math.sin(a) * 1.76]
      b.tri(origin, arc(a0), arc(a1), 6, [0, 0.5], [1, i / fanSeg], [1, (i + 1) / fanSeg], [side, 0, 0, 0])
    }
  }

  return {geo: b.build(), wakeStart, wakeMap, craterY}
}

export function createSurfVfx(
  ctx: ModCtx,
  _pose: (u: number, out: THREE.Matrix4) => void,
  route: Route,
  rings: readonly RingGate[],
): SurfVfx {
  const mobile = ctx.tier === 'mobile'
  const rng = makeRng(0x5eed2026)

  // ── 子节点 1：fxMesh ──
  const {geo: fxGeo, wakeStart, wakeMap, craterY} = buildFxGeometry(route, rings, mobile)
  const fxUniforms = {
    uTime: {value: 0},
    uNight: {value: 0},
    uVolcanoPulse: {value: 1},
    uSplashT: {value: 0},
    uWavePulse: {value: 0},
    uBoost: {value: 0},
    uFever: {value: 0},
    uHelmV: {value: 0},
    uWakeFade: {value: 0},
    uWakeColor: {value: new THREE.Color(0xffc94a)},
    uRingState: {value: new THREE.Vector4(0, 0, 0, 0)},
    uBoatMat: {value: new THREE.Matrix4()},
  }
  const fxMat = new THREE.ShaderMaterial({
    uniforms: fxUniforms,
    vertexShader: FX_VERT,
    fragmentShader: FX_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  })
  const fxMesh = new THREE.Mesh(fxGeo, fxMat)
  fxMesh.name = 'pacific.surf-vfx'
  fxMesh.frustumCulled = false
  fxMesh.renderOrder = 5
  fxMesh.matrixAutoUpdate = false

  // ── 夜场电影级 3 盏局域点光（暗夜明暗对比：炽红火山崖 + 翡翠水池 + 暖金站台，绝不把前景草坪照惨黄！）──
  const lavaLight = new THREE.PointLight(0xff3e0c, 0, 42, 1.4)
  lavaLight.position.set(108.5, 14.0, -5.2)
  const poolLight = new THREE.PointLight(0x12d8b4, 0, 24, 1.5)
  poolLight.position.set(92.5, 1.8, -2.5)
  const torchLight = new THREE.PointLight(0xff8c2b, 0, 18, 1.6)
  torchLight.position.set(114.0, 3.2, 14.5)
  const nightLights = [lavaLight, poolLight, torchLight]
  for (const l of nightLights) {
    l.visible = false
    fxMesh.add(l)
  }

  // ── 子节点 2：particles ──
  const N = mobile ? 140 : 320
  const emberN = mobile ? 26 : 60
  const torchN = mobile ? 8 : 16
  const burstStart = emberN + torchN
  const pGeo = new THREE.BufferGeometry()
  const pPos = new Float32Array(N * 3)
  const pCol = new Float32Array(N * 3)
  const pSize = new Float32Array(N)
  const pKind = new Float32Array(N)
  const pPhase = new Float32Array(N)
  const px = new Float32Array(N)
  const py = new Float32Array(N)
  const pz = new Float32Array(N)
  const vx = new Float32Array(N)
  const vy = new Float32Array(N)
  const vz = new Float32Array(N)
  const life = new Float32Array(N)
  const maxLife = new Float32Array(N)
  const size0 = new Float32Array(N)
  const kindOf = new Uint8Array(N)
  for (let i = 0; i < N; i++) {
    pPos[i * 3 + 1] = -100
    pPhase[i] = rng()
  }
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3))
  pGeo.setAttribute('aColor', new THREE.BufferAttribute(pCol, 3))
  pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1))
  pGeo.setAttribute('aKind', new THREE.BufferAttribute(pKind, 1))
  pGeo.setAttribute('aPhase', new THREE.BufferAttribute(pPhase, 1))
  const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
  const ptUniforms = {uScale: {value: 420 * dpr}, uTime: {value: 0}}
  const ptMat = new THREE.ShaderMaterial({
    uniforms: ptUniforms,
    vertexShader: PT_VERT,
    fragmentShader: PT_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const particles = new THREE.Points(pGeo, ptMat)
  particles.name = 'pacific.surf-vfx-particles'
  particles.frustumCulled = false
  particles.renderOrder = 7
  particles.matrixAutoUpdate = false

  const group = new THREE.Group()
  group.name = 'pacific.surf-vfx-group'
  group.add(fxMesh, particles)

  const tmpColor = new THREE.Color()
  let cursor = burstStart
  let erupting = false

  const writeColor = (i: number, hex: number): void => {
    tmpColor.set(hex)
    pCol[i * 3] = tmpColor.r
    pCol[i * 3 + 1] = tmpColor.g
    pCol[i * 3 + 2] = tmpColor.b
  }
  const spawn = (
    kind: number,
    x: number,
    y: number,
    z: number,
    velx: number,
    vely: number,
    velz: number,
    lf: number,
    sz: number,
    hex: number,
  ): void => {
    const i = cursor
    cursor = cursor + 1 >= N ? burstStart : cursor + 1
    kindOf[i] = kind
    pKind[i] = kind
    px[i] = x
    py[i] = y
    pz[i] = z
    vx[i] = velx
    vy[i] = vely
    vz[i] = velz
    life[i] = lf
    maxLife[i] = lf
    size0[i] = sz
    writeColor(i, hex)
  }
  const respawnEmber = (i: number): void => {
    const a = rng() * Math.PI * 2
    const r = rng() * 0.9
    kindOf[i] = 0
    pKind[i] = 0
    px[i] = CRATER.x + Math.cos(a) * r
    py[i] = craterY + 0.1
    pz[i] = CRATER.z + Math.sin(a) * r
    const hot = erupting ? 2.6 : 1
    vx[i] = (rng() - 0.5) * 0.7
    vy[i] = (0.8 + rng() * 1.2) * hot
    vz[i] = (rng() - 0.5) * 0.7
    life[i] = (2.2 + rng() * 2.2) * (erupting ? 0.55 : 1)
    maxLife[i] = life[i]
    size0[i] = (0.22 + rng() * 0.18) * (erupting ? 1.3 : 1)
    writeColor(i, EMBER_HEX[Math.floor(rng() * EMBER_HEX.length)])
  }
  const respawnTorch = (i: number): void => {
    const t = TORCHES[(i - emberN) % TORCHES.length]
    kindOf[i] = 0
    pKind[i] = 0
    px[i] = t[0] + (rng() - 0.5) * 0.16
    py[i] = groundHeight(t[0], t[1]) + 2.5
    pz[i] = t[1] + (rng() - 0.5) * 0.16
    vx[i] = (rng() - 0.5) * 0.3
    vy[i] = 0.5 + rng() * 0.7
    vz[i] = (rng() - 0.5) * 0.3
    life[i] = 0.7 + rng() * 0.9
    maxLife[i] = life[i]
    size0[i] = 0.15 + rng() * 0.12
    writeColor(i, EMBER_HEX[Math.floor(rng() * EMBER_HEX.length)])
  }
  for (let i = 0; i < emberN; i++) {
    respawnEmber(i)
    py[i] += rng() * 5
    life[i] *= rng()
  }
  for (let i = emberN; i < burstStart; i++) {
    respawnTorch(i)
    life[i] *= rng()
  }

  const burstPickup = (x: number, y: number, z: number, rarity: 'normal' | 'gold' | 'relic'): void => {
    const n = Math.round((rarity === 'relic' ? 26 : rarity === 'gold' ? 16 : 10) * (mobile ? 0.55 : 1))
    const hex = rarity === 'relic' ? 0xff9a3a : rarity === 'gold' ? 0xffc94a : 0xbfe9f5
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2
      const sp = rarity === 'relic' && i % 2 === 0 ? 4 : 1.5 + rng() * 2
      spawn(
        2,
        x,
        y,
        z,
        Math.cos(a) * sp,
        1 + rng() * 2.4,
        Math.sin(a) * sp,
        0.5 + rng() * 0.5,
        0.09 + rng() * 0.07,
        hex,
      )
    }
  }
  let splashClock = -1
  const burstSplash = (x: number, z: number, power = 1): void => {
    if (power >= 1.1) splashClock = 0.24
    const n = Math.round(48 * power * (mobile ? 0.5 : 1))
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2
      const sp = 0.8 + rng() * 2.6 * power
      spawn(
        1,
        x + (rng() - 0.5) * 1.4,
        WATER_Y + 0.1,
        z + (rng() - 0.5) * 1.4,
        Math.cos(a) * sp,
        (3.2 + rng() * 4.5) * power,
        Math.sin(a) * sp,
        0.6 + rng() * 0.7,
        0.26 + rng() * 0.24,
        DROP_HEX[Math.floor(rng() * DROP_HEX.length)],
      )
    }
  }
  const burstRing = (x: number, z: number): void => {
    const n = mobile ? 10 : 18
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2
      const sp = 1.2 + rng() * 2
      spawn(
        2,
        x,
        WATER_Y + 1.55,
        z,
        Math.cos(a) * sp,
        0.8 + rng() * 2,
        Math.sin(a) * sp,
        0.5 + rng() * 0.4,
        0.09 + rng() * 0.06,
        i % 3 === 0 ? 0xffc94a : 0x8fd8b8,
      )
    }
  }
  const burstFirework = (x: number, y: number, z: number, mode: 'jade' | 'gold' | 'royal'): void => {
    const palette = FW_HEX[mode]
    const n = mobile ? 24 : 44
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2
      const el = (rng() - 0.35) * Math.PI
      const sp = 3 + rng() * 3
      spawn(
        3,
        x,
        y,
        z,
        Math.cos(a) * Math.cos(el) * sp,
        Math.sin(el) * sp + 1.2,
        Math.sin(a) * Math.cos(el) * sp,
        1 + rng() * 0.9,
        0.26 + rng() * 0.2,
        palette[Math.floor(rng() * palette.length)],
      )
    }
  }
  const burstDock = (x: number, y: number, z: number): void => {
    const n = mobile ? 16 : 30
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2
      const sp = 1.5 + rng() * 2.5
      spawn(
        3,
        x,
        y,
        z,
        Math.cos(a) * sp,
        2 + rng() * 3,
        Math.sin(a) * sp,
        0.9 + rng() * 0.8,
        0.1 + rng() * 0.07,
        FW_HEX.gold[Math.floor(rng() * FW_HEX.gold.length)],
      )
    }
  }

  // ── 运行时状态 ──
  const gateS = route.arch
  const [gateX, gateZ] = worldOf(route, gateS, 0)
  const gateRx = sample(route, route.rx, gateS)
  const gateRz = sample(route, route.rz, gateS)
  const wakeHist: {x: number; y: number; z: number; rx: number; rz: number; age: number}[] = []
  let wakeAcc = 0
  const ringT = [0, 0, 0, 0]
  const M = new THREE.Matrix4()
  const V = new THREE.Vector3()
  let time = 0
  let volcanoPulse = 1
  let splashT = 0
  let ambientSurgeAcc = 7.0
  const splashIn = [false, false, false]
  let wakeFade = 0
  let bowAcc = 0
  let mistAcc = 0
  let fwAcc = 0
  let lastFw: SurfVfxState['fireworkMode'] = 'none'

  const fxPos = fxGeo.getAttribute('position') as THREE.BufferAttribute
  const fxArr = fxPos.array as Float32Array
  const wakeCtrl = new Float32Array(WAKE_N * 2 * 3)

  const scatterWake = (): void => {
    for (let j = 0; j < wakeMap.length; j++) {
      const src = wakeMap[j] * 3
      const dst = (wakeStart + j) * 3
      fxArr[dst] = wakeCtrl[src]
      fxArr[dst + 1] = wakeCtrl[src + 1]
      fxArr[dst + 2] = wakeCtrl[src + 2]
    }
    fxPos.needsUpdate = true
  }

  const stepParticles = (dt: number): void => {
    for (let i = 0; i < N; i++) {
      if (life[i] <= 0) {
        if (i < emberN) respawnEmber(i)
        else if (i < burstStart) respawnTorch(i)
        else {
          pSize[i] = 0
          continue
        }
      }
      life[i] -= dt
      const k = kindOf[i]
      if (k === 1) vy[i] -= 9.8 * dt
      else if (k === 3) {
        vy[i] -= 4.4 * dt
        const drag = Math.max(0, 1 - 1.6 * dt)
        vx[i] *= drag
        vz[i] *= drag
      } else if (k === 2) vy[i] -= 1.5 * dt
      else vx[i] += Math.sin(time * 2 + pPhase[i] * 6.28) * 0.15 * dt
      px[i] += vx[i] * dt
      py[i] += vy[i] * dt
      pz[i] += vz[i] * dt
      if (k === 1 && py[i] < WATER_Y) life[i] = 0
      const f = Math.max(0, Math.min(1, life[i] / Math.max(1e-6, maxLife[i])))
      pPos[i * 3] = px[i]
      pPos[i * 3 + 1] = py[i]
      pPos[i * 3 + 2] = pz[i]
      pSize[i] = size0[i] * (k === 0 ? f : Math.min(1, f * 3) * f)
    }
    ;(pGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true
    ;(pGeo.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true
    ;(pGeo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true
    ;(pGeo.getAttribute('aKind') as THREE.BufferAttribute).needsUpdate = true
  }

  const update = (
    poseFn: (boat: number, out: THREE.Matrix4) => void,
    phaseFn: (boat: number) => number,
    state: SurfVfxState,
  ): void => {
    const dt = Math.max(0, Math.min(0.1, state.dt))
    time += dt
    const onWater = Number.isFinite(state.s)

    // 火山苏醒：任意船 u ∈ [25, 29.5]
    let hot = false
    let splashEnter = false
    for (let i = 0; i < 3; i++) {
      const ui = phaseFn(i)
      if (ui >= 25 && ui <= 29.5) hot = true
      const inWin = ui >= SPLASH_U0 && ui <= SPLASH_U1
      if (inWin && !splashIn[i]) splashEnter = true
      splashIn[i] = inWin
    }
    erupting = hot
    volcanoPulse += ((hot ? 2.2 : 1) - volcanoPulse) * Math.min(1, dt * 3)
    if (splashEnter) {
      splashClock = 0
      burstSplash(DROP.x, DROP.z, 1.5)
    } else if (!state.riding && splashClock < 0) {
      // 岸边揽客奇观：无船发车时每 8.5 s 周期激起一股火山涌泉巨浪，吸引过路游客直奔排队！
      ambientSurgeAcc += dt
      if (ambientSurgeAcc >= 8.5) {
        ambientSurgeAcc = 0
        burstSplash(DROP.x, DROP.z, 1.25)
      }
    }
    if (splashClock >= 0) {
      splashClock += dt
      splashT = Math.min(1, splashClock / SPLASH_DUR)
      if (splashClock >= SPLASH_DUR) {
        splashClock = -1
        splashT = 0
      }
    }

    // 涡流环穿过进度（次局 ringPassed 复位时同步复原，避免 fade=0 永久隐身）
    for (let i = 0; i < 4; i++) {
      if (!state.ringPassed[i]) ringT[i] = 0
      else if (ringT[i] < 1) ringT[i] = Math.min(1, ringT[i] + dt / 0.6)
    }
    fxUniforms.uRingState.value.set(ringT[0], ringT[1], ringT[2], ringT[3])

    // 船体矩阵 + 尾流历史
    poseFn(0, M)
    fxUniforms.uBoatMat.value.copy(M)
    const e = M.elements
    if (!onWater || state.u < 29.8) {
      // 离水 / 未入俯冲段：跨局清零，防次局首帧从码头拉丝穿场
      wakeHist.length = 0
      wakeAcc = 0
    } else {
      V.set(0, 0, 1.6).applyMatrix4(M)
      let rxx = -e[0]
      let rzz = -e[2]
      const rl = Math.hypot(rxx, rzz) || 1
      rxx /= rl
      rzz /= rl
      for (const h of wakeHist) h.age += dt
      wakeAcc += dt
      if (!wakeHist.length || wakeAcc >= 0.12) {
        wakeAcc = 0
        wakeHist.push({x: V.x, y: V.y, z: V.z, rx: rxx, rz: rzz, age: 0})
        if (wakeHist.length > WAKE_N) wakeHist.shift()
      }
      // 控制点展开成 V 形两缘：船首两舷起步半宽 1.08，随龄向后展开至 1.45，前视相机两侧可见破浪
      const n = wakeHist.length
      for (let i = 0; i < WAKE_N; i++) {
        const h = wakeHist[Math.max(0, n - 1 - i)]
        const w = Math.min(1.45, 1.08 + h.age * 0.34)
        const vi = i * 2 * 3
        wakeCtrl[vi] = h.x - h.rx * w
        wakeCtrl[vi + 1] = WATER_Y + 0.04
        wakeCtrl[vi + 2] = h.z - h.rz * w
        wakeCtrl[vi + 3] = h.x + h.rx * w
        wakeCtrl[vi + 4] = WATER_Y + 0.04
        wakeCtrl[vi + 5] = h.z + h.rz * w
      }
      scatterWake()
      // 船头持续破浪溅沫
      if (state.riding) {
        bowAcc += dt * (5 + 9 * state.boost + 5 * state.fever)
        while (bowAcc >= 1) {
          bowAcc -= 1
          const side = rng() < 0.5 ? -1 : 1
          V.set(side * 0.9, 0.1, 2.5).applyMatrix4(M)
          spawn(
            1,
            V.x,
            V.y,
            V.z,
            side * (0.8 + rng() * 1.4),
            1.5 + rng() * 1.8,
            (rng() - 0.5) * 1.2,
            0.45 + rng() * 0.4,
            0.06 + rng() * 0.06,
            DROP_HEX[Math.floor(rng() * DROP_HEX.length)],
          )
        }
      }
    }
    wakeFade += ((onWater && state.riding ? 1 : 0) - wakeFade) * Math.min(1, dt * 4)

    // 水门双龙喷水雾
    if (state.archSpray != null) {
      mistAcc += dt * 22 * (0.4 + state.archSpray)
      while (mistAcc >= 1) {
        mistAcc -= 1
        const side = rng() < 0.5 ? -1 : 1
        spawn(
          1,
          gateX + gateRx * side * 1.42,
          WATER_Y + 2.72,
          gateZ + gateRz * side * 1.42,
          -gateRx * side * 2.2,
          2.2 + rng() * 1.4,
          -gateRz * side * 2.2,
          0.5 + rng() * 0.3,
          0.06 + rng() * 0.05,
          DROP_HEX[Math.floor(rng() * DROP_HEX.length)],
        )
      }
    }

    // 礼花模式切换自动绽放
    if (state.fireworkMode !== 'none') {
      if (lastFw === 'none') burstFirework(gateX, WATER_Y + 4.2, gateZ, state.fireworkMode)
      fwAcc += dt
      if (fwAcc >= 0.55) {
        fwAcc = 0
        burstFirework(
          gateX + (rng() - 0.5) * 6,
          WATER_Y + 3.5 + rng() * 2.5,
          gateZ + (rng() - 0.5) * 6,
          state.fireworkMode,
        )
      }
    } else fwAcc = 0
    lastFw = state.fireworkMode

    fxUniforms.uTime.value = time
    fxUniforms.uNight.value = state.night
    fxUniforms.uVolcanoPulse.value = volcanoPulse
    fxUniforms.uSplashT.value = splashT
    fxUniforms.uWavePulse.value = state.wavePulse
    fxUniforms.uBoost.value = state.boost
    fxUniforms.uFever.value = state.fever
    fxUniforms.uHelmV.value = state.helmV
    fxUniforms.uWakeFade.value = wakeFade
    fxUniforms.uWakeColor.value.set(state.wakeHex)
    const lightsOn = state.night > 0.02
    lavaLight.intensity = state.night * (48 + 16 * volcanoPulse)
    poolLight.intensity = state.night * 28
    torchLight.intensity = state.night * 18
    for (const l of nightLights) l.visible = lightsOn
    ptUniforms.uTime.value = time
    stepParticles(dt)
  }

  const tri = Math.round(fxGeo.getAttribute('position').count / 3)
  return {
    group,
    tri,
    burstPickup,
    burstSplash,
    burstRing,
    burstFirework,
    burstDock,
    update,
    setVisible(v: boolean) {
      group.visible = v
    },
    dispose() {
      for (const l of nightLights) {
        fxMesh.remove(l)
        l.intensity = 0
        l.dispose()
      }
      nightLights.length = 0
      fxGeo.dispose()
      fxMat.dispose()
      pGeo.dispose()
      ptMat.dispose()
      group.clear()
    },
  }
}
