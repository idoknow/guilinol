/**
 * 旋转木马 100× 电影级 3D 视觉奇观与 GPU 粒子剧场（L1 · Three.js 自定义 GLSL Shader）。
 *
 * 严格遵守笑满天预算与 night-lamp.test.mjs 双档铁律：
 * - 桌面档（mobile = false）：
 *   1) vaultMesh（1 DC，~208△，55m 外自动隐藏）：合批四大常驻奇观（aKind 0=星海华盖内穹顶、1=水镜华光旋转星盘、
 *      2=8 道菲涅尔柔和丁达尔体积光柱、3=中心镜柱流光纱与宝顶星芒光环）。
 *   2) particles（THREE.Points，0△，1 DC，720 颗）：4 态程序化点精灵（柔焦 Bokeh / 四芒星耀 / 孔明灯火 / 流星金尘），
 *      驱动 64 串檐口垂坠星帘、24 匹骏马同频星尾、玩家本命神驹流星长尾、摘星爆炸烟花、32 盏孔明许愿灯升空与高空锦鲤礼花瀑布。
 *   3) rideFxMesh（1 DC，≤ 460△，平时 visible=false 0 DC）：仅骑乘或祈愿/盛典瞬间激活，渲染 8 枚悬浮旋转摘星环
 *      与玩家本命神驹专属 3D 华彩（踏蹄莲华光环 / 鎏金光羽双翼 / 琉璃鹿角星冠 / 祥云背光星轮 / 祈愿冲天光柱）。
 * - 移动档（mobile = true）：
 *   0 个额外 Mesh（严格守住 night-lamp.test.mjs 全 mod 仅 1 个 isMesh 断言！），
 *   仅 1 个 THREE.Points（0△，1 DC，280 颗精华粒子：含檐口星帘 + 10 马星尘 + 摘星环光点环 + 盛典孔明灯/礼花）。
 */
import * as THREE from 'three'
import { CAM_CLEAR, CAM_CLEAR_GLSL, glowScale } from '../../../kit.ts'
import { CAROUSEL_RIG, carouselState } from '../../lands/china/spec.ts'
import type { StarRing } from './game.ts'
import { seatSpot } from './game.ts'
import type { GalaKind, SteedDef, SteedRarity } from './stables.ts'

const TAU = Math.PI * 2
const PI = Math.PI
const DECK = 0.45
const HORSE_Y = 1.52
const HIDE_M = { desktop: 55, mobile: 35 } as const

export interface CarouselFxOptions {
  readonly cx: number
  readonly cz: number
  readonly gy: number
  readonly mobile: boolean
  readonly rings: readonly (readonly [number, number])[]
}

export interface CarouselFxFrame {
  readonly dt: number
  readonly t: number
  readonly night: number
  readonly dist: number
  readonly riding: boolean
  readonly riderSlot: number
  readonly riderLane: number
  readonly steed: SteedDef
  readonly gilded: boolean
  readonly fever: boolean
  readonly feverIntensity: number
  readonly gala: GalaKind
  readonly rings: readonly StarRing[]
  readonly demoSpotlightS: number
}

export interface CarouselFx {
  readonly group: THREE.Group
  update(f: CarouselFxFrame): void
  emitBurst(worldX: number, worldY: number, worldZ: number, hex: number, count?: number, big?: boolean): void
  emitWishCelebration(rarity: SteedRarity, hex: number): void
  emitGalaWave(royal: boolean): void
  /** 注册主画布 present 前同帧抓帧钩子（挂在 renderOrder=999 的 particles.onAfterRender，0 额外 DC）。 */
  setRenderCapture(cb: ((canvas: HTMLCanvasElement) => void) | null): void
  /** 按需单帧离屏竖屏英雄机位抓拍（9:16 专属无玩家背影/无遮阳伞电影机位，0 持续开销，兼容 preserveDrawingBuffer:false）。 */
  requestHeroSnapshot(cb: (canvas: HTMLCanvasElement | null) => void, preset?: 'hero' | 'interior'): void
  stats(): { readonly meshCount: number; readonly pointsCount: number; readonly triangles: number; readonly particleCount: number }
  dispose(): void
}

// ── 1) 常驻四大奇观合并网格（星海华盖 + 水镜星盘 + 8 道丁达尔光柱 + 宝冠星芒） ───────────

interface VaultBuilder {
  pos: number[]
  nor: number[]
  uv: number[]
  col: number[]
  kind: number[]
  phase: number[]
}

function pushTri(
  b: VaultBuilder,
  a: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  n: [number, number, number],
  u1: [number, number],
  u2: [number, number],
  u3: [number, number],
  c: THREE.Color,
  kind: number,
  phase: number,
): void {
  b.pos.push(...a, ...p2, ...p3)
  b.nor.push(...n, ...n, ...n)
  b.uv.push(...u1, ...u2, ...u3)
  b.col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b)
  b.kind.push(kind, kind, kind)
  b.phase.push(phase, phase, phase)
}

