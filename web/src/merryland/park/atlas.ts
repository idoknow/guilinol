/**
 * 园区招牌图集（2048×1024，一张贴图一个材质）。招牌字只从各区片区卡 `spec.signs` 取（atlas/signs.ts 绑定、
 * atlas/land-signs.ts 汇总），本文件不写任何招牌文字，只管版式与配色；唯一自带文字的是返程站牌（游戏换乘指引，
 * 不是园区原型招牌）。透明底（alphaTest）用于云牌、徽标、圆盾等异形牌。
 * V2-C 珐琅灯牌：拱顶铁皮 + 片区色内线 + 灯泡边，片区色跟片区走（atlas/signs.ts 绑定的片区卡前缀）。
 * 白天受光；入夜真灯箱：自发光换成同版式的灯光图（createParkGlow：黑底，只画灯泡 / 内线灯管，牌面不亮），不加真灯。
 */
import * as THREE from 'three'
import { MLD_LINE } from '../contract.ts'
import { strokeMldIcon } from '../brand/icons.ts'
import { canvasTexture, SANS } from '../kit.ts'
import { fitText, spacedText } from '../led.ts'
import { atlasPlane } from '../station.ts'
import { PARK_SIGNS } from './atlas/land-signs.ts'
import { ATLAS_SIGN_BIND, resolveAtlasSigns, type AtlasSignCell, type AtlasSignLines } from './atlas/signs.ts'

export const PARK_ATLAS_W = 2048
export const PARK_ATLAS_H = 1024

type Rect = readonly [number, number, number, number]

/** 小牌格（256×64，6 列 × 4 行，y 768..1024）。 */
const S = (n: number): Rect => {
  const c = n % 6
  const r = Math.floor(n / 6)
  return [c * 256, 768 + r * 64, c * 256 + 256, 768 + r * 64 + 64]
}
/** 右下竖列小牌格（256×64，x 1664..1920，y 640..1024）。 */
const V = (n: number): Rect => [1664, 640 + n * 64, 1920, 704 + n * 64]

export const ATLAS_RECT = {
  // 正门 A 票口
  gate: [0, 0, 1024, 256],
  returnSign: [1024, 0, 1536, 256],
  /** 5A 证书牌面（512×160 格，3D 贴 1.30 × 0.90 m 嵌深蓝云牌正中：桂叶金徽 + 暗红 AAAAA + 国家级旅游景区 + 英文）。 */
  aaaaa: [1536, 0, 2048, 160],
  /** 蓝河马粉色盾形围兜上的深藏青 P（透明底）。 */
  pBadge: [1536, 160, 1632, 256],
  china: [0, 256, 512, 384],
  fiveA: [512, 256, 1024, 384],
  /** 吉祥物刻字景石嵌匾（4:1，深赭红底 + 粉边 + 白字刻痕）。 */
  rockPlaque: [1536, 256, 2048, 384],
  /** 高空飞翔底座彩绘环带（蓝天白云绿丘，左右无缝）。 */
  skyBand: [1024, 256, 1536, 384],
  bank1849: [0, 384, 512, 512],
  hongtianlei: [512, 384, 1024, 512],
  journey: [1024, 384, 1536, 512],
  pixels: [1536, 384, 2048, 512],
  waterWorld: [0, 512, 512, 640],
  factory: [512, 512, 1024, 640],
  pirateShip: [1024, 512, 1536, 640],
  marco: [1536, 512, 2048, 640],
  fuman: [0, 640, 512, 768],
  windRain: [512, 640, 1024, 768],
  flag: [1024, 640, 1280, 768],
  noClimb: [1280, 640, 1536, 768],
  shenma: [1536, 640, 1664, 1024],
  carousel: S(0),
  swing: S(1),
  spin: S(2),
  shop: S(3),
  folk: S(4),
  magicCastle: S(5),
  flying: S(6),
  dreamCastle: S(7),
  scream: S(8),
  theatre: S(9),
  storm: S(10),
  harbor: S(11),
  bungee: S(12),
  surf: S(13),
  coaster: S(14),
  laser: S(15),
  venice: S(16),
  panda: S(17),
  kart: S(18),
  yuelao: S(19),
  cruise: S(20),
  tickets: S(21),
  nineArch: S(22),
  rainbow: S(23),
  canyonBridge: V(0),
  jolly: [1664, 704, 1920, 960],
  /** IDOK-644 排队入口牌坊：原牌带英文副标的项目另出「只写项目名」版（文字 = AttractionSpec.name）。 */
  qJourney: [1632, 160, 1888, 224],
  qWater: V(5),
} as const satisfies Record<string, Rect>

export type AtlasKey = keyof typeof ATLAS_RECT

/** 图集子矩形平面（宽 w，高按子图比例；或显式 h）。法线朝 +z。 */
export function atlasGeo(key: AtlasKey, w: number, h?: number): THREE.PlaneGeometry {
  const r = ATLAS_RECT[key]
  const hh = h ?? (w * (r[3] - r[1])) / (r[2] - r[0])
  return atlasPlane(w, hh, r, PARK_ATLAS_W, PARK_ATLAS_H)
}

/** 把几何自带的 0..1 uv（Circle / Plane 等）映射进图集子矩形。 */
export function atlasRemap<G extends THREE.BufferGeometry>(g: G, key: AtlasKey): G {
  const r = ATLAS_RECT[key]
  const uv = g.attributes.uv
  if (!uv) return g
  const u0 = r[0] / PARK_ATLAS_W
  const u1 = r[2] / PARK_ATLAS_W
  const v0 = 1 - r[3] / PARK_ATLAS_H
  const v1 = 1 - r[1] / PARK_ATLAS_H
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0))
  uv.needsUpdate = true
  return g
}

/** V2-C 珐琅灯牌招牌字：黑体粗（不用楷体 / 宋体）。 */
const DISP = '"Hiragino Sans GB","PingFang SC","Heiti SC",' + SANS
/** 招牌主字：拉丁字母 / 数字走老式粗衬线（Rockwell），汉字落到 DISP。 */
const SLAB = '"Rockwell","American Typewriter",' + DISP
/** 英文副字：人文无衬线，大写宽字距。 */
const CAPS = '"Gill Sans","Avenir Next","Segoe UI",' + SANS
/** 繁体立体字优先繁体字形字体。 */
const HEI_TC = '"PingFang TC","Noto Sans CJK TC","Microsoft JhengHei",' + SANS

/** V2-C 令牌（与 merryland-ui.css 的 --mld-* 同值）。glass = 灯泡未亮的玻璃色。 */
const B = {
  navy: '#1c2b55',
  cream: '#f7edd5',
  brass: '#cfa14a',
  bulb: '#ffe6a0',
  glass: '#cdbb8e',
  drop: '#0a1026',
} as const

