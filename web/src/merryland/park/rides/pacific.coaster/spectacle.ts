/**
 * 破浪过山车动态 3D 奇观层（Show Scene，最多 2 DC）：
 * - hydroMesh（1 DC）：海神巨浪隧道拱门 + 双破浪点双侧 6 m 扇形水幕 + 火山礁石间歇水柱，
 *   合批一份几何，aGroup / aU / aV / aId / aPivot 驱动分组动画；拱门 / 水幕朝向取列车真实所走的轨道
 *   （lands/pacific/track.ts，与 sampleTrainPose 同一条），不再自建 CatmullRom。旧「黄金能量环」已随车上互动改版而删除。
 * - trimMesh（仅桌面，1 DC InstancedMesh × 5 实例）：机车鲨鳍破浪犁头 + 机车与前 4 节车厢双侧流光护板 + 夜场体积头灯光锥。
 *   铁律：全部装饰件局部 y ≤ 0.72 或 |x| ≥ 0.76，第一视角零额外遮挡（camfix2b）。
 */
import * as THREE from 'three'
import { atmo } from '../../../../look/time'
import { CAM_CLEAR, CAM_CLEAR_GLSL, disposeTree, triangleCount } from '../../../kit.ts'
import type { MldTier } from '../../core/types.ts'
import { COASTER_PTS } from '../../lands/pacific/coaster-course.ts'
import { WATER_Y } from '../../terrain.ts'
import { makeTrack, trackAt } from '../../lands/pacific/track.ts'

export interface ReefSpot {
  readonly x: number
  readonly z: number
  readonly geyser?: boolean
}

/** 列车部件姿态采样（seat.ts sampleTrainPose 同型：i = 0 机车，1… 客车；返回 false = 该时刻无姿态）。 */
export type CoasterPoseSampler = (t: number, i: number, out: THREE.Matrix4) => boolean

export interface SpectacleState {
  readonly splash1: number
  readonly splash2: number
  readonly geyser: number
  readonly fever: boolean
  readonly speedNorm: number
  readonly showTrainTrim: boolean
}

export interface CoasterSpectacle {
  readonly group: THREE.Group
  readonly meshes: readonly THREE.Mesh[]
  readonly tri: number
  syncCoursePoses(samplePose: CoasterPoseSampler): void
  setTheme(primaryHex: number, accentHex: number, rainbow: boolean, dragonMode?: boolean): void
  update(dt: number, t: number, night: number, state: SpectacleState): void
  reset(): void
  dispose(): void
}

/** 奇观色板（sRGB hex；蓝眼泪与湖面同为纯冰青，绝不发紫）。 */
export const SPECTACLE_PALETTE = {
  seaDeep: 0x0f6e7e,
  seaLight: 0x29b8a8,
  foam: 0xf6faf8,
  glow: 0x2cf0e6,
  nightDeep: 0x0d2f48,
} as const

/** 首降 / 湖心破浪点（首降拱门与水幕落在 z=53.8 深水区，确保东西双脚 ±3.85 m 100% 扎入开阔水面，绝不碰 z≤51.5 西岸半岛）。 */
const SPLASH1: readonly [number, number, number] = [131.6, 2.9, 53.8]
const SPLASH2_XZ: readonly [number, number] = [145.5, 57.7]
/** 海神卷浪拱门：拱脚入水深度、拱高（离轨净空 ≥ 3.3 m）、横向半跨（m，全宽落在深水湖面内）。 */
const ARCH_FOOT_Y = WATER_Y - 0.65
const ARCH_RISE = 9.0
const ARCH_HALF_SPAN = 3.85
const TRIM_INSTANCES = 5

const UP = new THREE.Vector3(0, 1, 0)
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

/** 列车真实所走的轨道（与 seat.ts / sampleTrainPose 同源），懒建一次。 */
let courseTrack: ReturnType<typeof makeTrack> | null = null
/** 真实轨道中心线上离 (x,z) 最近的点与切向（拱门 / 水幕朝向用）。 */
function nearestOnCourse(x: number, z: number): { point: THREE.Vector3; tangent: THREE.Vector3 } {
  const tr = (courseTrack ??= makeTrack(COASTER_PTS, true, 14))
  const v = new THREE.Vector3()
  let best = 0
  let bestD = Infinity
  for (let s = 0; s < tr.len; s += 0.25) {
    trackAt(tr, s, v)
    const d = (v.x - x) * (v.x - x) + (v.z - z) * (v.z - z)
    if (d < bestD) {
      bestD = d
      best = s
    }
  }
  const a = trackAt(tr, best - 0.5, new THREE.Vector3())
  const b = trackAt(tr, best + 0.5, new THREE.Vector3())
  return { point: trackAt(tr, best, new THREE.Vector3()), tangent: b.sub(a).normalize() }
}

