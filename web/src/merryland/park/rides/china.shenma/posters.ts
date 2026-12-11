/**
 * 神马影院 2.0 海报画廊 + 瓷白留念票根（Canvas 手绘，1 DC 图集）。
 *
 * - createPosterGalleryMesh：候场廊 4 张海报 + 正门两侧灯箱大片 + 典藏亭 2×2 样片合并单 BufferGeometry，
 *   1 张 CanvasTexture 图集（桌面 1024×512 / 移动 512×256，4 格，anisotropy 8），MeshBasicMaterial toneMapped:false。
 *   Node 无 document 时 1×1 DataTexture 兜底，几何照常可测。
 * - paintShowThumb / paintSkinEmblem：典藏匣选片卡横版大片封面与灵马珐琅纹章（DOM canvas 用）。
 * - renderTicketCanvas：540×960 预览（UI 缩到 ~188px 宽 ≈ 2.8x Retina）/ 1080×1920 高清票根；
 *   宣纸底 + 珐琅双线框 + 戏票缺口 + 撕票齿线。
 * - 全部纹理噪点用票号 / 场景名做种子的确定性伪随机，可复现，不碰 全局随机数。
 */
import * as THREE from 'three'
import { SHOWS, SKINS, type ShowId, type SkinId, type TicketMemento, type ShowGrade } from './catalog.ts'
import { SHOW_THEMES, SKIN_PALETTES, hexToCss } from './art-palette.ts'
import { HALL, SITE, hallToWorld } from './layout.ts'
import { groundHeight } from '../../terrain.ts'

type Ctx = CanvasRenderingContext2D

const DISP = '"Hiragino Sans GB","PingFang SC","Heiti SC","Microsoft YaHei",sans-serif'
const NUM = 'Rockwell,"American Typewriter",Georgia,"PingFang SC",serif'
const NAVY = '#1c2b55'
const NAVY_D = '#101934'
const CREAM = '#f7edd5'
const RED = '#cf3a2b'
const RED_D = '#962619'
const BRASS = '#cfa14a'
const GOLD_HI = '#fff3cf'

/** mulberry32：字符串种子 → 确定性 0..1 序列（纹理肌理用，非模拟）。 */
function rng(seed: string): () => number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/** 喀斯特峰丛一层：圆润陡峭的塔峰沿基线排开。 */
function karst(ctx: Ctx, w: number, baseY: number, hMin: number, hMax: number, color: string, seed: string, n: number): void {
  const r = rng(seed)
  ctx.fillStyle = color
  ctx.beginPath()
  let x = -w * 0.06
  ctx.moveTo(x, baseY + 4)
  ctx.lineTo(x, baseY)
  for (let i = 0; i < n; i++) {
    const pw = (w / n) * (0.9 + r() * 0.7)
    const ph = hMin + r() * (hMax - hMin)
    const cx = x + pw / 2
    ctx.bezierCurveTo(x + pw * 0.08, baseY - ph * 0.62, cx - pw * 0.26, baseY - ph, cx, baseY - ph)
    ctx.bezierCurveTo(cx + pw * 0.3, baseY - ph, x + pw * 0.94, baseY - ph * 0.55, x + pw, baseY)
    x += pw * (0.72 + r() * 0.22)
  }
  ctx.lineTo(w + 4, baseY)
  ctx.lineTo(w + 4, baseY + 4)
  ctx.closePath()
  ctx.fill()
}

/** 流云卷曲线：螺旋云头 + 拖尾。 */
function cloudCurl(ctx: Ctx, x: number, y: number, s: number, color: string, alpha: number): void {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  ctx.lineWidth = s * 0.18
  ctx.beginPath()
  ctx.arc(x, y, s * 0.5, Math.PI * 0.2, Math.PI * 1.65)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(x + s * 0.05, y + s * 0.02, s * 0.26, Math.PI * 0.4, Math.PI * 1.9)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(x + s * 0.45, y + s * 0.28)
  ctx.quadraticCurveTo(x + s * 1.3, y + s * 0.44, x + s * 2.1, y + s * 0.16)
  ctx.stroke()
  ctx.restore()
}

/** 填色祥云团（鎏金格用）。 */
function cloudPuff(ctx: Ctx, x: number, y: number, s: number, fill: string, line: string): void {
  ctx.beginPath()
  ctx.arc(x - s, y, s * 0.55, Math.PI * 0.5, Math.PI * 1.5)
  ctx.arc(x - s * 0.35, y - s * 0.42, s * 0.5, Math.PI * 0.9, Math.PI * 1.95)
  ctx.arc(x + s * 0.4, y - s * 0.3, s * 0.45, Math.PI * 1.1, Math.PI * 2.05)
  ctx.arc(x + s, y, s * 0.5, Math.PI * 1.5, Math.PI * 0.5)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
  ctx.strokeStyle = line
  ctx.lineWidth = Math.max(1, s * 0.09)
  ctx.stroke()
}

/** 四芒星。 */
function star4(ctx: Ctx, x: number, y: number, s: number, color: string): void {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(x, y - s)
  ctx.quadraticCurveTo(x + s * 0.16, y - s * 0.16, x + s, y)
  ctx.quadraticCurveTo(x + s * 0.16, y + s * 0.16, x, y + s)
  ctx.quadraticCurveTo(x - s * 0.16, y + s * 0.16, x - s, y)
  ctx.quadraticCurveTo(x - s * 0.16, y - s * 0.16, x, y - s)
  ctx.fill()
}

