/**
 * IDOK-644 V2-D 整园围墙 / 湖岸栏杆（three 构建；边界几何见 perimeter-plan.ts，语汇见 PERIMETER.md）。
 *
 * - 一种材质（ctx.toon 共享 'toon' 槽 + aPat 程序纹样），桌面按路线切 2 块网格、移动 1 块；不投影、不进倒影；
 * - 墙 / 栏沿线 0.5 m 取 groundHeight 折线化出板接缝（最长 12 m 一板，墙脚下沉 0.35 m），地形起伏后自动跟随；
 * - 墙斜穿台地挡墙带时墙顶抬平到台面那侧、低端立阶柱（V2-E 墙顶跟台）；
 * - 墙外侧一圈低多边形树冠带（五棱锥），挡住墙头以上的园外空地；
 * - 员工门：门扇关死（碰撞沿用整段墙），门楣上一块「员工通道」小牌（独立贴图，近处才画）。
 */
import * as THREE from 'three'
import { MLD_PERIMETER } from '../../contract.ts'
import { Bucket, SANS, canvasTexture } from '../../kit.ts'
import type { ParkBuild } from '../build.ts'
import { PATTERN_INDEX, type MldTier, type PatternId } from '../core/types.ts'
import type { XZ } from '../survey.ts'
import { groundHeight, surfaceAt } from '../terrain.ts'
import { distToBarrier, insidePerimeter, liftAt, panelBreaks, perimeterObstacles, perimeterPlan, perimeterProfiles, type PerimeterSeg, type PerimeterStyle, type SegProfile, type StaffDoor } from './perimeter-plan.ts'

// ── 语汇 ────────────────────────────────────────────────────────────────

type Top = 'flat' | 'crenel' | 'stakes' | 'tiles'

interface WallLook {
  readonly h: number
  readonly plinth: number
  readonly plinthPat: PatternId
  readonly body: number
  readonly bodyPat: PatternId
  readonly cap: number
  readonly capPat: PatternId
  readonly post: number
  readonly postPat: PatternId
  readonly top: Top
  /** 墙心花窗 / 漏窗：[框, 芯]。 */
  readonly window?: readonly [number, number]
  /** 墙身横向缆绳（海盗村）。 */
  readonly rope?: number
}

type Infill = 'bars' | 'panel' | 'rope' | 'none'

interface RailLook {
  readonly h: number
  readonly post: number
  readonly postPat: PatternId
  /** 柱宽（米）：砖墩 / 石柱粗，木桩 / 竹竿细。 */
  readonly postW: number
  readonly rail: number
  readonly railPat: PatternId
  readonly infill: Infill
  readonly infillCol: number
}

/** 片区围墙语汇（色值取 style/palette.ts 对应片区色板）。 */
const WALL: Readonly<Record<PerimeterStyle, WallLook>> = {
  // 仿古城墙：白灰毛石（同 cityWall / 中国城西城墙）+ 垛口
  china: { h: 3.2, plinth: 0xa9aaa5, plinthPat: 'ashlar', body: 0xc9cac4, bodyPat: 'ashlar', cap: 0xb4b5af, capPat: 'none', post: 0xa9aaa5, postPat: 'ashlar', top: 'crenel' },
  // 美国西部：丹霞石基 + 原木栅（尖头）
  west: { h: 3.0, plinth: 0xa6543a, plinthPat: 'ashlar', body: 0x8a5a3a, bodyPat: 'wood', cap: 0x4a2c1a, capPat: 'wood', post: 0x5a3a24, postPat: 'wood', top: 'stakes' },
  // 梦幻世界：粉墙 + 白压顶 + 天蓝花窗
  dream: { h: 2.8, plinth: 0xc99ad8, plinthPat: 'none', body: 0xf4c4d6, bodyPat: 'none', cap: 0xeaf2fa, capPat: 'none', post: 0xeaf2fa, postPat: 'none', top: 'flat', window: [0xeaf2fa, 0x6ec6f0] },
  // 海盗村：木桩 + 缆绳
  pirate: { h: 2.6, plinth: 0x4b2e20, plinthPat: 'wood', body: 0x6b4a2e, bodyPat: 'wood', cap: 0x4b2e20, capPat: 'wood', post: 0x3f2a1c, postPat: 'wood', top: 'stakes', rope: 0xc9b48a },
  // 南太平洋：火山石基 + 竹编
  pacific: { h: 2.6, plinth: 0x3d3a38, plinthPat: 'ashlar', body: 0xc9b16a, bodyPat: 'thatch', cap: 0x8a7a4a, capPat: 'none', post: 0x9a8a4a, postPat: 'none', top: 'flat' },
  // 欧洲风情：红砖 + 米白压顶
  europe: { h: 2.6, plinth: 0x8e3f2e, plinthPat: 'brick', body: 0xb5533a, bodyPat: 'brick', cap: 0xe8dcc6, capPat: 'none', post: 0x9e4632, postPat: 'brick', top: 'flat' },
  // 曼佗罗园：白粉墙 + 黛瓦顶 + 灰框漏窗
  mantuoluo: { h: 2.6, plinth: 0x7e8782, plinthPat: 'ashlar', body: 0xf4f1ea, bodyPat: 'none', cap: 0x3e4a4c, capPat: 'tile-rows', post: 0xf4f1ea, postPat: 'none', top: 'tiles', window: [0x7e8782, 0x3e4a4c] },
  // 正门广场：同正门白围墙
  gate: { h: 2.6, plinth: 0xbdb5a5, plinthPat: 'none', body: 0xf2efe6, bodyPat: 'none', cap: 0x4e5a5e, capPat: 'none', post: 0xd8d2c4, postPat: 'none', top: 'flat' },
}

