// @frame plan
/**
 * D式漂移 · 赛道场地（52 × 20 m，报告第二章「卡丁车」+ 第四章修正）：
 * - 地面（pave 桶，贴地逐点取高，西端缓坡不悬空）：沥青主赛道 103 m（北直道 / 两只 R5.3 发夹 / 南直道 D 形内凹弯）、
 *   发夹内侧 + 内凹弯两侧红白路肩、直道白边线、起跑线黑白格 + 4 个发车格、北侧水泥维修区 + 维修道（进站弯 / 出站并线）+ 黄色候发框；
 * - 立体（europe 实心组，低矮件，不进常驻层）：跨道黑白格龙门（招牌双面 + 五连起跑灯）、维修墙 + 防护网、
 *   北排柱悬挑雨棚（红白檐 + 朝园路的招牌）、东北控制塔（玻璃塔台 + 计时牌）、领奖台、8 根泛光灯杆、
 *   发夹外侧双层轮胎墙（桌面逐个轮胎、移动档整段）、四周矮墙、发夹心裁判台、内场旗帜 / 轮胎塔、西北备用车区；
 * - 车：karts.ts（4 辆绕圈 + 乘坐车 + 备用车）。
 * 局部系 = 场心平移（kart 占地 rot = 0），赛道几何全部来自 kart.ts（测试同源）。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { groundHeight } from '../../terrain.ts'
import { GOLD, glow, place, shade, sign, sinkUnder, type Kit, type ParkBuild, type Place } from '../../kits/legacy.ts'
import {
  KART_CANOPY_NZ, KART_CANOPY_X, KART_FLOODS, KART_GANTRY_X, KART_GANTRY_Z, KART_HAIR_R, KART_HAIR_X, KART_HAIR_Z, KART_HALF_W,
  KART_LANE_N, KART_PIT_WALL_X, KART_PIT_WALL_Z, KART_PODIUM, KART_TOWER, KART_WAIT, canopyPosts, kartPitLanes, kartTrack,
} from './kart.ts'
import { buildKarts } from './karts.ts'
import { WINDOW_GLASS } from '../../style/night.ts'

const ASPHALT = 0x3c3f44
const PIT_ASPHALT = 0x50535a
const CONCRETE = 0xa9a79e
const LINE = 0xf2f2ee
const RED = 0xd8262a
const KERB_W = 0xf4f4f0
const YELLOW = 0xf2c21a
const TYRE = 0x1b1b1d
const WALL = 0xe8e6e0
const STEEL = 0x8e9296
const INK = 0x161616
const GLASS = 0xbfe3ff
const TEAM = [0xd8262a, 0x2f7fd8, 0xf2c21a, 0x2fb84a] as const

/** 铺面层高（贴地 +dy；同一 pave 网格靠层高错开）。 */
const DY_BASE = 0.025
const DY_PIT = 0.04
const DY_TRACK = 0.045
const DY_PAINT = 0.06
/** 路肩：内侧 0.7 m（曲率 > 0.08 /m 才画）。 */
const KERB_W_M = 0.7
const KERB_CURV = 0.08
/** 发夹外侧轮胎墙：半径（离发夹心）/ 轮胎半径 / 角度范围（φ：0 = 正东 / 正西，+90° = 南）。 */
const TYRE_R = 0.28
const TYRE_ARC_R = KART_HAIR_R + KART_HALF_W + 0.35
const TYRE_ARC_E: readonly [number, number] = [-60, 90]
const TYRE_ARC_W: readonly [number, number] = [-80, 90]

