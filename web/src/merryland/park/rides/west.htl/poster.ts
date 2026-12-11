/**
 * 轰天雷（west.htl）V3 · 1849 西部悬赏令式战绩海报（浏览器端纯 2D Canvas，0 WebGL DC、0 帧率损耗）。
 *
 * - 900×1600（9:16）竖屏精装票面：上半部 45M 高空全出血大片（实时截帧或手绘喀斯特天雷插画兜底），
 *   撕票齿线 + 半圆缺口，下半部博物馆级战绩排版 + 手工斑驳印泥圆章。
 * - 三套实体印刷相框：classic 西部瓷白票根 / film2005 桂林胶片记忆 / obsidian 至尊黑金烫金悬赏令。
 * - Node 无 document 环境优雅降级；所有随机均为确定性 LCG（纯视觉，无模拟随机）。
 */

export type PosterFrameStyle = 'classic' | 'film2005' | 'obsidian'

export interface HtlPosterInput {
  /** 45m 高空实时截帧 dataURL；无图时自动手绘西部轰天雷天雷剪影艺术画兜底。 */
  snapshotDataUrl?: string | null
  serial: string
  tierName: string
  tierId: 'standard' | 'blaze' | 'sovereign'
  frame: PosterFrameStyle
  grade: 'A' | 'S' | 'SS' | 'SSS'
  score: number
  maxCombo: number
  peakAltM: number
  peakG: number
  beatPct: number
  rankTitle: string
  night: boolean
  overcharged: boolean
  snapPerfect: boolean
}

export interface HtlPosterOutput {
  readonly dataUrl: string
  readonly serial: string
  download(): void
}

const W = 900
const H = 1600
const M = 36
const PHOTO_W = W - M * 2
const PHOTO_H = 960
const DIV_Y = M + PHOTO_H + 30

const SERIF = '"Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", sans-serif'
const EN = '"Avenir Next", "Gill Sans", sans-serif'
const SLAB = '"Rockwell", "Courier New", Georgia, serif'

interface FramePalette {
  readonly bg: string
  readonly ink: string
  readonly accent: string
  readonly gold: string
  readonly muted: string
  readonly rule: string
  readonly photoBorder: string
  readonly notch: string
  readonly stamp: string
  readonly stampSoft: string
  readonly grain: string
}

const PALETTES: Readonly<Record<PosterFrameStyle, FramePalette>> = {
  classic: {
    bg: '#f6efe0',
    ink: '#1d1916',
    accent: '#c43628',
    gold: '#b5832c',
    muted: '#6a5f52',
    rule: '#d8ccb8',
    photoBorder: '#d4c9b8',
    notch: '#221c17',
    stamp: 'rgba(196, 54, 40, 0.88)',
    stampSoft: 'rgba(196, 54, 40, 0.68)',
    grain: 'rgba(90, 74, 56, 0.05)',
  },
  film2005: {
    bg: '#efe4cc',
    ink: '#2a2118',
    accent: '#b3402a',
    gold: '#a0742c',
    muted: '#7a6a52',
    rule: '#cdbb9c',
    photoBorder: '#3a2c1e',
    notch: '#0d0b09',
    stamp: 'rgba(178, 62, 38, 0.86)',
    stampSoft: 'rgba(178, 62, 38, 0.64)',
    grain: 'rgba(96, 76, 50, 0.06)',
  },
  obsidian: {
    bg: '#141215',
    ink: '#f0e6d2',
    accent: '#e2b857',
    gold: '#e2b857',
    muted: 'rgba(240, 230, 210, 0.62)',
    rule: 'rgba(226, 184, 87, 0.35)',
    photoBorder: '#e2b857',
    notch: '#000000',
    stamp: 'rgba(226, 184, 87, 0.9)',
    stampSoft: 'rgba(226, 184, 87, 0.62)',
    grain: 'rgba(226, 184, 87, 0.055)',
  },
}

/** 确定性 LCG（纯视觉肌理 / 插画散点，非模拟随机）。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.arcTo(x + w, y, x + w, y + rad, rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad)
  ctx.lineTo(x + rad, y + h)
  ctx.arcTo(x, y + h, x, y + h - rad, rad)
  ctx.lineTo(x, y + rad)
  ctx.arcTo(x, y, x + rad, y, rad)
  ctx.closePath()
}

function spacedWidth(ctx: CanvasRenderingContext2D, text: string, spacing: number): number {
  let w = 0
  for (const ch of text) w += ctx.measureText(ch).width + spacing
  return Math.max(0, w - spacing)
}

function spacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  spacing: number,
  align: 'left' | 'center' | 'right' = 'left',
): void {
  const total = spacedWidth(ctx, text, spacing)
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x
  const prevAlign = ctx.textAlign
  ctx.textAlign = 'left'
  for (const ch of text) {
    ctx.fillText(ch, cx, y)
    cx += ctx.measureText(ch).width + spacing
  }
  ctx.textAlign = prevAlign
}

function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  basePx: number,
  weight: string,
  family: string,
): void {
  let px = basePx
  ctx.font = `${weight} ${px}px ${family}`
  while (px > 12 && ctx.measureText(text).width > maxW) {
    px -= 1
    ctx.font = `${weight} ${px}px ${family}`
  }
}

/** 安全抓取主 WebGL 画布：居中裁切到 828×960，中心 9 点全黑（未保留缓冲）则返回 null。 */
export function captureWebglMoment(): string | null {
  try {
    if (typeof document === 'undefined') return null
    const canvases = document.querySelectorAll('canvas')
    for (let i = 0; i < canvases.length; i++) {
      const c = canvases[i]
      if (!(c.width > 200 && c.height > 200)) continue
      const off = document.createElement('canvas')
      off.width = PHOTO_W
      off.height = PHOTO_H
      const ctx = off.getContext('2d')
      if (!ctx) return null
      const sw = c.width
      const sh = c.height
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
      ctx.drawImage(c, sx, sy, cw, ch, 0, 0, PHOTO_W, PHOTO_H)
      let allBlack = true
      for (const fx of [0.35, 0.5, 0.65]) {
        for (const fy of [0.35, 0.5, 0.65]) {
          const d = ctx.getImageData(Math.floor(PHOTO_W * fx), Math.floor(PHOTO_H * fy), 1, 1).data
          if (d[3] !== 0 && d[0] + d[1] + d[2] !== 0) {
            allBlack = false
            break
          }
        }
        if (!allBlack) break
      }
      if (allBlack) return null
      return off.toDataURL('image/jpeg', 0.90)
    }
    return null
  } catch {
    return null
  }
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    try {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => resolve(null)
      img.src = url
    } catch {
      resolve(null)
    }
  })
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  const targetAr = dw / dh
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
  ctx.drawImage(src, sx, sy, cw, ch, dx, dy, dw, dh)
}

