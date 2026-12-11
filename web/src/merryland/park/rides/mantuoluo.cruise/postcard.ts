/**
 * 灵湖御舟 9:16 纪念画卷 / 船票生成器（浏览器端纯 2D Canvas，0 WebGL DC、0 帧率损耗）。
 *
 * 宣纸底 + 纸纤肌理；上半部 836×1040 居中裁切实景画布（无画面时绘桂林烟雨峰林 + 灵湖画舫水墨兜底）；
 * 黄铜双线框（royal / celestial 加鎏金回纹角花）+ 克制暗角 + 底部渐变衬底 + 右上宣纸朱边竖排签；
 * 撕票虚线 + 两侧半圆缺口；下半部宋体奇遇大标 + 传统印章式稀有度印块 + 诗句 + 三行记事 +
 * 手工斑驳「兴安笑满天 · 灵湖御印」（-9° 倾角 + 印泥散点）。
 * 另供岸上「诗笺留影轩」512×384 画框 CanvasTexture：迎宾水墨 / 实景裱框两种画法。
 */

export interface CruisePostcardMeta {
  readonly tier: 'standard' | 'royal' | 'celestial'
  readonly tierName: string
  readonly encounterName: string
  readonly encounterRarity: 'N' | 'R' | 'SSR' | 'UR'
  readonly poem: string
  readonly rankTitle: string
  readonly crewCount: number
  readonly lanterns: number
  readonly salvos: number
  /** 0..1，≥0.5 为夜航。 */
  readonly night: number
  readonly accentHex: number
}

export interface CruisePostcardResult {
  readonly dataUrl: string
  readonly serial: string
  download(): void
}

const SERIF = '"Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", sans-serif'
const LATIN = '"Avenir Next", "Gill Sans", sans-serif'

const W = 900
const H = 1600
const PX = 32
const PY = 32
const PW = 836
const PH = 1040
const DIV_Y = PY + PH + 34

const PAPER = '#f6efe0'
const INK = '#221c16'
const MUTED = '#6a6056'
const CRIMSON = '#b02c28'
const BRASS = '#aa7a2a'
const BRASS_SOFT = '#d8c9ae'

const SERIAL_KEY = 'mld.cruise.postcard.serial.v1'
let memSerial = 7300

function nextBoatSerial(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = Number(localStorage.getItem(SERIAL_KEY))
      const next = Number.isFinite(saved) && saved >= 7000 ? saved + 1 : 7301 + Math.floor(Math.random() * 480) // rng:ui
      localStorage.setItem(SERIAL_KEY, String(next))
      return String(next).padStart(6, '0')
    }
  } catch {
    // 隐私模式回落内存自增编号
  }
  memSerial++
  return String(memSerial).padStart(6, '0')
}

