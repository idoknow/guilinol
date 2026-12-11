// @frame plan
/**
 * IDOK-644 海盗区设备：海盗船（大设施，骨 + 细节件）、惊涛骇浪（Disk'O 式公转盘 + 6 液压臂 + 翻滚座舱）。
 *
 * - 海盗船：A 字摆架（常驻层）不变；船身按真船重做——上翘船首船尾、阶梯座区 8 排 × 5 座（中间 6 排面朝船心、
 *   两端各 1 排「船头观景排」面朝船外）、整排黄色压腿杠、两舷 2.9 m 高上客站台 + 台阶 + 闸门 + 高台操作亭。
 *   摆动：45 s 一轮，满幅 70°、周期随摆幅变（ride-phase.pirateAngle）。座位 = +x 端观景排，朝船外。
 * - 惊涛骇浪（12-10 重做，代码在 rides/pirate.storm/）：六臂浪卷座舱海浪转盘，高铰 3.2 m、上客臂角 −20°、峰值 9.5 rpm、
 *   臂 8°–52° 错相起伏、座舱外摆 + 前后摇 ±25°；中央蓝柱浪冠托黄海盗船。60 s 一轮。
 * 会动的细节（海盗船座椅 / 乘客 / 圆盾 + 惊涛骇浪转盘 / 6 臂 / 6 舱）合成 1 个 partRig（1 DC，180 m 外不画）。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { GOLD, WOOD_D, bm, glow, place, shade, sign, type Kit, type ParkBuild } from '../../kits/legacy.ts'
import {
  CONCRETE, FENCE, booth, bulbs, fenceLine, gate, litSign, partRig, stairs,
} from '../../kits/ride-parts-pirate-pacific.ts'
import { pirateAngle, rideBone, rideHeightK, rideStatic } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import { STORM_ARMS } from '../../rides/pirate.storm/clock.ts'
import { drawStormPart, stormStatic } from '../../rides/pirate.storm/body.ts'
import { stormPose } from '../../rides/pirate.storm/rig.ts'
import { stormSeat } from '../../rides/pirate.storm/seat.ts'
import shipFlow from '../../rides/pirate.ship/flow.ts'
import { shipSeat } from '../../rides/pirate.ship/seat.ts'

const TAU = Math.PI * 2

// ── 海盗船 ────────────────────────────────────────────────────────────────

const HULL_RED = 0xc62828
const TRIM = 0xd4af37
const SAIL = 0xf4efe2
/** 帆上墨色、骨色、桅木、麻绳（票根色板：米 / 藏青墨 / 红 / 金）。 */
const INK = 0x1c2230
const BONE = 0xe8dcc0
const MAST = 0x7a5230
const ROPE = 0x8c7a58
/** 上客站台面（离平台面）。 */
const PLAT_Y = 2.9
/** 船舷上沿（龙骨起算，x ≥ 0 半边；船首 / 船尾对称）。 */
const GUNWALE: readonly (readonly [number, number])[] = [[0, 2.6], [2, 2.75], [4, 3.3], [5.5, 3.8], [7, 4.3], [8.5, 5.0], [10, 5.9], [11.4, 7.0], [12.6, 8.4]]
/** 船底线（尖端 → 龙骨中点）。 */
const BILGE: readonly (readonly [number, number])[] = [[12.6, 8.4], [12.1, 6.2], [11.2, 4.0], [9.8, 2.2], [7.8, 0.9], [4.8, 0.15], [0, 0]]
/** 阶梯座区地板（x ≥ 0 半边，龙骨起算）：4 级 + 船尾甲板。 */
const FLOOR: readonly (readonly [number, number])[] = [[0, 1.6], [2.3, 1.6], [2.3, 2.05], [3.9, 2.05], [3.9, 2.5], [5.5, 2.5], [5.5, 2.95], [7.1, 2.95], [8.5, 3.3], [10, 3.9], [11.4, 5.0], [12.6, 8.4]]
const ROW_X = [1.5, 3.1, 4.7, 6.3] as const
const ROW_FLOOR = [1.6, 2.05, 2.5, 2.95] as const
const SEAT_Z = [-1.84, -0.92, 0, 0.92, 1.84] as const
/** 船底线升序（龙骨中点 → 尖端），供 lerpCurve。 */
const BILGE_UP = [...BILGE].reverse()
/** 船壳两种木板色（深浅相间 = 一道道船板）、甲板两种木色。 */
const PLANK_A = 0x6b452a
const PLANK_B = 0x43281a
const DECK_A = 0x8a6440
const DECK_B = 0x74512f
/** 摆架 / 摆臂古铜金（深浅）。 */
const FRAME = 0xb0832e
const FRAME_D = 0x7a5a1e

/** 船壳半宽：船中 |x| ≤ 7.2 为 W；往船首收尖到 0.12W，往船尾收到 0.74W（宽尾托船尾楼）。 */
function halfBeam(x: number, W: number): number {
  const ax = Math.abs(x)
  if (ax <= 7.2) return W
  const u = Math.min(1, (ax - 7.2) / 5.4)
  const end = x < 0 ? 0.12 : 0.74
  return W * (end + (1 - end) * Math.cos((u * Math.PI) / 2) ** (x < 0 ? 0.7 : 0.8))
}

/** 横剖面外扩比：s = 0 龙骨 → 1 船舷上沿；下段圆舭，上沿内倾 3%。 */
function sectionF(s: number): number {
  if (s < 0.42) return Math.sin(((s / 0.42) * Math.PI) / 2) ** 0.85
  const t = (s - 0.42) / 0.58
  return 1 - 0.03 * t * t
}

/** 船壳面上一点：船长 x、剖面高比 s、side ±1 舷、inset 往船心收（负值 = 往外凸）。 */
function hullAt(x: number, s: number, W: number, KEEL: number, side: number, inset = 0): [number, number, number] {
  const yb = lerpCurve(BILGE_UP, x)
  const yt = lerpCurve(GUNWALE, x)
  return [x, KEEL + yb + (yt - yb) * s, side * Math.max(0, halfBeam(x, W) * sectionF(s) - inset)]
}

