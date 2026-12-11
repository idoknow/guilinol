/**
 * 笑满天 · 梦幻城堡 GPU 粒子奇观（L1 · 单 THREE.Points · 1 DC · 0 三角形）。
 *
 * 五大奇观共用一个预分配粒子池（桌面 ~880 粒 / 移动 ~400 粒）与一个自定义 ShaderMaterial
 * （aShape：0 柔焦星芒光晕 / 1 水珠流光 / 2 四角星耀；加色混合、不写深度）：
 * 1. 星辉水镜喷泉：中心 (0, 2.15, 2.2) 三层抛物线水柱 + 8 雕花水口内弧 + 池面银雾星花；
 * 2. 中庭鎏金星尘与成对荧光金蝶：绕喷泉 / 玫瑰窗 / 双阳台螺旋上升，随 resonance 翻倍璀璨；
 * 3. 牌坊立体书星页光蝶：绕 book 局部偏移上空 y 1.1–2.6 m 盘旋，翻页 triggerBookSpark 瞬爆星屑；
 * 4. 五塔尖皇家烟花：真实抛物线升空尾焰 + crown / heart / willow / starburst 四种花型，
 *    launchVolley 支持 mixed（3–8 发）与 sovereign（45 s 分波 18 发多塔齐射），
 *    夜间（night > 0.55）每 22 s 主塔自动轻放 1 枚礼仪星火；升空 / 绽放同帧回调 onFireworkEvent；
 * 5. triggerBurst(localPos, big)：星轨音符 / 投币许愿处的 3D 环形鎏金星爆。
 *
 * 热路径 step() 零每帧对象分配（全部 TypedArray 预分配复用）；环境粒子由时间 t 程序化驱动，
 * 烟花 / 星爆走固定槽位状态机。挂在城堡原点 Group 下即随 CASTLE_ORIGIN 定位；
 * onBeforeRender 复用 kit.glowScale 同步屏幕分辨率缩放。Node 无渲染器时安全运行。
 */
import * as THREE from 'three'
import { glowScale } from '../../../kit.ts'
import { CASTLE_ANCHORS, CASTLE_ORIGIN, CASTLE_PROPS, CASTLE_THEMES, type CastleTheme } from './contract.ts'

export interface CastleParticles {
  readonly points: THREE.Points
  /** 每帧驱动：dt 步长秒、t 全局秒、night 0..1、theme 当前光影主题、resonance 0..1 星轨共鸣。 */
  step(dt: number, t: number, night: number, theme: CastleTheme, resonance: number): void
  /** 烟花齐射：mixed 常规 3–8 发；sovereign 加冕盛典 45 s 分波 18 发多塔齐射（count 被忽略）。 */
  launchVolley(count: number, pattern?: 'mixed' | 'sovereign'): void
  /** 星轨音符 / 许愿互动：城堡局部坐标处炸开 3D 环形鎏金星爆。 */
  triggerBurst(localPos: readonly [number, number, number], big?: boolean): void
  /** 立体书翻页：书页上空瞬爆一圈绚烂星屑。 */
  triggerBookSpark(): void
  reset(): void
  dispose(): void
}

export interface CastleParticlesOpts {
  /** 移动档：粒子池 ~400 粒（桌面 ~880 粒）。 */
  mobile?: boolean
  /**
   * 牌坊立体书的城堡局部偏移，由调用方精确传入：
   * (CASTLE_PROPS.book.x − CASTLE_ORIGIN.x, bookY − gy, CASTLE_PROPS.book.z − CASTLE_ORIGIN.z)。
   */
  book?: { x: number; y: number; z: number }
  /** 烟花升空 / 绽放同帧回调（audio.ts 据此播哨音与绽放声）。 */
  onFireworkEvent?: (kind: 'launch' | 'burst', big: boolean) => void
}

const TAU = Math.PI * 2
const G = 9.8
const FOUNTAIN_Z = CASTLE_ANCHORS.fountain.z
const WATER_Y = CASTLE_ANCHORS.fountain.waterY
const JET_Y = 2.15
const SPIRES = CASTLE_ANCHORS.spires

/** 桌面 / 移动双档池规模（合计 ≈ 880 / 402 粒）。 */
const TIER = {
  desktop: { jets: 24, spoutDrops: 6, mist: 30, dust: 104, pairs: 12, moths: 36, shells: 6, trail: 6, sparks: 64, burstSlots: 3, burstSparks: 48 },
  mobile: { jets: 10, spoutDrops: 3, mist: 12, dust: 56, pairs: 6, moths: 20, shells: 4, trail: 4, sparks: 44, burstSlots: 2, burstSparks: 28 },
} as const

