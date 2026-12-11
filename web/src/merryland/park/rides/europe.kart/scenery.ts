/**
 * D式漂移赛场空间升级（europe.kart/scenery）：
 * - 加速箭带 / 漂移弯心纯数据（BOOST_PADS / APEX_ZONES，与 kartTrack() 同源，race 碰撞判定直接引用）；
 * - 精致陈设绘制（车手俱乐部 / 轮胎旗杆 / 五连起跑灯柱）：全部注入调用方的 Bucket/Kit，0 额外静态 DC；
 * - createTrackAtmosphere：1 DC 贴地自发光贴片（弯心琥珀金引导弧 + 红金 V 形加速箭带 + 夜晚暖金洗光）；
 * - createTrophyShowcase：2 DC 360° 黄金冠军展台（瓷白大理石圆台 + 0.88 比例自转展车，涂装色实时可换）。
 * Node 单测可导入（不触 WebGL / DOM）；不自建动画循环，帧由调用方主循环给。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import type { ToonSet } from '../../style/toon.ts'
import {
  KART_GANTRY_X, KART_HALF_W, KART_HAIR_R, KART_HAIR_X, KART_HAIR_Z, KART_LANE_N,
  kartFrame, kartTrack, type KartFrame,
} from '../../lands/europe/kart.ts'
import { KART_C, MOD_LABEL, type Spot } from './layout.ts'

// ── 赛场色板（瓷白大理石 × 珐琅深蓝 × 拉丝黄铜 × 马戏红 × 琥珀金） ─────────────
const MARBLE = 0xf7edd5
const ENAMEL = 0x1c2b55
const BRASS = 0xcfa14a
const CIRCUS = 0xcf3a2b
const AMBER = 0xf5b841
const WHITE = 0xf4f1ea
const INK = 0x1b1b1f
const STEEL = 0x8b9099
const ASPH = 0x3a3a3c
const STONE = 0x9a958c
const CHARCOAL = 0x232327
const CHAMP_GOLD = 0xd9a441
const WARM_WASH = 0xf5c86a

// ── 纯数据：加速箭带 / 漂移弯心（race.ts 碰撞判定同源） ───────────────────────

export interface BoostPad {
  readonly id: number
  /** 中心线弧长（米，kartTrack() 口径）。 */
  readonly s: number
  /** 横向偏移（米，+ = 中心线左侧，race.ts loopPose 同式）。 */
  readonly d: number
  readonly len: number
  readonly wid: number
}

const TRACK_L = kartTrack().length

/** 3 处加速箭带：东发夹出弯 / 南S弯出弯 / 北直道冲线（偏内 0.45 m 避开左侧维修并线）。 */
export const BOOST_PADS: readonly BoostPad[] = [
  { id: 0, s: TRACK_L * 0.34, d: 0, len: 3.2, wid: 1.4 },
  { id: 1, s: TRACK_L * 0.63, d: 0, len: 3.2, wid: 1.4 },
  { id: 2, s: TRACK_L * 0.91, d: 0.45, len: 3.2, wid: 1.4 },
]

export interface ApexZone {
  readonly id: number
  readonly s0: number
  readonly s1: number
  /** 弯心横向符号（race.ts / index.ts 同口径：曲率负 → +1）。 */
  readonly inside: 1 | -1
}

/** 连续曲率段提取：主阈值 0.11 抓发夹弯核心；不足 3 段时补 0.085 二级阈值抓 S 弯核心（平滑后峰值 ≈ 0.099）。 */
function extractApexZones(): readonly ApexZone[] {
  const tr = kartTrack()
  const runs: { a: number; b: number; k: number }[] = []
  const collect = (th: number) => {
    let start = -1
    for (let i = 0; i <= tr.n; i++) {
      const hot = i < tr.n && Math.abs(tr.curv[i]) > th
      if (hot && start < 0) start = i
      if (!hot && start >= 0) {
        if ((i - start) * tr.step >= 1.5) {
          let acc = 0
          for (let j = start; j < i; j++) acc += tr.curv[j]
          const k = acc / (i - start)
          // 二级阈值不与主阈值段重叠
          if (!runs.some(r => start < r.b && i > r.a)) runs.push({ a: start, b: i, k })
        }
        start = -1
      }
    }
  }
  collect(0.11)
  if (runs.length < 3) collect(0.085)
  runs.sort((p, q) => p.a - q.a)
  return runs.map((r, id) => ({
    id,
    s0: r.a * tr.step,
    s1: Math.min(TRACK_L, r.b * tr.step),
    inside: (r.k > 0 ? -1 : 1) as 1 | -1,
  }))
}

