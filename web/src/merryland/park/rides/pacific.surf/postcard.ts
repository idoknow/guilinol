/**
 * 南太平洋飞艇冲浪限定明信片（L2 Canvas 2D，0 WebGL DC；无 DOM 环境安全返回 null / false）。
 *
 * 2005 复古胶片 × 笑满天珐琅印章印刷审美，1080×1440 竖图：
 * 瓷白宣纸纸底 + 邮票齿孔边 + 珐琅深蓝双线内框与黄铜铆钉；
 * 中部 960×620 复古相框：有效抓拍裁切居中 + 富士暖琥珀高光 / 青暗部 + 橙色胶片日期码，
 * 无抓拍 / 黑帧时程序手绘「复古浮世绘 / 1950 旅行石版画」南洋火山巨浪飞艇大景（日 / 夜两主题）；
 * 相框右上斜盖朱砂圆形大印章（段位字母 + 称号）；
 * 下部票根：大号总分 + 超越 percentile + 新纪录黄铜小印 + 四列战绩（拾珠 / 连击 / 穿环 / 飞艇）+ 虚线撕口与段位签语。
 */

import { addFrameTap } from '../../../../gear/frame-tap.ts'

export interface PostcardData {
  readonly grade: 'SSS' | 'SS' | 'S' | 'A' | 'B'
  readonly gradeTitle: string
  readonly score: number
  readonly mine: number
  readonly total: number
  readonly pearlsN: number
  readonly maxCombo: number
  readonly ringsPassed: number
  readonly craftName: string
  readonly craftHullHex: number
  readonly craftTrimHex: number
  readonly craftGlowHex: number
  readonly rankName: string
  readonly percentile: number
  readonly isNight: boolean
  readonly isNewRecord: boolean
  readonly perfectDrop: boolean
  readonly snapshotUrl?: string | null
  readonly dateLabel?: string
}

const W = 1080
const H = 1440
const PHOTO = { x: 60, y: 190, w: 960, h: 620 } as const

const PAPER = '#f7edd5'
const PAPER_DIM = '#e6d8ba'
const INK = '#1c2b55'
const BRASS = '#cfa14a'
const CINNABAR = '#cf3a2b'
const MUTED = '#6f6450'
const FILM_DATE = '#ff9a3c'

const SERIF = '"Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", sans-serif'
const SCORE_FONT = '"Rockwell", Georgia, serif'
const MONO = '"Courier New", monospace'

/** 确定性伪随机（纸纹 / 星空 / 做旧肌理，可复现）。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const hex = (n: number): string => `#${(n & 0xffffff).toString(16).padStart(6, '0')}`

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function dateCode(data: PostcardData): string {
  if (data.dateLabel) return data.dateLabel
  const now = new Date()
  const yy = String(now.getFullYear() % 100).padStart(2, '0')
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  return `${yy} ${mm} ${dd}`
}

/** 亮度探针：最大像素亮度和 < 24 视为黑帧（preserveDrawingBuffer:false 的典型症状）。 */
function probeBlack(src: CanvasImageSource, w: number, h: number): boolean {
  const probe = document.createElement('canvas')
  probe.width = 32
  probe.height = 32
  const pc = probe.getContext('2d')
  if (!pc) return true
  pc.drawImage(src, 0, 0, w, h, 0, 0, 32, 32)
  const d = pc.getImageData(0, 0, 32, 32).data
  let max = 0
  for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i] + d[i + 1] + d[i + 2])
  return max < 24
}

/** 挑面积最大的主渲染 canvas（querySelector('canvas') 会误抓小地图）。 */
function mainCanvas(): HTMLCanvasElement | null {
  let best: HTMLCanvasElement | null = null
  let bestArea = 0
  for (const cv of Array.from(document.querySelectorAll('canvas'))) {
    if (cv.width > 100 && cv.height > 100 && cv.width * cv.height > bestArea) {
      best = cv
      bestArea = cv.width * cv.height
    }
  }
  return best
}

/** 从当前 WebGL canvas 抓一帧缩略图；黑帧 / 污染 / 无 DOM 返回 null。 */
export function captureWebglSnapshot(canvas?: HTMLCanvasElement | null): string | null {
  if (typeof document === 'undefined') return null
  const cv = canvas ?? mainCanvas()
  if (!cv || !cv.width || !cv.height) return null
  try {
    if (probeBlack(cv, cv.width, cv.height)) return null
    const k = Math.min(1, 960 / cv.width)
    const out = document.createElement('canvas')
    out.width = Math.max(1, Math.round(cv.width * k))
    out.height = Math.max(1, Math.round(cv.height * k))
    const oc = out.getContext('2d')
    if (!oc) return null
    oc.drawImage(cv, 0, 0, out.width, out.height)
    return out.toDataURL('image/jpeg', 0.87)
  } catch {
    return null
  }
}

/**
 * 真 3D 实机高光抓帧：注册一次性 addFrameTap，在 renderer.render() 刚结束、
 * drawing buffer 尚未清空的同一任务里拷入离屏 canvas（960×620 居中裁切 + 验非黑帧）。
 * 超时自动取消 tap 并回落 captureWebglSnapshot()；无 DOM 环境安全返回 null。
 */
