/**
 * 镭射战船 1080×1440 战报明信片（纯 Canvas 2D，从 hud.ts 拆出）。
 *
 * 实时画面优先铺满上半幅相框（全黑缓冲自动回退），缺省程序绘制南太平洋火山泻湖海战插画；
 * 下半幅瓷白票根：战绩分 / 四格数据 / 旗舰与赏金 / 判词 / 新勋章。
 * 等级徽标端正无旋转（冬青黑粗体 + 轻细分割线），全片零单字印章、零旋转印框。
 * Node（typeof document === 'undefined'）或无 2D 上下文返回 null，绝不抛。
 */
import type { LaserMemento } from './catalog.ts'
import { MEDALS, skinById } from './catalog.ts'

const PW = 1080
const PH = 1440
const HERO_H = 760
const SERIF = '"Hiragino Sans GB", "PingFang SC", "Heiti SC", "Microsoft YaHei", sans-serif'
const NUM = '"Rockwell", "American Typewriter", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
const CAPS = '"Gill Sans", "Avenir Next", "Segoe UI", sans-serif'
const C_NAVY = '#1c2b55'
const C_NAVY_D = '#101934'
const C_CREAM = '#f7edd5'
const C_RED = '#cf3a2b'
const C_MUSTARD = '#e8aa36'
const C_BRASS = '#cfa14a'

