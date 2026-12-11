/**
 * 破浪过山车「破浪拍立得」影像引擎（L1 · 2D Canvas + 一块照片亭 CanvasTexture 墙）。
 *
 * - captureLiveFrame：抓主游戏 WebGL 画布当前帧（960×720）；取不到 / 全黑自动回退手绘南太平洋破浪插画。
 * - renderPostcardCanvas：1080×1350 纪念大片，4 款相框（南洋票根 / 落日胶片 / 荧光夜海 / 烫金 SSR）。
 * - downloadPostcard / copyShareCaption：一键保存 PNG 与复制战报（纯逻辑文案 Node 可测）。
 * - createKioskWallMesh：照片亭 6 屏动态墙，2 三角面 1 DC，玩家 18 m 内才 visible。
 * Node（typeof document === 'undefined'）渲染 / 建墙返回 null、下载返回 false，绝不抛。
 */
import * as THREE from 'three'
import type {CoasterRunResult} from './gameplay.ts'
import type {CoasterPhotoMeta} from './economy.ts'
import {ALBUM_SLOTS, COASTER_FRAMES, COASTER_SKINS, COASTER_TITLES} from './economy.ts'

export interface PostcardData {
  readonly result: CoasterRunResult
  /** 相框 id（COASTER_FRAMES）。 */
  readonly frame: string
  /** 涂装 id（COASTER_SKINS）。 */
  readonly skin: string
  /** 穿戴称号 id；null = 无。 */
  readonly title: string | null
  /** 夜色 0..1。 */
  readonly night?: number
  readonly doubleRainbow?: boolean
  readonly goldenWave?: boolean
  /** 实时抓帧；null / 缺省 = 用手绘插画。 */
  readonly live?: HTMLCanvasElement | null
  /** 纪念日期；缺省今天。 */
  readonly date?: Date
}

const W = 1080
const H = 1350
const PHOTO = {x: 72, y: 84, w: 936, h: 702} as const
const STUB_Y = 830
const NUM = '"Rockwell", "American Typewriter", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
const CAPS = '"Gill Sans", "Avenir Next", "Segoe UI", sans-serif'

const C = {
  navy: '#1c2b55',
  navyD: '#101934',
  cream: '#f7edd5',
  creamHi: '#fff8e8',
  red: '#cf3a2b',
  brass: '#cfa14a',
  brassHi: '#f0d060',
  bulb: '#ffe6a0',
  teal: '#1e8b80',
  ice: '#7ef7ff',
  iceDeep: '#24f0e8',
  film: '#231a16',
  filmHi: '#ff7a3c',
  nightsea: '#0e2238',
  velvet: '#141d38',
} as const

// ── 小工具 ─────────────────────────────────────────────────────────────

/** 确定性伪随机（插画 / 纸纹 / 星点可复现，不用 全局随机数）。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0 || 0x9e3779b9
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.min(r, w / 2, h / 2)
  g.beginPath()
  g.moveTo(x + k, y)
  g.arcTo(x + w, y, x + w, y + h, k)
  g.arcTo(x + w, y + h, x, y + h, k)
  g.arcTo(x, y + h, x, y, k)
  g.arcTo(x, y, x + w, y, k)
  g.closePath()
}

/** 居中加字距排字。 */
function tracked(g: CanvasRenderingContext2D, text: string, cx: number, y: number, extra: number): void {
  const chars = [...text]
  const widths = chars.map(ch => g.measureText(ch).width)
  const total = widths.reduce((a, b) => a + b, 0) + extra * Math.max(0, chars.length - 1)
  const align = g.textAlign
  g.textAlign = 'left'
  let x = cx - total / 2
  for (let i = 0; i < chars.length; i++) {
    g.fillText(chars[i]!, x, y)
    x += widths[i]! + extra
  }
  g.textAlign = align
}

const skinOf = (id: string) => COASTER_SKINS.find(s => s.id === id) ?? COASTER_SKINS[0]!
const frameOf = (id: string) => COASTER_FRAMES.find(f => f.id === id) ?? COASTER_FRAMES[0]!
const titleName = (id: string | null): string | null =>
  id ? (COASTER_TITLES.find(t => t.id === id)?.name ?? null) : null

const POSE_SHORT: Readonly<Record<string, string>> = {
  'pose-legend': '惊涛战神',
  'pose-cool': '踏浪拿捏',
  'pose-scream': '失重尖叫',
}

/** 防伪码：FNV-1a 哈希局数据，确定性可复核。 */
function antiFakeCode(d: PostcardData): string {
  const r = d.result
  const src = `${r.score}|${r.rank}|${r.maxSpeedKmh}|${r.maxG}|${d.skin}|${d.frame}|${r.poseKind}`
  let h = 0x811c9dc5
  for (let i = 0; i < src.length; i++) {
    h ^= src.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36).toUpperCase().padStart(4, '0').slice(-4)
}

