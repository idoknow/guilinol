/**
 * 园区招牌图集（2048×1024，一张贴图一个材质）。招牌字只从各区片区卡 `spec.signs` 取（atlas/signs.ts 绑定、
 * atlas/land-signs.ts 汇总），本文件不写任何招牌文字，只管版式与配色；唯一自带文字的是返程站牌（游戏换乘指引，
 * 不是园区原型招牌）。透明底（alphaTest）用于云牌、徽标、圆盾等异形牌。
 * 白天受光，入夜按 emissive 微亮（灯箱 / 立体字效果）。
 */
import * as THREE from 'three'
import { MLD_LINE } from '../contract.ts'
import { canvasTexture, SANS, SERIF } from '../kit.ts'
import { fitText, spacedText } from '../led.ts'
import { atlasPlane } from '../station.ts'
import { PARK_SIGNS } from './atlas/land-signs.ts'
import { resolveAtlasSigns, type AtlasSignCell, type AtlasSignLines } from './atlas/signs.ts'

export const PARK_ATLAS_W = 2048
export const PARK_ATLAS_H = 1024

type Rect = readonly [number, number, number, number]

/** 小牌格（256×64，6 列 × 4 行，y 768..1024）。 */
const S = (n: number): Rect => {
  const c = n % 6
  const r = Math.floor(n / 6)
  return [c * 256, 768 + r * 64, c * 256 + 256, 768 + r * 64 + 64]
}
/** 右下竖列小牌格（256×64，x 1664..1920，y 640..1024）。 */
const V = (n: number): Rect => [1664, 640 + n * 64, 1920, 704 + n * 64]

export const ATLAS_RECT = {
  // 正门 A 票口
  gate: [0, 0, 1024, 256],
  returnSign: [1024, 0, 1536, 256],
  /** AAAAA 蓝云牌（3.2:1，512×160：左橙色笑脸太阳 + 宽字距粗金 AAAAA + 白 MERRYLAND）。 */
  aaaaa: [1536, 0, 2048, 160],
  /** 中间吉祥物胸前红底白 P 圆徽。 */
  pBadge: [1536, 160, 1632, 256],
  china: [0, 256, 512, 384],
  fiveA: [512, 256, 1024, 384],
  /** 高空飞翔底座彩绘环带（蓝天白云绿丘，左右无缝）。 */
  skyBand: [1024, 256, 1536, 384],
  bank1849: [0, 384, 512, 512],
  hongtianlei: [512, 384, 1024, 512],
  journey: [1024, 384, 1536, 512],
  pixels: [1536, 384, 2048, 512],
  waterWorld: [0, 512, 512, 640],
  factory: [512, 512, 1024, 640],
  pirateShip: [1024, 512, 1536, 640],
  marco: [1536, 512, 2048, 640],
  fuman: [0, 640, 512, 768],
  windRain: [512, 640, 1024, 768],
  flag: [1024, 640, 1280, 768],
  noClimb: [1280, 640, 1536, 768],
  shenma: [1536, 640, 1664, 1024],
  carousel: S(0),
  swing: S(1),
  spin: S(2),
  shop: S(3),
  folk: S(4),
  magicCastle: S(5),
  flying: S(6),
  dreamCastle: S(7),
  scream: S(8),
  theatre: S(9),
  storm: S(10),
  harbor: S(11),
  bungee: S(12),
  surf: S(13),
  coaster: S(14),
  laser: S(15),
  venice: S(16),
  panda: S(17),
  kart: S(18),
  yuelao: S(19),
  cruise: S(20),
  tickets: S(21),
  nineArch: S(22),
  rainbow: S(23),
  canyonBridge: V(0),
  jolly: [1664, 704, 1920, 960],
  /** IDOK-644 排队入口牌坊：原牌带英文副标的项目另出「只写项目名」版（文字 = AttractionSpec.name）。 */
  qJourney: [1632, 160, 1888, 224],
  qWater: V(5),
} as const satisfies Record<string, Rect>

export type AtlasKey = keyof typeof ATLAS_RECT

/** 图集子矩形平面（宽 w，高按子图比例；或显式 h）。法线朝 +z。 */
export function atlasGeo(key: AtlasKey, w: number, h?: number): THREE.PlaneGeometry {
  const r = ATLAS_RECT[key]
  const hh = h ?? (w * (r[3] - r[1])) / (r[2] - r[0])
  return atlasPlane(w, hh, r, PARK_ATLAS_W, PARK_ATLAS_H)
}

/** 把几何自带的 0..1 uv（Circle / Plane 等）映射进图集子矩形。 */
export function atlasRemap<G extends THREE.BufferGeometry>(g: G, key: AtlasKey): G {
  const r = ATLAS_RECT[key]
  const uv = g.attributes.uv
  if (!uv) return g
  const u0 = r[0] / PARK_ATLAS_W
  const u1 = r[2] / PARK_ATLAS_W
  const v0 = 1 - r[3] / PARK_ATLAS_H
  const v1 = 1 - r[1] / PARK_ATLAS_H
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0))
  uv.needsUpdate = true
  return g
}

