import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'
import {FUJIA_FRONT, FUJIA_HALL_NAME} from './site'

// 十字街「甲天下桌游馆」门面（docs/fujia-board.md「主城入口」）。文化大厦转角内凹弧墙正中那段本是整面深色墙，头顶 4.4 m
// 是玻璃圆塔底，往外罩出约 15 m 的廊下，正对路口。运行时在墙前立一座黑漆门楼：漆金店招、门帘、两扇亮着的橱窗
// （货架 / 桌游地图）、一对红灯笼、竖幌；廊下立一颗大漆骰子和一块开桌立牌，塔底垂一串灯笼。局部 +Z 朝路口，+X 沿墙
// 朝中山路，原点在墙外 0.32 m、基准高 151.5 m。门楼压在 4.2 m 以内，只有灯笼吊绳够到塔底。
// 三个网格（灯箱面 / 木作漆作 / 门口地上一摊暖光），无光源、不投影，160 m 外不画。

const SHOW = 160
const ATLAS = 1024
const SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",serif'
type Rect = {x: number; y: number; w: number; h: number}
// 图集分区（像素）：店招、门内、两扇橱窗、门帘、竖幌、立牌、灯笼、骰面（3×2 格）。
const SIGN: Rect = {x: 0, y: 0, w: 1024, h: 116}
const DOOR: Rect = {x: 0, y: 128, w: 320, h: 463}
const WIN_L: Rect = {x: 328, y: 128, w: 344, h: 431}
const WIN_R: Rect = {x: 680, y: 128, w: 344, h: 431}
const CURTAIN: Rect = {x: 0, y: 600, w: 208, h: 331}
const BANNER: Rect = {x: 216, y: 600, w: 112, h: 300}
const MENU: Rect = {x: 336, y: 600, w: 178, h: 302}
const LANTERN: Rect = {x: 520, y: 600, w: 128, h: 160}
const DIE = {x: 656, y: 600, cell: 96}

const GOLD = '#e8c67a'
const GOLD_DEEP = '#a8782e'
const LACQUER = '#4a100b'
const INK = '#1d1411'

// ── 画图集 ──

function pip(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const grad = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r)
  grad.addColorStop(0, '#fff1c4')
  grad.addColorStop(0.55, GOLD)
  grad.addColorStop(1, GOLD_DEEP)
  g.fillStyle = grad
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fill()
}

const PIPS: Record<number, [number, number][]> = {
  1: [[0.5, 0.5]],
  2: [
    [0.28, 0.28],
    [0.72, 0.72],
  ],
  3: [
    [0.26, 0.26],
    [0.5, 0.5],
    [0.74, 0.74],
  ],
  4: [
    [0.28, 0.28],
    [0.72, 0.28],
    [0.28, 0.72],
    [0.72, 0.72],
  ],
  5: [
    [0.27, 0.27],
    [0.73, 0.27],
    [0.5, 0.5],
    [0.27, 0.73],
    [0.73, 0.73],
  ],
  6: [
    [0.28, 0.24],
    [0.72, 0.24],
    [0.28, 0.5],
    [0.72, 0.5],
    [0.28, 0.76],
    [0.72, 0.76],
  ],
}

/** 一面骰：朱漆底、暗边、金点（1 点大一圈） */
function dieFace(g: CanvasRenderingContext2D, x: number, y: number, s: number, n: number) {
  const grad = g.createLinearGradient(x, y, x + s, y + s)
  grad.addColorStop(0, '#b3271b')
  grad.addColorStop(1, '#7a140d')
  g.fillStyle = grad
  g.fillRect(x, y, s, s)
  g.strokeStyle = 'rgba(30,6,4,.55)'
  g.lineWidth = s * 0.07
  g.strokeRect(x + s * 0.035, y + s * 0.035, s * 0.93, s * 0.93)
  for (const [u, v] of PIPS[n]) pip(g, x + u * s, y + v * s, s * (n === 1 ? 0.15 : 0.085))
}

/** 小骰子图标（店招两端、立牌角上） */
function dieGlyph(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, n: number) {
  g.save()
  g.translate(cx, cy)
  g.rotate(-0.18)
  g.strokeStyle = GOLD
  g.lineWidth = s * 0.08
  const r = s * 0.18
  g.beginPath()
  g.roundRect(-s / 2, -s / 2, s, s, r)
  g.stroke()
  g.fillStyle = GOLD
  for (const [u, v] of PIPS[n]) {
    g.beginPath()
    g.arc((u - 0.5) * s * 0.92, (v - 0.5) * s * 0.92, s * 0.075, 0, Math.PI * 2)
    g.fill()
  }
  g.restore()
}

