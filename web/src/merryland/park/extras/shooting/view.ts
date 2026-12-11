/**
 * 牛仔打靶馆场景件（L2 · THREE）。
 *
 * - 静态 1 网格（木件带 aPat 木纹）：地台 · 朱红柜台 · 木棚 · 假立面三级跌落 + 「牛仔打靶馆」木刻招牌 · 三角彩旗 · 通缉令 ·
 *   丹霞壁画后墙 · 弹起靶矮墙 · 滑轨 + 裙板 · 仙人掌挡板 · 酒瓶架 · 檐板 · 吊灯 · 枪座。
 * - 动态合批 1 网格（batch.ts）：5 个木牛仔、2 个小匪徒、6 个酒瓶、警长星、铜铃、4 支枪、4 团枪口火、木屑 / 玻璃 / 金屑 / 灰、弹孔。
 * - 桌面档吊灯灯泡单独进夜灯槽（+1 DC，入夜发光）；移动档灯泡并进静态。合计桌面 3 DC、移动 2 DC。
 * - 色值只取 style/palette.ts（west 色板 + west 细分色）；不投影。局部系见 site.ts。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../kit.ts'
import type { MldObstacle } from '../../../contract.ts'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from '../../style/palette.ts'
import { PATTERN_INDEX, type ToonSet } from '../../style/toon.ts'
import type { MldTier } from '../../core/types.ts'
import { groundHeight } from '../../terrain.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import { DynBatch, type DynPiece } from './batch.ts'
import { paintSign } from './sign.ts'
import { LANE, type ShotFx, type ShotSurface, type TargetView, type Vec3 } from './rules.ts'
import { SEAT_X, SHOOT_SITE, footprint, siteRy } from './site.ts'

const W = MLD_LAND_PALETTE.west
const WT = MLD_LAND_TONES.west
const RED = W.primary[0]
const COPPER = W.primary[1]
const OXBLOOD = W.primary[2]
const CREAM = W.primary[3]
const GOLD = W.primary[4]
const DARK = W.trim
const WOOD = W.roof[1]
const WOOD2 = WT.house[1]
const WOOD3 = WT.house[2]
const WOOD4 = WT.house[3]
const UMBER = W.accent[2]
const GREEN = W.foliage[0]
const OLIVE = W.foliage[1]
const TAN = W.ground[0]
const TAN2 = W.ground[1]
const BULB = W.nightWarm
const STEEL = WT.steel
const ROOF = WT.houseRoof
const SEAM = WT.strataSeam
const GLINT = WT.waterfall.curtain[0]

/** 枪座转轴（局部 y / z）。 */
export const RIFLE_PIVOT = { y: 1.2, z: 0.3 } as const
const RIFLE_TIP = 0.62
const REST_PITCH = -0.05
const V2 = THREE.Vector2

export interface ShootView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: readonly MldObstacle[]
  /** 馆内局部 → 园区局部（group 所在系）。 */
  readonly local: THREE.Matrix4
  /** 每帧：靶跟着本局走；targets = null（没开局）时摆样子：牛仔全立、酒瓶全在。 */
  step(dt: number, targets: readonly TargetView[] | null): void
  /** 一发子弹的表现：后坐、枪口火、木屑 / 玻璃 / 金屑、弹孔、警长星中弹敲铃。 */
  shot(fx: ShotFx): void
  /** 枪口指向馆内局部点；null = 回正。hold 秒后自己回正（Infinity = 一直跟）。 */
  aim(seat: number, at: Vec3 | null, hold?: number): void
  /** 开新局：清弹孔、碎屑。 */
  clear(): void
  dispose(): void
}

// ── 形状 ────────────────────────────────────────────────────────────────

