/**
 * D式漂移 9:16 电影级复古大奖赛冲线战报海报（浏览器端纯 2D Canvas，0 WebGL DC）。
 * 上半部 960px 全出血冲线大片（WebGL 抓拍或南欧落日矢量兜底）+ 黄铜框铭牌 + 名次缎带；
 * 中部半圆票根缺口 + 撕票齿线；下半部瓷白纸面：真实 D 形赛道线框 + 巨幅圈速 + 超越条 +
 * 数值块 + 斑驳朱砂红印章 + 持久 GP 编号。纯函数（圈速格式化 / 赛道投影 / 编号）Node 可测。
 */
import { kartTrack } from '../../lands/europe/kart.ts'

export interface KartPosterMeta {
  readonly rank: number
  readonly field: number
  readonly lapS: number | null
  readonly finished: boolean
  readonly topSpeedKmh: number
  readonly driftScore: number
  readonly maxCombo: number
  readonly apexHits: number
  readonly modeName: string
  readonly modeId: 'standard' | 'gold_gp' | 'ghost_trial'
  readonly liveryName: string
  readonly liveryPrimaryHex: number
  readonly liveryStripeHex: number
  readonly licenseCode: string
  readonly licenseTitle: string
  readonly percentile: number
  readonly isNewBest: boolean
  readonly beatGhost: boolean
  readonly snapshotDataUrl?: string | null
}

export interface KartPosterResult {
  readonly dataUrl: string
  readonly serial: string
  download(): void
}

// ── 纯函数 ───────────────────────────────────────────────────────────────────

/** 12.48 => `12.48"`；null / 非有限 / 非正 => DNF。 */
export function formatLapTime(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec <= 0) return 'DNF'
  return `${sec.toFixed(2)}"`
}

/**
 * 真实 D 形赛道中心线 => 矩形框内等比居中投影（保持长宽比，四边留 pad）。
 * start = 北直道发车龙门（x≈0）处的投影点。
 */
export function computeTrackSilhouette(
  w: number,
  h: number,
  pad: number,
): { readonly pts: readonly (readonly [number, number])[]; readonly start: readonly [number, number] } {
  const tr = kartTrack()
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < tr.n; i++) {
    if (tr.x[i] < minX) minX = tr.x[i]
    if (tr.x[i] > maxX) maxX = tr.x[i]
    if (tr.z[i] < minZ) minZ = tr.z[i]
    if (tr.z[i] > maxZ) maxZ = tr.z[i]
  }
  const iw = Math.max(1e-6, maxX - minX)
  const ih = Math.max(1e-6, maxZ - minZ)
  const s = Math.min((w - pad * 2) / iw, (h - pad * 2) / ih)
  const ox = (w - iw * s) / 2
  const oz = (h - ih * s) / 2
  const pts: (readonly [number, number])[] = []
  for (let i = 0; i < tr.n; i++) {
    pts.push([ox + (tr.x[i] - minX) * s, oz + (tr.z[i] - minZ) * s] as const)
  }
  let si = 0
  let best = Infinity
  for (let i = 0; i < tr.n; i++) {
    if (tr.z[i] <= minZ + 0.05) {
      const d = Math.abs(tr.x[i])
      if (d < best) {
        best = d
        si = i
      }
    }
  }
  return { pts, start: pts[si] }
}

const SERIAL_KEY = 'mld.kart.gp.serial.v1'
let memSerial = 8420
const serialText = (n: number): string => `GP-${String(n).padStart(6, '0')}`

interface SerialStorage {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
}

/** 持久 GP 编号（GP-008421 起递增）；无存储 / 隐私模式回落内存自增。 */
export function nextRaceSerial(storage?: SerialStorage | null): string {
  let store: SerialStorage | null = null
  if (storage !== undefined) {
    store = storage
  } else {
    try {
      if (typeof localStorage !== 'undefined') store = localStorage
    } catch {
      store = null
    }
  }
  if (store) {
    try {
      const saved = Number(store.getItem(SERIAL_KEY))
      const next = Number.isFinite(saved) && saved >= 8400 ? Math.floor(saved) + 1 : 8421
      store.setItem(SERIAL_KEY, String(next))
      return serialText(next)
    } catch {
      // 隐私模式回落内存
    }
  }
  memSerial++
  return serialText(memSerial)
}

