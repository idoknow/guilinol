/**
 * 梦幻水世界 DC #3 · 光学水雾、双层自然彩虹弧、坐骑星砂尾迹与夜场深海荧光粒子引擎（1 DC / Points）。
 *
 * 特点：
 * - 单次 THREE.Points 绘制调用（不计入三角形预算，GPU 软散射圆晕，零方形硬边与塑料光球感）；
 * - 5 组池化粒子（零运行时 GC）：
 *   1. 大水桶撞击水雾 & 池面常驻飞沫微尘；
 *   2. 翻桶后 6.5 s / 黄金潮汐秀期间升起的「自然低饱和光学双彩虹折射弧」；
 *   3. 玩家滑道压弯/涡流冲刺专属坐骑水花星砂尾迹；
 *   4. 吃珍珠/黄金海星/入水时的瞬时爆裂礼花水星；
 *   5. 夜场（night > 0.2）自动浮现的深海青金萤火水露与水母漂浮光尘！
 */
import * as THREE from 'three'
import { WATER_ANCHORS, WATER_PALETTE, WATER_SITE } from './palette.ts'
import { groundHeight } from '../../terrain.ts'

export interface WaterParticlesInput {
  dt: number
  time: number
  night: number
  bucketPouring: boolean
  /** 距离上次大水桶撞击水面的秒数（0..7 秒期间在池上空生成光学折射彩虹弧）。 */
  rainbowAlpha: number
  goldenShow: number
  /** 玩家是否在滑行中（为 true 时从 playerPos 喷射坐骑专属水花与星砂尾迹）。 */
  ridingSlide: boolean
  playerX: number
  playerY: number
  playerZ: number
  boost: number
  trailColor: number
  padSpraying: boolean
}

export interface WaterParticlesSystem {
  readonly points: THREE.Points
  readonly count: number
  /** 在世界位置触发一次瞬时爆裂水星（吃珍珠 / 金海星 / 玩家入水）。 */
  burst(x: number, y: number, z: number, colorHex: number, amount?: number, speed?: number): void
  update(input: WaterParticlesInput): void
  dispose(): void
}

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aMode;
varying vec3 vColor;
varying float vAlpha;
varying float vMode;
uniform float uTime;

void main() {
  vColor = color;
  vAlpha = aAlpha;
  vMode = aMode;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(1.2, -mv.z);
  // 屏幕自适应点径：水雾大而柔，星砂小而亮
  float px = aSize * 380.0 / dist;
  gl_PointSize = clamp(px, 0.0, aMode > 1.5 ? 115.0 : 54.0);
}
`

const FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vMode;

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  float a;
  if (vMode > 1.5) {
    // mode 2: 彩虹光雾 / 柔和水雾 —— 宽柔高斯雾团，无硬边
    a = exp(-r2 * 3.1) * vAlpha;
  } else if (vMode > 0.5) {
    // mode 1: 璀璨星砂 / 夜场萤火水露 —— 精致星芯 + 空气晕
    float core = exp(-r2 * 14.0);
    float halo = exp(-r2 * 3.4) * 0.45;
    a = (core + halo) * vAlpha;
  } else {
    // mode 0: 水花水滴 —— 亮边透芯水珠感
    float ring = exp(-pow(sqrt(r2) - 0.58, 2.0) * 18.0) * 0.35;
    float body = exp(-r2 * 4.5) * 0.85;
    a = (body + ring) * vAlpha;
  }
  gl_FragColor = vec4(vColor, clamp(a, 0.0, 0.92));
  #include <colorspace_fragment>
}
`

/** 自然低饱和光学彩虹 7 色（手绘暖阳滤镜口径，绝无刺眼电子荧光）。 */
const RAINBOW_RGB: readonly (readonly [number, number, number])[] = [
  [0.95, 0.52, 0.50], // 珊瑚红
  [0.97, 0.72, 0.45], // 杏桃橙
  [0.98, 0.90, 0.54], // 柔日光黄
  [0.54, 0.88, 0.68], // 翡翠薄荷绿
  [0.46, 0.85, 0.94], // 天青蓝
  [0.54, 0.68, 0.95], // 矢车菊蓝
  [0.74, 0.60, 0.90], // 淡薰衣草
]

interface DynSlot {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  maxLife: number
  size: number
  mode: number
  r: number
  g: number
  b: number
}

