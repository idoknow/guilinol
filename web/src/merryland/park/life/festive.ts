// @frame plan
/**
 * R1b-5 氛围 C / E 层（入园 30 秒样板区：正门内外 + 中国城城门广场 / 精舍街），SCALE-PLAN §4「样板 ✓」列。
 *
 * C：彩旗串（三角旗挂悬链）、气球拱门（闸机外）、气球束（小贩 / 系桩，顶点缓摆）、逃逸气球（缓升）、
 *    泡泡（门内泡泡机 + 门洞透出，升起即破）、彩纸（过闸处周期性 burst 飘落）。
 * E：小摊（推车 + 遮阳伞 + 货品色块 + 图标牌，不写字）：门前 6、精舍街 8，车里站 GLOL 上半身摊主（下半身藏进实心车体，模板到了才并入静态网格）；气球小贩 = GLOL 烘焙人形（模板到了才并入静态网格，未就绪不画）；摊位 / 立杆 / 小贩碰撞进 extra（玩家与人群都绕开）。
 *
 * 每簇 2 个网格：静态（toon cutout 槽，与全园共享材质）+ 动画（toon 专用变体，顶点段按 aFx 播放）；
 * 玩家离簇心 > NEAR_M 整簇隐藏（「只画 near 环」）。所有锚点先过 walkable()，不合格就近挪位，仍不行即丢弃（宁缺勿穿模）。
 * 招牌一律无字（红线：只允许 C3 原文，此处不需要文字）。
 */
import * as THREE from 'three'
import { atmo } from '../../../look/time'
import { Bucket, Kit } from '../../kit.ts'
import { walkable } from '../../collision.ts'
import { localToWorld, type MldObstacle } from '../../contract.ts'
import type { MldTier } from '../core/types.ts'
import { onShotAxis } from '../lands/gate/promenade.ts'
import { WEST_GATE } from '../lands/west/spec.ts'
import { DREAM_SPURS } from '../lands/dream/spec.ts'
import { BOARDWALK_FOOT, PIRATE_LAYOUT } from '../lands/pirate/spec.ts'
import { P, Pline } from '../plan.ts'
import type { XZ } from '../survey.ts'
import { groundHeight } from '../terrain.ts'
import { createToonMaterial, type ToonSet } from '../style/toon.ts'
import { figureGeometry, figureRest, simplifySoup, type FigureRest, type TriSoup } from './glol-bake.ts'
import { glolCrowdTemplates } from './glol-people.ts'

/** 陈设种类（atmos.propKinds 用）。 */
export type FestiveKind = 'flags' | 'balloons' | 'bubbles' | 'confetti' | 'stall' | 'vendor'

export interface PropAnchor {
  readonly kind: string
  readonly x: number
  readonly z: number
  /** 视锥测试点离地高度。 */
  readonly y: number
}

export interface FestiveLayer {
  readonly group: THREE.Group
  readonly triangles: number
  /** 按玩家位置整簇显隐（near 环）。 */
  step(px: number, pz: number): void
  /** 视锥内、离相机 ≤ PROP_VIEW_M 的陈设种类（只看可见簇）。offset = root 世界平移。 */
  kindsInView(frustum: THREE.Frustum, cam: THREE.Vector3, offset: THREE.Vector3, out: Set<string>): void
  /** 异步并入小贩后新换上的静态几何入账本用（离园 untracked = 0）。 */
  setOnSwap?(fn: (mesh: THREE.Mesh) => void): void
}

/**
 * 簇可见半径（米）：样板机位全在簇心 120 m 内。R1b-6a：三区各 1 簇后分档（桌面 160 → 120、移动 80），
 * 中国城簇与西部木屋街相距约 146 m，不再互相串画。
 */
const NEAR_M: Readonly<Record<MldTier, number>> = { desktop: 120, mobile: 80 }
/** atmos 计「入画陈设」的最远距离。 */
const PROP_VIEW_M = 80

const BALLOON = [0xff4f6e, 0xffc83a, 0x3ab8ff, 0x7be05a, 0xb978ff, 0xff8a3a] as const
const PENNANT = [0xe8442e, 0xf2c21a, 0x2a8ad8, 0x3cb44a, 0xff7ab8] as const
const BUBBLE = [0xdff6ff, 0xffe0f6, 0xe6ffef, 0xf0e6ff] as const
const CONFETTI = [0xff4f6e, 0xffc83a, 0x3ab8ff, 0x7be05a, 0xb978ff, 0xffffff] as const
const STALL_TONES = [
  { canopy: 0xe8442e, body: 0xfff0d8 },
  { canopy: 0xf2b21a, body: 0x2a8ad8 },
  { canopy: 0x2a9ad8, body: 0xfff6e0 },
  { canopy: 0xff6fa8, body: 0xffe66a },
] as const

type StallGoods = 'balloon' | 'icecream' | 'popcorn' | 'drinks' | 'toys' | 'snack'

interface StallDef {
  readonly at: XZ
  readonly face: XZ
  readonly goods: StallGoods
}

// ── 版式（规划系；正门带 z ≥ 222 为恒等，中国城经 P()） ─────────────────────────────

/** 门前 6 摊：围合广场东 / 北 / 南缘，避开 B0 视廊（落客点 → A 票口）、排队栏、吉祥物巡游线。 */
const GATE_STALLS: readonly StallDef[] = [
  { at: [146.5, 247.5], face: [136, 252], goods: 'balloon' },
  { at: [139.5, 244.8], face: [133, 252], goods: 'icecream' },
  { at: [121.0, 241.0], face: [124, 250], goods: 'popcorn' },
  { at: [112.5, 244.0], face: [114, 254], goods: 'drinks' },
  { at: [114.5, 265.5], face: [116, 256], goods: 'snack' },
  { at: [138.5, 237.8], face: [132, 246], goods: 'toys' },
]

/** 精舍街 8 摊：沿街中线弧长 s 交替左右，侧偏 ±3.3 m（灯笼杆在 ±4.6 m）。 */
const STREET_STALL_S = [5, 11.5, 18, 24.5, 31, 37.5, 44, 50.5] as const
const STREET_STALL_GOODS: readonly StallGoods[] = ['snack', 'drinks', 'toys', 'icecream', 'popcorn', 'balloon', 'snack', 'toys']

/** 推车摊主两处开关。R4 实测桌面峰值机位增量：正门 6 人 + 精舍街 8 人两处合计 +1,673△（同框机位）、峰值机位 s9 +1,178△，超过每单 +1,000△ → 只做精舍街，正门留下一单。 */
export const STALL_VENDORS: Readonly<{ gate: boolean; street: boolean }> = { gate: false, street: true }
/** 每位推车摊主上半身三角预算。 */
const STALL_VENDOR_TRIS: Readonly<Record<MldTier, number>> = { desktop: 120, mobile: 120 }
/** 推车局部系站位横向偏移（按单双号交替取 ±STALL_VENDOR_X）。 */
const STALL_VENDOR_X = 0.55
/** 推车局部系站位前后偏移（站在车内靠后侧）。 */
const STALL_VENDOR_Z = -0.3
/** 推车局部系站位抬高（脚底抬 0.1 m 站在车内踏板上）。 */
const STALL_VENDOR_LIFT = 0.1
/** 摊主平面裁切高度（推车局部 y，在柜台实心板 1.15–1.23 里、离板面 1 cm：切口藏在板内，近景镂空把柜台打透时也只露 1 cm，看不到柜台以下）。 */
export const STALL_VENDOR_CLIP_Y = 1.22
/** 摊主顶点横向与前后包络限幅（严格在实心车体 x±1 / z±0.55 之内）。 */
const STALL_VENDOR_BOX = { x: 0.95, z: 0.5 } as const

/** 验证开关：`?verify&mldVendorTris=<正整数>` 覆盖摊主三角预算（夹到 [40, 4000]），非 verify 或 Node 返回 null。 */
function vendorTrisOverride(): number | null {
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '')
    if (!q.has('verify')) return null
    const raw = q.get('mldVendorTris')
    if (!raw || !/^\d+$/.test(raw)) return null
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0) return null
    return Math.min(4000, Math.max(40, n))
  } catch {
    return null
  }
}

/** 当前档位每位推车摊主的上半身三角预算。 */
function vendorTrisFor(tier: MldTier): number {
  return vendorTrisOverride() ?? STALL_VENDOR_TRIS[tier]
}

/**
 * R1b-6a：西部 / 梦幻 / 海盗三区 C / E 层（数据驱动，坐标全取片区卡锚点）。每区 1 簇（同样 2 网格、只画 near 环）；
 * 彩旗串横跨入口广场 / 村道（两杆落在铺装外缘，挂高 4.4 m），气球小贩站广场边，逃逸气球缓升，梦幻城堡前庭加泡泡机。
 * 立杆 / 小贩 / 泡泡机落点先过 walkable（settle），再避开验收机位视轴（onShotAxis，防近景糊脸）。
 */
interface LandGarland {
  /** 跨线中点。 */
  readonly c: XZ
  /** 来向（主路 → 景点，单位向量）；立杆 = c ± 法线 × r。 */
  readonly u: XZ
  readonly r: number
}

