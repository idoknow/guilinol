/**
 * 惊声尖叫特效（纯视觉，帧由宿主 step() 喂，不自建循环）：
 * - 桌面档：1 个 Mesh（同一份动态 BufferGeometry 合批左右两条丝绸气动尾迹带 + 破空音爆扩散双环）
 *   + 1 个 Points（320 颗星尘 / 彩带，aKind 区分形态）。
 * - 移动档：0 个 Mesh（night-lamp.test 保证全园移动档仍 1 DC），仅 1 个 Points（140 颗），
 *   无活跃粒子时 visible = false（0 DC）。
 * 让镜走全园共享 CAM_CLEAR；夜灯开关 uniform 叫 uLit（宿主 atmo 会覆盖 uNight/uSun 同名）。
 */
import * as THREE from 'three'
import { CAM_CLEAR, CAM_CLEAR_GLSL } from '../../../kit.ts'

export interface ScreamFxRig {
  pivotWorld: THREE.Vector3
  discLeft: THREE.Vector3
  discRight: THREE.Vector3
  discNormal: THREE.Vector3
  speed01: number
  fever: boolean
  riding: boolean
  visible: boolean
}

export interface ScreamFx {
  readonly group: THREE.Group
  readonly triCount: number
  setColors(c0: number, c1: number, c2: number): void
  burstStar(pos: THREE.Vector3): void
  burstApex(pos: THREE.Vector3, axisDir: THREE.Vector3, strong: boolean, firework: boolean): void
  burstGround(pos: THREE.Vector3): void
  requestFrameCapture(cb: (canvas: HTMLCanvasElement) => void): void
  step(dt: number, t: number, night: number, rig: ScreamFxRig): void
  reset(): void
  dispose(): void
}

/** 纯视觉抖动 / 形态挑选，不进模拟，无需可复现。 */
const rnd = (): number => Math.random() // rng:visual

const TRAIL_N = 26
const RING_SEG = 28
const RING_LIFE = 1.45
const PUSH_DT = 1 / 60
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)
const smooth = (a: number, b: number, x: number): number => {
  const k = clamp01((x - a) / (b - a))
  return k * k * (3 - 2 * k)
}

// ── 着色器 ───────────────────────────────────────────────────────────────────

const RIBBON_VERT = /* glsl */ `
attribute float aSec;
varying vec2 vUv;
varying float vSec;
varying vec3 vMldCW;
void main() {
  vUv = uv;
  vSec = aSec;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vMldCW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`