const KAI = '"Kaiti TC","Kaiti SC","STKaiti","KaiTi","楷体","AR PL UKai CN",' + SERIF
/** 繁体立体字优先繁体字形字体。 */
const HEI_TC = '"PingFang TC","Noto Sans CJK TC","Microsoft JhengHei",' + SANS
const SERIF_TC = '"Noto Serif TC","Songti TC",' + SERIF

type Font = 'serif' | 'sans' | 'kai' | 'heiTc' | 'serifTc'
const FONT: Record<Font, string> = { serif: SERIF, sans: SANS, kai: KAI, heiTc: HEI_TC, serifTc: SERIF_TC }

interface Style {
  /** 底色（null = 透明底立体字）。 */
  bg: string | null
  fg: string
  /** 边框 / 英文色。 */
  accent?: string
  /** 立体字侧面色（向右下偏移）。 */
  shade?: string
  font?: Font
  weight?: number
  /** 英文副字色（副字 = 招牌第 2 行原文）。 */
  enColor?: string
  /** 圆角半径（相对高）。 */
  round?: number
  /** 双线金框。 */
  frame?: boolean
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.lineTo(x + w - rr, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr)
  ctx.lineTo(x + w, y + h - rr)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h)
  ctx.lineTo(x + rr, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr)
  ctx.lineTo(x, y + rr)
  ctx.quadraticCurveTo(x, y, x + rr, y)
  ctx.closePath()
}

/** 文字（可带立体侧面）。 */
function solidText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, font: (px: number) => string, px: number, fg: string, shade?: string): void {
  ctx.textBaseline = 'middle'
  if (shade) {
    ctx.fillStyle = shade
    const d = Math.max(1.5, px * 0.05)
    for (let i = 1; i <= 3; i++) fitText(ctx, text, x + (d * i) / 3, y + (d * i) / 3, maxW, font, px, 'center')
  }
  ctx.fillStyle = fg
  fitText(ctx, text, x, y, maxW, font, px, 'center')
}

/** 通用横牌：底板 + 框 + 主字（+ 英文副字）。lines = 招牌原文行（第 1 行主字，第 2 行副字）。 */
function sign(ctx: CanvasRenderingContext2D, r: Rect, lines: readonly string[], st: Style): void {
  const [cn, en] = lines
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const pad = Math.max(2, h * 0.05)
  if (st.bg) {
    ctx.fillStyle = st.bg
    roundRect(ctx, x + pad, y + pad, w - pad * 2, h - pad * 2, h * (st.round ?? 0.08))
    ctx.fill()
    if (st.frame !== false && st.accent) {
      ctx.strokeStyle = st.accent
      ctx.lineWidth = Math.max(1.5, h * 0.035)
      roundRect(ctx, x + pad * 2.4, y + pad * 2.4, w - pad * 4.8, h - pad * 4.8, h * (st.round ?? 0.08) * 0.7)
      ctx.stroke()
    }
  }
  const fam = FONT[st.font ?? 'serif']
  const weight = st.weight ?? 800
  const hasEn = Boolean(en)
  solidText(ctx, cn, x + w / 2, y + h * (hasEn ? 0.4 : 0.53), w - h * 0.5, px => `${weight} ${px}px ${fam}`, Math.round(h * (hasEn ? 0.46 : 0.62)), st.fg, st.shade)
  if (en) {
    ctx.fillStyle = st.enColor ?? st.accent ?? st.fg
    ctx.textBaseline = 'middle'
    const px = Math.round(h * 0.17)
    ctx.font = `700 ${px}px ${SANS}`
    const tw = ctx.measureText(en).width
    if (tw > w - h * 0.4) fitText(ctx, en, x + w / 2, y + h * 0.78, w - h * 0.4, p => `700 ${p}px ${SANS}`, px, 'center')
    else spacedText(ctx, en, x + w / 2, y + h * 0.78, Math.min(h * 0.04, (w - h * 0.4 - tw) / Math.max(1, en.length)), 'center')
  }
}