/** 贴地三角收集器（场心局部 XZ → 园区坐标，逐点取地面高，自动朝上；顶点色）。 */
class Flat {
  private readonly pos: number[] = []
  private readonly col: number[] = []
  private readonly c = new THREE.Color()
  constructor(private readonly ox: number, private readonly oz: number) {}
  tri(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dy: number, hex: number): void {
    if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) < 0) {
      ;[bx, bz, cx, cz] = [cx, cz, bx, bz]
    }
    this.c.setHex(hex)
    for (const [x, z] of [[ax, az], [bx, bz], [cx, cz]] as const) {
      const wx = this.ox + x
      const wz = this.oz + z
      this.pos.push(wx, groundHeight(wx, wz) + dy, wz)
      this.col.push(this.c.r, this.c.g, this.c.b)
    }
  }
  /** 四边形 a0-a1-b1-b0（任意绕向）。 */
  quad(a0x: number, a0z: number, a1x: number, a1z: number, b1x: number, b1z: number, b0x: number, b0z: number, dy: number, hex: number): void {
    this.tri(a0x, a0z, a1x, a1z, b1x, b1z, dy, hex)
    this.tri(a0x, a0z, b1x, b1z, b0x, b0z, dy, hex)
  }
  /** 轴对齐矩形（x0..x1 × z0..z1，按 cell 切格贴地）。 */
  rect(x0: number, x1: number, z0: number, z1: number, dy: number, hex: number, cell = 2): void {
    const nx = Math.max(1, Math.round((x1 - x0) / cell))
    const nz = Math.max(1, Math.round((z1 - z0) / cell))
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const xa = x0 + ((x1 - x0) * i) / nx
        const xb = x0 + ((x1 - x0) * (i + 1)) / nx
        const za = z0 + ((z1 - z0) * j) / nz
        const zb = z0 + ((z1 - z0) * (j + 1)) / nz
        this.quad(xa, za, xb, za, xb, zb, xa, zb, dy, hex)
      }
    }
  }
  geometry(): THREE.BufferGeometry | null {
    if (!this.pos.length) return null
    const g = new THREE.BufferGeometry()
    const n = this.pos.length / 3
    const nor = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) nor[i * 3 + 1] = 1
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    return g
  }
}

/** 折线右手侧单位法向（行进方向 f → (−fz, fx)；主赛道顺行时 = 内场方向）。 */
function sideAt(xs: ArrayLike<number>, zs: ArrayLike<number>, n: number, closed: boolean, i: number): [number, number] {
  const a = closed ? (i - 1 + n) % n : Math.max(0, i - 1)
  const c = closed ? (i + 1) % n : Math.min(n - 1, i + 1)
  const fx = xs[c] - xs[a]
  const fz = zs[c] - zs[a]
  const L = Math.hypot(fx, fz) || 1
  return [-fz / L, fx / L]
}

/** 沿折线的横向带（偏移 o0..o1，右手为正）；pick 返回 null = 该段不画。 */
function ribbon(f: Flat, xs: ArrayLike<number>, zs: ArrayLike<number>, closed: boolean, o0: number, o1: number, dy: number, pick: (i: number) => number | null): void {
  const n = xs.length
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const hex = pick(i)
    if (hex === null) continue
    const j = (i + 1) % n
    const [sx, sz] = sideAt(xs, zs, n, closed, i)
    const [tx, tz] = sideAt(xs, zs, n, closed, j)
    f.quad(
      xs[i] + sx * o0, zs[i] + sz * o0,
      xs[i] + sx * o1, zs[i] + sz * o1,
      xs[j] + tx * o1, zs[j] + tz * o1,
      xs[j] + tx * o0, zs[j] + tz * o0,
      dy, hex,
    )
  }
}

/** 画地面用的赛道折线：行车线 0.5 m 一点，地面带隔点取 ≈ 1 m 一段（曲率取两点里绝对值大的，路肩判定不漏弯）。 */
function groundTrack(): { x: number[]; z: number[]; curv: number[]; n: number; step: number } {
  const tr = kartTrack()
  const x: number[] = []
  const z: number[] = []
  const curv: number[] = []
  for (let i = 0; i + 1 < tr.n; i += 2) {
    x.push(tr.x[i])
    z.push(tr.z[i])
    const a = tr.curv[i]
    const b = tr.curv[i + 1]
    curv.push(Math.abs(a) > Math.abs(b) ? a : b)
  }
  return { x, z, curv, n: x.length, step: (tr.step * tr.n) / x.length }
}