/** 抓拍页面最大的活跃 WebGL 画布为 JPEG dataUrl；无 DOM / 报错返回 null。 */
export function captureWebglFrame(): string | null {
  if (typeof document === 'undefined') return null
  try {
    let best: HTMLCanvasElement | null = null
    let area = 0
    for (const c of Array.from(document.querySelectorAll('canvas'))) {
      const a = c.width * c.height
      if (a > area) {
        area = a
        best = c
      }
    }
    if (!best || area === 0) return null
    const url = best.toDataURL('image/jpeg', 0.92)
    return url.startsWith('data:image/jpeg') ? url : null
  } catch {
    return null
  }
}

// ── 画布常量（笑满天 V2-C 珐琅灯牌同源色） ─────────────────────────────────────

const W = 900
const H = 1600
const SPLIT = 960
const NAVY = '#1c2b55'
const NAVY_D = '#101934'
const NAVY_HI = '#273a6e'
const CREAM = '#f7edd5'
const PAPER = '#f7f1e3'
const RED = '#cf3a2b'
const RED_D = '#962619'
const BRASS = '#cfa14a'
const BULB = '#ffe6a0'
const MUSTARD = '#e8aa36'
const INK_MUTED = '#6a6056'
const NUM_FONT = '"Rockwell", "American Typewriter", Georgia, serif'
const CN_FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
const SONG_FONT = '"Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
const CAPS_FONT = '"Gill Sans", "Avenir Next", "Segoe UI", sans-serif'

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`

/** 确定性散点 PRNG（做旧肌理 / 胶片颗粒，不用 全局随机数）。 */
function seededRnd(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 手动字距的居中英文小标（canvas letterSpacing 兼容性差）。 */
function spacedText(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, spacing: number): void {
  let total = 0
  for (const ch of text) total += ctx.measureText(ch).width + spacing
  total -= spacing
  let x = cx - total / 2
  const prevAlign = ctx.textAlign
  ctx.textAlign = 'left'
  for (const ch of text) {
    ctx.fillText(ch, x, y)
    x += ctx.measureText(ch).width + spacing
  }
  ctx.textAlign = prevAlign
}

function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rOut: number, rIn: number): void {
  ctx.beginPath()
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5
    const r = k % 2 === 0 ? rOut : rIn
    const x = cx + Math.cos(a) * r
    const y = cy + Math.sin(a) * r
    if (k === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

/** 黑白方格旗标点。 */
function checkerFlag(ctx: CanvasRenderingContext2D, x: number, y: number, cell: number): void {
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#1e1a18' : '#fff8e8'
      ctx.fillRect(x + c * cell, y + r * cell, cell, cell)
    }
  }
  ctx.strokeStyle = 'rgba(28,43,85,0.5)'
  ctx.lineWidth = 1
  ctx.strokeRect(x, y, cell * 3, cell * 2)
}

// ── 上半部：冲线大片 / 落日矢量兜底 ───────────────────────────────────────────

function drawCoverImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement): void {
  const sw = img.naturalWidth || img.width
  const sh = img.naturalHeight || img.height
  const targetAr = W / SPLIT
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
  ctx.drawImage(img, sx, sy, cw, ch, 0, 0, W, SPLIT)
}

/** 南欧落日复古大奖赛矢量主图（无截图时的精美兜底）。 */
function drawFallbackArt(ctx: CanvasRenderingContext2D, meta: KartPosterMeta): void {
  // 落日天空：夜蓝 => 绛红 => 鎏金
  const sky = ctx.createLinearGradient(0, 0, 0, SPLIT)
  sky.addColorStop(0, NAVY_D)
  sky.addColorStop(0.32, NAVY)
  sky.addColorStop(0.55, RED_D)
  sky.addColorStop(0.74, RED)
  sky.addColorStop(0.88, MUSTARD)
  sky.addColorStop(1, BULB)
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, SPLIT)

  // 复古条纹落日
  const sunX = W / 2
  const sunY = 600
  const sunR = 200
  const sun = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR)
  sun.addColorStop(0, BULB)
  sun.addColorStop(0.6, MUSTARD)
  sun.addColorStop(1, '#f08a74')
  ctx.save()
  ctx.beginPath()
  ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2)
  ctx.clip()
  ctx.fillStyle = sun
  ctx.fillRect(sunX - sunR, sunY - sunR, sunR * 2, sunR * 2)
  ctx.fillStyle = 'rgba(150,38,25,0.85)'
  for (let i = 0; i < 6; i++) {
    const y = sunY + 14 + i * 30
    ctx.fillRect(sunX - sunR, y, sunR * 2, 5 + i * 2.4)
  }
  ctx.restore()

  // 远山 + 柏树剪影
  ctx.fillStyle = NAVY_D
  ctx.beginPath()
  ctx.moveTo(0, 760)
  ctx.lineTo(120, 706)
  ctx.lineTo(260, 752)
  ctx.lineTo(430, 700)
  ctx.lineTo(620, 756)
  ctx.lineTo(760, 712)
  ctx.lineTo(900, 758)
  ctx.lineTo(900, 960)
  ctx.lineTo(0, 960)
  ctx.closePath()
  ctx.fill()
  const cypress = (x: number, base: number, hgt: number): void => {
    ctx.beginPath()
    ctx.moveTo(x, base - hgt)
    ctx.quadraticCurveTo(x + 13, base - hgt * 0.42, x + 8, base)
    ctx.lineTo(x - 8, base)
    ctx.quadraticCurveTo(x - 13, base - hgt * 0.42, x, base - hgt)
    ctx.closePath()
    ctx.fill()
  }
  cypress(70, 780, 130)
  cypress(108, 788, 96)
  cypress(828, 782, 140)
  cypress(862, 790, 100)

  // 看台灯带
  ctx.fillStyle = NAVY_HI
  ctx.fillRect(150, 726, 600, 34)
  ctx.fillStyle = BULB
  const rnd = seededRnd(200512)
  for (let i = 0; i < 46; i++) {
    ctx.globalAlpha = 0.35 + rnd() * 0.6
    ctx.fillRect(162 + i * 12.6, 736 + (i % 2) * 10, 4, 4)
  }
  ctx.globalAlpha = 1

  // 真实 D 形赛道发光线框
  const sil = computeTrackSilhouette(720, 210, 16)
  ctx.save()
  ctx.translate(90, 748)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  sil.pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
  ctx.closePath()
  ctx.strokeStyle = 'rgba(255,230,160,0.28)'
  ctx.lineWidth = 16
  ctx.stroke()
  ctx.strokeStyle = CREAM
  ctx.lineWidth = 7
  ctx.stroke()
  ctx.setLineDash([10, 12])
  ctx.strokeStyle = RED
  ctx.lineWidth = 3
  ctx.stroke()
  ctx.setLineDash([])
  checkerFlag(ctx, sil.start[0] - 9, sil.start[1] - 22, 6)
  ctx.restore()

  // 前景冲线卡丁车剪影（座驾涂装同源色）
  const body = hex(meta.liveryPrimaryHex)
  const stripe = hex(meta.liveryStripeHex)
  ctx.save()
  ctx.translate(300, 892)
  ctx.strokeStyle = 'rgba(247,237,213,0.5)'
  ctx.lineWidth = 3
  for (let i = 0; i < 3; i++) {
    ctx.beginPath()
    ctx.moveTo(-190 - i * 26, -14 + i * 12)
    ctx.lineTo(-70 - i * 18, -14 + i * 12)
    ctx.stroke()
  }
  ctx.fillStyle = NAVY_D
  ctx.beginPath()
  ctx.moveTo(-64, 0)
  ctx.lineTo(-40, -22)
  ctx.lineTo(30, -26)
  ctx.lineTo(78, -12)
  ctx.lineTo(84, 0)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = body
  ctx.beginPath()
  ctx.moveTo(-58, -2)
  ctx.lineTo(-36, -19)
  ctx.lineTo(28, -22)
  ctx.lineTo(72, -10)
  ctx.lineTo(76, -2)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = stripe
  ctx.fillRect(-30, -16, 74, 5)
  ctx.fillStyle = NAVY_D
  ctx.beginPath()
  ctx.arc(-6, -26, 11, Math.PI, 0)
  ctx.fill()
  ctx.fillStyle = NAVY_D
  ctx.beginPath()
  ctx.arc(-38, 2, 15, 0, Math.PI * 2)
  ctx.arc(52, 2, 15, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = BRASS
  ctx.beginPath()
  ctx.arc(-38, 2, 5, 0, Math.PI * 2)
  ctx.arc(52, 2, 5, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // 胶片颗粒
  ctx.fillStyle = 'rgba(247,237,213,0.05)'
  for (let i = 0; i < 900; i++) {
    ctx.fillRect(rnd() * W, rnd() * SPLIT, 1.6, 1.6)
  }
}

function drawTopChrome(ctx: CanvasRenderingContext2D, meta: KartPosterMeta): void {
  // 电影微暗角
  const vig = ctx.createRadialGradient(W / 2, SPLIT * 0.46, W * 0.3, W / 2, SPLIT * 0.5, SPLIT * 0.78)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(10,14,30,0.4)')
  ctx.fillStyle = vig
  ctx.fillRect(0, 0, W, SPLIT)

  // 顶部黄铜框铭牌
  ctx.fillStyle = 'rgba(16,25,52,0.62)'
  ctx.fillRect(24, 26, W - 48, 46)
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 2
  ctx.strokeRect(24, 26, W - 48, 46)
  ctx.strokeStyle = 'rgba(207,161,74,0.45)'
  ctx.lineWidth = 1
  ctx.strokeRect(29, 31, W - 58, 36)
  ctx.fillStyle = BULB
  ctx.font = `700 19px ${CAPS_FONT}`
  ctx.textBaseline = 'middle'
  spacedText(ctx, 'CIRCUIT DE MERRYLAND · GRAND PRIX', W / 2, 50, 5)

  // 左上名次缎带（燕尾旗）
  const champion = meta.finished && meta.rank === 1
  const label = champion ? 'CHAMPION #1' : meta.isNewBest ? 'NEW RECORD' : meta.finished ? `P${meta.rank} FINISH` : 'DNF'
  ctx.font = `700 26px ${NUM_FONT}`
  const tw = ctx.measureText(label).width
  const rw = tw + 92
  const ry = 96
  ctx.beginPath()
  ctx.moveTo(24, ry)
  ctx.lineTo(24 + rw, ry)
  ctx.lineTo(24 + rw - 18, ry + 28)
  ctx.lineTo(24 + rw, ry + 56)
  ctx.lineTo(24, ry + 56)
  ctx.closePath()
  ctx.fillStyle = champion ? RED : meta.isNewBest ? BRASS : NAVY
  ctx.fill()
  ctx.strokeStyle = champion ? BULB : NAVY_D
  ctx.lineWidth = 2
  ctx.stroke()
  starPath(ctx, 52, ry + 28, 12, 5)
  ctx.fillStyle = champion ? BULB : meta.isNewBest ? NAVY_D : CREAM
  ctx.fill()
  ctx.fillStyle = champion ? CREAM : meta.isNewBest ? NAVY_D : CREAM
  ctx.textAlign = 'left'
  ctx.fillText(label, 74, ry + 29)
  if (champion && meta.isNewBest) {
    ctx.fillStyle = BULB
    ctx.font = `700 15px ${CAPS_FONT}`
    spacedText(ctx, 'NEW TRACK RECORD', 24 + rw / 2 + 20, ry + 74, 3)
  }
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
}

// ── 中部票根缺口 + 下半部瓷白纸面 ─────────────────────────────────────────────

function drawTearLine(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = 'rgba(28,43,85,0.32)'
  ctx.lineWidth = 2
  ctx.setLineDash([7, 9])
  ctx.beginPath()
  ctx.moveTo(34, SPLIT)
  ctx.lineTo(W - 34, SPLIT)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = NAVY_D
  ctx.beginPath()
  ctx.arc(0, SPLIT, 22, -Math.PI / 2, Math.PI / 2)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.arc(W, SPLIT, 22, Math.PI / 2, (Math.PI * 3) / 2)
  ctx.closePath()
  ctx.fill()
}

function drawTrackDiagram(ctx: CanvasRenderingContext2D, meta: KartPosterMeta): void {
  const bx = 44
  const by = 1030
  const bw = 324
  const bh = 280
  ctx.fillStyle = 'rgba(28,43,85,0.05)'
  ctx.fillRect(bx, by, bw, bh)
  ctx.strokeStyle = 'rgba(28,43,85,0.2)'
  ctx.lineWidth = 1.5
  ctx.strokeRect(bx, by, bw, bh)

  const sil = computeTrackSilhouette(bw, bh, 30)
  ctx.save()
  ctx.translate(bx, by)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const path = (): void => {
    ctx.beginPath()
    sil.pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
    ctx.closePath()
  }
  path()
  ctx.strokeStyle = 'rgba(28,43,85,0.14)'
  ctx.lineWidth = 15
  ctx.stroke()
  path()
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 6.5
  ctx.stroke()
  // 红白弯心高光：曲率最大的三处（东西发夹 + D 形 S 弯）
  const n = sil.pts.length
  const curv: number[] = new Array(n).fill(0)
  for (let i = 0; i < n; i++) {
    const a = sil.pts[(i - 2 + n) % n]
    const b = sil.pts[i]
    const c = sil.pts[(i + 2) % n]
    const a1 = Math.atan2(b[1] - a[1], b[0] - a[0])
    const a2 = Math.atan2(c[1] - b[1], c[0] - b[0])
    curv[i] = Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1)))
  }
  const peaks: number[] = []
  for (let i = 0; i < n; i++) {
    if (curv[i] < 0.02) continue
    if (peaks.every(p => Math.min(Math.abs(p - i), n - Math.abs(p - i)) > n / 6)) peaks.push(i)
    if (peaks.length >= 3) break
  }
  for (const p of peaks) {
    ctx.beginPath()
    for (let k = -7; k <= 7; k++) {
      const [x, y] = sil.pts[(p + k + n) % n]
      if (k === -7) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.strokeStyle = RED
    ctx.lineWidth = 8
    ctx.stroke()
    ctx.setLineDash([5, 5])
    ctx.strokeStyle = '#fff8e8'
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.setLineDash([])
  }
  checkerFlag(ctx, sil.start[0] - 9, sil.start[1] - 20, 6)
  ctx.restore()

  ctx.fillStyle = INK_MUTED
  ctx.font = `700 14px ${CN_FONT}`
  ctx.textAlign = 'left'
  ctx.fillText(`D式漂移 · 真实赛道图 · 贴弯心 ×${meta.apexHits}`, bx, by + bh + 28)

  // 座驾色卡徽章
  const ly = by + bh + 46
  ctx.fillStyle = '#fff8e8'
  ctx.fillRect(bx, ly, bw, 56)
  ctx.strokeStyle = 'rgba(28,43,85,0.24)'
  ctx.lineWidth = 1.5
  ctx.strokeRect(bx, ly, bw, 56)
  ctx.fillStyle = hex(meta.liveryPrimaryHex)
  ctx.fillRect(bx + 10, ly + 10, 58, 36)
  ctx.fillStyle = hex(meta.liveryStripeHex)
  ctx.fillRect(bx + 10, ly + 24, 58, 8)
  ctx.strokeStyle = 'rgba(28,43,85,0.4)'
  ctx.lineWidth = 1
  ctx.strokeRect(bx + 10, ly + 10, 58, 36)
  ctx.fillStyle = NAVY
  ctx.font = `700 18px ${CN_FONT}`
  ctx.fillText(meta.liveryName, bx + 82, ly + 26)
  ctx.fillStyle = INK_MUTED
  ctx.font = `500 13px ${CN_FONT}`
  ctx.fillText(`本场座驾 · ${meta.modeName}`, bx + 82, ly + 45)
}

function drawStats(ctx: CanvasRenderingContext2D, meta: KartPosterMeta): void {
  const x = 420
  const rw = W - 44 - x
  ctx.textAlign = 'left'
  ctx.fillStyle = INK_MUTED
  ctx.font = `700 15px ${CN_FONT}`
  ctx.fillText('最快圈速 · FASTEST LAP', x, 1046)

  ctx.fillStyle = NAVY
  ctx.font = `700 96px ${NUM_FONT}`
  const lapText = formatLapTime(meta.lapS)
  ctx.fillText(lapText, x - 4, 1140)
  // 纪录 / 幽灵徽章右对齐排在标签行，避免溢出纸面
  ctx.font = `700 15px ${CN_FONT}`
  const tags: string[] = []
  if (meta.isNewBest) tags.push('新纪录')
  if (meta.beatGhost) tags.push('幽灵已破')
  let tagW = 0
  for (const t of tags) tagW += ctx.measureText(t).width + 18 + 8
  let tagX = W - 44 - tagW + 8
  for (const t of tags) {
    const w = ctx.measureText(t).width + 18
    ctx.fillStyle = t === '新纪录' ? RED : NAVY
    ctx.fillRect(tagX, 1028, w, 26)
    ctx.fillStyle = t === '新纪录' ? CREAM : BULB
    ctx.fillText(t, tagX + 9, 1047)
    tagX += w + 8
  }

  // 朱砂超越条
  const py = 1170
  const pct = Math.max(0, Math.min(100, meta.percentile))
  ctx.fillStyle = 'rgba(28,43,85,0.1)'
  ctx.fillRect(x, py, rw, 34)
  ctx.fillStyle = RED
  ctx.fillRect(x, py, rw * (pct / 100), 34)
  ctx.fillStyle = '#fff8e8'
  ctx.font = `700 17px ${CN_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(`超越全园 ${pct.toFixed(1)}% 车手`, x + rw / 2, py + 18)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'

  // 三枚数值块
  const blocks: readonly (readonly [string, string])[] = [
    [`${Math.round(meta.topSpeedKmh)}`, '极速 KM/H'],
    [`${Math.round(meta.driftScore)}`, '漂移分'],
    [`×${meta.maxCombo}`, '最大连漂'],
  ]
  const bw = (rw - 20) / 3
  blocks.forEach(([v, k], i) => {
    const bx = x + i * (bw + 10)
    const by = 1232
    ctx.fillStyle = '#fff8e8'
    ctx.fillRect(bx, by, bw, 92)
    ctx.strokeStyle = 'rgba(28,43,85,0.22)'
    ctx.lineWidth = 1.5
    ctx.strokeRect(bx, by, bw, 92)
    ctx.fillStyle = NAVY
    ctx.font = `700 36px ${NUM_FONT}`
    ctx.textAlign = 'center'
    ctx.fillText(v, bx + bw / 2, by + 46)
    ctx.fillStyle = INK_MUTED
    ctx.font = `600 14px ${CN_FONT}`
    ctx.fillText(k, bx + bw / 2, by + 74)
    ctx.textAlign = 'left'
  })

  ctx.fillStyle = INK_MUTED
  ctx.font = `500 16px ${CN_FONT}`
  ctx.fillText(`${meta.modeName} · ${meta.licenseCode} 照 · ${meta.licenseTitle}`, x, 1364)
}

