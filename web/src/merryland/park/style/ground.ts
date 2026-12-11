// @frame survey
/**
 * 1 DC 全园地面（R2a）：地形网格（4 m 细网格 + 48 m 粗外圈）与远景地盘共用一个 MldToon 地面变体，铺装零三角形。
 *
 * - zone-id 图（RG8；桌面 512×640 / 移动 320×400，覆盖 GRID 细网格）：R = 铺装有向距离（±4 m，> 0 在铺装内），
 *   G = 地面样式下标（palette.MLD_GROUND_STYLES）。由规划系园路 / S202 / 停车场环 / 正门广场纯代码栅格化
 *   （不走 canvas：样式 id 不能被抗锯齿混色），与陆地有向岸距求交（水面不铺）。
 * - 着色器按样式出程序铺装：人字砖 / 乱形石板 / 条石·木栈道（R2a 先做 3 种），其余片区均色 + 细噪声；
 *   路缘亮石线 + 墨线 + 路外草地压暗带（路比草亮、边界清楚）；停车位线 / 箭头 / 港湾黄线解析绘制。
 * - 草坪色块（导览图式亮块 / 深块）按低频噪声分块，只作用于绿色地表；远处按像素足迹淡出防闪。
 * - 高度场（R8 GRID.nx × GRID.nz）供 MldToon 墙脚 AO 查地面高。
 */
import * as THREE from 'three'
import { MLD_PARK, MLD_STOP_SHIFT } from '../../contract.ts'
import { zoneAt } from '../../collision.ts'
import type { MldTier, PavingPattern } from '../core/types.ts'
import { P, PLAN } from '../plan.ts'
import { distToRing, distToSegment, insideRing, ringBounds, type Ring, type XZ } from '../survey.ts'
import { CHINA_PAVE, FOLK_PAVE } from '../lands/china/spec.ts'
import { WEST_PAVE } from '../lands/west/spec.ts'
import { DREAM_PAVE } from '../lands/dream/spec.ts'
import { PIRATE_PAVE } from '../lands/pirate/spec.ts'
import { PROMENADE_PAVE } from '../lands/gate/promenade.ts'
import { PACIFIC_PAVE } from '../lands/pacific/spec.ts'
import { EUROPE_PAVE } from '../lands/europe/spec.ts'
import { MANTUOLUO_PAVE } from '../lands/mantuoluo/spec.ts'
import type { LandPaveSet } from '../lands/pave.ts'
import { GRID, terrainCache } from '../terrain.ts'
import { CRATER_FADE, RELIEF_CONES, reliefMark } from '../relief.ts'
import { MLD_GROUND_EDGE, MLD_GROUND_STYLES, MLD_LAWN, MLD_MARKING, MLD_SHADE, type GroundStyleKey } from './palette.ts'
import { glslColor, glslFloat, glslVec3, linearRgb, ratioRgb, type ToonSet } from './toon.ts'

/** V2-E 挡土墙 / 火山台层石色（sRGB）：暖灰毛石 + 深缝；火山玄武岩 + 火山土 + 火山口焦岩与冷却缝。 */
const RELIEF_STONE = {
  a: 0xb3a994,
  b: 0x978d7b,
  joint: 0x5f574c,
  lavaA: 0x5a4f4a,
  lavaB: 0x403835,
  lavaEarth: 0x8a5a44,
  scorchA: 0x2f2a28,
  scorchB: 0x46403b,
  crust: 0x6b3f2c,
} as const

export const ROAD_HALF = 2.4
export const S202_HALF = 4.5
/** 有向距离编码范围（米）。 */
const SDF_R = 4
/** 铺装离岸线内收（米）。 */
const SHORE_INSET = 0.35
/** zone 图 G 通道：低 6 位样式下标，高 2 位施工地形掩码（relief.reliefMark）。 */
const RELIEF_SHIFT = 6
if (MLD_GROUND_STYLES.length > 1 << RELIEF_SHIFT) throw new Error('ground styles overflow zone-map G low bits')

/** zone-id 图覆盖范围（= GRID 细网格，园区局部 xz = 世界 xz）。 */
export const GROUND_MAP = {
  x0: GRID.x0,
  z0: GRID.z0,
  width: (GRID.nx - 1) * GRID.step,
  depth: (GRID.nz - 1) * GRID.step,
} as const

export function insideGroundMap(x: number, z: number, pad = 0): boolean {
  return (
    x >= GROUND_MAP.x0 + pad && x <= GROUND_MAP.x0 + GROUND_MAP.width - pad &&
    z >= GROUND_MAP.z0 + pad && z <= GROUND_MAP.z0 + GROUND_MAP.depth - pad
  )
}

/** zone-id 图分辨率常量（按档位；值保持与旧版一致）。 */
export const ZONE_MAP_SIZE_DESKTOP: readonly [number, number] = [512, 640]
export const ZONE_MAP_SIZE_MOBILE: readonly [number, number] = [320, 400]
export const ZONE_MAP_SIZE: Readonly<Record<MldTier, readonly [number, number]>> = {
  desktop: ZONE_MAP_SIZE_DESKTOP,
  mobile: ZONE_MAP_SIZE_MOBILE,
}

const STYLE_INDEX = new Map<GroundStyleKey, number>(MLD_GROUND_STYLES.map(([k], i) => [k, i] as const))
const styleOf = (k: GroundStyleKey): number => STYLE_INDEX.get(k) ?? 0

// ── 栅格化 ──────────────────────────────────────────────────────────────

interface Shape {
  readonly style: number
  /** 重叠时大者胜。 */
  readonly prio: number
  readonly x0: number
  readonly z0: number
  readonly x1: number
  readonly z1: number
  /** 有向距离（> 0 在内）。 */
  sd(x: number, z: number): number
}

const overlapsMap = (x0: number, z0: number, x1: number, z1: number) =>
  x1 >= GROUND_MAP.x0 && x0 <= GROUND_MAP.x0 + GROUND_MAP.width && z1 >= GROUND_MAP.z0 && z0 <= GROUND_MAP.z0 + GROUND_MAP.depth