/** 地面层：主赛道 / 路肩 / 边线 / 起跑格 / 维修区 / 维修道 / 候发框。 */
function drawGround(b: ParkBuild, desktop: boolean): void {
  const kt = MLD_SITES.kart
  const f = new Flat(kt.x, kt.z)
  const tr = groundTrack()
  const H = KART_HALF_W
  // 北侧水泥维修区（场地北缘 → 北直道外沿）
  f.rect(-kt.hw, kt.hw, -kt.hd, KART_LANE_N - H - 0.05, DY_BASE, CONCRETE, 3)
  // 维修道：进站弯 → 候发直道 → 出站并线（沥青略浅于主赛道）
  const pit = kartPitLanes()
  const pts = [...pit.in, ...pit.out]
  ribbon(f, pts.map(p => p[0]), pts.map(p => p[1]), false, -1.25, 1.25, DY_PIT, () => PIT_ASPHALT)
  // 主赛道
  ribbon(f, tr.x, tr.z, true, -H, H, DY_TRACK, () => ASPHALT)
  const kerb = (i: number) => Math.max(Math.abs(tr.curv[i]), Math.abs(tr.curv[(i + 1) % tr.n])) > KERB_CURV
  const stripe = (i: number) => (Math.floor((i * tr.step) / 1.0) % 2 ? RED : KERB_W)
  // 内侧路肩（发夹 + 内凹弯）；外侧路肩只在南直道内凹弯（发夹外侧留给轮胎墙）
  ribbon(f, tr.x, tr.z, true, H, H + KERB_W_M, DY_TRACK, i => (kerb(i) ? stripe(i) : null))
  ribbon(f, tr.x, tr.z, true, -H - KERB_W_M * 0.8, -H, DY_TRACK, i => (kerb(i) && tr.z[i] > KART_HAIR_Z && Math.abs(tr.x[i]) < KART_HAIR_X - 0.5 ? stripe(i) : null))
  if (desktop) {
    ribbon(f, tr.x, tr.z, true, H - 0.24, H - 0.12, DY_PAINT, i => (kerb(i) ? null : LINE))
    ribbon(f, tr.x, tr.z, true, -H + 0.12, -H + 0.24, DY_PAINT, i => (kerb(i) ? null : LINE))
  }
  // 起跑线（北直道 x = 龙门处）：两列黑白格
  const zs0 = KART_LANE_N - H
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 2; c++) {
      const x0 = KART_GANTRY_X - 0.4 + c * 0.4
      const z0 = zs0 + r * 0.5
      f.rect(x0, x0 + 0.4, z0, z0 + 0.5, DY_PAINT, (r + c) % 2 ? INK : LINE, 1)
    }
  }
  // 发车格（起跑线后错列 4 格：前横线 + 两侧短线）
  if (desktop) {
    for (let g = 0; g < 4; g++) {
      const gx = KART_GANTRY_X - 2.2 - g * 2.4
      const gz = KART_LANE_N + (g % 2 ? 1.2 : -1.2)
      f.rect(gx - 0.1, gx, gz - 0.75, gz + 0.75, DY_PAINT, LINE, 2)
      for (const e of [-1, 1]) f.rect(gx - 1.6, gx, gz + e * 0.75 - 0.05, gz + e * 0.75 + 0.05, DY_PAINT, LINE, 2)
    }
  }
  // 维修道南侧白线 + 候发黄框
  const i0 = pit.in[pit.in.length - 1][0]
  const o0 = pit.out[0][0]
  f.rect(i0, o0, KART_WAIT.z + 1.25 - 0.06, KART_WAIT.z + 1.25 + 0.06, DY_PAINT, LINE, 20)
  const bx = 1.5
  const bz = 0.95
  for (const e of [-1, 1]) {
    f.rect(KART_WAIT.x - bx, KART_WAIT.x + bx, KART_WAIT.z + e * bz - 0.06, KART_WAIT.z + e * bz + 0.06, DY_PAINT, YELLOW, 4)
    f.rect(KART_WAIT.x + e * bx - 0.06, KART_WAIT.x + e * bx + 0.06, KART_WAIT.z - bz, KART_WAIT.z + bz, DY_PAINT, YELLOW, 4)
  }
  const g = f.geometry()
  if (g) {
    const k = b.pave.at()
    k.pat = 0
    k.geo(0xffffff, g)
  }
}

