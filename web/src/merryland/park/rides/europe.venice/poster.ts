/**
 * 威尼斯秘殿 · 典藏鉴赏海报（europe.venice）。
 *
 * 纯浏览器 2D Canvas，0 WebGL DrawCall：1080×1920 高定竖屏，
 * 威尼斯文艺复兴手工铜版画展签 × 高定博物馆典藏卡版式。
 * 上半幅实时 3D 画面中心裁切（读取失败优雅绘制星夜拱门兜底，永不黑屏），
 * 下半幅阿马尔菲棉纸典藏签：衬线藏品名 + 意大利语副名 + 黄铜细线工艺规格表 +
 * 朱砂落款方印 + 手工火漆稀有度蜡印（-8°）+ 烫金细标。
 */
import { VENICE_PALETTE } from './shaders.ts'

export interface VenicePosterMeta {
  artifactName: string
  italName: string
  rarity: 'R' | 'SR' | 'SSR' | 'UR'
  seriesLabel: string
  finishName: string
  crestName: string
  serial: string
  inscription?: string
  score: number
  lore: string
  isPerfect?: boolean
  vipTitle?: string
}

export interface VenicePosterResult {
  dataUrl: string
  filename: string
  download(): void
}

const W = 1080
const H = 1920
const IMG_H = 1268
const M = 84
const SERIF = '"Songti SC", "Noto Serif SC", "STSong", Georgia, "Times New Roman", serif'
const ITAL = 'Georgia, "Times New Roman", "Songti SC", serif'

const P = VENICE_PALETTE

interface SealStyle {
  base: string
  dark: string
  text: string
  label: string
  stars: boolean
}

const SEALS: Record<VenicePosterMeta['rarity'], SealStyle> = {
  R: { base: '#8c6a3f', dark: '#574023', text: '#f3e2c2', label: '典雅', stars: false },
  SR: { base: '#1e4f8f', dark: '#122f5a', text: '#dceafc', label: '珍藏', stars: false },
  SSR: { base: '#a3242b', dark: '#651016', text: '#ffe9a8', label: '传说', stars: false },
  UR: { base: '#16255e', dark: '#0a1238', text: '#ffe9a8', label: '神话', stars: true },
}

/** 确定性 PRNG：纸纹 / 蜡印斑驳可复现，不触碰模拟随机流。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, maxW: number, base: number, family: string, style = ''): number {
  let size = base
  while (size > 18) {
    ctx.font = `${style ? style + ' ' : ''}${size}px ${family}`
    if (ctx.measureText(text).width <= maxW) break
    size -= 2
  }
  return size
}

/** 手工字距细字（铜版画展签感）。 */
function drawSpaced(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, spacing: number): void {
  const chars = [...text]
  let total = 0
  for (const ch of chars) total += ctx.measureText(ch).width + spacing
  total -= spacing
  let x = cx - total / 2
  const prevAlign = ctx.textAlign
  ctx.textAlign = 'left'
  for (const ch of chars) {
    ctx.fillText(ch, x, y)
    x += ctx.measureText(ch).width + spacing
  }
  ctx.textAlign = prevAlign
}

