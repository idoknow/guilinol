/**
 * 夜灯（IDOK-644 R4 C 组，审计 R4-AUDIT.md §2 第 3 条）：把各区 `LandSpec.lights` 统一换成光晕点。
 *
 * - 架构 §D3：夜灯是片区卡里的纯数据，由 style 层统一消费，片区不写运行时逻辑。
 * - 只出 GlowSet 加色精灵（`kit.ts` GlowSet，全园已有的 `mld-glows` 那 1 个 DC），不加实体网格、不上 bloom：
 *   移动档最重机位只剩约 0.2k △ 余量，光晕点是 THREE.Points，不计入三角形，也不新增 draw call。
 * - 本文件只做纯函数（零 THREE / DOM）：入参是夜灯声明和地面高查询，产出世界坐标点表；
 *   真正 `b.glows.add(...)` 的那一处在 `core/park.ts`（与集印接线、测量批串行）。
 *
 * 各类夜灯的画法（`sizeM` 在不同 kind 下含义不同，换成光晕直径时分别收口）：
 * - lantern / torch / gas-lamp：灯头 1 点，直径 = sizeM（0.4–2 m）。
 * - window：窗光 1 点，直径 = 0.6 × 窗宽（0.6–1.8 m）。
 * - flood：投光灯源 1 点，直径 = 0.35 × 投射范围（1–3 m）。
 * - pool：地面光池 1 点，直径 = 0.5 × 光池宽（1–3.2 m）。
 * - neon：有折线时沿线每 1.2 m 一点，否则 1 点；直径 = 3 × 灯管粗（0.35–2 m）。
 * - lantern-string：沿折线每 2 m 一点（串灯灯笼），直径 = 1.5 × sizeM（≥ 0.5 m）。
 * - chase：有折线时沿线每 1 m 一点；否则绕 `at` 画一圈（半径 = sizeM / 2，每 1.2 m 一点，6–32 点），相位依次递增。
 *
 * `y` 是离 `at` 处地面的高度，整条折线共用这一个基准（灯带挂在同一道檐口上，不随地形起伏）。
 * 移动档折线点距放大 1.6 倍；总点数超过档位上限时，先按步长抽稀折线点，单点灯一个不丢，仍超才截尾并记 `dropped`。
 * 片区卡里的 `flicker` 暂不逐点生效：光晕着色器的呼吸幅度是全局 18%，逐点幅度要改 `kit.ts` 的 glowMaterial（不在本组范围）。
 */
import type { Hex, MldTier, NightLightKind, NightLightSpec } from '../core/types.ts'

export interface NightGlow {
  readonly x: number
  /** 世界 y（相对园区 root：地面高 + 声明高）。 */
  readonly y: number
  readonly z: number
  readonly color: Hex
  /** 光晕直径（米），即 GlowSet.add 的 size。 */
  readonly size: number
  /** 0–1 呼吸相位，即 GlowSet.add 的 phase。 */
  readonly phase: number
}

export interface NightLayout {
  readonly glows: readonly NightGlow[]
  /** 单点灯就已超上限时被截掉的点数（正常应为 0）。 */
  readonly dropped: number
}

/** 两档光晕点上限：桌面约 1k 点、移动减半（加色混合的填充率在移动档更贵）。 */
export const NIGHT_GLOW_CAP: Readonly<Record<MldTier, number>> = { desktop: 1000, mobile: 500 }

/** 移动档折线点距倍数。 */
export const MOBILE_SPACING_K = 1.6

/** 每类折线的点距（米，桌面档）。 */
export const LINE_SPACING_M: Readonly<Partial<Record<NightLightKind, number>>> = {
  neon: 1.2,
  'lantern-string': 2,
  chase: 1,
}

/** 无折线跑马灯一圈的点距与点数范围。 */
export const CHASE_RING = { spacingM: 1.2, min: 6, max: 32 } as const

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** 单点光晕直径（米，两位小数）。 */
export function glowSize(kind: NightLightKind, sizeM: number): number {
  return Math.round(rawGlowSize(kind, Number.isFinite(sizeM) && sizeM > 0 ? sizeM : 1) * 100) / 100
}

function rawGlowSize(kind: NightLightKind, s: number): number {
  switch (kind) {
    case 'lantern':
    case 'torch':
    case 'gas-lamp':
      return clamp(s, 0.4, 2)
    case 'window':
      return clamp(s * 0.6, 0.6, 1.8)
    case 'flood':
      return clamp(s * 0.35, 1, 3)
    case 'pool':
      return clamp(s * 0.5, 1, 3.2)
    case 'neon':
      return clamp(s * 3, 0.35, 2)
    case 'lantern-string':
      return Math.max(0.5, s * 1.5)
    case 'chase':
      return 0.45
  }
}

/** 位置散列出的稳定相位（同一盏灯每次建园相位一致）。 */
export function phaseOf(x: number, z: number, i = 0): number {
  const h = Math.sin(x * 12.9898 + z * 78.233 + i * 37.719) * 43758.5453
  return h - Math.floor(h)
}

type XZ = readonly [number, number]

