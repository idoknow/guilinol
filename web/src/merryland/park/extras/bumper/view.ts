/**
 * 碰碰车场景件（L2 · THREE）。
 *
 * - 静态 1 网格：暖灰底座 · 石板灰车场（钢板缝 + 中心鹅黄圈 + 车位白线）· 黑橡胶护栏腰缠鹅黄条 · 白石矮墙 + 铸铁栏 ·
 *   深蓝紫立柱托起的灯架（三角彩旗垂边 + 横跨场子的灯串）· 东面入口匾「碰碰车」· 两口之间的珊瑚粉售票亭 · 闸座。
 * - 动态合批 1 网格（batch.ts）：8 辆车（裙边 · 车盆 · 后背罩 · 前鼻 · 座椅 · 方向盘 · 导电杆小旗）、8 位司机（GLOL 同款游客，坐姿、手扶方向盘；模板到了才追加）、火花、彩纸、两道闸杆。
 * - 桌面档灯泡单独进夜灯槽（+1 DC，入夜发光）；移动档灯泡并进静态、少一半。合计桌面 3 DC、移动 2 DC。
 * - 色值只取 style/palette.ts（europe 色板 + 细分色），司机沿用烘焙游客色；不投影。局部系见 site.ts（园区平移，不转）。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../kit.ts'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from '../../style/palette.ts'
import type { ToonSet } from '../../style/toon.ts'
import type { MldTier } from '../../core/types.ts'
import { groundHeight } from '../../terrain.ts'
import { LIMB_LEG_L, LIMB_LEG_R } from '../../life/guest-codes.ts'
import { figureGeometry, figureRest, swingLimbs } from '../../life/glol-bake.ts'
import { glolCrowdTemplates } from '../../life/glol-people.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import { DynBatch, type DynPiece } from './batch.ts'
import { paintSign } from './sign.ts'
import type { CarView } from './rules.ts'
import { ARCH, BUMP_SITE, slotAt } from './site.ts'

const E = MLD_LAND_PALETTE.europe
const ET = MLD_LAND_TONES.europe
const YELLOW = E.primary[0]
const CORAL = E.primary[1]
const INDIGO = E.primary[2]
const STONE = E.primary[3]
const SLATE = E.roof[0]
const BRICK = E.roof[1]
const TEAL = E.roof[2]
const BLACK = E.accent[1]
const CREAM = ET.trimWarm
const PLINTH = ET.plinth
const BLUE = ET.scaleBlue
const FLOOR = ET.eaveUnder
const DRUM = ET.lanternDrum
const IRON = ET.iron
const BULB = E.nightWarm

/** 车场地面（局部 y）。 */
export const FLOOR_Y = 0.065
/** 座椅顶面 y（座椅 box 中心 0.56、高 0.1）与司机髋部 z。 */
const SEAT_TOP = 0.61
const HIP_Z = -0.2
/** 坐姿手扶方向盘摆臂角（只摆两臂）。 */
const STEER_ANGLES = [0, 0, 0, -0.95, -0.95] as const
/** 车身 / 压边色：0 号车（本机）砖红。 */
const CAR: readonly (readonly [number, number])[] = [
  [BRICK, CREAM],
  [YELLOW, INDIGO],
  [BLUE, CREAM],
  [CORAL, INDIGO],
  [TEAL, CREAM],
  [INDIGO, YELLOW],
  [CREAM, BRICK],
  [SLATE, CREAM],
]
const CONFETTI = [YELLOW, CORAL, CREAM, TEAL, BLUE]
const V2 = THREE.Vector2

