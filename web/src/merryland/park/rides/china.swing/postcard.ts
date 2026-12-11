/**
 * 云霄青花 · 疯狂秋千云端留影明信片（纯 2D Canvas，0 WebGL DC、0 动画循环）。
 *
 * - 抓主 WebGL 画布当前帧（九点采样全黑即回退手绘「青花孔雀 × 桂林喀斯特」日 / 夜景底画）；
 * - 合成 1200×675 三款国风画框（青花雅韵 / 鎏金夜宴 / 朱砂票根），主照片纯净无压字水印；
 * - 一键下载 PNG，画布被跨域污染时自动改用手绘底画重合成，保证一定出图。
 *
 * 由 ui.ts 拆分而来；ui.ts 原样 re-export 本模块公开 API，外部导入零破坏。
 */
import {SKINS} from './gameplay.ts'
import type {CharmId, FrameId, RideGrade, RideSummary, WingSkinId} from './gameplay.ts'
import {SWING_PALETTE as P, hexCss} from './palette.ts'

/** 抓帧结果：live=false 表示画布不可读（preserveDrawingBuffer=false / 跨域），已回退手绘底画。 */
export interface SwingSnapshot {
  readonly source: HTMLCanvasElement
  readonly live: boolean
  readonly night: boolean
}

/** 明信片落款信息；SwingMeta 可直接传入（字段全部可选）。 */
export interface PostcardMeta {
  readonly night?: boolean
  readonly rankName?: string
  readonly skinId?: WingSkinId
  readonly bestScore?: number
  readonly totalRides?: number
  readonly charms?: readonly CharmId[]
  readonly at?: Date
}

export const POSTCARD_W = 1200
export const POSTCARD_H = 675
const TAU = Math.PI * 2
const SONG = '"Songti SC","STSong","Noto Serif SC",Georgia,serif'
const DISP = '"Hiragino Sans GB","PingFang SC","Heiti SC","Microsoft YaHei",sans-serif'
const NUM = '"Rockwell","American Typewriter",Georgia,serif'
const INK = '#1d2b23' // 冬青黑：瓷白票根上的主标墨色
const COORD = '25.5858°N 110.6711°E'
const PLACE = '桂林 · 兴安笑满天'
const CN_GRADE: Record<RideGrade, string> = {A: '乘风', S: '凌云', SS: '惊鸿', SSS: '绝尘'}

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const f1 = (v: number): string => v.toFixed(1)

/** 与 gameplay.ts gradeForScore 同阈值（该函数未导出，改一处要同步另一处）。 */
function gradeOf(score: number): RideGrade {
  if (score >= 1200) return 'SSS'
  if (score >= 700) return 'SS'
  if (score >= 350) return 'S'
  return 'A'
}

function rng(seed: number): () => number {
  let a = Math.floor(num(seed)) >>> 0 || 1
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let x = Math.imul(a ^ (a >>> 15), 1 | a)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const g = c.getContext('2d')
  if (!g) throw new Error('2d context unavailable')
  return g
}

function newCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

// ── Canvas 小笔法 ─────────────────────────────────────────────────────────

function grad(
  g: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  stops: [number, string][],
): CanvasGradient {
  const gr = g.createLinearGradient(x0, y0, x1, y1)
  for (const [o, c] of stops) gr.addColorStop(o, c)
  return gr
}

/** SVG path data 直接落笔：线描 / 填色一笔出。 */
function ink(g: CanvasRenderingContext2D, d: string, color: string, w = 1.8, fill?: string): void {
  const p = new Path2D(d)
  if (fill) {
    g.fillStyle = fill
    g.fill(p)
  }
  g.strokeStyle = color
  g.lineWidth = w
  g.stroke(p)
}

function ell(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  rot: number,
  line: string | null,
  fill: string | null,
  w = 1.8,
): void {
  g.beginPath()
  g.ellipse(x, y, rx, ry, rot, 0, TAU)
  if (fill) {
    g.fillStyle = fill
    g.fill()
  }
  if (line) {
    g.strokeStyle = line
    g.lineWidth = w
    g.stroke()
  }
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  g.beginPath()
  g.arc(x, y, r, 0, TAU)
  g.fillStyle = color
  g.fill()
}

function txt(
  g: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  font: string,
  color: string,
  align: CanvasTextAlign = 'left',
): void {
  g.textAlign = align
  g.textBaseline = 'alphabetic'
  g.fillStyle = color
  g.font = font
  g.fillText(s, x, y)
}

// ── 手绘底画：青花孔雀 × 桂林喀斯特山水（日 / 夜） ─────────────────────────

function karstPath(r: () => number, baseY: number, n: number, h0: number, h1: number, w0: number, w1: number): Path2D {
  const towers = Array.from({length: n}, () => ({c: r() * 1320 - 60, h: h0 + r() * (h1 - h0), w: w0 + r() * (w1 - w0)}))
  const phase = r() * 6.28
  const p = new Path2D()
  p.moveTo(-30, baseY + 260)
  for (let x = -30; x <= 1230; x += 6) {
    let y = baseY
    for (const t of towers) {
      const d = (x - t.c) / t.w
      y = Math.min(y, baseY - t.h * Math.exp(-(d * d * d * d)))
    }
    p.lineTo(x, y - Math.sin(x * 0.011 + phase) * 3.5)
  }
  p.lineTo(1230, baseY + 260)
  p.closePath()
  return p
}

const CLOUD_D =
  'M-58 10C-40 10-34-12-16-12C-2-12 0 4-12 4C-20 4-20-6-12-6M-16-12C-6-26 16-26 24-12C38-14 44 2 32 8C24 12 16 6 20 0M32 8C46 12 56 10 62 4'