function buildVaultGeometry(): THREE.BufferGeometry {
  const b: VaultBuilder = { pos: [], nor: [], uv: [], col: [], kind: [], phase: [] }
  const gold = new THREE.Color(0xffe29a)
  const warm = new THREE.Color(0xffc96e)
  const teal = new THREE.Color(0x52c7ad)

  // Kind 0：星海华盖内穹顶（微拱 16 边形双环盘，r=1.84..7.78，y=5.68→5.18 轻垂至檐下可见区，外明内幽）
  const seg0 = 16
  const rInner = 1.84
  const rMid = 4.85
  const rOuter = 7.78
  const yInner = 5.68
  const yMid = 5.42
  const yOuter = 5.18
  const addRingBand = (ra: number, rb: number, ya: number, yb: number, va: number, vb: number) => {
    for (let i = 0; i < seg0; i++) {
      const a0 = (i / seg0) * TAU
      const a1 = ((i + 1) / seg0) * TAU
      const u0 = i / seg0
      const u1 = (i + 1) / seg0
      const p00: [number, number, number] = [Math.sin(a0) * ra, ya, Math.cos(a0) * ra]
      const p10: [number, number, number] = [Math.sin(a1) * ra, ya, Math.cos(a1) * ra]
      const p01: [number, number, number] = [Math.sin(a0) * rb, yb, Math.cos(a0) * rb]
      const p11: [number, number, number] = [Math.sin(a1) * rb, yb, Math.cos(a1) * rb]
      const n: [number, number, number] = [0, -1, 0]
      pushTri(b, p00, p01, p11, n, [u0, va], [u0, vb], [u1, vb], gold, 0, u0)
      pushTri(b, p00, p11, p10, n, [u0, va], [u1, vb], [u1, va], gold, 0, u0)
    }
  }
  addRingBand(rInner, rMid, yInner, yMid, 0, 0.5)
  addRingBand(rMid, rOuter, yMid, yOuter, 0.5, 1)

  // Kind 1：水镜华光旋转星盘（贴合木转盘顶面 DECK + 0.178 = 0.628，r=1.88..6.95，32 段 = 64△）
  const seg1 = 32
  const rD0 = 1.88
  const rD1 = 6.95
  const yDeck = DECK + 0.178
  for (let i = 0; i < seg1; i++) {
    const a0 = (i / seg1) * TAU
    const a1 = ((i + 1) / seg1) * TAU
    const u0 = i / seg1
    const u1 = (i + 1) / seg1
    const p00: [number, number, number] = [Math.sin(a0) * rD0, yDeck, Math.cos(a0) * rD0]
    const p10: [number, number, number] = [Math.sin(a1) * rD0, yDeck, Math.cos(a1) * rD0]
    const p01: [number, number, number] = [Math.sin(a0) * rD1, yDeck, Math.cos(a0) * rD1]
    const p11: [number, number, number] = [Math.sin(a1) * rD1, yDeck, Math.cos(a1) * rD1]
    const n: [number, number, number] = [0, 1, 0]
    pushTri(b, p00, p11, p01, n, [u0, 0], [u1, 1], [u0, 1], warm, 1, u0)
    pushTri(b, p00, p10, p11, n, [u0, 0], [u1, 0], [u1, 1], warm, 1, u0)
  }

  // Kind 2：天光御柱 —— 8 道从星海华盖内穹斜洒向鎏金骏马圈的柔和暖金丁达尔光束（32△，空气感分明）
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + PI / 8
    const sa = Math.sin(a)
    const ca = Math.cos(a)
    const tx = ca
    const tz = -sa
    const rTop = 3.25
    const rBot = 7.25
    const yTop = 5.45
    const yBot = DECK + 0.20
    const wTop = 0.62
    const wBot = 1.55
    // 两片微倾交叉光幕（切向片 + 径向斜片），各角度柔和立体、绝不似硬锥
    const cTop: [number, number, number] = [sa * rTop, yTop, ca * rTop]
    const cBot: [number, number, number] = [sa * rBot, yBot, ca * rBot]
    const pTL: [number, number, number] = [cTop[0] - tx * wTop, yTop, cTop[2] - tz * wTop]
    const pTR: [number, number, number] = [cTop[0] + tx * wTop, yTop, cTop[2] + tz * wTop]
    const pBL: [number, number, number] = [cBot[0] - tx * wBot, yBot, cBot[2] - tz * wBot]
    const pBR: [number, number, number] = [cBot[0] + tx * wBot, yBot, cBot[2] + tz * wBot]
    const n1: [number, number, number] = [sa, 0.35, ca]
    const ph = i / 8
    pushTri(b, pBL, pBR, pTR, n1, [0, 0], [1, 0], [1, 1], warm, 2, ph)
    pushTri(b, pBL, pTR, pTL, n1, [0, 0], [1, 1], [0, 1], warm, 2, ph)

    const pTL2: [number, number, number] = [cTop[0] - sa * wTop * 0.65, yTop, cTop[2] - ca * wTop * 0.65]
    const pTR2: [number, number, number] = [cTop[0] + sa * wTop * 0.65, yTop, cTop[2] + ca * wTop * 0.65]
    const pBL2: [number, number, number] = [cBot[0] - sa * wBot * 0.65, yBot, cBot[2] - ca * wBot * 0.65]
    const pBR2: [number, number, number] = [cBot[0] + sa * wBot * 0.65, yBot, cBot[2] + ca * wBot * 0.65]
    const n2: [number, number, number] = [tx, 0.25, tz]
    pushTri(b, pBL2, pBR2, pTR2, n2, [0, 0], [1, 0], [1, 1], i % 2 ? warm : gold, 2, ph + 0.5)
    pushTri(b, pBL2, pTR2, pTL2, n2, [0, 0], [1, 1], [0, 1], i % 2 ? warm : gold, 2, ph + 0.5)
  }

  // Kind 3：中心八角镜柱流光纱 + 顶部宝冠星芒光轮（16 + 8 = 24△）
  const rP = 1.88
  for (let i = 0; i < 8; i++) {
    const a0 = ((i - 0.35) / 8) * TAU
    const a1 = ((i + 0.35) / 8) * TAU
    const am = (i / 8) * TAU
    const n: [number, number, number] = [Math.sin(am), 0, Math.cos(am)]
    const p00: [number, number, number] = [Math.sin(a0) * rP, DECK + 0.65, Math.cos(a0) * rP]
    const p10: [number, number, number] = [Math.sin(a1) * rP, DECK + 0.65, Math.cos(a1) * rP]
    const p01: [number, number, number] = [Math.sin(a0) * rP, DECK + 4.75, Math.cos(a0) * rP]
    const p11: [number, number, number] = [Math.sin(a1) * rP, DECK + 4.75, Math.cos(a1) * rP]
    pushTri(b, p00, p10, p11, n, [0, 0], [1, 0], [1, 1], i % 2 ? gold : teal, 3, i / 8)
    pushTri(b, p00, p11, p01, n, [0, 0], [1, 1], [0, 1], i % 2 ? gold : teal, 3, i / 8)
  }
  // 顶部宝冠双层星芒光盘（y=12.05，十字交叉竖片 + 水平晕环）
  const crownY = 12.1
  for (let k = 0; k < 2; k++) {
    const ang = k * (PI / 2)
    const sx = Math.cos(ang) * 1.45
    const sz = Math.sin(ang) * 1.45
    const n: [number, number, number] = [-Math.sin(ang), 0, Math.cos(ang)]
    pushTri(b, [-sx, crownY - 1.15, -sz], [sx, crownY - 1.15, sz], [sx, crownY + 1.15, sz], n, [0, 0], [1, 0], [1, 1], gold, 3.5, k * 0.5)
    pushTri(b, [-sx, crownY - 1.15, -sz], [sx, crownY + 1.15, sz], [-sx, crownY + 1.15, -sz], n, [0, 0], [1, 1], [0, 1], gold, 3.5, k * 0.5)
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2))
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3))
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(b.kind, 1))
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(b.phase, 1))
  g.computeBoundingSphere()
  return g
}

function createVaultMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uSpin: { value: 0 },
      uFever: { value: 0 },
      uGala: { value: 0 },
      uAccent: { value: new THREE.Color(0xffe29a) },
      uMldClearP: CAM_CLEAR.uMldClearP,
      uMldClearF: CAM_CLEAR.uMldClearF,
    },
    vertexShader: /* glsl */ `
      attribute float aKind;
      attribute float aPhase;
      varying vec3 vColor;
      varying vec2 vUv;
      varying float vKind;
      varying float vPhase;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      void main() {
        vColor = color;
        vUv = uv;
        vKind = aKind;
        vPhase = aPhase;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime, uNight, uSpin, uFever, uGala;
      uniform vec3 uAccent;
      varying vec3 vColor;
      varying vec2 vUv;
      varying float vKind;
      varying float vPhase;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      ${CAM_CLEAR_GLSL}

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        if (mldClearCut(vWorldPos)) discard;
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float energy = clamp(uFever * 0.85 + uGala * 0.95, 0.0, 1.35);
        float lumScale = mix(0.42, 1.0, uNight) + energy * 0.55;
        vec3 warmGold = vec3(1.0, 0.72, 0.24);
        vec3 jadeTint = vec3(0.08, 0.64, 0.45);
        vec3 crimsonTint = vec3(0.88, 0.11, 0.05);
        vec3 galaTint = mix(warmGold, mix(uAccent, crimsonTint, step(1.5, uGala) * 0.45), clamp(energy * 0.55, 0.0, 0.7));

        vec3 rgb = vec3(0.0);
        float alpha = 0.0;

        if (vKind < 0.5) {
          // ── Kind 0: 星海华盖内穹顶（实景核心灵魂：放射灯带 + 千颗暖金星海 + 旋转流光） ──
          float ang = vUv.x * 6.2831853;
          float r = vUv.y;
          // 16 道放射鎏金织锦光丝
          float spoke = pow(0.5 + 0.5 * cos(ang * 16.0), 18.0) * smoothstep(0.0, 0.12, r) * smoothstep(1.0, 0.85, r);
          // 3 圈同心灯珠环
          float ringLine = exp(-pow((r - 0.26) * 28.0, 2.0)) + exp(-pow((r - 0.62) * 26.0, 2.0)) + exp(-pow((r - 0.91) * 32.0, 2.0));
          // 精密排列的锐利星点灯海（收紧光斑半径 exp(-95*d^2)，彻底告别糊块椭圆，颗颗如真星！）
          vec2 cell = vec2(vUv.x * 56.0, r * 16.0);
          vec2 cid = floor(cell);
          vec2 cf = fract(cell) - 0.5;
          float h = hash21(cid);
          vec2 jitter = (vec2(hash21(cid + 13.7), hash21(cid + 71.3)) - 0.5) * 0.44;
          float dStar = length(cf - jitter);
          float twinkle = 0.45 + 0.55 * sin(uTime * (2.2 + h * 3.4) + h * 41.0);
          float star = exp(-dStar * dStar * 96.0) * step(0.32, h) * twinkle;
          // 次级更细密星尘
          vec2 cell2 = vec2(vUv.x * 112.0 + uSpin * 0.3, r * 28.0);
          float h2 = hash21(floor(cell2));
          float d2 = length(fract(cell2) - 0.5);
          float dust = exp(-d2 * d2 * 110.0) * step(0.64, h2) * (0.5 + 0.5 * sin(uTime * 4.0 + h2 * 29.0));
          // 随转盘流淌的温柔暖金极光波
          float wave = 0.5 + 0.5 * sin(ang * 3.0 - uSpin * 2.0 - uTime * 0.8 + r * 4.5);
          float aura = pow(wave, 3.0) * (0.08 + 0.14 * energy) * smoothstep(0.0, 0.25, r) * smoothstep(1.0, 0.72, r);
          // 边缘渐隐（克制曝光、颗颗锐利，彻底杜绝顶棚糊成白黄块！）
          float edge = smoothstep(0.0, 0.08, r) * smoothstep(1.0, 0.88, r);
          float sig = (spoke * 0.34 + ringLine * 0.30 + star * 1.35 + dust * 0.62 + aura) * edge;
          vec3 starCol = mix(warmGold, mix(galaTint, jadeTint, h * 0.22), energy * 0.42);
          rgb = starCol * (0.48 + 0.56 * uNight + 0.24 * energy);
          alpha = clamp(sig * (0.28 + 0.36 * uNight + 0.16 * energy), 0.0, 0.72);
        } else if (vKind < 1.5) {
          // ── Kind 1: 水镜华光旋转星盘（清晰锐利十二星轨鎏金罗盘，严防过曝洗白） ──
          float ang = vUv.x * 6.2831853 - uSpin;
          float r = vUv.y;
          float c1 = exp(-pow((r - 0.18) * 44.0, 2.0));
          float c2 = exp(-pow((r - 0.48) * 40.0, 2.0));
          float c3 = exp(-pow((r - 0.76) * 42.0, 2.0));
          float c4 = exp(-pow((r - 0.92) * 48.0, 2.0));
          float rays = pow(0.5 + 0.5 * cos(ang * 12.0), 22.0) * smoothstep(0.04, 0.18, r) * smoothstep(0.98, 0.82, r);
          float ripple = (0.5 + 0.5 * sin(r * 26.0 - uTime * 2.2 + sin(ang * 6.0) * 1.4)) * 0.14;
          float horseGlow = pow(0.5 + 0.5 * cos(ang * 10.0), 6.0) * exp(-pow((r - 0.80) * 7.5, 2.0)) * 0.32;
          float fresnel = mix(0.55, 1.0, pow(1.0 - abs(dot(vWorldNorm, viewDir)), 1.5));
          float edge = smoothstep(0.0, 0.05, r) * smoothstep(1.0, 0.92, r);
          float sig = ((c1 + c2 + c3 + c4) * 0.44 + rays * 0.38 + horseGlow + ripple * (0.3 + 0.5 * uNight)) * fresnel * edge;
          rgb = mix(warmGold, galaTint, energy * 0.4) * (0.46 + 0.52 * uNight + 0.22 * energy);
          alpha = clamp(sig * (0.24 + 0.32 * uNight + 0.14 * energy), 0.0, 0.48);
        } else if (vKind < 2.5) {
          // ── Kind 2: 8 道丝绒质感丁达尔暖金体积光柱（空灵透亮、不洗白后方精雕骏马） ──
          float across = pow(sin(vUv.x * 3.14159265), 2.3);
          float vert = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.08, vUv.y);
          float facing = mix(0.45, 1.0, abs(dot(vWorldNorm, viewDir)));
          float mote = 0.76 + 0.24 * sin(vUv.y * 22.0 + uTime * 1.3 + vPhase * 12.0) * sin(vUv.x * 11.0 - uTime * 0.7);
          float pulse = 0.86 + 0.14 * sin(uTime * 1.6 + vPhase * 6.2831853);
          float baseA = mix(0.045, 0.16, uNight) + energy * 0.09;
          float sig = across * vert * facing * mote * pulse * baseA;
          rgb = mix(warmGold, galaTint, energy * 0.4) * (0.64 + 0.38 * uNight + 0.20 * energy);
          alpha = clamp(sig, 0.0, 0.26);
        } else if (vKind < 3.2) {
          // ── Kind 3: 中心八角镜柱极轻金纱（严防叠亮 rides.ts 镜板变白块！） ──
          float across = pow(sin(vUv.x * 3.14159265), 2.4);
          float vert = smoothstep(0.0, 0.20, vUv.y) * smoothstep(1.0, 0.80, vUv.y);
          float band = exp(-pow((vUv.y - 0.12) * 8.0, 2.0)) + exp(-pow((vUv.y - 0.88) * 8.0, 2.0));
          float sig = across * vert * band * (0.04 + 0.06 * uNight + 0.05 * energy);
          rgb = mix(warmGold, jadeTint, 0.35) * 0.65;
          alpha = clamp(sig, 0.0, 0.10);
        } else {
          // ── Kind 3.5: 宝顶星芒光晕 ──
          vec2 p = vUv * 2.0 - 1.0;
          float d = length(p);
          float core = exp(-d * d * 8.5);
          float crossRay = exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 2.4) + exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.4);
          float tw = 0.82 + 0.18 * sin(uTime * 2.6 + vPhase * 6.28);
          float sig = (core * 0.9 + crossRay * 0.52) * tw * smoothstep(1.0, 0.15, d);
          rgb = mix(warmGold, galaTint, energy * 0.45) * (0.7 + 0.65 * uNight + 0.35 * energy);
          alpha = clamp(sig * (0.32 + 0.56 * uNight + 0.28 * energy), 0.0, 0.86);
        }

        gl_FragColor = vec4(rgb, alpha);
        #include <colorspace_fragment>
      }
    `,
  })
}

// ── 2) 多态 0△ GPU 粒子剧场（星帘 / 骏马星尾 / 玩家流星 / 摘星烟花 / 孔明灯 / 锦鲤礼花） ──

function createParticleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 600 },
      uNight: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute float aShape;
      uniform float uTime, uScale;
      varying vec3 vColor;
      varying float vShape;
      varying float vTw;
      varying float vNear;
      void main() {
        vColor = color;
        vShape = aShape;
        vTw = 0.78 + 0.22 * sin(uTime * 3.4 + aPhase * 37.0);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float distZ = -mv.z;
        vNear = smoothstep(0.65, 2.2, distZ);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (aSize <= 0.001 || vNear <= 0.01) ? 0.0 : clamp(aSize * uScale / max(0.65, distZ), 0.0, 48.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      varying vec3 vColor;
      varying float vShape;
      varying float vTw;
      varying float vNear;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float a = 0.0;
        vec3 col = vColor;
        if (vShape < 0.5) {
          // 0: 柔焦暖金散景 Bokeh（外柔内润）
          float r = sqrt(r2);
          float core = exp(-r2 * 6.5) * 0.82;
          float rim = exp(-pow((r - 0.62) * 7.0, 2.0)) * 0.30;
          a = (core + rim) * vTw;
        } else if (vShape < 1.5) {
          // 1: 四芒十字星耀 Starburst
          float core = exp(-r2 * 14.0);
          float rays = exp(-abs(p.x) * 12.0) * exp(-abs(p.y) * 2.5) + exp(-abs(p.y) * 12.0) * exp(-abs(p.x) * 2.5);
          a = (core + rays * 0.55) * vTw * smoothstep(1.0, 0.2, sqrt(r2));
        } else if (vShape < 2.5) {
          // 2: 清晰上宽下收梯形孔明灯轮廓（暖橘宣纸灯罩 + 底部明烛火芯 + 顶部轻压暗边，告别模糊圆球）
          float halfW = mix(0.36, 0.56, clamp((1.0 - p.y) * 0.5, 0.0, 1.0));
          float boxX = smoothstep(halfW + 0.12, halfW - 0.06, abs(p.x));
          float boxY = smoothstep(0.86, 0.64, abs(p.y));
          float lanternMask = boxX * boxY;
          float halo = exp(-r2 * 4.0) * 0.35;
          float flame = exp(-dot(p - vec2(0.0, 0.38), p - vec2(0.0, 0.38)) * 22.0);
          float topShade = mix(0.68, 1.0, smoothstep(-0.8, 0.4, p.y));
          col = mix(vColor * topShade, vec3(1.0, 0.96, 0.78), flame * 0.85);
          a = (lanternMask * 0.88 + halo + flame * 0.65) * vTw;
        } else {
          // 3: 柔和流光星尘 Trail
          a = exp(-r2 * 5.2) * 0.92 * vTw;
        }
        float boost = mix(0.75, 1.15, uNight);
        a *= boost * vNear;
        gl_FragColor = vec4(col * a, a);
        #include <colorspace_fragment>
      }
    `,
  })
}

interface BurstParticle {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  maxLife: number
  size: number
  r: number
  g: number
  b: number
  shape: number
  gravity: number
  drag: number
}

// ── 3) 骑乘动态 3D 华彩网格（摘星金环 × 8 + 神驹莲华脚环 + 光羽翼 + 鹿角 + 背光轮 + 祈愿光柱） ──

const MAX_STAR_RINGS = 8
const RING_SEGS = 12
const FOOT_SEGS = 12
const HALO_SEGS = 12
// 顶点槽划分（每个三角 3 顶点，零 GC 动态写）：
// - 8 枚摘星环：每枚 12 段 × 2 三角 = 24△ = 72 顶点 → 576 顶点
// - 踏蹄莲华光环：12 段 × 2 三角 = 24△ = 72 顶点
// - 鎏金光羽双翼：左右各 4 羽片 × 2 三角 = 16△ = 48 顶点
// - 琉璃鹿角星冠：左右各 3 枝 × 2 三角 = 12△ = 36 顶点
// - 祥云背光星轮：12 段 × 2 三角 = 24△ = 72 顶点
// - 祈愿/盛典冲天光柱：6 片 × 2 三角 = 12△ = 36 顶点
// - 皇家盛典双锦鲤游龙流光丝带：2 条 × 18 段 × 2 三角 = 72△ = 216 顶点
// 总计：1056 顶点 = 352△（远低于 520△ 上限！）
const RIBBON_SEGS = 18
const RIDE_VERTS = MAX_STAR_RINGS * RING_SEGS * 6 + FOOT_SEGS * 6 + 48 + 36 + HALO_SEGS * 6 + 36 + 2 * RIBBON_SEGS * 6

function createRideFxMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uMldClearP: CAM_CLEAR.uMldClearP,
      uMldClearF: CAM_CLEAR.uMldClearF,
    },
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      varying vec3 vColor;
      varying float vAlpha;
      varying vec3 vWorldPos;
      void main() {
        vColor = color;
        vAlpha = aAlpha;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vColor;
      varying float vAlpha;
      varying vec3 vWorldPos;
      ${CAM_CLEAR_GLSL}
      void main() {
        if (vAlpha <= 0.002 || mldClearCut(vWorldPos)) discard;
        float shimmer = 0.86 + 0.14 * sin(uTime * 5.0 + vWorldPos.y * 4.0);
        // AdditiveBlending 会再乘 alpha，rgb 保持纯饱和金/朱红（防平方衰减变暗发灰）
        vec3 c = vColor * shimmer * 1.15;
        gl_FragColor = vec4(c, vAlpha);
        #include <colorspace_fragment>
      }
    `,
  })
}

