/**
 * 园区招牌图集（1024²，一张贴图一个材质）：正门匾额、钟面、各片区牌匾、售票处、返程站牌、迎宾横幅。
 * 白天受光，入夜按 emissive 自发光（灯箱 / 霓虹字效果）。
 */
import * as THREE from 'three'
import { MLD_LINE } from '../contract.ts'
import { canvasTexture, SANS, SERIF } from '../kit.ts'
import { fitText, spacedText } from '../led.ts'
import { atlasPlane } from '../station.ts'

export const PARK_ATLAS = 1024

type Rect = readonly [number, number, number, number]

export const ATLAS_RECT = {
  gate: [0, 0, 640, 200],
  clock: [640, 0, 896, 256],
  china: [0, 200, 512, 328],
  saloon: [512, 256, 1024, 384],
  pirate: [0, 328, 384, 456],
  tickets: [384, 384, 640, 480],
  returnSign: [640, 384, 1024, 576],
  dream: [0, 456, 384, 552],
  pacific: [0, 552, 384, 648],
  wheel: [768, 576, 1024, 672],
  welcome: [0, 648, 768, 776],
  bridge: [768, 672, 1024, 768],
  drum: [0, 776, 256, 872],
  lake: [256, 776, 640, 872],
  // 原 west [384,576,768,672] 与 welcome 上沿重叠 24 px（互相串图），挪到空位。
  west: [640, 776, 1024, 872],
  chinaL: [0, 872, 320, 936],
  chinaR: [320, 872, 640, 936],
  flag: [640, 872, 832, 1000],
  jolly: [896, 0, 1024, 128],
} as const satisfies Record<string, Rect>

export type AtlasKey = keyof typeof ATLAS_RECT

/** 图集子矩形平面（宽 w，高按子图比例；或显式 h）。 */
export function atlasGeo(key: AtlasKey, w: number, h?: number): THREE.PlaneGeometry {
  const r = ATLAS_RECT[key]
  const hh = h ?? (w * (r[3] - r[1])) / (r[2] - r[0])
  return atlasPlane(w, hh, r, PARK_ATLAS, PARK_ATLAS)
}

/** 把几何自带的 0..1 uv（Circle / Ring / Plane 等）映射进图集子矩形。 */
export function atlasRemap<G extends THREE.BufferGeometry>(g: G, key: AtlasKey): G {
  const r = ATLAS_RECT[key]
  const uv = g.attributes.uv
  if (!uv) return g
  const u0 = r[0] / PARK_ATLAS
  const u1 = r[2] / PARK_ATLAS
  const v0 = 1 - r[3] / PARK_ATLAS
  const v1 = 1 - r[1] / PARK_ATLAS
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0))
  uv.needsUpdate = true
  return g
}

const KAI = '"Kaiti SC","STKaiti","KaiTi","楷体","AR PL UKai CN",' + SERIF

/** 书法横匾：深底 + 金框 + 楷书金字（中国城次间匾）。 */
function drawCalligraphy(ctx: CanvasRenderingContext2D, r: Rect, text: string): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const g = ctx.createLinearGradient(0, y, 0, y1)
  g.addColorStop(0, '#203f73')
  g.addColorStop(1, '#152c55')
  frame(ctx, x, y, w, h, g, '#e2b14e', 4)
  ctx.fillStyle = '#f4d27a'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 3
  fitText(ctx, text, x + w / 2, y + h * 0.54, w - 40, px => `700 ${px}px ${KAI}`, Math.round(h * 0.66), 'center')
  ctx.shadowBlur = 0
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
    for (const e of [-1, 1]) {
      ctx.beginPath()
      // 骨端两颗圆节：与骨棒端点 (cx ± 1.45s, cy + s(0.35 ∓ 0.95d)) 对齐。
      const ey = cy + s * (0.35 - d * e * 0.95)
      ctx.arc(cx + e * s * 1.5, ey - s * 0.13, s * 0.2, 0, Math.PI * 2)
      ctx.arc(cx + e * s * 1.5, ey + s * 0.13, s * 0.2, 0, Math.PI * 2)
      ctx.fill()
    }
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