function drawPeacock(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, night: boolean): void {
  const line = night ? hexCss(P.goldBright) : hexCss(P.cobaltDeep)
  const wash = night ? 'rgba(91,192,173,0.20)' : 'rgba(111,152,204,0.20)'
  const eye = night ? hexCss(P.peacockPlume) : hexCss(P.peacockLake)
  g.save()
  g.translate(cx, cy)
  g.scale(s, s)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  if (night) {
    g.shadowColor = 'rgba(240,199,102,0.55)'
    g.shadowBlur = 14
  }
  // 开屏：13 根翎羽，翎眼三层（钴蓝圈 / 湖蓝心 / 鎏金瞳）
  for (let i = 0; i < 13; i++) {
    const a = -Math.PI * 0.94 + (i / 12) * Math.PI * 0.88
    const len = 148 + Math.sin((i / 12) * Math.PI) * 52
    const ex = Math.cos(a) * len
    const ey = -42 + Math.sin(a) * len
    const mx = ex * 0.5 - Math.sin(a) * 16
    const my = -42 + (ey + 42) * 0.5 + Math.cos(a) * 16
    let d = `M0 -42Q${f1(mx)} ${f1(my)} ${f1(ex)} ${f1(ey)}`
    for (let k = 1; k <= 5; k++) {
      const t = k / 6
      const u = 1 - t
      const bx = 2 * u * t * mx + t * t * ex
      const by = u * u * -42 + 2 * u * t * my + t * t * ey
      const nx = Math.sin(a) * 9
      const ny = Math.cos(a) * 9
      d += `M${f1(bx)} ${f1(by)}l${f1(-nx)} ${f1(ny)}M${f1(bx)} ${f1(by)}l${f1(nx)} ${f1(-ny)}`
    }
    g.globalAlpha = 0.85
    ink(g, d, line, 1.5)
    g.globalAlpha = 1
    g.save()
    g.translate(ex, ey)
    g.rotate(a + Math.PI / 2)
    ell(g, 0, 0, 13, 9.5, 0, line, wash, 2)
    ell(g, 0, 0, 8, 5.6, 0, null, eye)
    dot(g, 0, 0, 2.6, hexCss(P.gold))
    g.restore()
  }
  g.shadowBlur = 0
  // 腿爪 / 身 / 翅 / 颈 / 头 / 喙 / 冠
  ink(g, 'M-7-20-9-2-15 1M-9-2-3 1M7-20 9-2 3 1M9-2 15 1', line, 2.2)
  ell(g, 0, -36, 27, 21, -0.12, line, wash, 2.4)
  for (let i = 0; i < 4; i++)
    ink(g, `M${-16 + i * 6} -34A${12 - i * 1.6} ${12 - i * 1.6} 0 0 0 ${8 + i * 6} -34`, line, 1.5)
  ink(g, 'M12-50C28-62 18-86 32-98', line, 2.6)
  ell(g, 34, -102, 8.4, 8.4, 0, line, wash, 2.4)
  ink(g, 'M41-103 53-99 41-96', line, 2)
  dot(g, 36, -104, 1.7, line)
  for (let i = -1; i <= 1; i++) {
    ink(g, `M${32 + i * 3} -110 ${30 + i * 6} -122`, line, 1.5)
    dot(g, 30 + i * 6, -124, 2.4, i === 0 ? hexCss(P.gold) : eye)
  }
  g.restore()
}

function drawSwingRide(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, night: boolean): void {
  const inkC = night ? '#0a1226' : hexCss(P.cobaltDeep)
  const rim = night ? hexCss(P.goldBright) : hexCss(P.cobaltMid)
  g.save()
  g.translate(cx, cy)
  g.scale(s, s)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  ink(g, 'M-7 0-3.4-118H3.4L7 0Z', inkC, 1, inkC)
  ink(g, 'M-72-118Q0-176 72-118Z', inkC, 2, inkC)
  g.strokeStyle = rim
  for (let i = 0; i < 9; i++) {
    g.beginPath()
    g.arc(-64 + i * 16, -118, 8, 0, Math.PI)
    g.fillStyle = inkC
    g.fill()
    g.lineWidth = 1.4
    g.stroke()
  }
  ink(g, 'M0-160V-176', rim, 2)
  dot(g, 0, -180, 4.6, night ? hexCss(P.lampGold) : hexCss(P.gold))
  for (let i = 0; i < 10; i++) {
    const ax = -66 + (i / 9) * 132
    const sx = ax * 1.62
    const sy = -66 + Math.abs(ax) * 0.16
    ink(g, `M${f1(ax)} -116 ${f1(sx)} ${f1(sy)}`, night ? 'rgba(228,233,240,0.72)' : hexCss(P.cobaltWash), 1.3)
    g.beginPath()
    g.arc(sx, sy + 5, 6.4, Math.PI * 0.05, Math.PI * 0.95)
    g.fillStyle = hexCss(P.chairGlazes[(i + (night ? 0 : 2)) % 6] ?? P.chairGlazes[0])
    g.fill()
    g.strokeStyle = inkC
    g.lineWidth = 1.2
    g.stroke()
  }
  if (night) {
    g.shadowColor = 'rgba(255,198,92,0.9)'
    g.shadowBlur = 9
    for (let i = 0; i < 13; i++) {
      const x = -70 + i * 11.7
      const y = -118 - Math.cos((i / 12 - 0.5) * Math.PI) * 6
      dot(g, x, y, 2.5, i % 2 ? hexCss(P.lampWarm) : hexCss(P.lanternGlow))
    }
    g.shadowBlur = 0
  }
  g.restore()
}