/** 核心漂移弯段（与真实发夹弯 / S 弯 100% 对齐）。 */
export const APEX_ZONES: readonly ApexZone[] = extractApexZones()

// ── 精致陈设绘制（注入调用方 Bucket/Kit，0 额外静态 DC） ─────────────────────

/**
 * 「兴安·摩纳哥 Paddock 车手俱乐部」（局部 +z = 正面朝出口闸）：
 * 大理石瓷白 × 珐琅深蓝拼色吧台 + 锻铁立柱黄铜柱头 + 蓝白复古条纹遮阳檐篷
 * + 黄铜镶边战报样片橱窗（4 幅不同色阶）+ 顶饰马戏红冠军徽章栏。
 */
export function drawClubPavilion(k: Kit, s: Spot, gy: number, mobile: boolean): MldObstacle {
  const p = k.at(s.x, gy, s.z, s.ry)
  const W = 2.2
  const D = 1.0
  const seg = mobile ? 6 : 8
  // 扎地青石与瓷白双层裙台（向下延伸 0.24 m，彻底消除坡地接缝浮空感）
  p.block(STONE, W + 0.52, 0.28, D + 0.52, 0, -0.24, 0)
  p.block(MARBLE, W + 0.34, 0.08, D + 0.34, 0, 0, 0)
  // 拼色吧台：珐琅深蓝柜体 + 瓷白大理石台面 + 正面大理石裙板
  p.block(ENAMEL, W, 0.95, D, 0, 0.04, 0)
  p.box(MARBLE, W + 0.12, 0.07, D + 0.12, 0, 0.985, 0)
  p.box(MARBLE, W + 0.02, 0.3, 0.03, 0, 0.2, D / 2 + 0.012)
  p.box(BRASS, W + 0.04, 0.03, 0.035, 0, 0.37, D / 2 + 0.014)
  // 锻铁立柱 × 4 + 拉丝黄铜柱头
  for (const ex of [-1, 1]) {
    for (const ez of [-1, 1]) {
      const x = ex * (W / 2 - 0.06)
      const z = ez * (D / 2 - 0.06)
      p.block(INK, 0.06, 1.5, 0.06, x, 1.02, z)
      p.cyl(BRASS, 0.055, 0.045, 0.08, seg, x, 2.52, z)
    }
  }
  // 蓝白复古条纹遮阳檐篷（顶板 + 前挑斜帘）
  p.box(ENAMEL, W + 0.36, 0.09, D + 0.36, 0, 2.64, 0)
  const stripes = mobile ? 4 : 6
  const sw = (W + 0.36) / stripes
  for (let i = 0; i < stripes; i++) {
    p.box(i % 2 ? WHITE : ENAMEL, sw, 0.025, 0.44, -(W + 0.36) / 2 + (i + 0.5) * sw, 2.56, D / 2 + 0.32, 0, 0.42)
  }
  // 黄铜镶边复古赛会铭牌橱窗（珐琅深蓝底 + 香槟金赛道纹饰 + 暗铜百叶格，彻底告别廉价四色马卡龙）
  p.box(BRASS, 1.48, 0.96, 0.05, 0, 1.78, -D / 2 + 0.09)
  p.box(ENAMEL, 1.36, 0.84, 0.04, 0, 1.78, -D / 2 + 0.115)
  p.box(0xf2de9b, 1.24, 0.025, 0.015, 0, 2.08, -D / 2 + 0.14)
  p.box(0xf2de9b, 1.24, 0.025, 0.015, 0, 1.48, -D / 2 + 0.14)
  p.box(CIRCUS, 0.86, 0.16, 0.02, 0, 1.94, -D / 2 + 0.142)
  p.box(MARBLE, 0.64, 0.05, 0.022, 0, 1.94, -D / 2 + 0.148)
  for (let i = 0; i < 4; i++) {
    p.box(INK, 1.16, 0.032, 0.018, 0, 1.76 - i * 0.085, -D / 2 + 0.14)
  }
  // 顶饰马戏红冠军徽章栏 + 黄铜徽章（正反双面，绕到背侧同样精致无黑背）
  p.box(CIRCUS, W + 0.36, 0.2, 0.12, 0, 2.79, D / 2 + 0.12)
  p.cyl(BRASS, 0.1, 0.1, 0.035, seg, 0, 2.79, D / 2 + 0.19, 0, Math.PI / 2)
  p.cyl(CIRCUS, 0.06, 0.06, 0.04, seg, 0, 2.79, D / 2 + 0.195, 0, Math.PI / 2)
  // 背墙外侧（−z 面）同款复古瓷白镶边与黄铜条饰（杜绝背面纯黑/空白穿帮）
  p.box(MARBLE, 1.48, 0.96, 0.03, 0, 1.78, -D / 2 + 0.045)
  p.box(ENAMEL, 1.32, 0.8, 0.032, 0, 1.78, -D / 2 + 0.032)
  p.box(0xf2de9b, 1.18, 0.03, 0.034, 0, 2.02, -D / 2 + 0.025)
  p.box(CIRCUS, 0.72, 0.16, 0.035, 0, 1.78, -D / 2 + 0.022)
  p.box(0xf2de9b, 1.18, 0.03, 0.034, 0, 1.54, -D / 2 + 0.025)
  return { kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.15, hd: D / 2 + 0.2, rot: s.ry, label: MOD_LABEL }
}

