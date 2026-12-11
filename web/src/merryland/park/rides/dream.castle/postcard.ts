/**
 * 笑满天 · 梦幻城堡 皇家烫金拍立得典藏明信片合成与下载器（浏览器端纯 Canvas2D，0 外部资源）。
 *
 * 博物馆级复古皇家手绘烫金审美，1200×900 横版象牙瓷白拍立得：
 * 深珐琅靛蓝 × 古董黄铜金双层细线装帧框 + 四角铜铆钉卷草角花；
 * 上半部 1104×620（16:10）画幅优先抓取实时 WebGL 画面（小画布亮度采样校验），
 * 抓不到像素时自动手绘一幅按主题配色的电影级城堡夜景星瀑剪影画；
 * 画幅右上角烫金蜡封徽印（评级 + 档位徽记）；
 * 下半部落款区：主标题 / 主题 / 寄语 + 限定流水编号 / 日期 / 12 枚星辰徽章点阵。
 * Node 环境安全返回 null / false，绝不抛异常。
 */

import { CASTLE_THEMES, PASS_TIERS } from './contract.ts'
import type { CastleTheme, PassTierId, PassTierSpec, ThemeId } from './contract.ts'

export interface PostcardInput {
  readonly serial: string
  readonly themeId: ThemeId
  readonly passTier: PassTierId
  readonly grade: 'B' | 'A' | 'S' | 'SS' | 'SSS'
  readonly score: number
  readonly maxCombo: number
  readonly emblemsCount: number
  readonly wish: string
  readonly dateText?: string
  readonly sourceCanvas?: HTMLCanvasElement | null
}

const W = 1200
const H = 900
const PHOTO_X = 48
const PHOTO_Y = 40
const PHOTO_W = 1104
const PHOTO_H = 620

const PAPER = '#F7EDD5'
const NAVY = '#1C2B55'
const NAVY_DEEP = '#111A36'
const BRASS = '#CFA14A'
const INK = '#241F18'
const MUTED = '#7A6B52'
const BRONZE = '#5C4632'

const SERIF = '"Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", sans-serif'
const MONO = '"SF Mono", "Menlo", "Consolas", "Courier New", monospace'
const LATIN = '"Avenir Next", "Gill Sans", Georgia, serif'

function hexCss(h: number): string {
  return `#${h.toString(16).padStart(6, '0')}`
}

function hexA(h: number, a: number): string {
  const r = (h >> 16) & 255
  const g = (h >> 8) & 255
  const b = h & 255
  return `rgba(${r},${g},${b},${a})`
}

/** 确定性伪随机（纸纹 / 星空 / 烟花肌理，可复现）。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function themeOf(id: ThemeId): CastleTheme {
  return CASTLE_THEMES.find((t) => t.id === id) ?? CASTLE_THEMES[0]
}

function tierOf(id: PassTierId): PassTierSpec {
  return PASS_TIERS.find((t) => t.id === id) ?? PASS_TIERS[0]
}

const SEAL_TIER_LABEL: Readonly<Record<PassTierId, string>> = {
  standard: '星光漫游',
  royal: '皇家星光',
  sovereign: '城堡之主',
}

function formatSerial(serial: string): string {
  const s = serial.trim()
  if (!s) return 'NO. MLD-DC-0001'
  if (/^NO\./i.test(s)) return s.toUpperCase()
  const digits = s.replace(/\D/g, '')
  if (digits) return `NO. MLD-DC-${digits.padStart(4, '0')}`
  return `NO. MLD-DC-${s.toUpperCase()}`
}

function todayText(): string {
  const now = new Date()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}.${mm}.${dd}`
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text
  let t = text
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1)
  return `${t}…`
}

function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, points = 5, inner = 0.46): void {
  ctx.beginPath()
  for (let k = 0; k < points * 2; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / points
    const rr = k % 2 === 0 ? r : r * inner
    const x = cx + Math.cos(a) * rr
    const y = cy + Math.sin(a) * rr
    if (k === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

function sparkle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, alpha: number): void {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.strokeStyle = color
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(cx - r, cy)
  ctx.lineTo(cx + r, cy)
  ctx.moveTo(cx, cy - r)
  ctx.lineTo(cx, cy + r)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(cx, cy, Math.max(0.8, r * 0.16), 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

/** 沿圆弧排布字符（蜡封徽印环形铭文）。 */
function arcText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  centerAngle: number,
  spread: number,
  font: string,
  color: string,
): void {
  ctx.save()
  ctx.font = font
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const n = text.length
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1)
    const a = centerAngle - spread / 2 + spread * t
    ctx.save()
    ctx.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius)
    ctx.rotate(a + Math.PI / 2)
    ctx.fillText(text[i], 0, 0)
    ctx.restore()
  }
  ctx.restore()
}