type Zone = 'gate' | 'china' | 'west' | 'dream' | 'pirate' | 'pacific' | 'europe' | 'mantuoluo'
interface ZoneInk {
  /** 片区色（内线 / 片区底）。 */
  readonly c: string
  /** 压深一档的字色（瓷白底上读得清）。 */
  readonly ink: string
  /** 浅色片区底（芥黄）配夜蓝字。 */
  readonly light?: boolean
}
const ZONE: Record<Zone, ZoneInk> = {
  gate: { c: '#e8aa36', ink: B.navy, light: true },
  china: { c: '#cf3a2b', ink: '#b5301f' },
  west: { c: '#8e5a2c', ink: '#774a22' },
  dream: { c: '#d2557f', ink: '#b53f68' },
  pirate: { c: '#2c6e8a', ink: '#235a72' },
  pacific: { c: '#e0763a', ink: '#c25a22' },
  europe: { c: '#3d5fb8', ink: '#3453a3' },
  mantuoluo: { c: '#3e8a4f', ink: '#327342' },
}
/** 招牌归属片区 = 绑定的片区卡 key 前缀（片区色跟片区走）。 */
const zoneOf = (key: AtlasSignCell): ZoneInk => ZONE[ATLAS_SIGN_BIND[key].sign.split('.')[0] as Zone]

/** 牌面三款：plate 瓷白珐琅（片区色字 + 内线，灯泡未亮）；zone 片区色珐琅（瓷白字）；navy 夜蓝灯箱（瓷白字 + 片区色内线）。 */
type Face = 'plate' | 'zone' | 'navy'

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.lineTo(x + w - rr, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr)
  ctx.lineTo(x + w, y + h - rr)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h)
  ctx.lineTo(x + rr, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr)
  ctx.lineTo(x, y + rr)
  ctx.quadraticCurveTo(x, y, x + rr, y)
  ctx.closePath()
}

/** 拱顶珐琅牌外形：上沿半椭圆拱（拱高 rise），下角圆角 rb。 */
function archPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rise: number, rb: number): void {
  ctx.beginPath()
  ctx.moveTo(x, y + rise)
  ctx.ellipse(x + w / 2, y + rise, w / 2, rise, 0, Math.PI, Math.PI * 2)
  ctx.lineTo(x + w, y + h - rb)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rb, y + h)
  ctx.lineTo(x + rb, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rb)
  ctx.closePath()
}

type Pt = readonly [number, number]

/** 拱顶外形折线（灯泡沿它排）。 */
function archPts(x: number, y: number, w: number, h: number, rise: number, rb: number): Pt[] {
  const pts: Pt[] = []
  for (let i = 0; i <= 48; i++) {
    const t = Math.PI * (1 + i / 48)
    pts.push([x + w / 2 + (w / 2) * Math.cos(t), y + rise + rise * Math.sin(t)])
  }
  for (const [cx, a0] of [[x + w - rb, 0], [x + rb, Math.PI / 2]] as const) {
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (i / 6) * (Math.PI / 2)
      pts.push([cx + rb * Math.cos(a), y + h - rb + rb * Math.sin(a)])
    }
  }
  pts.push(pts[0])
  return pts
}

/** 圆角矩形折线（顺时针，自上沿左端起）。 */
function rectPts(x: number, y: number, w: number, h: number, rr: number): Pt[] {
  const pts: Pt[] = []
  const corners = [[x + w - rr, y + rr, -Math.PI / 2], [x + w - rr, y + h - rr, 0], [x + rr, y + h - rr, Math.PI / 2], [x + rr, y + rr, Math.PI]] as const
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (i / 6) * (Math.PI / 2)
      pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)])
    }
  }
  pts.push(pts[0])
  return pts
}

/** 沿闭合折线等距取灯泡位（间距按周长取整，首尾不挤）。 */
function bulbSpots(pts: readonly Pt[], gap: number): Pt[] {
  let total = 0
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  const step = total / Math.max(8, Math.round(total / gap))
  const out: Pt[] = []
  let d = 0
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]
    const [bx, by] = pts[i]
    const seg = Math.hypot(bx - ax, by - ay)
    while (d < seg - 1e-6) {
      const u = d / seg
      out.push([ax + (bx - ax) * u, ay + (by - ay) * u])
      d += step
    }
    d -= seg
  }
  return out
}

/**
 * 灯泡边。白天：color 实心灯泡，够大时点一粒高光。
 * lit（灯光图）：一律亮暖光，灯泡放大一圈 + 光晕溢到牌面，缩半分辨率后仍成串。
 */
function bulbs(ctx: CanvasRenderingContext2D, pts: readonly Pt[], gap: number, r: number, color: string, lit = false): void {
  const hi = bulbSpots(pts, gap)
  if (lit) {
    for (const [px, py] of hi) {
      const halo = ctx.createRadialGradient(px, py, 0, px, py, r * 2.8)
      halo.addColorStop(0, 'rgba(255,214,140,0.5)')
      halo.addColorStop(1, 'rgba(255,214,140,0)')
      ctx.fillStyle = halo
      ctx.fillRect(px - r * 2.8, py - r * 2.8, r * 5.6, r * 5.6)
      ctx.fillStyle = B.bulb
      ctx.beginPath()
      ctx.arc(px, py, r * 1.3, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fffbf0'
      ctx.beginPath()
      ctx.arc(px, py, r * 0.6, 0, Math.PI * 2)
      ctx.fill()
    }
    return
  }
  ctx.fillStyle = color
  for (const [px, py] of hi) {
    ctx.beginPath()
    ctx.arc(px, py, r, 0, Math.PI * 2)
    ctx.fill()
  }
  if (r < 2.2) return
  ctx.fillStyle = 'rgba(255,252,240,0.85)'
  for (const [px, py] of hi) {
    ctx.beginPath()
    ctx.arc(px - r * 0.3, py - r * 0.3, r * 0.36, 0, Math.PI * 2)
    ctx.fill()
  }
}

/** 灯光图里的内线灯管：暖白细管 + 一圈柔光（path 只建路径，不描）。 */
function tube(ctx: CanvasRenderingContext2D, lw: number, path: () => void): void {
  ctx.save()
  ctx.strokeStyle = 'rgba(255,226,176,0.62)'
  ctx.lineWidth = lw * 1.3
  ctx.lineJoin = 'round'
  ctx.shadowColor = 'rgba(255,196,120,0.7)'
  ctx.shadowBlur = 3
  path()
  ctx.stroke()
  ctx.restore()
}

/** 招牌字：放得下就按 track（em）加字距，放不下退回 fitText 缩字。 */
function bText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, font: (px: number) => string, px: number, color: string, track: number): void {
  ctx.fillStyle = color
  ctx.textBaseline = 'middle'
  ctx.font = font(px)
  const n = [...text].length
  const sp = px * track
  if (ctx.measureText(text).width + sp * (n - 1) <= maxW) spacedText(ctx, text, cx, cy, sp, 'center')
  else fitText(ctx, text, cx, cy, maxW, font, px, 'center')
}

