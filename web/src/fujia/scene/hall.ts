/**
 * 甲天下桌游馆大厅：开场 CG 的布景。18 × 22 m、层高 7.2 m 的茶馆式大厅：西墙四扇落地窗外是漓江山水，北墙一架
 * 四扇漆金屏风，东墙一整面桌游架，南墙门洞通走廊；四根朱漆柱圈出中间一张大漆桌，桌上就是棋盘。四角各一张小桌。
 * 单位和棋盘一致：HALL_K 单位 = 1 m，桌面高度就是棋盘那张漆桌（board.ts 的 TABLE_Y）。入盘后整组藏起来。
 * 网格 5 个：地板 / 墙顶木作 / 家具 / 画面（受光）/ 灯与窗景（不受光）。墙和顶也投影：太阳斜着从西窗照进来，
 * 窗棂的影子落在地上、桌上、人身上。
 */
import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {HALL_K as K, TABLE_D, TABLE_H, TABLE_W, TABLE_Y} from './board'
import {buildHallDoors} from './hall-door'
import {type Bin, rng} from './util'

export const FLOOR_Y = TABLE_Y - TABLE_H * K
const HX = 9,
  HZ = 11,
  CEIL = 7.2
/** 桌子两侧各吊一盏宫灯：灯底离地、离桌心（米）。挂在两侧，俯看棋盘时不挡 */
export const LAMP_Y = 2.95
/** 两盏宫灯离桌心的东西距离（米） */
export const LAMP_X = 1.6
/** 四个人围桌站的位置（米，桌心为原点）：0 号（你）站北头冲着镜头，东边两个、西边一个，南头空着给镜头 */
export const HALL_SPOTS: readonly (readonly [number, number])[] = [
  [-0.15, -1.85],
  [1.55, -0.6],
  [1.5, 0.85],
  [-1.6, 0.25],
]
/** 开场镜头站在门外廊下：离桌心（米，往南）；竖屏再退 1.6 m，两扇门整个进画 */
export const HALL_PORCH = HZ + 5
/** 镜头可以待的范围（米）：离墙、离书架留 1 m */
export const HALL_ROOM = {x: HX - 1.1, z: HZ - 1}
/** 窗外斜阳（指向光源）：仰角约 22°，从西窗穿过亮子正好落在桌上 */
export const HALL_SUN = new THREE.Vector3(-0.9, 0.37, -0.22).normalize()

type Rect = readonly [number, number, number, number]
const CW = 2048,
  CH = 1024
const LAND: Rect = [0, 0, 1024, 512]
const MURAL: Rect = [1024, 0, 1024, 512]
const SHELF: Rect = [0, 512, 512, 512]
const RUG: Rect = [512, 512, 512, 512]
const DOOR: Rect = [1024, 512, 256, 512]
const LANTERN: Rect = [1280, 512, 128, 256]
const LAMP: Rect = [1280, 768, 256, 128]
const MINI: Rect = [1280, 896, 128, 128]
const SCROLL_A: Rect = [1536, 512, 128, 512]
const SCROLL_B: Rect = [1664, 512, 128, 512]
const PLAQUE: Rect = [1792, 512, 256, 96]

const PLASTER = 0xc9b898,
  WOOD = 0x3b2517,
  DARK = 0x1d130d,
  BEAM = 0x34210f,
  RED = 0x74190f,
  GOLD = 0xc69a4c,
  STONE = 0x7b766c,
  CELADON = 0x9db9a6

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')]
}

/** 一座喀斯特峰：两侧陡、顶圆 */
function peak(g: CanvasRenderingContext2D, cx: number, base: number, w: number, ht: number): void {
  g.beginPath()
  g.moveTo(cx - w, base)
  g.bezierCurveTo(cx - w * 0.5, base - ht * 0.12, cx - w * 0.78, base - ht, cx, base - ht)
  g.bezierCurveTo(cx + w * 0.78, base - ht, cx + w * 0.5, base - ht * 0.12, cx + w, base)
  g.closePath()
}