/** 木牛仔剪影（单位高 1.03，脚底 y = 0，中心 x = 0）：宽檐帽 · 肩 · 垂手 · 两腿。 */
function cowboyShape(): THREE.Shape {
  const half: readonly (readonly [number, number])[] = [
    [0.035, 0], [0.16, 0], [0.16, 0.09], [0.12, 0.11], [0.14, 0.4], [0.24, 0.42], [0.24, 0.7], [0.15, 0.77],
    [0.07, 0.79], [0.09, 0.86], [0.29, 0.87], [0.13, 0.93], [0.11, 1.03], [0, 1.0],
  ]
  const pts = [new V2(0, 0.3), ...half.map(([x, y]) => new V2(x, y)), ...half.slice(0, -1).reverse().map(([x, y]) => new V2(-x, y))]
  return new THREE.Shape(pts)
}

function starShape(r: number, inner: number): THREE.Shape {
  const pts: THREE.Vector2[] = []
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2
    const k = i % 2 ? inner : r
    pts.push(new V2(Math.sin(a) * k, Math.cos(a) * k))
  }
  return new THREE.Shape(pts)
}

const poly = (pts: readonly (readonly [number, number])[]) => new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new V2(x, y))))

// ── 静态件 ──────────────────────────────────────────────────────────────