function rectShape(x0: number, z0: number, x1: number, z1: number, style: number, prio: number): Shape {
  return {
    style, prio, x0: x0 - SDF_R, z0: z0 - SDF_R, x1: x1 + SDF_R, z1: z1 + SDF_R,
    sd(x, z) {
      const dx = Math.max(x0 - x, x - x1)
      const dz = Math.max(z0 - z, z - z1)
      if (dx <= 0 && dz <= 0) return -Math.max(dx, dz)
      return -Math.hypot(Math.max(dx, 0), Math.max(dz, 0))
    },
  }
}

function circleShape(cx: number, cz: number, r: number, style: number, prio: number): Shape {
  return {
    style, prio, x0: cx - r - SDF_R, z0: cz - r - SDF_R, x1: cx + r + SDF_R, z1: cz + r + SDF_R,
    sd: (x, z) => r - Math.hypot(x - cx, z - cz),
  }
}

function ringShape(ring: Ring, style: number, prio: number): Shape {
  const b = ringBounds(ring)
  return {
    style, prio, x0: b.minX - SDF_R, z0: b.minZ - SDF_R, x1: b.maxX + SDF_R, z1: b.maxZ + SDF_R,
    sd(x, z) {
      const d = distToRing(ring, x, z, SDF_R)
      return insideRing(ring, x, z) ? d : -d
    },
  }
}

/** 折线按 ≤ 8 m 切段（包围盒小、片区按段中点判）。 */
function lineShapes(out: Shape[], line: readonly XZ[], half: number, prio: number, style: (x: number, z: number) => number): void {
  const r = half + SDF_R
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]
    const [bx, bz] = line[i + 1]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 8))
    for (let k = 0; k < n; k++) {
      const px = ax + ((bx - ax) * k) / n
      const pz = az + ((bz - az) * k) / n
      const qx = ax + ((bx - ax) * (k + 1)) / n
      const qz = az + ((bz - az) * (k + 1)) / n
      const x0 = Math.min(px, qx) - r
      const z0 = Math.min(pz, qz) - r
      const x1 = Math.max(px, qx) + r
      const z1 = Math.max(pz, qz) + r
      if (!overlapsMap(x0, z0, x1, z1)) continue
      out.push({ style: style((px + qx) / 2, (pz + qz) / 2), prio, x0, z0, x1, z1, sd: (x, z) => half - distToSegment(x, z, px, pz, qx, qz) })
    }
  }
}

/** 铺装形状（优先级：民俗广场 > 正门广场 > 停车场 > S202 > 园路；园路按所在片区取样式）。 */
function groundShapes(): Shape[] {
  const out: Shape[] = []
  const g = MLD_PARK.gate
  const folk = styleOf('folk-plaza')
  for (const c of FOLK_PAVE.circles) out.push(circleShape(c.x, c.z, c.r, folk, 5))
  for (const l of FOLK_PAVE.lines) lineShapes(out, l.line, l.half, 5, () => folk)
  // R1b-5：中国城城门前石板广场（folk-plaza 仿古石板）+ 精舍街整幅乱形石面（road:china，压过普通园路带）
  for (const c of CHINA_PAVE.forecourt) out.push(circleShape(c.x, c.z, c.r, folk, 5))
  const street = styleOf('road:china')
  for (const l of CHINA_PAVE.street) lineShapes(out, l.line, l.half, 2, () => street)
  // R1b-6a：西部夯土街 + 木栈道 / 梦幻马赛克广场 / 海盗村卵石广场 + 正门→中国城湖滨步道（LandPaveSet，规划系；
  // 各区可出多层，数组序即绘制序，重叠按 prio）；R1b-6b：南太红褐石板 / 欧洲扇形弹石 / 曼佗罗卵石堤
  const sets: readonly LandPaveSet[] = [...WEST_PAVE, ...DREAM_PAVE, ...PIRATE_PAVE, ...PROMENADE_PAVE, ...PACIFIC_PAVE, ...EUROPE_PAVE, ...MANTUOLUO_PAVE]
  for (const set of sets) {
    const st = styleOf(set.style)
    for (const c of set.circles) out.push(circleShape(c.x, c.z, c.r, st, set.prio))
    for (const l of set.lines) lineShapes(out, l.line, l.half, set.prio, () => st)
  }
  const gatePlazaX1 = P(176, 254.73)[0]
  out.push(rectShape(g.x - 42, g.z - 22, gatePlazaX1, g.z + 22, styleOf('gate-plaza'), 4))
  out.push(ringShape(PLAN.parkingLot, styleOf('parking'), 3))
  const s202 = styleOf('s202')
  for (const l of PLAN.s202Roads) lineShapes(out, l, S202_HALF, 2, () => s202)
  for (const l of PLAN.internalRoads) lineShapes(out, l, ROAD_HALF, 1, (x, z) => styleOf(`road:${zoneAt(x, z)}`))
  return out
}

/** 陆地有向岸距（terrainCache 4 m 网格双线性）。 */
function shoreAt(sdf: Float32Array, x: number, z: number): number {
  const { x0, z0, step, nx, nz } = GRID
  const gx = Math.min(nx - 1.001, Math.max(0, (x - x0) / step))
  const gz = Math.min(nz - 1.001, Math.max(0, (z - z0) / step))
  const i = Math.floor(gx)
  const j = Math.floor(gz)
  const fx = gx - i
  const fz = gz - j
  const k = j * nx + i
  const a = sdf[k] + (sdf[k + 1] - sdf[k]) * fx
  const b = sdf[k + nx] + (sdf[k + nx + 1] - sdf[k + nx]) * fx
  return a + (b - a) * fz
}

export interface GroundRaster {
  readonly data: Uint8Array
  readonly width: number
  readonly height: number
}