/* ------------------------------------------------------------------ */
/* 手绘兜底插画：桂林喀斯特峰林晚霞 / 星夜 + 45m 轰天雷桁架铁塔 + 雷鸟天雷 */
/* ------------------------------------------------------------------ */

function karstLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  baseY: number,
  amp: number,
  color: string,
  rnd: () => number,
): void {
  ctx.beginPath()
  ctx.moveTo(-30, h + 30)
  ctx.lineTo(-30, baseY)
  let x = -20
  while (x < w + 40) {
    const half = 34 + rnd() * 52
    const peak = baseY - amp * (0.45 + rnd() * 0.55)
    ctx.lineTo(x, baseY)
    ctx.bezierCurveTo(x + half * 0.28, peak, x + half * 1.72, peak, x + half * 2, baseY)
    x += half * 2 + rnd() * 26
  }
  ctx.lineTo(w + 30, h + 30)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function boltPath(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  segs: number,
  jitter: number,
  rnd: () => number,
): void {
  ctx.beginPath()
  ctx.moveTo(x0, y0)
  for (let i = 1; i <= segs; i++) {
    const t = i / segs
    const nx = x0 + (x1 - x0) * t + (i === segs ? 0 : (rnd() - 0.5) * jitter)
    const ny = y0 + (y1 - y0) * t + (i === segs ? 0 : (rnd() - 0.5) * jitter * 0.4)
    ctx.lineTo(nx, ny)
  }
}

function strokeBolt(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  segs: number,
  jitter: number,
  seed: number,
  power: number,
): void {
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const passes: [number, string][] = [
    [11 * power, 'rgba(255, 176, 64, 0.20)'],
    [5.5 * power, 'rgba(255, 214, 130, 0.55)'],
    [2.2 * power, 'rgba(255, 250, 232, 0.95)'],
  ]
  for (const [lw, style] of passes) {
    boltPath(ctx, x0, y0, x1, y1, segs, jitter, lcg(seed))
    ctx.lineWidth = lw
    ctx.strokeStyle = style
    ctx.stroke()
  }
  ctx.restore()
}

function drawThunderArt(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  night: boolean,
  overcharged: boolean,
  snapPerfect: boolean,
): void {
  const rnd = lcg(night ? 18491207 : 18490819)
  const cx = w / 2
  const horizon = 700
  const towerTop = 186
  const towerBase = 862

  // 天空
  const sky = ctx.createLinearGradient(0, 0, 0, horizon + 80)
  if (night) {
    sky.addColorStop(0, '#04060f')
    sky.addColorStop(0.5, '#0b1424')
    sky.addColorStop(0.86, '#1c2c46')
    sky.addColorStop(1, '#2c3a52')
  } else {
    sky.addColorStop(0, '#232744')
    sky.addColorStop(0.42, '#6e3a30')
    sky.addColorStop(0.78, '#d97a3a')
    sky.addColorStop(1, '#f4c26a')
  }
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, w, h)

  if (night) {
    // 星野
    for (let i = 0; i < 150; i++) {
      const x = rnd() * w
      const y = rnd() * horizon * 0.86
      const a = 0.2 + rnd() * 0.7
      ctx.fillStyle = `rgba(232, 238, 248, ${a.toFixed(2)})`
      const s = rnd() < 0.85 ? 1.4 : 2.4
      ctx.fillRect(x, y, s, s)
    }
    for (let i = 0; i < 6; i++) {
      const x = rnd() * w
      const y = rnd() * 380
      ctx.strokeStyle = 'rgba(240, 244, 252, 0.8)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x - 5, y)
      ctx.lineTo(x + 5, y)
      ctx.moveTo(x, y - 5)
      ctx.lineTo(x, y + 5)
      ctx.stroke()
    }
    // 弯月
    ctx.save()
    ctx.beginPath()
    ctx.arc(652, 138, 34, 0, Math.PI * 2)
    ctx.fillStyle = '#e9edf4'
    ctx.shadowColor = 'rgba(220, 230, 250, 0.8)'
    ctx.shadowBlur = 30
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.globalCompositeOperation = 'destination-out'
    ctx.beginPath()
    ctx.arc(668, 128, 30, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    // 月被裁掉一块后补回天空色（destination-out 会打穿底色）
    ctx.save()
    ctx.beginPath()
    ctx.arc(668, 128, 30, 0, Math.PI * 2)
    ctx.clip()
    ctx.fillStyle = sky
    ctx.fillRect(600, 80, 140, 120)
    ctx.restore()
  } else {
    // 落日与暖云
    const sun = ctx.createRadialGradient(238, 636, 8, 238, 636, 190)
    sun.addColorStop(0, 'rgba(255, 236, 170, 0.95)')
    sun.addColorStop(0.28, 'rgba(255, 196, 110, 0.5)')
    sun.addColorStop(1, 'rgba(255, 170, 90, 0)')
    ctx.fillStyle = sun
    ctx.fillRect(0, 400, 520, 340)
    ctx.beginPath()
    ctx.arc(238, 636, 46, 0, Math.PI * 2)
    ctx.fillStyle = '#ffe9b0'
    ctx.fill()
    for (let i = 0; i < 6; i++) {
      const y = 200 + rnd() * 320
      const cw = 130 + rnd() * 240
      const x = rnd() * (w - cw)
      ctx.fillStyle = `rgba(255, ${170 + Math.floor(rnd() * 50)}, 120, ${(0.1 + rnd() * 0.14).toFixed(2)})`
      ctx.beginPath()
      ctx.ellipse(x + cw / 2, y, cw / 2, 7 + rnd() * 9, 0, 0, Math.PI * 2)
      ctx.fill()
    }
    // 远鸟
    ctx.strokeStyle = 'rgba(40, 22, 26, 0.7)'
    ctx.lineWidth = 2
    for (const [bx, by, bs] of [[150, 250, 9], [186, 232, 7], [620, 300, 8]] as const) {
      ctx.beginPath()
      ctx.moveTo(bx - bs, by)
      ctx.quadraticCurveTo(bx - bs / 2, by - bs * 0.7, bx, by)
      ctx.quadraticCurveTo(bx + bs / 2, by - bs * 0.7, bx + bs, by)
      ctx.stroke()
    }
  }

  // 喀斯特峰林三层
  karstLayer(ctx, w, h, horizon, 168, night ? 'rgba(34, 50, 78, 0.85)' : 'rgba(128, 76, 66, 0.6)', lcg(11))
  karstLayer(ctx, w, h, horizon + 44, 210, night ? '#0e1828' : '#4c2b2e', lcg(22))
  karstLayer(ctx, w, h, horizon + 108, 150, night ? '#070d18' : '#261519', lcg(33))

  // 地平线霞光 / 夜雾
  const haze = ctx.createLinearGradient(0, horizon - 60, 0, horizon + 130)
  haze.addColorStop(0, night ? 'rgba(60, 84, 120, 0)' : 'rgba(255, 190, 110, 0)')
  haze.addColorStop(0.55, night ? 'rgba(60, 84, 120, 0.22)' : 'rgba(255, 190, 110, 0.26)')
  haze.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = haze
  ctx.fillRect(0, horizon - 60, w, 200)

  // 大地
  ctx.fillStyle = night ? '#04070e' : '#170e11'
  ctx.fillRect(0, 836, w, h - 836)
  ctx.fillStyle = night ? 'rgba(90, 116, 156, 0.18)' : 'rgba(255, 170, 96, 0.2)'
  ctx.fillRect(0, 836, w, 2)

  // 冲天光柱（塔顶向天）
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  const beam = ctx.createLinearGradient(0, 0, 0, towerTop + 40)
  beam.addColorStop(0, 'rgba(255, 214, 130, 0)')
  beam.addColorStop(0.6, overcharged ? 'rgba(255, 214, 130, 0.22)' : 'rgba(255, 214, 130, 0.13)')
  beam.addColorStop(1, overcharged ? 'rgba(255, 236, 180, 0.5)' : 'rgba(255, 236, 180, 0.32)')
  ctx.fillStyle = beam
  ctx.beginPath()
  ctx.moveTo(cx - 58, 0)
  ctx.lineTo(cx + 58, 0)
  ctx.lineTo(cx + 15, towerTop + 40)
  ctx.lineTo(cx - 15, towerTop + 40)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  // 桁架铁塔剪影
  const sil = night ? '#03050b' : '#140d10'
  const halfAt = (y: number): number => {
    const t = (towerBase - y) / (towerBase - towerTop)
    return 52 - 34 * t
  }
  ctx.strokeStyle = sil
  ctx.fillStyle = sil
  ctx.lineCap = 'round'
  // 双腿
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(cx + side * 52, towerBase)
    ctx.lineTo(cx + side * 18, towerTop)
    ctx.lineWidth = 11
    ctx.stroke()
  }
  // 横环 + X 斜撑
  const segs = 11
  for (let i = 0; i <= segs; i++) {
    const y = towerBase - ((towerBase - towerTop) * i) / segs
    const hw = halfAt(y)
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(cx - hw, y)
    ctx.lineTo(cx + hw, y)
    ctx.stroke()
    if (i < segs) {
      const y2 = towerBase - ((towerBase - towerTop) * (i + 1)) / segs
      const hw2 = halfAt(y2)
      ctx.lineWidth = 2.6
      ctx.beginPath()
      ctx.moveTo(cx - hw, y)
      ctx.lineTo(cx + hw2, y2)
      ctx.moveTo(cx + hw, y)
      ctx.lineTo(cx - hw2, y2)
      ctx.stroke()
    }
  }
  // 四节图腾段
  for (let i = 1; i <= 4; i++) {
    const y = towerBase - ((towerBase - towerTop) * i) / 5
    const hw = halfAt(y) + 7
    ctx.fillRect(cx - hw, y - 9, hw * 2, 18)
  }
  // 八角站台
  ctx.beginPath()
  ctx.moveTo(cx - 96, towerBase + 16)
  ctx.lineTo(cx - 72, towerBase)
  ctx.lineTo(cx + 72, towerBase)
  ctx.lineTo(cx + 96, towerBase + 16)
  ctx.lineTo(cx + 96, towerBase + 30)
  ctx.lineTo(cx - 96, towerBase + 30)
  ctx.closePath()
  ctx.fill()

  // 弹射到顶的 U 形座架（16 座朝外剪影）
  const gy = towerTop + 66
  ctx.fillRect(cx - 66, gy, 132, 12)
  ctx.fillRect(cx - 66, gy - 26, 10, 38)
  ctx.fillRect(cx + 56, gy - 26, 10, 38)
  for (let i = 0; i < 8; i++) {
    const sx = cx - 58 + i * 16.5
    ctx.fillRect(sx, gy + 12, 11, 16)
  }
  // 座架受光边
  ctx.strokeStyle = night ? 'rgba(150, 180, 226, 0.5)' : 'rgba(255, 196, 110, 0.6)'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.moveTo(cx - 66, gy)
  ctx.lineTo(cx + 66, gy)
  ctx.stroke()
  // 塔腿右侧轮廓光
  ctx.beginPath()
  ctx.moveTo(cx + 52, towerBase)
  ctx.lineTo(cx + 18, towerTop)
  ctx.stroke()

  // 塔冠雷鸟双翼
  ctx.fillStyle = sil
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(cx, towerTop + 6)
    ctx.bezierCurveTo(cx + side * 42, towerTop - 30, cx + side * 92, towerTop - 44, cx + side * 118, towerTop - 26)
    ctx.bezierCurveTo(cx + side * 86, towerTop - 22, cx + side * 58, towerTop - 8, cx + side * 30, towerTop + 12)
    ctx.closePath()
    ctx.fill()
  }
  ctx.beginPath()
  ctx.moveTo(cx - 12, towerTop + 8)
  ctx.lineTo(cx, towerTop - 26)
  ctx.lineTo(cx + 12, towerTop + 8)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 214, 130, 0.75)'
  ctx.lineWidth = 1.8
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(cx, towerTop + 4)
    ctx.bezierCurveTo(cx + side * 42, towerTop - 30, cx + side * 92, towerTop - 44, cx + side * 118, towerTop - 26)
    ctx.stroke()
  }

  // 塔顶闪核
  const flashR = snapPerfect ? 150 : overcharged ? 120 : 88
  const flash = ctx.createRadialGradient(cx, towerTop - 8, 2, cx, towerTop - 8, flashR)
  flash.addColorStop(0, 'rgba(255, 252, 240, 0.95)')
  flash.addColorStop(0.25, 'rgba(255, 224, 150, 0.55)')
  flash.addColorStop(1, 'rgba(255, 200, 110, 0)')
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.fillStyle = flash
  ctx.fillRect(cx - flashR, towerTop - 8 - flashR, flashR * 2, flashR * 2)
  ctx.restore()

  // 炽白金雷双劈
  const power = overcharged ? 1.35 : 1
  strokeBolt(ctx, cx + 6, towerTop - 6, cx + 168, 606, 9, 52, 701, power)
  strokeBolt(ctx, cx - 6, towerTop - 6, cx - 178, 552, 9, 52, 702, power)
  strokeBolt(ctx, cx + 96, 388, cx + 232, 508, 5, 30, 703, power * 0.55)
  strokeBolt(ctx, cx - 104, 356, cx - 244, 452, 5, 30, 704, power * 0.55)
  if (overcharged) strokeBolt(ctx, cx, towerTop - 10, cx + 10, 40, 6, 34, 705, power * 0.7)

  // 满天火花金星
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  const sparkRnd = lcg(909)
  const sparkN = overcharged ? 130 : 90
  for (let i = 0; i < sparkN; i++) {
    const ang = sparkRnd() * Math.PI * 2
    const dist = 34 + Math.sqrt(sparkRnd()) * 250
    const x = cx + Math.cos(ang) * dist
    const y = towerTop - 6 + Math.sin(ang) * dist * 0.86
    if (y < 4 || y > 720) continue
    const a = 0.25 + sparkRnd() * 0.7
    const s = 1 + sparkRnd() * 2.4
    ctx.fillStyle = `rgba(255, ${200 + Math.floor(sparkRnd() * 40)}, 120, ${a.toFixed(2)})`
    ctx.fillRect(x, y, s, s)
    if (sparkRnd() < 0.22) {
      ctx.strokeStyle = `rgba(255, 214, 130, ${(a * 0.6).toFixed(2)})`
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + (sparkRnd() - 0.5) * 10, y + 8 + sparkRnd() * 14)
      ctx.stroke()
    }
  }
  ctx.restore()

  // 轻暗角
  const vig = ctx.createRadialGradient(cx, h * 0.44, w * 0.36, cx, h * 0.5, h * 0.74)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, night ? 'rgba(2, 4, 10, 0.4)' : 'rgba(24, 12, 10, 0.34)')
  ctx.fillStyle = vig
  ctx.fillRect(0, 0, w, h)
}