export function captureLiveWebglFrame(timeoutMs = 700): Promise<string | null> {
  if (typeof document === 'undefined') return Promise.resolve(null)
  return new Promise(resolve => {
    let done = false
    let removeTap: (() => void) | null = null
    const finish = (url: string | null) => {
      if (done) return
      done = true
      removeTap?.()
      clearTimeout(timer)
      resolve(url)
    }
    const timer = setTimeout(() => finish(captureWebglSnapshot()), timeoutMs)
    removeTap = addFrameTap(cv => {
      if (done || !cv || cv.width <= 100 || cv.height <= 100) return
      try {
        if (probeBlack(cv, cv.width, cv.height)) return
        const targetAr = PHOTO.w / PHOTO.h
        const srcAr = cv.width / cv.height
        let sx = 0
        let sy = 0
        let cw = cv.width
        let ch = cv.height
        if (srcAr > targetAr) {
          cw = Math.round(cv.height * targetAr)
          sx = Math.round((cv.width - cw) / 2)
        } else {
          ch = Math.round(cv.width / targetAr)
          sy = Math.round((cv.height - ch) / 2)
        }
        const out = document.createElement('canvas')
        out.width = PHOTO.w
        out.height = PHOTO.h
        const oc = out.getContext('2d')
        if (!oc) {
          finish(null)
          return
        }
        oc.drawImage(cv, sx, sy, cw, ch, 0, 0, PHOTO.w, PHOTO.h)
        finish(out.toDataURL('image/jpeg', 0.9))
      } catch {
        finish(null)
      }
    })
  })
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image()
    if (/^https?:/i.test(url)) img.crossOrigin = 'anonymous'
    const timer = setTimeout(() => {
      img.src = ''
      resolve(null)
    }, 4000)
    img.onload = () => {
      clearTimeout(timer)
      resolve(img)
    }
    img.onerror = () => {
      clearTimeout(timer)
      resolve(null)
    }
    img.src = url
  })
}

// ── 纸底与框 ────────────────────────────────────────────────────────────

function drawPaper(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, W, H)
  // 极细微纸纹噪点
  const rnd = lcg(20051207)
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * W
    const y = rnd() * H
    ctx.fillStyle = i % 2 === 0 ? 'rgba(120, 96, 52, 0.05)' : 'rgba(255, 252, 240, 0.06)'
    ctx.fillRect(x, y, 1.4, 1.4)
  }
  // 四边邮票齿孔
  ctx.fillStyle = PAPER_DIM
  ctx.strokeStyle = 'rgba(28, 43, 85, 0.10)'
  ctx.lineWidth = 1
  const hole = (x: number, y: number) => {
    ctx.beginPath()
    ctx.arc(x, y, 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  for (let x = 33; x <= W - 30; x += 30) {
    hole(x, 16)
    hole(x, H - 16)
  }
  for (let y = 33; y <= H - 30; y += 30) {
    hole(16, y)
    hole(W - 16, y)
  }
  // 珐琅深蓝双线内框
  ctx.strokeStyle = INK
  ctx.lineWidth = 3
  ctx.strokeRect(36, 36, W - 72, H - 72)
  ctx.globalAlpha = 0.7
  ctx.lineWidth = 1
  ctx.strokeRect(46, 46, W - 92, H - 92)
  ctx.globalAlpha = 1
  // 四角黄铜铆钉
  for (const [x, y] of [[36, 36], [W - 36, 36], [36, H - 36], [W - 36, H - 36]]) {
    ctx.beginPath()
    ctx.arc(x, y, 9, 0, Math.PI * 2)
    ctx.fillStyle = BRASS
    ctx.fill()
    ctx.strokeStyle = '#8f6b2a'
    ctx.lineWidth = 1.4
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x - 2.5, y - 2.5, 2.6, 0, Math.PI * 2)
    ctx.fillStyle = '#f2d38a'
    ctx.fill()
  }
}