/** 金字：底下压一层暗影，像刻进漆里 */
function goldText(g: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, max?: number) {
  g.font = font
  g.fillStyle = 'rgba(20,4,2,.7)'
  g.fillText(text, x + 2, y + 3, max)
  const m = g.measureText(text)
  const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent
  const grad = g.createLinearGradient(0, y - h / 2, 0, y + h / 2)
  grad.addColorStop(0, '#fff0c2')
  grad.addColorStop(0.5, GOLD)
  grad.addColorStop(1, '#b98a3c')
  g.fillStyle = grad
  g.fillText(text, x, y, max)
}

function paintSign(g: CanvasRenderingContext2D) {
  const {x, y, w, h} = SIGN
  const grad = g.createLinearGradient(0, y, 0, y + h)
  grad.addColorStop(0, '#651810')
  grad.addColorStop(0.5, LACQUER)
  grad.addColorStop(1, '#2e0805')
  g.fillStyle = grad
  g.fillRect(x, y, w, h)
  g.strokeStyle = GOLD_DEEP
  g.lineWidth = 3
  g.strokeRect(x + 8, y + 8, w - 16, h - 16)
  g.strokeStyle = 'rgba(232,198,122,.45)'
  g.lineWidth = 1.5
  g.strokeRect(x + 14, y + 14, w - 28, h - 28)
  // 字距：老内核没有 letterSpacing 就按默认字距画
  const spaced = g as CanvasRenderingContext2D & {letterSpacing?: string}
  spaced.letterSpacing = '18px'
  goldText(g, FUJIA_HALL_NAME, x + w / 2 + 9, y + h / 2 + 4, `800 72px ${SERIF}`, 720)
  spaced.letterSpacing = '0px'
  dieGlyph(g, x + 92, y + h / 2, 50, 5)
  dieGlyph(g, x + w - 92, y + h / 2, 50, 6)
}