export interface BumpView {
  readonly group: THREE.Group
  readonly triangles: number
  /** 车场地面（园区局部 y）。 */
  readonly floorY: number
  /**
   * 每帧：cars = 本局的车（null = 没开局，车停在车位）；riders = 有人坐着的车位（司机显形）；
   * gates = 入口 / 出口闸开度目标（0 关 1 开）。
   */
  step(dt: number, cars: readonly CarView[] | null, riders: ReadonlySet<number>, gates: readonly [number, number]): void
  /** 两车相撞：两边晃、冒火花（局部 x / z 为碰撞点）。 */
  bump(a: number, b: number, x: number, z: number, power: number): void
  wall(slot: number, x: number, z: number, power: number): void
  /** 三连撞：车上喷彩纸。 */
  combo(slot: number): void
  clear(): void
  dispose(): void
}

const poly = (pts: readonly (readonly [number, number])[]) => new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new V2(x, y))))

// ── 静态件 ──────────────────────────────────────────────────────────────

function arena(k: Kit, night: Kit, mobile: boolean, temp: THREE.BufferGeometry[]): void {
  const S = BUMP_SITE
  const FY = FLOOR_Y
  const seg = mobile ? 6 : 8
  const own = <G extends THREE.BufferGeometry>(g: G): G => {
    temp.push(g)
    return g
  }
  const flat = -Math.PI / 2

  // 底座 + 车场钢板
  k.block(PLINTH, 2 * S.outW + 0.3, 0.17, 2 * S.outD + 0.3, 0, -0.12, 0)
  k.block(FLOOR, 2 * (S.hw + S.rail), 0.015, 2 * (S.hd + S.rail), 0, 0.05, 0)
  // 钢板缝（2 m 一格）
  for (let x = -6; x <= 6; x += 2) if (Math.abs(x) < S.hw - 0.2) k.plane(SLATE, 0.035, 2 * S.hd, x, FY + 0.002, 0, 0, flat)
  for (let z = -4; z <= 4; z += 2) if (z > -4) k.plane(SLATE, 2 * S.hw, 0.035, 0, FY + 0.002, z, 0, flat)
  // 中心鹅黄圈 + 珊瑚小圈
  k.geo(YELLOW, own(new THREE.RingGeometry(1.55, 1.8, mobile ? 18 : 28)), 0, FY + 0.003, 0.4, 0, flat, 0, 1, false)
  if (!mobile) k.geo(CORAL, own(new THREE.RingGeometry(0.45, 0.6, 16)), 0, FY + 0.003, 0.4, 0, flat, 0, 1, false)
  // 车位白线
  for (let i = 0; i <= S.slots; i++) {
    const x = S.slotX0 + S.slotDx / 2 - S.slotDx * i
    k.plane(CREAM, 0.05, 1.5, x, FY + 0.003, -S.hd + 0.75, 0, flat)
  }
  k.plane(CREAM, S.slotDx * S.slots, 0.05, S.slotX0 - (S.slotDx * (S.slots - 1)) / 2, FY + 0.003, -S.hd + 1.5, 0, flat)

  // 橡胶护栏（黑）+ 鹅黄腰带；矮墙（白石）+ 奶油压顶 + 铸铁栏。东面两段口（入口 / 出口）断开。
  const RO = S.hw + S.rail
  const RD = S.hd + S.rail
  const WALL_H = 0.66
  const IRON_Y = 0.05 + WALL_H + 0.05
  const rect = (c: number, x0: number, x1: number, z0: number, z1: number, y: number, h: number) =>
    k.block(c, x1 - x0, h, z1 - z0, (x0 + x1) / 2, y, (z0 + z1) / 2)
  const rail = (x0: number, x1: number, z0: number, z1: number) => {
    rect(BLACK, x0, x1, z0, z1, 0.05, 0.36)
    k.box(YELLOW, x1 - x0 + 0.024, 0.07, z1 - z0 + 0.024, (x0 + x1) / 2, 0.27, (z0 + z1) / 2)
  }
  const wall = (x0: number, x1: number, z0: number, z1: number) => {
    const cx = (x0 + x1) / 2
    const cz = (z0 + z1) / 2
    const alongX = x1 - x0 > z1 - z0
    const len = alongX ? x1 - x0 : z1 - z0
    rect(STONE, x0, x1, z0, z1, 0.05, WALL_H)
    k.box(CREAM, x1 - x0 + 0.06, 0.05, z1 - z0 + 0.06, cx, 0.05 + WALL_H + 0.025, cz)
    k.box(IRON, alongX ? len : 0.04, 0.04, alongX ? 0.04 : len, cx, IRON_Y + 0.42, cz)
    if (!mobile) k.box(IRON, alongX ? len : 0.025, 0.025, alongX ? 0.025 : len, cx, IRON_Y + 0.2, cz)
    const n = Math.max(1, Math.round(len / (mobile ? 2.4 : 1.2)))
    for (let i = 0; i <= n; i++) {
      const t = -len / 2 + (len * i) / n
      k.block(IRON, 0.035, 0.44, 0.035, alongX ? cx + t : cx, IRON_Y, alongX ? cz : cz + t)
    }
  }
  /** [lo, hi] 去掉东面两个口。 */
  const gaps = (lo: number, hi: number): [number, number][] => [
    [lo, S.entry[0]],
    [S.entry[1], S.exit[0]],
    [S.exit[1], hi],
  ]
  rail(-RO, RO, -RD, -S.hd)
  rail(-RO, RO, S.hd, RD)
  rail(-RO, -S.hw, -S.hd, S.hd)
  for (const [z0, z1] of gaps(-S.hd, S.hd)) rail(S.hw, RO, z0, z1)
  wall(-S.outW, S.outW, -S.outD, -RD)
  wall(-S.outW, S.outW, RD, S.outD)
  wall(-S.outW, -RO, -RD, RD)
  for (const [z0, z1] of gaps(-RD, RD)) wall(RO, S.outW, z0, z1)
  const wallT = S.outW - RO
  // 东墙门口两侧的墙头小柱（闸座）
  for (const z of [S.entry[0] - 0.12, S.exit[0] - 0.12]) {
    k.block(INDIGO, 0.24, 1.0, 0.24, S.hw + S.rail + wallT / 2, 0.05, z)
    if (!mobile) k.ball(YELLOW, 0.1, S.hw + S.rail + wallT / 2, 1.1, z, seg, 4)
  }

  // 灯架：立柱 + 周边横梁 + 三角彩旗垂边 + 灯串
  const TOP = 3.85
  const posts: (readonly [number, number])[] = [
    [-S.outW, -S.outD],
    [S.outW, -S.outD],
    [-S.outW, S.outD],
    [S.outW, S.outD],
    [0, -S.outD],
    [0, S.outD],
    [-S.outW, 0],
  ]
  for (const [x, z] of posts) {
    k.cyl(INDIGO, 0.12, 0.1, TOP + 0.05, seg, x, 0.05, z)
    k.cyl(CREAM, 0.16, 0.16, 0.12, seg, x, 0.05, z)
    if (!mobile) k.ball(YELLOW, 0.15, x, TOP + 0.12, z, seg, 5)
  }
  const beam = (a: readonly [number, number], b: readonly [number, number]) => k.beam(INDIGO, new THREE.Vector3(a[0], TOP, a[1]), new THREE.Vector3(b[0], TOP, b[1]), 0.12)
  beam([-S.outW, -S.outD], [S.outW, -S.outD])
  beam([-S.outW, S.outD], [S.outW, S.outD])
  beam([-S.outW, -S.outD], [-S.outW, S.outD])
  beam([S.outW, -S.outD], [S.outW, S.outD])

  // 彩旗：两片背靠背（两面都看得见）
  const flag = own(poly([[-0.14, 0], [0.14, 0], [0, -0.26]]))
  const pennants = (a: readonly [number, number], b: readonly [number, number], step: number) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const ry = Math.atan2(b[0] - a[0], b[1] - a[1]) - Math.PI / 2
    const n = Math.floor(len / step)
    for (let i = 1; i < n; i++) {
      const t = i / n
      const x = a[0] + (b[0] - a[0]) * t
      const z = a[1] + (b[1] - a[1]) * t
      const c = [YELLOW, CORAL, CREAM][i % 3]!
      k.geo(c, flag, x, TOP - 0.06, z, ry, 0, 0, 1, false)
      k.geo(c, flag, x, TOP - 0.06, z, ry + Math.PI, 0, 0, 1, false)
    }
  }
  const fstep = mobile ? 1.3 : 0.65
  pennants([-S.outW, -S.outD], [S.outW, -S.outD], fstep)
  pennants([-S.outW, S.outD], [S.outW, S.outD], fstep)
  pennants([-S.outW, -S.outD], [-S.outW, S.outD], fstep)
  pennants([S.outW, -S.outD], [S.outW, S.outD], fstep)

  // 灯泡：周边一圈 + 横跨南北的灯串（下垂）
  const bulb = (x: number, y: number, z: number) => (mobile ? night.ball(BULB, 0.08, x, y, z, 4, 3) : night.ball(BULB, 0.075, x, y, z, 5, 3))
  const ring = (a: readonly [number, number], b: readonly [number, number], step: number) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = Math.max(1, Math.round(len / step))
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n
      bulb(a[0] + (b[0] - a[0]) * t, TOP - 0.1, a[1] + (b[1] - a[1]) * t)
    }
  }
  const rstep = mobile ? 2.6 : 1.3
  ring([-S.outW, -S.outD], [S.outW, -S.outD], rstep)
  ring([-S.outW, S.outD], [S.outW, S.outD], rstep)
  ring([-S.outW, -S.outD], [-S.outW, S.outD], rstep)
  ring([S.outW, -S.outD], [S.outW, S.outD], rstep)
  const strings = mobile ? [0] : [-3.4, 0, 3.4]
  const SEG = mobile ? 4 : 8
  const SAG = 0.6
  for (const x of strings) {
    let prev: THREE.Vector3 | null = null
    for (let i = 0; i <= SEG; i++) {
      const u = (i / SEG) * 2 - 1
      const p = new THREE.Vector3(x, TOP - SAG * (1 - u * u), u * S.outD)
      if (prev) k.beam(IRON, prev, p, 0.022)
      if (i > 0 && i < SEG) bulb(x, p.y - 0.07, p.z)
      prev = p
    }
  }

  // 入口匾：两根立柱 + 深蓝紫匾 + 鹅黄字（面朝园路 +x）
  const ax = ARCH.x
  const az = ARCH.z
  const half = ARCH.half
  for (const z of [az - half, az + half]) {
    k.cyl(INDIGO, 0.1, 0.09, 3.0, seg, ax, 0.05, z)
    k.cyl(CREAM, 0.14, 0.14, 0.12, seg, ax, 0.05, z)
    k.ball(YELLOW, 0.13, ax, 3.12, z, seg, 5)
  }
  const plW = 2 * half + 0.1
  k.box(INDIGO, 0.12, 0.66, plW, ax, 2.62, az)
  for (const y of [2.27, 2.97]) k.box(YELLOW, 0.13, 0.05, plW + 0.06, ax, y, az)
  paintSign(k.at(ax + 0.065, 0, az, -Math.PI / 2), BUMP_SITE.name, YELLOW, mobile ? 16 : 26, 0.46, 2.62, 0)
  if (!mobile) {
    // 匾顶小圆印
    k.geo(YELLOW, own(new THREE.CircleGeometry(0.2, 14)), ax + 0.01, 3.2, az, Math.PI / 2, 0, 0, 1, false)
    k.geo(BRICK, own(new THREE.CircleGeometry(0.13, 12)), ax + 0.02, 3.2, az, Math.PI / 2, 0, 0, 1, false)
    k.box(INDIGO, 0.06, 0.25, 0.06, ax, 2.98, az)
  }

  // 售票亭：珊瑚粉亭身 · 奶油腰线 · 窗口 · 台板 · 砖红四坡顶
  const kk = S.kiosk
  k.block(CORAL, kk.hw * 2, 1.3, kk.hd * 2, kk.x, 0.05, kk.z)
  k.box(CREAM, kk.hw * 2 + 0.04, 0.07, kk.hd * 2 + 0.04, kk.x, 1.33, kk.z)
  k.plane(DRUM, 0.62, 0.42, kk.x + kk.hw + 0.004, 0.98, kk.z, Math.PI / 2)
  k.box(CREAM, 0.16, 0.05, 0.8, kk.x + kk.hw + 0.06, 0.75, kk.z)
  const roof = new THREE.ConeGeometry(1, 0.62, 4).rotateY(Math.PI / 4).translate(0, 0.31, 0)
  roof.scale((kk.hw + 0.12) * Math.SQRT2, 1, (kk.hd + 0.12) * Math.SQRT2)
  k.geo(BRICK, own(roof), kk.x, 1.36, kk.z, 0, 0, 0, 1, false)
  k.ball(YELLOW, 0.07, kk.x, 2.0, kk.z, seg, 4)
}