/** 片区湖岸栏杆语汇。 */
const RAIL: Readonly<Record<PerimeterStyle, RailLook>> = {
  china: { h: 1.05, post: 0xede6d8, postPat: 'none', postW: 0.32, rail: 0xede6d8, railPat: 'none', infill: 'panel', infillCol: 0xd9d0be },
  gate: { h: 1.05, post: 0xede6d8, postPat: 'none', postW: 0.32, rail: 0xede6d8, railPat: 'none', infill: 'panel', infillCol: 0xd9d0be },
  mantuoluo: { h: 0.95, post: 0x9c948a, postPat: 'ashlar', postW: 0.34, rail: 0xb8afa2, railPat: 'none', infill: 'panel', infillCol: 0x9c948a },
  europe: { h: 1.1, post: 0xb5533a, postPat: 'brick', postW: 0.42, rail: 0x2f3a36, railPat: 'none', infill: 'bars', infillCol: 0x2f3a36 },
  pirate: { h: 1.0, post: 0x5a3a24, postPat: 'wood', postW: 0.24, rail: 0x6b4a2e, railPat: 'wood', infill: 'rope', infillCol: 0xc9b48a },
  pacific: { h: 1.0, post: 0x9a8a4a, postPat: 'none', postW: 0.16, rail: 0xc9b16a, railPat: 'none', infill: 'none', infillCol: 0xc9b16a },
  west: { h: 1.05, post: 0x5a3a24, postPat: 'wood', postW: 0.22, rail: 0x8a5a3a, railPat: 'wood', infill: 'none', infillCol: 0x8a5a3a },
  dream: { h: 1.0, post: 0xeaf2fa, postPat: 'none', postW: 0.24, rail: 0xeaf2fa, railPat: 'none', infill: 'bars', infillCol: 0xc99ad8 },
}

const TREE_COLS = [0x2f5a35, 0x3a6b3c, 0x4c7a36, 0x335f3a] as const
const DOOR_IRON = 0x2f4f45
const DOOR_FRAME = 0x6a6f6c

interface TierCfg {
  /** 墙板长 / 栏杆跨距（米）。 */
  readonly panelM: number
  readonly bayM: number
  /** 墙身外侧面（湖上 / 高塔上回看）。 */
  readonly outer: boolean
  /** 勒脚、花窗、缆绳、垛口、尖头木栅、铁艺立杆等细节。 */
  readonly extras: boolean
  readonly treeM: number
  readonly chunks: number
  readonly signShowM: number
}

const TIER: Readonly<Record<MldTier, TierCfg>> = {
  desktop: { panelM: 8, bayM: 6, outer: true, extras: true, treeM: 9, chunks: 2, signShowM: 45 },
  mobile: { panelM: 12, bayM: 10, outer: false, extras: false, treeM: 15, chunks: 1, signShowM: 28 },
}

/** 墙脚下沉（跟地形，接缝藏进土里）。 */
const SINK = 0.35

// ── 顶点流（每纹样一份，交给 Bucket 合并成带 aPat 的一份几何） ────────────

type V3 = readonly [number, number, number]
const _c = new THREE.Color()

