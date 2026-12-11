/**
 * 笑满天 V2-C 珐琅灯牌 · 导视图标（24 网格，描边 1.7，圆头圆角）。
 *
 * 每枚只用一条 SVG path（圆、矩形都写成弧线），DOM 里出内联 SVG，Canvas 里直接 `new Path2D(d)` 描边，两边同一份。
 * 不用 emoji、不用字体图标。
 */

export const MLD_ICON = {
  ride: 'M5.5 9.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0M12 3v13M5.5 9.5h13M12 9.5 7.5 21M12 9.5 16.5 21M5.5 21h13',
  queue: 'M3.5 5.5h13a2.75 2.75 0 0 1 0 5.5h-10a2.75 2.75 0 0 0 0 5.5h9M13 13.5l3 3-3 3M20.5 13v7',
  exit: 'M13 3.5H5.5v17H13M10 12h10.5M17 8.5l3.5 3.5-3.5 3.5',
  wc: 'M4.5 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 9h5v6.5H4zM5.5 15.5V21M7.5 15.5V21M15.5 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M17.5 9l3 7h-6zM16.5 16v5M18.5 16v5M12 3v18',
  food: 'M3.5 12.5h17c0 4.4-3.8 7.5-8.5 7.5s-8.5-3.1-8.5-7.5zM10.5 10 18.5 3.5M13.5 10l7-4.5',
  shop: 'M5 8.5h14l-1.2 12H6.2zM9 11V7a3 3 0 0 1 6 0v4',
  photo: 'M3.5 8.5h3.8L9 6h6l1.7 2.5h3.8v11h-17zM8.7 13.8a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0-6.6 0',
  bus: 'M8 3.5h8a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3zM5 11.5h14M5 7.5h14M8 18.5V21M16 18.5V21M8.5 15h.01M15.5 15h.01',
  mouse: 'M12 3a6 6 0 0 1 6 6v6a6 6 0 0 1-12 0V9a6 6 0 0 1 6-6zM12 3v6',
  close: 'M6 6l12 12M18 6 6 18',
} as const

export type MldIconName = keyof typeof MLD_ICON

const NS = 'http://www.w3.org/2000/svg'

/** 内联 SVG 图标：描边跟 currentColor，尺寸由 CSS（.mld-ic）定。 */
export function mldIcon(name: MldIconName, cls = ''): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', cls ? `mld-ic ${cls}` : 'mld-ic')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const path = document.createElementNS(NS, 'path')
  path.setAttribute('d', MLD_ICON[name])
  svg.append(path)
  return svg
}

/** Canvas：以 (x, y) 为中心、边长 s 描一枚图标（线宽按 24 网格 1.7 等比）。 */
export function strokeMldIcon(
  g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  name: MldIconName,
  x: number,
  y: number,
  s: number,
  color: string,
  weight = 1.7,
): void {
  if (typeof Path2D === 'undefined') return
  const k = s / 24
  g.save()
  g.translate(x - s / 2, y - s / 2)
  g.scale(k, k)
  g.lineWidth = weight
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.strokeStyle = color
  g.stroke(new Path2D(MLD_ICON[name]))
  g.restore()
}
