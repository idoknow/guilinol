/**
 * 福满云天 · 御赐鎏金签卡：1080×1440 竖版晒图海报（Canvas 程序手绘）。
 *
 * 三种纸本：凡 / 珍 = 温润宣纸米白，绝 = 故宫暖金描金绢本（四角云纹 + 撒金星尘 + 朱金双线签芯框），
 * 传说 = 故宫御赐玄墨赤金绢（鎏金云纹边框 + 盘云金龙 + 漫天金尘）。
 * 上半画境 = 宋代青绿桂林峰峦 + 灵湖倒影 + 三层黑瓦飞檐方阁 + 暖金孔明天灯；
 * 核心 = 回字金框内朱砂篆印（飞白肌理）+ 竖排四句签诗 + 稀有度朱印角章；底部落款克制如博物馆文创明信片。
 * 同一 serial 渲染结果完全一致（种子随机，不用 全局随机数）。Node（无 document）下调用直接返回，不抛错。
 */
import { mulberry32 } from './rules.ts'

export interface PosterInput {
  sealName: string
  rarity: 0 | 1 | 2 | 3
  rarityLabel: string
  sealChar: string
  motif: string
  poem: readonly [string, string, string, string]
  serial: number
  score: number
  combo: number
  totalLanterns: number
  night: boolean
  streakDays: number
  albumCount: number
  albumTotal: number
}

export const POSTER_W = 1080
export const POSTER_H = 1440

const DISP = '"Hiragino Sans GB","PingFang SC","Heiti SC","Microsoft YaHei",sans-serif'
const SONG = '"Songti SC","STSong","STZhongsong","SimSun","Noto Serif CJK SC",serif'

const SCENE = { x: 64, y: 152, w: 952, h: 492 }
const CORE = { x: 64, y: 678, w: 952, h: 502 }
const WATER_Y = 544

interface Palette {
  paperTop: string
  paperBottom: string
  fiber: string
  ink: string
  inkSoft: string
  gold: string
  goldSoft: string
  red: string
  redDeep: string
  cream: string
  skyTop: string
  skyBottom: string
  peakFar: string
  peakMid: string
  peakNear: string
  water: string
  waterLine: string
  tile: string
  glow: string
  legend: boolean
  epic: boolean
}

function palette(rarity: 0 | 1 | 2 | 3, night: boolean): Palette {
  if (rarity === 3) {
    return {
      paperTop: '#1a2130',
      paperBottom: '#10151f',
      fiber: 'rgba(216,178,90,0.05)',
      ink: '#f0e2c2',
      inkSoft: 'rgba(240,226,194,0.6)',
      gold: '#d8b25a',
      goldSoft: '#f2dda6',
      red: '#cf3a2b',
      redDeep: '#8e2317',
      cream: '#f7edd5',
      skyTop: '#0d1526',
      skyBottom: '#26334c',
      peakFar: '#2b4448',
      peakMid: '#20363a',
      peakNear: '#16262a',
      water: '#101a27',
      waterLine: 'rgba(216,178,90,0.34)',
      tile: '#0b1017',
      glow: '#ffd98a',
      legend: true,
      epic: false,
    }
  }
  const epic = rarity === 2
  return {
    paperTop: epic ? '#f6ebd2' : '#f6ecd7',
    paperBottom: epic ? '#ead7ac' : '#ecdcb9',
    fiber: epic ? 'rgba(122,94,44,0.05)' : 'rgba(90,72,44,0.055)',
    ink: epic ? '#162030' : '#26303f',
    inkSoft: epic ? 'rgba(22,32,48,0.6)' : 'rgba(38,48,63,0.6)',
    gold: epic ? '#a9812c' : '#b98c33',
    goldSoft: epic ? '#c9a24a' : '#d9b463',
    red: '#cf3a2b',
    redDeep: '#962619',
    cream: '#f7edd5',
    skyTop: night ? '#1b2740' : epic ? '#e7efe6' : '#dfe9e2',
    skyBottom: night ? '#414e68' : epic ? '#f2ecd8' : '#f5ecd4',
    peakFar: night ? '#3d5261' : epic ? '#a9c4ae' : '#9db9a4',
    peakMid: night ? '#2c3f4c' : epic ? '#6f9c7c' : '#6d9478',
    peakNear: night ? '#1d2c36' : epic ? '#37634c' : '#3f6b52',
    water: night ? '#22303f' : epic ? '#c6d8c9' : '#cfdcd2',
    waterLine: night ? 'rgba(255,230,160,0.3)' : 'rgba(255,255,255,0.55)',
    tile: '#22282f',
    glow: '#ffcf7a',
    legend: false,
    epic,
  }
}

type Rng = () => number

function withAlpha(hexColor: string, a: number): string {
  const n = Number.parseInt(hexColor.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

interface TextStyle {
  font: string
  color: string
  align?: CanvasTextAlign
  baseline?: CanvasTextBaseline
  track?: number
}

function put(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, st: TextStyle): void {
  ctx.font = st.font
  ctx.fillStyle = st.color
  ctx.textBaseline = st.baseline ?? 'alphabetic'
  const track = st.track ?? 0
  const align = st.align ?? 'left'
  if (track <= 0) {
    ctx.textAlign = align
    ctx.fillText(s, x, y)
    return
  }
  const chars = [...s]
  let total = track * Math.max(0, chars.length - 1)
  for (const c of chars) total += ctx.measureText(c).width
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x
  ctx.textAlign = 'left'
  for (const c of chars) {
    ctx.fillText(c, cx, y)
    cx += ctx.measureText(c).width + track
  }
}

function vput(
  ctx: CanvasRenderingContext2D,
  s: string,
  cx: number,
  top: number,
  step: number,
  st: TextStyle,
): void {
  ctx.font = st.font
  ctx.fillStyle = st.color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  let y = top
  for (const c of [...s]) {
    ctx.fillText(c, cx, y)
    y += step
  }
}

function frameRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.beginPath()
  ctx.rect(x, y, w, h)
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + k, y)
  ctx.lineTo(x + w - k, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + k)
  ctx.lineTo(x + w, y + h - k)
  ctx.quadraticCurveTo(x + w, y + h, x + w - k, y + h)
  ctx.lineTo(x + k, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - k)
  ctx.lineTo(x, y + k)
  ctx.quadraticCurveTo(x, y, x + k, y)
  ctx.closePath()
}

// ---------------------------------------------------------------------------
// 纸本 / 绢本
// ---------------------------------------------------------------------------