function drawBurst(g: CanvasRenderingContext2D, x: number, y: number, r: number, seed: number): void {
  const rr = rng(seed)
  const cols = [hexCss(P.fxRingGold), hexCss(P.fxPhoenixFlame), hexCss(P.fxStarJade), hexCss(P.fxPetalPink)]
  g.save()
  g.translate(x, y)
  g.lineCap = 'round'
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * TAU + rr() * 0.1
    const len = r * (0.62 + rr() * 0.42)
    const col = cols[i % cols.length] ?? hexCss(P.fxRingGold)
    g.globalAlpha = 0.72
    ink(
      g,
      `M${f1(Math.cos(a) * r * 0.2)} ${f1(Math.sin(a) * r * 0.2)} ${f1(Math.cos(a) * len)} ${f1(Math.sin(a) * len)}`,
      col,
      1.7,
    )
    g.globalAlpha = 1
    g.shadowColor = col
    g.shadowBlur = 10
    dot(g, Math.cos(a) * len, Math.sin(a) * len, 2.4, col)
  }
  g.shadowBlur = 0
  g.restore()
}

function grain(g: CanvasRenderingContext2D, w: number, h: number, seed: number, alpha: number, dark: boolean): void {
  const r = rng(seed)
  const c = dark ? '#f7edd5' : '#6f6248'
  g.save()
  g.globalAlpha = alpha
  g.fillStyle = dark ? '#0b1020' : '#8a7a5e'
  for (let i = 0; i < 1500; i++) g.fillRect(r() * w, r() * h, 1.4, 1.4)
  g.globalAlpha = alpha * 0.5
  for (let i = 0; i < 90; i++) {
    const x = r() * w
    const y = r() * h
    ink(g, `M${f1(x)} ${f1(y)}l${f1((r() - 0.5) * 26)} ${f1((r() - 0.5) * 5)}`, c, 0.7)
  }
  g.restore()
}

/** 程序手绘纪念底画：抓不到实景帧时用它，保证永不出黑图。 */
export function paintMemorialScene(night: boolean, seed = 20261207): HTMLCanvasElement {
  const out = newCanvas(POSTCARD_W, POSTCARD_H)
  const g = ctx2d(out)
  const r = rng(seed)
  const waterY = 520
  const sky: [number, string][] = night
    ? [
        [0, '#070d22'],
        [0.45, '#132043'],
        [0.74, '#22355c'],
        [0.9, '#4a4a58'],
        [1, '#7a5a3a'],
      ]
    : [
        [0, '#cfe0f0'],
        [0.4, '#e9eef2'],
        [0.72, hexCss(P.porcWarm)],
        [1, '#efd6ab'],
      ]
  g.fillStyle = grad(g, 0, 0, 0, waterY, sky)
  g.fillRect(0, 0, POSTCARD_W, waterY + 4)

  const cx = night ? 962 : 948
  const cy = night ? 132 : 148
  if (night) {
    for (let i = 0; i < 130; i++) {
      g.globalAlpha = 0.25 + r() * 0.7
      g.fillStyle = r() > 0.8 ? hexCss(P.fxStarJade) : '#fff6e0'
      g.fillRect(r() * POSTCARD_W, r() * 380, 1.8, 1.8)
    }
    g.globalAlpha = 1
    drawBurst(g, 300, 150, 96, seed + 11)
    drawBurst(g, 640, 96, 62, seed + 29)
  }
  const halo = g.createRadialGradient(cx, cy, 10, cx, cy, night ? 150 : 190)
  halo.addColorStop(0, night ? 'rgba(255,240,205,0.5)' : 'rgba(255,226,160,0.85)')
  halo.addColorStop(night ? 1 : 0.4, night ? 'rgba(255,240,205,0)' : 'rgba(255,214,140,0.28)')
  halo.addColorStop(1, 'rgba(255,214,140,0)')
  g.fillStyle = halo
  g.fillRect(cx - 190, cy - 190, 380, 380)
  dot(g, cx, cy, night ? 42 : 46, night ? '#fff4dc' : hexCss(P.waveGold))
  if (night) {
    g.globalAlpha = 0.16
    dot(g, cx - 12, cy - 8, 9, '#c9b48e')
    dot(g, cx + 12, cy + 14, 6, '#c9b48e')
    g.globalAlpha = 1
  }
  g.save()
  g.lineCap = 'round'
  for (const [x, y, s, a] of [
    [210, 120, 1.15, 0.3],
    [700, 190, 0.85, 0.24],
    [1080, 300, 0.7, 0.2],
  ] as const) {
    g.save()
    g.translate(x, y)
    g.scale(s, s)
    g.globalAlpha = a
    ink(g, CLOUD_D, night ? hexCss(P.goldBright) : hexCss(P.cobaltMid), 2.4)
    g.restore()
  }
  g.restore()

  // 四层喀斯特峰林：远淡近浓，层间雾带；路径留作江面倒影
  const layers: [number, number, number, number, number, number, string, string][] = [
    [400, 9, 70, 150, 46, 96, 'rgba(155,178,209,0.72)', '#22345c'],
    [442, 8, 90, 190, 40, 84, 'rgba(111,152,204,0.82)', '#1a2a4d'],
    [486, 7, 110, 220, 34, 70, 'rgba(42,94,168,0.86)', '#121e3a'],
    [waterY, 6, 80, 165, 30, 62, hexCss(P.cobaltDeep), '#0a1226'],
  ]
  const paths = layers.map((L, i) => karstPath(rng(seed + i * 977), L[0], L[1], L[2], L[3], L[4], L[5]))
  layers.forEach((L, i) => {
    const p = paths[i]
    if (!p) return
    g.fillStyle = night ? L[7] : L[6]
    g.fill(p)
    if (night && i >= 2) {
      g.strokeStyle = 'rgba(240,199,102,0.4)'
      g.lineWidth = 1.6
      g.stroke(p)
    }
    if (i < layers.length - 1) {
      g.fillStyle = grad(g, 0, L[0] - 46, 0, L[0] + 16, [
        [0, night ? 'rgba(120,150,190,0)' : 'rgba(247,241,234,0)'],
        [1, night ? 'rgba(120,150,190,0.3)' : 'rgba(247,241,234,0.72)'],
      ])
      g.fillRect(0, L[0] - 46, POSTCARD_W, 62)
    }
  })

  // 漓江：压扁倒影 + 水纹 + 夜月金波
  const water: [number, string][] = night
    ? [
        [0, '#101c38'],
        [1, '#070d1e'],
      ]
    : [
        [0, '#c3d6e6'],
        [1, '#e7eef3'],
      ]
  g.fillStyle = grad(g, 0, waterY, 0, POSTCARD_H, water)
  g.fillRect(0, waterY, POSTCARD_W, POSTCARD_H - waterY)
  g.save()
  g.beginPath()
  g.rect(0, waterY, POSTCARD_W, POSTCARD_H - waterY)
  g.clip()
  g.translate(0, waterY)
  g.scale(1, -0.46)
  g.translate(0, -waterY)
  g.globalAlpha = night ? 0.3 : 0.22
  paths.forEach((p, i) => {
    g.fillStyle = night ? (layers[i]?.[7] ?? '#0a1226') : (layers[i]?.[6] ?? '#2a5ea8')
    g.fill(p)
  })
  g.restore()
  g.save()
  g.globalAlpha = night ? 0.5 : 0.4
  g.lineCap = 'round'
  const wc = night ? 'rgba(240,199,102,0.5)' : 'rgba(42,94,168,0.45)'
  for (let i = 0; i < 64; i++) {
    const y = waterY + 6 + r() * (POSTCARD_H - waterY - 10)
    ink(g, `M${f1(r() * POSTCARD_W)} ${f1(y)}h${f1(18 + r() * 90)}`, wc, 0.8 + r() * 1.4)
  }
  g.restore()
  if (night) {
    for (let i = 0; i < 26; i++) {
      const w = 30 - i * 0.7 + r() * 16
      g.globalAlpha = 0.5 - i * 0.016
      g.fillStyle = hexCss(P.lampWarm)
      g.fillRect(cx - w / 2, waterY + 8 + i * 5.6, w, 2.2)
    }
    g.globalAlpha = 1
  }

  drawSwingRide(g, 905, waterY + 6, 0.92, night)
  drawPeacock(g, 268, 592, 1.02, night)

  if (night) {
    for (let i = 0; i < 7; i++) {
      g.save()
      g.translate(120 + r() * 980, 250 + r() * 210)
      g.scale(0.6 + r() * 0.7, 0.6 + r() * 0.7)
      g.shadowColor = 'rgba(255,140,60,0.85)'
      g.shadowBlur = 18
      ell(g, 0, 0, 11, 14, 0, null, hexCss(P.lanternSilk))
      g.shadowBlur = 0
      g.fillStyle = hexCss(P.lampWarm)
      g.fillRect(-6, -16, 12, 3)
      g.fillRect(-6, 13, 12, 3)
      ink(g, 'M0 16v8', hexCss(P.gold), 1.2)
      g.restore()
    }
  } else {
    for (let i = 0; i < 4; i++) {
      const x = 520 + i * 46 + r() * 20
      const y = 150 + r() * 60
      ink(g, `M${f1(x - 9)} ${f1(y)}q4 -6 9 0q4 -6 9 0`, 'rgba(22,56,114,0.6)', 1.8)
    }
  }
  const vig = g.createRadialGradient(600, 320, 220, 600, 340, 760)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, night ? 'rgba(4,8,20,0.5)' : 'rgba(60,50,30,0.24)')
  g.fillStyle = vig
  g.fillRect(0, 0, POSTCARD_W, POSTCARD_H)
  grain(g, POSTCARD_W, POSTCARD_H, seed + 5, night ? 0.05 : 0.06, night)
  return out
}