/** 贴地矮墙（坡上自动分段，墙顶红压条）。 */
function wallRun(b: ParkBuild, x0: number, z0: number, x1: number, z1: number, h = 0.62): void {
  const kt = MLD_SITES.kart
  const g0 = groundHeight(kt.x + x0, kt.z + z0)
  const g1 = groundHeight(kt.x + x1, kt.z + z1)
  const len = Math.hypot(x1 - x0, z1 - z0)
  if (Math.abs(g1 - g0) > 0.08 && len > 1.5) {
    const mx = (x0 + x1) / 2
    const mz = (z0 + z1) / 2
    wallRun(b, x0, z0, mx, mz, h)
    wallRun(b, mx, mz, x1, z1, h)
    return
  }
  const y = Math.min(g0, g1)
  const hh = h + Math.abs(g1 - g0)
  const ry = Math.atan2(x1 - x0, z1 - z0)
  const k = b.solid.europe.at(kt.x + (x0 + x1) / 2, y, kt.z + (z0 + z1) / 2, ry)
  k.block(WALL, 0.3, hh, len + 0.02, 0, 0, 0)
  // 红压顶：只画朝上的一面（车上 / 步行眼高都在墙顶之上）
  k.plane(RED, 0.34, len + 0.04, 0, hh + 0.005, 0, 0, -Math.PI / 2)
}

/** 发夹外侧轮胎墙：桌面逐个两层（上层红白相间），移动档每 1.6 m 一段黑块。 */
function tyreArc(b: ParkBuild, side: 1 | -1, desktop: boolean): void {
  const kt = MLD_SITES.kart
  const [a0, a1] = side > 0 ? TYRE_ARC_E : TYRE_ARC_W
  const R = TYRE_ARC_R
  const cx = side * KART_HAIR_X
  const arc = ((a1 - a0) * Math.PI) / 180
  const pitch = desktop ? TYRE_R * 2.15 : 1.6
  const n = Math.max(2, Math.round((arc * R) / pitch))
  for (let i = 0; i <= n; i++) {
    const phi = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180
    const lx = cx + side * R * Math.cos(phi)
    const lz = KART_HAIR_Z + R * Math.sin(phi)
    const y = groundHeight(kt.x + lx, kt.z + lz)
    const k = b.solid.europe.at(kt.x + lx, y, kt.z + lz)
    if (desktop) {
      // 一摞两只轮胎 = 一节开口六棱柱（顶面在视线下方看不见），黑 / 红 / 黑 / 白相间
      k.cyl(i % 2 ? TYRE : Math.floor(i / 2) % 2 ? RED : KERB_W, TYRE_R, TYRE_R, 0.5, 6, 0, 0, 0, 0, 0, 0, true)
    } else if (i < n) {
      // 弧切向：东 (−sinφ, cosφ)，西 (sinφ, cosφ)
      k.block(i % 2 ? RED : TYRE, 0.55, 0.5, pitch, 0, 0, 0, Math.atan2(-side * Math.sin(phi), Math.cos(phi)))
    }
  }
}