/** 木棚（局部系）。night = 灯泡画笔（桌面档单独进夜灯槽）。 */
function booth(k: Kit, night: Kit, mobile: boolean, temp: THREE.BufferGeometry[]): void {
  const kw = k.at()
  kw.pat = PATTERN_INDEX.wood
  const seg = mobile ? 5 : 7
  const own = <G extends THREE.BufferGeometry>(g: G): G => {
    temp.push(g)
    return g
  }

  // 地台 + 柜台（朱红立面、两道米黄腰线、木台面、深色压边）
  kw.block(WOOD3, 7.5, 0.46, 6.35, 0, -0.4, 3.125)
  k.block(RED, 7.2, 0.94, 0.5, 0, 0.06, 0.25)
  for (const y of [0.26, 0.78]) k.box(CREAM, 7.22, 0.05, 0.02, 0, y, -0.005)
  kw.block(WOOD3, 7.3, 0.08, 0.66, 0, 1.0, 0.22)
  k.box(DARK, 7.3, 0.04, 0.04, 0, 1.06, -0.11)

  // 立柱 · 侧墙 · 后墙
  for (const s of [-1, 1]) {
    kw.cyl(WOOD, 0.13, 0.12, 3.6, seg, s * 3.65, 0, -0.02)
    kw.cyl(WOOD, 0.12, 0.11, 3.05, seg, s * 3.65, 0, 6.2)
    kw.block(WOOD2, 0.1, 2.9, 6.0, s * 3.64, 0.06, 3.15)
  }
  k.block(CREAM, 7.2, 2.9, 0.12, 0, 0.06, 6.06)

  // 棚顶 + 椽子
  kw.box(ROOF, 7.7, 0.1, 6.6, 0, 3.02, 3.32, 0, 0.03)
  for (const z of mobile ? [1.6, 4.2] : [0.4, 1.6, 2.9, 4.2, 5.5]) kw.box(DARK, 7.3, 0.1, 0.1, 0, 2.9, z)

  // 假立面：三级跌落 + 深色檐线
  kw.block(WOOD2, 7.6, 1.05, 0.12, 0, 2.55, -0.1)
  kw.block(WOOD2, 4.8, 0.42, 0.12, 0, 3.6, -0.1)
  kw.block(WOOD2, 2.4, 0.38, 0.12, 0, 4.02, -0.1)
  k.box(DARK, 7.8, 0.08, 0.2, 0, 3.6, -0.1)
  k.box(DARK, 5.0, 0.07, 0.2, 0, 4.02, -0.1)
  k.box(DARK, 2.6, 0.07, 0.2, 0, 4.4, -0.1)
  k.box(DARK, 7.6, 0.06, 0.16, 0, 2.55, -0.1)

  // 招牌：深褐底板 + 上下金边 + 米黄木刻字；顶上金星
  k.box(UMBER, 4.6, 0.8, 0.04, 0, 3.12, -0.18)
  for (const y of [2.71, 3.53]) k.box(GOLD, 4.7, 0.04, 0.05, 0, y, -0.18)
  paintSign(k, SHOOT_SITE.name, CREAM, mobile ? 16 : 26, 0.6, 3.12, -0.205)
  k.geo(GOLD, own(new THREE.ShapeGeometry(starShape(0.2, 0.085))), 0, 4.2, -0.17, Math.PI, 0, 0, 1, false)

  // 通缉令（两侧）+ 三角彩旗
  for (const s of [-1, 1]) {
    k.plane(CREAM, 0.44, 0.56, s * 2.95, 3.06, -0.165, Math.PI)
    k.plane(UMBER, 0.2, 0.22, s * 2.95, 3.08, -0.168, Math.PI)
    k.plane(RED, 0.32, 0.05, s * 2.95, 3.26, -0.168, Math.PI)
    k.plane(DARK, 0.28, 0.03, s * 2.95, 2.88, -0.168, Math.PI)
  }
  const pennant = own(poly([[-0.13, 0], [0.13, 0], [0, -0.2]]))
  for (let i = 0; i < 12; i++) k.geo(i % 2 ? CREAM : RED, pennant, -3.3 + i * 0.6, 2.53, -0.17, Math.PI, 0, 0, 1, false)

  // 侧墙外靶心（路过就认得出是打靶馆）
  const rings: readonly (readonly [number, number])[] = mobile
    ? [[0.5, CREAM], [0.3, RED], [0.1, CREAM]]
    : [[0.55, CREAM], [0.4, RED], [0.25, CREAM], [0.1, RED]]
  rings.forEach(([r, c], i) => {
    const g = own(new THREE.CircleGeometry(r, mobile ? 10 : 14))
    for (const s of [-1, 1]) k.geo(c, g, s * (3.695 + i * 0.002), 1.75, 3.2, (s * Math.PI) / 2, 0, 0, 1, false)
  })

  // 吊灯：线 · 灯罩 · 灯泡（夜灯槽）
  for (const x of [-2.2, 0, 2.2]) {
    k.box(STEEL, 0.02, 0.24, 0.02, x, 2.73, 1.6)
    k.cone(UMBER, 0.17, 0.16, seg + 1, x, 2.5, 1.6)
    night.ball(BULB, 0.06, x, 2.49, 1.6, 6, 4)
  }

  // 后墙壁画：丹霞台地 + 层理缝 + 落日（ry = π：形状 +x = 射手右手）
  const Z = 5.995
  k.geo(TAN2, poly([[-3.55, 1.0], [-3.55, 1.55], [-2.9, 1.62], [-2.7, 1.95], [-1.2, 1.95], [-1.0, 1.6], [0.2, 1.5], [0.2, 1.0]]), 0, 0, Z, Math.PI)
  k.geo(TAN, poly([[0.6, 1.0], [0.6, 1.45], [1.1, 1.5], [1.3, 1.82], [2.8, 1.82], [3.0, 1.5], [3.55, 1.45], [3.55, 1.0]]), 0, 0, Z, Math.PI)
  k.geo(RED, poly([[-3.55, 1.0], [-3.55, 1.25], [-1, 1.32], [1.5, 1.22], [3.55, 1.3], [3.55, 1.0]]), 0, 0, Z - 0.003, Math.PI)
  k.box(SEAM, 1.9, 0.03, 0.01, 2.0, 1.72, Z - 0.004)
  k.box(SEAM, 1.6, 0.03, 0.01, -2.05, 1.64, Z - 0.004)
  k.geo(GOLD, new THREE.CircleGeometry(0.32, mobile ? 10 : 16), -2.2, 2.35, Z, Math.PI)

  // 弹起靶矮墙（木）+ 压顶 + 米黄腰线
  kw.block(WOOD3, 7.1, 0.94, 0.55, 0, 0.06, 5.675)
  k.box(DARK, 7.12, 0.05, 0.57, 0, 0.995, 5.675)
  k.box(CREAM, 7.1, 0.06, 0.02, 0, 0.55, 5.39)

  // 滑轨：腿 · 两根钢轨 · 铜色裙板
  for (const x of [-3.3, -1.1, 1.1, 3.3]) k.block(DARK, 0.08, 1.34, 0.5, x, 0.06, 4.12)
  for (const z of LANE.slide.zs) k.cyl(STEEL, 0.02, 0.02, 7.0, 5, 3.5, 1.4, z, 0, 0, Math.PI / 2)
  kw.box(COPPER, 7.0, 0.24, 0.06, 0, 1.32, 3.81)

  // 仙人掌挡板（滑轨两头，小匪徒从这里冒出来）
  for (const s of [-1, 1]) {
    const cx = s * 3.27
    k.box(GREEN, 0.34, 0.92, 0.08, cx, 1.66, 3.74)
    k.ball(GREEN, 0.17, cx, 2.12, 3.74, mobile ? 6 : 8, 4, 0.5, 1, 0.24)
    k.box(GREEN, 0.18, 0.1, 0.07, cx - s * 0.24, 1.6, 3.74)
    k.box(GREEN, 0.1, 0.32, 0.07, cx - s * 0.3, 1.74, 3.74)
    if (!mobile) for (const dx of [-0.08, 0.08]) k.box(OLIVE, 0.02, 0.8, 0.01, cx + dx, 1.66, 3.695)
  }

  // 酒瓶架
  kw.block(WOOD, 6.7, 0.94, 0.36, 0, 0.06, 2.7)
  k.box(DARK, 6.72, 0.05, 0.38, 0, 0.995, 2.7)

  // 后檐板（挡住警长星的待命位）+ 金边；铃铛托架
  k.box(OXBLOOD, 7.1, 0.33, 0.05, 0, 2.785, 5.255)
  k.box(GOLD, 7.1, 0.04, 0.06, 0, 2.63, 5.255)
  k.box(DARK, 0.04, 0.04, 0.3, 2.9, 2.62, 5.85)

  // 枪座
  for (const x of SEAT_X) k.cyl(STEEL, 0.035, 0.03, 0.12, 6, x, 1.08, RIFLE_PIVOT.z)
}