/** 倾斜 -11° 斑驳做旧朱砂锯齿红印章。 */
function drawWeatheredStamp(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, meta: KartPosterMeta): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-11 * Math.PI) / 180)
  const red = 'rgba(182,42,38,0.88)'
  const redSoft = 'rgba(182,42,38,0.72)'

  const teeth = 36
  ctx.beginPath()
  for (let i = 0; i <= teeth * 2; i++) {
    const a = (i / (teeth * 2)) * Math.PI * 2
    const r = i % 2 === 0 ? radius : radius - 4.5
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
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
  ctx.lineWidth = 1.4
  ctx.strokeStyle = redSoft
  ctx.stroke()

  starPath(ctx, 0, -34, 12, 5)
  ctx.fillStyle = red
  ctx.fill()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = red
  ctx.font = `700 22px ${SONG_FONT}`
  ctx.fillText('兴安笑满天', 0, -2)
  ctx.fillStyle = redSoft
  ctx.font = `600 14px ${CN_FONT}`
  ctx.fillText(`D式漂移 · ${meta.licenseTitle}`, 0, 26)

  const rnd = seededRnd(644180)
  ctx.fillStyle = 'rgba(247,241,227,0.42)'
  for (let i = 0; i < 170; i++) {
    const ang = rnd() * Math.PI * 2
    const rr = Math.sqrt(rnd()) * radius
    ctx.fillRect(Math.cos(ang) * rr, Math.sin(ang) * rr, 2.2, 2.2)
  }
  ctx.restore()
}