function drawHeader(ctx: CanvasRenderingContext2D): void {
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = INK
  ctx.font = `700 34px ${SERIF}`
  ctx.fillText('桂林 · 兴安笑满天 MERRYLAND', 80, 108)
  ctx.fillStyle = MUTED
  ctx.font = `600 20px ${SANS}`
  ctx.fillText("南太平洋 · 飞艇冲浪 05' 限定纪念券", 80, 144)
  // 右侧圆形波浪纪念邮戳 + 波浪销票线
  ctx.save()
  ctx.translate(945, 108)
  ctx.strokeStyle = INK
  ctx.globalAlpha = 0.78
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.arc(0, 0, 52, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.arc(0, 0, 44, 0, Math.PI * 2)
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.fillStyle = INK
  ctx.font = `700 20px ${SERIF}`
  ctx.fillText('兴安', 0, -12)
  ctx.font = `600 10px ${SANS}`
  ctx.fillText('灵湖 · 火山浪潮', 0, 28)
  ctx.lineWidth = 2
  for (let k = 0; k < 3; k++) {
    const y = 2 + k * 7
    ctx.beginPath()
    ctx.moveTo(-30, y)
    for (let x = -30; x <= 30; x += 6) ctx.quadraticCurveTo(x + 3, y - 5, x + 6, y)
    ctx.stroke()
  }
  ctx.restore()
  ctx.strokeStyle = INK
  ctx.globalAlpha = 0.5
  ctx.lineWidth = 1.6
  for (let k = 0; k < 3; k++) {
    const y = 92 + k * 12
    ctx.beginPath()
    ctx.moveTo(700, y)
    for (let x = 700; x <= 880; x += 12) ctx.quadraticCurveTo(x + 6, y - 7, x + 12, y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}

// ── 相框内容 ────────────────────────────────────────────────────────────

/** 有效抓拍：裁切居中 + 2005 富士胶片暖琥珀高光 / 青暗部 + 颗粒 + 橙色日期码。 */
function drawSnapshot(ctx: CanvasRenderingContext2D, img: HTMLImageElement, data: PostcardData): void {
  const sw = img.naturalWidth || img.width
  const sh = img.naturalHeight || img.height
  const targetAr = PHOTO.w / PHOTO.h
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
  ctx.drawImage(img, sx, sy, cw, ch, 0, 0, PHOTO.w, PHOTO.h)
  // 暖琥珀高光（右上）与青暗部（四周暗角）
  ctx.globalCompositeOperation = 'soft-light'
  const warm = ctx.createRadialGradient(PHOTO.w * 0.78, PHOTO.h * 0.16, 40, PHOTO.w * 0.78, PHOTO.h * 0.16, PHOTO.w * 0.8)
  warm.addColorStop(0, 'rgba(255, 190, 90, 0.55)')
  warm.addColorStop(1, 'rgba(255, 190, 90, 0)')
  ctx.fillStyle = warm
  ctx.fillRect(0, 0, PHOTO.w, PHOTO.h)
  ctx.globalCompositeOperation = 'multiply'
  const cool = ctx.createRadialGradient(PHOTO.w / 2, PHOTO.h * 0.46, PHOTO.w * 0.3, PHOTO.w / 2, PHOTO.h * 0.5, PHOTO.w * 0.72)
  cool.addColorStop(0, 'rgba(255, 255, 255, 1)')
  cool.addColorStop(1, 'rgba(120, 170, 190, 0.82)')
  ctx.fillStyle = cool
  ctx.fillRect(0, 0, PHOTO.w, PHOTO.h)
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = 'rgba(146, 104, 44, 0.07)'
  ctx.fillRect(0, 0, PHOTO.w, PHOTO.h)
  const rnd = lcg(20051002)
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(58, 40, 20, 0.06)' : 'rgba(255, 240, 208, 0.05)'
    ctx.fillRect(rnd() * PHOTO.w, rnd() * PHOTO.h, 1.5, 1.5)
  }
  // 左下经典橙色胶片日期码
  ctx.font = `700 30px ${MONO}`
  ctx.textAlign = 'left'
  ctx.shadowColor = 'rgba(255, 154, 60, 0.8)'
  ctx.shadowBlur = 8
  ctx.fillStyle = FILM_DATE
  ctx.fillText(dateCode(data), 28, PHOTO.h - 26)
  ctx.shadowBlur = 0
}

/** 程序手绘「复古浮世绘 / 1950 旅行石版画」南洋火山巨浪大景（无实拍 / 黑帧兜底；日 / 夜两主题）。 */
function drawIllustration(ctx: CanvasRenderingContext2D, data: PostcardData): void {
  const night = data.isNight
  const rnd = lcg(2005 + Math.round(data.score))
  const pw = PHOTO.w
  const ph = PHOTO.h
  const horizon = 396

  // ── 天空：石版画暖纸色带渐变 + 横向印刷肌理 ──
  const sky = ctx.createLinearGradient(0, 0, 0, horizon)
  if (night) {
    sky.addColorStop(0, '#0a1430')
    sky.addColorStop(0.6, '#16294e')
    sky.addColorStop(1, '#27406e')
  } else {
    sky.addColorStop(0, '#ead9a6')
    sky.addColorStop(0.5, '#cfe3d0')
    sky.addColorStop(1, '#a9d8cd')
  }
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, pw, horizon)
  ctx.fillStyle = night ? 'rgba(255, 255, 255, 0.025)' : 'rgba(28, 43, 85, 0.03)'
  for (let y = 8; y < horizon; y += 14) ctx.fillRect(0, y, pw, 1)

  if (night) {
    for (let i = 0; i < 120; i++) {
      const x = rnd() * pw
      const y = rnd() * horizon * 0.75
      ctx.fillStyle = `rgba(255, 250, 230, ${0.25 + rnd() * 0.6})`
      ctx.fillRect(x, y, 1.6, 1.6)
    }
    ctx.beginPath()
    ctx.arc(806, 96, 34, 0, Math.PI * 2)
    ctx.fillStyle = '#f2e6c8'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(818, 88, 30, 0, Math.PI * 2)
    ctx.fillStyle = '#0a1430'
    ctx.fill()
  } else {
    // 复古旅行海报日轮 + 同心印环
    const halo = ctx.createRadialGradient(806, 100, 12, 806, 100, 130)
    halo.addColorStop(0, 'rgba(255, 232, 160, 0.9)')
    halo.addColorStop(1, 'rgba(255, 232, 160, 0)')
    ctx.fillStyle = halo
    ctx.fillRect(660, 0, 300, 250)
    ctx.beginPath()
    ctx.arc(806, 100, 40, 0, Math.PI * 2)
    ctx.fillStyle = '#f2c14e'
    ctx.fill()
    ctx.strokeStyle = 'rgba(207, 161, 74, 0.5)'
    for (const r of [52, 64]) {
      ctx.lineWidth = r === 52 ? 2 : 1.2
      ctx.beginPath()
      ctx.arc(806, 100, r, 0, Math.PI * 2)
      ctx.stroke()
    }
    // 平底云带（石版画套印感）
    for (const [cx, cy, s] of [[170, 92, 1], [450, 64, 0.72], [660, 168, 0.85]]) {
      ctx.fillStyle = 'rgba(250, 244, 224, 0.88)'
      for (const [dy, w, h] of [[-14, 46, 12], [-2, 78, 13], [10, 108, 12]]) {
        roundedRectPath(ctx, cx - (w * s) / 2, cy + dy * s, w * s, h * s, (h * s) / 2)
        ctx.fill()
      }
      ctx.strokeStyle = 'rgba(28, 43, 85, 0.14)'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.moveTo(cx - 58 * s, cy + 23 * s)
      ctx.lineTo(cx + 58 * s, cy + 23 * s)
      ctx.stroke()
    }
  }

  // ── 多层次透视火山群峰：远峦 → 中脊 → 主峰 ──
  ctx.beginPath()
  ctx.moveTo(0, horizon)
  ctx.lineTo(0, 344)
  ctx.lineTo(90, 316)
  ctx.lineTo(180, 348)
  ctx.lineTo(330, 306)
  ctx.lineTo(470, 342)
  ctx.lineTo(600, 312)
  ctx.lineTo(730, 346)
  ctx.lineTo(860, 322)
  ctx.lineTo(pw, 350)
  ctx.lineTo(pw, horizon)
  ctx.closePath()
  ctx.fillStyle = night ? 'rgba(32, 44, 76, 0.7)' : 'rgba(136, 156, 176, 0.55)'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(360, horizon)
  ctx.lineTo(470, 330)
  ctx.lineTo(540, 352)
  ctx.lineTo(640, 318)
  ctx.lineTo(760, 356)
  ctx.lineTo(880, 336)
  ctx.lineTo(pw, 362)
  ctx.lineTo(pw, horizon)
  ctx.closePath()
  ctx.fillStyle = night ? 'rgba(22, 30, 56, 0.85)' : 'rgba(96, 114, 140, 0.7)'
  ctx.fill()

  // 主火山（双层岩面 + 棱线）
  const basalt = ctx.createLinearGradient(0, 210, 0, horizon)
  if (night) {
    basalt.addColorStop(0, '#232a44')
    basalt.addColorStop(1, '#12182c')
  } else {
    basalt.addColorStop(0, '#5a6178')
    basalt.addColorStop(1, '#343a50')
  }
  ctx.beginPath()
  ctx.moveTo(36, horizon)
  ctx.lineTo(140, 306)
  ctx.lineTo(196, 240)
  ctx.lineTo(222, 252)
  ctx.lineTo(252, 224)
  ctx.lineTo(286, 258)
  ctx.lineTo(340, 318)
  ctx.lineTo(452, horizon)
  ctx.closePath()
  ctx.fillStyle = basalt
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(252, 224)
  ctx.lineTo(286, 258)
  ctx.lineTo(340, 318)
  ctx.lineTo(452, horizon)
  ctx.lineTo(300, horizon)
  ctx.closePath()
  ctx.fillStyle = night ? '#2c3452' : '#6d7590'
  ctx.fill()
  ctx.strokeStyle = night ? 'rgba(140, 160, 210, 0.22)' : 'rgba(240, 238, 224, 0.3)'
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(196, 240)
  ctx.lineTo(160, 320)
  ctx.lineTo(148, 368)
  ctx.moveTo(252, 224)
  ctx.lineTo(296, 300)
  ctx.lineTo(310, 352)
  ctx.stroke()
  // 火山口辉光 + 熔岩池
  const glow = ctx.createRadialGradient(236, 232, 4, 236, 232, night ? 130 : 84)
  glow.addColorStop(0, night ? 'rgba(255, 122, 60, 0.95)' : 'rgba(255, 150, 80, 0.7)')
  glow.addColorStop(1, 'rgba(255, 122, 60, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(100, 96, 280, 270)
  ctx.beginPath()
  ctx.ellipse(236, 234, 24, 8, 0, 0, Math.PI * 2)
  ctx.fillStyle = '#ff7a3c'
  ctx.fill()
  // 炽热熔岩裂脉（外焰晕 + 亮芯两层描线，沿坡分叉而下）
  const veins: readonly (readonly [number, number][])[] = [
    [[228, 240], [210, 282], [218, 318], [196, 360], [204, 396]],
    [[248, 242], [266, 286], [258, 330], [282, 372], [276, 396]],
    [[218, 318], [238, 344], [232, 372]],
  ]
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (const pass of [
    { c: 'rgba(255, 110, 50, 0.28)', w: 7 },
    { c: '#ff8a3c', w: 2.4 },
    { c: 'rgba(255, 210, 122, 0.9)', w: 1 },
  ]) {
    ctx.strokeStyle = pass.c
    ctx.lineWidth = pass.w
    for (const vein of veins) {
      ctx.beginPath()
      ctx.moveTo(vein[0]![0], vein[0]![1])
      for (let i = 1; i < vein.length; i++) ctx.lineTo(vein[i]![0], vein[i]![1])
      ctx.stroke()
    }
  }
  // 自然水墨烟岚（贝塞尔团块随高随风漂移、渐淡）
  for (let i = 0; i < 6; i++) {
    const t = i / 5
    const cx = 236 + t * 92 + (rnd() - 0.5) * 16
    const cy = 204 - t * 148
    const r = 18 + t * 40
    ctx.fillStyle = night ? `rgba(96, 102, 128, ${0.3 - t * 0.2})` : `rgba(116, 120, 136, ${0.28 - t * 0.19})`
    ctx.beginPath()
    ctx.moveTo(cx - r, cy)
    ctx.bezierCurveTo(cx - r, cy - r * 0.9, cx - r * 0.2, cy - r * 1.1, cx + r * 0.15, cy - r * 0.7)
    ctx.bezierCurveTo(cx + r * 0.8, cy - r, cx + r * 1.1, cy - r * 0.2, cx + r * 0.7, cy + r * 0.25)
    ctx.bezierCurveTo(cx + r * 0.9, cy + r * 0.7, cx + r * 0.1, cy + r * 0.8, cx - r * 0.3, cy + r * 0.5)
    ctx.bezierCurveTo(cx - r * 0.9, cy + r * 0.6, cx - r, cy + r * 0.3, cx - r, cy)
    ctx.closePath()
    ctx.fill()
  }
  // 喷发火星
  for (let i = 0; i < 26; i++) {
    const a = -Math.PI / 2 + (rnd() - 0.5) * 1.5
    const d = 24 + rnd() * 130
    ctx.fillStyle = `rgba(255, ${120 + Math.floor(rnd() * 90)}, 60, ${0.5 + rnd() * 0.5})`
    ctx.fillRect(236 + Math.cos(a) * d, 230 + Math.sin(a) * d, 2.4, 2.4)
  }

  // ── 海面 + 浮世绘横向浪带（远密近疏的透视节奏）──
  const sea = ctx.createLinearGradient(0, horizon, 0, ph)
  if (night) {
    sea.addColorStop(0, '#123054')
    sea.addColorStop(1, '#081a30')
  } else {
    sea.addColorStop(0, '#2a95a8')
    sea.addColorStop(1, '#155e70')
  }
  ctx.fillStyle = sea
  ctx.fillRect(0, horizon, pw, ph - horizon)
  ctx.strokeStyle = night ? 'rgba(140, 190, 220, 0.25)' : 'rgba(230, 250, 250, 0.38)'
  const bands = [10, 24, 42, 66, 96, 132]
  for (let row = 0; row < bands.length; row++) {
    const y = horizon + bands[row]!
    const step = 46 + row * 8
    const bump = 4 + row * 1.4
    ctx.lineWidth = 1.4 + row * 0.3
    ctx.beginPath()
    for (let x = -20 + (row % 2) * 24; x < pw; x += step) {
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + step / 2, y - bump, x + step, y)
    }
    ctx.stroke()
  }

  // 水拱虹光（巨浪上方半透明同心弧）
  const rainbow = ['rgba(255, 90, 90, 0.18)', 'rgba(255, 190, 80, 0.18)', 'rgba(240, 240, 130, 0.18)', 'rgba(120, 220, 140, 0.18)', 'rgba(110, 160, 255, 0.18)']
  ctx.lineWidth = 7
  for (let i = 0; i < rainbow.length; i++) {
    ctx.strokeStyle = rainbow[i]!
    ctx.beginPath()
    ctx.arc(700, horizon + 160, 330 - i * 8, Math.PI * 1.08, Math.PI * 1.92)
    ctx.stroke()
  }

  // 浪爪白沫 helper（葛饰北斋式翻卷指尖）
  const claw = (x: number, y: number, ang: number, s: number) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(ang)
    ctx.scale(s, s)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.quadraticCurveTo(4, -12, 14, -14)
    ctx.quadraticCurveTo(8, -6, 10, 0)
    ctx.quadraticCurveTo(14, -4, 20, -3)
    ctx.quadraticCurveTo(13, 3, 8, 4)
    ctx.quadraticCurveTo(3, 4, 0, 0)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  // ── 远景次级卷浪（左中，拉开层次）──
  const farWave = ctx.createLinearGradient(120, 420, 300, ph)
  farWave.addColorStop(0, night ? '#1d5a66' : '#3fb59b')
  farWave.addColorStop(1, night ? '#0c2c3e' : '#177a68')
  ctx.beginPath()
  ctx.moveTo(120, ph)
  ctx.bezierCurveTo(150, 500, 200, 452, 280, 436)
  ctx.bezierCurveTo(340, 424, 392, 436, 410, 470)
  ctx.bezierCurveTo(370, 452, 330, 452, 300, 472)
  ctx.bezierCurveTo(270, 496, 258, 540, 262, ph)
  ctx.closePath()
  ctx.fillStyle = farWave
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'
  ctx.lineWidth = 4
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(190, 470)
  ctx.bezierCurveTo(230, 440, 300, 428, 360, 442)
  ctx.stroke()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
  claw(268, 438, -0.3, 0.9)
  claw(320, 432, 0, 1)
  claw(372, 444, 0.5, 0.9)

  // ── 葛饰北斋式多层翻卷翡翠巨浪（右侧主浪）──
  const wave = ctx.createLinearGradient(520, 230, 920, ph)
  wave.addColorStop(0, '#8fe6c8')
  wave.addColorStop(0.45, '#2fae8f')
  wave.addColorStop(1, '#0f6b5c')
  ctx.beginPath()
  ctx.moveTo(408, ph)
  ctx.bezierCurveTo(436, 470, 478, 330, 592, 262)
  ctx.bezierCurveTo(688, 206, 806, 204, 884, 258)
  ctx.bezierCurveTo(926, 288, 942, 332, 934, 372)
  ctx.bezierCurveTo(902, 322, 842, 302, 792, 332)
  ctx.bezierCurveTo(722, 376, 692, 474, 702, ph)
  ctx.closePath()
  ctx.fillStyle = wave
  ctx.fill()
  // 浪卷内暗面
  ctx.beginPath()
  ctx.moveTo(792, 332)
  ctx.bezierCurveTo(842, 302, 902, 322, 934, 372)
  ctx.bezierCurveTo(898, 412, 844, 446, 806, 492)
  ctx.bezierCurveTo(766, 452, 764, 382, 792, 332)
  ctx.closePath()
  ctx.fillStyle = 'rgba(8, 64, 54, 0.5)'
  ctx.fill()
  // 浪面平行木刻纹线
  ctx.strokeStyle = 'rgba(8, 70, 60, 0.32)'
  ctx.lineWidth = 2
  for (const [ax, ay, bx, by, cx2, cy2, dx, dy] of [
    [470, ph, 492, 470, 530, 356, 620, 296],
    [530, ph, 548, 486, 584, 388, 660, 322],
    [585, ph, 600, 500, 632, 420, 700, 356],
  ]) {
    ctx.beginPath()
    ctx.moveTo(ax!, ay!)
    ctx.bezierCurveTo(bx!, by!, cx2!, cy2!, dx!, dy!)
    ctx.stroke()
  }
  // 浪唇白边
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)'
  ctx.lineWidth = 7
  ctx.beginPath()
  ctx.moveTo(452, 452)
  ctx.bezierCurveTo(500, 330, 560, 276, 640, 242)
  ctx.bezierCurveTo(740, 204, 848, 222, 908, 286)
  ctx.bezierCurveTo(930, 310, 938, 340, 934, 368)
  ctx.stroke()
  // 飞溅浪爪白沫（沿浪 crest 前扑）
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)'
  for (const [x, y, a, s] of [
    [600, 252, -0.5, 1.2], [650, 232, -0.35, 1.4], [706, 216, -0.15, 1.5],
    [762, 212, 0.1, 1.5], [818, 222, 0.35, 1.4], [868, 246, 0.7, 1.3],
    [906, 286, 1.05, 1.2], [928, 330, 1.35, 1.1], [932, 366, 1.7, 1],
  ]) claw(x!, y!, a!, s!)
  for (const [x, y, a, s] of [[792, 332, 2.6, 1], [832, 314, 2.9, 0.9], [872, 318, 3.2, 0.8]]) claw(x!, y!, a!, s!)
  // 飞沫
  for (let i = 0; i < 34; i++) {
    const t = rnd()
    const x = 560 + t * 380
    const y = 236 - Math.sin(t * Math.PI) * 30 + (rnd() - 0.5) * 40
    ctx.fillStyle = `rgba(255, 255, 255, ${0.5 + rnd() * 0.45})`
    ctx.beginPath()
    ctx.arc(x, y, 0.8 + rnd() * 2.6, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.lineCap = 'butt'

  // ── 前景左下碎浪沫带（第三层浪）──
  ctx.beginPath()
  ctx.moveTo(0, 556)
  ctx.bezierCurveTo(120, 528, 260, 560, 380, 588)
  ctx.bezierCurveTo(300, 596, 140, 600, 0, 588)
  ctx.closePath()
  ctx.fillStyle = 'rgba(12, 74, 64, 0.55)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)'
  ctx.lineWidth = 5
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(0, 556)
  ctx.bezierCurveTo(120, 528, 260, 560, 380, 588)
  ctx.stroke()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)'
  claw(140, 540, -0.15, 1)
  claw(250, 560, 0.25, 1.1)
  ctx.lineCap = 'butt'

  // ── 专属配色 3/4 透视飞艇（船首翘刃 / 舱座 / 水翼 / 鎏金尾浪）──
  const hull = hex(data.craftHullHex)
  const trim = hex(data.craftTrimHex)
  const glowHex = hex(data.craftGlowHex)
  ctx.save()
  ctx.translate(520, 436)
  ctx.rotate((-14 * Math.PI) / 180)
  // 鎏金尾浪辉光
  const trail = ctx.createLinearGradient(-210, 0, -50, 0)
  trail.addColorStop(0, `${glowHex}00`)
  trail.addColorStop(1, `${glowHex}cc`)
  ctx.fillStyle = trail
  ctx.beginPath()
  ctx.moveTo(-210, -7)
  ctx.lineTo(-50, -14)
  ctx.lineTo(-50, 14)
  ctx.lineTo(-210, 7)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = `${trim}bb`
  ctx.lineWidth = 2.4
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(-190, 10)
  ctx.quadraticCurveTo(-120, 26, -52, 16)
  ctx.moveTo(-180, -8)
  ctx.quadraticCurveTo(-110, -22, -50, -12)
  ctx.stroke()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)'
  for (let i = 0; i < 9; i++) {
    const t = i / 8
    ctx.beginPath()
    ctx.arc(-196 + t * 150, 12 + Math.sin(t * 5) * 8, 1.2 + rnd() * 1.8, 0, Math.PI * 2)
    ctx.fill()
  }
  // 水翼（支柱 + 双blade）
  ctx.strokeStyle = trim
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(-10, 14)
  ctx.lineTo(-16, 30)
  ctx.moveTo(44, 12)
  ctx.lineTo(40, 28)
  ctx.stroke()
  ctx.fillStyle = trim
  ctx.beginPath()
  ctx.moveTo(-40, 30)
  ctx.quadraticCurveTo(-10, 24, 24, 30)
  ctx.quadraticCurveTo(-10, 38, -40, 30)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(18, 28)
  ctx.quadraticCurveTo(46, 22, 72, 27)
  ctx.quadraticCurveTo(46, 34, 18, 28)
  ctx.closePath()
  ctx.fill()
  // 尾翼
  ctx.beginPath()
  ctx.moveTo(-42, -10)
  ctx.lineTo(-88, -48)
  ctx.lineTo(-60, -6)
  ctx.closePath()
  ctx.fill()
  // 船体侧面（3/4 下面）
  ctx.beginPath()
  ctx.moveTo(-84, 0)
  ctx.bezierCurveTo(-76, -14, -34, -20, 22, -17)
  ctx.bezierCurveTo(64, -14, 92, -6, 100, 0)
  ctx.bezierCurveTo(92, 9, 62, 15, 22, 17)
  ctx.bezierCurveTo(-34, 20, -76, 13, -84, 0)
  ctx.closePath()
  ctx.fillStyle = hull
  ctx.fill()
  ctx.strokeStyle = trim
  ctx.lineWidth = 2.5
  ctx.stroke()
  // 甲板顶面（3/4 上面，受光提亮）
  ctx.beginPath()
  ctx.moveTo(-80, -3)
  ctx.bezierCurveTo(-60, -16, -20, -22, 26, -20)
  ctx.bezierCurveTo(66, -18, 90, -9, 97, -2)
  ctx.bezierCurveTo(70, -8, 30, -11, -14, -10)
  ctx.bezierCurveTo(-48, -9, -70, -6, -80, -3)
  ctx.closePath()
  ctx.fillStyle = hull
  ctx.fill()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.3)'
  ctx.fill()
  ctx.strokeStyle = `${trim}cc`
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(-80, -3)
  ctx.bezierCurveTo(-48, -9, -14, -10, 26, -11)
  ctx.bezierCurveTo(58, -11, 82, -7, 97, -2)
  ctx.stroke()
  // 船首翘刃
  ctx.fillStyle = trim
  ctx.beginPath()
  ctx.moveTo(96, -2)
  ctx.lineTo(124, -14)
  ctx.lineTo(104, 2)
  ctx.closePath()
  ctx.fill()
  // 舱罩 + 座椅背
  ctx.beginPath()
  ctx.ellipse(14, -16, 22, 9, 0, Math.PI, 0)
  ctx.fillStyle = night ? '#bfe3f2' : '#eaf6f4'
  ctx.fill()
  ctx.strokeStyle = 'rgba(28, 43, 85, 0.5)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(4, -17)
  ctx.quadraticCurveTo(8, -26, 16, -23)
  ctx.stroke()
  // 船头浪劈白沫
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(96, 6)
  ctx.quadraticCurveTo(124, 16, 154, 12)
  ctx.stroke()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)'
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.moveTo(90, 12)
  ctx.quadraticCurveTo(118, 24, 146, 22)
  ctx.stroke()
  ctx.restore()
  ctx.lineCap = 'butt'

  // ── 漫天星潮珍珠（火山到浪顶一道发光珠弧）──
  for (let i = 0; i < 14; i++) {
    const t = i / 13
    const x = 300 + t * 560
    const y = 190 - Math.sin(t * Math.PI) * 110 + (rnd() - 0.5) * 22
    const r = 3 + rnd() * 3.5
    ctx.save()
    ctx.shadowColor = night ? '#ffe9a8' : '#fff6d8'
    ctx.shadowBlur = 12
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = i % 3 === 2 ? '#ffd98a' : '#fff6e4'
    ctx.fill()
    ctx.restore()
  }

  // 前景浪沫
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)'
  ctx.lineWidth = 3
  for (let i = 0; i < 8; i++) {
    const y = ph - 20 - rnd() * 40
    const x0 = rnd() * pw * 0.8
    ctx.beginPath()
    ctx.moveTo(x0, y)
    ctx.quadraticCurveTo(x0 + 50, y - 8, x0 + 100, y)
    ctx.stroke()
  }
  // 夜间整体压暗 + 火光暖罩
  if (night) {
    ctx.fillStyle = 'rgba(8, 12, 30, 0.16)'
    ctx.fillRect(0, 0, pw, ph)
  }
  // 复古印刷微颗粒 + 暗角
  const grain = lcg(19501207)
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(58, 40, 20, 0.05)' : 'rgba(255, 244, 214, 0.05)'
    ctx.fillRect(grain() * pw, grain() * ph, 1.3, 1.3)
  }
  const vig = ctx.createRadialGradient(pw / 2, ph * 0.46, pw * 0.26, pw / 2, ph / 2, pw * 0.62)
  vig.addColorStop(0, 'rgba(46, 32, 14, 0)')
  vig.addColorStop(1, 'rgba(46, 32, 14, 0.3)')
  ctx.fillStyle = vig
  ctx.fillRect(0, 0, pw, ph)
}