/** 象牙瓷白纸底 + 细微手绘水彩纸纹（晕染斑 + 颗粒 + 纤维）。 */
function drawPaper(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, W, H)
  const rnd = lcg(20261207)
  for (let i = 0; i < 9; i++) {
    const x = rnd() * W
    const y = rnd() * H
    const r = 130 + rnd() * 260
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, i % 2 === 0 ? 'rgba(212, 178, 118, 0.05)' : 'rgba(255, 250, 236, 0.07)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  for (let i = 0; i < 1500; i++) {
    const x = rnd() * W
    const y = rnd() * H
    ctx.fillStyle = i % 2 === 0 ? 'rgba(120, 94, 52, 0.045)' : 'rgba(255, 252, 240, 0.06)'
    ctx.fillRect(x, y, 1.4, 1.4)
  }
  ctx.strokeStyle = 'rgba(150, 122, 74, 0.05)'
  ctx.lineWidth = 0.8
  for (let i = 0; i < 56; i++) {
    const x = rnd() * W
    const y = rnd() * H
    const len = 16 + rnd() * 42
    const a = rnd() * Math.PI
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len)
    ctx.stroke()
  }
}

/** 单角复古铜铆钉卷草角花（四角镜像复用）。 */
function drawCornerFlourish(ctx: CanvasRenderingContext2D, x: number, y: number, fx: number, fy: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(fx, fy)
  ctx.strokeStyle = BRASS
  ctx.lineCap = 'round'
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(0, 50)
  ctx.lineTo(0, 0)
  ctx.lineTo(50, 0)
  ctx.stroke()
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(7, 47)
  ctx.bezierCurveTo(7, 22, 22, 7, 47, 7)
  ctx.stroke()
  // 卷草螺线
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(12, 36)
  ctx.bezierCurveTo(15, 23, 23, 15, 36, 12)
  ctx.bezierCurveTo(42, 10.6, 45, 14.4, 42.2, 17.6)
  ctx.bezierCurveTo(40, 20, 36.6, 18.4, 37.6, 15.6)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(36, 12)
  ctx.bezierCurveTo(30, 18, 24, 24, 18, 30)
  ctx.bezierCurveTo(15.4, 32.8, 11.6, 31, 13.2, 27.8)
  ctx.stroke()
  // 叶芽点
  ctx.fillStyle = BRASS
  for (const [lx, ly, lr] of [[27, 27, 2.1], [33, 21, 1.6], [21, 33, 1.6]] as const) {
    ctx.beginPath()
    ctx.arc(lx, ly, lr, 0, Math.PI * 2)
    ctx.fill()
  }
  // 铜铆钉（渐变圆帽 + 高光 + 十字槽）
  const rivet = ctx.createRadialGradient(12, 12, 1, 14, 14, 9)
  rivet.addColorStop(0, '#F2D998')
  rivet.addColorStop(0.55, '#CFA14A')
  rivet.addColorStop(1, '#7C5B24')
  ctx.beginPath()
  ctx.arc(14, 14, 7.4, 0, Math.PI * 2)
  ctx.fillStyle = rivet
  ctx.fill()
  ctx.strokeStyle = 'rgba(70, 50, 18, 0.6)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(11.6, 11.4, 2, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(255, 240, 200, 0.85)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(80, 58, 22, 0.55)'
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(10.5, 14)
  ctx.lineTo(17.5, 14)
  ctx.moveTo(14, 10.5)
  ctx.lineTo(14, 17.5)
  ctx.stroke()
  ctx.restore()
}

/** 深珐琅靛蓝 × 古董黄铜金双层细线装帧框 + 四角角花。 */
function drawFrame(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 2.6
  ctx.strokeRect(18, 18, W - 36, H - 36)
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 1.3
  ctx.strokeRect(27, 27, W - 54, H - 54)
  ctx.strokeStyle = hexA(0xcfa14a, 0.4)
  ctx.lineWidth = 0.8
  ctx.strokeRect(33, 33, W - 66, H - 66)
  drawCornerFlourish(ctx, 18, 18, 1, 1)
  drawCornerFlourish(ctx, W - 18, 18, -1, 1)
  drawCornerFlourish(ctx, 18, H - 18, 1, -1)
  drawCornerFlourish(ctx, W - 18, H - 18, -1, -1)
}

/**
 * 抓取实时 WebGL 画布：先绘到临时小画布采样亮度均值，
 * 纯黑 / 无像素（preserveDrawingBuffer 未开）/ 跨域污染一律判失败返回 null。
 */
function captureScene(source: HTMLCanvasElement | null | undefined): HTMLCanvasElement | null {
  const src = source ?? document.querySelector('canvas')
  if (!src || src.width < 4 || src.height < 4) return null
  try {
    const probe = document.createElement('canvas')
    probe.width = 64
    probe.height = 40
    const pctx = probe.getContext('2d', { willReadFrequently: true })
    if (!pctx) return null
    pctx.drawImage(src, 0, 0, 64, 40)
    const data = pctx.getImageData(0, 0, 64, 40).data
    let sum = 0
    let bright = 0
    for (let i = 0; i < data.length; i += 4) {
      const lum = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
      sum += lum
      if (lum > 24) bright++
    }
    const mean = sum / (64 * 40)
    if (mean < 6 || bright < 12) return null
    return src
  } catch {
    return null
  }
}

