/**
 * 蹦极跳 `pacific.bungee` 典藏纪念海报生成器（L2 · Canvas 2D，零 THREE / DOM 事件）。
 *
 * - captureWebglFrame：安全抓页面最大画布的中心裁切帧（760×640），9 点采样拒收黑帧 / 空帧。
 * - renderBungeePoster：900×1200（3:4）三套高定版式 —— 南洋明信片 / 桂林珐琅邮票 / 黑金战神典藏；
 *   无实拍帧时手绘「64° 前倾四色图腾塔 × 喀斯特峰林 × 熔金火环俯冲 × 碧湖金冠」
 *   浮世绘 × 国家公园丝网印刷旅行版画风插画，日 / 夜双构图。
 * - 全部随机走 serial 确定性流（同编号同画，可复现），色板只取珐琅灯牌令牌同值。
 */
import {strokeMldIcon} from '../../../brand/icons.ts'
import {bungeeTier, type BungeeFrameId} from './constants.ts'
import type {BungeeRunSummary} from './gameplay.ts'

export interface PosterInput {
  readonly summary: BungeeRunSummary
  readonly rankName: string
  readonly streak: number
  readonly frameId: BungeeFrameId
  readonly snapshot: HTMLCanvasElement | null
  readonly capturedAt?: Date
}

/* ---------- 珐琅灯牌同值色板（与 merryland-ui.css 令牌一一对应） ---------- */

const C = {
  navy: '#1c2b55',
  navyD: '#101934',
  cream: '#f7edd5',
  cream2: '#e4d2a8',
  creamHi: '#fff8e8',
  red: '#cf3a2b',
  redHi: '#dc4a3a',
  redD: '#962619',
  mustard: '#e8aa36',
  brass: '#cfa14a',
  bulb: '#ffe6a0',
  teal: '#1e8b80',
  obsidian: '#101521',
} as const

const DISP = '"Hiragino Sans GB", "PingFang SC", "Heiti SC", "Microsoft YaHei", sans-serif'
const NUM = '"Rockwell", "American Typewriter", Georgia, "PingFang SC", serif'

const W = 900
const H = 1200

/* ---------- 确定性随机（同 serial 同插画） ---------- */

function seedOf(s: string): number {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0
  return h
}

function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* ---------- 基础绘图助手 ---------- */

type Ctx = CanvasRenderingContext2D
type Align = CanvasTextAlign

function txt(g: Ctx, s: string, x: number, y: number, font: string, color: string, align: Align = 'left'): void {
  g.font = font
  g.fillStyle = color
  g.textAlign = align
  g.textBaseline = 'alphabetic'
  g.fillText(s, x, y)
}

/** 手动字距的大写小标（Canvas letterSpacing 兼容性差，逐字排） */
function caps(
  g: Ctx,
  s: string,
  x: number,
  y: number,
  size: number,
  color: string,
  spacing: number,
  align: 'left' | 'center' | 'right' = 'left',
): void {
  g.font = `600 ${size}px ${NUM}`
  g.fillStyle = color
  g.textAlign = 'left'
  g.textBaseline = 'alphabetic'
  const chars = [...s]
  const widths = chars.map(ch => g.measureText(ch).width)
  const total = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1)
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x
  chars.forEach((ch, i) => {
    g.fillText(ch, cx, y)
    cx += widths[i] + spacing
  })
}

function line(g: Ctx, x1: number, y1: number, x2: number, y2: number, color: string, w = 1): void {
  g.strokeStyle = color
  g.lineWidth = w
  g.beginPath()
  g.moveTo(x1, y1)
  g.lineTo(x2, y2)
  g.stroke()
}

function circle(g: Ctx, x: number, y: number, r: number, color: string | CanvasGradient, w = 1): void {
  g.strokeStyle = color
  g.lineWidth = w
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.stroke()
}

function dot(g: Ctx, x: number, y: number, r: number, color: string | CanvasGradient): void {
  g.fillStyle = color
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fill()
}

function poly(g: Ctx, color: string | CanvasGradient, pts: readonly number[]): void {
  g.fillStyle = color
  g.beginPath()
  g.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1])
  g.closePath()
  g.fill()
}

function pline(g: Ctx, color: string, w: number, pts: readonly number[]): void {
  g.strokeStyle = color
  g.lineWidth = w
  g.beginPath()
  g.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1])
  g.stroke()
}

function ell(g: Ctx, x: number, y: number, rx: number, ry: number, color: string, w: number): void {
  g.strokeStyle = color
  g.lineWidth = w
  g.beginPath()
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  g.stroke()
}

function fell(g: Ctx, x: number, y: number, rx: number, ry: number, color: string | CanvasGradient): void {
  g.fillStyle = color
  g.beginPath()
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  g.fill()
}

type Stops = readonly (readonly [number, string])[]

function grad(g: Ctx, x0: number, y0: number, x1: number, y1: number, stops: Stops): CanvasGradient {
  const gr = g.createLinearGradient(x0, y0, x1, y1)
  for (const [o, c] of stops) gr.addColorStop(o, c)
  return gr
}

function rg(g: Ctx, x: number, y: number, r0: number, r1: number, stops: Stops): CanvasGradient {
  const gr = g.createRadialGradient(x, y, r0, x, y, r1)
  for (const [o, c] of stops) gr.addColorStop(o, c)
  return gr
}

function rr(g: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}