/** 帆面徽记：做旧米白圆底 + 黑骷髅 + 朱红细环（圆形几何取用，四角不可见）。 */
function drawJolly(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1] = r
  const s = x1 - x
  const cx = x + s / 2
  const cy = y + s / 2
  ctx.fillStyle = '#e9dcc0'
  ctx.fillRect(x, y, s, s)
  ctx.fillStyle = '#1c1a18'
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.47, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#b8352a'
  ctx.lineWidth = s * 0.035
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.43, 0, Math.PI * 2)
  ctx.stroke()
  skull(ctx, cx, cy - s * 0.04, s * 0.17, '#f1ead8', '#1c1a18')
}

/** 海盗旗：黑底白骷髅（微做旧边）。 */
function drawFlag(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  ctx.fillStyle = '#151413'
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = 'rgba(255,255,255,0.05)'
  ctx.fillRect(x, y + h - 10, w, 10)
  skull(ctx, x + w / 2, y + h * 0.46, h * 0.2, '#f1ead8', '#151413')
}

/** 湖畔导览牌：深木底 + 木纹 + 金字（立式，不再是斜放的亮绿板）。 */
function drawLakeBoard(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const g = ctx.createLinearGradient(0, y, 0, y1)
  g.addColorStop(0, '#4a3122')
  g.addColorStop(1, '#3a261a')
  frame(ctx, x, y, w, h, g, '#c9a050', 6)
  ctx.strokeStyle = 'rgba(0,0,0,0.18)'
  ctx.lineWidth = 1
  for (let i = 0; i < 7; i++) {
    const yy = y + 14 + i * ((h - 28) / 6)
    ctx.beginPath()
    ctx.moveTo(x + 14, yy)
    ctx.bezierCurveTo(x + w * 0.3, yy - 3, x + w * 0.6, yy + 3, x1 - 14, yy)
    ctx.stroke()
  }
  sealBox(ctx, x + 18, y + (h - h * 0.56) / 2, h * 0.56, '湖')
  const tx = x + h * 0.56 + 24 + (w - h * 0.56 - 34) / 2
  ctx.fillStyle = '#f0cf7e'
  ctx.textBaseline = 'middle'
  fitText(ctx, '灵湖', tx, y + h * 0.42, w - h * 0.7 - 48, px => `700 ${px}px ${SERIF}`, Math.round(h * 0.44), 'center')
  ctx.fillStyle = '#d8b467'
  ctx.font = `600 ${Math.round(h * 0.15)}px ${SANS}`
  spacedText(ctx, 'LINGHU LAKE', tx, y + h * 0.78, h * 0.04, 'center')
}