/* ------------------------------------------------------------------ */
/* 照片内叠加件                                                        */
/* ------------------------------------------------------------------ */

function drawAltTag(ctx: CanvasRenderingContext2D, peakAltM: number, peakG: number, topPad = 18): void {
  const text = `ALT ${peakAltM.toFixed(1)}M · ${peakG.toFixed(1)}G · ZERO-G`
  ctx.font = `600 13px ${EN}`
  const tw = spacedWidth(ctx, text, 1.2)
  const pw = tw + 46
  const px = M + PHOTO_W - 16 - pw
  const py = M + topPad
  ctx.save()
  rr(ctx, px, py, pw, 32, 6)
  ctx.fillStyle = 'rgba(10, 8, 6, 0.58)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 240, 214, 0.32)'
  ctx.lineWidth = 1
  ctx.stroke()
  // 航空高度小刻度
  ctx.strokeStyle = 'rgba(255, 224, 160, 0.85)'
  for (let i = 0; i < 4; i++) {
    const ty = py + 8 + i * 5.4
    ctx.lineWidth = i === 1 ? 2 : 1
    ctx.beginPath()
    ctx.moveTo(px + 10, ty)
    ctx.lineTo(px + (i === 1 ? 22 : 17), ty)
    ctx.stroke()
  }
  ctx.fillStyle = '#ffe9b8'
  ctx.textBaseline = 'middle'
  spacedText(ctx, text, px + 32, py + 17, 1.2)
  ctx.restore()
}