function dateText(d: PostcardData): string {
  const t = d.date ?? new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${t.getFullYear()}.${p(t.getMonth() + 1)}.${p(t.getDate())}`
}

// ── 实时抓帧 ───────────────────────────────────────────────────────────

/**
 * 抓主游戏画布当前破浪瞬间 → 960×720 离屏画布。
 * 无 DOM / 无合适画布 / 跨域污染 / 像素全黑（无 preserveDrawingBuffer）→ null，调用方回退手绘插画。
 */
export function captureLiveFrame(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  let best: HTMLCanvasElement | null = null
  let bestArea = 0
  for (const cv of Array.from(document.querySelectorAll('canvas'))) {
    if (!(cv instanceof HTMLCanvasElement) || cv.width < 200 || cv.height < 200) continue
    const rect = cv.getBoundingClientRect()
    if (rect.width < 200 || rect.height < 200) continue
    const style = window.getComputedStyle(cv)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue
    const area = rect.width * rect.height
    if (area > bestArea) {
      bestArea = area
      best = cv
    }
  }
  if (!best) return null
  try {
    const out = document.createElement('canvas')
    out.width = 960
    out.height = 720
    const g = out.getContext('2d')
    if (!g) return null
    //  cover 裁切：保持画面比例铺满 4:3
    const scale = Math.max(960 / best.width, 720 / best.height)
    const dw = best.width * scale
    const dh = best.height * scale
    g.drawImage(best, (960 - dw) / 2, (720 - dh) / 2, dw, dh)
    const px = g.getImageData(0, 0, 960, 720).data
    let lit = 0
    for (let i = 0; i < px.length; i += 4 * 997) {
      if (px[i]! + px[i + 1]! + px[i + 2]! > 24) lit++
    }
    return lit >= 4 ? out : null
  } catch {
    return null
  }
}

// ── 手绘南太平洋破浪插画（960×720 设计空间，可缩放到任意格） ─────────────

interface SurfOpts {
  night: number
  colors: readonly [string, string]
  doubleRainbow: boolean
  goldenWave: boolean
  /** 0..1，越大速度线越猛。 */
  speed: number
  pose: string | null
  seed: number
  /** 至尊金龙涂装：轨道鎏金灯 + 棱彩光斑。 */
  dragon?: boolean
}

function drawSurfScene(g: CanvasRenderingContext2D, w: number, h: number, o: SurfOpts): void {
  const rnd = lcg(o.seed)
  const night = Math.min(1, Math.max(0, o.night))
  const day = 1 - night
  const isDay = night < 0.5
  g.save()
  g.scale(w / 960, h / 720)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  // 天空 + 日 / 月光晕
  g.fillStyle = isDay
    ? lin(g, 0, 0, 0, 392, [0, '#7cc4e8', 0.62, '#b8dde8', 1, '#f2cf9a'])
    : lin(g, 0, 0, 0, 392, [0, '#070f26', 0.6, '#10233f', 1, '#1d3a55'])
  g.fillRect(0, 0, 960, 392)
  const sunX = 716
  const sunY = isDay ? 330 : 128
  const sunR = isDay ? 46 : 30
  const haloC = isDay ? 'rgba(255, 214, 140, 0.85)' : 'rgba(214, 232, 255, 0.5)'
  glow(g, sunX, sunY, sunR * 4.4, haloC, 'rgba(255, 214, 140, 0)')
  disc(g, sunX, sunY, sunR, isDay ? '#ffd98a' : '#e8f0fa')
  if (!isDay) {
    disc(g, sunX + 12, sunY - 8, sunR * 0.86, '#10233f')
    dots(g, rnd, 46, 0, 0, 960, 300, 1.3, 'rgba(232, 240, 250, 0.9)')
  }
  // 双彩虹（连坐彩蛋）
  if (o.doubleRainbow) rainbow(g, 470, 730, 0.2 * day + 0.04)
  // 远岛与椰影
  g.fillStyle = isDay ? 'rgba(46, 92, 96, 0.8)' : 'rgba(10, 22, 40, 0.9)'
  g.beginPath()
  g.moveTo(0, 392)
  g.quadraticCurveTo(70, 344, 150, 368)
  g.quadraticCurveTo(210, 384, 258, 392)
  g.closePath()
  g.fill()
  const palmC = isDay ? 'rgba(30, 62, 66, 0.9)' : 'rgba(6, 14, 28, 0.95)'
  palm(g, 96, 360, -14, palmC)
  palm(g, 140, 368, 10, palmC)
  // 海面 + 波光
  const seaStops: Stops = o.goldenWave
    ? isDay
      ? [0, '#d89a3a', 0.5, '#b06a24', 1, '#7a4418']
      : [0, '#6a5220', 0.5, '#4a3618', 1, '#2c2010']
    : isDay
      ? [0, '#3f9ab8', 0.5, '#22708e', 1, '#14486a']
      : [0, '#14344e', 0.5, '#0e2438', 1, '#081626']
  g.fillStyle = lin(g, 0, 392, 0, 720, seaStops)
  g.fillRect(0, 392, 960, 328)
  glitter(g, rnd, 40, 460, 400, 600, 180, 260, isDay ? 'rgba(255, 240, 200, 0.4)' : 'rgba(150, 200, 230, 0.22)')
  // 黄金海光：落日余晖在海面铺一条透视碎金航道
  if (o.goldenWave) {
    glow(g, sunX, 396, 330, 'rgba(255, 214, 120, 0.5)', 'rgba(255, 190, 90, 0)')
    glitter(g, rnd, 46, sunX, 400, 700, 24, 150, '#ffe6a0')
  }
  // 过山车剪影：链条攀升 → 绝巅 → 俯冲扎进巨浪
  const sil = isDay ? '#182848' : '#050a18'
  const trackY = (x: number): number => {
    if (x < 300) return 560 - (x - 60) * (380 / 240)
    const u = (x - 300) / 260
    return 180 + u * u * 300
  }
  g.strokeStyle = sil
  g.lineWidth = 7
  g.beginPath()
  g.moveTo(60, trackY(60))
  for (let x = 60; x <= 560; x += 10) g.lineTo(x, trackY(x))
  g.stroke()
  g.lineWidth = 3
  g.beginPath()
  g.moveTo(60, trackY(60) + 12)
  for (let x = 60; x <= 560; x += 10) g.lineTo(x, trackY(x) + 12)
  g.stroke()
  g.lineWidth = 4
  for (let x = 90; x <= 540; x += 46) {
    g.beginPath()
    g.moveTo(x, trackY(x) + 10)
    g.lineTo(x, 640)
    g.moveTo(x - 14, trackY(x) + 40)
    g.lineTo(x + 14, trackY(x) + 78)
    g.stroke()
  }
  // 金龙涂装：轨道鎏金灯串 + 棱彩光斑
  if (o.dragon) {
    for (let x = 76; x <= 556; x += 24)
      glow(g, x, trackY(x) - 5, 7, 'rgba(255, 230, 160, 0.95)', 'rgba(240, 208, 96, 0)')
    dots(g, rnd, 10, 380, 240, 220, 200, 2.4, '#ffe6a0')
  }
  // 列车（涂装双色）：俯冲段 4 节
  const trainX = 452
  const slope = Math.atan2(trackY(trainX + 20) - trackY(trainX - 20), 40)
  g.save()
  g.translate(trainX, trackY(trainX) - 12)
  g.rotate(slope)
  const trainGrad = lin(g, -70, 0, 40, 0, [0, o.colors[0], 1, o.colors[1]])
  for (let i = 0; i < 4; i++) {
    const cx = -i * 30
    g.fillStyle = trainGrad
    rr(g, cx - 13, -10, 26, 15, 5)
    g.fill()
    g.fillStyle = sil
    g.beginPath()
    g.arc(cx - 7, 6, 3.4, 0, Math.PI * 2)
    g.arc(cx + 7, 6, 3.4, 0, Math.PI * 2)
    g.fill()
    // 乘客剪影：脱手定格举双手
    g.strokeStyle = sil
    g.lineWidth = 3
    g.beginPath()
    g.arc(cx, -16, 4, 0, Math.PI * 2)
    g.stroke()
    if (o.pose === 'pose-legend' || i === 0) {
      g.beginPath()
      g.moveTo(cx - 4, -14)
      g.lineTo(cx - 9, -26)
      g.moveTo(cx + 4, -14)
      g.lineTo(cx + 9, -26)
      g.stroke()
    }
  }
  g.restore()
  // 速度线（从车尾向左上放射）
  if (o.speed > 0.05) {
    const sc = isDay ? 'rgba(255, 255, 255, 0.55)' : 'rgba(160, 210, 240, 0.4)'
    burst(g, rnd, trainX, trackY(trainX) - 20, 14, sc, 1, o.speed)
  }
  // 翻卷巨浪（右侧管浪）
  const waveTop = o.goldenWave ? '#f2c25a' : isDay ? '#5fc0d8' : '#1e5a78'
  const waveMid = o.goldenWave ? '#d8922e' : isDay ? '#2a8aa8' : '#123c56'
  const waveDeep = o.goldenWave ? '#9a5c1a' : isDay ? '#175a7c' : '#0a2438'
  g.fillStyle = lin(g, 560, 340, 860, 720, [0, waveTop, 0.55, waveMid, 1, waveDeep])
  g.beginPath()
  g.moveTo(500, 720)
  g.bezierCurveTo(540, 560, 560, 470, 640, 408)
  g.bezierCurveTo(700, 362, 790, 356, 838, 402)
  g.bezierCurveTo(872, 434, 866, 486, 828, 508)
  g.bezierCurveTo(806, 520, 786, 512, 780, 494)
  g.bezierCurveTo(820, 486, 830, 452, 806, 430)
  g.bezierCurveTo(770, 398, 706, 410, 672, 458)
  g.bezierCurveTo(640, 506, 660, 590, 720, 640)
  g.bezierCurveTo(780, 690, 880, 700, 960, 686)
  g.lineTo(960, 720)
  g.closePath()
  g.fill()
  g.fillStyle = 'rgba(6, 20, 34, 0.4)'
  g.beginPath()
  g.ellipse(746, 470, 52, 34, -0.5, 0, Math.PI * 2)
  g.fill()
  // 浪唇泡沫（扇贝白边）
  g.fillStyle = 'rgba(250, 252, 250, 0.94)'
  g.beginPath()
  g.moveTo(636, 410)
  g.bezierCurveTo(700, 358, 792, 352, 840, 400)
  g.bezierCurveTo(856, 418, 858, 440, 848, 456)
  for (let i = 0; i < 9; i++) {
    const t = i / 8
    g.arc(848 - t * 210, 456 - t * 52 + Math.sin(t * 9) * 6, 12 + Math.sin(t * 12) * 4, 0, Math.PI * 2)
  }
  g.fill()
  // 鎏金浪唇描边（黄金巨浪专属高光）
  if (o.goldenWave) {
    g.strokeStyle = 'rgba(255, 230, 160, 0.85)'
    g.lineWidth = 3.4
    g.beginPath()
    g.moveTo(636, 410)
    g.bezierCurveTo(700, 358, 792, 352, 840, 400)
    g.stroke()
  }
  // 浪面流纹
  g.strokeStyle = 'rgba(255, 255, 255, 0.3)'
  g.lineWidth = 2.4
  for (let i = 0; i < 7; i++) {
    const y0 = 470 + i * 32
    g.beginPath()
    g.moveTo(560 + i * 14, y0 + 40)
    g.quadraticCurveTo(660 + i * 20, y0 - 16, 800 + i * 16, y0 + 26)
    g.stroke()
  }
  dots(g, rnd, 34, 600, 330, 300, 130, 3.2, 'rgba(250, 252, 255, 0.9)')
  // 蓝眼泪（夜海荧光）
  if (night >= 0.45) {
    for (let i = 0; i < 40; i++)
      glow(g, 540 + rnd() * 400, 430 + rnd() * 260, 4 + rnd() * 10, 'rgba(126, 247, 255, 0.9)', 'rgba(36, 240, 232, 0)')
  }
  foamEdge(g, 688, 'rgba(248, 250, 250, 0.88)')
  g.restore()
}

// ── 图鉴 6 景：各自独立的电影级构图（960×720 设计空间） ─────────────────

type G = CanvasRenderingContext2D
type Rnd = () => number
type Stops = readonly (number | string)[]
type AlbumScene = (g: G, rnd: Rnd, colors: readonly [string, string]) => void

function lin(g: G, x0: number, y0: number, x1: number, y1: number, stops: Stops): CanvasGradient {
  const gr = g.createLinearGradient(x0, y0, x1, y1)
  for (let i = 0; i < stops.length; i += 2) gr.addColorStop(stops[i] as number, stops[i + 1] as string)
  return gr
}

function glow(g: G, x: number, y: number, r: number, c0: string, c1: string): void {
  const gr = g.createRadialGradient(x, y, 0, x, y, r)
  gr.addColorStop(0, c0)
  gr.addColorStop(1, c1)
  g.fillStyle = gr
  g.fillRect(x - r, y - r, r * 2, r * 2)
}

function dots(g: G, rnd: Rnd, n: number, x: number, y: number, w: number, h: number, r: number, style: string): void {
  g.fillStyle = style
  for (let i = 0; i < n; i++) {
    g.globalAlpha = 0.3 + rnd() * 0.6
    g.beginPath()
    g.arc(x + rnd() * w, y + rnd() * h, r * (0.5 + rnd()), 0, Math.PI * 2)
    g.fill()
  }
  g.globalAlpha = 1
}

function burst(g: G, rnd: Rnd, cx: number, cy: number, n: number, style: string, squash = 1, scale = 1): void {
  g.strokeStyle = style
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2
    const r0 = 90 + rnd() * 70
    const len = (40 + rnd() * 100) * scale
    g.globalAlpha = (0.16 + rnd() * 0.4) * scale
    g.lineWidth = 1.6 + rnd() * 2.2
    g.beginPath()
    g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * squash)
    g.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len) * squash)
    g.stroke()
  }
  g.globalAlpha = 1
}

function glitter(g: G, rnd: Rnd, n: number, x: number, y0: number, y1: number, a: number, b: number, style: string) {
  g.strokeStyle = style
  for (let i = 0; i < n; i++) {
    const t = rnd()
    const y = y0 + t * t * (y1 - y0)
    const xx = x + (rnd() - 0.5) * 2 * (a + t * b)
    const len = 6 + rnd() * 26
    g.globalAlpha = 0.22 + rnd() * 0.55
    g.lineWidth = 1.4 + t * 2.4
    g.beginPath()
    g.moveTo(xx - len / 2, y)
    g.lineTo(xx + len / 2, y)
    g.stroke()
  }
  g.globalAlpha = 1
}

function palm(g: G, x: number, y: number, lean: number, style: string): void {
  g.strokeStyle = style
  g.lineWidth = 4
  g.beginPath()
  g.moveTo(x, y)
  g.quadraticCurveTo(x + lean * 0.4, y - 26, x + lean, y - 46)
  g.stroke()
  g.lineWidth = 2.6
  for (let k = 0; k < 5; k++) {
    const a = -Math.PI / 2 + (k - 2) * 0.5
    g.beginPath()
    g.moveTo(x + lean, y - 46)
    g.quadraticCurveTo(
      x + lean + Math.cos(a) * 18,
      y - 50 + Math.sin(a) * 18,
      x + lean + Math.cos(a) * 30,
      y - 42 + Math.sin(a) * 30,
    )
    g.stroke()
  }
}

function star(g: G, x: number, y: number, r: number, style: string): void {
  g.strokeStyle = style
  g.lineWidth = 1.6
  g.beginPath()
  g.moveTo(x - r, y)
  g.lineTo(x + r, y)
  g.moveTo(x, y - r)
  g.lineTo(x, y + r)
  g.stroke()
}

function disc(g: G, x: number, y: number, r: number, style: string): void {
  g.fillStyle = style
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fill()
}

/** 双彩虹：主虹 + 外侧副虹（连坐彩蛋 / 海神天际共用）。 */
function rainbow(g: G, cx: number, cy: number, alpha: number): void {
  const bands = ['#e86a5a', '#f0a04a', '#f2d06a', '#7ec87a', '#5aa8d8', '#8a7ad0']
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i < bands.length; i++) {
      g.strokeStyle = bands[i]!
      g.globalAlpha = alpha * (k ? 0.6 : 1)
      g.lineWidth = 9
      g.beginPath()
      g.arc(cx, cy, 560 + k * 54 - i * 9, Math.PI * 1.13, Math.PI * 1.87)
      g.stroke()
    }
  }
  g.globalAlpha = 1
}

/** 前景碎浪白沫边。 */
function foamEdge(g: G, y: number, style: string): void {
  g.fillStyle = style
  g.beginPath()
  g.moveTo(0, 720)
  g.lineTo(0, y)
  for (let x = 0; x <= 960; x += 48) g.quadraticCurveTo(x + 24, y - 16 + Math.sin(x * 0.05) * 10, x + 48, y + 2)
  g.lineTo(960, 720)
  g.closePath()
  g.fill()
}

/** 0 晴日破浪：广角俯瞰碧绿珊瑚湾 + 阳光碎金 + 俯冲双翼扇形白浪。 */
const sceneSunSplash: AlbumScene = (g, rnd, colors) => {
  g.fillStyle = lin(g, 0, 0, 0, 170, [0, '#8fd2ea', 1, '#d8ecea'])
  g.fillRect(0, 0, 960, 170)
  glow(g, 800, 70, 150, 'rgba(255, 224, 150, 0.9)', 'rgba(255, 224, 150, 0)')
  disc(g, 800, 70, 30, '#ffd98a')
  g.fillStyle = lin(g, 0, 170, 0, 720, [0, '#6fd8c8', 0.45, '#2fa8b0', 1, '#14608a'])
  g.fillRect(0, 170, 960, 550)
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 ? 'rgba(16, 110, 100, 0.32)' : 'rgba(30, 140, 120, 0.26)'
    g.beginPath()
    g.ellipse(240 + rnd() * 640, 300 + rnd() * 360, 30 + rnd() * 46, 14 + rnd() * 22, rnd() * 1.2, 0, Math.PI * 2)
    g.fill()
  }
  g.fillStyle = '#f2dfae'
  g.beginPath()
  g.moveTo(0, 170)
  g.lineTo(430, 170)
  g.bezierCurveTo(330, 230, 220, 250, 150, 330)
  g.bezierCurveTo(90, 396, 40, 420, 0, 430)
  g.closePath()
  g.fill()
  g.strokeStyle = 'rgba(255, 255, 255, 0.85)'
  g.lineWidth = 6
  g.beginPath()
  g.moveTo(430, 170)
  g.bezierCurveTo(330, 230, 220, 250, 150, 330)
  g.bezierCurveTo(90, 396, 40, 420, 0, 430)
  g.stroke()
  const palms = [90, 250, 180, 216, 280, 196]
  for (let i = 0; i < palms.length; i += 2) palm(g, palms[i]!, palms[i + 1]!, 6, '#2a5a44')
  glitter(g, rnd, 52, 700, 190, 670, 30, 130, '#ffe6a0')
  g.strokeStyle = '#182848'
  g.lineWidth = 6
  g.beginPath()
  g.moveTo(520, 110)
  g.bezierCurveTo(560, 240, 590, 360, 640, 470)
  g.stroke()
  g.save()
  g.translate(622, 430)
  g.rotate(1.1)
  const train = lin(g, -50, 0, 20, 0, [0, colors[0], 1, colors[1]])
  for (let i = 0; i < 3; i++) {
    g.fillStyle = train
    rr(g, -i * 26 - 12, -9, 24, 14, 5)
    g.fill()
  }
  g.restore()
  for (const dir of [-1, 1] as const) {
    g.fillStyle = 'rgba(250, 252, 255, 0.92)'
    g.beginPath()
    g.moveTo(648, 496)
    g.quadraticCurveTo(648 + dir * 60, 430, 648 + dir * 180, 392)
    for (let k = 0; k < 6; k++) {
      const t = k / 5
      g.arc(648 + dir * (180 - t * 160), 392 + t * 98, 15 - t * 6, 0, Math.PI * 2)
    }
    g.closePath()
    g.fill()
  }
  dots(g, rnd, 26, 500, 340, 300, 140, 3.1, 'rgba(250, 252, 255, 0.9)')
}

/** 1 定格名场面：近景仰拍，车头冲破巨浪迎面扑来 + 闪光灯十字星芒 + 镜头大水珠。 */
const scenePoseMaster: AlbumScene = (g, rnd, colors) => {
  g.fillStyle = lin(g, 0, 0, 0, 320, [0, '#7cc4e8', 1, '#f2cf9a'])
  g.fillRect(0, 0, 960, 320)
  g.fillStyle = lin(g, 500, 100, 900, 720, [0, '#5fc0d8', 0.55, '#2a8aa8', 1, '#175a7c'])
  g.beginPath()
  g.moveTo(960, 720)
  g.lineTo(960, 110)
  g.bezierCurveTo(780, 70, 620, 140, 520, 300)
  g.bezierCurveTo(430, 440, 470, 600, 570, 720)
  g.closePath()
  g.fill()
  g.fillStyle = 'rgba(250, 252, 250, 0.94)'
  g.beginPath()
  g.moveTo(960, 110)
  g.bezierCurveTo(780, 70, 620, 140, 520, 300)
  for (let i = 0; i < 8; i++) {
    const t = i / 7
    g.arc(520 + t * 420, 300 - t * 190 - Math.sin(t * 5) * 14, 16 - t * 5, 0, Math.PI * 2)
  }
  g.closePath()
  g.fill()
  g.strokeStyle = '#182848'
  g.lineWidth = 8
  g.beginPath()
  g.moveTo(60, 240)
  g.lineTo(380, 640)
  g.moveTo(150, 210)
  g.lineTo(560, 620)
  g.stroke()
  g.lineWidth = 4
  for (let i = 0; i < 6; i++) {
    const t = i / 5
    g.beginPath()
    g.moveTo(60 + t * 320, 240 + t * 400)
    g.lineTo(150 + t * 410, 210 + t * 410)
    g.stroke()
  }
  const train = lin(g, -90, 0, 90, 0, [0, colors[0], 1, colors[1]])
  // 车头特写迎面扑来
  g.save()
  g.translate(470, 520)
  g.rotate(0.1)
  g.fillStyle = train
  rr(g, -105, -80, 210, 130, 26)
  g.fill()
  g.fillStyle = '#101934'
  rr(g, -78, -62, 156, 52, 14)
  g.fill()
  g.fillStyle = colors[1]
  g.beginPath()
  g.moveTo(-105, 50)
  g.lineTo(0, 92)
  g.lineTo(105, 50)
  g.closePath()
  g.fill()
  for (const lx of [-64, 64]) glow(g, lx, 24, 26, 'rgba(255, 230, 160, 0.95)', 'rgba(255, 230, 160, 0)')
  g.strokeStyle = '#101934'
  g.lineWidth = 6
  for (const px of [-40, 0, 40]) {
    g.beginPath()
    g.arc(px, -92, 10, 0, Math.PI * 2)
    g.stroke()
    g.beginPath()
    g.moveTo(px - 8, -86)
    g.lineTo(px - 20, -116)
    g.moveTo(px + 8, -86)
    g.lineTo(px + 20, -116)
    g.stroke()
  }
  g.restore()
  // 闪光灯十字星芒
  glow(g, 780, 150, 120, 'rgba(255, 255, 255, 0.95)', 'rgba(255, 240, 200, 0)')
  g.strokeStyle = 'rgba(255, 255, 255, 0.95)'
  g.lineWidth = 4
  g.beginPath()
  g.moveTo(684, 150)
  g.lineTo(876, 150)
  g.moveTo(780, 54)
  g.lineTo(780, 246)
  g.stroke()
  star(g, 780, 150, 40, 'rgba(255, 255, 255, 0.9)')
  burst(g, rnd, 470, 500, 16, 'rgba(255, 255, 255, 0.6)')
  droplet(g, 92, 610, 46, 0.85)
  droplet(g, 878, 560, 34, 0.8)
  droplet(g, 140, 120, 26, 0.7)
  droplet(g, 828, 664, 20, 0.6)
}

/** 2 荧光夜海：弯月星空 + 纯冰青蓝眼泪海岸线 + 远处暖橘椰影灯火。 */
const sceneNightTears: AlbumScene = (g, rnd) => {
  g.fillStyle = lin(g, 0, 0, 0, 430, [0, '#050d22', 1, '#10263e'])
  g.fillRect(0, 0, 960, 430)
  disc(g, 750, 110, 34, '#e8f0fa')
  disc(g, 764, 102, 30, '#0a1830')
  dots(g, rnd, 70, 0, 0, 960, 360, 1.4, '#dff4f8')
  g.fillStyle = '#040a18'
  g.beginPath()
  g.moveTo(540, 430)
  g.quadraticCurveTo(660, 386, 780, 404)
  g.quadraticCurveTo(880, 416, 960, 400)
  g.lineTo(960, 430)
  g.closePath()
  g.fill()
  palm(g, 680, 402, -12, '#040a18')
  palm(g, 820, 410, 10, '#040a18')
  for (let i = 0; i < 6; i++)
    glow(g, 580 + rnd() * 360, 408 + rnd() * 16, 16, 'rgba(255, 154, 74, 0.9)', 'rgba(255, 154, 74, 0)')
  g.fillStyle = lin(g, 0, 430, 0, 720, [0, '#0d2438', 1, '#06121f'])
  g.fillRect(0, 430, 960, 290)
  g.fillStyle = '#0a1e30'
  g.beginPath()
  g.moveTo(0, 720)
  g.lineTo(0, 560)
  g.bezierCurveTo(220, 520, 420, 560, 620, 500)
  g.bezierCurveTo(760, 462, 880, 470, 960, 448)
  g.lineTo(960, 720)
  g.closePath()
  g.fill()
  // 冰青发光浪缘（三层柔光，绝不发紫）
  const layers = [12, 0.16, 6, 0.4, 2.2, 0.9]
  for (let i = 0; i < layers.length; i += 2) {
    g.strokeStyle = `rgba(126, 247, 255, ${layers[i + 1]!})`
    g.lineWidth = layers[i]!
    g.beginPath()
    g.moveTo(0, 560)
    g.bezierCurveTo(220, 520, 420, 560, 620, 500)
    g.bezierCurveTo(760, 462, 880, 470, 960, 448)
    g.stroke()
  }
  for (let i = 0; i < 64; i++) {
    const t = rnd()
    const x = t * 960
    const y = 560 - t * 110 + Math.sin(t * 7) * 22 + rnd() * 60
    const c = rnd() > 0.5 ? 'rgba(126, 247, 255, 0.9)' : 'rgba(36, 240, 232, 0.85)'
    glow(g, x, y, 5 + rnd() * 12, c, 'rgba(36, 240, 232, 0)')
  }
  foamEdge(g, 680, 'rgba(8, 18, 30, 0.9)')
  dots(g, rnd, 24, 0, 672, 960, 40, 1.7, '#7ef7ff')
}

/** 3 海神双浪：天际双彩虹 + 左右冲天海啸水墙 + 列车破浪冲出浪洞。 */
const sceneTsunami: AlbumScene = (g, rnd, colors) => {
  g.fillStyle = lin(g, 0, 0, 0, 420, [0, '#7cc4e8', 1, '#f2cf9a'])
  g.fillRect(0, 0, 960, 420)
  rainbow(g, 480, 780, 0.3)
  g.fillStyle = lin(g, 0, 420, 0, 720, [0, '#1c6a8a', 1, '#0e3a56'])
  g.fillRect(0, 420, 960, 300)
  for (const dir of [-1, 1] as const) {
    g.save()
    if (dir === 1) {
      g.translate(960, 0)
      g.scale(-1, 1)
    }
    g.fillStyle = lin(g, 0, 140, 320, 720, [0, '#5fc0d8', 0.5, '#2a8aa8', 1, '#124a68'])
    g.beginPath()
    g.moveTo(0, 720)
    g.lineTo(0, 230)
    g.bezierCurveTo(50, 130, 170, 120, 235, 210)
    g.bezierCurveTo(290, 290, 250, 420, 305, 520)
    g.bezierCurveTo(345, 600, 310, 680, 370, 720)
    g.closePath()
    g.fill()
    g.fillStyle = 'rgba(250, 252, 250, 0.94)'
    g.beginPath()
    g.moveTo(0, 230)
    g.bezierCurveTo(50, 130, 170, 120, 235, 210)
    for (let i = 0; i < 7; i++) {
      const t = i / 6
      g.arc(235 - t * 220, 210 - t * 80 - Math.sin(t * 6) * 12, 15 - t * 5, 0, Math.PI * 2)
    }
    g.closePath()
    g.fill()
    g.restore()
  }
  glow(g, 480, 480, 260, 'rgba(4, 14, 26, 0.75)', 'rgba(4, 14, 26, 0)')
  g.save()
  g.translate(480, 510)
  g.fillStyle = lin(g, -70, 0, 70, 0, [0, colors[0], 1, colors[1]])
  rr(g, -70, -46, 140, 84, 18)
  g.fill()
  g.fillStyle = '#101934'
  rr(g, -50, -34, 100, 34, 10)
  g.fill()
  glow(g, 0, 22, 40, 'rgba(255, 230, 160, 0.95)', 'rgba(255, 230, 160, 0)')
  g.restore()
  dots(g, rnd, 30, 360, 420, 240, 180, 4.5, 'rgba(250, 252, 255, 0.9)')
  burst(g, rnd, 480, 510, 18, 'rgba(255, 255, 255, 0.55)', 0.7)
}

/** 4 浪尖封神：第一视角穿梭 3 道透视黄金能量环 + 放射速度线。 */
const sceneRankS: AlbumScene = (g, rnd) => {
  const bg = g.createRadialGradient(480, 330, 30, 480, 330, 640)
  bg.addColorStop(0, '#14485a')
  bg.addColorStop(0.55, '#0c2c3e')
  bg.addColorStop(1, '#061622')
  g.fillStyle = bg
  g.fillRect(0, 0, 960, 720)
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2 + rnd() * 0.1
    const r0 = 70 + rnd() * 120
    const r1 = r0 + 180 + rnd() * 260
    g.strokeStyle = i % 3 === 0 ? 'rgba(255, 230, 160, 0.5)' : 'rgba(126, 247, 255, 0.3)'
    g.globalAlpha = 0.2 + rnd() * 0.5
    g.lineWidth = 1.2 + rnd() * 2.6
    g.beginPath()
    g.moveTo(480 + Math.cos(a) * r0, 330 + Math.sin(a) * r0 * 0.78)
    g.lineTo(480 + Math.cos(a) * r1, 330 + Math.sin(a) * r1 * 0.78)
    g.stroke()
  }
  g.globalAlpha = 1
  g.strokeStyle = 'rgba(207, 161, 74, 0.8)'
  g.lineWidth = 6
  g.beginPath()
  g.moveTo(150, 720)
  g.lineTo(452, 344)
  g.moveTo(810, 720)
  g.lineTo(508, 344)
  g.stroke()
  const rings = [338, 96, 72, 398, 198, 148, 486, 336, 252]
  const passes = [20, 'rgba(240, 208, 96, 0.22)', 0, 8, '#f0d060', 0, 2.6, '#ffe6a0', 7]
  for (let i = 0; i < rings.length; i += 3) {
    for (let j = 0; j < passes.length; j += 3) {
      const dr = passes[j + 2] as number
      g.strokeStyle = passes[j + 1] as string
      g.lineWidth = passes[j] as number
      g.beginPath()
      g.ellipse(480, rings[i]!, rings[i + 1]! - dr, rings[i + 2]! - dr * 0.85, 0, 0, Math.PI * 2)
      g.stroke()
    }
  }
  g.fillStyle = '#ffe6a0'
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2
    const ring = [96, 198, 336][Math.floor(rnd() * 3)]!
    const cy = ring === 96 ? 338 : ring === 198 ? 398 : 486
    g.globalAlpha = 0.4 + rnd() * 0.6
    g.beginPath()
    g.arc(480 + Math.cos(a) * ring, cy + Math.sin(a) * ring * 0.75, 1.2 + rnd() * 2.6, 0, Math.PI * 2)
    g.fill()
  }
  g.globalAlpha = 1
}

/** 5 鎏金传说：紫红金落日 + 鎏金巨浪 + 金龙列车腾跃浪尖剪影 + 金箔星点。 */
const scenePrestige: AlbumScene = (g, rnd) => {
  g.fillStyle = lin(g, 0, 0, 0, 440, [0, '#2a1030', 0.4, '#7a2440', 0.74, '#d85a2a', 1, '#f2c25a'])
  g.fillRect(0, 0, 960, 440)
  glow(g, 480, 400, 300, 'rgba(255, 214, 120, 0.8)', 'rgba(255, 190, 90, 0)')
  disc(g, 480, 400, 62, '#ffd98a')
  for (let i = 0; i < 46; i++) {
    const s = 1.6 + rnd() * 3.4
    g.save()
    g.translate(rnd() * 960, rnd() * 330)
    g.rotate(rnd() * Math.PI)
    g.fillStyle = rnd() > 0.4 ? '#f0d060' : '#ffe6a0'
    g.globalAlpha = 0.3 + rnd() * 0.6
    g.fillRect(-s / 2, -s / 2, s, s * 0.62)
    g.restore()
  }
  g.globalAlpha = 1
  g.fillStyle = lin(g, 0, 440, 0, 720, [0, '#d89a3a', 0.5, '#b06a24', 1, '#7a4418'])
  g.fillRect(0, 440, 960, 280)
  glitter(g, rnd, 40, 480, 450, 700, 40, 200, '#ffe6a0')
  g.fillStyle = lin(g, 560, 320, 880, 720, [0, '#f2c25a', 0.55, '#d8922e', 1, '#9a5c1a'])
  g.beginPath()
  g.moveTo(480, 720)
  g.bezierCurveTo(520, 540, 550, 440, 640, 370)
  g.bezierCurveTo(710, 316, 810, 312, 862, 366)
  g.bezierCurveTo(900, 404, 892, 462, 850, 486)
  g.bezierCurveTo(826, 498, 804, 490, 798, 470)
  g.bezierCurveTo(840, 462, 850, 424, 824, 400)
  g.bezierCurveTo(786, 366, 716, 380, 680, 432)
  g.bezierCurveTo(646, 484, 668, 580, 730, 636)
  g.bezierCurveTo(792, 690, 884, 700, 960, 686)
  g.lineTo(960, 720)
  g.closePath()
  g.fill()
  g.strokeStyle = 'rgba(255, 230, 160, 0.9)'
  g.lineWidth = 4
  g.beginPath()
  g.moveTo(640, 370)
  g.bezierCurveTo(710, 316, 810, 312, 862, 366)
  g.stroke()
  g.fillStyle = 'rgba(255, 244, 214, 0.9)'
  for (let i = 0; i < 8; i++) {
    const t = i / 7
    g.beginPath()
    g.arc(640 + t * 220, 370 - t * 4 - Math.sin(t * 4) * 10, 11 - t * 4, 0, Math.PI * 2)
    g.fill()
  }
  // 金龙列车腾跃浪尖剪影
  g.save()
  g.translate(618, 306)
  g.rotate(-0.42)
  g.fillStyle = '#1a1030'
  g.strokeStyle = '#f0d060'
  g.lineWidth = 2.6
  for (let i = 0; i < 3; i++) {
    rr(g, -i * 40 - 18, i * i * 5 - 13, 36, 21, 7)
    g.fill()
    g.stroke()
  }
  g.beginPath()
  g.moveTo(16, -13)
  g.quadraticCurveTo(26, -30, 38, -32)
  g.moveTo(18, -8)
  g.quadraticCurveTo(34, -14, 44, -8)
  g.stroke()
  g.fillStyle = '#ffe6a0'
  g.beginPath()
  g.arc(10, -4, 2.6, 0, Math.PI * 2)
  g.fill()
  g.restore()
}

const ALBUM_SCENES: Readonly<Record<string, AlbumScene>> = {
  'sun-splash': sceneSunSplash,
  'pose-master': scenePoseMaster,
  'night-tears': sceneNightTears,
  tsunami: sceneTsunami,
  'rank-s': sceneRankS,
  prestige: scenePrestige,
}

/** 图鉴 / 照片亭格子的纯净全幅插画（文字标签由 DOM / drawWallCell 另行叠加）。 */
export function renderAlbumThumb(
  slot: number,
  photo: CoasterPhotoMeta | null,
  w = 240,
  h = 180,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d')
  if (!g) return null
  const id = ALBUM_SLOTS[slot]?.id ?? 'sun-splash'
  const skin = skinOf(id === 'prestige' ? 'dragon' : (photo?.skin ?? 'coral'))
  const rnd = lcg(0xa1b + slot * 97)
  g.save()
  g.scale(w / 960, h / 720)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  const scene = ALBUM_SCENES[id] ?? sceneSunSplash
  scene(g, rnd, skin.colors)
  g.restore()
  return canvas
}

// ── 1080×1350 拍立得大片 ───────────────────────────────────────────────

/** 真实感水珠：球面渐变 + 高光点 + 折射弧边。 */
function droplet(g: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number): void {
  g.save()
  g.globalAlpha = alpha * 0.72
  const body = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.08, x, y, r)
  body.addColorStop(0, 'rgba(255, 255, 255, 0.52)')
  body.addColorStop(0.55, 'rgba(215, 245, 255, 0.06)')
  body.addColorStop(0.92, 'rgba(205, 242, 255, 0.22)')
  body.addColorStop(1, 'rgba(255, 255, 255, 0.58)')
  g.fillStyle = body
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fill()
  g.strokeStyle = 'rgba(255, 255, 255, 0.72)'
  g.lineWidth = Math.max(1, r * 0.08)
  g.beginPath()
  g.arc(x, y, r * 0.88, Math.PI * 0.16, Math.PI * 0.58)
  g.stroke()
  g.fillStyle = 'rgba(255, 255, 255, 0.96)'
  g.beginPath()
  g.ellipse(x - r * 0.34, y - r * 0.4, r * 0.19, r * 0.12, -0.55, 0, Math.PI * 2)
  g.fill()
  g.restore()
}

/** 朱砂 / 烫金斜盖评级印章。 */
function rankStamp(g: CanvasRenderingContext2D, cx: number, cy: number, rank: string, color: string): void {
  g.save()
  g.translate(cx, cy)
  g.rotate(-0.2)
  g.globalAlpha = 0.92
  g.strokeStyle = color
  g.lineWidth = 5
  g.beginPath()
  g.arc(0, 0, 72, 0, Math.PI * 2)
  g.stroke()
  g.lineWidth = 2
  g.beginPath()
  g.arc(0, 0, 62, 0, Math.PI * 2)
  g.stroke()
  g.fillStyle = color
  g.font = `800 ${rank.length > 2 ? 46 : 56}px ${NUM}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(rank, 0, -8)
  g.font = `600 17px ${SANS}`
  tracked(g, '踏浪评级', 0, 34, 4)
  g.textBaseline = 'alphabetic'
  g.restore()
}