/** 船壳外表面在 (x, 高 y) 处离中线的距离。 */
function hullZ(x: number, y: number, W: number, KEEL: number): number {
  const yb = lerpCurve(BILGE_UP, x)
  const yt = lerpCurve(GUNWALE, x)
  const s = yt - yb < 1e-3 ? 1 : Math.min(1, Math.max(0, (y - KEEL - yb) / (yt - yb)))
  return halfBeam(x, W) * sectionF(s)
}

/** 船长方向取样站：船中稀（直舷）、两端密（收尖 + 起翘）；knots 时补上舷线 / 船底线折点。 */
function hullStations(mid: number, end: number, knots: boolean): number[] {
  const xs = new Set<number>([0, 7.2, -7.2, 12.6, -12.6])
  for (let x = mid; x < 12.6; x += x < 6.8 ? mid : end) {
    const r = Number(x.toFixed(3))
    xs.add(r)
    xs.add(-r)
  }
  if (knots) {
    for (const [x] of [...GUNWALE, ...BILGE]) {
      xs.add(x)
      xs.add(-x)
    }
  }
  return [...xs].filter(x => Math.abs(x) <= 12.6).sort((a, b) => a - b)
}
const HULL_X = hullStations(1.15, 0.42, true)
const HULL_X_LO = hullStations(2.4, 0.9, false)
/** 瞭望台底离龙骨高。 */
const NEST_Y = 12.2
/** 船尾楼（离龙骨高）：前脸 x0、后脸 x1、楼底 y、楼高 h、半宽 z（后下角收在船壳里）。 */
const CASTLE = { x0: 10.1, x1: 11.5, y: 5.9, h: 3.2, z: 2.2 } as const

/** 网格面片累加器：同色几片合成一份几何（骨桶里仍是 1 个 DC）。 */
class Sheet {
  readonly pos: number[] = []
  readonly idx: number[] = []
  /** cols × (rows + 1) 个点；flip = false 时正面朝 (i 增方向 × j 增方向)。 */
  grid(cols: number, rows: number, at: (i: number, j: number) => readonly [number, number, number], flip: boolean): void {
    const base = this.pos.length / 3
    for (let j = 0; j <= rows; j++) for (let i = 0; i < cols; i++) this.pos.push(...at(i, j))
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = base + j * cols + i
        const c = a + cols
        if (flip) this.idx.push(a, c, a + 1, a + 1, c, c + 1)
        else this.idx.push(a, a + 1, c, a + 1, c + 1, c)
      }
    }
  }
  geo(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setIndex(this.idx)
    g.computeVertexNormals()
    return g
  }
}

/** 两点间桁架（双弦杆 + 之字腹杆）：n 为弦杆错开方向（单位向量），h0 / h1 起止半宽，seg 段数。 */
function truss(k: Kit, chord: number, web: number, a: THREE.Vector3, b: THREE.Vector3, n: THREE.Vector3, h0: number, h1: number, seg: number, tc: number, tw: number): void {
  const P = (t: number, sg: number): THREE.Vector3 =>
    new THREE.Vector3().lerpVectors(a, b, t).addScaledVector(n, sg * (h0 + (h1 - h0) * t))
  for (const sg of [-1, 1]) k.beam(chord, P(0, sg), P(1, sg), tc)
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg
    const tm = (i + 0.5) / seg
    const t1 = (i + 1) / seg
    k.beam(web, P(t0, -1), P(tm, 1), tw)
    k.beam(web, P(tm, 1), P(t1, -1), tw)
  }
}

/** 船壳（随骨、远景剪影常画）：外舷深浅相间船板 + 红腰带夹金线 + 内舷红漆 + 金圆扶手 + 分色甲板 + 龙骨线。 */
function shipHull(hk: Kit, W: number, KEEL: number, desk: boolean): void {
  const xs = desk ? HULL_X : HULL_X_LO
  const sheets = new Map<number, Sheet>()
  const sheet = (c: number): Sheet => {
    let s = sheets.get(c)
    if (!s) {
      s = new Sheet()
      sheets.set(c, s)
    }
    return s
  }
  const band = (c: number, s0: number, s1: number, rows: number, inset: number, inner: boolean): void => {
    for (const side of [-1, 1]) {
      sheet(c).grid(xs.length, rows, (i, j) => hullAt(xs[i], s0 + ((s1 - s0) * j) / rows, W, KEEL, side, inset), inner ? side > 0 : side < 0)
    }
  }
  // 外舷船板（剖面高比 s 分道：下 5 道 + 红腰带 + 上 4 道；圆舭段多分格）
  const OUT: readonly (readonly [number, number, number, number])[] = desk
    ? [
        [0, 0.12, PLANK_B, 2],
        [0.12, 0.23, PLANK_A, 2],
        [0.23, 0.33, PLANK_B, 2],
        [0.33, 0.43, PLANK_A, 1],
        [0.43, 0.52, PLANK_B, 1],
        [0.52, 0.61, HULL_RED, 1],
        [0.61, 0.71, PLANK_A, 1],
        [0.71, 0.8, PLANK_B, 1],
        [0.8, 0.9, PLANK_A, 1],
        [0.9, 1, PLANK_B, 1],
      ]
    : [
        [0, 0.26, PLANK_B, 3],
        [0.26, 0.52, PLANK_A, 2],
        [0.52, 0.61, HULL_RED, 1],
        [0.61, 0.8, PLANK_A, 1],
        [0.8, 1, PLANK_B, 1],
      ]
  for (const [s0, s1, c, rows] of OUT) band(c, s0, s1, rows, 0, false)
  band(TRIM, 0.5, 0.525, 1, -0.03, false)
  band(TRIM, 0.605, 0.63, 1, -0.03, false)
  band(HULL_RED, 0.12, 1, 2, 0.14, true)
  // 船舷顶金圆扶手（外沿下 → 外沿上 → 内沿上 → 内沿下）
  for (const side of [-1, 1]) {
    sheet(TRIM).grid(
      xs.length,
      3,
      (i, j) => {
        const x = xs[i]
        if (j === 0) return hullAt(x, 0.965, W, KEEL, side, -0.045)
        const yt = KEEL + lerpCurve(GUNWALE, x)
        const zo = halfBeam(x, W) * sectionF(1)
        if (j === 1) return [x, yt + 0.09, side * (zo + 0.045)]
        return [x, j === 2 ? yt + 0.09 : yt - 0.06, side * Math.max(0.03, zo - 0.18)]
      },
      side < 0,
    )
  }
  // 甲板：阶梯座区 + 两端起翘；踏面深浅木板相间，踢面深木；宽度贴内舷
  const poly = [...FLOOR.slice(1).map(([x, y]) => [-x, y] as const).reverse(), ...FLOOR]
  const half = (x: number, y: number): number => Math.max(0, hullZ(x, KEEL + y, W, KEEL) - 0.15)
  const PL = desk ? 6 : 2
  for (let n = 1; n < poly.length; n++) {
    const [ax, ay] = poly[n - 1]
    const [bx, by] = poly[n]
    if (Math.abs(bx - ax) < 1e-6) {
      sheet(WOOD_D).grid(2, 1, (i, j) => [ax, KEEL + (j ? by : ay), (i ? 1 : -1) * half(ax, j ? by : ay)], false)
      continue
    }
    const rows = Math.max(Math.abs(ax), Math.abs(bx)) > 7.15 ? Math.ceil(Math.abs(bx - ax) / (desk ? 0.45 : 0.9)) : 1
    for (let p = 0; p < PL; p++) {
      const u0 = -1 + (2 * p) / PL
      const u1 = -1 + (2 * (p + 1)) / PL
      sheet(p % 2 ? DECK_B : DECK_A).grid(
        2,
        rows,
        (i, j) => {
          const x = ax + ((bx - ax) * j) / rows
          const y = ay + ((by - ay) * j) / rows
          return [x, KEEL + y, (i ? u1 : u0) * half(x, y)]
        },
        false,
      )
    }
  }
  for (const [c, s] of sheets) hk.geo(c, s.geo())
  // 龙骨线（深木，沿船底线首尾起翘）
  const keel = [...BILGE.map(([x, y]) => [-x, y] as const), ...BILGE_UP.slice(1)]
  for (let n = 1; n < keel.length; n++) bm(hk, 0x2a1a12, keel[n - 1][0], KEEL + keel[n - 1][1] - 0.06, 0, keel[n][0], KEEL + keel[n][1] - 0.06, 0, 0.26)
}

