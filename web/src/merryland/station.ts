/**
 * 主城「笑满天旅游专线」站台：石材站台 + 波浪顶候车亭（木质吊顶、玻璃背墙、灯箱海报与时刻表）、
 * 双面点阵电子站牌（线名 / 每日 16:00 / 实时状态与倒计时），以及按时刻表进站、停靠、开关门、驶离的大巴。
 *
 * 站台局部系见 contract.ts MLD_STOP：+x 沿广场 E 轴（大巴行进方向），+z 指向广场，落客道在 −z 一侧。
 * 约 7 次 draw call（+ 大巴 12 次），离开 950 m 整组隐藏。
 */
import * as THREE from 'three'
import { MLD_LINE, MLD_STOP, stopLocalToWorld } from './contract.ts'
import { busPoseAt, departHour, statusLine, type MldBusPose, type MldScheduleSnapshot } from './schedule.ts'
import { BUS, createBus, type BusModel } from './bus.ts'
import { Bucket, GlowSet, Kit, canvasTexture, disposeTree, glowMaterial, glowScale, neonMaterial, releaseTemplates, solidMaterial, textureBytes, washMaterial, SANS, SERIF, type DisposeCounts } from './kit.ts'
import { LedPanel, fitText, spacedText } from './led.ts'
import type { MldObstacleBox } from './types.ts'

const S = MLD_STOP

// sRGB 调色
const STONE = 0xbcb5a7
const GRANITE = 0x8b877e
const TACTILE = 0xd5a942
const JADE = 0x1f5e50
const INK = 0x1c2a27
const INK_DK = 0x111816
const WOOD = 0x9b6b45
const ROOF = 0x2b3f3a
const PAINT = 0xe2b43a
const LEAF = 0x4c7a46
const LEAF_HI = 0x6c9a55
const BLOOM = 0xf0c64a

/** 候车亭（站台局部）。 */
const SHELTER = { x0: -5.2, x1: 3.2, z0: -1.3, z1: 2.05, back: 1.85, soffit: 2.72 } as const
const POSTER = { x0: -4.75, x1: -3.15, y0: 0.55, y1: 2.28 } as const
const PYLON_YAW = -Math.PI / 4
/** 桂花树池（站台局部）：候车亭西端外侧（亭 x0 = −5.2），远离东端电子站牌（x 5.6）。sink = 池壁底（地坪以下）。 */
const PLANTER = { x: -6.2, z: 1.3, w: 1.3, d: 1.1, sink: -0.3 } as const

/** 站台静态碰撞（站台局部，y 相对站台地坪）。 */
export function stationStaticBoxes(): MldObstacleBox[] {
  const p = S.platform
  return [
    { minX: p.minX, maxX: p.maxX, minZ: p.minZ, maxZ: p.maxZ, minY: -0.6, maxY: 0.12, walkable: true, label: 'merryland-platform' },
    { minX: SHELTER.x0 + 0.3, maxX: SHELTER.x1 - 0.3, minZ: SHELTER.back - 0.08, maxZ: SHELTER.back + 0.08, minY: 0, maxY: 2.7, label: 'merryland-shelter-back' },
    { minX: -1.25, maxX: 2.45, minZ: 1.12, maxZ: 1.6, minY: 0, maxY: 0.5, label: 'merryland-bench' },
    { minX: S.pylon.x - 0.55, maxX: S.pylon.x + 0.55, minZ: S.pylon.z - 0.55, maxZ: S.pylon.z + 0.55, minY: 0, maxY: 3.2, label: 'merryland-pylon' },
    {
      minX: PLANTER.x - PLANTER.w / 2, maxX: PLANTER.x + PLANTER.w / 2,
      minZ: PLANTER.z - PLANTER.d / 2, maxZ: PLANTER.z + PLANTER.d / 2,
      minY: PLANTER.sink, maxY: 0.57, label: 'merryland-planter',
    },
  ]
}

/** 停靠中的大巴（站台局部）。 */
export function dockedBusBox(): MldObstacleBox {
  return {
    minX: S.dockX - BUS.length / 2 - 0.05, maxX: S.dockX + BUS.length / 2 + 0.05,
    minZ: S.laneZ - BUS.width / 2 - 0.05, maxZ: S.laneZ + BUS.width / 2 + 0.05,
    minY: 0, maxY: 3.4, label: 'merryland-bus',
  }
}

/** 停靠时车门外站立点（站台局部）。大巴在站台系里 rotation.y = −π/2：车身 (bx, bz) → 站台 (−bz, bx)。 */
export function dockedDoorLocal(): { x: number; z: number } {
  const d = { x: BUS.width / 2, z: (BUS.door.z0 + BUS.door.z1) / 2 }
  return { x: S.dockX - d.z, z: S.laneZ + d.x + 0.55 }
}