const VERT = /* glsl */ `
attribute float aSize;
attribute float aShape;
attribute float aPhase;
uniform float uScale, uTime;
varying vec3 vColor;
varying float vShape;
varying float vTw;
void main() {
  vColor = color;
  vShape = aShape;
  vTw = 0.82 + 0.18 * sin(uTime * 3.7 + aPhase * 41.0);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uScale / max(0.5, -mv.z), 0.0, 160.0);
}`

const FRAG = /* glsl */ `
varying vec3 vColor;
varying float vShape;
varying float vTw;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float a;
  if (vShape < 0.5) {
    // 柔焦星芒光晕：亮核 + 宽晕 + 十字柔芒
    float core = exp(-r2 * 9.0);
    float halo = exp(-r2 * 2.6) * 0.42;
    float rays = (exp(-abs(p.x) * 7.0) + exp(-abs(p.y) * 7.0)) * exp(-r2 * 1.5) * 0.22;
    a = core + halo + rays;
  } else if (vShape < 1.5) {
    // 水珠流光：竖向拉长泪滴，头部偏上更亮
    vec2 q = vec2(p.x * 2.1, (p.y + 0.22) * 0.8);
    float d2 = dot(q, q);
    a = exp(-d2 * 6.5) + exp(-d2 * 2.0) * 0.25;
  } else {
    // 四角星耀：锐核 + 随 vTw 呼吸的四芒
    float core = exp(-r2 * 11.0);
    float spike = exp(-abs(p.x) * 10.0) * exp(-abs(p.y) * 2.4) + exp(-abs(p.y) * 10.0) * exp(-abs(p.x) * 2.4);
    a = core + spike * (0.45 + 0.55 * vTw);
  }
  a *= vTw;
  gl_FragColor = vec4(vColor * a, a);
  #include <colorspace_fragment>
}`