function drawPeakFrameBadge(ctx: CanvasRenderingContext2D): void {
  ctx.save()
  ctx.translate(M + 24, M + PHOTO_H - 78)
  ctx.rotate((-3 * Math.PI) / 180)
  const bw = 216
  const bh = 56
  rr(ctx, 0, 0, bw, bh, 5)
  ctx.fillStyle = 'rgba(12, 9, 7, 0.78)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(226, 184, 87, 0.85)'
  ctx.lineWidth = 1.4
  ctx.stroke()
  // 胶片齿孔上下两排
  ctx.fillStyle = 'rgba(239, 228, 204, 0.5)'
  for (let i = 0; i < 9; i++) {
    const hx = 10 + i * 23
    rr(ctx, hx, 4, 12, 6, 2)
    ctx.fill()
    rr(ctx, hx, bh - 10, 12, 6, 2)
    ctx.fill()
  }
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#f2d38a'
  ctx.font = `700 19px ${SERIF}`
  ctx.fillText('45M 巅峰定格', 14, 33)
  ctx.fillStyle = 'rgba(240, 226, 196, 0.75)'
  ctx.font = `600 10px ${EN}`
  spacedText(ctx, 'PEAK FRAME · 1/1000s', 14, 46, 1.4)
  ctx.restore()
}