export function createCarouselFx(opts: CarouselFxOptions): CarouselFx {
  const { cx, cz, gy, mobile, rings: horseRings } = opts
  const group = new THREE.Group()
  group.name = 'china.carousel-fx'
  group.position.set(cx, gy, cz)

  // 缓存马位列表（用于 24 / 10 匹马同频星尘拖尾）
  const horses: { r: number; a: number }[] = []
  for (const [r, n] of horseRings) for (let i = 0; i < n; i++) horses.push({ r, a: ((i + (r > 5 ? 0 : 0.5)) / n) * TAU })

  // 1) 桌面档常驻四大奇观 Mesh（移动档不建 Mesh，严格守住 night-lamp.test.mjs isMesh === 1）
  let vaultMesh: THREE.Mesh | null = null
  let vaultMat: THREE.ShaderMaterial | null = null
  let vaultTris = 0
  if (!mobile) {
    const vGeo = buildVaultGeometry()
    vaultTris = Math.round(vGeo.attributes.position.count / 3)
    vaultMat = createVaultMaterial()
    vaultMesh = new THREE.Mesh(vGeo, vaultMat)
    vaultMesh.name = 'china.carousel-vault'
    vaultMesh.frustumCulled = false
    vaultMesh.renderOrder = 4
    group.add(vaultMesh)
  }

  // 2) 0△ GPU 粒子剧场（桌面 720 / 移动 280）
  const pCount = mobile ? 280 : 720
  const pPos = new Float32Array(pCount * 3)
  const pCol = new Float32Array(pCount * 3)
  const pSize = new Float32Array(pCount)
  const pPhase = new Float32Array(pCount)
  const pShape = new Float32Array(pCount)
  for (let i = 0; i < pCount; i++) pPhase[i] = (i * 0.6180339) % 1

  const pGeo = new THREE.BufferGeometry()
  const posAttr = new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage)
  const colAttr = new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage)
  const sizeAttr = new THREE.BufferAttribute(pSize, 1).setUsage(THREE.DynamicDrawUsage)
  const shapeAttr = new THREE.BufferAttribute(pShape, 1).setUsage(THREE.DynamicDrawUsage)
  pGeo.setAttribute('position', posAttr)
  pGeo.setAttribute('color', colAttr)
  pGeo.setAttribute('aSize', sizeAttr)
  pGeo.setAttribute('aPhase', new THREE.BufferAttribute(pPhase, 1))
  pGeo.setAttribute('aShape', shapeAttr)
  pGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 6, 0), 36)

  const pMat = createParticleMaterial()
  const particles = new THREE.Points(pGeo, pMat)
  particles.name = 'china.carousel-particles'
  particles.frustumCulled = false
  particles.renderOrder = 999
  let onMainRender: ((canvas: HTMLCanvasElement) => void) | null = null
  let heroPending: { cb: (canvas: HTMLCanvasElement | null) => void; preset: 'hero' | 'interior' } | null = null
  let heroCapturing = false
  let heroOffscreen: HTMLCanvasElement | null = null
  const heroWorldPos = new THREE.Vector3()
  const heroCam = new THREE.PerspectiveCamera(56, 640 / 740, 0.25, 240)
  let nightNow = 0
  // 256 项电影暗部提亮 + ACES 胶片滚降 LUT（夜景柔和抬起暗部马匹/重檐细节，同时压稳高光防匾额过曝！）
  const srgbDayLut = new Uint8Array(256)
  const srgbNightLut = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    const raw = i / 255
    // 白昼标准 ACES
    const xd = raw * 1.12
    const md = (xd * (2.51 * xd + 0.03)) / (xd * (2.43 * xd + 0.59) + 0.14)
    srgbDayLut[i] = Math.round(Math.pow(Math.min(1, Math.max(0, md)), 1 / 2.2) * 255)
    // 夜景暗部柔和提亮（幂次 0.78 抬暗部轮廓）+ 克制高光滚降（防过曝死白）
    const lifted = Math.pow(raw, 0.76) * 1.06
    const mn = (lifted * (2.51 * lifted + 0.03)) / (lifted * (2.43 * lifted + 0.59) + 0.14)
    srgbNightLut[i] = Math.round(Math.pow(Math.min(1, Math.max(0, mn)), 1 / 2.2) * 255)
  }

  particles.onBeforeRender = (renderer, _scene, camera) => {
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      pMat.uniforms.uScale.value = glowScale(renderer, camera as THREE.PerspectiveCamera)
    }
  }
  particles.onAfterRender = (renderer, scene, camera) => {
    if (heroCapturing || renderer.getRenderTarget() !== null) return
    if (heroPending && typeof document !== 'undefined') {
      const { cb, preset } = heroPending
      heroPending = null
      heroCapturing = true
      const W = preset === 'interior' ? 960 : 640
      const H = preset === 'interior' ? 540 : 740
      let rt: THREE.WebGLRenderTarget | null = null
      const prevClearW = CAM_CLEAR.uMldClearP.value.w
      try {
        // 关键 1：按 kit.ts 官方契约离屏 pass 置 uMldClearP.w = 0 关闭穿墙抖动切口，彻底消除棋盘格 Dither 噪点！
        CAM_CLEAR.uMldClearP.value.w = 0
        // 关键 2：读取 group 真实世界坐标（含笑满天 root.position 偏移！）
        group.updateWorldMatrix(true, false)
        group.getWorldPosition(heroWorldPos)
        heroCam.aspect = W / H
        if (preset === 'interior') {
          // 汉白玉圆台内侧两匹外圈骏马正中空档（a=π/10, r=7.45m，避开所有马体与白石栏）：水镜星盘+8道光柱+星海华盖+宫廷窗棂+正光骏马全景同框！
          heroCam.fov = 68
          heroCam.position.set(heroWorldPos.x + 2.30, heroWorldPos.y + 2.25, heroWorldPos.z + 7.08)
          heroCam.lookAt(heroWorldPos.x, heroWorldPos.y + 2.65, heroWorldPos.z)
        } else {
          // 9:16 专属高空俯仰英雄正立面机位（z=+21.2m, y=+5.8m，越过地面人群/黄伞/围栏，完整收进红毯踏步→水镜星盘→24骏马→旋转木马匾额→孔雀绿重檐→金冠→双金丝带→百盏孔明灯→220礼花！）
          heroCam.fov = 56
          heroCam.position.set(heroWorldPos.x - 1.8, heroWorldPos.y + 5.8, heroWorldPos.z + 21.2)
          heroCam.lookAt(heroWorldPos.x, heroWorldPos.y + 5.6, heroWorldPos.z)
        }
        heroCam.updateProjectionMatrix()
        heroCam.updateMatrixWorld(true)
        rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: true, stencilBuffer: false })
        const prevTarget = renderer.getRenderTarget()
        renderer.setRenderTarget(rt)
        renderer.clear()
        renderer.render(scene, heroCam)
        const pixels = new Uint8Array(W * H * 4)
        renderer.readRenderTargetPixels(rt, 0, 0, W, H, pixels)
        renderer.setRenderTarget(prevTarget)
        if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
          pMat.uniforms.uScale.value = glowScale(renderer, camera as THREE.PerspectiveCamera)
        }
        if (!heroOffscreen) heroOffscreen = document.createElement('canvas')
        heroOffscreen.width = W
        heroOffscreen.height = H
        const hctx = heroOffscreen.getContext('2d')
        const lut = nightNow >= 0.45 ? srgbNightLut : srgbDayLut
        if (hctx) {
          const img = hctx.createImageData(W, H)
          const dst = img.data
          let maxLum = 0
          for (let y = 0; y < H; y++) {
            const srcRow = (H - 1 - y) * W * 4
            const dstRow = y * W * 4
            for (let x = 0; x < W * 4; x += 4) {
              const r = lut[pixels[srcRow + x]]
              const g = lut[pixels[srcRow + x + 1]]
              const b = lut[pixels[srcRow + x + 2]]
              dst[dstRow + x] = r
              dst[dstRow + x + 1] = g
              dst[dstRow + x + 2] = b
              dst[dstRow + x + 3] = 255
              const l = r + g + b
              if (l > maxLum) maxLum = l
            }
          }
          hctx.putImageData(img, 0, 0)
          cb(maxLum >= 24 ? heroOffscreen : null)
        } else cb(null)
      } catch {
        cb(null)
      } finally {
        CAM_CLEAR.uMldClearP.value.w = prevClearW
        rt?.dispose()
        heroCapturing = false
      }
    }
    if (onMainRender) {
      onMainRender(renderer.domElement)
    }
  }
  group.add(particles)

  // 粒子槽位切分
  const slots = mobile
    ? {
        curtain0: 0, curtainN: 48,
        horse0: 48, horseN: 40,
        trail0: 88, trailN: 24,
        ring0: 112, ringN: 48, // 移动档用 0△ 粒子勾勒前方摘星环 + 神驹光轮
        burst0: 160, burstN: 20,
        lantern0: 180, lanternN: 40,
        firework0: 220, fireworkN: 60,
      }
    : {
        curtain0: 0, curtainN: 128,
        horse0: 128, horseN: 120,
        trail0: 248, trailN: 80,
        ring0: 0, ringN: 0,
        burst0: 328, burstN: 72,
        lantern0: 400, lanternN: 100,
        firework0: 500, fireworkN: 220,
      }

  const bursts: BurstParticle[] = Array.from({ length: slots.burstN + slots.fireworkN }, () => ({
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0, size: 0, r: 1, g: 0.9, b: 0.6, shape: 1, gravity: 1.5, drag: 1.4,
  }))
  let burstCursor = 0
  let fireworkCursor = 0

  // 3) 桌面档骑乘动态 3D 华彩 Mesh（平时隐藏 0 DC）
  let rideFxMesh: THREE.Mesh | null = null
  let rideFxMat: THREE.ShaderMaterial | null = null
  let ridePosAttr: THREE.BufferAttribute | null = null
  let rideColAttr: THREE.BufferAttribute | null = null
  let rideAlphaAttr: THREE.BufferAttribute | null = null
  let ridePosArr: Float32Array | null = null
  let rideColArr: Float32Array | null = null
  let rideAlphaArr: Float32Array | null = null
  const rideTris = mobile ? 0 : Math.round(RIDE_VERTS / 3)

  if (!mobile) {
    ridePosArr = new Float32Array(RIDE_VERTS * 3)
    rideColArr = new Float32Array(RIDE_VERTS * 3)
    rideAlphaArr = new Float32Array(RIDE_VERTS)
    const rGeo = new THREE.BufferGeometry()
    ridePosAttr = new THREE.BufferAttribute(ridePosArr, 3).setUsage(THREE.DynamicDrawUsage)
    rideColAttr = new THREE.BufferAttribute(rideColArr, 3).setUsage(THREE.DynamicDrawUsage)
    rideAlphaAttr = new THREE.BufferAttribute(rideAlphaArr, 1).setUsage(THREE.DynamicDrawUsage)
    rGeo.setAttribute('position', ridePosAttr)
    rGeo.setAttribute('color', rideColAttr)
    rGeo.setAttribute('aAlpha', rideAlphaAttr)
    rGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5, 0), 16)
    rideFxMat = createRideFxMaterial()
    rideFxMesh = new THREE.Mesh(rGeo, rideFxMat)
    rideFxMesh.name = 'china.carousel-ridefx'
    rideFxMesh.frustumCulled = false
    rideFxMesh.renderOrder = 6
    rideFxMesh.visible = false
    group.add(rideFxMesh)
  }

  // ── 辅助写入函数（零分配） ──────────────────────────────────────────────
  const tmpC = new THREE.Color()
  const tmpC2 = new THREE.Color()
  let rngState = 20261207
  const rand = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0
    return rngState / 4294967296
  }

  function setPt(idx: number, x: number, y: number, z: number, r: number, g: number, b: number, size: number, shape: number): void {
    const k = idx * 3
    pPos[k] = x
    pPos[k + 1] = y
    pPos[k + 2] = z
    pCol[k] = r
    pCol[k + 1] = g
    pCol[k + 2] = b
    pSize[idx] = size
    pShape[idx] = shape
  }

  function writeQuad(
    vOffset: number,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx0: number, cy0: number, cz0: number,
    dx: number, dy: number, dz: number,
    r: number, g: number, b: number, alpha: number,
  ): number {
    if (!ridePosArr || !rideColArr || !rideAlphaArr) return vOffset + 6
    const p = ridePosArr
    const c = rideColArr
    const al = rideAlphaArr
    let o = vOffset * 3
    p[o] = ax; p[o + 1] = ay; p[o + 2] = az
    p[o + 3] = bx; p[o + 4] = by; p[o + 5] = bz
    p[o + 6] = cx0; p[o + 7] = cy0; p[o + 8] = cz0
    p[o + 9] = ax; p[o + 10] = ay; p[o + 11] = az
    p[o + 12] = cx0; p[o + 13] = cy0; p[o + 14] = cz0
    p[o + 15] = dx; p[o + 16] = dy; p[o + 17] = dz
    for (let i = 0; i < 6; i++) {
      const vi = vOffset + i
      const co = vi * 3
      c[co] = r; c[co + 1] = g; c[co + 2] = b
      al[vi] = alpha
    }
    return vOffset + 6
  }

  function collapseRange(vStart: number, count: number): number {
    if (!ridePosArr || !rideAlphaArr) return vStart + count
    for (let i = 0; i < count; i++) {
      const vi = vStart + i
      ridePosArr[vi * 3] = 0
      ridePosArr[vi * 3 + 1] = -20
      ridePosArr[vi * 3 + 2] = 0
      rideAlphaArr[vi] = 0
    }
    return vStart + count
  }

  function emitBurst(worldX: number, worldY: number, worldZ: number, hex: number, count = 20, big = false): void {
    const lx = worldX - cx
    const ly = worldY - gy
    const lz = worldZ - cz
    tmpC.setHex(hex)
    const n = Math.min(slots.burstN, Math.max(4, count))
    for (let i = 0; i < n; i++) {
      const bp = bursts[burstCursor % slots.burstN]
      burstCursor = (burstCursor + 1) % slots.burstN
      const theta = rand() * TAU
      const phi = Math.acos(2 * rand() - 1)
      const spd = (big ? 2.8 : 1.7) + rand() * (big ? 2.6 : 1.5)
      bp.x = lx
      bp.y = ly
      bp.z = lz
      bp.vx = Math.sin(phi) * Math.cos(theta) * spd
      bp.vy = Math.cos(phi) * spd * 0.85 + (big ? 1.8 : 0.9)
      bp.vz = Math.sin(phi) * Math.sin(theta) * spd
      bp.maxLife = (big ? 1.35 : 0.85) + rand() * 0.45
      bp.life = bp.maxLife
      bp.size = (big ? 3.2 : 2.1) + rand() * 1.4
      const mixWarm = rand() * 0.35
      bp.r = tmpC.r * (1 - mixWarm) + 1.0 * mixWarm
      bp.g = tmpC.g * (1 - mixWarm) + 0.90 * mixWarm
      bp.b = tmpC.b * (1 - mixWarm) + 0.62 * mixWarm
      bp.shape = i % 2 === 0 ? 1 : 0
      bp.gravity = big ? 2.2 : 1.6
      bp.drag = 1.6
    }
  }

  function emitGalaWave(royal: boolean): void {
    const palette = royal ? [0xffe078, 0xff5a38, 0x56ebd0, 0xffb36b] : [0xffe49e, 0xffc45a, 0xfff3c8]
    const shells = royal ? 3 : 2
    const perShell = Math.floor(slots.fireworkN / shells)
    for (let s = 0; s < shells; s++) {
      // 双层菊花礼花：在重檐金冠左右两翼开阔夜空绽放（y=9.4..11.8m, r=8.2..11.2m，避开居中顶部状态胶囊条，桌面/移动全清晰入画！）
      const ang = (s / shells) * TAU + (clock * 0.45) % TAU
      const rad = royal ? 8.4 + (s % 2) * 2.8 : 7.6 + rand() * 2.4
      const ox = Math.sin(ang) * rad
      const oy = 9.4 + s * 1.1 + rand() * 0.7
      const oz = Math.cos(ang) * rad
      tmpC.setHex(palette[s % palette.length])
      tmpC2.setHex(palette[(s + 1) % palette.length])
      for (let i = 0; i < perShell; i++) {
        const idx = slots.burstN + (fireworkCursor % slots.fireworkN)
        fireworkCursor = (fireworkCursor + 1) % slots.fireworkN
        const bp = bursts[idx]
        const ringLayer = i < perShell * 0.55 ? 1.0 : 0.56
        const theta = (i / perShell) * TAU * 3.0 + rand() * 0.25
        const phi = Math.acos(2 * ((i + 0.5) / perShell) - 1)
        const spd = ((royal ? 4.2 : 3.0) + rand() * 1.6) * ringLayer
        bp.x = ox
        bp.y = oy
        bp.z = oz
        bp.vx = Math.sin(phi) * Math.cos(theta) * spd
        bp.vy = Math.cos(phi) * spd * 0.9 + 1.1
        bp.vz = Math.sin(phi) * Math.sin(theta) * spd
        bp.maxLife = 2.4 + rand() * 0.9
        bp.life = bp.maxLife
        bp.size = (royal ? 6.4 : 4.8) * (0.7 + 0.45 * ringLayer)
        const c = ringLayer < 0.8 ? tmpC2 : tmpC
        bp.r = c.r
        bp.g = c.g
        bp.b = c.b
        bp.shape = i % 2 === 0 ? 1 : 0
        bp.gravity = 1.65
        bp.drag = 1.15
      }
    }
  }

  function emitWishCelebration(rarity: SteedRarity, hex: number): void {
    const big = rarity === 'SSR' || rarity === 'UR'
    emitBurst(cx, gy + 3.2, cz, hex, big ? 44 : 24, big)
    if (big) emitGalaWave(rarity === 'UR')
  }

  let galaWaveTimer = 0
  let clock = 0

  function update(f: CarouselFxFrame): void {
    const dt = Math.min(0.1, Math.max(0, Number.isFinite(f.dt) ? f.dt : 0))
    clock += dt
    const hideM = HIDE_M[mobile ? 'mobile' : 'desktop']
    const show = f.dist < hideM || f.riding || f.demoSpotlightS > 0
    group.visible = show
    if (!show) return

    const st = carouselState(f.t)
    const galaLevel = f.gala === 'royal' ? 2 : f.gala === 'lantern' ? 1 : f.demoSpotlightS > 0 ? 1.2 : 0
    const night = Math.max(0, Math.min(1, f.night))
    nightNow = night
    const energy = Math.max(f.feverIntensity, galaLevel > 0 ? 0.85 : 0)

    // 盛典期间自动按节奏绽放礼花波（首波即绽，皇家每 2.1s 连放）
    if (f.gala !== 'none') {
      galaWaveTimer -= dt
      if (galaWaveTimer <= 0) {
        emitGalaWave(f.gala === 'royal')
        galaWaveTimer = f.gala === 'royal' ? 2.1 : 3.6
      }
    } else galaWaveTimer = 0.05

    // 1) 更新桌面常驻四大奇观 Uniform
    if (vaultMat) {
      vaultMat.uniforms.uTime.value = clock
      vaultMat.uniforms.uNight.value = night
      vaultMat.uniforms.uSpin.value = st.angle
      vaultMat.uniforms.uFever.value = f.feverIntensity
      vaultMat.uniforms.uGala.value = galaLevel
      tmpC.setHex(f.steed.accentHex)
      vaultMat.uniforms.uAccent.value.copy(tmpC)
    }

    // 2) 更新 GPU 粒子剧场（0△，零 GC）
    pMat.uniforms.uTime.value = clock
    pMat.uniforms.uNight.value = night

    // 2a) 檐口垂坠星帘灯幕（严格沿八角檐口真实边线分布，贴合 drawCanopyLace 不悬空不穿镜板）
    const strandsPerSide = mobile ? 4 : 8
    const strands = strandsPerSide * 8
    const perStrand = Math.max(1, Math.floor(slots.curtainN / strands))
    const rCorner = 9.64
    for (let side = 0; side < 8; side++) {
      const ca0 = ((side + 0.5) / 8) * TAU
      const ca1 = ((side + 1.5) / 8) * TAU
      const ax = Math.sin(ca0) * rCorner
      const az = Math.cos(ca0) * rCorner
      const bx = Math.sin(ca1) * rCorner
      const bz = Math.cos(ca1) * rCorner
      for (let k = 0; k < strandsPerSide; k++) {
        const s = side * strandsPerSide + k
        const frac = (k + 0.5) / strandsPerSide
        const sx = ax + (bx - ax) * frac
        const sz = az + (bz - az) * frac
        // 波浪渐变珠帘垂长：八角翘角端更垂长、边中段轻扬，彻底消除“均一排圆球”机械感
        const waveScale = 0.62 + 0.56 * Math.abs(frac * 2 - 1)
        for (let d = 0; d < perStrand; d++) {
          const idx = slots.curtain0 + s * perStrand + d
          if (idx >= slots.curtain0 + slots.curtainN) break
          const drop = (0.18 + d * 0.36) * waveScale + 0.05 * Math.sin(clock * 1.5 + s * 0.7)
          const tw = 0.52 + 0.48 * Math.sin(clock * 2.6 + s * 0.9 + d * 1.4)
          const bri = (0.32 + 0.68 * night + energy * 0.35) * tw
          const isTip = d === perStrand - 1
          const szPt = (isTip ? 1.48 : 0.68 + d * 0.24) * (0.78 + 0.38 * night + 0.22 * energy)
          setPt(idx, sx, 5.74 - drop, sz, 1.0 * bri, 0.80 * bri, 0.42 * bri, szPt, isTip ? 1 : 0)
        }
      }
    }

    // 2b) 24 / 10 匹骏马同频流光星尘
    tmpC.setHex(f.steed.trailHex)
    const perHorse = Math.max(1, Math.floor(slots.horseN / Math.max(1, horses.length)))
    for (let hi = 0; hi < horses.length; hi++) {
      const h = horses[hi]
      const A = st.angle + h.a
      const bob = CAROUSEL_RIG.bobA * Math.sin(st.crank + (hi % 2 ? PI : 0))
      for (let k = 0; k < perHorse; k++) {
        const idx = slots.horse0 + hi * perHorse + k
        if (idx >= slots.horse0 + slots.horseN) break
        const lag = k * (0.045 + 0.05 * st.speed)
        const Ak = A - lag
        const drift = (k / Math.max(1, perHorse))
        const px = Math.sin(Ak) * h.r + Math.cos(clock * 2 + hi + k) * 0.08 * drift
        const pz = Math.cos(Ak) * h.r + Math.sin(clock * 2 + hi + k) * 0.08 * drift
        const py = HORSE_Y + bob - 0.12 + drift * 0.36 + 0.08 * Math.sin(clock * 3.1 + hi + k)
        const fade = (1 - drift * 0.72) * (0.28 + 0.58 * night + 0.42 * energy) * (0.35 + 0.65 * st.speed)
        const useSteed = hi % 3 === 0 || energy > 0.3
        const rr = useSteed ? tmpC.r : 1.0
        const gg = useSteed ? tmpC.g : 0.88
        const bb = useSteed ? tmpC.b : 0.58
        setPt(idx, px, py, pz, rr * fade, gg * fade, bb * fade, (1.35 - drift * 0.55) * (0.85 + 0.35 * energy), k === 0 ? 1 : 3)
      }
    }

    // 2c) 玩家本命神驹专属流星长尾 + 坐骑流光粒子
    const spot = seatSpot(f.riderSlot, horseRings, !mobile)
    const riderA = st.angle + spot.a
    const riderR = spot.r + (spot.horse ? 0.15 : 0)
    const riderBob = spot.horse ? CAROUSEL_RIG.bobA * Math.sin(st.crank + (spot.i % 2 ? PI : 0)) : 0
    const riderY = (spot.horse ? HORSE_Y + riderBob : DECK + 1.1) + f.riderLane * 0.32
    tmpC.setHex(f.steed.accentHex)
    tmpC2.setHex(f.steed.trailHex)
    // 12-10：白天马背上不拖星尘（真人骑手已在马上，光尾显脏）；夜里才拖
    const trailActive = (f.riding && f.night > 0.5) || f.demoSpotlightS > 0
    for (let i = 0; i < slots.trailN; i++) {
      const idx = slots.trail0 + i
      if (!trailActive) {
        pSize[idx] = 0
        continue
      }
      const frac = i / slots.trailN
      const lag = frac * (0.48 + 0.35 * f.feverIntensity)
      const At = riderA - lag
      const swirl = clock * 4.2 + frac * 14.0
      const radOff = (f.gilded || f.steed.hasHalo ? 0.34 : 0.22) * (0.4 + 0.6 * frac)
      const px = Math.sin(At) * riderR + Math.sin(swirl) * radOff
      const pz = Math.cos(At) * riderR + Math.cos(swirl) * radOff
      const py = riderY + Math.sin(swirl * 0.7) * 0.26 + frac * 0.18
      const fade = Math.pow(1 - frac, 1.35) * (0.72 + 0.45 * f.feverIntensity + (f.gilded ? 0.25 : 0))
      const cr = tmpC.r * (1 - frac) + tmpC2.r * frac
      const cg = tmpC.g * (1 - frac) + tmpC2.g * frac
      const cb = tmpC.b * (1 - frac) + tmpC2.b * frac
      setPt(idx, px, py, pz, cr * fade, cg * fade, cb * fade, (2.2 - frac * 1.1) * (1 + 0.35 * f.feverIntensity), i % 4 === 0 ? 1 : 3)
    }

    // 2d) 移动档专用：用 0△ 粒子勾勒前方悬浮摘星环光点圈
    if (mobile && slots.ringN > 0) {
      for (let i = 0; i < slots.ringN; i++) pSize[slots.ring0 + i] = 0
      if (f.riding) {
        let pCursor = slots.ring0
        const maxDraw = Math.min(4, f.rings.length)
        for (let ri = 0; ri < maxDraw; ri++) {
          const ring = f.rings[ri]
          if (ring.state === 'missed') continue
          const hitAge = ring.resolvedT >= 0 ? Math.max(0, f.t - ring.resolvedT) : -1
          const expand = hitAge >= 0 ? 1 + hitAge * 2.1 : 1
          const fade = hitAge >= 0 ? Math.max(0, 1 - hitAge / 0.38) : 1
          const ringR = (ring.kind === 'feast' ? 0.64 : 0.48) * expand
          const hex = ring.kind === 'feast' ? 0xffd25a : ring.kind === 'jade' ? 0x62ebd0 : 0xffe49e
          tmpC.setHex(hex)
          const rx = ring.x - cx
          const ry = ring.y
          const rz = ring.z - cz
          const rDirX = Math.sin(ring.theta)
          const rDirZ = Math.cos(ring.theta)
          for (let k = 0; k < 12 && pCursor < slots.ring0 + slots.ringN; k++, pCursor++) {
            const ka = (k / 12) * TAU + clock * 2.2
            const ca = Math.cos(ka) * ringR
            const sa = Math.sin(ka) * ringR
            setPt(pCursor, rx + rDirX * ca, ry + sa, rz + rDirZ * ca, tmpC.r * fade, tmpC.g * fade, tmpC.b * fade, 2.2 * fade, k % 3 === 0 ? 1 : 0)
          }
        }
      }
    }

    // 2e) 盛典 64 / 16 盏孔明许愿灯缓缓盘旋升空（黄金取景高度 y=2.2..11.4m，环绕重檐清晰入画）
    const lanternOn = f.gala !== 'none' || f.demoSpotlightS > 0 || f.feverIntensity > 0.55
    for (let i = 0; i < slots.lanternN; i++) {
      const idx = slots.lantern0 + i
      if (!lanternOn) {
        pSize[idx] = 0
        continue
      }
      const cyc = ((clock * 0.075 + i * 0.137) % 1 + 1) % 1
      const baseA = (i / slots.lanternN) * TAU + cyc * 1.25
      const rad = 8.8 + Math.sin(i * 2.3 + cyc * 3.5) * 2.4 + cyc * 3.2
      const y = 2.2 + cyc * 9.4
      const fade = Math.sin(cyc * PI) * (f.gala === 'royal' ? 1.0 : f.gala === 'lantern' ? 0.95 : 0.72)
      const isKoi = f.gala === 'royal' && i % 3 === 0
      setPt(idx, Math.sin(baseA) * rad, y, Math.cos(baseA) * rad, (isKoi ? 1.0 : 1.0) * fade, (isKoi ? 0.42 : 0.72) * fade, (isKoi ? 0.22 : 0.26) * fade, (6.4 + (i % 3) * 1.4) * (0.5 + 0.5 * fade), 2)
    }

    // 2f) 摘星爆炸 & 高空锦鲤烟花粒子物理步进
    for (let i = 0; i < bursts.length; i++) {
      const bp = bursts[i]
      const ptIdx = i < slots.burstN ? slots.burst0 + i : slots.firework0 + (i - slots.burstN)
      if (bp.life <= 0) {
        pSize[ptIdx] = 0
        continue
      }
      bp.life -= dt
      const damp = Math.exp(-bp.drag * dt)
      bp.vx *= damp
      bp.vy = bp.vy * damp - bp.gravity * dt
      bp.vz *= damp
      bp.x += bp.vx * dt
      bp.y += bp.vy * dt
      bp.z += bp.vz * dt
      const u = Math.max(0, bp.life / Math.max(0.01, bp.maxLife))
      const fade = Math.pow(u, 1.4)
      setPt(ptIdx, bp.x, bp.y, bp.z, bp.r * fade, bp.g * fade, bp.b * fade, bp.size * (0.45 + 0.55 * u), bp.shape)
    }

    posAttr.needsUpdate = true
    colAttr.needsUpdate = true
    sizeAttr.needsUpdate = true
    shapeAttr.needsUpdate = true

    // 3) 更新桌面档骑乘动态 3D 华彩网格（摘星金环 + 玩家神驹光羽/鹿角/背光轮/祈愿光柱 + 盛典双锦鲤游龙光带）
    if (rideFxMesh && rideFxMat && ridePosAttr && rideColAttr && rideAlphaAttr) {
      const showRideFx = f.riding || f.demoSpotlightS > 0 || f.gala !== 'none'
      rideFxMesh.visible = showRideFx
      if (showRideFx) {
        rideFxMat.uniforms.uTime.value = clock
        let v = 0

        // 3a) 最多 8 枚悬浮旋转摘星金环
        for (let ri = 0; ri < MAX_STAR_RINGS; ri++) {
          const ring = f.riding ? f.rings[ri] : undefined
          if (!ring || ring.state === 'missed') {
            v = collapseRange(v, RING_SEGS * 6)
            continue
          }
          const hitAge = ring.resolvedT >= 0 ? Math.max(0, f.t - ring.resolvedT) : -1
          if (hitAge > 0.38) {
            v = collapseRange(v, RING_SEGS * 6)
            continue
          }
          const expand = hitAge >= 0 ? 1 + hitAge * 2.1 : 1
          const alpha = hitAge >= 0 ? (1 - hitAge / 0.38) * 0.95 : 0.76 + 0.16 * Math.sin(clock * 4 + ring.id)
          const rOut = (ring.kind === 'feast' ? 0.66 : 0.54) * expand
          const rIn = rOut - 0.048
          const hex = ring.kind === 'feast' ? 0xffd25a : ring.kind === 'jade' ? 0x52e0c4 : 0xffe49e
          tmpC.setHex(hex)
          const rx = ring.x - cx
          const ry = ring.y
          const rz = ring.z - cz
          // 环面垂直于切线方向（面对骑手迎面而来！）
          const radX = Math.sin(ring.theta)
          const radZ = Math.cos(ring.theta)
          const spin = clock * (ring.kind === 'feast' ? 2.4 : 1.4) + ring.id
          for (let s = 0; s < RING_SEGS; s++) {
            const a0 = (s / RING_SEGS) * TAU + spin
            const a1 = ((s + 1) / RING_SEGS) * TAU + spin
            const c0 = Math.cos(a0), s0 = Math.sin(a0)
            const c1 = Math.cos(a1), s1 = Math.sin(a1)
            v = writeQuad(
              v,
              rx + radX * c0 * rIn, ry + s0 * rIn, rz + radZ * c0 * rIn,
              rx + radX * c0 * rOut, ry + s0 * rOut, rz + radZ * c0 * rOut,
              rx + radX * c1 * rOut, ry + s1 * rOut, rz + radZ * c1 * rOut,
              rx + radX * c1 * rIn, ry + s1 * rIn, rz + radZ * c1 * rIn,
              tmpC.r, tmpC.g, tmpC.b, alpha,
            )
          }
        }

        // 玩家座驾局部坐标系（前向 fwd = (cos A, 0, -sin A)，径向外 rad = (sin A, 0, cos A)）
        const hx = Math.sin(riderA) * spot.r
        const hz = Math.cos(riderA) * spot.r
        const hy = (spot.horse ? HORSE_Y + riderBob : DECK + 0.6) + f.riderLane * 0.22
        const fx0 = Math.cos(riderA), fz0 = -Math.sin(riderA)
        const rx0 = Math.sin(riderA), rz0 = Math.cos(riderA)
        tmpC.setHex(f.steed.accentHex)
        tmpC2.setHex(f.steed.trailHex)

        // 3b) 踏蹄莲华流光脚环（12-10：只夜里显形）
        if (f.riding && f.night > 0.5) {
          const fOut = 0.62, fIn = 0.48
          const fy = hy - 0.56
          for (let s = 0; s < FOOT_SEGS; s++) {
            const a0 = (s / FOOT_SEGS) * TAU + clock * 1.6
            const a1 = ((s + 1) / FOOT_SEGS) * TAU + clock * 1.6
            const c0 = Math.cos(a0), s0 = Math.sin(a0)
            const c1 = Math.cos(a1), s1 = Math.sin(a1)
            v = writeQuad(
              v,
              hx + c0 * fIn, fy, hz + s0 * fIn,
              hx + c0 * fOut, fy, hz + s0 * fOut,
              hx + c1 * fOut, fy, hz + s1 * fOut,
              hx + c1 * fIn, fy, hz + s1 * fIn,
              tmpC.r, tmpC.g, tmpC.b, 0.58 + 0.22 * f.feverIntensity,
            )
          }
        } else v = collapseRange(v, FOOT_SEGS * 6)

        // 3c) 鎏金光羽双翼（天马 / 玄龙驹 / 已镀金觉醒显形，优雅扇动，位置偏后不挡第一人称视野）
        if (f.riding && (f.steed.hasWings || f.gilded)) {
          const flap = Math.sin(clock * 4.6) * 0.24
          for (const side of [-1, 1]) {
            for (let fi = 0; fi < 4; fi++) {
              const len = 0.72 + fi * 0.14
              const lift = 0.28 + fi * 0.14 + flap * (0.4 + fi * 0.2)
              const back = -0.18 - fi * 0.15
              const bx = hx + fx0 * back + rx0 * side * 0.24
              const by = hy + 0.16 + fi * 0.05
              const bz = hz + fz0 * back + rz0 * side * 0.24
              const tx = bx - fx0 * (0.25 + fi * 0.08) + rx0 * side * len
              const ty = by + lift
              const tz = bz - fz0 * (0.25 + fi * 0.08) + rz0 * side * len
              const w = 0.11
              v = writeQuad(
                v,
                bx, by - w * 0.5, bz,
                tx, ty - w, tz,
                tx - fx0 * 0.12, ty + w * 0.4, tz - fz0 * 0.12,
                bx - fx0 * 0.08, by + w * 0.5, bz - fz0 * 0.08,
                tmpC.r, tmpC.g, tmpC.b, 0.62 - fi * 0.07 + 0.18 * f.feverIntensity,
              )
            }
          }
        } else v = collapseRange(v, 48)

        // 3d) 琉璃鹿角星冠（孔雀仙鹿 / 星海九色鹿显形）
        if (f.riding && f.steed.hasAntlers) {
          const headX = hx + fx0 * 0.76
          const headY = hy + 0.90
          const headZ = hz + fz0 * 0.76
          for (const side of [-1, 1]) {
            for (let br = 0; br < 3; br++) {
              const h0 = br * 0.14
              const h1 = h0 + 0.24
              const out0 = side * (0.06 + br * 0.09)
              const out1 = side * (0.14 + br * 0.13)
              const w = 0.032
              v = writeQuad(
                v,
                headX + rx0 * out0, headY + h0, headZ + rz0 * out0,
                headX + rx0 * out1 + fx0 * 0.05, headY + h1, headZ + rz0 * out1 + fz0 * 0.05,
                headX + rx0 * out1 + fx0 * (0.05 + w), headY + h1, headZ + rz0 * out1 + fz0 * (0.05 + w),
                headX + rx0 * out0 + fx0 * w, headY + h0, headZ + rz0 * out0 + fz0 * w,
                tmpC2.r, tmpC2.g, tmpC2.b, 0.78,
              )
            }
          }
        } else v = collapseRange(v, 36)

        // 3e) 鎏金祥云背光星轮（UR 神驹 / 觉醒金驹 / Fever 盛典显形）
        if (f.riding && (f.steed.hasHalo || f.gilded || f.fever)) {
          const haloX = hx - fx0 * 0.62
          const haloY = hy + 0.58
          const haloZ = hz - fz0 * 0.62
          const hOut = 0.56 + 0.08 * f.feverIntensity
          const hIn = hOut - 0.055
          for (let s = 0; s < HALO_SEGS; s++) {
            const a0 = (s / HALO_SEGS) * TAU - clock * 1.9
            const a1 = ((s + 1) / HALO_SEGS) * TAU - clock * 1.9
            const c0 = Math.cos(a0), s0 = Math.sin(a0)
            const c1 = Math.cos(a1), s1 = Math.sin(a1)
            v = writeQuad(
              v,
              haloX + rx0 * c0 * hIn, haloY + s0 * hIn, haloZ + rz0 * c0 * hIn,
              haloX + rx0 * c0 * hOut, haloY + s0 * hOut, haloZ + rz0 * c0 * hOut,
              haloX + rx0 * c1 * hOut, haloY + s1 * hOut, haloZ + rz0 * c1 * hOut,
              haloX + rx0 * c1 * hIn, haloY + s1 * hIn, haloZ + rz0 * c1 * hIn,
              tmpC.r, tmpC.g, tmpC.b, 0.66 + 0.24 * f.feverIntensity,
            )
          }
        } else v = collapseRange(v, HALO_SEGS * 6)

        // 3f) 祈愿召唤 / 盛典开启瞬间冲天金光仪式柱（demoSpotlightS > 0）
        if (f.demoSpotlightS > 0) {
          const fade = Math.min(1, f.demoSpotlightS * 0.7)
          const rad = 2.1 + (1 - fade) * 0.8
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * TAU + clock * 0.8
            const x0 = Math.sin(a) * rad, z0 = Math.cos(a) * rad
            const tx = Math.cos(a) * 0.55, tz = -Math.sin(a) * 0.55
            v = writeQuad(
              v,
              x0 - tx, DECK + 0.2, z0 - tz,
              x0 + tx, DECK + 0.2, z0 + tz,
              x0 + tx * 0.65, 16.5, z0 + tz * 0.65,
              x0 - tx * 0.65, 16.5, z0 - tz * 0.65,
              tmpC.r, tmpC.g, tmpC.b, 0.34 * fade,
            )
          }
        } else v = collapseRange(v, 36)

        // 3g) 清理扁平几何丝带槽，让百盏梯形孔明灯与 220 颗菊花星火纯粹主宰夜空（零折线塑料带感）
        collapseRange(v, 2 * RIBBON_SEGS * 6)

        ridePosAttr.needsUpdate = true
        rideColAttr.needsUpdate = true
        rideAlphaAttr.needsUpdate = true
      }
    }
  }

  return {
    group,
    update,
    emitBurst,
    emitWishCelebration,
    emitGalaWave,
    setRenderCapture(cb) {
      onMainRender = cb
    },
    requestHeroSnapshot(cb, preset = 'hero') {
      heroPending = { cb, preset }
    },
    stats() {
      return {
        meshCount: (vaultMesh ? 1 : 0) + (rideFxMesh ? 1 : 0),
        pointsCount: 1,
        triangles: vaultTris + rideTris,
        particleCount: pCount,
      }
    },
    dispose() {
      onMainRender = null
      heroPending = null
      heroOffscreen = null
      particles.onAfterRender = () => {}
      if (vaultMesh) {
        vaultMesh.geometry.dispose()
        vaultMat?.dispose()
      }
      if (rideFxMesh) {
        rideFxMesh.geometry.dispose()
        rideFxMat?.dispose()
      }
      pGeo.dispose()
      pMat.dispose()
      group.clear()
    },
  }
}