/** 振翅天马剪影（朝右腾跃）：修长马首圆吻 + 四片分段丰羽双翼 + 鬃毛凤尾。路径单位约 ±60。 */
function horse(ctx: Ctx, cx: number, cy: number, s: number, body: string, wingA: string, wingB: string, mane: string, glow: string | null): void {
  // 单片飞羽：肩点向 -x 展开的丰满叶形，圆梢收尖
  const feather = (len: number, fill: CanvasGradient): void => {
    ctx.beginPath()
    ctx.moveTo(2, -1.5)
    ctx.quadraticCurveTo(-len * 0.45, -7.5, -len + 3, -3.4)
    ctx.quadraticCurveTo(-len - 2.5, 0, -len + 3, 3.4)
    ctx.quadraticCurveTo(-len * 0.45, 6.5, 2, 3)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
  }
  // 整翼：4 片羽自肩点向后上方扇开，羽轴细线
  const wing = (ox: number, oy: number, k: number, rot: number, c0: string, c1: string, alpha: number): void => {
    ctx.save()
    ctx.translate(ox, oy)
    ctx.rotate(rot)
    ctx.scale(k, k)
    ctx.globalAlpha = alpha
    const lens = [30, 39, 45, 40] as const
    for (let i = 0; i < 4; i++) {
      const len = lens[i]!
      ctx.save()
      ctx.rotate(0.24 + i * 0.28)
      const g = ctx.createLinearGradient(0, 0, -len, 0)
      g.addColorStop(0, c0)
      g.addColorStop(1, c1)
      feather(len, g)
      ctx.strokeStyle = 'rgba(16,25,52,0.2)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, 0.4)
      ctx.quadraticCurveTo(-len * 0.5, -0.8, -len + 6, 0)
      ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  }
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(s, s)
  if (glow) {
    ctx.shadowColor = glow
    ctx.shadowBlur = Math.max(6, 16 * s)
  }
  // 远翼
  wing(-7, -11, 0.86, -0.16, wingA, wingA, 0.66)
  // 凤尾三缕
  ctx.strokeStyle = mane
  ctx.lineCap = 'round'
  for (let i = 0; i < 3; i++) {
    ctx.lineWidth = 4.4 - i * 1.2
    ctx.beginPath()
    ctx.moveTo(-28, -6 + i * 3)
    ctx.bezierCurveTo(-44, -2 + i * 4, -52, 6 + i * 5, -62, 2 + i * 7)
    ctx.stroke()
  }
  // 躯干：修长额头 → 圆润短吻 → 收颚，四蹄腾跃
  ctx.fillStyle = body
  ctx.beginPath()
  ctx.moveTo(26, -30)
  ctx.quadraticCurveTo(32, -28, 35, -22)
  ctx.quadraticCurveTo(37.5, -18, 34.5, -16)
  ctx.quadraticCurveTo(30, -14, 27, -9)
  ctx.quadraticCurveTo(24, -1, 20, 5)
  ctx.quadraticCurveTo(29, 9, 37, 17)
  ctx.lineTo(33.5, 21)
  ctx.quadraticCurveTo(24, 14, 16, 12)
  ctx.quadraticCurveTo(18, 21, 24, 29)
  ctx.lineTo(20, 32)
  ctx.quadraticCurveTo(11, 24, 7, 14)
  ctx.quadraticCurveTo(-4, 17, -14, 10)
  ctx.quadraticCurveTo(-24, 18, -37, 26)
  ctx.lineTo(-40, 22)
  ctx.quadraticCurveTo(-29, 12, -24, 4)
  ctx.quadraticCurveTo(-33, 8, -45, 12)
  ctx.lineTo(-47, 8)
  ctx.quadraticCurveTo(-35, 0, -29, -6)
  ctx.quadraticCurveTo(-28, -14, -18, -16)
  ctx.quadraticCurveTo(-2, -19, 10, -17)
  ctx.quadraticCurveTo(18, -20, 22, -28)
  ctx.quadraticCurveTo(24, -32, 26, -30)
  ctx.closePath()
  ctx.fill()
  // 耳
  ctx.beginPath()
  ctx.moveTo(23, -30)
  ctx.lineTo(26, -39)
  ctx.lineTo(28.5, -29)
  ctx.closePath()
  ctx.fill()
  // 金鬃
  ctx.strokeStyle = mane
  for (let i = 0; i < 4; i++) {
    ctx.lineWidth = 3.2 - i * 0.5
    ctx.beginPath()
    ctx.moveTo(21 - i * 4, -27 + i * 3)
    ctx.quadraticCurveTo(11 - i * 5, -32 + i * 3.5, 4 - i * 6, -26 + i * 4)
    ctx.stroke()
  }
  // 近翼（分段丰羽 + 渐变羽梢）
  wing(2, -13, 1.06, 0, wingA, wingB, 1)
  // 眼 + 金蹄
  ctx.shadowBlur = 0
  ctx.fillStyle = NAVY_D
  ctx.beginPath()
  ctx.arc(29.5, -23.5, 1.3, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = mane
  for (const [hx, hy] of [[35, 19], [22, 30.5], [-38.5, 24], [-46, 10]] as const) {
    ctx.beginPath()
    ctx.arc(hx, hy, 2.2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/** 朱砂方印（印泥肌理 + 内框 + 白文篆字）。 */
function sealStamp(ctx: Ctx, cx: number, cy: number, s: number, char: string): void {
  const r = rng(`seal-${char}-${Math.round(s)}`)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(-0.045)
  ctx.fillStyle = RED
  ctx.fillRect(-s / 2, -s / 2, s, s)
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = i % 3 === 0 ? 'rgba(118,24,22,0.28)' : `rgba(247,237,213,${0.05 + r() * 0.1})`
    ctx.fillRect(-s / 2 + r() * s, -s / 2 + r() * s, 1 + r() * s * 0.08, 1 + r() * s * 0.06)
  }
  ctx.strokeStyle = 'rgba(247,237,213,0.85)'
  ctx.lineWidth = Math.max(1, s * 0.055)
  ctx.strokeRect(-s * 0.42, -s * 0.42, s * 0.84, s * 0.84)
  ctx.fillStyle = CREAM
  ctx.font = `900 ${s * 0.58}px ${DISP}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(char, 0, s * 0.04)
  ctx.restore()
}

/** 象鼻山：圆拱水月洞 + 垂鼻饮江。 */
function elephantHill(ctx: Ctx, x: number, hy: number, w: number, h: number, near: string, hole: string): void {
  const hw = w * 0.16
  const hh = h * 0.11
  ctx.fillStyle = near
  ctx.beginPath()
  ctx.moveTo(x - hw, hy + 2)
  ctx.bezierCurveTo(x - hw, hy - hh, x - hw * 0.3, hy - hh * 1.15, x, hy - hh)
  ctx.bezierCurveTo(x + hw * 0.5, hy - hh * 0.9, x + hw * 0.62, hy - hh * 0.4, x + hw * 0.66, hy - hh * 0.1)
  ctx.quadraticCurveTo(x + hw * 0.8, hy + h * 0.015, x + hw * 0.95, hy + h * 0.02)
  ctx.lineTo(x + hw * 0.78, hy + h * 0.02)
  ctx.quadraticCurveTo(x + hw * 0.6, hy + h * 0.004, x + hw * 0.5, hy - hh * 0.04)
  ctx.lineTo(x + hw * 0.5, hy + 2)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = hole
  ctx.beginPath()
  ctx.arc(x + hw * 0.28, hy + 1, hw * 0.2, Math.PI, 0)
  ctx.closePath()
  ctx.fill()
}

/** 孔明灯一盏（暖琥珀 + 柔光）。 */
function lantern(ctx: Ctx, x: number, y: number, s: number): void {
  ctx.save()
  ctx.shadowColor = '#ffca6b'
  ctx.shadowBlur = s * 1.7
  const g = ctx.createLinearGradient(0, y - s, 0, y + s)
  g.addColorStop(0, '#ffdf9e')
  g.addColorStop(1, '#e8963c')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.moveTo(x - s * 0.55, y - s * 0.7)
  ctx.quadraticCurveTo(x, y - s * 1.05, x + s * 0.55, y - s * 0.7)
  ctx.lineTo(x + s * 0.42, y + s * 0.62)
  ctx.quadraticCurveTo(x, y + s * 0.9, x - s * 0.42, y + s * 0.62)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
  ctx.strokeStyle = 'rgba(140,60,20,0.5)'
  ctx.lineWidth = Math.max(0.6, s * 0.08)
  ctx.beginPath()
  ctx.moveTo(x - s * 0.5, y - s * 0.25)
  ctx.quadraticCurveTo(x, y - s * 0.05, x + s * 0.5, y - s * 0.25)
  ctx.moveTo(x - s * 0.45, y + s * 0.2)
  ctx.quadraticCurveTo(x, y + s * 0.4, x + s * 0.45, y + s * 0.2)
  ctx.stroke()
}

/**
 * 主题场景（海报格与票根插画窗共用）：天空渐变 + 日/月 + 三层喀斯特 + 江面波光 + 流云 + 天马。
 * silver = 银翼月夜变体（海报格 2）。
 */
function paintScene(ctx: Ctx, w: number, h: number, showId: ShowId, skinId: SkinId, silver = false): void {
  const t = SHOW_THEMES[showId]
  const p = SKIN_PALETTES[skinId]
  const r = rng(`scene-${showId}`)
  const hy = h * 0.68
  const mw = Math.min(w, h)
  const sky = ctx.createLinearGradient(0, 0, 0, hy)
  sky.addColorStop(0, hexToCss(t.skyTop))
  sky.addColorStop(0.62, hexToCss(t.skyMid))
  sky.addColorStop(1, hexToCss(t.skyHorizon))
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, w, hy + 1)
  // 星子
  if (showId !== 'lijiang') {
    ctx.fillStyle = hexToCss(t.accentHot)
    for (let i = 0; i < 26; i++) {
      ctx.globalAlpha = 0.2 + r() * 0.6
      const ss = 0.6 + r() * 1.4
      ctx.fillRect(r() * w, r() * h * 0.4, ss, ss)
    }
    ctx.globalAlpha = 1
  }
  // 日 / 月 / 日蚀（温润克制的光晕，不做糊黄大圆球）
  const cx = w * (showId === 'yueye' ? 0.68 : 0.62)
  const cy = h * 0.22
  const cr = mw * (showId === 'yueye' ? 0.14 : 0.1)
  const halo = ctx.createRadialGradient(cx, cy, cr * 0.5, cx, cy, cr * 2.1)
  halo.addColorStop(0, `${hexToCss(t.accentHot)}99`)
  halo.addColorStop(0.55, `${hexToCss(t.accentHot)}2e`)
  halo.addColorStop(1, `${hexToCss(t.accentHot)}00`)
  ctx.fillStyle = halo
  ctx.fillRect(cx - cr * 2.1, cy - cr * 2.1, cr * 4.2, cr * 4.2)
  if (showId === 'chiyan') {
    ctx.fillStyle = '#fff0c2'
    ctx.beginPath()
    ctx.arc(cx, cy, cr * 1.06, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#2a0f10'
    ctx.beginPath()
    ctx.arc(cx, cy, cr * 0.92, 0, Math.PI * 2)
    ctx.fill()
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-0.35)
    ctx.scale(1, 0.32)
    ctx.strokeStyle = hexToCss(t.accent)
    ctx.lineWidth = 2
    ctx.setLineDash([2, 5])
    ctx.beginPath()
    ctx.arc(0, 0, cr * 2.2, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
    for (let i = 0; i < 5; i++) star4(ctx, w * (0.12 + r() * 0.76), h * (0.06 + r() * 0.3), mw * 0.014 + r() * mw * 0.012, hexToCss(t.accentHot))
    // 敦煌飘带
    ctx.strokeStyle = `${hexToCss(t.accent)}88`
    ctx.lineCap = 'round'
    ctx.lineWidth = h * 0.012
    ctx.beginPath()
    ctx.moveTo(-w * 0.05, h * 0.3)
    ctx.bezierCurveTo(w * 0.3, h * 0.14, w * 0.55, h * 0.44, w * 1.05, h * 0.24)
    ctx.stroke()
    ctx.lineWidth = h * 0.007
    ctx.beginPath()
    ctx.moveTo(-w * 0.05, h * 0.36)
    ctx.bezierCurveTo(w * 0.32, h * 0.22, w * 0.6, h * 0.5, w * 1.05, h * 0.32)
    ctx.stroke()
  } else {
    const disc = ctx.createRadialGradient(cx - cr * 0.3, cy - cr * 0.3, cr * 0.1, cx, cy, cr)
    if (showId === 'yueye') {
      disc.addColorStop(0, '#fbfcf8')
      disc.addColorStop(1, '#dce6f5')
    } else {
      disc.addColorStop(0, '#fff6da')
      disc.addColorStop(0.72, '#f4d488')
      disc.addColorStop(1, '#e2ae50')
    }
    ctx.fillStyle = disc
    ctx.beginPath()
    ctx.arc(cx, cy, cr, 0, Math.PI * 2)
    ctx.fill()
    if (showId === 'yueye') {
      ctx.fillStyle = 'rgba(160,180,205,0.35)'
      for (let i = 0; i < 5; i++) {
        ctx.beginPath()
        ctx.arc(cx + (r() - 0.5) * cr * 1.2, cy + (r() - 0.5) * cr * 1.2, cr * (0.08 + r() * 0.12), 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  // 远中峰丛
  karst(ctx, w, hy, h * 0.1, h * 0.2, hexToCss(t.mountainFar), `${showId}-far`, 7)
  karst(ctx, w, hy, h * 0.14, h * 0.3, hexToCss(t.mountainMid), `${showId}-mid`, 5)
  cloudCurl(ctx, w * 0.18, h * 0.34, mw * 0.07, hexToCss(t.cloudLit), 0.5)
  cloudCurl(ctx, w * 0.76, h * 0.47, mw * 0.06, hexToCss(t.cloudLit), 0.42)
  // 柔和祥云浮在峰腰
  ctx.save()
  ctx.globalAlpha = 0.16
  cloudPuff(ctx, w * 0.3, hy - h * 0.03, mw * 0.05, hexToCss(t.cloudLit), hexToCss(t.cloudShade))
  cloudPuff(ctx, w * 0.74, hy - h * 0.07, mw * 0.04, hexToCss(t.cloudLit), hexToCss(t.cloudShade))
  ctx.restore()
  // 江面
  const wg = ctx.createLinearGradient(0, hy, 0, h)
  wg.addColorStop(0, hexToCss(t.waterDeep))
  wg.addColorStop(1, hexToCss(t.skyTop))
  ctx.fillStyle = wg
  ctx.fillRect(0, hy, w, h - hy)
  ctx.strokeStyle = hexToCss(t.waterSpec)
  ctx.lineCap = 'round'
  for (let i = 0; i < 9; i++) {
    const y = hy + 4 + i * (h - hy) * 0.09
    const len = w * 0.16 * (1 - i / 11)
    ctx.globalAlpha = 0.55 * (1 - i / 10)
    ctx.lineWidth = 1.6 - i * 0.1
    ctx.beginPath()
    ctx.moveTo(cx - len / 2 + (r() - 0.5) * w * 0.04, y)
    ctx.lineTo(cx + len / 2 + (r() - 0.5) * w * 0.04, y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  // 近岸峰 + 象鼻山
  karst(ctx, w, hy + 2, h * 0.06, h * 0.13, hexToCss(t.mountainNear), `${showId}-near`, 4)
  if (showId === 'lijiang') elephantHill(ctx, w * 0.24, hy, w, h, hexToCss(t.mountainNear), hexToCss(t.skyHorizon))
  // 千灯
  if (showId === 'yueye') {
    for (let i = 0; i < 7; i++) lantern(ctx, w * (0.1 + r() * 0.8), h * (0.16 + r() * 0.34), mw * (0.02 + r() * 0.016))
  }
  // 天马
  if (silver) {
    horse(ctx, w * 0.46, h * 0.44, w * 0.0042, '#e9edf3', '#c9d9ec', '#f4f6f2', '#dce6f5', '#c9d9ec')
  } else {
    horse(ctx, w * 0.46, h * 0.44, w * 0.0042, hexToCss(p.body), hexToCss(p.wingBase), hexToCss(p.wingTip), hexToCss(p.mane), p.halo > 0 ? hexToCss(p.rim) : null)
  }
  cloudCurl(ctx, w * 0.58, h * 0.87, mw * 0.08, hexToCss(t.cloudLit), 0.3)
}

/** 格 3《九霄神马传》：鎏金祥云 + 玉麟圣马纹章。 */
function paintImperial(ctx: Ctx, w: number, h: number): void {
  const bg = ctx.createLinearGradient(0, 0, 0, h)
  bg.addColorStop(0, '#101934')
  bg.addColorStop(0.55, '#1c2b55')
  bg.addColorStop(1, '#6b4a1c')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)
  const ex = w * 0.44
  const ey = h * 0.4
  const er = w * 0.3
  // 圣光放射
  ctx.fillStyle = 'rgba(255,230,160,0.07)'
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(ex, ey)
    ctx.lineTo(ex + Math.cos(a - 0.09) * w, ey + Math.sin(a - 0.09) * w)
    ctx.lineTo(ex + Math.cos(a + 0.09) * w, ey + Math.sin(a + 0.09) * w)
    ctx.closePath()
    ctx.fill()
  }
  // 鎏金祥云
  const r = rng('imperial-clouds')
  for (let i = 0; i < 6; i++) {
    cloudPuff(ctx, w * (0.08 + r() * 0.84), h * (0.08 + r() * 0.78), w * (0.05 + r() * 0.05), '#d9a53f', '#8a5f22')
  }
  cloudCurl(ctx, w * 0.16, h * 0.68, w * 0.08, '#f2ca6b', 0.6)
  cloudCurl(ctx, w * 0.7, h * 0.16, w * 0.07, '#f2ca6b', 0.55)
  // 玉麟纹章环
  ctx.strokeStyle = '#e6b552'
  ctx.lineWidth = w * 0.02
  ctx.beginPath()
  ctx.arc(ex, ey, er, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = '#fff3cf'
  ctx.lineWidth = w * 0.007
  ctx.beginPath()
  ctx.arc(ex, ey, er * 0.9, 0, Math.PI * 2)
  ctx.stroke()
  const jade = ctx.createRadialGradient(ex - er * 0.3, ey - er * 0.3, er * 0.1, ex, ey, er * 0.86)
  jade.addColorStop(0, '#2b7568')
  jade.addColorStop(1, '#143c3c')
  ctx.fillStyle = jade
  ctx.beginPath()
  ctx.arc(ex, ey, er * 0.86, 0, Math.PI * 2)
  ctx.fill()
  // 玉麟鳞纹
  ctx.save()
  ctx.beginPath()
  ctx.arc(ex, ey, er * 0.86, 0, Math.PI * 2)
  ctx.clip()
  ctx.strokeStyle = 'rgba(190,242,220,0.3)'
  ctx.lineWidth = 1
  const step = er * 0.22
  for (let row = 0; row < 9; row++) {
    const y = ey - er + row * step
    for (let col = 0; col < 10; col++) {
      const x = ex - er + col * step + (row % 2 ? step / 2 : 0)
      ctx.beginPath()
      ctx.arc(x, y, step * 0.5, Math.PI * 0.1, Math.PI * 0.9)
      ctx.stroke()
    }
  }
  ctx.restore()
  horse(ctx, ex, ey + er * 0.1, w * 0.0036, '#ebd089', '#fff3ce', '#ffcf54', '#fff6dc', '#ffe6a0')
  // 院名匾
  const bw = w * 0.82
  roundRect(ctx, (w - bw) / 2, h * 0.865, bw, h * 0.062, 3)
  ctx.fillStyle = NAVY_D
  ctx.fill()
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 1.4
  ctx.stroke()
  ctx.fillStyle = '#f2ca6b'
  ctx.font = `700 ${w * 0.062}px ${DISP}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('笑满天 · 神马影院', w / 2, h * 0.897)
}

/** 单格海报：场景 + 竖排烫金片名 + 朱砂印 + 双线金框 + 纸纹。 */
function paintPosterCell(ctx: Ctx, i: number, w: number, h: number): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  ctx.clip()
  const show = i < 3 ? SHOWS[i]! : null
  if (show) paintScene(ctx, w, h, show.id, i === 1 ? 'flame' : 'jade', i === 2)
  else paintImperial(ctx, w, h)
  // 纸纹颗粒
  const r = rng(`grain-${i}`)
  for (let k = 0; k < 200; k++) {
    ctx.fillStyle = k % 2 ? 'rgba(16,25,52,0.05)' : 'rgba(255,248,232,0.05)'
    ctx.fillRect(r() * w, r() * h, 1 + r() * 1.6, 1 + r() * 1.6)
  }
  // 竖排片名
  const title = show ? show.title : '九霄神马传'
  const sealChar = show ? show.seal : '霄'
  const tag = show ? show.tag : '镇院'
  const subtitle = show ? show.subtitle : '鎏金祥云 · 玉麟圣马'
  const fs = w * 0.165
  ctx.font = `900 ${fs}px ${DISP}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  let ty = h * 0.1
  for (const ch of title) {
    ctx.lineWidth = fs * 0.16
    ctx.lineJoin = 'round'
    ctx.strokeStyle = 'rgba(16,25,52,0.85)'
    ctx.strokeText(ch, w * 0.84, ty)
    const tg = ctx.createLinearGradient(0, ty - fs / 2, 0, ty + fs / 2)
    tg.addColorStop(0, GOLD_HI)
    tg.addColorStop(1, '#e6b552')
    ctx.fillStyle = tg
    ctx.fillText(ch, w * 0.84, ty)
    ty += fs * 1.12
  }
  sealStamp(ctx, w * 0.84, ty + w * 0.05, w * 0.13, sealChar)
  // 左上黄铜签
  ctx.fillStyle = BRASS
  roundRect(ctx, w * 0.055, h * 0.035, w * 0.17, h * 0.045, 2)
  ctx.fill()
  ctx.fillStyle = NAVY_D
  ctx.font = `700 ${w * 0.055}px ${DISP}`
  ctx.fillText(tag, w * 0.14, h * 0.058)
  // 底部落款
  ctx.fillStyle = 'rgba(247,237,213,0.9)'
  ctx.font = `500 ${w * 0.045}px ${DISP}`
  ctx.textAlign = 'left'
  ctx.fillText(subtitle, w * 0.06, h * 0.955)
  // 烫金双线框
  ctx.strokeStyle = '#e6b552'
  ctx.lineWidth = Math.max(1.5, w * 0.016)
  ctx.strokeRect(w * 0.03, h * 0.015, w * 0.94, h * 0.97)
  ctx.strokeStyle = 'rgba(255,243,207,0.8)'
  ctx.lineWidth = Math.max(0.8, w * 0.006)
  ctx.strokeRect(w * 0.055, h * 0.028, w * 0.89, h * 0.944)
  ctx.restore()
}

// ── 典藏匣 DOM 用画芯 ─────────────────────────────────────────────────────

/** 选片卡横版大片封面（240×112）：高精山水场景 + 横排烫金片名 + 朱印 + 细金框。 */
export function paintShowThumb(canvas: HTMLCanvasElement, showId: ShowId): void {
  if (!canvas || typeof canvas.getContext !== 'function') return
  canvas.width = 240
  canvas.height = 112
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const show = SHOWS.find(s => s.id === showId) ?? SHOWS[0]!
  const w = 240
  const h = 112
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  ctx.clip()
  paintScene(ctx, w, h, show.id, show.id === 'chiyan' ? 'flame' : 'jade', show.id === 'yueye')
  // 电影暗角
  const vg = ctx.createRadialGradient(w / 2, h * 0.45, h * 0.3, w / 2, h * 0.5, w * 0.62)
  vg.addColorStop(0, 'rgba(10,14,30,0)')
  vg.addColorStop(1, 'rgba(10,14,30,0.42)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, w, h)
  // 横排烫金片名
  const fs = 24
  ctx.font = `900 ${fs}px ${DISP}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  let tx = 12
  const ty = h - 13
  for (const ch of show.title) {
    ctx.lineWidth = fs * 0.18
    ctx.lineJoin = 'round'
    ctx.strokeStyle = 'rgba(16,25,52,0.85)'
    ctx.strokeText(ch, tx, ty)
    const tg = ctx.createLinearGradient(0, ty - fs, 0, ty)
    tg.addColorStop(0, GOLD_HI)
    tg.addColorStop(1, '#e6b552')
    ctx.fillStyle = tg
    ctx.fillText(ch, tx, ty)
    tx += fs * 1.04
  }
  sealStamp(ctx, tx + 11, ty - 9, 18, show.seal)
  // 左上黄铜签
  ctx.fillStyle = BRASS
  roundRect(ctx, 8, 7, 34, 14, 2)
  ctx.fill()
  ctx.fillStyle = NAVY_D
  ctx.font = `700 9px ${DISP}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(show.tag, 25, 14.5)
  // 烫金细框
  ctx.strokeStyle = '#e6b552'
  ctx.lineWidth = 1.6
  ctx.strokeRect(2.5, 2.5, w - 5, h - 5)
  ctx.strokeStyle = 'rgba(255,243,207,0.7)'
  ctx.lineWidth = 0.7
  ctx.strokeRect(5.5, 5.5, w - 11, h - 11)
  ctx.restore()
}

/** 灵马珐琅纹章（120×120）：深暗底 + 双层鎏金外圈 + 振翅天马 + 史诗/传说鎏金圣光放射与星芒。 */
export function paintSkinEmblem(canvas: HTMLCanvasElement, skinId: SkinId): void {
  if (!canvas || typeof canvas.getContext !== 'function') return
  canvas.width = 120
  canvas.height = 120
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const p = SKIN_PALETTES[skinId]
  const cx = 60
  const cy = 60
  ctx.save()
  const bg = ctx.createRadialGradient(cx - 14, cy - 18, 8, cx, cy, 60)
  bg.addColorStop(0, '#243a6e')
  bg.addColorStop(0.65, '#16234a')
  bg.addColorStop(1, '#0c1430')
  ctx.fillStyle = bg
  ctx.beginPath()
  ctx.arc(cx, cy, 58, 0, Math.PI * 2)
  ctx.fill()
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, 54, 0, Math.PI * 2)
  ctx.clip()
  // 圣光放射（星穹 / 九霄）
  if (p.halo >= 0.6) {
    ctx.fillStyle = 'rgba(255,230,160,0.1)'
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(cx + Math.cos(a - 0.1) * 70, cy + Math.sin(a - 0.1) * 70)
      ctx.lineTo(cx + Math.cos(a + 0.1) * 70, cy + Math.sin(a + 0.1) * 70)
      ctx.closePath()
      ctx.fill()
    }
  }
  // 内珐琅盘（皮肤暗部倾向，白玉马也衬得出）
  const disc = ctx.createRadialGradient(cx - 10, cy - 14, 6, cx, cy, 46)
  disc.addColorStop(0, hexToCss(p.shadow))
  disc.addColorStop(1, '#101934')
  ctx.globalAlpha = 0.55
  ctx.fillStyle = disc
  ctx.beginPath()
  ctx.arc(cx, cy, 46, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 1
  // 底部祥云
  cloudCurl(ctx, cx - 26, cy + 30, 9, hexToCss(p.mane), 0.4)
  cloudCurl(ctx, cx + 16, cy + 34, 7, hexToCss(p.mane), 0.32)
  horse(ctx, cx + 4, cy + 6, 0.62, hexToCss(p.body), hexToCss(p.wingBase), hexToCss(p.wingTip), hexToCss(p.mane), p.halo > 0 ? hexToCss(p.rim) : null)
  if (p.halo >= 0.6) {
    star4(ctx, cx - 30, cy - 26, 4, '#fff3cf')
    star4(ctx, cx + 30, cy - 18, 3, '#ffe6a0')
    star4(ctx, cx + 22, cy + 26, 2.5, '#fff3cf')
  }
  ctx.restore()
  // 双层鎏金外圈
  ctx.strokeStyle = '#cfa14a'
  ctx.lineWidth = 3.4
  ctx.beginPath()
  ctx.arc(cx, cy, 55.5, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = '#fff3cf'
  ctx.lineWidth = 1.3
  ctx.beginPath()
  ctx.arc(cx, cy, 51.5, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}

// ── 海报画廊网格 ─────────────────────────────────────────────────────────

export interface GalleryPosterRect {
  x: number
  y: number
  z: number
  w: number
  h: number
}

export interface KioskBoard {
  x: number
  y: number
  z: number
  ry: number
}

/** 正门海报灯箱盖面（世界系中心 + 绕 Y 旋转，面向局部 +z），cell 取图集格 0..3。 */
export interface FacadeBoard {
  x: number
  y: number
  z: number
  w: number
  h: number
  ry: number
  cell: number
}

export interface PosterGalleryOpts {
  mobile: boolean
  /** 候场廊海报平面（世界系，朝 +z 迷宫方向），按序对应图集格 0..3。 */
  galleryPosters: readonly GalleryPosterRect[]
  /** 典藏亭展板中心（世界系 + 绕 Y 旋转），2×2 样片在其局部系展开；null = 不放样片。 */
  kioskBoard: KioskBoard | null
  /** 正门两侧灯箱大片盖面；缺省按 lands/china/rides.ts shenma() 灯箱抄值自动生成。 */
  facadeBoards?: readonly FacadeBoard[]
}

/**
 * 正门两侧海报灯箱抄值（lands/china/rides.ts shenma()：局部 x −7.4 / 4.2、y Y0+2.2、面 zF+0.08，
 * 侧出口 xE 解析为 7.4 ≥ 5.5 故第二块不偏移）；盖面再前探 0.05 m 压住灯箱白词条。
 */
function defaultFacadeBoards(): FacadeBoard[] {
  const gy = groundHeight(SITE.x, SITE.z)
  return [-7.4, 4.2].map((lx, i) => {
    const [x, z] = hallToWorld(lx, HALL.zF + 0.13)
    return { x, y: gy + HALL.Y0 + 2.2, z, w: 1.3, h: 1.9, ry: SITE.rot, cell: i }
  })
}

function fallbackTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([247, 237, 213, 255]), 1, 1, THREE.RGBAFormat)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

/** 候场廊 4 海报 + 正门灯箱大片 + 典藏亭 2×2 样片：单几何单材质单纹理，1 Draw Call。 */
export function createPosterGalleryMesh(opts: PosterGalleryOpts): { mesh: THREE.Mesh; tri: number; dispose(): void } {
  const W = opts.mobile ? 512 : 1024
  const H = opts.mobile ? 256 : 512
  let texture: THREE.Texture = fallbackTexture()
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    if (ctx) {
      const cw = W / 4
      for (let i = 0; i < 4; i++) {
        ctx.save()
        ctx.translate(i * cw, 0)
        paintPosterCell(ctx, i, cw, H)
        ctx.restore()
      }
      const tex = new THREE.CanvasTexture(canvas)
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = 8
      texture.dispose()
      texture = tex
    }
  }
  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  const quad = (
    cx: number, cy: number, cz: number,
    rx: number, ry: number, rz: number,
    nx: number, ny: number, nz: number,
    w: number, h: number, cell: number,
  ): void => {
    const base = pos.length / 3
    const hw = w / 2
    const hh = h / 2
    const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] as const
    const u0 = cell / 4
    const u1 = (cell + 1) / 4
    const uvs = [[u0, 0], [u1, 0], [u1, 1], [u0, 1]] as const
    for (let k = 0; k < 4; k++) {
      const [a, b] = corners[k]!
      pos.push(cx + rx * a, cy + ry * a + b, cz + rz * a)
      nor.push(nx, ny, nz)
      uv.push(uvs[k]![0], uvs[k]![1])
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  opts.galleryPosters.slice(0, 4).forEach((p, i) => {
    // 双面精绘挂画：朝 +z（临街/后廊外）与朝 -z（迷宫排队内侧）皆清晰可见，绝不露空白背板
    quad(p.x, p.y, p.z + 0.035, 1, 0, 0, 0, 0, 1, p.w, p.h, i)
    quad(p.x, p.y, p.z - 0.035, -1, 0, 0, 0, 0, -1, p.w, p.h, i)
  })
  const kb = opts.kioskBoard
  if (kb) {
    const c = Math.cos(kb.ry)
    const s = Math.sin(kb.ry)
    for (let i = 0; i < 4; i++) {
      const lx = -0.28 + (i % 2) * 0.56
      const ly = 0.18 - Math.floor(i / 2) * 0.36
      const lz = 0.03
      quad(kb.x + lx * c + lz * s, kb.y + ly, kb.z - lx * s + lz * c, c, 0, -s, s, 0, c, 0.5, 0.32, i)
    }
  }
  // 正门灯箱盖面：right=(cos ry,0,−sin ry)，normal=(sin ry,0,cos ry)，面向局部 +z
  for (const fb of opts.facadeBoards ?? defaultFacadeBoards()) {
    const c = Math.cos(fb.ry)
    const s = Math.sin(fb.ry)
    quad(fb.x, fb.y, fb.z, c, 0, -s, s, 0, c, fb.w, fb.h, fb.cell)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setIndex(idx)
  geo.computeBoundingSphere()
  const mat = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-shenma-posters'
  return {
    mesh,
    tri: idx.length / 3,
    dispose() {
      geo.dispose()
      mat.dispose()
      texture.dispose()
    },
  }
}

// ── 留念票根 ─────────────────────────────────────────────────────────────

/** 评级朱砂圆印（浮雕 + 印泥肌理）。 */
function gradeSeal(ctx: Ctx, cx: number, cy: number, r: number, grade: ShowGrade): void {
  const rnd = rng(`grade-${grade}`)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(0.06)
  ctx.shadowColor = 'rgba(150,38,25,0.4)'
  ctx.shadowBlur = r * 0.15
  ctx.shadowOffsetY = r * 0.07
  ctx.fillStyle = RED
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.shadowOffsetY = 0
  for (let i = 0; i < 30; i++) {
    const a = rnd() * Math.PI * 2
    const d = rnd() * r * 0.92
    ctx.fillStyle = i % 3 === 0 ? 'rgba(118,24,22,0.25)' : `rgba(247,237,213,${0.04 + rnd() * 0.1})`
    ctx.beginPath()
    ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 0.6 + rnd() * r * 0.07, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.strokeStyle = 'rgba(150,38,25,0.6)'
  ctx.lineWidth = r * 0.06
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.97, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = 'rgba(247,237,213,0.9)'
  ctx.lineWidth = r * 0.05
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.76, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = CREAM
  ctx.font = `900 ${grade === 'SSR' ? r * 0.52 : r * 0.78}px ${NUM}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(grade, 0, r * 0.05)
  if (grade === 'SSR') {
    for (let i = -1; i <= 1; i++) star4(ctx, i * r * 0.34, r * 0.48, r * 0.09, CREAM)
  }
  ctx.restore()
}

/** 底部笑满天·神马影院纪念章（双圈红印 + 环排院名 + 斜盖）。 */
function memoStamp(ctx: Ctx, cx: number, cy: number, r: number): void {
  const rnd = rng('memo-stamp')
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(-0.1)
  ctx.globalAlpha = 0.92
  ctx.strokeStyle = RED
  ctx.lineWidth = r * 0.065
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = r * 0.032
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = RED
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  // 环排院名（沿上弧逐字立排）
  const name = '笑满天·神马影院'
  ctx.font = `900 ${r * 0.32}px ${DISP}`
  const step = 0.36
  for (let i = 0; i < name.length; i++) {
    const a = (i - (name.length - 1) / 2) * step
    ctx.save()
    ctx.rotate(a)
    ctx.translate(0, -r * 0.62)
    ctx.fillText(name[i]!, 0, 0)
    ctx.restore()
  }
  ctx.font = `700 ${r * 0.26}px ${DISP}`
  ctx.fillText('观 影 纪 念', 0, r * 0.3)
  star4(ctx, -r * 0.58, r * 0.3, r * 0.08, RED)
  star4(ctx, r * 0.58, r * 0.3, r * 0.08, RED)
  for (let i = 0; i < 18; i++) {
    const a = rnd() * Math.PI * 2
    const d = rnd() * r
    ctx.fillStyle = 'rgba(246,235,212,0.5)'
    ctx.fillRect(Math.cos(a) * d, Math.sin(a) * d, 1.8, 1.5)
  }
  ctx.restore()
}

/** 票根主体（540×960 设计空间，调用方先缩放）。 */
function paintTicket(ctx: Ctx, t: TicketMemento): void {
  const show = SHOWS.find(s => s.id === t.showId) ?? SHOWS[0]!
  const skin = SKINS.find(s => s.id === t.skinId) ?? SKINS[0]!
  const pal = SKIN_PALETTES[skin.id]
  const r = rng(`ticket-${t.code}`)
  // 瓷白宣纸底
  roundRect(ctx, 0, 0, 540, 960, 18)
  ctx.fillStyle = '#f6ebd4'
  ctx.fill()
  ctx.save()
  roundRect(ctx, 0, 0, 540, 960, 18)
  ctx.clip()
  // 纸纤维 + 斑点和边缘做旧
  ctx.strokeStyle = 'rgba(138,111,60,0.06)'
  ctx.lineWidth = 1
  for (let i = 0; i < 60; i++) {
    const x = r() * 540
    const y = r() * 960
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + 12 + r() * 20, y + (r() - 0.5) * 6, x + 32 + r() * 26, y + (r() - 0.5) * 9)
    ctx.stroke()
  }
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = `rgba(92,74,34,${0.03 + r() * 0.05})`
    ctx.fillRect(r() * 540, r() * 960, 1.2 + r() * 2, 1.2 + r() * 2)
  }
  const age = ctx.createRadialGradient(270, 480, 300, 270, 480, 650)
  age.addColorStop(0, 'rgba(140,110,60,0)')
  age.addColorStop(1, 'rgba(140,110,60,0.12)')
  ctx.fillStyle = age
  ctx.fillRect(0, 0, 540, 960)
  ctx.restore()
  // 珐琅双线框
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 3
  roundRect(ctx, 16, 16, 508, 928, 12)
  ctx.stroke()
  ctx.lineWidth = 1.5
  roundRect(ctx, 24, 24, 492, 912, 8)
  ctx.stroke()
  // 篆印头
  sealStamp(ctx, 63, 66, 50, '马')
  ctx.fillStyle = NAVY
  ctx.font = `900 22px ${DISP}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('笑满天 · 神马影院', 102, 63)
  ctx.fillStyle = '#47527a'
  ctx.font = `500 12px ${NUM}`
  ctx.fillText('观 影 留 念 · ADMIT ONE', 102, 84)
  ctx.textAlign = 'right'
  ctx.fillStyle = RED_D
  ctx.font = `700 15px ${NUM}`
  ctx.fillText(t.code, 508, 57)
  ctx.fillStyle = '#47527a'
  ctx.font = `500 13px ${NUM}`
  ctx.fillText(t.dateStr || '—', 508, 78)
  ctx.strokeStyle = 'rgba(28,43,85,0.3)'
  ctx.lineWidth = 1.5
  ctx.setLineDash([4.5, 4.5])
  ctx.beginPath()
  ctx.moveTo(33, 105)
  ctx.lineTo(507, 105)
  ctx.stroke()
  ctx.setLineDash([])
  // 收藏级大片插画窗（约 44% 高）：深邃天穹 + 群峰 + 克制光晕 + 精雕天马 + 宽银幕暗角
  const wx = 33
  const wy = 123
  const ww = 474
  const wh = 420
  ctx.save()
  roundRect(ctx, wx, wy, ww, wh, 8)
  ctx.clip()
  ctx.translate(wx, wy)
  paintScene(ctx, ww, wh, t.showId, t.skinId)
  const vg = ctx.createRadialGradient(ww / 2, wh * 0.42, wh * 0.3, ww / 2, wh * 0.5, ww * 0.62)
  vg.addColorStop(0, 'rgba(8,12,28,0)')
  vg.addColorStop(1, 'rgba(8,12,28,0.4)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 0, ww, wh)
  const lb = ctx.createLinearGradient(0, 0, 0, wh)
  lb.addColorStop(0, 'rgba(8,12,28,0.32)')
  lb.addColorStop(0.12, 'rgba(8,12,28,0)')
  lb.addColorStop(0.88, 'rgba(8,12,28,0)')
  lb.addColorStop(1, 'rgba(8,12,28,0.36)')
  ctx.fillStyle = lb
  ctx.fillRect(0, 0, ww, wh)
  ctx.restore()
  if (t.charter) {
    const pw = 156
    const px = wx + ww / 2 - pw / 2
    const py = wy + 15
    const g = ctx.createLinearGradient(0, py, 0, py + 39)
    g.addColorStop(0, '#fff3cf')
    g.addColorStop(0.5, '#e6b552')
    g.addColorStop(1, '#cfa14a')
    roundRect(ctx, px, py, pw, 39, 6)
    ctx.fillStyle = g
    ctx.fill()
    ctx.strokeStyle = NAVY_D
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = NAVY_D
    ctx.font = `900 19px ${DISP}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('至 尊 包 场', px + pw / 2, py + 21)
    ctx.textBaseline = 'alphabetic'
  }
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 3
  roundRect(ctx, wx, wy, ww, wh, 8)
  ctx.stroke()
  ctx.strokeStyle = 'rgba(255,248,232,0.8)'
  ctx.lineWidth = 1.2
  roundRect(ctx, wx + 4.5, wy + 4.5, ww - 9, wh - 9, 5)
  ctx.stroke()
  // 评级印
  gradeSeal(ctx, 474, 156, 40, t.grade)
  // 片名 + 题词
  ctx.textAlign = 'left'
  ctx.fillStyle = NAVY
  ctx.font = `900 36px ${DISP}`
  ctx.fillText(show.title, 36, 606)
  const tw = ctx.measureText(show.title).width
  sealStamp(ctx, 36 + tw + 27, 594, 30, show.seal)
  ctx.textAlign = 'right'
  ctx.fillStyle = RED_D
  ctx.font = `700 18px ${NUM}`
  ctx.fillText(`奖券 +${t.reward}`, 508, 603)
  ctx.textAlign = 'left'
  ctx.fillStyle = '#47527a'
  ctx.font = `500 16px ${DISP}`
  ctx.fillText(t.motto, 36, 636)
  // 战绩 4 格（放大字号 + 深靛青对比）
  const stats: readonly (readonly [string, string])[] = [
    ['全场合拍', `${t.housePct}%`],
    ['喝彩命中', `${t.hits}/${t.totalBeats}`],
    ['御风穿云', `${t.rings}/${t.totalRings}`],
    ['最高连击', `×${t.maxCombo}`],
  ]
  for (let i = 0; i < 4; i++) {
    const x = 36 + i * 119.5
    roundRect(ctx, x, 657, 112, 78, 8)
    ctx.fillStyle = 'rgba(28,43,85,0.07)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(28,43,85,0.25)'
    ctx.lineWidth = 1.5
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.fillStyle = '#2c3a66'
    ctx.font = `700 14px ${DISP}`
    ctx.fillText(stats[i]![0], x + 56, 683)
    ctx.fillStyle = i === 0 && t.housePct >= 90 ? RED_D : NAVY_D
    ctx.font = `700 26px ${NUM}`
    ctx.fillText(stats[i]![1], x + 56, 719)
  }
  // 撕票虚线
  ctx.strokeStyle = 'rgba(28,43,85,0.34)'
  ctx.lineWidth = 1.5
  ctx.setLineDash([6, 4.5])
  ctx.beginPath()
  ctx.moveTo(33, 759)
  ctx.lineTo(507, 759)
  ctx.stroke()
  ctx.setLineDash([])
  // 驾驭灵马（圆点深蓝描边，白玉马也不隐形）
  ctx.fillStyle = hexToCss(pal.body)
  ctx.beginPath()
  ctx.arc(46.5, 786, 10.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 2.5
  ctx.stroke()
  ctx.textAlign = 'left'
  ctx.fillStyle = NAVY
  ctx.font = `700 18px ${DISP}`
  ctx.fillText(`本场驾驭 · ${skin.name}`, 69, 792)
  ctx.textAlign = 'right'
  ctx.fillStyle = '#8a5f22'
  ctx.font = `600 13.5px ${DISP}`
  ctx.fillText(skin.rarityLabel, 508, 792)
  // 纪念章
  memoStamp(ctx, 270, 858, 50)
  ctx.textAlign = 'center'
  ctx.fillStyle = '#47527a'
  ctx.font = `500 10.5px ${NUM}`
  ctx.fillText('GUILIN · MERRYLAND · SHENMA CINEMA', 270, 945)
  // 细齿撕票线
  ctx.strokeStyle = 'rgba(28,43,85,0.4)'
  ctx.lineWidth = 1.5
  ctx.setLineDash([3, 4.5])
  ctx.beginPath()
  ctx.moveTo(21, 921)
  ctx.lineTo(519, 921)
  ctx.stroke()
  ctx.setLineDash([])
  // 两侧戏票半圆缺口 + 底部齿孔（冲切透明）
  ctx.globalCompositeOperation = 'destination-out'
  for (const nx of [0, 540]) {
    ctx.beginPath()
    ctx.arc(nx, 570, 13.5, 0, Math.PI * 2)
    ctx.fill()
  }
  for (let x = 12; x < 540; x += 18) {
    ctx.beginPath()
    ctx.arc(x, 960, 6, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalCompositeOperation = 'source-over'
}

/** 渲染竖版国风留念票根：预览 540×960（UI 缩 ~188px 宽 ≈ 2.8x Retina），highRes 1080×1920。Node 无 canvas 能力时安全返回。 */
export function renderTicketCanvas(canvas: HTMLCanvasElement, ticket: TicketMemento, opts?: { highRes?: boolean }): void {
  if (!canvas || typeof canvas.getContext !== 'function') return
  const W = opts?.highRes ? 1080 : 540
  const H = opts?.highRes ? 1920 : 960
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.save()
  ctx.scale(W / 540, H / 960)
  paintTicket(ctx, ticket)
  ctx.restore()
}

/** 离屏 2K 票根 → <a download> 一键保存；无 document / 失败返回 false。 */
export function downloadTicketPng(ticket: TicketMemento): boolean {
  if (typeof document === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    renderTicketCanvas(canvas, ticket, { highRes: true })
    const a = document.createElement('a')
    a.href = canvas.toDataURL('image/png')
    a.download = `笑满天-神马影院-${ticket.code}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    return true
  } catch {
    return false
  }
}