/** 相框描边 + 右上朱砂圆形大印章（双环细线 + 做旧 + 段位字母与称号）。 */
function drawPhotoFrameAndStamp(ctx: CanvasRenderingContext2D, data: PostcardData): void {
  ctx.strokeStyle = INK
  ctx.lineWidth = 3
  ctx.strokeRect(PHOTO.x - 3, PHOTO.y - 3, PHOTO.w + 6, PHOTO.h + 6)
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 1.2
  ctx.strokeRect(PHOTO.x - 8, PHOTO.y - 8, PHOTO.w + 16, PHOTO.h + 16)

  ctx.save()
  ctx.translate(PHOTO.x + PHOTO.w - 112, PHOTO.y + 108)
  ctx.rotate((-12 * Math.PI) / 180)
  const R = 96
  ctx.globalAlpha = 0.9
  ctx.strokeStyle = CINNABAR
  ctx.lineWidth = 5
  ctx.beginPath()
  ctx.arc(0, 0, R, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(0, 0, R - 10, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 1
  ctx.globalAlpha = 0.7
  ctx.beginPath()
  ctx.arc(0, 0, R - 16, 0, Math.PI * 2)
  ctx.stroke()
  ctx.globalAlpha = 0.92
  ctx.fillStyle = CINNABAR
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 ${data.grade.length >= 3 ? 54 : 66}px ${SERIF}`
  ctx.fillText(data.grade, 0, -18)
  ctx.font = `700 20px ${SERIF}`
  ctx.fillText(data.gradeTitle, 0, 24)
  ctx.font = `600 11px ${SANS}`
  ctx.globalAlpha = 0.78
  // 底部弧字沿半径 71px 从左向右正向排布（Canvas +Y 向下，π/2 减偏移即由 7 点走向 5 点），与称号及 80px 内环均留足间距
  const arcLabel = 'MERRYLAND SURF'
  const arcR = 71
  const widths = [...arcLabel].map(ch => ctx.measureText(ch).width)
  const arcTotal = widths.reduce((a, b) => a + b, 0) + (arcLabel.length - 1) * 1.4
  let acc = -arcTotal / 2
  for (let i = 0; i < arcLabel.length; i++) {
    const w = widths[i]!
    const a = Math.PI / 2 - (acc + w / 2) / arcR
    ctx.save()
    ctx.translate(Math.cos(a) * arcR, Math.sin(a) * arcR)
    ctx.rotate(a - Math.PI / 2)
    ctx.fillText(arcLabel[i]!, 0, 0)
    ctx.restore()
    acc += w + 1.4
  }
  // 印泥做旧（纸底色散点）
  const rnd = lcg(644200512)
  ctx.globalAlpha = 0.4
  ctx.fillStyle = PAPER
  for (let i = 0; i < 150; i++) {
    const a = rnd() * Math.PI * 2
    const r = Math.sqrt(rnd()) * R
    ctx.fillRect(Math.cos(a) * r, Math.sin(a) * r, 2.2, 2.2)
  }
  ctx.restore()
}

// ── 票根战绩区 ──────────────────────────────────────────────────────────

function drawStub(ctx: CanvasRenderingContext2D, data: PostcardData): void {
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = MUTED
  ctx.font = `600 18px ${SANS}`
  ctx.fillText('SURF SCORE · 总分', 80, 886)
  ctx.fillStyle = INK
  ctx.font = `700 96px ${SCORE_FONT}`
  ctx.fillText(String(Math.round(data.score)), 78, 984)
  ctx.fillStyle = INK
  ctx.font = `600 26px ${SANS}`
  ctx.fillText(`超越全园 ${data.percentile.toFixed(1)}% 游客`, 80, 1032)
  ctx.fillStyle = CINNABAR
  ctx.font = `700 28px ${SERIF}`
  ctx.fillText(data.rankName, 80, 1074)
  const rankW = ctx.measureText(data.rankName).width
  if (data.perfectDrop) {
    const label = '完美起航'
    ctx.font = `700 20px ${SANS}`
    const w = ctx.measureText(label).width + 32
    const x = 80 + rankW + 28
    roundedRectPath(ctx, x, 1050, w, 34, 17)
    ctx.strokeStyle = BRASS
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = '#8f6b2a'
    ctx.textAlign = 'center'
    ctx.fillText(label, x + w / 2, 1074)
    ctx.textAlign = 'left'
  }
  // 新纪录黄铜小印
  if (data.isNewRecord) {
    ctx.save()
    ctx.translate(880, 950)
    ctx.rotate((-8 * Math.PI) / 180)
    ctx.strokeStyle = BRASS
    ctx.lineWidth = 3
    roundedRectPath(ctx, -86, -30, 172, 60, 8)
    ctx.stroke()
    ctx.lineWidth = 1.2
    roundedRectPath(ctx, -78, -22, 156, 44, 5)
    ctx.stroke()
    ctx.fillStyle = '#8f6b2a'
    ctx.font = `700 30px ${SERIF}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('新纪录', 0, 2)
    ctx.restore()
  }

  // 四列战绩：极简手绘几何徽记 + 大值 + 小签
  const cols: { label: string; value: string; sub: string; icon: (cx: number, cy: number) => void }[] = [
    {
      label: '拾珠',
      value: String(data.mine),
      sub: `全船 ${data.total} / ${data.pearlsN}`,
      icon: (cx, cy) => {
        ctx.beginPath()
        ctx.arc(cx, cy, 13, 0, Math.PI * 2)
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(cx - 4, cy - 4, 3.2, 0, Math.PI * 2)
        ctx.fill()
      },
    },
    {
      label: '最高连击',
      value: `×${data.maxCombo}`,
      sub: 'COMBO',
      icon: (cx, cy) => {
        for (let k = 0; k < 3; k++) {
          const y = cy + 10 - k * 9
          ctx.beginPath()
          ctx.moveTo(cx - 11 + k * 3, y)
          ctx.lineTo(cx, y - 7)
          ctx.lineTo(cx + 11 - k * 3, y)
          ctx.stroke()
        }
      },
    },
    {
      label: '穿环',
      value: String(data.ringsPassed),
      sub: '涡流加速环',
      icon: (cx, cy) => {
        ctx.beginPath()
        ctx.arc(cx, cy, 13, 0, Math.PI * 2)
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(cx, cy, 7, 0, Math.PI * 2)
        ctx.stroke()
      },
    },
    {
      label: '所驾飞艇',
      value: data.craftName,
      sub: '专属涂装',
      icon: (cx, cy) => {
        ctx.beginPath()
        ctx.moveTo(cx - 14, cy + 4)
        ctx.quadraticCurveTo(cx, cy + 12, cx + 14, cy + 4)
        ctx.lineTo(cx + 8, cy - 2)
        ctx.lineTo(cx - 8, cy - 2)
        ctx.closePath()
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(cx - 2, cy - 2)
        ctx.lineTo(cx - 10, cy - 12)
        ctx.lineTo(cx + 4, cy - 4)
        ctx.stroke()
      },
    },
  ]
  const colW = 240
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i]
    const cx = 60 + colW * i + colW / 2
    ctx.strokeStyle = INK
    ctx.fillStyle = INK
    ctx.lineWidth = 2.2
    c.icon(cx, 1136)
    ctx.textAlign = 'center'
    ctx.fillStyle = INK
    ctx.font = `700 ${i === 3 ? 30 : 40}px ${i === 3 ? SERIF : SCORE_FONT}`
    ctx.fillText(c.value, cx, 1196)
    ctx.fillStyle = MUTED
    ctx.font = `600 19px ${SANS}`
    ctx.fillText(c.label, cx, 1228)
    ctx.font = `400 15px ${SANS}`
    ctx.globalAlpha = 0.8
    ctx.fillText(c.sub, cx, 1252)
    ctx.globalAlpha = 1
    if (i > 0) {
      ctx.strokeStyle = 'rgba(28, 43, 85, 0.18)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(60 + colW * i, 1116)
      ctx.lineTo(60 + colW * i, 1256)
      ctx.stroke()
    }
  }
  ctx.textAlign = 'left'
}