/** 非索引合批累积器：position / normal / aGroup / aU / aV / aId / aPivot。 */
class HydroAcc {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly grp: number[] = []
  readonly uu: number[] = []
  readonly vv: number[] = []
  readonly id: number[] = []
  readonly piv: number[] = []
  vert(p: THREE.Vector3, n: THREE.Vector3, g: number, u: number, v: number, id: number, pivot: THREE.Vector3): number {
    this.pos.push(p.x, p.y, p.z)
    this.nor.push(n.x, n.y, n.z)
    this.grp.push(g)
    this.uu.push(u)
    this.vv.push(v)
    this.id.push(id)
    this.piv.push(pivot.x, pivot.y, pivot.z)
    return this.grp.length - 1
  }
  quad(a: number, b: number, c: number, d: number): number[] {
    return [a, b, c, b, d, c]
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('aGroup', new THREE.Float32BufferAttribute(this.grp, 1))
    g.setAttribute('aU', new THREE.Float32BufferAttribute(this.uu, 1))
    g.setAttribute('aV', new THREE.Float32BufferAttribute(this.vv, 1))
    g.setAttribute('aId', new THREE.Float32BufferAttribute(this.id, 1))
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(this.piv, 3))
    g.computeBoundingSphere()
    return g
  }
}

function buildArch(acc: HydroAcc, segA: number, segB: number): void {
  const { tangent } = nearestOnCourse(SPLASH1[0], SPLASH1[2])
  // 拱脚扎进水面下 0.55 m：真·破海而出，入水段由片元按世界高度羽化 + 白沫裙边融入海面
  const origin = new THREE.Vector3(SPLASH1[0], ARCH_FOOT_Y, SPLASH1[2])
  const lat = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize()
  const grid: number[][] = []
  const c = new THREE.Vector3()
  const radial = new THREE.Vector3()
  const dirv = new THREE.Vector3()
  const p = new THREE.Vector3()
  for (let i = 0; i <= segA; i++) {
    const th = -Math.PI / 2 + (Math.PI * i) / segA
    const crest = Math.cos(th)
    const curl = 1.3 * THREE.MathUtils.smoothstep(crest, 0.3, 1)
    c.copy(origin).addScaledVector(lat, ARCH_HALF_SPAN * Math.sin(th)).addScaledVector(UP, ARCH_RISE * crest).addScaledVector(tangent, -curl)
    radial.copy(lat).multiplyScalar(Math.sin(th)).addScaledVector(UP, crest).normalize()
    const r = 0.54 + 0.82 * crest * crest
    const row: number[] = []
    for (let j = 0; j <= segB; j++) {
      const ph = -0.25 * Math.PI + (1.4 * Math.PI * j) / segB
      dirv.copy(radial).multiplyScalar(Math.cos(ph)).addScaledVector(tangent, Math.sin(ph))
      p.copy(c).addScaledVector(dirv, r)
      row.push(acc.vert(p, dirv, 0, j / segB, i / segA, 0, origin))
    }
    grid.push(row)
  }
  const idx: number[] = []
  for (let i = 0; i < segA; i++) for (let j = 0; j < segB; j++) idx.push(...acc.quad(grid[i][j], grid[i + 1][j], grid[i][j + 1], grid[i + 1][j + 1]))
  pushIndices(acc, idx)
}

/** hydro 几何用索引合并（acc 顶点共享，索引单独收集）。 */
const accIndices = new WeakMap<HydroAcc, number[]>()
function pushIndices(acc: HydroAcc, idx: number[]): void {
  const cur = accIndices.get(acc) ?? []
  cur.push(...idx)
  accIndices.set(acc, cur)
}

function buildCurtain(acc: HydroAcc, group: 1 | 2, x: number, z: number, segU: number, segV: number): void {
  const { tangent } = nearestOnCourse(x, z)
  const lat = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize()
  const sin35 = Math.sin((35 * Math.PI) / 180)
  const cos35 = Math.cos((35 * Math.PI) / 180)
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()
  const idx: number[] = []
  for (const side of [-1, 1]) {
    const pivot = new THREE.Vector3(x + lat.x * side * 2.3, WATER_Y + 0.05, z + lat.z * side * 2.3)
    n.copy(lat).multiplyScalar(side * cos35).addScaledVector(UP, -sin35).normalize()
    const grid: number[][] = []
    for (let j = 0; j <= segV; j++) {
      const v = j / segV
      const halfW = 2.2 + 4.2 * v
      const row: number[] = []
      for (let i = 0; i <= segU; i++) {
        const u = i / segU
        const centered = u * 2 - 1
        const along = centered * halfW
        const h = 8.4 * v
        // 环抱式弧形水羽壳（向侧翼包卷，任何岸边视角皆呈丰满立体水翼，彻底告别切向视角侧看成细针）
        const wrap = (1 - centered * centered) * 1.45 * (0.3 + 0.7 * v)
        p.copy(pivot)
          .addScaledVector(tangent, along)
          .addScaledVector(lat, side * (h * sin35 + wrap))
          .addScaledVector(UP, h * cos35)
        row.push(acc.vert(p, n, group, u, v, side, pivot))
      }
      grid.push(row)
    }
    for (let j = 0; j < segV; j++) for (let i = 0; i < segU; i++) idx.push(...acc.quad(grid[j][i], grid[j][i + 1], grid[j + 1][i], grid[j + 1][i + 1]))
  }
  pushIndices(acc, idx)
}