/** 门里：一间往深处走的暖屋——木地板、两排桌、一串灯笼、尽头一扇看得见山的窗 */
function paintDoor(g: CanvasRenderingContext2D) {
  const {x, y, w, h} = DOOR
  g.save()
  g.beginPath()
  g.rect(x, y, w, h)
  g.clip()
  const vx = x + w / 2,
    vy = y + h * 0.42
  // 墙与天花
  let grad = g.createLinearGradient(0, y, 0, y + h)
  grad.addColorStop(0, '#2a1610')
  grad.addColorStop(0.42, '#7a4a2c')
  grad.addColorStop(1, '#3a2216')
  g.fillStyle = grad
  g.fillRect(x, y, w, h)
  // 尽头的窗：黄昏天 + 两层山影
  const wx = vx - 46,
    wy = vy - 70,
    ww = 92,
    wh = 84
  grad = g.createLinearGradient(0, wy, 0, wy + wh)
  grad.addColorStop(0, '#f3c98a')
  grad.addColorStop(1, '#f7e2b8')
  g.fillStyle = grad
  g.fillRect(wx, wy, ww, wh)
  g.fillStyle = '#9fa58e'
  g.beginPath()
  g.moveTo(wx, wy + wh)
  for (const [u, v] of [
    [0, 0.62],
    [0.12, 0.38],
    [0.22, 0.58],
    [0.36, 0.22],
    [0.5, 0.55],
    [0.62, 0.34],
    [0.78, 0.6],
    [0.9, 0.42],
    [1, 0.66],
  ])
    g.lineTo(wx + u * ww, wy + v * wh)
  g.lineTo(wx + ww, wy + wh)
  g.fill()
  g.fillStyle = '#6f7a66'
  g.beginPath()
  g.moveTo(wx, wy + wh)
  for (const [u, v] of [
    [0, 0.8],
    [0.18, 0.6],
    [0.3, 0.78],
    [0.55, 0.52],
    [0.7, 0.8],
    [0.86, 0.64],
    [1, 0.82],
  ])
    g.lineTo(wx + u * ww, wy + v * wh)
  g.lineTo(wx + ww, wy + wh)
  g.fill()
  g.strokeStyle = INK
  g.lineWidth = 4
  g.strokeRect(wx, wy, ww, wh)
  g.beginPath()
  g.moveTo(wx + ww / 2, wy)
  g.lineTo(wx + ww / 2, wy + wh)
  g.stroke()
  // 地板：往消失点收的木纹
  grad = g.createLinearGradient(0, vy + 14, 0, y + h)
  grad.addColorStop(0, '#6b3f24')
  grad.addColorStop(1, '#2c170e')
  g.fillStyle = grad
  g.beginPath()
  g.moveTo(x, y + h)
  g.lineTo(vx - 60, vy + 14)
  g.lineTo(vx + 60, vy + 14)
  g.lineTo(x + w, y + h)
  g.fill()
  g.strokeStyle = 'rgba(20,10,6,.35)'
  g.lineWidth = 1.5
  for (let i = -5; i <= 5; i++) {
    g.beginPath()
    g.moveTo(vx + i * 12, vy + 14)
    g.lineTo(vx + i * 60, y + h)
    g.stroke()
  }
  // 两侧墙上的梁柱
  g.fillStyle = '#24140d'
  for (const s of [-1, 1])
    for (let k = 0; k < 4; k++) {
      const t = k / 4
      const px = vx + s * (62 + (w / 2 - 62) * (1 - t) ** 1.6)
      const top = vy - 76 - (vy - 76 - y) * (1 - t) ** 1.6
      const bot = vy + 14 + (y + h - vy - 14) * (1 - t) ** 1.6
      g.fillRect(px - (5 + 14 * (1 - t)) / 2, top, 5 + 14 * (1 - t), bot - top)
    }
  // 两排桌：近大远小，桌面有一块亮的小棋盘
  for (let k = 3; k >= 0; k--) {
    const t = k / 4
    const sc = 0.25 + (1 - t) * 0.95
    const ty = vy + 18 + (y + h - vy - 18) * (1 - t) ** 1.8 * 0.72
    for (const s of [-1, 1]) {
      const tx = vx + s * (26 + 84 * (1 - t) ** 1.5)
      g.fillStyle = '#1c0f0a'
      g.fillRect(tx - 30 * sc, ty, 6 * sc, 26 * sc)
      g.fillRect(tx + 24 * sc, ty, 6 * sc, 26 * sc)
      g.fillStyle = '#4b2416'
      g.fillRect(tx - 34 * sc, ty - 6 * sc, 68 * sc, 8 * sc)
      g.fillStyle = '#f2cf8a'
      g.fillRect(tx - 20 * sc, ty - 9 * sc, 40 * sc, 4 * sc)
    }
  }
  // 灯笼：两串往深处去
  for (let k = 0; k < 5; k++) {
    const t = k / 5
    const r = 13 * (1 - t) + 3
    for (const s of [-1, 1]) {
      const lx = vx + s * (20 + 70 * (1 - t) ** 1.4)
      const ly = y + 40 + (vy - 96 - y - 40) * t
      const glow = g.createRadialGradient(lx, ly, 0, lx, ly, r * 3.2)
      glow.addColorStop(0, 'rgba(255,170,90,.55)')
      glow.addColorStop(1, 'rgba(255,140,60,0)')
      g.fillStyle = glow
      g.fillRect(lx - r * 3.2, ly - r * 3.2, r * 6.4, r * 6.4)
      g.fillStyle = '#d2412a'
      g.beginPath()
      g.ellipse(lx, ly, r * 0.86, r, 0, 0, Math.PI * 2)
      g.fill()
    }
  }
  // 整体压一层暖光，门口亮、深处暗
  grad = g.createRadialGradient(vx, y + h, 10, vx, y + h * 0.55, h * 0.75)
  grad.addColorStop(0, 'rgba(255,196,120,.28)')
  grad.addColorStop(1, 'rgba(0,0,0,.18)')
  g.fillStyle = grad
  g.fillRect(x, y, w, h)
  g.restore()
}

const BOX_COLORS = ['#a8321f', '#2f5d55', '#2c3b5e', '#c08a2e', '#e8dcc0', '#6b2f4a', '#3f6b3a', '#8c5a2b']

/** 左窗：暖墙前四层货架，一盒盒桌游，有的竖放有的平摞 */
function paintShelves(g: CanvasRenderingContext2D) {
  const {x, y, w, h} = WIN_L
  const grad = g.createLinearGradient(0, y, 0, y + h)
  grad.addColorStop(0, '#f3dfb5')
  grad.addColorStop(1, '#d6b27a')
  g.fillStyle = grad
  g.fillRect(x, y, w, h)
  const rows = 4
  const top = y + 22
  const rowH = (h - 36) / rows
  let seed = 7
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let r = 0; r < rows; r++) {
    const base = top + (r + 1) * rowH
    let px = x + 14
    while (px < x + w - 30) {
      const flat = rnd() < 0.22
      const c = BOX_COLORS[Math.floor(rnd() * BOX_COLORS.length)]
      if (flat) {
        const bw = 52 + rnd() * 18
        for (let k = 0; k < 3; k++) {
          g.fillStyle = BOX_COLORS[(BOX_COLORS.indexOf(c) + k * 3) % BOX_COLORS.length]
          g.fillRect(px, base - 14 * (k + 1), bw, 13)
          g.fillStyle = 'rgba(255,240,200,.55)'
          g.fillRect(px + 6, base - 14 * (k + 1) + 5, bw * 0.5, 2)
        }
        px += bw + 6
      } else {
        const bw = 14 + rnd() * 10
        const bh = rowH * (0.62 + rnd() * 0.26)
        g.fillStyle = c
        g.fillRect(px, base - bh, bw, bh)
        g.fillStyle = 'rgba(255,236,190,.6)'
        g.fillRect(px + 3, base - bh + 8, bw - 6, 3)
        g.fillRect(px + 3, base - 18, bw - 6, 2)
        g.strokeStyle = 'rgba(30,16,8,.35)'
        g.lineWidth = 1
        g.strokeRect(px + 0.5, base - bh + 0.5, bw - 1, bh - 1)
        px += bw + 2
      }
    }
    g.fillStyle = '#4a2b18'
    g.fillRect(x, base, w, 9)
    g.fillStyle = 'rgba(0,0,0,.18)'
    g.fillRect(x, base + 9, w, 6)
  }
  // 两边货架立板
  g.fillStyle = '#3a2214'
  g.fillRect(x, y, 10, h)
  g.fillRect(x + w - 10, y, 10, h)
  // 窗内一层柔光
  const glow = g.createRadialGradient(x + w / 2, y + h * 0.3, 10, x + w / 2, y + h * 0.4, h * 0.8)
  glow.addColorStop(0, 'rgba(255,226,170,.25)')
  glow.addColorStop(1, 'rgba(40,20,10,.22)')
  g.fillStyle = glow
  g.fillRect(x, y, w, h)
}