// ── 明信片画框零件 ────────────────────────────────────────────────────────

interface CardData {
  score: number
  combo: number
  flare: number
  distance: number
  stars: number
  rings: number
  grade: RideGrade
  night: boolean
  skinName: string
  rank: string
  rides: number
  date: string
  clock: string
  serial: string
  slipper: boolean
}

function cardData(summary: RideSummary | null, meta: PostcardMeta, snapNight: boolean): CardData {
  const score = Math.max(0, Math.round(num(summary?.score, num(meta.bestScore))))
  const night = meta.night ?? summary?.nightMode ?? snapNight
  const at = meta.at ?? new Date()
  const p2 = (n: number): string => String(n).padStart(2, '0')
  const rides = Math.max(0, Math.round(num(meta.totalRides)))
  const skinId = summary?.skinId ?? meta.skinId ?? 'standard'
  return {
    score,
    combo: Math.max(0, Math.round(num(summary?.maxCombo))),
    flare: Math.max(0, num(summary?.peakFlareDeg)),
    distance: Math.max(0, num(summary?.distanceM)),
    stars: Math.max(0, Math.round(num(summary?.stars))),
    rings: Math.max(0, Math.round(num(summary?.rings))),
    grade: summary?.grade ?? gradeOf(score),
    night,
    skinName: SKINS[skinId]?.name ?? SKINS.standard.name,
    rank: meta.rankName ?? summary?.rankName ?? '乘风客',
    rides,
    date: `${at.getFullYear()}·${p2(at.getMonth() + 1)}·${p2(at.getDate())}`,
    clock: `${p2(at.getHours())}:${p2(at.getMinutes())}`,
    serial: `NO.${String(100000 + rides * 13 + (score % 997)).padStart(6, '0')}`,
    slipper: summary?.caughtSlipper === true,
  }
}