/** 纯 JS 栅格化 zone-id 图（RG8 交错）。 */
export function rasterGround(tier: MldTier): GroundRaster {
  const [W, H] = ZONE_MAP_SIZE[tier]
  const cw = GROUND_MAP.width / W
  const ch = GROUND_MAP.depth / H
  const n = W * H
  const sdf = new Float32Array(n).fill(-SDF_R)
  const key = new Float32Array(n).fill(-1e9)
  const sty = new Uint8Array(n)
  for (const s of groundShapes()) {
    const i0 = Math.max(0, Math.floor((s.x0 - GROUND_MAP.x0) / cw))
    const i1 = Math.min(W - 1, Math.ceil((s.x1 - GROUND_MAP.x0) / cw))
    const j0 = Math.max(0, Math.floor((s.z0 - GROUND_MAP.z0) / ch))
    const j1 = Math.min(H - 1, Math.ceil((s.z1 - GROUND_MAP.z0) / ch))
    for (let j = j0; j <= j1; j++) {
      const z = GROUND_MAP.z0 + (j + 0.5) * ch
      for (let i = i0; i <= i1; i++) {
        const x = GROUND_MAP.x0 + (i + 0.5) * cw
        const d = s.sd(x, z)
        if (d <= -SDF_R) continue
        const k = j * W + i
        if (d > sdf[k]) sdf[k] = d
        // 样式：在内者胜在外者；同在内比优先级；都在外取最近（边缘像素抖动取样时有正确样式）。
        const kk = d > 0 ? 1000 + s.prio * 10 + Math.min(d, SDF_R) : d
        if (kk > key[k]) {
          key[k] = kk
          sty[k] = s.style
        }
      }
    }
  }
  const shore = terrainCache().sdf
  const data = new Uint8Array(n * 2)
  for (let j = 0; j < H; j++) {
    const z = GROUND_MAP.z0 + (j + 0.5) * ch
    for (let i = 0; i < W; i++) {
      const k = j * W + i
      let d = sdf[k]
      if (d > -SDF_R) d = Math.min(d, shoreAt(shore, GROUND_MAP.x0 + (i + 0.5) * cw, z) - SHORE_INSET)
      data[k * 2] = Math.round(Math.min(1, Math.max(0, 0.5 + d / (2 * SDF_R))) * 255)
      // V2-E：G 高 2 位 = 施工地形掩码（1 挡土墙 / 台阶带，2 火山台层带），低 6 位 = 样式下标
      data[k * 2 + 1] = sty[k] | (reliefMark(GROUND_MAP.x0 + (i + 0.5) * cw, z) << RELIEF_SHIFT)
    }
  }
  return { data, width: W, height: H }
}

// ── 高度场（墙脚 AO） ───────────────────────────────────────────────────

export function buildHeightField(): { tex: THREE.DataTexture; lo: number; span: number } {
  const { land } = terrainCache()
  let lo = Infinity
  let hi = -Infinity
  for (let k = 0; k < land.length; k++) {
    if (land[k] < lo) lo = land[k]
    if (land[k] > hi) hi = land[k]
  }
  lo = Math.floor(lo)
  const span = Math.max(1, Math.ceil(hi) - lo)
  const data = new Uint8Array(land.length)
  for (let k = 0; k < land.length; k++) data[k] = Math.round(((land[k] - lo) / span) * 255)
  const tex = new THREE.DataTexture(data, GRID.nx, GRID.nz, THREE.RedFormat, THREE.UnsignedByteType)
  tex.name = 'mld-height'
  tex.unpackAlignment = 1
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return { tex, lo, span }
}

/** 建高度场并挂到 ToonSet（yOffset = 园区根节点世界 y）；返回贴图供计账 / 释放。 */
export function installHeightField(set: ToonSet, yOffset: number): THREE.DataTexture {
  const { tex, lo, span } = buildHeightField()
  const s = GRID.step
  // 纹素中心 = 网格节点：矩形外扩半格。
  set.setHeightField(tex, GRID.x0 - s / 2, GRID.z0 - s / 2, GRID.nx * s, GRID.nz * s, lo + yOffset, span)
  return tex
}

// ── 地面着色器 ──────────────────────────────────────────────────────────

/** PavingPattern → 着色器图案码：1 均色 + 细噪声 / 2 人字砖 / 3 乱形石板 / 4 条石·木栈道 / 5 沥青。 */
const PAVE_CODE: Readonly<Record<PavingPattern, number>> = {
  lawn: 1,
  gravel: 1,
  sand: 1,
  // R1b-6a：海盗村鹅卵石 / 梦幻世界马赛克改走乱形石板图案（小单元 = 卵石 / 马赛克块），不再是均色
  pebble: 3,
  'rammed-earth': 1,
  'fan-mosaic': 3,
  'cobble-fan': 1,
  herringbone: 2,
  'crazy-paving': 3,
  'running-bond': 4,
  'flagstone-grid': 4,
  bluestone: 4,
  planks: 4,
  asphalt: 5,
}

/**
 * 每样式 4 个 vec4：(图案码, 单元米, 长宽比, 色带中心相位) / (c0, 色带周期) / (c1, 色带宽) / (c2, 色带乘子)。
 * 色带周期 < 0 = 双向网格（相位 0，带色 = 点缀色 c2）。
 */
function styleVectors(): THREE.Vector4[] {
  const out: THREE.Vector4[] = []
  const g = MLD_PARK.gate
  for (const [, s] of MLD_GROUND_STYLES) {
    const [c0, c1, c2] = s.colors.map(hex => linearRgb(hex, s.lift))
    const band = s.band
    out.push(
      new THREE.Vector4(PAVE_CODE[s.pattern], s.scaleM, s.aspect ?? 2, band && !band.grid ? g.x + 10 + band.widthM / 2 : 0),
      new THREE.Vector4(c0[0], c0[1], c0[2], band ? (band.grid ? -band.periodM : band.periodM) : 0),
      new THREE.Vector4(c1[0], c1[1], c1[2], band ? band.widthM : 0),
      new THREE.Vector4(c2[0], c2[1], c2[2], band ? band.mul : 1),
    )
  }
  return out
}