/** 右窗：墙上一张装裱的「富甲天下」游线图，下面一张小桌摆着两颗骰子 */
function paintMap(g: CanvasRenderingContext2D) {
  const {x, y, w, h} = WIN_R
  let grad = g.createLinearGradient(0, y, 0, y + h)
  grad.addColorStop(0, '#3b2418')
  grad.addColorStop(1, '#22140d')
  g.fillStyle = grad
  g.fillRect(x, y, w, h)
  // 画框
  const fx = x + 30,
    fy = y + 30,
    fw = w - 60,
    fh = h * 0.62
  g.fillStyle = '#1a0f0a'
  g.fillRect(fx - 10, fy - 10, fw + 20, fh + 20)
  g.strokeStyle = GOLD_DEEP
  g.lineWidth = 3
  g.strokeRect(fx - 6, fy - 6, fw + 12, fh + 12)
  grad = g.createLinearGradient(fx, fy, fx + fw, fy + fh)
  grad.addColorStop(0, '#f6ead0')
  grad.addColorStop(1, '#e8d4a8')
  g.fillStyle = grad
  g.fillRect(fx, fy, fw, fh)
  // 图里：一条漓江、几座山、一圈 32 格游线
  g.strokeStyle = '#7fa9b5'
  g.lineWidth = 9
  g.lineCap = 'round'
  g.beginPath()
  g.moveTo(fx + fw * 0.18, fy + 8)
  g.bezierCurveTo(fx + fw * 0.6, fy + fh * 0.3, fx + fw * 0.25, fy + fh * 0.62, fx + fw * 0.7, fy + fh - 8)
  g.stroke()
  g.fillStyle = '#7d9877'
  for (const [u, v, s] of [
    [0.32, 0.36, 1],
    [0.42, 0.3, 1.3],
    [0.62, 0.46, 1.1],
    [0.55, 0.62, 0.9],
    [0.36, 0.7, 1.2],
  ]) {
    const px = fx + u * fw,
      py = fy + v * fh
    g.beginPath()
    g.moveTo(px - 16 * s, py + 12 * s)
    g.quadraticCurveTo(px - 10 * s, py - 22 * s, px, py - 26 * s)
    g.quadraticCurveTo(px + 10 * s, py - 22 * s, px + 16 * s, py + 12 * s)
    g.fill()
  }
  const cx = fx + fw / 2,
    cy = fy + fh / 2,
    rx = fw * 0.4,
    ry = fh * 0.4
  const tileCols = ['#b33a24', '#c78a2a', '#2f6b5c', '#3a4f7d']
  for (let i = 0; i < 32; i++) {
    const t = (i / 32) * Math.PI * 2
    const px = cx + Math.cos(t) * rx,
      py = cy + Math.sin(t) * ry
    g.fillStyle = i % 8 === 0 ? INK : tileCols[Math.floor(i / 2) % 4]
    g.fillRect(px - 7, py - 7, 14, 14)
    g.strokeStyle = '#f6ead0'
    g.lineWidth = 2
    g.strokeRect(px - 7, py - 7, 14, 14)
  }
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = INK
  g.font = `700 26px ${SERIF}`
  g.fillText('富 甲 天 下', cx, fy + fh - 22)
  // 小桌和骰子
  const ty = fy + fh + 64
  g.fillStyle = '#5a2c1a'
  g.fillRect(x + 54, ty, w - 108, 14)
  g.fillStyle = '#2a140c'
  g.fillRect(x + 70, ty + 14, 10, h - (ty - y) - 14)
  g.fillRect(x + w - 80, ty + 14, 10, h - (ty - y) - 14)
  dieFace(g, x + w / 2 - 50, ty - 40, 36, 5)
  dieFace(g, x + w / 2 + 12, ty - 34, 30, 3)
  // 一盏吊灯打在画上
  const glow = g.createRadialGradient(cx, y + 6, 4, cx, y + h * 0.35, h * 0.7)
  glow.addColorStop(0, 'rgba(255,214,150,.38)')
  glow.addColorStop(1, 'rgba(0,0,0,.2)')
  g.fillStyle = glow
  g.fillRect(x, y, w, h)
}