/** 升级红白轮胎旗杆（局部 +z = 朝迷宫）：三层红白黑带轮缘轮胎底座 + 黄铜柱帽 + 斜挑黑白格燕尾赛旗。 */
export function drawGrandPole(k: Kit, s: Spot, gy: number, mobile: boolean): void {
  const p = k.at(s.x, gy, s.z, s.ry)
  const seg = mobile ? 6 : 8
  const cols = [CIRCUS, WHITE, CIRCUS]
  for (let i = 0; i < 3; i++) {
    p.cyl(cols[i], 0.42, 0.42, 0.2, seg, 0, i * 0.2, 0)
    // 轮缘黑带：每层顶面一圈炭黑 + 中心轮毂
    p.cyl(INK, 0.34, 0.34, 0.022, seg, 0, i * 0.2 + 0.19, 0)
    p.cyl(ASPH, 0.16, 0.16, 0.026, seg, 0, i * 0.2 + 0.192, 0)
  }
  p.cyl(INK, 0.22, 0.22, 0.04, seg, 0, 0.6, 0)
  p.cyl(BRASS, 0.2, 0.14, 0.07, seg, 0, 0.64, 0)
  p.cyl(STEEL, 0.035, 0.03, 2.3, 4, 0, 0.71, 0)
  p.ball(BRASS, 0.05, 0, 3.03, 0, mobile ? 6 : 8, mobile ? 4 : 6)
  // 斜挑复古黑白格燕尾赛旗（朝迷宫挑出，微仰角）
  const f = p.at(0.02, 2.62, 0.02, 0.32, 0, -0.1)
  f.box(WHITE, 0.02, 0.44, 0.5, 0, 0, 0.27)
  f.box(WHITE, 0.02, 0.2, 0.24, 0, 0.12, 0.62)
  f.box(WHITE, 0.02, 0.2, 0.24, 0, -0.12, 0.62)
  f.box(INK, 0.024, 0.22, 0.25, 0, 0.11, 0.145)
  f.box(INK, 0.024, 0.22, 0.25, 0, -0.11, 0.395)
  f.box(INK, 0.024, 0.2, 0.12, 0, 0.12, 0.58)
  f.box(INK, 0.024, 0.2, 0.12, 0, -0.12, 0.58)
}

/**
 * 升级五连起跑灯柱（局部 +z = 朝出口闸）：石墩基座 + 黄铜饰环钢柱 + 带遮光顶檐的深炭 F1 灯箱。
 * 灯箱正面 z = 0.09、y = 2.15、x = −0.4…0.4 留给外部画五盏动态灯（index.ts 同口径）。
 */