function drawLimitedPlate(ctx: CanvasRenderingContext2D, topPad = 18): void {
  const text = '至尊雷神包场 · LIMITED'
  ctx.save()
  ctx.font = `700 13px ${SANS}`
  const tw = spacedWidth(ctx, text, 3)
  const pw = tw + 44
  const px = W / 2 - pw / 2
  const py = M + topPad
  rr(ctx, px, py, pw, 32, 4)
  ctx.fillStyle = 'rgba(16, 14, 17, 0.78)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(226, 184, 87, 0.9)'
  ctx.lineWidth = 1.2
  ctx.stroke()
  ctx.fillStyle = '#e8c470'
  ctx.textBaseline = 'middle'
  spacedText(ctx, text, W / 2, py + 17, 3, 'center')
  ctx.restore()
}

/* ------------------------------------------------------------------ */
/* 相框装饰                                                            */
/* ------------------------------------------------------------------ */

function paperGrain(ctx: CanvasRenderingContext2D, pal: FramePalette, seed: number): void {
  const rnd = lcg(seed)
  ctx.fillStyle = pal.grain
  for (let i = 0; i < 950; i++) {
    ctx.fillRect(rnd() * W, rnd() * H, 1.6 + rnd() * 1.4, 1.2)
  }
  // 纸纤维
  ctx.strokeStyle = pal.grain
  ctx.lineWidth = 0.8
  for (let i = 0; i < 90; i++) {
    const x = rnd() * W
    const y = rnd() * H
    const a = rnd() * Math.PI
    const len = 5 + rnd() * 12
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len)
    ctx.stroke()
  }
}

function goldFoil(ctx: CanvasRenderingContext2D): void {
  const rnd = lcg(1849)
  for (let i = 0; i < 760; i++) {
    const x = rnd() * W
    const y = rnd() * H
    const a = 0.03 + rnd() * 0.1
    ctx.fillStyle = `rgba(226, 184, 87, ${a.toFixed(3)})`
    const s = 0.8 + rnd() * 1.8
    ctx.fillRect(x, y, s, s)
  }
}

function goldBorderGradient(ctx: CanvasRenderingContext2D): CanvasGradient {
  const g = ctx.createLinearGradient(0, 0, W, H)
  g.addColorStop(0, '#8a6a24')
  g.addColorStop(0.22, '#e2b857')
  g.addColorStop(0.45, '#f6e2a0')
  g.addColorStop(0.62, '#b5832c')
  g.addColorStop(0.82, '#e2b857')
  g.addColorStop(1, '#8a6a24')
  return g
}