/** 南停车场车位线 / 东行箭头 / 落客港湾黄线（原 landscape.parkingMarks，地面 h = 0 平场；按锚点随 P 平移，尺寸不变）。 */
function planMarks() {
  const [ax, az] = P(182, 235.5)
  const dx = ax - 182
  const dz = az - 235.5
  // 落客港湾黄线随站簇整体平移（门区钉死带内 P 恒等，平移量取 contract 站簇覆盖值）
  const bdx = MLD_STOP_SHIFT.x
  const bdz = MLD_STOP_SHIFT.z
  return {
    box: [
      Math.min(170 + dx, 170 + bdx),
      Math.min(220 + dz, 220 + bdz),
      Math.max(270 + dx, 270 + bdx),
      Math.max(252 + dz, 252 + bdz),
    ],
    lineHalf: 0.06,
    stallsA: { x0: 182 + dx, n: 32, step: 2.6, z0: 222.5 + dz, z1: 232.5 + dz },
    spineA: [182 + dx, 227.44 + dz, 266 + dx, 227.56 + dz],
    stallsB: { x0: 182 + dx, n: 26, step: 2.6, z0: 238.5 + dz, z1: 243.5 + dz },
    spineB: [182 + dx, 243.38 + dz, 250 + dx, 243.5 + dz],
    arrows: { x0: 188 + dx, n: 4, step: 16, z: 235.5 + dz },
    bay: [176 + bdx, 249.7 + bdz, 202 + bdx, 250.0 + bdz],
  } as const
}

const f = glslFloat
const v4 = (a: readonly number[]) => `vec4( ${a.map(f).join(', ')} )`