interface FramePal {
  ink: string
  muted: string
  accent: string
  stamp: string
  rule: string
}

function framePal(id: string): FramePal {
  switch (id) {
    case 'sunset':
      return {
        ink: C.cream,
        muted: 'rgba(247, 237, 213, 0.6)',
        accent: C.filmHi,
        stamp: C.filmHi,
        rule: 'rgba(255, 122, 60, 0.5)',
      }
    case 'nightsea':
      return {
        ink: '#dff4f8',
        muted: 'rgba(223, 244, 248, 0.58)',
        accent: C.ice,
        stamp: C.iceDeep,
        rule: 'rgba(126, 247, 255, 0.4)',
      }
    case 'goldssr':
      return {
        ink: C.cream,
        muted: 'rgba(247, 237, 213, 0.6)',
        accent: C.brassHi,
        stamp: C.brassHi,
        rule: 'rgba(240, 208, 96, 0.55)',
      }
    default:
      return {ink: C.navy, muted: 'rgba(28, 43, 85, 0.6)', accent: C.red, stamp: C.red, rule: 'rgba(28, 43, 85, 0.3)'}
  }
}

/** 相框底：四种差异极大的纪念相纸。 */
function drawFrameBase(g: CanvasRenderingContext2D, id: string, seed: number): void {
  const rnd = lcg(seed)
  if (id === 'sunset') {
    g.fillStyle = C.film
    g.fillRect(0, 0, W, H)
    // 胶片齿孔（两侧）
    for (const x of [20, W - 44]) {
      for (let y = 40; y < H - 40; y += 64) {
        g.fillStyle = '#0d0a08'
        rr(g, x, y, 24, 34, 6)
        g.fill()
      }
    }
    // 荧光橘胶片编号与边字
    g.fillStyle = C.filmHi
    g.font = `700 22px ${CAPS}`
    g.textAlign = 'left'
    g.fillText('MLD 120', 60, H - 26)
    g.textAlign = 'right'
    g.fillText('PACIFIC BREAKER · No.07A', W - 60, H - 26)
  } else if (id === 'nightsea') {
    g.fillStyle = C.nightsea
    g.fillRect(0, 0, W, H)
    // 冰青蓝眼泪星点边框
    for (let i = 0; i < 150; i++) {
      const edge = Math.floor(rnd() * 4)
      const t = rnd()
      const x = edge === 0 ? t * W : edge === 1 ? t * W : edge === 2 ? 8 + rnd() * 46 : W - 54 + rnd() * 46
      const y = edge === 0 ? 8 + rnd() * 46 : edge === 1 ? H - 54 + rnd() * 46 : t * H
      const r = 0.8 + rnd() * 2.4
      g.fillStyle = rnd() > 0.5 ? C.ice : C.iceDeep
      g.globalAlpha = 0.2 + rnd() * 0.65
      g.beginPath()
      g.arc(x, y, r, 0, Math.PI * 2)
      g.fill()
    }
    g.globalAlpha = 1
  } else if (id === 'goldssr') {
    g.fillStyle = C.velvet
    g.fillRect(0, 0, W, H)
    // 丝绒肌理
    g.fillStyle = 'rgba(255, 255, 255, 0.02)'
    for (let i = 0; i < 420; i++) g.fillRect(rnd() * W, rnd() * H, 2, 2)
    // 双层黄铜烫金浮雕花框
    g.strokeStyle = C.brass
    g.lineWidth = 7
    rr(g, 26, 26, W - 52, H - 52, 18)
    g.stroke()
    g.strokeStyle = C.brassHi
    g.lineWidth = 2
    rr(g, 40, 40, W - 80, H - 80, 12)
    g.stroke()
    // 四角铆钉
    const rivets = [46, 46, W - 46, 46, 46, H - 46, W - 46, H - 46]
    for (let i = 0; i < rivets.length; i += 2) {
      const x = rivets[i]!
      const y = rivets[i + 1]!
      const rivet = g.createRadialGradient(x - 3, y - 3, 1, x, y, 12)
      rivet.addColorStop(0, '#ffe9a8')
      rivet.addColorStop(0.6, C.brass)
      rivet.addColorStop(1, '#7a5a20')
      g.fillStyle = rivet
      g.beginPath()
      g.arc(x, y, 11, 0, Math.PI * 2)
      g.fill()
    }
  } else {
    // 南洋复古票根：暖米白厚相纸 + 两侧半圆缺口
    g.fillStyle = C.cream
    rr(g, 0, 0, W, H, 26)
    g.fill()
    g.save()
    g.globalCompositeOperation = 'destination-out'
    for (const x of [0, W]) {
      g.beginPath()
      g.arc(x, STUB_Y, 36, 0, Math.PI * 2)
      g.fill()
    }
    g.restore()
    // 纸纹
    g.fillStyle = 'rgba(28, 43, 85, 0.03)'
    for (let i = 0; i < 380; i++) g.fillRect(rnd() * W, rnd() * H, 2, 2)
    // 波利尼西亚三角纹压印（上下边 + 票根分割线）
    g.fillStyle = 'rgba(28, 43, 85, 0.12)'
    for (let x = 60; x < W - 60; x += 40) {
      g.beginPath()
      g.moveTo(x, 44)
      g.lineTo(x + 20, 24)
      g.lineTo(x + 40, 44)
      g.moveTo(x, H - 24)
      g.lineTo(x + 20, H - 44)
      g.lineTo(x + 40, H - 24)
      g.fill()
    }
    g.strokeStyle = 'rgba(28, 43, 85, 0.34)'
    g.lineWidth = 2
    g.setLineDash([10, 8])
    g.beginPath()
    g.moveTo(56, STUB_Y)
    g.lineTo(W - 56, STUB_Y)
    g.stroke()
    g.setLineDash([])
  }
}