/** 等比 cover 裁切实机画面贴入画幅 + 极克制暖金暗角与细微高光星芒。 */
function drawCoverPhoto(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement): void {
  const sw = src.width
  const sh = src.height
  const targetAr = PHOTO_W / PHOTO_H
  const srcAr = sw / sh
  let sx = 0
  let sy = 0
  let cw = sw
  let ch = sh
  if (srcAr > targetAr) {
    cw = Math.round(sh * targetAr)
    sx = Math.round((sw - cw) / 2)
  } else {
    ch = Math.round(sw / targetAr)
    sy = Math.round((sh - ch) / 2)
  }
  ctx.drawImage(src, sx, sy, cw, ch, PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H)
  photoTreatment(ctx)
}

/** 画幅统一暖金处理：薄纱 + 暗角 + 星芒（实机与手绘共用）。 */
function photoTreatment(ctx: CanvasRenderingContext2D): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H)
  ctx.clip()
  ctx.fillStyle = 'rgba(207, 161, 74, 0.05)'
  ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H)
  const cx = PHOTO_X + PHOTO_W / 2
  const cy = PHOTO_Y + PHOTO_H / 2
  const vig = ctx.createRadialGradient(cx, cy, PHOTO_H * 0.42, cx, cy, PHOTO_W * 0.62)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(46, 28, 8, 0.3)')
  ctx.fillStyle = vig
  ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H)
  const rnd = lcg(77120)
  for (let i = 0; i < 5; i++) {
    const x = PHOTO_X + 60 + rnd() * (PHOTO_W - 120)
    const y = PHOTO_Y + 30 + rnd() * 180
    sparkle(ctx, x, y, 4 + rnd() * 4, '#FFE9B8', 0.24 + rnd() * 0.16)
  }
  ctx.restore()
}

/** 鱼鳞纹尖塔锥顶（双层鳞甲 + 黄铜描边 + 塔刹金珠）。 */
function drawScaleSpire(
  ctx: CanvasRenderingContext2D,
  cx: number,
  baseY: number,
  halfW: number,
  tipY: number,
  body: string,
  scale: string,
): void {
  ctx.beginPath()
  ctx.moveTo(cx - halfW, baseY)
  ctx.quadraticCurveTo(cx - halfW * 0.5, baseY - (baseY - tipY) * 0.42, cx, tipY)
  ctx.quadraticCurveTo(cx + halfW * 0.5, baseY - (baseY - tipY) * 0.42, cx + halfW, baseY)
  ctx.closePath()
  ctx.fillStyle = body
  ctx.fill()
  ctx.save()
  ctx.clip()
  ctx.strokeStyle = scale
  ctx.lineWidth = 1
  const rows = 6
  for (let r = 0; r < rows; r++) {
    const y = tipY + ((baseY - tipY) * (r + 1)) / rows
    const w = halfW * ((r + 1) / rows) + 4
    const n = Math.max(2, Math.round(w / 6))
    for (let k = -n; k <= n; k++) {
      ctx.beginPath()
      ctx.arc(cx + (k * w) / n, y, w / n / 1.6, Math.PI * 0.15, Math.PI * 0.85)
      ctx.stroke()
    }
  }
  ctx.restore()
  ctx.strokeStyle = 'rgba(207, 161, 74, 0.5)'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(cx - halfW, baseY)
  ctx.quadraticCurveTo(cx - halfW * 0.5, baseY - (baseY - tipY) * 0.42, cx, tipY)
  ctx.quadraticCurveTo(cx + halfW * 0.5, baseY - (baseY - tipY) * 0.42, cx + halfW, baseY)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(cx, tipY)
  ctx.lineTo(cx, tipY - 10)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(cx, tipY - 12, 2.6, 0, Math.PI * 2)
  ctx.fillStyle = '#FFDF8A'
  ctx.fill()
}

/** 发光拱窗。 */
function litWindow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: number): void {
  const g = ctx.createRadialGradient(x, y + h * 0.4, 1, x, y + h * 0.4, w * 2.4)
  g.addColorStop(0, hexA(color, 0.34))
  g.addColorStop(1, hexA(color, 0))
  ctx.fillStyle = g
  ctx.fillRect(x - w * 2.4, y - w, w * 4.8, h + w * 2)
  ctx.beginPath()
  ctx.moveTo(x - w / 2, y + h)
  ctx.lineTo(x - w / 2, y + w / 2)
  ctx.arc(x, y + w / 2, w / 2, Math.PI, 0)
  ctx.lineTo(x + w / 2, y + h)
  ctx.closePath()
  ctx.fillStyle = hexA(color, 0.92)
  ctx.fill()
}

