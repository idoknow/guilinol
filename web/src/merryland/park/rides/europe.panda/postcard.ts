/**
 * 熊猫城堡（europe.panda）1080×1440 电影感复古珐琅烫金竖版纪念画报。
 *
 * - createFrameSnapper：借 gear/frame-tap 在 WebGL present 前一次性安全抓帧（0 持续开销）；
 * - renderPandaPostcard：4 套艺术相框 × 8 款程序化矢量藏品徽章 + 撕票齿线票根 + 斑驳朱砂邮戳；
 * - Node 单测环境（无 document）安全退化：抓帧器空转、渲染器返回 null，可注入 mock canvas 宿主。
 */
import { addFrameTap } from '../../../../gear/frame-tap.ts'
import type { PandaFortune, PandaRelic, PandaRunReceipt } from './gameplay.ts'

/** gameplay.ts 的相框 id 为 string；此处收敛为 4 款限定相框的字面量联合。 */
export type PandaFrameId = 'classic' | 'royal-gold' | 'guilin-jade' | 'aurora-crown'

// ── 零黑屏抓帧器 ───────────────────────────────────────────────────────────

export interface PandaFrameSnapper {
  /** 挂一次性 frame tap，在下一帧 present 前把主画布拷入离屏画布后立刻注销。 */
  arm(): void
  /** 出口拍照亭点击时抓当前实时帧；无 DOM 环境立即回调 null。 */
  grabNow(onReady: (canvas: HTMLCanvasElement | null) => void): void
  getSnapshot(): HTMLCanvasElement | null
  clear(): void
  dispose(): void
}

export function createFrameSnapper(): PandaFrameSnapper {
  let offscreen: HTMLCanvasElement | null = null
  let hasShot = false
  let untap: (() => void) | null = null
  let disposed = false

  const ensureOffscreen = (): HTMLCanvasElement | null => {
    if (typeof document === 'undefined') return null
    if (!offscreen) offscreen = document.createElement('canvas')
    return offscreen
  }

  const copyFrom = (src: HTMLCanvasElement): boolean => {
    const dst = ensureOffscreen()
    if (!dst) return false
    try {
      const sw = src.width || 1
      const sh = src.height || 1
      dst.width = 720
      dst.height = Math.max(1, Math.round((720 * sh) / sw))
      const ctx = dst.getContext('2d')
      if (!ctx) return false
      ctx.drawImage(src, 0, 0, dst.width, dst.height)
      hasShot = true
      return true
    } catch {
      return false
    }
  }

  const dropTap = () => {
    if (untap) {
      untap()
      untap = null
    }
  }

  return {
    arm() {
      if (disposed || typeof document === 'undefined') return
      dropTap()
      untap = addFrameTap(canvas => {
        dropTap()
        copyFrom(canvas)
      })
    },
    grabNow(onReady) {
      if (disposed || typeof document === 'undefined') {
        onReady(null)
        return
      }
      dropTap()
      let settled = false
      const done = (canvas: HTMLCanvasElement | null) => {
        if (settled) return
        settled = true
        dropTap()
        onReady(canvas)
      }
      untap = addFrameTap(canvas => {
        done(copyFrom(canvas) ? offscreen : null)
      })
      // 若帧循环未触发 addFrameTap，160ms 后兜底读取主画布或返回空以走精绘插画
      setTimeout(() => {
        if (settled) return
        const mainCanvas = document.querySelector('canvas')
        if (mainCanvas && mainCanvas.width > 0 && mainCanvas.height > 0 && copyFrom(mainCanvas)) {
          done(offscreen)
        } else {
          done(null)
        }
      }, 160)
    },
    getSnapshot: () => (hasShot ? offscreen : null),
    clear() {
      hasShot = false
    },
    dispose() {
      disposed = true
      dropTap()
      offscreen = null
      hasShot = false
    },
  }
}

// ── 画报渲染 ───────────────────────────────────────────────────────────────

export interface PandaPostcardMeta {
  readonly receipt: PandaRunReceipt
  readonly fortune?: PandaFortune | null
  /** 覆盖 receipt.frameId（相框切换即时重绘用）。 */
  readonly frameId?: PandaFrameId
  /** 极光盛典是否触发（战绩摘要行用）。 */
  readonly feverTriggered?: boolean
  readonly capturedAt?: Date
}

export interface PandaPostcardResult {
  readonly dataUrl: string
  readonly width: 1080
  readonly height: 1440
  readonly serial: string
  download(): void
}

/** Node 单测注入 mock canvas 用；浏览器默认走 document.createElement。 */
export interface PandaCanvasHost {
  createCanvas(width: number, height: number): HTMLCanvasElement | null
}

const W = 1080
const H = 1440
const PHOTO = { x: 44, y: 44, w: 992, h: 920 } as const
const PERF_Y = 1004

const SONG = '"Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
const NUM = '"Rockwell", "American Typewriter", Georgia, serif'

interface FrameTheme {
  readonly paper: string
  readonly paperDeep: string
  readonly ink: string
  readonly muted: string
  readonly lineOuter: string
  readonly lineInner: string
  readonly accent: string
  readonly serial: string
  readonly night: boolean
  readonly corner: 'rivet' | 'fleur' | 'bamboo' | 'star'
}