export function createWaterParticles(mobile: boolean): WaterParticlesSystem {
  const sx = WATER_SITE.x
  const sz = WATER_SITE.z
  const sy = groundHeight(sx, sz)
  const A = WATER_ANCHORS
  const poolX = sx + A.poolX
  const poolZ = sz + A.poolZ
  const poolY = sy + A.poolWaterY

  // 槽位划分：彩虹弧 + 夜场萤火 + 动态物理粒子（水雾/尾迹/爆裂）
  const rainbowN = mobile ? 28 : 56 // 双层弧或单层细腻折射弧
  const fireflyN = mobile ? 20 : 44 // 夜场深海荧光水露 & 黄金秀飘落星尘
  const dynN = mobile ? 64 : 140
  const total = rainbowN + fireflyN + dynN

  const pos = new Float32Array(total * 3)
  const col = new Float32Array(total * 3)
  const size = new Float32Array(total)
  const alpha = new Float32Array(total)
  const mode = new Float32Array(total)

  const dyn: DynSlot[] = Array.from({ length: dynN }, () => ({
    x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0,
    life: 0, maxLife: 1, size: 0.2, mode: 0, r: 1, g: 1, b: 1,
  }))
  let cursor = 0
  const tmpC = new THREE.Color()

  const spawn = (
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    maxLife: number, szM: number, md: number, hex: number,
  ) => {
    const d = dyn[cursor]
    cursor = (cursor + 1) % dynN
    tmpC.setHex(hex)
    d.x = x; d.y = y; d.z = z
    d.vx = vx; d.vy = vy; d.vz = vz
    d.life = maxLife; d.maxLife = maxLife
    d.size = szM; d.mode = md
    d.r = tmpC.r; d.g = tmpC.g; d.b = tmpC.b
  }

  // 固定彩虹弧初始布局（横跨水宫戏水池正上方，正面入口/南侧神坛/高空都能完整看见绚丽双彩虹！）
  for (let i = 0; i < rainbowN; i++) {
    const outer = !mobile && i >= rainbowN / 2
    const localIdx = outer ? i - rainbowN / 2 : i
    const span = outer ? rainbowN / 2 : (mobile ? rainbowN : rainbowN / 2)
    const u = localIdx / Math.max(1, span - 1)
    const ang = Math.PI * (0.08 + 0.84 * u)
    const R = outer ? 9.0 : 7.4
    const band = Math.floor(u * 21) % RAINBOW_RGB.length
    const rgb = RAINBOW_RGB[band]
    const localSpan = Math.cos(ang) * R
    pos[i * 3] = poolX + localSpan * 0.72
    pos[i * 3 + 1] = poolY + 1.4 + Math.sin(ang) * (outer ? 7.6 : 6.2)
    pos[i * 3 + 2] = poolZ - localSpan * 0.69
    col[i * 3] = rgb[0]
    col[i * 3 + 1] = rgb[1]
    col[i * 3 + 2] = rgb[2]
    size[i] = outer ? 1.4 : 1.75
    alpha[i] = 0
    mode[i] = 2
  }

  // 夜场萤火水露 / 黄金潮汐星雨种子
  const ffSeeds = Array.from({ length: fireflyN }, (_, i) => {
    const a = (i * 2.39996) % (Math.PI * 2) // 黄金角均匀分布
    const r = 1.6 + Math.sqrt((i + 0.5) / fireflyN) * 8.4
    return { a, r, hOff: (i * 0.37) % 1, speed: 0.35 + (i % 5) * 0.11, gold: i % 3 === 0 }
  })

  const geo = new THREE.BufferGeometry()
  const posA = new THREE.BufferAttribute(pos, 3)
  const colA = new THREE.BufferAttribute(col, 3)
  const sizeA = new THREE.BufferAttribute(size, 1)
  const alphaA = new THREE.BufferAttribute(alpha, 1)
  const modeA = new THREE.BufferAttribute(mode, 1)
  posA.setUsage(THREE.DynamicDrawUsage)
  colA.setUsage(THREE.DynamicDrawUsage)
  sizeA.setUsage(THREE.DynamicDrawUsage)
  alphaA.setUsage(THREE.DynamicDrawUsage)
  modeA.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posA)
  geo.setAttribute('color', colA)
  geo.setAttribute('aSize', sizeA)
  geo.setAttribute('aAlpha', alphaA)
  geo.setAttribute('aMode', modeA)

  const mat = new THREE.ShaderMaterial({
    name: 'dream-water-particles',
    uniforms: { uTime: { value: 0 } },
    vertexShader: VERT,
    fragmentShader: FRAG,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  })

  const points = new THREE.Points(geo, mat)
  points.name = 'dream.water-particles'
  points.frustumCulled = false
  points.renderOrder = 5

  // 简易确定性伪随机，避免高频波动过大
  let rngState = 1337
  const rnd = () => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0
    return rngState / 4294967296
  }

  let emitAcc = 0

  return {
    points,
    count: total,
    burst(x, y, z, colorHex, amount = 14, speed = 3.2) {
      const n = mobile ? Math.max(4, Math.round(amount * 0.55)) : amount
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2
        const sp = speed * (0.45 + rnd() * 0.85)
        spawn(
          x + (rnd() - 0.5) * 0.35,
          y + rnd() * 0.25,
          z + (rnd() - 0.5) * 0.35,
          Math.cos(a) * sp,
          1.4 + rnd() * speed * 0.9,
          Math.sin(a) * sp,
          0.55 + rnd() * 0.55,
          0.22 + rnd() * 0.18,
          1,
          colorHex,
        )
      }
    },
    update(inp) {
      const dt = Math.min(0.08, Math.max(0, inp.dt))
      mat.uniforms.uTime.value = inp.time

      // 1. 光学双彩虹弧（翻桶水雾折射 & 黄金潮汐秀自动渐显，柔和而清晰出片）
      const rb = Math.max(inp.rainbowAlpha, inp.goldenShow * 0.98)
      for (let i = 0; i < rainbowN; i++) {
        const outer = !mobile && i >= rainbowN / 2
        const shimmer = 0.82 + 0.18 * Math.sin(inp.time * 2.1 + i * 0.45)
        alpha[i] = rb * (outer ? 0.38 : 0.66) * shimmer
      }

      // 2. 夜场深海荧光水露 + 黄金潮汐秀飘浮金砂
      const ffVis = Math.max(Math.max(0, (inp.night - 0.12) / 0.88), inp.goldenShow)
      for (let i = 0; i < fireflyN; i++) {
        const idx = rainbowN + i
        if (ffVis < 0.01) {
          alpha[idx] = 0
          continue
        }
        const sd = ffSeeds[i]
        const cycle = (sd.hOff + inp.time * 0.085 * sd.speed) % 1
        const ang = sd.a + inp.time * 0.18 * (i % 2 ? 1 : -1)
        const rad = sd.r + Math.sin(inp.time * 1.1 + i) * 0.45
        pos[idx * 3] = sx + Math.cos(ang) * rad
        pos[idx * 3 + 1] = sy + 0.9 + cycle * 11.5
        pos[idx * 3 + 2] = sz + Math.sin(ang) * rad
        const useGold = inp.goldenShow > 0.25 || sd.gold
        tmpC.setHex(useGold ? WATER_PALETTE.waterGoldGlow : WATER_PALETTE.jellyCyan)
        col[idx * 3] = tmpC.r
        col[idx * 3 + 1] = tmpC.g
        col[idx * 3 + 2] = tmpC.b
        size[idx] = useGold ? 0.28 : 0.24
        mode[idx] = 1
        const env = Math.sin(cycle * Math.PI)
        alpha[idx] = ffVis * env * (0.55 + 0.45 * Math.sin(inp.time * 3.8 + i * 1.9))
      }

      // 3. 持续发射物理粒子（水桶砸池水雾 / 池面喷泉细沫 / 滑道尾迹 / 潮汐踏板喷雾）
      emitAcc += dt * (mobile ? 28 : 56)
      while (emitAcc >= 1) {
        emitAcc -= 1
        if (inp.bucketPouring) {
          const a = rnd() * Math.PI * 2
          const r = rnd() * 2.2
          spawn(
            poolX + Math.cos(a) * r,
            poolY + 0.2,
            poolZ + Math.sin(a) * r,
            Math.cos(a) * (1.8 + rnd() * 2.8),
            2.6 + rnd() * 3.6,
            Math.sin(a) * (1.8 + rnd() * 2.8),
            0.7 + rnd() * 0.6,
            0.55 + rnd() * 0.45,
            2,
            inp.goldenShow > 0.2 ? WATER_PALETTE.waterGoldGlow : WATER_PALETTE.waterFoam,
          )
        } else if (inp.goldenShow > 0.15) {
          const a = rnd() * Math.PI * 2
          spawn(
            poolX + Math.cos(a) * (1.2 + rnd() * 3.4),
            poolY + 1.8 + rnd() * 3.2,
            poolZ + Math.sin(a) * (1.2 + rnd() * 3.4),
            (rnd() - 0.5) * 1.2,
            1.4 + rnd() * 2.2,
            (rnd() - 0.5) * 1.2,
            1.1 + rnd() * 0.7,
            0.3 + rnd() * 0.25,
            1,
            rnd() > 0.35 ? WATER_PALETTE.waterGoldGlow : WATER_PALETTE.jellyCyan,
          )
        } else if (rnd() < 0.35) {
          // 池心喷泉常驻清爽细雾
          const a = rnd() * Math.PI * 2
          spawn(
            poolX + Math.cos(a) * (0.4 + rnd() * 1.2),
            poolY + 0.15,
            poolZ + Math.sin(a) * (0.4 + rnd() * 1.2),
            Math.cos(a) * 0.6,
            1.1 + rnd() * 0.9,
            Math.sin(a) * 0.6,
            0.55 + rnd() * 0.4,
            0.28 + rnd() * 0.18,
            0,
            WATER_PALETTE.waterFoam,
          )
        }
        if (inp.ridingSlide) {
          const boost = inp.boost
          spawn(
            inp.playerX + (rnd() - 0.5) * 0.55,
            inp.playerY - 0.55 + rnd() * 0.25,
            inp.playerZ + (rnd() - 0.5) * 0.55,
            (rnd() - 0.5) * (1.6 + boost * 1.8),
            0.9 + rnd() * (1.5 + boost * 1.6),
            (rnd() - 0.5) * (1.6 + boost * 1.8),
            0.42 + rnd() * 0.32,
            boost > 0.1 ? 0.32 : 0.22,
            boost > 0.1 ? 1 : 0,
            rnd() < 0.55 ? inp.trailColor : WATER_PALETTE.waterFoam,
          )
        }
        if (inp.padSpraying) {
          const a = rnd() * Math.PI * 2
          spawn(
            A.wetPad.x + (rnd() - 0.5) * 0.8,
            groundHeight(A.wetPad.x, A.wetPad.z) + 1.8 + rnd() * 0.7,
            A.wetPad.z + (rnd() - 0.5) * 0.8,
            Math.cos(a) * 1.1,
            0.8 + rnd() * 1.4,
            Math.sin(a) * 1.1,
            0.5 + rnd() * 0.35,
            0.32,
            0,
            WATER_PALETTE.waterFoam,
          )
        }
      }

      // 4. 物理步进动态粒子
      const baseDyn = rainbowN + fireflyN
      for (let i = 0; i < dynN; i++) {
        const d = dyn[i]
        const idx = baseDyn + i
        if (d.life <= 0) {
          alpha[idx] = 0
          continue
        }
        d.life -= dt
        if (d.life <= 0) {
          alpha[idx] = 0
          continue
        }
        const drag = d.mode === 2 ? 0.96 : 0.985
        d.vx *= drag
        d.vz *= drag
        d.vy -= (d.mode === 2 ? 3.2 : 6.8) * dt
        d.x += d.vx * dt
        d.y += d.vy * dt
        d.z += d.vz * dt
        const ratio = d.life / d.maxLife
        pos[idx * 3] = d.x
        pos[idx * 3 + 1] = d.y
        pos[idx * 3 + 2] = d.z
        col[idx * 3] = d.r
        col[idx * 3 + 1] = d.g
        col[idx * 3 + 2] = d.b
        size[idx] = d.size * (d.mode === 2 ? 1.5 - 0.5 * ratio : 0.5 + 0.6 * ratio)
        alpha[idx] = Math.sin(ratio * Math.PI) * (d.mode === 2 ? 0.45 : 0.88)
        mode[idx] = d.mode
      }

      posA.needsUpdate = true
      colA.needsUpdate = true
      sizeA.needsUpdate = true
      alphaA.needsUpdate = true
      modeA.needsUpdate = true
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
