import {FONT_SANS, fitText} from '../luosifen/kit/atlas'

/**
 * 烧烤招牌（底座按 512×144 的画布调用）。
 * 夜市黄底灯箱红字，左边三根串的剪影。
 */
export function paintBbqSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save()
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillStyle = '#f3c63a'
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = '#b8261a'
  ctx.lineWidth = 5
  ctx.strokeRect(10, 10, w - 20, h - 20)
  skewerGlyph(ctx, 66, h * 0.5, '#b8261a')
  ctx.fillStyle = '#b8261a'
  const size = fitText(ctx, '炭火烧烤', w - 180, 80, FONT_SANS, '900')
  ctx.fillText('炭火烧烤', w / 2 + 46, h * 0.43)
  ctx.fillStyle = '#3a1a10'
  fitText(ctx, '羊 肉 串 · 烤 鸡 翅 · 夜 宵', w - 210, 22, FONT_SANS, '700')
  ctx.fillText('羊 肉 串 · 烤 鸡 翅 · 夜 宵', w / 2 + 46, h * 0.43 + size * 0.5 + 18)
  ctx.restore()
}

/** 三根斜插的串（灯箱左侧的小图形）。 */
function skewerGlyph(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineCap = 'round'
  for (const dx of [-18, 0, 18]) {
    ctx.save()
    ctx.translate(cx + dx, cy)
    ctx.rotate(-0.35)
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(0, -44)
    ctx.lineTo(0, 46)
    ctx.stroke()
    for (let i = 0; i < 4; i++) ctx.fillRect(-7, -36 + i * 14, 14, 10)
    ctx.restore()
  }
  ctx.restore()
}