/** 照片区叠层：暗角 + 水珠 + 姿态短签 + 评级印章 +（胶片）漏光。 */
function drawPhotoOverlays(g: CanvasRenderingContext2D, d: PostcardData, pal: FramePal, seed: number): void {
  const rnd = lcg(seed ^ 0x5eed)
  const {x, y, w, h} = PHOTO
  // 极微暗角
  const vig = g.createRadialGradient(x + w / 2, y + h / 2, h * 0.36, x + w / 2, y + h / 2, h * 0.86)
  vig.addColorStop(0, 'rgba(8, 10, 20, 0)')
  vig.addColorStop(1, 'rgba(8, 10, 20, 0.3)')
  g.fillStyle = vig
  g.fillRect(x, y, w, h)
  // 落日胶片漏光
  if (d.frame === 'sunset') {
    const leak = g.createRadialGradient(x + w * 0.92, y + h * 0.1, 10, x + w * 0.92, y + h * 0.1, w * 0.6)
    leak.addColorStop(0, 'rgba(255, 150, 60, 0.4)')
    leak.addColorStop(0.5, 'rgba(255, 110, 50, 0.14)')
    leak.addColorStop(1, 'rgba(255, 110, 50, 0)')
    g.fillStyle = leak
    g.fillRect(x, y, w, h)
  }
  // 角落清透水珠（精致小径点缀，不显脏块）
  droplet(g, x + 54 + rnd() * 44, y + h - 54 - rnd() * 34, 13 + rnd() * 6, 0.78)
  droplet(g, x + w - 82 - rnd() * 50, y + h - 86 - rnd() * 46, 11 + rnd() * 5, 0.72)
  droplet(g, x + 114 + rnd() * 60, y + h - 32 - rnd() * 20, 7 + rnd() * 4, 0.65)
  droplet(g, x + w - 54 - rnd() * 34, y + 150 + rnd() * 70, 9 + rnd() * 4, 0.58)
  // 右上评级印章（姿态短签移到票根副标题，照片画面保持纯净大片感）
  rankStamp(g, x + w - 104, y + 116, d.result.rank, pal.stamp)
}

