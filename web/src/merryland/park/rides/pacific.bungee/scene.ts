/**
 * 蹦极跳 `pacific.bungee` V2 高定 3D 雕塑场景（L2 · THREE，宿主经 ModCtx 挂载）。
 *
 * 南太平洋波利尼西亚手工艺质感：雕刻深柚木 + 鎏金赤铜 + 珊瑚青 + 暖琥珀火光。
 * 严格 3 常态 Draw Call + 2 按需层：
 * - mld-pp-bungee-arch（1 DC cutout）：63 m 塔顶战神双翼羽冠 + 太阳图腾 + 悬臂架、
 *   南洋雕木茅草排队廊道、湖心 4 座火山石 Tiki 火盆柱（柱脚深至 BED_Y）、
 *   极跃冲印吧 & 勇者荣誉碑、回弹战鼓铜钟架（末尾顶点段绕梁顶枢轴真实摆动，0 额外 DC）；
 * - mld-pp-bungee-fx（1 DC ShaderMaterial）：玻璃绝壁板（uCrack 蜘蛛网应力裂纹）、
 *   湖心勇者靶心涟漪坛、暖琥珀追光体积光束、敲钟窜顶声波金环、塔顶迎风丝绸旌旗；
 * - mld-pp-bungee-ride（仅乘坐段 visible）：5 座雕铜火环 + 6 颗回弹金贝（手工双六棱锥）+
 *   8 段熔金绞合弹性主绳（tension 变色发光）+ 8 m 黄金水冠冲击波；
 * - mld-pp-bungee-particles（1 DC Points）：桌面 320 / 移动 140，GPU 片元 5 种锐利形态；
 * - mld-pp-bungee-poster（setBoothPoster 后显形）：冲印吧画框前 +0.015 m 实时海报。
 *
 * 守线：零 OctahedronGeometry、零肤色字面量、网格名全部 mld-pp-bungee- 前缀（content-share 0 strayTris）。
 * 坐标口径：园区 root 局部系（groundHeight / WATER_Y / BED_Y 同系）。
 */
import * as THREE from 'three'
import {Bucket, CAM_CLEAR, CAM_CLEAR_GLSL, Kit} from '../../../kit.ts'
import type {MldObstacle} from '../../../contract.ts'
import type {ModCtx} from '../../mods/host.ts'
import {PATTERN_INDEX} from '../../style/toon.ts'
import {BED_Y, groundHeight, WATER_Y} from '../../terrain.ts'
import {
  BG_RY,
  BUNGEE_TRAILS,
  bungeeTier,
  computeTowerGeom,
  dropAnchorWorld,
  TOWER_FX,
  TOWER_FZ,
  towerToWorld,
  type BungeeTierId,
  type BungeeTrailId,
  type TowerGeom,
} from './constants.ts'
import type {BungeeState} from './gameplay.ts'
import {MOD_LABEL, type Arch, type Spot, type XZ} from './layout.ts'
import {bungeeLive} from './seat.ts'

// ── 对外接口 ────────────────────────────────────────────────────────────────

export interface BungeeSceneSpots {
  readonly arch: Arch | null
  readonly gate: XZ | null
  readonly bell: Spot | null
  readonly photo: Spot | null
  readonly shades: readonly Spot[]
}

export interface BungeeSceneFrame {
  readonly riding: boolean
  readonly state: BungeeState | null
  readonly trailId: BungeeTrailId
  readonly tierId: BungeeTierId
  /** < 0 未敲，0..4 摆动与窜顶声波。 */
  readonly bellAge: number
  /** < 0 未点水，0..2 水冠冲击波。 */
  readonly kissAge: number
  readonly vipShow: boolean
  readonly visible: boolean
}

export interface BungeeScene {
  readonly group: THREE.Group
  readonly ownObstacles: readonly MldObstacle[]
  readonly stats: {
    readonly staticTris: number
    readonly fxTris: number
    readonly rideTris: number
    readonly points: number
  }
  update(dt: number, t: number, night: number, frame: BungeeSceneFrame): void
  emitRingBurst(wx: number, wy: number, wz: number, colors: readonly [number, number, number]): void
  emitWaterCrown(wx: number, waterY: number, wz: number, perfect: boolean): void
  emitFirework(wx: number, wy: number, wz: number, colors: readonly [number, number, number]): void
  emitCrownSpark(): void
  setBoothPoster(canvas: HTMLCanvasElement | null): void
  reset(): void
  dispose(): void
}

// ── 南太平洋手工艺色板（深柚木 / 鎏金赤铜 / 珊瑚青 / 暖琥珀） ────────────────

const TEAK = 0x5e4327
const TEAK_D = 0x402d18
const TEAK_L = 0x8a6a3f
const COPPER = 0xcfa14a
const COPPER_D = 0x8f6a22
const GOLD = 0xe8aa36
const TEAL = 0x2fa58a
const MINT = 0x8fd8b8
const EMBER = 0xe8662a
const RED = 0xcf3a2b
const TOTEM = 0xf4efe6
const CREAM = 0xf7edd5
const VOLCANIC = 0x3a3a3e
const VOLCANIC_L = 0x55555c
const THATCH_L = 0xa8824a
const THATCH_D = 0x6e5232
const AMBER = 0xff9a3a
const BULB = 0xffe6a0
const SAND = 0xe6d3a8
const ROPE_C = 0x6b5334

const TAU = Math.PI * 2
const COS_RY = Math.cos(BG_RY)
const SIN_RY = Math.sin(BG_RY)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const smooth = (x: number): number => {
  const u = clamp(x, 0, 1)
  return u * u * (3 - 2 * u)
}
const rotXZ = (x: number, z: number): readonly [number, number] => [x * COS_RY + z * SIN_RY, -x * SIN_RY + z * COS_RY]

type V3 = readonly [number, number, number]
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z)

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 静态高定建筑（arch，1 DC） ──────────────────────────────────────────────

/** 塔顶战神双翼羽冠 + 太阳图腾徽章 + 起跳口双斜撑悬臂架（塔局部系）。 */
function drawCrown(k: Kit, g: TowerGeom, mobile: boolean): void {
  const top = k.at(0, g.ty, g.tz + 2.0)
  const FEATHER = [TEAK, EMBER, GOLD, TOTEM] as const
  const nF = mobile ? 3 : 4
  for (const e of [-1, 1]) {
    for (let i = 0; i < nF; i++) {
      const x = e * (2.85 + i * 1.28)
      const y = 3.24 + i * 0.56
      const len = 1.75 - i * 0.08
      const rz = e * (0.34 + i * 0.16)
      top.box(FEATHER[i % 4], len, 0.62 - i * 0.06, 0.12, x, y, -i * 0.16, 0, 0, rz)
      if (!mobile && i >= 2) top.box(GOLD, 0.42, 0.16, 0.14, x + e * len * 0.48, y + 0.22, -i * 0.16, 0, 0, rz)
    }
  }
  // 中心太阳图腾（面朝湖面 +z 与入园广场双面可辨，高约 2.1 m）
  const sun = top.at(0, 3.65, 0.12)
  sun.cyl(GOLD, 0.78, 0.78, 0.14, mobile ? 8 : 10, 0, 0, -0.07, 0, Math.PI / 2)
  const nR = mobile ? 4 : 6
  for (let i = 0; i < nR; i++) {
    const a = (i / nR) * TAU + (mobile ? Math.PI / 4 : 0)
    sun.box(GOLD, 0.15, 0.48, 0.08, Math.sin(a) * 0.92, Math.cos(a) * 0.92, 0, 0, 0, -a)
  }
  if (!mobile) sun.cyl(RED, 0.44, 0.44, 0.16, 8, 0, 0, -0.08, 0, Math.PI / 2)
  sun.ball(TOTEM, 0.18, 0, 0, 0.1, 6, 4)
  // 起跳口下方双斜撑钢铜悬臂架（托住玻璃绝壁板）
  const tk = k.at(0, g.ty, g.tz)
  for (const e of [-1, 1]) tk.beam(COPPER_D, V(e * 1.05, -1.7, 2.4), V(e * 0.72, 0.02, 6.55), 0.13)
  if (!mobile) tk.beam(COPPER_D, V(-0.72, -0.55, 5.4), V(0.72, -0.55, 5.4), 0.1)
  tk.box(COPPER, 0.09, 0.12, 2.05, -0.86, 0.12, 6.05)
  tk.box(COPPER, 0.09, 0.12, 2.05, 0.86, 0.12, 6.05)
  if (!mobile) tk.box(GOLD, 1.8, 0.1, 0.12, 0, 0.12, 7.06)
}