function lerpCurve(c: readonly (readonly [number, number])[], x: number): number {
  const ax = Math.abs(x)
  for (let i = 1; i < c.length; i++) {
    if (ax <= c[i][0]) {
      const [x0, y0] = c[i - 1]
      const [x1, y1] = c[i]
      return y0 + ((y1 - y0) * (ax - x0)) / Math.max(1e-6, x1 - x0)
    }
  }
  return c[c.length - 1][1]
}

/** 鼓帆曲面上 (x, y) 处的 z（原点 = 上沿中点，向下垂 h、向 +z 鼓 bulge，下沿外扩 14%）。 */
function sailZ(w: number, h: number, bulge: number, x: number, y: number): number {
  const v = Math.min(1, Math.max(0, -y / h))
  const u = Math.min(1, Math.max(0, x / (w * (1 + 0.14 * v)) + 0.5))
  return bulge * Math.sin(Math.PI * u) * Math.sin(0.8 * Math.PI * v)
}

/** 鼓帆片（双面，正面 +off、背面 −off）：取 v0..v1 一段；rag 给出下沿 9 点上收比例（撕口）。 */
function sailGeo(w: number, h: number, bulge: number, v0: number, v1: number, off: number, rag: readonly number[] | null): THREE.BufferGeometry {
  const NU = 8
  const NV = rag ? 4 : 1
  const pos: number[] = []
  const idx: number[] = []
  for (const side of [1, -1]) {
    const base = pos.length / 3
    for (let j = 0; j <= NV; j++) {
      const v = v0 + ((v1 - v0) * j) / NV
      for (let i = 0; i <= NU; i++) {
        const u = i / NU
        const y = -v * h + (rag && j === NV ? rag[i] * h : 0)
        pos.push((u - 0.5) * w * (1 + 0.14 * v), y, bulge * Math.sin(Math.PI * u) * Math.sin(0.8 * Math.PI * v) + side * off)
      }
    }
    for (let j = 0; j < NV; j++) {
      for (let i = 0; i < NU; i++) {
        const a = base + j * (NU + 1) + i
        const c = a + NU + 1
        if (side > 0) idx.push(a, c, a + 1, a + 1, c, c + 1)
        else idx.push(a, a + 1, c, a + 1, c + 1, c)
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

interface ShipRig {
  readonly rest: THREE.Matrix4
}

function pirateShip(b: ParkBuild): ShipRig {
  const s = MLD_SITES.pirateShip
  const deck = 1.2
  const desk = b.toon.tier === 'desktop'
  const p = place(b, 'pirate', s.x, s.z, s.rot, deck)
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  // ── A 字摆架（常驻层，沿用 R1b-6a 古铜金粗管 + 腿外侧灯带 + 双角头盔圆盾）──
  const k = p.k.on(rideStatic(b)).at(0, 0, 0, 0, 0, 0, K)
  const neon = p.neon.at(0, 0, 0, 0, 0, 0, K)
  const PIV = 17
  for (const z of [-3.0, 3.0]) {
    // 桌面档：桁架腿（双弦杆 + 之字腹杆，底宽顶窄）；移动档：实心方梁
    for (const e of [-1, 1]) {
      const a = new THREE.Vector3(e * 8.2, 0, z)
      const c = new THREE.Vector3(0, PIV, z * 0.88)
      const d = new THREE.Vector3().subVectors(c, a).normalize()
      if (desk) truss(k, FRAME, FRAME, a, c, new THREE.Vector3(-d.y, d.x, 0).normalize(), 0.62, 0.34, 13, 0.3, 0.13)
      else bm(k, FRAME, e * 8.2, 0, z, 0, PIV, z * 0.88, 0.85)
    }
    k.box(FRAME_D, 8.4, 0.5, 0.5, 0, 8.0, z * 0.94)
    bm(k, FRAME_D, -8.2 * 0.75, PIV * 0.25, z * 0.97, -8.2 * 0.45, PIV * 0.55, z * 0.95, 0.28)
    bm(k, FRAME_D, 8.2 * 0.75, PIV * 0.25, z * 0.97, 8.2 * 0.45, PIV * 0.55, z * 0.95, 0.28)
    for (const e of [-1, 1]) {
      k.cyl(0x8a8478, 0.9, 0.9, 0.4, 8, e * 8.2, 0, z)
      bm(neon, 0xffd08a, e * 8.2, 0.4, z + Math.sign(z) * 0.46, e * 0.4, PIV - 0.6, z * 0.88 + Math.sign(z) * 0.46, 0.1)
    }
    neon.box(0xffd08a, 8.4, 0.1, 0.1, 0, 8.0, z * 0.94 + Math.sign(z) * 0.3)
  }
  k.box(0x3a3a3a, 1.0, 1.0, 6.4, 0, PIV, 0)
  for (const e of [-1, 1]) neon.at(0, PIV + 0.2, e * 3.3, e > 0 ? 0 : Math.PI).cyl(0xffd08a, 1.7, 1.7, 0.04, 16, 0, 0, -0.2, 0, Math.PI / 2)
  for (const e of [-1, 1]) {
    const sk = k.at(0, PIV + 0.2, e * 3.3, e > 0 ? 0 : Math.PI)
    sk.cyl(0x22304a, 1.5, 1.5, 0.18, 16, 0, 0, -0.09, 0, Math.PI / 2)
    sk.cyl(GOLD, 1.6, 1.6, 0.1, 16, 0, 0, -0.14, 0, Math.PI / 2)
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU
      sk.ball(GOLD, 0.09, Math.sin(a) * 1.32, Math.cos(a) * 1.32, 0.1, 5, 3)
    }
    for (const sx of [-1, 1]) sk.at(sx * 1.05, 1.05, 0, 0, 0, -sx * 0.7).cone(0xe8dfc8, 0.26, 1.3, 7, 0, 0, 0)
  }
  for (const f of [-1, 1]) sign(p, 'jolly', 2.8 * K, 0, PIV * K, f * 3.45 * K, f > 0 ? 0 : Math.PI)
  glow(p, 0, PIVY + 0.8, 0, 0xffd08a, 1.4)

  // ── 船身（骨：远景剪影常画）：外舷 / 内舷红漆 / 阶梯座区实体 / 金边 / 红腰带 / 炮窗 / 摆臂 / 桅帆 / 船首骷髅 / 船尾楼 ──
  const rest = p.k.at(0, PIVY, 0).m.clone()
  const hk = rideBone(b, 'pirateShip', rest, (t, m) => {
    m.makeRotationZ(pirateAngle(t))
  })
  const W = 2.7
  shipHull(hk, W, KEEL, desk)
  // 摆臂：枢轴 → 船舷外挂耳（z ±2.85），两侧各一对平面桁架（古铜金弦杆 + 深色之字腹杆）+ 两道横拉杆 + 枢轴圆盘
  const AZ = W + 0.15
  const ax = 4.4
  const ay = KEEL + lerpCurve(GUNWALE, ax) - 0.2
  for (const z of [-AZ, AZ]) {
    for (const e of [-1, 1]) {
      const a = new THREE.Vector3(0, 0, z)
      const c = new THREE.Vector3(e * ax, ay, z)
      const d = new THREE.Vector3().subVectors(c, a).normalize()
      truss(hk, FRAME, FRAME_D, a, c, new THREE.Vector3(-d.y, d.x, 0), 0.42, 0.24, desk ? 11 : 6, 0.17, 0.08)
      hk.box(TRIM, 0.7, 0.5, 0.3, e * ax, ay - 0.1, z)
    }
    for (const t of [0.42, 0.8]) bm(hk, FRAME_D, -ax * t, ay * t, z, ax * t, ay * t, z, 0.2)
    hk.cyl(FRAME_D, 0.62, 0.62, 0.3, 12, 0, 0, z - 0.15, 0, Math.PI / 2)
  }
  // 船身雕花：两端舷侧金漆卷草（C 形卷涡，贴船壳曲面）
  for (const ex of [-1, 1]) {
    const cx = ex * 9.4
    const cy = KEEL + lerpCurve(GUNWALE, cx) - 2.4
    for (const sd of [-1, 1]) {
      let px = cx
      let py = cy
      for (let i = 1; i <= 8; i++) {
        const a = i * 0.72
        const r = 0.62 - i * 0.06
        const nx = cx - ex * Math.cos(a) * r + ex * 0.3
        const ny = cy + Math.sin(a) * r
        bm(hk, TRIM, px, py, sd * (hullZ(px, py, W, KEEL) + 0.04), nx, ny, sd * (hullZ(nx, ny, W, KEEL) + 0.04), 0.13)
        px = nx
        py = ny
      }
    }
  }
  // 桅（加高到瞭望台 + 顶帆）
  const mastY = KEEL + 1.6
  const MAST_TOP = KEEL + 18.0
  hk.cyl(MAST, 0.24, 0.14, MAST_TOP - mastY, 7, 0, mastY, 0)
  // 主帆：横桁在桅前，帆向 +z 鼓，下沿撕口；藏青黑骷髅 + 交叉骨画在帆心
  const mainY = KEEL + 11.4
  hk.box(MAST, 7.8, 0.24, 0.24, 0, mainY, 0.25)
  for (const e of [-1, 1]) hk.ball(MAST, 0.16, e * 3.95, mainY, 0.25, 6, 4)
  const SW = 6.8
  const SH = 4.8
  const SB = 0.9
  const ms = hk.at(0, mainY - 0.12, 0.25)
  ms.geo(SAIL, sailGeo(SW, SH, SB, 0, 1, 0.012, [0, 0.07, 0.01, 0.11, 0.03, 0.09, 0, 0.06, 0.02]))
  for (const [v0, v1] of [[0.07, 0.14], [0.79, 0.85]] as const) ms.geo(HULL_RED, sailGeo(SW, SH, SB, v0, v1, 0.035, null))
  const zs = (x: number, y: number) => sailZ(SW, SH, SB, x, y)
  const cy = -2.15
  ms.ball(INK, 0.58, 0, cy + 0.1, zs(0, cy), 10, 7, 0.95, 1, 0.2)
  ms.box(INK, 0.62, 0.36, 0.2, 0, cy - 0.5, zs(0, cy - 0.5))
  for (const e of [-1, 1]) ms.ball(SAIL, 0.15, e * 0.22, cy - 0.02, zs(e * 0.22, cy), 8, 6, 1.15, 1, 0.9)
  ms.box(SAIL, 0.1, 0.12, 0.3, 0, cy - 0.27, zs(0, cy - 0.27), 0, 0, Math.PI / 4)
  for (const x of [-0.15, 0, 0.15]) ms.box(SAIL, 0.035, 0.22, 0.24, x, cy - 0.52, zs(x, cy - 0.52))
  for (const e of [-1, 1]) {
    const a = new THREE.Vector3(-e * 1.0, cy - 1.22, zs(-e * 1.0, cy - 1.22))
    const c = new THREE.Vector3(e * 1.0, cy - 0.32, zs(e * 1.0, cy - 0.32))
    ms.beam(INK, a, c, 0.15, 0.24)
    for (const q of [a, c]) {
      const nx = -(c.y - a.y)
      const ny = c.x - a.x
      const l = Math.hypot(nx, ny)
      for (const sg of [-1, 1]) ms.ball(INK, 0.1, q.x + (sg * 0.09 * nx) / l, q.y + (sg * 0.09 * ny) / l, q.z, 6, 4, 1, 1, 1.2)
    }
  }
  // 瞭望台（圆桶 + 金箍）
  const nestY = KEEL + NEST_Y
  hk.cyl(WOOD_D, 0.62, 0.7, 0.75, 9, 0, nestY, 0)
  hk.cyl(TRIM, 0.73, 0.73, 0.1, 9, 0, nestY + 0.62, 0)
  // 顶帆
  const topY = KEEL + 15.6
  hk.box(MAST, 5.2, 0.18, 0.18, 0, topY, 0.2)
  hk.at(0, topY - 0.1, 0.2).geo(SAIL, sailGeo(4.4, 2.3, 0.5, 0, 1, 0.012, [0, 0.08, 0.02, 0.1, 0, 0.07, 0.01, 0.09, 0]))
  hk.at(0, topY - 0.1, 0.2).geo(HULL_RED, sailGeo(4.4, 2.3, 0.5, 0.72, 0.82, 0.035, null))
  // 桅顶黑旗（向船尾飘）+ 米白小骷髅
  const fy = MAST_TOP - 0.65
  hk.box(INK, 1.6, 1.0, 0.04, 0.85, fy, 0)
  hk.ball(SAIL, 0.2, 0.85, fy + 0.1, 0, 7, 5, 0.95, 1, 0.3)
  hk.box(SAIL, 0.2, 0.1, 0.08, 0.85, fy - 0.13, 0)
  for (const e of [-1, 1]) bm(hk, SAIL, 0.6, fy - 0.3 - e * 0.12, 0, 1.1, fy - 0.3 + e * 0.12, 0, 0.05)
  // 前后支索 + 三角小旗（红 / 米白相间）
  const bowTip = new THREE.Vector3(-12.7, KEEL + 8.9, 0)
  const sternTop = new THREE.Vector3(10.8, KEEL + CASTLE.y + CASTLE.h + 0.16, 0)
  const top = new THREE.Vector3(0, MAST_TOP - 0.15, 0)
  for (const end of [bowTip, sternTop]) {
    hk.beam(ROPE, top, end, 0.06)
    hk.beam(ROPE, new THREE.Vector3(0, nestY, 0), end, 0.05)
    for (let i = 1; i <= 7; i++) {
      const t = i / 8.2
      const x = top.x + (end.x - top.x) * t
      const y = top.y + (end.y - top.y) * t
      hk.at(x, y - 0.04, 0, 0, 0, Math.PI).cone(i % 2 ? HULL_RED : SAIL, 0.28, 0.55, 3, 0, 0, 0, 0, 1, 0.12)
    }
  }
  for (const e of [-1, 1]) hk.beam(ROPE, top, new THREE.Vector3(e * 3.9, mainY, 0.25), 0.05)

  // 船首像（−x）：大骷髅 + 红头巾白点 + 金角 + 金耳环 + 一颗金牙 + 背后交叉骨（朝 −x，两舷看得见侧脸）
  const head = hk.at(-12.95, KEEL + 9.45, 0, -Math.PI / 2)
  const crossAt = (a: THREE.Vector3, c: THREE.Vector3): void => {
    head.beam(BONE, a, c, 0.2)
    for (const q of [a, c]) for (const sg of [-1, 1]) head.ball(BONE, 0.16, q.x, q.y + sg * 0.1, q.z, 7, 5)
  }
  crossAt(new THREE.Vector3(-1.55, -1.7, -0.35), new THREE.Vector3(1.55, 0.05, -0.35))
  crossAt(new THREE.Vector3(1.55, -1.7, -0.35), new THREE.Vector3(-1.55, 0.05, -0.35))
  head.ball(BONE, 0.95, 0, 0, 0, 12, 8, 0.92)
  head.box(BONE, 1.25, 0.55, 0.9, 0, -0.6, 0.28)
  head.box(BONE, 0.98, 0.28, 0.78, 0, -1.0, 0.3)
  head.box(INK, 0.98, 0.14, 0.06, 0, -0.84, 0.74)
  for (let i = 0; i < 5; i++) head.box(i === 3 ? TRIM : BONE, 0.15, 0.2, 0.08, -0.36 + i * 0.18, -0.8, 0.76)
  for (const e of [-1, 1]) head.ball(INK, 0.27, e * 0.36, -0.12, 0.78, 8, 6, 1.05, 1, 0.45)
  head.box(INK, 0.2, 0.2, 0.08, 0, -0.42, 0.86, 0, 0, Math.PI / 4)
  head.ball(HULL_RED, 0.99, 0, 0.18, -0.06, 12, 8, 0.62)
  for (const [a, el] of [[-0.85, 0.75], [0, 0.85], [0.85, 0.75], [-0.42, 0.32], [0.42, 0.32]] as const) {
    head.ball(SAIL, 0.085, 0.99 * Math.cos(el) * Math.sin(a), 0.18 + 0.614 * Math.sin(el), -0.06 + 0.99 * Math.cos(el) * Math.cos(a), 6, 4, 0.6)
  }
  head.ball(HULL_RED, 0.22, 0, 0.32, -1.0, 7, 5)
  for (const e of [-1, 1]) head.box(HULL_RED, 0.2, 0.7, 0.06, e * 0.16, -0.08, -0.97, 0, 0, e * 0.35)
  for (const e of [-1, 1]) {
    head.at(e * 0.8, 0.32, -0.05, 0, 0, -e * 1.1).cyl(TRIM, 0.2, 0.15, 0.55, 7, 0, 0, 0)
    head.at(e * 1.29, 0.57, -0.05, 0, 0, -e * 0.3).cone(TRIM, 0.15, 0.62, 7, 0, 0, 0)
    head.geo(TRIM, new THREE.TorusGeometry(0.17, 0.045, 5, 10), e * 0.9, -0.45, 0, Math.PI / 2)
  }

  // 船尾楼（+x）：深木楼身 + 红檐板夹金线 + 挑檐楼顶 + 金框窗（两舷各二、尾面三、前脸二）+ 楼前隔舱板落到甲板、红舱门 + 尾角灯笼
  const sx = (CASTLE.x0 + CASTLE.x1) / 2
  const sl = CASTLE.x1 - CASTLE.x0
  const sy = KEEL + CASTLE.y
  const CZ = CASTLE.z
  const roof = sy + CASTLE.h
  hk.block(PLANK_B, sl, CASTLE.h, 2 * CZ, sx, sy, 0)
  hk.box(HULL_RED, sl + 0.04, 0.32, 2 * CZ + 0.04, sx, roof - 0.5, 0)
  for (const dy of [-0.69, -0.31]) hk.box(TRIM, sl + 0.06, 0.06, 2 * CZ + 0.06, sx, roof + dy, 0)
  hk.box(PLANK_A, sl + 0.3, 0.16, 2 * CZ + 0.3, sx, roof + 0.08, 0)
  hk.box(TRIM, sl + 0.32, 0.05, 2 * CZ + 0.32, sx, roof + 0.02, 0)
  const deckY = KEEL + lerpCurve(FLOOR, CASTLE.x0)
  const bh = hullZ(CASTLE.x0, deckY, W, KEEL) - 0.15
  hk.block(PLANK_A, 0.12, sy - deckY + 0.05, 2 * bh, CASTLE.x0 + 0.06, deckY - 0.05, 0)
  const fx = CASTLE.x0 - 0.01
  hk.box(TRIM, 0.05, 1.66, 1.04, fx, deckY + 0.8, 0)
  hk.box(HULL_RED, 0.06, 1.52, 0.86, fx - 0.02, deckY + 0.76, 0)
  for (const dz of [-0.22, 0.22]) hk.box(0x7a1f1f, 0.04, 1.4, 0.03, fx - 0.05, deckY + 0.76, dz)
  hk.geo(TRIM, new THREE.TorusGeometry(0.09, 0.025, 4, 8), fx - 0.07, deckY + 0.8, 0.26, Math.PI / 2)
  const win = (x: number, y: number, z: number, ry: number): void => {
    const w = hk.at(x, y, z, ry)
    w.box(TRIM, 0.58, 0.74, 0.05, 0, 0, 0)
    w.box(0x1a1210, 0.42, 0.56, 0.07, 0, 0, 0)
    w.box(TRIM, 0.04, 0.56, 0.08, 0, 0, 0)
    w.box(TRIM, 0.42, 0.04, 0.08, 0, 0.05, 0)
  }
  for (const z of [-CZ - 0.01, CZ + 0.01]) for (const x of [sx - 0.36, sx + 0.36]) win(x, sy + 1.55, z, 0)
  for (const z of [-1.3, 0, 1.3]) win(CASTLE.x1 + 0.01, sy + 1.6, z, Math.PI / 2)
  for (const z of [-1.1, 1.1]) win(CASTLE.x0 - 0.01, sy + 1.6, z, Math.PI / 2)
  for (const z of [-CZ + 0.18, CZ - 0.18]) {
    const lx = CASTLE.x1 - 0.18
    hk.cyl(MAST, 0.05, 0.05, 0.62, 5, lx, roof + 0.16, z)
    hk.box(0x2a1a12, 0.3, 0.06, 0.3, lx, roof + 0.98, z)
    hk.box(GOLD, 0.24, 0.34, 0.24, lx, roof + 0.79, z)
  }

  // ── 两舷上客站台（台面 2.9 m）+ 台阶 + 闸门 + 栏杆 + 高台操作亭（solid 桶，近景）──
  const PZ0 = AZ + 0.4
  const PZ1 = PZ0 + 2.05
  for (const sz of [-1, 1]) {
    const zc = sz * (PZ0 + PZ1) / 2
    p.k.box(CONCRETE, 14.4, 0.25, PZ1 - PZ0, 0, PLAT_Y - 0.125, zc)
    p.k.box(0xd9cfb8, 14.4, 0.06, PZ1 - PZ0, 0, PLAT_Y + 0.03, zc)
    for (let i = 0; i < 4; i++) p.k.block(0x9e9482, 0.35, PLAT_Y - 0.25, 0.35, -6.6 + i * 4.4, 0, zc)
    // 台阶在外侧沿 +x 上升（西端，靠栈桥）；平台口小平台
    stairs(p.k, -9.0 + 0.0, sz * (PZ1 + 0.65), Math.PI / 2, 1.2, PLAT_Y, CONCRETE)
    p.k.box(CONCRETE, 1.7, 0.25, 1.35, -3.35, PLAT_Y - 0.125, sz * (PZ1 + 0.62))
    fenceLine(p.k, -2.5, sz * PZ1, 7.2, sz * PZ1, 1.1, PLAT_Y)
    fenceLine(p.k, -4.2, sz * (PZ1 + 1.3), -2.5, sz * (PZ1 + 1.3), 1.1, PLAT_Y)
    for (const e of [-1, 1]) fenceLine(p.k, e * 7.2, sz * PZ0, e * 7.2, sz * PZ1, 1.1, PLAT_Y)
    // 船舷侧：每排一道闸门（桌面），移动档一道整栏
    if (desk) {
      const gx = [...ROW_X].reverse().map(x => -x).concat([...ROW_X])
      for (const x of gx) gate(p.k, x, sz * (PZ0 + 0.05), 0, 0.95, PLAT_Y)
      const ends = [-7.2, ...gx.flatMap(x => [x - 0.5, x + 0.5]), 7.2]
      for (let i = 0; i < ends.length; i += 2) if (ends[i + 1] - ends[i] > 0.2) fenceLine(p.k, ends[i], sz * (PZ0 + 0.05), ends[i + 1], sz * (PZ0 + 0.05), 1.0, PLAT_Y)
    } else fenceLine(p.k, -7.2, sz * (PZ0 + 0.05), 7.2, sz * (PZ0 + 0.05), 1.0, PLAT_Y)
    // 站台下沿灯带（夜）
    p.neon.box(0xffd08a, 14.4, 0.08, 0.08, 0, PLAT_Y - 0.28, sz * (PZ1 + 0.03))
  }
  // 地面安全栏：船首 / 船尾下方禁入。V2 西端拆两段：北半段收到 x −9.2（仍在低位扫掠 |x| ≤ 9.0 外），
  // 北台阶下船的出口通道贴着它往南走、栏端接出口闸东柱；南半段留在 −9.8 挡园路尽头
  fenceLine(p.k, 9.8, -3.1, 9.8, 3.1, 1.2, 0)
  fenceLine(p.k, -9.2, -3.1, -9.2, -0.2, 1.2, 0)
  fenceLine(p.k, -9.8, 0.25, -9.8, 3.1, 1.2, 0)
  // 高台操作亭（东端，站台同高看得到整船）
  p.k.block(0x9e9482, 2.6, PLAT_Y, 1.9, 8.9, 0, 6.3)
  booth(p, 8.9, 6.3, Math.PI, 2.6, 1.9, 2.4, 0x2e6b3a, TRIM, PLAT_Y)
  // 原名招牌：西（栈桥来向）/ 南 / 东三面，夜间发光
  litSign(p, 'pirateShip', 4.2, -12.3, 1.7, 0, -Math.PI / 2)
  for (const e of [-1, 1]) p.k.block(FENCE, 0.16, 1.2, 0.16, -12.25, 0, e * 1.6)
  litSign(p, 'pirateShip', 5.2, -0.5, 1.6, 7.35, 0)
  litSign(p, 'pirateShip', 5.2, 12.45, 1.6, 0, Math.PI / 2)
  for (const e of [-1, 1]) {
    p.k.block(FENCE, 0.16, 1.0, 0.16, -0.5 + e * 2.4, 0, 7.25)
    p.k.block(FENCE, 0.16, 1.0, 0.16, 12.35, 0, e * 2.4)
  }
  // 摆架顶跑马灯（A 字横梁）
  for (const e of [-1, 1]) bulbs(p.chase, -5.8 * K, 8.25 * K + 0.1, e * 2.82 * K, 5.8 * K, 8.25 * K + 0.1, e * 2.82 * K, 14)
  shade(p, 26, 12)
  return { rest }
}

/** 海盗船细节件（随骨同摆、近景才画）：座椅 + 压腿杠；桌面档再加舷窗、舷外圆盾、两端金栏杆、船尾楼顶栏杆、桅侧绳梯。部件局部系 = 骨局部系（原点 = 枢轴）。 */
function drawShipDetail(k: Kit, desk: boolean, KEEL: number): void {
  const W = 2.7
  const NAVY = 0x22304a
  for (let j = 0; j < 4; j++) {
    for (const sx of [-1, 1]) {
      // 中间 6 排面朝船心；两端观景排面朝船外
      const face = j === 3 ? sx : -sx
      const r = k.at(sx * ROW_X[j], KEEL + ROW_FLOOR[j], 0, face > 0 ? Math.PI / 2 : -Math.PI / 2)
      // 局部：乘客朝 +z，座排沿 x；凳面高 0.42、靠背前沿 z −0.23、压杠 0.95 / 0.32（rides/pirate.ship/rider.ts 同值）
      r.box(WOOD_D, 4.7, 0.3, 0.44, 0, 0.15, -0.02)
      r.box(WOOD_D, 4.7, 0.92, 0.1, 0, 0.67, -0.36)
      r.box(TRIM, 4.76, 0.06, 0.18, 0, 1.15, -0.35)
      for (const e of [-1, 1]) r.box(WOOD_D, 0.08, 1.0, 0.64, e * 2.39, 0.5, -0.06)
      for (const z of SEAT_Z) {
        r.box(HULL_RED, 0.84, 0.12, 0.46, z, 0.36, 0)
        r.box(HULL_RED, 0.8, 0.58, 0.08, z, 0.76, -0.27)
      }
      if (desk) {
        for (const z of SEAT_Z) {
          r.box(NAVY, 0.7, 0.11, 0.12, z, 0.95, 0.32)
          r.box(TRIM, 0.07, 0.5, 0.07, z, 0.66, 0.32)
        }
        for (let i = 1; i < SEAT_Z.length; i++) r.box(TRIM, 0.05, 0.2, 0.38, (SEAT_Z[i - 1] + SEAT_Z[i]) / 2, 0.52, -0.01)
      } else {
        r.box(NAVY, 4.5, 0.1, 0.1, 0, 0.9, 0.3)
        for (const e of [-1, 1]) r.box(TRIM, 0.07, 0.48, 0.07, e * 1.38, 0.62, 0.3)
      }
    }
  }
  if (!desk) return
  // 舷窗（剖面高比 0.36，红腰带下）：金框 + 黑芯 + 上挂红窗板半开
  for (let i = 0; i < 6; i++) {
    const x = -6.25 + i * 2.5
    const yb = lerpCurve(BILGE_UP, x)
    const y = KEEL + yb + (lerpCurve(GUNWALE, x) - yb) * 0.36
    const hz = hullZ(x, y, W, KEEL)
    for (const sd of [-1, 1]) {
      const p = k.at(x, y, sd * hz, sd > 0 ? 0 : Math.PI)
      p.box(TRIM, 0.62, 0.52, 0.05, 0, 0, 0.02)
      p.box(0x1a1210, 0.44, 0.34, 0.05, 0, 0, 0.04)
      p.at(0, 0.27, 0.06, 0, -0.62).box(HULL_RED, 0.5, 0.38, 0.04, 0, -0.19, 0)
    }
  }
  // 舷外圆盾：红 / 藏青相间，金边 + 金钉 + 米白 / 金竖带；空出摆臂挂耳（x ±4.4）
  const SHIELD_X = [-6.6, -5.5, -3.3, -2.2, -1.1, 0, 1.1, 2.2, 3.3, 5.5, 6.6]
  for (let i = 0; i < SHIELD_X.length; i++) {
    const x = SHIELD_X[i]
    const y = KEEL + lerpCurve(GUNWALE, x) - 0.5
    const hz = hullZ(x, y, W, KEEL)
    const red = i % 2 === 0
    for (const sd of [-1, 1]) {
      const s = k.at(x, y, sd * hz, sd > 0 ? 0 : Math.PI)
      s.cyl(TRIM, 0.5, 0.5, 0.05, 10, 0, 0, 0, 0, Math.PI / 2)
      s.cyl(red ? HULL_RED : NAVY, 0.45, 0.45, 0.07, 10, 0, 0, 0.03, 0, Math.PI / 2)
      s.box(red ? SAIL : TRIM, 0.16, 0.86, 0.02, 0, 0, 0.105)
      s.ball(TRIM, 0.11, 0, 0, 0.11, 6, 4)
    }
  }
  // 金栏杆：立柱 + 顶扶手沿折线走（步距约 0.5 m）
  const rail = (pts: readonly THREE.Vector3[], h: number): void => {
    let prev: THREE.Vector3 | null = null
    for (let n = 1; n < pts.length; n++) {
      const a = pts[n - 1]
      const b = pts[n]
      const m = Math.max(1, Math.round(a.distanceTo(b) / 0.5))
      for (let i = n === 1 ? 0 : 1; i <= m; i++) {
        const q = new THREE.Vector3().lerpVectors(a, b, i / m)
        k.cyl(TRIM, 0.045, 0.045, h - 0.04, 5, q.x, q.y, q.z)
        k.ball(TRIM, 0.07, q.x, q.y + h, q.z, 5, 3)
        const top = new THREE.Vector3(q.x, q.y + h, q.z)
        if (prev) k.beam(TRIM, prev, top, 0.07)
        prev = top
      }
    }
  }
  const onRail = (x: number, sd: number): THREE.Vector3 =>
    new THREE.Vector3(x, KEEL + lerpCurve(GUNWALE, x) + 0.09, sd * (halfBeam(x, W) * sectionF(1) - 0.07))
  for (const [x0, x1] of [
    [-11.9, -7.5],
    [7.5, CASTLE.x0 - 0.15],
  ] as const) {
    for (const sd of [-1, 1]) {
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 8; i++) pts.push(onRail(x0 + ((x1 - x0) * i) / 8, sd))
      rail(pts, 0.56)
    }
  }
  const ry = KEEL + CASTLE.y + CASTLE.h + 0.16
  const rz = CASTLE.z + 0.06
  const rx0 = CASTLE.x0 - 0.06
  const rx1 = CASTLE.x1 + 0.06
  rail(
    [new THREE.Vector3(rx0, ry, -rz), new THREE.Vector3(rx1, ry, -rz), new THREE.Vector3(rx1, ry, rz), new THREE.Vector3(rx0, ry, rz), new THREE.Vector3(rx0, ry, -rz)],
    0.5,
  )
  // 桅侧绳梯：每舷三根桅侧索（舷顶 → 瞭望台底）+ 横绳
  const yg = KEEL + lerpCurve(GUNWALE, 0) + 0.09
  for (const sd of [-1, 1]) {
    const zo = sd * (W * sectionF(1) - 0.04)
    const foot = [-0.8, 0, 0.8].map(x => new THREE.Vector3(x, yg, zo))
    const head = [-0.2, 0, 0.2].map(x => new THREE.Vector3(x, KEEL + NEST_Y, sd * 0.62))
    for (let i = 0; i < 3; i++) k.beam(ROPE, foot[i], head[i], 0.05)
    for (let t = 0.07; t < 0.97; t += 0.075) {
      k.beam(ROPE, new THREE.Vector3().lerpVectors(foot[0], head[0], t), new THREE.Vector3().lerpVectors(foot[2], head[2], t), 0.035)
    }
  }
}

// ── 惊涛骇浪 ──────────────────────────────────────────────────────────────
// 12-10 重做：时钟 / 形状 / 姿态 / 座位都在 rides/pirate.storm/（clock.ts、body.ts、rig.ts、seat.ts），这里只调用。

/** 片区入口调用：海盗船 + 惊涛骇浪（静态件 + 1 个 partRig + 2 个座位）。 */
export function pirateRides(b: ParkBuild): void {
  const desk = b.toon.tier === 'desktop'
  const ship = pirateShip(b)
  const storm = stormStatic(b)
  const K = rideHeightK('pirateShip')
  const KEEL = -(17 * K - 1.0)
  const tmp = new THREE.Matrix4()
  const shipPose = (t: number, out: THREE.Matrix4) => {
    out.copy(ship.rest).multiply(tmp.makeRotationZ(pirateAngle(t)))
  }
  const sPose = stormPose(storm)
  const pose = (t: number, i: number, out: THREE.Matrix4) => {
    if (i === 0) shipPose(t, out)
    else sPose(t, i - 1, out)
  }
  const sx = MLD_SITES.pirateShip
  const cx = (sx.x + storm.x) / 2
  const cz = (sx.z + storm.z) / 2
  const half = Math.hypot(sx.x - storm.x, sx.z - storm.z) / 2
  partRig(
    b,
    { name: 'pirate', parts: 1 + 1 + STORM_ARMS * 2, center: [cx, 12, cz], radius: half + 26, hideFar: true, updateM: 150 },
    (i, k) => {
      if (i === 0) drawShipDetail(k, desk, KEEL)
      else drawStormPart(k, i - 1, desk)
    },
    pose,
  )
  // 海盗船：按 ctx.slot 分到空座（+x 观景排相机座第一），上座走西端台阶上高台（rides/pirate.ship/seat.ts）
  const plat = ship.rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  registerSeat(b, 'pirate.ship', shipSeat(shipPose, plat, KEEL, desk, shipFlow.load ?? null))
  registerSeat(b, 'pirate.storm', stormSeat())
}