/** 兜底背景：威尼斯星夜拱门 + 运河金波（纯矢量，永不黑屏）。 */
function drawFallbackScene(ctx: CanvasRenderingContext2D): void {
  const rand = mulberry32(0x7e11ce)
  const sky = ctx.createLinearGradient(0, 0, 0, IMG_H)
  sky.addColorStop(0, P.nightDeep)
  sky.addColorStop(0.62, P.nightMid)
  sky.addColorStop(1, '#2a3a66')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, IMG_H)

  // 星与月
  for (let i = 0; i < 130; i++) {
    const x = rand() * W
    const y = rand() * IMG_H * 0.55
    const r = 0.6 + rand() * 1.7
    ctx.fillStyle = `rgba(255, 241, 184, ${0.25 + rand() * 0.6})`
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  const moon = ctx.createRadialGradient(830, 210, 8, 830, 210, 130)
  moon.addColorStop(0, 'rgba(255, 241, 184, 0.95)')
  moon.addColorStop(0.28, 'rgba(255, 231, 168, 0.5)')
  moon.addColorStop(1, 'rgba(255, 231, 168, 0)')
  ctx.fillStyle = moon
  ctx.fillRect(660, 40, 340, 340)
  ctx.fillStyle = P.goldHi
  ctx.beginPath()
  ctx.arc(830, 210, 42, 0, Math.PI * 2)
  ctx.fill()

  // 三联拱廊剪影（奶油白石 + 珊瑚石）
  const baseY = IMG_H * 0.82
  const arches: Array<[number, number, number]> = [
    [140, 190, 330],
    [540, 260, 470],
    [940, 190, 330],
  ]
  for (const [cx, hw, ah] of arches) {
    ctx.fillStyle = P.stoneCoral
    ctx.fillRect(cx - hw - 26, baseY - ah, 26, ah)
    ctx.fillRect(cx + hw, baseY - ah, 26, ah)
    ctx.fillStyle = P.stoneCream
    ctx.beginPath()
    ctx.moveTo(cx - hw - 26, baseY - ah)
    ctx.lineTo(cx - hw - 26, baseY - ah - 40)
    ctx.lineTo(cx + hw + 26, baseY - ah - 40)
    ctx.lineTo(cx + hw + 26, baseY - ah)
    ctx.closePath()
    ctx.fill()
    // 拱洞（夜空透出）
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(cx - hw, baseY)
    ctx.lineTo(cx - hw, baseY - ah + hw)
    ctx.arc(cx, baseY - ah + hw, hw, Math.PI, 0)
    ctx.lineTo(cx + hw, baseY)
    ctx.closePath()
    ctx.clip()
    const inner = ctx.createLinearGradient(0, baseY - ah, 0, baseY)
    inner.addColorStop(0, '#0d1530')
    inner.addColorStop(1, '#1c2b55')
    ctx.fillStyle = inner
    ctx.fillRect(cx - hw, baseY - ah - 40, hw * 2, ah + 40)
    // 洞内暖灯
    const lamp = ctx.createRadialGradient(cx, baseY - ah * 0.45, 4, cx, baseY - ah * 0.45, hw * 0.9)
    lamp.addColorStop(0, 'rgba(255, 231, 168, 0.8)')
    lamp.addColorStop(1, 'rgba(255, 155, 61, 0)')
    ctx.fillStyle = lamp
    ctx.fillRect(cx - hw, baseY - ah, hw * 2, ah)
    ctx.restore()
    // 拱券描金
    ctx.strokeStyle = 'rgba(232, 184, 75, 0.85)'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(cx, baseY - ah + hw, hw, Math.PI, 0)
    ctx.stroke()
  }

  // 运河与金波
  const water = ctx.createLinearGradient(0, baseY, 0, IMG_H)
  water.addColorStop(0, '#123049')
  water.addColorStop(1, P.nightDeep)
  ctx.fillStyle = water
  ctx.fillRect(0, baseY, W, IMG_H - baseY)
  for (let i = 0; i < 90; i++) {
    const y = baseY + rand() * (IMG_H - baseY)
    const x = rand() * W
    const len = 20 + rand() * 120
    ctx.strokeStyle = `rgba(255, 241, 184, ${0.08 + rand() * 0.3})`
    ctx.lineWidth = 1 + rand() * 2
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + len, y)
    ctx.stroke()
  }
  // 贡多拉剪影
  ctx.fillStyle = '#0a0f22'
  ctx.beginPath()
  ctx.moveTo(300, baseY + 96)
  ctx.quadraticCurveTo(430, baseY + 128, 560, baseY + 96)
  ctx.quadraticCurveTo(540, baseY + 116, 430, baseY + 120)
  ctx.quadraticCurveTo(330, baseY + 116, 300, baseY + 96)
  ctx.closePath()
  ctx.fill()
}