class Stream {
  readonly p: number[] = []
  readonly n: number[] = []
  readonly c: number[] = []
  tris = 0
  tri(a: V3, b: V3, c: V3, want: V3, hex: number): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) return
    nx /= len
    ny /= len
    nz /= len
    _c.setHex(hex)
    const flip = nx * want[0] + ny * want[1] + nz * want[2] < 0
    const order = flip ? [a, c, b] : [a, b, c]
    const s = flip ? -1 : 1
    for (const v of order) {
      this.p.push(v[0], v[1], v[2])
      this.n.push(nx * s, ny * s, nz * s)
      this.c.push(_c.r, _c.g, _c.b)
    }
    this.tris++
  }
  quad(a: V3, b: V3, c: V3, d: V3, want: V3, hex: number): void {
    this.tri(a, b, c, want, hex)
    this.tri(a, c, d, want, hex)
  }
  geometry(): THREE.BufferGeometry | null {
    if (!this.p.length) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3))
    return g
  }
}

class Chunk {
  readonly streams = new Map<PatternId, Stream>()
  s(pat: PatternId): Stream {
    let st = this.streams.get(pat)
    if (!st) this.streams.set(pat, (st = new Stream()))
    return st
  }
  get tris(): number {
    let t = 0
    for (const st of this.streams.values()) t += st.tris
    return t
  }
  build(): THREE.BufferGeometry | null {
    const bucket = new Bucket()
    const I = new THREE.Matrix4()
    for (const [pat, st] of this.streams) {
      const g = st.geometry()
      if (g) bucket.add(g, I, 0xffffff, 0, true, PATTERN_INDEX[pat])
    }
    return bucket.build()
  }
}

// ── 小件 ────────────────────────────────────────────────────────────────

const UP: V3 = [0, 1, 0]

/** 沿 a→b、外推 off 的竖面（底 y0a/y0b、顶 y1a/y1b）；want = 面朝向。 */
function face(st: Stream, a: XZ, b: XZ, n: XZ, off: number, y0a: number, y0b: number, y1a: number, y1b: number, hex: number): void {
  const ax = a[0] + n[0] * off, az = a[1] + n[1] * off
  const bx = b[0] + n[0] * off, bz = b[1] + n[1] * off
  const s = Math.sign(off) || 1
  st.quad([ax, y0a, az], [bx, y0b, bz], [bx, y1b, bz], [ax, y1a, az], [n[0] * s, 0, n[1] * s], hex)
}

/** 水平条（顶面）：a→b 之间，从 n·o0 到 n·o1。 */
function strip(st: Stream, a: XZ, b: XZ, n: XZ, o0: number, o1: number, ya: number, yb: number, hex: number): void {
  st.quad(
    [a[0] + n[0] * o0, ya, a[1] + n[1] * o0],
    [b[0] + n[0] * o0, yb, b[1] + n[1] * o0],
    [b[0] + n[0] * o1, yb, b[1] + n[1] * o1],
    [a[0] + n[0] * o1, ya, a[1] + n[1] * o1],
    UP,
    hex,
  )
}

/** 方柱：中心 c、沿墙 t / 法向 n 半宽 hw / hd，底 y0 顶 y1；outer = 画外侧面。 */
function post(st: Stream, c: XZ, t: XZ, n: XZ, hw: number, hd: number, y0: number, y1: number, hex: number, outer: boolean): void {
  const at = (u: number, v: number, y: number): V3 => [c[0] + t[0] * u + n[0] * v, y, c[1] + t[1] * u + n[1] * v]
  const quad = (u0: number, v0: number, u1: number, v1: number, want: V3) =>
    st.quad(at(u0, v0, y0), at(u1, v1, y0), at(u1, v1, y1), at(u0, v0, y1), want, hex)
  quad(-hw, hd, hw, hd, [n[0], 0, n[1]])
  quad(-hw, -hd, -hw, hd, [-t[0], 0, -t[1]])
  quad(hw, -hd, hw, hd, [t[0], 0, t[1]])
  if (outer) quad(-hw, -hd, hw, -hd, [-n[0], 0, -n[1]])
  st.quad(at(-hw, -hd, y1), at(hw, -hd, y1), at(hw, hd, y1), at(-hw, hd, y1), UP, hex)
}

/** 五棱锥树冠（落地，园外树冠带）。 */
function crown(st: Stream, x: number, z: number, y: number, r: number, h: number, hex: number, rot: number): void {
  const apex: V3 = [x, y + h, z]
  const ring: V3[] = []
  for (let i = 0; i < 5; i++) {
    const a = rot + (i / 5) * Math.PI * 2
    ring.push([x + Math.cos(a) * r, y + h * 0.18, z + Math.sin(a) * r])
  }
  for (let i = 0; i < 5; i++) {
    const p = ring[i]
    const q = ring[(i + 1) % 5]
    const mx = (p[0] + q[0]) / 2 - x
    const mz = (p[2] + q[2]) / 2 - z
    st.tri(p, q, apex, [mx, 0.4, mz], hex)
  }
}

