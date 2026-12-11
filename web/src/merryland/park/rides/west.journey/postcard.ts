/**
 * 梦幻旅程 9:16 复古铁道典藏明信片生成器（浏览器端纯 2D Canvas，0 WebGL DC、0 帧率损耗）。
 *
 * - 双版式：标准复古铁道票根（瓷白棉纸 + 深靛油墨 + 鎏金双框 + 朱砂火漆）；
 *   皇家黑金烫金典藏版（深曜靛底 + 回纹四角 + 暖金斜纹水印 + 胶片齿孔饰条 + 双圈火漆）。
 * - 上半部优先贴实时画面（sourceCanvas 同步 drawImage / snapshotDataUrl 缓存），
 *   无实拍时精绘「五幕星渊浑天仪 + 黄金宝箱爆发」复古石版画底图，绝不空白。
 * - 中部撕票齿线 + 半圆缺口 + 宋体主标 + MJ-2026 专属票号 + 评级火漆印 + 几何藏品徽章；
 *   下半部战绩四格 + 戳心金句；shareCopy 可直接粘贴社交平台。
 */
import {HUNT_TARGETS, type HuntGrade} from './hunt.ts'
import {RIDE_TIERS, type RideTierId, type Relic, type RelicIconKey} from './economy.ts'

export interface PostcardMeta {
  grade: HuntGrade
  score: number
  maxCombo: number
  coins: number
  stampHits: number
  stampTotal: number
  targetsHit: number
  tier: RideTierId
  dragonAwakened: boolean
  encounterName: string
  relic: Relic | null
  isNewRelic: boolean
  foil: boolean
  ridesCount: number
  relicsUnlocked: number
  snapshotDataUrl?: string | null
  /** 直接同步 drawImage 的实时画布（优先于 snapshotDataUrl）。 */
  sourceCanvas?: HTMLCanvasElement | null
}

export interface PostcardResult {
  dataUrl: string
  serial: string
  shareCopy: string
  download(): void
}

const SERIAL_KEY = 'mld.journey.serial.v1'
let memSerial = 118420

function nextSerial(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = Number(localStorage.getItem(SERIAL_KEY))
      const next =
        Number.isFinite(saved) && saved >= 118000 ? saved + 1 : 118421 + Math.floor(Math.random() * 480) // rng:id
      localStorage.setItem(SERIAL_KEY, String(next))
      return `MJ-2026-${String(next).padStart(6, '0')}`
    }
  } catch {
    // 隐私模式回落内存自增
  }
  memSerial++
  return `MJ-2026-${String(memSerial).padStart(6, '0')}`
}

/** 截取当前最大 WebGL 画布到一张 640×720 居中裁切离屏画布（同步传入 sourceCanvas 零延迟绘制）。 */
export function captureHighlightCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  try {
    let best: HTMLCanvasElement | null = null
    let bestArea = 0
    document.querySelectorAll('canvas').forEach(c => {
      if (c.width <= 100 || c.height <= 100) return
      const area = c.width * c.height
      if (area > bestArea) {
        bestArea = area
        best = c
      }
    })
    if (!best) return null
    const src: HTMLCanvasElement = best
    const out = document.createElement('canvas')
    out.width = 640
    out.height = 720
    const g = out.getContext('2d')
    if (!g) return null
    const sw = src.width
    const sh = src.height
    const targetAr = 640 / 720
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
    g.drawImage(src, sx, sy, cw, ch, 0, 0, 640, 720)
    // 黑帧像素探针（非 ?verify 下 preserveDrawingBuffer=false 可能截到已清空的黑缓冲 → 优雅回落复古石版画底图）
    const probe = document.createElement('canvas')
    probe.width = 16
    probe.height = 16
    const pg = probe.getContext('2d')
    if (pg) {
      pg.drawImage(out, 0, 0, 16, 16)
      const data = pg.getImageData(0, 0, 16, 16).data
      let sum = 0
      for (let i = 0; i < data.length; i += 4) sum += (data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0)
      if (sum / (16 * 16 * 3) < 4.5) return null
    }
    return out
  } catch {
    return null
  }
}