const nat = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0)
const fmt = (n: number): string => String(nat(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`

/** 确定性伪随机（插画肌理，可复现）。 */
function lcg(seed: number): () => number {
  let s = (seed >>> 0) || 0x9e3779b9
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function tracked(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, gap: number): void {
  const widths = [...text].map(ch => ctx.measureText(ch).width)
  const total = widths.reduce((a, b) => a + b, 0) + gap * (text.length - 1)
  let x = cx - total / 2
  const prev = ctx.textAlign
  ctx.textAlign = 'left'
  ;[...text].forEach((ch, i) => {
    ctx.fillText(ch, x, y)
    x += widths[i]! + gap
  })
  ctx.textAlign = prev
}

/** 程序绘制南太平洋火山泻湖海战插画（无实时画面时的底图）。 */
function drawLagoon(ctx: CanvasRenderingContext2D, m: LaserMemento): void {
  const pal = skinById(m.skinId).palette
  let seed = 0
  for (let i = 0; i < m.code.length; i++) seed = (seed * 31 + m.code.charCodeAt(i)) >>> 0
  const rnd = lcg(seed)
  // 黄昏天
  const sky = ctx.createLinearGradient(0, 0, 0, 520)
  sky.addColorStop(0, '#101934')
  sky.addColorStop(0.55, '#27406e')
  sky.addColorStop(0.85, '#b06a3a')
  sky.addColorStop(1, '#e8aa36')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, PW, 520)
  // 落日
  ctx.fillStyle = '#ffe6a0'
  ctx.beginPath()
  ctx.arc(760, 430, 96, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,230,160,0.4)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(760, 430, 122, 0, Math.PI * 2)
  ctx.stroke()
  // 火山剪影 + 熔岩
  ctx.fillStyle = '#131c38'
  ctx.beginPath()
  ctx.moveTo(60, 520)
  ctx.lineTo(300, 240)
  ctx.lineTo(340, 262)
  ctx.lineTo(380, 236)
  ctx.lineTo(620, 520)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = C_RED
  ctx.beginPath()
  ctx.moveTo(296, 248)
  ctx.lineTo(340, 268)
  ctx.lineTo(384, 244)
  ctx.lineTo(360, 288)
  ctx.lineTo(320, 292)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = 'rgba(220,74,58,0.85)'
  ctx.lineWidth = 5
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(330, 284)
  ctx.quadraticCurveTo(310, 360, 336, 430)
  ctx.moveTo(356, 286)
  ctx.quadraticCurveTo(392, 370, 380, 470)
  ctx.stroke()
  const glow = ctx.createRadialGradient(340, 260, 10, 340, 260, 190)
  glow.addColorStop(0, 'rgba(220,74,58,0.5)')
  glow.addColorStop(1, 'rgba(220,74,58,0)')
  ctx.fillStyle = glow
  ctx.fillRect(140, 80, 420, 380)
  // 远岛
  ctx.fillStyle = '#1a2a4e'
  ctx.beginPath()
  ctx.moveTo(830, 520)
  ctx.quadraticCurveTo(940, 440, 1080, 505)
  ctx.lineTo(1080, 520)
  ctx.closePath()
  ctx.fill()
  // 泻湖
  const sea = ctx.createLinearGradient(0, 520, 0, HERO_H)
  sea.addColorStop(0, '#2a8577')
  sea.addColorStop(0.4, '#1e6b6b')
  sea.addColorStop(1, '#14304f')
  ctx.fillStyle = sea
  ctx.fillRect(0, 520, PW, HERO_H - 520)
  // 落日倒影
  ctx.fillStyle = 'rgba(255,230,160,0.28)'
  for (let i = 0; i < 9; i++) {
    const y = 534 + i * 24
    const w = 150 - i * 12 + rnd() * 30
    ctx.fillRect(760 - w / 2, y, w, 5)
  }
  // 几何浪纹
  ctx.strokeStyle = 'rgba(247,237,213,0.22)'
  ctx.lineWidth = 2.4
  for (let row = 0; row < 5; row++) {
    const y = 560 + row * 42
    ctx.beginPath()
    for (let x = -20; x < PW + 40; x += 64) {
      const off = rnd() * 12
      ctx.moveTo(x, y + off)
      ctx.quadraticCurveTo(x + 16, y + off - 9, x + 32, y + off)
      ctx.quadraticCurveTo(x + 48, y + off + 9, x + 64, y + off)
    }
    ctx.stroke()
  }
  // 旗舰（按涂装调色）
  const bx = 330
  const by = 640
  ctx.fillStyle = hex(pal.trim)
  ctx.beginPath()
  ctx.moveTo(bx - 150, by)
  ctx.lineTo(bx + 170, by)
  ctx.lineTo(bx + 120, by + 58)
  ctx.lineTo(bx - 105, by + 58)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = hex(pal.hull)
  ctx.beginPath()
  ctx.moveTo(bx - 150, by)
  ctx.lineTo(bx + 170, by)
  ctx.lineTo(bx + 152, by + 22)
  ctx.lineTo(bx - 132, by + 22)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = hex(pal.deck)
  rr(ctx, bx - 70, by - 46, 150, 46, 8)
  ctx.fill()
  ctx.fillStyle = hex(pal.trim)
  rr(ctx, bx - 26, by - 74, 62, 30, 6)
  ctx.fill()
  // 主炮光束
  ctx.strokeStyle = hex(pal.beam)
  ctx.lineWidth = 9
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(bx + 40, by - 62)
  ctx.lineTo(880, 560)
  ctx.stroke()
  ctx.strokeStyle = hex(pal.trail)
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(bx + 40, by - 62)
  ctx.lineTo(880, 560)
  ctx.stroke()
  const hit = ctx.createRadialGradient(880, 560, 4, 880, 560, 64)
  hit.addColorStop(0, hex(pal.glow))
  hit.addColorStop(1, 'rgba(255,210,92,0)')
  ctx.fillStyle = hit
  ctx.beginPath()
  ctx.arc(880, 560, 64, 0, Math.PI * 2)
  ctx.fill()
  // 航迹
  ctx.strokeStyle = hex(pal.trail)
  ctx.lineWidth = 4
  ctx.globalAlpha = 0.7
  ctx.beginPath()
  ctx.moveTo(bx - 150, by + 40)
  ctx.quadraticCurveTo(bx - 260, by + 52, bx - 330, by + 34)
  ctx.stroke()
  ctx.globalAlpha = 1
  // 飞溅
  ctx.fillStyle = 'rgba(247,237,213,0.5)'
  for (let i = 0; i < 26; i++) {
    const x = rnd() * PW
    const y = 540 + rnd() * (HERO_H - 560)
    ctx.fillRect(x, y, 3 + rnd() * 4, 2)
  }
}

function drawPostcard(ctx: CanvasRenderingContext2D, m: LaserMemento, src: HTMLCanvasElement | null): void {
  const grade = m.grade === 'S+' || m.grade === 'S' || m.grade === 'A' || m.grade === 'B' ? m.grade : 'B'
  const skin = skinById(m.skinId)
  // ── 上半幅实体相框 ──
  let drew = false
  if (src && src.width > 0 && src.height > 0) {
    try {
      const scale = Math.max(PW / src.width, HERO_H / src.height)
      const dw = src.width * scale
      const dh = src.height * scale
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, PW, HERO_H)
      ctx.clip()
      ctx.drawImage(src, (PW - dw) / 2, (HERO_H - dh) / 2, dw, dh)
      drew = true
      // preserveDrawingBuffer=false 时可能读到全黑/全透明缓冲：3×3 像素亮度探针，全黑则优雅回退程序火山泻湖插画
      if (typeof ctx.getImageData === 'function') {
        let maxLum = 0
        for (let gy = 0; gy < 3 && maxLum < 24; gy++) {
          for (let gx = 0; gx < 3 && maxLum < 24; gx++) {
            const d = ctx.getImageData(Math.floor(((gx + 0.5) / 3) * PW), Math.floor(((gy + 0.5) / 3) * HERO_H), 1, 1).data
            if (d && d.length >= 4 && d[3]! > 8) {
              const lum = (d[0]! + d[1]! + d[2]!) / 3
              if (lum > maxLum) maxLum = lum
            }
          }
        }
        if (maxLum < 24) drew = false
      }
    } catch {
      drew = false
    } finally {
      ctx.restore()
    }
  }
  if (!drew) drawLagoon(ctx, m)
  // 胶片暗角
  const vig = ctx.createRadialGradient(PW / 2, HERO_H / 2, 260, PW / 2, HERO_H / 2, 760)
  vig.addColorStop(0, 'rgba(16,25,52,0)')
  vig.addColorStop(1, 'rgba(16,25,52,0.5)')
  ctx.fillStyle = vig
  ctx.fillRect(0, 0, PW, HERO_H)
  // 相框内衬线
  ctx.strokeStyle = 'rgba(247,237,213,0.55)'
  ctx.lineWidth = 3
  ctx.strokeRect(14, 14, PW - 28, HERO_H - 28)
  // ── 顶角珐琅标题牌（收紧尺寸留足画面呼吸感，不压中央地标） ──
  ctx.fillStyle = C_NAVY
  rr(ctx, 40, 40, 488, 146, 14)
  ctx.fill()
  ctx.strokeStyle = C_CREAM
  ctx.lineWidth = 2.5
  rr(ctx, 47, 47, 474, 132, 10)
  ctx.stroke()
  ctx.fillStyle = C_BRASS
  for (const [rx, ry] of [[58, 58], [510, 58], [58, 168], [510, 168]] as const) {
    ctx.beginPath()
    ctx.arc(rx, ry, 4.2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.textAlign = 'left'
  ctx.fillStyle = 'rgba(247,237,213,0.74)'
  ctx.font = `600 22px ${SANS}`
  ctx.fillText('桂林OL · 兴安笑满天', 76, 90)
  ctx.fillStyle = C_CREAM
  ctx.font = `700 46px ${SANS}`
  ctx.fillText('镭射战船', 76, 142)
  ctx.fillStyle = C_MUSTARD
  ctx.font = `700 19px ${CAPS}`
  ctx.fillText('PACIFIC LASER', 274, 140)
  ctx.fillStyle = 'rgba(247,237,213,0.62)'
  ctx.font = `600 18px ${NUM}`
  ctx.fillText(`${m.code} · ${m.dateStr}`, 76, 170)
  // ── 右上等级徽标（端正无旋转：冬青黑粗体 + 轻细分割线） ──
  ctx.fillStyle = 'rgba(247,237,213,0.92)'
  rr(ctx, 856, 52, 172, 172, 10)
  ctx.fill()
  ctx.strokeStyle = C_NAVY
  ctx.lineWidth = 2.5
  rr(ctx, 856, 52, 172, 172, 10)
  ctx.stroke()
  ctx.fillStyle = C_NAVY
  ctx.textAlign = 'center'
  ctx.font = `800 76px ${NUM}`
  ctx.fillText(grade, 942, 146)
  ctx.strokeStyle = 'rgba(28,43,85,0.34)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(886, 166)
  ctx.lineTo(998, 166)
  ctx.stroke()
  ctx.fillStyle = C_RED
  ctx.font = `700 22px ${SANS}`
  ctx.fillText(m.rankName, 942, 200)
  // ── 下半幅瓷白票根 ──
  ctx.fillStyle = C_CREAM
  ctx.fillRect(0, HERO_H, PW, PH - HERO_H)
  ctx.strokeStyle = C_NAVY
  ctx.lineWidth = 6
  ctx.strokeRect(20, HERO_H + 20, PW - 40, PH - HERO_H - 40)
  ctx.lineWidth = 1.8
  ctx.strokeRect(32, HERO_H + 32, PW - 64, PH - HERO_H - 64)
  ctx.fillStyle = C_BRASS
  for (const [rx, ry] of [[46, HERO_H + 46], [PW - 46, HERO_H + 46], [46, PH - 46], [PW - 46, PH - 46]] as const) {
    ctx.beginPath()
    ctx.arc(rx, ry, 7, 0, Math.PI * 2)
    ctx.fill()
  }
  // 撕票打孔线 + 两侧缺口
  const perfY = HERO_H + 66
  ctx.strokeStyle = 'rgba(28,43,85,0.34)'
  ctx.lineWidth = 2
  ctx.setLineDash([10, 8])
  ctx.beginPath()
  ctx.moveTo(48, perfY)
  ctx.lineTo(PW - 48, perfY)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = C_NAVY_D
  ctx.beginPath()
  ctx.arc(20, perfY, 15, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(PW - 20, perfY, 15, 0, Math.PI * 2)
  ctx.fill()
  // 战绩分
  ctx.textAlign = 'center'
  ctx.fillStyle = 'rgba(28,43,85,0.62)'
  ctx.font = `600 21px ${SANS}`
  tracked(ctx, '战绩分 BATTLE SCORE', PW / 2, HERO_H + 110, 4)
  ctx.fillStyle = C_NAVY
  ctx.font = `800 98px ${NUM}`
  ctx.fillText(fmt(m.score), PW / 2, HERO_H + 206)
  ctx.font = `700 28px ${SANS}`
  ctx.fillText(`第${Math.max(1, nat(m.rank))}名 · 击败${Math.min(100, nat(m.beatPct))}%舰长`, PW / 2, HERO_H + 250)
  // 4 格数据条
  const cells: readonly (readonly [string, string])[] = [
    ['命中', fmt(m.hits)],
    ['最高连击', `×${nat(m.maxCombo)}`],
    ['火山击破', fmt(m.volcanoKills)],
    ['赢取奖券', `+${nat(m.reward)}`],
  ]
  const gx = 64
  const gy = HERO_H + 278
  const gw = PW - 128
  const cw = gw / 4
  ctx.strokeStyle = 'rgba(28,43,85,0.34)'
  ctx.lineWidth = 1.8
  rr(ctx, gx, gy, gw, 120, 10)
  ctx.stroke()
  cells.forEach(([label, value], i) => {
    const cx = gx + cw * i + cw / 2
    if (i > 0) {
      ctx.beginPath()
      ctx.moveTo(gx + cw * i, gy + 16)
      ctx.lineTo(gx + cw * i, gy + 104)
      ctx.stroke()
    }
    ctx.fillStyle = i === 3 ? C_RED : C_NAVY
    ctx.font = `800 44px ${NUM}`
    ctx.fillText(value, cx, gy + 58)
    ctx.fillStyle = 'rgba(28,43,85,0.62)'
    ctx.font = `600 20px ${SANS}`
    ctx.fillText(label, cx, gy + 94)
  })
  // 旗舰 + 赏金
  ctx.font = `700 26px ${SANS}`
  const shipLabel = `旗舰 · ${m.skinName}`
  const shipW = ctx.measureText(shipLabel).width
  ctx.fillStyle = hex(skin.palette.hull)
  ctx.beginPath()
  ctx.arc(PW / 2 - shipW / 2 - 22, HERO_H + 440, 9, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = C_NAVY
  ctx.fillText(shipLabel, PW / 2, HERO_H + 449)
  if (nat(m.bountyWon) > 0) {
    ctx.fillStyle = C_RED
    ctx.font = `600 20px ${SANS}`
    ctx.fillText(`赏金倍投收益 +${nat(m.bountyWon)} 券`, PW / 2, HERO_H + 482)
  }
  // 判词
  ctx.fillStyle = C_RED
  ctx.font = `700 34px ${SERIF}`
  ctx.fillText(`「${m.motto}」`, PW / 2, HERO_H + 532)
  // 新勋章
  if (m.newMedals.length > 0) {
    const names = m.newMedals.map(id => MEDALS.find(x => x.id === id)?.name ?? id).join(' · ')
    ctx.fillStyle = 'rgba(28,43,85,0.72)'
    ctx.font = `600 20px ${SANS}`
    ctx.fillText(`新授勋章 · ${names}`, PW / 2, HERO_H + 568)
  }
  // 底戳（留足 26px 距底内框 PH-32 呼吸边距，且右侧不再重复顶牌编号）
  ctx.strokeStyle = C_RED
  ctx.lineWidth = 2.4
  rr(ctx, 64, PH - 134, 246, 42, 8)
  ctx.stroke()
  ctx.fillStyle = C_RED
  ctx.font = `700 20px ${SANS}`
  ctx.fillText('桂林OL · 笑满天打卡', 187, PH - 106)
  ctx.textAlign = 'right'
  ctx.fillStyle = 'rgba(28,43,85,0.60)'
  ctx.font = `600 19px ${SANS}`
  ctx.fillText('南太平洋 · 火山泻湖战区', PW - 64, PH - 106)
  ctx.textAlign = 'center'
  ctx.fillStyle = 'rgba(28,43,85,0.45)'
  ctx.font = `600 14px ${CAPS}`
  tracked(ctx, 'MERRYLAND · GUILIN — PACIFIC LASER BATTLE REPORT', PW / 2, PH - 58, 2)
}

/** 渲染 1080×1440 战报明信片；Node / 无 2D 上下文返回 null，绝不抛。 */
export function renderLaserPostcard(memento: LaserMemento, srcCanvas?: HTMLCanvasElement | null): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = PW
    canvas.height = PH
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    drawPostcard(ctx, memento, srcCanvas ?? null)
    return canvas
  } catch {
    return null
  }
}