function hash(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return s - Math.floor(s)
}

// ── 墙 / 栏 ────────────────────────────────────────────────────────────

interface Ctx {
  readonly cfg: TierCfg
  readonly inward: number
  readonly door: StaffDoor
  readonly prof: ReadonlyMap<number, SegProfile>
  /** 当前连续同类同风格段的累计弧长（壁柱 / 花窗按它等距排，不随短段重复）。 */
  acc: number
}

/** 弧长 [acc, acc + len) 内、位于 k·every + phase 的点（返回段内参数 0..1）。 */
function events(acc: number, len: number, every: number, phase: number): number[] {
  const out: number[] = []
  for (let k = Math.ceil((acc - phase) / every - 1e-9); ; k++) {
    const s = k * every + phase - acc
    if (s >= len - 1e-9) break
    if (s >= -1e-9) out.push(Math.max(0, s) / len)
  }
  return out
}

function segFrame(s: PerimeterSeg, inward: number): { t: XZ; n: XZ } {
  const tx = (s.b[0] - s.a[0]) / s.length
  const tz = (s.b[1] - s.a[1]) / s.length
  return { t: [tx, tz], n: [-tz * inward, tx * inward] }
}

function lerpXZ(a: XZ, b: XZ, u: number): XZ {
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]
}

/** 墙心花窗 / 漏窗：框 + 芯 + 拱头三角（内侧面）。 */
function wallWindow(ch: Chunk, c: XZ, t: XZ, n: XZ, half: number, g: number, col: readonly [number, number]): void {
  const y = g + 1.55
  const c0: XZ = [c[0] - t[0] * 0.65, c[1] - t[1] * 0.65]
  const c1: XZ = [c[0] + t[0] * 0.65, c[1] + t[1] * 0.65]
  face(ch.s('none'), c0, c1, n, half + 0.02, y - 0.5, y - 0.5, y + 0.5, y + 0.5, col[0])
  const d0: XZ = [c[0] - t[0] * 0.47, c[1] - t[1] * 0.47]
  const d1: XZ = [c[0] + t[0] * 0.47, c[1] + t[1] * 0.47]
  face(ch.s('none'), d0, d1, n, half + 0.04, y - 0.36, y - 0.36, y + 0.36, y + 0.36, col[1])
  const o = half + 0.02
  ch.s('none').tri([c0[0] + n[0] * o, y + 0.5, c0[1] + n[1] * o], [c1[0] + n[0] * o, y + 0.5, c1[1] + n[1] * o], [c[0] + n[0] * o, y + 0.85, c[1] + n[1] * o], [n[0], 0, n[1]], col[0])
}