/** 跨道黑白格龙门：两根钢柱（维修墙上 / 内场边）+ 黑白格横幅 + 双面「D式漂移」+ 迎车面五连起跑灯。 */
function gantry(p: Place, desktop: boolean): void {
  const [za, zb] = KART_GANTRY_Z
  const zc = (za + zb) / 2
  const span = zb - za
  const x = KART_GANTRY_X
  for (const z of KART_GANTRY_Z) {
    p.k.cyl(STEEL, 0.24, 0.2, 5.95, 8, x, 0, z)
    p.k.box(INK, 0.5, 0.18, 0.5, x, 0.09, z)
    p.neon.box(0xff3020, 0.16, 0.16, 0.16, x, 6.04, z)
  }
  // 横梁（上下两道）+ 黑白格带 + 招牌板
  p.k.box(STEEL, 0.18, 0.18, span + 0.5, x, 3.98, zc)
  p.k.box(STEEL, 0.18, 0.18, span + 0.5, x, 5.62, zc)
  p.k.box(LINE, 0.12, 0.62, span + 0.1, x, 4.36, zc)
  const cols = 20
  const sq = (span + 0.1) / cols
  for (const s of [-1, 1]) {
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < cols; c++) {
        if ((r + c) % 2) continue
        p.k.plane(INK, sq, 0.31, x + s * 0.065, 4.205 + r * 0.31, za - 0.05 + (c + 0.5) * sq, (s * Math.PI) / 2)
      }
    }
    p.k.box(INK, 0.04, 0.96, 3.7, x + s * 0.08, 5.15, zc)
    sign(p, 'kart', 3.3, x + s * 0.11, 5.15, zc, (s * Math.PI) / 2)
  }
  p.k.box(0x2a2a2a, 0.14, 0.96, 3.7, x, 5.15, zc)
  // 五连起跑灯（迎车面 −x，挂在格带下）
  p.k.box(0x1a1a1a, 0.22, 0.5, 2.8, x - 0.04, 3.66, zc)
  for (let j = 0; j < 5; j++) p.neon.box(0xff2a1a, 0.06, 0.3, 0.3, x - 0.18, 3.66, zc + (j - 2) * 0.52)
  glow(p, x - 0.5, 3.66, zc, 0xff3020, 1.3)
  glow(p, x, 5.15, zc, 0xfff0d0, 1.4)
  if (desktop) for (const z of KART_GANTRY_Z) p.k.beam(STEEL, new THREE.Vector3(x, 3.98, z), new THREE.Vector3(x, 5.62, z + (z < zc ? 0.9 : -0.9)), 0.08)
}

/** 维修墙 + 顶上防护网（柱 + 两道横杆）。 */
function pitWall(p: Place, desktop: boolean): void {
  const [w0, w1] = KART_PIT_WALL_X
  const len = w1 - w0
  const cx = (w0 + w1) / 2
  p.k.block(WALL, len, 0.95, 0.4, cx, 0, KART_PIT_WALL_Z)
  p.k.box(RED, len + 0.04, 0.12, 0.44, cx, 0.95, KART_PIT_WALL_Z)
  if (!desktop) return
  const posts = Math.round(len / 3)
  for (let i = 0; i <= posts; i++) p.k.cyl(STEEL, 0.04, 0.04, 1.35, 4, w0 + (len * i) / posts, 0.95, KART_PIT_WALL_Z)
  for (const y of [1.55, 2.28]) p.k.box(STEEL, len, 0.05, 0.05, cx, y, KART_PIT_WALL_Z)
}

/** 维修道悬挑雨棚：北排钢柱 + 斜撑 + 白顶 + 南沿红白檐 + 北沿朝园路的招牌女儿墙 + 棚下灯带。 */
function canopy(p: Place, desktop: boolean): void {
  const [x0, x1] = KART_CANOPY_X
  const cx = (x0 + x1) / 2
  const w = x1 - x0
  const zN = KART_CANOPY_NZ - 0.2
  const zS = -7.15
  const zc = (zN + zS) / 2
  const y = 4.0
  for (const [px, pz] of canopyPosts()) {
    p.k.cyl(STEEL, 0.15, 0.13, y, 6, px, 0, pz)
    if (desktop) p.k.beam(STEEL, new THREE.Vector3(px, 2.5, pz), new THREE.Vector3(px, y - 0.05, zS + 0.5), 0.1)
  }
  p.k.box(KERB_W, w + 0.2, 0.18, zS - zN, cx, y + 0.09, zc)
  p.k.box(KERB_W, w + 0.2, 0.55, 0.08, cx, y - 0.1, zS)
  const n = Math.round(w)
  for (let i = 0; i < n; i += 2) p.k.plane(RED, 1, 0.55, x0 + (i + 0.5) * (w / n), y - 0.1, zS + 0.045)
  // 北沿女儿墙 + 招牌（朝 −z = 园路 / 入口来向）
  const sx = Math.min(x1 - 3, Math.max(x0 + 3, -1.6))
  p.k.block(RED, 4.9, 1.35, 0.14, sx, y + 0.18, zN + 0.07)
  p.k.box(KERB_W, 5.0, 0.12, 0.2, sx, y + 1.55, zN + 0.07)
  sign(p, 'kart', 4.3, sx, y + 0.85, zN - 0.01, Math.PI)
  glow(p, sx, y + 0.9, zN - 0.6, 0xfff0d0, 1.6)
  // 棚下暖光灯带
  p.neon.box(0xfff0c8, w - 0.6, 0.05, 0.14, cx, y - 0.02, zc + 0.4)
  for (let i = 0; i < 3; i++) glow(p, x0 + w * (0.2 + i * 0.3), y - 0.3, zc + 0.4, 0xfff0c8, 1.2)
}