export function drawGrandLightPost(k: Kit, s: Spot, gy: number, mobile: boolean): { readonly gy: number; readonly ry: number } {
  const p = k.at(s.x, gy, s.z, s.ry)
  const seg = mobile ? 6 : 8
  // 石墩向下扎地 0.22 m 防坡地悬空
  p.cyl(STONE, 0.44, 0.48, 0.38, seg, 0, -0.22, 0)
  p.cyl(ASPH, 0.32, 0.36, 0.1, seg, 0, 0.16, 0)
  p.cyl(STEEL, 0.05, 0.05, 1.7, 4, 0, 0.26, 0)
  p.cyl(BRASS, 0.066, 0.066, 0.045, seg, 0, 0.52, 0)
  p.cyl(BRASS, 0.066, 0.066, 0.045, seg, 0, 1.52, 0)
  // 深炭 F1 灯箱 + 遮光顶檐 + 黄铜下饰线
  p.box(CHARCOAL, 1.0, 0.3, 0.14, 0, 2.15, 0)
  p.box(INK, 1.1, 0.045, 0.28, 0, 2.335, 0.05)
  p.box(BRASS, 1.06, 0.035, 0.16, 0, 1.975, 0)
  if (!mobile) for (let i = 0; i < 5; i++) p.box(INK, 0.17, 0.02, 0.12, -0.4 + i * 0.2, 2.245, 0.1)
  return { gy, ry: s.ry }
}

// ── 赛道氛围：1 DC 贴地自发光贴片 ─────────────────────────────────────────

export interface TrackAtmosphere {
  readonly mesh: THREE.Mesh
  readonly tri: number
  update(t: number, night: number, apexBoost: number): void
  dispose(): void
}

/** 中心线弧长 s、横移 d 处的世界坐标（KART_C 平移；与 race.ts loopPose 同式）。 */
function trackWorld(tr: ReturnType<typeof kartTrack>, s: number, d: number, fr: KartFrame, out: { x: number; z: number }): void {
  kartFrame(tr, s, fr)
  out.x = KART_C[0] + fr.x - d * Math.cos(fr.psi)
  out.z = KART_C[1] + fr.z + d * Math.sin(fr.psi)
}

/**
 * 赛道发光引导与加速箭带（合并 1 DC，AdditiveBlending 贴地 gy + 0.075）：
 * - APEX_ZONES 内侧路肩流动琥珀金弯心切线引导弧（uApexGlow 漂移脉冲增亮）；
 * - BOOST_PADS 流光红金 V 形加速箭带（vUv.y − uTime × 2.4 向前奔涌）；
 * - 龙门与发夹弯外侧暖金地面洗光 × mix(0.24, 1.0, uNight)：白昼克制、夜晚惊艳。
 */