function buildGeysers(acc: HydroAcc, reefs: readonly ReefSpot[], mobile: boolean): void {
  const jets = reefs.filter(r => r.geyser === true).slice(0, mobile ? 2 : 3)
  const segV = mobile ? 4 : 6
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()
  const idx: number[] = []
  jets.forEach((jet, ji) => {
    const base = new THREE.Vector3(jet.x, WATER_Y + 0.05, jet.z)
    const leanA = ji * 2.4
    const lean = new THREE.Vector3(Math.cos(leanA), 0, Math.sin(leanA))
    for (const dir of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)]) {
      n.set(-dir.z, 0, dir.x)
      const grid: number[][] = []
      for (let j = 0; j <= segV; j++) {
        const v = j / segV
        const w = 0.34 * (1 - 0.45 * v)
        const row: number[] = []
        for (let i = 0; i <= 1; i++) {
          p.copy(base)
            .addScaledVector(dir, (i - 0.5) * w)
            .addScaledVector(UP, 5 * v)
            .addScaledVector(lean, v * v * 0.9)
          row.push(acc.vert(p, n, 4, i, v, ji, base))
        }
        grid.push(row)
      }
      for (let j = 0; j < segV; j++) idx.push(...acc.quad(grid[j][0], grid[j][1], grid[j + 1][0], grid[j + 1][1]))
    }
  })
  pushIndices(acc, idx)
}