/** 通过 gl.readPixels 直接从当前已绑定 WebGL 帧缓冲同步抓拍居中 640×720 高光帧（兼容 preserveDrawingBuffer=false 与 MSAA）。 */
export function captureWebGLPixels(renderer: { getContext(): WebGLRenderingContext | WebGL2RenderingContext; domElement: HTMLCanvasElement }): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  try {
    const gl = renderer.getContext()
    const sw = gl.drawingBufferWidth
    const sh = gl.drawingBufferHeight
    if (sw <= 100 || sh <= 100) return null
    const targetAr = 640 / 720
    const srcAr = sw / sh
    let cw = sw
    let ch = sh
    let sx = 0
    let sy = 0
    if (srcAr > targetAr) {
      cw = Math.round(sh * targetAr)
      sx = Math.round((sw - cw) / 2)
    } else {
      ch = Math.round(sw / targetAr)
      sy = Math.round((sh - ch) / 2)
    }
    const raw = new Uint8Array(cw * ch * 4)
    gl.readPixels(sx, sy, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, raw)
    // 采样均值探针防纯黑帧
    let sum = 0
    let samples = 0
    const step = Math.max(4, Math.floor((cw * ch) / 256)) * 4
    for (let i = 0; i < raw.length; i += step) {
      sum += raw[i]! + raw[i + 1]! + raw[i + 2]!
      samples += 3
    }
    if (samples === 0 || sum / samples < 4.5) return null
    // 上下翻转 WebGL 像素写入离屏 Canvas 再等比缩放到 640×720
    const tmp = document.createElement('canvas')
    tmp.width = cw
    tmp.height = ch
    const tg = tmp.getContext('2d')
    if (!tg) return null
    const imgData = tg.createImageData(cw, ch)
    const dst = imgData.data
    const rowBytes = cw * 4
    for (let y = 0; y < ch; y++) {
      const srcOff = (ch - 1 - y) * rowBytes
      const dstOff = y * rowBytes
      dst.set(raw.subarray(srcOff, srcOff + rowBytes), dstOff)
      // 强制 alpha = 255，避免 WebGL 透明背景通道混出半透伪影
      for (let x = 3; x < rowBytes; x += 4) dst[dstOff + x] = 255
    }
    tg.putImageData(imgData, 0, 0)
    const out = document.createElement('canvas')
    out.width = 640
    out.height = 720
    const og = out.getContext('2d')
    if (!og) return null
    og.drawImage(tmp, 0, 0, cw, ch, 0, 0, 640, 720)
    return out
  } catch {
    return null
  }
}

/** 截取当前最大 WebGL 画布为 640×720 居中裁切 JPEG；污染 / 无缓冲 / Node 环境返回 null。 */
export function captureHighlightFrame(): string | null {
  const c = captureHighlightCanvas()
  if (!c) return null
  try {
    return c.toDataURL('image/jpeg', 0.86)
  } catch {
    return null
  }
}

/** snapshotDataUrl 异步解码缓存：首次调用绘底图，加载完成后同一 dataUrl 再渲染即可同步贴图。 */
const snapCache = new Map<string, HTMLImageElement>()

function cachedSnapshot(dataUrl: string): HTMLImageElement | null {
  const hit = snapCache.get(dataUrl)
  if (hit) return hit.complete && hit.naturalWidth > 0 ? hit : null
  try {
    const img = new Image()
    img.src = dataUrl
    snapCache.set(dataUrl, img)
    if (snapCache.size > 6) {
      const first = snapCache.keys().next().value
      if (first !== undefined) snapCache.delete(first)
    }
  } catch {
    // 解码失败走底图
  }
  return null
}

const SERIF = '"Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", sans-serif'
const NUM = '"Rockwell", "American Typewriter", Georgia, serif'
const CAPS = '"Avenir Next", "Gill Sans", sans-serif'

const PAPER = '#f6efe0'
const INK = '#19243d'
const GOLD = '#cfa14a'
const GOLD_DEEP = '#8a6a2c'
const CRIMSON = '#bf3a2b'
const CRIMSON_SOFT = 'rgba(191, 58, 43, 0.72)'
const FOIL_BG = '#11192c'
const FOIL_INK = '#f7edd5'
const FOIL_MUTED = 'rgba(247, 237, 213, 0.62)'
const ACT_COLORS = ['#00d2d3', '#ff6b35', '#8f9cff', '#ffe2a8', '#ffb84d']