function cornerFlourish(ctx: CanvasRenderingContext2D, x: number, y: number, sx: number, sy: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(sx, sy)
  ctx.strokeStyle = 'rgba(226, 184, 87, 0.9)'
  ctx.lineWidth = 1.6
  ctx.lineCap = 'round'
  // 西部雕花：主卷草 + 双细弧 + 菱形铆点
  ctx.beginPath()
  ctx.moveTo(6, 44)
  ctx.bezierCurveTo(6, 16, 16, 6, 44, 6)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(12, 52)
  ctx.bezierCurveTo(12, 24, 24, 12, 52, 12)
  ctx.lineWidth = 0.9
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(24, 24, 9, Math.PI * 0.9, Math.PI * 1.85)
  ctx.lineWidth = 1.3
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(24, 24, 3.2, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(40, 40)
  ctx.lineTo(46, 34)
  ctx.lineTo(52, 40)
  ctx.lineTo(46, 46)
  ctx.closePath()
  ctx.fillStyle = 'rgba(226, 184, 87, 0.85)'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(58, 20)
  ctx.quadraticCurveTo(66, 26, 60, 34)
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(20, 58)
  ctx.quadraticCurveTo(26, 66, 34, 60)
  ctx.stroke()
  ctx.restore()
}

function filmBars(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#0d0b09'
  ctx.fillRect(0, 0, W, 32)
  ctx.fillRect(0, H - 34, W, 34)
  ctx.fillStyle = 'rgba(239, 228, 204, 0.5)'
  for (let x = 22; x < W - 20; x += 46) {
    rr(ctx, x, 10, 20, 12, 3)
    ctx.fill()
    rr(ctx, x, H - 23, 20, 12, 3)
    ctx.fill()
  }
  // 胶片边码
  ctx.fillStyle = 'rgba(255, 154, 60, 0.8)'
  ctx.font = `600 12px "Courier New", monospace`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  spacedText(ctx, 'GUILIN 1849 · 5219 · 24A ▶', 48, H - 44, 1.5)
  // 暖橙日期戳（与票根真实日期一致）
  const now = new Date()
  const yy = String(now.getFullYear()).slice(-2)
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  ctx.save()
  ctx.textAlign = 'right'
  ctx.font = `700 27px "Courier New", monospace`
  ctx.shadowColor = 'rgba(255, 154, 60, 0.75)'
  ctx.shadowBlur = 9
  ctx.fillStyle = '#ff9a3c'
  ctx.fillText(`'${yy} ${mm} ${dd}`, W - 52, H - 44)
  ctx.restore()
}

/* ------------------------------------------------------------------ */
/* 手工斑驳印泥圆章                                                    */
/* ------------------------------------------------------------------ */

function drawCourageStamp(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, grade: string, pal: FramePalette): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-11 * Math.PI) / 180)

  // 锯齿外圈
  const teeth = 36
  ctx.beginPath()
  for (let i = 0; i <= teeth * 2; i++) {
    const a = (i / (teeth * 2)) * Math.PI * 2
    const r = i % 2 === 0 ? radius : radius - 4.5
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.strokeStyle = pal.stamp
  ctx.lineWidth = 2.2
  ctx.stroke()

  // 双细内环
  ctx.beginPath()
  ctx.arc(0, 0, radius - 9, 0, Math.PI * 2)
  ctx.lineWidth = 2.4
  ctx.strokeStyle = pal.stamp
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, radius - 16, 0, Math.PI * 2)
  ctx.lineWidth = 1.4
  ctx.strokeStyle = pal.stampSoft
  ctx.stroke()

  // 顶部闪电五角星
  ctx.beginPath()
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5
    const r = k % 2 === 0 ? 12 : 5
    const x = Math.cos(a) * r
    const y = -32 + Math.sin(a) * r
    if (k === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fillStyle = pal.stamp
  ctx.fill()
  // 星心小闪电（纸底镂空）
  ctx.beginPath()
  ctx.moveTo(1.5, -39)
  ctx.lineTo(-3.5, -31)
  ctx.lineTo(-0.5, -31)
  ctx.lineTo(-2.5, -25)
  ctx.lineTo(3.5, -33)
  ctx.lineTo(0.5, -33)
  ctx.closePath()
  ctx.fillStyle = pal.bg
  ctx.fill()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = pal.stamp
  ctx.font = `700 20px ${SERIF}`
  ctx.fillText(`胆量认证 ${grade}`, 0, -2)
  ctx.fillStyle = pal.stampSoft
  ctx.font = `600 13px ${SANS}`
  ctx.fillText('兴安笑满天 · 轰天雷印', 0, 20)
  const now = new Date()
  ctx.font = `600 12px ${SANS}`
  ctx.fillText(`${now.getFullYear()}·${String(now.getMonth() + 1).padStart(2, '0')}`, 0, 38)

  // 斑驳印泥肌理
  const rnd = lcg(200512)
  ctx.fillStyle = pal.bg
  ctx.globalAlpha = 0.42
  for (let i = 0; i < 170; i++) {
    const ang = rnd() * Math.PI * 2
    const rr2 = Math.sqrt(rnd()) * radius
    ctx.fillRect(Math.cos(ang) * rr2, Math.sin(ang) * rr2, 2.2, 2.2)
  }
  ctx.restore()
}

/* ------------------------------------------------------------------ */
/* 金句                                                                */
/* ------------------------------------------------------------------ */