/** 上半幅：实时 WebGL 中心裁切；失败 / 全黑 → 兜底星夜拱门。 */
function drawHeroImage(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement | null): void {
  let drawn = false
  if (src && src.width > 0 && src.height > 0) {
    try {
      const scale = Math.max(W / src.width, IMG_H / src.height)
      const dw = src.width * scale
      const dh = src.height * scale
      ctx.drawImage(src, (W - dw) / 2, (IMG_H - dh) / 2, dw, dh)
      // 采样防黑屏（preserveDrawingBuffer=false 时可能读到空缓冲）
      const pts: Array<[number, number]> = [
        [W * 0.5, IMG_H * 0.4], [W * 0.3, IMG_H * 0.3], [W * 0.7, IMG_H * 0.35],
        [W * 0.4, IMG_H * 0.6], [W * 0.6, IMG_H * 0.65], [W * 0.5, IMG_H * 0.8],
      ]
      let lit = 0
      for (const [x, y] of pts) {
        const d = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data
        if (d[0] + d[1] + d[2] > 24) lit++
      }
      drawn = lit >= 2
    } catch {
      drawn = false
    }
  }
  if (!drawn) drawFallbackScene(ctx)

  // 底部极克制压暗，托住蜡印与纸签交界
  const scrim = ctx.createLinearGradient(0, IMG_H - 170, 0, IMG_H)
  scrim.addColorStop(0, 'rgba(10, 14, 32, 0)')
  scrim.addColorStop(1, 'rgba(10, 14, 32, 0.34)')
  ctx.fillStyle = scrim
  ctx.fillRect(0, IMG_H - 170, W, 170)
}

/** 双细金铜版画内框 + 四角巴洛克菱形角花（crisp vector）。 */
function drawEngravingFrame(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = 'rgba(232, 184, 75, 0.9)'
  ctx.lineWidth = 2.5
  ctx.strokeRect(24, 24, W - 48, IMG_H - 48)
  ctx.strokeStyle = 'rgba(255, 241, 184, 0.55)'
  ctx.lineWidth = 1
  ctx.strokeRect(36, 36, W - 72, IMG_H - 72)

  const corners: Array<[number, number, number, number]> = [
    [24, 24, 1, 1], [W - 24, 24, -1, 1], [24, IMG_H - 24, 1, -1], [W - 24, IMG_H - 24, -1, -1],
  ]
  for (const [x, y, sx, sy] of corners) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(sx, sy)
    ctx.fillStyle = P.goldBaroque
    ctx.beginPath()
    ctx.moveTo(10, 10)
    ctx.lineTo(34, 22)
    ctx.lineTo(22, 34)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 241, 184, 0.9)'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(44, 12)
    ctx.lineTo(76, 12)
    ctx.moveTo(12, 44)
    ctx.lineTo(12, 76)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(52, 20)
    ctx.lineTo(60, 28)
    ctx.lineTo(52, 36)
    ctx.lineTo(44, 28)
    ctx.closePath()
    ctx.stroke()
    ctx.restore()
  }
}