function drawCover(
  g: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const sw = src.width || POSTCARD_W
  const sh = src.height || POSTCARD_H
  const target = w / h
  let cw = sw
  let ch = sh
  let sx = 0
  let sy = 0
  if (sw / sh > target) {
    cw = Math.round(sh * target)
    sx = Math.round((sw - cw) / 2)
  } else {
    ch = Math.round(sw / target)
    sy = Math.round((sh - ch) / 2)
  }
  g.drawImage(src, sx, sy, cw, ch, x, y, w, h)
}

/** 主照片入框：只做暗角与色调罩染，绝不压字 —— 照片 100% 纯净无水印。 */
function photoInto(
  g: CanvasRenderingContext2D,
  snap: SwingSnapshot,
  x: number,
  y: number,
  w: number,
  h: number,
  night: boolean,
): void {
  drawCover(g, snap.source, x, y, w, h)
  const vig = g.createRadialGradient(
    x + w * 0.5,
    y + h * 0.46,
    Math.min(w, h) * 0.3,
    x + w * 0.5,
    y + h * 0.5,
    Math.max(w, h) * 0.78,
  )
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, night ? 'rgba(6,10,24,0.5)' : 'rgba(38,30,16,0.3)')
  g.fillStyle = vig
  g.fillRect(x, y, w, h)
  g.fillStyle = night ? 'rgba(28,43,85,0.14)' : 'rgba(246,234,212,0.08)'
  g.fillRect(x, y, w, h)
  g.strokeStyle = night ? hexCss(P.goldBright) : hexCss(P.cobaltDeep)
  g.lineWidth = 2.2
  g.strokeRect(x, y, w, h)
}

/** 苏麻离青回纹带：同一单元沿矩形四边重复。 */
function meander(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  u: number,
  color: string,
): void {
  const key = `M0 ${u}V0H${u}V${u * 0.72}H${u * 0.28}V${u * 0.28}H${u * 0.72}V${u * 0.5}`
  g.save()
  g.lineJoin = 'miter'
  const sides: [number, number, number, number][] = [
    [x, y, 0, w],
    [x + w, y + h, Math.PI, w],
    [x, y + h, -Math.PI / 2, h],
    [x + w, y, Math.PI / 2, h],
  ]
  for (const [tx, ty, rot, len] of sides) {
    g.save()
    g.translate(tx, ty)
    g.rotate(rot)
    const n = Math.floor(len / u)
    const off = (len - n * u) / 2
    for (let i = 0; i < n; i++) {
      g.save()
      g.translate(off + i * u, 0)
      ink(g, key, color, 1.5)
      g.restore()
    }
    g.restore()
  }
  g.restore()
}

/** 四角缠枝莲：五瓣莲 + 两条卷草。 */
function lotusCorner(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  rot: number,
  color: string,
  wash: string,
): void {
  g.save()
  g.translate(cx, cy)
  g.rotate(rot)
  g.scale(s, s)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  for (let i = -2; i <= 2; i++) {
    g.save()
    g.rotate(i * 0.42)
    ink(g, 'M0 0C7-10 7-22 0-30C-7-22-7-10 0 0Z', color, 1.8, wash)
    g.restore()
  }
  dot(g, 0, 2, 4.2, color)
  for (const dir of [-1, 1]) {
    ink(
      g,
      `M${dir * 6} 4C${dir * 26} 10 ${dir * 34} 26 ${dir * 22} 34C${dir * 14} 39 ${dir * 10} 30 ${dir * 18} 28`,
      color,
      1.5,
    )
    ell(g, dir * 30, 16, 7, 3.4, dir * 0.6, color, wash, 1.5)
  }
  g.restore()
}

function starburst(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  g.save()
  g.translate(cx, cy)
  g.lineCap = 'round'
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU
    const len = i % 2 === 0 ? r : r * 0.5
    const d = `M${f1(Math.cos(a) * 3)} ${f1(Math.sin(a) * 3)} ${f1(Math.cos(a) * len)} ${f1(Math.sin(a) * len)}`
    ink(g, d, color, i % 2 === 0 ? 2.4 : 1.4)
  }
  dot(g, 0, 0, 3.6, color)
  g.globalAlpha = 0.5
  g.strokeStyle = color
  g.lineWidth = 1
  g.beginPath()
  g.arc(0, 0, r * 0.78, 0, TAU)
  g.stroke()
  g.restore()
}

function foilEdge(g: CanvasRenderingContext2D, w: number, h: number, inset: number, color: string, seed: number): void {
  const r = rng(seed)
  g.save()
  g.fillStyle = color
  for (let i = 0; i < 260; i++) {
    const t = inset + r() * (w - inset * 2)
    const u = inset + r() * (h - inset * 2)
    const side = Math.floor(r() * 4)
    const x = side < 2 ? t : side === 2 ? inset + r() * 3 : w - inset - r() * 3
    const y = side === 0 ? inset + r() * 3 : side === 1 ? h - inset - r() * 3 : u
    g.globalAlpha = 0.3 + r() * 0.6
    g.fillRect(x, y, 1.6 + r() * 4, 1.2)
  }
  g.restore()
}