const HYDRO_VERT = /* glsl */ `
  attribute float aGroup;
  attribute float aU;
  attribute float aV;
  attribute float aId;
  attribute vec3 aPivot;
  uniform float uTime;
  uniform float uSplashEnv1;
  uniform float uSplashEnv2;
  uniform float uGeyser;
  varying float vGroup;
  varying float vU;
  varying float vV;
  varying float vId;
  varying vec3 vWorld;
  varying vec3 vN;
  varying float vLocalY;
  #include <fog_pars_vertex>
  void main() {
    vec3 p = position;
    vec3 n = normal;
    vGroup = aGroup;
    vU = aU;
    vV = aV;
    vId = aId;
    if (aGroup < 0.5) {
      p += n * sin(uTime * 2.2 + aU * 9.0 + aV * 5.0) * 0.045;
    } else if (aGroup < 2.5) {
      float env = aGroup < 1.5 ? uSplashEnv1 : uSplashEnv2;
      float s = env <= 0.001 ? 0.0 : 0.12 + 0.88 * env;
      p = aPivot + (p - aPivot) * s;
      p.x += sin(uTime * 3.1 + aV * 7.0 + aId * 2.0) * 0.09 * env * aV;
      p.z += cos(uTime * 2.7 + aV * 6.0 + aId) * 0.09 * env * aV;
    } else {
      float h = clamp(uGeyser * 1.2 - aId * 0.1, 0.0, 1.0);
      h *= 0.8 + 0.2 * sin(uTime * 1.4 + aId * 2.1);
      p.y = aPivot.y + (p.y - aPivot.y) * h;
      p.x += sin(uTime * 2.4 + aV * 6.0 + aId) * 0.1 * aV * h;
    }
    vec3 transformed = p;
    vLocalY = transformed.y;
    vec4 wp = modelMatrix * vec4(transformed, 1.0);
    vWorld = wp.xyz;
    vN = normalize(mat3(modelMatrix) * n);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const HYDRO_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform float uSplashEnv1;
  uniform float uSplashEnv2;
  uniform float uGeyser;
  uniform float uFever;
  uniform float uRainbow;
  uniform vec3 uSeaDeep;
  uniform vec3 uSeaLight;
  uniform vec3 uFoam;
  uniform vec3 uGlow;
  uniform vec3 uNightDeep;
  uniform vec3 uSun;
  uniform vec3 uSunColor;
  varying float vGroup;
  varying float vU;
  varying float vV;
  varying float vId;
  varying vec3 vWorld;
  varying vec3 vN;
  varying float vLocalY;
  #include <fog_pars_fragment>
  ${CAM_CLEAR_GLSL}
  float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
               mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  vec3 prism(float h) {
    return clamp(0.62 + 0.42 * cos(6.2831853 * (h + vec3(0.0, 0.33, 0.67))), 0.0, 1.0);
  }
  /** 倒向 smoothstep（edge0 > edge1 在 GLSL 规范里未定义，统一写成 1 - smoothstep）。 */
  float fallOff(float e0, float e1, float x) {
    return 1.0 - smoothstep(e1, e0, x);
  }
  void main() {
    if (mldClearCut(vWorld)) discard;
    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vWorld);
    if (dot(N, V) < 0.0) N = -N;
    // 太阳：方向 + 归一化色（atmo.uSunColor 已含 sunPower，先压到 ≤1 再用，防高光爆白）
    vec3 L = normalize(uSun + vec3(0.0, 1e-4, 0.0));
    float sunUp = smoothstep(-0.04, 0.22, L.y) * (1.0 - uNight * 0.85);
    vec3 sunC = uSunColor / max(1.0, max(uSunColor.r, max(uSunColor.g, uSunColor.b))) * sunUp;
    vec3 H = normalize(L + V);
    float nv = clamp(dot(N, V), 0.0, 1.0);
    vec3 c;
    float a;
    if (vGroup < 0.5) {
      // 海神卷浪拱门：热带玻璃海浪（斜向扭曲丝缕 + 泡沫网纹 + 浪腹次表面散射），四边液态羽化
      float lip = min(vU, 1.0 - vU) / 0.24;
      vec2 q = vec2(vU * 3.2 + vV * 7.0, vV * 15.0 - vU * 2.4);
      q += vec2(vnoise(q * 0.6 + vec2(uTime * 0.3, 0.0)), vnoise(q * 0.6 + vec2(4.7, -uTime * 0.25))) * 1.7;
      float w1 = vnoise(q + vec2(-uTime * 0.85, uTime * 0.4));
      float w2 = vnoise(q * 2.3 + vec2(uTime * 0.55, -uTime * 0.95));
      float strands = smoothstep(0.42, 0.78, w1 * 0.62 + w2 * 0.38);
      float lace = smoothstep(0.55, 0.9, 1.0 - abs(w2 - 0.5) * 2.0) * smoothstep(0.35, 0.7, w1);
      float fbm = vnoise(vec2(vU * 9.0 - uTime * 0.7, vV * 31.0 + uTime * 0.45)) * 0.6
                + vnoise(vec2(vU * 23.0 + uTime * 1.1, vV * 67.0 - uTime * 0.8)) * 0.4;
      // 前后唇：多频水花侵蚀，消融为碎沫飞雾（零三角锯齿）
      float lipK = clamp(lip, 0.0, 1.0);
      float lipA = smoothstep(0.12, 0.88, lipK * 1.3 - 0.3 + (fbm - 0.5) * 0.95 * (1.0 - lipK * 0.6));
      // 拱脚入水：高度 + 拱脚端双向宽幅渐隐（彻底消除水柱平底截断口），搭配轻薄细腻海沫蕾丝（绝不发死白亮斑）
      float aboveSea = vLocalY - (${WATER_Y.toFixed(3)});
      float footCap = smoothstep(0.0, 0.11, vV) * fallOff(1.0, 0.89, vV);
      float footA = smoothstep(0.08, 0.88, aboveSea + (fbm - 0.5) * 0.42) * footCap;
      float skirt = fallOff(1.5, 0.15, aboveSea + (fbm - 0.5) * 0.5) * (0.45 + 0.55 * lace);
      float archCrest = sin(vV * 3.14159);
      float belly = sin(vU * 3.14159);
      // 浪腹深翠 → 浅碧通透；背光次表面散射
      vec3 body = mix(uSeaLight * 1.08, uSeaDeep * 0.95, belly * 0.75);
      float sss = pow(clamp(dot(V, -L) * 0.5 + 0.5, 0.0, 1.0), 3.0) * (1.0 - belly * 0.55);
      c = body * (0.72 + 0.28 * (N.y * 0.5 + 0.5));
      c += vec3(0.10, 0.62, 0.48) * sss * 0.55 * sunUp;
      c = mix(c, uSeaLight * 1.3, strands * 0.32);
      // 浪冠乳白蕾丝沫 + 唇边碎沫雾 + 克制轻薄入水沫（杜绝死白过曝块）
      float foamMask = clamp(pow(archCrest, 3.0) * 0.55 + (1.0 - lipK) * 0.85, 0.0, 1.0) * (0.35 + 0.65 * lace);
      c = mix(c, uFoam * 0.8, clamp(foamMask * 0.78 + skirt * 0.42, 0.0, 0.78));
      float fr = pow(1.0 - nv, 3.0);
      c += vec3(0.30, 0.72, 0.70) * fr * 0.28 * (1.0 - uNight);
      c += sunC * pow(max(dot(N, H), 0.0), 90.0) * 0.55;
      // 夜场：沉入深海蓝，仅浪冠蕾丝与 Fresnel 边缘浮现克制冰青微光
      c = mix(c, uNightDeep * (0.85 + 0.3 * strands), uNight * 0.72);
      c += uGlow * (lace * pow(archCrest, 2.0) * 0.32 + fr * 0.26 + skirt * fbm * 0.12) * uNight;
      c = min(c, vec3(0.94));
      a = (0.78 + 0.14 * belly) * lipA * footA;
      a = mix(a, a * (0.55 + 0.45 * fbm), 1.0 - lipK);
      if (a < 0.01) discard;
    } else if (vGroup < 2.5) {
      // 双侧破浪水幕：抛物线拱顶 + 多频水羽侵蚀，零直线边界
      float env = vGroup < 1.5 ? uSplashEnv1 : uSplashEnv2;
      if (env < 0.01) discard;
      float rate = 1.4 + 2.6 * env;
      float n1 = vnoise(vec2(vU * 6.0 + vId * 3.1, vV * 3.2 - uTime * rate));
      float n2 = vnoise(vec2(vU * 15.0 - vId * 1.7, vV * 7.5 - uTime * rate * 1.6));
      float streaks = n1 * 0.6 + n2 * 0.4;
      float bottom = smoothstep(0.0, 0.1, vV);
      float du = vU * 2.0 - 1.0;
      float archTop = 0.94 - 0.32 * du * du + 0.12 * (n1 - 0.5);
      float topFade = fallOff(archTop, archTop - 0.32, vV);
      float sideN = (n2 - 0.5) * 0.14;
      float side = smoothstep(0.04, 0.26, vU + sideN) * fallOff(0.96, 0.74, vU - sideN);
      a = clamp(env * bottom * topFade * side * (0.72 + 0.28 * streaks) * (0.94 + 0.32 * uNight), 0.0, 0.95);
      if (a < 0.01) discard;
      float rim = 1.0 - clamp(topFade * side * 1.25, 0.0, 1.0);
      float glint = smoothstep(0.55, 0.84, n2);
      // 日间：碧青底透 + 跃动晶莹海沫
      c = mix(uSeaLight * 1.1, uFoam * 0.9, 0.45 + 0.45 * streaks);
      c += sunC * glint * 0.18;
      if (uRainbow > 0.5) c = mix(c, prism(vU * 0.8 + vV * 0.35 + uTime * 0.1) * 0.9, 0.35 + 0.3 * rim);
      // 夜场：底部电光蓝眼泪冰青 → 中段饱满暖琥珀金 / 珊瑚橘红 → 顶雾轻盈虹彩霓虹水幕（色阶落在高不透明主羽段，一眼惊艳且不死白）
      vec3 nightBase = vec3(0.06, 0.58, 0.66) + uGlow * (0.36 + 0.34 * glint) * (0.65 + 0.35 * streaks);
      vec3 warmGold = vec3(1.0, 0.66, 0.16);
      vec3 warmCoral = vec3(0.98, 0.32, 0.24);
      vec3 midWarm = mix(warmGold, warmCoral, smoothstep(0.28, 0.68, vV + (n1 - 0.5) * 0.18));
      vec3 topPrism = prism(vU * 0.9 + vV * 0.75 - uTime * 0.12) * 0.94;
      float bandMid = smoothstep(0.08, 0.36, vV);
      float bandTop = smoothstep(0.45, 0.78, vV);
      vec3 nightC = mix(nightBase, midWarm * (0.86 + 0.14 * streaks), bandMid * (uRainbow > 0.5 ? 0.94 : 0.75));
      if (uRainbow > 0.5) nightC = mix(nightC, topPrism, bandTop * 0.65);
      c = mix(c, nightC, uNight);
      c = min(c, vec3(0.95));
    } else {
      // 火山间歇水柱
      if (uGeyser < 0.02) discard;
      float streaks = vnoise(vec2(vU * 3.0 + vId, vV * 5.0 - uTime * 2.8));
      a = uGeyser * pow(1.0 - vV, 1.3) * (0.35 + 0.65 * streaks) * 0.85;
      c = mix(vec3(0.9, 0.98, 1.0), uGlow, uNight * 0.5);
    }
    gl_FragColor = vec4(c, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const TRIM_VERT = /* glsl */ `
  attribute float aGroup;
  attribute float aU;
  attribute float aV;
  attribute float aPartInst;
  varying float vGroup;
  varying float vU;
  varying float vV;
  varying vec3 vWorld;
  varying vec3 vN;
  #include <fog_pars_vertex>
  void main() {
    vec3 p = position;
    // 客车实例只保留侧护板（犁头 / 光锥专属机车）
    if (aPartInst > 0.5 && aGroup != 1.0) p = vec3(0.0);
    vGroup = aGroup;
    vU = aU;
    vV = aV;
    mat4 im =
    #ifdef USE_INSTANCING
      instanceMatrix;
    #else
      mat4(1.0);
    #endif
    vec3 transformed = p;
    mat4 mm = modelMatrix * im;
    vec4 wp = mm * vec4(transformed, 1.0);
    vWorld = wp.xyz;
    vN = normalize(mat3(mm) * normal);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const TRIM_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform float uHeadlight;
  uniform float uEmissive;
  uniform float uRainbow;
  uniform vec3 uPrimary;
  uniform vec3 uAccent;
  uniform vec3 uSun;
  uniform vec3 uSunColor;
  varying float vGroup;
  varying float vU;
  varying float vV;
  varying vec3 vWorld;
  varying vec3 vN;
  #include <fog_pars_fragment>
  ${CAM_CLEAR_GLSL}
  vec3 prism(float h) {
    return clamp(0.62 + 0.42 * cos(6.2831853 * (h + vec3(0.0, 0.33, 0.67))), 0.0, 1.0);
  }
  void main() {
    if (mldClearCut(vWorld)) discard;
    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vWorld);
    if (dot(N, V) < 0.0) N = -N;
    vec3 L = normalize(vec3(uSun.x, max(0.15, uSun.y), uSun.z));
    float sunUp = smoothstep(-0.04, 0.22, uSun.y) * (1.0 - uNight * 0.85);
    vec3 sunC = uSunColor / max(1.0, max(uSunColor.r, max(uSunColor.g, uSunColor.b))) * sunUp;
    vec3 H = normalize(L + V);
    float nv = clamp(dot(N, V), 0.0, 1.0);
    float fr = pow(1.0 - nv, 3.0);
    // 半球环境光：上方天光 / 下方海面青蓝反弹，并留 0.16 底光杜绝暗部死黑
    float hemi = N.y * 0.5 + 0.5;
    vec3 sky = mix(vec3(0.34, 0.44, 0.52), vec3(0.10, 0.15, 0.26), uNight);
    vec3 sea = mix(vec3(0.08, 0.30, 0.32), vec3(0.04, 0.12, 0.18), uNight);
    vec3 amb = mix(sea, sky, hemi) + 0.16;
    float ndl = max(dot(N, L), 0.0);
    float dragon = step(1.0, uEmissive);
    vec3 gold = vec3(1.0, 0.70, 0.26);
    vec3 c;
    float a = 1.0;
    if (vGroup < 0.5) {
      // 鲨鳍破浪犁头：涂装漫反射 + 半球反弹 + 双刃亮金描边 + Fresnel 轮廓 + Blinn 高光
      c = uPrimary * (amb + sunC * ndl * 0.8);
      c += sunC * pow(max(dot(N, H), 0.0), 56.0) * 0.6;
      float e = abs(vU * 2.0 - 1.0);
      float blade = smoothstep(0.74, 0.84, e) * (1.0 - smoothstep(0.93, 1.0, e));
      vec3 bladeC = mix(uAccent, gold, 0.55 + 0.35 * dragon);
      c = mix(c, bladeC * (0.82 + 0.18 * uNight), blade * (0.7 + 0.2 * dragon));
      c += mix(vec3(0.55, 0.85, 0.9), gold, dragon) * fr * 0.32;
      c = min(c, vec3(1.05));
    } else if (vGroup < 1.5) {
      // 双侧流光护板：流动能量光带（金龙 / 夜场为暖金 + 朱红珠光鳞纹）
      c = uPrimary * 0.6 * (amb + sunC * ndl * 0.6);
      float strip = smoothstep(0.24, 0.38, vV) * (1.0 - smoothstep(0.62, 0.76, vV));
      float flow = fract(vU * 3.0 - uTime * 1.6);
      float pulse = 0.72 + 0.28 * smoothstep(0.0, 0.25, flow) * (1.0 - smoothstep(0.45, 1.0, flow));
      float scale = 1.0 - smoothstep(0.18, 0.42, abs(fract(vU * 16.0 - uTime * 2.4 + abs(vV - 0.5) * 2.2) - 0.5));
      vec3 glowC = uRainbow > 0.5 ? prism(vU * 2.0 + uTime * 0.2) : uAccent;
      vec3 dragonC = mix(gold, vec3(0.92, 0.20, 0.10), 0.5 + 0.5 * sin(vU * 9.0 - uTime * 3.2));
      dragonC = mix(dragonC, prism(vU * 1.5 + fr + uTime * 0.15), 0.18 * fr + 0.08);
      float lit = max(dragon, uNight);
      glowC = mix(glowC, dragonC, dragon);
      vec3 bandC = glowC * mix(0.78, 1.0, lit) * (0.86 + 0.14 * scale) * 1.1 * pulse;
      c = mix(c, bandC, strip * mix(0.75, 0.95, lit));
      c += gold * scale * strip * 0.08 * lit;
      c += mix(vec3(0.5, 0.8, 0.85), gold, dragon) * fr * 0.16;
      c = min(c, vec3(1.12));
    } else {
      // 体积头灯光锥：柔和前照暖金微光束，轮廓按视角软化
      if (uHeadlight < 0.02) discard;
      a = uHeadlight * pow(1.0 - vV, 1.8) * 0.22 * pow(nv, 1.4);
      c = mix(vec3(1.0, 0.86, 0.58), uAccent, 0.1) * 0.9;
    }
    gl_FragColor = vec4(c, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

/** 外装累积器（机车局部系，+z 前进；铁律 y ≤ 0.72 或 |x| ≥ 0.76）。 */
class TrimAcc {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly grp: number[] = []
  readonly uu: number[] = []
  readonly vv: number[] = []
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, g: number, uv: (p: THREE.Vector3) => [number, number]): void {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize()
    for (const p of [a, b, c]) {
      this.pos.push(p.x, p.y, p.z)
      this.nor.push(n.x, n.y, n.z)
      this.grp.push(g)
      const [u, v] = uv(p)
      this.uu.push(u)
      this.vv.push(v)
    }
  }
  /** 变换后的现成几何（护板盒 / 光锥）。 */
  geo(group: number, g: THREE.BufferGeometry, m: THREE.Matrix4, uv: (p: THREE.Vector3) => [number, number]): void {
    const src = g.index ? g.toNonIndexed() : g
    const P = src.attributes.position
    const N = src.attributes.normal
    const nm = new THREE.Matrix3().getNormalMatrix(m)
    const p = new THREE.Vector3()
    const n = new THREE.Vector3()
    for (let i = 0; i < P.count; i++) {
      p.fromBufferAttribute(P, i).applyMatrix4(m)
      n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize()
      this.pos.push(p.x, p.y, p.z)
      this.nor.push(n.x, n.y, n.z)
      this.grp.push(group)
      const [u, v] = uv(p)
      this.uu.push(u)
      this.vv.push(v)
    }
    if (src !== g) src.dispose()
    g.dispose()
  }
}

function buildTrimGeometry(): THREE.BufferGeometry {
  const acc = new TrimAcc()
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const plowUv = (p: THREE.Vector3): [number, number] => [(p.x + 0.64) / 1.28, (p.y - 0.28) / 0.43]
  // 鲨鳍破浪犁头（z 1.28..2.62，y 0.28..0.71 ≤ 0.72：头排视角下对称收拢在画面底部 15%，流光凌厉不挡轨）
  const tip = V(0, 0.36, 2.62)
  const ridge = V(0, 0.71, 1.32)
  const lt = V(-0.58, 0.65, 1.28)
  const rt = V(0.58, 0.65, 1.28)
  const lb = V(-0.64, 0.28, 1.3)
  const rb = V(0.64, 0.28, 1.3)
  const bb = V(0, 0.28, 1.28)
  acc.tri(tip, lt, ridge, 0, plowUv)
  acc.tri(tip, ridge, rt, 0, plowUv)
  acc.tri(tip, lb, bb, 0, plowUv)
  acc.tri(tip, bb, rb, 0, plowUv)
  acc.tri(lt, lb, tip, 0, plowUv)
  acc.tri(rt, tip, rb, 0, plowUv)
  acc.tri(ridge, lt, lb, 0, plowUv)
  acc.tri(ridge, lb, bb, 0, plowUv)
  acc.tri(ridge, bb, rb, 0, plowUv)
  acc.tri(ridge, rb, rt, 0, plowUv)
  // 双侧流光护板 + 龙翼上沿压条（x = ±0.785 ≥ 0.76，严守 camfix2b 零中心遮挡铁律，消除原黑车壁暗块）
  const panelUv = (p: THREE.Vector3): [number, number] => [(p.z + 0.96) / 1.92, (p.y - 0.36) / 0.6]
  for (const side of [-1, 1]) {
    const box = new THREE.BoxGeometry(0.07, 0.56, 1.92)
    acc.geo(1, box, new THREE.Matrix4().makeTranslation(side * 0.79, 0.64, 0), panelUv)
  }
  // 体积头灯光锥：灯位 (0, 0.62, 1.45)，向前下方照射（全程 y ≤ 0.72）
  const lamp = V(0, 0.62, 1.45)
  const beamDir = V(0, -0.22, 0.975).normalize()
  const cone = new THREE.ConeGeometry(0.9, 4.2, 10, 1, true)
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, -1, 0), beamDir)
  const cm = new THREE.Matrix4().compose(lamp, q, V(1, 1, 1)).multiply(new THREE.Matrix4().makeTranslation(0, -2.1, 0))
  const coneUv = (p: THREE.Vector3): [number, number] => [0, clamp01(new THREE.Vector3().subVectors(p, lamp).dot(beamDir) / 4.2)]
  acc.geo(2, cone, cm, coneUv)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(acc.nor, 3))
  g.setAttribute('aGroup', new THREE.Float32BufferAttribute(acc.grp, 1))
  g.setAttribute('aU', new THREE.Float32BufferAttribute(acc.uu, 1))
  g.setAttribute('aV', new THREE.Float32BufferAttribute(acc.vv, 1))
  g.computeBoundingSphere()
  return g
}