function paper(ctx: CanvasRenderingContext2D, p: Palette, rng: Rng): void {
  const g = ctx.createLinearGradient(0, 0, POSTER_W * 0.3, POSTER_H)
  g.addColorStop(0, p.paperTop)
  g.addColorStop(0.55, p.paperTop)
  g.addColorStop(1, p.paperBottom)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, POSTER_W, POSTER_H)

  // 纸纤维：短笔触 + 几道长筋，低透明度，不抢画面。
  ctx.strokeStyle = p.fiber
  ctx.lineCap = 'round'
  for (let i = 0; i < 1500; i++) {
    const x = rng() * POSTER_W
    const y = rng() * POSTER_H
    const a = rng() * Math.PI
    const len = 2 + rng() * 13
    ctx.lineWidth = 0.6 + rng() * 1.1
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len)
    ctx.stroke()
  }

  // 四边旧色晕。
  const v = ctx.createRadialGradient(POSTER_W / 2, POSTER_H / 2, POSTER_H * 0.32, POSTER_W / 2, POSTER_H / 2, POSTER_H * 0.78)
  v.addColorStop(0, 'rgba(0,0,0,0)')
  v.addColorStop(1, p.legend ? 'rgba(0,0,0,0.42)' : 'rgba(96,74,40,0.13)')
  ctx.fillStyle = v
  ctx.fillRect(0, 0, POSTER_W, POSTER_H)

  ctx.strokeStyle = p.legend || p.epic ? p.gold : p.inkSoft
  ctx.lineWidth = p.legend ? 2.4 : p.epic ? 1.8 : 1.4
  frameRect(ctx, 28, 28, POSTER_W - 56, POSTER_H - 56)
  ctx.stroke()
  ctx.lineWidth = 1
  ctx.strokeStyle = p.legend
    ? 'rgba(216,178,90,0.5)'
    : p.epic
      ? 'rgba(169,129,44,0.45)'
      : 'rgba(38,48,63,0.22)'
  frameRect(ctx, 40, 40, POSTER_W - 80, POSTER_H - 80)
  ctx.stroke()
}

/** 如意云头（鎏金边框用）。 */
function cloudScroll(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(s, s)
  ctx.strokeStyle = color
  ctx.lineWidth = 1.6 / s
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.arc(-7, 0, 5.4, Math.PI * 0.15, Math.PI * 1.75)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, -3.4, 4.4, Math.PI * 0.9, Math.PI * 2.4)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(7, 0, 5.4, Math.PI * 1.25, Math.PI * 0.85)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(-11.5, 2.6)
  ctx.quadraticCurveTo(0, 8.4, 11.5, 2.6)
  ctx.stroke()
  ctx.restore()
}

function gildedBorder(ctx: CanvasRenderingContext2D, p: Palette): void {
  const c = 'rgba(216,178,90,0.72)'
  for (let x = 96; x < POSTER_W - 60; x += 92) {
    cloudScroll(ctx, x, 52, 1.5, c)
    cloudScroll(ctx, x, POSTER_H - 52, 1.5, c)
  }
  for (let y = 130; y < POSTER_H - 90; y += 92) {
    ctx.save()
    ctx.translate(52, y)
    ctx.rotate(Math.PI / 2)
    cloudScroll(ctx, 0, 0, 1.5, c)
    ctx.restore()
    ctx.save()
    ctx.translate(POSTER_W - 52, y)
    ctx.rotate(-Math.PI / 2)
    cloudScroll(ctx, 0, 0, 1.5, c)
    ctx.restore()
  }
  ctx.strokeStyle = p.goldSoft
  ctx.lineWidth = 1
  frameRect(ctx, 62, 62, POSTER_W - 124, POSTER_H - 124)
  ctx.stroke()
}