/** 窗外：傍晚逆光的漓江峰林。四层山由远及近一层比一层深，山脊镶一道夕照的金边，江面一道日影，一只竹筏 */
function paintLandscape(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect): void {
  const r = rng(21)
  g.save()
  g.beginPath()
  g.rect(ox, oy, w, h)
  g.clip()
  const sky = g.createLinearGradient(0, oy, 0, oy + h)
  sky.addColorStop(0, '#7d8c8f')
  sky.addColorStop(0.4, '#c9a77a')
  sky.addColorStop(0.7, '#eab46a')
  sky.addColorStop(0.86, '#f2c27a')
  sky.addColorStop(1, '#e0a862')
  g.fillStyle = sky
  g.fillRect(ox, oy, w, h)
  const sunX = ox + w * 0.56,
    sunY = oy + h * 0.73
  const glow = g.createRadialGradient(sunX, sunY, 4, sunX, sunY, w * 0.32)
  glow.addColorStop(0, 'rgba(255,240,200,1)')
  glow.addColorStop(0.12, 'rgba(255,226,170,.7)')
  glow.addColorStop(1, 'rgba(255,214,150,0)')
  g.fillStyle = glow
  g.fillRect(ox, oy, w, h)
  const horizon = oy + h * 0.84
  const haze = [238, 178, 104]
  const layers = [
    {col: [176, 138, 104], n: 24, hl: 0.06, hh: 0.14, wl: 0.014, wh: 0.028, rim: 0},
    {col: [134, 106, 84], n: 17, hl: 0.1, hh: 0.21, wl: 0.018, wh: 0.034, rim: 0.25},
    {col: [92, 76, 64], n: 12, hl: 0.14, hh: 0.29, wl: 0.022, wh: 0.042, rim: 0.4},
    {col: [50, 42, 38], n: 9, hl: 0.19, hh: 0.4, wl: 0.028, wh: 0.052, rim: 0.6},
  ]
  const near: {cx: number; w: number; ht: number}[] = []
  layers.forEach((L, li) => {
    const base = horizon + li * h * 0.006
    for (let i = 0; i < L.n; i++) {
      const cx = ox + ((i + 0.15 + r() * 0.7) / L.n) * w,
        pw = w * (L.wl + r() * (L.wh - L.wl)),
        ht = h * (L.hl + r() * (L.hh - L.hl))
      const [cr, cg, cb] = L.col
      if (L.rim) {
        g.fillStyle = `rgba(255,214,150,${L.rim})`
        peak(g, cx, base - 2.5, pw, ht)
        g.fill()
      }
      const body = g.createLinearGradient(0, base - ht, 0, base)
      body.addColorStop(0, `rgb(${cr},${cg},${cb})`)
      body.addColorStop(0.6, `rgb(${cr + 8},${cg + 6},${cb + 2})`)
      body.addColorStop(1, `rgb(${(cr + haze[0]) >> 1},${(cg + haze[1]) >> 1},${(cb + haze[2]) >> 1})`)
      g.fillStyle = body
      peak(g, cx, base, pw, ht)
      g.fill()
      g.save()
      g.clip()
      g.strokeStyle = `rgba(20,26,26,${0.04 + li * 0.035})`
      g.lineWidth = 1
      for (let k = 0; k < 8 + li * 6; k++) {
        const x = cx - pw * 0.8 + r() * pw * 1.6
        g.beginPath()
        g.moveTo(x, base - ht * (0.25 + r() * 0.65))
        g.lineTo(x + (r() - 0.5) * 5, base)
        g.stroke()
      }
      g.restore()
      if (li === 3) near.push({cx, w: pw, ht})
    }
    const mist = g.createLinearGradient(0, base - h * 0.08, 0, base)
    mist.addColorStop(0, `rgba(${haze[0]},${haze[1]},${haze[2]},0)`)
    mist.addColorStop(1, `rgba(${haze[0]},${haze[1]},${haze[2]},.8)`)
    g.fillStyle = mist
    g.fillRect(ox, base - h * 0.08, w, h * 0.08)
  })
  // 江面：天光、倒影、日影
  const wy = horizon + h * 0.03
  const water = g.createLinearGradient(0, wy, 0, oy + h)
  water.addColorStop(0, '#e9b56e')
  water.addColorStop(1, '#6f6656')
  g.fillStyle = water
  g.fillRect(ox, wy, w, oy + h - wy)
  g.save()
  g.beginPath()
  g.rect(ox, wy, w, oy + h - wy)
  g.clip()
  g.globalAlpha = 0.2
  g.fillStyle = '#3c4444'
  for (const s of near) {
    g.beginPath()
    g.moveTo(s.cx - s.w, wy)
    g.bezierCurveTo(s.cx - s.w * 0.5, wy + s.ht * 0.05, s.cx - s.w * 0.78, wy + s.ht * 0.45, s.cx, wy + s.ht * 0.45)
    g.bezierCurveTo(s.cx + s.w * 0.78, wy + s.ht * 0.45, s.cx + s.w * 0.5, wy + s.ht * 0.05, s.cx + s.w, wy)
    g.fill()
  }
  g.globalAlpha = 1
  for (let i = 0; i < 70; i++) {
    const y = wy + 2 + r() * (oy + h - wy),
      spread = 10 + (y - wy) * 0.5,
      x = sunX + (r() - 0.5) * spread * 2
    g.strokeStyle = `rgba(255,236,190,${0.25 + r() * 0.4})`
    g.lineWidth = 1.2
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + 8 + r() * 26, y)
    g.stroke()
  }
  g.restore()
  // 岸边一线竹丛：一蓬一蓬圆顶，不能排成楼房似的方块
  g.fillStyle = '#3b3530'
  for (let x = ox - 4; x < ox + w + 4; x += 5 + r() * 7) {
    const bh = 3 + r() * 5 + (Math.sin(x * 0.04) + 1) * 2.5,
      bw = 4 + r() * 6
    g.beginPath()
    g.ellipse(x, wy, bw, bh, 0, Math.PI, 0)
    g.fill()
  }
  // 竹筏和撑篙人（逆光剪影）
  const bx = ox + w * 0.47,
    by = wy + h * 0.05
  g.fillStyle = '#2c2a26'
  g.fillRect(bx, by, 36, 3)
  g.fillRect(bx + 23, by - 12, 3, 12)
  g.beginPath()
  g.moveTo(bx + 19, by - 12)
  g.lineTo(bx + 24.5, by - 16)
  g.lineTo(bx + 30, by - 12)
  g.fill()
  g.strokeStyle = '#2c2a26'
  g.lineWidth = 1
  g.beginPath()
  g.moveTo(bx + 27, by - 10)
  g.lineTo(bx + 42, by + 8)
  g.stroke()
  g.restore()
}

function goldGrad(g: CanvasRenderingContext2D, y0: number, y1: number): CanvasGradient {
  const gr = g.createLinearGradient(0, y0, 0, y1)
  gr.addColorStop(0, '#f0d58e')
  gr.addColorStop(0.5, '#c99a48')
  gr.addColorStop(1, '#8d6a2e')
  return gr
}