interface LandFestive {
  readonly name: string
  readonly center: XZ
  readonly palette: readonly number[]
  readonly garlands: readonly LandGarland[]
  readonly vendors: readonly { readonly at: XZ; readonly face: XZ }[]
  readonly escapes: readonly XZ[]
  readonly bubbles?: XZ
}

const unit2 = (a: XZ, c: XZ): XZ => {
  const dx = c[0] - a[0]
  const dz = c[1] - a[1]
  const L = Math.hypot(dx, dz) || 1
  return [dx / L, dz / L]
}
/** p + u × s + 左法线 (−u.z, u.x) × n。 */
const off2 = (p: XZ, u: XZ, s: number, n = 0): XZ => [p[0] + u[0] * s - u[1] * n, p[1] + u[1] * s + u[0] * n]

function landFestiveDefs(): readonly LandFestive[] {
  const gl = (lx: number, lz: number): XZ => {
    const p = localToWorld(WEST_GATE.at[0], WEST_GATE.at[1], WEST_GATE.yaw, lx, lz)
    return [p.x, p.z]
  }
  // 门楼局部 +z 朝北迎客、木屋街在局部 −z
  const streetU = unit2(gl(0, 0), gl(0, -1))
  const castle = DREAM_SPURS.castle
  const cu = unit2(castle.from, castle.entrance)
  const flying = DREAM_SPURS.flying
  const fu = unit2(flying.from, flying.entrance)
  const scream = DREAM_SPURS.scream
  const su = unit2(scream.from, scream.entrance)
  const loop = PIRATE_LAYOUT.mascotLoop
  const r1 = unit2(loop[0], loop[2])
  const r2 = unit2(loop[2], loop[4])
  return [
    {
      name: 'west',
      center: gl(0, -8),
      palette: [0xb8382a, 0xf2e2b0, 0x2a5a9a, 0xd9a53f],
      garlands: [
        { c: gl(0, -9), u: streetU, r: 5.0 },
        { c: gl(0, -21), u: streetU, r: 5.0 },
      ],
      vendors: [{ at: gl(4.0, 5.0), face: gl(0, 9) }],
      escapes: [gl(-3, 7), gl(2, -14)],
    },
    // u = 主路 → 景点：负 s 退回广场 / 支路一侧。城堡门面在入口后 2 m、惊声尖叫摆面 ±16 m、高空飞翔吊椅外甩 ≈ 10 m，
    // 彩旗串与逃逸气球都退到广场外侧，不跨设施；高空飞翔只放小贩（吊椅扫掠区不挂旗）。
    {
      name: 'dream',
      center: [(castle.entrance[0] + flying.entrance[0]) / 2, (castle.entrance[1] + flying.entrance[1]) / 2],
      palette: [0xff7ab8, 0x6ec6f0, 0xf6dc7a, 0xc99ad8, 0xffffff],
      garlands: [
        { c: off2(castle.entrance, cu, -3), u: cu, r: 9.8 },
        { c: off2(scream.entrance, su, -2), u: su, r: 6.8 },
      ],
      vendors: [
        { at: off2(castle.entrance, cu, -1.2, -6.5), face: castle.entrance },
        { at: off2(flying.entrance, fu, -3, 5.2), face: flying.entrance },
      ],
      escapes: [off2(castle.entrance, cu, -3, 3), off2(castle.entrance, cu, -5, -4)],
      bubbles: off2(castle.entrance, cu, -1.2, 6.6),
    },
    {
      name: 'pirate',
      center: loop[2],
      palette: [0x1c1c1c, 0xd02a20, 0xf1e6cc, 0xf2c21a],
      garlands: [
        { c: loop[1], u: r1, r: 4.4 },
        { c: loop[3], u: r2, r: 4.4 },
      ],
      vendors: [{ at: off2(BOARDWALK_FOOT, r2, -2.5, 4.2), face: BOARDWALK_FOOT }],
      escapes: [loop[2], BOARDWALK_FOOT],
    },
  ]
}

// ── 小工具 ─────────────────────────────────────────────────────────────────────

const yawTo = (from: XZ, to: XZ) => Math.atan2(to[0] - from[0], to[1] - from[1])

/** 就近找一个 walkable 的点（原点优先，再按 1.5 / 3 m 八方向挪）。 */
function settle(at: XZ, r: number, extra: readonly MldObstacle[]): XZ | null {
  if (walkable(at[0], at[1], r, extra)) return at
  for (const d of [1.5, 3]) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const q: XZ = [at[0] + Math.sin(a) * d, at[1] + Math.cos(a) * d]
      if (walkable(q[0], q[1], r, extra)) return q
    }
  }
  return null
}

const circle = (x: number, z: number, r: number, label: string): MldObstacle => ({ kind: 'circle', x, z, r, label })

/** 动画件（每件一份小几何 + 动画属性，最后合成一个网格）。 */
interface FloatItem {
  readonly geo: THREE.BufferGeometry
  readonly center: THREE.Vector3
  /** 1 气球束缓摆 / 2 逃逸气球 / 3 泡泡 / 4 彩纸。 */
  readonly fx: number
  readonly seed: number
}

function bucketGeo(draw: (k: Kit) => void): THREE.BufferGeometry | null {
  const bk = new Bucket()
  draw(new Kit(bk))
  return bk.build()
}

// ── 静态件 ─────────────────────────────────────────────────────────────────────

let pennantGeo: THREE.BufferGeometry | null = null
function pennant(): THREE.BufferGeometry {
  if (!pennantGeo) {
    pennantGeo = new THREE.BufferGeometry()
    pennantGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.24, 0, 0, 0.24, 0, 0, 0, -0.5, 0], 3))
    pennantGeo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3))
  }
  return pennantGeo
}

/** 彩旗串：立杆折线（相邻两杆一段悬链，4.4 m 高、下垂 0.55 m），旗距 0.7 m。 */
function bunting(k: Kit, poles: readonly XZ[], mobile: boolean, palette: readonly number[] = PENNANT): void {
  const H = 4.4
  const ys = poles.map(([x, z]) => groundHeight(x, z))
  poles.forEach(([x, z], i) => {
    k.block(0xf4efe4, 0.12, H + 0.25, 0.12, x, ys[i], z)
    k.ball(0xf2c21a, 0.14, x, ys[i] + H + 0.3, z, 6, 4)
  })
  for (let i = 0; i + 1 < poles.length; i++) {
    const a = new THREE.Vector3(poles[i][0], ys[i] + H, poles[i][1])
    const c = new THREE.Vector3(poles[i + 1][0], ys[i + 1] + H, poles[i + 1][1])
    const L = Math.hypot(c.x - a.x, c.z - a.z)
    const sag = Math.min(0.9, 0.04 * L + 0.2)
    const at = (t: number) => new THREE.Vector3(a.x + (c.x - a.x) * t, a.y + (c.y - a.y) * t - sag * 4 * t * (1 - t), a.z + (c.z - a.z) * t)
    const seg = Math.max(4, Math.round(L / 2.2))
    let prev = at(0)
    for (let j = 1; j <= seg; j++) {
      const cur = at(j / seg)
      k.beam(0xf4efe4, prev, cur, 0.03)
      prev = cur
    }
    const ry = Math.atan2(-(c.z - a.z), c.x - a.x)
    const n = Math.max(2, Math.floor(L / (mobile ? 1.0 : 0.7)))
    for (let j = 0; j < n; j++) {
      const v = at((j + 0.5) / n)
      k.geo(palette[(i * 3 + j) % palette.length], pennant(), v.x, v.y, v.z, ry, 0, 0, 1, false)
    }
  }
}

/**
 * 9m 级园外“一眼入魂”双螺旋珠光气球与立体花艺迎宾巨拱（彻底取代 5×3 马赛克球拱门）：
 * - 两侧雕石花艺基座 + 金色迎宾立柱；
 * - 双股交织 12×9 圆润珠光/香槟金/玫瑰粉/天空蓝气球链，高 7.8m，顶冠簇拥金色太阳星与巨型珠光主球！
 */