/** 线性色按 Rec.709 亮度归一（乘亮度即得同明度目标色）。 */
function lumaNormalized(hex: number): [number, number, number] {
  const c = linearRgb(hex)
  const l = Math.max(1e-4, 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
  return [c[0] / l, c[1] / l, c[2] / l]
}

function buildGroundPars(): string {
  const marks = planMarks()
  const craterDefines = RELIEF_CONES.map(
    (c, i) => `#define MLD_CRATER_${i} vec3( ${f(c.x)}, ${f(c.z)}, ${f(c.crater.r)} )`,
  ).join('\n')
  const craterChecks = RELIEF_CONES.map(
    (_, i) => `  {
    vec3 c = MLD_CRATER_${i};
    float d = length( wp - c.xy );
    float edge = c.z + MLD_CRATER_FADE;
    k = max( k, 1.0 - smoothstep( edge - w, edge, d ) );
  }`,
  ).join('\n')
  return /* glsl */ `
uniform sampler2D uMldGround;
uniform vec4 uMldGroundXf;
uniform vec4 uMldGS[ ${MLD_GROUND_STYLES.length * 4} ];
#define MLD_GS_N ${MLD_GROUND_STYLES.length}
#define MLD_SDF_R ${f(SDF_R)}
#define MLD_LAWN_FREQ ${f(1 / MLD_LAWN.scaleM)}
#define MLD_LAWN_LIGHT ${glslVec3(ratioRgb(MLD_LAWN.light, MLD_LAWN.base))}
#define MLD_LAWN_DEEP ${glslVec3(ratioRgb(MLD_LAWN.deep, MLD_LAWN.base))}
#define MLD_LAWN_LIGHT_AT ${f(MLD_LAWN.lightAt)}
#define MLD_LAWN_DEEP_AT ${f(MLD_LAWN.deepAt)}
#define MLD_LAWN_SOFT ${f(MLD_LAWN.soft)}
#define MLD_LAWN_HUE ${glslVec3(lumaNormalized(MLD_LAWN.hue))}
#define MLD_LAWN_REMAP ${f(MLD_LAWN.remap)}
#define MLD_LAWN_LUMA ${f(MLD_LAWN.luma)}
#define MLD_LAWN_NIGHT_DIM ${f(MLD_LAWN.nightDim)}
#define MLD_LAWN_NIGHT_DESAT ${f(MLD_LAWN.nightDesat)}
uniform float uMldNight;
uniform float uMldGroundTime;
#define MLD_CURB ${glslColor(MLD_GROUND_EDGE.curb)}
#define MLD_CURB_W ${f(MLD_GROUND_EDGE.curbWidthM)}
#define MLD_EDGE_INK ${glslColor(MLD_SHADE.ink)}
#define MLD_EDGE_INK_MIX ${f(MLD_GROUND_EDGE.inkMix)}
#define MLD_GRASS_SHADE_M ${f(MLD_GROUND_EDGE.grassShadeM)}
#define MLD_GRASS_SHADE ${f(MLD_GROUND_EDGE.grassShade)}
#define MLD_MARK_WHITE ${glslColor(MLD_MARKING.white)}
#define MLD_WALL_A ${glslColor(RELIEF_STONE.a)}
#define MLD_WALL_B ${glslColor(RELIEF_STONE.b)}
#define MLD_WALL_JOINT ${glslColor(RELIEF_STONE.joint)}
#define MLD_LAVA_A ${glslColor(RELIEF_STONE.lavaA)}
#define MLD_LAVA_B ${glslColor(RELIEF_STONE.lavaB)}
#define MLD_LAVA_EARTH ${glslColor(RELIEF_STONE.lavaEarth)}
#define MLD_SCORCH_A ${glslColor(RELIEF_STONE.scorchA)}
#define MLD_SCORCH_B ${glslColor(RELIEF_STONE.scorchB)}
#define MLD_SCORCH_CRUST ${glslColor(RELIEF_STONE.crust)}
#define MLD_CRATER_FADE ${f(CRATER_FADE)}
${craterDefines}
#define MLD_MARK_YELLOW ${glslColor(MLD_MARKING.yellow)}

float mldBox( vec2 p, vec4 b, float aa ) {
  vec2 lo = smoothstep( b.xy - aa, b.xy + aa, p );
  vec2 hi = vec2( 1.0 ) - smoothstep( b.zw - aa, b.zw + aa, p );
  return lo.x * lo.y * hi.x * hi.y;
}

vec3 mldMarks( vec2 p, vec3 col, float aa ) {
  if ( p.x < ${f(marks.box[0])} || p.x > ${f(marks.box[2])} || p.y < ${f(marks.box[1])} || p.y > ${f(marks.box[3])} ) return col;
  float lh = ${f(marks.lineHalf)};
  float la = ${f(marks.stallsA.x0)} + clamp( floor( ( p.x - ${f(marks.stallsA.x0)} ) / ${f(marks.stallsA.step)} + 0.5 ), 0.0, ${f(marks.stallsA.n)} ) * ${f(marks.stallsA.step)};
  float m = mldBox( p, vec4( la - lh, ${f(marks.stallsA.z0)}, la + lh, ${f(marks.stallsA.z1)} ), aa );
  m = max( m, mldBox( p, ${v4(marks.spineA)}, aa ) );
  float lb = ${f(marks.stallsB.x0)} + clamp( floor( ( p.x - ${f(marks.stallsB.x0)} ) / ${f(marks.stallsB.step)} + 0.5 ), 0.0, ${f(marks.stallsB.n)} ) * ${f(marks.stallsB.step)};
  m = max( m, mldBox( p, vec4( lb - lh, ${f(marks.stallsB.z0)}, lb + lh, ${f(marks.stallsB.z1)} ), aa ) );
  m = max( m, mldBox( p, ${v4(marks.spineB)}, aa ) );
  float ax = ${f(marks.arrows.x0)} + clamp( floor( ( p.x - ${f(marks.arrows.x0)} ) / ${f(marks.arrows.step)} + 0.5 ), 0.0, ${f(marks.arrows.n)} ) * ${f(marks.arrows.step)};
  float az = ${f(marks.arrows.z)};
  m = max( m, mldBox( p, vec4( ax - 1.2, az - 0.17, ax + 1.2, az + 0.17 ), aa ) );
  float tx = ( p.x - ax - 1.2 ) / 1.1;
  float tz = abs( p.y - az ) - 0.55 * ( 1.0 - tx );
  m = max( m, step( 0.0, tx ) * step( tx, 1.0 ) * ( 1.0 - smoothstep( - aa, aa, tz ) ) );
  col = mix( col, MLD_MARK_WHITE, m );
  return mix( col, MLD_MARK_YELLOW, mldBox( p, ${v4(marks.bay)}, aa ) );
}

float mldCraterMix( vec2 wp, float fwm ) {
  float w = max( MLD_CRATER_FADE, fwm );
  float k = 0.0;
${craterChecks}
  return k;
}

// V2-E 施工地形：挡土墙（毛石错缝）/ 台阶（踏步明暗）/ 火山台层（玄武岩 + 火山土 + 火山口焦岩）。
// 面法线由世界坐标导数求（地形网格逐三角平面），坡度 = tan。
vec3 mldRelief( int mark, vec3 col, vec3 w, float paved, float fwm ) {
  vec3 fn = normalize( cross( dFdx( w ), dFdy( w ) ) );
  float ny = abs( fn.y );
  float grade = sqrt( max( 1.0 - ny * ny, 0.0 ) ) / max( ny, 0.05 );
  vec2 tg = vec2( - fn.z, fn.x );
  tg = dot( tg, tg ) > 1e-6 ? normalize( tg ) : vec2( 1.0, 0.0 );
  float u = dot( w.xz, tg );
  float near = 1.0 - smoothstep( 0.25, 0.9, fwm );
  if ( mark == 3 || ( paved > 0.5 && mark == 1 ) ) {
    // 台阶：0.15 m 一级，踏面亮、踢面暗，口沿一道亮线；没铺装的台阶（欧洲台东阶）踏面用石色
    vec3 base = paved > 0.5 ? col : mix( MLD_WALL_A, MLD_WALL_B, 0.5 );
    float ty = w.y / 0.15;
    float fy = fract( ty );
    float aa = min( fwidth( ty ), 0.5 );
    float k = smoothstep( 0.1, 0.2, grade );
    float riser = smoothstep( 0.55 - aa, 0.55 + aa, fy );
    float nose = 1.0 - smoothstep( 0.0, 0.08 + aa, fy );
    vec3 st = mix( base * 1.06, base * 0.72, riser );
    st = mix( st, base * 1.22, nose * 0.8 );
    return mix( col, mix( base * 0.9, st, near ), k );
  }
  float wall = smoothstep( 0.28, 0.42, grade );
  bool lava = mark == 2;
  // 毛石错缝：层高 0.5 m（火山 0.7 m），块长 1.3 m（火山 1.6 m），逐层错半块
  float ch = lava ? 0.7 : 0.5;
  float bl = lava ? 1.6 : 1.3;
  float cy = w.y / ch;
  float row = floor( cy );
  float cu = u / bl + 0.5 * mod( row, 2.0 ) + 0.27 * mldH1( row * 3.7 );
  vec2 bid = vec2( floor( cu ), row );
  float h = mldH2( bid + ( lava ? 5.3 : 1.7 ) );
  vec3 sa = lava ? MLD_LAVA_A : MLD_WALL_A;
  vec3 sb = lava ? MLD_LAVA_B : MLD_WALL_B;
  vec3 stone = mix( sa, sb, h ) * ( 0.92 + 0.16 * mldH2( bid + 9.1 ) );
  float ej = min( min( fract( cy ), 1.0 - fract( cy ) ) * ch, min( fract( cu ), 1.0 - fract( cu ) ) * bl );
  float joint = 1.0 - smoothstep( 0.025, 0.025 + fwm * 1.2, ej );
  stone = mix( stone, MLD_WALL_JOINT, joint * near );
  stone = mix( mix( sa, sb, 0.5 ), stone, max( near, 0.35 ) );
  vec3 top = col;
  if ( lava ) top = mix( col, MLD_LAVA_EARTH, 0.18 );
  vec3 outCol = mix( top, stone, wall );
  if ( lava ) {
    float crater = mldCraterMix( w.xz, fwm );
    if ( crater > 0.0 ) {
      vec2 sp = w.xz + vec2( w.y * 0.4, - w.y * 0.3 );
      // 0.6–1.2 m 级焦岩块状斑驳 + 扭曲块明暗
      float sn = mldNoise( sp * 0.85 ) * 0.58 + mldNoise( sp * 1.65 + vec2( 5.3, 2.7 ) ) * 0.42;
      vec2 cid = floor( sp / 0.95 + ( sn - 0.5 ) * 0.55 );
      float bh = mldH2( cid + 3.7 );
      vec3 scorch = mix( MLD_SCORCH_A, MLD_SCORCH_B, smoothstep( 0.25, 0.78, sn ) );
      scorch *= ( 0.88 + 0.24 * mix( 0.5, bh, near ) ) * ( 1.0 - 0.12 * wall );
      // 冷却熔岩暗褐细裂缝（近处才显）
      vec2 q1 = sp * 1.15 + vec2( mldNoise( sp * 2.1 + 1.3 ) - 0.5, mldNoise( sp * 2.1 + 7.9 ) - 0.5 ) * 0.45;
      vec2 q2 = vec2( sp.x * 0.8 - sp.y * 0.6, sp.x * 0.6 + sp.y * 0.8 ) * 1.55 + vec2( 11.3, 4.1 );
      float c1 = abs( mldNoise( q1 ) - 0.5 );
      float c2 = abs( mldNoise( q2 ) - 0.5 );
      float crack = max(
        1.0 - smoothstep( 0.015, 0.038 + fwm * 0.45, c1 ),
        ( 1.0 - smoothstep( 0.012, 0.032 + fwm * 0.6, c2 ) ) * 0.7
      );
      crack *= 0.55 + 0.45 * mldNoise( sp * 2.6 + 3.1 );
      scorch = mix( scorch, MLD_SCORCH_CRUST, crack * near * 0.85 );
      outCol = mix( outCol, scorch, crater );
    }
  }
  return outCol;
}

vec3 mldPave( int sid, vec2 wp, float fwm ) {
  int o = sid * 4;
  vec4 P = uMldGS[ o ];
  vec4 A = uMldGS[ o + 1 ];
  vec4 B = uMldGS[ o + 2 ];
  vec4 C = uMldGS[ o + 3 ];
  int pat = int( P.x + 0.5 );
  float s = max( P.y, 0.05 );
  vec3 avg = A.rgb * 0.6 + B.rgb * 0.3 + C.rgb * 0.1;
  float detail = 1.0 - smoothstep( 0.2 * s, 0.6 * s, fwm );
  vec3 col = avg;
  if ( pat == 2 ) {
    // 人字砖：2 × 1 砖、45° 斜铺；(i − j) mod 4 判砖向与所属砖块
    vec2 p = vec2( wp.x + wp.y, wp.y - wp.x ) * ( 0.70710678 / s );
    vec2 ip = floor( p );
    vec2 fp = p - ip;
    float m4 = mod( ip.x - ip.y, 4.0 );
    vec2 bl = fp;
    vec2 bid = ip;
    if ( m4 > 0.5 && m4 < 1.5 ) { bl = vec2( fp.x + 1.0, fp.y ); bid = ip - vec2( 1.0, 0.0 ); }
    else if ( m4 > 1.5 && m4 < 2.5 ) { bl = vec2( fp.y + 1.0, fp.x ); bid = ip + vec2( 0.5, -0.5 ); }
    else if ( m4 > 2.5 ) { bl = vec2( fp.y, fp.x ); bid = ip + vec2( 0.5, 0.5 ); }
    float jx = min( bl.x, 2.0 - bl.x ) * s;
    float jy = min( bl.y, 1.0 - bl.y ) * s;
    float j = min( jx, jy );
    float joint = 1.0 - smoothstep( 0.012, 0.012 + fwm, j );
    float h = mldH2( bid );
    vec3 bc = h < 0.55 ? A.rgb : ( h < 0.88 ? B.rgb : C.rgb );
    bc *= 0.93 + 0.14 * mldH2( bid + 7.31 );
    // M2：砖面细颗粒 + 受光侧亮倒角 / 背光侧暗倒角 + 缝口 AO，砖缝有真实深度
    bc *= 1.0 + ( mldNoise( wp * 5.1 + bid * 0.37 ) - 0.5 ) * 0.10;
    float bev = 1.0 - smoothstep( 0.015, 0.09, j );
    float bevDir = jx < jy ? ( bl.x < 1.0 ? 1.0 : -1.0 ) : ( bl.y < 0.5 ? 1.0 : -1.0 );
    bc *= 1.0 + bev * 0.09 * bevDir;
    bc *= 0.90 + 0.10 * smoothstep( 0.0, 0.07, j );
    col = mix( avg, mix( bc, avg * 0.60, joint ), detail );
  } else if ( pat == 3 ) {
    // 乱形石板：Voronoi F2 − F1 勾缝
    vec2 p = wp / s;
    vec2 ip = floor( p );
    vec2 fp = p - ip;
    float f1 = 8.0;
    float f2 = 8.0;
    vec2 id = ip;
    for ( int y = -1; y <= 1; y ++ ) {
      for ( int x = -1; x <= 1; x ++ ) {
        vec2 g = vec2( float( x ), float( y ) );
        vec2 r = g + 0.15 + 0.7 * mldH22( ip + g ) - fp;
        float dd = dot( r, r );
        if ( dd < f1 ) { f2 = f1; f1 = dd; id = ip + g; }
        else if ( dd < f2 ) { f2 = dd; }
      }
    }
    float e = ( sqrt( f2 ) - sqrt( f1 ) ) * 0.5 * s;
    float joint = 1.0 - smoothstep( 0.02, 0.02 + fwm, e );
    float h = mldH2( id + 3.17 );
    vec3 sc = h < 0.5 ? A.rgb : ( h < 0.85 ? B.rgb : C.rgb );
    sc *= 0.92 + 0.16 * mldH2( id + 9.73 );
    // M2：石材天然色差（板内云斑）+ 细颗粒肌理 + 板缘 AO（缝沿微陷）
    sc *= 0.94 + 0.12 * mldNoise( wp * 2.3 + id * 1.7 );
    sc *= 1.0 + ( mldNoise( wp * 7.7 + id ) - 0.5 ) * 0.08;
    sc *= 0.88 + 0.12 * smoothstep( 0.0, 0.10 * s, e );
    col = mix( avg, mix( sc, avg * 0.58, joint ), detail );
  } else if ( pat == 4 ) {
    // 条石 / 木栈道：长 s × aspect、宽 s，逐行随机错缝
    vec2 sz = vec2( s * max( P.z, 1.0 ), s );
    vec2 c = wp / sz;
    float row = floor( c.y );
    c.x += mldH1( row * 1.37 + 0.71 );
    vec2 e2 = ( 0.5 - abs( fract( c ) - 0.5 ) ) * sz;
    float joint = 1.0 - smoothstep( 0.015, 0.015 + fwm, min( e2.x, e2.y ) );
    vec2 bid = vec2( floor( c.x ), row );
    float h = mldH2( bid );
    vec3 sc = h < 0.55 ? A.rgb : ( h < 0.88 ? B.rgb : C.rgb );
    sc *= 0.94 + 0.12 * mldH2( bid + 5.1 );
    // M2：顺纹细木纹 / 石纹 + 细颗粒 + 缝口 AO
    sc *= 0.96 + 0.09 * mldNoise( vec2( wp.x * 1.3, wp.y * 22.0 + h * 23.0 ) );
    sc *= 1.0 + ( mldNoise( wp * 6.1 + bid * 0.53 ) - 0.5 ) * 0.07;
    sc *= 0.90 + 0.10 * smoothstep( 0.0, 0.06, min( e2.x, e2.y ) );
    col = mix( avg, mix( sc, avg * 0.62, joint ), detail );
  } else if ( pat == 5 ) {
    // 沥青：大块深浅 + 细碎石点（两级骨料）
    float gn = mldNoise( wp * 3.1 ) * 0.5 + mldNoise( wp * 0.37 ) * 0.5;
    col = mix( A.rgb, B.rgb, smoothstep( 0.35, 0.65, gn ) );
    float sp = step( 0.9, mldH2( floor( wp * 7.0 ) ) ) * ( 1.0 - smoothstep( 0.04, 0.12, fwm ) );
    col = mix( col, C.rgb, sp * 0.5 );
    float sp2 = step( 0.86, mldH2( floor( wp * 13.0 ) + 4.7 ) ) * ( 1.0 - smoothstep( 0.02, 0.07, fwm ) );
    col = mix( col, C.rgb * 1.15, sp2 * 0.35 );
  } else {
    // 均色 + 细噪声（夯土 / 沙 / 鹅卵石 / 弹石先用；点缀色撒点，两级颗粒）
    float gn = mldNoise( wp * 0.45 ) * 0.65 + mldNoise( wp * 1.7 + 3.0 ) * 0.35;
    col = mix( A.rgb, B.rgb, smoothstep( 0.32, 0.68, gn ) );
    float sp = step( 0.92, mldH2( floor( wp * 6.0 ) + 0.5 ) ) * ( 1.0 - smoothstep( 0.05, 0.14, fwm ) );
    col = mix( col, C.rgb, sp * 0.55 );
    float sp2 = step( 0.88, mldH2( floor( wp * 11.0 ) + 9.2 ) ) * ( 1.0 - smoothstep( 0.03, 0.09, fwm ) );
    col = mix( col, C.rgb * 0.8, sp2 * 0.4 );
  }
  col *= 0.95 + 0.1 * mldNoise( wp * 0.13 + 11.0 );
  // M2：铺装统一细颗粒肌理（近处才显，随像素足迹淡出）
  col *= 1.0 + ( mldNoise( wp * 4.7 + 5.0 ) - 0.5 ) * 0.06 * detail;
  if ( A.w > 0.0 ) {
    // 跨路色带（正门广场红砖分隔带）：带中心 = P.w + k × 周期
    float hp = 0.5 * A.w;
    float c = abs( mod( wp.x - P.w + hp, A.w ) - hp );
    float band = 1.0 - smoothstep( 0.5 * B.w - fwm, 0.5 * B.w + fwm, c );
    col *= mix( 1.0, C.w, band );
  } else if ( A.w < 0.0 ) {
    // 双向条石网格（民俗广场深灰条石）：带色 = 点缀色；远处按覆盖率淡成均色防摩尔纹
    float per = -A.w;
    float hp = 0.5 * per;
    float cx = abs( mod( wp.x + hp, per ) - hp );
    float cz = abs( mod( wp.y + hp, per ) - hp );
    float band = 1.0 - smoothstep( 0.5 * B.w - fwm, 0.5 * B.w + fwm, min( cx, cz ) );
    band = mix( band, 2.0 * B.w / per, smoothstep( 0.5 * B.w, 2.0 * B.w, fwm ) );
    vec3 strip = C.rgb * ( 0.92 + 0.16 * mldH2( floor( wp / per ) + 2.3 ) );
    col = mix( col, strip, band );
  }
  return col;
}
`
}

const GROUND_ALBEDO = /* glsl */ `
vec3 a = diffuseColor.rgb;
vec2 wp = vMldW.xz;
vec2 wfw = fwidth( wp );
float fwm = max( max( wfw.x, wfw.y ), 1e-4 );
// zone-id 图（顶层采样，先于任何分支）
vec2 guv = ( wp - uMldGroundXf.xy ) * uMldGroundXf.zw;
vec4 gm = texture( uMldGround, clamp( guv, vec2( 0.0 ), vec2( 1.0 ) ) );
float inMap = step( 0.0, guv.x ) * step( guv.x, 1.0 ) * step( 0.0, guv.y ) * step( guv.y, 1.0 );
float d = mix( - MLD_SDF_R, ( gm.r - 0.5 ) * 2.0 * MLD_SDF_R, inMap );
float fd = max( fwidth( d ), 1e-3 );
// 草坪色块（导览图式亮块 / 深块）+ 近处草纹
float green = smoothstep( 0.015, 0.08, a.g - max( a.r, a.b ) );
float farK = 1.0 - smoothstep( 5.0, 18.0, fwm );
vec2 lp = wp * MLD_LAWN_FREQ;
float ln = 0.62 * mldNoise( lp ) + 0.38 * mldNoise( lp * 2.3 + vec2( 7.1, 3.7 ) );
vec3 lawnK = mix( MLD_LAWN_DEEP, vec3( 1.0 ), smoothstep( MLD_LAWN_DEEP_AT - MLD_LAWN_SOFT, MLD_LAWN_DEEP_AT + MLD_LAWN_SOFT, ln ) );
lawnK = mix( lawnK, MLD_LAWN_LIGHT, smoothstep( MLD_LAWN_LIGHT_AT - MLD_LAWN_SOFT, MLD_LAWN_LIGHT_AT + MLD_LAWN_SOFT, ln ) );
a *= mix( vec3( 1.0 ), lawnK, green * farK );
// R3：草地统一柔黄绿 —— 绿区按亮度重映射到 MLD_LAWN_HUE（色块明暗差保留，山林 / 西岸不再荧光青绿）
float lawnL = dot( a, vec3( 0.2126, 0.7152, 0.0722 ) );
a = mix( a, MLD_LAWN_HUE * lawnL * MLD_LAWN_LUMA, green * MLD_LAWN_REMAP );
// R3b：夜里草地随夜压暗 + 去饱和（旧版夜间草地比天空还亮，像自发光）；铺装在下面覆盖，不受影响
float nightL = dot( a, vec3( 0.2126, 0.7152, 0.0722 ) );
a = mix( a, vec3( nightL ), green * uMldNight * MLD_LAWN_NIGHT_DESAT );
a *= 1.0 - uMldNight * MLD_LAWN_NIGHT_DIM * green;
float grain = mldNoise( wp * 1.9 ) * 0.6 + mldNoise( wp * 5.3 + 2.0 ) * 0.4;
a *= 1.0 + ( grain - 0.5 ) * 0.16 * green * ( 1.0 - smoothstep( 0.05, 0.25, fwm ) );
// M2：细密草丝微噪（竖向拉丝，近处才显）+ 吉卜力随风斑驳日光波纹与野花微点（彻底去纯色马赛克感）
float blade = mldNoise( vec2( wp.x * 9.0, wp.y * 2.1 ) ) * 0.6 + mldNoise( vec2( wp.x * 21.0 + 4.0, wp.y * 5.0 ) ) * 0.4;
a *= 1.0 + ( blade - 0.5 ) * 0.13 * green * ( 1.0 - smoothstep( 0.02, 0.09, fwm ) );
a *= 1.0 + ( mldNoise( wp * 0.23 + 8.0 ) - 0.5 ) * 0.10 * green * farK;
float dapplePhase = uMldGroundTime * 0.42;
float dapple = mldNoise( wp * 0.34 + vec2( dapplePhase * 0.32, dapplePhase * 0.18 ) ) * 0.62
             + mldNoise( wp * 0.88 - vec2( dapplePhase * 0.24, -dapplePhase * 0.28 ) ) * 0.38;
float sunFleck = smoothstep( 0.56, 0.82, dapple ) * green * ( 1.0 - uMldNight * 0.88 ) * farK;
a = mix( a, a * vec3( 1.15, 1.13, 0.92 ), sunFleck * 0.55 );
float meadowBloom = step( 0.945, mldH2( floor( wp * 3.8 ) + 13.7 ) ) * green * ( 1.0 - smoothstep( 0.03, 0.16, fwm ) ) * ( 1.0 - uMldNight * 0.65 );
vec3 bloomCol = mldH2( floor( wp * 3.8 ) + 29.1 ) > 0.5 ? vec3( 1.0, 0.93, 0.62 ) : vec3( 1.0, 0.86, 0.92 );
a = mix( a, bloomCol, meadowBloom * 0.52 );
// 铺装：样式按最近纹素 + 0.6 m 级抖动取（片区交界成马赛克过渡）
ivec2 gsz = textureSize( uMldGround, 0 );
vec2 tc = clamp( guv, vec2( 0.0 ), vec2( 1.0 ) ) * vec2( gsz ) + ( mldH22( floor( wp * 1.7 ) ) - 0.5 ) * 0.9;
ivec2 ti = clamp( ivec2( floor( tc ) ), ivec2( 0 ), gsz - ivec2( 1 ) );
int graw = int( texelFetch( uMldGround, ti, 0 ).g * 255.0 + 0.5 );
int rmark = inMap > 0.5 ? ( graw >> 6 ) : 0;
int sid = graw & 63;
sid = ( inMap > 0.5 && sid < MLD_GS_N ) ? sid : 0;
float inside = smoothstep( - fd, fd, d );
if ( sid > 0 && inside > 0.0 ) {
  vec3 pave = mldPave( sid, wp, fwm );
  pave = mix( pave, MLD_CURB, 1.0 - smoothstep( MLD_CURB_W - fd, MLD_CURB_W + fd, d ) );
  a = mix( a, pave, inside );
}
// 路外草地压暗带
a *= 1.0 - MLD_GRASS_SHADE * ( 1.0 - smoothstep( 0.0, MLD_GRASS_SHADE_M, - d ) ) * ( 1.0 - inside );
if ( rmark > 0 ) a = mldRelief( rmark, a, vMldW, inside, fwm );
a = mldMarks( wp, a, fwm * 0.75 );
// 边缘墨线（远处按像素足迹淡出）
float ink = ( 1.0 - smoothstep( 0.05, 0.05 + fd, abs( d ) ) ) * ( 1.0 - smoothstep( 0.35, 1.6, fwm ) );
diffuseColor.rgb = mix( a, MLD_EDGE_INK, ink * MLD_EDGE_INK_MIX );
`

export interface GroundSurface {
  readonly material: THREE.MeshLambertMaterial
  readonly texture: THREE.DataTexture
  /** 地面区号图世界→UV 映射（x0, z0, 1/width, 1/depth），供 3D 草海精准避开全部砖面广场与园路。 */
  readonly groundXf: THREE.Vector4
  /** 0 = 白天 … 1 = 夜（park.syncNight 每次换夜度时写）。 */
  readonly night: { value: number }
  /** 地面斑驳阳光轻晃时钟（s）。 */
  readonly time: { value: number }
}

/** 栅格化 zone-id 图并建地面材质（地形网格与远景地盘共用）。 */
export function createGround(set: ToonSet): GroundSurface {
  const { data, width, height } = rasterGround(set.tier)
  const texture = new THREE.DataTexture(data, width, height, THREE.RGFormat, THREE.UnsignedByteType)
  texture.name = 'mld-ground-zone'
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.needsUpdate = true
  const night = { value: 0 }
  const time = { value: 0 }
  const groundXf = new THREE.Vector4(GROUND_MAP.x0, GROUND_MAP.z0, 1 / GROUND_MAP.width, 1 / GROUND_MAP.depth)
  const material = set.make({
    key: 'ground',
    fragmentPars: buildGroundPars(),
    albedo: GROUND_ALBEDO,
    uniforms: {
      uMldGround: { value: texture },
      uMldGroundXf: { value: groundXf },
      uMldGS: { value: styleVectors() },
      uMldNight: night,
      uMldGroundTime: time,
    },
  })
  return { material, texture, groundXf, night, time }
}