const FRAME_THEMES: Readonly<Record<PandaFrameId, FrameTheme>> = {
  classic: {
    paper: '#f7f1e5', paperDeep: '#ece1cb', ink: '#1e1a18', muted: '#6a6056',
    lineOuter: '#1c2b55', lineInner: '#cfa14a', accent: '#b02c28', serial: '#b02c28',
    night: false, corner: 'rivet',
  },
  'royal-gold': {
    paper: '#182142', paperDeep: '#101934', ink: '#f7edd5', muted: '#b9ae8f',
    lineOuter: '#cfa14a', lineInner: '#f4e3b2', accent: '#e8aa36', serial: '#ffe6a0',
    night: true, corner: 'fleur',
  },
  'guilin-jade': {
    paper: '#eef3ea', paperDeep: '#dfe9da', ink: '#22302a', muted: '#5c6f62',
    lineOuter: '#2e7d5b', lineInner: '#cfa14a', accent: '#b02c28', serial: '#2e7d5b',
    night: false, corner: 'bamboo',
  },
  'aurora-crown': {
    paper: '#101830', paperDeep: '#0b1122', ink: '#e9f4ef', muted: '#9db4ac',
    lineOuter: '#8ef0dc', lineInner: '#cfa14a', accent: '#8ef0dc', serial: '#ffe6a0',
    night: true, corner: 'star',
  },
}

const themeOf = (id: string | undefined): FrameTheme =>
  FRAME_THEMES[(id ?? 'classic') as PandaFrameId] ?? FRAME_THEMES.classic

/** 确定性伪随机（纸纹 / 星点 / 印泥斑驳），不进模拟，无需 simRandom。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function starPath(ctx: CanvasRenderingContext2D, x: number, y: number, ro: number, ri: number, points: number, rot = -Math.PI / 2): void {
  ctx.beginPath()
  for (let k = 0; k < points * 2; k++) {
    const a = rot + (k * Math.PI) / points
    const r = k % 2 === 0 ? ro : ri
    const px = x + Math.cos(a) * r
    const py = y + Math.sin(a) * r
    if (k === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
}

function leafPath(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, ang: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(ang)
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(len * 0.5, -len * 0.22, len, 0)
  ctx.quadraticCurveTo(len * 0.5, len * 0.22, 0, 0)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

// ── 纸面与外框 ─────────────────────────────────────────────────────────────

function drawPaper(ctx: CanvasRenderingContext2D, theme: FrameTheme): void {
  ctx.fillStyle = theme.paper
  ctx.fillRect(0, 0, W, H)

  const edge = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.78)
  edge.addColorStop(0, 'rgba(0,0,0,0)')
  edge.addColorStop(1, theme.night ? 'rgba(0,0,0,0.3)' : 'rgba(90,72,40,0.12)')
  ctx.fillStyle = edge
  ctx.fillRect(0, 0, W, H)

  // 纸纤维细斑
  const rnd = lcg(20261207)
  ctx.fillStyle = theme.night ? 'rgba(247,237,213,0.05)' : 'rgba(90,72,40,0.06)'
  for (let i = 0; i < 860; i++) {
    ctx.fillRect(rnd() * W, rnd() * H, 1.6, 1.6)
  }

  ctx.strokeStyle = theme.lineOuter
  ctx.lineWidth = 3
  ctx.strokeRect(18, 18, W - 36, H - 36)
  ctx.strokeStyle = theme.lineInner
  ctx.lineWidth = 1.5
  ctx.strokeRect(27, 27, W - 54, H - 54)
}

// ── 上半画幅：电影感实景框 ─────────────────────────────────────────────────

function drawCoverPhoto(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement): void {
  const sw = src.width || 1280
  const sh = src.height || 720
  const targetAr = PHOTO.w / PHOTO.h
  const srcAr = sw / sh
  let sx = 0, sy = 0, cw = sw, ch = sh
  if (srcAr > targetAr) {
    cw = Math.round(sh * targetAr)
    sx = Math.round((sw - cw) / 2)
  } else {
    ch = Math.round(sw / targetAr)
    sy = Math.round((sh - ch) / 2)
  }
  ctx.save()
  if ('filter' in ctx) (ctx as CanvasRenderingContext2D & { filter: string }).filter = 'brightness(1.18) contrast(1.08) saturate(1.22)'
  ctx.drawImage(src, sx, sy, cw, ch, PHOTO.x, PHOTO.y, PHOTO.w, PHOTO.h)
  ctx.restore()
  // 电影胶片暖金星河极光氛围润色（让夜景实拍直出小红书大片质感，绝不发灰暗沉！）
  ctx.save()
  ctx.beginPath()
  ctx.rect(PHOTO.x, PHOTO.y, PHOTO.w, PHOTO.h)
  ctx.clip()
  const sheen = ctx.createLinearGradient(PHOTO.x, PHOTO.y, PHOTO.x + PHOTO.w * 0.85, PHOTO.y + PHOTO.h * 0.55)
  sheen.addColorStop(0, 'rgba(72, 207, 168, 0.14)')
  sheen.addColorStop(0.5, 'rgba(255, 204, 102, 0.12)')
  sheen.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = sheen
  ctx.fillRect(PHOTO.x, PHOTO.y, PHOTO.w, PHOTO.h * 0.65)
  const rnd = lcg(6442026)
  for (let i = 0; i < 28; i++) {
    const gx = PHOTO.x + 30 + rnd() * (PHOTO.w - 60)
    const gy = PHOTO.y + 30 + rnd() * (PHOTO.h * 0.72)
    const gr = 1.6 + rnd() * 2.8
    ctx.fillStyle = i % 3 === 0 ? 'rgba(136, 240, 214, 0.65)' : 'rgba(255, 228, 152, 0.78)'
    ctx.beginPath()
    ctx.arc(gx, gy, gr, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/** 兴安笑满天 · 熊猫城堡极光夜宴精绘水彩插画（无 3D 实景帧时的高品质海报底画）。 */
