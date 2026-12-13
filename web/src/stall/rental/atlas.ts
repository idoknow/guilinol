/**
 * 三多路三轮车行的字面图集（1024 × 1024 一张画布）：灯箱招牌、红布横幅、价目牌、A 字黑板、交车位地标、押金单。
 * 数值从 lease.ts 读，价目改了这里跟着变。字体只用系统中文字体，不放品牌字样。
 */
import * as T from 'three'
import {GRACE_MS, LEASE_MS, TRIKE_DEPOSIT, TRIKE_RENT} from './lease'

export const ATLAS = 1024
type Rect = readonly [number, number, number, number]
export const R: Record<'sign' | 'banner' | 'price' | 'chalk' | 'bay' | 'slip', Rect> = {
  sign: [0, 0, 1024, 176],
  banner: [0, 176, 1024, 104],
  price: [0, 280, 400, 560],
  chalk: [400, 280, 360, 480],
  bay: [760, 280, 264, 132],
  slip: [760, 412, 264, 340],
}

const SANS = '"PingFang SC","Noto Sans SC","Source Han Sans SC","Microsoft YaHei",sans-serif'
const HAND = '"Kaiti SC","STKaiti","KaiTi","Noto Serif SC",serif'
const BLUE = '#1f5597'
const RED = '#c8281e'
const mins = Math.round(LEASE_MS / 60_000)
const grace = Math.round(GRACE_MS / 60_000)

function trikeGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number, color: string) {
  // 侧视三轮简笔：前轮、车头、坐垫、后斗、后轮（不是 emoji，线条矢量）
  g.save()
  g.translate(x, y)
  g.scale(s, s)
  g.strokeStyle = color
  g.fillStyle = color
  g.lineWidth = 5
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.beginPath()
  g.arc(14, 46, 11, 0, Math.PI * 2)
  g.moveTo(85, 46)
  g.arc(74, 46, 11, 0, Math.PI * 2)
  g.stroke()
  g.beginPath()
  g.moveTo(14, 46)
  g.lineTo(22, 14)
  g.lineTo(14, 12)
  g.moveTo(22, 22)
  g.lineTo(36, 34)
  g.lineTo(50, 34)
  g.stroke()
  g.fillRect(44, 18, 44, 20)
  g.fillRect(36, 26, 14, 5)
  g.restore()
}

function sign(g: CanvasRenderingContext2D, [x, y, w, h]: Rect) {
  const bg = g.createLinearGradient(0, y, 0, y + h)
  bg.addColorStop(0, '#fbfcfd')
  bg.addColorStop(1, '#e7edf3')
  g.fillStyle = bg
  g.fillRect(x, y, w, h)
  // 左侧蓝块 + 三轮简笔
  g.fillStyle = BLUE
  g.fillRect(x, y, 210, h)
  trikeGlyph(g, x + 28, y + 34, 1.7, '#ffffff')
  g.fillStyle = BLUE
  g.font = `900 112px ${SANS}`
  g.textBaseline = 'middle'
  g.fillText('三轮车行', x + 240, y + h / 2 + 4)
  g.fillStyle = RED
  g.font = `700 34px ${SANS}`
  g.textAlign = 'right'
  g.fillText('出租 · 维修 · 充电', x + w - 30, y + 58)
  g.fillStyle = '#4b5563'
  g.font = `600 28px ${SANS}`
  g.fillText('三多路', x + w - 30, y + 116)
  g.textAlign = 'left'
  g.strokeStyle = '#9aa6b2'
  g.lineWidth = 6
  g.strokeRect(x + 3, y + 3, w - 6, h - 6)
}

function banner(g: CanvasRenderingContext2D, [x, y, w, h]: Rect) {
  g.fillStyle = RED
  g.fillRect(x, y, w, h)
  // 布纹褶皱：几道竖向明暗
  for (let i = 0; i < 9; i++) {
    const cx = x + (i + 0.5) * (w / 9)
    const gr = g.createLinearGradient(cx - 60, 0, cx + 60, 0)
    gr.addColorStop(0, 'rgba(0,0,0,0)')
    gr.addColorStop(0.5, i % 2 ? 'rgba(0,0,0,.16)' : 'rgba(255,255,255,.08)')
    gr.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = gr
    g.fillRect(cx - 60, y, 120, h)
  }
  g.fillStyle = '#ffe27a'
  g.font = `900 62px ${SANS}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(`按时还车　押金全退`, x + w / 2, y + h / 2 + 3)
  g.textAlign = 'left'
}

function price(g: CanvasRenderingContext2D, [x, y, w, h]: Rect) {
  g.fillStyle = '#f7f6f1'
  g.fillRect(x, y, w, h)
  g.strokeStyle = BLUE
  g.lineWidth = 14
  g.strokeRect(x + 7, y + 7, w - 14, h - 14)
  g.fillStyle = BLUE
  g.fillRect(x + 7, y + 7, w - 14, 86)
  g.fillStyle = '#fff'
  g.font = `900 52px ${SANS}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('价 目 表', x + w / 2, y + 52)
  const rows: [string, string, string][] = [
    [`租车 ${mins} 分钟`, `¥${TRIKE_RENT}`, '#111'],
    ['押金', `¥${TRIKE_DEPOSIT}`, '#111'],
    ['按时还车', '押金全退', '#1f7a3a'],
    [`超时 ${grace} 分钟`, '押金不退', RED],
    ['车丢了', '押金不退', RED],
  ]
  let yy = y + 140
  for (const [a, b, c] of rows) {
    g.textAlign = 'left'
    g.fillStyle = '#2b2f36'
    g.font = `700 32px ${SANS}`
    g.fillText(a, x + 34, yy)
    g.textAlign = 'right'
    g.fillStyle = c
    g.font = `900 36px ${SANS}`
    g.fillText(b, x + w - 34, yy)
    g.strokeStyle = '#d5d7da'
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(x + 30, yy + 34)
    g.lineTo(x + w - 30, yy + 34)
    g.stroke()
    yy += 70
  }
  g.textAlign = 'center'
  g.fillStyle = '#5a5f66'
  g.font = `600 25px ${SANS}`
  g.fillText('后斗是餐车，停稳就能出摊', x + w / 2, y + h - 52)
  g.textAlign = 'left'
}