function pickQuote(input: HtlPosterInput): string {
  if (input.overcharged && input.grade === 'SSS') return '「过载天雷劈落那一刻，我比 45 米的塔顶更接近天空。」'
  if (input.grade === 'SSS') return '「45 米高空失重那一秒，整座兴安的晚风都在脚下。」'
  if (input.grade === 'SS') {
    return input.night ? '「夜色里那声轰雷，是笑满天替我喊出的心跳。」' : '「塔顶雷鸟展翅的一瞬，我把胆量留在了 45 米高空。」'
  }
  if (input.grade === 'S') {
    return input.night ? '「星夜弹射，风在耳边写下一封西部战书。」' : '「引爆器一压到底，轰天雷替我把夏天点了名。」'
  }
  return '「第一次坐上轰天雷，兴安的风都记住了我的名字。」'
}

/* ------------------------------------------------------------------ */
/* 主渲染                                                              */
/* ------------------------------------------------------------------ */

export async function renderHtlPoster(input: HtlPosterInput): Promise<HtlPosterOutput> {
  const stub: HtlPosterOutput = { dataUrl: '', serial: input.serial, download() {} }
  if (typeof document === 'undefined') return stub

  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const ctx = out.getContext('2d')
  if (!ctx) return stub

  const pal = PALETTES[input.frame] ?? PALETTES.classic
  const img = input.snapshotDataUrl ? await loadImage(input.snapshotDataUrl) : null

  // 纸面 / 曜石底
  ctx.fillStyle = pal.bg
  ctx.fillRect(0, 0, W, H)
  paperGrain(ctx, pal, input.frame === 'obsidian' ? 77 : 55)
  if (input.frame === 'obsidian') goldFoil(ctx)

  // 上半部全出血大片
  ctx.save()
  ctx.beginPath()
  ctx.rect(M, M, PHOTO_W, PHOTO_H)
  ctx.clip()
  if (img && img.naturalWidth > 0) {
    drawCover(ctx, img, img.naturalWidth, img.naturalHeight, M, M, PHOTO_W, PHOTO_H)
  } else {
    ctx.translate(M, M)
    drawThunderArt(ctx, PHOTO_W, PHOTO_H, input.night, input.overcharged, input.snapPerfect)
  }
  ctx.restore()

  // 相框专属照片处理
  if (input.frame === 'film2005') {
    const vig = ctx.createRadialGradient(
      M + PHOTO_W * 0.5, M + PHOTO_H * 0.46, PHOTO_W * 0.32,
      M + PHOTO_W * 0.5, M + PHOTO_H * 0.5, PHOTO_H * 0.72,
    )
    vig.addColorStop(0, 'rgba(0,0,0,0)')
    vig.addColorStop(1, 'rgba(26, 18, 12, 0.38)')
    ctx.fillStyle = vig
    ctx.fillRect(M, M, PHOTO_W, PHOTO_H)
    ctx.fillStyle = 'rgba(214, 168, 96, 0.07)'
    ctx.fillRect(M, M, PHOTO_W, PHOTO_H)
  } else if (input.frame === 'obsidian') {
    const vig = ctx.createRadialGradient(
      M + PHOTO_W * 0.5, M + PHOTO_H * 0.46, PHOTO_W * 0.36,
      M + PHOTO_W * 0.5, M + PHOTO_H * 0.5, PHOTO_H * 0.74,
    )
    vig.addColorStop(0, 'rgba(0,0,0,0)')
    vig.addColorStop(1, 'rgba(6, 4, 8, 0.34)')
    ctx.fillStyle = vig
    ctx.fillRect(M, M, PHOTO_W, PHOTO_H)
  }

  // 照片边框
  ctx.strokeStyle = pal.photoBorder
  ctx.lineWidth = input.frame === 'film2005' ? 3 : 2
  ctx.strokeRect(M, M, PHOTO_W, PHOTO_H)
  if (input.frame === 'obsidian') {
    ctx.strokeStyle = 'rgba(226, 184, 87, 0.45)'
    ctx.lineWidth = 1
    ctx.strokeRect(M + 5, M + 5, PHOTO_W - 10, PHOTO_H - 10)
  }

  // 照片内叠加件（obsidian 顶标下移，让位四角雕花角饰）
  const topPad = input.frame === 'obsidian' ? 68 : 18
  drawAltTag(ctx, input.peakAltM, input.peakG, topPad)
  if (input.snapPerfect) drawPeakFrameBadge(ctx)
  if (input.frame === 'obsidian') drawLimitedPlate(ctx, topPad)

  // 撕票齿线 + 左右半圆缺口
  ctx.strokeStyle = input.frame === 'obsidian' ? 'rgba(226, 184, 87, 0.5)' : '#c0b4a4'
  ctx.lineWidth = 2
  ctx.setLineDash([7, 9])
  ctx.beginPath()
  ctx.moveTo(M + 12, DIV_Y)
  ctx.lineTo(W - M - 12, DIV_Y)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = pal.notch
  ctx.beginPath()
  ctx.arc(0, DIV_Y, 22, 0, Math.PI * 2)
  ctx.arc(W, DIV_Y, 22, 0, Math.PI * 2)
  ctx.fill()

  // 顶行细标 + 专属编号
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = pal.gold
  ctx.font = `700 13px ${EN}`
  spacedText(ctx, 'GUILIN MERRYLAND · WILD WEST 1849', M, 1066, 2.4)
  ctx.textAlign = 'right'
  ctx.fillStyle = pal.accent
  ctx.font = `700 21px ${SLAB}`
  ctx.fillText(input.serial, W - M, 1068)
  ctx.textAlign = 'left'

  // 主标题 + 副标 + 档位段位章牌
  ctx.fillStyle = pal.ink
  ctx.font = `700 46px ${SERIF}`
  ctx.fillText('兴安笑满天 · 轰天雷', M, 1126)
  ctx.fillStyle = pal.gold
  ctx.font = `700 16px ${EN}`
  spacedText(ctx, 'THUNDERBLAST 45M', M, 1160, 3)
  const chipText = `${input.tierName} · ${input.rankTitle}`
  ctx.font = `600 15px ${SANS}`
  const chipW = ctx.measureText(chipText).width + 26
  const chipX = M + 236
  rr(ctx, chipX, 1140, chipW, 28, 14)
  ctx.strokeStyle = pal.accent
  ctx.lineWidth = 1.4
  ctx.stroke()
  ctx.fillStyle = pal.accent
  ctx.textBaseline = 'middle'
  ctx.fillText(chipText, chipX + 13, 1155)
  ctx.textBaseline = 'alphabetic'

  // 战绩横栏
  ctx.strokeStyle = pal.rule
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(M, 1186)
  ctx.lineTo(W - M, 1186)
  ctx.stroke()

  const cols: { x: number; label: string; value: string; suffix: string; caption: string; color: string }[] = [
    { x: M, label: '胆量评级', value: input.grade, suffix: '', caption: 'COURAGE GRADE', color: pal.accent },
    { x: M + 286, label: '最高连击', value: String(input.maxCombo), suffix: ' COMBO', caption: 'MAX COMBO', color: pal.ink },
    { x: M + 572, label: '超越全园', value: input.beatPct.toFixed(1), suffix: '%', caption: 'BEAT THE PARK', color: pal.ink },
  ]
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i]
    if (i > 0) {
      ctx.strokeStyle = pal.rule
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.moveTo(c.x - 24, 1206)
      ctx.lineTo(c.x - 24, 1316)
      ctx.stroke()
    }
    ctx.fillStyle = pal.muted
    ctx.font = `700 16px ${SANS}`
    ctx.fillText(c.label, c.x, 1222)
    ctx.fillStyle = c.color
    ctx.font = `700 58px ${SLAB}`
    ctx.fillText(c.value, c.x, 1286)
    const vw = ctx.measureText(c.value).width
    if (c.suffix) {
      ctx.font = `700 17px ${EN}`
      ctx.fillStyle = pal.muted
      ctx.fillText(c.suffix, c.x + vw + 6, 1286)
    }
    ctx.fillStyle = pal.muted
    ctx.font = `600 11px ${EN}`
    spacedText(ctx, c.caption, c.x, 1310, 2)
  }

  ctx.strokeStyle = pal.rule
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(M, 1336)
  ctx.lineTo(W - M, 1336)
  ctx.stroke()

  // 热血金句 + 战绩细目（给右下印章留位）
  const quote = pickQuote(input)
  ctx.fillStyle = input.frame === 'obsidian' ? '#e9dcc2' : '#3e322a'
  fitFont(ctx, quote, 620, 23, '400', SERIF)
  ctx.fillText(quote, M, 1374)
  ctx.fillStyle = pal.muted
  ctx.font = `400 16px ${SANS}`
  ctx.fillText(
    `本局得分 ${input.score} · 峰值高度 ${input.peakAltM.toFixed(1)} M · 峰值过载 ${input.peakG.toFixed(1)} G`,
    M,
    1406,
  )
  ctx.fillStyle = pal.gold
  ctx.font = `600 14px ${SANS}`
  ctx.fillText('桂林在线 3D 复刻 · 兴安笑满天主题乐园', M, 1436)

  // 右下手工斑驳印泥圆章
  drawCourageStamp(ctx, W - M - 94, 1432, 76, input.grade, pal)

  // 相框外饰
  if (input.frame === 'classic') {
    ctx.strokeStyle = '#d8ccb8'
    ctx.lineWidth = 2
    ctx.strokeRect(14, 14, W - 28, H - 28)
    ctx.fillStyle = pal.muted
    ctx.font = `600 12px ${EN}`
    spacedText(ctx, "· THUNDERBLAST 45M · EST. 1849 · XING'AN GUILIN ·", W / 2, 1560, 2.6, 'center')
  } else if (input.frame === 'film2005') {
    filmBars(ctx)
  } else {
    const gg = goldBorderGradient(ctx)
    ctx.strokeStyle = gg
    ctx.lineWidth = 3
    ctx.strokeRect(14, 14, W - 28, H - 28)
    ctx.lineWidth = 1.2
    ctx.strokeRect(24, 24, W - 48, H - 48)
    cornerFlourish(ctx, 28, 28, 1, 1)
    cornerFlourish(ctx, W - 28, 28, -1, 1)
    cornerFlourish(ctx, 28, H - 28, 1, -1)
    cornerFlourish(ctx, W - 28, H - 28, -1, -1)
    ctx.fillStyle = 'rgba(226, 184, 87, 0.75)'
    ctx.font = `600 12px ${EN}`
    spacedText(ctx, '· SOVEREIGN THUNDER · LIMITED 1849 ·', W / 2, 1560, 2.6, 'center')
  }

  const dataUrl = out.toDataURL('image/png')
  const serial = input.serial
  return {
    dataUrl,
    serial,
    download() {
      if (typeof document === 'undefined') return
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = `merryland-hongtianlei-${serial.replace(/[^0-9A-Za-z-]/g, '')}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
    },
  }
}