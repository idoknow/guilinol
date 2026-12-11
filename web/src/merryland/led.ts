/**
 * 点阵 LED 屏：内容先画到离屏画布，再用圆点掩码裁成像素点，并带一层同色辉光。
 * 站台电子站牌与大巴车头路牌共用；贴图按需重绘（站台 2 Hz，车头只画一次）。
 */
import * as THREE from 'three'

export class LedPanel {
  readonly canvas: HTMLCanvasElement
  readonly texture: THREE.CanvasTexture
  private readonly content: HTMLCanvasElement
  private readonly mask: HTMLCanvasElement
  private readonly pitch: number
  private lastKey = ''

  constructor(width: number, height: number, pitch = 4) {
    this.pitch = pitch
    this.canvas = document.createElement('canvas')
    this.canvas.width = width
    this.canvas.height = height
    this.content = document.createElement('canvas')
    this.content.width = width
    this.content.height = height
    this.mask = document.createElement('canvas')
    this.mask.width = width
    this.mask.height = height
    const m = this.mask.getContext('2d')
    if (m) {
      m.fillStyle = '#fff'
      const r = pitch * 0.4
      for (let y = pitch / 2; y < height; y += pitch) {
        for (let x = pitch / 2; x < width; x += pitch) {
          m.beginPath()
          m.arc(x, y, r, 0, Math.PI * 2)
          m.fill()
        }
      }
    }
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    this.texture.anisotropy = 4
    this.texture.generateMipmaps = true
    this.texture.minFilter = THREE.LinearMipmapLinearFilter
  }

  /** 内容键不变就跳过重绘。 */
  draw(key: string, paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): boolean {
    if (key === this.lastKey) return false
    this.lastKey = key
    const w = this.canvas.width
    const h = this.canvas.height
    const ctx = this.canvas.getContext('2d')
    const c = this.content.getContext('2d')
    if (!ctx || !c) return false
    c.globalCompositeOperation = 'source-over'
    c.clearRect(0, 0, w, h)
    paint(c, w, h)
    c.globalCompositeOperation = 'destination-in'
    c.drawImage(this.mask, 0, 0)
    c.globalCompositeOperation = 'source-over'
    // 底板：深色面板 + 熄灭的暗点。
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#0b0d0c'
    ctx.fillRect(0, 0, w, h)
    ctx.globalAlpha = 0.16
    ctx.drawImage(this.mask, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = 'rgba(11,13,12,0.82)'
    ctx.fillRect(0, 0, w, h)
    // 亮点 + 辉光。
    ctx.save()
    ctx.shadowColor = 'rgba(255,170,60,0.85)'
    ctx.shadowBlur = this.pitch * 1.6
    ctx.drawImage(this.content, 0, 0)
    ctx.restore()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = 0.5
    ctx.drawImage(this.content, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    this.texture.needsUpdate = true
    return true
  }

  get bytes(): number {
    return Math.round(this.canvas.width * this.canvas.height * 4 * (4 / 3))
  }

  dispose(): void {
    this.texture.dispose()
    this.canvas.width = this.canvas.height = 0
    this.content.width = this.content.height = 0
    this.mask.width = this.mask.height = 0
  }
}

/** 在宽度内放下文本：超宽按比例缩小字号。 */
export function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, font: (px: number) => string, px: number, align: CanvasTextAlign = 'left'): number {
  ctx.font = font(px)
  let w = ctx.measureText(text).width
  if (w > maxW) {
    px = Math.max(8, Math.floor((px * maxW) / w))
    ctx.font = font(px)
    w = ctx.measureText(text).width
  }
  ctx.textAlign = align
  ctx.fillText(text, x, y)
  return w
}

/** 手工字距（不依赖 ctx.letterSpacing）。 */
export function spacedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number, align: 'left' | 'center' | 'right' = 'left'): number {
  const chars = [...text]
  const widths = chars.map(ch => ctx.measureText(ch).width)
  const total = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1)
  let cx = align === 'left' ? x : align === 'center' ? x - total / 2 : x - total
  const prev = ctx.textAlign
  ctx.textAlign = 'left'
  chars.forEach((ch, i) => {
    ctx.fillText(ch, cx, y)
    cx += widths[i] + spacing
  })
  ctx.textAlign = prev
  return total
}