/** 确定性伪随机（纸纤 / 印泥做旧，可复现）。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const hex = (c: number) => `#${(c >>> 0).toString(16).padStart(6, '0')}`

/** 极细腻宣纸纤维：短纤维丝 + 稀疏淡斑。 */
function paintPaperGrain(ctx: CanvasRenderingContext2D): void {
  const rnd = lcg(6440731)
  ctx.save()
  ctx.lineWidth = 0.7
  for (let i = 0; i < 2400; i++) {
    const x = rnd() * W
    const y = rnd() * H
    const a = rnd() * Math.PI
    const len = 2.5 + rnd() * 6.5
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(255,252,242,0.09)' : 'rgba(122,102,70,0.075)'
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len)
    ctx.stroke()
  }
  ctx.fillStyle = 'rgba(140,116,80,0.02)'
  for (let i = 0; i < 42; i++) {
    ctx.beginPath()
    ctx.ellipse(rnd() * W, rnd() * H, 14 + rnd() * 46, 8 + rnd() * 26, rnd() * Math.PI, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/**
 * 桂林烟雨峰林 + 灵湖画舫水墨兜底画（也供留影轩迎宾画复用）。
 * 在 (x, y, w, h) 矩形内作画，night ≥ 0.5 时转为星河夜航。
 */
function paintInkLake(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, night: boolean, seed = 200512): void {
  const rnd = lcg(seed)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  // 天
  const sky = ctx.createLinearGradient(0, y, 0, y + h * 0.75)
  if (night) {
    sky.addColorStop(0, '#141d38')
    sky.addColorStop(0.6, '#2c3a5e')
    sky.addColorStop(1, '#4a5878')
  } else {
    sky.addColorStop(0, '#e3e4d6')
    sky.addColorStop(0.55, '#ece8d6')
    sky.addColorStop(1, '#f2ead6')
  }
  ctx.fillStyle = sky
  ctx.fillRect(x, y, w, h)

  if (night) {
    ctx.fillStyle = 'rgba(255,240,200,0.85)'
    for (let i = 0; i < 70; i++) {
      const sx = x + rnd() * w
      const sy = y + rnd() * h * 0.4
      ctx.globalAlpha = 0.25 + rnd() * 0.6
      ctx.fillRect(sx, sy, 1.6, 1.6)
    }
    ctx.globalAlpha = 1
    ctx.beginPath()
    ctx.arc(x + w * 0.78, y + h * 0.14, w * 0.045, 0, Math.PI * 2)
    ctx.fillStyle = '#f4e8c4'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(x + w * 0.78 + w * 0.018, y + h * 0.14 - w * 0.012, w * 0.04, 0, Math.PI * 2)
    ctx.fillStyle = '#1c2745'
    ctx.fill()
  } else {
    ctx.beginPath()
    ctx.arc(x + w * 0.24, y + h * 0.16, w * 0.05, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(214,168,96,0.32)'
    ctx.fill()
  }

  // 三层喀斯特峰林（远淡近浓）
  const layers = night
    ? ['rgba(74,92,124,0.55)', 'rgba(52,68,98,0.72)', 'rgba(30,42,66,0.9)']
    : ['rgba(128,156,140,0.42)', 'rgba(98,130,112,0.6)', 'rgba(64,98,80,0.82)']
  for (let L = 0; L < 3; L++) {
    const base = y + h * (0.46 + L * 0.11)
    const amp = h * (0.3 - L * 0.06)
    ctx.beginPath()
    ctx.moveTo(x - 10, base + 40)
    ctx.lineTo(x - 10, base)
    let px = x - 20
    while (px < x + w + 20) {
      const pw = w * (0.1 + rnd() * 0.14)
      const ph = amp * (0.5 + rnd() * 0.8)
      ctx.bezierCurveTo(px + pw * 0.16, base - ph * 1.12, px + pw * 0.34, base - ph, px + pw * 0.5, base - ph)
      ctx.bezierCurveTo(px + pw * 0.66, base - ph, px + pw * 0.84, base - ph * 1.12, px + pw, base)
      px += pw * (0.82 + rnd() * 0.3)
    }
    ctx.lineTo(x + w + 10, base + 40)
    ctx.closePath()
    ctx.fillStyle = layers[L]
    ctx.fill()
    // 层间烟雨薄雾
    const mist = ctx.createLinearGradient(0, base - h * 0.05, 0, base + h * 0.06)
    mist.addColorStop(0, 'rgba(240,236,222,0)')
    mist.addColorStop(0.6, night ? 'rgba(120,134,164,0.24)' : 'rgba(240,236,222,0.4)')
    mist.addColorStop(1, 'rgba(240,236,222,0)')
    ctx.fillStyle = mist
    ctx.fillRect(x, base - h * 0.05, w, h * 0.11)
  }

  // 湖面
  const wy = y + h * 0.72
  const water = ctx.createLinearGradient(0, wy, 0, y + h)
  if (night) {
    water.addColorStop(0, '#2a3a58')
    water.addColorStop(1, '#17233c')
  } else {
    water.addColorStop(0, '#b9ccc2')
    water.addColorStop(1, '#8fb0a2')
  }
  ctx.fillStyle = water
  ctx.fillRect(x, wy, w, y + h - wy)

  // 金波
  ctx.lineWidth = Math.max(1, h * 0.004)
  for (let i = 0; i < 46; i++) {
    const ry = wy + rnd() * (y + h - wy)
    const rx = x + rnd() * w
    const rw = w * (0.03 + rnd() * 0.1)
    ctx.strokeStyle = night ? `rgba(232,196,120,${0.14 + rnd() * 0.3})` : `rgba(196,152,74,${0.12 + rnd() * 0.24})`
    ctx.beginPath()
    ctx.moveTo(rx, ry)
    ctx.lineTo(rx + rw, ry)
    ctx.stroke()
  }

  // 画舫：墨绿船身 + 黄瓦翘檐 + 朱柱灯笼
  const bx = x + w * 0.56
  const by = wy + (y + h - wy) * 0.34
  const bw = w * 0.3
  const bh = h * 0.05
  ctx.fillStyle = 'rgba(20,30,26,0.3)'
  ctx.beginPath()
  ctx.ellipse(bx, by + bh * 1.5, bw * 0.55, bh * 0.5, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(bx - bw * 0.5, by)
  ctx.quadraticCurveTo(bx - bw * 0.58, by + bh * 0.9, bx - bw * 0.34, by + bh)
  ctx.lineTo(bx + bw * 0.34, by + bh)
  ctx.quadraticCurveTo(bx + bw * 0.58, by + bh * 0.9, bx + bw * 0.5, by)
  ctx.closePath()
  ctx.fillStyle = '#2e4b3f'
  ctx.fill()
  ctx.fillStyle = '#914736'
  for (const px of [-0.3, -0.1, 0.1, 0.3]) ctx.fillRect(bx + bw * px - bw * 0.012, by - bh * 1.1, bw * 0.024, bh * 1.1)
  ctx.beginPath()
  ctx.moveTo(bx - bw * 0.46, by - bh * 1.05)
  ctx.quadraticCurveTo(bx - bw * 0.5, by - bh * 1.5, bx - bw * 0.42, by - bh * 1.62)
  ctx.quadraticCurveTo(bx, by - bh * 2.3, bx + bw * 0.42, by - bh * 1.62)
  ctx.quadraticCurveTo(bx + bw * 0.5, by - bh * 1.5, bx + bw * 0.46, by - bh * 1.05)
  ctx.closePath()
  ctx.fillStyle = '#d9a83c'
  ctx.fill()
  ctx.strokeStyle = '#8a6420'
  ctx.lineWidth = Math.max(1, h * 0.003)
  ctx.stroke()
  for (const px of [-0.4, 0.4]) {
    const lx = bx + bw * px
    const ly = by - bh * 0.7
    if (night) {
      const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, bh * 1.6)
      glow.addColorStop(0, 'rgba(255,196,110,0.5)')
      glow.addColorStop(1, 'rgba(255,196,110,0)')
      ctx.fillStyle = glow
      ctx.fillRect(lx - bh * 1.6, ly - bh * 1.6, bh * 3.2, bh * 3.2)
    }
    ctx.beginPath()
    ctx.ellipse(lx, ly, bh * 0.28, bh * 0.36, 0, 0, Math.PI * 2)
    ctx.fillStyle = '#cf3a2b'
    ctx.fill()
  }
  ctx.restore()
}

/** 中式回纹角花。 */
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
  ctx.lineWidth = 2.2
  ctx.beginPath()
  ctx.moveTo(11, s * 0.85)
  ctx.lineTo(11, 11)
  ctx.lineTo(s * 0.85, 11)
  ctx.lineTo(s * 0.85, s * 0.55)
  ctx.lineTo(s * 0.45, s * 0.55)
  ctx.lineTo(s * 0.45, s * 0.32)
  ctx.lineTo(s * 0.66, s * 0.32)
  ctx.stroke()
  ctx.fillStyle = color
  ctx.fillRect(s * 0.6, s * 0.68, 5, 5)
  ctx.restore()
}

/** 右上角宣纸朱边竖排签（清风画舫 / 鎏金御舟 / 星河龙舫）。 */
function drawTierSlip(ctx: CanvasRenderingContext2D, tierName: string): void {
  const chars = tierName.slice(0, 5)
  const sw = 46
  const sh = chars.length * 30 + 26
  const sx = PX + PW - sw - 20
  const sy = PY + 20
  ctx.save()
  ctx.fillStyle = 'rgba(247,241,229,0.94)'
  ctx.fillRect(sx, sy, sw, sh)
  ctx.strokeStyle = CRIMSON
  ctx.lineWidth = 2
  ctx.strokeRect(sx, sy, sw, sh)
  ctx.strokeStyle = 'rgba(176,44,40,0.4)'
  ctx.lineWidth = 1
  ctx.strokeRect(sx + 4, sy + 4, sw - 8, sh - 8)
  ctx.fillStyle = CRIMSON
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 23px ${SERIF}`
  for (let i = 0; i < chars.length; i++) ctx.fillText(chars[i], sx + sw / 2, sy + 26 + i * 30)
  ctx.restore()
}

const RARITY_LABEL: Readonly<Record<CruisePostcardMeta['encounterRarity'], string>> = {
  UR: '御赐', SSR: '珍稀', R: '雅遇', N: '清游',
}

/** 传统印章式稀有度印块（方印、双边框、微倾角，无渐变胶囊）。 */
function drawRaritySeal(ctx: CanvasRenderingContext2D, x: number, y: number, rarity: CruisePostcardMeta['encounterRarity']): void {
  const s = 78
  ctx.save()
  ctx.translate(x + s / 2, y + s / 2)
  ctx.rotate((-2.5 * Math.PI) / 180)
  const filled = rarity === 'UR' || rarity === 'SSR'
  const main = rarity === 'UR' ? '#a8781f' : rarity === 'N' ? MUTED : CRIMSON
  const text = filled ? '#f7f1e5' : main
  if (filled) {
    ctx.fillStyle = main
    ctx.fillRect(-s / 2, -s / 2, s, s)
  }
  ctx.strokeStyle = main
  ctx.lineWidth = 3
  ctx.strokeRect(-s / 2, -s / 2, s, s)
  ctx.lineWidth = 1.2
  ctx.globalAlpha = 0.75
  ctx.strokeRect(-s / 2 + 6, -s / 2 + 6, s - 12, s - 12)
  ctx.globalAlpha = 1
  ctx.fillStyle = text
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 ${rarity === 'SSR' ? 22 : 26}px ${LATIN}`
  ctx.fillText(rarity, 0, -13)
  ctx.font = `700 19px ${SERIF}`
  ctx.fillText(RARITY_LABEL[rarity], 0, 17)
  if (filled) {
    const rnd = lcg(644088)
    ctx.fillStyle = 'rgba(247,241,229,0.3)'
    for (let i = 0; i < 46; i++) ctx.fillRect((rnd() - 0.5) * s, (rnd() - 0.5) * s, 1.8, 1.8)
  }
  ctx.restore()
}

/** 右下手工斑驳朱红圆印「兴安笑满天 · 灵湖御印」，-9° 倾角。 */
function drawLakeStamp(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, nightLabel: string): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-9 * Math.PI) / 180)
  const red = 'rgba(182,42,38,0.88)'
  const redSoft = 'rgba(182,42,38,0.7)'
  const teeth = 40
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
  ctx.lineWidth = 2.4
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, radius - 16, 0, Math.PI * 2)
  ctx.lineWidth = 1.3
  ctx.strokeStyle = redSoft
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = red
  ctx.font = `700 16px ${SERIF}`
  ctx.fillText('兴安笑满天', 0, -28)
  ctx.font = `700 25px ${SERIF}`
  ctx.fillText('灵湖御印', 0, 0)
  const now = new Date()
  ctx.fillStyle = redSoft
  ctx.font = `600 13px ${SANS}`
  ctx.fillText(`${now.getFullYear()}·${String(now.getMonth() + 1).padStart(2, '0')} ${nightLabel}`, 0, 28)
  const rnd = lcg(6440912)
  ctx.fillStyle = 'rgba(246,239,224,0.42)'
  for (let i = 0; i < 170; i++) {
    const ang = rnd() * Math.PI * 2
    const rr = Math.sqrt(rnd()) * radius
    ctx.fillRect(Math.cos(ang) * rr, Math.sin(ang) * rr, 2.2, 2.2)
  }
  ctx.restore()
}