function drawTearAndFooter(ctx: CanvasRenderingContext2D, data: PostcardData): void {
  // 虚线撕口 + 两侧半圆票口
  ctx.strokeStyle = 'rgba(28, 43, 85, 0.45)'
  ctx.lineWidth = 2
  ctx.setLineDash([8, 9])
  ctx.beginPath()
  ctx.moveTo(56, 1292)
  ctx.lineTo(W - 56, 1292)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = PAPER_DIM
  ctx.beginPath()
  ctx.arc(36, 1292, 14, 0, Math.PI * 2)
  ctx.arc(W - 36, 1292, 14, 0, Math.PI * 2)
  ctx.fill()
  // 段位签语
  ctx.textAlign = 'center'
  ctx.fillStyle = INK
  ctx.font = `700 26px ${SERIF}`
  ctx.fillText(`${data.rankName} · 兴安灵湖火山浪潮见证`, W / 2, 1342)
  // 页脚
  ctx.fillStyle = MUTED
  ctx.font = `600 15px ${SANS}`
  ctx.textAlign = 'left'
  ctx.fillText("MERRYLAND · PACIFIC SURF 05' LIMITED", 80, 1384)
  ctx.textAlign = 'right'
  ctx.fillText(`${dateCode(data)} 游园留念`, W - 80, 1384)
  ctx.textAlign = 'left'
}