/** 门帘：靛蓝土布，金线一圈小棋盘，中间两颗骰子 */
function paintCurtain(g: CanvasRenderingContext2D) {
  const {x, y, w, h} = CURTAIN
  const grad = g.createLinearGradient(x, 0, x + w, 0)
  grad.addColorStop(0, '#1d2c46')
  grad.addColorStop(0.5, '#27395a')
  grad.addColorStop(1, '#1b2942')
  g.fillStyle = grad
  g.fillRect(x, y, w, h)
  // 布纹竖褶
  for (let i = 0; i < 9; i++) {
    const px = x + (i + 0.5) * (w / 9)
    const fold = g.createLinearGradient(px - 12, 0, px + 12, 0)
    fold.addColorStop(0, 'rgba(0,0,0,0)')
    fold.addColorStop(0.5, 'rgba(255,255,255,.06)')
    fold.addColorStop(1, 'rgba(0,0,0,.12)')
    g.fillStyle = fold
    g.fillRect(px - 12, y, 24, h)
  }
  g.fillStyle = '#c9a15a'
  g.fillRect(x, y, w, 10)
  g.fillRect(x, y + h - 8, w, 8)
  const cx = x + w / 2,
    cy = y + h * 0.5,
    r = w * 0.34
  g.strokeStyle = GOLD
  g.lineWidth = 2.5
  for (let i = 0; i < 16; i++) {
    const t = (i / 16) * Math.PI * 2
    g.strokeRect(cx + Math.cos(t) * r - 6, cy + Math.sin(t) * r - 6, 12, 12)
  }
  dieGlyph(g, cx - 18, cy - 4, 30, 5)
  dieGlyph(g, cx + 20, cy + 8, 26, 2)
}

function paintBanner(g: CanvasRenderingContext2D) {
  const {x, y, w, h} = BANNER
  const grad = g.createLinearGradient(x, 0, x + w, 0)
  grad.addColorStop(0, '#8e1f15')
  grad.addColorStop(0.5, '#a9291c')
  grad.addColorStop(1, '#841b12')
  g.fillStyle = grad
  g.fillRect(x, y, w, h)
  g.strokeStyle = GOLD
  g.lineWidth = 3
  g.strokeRect(x + 7, y + 7, w - 14, h - 14)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const chars = ['富', '甲', '天', '下']
  chars.forEach((c, i) => {
    g.fillStyle = '#fbf0d6'
    g.font = `800 52px ${SERIF}`
    g.fillText(c, x + w / 2, y + 44 + i * 66)
  })
}

/** 开桌立牌：黑板漆面、粉笔金字 */
function paintMenu(g: CanvasRenderingContext2D) {
  const {x, y, w, h} = MENU
  g.fillStyle = '#1f2421'
  g.fillRect(x, y, w, h)
  g.strokeStyle = '#7a5434'
  g.lineWidth = 10
  g.strokeRect(x + 5, y + 5, w - 10, h - 10)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = GOLD
  g.font = `800 34px ${SERIF}`
  g.fillText('今日开桌', x + w / 2, y + 52)
  g.fillStyle = 'rgba(240,234,220,.88)'
  g.font = `500 21px ${SERIF}`
  g.fillText('四人一桌', x + w / 2, y + 112)
  g.fillText('桂林地产', x + w / 2, y + 144)
  g.fillStyle = GOLD
  g.font = `700 30px ${SERIF}`
  g.fillText('每位 ¥500', x + w / 2, y + 206)
  dieGlyph(g, x + w / 2 - 22, y + 258, 26, 4)
  dieGlyph(g, x + w / 2 + 20, y + 262, 22, 1)
}

/** 灯笼侧面：朱红绢、竖骨、中间亮四周暗 */
function paintLantern(g: CanvasRenderingContext2D) {
  const {x, y, w, h} = LANTERN
  const grad = g.createLinearGradient(0, y, 0, y + h)
  grad.addColorStop(0, '#7e1a10')
  grad.addColorStop(0.5, '#ff6a3a')
  grad.addColorStop(1, '#7e1a10')
  g.fillStyle = grad
  g.fillRect(x, y, w, h)
  g.strokeStyle = 'rgba(80,14,8,.55)'
  g.lineWidth = 2
  for (let i = 0; i <= 10; i++) {
    g.beginPath()
    g.moveTo(x + (i / 10) * w, y)
    g.lineTo(x + (i / 10) * w, y + h)
    g.stroke()
  }
}