/** 文字（可带立体侧面）。 */
function solidText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, font: (px: number) => string, px: number, fg: string, shade?: string): void {
  ctx.textBaseline = 'middle'
  if (shade) {
    ctx.fillStyle = shade
    const d = Math.max(1.5, px * 0.05)
    for (let i = 1; i <= 3; i++) fitText(ctx, text, x + (d * i) / 3, y + (d * i) / 3, maxW, font, px, 'center')
  }
  ctx.fillStyle = fg
  fitText(ctx, text, x, y, maxW, font, px, 'center')
}

/**
 * 珐琅灯牌横牌：拱顶铁皮 + 夜底下沿厚度 + 内线 + 灯泡边 + 主字（+ 英文副字）。
 * lines = 招牌原文行（第 1 行主字，第 2 行副字）；face 定三款牌面，z 定片区色。
 */
function sign(ctx: CanvasRenderingContext2D, r: Rect, lines: readonly string[], face: Face, z: ZoneInk, lit = false): void {
  const [cn, en] = lines
  const [x0, y0, x1, y1] = r
  const W = x1 - x0
  const H = y1 - y0
  const m = Math.max(2, H * 0.035)
  const dy = Math.max(2, H * 0.045)
  const x = x0 + m
  const y = y0 + m
  const w = W - m * 2
  const h = H - m * 2 - dy
  const rise = h * 0.24
  const rb = h * 0.12
  const bg = face === 'plate' ? B.cream : face === 'zone' ? z.c : B.navy
  const line = face === 'plate' ? z.c : face === 'zone' ? (z.light ? B.navy : B.cream) : z.c
  const ink = face === 'plate' ? z.ink : face === 'zone' && z.light ? B.navy : B.cream
  const lamp = face === 'plate' ? B.glass : face === 'zone' && z.light ? B.cream : B.bulb
  const li = h * 0.065
  const bi = h * 0.15
  if (lit) {
    tube(ctx, Math.max(1.5, h * 0.03), () => archPath(ctx, x + li, y + li, w - li * 2, h - li * 2, rise * 0.86, rb * 0.6))
    bulbs(ctx, archPts(x + bi, y + bi, w - bi * 2, h - bi * 2, rise * 0.72, rb * 0.4), h * 0.1, Math.max(1, h * 0.028), lamp, true)
    return
  }
  ctx.fillStyle = B.drop
  archPath(ctx, x, y + dy, w, h, rise, rb)
  ctx.fill()
  ctx.fillStyle = bg
  archPath(ctx, x, y, w, h, rise, rb)
  ctx.fill()
  ctx.strokeStyle = line
  ctx.lineWidth = Math.max(1.5, h * 0.03)
  archPath(ctx, x + li, y + li, w - li * 2, h - li * 2, rise * 0.86, rb * 0.6)
  ctx.stroke()
  bulbs(ctx, archPts(x + bi, y + bi, w - bi * 2, h - bi * 2, rise * 0.72, rb * 0.4), h * 0.1, Math.max(1, h * 0.028), lamp)
  const maxW = w - (bi + h * 0.2) * 2
  const font = (px: number) => `700 ${px}px ${SLAB}`
  if (!en) {
    bText(ctx, cn, x + w / 2, y + h * 0.56, maxW, font, Math.round(h * 0.5), ink, 0.08)
    return
  }
  bText(ctx, cn, x + w / 2, y + h * 0.46, maxW, font, Math.round(h * 0.38), ink, 0.08)
  const px = Math.max(8, Math.round(h * 0.12))
  ctx.globalAlpha = 0.9
  bText(ctx, en, x + w / 2, y + h * 0.73, maxW, p => `600 ${p}px ${CAPS}`, px, ink, 0.3)
  ctx.globalAlpha = 1
}

/** 骷髅交叉骨。cx/cy 为头骨中心，s 为头骨半宽。 */
function skull(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, bone: string, hole: string): void {
  ctx.fillStyle = bone
  ctx.strokeStyle = bone
  ctx.lineCap = 'round'
  ctx.lineWidth = s * 0.34
  for (const d of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(cx - s * 1.45, cy + s * (0.35 + d * 0.95))
    ctx.lineTo(cx + s * 1.45, cy + s * (0.35 - d * 0.95))
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.ellipse(cx, cy - s * 0.12, s, s * 0.92, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillRect(cx - s * 0.55, cy + s * 0.45, s * 1.1, s * 0.5)
  ctx.fillStyle = hole
  for (const e of [-1, 1]) {
    ctx.beginPath()
    ctx.ellipse(cx + e * s * 0.38, cy - s * 0.08, s * 0.25, s * 0.29, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.moveTo(cx, cy + s * 0.2)
  ctx.lineTo(cx - s * 0.12, cy + s * 0.42)
  ctx.lineTo(cx + s * 0.12, cy + s * 0.42)
  ctx.closePath()
  ctx.fill()
  for (const dx of [-0.3, -0.1, 0.1, 0.3]) ctx.fillRect(cx + dx * s - s * 0.04, cy + s * 0.62, s * 0.08, s * 0.3)
}

/** 海盗船架顶圆盾：绿底 + 金铆钉环 + 双角头盔骷髅（圆形几何取用，透明四角）。 */
function drawJolly(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1] = r
  const s = x1 - x
  const cx = x + s / 2
  const cy = y + s / 2
  ctx.fillStyle = '#c9952e'
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.49, 0, Math.PI * 2)
  ctx.fill()
  const g = ctx.createRadialGradient(cx - s * 0.1, cy - s * 0.12, s * 0.05, cx, cy, s * 0.45)
  g.addColorStop(0, '#3f8f4e')
  g.addColorStop(1, '#1f5a31')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.43, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#f0c654'
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * s * 0.46, cy + Math.sin(a) * s * 0.46, s * 0.018, 0, Math.PI * 2)
    ctx.fill()
  }
  // 双角头盔
  ctx.fillStyle = '#d9d2bf'
  for (const e of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(cx + e * s * 0.12, cy - s * 0.2)
    ctx.quadraticCurveTo(cx + e * s * 0.36, cy - s * 0.24, cx + e * s * 0.34, cy - s * 0.42)
    ctx.quadraticCurveTo(cx + e * s * 0.28, cy - s * 0.3, cx + e * s * 0.06, cy - s * 0.12)
    ctx.closePath()
    ctx.fill()
  }
  ctx.fillStyle = '#8c8a86'
  ctx.beginPath()
  ctx.ellipse(cx, cy - s * 0.12, s * 0.2, s * 0.12, 0, Math.PI, 0)
  ctx.fill()
  skull(ctx, cx, cy + s * 0.02, s * 0.13, '#f1ead8', '#1f3a26')
}