/** 东北控制塔：白墙底层 + 红腰线 + 玻璃塔台 + 白顶 + 屋顶计时牌（队色 + 白条，无文字）+ 东侧外楼梯 + 天线小旗。 */
function tower(b: ParkBuild, desktop: boolean): void {
  const kt = MLD_SITES.kart
  const T = KART_TOWER
  const p = place(b, 'europe', kt.x + T.x, kt.z + T.z, 0)
  const W = T.hw * 2
  const D = T.hd * 2
  // 塔身下探到占地最低地面（坡上低侧不悬空）
  const sink = sinkUnder(p, W / 2 - 0.2, D / 2 - 0.2) + 0.04
  p.k.block(WALL, W - 0.4, 2.8 + sink, D - 0.4, 0, -sink, 0)
  p.k.box(0x2a2a2a, 0.9, 2.0, 0.06, -0.6, 1.0, D / 2 - 0.18)
  p.neon.box(WINDOW_GLASS, 1.1, 0.7, 0.06, 0.8, 1.7, D / 2 - 0.18)
  p.k.block(RED, W + 0.1, 0.26, D + 0.1, 0, 2.8, 0)
  p.k.block(0x2a3340, W - 0.1, 2.2, D - 0.1, 0, 3.06, 0)
  p.neon.box(WINDOW_GLASS, W - 0.4, 1.35, 0.06, 0, 4.2, D / 2 - 0.02)
  for (const e of [-1, 1]) p.neon.box(WINDOW_GLASS, 0.06, 1.35, D - 0.5, e * (W / 2 - 0.02), 4.2, 0)
  p.k.block(KERB_W, W + 0.5, 0.24, D + 0.5, 0, 5.26, 0)
  p.k.box(RED, W + 0.54, 0.14, D + 0.54, 0, 5.3, 0)
  // 计时牌（朝赛道 +z）
  p.k.block(STEEL, 0.1, 0.5, 0.1, -1.4, 5.5, 0.5)
  p.k.block(STEEL, 0.1, 0.5, 0.1, 1.4, 5.5, 0.5)
  p.k.box(0x14171c, 3.3, 1.45, 0.16, 0, 6.7, 0.5)
  const rows = desktop ? 4 : 2
  for (let r = 0; r < rows; r++) {
    const ry = 7.2 - r * 0.33
    p.neon.box(TEAM[r], 0.24, 0.22, 0.05, -1.3, ry, 0.6)
    p.neon.box(0xf4f4f0, 1.9 - r * 0.28, 0.16, 0.05, -1.05 + (1.9 - r * 0.28) / 2, ry, 0.6)
  }
  glow(p, 0, 6.7, 1.0, 0xfff0d0, 1.4)
  glow(p, 0, 4.2, D / 2 + 0.4, GLASS, 1.4)
  shade(p, W + 0.6, D + 0.6)
  if (!desktop) return
  // 东侧外楼梯 + 扶手
  const sx = W / 2 + 0.4
  p.k.beam(STEEL, new THREE.Vector3(sx, 0.1, D / 2 + 0.2), new THREE.Vector3(sx, 2.85, -D / 2 + 0.4), 0.18, 0.8)
  p.k.beam(STEEL, new THREE.Vector3(sx + 0.38, 1.0, D / 2 + 0.2), new THREE.Vector3(sx + 0.38, 3.75, -D / 2 + 0.4), 0.05)
  // 天线 + 小旗
  p.k.cyl(STEEL, 0.04, 0.03, 1.8, 4, W / 2 - 0.3, 5.5, -D / 2 + 0.3)
  p.cloth.plane(RED, 0.7, 0.45, W / 2 - 0.3 + 0.36, 7.05, -D / 2 + 0.3)
}