function drawWall(ch: Chunk, s: PerimeterSeg, ctx: Ctx, segIndex: number): void {
  const L = WALL[s.style]
  const { t, n } = segFrame(s, ctx.inward)
  const half = MLD_PERIMETER.wallThick / 2
  // 两端外伸半个墙厚，折角处不露缝。
  const a: XZ = [s.a[0] - t[0] * half, s.a[1] - t[1] * half]
  const b: XZ = [s.b[0] + t[0] * half, s.b[1] + t[1] * half]
  const pr = ctx.prof.get(segIndex) as SegProfile
  const door = ctx.door.seg === segIndex ? ctx.door : null
  const P = ctx.cfg.panelM
  // 壁柱 / 花窗 / 缆绳：按整条墙的累计弧长等距（段首的外伸半墙厚不计）。
  for (const u of events(ctx.acc, s.length, P, 0)) {
    const c = lerpXZ(s.a, s.b, u)
    const g = groundHeight(c[0], c[1])
    if (door && Math.hypot(c[0] - door.x, c[1] - door.z) < door.width / 2 + 0.4) continue
    post(ch.s(L.postPat), c, t, n, 0.28, half + 0.12, g - SINK, g + liftAt(pr, u) + L.h + (L.top === 'tiles' ? 0.1 : 0.3), L.post, false)
  }
  if (ctx.cfg.extras) {
    for (const u of events(ctx.acc, s.length, P, P / 2)) {
      const c = lerpXZ(s.a, s.b, u)
      // 花窗 / 缆绳按墙顶走（抬高段贴在墙顶下）
      const g = groundHeight(c[0], c[1]) + liftAt(pr, u)
      if (door && Math.hypot(c[0] - door.x, c[1] - door.z) < door.width / 2 + 1.2) continue
      if (L.window) wallWindow(ch, c, t, n, half, g, L.window)
      if (L.rope) {
        const p0: XZ = [c[0] - t[0] * P / 2, c[1] - t[1] * P / 2]
        const p1: XZ = [c[0] + t[0] * P / 2, c[1] + t[1] * P / 2]
        const yh = g + L.h * 0.72
        const ym = g + L.h * 0.55
        face(ch.s('none'), p0, c, n, half + 0.06, yh, ym, yh + 0.09, ym + 0.09, L.rope)
        face(ch.s('none'), c, p1, n, half + 0.06, ym, yh, ym + 0.09, yh + 0.09, L.rope)
      }
    }
  }
  ctx.acc += s.length
  // 板接缝：跟地折线化；首尾板外伸到半墙厚处
  const us = panelBreaks(s, pr)
  const pts = us.map((u, i): XZ => (i === 0 ? a : i === us.length - 1 ? b : lerpXZ(s.a, s.b, u)))
  const gs = pts.map(p => groundHeight(p[0], p[1]))
  const tops = us.map((u, i) => gs[i] + liftAt(pr, u) + L.h)
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i]
    const q = pts[i + 1]
    const gp = gs[i]
    const gq = gs[i + 1]
    const y0p = gp - SINK
    const y0q = gq - SINK
    const ph = gp + 0.6
    const qh = gq + 0.6
    const tp = tops[i]
    const tq = tops[i + 1]
    // 勒脚（略凸）+ 墙身 + 压顶
    if (ctx.cfg.extras) {
      face(ch.s(L.plinthPat), p, q, n, half + 0.06, y0p, y0q, ph, qh, L.plinth)
      face(ch.s(L.bodyPat), p, q, n, half, ph, qh, tp, tq, L.body)
    } else face(ch.s(L.bodyPat), p, q, n, half, y0p, y0q, tp, tq, L.body)
    if (ctx.cfg.outer) face(ch.s(L.bodyPat), p, q, n, -half, y0p, y0q, tp, tq, L.body)
    if (L.top === 'tiles') {
      // 黛瓦两坡顶：檐口挑出 0.28 m，屋脊高 0.38 m。
      const e = half + 0.28
      const pr: V3 = [p[0], tp + 0.38, p[1]]
      const qr: V3 = [q[0], tq + 0.38, q[1]]
      ch.s(L.capPat).quad([p[0] + n[0] * e, tp - 0.05, p[1] + n[1] * e], [q[0] + n[0] * e, tq - 0.05, q[1] + n[1] * e], qr, pr, [n[0], 1, n[1]], L.cap)
      ch.s(L.capPat).quad([p[0] - n[0] * e, tp - 0.05, p[1] - n[1] * e], [q[0] - n[0] * e, tq - 0.05, q[1] - n[1] * e], qr, pr, [-n[0], 1, -n[1]], L.cap)
    } else if (L.top === 'stakes') {
      // 尖头木栅：墙头一排三角（内外两面），压顶细横木。
      strip(ch.s(L.capPat), p, q, n, -half, half, tp, tq, L.cap)
      if (ctx.cfg.extras) {
        const m = Math.max(2, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 1.0))
        for (let j = 0; j < m; j++) {
          const u0 = lerpXZ(p, q, j / m)
          const u1 = lerpXZ(p, q, (j + 1) / m)
          const um = lerpXZ(u0, u1, 0.5)
          const y = tp + (tq - tp) * ((j + 0.5) / m)
          const o = half
          ch.s(L.bodyPat).tri([u0[0] + n[0] * o, y, u0[1] + n[1] * o], [u1[0] + n[0] * o, y, u1[1] + n[1] * o], [um[0] + n[0] * o, y + 0.5, um[1] + n[1] * o], [n[0], 0, n[1]], L.body)
        }
      }
    } else {
      const w = half + 0.1
      strip(ch.s(L.capPat), p, q, n, -w, w, tp + 0.18, tq + 0.18, L.cap)
      if (ctx.cfg.extras) face(ch.s(L.capPat), p, q, n, w, tp, tq, tp + 0.18, tq + 0.18, L.cap)
      if (L.top === 'crenel' && ctx.cfg.extras) {
        // 垛口：每 3 m 一个，压在压顶外半边。
        const m = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 3))
        for (let j = 0; j < m; j++) {
          const c = lerpXZ(p, q, (j + 0.5) / m)
          const y = tp + (tq - tp) * ((j + 0.5) / m) + 0.18
          post(ch.s(L.bodyPat), [c[0] - n[0] * half * 0.35, c[1] - n[1] * half * 0.35], t, n, 0.5, half * 0.6, y, y + 0.7, L.body, false)
        }
      }
    }
  }
  if (door) drawDoor(ch, door, L)
}