// ── 动态件 ──────────────────────────────────────────────────────────────

function cowboy(k: Kit, body: number, eye: readonly [number, number, number], s: number, mobile: boolean): void {
  const shape = cowboyShape()
  const g = mobile ? new THREE.ShapeGeometry(shape) : new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: false, curveSegments: 1 })
  g.scale(s, (s * 1.05) / 1.03, s)
  const front = mobile ? 0 : 0.025 * s
  if (!mobile) g.translate(0, 0, -front)
  k.geo(body, g, 0, 0, 0, Math.PI)
  const ring = (r: number, c: number, dz: number) => k.geo(c, new THREE.CircleGeometry(r * s, mobile ? 8 : 12), 0, 0.58 * s, -front - dz, Math.PI)
  ring(0.1, eye[0], 0.004)
  ring(0.065, eye[1], 0.007)
  ring(0.03, eye[2], 0.01)
}

function bottle(k: Kit, c: number, mobile: boolean): void {
  const seg = mobile ? 6 : 8
  k.cyl(c, 0.065, 0.065, 0.19, seg, 0, 0, 0)
  k.cyl(c, 0.065, 0.024, 0.05, seg, 0, 0.19, 0, 0, 0, 0, true)
  k.cyl(c, 0.022, 0.022, 0.08, seg, 0, 0.24, 0)
  if (!mobile) k.cyl(CREAM, 0.067, 0.067, 0.06, seg, 0, 0.06, 0, 0, 0, 0, true)
}

function rifle(k: Kit, mobile: boolean): void {
  const seg = mobile ? 5 : 6
  k.cyl(STEEL, 0.017, 0.015, 0.56, seg, 0, 0.02, 0.06, 0, Math.PI / 2)
  k.box(STEEL, 0.05, 0.07, 0.2, 0, 0, -0.02)
  k.box(WOOD3, 0.045, 0.09, 0.34, 0, -0.04, -0.28, 0, 0.12)
  k.box(WOOD3, 0.04, 0.04, 0.3, 0, -0.02, 0.24)
  k.box(GOLD, 0.012, 0.025, 0.02, 0, 0.045, 0.6)
}