/** 领奖台：三级（金 / 银 / 铜顶 + 正面奖牌圆标）+ 黑白格背板 + 金杯。 */
function podium(b: ParkBuild, desktop: boolean): void {
  const kt = MLD_SITES.kart
  const P = KART_PODIUM
  const p = place(b, 'europe', kt.x + P.x, kt.z + P.z, 0)
  const steps = [[-0.85, 0.68, 0xc9ccd2], [0, 1.0, GOLD], [0.85, 0.46, 0xc27a3a]] as const
  for (const [x, h, top] of steps) {
    p.k.block(KERB_W, 0.84, h, 1.0, x, 0, 0)
    p.k.box(top, 0.86, 0.08, 1.02, x, h, 0)
    p.k.geo(top, new THREE.CircleGeometry(0.16, 10), x, h * 0.55, 0.505)
  }
  if (!desktop) return
  for (const e of [-1, 1]) p.k.block(STEEL, 0.08, 3.0, 0.08, e * 1.4, 0, -0.62)
  p.k.box(LINE, 2.9, 1.3, 0.06, 0, 2.3, -0.62)
  for (let r = 0; r < 4; r++) for (let c = 0; c < 9; c++) if ((r + c) % 2 === 0) p.k.plane(INK, 0.32, 0.32, -1.28 + c * 0.32, 1.81 + r * 0.32, -0.585)
  p.k.cyl(GOLD, 0.12, 0.12, 0.06, 8, 0, 1.08, 0)
  p.k.cyl(GOLD, 0.03, 0.03, 0.12, 4, 0, 1.14, 0)
  p.k.cyl(GOLD, 0.06, 0.15, 0.24, 8, 0, 1.26, 0)
  glow(p, 0, 1.6, 0.6, 0xffe9a8, 0.9)
}

/** 泛光灯杆（9 m）：灯头朝赛道中心下俯，灯面走 neon（夜里亮）+ 光晕。 */
function floods(b: ParkBuild, desktop: boolean): void {
  const kt = MLD_SITES.kart
  KART_FLOODS.forEach(([x, z], i) => {
    if (!desktop && i % 2) return
    const p = place(b, 'europe', kt.x + x, kt.z + z, 0)
    p.k.cyl(STEEL, 0.13, 0.09, 9.0, 4, 0, 0, 0, 0, 0, 0, true)
    const ry = Math.atan2(-x * 0.6, KART_HAIR_Z - z)
    const hk: Kit = p.k.at(0, 9.0, 0, ry).at(0, 0, 0, 0, 0.5)
    hk.box(0x2a2d31, 1.5, 0.72, 0.22)
    p.neon.at(0, 9.0, 0, ry).at(0, 0, 0, 0, 0.5).box(0xfdf8e8, 1.34, 0.56, 0.06, 0, 0, 0.12)
    glow(p, Math.sin(ry) * 0.4, 8.8, Math.cos(ry) * 0.4, 0xf8fafc, 2.4)
  })
}

/** 发夹心裁判台：小白亭 + 橙顶 + 黄旗。 */
function marshal(b: ParkBuild, lx: number, lz: number): void {
  const kt = MLD_SITES.kart
  const p = place(b, 'europe', kt.x + lx, kt.z + lz, lx > 0 ? -Math.PI / 2 : Math.PI / 2)
  p.k.block(WALL, 0.9, 1.15, 0.9, 0, 0, 0)
  p.k.box(0x2a3340, 0.7, 0.36, 0.04, 0, 0.82, 0.46)
  p.k.box(0xf07a1a, 1.2, 0.1, 1.2, 0, 1.2, 0)
  p.k.cyl(STEEL, 0.03, 0.03, 1.8, 4, 0.4, 1.2, 0.4)
  p.cloth.plane(YELLOW, 0.6, 0.42, 0.72, 2.7, 0.4)
}