// ── 动态件 ──────────────────────────────────────────────────────────────

/** 车（局部：车心地面 y = 0，车头 +z）。 */
function car(k: Kit, body: number, trim: number, flagC: number, mobile: boolean, temp: THREE.BufferGeometry[]): void {
  const seg = mobile ? 8 : 12
  const skirt = new THREE.CylinderGeometry(0.77, 0.75, 0.2, seg).scale(0.95, 1, 1)
  temp.push(skirt)
  k.geo(BLACK, skirt, 0, 0.15, 0, 0, 0, 0, 1, false)
  k.cyl(body, 0.6, 0.68, 0.3, seg, 0, 0.22, 0)
  // 后背罩 + 压边
  k.box(body, 0.98, 0.42, 0.34, 0, 0.7, -0.46)
  k.box(trim, 1.0, 0.06, 0.36, 0, 0.93, -0.46)
  // 前鼻（往前压低）+ 压边
  k.box(body, 0.84, 0.16, 0.46, 0, 0.56, 0.36, 0, 0.16)
  k.box(trim, 0.86, 0.04, 0.05, 0, 0.6, 0.6, 0, 0.16)
  // 座椅
  k.box(DRUM, 0.52, 0.1, 0.4, 0, 0.56, -0.1)
  // 方向盘
  k.box(BLACK, 0.04, 0.32, 0.04, 0, 0.72, 0.26, 0, -0.45)
  if (!mobile) k.cyl(BLACK, 0.13, 0.13, 0.03, 8, 0, 0.86, 0.2, 0, -0.95)
  // 车灯
  for (const s of [-1, 1]) k.plane(YELLOW, 0.11, 0.07, s * 0.26, 0.42, 0.665)
  // 导电杆 + 小旗（两片背靠背）
  k.cyl(BLACK, 0.022, 0.018, 1.3, mobile ? 4 : 5, 0, 0.9, -0.56)
  const fl = poly([[0, 0], [0.32, -0.08], [0, -0.17]])
  temp.push(fl)
  k.geo(flagC, fl, 0, 2.18, -0.56, -Math.PI / 2, 0, 0, 1, false)
  k.geo(flagC, fl, 0, 2.18, -0.56, Math.PI / 2, 0, 0, 1, false)
}