/** 手工火漆蜡印：双环锯齿 + 稀有度标志 + 斑驳肌理，倾角 -8°。 */
function drawWaxSeal(ctx: CanvasRenderingContext2D, rarity: VenicePosterMeta['rarity']): void {
  const s = SEALS[rarity]
  const rand = mulberry32(0x5ea1 + rarity.charCodeAt(0))
  const R = 108
  ctx.save()
  ctx.translate(884, IMG_H)
  ctx.rotate((-8 * Math.PI) / 180)

  // 蜡体投影
  ctx.fillStyle = 'rgba(10, 10, 18, 0.3)'
  ctx.beginPath()
  ctx.arc(5, 9, R + 4, 0, Math.PI * 2)
  ctx.fill()

  // 不规则锯齿蜡缘
  ctx.beginPath()
  for (let i = 0; i <= 128; i++) {
    const a = (i / 128) * Math.PI * 2
    const r = R * (1 + 0.05 * Math.sin(a * 17) + 0.025 * Math.sin(a * 7 + 1.3) + 0.015 * Math.sin(a * 31 + 4))
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  const wax = ctx.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.1, 0, 0, R * 1.1)
  wax.addColorStop(0, s.base)
  wax.addColorStop(0.75, s.base)
  wax.addColorStop(1, s.dark)
  ctx.fillStyle = wax
  ctx.fill()

  // 斑驳肌理（裁剪进蜡体）
  ctx.save()
  ctx.clip()
  for (let i = 0; i < 150; i++) {
    const a = rand() * Math.PI * 2
    const r = Math.sqrt(rand()) * R
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.08)'
    ctx.beginPath()
    ctx.arc(Math.cos(a) * r, Math.sin(a) * r, 0.8 + rand() * 2.6, 0, Math.PI * 2)
    ctx.fill()
  }
  // 顶部蜡光
  const sheen = ctx.createLinearGradient(-R, -R, R * 0.4, R * 0.4)
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)')
  sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = sheen
  ctx.fillRect(-R, -R, R * 2, R * 2)
  ctx.restore()

  // 双环锯齿压印
  ctx.strokeStyle = s.text
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.arc(0, 0, R * 0.8, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 1.4
  ctx.beginPath()
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * Math.PI * 2
    const r = R * (0.72 + 0.018 * Math.sin(a * 24))
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.stroke()

  // 稀有度标志
  ctx.fillStyle = s.text
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `bold 64px ${ITAL}`
  ctx.fillText(rarity, 0, -16)
  ctx.font = `26px ${SERIF}`
  drawSpaced(ctx, s.label, 0, 36, 8)
  if (s.stars) {
    // UR 皇家金星环
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.3
      const x = Math.cos(a) * R * 0.58
      const y = Math.sin(a) * R * 0.58
      ctx.beginPath()
      for (let k = 0; k < 8; k++) {
        const aa = (k / 8) * Math.PI * 2
        const rr = k % 2 === 0 ? 6 : 2.4
        const px = x + Math.cos(aa) * rr
        const py = y + Math.sin(aa) * rr
        if (k === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
      ctx.fill()
    }
  }
  ctx.restore()
}

/** 朱砂落款小方印：4 字 2×2 + 「监造」小注。 */
function drawInscriptionSeal(ctx: CanvasRenderingContext2D, text: string): void {
  const chars = [...text].slice(0, 4)
  const size = 92
  const x = 900
  const y = 1398
  ctx.save()
  ctx.translate(x + size / 2, y + size / 2)
  ctx.rotate((2.5 * Math.PI) / 180)
  ctx.fillStyle = '#b03a2e'
  ctx.fillRect(-size / 2, -size / 2, size, size)
  ctx.strokeStyle = 'rgba(255, 240, 225, 0.85)'
  ctx.lineWidth = 2
  ctx.strokeRect(-size / 2 + 5, -size / 2 + 5, size - 10, size - 10)
  ctx.fillStyle = '#fff0e1'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `bold 34px ${SERIF}`
  const half = size / 4
  const slots: Array<[number, number]> = [[half, -half], [-half, -half], [half, half], [-half, half]]
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], slots[i][0], slots[i][1])
  }
  ctx.restore()
  ctx.fillStyle = '#8a5a38'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.font = `20px ${SERIF}`
  ctx.fillText('监造', x + size / 2, y + size + 28)
}