export function createTrackAtmosphere(
  toon: ToonSet,
  tier: 'desktop' | 'mobile',
  groundY: (x: number, z: number) => number,
  extraWashes: readonly (readonly [number, number, number, number])[] = [],
): TrackAtmosphere {
  const mobile = tier === 'mobile' || toon.tier === 'mobile'
  const tr = kartTrack()
  const fr: KartFrame = { x: 0, z: 0, psi: 0, k: 0 }
  const wa = { x: 0, z: 0 }
  const wb = { x: 0, z: 0 }
  const pos: number[] = []
  const uv: number[] = []
  const col: number[] = []
  const kind: number[] = []
  const cAmber = new THREE.Color(AMBER)
  const cGold = new THREE.Color(0xf2c21a)
  const cWash = new THREE.Color(WARM_WASH)
  const Y = 0.075
  // 条带：逐段取左右两侧世界点（a→b 沿行进方向，uv.y 沿行进）
  const strip = (
    s0: number, s1: number, dA: number, dB: number, step: number,
    vScale: number, c: THREE.Color, kd: number,
  ) => {
    const n = Math.max(1, Math.ceil((s1 - s0) / step))
    for (let i = 0; i < n; i++) {
      const sa = s0 + ((s1 - s0) * i) / n
      const sb = s0 + ((s1 - s0) * (i + 1)) / n
      trackWorld(tr, sa, dA, fr, wa)
      const a1x = wa.x
      const a1z = wa.z
      trackWorld(tr, sa, dB, fr, wa)
      const a2x = wa.x
      const a2z = wa.z
      trackWorld(tr, sb, dA, fr, wb)
      const b1x = wb.x
      const b1z = wb.z
      trackWorld(tr, sb, dB, fr, wb)
      const b2x = wb.x
      const b2z = wb.z
      const ya1 = groundY(a1x, a1z) + Y
      const ya2 = groundY(a2x, a2z) + Y
      const yb1 = groundY(b1x, b1z) + Y
      const yb2 = groundY(b2x, b2z) + Y
      const v0 = (sa - s0) * vScale
      const v1 = (sb - s0) * vScale
      pos.push(a1x, ya1, a1z, b1x, yb1, b1z, b2x, yb2, b2z)
      pos.push(a1x, ya1, a1z, b2x, yb2, b2z, a2x, ya2, a2z)
      uv.push(0, v0, 0, v1, 1, v1, 0, v0, 1, v1, 1, v0)
      for (let j = 0; j < 6; j++) {
        col.push(c.r, c.g, c.b)
        kind.push(kd)
      }
    }
  }
  // 1) 弯心切线引导弧：沿每个 apex 区内侧路肩
  for (const z of APEX_ZONES) {
    const dIn = z.inside * (KART_HALF_W - 0.52)
    const dOut = z.inside * (KART_HALF_W - 0.08)
    strip(z.s0, z.s1, dIn, dOut, mobile ? 0.85 : 0.45, 1 / 1.6, cAmber, 0)
  }
  // 2) 加速箭带：3 处 BOOST_PADS
  for (const b of BOOST_PADS) {
    strip(b.s - b.len / 2, b.s + b.len / 2, b.d - b.wid / 2, b.d + b.wid / 2, mobile ? 0.8 : 0.4, 1 / b.len, cGold, 1)
  }
  // 3) 夜晚暖金洗光：龙门 + 东西发夹弯外侧
  const wash = (cx: number, cz: number, hw: number, hd: number) => {
    const x0 = cx - hw
    const x1 = cx + hw
    const z0 = cz - hd
    const z1 = cz + hd
    const y00 = groundY(x0, z0) + Y
    const y10 = groundY(x1, z0) + Y
    const y11 = groundY(x1, z1) + Y
    const y01 = groundY(x0, z1) + Y
    pos.push(x0, y00, z0, x1, y10, z0, x1, y11, z1)
    pos.push(x0, y00, z0, x1, y11, z1, x0, y01, z1)
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1)
    for (let j = 0; j < 6; j++) {
      col.push(cWash.r, cWash.g, cWash.b)
      kind.push(2)
    }
  }
  wash(KART_C[0] + KART_GANTRY_X, KART_C[1] + KART_LANE_N, 4.2, 2.8)
  const hairOut = KART_HAIR_X + KART_HAIR_R + 1.0
  wash(KART_C[0] + hairOut, KART_C[1] + KART_HAIR_Z, 2.6, 3.2)
  wash(KART_C[0] - hairOut, KART_C[1] + KART_HAIR_Z, 2.6, 3.2)
  // 排队迷宫区夜间暖金补光池（消灭铁栅栏迷宫夜间纯黑死角，0 额外 DC）+ 展台/俱乐部附加洗光
  wash(8.2, -11.2, 4.6, 4.0)
  for (const [wx, wz, hw, hd] of extraWashes) wash(wx, wz, hw, hd)
  // 4) 全赛道内外缘暖琥珀轮廓导光细带（kind=3：治夜景赛道死黑，白昼微亮勾边，入夜勾出 52×20 m 欧陆夜赛光环）
  const rimStep = mobile ? 3.4 : 2.0
  const cRim = new THREE.Color(0xffc966)
  strip(0, TRACK_L, KART_HALF_W - 0.14, KART_HALF_W + 0.06, rimStep, 1 / 6.0, cRim, 3)
  strip(0, TRACK_L, -KART_HALF_W - 0.06, -KART_HALF_W + 0.14, rimStep, 1 / 6.0, cRim, 3)

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1))
  geo.computeBoundingSphere()
  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uApexGlow: { value: 0 },
      uAlpha: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aKind;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vKind;
      void main() {
        vUv = uv;
        vColor = color;
        vKind = aKind;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uNight, uApexGlow, uAlpha;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vKind;
      void main() {
        float a = 0.0;
        vec3 c = vColor;
        if (vKind < 0.5) {
          // 弯心琥珀金引导弧：沿切线流动的光带，漂移时脉冲增亮
          float edge = smoothstep(0.0, 0.28, vUv.x) * smoothstep(1.0, 0.72, vUv.x);
          float flow = 0.55 + 0.45 * sin(vUv.y * 6.2831853 - uTime * 3.2);
          a = edge * flow * (0.42 + 1.05 * uApexGlow) * mix(0.55, 1.0, uNight) * 0.55;
        } else if (vKind < 1.5) {
          // 加速箭带：向前奔涌的 V 形箭波（暖金 → 马戏红）
          float chev = fract(vUv.y * 3.0 - uTime * 2.4 + abs(vUv.x - 0.5) * 0.9);
          float band = smoothstep(0.5, 0.3, abs(chev - 0.45));
          float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
          float ends = smoothstep(0.0, 0.07, vUv.y) * smoothstep(1.0, 0.93, vUv.y);
          c = mix(vColor, vec3(0.83, 0.14, 0.09), band * 0.6);
          a = (0.14 + band * 0.8) * edge * ends * mix(0.6, 1.0, uNight);
        } else if (vKind < 2.5) {
          // 暖金地面洗光：白昼克制、夜晚惊艳
          vec2 p = vUv * 2.0 - 1.0;
          a = pow(max(0.0, 1.0 - dot(p, p)), 2.2) * mix(0.24, 1.0, uNight) * (0.82 + 0.18 * sin(uTime * 1.3));
        } else {
          // 全赛道轮廓暖琥珀导光丝带：白天勾边提神，夜晚亮成欧陆夜赛光环
          float edge = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
          float pulse = 0.78 + 0.22 * sin(vUv.y * 6.2831853 - uTime * 1.8);
          a = edge * pulse * mix(0.18, 0.78, uNight);
        }
        a *= uAlpha;
        gl_FragColor = vec4(c * a, a);
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'europe.kart-track-atmo'
  mesh.renderOrder = 5
  mesh.matrixAutoUpdate = false
  const tri = Math.round(pos.length / 9)
  return {
    mesh,
    tri,
    update(t, night, apexBoost) {
      mat.uniforms.uTime.value = Number.isFinite(t) ? t : 0
      mat.uniforms.uNight.value = Math.min(1, Math.max(0, night))
      mat.uniforms.uApexGlow.value = Math.min(1, Math.max(0, apexBoost))
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}

// ── 360° 黄金冠军展台（2 DC） ─────────────────────────────────────────────

export interface TrophyShowcase {
  readonly group: THREE.Group
  readonly tri: number
  setLiveryColor(hex: number): void
  update(dt: number, t: number, night: number): void
  dispose(): void
}

const triOf = (g: THREE.BufferGeometry): number =>
  Math.round((g.index ? g.index.count : g.attributes.position.count) / 3)

/**
 * 俱乐部亭旁「360° 缓缓旋转黄金冠军展台」：两级瓷白大理石 + 拉丝黄铜镶边圆台（直径 2.5 m）
 * + 0.88 比例自转冠军卡丁车（车身 / 车灯复用调用方共享几何与 toon 共享材质，共 2 DC）。
 * setLiveryColor 实时切换玩家装备涂装色（只重写车身段顶点色）。
 */
export function createTrophyShowcase(
  toon: ToonSet,
  tier: 'desktop' | 'mobile',
  spot: Spot,
  gy: number,
  carBodyGeo: THREE.BufferGeometry,
  carLightsGeo: THREE.BufferGeometry,
): TrophyShowcase {
  const mobile = tier === 'mobile' || toon.tier === 'mobile'
  const seg = mobile ? 14 : 24
  // 底座：扎地石台 + 两级瓷白大理石 + 香槟亮金/暗金双层金属阶环 + 珐琅嵌心 + 铭牌
  const bb = new Bucket()
  const bk = new Kit(bb)
  const CHAMP_HI = 0xf4e3a8
  const CHAMP_LO = 0xb88930
  bk.cyl(STONE, 1.36, 1.42, 0.24, seg, 0, -0.22, 0)
  bk.cyl(MARBLE, 1.25, 1.28, 0.1, seg, 0, 0, 0)
  bk.cyl(CHAMP_LO, 1.275, 1.275, 0.018, seg, 0, 0.088, 0)
  bk.cyl(CHAMP_HI, 1.27, 1.27, 0.022, seg, 0, 0.104, 0)
  bk.cyl(MARBLE, 1.02, 1.06, 0.16, seg, 0, 0.1, 0)
  bk.cyl(CHAMP_LO, 1.05, 1.05, 0.016, seg, 0, 0.24, 0)
  bk.cyl(CHAMP_HI, 1.045, 1.045, 0.022, seg, 0, 0.254, 0)
  bk.cyl(ENAMEL, 0.92, 0.92, 0.018, seg, 0, 0.264, 0)
  bk.box(CHAMP_HI, 0.56, 0.14, 0.035, 0, 0.17, 1.24, 0, -0.18)
  bk.box(CIRCUS, 0.44, 0.08, 0.04, 0, 0.17, 1.245, 0, -0.18)
  if (!mobile) {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4
      bk.cyl(CHAMP_HI, 0.035, 0.045, 0.05, 6, Math.sin(a) * 1.16, 0.1, Math.cos(a) * 1.16)
    }
  }
  const baseGeo = bb.build()!
  const baseMesh = new THREE.Mesh(baseGeo, toon.slot('toon', baseGeo))
  baseMesh.name = 'europe.kart-trophy-base'
  baseMesh.matrixAutoUpdate = false

  // 展车：车身（可换涂装）+ 车灯，合批 1 几何；车身段顶点色单独记录供 setLiveryColor 重写
  const cb = new Bucket()
  const ck = new Kit(cb).at(0, 0, 0, 0, 0, 0, 0.88)
  const bodyVerts = carBodyGeo.index ? carBodyGeo.index.count : carBodyGeo.attributes.position.count
  ck.geo(0xffffff, carBodyGeo, 0, 0, 0, 0, 0, 0, 1, false)
  ck.geo(0xffffff, carLightsGeo, 0, 0, 0, 0, 0, 0, 1, false)
  const carGeo = cb.build()!
  const carMesh = new THREE.Mesh(carGeo, toon.slot('toon', carGeo))
  carMesh.name = 'europe.kart-trophy-car'
  carMesh.position.y = 0.28
  const carCol = carGeo.attributes.color as THREE.BufferAttribute
  const rawVC = new Float32Array(bodyVerts * 3)
  rawVC.set((carCol.array as Float32Array).subarray(0, bodyVerts * 3))
  const livery = new THREE.Color()
  const setLiveryColor = (hex: number) => {
    livery.setHex(hex)
    const a = carCol.array as Float32Array
    for (let i = 0; i < bodyVerts * 3; i += 3) {
      a[i] = rawVC[i] * livery.r
      a[i + 1] = rawVC[i + 1] * livery.g
      a[i + 2] = rawVC[i + 2] * livery.b
    }
    carCol.clearUpdateRanges()
    carCol.addUpdateRange(0, bodyVerts * 3)
    carCol.needsUpdate = true
  }
  setLiveryColor(CHAMP_GOLD)

  const group = new THREE.Group()
  group.name = 'europe.kart-trophy'
  group.position.set(spot.x, gy, spot.z)
  group.rotation.y = spot.ry
  group.add(baseMesh)
  group.add(carMesh)
  const tri = triOf(baseGeo) + triOf(carGeo)
  return {
    group,
    tri,
    setLiveryColor,
    update(dt, t, night) {
      carMesh.rotation.y += dt * 0.45
      carMesh.position.y = 0.28 + 0.012 * Math.sin(t * 1.1) * (0.6 + 0.4 * night)
    },
    dispose() {
      baseGeo.dispose()
      carGeo.dispose()
      group.clear()
    },
  }
}