interface Spark {
  readonly p: DynPiece
  readonly v: THREE.Vector3
  readonly pos: THREE.Vector3
  readonly rot: THREE.Vector3
  readonly spin: THREE.Vector3
  life: number
  max: number
  grav: number
  drag: number
}

interface Wob {
  /** 车头 / 侧向晃动幅度（rad）。 */
  pitch: number
  roll: number
  hop: number
  t: number
}

export function createBumpView(toon: ToonSet, tier: MldTier): BumpView {
  const mobile = tier === 'mobile'
  const S = BUMP_SITE
  const group = new THREE.Group()
  group.name = 'extra:bumper'
  const gy = groundHeight(S.c[0], S.c[1])
  const temp: THREE.BufferGeometry[] = []

  const sb = new Bucket()
  const nb = new Bucket()
  const k = new Kit(sb).at(S.c[0], gy, S.c[1])
  const kn = mobile ? lampKit(k) : new Kit(nb).at(S.c[0], gy, S.c[1])
  arena(k, kn, mobile, temp)
  const sg = sb.build()!
  for (const g of temp.splice(0)) g.dispose()
  const stat = new THREE.Mesh(sg, toon.slot('toon', sg))
  stat.name = 'bumper:static'
  group.add(stat)
  let bulbs: THREE.Mesh | null = null
  if (!mobile) {
    const ng = nb.build()
    if (ng) {
      bulbs = new THREE.Mesh(ng, toon.slot('night', ng))
      bulbs.name = 'bumper:bulbs'
      group.add(bulbs)
    }
  } else lightLamps(toon, stat, 'toon')

  // 动态合批（初始不含司机，等游客烘焙模板到达再追加到末尾）
  const batch = new DynBatch()
  const cars = CAR.map(([body, trim], i) => batch.draw(kk => car(kk, body, trim, i === 0 ? YELLOW : trim === CREAM ? CREAM : CORAL, mobile, temp)))
  const drivers: (DynPiece | null)[] = CAR.map(() => null)
  let driverFrom = -1
  let disposed = false
  const sparkN = mobile ? 8 : 16
  const sparks: Spark[] = []
  for (let i = 0; i < sparkN; i++) {
    const c = i % 3 === 0 ? CREAM : YELLOW
    sparks.push({ p: batch.draw(kk => kk.box(c, 0.07, 0.07, 0.07)), v: new THREE.Vector3(), pos: new THREE.Vector3(), rot: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0, max: 1, grav: -9.8, drag: 0 })
  }
  const confN = mobile ? 12 : 26
  const confetti: Spark[] = []
  for (let i = 0; i < confN; i++) {
    const c = CONFETTI[i % CONFETTI.length]!
    confetti.push({
      p: batch.draw(kk => {
        kk.plane(c, 0.11, 0.075, 0, 0, 0)
        kk.plane(c, 0.11, 0.075, 0, 0, 0, Math.PI)
      }),
      v: new THREE.Vector3(),
      pos: new THREE.Vector3(),
      rot: new THREE.Vector3(),
      spin: new THREE.Vector3(),
      life: 0,
      max: 1,
      grav: -2.6,
      drag: 1.6,
    })
  }
  let sparkNext = 0
  let confNext = 0
  const gateLen = (S.entry[1] - S.entry[0]) + 0.05
  const gatePiece = () =>
    batch.draw(kk => {
      kk.box(CREAM, 0.06, 0.06, gateLen, 0, 0, gateLen / 2)
      for (const t of [0.3, 0.62, 0.94]) kk.box(BRICK, 0.066, 0.066, 0.16, 0, 0, gateLen * t)
      kk.box(IRON, 0.1, 0.12, 0.2, 0, 0, -0.1)
    })
  const gates = [gatePiece(), gatePiece()] as const
  for (const g of temp.splice(0)) g.dispose()
  const dyn = batch.build(g => toon.slot('toon', g), 'bumper:dynamic')
  group.add(dyn)

  glolCrowdTemplates().then(list => {
    if (disposed || list.length === 0) return
    for (let i = 0; i < drivers.length; i++) {
      const rest = figureRest(list[i % list.length]!.geometry, { sit: true })
      const dPos = new Float32Array(rest.n * 3)
      const dNor = new Float32Array(rest.n * 3)
      swingLimbs(rest, STEER_ANGLES, dPos, dNor)
      const zR = rest.pivots[LIMB_LEG_R * 3 + 2]!
      const zL = rest.pivots[LIMB_LEG_L * 3 + 2]!
      let hipZ = 0
      let zn = 0
      if (Number.isFinite(zR)) {
        hipZ += zR
        zn++
      }
      if (Number.isFinite(zL)) {
        hipZ += zL
        zn++
      }
      if (zn > 0) hipZ /= zn
      const dy = SEAT_TOP + 0.1 - rest.hipY
      const dz = HIP_Z - hipZ
      for (let j = 0; j < dPos.length; j += 3) {
        dPos[j + 1] = dPos[j + 1]! + dy
        dPos[j + 2] = dPos[j + 2]! + dz
      }
      const geo = figureGeometry(rest, dPos, dNor)
      drivers[i] = batch.add(geo)
      geo.dispose()
    }
    batch.grow()
    driverFrom = drivers[0]!.at
    batch.limit(driverFrom)
    batch.flush()
  })

  for (const m of [stat, bulbs, dyn]) {
    if (!m) continue
    m.castShadow = false
    m.receiveShadow = false
    m.matrixAutoUpdate = false
    m.updateMatrix()
  }

  // ── 摆件 ──
  const floorY = gy + FLOOR_Y
  const e = new THREE.Euler(0, 0, 0, 'YXZ')
  const q = new THREE.Quaternion()
  const pv = new THREE.Vector3()
  const one = new THREE.Vector3(1, 1, 1)
  const M = new THREE.Matrix4()
  const put = (p: DynPiece, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0) => {
    e.set(rx, ry, rz, 'YXZ')
    M.compose(pv.set(S.c[0] + x, gy + y, S.c[1] + z), q.setFromEuler(e), one)
    if (p.on && p.m.equals(M)) return
    p.set(M)
  }

  const wobs: Wob[] = cars.map(() => ({ pitch: 0, roll: 0, hop: 0, t: 9 }))
  const gateK = [0, 0]
  let clock = 0
  const pos = new Map<number, { x: number; z: number; h: number }>()

  const kick = (slot: number, x: number, z: number, power: number) => {
    const w = wobs[slot]
    const c = pos.get(slot)
    if (!w || !c) return
    const a = Math.min(1, power / 4)
    const dx = x - c.x
    const dz = z - c.z
    const d = Math.hypot(dx, dz) || 1
    const f = (dx * Math.sin(c.h) + dz * Math.cos(c.h)) / d
    const s = (dx * Math.cos(c.h) - dz * Math.sin(c.h)) / d
    w.pitch = -f * 0.16 * a
    w.roll = s * 0.16 * a
    w.hop = 0.07 * a
    w.t = 0
  }

  const burst = (list: Spark[], next: number, n: number, x: number, y: number, z: number, up: number, out: number, life: number): number => {
    for (let i = 0; i < n; i++) {
      const s = list[next]!
      next = (next + 1) % list.length
      const a = Math.random() * Math.PI * 2 // rng:visual
      const r = out * (0.5 + Math.random() * 0.6) // rng:visual
      s.pos.set(x, y, z)
      s.v.set(Math.cos(a) * r, up * (0.6 + Math.random() * 0.6), Math.sin(a) * r) // rng:visual
      s.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6) // rng:visual
      s.spin.set((Math.random() - 0.5) * 24, (Math.random() - 0.5) * 24, (Math.random() - 0.5) * 24) // rng:visual
      s.life = life * (0.7 + Math.random() * 0.5) // rng:visual
      s.max = s.life
    }
    return next
  }

  const stepBits = (list: Spark[], dt: number, floor: number) => {
    for (const s of list) {
      if (s.life <= 0) continue
      s.life -= dt
      if (s.life <= 0) {
        s.p.hide()
        continue
      }
      s.v.y += s.grav * dt
      if (s.drag) s.v.multiplyScalar(Math.exp(-s.drag * dt))
      s.pos.addScaledVector(s.v, dt)
      if (s.pos.y < floor) {
        s.pos.y = floor
        s.v.set(0, 0, 0)
        s.spin.multiplyScalar(0)
      }
      s.rot.addScaledVector(s.spin, dt)
      put(s.p, s.pos.x, s.pos.y, s.pos.z, s.rot.y, s.rot.x, s.rot.z)
    }
  }

  return {
    group,
    get triangles() {
      return triangleCount(group)
    },
    floorY,
    step(dt, list, riders, gate) {
      clock += dt
      pos.clear()
      if (list) for (const c of list) pos.set(c.slot, { x: c.x, z: c.z, h: c.h })
      let last = -1
      for (let i = 0; i < cars.length; i++) {
        let p = pos.get(i)
        if (!p) {
          const s = slotAt(i)
          p = { x: s.x, z: s.z, h: s.h }
          pos.set(i, p)
        }
        const w = wobs[i]!
        w.t += dt
        const decay = Math.exp(-w.t * 4.5)
        const osc = Math.sin(w.t * 19)
        const live = list?.find(c => c.slot === i)
        const sp = live ? Math.hypot(live.vx, live.vz) : 0
        const buzz = sp > 0.3 ? Math.sin(clock * 37 + i) * 0.006 : 0
        const pitch = w.pitch * osc * decay + buzz
        const roll = w.roll * Math.sin(w.t * 17 + 0.6) * decay
        const hop = w.hop * Math.abs(Math.sin(w.t * 11)) * Math.exp(-w.t * 6)
        put(cars[i]!, p.x, FLOOR_Y + hop, p.z, p.h, pitch, roll)
        const d = drivers[i]
        if (riders.has(i) && d) {
          put(d, p.x, FLOOR_Y + hop, p.z, p.h, pitch, roll)
          last = d.at + d.n
        } else {
          d?.hide()
        }
      }
      batch.limit(driverFrom < 0 ? Infinity : last >= 0 ? last : driverFrom)
      stepBits(sparks, dt, FLOOR_Y + 0.04)
      stepBits(confetti, dt, FLOOR_Y + 0.01)
      // 闸杆：抬起绕 x 轴（杆沿 +z）
      const gk = 1 - Math.exp(-dt * 6)
      const gx = S.hw + S.rail + (S.outW - S.hw - S.rail) / 2
      ;[S.entry[0], S.exit[0]].forEach((z, i) => {
        gateK[i] = gateK[i]! + ((gate[i] ?? 0) - gateK[i]!) * gk
        put(gates[i]!, gx, 0.9, z, 0, -gateK[i]! * 1.35)
      })
      batch.flush()
    },
    bump(a, b, x, z, power) {
      kick(a, x, z, power)
      kick(b, x, z, power)
      if (power < 1.1) return
      sparkNext = burst(sparks, sparkNext, Math.min(sparkN, Math.round(3 + power * 2)), x, FLOOR_Y + 0.32, z, 2.6, 2.4 + power * 0.3, 0.5)
    },
    wall(slot, x, z, power) {
      kick(slot, x, z, power * 0.7)
      if (power > 2) sparkNext = burst(sparks, sparkNext, 3, x, FLOOR_Y + 0.3, z, 2, 1.6, 0.35)
    },
    combo(slot) {
      const c = pos.get(slot) ?? slotAt(slot)
      confNext = burst(confetti, confNext, confN, c.x, FLOOR_Y + 1.6, c.z, 4.6, 1.8, 2.4)
    },
    clear() {
      for (const s of [...sparks, ...confetti]) {
        s.life = 0
        s.p.hide()
      }
      for (const w of wobs) w.t = 9
    },
    dispose() {
      disposed = true
      batch.dispose()
      sg.dispose()
      bulbs?.geometry.dispose()
      group.removeFromParent()
    },
  }
}