/** 彩绘玫瑰花窗（12 瓣琉璃 + 辐条 + 光晕）。 */
function drawRoseWindow(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, theme: CastleTheme): void {
  const glow = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 2.6)
  glow.addColorStop(0, hexA(theme.accent, 0.4))
  glow.addColorStop(1, hexA(theme.accent, 0))
  ctx.fillStyle = glow
  ctx.fillRect(cx - r * 2.6, cy - r * 2.6, r * 5.2, r * 5.2)
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fillStyle = hexA(theme.portalDeep, 0.9)
  ctx.fill()
  const petalColors = [theme.primary, theme.accent, theme.beam]
  for (let k = 0; k < 12; k++) {
    const a0 = (k / 12) * Math.PI * 2 - Math.PI / 2
    const a1 = ((k + 1) / 12) * Math.PI * 2 - Math.PI / 2
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a0) * r * 0.24, cy + Math.sin(a0) * r * 0.24)
    ctx.arc(cx, cy, r * 0.86, a0 + 0.03, a1 - 0.03)
    ctx.lineTo(cx + Math.cos(a1) * r * 0.24, cy + Math.sin(a1) * r * 0.24)
    ctx.closePath()
    ctx.fillStyle = hexA(petalColors[k % 3], 0.88)
    ctx.fill()
  }
  ctx.strokeStyle = 'rgba(17, 26, 54, 0.85)'
  ctx.lineWidth = 2
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 - Math.PI / 2
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * r * 0.2, cy + Math.sin(a) * r * 0.2)
    ctx.lineTo(cx + Math.cos(a) * r * 0.9, cy + Math.sin(a) * r * 0.9)
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.2, 0, Math.PI * 2)
  ctx.fillStyle = '#FFF6E3'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 2.6
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.9, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(17, 26, 54, 0.7)'
  ctx.lineWidth = 1.4
  ctx.stroke()
}

/** 单发星瀑烟花（放射拖尾 + 垂落星雨）。 */
function drawFirework(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  colorA: number,
  colorB: number,
  rnd: () => number,
): void {
  const rays = 26
  for (let k = 0; k < rays; k++) {
    const a = (k / rays) * Math.PI * 2 + rnd() * 0.12
    const len = r * (0.62 + rnd() * 0.38)
    const droop = len * 0.24
    const ex = cx + Math.cos(a) * len
    const ey = cy + Math.sin(a) * len + droop
    const mx = cx + Math.cos(a) * len * 0.6
    const my = cy + Math.sin(a) * len * 0.6 + droop * 0.25
    const color = k % 2 === 0 ? colorA : colorB
    const g = ctx.createLinearGradient(cx, cy, ex, ey)
    g.addColorStop(0, hexA(color, 0.05))
    g.addColorStop(0.7, hexA(color, 0.7))
    g.addColorStop(1, hexA(color, 0.06))
    ctx.strokeStyle = g
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * r * 0.12, cy + Math.sin(a) * r * 0.12)
    ctx.quadraticCurveTo(mx, my, ex, ey)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(ex, ey, 1.6 + rnd() * 1.2, 0, Math.PI * 2)
    ctx.fillStyle = hexA(color, 0.85)
    ctx.fill()
  }
  // 垂落星瀑
  for (let k = 0; k < 12; k++) {
    const x = cx + (rnd() - 0.5) * r * 1.5
    const y = cy + r * 0.5 + rnd() * r * 1.1
    ctx.beginPath()
    ctx.arc(x, y, 0.9 + rnd() * 1.1, 0, Math.PI * 2)
    ctx.fillStyle = hexA(k % 2 === 0 ? colorA : colorB, 0.5 - (y - cy) / (r * 4))
    ctx.fill()
  }
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 0.3)
  core.addColorStop(0, 'rgba(255, 246, 220, 0.85)')
  core.addColorStop(1, hexA(colorA, 0))
  ctx.fillStyle = core
  ctx.fillRect(cx - r * 0.3, cy - r * 0.3, r * 0.6, r * 0.6)
}

/**
 * 电影级手绘风梦幻城堡夜景星瀑剪影画（WebGL 抓帧失败时的典藏回落画）。
 * 渐变星穹 + 双层鱼鳞尖塔剪影 + 发光玫瑰花窗 + 许愿泉倒影 + 五塔星瀑烟花。
 */
