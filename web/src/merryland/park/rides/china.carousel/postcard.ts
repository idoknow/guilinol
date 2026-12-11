/**
 * 皇家御马星海限定明信片生成器（旋转木马专属，浏览器端纯 2D Canvas，0 WebGL DC）。
 *
 * 东方复古宫廷烫金 × 桂林兴安笑满天珐琅灯牌印刷审美，900×1600 竖屏 9:16：
 * 上半部 900×1040 居中裁切实时画布（null / 黑帧自动精绘宫廷版画兜底）+ 鎏金回纹角花 + 稀缺铭牌；
 * 手工撕票线（经典版为复古锯齿）+ 两侧半圆票口缺口；
 * 下半部主标题 / 专属编号 / 神驹名与吉签 / 摘星战绩（0 分优雅隐藏）+ 斑驳「御马星运印」。
 * 四款典藏版式：瓷白御苑经典 / 2005 桂林胶片 / 鎏金星海夜宴 / 九色鹿典藏。
 */

import { addFrameTap } from '../../../../gear/frame-tap.ts'

export type PostcardStyleId = 'classic' | 'film2005' | 'gilded' | 'deer'

/** 亮度探针：最大像素亮度和 < 24 判为黑帧（preserveDrawingBuffer:false 未就绪）。 */
export function isBlackFrame(src: CanvasImageSource, w: number, h: number): boolean {
  if (typeof document === 'undefined') return false
  try {
    const probe = document.createElement('canvas')
    probe.width = 24
    probe.height = 24
    const pc = probe.getContext('2d')
    if (!pc || typeof pc.getImageData !== 'function') return false
    pc.drawImage(src, 0, 0, w, h, 0, 0, 24, 24)
    const d = pc.getImageData(0, 0, 24, 24).data
    let max = 0
    for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i] + d[i + 1] + d[i + 2])
    return max < 24
  } catch {
    return false
  }
}

export interface CarouselFrameSnapper {
  /** 挂一次性 frame-tap，在下一帧 WebGL present 前安全拷入离屏画布（兼容 EffectComposer 与 preserveDrawingBuffer:false）。 */
  grabNow(onReady: (canvas: HTMLCanvasElement | null) => void): void
  /** 笑满天渲染路径不走全局 tapFrame：particles.onAfterRender 在 renderer.getRenderTarget()===null 时直接投喂主画布。 */
  feedCanvas(canvas: HTMLCanvasElement): boolean
  getSnapshot(): HTMLCanvasElement | null
  dispose(): void
}

export function createCarouselFrameSnapper(): CarouselFrameSnapper {
  let offscreen: HTMLCanvasElement | null = null
  let hasShot = false
  let untap: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: ((canvas: HTMLCanvasElement | null) => void) | null = null
  let disposed = false

  const dropTap = () => {
    if (untap) {
      untap()
      untap = null
    }
  }

  const dropTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  /** 谁先拿到非黑帧谁先回传，只结算一次。 */
  const settle = (canvas: HTMLCanvasElement | null) => {
    const cb = pending
    pending = null
    dropTap()
    dropTimer()
    if (cb) cb(canvas)
  }

  const copyFrom = (src: HTMLCanvasElement): boolean => {
    if (typeof document === 'undefined' || !src.width || !src.height) return false
    try {
      if (isBlackFrame(src, src.width, src.height)) return false
      if (!offscreen) offscreen = document.createElement('canvas')
      offscreen.width = 720
      offscreen.height = Math.max(1, Math.round((720 * src.height) / src.width))
      const oc = offscreen.getContext('2d')
      if (!oc) return false
      oc.drawImage(src, 0, 0, offscreen.width, offscreen.height)
      hasShot = true
      return true
    } catch {
      return false
    }
  }

  return {
    grabNow(onReady) {
      if (disposed || typeof document === 'undefined') {
        onReady(null)
        return
      }
      dropTap()
      dropTimer()
      pending = onReady
      untap = addFrameTap(canvas => {
        const ok = copyFrom(canvas)
        settle(ok ? offscreen : hasShot ? offscreen : null)
      })
      // 180ms 兜底：frame-tap 与 feedCanvas 都没来（园区路径不触发 tapFrame）时直读主画布，绝不永远挂起
      timer = setTimeout(() => {
        timer = null
        if (disposed || !pending) return
        let shot: HTMLCanvasElement | null = null
        try {
          const main = typeof document.querySelector === 'function' ? document.querySelector('canvas') : null
          if (main && copyFrom(main)) shot = offscreen
        } catch {
          // 主画布不可读：走精绘插画兜底
        }
        settle(shot ?? (hasShot ? offscreen : null))
      }, 180)
    },
    feedCanvas(canvas) {
      if (disposed) return false
      const ok = copyFrom(canvas)
      if (ok && pending) settle(offscreen)
      return ok
    },
    getSnapshot: () => (hasShot ? offscreen : null),
    dispose() {
      disposed = true
      dropTap()
      dropTimer()
      pending = null
      offscreen = null
      hasShot = false
    },
  }
}

export interface CarouselPostcardMeta {
  readonly style: PostcardStyleId
  readonly steedName: string
  readonly steedTitle: string
  readonly steedRarity: 'R' | 'SR' | 'SSR' | 'UR'
  /** 是否已觉醒镀金。 */
  readonly gilded: boolean
  /** 东方吉签短句。 */
  readonly fortune: string
  readonly score: number
  readonly maxCombo: number
  readonly grade: 'NONE' | 'B' | 'A' | 'S' | 'SS' | 'SSS'
  /** 是否发起过星海盛典。 */
  readonly galaHost: boolean
  /** 0..1，≥0.5 标注「星海夜宴」，否则「白昼御苑」。 */
  readonly night: number
}

export interface CarouselPostcardResult {
  readonly dataUrl: string
  readonly serial: string
  readonly shareCaption: string
  readonly style?: PostcardStyleId
  download(): void
}

export interface PostcardPalette {
  readonly id: PostcardStyleId
  readonly label: string
  readonly en: string
  /** 纸面底色。 */
  readonly paper: string
  /** 主文字。 */
  readonly ink: string
  /** 次要文字。 */
  readonly muted: string
  /** 主强调色（朱砂 / 烫金）。 */
  readonly accent: string
  /** 框线主色。 */
  readonly frame: string
  /** 框线次色。 */
  readonly frameSoft: string
  /** 回纹角花鎏金色。 */
  readonly corner: string
  /** 印章色。 */
  readonly stamp: string
  /** 票口缺口外的背景色。 */
  readonly notch: string
  /** 照片描边色。 */
  readonly photoEdge: string
}