function seededRnd(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 复古石版画底图：五幕星渊浑天仪 + 黄金宝箱爆发（全确定性，无实拍也绝不空白）。 */
function drawLithograph(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  const sky = ctx.createLinearGradient(0, y, 0, y + h)
  sky.addColorStop(0, '#0a1128')
  sky.addColorStop(0.55, '#16234c')
  sky.addColorStop(1, '#2b3a6b')
  ctx.fillStyle = sky
  ctx.fillRect(x, y, w, h)

  // 石版刻线肌理
  ctx.strokeStyle = 'rgba(247, 237, 213, 0.04)'
  ctx.lineWidth = 1
  for (let yy = y + 5; yy < y + h; yy += 7) {
    ctx.beginPath()
    ctx.moveTo(x, yy)
    ctx.lineTo(x + w, yy)
    ctx.stroke()
  }

  const rnd = seededRnd(20261207)
  // 星野
  for (let i = 0; i < 150; i++) {
    const sx = x + rnd() * w
    const sy = y + rnd() * h * 0.9
    const r = 0.6 + rnd() * 1.7
    ctx.fillStyle = `rgba(247, 237, 213, ${0.25 + rnd() * 0.6})`
    ctx.beginPath()
    ctx.arc(sx, sy, r, 0, Math.PI * 2)
    ctx.fill()
  }
  // 十字星芒
  ctx.strokeStyle = 'rgba(255, 230, 160, 0.8)'
  ctx.lineWidth = 1.4
  for (let i = 0; i < 12; i++) {
    const sx = x + rnd() * w
    const sy = y + rnd() * h * 0.7
    const r = 4 + rnd() * 7
    ctx.beginPath()
    ctx.moveTo(sx - r, sy)
    ctx.lineTo(sx + r, sy)
    ctx.moveTo(sx, sy - r)
    ctx.lineTo(sx, sy + r)
    ctx.stroke()
  }

  const cx = x + w / 2
  const cy = y + h * 0.4
  const R = w * 0.26

  // 星渊涡旋
  ctx.lineWidth = 1.6
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = `rgba(143, 156, 255, ${0.16 - i * 0.03})`
    ctx.beginPath()
    ctx.ellipse(cx, cy, R * (1.35 + i * 0.22), R * (0.5 + i * 0.1), -0.32, 0, Math.PI * 2)
    ctx.stroke()
  }

  // 浑天仪环
  const rings: [number, number, number][] = [
    [R, R * 0.3, 0.5],
    [R, R * 0.3, -0.5],
    [R * 0.98, R * 0.62, 1.05],
    [R * 0.98, R * 0.62, -1.05],
  ]
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 2.6
  for (const [rx, ry, rot] of rings) {
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(cx, cy, R, 0, Math.PI * 2)
  ctx.stroke()
  // 天轴与底座
  ctx.strokeStyle = 'rgba(207, 161, 74, 0.8)'
  ctx.lineWidth = 2.2
  ctx.beginPath()
  ctx.moveTo(cx - R * 0.42, cy - R * 1.22)
  ctx.lineTo(cx + R * 0.42, cy + R * 1.22)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(cx - R * 0.5, cy + R * 1.34)
  ctx.quadraticCurveTo(cx, cy + R * 1.52, cx + R * 0.5, cy + R * 1.34)
  ctx.stroke()

  // 五幕星珠
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i / 5) * Math.PI * 2
    const ox = cx + Math.cos(a) * R
    const oy = cy + Math.sin(a) * R
    const glow = ctx.createRadialGradient(ox, oy, 0, ox, oy, 26)
    glow.addColorStop(0, ACT_COLORS[i])
    glow.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = glow
    ctx.beginPath()
    ctx.arc(ox, oy, 26, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = ACT_COLORS[i]
    ctx.beginPath()
    ctx.arc(ox, oy, 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(247, 237, 213, 0.85)'
    ctx.lineWidth = 1.4
    ctx.stroke()
  }
  // 中心星核
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, 60)
  core.addColorStop(0, 'rgba(255, 230, 160, 0.95)')
  core.addColorStop(1, 'rgba(255, 230, 160, 0)')
  ctx.fillStyle = core
  ctx.beginPath()
  ctx.arc(cx, cy, 60, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffe6a0'
  ctx.beginPath()
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5
    const r = k % 2 === 0 ? 20 : 8.4
    const px = cx + Math.cos(a) * r
    const py = cy + Math.sin(a) * r
    if (k === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fill()

  // 黄金宝箱爆发
  const bx = cx
  const by = y + h * 0.84
  const burst = ctx.createRadialGradient(bx, by - 30, 0, bx, by - 30, w * 0.34)
  burst.addColorStop(0, 'rgba(255, 215, 100, 0.5)')
  burst.addColorStop(1, 'rgba(255, 215, 100, 0)')
  ctx.fillStyle = burst
  ctx.beginPath()
  ctx.arc(bx, by - 30, w * 0.34, 0, Math.PI * 2)
  ctx.fill()
  // 放射金线
  for (let i = 0; i < 18; i++) {
    const a = -Math.PI * (0.12 + (i / 17) * 0.76)
    const len = 90 + rnd() * 150
    ctx.strokeStyle = `rgba(255, 215, 100, ${0.25 + rnd() * 0.4})`
    ctx.lineWidth = 1.6 + rnd() * 1.6
    ctx.beginPath()
    ctx.moveTo(bx + Math.cos(a) * 40, by - 34 + Math.sin(a) * 40)
    ctx.lineTo(bx + Math.cos(a) * len, by - 34 + Math.sin(a) * len)
    ctx.stroke()
  }
  // 掀开的箱盖
  ctx.fillStyle = '#a8781f'
  ctx.beginPath()
  ctx.moveTo(bx - 84, by - 40)
  ctx.lineTo(bx - 66, by - 96)
  ctx.lineTo(bx + 92, by - 88)
  ctx.lineTo(bx + 84, by - 40)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 2.4
  ctx.stroke()
  // 箱体
  ctx.fillStyle = '#8a5a1e'
  ctx.fillRect(bx - 84, by - 40, 168, 74)
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 2.4
  ctx.strokeRect(bx - 84, by - 40, 168, 74)
  ctx.fillStyle = GOLD
  ctx.fillRect(bx - 84, by - 12, 168, 10)
  ctx.fillRect(bx - 12, by - 40, 24, 74)
  ctx.fillStyle = '#ffe6a0'
  ctx.beginPath()
  ctx.arc(bx, by - 6, 7, 0, Math.PI * 2)
  ctx.fill()
  // 喷涌金币
  for (let i = 0; i < 16; i++) {
    const px = bx + (rnd() - 0.5) * 260
    const py = by - 60 - rnd() * 210
    const r = 6 + rnd() * 9
    ctx.fillStyle = '#ffd764'
    ctx.beginPath()
    ctx.ellipse(px, py, r, r * (0.55 + rnd() * 0.45), rnd() * Math.PI, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = GOLD_DEEP
    ctx.lineWidth = 1.6
    ctx.stroke()
  }

  // 克制暗角
  const vig = ctx.createRadialGradient(cx, y + h * 0.46, w * 0.3, cx, y + h * 0.5, h * 0.74)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(6, 9, 20, 0.42)')
  ctx.fillStyle = vig
  ctx.fillRect(x, y, w, h)
  ctx.restore()
}

/** 藏品徽章：24 网格纯几何线条（与 brand/icons.ts 同笔法，无 emoji）。 */
const RELIC_GLYPH: Readonly<Record<RelicIconKey, string>> = {
  crystal: 'M9 20 7 11l2.5-6L12 11l-2 9zM14 20l2.5-4-1-5 2.5 3.5-1.5 5.5M5 20h14',
  lamp: 'M8 10a4 4 0 0 1 8 0v3H8zM12 6V4M9 4h6M8 13h8M10 16l-1.5 3M14 16l1.5 3M12 16v3',
  stalag: 'M4 20h16M7 20l2-9 2 9M12 20l2.5-13 2.5 13',
  scale: 'M4 10a4 4 0 0 1 8 0a4 4 0 0 1 8 0M4 15a4 4 0 0 1 8 0a4 4 0 0 1 8 0M8 5a4 4 0 0 1 8 0',
  star: 'M12 4l2.2 4.9 5.3.6-4 3.6 1.1 5.2-4.6-2.7-4.6 2.7 1.1-5.2-4-3.6 5.3-.6z',
  gate: 'M6 20V10a6 6 0 0 1 12 0v10M4 20h16M12 9l.9 2 2.1.3-1.5 1.4.4 2.1-1.9-1-1.9 1 .4-2.1L9 11.3l2.1-.3z',
  ember: 'M12 4c3 3.5 5 6 5 9a5 5 0 0 1-10 0c0-3 2-5.5 5-9zM12 12c1.2 1.3 2 2.3 2 3.5a2 2 0 0 1-4 0c0-1.2.8-2.2 2-3.5',
  gear: 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9 18 18M18 6l-2.1 2.1M8.1 15.9 6 18',
  chalice: 'M7 4h10c0 5-2 8-5 8s-5-3-5-8zM12 12v6M8 20h8M9.5 18h5',
  coin: 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10M10 10h4v4h-4z',
  crown: 'M5 17 4 8l4.5 3L12 5l3.5 6L20 8l-1 9zM5 20h14',
  dragon:
    'M7 12.5C4.8 11 3.6 8.2 4.2 4.5C6.6 5.8 8.2 7.4 9 9.5M17 12.5C19.2 11 20.4 8.2 19.8 4.5C17.4 5.8 15.8 7.4 15 9.5M12 5.5l3.6 5.5-3.6 5.5-3.6-5.5zM12 8.5l1.7 2.5-1.7 2.5-1.7-2.5zM7 19.5c1.5-1.4 3.2-2.1 5-2.1s3.5.7 5 2.1M9 21c.9-.8 1.9-1.2 3-1.2s2.1.4 3 1.2',
}

function strokeGlyph(
  ctx: CanvasRenderingContext2D,
  key: RelicIconKey,
  cx: number,
  cy: number,
  size: number,
  color: string,
  weight = 1.8,
): void {
  if (typeof Path2D === 'undefined') return
  const k = size / 24
  ctx.save()
  ctx.translate(cx - size / 2, cy - size / 2)
  ctx.scale(k, k)
  ctx.lineWidth = weight
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.stroke(new Path2D(RELIC_GLYPH[key]))
  ctx.restore()
}

/** 锯齿朱砂火漆评级印：r82 锯齿外圈 + r74 外实环 + r68 内细环，r<64 全部留白给三行文字。 */
function drawGradeSeal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  grade: HuntGrade,
  foil: boolean,
  dateStr: string,
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-9 * Math.PI) / 180)
  const red = foil ? 'rgba(220, 74, 58, 0.95)' : 'rgba(191, 58, 43, 0.9)'
  const textMain = foil ? '#ffe6a0' : CRIMSON
  const textSoft = foil ? 'rgba(255, 230, 160, 0.75)' : CRIMSON_SOFT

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
  ctx.lineWidth = 2.4
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(0, 0, radius - 8, 0, Math.PI * 2)
  ctx.lineWidth = 2.2
  ctx.strokeStyle = foil ? GOLD : red
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, radius - 14, 0, Math.PI * 2)
  ctx.lineWidth = 1.3
  ctx.strokeStyle = textSoft
  ctx.stroke()

  // 斑驳印泥肌理只落在双环之间的环带，绝不进文字留白区
  const rnd = seededRnd(8842)
  ctx.fillStyle = foil ? 'rgba(17, 25, 44, 0.4)' : 'rgba(246, 239, 224, 0.42)'
  for (let i = 0; i < 150; i++) {
    const ang = rnd() * Math.PI * 2
    const rr = radius - 13 + rnd() * 11
    ctx.fillRect(Math.cos(ang) * rr, Math.sin(ang) * rr, 2.2, 2.2)
  }

  // 两条短横分隔金线
  ctx.strokeStyle = foil ? GOLD : GOLD_DEEP
  ctx.lineWidth = 1.2
  for (const ly of [-24, 24]) {
    ctx.beginPath()
    ctx.moveTo(-42, ly)
    ctx.lineTo(42, ly)
    ctx.stroke()
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = textSoft
  ctx.font = `600 12px ${SANS}`
  ctx.fillText('星髓探照', 0, -39)
  ctx.fillStyle = textMain
  ctx.font = `700 ${grade.length >= 3 ? 38 : 46}px ${NUM}`
  ctx.fillText(grade, 0, 1)
  ctx.fillStyle = textSoft
  ctx.font = `600 12px ${SANS}`
  ctx.fillText(dateStr, 0, 39)
  ctx.restore()
}