/** 南洋雕木茅草排队廊道（局部 +z = 栏外，棚向 −z 队道悬挑）。 */
function drawShade(k: Kit, s: Spot, mobile: boolean): void {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  const H = 2.5
  for (const e of [-1, 1]) {
    p.cyl(TEAK_D, 0.1, 0.08, H, 6, e * 1.35, 0, 0)
    if (!mobile) p.cyl(COPPER, 0.105, 0.105, 0.09, 6, e * 1.35, H * 0.62, 0, 0, 0, 0, true)
    p.pat = PATTERN_INDEX.ashlar
    p.block(VOLCANIC, 0.36, 0.14, 0.36, e * 1.35, 0, 0)
    p.pat = PATTERN_INDEX.wood
    p.beam(TEAK_L, V(e * 1.35, H, 0), V(e * 1.35, H + 0.36, -0.92), 0.08)
    if (!mobile) p.beam(TEAK_L, V(e * 1.35, H + 0.36, -0.92), V(e * 1.35, H + 0.04, -1.85), 0.08)
    p.pat = 0
  }
  p.box(TEAK_D, 2.95, 0.1, 0.12, 0, H - 0.02, 0)
  // 浓郁分层人字茅草坡顶 + 前后锯齿草帘（彻底告别平板木条感）
  p.pat = PATTERN_INDEX.thatch
  const pitchF = 0.34
  const pitchB = -0.32
  p.box(THATCH_L, 3.15, 0.16, 1.48, 0, H + 0.32, -0.36, 0, pitchF)
  p.box(THATCH_D, 3.15, 0.16, 1.48, 0, H + 0.32, -1.44, 0, pitchB)
  p.box(THATCH_L, 3.22, 0.14, 0.42, 0, H + 0.54, -0.9)
  // 檐口分层锯齿草束（垂帘感）
  const tufts = mobile ? 2 : 4
  for (let i = 0; i < tufts; i++) {
    const x = -1.1 + (i / Math.max(1, tufts - 1)) * 2.2
    p.box(i % 2 ? THATCH_L : THATCH_D, 0.68, 0.22, 0.16, x, H + 0.06, 0.32, 0, 0.28, (i % 2 ? 1 : -1) * 0.14)
    if (!mobile && i % 2 === 0) p.box(THATCH_D, 0.74, 0.2, 0.16, x + 0.35, H + 0.04, -2.08, 0, -0.25)
  }
  p.pat = 0
  // 悬垂藤编铜灯笼
  p.cyl(ROPE_C, 0.015, 0.015, 0.3, 4, 0.6, H - 0.32, -0.4, 0, 0, 0, true)
  p.ball(AMBER, 0.15, 0.6, H - 0.42, -0.4, mobile ? 5 : 6, mobile ? 3 : 4, 1.18)
  p.cyl(COPPER_D, 0.055, 0.075, 0.06, 5, 0.6, H - 0.3, -0.4, 0, 0, 0, true)
}

/** 湖心禁航圈火山石 Tiki 火盆柱（柱脚深至 BED_Y，脸朝挂点）。 */
function drawTiki(k: Kit, wx: number, wz: number, faceRy: number, mobile: boolean): void {
  const p = k.at(wx, BED_Y, wz, faceRy)
  const h = WATER_Y + 1.5 - BED_Y
  p.pat = PATTERN_INDEX.ashlar
  p.cyl(VOLCANIC, 0.3, 0.24, h, 6, 0, 0, 0)
  p.cyl(TEAL, 0.32, 0.32, 0.16, 6, 0, h * 0.45, 0, 0, 0, 0, true)
  if (!mobile) p.cyl(VOLCANIC_L, 0.31, 0.31, 0.14, 6, 0, h * 0.72, 0, 0, 0, 0, true)
  p.cyl(VOLCANIC_L, 0.42, 0.3, 0.3, mobile ? 6 : 8, 0, h, 0)
  p.pat = 0
  p.cyl(COPPER_D, 0.44, 0.44, 0.06, mobile ? 6 : 8, 0, h + 0.28, 0, 0, 0, 0, true)
  p.ball(EMBER, 0.2, 0, h + 0.32, 0, 5, 3, 0.55)
  if (!mobile) {
    p.plane(TOTEM, 0.1, 0.08, -0.1, h * 0.82, 0.27)
    p.plane(TOTEM, 0.1, 0.08, 0.1, h * 0.82, 0.27)
  }
}

/** 极跃冲印吧 & 勇者荣誉碑（局部 +z 朝出口闸；画框背板前表面留给实时海报）。 */
function drawPhoto(k: Kit, s: Spot, mobile: boolean): void {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  p.pat = PATTERN_INDEX.wood
  p.block(TEAK_D, 2.2, 0.14, 1.3, 0, 0, 0)
  if (!mobile) p.block(TEAK, 2.0, 0.1, 1.15, 0, 0.14, 0)
  for (const e of [-1, 1]) p.box(TEAK_D, 0.12, 2.1, 0.12, e * 0.92, 1.19, -0.5)
  p.box(TEAK_L, 1.7, 0.09, 1.3, 0, 2.28, -0.28)
  if (!mobile) for (const e of [-1, 1]) p.box(TEAK_L, 0.5, 0.08, 1.3, e * 1.05, 2.36, -0.28, 0, 0, e * -0.28)
  p.pat = PATTERN_INDEX.thatch
  p.box(THATCH_L, 2.15, 0.07, 1.36, 0, 2.36, -0.28)
  if (!mobile) p.box(THATCH_D, 2.3, 0.06, 1.44, 0, 2.29, -0.28)
  p.pat = PATTERN_INDEX.wood
  p.block(TEAK, 1.9, 0.88, 0.4, 0, 0.14, 0.42)
  p.box(TEAK_L, 2.0, 0.07, 0.5, 0, 1.06, 0.42)
  if (!mobile) {
    p.box(COPPER_D, 0.5, 0.5, 0.03, -0.5, 0.62, 0.63)
    p.box(COPPER_D, 0.5, 0.5, 0.03, 0.5, 0.62, 0.63)
  }
  // 鎏金展翼奖杯底座
  p.cyl(COPPER_D, 0.2, 0.15, 0.22, 6, 0.72, 1.1, 0.42)
  p.ball(GOLD, 0.13, 0.72, 1.48, 0.42, mobile ? 5 : 6, mobile ? 3 : 4, 0.9)
  p.cyl(COPPER, 0.03, 0.03, 0.12, 4, 0.72, 1.32, 0.42, 0, 0, 0, true)
  if (!mobile) for (const e of [-1, 1]) p.box(GOLD, 0.26, 0.07, 0.05, 0.72 + e * 0.2, 1.5, 0.42, 0, 0, e * 0.5)
  // 深木画框背板 + 3 张温暖南洋明信片底色板（海报未拍前）
  p.box(TEAK_D, 1.3, 0.95, 0.07, 0, 1.5, -0.58)
  p.box(COPPER, 1.34, 0.06, 0.08, 0, 2.0, -0.58)
  p.box(COPPER, 1.34, 0.06, 0.08, 0, 1.0, -0.58)
  p.pat = 0
  const CARDS = [BULB, SAND, MINT] as const
  for (let i = 0; i < 3; i++) p.plane(CARDS[i], 0.34, 0.5, -0.4 + i * 0.4, 1.5, -0.54)
}

/** 回弹战鼓铜钟架（摆动段从返回值 v0 开始，枢轴 = 梁顶局部 (0, 2.3, 0)）。 */
function drawBell(k: Kit, s: Spot, mobile: boolean): readonly [number, number] {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  for (const e of [-1, 1]) {
    p.cyl(TEAK_D, 0.09, 0.075, 2.3, 6, e * 0.6, 0, 0)
    if (!mobile) p.cyl(COPPER, 0.1, 0.1, 0.08, 6, e * 0.6, 1.5, 0, 0, 0, 0, true)
    p.block(VOLCANIC, 0.32, 0.12, 0.32, e * 0.6, 0, 0)
  }
  p.pat = PATTERN_INDEX.wood
  p.box(TEAK, 1.0, 0.12, 0.14, 0, 2.3, 0)
  if (!mobile) for (const e of [-1, 1]) p.box(TEAK, 0.42, 0.1, 0.13, e * 0.62, 2.36, 0, 0, 0, e * 0.24)
  p.pat = 0
  const v0 = vcount(k.bucket)
  p.cyl(ROPE_C, 0.02, 0.02, 0.34, 4, 0, 1.96, 0, 0, 0, 0, true)
  p.cyl(COPPER_D, 0.16, 0.13, 0.12, 6, 0, 1.84, 0, 0, 0, 0, true)
  p.cyl(COPPER, 0.19, 0.16, 0.12, 6, 0, 1.72, 0, 0, 0, 0, true)
  p.cyl(COPPER_D, 0.23, 0.19, 0.12, 6, 0, 1.6, 0, 0, 0, 0, true)
  p.cyl(COPPER, 0.27, 0.23, 0.12, 6, 0, 1.48, 0, 0, 0, 0, true)
  p.cyl(GOLD, 0.28, 0.28, 0.05, 6, 0, 1.44, 0)
  p.ball(COPPER_D, 0.06, 0, 2.0, 0, 5, 3)
  p.ball(COPPER_D, 0.05, 0, 1.4, 0, 5, 3)
  p.cyl(TEAK_L, 0.035, 0.035, 0.4, 5, 0.36, 1.5, 0, 0, 0, 0.5)
  p.ball(TEAK_D, 0.08, 0.46, 1.42, 0, 5, 3)
  return [v0, vcount(k.bucket)]
}

// ── 手工几何推送（fx / ride 共用） ──────────────────────────────────────────

interface MeshArrays {
  pos: number[]
  col: number[]
  nor: number[]
  uv: number[]
  kind: number[]
  phase: number[]
  data: number[]
}
const newArrays = (): MeshArrays => ({pos: [], col: [], nor: [], uv: [], kind: [], phase: [], data: []})
const _c = new THREE.Color()