/** 绝品款：暖金绢本四角如意云纹描金 + 70 粒轻盈撒金星尘。 */
function epicBorder(ctx: CanvasRenderingContext2D, p: Palette, rng: Rng): void {
  const c = 'rgba(169,129,44,0.8)'
  const corners: readonly [number, number, number][] = [
    [52, 52, 0],
    [POSTER_W - 52, 52, Math.PI / 2],
    [POSTER_W - 52, POSTER_H - 52, Math.PI],
    [52, POSTER_H - 52, -Math.PI / 2],
  ]
  for (const [x, y, rot] of corners) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(rot)
    ctx.strokeStyle = c
    ctx.lineWidth = 1.8
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(-12, 16)
    ctx.lineTo(-12, -12)
    ctx.lineTo(16, -12)
    ctx.stroke()
    cloudScroll(ctx, 4, 4, 1.6, c)
    ctx.restore()
  }
  for (let i = 0; i < 70; i++) {
    const x = 48 + rng() * (POSTER_W - 96)
    const y = 56 + rng() * (POSTER_H - 112)
    ctx.globalAlpha = 0.08 + rng() * 0.26
    ctx.fillStyle = rng() > 0.6 ? p.goldSoft : p.gold
    ctx.beginPath()
    ctx.arc(x, y, 0.6 + rng() * 1.7, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

// ---------------------------------------------------------------------------
// 上半画境：青绿峰峦 · 灵湖倒影 · 飞檐方阁 · 孔明天灯
// ---------------------------------------------------------------------------

function karst(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  baseY: number,
  count: number,
  hMin: number,
  hMax: number,
  color: string,
  rng: Rng,
): void {
  const span = (x1 - x0) / count
  const peaks: [number, number, number, number][] = []
  let x = x0
  for (let i = 0; i < count; i++) {
    // 桂林塔状喀斯特：窄脚、陡壁、圆顶略偏，不是馒头丘。
    const w = span * (0.4 + rng() * 0.42)
    const h = hMin + rng() * (hMax - hMin)
    peaks.push([x, w, h, rng()])
    x += w * (0.62 + rng() * 0.3)
  }
  const g = ctx.createLinearGradient(0, baseY - hMax, 0, baseY)
  g.addColorStop(0, color)
  g.addColorStop(1, withAlpha(color, 0.82))
  ctx.beginPath()
  ctx.moveTo(x0, baseY + 4)
  for (const [px, w, h, k] of peaks) {
    const top = baseY - h
    const lean = (k - 0.5) * w * 0.22
    ctx.lineTo(px, baseY)
    ctx.bezierCurveTo(px + w * 0.04, baseY - h * 0.62, px + w * 0.1 + lean, top + h * 0.2, px + w * 0.3 + lean, top + h * 0.05)
    ctx.quadraticCurveTo(px + w * 0.48 + lean, top - h * 0.04, px + w * 0.66 + lean, top + h * 0.07)
    ctx.bezierCurveTo(px + w * 0.86 + lean, top + h * 0.22, px + w * 0.96, baseY - h * 0.6, px + w, baseY)
  }
  ctx.lineTo(x1, baseY + 4)
  ctx.closePath()
  ctx.fillStyle = g
  ctx.fill()
  // 石灰岩崖面：几道深浅折痕，去掉剪纸感。
  ctx.save()
  ctx.clip()
  ctx.lineCap = 'round'
  for (const [px, w, h, k] of peaks) {
    const top = baseY - h
    ctx.strokeStyle = withAlpha('#000000', 0.05 + k * 0.05)
    ctx.lineWidth = 1.4 + k * 1.6
    for (const f of [0.34, 0.62]) {
      ctx.beginPath()
      ctx.moveTo(px + w * f, top + h * 0.16)
      ctx.quadraticCurveTo(px + w * (f + 0.04), baseY - h * 0.4, px + w * (f - 0.02), baseY)
      ctx.stroke()
    }
    ctx.strokeStyle = withAlpha('#ffffff', 0.05 + k * 0.04)
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(px + w * 0.16, top + h * 0.24)
    ctx.quadraticCurveTo(px + w * 0.1, baseY - h * 0.4, px + w * 0.14, baseY)
    ctx.stroke()
  }
  ctx.restore()
}

/** 山脚一抹云气，分开远近三层。 */
function mist(ctx: CanvasRenderingContext2D, y: number, h: number, color: string): void {
  const g = ctx.createLinearGradient(0, y - h, 0, y)
  g.addColorStop(0, 'rgba(255,255,255,0)')
  g.addColorStop(1, color)
  ctx.fillStyle = g
  ctx.fillRect(SCENE.x, y - h, SCENE.w, h)
}

function roof(ctx: CanvasRenderingContext2D, cx: number, y: number, hw: number, p: Palette): void {
  ctx.beginPath()
  ctx.moveTo(cx - hw - 18, y + 2)
  ctx.quadraticCurveTo(cx - hw * 0.5, y - 4, cx, y - 26)
  ctx.quadraticCurveTo(cx + hw * 0.5, y - 4, cx + hw + 18, y + 2)
  ctx.quadraticCurveTo(cx + hw * 0.55, y + 11, cx, y + 12)
  ctx.quadraticCurveTo(cx - hw * 0.55, y + 11, cx - hw - 18, y + 2)
  ctx.closePath()
  ctx.fillStyle = p.tile
  ctx.fill()
  // 翘角与正脊。
  ctx.strokeStyle = p.tile
  ctx.lineWidth = 4
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(cx - hw - 16, y + 2)
  ctx.quadraticCurveTo(cx - hw - 26, y - 6, cx - hw - 30, y - 14)
  ctx.moveTo(cx + hw + 16, y + 2)
  ctx.quadraticCurveTo(cx + hw + 26, y - 6, cx + hw + 30, y - 14)
  ctx.stroke()
  ctx.strokeStyle = p.legend ? p.gold : 'rgba(207,161,74,0.8)'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.moveTo(cx - hw * 0.72, y - 8)
  ctx.quadraticCurveTo(cx, y - 24, cx + hw * 0.72, y - 8)
  ctx.stroke()
}

function pavilion(ctx: CanvasRenderingContext2D, cx: number, baseY: number, p: Palette): void {
  // 石台与踏步。
  ctx.fillStyle = p.legend ? '#1b2430' : '#b9b3a2'
  ctx.fillRect(cx - 116, baseY, 232, 14)
  ctx.fillRect(cx - 132, baseY + 14, 264, 8)
  let y = baseY
  for (let i = 0; i < 3; i++) {
    const hw = 84 - i * 20
    const bh = 52
    ctx.fillStyle = p.legend ? '#141c26' : '#e8dcc0'
    ctx.fillRect(cx - hw, y - bh, hw * 2, bh)
    ctx.strokeStyle = p.tile
    ctx.lineWidth = 2.4
    frameRect(ctx, cx - hw, y - bh, hw * 2, bh)
    ctx.stroke()
    // 槅扇窗：暖金灯火。
    for (let k = -1; k <= 1; k++) {
      const wx = cx + k * (hw * 0.56)
      const g = ctx.createLinearGradient(0, y - bh + 12, 0, y - 8)
      g.addColorStop(0, p.glow)
      g.addColorStop(1, 'rgba(232,145,60,0.85)')
      ctx.fillStyle = g
      ctx.fillRect(wx - 11, y - bh + 12, 22, bh - 22)
      ctx.strokeStyle = p.tile
      ctx.lineWidth = 1.4
      frameRect(ctx, wx - 11, y - bh + 12, 22, bh - 22)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(wx, y - bh + 12)
      ctx.lineTo(wx, y - 10)
      ctx.stroke()
    }
    // 平座栏杆。
    ctx.strokeStyle = p.legend ? p.gold : '#8d6a3c'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(cx - hw - 8, y - 4)
    ctx.lineTo(cx + hw + 8, y - 4)
    ctx.stroke()
    roof(ctx, cx, y - bh, hw + 16, p)
    y -= bh + 26
  }
  // 宝顶。
  ctx.strokeStyle = p.legend ? p.goldSoft : p.gold
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(cx, y + 6)
  ctx.lineTo(cx, y - 26)
  ctx.stroke()
  ctx.fillStyle = p.legend ? p.goldSoft : p.gold
  ctx.beginPath()
  ctx.arc(cx, y - 32, 7, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx, y - 46, 4, 0, Math.PI * 2)
  ctx.fill()
}

function skyLantern(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, p: Palette, a: number): void {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, s * 4.2)
  glow.addColorStop(0, `rgba(255,206,122,${0.4 * a})`)
  glow.addColorStop(1, 'rgba(255,206,122,0)')
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(x, y, s * 4.2, 0, Math.PI * 2)
  ctx.fill()

  const body = ctx.createLinearGradient(x, y - s * 1.3, x, y + s)
  body.addColorStop(0, '#ffe3a4')
  body.addColorStop(0.6, p.glow)
  body.addColorStop(1, '#e08b34')
  ctx.globalAlpha = a
  ctx.beginPath()
  ctx.moveTo(x - s * 0.78, y + s * 0.72)
  ctx.quadraticCurveTo(x - s * 1.05, y - s * 0.5, x - s * 0.42, y - s * 1.12)
  ctx.quadraticCurveTo(x, y - s * 1.42, x + s * 0.42, y - s * 1.12)
  ctx.quadraticCurveTo(x + s * 1.05, y - s * 0.5, x + s * 0.78, y + s * 0.72)
  ctx.quadraticCurveTo(x, y + s * 1.02, x - s * 0.78, y + s * 0.72)
  ctx.closePath()
  ctx.fillStyle = body
  ctx.fill()
  ctx.strokeStyle = 'rgba(150,80,26,0.5)'
  ctx.lineWidth = Math.max(0.8, s * 0.07)
  ctx.stroke()
  ctx.fillStyle = '#fff3cf'
  ctx.beginPath()
  ctx.arc(x, y + s * 0.62, s * 0.2, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 1
}

function scene(ctx: CanvasRenderingContext2D, p: Palette, data: PosterInput, rng: Rng): void {
  ctx.save()
  roundRect(ctx, SCENE.x, SCENE.y, SCENE.w, SCENE.h, 6)
  ctx.clip()

  const sky = ctx.createLinearGradient(0, SCENE.y, 0, WATER_Y)
  sky.addColorStop(0, p.skyTop)
  sky.addColorStop(1, p.skyBottom)
  ctx.fillStyle = sky
  ctx.fillRect(SCENE.x, SCENE.y, SCENE.w, WATER_Y - SCENE.y)

  if (data.night || p.legend) {
    ctx.fillStyle = 'rgba(255,240,205,0.75)'
    for (let i = 0; i < 90; i++) {
      const x = SCENE.x + rng() * SCENE.w
      const y = SCENE.y + rng() * 250
      ctx.globalAlpha = 0.2 + rng() * 0.6
      ctx.beginPath()
      ctx.arc(x, y, 0.7 + rng() * 1.5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }
  // 日 / 月轮。
  const discX = SCENE.x + 232
  const discY = SCENE.y + 116
  const disc = ctx.createRadialGradient(discX, discY, 4, discX, discY, 96)
  disc.addColorStop(0, data.night || p.legend ? 'rgba(255,238,196,0.9)' : 'rgba(255,226,160,0.85)')
  disc.addColorStop(1, 'rgba(255,226,160,0)')
  ctx.fillStyle = disc
  ctx.beginPath()
  ctx.arc(discX, discY, 96, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = data.night || p.legend ? '#f6e7c0' : '#f0cf8c'
  ctx.beginPath()
  ctx.arc(discX, discY, 34, 0, Math.PI * 2)
  ctx.fill()

  const ranges: [string, number, number, number][] = [
    [p.peakFar, 17, 96, 212],
    [p.peakMid, 12, 152, 302],
    [p.peakNear, 15, 54, 118],
  ]
  // 倒影要与实景同一副山形：单独一条固定种子，两遍画得到同样的峰。
  const rangeRng = mulberry32((data.serial * 7919 + 13) >>> 0)
  const mistColor = data.night || p.legend ? 'rgba(190,214,255,0.13)' : 'rgba(255,252,240,0.5)'
  const drawRanges = (withMist: boolean) => {
    ranges.forEach(([color, n, lo, hi], i) => {
      karst(ctx, SCENE.x - 20, SCENE.x + SCENE.w + 20, WATER_Y, n, lo, hi, color, rangeRng)
      if (withMist && i < 2) mist(ctx, WATER_Y - 4 - i * 6, 66 - i * 20, mistColor)
    })
  }
  drawRanges(true)

  const lanterns: [number, number, number, number][] = []
  const nL = p.legend ? 26 : 15
  for (let i = 0; i < nL; i++) {
    lanterns.push([
      SCENE.x + 30 + rng() * (SCENE.w - 60),
      SCENE.y + 30 + rng() * 330,
      7 + rng() * (p.legend ? 17 : 13),
      0.55 + rng() * 0.45,
    ])
  }
  for (const [x, y, s, a] of lanterns.slice(0, Math.floor(nL / 2))) skyLantern(ctx, x, y, s, p, a * 0.8)
  pavilion(ctx, SCENE.x + 668, WATER_Y - 14, p)
  for (const [x, y, s, a] of lanterns.slice(Math.floor(nL / 2))) skyLantern(ctx, x, y, s, p, a)

  // 灵湖：倒影 + 水波。
  ctx.fillStyle = p.water
  ctx.fillRect(SCENE.x, WATER_Y, SCENE.w, SCENE.y + SCENE.h - WATER_Y)
  ctx.save()
  ctx.beginPath()
  ctx.rect(SCENE.x, WATER_Y, SCENE.w, SCENE.y + SCENE.h - WATER_Y)
  ctx.clip()
  ctx.translate(0, WATER_Y * 2)
  ctx.scale(1, -1)
  ctx.globalAlpha = 0.24
  drawRanges(false)
  pavilion(ctx, SCENE.x + 668, WATER_Y - 14, p)
  ctx.globalAlpha = 1
  ctx.restore()
  // 倒影随水深化开。
  const fade = ctx.createLinearGradient(0, WATER_Y, 0, WATER_Y + 116)
  fade.addColorStop(0, withAlpha(p.water, 0))
  fade.addColorStop(1, withAlpha(p.water, 0.92))
  ctx.fillStyle = fade
  ctx.fillRect(SCENE.x, WATER_Y, SCENE.w, 116)
  // 月 / 日在水面的一道碎金。
  ctx.strokeStyle = data.night || p.legend ? 'rgba(255,238,196,0.5)' : 'rgba(255,214,140,0.55)'
  ctx.lineCap = 'round'
  for (let i = 0; i < 15; i++) {
    const y = WATER_Y + 5 + i * 7.4
    const w = 12 + i * 5.4 + rng() * 16
    const x = discX - w / 2 + (rng() - 0.5) * 14
    ctx.globalAlpha = 0.5 - i * 0.028
    ctx.lineWidth = 1.6 + rng() * 1.6
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + w / 2, y + 2, x + w, y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  ctx.strokeStyle = p.waterLine
  ctx.lineCap = 'round'
  for (let i = 0; i < 26; i++) {
    const y = WATER_Y + 6 + i * 4.6
    const w = 40 + rng() * 210
    const x = SCENE.x + rng() * (SCENE.w - w)
    ctx.globalAlpha = 0.16 + rng() * 0.4
    ctx.lineWidth = 1 + rng() * 1.4
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + w / 2, y + 2.4, x + w, y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  // 阁下灯影。
  const refl = ctx.createLinearGradient(0, WATER_Y, 0, WATER_Y + 96)
  refl.addColorStop(0, 'rgba(255,206,122,0.4)')
  refl.addColorStop(1, 'rgba(255,206,122,0)')
  ctx.fillStyle = refl
  ctx.fillRect(SCENE.x + 608, WATER_Y, 120, 96)

  if (p.legend) {
    // 漫天金尘。
    for (let i = 0; i < 220; i++) {
      const x = SCENE.x + rng() * SCENE.w
      const y = SCENE.y + rng() * SCENE.h
      ctx.globalAlpha = 0.12 + rng() * 0.5
      ctx.fillStyle = rng() > 0.7 ? p.goldSoft : p.gold
      ctx.beginPath()
      ctx.arc(x, y, 0.6 + rng() * 1.9, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }
  ctx.restore()

  ctx.strokeStyle = p.legend ? p.gold : 'rgba(38,48,63,0.3)'
  ctx.lineWidth = p.legend ? 2 : 1.4
  roundRect(ctx, SCENE.x, SCENE.y, SCENE.w, SCENE.h, 6)
  ctx.stroke()
}

// ---------------------------------------------------------------------------
// 瑞兽图记（线描）
// ---------------------------------------------------------------------------

function motifArt(ctx: CanvasRenderingContext2D, motif: string, r: number): void {
  const u = r / 60
  ctx.save()
  ctx.scale(u, u)
  ctx.lineWidth = 2.6
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const arc = (x: number, y: number, rr: number, a0: number, a1: number) => {
    ctx.beginPath()
    ctx.arc(x, y, rr, a0, a1)
    ctx.stroke()
  }
  const line = (pts: readonly (readonly [number, number])[]) => {
    ctx.beginPath()
    ctx.moveTo(pts[0][0], pts[0][1])
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
    ctx.stroke()
  }
  const curve = (x0: number, y0: number, cx: number, cy: number, x1: number, y1: number) => {
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.quadraticCurveTo(cx, cy, x1, y1)
    ctx.stroke()
  }
  switch (motif) {
    case 'crane':
      ctx.beginPath()
      ctx.ellipse(-4, 4, 20, 12, -0.16, 0, Math.PI * 2)
      ctx.stroke()
      curve(-18, 0, -2, -10, 12, -2)
      line([
        [-14, 2],
        [-4, -2],
      ])
      line([
        [-8, 5],
        [2, 1],
      ])
      curve(12, -2, 24, -12, 18, -26)
      curve(18, -26, 14, -34, 20, -38)
      arc(22, -40, 5, 0, Math.PI * 2)
      line([
        [27, -40],
        [42, -36],
      ])
      arc(21, -46, 2, 0, Math.PI * 2)
      curve(-22, 0, -34, -6, -40, -2)
      curve(-22, 4, -34, 4, -42, 8)
      line([
        [-2, 16],
        [-6, 40],
      ])
      line([
        [6, 16],
        [10, 40],
      ])
      line([
        [-6, 40],
        [-13, 44],
      ])
      line([
        [10, 40],
        [3, 44],
      ])
      curve(-44, 46, -10, 40, 30, 46)
      break
    case 'rain':
      curve(-34, -14, -20, -34, 0, -26)
      curve(0, -26, 18, -38, 32, -16)
      line([
        [-34, -14],
        [32, -14],
      ])
      for (let i = -2; i <= 2; i++) line([[i * 13, -4], [i * 13 - 6, 18]])
      arc(0, 34, 22, Math.PI * 0.15, Math.PI * 0.85)
      arc(0, 34, 34, Math.PI * 0.2, Math.PI * 0.8)
      break
    case 'bamboo':
      for (const dx of [-14, 14]) {
        line([
          [dx, 44],
          [dx, -44],
        ])
        for (const y of [-24, -2, 20]) line([[dx - 6, y], [dx + 6, y]])
      }
      curve(-14, -24, -38, -34, -44, -18)
      curve(-14, -2, -36, 4, -42, 20)
      curve(14, -30, 38, -40, 46, -24)
      curve(14, 8, 36, 14, 42, 30)
      break
    case 'camellia':
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 - Math.PI / 2
        arc(Math.cos(a) * 17, Math.sin(a) * 17 - 4, 14, 0, Math.PI * 2)
      }
      arc(0, -4, 5, 0, Math.PI * 2)
      curve(10, 26, 30, 34, 40, 22)
      curve(10, 26, 24, 44, 12, 48)
      break
    case 'bridge':
      curve(-44, 16, 0, -30, 44, 16)
      curve(-44, 24, 0, -20, 44, 24)
      for (let i = -2; i <= 2; i++) {
        const x = i * 17
        const deck = 16 - (1 - (i / 2.4) ** 2) * 22
        line([
          [x, deck],
          [x, deck - 12],
        ])
      }
      arc(0, 40, 26, Math.PI * 0.15, Math.PI * 0.85)
      break
    case 'lotus':
      for (const a of [-0.9, -0.45, 0, 0.45, 0.9]) {
        ctx.save()
        ctx.rotate(a)
        curve(0, 18, -13, -8, 0, -30)
        curve(0, 18, 13, -8, 0, -30)
        ctx.restore()
      }
      arc(0, 30, 30, Math.PI * 0.1, Math.PI * 0.9)
      curve(-40, 34, -20, 44, 0, 36)
      break
    case 'koi':
      for (const s of [-1, 1]) {
        ctx.save()
        ctx.scale(s, 1)
        ctx.translate(0, s * 10)
        curve(-30, 0, 0, -22, 26, -2)
        curve(-30, 0, 0, 16, 26, -2)
        line([
          [-30, 0],
          [-44, -12],
        ])
        line([
          [-30, 0],
          [-44, 12],
        ])
        arc(16, -4, 2.4, 0, Math.PI * 2)
        curve(-4, -10, 4, -22, 14, -12)
        ctx.restore()
      }
      break
    case 'osmanthus':
      curve(-40, 40, -6, 10, 34, -34)
      curve(-6, 12, 6, 26, 26, 26)
      for (const [fx, fy] of [
        [16, -20],
        [30, -32],
        [2, 2],
        [22, 22],
      ]) {
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2
          arc(fx + Math.cos(a) * 5, fy + Math.sin(a) * 5, 3.4, 0, Math.PI * 2)
        }
      }
      break
    case 'pagoda':
      for (let i = 0; i < 3; i++) {
        const hw = 30 - i * 7
        const y = 34 - i * 26
        line([
          [-hw - 8, y],
          [0, y - 12],
          [hw + 8, y],
        ])
        line([
          [-hw, y],
          [-hw, y - 18],
        ])
        line([
          [hw, y],
          [hw, y - 18],
        ])
      }
      line([
        [0, -44],
        [0, -56],
      ])
      arc(0, -60, 3.4, 0, Math.PI * 2)
      line([
        [-34, 42],
        [34, 42],
      ])
      break
    case 'star': {
      ctx.beginPath()
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2
        const rr = i % 2 === 0 ? 30 : 13
        const x = Math.cos(a) * rr
        const y = Math.sin(a) * rr
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
      ctx.stroke()
      arc(0, 0, 44, 0, Math.PI * 2)
      for (const a of [0.6, 2.4, 4.2]) arc(Math.cos(a) * 44, Math.sin(a) * 44, 3, 0, Math.PI * 2)
      break
    }
    case 'mandala':
      arc(0, 0, 44, 0, Math.PI * 2)
      arc(0, 0, 30, 0, Math.PI * 2)
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        ctx.save()
        ctx.rotate(a)
        curve(0, -12, -11, -26, 0, -40)
        curve(0, -12, 11, -26, 0, -40)
        ctx.restore()
      }
      arc(0, 0, 6, 0, Math.PI * 2)
      break
    default:
      // 正面龙首：鹿角、焰眉、杏仁眼、宽鼻、獠牙、长须、颊鬃。
      ctx.scale(0.84, 0.84)
      for (const s of [-1, 1]) {
        ctx.save()
        ctx.scale(s, 1)
        // 鹿角：主枝 + 两叉。
        curve(12, -24, 22, -38, 34, -46)
        curve(20, -34, 28, -32, 33, -27)
        curve(26, -41, 33, -41, 38, -37)
        // 焰眉。
        curve(6, -14, 14, -20, 22, -13)
        curve(14, -17, 18, -22, 24, -20)
        // 杏仁眼 + 竖瞳。
        ctx.beginPath()
        ctx.moveTo(6, -6)
        ctx.quadraticCurveTo(13, -12, 20, -5)
        ctx.quadraticCurveTo(13, 0, 6, -6)
        ctx.closePath()
        ctx.stroke()
        line([
          [13, -8],
          [13, -3],
        ])
        // 颊鬃三焰。
        curve(24, -2, 34, -4, 38, 2)
        curve(30, 0, 34, 6, 32, 10)
        curve(22, 8, 32, 12, 34, 20)
        curve(28, 14, 30, 20, 26, 24)
        // 长须：S 形飘出再回卷。
        curve(16, 16, 34, 20, 44, 32)
        curve(44, 32, 50, 40, 44, 46)
        curve(44, 46, 40, 49, 36, 46)
        curve(14, 22, 26, 30, 30, 40)
        // 獠牙。
        line([
          [9, 24],
          [7, 30],
        ])
        ctx.restore()
      }
      // 颅面轮廓：额宽、颊收、下颌圆。
      ctx.beginPath()
      ctx.moveTo(-20, -22)
      ctx.quadraticCurveTo(-26, -4, -18, 14)
      ctx.quadraticCurveTo(-10, 28, 0, 28)
      ctx.quadraticCurveTo(10, 28, 18, 14)
      ctx.quadraticCurveTo(26, -4, 20, -22)
      ctx.quadraticCurveTo(0, -30, -20, -22)
      ctx.closePath()
      ctx.stroke()
      // 额脊与鼻桥。
      curve(0, -26, 0, -18, 0, -12)
      curve(-4, -12, 0, -8, 4, -12)
      // 宽鼻 + 鼻孔回卷。
      curve(-8, 8, 0, 4, 8, 8)
      curve(-6, 12, -2, 14, -1, 10)
      curve(6, 12, 2, 14, 1, 10)
      // 阔口 + 下颌须焰。
      curve(-13, 19, 0, 25, 13, 19)
      curve(0, 28, -2, 36, 0, 42)
      curve(0, 42, 3, 46, 6, 43)
      arc(0, -18, 3.4, 0, Math.PI * 2)
      break
  }
  ctx.restore()
}

/** 传说款：鎏金盘云金龙线描环（蟠绕瑞兽圆章一周）。 */
function dragonRing(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, p: Palette): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.strokeStyle = p.gold
  ctx.fillStyle = p.gold
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const a0 = -Math.PI * 0.62
  const sweep = Math.PI * 1.78
  const at = (t: number): [number, number, number] => {
    const a = a0 + t * sweep
    const rr = r + Math.sin(t * Math.PI * 3) * 6
    return [Math.cos(a) * rr, Math.sin(a) * rr, a]
  }
  const hw = (t: number): number => 12 * (1 - t) ** 0.8 + 2.5

  // 龙身：一条渐细的蟠带。
  const N = 96
  const left: [number, number][] = []
  const right: [number, number][] = []
  for (let i = 0; i <= N; i++) {
    const t = i / N
    const [x, y, a] = at(t)
    const w = hw(t)
    left.push([x + Math.cos(a) * w, y + Math.sin(a) * w])
    right.push([x - Math.cos(a) * w, y - Math.sin(a) * w])
  }
  ctx.beginPath()
  ctx.moveTo(left[0][0], left[0][1])
  for (const [x, y] of left.slice(1)) ctx.lineTo(x, y)
  for (const [x, y] of right.reverse()) ctx.lineTo(x, y)
  ctx.closePath()
  ctx.fillStyle = 'rgba(216,178,90,0.16)'
  ctx.fill()
  ctx.lineWidth = 1.8
  ctx.stroke()

  // 内半鳞列与背鳍。
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(242,221,166,0.8)'
  for (let i = 3; i < N - 2; i += 2) {
    const t = i / N
    const [x, y, a] = at(t)
    const w = hw(t)
    const nx = Math.cos(a)
    const ny = Math.sin(a)
    const tx = -Math.sin(a)
    const ty = Math.cos(a)
    ctx.beginPath()
    ctx.moveTo(x - nx * w * 0.92, y - ny * w * 0.92)
    ctx.quadraticCurveTo(x - nx * w * 0.1 - tx * 3.6, y - ny * w * 0.1 - ty * 3.6, x + nx * w * 0.3, y + ny * w * 0.3)
    ctx.stroke()
    if (i % 8 === 3) {
      ctx.beginPath()
      ctx.moveTo(x + nx * w, y + ny * w)
      ctx.lineTo(x + nx * (w + 8) - tx * 3, y + ny * (w + 8) - ty * 3)
      ctx.lineTo(x + nx * w - tx * 7, y + ny * w - ty * 7)
      ctx.stroke()
    }
  }

  // 龙首（朝蟠行反方向，衔向火珠）。
  const [hx, hy, ha] = at(0)
  ctx.save()
  ctx.translate(hx, hy)
  ctx.rotate(ha - Math.PI / 2)
  ctx.scale(1.5, 1.5)
  ctx.lineWidth = 1.4
  ctx.strokeStyle = p.goldSoft
  ctx.beginPath()
  ctx.moveTo(-16, -9)
  ctx.quadraticCurveTo(-4, -15, 8, -11)
  ctx.quadraticCurveTo(18, -9, 25, -3)
  ctx.quadraticCurveTo(28, 0, 25, 3)
  ctx.lineTo(13, 3)
  ctx.quadraticCurveTo(17, 7, 24, 9)
  ctx.quadraticCurveTo(10, 13, -2, 10)
  ctx.quadraticCurveTo(-12, 7, -16, -9)
  ctx.closePath()
  ctx.stroke()
  // 杏仁眼与瞳。
  ctx.beginPath()
  ctx.moveTo(-2, -7)
  ctx.quadraticCurveTo(2, -10, 6, -7)
  ctx.quadraticCurveTo(2, -4, -2, -7)
  ctx.closePath()
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(2, -7, 1.1, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(21, -1, 1.2, 0, Math.PI * 2)
  ctx.stroke()
  // 后掠鹿角与颊鬃三焰。
  ctx.beginPath()
  ctx.moveTo(-2, -12)
  ctx.quadraticCurveTo(-10, -24, -20, -27)
  ctx.moveTo(-11, -20)
  ctx.lineTo(-17, -17)
  ctx.moveTo(-7, -11)
  ctx.quadraticCurveTo(-13, -19, -20, -21)
  ctx.moveTo(-16, -6)
  ctx.quadraticCurveTo(-27, -11, -21, -3)
  ctx.moveTo(-16, 0)
  ctx.quadraticCurveTo(-29, -1, -21, 5)
  ctx.moveTo(-13, 6)
  ctx.quadraticCurveTo(-24, 12, -15, 11)
  // 长须回卷与獠牙。
  ctx.moveTo(25, 1)
  ctx.quadraticCurveTo(35, 4, 38, 14)
  ctx.quadraticCurveTo(39, 20, 33, 21)
  ctx.moveTo(20, 6)
  ctx.quadraticCurveTo(28, 13, 26, 22)
  ctx.moveTo(15, 3)
  ctx.lineTo(14, 7)
  ctx.moveTo(21, 3)
  ctx.lineTo(20, 6)
  ctx.stroke()
  ctx.restore()

  // 火珠（蟠龙戏珠）。
  const pa = a0 - Math.PI * 0.11
  const px = Math.cos(pa) * r
  const py = Math.sin(pa) * r
  ctx.lineWidth = 1.6
  ctx.strokeStyle = p.goldSoft
  ctx.beginPath()
  ctx.arc(px, py, 9, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = p.goldSoft
  ctx.beginPath()
  ctx.arc(px, py, 3.4, 0, Math.PI * 2)
  ctx.fill()
  ctx.lineWidth = 1.2
  for (const da of [-1.1, -0.4, 0.4, 1.1]) {
    const fx = px + Math.cos(pa + da) * 11
    const fy = py + Math.sin(pa + da) * 11
    ctx.beginPath()
    ctx.moveTo(fx, fy)
    ctx.quadraticCurveTo(
      fx + Math.cos(pa + da) * 7 - Math.sin(pa + da) * 5,
      fy + Math.sin(pa + da) * 7 + Math.cos(pa + da) * 5,
      fx + Math.cos(pa + da) * 12,
      fy + Math.sin(pa + da) * 12,
    )
    ctx.stroke()
  }

  // 尾焰与两爪。
  const [tx2, ty2, ta] = at(1)
  ctx.save()
  ctx.translate(tx2, ty2)
  ctx.rotate(ta + Math.PI / 2)
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(0, -3)
  ctx.quadraticCurveTo(12, -8, 18, -2)
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(14, 2, 20, 10)
  ctx.moveTo(0, 3)
  ctx.quadraticCurveTo(10, 10, 12, 18)
  ctx.stroke()
  ctx.restore()
  ctx.lineWidth = 1.5
  for (const t of [0.3, 0.62]) {
    const [x, y, a] = at(t)
    const ix = -Math.cos(a)
    const iy = -Math.sin(a)
    const ex = x + ix * 20
    const ey = y + iy * 20
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + ix * 10 - iy * 6, y + iy * 10 + ix * 6, ex, ey)
    ctx.moveTo(ex, ey)
    ctx.lineTo(ex + ix * 6 - iy * 5, ey + iy * 6 + ix * 5)
    ctx.moveTo(ex, ey)
    ctx.lineTo(ex + ix * 7, ey + iy * 7)
    ctx.moveTo(ex, ey)
    ctx.lineTo(ex + ix * 6 + iy * 5, ey + iy * 6 - ix * 5)
    ctx.stroke()
  }
  for (const a of [Math.PI * 0.32, Math.PI * 0.86, Math.PI * 1.42]) {
    cloudScroll(ctx, Math.cos(a) * (r + 26), Math.sin(a) * (r + 26), 1.5, 'rgba(216,178,90,0.8)')
  }
  ctx.restore()
}

// ---------------------------------------------------------------------------
// 朱砂印章（飞白肌理）
// ---------------------------------------------------------------------------

function stamp(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  chars: readonly string[],
  vertical: boolean,
  p: Palette,
  rng: Rng,
  tilt: number,
): void {
  const S = size * 2
  const off = document.createElement('canvas')
  off.width = S
  off.height = S
  const c = off.getContext('2d')
  if (!c) return
  c.scale(2, 2)

  // 略带手刻的不方边框。
  const j = () => (rng() - 0.5) * size * 0.022
  c.beginPath()
  c.moveTo(j(), j())
  c.lineTo(size + j(), j())
  c.lineTo(size + j(), size + j())
  c.lineTo(j(), size + j())
  c.closePath()
  const g = c.createLinearGradient(0, 0, size, size)
  g.addColorStop(0, p.red)
  g.addColorStop(1, p.redDeep)
  c.fillStyle = g
  c.fill()

  c.strokeStyle = 'rgba(247,237,213,0.82)'
  c.lineWidth = size * 0.028
  frameRect(c, size * 0.075, size * 0.075, size * 0.85, size * 0.85)
  c.stroke()

  c.fillStyle = p.cream
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  if (vertical && chars.length > 1) {
    c.font = `700 ${size * 0.34}px ${SONG}`
    const step = size * 0.4
    const top = size / 2 - ((chars.length - 1) * step) / 2
    chars.forEach((ch, i) => c.fillText(ch, size / 2, top + i * step))
  } else {
    c.font = `700 ${size * (chars.length > 1 ? 0.4 : 0.66)}px ${SONG}`
    c.fillText(chars.join(''), size / 2, size / 2 + size * 0.02)
  }

  // 飞白：石花、崩边、拓印不匀（宁少勿麻）。
  c.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < Math.round(size * 0.42); i++) {
    const px = rng() * size
    const py = rng() * size
    c.globalAlpha = 0.08 + rng() * 0.3
    c.beginPath()
    c.arc(px, py, 0.5 + rng() * (size * 0.012), 0, Math.PI * 2)
    c.fill()
  }
  for (let i = 0; i < Math.round(size * 0.035); i++) {
    const px = rng() * size
    const py = rng() * size
    c.save()
    c.translate(px, py)
    c.rotate(rng() * Math.PI)
    c.globalAlpha = 0.1 + rng() * 0.24
    c.fillRect(-size * 0.14, -0.6, size * 0.28, 1 + rng() * 1.4)
    c.restore()
  }
  for (let i = 0; i < Math.round(size * 0.06); i++) {
    const edge = Math.floor(rng() * 4)
    const t = rng() * size
    const px = edge === 0 ? t : edge === 1 ? size : edge === 2 ? t : 0
    const py = edge === 0 ? 0 : edge === 1 ? t : edge === 2 ? size : t
    c.globalAlpha = 0.25 + rng() * 0.4
    c.beginPath()
    c.arc(px, py, 0.8 + rng() * (size * 0.02), 0, Math.PI * 2)
    c.fill()
  }
  c.globalAlpha = 1
  c.globalCompositeOperation = 'source-over'

  ctx.save()
  ctx.translate(x + size / 2, y + size / 2)
  ctx.rotate(tilt)
  ctx.shadowColor = 'rgba(150,38,25,0.34)'
  ctx.shadowBlur = 10
  ctx.drawImage(off, -size / 2, -size / 2, size, size)
  ctx.restore()
}

// ---------------------------------------------------------------------------
// 回字金框 + 签诗主体
// ---------------------------------------------------------------------------

function huiUnit(ctx: CanvasRenderingContext2D, x: number, y: number, u: number): void {
  const p = u * 0.18
  ctx.beginPath()
  ctx.moveTo(x + p, y + u - p)
  ctx.lineTo(x + p, y + p)
  ctx.lineTo(x + u - p, y + p)
  ctx.lineTo(x + u - p, y + u - p * 2.1)
  ctx.lineTo(x + p * 2.1, y + u - p * 2.1)
  ctx.lineTo(x + p * 2.1, y + p * 2.1)
  ctx.lineTo(x + u - p * 2.1, y + p * 2.1)
  ctx.stroke()
}

function core(ctx: CanvasRenderingContext2D, p: Palette, data: PosterInput, rng: Rng): void {
  ctx.strokeStyle = p.gold
  ctx.lineWidth = 3
  frameRect(ctx, CORE.x, CORE.y, CORE.w, CORE.h)
  ctx.stroke()
  // 绝品朱金双线签芯框：外金内朱。
  ctx.strokeStyle = p.epic
    ? 'rgba(207,58,43,0.66)'
    : p.legend
      ? 'rgba(216,178,90,0.66)'
      : 'rgba(185,140,51,0.55)'
  ctx.lineWidth = p.epic ? 1.6 : 1.2
  frameRect(ctx, CORE.x + 26, CORE.y + 26, CORE.w - 52, CORE.h - 52)
  ctx.stroke()

  // 上下回纹带。
  ctx.strokeStyle = p.legend ? 'rgba(242,221,166,0.8)' : 'rgba(185,140,51,0.7)'
  ctx.lineWidth = 1.5
  const u = 18
  for (let x = CORE.x + 34; x < CORE.x + CORE.w - 40; x += u + 8) {
    huiUnit(ctx, x, CORE.y + 4, u)
    huiUnit(ctx, x, CORE.y + CORE.h - 22, u)
  }

  put(ctx, data.sealName, 104, 766, { font: `700 56px ${DISP}`, color: p.ink, track: 3 })

  stamp(ctx, 112, 822, 236, [data.sealChar || '福'], false, p, rng, -0.022)

  // 瑞兽图记圆章（传说款外加盘龙金环）。
  const mcx = 516
  const mcy = 918
  if (p.legend) dragonRing(ctx, mcx, mcy, 122, p)
  ctx.strokeStyle = p.legend ? p.gold : 'rgba(185,140,51,0.75)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(mcx, mcy, 96, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(mcx, mcy, 88, 0, Math.PI * 2)
  ctx.stroke()
  const wash = ctx.createRadialGradient(mcx, mcy - 16, 6, mcx, mcy, 88)
  wash.addColorStop(0, p.legend ? 'rgba(216,178,90,0.14)' : 'rgba(185,140,51,0.09)')
  wash.addColorStop(1, 'rgba(185,140,51,0)')
  ctx.fillStyle = wash
  ctx.beginPath()
  ctx.arc(mcx, mcy, 87, 0, Math.PI * 2)
  ctx.fill()
  ctx.save()
  ctx.translate(mcx, mcy)
  ctx.strokeStyle = p.legend ? p.goldSoft : p.ink
  motifArt(ctx, data.motif, 68)
  ctx.restore()

  // 竖排四句签诗，自右向左；56px 粗宋保证 220px 缩略依旧笔笔分明。
  const poemFont = `700 56px ${SONG}`
  const poemColor = p.legend ? '#fae6b0' : '#162030'
  data.poem.forEach((line, i) => {
    vput(ctx, line, 940 - i * 86, 806, 68, { font: poemFont, color: poemColor })
  })
  ctx.strokeStyle = p.legend ? 'rgba(216,178,90,0.4)' : 'rgba(38,48,63,0.16)'
  ctx.lineWidth = 1
  for (let i = 0; i < 3; i++) {
    const x = 897 - i * 86
    ctx.beginPath()
    ctx.moveTo(x, 776)
    ctx.lineTo(x, 1112)
    ctx.stroke()
  }

  // 稀有度朱印角章（上移留足与首句诗「宝」字的呼吸间距）。
  stamp(ctx, 916, 686, 62, [...data.rarityLabel], true, p, rng, 0.04)
}

function footer(ctx: CanvasRenderingContext2D, p: Palette, data: PosterInput): void {
  ctx.strokeStyle = p.legend ? 'rgba(216,178,90,0.5)' : 'rgba(38,48,63,0.26)'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(64, 1212)
  ctx.lineTo(1016, 1212)
  ctx.stroke()

  put(
    ctx,
    `笑满天 · 福满云天 · 第 ${data.serial} 盏 · 百福 ${data.albumCount}/${data.albumTotal}`,
    POSTER_W / 2,
    1300,
    { font: `700 34px ${DISP}`, color: p.legend ? p.goldSoft : p.ink, align: 'center', track: 2 },
  )
}

/** 高分渲染 1080×1440；无 document / 无 2D 上下文时静默返回。 */
export function renderBlessingPoster(canvas: HTMLCanvasElement, data: PosterInput): void {
  if (typeof document === 'undefined' || !canvas || typeof canvas.getContext !== 'function') return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  canvas.width = POSTER_W
  canvas.height = POSTER_H
  const p = palette(data.rarity, data.night)
  const rng = mulberry32((data.serial * 2654435761 + data.rarity * 97 + data.score) >>> 0)

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.clearRect(0, 0, POSTER_W, POSTER_H)
  paper(ctx, p, rng)
  if (p.legend) gildedBorder(ctx, p)
  else if (p.epic) epicBorder(ctx, p, rng)

  put(ctx, '福满云天', 64, 116, { font: `700 52px ${DISP}`, color: p.ink, track: 10 })
  put(ctx, '御 赐 鎏 金 签 卡', 1016, 112, {
    font: `600 28px ${SONG}`,
    color: p.legend ? p.goldSoft : p.red,
    align: 'right',
    track: 2,
  })

  scene(ctx, p, data, rng)
  core(ctx, p, data, rng)
  footer(ctx, p, data)

  if (p.legend) {
    ctx.fillStyle = p.goldSoft
    for (let i = 0; i < 150; i++) {
      const x = 48 + rng() * (POSTER_W - 96)
      const y = 660 + rng() * 740
      ctx.globalAlpha = 0.08 + rng() * 0.3
      ctx.beginPath()
      ctx.arc(x, y, 0.5 + rng() * 1.6, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }
}

/** 离屏渲染并存图：iOS / 微信优先系统分享面板，其余走 Blob 对象 URL 下载；Node / 无画布返回 false。 */
export function downloadBlessingPoster(data: PosterInput): boolean {
  if (typeof document === 'undefined') return false
  const canvas = document.createElement('canvas')
  renderBlessingPoster(canvas, data)
  const filename = `福满云天-御签-${data.serial}.png`
  canvas.toBlob(blob => {
    if (!blob) return
    if (typeof navigator !== 'undefined' && typeof File !== 'undefined' && typeof navigator.share === 'function') {
      const file = new File([blob], filename, { type: 'image/png' })
      if (navigator.canShare?.({ files: [file] })) {
        void navigator.share({ files: [file], title: '福满云天 · 御赐云天签' }).catch(() => {})
        return
      }
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
  }, 'image/png')
  return true
}