/** 单词转 32 位整数（明信片构图抖动种子用）。 */
function hashWord(w: string): number {
  let h = 2166136261
  for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619)
  return h >>> 0
}

function drawStub(g: CanvasRenderingContext2D, d: PostcardData, pal: FramePal): void {
  const r = d.result
  const badge = titleName(d.title)
  g.textAlign = 'left'
  g.fillStyle = pal.ink
  g.font = `700 52px ${SANS}`
  const title = '笑满天 · 破浪过山车'
  g.fillText(title, 100, 928)
  if (badge) {
    const tw = g.measureText(title).width
    g.font = `600 26px ${SANS}`
    const bw = g.measureText(badge).width
    const bx = 100 + tw + 28
    g.strokeStyle = pal.accent
    g.lineWidth = 2
    rr(g, bx, 892, bw + 36, 46, 23)
    g.stroke()
    g.fillStyle = pal.accent
    g.fillText(badge, bx + 18, 925)
  }
  // 副标题：姿态名 · 定格瞬间 · 涂装，金色细点分隔
  const segs = [
    ...r.poseTitle
      .split('·')
      .map(s => s.trim())
      .filter(Boolean),
    skinOf(d.skin).name,
  ]
  g.font = `600 26px ${SANS}`
  g.textAlign = 'left'
  let sx = 100
  for (let i = 0; i < segs.length; i++) {
    g.fillStyle = pal.muted
    g.fillText(segs[i]!, sx, 972)
    sx += g.measureText(segs[i]!).width
    if (i < segs.length - 1) {
      g.fillStyle = C.brass
      g.beginPath()
      g.arc(sx + 17, 963, 3.2, 0, Math.PI * 2)
      g.fill()
      sx += 34
    }
  }
  // 三个硬核数据位（左中右三轴均衡）
  const stats: readonly (readonly [string, string, string])[] = [
    ['极速', String(Math.round(r.maxSpeedKmh)), 'KM/H'],
    ['峰值', r.maxG.toFixed(1), 'G'],
    ['浪王榜', `#${r.boardRank}`, ''],
  ]
  for (let i = 0; i < stats.length; i++) {
    const [label, value, unit] = stats[i]!
    const cx = 180 + i * 360
    g.textAlign = 'center'
    g.fillStyle = pal.muted
    g.font = `500 26px ${SANS}`
    tracked(g, label, cx, 1032, 8)
    g.fillStyle = pal.ink
    g.font = `800 84px ${NUM}`
    const vw = g.measureText(value).width
    g.font = `700 30px ${NUM}`
    const uw = unit ? g.measureText(unit).width + 12 : 0
    const x0 = cx - (vw + uw) / 2
    g.textAlign = 'left'
    g.font = `800 84px ${NUM}`
    g.fillText(value, x0, 1130)
    if (unit) {
      g.font = `700 30px ${NUM}`
      g.fillStyle = pal.muted
      g.fillText(unit, x0 + vw + 12, 1130)
    }
  }
  // 分割细线
  g.strokeStyle = pal.rule
  g.lineWidth = 1.6
  g.beginPath()
  g.moveTo(100, 1192)
  g.lineTo(W - 100, 1192)
  g.stroke()
  // 烫金相框典藏印（SS/SSS 印 SSR 典藏，其余评级印鎏金典藏，避免与低评级章语义冲突）
  if (d.frame === 'goldssr') {
    const stampLabel = d.result.rank === 'SSS' || d.result.rank === 'SS' ? 'SSR 典藏' : '鎏金典藏'
    g.save()
    g.translate(W - 196, 1234)
    g.rotate(-0.07)
    g.strokeStyle = C.brassHi
    g.lineWidth = 3
    rr(g, -92, -30, 184, 60, 10)
    g.stroke()
    g.lineWidth = 1.4
    rr(g, -84, -22, 168, 44, 7)
    g.stroke()
    g.fillStyle = C.brassHi
    g.font = `800 32px ${SANS}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    tracked(g, stampLabel, 0, 2, 6)
    g.textBaseline = 'alphabetic'
    g.restore()
  }
  // 底部微字防伪（严格留在 goldssr y=1300 内框之内）
  g.fillStyle = pal.muted
  g.font = `500 21px ${CAPS}`
  g.textAlign = d.frame === 'goldssr' ? 'left' : 'center'
  const antiText = `#MLD-${antiFakeCode(d)} · ${dateText(d)} · 桂林OL 兴安笑满天南太平洋区`
  if (d.frame === 'goldssr') g.fillText(antiText, 100, 1252)
  else tracked(g, antiText, W / 2, 1268, 2)
}

/**
 * 渲染 1080×1350 破浪拍立得纪念大片。
 * data.live 有实时抓帧就用实拍，否则手绘电影级破浪插画。Node 返回 null。
 */
export function renderPostcardCanvas(d: PostcardData): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d')
  if (!g) return null
  const frame = frameOf(d.frame).id
  const seed = (d.result.score * 2654435761 + hashWord(d.result.word) * 97 + 0xc0a57) >>> 0
  drawFrameBase(g, frame, seed)
  // 照片区
  const {x, y, w, h} = PHOTO
  g.save()
  rr(g, x, y, w, h, 10)
  g.clip()
  if (d.live) {
    const scale = Math.max(w / d.live.width, h / d.live.height)
    const dw = d.live.width * scale
    const dh = d.live.height * scale
    g.drawImage(d.live, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  } else {
    const skin = skinOf(d.skin)
    g.translate(x, y)
    drawSurfScene(g, w, h, {
      night: d.night ?? 0,
      colors: skin.colors,
      doubleRainbow: d.doubleRainbow ?? false,
      goldenWave: d.goldenWave ?? false,
      speed: Math.min(1, d.result.maxSpeedKmh / 110),
      pose: d.result.poseKind,
      seed,
      dragon: d.skin === 'dragon',
    })
  }
  g.restore()
  // 照片内框
  const pal = framePal(frame)
  g.strokeStyle = pal.rule
  g.lineWidth = frame === 'goldssr' ? 3 : 2
  rr(g, x, y, w, h, 10)
  g.stroke()
  drawPhotoOverlays(g, d, pal, seed)
  drawStub(g, d, pal)
  return canvas
}

// ── 保存与战报 ─────────────────────────────────────────────────────────

/** 触发浏览器下载 PNG；Node / 失败返回 false。 */
export function downloadPostcard(canvas: HTMLCanvasElement | null, filename = '笑满天-破浪过山车.png'): boolean {
  if (!canvas || typeof document === 'undefined') return false
  try {
    const a = document.createElement('a')
    a.href = canvas.toDataURL('image/png')
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    return true
  } catch {
    return false
  }
}

/** 一句自然不尬的炫耀战报（零 DOM，Node 可测）。 */
export function buildShareCaption(d: PostcardData): string {
  const r = d.result
  const pose = POSE_SHORT[r.poseKind] ?? '破浪定格'
  const skin = skinOf(d.skin)
  const parts = [
    `在桂林OL兴安笑满天冲了破浪过山车！${Math.round(r.maxSpeedKmh)} km/h ${r.maxG.toFixed(1)}G 拿下 ${r.rank} ${pose}，排今日浪王第 ${r.boardRank} 名`,
  ]
  if (skin.cost > 0) parts.push(`，坐的还是「${skin.name}」涂装`)
  const badge = titleName(d.title)
  if (badge) parts.push(`，人称「${badge}」`)
  parts.push(r.gapText ? `。${r.gapText}，敢来冲吗？` : '。敢来冲吗？')
  return parts.join('')
}

/** 复制战报到剪贴板并返回文本；无剪贴板 API 时只返回文本，绝不抛。 */
export function copyShareCaption(d: PostcardData): string {
  const text = buildShareCaption(d)
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {})
  }
  return text
}