function pushQuad(
  a: MeshArrays,
  p0: V3,
  p1: V3,
  p2: V3,
  p3: V3,
  n: V3,
  hex: number,
  kind: number,
  phase: number,
  emissive: number,
  alpha: number,
  uvs: readonly (readonly [number, number])[] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ],
): void {
  _c.set(hex)
  const ps = [p0, p1, p2, p3]
  for (const i of [0, 1, 2, 0, 2, 3]) {
    a.pos.push(ps[i][0], ps[i][1], ps[i][2])
    a.col.push(_c.r, _c.g, _c.b)
    a.nor.push(n[0], n[1], n[2])
    a.uv.push(uvs[i][0], uvs[i][1])
    a.kind.push(kind)
    a.phase.push(phase)
    a.data.push(emissive, alpha)
  }
}

function pushTri(
  a: MeshArrays,
  p0: V3,
  p1: V3,
  p2: V3,
  n: V3,
  hex: number,
  kind: number,
  phase: number,
  emissive: number,
  alpha: number,
  uvs: readonly (readonly [number, number])[],
): void {
  _c.set(hex)
  const ps = [p0, p1, p2]
  for (let i = 0; i < 3; i++) {
    a.pos.push(ps[i][0], ps[i][1], ps[i][2])
    a.col.push(_c.r, _c.g, _c.b)
    a.nor.push(n[0], n[1], n[2])
    a.uv.push(uvs[i][0], uvs[i][1])
    a.kind.push(kind)
    a.phase.push(phase)
    a.data.push(emissive, alpha)
  }
}

function arraysToGeo(a: MeshArrays, withKindUv: boolean): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(a.pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(a.nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(a.col, 3))
  g.setAttribute('aData', new THREE.Float32BufferAttribute(a.data, 2))
  if (withKindUv) {
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(a.kind, 1))
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(a.uv, 2))
    g.setAttribute('aPhase', new THREE.Float32BufferAttribute(a.phase, 1))
  }
  g.computeBoundingSphere()
  return g
}

// ── 光影特质层（fx，1 DC） ──────────────────────────────────────────────────

interface FxBuilt {
  readonly geo: THREE.BufferGeometry
  readonly chordA: V3
  readonly chordB: V3
}

function buildFx(g: TowerGeom, baseY: number, anchor: V3, mobile: boolean): FxBuilt {
  const a = newArrays()
  // kind 0：63 m 悬空透明玻璃绝壁板（宽 1.65 × 长 2.0）
  const gy = g.ty + 0.18
  pushQuad(
    a,
    towerToWorld(baseY, -0.825, gy, g.tz + 5.05),
    towerToWorld(baseY, 0.825, gy, g.tz + 5.05),
    towerToWorld(baseY, 0.825, gy, g.tz + 7.05),
    towerToWorld(baseY, -0.825, gy, g.tz + 7.05),
    [0, 1, 0],
    0x9fd8e8,
    0,
    0,
    0,
    1,
  )
  // kind 1：湖心勇者靶心同心涟漪光纹坛（半径 5.8）
  const seg = mobile ? 12 : 24
  const ty = WATER_Y + 0.08
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * TAU
    const a1 = ((i + 1) / seg) * TAU
    pushTri(
      a,
      [anchor[0], ty, anchor[2]],
      [anchor[0] + Math.cos(a1) * 5.8, ty, anchor[2] + Math.sin(a1) * 5.8],
      [anchor[0] + Math.cos(a0) * 5.8, ty, anchor[2] + Math.sin(a0) * 5.8],
      [0, 1, 0],
      CREAM,
      1,
      0,
      0,
      1,
      [
        [0.5, 0.5],
        [0.5 + Math.cos(a1) * 0.5, 0.5 + Math.sin(a1) * 0.5],
        [0.5 + Math.cos(a0) * 0.5, 0.5 + Math.sin(a0) * 0.5],
      ],
    )
  }
  // kind 2：塔身暖琥珀追光体积光束（2 道交叉 quad 锥柱）
  const up = V(0, 1, 0)
  for (const e of [-1, 1]) {
    const b0 = V(...towerToWorld(baseY, e * 4.6, 0.15, -2.5))
    const b1 = V(...towerToWorld(baseY, e * 2.4, g.ty + 3.4, g.tz + 2))
    const dir = b1.clone().sub(b0).normalize()
    const s1 = new THREE.Vector3().crossVectors(dir, up).normalize()
    const s2 = new THREE.Vector3().crossVectors(dir, s1).normalize()
    for (const sv of [s1, s2]) {
      const w0 = 0.35
      const w1 = 2.3
      pushQuad(
        a,
        [b0.x - sv.x * w0, b0.y - sv.y * w0, b0.z - sv.z * w0],
        [b0.x + sv.x * w0, b0.y + sv.y * w0, b0.z + sv.z * w0],
        [b1.x + sv.x * w1, b1.y + sv.y * w1, b1.z + sv.z * w1],
        [b1.x - sv.x * w1, b1.y - sv.y * w1, b1.z - sv.z * w1],
        [sv.x, sv.y, sv.z],
        AMBER,
        2,
        e > 0 ? 0.3 : 0.7,
        0,
        1,
      )
    }
  }
  // kind 3：敲钟窜顶声波金环（垂直主弦 64° 斜轨，顶点着色器沿 uTowerA→uTowerB 平移）
  const chordA = towerToWorld(baseY, 0, 0.5, 0.8)
  const chordB = towerToWorld(baseY, 0, g.ty + 2.4, g.tz + 2.0)
  const nrm = V(chordB[0] - chordA[0], chordB[1] - chordA[1], chordB[2] - chordA[2]).normalize()
  const uu = new THREE.Vector3().crossVectors(nrm, up).normalize()
  const vv = new THREE.Vector3().crossVectors(nrm, uu).normalize()
  const wseg = mobile ? 10 : 16
  const pt = (ang: number, r: number): V3 => [
    uu.x * Math.cos(ang) * r + vv.x * Math.sin(ang) * r,
    uu.y * Math.cos(ang) * r + vv.y * Math.sin(ang) * r,
    uu.z * Math.cos(ang) * r + vv.z * Math.sin(ang) * r,
  ]
  for (let i = 0; i < wseg; i++) {
    const a0 = (i / wseg) * TAU
    const a1 = ((i + 1) / wseg) * TAU
    pushQuad(a, pt(a0, 2.1), pt(a1, 2.1), pt(a1, 3.5), pt(a0, 3.5), [nrm.x, nrm.y, nrm.z], GOLD, 3, 0, 0, 1, [
      [i / wseg, 0],
      [(i + 1) / wseg, 0],
      [(i + 1) / wseg, 1],
      [i / wseg, 1],
    ])
  }
  // kind 4：塔顶 4 面迎风南洋丝绸旌旗（朱红嵌金边，顶点随风翻飞）
  const fnu = mobile ? 3 : 5
  const fnv = mobile ? 1 : 2
  const flagN: V3 = [SIN_RY, 0, COS_RY]
  let fi = 0
  for (const px of [-2.4, 2.4]) {
    for (const pz of [g.tz - 1, g.tz + 4.9]) {
      const e = px > 0 ? 1 : -1
      for (let iu = 0; iu < fnu; iu++) {
        for (let iv = 0; iv < fnv; iv++) {
          const u0 = iu / fnu
          const u1 = (iu + 1) / fnu
          const v0 = iv / fnv
          const v1 = (iv + 1) / fnv
          const fp = (u: number, v: number): V3 => towerToWorld(baseY, px + e * u * 0.95, g.ty + 2.75 - v * 0.55, pz)
          pushQuad(a, fp(u0, v0), fp(u1, v0), fp(u1, v1), fp(u0, v1), flagN, RED, 4, fi * 0.25, 0, 1, [
            [u0, v0],
            [u1, v0],
            [u1, v1],
            [u0, v1],
          ])
        }
      }
      fi++
    }
  }
  return {geo: arraysToGeo(a, true), chordA, chordB}
}