/** 朱砂方印「兴安笑满天」：右列三字、左列二字，带斑驳印泥；inverse = 白文印。 */
function squareSeal(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  inverse: boolean,
  seed: number,
): void {
  const bg = inverse ? hexCss(P.porcWhite) : '#b52b25'
  const fg = inverse ? '#b52b25' : hexCss(P.porcWhite)
  const h = size / 2
  g.save()
  g.translate(cx, cy)
  g.rotate((-2.5 * Math.PI) / 180)
  ink(g, `M${-h + 2} ${-h}L${h} ${-h + 1.5} ${h - 1} ${h} ${-h} ${h - 2}Z`, bg, 1, bg)
  g.globalAlpha = 0.5
  g.strokeStyle = fg
  g.lineWidth = 1.6
  g.strokeRect(-h + 5, -h + 5, size - 10, size - 10)
  g.globalAlpha = 1
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = fg
  g.font = `700 ${size * 0.27}px ${SONG}`
  ;['兴', '安', '乐'].forEach((ch, i) => {
    g.fillText(ch, size * 0.19, -size * 0.28 + i * size * 0.28)
  })
  ;['满', '地'].forEach((ch, i) => {
    g.fillText(ch, -size * 0.19, -size * 0.14 + i * size * 0.28)
  })
  const r = rng(seed)
  g.fillStyle = inverse ? 'rgba(181,43,37,0.5)' : 'rgba(244,241,234,0.5)'
  for (let i = 0; i < 130; i++) g.fillRect((r() - 0.5) * size, (r() - 0.5) * size, 2, 2)
  g.restore()
}

function gradeStamp(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  grade: RideGrade,
  night: boolean,
  souvenir: boolean,
): void {
  const red = night ? '#e04f2f' : '#b52b25'
  g.save()
  g.translate(cx, cy)
  g.rotate((-11 * Math.PI) / 180)
  g.strokeStyle = red
  g.fillStyle = red
  g.lineWidth = 2.2
  g.beginPath()
  for (let i = 0; i <= 68; i++) {
    const a = (i / 68) * TAU
    const rr = i % 2 === 0 ? r : r - 4.4
    const x = Math.cos(a) * rr
    const y = Math.sin(a) * rr
    if (i === 0) g.moveTo(x, y)
    else g.lineTo(x, y)
  }
  g.closePath()
  g.stroke()
  g.beginPath()
  g.arc(0, 0, r - 8, 0, TAU)
  g.stroke()
  g.globalAlpha = 0.6
  g.lineWidth = 1.1
  g.beginPath()
  g.arc(0, 0, r - 14, 0, TAU)
  g.stroke()
  g.globalAlpha = 1
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = `700 ${r * 0.24}px ${DISP}`
  g.fillText(souvenir ? '云霄青花' : '御风品阶', 0, -r * 0.46)
  g.font = `700 ${r * 0.56}px ${SONG}`
  g.fillText(souvenir ? '留念' : (CN_GRADE[grade] ?? '乘风'), 0, r * 0.06)
  g.font = `600 ${r * 0.21}px ${DISP}`
  g.fillText('疯狂秋千', 0, r * 0.54)
  const rr = rng(grade.charCodeAt(0) * 7717)
  g.fillStyle = night ? 'rgba(28,43,85,0.42)' : 'rgba(247,241,229,0.45)'
  for (let i = 0; i < 120; i++) {
    const a = rr() * TAU
    const d = Math.sqrt(rr()) * r
    g.fillRect(Math.cos(a) * d, Math.sin(a) * d, 2, 2)
  }
  g.restore()
}

function titleBlock(g: CanvasRenderingContext2D, x: number, y: number, d: CardData, dark: boolean, size: number): void {
  txt(g, '疯狂秋千 · 云霄青花', x, y, `700 ${size}px ${SONG}`, dark ? hexCss(P.porcWhite) : INK)
  txt(
    g,
    `兴安笑满天 · 欢乐中国城 · ${d.date}`,
    x,
    y + 30,
    `500 16px ${DISP}`,
    dark ? 'rgba(240,199,102,0.88)' : 'rgba(29,43,35,0.72)',
  )
  const line =
    d.score > 0
      ? `御风 ${d.score} 分 · 最高 ${d.combo} 连击 · 凌空 ${f1(d.flare)}°${d.slipper ? ' · 凌空接飞鞋' : ''}`
      : d.night
        ? '青花夜宴 · 孔雀灯华 · 烟火落灵湖'
        : '青花承云 · 孔雀开屏 · 乘风揽桂林山水'
  txt(g, line, x, y + 56, `500 15px ${SONG}`, dark ? 'rgba(247,237,213,0.78)' : 'rgba(29,43,35,0.68)')
}

function paintQinghua(g: CanvasRenderingContext2D, snap: SwingSnapshot, d: CardData): void {
  const cobalt = hexCss(P.cobaltDeep)
  g.fillStyle = hexCss(P.porcWhite)
  g.fillRect(0, 0, POSTCARD_W, POSTCARD_H)
  g.fillStyle = grad(g, 0, 0, POSTCARD_W, POSTCARD_H, [
    [0, 'rgba(246,234,212,0.5)'],
    [0.5, 'rgba(244,241,234,0)'],
    [1, 'rgba(220,229,240,0.45)'],
  ])
  g.fillRect(0, 0, POSTCARD_W, POSTCARD_H)
  grain(g, POSTCARD_W, POSTCARD_H, 8801, 0.07, false)
  g.strokeStyle = hexCss(P.cobaltMid)
  g.lineWidth = 2
  g.strokeRect(14, 14, POSTCARD_W - 28, POSTCARD_H - 28)
  meander(g, 26, 26, POSTCARD_W - 52, POSTCARD_H - 52, 13, 'rgba(22,56,114,0.78)')
  g.strokeStyle = cobalt
  g.lineWidth = 2.6
  g.strokeRect(44, 44, POSTCARD_W - 88, POSTCARD_H - 88)
  g.strokeStyle = 'rgba(42,94,168,0.55)'
  g.lineWidth = 1
  g.strokeRect(50, 50, POSTCARD_W - 100, POSTCARD_H - 100)
  photoInto(g, snap, 56, 56, POSTCARD_W - 112, 424, false)
  for (const [cx, cy, rot] of [
    [30, 30, 0],
    [1170, 30, Math.PI / 2],
    [1170, 645, Math.PI],
    [30, 645, -Math.PI / 2],
  ] as const) {
    lotusCorner(g, cx, cy, 0.82, rot, cobalt, 'rgba(111,152,204,0.28)')
  }
  titleBlock(g, 76, 552, d, false, 40)
  gradeStamp(g, 964, 556, 44, d.grade, false, d.score === 0)
  squareSeal(g, 1074, 556, 74, false, 4412)
}