function dateStr(d: Date): string {
  const m = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${d.getFullYear()}.${m}.${day}`
}

/* ---------- WebGL 帧抓取 ---------- */

/** 抓页面内面积最大的画布，中心裁切复制到 760×640；9 点采样全黑 / 全透明则返回 null。 */
export function captureWebglFrame(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  try {
    let best: HTMLCanvasElement | null = null
    let bestArea = 0
    const list = document.querySelectorAll('canvas')
    for (let i = 0; i < list.length; i++) {
      const cv = list[i]
      const r = cv.getBoundingClientRect()
      const area = Math.max(1, r.width) * Math.max(1, r.height)
      if (cv.width > 0 && cv.height > 0 && area > bestArea) {
        bestArea = area
        best = cv
      }
    }
    if (!best) return null
    const out = document.createElement('canvas')
    out.width = 760
    out.height = 640
    const g = out.getContext('2d')
    if (!g) return null
    const sw = best.width
    const sh = best.height
    const scale = Math.max(760 / sw, 640 / sh)
    const cw = 760 / scale
    const ch = 640 / scale
    g.drawImage(best, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, 760, 640)
    // preserveDrawingBuffer:false 时可能拿到空帧：3×3 采样，全黑/全透明拒收
    let empty = 0
    for (const fx of [0.2, 0.5, 0.8]) {
      for (const fy of [0.2, 0.5, 0.8]) {
        const px = g.getImageData(Math.floor(fx * 759), Math.floor(fy * 639), 1, 1).data
        if (px[3] < 10 || px[0] + px[1] + px[2] < 15) empty++
      }
    }
    return empty >= 9 ? null : out
  } catch {
    return null
  }
}

/* ---------- 实拍帧调色：暖金高光 + 克制电影暗角 ---------- */

function drawSnapshot(g: Ctx, snap: HTMLCanvasElement, x: number, y: number, w: number, h: number): void {
  g.save()
  g.beginPath()
  g.rect(x, y, w, h)
  g.clip()
  const scale = Math.max(w / snap.width, h / snap.height)
  const dw = snap.width * scale
  const dh = snap.height * scale
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  g.drawImage(snap, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  // 南洋暖金高光
  g.globalCompositeOperation = 'soft-light'
  g.fillStyle = grad(g, x, y, x, y + h, [
    [0, 'rgba(255, 230, 160, 0.55)'],
    [0.55, 'rgba(232, 170, 54, 0.28)'],
    [1, 'rgba(28, 43, 85, 0.4)'],
  ])
  g.fillRect(x, y, w, h)
  // 电影胶片暗角
  g.globalCompositeOperation = 'multiply'
  g.fillStyle = rg(g, x + w / 2, y + h / 2, Math.min(w, h) * 0.42, Math.max(w, h) * 0.78, [
    [0, 'rgba(255, 255, 255, 1)'],
    [1, 'rgba(150, 132, 108, 1)'],
  ])
  g.fillRect(x, y, w, h)
  g.restore()
}

/* ---------- 建筑版画风兜底插画（日 / 夜双构图） ---------- */

/** 喀斯特峰林一层：圆润陡峰的连续剪影。 */
function karstLayer(
  g: Ctx,
  w: number,
  horizon: number,
  rand: () => number,
  color: string,
  hMin: number,
  hMax: number,
  baseLift: number,
): void {
  g.fillStyle = color
  g.beginPath()
  const yb = horizon + baseLift
  g.moveTo(-10, yb)
  let x = -10
  while (x < w + 20) {
    const pw = w * (0.06 + rand() * 0.09)
    const ph = hMin + rand() * (hMax - hMin)
    const shoulder = pw * (0.16 + rand() * 0.14)
    g.lineTo(x + shoulder * 0.4, yb - ph * 0.32)
    g.quadraticCurveTo(x + shoulder, yb - ph, x + pw * 0.5, yb - ph)
    g.quadraticCurveTo(x + pw - shoulder, yb - ph * 0.94, x + pw - shoulder * 0.3, yb - ph * 0.28)
    g.lineTo(x + pw, yb)
    x += pw * (0.82 + rand() * 0.3)
  }
  g.lineTo(w + 10, yb + 4)
  g.lineTo(w + 10, yb + 60)
  g.lineTo(-10, yb + 60)
  g.closePath()
  g.fill()
}

/** 64° 前倾图腾塔 + 俯冲轴线几何（画幅归一坐标，日 / 夜共用）。 */
function diveGeometry(w: number, h: number) {
  const horizon = h * 0.64
  const bx = w * 0.26
  const by = horizon + h * 0.035
  const topY = h * 0.1
  const topX = bx + (by - topY) / Math.tan((64 * Math.PI) / 180)
  return {
    horizon,
    bx,
    by,
    topX,
    topY,
    armX: topX + w * 0.155,
    armY: topY + h * 0.045,
    hitX: w * 0.7,
    hitY: horizon + h * 0.2,
  }
}

/** 棕榈剪影：弯干 + 六片羽叶 + 椰果。 */
function palm(g: Ctx, x: number, y: number, s: number, color: string, lean: number): void {
  g.strokeStyle = color
  g.fillStyle = color
  g.lineCap = 'round'
  const tx = x + lean * s * 0.35
  const ty = y - s
  g.lineWidth = Math.max(1.6, s * 0.07)
  g.beginPath()
  g.moveTo(x, y)
  g.quadraticCurveTo(x + lean * s * 0.1, y - s * 0.55, tx, ty)
  g.stroke()
  g.lineWidth = Math.max(1.2, s * 0.045)
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI * 0.92 + (i / 5) * Math.PI * 0.84
    g.beginPath()
    g.moveTo(tx, ty)
    g.quadraticCurveTo(
      tx + Math.cos(a) * s * 0.3,
      ty + Math.sin(a) * s * 0.34 - s * 0.1,
      tx + Math.cos(a) * s * 0.52,
      ty + Math.sin(a) * s * 0.38 + s * 0.1,
    )
    g.stroke()
  }
  dot(g, tx - s * 0.05, ty + s * 0.06, Math.max(1.2, s * 0.045), color)
}

/** 茅草凉亭：双柱 + 暖金攒尖顶 + 草穗流苏 + 一盏暖灯。 */
function pavilion(g: Ctx, x: number, y: number, s: number, night: boolean): void {
  const ink = night ? C.navyD : C.navy
  line(g, x - s * 0.32, y, x - s * 0.32, y - s * 0.5, ink, Math.max(1.6, s * 0.06))
  line(g, x + s * 0.32, y, x + s * 0.32, y - s * 0.5, ink, Math.max(1.6, s * 0.06))
  g.fillStyle = night ? C.brass : C.mustard
  g.beginPath()
  g.moveTo(x - s * 0.5, y - s * 0.48)
  g.quadraticCurveTo(x, y - s * 1.05, x + s * 0.5, y - s * 0.48)
  g.closePath()
  g.fill()
  const fringe = night ? C.navyD : C.redD
  for (let i = 0; i <= 6; i++) {
    const fx = x - s * 0.46 + (i / 6) * s * 0.92
    line(g, fx, y - s * 0.48, fx, y - s * 0.4, fringe, Math.max(1, s * 0.035))
  }
  dot(g, x, y - s * 0.3, Math.max(1.6, s * 0.06), night ? C.bulb : C.redHi)
}

/** 火山石 Tiki 火盆：岩座 + 雕面石柱 + 石钵 + 双层火焰。 */
function tikiTorch(g: Ctx, x: number, y: number, s: number, night: boolean, rand: () => number): void {
  const stone = night ? '#1a2340' : '#3a3f52'
  g.fillStyle = stone
  rr(g, x - s * 0.3, y - s * 0.12, s * 0.6, s * 0.16, s * 0.05)
  g.fill()
  rr(g, x - s * 0.16, y - s * 0.78, s * 0.32, s * 0.68, s * 0.06)
  g.fill()
  g.fillStyle = night ? C.brass : C.cream2
  g.fillRect(x - s * 0.1, y - s * 0.62, s * 0.07, s * 0.05)
  g.fillRect(x + s * 0.03, y - s * 0.62, s * 0.07, s * 0.05)
  g.fillRect(x - s * 0.08, y - s * 0.45, s * 0.16, s * 0.04)
  poly(g, night ? '#242c4e' : '#4a4258', [
    x - s * 0.22,
    y - s * 0.78,
    x + s * 0.22,
    y - s * 0.78,
    x + s * 0.14,
    y - s * 0.92,
    x - s * 0.14,
    y - s * 0.92,
  ])
  const fy = y - s * 0.92
  if (night) {
    g.fillStyle = rg(g, x, fy - s * 0.2, 1, s * 0.7, [
      [0, 'rgba(255, 230, 160, 0.55)'],
      [1, 'rgba(232, 102, 42, 0)'],
    ])
    g.fillRect(x - s * 0.7, fy - s * 0.9, s * 1.4, s * 1.4)
  }
  const fl = s * (0.38 + rand() * 0.1)
  g.fillStyle = '#e8662a'
  g.beginPath()
  g.moveTo(x - s * 0.1, fy)
  g.quadraticCurveTo(x - s * 0.13, fy - fl * 0.6, x, fy - fl)
  g.quadraticCurveTo(x + s * 0.13, fy - fl * 0.55, x + s * 0.1, fy)
  g.closePath()
  g.fill()
  g.fillStyle = C.bulb
  g.beginPath()
  g.moveTo(x - s * 0.05, fy)
  g.quadraticCurveTo(x - s * 0.06, fy - fl * 0.35, x, fy - fl * 0.55)
  g.quadraticCurveTo(x + s * 0.06, fy - fl * 0.3, x + s * 0.05, fy)
  g.closePath()
  g.fill()
}

/** 波利尼西亚战神展翼双羽冠 + 太阳徽章 + 猎猎红金旌旗（与实机塔顶呼应）。 */
function warlordCrest(g: Ctx, x: number, y: number, s: number, night: boolean): void {
  const cols = [C.red, C.mustard, C.teal, C.creamHi]
  const feather = (dir: number, i: number, col: string): void => {
    const a = -Math.PI / 2 + dir * (0.32 + i * 0.26)
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const len = s * (1.15 - i * 0.13)
    g.fillStyle = col
    g.beginPath()
    g.moveTo(x + dir * s * 0.08, y - s * 0.05)
    g.quadraticCurveTo(x + ca * len * 0.55 - dir * s * 0.1, y + sa * len * 0.55, x + ca * len, y + sa * len)
    g.quadraticCurveTo(
      x + ca * len * 0.5 + dir * s * 0.12,
      y + sa * len * 0.5 + s * 0.06,
      x + dir * s * 0.12,
      y + s * 0.06,
    )
    g.closePath()
    g.fill()
  }
  for (let i = 3; i >= 0; i--) {
    feather(-1, i, cols[i])
    feather(1, i, cols[i])
  }
  const ray = night ? C.bulb : C.redD
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const ry0 = y - s * 0.12
    const x0 = x + ca * s * 0.34
    const y0 = ry0 + sa * s * 0.34
    line(g, x0, y0, x + ca * s * 0.48, ry0 + sa * s * 0.48, ray, Math.max(1.2, s * 0.05))
  }
  dot(g, x, y - s * 0.12, s * 0.3, C.mustard)
  dot(g, x, y - s * 0.12, s * 0.12, C.red)
  line(g, x, y - s * 0.3, x, y - s * 1.5, night ? C.brass : C.navy, Math.max(1.4, s * 0.06))
  g.fillStyle = C.red
  g.beginPath()
  g.moveTo(x, y - s * 1.5)
  g.quadraticCurveTo(x + s * 0.5, y - s * 1.44, x + s * 0.85, y - s * 1.3)
  g.quadraticCurveTo(x + s * 0.5, y - s * 1.2, x + s * 0.62, y - s * 1.05)
  g.quadraticCurveTo(x + s * 0.3, y - s * 1.12, x, y - s * 1.08)
  g.closePath()
  g.fill()
  g.strokeStyle = C.mustard
  g.lineWidth = Math.max(1, s * 0.05)
  g.beginPath()
  g.moveTo(x + s * 0.06, y - s * 1.28)
  g.quadraticCurveTo(x + s * 0.4, y - s * 1.26, x + s * 0.66, y - s * 1.18)
  g.stroke()
}

/** 64° 前倾四色图腾桁架塔 + 悬挑红檐跳台 + 熔金主绳 + 透视火环 + 飞燕跃者 + 金冠水花 + Tiki 火盆。 */
function paintTotemDive(g: Ctx, w: number, h: number, night: boolean, rand: () => number): void {
  const {bx, by, topX, topY, armX, armY, hitX, hitY} = diveGeometry(w, h)
  const ink = night ? C.navyD : C.navy
  const legW = Math.max(3.2, w * 0.0095)
  const hb = w * 0.03
  const ht = w * 0.013
  const cL = (t: number): [number, number] => [bx - hb + (topX - ht - (bx - hb)) * t, by + (topY - by) * t]
  const cR = (t: number): [number, number] => [bx + hb + (topX + ht - (bx + hb)) * t, by + (topY - by) * t]
  g.lineCap = 'round'
  const yb1 = by + h * 0.014
  const yb2 = by - h * 0.012
  poly(g, ink, [bx - hb * 1.7, yb1, bx + hb * 1.7, yb1, bx + hb * 1.25, yb2, bx - hb * 1.25, yb2])
  // 红 / 金 / 青 / 象牙四色图腾节段主弦 + 天蓝斜腹杆
  const segCols = [C.red, C.mustard, C.teal, C.creamHi]
  const SEGS = 8
  for (let i = 0; i < SEGS; i++) {
    const [lx0, ly0] = cL(i / SEGS)
    const [rx0, ry0] = cR(i / SEGS)
    const [lx1, ly1] = cL((i + 1) / SEGS)
    const [rx1, ry1] = cR((i + 1) / SEGS)
    line(g, lx0, ly0, rx1, ry1, '#4fc3e8', legW * 0.42)
    line(g, rx0, ry0, lx1, ry1, '#4fc3e8', legW * 0.42)
    const col = segCols[i % 4]
    line(g, lx0, ly0, lx1, ly1, ink, legW * 1.45)
    line(g, rx0, ry0, rx1, ry1, ink, legW * 1.45)
    line(g, lx0, ly0, lx1, ly1, col, legW)
    line(g, rx0, ry0, rx1, ry1, col, legW)
    line(g, lx1, ly1, rx1, ry1, i % 2 === 1 ? C.brass : C.cream2, legW * 0.5)
    if (i % 2 === 1) {
      const mx = (lx0 + rx0 + lx1 + rx1) / 4
      const my = (ly0 + ry0 + ly1 + ry1) / 4
      const fw = (hb + (ht - hb) * ((i + 0.5) / SEGS)) * 0.5
      const carve = night ? C.brass : C.navy
      g.fillStyle = carve
      g.fillRect(mx - fw * 0.7, my - fw * 0.4, fw * 0.4, fw * 0.3)
      g.fillRect(mx + fw * 0.3, my - fw * 0.4, fw * 0.4, fw * 0.3)
      const my2 = my + fw * 0.35
      line(g, mx - fw * 0.6, my2, mx + fw * 0.6, my2, night ? C.brass : C.redD, Math.max(1, fw * 0.22))
    }
  }
  line(g, topX, topY + 4, bx - w * 0.14, by, ink, legW * 0.3)
  // 悬挑桁架 + 象牙跳台 + 红檐
  line(g, topX - ht, topY, armX, armY, ink, legW * 1.2)
  line(g, topX + ht, topY + h * 0.022, armX, armY + h * 0.014, ink, legW * 0.7)
  for (let i = 1; i <= 3; i++) {
    const t = i / 4
    const tx0 = topX + (armX - topX) * t
    const ty0 = topY + (armY - topY) * t
    line(g, tx0, ty0, topX + (armX - topX) * (t - 0.12), topY + h * 0.022 + (armY - topY) * t, ink, legW * 0.36)
  }
  const dw = w * 0.075
  const dh = h * 0.016
  const dy = armY - dh * 0.5
  g.fillStyle = C.creamHi
  g.fillRect(armX - dw * 0.45, dy, dw, dh)
  g.strokeStyle = ink
  g.lineWidth = 1.6
  g.strokeRect(armX - dw * 0.45, dy, dw, dh)
  const e1 = dy - h * 0.02
  const e2 = dy - h * 0.042
  line(g, armX - dw * 0.3, dy, armX - dw * 0.3, e1, C.brass, 2)
  line(g, armX + dw * 0.05, dy, armX + dw * 0.05, e1, C.brass, 2)
  poly(g, C.red, [armX - dw * 0.58, e1, armX + dw * 0.2, e1, armX + dw * 0.04, e2, armX - dw * 0.42, e2])
  if (night) {
    for (let i = 0; i <= 6; i++) {
      const t = i / 6
      dot(g, topX + (armX - topX) * t, topY + (armY - topY) * t + 5, Math.max(1.3, w * 0.003), C.bulb)
    }
  }
  warlordCrest(g, topX, topY - h * 0.004, w * 0.038, night)
  // 俯冲轴线（微弯二次曲线）
  const p0x = armX + w * 0.02
  const p0y = armY + h * 0.014
  const p1x = hitX
  const p1y = hitY - h * 0.02
  const cx = armX + w * 0.085
  const cy = (p0y + p1y) * 0.52
  const qx = (t: number): number => (1 - t) * (1 - t) * p0x + 2 * (1 - t) * t * cx + t * t * p1x
  const qy = (t: number): number => (1 - t) * (1 - t) * p0y + 2 * (1 - t) * t * cy + t * t * p1y
  const qa = (t: number): number =>
    Math.atan2(2 * (1 - t) * (cy - p0y) + 2 * t * (p1y - cy), 2 * (1 - t) * (cx - p0x) + 2 * t * (p1x - cx))
  const at = 0.68
  const ax = qx(at)
  const ay = qy(at)
  // 四座渐大透视鎏金火环：外圈古铜雕纹 + 内圈暖橙流光
  for (const t of [0.16, 0.36, 0.55, 0.88]) {
    const rx = qx(t)
    const ry = qy(t)
    const rw = w * (0.03 + 0.052 * t)
    const rh = rw * 0.36
    if (night) {
      g.fillStyle = rg(g, rx, ry, 1, rw * 1.5, [
        [0, 'rgba(232, 102, 42, 0.45)'],
        [1, 'rgba(232, 102, 42, 0)'],
      ])
      g.fillRect(rx - rw * 1.5, ry - rw * 1.5, rw * 3, rw * 3)
    }
    g.save()
    g.translate(rx, ry)
    g.rotate(qa(t) - Math.PI / 2)
    ell(g, 0, 0, rw, rh, '#7a4a22', Math.max(3, w * 0.0085))
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      line(g, ca * rw * 0.93, sa * rh * 0.93, ca * rw * 1.07, sa * rh * 1.07, C.brass, Math.max(1.2, w * 0.0026))
    }
    ell(g, 0, 0, rw * 0.82, rh * 0.82, '#e8662a', Math.max(2, w * 0.0045))
    ell(g, 0, 0, rw * 0.68, rh * 0.68, night ? C.bulb : C.mustard, Math.max(1, w * 0.002))
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + 0.4
      const bx2 = Math.cos(a) * rw
      const by2 = Math.sin(a) * rh
      poly(g, C.mustard, [
        bx2 - Math.sin(a) * rw * 0.06,
        by2 + Math.cos(a) * rh * 0.06,
        bx2 + Math.cos(a) * rw * 0.14,
        by2 + Math.sin(a) * rh * 0.2 - rh * 0.12,
        bx2 + Math.sin(a) * rw * 0.06,
        by2 - Math.cos(a) * rh * 0.06,
      ])
    }
    g.restore()
  }
  // 熔金弹性主绳（塔顶悬挑口 → 跃者踝扣）
  const rope = grad(g, p0x, p0y, ax, ay, [
    [0, C.brass],
    [0.45, C.mustard],
    [0.75, C.bulb],
    [1, C.mustard],
  ])
  const mcx = (p0x + ax) / 2 + w * 0.035
  const mcy = (p0y + ay) * 0.54
  if (night) {
    g.strokeStyle = 'rgba(255, 230, 160, 0.25)'
    g.lineWidth = Math.max(4, w * 0.008)
    g.beginPath()
    g.moveTo(p0x, p0y)
    g.quadraticCurveTo(mcx, mcy, ax, ay)
    g.stroke()
  }
  g.strokeStyle = rope
  g.lineWidth = Math.max(2, w * 0.0038)
  g.beginPath()
  g.moveTo(p0x, p0y)
  g.quadraticCurveTo(mcx, mcy, ax, ay)
  g.stroke()
  // 红金流光尾焰拖尾（沿俯冲轴线向后飘散）
  const js = w * 0.021
  g.strokeStyle = grad(g, ax, ay, qx(0.26), qy(0.26), [
    [0, 'rgba(220, 74, 58, 0.95)'],
    [0.45, 'rgba(232, 170, 54, 0.62)'],
    [1, 'rgba(255, 230, 160, 0)'],
  ])
  g.lineCap = 'round'
  for (const off of [-1, 0, 1]) {
    g.lineWidth = js * (off === 0 ? 0.5 : 0.32)
    g.beginPath()
    for (let i = 0; i <= 9; i++) {
      const t = at + 0.02 - i * 0.055
      const pa = qa(t) + Math.PI / 2
      const od = off * js * 0.55 * (i / 9) + Math.sin(i * 0.85 + off * 2.1) * js * 0.3 * (i / 9)
      const px = qx(t) + Math.cos(pa) * od
      const py = qy(t) + Math.sin(pa) * od
      if (i === 0) g.moveTo(px, py)
      else g.lineTo(px, py)
    }
    g.stroke()
  }
  for (let i = 0; i < 7; i++) {
    const t = at - rand() * 0.3
    const pa = qa(t) + Math.PI / 2
    const od = (rand() - 0.5) * js * 1.6
    const col = rand() > 0.5 ? C.bulb : C.redHi
    g.globalAlpha = 0.5 + rand() * 0.4
    dot(g, qx(t) + Math.cos(pa) * od, qy(t) + Math.sin(pa) * od, Math.max(1, w * 0.0022), col)
  }
  g.globalAlpha = 1
  // 展臂飞燕跃者（头朝下沿俯冲切线，绝无火柴人）
  g.save()
  g.translate(ax, ay)
  g.rotate(qa(at) - Math.PI / 2)
  const body = night ? C.obsidian : C.navy
  line(g, -js * 0.14, 0, -js * 0.08, js * 0.95, body, js * 0.2)
  line(g, js * 0.14, 0, js * 0.08, js * 0.95, body, js * 0.2)
  line(g, -js * 0.2, js * 0.06, js * 0.2, js * 0.06, C.mustard, js * 0.14)
  g.fillStyle = body
  g.beginPath()
  g.moveTo(-js * 0.24, js * 0.9)
  g.quadraticCurveTo(-js * 0.34, js * 1.5, -js * 0.28, js * 1.95)
  g.lineTo(js * 0.28, js * 1.95)
  g.quadraticCurveTo(js * 0.34, js * 1.5, js * 0.24, js * 0.9)
  g.closePath()
  g.fill()
  for (const dir of [-1, 1]) {
    g.beginPath()
    g.moveTo(dir * js * 0.26, js * 1.9)
    g.quadraticCurveTo(dir * js * 1.05, js * 1.55, dir * js * 1.62, js * 0.62)
    g.quadraticCurveTo(dir * js * 0.95, js * 1.18, dir * js * 0.2, js * 1.42)
    g.closePath()
    g.fill()
  }
  dot(g, 0, js * 2.22, js * 0.3, body)
  line(g, -js * 0.26, js * 1.05, js * 0.26, js * 1.05, C.red, js * 0.18)
  if (night) {
    g.strokeStyle = 'rgba(255, 230, 160, 0.55)'
    g.lineWidth = js * 0.07
    g.beginPath()
    g.moveTo(-js * 0.26, js * 1.9)
    g.quadraticCurveTo(-js * 1.05, js * 1.55, -js * 1.62, js * 0.62)
    g.stroke()
  }
  g.restore()
  // 翡翠青 + 白金多层水花皇冠 + 同心涟漪
  const cr = w * 0.075
  const ripple = night ? C.bulb : C.creamHi
  for (const [mul, al] of [
    [1.5, 0.55],
    [2.2, 0.38],
    [3.0, 0.24],
    [3.9, 0.14],
  ] as const) {
    g.globalAlpha = al
    ell(g, hitX, hitY + 4, cr * mul, cr * mul * 0.2, ripple, Math.max(1.4, w * 0.003))
  }
  g.globalAlpha = 1
  fell(g, hitX, hitY + 2, cr * 1.1, cr * 0.26, night ? 'rgba(255, 230, 160, 0.25)' : 'rgba(255, 248, 232, 0.5)')
  for (let i = 0; i < 11; i++) {
    const a = Math.PI + (i / 10) * Math.PI
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const len = cr * (0.6 + rand() * 0.55)
    const tx = hitX + ca * len
    const ty = hitY + sa * len * 0.75
    g.fillStyle = night ? (i % 2 === 0 ? '#1e6b62' : '#2fae9d') : i % 2 === 0 ? C.teal : '#2fae9d'
    g.beginPath()
    g.moveTo(hitX + ca * cr * 0.15, hitY)
    g.quadraticCurveTo(hitX + ca * len * 0.55 - sa * len * 0.12, hitY + sa * len * 0.4 - len * 0.18, tx, ty)
    g.quadraticCurveTo(hitX + ca * len * 0.5 + sa * len * 0.12, hitY + sa * len * 0.35, hitX + ca * cr * 0.3, hitY + 2)
    g.closePath()
    g.fill()
    dot(g, tx, ty, Math.max(1.6, w * 0.0035), C.bulb)
  }
  g.strokeStyle = night ? C.bulb : C.creamHi
  g.lineWidth = Math.max(1.6, w * 0.004)
  for (let i = 0; i < 7; i++) {
    const a = Math.PI + (i / 6) * Math.PI
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const len = cr * (0.35 + rand() * 0.3)
    g.beginPath()
    g.moveTo(hitX + ca * cr * 0.1, hitY)
    g.quadraticCurveTo(
      hitX + ca * len * 0.6,
      hitY + sa * len * 0.5 - len * 0.12,
      hitX + ca * len,
      hitY + sa * len * 0.7,
    )
    g.stroke()
  }
  tikiTorch(g, hitX - w * 0.105, hitY + h * 0.035, h * 0.11, night, rand)
  tikiTorch(g, hitX + w * 0.105, hitY + h * 0.035, h * 0.11, night, rand)
  // 湖面回收艇剪影（塔下左侧水面）
  const bxx = w * 0.42
  const byy = hitY - h * 0.055
  g.fillStyle = ink
  g.beginPath()
  g.moveTo(bxx - w * 0.045, byy)
  g.quadraticCurveTo(bxx, byy + h * 0.018, bxx + w * 0.045, byy)
  g.lineTo(bxx + w * 0.036, byy - h * 0.007)
  g.lineTo(bxx - w * 0.036, byy - h * 0.007)
  g.closePath()
  g.fill()
  line(g, bxx + w * 0.008, byy - h * 0.007, bxx + w * 0.008, byy - h * 0.036, ink, Math.max(1.4, w * 0.003))
  dot(g, bxx + w * 0.008, byy - h * 0.039, Math.max(2, w * 0.005), night ? C.bulb : C.red)
}

function paintIllustration(g: Ctx, x: number, y: number, w: number, h: number, night: boolean, seed: number): void {
  const rand = prng(seed)
  g.save()
  g.translate(x, y)
  g.beginPath()
  g.rect(0, 0, w, h)
  g.clip()
  const {horizon, topX, topY, hitX, hitY} = diveGeometry(w, h)
  // 天空（丝网印刷平涂渐层）
  const skyStops: Stops = night
    ? [
        [0, C.navyD],
        [0.6, C.navy],
        [1, '#273a6e'],
      ]
    : [
        [0, '#8ecfd9'],
        [0.52, '#f6e3b0'],
        [1, C.mustard],
      ]
  g.fillStyle = grad(g, 0, 0, 0, horizon, skyStops)
  g.fillRect(0, 0, w, horizon + 2)
  if (night) {
    g.save()
    g.translate(w * 0.6, h * 0.2)
    g.rotate(-0.32)
    g.fillStyle = grad(g, 0, -h * 0.09, 0, h * 0.09, [
      [0, 'rgba(247, 237, 213, 0)'],
      [0.5, 'rgba(247, 237, 213, 0.12)'],
      [1, 'rgba(247, 237, 213, 0)'],
    ])
    g.fillRect(-w, -h * 0.09, w * 2, h * 0.18)
    g.restore()
    for (let i = 0; i < 90; i++) {
      const sx = rand() * w
      const sy = rand() * horizon * 0.92
      const sr = 0.5 + rand() * 1.4
      dot(g, sx, sy, sr, rand() > 0.8 ? C.bulb : 'rgba(247, 237, 213, 0.8)')
      if (rand() > 0.9) {
        line(g, sx - sr * 3.4, sy, sx + sr * 3.4, sy, 'rgba(255, 230, 160, 0.55)', 0.8)
        line(g, sx, sy - sr * 3.4, sx, sy + sr * 3.4, 'rgba(255, 230, 160, 0.55)', 0.8)
      }
    }
    // 银白满月 + 平涂光环 + 月海
    const mx = w * 0.78
    const my = h * 0.15
    const mr = w * 0.052
    circle(g, mx, my, mr * 1.4, 'rgba(244, 241, 228, 0.22)', 2)
    circle(g, mx, my, mr * 1.8, 'rgba(244, 241, 228, 0.1)', 1.2)
    const moonG = rg(g, mx - mr * 0.3, my - mr * 0.3, mr * 0.1, mr, [
      [0, '#fffdf4'],
      [1, '#e8e2cc'],
    ])
    dot(g, mx, my, mr, moonG)
    for (const [ox, oy, orr] of [
      [-0.3, -0.15, 0.22],
      [0.25, 0.2, 0.16],
      [0.05, -0.4, 0.12],
    ] as const) {
      dot(g, mx + mr * ox, my + mr * oy, mr * orr, 'rgba(28, 43, 85, 0.08)')
    }
    // 暖琥珀追光光束（塔顶 → 俯冲区）
    const beam = grad(g, topX, topY, hitX, hitY, [
      [0, 'rgba(232, 170, 54, 0.22)'],
      [1, 'rgba(232, 170, 54, 0)'],
    ])
    for (const sp of [-0.1, 0.12] as const) {
      const bx0 = hitX + w * sp
      poly(g, beam, [topX, topY, bx0 - w * 0.05, hitY, bx0 + w * 0.05, hitY])
    }
  } else {
    // 硕大克制暖金落日 + 平涂同心光环
    const sx = w * 0.74
    const sy = horizon - h * 0.15
    const sr = w * 0.075
    circle(g, sx, sy, sr * 1.35, 'rgba(232, 170, 54, 0.3)', 2.4)
    circle(g, sx, sy, sr * 1.75, 'rgba(232, 170, 54, 0.14)', 1.4)
    const sunG = rg(g, sx, sy - sr * 0.25, sr * 0.1, sr, [
      [0, C.creamHi],
      [0.7, C.bulb],
      [1, C.mustard],
    ])
    dot(g, sx, sy, sr, sunG)
    g.fillStyle = 'rgba(255, 248, 232, 0.75)'
    for (const [cx2, cy2, cw] of [
      [0.14, 0.13, 0.2],
      [0.46, 0.22, 0.16],
      [0.84, 0.07, 0.13],
    ] as const) {
      rr(g, w * cx2, h * cy2, w * cw, h * 0.018, h * 0.009)
      g.fill()
      rr(g, w * (cx2 + 0.03), h * (cy2 + 0.026), w * cw * 0.6, h * 0.013, h * 0.0065)
      g.fill()
    }
    g.strokeStyle = 'rgba(28, 43, 85, 0.6)'
    g.lineWidth = 1.4
    for (let i = 0; i < 4; i++) {
      const bx2 = w * (0.5 + rand() * 0.3)
      const by2 = h * (0.1 + rand() * 0.16)
      const bs = w * 0.012
      g.beginPath()
      g.moveTo(bx2 - bs, by2)
      g.quadraticCurveTo(bx2 - bs * 0.4, by2 - bs * 0.7, bx2, by2)
      g.quadraticCurveTo(bx2 + bs * 0.4, by2 - bs * 0.7, bx2 + bs, by2)
      g.stroke()
    }
  }
  // 四层喀斯特峰林大远景（暖金 → 青黛 → 藏青渐层）
  if (night) {
    karstLayer(g, w, horizon, rand, 'rgba(120, 132, 176, 0.35)', h * 0.14, h * 0.26, -h * 0.02)
    karstLayer(g, w, horizon, rand, 'rgba(71, 82, 122, 0.55)', h * 0.1, h * 0.2, -h * 0.008)
    karstLayer(g, w, horizon, rand, 'rgba(28, 43, 85, 0.85)', h * 0.06, h * 0.14, h * 0.004)
    karstLayer(g, w, horizon, rand, C.navyD, h * 0.03, h * 0.08, h * 0.014)
  } else {
    karstLayer(g, w, horizon, rand, 'rgba(207, 161, 74, 0.4)', h * 0.14, h * 0.26, -h * 0.02)
    karstLayer(g, w, horizon, rand, 'rgba(30, 139, 128, 0.42)', h * 0.1, h * 0.2, -h * 0.008)
    karstLayer(g, w, horizon, rand, 'rgba(23, 94, 86, 0.7)', h * 0.06, h * 0.14, h * 0.004)
    karstLayer(g, w, horizon, rand, 'rgba(28, 43, 85, 0.85)', h * 0.03, h * 0.08, h * 0.014)
  }
  // 碧湖
  const lakeStops: Stops = night
    ? [
        [0, '#16224a'],
        [1, C.navyD],
      ]
    : [
        [0, '#2fae9d'],
        [0.35, C.teal],
        [1, C.navy],
      ]
  g.fillStyle = grad(g, 0, horizon, 0, h, lakeStops)
  g.fillRect(0, horizon, w, h - horizon)
  // 峰林倒影（竖向淡影）
  for (let i = 0; i < 16; i++) {
    const rx = rand() * w
    const rw = w * (0.02 + rand() * 0.05)
    const rh = h * (0.04 + rand() * 0.07)
    g.fillStyle = grad(g, 0, horizon, 0, horizon + rh, [
      [0, night ? 'rgba(71, 82, 122, 0.3)' : 'rgba(23, 94, 86, 0.32)'],
      [1, night ? 'rgba(71, 82, 122, 0)' : 'rgba(23, 94, 86, 0)'],
    ])
    g.fillRect(rx, horizon, rw, rh)
  }
  // 湖面金鳞笔触
  for (let i = 0; i < 46; i++) {
    const ly = horizon + rand() * (h - horizon) * 0.92
    const lx = rand() * w
    const lw = w * (0.015 + rand() * 0.05)
    const near = (ly - horizon) / (h - horizon)
    const col = night ? `rgba(255, 230, 160, ${0.1 + rand() * 0.22})` : `rgba(255, 230, 160, ${0.18 + rand() * 0.3})`
    line(g, lx, ly, lx + lw, ly, col, 1 + near * 1.6)
  }
  // 日暮 / 月光倒影柱
  const refX = night ? w * 0.78 : w * 0.74
  const refTop = night ? 'rgba(244, 241, 228, 0.3)' : 'rgba(255, 248, 232, 0.5)'
  const refG = grad(g, 0, horizon, 0, h, [
    [0, refTop],
    [1, 'rgba(255, 230, 160, 0)'],
  ])
  poly(g, refG, [refX - w * 0.02, horizon, refX + w * 0.02, horizon, refX + w * 0.06, h, refX - w * 0.06, h])
  // 左岸低矮岬角（细条岸线）+ 棕榈 + 茅草凉亭
  const shore = night ? '#0e1631' : '#175e56'
  g.fillStyle = shore
  g.beginPath()
  g.moveTo(-4, horizon - h * 0.012)
  g.quadraticCurveTo(w * 0.22, horizon - h * 0.006, w * 0.42, horizon + h * 0.03)
  g.lineTo(w * 0.46, horizon + h * 0.05)
  g.lineTo(-4, horizon + h * 0.05)
  g.closePath()
  g.fill()
  g.strokeStyle = night ? C.brass : C.cream2
  g.lineWidth = 1.6
  g.beginPath()
  g.moveTo(-4, horizon - h * 0.012)
  g.quadraticCurveTo(w * 0.22, horizon - h * 0.006, w * 0.42, horizon + h * 0.03)
  g.stroke()
  palm(g, w * 0.05, horizon + h * 0.02, h * 0.13, shore, 1)
  palm(g, w * 0.115, horizon + h * 0.025, h * 0.1, shore, -1)
  palm(g, w * 0.355, horizon + h * 0.035, h * 0.09, shore, 1)
  pavilion(g, w * 0.405, horizon + h * 0.04, h * 0.075, night)
  g.fillStyle = shore
  g.beginPath()
  g.moveTo(w * 0.86, horizon + h * 0.008)
  g.quadraticCurveTo(w * 0.93, horizon - h * 0.004, w + 4, horizon + h * 0.006)
  g.lineTo(w + 4, horizon + h * 0.03)
  g.lineTo(w * 0.86, horizon + h * 0.03)
  g.closePath()
  g.fill()
  palm(g, w * 0.925, horizon + h * 0.015, h * 0.07, shore, -1)
  paintTotemDive(g, w, h, night, rand)
  // 版画纸纹：细横纹 + 确定性斑点
  const grain = night ? C.cream : C.navy
  g.globalAlpha = night ? 0.05 : 0.07
  for (let gy = 4; gy < h; gy += 7) line(g, 0, gy, w, gy, grain, 0.6)
  g.globalAlpha = 1
  g.fillStyle = night ? 'rgba(247, 237, 213, 0.05)' : 'rgba(28, 43, 85, 0.05)'
  for (let i = 0; i < 120; i++) g.fillRect(rand() * w, rand() * h, 1.4, 1.4)
  g.fillStyle = rg(g, w / 2, h / 2, Math.min(w, h) * 0.45, Math.max(w, h) * 0.8, [
    [0, 'rgba(16, 25, 52, 0)'],
    [1, 'rgba(16, 25, 52, 0.3)'],
  ])
  g.fillRect(0, 0, w, h)
  g.restore()
}

/* ---------- 共用部件 ---------- */

/**
 * 精确等角弧排：按字符权重（汉字 1.0 / 间隔点与空格 0.55 / 英数 0.62）分配均匀角步长，
 * 总弧宽严格对称居中于 centerAngle。上弧每字旋转 angle + π/2；
 * 下弧角度递减、每字旋转 angle - π/2，保证从左到右正向阅读。
 * 调用前先设好 g.font / g.fillStyle。
 */
function drawArcText(
  g: Ctx,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  centerAngle: number,
  stepRad: number,
  bottom: boolean,
): void {
  const chars = [...text]
  const weights = chars.map(ch => (/[㐀-鿿豈-﫿]/.test(ch) ? 1 : ch === ' ' || ch === '·' || ch === '.' ? 0.55 : 0.62))
  const total = weights.reduce((a, b) => a + b, 0) * stepRad
  let acc = 0
  g.save()
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  chars.forEach((ch, i) => {
    const mid = acc + (weights[i] * stepRad) / 2
    acc += weights[i] * stepRad
    const a = bottom ? centerAngle + total / 2 - mid : centerAngle - total / 2 + mid
    g.save()
    g.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius)
    g.rotate(a + (bottom ? -Math.PI / 2 : Math.PI / 2))
    g.fillText(ch, 0, 0)
    g.restore()
  })
  g.restore()
}

/** 朱砂手盖邮戳：双外环 + 上下弧排字 + 内双环评级与日期 + 左侧销票波纹。 */
function postmark(g: Ctx, cx: number, cy: number, r: number, grade: string, d: Date): void {
  g.save()
  g.translate(cx, cy)
  g.rotate((-8 * Math.PI) / 180)
  // 淡象牙纸晕底托：确保朱砂弧字在深碧湖面上清晰通透
  g.globalAlpha = 0.24
  fell(g, 0, 0, r + 4, r + 4, C.cream)
  g.globalAlpha = 0.94
  circle(g, 0, 0, r, C.red, 3)
  circle(g, 0, 0, r - 3, C.red, 1.2)
  // 上弧：桂林 · 兴安 · 笑满天（舒展均匀）
  g.fillStyle = C.red
  g.font = `700 12.5px ${DISP}`
  drawArcText(g, '桂林 · 兴安 · 笑满天', 0, 0, r - 11, -Math.PI / 2, 0.295, false)
  // 下弧：63.0M 勇者认证（左起正向阅读）
  g.font = `700 13px ${DISP}`
  drawArcText(g, '63.0M 勇者认证', 0, 0, r - 11, Math.PI / 2, 0.33, true)
  // 内双环（与弧字、评级、日期均留足呼吸空隙）
  circle(g, 0, 0, r * 0.65, C.red, 1.3)
  circle(g, 0, 0, r * 0.6, C.red, 0.7)
  // 大号衬线评级 + 底部小日期
  const fs = grade.length >= 3 ? r * 0.34 : grade.length === 2 ? r * 0.42 : r * 0.5
  txt(g, grade, 0, r * 0.02, `700 ${fs}px ${NUM}`, C.red, 'center')
  txt(g, dateStr(d), 0, r * 0.34, `600 ${Math.max(8.5, r * 0.16)}px ${NUM}`, C.red, 'center')
  // 销票波纹（邮戳左侧，完全落在主画幅内）
  g.lineWidth = 1.8
  for (let i = 0; i < 3; i++) {
    g.beginPath()
    for (let px = -r - 38; px <= -r - 6; px += 3) {
      const py = -13 + i * 13 + Math.sin(px * 0.11) * 3.4
      if (px === -r - 38) g.moveTo(px, py)
      else g.lineTo(px, py)
    }
    g.stroke()
  }
  g.restore()
}

/** 朱红火漆评级巨印（不规则蜡边 + 内环 + 评级字）。 */
function waxSeal(g: Ctx, cx: number, cy: number, r: number, grade: string, seed: number): void {
  const rand = prng(seed ^ 0x9e37)
  g.save()
  // 蜡缘
  g.beginPath()
  const bumps = 26
  for (let i = 0; i <= bumps; i++) {
    const a = (i / bumps) * Math.PI * 2
    const rr2 = r * (1 + 0.045 * Math.sin(a * 5 + rand() * 0.6) + (rand() - 0.5) * 0.05)
    const px = cx + Math.cos(a) * rr2
    const py = cy + Math.sin(a) * rr2
    if (i === 0) g.moveTo(px, py)
    else g.lineTo(px, py)
  }
  g.closePath()
  g.fillStyle = rg(g, cx - r * 0.3, cy - r * 0.35, r * 0.1, r * 1.1, [
    [0, C.redHi],
    [0.7, C.red],
    [1, C.redD],
  ])
  g.fill()
  // 内环双线
  circle(g, cx, cy, r * 0.8, 'rgba(247, 237, 213, 0.85)', Math.max(1.6, r * 0.03))
  circle(g, cx, cy, r * 0.72, 'rgba(247, 237, 213, 0.85)', Math.max(0.8, r * 0.012))
  // 评级字
  const fs = grade.length >= 3 ? r * 0.62 : grade.length === 2 ? r * 0.78 : r * 0.95
  txt(g, grade, cx, cy + fs * 0.34, `700 ${fs}px ${NUM}`, C.creamHi, 'center')
  caps(g, 'MERRYLAND', cx, cy - r * 0.5, r * 0.13, 'rgba(247, 237, 213, 0.8)', r * 0.03, 'center')
  caps(g, '63M BUNGEE', cx, cy + r * 0.62, r * 0.12, 'rgba(247, 237, 213, 0.7)', r * 0.03, 'center')
  g.restore()
}

/** 四项战绩碑文行：总分 / 离水面 / 峰值过载 / 穿环。 */
function statRow(
  g: Ctx,
  s: BungeeRunSummary,
  x: number,
  y: number,
  w: number,
  numColor: string,
  labelColor: string,
  ruleColor: string | null,
): void {
  const items: readonly (readonly [string, string, string])[] = [
    ['总分', `${s.score}`, 'SCORE'],
    ['离水面', `${Math.round(s.clearanceM * 100)}`, 'CM'],
    ['峰值过载', s.peakG.toFixed(1), 'G'],
    ['穿环', `${s.ringsHit}/5`, 'RINGS'],
  ]
  const colW = w / 4
  items.forEach(([label, value, unit], i) => {
    const cx = x + colW * i + colW / 2
    txt(g, label, cx, y, `500 21px ${DISP}`, labelColor, 'center')
    txt(g, value, cx, y + 58, `700 52px ${NUM}`, numColor, 'center')
    caps(g, unit, cx, y + 84, 13, labelColor, 3, 'center')
    if (ruleColor && i > 0) line(g, x + colW * i, y - 14, x + colW * i, y + 88, ruleColor, 1)
  })
}

/** 黄铜铆钉。 */
function rivet(g: Ctx, x: number, y: number, r: number): void {
  const brassG = rg(g, x - r * 0.35, y - r * 0.35, r * 0.15, r, [
    [0, C.bulb],
    [0.55, C.brass],
    [1, '#8a6a2e'],
  ])
  dot(g, x, y, r, brassG)
  circle(g, x, y, r, 'rgba(16, 25, 52, 0.5)', 1)
}

/* ---------- 版式一：南洋明信片 ---------- */

function framePostcard(g: Ctx, input: PosterInput, hero: {x: number; y: number; w: number; h: number}): void {
  const {summary: s, rankName, streak} = input
  const d = input.capturedAt ?? new Date()
  // 邮票齿孔卡
  g.fillStyle = C.cream2
  g.fillRect(0, 0, W, H)
  const m = 24
  g.fillStyle = C.cream
  g.fillRect(m, m, W - m * 2, H - m * 2)
  g.fillStyle = C.cream2
  const step = 27
  for (let px = m; px <= W - m; px += step) {
    dot(g, px, m, 7, C.cream2)
    dot(g, px, H - m, 7, C.cream2)
  }
  for (let py = m; py <= H - m; py += step) {
    dot(g, m, py, 7, C.cream2)
    dot(g, W - m, py, 7, C.cream2)
  }
  // 航空邮件斜纹带（朱红 × 藏青）
  const band = 10
  const inset = 40
  g.save()
  g.beginPath()
  g.rect(inset, inset, W - inset * 2, H - inset * 2)
  g.rect(inset + band, inset + band, W - (inset + band) * 2, H - (inset + band) * 2)
  g.clip('evenodd')
  g.fillStyle = C.cream
  g.fillRect(0, 0, W, H)
  for (let px = -H; px < W + H; px += 34) {
    poly(g, (px / 34) % 2 === 0 ? C.red : C.navy, [px, 0, px + 17, 0, px + 17 + H, H, px + H, H])
  }
  g.restore()
  // 深藏青细双线内框
  g.strokeStyle = C.navy
  g.lineWidth = 2.4
  g.strokeRect(58, 58, W - 116, H - 116)
  g.lineWidth = 1
  g.strokeRect(64, 64, W - 128, H - 128)

  // 页眉
  txt(g, '兴安笑满天', 84, 128, `700 46px ${DISP}`, C.navy)
  caps(g, "XING'AN MERRYLAND · GUILIN", 84, 156, 15, C.red, 3.4)
  txt(g, '63m 图腾蹦极 · 南太平洋区', W - 84, 112, `500 21px ${DISP}`, C.navy, 'right')
  caps(g, 'PACIFIC TOTEM BUNGEE', W - 84, 140, 13, 'rgba(28, 43, 85, 0.72)', 2.6, 'right')
  line(g, 84, 176, W - 84, 176, C.navy, 1.4)

  // 主图（约占上半 58%）
  const hy = 196
  const hh = 500
  hero.x = 84
  hero.y = hy
  hero.w = W - 168
  hero.h = hh
  paintHero(g, input, hero)
  g.strokeStyle = C.navy
  g.lineWidth = 2
  g.strokeRect(hero.x, hero.y, hero.w, hero.h)
  g.lineWidth = 0.8
  g.strokeRect(hero.x - 5, hero.y - 5, hero.w + 10, hero.h + 10)

  // 朱砂手盖邮戳：主画幅框内右下角水面留白处，与下方排版净空 ≥ 36px
  postmark(g, hero.x + hero.w - 66, hero.y + hero.h - 74, 56, s.grade, d)

  // 战绩标题带
  const ty = hy + hh + 66
  txt(g, `「${s.title}」`, 84, ty, `700 40px ${DISP}`, C.navy)
  txt(g, `勇气段位 · ${rankName}`, 84, ty + 34, `500 20px ${DISP}`, C.red)
  if (streak > 1) {
    const msg = `连跳热度 ×${streak} · 结算 ×${(1 + 0.1 * Math.min(5, streak)).toFixed(1)}`
    txt(g, msg, W - 84, ty + 34, `500 19px ${DISP}`, 'rgba(28, 43, 85, 0.78)', 'right')
  }
  const sessionMsg = `${s.night ? '星河夜场' : '碧湖日场'} · ${bungeeTier(s.tier).name}`
  txt(g, sessionMsg, W - 84, ty, `500 22px ${DISP}`, C.navy, 'right')

  // 四项衬线数字指标
  line(g, 84, ty + 62, W - 84, ty + 62, C.navy, 1.2)
  statRow(g, s, 84, ty + 106, W - 168, C.navy, 'rgba(28, 43, 85, 0.78)', 'rgba(28, 43, 85, 0.25)')
  line(g, 84, ty + 216, W - 84, ty + 216, C.navy, 1.2)

  // 页脚：编号 + 认证（左右字重均衡）
  txt(g, s.serialNo, 84, H - 96, `700 22px ${NUM}`, C.red)
  caps(g, 'CERTIFIED LEAP', 84, H - 72, 12, 'rgba(28, 43, 85, 0.72)', 3)
  txt(g, '一票一跳 · 一帧一证', W / 2, H - 72, `500 18px ${DISP}`, 'rgba(28, 43, 85, 0.78)', 'center')
  txt(g, dateStr(d), W - 84, H - 96, `600 22px ${NUM}`, C.navy, 'right')
  caps(g, 'ISSUED AT GUILIN', W - 84, H - 72, 12, 'rgba(28, 43, 85, 0.72)', 3, 'right')
}

/* ---------- 版式二：桂林珐琅邮票 ---------- */

function frameEnamel(g: Ctx, input: PosterInput, hero: {x: number; y: number; w: number; h: number}): void {
  const {summary: s, rankName, streak} = input
  const d = input.capturedAt ?? new Date()
  g.fillStyle = grad(g, 0, 0, 0, H, [
    [0, '#273a6e'],
    [0.4, C.navy],
    [1, C.navyD],
  ])
  g.fillRect(0, 0, W, H)
  // 珐琅釉面微光
  g.fillStyle = grad(g, 0, 0, W, H * 0.5, [
    [0, 'rgba(247, 237, 213, 0.08)'],
    [0.5, 'rgba(247, 237, 213, 0)'],
  ])
  g.fillRect(0, 0, W, H)
  // 瓷白双内线
  g.strokeStyle = C.cream
  g.lineWidth = 3
  g.strokeRect(26, 26, W - 52, H - 52)
  g.lineWidth = 1.2
  g.strokeRect(34, 34, W - 68, H - 68)
  // 四角黄铜铆钉
  rivet(g, 50, 50, 9)
  rivet(g, W - 50, 50, 9)
  rivet(g, 50, H - 50, 9)
  rivet(g, W - 50, H - 50, 9)

  // 页眉：导视徽标 + 招牌字
  circle(g, 96, 104, 30, C.brass, 2)
  strokeMldIcon(g, 'ride', 96, 104, 38, C.cream, 1.7)
  txt(g, '笑满天 · 极跃勋章', 146, 118, `700 42px ${DISP}`, C.cream)
  caps(g, 'MERRYLAND BUNGEE MEDAL', 146, 146, 14, C.brass, 3.6)
  // 日夜票签
  const tag = s.night ? '星河夜场' : '碧湖日场'
  g.fillStyle = s.night ? C.navyD : C.mustard
  rr(g, W - 218, 78, 140, 44, 8)
  g.fill()
  g.strokeStyle = s.night ? C.brass : C.navy
  g.lineWidth = 1.6
  rr(g, W - 218, 78, 140, 44, 8)
  g.stroke()
  txt(g, tag, W - 148, 108, `600 22px ${DISP}`, s.night ? C.bulb : C.navy, 'center')

  // 主图
  hero.x = 60
  hero.y = 170
  hero.w = W - 120
  hero.h = 526
  // 实心夜底投影
  g.fillStyle = C.navyD
  g.fillRect(hero.x + 6, hero.y + 6, hero.w, hero.h)
  paintHero(g, input, hero)
  g.strokeStyle = C.cream
  g.lineWidth = 3
  g.strokeRect(hero.x, hero.y, hero.w, hero.h)
  g.strokeStyle = C.brass
  g.lineWidth = 1
  g.strokeRect(hero.x - 6, hero.y - 6, hero.w + 12, hero.h + 12)

  // 火漆评级巨印
  const sealY = hero.y + hero.h + 118
  waxSeal(g, 176, sealY, 96, s.grade, seedOf(s.serialNo))

  // 金色战绩条
  const barX = 316
  const barW = W - barX - 64
  g.fillStyle = C.navyD
  rr(g, barX + 4, sealY - 88 + 4, barW, 62, 8)
  g.fill()
  g.fillStyle = grad(g, barX, 0, barX + barW, 0, [
    [0, C.mustard],
    [0.5, C.bulb],
    [1, C.mustard],
  ])
  rr(g, barX, sealY - 88, barW, 62, 8)
  g.fill()
  txt(g, `总分 ${s.score}`, barX + 24, sealY - 46, `700 34px ${NUM}`, C.navy)
  txt(g, `「${s.title}」`, barX + barW - 24, sealY - 46, `700 28px ${DISP}`, C.navy, 'right')

  // 勇气段位绶带
  const ribY = sealY - 2
  const ribH = 54
  poly(g, C.redD, [
    barX - 18,
    ribY + 8,
    barX,
    ribY,
    barX,
    ribY + ribH,
    barX - 18,
    ribY + ribH - 8,
    barX - 8,
    ribY + ribH / 2,
  ])
  const rx2 = barX + barW
  poly(g, C.redD, [
    rx2 + 18,
    ribY + 8,
    rx2,
    ribY,
    rx2,
    ribY + ribH,
    rx2 + 18,
    ribY + ribH - 8,
    rx2 + 8,
    ribY + ribH / 2,
  ])
  g.fillStyle = C.red
  g.fillRect(barX, ribY, barW, ribH)
  g.strokeStyle = 'rgba(247, 237, 213, 0.5)'
  g.lineWidth = 1.2
  g.strokeRect(barX + 5, ribY + 5, barW - 10, ribH - 10)
  txt(g, `勇气段位 · ${rankName}`, barX + barW / 2, ribY + 36, `700 26px ${DISP}`, C.creamHi, 'center')
  if (streak > 1) txt(g, `连跳 ×${streak}`, barX + barW - 20, ribY + ribH + 30, `600 19px ${NUM}`, C.bulb, 'right')
  const tierMsg = `${bungeeTier(s.tier).name} · 获券 +${s.ticketsWon}`
  txt(g, tierMsg, barX + 20, ribY + ribH + 30, `500 19px ${DISP}`, 'rgba(247, 237, 213, 0.75)')

  // 四项战绩
  const sy = sealY + 128
  line(g, 64, sy - 26, W - 64, sy - 26, 'rgba(247, 237, 213, 0.3)', 1.2)
  statRow(g, s, 64, sy + 14, W - 128, C.bulb, 'rgba(247, 237, 213, 0.66)', 'rgba(247, 237, 213, 0.2)')

  // 页脚
  line(g, 64, H - 118, W - 64, H - 118, 'rgba(247, 237, 213, 0.3)', 1.2)
  txt(g, s.serialNo, 64, H - 76, `700 28px ${NUM}`, C.mustard)
  txt(g, '笑满天 · 63m 图腾蹦极塔', W / 2, H - 76, `500 19px ${DISP}`, 'rgba(247, 237, 213, 0.7)', 'center')
  txt(g, dateStr(d), W - 64, H - 76, `600 24px ${NUM}`, C.cream, 'right')
}

/* ---------- 版式三：黑金战神典藏 ---------- */

function frameBlackgold(g: Ctx, input: PosterInput, hero: {x: number; y: number; w: number; h: number}): void {
  const {summary: s, rankName, streak} = input
  const d = input.capturedAt ?? new Date()
  g.fillStyle = C.obsidian
  g.fillRect(0, 0, W, H)
  g.fillStyle = rg(g, W / 2, H * 0.34, 60, H * 0.7, [
    [0, 'rgba(232, 170, 54, 0.07)'],
    [1, 'rgba(232, 170, 54, 0)'],
  ])
  g.fillRect(0, 0, W, H)

  const goldStops: Stops = [
    [0, C.brass],
    [0.45, C.mustard],
    [0.55, C.bulb],
    [1, C.brass],
  ]
  const goldGrad = (x0: number, y0: number, x1: number, y1: number): CanvasGradient =>
    grad(g, x0, y0, x1, y1, goldStops)

  // 建筑级几何边线：外细线 + 内发丝线 + 四角装饰艺术阶梯托架
  g.strokeStyle = C.brass
  g.lineWidth = 2
  g.strokeRect(24, 24, W - 48, H - 48)
  g.strokeStyle = 'rgba(207, 161, 74, 0.45)'
  g.lineWidth = 0.8
  g.strokeRect(36, 36, W - 72, H - 72)
  const bracket = (cx: number, cy: number, sx: number, sy: number): void => {
    pline(g, C.mustard, 3, [cx + sx * 66, cy, cx, cy, cx, cy + sy * 66])
    pline(g, C.mustard, 1.4, [cx + sx * 46, cy + sy * 12, cx + sx * 12, cy + sy * 12, cx + sx * 12, cy + sy * 46])
    g.fillStyle = C.mustard
    g.fillRect(cx + sx * 22 - 3, cy + sy * 22 - 3, 6, 6)
  }
  bracket(24, 24, 1, 1)
  bracket(W - 24, 24, -1, 1)
  bracket(24, H - 24, 1, -1)
  bracket(W - 24, H - 24, -1, -1)

  // 烫金标题
  line(g, 120, 92, 330, 92, C.brass, 1.2)
  line(g, W - 330, 92, W - 120, 92, C.brass, 1.2)
  g.font = `700 52px ${DISP}`
  g.textAlign = 'center'
  g.fillStyle = goldGrad(0, 60, 0, 130)
  g.fillText('笑满天 · 天降战神', W / 2, 110)
  caps(g, 'MERRYLAND · SKYFALL WARLORD COLLECTION', W / 2, 144, 14, 'rgba(207, 161, 74, 0.85)', 4, 'center')

  // 主图
  hero.x = 70
  hero.y = 172
  hero.w = W - 140
  hero.h = 524
  paintHero(g, input, hero)
  g.strokeStyle = goldGrad(hero.x, hero.y, hero.x + hero.w, hero.y + hero.h)
  g.lineWidth = 2.4
  g.strokeRect(hero.x, hero.y, hero.w, hero.h)
  g.strokeStyle = 'rgba(207, 161, 74, 0.4)'
  g.lineWidth = 0.8
  g.strokeRect(hero.x + 8, hero.y + 8, hero.w - 16, hero.h - 16)

  // 超大鎏金评级徽章
  const by = hero.y + hero.h + 112
  const br = 88
  circle(g, W / 2, by, br, goldGrad(W / 2 - br, by - br, W / 2 + br, by + br), 4)
  circle(g, W / 2, by, br - 10, goldGrad(W / 2 - br, by - br, W / 2 + br, by + br), 1.2)
  // 放射刻度
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const r0 = br + 6
    const r1 = br + (i % 3 === 0 ? 18 : 11)
    const col = i % 3 === 0 ? C.mustard : 'rgba(207, 161, 74, 0.55)'
    line(g, W / 2 + ca * r0, by + sa * r0, W / 2 + ca * r1, by + sa * r1, col, i % 3 === 0 ? 2 : 1)
  }
  const gfs = s.grade.length >= 3 ? 62 : s.grade.length === 2 ? 76 : 92
  g.font = `700 ${gfs}px ${NUM}`
  g.fillStyle = goldGrad(W / 2 - 60, by - 50, W / 2 + 60, by + 50)
  g.textAlign = 'center'
  g.fillText(s.grade, W / 2, by + gfs * 0.34)
  // 两翼横饰 + 称号
  line(g, 96, by, W / 2 - br - 40, by, C.brass, 1.4)
  line(g, W / 2 + br + 40, by, W - 96, by, C.brass, 1.4)
  txt(g, `「${s.title}」`, (96 + W / 2 - br - 40) / 2, by - 14, `700 30px ${DISP}`, C.cream, 'center')
  txt(g, rankName, (96 + W / 2 - br - 40) / 2, by + 26, `500 20px ${DISP}`, C.mustard, 'center')
  const nightMsg = `${s.night ? '星河夜场' : '碧湖日场'} · ${bungeeTier(s.tier).name}`
  txt(g, nightMsg, (W / 2 + br + 40 + W - 96) / 2, by - 14, `600 22px ${DISP}`, C.cream, 'center')
  const hotMsg = streak > 1 ? `连跳热度 ×${streak}` : `获券 +${s.ticketsWon}`
  txt(g, hotMsg, (W / 2 + br + 40 + W - 96) / 2, by + 26, `500 20px ${DISP}`, C.mustard, 'center')

  // 精准厘米数据碑文
  const sy = by + br + 66
  line(g, 80, sy - 30, W - 80, sy - 30, 'rgba(207, 161, 74, 0.5)', 1)
  statRow(g, s, 80, sy + 12, W - 160, C.mustard, 'rgba(247, 237, 213, 0.6)', 'rgba(207, 161, 74, 0.3)')

  // 防伪纹饰（细密正弦玫瑰线）+ 尊享编码
  const fy = H - 96
  line(g, 80, fy - 42, W - 80, fy - 42, 'rgba(207, 161, 74, 0.5)', 1)
  g.save()
  g.translate(128, fy + 4)
  g.strokeStyle = 'rgba(207, 161, 74, 0.6)'
  g.lineWidth = 0.5
  for (let ring = 0; ring < 5; ring++) {
    g.beginPath()
    for (let a = 0; a <= Math.PI * 2 + 0.02; a += 0.02) {
      const rr2 = 20 + ring * 4 + Math.sin(a * 12 + ring) * 3
      const px = Math.cos(a) * rr2
      const py = Math.sin(a) * rr2 * 0.62
      if (a === 0) g.moveTo(px, py)
      else g.lineTo(px, py)
    }
    g.stroke()
  }
  g.restore()
  txt(g, '尊享编码', W / 2, fy - 10, `500 16px ${DISP}`, 'rgba(247, 237, 213, 0.55)', 'center')
  g.font = `700 32px ${NUM}`
  g.fillStyle = goldGrad(W / 2 - 140, fy, W / 2 + 140, fy + 34)
  g.textAlign = 'center'
  g.fillText(s.serialNo, W / 2, fy + 26)
  txt(g, dateStr(d), W - 96, fy + 8, `600 22px ${NUM}`, C.cream, 'right')
  caps(g, 'ANTI-COUNTERFEIT GUILLOTHE', W - 96, fy + 32, 10, 'rgba(207, 161, 74, 0.6)', 2, 'right')
}

/* ---------- 主入口 ---------- */

function paintHero(g: Ctx, input: PosterInput, hero: {x: number; y: number; w: number; h: number}): void {
  if (input.snapshot) drawSnapshot(g, input.snapshot, hero.x, hero.y, hero.w, hero.h)
  else paintIllustration(g, hero.x, hero.y, hero.w, hero.h, input.summary.night, seedOf(input.summary.serialNo))
}

/** 渲染 900×1200 典藏海报（3:4 社交竖幅）。 */
export function renderBungeePoster(input: PosterInput): HTMLCanvasElement {
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  const g = cv.getContext('2d')
  if (!g) return cv
  g.textBaseline = 'alphabetic'
  const hero = {x: 0, y: 0, w: 0, h: 0}
  if (input.frameId === 'enamel') frameEnamel(g, input, hero)
  else if (input.frameId === 'blackgold') frameBlackgold(g, input, hero)
  else framePostcard(g, input, hero)
  return cv
}

/** 安全触发 PNG 下载。 */
export function downloadPosterPng(canvas: HTMLCanvasElement, filename: string): void {
  if (typeof document === 'undefined') return
  try {
    const trigger = (href: string, revoke: boolean): void => {
      const a = document.createElement('a')
      a.href = href
      a.download = filename.endsWith('.png') ? filename : `${filename}.png`
      document.body.append(a)
      a.click()
      a.remove()
      if (revoke) setTimeout(() => URL.revokeObjectURL(href), 4000)
    }
    canvas.toBlob(blob => {
      if (blob) trigger(URL.createObjectURL(blob), true)
      else trigger(canvas.toDataURL('image/png'), false)
    }, 'image/png')
  } catch {
    /* 画布被污染等极端情况静默失败，不打断游玩 */
  }
}

/** 一键复制的中文炫耀战报（简洁带感，含厘米 / G / 连击 / 段位 / 认证编号）。 */
export function buildShareCopy(summary: BungeeRunSummary, rankName: string): string {
  const s = summary
  const cm = Math.round(s.clearanceM * 100)
  const lines = [
    `兴安笑满天 63m 图腾蹦极，我从塔顶纵身一跃——`,
    `离水面仅 ${cm}cm，峰值 ${s.peakG.toFixed(1)}G，穿环 ${s.ringsHit}/5${s.maxCombo > 1 ? `（最高 ×${s.maxCombo} 连击）` : ''}。`,
    `评级 ${s.grade} ·「${s.title}」· 段位「${rankName}」，总分 ${s.score}。`,
    `${s.night ? '星河夜场' : '碧湖日场'}认证编号 ${s.serialNo}，敢来比一跳吗？`,
  ]
  return lines.join('\n')
}