function fxMaterial(chordA: V3, chordB: V3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {
      uTime: {value: 0},
      uNight: {value: 0},
      uCrack: {value: 0},
      uWaterGlow: {value: 0},
      uBellWave: {value: 0},
      uVipShow: {value: 0},
      uTowerA: {value: new THREE.Vector3(...chordA)},
      uTowerB: {value: new THREE.Vector3(...chordB)},
      uMldClearP: CAM_CLEAR.uMldClearP,
      uMldClearF: CAM_CLEAR.uMldClearF,
    },
    vertexShader: /* glsl */ `
      attribute float aKind;
      attribute vec2 aUv;
      attribute float aPhase;
      uniform float uTime, uBellWave;
      uniform vec3 uTowerA, uTowerB;
      varying vec3 vColor;
      varying float vKind;
      varying vec2 vUv;
      varying float vPhase;
      varying vec3 vW;
      varying vec3 vN;
      void main() {
        vColor = color;
        vKind = aKind;
        vUv = aUv;
        vPhase = aPhase;
        vec3 p = position;
        if (aKind > 3.5) {
          float w = sin(uTime * 4.2 + aUv.x * 7.0 + aPhase * 6.28) * 0.13 + sin(uTime * 7.3 + aUv.x * 3.0 + aPhase * 9.0) * 0.05;
          p += normal * w * aUv.x;
        } else if (aKind > 2.5) {
          p += mix(uTowerA, uTowerB, clamp(uBellWave, 0.0, 1.0));
        }
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uNight, uCrack, uWaterGlow, uBellWave, uVipShow;
      varying vec3 vColor;
      varying float vKind;
      varying vec2 vUv;
      varying float vPhase;
      varying vec3 vW;
      varying vec3 vN;
      ${CAM_CLEAR_GLSL}
      void main() {
        if (mldClearCut(vW)) discard;
        vec3 c = vec3(0.0);
        float a = 0.0;
        if (vKind < 0.5) {
          // 玻璃绝壁：菲涅尔边缘 + 金属刻度线 + 蜘蛛网应力裂纹
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(1.0 - abs(dot(V, vN)), 2.2);
          float ticks = smoothstep(0.02, 0.0, abs(fract(vUv.y * 8.0) - 0.5) - 0.46) * 0.35;
          float edge = smoothstep(0.06, 0.0, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
          vec2 q = vUv - vec2(0.5, 0.62);
          float r = length(q);
          float ang = atan(q.y, q.x);
          float spokes = smoothstep(0.06, 0.0, abs(sin(ang * 5.0 + sin(ang * 3.0) * 0.8)) * max(r, 0.02)) * smoothstep(0.5, 0.05, r);
          float arcs = smoothstep(0.03, 0.0, abs(fract(r * 6.0 + sin(ang * 4.0) * 0.15) - 0.5) - 0.42) * smoothstep(0.55, 0.1, r);
          float crack = (spokes + arcs) * uCrack;
          c = vec3(0.55, 0.85, 0.95) * (fres * 0.5 + edge * 0.4 + ticks) + vec3(0.9, 0.97, 1.0) * crack * 0.9;
          a = fres * 0.32 + edge * 0.3 + ticks * 0.25 + crack * 0.65 + 0.035;
        } else if (vKind < 1.5) {
          // 勇者靶心：珊瑚青外环 / 鎏金中环 / 朱砂金芯 + 动态扩散水纹
          vec2 q = vUv * 2.0 - 1.0;
          float r = length(q);
          float wave = fract(r * 3.0 - uTime * 0.48);
          float ring = smoothstep(0.16, 0.0, abs(wave - 0.5) - 0.28);
          vec3 zone = r > 0.66 ? vec3(0.20, 0.76, 0.66) : r > 0.32 ? vec3(0.96, 0.74, 0.24) : vec3(0.92, 0.30, 0.16);
          float core = smoothstep(0.24, 0.0, r);
          float pulse = 0.78 + 0.45 * uWaterGlow * (0.65 + 0.35 * sin(uTime * 9.0));
          c = zone * (ring * 1.05 + core * 1.4) * pulse;
          a = clamp((ring * 0.68 + core * 0.85) * smoothstep(1.0, 0.86, r) * pulse, 0.0, 0.94);
        } else if (vKind < 2.5) {
          // 暖琥珀追光：仅夜 / 至尊秀显形，柔和边缘淡出
          float fall = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.52, vUv.y);
          float across = pow(1.0 - abs(vUv.x * 2.0 - 1.0), 1.6);
          float show = max(uNight * 0.64, uVipShow * 0.92);
          c = vColor * across * fall * show * 1.45;
          a = across * fall * show * 0.56;
        } else if (vKind < 3.5) {
          // 窜顶声波金环：沿 64° 斜轨冲上塔顶再弹回
          float gate = sin(3.14159 * clamp(uBellWave, 0.0, 1.0));
          float band = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
          c = vColor * (1.1 + 0.45 * sin(uTime * 14.0 + vUv.x * 24.0)) * gate * 1.7;
          a = clamp(band * gate * 0.94, 0.0, 0.96);
        } else {
          // 丝绸旌旗：朱红嵌金边
          float border = clamp(step(vUv.y, 0.14) + step(0.86, vUv.y) + step(0.9, vUv.x), 0.0, 1.0);
          vec3 cloth = mix(vColor, vec3(0.91, 0.67, 0.22), border);
          float shade = 0.75 + 0.25 * sin(uTime * 4.2 + vUv.x * 7.0 + vPhase * 6.28);
          c = cloth * shade * (0.8 + 0.35 * uNight);
          a = 0.92;
        }
        if (a < 0.004) discard;
        gl_FragColor = vec4(c * a, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

// ── 乘坐动态层（ride，1 DC，仅乘坐段 visible） ──────────────────────────────

interface RideChunk {
  readonly start: number
  readonly count: number
  readonly base: Float32Array
}

interface RideBuilt {
  readonly geo: THREE.BufferGeometry
  readonly rings: readonly RideChunk[]
  readonly orbs: readonly RideChunk[]
  readonly rope: RideChunk
  readonly crown: RideChunk
  readonly ripple: RideChunk
  readonly ropeSegs: number
  readonly ropeSides: number
}

function chunkOf(a: MeshArrays, start: number): RideChunk {
  const count = a.pos.length / 3 - start
  return {start, count, base: new Float32Array(a.pos.slice(start * 3))}
}

/** 雕花金属环（光滑多段切面）+ 内圈暖金流光火环 + 4 枚金羽箭头（局部原点居中）。 */
function buildRingGeo(a: MeshArrays, seg: number): void {
  const R = 1.45
  const w = 0.085
  const h = 0.065
  const P = (ang: number, r: number, y: number): V3 => [Math.cos(ang) * r, y, Math.sin(ang) * r]
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * TAU
    const a1 = ((i + 1) / seg) * TAU
    const mid = (a0 + a1) / 2
    const nOut: V3 = [Math.cos(mid), 0, Math.sin(mid)]
    const carve = i % 3 === 0
    pushQuad(
      a,
      P(a0, R - w, h),
      P(a0, R + w, h),
      P(a1, R + w, h),
      P(a1, R - w, h),
      [0, 1, 0],
      carve ? EMBER : GOLD,
      0,
      0,
      0.32,
      1,
    )
    pushQuad(
      a,
      P(a0, R + w, -h),
      P(a1, R + w, -h),
      P(a1, R + w, h),
      P(a0, R + w, h),
      nOut,
      carve ? COPPER_D : COPPER,
      0,
      0,
      0.24,
      1,
    )
    pushQuad(
      a,
      P(a0, 1.02, 0),
      P(a0, 1.35, 0),
      P(a1, 1.35, 0),
      P(a1, 1.02, 0),
      [0, 1, 0],
      i % 2 ? EMBER : AMBER,
      0,
      0,
      0.82,
      0.78,
    )
  }
  for (let q = 0; q < 4; q++) {
    const ang = (q / 4) * TAU + Math.PI / 4
    const ca = Math.cos(ang)
    const sa = Math.sin(ang)
    const tip: V3 = [ca * 0.94, 0, sa * 0.94]
    const tail: V3 = [ca * 1.28, 0, sa * 1.28]
    const l: V3 = [ca * 1.11 - sa * 0.085, 0, sa * 1.11 + ca * 0.085]
    const r: V3 = [ca * 1.11 + sa * 0.085, 0, sa * 1.11 - ca * 0.085]
    pushQuad(a, tip, l, tail, r, [0, 1, 0], BULB, 0, 0, 0.92, 0.92)
  }
}

/** 手工双六棱锥金贝（绝不使用 OctahedronGeometry）。 */
function buildOrbGeo(a: MeshArrays): void {
  const r = 0.14
  const hh = 0.24
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * TAU
    const a1 = ((i + 1) / 6) * TAU
    const p0: V3 = [Math.cos(a0) * r, 0, Math.sin(a0) * r]
    const p1: V3 = [Math.cos(a1) * r, 0, Math.sin(a1) * r]
    const mid = (a0 + a1) / 2
    const n: V3 = [Math.cos(mid), 0.5, Math.sin(mid)]
    const col = i % 2 ? GOLD : CREAM
    pushTri(a, [0, hh, 0], p0, p1, n, col, 0, 0, 1.2, 1, [
      [0.5, 1],
      [0, 0],
      [1, 0],
    ])
    pushTri(a, [0, -hh, 0], p1, p0, [n[0], -0.5, n[2]], col, 0, 0, 1.2, 1, [
      [0.5, 0],
      [1, 1],
      [0, 1],
    ])
  }
}

function buildRide(mobile: boolean): RideBuilt {
  const a = newArrays()
  const ringSeg = mobile ? 12 : 22
  const rings: RideChunk[] = []
  for (let i = 0; i < 5; i++) {
    const start = a.pos.length / 3
    buildRingGeo(a, ringSeg)
    rings.push(chunkOf(a, start))
  }
  const orbs: RideChunk[] = []
  for (let i = 0; i < 6; i++) {
    const start = a.pos.length / 3
    buildOrbGeo(a)
    orbs.push(chunkOf(a, start))
  }
  // 弹性主绳：8 段（移动 6 段）可弯折筒，逐帧重写世界顶点
  const ropeSegs = mobile ? 6 : 8
  const ropeSides = mobile ? 3 : 4
  const ropeStart = a.pos.length / 3
  const z0: V3 = [0, 0, 0]
  for (let j = 0; j < ropeSegs; j++) {
    for (let s = 0; s < ropeSides; s++) {
      pushQuad(a, z0, z0, z0, z0, [0, 1, 0], COPPER_D, 0, 0, 0, 1)
    }
  }
  const rope = chunkOf(a, ropeStart)
  // 黄金碧涛双层水冠幕墙（单位高 1，逐帧缩放至 8 m）+ 外扩波纹环
  const crownStart = a.pos.length / 3
  const fan = mobile ? 10 : 16
  for (let i = 0; i < fan; i++) {
    const a0 = (i / fan) * TAU
    const a1 = ((i + 0.92) / fan) * TAU
    const mid = (a0 + a1) / 2
    const nrm: V3 = [Math.cos(mid), 0.35, Math.sin(mid)]
    // 外层碧涛水幕（弧形外展）
    pushQuad(
      a,
      [Math.cos(a0) * 0.9, 0, Math.sin(a0) * 0.9],
      [Math.cos(a1) * 0.9, 0, Math.sin(a1) * 0.9],
      [Math.cos(a1) * 3.1, 0.72, Math.sin(a1) * 3.1],
      [Math.cos(a0) * 3.1, 0.72, Math.sin(a0) * 3.1],
      nrm,
      i % 2 ? MINT : CREAM,
      0,
      0,
      0.55,
      0,
    )
    // 内层尖锐飞溅金冠波峰
    pushTri(
      a,
      [Math.cos(a0) * 0.6, 0.18, Math.sin(a0) * 0.6],
      [Math.cos(a1) * 0.6, 0.18, Math.sin(a1) * 0.6],
      [Math.cos(mid) * 2.2, 1.08, Math.sin(mid) * 2.2],
      nrm,
      i % 2 ? GOLD : BULB,
      0,
      0,
      0.72,
      0,
      [
        [0, 0],
        [1, 0],
        [0.5, 1],
      ],
    )
  }
  const crown = chunkOf(a, crownStart)
  const rippleStart = a.pos.length / 3
  const rseg = mobile ? 10 : 16
  for (let i = 0; i < rseg; i++) {
    const a0 = (i / rseg) * TAU
    const a1 = ((i + 1) / rseg) * TAU
    pushQuad(
      a,
      [Math.cos(a0), 0, Math.sin(a0)],
      [Math.cos(a1), 0, Math.sin(a1)],
      [Math.cos(a1) * 1.18, 0, Math.sin(a1) * 1.18],
      [Math.cos(a0) * 1.18, 0, Math.sin(a0) * 1.18],
      [0, 1, 0],
      CREAM,
      0,
      0,
      1.1,
      0,
    )
  }
  const ripple = chunkOf(a, rippleStart)
  const geo = arraysToGeo(a, false)
  const P = geo.attributes.position as THREE.BufferAttribute
  P.setUsage(THREE.DynamicDrawUsage)
  ;(geo.attributes.color as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
  ;(geo.attributes.aData as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
  return {geo, rings, orbs, rope, crown, ripple, ropeSegs, ropeSides}
}

function rideMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uMldClearP: CAM_CLEAR.uMldClearP,
      uMldClearF: CAM_CLEAR.uMldClearF,
    },
    vertexShader: /* glsl */ `
      attribute vec2 aData;
      varying vec3 vColor;
      varying vec2 vData;
      varying vec3 vN;
      varying vec3 vW;
      void main() {
        vColor = color;
        vData = aData;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying vec2 vData;
      varying vec3 vN;
      varying vec3 vW;
      ${CAM_CLEAR_GLSL}
      void main() {
        if (vData.y < 0.004) discard;
        if (mldClearCut(vW)) discard;
        // 贴脸淡出：避免主绳或火环边缘在离镜头 <1.5m 时变死黑粗柱
        float camFade = smoothstep(1.15, 2.75, length(cameraPosition - vW));
        float a = vData.y * camFade;
        if (a < 0.004) discard;
        float lit = 0.62 + 0.38 * abs(dot(normalize(vN), normalize(vec3(0.4, 0.8, 0.3))));
        vec3 c = vColor * (lit + vData.x);
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

// ── GPU 粒子（1 DC Points，5 种锐利形态） ───────────────────────────────────

const SHAPE_EMBER = 0
const SHAPE_STREAK = 1
const SHAPE_DROP = 2
const SHAPE_CONFETTI = 3
const SHAPE_STAR = 4

interface ParticleSys {
  readonly points: THREE.Points
  readonly geo: THREE.BufferGeometry
  readonly material: THREE.ShaderMaterial
  readonly n: number
  readonly pos: Float32Array
  readonly vel: Float32Array
  readonly life: Float32Array
  readonly maxLife: Float32Array
  readonly grav: Float32Array
  readonly fade: Float32Array
  readonly col: Float32Array
  readonly size: Float32Array
  readonly shape: Float32Array
  cursor: number
}

function createParticles(n: number): ParticleSys {
  const pos = new Float32Array(n * 3)
  const vel = new Float32Array(n * 3)
  const life = new Float32Array(n)
  const maxLife = new Float32Array(n)
  const grav = new Float32Array(n)
  const fade = new Float32Array(n)
  const col = new Float32Array(n * 3)
  const size = new Float32Array(n)
  const shape = new Float32Array(n)
  const geo = new THREE.BufferGeometry()
  const pa = new THREE.BufferAttribute(pos, 3)
  pa.setUsage(THREE.DynamicDrawUsage)
  const fa = new THREE.BufferAttribute(fade, 1)
  fa.setUsage(THREE.DynamicDrawUsage)
  const ca = new THREE.BufferAttribute(col, 3)
  ca.setUsage(THREE.DynamicDrawUsage)
  const sa = new THREE.BufferAttribute(size, 1)
  sa.setUsage(THREE.DynamicDrawUsage)
  const sha = new THREE.BufferAttribute(shape, 1)
  sha.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', pa)
  geo.setAttribute('aFade', fa)
  geo.setAttribute('aColor', ca)
  geo.setAttribute('aSize', sa)
  geo.setAttribute('aShape', sha)
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {uScale: {value: 460}},
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aShape;
      attribute float aFade;
      uniform float uScale;
      varying vec3 vC;
      varying float vS;
      varying float vF;
      void main() {
        vC = aColor;
        vS = aShape;
        vF = aFade;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // 严格限幅 26px，避免贴脸爆成大号肥皂泡或死白光斑
        gl_PointSize = clamp(aSize * uScale / max(1.6, -mv.z), 1.5, 26.0);
        if (aFade <= 0.001 || -mv.z < 1.2) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC;
      varying float vS;
      varying float vF;
      void main() {
        if (vF <= 0.001) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        float a = 0.0;
        vec3 c = vC;
        if (vS < 0.5) {
          // 火焰火星：锐利亮核 + 克制柔晕
          if (r2 > 1.0) discard;
          a = exp(-r2 * 8.0) * 0.85 + exp(-r2 * 2.8) * 0.22;
        } else if (vS < 1.5) {
          // 极速风切流光丝：细锐竖向光丝
          a = smoothstep(0.18, 0.02, abs(p.x)) * smoothstep(1.0, 0.45, abs(p.y)) * 0.85;
          c *= 1.1;
        } else if (vS < 2.5) {
          // 锐利飞溅水丝水滴（细长水滴形，绝非圆胖肥皂泡）
          vec2 q = vec2(p.x * 2.1, p.y);
          float d2 = dot(q, q);
          if (d2 > 1.0) discard;
          float body = smoothstep(1.0, 0.35, d2);
          float spec = exp(-dot(q - vec2(-0.22, 0.32), q - vec2(-0.22, 0.32)) * 18.0);
          c = mix(vC, vec3(1.0), spec * 0.65);
          a = body * 0.78 + spec * 0.3;
        } else if (vS < 3.5) {
          // 庆典菱形金彩片：锐边菱形 + 明暗翻面
          float d = abs(p.x) + abs(p.y);
          a = smoothstep(1.0, 0.78, d) * 0.88;
          c *= p.x > 0.0 ? 1.15 : 0.72;
        } else {
          // 礼花星芒：四芒锐星 + 亮核
          float cross = min(abs(p.x), abs(p.y));
          a = (smoothstep(0.14, 0.02, cross) * smoothstep(1.0, 0.15, length(p)) + exp(-r2 * 11.0) * 0.7) * 0.9;
        }
        a *= vF;
        if (a < 0.004) discard;
        gl_FragColor = vec4(c * a, a);
        #include <colorspace_fragment>
      }`,
  })
  const points = new THREE.Points(geo, material)
  points.frustumCulled = false
  points.renderOrder = 6
  return {points, geo, material, n, pos, vel, life, maxLife, grav, fade, col, size, shape, cursor: 0}
}

// ── 场景装配 ────────────────────────────────────────────────────────────────

export function createBungeeScene(ctx: ModCtx, spots: BungeeSceneSpots): BungeeScene {
  const mobile = ctx.tier === 'mobile'
  const baseY = bungeeLive.baseY !== 0 ? bungeeLive.baseY : groundHeight(TOWER_FX, TOWER_FZ)
  const g = computeTowerGeom(baseY)
  const anchor = dropAnchorWorld(baseY).anchor
  const own: MldObstacle[] = []

  // ① 静态高定建筑
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const towerK = k.at(TOWER_FX, baseY, TOWER_FZ, BG_RY)
  drawCrown(towerK, g, mobile)
  for (const s of spots.shades) drawShade(k, s, mobile)
  const tikiTops: V3[] = []
  const nTiki = mobile ? 2 : 4
  for (let i = 0; i < nTiki; i++) {
    const ang = (i / nTiki) * TAU + Math.PI / 4
    const wx = anchor[0] + Math.sin(ang) * 6.2
    const wz = anchor[2] + Math.cos(ang) * 6.2
    drawTiki(k, wx, wz, Math.atan2(anchor[0] - wx, anchor[2] - wz), mobile)
    tikiTops.push([wx, WATER_Y + 1.85, wz])
  }
  let photoM: THREE.Matrix4 | null = null
  if (spots.photo) {
    drawPhoto(k, spots.photo, mobile)
    photoM = new THREE.Matrix4()
      .makeTranslation(spots.photo.x, groundHeight(spots.photo.x, spots.photo.z), spots.photo.z)
      .multiply(new THREE.Matrix4().makeRotationY(spots.photo.ry))
  }
  let bellRange: readonly [number, number] = [0, 0]
  let bellM: THREE.Matrix4 | null = null
  let bellInv: THREE.Matrix4 | null = null
  if (spots.bell) {
    bellRange = drawBell(k, spots.bell, mobile)
    bellM = new THREE.Matrix4()
      .makeTranslation(spots.bell.x, groundHeight(spots.bell.x, spots.bell.z), spots.bell.z)
      .multiply(new THREE.Matrix4().makeRotationY(spots.bell.ry))
    bellInv = bellM.clone().invert()
  }
  // 碰撞体：遮阳双柱 / 铜钟架 / 冲印吧（同原版安全尺度不挡路）
  for (const s of spots.shades) {
    const ax = Math.cos(s.ry)
    const az = -Math.sin(s.ry)
    for (const e of [-1, 1])
      own.push({kind: 'circle', x: s.x + ax * 1.35 * e, z: s.z + az * 1.35 * e, r: 0.16, label: MOD_LABEL})
  }
  if (spots.bell) own.push({kind: 'circle', x: spots.bell.x, z: spots.bell.z, r: 0.5, label: MOD_LABEL})
  if (spots.photo)
    own.push({kind: 'box', x: spots.photo.x, z: spots.photo.z, hw: 1.1, hd: 0.8, rot: spots.photo.ry, label: MOD_LABEL})

  const group = new THREE.Group()
  group.name = 'mld-pp-bungee-scene'

  const archGeo = bucket.build()
  let archMesh: THREE.Mesh | null = null
  const bellBase =
    archGeo && bellRange[1] > bellRange[0]
      ? (archGeo.attributes.position.array as Float32Array).slice(bellRange[0] * 3, bellRange[1] * 3)
      : null
  if (archGeo) {
    if (bellBase) (archGeo.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    archMesh = new THREE.Mesh(archGeo, ctx.toon.slot('cutout', archGeo))
    archMesh.name = 'mld-pp-bungee-arch'
    archMesh.matrixAutoUpdate = false
    archMesh.castShadow = false
    group.add(archMesh)
  }

  // ② 光影特质层
  const fx = buildFx(g, baseY, anchor, mobile)
  const fxMat = fxMaterial(fx.chordA, fx.chordB)
  const fxMesh = new THREE.Mesh(fx.geo, fxMat)
  fxMesh.name = 'mld-pp-bungee-fx'
  fxMesh.matrixAutoUpdate = false
  fxMesh.renderOrder = 5
  fxMesh.frustumCulled = false
  group.add(fxMesh)

  // ③ 乘坐动态层
  const ride = buildRide(mobile)
  const rideMat = rideMaterial()
  const rideMesh = new THREE.Mesh(ride.geo, rideMat)
  rideMesh.name = 'mld-pp-bungee-ride'
  rideMesh.matrixAutoUpdate = false
  rideMesh.renderOrder = 5
  rideMesh.frustumCulled = false
  rideMesh.visible = false
  group.add(rideMesh)

  // ④ GPU 粒子
  const ps = createParticles(mobile ? 140 : 320)
  ps.points.name = 'mld-pp-bungee-particles'
  group.add(ps.points)

  // ⑤ 实时海报（setBoothPoster 后显形）
  let posterMesh: THREE.Mesh | null = null
  let posterTex: THREE.CanvasTexture | null = null
  if (photoM) {
    const pm = new THREE.MeshBasicMaterial({toneMapped: false})
    posterMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.16, 0.82), pm)
    posterMesh.name = 'mld-pp-bungee-poster'
    posterMesh.matrixAutoUpdate = false
    posterMesh.matrix.copy(photoM).multiply(new THREE.Matrix4().makeTranslation(0, 1.5, -0.53))
    posterMesh.matrixWorldNeedsUpdate = true
    posterMesh.visible = false
    group.add(posterMesh)
  }

  // ── 逐帧状态 ──
  const ringHitAt = new Float64Array(5).fill(-1)
  const orbTakenAt = new Float64Array(6).fill(-1)
  let kissPos: V3 | null = null
  let lastBellAmp = 0
  let crackCur = 0
  let emberAcc = 0
  let windAcc = 0
  let trailAcc = 0
  const crownWorld = towerToWorld(baseY, 0, g.ty + 3.6, g.tz + 2)
  const hangWorld = towerToWorld(baseY, 0, g.hangY, g.hangZ)
  const _m = new THREE.Matrix4()
  const _m2 = new THREE.Matrix4()
  const _m3 = new THREE.Matrix4()
  const _v = new THREE.Vector3()
  const _v2 = new THREE.Vector3()
  const _v3 = new THREE.Vector3()
  const _cA = new THREE.Vector3()
  const _cB = new THREE.Vector3()
  const _col = new THREE.Color()
  const _col2 = new THREE.Color()
  const _col3 = new THREE.Color()

  const spawn = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    lifeS: number,
    size: number,
    shape: number,
    hex: number,
    grav: number,
  ): void => {
    let idx = -1
    for (let s = 0; s < ps.n; s++) {
      const i = (ps.cursor + s) % ps.n
      if (ps.life[i] <= 0) {
        idx = i
        break
      }
    }
    if (idx < 0) idx = ps.cursor
    ps.cursor = (idx + 1) % ps.n
    ps.pos[idx * 3] = x
    ps.pos[idx * 3 + 1] = y
    ps.pos[idx * 3 + 2] = z
    ps.vel[idx * 3] = vx
    ps.vel[idx * 3 + 1] = vy
    ps.vel[idx * 3 + 2] = vz
    ps.life[idx] = lifeS
    ps.maxLife[idx] = lifeS
    ps.grav[idx] = grav
    ps.size[idx] = size
    ps.shape[idx] = shape
    _col.set(hex)
    ps.col[idx * 3] = _col.r
    ps.col[idx * 3 + 1] = _col.g
    ps.col[idx * 3 + 2] = _col.b
  }

  const writeBell = (amp: number): void => {
    if (!archGeo || !bellBase || !bellM || !bellInv) return
    const P = archGeo.attributes.position as THREE.BufferAttribute
    const arr = P.array as Float32Array
    _m.copy(bellM)
      .multiply(_m2.makeTranslation(0, 2.3, 0))
      .multiply(_m3.makeRotationX(amp * 1.1))
      .multiply(_m2.makeTranslation(0, -2.3, 0))
      .multiply(bellInv)
    for (let i = 0; i < bellRange[1] - bellRange[0]; i++) {
      _v.set(bellBase[i * 3], bellBase[i * 3 + 1], bellBase[i * 3 + 2]).applyMatrix4(_m)
      arr[(bellRange[0] + i) * 3] = _v.x
      arr[(bellRange[0] + i) * 3 + 1] = _v.y
      arr[(bellRange[0] + i) * 3 + 2] = _v.z
    }
    P.clearUpdateRanges()
    P.addUpdateRange(bellRange[0] * 3, (bellRange[1] - bellRange[0]) * 3)
    P.needsUpdate = true
  }

  const writeChunk = (chunk: RideChunk, m: THREE.Matrix4, emissive: number, alpha: number): void => {
    const P = ride.geo.attributes.position as THREE.BufferAttribute
    const D = ride.geo.attributes.aData as THREE.BufferAttribute
    const pa = P.array as Float32Array
    const da = D.array as Float32Array
    for (let i = 0; i < chunk.count; i++) {
      _v.set(chunk.base[i * 3], chunk.base[i * 3 + 1], chunk.base[i * 3 + 2]).applyMatrix4(m)
      pa[(chunk.start + i) * 3] = _v.x
      pa[(chunk.start + i) * 3 + 1] = _v.y
      pa[(chunk.start + i) * 3 + 2] = _v.z
      da[(chunk.start + i) * 2] = emissive
      da[(chunk.start + i) * 2 + 1] = alpha
    }
  }

  const playerEye = (s: BungeeState): V3 => {
    if (s.phase === 'ledge') return towerToWorld(baseY, 0, g.deckY + 1.62, g.hangZ - 0.35 + s.pulsePos * 0.16)
    const [ox, oz] = rotXZ(s.latX, s.latZ)
    return [anchor[0] + ox, Math.max(WATER_Y + 0.25, anchor[1] - s.depthM), anchor[2] + oz]
  }

  const updateRide = (t: number, s: BungeeState, kissAge: number): void => {
    // 5 座雕铜火环
    for (let i = 0; i < ride.rings.length; i++) {
      const rs = s.rings[i]
      const chunk = ride.rings[i]
      if (!rs) {
        writeChunk(chunk, _m.makeScale(0, 0, 0), 0, 0)
        continue
      }
      if (rs.hit && ringHitAt[i] < 0) ringHitAt[i] = t
      const age = ringHitAt[i] >= 0 ? t - ringHitAt[i] : 0
      const scale = rs.hit ? 1 + age * 2 : 1
      const alpha = rs.hit ? clamp(1 - age / 0.5, 0, 1) : 1
      const emissive = rs.hit ? 0.25 + 3 * clamp(1 - age / 0.3, 0, 1) : 0.25
      const [ox, oz] = rotXZ(rs.x, rs.z)
      _m.makeTranslation(anchor[0] + ox, anchor[1] - rs.depthM, anchor[2] + oz)
      _m.multiply(_m2.makeRotationY(t * 0.5 + i * 1.3))
      _m.multiply(_m2.makeScale(scale, scale, scale))
      writeChunk(chunk, _m, emissive, alpha)
    }
    // 6 颗回弹金贝
    for (let i = 0; i < ride.orbs.length; i++) {
      const os = s.orbs[i]
      const chunk = ride.orbs[i]
      if (!os) {
        writeChunk(chunk, _m.makeScale(0, 0, 0), 0, 0)
        continue
      }
      if (os.taken && orbTakenAt[i] < 0) orbTakenAt[i] = t
      const age = orbTakenAt[i] >= 0 ? t - orbTakenAt[i] : 0
      const scale = os.taken ? clamp(1 - age * 3, 0, 1) : 1
      const [ox, oz] = rotXZ(os.x, os.z)
      _m.makeTranslation(anchor[0] + ox, anchor[1] - os.depthM + 0.15 * Math.sin(t * 2 + i * 1.7), anchor[2] + oz)
      _m.multiply(_m2.makeRotationY(t * 1.2 + i))
      _m.multiply(_m2.makeScale(scale, scale, scale))
      writeChunk(chunk, _m, 1.2, scale > 0 ? 1 : 0)
    }
    // 熔金绞合弹性主绳：挂点 → 玩家脚下，随 tension 变色发光
    const eye = playerEye(s)
    const foot: V3 = [eye[0], eye[1] - 1.55, eye[2]]
    const P = ride.geo.attributes.position as THREE.BufferAttribute
    const C = ride.geo.attributes.color as THREE.BufferAttribute
    const D = ride.geo.attributes.aData as THREE.BufferAttribute
    const pa = P.array as Float32Array
    const ca = C.array as Float32Array
    const da = D.array as Float32Array
    const tan = _v.set(foot[0] - hangWorld[0], foot[1] - hangWorld[1], foot[2] - hangWorld[2])
    const len = tan.length() || 1
    tan.divideScalar(len)
    const b1 = _v2.set(0, 1, 0).cross(tan)
    if (b1.lengthSq() < 1e-6) b1.set(1, 0, 0)
    b1.normalize()
    const b2 = _v3.crossVectors(tan, b1).normalize()
    const sag = (1 - s.tension) * 0.9
    const ropeAlpha = s.phase === 'skiff' ? clamp(1 - s.skiffU * 2, 0, 1) : 1
    _col.set(GOLD)
    _col2.set(AMBER)
    _col3.set(EMBER)
    _col.lerp(_col2, clamp(s.tension * 1.4, 0, 1))
    if (s.tension > 0.7) _col.lerp(_col3, (s.tension - 0.7) / 0.3)
    const R = 0.036
    const N = ride.ropeSegs
    const S = ride.ropeSides
    const ringPt = (j: number, out: THREE.Vector3): THREE.Vector3 => {
      const u = j / N
      const bow = Math.sin(u * Math.PI) * sag
      return out.set(
        hangWorld[0] + (foot[0] - hangWorld[0]) * u + b1.x * bow * 0.3,
        hangWorld[1] + (foot[1] - hangWorld[1]) * u - bow * 0.5,
        hangWorld[2] + (foot[2] - hangWorld[2]) * u + b1.z * bow * 0.3,
      )
    }
    const cA = _cA
    const cB = _cB
    let vi = ride.rope.start
    for (let j = 0; j < N; j++) {
      ringPt(j, cA)
      ringPt(j + 1, cB)
      for (let sd = 0; sd < S; sd++) {
        const t0 = (sd / S) * TAU
        const t1 = ((sd + 1) / S) * TAU
        const o0x = (b1.x * Math.cos(t0) + b2.x * Math.sin(t0)) * R
        const o0y = (b1.y * Math.cos(t0) + b2.y * Math.sin(t0)) * R
        const o0z = (b1.z * Math.cos(t0) + b2.z * Math.sin(t0)) * R
        const o1x = (b1.x * Math.cos(t1) + b2.x * Math.sin(t1)) * R
        const o1y = (b1.y * Math.cos(t1) + b2.y * Math.sin(t1)) * R
        const o1z = (b1.z * Math.cos(t1) + b2.z * Math.sin(t1)) * R
        const quad = [
          [cA.x + o0x, cA.y + o0y, cA.z + o0z],
          [cA.x + o1x, cA.y + o1y, cA.z + o1z],
          [cB.x + o1x, cB.y + o1y, cB.z + o1z],
          [cB.x + o0x, cB.y + o0y, cB.z + o0z],
        ]
        for (const idx of [0, 1, 2, 0, 2, 3]) {
          pa[vi * 3] = quad[idx][0]
          pa[vi * 3 + 1] = quad[idx][1]
          pa[vi * 3 + 2] = quad[idx][2]
          ca[vi * 3] = _col.r
          ca[vi * 3 + 1] = _col.g
          ca[vi * 3 + 2] = _col.b
          da[vi * 2] = 0.48 + s.tension * 0.55
          da[vi * 2 + 1] = ropeAlpha
          vi++
        }
      }
    }
    // 8 m 黄金水冠冲击波 + 外扩波纹
    const kAge = kissAge >= 0 && kissAge <= 1.6 ? kissAge : -1
    if (kAge >= 0) {
      const u = kAge / 1.6
      const kp = kissPos ?? anchor
      const rise = smooth(Math.min(1, u / 0.3))
      const fall = 1 - smooth(Math.max(0, (u - 0.3) / 0.7))
      const h = Math.max(0.01, 8 * rise * fall)
      const spread = 0.6 + u * 1.6
      _m.makeTranslation(kp[0], WATER_Y, kp[2]).multiply(_m2.makeScale(spread, h, spread))
      writeChunk(ride.crown, _m, 1.3, (1 - u) ** 1.3 * 0.9)
      const rr = 0.8 + u * 6.5
      _m.makeTranslation(kp[0], WATER_Y + 0.06, kp[2]).multiply(_m2.makeScale(rr, 1, rr))
      writeChunk(ride.ripple, _m, 1.1, (1 - u) * 0.7)
    } else {
      writeChunk(ride.crown, _m.makeScale(0, 0, 0), 0, 0)
      writeChunk(ride.ripple, _m.makeScale(0, 0, 0), 0, 0)
    }
    P.needsUpdate = true
    C.needsUpdate = true
    D.needsUpdate = true
  }

  const updateParticles = (dt: number, frame: BungeeSceneFrame): void => {
    const s = frame.state
    const trail = BUNGEE_TRAILS.find(tr => tr.id === frame.trailId) ?? BUNGEE_TRAILS[0]
    // 常态：火盆与塔顶柔和火星
    if (frame.visible) {
      emberAcc += dt * (mobile ? 3 : 6)
      while (emberAcc >= 1) {
        emberAcc -= 1
        const src =
          Math.random() < 0.7 && tikiTops.length ? tikiTops[Math.floor(Math.random() * tikiTops.length)] : crownWorld // rng:visual
        spawn(
          src[0] + (Math.random() - 0.5) * 0.5, // rng:visual
          src[1],
          src[2] + (Math.random() - 0.5) * 0.5, // rng:visual
          (Math.random() - 0.5) * 0.4, // rng:visual
          0.5 + Math.random() * 0.7, // rng:visual
          (Math.random() - 0.5) * 0.4, // rng:visual
          1.5 + Math.random() * 1.3, // rng:visual
          0.4 + Math.random() * 0.5, // rng:visual
          SHAPE_EMBER,
          Math.random() < 0.5 ? AMBER : EMBER, // rng:visual
          -0.15,
        )
      }
    }
    // 乘坐：极速风切丝 + 玩家专属尾焰
    if (frame.riding && s && s.phase !== 'ledge' && s.phase !== 'skiff') {
      const eye = playerEye(s)
      if (s.speedMps > 7) {
        windAcc += dt * Math.min(40, s.speedMps * 1.2)
        while (windAcc >= 1) {
          windAcc -= 1
          spawn(
            eye[0] + (Math.random() - 0.5) * 2.4, // rng:visual
            eye[1] - 1 + Math.random() * 2, // rng:visual
            eye[2] + (Math.random() - 0.5) * 2.4, // rng:visual
            0,
            s.speedMps * 0.55,
            0,
            0.3 + Math.random() * 0.2, // rng:visual
            1.1 + Math.random() * 0.7, // rng:visual
            SHAPE_STREAK,
            trail.colors[2],
            0,
          )
        }
      }
      trailAcc += dt * 24
      while (trailAcc >= 1) {
        trailAcc -= 1
        const ci = Math.floor(Math.random() * 3) // rng:visual
        spawn(
          eye[0] + (Math.random() - 0.5) * 0.5, // rng:visual
          eye[1] - 1.4,
          eye[2] + (Math.random() - 0.5) * 0.5, // rng:visual
          (Math.random() - 0.5) * 0.8, // rng:visual
          -0.4 + Math.random() * 0.8, // rng:visual
          (Math.random() - 0.5) * 0.8, // rng:visual
          0.5 + Math.random() * 0.35, // rng:visual
          0.5 + Math.random() * 0.5, // rng:visual
          Math.random() < 0.3 ? SHAPE_CONFETTI : SHAPE_EMBER, // rng:visual
          trail.colors[ci],
          1.5,
        )
      }
    }
    // 积分
    let any = false
    for (let i = 0; i < ps.n; i++) {
      if (ps.life[i] <= 0) {
        ps.fade[i] = 0
        continue
      }
      ps.life[i] -= dt
      ps.vel[i * 3 + 1] -= ps.grav[i] * dt
      ps.pos[i * 3] += ps.vel[i * 3] * dt
      ps.pos[i * 3 + 1] += ps.vel[i * 3 + 1] * dt
      ps.pos[i * 3 + 2] += ps.vel[i * 3 + 2] * dt
      ps.fade[i] = clamp(ps.life[i] / ps.maxLife[i], 0, 1)
      any = true
    }
    if (any || frame.visible) {
      ;(ps.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true
      ;(ps.geo.attributes.aFade as THREE.BufferAttribute).needsUpdate = true
      ;(ps.geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true
      ;(ps.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true
      ;(ps.geo.attributes.aShape as THREE.BufferAttribute).needsUpdate = true
    }
  }

  const stats = {
    staticTris: archGeo ? archGeo.attributes.position.count / 3 : 0,
    fxTris: fx.geo.attributes.position.count / 3,
    rideTris: ride.geo.attributes.position.count / 3,
    points: ps.n,
  }

  return {
    group,
    ownObstacles: own,
    stats,

    update(dt, t, night, frame) {
      group.visible = frame.visible
      if (!frame.visible) return
      // fx uniforms
      const u = fxMat.uniforms
      u.uTime.value = t
      u.uNight.value = night
      u.uVipShow.value = frame.vipShow ? 1 : 0
      const tier = bungeeTier(frame.tierId)
      const crackTarget =
        tier.glassCrack && frame.riding && frame.state ? clamp(0.25 + 0.75 * frame.state.tension, 0, 1) : 0
      crackCur += (crackTarget - crackCur) * Math.min(1, dt * 5)
      u.uCrack.value = crackCur
      u.uWaterGlow.value = frame.state?.waterSweet ?? 0
      const ba = frame.bellAge
      u.uBellWave.value = ba >= 0 && ba < 2.4 ? (ba < 1.2 ? ba / 1.2 : 1 - (ba - 1.2) / 1.2) : 0
      // 铜钟绕梁顶枢轴摆动
      const amp = ba >= 0 && ba < 4 ? 0.16 * Math.exp(-ba * 1.3) * Math.sin(ba * 13) : 0
      if (Math.abs(amp - lastBellAmp) > 1e-4) {
        lastBellAmp = amp
        writeBell(amp)
      }
      // 乘坐动态层
      rideMesh.visible = frame.riding && !!frame.state
      if (rideMesh.visible && frame.state) updateRide(t, frame.state, frame.kissAge)
      updateParticles(dt, frame)
    },

    emitRingBurst(wx, wy, wz, colors) {
      const n = mobile ? 14 : 22
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU // rng:visual
        const el = (Math.random() - 0.5) * Math.PI // rng:visual
        const sp = 3 + Math.random() * 3.5 // rng:visual
        spawn(
          wx,
          wy,
          wz,
          Math.cos(a) * Math.cos(el) * sp,
          Math.sin(el) * sp,
          Math.sin(a) * Math.cos(el) * sp,
          0.7 + Math.random() * 0.4, // rng:visual
          0.7 + Math.random() * 0.6, // rng:visual
          i % 3 === 0 ? SHAPE_EMBER : SHAPE_CONFETTI,
          colors[i % 3],
          4,
        )
      }
    },

    emitWaterCrown(wx, waterY, wz, perfect) {
      kissPos = [wx, waterY, wz]
      const n = perfect ? (mobile ? 36 : 72) : mobile ? 24 : 48
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + (Math.random() - 0.5) * 0.25 // rng:visual
        const rr = 1.4 + Math.random() * 2.6 // rng:visual
        spawn(
          wx + Math.cos(a) * (0.6 + Math.random() * 0.6), // rng:visual
          waterY + 0.15,
          wz + Math.sin(a) * (0.6 + Math.random() * 0.6), // rng:visual
          Math.cos(a) * rr,
          5.0 + Math.random() * (perfect ? 5.2 : 3.5), // rng:visual
          Math.sin(a) * rr,
          0.75 + Math.random() * 0.45, // rng:visual
          0.2 + Math.random() * 0.22, // rng:visual
          i % 3 === 0 ? SHAPE_STREAK : SHAPE_DROP,
          perfect ? (i % 3 === 0 ? GOLD : i % 2 ? MINT : CREAM) : i % 2 ? MINT : CREAM,
          10.8,
        )
      }
    },

    emitFirework(wx, wy, wz, colors) {
      const n = mobile ? 24 : 36
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU // rng:visual
        const el = Math.acos(2 * Math.random() - 1) - Math.PI / 2 // rng:visual
        const sp = 5 + Math.random() * 4 // rng:visual
        spawn(
          wx,
          wy,
          wz,
          Math.cos(a) * Math.cos(el) * sp,
          Math.sin(el) * sp,
          Math.sin(a) * Math.cos(el) * sp,
          1.2 + Math.random() * 0.6, // rng:visual
          1.1 + Math.random() * 0.8, // rng:visual
          SHAPE_STAR,
          colors[i % 3],
          2.5,
        )
      }
    },

    emitCrownSpark() {
      for (let i = 0; i < (mobile ? 8 : 12); i++) {
        spawn(
          crownWorld[0] + (Math.random() - 0.5) * 3, // rng:visual
          crownWorld[1] + Math.random() * 1.5, // rng:visual
          crownWorld[2] + (Math.random() - 0.5) * 2, // rng:visual
          (Math.random() - 0.5) * 2, // rng:visual
          1 + Math.random() * 2, // rng:visual
          (Math.random() - 0.5) * 2, // rng:visual
          1 + Math.random() * 0.8, // rng:visual
          0.6 + Math.random() * 0.5, // rng:visual
          SHAPE_CONFETTI,
          i % 2 ? GOLD : CREAM,
          2,
        )
      }
    },

    setBoothPoster(canvas) {
      if (!posterMesh) return
      if (posterTex) {
        posterTex.dispose()
        posterTex = null
      }
      const mat = posterMesh.material as THREE.MeshBasicMaterial
      if (!canvas) {
        mat.map = null
        mat.needsUpdate = true
        posterMesh.visible = false
        return
      }
      posterTex = new THREE.CanvasTexture(canvas)
      posterTex.colorSpace = THREE.SRGBColorSpace
      posterTex.anisotropy = 4
      mat.map = posterTex
      mat.needsUpdate = true
      posterMesh.visible = true
    },

    reset() {
      ringHitAt.fill(-1)
      orbTakenAt.fill(-1)
      kissPos = null
      crackCur = 0
      lastBellAmp = 0
      emberAcc = 0
      windAcc = 0
      trailAcc = 0
      ps.life.fill(0)
      ps.fade.fill(0)
      ;(ps.geo.attributes.aFade as THREE.BufferAttribute).needsUpdate = true
      writeBell(0)
      rideMesh.visible = false
      const u = fxMat.uniforms
      u.uCrack.value = 0
      u.uWaterGlow.value = 0
      u.uBellWave.value = 0
      u.uVipShow.value = 0
    },

    dispose() {
      for (const o of own) {
        const i = ctx.extra.indexOf(o)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      if (posterTex) {
        posterTex.dispose()
        posterTex = null
      }
      // 共享 toon 槽材质由园区统一释放，这里只释本插件自建几何与自建材质
      archGeo?.dispose()
      fx.geo.dispose()
      fxMat.dispose()
      ride.geo.dispose()
      rideMat.dispose()
      ps.geo.dispose()
      ;(ps.points.material as THREE.Material).dispose()
      if (posterMesh) {
        posterMesh.geometry.dispose()
        ;(posterMesh.material as THREE.Material).dispose()
      }
      group.clear()
    },
  }
}
