/**
 * 金龍寨室内的画布贴图：地砖、石灰墙、木板、一张装饰图集（瑶绣、价目牌、门帘、木格窗、夜街）。
 * 全部现画，不读外部图片；种子固定，每次进店长一样。
 */
import * as THREE from 'three'
import {SERIF, canvas, hashRng, texture, type Rect} from './kit'

/** 青灰石板地砖，60 cm 一块，一张贴图 2×2 块 */
export function floorTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512)
  const rng = hashRng(11)
  g.fillStyle = '#2a2b27'
  g.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      const x = i * 256,
        y = j * 256
      const tone = 46 + rng() * 14
      g.fillStyle = `rgb(${tone + 4},${tone + 6},${tone})`
      g.fillRect(x + 3, y + 3, 250, 250)
      // 石面斑驳
      for (let k = 0; k < 260; k++) {
        const a = 0.03 + rng() * 0.06
        g.fillStyle = rng() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,240,210,${a * 0.6})`
        const r = 2 + rng() * 14
        g.beginPath()
        g.arc(x + 3 + rng() * 250, y + 3 + rng() * 250, r, 0, Math.PI * 2)
        g.fill()
      }
      // 常走的地方磨亮一点
      g.fillStyle = 'rgba(255,230,190,0.035)'
      g.fillRect(x + 40, y + 40, 176, 176)
    }
  const t = texture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

/** 石灰墙：米白带黄，掉灰、水渍、烟熏 */
export function plasterTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512)
  const rng = hashRng(23)
  g.fillStyle = '#d6c8ad'
  g.fillRect(0, 0, 512, 512)
  for (let k = 0; k < 900; k++) {
    const a = 0.02 + rng() * 0.05
    g.fillStyle = rng() < 0.6 ? `rgba(90,70,40,${a})` : `rgba(255,250,235,${a})`
    const r = 3 + rng() * 26
    g.beginPath()
    g.ellipse(rng() * 512, rng() * 512, r, r * (0.5 + rng()), rng() * 3, 0, Math.PI * 2)
    g.fill()
  }
  // 竖向水渍
  for (let k = 0; k < 14; k++) {
    const x = rng() * 512
    g.fillStyle = `rgba(110,90,60,${0.03 + rng() * 0.04})`
    g.fillRect(x, 0, 3 + rng() * 10, 80 + rng() * 300)
  }
  const t = texture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

/** 竖向深色木板（护墙板、门） */
export function plankTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512)
  const rng = hashRng(37)
  const w = 64
  for (let i = 0; i < 8; i++) {
    const tone = 70 + rng() * 22
    g.fillStyle = `rgb(${tone},${tone * 0.66},${tone * 0.42})`
    g.fillRect(i * w, 0, w, 512)
    for (let k = 0; k < 40; k++) {
      g.strokeStyle = `rgba(30,16,8,${0.08 + rng() * 0.12})`
      g.lineWidth = 0.6 + rng() * 1.4
      const x = i * w + rng() * w
      g.beginPath()
      g.moveTo(x, 0)
      g.bezierCurveTo(x + rng() * 6 - 3, 170, x + rng() * 6 - 3, 340, x + rng() * 4 - 2, 512)
      g.stroke()
    }
    g.fillStyle = 'rgba(15,8,4,0.7)'
    g.fillRect(i * w, 0, 2, 512)
  }
  const t = texture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

export const ATLAS = 2048
export const REGION = {
  yao: {x: 0, y: 0, w: 768, h: 512},
  menu: {x: 768, y: 0, w: 512, h: 768},
  curtain: {x: 1280, y: 0, w: 768, h: 768},
  lattice: {x: 0, y: 512, w: 512, h: 512},
  street: {x: 0, y: 1280, w: 2048, h: 768},
  chili: {x: 512, y: 768, w: 256, h: 512},
} satisfies Record<string, Rect>

/** 瑶绣：黑底，八角花、菱格、锯齿边，红黄白绿 */
function drawYao(g: CanvasRenderingContext2D, r: Rect) {
  const {x, y, w, h} = r
  g.save()
  g.translate(x, y)
  g.fillStyle = '#121014'
  g.fillRect(0, 0, w, h)
  const red = '#c22d2a',
    yellow = '#e2b13c',
    white = '#efe6d2',
    green = '#2f7a55',
    pink = '#d85a7a'
  // 上下锯齿边
  const band = (yy: number, col: string, flip: boolean) => {
    g.fillStyle = col
    const s = 24
    for (let i = 0; i < w / s; i++) {
      g.beginPath()
      g.moveTo(i * s, yy)
      g.lineTo(i * s + s / 2, yy + (flip ? -s / 2 : s / 2))
      g.lineTo(i * s + s, yy)
      g.fill()
    }
  }
  g.fillStyle = red
  g.fillRect(0, 0, w, 30)
  g.fillRect(0, h - 30, w, 30)
  band(30, yellow, false)
  band(h - 30, yellow, true)
  // 八角花
  const star = (cx: number, cy: number, R: number, col: string, inner: string) => {
    g.fillStyle = col
    g.beginPath()
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      const rr = i % 2 ? R * 0.55 : R
      g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr)
    }
    g.fill()
    g.fillStyle = inner
    g.beginPath()
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4
      g.lineTo(cx + Math.cos(a) * R * 0.38, cy + Math.sin(a) * R * 0.38)
    }
    g.fill()
  }
  const cols = 5,
    rows = 3
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const cx = ((i + 0.5) / cols) * w,
        cy = 70 + ((j + 0.5) / rows) * (h - 140)
      // 菱格底
      g.strokeStyle = (i + j) % 2 ? green : pink
      g.lineWidth = 5
      g.beginPath()
      g.moveTo(cx, cy - 62)
      g.lineTo(cx + 62, cy)
      g.lineTo(cx, cy + 62)
      g.lineTo(cx - 62, cy)
      g.closePath()
      g.stroke()
      star(cx, cy, 40, (i + j) % 2 ? red : yellow, white)
    }
  // 十字绣的针脚颗粒
  const rng = hashRng(5)
  for (let k = 0; k < 4000; k++) {
    g.fillStyle = `rgba(0,0,0,${0.12 + rng() * 0.2})`
    g.fillRect(Math.floor((rng() * w) / 4) * 4, Math.floor((rng() * h) / 4) * 4, 2, 2)
  }
  g.restore()
}

/** 价目牌：旧木板，竖写三行，墨字 */
function drawMenu(g: CanvasRenderingContext2D, r: Rect) {
  const {x, y, w, h} = r
  g.save()
  g.translate(x, y)
  const rng = hashRng(9)
  g.fillStyle = '#6c4a2c'
  g.fillRect(0, 0, w, h)
  for (let k = 0; k < 160; k++) {
    g.strokeStyle = `rgba(30,15,6,${0.08 + rng() * 0.14})`
    g.lineWidth = 0.8 + rng() * 1.6
    const yy = rng() * h
    g.beginPath()
    g.moveTo(0, yy)
    g.bezierCurveTo(w * 0.3, yy + rng() * 8 - 4, w * 0.6, yy + rng() * 8 - 4, w, yy + rng() * 6 - 3)
    g.stroke()
  }
  g.strokeStyle = '#2a170b'
  g.lineWidth = 14
  g.strokeRect(7, 7, w - 14, h - 14)
  g.fillStyle = '#f1e6cc'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const lines = ['油茶 捌元', '续碗 肆元', '粑粑 伍元']
  lines.forEach((line, i) => {
    const cx = w - 100 - i * 150
    const chars = [...line.replace(' ', '')]
    chars.forEach((ch, k) => {
      g.font = `${k < 2 ? 92 : 70}px ${SERIF}`
      g.fillText(ch, cx, 110 + k * (k < 2 ? 112 : 96) + (k >= 2 ? 40 : 0))
    })
  })
  g.restore()
}

/** 门帘：靛蓝扎染，白色回纹和小花 */
function drawCurtain(g: CanvasRenderingContext2D, r: Rect) {
  const {x, y, w, h} = r
  g.save()
  g.translate(x, y)
  g.fillStyle = '#1f2f52'
  g.fillRect(0, 0, w, h)
  const rng = hashRng(17)
  // 晕染
  for (let k = 0; k < 120; k++) {
    g.fillStyle = `rgba(${rng() < 0.5 ? '10,18,40' : '60,80,130'},${0.05 + rng() * 0.08})`
    g.beginPath()
    g.arc(rng() * w, rng() * h, 20 + rng() * 80, 0, Math.PI * 2)
    g.fill()
  }
  g.strokeStyle = 'rgba(232,236,240,0.88)'
  g.lineWidth = 7
  // 下摆回纹
  const s = 48
  for (let i = 0; i < w / s; i++) {
    const bx = i * s,
      by = h - 110
    g.beginPath()
    g.moveTo(bx + 4, by + 40)
    g.lineTo(bx + 4, by + 4)
    g.lineTo(bx + 40, by + 4)
    g.lineTo(bx + 40, by + 30)
    g.lineTo(bx + 16, by + 30)
    g.lineTo(bx + 16, by + 18)
    g.stroke()
  }
  // 小白花点
  g.fillStyle = 'rgba(232,236,240,0.85)'
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 5; j++) {
      const cx = 64 + i * 128 + (j % 2) * 64,
        cy = 70 + j * 110
      if (cy > h - 150) continue
      for (let p = 0; p < 4; p++) {
        const a = (p / 4) * Math.PI * 2
        g.beginPath()
        g.ellipse(cx + Math.cos(a) * 12, cy + Math.sin(a) * 12, 9, 5, a, 0, Math.PI * 2)
        g.fill()
      }
    }
  // 中缝
  g.fillStyle = 'rgba(0,0,0,0.5)'
  g.fillRect(w / 2 - 3, 0, 6, h)
  g.restore()
}

/** 木格窗：步步锦格子，空格透明 */
function drawLattice(g: CanvasRenderingContext2D, r: Rect) {
  const {x, y, w, h} = r
  g.save()
  g.translate(x, y)
  g.clearRect(0, 0, w, h)
  g.fillStyle = '#5a2418'
  const bar = 16
  g.fillRect(0, 0, w, 34)
  g.fillRect(0, h - 34, w, 34)
  g.fillRect(0, 0, 34, h)
  g.fillRect(w - 34, 0, 34, h)
  const cells = 6
  const cw = (w - 68) / cells
  for (let i = 1; i < cells; i++) {
    g.fillRect(34 + i * cw - bar / 2, 34, bar, h - 68)
    g.fillRect(34, 34 + i * cw - bar / 2, w - 68, bar)
  }
  // 每格里一个小回字
  for (let i = 0; i < cells; i++)
    for (let j = 0; j < cells; j++) {
      if ((i + j) % 2) continue
      const cx = 34 + (i + 0.5) * cw,
        cy = 34 + (j + 0.5) * cw
      g.fillRect(cx - cw * 0.2, cy - bar / 3, cw * 0.4, (bar * 2) / 3)
    }
  g.restore()
}

/** 门外夜街：远处店灯、路灯、车灯的光斑 */
function drawStreet(g: CanvasRenderingContext2D, r: Rect) {
  const {x, y, w, h} = r
  g.save()
  g.translate(x, y)
  g.fillStyle = '#0c1220'
  g.fillRect(0, 0, w, h)
  // 对街楼面
  g.fillStyle = '#141b2a'
  g.fillRect(0, h * 0.08, w, h * 0.58)
  const rng = hashRng(29)
  // 对街窗户
  for (let k = 0; k < 90; k++) {
    const wx = rng() * w,
      wy = h * 0.12 + rng() * h * 0.4
    g.fillStyle = rng() < 0.5 ? `rgba(255,200,130,${0.25 + rng() * 0.4})` : `rgba(160,200,255,${0.12 + rng() * 0.2})`
    g.fillRect(wx, wy, 18 + rng() * 26, 12 + rng() * 14)
  }
  // 店招灯箱
  const signs = ['#e04a32', '#f2c45a', '#f6f0e0', '#3aa37a', '#e86a3a']
  for (let k = 0; k < 9; k++) {
    g.fillStyle = signs[k % signs.length]
    g.globalAlpha = 0.65
    g.fillRect(k * (w / 9) + rng() * 40, h * 0.5 + rng() * 20, 120 + rng() * 90, 34)
  }
  g.globalAlpha = 1
  // 人行道与路面
  g.fillStyle = '#1d222b'
  g.fillRect(0, h * 0.66, w, h * 0.34)
  g.fillStyle = 'rgba(255,190,120,0.12)'
  g.fillRect(0, h * 0.66, w, 8)
  // 光斑
  for (let k = 0; k < 70; k++) {
    const bx = rng() * w,
      by = h * 0.2 + rng() * h * 0.6
    const rr = 10 + rng() * 40
    const warm = rng() < 0.75
    const grad = g.createRadialGradient(bx, by, 0, bx, by, rr)
    grad.addColorStop(0, warm ? 'rgba(255,190,110,0.5)' : 'rgba(170,210,255,0.4)')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad
    g.fillRect(bx - rr, by - rr, rr * 2, rr * 2)
  }
  g.restore()
}

/** 一串干辣椒（透明底） */
function drawChili(g: CanvasRenderingContext2D, r: Rect) {
  const {x, y, w, h} = r
  g.save()
  g.translate(x, y)
  g.clearRect(0, 0, w, h)
  const rng = hashRng(41)
  g.strokeStyle = '#6b5a3a'
  g.lineWidth = 4
  g.beginPath()
  g.moveTo(w / 2, 0)
  g.lineTo(w / 2, h)
  g.stroke()
  for (let k = 0; k < 46; k++) {
    const yy = 20 + (k / 46) * (h - 40)
    const side = k % 2 ? 1 : -1
    const len = 44 + rng() * 26
    const ang = side * (0.5 + rng() * 0.6)
    g.save()
    g.translate(w / 2, yy)
    g.rotate(ang)
    g.fillStyle = `rgb(${150 + rng() * 60},${20 + rng() * 25},${18 + rng() * 10})`
    g.beginPath()
    g.ellipse(0, len / 2, 9, len / 2, 0, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = 'rgba(255,200,180,0.25)'
    g.beginPath()
    g.ellipse(-3, len / 2 - 4, 2.5, len / 2.6, 0, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = '#3d5a2a'
    g.fillRect(-4, -4, 8, 8)
    g.restore()
  }
  g.restore()
}

export function decorAtlas(): THREE.CanvasTexture {
  const [c, g] = canvas(ATLAS, ATLAS)
  g.clearRect(0, 0, ATLAS, ATLAS)
  drawYao(g, REGION.yao)
  drawMenu(g, REGION.menu)
  drawCurtain(g, REGION.curtain)
  drawLattice(g, REGION.lattice)
  drawStreet(g, REGION.street)
  drawChili(g, REGION.chili)
  const t = texture(c)
  t.generateMipmaps = true
  return t
}

/** 柔光斑（灯笼、灯泡、火光外晕用），白色径向衰减 */
export function glowTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128)
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.18, 'rgba(255,255,255,0.55)')
  grad.addColorStop(0.5, 'rgba(255,255,255,0.12)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  return texture(c, false)
}