function sealBox(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, glyph: string): void {
  ctx.fillStyle = '#a9503c'
  ctx.fillRect(x, y, s, s)
  ctx.strokeStyle = 'rgba(244,239,226,0.9)'
  ctx.lineWidth = Math.max(1.5, s * 0.05)
  ctx.strokeRect(x + s * 0.1, y + s * 0.1, s * 0.8, s * 0.8)
  ctx.fillStyle = '#f4efe2'
  ctx.font = `700 ${Math.round(s * 0.6)}px ${SERIF}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(glyph, x + s / 2, y + s * 0.54)
}

function frame(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, bg: string | CanvasGradient, line: string, inset = 8): void {
  ctx.fillStyle = bg
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = line
  ctx.lineWidth = 3
  ctx.strokeRect(x + inset, y + inset, w - inset * 2, h - inset * 2)
  ctx.lineWidth = 1
  ctx.strokeRect(x + inset + 5, y + inset + 5, w - inset * 2 - 10, h - inset * 2 - 10)
}

function board(ctx: CanvasRenderingContext2D, r: Rect, cn: string, en: string, bg: string, fg: string, accent: string, glyph?: string): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  frame(ctx, x, y, w, h, bg, accent, 6)
  let tx = x + w / 2
  if (glyph) {
    sealBox(ctx, x + 16, y + (h - h * 0.58) / 2, h * 0.58, glyph)
    tx = x + h * 0.58 + 22 + (w - h * 0.58 - 30) / 2
  }
  ctx.fillStyle = fg
  ctx.textBaseline = 'middle'
  fitText(ctx, cn, tx, y + h * (en ? 0.42 : 0.52), w - (glyph ? h * 0.7 : 0) - 44, px => `700 ${px}px ${SERIF}`, Math.round(h * (en ? 0.44 : 0.56)), 'center')
  if (en) {
    ctx.fillStyle = accent
    ctx.font = `600 ${Math.round(h * 0.16)}px ${SANS}`
    spacedText(ctx, en, tx, y + h * 0.78, h * 0.04, 'center')
  }
}

function drawGate(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const g = ctx.createLinearGradient(0, y, 0, y1)
  g.addColorStop(0, '#24483f')
  g.addColorStop(1, '#16332c')
  frame(ctx, x, y, w, h, g, '#d9b25c', 8)
  // 祥云角纹
  ctx.strokeStyle = 'rgba(217,178,92,0.6)'
  ctx.lineWidth = 2
  for (const [cx, sx] of [[x + 34, 1], [x1 - 34, -1]] as const) {
    for (let i = 0; i < 3; i++) {
      ctx.beginPath()
      ctx.arc(cx + sx * i * 9, y + h / 2, 10 + i * 6, Math.PI * 0.5, Math.PI * 1.5, sx < 0)
      ctx.stroke()
    }
  }
  ctx.fillStyle = '#f6eedc'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = 'rgba(255,214,140,0.55)'
  ctx.shadowBlur = 10
  fitText(ctx, '乐满地', x + w / 2, y + h * 0.42, w - 180, px => `800 ${px}px ${SERIF}`, 104, 'center')
  ctx.shadowBlur = 0
  ctx.fillStyle = '#e4bd68'
  ctx.font = `700 30px ${SANS}`
  spacedText(ctx, 'MERRYLAND', x + w / 2, y + h * 0.8, 12, 'center')
}

function drawClock(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1] = r
  const s = x1 - x
  const cx = x + s / 2
  const cy = y + s / 2
  ctx.fillStyle = '#1d3b34'
  ctx.fillRect(x, y, s, s)
  ctx.fillStyle = '#f6eedc'
  ctx.beginPath()
  ctx.arc(cx, cy, s * 0.47, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#c49a4a'
  ctx.lineWidth = 7
  ctx.stroke()
  ctx.fillStyle = '#2a302c'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 ${Math.round(s * 0.1)}px ${SERIF}`
  const numerals = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI']
  numerals.forEach((n, i) => {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2
    ctx.fillText(n, cx + Math.cos(a) * s * 0.36, cy + Math.sin(a) * s * 0.36)
  })
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2
    const r0 = s * (i % 5 === 0 ? 0.42 : 0.44)
    ctx.lineWidth = i % 5 === 0 ? 3 : 1.2
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0)
    ctx.lineTo(cx + Math.cos(a) * s * 0.455, cy + Math.sin(a) * s * 0.455)
    ctx.stroke()
  }
  sealBox(ctx, cx - s * 0.06, cy + s * 0.12, s * 0.12, '乐')
}

function drawReturn(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  frame(ctx, x, y, w, h, '#f4efe2', 'rgba(42,48,44,0.6)', 8)
  ctx.fillStyle = '#1f5e50'
  ctx.fillRect(x + 13, y + 13, w - 26, 62)
  ctx.fillStyle = '#f4efe2'
  ctx.textBaseline = 'middle'
  fitText(ctx, '返程专线 · 回桂林', x + w / 2, y + 44, w - 60, px => `700 ${px}px ${SERIF}`, 34, 'center')
  ctx.fillStyle = '#a9503c'
  fitText(ctx, '随时发车', x + w / 2, y + 108, w - 60, px => `700 ${px}px ${SERIF}`, 40, 'center')
  ctx.fillStyle = '#2a302c'
  ctx.font = `500 17px ${SANS}`
  ctx.textAlign = 'center'
  ctx.fillText(`${MLD_LINE.to} → ${MLD_LINE.from}`, x + w / 2, y + 150)
  ctx.fillStyle = 'rgba(42,48,44,0.7)'
  ctx.font = `500 14px ${SANS}`
  ctx.fillText('走到车门前按 F（触屏点「上车」）', x + w / 2, y + 174)
}