/** 鎏金回纹角饰（单位折线按角落镜像缩放）。 */
function drawMeander(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, fx: number, fy: number): void {
  const pts: [number, number][] = [
    [0, 1],
    [0, 0],
    [1, 0],
    [1, 0.62],
    [0.38, 0.62],
    [0.38, 0.3],
    [0.72, 0.3],
  ]
  ctx.save()
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 2.2
  ctx.lineJoin = 'miter'
  ctx.beginPath()
  pts.forEach(([px, py], i) => {
    const X = x + fx * px * s
    const Y = y + fy * py * s
    if (i === 0) ctx.moveTo(X, Y)
    else ctx.lineTo(X, Y)
  })
  ctx.stroke()
  ctx.restore()
}

function pickQuote(meta: PostcardMeta): string {
  if (meta.dragonAwakened) return '矿车冲进地下星门那一刻，整座圣殿下起了黄金雨。'
  if (meta.grade === 'SSS' || meta.grade === 'SSR') return '探照灯扫过星河，秘宝一件件自己跳进车厢。'
  if (meta.isNewRelic && meta.relic) return `「${meta.relic.name}」入册，十二传世图鉴再近一步。`
  if (meta.coins >= 15) return '这一趟兜回来的黄金，够在笑满天横着走。'
  return '坐上矿车才发现，桂林的地下藏着一整条星河。'
}

