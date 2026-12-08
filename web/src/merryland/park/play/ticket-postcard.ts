/**
 * 乐满地 9:16 复古电子纪念票根生成器（浏览器端纯 2D Canvas，0 WebGL DC、0 帧率损耗）。
 *
 * - 直接从实时 WebGL 画布截取纯净画面（自动避开所有 DOM HUD），合成为 900×1600 竖屏明信片票根：
 *   上半部全出血电影画面 + 底部克制渐变标题栏；
 *   撕票齿线 + 两侧半圆缺口；
 *   下半部复古瓷白纸面：宋体「兴安乐满地」主标 + 持久专属入园号 NO.00xxxx + 广西集体回忆短句 +
 *   当前打卡片区/印章 + 手工做旧五角星锯齿红印章（-11° 倾角 + 斑驳印泥肌理）。
 */
import type { FestivalMoodId } from '../style/festival-mood.ts'

export interface TicketCaptureMeta {
  readonly mood: FestivalMoodId
  readonly zoneName: string
  readonly zoneEn?: string
  readonly stampsGot?: number
  readonly stampsTotal?: number
}

export interface TicketCaptureResult {
  readonly dataUrl: string
  readonly serial: string
  download(): void
}

const SERIAL_KEY = 'mld.ticket.serial.v2'
let memSerial = 8420

function nextVisitorSerial(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = Number(localStorage.getItem(SERIAL_KEY))
      const next = Number.isFinite(saved) && saved >= 8400 ? saved + 1 : 8421 + Math.floor(Math.random() * 480)
      localStorage.setItem(SERIAL_KEY, String(next))
      return `NO. ${String(next).padStart(6, '0')}`
    }
  } catch {
    // 隐私模式回落内存自增编号
  }
  memSerial++
  return `NO. ${String(memSerial).padStart(6, '0')}`
}

const MOOD_TAG: Readonly<Record<FestivalMoodId, { readonly en: string; readonly sub: string }>> = {
  bluehour: { en: 'LINGHU FIREWORKS', sub: '蓝调时刻 19:35 · 灵湖烟花与灯海夜' },
  golden: { en: 'GOLDEN MAGIC HOUR', sub: '盛夏黄昏 17:15 · 暖金斜阳游园时' },
  vintage: { en: 'SUMMER 2005 FILM', sub: '2005 胶片记忆 · 桂林人的童年秋游' },
  off: { en: 'MERRYLAND GUILIN', sub: '桂林兴安乐满地 · 实时 3D 游园留影' },
}

function drawWeatheredStamp(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-11 * Math.PI) / 180)
  const red = 'rgba(182, 42, 38, 0.88)'
  const redSoft = 'rgba(182, 42, 38, 0.72)'

  // 锯齿外圈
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

  // 双细内环
  ctx.beginPath()
  ctx.arc(0, 0, radius - 9, 0, Math.PI * 2)
  ctx.lineWidth = 2.4
  ctx.strokeStyle = red
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(0, 0, radius - 16, 0, Math.PI * 2)
  ctx.lineWidth = 1.4
  ctx.strokeStyle = redSoft
  ctx.stroke()

  // 顶部五角星
  ctx.beginPath()
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5
    const r = k % 2 === 0 ? 11 : 4.6
    const x = Math.cos(a) * r
    const y = -30 + Math.sin(a) * r
    if (k === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fillStyle = red
  ctx.fill()

  // 章内字样
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = red
  ctx.font = '700 20px "Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
  ctx.fillText('兴安乐满地', 0, -1)

  const now = new Date()
  const ym = `${now.getFullYear()}·${String(now.getMonth() + 1).padStart(2, '0')} 游园印`
  ctx.fillStyle = redSoft
  ctx.font = '600 14px "PingFang SC", "Hiragino Sans GB", sans-serif'
  ctx.fillText(ym, 0, 24)

  // 轻微斑驳印泥肌理（纸底色散点）
  let s = 200512
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  ctx.fillStyle = 'rgba(247, 241, 229, 0.42)'
  for (let i = 0; i < 160; i++) {
    const ang = rnd() * Math.PI * 2
    const rr = Math.sqrt(rnd()) * radius
    ctx.fillRect(Math.cos(ang) * rr, Math.sin(ang) * rr, 2.2, 2.2)
  }
  ctx.restore()
}