function drawFallbackScene(ctx: CanvasRenderingContext2D, theme: CastleTheme): void {
  ctx.save()
  ctx.translate(PHOTO_X, PHOTO_Y)
  ctx.beginPath()
  ctx.rect(0, 0, PHOTO_W, PHOTO_H)
  ctx.clip()
  const w = PHOTO_W
  const horizon = 470
  const cx = w / 2
  const rnd = lcg(4180226)

  // 星穹夜空
  const sky = ctx.createLinearGradient(0, 0, 0, horizon)
  sky.addColorStop(0, '#0A102C')
  sky.addColorStop(0.55, hexCss(theme.portalDeep))
  sky.addColorStop(1, hexA(theme.primary, 0.22))
  ctx.fillStyle = '#0A102C'
  ctx.fillRect(0, 0, w, PHOTO_H)
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, w, horizon)
  const halo = ctx.createRadialGradient(cx, horizon - 40, 40, cx, horizon - 40, 420)
  halo.addColorStop(0, hexA(theme.beam, 0.16))
  halo.addColorStop(1, hexA(theme.beam, 0))
  ctx.fillStyle = halo
  ctx.fillRect(0, 0, w, horizon)

  // 满天星
  for (let i = 0; i < 150; i++) {
    const x = rnd() * w
    const y = rnd() * (horizon - 120)
    const rr = 0.5 + rnd() * 1.2
    ctx.beginPath()
    ctx.arc(x, y, rr, 0, Math.PI * 2)
    ctx.fillStyle = `rgba(255, 244, 214, ${0.2 + rnd() * 0.55})`
    ctx.fill()
  }
  for (let i = 0; i < 8; i++) {
    sparkle(ctx, rnd() * w, rnd() * 240, 3.4 + rnd() * 3.4, '#FFEFC8', 0.4 + rnd() * 0.3)
  }

  // 明月
  const moonG = ctx.createRadialGradient(168, 104, 8, 168, 104, 96)
  moonG.addColorStop(0, 'rgba(255, 246, 220, 0.5)')
  moonG.addColorStop(1, 'rgba(255, 246, 220, 0)')
  ctx.fillStyle = moonG
  ctx.fillRect(72, 8, 192, 192)
  ctx.beginPath()
  ctx.arc(168, 104, 30, 0, Math.PI * 2)
  ctx.fillStyle = '#FFF3D2'
  ctx.fill()
  ctx.fillStyle = 'rgba(214, 190, 140, 0.35)'
  for (const [mx, my, mr] of [[160, 96, 5], [178, 112, 3.6], [166, 118, 2.6]] as const) {
    ctx.beginPath()
    ctx.arc(mx, my, mr, 0, Math.PI * 2)
    ctx.fill()
  }

  // 远景桂林喀斯特峰峦两层
  const hills = (baseY: number, amp: number, color: string, seed: number) => {
    const r2 = lcg(seed)
    ctx.beginPath()
    ctx.moveTo(0, baseY)
    let x = 0
    while (x < w) {
      const hw = 60 + r2() * 110
      const hh = amp * (0.5 + r2() * 0.5)
      ctx.quadraticCurveTo(x + hw / 2, baseY - hh, x + hw, baseY)
      x += hw
    }
    ctx.lineTo(w, horizon)
    ctx.lineTo(0, horizon)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  hills(horizon - 26, 96, '#0E1734', 91)
  hills(horizon - 8, 62, '#131F42', 17)

  // ── 城堡剪影 ──
  const body = '#0A1128'
  const scaleLine = 'rgba(66, 88, 148, 0.5)'
  const crenel = (x0: number, x1: number, y: number, step: number, h: number) => {
    ctx.fillStyle = body
    for (let x = x0; x < x1; x += step * 2) ctx.fillRect(x, y - h, step, h)
  }
  // 主楼
  ctx.fillStyle = body
  ctx.fillRect(cx - 112, 252, 224, horizon - 252)
  crenel(cx - 112, cx + 112, 252, 12, 14)
  // 侧翼城墙
  ctx.fillRect(cx - 348, 336, 236, horizon - 336)
  ctx.fillRect(cx + 112, 336, 236, horizon - 336)
  crenel(cx - 348, cx - 112, 336, 11, 12)
  crenel(cx + 112, cx + 348, 336, 11, 12)
  // 五塔塔身
  const towers: readonly (readonly [number, number, number, number])[] = [
    [cx, 168, 34, 84],
    [cx - 210, 226, 32, 140],
    [cx + 210, 226, 32, 140],
    [cx - 330, 272, 28, 196],
    [cx + 330, 272, 28, 196],
  ]
  for (const [tx, topY, halfW, tipY] of towers) {
    ctx.fillStyle = body
    ctx.fillRect(tx - halfW * 0.82, topY, halfW * 1.64, horizon - topY)
    ctx.fillRect(tx - halfW, topY - 6, halfW * 2, 10)
    drawScaleSpire(ctx, tx, topY - 4, halfW + 6, tipY, body, scaleLine)
  }
  // 主楼中央高塔加冠
  ctx.fillStyle = body
  ctx.fillRect(cx - 30, 168, 60, 90)

  // 正门发光拱门
  const gateG = ctx.createLinearGradient(cx, horizon - 100, cx, horizon)
  gateG.addColorStop(0, hexA(theme.beam, 0.9))
  gateG.addColorStop(1, hexA(theme.primary, 0.55))
  ctx.beginPath()
  ctx.moveTo(cx - 30, horizon)
  ctx.lineTo(cx - 30, horizon - 66)
  ctx.arc(cx, horizon - 66, 30, Math.PI, 0)
  ctx.lineTo(cx + 30, horizon)
  ctx.closePath()
  ctx.fillStyle = gateG
  ctx.fill()
  const gateHalo = ctx.createRadialGradient(cx, horizon - 50, 6, cx, horizon - 50, 110)
  gateHalo.addColorStop(0, hexA(theme.beam, 0.3))
  gateHalo.addColorStop(1, hexA(theme.beam, 0))
  ctx.fillStyle = gateHalo
  ctx.fillRect(cx - 110, horizon - 160, 220, 160)

  // 玫瑰花窗 + 拱窗灯
  drawRoseWindow(ctx, cx, 306, 44, theme)
  litWindow(ctx, cx - 70, 380, 13, 26, theme.beam)
  litWindow(ctx, cx + 70, 380, 13, 26, theme.beam)
  for (const [tx, topY] of towers) {
    litWindow(ctx, tx, topY + 34, 11, 22, theme.beam)
    litWindow(ctx, tx, topY + 84, 11, 22, theme.primary)
  }
  litWindow(ctx, cx - 160, 372, 10, 20, theme.beam)
  litWindow(ctx, cx + 160, 372, 10, 20, theme.beam)
  litWindow(ctx, cx - 270, 384, 10, 20, theme.primary)
  litWindow(ctx, cx + 270, 384, 10, 20, theme.primary)

  // ── 水面与倒影 ──
  const water = ctx.createLinearGradient(0, horizon, 0, PHOTO_H)
  water.addColorStop(0, '#0C1430')
  water.addColorStop(1, '#060B1C')
  ctx.fillStyle = water
  ctx.fillRect(0, horizon, w, PHOTO_H - horizon)
  for (const [tx] of towers) {
    const rg = ctx.createLinearGradient(0, horizon, 0, horizon + 104)
    rg.addColorStop(0, hexA(theme.beam, 0.16))
    rg.addColorStop(1, hexA(theme.beam, 0))
    ctx.fillStyle = rg
    ctx.fillRect(tx - 14, horizon, 28, 104)
  }
  const roseRef = ctx.createRadialGradient(cx, horizon + 52, 4, cx, horizon + 52, 64)
  roseRef.addColorStop(0, hexA(theme.accent, 0.3))
  roseRef.addColorStop(1, hexA(theme.accent, 0))
  ctx.fillStyle = roseRef
  ctx.fillRect(cx - 64, horizon, 128, 116)
  const moonRef = ctx.createLinearGradient(0, horizon, 0, horizon + 80)
  moonRef.addColorStop(0, 'rgba(255, 243, 210, 0.22)')
  moonRef.addColorStop(1, 'rgba(255, 243, 210, 0)')
  ctx.fillStyle = moonRef
  ctx.fillRect(156, horizon, 24, 80)
  ctx.strokeStyle = 'rgba(255, 240, 205, 0.14)'
  ctx.lineWidth = 1
  for (let i = 0; i < 26; i++) {
    const y = horizon + 8 + rnd() * (PHOTO_H - horizon - 20)
    const x = rnd() * w
    const len = 14 + rnd() * 46
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + len, y)
    ctx.stroke()
  }

  // ── 前景许愿泉 ──
  const fx = cx
  const fy = 566
  ctx.beginPath()
  ctx.ellipse(fx, fy, 152, 26, 0, 0, Math.PI * 2)
  ctx.fillStyle = hexA(theme.water, 0.42)
  ctx.fill()
  ctx.strokeStyle = 'rgba(207, 161, 74, 0.75)'
  ctx.lineWidth = 2.4
  ctx.stroke()
  ctx.beginPath()
  ctx.ellipse(fx, fy, 138, 21, 0, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(255, 240, 205, 0.2)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = '#0A1128'
  ctx.fillRect(fx - 7, fy - 34, 14, 30)
  ctx.beginPath()
  ctx.ellipse(fx, fy - 34, 20, 5, 0, 0, Math.PI * 2)
  ctx.fillStyle = '#0A1128'
  ctx.fill()
  ctx.strokeStyle = hexA(theme.beam, 0.8)
  ctx.lineWidth = 1.6
  for (const dir of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(fx, fy - 40)
    ctx.quadraticCurveTo(fx + dir * 26, fy - 66, fx + dir * 44, fy - 12)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(fx, fy - 40)
    ctx.quadraticCurveTo(fx + dir * 12, fy - 74, fx + dir * 22, fy - 16)
    ctx.stroke()
  }
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2
    const rr = rnd()
    ctx.beginPath()
    ctx.arc(fx + Math.cos(a) * 120 * rr, fy + Math.sin(a) * 17 * rr, 0.9 + rnd(), 0, Math.PI * 2)
    ctx.fillStyle = hexA(theme.beam, 0.4 + rnd() * 0.4)
    ctx.fill()
  }
  sparkle(ctx, fx, fy - 72, 6, '#FFF3D2', 0.8)

  // ── 五塔星瀑烟花 ──
  const bursts: readonly (readonly [number, number, number])[] = [
    [cx, 62, 88],
    [cx - 210, 112, 62],
    [cx + 210, 112, 62],
    [cx - 330, 168, 48],
    [cx + 330, 168, 48],
  ]
  for (let i = 0; i < bursts.length; i++) {
    const [bx, by, br] = bursts[i]
    drawFirework(ctx, bx, by, br, theme.fireworkA, theme.fireworkB, rnd)
  }

  // 温润颗粒
  for (let i = 0; i < 240; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 240, 208, 0.04)' : 'rgba(10, 12, 26, 0.05)'
    ctx.fillRect(rnd() * w, rnd() * PHOTO_H, 1.4, 1.4)
  }
  ctx.restore()
  photoTreatment(ctx)
}

