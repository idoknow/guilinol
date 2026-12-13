/**
 * 酸嘢招牌（底座按 512×144 的画布调用）：荧光青柠绿灯箱，「酸嘢」两个大字白芯粗红描边，
 * 右边一块红底价签「¥12/斤」，底下一行小字。夜里灯箱自己发光（底座给招牌板加了自发光）。
 */
import {PRICE_PER_JIN} from './sim'

const FONT = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif'

export function paintSuanyeSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save()
  const g = ctx.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#d8ff4a')
  g.addColorStop(1, '#a6e01c')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  // 灯箱内框：一圈细红线
  ctx.strokeStyle = '#e0261c'
  ctx.lineWidth = 5
  ctx.strokeRect(8, 8, w - 16, h - 16)

  // 价签：右边红底白字
  const tagW = 132
  const tx = w - tagW - 18
  ctx.fillStyle = '#e0261c'
  roundRect(ctx, tx, 24, tagW, h - 48, 10)
  ctx.fill()
  ctx.fillStyle = '#fffbea'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `900 44px ${FONT}`
  ctx.fillText(`¥${PRICE_PER_JIN}`, tx + tagW / 2, h / 2 - 12)
  ctx.font = `800 24px ${FONT}`
  ctx.fillText('一斤', tx + tagW / 2, h / 2 + 26)

  // 「酸嘢」：白芯 + 粗红描边 + 一圈深红外描，荧光底上压得住
  const cx = (tx - 8) / 2 + 8
  ctx.font = `900 98px ${FONT}`
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#7a0f0a'
  ctx.lineWidth = 20
  ctx.strokeText('酸嘢', cx, h / 2 - 6)
  ctx.strokeStyle = '#e0261c'
  ctx.lineWidth = 12
  ctx.strokeText('酸嘢', cx, h / 2 - 6)
  ctx.fillStyle = '#ffffff'
  ctx.fillText('酸嘢', cx, h / 2 - 6)
  ctx.fillStyle = '#2f5a06'
  ctx.font = `800 20px ${FONT}`
  ctx.fillText('鲜 果 现 切 · 现 拌 现 称', cx, h - 22)
  ctx.restore()
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
