/**
 * 破浪过山车 L1 · 单 Draw Call GPU 粒子奇观（THREE.Points + 自定义 ShaderMaterial，0 三角形）。
 *
 * - 池化环状写入：桌面 900 / 移动 360 粒，全部状态预分配 TypedArray，运行期零 GC 分配；
 * - aKind 区分四种片元形态：0 晶莹水珠（亮芯 + 偏置高光 + 柔边）、1 弥漫水雾（大尺寸低透明高斯团，随寿命膨胀）、
 *   2 星芒火花（exp 核 + 十字柔芒）、3 流光尾迹 / 蓝眼泪（柔光晕 + 呼吸闪烁）；
 * - NormalBlending + premultipliedAlpha：白天日光下白浪花不发灰发虚，夜里星芒依旧耀眼；
 * - setSkinColors 换涂装（珊瑚海浪 / 熔岩海神 / 星海蓝眼泪 / 至尊金龙破浪），rainbow 实时珠光虹彩；
 * - step 单次上传 dirty buffer；火把暖橙火星与夜间蓝眼泪由 step 持续小量生成。
 * 随机全部走内置确定性 LCG（纯视觉，不进模拟），不用 全局随机数。
 */
import * as THREE from 'three'

export interface CoasterParticles {
  readonly points: THREE.Points
  /** 破浪点扇形抛物线水花 + 大团水雾（power 1..2.5，VIP / 终极巨浪更震撼）。fx/fz = 列车水平前进方向。 */
  emitSplash(x: number, y: number, z: number, fx: number, fz: number, power: number, rainbow?: boolean): void
  /** 列车尾部高速气流光点与尾迹微粒（speedNorm 0..1，fever 换强调色）。 */
  emitTrail(x: number, y: number, z: number, vx: number, vy: number, vz: number, speedNorm: number, fever: boolean): void
  /** 穿环完美 / 快门闪光 / 压弯完美切浪的 3D 礼花爆裂。 */
  emitBurst(x: number, y: number, z: number, count: number, colorHex?: number, rainbow?: boolean): void
  /** 火山礁石喷泉水柱。 */
  emitGeyser(x: number, y: number, z: number, height: number): void
  /** 物理步进 + 火把火星 / 夜间蓝眼泪持续生成 + 单次 dirty 上传。 */
  step(dt: number, t: number, night: number, torchSpots: readonly (readonly [number, number, number])[], lagoonCenter: readonly [number, number]): void
  setSkinColors(primaryHex: number, accentHex: number, rainbow?: boolean): void
  reset(): void
  dispose(): void
}

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aKind;
attribute float aSeed;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
varying float vSeed;
uniform float uTime;
uniform float uRainbow;

vec3 pearl(float h) {
  return 0.74 + 0.26 * cos(6.28318 * (h + vec3(0.0, 0.33, 0.67)));
}