/** 居中裁切绘制源画布到目标矩形；源缺失 / 零尺寸时绘水墨兜底。 */
function drawPhoto(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement | null, x: number, y: number, w: number, h: number, night: boolean): void {
  const sw = source?.width ?? 0
  const sh = source?.height ?? 0
  if (!source || sw <= 0 || sh <= 0) {
    paintInkLake(ctx, x, y, w, h, night)
    return
  }
  const targetAr = w / h
  const srcAr = sw / sh
  let sx = 0, sy = 0, cw = sw, ch = sh
  if (srcAr > targetAr) {
    cw = Math.round(sh * targetAr)
    sx = Math.round((sw - cw) / 2)
  } else {
    ch = Math.round(sw / targetAr)
    sy = Math.round((sh - ch) / 2)
  }
  ctx.drawImage(source, sx, sy, cw, ch, x, y, w, h)
}

export function renderCruisePostcard(sourceCanvas: HTMLCanvasElement | null, meta: CruisePostcardMeta): CruisePostcardResult {
  const serial = nextBoatSerial()
  const fallback: CruisePostcardResult = { dataUrl: '', serial, download() {} }
  if (typeof document === 'undefined') return fallback
  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const ctx = out.getContext('2d')
  if (!ctx) return fallback

  const night = meta.night >= 0.5
  const nightLabel = night ? '星河夜航' : '烟雨昼游'
  const accent = hex(meta.accentHex)
  const gilded = meta.tier !== 'standard'

  // 宣纸底 + 纸纤肌理
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, W, H)
  paintPaperGrain(ctx)

  // 上半部实景 / 水墨兜底
  drawPhoto(ctx, sourceCanvas, PX, PY, PW, PH, night)

  // 克制四角暗角
  const vig = ctx.createRadialGradient(PX + PW / 2, PY + PH * 0.46, PW * 0.36, PX + PW / 2, PY + PH * 0.5, PH * 0.74)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, night ? 'rgba(8,12,26,0.3)' : 'rgba(24,20,12,0.24)')
  ctx.fillStyle = vig
  ctx.fillRect(PX, PY, PW, PH)

  // 底部柔和渐变衬底 + 题款（大字 + 深墨柔影，亮水边亦清晰锐利）
  const scrim = ctx.createLinearGradient(0, PY + PH - 186, 0, PY + PH)
  scrim.addColorStop(0, 'rgba(10,14,26,0)')
  scrim.addColorStop(0.55, 'rgba(10,14,26,0.46)')
  scrim.addColorStop(1, 'rgba(10,14,26,0.82)')
  ctx.fillStyle = scrim
  ctx.fillRect(PX, PY + PH - 186, PW, 186)
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.shadowColor = 'rgba(10,12,20,0.7)'
  ctx.shadowBlur = 8
  ctx.shadowOffsetY = 2
  ctx.fillStyle = '#fff6e4'
  ctx.font = `700 28px ${SERIF}`
  ctx.fillText('兴安笑满天 · 灵湖御舟游记', PX + 38, PY + PH - 70)
  ctx.fillStyle = '#e4dacc'
  ctx.font = `400 20px ${SANS}`
  ctx.fillText(`${meta.tierName} · ${nightLabel} · 桂林兴安灵湖`, PX + 38, PY + PH - 36)
  ctx.restore()

  // 黄铜细双层线框；royal / celestial 加双层鎏金回纹角花
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 2.4
  ctx.strokeRect(PX, PY, PW, PH)
  ctx.strokeStyle = BRASS_SOFT
  ctx.lineWidth = 1.1
  ctx.strokeRect(PX + 7, PY + 7, PW - 14, PH - 14)
  if (gilded) {
    const gold = meta.tier === 'celestial' ? '#dfb254' : '#c29338'
    const cs = 58
    const corners: [number, number, number, number][] = [
      [PX + 14, PY + 14, 1, 1], [PX + PW - 14, PY + 14, -1, 1],
      [PX + 14, PY + PH - 14, 1, -1], [PX + PW - 14, PY + PH - 14, -1, -1],
    ]
    for (const [cx, cy, fx, fy] of corners) drawMeanderCorner(ctx, cx, cy, cs, fx, fy, gold)
    ctx.save()
    ctx.globalAlpha = 0.55
    for (const [cx, cy, fx, fy] of corners) drawMeanderCorner(ctx, cx + 16 * fx, cy + 16 * fy, cs * 0.55, fx, fy, gold)
    ctx.restore()
  }

  // 右上宣纸朱边竖排签
  drawTierSlip(ctx, meta.tierName)

  // 撕票虚线 + 两侧半圆缺口
  ctx.strokeStyle = '#c0b4a4'
  ctx.lineWidth = 2
  ctx.setLineDash([7, 9])
  ctx.beginPath()
  ctx.moveTo(PX + 12, DIV_Y)
  ctx.lineTo(W - PX - 12, DIV_Y)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = '#14161c'
  ctx.beginPath()
  ctx.arc(0, DIV_Y, 22, 0, Math.PI * 2)
  ctx.arc(W, DIV_Y, 22, 0, Math.PI * 2)
  ctx.fill()

  // 下半部票面：奇遇大标 + 稀有度印块
  const ty = DIV_Y + 74
  ctx.fillStyle = INK
  ctx.font = `700 46px ${SERIF}`
  ctx.fillText(meta.encounterName, PX, ty)
  const titleW = ctx.measureText(meta.encounterName).width
  drawRaritySeal(ctx, Math.min(PX + titleW + 30, W - PX - 200), ty - 52, meta.encounterRarity)

  // 诗句
  ctx.fillStyle = INK
  ctx.globalAlpha = 0.86
  ctx.font = `400 24px ${SERIF}`
  ctx.fillText(`「${meta.poem}」`, PX, ty + 50)
  ctx.globalAlpha = 1

  // 分隔线 + 三行结构化记事
  const my = ty + 86
  ctx.strokeStyle = BRASS_SOFT
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(PX, my)
  ctx.lineTo(PX + 560, my)
  ctx.stroke()
  const rows: [string, string, string][] = [
    ['航主官印', `${meta.rankTitle} · ${meta.tierName}`, INK],
    ['同舟记事', `同舟 ${meta.crewCount} 人 · 放灯 ${meta.lanterns} 盏 · 礼花 ${meta.salvos} 响`, MUTED],
    ['船票编号', `BOAT NO.${serial}`, accent],
  ]
  for (let i = 0; i < rows.length; i++) {
    const [k, v, vc] = rows[i]
    const ry = my + 38 + i * 42
    ctx.fillStyle = MUTED
    ctx.font = `700 17px ${SANS}`
    ctx.fillText(k, PX, ry)
    ctx.fillStyle = vc
    ctx.font = `400 18px ${i === 2 ? LATIN : SANS}`
    ctx.fillText(v, PX + 96, ry)
  }

  // 右下斑驳朱红圆印
  drawLakeStamp(ctx, W - PX - 96, my + 92, 78, nightLabel)

  // 外框 + 典雅淡金细内框 + 页脚
  ctx.strokeStyle = '#d6cab8'
  ctx.lineWidth = 2
  ctx.strokeRect(14, 14, W - 28, H - 28)
  ctx.strokeStyle = 'rgba(207,161,74,0.5)'
  ctx.lineWidth = 1.2
  ctx.strokeRect(21, 21, W - 42, H - 42)
  ctx.fillStyle = MUTED
  ctx.font = `600 13px ${LATIN}`
  ctx.fillText('MERRYLAND · GUILIN — LINGHU ROYAL CRUISE', PX, H - 40)
  ctx.textAlign = 'right'
  const now = new Date()
  ctx.font = `400 13px ${SANS}`
  ctx.fillText(`${now.getFullYear()}·${String(now.getMonth() + 1).padStart(2, '0')}·${String(now.getDate()).padStart(2, '0')} 泛舟留念`, W - PX, H - 40)

  let dataUrl = ''
  try {
    dataUrl = out.toDataURL('image/png')
  } catch {
    // 画布被污染等异常：保留编号，图片留空
  }
  return {
    dataUrl,
    serial,
    download() {
      if (!dataUrl || typeof document === 'undefined') return
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = `兴安笑满天-灵湖画舫-${serial}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
    },
  }
}

/** 迷你朱红圆印（留影轩画框右下）。 */
function drawMiniSeal(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-9 * Math.PI) / 180)
  const red = 'rgba(182,42,38,0.88)'
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.strokeStyle = red
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, r - 4, 0, Math.PI * 2)
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = red
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 12px ${SERIF}`
  ctx.fillText('灵湖', 0, -7)
  ctx.fillText('御印', 0, 7)
  const rnd = lcg(6440913)
  ctx.fillStyle = 'rgba(246,239,224,0.4)'
  for (let i = 0; i < 34; i++) {
    const a = rnd() * Math.PI * 2
    const rr = Math.sqrt(rnd()) * r
    ctx.fillRect(Math.cos(a) * rr, Math.sin(a) * rr, 1.4, 1.4)
  }
  ctx.restore()
}

/** 按可用宽度截断加省略号。 */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text
  let t = text
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1)
  return `${t}…`
}