/** 海盗旗：黑底白骷髅。 */
function drawFlag(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#151413'
  ctx.fillRect(x, y, w, h)
  skull(ctx, x + w / 2, y + h * 0.46, h * 0.2, '#f1ead8', '#151413')
}

/** 云朵笑脸太阳徽标 Merryland（透明底）。 */
function drawSunLogo(ctx: CanvasRenderingContext2D, r: Rect, logo: string): void {
  const [x, y, x1] = r
  const s = x1 - x
  const cx = x + s * 0.5
  const cy = y + s * 0.4
  ctx.fillStyle = '#f39a1e'
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a - 0.13) * s * 0.2, cy + Math.sin(a - 0.13) * s * 0.2)
    ctx.lineTo(cx + Math.cos(a) * s * 0.33, cy + Math.sin(a) * s * 0.33)
    ctx.lineTo(cx + Math.cos(a + 0.13) * s * 0.2, cy + Math.sin(a + 0.13) * s * 0.2)
    ctx.closePath()
    ctx.fill()
  }
  ctx.fillStyle = '#ffd23a'
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.21, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#7a3c10'
  for (const e of [-1, 1]) {
    ctx.beginPath()
    ctx.arc(cx + e * s * 0.075, cy - s * 0.04, s * 0.022, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.strokeStyle = '#7a3c10'
  ctx.lineWidth = s * 0.018
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.arc(cx, cy + s * 0.02, s * 0.1, Math.PI * 0.15, Math.PI * 0.85)
  ctx.stroke()
  // 蓝云
  ctx.fillStyle = '#2a6fd0'
  for (const [dx, dy, rr] of [[-0.24, 0.2, 0.12], [-0.08, 0.16, 0.15], [0.1, 0.17, 0.14], [0.26, 0.21, 0.11], [0, 0.26, 0.14]] as const) {
    ctx.beginPath()
    ctx.arc(cx + dx * s, cy + dy * s, rr * s, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#ffffff'
  ctx.textBaseline = 'middle'
  fitText(ctx, logo, cx, cy + s * 0.25, s * 0.56, px => `italic 800 ${px}px ${SANS}`, Math.round(s * 0.11), 'center')
}

/** 正门白女儿墙：深蓝立体繁体字 + 英文 + 左侧云朵太阳徽标（lines = gate.title：繁体 / 英文 / 徽标字）。 */
function drawGate(ctx: CanvasRenderingContext2D, r: Rect, lines: readonly string[], lit = false): void {
  const [title, en, logo] = lines
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const tx = x + 236 + (w - 236) / 2
  const tw = w - 236 - 30
  if (lit) {
    // 夜：白墙不亮，只亮发光字（蓝亚克力面透光）
    ctx.save()
    ctx.shadowColor = 'rgba(150,180,240,0.8)'
    ctx.shadowBlur = 6
    solidText(ctx, title, tx, y + h * 0.4, tw, px => `900 ${px}px ${HEI_TC}`, 112, '#a9c0f2')
    ctx.globalAlpha = 0.7
    ctx.font = `800 34px ${SANS}`
    spacedText(ctx, en, tx, y + h * 0.8, 6, 'center')
    ctx.restore()
    return
  }
  ctx.fillStyle = '#f2efe6'
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = 'rgba(0,0,0,0.06)'
  ctx.fillRect(x, y + h - 10, w, 10)
  drawSunLogo(ctx, [x + 6, y + 10, x + 6 + 236, y + 246], logo)
  // M2 主匾多层浮雕：柔投影 → 深蓝侧面挤出 → 清爽金属描边 → 深蓝渐变面 → 顶部受光高光（2× 超采样下斜看锐利）
  const gFont = (px: number) => `900 ${px}px ${HEI_TC}`
  ctx.textBaseline = 'middle'
  ctx.font = gFont(112)
  let gpx = 112
  const gw0 = ctx.measureText(title).width
  if (gw0 > tw) {
    gpx = Math.max(8, Math.floor((112 * tw) / gw0))
    ctx.font = gFont(gpx)
  }
  ctx.textAlign = 'center'
  ctx.lineJoin = 'round'
  const gcy = y + h * 0.4
  ctx.save()
  ctx.shadowColor = 'rgba(12,31,85,0.32)'
  ctx.shadowBlur = 5
  ctx.shadowOffsetX = 3
  ctx.shadowOffsetY = 4
  ctx.fillStyle = '#0c1f55'
  ctx.fillText(title, tx, gcy)
  ctx.restore()
  ctx.fillStyle = '#0c1f55'
  const gd = Math.max(2, gpx * 0.045)
  for (let i = 1; i <= 5; i++) ctx.fillText(title, tx + (gd * i) / 5, gcy + (gd * i) / 5)
  ctx.lineWidth = Math.max(2, gpx * 0.026)
  ctx.strokeStyle = B.brass
  ctx.strokeText(title, tx, gcy)
  const gFace = ctx.createLinearGradient(0, gcy - gpx * 0.55, 0, gcy + gpx * 0.55)
  gFace.addColorStop(0, '#2a55c4')
  gFace.addColorStop(0.5, '#1d3f9a')
  gFace.addColorStop(1, '#16307c')
  ctx.fillStyle = gFace
  ctx.fillText(title, tx, gcy)
  const gHi = ctx.createLinearGradient(0, gcy - gpx * 0.55, 0, gcy - gpx * 0.08)
  gHi.addColorStop(0, 'rgba(255,255,255,0.30)')
  gHi.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = gHi
  ctx.fillText(title, tx, gcy)
  ctx.fillStyle = '#1d3f9a'
  ctx.font = `800 34px ${SANS}`
  spacedText(ctx, en, tx, y + h * 0.8, 6, 'center')
}

/** 矢量粗体「A」（平顶、三角字怀、粗横杠）——不依赖字体，远看不会糊成 X。 */
function glyphA(ctx: CanvasRenderingContext2D, cx: number, top: number, bottom: number, gw: number): void {
  const h = bottom - top
  ctx.beginPath()
  ctx.moveTo(cx - gw * 0.15, top)
  ctx.lineTo(cx + gw * 0.15, top)
  ctx.lineTo(cx + gw * 0.5, bottom)
  ctx.lineTo(cx + gw * 0.17, bottom)
  ctx.lineTo(cx + gw * 0.11, bottom - h * 0.2)
  ctx.lineTo(cx - gw * 0.11, bottom - h * 0.2)
  ctx.lineTo(cx - gw * 0.17, bottom)
  ctx.lineTo(cx - gw * 0.5, bottom)
  ctx.closePath()
  // 字怀（三角孔）
  ctx.moveTo(cx, top + h * 0.3)
  ctx.lineTo(cx + gw * 0.075, bottom - h * 0.43)
  ctx.lineTo(cx - gw * 0.075, bottom - h * 0.43)
  ctx.closePath()
}

/**
 * 5A 证书牌面（不透明，嵌在 3D 深蓝云牌正中，3D 里贴 1.30 × 0.90 m）：
 * 米白底 + 双银线框 + 桂叶环金徽（五个小白 A）+ 暗红 AAAAA + 中文 + 英文小字。
 * 格子 512×160 宽于牌面，按虚拟 231×160 排版再横向拉满格子，贴回 1.444:1 平面时字形还原。
 * lines = gate.aaaaa：第 1 行逐字画矢量 A（非 A 字符退回实心字），第 2 行中文，第 3 行英文。
 */
function drawAaaaa(ctx: CanvasRenderingContext2D, r: Rect, lines: readonly string[]): void {
  const [grade, cn, en] = lines
  const [x, y, x1, y1] = r
  const h = y1 - y
  const w = 231
  ctx.save()
  ctx.translate(x, y)
  ctx.scale((x1 - x) / w, 1)
  ctx.fillStyle = '#f3efe4'
  roundRect(ctx, 0, 0, w, h, 6)
  ctx.fill()
  ctx.strokeStyle = '#a7abb2'
  ctx.lineWidth = 2
  roundRect(ctx, 5, 5, w - 10, h - 10, 4)
  ctx.stroke()
  ctx.strokeStyle = '#cdd0d5'
  ctx.lineWidth = 1
  roundRect(ctx, 9, 9, w - 18, h - 18, 3)
  ctx.stroke()
  laurelSeal(ctx, w / 2, h * 0.22, h * 0.15)
  // 第 1 行：暗红宽字距矢量 A
  const gw = 25
  const gap = 9
  const top = h * 0.44
  const bottom = h * 0.62
  const glyphs = [...grade]
  const x0 = w / 2 - ((glyphs.length - 1) * (gw + gap)) / 2
  ctx.fillStyle = '#b8232b'
  glyphs.forEach((g, i) => {
    const cx = x0 + i * (gw + gap)
    if (g !== 'A') {
      solidText(ctx, g, cx, (top + bottom) / 2, gw, px => `900 ${px}px ${SANS}`, Math.round(bottom - top), '#b8232b')
      return
    }
    glyphA(ctx, cx, top, bottom, gw)
    ctx.fillStyle = '#b8232b'
    ctx.fill('evenodd')
  })
  if (cn) bText(ctx, cn, w / 2, h * 0.71, w - 34, px => `900 ${px}px ${DISP}`, Math.round(h * 0.13), '#7a1c20', 0.16)
  if (en) bText(ctx, en, w / 2, h * 0.85, w - 34, px => `600 ${px}px ${CAPS}`, Math.round(h * 0.065), '#5d6168', 0.08)
  ctx.restore()
}

/** 桂叶环金徽：左右两束对称小椭圆叶 + 底部红蝴蝶结 + 金圆 + 五个小白三角 A（通用造型）。 */
function laurelSeal(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number): void {
  const leaf = (a: number, side: number, i: number) => {
    const lx = cx + Math.cos(a) * R
    const ly = cy + Math.sin(a) * R
    for (const t of [-1, 1]) {
      ctx.fillStyle = (i + (t > 0 ? 1 : 0)) % 2 ? '#2f7434' : '#3d8a3e'
      ctx.beginPath()
      ctx.ellipse(lx + Math.cos(a) * t * R * 0.13, ly + Math.sin(a) * t * R * 0.13, R * 0.2, R * 0.085, a + side * (Math.PI / 2) + t * 0.55 * side, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  const n = 7
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1)
    leaf(Math.PI / 2 + 0.32 + f * (Math.PI - 0.95), 1, i)
    leaf(Math.PI / 2 - 0.32 - f * (Math.PI - 0.95), -1, i)
  }
  // 底部红蝴蝶结（两只小三角耳 + 结）
  const by = cy + R * 1.02
  ctx.fillStyle = '#c8202a'
  for (const e of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(cx, by)
    ctx.lineTo(cx + e * R * 0.36, by - R * 0.16)
    ctx.lineTo(cx + e * R * 0.36, by + R * 0.16)
    ctx.closePath()
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(cx, by, R * 0.08, 0, Math.PI * 2)
  ctx.fill()
  // 金圆 + 五个小白 A
  ctx.fillStyle = '#e0b23a'
  ctx.beginPath()
  ctx.arc(cx, cy, R * 0.66, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#b8892a'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  const tw = R * 0.2
  const th = R * 0.34
  for (let i = 0; i < 5; i++) {
    const tx = cx + (i - 2) * tw * 1.12
    ctx.beginPath()
    ctx.moveTo(tx, cy - th / 2)
    ctx.lineTo(tx + tw / 2, cy + th / 2)
    ctx.lineTo(tx - tw / 2, cy + th / 2)
    ctx.closePath()
    ctx.fill()
  }
}

/** 蓝河马粉色盾形围兜上的深藏青粗 P（透明底；原文「P」画矢量字形，其余退回实心字）。 */
function drawPBadge(ctx: CanvasRenderingContext2D, r: Rect, mark: string): void {
  const [x, y, x1] = r
  const s = x1 - x
  const cy = y + s / 2
  ctx.fillStyle = '#1f2d6e'
  if (mark !== 'P') {
    solidText(ctx, mark, x + s / 2, cy, s * 0.8, px => `900 ${px}px ${SANS}`, Math.round(s * 0.72), '#1f2d6e')
    return
  }
  // 矢量 P：竖杆 + 碗（evenodd 挖孔）；字高 0.72 格，按字形宽居中
  const u = (s * 0.72) / 0.52
  const cx = x + s / 2 - u * 0.015
  // 外轮廓一笔画完（杆 + 碗不叠两次，放大后不出接缝）
  ctx.beginPath()
  ctx.moveTo(cx - u * 0.17, cy - u * 0.26)
  ctx.lineTo(cx + u * 0.04, cy - u * 0.26)
  ctx.arc(cx + u * 0.04, cy - u * 0.1, u * 0.16, -Math.PI / 2, Math.PI / 2)
  ctx.lineTo(cx - u * 0.04, cy + u * 0.06)
  ctx.lineTo(cx - u * 0.04, cy + u * 0.26)
  ctx.lineTo(cx - u * 0.17, cy + u * 0.26)
  ctx.closePath()
  ctx.moveTo(cx - u * 0.04, cy - u * 0.155)
  ctx.lineTo(cx + u * 0.04, cy - u * 0.155)
  ctx.arc(cx + u * 0.04, cy - u * 0.1, u * 0.055, -Math.PI / 2, Math.PI / 2)
  ctx.lineTo(cx - u * 0.04, cy - u * 0.045)
  ctx.closePath()
  ctx.fill('evenodd')
}

/** 高空飞翔底座环带：蓝天渐变 + 白云 + 两层绿丘 + 上下饰边；云 / 丘按 512 周期绘制，环绕无缝。 */
function drawSkyBand(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const sky = ctx.createLinearGradient(0, y, 0, y1)
  sky.addColorStop(0, '#3f9fe8')
  sky.addColorStop(0.6, '#8fd0f6')
  sky.addColorStop(1, '#c8ecfb')
  ctx.fillStyle = sky
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#ffffff'
  for (const [u, v, s] of [[0.06, 0.3, 1], [0.3, 0.22, 0.8], [0.52, 0.34, 1.1], [0.78, 0.24, 0.9]] as const) {
    for (const wrap of [-w, 0, w]) {
      const cx = x + u * w + wrap
      const cy = y + v * h
      for (const [dx, dy, rr] of [[-18, 4, 11], [-6, -4, 15], [9, -2, 13], [20, 5, 10], [2, 6, 12]] as const) {
        ctx.beginPath()
        ctx.arc(cx + dx * s, cy + dy * s, rr * s, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  const hills = (base: number, amp: number, k1: number, k2: number, ph: number, color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(x, y1)
    for (let i = 0; i <= 64; i++) {
      const u = i / 64
      const t = u * Math.PI * 2
      ctx.lineTo(x + u * w, y + h * (base - amp * (0.6 * Math.sin(k1 * t + ph) + 0.4 * Math.sin(k2 * t + ph * 2.3))))
    }
    ctx.lineTo(x1, y1)
    ctx.closePath()
    ctx.fill()
  }
  hills(0.66, 0.12, 3, 5, 0.7, '#86c96a')
  hills(0.8, 0.1, 4, 7, 2.1, '#3f9a4a')
  ctx.fillStyle = '#f28a2a'
  ctx.fillRect(x, y, w, h * 0.06)
  ctx.fillStyle = '#2f6a3a'
  ctx.fillRect(x, y1 - h * 0.07, w, h * 0.07)
}

/** 5A级旅游景区红牌：金双框 + 粗黑体高对比奶白字（深红描边），远看锐利。 */
/** 红底金框匾：原文开头的数字字母段（「5A」）金字，其余白字。 */
/** 景石刻字：楷体优先（石刻），落到黑体。 */
const KAI = '"Kaiti SC","STKaiti","KaiTi","BiauKai",' + DISP

/** 刻字景石嵌匾：圆角深赭红底、浅粉外框 + 深色内刻线；首行大字白字带阴刻影，次行英文宽字距。 */
function drawRockPlaque(ctx: CanvasRenderingContext2D, r: Rect, lines: readonly string[]): void {
  // 照 gatestone_01：石面嵌一块上沿缓拱的深赭红刻字匾，浅粉细框；「桂林」小、「笑滿天」大、「度假世界」中，下面一行英文
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const cx = x + w / 2
  const cy = y + h / 2
  const arch = (rx: number, ry: number) => {
    const L = cx - rx
    const R = cx + rx
    const B = cy + ry
    const Tc = cy - ry
    const Te = cy - ry * 0.45
    const rc = Math.min(16, ry * 0.4)
    ctx.beginPath()
    ctx.moveTo(L, B - rc)
    ctx.lineTo(L, Te + rc)
    ctx.quadraticCurveTo(L, Te, L + rc, Te - rc * 0.25)
    ctx.quadraticCurveTo(cx, 2 * Tc - Te, R - rc, Te - rc * 0.25)
    ctx.quadraticCurveTo(R, Te, R, Te + rc)
    ctx.lineTo(R, B - rc)
    ctx.quadraticCurveTo(R, B, R - rc, B)
    ctx.quadraticCurveTo(cx, B + 3, L + rc, B)
    ctx.quadraticCurveTo(L, B, L, B - rc)
    ctx.closePath()
  }
  const RX = w * 0.43
  const RY = h * 0.46
  ctx.fillStyle = '#e8bcaa'
  arch(RX, RY)
  ctx.fill()
  const g = ctx.createLinearGradient(0, y, 0, y1)
  g.addColorStop(0, '#9a4234')
  g.addColorStop(1, '#7e3328')
  ctx.fillStyle = g
  arch(RX - 4, RY - 4)
  ctx.fill()
  ctx.strokeStyle = 'rgba(52,14,10,0.45)'
  ctx.lineWidth = 1.5
  arch(RX - 8, RY - 8)
  ctx.stroke()
  // 主行分三段：桂林 0.7 / 笑滿天 1 / 度假世界 0.85，底对齐
  const text = lines[0] ?? ''
  const segs: readonly [string, number][] = [[text.slice(0, 2), 0.7], [text.slice(2, 5), 1], [text.slice(5), 0.85]]
  const font = (n: number) => `700 ${n}px ${KAI}`
  const widthAt = (n: number) => {
    let sum = 0
    for (const [t, f] of segs) {
      ctx.font = font(n * f)
      sum += ctx.measureText(t).width
    }
    return sum + n * 0.16
  }
  const maxW = RX * 2 * 0.86
  let px = 60
  while (px > 24 && widthAt(px) > maxW) px -= 2
  const total = widthAt(px)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  const base = y + h * 0.62
  const draw = (dx: number, dy: number) => {
    let tx = cx - total / 2 + dx
    for (const [t, f] of segs) {
      ctx.font = font(px * f)
      ctx.fillText(t, tx, base + dy)
      tx += ctx.measureText(t).width + px * 0.08
    }
  }
  ctx.fillStyle = 'rgba(40,10,8,0.75)'
  draw(2, 2.5)
  ctx.fillStyle = '#f8ecd9'
  draw(0, 0)
  if (lines[1]) {
    ctx.fillStyle = '#f6ece4'
    ctx.font = `600 17px ${CAPS}`
    ctx.textBaseline = 'middle'
    spacedText(ctx, lines[1], cx, y + h * 0.8, 3, 'center')
  }
}

function drawFiveA(ctx: CanvasRenderingContext2D, r: Rect, text: string): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#c8161a'
  roundRect(ctx, x + 2, y + 2, w - 4, h - 4, 10)
  ctx.fill()
  ctx.strokeStyle = '#f6d36a'
  ctx.lineWidth = 6
  roundRect(ctx, x + 9, y + 9, w - 18, h - 18, 7)
  ctx.stroke()
  ctx.lineWidth = 2
  roundRect(ctx, x + 17, y + 17, w - 34, h - 34, 5)
  ctx.stroke()
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  const font = (px: number) => `900 ${px}px ${SANS}`
  ctx.font = font(78)
  const lead = /^[0-9A-Za-z]*/.exec(text)?.[0] ?? ''
  const rest = text.slice(lead.length)
  let wl = ctx.measureText(lead).width
  let wr = ctx.measureText(rest).width
  const maxW = w - 56
  let px = 78
  if (wl + wr + 10 > maxW) {
    px = Math.floor((78 * maxW) / (wl + wr + 10))
    ctx.font = font(px)
    wl = ctx.measureText(lead).width
    wr = ctx.measureText(rest).width
  }
  const sx = x + (w - (wl + wr + 10)) / 2
  const cy = y + h * 0.54
  ctx.textAlign = 'left'
  ctx.lineWidth = 7
  ctx.strokeStyle = '#5a0606'
  ctx.strokeText(lead, sx, cy)
  ctx.strokeText(rest, sx + wl + 10, cy)
  ctx.fillStyle = '#ffd84a'
  ctx.fillText(lead, sx, cy)
  ctx.fillStyle = '#fffaf0'
  ctx.fillText(rest, sx + wl + 10, cy)
}

/** 神马影院竖匾：中国城红珐琅竖牌 + 瓷白内线 + 灯泡边 + 瓷白竖排字。 */
function drawShenma(ctx: CanvasRenderingContext2D, r: Rect, text: string, lit = false): void {
  const [x0, y0, x1, y1] = r
  const W = x1 - x0
  const H = y1 - y0
  const x = x0 + 5
  const y = y0 + 5
  const w = W - 10
  const h = H - 16
  const rr = w * 0.14
  if (lit) {
    tube(ctx, 3, () => roundRect(ctx, x + 7, y + 7, w - 14, h - 14, rr * 0.7))
    bulbs(ctx, rectPts(x + 17, y + 17, w - 34, h - 34, rr * 0.4), 13, 3.2, B.bulb, true)
    return
  }
  ctx.fillStyle = B.drop
  roundRect(ctx, x, y + 6, w, h, rr)
  ctx.fill()
  ctx.fillStyle = ZONE.china.c
  roundRect(ctx, x, y, w, h, rr)
  ctx.fill()
  ctx.strokeStyle = B.cream
  ctx.lineWidth = 3
  roundRect(ctx, x + 7, y + 7, w - 14, h - 14, rr * 0.7)
  ctx.stroke()
  bulbs(ctx, rectPts(x + 17, y + 17, w - 34, h - 34, rr * 0.4), 13, 3.2, B.bulb)
  const chars = [...text]
  const top = y + 38
  const slot = (h - 76) / Math.max(1, chars.length)
  const px = Math.round(Math.min(w * 0.5, slot * 0.78))
  chars.forEach((ch, i) => bText(ctx, ch, x + w / 2, top + slot * (i + 0.5), w - 44, p => `700 ${p}px ${DISP}`, px, B.cream, 0))
}

/** 禁止攀爬警示牌：白底红圈斜杠 + 红字。 */
function drawNoClimb(ctx: CanvasRenderingContext2D, r: Rect, text: string): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#f7f4ec'
  ctx.fillRect(x + 4, y + 4, w - 8, h - 8)
  ctx.strokeStyle = '#d0262a'
  ctx.lineWidth = 5
  ctx.strokeRect(x + 9, y + 9, w - 18, h - 18)
  const cx = x + h * 0.52
  const cy = y + h / 2
  ctx.lineWidth = h * 0.07
  ctx.beginPath()
  ctx.arc(cx, cy, h * 0.3, 0, Math.PI * 2)
  ctx.stroke()
  // 攀爬小人
  ctx.fillStyle = '#222'
  ctx.beginPath()
  ctx.arc(cx - h * 0.04, cy - h * 0.12, h * 0.05, 0, Math.PI * 2)
  ctx.fill()
  ctx.lineWidth = h * 0.04
  ctx.strokeStyle = '#222'
  ctx.beginPath()
  ctx.moveTo(cx - h * 0.04, cy - h * 0.06)
  ctx.lineTo(cx + h * 0.02, cy + h * 0.1)
  ctx.moveTo(cx - h * 0.12, cy - h * 0.1)
  ctx.lineTo(cx + h * 0.08, cy - h * 0.02)
  ctx.moveTo(cx + h * 0.02, cy + h * 0.1)
  ctx.lineTo(cx - h * 0.08, cy + h * 0.2)
  ctx.stroke()
  ctx.strokeStyle = '#d0262a'
  ctx.lineWidth = h * 0.07
  ctx.beginPath()
  ctx.moveTo(cx - h * 0.21, cy - h * 0.21)
  ctx.lineTo(cx + h * 0.21, cy + h * 0.21)
  ctx.stroke()
  solidText(ctx, text, x + h + (w - h) / 2 - 4, cy, w - h - 20, px => `900 ${px}px ${SANS}`, Math.round(h * 0.34), '#d0262a')
}

/** 返程站牌（游戏换乘指引）：夜蓝珐琅板 + 瓷白内线 + 灯泡边，顶部红色站名带配公交图标。按 512×256 相对排布。 */
function drawReturn(ctx: CanvasRenderingContext2D, r: Rect, lit = false): void {
  const [x0, y0, x1, y1] = r
  const x = x0 + 6
  const y = y0 + 6
  const w = x1 - x0 - 12
  const h = y1 - y0 - 18
  const k = h / 238
  const hurry = () => bText(ctx, '随时发车', x + w / 2, y + 134 * k, w - 80, px => `700 ${px}px ${DISP}`, Math.round(42 * k), B.bulb, 0.12)
  if (lit) {
    tube(ctx, 3, () => roundRect(ctx, x + 8, y + 8, w - 16, h - 16, 11 * k))
    bulbs(ctx, rectPts(x + 18, y + 18, w - 36, h - 36, 8 * k), 15 * k, 2.8 * k, B.bulb, true)
    ctx.save()
    ctx.shadowColor = 'rgba(255,196,120,0.8)'
    ctx.shadowBlur = 6
    hurry()
    ctx.restore()
    return
  }
  ctx.fillStyle = B.drop
  roundRect(ctx, x, y + 6, w, h, 16 * k)
  ctx.fill()
  ctx.fillStyle = B.navy
  roundRect(ctx, x, y, w, h, 16 * k)
  ctx.fill()
  ctx.strokeStyle = B.cream
  ctx.lineWidth = 3
  roundRect(ctx, x + 8, y + 8, w - 16, h - 16, 11 * k)
  ctx.stroke()
  bulbs(ctx, rectPts(x + 18, y + 18, w - 36, h - 36, 8 * k), 15 * k, 2.8 * k, B.bulb)
  const bandY = y + 34 * k
  const bandH = 62 * k
  ctx.fillStyle = ZONE.china.c
  roundRect(ctx, x + 34, bandY, w - 68, bandH, 8 * k)
  ctx.fill()
  const head = '返程专线 · 回桂林'
  const hpx = Math.round(32 * k)
  ctx.font = `700 ${hpx}px ${DISP}`
  const tw = Math.min(ctx.measureText(head).width, w - 170)
  const icon = 34 * k
  const cx = x + w / 2 + (icon + 12) / 2
  strokeMldIcon(ctx, 'bus', cx - tw / 2 - 12 - icon / 2, bandY + bandH / 2, icon, B.cream, 2)
  ctx.fillStyle = B.cream
  ctx.textBaseline = 'middle'
  fitText(ctx, head, cx, bandY + bandH / 2, w - 170, px => `700 ${px}px ${DISP}`, hpx, 'center')
  hurry()
  ctx.fillStyle = B.cream
  fitText(ctx, `${MLD_LINE.to} → ${MLD_LINE.from}`, x + w / 2, y + 180 * k, w - 80, px => `600 ${px}px ${SANS}`, Math.round(19 * k), 'center')
  ctx.fillStyle = 'rgba(247,237,213,0.72)'
  fitText(ctx, '走到车门前按 F（触屏点「上车」）', x + w / 2, y + 208 * k, w - 80, px => `500 ${px}px ${SANS}`, Math.round(15 * k), 'center')
}

/** 画整张图集。招牌字一律取自 T（片区卡 spec.signs 原文，见 atlas/signs.ts），本函数只定版式与配色。 */
function drawAll(ctx: CanvasRenderingContext2D, T: AtlasSignLines, lit = false): void {
  ctx.clearRect(0, 0, PARK_ATLAS_W, PARK_ATLAS_H)
  const R = ATLAS_RECT
  if (lit) {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, PARK_ATLAS_W, PARK_ATLAS_H)
  }
  const clip = (r: Rect, f: () => void) => {
    ctx.save()
    ctx.beginPath()
    ctx.rect(r[0], r[1], r[2] - r[0], r[3] - r[1])
    ctx.clip()
    f()
    ctx.restore()
  }
  const put = (key: AtlasSignCell, face: Face) => clip(R[key], () => sign(ctx, R[key], T[key], face, zoneOf(key), lit))
  // 灯光图只画带灯的牌：实拍原型件 / 纯图形不发光
  const dark = (r: Rect, f: () => void) => { if (!lit) clip(r, f) }

  // 正门 A 票口（女儿墙、5A 证书牌面、围兜 P、5A 红匾、飞翔环带是实拍原型件，保持原样）
  clip(R.gate, () => drawGate(ctx, R.gate, T.gate, lit))
  dark(R.aaaaa, () => drawAaaaa(ctx, R.aaaaa, T.aaaaa))
  dark(R.pBadge, () => drawPBadge(ctx, R.pBadge, T.pBadge[0]))
  dark(R.fiveA, () => drawFiveA(ctx, R.fiveA, T.fiveA[0]))
  dark(R.rockPlaque, () => drawRockPlaque(ctx, R.rockPlaque, T.rockPlaque))
  dark(R.skyBand, () => drawSkyBand(ctx, R.skyBand))
  put('tickets', 'navy')
  clip(R.returnSign, () => drawReturn(ctx, R.returnSign, lit))

  // 欢乐中国城
  put('china', 'zone')
  clip(R.shenma, () => drawShenma(ctx, R.shenma, T.shenma[0], lit))
  put('carousel', 'plate')
  put('swing', 'navy')
  put('spin', 'zone')
  put('shop', 'plate')
  put('folk', 'zone')

  // 美国西部
  put('canyonBridge', 'zone')
  dark(R.noClimb, () => drawNoClimb(ctx, R.noClimb, T.noClimb[0]))
  put('bank1849', 'zone')
  put('hongtianlei', 'navy')
  put('journey', 'plate')
  put('magicCastle', 'plate')
  put('qJourney', 'plate')

  // 梦幻世界
  put('flying', 'zone')
  put('dreamCastle', 'plate')
  put('scream', 'navy')
  put('pixels', 'plate')
  put('waterWorld', 'zone')
  put('qWater', 'zone')
  put('factory', 'plate')
  put('theatre', 'navy')

  // 海盗村（圆盾、骷髅旗是纯图形）
  put('pirateShip', 'plate')
  dark(R.jolly, () => drawJolly(ctx, R.jolly))
  dark(R.flag, () => drawFlag(ctx, R.flag))
  put('storm', 'zone')
  put('harbor', 'navy')

  // 南太平洋
  put('bungee', 'zone')
  put('surf', 'plate')
  put('coaster', 'navy')
  put('laser', 'zone')
  put('rainbow', 'plate')

  // 欧洲区
  put('marco', 'zone')
  put('nineArch', 'plate')
  put('venice', 'plate')
  put('panda', 'zone')
  put('kart', 'navy')

  // 曼佗罗园
  put('windRain', 'zone')
  put('fuman', 'navy')
  put('yuelao', 'plate')
  put('cruise', 'zone')
}

/**
 * scale < 1：画布按比例缩小、绘制坐标系同比缩放（UV 按 PARK_ATLAS_W/H 归一化，不变）。
 * R1b-5 宿主问题 6：移动档 0.5 → 1024×512（含 mip 2.8 MB，原 2048×1024 = 11.2 MB 单张就超 8 MB 预算）。
 * M2：桌面档 2× 超采样 → 4096×2048（ctx.scale(2,2) 保持全部版式坐标不变），斜看招牌字不再锯齿发糊；anisotropy 8。
 */
export function createParkAtlas(scale = 1): THREE.CanvasTexture {
  const s = Math.min(2, Math.max(0.25, scale))
  const T = resolveAtlasSigns(PARK_SIGNS)
  const tex = canvasTexture(Math.round(PARK_ATLAS_W * s), Math.round(PARK_ATLAS_H * s), ctx => {
    if (s !== 1) ctx.scale(s, s)
    drawAll(ctx, T)
  })
  tex.anisotropy = 8
  return tex
}

/**
 * 夜间灯光图（招牌 emissiveMap）：与图集同版式（UV 通用），黑底只画灯泡、内线灯管和几处发光字，牌面不亮。
 * scale 取图集的一半（桌面 0.5 → 1024×512 ≈ 2.8 MB，移动 0.25 → 512×256 ≈ 0.7 MB）：灯光本就要糊一点。
 */
export function createParkGlow(scale = 0.5): THREE.CanvasTexture {
  const s = Math.min(1, Math.max(0.125, scale))
  const T = resolveAtlasSigns(PARK_SIGNS)
  const tex = canvasTexture(Math.round(PARK_ATLAS_W * s), Math.round(PARK_ATLAS_H * s), ctx => {
    ctx.scale(s, s)
    drawAll(ctx, T, true)
  })
  tex.name = 'mld:sign-glow'
  return tex
}