function drawPaper(ctx: CanvasRenderingContext2D, meta: KartPosterMeta, serial: string): void {
  ctx.fillStyle = PAPER
  ctx.fillRect(0, SPLIT, W, H - SPLIT)
  drawTearLine(ctx)
  drawTrackDiagram(ctx, meta)
  drawStats(ctx, meta)
  drawWeatheredStamp(ctx, 176, 1502, 78, meta)

  ctx.textAlign = 'right'
  ctx.fillStyle = RED
  ctx.font = `700 28px ${NUM_FONT}`
  ctx.fillText(serial, W - 44, 1478)
  ctx.fillStyle = INK_MUTED
  ctx.font = `500 15px ${CN_FONT}`
  ctx.fillText('网上桂林 · 兴安笑满天 欧洲区', W - 44, 1508)
  ctx.fillStyle = BRASS
  ctx.font = `700 12px ${CAPS_FONT}`
  const prev = ctx.textAlign
  ctx.textAlign = 'right'
  spacedText(ctx, 'MERRYLAND EUROPE CIRCUIT', W - 44 - 118, 1536, 2)
  ctx.textAlign = prev

  ctx.strokeStyle = 'rgba(28,43,85,0.18)'
  ctx.lineWidth = 2
  ctx.strokeRect(14, 14, W - 28, H - 28)
  ctx.textAlign = 'left'
}

// ── 主入口 ───────────────────────────────────────────────────────────────────

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    try {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => resolve(null)
      img.src = url
    } catch {
      resolve(null)
    }
  })
}

export async function renderKartPoster(meta: KartPosterMeta): Promise<KartPosterResult> {
  if (typeof document === 'undefined') throw new Error('renderKartPoster 需要浏览器环境')
  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const ctx = out.getContext('2d')
  if (!ctx) throw new Error('无法创建 2D 画布')

  const img = meta.snapshotDataUrl ? await loadImage(meta.snapshotDataUrl) : null
  if (img) drawCoverImage(ctx, img)
  else drawFallbackArt(ctx, meta)
  drawTopChrome(ctx, meta)

  const serial = nextRaceSerial()
  drawPaper(ctx, meta, serial)

  const dataUrl = out.toDataURL('image/png')
  return {
    dataUrl,
    serial,
    download() {
      if (typeof document === 'undefined') return
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = `merryland-kart-gp-${serial}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
    },
  }
}