function paintDice(g: CanvasRenderingContext2D) {
  const {x, y, cell} = DIE
  for (let n = 1; n <= 6; n++) dieFace(g, x + ((n - 1) % 3) * cell, y + Math.floor((n - 1) / 3) * cell, cell, n)
}

function paintAtlas(g: CanvasRenderingContext2D) {
  g.clearRect(0, 0, ATLAS, ATLAS)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  paintSign(g)
  paintDoor(g)
  paintShelves(g)
  paintMap(g)
  paintCurtain(g)
  paintBanner(g)
  paintMenu(g)
  paintLantern(g)
  paintDice(g)
}

function drawAtlas() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = ATLAS
  const g = canvas.getContext('2d')
  if (g) paintAtlas(g)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  // 衬线字体可能还没下载：下好后重画一次
  if (g && document.fonts && document.fonts.status !== 'loaded')
    void document.fonts.ready.then(() => {
      paintAtlas(g)
      map.needsUpdate = true
    })
  return map
}

// ── 几何 ──

function remapUv(geo: THREE.BufferGeometry, r: Rect, from = 0, to = Infinity) {
  const uv = geo.getAttribute('uv')
  const u0 = r.x / ATLAS,
    u1 = (r.x + r.w) / ATLAS,
    v1 = 1 - r.y / ATLAS,
    v0 = 1 - (r.y + r.h) / ATLAS
  for (let i = from; i < Math.min(to, uv.count); i++)
    uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0))
  return geo
}

/** 朝 +Z 的平面，UV 落到图集一块 */
const atlasPlane = (r: Rect, w: number, h: number) => remapUv(new THREE.PlaneGeometry(w, h), r)

/** 骰子：每面贴一格点数；faces 按 +X −X +Y −Y +Z −Z 给点数 */
function dieGeo(size: number, faces: readonly number[]) {
  const geo = new THREE.BoxGeometry(size, size, size)
  faces.forEach((n, f) => {
    const {x, y, cell} = DIE
    const r = {x: x + ((n - 1) % 3) * cell + 2, y: y + Math.floor((n - 1) / 3) * cell + 2, w: cell - 4, h: cell - 4}
    remapUv(geo, r, f * 4, f * 4 + 4)
  })
  return geo
}

/** 实色盒子，去 UV、去索引，好和别的木作并成一个网格 */
function paintedBox(w: number, h: number, d: number, x: number, y: number, z: number, hex: number) {
  return tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex)
}

function tint(geo: THREE.BufferGeometry, hex: number) {
  const g = geo.index ? geo.toNonIndexed() : geo
  g.deleteAttribute('uv')
  const c = new THREE.Color(hex)
  const n = g.getAttribute('position').count
  const colors = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3)
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return g
}

const BLACK = 0x1c1411
const GOLDEN = 0xc89a4e
const RED_LACQ = 0x4f130c
const STONE = 0x8a857c
const WOOD = 0x5a3822

/** 门面局部：墙面在中段 z = −0.32，两侧墙段往前收（内凹弧墙），x 处的墙面 z */
const wallZ = (x: number) =>
  x < -2.967 ? -0.32 + (-2.967 - x) * 0.3284 : x > 2.967 ? -0.32 + (x - 2.967) * 0.2114 : -0.32
/** 廊下吊灯笼：沿弧墙往外 1.1 m，从玻璃塔底（4.4 m）垂下 */
const STRING_LANTERNS = [-6.8, -5.1, 5.1, 6.8].map(x => ({x, z: wallZ(x) + 1.1}))
const SOFFIT = 4.38

/** 门口地上一摊暖光：径向渐变，叠加混合 */
function drawSpill() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const g = canvas.getContext('2d')
  if (g) {
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
    grad.addColorStop(0, 'rgba(255,196,120,1)')
    grad.addColorStop(0.45, 'rgba(255,170,90,.45)')
    grad.addColorStop(1, 'rgba(255,150,70,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, 128, 128)
  }
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return map
}