/** 内场：队色旗 + 轮胎塔；西北备用车区：轮胎堆 + 油桶。 */
function decor(b: ParkBuild): void {
  const kt = MLD_SITES.kart
  const flags = [[-12.5, 1.2], [-4.5, 0.9], [4.8, 0.2], [12.5, 1.2]] as const
  flags.forEach(([x, z], i) => {
    const p = place(b, 'europe', kt.x + x, kt.z + z, 0)
    p.k.cyl(STEEL, 0.04, 0.03, 3.2, 4, 0, 0, 0)
    p.cloth.plane(TEAM[i], 0.55, 1.9, 0.3, 2.15, 0)
  })
  const py = place(b, 'europe', kt.x - 8.8, kt.z + 1.2, 0.3)
  const tiers = [[-0.78, 0], [0, 0], [0.78, 0], [-0.39, 1], [0.39, 1], [0, 2]] as const
  tiers.forEach(([x, t], i) => py.k.cyl(TEAM[i % 4], 0.38, 0.38, 0.28, 8, x, t * 0.28, 0, 0, 0, 0, true))
  for (const [x, n] of [[-16.2, 4], [-15.4, 3]] as const) {
    const p = place(b, 'europe', kt.x + x, kt.z - 9.35, 0)
    for (let j = 0; j < n; j++) p.k.cyl(TYRE, 0.27, 0.27, 0.22, 6, 0, j * 0.22, 0, 0, 0, 0, true)
  }
  const fuel = place(b, 'europe', kt.x - 14.6, kt.z - 9.4, 0.2)
  for (const e of [-1, 1]) fuel.k.block(RED, 0.3, 0.42, 0.22, e * 0.2, 0, 0)
}

/** D式漂移整场（由 europe legacy 调用；车由 karts.ts 画）。 */
export function buildKartCircuit(b: ParkBuild): void {
  const kt = MLD_SITES.kart
  const desktop = b.toon.tier === 'desktop'
  drawGround(b, desktop)
  // 四周矮墙（南北两长边中部 8 m 进出口，与 contract obstacles 的 kart-tyres 同位）
  const ex = 4
  for (const z of [-kt.hd + 0.15, kt.hd - 0.15]) {
    wallRun(b, -kt.hw, z, -ex, z)
    wallRun(b, ex, z, kt.hw, z)
  }
  for (const x of [-kt.hw + 0.15, kt.hw - 0.15]) wallRun(b, x, -kt.hd, x, kt.hd)
  // 南口红白门柱（北口由雨棚柱夹住）
  const pk = place(b, 'europe', kt.x, kt.z, 0)
  for (const e of [-1, 1]) {
    pk.k.cyl(KERB_W, 0.16, 0.16, 1.1, 8, e * ex, 0, kt.hd - 0.15)
    pk.k.cyl(RED, 0.17, 0.17, 0.2, 8, e * ex, 0.72, kt.hd - 0.15)
  }
  tyreArc(b, 1, desktop)
  tyreArc(b, -1, desktop)
  gantry(pk, desktop)
  pitWall(pk, desktop)
  canopy(pk, desktop)
  tower(b, desktop)
  podium(b, desktop)
  floods(b, desktop)
  if (desktop) {
    marshal(b, KART_HAIR_X, KART_HAIR_Z)
    marshal(b, -KART_HAIR_X, KART_HAIR_Z)
    decor(b)
  }
  buildKarts(b)
  // 不长树 / 不落杂物：沿长边四个圆覆盖矩形（比整场外接圆贴边，不清掉园路边的树）
  const r = Math.hypot(kt.hw / 4, kt.hd) + 2
  for (let i = 0; i < 4; i++) b.clear.push({ x: kt.x - kt.hw + (kt.hw / 4) * (2 * i + 1), z: kt.z, r })
}
