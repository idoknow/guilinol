/** 卡面插画的剪纸工具：色盘、纸层投影、孤峰、浪、云、铜钱、小人、骰子等（card-pics.ts / card-pics-2.ts 共用）。 */
import {SERIF} from './textures'

export type G = CanvasRenderingContext2D

export const PIC_W = 400,
  PIC_H = 300

export const C = {
  ink: '#2a2019',
  red: '#b8322a',
  deep: '#8f2219',
  gold: '#d9a441',
  gold2: '#f0cf7e',
  jade: '#4f8a76',
  jade2: '#2f5e52',
  jade3: '#86b39d',
  water: '#83b8b2',
  water2: '#4f8f8c',
  wood: '#8a5a36',
  wood2: '#5e3a22',
  skin: '#ecc8a6',
  white: '#fbf7ee',
  grey: '#8d9493',
  stone: '#c9c1ad',
  blue: '#3d5a8a',
}

export const TAU = Math.PI * 2

export function path(f: (p: Path2D) => void): Path2D {
  const p = new Path2D()
  f(p)
  return p
}
export const circ = (x: number, y: number, r: number) => path(p => p.arc(x, y, r, 0, TAU))
export const ell = (x: number, y: number, rx: number, ry: number, rot = 0) =>
  path(p => p.ellipse(x, y, rx, ry, rot, 0, TAU))
export const box = (x: number, y: number, w: number, h: number) => path(p => p.rect(x, y, w, h))

/** 一层纸：实色 + 软投影；depth 越大越「高」 */
export function lay(g: G, p: Path2D, fill: string | CanvasGradient, depth = 1, rule: CanvasFillRule = 'nonzero'): void {
  g.save()
  g.shadowColor = 'rgba(48,30,12,.3)'
  g.shadowBlur = 5 * depth
  g.shadowOffsetX = 1.4 * depth
  g.shadowOffsetY = 2.6 * depth
  g.fillStyle = fill
  g.fill(p, rule)
  g.restore()
}

/** 桂林的圆头孤峰：陡壁、圆顶 */
export function peak(p: Path2D, x: number, base: number, w: number, h: number): void {
  p.moveTo(x - w / 2, base)
  p.bezierCurveTo(x - w * 0.52, base - h * 0.58, x - w * 0.34, base - h, x, base - h)
  p.bezierCurveTo(x + w * 0.34, base - h, x + w * 0.52, base - h * 0.58, x + w / 2, base)
  p.closePath()
}
export const range = (base: number, list: [number, number, number][]) =>
  path(p => {
    for (const [x, w, h] of list) peak(p, x, base, w, h)
    p.rect(-10, base - 1, PIC_W + 20, PIC_H - base + 12)
  })

/** 一条水：上沿一串浪 */
export function waves(y: number, amp: number, n: number): Path2D {
  return path(p => {
    p.moveTo(-10, PIC_H + 10)
    p.lineTo(-10, y)
    const step = (PIC_W + 20) / n
    for (let i = 0; i < n; i++) {
      const x0 = -10 + i * step
      p.quadraticCurveTo(x0 + step * 0.25, y - amp, x0 + step * 0.5, y)
      p.quadraticCurveTo(x0 + step * 0.75, y + amp * 0.6, x0 + step, y)
    }
    p.lineTo(PIC_W + 10, PIC_H + 10)
    p.closePath()
  })
}

export function cloud(x: number, y: number, s: number): Path2D {
  return path(p => {
    p.arc(x, y, 20 * s, 0, TAU)
    p.moveTo(x + 40 * s, y - 6 * s)
    p.arc(x + 20 * s, y - 6 * s, 20 * s, 0, TAU)
    p.moveTo(x - 4 * s, y + 4 * s)
    p.arc(x - 20 * s, y + 4 * s, 15 * s, 0, TAU)
    p.moveTo(x + 52 * s, y + 5 * s)
    p.arc(x + 38 * s, y + 5 * s, 14 * s, 0, TAU)
    p.rect(x - 34 * s, y + 4 * s, 86 * s, 15 * s)
  })
}

export function coin(g: G, x: number, y: number, r: number, tilt = 1): void {
  const p = path(q => {
    q.ellipse(x, y, r * tilt, r, 0, 0, TAU)
    q.rect(x - r * 0.28 * tilt, y - r * 0.28, r * 0.56 * tilt, r * 0.56)
  })
  lay(g, p, C.gold, 0.8, 'evenodd')
  g.save()
  g.strokeStyle = 'rgba(120,70,10,.45)'
  g.lineWidth = 1.2
  g.beginPath()
  g.ellipse(x, y, r * 0.78 * tilt, r * 0.78, 0, 0, TAU)
  g.stroke()
  g.restore()
}

