/**
 * 惊涛骇浪（pirate.storm）HUD 与离屏宣传海报。
 * - 纯数据契约，不耦合 flow/seat；SSR / Node 下全部优雅退化为空操作。
 * - 珐琅铜铭灯牌色板：藏青 / 古铜金 / 亮金 / 朱砂 / 碧海青 / 象牙纸。
 * - 单一 <style id="mld-storm-style">，dispose() 零残留；固定视口无滚动条。
 */
import { claimKeys } from '../../../keys.ts'

export interface StormHudTierItem {
  id: 'free' | 'gilded' | 'poseidon'
  label: string
  cost: number
  tag: string
  trial?: boolean
  selected: boolean
  affordable: boolean
}

export interface StormHudCue {
  id: number
  kind: 'azure' | 'amber' | 'crimson' | 'chest' | 'boss'
  eta: number
  lane: number
  hit: boolean
}

export interface StormHudRideView {
  act: 'prepare' | 'surge' | 'tempest' | 'dawn'
  actLabel: string
  progress: number
  score: number
  combo: number
  mult: number
  charge: number
  overdrive: boolean
  rank: number
  totalRiders: number
  helm: number
  cues: readonly StormHudCue[]
  judge: {text: string; grade: 'perfect' | 'great' | 'miss'; seq: number} | null
  tier: 'free' | 'gilded' | 'poseidon'
  balance: number
  tiers: readonly StormHudTierItem[]
  canSelectTier: boolean
}

export type StormPosterGrade = 'C' | 'B' | 'A' | 'S' | 'SS' | 'SSS'

export interface StormPosterData {
  grade: StormPosterGrade
  title: string
  score: number
  maxCombo: number
  perfectRate: number
  peakG: number
  rank: number
  totalRiders: number
  ticketsEarned: number
  balance: number
  tier: 'free' | 'gilded' | 'poseidon'
  gildedFrame: boolean
  relicsOwned: number
  relicsTotal: number
  newRelicName: string | null
  captainRank: string
  beatPct: number
  snapshotDataUrl: string | null
  board: readonly {name: string; score: number; me: boolean}[]
}

export interface StormHudCallbacks {
  onSelectTier?(id: 'free' | 'gilded' | 'poseidon'): void
  onUpgradePhoto?(): void
  onExportPoster?(): void
  onCloseModal?(): void
}

export interface StormFortuneCard {
  tier: string
  title: string
  line: string
  bonusText: string
}

export interface StormHud {
  setRide(view: StormHudRideView | null): void
  setResult(data: StormPosterData | null): void
  setFortune(card: StormFortuneCard | null): void
  isModalOpen(): boolean
  dispose(): void
}

const INK = {
  navy: '#102438',
  navyDeep: '#0b1a2a',
  bronze: '#d9a53f',
  gold: '#f5d073',
  crimson: '#c8352b',
  teal: '#2fb5a5',
  ivory: '#f2ead8',
}

const GRADES: readonly StormPosterGrade[] = ['C', 'B', 'A', 'S', 'SS', 'SSS']
const TIERS = ['free', 'gilded', 'poseidon'] as const

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : d
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function clamp01(v: number): number {
  return clamp(v, 0, 1)
}