void main() {
  vColor = color;
  // 至尊金龙 / Fever：尾迹与星芒实时柔和珠光虹彩（水花 / 水雾保持白沫）
  if (uRainbow > 0.5 && aKind > 1.5) {
    vColor = mix(color, pearl(fract(aSeed * 0.618 + uTime * 0.12)), 0.85);
  }
  vAlpha = aAlpha;
  vKind = aKind;
  vSeed = aSeed;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(1.2, -mv.z);
  float px = aSize * 340.0 / dist;
  gl_PointSize = clamp(px, 0.0, aKind > 0.5 && aKind < 1.5 ? 68.0 : 42.0);
}
`

const FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vKind;
varying float vSeed;
uniform float uTime;

void main() {
  if (vAlpha <= 0.004) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float a;
  if (vKind < 0.5) {
    // 水珠 / 浪花泡沫：圆润亮芯 + 左上高光点 + 柔和边缘渐变
    float edge = smoothstep(1.0, 0.68, sqrt(r2));
    float body = exp(-r2 * 4.5) * 0.78;
    vec2 hp = p - vec2(-0.32, 0.34);
    float spec = exp(-dot(hp, hp) * 26.0) * 0.85;
    a = (body + spec) * edge * vAlpha;
  } else if (vKind < 1.5) {
    // 弥漫水雾：轻薄柔和海雾，杜绝发白过曝
    a = exp(-r2 * 3.1) * 0.16 * vAlpha;
  } else if (vKind < 2.5) {
    // 星芒火花 / 礼花 / 火把火星：致密核 + 4 向柔和星芒
    float core = exp(-r2 * 11.0);
    float gx = exp(-abs(p.x) * 14.0) * exp(-p.y * p.y * 5.5);
    float gy = exp(-abs(p.y) * 14.0) * exp(-p.x * p.x * 5.5);
    a = (core + (gx + gy) * 0.5 * exp(-r2 * 2.2)) * vAlpha;
  } else {
    // 流光尾迹 / 蓝眼泪：长柔光晕 + 呼吸闪烁
    float breath = 0.72 + 0.28 * sin(uTime * 5.2 + vSeed * 23.0);
    a = exp(-r2 * 3.4) * breath * vAlpha * 0.82;
  }
  a = clamp(a, 0.0, 0.88);
  // 非预乘标准透明混合：先送线性颜色，再经 colorspace_fragment 正确转 sRGB，绝不破坏 rgb<=a 引发核爆白球
  gl_FragColor = vec4(vColor, a);
  #include <colorspace_fragment>
}
`

/** 默认涂装 = 珊瑚海浪（economy.ts COASTER_SKINS coral）。 */
const DEFAULT_PRIMARY = 0x4fc3e8
const DEFAULT_ACCENT = 0xe8662a
const FOAM = 0xf4fbff
const EMBER = 0xff9a3c
const TEAR = 0x24f0e8