/** 合成 1080×1440 高清冲浪纪念明信片；无 DOM 返回 null。 */
export async function renderSurfPostcard(data: PostcardData): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined') return null
  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const ctx = out.getContext('2d')
  if (!ctx) return null

  drawPaper(ctx)
  drawHeader(ctx)

  let img: HTMLImageElement | null = null
  if (data.snapshotUrl) img = await loadImage(data.snapshotUrl)
  if (img && probeBlack(img, img.naturalWidth || img.width, img.naturalHeight || img.height)) img = null

  ctx.save()
  ctx.beginPath()
  ctx.rect(PHOTO.x, PHOTO.y, PHOTO.w, PHOTO.h)
  ctx.clip()
  ctx.translate(PHOTO.x, PHOTO.y)
  if (img) drawSnapshot(ctx, img, data)
  else drawIllustration(ctx, data)
  ctx.restore()

  drawPhotoFrameAndStamp(ctx, data)
  drawStub(ctx, data)
  drawTearAndFooter(ctx, data)
  return out
}

/** 一键下载明信片 PNG；无 DOM / 合成失败安全返回 false。 */
export async function downloadSurfPostcard(data: PostcardData): Promise<boolean> {
  try {
    const cv = await renderSurfPostcard(data)
    if (!cv || typeof document === 'undefined') return false
    const a = document.createElement('a')
    a.href = cv.toDataURL('image/png')
    a.download = `笑满天飞艇冲浪明信片-${data.grade}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    return true
  } catch {
    return false
  }
}