// ── 画布：横楣、海报、时刻表 ───────────────────────────────────────────

const ATLAS_W = 1024
const ATLAS_H = 512
const RECT = {
  fascia: [0, 0, 1024, 96],
  poster: [0, 96, 384, 512],
  table: [384, 96, 768, 512],
  plate: [768, 96, 1024, 224],
} as const

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function seal(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, glyph = '乐'): void {
  ctx.fillStyle = '#a9503c'
  ctx.fillRect(x, y, size, size)
  ctx.strokeStyle = 'rgba(244,239,226,0.88)'
  ctx.lineWidth = Math.max(1.5, size * 0.05)
  ctx.strokeRect(x + size * 0.1, y + size * 0.1, size * 0.8, size * 0.8)
  ctx.fillStyle = '#f4efe2'
  ctx.font = `700 ${Math.round(size * 0.62)}px ${SERIF}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(glyph, x + size / 2, y + size * 0.54)
}

function drawFascia(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, y, 0, y + h)
  g.addColorStop(0, '#23463e')
  g.addColorStop(1, '#173630')
  ctx.fillStyle = g
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#c49a4a'
  ctx.fillRect(x, y + h - 6, w, 3)
  ctx.fillRect(x, y + 3, w, 2)
  seal(ctx, x + 22, y + 16, h - 32)
  ctx.fillStyle = '#f4efe2'
  ctx.textBaseline = 'middle'
  const nameW = fitText(ctx, MLD_LINE.name, x + h + 10, y + h * 0.52, w * 0.46, px => `700 ${px}px ${SERIF}`, 56)
  ctx.fillStyle = '#e0b660'
  ctx.font = `600 24px ${SANS}`
  spacedText(ctx, `${MLD_LINE.en} · 桂林 ⇄ ${MLD_LINE.city}`, x + w - 26, y + h * 0.54, 3, 'right')
  void nameW
}

function drawPoster(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const r = rng(644)
  const sky = ctx.createLinearGradient(0, y, 0, y + h)
  sky.addColorStop(0, '#0c1630')
  sky.addColorStop(0.45, '#1e2f57')
  sky.addColorStop(0.66, '#6a4a6e')
  sky.addColorStop(0.74, '#d27a52')
  sky.addColorStop(0.75, '#1a2a44')
  sky.addColorStop(1, '#0d1626')
  ctx.fillStyle = sky
  ctx.fillRect(x, y, w, h)
  for (let i = 0; i < 46; i++) {
    ctx.fillStyle = `rgba(235,240,255,${0.35 + r() * 0.6})`
    const sz = r() < 0.15 ? 2 : 1
    ctx.fillRect(x + r() * w, y + r() * h * 0.5, sz, sz)
  }
  const horizon = y + h * 0.745
  // 兴安喀斯特峰丛（两层）
  for (const [col, amp, base] of [['#2a3554', 0.2, 0.0], ['#18213a', 0.13, 0.012]] as const) {
    ctx.fillStyle = col
    ctx.beginPath()
    ctx.moveTo(x, horizon + base * h)
    let px = x
    while (px < x + w) {
      const bw = 26 + r() * 46
      const ph = h * (amp * (0.45 + r() * 0.55))
      ctx.quadraticCurveTo(px + bw * 0.1, horizon - ph * 1.05, px + bw * 0.5, horizon - ph)
      ctx.quadraticCurveTo(px + bw * 0.9, horizon - ph * 1.05, px + bw, horizon + base * h)
      px += bw
    }
    ctx.lineTo(x + w, horizon + h)
    ctx.lineTo(x, horizon + h)
    ctx.closePath()
    ctx.fill()
  }
  // 摩天轮
  const cx = x + w * 0.6
  const cy = y + h * 0.42
  const R = w * 0.3
  ctx.strokeStyle = 'rgba(255,214,150,0.9)'
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.arc(cx, cy, R, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(cx, cy, R * 0.86, 0, Math.PI * 2)
  ctx.stroke()
  const hues = ['#ff5f6d', '#ffc371', '#7cf3a0', '#5ec8ff', '#c48bff']
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2
    ctx.strokeStyle = hues[i % hues.length]
    ctx.globalAlpha = 0.75
    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R)
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.fillStyle = hues[(i + 2) % hues.length]
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * R, cy + Math.sin(a) * R + 4, 4, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.strokeStyle = '#2b3650'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(cx - R * 0.45, horizon)
  ctx.lineTo(cx, cy)
  ctx.lineTo(cx + R * 0.45, horizon)
  ctx.stroke()
  // 湖面倒影
  for (let i = 0; i < 26; i++) {
    const yy = horizon + 6 + i * 4.5
    ctx.fillStyle = hues[i % hues.length]
    ctx.globalAlpha = 0.28 * (1 - i / 26)
    const ww = R * (0.6 + r() * 0.8) * (1 - i / 40)
    ctx.fillRect(cx - ww / 2 + (r() - 0.5) * 10, yy, ww, 1.6)
  }
  ctx.globalAlpha = 1
  // 标题
  ctx.fillStyle = 'rgba(12,18,30,0.55)'
  ctx.fillRect(x, y + h - 98, w, 98)
  ctx.fillStyle = '#f4efe2'
  ctx.textBaseline = 'middle'
  fitText(ctx, `${MLD_LINE.city} · 笑满天`, x + 22, y + h - 66, w - 110, px => `700 ${px}px ${SERIF}`, 40)
  ctx.fillStyle = '#e0b660'
  ctx.font = `500 19px ${SANS}`
  ctx.textAlign = 'left'
  ctx.fillText(`每日 ${departHour}:00 · 旅游专线直达`, x + 24, y + h - 28)
  seal(ctx, x + w - 76, y + h - 86, 56)
}

function drawTable(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = '#f4efe2'
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = 'rgba(42,48,44,0.55)'
  ctx.lineWidth = 2
  ctx.strokeRect(x + 10, y + 10, w - 20, h - 20)
  ctx.lineWidth = 1
  ctx.strokeRect(x + 15, y + 15, w - 30, h - 30)
  ctx.fillStyle = '#1f5e50'
  ctx.fillRect(x + 15, y + 15, w - 30, 70)
  ctx.fillStyle = '#f4efe2'
  ctx.textBaseline = 'middle'
  fitText(ctx, MLD_LINE.name, x + w / 2, y + 44, w - 70, px => `700 ${px}px ${SERIF}`, 34, 'center')
  ctx.fillStyle = '#e0b660'
  ctx.font = `600 13px ${SANS}`
  spacedText(ctx, MLD_LINE.en, x + w / 2, y + 72, 3, 'center')
  // 发车时刻
  ctx.fillStyle = '#a9503c'
  ctx.font = `700 76px ${SERIF}`
  ctx.textAlign = 'center'
  ctx.fillText(`${departHour}:00`, x + w / 2, y + 140)
  ctx.fillStyle = '#2a302c'
  ctx.font = `600 18px ${SANS}`
  ctx.fillText('每日一班 · 准点发车', x + w / 2, y + 190)
  // 线路
  const ly = y + 246
  const lx0 = x + 46
  const lx1 = x + w - 46
  ctx.strokeStyle = '#1f5e50'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(lx0, ly)
  ctx.lineTo(lx1, ly)
  ctx.stroke()
  for (const [px, fill] of [[lx0, '#1f5e50'], [lx1, '#a9503c']] as const) {
    ctx.fillStyle = '#f4efe2'
    ctx.beginPath()
    ctx.arc(px, ly, 10, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = fill
    ctx.lineWidth = 4
    ctx.stroke()
  }
  ctx.fillStyle = '#2a302c'
  ctx.font = `600 17px ${SANS}`
  ctx.textAlign = 'left'
  ctx.fillText(MLD_LINE.from, lx0 - 18, ly + 32)
  ctx.textAlign = 'right'
  ctx.fillText(MLD_LINE.to, lx1 + 18, ly + 32)
  // 须知
  ctx.textAlign = 'left'
  ctx.fillStyle = 'rgba(42,48,44,0.82)'
  ctx.font = `500 15px ${SANS}`
  const notes = ['· 发车前一刻钟检票催登', '· 关门后停止上车', '· 园区正门返程站随时回城']
  notes.forEach((t, i) => ctx.fillText(t, x + 34, y + 318 + i * 26))
  seal(ctx, x + w - 82, y + h - 82, 52)
}

function drawPlate(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = '#1f5e50'
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#c49a4a'
  ctx.fillRect(x + 6, y + h - 12, w - 12, 3)
  ctx.fillStyle = '#f4efe2'
  ctx.textBaseline = 'middle'
  fitText(ctx, MLD_LINE.short, x + w / 2, y + h * 0.44, w - 24, px => `700 ${px}px ${SERIF}`, 44, 'center')
}

function drawAtlas(ctx: CanvasRenderingContext2D): void {
  const at = (r: readonly [number, number, number, number], f: (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void) => {
    ctx.save()
    ctx.beginPath()
    ctx.rect(r[0], r[1], r[2] - r[0], r[3] - r[1])
    ctx.clip()
    f(ctx, r[0], r[1], r[2] - r[0], r[3] - r[1])
    ctx.restore()
  }
  ctx.fillStyle = '#1f5e50'
  ctx.fillRect(0, 0, ATLAS_W, ATLAS_H)
  at(RECT.fascia, drawFascia)
  at(RECT.poster, drawPoster)
  at(RECT.table, drawTable)
  at(RECT.plate, drawPlate)
}

/** 平面几何，UV 映射到图集子矩形（CanvasTexture flipY：画布顶行 = v 1）。 */
export function atlasPlane(w: number, h: number, rect: readonly [number, number, number, number], aw: number, ah: number, flipU = false): THREE.PlaneGeometry {
  const g = new THREE.PlaneGeometry(w, h)
  const uv = g.attributes.uv
  const u0 = rect[0] / aw
  const u1 = rect[2] / aw
  const v0 = 1 - rect[3] / ah
  const v1 = 1 - rect[1] / ah
  for (let i = 0; i < uv.count; i++) {
    const u = flipU ? 1 - uv.getX(i) : uv.getX(i)
    uv.setXY(i, u0 + u * (u1 - u0), v0 + uv.getY(i) * (v1 - v0))
  }
  uv.needsUpdate = true
  return g
}

// ── 站台 ────────────────────────────────────────────────────────────────

export interface StationView {
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  night: number
  dt: number
}

export interface StationHandle {
  readonly group: THREE.Group
  readonly bus: BusModel
  /** 站台地坪世界高程。 */
  readonly grade: number
  /** 大巴是否停稳在站（碰撞用）。 */
  readonly docked: boolean
  update(snap: MldScheduleSnapshot, view: StationView): void
  /** 换场仪式（上车驶离 / 返程进站）：强制大巴姿态，盖过时刻表；null 交回时刻表。 */
  override(pose: MldBusPose | null): void
  /** 车道某点（站台局部 x）相对站台地坪的高度（运镜贴地用）。 */
  laneY(lx: number): number
  readonly textureBytes: number
  dispose(): DisposeCounts
}

export interface StationHost {
  groundAt(x: number, z: number, refY?: number): number | undefined
}

export function createStation(host: StationHost): StationHandle {
  const root = new THREE.Group()
  root.name = 'merryland-station'
  root.rotation.y = S.yaw

  const solidB = new Bucket()
  const glassB = new Bucket()
  const neonB = new Bucket()
  const signB = new Bucket({ uv: true })
  const ledB = new Bucket({ uv: true })
  const washB = new Bucket({ uv: true })
  const glows = new GlowSet()
  const k = new Kit(solidB)
  const gk = k.on(glassB)
  const nk = k.on(neonB)
  const sk = new Kit(signB)
  const lk = new Kit(ledB)
  const wk = new Kit(washB)

  // ── 站台地坪 ─────────────────────────────────────────────────────────
  const p = S.platform
  const slab = (kit: Kit, c: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    kit.box(c, x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
  slab(k, STONE, p.minX, p.maxX, -0.6, 0.12, p.minZ + 0.22, p.maxZ)
  slab(k, GRANITE, p.minX, p.maxX, -0.6, 0.13, p.minZ, p.minZ + 0.22)
  slab(k, TACTILE, p.minX + 0.3, p.maxX - 0.3, 0.12, 0.128, p.minZ + 0.4, p.minZ + 0.7)
  slab(k, JADE, p.minX, p.maxX, 0.12, 0.126, p.maxZ - 0.22, p.maxZ - 0.12)
  for (let x = p.minX + 1.1; x < p.maxX - 0.5; x += 1.1) slab(k, 0xa9a294, x - 0.01, x + 0.01, 0.12, 0.124, p.minZ + 0.75, p.maxZ - 0.25)
  // 专线港湾黄线（落客道）
  const bayX0 = S.dockX - BUS.length / 2 - 3.5
  const bayX1 = S.dockX + BUS.length / 2 + 1.5
  const outerZ = S.laneZ - BUS.width / 2 - 0.35
  slab(k, PAINT, bayX0, bayX1, 0.012, 0.024, outerZ - 0.08, outerZ + 0.08)
  for (const x of [bayX0, bayX1]) slab(k, PAINT, x - 0.08, x + 0.08, 0.012, 0.024, outerZ, p.minZ - 0.05)
  for (let x = bayX0 + 0.6; x < bayX1 - 0.6; x += 1.6) slab(k, PAINT, x, x + 0.8, 0.012, 0.024, S.laneZ + BUS.width / 2 + 0.1, S.laneZ + BUS.width / 2 + 0.2)
  // 端头护柱
  for (const x of [p.minX + 0.3, p.maxX - 0.3]) {
    k.cyl(INK, 0.11, 0.1, 0.9, 10, x, 0.12, p.minZ + 0.32)
    k.cyl(TACTILE, 0.112, 0.112, 0.08, 10, x, 0.86, p.minZ + 0.32)
  }

  // ── 候车亭 ───────────────────────────────────────────────────────────
  const sh = SHELTER
  const roofW = sh.x1 - sh.x0
  const roofD = sh.z1 - sh.z0
  /** 波浪顶起伏：沿 x 一个半波，前沿（落客道一侧）上扬 0.22 m。 */
  const wave = (x: number, z: number) => 0.1 * Math.sin(((x - sh.x0) / roofW) * Math.PI * 3) + ((sh.z1 - z) / roofD) * 0.22
  /** 吊顶底面高度。 */
  const underside = (x: number, z: number) => sh.soffit + 0.02 + wave(x, z)
  for (const x of [-4.9, -0.9, 2.9]) {
    const zp = sh.back - 0.12
    const topY = underside(x, zp) + 0.02
    k.box(INK, 0.12, topY - 0.12, 0.12, x, 0.12 + (topY - 0.12) / 2, zp)
    // 悬挑斜撑
    const zf = sh.z0 + 0.5
    k.beam(INK, new THREE.Vector3(x, topY - 0.6, zp), new THREE.Vector3(x, underside(x, zf) + 0.01, zf), 0.08)
  }
  // 波浪顶：上表面深墨绿、底面木质吊顶
  const roofTop = new THREE.PlaneGeometry(roofW, roofD, 28, 2)
  roofTop.rotateX(-Math.PI / 2)
  const rp = roofTop.attributes.position
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i) + (sh.x0 + sh.x1) / 2
    const z = rp.getZ(i) + (sh.z0 + sh.z1) / 2
    rp.setXYZ(i, x, sh.soffit + 0.14 + wave(x, z), z)
  }
  roofTop.computeVertexNormals()
  const roofBottom = roofTop.clone()
  const rb = roofBottom.attributes.position
  for (let i = 0; i < rb.count; i++) rb.setY(i, rb.getY(i) - 0.12)
  // 翻面：交换索引绕序，法线朝下
  const idx = roofBottom.index
  if (idx) {
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i + 1)
      idx.setX(i + 1, idx.getX(i + 2))
      idx.setX(i + 2, a)
    }
  }
  roofBottom.computeVertexNormals()
  k.geo(ROOF, roofTop)
  k.geo(WOOD, roofBottom)
  // 檐口封边（前后两条）
  for (const z of [sh.z0, sh.z1]) {
    for (let i = 0; i < 28; i++) {
      const xa = sh.x0 + (i / 28) * roofW
      const xb = sh.x0 + ((i + 1) / 28) * roofW
      const ya = sh.soffit + 0.08 + wave(xa, z)
      const yb = sh.soffit + 0.08 + wave(xb, z)
      k.beam(INK_DK, new THREE.Vector3(xa, ya, z), new THREE.Vector3(xb, yb, z), 0.2, 0.05)
    }
  }
  // 横楣灯箱：前（朝落客道）与后（朝广场）
  // 前楣挂在檐下最低点之下（波浪顶在它上方起伏）；后楣避开灯箱，只占玻璃段上方。
  const fasciaGeoF = atlasPlane(6.4, 0.6, RECT.fascia, ATLAS_W, ATLAS_H)
  const fasciaGeoB = atlasPlane(4.5, 0.42, RECT.fascia, ATLAS_W, ATLAS_H)
  const fyF = sh.soffit + 0.02 + 0.22 - 0.1 - 0.36
  const fyB = sh.soffit + 0.02 - 0.1 - 0.27
  k.box(INK_DK, 6.6, 0.68, 0.16, -1, fyF, sh.z0 + 0.14)
  sk.geo(0xffffff, fasciaGeoF, -1, fyF, sh.z0 + 0.045, Math.PI)
  k.box(INK_DK, 4.66, 0.5, 0.16, 0.35, fyB, sh.z1 - 0.14)
  sk.geo(0xffffff, fasciaGeoB, 0.35, fyB, sh.z1 - 0.045)
  // 玻璃背墙 + 竖框
  const glassX0 = POSTER.x1 + 0.05
  gk.plane(0x9fb9b4, sh.x1 - 0.3 - glassX0, 2.3, (glassX0 + sh.x1 - 0.3) / 2, 1.42, sh.back)
  gk.plane(0x9fb9b4, sh.x1 - 0.3 - glassX0, 2.3, (glassX0 + sh.x1 - 0.3) / 2, 1.42, sh.back, Math.PI)
  for (const x of [glassX0, 0.4, sh.x1 - 0.3]) k.box(INK, 0.06, 2.4, 0.08, x, 1.37, sh.back)
  k.box(INK, sh.x1 - 0.3 - (sh.x0 + 0.3), 0.06, 0.08, (sh.x0 + sh.x1) / 2, 2.6, sh.back)
  k.box(INK, sh.x1 - 0.3 - (sh.x0 + 0.3), 0.08, 0.1, (sh.x0 + sh.x1) / 2, 0.2, sh.back)
  // 灯箱：外侧海报（朝广场）、内侧时刻表（朝候车区）
  const pw = POSTER.x1 - POSTER.x0
  const ph = POSTER.y1 - POSTER.y0
  const pcx = (POSTER.x0 + POSTER.x1) / 2
  const pcy = (POSTER.y0 + POSTER.y1) / 2
  k.box(INK_DK, pw + 0.14, ph + 0.14, 0.16, pcx, pcy, sh.back)
  k.block(INK, 0.1, POSTER.y0 - 0.12, 0.1, pcx - pw / 2 + 0.1, 0.12, sh.back)
  k.block(INK, 0.1, POSTER.y0 - 0.12, 0.1, pcx + pw / 2 - 0.1, 0.12, sh.back)
  sk.geo(0xffffff, atlasPlane(pw, ph, RECT.poster, ATLAS_W, ATLAS_H), pcx, pcy, sh.back + 0.095)
  sk.geo(0xffffff, atlasPlane(pw, ph, RECT.table, ATLAS_W, ATLAS_H), pcx, pcy, sh.back - 0.095, Math.PI)
  // 座椅：木条 + 墨色支架
  for (const x of [-1.05, 2.25]) {
    k.box(INK, 0.08, 0.42, 0.42, x, 0.33, 1.36)
  }
  for (let i = 0; i < 4; i++) k.box(WOOD, 3.6, 0.04, 0.09, 0.6, 0.56, 1.2 + i * 0.105)
  for (let i = 0; i < 3; i++) k.box(WOOD, 3.6, 0.09, 0.035, 0.6, 0.7 + i * 0.12, 1.6, 0, -0.12)
  // 吊顶线型灯
  for (const z of [-0.55, 0.95]) {
    slab(nk, 0xfff0d6, sh.x0 + 0.5, sh.x1 - 0.5, sh.soffit - 0.03, sh.soffit, z - 0.035, z + 0.035)
    for (let x = sh.x0 + 1; x < sh.x1 - 0.5; x += 1.8) glows.add(x, sh.soffit - 0.05, z, 0xffe7c0, 0.45)
  }
  wk.plane(0xffe2b4, roofW + 1.6, roofD + 1.2, (sh.x0 + sh.x1) / 2, 0.135, (sh.z0 + sh.z1) / 2 - 0.2, 0, -Math.PI / 2)

  // ── 电子站牌立柱（双面点阵屏） ─────────────────────────────────────────
  const pyl = new Kit(solidB, new THREE.Matrix4().makeTranslation(S.pylon.x, 0, S.pylon.z).multiply(new THREE.Matrix4().makeRotationY(PYLON_YAW)))
  pyl.block(INK_DK, 0.7, 0.14, 0.5, 0, 0.12)
  pyl.block(INK, 0.16, 1.4, 0.16, -0.62, 0.26)
  pyl.block(INK, 0.16, 1.4, 0.16, 0.62, 0.26)
  pyl.box(INK_DK, 1.78, 1.0, 0.16, 0, 2.15, 0)
  pyl.box(JADE, 1.9, 0.16, 0.24, 0, 2.73, 0)
  const pylN = pyl.on(neonB)
  pylN.box(0xd9a54b, 1.9, 0.03, 0.25, 0, 2.66, 0)
  pylN.box(0xc4472f, 0.3, 0.3, 0.3, 0, 2.98, 0)
  glows.addWorld(pyl.m, 0, 2.98, 0, 0xff8a5c, 0.9)
  const plateGeo = atlasPlane(1.2, 0.6, RECT.plate, ATLAS_W, ATLAS_H)
  const plateGeo2 = atlasPlane(1.2, 0.6, RECT.plate, ATLAS_W, ATLAS_H)
  const pylS = new Kit(signB, pyl.m)
  pylS.geo(0xffffff, plateGeo, 0, 1.0, 0.09)
  pylS.geo(0xffffff, plateGeo2, 0, 1.0, -0.09, Math.PI)
  pyl.box(INK_DK, 1.3, 0.7, 0.14, 0, 1.0, 0)
  const ledGeo = new THREE.PlaneGeometry(1.6, 0.8)
  const pylL = new Kit(ledB, pyl.m)
  pylL.geo(0xffffff, ledGeo, 0, 2.15, 0.095, 0, 0, 0, 1, false)
  pylL.geo(0xffffff, ledGeo, 0, 2.15, -0.095, Math.PI, 0, 0, 1, false)
  const pylW = new Kit(washB, pyl.m)
  pylW.plane(0xffa54a, 2.6, 2.6, 0, 0.14, 0, 0, -Math.PI / 2)

  // ── 桂花树池：候车亭最左（西端），站牌 / 候车亭正面不被自家树挡 ──────────
  // 树池骑在站台西沿上（半个出站台），池壁下沉到地坪以下，出站台那半截不悬空。
  const tx = PLANTER.x
  const tz = PLANTER.z
  k.block(GRANITE, PLANTER.w, 0.57 - PLANTER.sink, PLANTER.d, tx, PLANTER.sink, tz)
  k.block(0x5a4634, PLANTER.w - 0.14, 0.02, PLANTER.d - 0.14, tx, 0.57, tz)
  k.cyl(0x5b4433, 0.09, 0.07, 1.5, 7, tx, 0.57, tz)
  const leaves = rng(4191)
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2
    const rr = i === 0 ? 0 : 0.38 + leaves() * 0.18
    k.ball(i % 3 === 0 ? LEAF_HI : LEAF, 0.42 + leaves() * 0.16, tx + Math.cos(a) * rr, 2.05 + leaves() * 0.45, tz + Math.sin(a) * rr, 9, 6, 0.85)
  }
  for (let i = 0; i < 26; i++) {
    const a = leaves() * Math.PI * 2
    const rr = 0.3 + leaves() * 0.45
    k.ball(BLOOM, 0.035, tx + Math.cos(a) * rr, 1.85 + leaves() * 0.75, tz + Math.sin(a) * rr, 4, 3)
  }

  // ── 网格 ─────────────────────────────────────────────────────────────
  const atlas = canvasTexture(ATLAS_W, ATLAS_H, ctx => drawAtlas(ctx))
  const solidMat = solidMaterial({ roughness: 0.8 })
  const glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.26, roughness: 0.06, metalness: 0.1, depthWrite: false })
  const neonMat = neonMaterial({ day: 0.95, gain: 2.3 })
  const signMat = new THREE.MeshStandardMaterial({ map: atlas, emissiveMap: atlas, emissive: 0xffffff, emissiveIntensity: 0.18, roughness: 0.55 })
  const led = new LedPanel(512, 256, 4)
  const ledMat = new THREE.MeshBasicMaterial({ map: led.texture })
  const glowMat = glowMaterial()
  const washMat = washMaterial(0, { gain: 0.55 })
  const addMesh = (geo: THREE.BufferGeometry | null, mat: THREE.Material, order = 0, shadow = false) => {
    if (!geo) return
    const mesh = new THREE.Mesh(geo, mat)
    mesh.renderOrder = order
    mesh.castShadow = shadow
    mesh.receiveShadow = shadow
    root.add(mesh)
  }
  addMesh(solidB.build(), solidMat, 0, true)
  addMesh(neonB.build(), neonMat)
  addMesh(signB.build(), signMat)
  addMesh(ledB.build(), ledMat)
  ledGeo.dispose()
  addMesh(washB.build(), washMat, 2)
  addMesh(glassB.build(), glassMat, 3)
  const glowPts = glows.build(glowMat)
  if (glowPts) root.add(glowPts)

  // ── 大巴 ─────────────────────────────────────────────────────────────
  const bus = createBus()
  const busHolder = new THREE.Group()
  busHolder.name = 'merryland-bus-holder'
  busHolder.add(bus.group)
  bus.group.rotation.order = 'YXZ'
  root.add(busHolder)
  releaseTemplates()

  // ── 地面采样 ─────────────────────────────────────────────────────────
  let grade: number = S.fallbackGrade
  let gradeResolved = false
  let gradeRetryAt = 0
  const groundCache = new Map<number, number>()
  const sampleGrade = () => {
    const g = host.groundAt(S.world.x, S.world.z, S.fallbackGrade + 3)
    if (g !== undefined && Number.isFinite(g)) {
      grade = g
      gradeResolved = true
      groundCache.clear()
    }
    root.position.set(S.world.x, grade, S.world.z)
  }
  sampleGrade()
  /** 车道上某点（站台局部 x）相对地坪的高度，按 1 m 缓存。 */
  const laneHeight = (lx: number): number => {
    const key = Math.round(lx)
    const hit = groundCache.get(key)
    if (hit !== undefined) return hit
    const w = stopLocalToWorld(key, S.laneZ)
    const g = host.groundAt(w.x, w.z, grade + 3)
    if (g === undefined || !Number.isFinite(g)) return 0
    const rel = Math.max(-1.5, Math.min(1.5, g - grade))
    groundCache.set(key, rel)
    return rel
  }

  let wheelAngle = 0
  let ledClock = 0
  let docked = false
  let forced: MldBusPose | null = null
  let lastStatusKey = ''

  const drawLed = (snap: MldScheduleSnapshot) => {
    const st = statusLine(snap)
    const key = `${st.title}|${st.countdown}`
    if (key === lastStatusKey) return
    lastStatusKey = key
    const urgent = snap.phase === 'lastCall' || snap.phase === 'closing'
    led.draw(key, (ctx, w, h) => {
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#ffb347'
      fitText(ctx, `${MLD_LINE.name} · ${MLD_LINE.city}`, w / 2, 38, w - 24, px => `700 ${px}px ${SANS}`, 42, 'center')
      ctx.fillStyle = '#9be8b4'
      fitText(ctx, `每日 ${departHour}:00 发车  ${MLD_LINE.from} → ${MLD_LINE.city}笑满天`, w / 2, 98, w - 20, px => `600 ${px}px ${SANS}`, 26, 'center')
      ctx.fillStyle = '#ffb347'
      ctx.fillRect(14, 128, w - 28, 3)
      ctx.fillStyle = urgent ? '#ff5a3c' : '#ffcf6a'
      fitText(ctx, st.title, 18, 190, w * 0.44, px => `700 ${px}px ${SANS}`, 56, 'left')
      ctx.fillStyle = urgent ? '#ff5a3c' : '#ffb347'
      fitText(ctx, st.countdown, w - 18, 190, w * 0.5, px => `700 ${px}px ui-monospace, Menlo, Consolas, monospace`, 84, 'right')
    })
  }

  const signBytes = textureBytes(atlas)

  return {
    group: root,
    bus,
    get grade() {
      return grade
    },
    get docked() {
      return docked
    },
    update(snap, view) {
      const now = performance.now()
      if (!gradeResolved && now >= gradeRetryAt) {
        gradeRetryAt = now + 1000
        sampleGrade()
      }
      const cam = view.camera.position
      const dist = Math.hypot(cam.x - S.world.x, cam.z - S.world.z)
      const visible = dist < S.visibleRadius
      root.visible = visible || forced !== null
      if (!root.visible) return
      const night = Math.min(1, Math.max(0, view.night))
      neonMat.uniforms.uLit.value = night
      glowMat.uniforms.uLit.value = night
      washMat.uniforms.uLit.value = night
      signMat.emissiveIntensity = 0.16 + night * 0.95
      ledMat.color.setScalar(1 + night * 0.6)
      const gs = glowScale(view.renderer, view.camera)
      glowMat.uniforms.uScale.value = gs
      bus.setGlowScale(gs)

      // 大巴
      const pose = forced ?? busPoseAt(snap, S.approach, S.leave, S.fadeSpan)
      docked = pose.visible && Math.abs(pose.s) < 0.05
      busHolder.visible = pose.visible
      if (pose.visible) {
        const cx = S.dockX + pose.s
        const yf = laneHeight(cx + 3.75)
        const yr = laneHeight(cx - 3.4)
        bus.group.position.set(cx, (yf + yr) / 2, S.laneZ)
        bus.group.rotation.set(Math.atan2(yf - yr, 7.15), -Math.PI / 2, 0, 'YXZ')
        wheelAngle += (pose.speed * Math.min(0.1, view.dt)) / BUS.wheelR
        bus.setWheelSpin(wheelAngle)
        bus.setDoor(pose.door)
        bus.setLights(night, pose.braking)
        bus.setFade(pose.alpha)
      }

      // 点阵屏：近处 2 Hz 刷新
      ledClock -= view.dt
      if (dist < 250 && ledClock <= 0) {
        ledClock = 0.5
        drawLed(snap)
      }
    },
    override(pose) {
      forced = pose
    },
    laneY: laneHeight,
    get textureBytes() {
      return signBytes + led.bytes + bus.textureBytes
    },
    dispose() {
      const busCounts = bus.dispose()
      const counts = disposeTree(root, [atlas])
      led.dispose()
      return {
        geometries: counts.geometries + busCounts.geometries,
        materials: counts.materials + busCounts.materials,
        textures: counts.textures + busCounts.textures,
      }
    },
  }
}