export function createCoasterParticles(mobile: boolean): CoasterParticles {
  const cap = mobile ? 360 : 900
  const scaleN = mobile ? 0.5 : 1

  // 池化状态（预分配，环状写入，零每帧 GC）
  const px = new Float32Array(cap)
  const py = new Float32Array(cap)
  const pz = new Float32Array(cap)
  const vx = new Float32Array(cap)
  const vy = new Float32Array(cap)
  const vz = new Float32Array(cap)
  const life = new Float32Array(cap)
  const maxLife = new Float32Array(cap)
  const psize = new Float32Array(cap)
  const kind = new Float32Array(cap)
  const cr = new Float32Array(cap)
  const cg = new Float32Array(cap)
  const cb = new Float32Array(cap)
  const seed = new Float32Array(cap)
  let cursor = 0

  const pos = new Float32Array(cap * 3)
  const col = new Float32Array(cap * 3)
  const size = new Float32Array(cap)
  const alpha = new Float32Array(cap)
  const kinds = new Float32Array(cap)
  const seeds = new Float32Array(cap)

  let rngState = 0x2f6e2b1 >>> 0
  const rnd = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0
    return rngState / 4294967296
  }

  const tmpC = new THREE.Color()
  let primary = new THREE.Color(DEFAULT_PRIMARY)
  let accent = new THREE.Color(DEFAULT_ACCENT)
  let rainbowSkin = false

  const spawn = (
    x: number, y: number, z: number,
    velX: number, velY: number, velZ: number,
    lifeS: number, sizeM: number, k: number,
    r: number, g: number, b: number,
  ) => {
    const i = cursor
    cursor = (cursor + 1) % cap
    px[i] = x; py[i] = y; pz[i] = z
    vx[i] = velX; vy[i] = velY; vz[i] = velZ
    life[i] = lifeS; maxLife[i] = lifeS
    psize[i] = sizeM; kind[i] = k
    cr[i] = r; cg[i] = g; cb[i] = b
    seed[i] = rnd()
  }

  const spawnHex = (x: number, y: number, z: number, velX: number, velY: number, velZ: number, lifeS: number, sizeM: number, k: number, hex: number) => {
    tmpC.setHex(hex)
    spawn(x, y, z, velX, velY, velZ, lifeS, sizeM, k, tmpC.r, tmpC.g, tmpC.b)
  }

  /** 柔和珠光虹彩（rainbow 爆发用，CPU 侧一次性取色）。 */
  const spawnPearl = (x: number, y: number, z: number, velX: number, velY: number, velZ: number, lifeS: number, sizeM: number, k: number) => {
    const h = rnd()
    spawn(x, y, z, velX, velY, velZ, lifeS, sizeM, k,
      0.74 + 0.26 * Math.cos(6.28318 * h),
      0.74 + 0.26 * Math.cos(6.28318 * (h + 0.33)),
      0.74 + 0.26 * Math.cos(6.28318 * (h + 0.67)))
  }

  const geo = new THREE.BufferGeometry()
  const posA = new THREE.BufferAttribute(pos, 3)
  const colA = new THREE.BufferAttribute(col, 3)
  const sizeA = new THREE.BufferAttribute(size, 1)
  const alphaA = new THREE.BufferAttribute(alpha, 1)
  const kindA = new THREE.BufferAttribute(kinds, 1)
  const seedA = new THREE.BufferAttribute(seeds, 1)
  for (const a of [posA, colA, sizeA, alphaA, kindA, seedA]) a.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posA)
  geo.setAttribute('color', colA)
  geo.setAttribute('aSize', sizeA)
  geo.setAttribute('aAlpha', alphaA)
  geo.setAttribute('aKind', kindA)
  geo.setAttribute('aSeed', seedA)

  const mat = new THREE.ShaderMaterial({
    name: 'pacific-coaster-particles',
    uniforms: { uTime: { value: 0 }, uRainbow: { value: 0 } },
    vertexShader: VERT,
    fragmentShader: FRAG,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    premultipliedAlpha: false,
    fog: false,
  })

  const points = new THREE.Points(geo, mat)
  points.name = 'pacific.coaster-particles'
  points.frustumCulled = false
  points.renderOrder = 7

  let dirty = false
  const upload = () => {
    if (!dirty) return
    posA.needsUpdate = true
    colA.needsUpdate = true
    sizeA.needsUpdate = true
    alphaA.needsUpdate = true
    kindA.needsUpdate = true
    seedA.needsUpdate = true
    dirty = false
  }

  let emberAcc = 0
  let tearAcc = 0

  return {
    points,
    emitSplash(x, y, z, fx, fz, power, rainbow = false) {
      const pw = Math.min(2.5, Math.max(1, power))
      const fl = Math.hypot(fx, fz) || 1
      const dx = fx / fl
      const dz = fz / fl
      const sx = -dz
      const sz = dx
      const n = Math.round(30 * pw * scaleN)
      for (let i = 0; i < n; i++) {
        const side = i % 2 === 0 ? 1 : -1
        const lat = (1.1 + rnd() * 2.3) * pw * side
        const up = (2.8 + rnd() * 4.4) * pw
        const fwd = (rnd() - 0.3) * 1.1 * pw
        const useRainbow = rainbow || rainbowSkin
        const lx = x + sx * side * 0.45 + (rnd() - 0.5) * 0.45
        const lz = z + sz * side * 0.45 + (rnd() - 0.5) * 0.45
        if (useRainbow && i % 3 === 0) {
          spawnPearl(lx, y + rnd() * 0.3, lz, sx * lat + dx * fwd, up, sz * lat + dz * fwd, 0.55 + rnd() * 0.55, 0.14 + rnd() * 0.14, 0)
        } else {
          tmpC.setHex(FOAM)
          if (i % 4 === 0) tmpC.lerp(primary, 0.35)
          spawn(lx, y + rnd() * 0.3, lz, sx * lat + dx * fwd, up, sz * lat + dz * fwd, 0.55 + rnd() * 0.55, 0.14 + rnd() * 0.14, 0, tmpC.r, tmpC.g, tmpC.b)
        }
      }
      const nm = Math.round(5 * pw * scaleN)
      for (let i = 0; i < nm; i++) {
        const side = i % 2 === 0 ? 1 : -1
        spawnHex(
          x + sx * side * (0.5 + rnd() * 0.9), y + 0.3 + rnd() * 0.5, z + sz * side * (0.5 + rnd() * 0.9),
          sx * side * (0.45 + rnd() * 0.8) * pw, 0.85 + rnd() * 1.1, sz * side * (0.45 + rnd() * 0.8) * pw,
          1.1 + rnd() * 0.7, (0.65 + rnd() * 0.45) * (0.75 + pw * 0.2), 1, FOAM,
        )
      }
      dirty = true
    },
    emitTrail(x, y, z, velX, velY, velZ, speedNorm, fever) {
      const sn = Math.min(1, Math.max(0, speedNorm))
      const n = mobile ? 1 : 2
      const c = fever ? accent : primary
      for (let i = 0; i < n; i++) {
        spawn(
          x + (rnd() - 0.5) * 0.4, y + (rnd() - 0.5) * 0.3, z + (rnd() - 0.5) * 0.4,
          -velX * 0.12 + (rnd() - 0.5) * 0.8, -velY * 0.12 + (rnd() - 0.5) * 0.6 + 0.3, -velZ * 0.12 + (rnd() - 0.5) * 0.8,
          0.35 + rnd() * 0.35, 0.18 + sn * 0.18 + rnd() * 0.08, 3, c.r, c.g, c.b,
        )
      }
      dirty = true
    },
    emitBurst(x, y, z, count, colorHex, rainbow = false) {
      const n = Math.max(1, Math.round(count * scaleN))
      tmpC.setHex(colorHex ?? (rainbowSkin ? DEFAULT_ACCENT : accent.getHex()))
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2
        const el = (rnd() - 0.35) * Math.PI
        const sp = 2.2 + rnd() * 3.4
        const vx0 = Math.cos(a) * Math.cos(el) * sp
        const vy0 = Math.sin(el) * sp + 1.2
        const vz0 = Math.sin(a) * Math.cos(el) * sp
        if (rainbow || rainbowSkin) {
          spawnPearl(x, y, z, vx0, vy0, vz0, 0.5 + rnd() * 0.6, 0.16 + rnd() * 0.16, 2)
        } else {
          spawn(x, y, z, vx0, vy0, vz0, 0.5 + rnd() * 0.6, 0.16 + rnd() * 0.16, 2, tmpC.r, tmpC.g, tmpC.b)
        }
      }
      dirty = true
    },
    emitGeyser(x, y, z, height) {
      const h = Math.min(8, Math.max(1, height))
      const v0 = Math.sqrt(2 * 7.5 * h)
      const n = Math.round(13 * scaleN)
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2
        const rr = rnd() * 0.5
        spawnHex(
          x + Math.cos(a) * rr * 0.3, y + rnd() * 0.2, z + Math.sin(a) * rr * 0.3,
          Math.cos(a) * rr * 1.4, v0 * (0.72 + rnd() * 0.33), Math.sin(a) * rr * 1.4,
          0.9 + rnd() * 0.7, 0.14 + rnd() * 0.14, 0, FOAM,
        )
      }
      for (let i = 0; i < Math.round(3 * scaleN); i++) {
        spawnHex(x + (rnd() - 0.5) * 0.8, y + h * 0.55 + rnd() * h * 0.3, z + (rnd() - 0.5) * 0.8,
          (rnd() - 0.5) * 0.9, 0.5 + rnd() * 0.6, (rnd() - 0.5) * 0.9,
          1.0 + rnd() * 0.6, 0.7 + rnd() * 0.5, 1, FOAM)
      }
      dirty = true
    },
    step(dt, t, night, torchSpots, lagoonCenter) {
      const d = Math.min(0.08, Math.max(0, dt))
      mat.uniforms.uTime.value = t
      mat.uniforms.uRainbow.value = rainbowSkin ? 1 : 0

      // 持续生成：火把暖橙火星（每支 ≈ 1.6 粒/s）
      emberAcc += d * torchSpots.length * (mobile ? 0.9 : 1.6)
      while (emberAcc >= 1) {
        emberAcc -= 1
        const s = torchSpots[Math.floor(rnd() * torchSpots.length)]
        if (!s) break
        spawnHex(
          s[0] + (rnd() - 0.5) * 0.24, s[1] + rnd() * 0.15, s[2] + (rnd() - 0.5) * 0.24,
          (rnd() - 0.5) * 0.7, 0.9 + rnd() * 1.1, (rnd() - 0.5) * 0.7,
          0.7 + rnd() * 0.6, 0.09 + rnd() * 0.08, 2, EMBER,
        )
        dirty = true
      }
      // 夜间蓝眼泪：湖湾飘浮荧光光点
      const nk = Math.min(1, Math.max(0, (night - 0.15) / 0.85))
      if (nk > 0.01) {
        tearAcc += d * (mobile ? 3 : 7) * nk
        while (tearAcc >= 1) {
          tearAcc -= 1
          const a = rnd() * Math.PI * 2
          const rr = 1.5 + rnd() * 8.5
          spawnHex(
            lagoonCenter[0] + Math.cos(a) * rr, 0.35 + rnd() * 1.1, lagoonCenter[1] + Math.sin(a) * rr,
            (rnd() - 0.5) * 0.4, 0.1 + rnd() * 0.25, (rnd() - 0.5) * 0.4,
            2.4 + rnd() * 1.6, 0.16 + rnd() * 0.14, 3, TEAR,
          )
          dirty = true
        }
      }

      // 物理步进：重力 / 阻力 / 寿命衰减（阻力按 60 fps 基准折算）
      const dragK = d * 60
      for (let i = 0; i < cap; i++) {
        if (life[i] <= 0) {
          if (alpha[i] !== 0) {
            alpha[i] = 0
            dirty = true
          }
          continue
        }
        life[i] -= d
        if (life[i] <= 0) {
          alpha[i] = 0
          dirty = true
          continue
        }
        const k = kind[i]
        const drag = Math.pow(k === 1 ? 0.94 : k === 0 ? 0.985 : k === 2 ? 0.97 : 0.96, dragK)
        vx[i] *= drag
        vz[i] *= drag
        vy[i] = vy[i] * drag - (k === 0 ? 7.5 : k === 1 ? -0.35 : k === 2 ? 3.5 : 0.55) * d
        px[i] += vx[i] * d
        py[i] += vy[i] * d
        pz[i] += vz[i] * d
        const ratio = life[i] / maxLife[i]
        pos[i * 3] = px[i]
        pos[i * 3 + 1] = py[i]
        pos[i * 3 + 2] = pz[i]
        col[i * 3] = cr[i]
        col[i * 3 + 1] = cg[i]
        col[i * 3 + 2] = cb[i]
        size[i] = psize[i] * (k === 1 ? 1.7 - 0.7 * ratio : 0.55 + 0.55 * ratio)
        alpha[i] = Math.sin(Math.min(1, ratio) * Math.PI) * (k === 1 ? 0.8 : 1)
        kinds[i] = k
        seeds[i] = seed[i]
        dirty = true
      }
      upload()
    },
    setSkinColors(primaryHex, accentHex, rainbow = false) {
      primary = new THREE.Color(primaryHex)
      accent = new THREE.Color(accentHex)
      rainbowSkin = rainbow
      mat.uniforms.uRainbow.value = rainbow ? 1 : 0
    },
    reset() {
      life.fill(0)
      alpha.fill(0)
      cursor = 0
      emberAcc = 0
      tearAcc = 0
      dirty = true
      upload()
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}