export function createFujiaStorefront(scene: THREE.Scene, addCollider?: (spec: ObstacleVolumeSpec) => void) {
  const front = FUJIA_FRONT
  // 骰子：廊下一大一小。大的立在一角上，像刚掷出去还没倒
  const bigDie = dieGeo(1, [5, 2, 3, 4, 6, 1])
    .rotateZ(Math.PI / 4)
    .rotateY(0.55)
    .translate(-4.3, 0.34 + Math.SQRT1_2, 3.2)
  const smallDie = dieGeo(0.5, [2, 5, 6, 1, 3, 4]).rotateY(0.35).translate(-3.05, 0.38, 4.15)

  const lanternBody = (x: number, y: number, z: number, r: number, h: number) =>
    remapUv(new THREE.CylinderGeometry(r, r, h, 12, 1, true), LANTERN).translate(x, y, z)

  // 灯箱面：不受光，夜里也亮着；略压暗免得白天过曝。整座门楼压在 4.2 m 以内，头顶 4.4 m 是玻璃塔底
  const faces = mergeGeometries([
    atlasPlane(SIGN, 6.2, 0.6).translate(0, 3.8, 0.672),
    atlasPlane(DOOR, 1.9, 2.75).translate(0, 1.515, 0.05),
    atlasPlane(WIN_L, 1.86, 2.33).translate(-2.0, 1.785, 0.05),
    atlasPlane(WIN_R, 1.86, 2.33).translate(2.0, 1.785, 0.05),
    atlasPlane(CURTAIN, 0.93, 1.48).translate(-0.47, 2.12, 0.24),
    atlasPlane(CURTAIN, 0.93, 1.48).translate(0.47, 2.12, 0.245),
    atlasPlane(BANNER, 0.5, 1.34)
      .rotateY(-Math.PI / 2)
      .translate(-3.108, 2.53, 1.07),
    atlasPlane(BANNER, 0.5, 1.34)
      .rotateY(Math.PI / 2)
      .translate(-3.092, 2.53, 1.07),
    atlasPlane(MENU, 0.6, 1.02).translate(0, 0, 0.008).rotateX(-0.2).rotateY(-0.3).translate(2.45, 0.66, 1.78),
    lanternBody(-2.38, 2.8, 0.5, 0.25, 0.46),
    lanternBody(2.38, 2.8, 0.5, 0.25, 0.46),
    ...STRING_LANTERNS.map(l => lanternBody(l.x, 3.62, l.z, 0.22, 0.4)),
    bigDie,
    smallDie,
  ])

  // 木作漆作：门楼、门框、窗棂、窗下护墙、店招底板和檐、灯笼铜帽、幌杆、骰子座、立牌架
  const shellParts: THREE.BufferGeometry[] = []
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) =>
    shellParts.push(paintedBox(w, h, d, x, y, z, hex))
  /** 一盏灯笼的铜帽、流苏、吊绳；body 中心 y、半高 hh、半径 r */
  const lanternTrim = (x: number, y: number, z: number, r: number, hh: number, ropeTop: number) => {
    shellParts.push(tint(new THREE.CylinderGeometry(r * 0.6, r * 0.8, 0.07, 12).translate(x, y + hh + 0.03, z), GOLDEN))
    shellParts.push(tint(new THREE.CylinderGeometry(r * 0.8, r * 0.6, 0.07, 12).translate(x, y - hh - 0.03, z), GOLDEN))
    box(0.05, 0.3, 0.05, x, y - hh - 0.21, z, 0x9c2216)
    const top = y + hh + 0.065
    box(0.015, ropeTop - top, 0.015, x, (ropeTop + top) / 2, z, 0x2b1a12)
  }
  for (const s of [-1, 1]) {
    const px = s * 3.1
    box(0.34, 4.15, 0.36, px, 1.875, 0.32, BLACK) // 柱
    box(0.48, 0.3, 0.5, px, 0.05, 0.32, STONE) // 柱础
    box(0.36, 0.03, 0.38, px, 3.2, 0.32, GOLDEN) // 柱头金箍
    // 窗：窗台、窗楣、两根竖棂一道横棂、窗下护墙和护墙金线
    const wx = s * 2.0
    box(1.92, 0.1, 0.3, wx, 0.61, 0.17, BLACK)
    box(1.92, 0.1, 0.2, wx, 3.0, 0.13, BLACK)
    for (const o of [-0.31, 0.31]) box(0.05, 2.33, 0.06, wx + o, 1.785, 0.1, BLACK)
    box(1.86, 0.05, 0.06, wx, 2.27, 0.1, BLACK)
    box(1.86, 0.56, 0.12, wx, 0.28, 0.11, 0x2a1510)
    box(1.86, 0.03, 0.02, wx, 0.53, 0.18, GOLDEN)
    // 门框
    box(0.12, 2.95, 0.24, s * 1.01, 1.475, 0.18, BLACK)
    // 门两侧灯笼挂在额枋下
    lanternTrim(s * 2.38, 2.8, 0.5, 0.25, 0.23, 3.3)
  }
  // 廊下一串灯笼从玻璃塔底垂下
  for (const l of STRING_LANTERNS) lanternTrim(l.x, 3.62, l.z, 0.22, 0.2, SOFFIT)
  box(2.14, 0.16, 0.24, 0, 2.97, 0.18, BLACK) // 门楣
  box(1.98, 0.025, 0.025, 0, 2.86, 0.25, GOLDEN) // 帘杆
  box(2.3, 0.16, 0.56, 0, 0.06, 0.3, STONE) // 门槛石
  box(6.64, 0.18, 0.58, 0, 3.39, 0.33, BLACK) // 额枋
  box(6.4, 0.64, 0.54, 0, 3.8, 0.39, RED_LACQ) // 店招底板
  for (const y of [3.515, 4.085]) box(6.42, 0.025, 0.012, 0, y, 0.676, GOLDEN)
  box(6.72, 0.08, 0.82, 0, 4.16, 0.39, 0x2a2622) // 檐
  // 幌杆
  box(0.04, 0.04, 0.86, -3.1, 3.23, 0.93, 0x1b1b1b)
  box(0.02, 0.03, 0.5, -3.1, 1.86, 1.07, GOLDEN)
  // 大骰子的石座
  shellParts.push(tint(new THREE.CylinderGeometry(0.88, 0.95, 0.54, 20).translate(-4.3, 0.07, 3.2), 0x6d6a65))
  shellParts.push(tint(new THREE.CylinderGeometry(0.9, 0.9, 0.03, 20).translate(-4.3, 0.345, 3.2), GOLDEN))
  // 立牌架：两片木框，一前一后斜撑
  for (const [rx, dz] of [
    [-0.2, -0.012],
    [0.2, -0.2],
  ] as const)
    shellParts.push(
      tint(
        new THREE.BoxGeometry(0.66, 1.08, 0.03)
          .translate(0, 0, dz)
          .rotateX(rx)
          .rotateY(-0.3)
          .translate(2.45, 0.66, 1.78),
        WOOD,
      ),
    )
  const shell = mergeGeometries(shellParts)
  for (const p of shellParts) p.dispose()
  if (!faces || !shell) return undefined

  const root = new THREE.Group()
  root.name = 'fujia-storefront'
  root.position.set(front.x, front.y, front.z)
  root.rotation.y = front.yaw
  root.visible = false
  const map = drawAtlas()
  const faceMat = new THREE.MeshBasicMaterial({map, color: 0xdedede})
  const faceMesh = new THREE.Mesh(faces, faceMat)
  faceMesh.name = 'fujia-storefront-faces'
  const shellMat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.42, metalness: 0.12})
  const shellMesh = new THREE.Mesh(shell, shellMat)
  shellMesh.name = 'fujia-storefront-shell'
  // 门口一摊暖光，像屋里的灯漏出来；檐下常年背光，没有它门面像贴在黑墙上
  const spillMap = drawSpill()
  const spill = new THREE.PlaneGeometry(7.2, 4.6).rotateX(-Math.PI / 2).translate(0, 0.06, 2.0)
  const spillMat = new THREE.MeshBasicMaterial({
    map: spillMap,
    color: 0x8a6a48,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
  const spillMesh = new THREE.Mesh(spill, spillMat)
  spillMesh.name = 'fujia-storefront-spill'
  spillMesh.renderOrder = 1
  root.add(faceMesh, shellMesh, spillMesh)
  scene.add(root)

  // 门楼两柱、骰子和石座、立牌：走路撞得上；门口那块留空
  addCollider?.({
    id: 'fujia-storefront',
    origin: [front.x, front.y, front.z],
    rotationY: front.yaw,
    boxes: [
      {minX: -3.29, maxX: -2.91, minZ: 0.1, maxZ: 0.56, minY: -0.6, maxY: 3.95, label: 'fujia-pillar'},
      {minX: 2.91, maxX: 3.29, minZ: 0.1, maxZ: 0.56, minY: -0.6, maxY: 3.95, label: 'fujia-pillar'},
      {minX: -5.25, maxX: -3.35, minZ: 2.25, maxZ: 4.15, minY: -0.6, maxY: 1.9, label: 'fujia-die'},
      {minX: -3.4, maxX: -2.7, minZ: 3.8, maxZ: 4.5, minY: -0.6, maxY: 0.7, label: 'fujia-die'},
      {minX: 2.1, maxX: 2.8, minZ: 1.45, maxZ: 2.1, minY: -0.6, maxY: 1.15, label: 'fujia-menu'},
    ],
  })

  return {
    root,
    /** 只画玩家 160 m 内的门面，远处不占 draw call */
    tick(x: number, z: number) {
      root.visible = (front.x - x) ** 2 + (front.z - z) ** 2 < SHOW * SHOW
    },
    dispose() {
      scene.remove(root)
      faces.dispose()
      shell.dispose()
      spill.dispose()
      map.dispose()
      spillMap.dispose()
      faceMat.dispose()
      shellMat.dispose()
      spillMat.dispose()
    },
  }
}