export function createCastleParticles(opts: CastleParticlesOpts = {}): CastleParticles {
  const cfg = opts.mobile ? TIER.mobile : TIER.desktop
  const book = opts.book ?? { x: CASTLE_PROPS.book.x - CASTLE_ORIGIN.x, y: 0, z: CASTLE_PROPS.book.z - CASTLE_ORIGIN.z }
  const onEvent = opts.onFireworkEvent

  // ── 池分区（固定槽位，全部一次分配） ──────────────────────────────────
  const arcN = cfg.jets * 3 + 8 * cfg.spoutDrops
  const mistBase = arcN
  const dustBase = mistBase + cfg.mist
  const bfBase = dustBase + cfg.dust
  const bookBase = bfBase + cfg.pairs * 2
  const fwBase = bookBase + cfg.moths
  const per = cfg.trail + cfg.sparks
  const burstBase = fwBase + cfg.shells * per
  const N = burstBase + cfg.burstSlots * cfg.burstSparks

  const pos = new Float32Array(N * 3)
  const col = new Float32Array(N * 3)
  const size = new Float32Array(N)
  const shape = new Float32Array(N)
  const phase = new Float32Array(N)
  for (let i = 0; i < N; i++) phase[i] = (i * 0.6180339) % 1

  // 确定性 setup 随机（纯视觉，可复现）
  let seed = 0x2f6e2b1
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }

  // ── 1. 喷泉抛物线弧（中心三层水柱 + 8 水口内弧） ─────────────────────
  const arcO = new Float32Array(arcN * 3)
  const arcV = new Float32Array(arcN * 3)
  const arcT = new Float32Array(arcN)
  const arcP = new Float32Array(arcN)
  const arcSize = new Float32Array(arcN)
  {
    const tierT = [0.95, 1.2, 1.45]
    const tierR = [0.45, 0.85, 1.2]
    let j = 0
    for (let tier = 0; tier < 3; tier++) {
      const T = tierT[tier]!
      const vy = (WATER_Y - JET_Y + 0.5 * G * T * T) / T
      for (let k = 0; k < cfg.jets; k++, j++) {
        const a = j * 2.399963 + tier * 0.42
        const vh = (tierR[tier]! * (0.9 + 0.2 * rnd())) / T
        arcO[j * 3] = 0
        arcO[j * 3 + 1] = JET_Y
        arcO[j * 3 + 2] = FOUNTAIN_Z
        arcV[j * 3] = Math.cos(a) * vh
        arcV[j * 3 + 1] = vy
        arcV[j * 3 + 2] = Math.sin(a) * vh
        arcT[j] = T
        arcP[j] = (k / cfg.jets + tier * 0.31) % 1
        arcSize[j] = 1.3 + tier * 0.25
        shape[j] = 1
      }
    }
    const spoutT = 0.8
    const spoutVy = (WATER_Y - 0.95 + 0.5 * G * spoutT * spoutT) / spoutT
    const spoutVh = (0.7 - 1.45) / spoutT
    for (let s = 0; s < 8; s++) {
      const a = (s / 8) * TAU
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      for (let k = 0; k < cfg.spoutDrops; k++, j++) {
        arcO[j * 3] = ca * 1.45
        arcO[j * 3 + 1] = 0.95
        arcO[j * 3 + 2] = FOUNTAIN_Z + sa * 1.45
        arcV[j * 3] = ca * spoutVh
        arcV[j * 3 + 1] = spoutVy
        arcV[j * 3 + 2] = sa * spoutVh
        arcT[j] = spoutT
        arcP[j] = (k / cfg.spoutDrops + s * 0.13) % 1
        arcSize[j] = 1.35
        shape[j] = 1
      }
    }
  }

  // ── 1b. 池面银雾星花 ─────────────────────────────────────────────────
  const mistA = new Float32Array(cfg.mist)
  const mistR = new Float32Array(cfg.mist)
  const mistT = new Float32Array(cfg.mist)
  const mistP = new Float32Array(cfg.mist)
  for (let i = 0; i < cfg.mist; i++) {
    mistA[i] = rnd() * TAU
    mistR[i] = 0.3 + rnd() * 1.0
    mistT[i] = 1.6 + rnd() * 1.6
    mistP[i] = rnd()
    shape[mistBase + i] = 0
  }

  // ── 2. 中庭上升鎏金星尘（喷泉 / 玫瑰窗 / 双阳台四组螺旋） ────────────
  const dustC = new Float32Array(cfg.dust * 2)
  const dustR = new Float32Array(cfg.dust)
  const dustW = new Float32Array(cfg.dust)
  const dustY0 = new Float32Array(cfg.dust)
  const dustY1 = new Float32Array(cfg.dust)
  const dustT = new Float32Array(cfg.dust)
  const dustP = new Float32Array(cfg.dust)
  const dustSize = new Float32Array(cfg.dust)
  for (let i = 0; i < cfg.dust; i++) {
    const g = i % 4
    const cx = g === 0 ? 0 : g === 1 ? 0 : g === 2 ? -3.2 : 3.2
    const cz = g === 0 ? FOUNTAIN_Z : g === 1 ? -1.2 : 0.9
    const r = g === 0 ? 1.7 + rnd() : g === 1 ? 1.4 + rnd() * 0.8 : 1.0 + rnd() * 0.6
    const y0 = g === 0 ? 0.4 : g === 1 ? 4.8 : 4.3
    const y1 = g === 0 ? 4.6 : g === 1 ? 8.6 : 7.2
    dustC[i * 2] = cx
    dustC[i * 2 + 1] = cz
    dustR[i] = r
    dustW[i] = (0.25 + rnd() * 0.35) * (i % 2 === 0 ? 1 : -1)
    dustY0[i] = y0
    dustY1[i] = y1
    dustT[i] = 6 + rnd() * 5
    dustP[i] = rnd()
    dustSize[i] = 1.2 + rnd() * 1.0
    shape[dustBase + i] = i % 5 === 0 ? 2 : 0
  }

  // ── 2b. 成对荧光金蝶（Lissajous 巡游 + 扑翼双光点） ──────────────────
  const bf = new Float32Array(cfg.pairs * 10)
  for (let p = 0; p < cfg.pairs; p++) {
    const o = p * 10
    bf[o] = (rnd() * 2 - 1) * 3.0
    bf[o + 1] = FOUNTAIN_Z + (rnd() * 2 - 1) * 1.6
    bf[o + 2] = 1.6 + rnd() * 1.8
    bf[o + 3] = 1.2 + rnd() * 1.0
    bf[o + 4] = 0.8 + rnd() * 0.6
    bf[o + 5] = 0.5 + rnd() * 0.4
    bf[o + 6] = 0.13 + rnd() * 0.1
    bf[o + 7] = 0.17 + rnd() * 0.12
    bf[o + 8] = 0.31 + rnd() * 0.16
    bf[o + 9] = 6 + rnd() * 3
    shape[bfBase + p * 2] = 2
    shape[bfBase + p * 2 + 1] = 2
  }

  // ── 3. 牌坊立体书星页光蝶（book 上空 y 1.1–2.6 m 盘旋） ──────────────
  const bmR = new Float32Array(cfg.moths)
  const bmW = new Float32Array(cfg.moths)
  const bmA0 = new Float32Array(cfg.moths)
  const bmT = new Float32Array(cfg.moths)
  const bmP = new Float32Array(cfg.moths)
  const bmSize = new Float32Array(cfg.moths)
  for (let i = 0; i < cfg.moths; i++) {
    bmR[i] = 0.5 + rnd() * 0.45
    bmW[i] = (0.5 + rnd() * 0.6) * (i % 2 === 0 ? 1 : -1)
    bmA0[i] = rnd() * TAU
    bmT[i] = 3.5 + rnd() * 3
    bmP[i] = rnd()
    bmSize[i] = 1.8 + rnd() * 0.8
    shape[bookBase + i] = i % 2 === 0 ? 2 : 0
  }

  // ── 4. 烟花槽位状态（升空尾焰 + 四种花型炸裂） ───────────────────────
  const shells = cfg.shells
  const shT = new Float32Array(shells).fill(-1)
  const shX = new Float32Array(shells)
  const shY = new Float32Array(shells)
  const shZ = new Float32Array(shells)
  const shVx = new Float32Array(shells)
  const shVz = new Float32Array(shells)
  const shRise = new Float32Array(shells)
  const shBurstS = new Float32Array(shells)
  const shYaw = new Float32Array(shells)
  const shPattern = new Uint8Array(shells)
  const shBig = new Uint8Array(shells)
  const shColA = new Float32Array(shells * 3)
  const shColB = new Float32Array(shells * 3)
  for (let s = 0; s < shells; s++) {
    for (let i = 0; i < per; i++) shape[fwBase + s * per + i] = i < cfg.trail ? 0 : i % 3 === 0 ? 2 : 0
  }

  // ── 5. 互动星爆槽位（3D 环形鎏金星爆） ───────────────────────────────
  const bT = new Float32Array(cfg.burstSlots).fill(-1)
  const bX = new Float32Array(cfg.burstSlots)
  const bY = new Float32Array(cfg.burstSlots)
  const bZ = new Float32Array(cfg.burstSlots)
  const bBig = new Uint8Array(cfg.burstSlots)
  const bColA = new Float32Array(cfg.burstSlots * 3)
  const bColB = new Float32Array(cfg.burstSlots * 3)
  const ringDir = new Float32Array(cfg.burstSparks * 3)
  for (let k = 0; k < cfg.burstSparks; k++) {
    const a = (k / cfg.burstSparks) * TAU + rnd() * 0.12
    const up = k % 6 === 0 ? 0.55 + rnd() * 0.3 : (rnd() * 2 - 1) * 0.22
    ringDir[k * 3] = Math.cos(a)
    ringDir[k * 3 + 1] = up
    ringDir[k * 3 + 2] = Math.sin(a)
    for (let s = 0; s < cfg.burstSlots; s++) shape[burstBase + s * cfg.burstSparks + k] = 2
  }

  // ── 发射排队（sovereign 18 发分波） ──────────────────────────────────
  const QCAP = 24
  const qDue = new Float32Array(QCAP)
  const qSpire = new Uint8Array(QCAP)
  const qPattern = new Uint8Array(QCAP)
  const qBig = new Uint8Array(QCAP)
  let qCount = 0
  let clock = 0
  let ceremony = 0
  let ceremonyPattern = 0
  let volleySeq = 0

  // ── 主题色缓存（换主题才重算，热路径只读数字） ───────────────────────
  const cWater = new Float32Array(3)
  const cMist = new Float32Array(3)
  const cPrimary = new Float32Array(3)
  const cAccent = new Float32Array(3)
  const cFwA = new Float32Array(3)
  const cFwB = new Float32Array(3)
  const cTrail = new Float32Array(3)
  const scratch = new THREE.Color()
  let themeId = ''
  function applyTheme(theme: CastleTheme): void {
    themeId = theme.id
    scratch.setHex(theme.water)
    cWater[0] = scratch.r
    cWater[1] = scratch.g
    cWater[2] = scratch.b
    cMist[0] = scratch.r * 0.45 + 0.55
    cMist[1] = scratch.g * 0.45 + 0.55
    cMist[2] = scratch.b * 0.45 + 0.55
    scratch.setHex(theme.primary)
    cPrimary[0] = scratch.r
    cPrimary[1] = scratch.g
    cPrimary[2] = scratch.b
    scratch.setHex(theme.accent)
    cAccent[0] = scratch.r
    cAccent[1] = scratch.g
    cAccent[2] = scratch.b
    scratch.setHex(theme.fireworkA)
    cFwA[0] = scratch.r
    cFwA[1] = scratch.g
    cFwA[2] = scratch.b
    cTrail[0] = scratch.r * 0.65 + 0.35
    cTrail[1] = scratch.g * 0.65 + 0.35
    cTrail[2] = scratch.b * 0.65 + 0.35
    scratch.setHex(theme.fireworkB)
    cFwB[0] = scratch.r
    cFwB[1] = scratch.g
    cFwB[2] = scratch.b
  }
  applyTheme(CASTLE_THEMES[0]!)

  // ── GPU 资源（1 BufferGeometry + 1 ShaderMaterial = 1 DC / 0 △） ─────
  const geo = new THREE.BufferGeometry()
  const posA = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const colA = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage)
  const sizeA = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posA)
  geo.setAttribute('color', colA)
  geo.setAttribute('aSize', sizeA)
  geo.setAttribute('aShape', new THREE.BufferAttribute(shape, 1))
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(book.x * 0.5, 15, book.z * 0.5), 62)
  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: { uScale: { value: 600 }, uTime: { value: 0 } },
    vertexShader: VERT,
    fragmentShader: FRAG,
  })
  const points = new THREE.Points(geo, mat)
  points.name = 'dream.castle:particles'
  points.frustumCulled = false
  points.renderOrder = 7
  points.onBeforeRender = (renderer, _scene, camera) => {
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) mat.uniforms.uScale!.value = glowScale(renderer, camera as THREE.PerspectiveCamera)
  }

  function hide(i: number): void {
    size[i] = 0
    col[i * 3] = 0
    col[i * 3 + 1] = 0
    col[i * 3 + 2] = 0
  }
  function hideRange(base: number, n: number): void {
    for (let i = base; i < base + n; i++) hide(i)
  }
  function put(i: number, x: number, y: number, z: number, r: number, g: number, b: number, a: number, s: number): void {
    pos[i * 3] = x
    pos[i * 3 + 1] = y
    pos[i * 3 + 2] = z
    col[i * 3] = r * a
    col[i * 3 + 1] = g * a
    col[i * 3 + 2] = b * a
    size[i] = s
  }

  // ── 环境奇观写入（程序化，无状态推进） ───────────────────────────────
  function writeAmbient(t: number, night: number, res: number): void {
    const arcGain = 0.6 + 0.4 * night
    for (let j = 0; j < arcN; j++) {
      const T = arcT[j]!
      const u = (t / T + arcP[j]!) % 1
      const tau = u * T
      const fade = u > 0.92 ? (1 - u) / 0.08 : 1
      put(
        j,
        arcO[j * 3]! + arcV[j * 3]! * tau,
        arcO[j * 3 + 1]! + arcV[j * 3 + 1]! * tau - 0.5 * G * tau * tau,
        arcO[j * 3 + 2]! + arcV[j * 3 + 2]! * tau,
        cWater[0]!, cWater[1]!, cWater[2]!,
        0.75 * arcGain * fade,
        arcSize[j]!,
      )
    }
    const mistGain = (0.5 + 0.5 * night) * 0.3
    for (let i = 0; i < cfg.mist; i++) {
      const u = (t / mistT[i]! + mistP[i]!) % 1
      const a = mistA[i]!
      const r = mistR[i]! * (1 + 0.18 * u)
      put(
        mistBase + i,
        Math.cos(a) * r,
        WATER_Y + 0.04 + u * 0.55,
        FOUNTAIN_Z + Math.sin(a) * r,
        cMist[0]!, cMist[1]!, cMist[2]!,
        Math.sin(Math.PI * u) * mistGain,
        2.5 + 3.5 * u,
      )
    }
    const dustGain = (0.3 + 0.55 * night) * (1 + 0.9 * res)
    for (let i = 0; i < cfg.dust; i++) {
      const u = (t / dustT[i]! + dustP[i]!) % 1
      const a = dustP[i]! * TAU + t * dustW[i]!
      const r = dustR[i]!
      const useAccent = i % 4 === 0
      put(
        dustBase + i,
        dustC[i * 2]! + Math.cos(a) * r,
        dustY0[i]! + (dustY1[i]! - dustY0[i]!) * u,
        dustC[i * 2 + 1]! + Math.sin(a) * r,
        useAccent ? cAccent[0]! : cPrimary[0]!,
        useAccent ? cAccent[1]! : cPrimary[1]!,
        useAccent ? cAccent[2]! : cPrimary[2]!,
        Math.sin(Math.PI * u) * dustGain,
        dustSize[i]! * 0.56,
      )
    }
    const bfGain = (0.45 + 0.55 * night) * (1 + 0.9 * res)
    for (let p = 0; p < cfg.pairs; p++) {
      const o = p * 10
      const ph = phase[bfBase + p * 2]!
      const cx = bf[o]! + bf[o + 3]! * Math.sin(t * bf[o + 6]! + ph * TAU)
      const cz = bf[o + 1]! + bf[o + 4]! * Math.sin(t * bf[o + 7]! + ph * 9.4)
      const cy = bf[o + 2]! + bf[o + 5]! * Math.sin(t * bf[o + 8]! + ph * 4.1)
      const flap = Math.abs(Math.sin(t * bf[o + 9]! + ph * 12))
      const heading = t * bf[o + 6]! * 2 + ph * TAU
      const px = Math.cos(heading)
      const pz = -Math.sin(heading)
      const spread = 0.06 + 0.12 * flap
      const a = (0.5 + 0.5 * flap) * bfGain
      put(bfBase + p * 2, cx + px * spread, cy, cz + pz * spread, cAccent[0]!, cAccent[1]!, cAccent[2]!, a, 1.45)
      put(bfBase + p * 2 + 1, cx - px * spread, cy, cz - pz * spread, cAccent[0]!, cAccent[1]!, cAccent[2]!, a, 1.45)
    }
    const bookGain = (0.5 + 0.45 * night) * (1 + 0.6 * res)
    for (let i = 0; i < cfg.moths; i++) {
      const u = (t / bmT[i]! + bmP[i]!) % 1
      const a = bmA0[i]! + t * bmW[i]!
      const r = bmR[i]!
      const useAccent = i % 2 === 0
      put(
        bookBase + i,
        book.x + Math.cos(a) * r * 1.2,
        1.55 + 1.8 * u,
        book.z + Math.sin(a) * r * 1.2,
        useAccent ? cAccent[0]! : cPrimary[0]!,
        useAccent ? cAccent[1]! : cPrimary[1]!,
        useAccent ? cAccent[2]! : cPrimary[2]!,
        Math.sin(Math.PI * u) * bookGain * 0.78,
        bmSize[i]! * 0.58,
      )
    }
  }

  // ── 烟花槽位 ─────────────────────────────────────────────────────────
  function launchShell(spire: number, pattern: number, big: boolean): boolean {
    let s = -1
    for (let i = 0; i < shells; i++) {
      if (shT[i]! < 0) {
        s = i
        break
      }
    }
    if (s < 0) return false
    const sp = SPIRES[Math.abs(spire) % SPIRES.length]!
    shT[s] = 0
    shX[s] = sp[0]
    // 起飞压至城垛与塔腰黄金层，确保绽放中心落在局部 y 13.5~18.5 m（平视与微仰满屏震撼，绝不飞出画面顶缘）
    shY[s] = Math.min(sp[1] - 5.5, 13.2)
    shZ[s] = sp[2]
    shVx[s] = (rnd() * 2 - 1) * 0.45
    shVz[s] = (rnd() * 2 - 1) * 0.45
    shRise[s] = 0.72 + rnd() * 0.28
    shBurstS[s] = pattern === 2 ? 3.0 : big ? 2.6 : 2.1
    shYaw[s] = rnd() * TAU
    shPattern[s] = pattern
    shBig[s] = big ? 1 : 0
    shColA[s * 3] = cFwA[0]!
    shColA[s * 3 + 1] = cFwA[1]!
    shColA[s * 3 + 2] = cFwA[2]!
    shColB[s * 3] = cFwB[0]!
    shColB[s * 3 + 1] = cFwB[1]!
    shColB[s * 3 + 2] = cFwB[2]!
    if (onEvent) onEvent('launch', big)
    return true
  }

  function writeShells(d: number): number {
    let active = 0
    const sparks = cfg.sparks
    const trail = cfg.trail
    for (let s = 0; s < shells; s++) {
      if (shT[s]! < 0) continue
      const base = fwBase + s * per
      const prev = shT[s]!
      const tt = prev + d
      const rise = shRise[s]!
      const burstS = shBurstS[s]!
      if (tt >= rise + burstS) {
        shT[s] = -1
        hideRange(base, per)
        continue
      }
      shT[s] = tt
      active++
      const big = shBig[s] === 1
      if (prev < rise && tt >= rise && onEvent) onEvent('burst', big)
      const x0 = shX[s]!
      const y0 = shY[s]!
      const z0 = shZ[s]!
      if (tt < rise) {
        // 真实抛物线升空：v = g·rise 使炸点恰为顶点；头亮尾渐暗
        const v = G * rise
        for (let i = 0; i < trail; i++) {
          const tr = Math.max(0, tt - i * 0.055)
          const a = (1 - i / trail) * 0.9
          put(
            base + i,
            x0 + shVx[s]! * tr + Math.sin(tr * 9 + s) * 0.12,
            y0 + v * tr - 0.5 * G * tr * tr,
            z0 + shVz[s]! * tr,
            cTrail[0]!, cTrail[1]!, cTrail[2]!,
            a,
            i === 0 ? 4.5 : 3 * (1 - i / trail),
          )
        }
        hideRange(base + trail, sparks)
        continue
      }
      hideRange(base, trail)
      const tau = tt - rise
      const life = tau / burstS
      const pattern = shPattern[s]!
      const yaw = shYaw[s]!
      const cy = Math.cos(yaw)
      const sy = Math.sin(yaw)
      const drag = pattern === 2 ? 1.1 : 1.7
      const grav = pattern === 2 ? 1.0 : 0.55
      const speedBase = big ? 9.8 : 7.0
      const spreadK = (1 - Math.exp(-drag * tau)) / drag
      const drop = 0.5 * G * tau * tau * grav
      const fade = Math.pow(1 - life, 1.6)
      const flash = tau < 0.08 ? 1.5 : 1
      const burstY = y0 + 0.5 * G * rise * rise
      const half = sparks >> 1
      const perArm = Math.max(1, ((sparks * 0.78) / 8) | 0)
      for (let k = 0; k < sparks; k++) {
        let dx = 0
        let dy = 0
        let dz = 0
        let ss = 1
        if (pattern === 0) {
          // crown 皇冠双环：下大环 + 上小环 + 顶部冠尖
          if (k < sparks - 6) {
            const ring = k & 1
            const ang = ((k >> 1) / half) * TAU + ring * 0.16 + yaw
            const rr = ring === 1 ? 0.62 : 1
            dx = Math.cos(ang) * rr
            dz = Math.sin(ang) * rr
            dy = ring === 1 ? 0.34 : 0.05
          } else {
            const ang = ((k - (sparks - 6)) / 6) * TAU + yaw
            dx = Math.cos(ang) * 0.3
            dz = Math.sin(ang) * 0.3
            dy = 0.95
          }
        } else if (pattern === 1) {
          // heart 浪漫心形（竖直平面，随 yaw 转向）
          const th = (k / sparks) * TAU
          const s3 = Math.sin(th)
          const hx = (16 * s3 * s3 * s3) / 17
          const hy = (13 * Math.cos(th) - 5 * Math.cos(2 * th) - 2 * Math.cos(3 * th) - Math.cos(4 * th)) / 17
          const jit = ((k * 73) % 7 - 3) * 0.012
          dx = hx * cy - sy * jit
          dz = hx * sy + cy * jit
          dy = hy + 0.12
        } else if (pattern === 2) {
          // willow 垂丝金柳：球向偏上 + 强重力长寿命
          const fy = 1 - (2 * (k + 0.5)) / sparks
          const fr = Math.sqrt(Math.max(0, 1 - fy * fy))
          const fa = k * 2.399963
          dx = fr * Math.cos(fa)
          dz = fr * Math.sin(fa)
          dy = fy * 0.85 + 0.25
          ss = 0.8
        } else {
          // starburst 八芒星瀑：8 条放射臂 + 少量填充星屑
          if (k < sparks * 0.78) {
            const arm = k % 8
            const row = (k / 8) | 0
            const along = 0.2 + (0.8 * (row + 1)) / perArm
            const ang = (arm / 8) * TAU + yaw
            const ca = Math.cos(ang)
            dx = ca * cy * along
            dy = Math.sin(ang) * along
            dz = ca * sy * along
          } else {
            const fy = 1 - (2 * (k + 0.5)) / sparks
            const fr = Math.sqrt(Math.max(0, 1 - fy * fy))
            const fa = k * 2.399963
            dx = fr * Math.cos(fa) * 0.45
            dz = fr * Math.sin(fa) * 0.45
            dy = fy * 0.45
          }
        }
        const spread = speedBase * ss * spreadK
        const useB = pattern === 2 ? k % 5 === 0 : k % 3 === 0
        const tw = life > 0.55 ? 0.55 + 0.45 * Math.sin(tau * 40 + k * 2.3) : 1
        const a = fade * tw * flash
        put(
          base + trail + k,
          x0 + shVx[s]! * rise + dx * spread,
          burstY + dy * spread - drop,
          z0 + shVz[s]! * rise + dz * spread,
          useB ? shColB[s * 3]! : shColA[s * 3]!,
          useB ? shColB[s * 3 + 1]! : shColA[s * 3 + 1]!,
          useB ? shColB[s * 3 + 2]! : shColA[s * 3 + 2]!,
          a,
          ((big ? 11.5 : 8.8) - 3.6 * life) * flash,
        )
      }
    }
    return active
  }

  // ── 互动星爆槽位 ─────────────────────────────────────────────────────
  function spawnBurst(x: number, y: number, z: number, big: boolean): void {
    let s = -1
    for (let i = 0; i < cfg.burstSlots; i++) {
      if (bT[i]! < 0) {
        s = i
        break
      }
    }
    if (s < 0) s = 0
    bT[s] = 0
    bX[s] = x
    bY[s] = y
    bZ[s] = z
    bBig[s] = big ? 1 : 0
    bColA[s * 3] = cAccent[0]!
    bColA[s * 3 + 1] = cAccent[1]!
    bColA[s * 3 + 2] = cAccent[2]!
    bColB[s * 3] = cPrimary[0]!
    bColB[s * 3 + 1] = cPrimary[1]!
    bColB[s * 3 + 2] = cPrimary[2]!
  }

  function writeBursts(d: number): void {
    for (let s = 0; s < cfg.burstSlots; s++) {
      if (bT[s]! < 0) continue
      const base = burstBase + s * cfg.burstSparks
      const big = bBig[s] === 1
      const lifeS = big ? 1.25 : 0.9
      const tt = bT[s]! + d
      if (tt >= lifeS) {
        bT[s] = -1
        hideRange(base, cfg.burstSparks)
        continue
      }
      bT[s] = tt
      const life = tt / lifeS
      const speed = big ? 4.2 : 2.8
      const spread = (speed * (1 - Math.exp(-2.2 * tt))) / 2.2
      const drop = 0.5 * G * tt * tt * 0.35
      const fade = Math.pow(1 - life, 1.5)
      const flash = tt < 0.07 ? 1.6 : 1
      for (let k = 0; k < cfg.burstSparks; k++) {
        const useB = k % 3 === 0
        const tw = life > 0.5 ? 0.6 + 0.4 * Math.sin(tt * 34 + k * 1.7) : 1
        put(
          base + k,
          bX[s]! + ringDir[k * 3]! * spread,
          bY[s]! + ringDir[k * 3 + 1]! * spread - drop,
          bZ[s]! + ringDir[k * 3 + 2]! * spread,
          useB ? bColB[s * 3]! : bColA[s * 3]!,
          useB ? bColB[s * 3 + 1]! : bColA[s * 3 + 1]!,
          useB ? bColB[s * 3 + 2]! : bColA[s * 3 + 2]!,
          fade * tw * flash,
          ((big ? 5.5 : 4.2) - 2 * life) * flash,
        )
      }
    }
  }

  function pushQueue(due: number, spire: number, pattern: number, big: boolean): void {
    if (qCount >= QCAP) return
    qDue[qCount] = due
    qSpire[qCount] = spire
    qPattern[qCount] = pattern
    qBig[qCount] = big ? 1 : 0
    qCount++
  }

  return {
    points,

    step(dt, t, night, theme, resonance) {
      const d = Math.min(Math.max(dt, 0), 0.1)
      clock += d
      if (theme.id !== themeId) applyTheme(theme)
      const n1 = Math.min(Math.max(night, 0), 1)
      const res = Math.min(Math.max(resonance, 0), 1)
      mat.uniforms.uTime!.value = t
      writeAmbient(t, n1, res)
      for (let i = qCount - 1; i >= 0; i--) {
        if (qDue[i]! <= clock && launchShell(qSpire[i]!, qPattern[i]!, qBig[i] === 1)) {
          qCount--
          qDue[i] = qDue[qCount]!
          qSpire[i] = qSpire[qCount]!
          qPattern[i] = qPattern[qCount]!
          qBig[i] = qBig[qCount]!
        }
      }
      const active = writeShells(d)
      writeBursts(d)
      if (n1 > 0.55 && qCount === 0 && active === 0) {
        ceremony += d
        if (ceremony >= 22) {
          ceremony = 0
          launchShell(0, ceremonyPattern++ % 4, false)
        }
      } else {
        ceremony = 0
      }
      posA.needsUpdate = true
      colA.needsUpdate = true
      sizeA.needsUpdate = true
    },

    launchVolley(count, pattern = 'mixed') {
      ceremony = 0
      if (pattern === 'sovereign') {
        // 45 s 加冕盛典：首波五塔齐射震撼开场，后续 5 波 × 3 发接力，皇冠与心形压轴
        const wavePatterns = [0, 3, 1, 2, 0, 1]
        for (let i = 0; i < SPIRES.length; i++) {
          pushQueue(clock + i * 0.14, i, i === 0 ? 0 : i % 2 === 0 ? 1 : 3, true)
        }
        for (let w = 1; w < 6; w++) {
          const trio = w % 2 === 0 ? [1, 2, 0] : [3, 4, 0]
          for (let i = 0; i < 3; i++) {
            pushQueue(clock + w * 7.2 + i * 0.4, trio[i]!, wavePatterns[w]!, true)
          }
        }
        return
      }
      const n = Math.min(Math.max(Math.round(count), 1), 18)
      const seq = volleySeq++
      for (let i = 0; i < n; i++) {
        pushQueue(clock + i * (0.45 + ((seq + i) % 3) * 0.12), (seq + i) % SPIRES.length, (seq + i) % 4, n >= 6 && i === n - 1)
      }
    },

    triggerBurst(localPos, big = false) {
      spawnBurst(localPos[0], localPos[1], localPos[2], big)
    },

    triggerBookSpark() {
      spawnBurst(book.x, Math.max(book.y + 1.6, 1.9), book.z, true)
    },

    reset() {
      qCount = 0
      ceremony = 0
      shT.fill(-1)
      bT.fill(-1)
      hideRange(fwBase, N - fwBase)
      posA.needsUpdate = true
      colA.needsUpdate = true
      sizeA.needsUpdate = true
    },

    dispose() {
      geo.dispose()
      mat.dispose()
      points.removeFromParent()
    },
  }
}