/** 沿折线等距取点（含两端；段长为 0 的重复顶点跳过）。 */
export function samplePolyline(line: readonly XZ[], spacingM: number): XZ[] {
  if (!line.length) return []
  const step = spacingM > 0 ? spacingM : 1
  const out: XZ[] = [line[0]]
  let carry = 0
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]
    const [bx, bz] = line[i]
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 1e-6) continue
    let d = step - carry
    while (d < len - 1e-6) {
      const t = d / len
      out.push([ax + (bx - ax) * t, az + (bz - az) * t])
      d += step
    }
    carry = len - (d - step)
  }
  // 末端离上一点超过 0.35 个点距就补上端点（灯带两头都要亮）
  if (out.length && carry > step * 0.35) out.push(line[line.length - 1])
  return out
}

/** 绕圆心一圈的跑马灯点。 */
export function chaseRing(at: XZ, sizeM: number): XZ[] {
  const r = Math.max(0.3, (Number.isFinite(sizeM) ? sizeM : 1) / 2)
  const n = clamp(Math.round((2 * Math.PI * r) / CHASE_RING.spacingM), CHASE_RING.min, CHASE_RING.max)
  const out: XZ[] = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    out.push([at[0] + Math.cos(a) * r, at[1] + Math.sin(a) * r])
  }
  return out
}

interface Expanded {
  readonly light: NightLightSpec
  readonly baseY: number
  readonly pts: readonly XZ[]
  /** 折线 / 圈：可抽稀。 */
  readonly line: boolean
}

function expand(light: NightLightSpec, spacingK: number): { pts: XZ[]; line: boolean } {
  const lineSpacing = LINE_SPACING_M[light.kind]
  if (light.line && light.line.length >= 2 && lineSpacing) return { pts: samplePolyline(light.line, lineSpacing * spacingK), line: true }
  if (light.kind === 'chase') return { pts: chaseRing(light.at, light.sizeM), line: true }
  return { pts: [light.at], line: false }
}

/**
 * 夜灯声明 → 光晕点表（世界坐标，园区 root 局部系）。
 * @param groundAt 地面高查询（`terrain.groundHeight`），在每盏灯的 `at` 处取一次。
 */
export function nightGlows(
  lights: readonly NightLightSpec[],
  groundAt: (x: number, z: number) => number,
  opts: { tier?: MldTier; cap?: number } = {},
): NightLayout {
  const tier = opts.tier ?? 'desktop'
  const cap = Math.max(0, Math.floor(opts.cap ?? NIGHT_GLOW_CAP[tier]))
  const spacingK = tier === 'mobile' ? MOBILE_SPACING_K : 1
  const list: Expanded[] = []
  let singles = 0
  let lineTotal = 0
  for (const light of lights) {
    const { pts, line } = expand(light, spacingK)
    if (!pts.length) continue
    const g = groundAt(light.at[0], light.at[1])
    list.push({ light, baseY: (Number.isFinite(g) ? g : 0) + light.y, pts, line })
    if (line) lineTotal += pts.length
    else singles += pts.length
  }
  // 超上限：折线点按统一步长抽稀（每条至少留 1 点），单点灯不动。
  const room = Math.max(0, cap - singles)
  const stride = lineTotal > room ? Math.ceil(lineTotal / Math.max(1, room)) : 1
  const glows: NightGlow[] = []
  let dropped = 0
  for (const e of list) {
    const size = glowSize(e.light.kind, e.light.sizeM)
    const n = e.pts.length
    for (let i = 0; i < n; i++) {
      if (e.line && stride > 1 && i % stride !== 0) continue
      if (glows.length >= cap) {
        dropped++
        continue
      }
      const [x, z] = e.pts[i]
      // 跑马灯相位沿线递增（呼吸依次传过去），其余按位置散列
      const phase = e.light.kind === 'chase' ? i / n : phaseOf(x, z, i)
      glows.push({ x, y: e.baseY, z, color: e.light.color, size, phase })
    }
  }
  return { glows, dropped }
}

/** 全园共享 neon 桶（park/build.ts finalize 里 neonMaterial({ speed: 0.22, chase: 0.1, day: 0.62, gain: 2.5 })）的白天 / 入夜倍率；
 *  入夜峰值倍率 = gain × (1 + chase)。night-window.test 正则读 build.ts 防两边漂移。 */
export const NEON_BUCKET = { day: 0.62, gain: 2.5, chase: 0.1 } as const
/** 夜窗显示峰值上限（线性、最亮通道）：< 1 才不截成纯白。 */
export const WINDOW_PEAK_CAP = 0.95
/** 台阶街店铺窗玻璃（neon 桶顶点色，sRGB）：入夜峰值 ≈ #F5C771 暖黄（线性最亮通道 0.914 < 0.95），跑马低谷 ≈ #E0B666；
 *  白天 × 0.62 ≈ #7D6536 深琥珀玻璃。双档同色。 */
export const STAIR_WINDOW_GLASS = 0x9c7e45
/** 全园夜窗玻璃（darklift2 普查：凡 neon 桶里的建筑窗 / 玻璃一律用它，口径同台阶街，入夜不截白）。 */
export const WINDOW_GLASS = STAIR_WINDOW_GLASS
