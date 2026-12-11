/**
 * 招牌字（L1 · DOM canvas → 几何）：把招牌字（照抄 shooting/sign.ts）栅格化成像素块，横向连成条、上下同宽的条再并成矩形，
 * 每个矩形一块立面板进静态合批——不用贴图、不多一个 draw call，远看是木刻填漆字。
 */
import { SERIF, type Kit } from '../../../kit.ts'

export interface SignRect {
  /** 左上角（栅格列 / 行）与宽高（格）。 */
  readonly c: number
  readonly r: number
  readonly w: number
  readonly h: number
}

/** 文字 → 矩形表；cell = 每字高多少格。非浏览器环境返回空表。 */
export function signRects(text: string, cell: number): { readonly cols: number; readonly rows: number; readonly rects: readonly SignRect[] } {
  if (typeof document === 'undefined') return { cols: 0, rows: 0, rects: [] }
  const cols = Math.ceil(cell * text.length * 1.04)
  const rows = Math.ceil(cell * 1.1)
  const cv = document.createElement('canvas')
  cv.width = cols
  cv.height = rows
  const g = cv.getContext('2d', { willReadFrequently: true })
  if (!g) return { cols: 0, rows: 0, rects: [] }
  g.fillStyle = '#000'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = `900 ${Math.round(cell * 0.96)}px ${SERIF}`
  const step = cols / text.length
  for (let i = 0; i < text.length; i++) g.fillText(text[i]!, step * (i + 0.5), rows / 2 + cell * 0.04)
  const a = g.getImageData(0, 0, cols, rows).data
  const on = (c: number, r: number) => a[(r * cols + c) * 4 + 3]! > 110
  // 每行的连续段
  const open = new Map<string, { c: number; r: number; w: number; h: number }>()
  const rects: SignRect[] = []
  for (let r = 0; r < rows; r++) {
    const seen = new Set<string>()
    for (let c = 0; c < cols; ) {
      if (!on(c, r)) {
        c++
        continue
      }
      let e = c
      while (e < cols && on(e, r)) e++
      const key = `${c}:${e - c}`
      const prev = open.get(key)
      if (prev) prev.h++
      else open.set(key, { c, r, w: e - c, h: 1 })
      seen.add(key)
      c = e
    }
    for (const [k, v] of open) {
      if (seen.has(k)) continue
      rects.push(v)
      open.delete(k)
    }
  }
  rects.push(...open.values())
  return { cols, rows, rects }
}

/**
 * 在 kit 局部系里画招牌字：字面朝 −z（园路），中心 (0, cy)，字高 hM 米；z = 字面所在平面。
 * 局部 +x 是站在路上看招牌的左手，所以栅格第 0 列（字的左边）落在 +x。
 */
export function paintSign(k: Kit, text: string, color: number, cell: number, hM: number, cy: number, z: number): number {
  const { cols, rows, rects } = signRects(text, cell)
  if (!rects.length) return 0
  const px = hM / cell
  const x0 = (cols * px) / 2
  const y0 = cy + (rows * px) / 2
  for (const q of rects) {
    const w = q.w * px
    const h = q.h * px
    k.plane(color, w, h, x0 - (q.c * px + w / 2), y0 - (q.r * px + h / 2), z, Math.PI)
  }
  return rects.length
}