export function createCoasterSpectacle(tier: MldTier, reefs: readonly ReefSpot[], samplePose?: CoasterPoseSampler): CoasterSpectacle {
  const mobile = tier === 'mobile'
  const acc = new HydroAcc()
  buildArch(acc, mobile ? 12 : 22, mobile ? 5 : 8)
  buildCurtain(acc, 1, SPLASH1[0], SPLASH1[2], mobile ? 4 : 6, mobile ? 3 : 5)
  buildCurtain(acc, 2, SPLASH2_XZ[0], SPLASH2_XZ[1], mobile ? 4 : 6, mobile ? 3 : 5)
  buildGeysers(acc, reefs, mobile)
  const hydroGeo = acc.build()
  hydroGeo.setIndex(accIndices.get(acc) ?? [])

  const c = (hex: number) => new THREE.Color(hex)
  const shared = {
    uTime: { value: 0 },
    uNight: { value: 0 },
    uRainbow: { value: 0 },
    uEmissive: { value: 0.75 },
    uPrimary: { value: c(0x2fa58a) },
    uAccent: { value: c(0x4fc3e8) },
  }
  const hydroMat = new THREE.ShaderMaterial({
    name: 'pacific-coaster-hydro',
    fog: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...atmo,
      ...shared,
      uSplashEnv1: { value: 0 },
      uSplashEnv2: { value: 0 },
      uGeyser: { value: 0 },
      uFever: { value: 0 },
      uSeaDeep: { value: c(SPECTACLE_PALETTE.seaDeep) },
      uSeaLight: { value: c(SPECTACLE_PALETTE.seaLight) },
      uFoam: { value: c(SPECTACLE_PALETTE.foam) },
      uGlow: { value: c(SPECTACLE_PALETTE.glow) },
      uNightDeep: { value: c(SPECTACLE_PALETTE.nightDeep) },
      uSun: atmo.uSun,
      uSunColor: atmo.uSunColor,
      uMldClearP: CAM_CLEAR.uMldClearP,
      uMldClearF: CAM_CLEAR.uMldClearF,
    },
    vertexShader: HYDRO_VERT,
    fragmentShader: HYDRO_FRAG,
  })
  const hydroMesh = new THREE.Mesh(hydroGeo, hydroMat)
  hydroMesh.name = 'pacific.coaster-hydro'
  hydroMesh.renderOrder = 3
  hydroMesh.frustumCulled = false
  hydroMesh.castShadow = false
  hydroMesh.receiveShadow = false

  const group = new THREE.Group()
  group.name = 'pacific.coaster-spectacle'
  group.add(hydroMesh)
  const meshes: THREE.Mesh[] = [hydroMesh]

  let trimMesh: THREE.InstancedMesh | null = null
  if (!mobile) {
    const trimGeo = buildTrimGeometry()
    const parts = new Float32Array(TRIM_INSTANCES)
    for (let i = 1; i < TRIM_INSTANCES; i++) parts[i] = 1
    trimGeo.setAttribute('aPartInst', new THREE.InstancedBufferAttribute(parts, 1))
    const trimMat = new THREE.ShaderMaterial({
      name: 'pacific-coaster-trim',
      fog: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...atmo,
        ...shared,
        uHeadlight: { value: 0 },
        uSun: atmo.uSun,
        uSunColor: atmo.uSunColor,
        uMldClearP: CAM_CLEAR.uMldClearP,
        uMldClearF: CAM_CLEAR.uMldClearF,
      },
      vertexShader: TRIM_VERT,
      fragmentShader: TRIM_FRAG,
    })
    trimMesh = new THREE.InstancedMesh(trimGeo, trimMat, TRIM_INSTANCES)
    trimMesh.name = 'pacific.coaster-trim'
    trimMesh.renderOrder = 4
    trimMesh.frustumCulled = false
    trimMesh.castShadow = false
    trimMesh.receiveShadow = false
    trimMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    trimMesh.visible = false
    group.add(trimMesh)
    meshes.push(trimMesh)
  }

  let sampler: CoasterPoseSampler | null = samplePose ?? null
  const poseM = new THREE.Matrix4()
  const zeroM = new THREE.Matrix4().makeScale(0, 0, 0)
  /** 记下列车姿态采样器（桌面车身流光护板逐帧贴车）。 */
  function syncCoursePoses(sample: CoasterPoseSampler): void {
    sampler = sample
  }

  return {
    group,
    meshes,
    tri: triangleCount(group),
    syncCoursePoses,
    setTheme(primaryHex, accentHex, rainbow, dragonMode = false) {
      shared.uPrimary.value.setHex(primaryHex)
      shared.uAccent.value.setHex(accentHex)
      shared.uRainbow.value = rainbow ? 1 : 0
      shared.uEmissive.value = dragonMode ? 1.6 : 0.75
    },
    update(dt, t, night, state) {
      shared.uTime.value = t
      shared.uNight.value = clamp01(night)
      hydroMat.uniforms.uSplashEnv1.value = clamp01(state.splash1)
      hydroMat.uniforms.uSplashEnv2.value = clamp01(state.splash2)
      hydroMat.uniforms.uGeyser.value = clamp01(state.geyser)
      hydroMat.uniforms.uFever.value = state.fever ? 1 : 0
      if (trimMesh) {
        const tm = trimMesh.material as THREE.ShaderMaterial
        const speedGlow = THREE.MathUtils.smoothstep(state.speedNorm, 0.85, 1.25)
        tm.uniforms.uHeadlight.value = state.showTrainTrim ? Math.max(clamp01(night), speedGlow) : 0
        const show = state.showTrainTrim && sampler !== null
        trimMesh.visible = show
        if (show && sampler) {
          for (let i = 0; i < TRIM_INSTANCES; i++) {
            if (sampler(t, i, poseM)) trimMesh.setMatrixAt(i, poseM)
            else trimMesh.setMatrixAt(i, zeroM)
          }
          trimMesh.instanceMatrix.needsUpdate = true
        }
      }
    },
    reset() {
      hydroMat.uniforms.uSplashEnv1.value = 0
      hydroMat.uniforms.uSplashEnv2.value = 0
      hydroMat.uniforms.uGeyser.value = 0
      hydroMat.uniforms.uFever.value = 0
      if (trimMesh) {
        trimMesh.visible = false
        ;(trimMesh.material as THREE.ShaderMaterial).uniforms.uHeadlight.value = 0
      }
    },
    dispose() {
      disposeTree(group)
    },
  }
}