/** 北墙屏风：黑漆四扇，金描山水跨扇连成一幅，满月、江、一叶舟，右下一方朱印 */
function paintMural(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect): void {
  const r = rng(5)
  g.save()
  g.fillStyle = '#17100c'
  g.fillRect(ox, oy, w, h)
  for (let i = 0; i < 140; i++) {
    const y = oy + r() * h
    g.strokeStyle = `rgba(${r() < 0.5 ? '60,30,20' : '4,2,1'},${0.06 + r() * 0.06})`
    g.lineWidth = 1 + r() * 3
    g.beginPath()
    g.moveTo(ox, y)
    for (let x = 0; x <= w; x += 64) g.lineTo(ox + x, y + Math.sin(x * 0.01 + i) * 3)
    g.stroke()
  }
  const gold = goldGrad(g, oy, oy + h)
  // 满月
  g.fillStyle = 'rgba(222,186,110,.9)'
  g.beginPath()
  g.arc(ox + w * 0.74, oy + h * 0.25, h * 0.075, 0, Math.PI * 2)
  g.fill()
  // 峰：两排，后排矮、前排高；山体由赭红渐入黑漆，金线勾脊，左侧排皴，山腰一抹金箔云
  const rows = [
    {n: 13, v: 0.8, hl: 0.18, hh: 0.34, wl: 0.028, wh: 0.042, top: '#4a2416', line: 1.2},
    {n: 9, v: 0.88, hl: 0.3, hh: 0.6, wl: 0.036, wh: 0.058, top: '#6b3219', line: 2},
  ]
  for (const row of rows) {
    for (let i = 0; i < row.n; i++) {
      const cx = ox + ((i + 0.2 + r() * 0.6) / row.n) * w,
        base = oy + row.v * h,
        ww = w * (row.wl + r() * (row.wh - row.wl)),
        ht = h * (row.hl + r() * (row.hh - row.hl))
      const body = g.createLinearGradient(0, base - ht, 0, base)
      body.addColorStop(0, row.top)
      body.addColorStop(0.55, '#2a130b')
      body.addColorStop(1, '#140a06')
      g.fillStyle = body
      peak(g, cx, base, ww, ht)
      g.fill()
      g.strokeStyle = gold
      g.lineWidth = row.line
      g.stroke()
      g.save()
      g.clip()
      g.strokeStyle = 'rgba(214,170,90,.35)'
      g.lineWidth = 1
      for (let k = 0; k < 10; k++) {
        const y = base - ht * (0.12 + k * 0.085)
        g.beginPath()
        g.moveTo(cx - ww * 0.95, y + 7)
        g.quadraticCurveTo(cx - ww * 0.5, y + 2, cx - ww * (0.2 + r() * 0.2), y)
        g.stroke()
      }
      g.restore()
    }
    const band = g.createLinearGradient(0, oy + row.v * h - h * 0.12, 0, oy + row.v * h)
    band.addColorStop(0, 'rgba(214,170,90,0)')
    band.addColorStop(0.7, 'rgba(214,170,90,.16)')
    band.addColorStop(1, 'rgba(214,170,90,0)')
    g.fillStyle = band
    g.fillRect(ox, oy + row.v * h - h * 0.12, w, h * 0.12)
  }
  // 江：两道金线蜿蜒，一叶小舟
  g.strokeStyle = gold
  g.lineWidth = 1.6
  for (const dy of [0, 0.045]) {
    g.beginPath()
    g.moveTo(ox, oy + h * (0.9 + dy))
    g.bezierCurveTo(
      ox + w * 0.3,
      oy + h * (0.86 + dy),
      ox + w * 0.55,
      oy + h * (0.95 + dy),
      ox + w,
      oy + h * (0.89 + dy),
    )
    g.stroke()
  }
  g.fillStyle = gold
  const bx = ox + w * 0.3,
    by = oy + h * 0.905
  g.beginPath()
  g.moveTo(bx - 16, by)
  g.quadraticCurveTo(bx, by + 6, bx + 16, by)
  g.fill()
  g.fillRect(bx - 1, by - 12, 2, 12)
  // 祥云
  g.lineWidth = 1.4
  for (const [u, v, s] of [
    [0.27, 0.2, 1],
    [0.5, 0.13, 0.8],
    [0.9, 0.12, 0.9],
  ]) {
    const cx = ox + u * w,
      cy = oy + v * h,
      rr = 9 * s
    g.beginPath()
    g.arc(cx, cy, rr, Math.PI * 0.2, Math.PI * 1.9)
    g.arc(cx + rr * 1.8, cy + 2, rr * 0.8, Math.PI, Math.PI * 2.2)
    g.moveTo(cx - rr * 1.6, cy + rr)
    g.lineTo(cx + rr * 3.4, cy + rr)
    g.stroke()
  }
  // 朱印
  const sx = ox + w * 0.955,
    sy = oy + h * 0.66,
    ss = h * 0.06
  g.fillStyle = '#a5281b'
  g.fillRect(sx, sy, ss, ss)
  g.strokeStyle = '#efe2c8'
  g.lineWidth = 2
  g.strokeRect(sx + 4, sy + 4, ss - 8, ss - 8)
  g.beginPath()
  g.moveTo(sx + ss / 2, sy + 7)
  g.lineTo(sx + ss / 2, sy + ss - 7)
  g.moveTo(sx + 8, sy + ss / 2)
  g.lineTo(sx + ss - 8, sy + ss / 2)
  g.stroke()
  // 四扇之间的缝和每扇的金框
  const pw = w / 4
  for (let i = 0; i < 4; i++) {
    g.strokeStyle = gold
    g.lineWidth = 3
    g.strokeRect(ox + i * pw + 9, oy + 9, pw - 18, h - 18)
    g.lineWidth = 1
    g.strokeRect(ox + i * pw + 16, oy + 16, pw - 32, h - 32)
  }
  g.fillStyle = '#0a0705'
  for (let i = 1; i < 4; i++) g.fillRect(ox + i * pw - 3, oy, 6, h)
  g.restore()
}

/** 一格桌游架：五层，盒子立着、横着摞着，压暗的朱、靛、赭、玉、米色 */
function paintShelf(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect): void {
  const r = rng(9)
  const pal = ['#7d2a20', '#2f4a5e', '#c49a4a', '#3f5d4a', '#d9cfb8', '#5a3d5c', '#a8552e', '#253445', '#8c7a52']
  g.save()
  g.fillStyle = '#1b110b'
  g.fillRect(ox, oy, w, h)
  const rows = 5,
    board = 12,
    rh = (h - board * (rows + 1)) / rows
  for (let row = 0; row < rows; row++) {
    const top = oy + board + row * (rh + board)
    const shade = g.createLinearGradient(0, top, 0, top + rh)
    shade.addColorStop(0, '#0c0705')
    shade.addColorStop(0.4, '#1e140d')
    shade.addColorStop(1, '#24180f')
    g.fillStyle = shade
    g.fillRect(ox, top, w, rh)
    let x = ox + 6
    while (x < ox + w - 10) {
      const t = r()
      if (t < 0.12) {
        x += 8 + r() * 18
        continue
      }
      if (t < 0.32) {
        // 横着摞的一叠
        const bw = Math.min(70 + r() * 40, ox + w - 6 - x)
        let y = top + rh
        const n = 2 + Math.floor(r() * 4)
        for (let k = 0; k < n && y > top + 18; k++) {
          const bh = 11 + r() * 10
          y -= bh
          g.fillStyle = pal[Math.floor(r() * pal.length)]
          g.fillRect(x + r() * 4, y, bw - 6, bh - 1)
          g.fillStyle = 'rgba(255,240,210,.22)'
          g.fillRect(x + 6, y + bh * 0.35, bw * 0.4, 2)
        }
        x += bw + 2
        continue
      }
      // 立着的盒子
      const bw = Math.min(18 + r() * 22, ox + w - 6 - x),
        bh = rh * (0.62 + r() * 0.34)
      const col = pal[Math.floor(r() * pal.length)]
      g.fillStyle = col
      g.fillRect(x, top + rh - bh, bw, bh)
      g.fillStyle = 'rgba(255,245,225,.18)'
      g.fillRect(x, top + rh - bh, 2, bh)
      g.fillStyle = 'rgba(0,0,0,.25)'
      g.fillRect(x + bw - 2, top + rh - bh, 2, bh)
      g.fillStyle = col === '#d9cfb8' ? '#7d2a20' : '#e6dcc4'
      g.fillRect(x + 3, top + rh - bh * 0.78, bw - 6, Math.max(6, bh * 0.1))
      g.fillStyle = 'rgba(210,170,90,.8)'
      g.fillRect(x + 3, top + rh - bh * 0.2, bw - 6, 2)
      x += bw + 1
    }
    g.fillStyle = '#3a2416'
    g.fillRect(ox, top + rh, w, board)
    g.fillStyle = 'rgba(255,220,160,.12)'
    g.fillRect(ox, top + rh, w, 2)
  }
  g.fillStyle = '#3a2416'
  g.fillRect(ox, oy, w, board)
  g.restore()
}