function balloonArch(k: Kit, a: XZ, c: XZ, h: number, mobile: boolean): void {
  const n = mobile ? 28 : 42
  const ya = groundHeight(a[0], a[1])
  const yc = groundHeight(c[0], c[1])
  const dx = c[0] - a[0], dz = c[1] - a[1]
  const span = Math.hypot(dx, dz) || 1
  const tx = dx / span, tz = dz / span
  const nx = -tz, nz = tx
  const archPal = [0xff5a82, 0xffd244, 0x4bc4ff, 0xfff8e6, 0xc286ff, 0xff8c48, 0x52dfa0]
  const segU = mobile ? 9 : 12
  const segV = mobile ? 7 : 9

  // 两侧雕石花艺基座 + 丰盈鲜花绿叶裙边
  for (const [fx, fz, fy] of [[a[0], a[1], ya], [c[0], c[1], yc]] as const) {
    k.cyl(0xede5d4, 0.88, 0.76, 0.55, 14, fx, fy, fz)
    k.cyl(0xdab656, 0.82, 0.82, 0.12, 14, fx, fy + 0.55, fz)
    for (let j = 0; j < 8; j++) {
      const ang = (j / 8) * Math.PI * 2
      k.ball(j % 2 ? 0x4b943e : 0xff6b94, 0.34, fx + Math.cos(ang) * 0.6, fy + 0.78, fz + Math.sin(ang) * 0.6, 8, 6)
    }
  }

  // 高密双螺旋饱满气球花环 + 缠绕绿叶与金花点缀（零空隙、迪士尼盛典级厚实感！）
  const archH = h + 1.85
  for (let i = 0; i <= n; i++) {
    const th = (i / n) * Math.PI
    const t = (1 - Math.cos(th)) / 2
    const cx = a[0] + dx * t
    const cz = a[1] + dz * t
    const cy = ya + (yc - ya) * t + 0.72 + Math.sin(th) * archH
    const spiral = i * 0.68
    const rOff = 0.38
    const sSin = Math.sin(spiral) * rOff
    const sCos = Math.cos(spiral) * rOff
    // 股 A（厚实主彩球）
    const rA = 0.48 + Math.sin(th) * 0.14
    k.ball(archPal[i % archPal.length], rA, cx + nx * sCos, cy + sSin * 0.78, cz + nz * sCos, segU, segV)
    // 股 B（反相交织香槟金/珠光白，紧贴股 A 形成立体双螺旋）
    const rB = 0.42 + Math.sin(th) * 0.12
    const colB = i % 3 === 0 ? 0xffd85c : archPal[(i + 3) % archPal.length]
    k.ball(colB, rB, cx - nx * sCos, cy - sSin * 0.78 + 0.18, cz - nz * sCos, segU, segV)
    // 花艺绿叶与玫瑰点缀团沿拱门攀升
    if (!mobile && i % 4 === 0) {
      k.ball(0x4a923c, 0.34, cx + nx * (i % 8 === 0 ? 0.64 : -0.64), cy - 0.12, cz + nz * (i % 8 === 0 ? 0.64 : -0.64), 8, 6)
      k.ball(0xff78a4, 0.24, cx + nx * (i % 8 === 0 ? 0.72 : -0.72), cy + 0.08, cz + nz * (i % 8 === 0 ? 0.72 : -0.72), 8, 6)
    }
  }
  // 拱顶中心超大皮索蓝熊王冠雕塑球
  const mx = (a[0] + c[0]) * 0.5
  const mz = (a[1] + c[1]) * 0.5
  const my = (ya + yc) * 0.5 + 0.72 + archH
  k.ball(0x46a6f6, 0.92, mx, my + 0.78, mz, 16, 12)
  k.ball(0x6ec2ff, 0.38, mx - tx * 0.7, my + 1.46, mz - tz * 0.7, 10, 8)
  k.ball(0x6ec2ff, 0.38, mx + tx * 0.7, my + 1.46, mz + tz * 0.7, 10, 8)
  k.ball(0xffd24a, 0.42, mx, my + 1.78, mz, 10, 8)
}

/**
 * 小摊（局部 +z = 朝客人）：推车 + 柜台 + 轮 + 遮阳伞 + 货品 + 无字图标牌。
 * 摊主在 buildFestive 里按 STALL_VENDORS 以 GLOL 上半身并入静态网格（V2-BLOCKFIX R4），不在 stall() 里画。
 */
function stall(k: Kit, tone: number, goods: StallGoods, mobile: boolean): void {
  const C = STALL_TONES[tone % STALL_TONES.length]
  k.block(C.body, 2.0, 0.85, 1.1, 0, 0.3, 0)
  k.box(0xfff6e0, 2.12, 0.08, 1.24, 0, 1.19, 0.04)
  for (const e of [-1, 1]) {
    k.cyl(0x2a2a2e, 0.3, 0.3, 0.1, 6, e * 0.62, 0.3, 0.55, 0, Math.PI / 2)
    if (!mobile) k.cyl(0x2a2a2e, 0.3, 0.3, 0.1, 6, e * 0.62, 0.3, -0.65, 0, Math.PI / 2)
  }
  // 遮阳伞：立杆 + 主色伞面 + 白色裙边 + 顶球
  k.block(0xe8e8e8, 0.07, 1.7, 0.07, 0, 1.2, -0.25)
  k.cone(C.canopy, 1.55, 0.75, 8, 0, 2.75, -0.25)
  k.cyl(0xffffff, 1.56, 1.56, 0.22, 8, 0, 2.55, -0.25, Math.PI / 8, 0, 0, true)
  k.ball(0xffffff, 0.12, 0, 3.55, -0.25, 6, 4)
  // 图标牌（圆形色标，无字）
  k.box(0xffffff, 0.72, 0.5, 0.04, 0, 0.75, 0.57)
  k.cyl(C.canopy, 0.17, 0.17, 0.03, 8, 0, 0.75, 0.59, 0, Math.PI / 2)
  switch (goods) {
    case 'icecream':
      for (const [i, x] of [-0.6, 0, 0.6].entries()) {
        k.cyl(0xd8a050, 0.03, 0.13, 0.3, 5, x, 1.23, 0.2)
        k.ball([0xffb8d0, 0xb8f0d0, 0xfff0a0][i], 0.16, x, 1.62, 0.2, 6, 4)
      }
      break
    case 'popcorn':
      k.block(0xe8442e, 0.55, 0.55, 0.42, 0, 1.23, 0)
      k.block(0xffffff, 0.56, 0.12, 0.43, 0, 1.5, 0)
      k.ball(0xfff2c0, 0.3, 0, 1.85, 0, 6, 4)
      break
    case 'drinks':
      for (let i = 0; i < 4; i++) k.cyl([0xff8a3a, 0x7be05a, 0x3ab8ff, 0xff4f6e][i], 0.09, 0.09, 0.32, 6, -0.6 + i * 0.4, 1.23, 0.25)
      break
    case 'toys':
      for (let i = 0; i < 3; i++) k.ball(BALLOON[i * 2], 0.18, -0.55 + i * 0.55, 1.42, 0.15, 6, 4)
      k.block(0xffffff, 0.04, 0.9, 0.04, 0.85, 1.23, 0.3)
      k.box(0xffc83a, 0.4, 0.4, 0.03, 0.85, 2.2, 0.3, 0, 0, Math.PI / 4)
      break
    case 'snack':
      for (let i = 0; i < 3; i++) k.box([0xc84a2a, 0xe8a040, 0x8a5a2a][i], 0.08, 0.5, 0.08, -0.4 + i * 0.4, 1.48, 0.2, 0, 0.3)
      break
    case 'balloon':
      break
  }
}

// ── 动画件 ─────────────────────────────────────────────────────────────────────

/** 气球束：knot = 绳结世界点；n 只高细分珠光/夜光气球在结上方 2.4–3.4 m 错落飘曳。 */
function balloonBunch(out: FloatItem[], knot: THREE.Vector3, n: number, seed: number): void {
  const pal = [0xff6b8b, 0x58c4ff, 0xffd24a, 0xc98eff, 0x5ee0a4, 0xff9a52, 0xfff0d0]
  for (let i = 0; i < n; i++) {
    const a = i * 2.399 + seed * 6.283
    const r = 0.26 + 0.22 * (i % 3)
    const top = new THREE.Vector3(Math.sin(a) * r, 2.35 + 0.32 * (i % 4), Math.cos(a) * r)
    const col = pal[(i + Math.floor(seed * 10)) % pal.length]
    const g = bucketGeo(k => {
      k.beam(0xf7efe0, new THREE.Vector3(0, 0, 0), top, 0.011)
      k.ball(col, 0.31, top.x, top.y + 0.34, top.z, 12, 9, 1.18)
      k.cone(col, 0.05, 0.06, 6, top.x, top.y - 0.02, top.z, 0, Math.PI)
    })
    if (!g) continue
    g.translate(knot.x, knot.y, knot.z)
    out.push({ geo: g, center: knot.clone(), fx: 1, seed: (seed + i * 0.137) % 1 })
  }
}

function escapingBalloon(out: FloatItem[], at: THREE.Vector3, seed: number): void {
  const pal = [0xff6b8b, 0x58c4ff, 0xffd24a, 0xc98eff, 0x5ee0a4, 0xff9a52, 0xfff2c8]
  const col = pal[Math.floor(seed * 60) % pal.length]
  const g = bucketGeo(k => {
    k.beam(0xf7efe0, new THREE.Vector3(0, -1.05, 0), new THREE.Vector3(0, -0.32, 0), 0.011)
    k.ball(col, 0.34, 0, 0, 0, 12, 9, 1.18)
    k.cone(col, 0.05, 0.06, 6, 0, -0.37, 0, 0, Math.PI)
  })
  if (!g) return
  g.translate(at.x, at.y, at.z)
  out.push({ geo: g, center: at.clone(), fx: 2, seed })
}

/** 泡泡：平滑圆润球体（告别灰紫八面体菱块！）；owned → 合批后释放。 */
const bubbleTpl = () => new THREE.SphereGeometry(1, 10, 8)