function paintNightgold(g: CanvasRenderingContext2D, snap: SwingSnapshot, d: CardData): void {
  const bright = hexCss(P.goldBright)
  g.fillStyle = grad(g, 0, 0, 0, POSTCARD_H, [
    [0, '#273a6e'],
    [0.45, '#1c2b55'],
    [1, '#101934'],
  ])
  g.fillRect(0, 0, POSTCARD_W, POSTCARD_H)
  grain(g, POSTCARD_W, POSTCARD_H, 8802, 0.06, true)
  foilEdge(g, POSTCARD_W, POSTCARD_H, 12, bright, 991)
  g.strokeStyle = hexCss(P.gold)
  g.lineWidth = 2.8
  g.strokeRect(22, 22, POSTCARD_W - 44, POSTCARD_H - 44)
  g.strokeStyle = 'rgba(240,199,102,0.6)'
  g.lineWidth = 1.1
  g.strokeRect(30, 30, POSTCARD_W - 60, POSTCARD_H - 60)
  photoInto(g, snap, 44, 44, POSTCARD_W - 88, 436, true)
  if (d.night) {
    const r = rng(7717)
    for (let i = 0; i < 22; i++) {
      const x = 44 + r() * (POSTCARD_W - 88)
      const y = 44 + r() * 300
      const rad = 3 + r() * 9
      const b = g.createRadialGradient(x, y, 0, x, y, rad)
      b.addColorStop(0, 'rgba(255,214,140,0.5)')
      b.addColorStop(1, 'rgba(255,214,140,0)')
      g.fillStyle = b
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
    }
  }
  // 灯牌灯泡沿：照片下沿一排暖金灯泡
  for (let i = 0; i < 40; i++) {
    const on = i % 2 === 0
    g.shadowColor = 'rgba(255,198,92,0.9)'
    g.shadowBlur = on ? 10 : 0
    dot(g, 60 + i * ((POSTCARD_W - 120) / 39), 496, on ? 4 : 3, on ? hexCss(P.lampWarm) : 'rgba(205,187,142,0.55)')
  }
  g.shadowBlur = 0
  for (const [cx, cy] of [
    [22, 22],
    [1178, 22],
    [22, 653],
    [1178, 653],
  ] as const)
    starburst(g, cx, cy, 24, bright)
  titleBlock(g, 72, 566, d, true, 40)
  gradeStamp(g, 964, 556, 44, d.grade, true, d.score === 0)
  squareSeal(g, 1074, 556, 74, false, 4413)
}

function paintTicket(g: CanvasRenderingContext2D, snap: SwingSnapshot, d: CardData): void {
  const cream = hexCss(P.porcWarm)
  const divX = 880
  g.fillStyle = '#f7edd5'
  g.fillRect(0, 0, POSTCARD_W, POSTCARD_H)
  g.fillStyle = grad(g, 0, 0, POSTCARD_W, POSTCARD_H, [
    [0, 'rgba(228,210,168,0.5)'],
    [0.55, 'rgba(247,237,213,0)'],
    [1, 'rgba(201,193,178,0.42)'],
  ])
  g.fillRect(0, 0, POSTCARD_W, POSTCARD_H)
  grain(g, POSTCARD_W, POSTCARD_H, 8803, 0.09, false)
  g.fillStyle = grad(g, divX, 0, POSTCARD_W, POSTCARD_H, [
    [0, hexCss(P.vermilion)],
    [1, hexCss(P.lacquer)],
  ])
  g.fillRect(divX, 0, POSTCARD_W - divX, POSTCARD_H)
  g.save()
  g.globalAlpha = 0.16
  for (let i = -POSTCARD_H; i < POSTCARD_W; i += 14) ink(g, `M${divX + i} 0l${POSTCARD_H} ${POSTCARD_H}`, '#f7edd5', 1)
  g.restore()
  g.strokeStyle = 'rgba(28,43,85,0.5)'
  g.lineWidth = 2
  g.strokeRect(12, 12, divX - 24, POSTCARD_H - 24)
  photoInto(g, snap, 44, 44, 792, 392, d.night)
  titleBlock(g, 60, 508, d, false, 36)
  txt(g, `${d.serial} · ${d.rank}`, 60, 604, `500 14px ${NUM}`, 'rgba(29,43,35,0.6)')
  gradeStamp(g, 790, 574, 46, d.grade, false, d.score === 0)
  // 撕票齿线 + 上下半圆缺口（真透明，贴到任何底色都对）
  g.save()
  g.setLineDash([8, 9])
  ink(g, `M${divX} 26V${POSTCARD_H - 26}`, 'rgba(247,237,213,0.85)', 2.4)
  g.setLineDash([])
  g.globalCompositeOperation = 'destination-out'
  g.beginPath()
  g.arc(divX, 0, 21, 0, TAU)
  g.arc(divX, POSTCARD_H, 21, 0, TAU)
  g.fill()
  g.restore()

  const cx = divX + (POSTCARD_W - divX) / 2
  txt(g, 'MERRYLAND · GUILIN', cx, 62, `700 14px ${NUM}`, 'rgba(247,237,213,0.8)', 'center')
  txt(g, '入园票根 · 副券', cx, 96, `700 22px ${SONG}`, cream, 'center')
  ink(g, `M${cx - 100} 116H${cx + 100}`, 'rgba(247,237,213,0.7)', 1.6)
  g.strokeStyle = cream
  g.lineWidth = 2.6
  g.beginPath()
  g.arc(cx, 200, 62, 0, TAU)
  g.stroke()
  g.lineWidth = 1.1
  g.beginPath()
  g.arc(cx, 200, 54, 0, TAU)
  g.stroke()
  txt(g, d.score > 0 ? '御风品阶' : '云霄青花', cx, 176, `600 14px ${DISP}`, cream, 'center')
  txt(g, d.score > 0 ? (CN_GRADE[d.grade] ?? '乘风') : '留念', cx, 224, `700 44px ${SONG}`, cream, 'center')
  txt(g, '疯狂秋千', cx, 250, `600 11px ${DISP}`, 'rgba(247,237,213,0.74)', 'center')
  if (d.score > 0) {
    const rows = [`御风 ${d.score} 分`, `最高 ${d.combo} 连击`, `凌空 ${f1(d.flare)}°`]
    if (d.slipper) rows.push('凌空接飞鞋')
    rows.forEach((s, i) => {
      txt(g, s, cx, 322 + i * 44, `600 19px ${SONG}`, cream, 'center')
    })
  } else {
    txt(g, '特等观景座', cx, 330, `700 24px ${SONG}`, cream, 'center')
    txt(g, '云霄青花纪念', cx, 368, `500 15px ${DISP}`, 'rgba(247,237,213,0.8)', 'center')
    txt(g, d.skinName, cx, 400, `600 16px ${DISP}`, hexCss(P.goldBright), 'center')
  }
  txt(g, `${d.date} ${d.clock}`, cx, 508, `600 15px ${NUM}`, 'rgba(247,237,213,0.8)', 'center')
  txt(g, `${PLACE} · ${COORD}`, cx, 530, `500 13px ${DISP}`, 'rgba(247,237,213,0.8)', 'center')
  squareSeal(g, cx, 596, 78, true, 4414)
}