const PALETTES: Readonly<Record<PostcardStyleId, PostcardPalette>> = {
  classic: {
    id: 'classic', label: '瓷白御苑经典', en: 'ROYAL COURT CLASSIC',
    paper: '#f7f1e5', ink: '#241c16', muted: '#6a5f52', accent: '#b52a24',
    frame: '#b52a24', frameSoft: '#d8c9ae', corner: '#b98a2e',
    stamp: '#b52a24', notch: '#14161c', photoEdge: '#d4c9b8',
  },
  film2005: {
    id: 'film2005', label: '2005 桂林胶片', en: 'GUILIN FILM 2005',
    paper: '#efe4cc', ink: '#33291c', muted: '#7a6b52', accent: '#9c4a22',
    frame: '#8a744f', frameSoft: '#cdbb98', corner: '#a3742c',
    stamp: '#9c4a22', notch: '#171310', photoEdge: '#b7a684',
  },
  gilded: {
    id: 'gilded', label: '鎏金星海夜宴', en: 'GILDED STAR NIGHT',
    paper: '#141e3c', ink: '#f3e6c8', muted: '#b0a68e', accent: '#dfb254',
    frame: '#dfb254', frameSoft: '#8a7440', corner: '#dfb254',
    stamp: '#dfb254', notch: '#090c18', photoEdge: '#6b5a2e',
  },
  deer: {
    id: 'deer', label: '九色鹿典藏', en: 'NINE-COLOR DEER',
    paper: '#133c38', ink: '#f2e7cd', muted: '#c4b78f', accent: '#e6be6a',
    frame: '#e6be6a', frameSoft: '#3f6b5f', corner: '#e6be6a',
    stamp: '#e6be6a', notch: '#0a1f1c', photoEdge: '#4d7a6c',
  },
}

export function getPostcardPalette(style: PostcardStyleId): PostcardPalette {
  return PALETTES[style]
}

const SERIAL_KEY = 'mld.carousel.postcard.serial.v1'
let memSerial = 200512

function nextSteedSerial(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = Number(localStorage.getItem(SERIAL_KEY))
      const next = Number.isFinite(saved) && saved >= 200500 ? saved + 1 : 200513 + Math.floor(Math.random() * 480) // rng:ui
      localStorage.setItem(SERIAL_KEY, String(next))
      return `NO.${String(next).padStart(6, '0')}`
    }
  } catch {
    // 隐私模式回落内存自增编号
  }
  memSerial++
  return `NO.${String(memSerial).padStart(6, '0')}`
}

export function formatShareCaption(meta: CarouselPostcardMeta, serial: string): string {
  const nightLabel = meta.night >= 0.5 ? '星海夜宴' : '白昼御苑'
  const parts: string[] = []
  parts.push(
    `兴安笑满天的皇家旋转木马，${nightLabel}的灯下，我骑的是「${meta.steedName}」（${meta.steedRarity}${meta.gilded ? '，已鎏金觉醒' : ''}）。`,
  )
  if (meta.fortune) parts.push(`签上写：${meta.fortune}。`)
  if (meta.score > 0) {
    let s = `摘星 ${meta.score} 分`
    if (meta.maxCombo > 0) s += `，最高 ${meta.maxCombo} 连击`
    if (meta.grade !== 'NONE') s += `，拿到 ${meta.grade} 评定`
    parts.push(`${s}。`)
  }
  if (meta.galaHost) parts.push('这场星海盛典，由我发起。')
  parts.push(`二十年前兴安秋游的那圈木马，又在手机里转回来了。限定明信片 ${serial}，桂林人都懂这个浪漫。`)
  return parts.join('')
}

const SERIF = '"Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", sans-serif'
const LATIN = '"Avenir Next", "Gill Sans", sans-serif'

const W = 900
const H = 1600
const PHOTO_H = 1040
const MARGIN = 36
const DIV_Y = 1084

/** 确定性伪随机（肌理做旧用，可复现）。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** 中式回纹角花：外折角 + 内回字螺线 + 方点。 */
function drawMeanderCorner(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, fx: number, fy: number, color: string): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(fx, fy)
  ctx.strokeStyle = color
  ctx.lineWidth = 3
  ctx.lineJoin = 'miter'
  ctx.beginPath()
  ctx.moveTo(0, s)
  ctx.lineTo(0, 0)
  ctx.lineTo(s, 0)
  ctx.stroke()
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(12, s * 0.85)
  ctx.lineTo(12, 12)
  ctx.lineTo(s * 0.85, 12)
  ctx.lineTo(s * 0.85, s * 0.55)
  ctx.lineTo(s * 0.45, s * 0.55)
  ctx.lineTo(s * 0.45, s * 0.32)
  ctx.lineTo(s * 0.66, s * 0.32)
  ctx.stroke()
  ctx.fillStyle = color
  ctx.fillRect(s * 0.6, s * 0.68, 5, 5)
  ctx.restore()
}