// ── 照片亭 6 屏动态墙 ──────────────────────────────────────────────────

export interface KioskWallRect {
  /** 屏墙中心（园区世界系）。 */
  readonly x: number
  readonly y: number
  readonly z: number
  /** 朝向（绕 Y，局部 +z 为墙面法线）。 */
  readonly yaw: number
  readonly w: number
  readonly h: number
}

export interface KioskWall {
  readonly mesh: THREE.Mesh
  /** 图鉴 / 照片变化时重绘 6 格（状态没变不重绘）。 */
  setAlbum(album: readonly boolean[], photos: readonly CoasterPhotoMeta[]): void
  /** 每帧传玩家位置：18 m 内才 visible（平时 0 DC）。 */
  update(playerX: number, playerZ: number): void
  dispose(): void
}

const WALL_TEX_W = 512
const WALL_TEX_H = 640
const KIOSK_NEAR_M = 18

function drawWallCell(g: CanvasRenderingContext2D, i: number, lit: boolean, photo: CoasterPhotoMeta | null): void {
  const cw = WALL_TEX_W / 2
  const ch = WALL_TEX_H / 3
  const x = (i % 2) * cw
  const y = Math.floor(i / 2) * ch
  g.save()
  g.beginPath()
  g.rect(x + 5, y + 5, cw - 10, ch - 10)
  g.clip()
  if (lit) {
    const thumb = renderAlbumThumb(i, photo, cw - 10, ch - 10)
    if (thumb) g.drawImage(thumb, x + 5, y + 5)
    // 底部居中景名条（深蓝渐变，左右留足 16px）
    const barH = 32
    const barY = y + ch - 5 - barH
    const grad = g.createLinearGradient(0, barY, 0, y + ch - 5)
    grad.addColorStop(0, 'rgba(16, 25, 52, 0)')
    grad.addColorStop(1, 'rgba(16, 25, 52, 0.88)')
    g.fillStyle = grad
    g.fillRect(x + 5, barY, cw - 10, barH)
    g.fillStyle = C.cream
    g.font = `600 17px ${SANS}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(ALBUM_SLOTS[i]?.name ?? '', x + cw / 2, barY + barH / 2 + 2, cw - 32)
    g.textBaseline = 'alphabetic'
    // 暖金内框
    g.strokeStyle = C.brass
    g.lineWidth = 3
    g.strokeRect(x + 7, y + 7, cw - 14, ch - 14)
  } else {
    // 复古南洋海浪底纹 + 景名
    g.fillStyle = '#12283e'
    g.fillRect(x + 5, y + 5, cw - 10, ch - 10)
    g.strokeStyle = 'rgba(126, 200, 220, 0.2)'
    g.lineWidth = 2
    for (let k = 0; k < 5; k++) {
      const y0 = y + 40 + k * 34
      g.beginPath()
      g.moveTo(x + 14, y0)
      for (let px = x + 14; px < x + cw - 14; px += 28) {
        g.quadraticCurveTo(px + 14, y0 + (k % 2 ? 9 : -9), px + 28, y0)
      }
      g.stroke()
    }
    g.fillStyle = 'rgba(223, 244, 248, 0.7)'
    g.font = `600 21px ${SANS}`
    g.textAlign = 'center'
    g.fillText(ALBUM_SLOTS[i]?.name ?? '', x + cw / 2, y + ch / 2 + 6)
    // 锁形小像（24 网格笔法放大）
    const lx = x + cw / 2
    const ly = y + ch / 2 - 34
    g.strokeStyle = 'rgba(207, 161, 74, 0.85)'
    g.lineWidth = 2.6
    g.lineCap = 'round'
    rr(g, lx - 11, ly - 4, 22, 16, 3)
    g.stroke()
    g.beginPath()
    g.arc(lx, ly - 6, 7, Math.PI, 0)
    g.stroke()
  }
  g.restore()
}

/**
 * 照片亭 6 屏动态 CanvasTexture 墙：一块 PlaneGeometry（2 三角面 1 DC），
 * 贴在屏墙面前 0.008 m；玩家 18 m 外 visible = false（0 DC）。Node 返回 null。
 */
export function createKioskWallMesh(wallRect: KioskWallRect): KioskWall | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = WALL_TEX_W
  canvas.height = WALL_TEX_H
  const g = canvas.getContext('2d')
  if (!g) return null
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 2
  const material = new THREE.MeshBasicMaterial({map: texture, toneMapped: false})
  const geometry = new THREE.PlaneGeometry(wallRect.w, wallRect.h)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'pacific.coaster-kiosk-wall'
  const nx = Math.sin(wallRect.yaw)
  const nz = Math.cos(wallRect.yaw)
  mesh.position.set(wallRect.x + nx * 0.008, wallRect.y, wallRect.z + nz * 0.008)
  mesh.rotation.y = wallRect.yaw
  mesh.updateMatrix()
  mesh.visible = false
  let lastKey = ''
  const redraw = (album: readonly boolean[], photos: readonly CoasterPhotoMeta[]): void => {
    g.fillStyle = '#0a1420'
    g.fillRect(0, 0, WALL_TEX_W, WALL_TEX_H)
    for (let i = 0; i < 6; i++) drawWallCell(g, i, album[i] === true, photos[i] ?? null)
    texture.needsUpdate = true
  }
  redraw([], [])
  return {
    mesh,
    setAlbum(album, photos) {
      const key = `${album.map(b => (b ? 1 : 0)).join('')}|${photos.map(p => `${p.run}:${p.score}:${p.rank}`).join(',')}`
      if (key === lastKey) return
      lastKey = key
      redraw(album, photos)
    },
    update(playerX, playerZ) {
      mesh.visible = Math.hypot(playerX - wallRect.x, playerZ - wallRect.z) <= KIOSK_NEAR_M
    },
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      texture.dispose()
    },
  }
}