function buildShareCopy(meta: PostcardMeta, quote: string): string {
  const tierName = RIDE_TIERS[meta.tier].name
  const relicPart = meta.relic
    ? `，${meta.isNewRelic ? '新淘到' : '又见'}传世藏品「${meta.relic.name}」`
    : ''
  const dragonPart = meta.dragonAwakened ? '，还唤醒了第六幕龙脉' : ''
  return (
    `在3D桂林·兴安笑满天坐上「${tierName}」，梦幻旅程一趟拿下 ${meta.grade} 评级、×${meta.maxCombo} 连击${relicPart}${dragonPart}！\n` +
    `${quote}\n#桂林笑满天 #梦幻旅程 #网上桂林3D`
  )
}

export function renderJourneyPostcard(meta: PostcardMeta): PostcardResult {
  const quote = pickQuote(meta)
  const shareCopy = buildShareCopy(meta, quote)
  const serial = nextSerial()
  if (typeof document === 'undefined') {
    return {dataUrl: '', serial, shareCopy, download: () => {}}
  }

  const W = 900
  const H = 1600
  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const ctx = out.getContext('2d')
  if (!ctx) return {dataUrl: '', serial, shareCopy, download: () => {}}

  const foil = meta.foil
  const paper = foil ? FOIL_BG : PAPER
  const ink = foil ? FOIL_INK : INK
  const muted = foil ? FOIL_MUTED : '#6a6056'
  const serialColor = foil ? '#ffe6a0' : CRIMSON
  const margin = 36
  const photoW = W - margin * 2
  const photoH = 960
  const now = new Date()
  const dateStr = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`

  // 纸面底
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, W, H)

  // 黑金版：暖金流光斜纹水印
  if (foil) {
    const sheen = ctx.createLinearGradient(0, 0, W, H)
    sheen.addColorStop(0, 'rgba(207, 161, 74, 0.03)')
    sheen.addColorStop(0.5, 'rgba(255, 230, 160, 0.09)')
    sheen.addColorStop(1, 'rgba(207, 161, 74, 0.03)')
    ctx.strokeStyle = sheen
    ctx.lineWidth = 9
    for (let x0 = -H; x0 < W; x0 += 34) {
      ctx.beginPath()
      ctx.moveTo(x0, 0)
      ctx.lineTo(x0 + H, H)
      ctx.stroke()
    }
    // 顶部胶片齿孔饰条
    ctx.fillStyle = '#0b1120'
    ctx.fillRect(margin, 7, photoW, 24)
    ctx.fillStyle = 'rgba(207, 161, 74, 0.85)'
    for (let hx = margin + 14; hx < W - margin - 14; hx += 42) {
      ctx.fillRect(hx, 13, 20, 12)
    }
  }

  // 上半部画面：实拍优先，缓存次之，石版画兜底
  let drew = false
  const drawSource = (src: CanvasImageSource, sw: number, sh: number) => {
    const targetAr = photoW / photoH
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
    ctx.drawImage(src, sx, sy, cw, ch, margin, margin, photoW, photoH)
    drew = true
  }
  try {
    if (meta.sourceCanvas && meta.sourceCanvas.width > 0) {
      drawSource(meta.sourceCanvas, meta.sourceCanvas.width, meta.sourceCanvas.height)
    } else if (meta.snapshotDataUrl) {
      const img = cachedSnapshot(meta.snapshotDataUrl)
      if (img) drawSource(img, img.naturalWidth, img.naturalHeight)
    }
  } catch {
    drew = false
  }
  if (!drew) drawLithograph(ctx, margin, margin, photoW, photoH)

  // 照片暗角 + 细金框
  const vig = ctx.createRadialGradient(
    margin + photoW / 2, margin + photoH * 0.46, photoW * 0.34,
    margin + photoW / 2, margin + photoH * 0.5, photoH * 0.72,
  )
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(8, 11, 24, 0.3)')
  ctx.fillStyle = vig
  ctx.fillRect(margin, margin, photoW, photoH)
  // 柔和底部暗角
  const bottomVig = ctx.createLinearGradient(0, margin + photoH - 240, 0, margin + photoH)
  bottomVig.addColorStop(0, 'rgba(8, 11, 24, 0)')
  bottomVig.addColorStop(1, 'rgba(8, 11, 24, 0.34)')
  ctx.fillStyle = bottomVig
  ctx.fillRect(margin, margin + photoH - 240, photoW, 240)
  // 双层细金内嵌装裱线
  ctx.strokeStyle = foil ? GOLD : '#d4c9b8'
  ctx.lineWidth = 2
  ctx.strokeRect(margin, margin, photoW, photoH)
  ctx.strokeStyle = foil ? 'rgba(207, 161, 74, 0.8)' : 'rgba(138, 106, 44, 0.45)'
  ctx.lineWidth = 1.4
  ctx.strokeRect(margin + 5, margin + 5, photoW - 10, photoH - 10)
  ctx.strokeStyle = foil ? 'rgba(255, 230, 160, 0.35)' : 'rgba(138, 106, 44, 0.25)'
  ctx.lineWidth = 1
  ctx.strokeRect(margin + 9, margin + 9, photoW - 18, photoH - 18)

  // 照片底部渐变标题条
  const scrim = ctx.createLinearGradient(0, margin + photoH - 150, 0, margin + photoH)
  scrim.addColorStop(0, 'rgba(10, 13, 26, 0)')
  scrim.addColorStop(1, 'rgba(10, 13, 26, 0.78)')
  ctx.fillStyle = scrim
  ctx.fillRect(margin, margin + photoH - 150, photoW, 150)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#fff6e4'
  ctx.font = `700 30px ${SERIF}`
  ctx.fillText('兴安笑满天 · 梦幻旅程', margin + 24, margin + photoH - 58)
  ctx.fillStyle = GOLD
  ctx.font = `700 16px ${CAPS}`
  ctx.fillText('MAGICAL JOURNEY · TREASURE LINE', margin + 24, margin + photoH - 26)
  if (meta.dragonAwakened) {
    ctx.textAlign = 'right'
    ctx.fillStyle = '#ffe6a0'
    ctx.font = `700 18px ${SANS}`
    ctx.fillText('第六幕 · 龙脉觉醒', W - margin - 24, margin + photoH - 26)
    ctx.textAlign = 'left'
  }

  // 撕票虚线 + 两侧半圆缺口
  const divY = margin + photoH + 34
  ctx.strokeStyle = foil ? 'rgba(207, 161, 74, 0.55)' : '#c0b4a4'
  ctx.lineWidth = 2
  ctx.setLineDash([7, 9])
  ctx.beginPath()
  ctx.moveTo(margin + 12, divY)
  ctx.lineTo(W - margin - 12, divY)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = foil ? '#05070d' : '#14161c'
  ctx.beginPath()
  ctx.arc(0, divY, 22, 0, Math.PI * 2)
  ctx.arc(W, divY, 22, 0, Math.PI * 2)
  ctx.fill()

  // 中部：小标 + 票号 + 宋体主标
  ctx.fillStyle = GOLD
  ctx.font = `700 13px ${CAPS}`
  ctx.fillText('MERRYLAND RAILWAY · COLLECTOR TICKET', margin, divY + 36)
  ctx.textAlign = 'right'
  ctx.fillStyle = serialColor
  ctx.font = `700 22px ${NUM}`
  ctx.fillText(serial, W - margin, divY + 38)
  ctx.textAlign = 'left'

  ctx.fillStyle = ink
  ctx.font = `700 58px ${SERIF}`
  ctx.fillText('梦幻旅程', margin, divY + 102)
  ctx.fillStyle = muted
  ctx.font = `400 20px ${SERIF}`
  ctx.fillText(`兴安笑满天 · 星髓探照纪念票 · ${RIDE_TIERS[meta.tier].name}`, margin, divY + 140)
  ctx.fillStyle = foil ? 'rgba(247, 237, 213, 0.86)' : muted
  ctx.font = `400 17px ${SANS}`
  ctx.fillText(
    `过站印 ${meta.stampHits}/${meta.stampTotal} · 秘宝 ${meta.targetsHit}/${HUNT_TARGETS.length} · 奇遇 · ${meta.encounterName}`,
    margin,
    divY + 174,
  )

  // 藏品徽章（几何线条 + 双环奖章；镇馆龙髓加柔和深金径向衬底）
  const medX = margin + 66
  const medY = divY + 252
  if (meta.relic?.iconKey === 'dragon') {
    const halo = ctx.createRadialGradient(medX, medY, 0, medX, medY, 54)
    halo.addColorStop(0, foil ? 'rgba(207, 161, 74, 0.34)' : 'rgba(138, 106, 44, 0.2)')
    halo.addColorStop(1, 'rgba(207, 161, 74, 0)')
    ctx.fillStyle = halo
    ctx.beginPath()
    ctx.arc(medX, medY, 54, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(medX, medY, 54, 0, Math.PI * 2)
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 2.4
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(medX, medY, 47, 0, Math.PI * 2)
  ctx.strokeStyle = foil ? 'rgba(207, 161, 74, 0.5)' : 'rgba(138, 106, 44, 0.5)'
  ctx.lineWidth = 1.3
  ctx.stroke()
  strokeGlyph(ctx, meta.relic ? meta.relic.iconKey : 'star', medX, medY, 58, foil ? '#ffe6a0' : INK, 1.7)
  ctx.fillStyle = muted
  ctx.font = `700 14px ${SANS}`
  ctx.fillText('本趟藏品', medX + 78, medY - 24)
  ctx.fillStyle = ink
  ctx.font = `700 30px ${SERIF}`
  ctx.fillText(meta.relic ? meta.relic.name : '星屑纪念章', medX + 78, medY + 10)
  ctx.font = `600 16px ${SANS}`
  if (meta.relic) {
    ctx.fillStyle = foil ? '#ffe6a0' : GOLD_DEEP
    const loreLine = `${meta.relic.rarity} · ${meta.relic.lore}`
    ctx.fillText(loreLine, medX + 78, medY + 40)
    const loreW = ctx.measureText(loreLine).width
    if (meta.isNewRelic) {
      const label = 'NEW · 新入藏'
      ctx.font = `700 14px ${SANS}`
      const tw = ctx.measureText(label).width
      const tagX = Math.min(medX + 78 + loreW + 20, W - margin - tw - 24)
      ctx.fillStyle = CRIMSON
      ctx.fillRect(tagX, medY + 26, tw + 16, 22)
      ctx.fillStyle = '#fff6e4'
      ctx.fillText(label, tagX + 8, medY + 42)
    }
  } else {
    ctx.fillStyle = muted
    ctx.fillText('本趟未获藏品 · 下次探照再会', medX + 78, medY + 40)
  }

  // 评级火漆印
  drawGradeSeal(ctx, W - margin - 96, divY + 200, 82, meta.grade, foil, dateStr)

  // 下半部：战绩四格
  const statTop = divY + 330
  ctx.strokeStyle = foil ? 'rgba(207, 161, 74, 0.6)' : '#d0c4b2'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(margin, statTop)
  ctx.lineTo(W - margin, statTop)
  ctx.stroke()

  const cells: [string, string][] = [
    ['探照评级', meta.grade],
    ['最高连击', `×${meta.maxCombo}`],
    ['本趟爆金', `+${meta.coins} 币`],
    ['图鉴进度', `${meta.relicsUnlocked}/12`],
  ]
  const cellW = photoW / 4
  for (let i = 0; i < cells.length; i++) {
    const cxx = margin + cellW * i + cellW / 2
    ctx.textAlign = 'center'
    ctx.fillStyle = muted
    ctx.font = `700 15px ${SANS}`
    ctx.fillText(cells[i][0], cxx, statTop + 34)
    ctx.fillStyle = i === 2 ? (foil ? '#ffe6a0' : GOLD_DEEP) : ink
    ctx.font = `700 36px ${NUM}`
    ctx.fillText(cells[i][1], cxx, statTop + 82)
    if (i > 0) {
      ctx.strokeStyle = foil ? 'rgba(207, 161, 74, 0.3)' : '#ddd2c0'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(margin + cellW * i, statTop + 18)
      ctx.lineTo(margin + cellW * i, statTop + 92)
      ctx.stroke()
    }
  }
  ctx.textAlign = 'left'

  // 戳心金句
  ctx.fillStyle = ink
  ctx.font = `400 24px ${SERIF}`
  ctx.fillText(`“${quote}”`, margin, statTop + 142)

  // 页脚（起点/终点 x=88 与 W-88，与四角 44px 回纹保持 ≥14px 净空）
  ctx.fillStyle = muted
  ctx.font = `400 15px ${SANS}`
  ctx.fillText(`第 ${meta.ridesCount} 趟旅程 · ${dateStr} · 网上桂林 3D 实时留影`, 88, H - 44)
  ctx.textAlign = 'right'
  ctx.fillStyle = GOLD
  ctx.font = `700 13px ${CAPS}`
  ctx.fillText('GUILIN ONLINE 3D', W - 88, H - 44)
  ctx.textAlign = 'left'

  // 鎏金细双框
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 2
  ctx.strokeRect(14, 14, W - 28, H - 28)
  ctx.lineWidth = 1
  ctx.strokeStyle = foil ? 'rgba(207, 161, 74, 0.6)' : 'rgba(207, 161, 74, 0.7)'
  ctx.strokeRect(22, 22, W - 44, H - 44)
  if (foil) {
    drawMeander(ctx, 30, 30, 44, 1, 1)
    drawMeander(ctx, W - 30, 30, 44, -1, 1)
    drawMeander(ctx, 30, H - 30, 44, 1, -1)
    drawMeander(ctx, W - 30, H - 30, 44, -1, -1)
  }

  let dataUrl = ''
  try {
    dataUrl = out.toDataURL('image/png')
  } catch {
    dataUrl = ''
  }
  return {
    dataUrl,
    serial,
    shareCopy,
    download() {
      if (typeof document === 'undefined' || !dataUrl) return
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = `梦幻旅程纪念票-${foil ? '黑金典藏' : '复古票根'}-${serial}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
    },
  }
}