/** 八角星芒纹样。 */
function drawStar8(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.beginPath()
  for (let k = 0; k < 16; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 8
    const rr = k % 2 === 0 ? r : r * 0.42
    const x = Math.cos(a) * rr
    const y = Math.sin(a) * rr
    if (k === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.8
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, 2.4, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

/** 鎏金金属拉丝双框（渐变描边 + 框带内细密拉丝线）。 */
function drawBrushedGoldFrame(ctx: CanvasRenderingContext2D, pal: PostcardPalette): void {
  const grad = ctx.createLinearGradient(0, 0, W, H)
  grad.addColorStop(0, '#f7dd9b')
  grad.addColorStop(0.35, '#dfb254')
  grad.addColorStop(0.7, '#8f6b2a')
  grad.addColorStop(1, '#f2d38a')
  ctx.strokeStyle = grad
  ctx.lineWidth = 3
  ctx.strokeRect(12, 12, W - 24, H - 24)
  ctx.lineWidth = 1.2
  ctx.strokeRect(26, 26, W - 52, H - 52)
  ctx.save()
  ctx.globalAlpha = 0.16
  ctx.strokeStyle = pal.accent
  ctx.lineWidth = 1
  for (let y = 15; y <= 24; y += 2) {
    ctx.beginPath()
    ctx.moveTo(14, y)
    ctx.lineTo(W - 14, y)
    ctx.moveTo(14, H - y)
    ctx.lineTo(W - 14, H - y)
    ctx.stroke()
  }
  for (let x = 15; x <= 24; x += 2) {
    ctx.beginPath()
    ctx.moveTo(x, 14)
    ctx.lineTo(x, H - 14)
    ctx.moveTo(W - x, 14)
    ctx.lineTo(W - x, H - 14)
    ctx.stroke()
  }
  ctx.restore()
}

/** 祥云细描框：四边连续云头弧 + 角部圆点。 */
function drawCloudBorder(ctx: CanvasRenderingContext2D, inset: number, color: string): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.6
  const x0 = inset, y0 = inset, x1 = W - inset, y1 = H - inset
  const bump = 7
  const scallop = (ax: number, ay: number, bx: number, by: number) => {
    const len = Math.hypot(bx - ax, by - ay)
    const n = Math.max(2, Math.round(len / 34))
    const nx = -(by - ay) / len, ny = (bx - ax) / len
    ctx.beginPath()
    ctx.moveTo(ax, ay)
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n
      const mx = ax + (bx - ax) * (t0 + t1) / 2 + nx * bump
      const my = ay + (by - ay) * (t0 + t1) / 2 + ny * bump
      ctx.quadraticCurveTo(mx, my, ax + (bx - ax) * t1, ay + (by - ay) * t1)
    }
    ctx.stroke()
  }
  scallop(x0, y0, x1, y0)
  scallop(x1, y0, x1, y1)
  scallop(x1, y1, x0, y1)
  scallop(x0, y1, x0, y0)
  ctx.fillStyle = color
  for (const [px, py] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
    ctx.beginPath()
    ctx.arc(px, py, 3.2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/** 2005 胶片：齿孔暗边 + 温润颗粒 + 暗角 + 日期钢印。 */
function drawFilmTreatment(ctx: CanvasRenderingContext2D, pal: PostcardPalette): void {
  // 齿孔暗边
  ctx.fillStyle = 'rgba(22, 15, 9, 0.84)'
  ctx.fillRect(0, 0, 30, PHOTO_H)
  ctx.fillRect(W - 30, 0, 30, PHOTO_H)
  ctx.fillStyle = pal.paper
  for (let y = 22; y < PHOTO_H - 20; y += 52) {
    roundedRectPath(ctx, 8, y, 14, 22, 4)
    ctx.fill()
    roundedRectPath(ctx, W - 22, y, 14, 22, 4)
    ctx.fill()
  }
  // 暖调颗粒
  const rnd = lcg(20051002)
  for (let i = 0; i < 900; i++) {
    const x = rnd() * W
    const y = rnd() * PHOTO_H
    ctx.fillStyle = i % 2 === 0 ? 'rgba(58, 40, 20, 0.07)' : 'rgba(255, 240, 208, 0.06)'
    ctx.fillRect(x, y, 1.6, 1.6)
  }
  // 温润暗角
  const vig = ctx.createRadialGradient(W / 2, PHOTO_H * 0.46, W * 0.32, W / 2, PHOTO_H * 0.5, PHOTO_H * 0.74)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(30, 20, 10, 0.36)')
  ctx.fillStyle = vig
  ctx.fillRect(0, 0, W, PHOTO_H)
  // 泛黄相纸薄纱
  ctx.fillStyle = 'rgba(146, 104, 44, 0.08)'
  ctx.fillRect(0, 0, W, PHOTO_H)
  // 2005 桂林游园日期钢印（压凸：亮偏移 + 暗主字）
  const now = new Date()
  const date = `2005.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`
  ctx.save()
  ctx.translate(56, PHOTO_H - 64)
  ctx.rotate((-3.5 * Math.PI) / 180)
  ctx.font = `700 26px ${SERIF}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = 'rgba(255, 244, 214, 0.5)'
  ctx.fillText(`${date} 桂林·兴安`, 1.4, 1.4)
  ctx.fillStyle = 'rgba(88, 58, 26, 0.82)'
  ctx.fillText(`${date} 桂林·兴安`, 0, 0)
  ctx.font = `600 14px ${SANS}`
  ctx.fillStyle = 'rgba(88, 58, 26, 0.66)'
  ctx.fillText('笑满天游园纪念钢印', 0, 24)
  ctx.restore()
}

/** 右上角紧凑稀缺铭牌（珐琅深底 + 烫金字）。 */
function drawRarityBadge(ctx: CanvasRenderingContext2D, meta: CarouselPostcardMeta, pal: PostcardPalette): void {
  const line1 = `${meta.steedRarity}${meta.gilded ? ' · 鎏金觉醒' : ''}`
  const line2 = meta.galaHost ? '星海盛典发起人' : ''
  ctx.font = `700 22px ${SANS}`
  const w1 = ctx.measureText(line1).width
  ctx.font = `600 15px ${SANS}`
  const w2 = line2 ? ctx.measureText(line2).width : 0
  const bw = Math.max(w1, w2) + 36
  const bh = line2 ? 66 : 44
  // 留出右上回纹角花安全区（W - 80 .. W - 18），彻底杜绝徽章压角花！
  const bx = W - 88 - bw
  const by = 28
  roundedRectPath(ctx, bx, by, bw, bh, 10)
  ctx.fillStyle = 'rgba(10, 12, 22, 0.68)'
  ctx.fill()
  ctx.strokeStyle = pal.accent
  ctx.lineWidth = 1.6
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#f0d48a'
  ctx.font = `700 22px ${SANS}`
  ctx.fillText(line1, bx + bw / 2, by + (line2 ? 22 : bh / 2))
  if (line2) {
    ctx.fillStyle = '#e8dcc0'
    ctx.font = `600 15px ${SANS}`
    ctx.fillText(line2, bx + bw / 2, by + 47)
  }
}

/** 斑驳「御马星运印」：斜角圆形锯齿章 + 双细内环 + 印泥做旧。 */
function drawStarSteedStamp(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, pal: PostcardPalette): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-12 * Math.PI) / 180)
  const teeth = 40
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
  ctx.globalAlpha = 0.9
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, radius - 9, 0, Math.PI * 2)
  ctx.lineWidth = 2.4
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, radius - 16, 0, Math.PI * 2)
  ctx.lineWidth = 1.3
  ctx.globalAlpha = 0.72
  ctx.stroke()
  ctx.globalAlpha = 0.92
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = pal.stamp
  ctx.font = `700 11px ${LATIN}`
  ctx.fillText('ROYAL STAR STEED', 0, -34)
  ctx.font = `700 22px ${SERIF}`
  ctx.fillText('御马星运印', 0, -2)
  const now = new Date()
  ctx.globalAlpha = 0.74
  ctx.font = `600 13px ${SANS}`
  ctx.fillText(`${now.getFullYear()}·${String(now.getMonth() + 1).padStart(2, '0')} 游园`, 0, 28)
  // 斑驳印泥肌理（纸底色散点）
  const rnd = lcg(644200512)
  ctx.globalAlpha = 0.42
  ctx.fillStyle = pal.paper
  for (let i = 0; i < 170; i++) {
    const ang = rnd() * Math.PI * 2
    const rr = Math.sqrt(rnd()) * radius
    ctx.fillRect(Math.cos(ang) * rr, Math.sin(ang) * rr, 2.2, 2.2)
  }
  ctx.restore()
}

/** 九色鹿专属「瑞兽巡游」竖式鎏金印签。 */
function drawDeerSeal(ctx: CanvasRenderingContext2D, x: number, y: number, pal: PostcardPalette): void {
  ctx.save()
  roundedRectPath(ctx, x, y, 46, 132, 6)
  ctx.strokeStyle = pal.accent
  ctx.lineWidth = 2
  ctx.stroke()
  roundedRectPath(ctx, x + 5, y + 5, 36, 122, 4)
  ctx.lineWidth = 1
  ctx.globalAlpha = 0.7
  ctx.stroke()
  ctx.globalAlpha = 1
  ctx.fillStyle = pal.accent
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 22px ${SERIF}`
  const chars = '瑞兽巡游'
  for (let i = 0; i < chars.length; i++) ctx.fillText(chars[i], x + 23, y + 26 + i * 28)
  ctx.restore()
}

/** 桂林喀斯特峰丛剪影（确定性伪随机，两层远近）。 */
function drawKarstRange(ctx: CanvasRenderingContext2D, baseY: number, height: number, color: string, seed: number): void {
  const rnd = lcg(seed)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(-20, baseY + 220)
  ctx.lineTo(-20, baseY)
  let x = -20
  while (x < W + 40) {
    const pw = 70 + rnd() * 110
    const ph = height * (0.5 + rnd() * 0.7)
    ctx.quadraticCurveTo(x + pw * 0.18, baseY - ph, x + pw * 0.5, baseY - ph)
    ctx.quadraticCurveTo(x + pw * 0.82, baseY - ph, x + pw, baseY)
    x += pw * (0.72 + rnd() * 0.3)
  }
  ctx.lineTo(W + 40, baseY + 220)
  ctx.closePath()
  ctx.fill()
}

/** 鎏金奔腾骏马剪影（局部坐标约 ±70，flip 朝左）。 */
function drawGildedSteed(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, flip: boolean): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(flip ? -s : s, s)
  const g = ctx.createLinearGradient(-50, -45, 50, 30)
  g.addColorStop(0, '#f2d38a')
  g.addColorStop(1, '#b9812e')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.moveTo(-44, 6)
  ctx.quadraticCurveTo(-52, -12, -34, -16)
  ctx.quadraticCurveTo(-10, -24, 12, -18)
  ctx.quadraticCurveTo(22, -34, 34, -42)
  ctx.quadraticCurveTo(44, -46, 52, -38)
  ctx.lineTo(58, -30)
  ctx.quadraticCurveTo(48, -26, 42, -26)
  ctx.quadraticCurveTo(36, -16, 30, -8)
  ctx.lineTo(52, 10)
  ctx.lineTo(56, 20)
  ctx.lineTo(48, 20)
  ctx.lineTo(30, 4)
  ctx.lineTo(18, 14)
  ctx.lineTo(24, 26)
  ctx.lineTo(16, 26)
  ctx.lineTo(8, 12)
  ctx.quadraticCurveTo(-8, 16, -20, 10)
  ctx.lineTo(-34, 26)
  ctx.lineTo(-44, 30)
  ctx.lineTo(-42, 22)
  ctx.lineTo(-30, 8)
  ctx.lineTo(-40, 12)
  ctx.lineTo(-52, 22)
  ctx.lineTo(-56, 16)
  ctx.closePath()
  ctx.fill()
  // 飘尾
  ctx.beginPath()
  ctx.moveTo(-42, -8)
  ctx.quadraticCurveTo(-62, -2, -70, 14)
  ctx.quadraticCurveTo(-58, 10, -50, 14)
  ctx.quadraticCurveTo(-52, 4, -40, 2)
  ctx.closePath()
  ctx.fill()
  // 飞扬鬃毛
  ctx.beginPath()
  ctx.moveTo(14, -20)
  ctx.quadraticCurveTo(24, -36, 36, -44)
  ctx.lineTo(30, -32)
  ctx.lineTo(24, -24)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

/** 漂浮孔明灯（暖光晕 + 灯身 + 焰心）。 */
function drawSkyLantern(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, alpha: number): void {
  ctx.save()
  ctx.globalAlpha = alpha
  const glow = ctx.createRadialGradient(x, y, 2, x, y, 34 * s)
  glow.addColorStop(0, 'rgba(255, 196, 110, 0.5)')
  glow.addColorStop(1, 'rgba(255, 196, 110, 0)')
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(x, y, 34 * s, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#f6a94e'
  ctx.beginPath()
  ctx.moveTo(x - 9 * s, y + 10 * s)
  ctx.quadraticCurveTo(x - 12 * s, y - 12 * s, x, y - 14 * s)
  ctx.quadraticCurveTo(x + 12 * s, y - 12 * s, x + 9 * s, y + 10 * s)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#ffe6ae'
  ctx.fillRect(x - 6 * s, y + 8 * s, 12 * s, 3 * s)
  ctx.fillStyle = '#fff3cf'
  ctx.beginPath()
  ctx.arc(x, y + 4 * s, 2.6 * s, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

/** 锦鲤星雨：拖尾星光的游鲤剪影。 */
function drawKoiComet(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, ang: number, color: string): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(ang)
  ctx.scale(s, s)
  const trail = ctx.createLinearGradient(-70, 0, 0, 0)
  trail.addColorStop(0, 'rgba(255, 232, 170, 0)')
  trail.addColorStop(1, 'rgba(255, 232, 170, 0.55)')
  ctx.strokeStyle = trail
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(-70, 0)
  ctx.quadraticCurveTo(-30, -6, 0, 0)
  ctx.stroke()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(14, 0)
  ctx.quadraticCurveTo(4, -7, -8, -3)
  ctx.quadraticCurveTo(-14, 0, -8, 3)
  ctx.quadraticCurveTo(4, 7, 14, 0)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(-8, 0)
  ctx.quadraticCurveTo(-20, -8, -24, -2)
  ctx.quadraticCurveTo(-18, 0, -24, 6)
  ctx.quadraticCurveTo(-16, 6, -8, 0)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

/**
 * 精绘兜底插画《兴安笑满天·星海皇家旋转木马》：无实机帧 / 黑帧时纯 Canvas 2D 绘制，
 * 夜空星海（白昼淡青暖云）+ 桂林山水剪影 + 孔雀绿重檐八角攒尖亭 + 暖金星海华盖与 8 道光柱
 * + 鎏金骏马 + 孔明灯与锦鲤星雨，与下半部票根同纸同色浑然一体。
 */
function drawRoyalCarouselArtwork(ctx: CanvasRenderingContext2D, meta: CarouselPostcardMeta, pal: PostcardPalette): void {
  const night = meta.night >= 0.5
  const rnd = lcg(night ? 20051208 : 20050601)
  const cx = W / 2
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, W, PHOTO_H)
  ctx.clip()

  // 天空：夜晚深靛银河，白昼淡青暖云
  const sky = ctx.createLinearGradient(0, 0, 0, PHOTO_H)
  if (night) {
    sky.addColorStop(0, '#060a20')
    sky.addColorStop(0.45, '#131f4c')
    sky.addColorStop(0.8, '#2c3a72')
    sky.addColorStop(1, '#4a4a7e')
  } else {
    sky.addColorStop(0, '#a8d8d2')
    sky.addColorStop(0.5, '#dcecd8')
    sky.addColorStop(0.85, '#f6e7c4')
    sky.addColorStop(1, '#f2d9a8')
  }
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, PHOTO_H)

  if (night) {
    ctx.save()
    ctx.translate(cx, 300)
    ctx.rotate(-0.32)
    const band = ctx.createLinearGradient(0, -130, 0, 130)
    band.addColorStop(0, 'rgba(150, 170, 230, 0)')
    band.addColorStop(0.5, 'rgba(190, 205, 255, 0.22)')
    band.addColorStop(1, 'rgba(150, 170, 230, 0)')
    ctx.fillStyle = band
    ctx.fillRect(-700, -130, 1400, 260)
    ctx.restore()
    for (let i = 0; i < 170; i++) {
      const x = rnd() * W
      const y = rnd() * 620
      ctx.globalAlpha = 0.25 + rnd() * 0.7
      ctx.fillStyle = i % 5 === 0 ? '#ffe9b8' : '#dfe8ff'
      ctx.beginPath()
      ctx.arc(x, y, 0.6 + rnd() * 1.7, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
    for (let i = 0; i < 7; i++) drawStar8(ctx, 60 + rnd() * (W - 120), 40 + rnd() * 380, 5 + rnd() * 6, 'rgba(255, 233, 184, 0.8)')
  } else {
    for (let i = 0; i < 9; i++) {
      const ccx = rnd() * W
      const ccy = 60 + rnd() * 330
      const cw = 90 + rnd() * 150
      const cloud = ctx.createRadialGradient(ccx, ccy, 6, ccx, ccy, cw)
      cloud.addColorStop(0, 'rgba(255, 244, 220, 0.75)')
      cloud.addColorStop(1, 'rgba(255, 244, 220, 0)')
      ctx.fillStyle = cloud
      ctx.beginPath()
      ctx.ellipse(ccx, ccy, cw, cw * 0.36, 0, 0, Math.PI * 2)
      ctx.fill()
    }
    const sun = ctx.createRadialGradient(700, 150, 8, 700, 150, 150)
    sun.addColorStop(0, 'rgba(255, 226, 160, 0.9)')
    sun.addColorStop(1, 'rgba(255, 226, 160, 0)')
    ctx.fillStyle = sun
    ctx.beginPath()
    ctx.arc(700, 150, 150, 0, Math.PI * 2)
    ctx.fill()
  }

  // 桂林喀斯特峰丛两层剪影 + 地面暖雾
  drawKarstRange(ctx, 700, 200, night ? 'rgba(20, 28, 62, 0.85)' : 'rgba(96, 148, 138, 0.5)', 701)
  drawKarstRange(ctx, 780, 150, night ? 'rgba(10, 15, 40, 0.95)' : 'rgba(58, 110, 100, 0.65)', 702)
  const mist = ctx.createLinearGradient(0, 700, 0, PHOTO_H)
  mist.addColorStop(0, night ? 'rgba(60, 70, 120, 0)' : 'rgba(246, 232, 200, 0)')
  mist.addColorStop(1, night ? 'rgba(24, 30, 64, 0.9)' : 'rgba(238, 214, 164, 0.9)')
  ctx.fillStyle = mist
  ctx.fillRect(0, 700, W, PHOTO_H - 700)

  // 8 道暖金光柱：华盖檐口洒向台面
  for (let i = 0; i < 8; i++) {
    const px = 250 + (i / 7) * 400
    const topX = cx + (px - cx) * 0.55
    const beam = ctx.createLinearGradient(0, 480, 0, 910)
    beam.addColorStop(0, night ? 'rgba(255, 208, 120, 0.34)' : 'rgba(255, 208, 120, 0.22)')
    beam.addColorStop(1, 'rgba(255, 208, 120, 0.02)')
    ctx.fillStyle = beam
    ctx.beginPath()
    ctx.moveTo(topX - 7, 480)
    ctx.lineTo(topX + 7, 480)
    ctx.lineTo(px + 20, 910)
    ctx.lineTo(px - 20, 910)
    ctx.closePath()
    ctx.fill()
  }

  // 孔雀绿台基 + 鎏金描边
  ctx.fillStyle = night ? '#0e2a26' : '#1d4a42'
  ctx.beginPath()
  ctx.ellipse(cx, 918, 268, 46, 0, 0, Math.PI * 2)
  ctx.fill()
  const deck = ctx.createLinearGradient(cx - 260, 0, cx + 260, 0)
  deck.addColorStop(0, '#1f5a4e')
  deck.addColorStop(0.5, '#2e7a66')
  deck.addColorStop(1, '#1f5a4e')
  ctx.fillStyle = deck
  ctx.beginPath()
  ctx.ellipse(cx, 902, 252, 38, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#dfb254'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.ellipse(cx, 902, 252, 38, 0, 0, Math.PI * 2)
  ctx.stroke()

  // 鎏金立杆 + 三匹奔腾骏马
  const steeds = [
    { x: cx - 150, y: 780, s: 1.05, flip: false },
    { x: cx + 10, y: 820, s: 1.25, flip: true },
    { x: cx + 155, y: 765, s: 0.95, flip: false },
  ]
  ctx.strokeStyle = 'rgba(223, 178, 84, 0.85)'
  ctx.lineWidth = 4
  for (const st of steeds) {
    ctx.beginPath()
    ctx.moveTo(st.x, 480)
    ctx.lineTo(st.x, 900)
    ctx.stroke()
  }
  for (const st of steeds) drawGildedSteed(ctx, st.x, st.y, st.s, st.flip)

  // 暖金星海华盖穹顶（先画，重檐压住穹顶上半）
  const dome = ctx.createRadialGradient(cx, 470, 10, cx, 470, 220)
  dome.addColorStop(0, '#ffe9b0')
  dome.addColorStop(0.55, '#e8b95c')
  dome.addColorStop(1, '#a3742c')
  ctx.fillStyle = dome
  ctx.beginPath()
  ctx.ellipse(cx, 486, 208, 52, 0, Math.PI, Math.PI * 2)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = 'rgba(140, 96, 36, 0.55)'
  ctx.lineWidth = 1.6
  for (let i = 1; i < 8; i++) {
    const a = Math.PI + (i * Math.PI) / 8
    ctx.beginPath()
    ctx.moveTo(cx, 486)
    ctx.lineTo(cx + Math.cos(a) * 208, 486 + Math.sin(a) * 52)
    ctx.stroke()
  }
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI + (i * Math.PI) / 8
    drawStar8(ctx, cx + Math.cos(a) * 200, 486 + Math.sin(a) * 48, 5, '#fff0c4')
  }
  ctx.strokeStyle = '#dfb254'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(cx - 208, 486)
  ctx.lineTo(cx + 208, 486)
  ctx.stroke()

  // 孔雀绿重檐八角攒尖亭：上檐
  const roofGrad = ctx.createLinearGradient(0, 190, 0, 462)
  roofGrad.addColorStop(0, '#2e8a72')
  roofGrad.addColorStop(0.6, '#175a4a')
  roofGrad.addColorStop(1, '#0d3d33')
  ctx.fillStyle = roofGrad
  ctx.beginPath()
  ctx.moveTo(cx, 196)
  ctx.quadraticCurveTo(cx - 40, 290, cx - 150, 322)
  ctx.quadraticCurveTo(cx - 175, 328, cx - 186, 314)
  ctx.lineTo(cx - 178, 338)
  ctx.quadraticCurveTo(cx - 90, 352, cx, 352)
  ctx.quadraticCurveTo(cx + 90, 352, cx + 178, 338)
  ctx.lineTo(cx + 186, 314)
  ctx.quadraticCurveTo(cx + 175, 328, cx + 150, 322)
  ctx.quadraticCurveTo(cx + 40, 290, cx, 196)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = 'rgba(223, 178, 84, 0.7)'
  ctx.lineWidth = 2
  for (const dx of [-150, -75, 0, 75, 150]) {
    ctx.beginPath()
    ctx.moveTo(cx, 200)
    ctx.quadraticCurveTo(cx + dx * 0.4, 290, cx + dx, 330)
    ctx.stroke()
  }
  ctx.strokeStyle = '#dfb254'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(cx - 186, 314)
  ctx.quadraticCurveTo(cx - 90, 352, cx, 352)
  ctx.quadraticCurveTo(cx + 90, 352, cx + 186, 314)
  ctx.stroke()
  // 重檐间鼓座 + 鎏金格窗
  ctx.fillStyle = '#0d3d33'
  ctx.fillRect(cx - 78, 352, 156, 34)
  ctx.fillStyle = 'rgba(223, 178, 84, 0.8)'
  for (let i = 0; i < 6; i++) ctx.fillRect(cx - 66 + i * 24, 358, 10, 22)
  // 下檐（更宽，压住华盖穹顶上半）
  ctx.fillStyle = roofGrad
  ctx.beginPath()
  ctx.moveTo(cx - 96, 386)
  ctx.quadraticCurveTo(cx - 200, 408, cx - 252, 428)
  ctx.quadraticCurveTo(cx - 272, 434, cx - 282, 420)
  ctx.lineTo(cx - 274, 446)
  ctx.quadraticCurveTo(cx - 120, 462, cx, 462)
  ctx.quadraticCurveTo(cx + 120, 462, cx + 274, 446)
  ctx.lineTo(cx + 282, 420)
  ctx.quadraticCurveTo(cx + 272, 434, cx + 252, 428)
  ctx.quadraticCurveTo(cx + 200, 408, cx + 96, 386)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = '#dfb254'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(cx - 282, 420)
  ctx.quadraticCurveTo(cx - 120, 462, cx, 462)
  ctx.quadraticCurveTo(cx + 120, 462, cx + 282, 420)
  ctx.stroke()
  // 宝顶：鎏金宝珠 + 星芒
  ctx.strokeStyle = '#dfb254'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(cx, 196)
  ctx.lineTo(cx, 158)
  ctx.stroke()
  const orb = ctx.createRadialGradient(cx - 3, 148, 1, cx, 150, 13)
  orb.addColorStop(0, '#fff0c4')
  orb.addColorStop(1, '#c99a3e')
  ctx.fillStyle = orb
  ctx.beginPath()
  ctx.arc(cx, 150, 12, 0, Math.PI * 2)
  ctx.fill()
  drawStar8(ctx, cx, 118, 9, 'rgba(255, 233, 184, 0.9)')

  // 漂浮孔明灯 + 锦鲤星雨
  const lanterns: [number, number, number][] = [[96, 240, 1.1], [170, 430, 0.8], [760, 210, 1.2], [820, 420, 0.85], [640, 130, 0.7], [260, 150, 0.75]]
  for (const [lx, ly, ls] of lanterns) drawSkyLantern(ctx, lx, ly, ls, night ? 0.95 : 0.7)
  drawKoiComet(ctx, 150, 560, 1.1, -0.5, night ? '#ffd98e' : '#e8963e')
  drawKoiComet(ctx, 700, 540, 0.9, -2.6, night ? '#ffe9b8' : '#d97f2e')
  drawKoiComet(ctx, 600, 96, 0.8, -0.2, night ? '#ffd98e' : '#e8963e')

  // 画题（左上，避开回纹角花与右上铭牌）
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = night ? '#f2d38a' : pal.accent
  ctx.font = `700 34px ${SERIF}`
  ctx.fillText('兴安笑满天', 110, 78)
  ctx.font = `600 22px ${SERIF}`
  ctx.fillText('星海皇家旋转木马', 110, 112)
  ctx.font = `600 13px ${LATIN}`
  ctx.globalAlpha = 0.72
  ctx.fillText('ROYAL STAR CAROUSEL · XINGAN', 110, 138)
  ctx.globalAlpha = 1
  ctx.restore()
}

export function renderCarouselPostcard(sourceCanvas: HTMLCanvasElement | null, meta: CarouselPostcardMeta): CarouselPostcardResult {
  const serial = nextSteedSerial()
  const shareCaption = formatShareCaption(meta, serial)
  const pal = getPostcardPalette(meta.style)
  const fallback: CarouselPostcardResult = { dataUrl: '', serial, shareCaption, style: meta.style, download() {} }
  if (typeof document === 'undefined') return fallback
  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const ctx = out.getContext('2d')
  if (!ctx) return fallback

  // 纸面底
  ctx.fillStyle = pal.paper
  ctx.fillRect(0, 0, W, H)

  // 上半部：900×1040 居中裁切实时画布；null / 黑帧走精绘宫廷版画兜底，绝不画黑框
  if (sourceCanvas && !isBlackFrame(sourceCanvas, sourceCanvas.width || 1, sourceCanvas.height || 1)) {
    const sw = sourceCanvas.width || 1280
    const sh = sourceCanvas.height || 720
    const targetAr = W / PHOTO_H
    const srcAr = sw / sh
    let sx = 0, sy = 0, cw = sw, ch = sh
    if (srcAr > targetAr) {
      cw = Math.round(sh * targetAr)
      sx = Math.round((sw - cw) / 2)
    } else {
      ch = Math.round(sw / targetAr)
      sy = Math.round((sh - ch) / 2)
    }
    ctx.drawImage(sourceCanvas, sx, sy, cw, ch, 0, 0, W, PHOTO_H)
  } else {
    drawRoyalCarouselArtwork(ctx, meta, pal)
  }

  // 版式专属照片处理
  if (meta.style === 'film2005') drawFilmTreatment(ctx, pal)
  if (meta.style === 'gilded' || meta.style === 'deer') {
    const vig = ctx.createRadialGradient(W / 2, PHOTO_H * 0.46, W * 0.34, W / 2, PHOTO_H * 0.5, PHOTO_H * 0.72)
    vig.addColorStop(0, 'rgba(0,0,0,0)')
    vig.addColorStop(1, meta.style === 'gilded' ? 'rgba(8, 12, 30, 0.34)' : 'rgba(6, 24, 20, 0.3)')
    ctx.fillStyle = vig
    ctx.fillRect(0, 0, W, PHOTO_H)
  }

  // 照片底部柔和渐变条 + 夜宴/白昼标注
  const scrim = ctx.createLinearGradient(0, PHOTO_H - 130, 0, PHOTO_H)
  scrim.addColorStop(0, 'rgba(10, 12, 20, 0)')
  scrim.addColorStop(1, 'rgba(10, 12, 20, 0.66)')
  ctx.fillStyle = scrim
  ctx.fillRect(0, PHOTO_H - 130, W, 130)

  const nightLabel = meta.night >= 0.5 ? '星海夜宴' : '白昼御苑'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  if (meta.style === 'gilded') {
    ctx.textAlign = 'center'
    ctx.fillStyle = '#f2d38a'
    ctx.font = `700 48px ${SERIF}`
    ctx.fillText('皇家星海旋转木马', W / 2, PHOTO_H - 86)
    ctx.textAlign = 'left'
  }
  ctx.fillStyle = '#fff6e4'
  ctx.font = `700 20px ${SANS}`
  ctx.fillText(`桂林 · 兴安笑满天  ${nightLabel}`, 114, PHOTO_H - 34)
  ctx.textAlign = 'right'
  ctx.fillStyle = '#e4dacc'
  ctx.font = `600 14px ${LATIN}`
  ctx.fillText(pal.en, W - 114, PHOTO_H - 34)

  // 照片描边 + 四角鎏金回纹角花 + 稀缺铭牌
  ctx.textAlign = 'left'
  ctx.strokeStyle = pal.photoEdge
  ctx.lineWidth = 2
  ctx.strokeRect(1, 1, W - 2, PHOTO_H - 2)
  const cs = 62
  drawMeanderCorner(ctx, 18, 18, cs, 1, 1, pal.corner)
  drawMeanderCorner(ctx, W - 18, 18, cs, -1, 1, pal.corner)
  drawMeanderCorner(ctx, 18, PHOTO_H - 18, cs, 1, -1, pal.corner)
  drawMeanderCorner(ctx, W - 18, PHOTO_H - 18, cs, -1, -1, pal.corner)
  drawRarityBadge(ctx, meta, pal)

  // 撕票线：经典版复古锯齿，其余手工虚线；两侧半圆票口缺口
  ctx.strokeStyle = pal.frameSoft
  ctx.lineWidth = 2
  if (meta.style === 'classic') {
    ctx.beginPath()
    const step = 18
    let up = true
    ctx.moveTo(MARGIN - 12, DIV_Y)
    for (let x = MARGIN - 12 + step; x <= W - MARGIN + 12; x += step) {
      ctx.lineTo(x, DIV_Y + (up ? -5 : 5))
      up = !up
    }
    ctx.stroke()
  } else {
    ctx.setLineDash([7, 9])
    ctx.beginPath()
    ctx.moveTo(MARGIN - 12, DIV_Y)
    ctx.lineTo(W - MARGIN + 12, DIV_Y)
    ctx.stroke()
    ctx.setLineDash([])
  }
  // 两侧半圆票口缺口严格收在 13px 内（外框线在 x=14），彻底消除压线残留半颗圆点！
  ctx.fillStyle = pal.notch
  ctx.beginPath()
  ctx.arc(0, DIV_Y, 13, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(W, DIV_Y, 13, 0, Math.PI * 2)
  ctx.fill()

  // 下半部：主标题 + 专属编号（显式重置 textAlign='left'，防 drawRarityBadge 遗留 center 导致前半裁切！）
  const ty = DIV_Y + 66
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = pal.ink
  ctx.font = `700 42px ${SERIF}`
  ctx.fillText('兴安笑满天 · 皇家旋转木马', MARGIN, ty)
  ctx.textAlign = 'right'
  ctx.fillStyle = pal.accent
  ctx.font = `700 21px "Rockwell", Georgia, serif`
  ctx.fillText(serial, W - MARGIN, ty - 6)

  // 神驹名与封号 + 吉签
  ctx.textAlign = 'left'
  ctx.fillStyle = pal.accent
  ctx.font = `700 30px ${SERIF}`
  ctx.fillText(`${meta.steedName} · ${meta.steedTitle}`, MARGIN, ty + 54)
  ctx.textAlign = 'right'
  ctx.fillStyle = pal.muted
  ctx.font = `600 19px ${SANS}`
  ctx.fillText(nightLabel, W - MARGIN, ty + 52)
  ctx.textAlign = 'left'
  if (meta.fortune) {
    ctx.fillStyle = pal.ink
    ctx.globalAlpha = 0.86
    ctx.font = `400 24px ${SERIF}`
    ctx.fillText(`「${meta.fortune}」`, MARGIN, ty + 100)
    ctx.globalAlpha = 1
  }

  // 摘星战绩行：0 分优雅隐藏，不留尴尬
  if (meta.score > 0) {
    let stats = `摘星 ${meta.score} 分`
    if (meta.maxCombo > 0) stats += ` · 最高连击 ×${meta.maxCombo}`
    if (meta.grade !== 'NONE') stats += ` · 评定 ${meta.grade}`
    ctx.fillStyle = pal.accent
    ctx.font = `700 23px ${SANS}`
    ctx.fillText(stats, MARGIN, ty + 148)
  }

  // 分隔线 + 结构化信息
  const my = ty + 176
  ctx.strokeStyle = pal.frameSoft
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(MARGIN, my)
  ctx.lineTo(MARGIN + 520, my)
  ctx.stroke()
  const editionLabel = pal.label.includes(nightLabel) ? pal.label : `${pal.label} · ${nightLabel}`
  const rows: [string, string][] = [
    ['御马星运', `${meta.steedRarity} · ${meta.gilded ? '鎏金觉醒' : '原姿初醒'}${meta.galaHost ? ' · 盛典发起人' : ''}`],
    ['典藏版式', editionLabel],
    ['线上入口', '桂林在线 3D 复刻 · 兴安笑满天主题乐园'],
  ]
  for (let i = 0; i < rows.length; i++) {
    const [k, v] = rows[i]
    const ry = my + 36 + i * 42
    ctx.fillStyle = pal.muted
    ctx.font = `700 17px ${SANS}`
    ctx.fillText(k, MARGIN, ry)
    ctx.fillStyle = pal.ink
    ctx.font = `400 18px ${SANS}`
    ctx.fillText(v, MARGIN + 96, ry)
  }

  // 右下斑驳印章；九色鹿版叠竖式鎏金印签
  drawStarSteedStamp(ctx, W - MARGIN - 96, my + 86, 76, pal)
  if (meta.style === 'deer') drawDeerSeal(ctx, W - MARGIN - 236, my + 22, pal)

  // 版式外框
  if (meta.style === 'gilded') {
    drawBrushedGoldFrame(ctx, pal)
    drawStar8(ctx, W / 2, 34, 16, pal.accent)
    drawStar8(ctx, W / 2, H - 32, 16, pal.accent)
  } else if (meta.style === 'deer') {
    drawCloudBorder(ctx, 24, pal.accent)
  } else {
    ctx.strokeStyle = pal.frame
    ctx.lineWidth = meta.style === 'classic' ? 2.2 : 2
    ctx.strokeRect(14, 14, W - 28, H - 28)
    ctx.strokeStyle = pal.frameSoft
    ctx.lineWidth = 1
    ctx.strokeRect(26, 26, W - 52, H - 52)
  }

  // 页脚
  ctx.fillStyle = pal.muted
  ctx.font = `600 13px ${LATIN}`
  ctx.fillText('MERRYLAND · GUILIN — ROYAL CAROUSEL', MARGIN, H - 40)
  ctx.textAlign = 'right'
  const now = new Date()
  ctx.font = `400 13px ${SANS}`
  ctx.fillText(`${now.getFullYear()}·${String(now.getMonth() + 1).padStart(2, '0')}·${String(now.getDate()).padStart(2, '0')} 游园留念`, W - MARGIN, H - 40)

  let dataUrl = ''
  try {
    dataUrl = out.toDataURL('image/png')
  } catch {
    // 画布被污染等异常：保留编号与文案，图片留空
  }
  return {
    dataUrl,
    serial,
    shareCaption,
    style: meta.style,
    download() {
      if (!dataUrl || typeof document === 'undefined') return
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = `笑满天皇家旋转木马明信片-${meta.style}-${serial.replace(/\D/g, '')}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
    },
  }
}