const RIBBON_FRAG = /* glsl */ `
uniform float uFxTime, uLit, uBoost, uFever, uRingA;
uniform vec3 uColA, uColB, uColC;
varying vec2 vUv;
varying float vSec;
varying vec3 vMldCW;
${CAM_CLEAR_GLSL}
void main() {
  if (mldClearCut(vMldCW)) discard;
  vec3 col;
  float a;
  if (vSec < 1.5) {
    // 丝绸气动尾迹：长度衰减 × 宽度柔羽化 × 流动细纹丝光
    float lenF = pow(1.0 - vUv.x, 1.55);
    float feather = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.78, 1.0, vUv.y));
    float drift = vUv.x * 26.0 - uFxTime * (3.2 + 2.4 * uFever) + vSec * 2.1;
    float flow = 0.5 + 0.5 * sin(drift + sin(vUv.y * 6.2831 + uFxTime * 1.3) * 1.4);
    float grain = 0.5 + 0.5 * sin(vUv.y * 54.0 + drift * 0.35);
    vec3 silk = mix(uColA, uColB, smoothstep(0.0, 0.55, vUv.x));
    silk = mix(silk, uColC, smoothstep(0.5, 1.0, vUv.x));
    float sheen = pow(flow, 3.0) * (0.24 + 0.18 * uFever) + pow(grain, 6.0) * 0.12;
    col = silk * mix(0.98, 1.15, uLit) + mix(silk, vec3(1.0), 0.32) * sheen * mix(0.55, 0.78, uLit);
    a = lenF * feather * uBoost * mix(0.86, 0.96, uLit);
  } else {
    // 破空音爆双环：径向柔羽化 + 极细方位微光，随 uRingA 柔化消散
    float band = sin(vUv.y * 3.14159);
    float pulse = 0.82 + 0.18 * sin(vUv.x * 50.265 - uFxTime * 9.0);
    col = mix(uColC, mix(uColA, vec3(1.0), 0.3), band) * mix(1.05, 1.25, uLit);
    a = band * pulse * uRingA * mix(0.78, 0.94, uLit);
  }
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

const POINTS_VERT = /* glsl */ `
attribute float aKind, aTint, aSize, aSeed, aSpin, aFade;
uniform float uFxTime, uScale;
uniform vec3 uColA, uColB, uColC, uGold;
varying float vKind, vFade, vAng, vSeed;
varying vec3 vCol, vMldCW;
void main() {
  vKind = aKind;
  vFade = aFade;
  vSeed = aSeed;
  vAng = aSeed * 6.2831 + uFxTime * aSpin;
  vCol = aTint < 0.5 ? uColA : aTint < 1.5 ? uColB : aTint < 2.5 ? uColC : uGold;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vMldCW = wp.xyz;
  vec4 mv = viewMatrix * wp;
  gl_Position = projectionMatrix * mv;
  float tw = 0.85 + 0.15 * sin(uFxTime * 8.0 + aSeed * 50.0);
  gl_PointSize = aFade > 0.002 ? clamp(aSize * tw * uScale / max(0.5, -mv.z), 0.0, 110.0) : 0.0;
}`

const POINTS_FRAG = /* glsl */ `
uniform float uFxTime, uLit;
varying float vKind, vFade, vAng, vSeed;
varying vec3 vCol, vMldCW;
${CAM_CLEAR_GLSL}
void main() {
  if (vFade <= 0.002) discard;
  if (mldClearCut(vMldCW)) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  vec3 col = vCol;
  float a;
  if (vKind < 0.5) {
    // 四角星芒星尘：亮核 + 缓转四向光刺
    float c = cos(vAng * 0.5), s = sin(vAng * 0.5);
    vec2 q = mat2(c, -s, s, c) * p;
    float d = length(q);
    if (d > 1.0) discard;
    float core = exp(-d * d * 10.0);
    float rays = exp(-min(abs(q.x), abs(q.y)) * 16.0) * exp(-d * 2.4);
    a = core + rays * 0.85;
    col = mix(col, vec3(1.0), core * 0.55) * mix(1.0, 1.55, uLit);
  } else {
    // 旋转飞舞的马戏彩带片：长方圆角片 + 翻面明暗
    float c = cos(vAng), s = sin(vAng);
    vec2 q = abs(mat2(c, -s, s, c) * p);
    float chip = (1.0 - smoothstep(0.5, 0.72, q.x)) * (1.0 - smoothstep(0.16, 0.3, q.y));
    if (chip <= 0.004) discard;
    float tumble = 0.55 + 0.45 * abs(cos(vAng * 1.7 + vSeed * 9.0));
    col *= tumble * mix(0.95, 1.35, uLit);
    a = chip;
  }
  float tw = 0.78 + 0.22 * sin(uFxTime * 9.0 + vSeed * 61.0);
  gl_FragColor = vec4(col, a * vFade * tw);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

// ── 工厂 ─────────────────────────────────────────────────────────────────────

export function createScreamFx(tier: 'desktop' | 'mobile'): ScreamFx {
  const desktop = tier === 'desktop'
  const group = new THREE.Group()
  group.name = 'dream.scream-fx'

  // 三色皮肤 + 摘星金（uniform 对象在两份材质间共享，setColors 即时生效；默认暖金香槟，绝不留紫/赛博青）
  const uColA = { value: new THREE.Color(0xf6dfb0) }
  const uColB = { value: new THREE.Color(0xd99b38) }
  const uColC = { value: new THREE.Color(0x8c5214) }
  const uGold = { value: new THREE.Color(0xffd27a) }
  const uFxTime = { value: 0 }
  const uLit = { value: 0 }

  // ── 桌面档：单 Mesh 合批（尾迹带 ×2 + 音爆双环 ×1） ──
  const RIB_VERTS = TRAIL_N * 2
  const RING_VERTS = (RING_SEG + 1) * 4
  const TOTAL_VERTS = desktop ? RIB_VERTS * 2 + RING_VERTS : 0
  const ringBase = RIB_VERTS * 2

  let ribbonMesh: THREE.Mesh | null = null
  let ribbonGeo: THREE.BufferGeometry | null = null
  let ribbonMat: THREE.ShaderMaterial | null = null
  let ribPos: Float32Array | null = null
  const uBoost = { value: 0 }
  const uFever = { value: 0 }
  const uRingA = { value: 0 }

  // 尾迹历史：[0] 最新；side = 盘切向（宽度方向）
  const histPos = [new Float32Array(TRAIL_N * 3), new Float32Array(TRAIL_N * 3)]
  const histSide = [new Float32Array(TRAIL_N * 3), new Float32Array(TRAIL_N * 3)]
  let histPrimed = false
  let pushAcc = 0

  // 音爆双环状态（两枚正交基：内环沿座盘切面 ringU/ringV，外环垂直翻转 ringU/ringN，任意视角皆立体震撼）
  let ringAge = RING_LIFE
  const ringPos = new THREE.Vector3()
  const ringU = new THREE.Vector3(1, 0, 0)
  const ringV = new THREE.Vector3(0, 1, 0)
  const ringN = new THREE.Vector3(0, 0, 1)

  if (desktop) {
    ribPos = new Float32Array(TOTAL_VERTS * 3)
    const uv = new Float32Array(TOTAL_VERTS * 2)
    const sec = new Float32Array(TOTAL_VERTS)
    const idx: number[] = []
    for (let k = 0; k < 2; k++) {
      const base = k * RIB_VERTS
      for (let j = 0; j < TRAIL_N; j++) {
        const v = base + j * 2
        uv[v * 2] = j / (TRAIL_N - 1)
        uv[v * 2 + 1] = 0
        uv[(v + 1) * 2] = j / (TRAIL_N - 1)
        uv[(v + 1) * 2 + 1] = 1
        sec[v] = k
        sec[v + 1] = k
        if (j < TRAIL_N - 1) {
          idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3)
        }
      }
    }
    for (let a = 0; a <= RING_SEG; a++) {
      for (let r = 0; r < 4; r++) {
        const v = ringBase + a * 4 + r
        uv[v * 2] = a / RING_SEG
        uv[v * 2 + 1] = r % 2
        sec[v] = 2
      }
      if (a < RING_SEG) {
        const b0 = ringBase + a * 4
        const b1 = b0 + 4
        for (const r of [0, 2]) {
          idx.push(b0 + r, b1 + r, b0 + r + 1, b0 + r + 1, b1 + r, b1 + r + 1)
        }
      }
    }
    ribbonGeo = new THREE.BufferGeometry()
    const posAttr = new THREE.BufferAttribute(ribPos, 3)
    posAttr.setUsage(THREE.DynamicDrawUsage)
    ribbonGeo.setAttribute('position', posAttr)
    ribbonGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    ribbonGeo.setAttribute('aSec', new THREE.BufferAttribute(sec, 1))
    ribbonGeo.setIndex(idx)
    ribbonMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: {
        uFxTime, uLit, uBoost, uFever, uRingA, uColA, uColB, uColC,
        uMldClearP: CAM_CLEAR.uMldClearP,
        uMldClearF: CAM_CLEAR.uMldClearF,
      },
      vertexShader: RIBBON_VERT,
      fragmentShader: RIBBON_FRAG,
    })
    ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat)
    ribbonMesh.name = 'dream.scream-fx-ribbon'
    ribbonMesh.frustumCulled = false
    ribbonMesh.visible = false
    group.add(ribbonMesh)
  }

  // ── 粒子池：桌面 320 / 移动 140，单 Points ──
  const N = desktop ? 320 : 140
  const pPos = new Float32Array(N * 3)
  const pFade = new Float32Array(N)
  const pKind = new Float32Array(N)
  const pTint = new Float32Array(N)
  const pSize = new Float32Array(N)
  const pSeed = new Float32Array(N)
  const pSpin = new Float32Array(N)
  const vel = new Float32Array(N * 3)
  const life = new Float32Array(N)
  const ttl = new Float32Array(N)
  const grav = new Float32Array(N)
  const drag = new Float32Array(N)
  const flut = new Float32Array(N)
  let cursor = 0
  let activeCount = 0
  let staticDirty = false

  const pointsGeo = new THREE.BufferGeometry()
  const posAttr = new THREE.BufferAttribute(pPos, 3)
  posAttr.setUsage(THREE.DynamicDrawUsage)
  const fadeAttr = new THREE.BufferAttribute(pFade, 1)
  fadeAttr.setUsage(THREE.DynamicDrawUsage)
  pointsGeo.setAttribute('position', posAttr)
  pointsGeo.setAttribute('aFade', fadeAttr)
  const staticAttrs: Record<string, THREE.BufferAttribute> = {
    aKind: new THREE.BufferAttribute(pKind, 1),
    aTint: new THREE.BufferAttribute(pTint, 1),
    aSize: new THREE.BufferAttribute(pSize, 1),
    aSeed: new THREE.BufferAttribute(pSeed, 1),
    aSpin: new THREE.BufferAttribute(pSpin, 1),
  }
  for (const [name, attr] of Object.entries(staticAttrs)) {
    attr.setUsage(THREE.DynamicDrawUsage)
    pointsGeo.setAttribute(name, attr)
  }
  const pointsMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    fog: false,
    uniforms: {
      uFxTime, uLit, uColA, uColB, uColC, uGold,
      uScale: { value: 860 },
      uMldClearP: CAM_CLEAR.uMldClearP,
      uMldClearF: CAM_CLEAR.uMldClearF,
    },
    vertexShader: POINTS_VERT,
    fragmentShader: POINTS_FRAG,
  })
  const points = new THREE.Points(pointsGeo, pointsMat)
  points.name = 'dream.scream-fx-particles'
  points.frustumCulled = false
  points.renderOrder = 999
  points.visible = false
  let pendingCapture: ((canvas: HTMLCanvasElement) => void) | null = null
  points.onAfterRender = (renderer: THREE.WebGLRenderer) => {
    if (!pendingCapture || renderer.getRenderTarget() !== null) return
    const cb = pendingCapture
    pendingCapture = null
    if (activeCount === 0) points.visible = false
    if (renderer.domElement) cb(renderer.domElement)
  }
  const requestFrameCapture = (cb: (canvas: HTMLCanvasElement) => void): void => {
    pendingCapture = cb
    points.visible = true
  }
  group.add(points)

  const spawn = (
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    kind: number, tint: number, size: number,
    lifeS: number, g: number, d: number, f: number, spin: number,
  ): void => {
    const i = cursor
    cursor = (cursor + 1) % N
    const i3 = i * 3
    pPos[i3] = x + (rnd() - 0.5) * 0.4
    pPos[i3 + 1] = y + (rnd() - 0.5) * 0.4
    pPos[i3 + 2] = z + (rnd() - 0.5) * 0.4
    vel[i3] = vx
    vel[i3 + 1] = vy
    vel[i3 + 2] = vz
    pKind[i] = kind
    pTint[i] = tint
    pSize[i] = size
    pSeed[i] = rnd()
    pSpin[i] = spin
    life[i] = lifeS
    ttl[i] = lifeS
    grav[i] = g
    drag[i] = d
    flut[i] = f
    pFade[i] = 0
    staticDirty = true
  }

  /** 均匀球面随机方向写入 out（纯视觉）。 */
  const randDir = (out: THREE.Vector3): THREE.Vector3 => {
    const z = rnd() * 2 - 1
    const a = rnd() * Math.PI * 2
    const r = Math.sqrt(Math.max(0, 1 - z * z))
    return out.set(Math.cos(a) * r, z, Math.sin(a) * r)
  }
  const tmpDir = new THREE.Vector3()
  const tmpRad = new THREE.Vector3()
  const tmpSide = new THREE.Vector3()
  const tmpN = new THREE.Vector3()

  // ── 爆发 ──

  const burstStar = (pos: THREE.Vector3): void => {
    for (let i = 0; i < 24; i++) {
      randDir(tmpDir)
      const sp = 1.2 + rnd() * 2.6
      spawn(
        pos.x, pos.y, pos.z,
        tmpDir.x * sp, tmpDir.y * sp + 1.2, tmpDir.z * sp,
        0, 3, 0.55 + rnd() * 0.75,
        0.9 + rnd() * 0.7, 2.2, 1.6, 0, (rnd() - 0.5) * 2,
      )
    }
  }

  const burstApex = (pos: THREE.Vector3, axisDir: THREE.Vector3, strong: boolean, firework: boolean): void => {
    if (desktop) {
      ringAge = 0
      ringPos.copy(pos)
      tmpN.copy(axisDir)
      if (tmpN.lengthSq() < 1e-6) tmpN.set(0, 0, 1)
      tmpN.normalize()
      ringU.crossVectors(tmpN, THREE.Object3D.DEFAULT_UP)
      if (ringU.lengthSq() < 1e-6) ringU.set(1, 0, 0)
      ringU.normalize()
      ringV.crossVectors(tmpN, ringU).normalize()
      ringN.copy(tmpN)
    }
    const main = desktop ? (strong ? 180 : 80) : (strong ? 100 : 56)
    for (let i = 0; i < main; i++) {
      randDir(tmpDir)
      const confetti = rnd() < 0.55
      const sp = (strong ? 5 : 3) + rnd() * (strong ? 7 : 5)
      spawn(
        pos.x, pos.y, pos.z,
        tmpDir.x * sp, tmpDir.y * sp + 1.5, tmpDir.z * sp,
        confetti ? 1 : 0, i % 3,
        confetti ? 0.5 + rnd() * 0.5 : 0.5 + rnd() * 0.4,
        confetti ? 1.4 + rnd() * 1.0 : 0.9 + rnd() * 0.7,
        confetti ? 2.6 : 1.6, confetti ? 1.1 : 0.9,
        confetti ? 3.5 : 0, (rnd() - 0.5) * (confetti ? 14 : 3),
      )
    }
    if (firework) {
      // 宽幅高空黄金弧线礼花：大颗长寿命金星，扇形抛射，70 m 外仍清晰
      const n = desktop ? 96 : 32
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rnd() * 0.5
        const hs = 3.2 + rnd() * 6.5
        spawn(
          pos.x, pos.y, pos.z,
          Math.cos(a) * hs, 14 + rnd() * 9, Math.sin(a) * hs,
          0, i % 4, 2.2 + rnd() * 1.4,
          2.6 + rnd() * 1.1, 7.8, 0.22, 0, (rnd() - 0.5) * 1.2,
        )
      }
    }
  }

  const burstGround = (pos: THREE.Vector3): void => {
    const n = desktop ? 56 : 32
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2
      const hs = rnd() * 2.2
      const confetti = rnd() < 0.4
      spawn(
        pos.x, pos.y + 0.2, pos.z,
        Math.cos(a) * hs, 5 + rnd() * 7, Math.sin(a) * hs,
        confetti ? 1 : 0, i % 3,
        confetti ? 0.45 + rnd() * 0.4 : 0.5 + rnd() * 0.5,
        1.1 + rnd() * 0.8, 6.5, 0.5,
        confetti ? 2 : 0, (rnd() - 0.5) * (confetti ? 10 : 2),
      )
    }
  }

  // ── 尾迹几何写入 ──

  const pushSample = (rig: ScreamFxRig): void => {
    const discs = [rig.discLeft, rig.discRight]
    for (let k = 0; k < 2; k++) {
      const p = discs[k]
      const hp = histPos[k]
      const hs = histSide[k]
      tmpRad.subVectors(p, rig.pivotWorld)
      tmpSide.crossVectors(rig.discNormal, tmpRad)
      if (tmpSide.lengthSq() < 1e-8) tmpSide.set(1, 0, 0)
      tmpSide.normalize()
      const jump = histPrimed &&
        (p.x - hp[0]) ** 2 + (p.y - hp[1]) ** 2 + (p.z - hp[2]) ** 2 > 100
      if (!histPrimed || jump) {
        for (let j = 0; j < TRAIL_N; j++) {
          hp[j * 3] = p.x
          hp[j * 3 + 1] = p.y
          hp[j * 3 + 2] = p.z
          hs[j * 3] = tmpSide.x
          hs[j * 3 + 1] = tmpSide.y
          hs[j * 3 + 2] = tmpSide.z
        }
      } else {
        hp.copyWithin(3, 0, (TRAIL_N - 1) * 3)
        hs.copyWithin(3, 0, (TRAIL_N - 1) * 3)
        hp[0] = p.x
        hp[1] = p.y
        hp[2] = p.z
        hs[0] = tmpSide.x
        hs[1] = tmpSide.y
        hs[2] = tmpSide.z
      }
    }
    histPrimed = true
  }

  const writeRibbons = (rig: ScreamFxRig, gain: number, feverMix: number): void => {
    if (!ribPos) return
    const width = (0.85 + 1.85 * rig.speed01) * (1 + 0.45 * feverMix) * (rig.riding ? 1.1 : 1)
    for (let k = 0; k < 2; k++) {
      const hp = histPos[k]
      const hs = histSide[k]
      const base = k * RIB_VERTS
      for (let j = 0; j < TRAIL_N; j++) {
        const taper = Math.pow(1 - j / (TRAIL_N - 1), 0.7) * gain
        const w = width * taper
        const v = (base + j * 2) * 3
        const s = j * 3
        ribPos[v] = hp[s] + hs[s] * w
        ribPos[v + 1] = hp[s + 1] + hs[s + 1] * w
        ribPos[v + 2] = hp[s + 2] + hs[s + 2] * w
        ribPos[v + 3] = hp[s] - hs[s] * w
        ribPos[v + 4] = hp[s + 1] - hs[s + 1] * w
        ribPos[v + 5] = hp[s + 2] - hs[s + 2] * w
      }
    }
  }

  const writeRing = (): void => {
    if (!ribPos) return
    if (ringAge >= RING_LIFE) {
      uRingA.value = 0
      for (let v = ringBase; v < ringBase + RING_VERTS; v++) {
        ribPos[v * 3] = ringPos.x
        ribPos[v * 3 + 1] = ringPos.y
        ribPos[v * 3 + 2] = ringPos.z
      }
      return
    }
    const k = ringAge / RING_LIFE
    const ease = 1 - (1 - k) ** 3
    const R = 3.6 + 12.0 * ease
    uRingA.value = (1 - k) ** 1.35
    const rows = [0.64, 0.84, 0.82, 1.06]
    for (let a = 0; a <= RING_SEG; a++) {
      const ang = (a / RING_SEG) * Math.PI * 2
      const ca = Math.cos(ang)
      const sa = Math.sin(ang)
      for (let r = 0; r < 4; r++) {
        const rad = R * rows[r]
        const v = (ringBase + a * 4 + r) * 3
        // 内环 (r<2) 沿座盘平面，外环 (r>=2) 正交立面：侧拍/仰拍/环绕全角度皆饱满清晰
        const bx = r < 2 ? ringV.x : ringN.x
        const by = r < 2 ? ringV.y : ringN.y
        const bz = r < 2 ? ringV.z : ringN.z
        ribPos[v] = ringPos.x + (ringU.x * ca + bx * sa) * rad
        ribPos[v + 1] = ringPos.y + (ringU.y * ca + by * sa) * rad
        ribPos[v + 2] = ringPos.z + (ringU.z * ca + bz * sa) * rad
      }
    }
  }

  // ── 每帧 ──

  let gain = 0
  let feverMix = 0

  const step = (dt: number, t: number, night: number, rig: ScreamFxRig): void => {
    const d = Math.min(Math.max(dt, 0), 0.1)
    uFxTime.value = t
    uLit.value = night
    feverMix += ((rig.fever ? 1 : 0) - feverMix) * Math.min(1, d * 4)
    uFever.value = feverMix
    const target = rig.visible ? smooth(0.04, 0.18, rig.speed01) : 0
    gain += (target - gain) * Math.min(1, d * 4.5)
    uBoost.value = gain
    if (ringAge < RING_LIFE) ringAge += d

    if (rig.visible) {
      pushAcc += d
      let pushes = 0
      while (pushAcc >= PUSH_DT && pushes < 3) {
        pushSample(rig)
        pushAcc -= PUSH_DT
        pushes++
      }
      if (pushes === 3) pushAcc = 0
    }

    // 粒子模拟（重力 / 阻力 / 彩带飘摆 / 淡出）
    activeCount = 0
    for (let i = 0; i < N; i++) {
      if (life[i] <= 0) {
        pFade[i] = 0
        continue
      }
      life[i] -= d
      if (life[i] <= 0) {
        pFade[i] = 0
        continue
      }
      activeCount++
      const i3 = i * 3
      const dragF = Math.max(0, 1 - drag[i] * d)
      vel[i3] *= dragF
      vel[i3 + 1] = vel[i3 + 1] * dragF - grav[i] * d
      vel[i3 + 2] *= dragF
      if (flut[i] > 0) {
        const ph = t * 4.2 + pSeed[i] * 40
        vel[i3] += Math.sin(ph) * flut[i] * d
        vel[i3 + 2] += Math.cos(ph * 0.83) * flut[i] * d
      }
      pPos[i3] += vel[i3] * d
      pPos[i3 + 1] += vel[i3 + 1] * d
      pPos[i3 + 2] += vel[i3 + 2] * d
      const frac = life[i] / ttl[i]
      const attack = clamp01((ttl[i] - life[i]) / 0.08)
      pFade[i] = attack * Math.pow(frac, 0.8)
    }

    group.visible = rig.visible
    if (ribbonMesh) {
      const ringOn = ringAge < RING_LIFE
      ribbonMesh.visible = rig.visible && (gain > 0.015 || ringOn)
      if (ribbonMesh.visible && ribPos && ribbonGeo) {
        writeRibbons(rig, gain, feverMix)
        writeRing()
        ;(ribbonGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true
      }
    }
    points.visible = (rig.visible && activeCount > 0) || pendingCapture !== null
    if (points.visible) {
      posAttr.needsUpdate = true
      fadeAttr.needsUpdate = true
      if (staticDirty) {
        for (const attr of Object.values(staticAttrs)) attr.needsUpdate = true
        staticDirty = false
      }
    }
  }

  const reset = (): void => {
    life.fill(0)
    pFade.fill(0)
    activeCount = 0
    cursor = 0
    gain = 0
    feverMix = 0
    pushAcc = 0
    histPrimed = false
    ringAge = RING_LIFE
    uBoost.value = 0
    uFever.value = 0
    uRingA.value = 0
    fadeAttr.needsUpdate = true
    if (ribbonMesh) ribbonMesh.visible = false
    points.visible = false
  }

  const dispose = (): void => {
    ribbonGeo?.dispose()
    ribbonMat?.dispose()
    pointsGeo.dispose()
    pointsMat.dispose()
    group.clear()
  }

  const triCount = desktop ? (TRAIL_N - 1) * 4 + RING_SEG * 4 : 0

  return {
    group,
    triCount,
    setColors(c0: number, c1: number, c2: number): void {
      uColA.value.setHex(c0)
      uColB.value.setHex(c1)
      uColC.value.setHex(c2)
    },
    burstStar,
    burstApex,
    burstGround,
    requestFrameCapture,
    step,
    reset,
    dispose,
  }
}