/** 下半幅阿马尔菲棉纸典藏签。 */
function drawPaperLabel(ctx: CanvasRenderingContext2D, meta: VenicePosterMeta): void {
  const rand = mulberry32(0xc077a)
  ctx.fillStyle = P.paperAmalfi
  ctx.fillRect(0, IMG_H, W, H - IMG_H)
  // 棉纸纤维肌理
  for (let i = 0; i < 900; i++) {
    const x = rand() * W
    const y = IMG_H + rand() * (H - IMG_H)
    ctx.fillStyle = rand() > 0.5 ? 'rgba(138, 106, 64, 0.045)' : 'rgba(255, 255, 255, 0.06)'
    ctx.fillRect(x, y, 1 + rand() * 2.4, 1 + rand() * 1.4)
  }
  // 纸签顶沿细金线
  ctx.fillStyle = 'rgba(232, 184, 75, 0.7)'
  ctx.fillRect(0, IMG_H, W, 3)

  ctx.textBaseline = 'alphabetic'
  const hasSeal = !!meta.inscription && [...meta.inscription].length > 0
  const nameMaxW = hasSeal ? 760 : W - M * 2

  // 系列眉题与 VIP 头衔（加大对比度，弹窗缩略图依然锐利清晰）
  ctx.fillStyle = '#7c5a24'
  ctx.textAlign = 'left'
  ctx.font = `bold 28px ${SERIF}`
  drawSpacedLeft(ctx, meta.seriesLabel, M, 1334, 6)

  let nameY = 1446
  if (meta.vipTitle) {
    ctx.fillStyle = '#8f6420'
    ctx.font = `italic bold 28px ${ITAL}`
    ctx.fillText(meta.vipTitle, M, 1380)
  }

  // 藏品名（大号典雅衬线）+ 意大利语副名
  ctx.fillStyle = '#181410'
  const nameSize = fitFont(ctx, meta.artifactName, nameMaxW, 84, SERIF)
  ctx.font = `bold ${nameSize}px ${SERIF}`
  ctx.fillText(meta.artifactName, M, nameY)
  ctx.fillStyle = '#5e1d22'
  const italSize = fitFont(ctx, meta.italName, nameMaxW, 40, ITAL, 'italic')
  ctx.font = `italic ${italSize}px ${ITAL}`
  ctx.fillText(meta.italName, M, nameY + 56)

  if (hasSeal) drawInscriptionSeal(ctx, meta.inscription as string)

  // 黄铜细线分隔
  ctx.fillStyle = 'rgba(176, 141, 63, 0.72)'
  ctx.fillRect(M, 1532, W - M * 2, 2)

  // 工艺规格横排细表（放大至 26/36px 告别蚂蚁字）
  const cols: Array<[string, string]> = [
    ['工艺镀层', meta.finishName],
    ['羽冠配饰', meta.crestName],
    ['藏品编号', meta.serial],
    ['典藏分', String(meta.score)],
  ]
  const colW = (W - M * 2) / 4
  for (let i = 0; i < cols.length; i++) {
    const x = M + colW * i
    if (i > 0) {
      ctx.fillStyle = 'rgba(176, 141, 63, 0.5)'
      ctx.fillRect(x - 14, 1562, 1.5, 72)
    }
    ctx.textAlign = 'left'
    ctx.fillStyle = '#7c5a24'
    ctx.font = `bold 25px ${SERIF}`
    drawSpacedLeft(ctx, cols[i][0], x, 1584, 3)
    ctx.fillStyle = '#181410'
    const vSize = fitFont(ctx, cols[i][1], colW - 26, 35, SERIF)
    ctx.font = `bold ${vSize}px ${SERIF}`
    ctx.fillText(cols[i][1], x, 1632)
  }

  // 完美吹制金徽
  let loreY = 1718
  if (meta.isPerfect) {
    ctx.fillStyle = '#8f6420'
    ctx.beginPath()
    const cx = M + 12
    const cy = 1678
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2
      const r = k % 2 === 0 ? 11 : 4.6
      const px = cx + Math.cos(a) * r
      const py = cy + Math.sin(a) * r
      if (k === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fill()
    ctx.font = `bold 27px ${SERIF}`
    ctx.fillText('完美吹制 · 窑火无瑕', M + 34, 1687)
    loreY = 1746
  }

  // 工艺典故一句话（30px 深墨褐高对比）
  ctx.fillStyle = '#3d3022'
  ctx.font = `30px ${SERIF}`
  const loreLines = wrapText(ctx, meta.lore, W - M * 2, 2)
  for (let i = 0; i < loreLines.length; i++) {
    ctx.fillText(loreLines[i], M, loreY + i * 40)
  }

  // 底部烫金细标
  ctx.fillStyle = 'rgba(176, 141, 63, 0.65)'
  ctx.fillRect(M, 1824, W - M * 2, 1.5)
  ctx.fillStyle = '#7c5a24'
  ctx.textAlign = 'left'
  ctx.font = `bold 22px ${ITAL}`
  drawSpacedLeft(ctx, 'BOTTEGA DI VENEZIA · MMXXVI', M, 1866, 2)
  ctx.textAlign = 'right'
  ctx.fillStyle = '#7c5a24'
  ctx.font = `bold 26px ${SERIF}`
  ctx.fillText('桂林兴安笑满天 · 欧洲岛威尼斯商店', W - M, 1866)
  ctx.textAlign = 'left'
}

function drawSpacedLeft(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number): void {
  const prevAlign = ctx.textAlign
  ctx.textAlign = 'left'
  let cx = x
  for (const ch of [...text]) {
    ctx.fillText(ch, cx, y)
    cx += ctx.measureText(ch).width + spacing
  }
  ctx.textAlign = prevAlign
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const ch of [...text]) {
    if (ctx.measureText(line + ch).width > maxW && line) {
      lines.push(line)
      line = ch
      if (lines.length === maxLines) break
    } else {
      line += ch
    }
  }
  if (lines.length < maxLines && line) lines.push(line)
  if (lines.length === maxLines && line && lines[maxLines - 1] !== line) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…'
  }
  return lines
}