export function formatStormScore(v: number): string {
  const n = Math.max(0, Math.round(num(v)))
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/* ---------------- 海报布局（纯函数，Node 可测） ---------------- */

export interface StormPosterCol {
  x: number
  w: number
  label: string
  value: string
  sub: string
  size: number
}

export interface StormPosterMetrics {
  width: number
  height: number
  gilded: boolean
  grade: StormPosterGrade
  sealGold: boolean
  sealColor: string
  frame: {outer: number; inner: number; rivetR: number}
  hero: {x: number; y: number; w: number; h: number}
  heroIsSnapshot: boolean
  coord: {x: number; y: number; text: string; place: string}
  stamp: {x: number; y: number; size: number; text: string}
  title: {x: number; y: number; size: number; text: string}
  sub: {x: number; y: number; text: string}
  stats: {x: number; y: number; w: number; h: number; cols: StormPosterCol[]}
  relic: {
    x: number
    y: number
    w: number
    h: number
    owned: number
    total: number
    ratio: number
    label: string
    text: string
  }
  ticket: {x: number; y: number; w: number; h: number; text: string; earnedText: string; balanceText: string}
  scoreText: string
  beatPct: number
  beatText: string
  perfectPct: number
  fileName: string
}

export function posterMetrics(data: StormPosterData): StormPosterMetrics {
  const d = (data ?? {}) as Partial<StormPosterData>
  const grade: StormPosterGrade = GRADES.includes(d.grade as StormPosterGrade) ? (d.grade as StormPosterGrade) : 'C'
  const tier = TIERS.includes(d.tier as (typeof TIERS)[number]) ? (d.tier as (typeof TIERS)[number]) : 'free'
  const gilded = !!d.gildedFrame || tier === 'poseidon'
  const sealGold = gilded || grade === 'S' || grade === 'SS' || grade === 'SSS'
  const score = Math.max(0, Math.round(num(d.score)))
  const scoreText = formatStormScore(score)
  const beatPct = clamp(Math.round(num(d.beatPct)), 0, 100)
  const perfectPct = Math.round(clamp01(num(d.perfectRate)) * 100)
  const maxCombo = Math.max(0, Math.round(num(d.maxCombo)))
  const peakG = Math.max(0, num(d.peakG))
  const rank = Math.max(1, Math.round(num(d.rank, 1)))
  const totalRiders = Math.max(rank, Math.round(num(d.totalRiders, rank)))
  const relicsTotal = Math.max(0, Math.round(num(d.relicsTotal)))
  const relicsOwned = clamp(Math.round(num(d.relicsOwned)), 0, relicsTotal)
  const ticketsEarned = Math.max(0, Math.round(num(d.ticketsEarned)))
  const balance = Math.max(0, Math.round(num(d.balance)))
  const title = typeof d.title === 'string' && d.title ? d.title : '破浪船长'
  const captainRank = typeof d.captainRank === 'string' ? d.captainRank : ''
  const newRelicName = typeof d.newRelicName === 'string' && d.newRelicName ? d.newRelicName : null
  const heroIsSnapshot = typeof d.snapshotDataUrl === 'string' && d.snapshotDataUrl.startsWith('data:image')
  const subText = [captainRank, newRelicName ? `新秘宝「${newRelicName}」` : ''].filter(Boolean).join(' · ')
  const colW = 952 / 4
  const cols: StormPosterCol[] = [
    {x: 64, w: colW, label: '总分', value: scoreText, sub: '', size: scoreText.length > 9 ? 38 : 46},
    {x: 64 + colW, w: colW, label: '最高连击', value: String(maxCombo), sub: `完美 ${perfectPct}%`, size: 46},
    {x: 64 + colW * 2, w: colW, label: '峰值 G 力', value: peakG.toFixed(1), sub: 'G', size: 46},
    {x: 64 + colW * 3, w: colW, label: '全园排名', value: `#${rank}`, sub: `超越 ${beatPct}% 游客`, size: 46},
  ]
  return {
    width: 1080,
    height: 1440,
    gilded,
    grade,
    sealGold,
    sealColor: sealGold ? INK.gold : INK.crimson,
    frame: {outer: 28, inner: 44, rivetR: 9},
    hero: {x: 64, y: 64, w: 952, h: 744},
    heroIsSnapshot,
    coord: {x: 88, y: 88, text: "25°36'N · 110°40'E", place: '兴安笑满天'},
    stamp: {x: 828, y: 88, size: 164, text: grade},
    title: {x: 64, y: 872, size: 80, text: title},
    sub: {x: 64, y: 922, text: subText},
    stats: {x: 64, y: 956, w: 952, h: 150, cols},
    relic: {
      x: 64,
      y: 1146,
      w: 952,
      h: 64,
      owned: relicsOwned,
      total: relicsTotal,
      ratio: relicsTotal > 0 ? relicsOwned / relicsTotal : 0,
      label: '深海秘宝',
      text: `${relicsOwned} / ${relicsTotal}`,
    },
    ticket: {
      x: 64,
      y: 1272,
      w: 952,
      h: 104,
      text: '桂林OL · 笑满天 · 惊涛骇浪限定纪念票',
      earnedText: `+${ticketsEarned} 券`,
      balanceText: `余额 ${formatStormScore(balance)} · 全园 ${totalRiders} 人同航`,
    },
    scoreText,
    beatPct,
    beatText: `超越 ${beatPct}% 游客`,
    perfectPct,
    fileName: `merryland-storm-${grade}-${score}.png`,
  }
}

/* ---------------- 离屏海报渲染 ---------------- */

const posterImages = new Map<string, HTMLImageElement>()

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function drawTrident(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(s / 24, s / 24)
  ctx.strokeStyle = color
  ctx.lineWidth = 2.2
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(0, 11)
  ctx.lineTo(0, -9)
  ctx.moveTo(-6, -8)
  ctx.lineTo(-6, -3)
  ctx.quadraticCurveTo(-6, 2, 0, 2)
  ctx.quadraticCurveTo(6, 2, 6, -3)
  ctx.lineTo(6, -8)
  ctx.moveTo(0, -9)
  ctx.lineTo(-2, -6.5)
  ctx.moveTo(0, -9)
  ctx.lineTo(2, -6.5)
  ctx.moveTo(-6, -8)
  ctx.lineTo(-7.6, -6)
  ctx.moveTo(6, -8)
  ctx.lineTo(7.6, -6)
  ctx.moveTo(-3, 8)
  ctx.lineTo(3, 8)
  ctx.stroke()
  ctx.restore()
}

function drawFallbackSea(ctx: CanvasRenderingContext2D, hero: {x: number; y: number; w: number; h: number}): void {
  const {x, y, w, h} = hero
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  // 1. 暴风破晓深海剧场天幕 + 探照光柱穿云
  const sky = ctx.createLinearGradient(x, y, x, y + h)
  sky.addColorStop(0, '#040b14')
  sky.addColorStop(0.38, '#0c2238')
  sky.addColorStop(0.68, '#17485c')
  sky.addColorStop(1, '#06131f')
  ctx.fillStyle = sky
  ctx.fillRect(x, y, w, h)

  // 剧场月晕/风暴眼金辉
  const aura = ctx.createRadialGradient(x + w * 0.52, y + h * 0.38, 12, x + w * 0.52, y + h * 0.38, w * 0.58)
  aura.addColorStop(0, 'rgba(245, 208, 115, 0.52)')
  aura.addColorStop(0.32, 'rgba(217, 165, 63, 0.22)')
  aura.addColorStop(0.68, 'rgba(47, 181, 165, 0.10)')
  aura.addColorStop(1, 'rgba(4, 11, 20, 0)')
  ctx.fillStyle = aura
  ctx.fillRect(x, y, w, h)

  // 双束穿云探照灯柱
  for (const [ang, a] of [[-0.45, 0.16], [0.36, 0.14]] as const) {
    ctx.save()
    ctx.translate(x + w * 0.5, y + h * 0.24)
    ctx.rotate(ang)
    const beam = ctx.createLinearGradient(0, 0, 0, h * 0.72)
    beam.addColorStop(0, `rgba(255, 224, 148, ${a * 1.4})`)
    beam.addColorStop(1, 'rgba(47, 181, 165, 0)')
    ctx.fillStyle = beam
    ctx.beginPath()
    ctx.moveTo(-10, 0)
    ctx.lineTo(10, 0)
    ctx.lineTo(145, h * 0.72)
    ctx.lineTo(-145, h * 0.72)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  // 高空劈桅分叉电弧（青白核心 + 鎏金晕光）
  const drawBolt = (pts: [number, number][], width: number, alpha: number) => {
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = `rgba(245, 208, 115, ${alpha * 0.55})`
    ctx.lineWidth = width * 3.4
    ctx.beginPath()
    for (let i = 0; i < pts.length; i++) {
      const [px, py] = pts[i]!
      if (i === 0) ctx.moveTo(x + w * px, y + h * py)
      else ctx.lineTo(x + w * px, y + h * py)
    }
    ctx.stroke()
    ctx.strokeStyle = `rgba(232, 248, 255, ${alpha})`
    ctx.lineWidth = width
    ctx.stroke()
    ctx.restore()
  }
  drawBolt([[0.22, 0.02], [0.27, 0.14], [0.23, 0.21], [0.31, 0.34], [0.29, 0.44]], 4.2, 0.92)
  drawBolt([[0.27, 0.14], [0.35, 0.22], [0.39, 0.29]], 2.1, 0.72)
  drawBolt([[0.82, 0.04], [0.76, 0.18], [0.80, 0.26], [0.71, 0.38]], 3.2, 0.8)

  // 2. 远景翻涌深海怒涛
  ctx.fillStyle = '#092234'
  ctx.beginPath()
  ctx.moveTo(x, y + h)
  ctx.lineTo(x, y + h * 0.62)
  ctx.bezierCurveTo(x + w * 0.22, y + h * 0.44, x + w * 0.42, y + h * 0.72, x + w * 0.65, y + h * 0.56)
  ctx.bezierCurveTo(x + w * 0.82, y + h * 0.44, x + w * 0.94, y + h * 0.54, x + w, y + h * 0.62)
  ctx.lineTo(x + w, y + h)
  ctx.closePath()
  ctx.fill()

  // 3. 英雄主角：倾斜劈浪的三桅鎏金黑潮战舰（精细轮廓、层叠鼓风帆、暖金船尾楼窗、翘首海龙斜桅）
  ctx.save()
  ctx.translate(x + w * 0.52, y + h * 0.56)
  ctx.rotate(-0.14)
  const sc = w / 960
  ctx.scale(sc, sc)

  // 24K 铸金黑潮旗舰船壳（深焦金铜阴影 + 耀眼鎏金舷腹高光）
  const hullGrad = ctx.createLinearGradient(-220, -60, 240, 88)
  hullGrad.addColorStop(0, '#6b420b')
  hullGrad.addColorStop(0.32, '#e2ac3b')
  hullGrad.addColorStop(0.58, '#fff0b0')
  hullGrad.addColorStop(0.82, '#b97b18')
  hullGrad.addColorStop(1, '#4a2a06')
  ctx.fillStyle = hullGrad
  ctx.beginPath()
  ctx.moveTo(-240, -68)
  ctx.lineTo(-150, -28)
  ctx.lineTo(155, -26)
  ctx.lineTo(295, -86) // 尖锐翘首冲角
  ctx.quadraticCurveTo(235, 38, 130, 74)
  ctx.quadraticCurveTo(-20, 108, -190, 56)
  ctx.quadraticCurveTo(-232, 16, -240, -68)
  ctx.closePath()
  ctx.fill()
  // 鎏金腰线与船尾雕花楼
  ctx.strokeStyle = '#f5d073'
  ctx.lineWidth = 6
  ctx.beginPath()
  ctx.moveTo(-228, -22)
  ctx.quadraticCurveTo(0, 14, 248, -44)
  ctx.stroke()
  // 暖琥珀尾楼拱窗与炮窗火光
  ctx.fillStyle = '#ffb84d'
  for (const wx of [-212, -190, -168]) {
    ctx.fillRect(wx, -52, 14, 22)
  }
  for (const px of [-96, -38, 22, 82]) {
    ctx.fillRect(px, 8, 12, 10)
  }
  // 船首斜桅与海龙鎏金尖峰
  ctx.strokeStyle = '#d9a53f'
  ctx.lineWidth = 7
  ctx.beginPath()
  ctx.moveTo(190, -40)
  ctx.lineTo(355, -142)
  ctx.stroke()

  // 三根桅杆与饱受海风鼓荡的多层破帆
  const masts: [number, number, number, number][] = [[-110, -34, 265, 118], [8, -28, 330, 152], [118, -32, 235, 104]]
  for (const [mx, my, mh, sw] of masts) {
    ctx.strokeStyle = '#c89236'
    ctx.lineWidth = 8
    ctx.beginPath()
    ctx.moveTo(mx, my)
    ctx.lineTo(mx, my - mh)
    ctx.stroke()
    // 鼓风主帆（上层 + 下层双帆，带暖金光暗立体渐变）
    for (const [topR, hR, wR] of [[0.14, 0.36, 0.78], [0.54, 0.36, 1.0]] as const) {
      const sy0 = my - mh * (1 - topR)
      const sy1 = sy0 + mh * hR
      const sg = ctx.createLinearGradient(mx - sw * 0.4, sy0, mx + sw * wR, sy1)
      sg.addColorStop(0, '#fff2bc')
      sg.addColorStop(0.45, '#e8b648')
      sg.addColorStop(0.82, '#a86c16')
      sg.addColorStop(1, '#5c3608')
      ctx.fillStyle = sg
      ctx.beginPath()
      ctx.moveTo(mx - sw * 0.35 * wR, sy0)
      ctx.quadraticCurveTo(mx + sw * 0.25 * wR, sy0 - 12, mx + sw * 0.65 * wR, sy0 + 6)
      ctx.quadraticCurveTo(mx + sw * 0.92 * wR, (sy0 + sy1) / 2, mx + sw * 0.56 * wR, sy1)
      ctx.quadraticCurveTo(mx + sw * 0.1 * wR, sy1 - 14, mx - sw * 0.42 * wR, sy1 - 4)
      ctx.quadraticCurveTo(mx - sw * 0.12 * wR, (sy0 + sy1) / 2, mx - sw * 0.35 * wR, sy0)
      ctx.closePath()
      ctx.fill()
      // 帆面朱砂战纹
      ctx.strokeStyle = 'rgba(200, 53, 43, 0.78)'
      ctx.lineWidth = 6
      ctx.beginPath()
      ctx.moveTo(mx - sw * 0.28 * wR, (sy0 + sy1) * 0.5)
      ctx.quadraticCurveTo(mx + sw * 0.35 * wR, (sy0 + sy1) * 0.5 - 6, mx + sw * 0.62 * wR, (sy0 + sy1) * 0.5 + 4)
      ctx.stroke()
    }
  }
  // 主桅顶朱砂长尾战旗
  ctx.fillStyle = '#c8352b'
  ctx.beginPath()
  ctx.moveTo(8, -358)
  ctx.quadraticCurveTo(78, -372, 134, -342)
  ctx.quadraticCurveTo(72, -334, 8, -334)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  // 4. 浮世绘葛饰北斋风前景翻卷钩爪巨浪（三层深邃翡翠/鎏金/象牙白浪爪）
  const waveArc = (baseY: number, crestX: number, crestY: number, fillA: string, fillB: string, rim: string) => {
    const wg = ctx.createLinearGradient(x, y + h * crestY, x, y + h)
    wg.addColorStop(0, fillA)
    wg.addColorStop(1, fillB)
    ctx.fillStyle = wg
    ctx.beginPath()
    ctx.moveTo(x - 10, y + h + 10)
    ctx.lineTo(x - 10, y + h * baseY)
    ctx.bezierCurveTo(x + w * (crestX - 0.28), y + h * (crestY - 0.08), x + w * (crestX + 0.06), y + h * (crestY + 0.04), x + w * crestX, y + h * (crestY + 0.16))
    ctx.bezierCurveTo(x + w * (crestX + 0.16), y + h * (baseY + 0.12), x + w * 0.78, y + h * (baseY - 0.08), x + w + 10, y + h * (baseY + 0.04))
    ctx.lineTo(x + w + 10, y + h + 10)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = rim
    ctx.lineWidth = 7
    ctx.stroke()
  }
  waveArc(0.76, 0.34, 0.52, '#1ea8a8', '#08263b', 'rgba(243, 239, 227, 0.92)')
  waveArc(0.84, 0.74, 0.62, '#146f85', '#061829', 'rgba(245, 208, 115, 0.88)')
  waveArc(0.92, 0.48, 0.76, '#0d3d57', '#040d18', 'rgba(243, 239, 227, 0.95)')

  // 飞溅海沫星点
  let s = 1337
  for (let i = 0; i < 42; i++) {
    s = (s * 1664525 + 1013904223) >>> 0
    const rx = (s & 1023) / 1024
    s = (s * 1664525 + 1013904223) >>> 0
    const ry = (s & 1023) / 1024
    ctx.fillStyle = i % 3 === 0 ? 'rgba(245, 208, 115, 0.85)' : 'rgba(243, 239, 227, 0.75)'
    ctx.beginPath()
    ctx.arc(x + w * (0.08 + rx * 0.84), y + h * (0.48 + ry * 0.42), 2.5 + (i % 5) * 1.4, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

export function renderStormPoster(canvas: HTMLCanvasElement, data: StormPosterData): void {
  if (!canvas || typeof canvas.getContext !== 'function') return
  const m = posterMetrics(data)
  canvas.width = m.width
  canvas.height = m.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // 深海藏青纸纹底
  ctx.fillStyle = INK.navy
  ctx.fillRect(0, 0, m.width, m.height)
  let seed = 42
  const lcg = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < 1100; i++) {
    ctx.fillStyle = i % 3 === 0 ? 'rgba(217,165,63,0.05)' : 'rgba(242,234,216,0.04)'
    ctx.fillRect(lcg() * m.width, lcg() * m.height, 2, 2)
  }
  if (m.gilded) {
    ctx.strokeStyle = 'rgba(245,208,115,0.09)'
    ctx.lineWidth = 3
    for (let row = 0; row < 16; row++) {
      const yy = 90 + row * 88
      ctx.beginPath()
      for (let i = 0; i < 12; i++) {
        const x0 = i * 96 - (row % 2) * 48
        ctx.moveTo(x0, yy)
        ctx.quadraticCurveTo(x0 + 48, yy - 30, x0 + 96, yy)
      }
      ctx.stroke()
    }
  }

  // 上半画幅：真实截图或浮世绘怒海兜底
  const hero = m.hero
  ctx.save()
  roundRect(ctx, hero.x, hero.y, hero.w, hero.h, 14)
  ctx.clip()
  let drewSnapshot = false
  if (m.heroIsSnapshot && typeof Image !== 'undefined') {
    const url = data.snapshotDataUrl as string
    let img = posterImages.get(url)
    if (!img) {
      img = new Image()
      posterImages.set(url, img)
      img.onload = () => renderStormPoster(canvas, data)
      img.src = url
    }
    if (img.complete && img.naturalWidth > 0) {
      const scale = Math.max(hero.w / img.naturalWidth, hero.h / img.naturalHeight)
      const dw = img.naturalWidth * scale
      const dh = img.naturalHeight * scale
      ctx.drawImage(img, hero.x + (hero.w - dw) / 2, hero.y + (hero.h - dh) / 2, dw, dh)
      drewSnapshot = true
    }
  }
  if (!drewSnapshot) drawFallbackSea(ctx, hero)
  const shade = ctx.createLinearGradient(0, hero.y + hero.h - 180, 0, hero.y + hero.h)
  shade.addColorStop(0, 'rgba(11,26,42,0)')
  shade.addColorStop(1, 'rgba(11,26,42,0.55)')
  ctx.fillStyle = shade
  ctx.fillRect(hero.x, hero.y + hero.h - 180, hero.w, 180)
  ctx.restore()
  ctx.strokeStyle = m.gilded ? INK.gold : INK.bronze
  ctx.lineWidth = 3
  roundRect(ctx, hero.x, hero.y, hero.w, hero.h, 14)
  ctx.stroke()

  // 左上航海坐标章
  ctx.save()
  ctx.fillStyle = 'rgba(16,36,56,0.62)'
  roundRect(ctx, m.coord.x, m.coord.y, 368, 86, 8)
  ctx.fill()
  ctx.strokeStyle = 'rgba(217,165,63,0.85)'
  ctx.lineWidth = 2
  roundRect(ctx, m.coord.x, m.coord.y, 368, 86, 8)
  ctx.stroke()
  ctx.fillStyle = INK.ivory
  ctx.font = '600 27px Rockwell, Georgia, serif'
  ctx.textBaseline = 'middle'
  ctx.fillText(m.coord.text, m.coord.x + 20, m.coord.y + 30)
  ctx.fillStyle = INK.bronze
  ctx.font = '500 23px "PingFang SC", "Hiragino Sans GB", sans-serif'
  ctx.fillText(m.coord.place, m.coord.x + 20, m.coord.y + 62)
  ctx.restore()

  // 右上评级方印
  ctx.save()
  const st = m.stamp
  ctx.translate(st.x + st.size / 2, st.y + st.size / 2)
  ctx.rotate(-0.07)
  ctx.fillStyle = 'rgba(16,36,56,0.5)'
  ctx.fillRect(-st.size / 2, -st.size / 2, st.size, st.size)
  ctx.strokeStyle = m.sealColor
  ctx.lineWidth = 8
  ctx.strokeRect(-st.size / 2, -st.size / 2, st.size, st.size)
  ctx.lineWidth = 2
  ctx.strokeRect(-st.size / 2 + 12, -st.size / 2 + 12, st.size - 24, st.size - 24)
  ctx.fillStyle = m.sealColor
  const gradeSize = st.text.length >= 3 ? 58 : st.text.length === 2 ? 72 : 92
  ctx.font = `700 ${gradeSize}px Rockwell, Georgia, serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(st.text, 0, 4)
  ctx.restore()

  // 称号与副行
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = INK.ivory
  ctx.font = `700 ${m.title.size}px Rockwell, "Songti SC", "PingFang SC", serif`
  ctx.fillText(m.title.text, m.title.x, m.title.y)
  if (m.sub.text) {
    ctx.fillStyle = INK.teal
    ctx.font = '500 30px "PingFang SC", "Hiragino Sans GB", sans-serif'
    ctx.fillText(m.sub.text, m.sub.x, m.sub.y)
  }

  // 四列铜铭数据栏
  for (const c of m.stats.cols) {
    const px = c.x + 6
    const pw = c.w - 12
    ctx.fillStyle = INK.navyDeep
    roundRect(ctx, px, m.stats.y, pw, m.stats.h, 10)
    ctx.fill()
    ctx.strokeStyle = 'rgba(217,165,63,0.8)'
    ctx.lineWidth = 2
    roundRect(ctx, px, m.stats.y, pw, m.stats.h, 10)
    ctx.stroke()
    ctx.fillStyle = 'rgba(242,234,216,0.72)'
    ctx.font = '500 25px "PingFang SC", "Hiragino Sans GB", sans-serif'
    ctx.fillText(c.label, px + 18, m.stats.y + 38)
    ctx.fillStyle = INK.gold
    ctx.font = `700 ${c.size}px Rockwell, Georgia, serif`
    ctx.fillText(c.value, px + 18, m.stats.y + 96)
    if (c.sub) {
      ctx.fillStyle = INK.teal
      ctx.font = '500 22px "PingFang SC", "Hiragino Sans GB", sans-serif'
      ctx.fillText(c.sub, px + 18, m.stats.y + 130)
    }
  }

  // 深海秘宝刻槽
  const rl = m.relic
  ctx.fillStyle = INK.ivory
  ctx.font = '600 28px "PingFang SC", "Hiragino Sans GB", sans-serif'
  ctx.fillText(rl.label, rl.x, rl.y + 40)
  ctx.fillStyle = INK.bronze
  ctx.font = '700 28px Rockwell, Georgia, serif'
  ctx.textAlign = 'right'
  ctx.fillText(rl.text, rl.x + rl.w, rl.y + 40)
  ctx.textAlign = 'left'
  const slotX = rl.x + 160
  const slotW = rl.w - 320
  const slots = Math.max(1, Math.min(rl.total || 1, 16))
  const gap = 8
  const sw = (slotW - gap * (slots - 1)) / slots
  for (let i = 0; i < slots; i++) {
    const filled = rl.total > 0 && i / slots < rl.ratio
    const xx = slotX + i * (sw + gap)
    if (filled) {
      ctx.fillStyle = INK.gold
      roundRect(ctx, xx, rl.y + 18, sw, 28, 4)
      ctx.fill()
    } else {
      ctx.strokeStyle = 'rgba(217,165,63,0.5)'
      ctx.lineWidth = 2
      roundRect(ctx, xx, rl.y + 18, sw, 28, 4)
      ctx.stroke()
    }
  }

  // 复古船票齿孔底栏
  const tk = m.ticket
  ctx.fillStyle = INK.ivory
  roundRect(ctx, tk.x, tk.y, tk.w, tk.h, 10)
  ctx.fill()
  ctx.fillStyle = INK.navy
  for (let px = tk.x + 18; px < tk.x + tk.w - 10; px += 36) {
    ctx.beginPath()
    ctx.arc(px, tk.y, 7, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = INK.navy
  ctx.font = '600 30px "PingFang SC", "Hiragino Sans GB", sans-serif'
  ctx.fillText(tk.text, tk.x + 28, tk.y + 48)
  ctx.fillStyle = 'rgba(16,36,56,0.66)'
  ctx.font = '500 22px "PingFang SC", "Hiragino Sans GB", sans-serif'
  ctx.fillText(tk.balanceText, tk.x + 28, tk.y + 82)
  ctx.fillStyle = INK.crimson
  ctx.font = '700 40px Rockwell, Georgia, serif'
  ctx.textAlign = 'right'
  ctx.fillText(tk.earnedText, tk.x + tk.w - 28, tk.y + 62)
  ctx.textAlign = 'left'

  // 外围双边框 + 四角铆钉（鎏金升格）
  const f = m.frame
  ctx.strokeStyle = m.gilded ? INK.gold : INK.bronze
  ctx.lineWidth = m.gilded ? 8 : 6
  ctx.strokeRect(f.outer, f.outer, m.width - f.outer * 2, m.height - f.outer * 2)
  ctx.lineWidth = 2
  ctx.strokeStyle = m.gilded ? 'rgba(245,208,115,0.8)' : 'rgba(217,165,63,0.7)'
  ctx.strokeRect(f.inner, f.inner, m.width - f.inner * 2, m.height - f.inner * 2)
  const corners: [number, number][] = [
    [f.inner, f.inner],
    [m.width - f.inner, f.inner],
    [f.inner, m.height - f.inner],
    [m.width - f.inner, m.height - f.inner],
  ]
  for (const [cx, cy] of corners) {
    ctx.fillStyle = m.gilded ? INK.gold : INK.bronze
    ctx.beginPath()
    ctx.arc(cx, cy, f.rivetR, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(242,234,216,0.85)'
    ctx.beginPath()
    ctx.arc(cx - 2.5, cy - 2.5, 2.6, 0, Math.PI * 2)
    ctx.fill()
  }
  if (m.gilded) drawTrident(ctx, m.width / 2, f.outer + 2, 46, INK.gold)
}

export function captureCanvasSnapshot(source?: HTMLCanvasElement | null): string | null {
  if (typeof document === 'undefined') return null
  try {
    const canvas = source ?? document.querySelector('canvas')
    if (!canvas || typeof canvas.toDataURL !== 'function') return null
    const url = canvas.toDataURL('image/jpeg', 0.86)
    return typeof url === 'string' && url.startsWith('data:image') ? url : null
  } catch {
    return null
  }
}

export function downloadPosterPng(data: StormPosterData): boolean {
  if (typeof document === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    renderStormPoster(canvas, data)
    const url = canvas.toDataURL('image/png')
    if (typeof url !== 'string' || !url.startsWith('data:image')) return false
    const a = document.createElement('a')
    a.href = url
    a.download = posterMetrics(data).fileName
    a.click()
    a.remove()
    return true
  } catch {
    return false
  }
}

/* ---------------- 主 HUD ---------------- */

const STYLE_ID = 'mld-storm-style'
const CUE_POOL = 16

const SVG = {
  compass:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 6.4l2.2 5.6-2.2 5.6-2.2-5.6z" fill="currentColor" stroke="none"/><path d="M12 1.6v1.8M12 20.6v1.8M1.6 12h1.8M20.6 12h1.8"/></svg>',
  trident:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 22V4M12 4l-1.7 2M12 4l1.7 2M6.5 4v3.5C6.5 10.5 9 12.5 12 12.5s5.5-2 5.5-5V4M6.5 4L5 5.7M6.5 4L8 5.7M17.5 4L19 5.7M17.5 4L16 5.7M9.5 18.5h5"/></svg>',
  wave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 10c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M2 15.5c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/></svg>',
  seal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="4.5" y="4.5" width="15" height="15" rx="2"/><rect x="8" y="8" width="8" height="8" rx="1"/><path d="M12 8v8M8 12h8"/></svg>',
  chest:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="4" y="9.5" width="16" height="9.5" rx="1.5"/><path d="M4 13.5h16M12 11.5v4M4 9.5C4 6.5 7.5 4.5 12 4.5s8 2 8 5"/></svg>',
  download:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v10m0 0l-4-4m4 4l4-4M5 19.5h14"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
}

const CSS = `
.mld-storm{position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:9999;font-family:var(--mld-disp,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif);color:var(--mld-cream,#f2ead8);}
.mld-storm [hidden]{display:none !important;}
.mld-storm .storm-plate{background:var(--mld-navy,#102438);border-radius:10px;box-shadow:inset 0 0 0 2px #d9a53f,inset 0 0 0 4px var(--mld-navy,#102438),0 3px 0 rgba(6,14,24,.55);}
.mld-storm .storm-ico{display:inline-flex;width:18px;height:18px;color:#d9a53f;flex:none;}
.mld-storm .storm-ico svg{width:100%;height:100%;display:block;}
.mld-storm .storm-num{font-family:var(--mld-num,Rockwell,Georgia,"PingFang SC",serif);}
.mld-storm .storm-plaque{position:absolute;left:calc(14px + env(safe-area-inset-left,0px));top:calc(88px + env(safe-area-inset-top,0px));min-width:212px;padding:10px 14px 12px;}
.mld-storm .storm-plaque-head{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700;letter-spacing:.06em;}
.mld-storm .storm-rank{margin-left:auto;font-size:12px;color:#2fb5a5;font-weight:600;white-space:nowrap;}
.mld-storm .storm-track{height:4px;margin:8px 0 6px;border-radius:2px;background:rgba(242,234,216,.16);overflow:hidden;}
.mld-storm .storm-track i{display:block;height:100%;width:100%;border-radius:2px;background:#d9a53f;transform-origin:left center;transform:scaleX(0);}
.mld-storm .storm-score-row{display:flex;align-items:baseline;gap:10px;}
.mld-storm .storm-score{font-size:26px;font-weight:700;color:#f5d073;line-height:1.1;}
.mld-storm .storm-combo{font-size:12px;color:#2fb5a5;font-weight:600;white-space:nowrap;}
.mld-storm .storm-charge-row{display:flex;align-items:center;gap:8px;margin-top:6px;}
.mld-storm .storm-charge-label{font-size:11px;color:rgba(242,234,216,.7);flex:none;}
.mld-storm .storm-charge{flex:1;height:5px;border-radius:3px;background:rgba(242,234,216,.14);overflow:hidden;}
.mld-storm .storm-charge i{display:block;height:100%;width:100%;background:#2fb5a5;transform-origin:left center;transform:scaleX(0);}
.mld-storm .storm-overdrive .storm-charge i{background:#f5d073;}
.mld-storm .storm-helm{position:absolute;left:50%;bottom:calc(134px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);width:min(380px,60vw);height:48px;}
.mld-storm .storm-helm-track{position:absolute;left:14px;right:14px;top:50%;height:2px;background:rgba(242,234,216,.22);}
.mld-storm .storm-helm-mid{position:absolute;left:50%;top:8px;bottom:8px;width:2px;transform:translateX(-50%);background:rgba(217,165,63,.5);}
.mld-storm .storm-layer{position:absolute;left:14px;right:14px;top:0;bottom:0;}
.mld-storm .storm-needle{position:absolute;left:50%;top:7px;width:4px;height:40px;border-radius:2px;background:#f5d073;transform:translateX(-50%);box-shadow:0 0 6px rgba(245,208,115,.6);}
.mld-storm .storm-overdrive .storm-needle{background:#c8352b;box-shadow:0 0 8px rgba(200,53,43,.7);}
.mld-storm .storm-cue-dot{position:absolute;left:50%;top:50%;width:13px;height:13px;border-radius:3px;transform:translate(-50%,-50%) rotate(45deg);}
.mld-storm .storm-cue-azure{background:#2fb5a5;}
.mld-storm .storm-cue-amber{background:#d9a53f;}
.mld-storm .storm-cue-crimson{background:#c8352b;}
.mld-storm .storm-cue-chest{background:#f5d073;box-shadow:0 0 6px rgba(245,208,115,.8);}
.mld-storm .storm-cue-boss{background:#c8352b;box-shadow:0 0 0 2px #f5d073;}
.mld-storm .storm-tiers{position:absolute;left:50%;top:calc(16px + env(safe-area-inset-top,0px));transform:translateX(-50%);display:flex;gap:10px;}
.mld-storm .storm-tier{pointer-events:auto;display:flex;flex-direction:column;align-items:center;gap:3px;min-width:96px;min-height:64px;padding:8px 12px;border:0;cursor:pointer;background:var(--mld-navy,#102438);color:var(--mld-cream,#f2ead8);border-radius:10px;box-shadow:inset 0 0 0 2px rgba(217,165,63,.65),0 3px 0 rgba(6,14,24,.55);font-family:inherit;}
.mld-storm .storm-tier:disabled{opacity:.45;cursor:default;}
.mld-storm .storm-tier.is-selected{box-shadow:inset 0 0 0 2px #f5d073,inset 0 0 0 4px var(--mld-navy,#102438),0 3px 0 rgba(6,14,24,.55);}
.mld-storm .storm-tier.is-selected .storm-tier-label{color:#f5d073;}
.mld-storm .storm-tier-label{font-size:13px;font-weight:700;display:flex;align-items:center;gap:5px;}
.mld-storm .storm-tier-cost{font-size:12px;color:#d9a53f;font-weight:600;}
.mld-storm .storm-tier-tag{font-size:10px;color:#2fb5a5;}
.mld-storm .storm-key{font-size:10px;color:rgba(242,234,216,.55);font-family:var(--mld-num,Rockwell,Georgia,serif);}
html[data-input-mode="touch"] .mld-storm .storm-key{display:none;}
.mld-storm .storm-judge{position:absolute;left:50%;top:23%;transform:translateX(-50%);padding:8px 22px;font-size:40px;font-weight:700;letter-spacing:.12em;border-radius:8px;background:rgba(16,36,56,.82);animation:storm-judge-pop .9s ease-out forwards;}
.mld-storm .storm-judge-perfect{color:#f5d073;box-shadow:inset 0 0 0 3px #f5d073;}
.mld-storm .storm-judge-great{color:#2fb5a5;box-shadow:inset 0 0 0 3px #2fb5a5;}
.mld-storm .storm-judge-miss{color:#c8352b;box-shadow:inset 0 0 0 3px #c8352b;}
@keyframes storm-judge-pop{0%{opacity:0;transform:translateX(-50%) scale(1.7);}18%{opacity:1;transform:translateX(-50%) scale(1);}70%{opacity:1;}100%{opacity:0;transform:translateX(-50%) scale(.94);}}
.mld-storm .storm-fortune{position:absolute;right:calc(16px + env(safe-area-inset-right,0px));top:calc(76px + env(safe-area-inset-top,0px));max-width:262px;padding:12px 14px;animation:storm-fortune-in .35s ease-out;}
.mld-storm .storm-fortune-head{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700;color:#f5d073;}
.mld-storm .storm-fortune-tier{margin-left:auto;font-size:11px;color:#d9a53f;font-weight:600;}
.mld-storm .storm-fortune-line{margin-top:6px;font-size:12.5px;line-height:1.55;color:var(--mld-cream,#f2ead8);}
.mld-storm .storm-fortune-bonus{margin-top:5px;font-size:12px;font-weight:600;color:#2fb5a5;}
@keyframes storm-fortune-in{from{opacity:0;transform:translateY(-8px);}to{opacity:1;transform:none;}}
.mld-storm .storm-result{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:radial-gradient(ellipse at center,rgba(7,16,28,.92) 0%,rgba(2,6,12,.97) 100%);pointer-events:auto;}
.mld-storm .storm-card{pointer-events:auto;width:min(760px,94vw);max-height:90vh;overflow:hidden;padding:22px 24px 18px;border-radius:10px;background:radial-gradient(circle at 14px 14px,#f5d073 0,#9a6c22 3.2px,#1c1208 4.4px,transparent 5px),radial-gradient(circle at calc(100% - 14px) 14px,#f5d073 0,#9a6c22 3.2px,#1c1208 4.4px,transparent 5px),radial-gradient(circle at 14px calc(100% - 14px),#f5d073 0,#9a6c22 3.2px,#1c1208 4.4px,transparent 5px),radial-gradient(circle at calc(100% - 14px) calc(100% - 14px),#f5d073 0,#9a6c22 3.2px,#1c1208 4.4px,transparent 5px),repeating-linear-gradient(135deg,rgba(217,165,63,.06) 0 2px,rgba(0,0,0,0) 2px 7px),linear-gradient(155deg,#2a1d12 0%,#19130f 45%,#101c28 100%);box-shadow:inset 0 0 0 2.5px #c89438,inset 0 0 0 6px #2a1c0e,inset 0 0 0 7.5px rgba(245,208,115,.45),0 24px 60px rgba(0,0,0,.82);}
.mld-storm .storm-card-head{display:flex;align-items:center;gap:10px;font-size:15px;font-weight:700;letter-spacing:.1em;color:#f5d073;padding-bottom:11px;border-bottom:1.5px solid rgba(217,165,63,.42);}
.mld-storm .storm-card-grade{padding:2px 11px;border-radius:4px;font-size:15px;font-weight:700;font-family:var(--mld-num,Rockwell,Georgia,serif);background:rgba(12,8,4,.55);}
.mld-storm .storm-card-grade.is-gold{color:#f5d073;box-shadow:inset 0 0 0 2px #f5d073;}
.mld-storm .storm-card-grade.is-red{color:#e0493c;box-shadow:inset 0 0 0 2px #e0493c;}
.mld-storm .storm-card-tickets{margin-left:auto;font-size:13px;font-weight:700;color:#f5d073;}
.mld-storm .storm-card-body{display:flex;gap:22px;margin-top:16px;align-items:stretch;}
.mld-storm .storm-thumb{flex:none;width:264px;height:352px;border-radius:6px;overflow:hidden;box-shadow:inset 0 0 0 2.5px #d9a53f,0 12px 28px rgba(0,0,0,.68);display:flex;align-items:center;justify-content:center;background:#071320;color:#2fb5a5;}
.mld-storm .storm-thumb img,.mld-storm .storm-thumb canvas{width:100%;height:100%;object-fit:cover;display:block;}
.mld-storm .storm-thumb .storm-ico{width:56px;height:56px;}
.mld-storm .storm-info{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:space-between;padding:4px 0;}
.mld-storm .storm-result-title{font-size:22px;font-weight:700;color:#f5d073;letter-spacing:.05em;line-height:1.25;}
.mld-storm .storm-result-score{font-size:40px;font-weight:700;color:#fff6e2;line-height:1.08;margin-top:4px;text-shadow:0 2px 0 rgba(0,0,0,.5);}
.mld-storm .storm-result-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 14px;margin-top:12px;padding:10px 12px;border-radius:6px;background:linear-gradient(180deg,rgba(16,12,8,.72),rgba(10,18,28,.78));box-shadow:inset 0 0 0 1.5px rgba(217,165,63,.38);font-size:12.5px;color:rgba(242,234,216,.82);}
.mld-storm .storm-result-meta b{color:#f5d073;font-weight:700;float:right;}
.mld-storm .storm-result-relic{margin-top:10px;padding:6px 10px;border-radius:5px;background:rgba(47,181,165,.12);box-shadow:inset 3px 0 #2fb5a5;font-size:12.5px;color:#8ee4d8;font-weight:600;}
.mld-storm .storm-board{margin-top:12px;border-top:1.5px dashed rgba(217,165,63,.42);padding-top:10px;}
.mld-storm .storm-board-row{display:flex;align-items:baseline;gap:8px;font-size:12.5px;line-height:1.7;color:rgba(242,234,216,.85);}
.mld-storm .storm-board-row.is-me{color:#f5d073;font-weight:700;}
.mld-storm .storm-board-rank{width:18px;flex:none;color:#d9a53f;font-family:var(--mld-num,Rockwell,Georgia,serif);}
.mld-storm .storm-board-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.mld-storm .storm-board-score{font-family:var(--mld-num,Rockwell,Georgia,serif);}
.mld-storm .storm-card-foot{display:flex;gap:10px;margin-top:12px;flex-wrap:wrap;}
.mld-storm .storm-btn{pointer-events:auto;display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 16px;border:0;border-radius:9px;cursor:pointer;font-family:inherit;font-size:13px;font-weight:700;background:#d9a53f;color:#102438;box-shadow:0 3px 0 rgba(6,14,24,.55);}
.mld-storm .storm-btn .storm-ico{color:#102438;width:16px;height:16px;}
.mld-storm .storm-btn.is-line{background:var(--mld-navy,#102438);color:#f5d073;box-shadow:inset 0 0 0 2px #d9a53f,0 3px 0 rgba(6,14,24,.55);}
.mld-storm .storm-btn.is-line .storm-ico{color:#f5d073;}
.mld-storm .storm-btn.is-ghost{background:transparent;color:rgba(242,234,216,.8);box-shadow:inset 0 0 0 1.5px rgba(242,234,216,.4);}
.mld-storm .storm-btn.is-ghost .storm-ico{color:rgba(242,234,216,.8);}
@media (max-width:600px){
.mld-storm .storm-card-body{flex-direction:column;}
.mld-storm .storm-thumb{width:100%;height:110px;}
.mld-storm .storm-plaque{min-width:180px;padding:8px 12px 10px;}
.mld-storm .storm-score{font-size:22px;}
.mld-storm .storm-judge{font-size:32px;top:20%;}
.mld-storm .storm-tier{min-width:84px;padding:7px 9px;}
}
`

function el(tag: string, cls: string): HTMLElement {
  const node = document.createElement(tag)
  node.className = cls
  return node
}

function ico(name: keyof typeof SVG): HTMLElement {
  const span = el('span', 'storm-ico')
  span.innerHTML = SVG[name]
  return span
}

export function createStormHud(callbacks: StormHudCallbacks = {}, host?: HTMLElement | null): StormHud {
  if (typeof document === 'undefined') {
    return {
      setRide() {},
      setResult() {},
      setFortune() {},
      isModalOpen() {
        return false
      },
      dispose() {},
    }
  }

  let disposed = false
  let modalOpen = false
  let lastView: StormHudRideView | null = null
  let judgeSeq = -1
  let tierSig = ''

  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  const root = el('div', 'mld-storm')

  // 左上珐琅战牌
  const ride = el('div', 'storm-ride')
  ride.hidden = true
  const plaque = el('div', 'storm-plaque storm-plate')
  const plaqueHead = el('div', 'storm-plaque-head')
  const actLabel = el('span', 'storm-act')
  const rankEl = el('span', 'storm-rank storm-num')
  plaqueHead.append(ico('compass'), actLabel, rankEl)
  const progressTrack = el('div', 'storm-track')
  const progressFill = document.createElement('i')
  progressTrack.append(progressFill)
  const scoreRow = el('div', 'storm-score-row')
  const scoreEl = el('span', 'storm-score storm-num')
  const comboEl = el('span', 'storm-combo')
  scoreRow.append(scoreEl, comboEl)
  const chargeRow = el('div', 'storm-charge-row')
  const chargeLabel = el('span', 'storm-charge-label')
  chargeLabel.textContent = '浪能'
  const chargeTrack = el('div', 'storm-charge')
  const chargeFill = document.createElement('i')
  chargeTrack.append(chargeFill)
  chargeRow.append(chargeLabel, chargeTrack)
  plaque.append(plaqueHead, progressTrack, scoreRow, chargeRow)

  // 中下铜罗盘节奏舵条
  const helm = el('div', 'storm-helm storm-plate')
  const helmTrack = el('div', 'storm-helm-track')
  const helmMid = el('div', 'storm-helm-mid')
  helm.append(helmTrack, helmMid)
  const cueLayers: HTMLElement[] = []
  const cueDots: HTMLElement[] = []
  for (let i = 0; i < CUE_POOL; i++) {
    const layer = el('div', 'storm-layer')
    const dot = el('i', 'storm-cue-dot')
    layer.append(dot)
    layer.hidden = true
    helm.append(layer)
    cueLayers.push(layer)
    cueDots.push(dot)
  }
  const needleLayer = el('div', 'storm-layer')
  const needle = el('i', 'storm-needle')
  needleLayer.append(needle)
  helm.append(needleLayer)

  // prepare 段升舱铜印
  const tiers = el('div', 'storm-tiers')
  tiers.hidden = true

  // 瞬时判定大印
  const judge = el('div', 'storm-judge storm-num')
  judge.hidden = true

  ride.append(plaque, helm, tiers, judge)

  // 右上运势轻卡片
  const fortune = el('div', 'storm-fortune storm-plate')
  fortune.hidden = true
  const fortuneHead = el('div', 'storm-fortune-head')
  const fortuneTitle = el('span', 'storm-fortune-title')
  const fortuneTier = el('span', 'storm-fortune-tier')
  fortuneHead.append(ico('compass'), fortuneTitle, fortuneTier)
  const fortuneLine = el('div', 'storm-fortune-line')
  const fortuneBonus = el('div', 'storm-fortune-bonus')
  fortune.append(fortuneHead, fortuneLine, fortuneBonus)

  // 结算战报卡
  const result = el('div', 'storm-result')
  result.hidden = true

  root.append(ride, fortune, result)
  ;(host ?? document.body).append(root)

  function closeResult(): void {
    result.hidden = true
    modalOpen = false
    callbacks.onCloseModal?.()
  }

  const offKeys = claimKeys('pirate.storm', {
    tier: 'panel',
    active: () => !disposed && modalOpen,
    close: () => closeResult(),
  })

  function buildTiers(view: StormHudRideView): void {
    const sig =
      view.tiers
        .map(
          t => `${t.id}:${t.selected ? 1 : 0}:${t.affordable ? 1 : 0}:${t.cost}:${t.label}:${t.tag}:${t.trial ? 1 : 0}`,
        )
        .join('|') + (view.canSelectTier ? 'y' : 'n')
    if (sig === tierSig) return
    tierSig = sig
    tiers.textContent = ''
    view.tiers.slice(0, 3).forEach((t, i) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'storm-tier' + (t.selected ? ' is-selected' : '')
      btn.disabled = !view.canSelectTier || !t.affordable
      const label = el('span', 'storm-tier-label')
      label.append(ico(t.id === 'poseidon' ? 'trident' : t.id === 'gilded' ? 'seal' : 'wave'))
      const labelText = el('span', '')
      labelText.textContent = t.label
      label.append(labelText)
      const cost = el('span', 'storm-tier-cost storm-num')
      cost.textContent = t.trial ? '试航' : t.cost > 0 ? `${t.cost} 券` : '免费'
      const tag = el('span', 'storm-tier-tag')
      tag.textContent = t.tag
      const key = el('span', 'storm-key')
      key.textContent = `[${i + 1}]`
      btn.append(label, cost, tag, key)
      btn.addEventListener('click', () => {
        if (disposed || !lastView || !lastView.canSelectTier || !t.affordable) return
        callbacks.onSelectTier?.(t.id)
      })
      tiers.append(btn)
    })
  }

  function setRide(view: StormHudRideView | null): void {
    if (disposed) return
    lastView = view
    if (!view) {
      ride.hidden = true
      judge.hidden = true
      judgeSeq = -1
      return
    }
    ride.hidden = false
    actLabel.textContent = view.actLabel
    rankEl.textContent = `第 ${Math.max(1, Math.round(num(view.rank, 1)))} / ${Math.max(1, Math.round(num(view.totalRiders, 1)))}`
    progressFill.style.transform = `scaleX(${clamp01(num(view.progress)).toFixed(3)})`
    scoreEl.textContent = formatStormScore(view.score)
    comboEl.textContent = view.combo > 0 ? `${Math.round(num(view.combo))} 连击 ×${num(view.mult, 1)}` : '—'
    chargeFill.style.transform = `scaleX(${clamp01(num(view.charge)).toFixed(3)})`
    helm.classList.toggle('storm-overdrive', !!view.overdrive)
    plaque.classList.toggle('storm-overdrive', !!view.overdrive)
    needleLayer.style.transform = `translateX(${(clamp(num(view.helm), -1, 1) * 50).toFixed(2)}%)`
    const cues = view.cues ?? []
    for (let i = 0; i < CUE_POOL; i++) {
      const c = cues[i]
      const layer = cueLayers[i]
      if (!c || c.hit) {
        layer.hidden = true
        continue
      }
      layer.hidden = false
      layer.style.transform = `translateX(${(clamp(num(c.lane), -1, 1) * 50).toFixed(2)}%)`
      const near = clamp01(1 - Math.max(0, num(c.eta)) / 6)
      const dot = cueDots[i]
      dot.className = `storm-cue-dot storm-cue-${c.kind}`
      dot.style.opacity = (0.35 + 0.65 * near).toFixed(2)
      dot.style.transform = `translate(-50%,-50%) rotate(45deg) scale(${(0.7 + 0.6 * near).toFixed(2)})`
    }
    const showTiers = view.act === 'prepare'
    tiers.hidden = !showTiers
    if (showTiers) buildTiers(view)
    if (view.judge) {
      if (view.judge.seq !== judgeSeq) {
        judgeSeq = view.judge.seq
        judge.textContent = view.judge.text
        judge.className = `storm-judge storm-num storm-judge-${view.judge.grade}`
        judge.hidden = false
        judge.style.animation = 'none'
        void judge.offsetWidth
        judge.style.animation = ''
      }
    } else {
      judge.hidden = true
      judgeSeq = -1
    }
  }

  function setResult(data: StormPosterData | null): void {
    if (disposed) return
    if (!data) {
      result.hidden = true
      modalOpen = false
      return
    }
    const m = posterMetrics(data)
    modalOpen = true
    result.hidden = false
    result.textContent = ''
    const card = el('div', 'storm-card storm-plate')

    const head = el('div', 'storm-card-head')
    const headTitle = el('span', '')
    headTitle.textContent = '惊涛骇浪 · 航行战报'
    const gradeChip = el('span', 'storm-card-grade ' + (m.sealGold ? 'is-gold' : 'is-red'))
    gradeChip.textContent = m.grade
    const tickets = el('span', 'storm-card-tickets storm-num')
    tickets.textContent = m.ticket.earnedText
    head.append(ico('wave'), headTitle, gradeChip, tickets)

    const body = el('div', 'storm-card-body')
    const thumb = el('div', 'storm-thumb')
    // 左侧直接渲染完整 3:4 竖版纪念大片真图（优先合成实时 3D 抓拍或浮世绘怒海黄金旗舰）
    const previewCanvas = document.createElement('canvas') as HTMLCanvasElement
    if (typeof previewCanvas.getContext === 'function' && previewCanvas.getContext('2d')) {
      renderStormPoster(previewCanvas, data)
      thumb.append(previewCanvas)
    } else if (m.heroIsSnapshot) {
      const img = document.createElement('img')
      img.setAttribute('src', data.snapshotDataUrl as string)
      img.setAttribute('alt', '高光抓拍')
      thumb.append(img)
    } else {
      thumb.append(ico('wave'))
    }
    const info = el('div', 'storm-info')
    const title = el('div', 'storm-result-title')
    title.textContent = m.title.text
    const score = el('div', 'storm-result-score storm-num')
    score.textContent = m.scoreText
    const meta = el('div', 'storm-result-meta')
    const metaItems: [string, string][] = [
      ['最高连击', String(Math.max(0, Math.round(num(data.maxCombo))))],
      ['完美率', `${m.perfectPct}%`],
      ['峰值 G', `${Math.max(0, num(data.peakG)).toFixed(1)}`],
      ['排名', `#${Math.max(1, Math.round(num(data.rank, 1)))} · ${m.beatText}`],
    ]
    for (const [k, v] of metaItems) {
      const item = el('span', '')
      item.textContent = `${k} `
      const b = document.createElement('b')
      b.textContent = v
      item.append(b)
      meta.append(item)
    }
    const relic = el('div', 'storm-result-relic')
    relic.textContent =
      `深海秘宝 ${m.relic.text}` +
      (typeof data.newRelicName === 'string' && data.newRelicName ? ` · 新获「${data.newRelicName}」` : '')
    const board = el('div', 'storm-board')
    ;(data.board ?? []).slice(0, 4).forEach((row, i) => {
      const line = el('div', 'storm-board-row' + (row.me ? ' is-me' : ''))
      const rk = el('span', 'storm-board-rank')
      rk.textContent = String(i + 1)
      const name = el('span', 'storm-board-name')
      name.textContent = row.name
      const sc = el('span', 'storm-board-score')
      sc.textContent = formatStormScore(row.score)
      line.append(rk, name, sc)
      board.append(line)
    })
    info.append(title, score, meta, relic, board)
    body.append(thumb, info)

    const foot = el('div', 'storm-card-foot')
    const exportBtn = document.createElement('button')
    exportBtn.type = 'button'
    exportBtn.className = 'storm-btn'
    exportBtn.append(ico('download'))
    const exportText = el('span', '')
    exportText.textContent = '保存高清大片'
    exportBtn.append(exportText)
    exportBtn.addEventListener('click', () => {
      if (disposed) return
      if (callbacks.onExportPoster) callbacks.onExportPoster()
      else downloadPosterPng(data)
    })
    foot.append(exportBtn)
    if (!m.gilded) {
      const upgradeBtn = document.createElement('button')
      upgradeBtn.type = 'button'
      upgradeBtn.className = 'storm-btn is-line'
      upgradeBtn.append(ico('seal'))
      const upgradeText = el('span', '')
      upgradeText.textContent = '3券升级鎏金框'
      upgradeBtn.append(upgradeText)
      upgradeBtn.addEventListener('click', () => {
        if (!disposed) callbacks.onUpgradePhoto?.()
      })
      foot.append(upgradeBtn)
    }
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'storm-btn is-ghost'
    closeBtn.append(ico('close'))
    const closeText = el('span', '')
    closeText.textContent = '关闭'
    closeBtn.append(closeText)
    closeBtn.addEventListener('click', () => {
      if (!disposed) closeResult()
    })
    foot.append(closeBtn)

    card.append(head, body, foot)
    result.append(card)
  }

  function setFortune(card: StormFortuneCard | null): void {
    if (disposed) return
    if (!card) {
      fortune.hidden = true
      return
    }
    fortuneTitle.textContent = card.title
    fortuneTier.textContent = card.tier
    fortuneLine.textContent = card.line
    fortuneBonus.textContent = card.bonusText
    fortune.hidden = false
    fortune.style.animation = 'none'
    void fortune.offsetWidth
    fortune.style.animation = ''
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    offKeys()
    root.remove()
    if (ownStyle) style?.remove()
    style = null
    lastView = null
    cueLayers.length = 0
    cueDots.length = 0
  }

  return {
    setRide,
    setResult,
    setFortune,
    isModalOpen() {
      return modalOpen && !disposed
    },
    dispose,
  }
}