function drawWelcome(ctx: CanvasRenderingContext2D, r: Rect): void {
  const [x, y, x1, y1] = r
  const w = x1 - x
  const h = y1 - y
  const g = ctx.createLinearGradient(x, 0, x1, 0)
  g.addColorStop(0, '#a9503c')
  g.addColorStop(0.5, '#c25a40')
  g.addColorStop(1, '#a9503c')
  frame(ctx, x, y, w, h, g, '#e4bd68', 7)
  ctx.fillStyle = '#f6eedc'
  ctx.textBaseline = 'middle'
  fitText(ctx, `欢迎光临 · ${MLD_LINE.to}`, x + w / 2, y + h * 0.45, w - 80, px => `700 ${px}px ${SERIF}`, 56, 'center')
  ctx.fillStyle = '#f2d48c'
  ctx.font = `600 18px ${SANS}`
  spacedText(ctx, 'WELCOME TO MERRYLAND · XING’AN', x + w / 2, y + h * 0.8, 4, 'center')
}

function drawAll(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#1f5e50'
  ctx.fillRect(0, 0, PARK_ATLAS, PARK_ATLAS)
  const clip = (r: Rect, f: () => void) => {
    ctx.save()
    ctx.beginPath()
    ctx.rect(r[0], r[1], r[2] - r[0], r[3] - r[1])
    ctx.clip()
    f()
    ctx.restore()
  }
  const R = ATLAS_RECT
  clip(R.gate, () => drawGate(ctx, R.gate))
  clip(R.clock, () => drawClock(ctx, R.clock))
  clip(R.china, () => board(ctx, R.china, '欢乐中国城', 'JOYFUL CHINA TOWN', '#1b3a6b', '#f2cf6a', '#e2b14e'))
  clip(R.saloon, () => board(ctx, R.saloon, 'SALOON · 西部酒馆', 'WILD WEST', '#5a3420', '#f3d9a4', '#e0a95c'))
  clip(R.pirate, () => board(ctx, R.pirate, '海盗村', 'PIRATE COVE', '#4a2f1e', '#f1dcb0', '#d0a060'))
  clip(R.tickets, () => board(ctx, R.tickets, '售票处', 'TICKETS', '#f4efe2', '#2a302c', '#a9503c'))
  clip(R.returnSign, () => drawReturn(ctx, R.returnSign))
  clip(R.dream, () => board(ctx, R.dream, '梦幻世界', 'DREAM WORLD', '#5b3f8c', '#fbe9ff', '#ffc9e8', '梦'))
  clip(R.pacific, () => board(ctx, R.pacific, '南太平洋', 'SOUTH PACIFIC', '#14605e', '#f3f0d6', '#f0c65a', '岛'))
  clip(R.west, () => board(ctx, R.west, '美国西部', 'WILD WEST', '#7a3b22', '#f7e2b6', '#e7a956', '西'))
  clip(R.wheel, () => board(ctx, R.wheel, '摩天轮', '', '#5b3f8c', '#fbe9ff', '#ffc9e8'))
  clip(R.welcome, () => drawWelcome(ctx, R.welcome))
  clip(R.bridge, () => board(ctx, R.bridge, '风雨桥', '', '#2a1d16', '#f2cf6a', '#c49a4a'))
  clip(R.drum, () => board(ctx, R.drum, '鼓楼', '', '#2a1d16', '#f2cf6a', '#c49a4a'))
  clip(R.lake, () => drawLakeBoard(ctx, R.lake))
  clip(R.chinaL, () => drawCalligraphy(ctx, R.chinaL, '锦绣中华'))
  clip(R.chinaR, () => drawCalligraphy(ctx, R.chinaR, '盛世欢歌'))
  clip(R.jolly, () => drawJolly(ctx, R.jolly))
  clip(R.flag, () => drawFlag(ctx, R.flag))
}

export function createParkAtlas(): THREE.CanvasTexture {
  return canvasTexture(PARK_ATLAS, PARK_ATLAS, ctx => drawAll(ctx))
}