// ── 抓帧 / 合成 / 下载 ────────────────────────────────────────────────────

/** 抓主 WebGL 画布当前帧；中心 + 四角 + 四边中点全黑（preserveDrawingBuffer=false）则回退手绘底画。 */
export function captureSnapshot(night = false): SwingSnapshot {
  const fallback = (): SwingSnapshot => ({source: paintMemorialScene(night), live: false, night})
  if (typeof document === 'undefined') return fallback()
  try {
    const list = document.querySelectorAll('canvas')
    let src: HTMLCanvasElement | null = null
    for (let i = 0; i < list.length; i++) {
      const c = list[i]
      if (!c || c.closest('.mld-sw') || c.width < 320 || c.height < 200) continue
      src = c
      break
    }
    if (!src) return fallback()
    const w = Math.min(1600, src.width)
    const h = Math.max(1, Math.round((w / src.width) * src.height))
    const off = newCanvas(w, h)
    const g = ctx2d(off)
    g.drawImage(src, 0, 0, w, h)
    const pts: [number, number][] = [
      [0.5, 0.5],
      [0.06, 0.06],
      [0.94, 0.06],
      [0.06, 0.94],
      [0.94, 0.94],
      [0.5, 0.06],
      [0.5, 0.94],
      [0.06, 0.5],
      [0.94, 0.5],
    ]
    let lit = 0
    for (const [fx, fy] of pts) {
      const d = g.getImageData(Math.floor(fx * (w - 1)), Math.floor(fy * (h - 1)), 1, 1).data
      if ((d[0] ?? 0) + (d[1] ?? 0) + (d[2] ?? 0) > 14) lit++
    }
    return lit === 0 ? fallback() : {source: off, live: true, night}
  } catch {
    return fallback()
  }
}

let lastPostcard: HTMLCanvasElement | null = null

/** 释放最近一次合成缓存（ui dispose 时调用）。 */
export function clearLastPostcard(): void {
  lastPostcard = null
}

/** 合成 1200×675 云端留影明信片；frame 决定画框排版，meta 可直接传 SwingMeta。 */
export function renderPostcardCanvas(
  snapshot: SwingSnapshot,
  summary: RideSummary | null,
  frame: FrameId,
  meta: PostcardMeta = {},
): HTMLCanvasElement {
  const out = newCanvas(POSTCARD_W, POSTCARD_H)
  const g = ctx2d(out)
  const d = cardData(summary, meta, snapshot.night)
  const snap: SwingSnapshot = {source: snapshot.source, live: snapshot.live, night: d.night}
  if (frame === 'nightgold') paintNightgold(g, snap, d)
  else if (frame === 'ticket') paintTicket(g, snap, d)
  else paintQinghua(g, snap, d)
  lastPostcard = out
  return out
}

/** 触发真实 PNG 下载；画布被跨域污染时自动改用手绘底画重合成，保证一定出图。 */
export function downloadPostcard(canvas?: HTMLCanvasElement | null): boolean {
  if (typeof document === 'undefined') return false
  const target = canvas ?? lastPostcard
  if (!target) return false
  const fire = (url: string): void => {
    const a = document.createElement('a')
    a.href = url
    a.download = `merryland-crazy-swing-${Date.now()}.png`
    a.style.display = 'none'
    document.body.append(a)
    a.click()
    a.remove()
  }
  try {
    fire(target.toDataURL('image/png'))
    return true
  } catch {
    try {
      const again = renderPostcardCanvas(
        {source: paintMemorialScene(false), live: false, night: false},
        null,
        'qinghua',
        {},
      )
      fire(again.toDataURL('image/png'))
      return true
    } catch {
      return false
    }
  }
}