/** 中间那块地毯：朱红底、金回纹边 */
function paintRug(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect): void {
  g.save()
  g.fillStyle = '#5c160f'
  g.fillRect(ox, oy, w, h)
  g.strokeStyle = 'rgba(150,50,30,.25)'
  g.lineWidth = 1
  for (let i = -h; i < w; i += 24) {
    g.beginPath()
    g.moveTo(ox + i, oy)
    g.lineTo(ox + i + h, oy + h)
    g.moveTo(ox + i + h, oy)
    g.lineTo(ox + i, oy + h)
    g.stroke()
  }
  const band = 34
  g.fillStyle = '#b48a46'
  g.fillRect(ox, oy, w, band)
  g.fillRect(ox, oy + h - band, w, band)
  g.fillRect(ox, oy, band, h)
  g.fillRect(ox + w - band, oy, band, h)
  // 回纹
  g.strokeStyle = '#5c160f'
  g.lineWidth = 3
  const step = 22
  const meander = (x: number, y: number) => {
    g.beginPath()
    g.moveTo(x, y + 16)
    g.lineTo(x, y)
    g.lineTo(x + 16, y)
    g.lineTo(x + 16, y + 12)
    g.lineTo(x + 6, y + 12)
    g.lineTo(x + 6, y + 6)
    g.stroke()
  }
  for (let x = ox + 6; x < ox + w - 20; x += step) {
    meander(x, oy + 9)
    meander(x, oy + h - band + 9)
  }
  for (let y = oy + band + 6; y < oy + h - band - 20; y += step) {
    meander(ox + 9, y)
    meander(ox + w - band + 9, y)
  }
  g.strokeStyle = '#c9a05a'
  g.lineWidth = 4
  g.strokeRect(ox + band + 12, oy + band + 12, w - band * 2 - 24, h - band * 2 - 24)
  g.restore()
}

/** 南墙门洞里：暖光走廊、靛蓝门帘 */
function paintDoor(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect): void {
  g.save()
  const bg = g.createLinearGradient(0, oy, 0, oy + h)
  bg.addColorStop(0, '#caa274')
  bg.addColorStop(0.7, '#a77b4c')
  bg.addColorStop(1, '#5e3f27')
  g.fillStyle = bg
  g.fillRect(ox, oy, w, h)
  const far = g.createRadialGradient(ox + w / 2, oy + h * 0.6, 4, ox + w / 2, oy + h * 0.6, w * 0.5)
  far.addColorStop(0, 'rgba(255,232,190,.95)')
  far.addColorStop(1, 'rgba(255,232,190,0)')
  g.fillStyle = far
  g.fillRect(ox, oy, w, h)
  g.fillStyle = '#4a3020'
  g.fillRect(ox, oy + h * 0.84, w, h * 0.16)
  g.fillStyle = '#141c2c'
  g.fillRect(ox, oy, w, h * 0.05)
  for (const s of [0, 1]) {
    const x = ox + s * (w / 2 + 3)
    g.fillStyle = '#23324d'
    g.fillRect(x, oy + h * 0.05, w / 2 - 3, h * 0.42)
    g.strokeStyle = '#d8cdb4'
    g.lineWidth = 3
    g.beginPath()
    g.arc(x + w / 4 - 1, oy + h * 0.3, 16, 0, Math.PI * 2)
    g.stroke()
    g.beginPath()
    g.arc(x + w / 4 - 1, oy + h * 0.3, 6, 0, Math.PI * 2)
    g.stroke()
  }
  g.restore()
}

function paintLantern(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect): void {
  g.save()
  const across = g.createLinearGradient(ox, 0, ox + w, 0)
  across.addColorStop(0, '#7a1c10')
  across.addColorStop(0.5, '#e4582e')
  across.addColorStop(1, '#7a1c10')
  g.fillStyle = across
  g.fillRect(ox, oy, w, h)
  const down = g.createLinearGradient(0, oy, 0, oy + h)
  down.addColorStop(0, 'rgba(40,6,2,.55)')
  down.addColorStop(0.25, 'rgba(40,6,2,0)')
  down.addColorStop(0.75, 'rgba(40,6,2,0)')
  down.addColorStop(1, 'rgba(40,6,2,.55)')
  g.fillStyle = down
  g.fillRect(ox, oy, w, h)
  g.strokeStyle = 'rgba(60,10,4,.35)'
  g.lineWidth = 2
  for (let i = 1; i < 8; i++) {
    g.beginPath()
    g.moveTo(ox, oy + (h * i) / 8)
    g.lineTo(ox + w, oy + (h * i) / 8)
    g.stroke()
  }
  g.restore()
}

/** 吊灯灯罩：暖纸、木格 */
function paintLamp(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect): void {
  g.save()
  const paper = g.createRadialGradient(ox + w / 2, oy + h / 2, 4, ox + w / 2, oy + h / 2, w * 0.6)
  paper.addColorStop(0, '#fbe6b8')
  paper.addColorStop(1, '#d9a35c')
  g.fillStyle = paper
  g.fillRect(ox, oy, w, h)
  g.strokeStyle = '#3a2416'
  g.lineWidth = 6
  g.strokeRect(ox + 3, oy + 3, w - 6, h - 6)
  g.lineWidth = 2.5
  for (let i = 1; i < 4; i++) {
    g.beginPath()
    g.moveTo(ox + (w * i) / 4, oy)
    g.lineTo(ox + (w * i) / 4, oy + h)
    g.stroke()
  }
  for (let i = 0; i < 4; i++) {
    const cx = ox + (w * (i + 0.5)) / 4,
      cy = oy + h / 2
    g.strokeRect(cx - 14, cy - 14, 28, 28)
    g.strokeRect(cx - 7, cy - 7, 14, 14)
  }
  g.restore()
}

/** 小桌上的围棋盘 */
function paintMini(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect): void {
  const r = rng(17)
  g.save()
  g.fillStyle = '#d6ae72'
  g.fillRect(ox, oy, w, h)
  g.strokeStyle = '#5a3d22'
  g.lineWidth = 1
  const n = 9,
    m = 12,
    s = (w - m * 2) / (n - 1)
  for (let i = 0; i < n; i++) {
    g.beginPath()
    g.moveTo(ox + m + i * s, oy + m)
    g.lineTo(ox + m + i * s, oy + h - m)
    g.moveTo(ox + m, oy + m + i * s)
    g.lineTo(ox + w - m, oy + m + i * s)
    g.stroke()
  }
  for (let k = 0; k < 16; k++) {
    g.fillStyle = k % 2 ? '#f3efe6' : '#16120f'
    g.beginPath()
    g.arc(ox + m + Math.floor(r() * n) * s, oy + m + Math.floor(r() * n) * s, s * 0.44, 0, Math.PI * 2)
    g.fill()
  }
  g.restore()
}

