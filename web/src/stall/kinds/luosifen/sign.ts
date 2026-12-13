import {FONT_SANS, fitText} from './kit/atlas'

/**
 * 螺蛳粉招牌（底座按 512×144 的画布调用）。
 * 夜市红灯箱白字，左边一只冒汽的碗。
 */
export function paintLuosifenSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save()
  ctx.fillStyle = '#c42d24'
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = 'rgba(255,240,220,0.85)'
  ctx.lineWidth = 4
  ctx.strokeRect(9, 9, w - 18, h - 18)
  bowlGlyph(ctx, 64, h * 0.53, 40, '#fff4e4')
  ctx.fillStyle = '#fff6ea'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  const size = fitText(ctx, '柳州螺蛳粉', w - 170, 78, FONT_SANS, '900')
  ctx.fillText('柳州螺蛳粉', w / 2 + 44, h * 0.42)
  ctx.fillStyle = '#ffd36b'
  fitText(ctx, '现 煮 · 酸 辣 鲜 香', w - 200, 22, FONT_SANS, '700')
  ctx.fillText('现 煮 · 酸 辣 鲜 香', w / 2 + 44, h * 0.42 + size * 0.5 + 18)
  ctx.restore()
}

/** 一只冒汽的碗（线条），灯箱左侧的小图形。 */
function bowlGlyph(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 5
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(cx - r, cy)
  ctx.quadraticCurveTo(cx - r * 0.95, cy + r * 0.95, cx, cy + r * 0.95)
  ctx.quadraticCurveTo(cx + r * 0.95, cy + r * 0.95, cx + r, cy)
  ctx.closePath()
  ctx.fill()
  ctx.fillRect(cx - r * 0.35, cy + r * 0.95, r * 0.7, 5)
  for (const dx of [-0.4, 0, 0.4]) {
    ctx.beginPath()
    const x = cx + dx * r
    ctx.moveTo(x, cy - 8)
    ctx.bezierCurveTo(x - 10, cy - 22, x + 10, cy - 30, x, cy - 46)
    ctx.stroke()
  }
  ctx.restore()
}