function bubbles(out: FloatItem[], at: THREE.Vector3, n: number, seed: number): void {
  for (let i = 0; i < n; i++) {
    const r = 0.16 + 0.12 * ((i * 7) % 5) / 4
    const g = bucketGeo(k => k.geo(BUBBLE[i % BUBBLE.length], bubbleTpl(), 0, 0, 0, 0, 0, 0, r))
    if (!g) continue
    g.translate(at.x, at.y, at.z)
    out.push({ geo: g, center: at.clone(), fx: 3, seed: (seed + i / n + 0.03 * Math.sin(i * 12.9)) % 1 })
  }
}

function confetti(out: FloatItem[], at: THREE.Vector3, n: number, seed: number): void {
  for (let i = 0; i < n; i++) {
    const g = bucketGeo(k => k.plane(CONFETTI[i % CONFETTI.length], 0.18, 0.11, 0, 0, 0))
    if (!g) continue
    g.translate(at.x, at.y, at.z)
    out.push({ geo: g, center: at.clone(), fx: 4, seed: (seed + (i * 0.618034) % 1) % 1 })
  }
}

const FX_PARS = /* glsl */ `
attribute vec3 aCenter;
attribute vec2 aFx;
uniform float uFxTime;
mat2 mldFxRot( float a ) { float c = cos( a ); float s = sin( a ); return mat2( c, s, -s, c ); }
`
/** aFx.x：1 气球束缓摆（离结越高摆越大）/ 2 逃逸气球缓升 26 s / 3 泡泡 5.5 s 升起即破 / 4 彩纸 7 s burst 飘落。 */
const FX_BEGIN = /* glsl */ `
vec3 transformed = vec3( position );
{
  float fk = aFx.x;
  float sd = aFx.y;
  float ft = uFxTime;
  vec3 rel = position - aCenter;
  if ( fk < 1.5 ) {
    float h = max( rel.y, 0.0 );
    transformed += vec3( sin( ft * 1.1 + sd * 6.283 ), 0.35 * sin( ft * 1.7 + sd * 9.1 ), cos( ft * 0.9 + sd * 4.7 ) ) * ( 0.05 * h );
  } else if ( fk < 2.5 ) {
    float u = fract( ft / 26.0 + sd );
    float sc = smoothstep( 0.0, 0.03, u ) * ( 1.0 - smoothstep( 0.9, 1.0, u ) );
    vec3 drift = vec3( sin( u * 7.0 + sd * 20.0 ), 0.0, cos( u * 5.0 + sd * 11.0 ) ) * ( 3.0 * u );
    transformed = aCenter + rel * sc + drift + vec3( 0.0, u * 38.0, 0.0 );
  } else if ( fk < 3.5 ) {
    float u = fract( ft / 5.5 + sd );
    float sc = smoothstep( 0.0, 0.08, u ) * ( 1.0 - smoothstep( 0.86, 0.94, u ) );
    float a = sd * 6.283;
    vec3 drift = vec3( cos( a ) * 1.6 * u + 0.35 * sin( ft * 1.3 + sd * 30.0 ), u * 5.0, sin( a ) * 1.6 * u + 0.35 * cos( ft * 1.1 + sd * 17.0 ) );
    transformed = aCenter + rel * sc + drift;
  } else {
    float u = fract( ft / 7.0 + sd * 0.12 );
    float up = smoothstep( 0.0, 0.1, u );
    float y = 7.5 * up - 7.3 * max( 0.0, u - 0.1 ) / 0.9;
    float a = sd * 43.98;
    float r = 5.5 * sqrt( fract( sd * 13.7 ) ) * up;
    vec3 drift = vec3( cos( a ) * r + 0.4 * sin( ft * 2.3 + sd * 50.0 ), max( y, 0.03 ), sin( a ) * r + 0.4 * cos( ft * 1.9 + sd * 31.0 ) );
    float sc = smoothstep( 0.0, 0.02, u ) * ( 1.0 - smoothstep( 0.93, 1.0, u ) );
    vec3 q = rel;
    q.xy = mldFxRot( ft * 6.0 + sd * 40.0 ) * q.xy;
    q.yz = mldFxRot( ft * 4.3 + sd * 23.0 ) * q.yz;
    transformed = aCenter + q * sc + drift;
  }
}
`

const FX_FRAG_GLOSS = /* glsl */ `
{
  // 电影级气球清漆 Fresnel 高光 + 彩虹珠光 + 夜场内置 LED 柔和自发光（0 额外 DC！）
  vec3 vDir = normalize( cameraPosition - vMldW );
  vec3 wN = normalize( mldN );
  float ndv = clamp( abs( dot( wN, vDir ) ), 0.0, 1.0 );
  float fres = pow( 1.0 - ndv, 2.4 );
  vec3 halfV = normalize( vDir + normalize( vec3( 0.45, 0.82, 0.38 ) ) );
  float spec = pow( clamp( dot( wN, halfV ), 0.0, 1.0 ), 36.0 );
  vec3 irid = 0.5 + 0.5 * cos( 6.28318 * ( fres * 0.85 + vec3( 0.0, 0.33, 0.67 ) ) );
  reflectedLight.directDiffuse += vec3( 1.0, 0.98, 0.94 ) * spec * 0.78 + irid * fres * 0.34;
  // 入夜自动透出温润星河内光
  totalEmissiveRadiance += diffuseColor.rgb * ( 0.12 + fres * 0.45 ) * uMldNight * 0.72;
}
`