export function sparkle(g: G, x: number, y: number, s: number, col = C.white): void {
  g.save()
  g.fillStyle = col
  g.beginPath()
  g.moveTo(x, y - s)
  g.quadraticCurveTo(x, y, x + s, y)
  g.quadraticCurveTo(x, y, x, y + s)
  g.quadraticCurveTo(x, y, x - s, y)
  g.quadraticCurveTo(x, y, x, y - s)
  g.fill()
  g.restore()
}

export function steam(g: G, x: number, y: number, h: number): void {
  g.save()
  g.strokeStyle = 'rgba(255,255,255,.85)'
  g.lineWidth = 3
  g.lineCap = 'round'
  g.beginPath()
  g.moveTo(x, y)
  g.bezierCurveTo(x - 10, y - h * 0.3, x + 10, y - h * 0.6, x, y - h)
  g.stroke()
  g.restore()
}

export function glyph(g: G, text: string, x: number, y: number, size: number, col: string, rot = 0): void {
  g.save()
  g.translate(x, y)
  g.rotate(rot)
  g.font = `900 ${size}px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.shadowColor = 'rgba(48,30,12,.3)'
  g.shadowBlur = 3
  g.shadowOffsetY = 2
  g.fillStyle = col
  g.fillText(text, 0, 0)
  g.restore()
}

export type Arms = 'down' | 'up' | 'open' | 'pole'
/** 纸片小人：s = 1 时 60 高 */
export function doll(g: G, x: number, base: number, s: number, body: string, arms: Arms = 'down', hat = false): void {
  const limb = (x0: number, y0: number, len: number, a: number, w: number, col: string) =>
    lay(
      g,
      path(p => {
        const dx = Math.sin(a) * len,
          dy = -Math.cos(a) * len
        const nx = Math.cos(a) * w * 0.5,
          ny = Math.sin(a) * w * 0.5
        p.moveTo(x0 - nx, y0 - ny)
        p.lineTo(x0 + dx - nx, y0 + dy - ny)
        p.lineTo(x0 + dx + nx, y0 + dy + ny)
        p.lineTo(x0 + nx, y0 + ny)
        p.closePath()
      }),
      col,
      0.5,
    )
  limb(x - 4.5 * s, base, 22 * s, 0.06, 5 * s, C.ink)
  limb(x + 4.5 * s, base, 22 * s, -0.06, 5 * s, C.ink)
  const sy = base - 46 * s
  const aL = arms === 'up' ? -2.7 : arms === 'open' ? -2.1 : arms === 'pole' ? -2.6 : -3.0
  const aR = arms === 'up' ? 2.7 : arms === 'open' ? 2.1 : arms === 'pole' ? 2.2 : 3.0
  limb(x - 9 * s, sy, 20 * s, aL + Math.PI, 4.5 * s, body)
  limb(x + 9 * s, sy, 20 * s, aR - Math.PI, 4.5 * s, body)
  lay(
    g,
    path(p => {
      p.moveTo(x - 12 * s, base - 20 * s)
      p.lineTo(x - 9 * s, base - 48 * s)
      p.lineTo(x + 9 * s, base - 48 * s)
      p.lineTo(x + 12 * s, base - 20 * s)
      p.closePath()
    }),
    body,
  )
  lay(g, circ(x, base - 56 * s, 8.5 * s), C.skin)
  lay(
    g,
    path(p => p.arc(x, base - 57 * s, 8.8 * s, Math.PI, 0)),
    C.ink,
    0.4,
  )
  if (hat)
    lay(
      g,
      path(p => {
        p.moveTo(x - 20 * s, base - 60 * s)
        p.lineTo(x, base - 74 * s)
        p.lineTo(x + 20 * s, base - 60 * s)
        p.closePath()
      }),
      '#cfae6a',
    )
}

export function raft(g: G, x: number, y: number, w: number): void {
  for (let i = 0; i < 6; i++) lay(g, ell(x, y + i * 3.2 - 8, w / 2, 3.2), i % 2 ? '#c8b06e' : '#b39a58', 0.5)
}

export function house(g: G, x: number, base: number, w: number, h: number, wall: string, roof: string): void {
  lay(g, box(x - w / 2, base - h, w, h), wall)
  lay(
    g,
    path(p => {
      p.moveTo(x - w / 2 - 8, base - h)
      p.quadraticCurveTo(x - w / 2, base - h - 6, x - w * 0.36, base - h - h * 0.45)
      p.lineTo(x + w * 0.36, base - h - h * 0.45)
      p.quadraticCurveTo(x + w / 2, base - h - 6, x + w / 2 + 8, base - h)
      p.closePath()
    }),
    roof,
  )
  g.fillStyle = 'rgba(42,32,25,.75)'
  g.fillRect(x - w * 0.12, base - h * 0.55, w * 0.24, h * 0.55)
}

export function lantern(g: G, x: number, y: number, s: number): void {
  g.save()
  g.strokeStyle = C.ink
  g.lineWidth = 1.2
  g.beginPath()
  g.moveTo(x, y - 16 * s)
  g.lineTo(x, y - 10 * s)
  g.stroke()
  g.restore()
  lay(g, ell(x, y, 9 * s, 10 * s), C.red, 0.7)
  lay(g, box(x - 5 * s, y - 11 * s, 10 * s, 2.5 * s), C.gold, 0.3)
  lay(g, box(x - 5 * s, y + 9 * s, 10 * s, 2.5 * s), C.gold, 0.3)
  g.fillStyle = C.gold
  g.fillRect(x - 0.8 * s, y + 11 * s, 1.6 * s, 8 * s)
}

export function osmanthus(g: G, x: number, y: number, s: number): void {
  g.save()
  g.translate(x, y)
  g.fillStyle = '#f2b23a'
  for (let k = 0; k < 4; k++) {
    g.rotate(Math.PI / 2)
    g.beginPath()
    g.ellipse(0, -3 * s, 2.2 * s, 3.4 * s, 0, 0, TAU)
    g.fill()
  }
  g.restore()
}

/** 等轴青玉骰：top 为朝上的点数 */
export function die(g: G, x: number, y: number, s: number, top: number, rot = 0): void {
  g.save()
  g.translate(x, y)
  g.rotate(rot)
  const k = 0.87
  const face = (pts: number[], col: string) =>
    lay(
      g,
      path(p => {
        p.moveTo(pts[0], pts[1])
        for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1])
        p.closePath()
      }),
      col,
      0.9,
    )
  face([0, -s, k * s, -s / 2, 0, 0, -k * s, -s / 2], '#a8d4bd')
  face([-k * s, -s / 2, 0, 0, 0, s, -k * s, s / 2], '#6fa98e')
  face([0, 0, k * s, -s / 2, k * s, s / 2, 0, s], '#4f8a76')
  const PIPS: Record<number, [number, number][]> = {
    1: [[0.5, 0.5]],
    2: [
      [0.25, 0.25],
      [0.75, 0.75],
    ],
    3: [
      [0.22, 0.22],
      [0.5, 0.5],
      [0.78, 0.78],
    ],
    4: [
      [0.27, 0.27],
      [0.73, 0.27],
      [0.27, 0.73],
      [0.73, 0.73],
    ],
    5: [
      [0.25, 0.25],
      [0.75, 0.25],
      [0.5, 0.5],
      [0.25, 0.75],
      [0.75, 0.75],
    ],
    6: [
      [0.27, 0.2],
      [0.73, 0.2],
      [0.27, 0.5],
      [0.73, 0.5],
      [0.27, 0.8],
      [0.73, 0.8],
    ],
  }
  g.fillStyle = top === 1 || top === 4 ? C.red : C.ink
  for (const [u, v] of PIPS[top]) {
    // 顶面菱形：A(0,-s) → B(k s,-s/2) 为 u，A → D(-k s,-s/2) 为 v
    const px = u * k * s - v * k * s,
      py = -s + (u * s) / 2 + (v * s) / 2
    g.beginPath()
    g.ellipse(px, py, s * (top === 1 ? 0.16 : 0.1), s * (top === 1 ? 0.09 : 0.055), 0, 0, TAU)
    g.fill()
  }
  g.restore()
}

/** 象鼻山：大圆背、鼻子垂进水里围出水月洞 */
export function elephantHill(g: G, x: number, base: number, s: number, col: string): void {
  lay(
    g,
    path(p => {
      p.moveTo(x - 120 * s, base)
      p.bezierCurveTo(x - 118 * s, base - 70 * s, x - 60 * s, base - 108 * s, x + 10 * s, base - 100 * s)
      p.bezierCurveTo(x + 70 * s, base - 92 * s, x + 96 * s, base - 50 * s, x + 92 * s, base)
      p.lineTo(x + 70 * s, base)
      p.bezierCurveTo(x + 70 * s, base - 46 * s, x + 18 * s, base - 54 * s, x + 14 * s, base)
      p.closePath()
    }),
    col,
    1.2,
  )
}

export type Pic = (g: G, r: () => number) => void