function drawRail(ch: Chunk, s: PerimeterSeg, ctx: Ctx, segIndex: number): void {
  const R = RAIL[s.style]
  const { t, n } = segFrame(s, ctx.inward)
  const th = MLD_PERIMETER.railThick / 2
  const B = ctx.cfg.bayM
  // 立柱按累计弧长等距；段首若离上一根还远（新的一串）也立一根。
  const at = events(ctx.acc, s.length, B, 0)
  if (ctx.acc === 0 && at[0] !== 0) at.unshift(0)
  for (const u of at) {
    const c = lerpXZ(s.a, s.b, u)
    const g = groundHeight(c[0], c[1])
    post(ch.s(R.postPat), c, t, n, R.postW / 2, R.postW / 2, g - 0.2, g + R.h + 0.08, R.post, false)
  }
  // 铁艺立杆：跨内三根，按累计弧长排（不随短段丢失）
  if (ctx.cfg.extras && R.infill === 'bars') {
    for (const u of [B / 4, B / 2, (3 * B) / 4].flatMap(ph => events(ctx.acc, s.length, B, ph))) {
      const m = lerpXZ(s.a, s.b, u)
      const gm = groundHeight(m[0], m[1])
      const b0: XZ = [m[0] - t[0] * 0.035, m[1] - t[1] * 0.035]
      const b1: XZ = [m[0] + t[0] * 0.035, m[1] + t[1] * 0.035]
      face(ch.s('none'), b0, b1, n, th, gm + 0.1, gm + 0.1, gm + R.h - 0.1, gm + R.h - 0.1, R.infillCol)
    }
  }
  ctx.acc += s.length
  const us = panelBreaks(s, ctx.prof.get(segIndex) as SegProfile)
  for (let i = 0; i + 1 < us.length; i++) {
    const p = lerpXZ(s.a, s.b, us[i])
    const q = lerpXZ(s.a, s.b, us[i + 1])
    const gp = groundHeight(p[0], p[1])
    const gq = groundHeight(q[0], q[1])
    const tp = gp + R.h
    const tq = gq + R.h
    // 扶手（顶面 + 内侧面）
    const hw = th + 0.04
    strip(ch.s(R.railPat), p, q, n, -hw, hw, tp, tq, R.rail)
    face(ch.s(R.railPat), p, q, n, hw, tp - 0.12, tq - 0.12, tp, tq, R.rail)
    if (!ctx.cfg.extras) continue
    if (R.infill === 'panel') face(ch.s('none'), p, q, n, th, gp - 0.1, gq - 0.1, gp + R.h * 0.45, gq + R.h * 0.45, R.infillCol)
    else if (R.infill === 'bars') face(ch.s('none'), p, q, n, th, gp + 0.12, gq + 0.12, gp + 0.2, gq + 0.2, R.infillCol)
    else if (R.infill === 'rope') face(ch.s('none'), p, q, n, th, gp + R.h * 0.55, gq + R.h * 0.55, gp + R.h * 0.55 + 0.07, gq + R.h * 0.55 + 0.07, R.infillCol)
  }
}