function flash(k: Kit): void {
  k.geo(GOLD, new THREE.ConeGeometry(0.05, 0.16, 6).rotateX(Math.PI / 2).translate(0, 0, 0.08))
  k.box(CREAM, 0.17, 0.02, 0.02, 0, 0, 0.03, 0, 0, Math.PI / 4)
  k.box(CREAM, 0.17, 0.02, 0.02, 0, 0, 0.03, 0, 0, -Math.PI / 4)
}

interface Chip {
  readonly p: DynPiece
  readonly v: THREE.Vector3
  readonly pos: THREE.Vector3
  readonly spin: THREE.Vector3
  readonly rot: THREE.Vector3
  floor: number
  life: number
}

interface Rifle {
  readonly p: DynPiece
  readonly f: DynPiece
  yaw: number
  pitch: number
  wantYaw: number
  wantPitch: number
  hold: number
  kick: number
  flash: number
}

type ChipKind = 'wood' | 'glass' | 'gold' | 'dust'

export function createShootView(toon: ToonSet, tier: MldTier): ShootView {
  const mobile = tier === 'mobile'
  const S = SHOOT_SITE
  const group = new THREE.Group()
  group.name = 'extra:shooting'
  const gy = groundHeight(S.counter[0], S.counter[1])
  const ry = siteRy(S)
  const temp: THREE.BufferGeometry[] = []

  // 静态 + 夜灯
  const sb = new Bucket()
  const nb = new Bucket()
  const k = new Kit(sb).at(S.counter[0], gy, S.counter[1], ry)
  const kn = mobile ? lampKit(k) : new Kit(nb).at(S.counter[0], gy, S.counter[1], ry)
  booth(k, kn, mobile, temp)
  const sg = sb.build()!
  for (const g of temp) g.dispose()
  const stat = new THREE.Mesh(sg, toon.slot('toon', sg))
  stat.name = 'shooting:static'
  group.add(stat)
  let bulbs: THREE.Mesh | null = null
  if (!mobile) {
    const ng = nb.build()
    if (ng) {
      bulbs = new THREE.Mesh(ng, toon.slot('night', ng))
      bulbs.name = 'shooting:bulbs'
      group.add(bulbs)
    }
  } else lightLamps(toon, stat, 'toon')

  // 动态合批
  const batch = new DynBatch()
  const pops = LANE.pop.xs.map(() => batch.draw(kk => cowboy(kk, UMBER, [CREAM, RED, CREAM], 1, mobile)))
  const slides = LANE.slide.zs.map(() => batch.draw(kk => cowboy(kk, OXBLOOD, [CREAM, GOLD, OXBLOOD], 0.6, mobile)))
  const bottles = LANE.bottle.xs.map((_, i) => batch.draw(kk => bottle(kk, i % 2 ? WOOD3 : GREEN, mobile)))
  const sheriff = batch.draw(kk => {
    kk.geo(GOLD, new THREE.ExtrudeGeometry(starShape(LANE.sheriff.r, 0.13), { depth: 0.04, bevelEnabled: false }).translate(0, 0, -0.02), 0, 0, 0, Math.PI)
    kk.geo(CREAM, new THREE.CircleGeometry(0.07, 8), 0, 0, -0.025, Math.PI)
  })
  const bellP = batch.draw(kk => {
    kk.box(DARK, 0.02, 0.06, 0.02, 0, -0.03, 0)
    kk.cyl(COPPER, 0.09, 0.045, 0.12, mobile ? 6 : 8, 0, -0.18, 0)
    kk.ball(COPPER, 0.045, 0, -0.06, 0, 6, 4)
    kk.ball(DARK, 0.025, 0, -0.19, 0, 5, 3)
  })
  const rifles: Rifle[] = SEAT_X.map(() => ({
    p: batch.draw(kk => rifle(kk, mobile)),
    f: batch.draw(flash),
    yaw: 0,
    pitch: REST_PITCH,
    wantYaw: 0,
    wantPitch: REST_PITCH,
    hold: 0,
    kick: 0,
    flash: 0,
  }))
  const chipN: Record<ChipKind, number> = mobile ? { wood: 5, glass: 4, gold: 3, dust: 3 } : { wood: 8, glass: 6, gold: 4, dust: 4 }
  const chipC: Record<ChipKind, readonly [number, number]> = { wood: [WOOD4, CREAM], glass: [GREEN, GLINT], gold: [GOLD, GOLD], dust: [CREAM, TAN] }
  /** 碎片尺寸（宽 × 高，米）：5–6 m 外也看得清。 */
  const CHIP_WH: Record<ChipKind, readonly [number, number]> = { wood: [0.085, 0.05], glass: [0.06, 0.045], gold: [0.07, 0.05], dust: [0.08, 0.08] }
  const chips = {} as Record<ChipKind, { list: Chip[]; next: number }>
  for (const kind of Object.keys(chipN) as ChipKind[]) {
    const list: Chip[] = []
    for (let i = 0; i < chipN[kind]; i++) {
      const c = chipC[kind][i % 2]
      const [w, h] = CHIP_WH[kind]
      const p = batch.draw(kk => kk.box(c, w, h, 0.014, 0, 0, 0))
      list.push({ p, v: new THREE.Vector3(), pos: new THREE.Vector3(), spin: new THREE.Vector3(), rot: new THREE.Vector3(), floor: 0, life: 0 })
    }
    chips[kind] = { list, next: 0 }
  }
  const holeGeo = new THREE.CircleGeometry(0.028, 6)
  const holes = Array.from({ length: mobile ? 6 : 10 }, () => batch.draw(kk => kk.geo(STEEL, holeGeo, 0, 0, 0, Math.PI, 0, 0, 1, false)))
  holeGeo.dispose()
  let holeNext = 0
  const dyn = batch.build(g => toon.slot('toon', g), 'shooting:dynamic')
  group.add(dyn)

  for (const m of [stat, bulbs, dyn]) {
    if (!m) continue
    m.castShadow = false
    m.receiveShadow = false
    m.matrixAutoUpdate = false
    m.updateMatrix()
  }

  // ── 摆件 ──
  const local = new THREE.Matrix4().compose(new THREE.Vector3(S.counter[0], gy, S.counter[1]), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1))
  const e = new THREE.Euler(0, 0, 0, 'YXZ')
  const q = new THREE.Quaternion()
  const pv = new THREE.Vector3()
  const one = new THREE.Vector3(1, 1, 1)
  const A = new THREE.Matrix4()
  const B = new THREE.Matrix4()
  const out = new THREE.Matrix4()
  const comp = (m: THREE.Matrix4, x: number, y: number, z: number, ryy = 0, rx = 0, rz = 0) => {
    e.set(rx, ryy, rz, 'YXZ')
    return m.compose(pv.set(x, y, z), q.setFromEuler(e), one)
  }
  const put = (p: DynPiece, m: THREE.Matrix4) => {
    if (p.on && p.m.equals(m)) return
    p.set(m)
  }
  const at = (p: DynPiece, x: number, y: number, z: number, ryy = 0, rx = 0, rz = 0) => put(p, out.multiplyMatrices(local, comp(A, x, y, z, ryy, rx, rz)))
  /** 两级：先到关节（x, y, z, rx），再在关节里偏移（ox, oy, oz, rz）。 */
  const at2 = (p: DynPiece, x: number, y: number, z: number, rx: number, ox: number, oy: number, oz: number, rz: number, ryy = 0) => {
    out.multiplyMatrices(local, comp(A, x, y, z, ryy, rx, 0))
    put(p, out.multiply(comp(B, ox, oy, oz, 0, 0, rz)))
  }

  let clock = 0
  let bellT = -1

  const stepTargets = (targets: readonly TargetView[] | null) => {
    if (!targets) {
      LANE.pop.xs.forEach((x, i) => at(pops[i]!, x, LANE.pop.y, LANE.pop.z))
      for (const p of slides) p.hide()
      LANE.bottle.xs.forEach((x, i) => at(bottles[i]!, x, LANE.bottle.y, LANE.bottle.z))
      sheriff.hide()
      return
    }
    for (const t of targets) {
      if (t.kind === 'pop') {
        const p = pops[t.slot]!
        const h = LANE.pop.h
        if (t.phase === 'down') p.hide()
        else if (t.phase === 'fall') {
          const f = t.fall
          const tip = Math.min(1, f / 0.3)
          const sink = Math.max(0, (f - 0.35) / 0.65)
          // 往后倒（铰在脚底），回弹一下再沉进矮墙
          const back = 0.55 * (tip < 1 ? 1 - (1 - tip) ** 3 : 1) + Math.sin(Math.min(1, f / 0.45) * Math.PI) * 0.06
          at(p, t.x, t.y - h * sink, t.z, 0, back)
        } else at(p, t.x, t.y - h * (1 - t.up), t.z)
      } else if (t.kind === 'slide') {
        const p = slides[t.slot]!
        if (t.phase === 'down') p.hide()
        else if (t.phase === 'fall') at(p, t.x, t.y, t.z, 0, Math.min(1, t.fall / 0.6) * (Math.PI / 2))
        else at(p, t.x, t.y, t.z, 0, 0, Math.sin(clock * 14 + t.slot) * 0.04)
      } else if (t.kind === 'bottle') {
        const p = bottles[t.slot]!
        if (t.phase === 'down' || t.phase === 'fall') p.hide()
        else at(p, t.x, t.y - LANE.bottle.h * (1 - t.up), t.z)
      } else {
        const L = LANE.sheriff
        if (t.phase === 'down') sheriff.hide()
        else if (t.phase === 'fall') at2(sheriff, L.x, L.pivot, L.z, Math.max(0, t.fall - 0.5) * Math.PI, 0, L.y - L.pivot, 0, t.fall * Math.PI * 3)
        else at2(sheriff, L.x, L.pivot, L.z, (1 - t.up) * (Math.PI / 2), 0, L.y - L.pivot, 0, t.phase === 'up' ? Math.sin(clock * 5) * 0.08 : 0)
      }
    }
  }

  const stepRifles = (dt: number) => {
    const k = 1 - Math.exp(-dt * 18)
    rifles.forEach((r, i) => {
      if (r.hold !== Infinity) {
        r.hold -= dt
        if (r.hold <= 0) {
          r.wantYaw = 0
          r.wantPitch = REST_PITCH
        }
      }
      r.yaw += (r.wantYaw - r.yaw) * k
      r.pitch += (r.wantPitch - r.pitch) * k
      r.kick = Math.max(0, r.kick - dt / 0.12)
      const kz = -0.06 * r.kick
      const kp = r.pitch + 0.12 * r.kick
      out.multiplyMatrices(local, comp(A, SEAT_X[i]!, RIFLE_PIVOT.y, RIFLE_PIVOT.z, r.yaw, -kp))
      out.multiply(comp(B, 0, 0, kz))
      put(r.p, out)
      if (r.flash > 0) {
        r.flash -= dt
        put(r.f, out.multiply(comp(B, 0, 0.02, RIFLE_TIP, 0, 0, clock * 40)))
      } else r.f.hide()
    })
  }

  const stepChips = (dt: number) => {
    for (const kind of Object.keys(chips) as ChipKind[]) {
      for (const c of chips[kind].list) {
        if (c.life <= 0) continue
        c.life -= dt
        if (c.life <= 0) {
          c.p.hide()
          continue
        }
        const g = kind === 'dust' ? -2.5 : -9.8
        c.v.y += g * dt
        c.pos.addScaledVector(c.v, dt)
        if (c.pos.y < c.floor) {
          c.pos.y = c.floor
          c.v.set(0, 0, 0)
          c.spin.set(0, 0, 0)
        }
        c.rot.addScaledVector(c.spin, dt)
        at(c.p, c.pos.x, c.pos.y, c.pos.z, c.rot.y, c.rot.x, c.rot.z)
      }
    }
  }

  const burst = (kind: ChipKind, p: Vec3, n: number) => {
    const pool = chips[kind]
    for (let i = 0; i < n; i++) {
      const c = pool.list[pool.next]!
      pool.next = (pool.next + 1) % pool.list.length
      c.pos.set(p[0], p[1], p[2] - 0.03)
      const sp = kind === 'dust' ? 0.5 : 1
      c.v.set((Math.random() - 0.5) * 2.4 * sp, (1 + Math.random() * 1.6) * sp, -(0.3 + Math.random() * 1.2) * sp) // rng:visual
      c.spin.set((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30) // rng:visual
      c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6) // rng:visual
      // 落点：酒瓶架 / 矮墙台面，否则地台
      c.floor = p[2] > 2.4 && p[2] < 3.0 ? 1.0 : p[2] > 5.3 ? 1.0 : 0.07
      c.life = kind === 'dust' ? 0.45 : 0.7
    }
  }

  const aim = (seat: number, p: Vec3 | null, hold = 1): void => {
    const r = rifles[seat]
    if (!r) return
    if (!p) {
      r.wantYaw = 0
      r.wantPitch = REST_PITCH
      r.hold = 0
      return
    }
    const dx = p[0] - SEAT_X[seat]!
    const dy = p[1] - RIFLE_PIVOT.y
    const dz = Math.max(0.3, p[2] - RIFLE_PIVOT.z)
    r.wantYaw = Math.max(-0.9, Math.min(0.9, Math.atan2(dx, dz)))
    r.wantPitch = Math.max(-0.3, Math.min(0.6, Math.atan2(dy, Math.hypot(dx, dz))))
    r.hold = hold
  }

  const chipOf = (s: ShotSurface): ChipKind => (s === 'glass' ? 'glass' : s === 'gold' ? 'gold' : s === 'wall' ? 'dust' : 'wood')

  return {
    group,
    triangles: triangleCount(group),
    obstacles: [footprint(S)],
    local,
    step(dt, targets) {
      clock += dt
      stepTargets(targets)
      stepRifles(dt)
      stepChips(dt)
      if (bellT >= 0) {
        bellT += dt
        const a = Math.sin(bellT * 18) * 0.35 * Math.exp(-bellT * 2.2)
        at(bellP, 2.9, 2.6, 5.72, 0, 0, a)
        if (bellT > 2.5) bellT = -1
      } else at(bellP, 2.9, 2.6, 5.72)
      batch.flush()
    },
    shot(fx) {
      const r = rifles[fx.seat]
      if (r) {
        r.kick = 1
        r.flash = 0.07
      }
      if (fx.at && r && r.hold !== Infinity) aim(fx.seat, fx.at, 1)
      if (!fx.at || !fx.surface) return
      const kind = chipOf(fx.surface)
      burst(kind, fx.at, chips[kind].list.length >> (fx.target === null ? 1 : 0))
      if (fx.target === null && (fx.surface === 'wall' || fx.surface === 'wood')) {
        const h = holes[holeNext]!
        holeNext = (holeNext + 1) % holes.length
        at(h, fx.at[0], fx.at[1], fx.at[2] - 0.006)
      }
      if (fx.tkind === 'sheriff') bellT = 0
    },
    aim,
    clear() {
      for (const h of holes) h.hide()
      for (const kind of Object.keys(chips) as ChipKind[]) {
        for (const c of chips[kind].list) {
          c.life = 0
          c.p.hide()
        }
      }
      for (const r of rifles) {
        r.flash = 0
        r.kick = 0
      }
      bellT = -1
    },
    dispose() {
      batch.dispose()
      sg.dispose()
      bulbs?.geometry.dispose()
      group.removeFromParent()
    },
  }
}