/**
 * 岸上「诗笺留影轩」512×384 画框 CanvasTexture。
 * meta 为 null：宋韵水墨迎宾画；非 null：实景大片裱进宣纸金边画框 + 奇遇名 / 诗句 / 迷你朱印。
 */
export function paintPavilionFrame(target: HTMLCanvasElement, sourceCanvas: HTMLCanvasElement | null, meta: CruisePostcardMeta | null): void {
  const ctx = target.getContext('2d')
  if (!ctx) return
  const w = target.width || 512
  const h = target.height || 384
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, w, h)
  ctx.scale(w / 512, h / 384)

  if (!meta) {
    // 迎宾水墨：淡雅青绿峰林 + 墨绿黄瓦画舫 + 湖面金波
    paintInkLake(ctx, 0, 0, 512, 384, false, 6440921)
    ctx.fillStyle = 'rgba(246,239,224,0.1)'
    ctx.fillRect(0, 0, 512, 384)
    // 竖排题签（右起两列）
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const slip = (sx: number, chars: string, size: number, color: string) => {
      const sh = chars.length * (size + 6) + 18
      ctx.fillStyle = 'rgba(247,241,229,0.9)'
      ctx.fillRect(sx - size * 0.75, 22, size * 1.5, sh)
      ctx.strokeStyle = 'rgba(176,44,40,0.75)'
      ctx.lineWidth = 1.6
      ctx.strokeRect(sx - size * 0.75, 22, size * 1.5, sh)
      ctx.fillStyle = color
      ctx.font = `700 ${size}px ${SERIF}`
      for (let i = 0; i < chars.length; i++) ctx.fillText(chars[i], sx, 22 + 16 + i * (size + 6))
    }
    slip(468, '灵湖画舫', 24, '#22304c')
    slip(428, '湖心留影', 17, CRIMSON)
    // 细黄铜内框
    ctx.strokeStyle = 'rgba(170,122,42,0.8)'
    ctx.lineWidth = 3
    ctx.strokeRect(4, 4, 504, 376)
    ctx.restore()
    return
  }

  // 宣纸底 + 金边裱框
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, 512, 384)
  const rnd = lcg(6440922)
  ctx.lineWidth = 0.6
  for (let i = 0; i < 420; i++) {
    const fx = rnd() * 512
    const fy = rnd() * 384
    const a = rnd() * Math.PI
    const len = 2 + rnd() * 4
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(255,252,242,0.07)' : 'rgba(122,102,70,0.05)'
    ctx.beginPath()
    ctx.moveTo(fx, fy)
    ctx.lineTo(fx + Math.cos(a) * len, fy + Math.sin(a) * len)
    ctx.stroke()
  }
  const ix = 20
  const iy = 18
  const iw = 512 - ix * 2
  const ih = 384 - iy - 74
  drawPhoto(ctx, sourceCanvas, ix, iy, iw, ih, meta.night >= 0.5)
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 2.4
  ctx.strokeRect(ix, iy, iw, ih)
  ctx.strokeStyle = BRASS_SOFT
  ctx.lineWidth = 1
  ctx.strokeRect(ix - 5, iy - 5, iw + 10, ih + 10)
  ctx.strokeStyle = 'rgba(170,122,42,0.7)'
  ctx.lineWidth = 2
  ctx.strokeRect(3, 3, 506, 378)

  // 左下：奇遇名 + 诗句
  const by = iy + ih
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = INK
  ctx.font = `700 23px ${SERIF}`
  ctx.fillText(fitText(ctx, meta.encounterName, 330), ix, by + 34)
  ctx.fillStyle = MUTED
  ctx.font = `400 14px ${SERIF}`
  ctx.fillText(fitText(ctx, `「${meta.poem}」`, 344), ix, by + 58)
  ctx.fillStyle = CRIMSON
  ctx.font = `700 12px ${LATIN}`
  ctx.fillText(meta.encounterRarity, ix + 344, by + 34)

  // 右下迷你朱印
  drawMiniSeal(ctx, 512 - 52, by + 36, 26)
  ctx.restore()
}