/** 一键生成 1080×1920 高定竖屏典藏鉴赏海报（纯 2D Canvas，0 WebGL DC）。 */
export function renderVenicePoster(webglCanvas: HTMLCanvasElement | null, meta: VenicePosterMeta): VenicePosterResult {
  const filename = `威尼斯秘殿典藏-${meta.rarity}-${meta.serial.replace(/[^\w-]/g, '') || 'VNZ'}.png`
  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const ctx = out.getContext('2d')
  if (!ctx) {
    return { dataUrl: '', filename, download() {} }
  }

  drawHeroImage(ctx, webglCanvas)
  drawEngravingFrame(ctx)

  // 顶沿极简细字
  ctx.fillStyle = P.goldHi
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  // 页眉顶部深星夜蓝柔暗渐层托底，彻底防止亮光柱吃掉烫金文字
  const topGrad = ctx.createLinearGradient(0, 0, 0, 165)
  topGrad.addColorStop(0, 'rgba(11, 18, 40, 0.86)')
  topGrad.addColorStop(0.65, 'rgba(11, 18, 40, 0.42)')
  topGrad.addColorStop(1, 'rgba(11, 18, 40, 0)')
  ctx.fillStyle = topGrad
  ctx.fillRect(0, 0, W, 165)
  ctx.fillStyle = '#fff3ca'
  ctx.font = `bold 28px ${SERIF}`
  ctx.shadowColor = 'rgba(10, 14, 32, 0.9)'
  ctx.shadowBlur = 8
  drawSpaced(ctx, 'BOTTEGA DI VENEZIA · 威尼斯秘殿', W / 2, 86, 7)
  ctx.shadowBlur = 0

  drawPaperLabel(ctx, meta)
  drawWaxSeal(ctx, meta.rarity)

  let dataUrl = ''
  try {
    dataUrl = out.toDataURL('image/png')
  } catch {
    dataUrl = ''
  }

  return {
    dataUrl,
    filename,
    download(): void {
      if (!dataUrl || typeof document === 'undefined') return
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
    },
  }
}