/** 骷髅交叉骨。cx/cy 为头骨中心，s 为头骨半宽。 */
function skull(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, bone: string, hole: string): void {
  ctx.fillStyle = bone
  ctx.strokeStyle = bone
  ctx.lineCap = 'round'
  ctx.lineWidth = s * 0.34
  for (const d of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(cx - s * 1.45, cy + s * (0.35 + d * 0.95))
    ctx.lineTo(cx + s * 1.45, cy + s * (0.35 - d * 0.95))
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.ellipse(cx, cy - s * 0.12, s, s * 0.92, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillRect(cx - s * 0.55, cy + s * 0.45, s * 1.1, s * 0.5)
  ctx.fillStyle = hole
  for (const e of [-1, 1]) {
    ctx.beginPath()
    ctx.ellipse(cx + e * s * 0.38, cy - s * 0.08, s * 0.25, s * 0.29, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.moveTo(cx, cy + s * 0.2)
  ctx.lineTo(cx - s * 0.12, cy + s * 0.42)
  ctx.lineTo(cx + s * 0.12, cy + s * 0.42)
  ctx.closePath()
  ctx.fill()
  for (const dx of [-0.3, -0.1, 0.1, 0.3]) ctx.fillRect(cx + dx * s - s * 0.04, cy + s * 0.62, s * 0.08, s * 0.3)
}

/** 海盗船架顶圆盾：绿底 + 金铆钉环 + 双角头盔骷髅（圆形几何取用，透明四角）。 */
function drawJolly(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1] = r
  const s = x1 - x
  const cx = x + s / 2
  const cy = y + s / 2
  ctx.fillStyle = '#c9952e'
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.49, 0, Math.PI * 2)
  ctx.fill()
  const g = ctx.createRadialGradient(cx - s * 0.1, cy - s * 0.12, s * 0.05, cx, cy, s * 0.45)
  g.addColorStop(0, '#3f8f4e')
  g.addColorStop(1, '#1f5a31')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.43, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#f0c654'
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * s * 0.46, cy + Math.sin(a) * s * 0.46, s * 0.018, 0, Math.PI * 2)
    ctx.fill()
  }
  // 双角头盔
  ctx.fillStyle = '#d9d2bf'
  for (const e of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(cx + e * s * 0.12, cy - s * 0.2)
    ctx.quadraticCurveTo(cx + e * s * 0.36, cy - s * 0.24, cx + e * s * 0.34, cy - s * 0.42)
    ctx.quadraticCurveTo(cx + e * s * 0.28, cy - s * 0.3, cx + e * s * 0.06, cy - s * 0.12)
    ctx.closePath()
    ctx.fill()
  }
  ctx.fillStyle = '#8c8a86'
  ctx.beginPath()
  ctx.ellipse(cx, cy - s * 0.12, s * 0.2, s * 0.12, 0, Math.PI, 0)
  ctx.fill()
  skull(ctx, cx, cy + s * 0.02, s * 0.13, '#f1ead8', '#1f3a26')
}

/** 海盗旗：黑底白骷髅。 */
function drawFlag(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#151413'
  ctx.fillRect(x, y, w, h)
  skull(ctx, x + w / 2, y + h * 0.46, h * 0.2, '#f1ead8', '#151413')
}