/** 员工门：两扇深绿铁门（关死、挂锁）+ 门框柱 + 门楣；门牌另画（贴图）。 */
function drawDoor(ch: Chunk, d: StaffDoor, L: WallLook): void {
  const t: XZ = [d.tx, d.tz]
  const n: XZ = [d.nx, d.nz]
  const half = MLD_PERIMETER.wallThick / 2
  const g = groundHeight(d.x, d.z)
  const w = d.width / 2
  const a: XZ = [d.x - t[0] * w, d.z - t[1] * w]
  const b: XZ = [d.x + t[0] * w, d.z + t[1] * w]
  const c: XZ = [d.x, d.z]
  const st = ch.s('none')
  // 门扇（两扇，中缝略暗）+ 横档
  face(st, a, c, n, half + 0.05, g - 0.05, g - 0.05, g + 2.3, g + 2.3, DOOR_IRON)
  face(st, c, b, n, half + 0.05, g - 0.05, g - 0.05, g + 2.3, g + 2.3, DOOR_IRON)
  for (const y of [0.55, 1.6]) face(st, a, b, n, half + 0.07, g + y, g + y, g + y + 0.08, g + y + 0.08, 0x23392f)
  // 门缝 + 挂锁
  const s0: XZ = [d.x - t[0] * 0.03, d.z - t[1] * 0.03]
  const s1: XZ = [d.x + t[0] * 0.03, d.z + t[1] * 0.03]
  face(st, s0, s1, n, half + 0.075, g, g, g + 2.3, g + 2.3, 0x1a2a24)
  post(st, [c[0] + n[0] * (half + 0.12), c[1] + n[1] * (half + 0.12)], t, n, 0.07, 0.04, g + 1.05, g + 1.25, 0xc9a23a, false)
  // 门框柱 + 门楣（墙色压顶色）
  for (const e of [a, b]) post(ch.s(L.postPat), e, t, n, 0.24, half + 0.16, g - SINK, g + L.h + 0.35, DOOR_FRAME, true)
  face(st, a, b, n, half + 0.1, g + 2.3, g + 2.3, g + 2.62, g + 2.62, DOOR_FRAME)
}

// ── 树冠带 ──────────────────────────────────────────────────────────────

function drawTrees(ch: Chunk, s: PerimeterSeg, ctx: Ctx): number {
  const { t, n } = segFrame(s, ctx.inward)
  const k = Math.max(1, Math.round(s.length / ctx.cfg.treeM))
  let count = 0
  for (let i = 0; i < k; i++) {
    const c = lerpXZ(s.a, s.b, (i + 0.5) / k)
    const h0 = hash(c[0], c[1])
    const h1 = hash(c[1] + 3.1, c[0] - 7.7)
    const out = 4.5 + h0 * 6
    const x = c[0] - n[0] * out + t[0] * (h1 - 0.5) * 3
    const z = c[1] - n[1] * out + t[1] * (h1 - 0.5) * 3
    if (surfaceAt(x, z) !== 'outer') continue
    if (insidePerimeter(x, z) || distToBarrier(x, z) < 3) continue
    const g = groundHeight(x, z)
    crown(ch.s('none'), x, z, g - 0.3, 2.4 + h1 * 1.2, 7 + h0 * 5, TREE_COLS[Math.floor(h1 * TREE_COLS.length) % TREE_COLS.length], h0 * 6)
    count++
  }
  return count
}

// ── 门牌 ────────────────────────────────────────────────────────────────