/** 画幅黄铜描边 + 内衬靛蓝细线。 */
function drawPhotoBorder(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 2.4
  ctx.strokeRect(PHOTO_X - 1, PHOTO_Y - 1, PHOTO_W + 2, PHOTO_H + 2)
  ctx.strokeStyle = hexA(0x1c2b55, 0.55)
  ctx.lineWidth = 1
  ctx.strokeRect(PHOTO_X + 4, PHOTO_Y + 4, PHOTO_W - 8, PHOTO_H - 8)
}

/** 烫金圆形复古蜡封徽印（评级 + 档位徽记 + 环形铭文）。 */
function drawWaxSeal(ctx: CanvasRenderingContext2D, input: PostcardInput): void {
  const cx = PHOTO_X + PHOTO_W - 88
  const cy = PHOTO_Y + 92
  const r = 62
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-7 * Math.PI) / 180)
  // 投影
  ctx.beginPath()
  ctx.arc(3, 5, r + 4, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(20, 14, 4, 0.3)'
  ctx.fill()
  // 蜡缘波浪瓣
  const wax = ctx.createRadialGradient(-r * 0.3, -r * 0.34, r * 0.1, 0, 0, r + 8)
  wax.addColorStop(0, '#F0D48C')
  wax.addColorStop(0.55, '#CFA14A')
  wax.addColorStop(1, '#8A6526')
  ctx.fillStyle = wax
  const bumps = 22
  for (let i = 0; i < bumps; i++) {
    const a = (i / bumps) * Math.PI * 2
    ctx.beginPath()
    ctx.arc(Math.cos(a) * (r - 3), Math.sin(a) * (r - 3), 8.4, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.fill()
  // 压印双环
  ctx.beginPath()
  ctx.arc(0, 0, r - 8, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(110, 78, 26, 0.65)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, r - 12, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(255, 233, 176, 0.7)'
  ctx.lineWidth = 1
  ctx.stroke()
  // 环形铭文
  arcText(ctx, 'MERRYLAND', 0, 0, r - 20, -Math.PI / 2, Math.PI * 0.62, `700 10px ${LATIN}`, BRONZE)
  arcText(ctx, 'DREAM CASTLE', 0, 0, r - 20, Math.PI / 2, Math.PI * 0.72, `700 9px ${LATIN}`, BRONZE)
  // 评级压凸字
  const grade = input.grade
  const gSize = grade.length >= 3 ? 34 : grade.length === 2 ? 40 : 46
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `800 ${gSize}px Georgia, ${SERIF}`
  ctx.fillStyle = 'rgba(255, 240, 200, 0.75)'
  ctx.fillText(grade, 1.4, -4 + 1.6)
  ctx.fillStyle = NAVY_DEEP
  ctx.fillText(grade, 0, -4)
  // 侧星
  ctx.fillStyle = 'rgba(28, 43, 85, 0.75)'
  starPath(ctx, -38, -4, 5.4)
  ctx.fill()
  starPath(ctx, 38, -4, 5.4)
  ctx.fill()
  // 档位徽记
  ctx.font = `700 13px ${SERIF}`
  ctx.fillStyle = BRONZE
  ctx.fillText(SEAL_TIER_LABEL[input.passTier], 0, 24)
  ctx.font = `600 8.5px ${LATIN}`
  ctx.fillStyle = 'rgba(92, 70, 50, 0.8)'
  ctx.fillText(tierOf(input.passTier).badge, 0, 38)
  ctx.restore()
}

/** 画幅与落款区之间的黄铜分隔饰线。 */
function drawDivider(ctx: CanvasRenderingContext2D): void {
  const y = PHOTO_Y + PHOTO_H + 22
  ctx.strokeStyle = hexA(0xcfa14a, 0.55)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(64, y)
  ctx.lineTo(W / 2 - 34, y)
  ctx.moveTo(W / 2 + 34, y)
  ctx.lineTo(W - 64, y)
  ctx.stroke()
  ctx.save()
  ctx.translate(W / 2, y)
  ctx.rotate(Math.PI / 4)
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 1.4
  ctx.strokeRect(-5, -5, 10, 10)
  ctx.restore()
  ctx.fillStyle = BRASS
  for (const dx of [-22, 22]) {
    ctx.beginPath()
    ctx.arc(W / 2 + dx, y, 1.8, 0, Math.PI * 2)
    ctx.fill()
  }
}

/** 下半部落款区：左侧标题 / 主题 / 寄语，右侧编号 / 日期 / 12 枚星辰徽章点阵。 */
function drawSignature(ctx: CanvasRenderingContext2D, input: PostcardInput, theme: CastleTheme): void {
  const left = 64
  const right = W - 64
  ctx.textBaseline = 'alphabetic'

  // 左：主标题
  ctx.textAlign = 'left'
  ctx.fillStyle = INK
  ctx.font = `800 36px ${SANS}`
  ctx.fillText('兴安笑满天 · 梦幻城堡', left, 728)
  // 主题名 + 副题
  ctx.font = `700 23px ${SERIF}`
  ctx.fillStyle = '#A87E2E'
  ctx.fillText(theme.name, left, 766)
  const nameW = ctx.measureText(theme.name).width
  ctx.font = `400 16px ${SANS}`
  ctx.fillStyle = MUTED
  ctx.fillText(` · ${theme.subtitle}`, left + nameW, 766)
  // 寄语
  const wish = input.wish.trim() || '今夜，五座星塔为我绽放。'
  ctx.font = `400 21px ${SERIF}`
  ctx.fillStyle = INK
  ctx.globalAlpha = 0.88
  ctx.fillText(fitText(ctx, `「${wish}」`, 660), left, 804)
  ctx.globalAlpha = 1
  // 战绩小字
  ctx.font = `600 14px ${SANS}`
  ctx.fillStyle = MUTED
  const stats =
    input.score > 0
      ? `星辉积分 ${input.score.toLocaleString('en-US')} · 最高连击 ×${input.maxCombo} · ${SEAL_TIER_LABEL[input.passTier]}`
      : `初临星殿 · ${SEAL_TIER_LABEL[input.passTier]}`
  ctx.fillText(stats, left, 836)

  // 右：限定流水编号 + 日期
  ctx.textAlign = 'right'
  ctx.fillStyle = NAVY
  ctx.font = `700 22px ${MONO}`
  ctx.fillText(formatSerial(input.serial), right, 722)
  ctx.fillStyle = MUTED
  ctx.font = `500 15px ${MONO}`
  ctx.fillText(input.dateText?.trim() || todayText(), right, 750)

  // 12 枚星辰徽章点阵（2×6，已点亮实心金星 / 未点亮空心浅环）
  const count = Math.max(0, Math.min(12, Math.floor(input.emblemsCount) || 0))
  ctx.font = `600 13px ${SANS}`
  ctx.fillStyle = MUTED
  ctx.fillText(`星辰徽章 ${count} / 12`, right, 780)
  const gap = 26
  const cols = 6
  const x0 = right - (cols - 1) * gap - 8
  for (let i = 0; i < 12; i++) {
    const col = i % cols
    const row = Math.floor(i / cols)
    const x = x0 + col * gap
    const y = 802 + row * 26
    if (i < count) {
      const g = ctx.createRadialGradient(x - 2, y - 2, 1, x, y, 9)
      g.addColorStop(0, '#FFE9A8')
      g.addColorStop(1, '#CFA14A')
      starPath(ctx, x, y, 8.4)
      ctx.fillStyle = g
      ctx.fill()
      ctx.strokeStyle = '#8A6526'
      ctx.lineWidth = 0.8
      ctx.stroke()
    } else {
      ctx.beginPath()
      ctx.arc(x, y, 6.2, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(207, 161, 74, 0.42)'
      ctx.lineWidth = 1.3
      ctx.stroke()
    }
  }

  // 页脚
  ctx.textAlign = 'left'
  ctx.fillStyle = hexA(0x7a6b52, 0.85)
  ctx.font = `600 11px ${LATIN}`
  ctx.fillText('MERRYLAND GUILIN · DREAM CASTLE — ROYAL FOIL POSTCARD COLLECTION', left, 866)
  ctx.textAlign = 'right'
  ctx.font = `500 11px ${SANS}`
  ctx.fillText('桂林 · 兴安 · 笑满天主题乐园', right, 866)
}

/** 合成 1200×900 典藏明信片，返回 PNG dataURL；Node / 异常环境返回 null。 */
export function renderPostcardDataUrl(input: PostcardInput): string | null {
  if (typeof document === 'undefined') return null
  try {
    const out = document.createElement('canvas')
    out.width = W
    out.height = H
    const ctx = out.getContext('2d')
    if (!ctx) return null
    const theme = themeOf(input.themeId)

    drawPaper(ctx)
    const captured = captureScene(input.sourceCanvas)
    if (captured) drawCoverPhoto(ctx, captured)
    else drawFallbackScene(ctx, theme)
    drawPhotoBorder(ctx)
    drawWaxSeal(ctx, input)
    drawDivider(ctx)
    drawSignature(ctx, input, theme)
    drawFrame(ctx)

    return out.toDataURL('image/png')
  } catch {
    return null
  }
}

/** 触发浏览器下载；Node / 非法 dataURL / 异常返回 false。 */
export function downloadPostcard(dataUrl: string, filename?: string): boolean {
  if (typeof document === 'undefined') return false
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return false
  try {
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = filename?.trim() || '笑满天梦幻城堡典藏明信片.png'
    document.body.appendChild(a)
    a.click()
    a.remove()
    return true
  } catch {
    return false
  }
}