/** 挂轴：上下锦裱、中间宣纸。kind 0 水墨峰林，1 一枝梅 */
function paintScroll(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect, kind: number): void {
  const r = rng(31 + kind)
  g.save()
  g.fillStyle = '#4f3c28'
  g.fillRect(ox, oy, w, h)
  const px = ox + 8,
    py = oy + h * 0.13,
    pw = w - 16,
    ph = h * 0.76
  g.fillStyle = '#e8ddc6'
  g.fillRect(px, py, pw, ph)
  g.beginPath()
  g.rect(px, py, pw, ph)
  g.clip()
  if (kind === 0) {
    for (let i = 0; i < 7; i++) {
      const tone = 60 + i * 18
      g.fillStyle = `rgba(${tone},${tone + 4},${tone},${0.55 - i * 0.05})`
      peak(
        g,
        px + pw * (0.15 + r() * 0.7),
        py + ph * (0.95 - i * 0.07),
        pw * (0.18 + r() * 0.12),
        ph * (0.25 + r() * 0.2),
      )
      g.fill()
    }
  } else {
    g.strokeStyle = '#2b2119'
    g.lineCap = 'round'
    const pts: [number, number][] = []
    let x = px + pw * 0.15,
      y = py + ph * 0.92
    for (let i = 0; i < 9; i++) {
      const nx = x + (r() - 0.35) * pw * 0.25,
        ny = y - ph * 0.09
      g.lineWidth = 5 - i * 0.45
      g.beginPath()
      g.moveTo(x, y)
      g.lineTo(nx, ny)
      g.stroke()
      x = nx
      y = ny
      pts.push([x, y])
    }
    g.fillStyle = '#b32a1f'
    for (const [bx, by] of pts)
      for (let k = 0; k < 2; k++) {
        g.beginPath()
        g.arc(bx + (r() - 0.5) * 20, by + (r() - 0.5) * 14, 3 + r() * 2, 0, Math.PI * 2)
        g.fill()
      }
  }
  g.fillStyle = '#a5281b'
  g.fillRect(px + pw - 20, py + ph - 34, 12, 12)
  g.restore()
}