function fxMaterial(toon: ToonSet): THREE.MeshLambertMaterial {
  const mat = createToonMaterial(
    toon.tier,
    { key: 'festive-fx', side: THREE.DoubleSide, fragmentPars: 'uniform float uMldNight;', uniforms: { uFxTime: atmo.uTime }, clear: true },
    toon.uniforms,
  )
  // 顶点着色器里飞的彩纸 / 气球：far-keep 不烘进代理（静止位全叠在爆点）
  mat.userData.mldFx = true
  const toonCompile = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    toonCompile.call(mat, shader, renderer)
    let v = shader.vertexShader
    v = v.replace('#include <common>', () => `#include <common>\n${FX_PARS}`)
    v = v.replace('#include <begin_vertex>', () => FX_BEGIN)
    shader.vertexShader = v
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${FX_FRAG_GLOSS}`)
  }
  return mat
}

function mergeFloats(items: readonly FloatItem[]): THREE.BufferGeometry | null {
  let count = 0
  for (const it of items) count += it.geo.attributes.position.count
  if (!count) return null
  const pos = new Float32Array(count * 3)
  const nor = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const cen = new Float32Array(count * 3)
  const fx = new Float32Array(count * 2)
  let o = 0
  for (const it of items) {
    const g = it.geo
    const n = g.attributes.position.count
    pos.set(g.attributes.position.array as Float32Array, o * 3)
    nor.set(g.attributes.normal.array as Float32Array, o * 3)
    col.set(g.attributes.color.array as Float32Array, o * 3)
    for (let i = 0; i < n; i++) {
      cen[(o + i) * 3] = it.center.x
      cen[(o + i) * 3 + 1] = it.center.y
      cen[(o + i) * 3 + 2] = it.center.z
      fx[(o + i) * 2] = it.fx
      fx[(o + i) * 2 + 1] = it.seed
    }
    o += n
    g.dispose()
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  geo.setAttribute('aCenter', new THREE.BufferAttribute(cen, 3))
  geo.setAttribute('aFx', new THREE.BufferAttribute(fx, 2))
  geo.computeBoundingSphere()
  // 逃逸气球升 38 m、彩纸 / 泡泡外飘 6 m：包围球放大，免得视锥误剔
  if (geo.boundingSphere) geo.boundingSphere.radius += 40
  return geo
}

/**
 * 节庆小贩并进簇静态网格（不加 DC）：base = Bucket.build() 产物（position / normal / color / aPhase，可能还有 aPat / uv），
 * figures = GLOL 人形几何（position / normal / color，非索引）+ 站位矩阵。返回新几何：base 原样在前，人形按矩阵变换后接在后面，
 * 人形顶点 aPhase = 0、aPat = 0、uv = 0；color 直接用人形线性色。base 有的属性新几何都有、item size 不变；重算包围球 / 盒。不改动入参。
 */
export function mergeVendorFigures(
  base: THREE.BufferGeometry,
  figures: readonly { readonly geo: THREE.BufferGeometry; readonly m: THREE.Matrix4 }[],
): THREE.BufferGeometry {
  const baseIdx = base.index
  const basePos = base.attributes.position
  const baseCount = baseIdx ? baseIdx.count : (basePos ? basePos.count : 0)
  let total = baseCount
  for (const fig of figures) {
    const gp = fig.geo.attributes.position
    if (!gp) continue
    total += fig.geo.index ? fig.geo.index.count : gp.count
  }

  const arrays = new Map<string, Float32Array>()
  const out = new THREE.BufferGeometry()
  for (const name of Object.keys(base.attributes)) {
    const src = base.attributes[name]
    if (!src) continue
    const itemSize = src.itemSize
    const dst = new Float32Array(total * itemSize)
    if (!baseIdx && src instanceof THREE.BufferAttribute && src.array instanceof Float32Array && src.array.length >= baseCount * itemSize) {
      dst.set(src.array.subarray(0, baseCount * itemSize), 0)
    } else {
      for (let i = 0; i < baseCount; i++) {
        const k = baseIdx ? baseIdx.getX(i) : i
        const off = i * itemSize
        dst[off] = src.getX(k)
        if (itemSize >= 2) dst[off + 1] = src.getY(k)
        if (itemSize >= 3) dst[off + 2] = src.getZ(k)
        if (itemSize >= 4) dst[off + 3] = src.getW(k)
      }
    }
    arrays.set(name, dst)
    out.setAttribute(name, new THREE.BufferAttribute(dst, itemSize, src.normalized))
  }

  const outPos = arrays.get('position')
  const outNor = arrays.get('normal')
  const outCol = arrays.get('color')
  const colSize = base.attributes.color?.itemSize ?? 3
  const nm = new THREE.Matrix3()
  const v = new THREE.Vector3()
  const n = new THREE.Vector3()
  let o = baseCount
  for (const fig of figures) {
    const g = fig.geo
    const gp = g.attributes.position
    if (!gp) continue
    const gn = g.attributes.normal
    const gc = g.attributes.color
    const gi = g.index
    const len = gi ? gi.count : gp.count
    nm.getNormalMatrix(fig.m)
    for (let i = 0; i < len; i++) {
      const k = gi ? gi.getX(i) : i
      if (outPos) {
        v.fromBufferAttribute(gp, k).applyMatrix4(fig.m)
        outPos[o * 3] = v.x
        outPos[o * 3 + 1] = v.y
        outPos[o * 3 + 2] = v.z
      }
      if (outNor) {
        if (gn) n.fromBufferAttribute(gn, k).applyMatrix3(nm).normalize()
        else n.set(0, 1, 0)
        outNor[o * 3] = n.x
        outNor[o * 3 + 1] = n.y
        outNor[o * 3 + 2] = n.z
      }
      if (outCol) {
        const off = o * colSize
        if (gc) {
          outCol[off] = gc.getX(k)
          if (colSize >= 2) outCol[off + 1] = gc.getY(k)
          if (colSize >= 3) outCol[off + 2] = gc.getZ(k)
          if (colSize >= 4) outCol[off + 3] = gc.itemSize >= 4 ? gc.getW(k) : 1
        } else {
          outCol[off] = 1
          if (colSize >= 2) outCol[off + 1] = 1
          if (colSize >= 3) outCol[off + 2] = 1
          if (colSize >= 4) outCol[off + 3] = 1
        }
      }
      o++
    }
  }

  out.computeBoundingSphere()
  out.computeBoundingBox()
  return out
}

/**
 * 从 GLOL 人形静止底稿裁出上半身并经 simplifySoup 减面，平移至推车局部系做 x/z 限幅后，
 * 逐三角平面裁切到 y ≥ STALL_VENDOR_CLIP_Y（超预算自适应重减面）并重算平直法线。不改动入参。
 */
export function stallVendorGeometry(
  rest: FigureRest,
  side: 1 | -1,
  target: number,
): { geo: THREE.BufferGeometry; tris: number; clamped: number } | null {
  const cutY = STALL_VENDOR_CLIP_Y - STALL_VENDOR_LIFT
  const triCount = Math.floor(rest.n / 3)
  let kept = 0
  for (let t = 0; t < triCount; t++) {
    const o = t * 9
    if (Math.max(rest.pos[o + 1], rest.pos[o + 4], rest.pos[o + 7]) > cutY) kept++
  }
  if (kept === 0) return null

  const corners = kept * 3
  const soupPos = new Float32Array(corners * 3)
  const soupCol = new Float32Array(corners * 3)
  const soupLimb = new Uint8Array(corners)
  const soupFine = new Uint8Array(corners)
  let wt = 0
  for (let t = 0; t < triCount; t++) {
    const o = t * 9
    if (Math.max(rest.pos[o + 1], rest.pos[o + 4], rest.pos[o + 7]) <= cutY) continue
    const d = wt * 9
    for (let j = 0; j < 9; j++) {
      soupPos[d + j] = rest.pos[o + j]
      soupCol[d + j] = rest.col[o + j]
    }
    const lo = t * 3
    const ld = wt * 3
    soupLimb[ld] = rest.limb[lo]
    soupLimb[ld + 1] = rest.limb[lo + 1]
    soupLimb[ld + 2] = rest.limb[lo + 2]
    wt++
  }

  const soup: TriSoup = { pos: soupPos, col: soupCol, limb: soupLimb, fine: soupFine, corners }
  const budget = Math.max(1, Math.floor(target))
  const dx = side * STALL_VENDOR_X
  const { x: maxX, z: maxZ } = STALL_VENDOR_BOX
  const clipY = STALL_VENDOR_CLIP_Y
  const iv0 = new Float64Array(6)
  const iv1 = new Float64Array(6)

  const intersectEdge = (
    p: Float64Array,
    c: Float32Array,
    ia: number,
    ib: number,
    outV: Float64Array,
  ): void => {
    let a = ia * 3
    let b = ib * 3
    const ya0 = p[a + 1]
    const yb0 = p[b + 1]
    if (
      ya0 > yb0 ||
      (ya0 === yb0 && (p[a] > p[b] || (p[a] === p[b] && p[a + 2] > p[b + 2])))
    ) {
      const tmp = a
      a = b
      b = tmp
    }
    const ya = p[a + 1]
    const yb = p[b + 1]
    if (yb === clipY) {
      outV[0] = p[b]
      outV[1] = clipY
      outV[2] = p[b + 2]
      outV[3] = c[b]
      outV[4] = c[b + 1]
      outV[5] = c[b + 2]
      return
    }
    const dy = yb - ya
    const t = dy > 0 ? (clipY - ya) / dy : 0
    outV[0] = p[a] + (p[b] - p[a]) * t
    outV[1] = clipY
    outV[2] = p[a + 2] + (p[b + 2] - p[a + 2]) * t
    outV[3] = c[a] + (c[b] - c[a]) * t
    outV[4] = c[a + 1] + (c[b + 1] - c[a + 1]) * t
    outV[5] = c[a + 2] + (c[b + 2] - c[a + 2]) * t
  }

  let curTarget = budget
  let finalPos: Float32Array | null = null
  let finalCol: Float32Array | null = null
  let finalTris = 0
  let finalClamped = 0

  for (let attempt = 0; attempt < 4; attempt++) {
    const out = simplifySoup(soup, curTarget)
    if (out.tris <= 0) {
      finalPos = null
      finalCol = null
      finalTris = 0
      finalClamped = 0
      break
    }

    const vertCount = out.tris * 3
    const shifted = new Float64Array(vertCount * 3)
    let clamped = 0
    for (let i = 0; i < vertCount; i++) {
      const o = i * 3
      const rx = out.pos[o] + dx
      const ry = out.pos[o + 1] + STALL_VENDOR_LIFT
      const rz = out.pos[o + 2] + STALL_VENDOR_Z
      const cx = rx < -maxX ? -maxX : rx > maxX ? maxX : rx
      const cz = rz < -maxZ ? -maxZ : rz > maxZ ? maxZ : rz
      if (cx !== rx || cz !== rz) clamped++
      shifted[o] = cx
      shifted[o + 1] = ry
      shifted[o + 2] = cz
    }

    const maxVerts = out.tris * 6
    const clipPos = new Float32Array(maxVerts * 3)
    const clipCol = new Float32Array(maxVerts * 3)
    let outTris = 0

    const pushClippedTri = (
      x0: number,
      y0: number,
      z0: number,
      r0: number,
      g0: number,
      b0: number,
      x1: number,
      y1: number,
      z1: number,
      r1: number,
      g1: number,
      b1: number,
      x2: number,
      y2: number,
      z2: number,
      r2: number,
      g2: number,
      b2: number,
      dropDegenerate: boolean,
    ): void => {
      if (dropDegenerate) {
        const ax = x1 - x0
        const ay = y1 - y0
        const az = z1 - z0
        const bx = x2 - x0
        const by = y2 - y0
        const bz = z2 - z0
        const nx = ay * bz - az * by
        const ny = az * bx - ax * bz
        const nz = ax * by - ay * bx
        if (0.5 * Math.hypot(nx, ny, nz) < 1e-10) return
      }
      const d = outTris * 9
      clipPos[d] = x0
      clipPos[d + 1] = y0
      clipPos[d + 2] = z0
      clipPos[d + 3] = x1
      clipPos[d + 4] = y1
      clipPos[d + 5] = z1
      clipPos[d + 6] = x2
      clipPos[d + 7] = y2
      clipPos[d + 8] = z2
      clipCol[d] = r0
      clipCol[d + 1] = g0
      clipCol[d + 2] = b0
      clipCol[d + 3] = r1
      clipCol[d + 4] = g1
      clipCol[d + 5] = b1
      clipCol[d + 6] = r2
      clipCol[d + 7] = g2
      clipCol[d + 8] = b2
      outTris++
    }

    for (let t = 0; t < out.tris; t++) {
      const i0 = t * 3
      const i1 = i0 + 1
      const i2 = i0 + 2
      const a0 = shifted[i0 * 3 + 1] >= clipY
      const a1 = shifted[i1 * 3 + 1] >= clipY
      const a2 = shifted[i2 * 3 + 1] >= clipY
      const above = (a0 ? 1 : 0) + (a1 ? 1 : 0) + (a2 ? 1 : 0)

      if (above === 0) continue

      if (above === 3) {
        // 三点均在裁切面上方：原样保留（含 x/z 限幅压扁三角，维持封闭拓扑，法线走退化兜底）
        const o0 = i0 * 3
        const o1 = i1 * 3
        const o2 = i2 * 3
        pushClippedTri(
          shifted[o0], shifted[o0 + 1], shifted[o0 + 2],
          out.col[o0], out.col[o0 + 1], out.col[o0 + 2],
          shifted[o1], shifted[o1 + 1], shifted[o1 + 2],
          out.col[o1], out.col[o1 + 1], out.col[o1 + 2],
          shifted[o2], shifted[o2 + 1], shifted[o2 + 2],
          out.col[o2], out.col[o2 + 1], out.col[o2 + 2],
          false,
        )
        continue
      }

      if (above === 1) {
        let ia: number
        let ib: number
        let ic: number
        if (a0) {
          ia = i0
          ib = i1
          ic = i2
        } else if (a1) {
          ia = i1
          ib = i2
          ic = i0
        } else {
          ia = i2
          ib = i0
          ic = i1
        }
        intersectEdge(shifted, out.col, ia, ib, iv0)
        intersectEdge(shifted, out.col, ia, ic, iv1)
        const oa = ia * 3
        pushClippedTri(
          shifted[oa], shifted[oa + 1], shifted[oa + 2],
          out.col[oa], out.col[oa + 1], out.col[oa + 2],
          iv0[0], iv0[1], iv0[2], iv0[3], iv0[4], iv0[5],
          iv1[0], iv1[1], iv1[2], iv1[3], iv1[4], iv1[5],
          true,
        )
        continue
      }

      // above === 2：唯一在下点循环移至第 3 位，四边形 (a, b, iBC, iAC) 拆两三角并保持原绕序
      let ia: number
      let ib: number
      let ic: number
      if (!a2) {
        ia = i0
        ib = i1
        ic = i2
      } else if (!a0) {
        ia = i1
        ib = i2
        ic = i0
      } else {
        ia = i2
        ib = i0
        ic = i1
      }
      intersectEdge(shifted, out.col, ib, ic, iv0)
      intersectEdge(shifted, out.col, ia, ic, iv1)
      const oa = ia * 3
      const ob = ib * 3
      pushClippedTri(
        shifted[oa], shifted[oa + 1], shifted[oa + 2],
        out.col[oa], out.col[oa + 1], out.col[oa + 2],
        shifted[ob], shifted[ob + 1], shifted[ob + 2],
        out.col[ob], out.col[ob + 1], out.col[ob + 2],
        iv0[0], iv0[1], iv0[2], iv0[3], iv0[4], iv0[5],
        true,
      )
      pushClippedTri(
        shifted[oa], shifted[oa + 1], shifted[oa + 2],
        out.col[oa], out.col[oa + 1], out.col[oa + 2],
        iv0[0], iv0[1], iv0[2], iv0[3], iv0[4], iv0[5],
        iv1[0], iv1[1], iv1[2], iv1[3], iv1[4], iv1[5],
        true,
      )
    }

    finalPos = clipPos
    finalCol = clipCol
    finalTris = outTris
    finalClamped = clamped

    if (outTris <= budget || curTarget <= 1) break
    curTarget = Math.max(1, curTarget - Math.max(1, outTris - budget))
  }

  if (finalTris <= 0 || !finalPos || !finalCol) return null

  const vertCount = finalTris * 3
  const pos = finalPos.slice(0, vertCount * 3)
  const col = finalCol.slice(0, vertCount * 3)
  const nor = new Float32Array(vertCount * 3)

  for (let t = 0; t < finalTris; t++) {
    const o = t * 9
    const ax = pos[o + 3] - pos[o]
    const ay = pos[o + 4] - pos[o + 1]
    const az = pos[o + 5] - pos[o + 2]
    const bx = pos[o + 6] - pos[o]
    const by = pos[o + 7] - pos[o + 1]
    const bz = pos[o + 8] - pos[o + 2]
    let nx = ay * bz - az * by
    let ny = az * bx - ax * bz
    let nz = ax * by - ay * bx
    const len = Math.hypot(nx, ny, nz)
    if (len > 1e-12) {
      nx /= len
      ny /= len
      nz /= len
    } else {
      nx = 0
      ny = 1
      nz = 0
    }
    nor[o] = nx
    nor[o + 1] = ny
    nor[o + 2] = nz
    nor[o + 3] = nx
    nor[o + 4] = ny
    nor[o + 5] = nz
    nor[o + 6] = nx
    nor[o + 7] = ny
    nor[o + 8] = nz
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  geo.computeBoundingSphere()
  return { geo, tris: finalTris, clamped: finalClamped }
}

// ── 簇 ─────────────────────────────────────────────────────────────────────────

interface StallVendorSlot {
  readonly m: THREE.Matrix4
  readonly side: 1 | -1
}

interface Cluster {
  readonly group: THREE.Group
  readonly center: XZ
  readonly anchors: PropAnchor[]
  readonly vendors: readonly THREE.Matrix4[]
  readonly stallVendors: readonly StallVendorSlot[]
  readonly stat: THREE.Mesh | null
  readonly fx: THREE.Mesh | null
}

function finishCluster(
  name: string,
  center: XZ,
  statics: Bucket,
  floats: FloatItem[],
  anchors: PropAnchor[],
  vendors: readonly THREE.Matrix4[],
  stallVendors: readonly StallVendorSlot[],
  toon: ToonSet,
  fxMat: THREE.MeshLambertMaterial,
  mobile: boolean,
): Cluster {
  const group = new THREE.Group()
  group.name = `mld-festive-${name}`
  let stat: THREE.Mesh | null = null
  const sg = statics.build()
  if (sg) {
    stat = new THREE.Mesh(sg, toon.slot('cutout', sg))
    stat.name = `mld-festive-${name}-static`
    stat.castShadow = false
    stat.receiveShadow = !mobile
    stat.matrixAutoUpdate = false
    stat.userData.stallSlots = stallVendors.length
    // 验收脚本用：每个摊主站位 [x, y, z, ry, side]（簇局部 = 园区坐标）
    stat.userData.stallSlotPose = stallVendors.map(s => [s.m.elements[12], s.m.elements[13], s.m.elements[14], Math.atan2(s.m.elements[8], s.m.elements[10]), s.side])
    group.add(stat)
  }
  let fx: THREE.Mesh | null = null
  const fg = mergeFloats(floats)
  if (fg) {
    fx = new THREE.Mesh(fg, fxMat)
    fx.name = `mld-festive-${name}-fx`
    fx.castShadow = false
    fx.receiveShadow = false
    fx.matrixAutoUpdate = false
    group.add(fx)
  }
  return { group, center, anchors, vendors, stallVendors, stat, fx }
}

/**
 * 建样板区 C / E 层。extra = 园区附加障碍（b.extra）：先用来判 walkable，再把摊位 / 立杆 / 小贩追加进去。
 * 必须在 releaseTemplates() 之前调用（Kit 模板几何）。
 */
export function buildFestive(toon: ToonSet, extra: MldObstacle[], tier: MldTier = toon.tier): FestiveLayer {
  const mobile = tier === 'mobile'
  const nearM = NEAR_M[tier]
  const fxMat = fxMaterial(toon)
  const clusters: Cluster[] = []

  // ── 正门簇（门前广场 + 门内广场 + 湖滨路口） ──
  {
    const st = new Bucket()
    const k = new Kit(st)
    const fl: FloatItem[] = []
    const an: PropAnchor[] = []
    const vn: THREE.Matrix4[] = []
    const sv: StallVendorSlot[] = []
    const addPoles = (poles: readonly XZ[]): XZ[] => {
      const ok: XZ[] = []
      for (const p of poles) {
        const q = settle(p, 0.35, extra)
        if (q) ok.push(q)
      }
      return ok
    }
    // 彩旗串：门前东西向进场线上空（t5 机位前景）、门内湖滨路口（t10 机位北望）、东缘停车场边
    for (const line of [
      [[121.5, 245.5], [121.5, 254.5], [121.5, 263.5]],
      [[88.5, 238.5], [99.5, 238.5]],
      [[149, 240], [149, 251], [149, 262]],
    ] as const) {
      const poles = addPoles(line as readonly XZ[])
      if (poles.length < 2) continue
      bunting(k, poles, mobile)
      for (const [x, z] of poles) extra.push(circle(x, z, 0.12, 'festive-pole'))
      const mid = poles[Math.floor(poles.length / 2)]
      an.push({ kind: 'flags', x: mid[0], z: mid[1], y: 4 })
    }
    // 气球拱门：跨 #148 园路（票口外 6 m，两脚在排队栏外侧 7.2 m）
    {
      const R0: XZ = [104.4, 254.7]
      const R1: XZ = [120.9, 253.6]
      const L = Math.hypot(R1[0] - R0[0], R1[1] - R0[1])
      const ux = (R1[0] - R0[0]) / L
      const uz = (R1[1] - R0[1]) / L
      const s = 6
      const foot = (off: number): XZ => [R0[0] + s * ux + off * uz, R0[1] + s * uz - off * ux]
      const a = settle(foot(7.2), 0.5, extra)
      const c = settle(foot(-7.2), 0.5, extra)
      if (a && c) {
        balloonArch(k, a, c, 6.2, mobile)
        extra.push(circle(a[0], a[1], 0.5, 'festive-arch'), circle(c[0], c[1], 0.5, 'festive-arch'))
        an.push({ kind: 'balloons', x: (a[0] + c[0]) / 2, z: (a[1] + c[1]) / 2, y: 5 })
      }
    }
    // 门前 6 摊
    GATE_STALLS.forEach((d, i) => {
      const q = settle(d.at, 1.3, extra)
      if (!q) return
      const ry = yawTo(q, d.face)
      const y = groundHeight(q[0], q[1])
      const ks = k.at(q[0], y, q[1], ry)
      stall(ks, i, d.goods, mobile)
      if (STALL_VENDORS.gate) sv.push({ m: ks.m, side: i % 2 ? -1 : 1 })
      extra.push(circle(q[0], q[1], 1.2, 'festive-stall'))
      an.push({ kind: 'stall', x: q[0], z: q[1], y: 1.5 })
      if (d.goods === 'balloon') {
        const knot = new THREE.Vector3(q[0] + Math.cos(ry) * 1.3, y + 1.2, q[1] - Math.sin(ry) * 1.3)
        balloonBunch(fl, knot, mobile ? 5 : 10, 0.11 * i)
        // 让门外落客迎宾气球花车可直接按 F 打开气球工坊（免费尝鲜夜光波波球！）
        extra.push(circle(knot.x, knot.z, 0.25, 'dress-balloon-stall'))
        an.push({ kind: 'balloons', x: knot.x, z: knot.z, y: 3.5 })
      }
    })
    // 门内气球小贩（t10 机位右前）+ 假山东侧系桩气球
    for (const [p, figure, seed] of [[[97.5, 244.5], true, 0.41], [[137.5, 251.5], false, 0.73]] as const) {
      const q = settle(p as XZ, 0.45, extra)
      if (!q) continue
      const y = groundHeight(q[0], q[1])
      if (figure) vn.push(k.at(q[0], y, q[1], yawTo(q, [92, 252])).m)
      else k.block(0xf4efe4, 0.08, 1.2, 0.08, q[0], y, q[1])
      extra.push(circle(q[0], q[1], 0.35, 'festive-vendor'))
      balloonBunch(fl, new THREE.Vector3(q[0] + (figure ? 0.3 : 0), y + (figure ? 1.4 : 1.2), q[1]), mobile ? 5 : 8, seed)
      an.push({ kind: 'balloons', x: q[0], z: q[1], y: 3.5 })
      if (figure) an.push({ kind: 'vendor', x: q[0], z: q[1], y: 1.2 })
    }
    // 逃逸/许愿气球流：园内灵湖与门楼墙后定时升空（园外刚下大巴就能看见墙内溢出的浪漫气球雨！）
    for (const [i, [x, z]] of ([[130, 246], [110, 263], [95, 240], [102, 246], [92, 258], [114, 243], [86, 224]] as const).entries()) {
      escapingBalloon(fl, new THREE.Vector3(x, groundHeight(x, z) + 2.2, z), i / 7 + 0.04)
    }
    // 泡泡：门内泡泡机（t10 机位左前）+ 门洞与正门广场迎宾彩虹泡泡流
    {
      const q = settle([88.0, 244.5], 0.45, extra)
      if (q) {
        const y = groundHeight(q[0], q[1])
        k.block(0x5a8ad8, 0.6, 0.7, 0.5, q[0], y, q[1])
        k.box(0xffc83a, 0.44, 0.3, 0.44, q[0], y + 0.85, q[1])
        k.cyl(0xffffff, 0.12, 0.16, 0.25, 6, q[0], y + 1.0, q[1] + 0.15)
        extra.push(circle(q[0], q[1], 0.45, 'festive-bubbles'))
        bubbles(fl, new THREE.Vector3(q[0], y + 1.2, q[1]), mobile ? 10 : 22, 0.2)
        an.push({ kind: 'bubbles', x: q[0], z: q[1], y: 2.5 })
      }
      bubbles(fl, new THREE.Vector3(100.5, groundHeight(100.5, 256.5) + 1.6, 256.5), mobile ? 6 : 14, 0.6)
      bubbles(fl, new THREE.Vector3(122.0, groundHeight(122.0, 252.5) + 1.6, 252.5), mobile ? 5 : 12, 0.33)
      an.push({ kind: 'bubbles', x: 100.5, z: 256.5, y: 2.5 })
    }
    // 彩纸：过闸处（闸机内侧）每 7 s 一爆
    {
      const x = 98.5
      const z = 254.7
      confetti(fl, new THREE.Vector3(x, groundHeight(x, z) + 0.5, z), mobile ? 40 : 80, 0.3)
      an.push({ kind: 'confetti', x, z, y: 4 })
    }
    clusters.push(finishCluster('gate', [118, 252], st, fl, an, vn, sv, toon, fxMat, mobile))
  }

  // ── 中国城簇（城门西侧石板广场 + 精舍街） ──
  {
    const st = new Bucket()
    const k = new Kit(st)
    const fl: FloatItem[] = []
    const an: PropAnchor[] = []
    const vn: THREE.Matrix4[] = []
    const sv: StallVendorSlot[] = []
    for (const line of [
      [P(117, 169.6), P(117, 182.6)],
      [P(109.5, 169.8), P(109.5, 182.4)],
    ]) {
      const poles: XZ[] = []
      for (const p of line) {
        const q = settle(p, 0.35, extra)
        if (q) poles.push(q)
      }
      if (poles.length < 2) continue
      bunting(k, poles, mobile)
      for (const [x, z] of poles) extra.push(circle(x, z, 0.12, 'festive-pole'))
      an.push({ kind: 'flags', x: (poles[0][0] + poles[1][0]) / 2, z: (poles[0][1] + poles[1][1]) / 2, y: 4 })
    }
    // 城门广场气球小贩（吉祥物 #2 巡游线南侧）
    {
      const q = settle(P(121.5, 183.5), 0.45, extra)
      if (q) {
        const y = groundHeight(q[0], q[1])
        vn.push(k.at(q[0], y, q[1], yawTo(q, P(116, 176))).m)
        extra.push(circle(q[0], q[1], 0.35, 'festive-vendor'))
        balloonBunch(fl, new THREE.Vector3(q[0] + 0.3, y + 1.4, q[1]), mobile ? 5 : 8, 0.57)
        an.push({ kind: 'balloons', x: q[0], z: q[1], y: 3.5 }, { kind: 'vendor', x: q[0], z: q[1], y: 1.2 })
      }
    }
    // 精舍街 8 摊
    const street = Pline([[146.3, 175.8], [170.6, 179.3], [203.5, 171.7]])
    const seg: { a: XZ; ux: number; uz: number; s0: number; len: number }[] = []
    let acc = 0
    for (let i = 0; i + 1 < street.length; i++) {
      const a = street[i]
      const c = street[i + 1]
      const len = Math.hypot(c[0] - a[0], c[1] - a[1])
      seg.push({ a, ux: (c[0] - a[0]) / len, uz: (c[1] - a[1]) / len, s0: acc, len })
      acc += len
    }
    const onStreet = (s: number, off: number): { p: XZ; c: XZ } => {
      const g = seg.find(e => s <= e.s0 + e.len) ?? seg[seg.length - 1]
      const u = Math.min(g.len, Math.max(0, s - g.s0))
      const c: XZ = [g.a[0] + g.ux * u, g.a[1] + g.uz * u]
      // 左法线 = (uz, −ux)
      return { p: [c[0] + off * g.uz, c[1] - off * g.ux], c }
    }
    STREET_STALL_S.forEach((s0, i) => {
      const side = i % 2 ? -1 : 1
      let placed: { p: XZ; c: XZ } | null = null
      for (const ds of [0, 2, -2, 4, -4]) {
        for (const off of [3.3, 2.9]) {
          const cand = onStreet(Math.min(acc - 1, Math.max(1, s0 + ds)), side * off)
          if (walkable(cand.p[0], cand.p[1], 1.3, extra)) {
            placed = cand
            break
          }
        }
        if (placed) break
      }
      if (!placed) return
      const { p, c } = placed
      const ry = yawTo(p, c)
      const y = groundHeight(p[0], p[1])
      const goods = STREET_STALL_GOODS[i % STREET_STALL_GOODS.length]
      const ks = k.at(p[0], y, p[1], ry)
      stall(ks, i + 1, goods, mobile)
      if (STALL_VENDORS.street) sv.push({ m: ks.m, side: i % 2 ? -1 : 1 })
      extra.push(circle(p[0], p[1], 1.2, 'festive-stall'))
      an.push({ kind: 'stall', x: p[0], z: p[1], y: 1.5 })
      if (goods === 'balloon') {
        const knot = new THREE.Vector3(p[0] + Math.cos(ry) * 1.3, y + 1.2, p[1] - Math.sin(ry) * 1.3)
        balloonBunch(fl, knot, mobile ? 5 : 8, 0.29)
        an.push({ kind: 'balloons', x: knot.x, z: knot.z, y: 3.5 })
      }
    })
    for (const [i, [x, z]] of [P(114, 178), P(172, 182)].entries()) {
      escapingBalloon(fl, new THREE.Vector3(x, groundHeight(x, z) + 2.2, z), 0.5 + i * 0.27)
    }
    const sc = P(150, 176)
    clusters.push(finishCluster('china', sc, st, fl, an, vn, sv, toon, fxMat, mobile))
  }

  // ── R1b-6a：西部 / 梦幻 / 海盗三区簇（landFestiveDefs） ──
  for (const d of landFestiveDefs()) {
    const st = new Bucket()
    const k = new Kit(st)
    const fl: FloatItem[] = []
    const an: PropAnchor[] = []
    const vn: THREE.Matrix4[] = []
    const spot = (p: XZ, r: number): XZ | null => {
      const q = settle(p, r, extra)
      return q && !onShotAxis(q[0], q[1]) ? q : null
    }
    for (const g of d.garlands) {
      const poles: XZ[] = []
      for (const e of [1, -1]) {
        const q = spot(off2(g.c, g.u, 0, e * g.r), 0.35)
        if (q) poles.push(q)
      }
      if (poles.length < 2) continue
      bunting(k, poles, mobile, d.palette)
      for (const [x, z] of poles) extra.push(circle(x, z, 0.12, 'festive-pole'))
      an.push({ kind: 'flags', x: g.c[0], z: g.c[1], y: 4 })
    }
    d.vendors.forEach((v, i) => {
      const q = spot(v.at, 0.45)
      if (!q) return
      const y = groundHeight(q[0], q[1])
      vn.push(k.at(q[0], y, q[1], yawTo(q, v.face)).m)
      extra.push(circle(q[0], q[1], 0.35, 'festive-vendor'))
      balloonBunch(fl, new THREE.Vector3(q[0] + 0.3, y + 1.4, q[1]), mobile ? 5 : 8, 0.17 + 0.23 * i)
      an.push({ kind: 'balloons', x: q[0], z: q[1], y: 3.5 }, { kind: 'vendor', x: q[0], z: q[1], y: 1.2 })
    })
    d.escapes.forEach(([x, z], i) => escapingBalloon(fl, new THREE.Vector3(x, groundHeight(x, z) + 2.2, z), 0.13 + i * 0.31))
    if (d.bubbles) {
      const q = spot(d.bubbles, 0.45)
      if (q) {
        const y = groundHeight(q[0], q[1])
        k.block(0xff7ab8, 0.6, 0.7, 0.5, q[0], y, q[1])
        k.box(0x6ec6f0, 0.44, 0.3, 0.44, q[0], y + 0.85, q[1])
        k.cyl(0xffffff, 0.12, 0.16, 0.25, 6, q[0], y + 1.0, q[1] + 0.15)
        extra.push(circle(q[0], q[1], 0.45, 'festive-bubbles'))
        bubbles(fl, new THREE.Vector3(q[0], y + 1.2, q[1]), mobile ? 10 : 20, 0.47)
        an.push({ kind: 'bubbles', x: q[0], z: q[1], y: 2.5 })
      }
    }
    clusters.push(finishCluster(d.name, d.center, st, fl, an, vn, [], toon, fxMat, mobile))
  }

  pennantGeo?.dispose()
  pennantGeo = null

  let onSwap: ((mesh: THREE.Mesh) => void) | null = null
  // 小贩 = 园内游客同款 GLOL 人形（模板到了才并进各簇静态网格；Node / 烘焙失败 / 未就绪时一直不画人，绝不回退积木人）
  glolCrowdTemplates().then(list => {
    if (list.length === 0) return
    const adults = list.filter(t => t.age === 1 || t.age === 2)
    const pool = adults.length > 0 ? adults : list
    const cache = new Map<number, THREE.BufferGeometry>()
    const stallRestCache = new Map<number, FigureRest>()
    const stallGeoCache = new Map<string, { geo: THREE.BufferGeometry; tris: number; clamped: number } | null>()
    const stallTarget = vendorTrisFor(tier)
    let idx = 0
    try {
      for (const c of clusters) {
        if (!c.stat || (c.vendors.length === 0 && c.stallVendors.length === 0)) continue
        const figs: { readonly geo: THREE.BufferGeometry; readonly m: THREE.Matrix4 }[] = []
        for (const m of c.vendors) {
          const pi = idx % pool.length
          idx++
          let geo = cache.get(pi)
          if (!geo) {
            const tpl = pool[pi]
            if (!tpl) continue
            geo = figureGeometry(figureRest(tpl.geometry))
            cache.set(pi, geo)
          }
          figs.push({ geo, m })
        }
        let stallCount = 0
        let stallTris = 0
        let stallClamped = 0
        for (const slot of c.stallVendors) {
          const pi = idx % pool.length
          idx++
          const key = `${pi}:${slot.side}`
          let item = stallGeoCache.get(key)
          if (item === undefined) {
            let rest = stallRestCache.get(pi)
            if (!rest) {
              const tpl = pool[pi]
              if (!tpl) continue
              const src = tpl.nearGeometry ?? tpl.geometry
              rest = figureRest(src)
              stallRestCache.set(pi, rest)
            }
            item = stallVendorGeometry(rest, slot.side, stallTarget)
            stallGeoCache.set(key, item)
          }
          if (!item) continue
          figs.push({ geo: item.geo, m: slot.m })
          stallCount++
          stallTris += item.tris
          stallClamped += item.clamped
        }
        if (figs.length === 0) continue
        const merged = mergeVendorFigures(c.stat.geometry, figs)
        c.stat.geometry.dispose()
        c.stat.geometry = merged
        onSwap?.(c.stat)
        c.stat.userData.stallVendors = stallCount
        c.stat.userData.stallVendorTris = stallTris
        c.stat.userData.stallVendorClamped = stallClamped
      }
    } finally {
      for (const g of cache.values()) g.dispose()
      for (const item of stallGeoCache.values()) item?.geo.dispose()
    }
  }).catch(err => {
    // 并网失败就不画小贩（各簇静态网格保持原样），不回退积木人
    console.warn('Merryland festive vendors merge failed, vendors hidden', err)
  })

  const group = new THREE.Group()
  group.name = 'mld-festive'
  for (const c of clusters) group.add(c.group)
  const tmp = new THREE.Vector3()
  return {
    group,
    setOnSwap(fn) {
      onSwap = fn
    },
    get triangles() {
      let n = 0
      for (const c of clusters) {
        if (c.stat) n += (c.stat.geometry.attributes.position?.count ?? 0) / 3
        if (c.fx) n += (c.fx.geometry.attributes.position?.count ?? 0) / 3
      }
      return n
    },
    step(px, pz) {
      for (const c of clusters) c.group.visible = Math.hypot(px - c.center[0], pz - c.center[1]) <= nearM
    },
    kindsInView(frustum, cam, offset, out) {
      for (const c of clusters) {
        if (!c.group.visible) continue
        for (const a of c.anchors) {
          if (out.has(a.kind)) continue
          tmp.set(a.x, groundHeight(a.x, a.z) + a.y, a.z).add(offset)
          if (tmp.distanceTo(cam) <= PROP_VIEW_M && frustum.containsPoint(tmp)) out.add(a.kind)
        }
      }
    },
  }
}

/** 片区卡道具 → atmos 陈设种类（同类合并：长花池 = 花坛、高旗 = 旗）。 */
export function propCategory(kind: string): string {
  switch (kind) {
    case 'flag-tall':
      return 'flags'
    case 'long-bed':
      return 'flowerbed'
    case 'gate-lantern':
      return 'lantern'
    default:
      return kind
  }
}

/** 片区卡道具 / 吉祥物点按同一规则测入画。 */
export function propKindsInView(anchors: readonly PropAnchor[], frustum: THREE.Frustum, cam: THREE.Vector3, offset: THREE.Vector3, out: Set<string>): void {
  const v = new THREE.Vector3()
  for (const a of anchors) {
    if (out.has(a.kind)) continue
    v.set(a.x, groundHeight(a.x, a.z) + a.y, a.z).add(offset)
    if (v.distanceTo(cam) <= PROP_VIEW_M && frustum.containsPoint(v)) out.add(a.kind)
  }
}