function drawFallbackScene(ctx: CanvasRenderingContext2D): void {
  const { x, y, w, h } = PHOTO
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  // 1) 蓝调夜空渐层（深靛青 → 翡翠夜幕 → 暖金地平辉光）
  const sky = ctx.createLinearGradient(0, y, 0, y + h)
  sky.addColorStop(0, '#0d193b')
  sky.addColorStop(0.48, '#1a325c')
  sky.addColorStop(0.78, '#214d5c')
  sky.addColorStop(1, '#122238')
  ctx.fillStyle = sky
  ctx.fillRect(x, y, w, h)

  // 2) 璀璨双层极光缎带（翡翠青玉 + 帝王熔金光辉）
  const auroraColors = ['rgba(72,207,168,0.28)', 'rgba(255,196,86,0.26)', 'rgba(136,232,212,0.20)']
  for (let band = 0; band < 3; band++) {
    const by = y + 95 + band * 72
    ctx.beginPath()
    ctx.moveTo(x - 30, by + 76)
    ctx.bezierCurveTo(x + w * 0.28, by - 64, x + w * 0.64, by + 98, x + w + 30, by - 28)
    ctx.lineTo(x + w + 30, by + 44)
    ctx.bezierCurveTo(x + w * 0.64, by + 162, x + w * 0.28, by + 6, x - 30, by + 140)
    ctx.closePath()
    ctx.fillStyle = auroraColors[band]!
    ctx.fill()
  }

  // 3) 繁星与四芒星芒
  const rnd = lcg(11039)
  for (let i = 0; i < 160; i++) {
    const sx = x + rnd() * w
    const sy = y + rnd() * h * 0.60
    const r = 0.8 + rnd() * 2.0
    ctx.fillStyle = rnd() > 0.72 ? 'rgba(255,234,168,0.92)' : 'rgba(220,246,240,0.72)'
    ctx.beginPath()
    ctx.arc(sx, sy, r, 0, Math.PI * 2)
    ctx.fill()
  }
  for (const [sx, sy, sr] of [[x + 170, y + 120, 12], [x + 810, y + 148, 14], [x + 510, y + 88, 11], [x + 320, y + 215, 9]] as const) {
    ctx.fillStyle = 'rgba(255,238,185,0.95)'
    starPath(ctx, sx, sy, sr, sr * 0.26, 4)
    ctx.fill()
  }

  // 4) 远景桂林青黛峰林剪影 + 灵湖水面基准
  const waterY = y + h * 0.78
  ctx.fillStyle = '#18334e'
  ctx.beginPath()
  ctx.moveTo(x, waterY)
  ctx.quadraticCurveTo(x + w * 0.14, waterY - 190, x + w * 0.28, waterY - 70)
  ctx.quadraticCurveTo(x + w * 0.45, waterY - 160, x + w * 0.62, waterY - 50)
  ctx.quadraticCurveTo(x + w * 0.82, waterY - 220, x + w, waterY - 60)
  ctx.lineTo(x + w, waterY)
  ctx.closePath()
  ctx.fill()

  // 5) 熊猫城堡彩绘主体（精准呼应实景：深蓝紫墙 + 奶油腰线 + 砖红双锥顶 + 暖金钟楼四点表盘 + 璀璨门廊拱灯！）
  const cx = x + w * 0.5
  const baseY = waterY
  const aura = ctx.createRadialGradient(cx, baseY - 220, 40, cx, baseY - 220, 380)
  aura.addColorStop(0, 'rgba(255,204,102,0.34)')
  aura.addColorStop(0.55, 'rgba(72,207,168,0.14)')
  aura.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = aura
  ctx.fillRect(x, y + 60, w, baseY - y - 60)

  // 中央钟楼 + 砖红方尖顶 + 4 点暖金表盘
  ctx.fillStyle = '#2d376c'
  ctx.fillRect(cx - 72, baseY - 370, 144, 200)
  ctx.fillStyle = '#efe2c0'
  ctx.fillRect(cx - 78, baseY - 374, 156, 12)
  ctx.fillStyle = '#b5482e'
  ctx.beginPath()
  ctx.moveTo(cx - 86, baseY - 374)
  ctx.lineTo(cx, baseY - 520)
  ctx.lineTo(cx + 86, baseY - 374)
  ctx.closePath()
  ctx.fill()
  // 塔顶极光星冠环
  ctx.strokeStyle = 'rgba(255,222,132,0.85)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.ellipse(cx, baseY - 536, 66, 16, 0, 0, Math.PI * 2)
  ctx.stroke()
  // 四点暖金钟面
  ctx.fillStyle = '#fff0c2'
  ctx.beginPath()
  ctx.arc(cx, baseY - 300, 32, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#d6a547'
  ctx.lineWidth = 4
  ctx.stroke()
  ctx.strokeStyle = '#1c2b55'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(cx, baseY - 300)
  ctx.lineTo(cx, baseY - 322)
  ctx.moveTo(cx, baseY - 300)
  ctx.lineTo(cx + 16, baseY - 291)
  ctx.stroke()

  // 主堡墙身 + 奶油腰线
  ctx.fillStyle = '#383680'
  ctx.fillRect(cx - 186, baseY - 210, 372, 210)
  ctx.fillStyle = '#efe2c0'
  ctx.fillRect(cx - 194, baseY - 212, 388, 12)
  ctx.fillRect(cx - 190, baseY - 120, 380, 9)

  // 左右砖红锥顶双塔 + 暖金灯带
  for (const side of [-1, 1]) {
    const tx = cx + side * 172
    ctx.fillStyle = '#323074'
    ctx.fillRect(tx - 46, baseY - 285, 92, 285)
    ctx.fillStyle = '#efe2c0'
    ctx.fillRect(tx - 52, baseY - 288, 104, 10)
    ctx.fillRect(tx - 50, baseY - 140, 100, 8)
    ctx.fillStyle = '#b5482e'
    ctx.beginPath()
    ctx.moveTo(tx - 58, baseY - 288)
    ctx.lineTo(tx, baseY - 432)
    ctx.lineTo(tx + 58, baseY - 288)
    ctx.closePath()
    ctx.fill()
    // 暖金拱窗与腰线灯珠
    ctx.fillStyle = '#ffe59c'
    ctx.fillRect(tx - 10, baseY - 242, 20, 38)
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath()
      ctx.arc(tx + k * 18, baseY - 136, 3.6, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // 门拱发光星殿与鎏金花环拱门
  ctx.fillStyle = '#182442'
  ctx.beginPath()
  ctx.arc(cx, baseY - 76, 56, Math.PI, 0)
  ctx.lineTo(cx + 56, baseY)
  ctx.lineTo(cx - 56, baseY)
  ctx.closePath()
  ctx.fill()
  const portalGlow = ctx.createRadialGradient(cx, baseY - 56, 6, cx, baseY - 56, 62)
  portalGlow.addColorStop(0, 'rgba(130,240,214,0.92)')
  portalGlow.addColorStop(0.55, 'rgba(255,204,100,0.48)')
  portalGlow.addColorStop(1, 'rgba(24,36,66,0)')
  ctx.fillStyle = portalGlow
  ctx.fillRect(cx - 64, baseY - 132, 128, 132)
  ctx.strokeStyle = '#f0cc78'
  ctx.lineWidth = 5
  ctx.beginPath()
  ctx.arc(cx, baseY - 76, 62, Math.PI, 0)
  ctx.stroke()

  // 门前圆宝亲王 & 竹韵公主温暖圆润剪影
  for (const side of [-1, 1]) {
    const px = cx + side * 98
    ctx.fillStyle = '#f6efe0'
    ctx.beginPath()
    ctx.arc(px, baseY - 26, 22, 0, Math.PI * 2)
    ctx.arc(px, baseY - 56, 17, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#22232c'
    ctx.beginPath()
    ctx.arc(px - 12, baseY - 70, 6.5, 0, Math.PI * 2)
    ctx.arc(px + 12, baseY - 70, 6.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#f0cc78'
    ctx.beginPath()
    ctx.arc(px, baseY - 76, 5.5, 0, Math.PI * 2)
    ctx.fill()
  }

  // 6) 灵湖璀璨金碧倒影水波
  const lake = ctx.createLinearGradient(0, waterY, 0, y + h)
  lake.addColorStop(0, '#162b46')
  lake.addColorStop(1, '#0b1526')
  ctx.fillStyle = lake
  ctx.fillRect(x, waterY, w, y + h - waterY)
  for (let i = 0; i < 24; i++) {
    const ry = waterY + 12 + i * 8
    const rw = 260 - i * 8 + Math.sin(i * 1.7) * 28
    ctx.fillStyle = i % 3 === 0 ? 'rgba(72,207,168,0.22)' : 'rgba(255,214,122,0.28)'
    ctx.fillRect(cx - rw / 2, ry, rw, 3)
  }
  ctx.restore()
}

function drawPhotoCorner(ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number, theme: FrameTheme): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(dx, dy)
  ctx.strokeStyle = theme.lineInner
  ctx.fillStyle = theme.lineInner
  ctx.lineWidth = 2.4
  ctx.lineCap = 'round'
  if (theme.corner === 'bamboo') {
    ctx.beginPath()
    ctx.moveTo(10, 46)
    ctx.lineTo(10, 10)
    ctx.lineTo(46, 10)
    ctx.stroke()
    leafPath(ctx, 16, 16, 34, 0.6)
    leafPath(ctx, 16, 16, 28, 1.25)
  } else if (theme.corner === 'star') {
    ctx.beginPath()
    ctx.moveTo(8, 44)
    ctx.lineTo(8, 8)
    ctx.lineTo(44, 8)
    ctx.stroke()
    starPath(ctx, 22, 22, 11, 4.4, 4)
    ctx.fill()
  } else if (theme.corner === 'fleur') {
    ctx.beginPath()
    ctx.moveTo(8, 48)
    ctx.quadraticCurveTo(8, 8, 48, 8)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(20, 20, 5, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(20, 6)
    ctx.lineTo(20, 12)
    ctx.moveTo(6, 20)
    ctx.lineTo(12, 20)
    ctx.stroke()
  } else {
    ctx.beginPath()
    ctx.moveTo(8, 42)
    ctx.lineTo(8, 8)
    ctx.lineTo(42, 8)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(20, 20, 6, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = theme.paper
    ctx.beginPath()
    ctx.arc(18.4, 18.4, 2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function rarityPostmark(receipt: PandaRunReceipt): { readonly big: string; readonly sub: string; readonly gold: boolean } {
  if (receipt.topRelic.rarity === 'UR') return { big: 'UR', sub: '极光九霄', gold: true }
  if (receipt.grade === 'SSS') return { big: 'SSS', sub: '殿堂共鸣', gold: true }
  if (receipt.vip) return { big: 'VIP', sub: '皇家星耀场', gold: true }
  return { big: receipt.grade, sub: '星钥留影', gold: false }
}

function drawPhoto(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement | null, receipt: PandaRunReceipt, theme: FrameTheme): void {
  if (src) drawCoverPhoto(ctx, src)
  else drawFallbackScene(ctx)

  // 极克制胶片暗角
  const vig = ctx.createRadialGradient(
    PHOTO.x + PHOTO.w / 2, PHOTO.y + PHOTO.h * 0.46, PHOTO.w * 0.36,
    PHOTO.x + PHOTO.w / 2, PHOTO.y + PHOTO.h / 2, PHOTO.h * 0.74,
  )
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(10,12,20,0.3)')
  ctx.fillStyle = vig
  ctx.fillRect(PHOTO.x, PHOTO.y, PHOTO.w, PHOTO.h)

  // 细双线画框
  ctx.strokeStyle = theme.lineOuter
  ctx.lineWidth = 3
  ctx.strokeRect(PHOTO.x, PHOTO.y, PHOTO.w, PHOTO.h)
  ctx.strokeStyle = theme.lineInner
  ctx.lineWidth = 1.5
  ctx.strokeRect(PHOTO.x + 7, PHOTO.y + 7, PHOTO.w - 14, PHOTO.h - 14)

  drawPhotoCorner(ctx, PHOTO.x + 12, PHOTO.y + 12, 1, 1, theme)
  drawPhotoCorner(ctx, PHOTO.x + PHOTO.w - 12, PHOTO.y + 12, -1, 1, theme)
  drawPhotoCorner(ctx, PHOTO.x + 12, PHOTO.y + PHOTO.h - 12, 1, -1, theme)
  drawPhotoCorner(ctx, PHOTO.x + PHOTO.w - 12, PHOTO.y + PHOTO.h - 12, -1, -1, theme)

  // 右上角 -8° 稀有度邮戳
  const mark = rarityPostmark(receipt)
  const ink = mark.gold ? '#cfa14a' : '#b02c28'
  const inkSoft = mark.gold ? 'rgba(207,161,74,0.78)' : 'rgba(176,44,40,0.78)'
  ctx.save()
  ctx.translate(PHOTO.x + PHOTO.w - 118, PHOTO.y + 122)
  ctx.rotate((-8 * Math.PI) / 180)
  ctx.fillStyle = 'rgba(16,20,32,0.34)'
  ctx.beginPath()
  ctx.arc(0, 0, 82, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = ink
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(0, 0, 78, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 1.4
  ctx.strokeStyle = inkSoft
  ctx.beginPath()
  ctx.arc(0, 0, 68, 0, Math.PI * 2)
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = mark.gold ? '#ffe6a0' : '#f08a74'
  ctx.font = `700 ${mark.big.length > 2 ? 34 : 42}px ${NUM}`
  ctx.fillText(mark.big, 0, -14)
  ctx.fillStyle = '#f7edd5'
  ctx.font = `600 19px ${SONG}`
  ctx.fillText(mark.sub, 0, 26)
  ctx.restore()

  // 左下角克制底条
  ctx.fillStyle = 'rgba(12,16,28,0.6)'
  ctx.fillRect(PHOTO.x, PHOTO.y + PHOTO.h - 62, PHOTO.w, 62)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#f7edd5'
  ctx.font = `700 23px ${SANS}`
  ctx.fillText('桂林兴安笑满天 · 熊猫城堡', PHOTO.x + 24, PHOTO.y + PHOTO.h - 24)
  ctx.textAlign = 'right'
  ctx.fillStyle = 'rgba(247,237,213,0.74)'
  ctx.font = `500 17px ${NUM}`
  ctx.fillText("25°37'N 110°39'E", PHOTO.x + PHOTO.w - 24, PHOTO.y + PHOTO.h - 24)
  ctx.textAlign = 'left'
}

// ── 撕票齿线 ───────────────────────────────────────────────────────────────

function drawPerforation(ctx: CanvasRenderingContext2D, theme: FrameTheme): void {
  ctx.strokeStyle = theme.night ? 'rgba(247,237,213,0.4)' : '#c0b4a4'
  ctx.lineWidth = 2
  ctx.setLineDash([7, 9])
  ctx.beginPath()
  ctx.moveTo(PHOTO.x + 12, PERF_Y)
  ctx.lineTo(W - PHOTO.x - 12, PERF_Y)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = theme.paperDeep
  ctx.beginPath()
  ctx.arc(0, PERF_Y, 22, 0, Math.PI * 2)
  ctx.arc(W, PERF_Y, 22, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = theme.lineInner
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(0, PERF_Y, 22, -Math.PI / 2, Math.PI / 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(W, PERF_Y, 22, Math.PI / 2, (Math.PI * 3) / 2)
  ctx.stroke()
}

// ── 程序化矢量藏品徽章（8 款 motif） ───────────────────────────────────────

export function drawRelicEmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, relic: PandaRelic): void {
  const [primary, light] = relic.palette
  ctx.save()
  ctx.translate(cx, cy)

  ctx.fillStyle = light
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.94, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = primary
  ctx.lineWidth = r * 0.05
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.94, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = r * 0.02
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2)
  ctx.stroke()

  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const u = r / 100

  switch (relic.motif) {
    case 'bamboo-bell': {
      ctx.strokeStyle = primary
      ctx.fillStyle = primary
      ctx.lineWidth = 7 * u
      for (const bx of [-26, 26]) {
        ctx.beginPath()
        ctx.moveTo(bx * u, -62 * u)
        ctx.lineTo(bx * u, 30 * u)
        ctx.stroke()
        ctx.lineWidth = 3 * u
        for (const ny of [-34, -6, 22]) {
          ctx.beginPath()
          ctx.moveTo((bx - 7) * u, ny * u)
          ctx.lineTo((bx + 7) * u, ny * u)
          ctx.stroke()
        }
        ctx.lineWidth = 7 * u
      }
      leafPath(ctx, -26 * u, -58 * u, 30 * u, -0.7)
      leafPath(ctx, 26 * u, -58 * u, 30 * u, -2.4)
      ctx.beginPath()
      ctx.moveTo(-16 * u, 34 * u)
      ctx.quadraticCurveTo(0, 26 * u, 16 * u, 34 * u)
      ctx.lineTo(20 * u, 56 * u)
      ctx.quadraticCurveTo(0, 64 * u, -20 * u, 56 * u)
      ctx.closePath()
      ctx.fill()
      ctx.beginPath()
      ctx.arc(0, 68 * u, 5 * u, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    case 'brass-key': {
      ctx.strokeStyle = primary
      ctx.lineWidth = 8 * u
      ctx.beginPath()
      ctx.arc(0, -30 * u, 26 * u, 0, Math.PI * 2)
      ctx.stroke()
      starPath(ctx, 0, -30 * u, 14 * u, 5.6 * u, 5)
      ctx.fillStyle = primary
      ctx.fill()
      ctx.lineWidth = 9 * u
      ctx.beginPath()
      ctx.moveTo(0, -4 * u)
      ctx.lineTo(0, 62 * u)
      ctx.stroke()
      ctx.lineWidth = 7 * u
      ctx.beginPath()
      ctx.moveTo(0, 40 * u)
      ctx.lineTo(20 * u, 40 * u)
      ctx.moveTo(0, 58 * u)
      ctx.lineTo(16 * u, 58 * u)
      ctx.stroke()
      break
    }
    case 'clock-gear': {
      ctx.fillStyle = primary
      ctx.beginPath()
      const teeth = 12
      for (let i = 0; i <= teeth * 2; i++) {
        const a = (i / (teeth * 2)) * Math.PI * 2
        const rr = (i % 2 === 0 ? 66 : 56) * u
        const px = Math.cos(a) * rr
        const py = Math.sin(a) * rr
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = light
      ctx.beginPath()
      ctx.arc(0, 0, 44 * u, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = primary
      ctx.lineWidth = 3 * u
      ctx.beginPath()
      ctx.arc(0, 0, 44 * u, 0, Math.PI * 2)
      ctx.stroke()
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2
        ctx.beginPath()
        ctx.moveTo(Math.cos(a) * 38 * u, Math.sin(a) * 38 * u)
        ctx.lineTo(Math.cos(a) * 42 * u, Math.sin(a) * 42 * u)
        ctx.stroke()
      }
      // 四点整：时针指 4，分针指 12
      ctx.lineWidth = 6 * u
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(Math.cos(Math.PI / 6) * 24 * u, Math.sin(Math.PI / 6) * 24 * u)
      ctx.stroke()
      ctx.lineWidth = 4 * u
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(0, -34 * u)
      ctx.stroke()
      ctx.fillStyle = primary
      ctx.beginPath()
      ctx.arc(0, 0, 5 * u, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    case 'mirror-moon': {
      ctx.strokeStyle = primary
      ctx.lineWidth = 5 * u
      for (const [mx, my, mr] of [[-24, 12, 30], [24, 12, 30], [0, -18, 34]] as const) {
        ctx.beginPath()
        ctx.arc(mx * u, my * u, mr * u, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.fillStyle = primary
      ctx.beginPath()
      ctx.arc(0, -18 * u, 20 * u, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = light
      ctx.beginPath()
      ctx.arc(8 * u, -24 * u, 17 * u, 0, Math.PI * 2)
      ctx.fill()
      starPath(ctx, -44 * u, -44 * u, 9 * u, 3.6 * u, 4)
      ctx.fillStyle = primary
      ctx.fill()
      starPath(ctx, 46 * u, -40 * u, 7 * u, 2.8 * u, 4)
      ctx.fill()
      break
    }
    case 'lijiang-mist': {
      // 折扇：扇骨 + 扇面
      ctx.strokeStyle = primary
      ctx.fillStyle = primary
      const px = 0, py = 52 * u
      ctx.beginPath()
      ctx.moveTo(px, py)
      ctx.arc(px, py, 84 * u, (-125 * Math.PI) / 180, (-55 * Math.PI) / 180)
      ctx.closePath()
      ctx.globalAlpha = 0.2
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.lineWidth = 4 * u
      ctx.stroke()
      for (let k = 0; k <= 6; k++) {
        const a = ((-125 + (70 / 6) * k) * Math.PI) / 180
        ctx.lineWidth = 2.4 * u
        ctx.beginPath()
        ctx.moveTo(px, py)
        ctx.lineTo(px + Math.cos(a) * 84 * u, py + Math.sin(a) * 84 * u)
        ctx.stroke()
      }
      // 漓江青黛山影
      ctx.lineWidth = 5 * u
      ctx.beginPath()
      ctx.moveTo(-56 * u, 26 * u)
      ctx.quadraticCurveTo(-34 * u, -18 * u, -14 * u, 22 * u)
      ctx.quadraticCurveTo(4 * u, -30 * u, 26 * u, 18 * u)
      ctx.quadraticCurveTo(42 * u, -8 * u, 56 * u, 24 * u)
      ctx.stroke()
      ctx.lineWidth = 2.4 * u
      for (const my of [36, 46]) {
        ctx.beginPath()
        ctx.moveTo(-48 * u, my * u)
        ctx.lineTo(48 * u, my * u)
        ctx.stroke()
      }
      break
    }
    case 'jade-prince': {
      ctx.fillStyle = primary
      // 玺身
      ctx.beginPath()
      ctx.moveTo(-44 * u, -6 * u)
      ctx.lineTo(44 * u, -6 * u)
      ctx.lineTo(38 * u, 52 * u)
      ctx.lineTo(-38 * u, 52 * u)
      ctx.closePath()
      ctx.fill()
      // 玺钮
      ctx.beginPath()
      ctx.arc(0, -26 * u, 22 * u, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(-16 * u, -42 * u, 8 * u, 0, Math.PI * 2)
      ctx.arc(16 * u, -42 * u, 8 * u, 0, Math.PI * 2)
      ctx.fill()
      // 印面回纹
      ctx.strokeStyle = light
      ctx.lineWidth = 4 * u
      ctx.strokeRect(-26 * u, 6 * u, 52 * u, 34 * u)
      ctx.beginPath()
      ctx.moveTo(-14 * u, 16 * u)
      ctx.lineTo(14 * u, 16 * u)
      ctx.lineTo(14 * u, 30 * u)
      ctx.lineTo(-6 * u, 30 * u)
      ctx.lineTo(-6 * u, 23 * u)
      ctx.stroke()
      // 钮上熊猫眼
      ctx.fillStyle = light
      ctx.beginPath()
      ctx.arc(-8 * u, -28 * u, 4 * u, 0, Math.PI * 2)
      ctx.arc(8 * u, -28 * u, 4 * u, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    case 'camellia-princess': {
      ctx.fillStyle = primary
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 - Math.PI / 2
        ctx.save()
        ctx.translate(Math.cos(a) * 26 * u, Math.sin(a) * 26 * u - 4 * u)
        ctx.rotate(a + Math.PI / 2)
        ctx.beginPath()
        ctx.ellipse(0, 0, 17 * u, 26 * u, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
      ctx.fillStyle = light
      ctx.beginPath()
      ctx.arc(0, -4 * u, 13 * u, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = primary
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2
        ctx.beginPath()
        ctx.arc(Math.cos(a) * 7 * u, -4 * u + Math.sin(a) * 7 * u, 2.4 * u, 0, Math.PI * 2)
        ctx.fill()
      }
      leafPath(ctx, -20 * u, 44 * u, 34 * u, 2.5)
      leafPath(ctx, 20 * u, 44 * u, 34 * u, 0.65)
      // 花冠小尖
      ctx.strokeStyle = primary
      ctx.lineWidth = 4 * u
      ctx.beginPath()
      ctx.moveTo(-24 * u, -52 * u)
      ctx.lineTo(-12 * u, -62 * u)
      ctx.lineTo(0, -52 * u)
      ctx.lineTo(12 * u, -62 * u)
      ctx.lineTo(24 * u, -52 * u)
      ctx.stroke()
      break
    }
    case 'astral-sovereign': {
      // 星穹环
      ctx.strokeStyle = primary
      ctx.lineWidth = 3 * u
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2
        starPath(ctx, Math.cos(a) * 66 * u, Math.sin(a) * 66 * u, 8 * u, 3.2 * u, 4)
        ctx.fillStyle = primary
        ctx.fill()
      }
      // 极光缎带
      ctx.lineWidth = 5 * u
      ctx.beginPath()
      ctx.moveTo(-52 * u, -34 * u)
      ctx.quadraticCurveTo(0, -62 * u, 52 * u, -34 * u)
      ctx.stroke()
      // 熊猫神面
      ctx.fillStyle = primary
      ctx.beginPath()
      ctx.arc(-24 * u, -22 * u, 12 * u, 0, Math.PI * 2)
      ctx.arc(24 * u, -22 * u, 12 * u, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(0, 4 * u, 34 * u, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = light
      ctx.beginPath()
      ctx.ellipse(-13 * u, 0, 9 * u, 12 * u, -0.35, 0, Math.PI * 2)
      ctx.ellipse(13 * u, 0, 9 * u, 12 * u, 0.35, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = primary
      ctx.beginPath()
      ctx.arc(-12 * u, 0, 3.6 * u, 0, Math.PI * 2)
      ctx.arc(12 * u, 0, 3.6 * u, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(0, 14 * u, 4.6 * u, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = primary
      ctx.lineWidth = 3 * u
      ctx.beginPath()
      ctx.moveTo(0, 18 * u)
      ctx.lineTo(0, 24 * u)
      ctx.stroke()
      break
    }
  }
  ctx.restore()
}

// ── 斑驳朱砂纪念邮戳 ───────────────────────────────────────────────────────

function drawSouvenirStamp(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, paper: string, when: Date): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-10 * Math.PI) / 180)
  const red = 'rgba(182,42,38,0.88)'
  const redSoft = 'rgba(182,42,38,0.7)'

  const teeth = 36
  ctx.beginPath()
  for (let i = 0; i <= teeth * 2; i++) {
    const a = (i / (teeth * 2)) * Math.PI * 2
    const r = i % 2 === 0 ? radius : radius - 4.5
    const px = Math.cos(a) * r
    const py = Math.sin(a) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.strokeStyle = red
  ctx.lineWidth = 2.2
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(0, 0, radius - 9, 0, Math.PI * 2)
  ctx.lineWidth = 2.2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, radius - 15, 0, Math.PI * 2)
  ctx.lineWidth = 1.3
  ctx.strokeStyle = redSoft
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = red
  ctx.font = `700 17px ${SONG}`
  ctx.fillText('兴安笑满天', 0, -22)
  ctx.font = `700 19px ${SONG}`
  ctx.fillText('熊猫城堡', 0, 2)
  const ym = `${when.getFullYear()}·${String(when.getMonth() + 1).padStart(2, '0')}`
  ctx.fillStyle = redSoft
  ctx.font = `600 14px ${NUM}`
  ctx.fillText(ym, 0, 26)

  const rnd = lcg(200512)
  ctx.fillStyle = paper
  ctx.globalAlpha = 0.42
  for (let i = 0; i < 150; i++) {
    const a = rnd() * Math.PI * 2
    const rr = Math.sqrt(rnd()) * radius
    ctx.fillRect(Math.cos(a) * rr, Math.sin(a) * rr, 2.2, 2.2)
  }
  ctx.globalAlpha = 1
  ctx.restore()
}

// ── 下半典藏票根区 ─────────────────────────────────────────────────────────

function drawStub(ctx: CanvasRenderingContext2D, meta: PandaPostcardMeta, theme: FrameTheme): void {
  const receipt = meta.receipt
  const left = 44
  const right = W - 44

  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.fillStyle = theme.ink
  ctx.font = `700 62px ${SONG}`
  ctx.fillText('熊猫城堡', left, 1096)

  ctx.textAlign = 'right'
  ctx.fillStyle = theme.serial
  ctx.font = `700 27px ${NUM}`
  ctx.fillText(`NO. ${receipt.topSerial}`, right, 1090)
  ctx.textAlign = 'left'

  ctx.strokeStyle = theme.lineInner
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(left, 1120)
  ctx.lineTo(left + 596, 1120)
  ctx.stroke()

  const relic = receipt.topRelic
  ctx.fillStyle = theme.ink
  ctx.font = `700 31px ${SONG}`
  ctx.fillText(relic.name, left, 1166)
  const nameW = ctx.measureText(relic.name).width
  ctx.fillStyle = theme.accent
  ctx.font = `700 19px ${NUM}`
  ctx.fillText(`[${relic.rarity}]`, left + nameW + 16, 1164)

  ctx.fillStyle = theme.muted
  ctx.font = `400 22px ${SONG}`
  ctx.fillText(relic.title, left, 1202)

  const pct = Math.round(receipt.accuracy * 100)
  const feat = meta.feverTriggered ? '极光盛典触发' : receipt.vip ? '皇家星耀场' : '三幕星钥留影'
  ctx.fillStyle = theme.ink
  ctx.font = `500 20px ${SANS}`
  ctx.fillText(`最高连击 ${receipt.maxCombo} · 准确度 ${pct}% · ${feat}`, left, 1242)

  if (meta.fortune) {
    ctx.fillStyle = theme.muted
    ctx.font = `400 22px ${SONG}`
    ctx.fillText(`「${meta.fortune.verse}」`, left, 1282)
  }

  drawRelicEmblem(ctx, 866, 1206, 96, relic)
  drawSouvenirStamp(ctx, 700, 1300, 62, theme.paper, meta.capturedAt ?? new Date())

  ctx.strokeStyle = theme.night ? 'rgba(247,237,213,0.3)' : '#d0c4b2'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(left, 1352)
  ctx.lineTo(right, 1352)
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.fillStyle = theme.muted
  ctx.font = `500 18px ${SANS}`
  ctx.fillText('桂林在线 3D 实景复刻 · 浏览器即玩 · 兴安笑满天欧洲区', W / 2, 1386)
  ctx.textAlign = 'left'
}

// ── 主入口 ─────────────────────────────────────────────────────────────────

export function renderPandaPostcard(
  sourceCanvas: HTMLCanvasElement | null,
  meta: PandaPostcardMeta,
  host?: PandaCanvasHost,
): PandaPostcardResult | null {
  let out: HTMLCanvasElement | null = null
  if (host) {
    out = host.createCanvas(W, H)
  } else if (typeof document !== 'undefined') {
    out = document.createElement('canvas')
    out.width = W
    out.height = H
  }
  if (!out) return null
  const ctx = out.getContext('2d')
  if (!ctx) return null

  const theme = themeOf(meta.frameId ?? meta.receipt.frameId)
  const serial = `NO. ${meta.receipt.topSerial}`
  try {
    drawPaper(ctx, theme)
    drawPhoto(ctx, sourceCanvas, meta.receipt, theme)
    drawPerforation(ctx, theme)
    drawStub(ctx, meta, theme)
  } catch {
    return null
  }

  const dataUrl = out.toDataURL('image/png')
  return {
    dataUrl,
    width: W,
    height: H,
    serial,
    download() {
      if (typeof document === 'undefined') return
      try {
        const a = document.createElement('a')
        a.href = dataUrl
        a.download = `熊猫城堡纪念画报-${meta.receipt.topSerial}.png`
        document.body.appendChild(a)
        a.click()
        a.remove()
      } catch {
        /* 下载失败静默 */
      }
    },
  }
}