function staffSign(b: ParkBuild, d: StaffDoor): THREE.Mesh {
  const tex = canvasTexture(256, 72, (ctx, w, h) => {
    ctx.fillStyle = '#1f3a32'
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#d8c98a'
    ctx.lineWidth = 4
    ctx.strokeRect(5, 5, w - 10, h - 10)
    ctx.fillStyle = '#f2ead2'
    ctx.font = `600 40px ${SANS}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('员工通道', w / 2, h / 2 + 2)
  })
  tex.name = 'mld-perimeter-staff-sign'
  tex.colorSpace = THREE.SRGBColorSpace
  b.textures.push(tex)
  const mat = new THREE.MeshLambertMaterial({ map: tex })
  mat.name = 'mld-perimeter-sign'
  const geo = new THREE.PlaneGeometry(1.5, 0.42)
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-perimeter-sign'
  const half = MLD_PERIMETER.wallThick / 2
  const g = groundHeight(d.x, d.z)
  mesh.position.set(d.x + d.nx * (half + 0.13), g + 2.46, d.z + d.nz * (half + 0.13))
  // 平面法线 +z → 朝园内法向 n
  mesh.rotation.y = Math.atan2(d.nx, d.nz)
  mesh.castShadow = false
  mesh.receiveShadow = false
  return mesh
}

// ── 入口 ────────────────────────────────────────────────────────────────

export interface PerimeterLayer {
  readonly group: THREE.Group
  /** 各块三角数（统筹预算扫描核对用）。 */
  readonly chunkTris: readonly number[]
  readonly trees: number
  /** 每帧（或节流）按玩家位置显隐门牌。 */
  step(px: number, pz: number): void
}

/** 构建整园围墙：碰撞进 b.extra（在种树 / 路边带之前调用，它们会自动让开墙体）。 */
export function buildPerimeter(b: ParkBuild, tier: MldTier): PerimeterLayer {
  const cfg = TIER[tier]
  const plan = perimeterPlan()
  b.extra.push(...perimeterObstacles())
  let area = 0
  for (let i = 0; i < plan.ring.length; i++) {
    const p = plan.ring[i]
    const q = plan.ring[(i + 1) % plan.ring.length]
    area += p[0] * q[1] - q[0] * p[1]
  }
  const { prof, steps } = perimeterProfiles(plan.segs)
  const ctx: Ctx = { cfg, inward: area > 0 ? 1 : -1, door: plan.staffDoor, prof, acc: 0 }

  // 按路线把会画的段切成 cfg.chunks 块（每块沿路线连续，包围球紧）。
  const drawn = plan.segs.map((s, i) => ({ s, i })).filter(o => o.s.kind === 'wall' || o.s.kind === 'rail')
  const total = drawn.reduce((v, o) => v + o.s.length, 0)
  const chunks = Array.from({ length: cfg.chunks }, () => new Chunk())
  let acc = 0
  let trees = 0
  let prev: { s: PerimeterSeg; i: number } | null = null
  const drawnChunk = new Map<number, number>()
  for (const o of drawn) {
    const ci = Math.min(cfg.chunks - 1, Math.floor((acc / total) * cfg.chunks))
    drawnChunk.set(o.i, ci)
    const ch = chunks[ci]
    acc += o.s.length
    if (!prev || prev.i !== o.i - 1 || prev.s.kind !== o.s.kind || prev.s.style !== o.s.style) ctx.acc = 0
    prev = o
    if (o.s.kind === 'wall') {
      drawWall(ch, o.s, ctx, o.i)
      trees += drawTrees(ch, o.s, ctx)
    } else drawRail(ch, o.s, ctx, o.i)
  }
  // 片区交界 / 墙栏转换收口柱（比墙高 0.5 m，压顶同片区）。
  const postCh = chunks[0]
  for (const pp of plan.posts) {
    const si = plan.segs.findIndex(q => q.a[0] === pp.x && q.a[1] === pp.z)
    const s = plan.segs[Math.max(0, si)]
    const { t, n } = segFrame(s, ctx.inward)
    const g = groundHeight(pp.x, pp.z) + (pp.kind === 'wall' ? (prof.get(si)?.lift[0] ?? 0) : 0)
    if (pp.kind === 'wall') {
      const L = WALL[pp.style]
      post(postCh.s(L.postPat), [pp.x, pp.z], t, n, 0.45, MLD_PERIMETER.wallThick / 2 + 0.22, g - SINK, g + L.h + 0.55, L.post, true)
      post(postCh.s(L.capPat), [pp.x, pp.z], t, n, 0.55, MLD_PERIMETER.wallThick / 2 + 0.32, g + L.h + 0.55, g + L.h + 0.75, L.cap, true)
    } else {
      const R = RAIL[pp.style]
      post(postCh.s(R.postPat), [pp.x, pp.z], t, n, 0.3, 0.3, g - 0.2, g + R.h + 0.35, R.post, true)
    }
  }

  // 墙顶跟台阶柱：同收口柱样式，压住墙顶落差
  for (const sp of steps) {
    const s = plan.segs[sp.seg]
    const L = WALL[s.style]
    const { t, n } = segFrame(s, ctx.inward)
    const g = groundHeight(sp.c[0], sp.c[1])
    const ch = chunks[Math.min(cfg.chunks - 1, drawnChunk.get(sp.seg) ?? 0)]
    post(ch.s(L.postPat), sp.c, t, n, 0.4, MLD_PERIMETER.wallThick / 2 + 0.2, g - SINK, sp.top + L.h + 0.4, L.post, true)
    post(ch.s(L.capPat), sp.c, t, n, 0.5, MLD_PERIMETER.wallThick / 2 + 0.3, sp.top + L.h + 0.4, sp.top + L.h + 0.58, L.cap, true)
  }

  const group = new THREE.Group()
  group.name = 'mld-perimeter'
  const chunkTris: number[] = []
  chunks.forEach((ch, i) => {
    chunkTris.push(ch.tris)
    const geo = ch.build()
    if (!geo) return
    const mesh = b.addMesh(geo, b.toon.slot('toon', geo), { name: `mld-perimeter-${i}`, parent: group, cast: false, receive: true, reflect: false })
    if (mesh) mesh.castShadow = false
  })
  const sign = staffSign(b, plan.staffDoor)
  sign.visible = false
  group.add(sign)
  b.root.add(group)

  const show2 = cfg.signShowM * cfg.signShowM
  return {
    group,
    chunkTris,
    trees,
    step(px, pz) {
      const dx = px - sign.position.x
      const dz = pz - sign.position.z
      sign.visible = dx * dx + dz * dz <= show2
    },
  }
}