/** 云朵笑脸太阳徽标 Merryland（透明底）。 */
function drawSunLogo(ctx: CanvasRenderingContext2D, r: Rect, logo: string): void {
  const [x, y, x1] = r
  const s = x1 - x
  const cx = x + s * 0.5
  const cy = y + s * 0.4
  ctx.fillStyle = '#f39a1e'
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a - 0.13) * s * 0.2, cy + Math.sin(a - 0.13) * s * 0.2)
    ctx.lineTo(cx + Math.cos(a) * s * 0.33, cy + Math.sin(a) * s * 0.33)
    ctx.lineTo(cx + Math.cos(a + 0.13) * s * 0.2, cy + Math.sin(a + 0.13) * s * 0.2)
    ctx.closePath()
    ctx.fill()
  }
  ctx.fillStyle = '#ffd23a'
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.21, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#7a3c10'
  for (const e of [-1, 1]) {
    ctx.beginPath()
    ctx.arc(cx + e * s * 0.075, cy - s * 0.04, s * 0.022, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.strokeStyle = '#7a3c10'
  ctx.lineWidth = s * 0.018
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.arc(cx, cy + s * 0.02, s * 0.1, Math.PI * 0.15, Math.PI * 0.85)
  ctx.stroke()
  // 蓝云
  ctx.fillStyle = '#2a6fd0'
  for (const [dx, dy, rr] of [[-0.24, 0.2, 0.12], [-0.08, 0.16, 0.15], [0.1, 0.17, 0.14], [0.26, 0.21, 0.11], [0, 0.26, 0.14]] as const) {
    ctx.beginPath()
    ctx.arc(cx + dx * s, cy + dy * s, rr * s, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#ffffff'
  ctx.textBaseline = 'middle'
  fitText(ctx, logo, cx, cy + s * 0.25, s * 0.56, px => `italic 800 ${px}px ${SANS}`, Math.round(s * 0.11), 'center')
}

/** 正门白女儿墙：深蓝立体繁体字 + 英文 + 左侧云朵太阳徽标（lines = gate.title：繁体 / 英文 / 徽标字）。 */
function drawGate(ctx: CanvasRenderingContext2D, r: Rect, lines: readonly string[]): void {
  const [title, en, logo] = lines
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#f2efe6'
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = 'rgba(0,0,0,0.06)'
  ctx.fillRect(x, y + h - 10, w, 10)
  drawSunLogo(ctx, [x + 6, y + 10, x + 6 + 236, y + 246], logo)
  const tx = x + 236 + (w - 236) / 2
  const tw = w - 236 - 30
  solidText(ctx, title, tx, y + h * 0.4, tw, px => `900 ${px}px ${HEI_TC}`, 112, '#1d3f9a', '#0c1f55')
  ctx.fillStyle = '#1d3f9a'
  ctx.textBaseline = 'middle'
  ctx.font = `800 34px ${SANS}`
  spacedText(ctx, en, tx, y + h * 0.8, 6, 'center')
}

/** 云朵外形路径（顶部 6 个大圆瓣 + 底部 5 个小圆瓣 + 圆角主体）。 */
function cloudPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, grow: number): void {
  ctx.beginPath()
  roundRect(ctx, x + w * 0.04 - grow, y + h * 0.2 - grow, w * 0.92 + grow * 2, h * 0.66 + grow * 2, h * 0.3)
  for (let i = 0; i < 6; i++) {
    const cx = x + w * (0.11 + i * 0.156)
    const rr = h * (i % 2 ? 0.2 : 0.17) + grow
    const cy = y + h * 0.24
    ctx.moveTo(cx + rr, cy)
    ctx.arc(cx, cy, rr, 0, Math.PI * 2)
  }
  for (let i = 0; i < 5; i++) {
    const cx = x + w * (0.18 + i * 0.16)
    const rr = h * 0.13 + grow
    const cy = y + h * 0.84
    ctx.moveTo(cx + rr, cy)
    ctx.arc(cx, cy, rr, 0, Math.PI * 2)
  }
}

/** 矢量粗体「A」（平顶、三角字怀、粗横杠）——不依赖字体，远看不会糊成 X。 */
function glyphA(ctx: CanvasRenderingContext2D, cx: number, top: number, bottom: number, gw: number): void {
  const h = bottom - top
  ctx.beginPath()
  ctx.moveTo(cx - gw * 0.15, top)
  ctx.lineTo(cx + gw * 0.15, top)
  ctx.lineTo(cx + gw * 0.5, bottom)
  ctx.lineTo(cx + gw * 0.17, bottom)
  ctx.lineTo(cx + gw * 0.11, bottom - h * 0.2)
  ctx.lineTo(cx - gw * 0.11, bottom - h * 0.2)
  ctx.lineTo(cx - gw * 0.17, bottom)
  ctx.lineTo(cx - gw * 0.5, bottom)
  ctx.closePath()
  // 字怀（三角孔）
  ctx.moveTo(cx, top + h * 0.3)
  ctx.lineTo(cx + gw * 0.075, bottom - h * 0.43)
  ctx.lineTo(cx - gw * 0.075, bottom - h * 0.43)
  ctx.closePath()
}

/** 橙色笑脸太阳（光芒 + 圆脸 + 眼 + 腮红 + 张口笑）。 */
function smilingSun(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.fillStyle = '#ffb21e'
  ctx.strokeStyle = '#0b1f5c'
  ctx.lineWidth = Math.max(2, r * 0.08)
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    ctx.moveTo(cx + Math.cos(a - 0.16) * r * 0.9, cy + Math.sin(a - 0.16) * r * 0.9)
    ctx.lineTo(cx + Math.cos(a) * r * 1.38, cy + Math.sin(a) * r * 1.38)
    ctx.lineTo(cx + Math.cos(a + 0.16) * r * 0.9, cy + Math.sin(a + 0.16) * r * 0.9)
    ctx.closePath()
  }
  ctx.stroke()
  ctx.fill()
  ctx.fillStyle = '#ff8a1a'
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fill()
  ctx.fillStyle = '#ffd23a'
  ctx.beginPath()
  ctx.arc(cx - r * 0.25, cy - r * 0.3, r * 0.32, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#4a1c06'
  for (const e of [-1, 1]) {
    ctx.beginPath()
    ctx.ellipse(cx + e * r * 0.34, cy - r * 0.18, r * 0.11, r * 0.16, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#ff5a4a'
  for (const e of [-1, 1]) {
    ctx.beginPath()
    ctx.arc(cx + e * r * 0.58, cy + r * 0.18, r * 0.13, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#7a1a10'
  ctx.beginPath()
  ctx.moveTo(cx - r * 0.42, cy + r * 0.12)
  ctx.quadraticCurveTo(cx, cy + r * 0.86, cx + r * 0.42, cy + r * 0.12)
  ctx.closePath()
  ctx.fill()
}

/** AAAAA 蓝云牌（透明底，吉祥物托举）：白边宝蓝云 + 左橙色笑脸太阳 + 宽字距粗金 AAAAA（深蓝描边）+ 高对比白 MERRYLAND。 */
/** lines = gate.aaaaa：第 1 行逐字画金色矢量 A（非 A 字符退回实心字），第 2 行白字描边。 */
function drawAaaaa(ctx: CanvasRenderingContext2D, r: Rect, lines: readonly string[]): void {
  const [grade, en] = lines
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#ffffff'
  cloudPath(ctx, x, y, w, h, 0)
  ctx.fill()
  ctx.fillStyle = '#1f5cc8'
  cloudPath(ctx, x, y, w, h, -6)
  ctx.fill()
  smilingSun(ctx, x + w * 0.135, y + h * 0.5, h * 0.25)
  const gw = 58
  const gap = 14
  const x0 = x + w * 0.27 + gw / 2
  const top = y + h * 0.15
  const bottom = y + h * 0.64
  const glyphs = [...grade]
  glyphs.forEach((g, i) => {
    const cx = x0 + i * (gw + gap)
    const gold = ctx.createLinearGradient(0, top, 0, bottom)
    gold.addColorStop(0, '#fff27a')
    gold.addColorStop(0.45, '#ffd21a')
    gold.addColorStop(1, '#f2a810')
    if (g !== 'A') {
      solidText(ctx, g, cx, (top + bottom) / 2, gw, px => `900 ${px}px ${SANS}`, Math.round(bottom - top), '#ffd21a', '#0a1d58')
      return
    }
    glyphA(ctx, cx, top, bottom, gw)
    ctx.lineJoin = 'round'
    ctx.lineWidth = 9
    ctx.strokeStyle = '#0a1d58'
    ctx.stroke()
    ctx.fillStyle = gold
    ctx.fill('evenodd')
  })
  const mx = x0 + ((glyphs.length - 1) / 2) * (gw + gap)
  ctx.textBaseline = 'middle'
  ctx.font = `900 ${Math.round(h * 0.16)}px ${SANS}`
  ctx.lineJoin = 'round'
  ctx.lineWidth = 6
  ctx.strokeStyle = '#0a1d58'
  const chars = [...en]
  const sp = 7
  const widths = chars.map(ch => ctx.measureText(ch).width)
  let cx = mx - (widths.reduce((a, b) => a + b, 0) + sp * (chars.length - 1)) / 2
  ctx.textAlign = 'left'
  chars.forEach((ch, i) => {
    ctx.strokeText(ch, cx, y + h * 0.765)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(ch, cx, y + h * 0.765)
    cx += widths[i] + sp
  })
}

/** 红底白 P 圆徽（透明底）。 */
/** 吉祥物胸前圆徽：红底白圈 + 白字（原文「P」画矢量字形，其余退回实心字）。 */
function drawPBadge(ctx: CanvasRenderingContext2D, r: Rect, mark: string): void {
  const [x, y, x1] = r
  const s = x1 - x
  const cx = x + s / 2
  const cy = y + s / 2
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.47, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#e0262a'
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.4, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  if (mark !== 'P') {
    solidText(ctx, mark, cx, cy, s * 0.6, px => `900 ${px}px ${SANS}`, Math.round(s * 0.5), '#ffffff')
    return
  }
  // 矢量 P：竖杆 + 碗（evenodd 挖孔）
  ctx.beginPath()
  ctx.rect(cx - s * 0.17, cy - s * 0.26, s * 0.12, s * 0.52)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(cx - s * 0.06, cy - s * 0.26)
  ctx.lineTo(cx + s * 0.04, cy - s * 0.26)
  ctx.arc(cx + s * 0.04, cy - s * 0.1, s * 0.16, -Math.PI / 2, Math.PI / 2)
  ctx.lineTo(cx - s * 0.06, cy + s * 0.06)
  ctx.closePath()
  ctx.moveTo(cx - s * 0.06, cy - s * 0.16)
  ctx.lineTo(cx + s * 0.04, cy - s * 0.16)
  ctx.arc(cx + s * 0.04, cy - s * 0.1, s * 0.06, -Math.PI / 2, Math.PI / 2)
  ctx.lineTo(cx - s * 0.06, cy - s * 0.04)
  ctx.closePath()
  ctx.fill('evenodd')
}

/** 高空飞翔底座环带：蓝天渐变 + 白云 + 两层绿丘 + 上下饰边；云 / 丘按 512 周期绘制，环绕无缝。 */
function drawSkyBand(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const sky = ctx.createLinearGradient(0, y, 0, y1)
  sky.addColorStop(0, '#3f9fe8')
  sky.addColorStop(0.6, '#8fd0f6')
  sky.addColorStop(1, '#c8ecfb')
  ctx.fillStyle = sky
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#ffffff'
  for (const [u, v, s] of [[0.06, 0.3, 1], [0.3, 0.22, 0.8], [0.52, 0.34, 1.1], [0.78, 0.24, 0.9]] as const) {
    for (const wrap of [-w, 0, w]) {
      const cx = x + u * w + wrap
      const cy = y + v * h
      for (const [dx, dy, rr] of [[-18, 4, 11], [-6, -4, 15], [9, -2, 13], [20, 5, 10], [2, 6, 12]] as const) {
        ctx.beginPath()
        ctx.arc(cx + dx * s, cy + dy * s, rr * s, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  const hills = (base: number, amp: number, k1: number, k2: number, ph: number, color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(x, y1)
    for (let i = 0; i <= 64; i++) {
      const u = i / 64
      const t = u * Math.PI * 2
      ctx.lineTo(x + u * w, y + h * (base - amp * (0.6 * Math.sin(k1 * t + ph) + 0.4 * Math.sin(k2 * t + ph * 2.3))))
    }
    ctx.lineTo(x1, y1)
    ctx.closePath()
    ctx.fill()
  }
  hills(0.66, 0.12, 3, 5, 0.7, '#86c96a')
  hills(0.8, 0.1, 4, 7, 2.1, '#3f9a4a')
  ctx.fillStyle = '#f28a2a'
  ctx.fillRect(x, y, w, h * 0.06)
  ctx.fillStyle = '#2f6a3a'
  ctx.fillRect(x, y1 - h * 0.07, w, h * 0.07)
}

/** 5A级旅游景区红牌：金双框 + 粗黑体高对比奶白字（深红描边），远看锐利。 */
/** 红底金框匾：原文开头的数字字母段（「5A」）金字，其余白字。 */
function drawFiveA(ctx: CanvasRenderingContext2D, r: Rect, text: string): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#c8161a'
  roundRect(ctx, x + 2, y + 2, w - 4, h - 4, 10)
  ctx.fill()
  ctx.strokeStyle = '#f6d36a'
  ctx.lineWidth = 6
  roundRect(ctx, x + 9, y + 9, w - 18, h - 18, 7)
  ctx.stroke()
  ctx.lineWidth = 2
  roundRect(ctx, x + 17, y + 17, w - 34, h - 34, 5)
  ctx.stroke()
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  const font = (px: number) => `900 ${px}px ${SANS}`
  ctx.font = font(78)
  const lead = /^[0-9A-Za-z]*/.exec(text)?.[0] ?? ''
  const rest = text.slice(lead.length)
  let wl = ctx.measureText(lead).width
  let wr = ctx.measureText(rest).width
  const maxW = w - 56
  let px = 78
  if (wl + wr + 10 > maxW) {
    px = Math.floor((78 * maxW) / (wl + wr + 10))
    ctx.font = font(px)
    wl = ctx.measureText(lead).width
    wr = ctx.measureText(rest).width
  }
  const sx = x + (w - (wl + wr + 10)) / 2
  const cy = y + h * 0.54
  ctx.textAlign = 'left'
  ctx.lineWidth = 7
  ctx.strokeStyle = '#5a0606'
  ctx.strokeText(lead, sx, cy)
  ctx.strokeText(rest, sx + wl + 10, cy)
  ctx.fillStyle = '#ffd84a'
  ctx.fillText(lead, sx, cy)
  ctx.fillStyle = '#fffaf0'
  ctx.fillText(rest, sx + wl + 10, cy)
}

/** 神马影院竖匾：蓝底金字红龙框。 */
function drawShenma(ctx: CanvasRenderingContext2D, r: Rect, text: string): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#b8352a'
  ctx.fillRect(x + 4, y + 4, w - 8, h - 8)
  // 龙鳞纹边
  ctx.fillStyle = '#e2b14e'
  for (let i = 0; i < 18; i++) {
    const yy = y + 12 + (i * (h - 24)) / 17
    for (const xx of [x + 10, x1 - 10]) {
      ctx.beginPath()
      ctx.arc(xx, yy, 4, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.fillStyle = '#1f3f86'
  ctx.fillRect(x + 18, y + 18, w - 36, h - 36)
  ctx.strokeStyle = '#e2b14e'
  ctx.lineWidth = 3
  ctx.strokeRect(x + 22, y + 22, w - 44, h - 44)
  const chars = [...text]
  ctx.textBaseline = 'middle'
  chars.forEach((ch, i) => {
    solidText(ctx, ch, x + w / 2, y + 40 + i * ((h - 80) / (chars.length - 0.8)) + 20, w - 50, px => `800 ${px}px ${KAI}`, Math.round(w * 0.55), '#f4d27a', '#6a4a10')
  })
}

/** 禁止攀爬警示牌：白底红圈斜杠 + 红字。 */
function drawNoClimb(ctx: CanvasRenderingContext2D, r: Rect, text: string): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#f7f4ec'
  ctx.fillRect(x + 4, y + 4, w - 8, h - 8)
  ctx.strokeStyle = '#d0262a'
  ctx.lineWidth = 5
  ctx.strokeRect(x + 9, y + 9, w - 18, h - 18)
  const cx = x + h * 0.52
  const cy = y + h / 2
  ctx.lineWidth = h * 0.07
  ctx.beginPath()
  ctx.arc(cx, cy, h * 0.3, 0, Math.PI * 2)
  ctx.stroke()
  // 攀爬小人
  ctx.fillStyle = '#222'
  ctx.beginPath()
  ctx.arc(cx - h * 0.04, cy - h * 0.12, h * 0.05, 0, Math.PI * 2)
  ctx.fill()
  ctx.lineWidth = h * 0.04
  ctx.strokeStyle = '#222'
  ctx.beginPath()
  ctx.moveTo(cx - h * 0.04, cy - h * 0.06)
  ctx.lineTo(cx + h * 0.02, cy + h * 0.1)
  ctx.moveTo(cx - h * 0.12, cy - h * 0.1)
  ctx.lineTo(cx + h * 0.08, cy - h * 0.02)
  ctx.moveTo(cx + h * 0.02, cy + h * 0.1)
  ctx.lineTo(cx - h * 0.08, cy + h * 0.2)
  ctx.stroke()
  ctx.strokeStyle = '#d0262a'
  ctx.lineWidth = h * 0.07
  ctx.beginPath()
  ctx.moveTo(cx - h * 0.21, cy - h * 0.21)
  ctx.lineTo(cx + h * 0.21, cy + h * 0.21)
  ctx.stroke()
  solidText(ctx, text, x + h + (w - h) / 2 - 4, cy, w - h - 20, px => `900 ${px}px ${SANS}`, Math.round(h * 0.34), '#d0262a')
}

/** 返程站牌（保留 v1 版式，按 512×256 相对排布）。 */
function drawReturn(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const k = h / 192
  ctx.fillStyle = '#f4efe2'
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = 'rgba(42,48,44,0.6)'
  ctx.lineWidth = 3
  ctx.strokeRect(x + 8, y + 8, w - 16, h - 16)
  ctx.fillStyle = '#1f5e50'
  ctx.fillRect(x + 13, y + 13, w - 26, 62 * k)
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#f4efe2'
  fitText(ctx, '返程专线 · 回桂林', x + w / 2, y + 44 * k, w - 60, px => `700 ${px}px ${SERIF}`, Math.round(34 * k), 'center')
  ctx.fillStyle = '#a9503c'
  fitText(ctx, '随时发车', x + w / 2, y + 108 * k, w - 60, px => `700 ${px}px ${SERIF}`, Math.round(40 * k), 'center')
  ctx.fillStyle = '#2a302c'
  fitText(ctx, `${MLD_LINE.to} → ${MLD_LINE.from}`, x + w / 2, y + 150 * k, w - 40, px => `500 ${px}px ${SANS}`, Math.round(17 * k), 'center')
  ctx.fillStyle = 'rgba(42,48,44,0.7)'
  fitText(ctx, '走到车门前按 F（触屏点「上车」）', x + w / 2, y + 174 * k, w - 40, px => `500 ${px}px ${SANS}`, Math.round(14 * k), 'center')
}

/** 木牌（西部木屋街 / 港口）：木纹底 + 字。 */
function woodSign(ctx: CanvasRenderingContext2D, r: Rect, text: string, fg: string, bg = '#6b4226', font: Font = 'serif'): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = bg
  roundRect(ctx, x + 3, y + 3, w - 6, h - 6, h * 0.12)
  ctx.fill()
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'
  ctx.lineWidth = 1
  for (let i = 1; i < 5; i++) {
    const yy = y + (h * i) / 5
    ctx.beginPath()
    ctx.moveTo(x + 8, yy)
    ctx.bezierCurveTo(x + w * 0.3, yy - 2, x + w * 0.7, yy + 2, x1 - 8, yy)
    ctx.stroke()
  }
  solidText(ctx, text, x + w / 2, y + h * 0.53, w - h * 0.4, px => `800 ${px}px ${FONT[font]}`, Math.round(h * 0.52), fg, 'rgba(0,0,0,0.45)')
}

/** 画整张图集。招牌字一律取自 T（片区卡 spec.signs 原文，见 atlas/signs.ts），本函数只定版式与配色。 */
function drawAll(ctx: CanvasRenderingContext2D, T: AtlasSignLines): void {
  ctx.clearRect(0, 0, PARK_ATLAS_W, PARK_ATLAS_H)
  const R = ATLAS_RECT
  const clip = (r: Rect, f: () => void) => {
    ctx.save()
    ctx.beginPath()
    ctx.rect(r[0], r[1], r[2] - r[0], r[3] - r[1])
    ctx.clip()
    f()
    ctx.restore()
  }
  const put = (key: AtlasSignCell, st: Style) => clip(R[key], () => sign(ctx, R[key], T[key], st))
  const wood = (key: AtlasSignCell, fg: string, bg?: string, font?: Font) => clip(R[key], () => woodSign(ctx, R[key], T[key][0], fg, bg, font))

  // 正门 A 票口
  clip(R.gate, () => drawGate(ctx, R.gate, T.gate))
  clip(R.aaaaa, () => drawAaaaa(ctx, R.aaaaa, T.aaaaa))
  clip(R.pBadge, () => drawPBadge(ctx, R.pBadge, T.pBadge[0]))
  clip(R.fiveA, () => drawFiveA(ctx, R.fiveA, T.fiveA[0]))
  clip(R.skyBand, () => drawSkyBand(ctx, R.skyBand))
  put('tickets', { bg: '#1d3f9a', fg: '#ffffff', accent: '#ffffff', font: 'sans' })
  clip(R.returnSign, () => drawReturn(ctx, R.returnSign))

  // 欢乐中国城
  put('china', { bg: '#14514a', fg: '#f4d27a', accent: '#e2b14e', shade: '#5a4210', font: 'kai', round: 0.03 })
  clip(R.shenma, () => drawShenma(ctx, R.shenma, T.shenma[0]))
  put('carousel', { bg: '#6d1f4f', fg: '#ffe7a8', accent: '#3fb7a0' })
  put('swing', { bg: '#1e4f9a', fg: '#ffffff', accent: '#e8f0ff' })
  put('spin', { bg: '#1b1b1b', fg: '#ffd21f', accent: '#ffd21f', font: 'sans' })
  put('shop', { bg: '#3b2a20', fg: '#f2d48c', accent: '#c49a4a', font: 'kai' })
  put('folk', { bg: '#7a4a2a', fg: '#f6e3b4', accent: '#e0b060', font: 'kai' })

  // 美国西部
  wood('canyonBridge', '#f7e2b6', '#4a2c1a')
  clip(R.noClimb, () => drawNoClimb(ctx, R.noClimb, T.noClimb[0]))
  wood('bank1849', '#f7e2b6', '#5a3420', 'serif')
  put('hongtianlei', { bg: '#4a2a5e', fg: '#ffe14a', accent: '#c27adf', shade: '#2a1030' })
  put('journey', { bg: '#ffd21f', fg: '#7a1f6e', accent: '#c2185b', enColor: '#1d3f9a', shade: '#e0a000' })
  wood('magicCastle', '#fbe6bf', '#4a2c1a')
  put('qJourney', { bg: '#ffd21f', fg: '#7a1f6e', accent: '#c2185b', shade: '#e0a000' })

  // 梦幻世界
  put('flying', { bg: '#e2551f', fg: '#ffffff', accent: '#ffe0b0' })
  put('dreamCastle', { bg: '#b07ad6', fg: '#fff6c8', accent: '#ffe27a' })
  put('scream', { bg: '#4a2a3a', fg: '#f2cf6a', accent: '#c49a4a' })
  put('pixels', { bg: '#ffffff', fg: '#d0262a', accent: '#d0262a', font: 'sans', weight: 900, shade: '#7a1010' })
  put('waterWorld', { bg: '#1f6fd0', fg: '#ffffff', accent: '#ffd21f', enColor: '#ffe27a', shade: '#0c3a80' })
  put('qWater', { bg: '#1f6fd0', fg: '#ffffff', accent: '#ffd21f', shade: '#0c3a80' })
  put('factory', { bg: '#0f7c86', fg: '#ffd23a', accent: '#ffd23a', font: 'sans', weight: 900, shade: '#7a5a00' })
  put('theatre', { bg: '#8a1f3a', fg: '#ffe7a8', accent: '#f2cf6a' })

  // 海盗村
  put('pirateShip', { bg: '#efe6d2', fg: '#d0221e', accent: '#7a4a2a', shade: '#5a0e0c', font: 'sans', weight: 900 })
  clip(R.jolly, () => drawJolly(ctx, R.jolly))
  clip(R.flag, () => drawFlag(ctx, R.flag))
  put('storm', { bg: '#1446a0', fg: '#ffffff', accent: '#ffd21f' })
  wood('harbor', '#f7ecd6', '#4a2c1a')

  // 南太平洋
  wood('bungee', '#ffffff', '#c2451e', 'sans')
  wood('surf', '#fff1c8', '#5a3a1e')
  put('coaster', { bg: '#7a3a1e', fg: '#ffe0a0', accent: '#d0262a' })
  put('laser', { bg: '#1f4a3a', fg: '#ffe14a', accent: '#ffe14a' })
  put('rainbow', { bg: '#f3ecdc', fg: '#8a3a22', accent: '#2f8f9a' })

  // 欧洲区
  put('marco', { bg: '#2b2f6e', fg: '#ffe7a8', accent: '#f2cf6a' })
  put('nineArch', { bg: '#f3f1ea', fg: '#3a2a20', accent: '#5a4030', font: 'kai' })
  put('venice', { bg: '#f08a8a', fg: '#ffffff', accent: '#ffffff' })
  put('panda', { bg: '#3a3a8a', fg: '#ffffff', accent: '#ffd23a' })
  put('kart', { bg: '#111111', fg: '#ffffff', accent: '#e0262a', font: 'sans', weight: 900 })

  // 曼佗罗园
  put('windRain', { bg: '#3a1f16', fg: '#f2cf6a', accent: '#c49a4a', font: 'kai' })
  put('fuman', { bg: '#121212', fg: '#e8c25a', accent: '#b89040', font: 'kai', shade: '#3a2a08' })
  put('yuelao', { bg: '#121212', fg: '#e8c25a', accent: '#b89040', font: 'kai' })
  put('cruise', { bg: '#5a1f16', fg: '#ffe7a8', accent: '#f2cf6a', font: 'kai' })
}

/**
 * scale < 1：画布按比例缩小、绘制坐标系同比缩放（UV 按 PARK_ATLAS_W/H 归一化，不变）。
 * R1b-5 宿主问题 6：移动档 0.5 → 1024×512（含 mip 2.8 MB，原 2048×1024 = 11.2 MB 单张就超 8 MB 预算）。
 */
export function createParkAtlas(scale = 1): THREE.CanvasTexture {
  const s = Math.min(1, Math.max(0.25, scale))
  const T = resolveAtlasSigns(PARK_SIGNS)
  return canvasTexture(Math.round(PARK_ATLAS_W * s), Math.round(PARK_ATLAS_H * s), ctx => {
    if (s !== 1) ctx.scale(s, s)
    drawAll(ctx, T)
  })
}