/** 门楣匾额：黑底金字 */
function paintPlaque(g: CanvasRenderingContext2D, [ox, oy, w, h]: Rect): void {
  g.save()
  g.fillStyle = '#18100b'
  g.fillRect(ox, oy, w, h)
  g.strokeStyle = goldGrad(g, oy, oy + h)
  g.lineWidth = 4
  g.strokeRect(ox + 5, oy + 5, w - 10, h - 10)
  g.fillStyle = goldGrad(g, oy + 20, oy + h - 20)
  g.font = `700 ${Math.round(h * 0.56)}px "Songti SC","STSong","Noto Serif SC","Source Han Serif SC",serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const ls = g as CanvasRenderingContext2D & {letterSpacing?: string}
  ls.letterSpacing = `${Math.round(h * 0.18)}px`
  g.fillText('甲天下', ox + w / 2 + h * 0.09, oy + h / 2 + 2)
  g.restore()
}

function drawAtlas(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(CW, CH)
  if (g) {
    paintLandscape(g, LAND)
    paintMural(g, MURAL)
    paintShelf(g, SHELF)
    paintRug(g, RUG)
    paintDoor(g, DOOR)
    paintLantern(g, LANTERN)
    paintLamp(g, LAMP)
    paintMini(g, MINI)
    paintScroll(g, SCROLL_A, 0)
    paintScroll(g, SCROLL_B, 1)
    paintPlaque(g, PLAQUE)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** 木地板：两米一块的贴图，顺着南北铺 */
function drawFloor(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  if (g) {
    const r = rng(13)
    const n = 8,
      pw = 512 / n
    for (let i = 0; i < n; i++) {
      // 每条地板错开接缝，一条 1.2–2.6 m
      let y = -r() * 512
      while (y < 512) {
        const len = 300 + r() * 360
        g.fillStyle = `hsl(${25 + r() * 4},${42 + r() * 6}%,${31 + r() * 4}%)`
        for (const dy of [0, 512]) g.fillRect(i * pw, y - dy, pw, len)
        g.strokeStyle = 'rgba(40,22,12,.12)'
        g.lineWidth = 1
        for (let k = 0; k < 5; k++) {
          const gx = i * pw + 6 + r() * (pw - 12)
          for (const dy of [0, 512]) {
            g.beginPath()
            g.moveTo(gx, y - dy)
            for (let s = 0; s <= len; s += 32) g.lineTo(gx + Math.sin(s * 0.02 + k) * 2.5, y - dy + s)
            g.stroke()
          }
        }
        g.fillStyle = '#22150c'
        for (const dy of [0, 512]) g.fillRect(i * pw, y + len - 2 - dy, pw, 2)
        y += len
      }
      g.fillStyle = '#22150c'
      g.fillRect(i * pw, 0, 2, 512)
    }
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(HX, HZ)
  t.anisotropy = 8
  return t
}

function remap(geo: THREE.BufferGeometry, [x, y, w, h]: Rect, flipU = false): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) {
    const u = flipU ? 1 - uv.getX(i) : uv.getX(i)
    uv.setXY(i, (x + 1 + u * (w - 2)) / CW, 1 - (y + 1 + (1 - uv.getY(i)) * (h - 2)) / CH)
  }
  return geo
}

function tint(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo
  if (g !== geo) geo.dispose()
  g.deleteAttribute('uv')
  const c = new THREE.Color(hex)
  const n = g.getAttribute('position').count
  const colors = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3)
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return g
}

/** 米 → 场景单位；y 从地面量 */
const at = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x * K, FLOOR_Y + y * K, z * K)

class Parts {
  list: THREE.BufferGeometry[] = []
  /** 盒子：宽高深（米），中心 (x, y, z)，y 从地面量 */
  box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number): void {
    this.list.push(at(tint(new THREE.BoxGeometry(w * K, h * K, d * K), hex), x, y, z))
  }
  cyl(rt: number, rb: number, h: number, x: number, y: number, z: number, hex: number, seg = 16): void {
    this.list.push(at(tint(new THREE.CylinderGeometry(rt * K, rb * K, h * K, seg), hex), x, y, z))
  }
  merge(): THREE.BufferGeometry {
    const g = mergeGeometries(this.list)
    for (const p of this.list) p.dispose()
    this.list = []
    if (!g) throw new Error('[fujia] 大厅几何合并失败')
    return g
  }
}

class Faces {
  list: THREE.BufferGeometry[] = []
  /** 贴图平面：宽高（米），先绕 Y 转 yaw，再放到 (x, y, z) */
  plane(rect: Rect, w: number, h: number, x: number, y: number, z: number, yaw = 0, flipU = false): void {
    this.list.push(at(remap(new THREE.PlaneGeometry(w * K, h * K), rect, flipU).rotateY(yaw), x, y, z))
  }
  floor(rect: Rect, w: number, d: number, x: number, y: number, z: number): void {
    this.list.push(at(remap(new THREE.PlaneGeometry(w * K, d * K), rect).rotateX(-Math.PI / 2), x, y, z))
  }
  lantern(rect: Rect, r: number, h: number, x: number, y: number, z: number): void {
    this.list.push(at(remap(new THREE.CylinderGeometry(r * K, r * K, h * K, 14, 1, true), rect), x, y, z))
  }
  merge(): THREE.BufferGeometry {
    const g = mergeGeometries(this.list)
    for (const p of this.list) p.dispose()
    this.list = []
    if (!g) throw new Error('[fujia] 大厅贴图合并失败')
    return g
  }
}

const WIN_Z = [-7.38, -2.46, 2.46, 7.38]
const PILLARS: readonly (readonly [number, number])[] = [
  [-3.8, -4.8],
  [3.8, -4.8],
  [-3.8, 4.8],
  [3.8, 4.8],
]
const SIDE_TABLES: readonly (readonly [number, number])[] = [
  [-6, -7],
  [6, -7],
  [-6, 7],
  [6, 6.6],
]

export interface Hall {
  group: THREE.Group
  /** 大厅渐暗：0 正常，1 全黑（入盘时淡出） */
  dim(k: number): void
  /** 南门两扇：0 关着，1 推开 */
  doors(k: number): void
}

export function buildHall(bin: Bin): Hall {
  const group = new THREE.Group()
  group.name = 'hall'

  // ── 墙、顶、梁、窗框、屏风框、书架框、门套 ──
  const shell = new Parts()
  const T = 0.3
  shell.box(2 * HX + 2 * T, CEIL, T, 0, CEIL / 2, -HZ - T / 2, PLASTER)
  shell.box(T, CEIL, 2 * HZ, HX + T / 2, CEIL / 2, 0, PLASTER)
  // 南墙留门洞 2.6 × 3.4 m
  for (const s of [-1, 1])
    shell.box(HX + T - 1.3, CEIL, T, s * (1.3 + (HX + T - 1.3) / 2), CEIL / 2, HZ + T / 2, PLASTER)
  shell.box(2.6, CEIL - 3.4, T, 0, 3.4 + (CEIL - 3.4) / 2, HZ + T / 2, PLASTER)
  for (const s of [-1, 1]) shell.box(0.3, 3.4, 0.9, s * 1.45, 1.7, HZ + 0.75, WOOD)
  shell.box(2.6, 0.3, 0.9, 0, 3.55, HZ + 0.75, WOOD)
  shell.box(3.2, 0.1, 1.2, 0, -0.04, HZ + 0.75, DARK)
  // 门外一段廊：开场镜头站在这里看门推开。廊宽 3.2 m、深 6.4 m，尽头挂门帘通街
  const PZ0 = HZ + 1.2,
    PZ1 = HZ + 7.6,
    PC = (PZ0 + PZ1) / 2,
    PL = PZ1 - PZ0
  shell.box(3.2, 0.1, PL, 0, -0.05, PC, 0x2a1a10)
  // 廊墙和顶从南墙外皮接起，不在门套两侧漏缝
  const WL = PZ1 - HZ - T,
    WC = (PZ1 + HZ + T) / 2
  for (const s of [-1, 1]) {
    shell.box(T, 3.9, WL, s * (1.6 + T / 2), 1.95, WC, PLASTER)
    shell.box(0.05, 1.1, PL, s * 1.575, 0.55, PC, WOOD)
    shell.box(0.08, 0.05, PL, s * 1.56, 1.12, PC, GOLD)
  }
  shell.box(3.2 + 2 * T, 0.2, WL, 0, 4.0, WC, BEAM)
  for (const bz of [PZ0 + 1.6, PZ0 + 3.6, PZ0 + 5.6]) shell.box(3.2, 0.22, 0.24, 0, 3.79, bz, BEAM)
  shell.box(3.2 + 2 * T, 3.9, T, 0, 1.95, PZ1 + T / 2, PLASTER)
  for (const s of [-1, 1]) shell.box(0.3, 3.4, 0.2, s * 1.45, 1.7, PZ1 - 0.1, WOOD)
  shell.box(3.2, 0.5, 0.2, 0, 3.65, PZ1 - 0.1, WOOD)
  // 西墙：窗台下、窗顶上两道通长，窗间墙垛
  shell.box(T, 0.6, 2 * HZ, -HX - T / 2, 0.3, 0, WOOD)
  shell.box(T, CEIL - 5.4, 2 * HZ, -HX - T / 2, 5.4 + (CEIL - 5.4) / 2, 0, PLASTER)
  const piers = [-HZ, ...WIN_Z.flatMap(z => [z - 1.3, z + 1.3]), HZ]
  for (let i = 0; i < piers.length; i += 2) {
    const z0 = piers[i],
      z1 = piers[i + 1]
    shell.box(T, 4.8, z1 - z0, -HX - T / 2, 3, (z0 + z1) / 2, PLASTER)
  }
  // 护墙板和腰线
  shell.box(2 * HX, 1.1, 0.05, 0, 0.55, -HZ + 0.025, WOOD)
  shell.box(0.05, 1.1, 2 * HZ, HX - 0.025, 0.55, 0, WOOD)
  for (const s of [-1, 1]) shell.box(HX - 1.4, 1.1, 0.05, s * (1.4 + (HX - 1.4) / 2), 0.55, HZ - 0.025, WOOD)
  shell.box(2 * HX, 0.05, 0.08, 0, 1.12, -HZ + 0.04, GOLD)
  for (const s of [-1, 1]) shell.box(HX - 1.4, 0.05, 0.08, s * (1.4 + (HX - 1.4) / 2), 1.12, HZ - 0.04, GOLD)
  // 窗框：边框、中竖棂、横棂、亮子三根细棂、窗台板
  for (const z of WIN_Z) {
    for (const s of [-1, 1]) shell.box(0.36, 4.8, 0.12, -HX, 3, z + s * 1.24, DARK)
    shell.box(0.36, 0.12, 2.6, -HX, 5.34, z, DARK)
    shell.box(0.5, 0.08, 2.8, -HX + 0.06, 0.62, z, WOOD)
    shell.box(0.12, 4.8, 0.08, -HX, 3, z, DARK)
    shell.box(0.12, 0.08, 2.6, -HX, 4.2, z, DARK)
    for (const o of [-0.65, 0.65]) shell.box(0.08, 1.14, 0.05, -HX, 4.8, z + o, DARK)
  }
  // 顶、横梁、两道主梁
  shell.box(2 * HX, 0.3, 2 * HZ, 0, CEIL + 0.15, 0, 0x2a1b12)
  for (let i = 0; i < 8; i++) shell.box(2 * HX, 0.32, 0.26, 0, CEIL - 0.16, -9.625 + i * 2.75, BEAM)
  for (const s of [-1, 1]) shell.box(0.42, 0.5, 2 * HZ, s * 3.8, CEIL - 0.25, 0, BEAM)
  // 屏风框、底座；两侧挂轴的轴头和条案
  shell.box(7.84, 0.12, 0.14, 0, 4.22, -HZ + 0.3, DARK)
  shell.box(7.84, 0.16, 0.14, 0, 0.28, -HZ + 0.3, DARK)
  for (const x of [-3.92, -1.9, 0, 1.9, 3.92]) {
    shell.box(x === -3.92 || x === 3.92 ? 0.12 : 0.06, 3.94, 0.14, x, 2.25, -HZ + 0.3, DARK)
    shell.box(0.22, 0.22, 0.5, x, 0.11, -HZ + 0.32, WOOD)
  }
  for (const s of [-1, 1]) {
    shell.box(1.18, 0.07, 0.07, s * 6, 4.43, -HZ + 0.07, WOOD)
    shell.box(1.12, 0.09, 0.09, s * 6, 1.58, -HZ + 0.07, WOOD)
    shell.box(1.5, 0.08, 0.5, s * 6, 0.82, -HZ + 0.3, DARK)
    for (const o of [-0.65, 0.65]) shell.box(0.07, 0.78, 0.45, s * 6 + o, 0.39, -HZ + 0.3, DARK)
    shell.cyl(0.1, 0.14, 0.42, s * 6 - 0.3, 1.07, -HZ + 0.3, CELADON)
  }
  // 书架：立板、顶板、踢脚、各层隔板外沿
  const BAYS = [-6.5, -3.9, -1.3, 1.3, 3.9, 6.5]
  for (const z of [...BAYS.map(b => b - 1.3), BAYS[5] + 1.3]) shell.box(0.52, 3.72, 0.1, HX - 0.26, 1.86, z, WOOD)
  shell.box(0.56, 0.12, 15.8, HX - 0.28, 3.78, 0, WOOD)
  shell.box(0.56, 0.24, 15.8, HX - 0.28, 0.12, 0, DARK)
  for (let k = 0; k <= 5; k++) shell.box(0.06, 0.05, 15.6, HX - 0.5, 0.25 + (k * 3.4) / 5, 0, WOOD)
  // 南墙门套、门楣
  for (const s of [-1, 1]) shell.box(0.18, 3.6, 0.12, s * 1.39, 1.8, HZ - 0.06, RED)
  shell.box(3.1, 0.22, 0.14, 0, 3.52, HZ - 0.07, RED)
  shell.box(2.0, 0.7, 0.08, 0, 4.25, HZ - 0.05, DARK)
  // 两盏宫灯：木框、顶盖、吊杆
  const ly = LAMP_Y + 0.19
  for (const lx of [-LAMP_X, LAMP_X]) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) shell.box(0.05, 0.42, 0.05, lx + sx * 0.24, ly, sz * 0.74, DARK)
    for (const dy of [-0.2, 0.2]) {
      shell.box(0.54, 0.04, 0.04, lx, ly + dy, -0.76, DARK)
      shell.box(0.54, 0.04, 0.04, lx, ly + dy, 0.76, DARK)
      shell.box(0.04, 0.04, 1.56, lx - 0.26, ly + dy, 0, DARK)
      shell.box(0.04, 0.04, 1.56, lx + 0.26, ly + dy, 0, DARK)
    }
    shell.box(0.6, 0.06, 1.62, lx, ly + 0.24, 0, DARK)
    shell.box(0.08, 0.16, 0.08, lx, ly - 0.29, -0.76, 0x9c2216)
    shell.box(0.08, 0.16, 0.08, lx, ly - 0.29, 0.76, 0x9c2216)
    for (const sz of [-1, 1]) shell.box(0.03, CEIL - (ly + 0.27), 0.03, lx, (CEIL + ly + 0.27) / 2, sz * 0.55, 0x111111)
  }
  // 灯笼：铜帽、流苏、吊绳
  const LANTERNS: [number, number][] = []
  for (const x of [-6.3, 6.3]) for (let i = 0; i < 7; i++) LANTERNS.push([x, -8.25 + i * 2.75])
  for (const z of [-9.6, -6.9, 6.9, 9.6]) LANTERNS.push([0, z])
  // 廊下两盏，夹着门挂；开场第一眼门和两盏灯都在画里，镜头从中间穿过去
  const PORCH_LANTERNS: [number, number][] = [
    [-1.1, HZ + 1.5],
    [1.1, HZ + 1.5],
  ]
  // 比厅里的小一号（× 0.72）
  const PY = 2.8
  for (const [x, z] of PORCH_LANTERNS) {
    shell.cyl(0.13, 0.17, 0.05, x, PY + 0.22, z, GOLD, 12)
    shell.cyl(0.17, 0.13, 0.05, x, PY - 0.22, z, GOLD, 12)
    shell.box(0.045, 0.26, 0.045, x, PY - 0.38, z, 0x9c2216)
    shell.box(0.015, 3.9 - (PY + 0.25), 0.015, x, (3.9 + PY + 0.25) / 2, z, 0x1a120c)
  }
  const LY = 5.1
  for (const [x, z] of LANTERNS) {
    shell.cyl(0.18, 0.24, 0.07, x, LY + 0.31, z, GOLD, 12)
    shell.cyl(0.24, 0.18, 0.07, x, LY - 0.31, z, GOLD, 12)
    shell.box(0.06, 0.36, 0.06, x, LY - 0.53, z, 0x9c2216)
    shell.box(0.015, CEIL - 0.32 - (LY + 0.35), 0.015, x, (CEIL - 0.32 + LY + 0.35) / 2, z, 0x1a120c)
  }
  const shellGeo = bin.add(shell.merge())
  const shellMat = bin.add(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.62, metalness: 0.04}))
  const shellMesh = new THREE.Mesh(shellGeo, shellMat)
  shellMesh.castShadow = shellMesh.receiveShadow = true
  shellMesh.name = 'hall-shell'

  // ── 家具 ──
  const furn = new Parts()
  const tw = TABLE_W / K,
    td = TABLE_D / K
  furn.box(tw, 0.06, td, 0, TABLE_H - 0.036, 0, 0x3c0f0a)
  for (const s of [-1, 1]) {
    furn.box(tw + 0.02, 0.025, 0.02, 0, TABLE_H - 0.015, s * (td / 2 + 0.005), GOLD)
    furn.box(0.02, 0.025, td + 0.02, s * (tw / 2 + 0.005), TABLE_H - 0.015, 0, GOLD)
  }
  furn.box(tw - 0.12, 0.13, td - 0.12, 0, TABLE_H - 0.13, 0, DARK)
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      furn.box(0.11, TABLE_H - 0.1, 0.11, sx * (tw / 2 - 0.12), (TABLE_H - 0.1) / 2, sz * (td / 2 - 0.14), DARK)
      furn.box(0.15, 0.05, 0.15, sx * (tw / 2 - 0.12), 0.025, sz * (td / 2 - 0.14), DARK)
    }
  for (const s of [-1, 1]) furn.box(0.05, 0.05, td - 0.4, s * (tw / 2 - 0.12), 0.16, 0, DARK)
  // 桌上：四人的茶盏、一摞铜钱
  const CUPS: [number, number][] = [
    [-0.45, -1.27],
    [0.8, 0.75],
    [0.5, 1.28],
    [-0.8, -0.72],
  ]
  for (const [x, z] of CUPS) {
    furn.cyl(0.045, 0.032, 0.06, x, TABLE_H + 0.03, z, CELADON, 14)
    furn.cyl(0.07, 0.07, 0.008, x, TABLE_H + 0.004, z, 0x6e5432, 14)
    furn.cyl(0.022, 0.022, 0.05, x + 0.13, TABLE_H + 0.025, z * 0.98, GOLD, 10)
  }
  // 柱：朱漆、石础、金箍
  for (const [x, z] of PILLARS) {
    furn.cyl(0.22, 0.22, CEIL - 0.3, x, (CEIL - 0.3) / 2 + 0.15, z, RED, 20)
    furn.cyl(0.36, 0.4, 0.3, x, 0.15, z, STONE, 20)
    furn.cyl(0.235, 0.235, 0.06, x, 2.6, z, GOLD, 20)
    furn.cyl(0.235, 0.235, 0.06, x, CEIL - 0.6, z, GOLD, 20)
  }
  // 四角小桌：方桌、四只鼓凳、茶壶茶盏
  SIDE_TABLES.forEach(([x, z], i) => {
    furn.box(1.1, 0.05, 1.1, x, 0.74, z, 0x4a2a18)
    furn.box(0.95, 0.1, 0.95, x, 0.66, z, DARK)
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) furn.box(0.07, 0.62, 0.07, x + sx * 0.46, 0.31, z + sz * 0.46, DARK)
    for (const [dx, dz] of [
      [0, -0.85],
      [0.85, 0],
      [0, 0.85],
      [-0.85, 0],
    ]) {
      furn.cyl(0.19, 0.19, 0.42, x + dx, 0.21, z + dz, i % 2 ? 0x5e1a12 : 0x3b2517, 14)
      furn.cyl(0.2, 0.2, 0.03, x + dx, 0.43, z + dz, GOLD, 14)
    }
    furn.cyl(0.07, 0.09, 0.12, x + 0.3, 0.82, z - 0.28, i % 2 ? CELADON : 0x6b3a22, 12)
    furn.cyl(0.035, 0.03, 0.05, x - 0.3, 0.79, z + 0.3, CELADON, 10)
    furn.cyl(0.035, 0.03, 0.05, x + 0.32, 0.79, z + 0.3, CELADON, 10)
  })
  // 门边柜台、台上茶罐
  furn.box(3.6, 0.98, 0.7, 5.6, 0.49, HZ - 1.5, WOOD)
  furn.box(3.8, 0.06, 0.82, 5.6, 1.01, HZ - 1.5, DARK)
  furn.box(3.6, 0.04, 0.02, 5.6, 0.8, HZ - 1.86, GOLD)
  for (const [i, c] of [0x9db9a6, 0x6b3a22, 0xd9cfb8, 0x2f4a5e].entries())
    furn.cyl(0.12, 0.12, 0.3, 4.2 + i * 0.5, 1.19, HZ - 1.45, c, 14)
  const furnGeo = bin.add(furn.merge())
  const furnMesh = new THREE.Mesh(furnGeo, shellMat)
  furnMesh.castShadow = furnMesh.receiveShadow = true
  furnMesh.name = 'hall-furniture'

  // ── 画面（受光）：地毯、屏风、书架、挂轴、匾、小桌棋盘 ──
  const map = bin.add(drawAtlas())
  const lit = new Faces()
  lit.floor(RUG, 4.2, 5.4, 0, 0.006, 0)
  lit.plane(MURAL, 7.6, 3.8, 0, 2.25, -HZ + 0.36)
  for (const [i, z] of BAYS.entries()) lit.plane(SHELF, 2.6, 3.4, HX - 0.46, 0.25 + 1.7, z, -Math.PI / 2, i % 2 === 1)
  lit.plane(SCROLL_A, 1.0, 2.8, -6, 3.0, -HZ + 0.03)
  lit.plane(SCROLL_B, 1.0, 2.8, 6, 3.0, -HZ + 0.03)
  lit.plane(PLAQUE, 1.92, 0.62, 0, 4.25, HZ - 0.1, Math.PI)
  for (const [x, z] of SIDE_TABLES) lit.floor(MINI, 0.46, 0.46, x - 0.08, 0.768, z + 0.04)
  const litGeo = bin.add(lit.merge())
  const litMat = bin.add(new THREE.MeshStandardMaterial({map, roughness: 0.7, metalness: 0.02}))
  const litMesh = new THREE.Mesh(litGeo, litMat)
  litMesh.receiveShadow = true
  litMesh.name = 'hall-pictures'

  // ── 不受光：窗外山水、门洞走廊、灯笼、吊灯纸罩 ──
  const glow = new Faces()
  glow.plane(LAND, 56, 28, -HX - 8, 12, 0, Math.PI / 2)
  glow.plane(DOOR, 2.6, 3.4, 0, 1.7, HZ + 7.38, Math.PI)
  for (const [x, z] of LANTERNS) glow.lantern(LANTERN, 0.3, 0.55, x, LY, z)
  for (const [x, z] of PORCH_LANTERNS) glow.lantern(LANTERN, 0.22, 0.4, x, PY, z)
  for (const lx of [-LAMP_X, LAMP_X]) {
    for (const s of [-1, 1]) {
      glow.plane(LAMP, 1.5, 0.38, lx + 0.25 * s, ly, 0, s * (Math.PI / 2))
      glow.plane(LAMP, 0.5, 0.38, lx, ly, 0.75 * s, s > 0 ? 0 : Math.PI)
    }
    glow.list.push(at(remap(new THREE.PlaneGeometry(0.5 * K, 1.5 * K), LAMP).rotateX(Math.PI / 2), lx, ly - 0.19, 0))
  }
  const glowGeo = bin.add(glow.merge())
  const glowMat = bin.add(new THREE.MeshBasicMaterial({map, fog: false}))
  const glowMesh = new THREE.Mesh(glowGeo, glowMat)
  glowMesh.name = 'hall-glow'

  // ── 地板 ──
  const floorMap = bin.add(drawFloor())
  const floorGeo = bin.add(
    new THREE.PlaneGeometry(2 * HX * K, 2 * HZ * K).rotateX(-Math.PI / 2).translate(0, FLOOR_Y, 0),
  )
  const floorMat = bin.add(new THREE.MeshStandardMaterial({map: floorMap, roughness: 0.48, metalness: 0}))
  const floorMesh = new THREE.Mesh(floorGeo, floorMat)
  floorMesh.receiveShadow = true
  floorMesh.name = 'hall-floor'

  const doors = buildHallDoors(bin, FLOOR_Y, HZ + 0.15)
  group.add(floorMesh, shellMesh, furnMesh, litMesh, glowMesh, doors.group)

  // 文字图集等字体就绪再画一遍（匾额）
  void document.fonts?.ready.then(() => {
    const fresh = drawAtlas()
    const img = fresh.image as HTMLCanvasElement
    const old = map.image as HTMLCanvasElement
    old.getContext('2d')?.drawImage(img, 0, 0)
    map.needsUpdate = true
    fresh.dispose()
  })

  const white = new THREE.Color(1, 1, 1)
  const glowBase = new THREE.Color(1, 1, 1)
  return {
    group,
    dim(k) {
      const v = 1 - k
      shellMat.color.copy(white).multiplyScalar(v)
      litMat.color.copy(white).multiplyScalar(v)
      floorMat.color.copy(white).multiplyScalar(v)
      glowMat.color.copy(glowBase).multiplyScalar(v)
      doors.dim(k)
    },
    doors: k => doors.open(k),
  }
}