export function renderTicketPostcard(sourceCanvas: HTMLCanvasElement, meta: TicketCaptureMeta): TicketCaptureResult {
  const W = 900
  const H = 1600
  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const ctx = out.getContext('2d')!

  const paper = '#f7f1e5'
  const ink = '#1e1a18'
  const crimson = '#b02c28'
  const muted = '#6a6056'
  const gold = '#aa7a2a'
  const margin = 36
  const photoW = W - margin * 2
  const photoH = 1095

  // 瓷白纸面底
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, W, H)

  // 居中裁切 WebGL 画布贴入上半部
  const sw = sourceCanvas.width || 1280
  const sh = sourceCanvas.height || 720
  const targetAr = photoW / photoH
  const srcAr = sw / sh
  let sx = 0, sy = 0, cw = sw, ch = sh
  if (srcAr > targetAr) {
    cw = Math.round(sh * targetAr)
    sx = Math.round((sw - cw) / 2)
  } else {
    ch = Math.round(sw / targetAr)
    sy = Math.round((sh - ch) / 2)
  }
  ctx.drawImage(sourceCanvas, sx, sy, cw, ch, margin, margin, photoW, photoH)

  // 2005 胶片模式补一道克制复古四边暗角
  if (meta.mood === 'vintage' || meta.mood === 'bluehour') {
    const vig = ctx.createRadialGradient(
      margin + photoW * 0.5, margin + photoH * 0.46, photoW * 0.34,
      margin + photoW * 0.5, margin + photoH * 0.5, photoH * 0.72,
    )
    vig.addColorStop(0, 'rgba(0,0,0,0)')
    vig.addColorStop(1, meta.mood === 'vintage' ? 'rgba(26, 18, 12, 0.34)' : 'rgba(10, 14, 30, 0.28)')
    ctx.fillStyle = vig
    ctx.fillRect(margin, margin, photoW, photoH)
  }

  // 照片细边框
  ctx.strokeStyle = '#d4c9b8'
  ctx.lineWidth = 2
  ctx.strokeRect(margin, margin, photoW, photoH)

  // 照片底部柔和渐变标题条
  const scrim = ctx.createLinearGradient(0, margin + photoH - 140, 0, margin + photoH)
  scrim.addColorStop(0, 'rgba(12, 14, 24, 0)')
  scrim.addColorStop(1, 'rgba(12, 14, 24, 0.72)')
  ctx.fillStyle = scrim
  ctx.fillRect(margin, margin + photoH - 140, photoW, 140)

  const tag = MOOD_TAG[meta.mood]
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#fff6e4'
  ctx.font = '700 23px "PingFang SC", "Hiragino Sans GB", sans-serif'
  ctx.fillText(`桂林 · 兴安乐满地  ${tag.en}`, margin + 24, margin + photoH - 52)
  ctx.fillStyle = '#e4dacc'
  ctx.font = '400 16px "PingFang SC", "Hiragino Sans GB", sans-serif'
  ctx.fillText(tag.sub, margin + 24, margin + photoH - 24)

  // 撕票虚线 + 两侧半圆缺口
  const divY = margin + photoH + 34
  ctx.strokeStyle = '#c0b4a4'
  ctx.lineWidth = 2
  ctx.setLineDash([7, 9])
  ctx.beginPath()
  ctx.moveTo(margin + 12, divY)
  ctx.lineTo(W - margin - 12, divY)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.fillStyle = '#14161c'
  ctx.beginPath()
  ctx.arc(0, divY, 22, 0, Math.PI * 2)
  ctx.arc(W, divY, 22, 0, Math.PI * 2)
  ctx.fill()

  // 宋体主标题 + 编号 + 怀旧短句
  const serial = nextVisitorSerial()
  const ty = divY + 76
  ctx.fillStyle = ink
  ctx.font = '700 48px "Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
  ctx.fillText('兴安乐满地', margin, ty)

  ctx.fillStyle = gold
  ctx.font = '700 14px "Avenir Next", "Gill Sans", sans-serif'
  ctx.fillText('MERRYLAND · GUILIN', margin + 266, ty - 4)

  ctx.textAlign = 'right'
  ctx.fillStyle = crimson
  ctx.font = '700 22px "Rockwell", Georgia, serif'
  ctx.fillText(serial, W - margin, ty - 8)

  ctx.textAlign = 'left'
  ctx.fillStyle = '#3e322a'
  ctx.font = '400 24px "Songti SC", "STSong", "Noto Serif SC", Georgia, serif'
  ctx.fillText('“在手机里，又回了一次兴安乐满地。”', margin, ty + 46)

  // 分隔线 + 结构化信息
  const my = ty + 76
  ctx.strokeStyle = '#d0c4b2'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(margin, my)
  ctx.lineTo(margin + 560, my)
  ctx.stroke()

  const zoneClean = (meta.zoneName || '兴安乐满地').split(' · ')[0]
  const stampText = meta.stampsGot && meta.stampsTotal
    ? `已集园印 ${meta.stampsGot}/${meta.stampsTotal} 枚 · 游园打卡留念`
    : '灵湖烟花 · 破浪过山车 · 旋转木马'
  const rows: [string, string, string][] = [
    ['打卡机位', `${zoneClean} · ${tag.en}`, ink],
    ['游园印记', stampText, muted],
    ['线上入口', '桂林在线 3D 复刻 · 兴安乐满地主题乐园', '#8e6222'],
  ]
  for (let i = 0; i < rows.length; i++) {
    const [k, v, vc] = rows[i]
    const ry = my + 36 + i * 42
    ctx.fillStyle = muted
    ctx.font = '700 17px "PingFang SC", "Hiragino Sans GB", sans-serif'
    ctx.fillText(k, margin, ry)
    ctx.fillStyle = vc
    ctx.font = '400 18px "PingFang SC", "Hiragino Sans GB", sans-serif'
    ctx.fillText(v, margin + 96, ry)
  }

  // 右下手工斑驳红印章
  drawWeatheredStamp(ctx, W - margin - 94, my + 86, 74)

  // 外框线
  ctx.strokeStyle = '#d6cab8'
  ctx.lineWidth = 2
  ctx.strokeRect(14, 14, W - 28, H - 28)

  const dataUrl = out.toDataURL('image/png')
  return {
    dataUrl,
    serial,
    download() {
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = `乐满地纪念票根-${meta.mood}-${serial.replace(/\s+/g, '')}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
    },
  }
}