function chalk(g: CanvasRenderingContext2D, [x, y, w, h]: Rect) {
  g.fillStyle = '#7a5434'
  g.fillRect(x, y, w, h)
  g.fillStyle = '#1e2b26'
  g.fillRect(x + 18, y + 18, w - 36, h - 36)
  // 粉笔擦过的灰雾
  for (let i = 0; i < 26; i++) {
    g.fillStyle = `rgba(220,230,225,${0.02 + (i % 5) * 0.006})`
    g.beginPath()
    g.ellipse(x + 40 + ((i * 97) % (w - 80)), y + 50 + ((i * 61) % (h - 100)), 60, 18, (i % 7) * 0.3, 0, Math.PI * 2)
    g.fill()
  }
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const lines: [string, number, string][] = [
    ['三轮出租', 70, '#f6f3e8'],
    [`半小时 ${TRIKE_RENT} 元`, 48, '#ffd85a'],
    [`押金 ${TRIKE_DEPOSIT}`, 44, '#f6f3e8'],
    ['还车就退', 44, '#f6f3e8'],
    ['后斗能摆摊！', 46, '#ff9bb0'],
  ]
  let yy = y + 92
  for (const [t, s, c] of lines) {
    g.fillStyle = c
    g.font = `700 ${s}px ${HAND}`
    g.fillText(t, x + w / 2, yy)
    yy += s + 30
  }
  g.strokeStyle = '#ffd85a'
  g.lineWidth = 5
  g.beginPath()
  g.moveTo(x + 70, y + 132)
  g.quadraticCurveTo(x + w / 2, y + 142, x + w - 70, y + 128)
  g.stroke()
  g.textAlign = 'left'
}

function bay(g: CanvasRenderingContext2D, [x, y, w, h]: Rect) {
  g.fillStyle = '#4a4b4e'
  g.fillRect(x, y, w, h)
  g.strokeStyle = '#f2c230'
  g.lineWidth = 10
  g.strokeRect(x + 8, y + 8, w - 16, h - 16)
  g.fillStyle = '#f2c230'
  g.font = `900 46px ${SANS}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('交 车 位', x + w / 2, y + h / 2 - 14)
  g.font = `700 22px ${SANS}`
  g.fillText('还车停这里', x + w / 2, y + h / 2 + 30)
  g.textAlign = 'left'
}

function slip(g: CanvasRenderingContext2D, [x, y, w, h]: Rect) {
  g.fillStyle = '#5b4632'
  g.fillRect(x, y, w, h)
  g.fillStyle = '#fbf8ef'
  g.fillRect(x + 16, y + 34, w - 32, h - 50)
  g.fillStyle = '#9aa0a6'
  g.fillRect(x + w / 2 - 40, y + 14, 80, 30)
  g.fillStyle = '#222'
  g.font = `900 34px ${SANS}`
  g.textAlign = 'center'
  g.fillText('押 金 单', x + w / 2, y + 86)
  g.font = `600 20px ${SANS}`
  g.textAlign = 'left'
  const rows = ['车号 ________', `租金 ¥${TRIKE_RENT}`, `押金 ¥${TRIKE_DEPOSIT}`, `${mins} 分钟内还`, '签名 ________']
  rows.forEach((t, i) => {
    g.fillText(t, x + 34, y + 130 + i * 34)
  })
  g.strokeStyle = 'rgba(200,40,30,.8)'
  g.lineWidth = 5
  g.beginPath()
  g.arc(x + w - 70, y + h - 70, 34, 0, Math.PI * 2)
  g.stroke()
  g.fillStyle = 'rgba(200,40,30,.85)'
  g.font = `900 24px ${SANS}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('已收', x + w - 70, y + h - 70)
  g.textAlign = 'left'
  g.textBaseline = 'alphabetic'
}

let tex: T.CanvasTexture | null = null
let users = 0

/** 取图集（引用计数，最后一个 `releaseAtlas` 时释放）。 */
export function acquireAtlas(): T.CanvasTexture {
  users++
  if (tex) return tex
  const c = document.createElement('canvas')
  c.width = c.height = ATLAS
  const g = c.getContext('2d')
  if (g) {
    sign(g, R.sign)
    banner(g, R.banner)
    price(g, R.price)
    chalk(g, R.chalk)
    bay(g, R.bay)
    slip(g, R.slip)
  }
  tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

export function releaseAtlas() {
  if (--users > 0 || !tex) return
  tex.dispose()
  tex = null
}
