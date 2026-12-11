/**
 * 解放西路金龍寨的门面：整栋北立面一楼改成一家油茶店的样子。
 * 正中一跨是门：红柱瓦檐门亭、一对红灯笼、靛蓝门帘、门里透暖光、门口冒热气；两边四跨换成红漆木格窗，窗纸透火光；
 * 头顶一块「金龍寨」大匾，左右两条长匾盖住原来的五块假店招。字是画布自画的衬线字，不搬真实商标。
 *
 * 局部坐标：原点在正中一跨墙面、人行道高（site.ts 的 YOUCHA_FRONT），+Z 朝街，+X 沿墙朝湖光路。
 * 地面实测（局部 y）：门口是个往外放坡的小坡，墙根 0.81、2 m 外 0.29、3 m 外 0；东头低到 −0.5，西头 0。
 * 四个 draw call：画布图集面（不受光）、木作漆作（受光）、地面和灯笼外晕（加色）、热气（半透明）。150 m 外整个不画。
 */
import * as THREE from 'three'
import {env} from '../look/time'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'
import {atlasPlane, box, canvas, cyl, merge, SERIF, texture, white, type Rect} from './scene/kit'
import {YOUCHA_FRONT} from './site'

const ATLAS = 1024
const PLAQUE: Rect = {x: 0, y: 0, w: 1024, h: 256}
const SIDE_A: Rect = {x: 0, y: 256, w: 1024, h: 128}
const SIDE_B: Rect = {x: 0, y: 384, w: 1024, h: 128}
const LAT_A: Rect = {x: 0, y: 512, w: 512, h: 256}
const LAT_B: Rect = {x: 512, y: 512, w: 512, h: 256}
const DOOR_GLOW: Rect = {x: 0, y: 768, w: 256, h: 256}
const LANTERN: Rect = {x: 256, y: 768, w: 256, h: 256}
const CURTAIN: Rect = {x: 512, y: 768, w: 192, h: 256}
const BANNER: Rect = {x: 704, y: 768, w: 80, h: 256}

/** 加色层画布：上半是贴地的暖光（沿墙 24 m × 往外 4.5 m），左下一块白色柔光斑给灯笼外晕和热气用 */
const SPILL_W = 512
const SPILL_H = 256
const BLOB: Rect = {x: 0, y: 128, w: 128, h: 128}
const GROUND = {x0: -12, x1: 12, z0: 0.1, z1: 4.6, nx: 24, nz: 6}

const SHOW = 150
const LACQUER = 0x6a140f
const LACQUER_DARK = 0x3d0b08
const GOLD = 0xc8993f
const TILE = 0x33362f
const STONE = 0x6d6a62
const INK = 0x1f1410

/** 门亭两根柱子：局部 x、z */
const PILLAR_X = 1.65
const PILLAR_Z = 1.45
/** 四跨木格窗的中心（和原来四块假店招对齐） */
const BAYS = [-9.6, -4.8, 4.8, 9.6]
/** 四跨墙根地面高（局部 y），护墙板往下多埋 0.5 m */
const BAY_GROUND = [-0.25, -0.17, 0.02, -0.03]
const LANTERNS = [-PILLAR_X, PILLAR_X]
const STEAM = 4

// ── 画布 ──

function lacquerBoard(g: CanvasRenderingContext2D, r: Rect, inset: number) {
  const grad = g.createLinearGradient(0, r.y, 0, r.y + r.h)
  grad.addColorStop(0, '#4e0d09')
  grad.addColorStop(0.5, '#741811')
  grad.addColorStop(1, '#4a0c08')
  g.fillStyle = grad
  g.fillRect(r.x, r.y, r.w, r.h)
  // 漆面顺着木纹的细暗纹
  g.globalAlpha = 0.08
  g.strokeStyle = '#1a0302'
  g.lineWidth = 1
  for (let i = 0; i < r.h; i += 5) {
    g.beginPath()
    g.moveTo(r.x, r.y + i)
    for (let x = 0; x <= r.w; x += 64) g.lineTo(r.x + x, r.y + i + Math.sin(x * 0.013 + i * 0.7) * 1.6)
    g.stroke()
  }
  g.globalAlpha = 1
  // 金线双框
  g.strokeStyle = '#c99a44'
  g.lineWidth = Math.max(3, inset * 0.32)
  g.strokeRect(r.x + inset, r.y + inset, r.w - inset * 2, r.h - inset * 2)
  g.lineWidth = 1.5
  const i2 = inset * 1.9
  g.strokeRect(r.x + i2, r.y + i2, r.w - i2 * 2, r.h - i2 * 2)
}

/** 匾角的回纹：一个方折的小回旋 */
function fret(g: CanvasRenderingContext2D, x: number, y: number, s: number, flipX: number, flipY: number) {
  g.save()
  g.translate(x, y)
  g.scale(flipX, flipY)
  g.strokeStyle = '#c99a44'
  g.lineWidth = Math.max(2, s * 0.12)
  g.beginPath()
  g.moveTo(0, 0)
  g.lineTo(s, 0)
  g.lineTo(s, s)
  g.lineTo(s * 0.28, s)
  g.lineTo(s * 0.28, s * 0.36)
  g.lineTo(s * 0.68, s * 0.36)
  g.lineTo(s * 0.68, s * 0.66)
  g.stroke()
  g.restore()
}

/** 金字：底下压一层深色投影和描边，正面竖向金色渐变 */
function goldChars(g: CanvasRenderingContext2D, chars: string, cx: number, cy: number, size: number, step: number) {
  g.font = `800 ${size}px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const n = chars.length
  for (let i = 0; i < n; i++) {
    const x = cx + (i - (n - 1) / 2) * step
    g.fillStyle = '#220402'
    g.fillText(chars[i], x + size * 0.025, cy + size * 0.035)
    g.lineWidth = size * 0.045
    g.strokeStyle = '#3a0805'
    g.strokeText(chars[i], x, cy)
    const grad = g.createLinearGradient(0, cy - size / 2, 0, cy + size / 2)
    grad.addColorStop(0, '#fbe3a0')
    grad.addColorStop(0.45, '#e2b45a')
    grad.addColorStop(1, '#a8701f')
    g.fillStyle = grad
    g.fillText(chars[i], x, cy)
  }
}

function paintPlaque(g: CanvasRenderingContext2D) {
  const r = PLAQUE
  lacquerBoard(g, r, 12)
  const s = 34
  fret(g, r.x + 34, r.y + 34, s, 1, 1)
  fret(g, r.x + r.w - 34, r.y + 34, s, -1, 1)
  fret(g, r.x + 34, r.y + r.h - 34, s, 1, -1)
  fret(g, r.x + r.w - 34, r.y + r.h - 34, s, -1, -1)
  goldChars(g, '金龍寨', r.x + r.w / 2, r.y + r.h / 2 + 6, 176, 252)
}

function paintSide(g: CanvasRenderingContext2D, r: Rect, text: string) {
  lacquerBoard(g, r, 8)
  goldChars(g, text, r.x + r.w / 2, r.y + r.h / 2 + 3, 78, 168)
  // 两端一对小菱花
  g.fillStyle = '#c99a44'
  for (const x of [r.x + 52, r.x + r.w - 52]) {
    g.save()
    g.translate(x, r.y + r.h / 2)
    g.rotate(Math.PI / 4)
    g.fillRect(-9, -9, 18, 18)
    g.fillStyle = '#5a100b'
    g.fillRect(-4, -4, 8, 8)
    g.restore()
  }
}

/** 木格窗：窗纸后面是火光，暖色从中间往四边退；格子是深红细木条。A 窗里映着两个人影，B 窗挂着腊肉串 */
function paintLattice(g: CanvasRenderingContext2D, r: Rect, shadows: 'guests' | 'meat') {
  const cx = r.x + r.w / 2,
    cy = r.y + r.h * 0.5
  const grad = g.createRadialGradient(cx, cy, 10, cx, cy, r.w * 0.62)
  grad.addColorStop(0, '#e9b878')
  grad.addColorStop(0.5, '#cf8a4c')
  grad.addColorStop(1, '#7e3a1e')
  g.fillStyle = grad
  g.fillRect(r.x, r.y, r.w, r.h)
  // 纸后的影子：糊开，深褐
  g.save()
  g.filter = 'blur(6px)'
  g.fillStyle = 'rgba(70,22,8,0.55)'
  if (shadows === 'guests') {
    for (const [x, s] of [
      [0.3, 1.15],
      [0.64, 1.05],
    ] as const) {
      const px = r.x + r.w * x,
        py = r.y + r.h
      g.beginPath()
      g.ellipse(px, py - 120 * s, 25 * s, 30 * s, 0, 0, Math.PI * 2)
      g.fill()
      g.beginPath()
      g.ellipse(px, py - 22 * s, 62 * s, 74 * s, 0, Math.PI, Math.PI * 2)
      g.fill()
    }
  } else {
    for (let i = 0; i < 6; i++) {
      const px = r.x + r.w * (0.16 + i * 0.135)
      g.fillRect(px - 2, r.y + 14, 4, 40)
      g.beginPath()
      g.ellipse(px, r.y + 78 + (i % 2) * 10, 15, 30, 0, 0, Math.PI * 2)
      g.fill()
    }
  }
  g.restore()
  // 格子：粗外框、一道腰枋，上下都是细方格
  g.strokeStyle = '#2b0905'
  g.lineWidth = 16
  g.strokeRect(r.x + 8, r.y + 8, r.w - 16, r.h - 16)
  g.lineWidth = 3.5
  const step = 24
  g.beginPath()
  for (let x = r.x + 16 + step; x < r.x + r.w - 16; x += step) {
    g.moveTo(x, r.y + 16)
    g.lineTo(x, r.y + r.h - 16)
  }
  for (let y = r.y + 16 + step; y < r.y + r.h - 16; y += step) {
    g.moveTo(r.x + 16, y)
    g.lineTo(r.x + r.w - 16, y)
  }
  g.stroke()
  g.lineWidth = 9
  g.beginPath()
  g.moveTo(r.x + 16, r.y + r.h * 0.62)
  g.lineTo(r.x + r.w - 16, r.y + r.h * 0.62)
  g.stroke()
}

function paintDoorGlow(g: CanvasRenderingContext2D) {
  const r = DOOR_GLOW
  const grad = g.createLinearGradient(0, r.y, 0, r.y + r.h)
  grad.addColorStop(0, '#7a2a12')
  grad.addColorStop(0.35, '#e48a3c')
  grad.addColorStop(0.75, '#ffc778')
  grad.addColorStop(1, '#6a2a14')
  g.fillStyle = grad
  g.fillRect(r.x, r.y, r.w, r.h)
  // 门里远处的灶火亮斑和一张矮桌的剪影
  const fire = g.createRadialGradient(r.x + r.w * 0.66, r.y + r.h * 0.7, 2, r.x + r.w * 0.66, r.y + r.h * 0.7, 70)
  fire.addColorStop(0, 'rgba(255,236,170,0.95)')
  fire.addColorStop(1, 'rgba(255,170,80,0)')
  g.fillStyle = fire
  g.fillRect(r.x, r.y, r.w, r.h)
  g.fillStyle = 'rgba(60,18,8,0.55)'
  g.fillRect(r.x + 30, r.y + r.h * 0.78, 110, 10)
  g.fillRect(r.x + 40, r.y + r.h * 0.78, 8, 40)
  g.fillRect(r.x + 122, r.y + r.h * 0.78, 8, 40)
}

function paintLantern(g: CanvasRenderingContext2D) {
  const r = LANTERN
  // 横向一圈：中间亮、两侧暗，像灯从里面透出来
  const grad = g.createLinearGradient(r.x, 0, r.x + r.w, 0)
  for (let i = 0; i <= 8; i++) grad.addColorStop(i / 8, i % 2 ? '#ff5a2c' : '#e2321c')
  g.fillStyle = grad
  g.fillRect(r.x, r.y, r.w, r.h)
  const v = g.createLinearGradient(0, r.y, 0, r.y + r.h)
  v.addColorStop(0, 'rgba(80,0,0,0.45)')
  v.addColorStop(0.5, 'rgba(255,220,150,0.25)')
  v.addColorStop(1, 'rgba(80,0,0,0.45)')
  g.fillStyle = v
  g.fillRect(r.x, r.y, r.w, r.h)
  g.strokeStyle = 'rgba(120,10,0,0.5)'
  g.lineWidth = 3
  for (let x = r.x + 16; x < r.x + r.w; x += 32) {
    g.beginPath()
    g.moveTo(x, r.y)
    g.lineTo(x, r.y + r.h)
    g.stroke()
  }
  g.font = `800 92px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = '#2a0805'
  for (const u of [0.25, 0.75]) g.fillText('油', r.x + r.w * u, r.y + r.h / 2 + 4)
}

/** 门帘：靛蓝土布、白色蜡染纹，下摆一排三角牙子 */
function paintCurtain(g: CanvasRenderingContext2D) {
  const r = CURTAIN
  g.fillStyle = '#1c2846'
  g.fillRect(r.x, r.y, r.w, r.h)
  g.strokeStyle = 'rgba(232,226,210,0.85)'
  g.fillStyle = 'rgba(232,226,210,0.85)'
  g.lineWidth = 3
  const cx = r.x + r.w / 2,
    cy = r.y + r.h * 0.45
  // 中间一朵八瓣花
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    g.beginPath()
    g.ellipse(cx + Math.cos(a) * 22, cy + Math.sin(a) * 22, 13, 6, a, 0, Math.PI * 2)
    g.stroke()
  }
  g.beginPath()
  g.arc(cx, cy, 7, 0, Math.PI * 2)
  g.fill()
  // 上下两道菱形带
  for (const y of [r.y + 26, r.y + r.h - 46]) {
    for (let x = r.x + 12; x < r.x + r.w; x += 24) {
      g.beginPath()
      g.moveTo(x, y - 7)
      g.lineTo(x + 7, y)
      g.lineTo(x, y + 7)
      g.lineTo(x - 7, y)
      g.closePath()
      g.fill()
    }
  }
  // 下摆牙子
  g.fillStyle = '#121a30'
  for (let x = r.x; x < r.x + r.w; x += 16) {
    g.beginPath()
    g.moveTo(x, r.y + r.h)
    g.lineTo(x + 8, r.y + r.h - 12)
    g.lineTo(x + 16, r.y + r.h)
    g.fill()
  }
}

function paintBanner(g: CanvasRenderingContext2D) {
  const r = BANNER
  g.fillStyle = '#eadcbc'
  g.fillRect(r.x, r.y, r.w, r.h)
  g.fillStyle = '#9c1e14'
  g.fillRect(r.x, r.y, r.w, 22)
  g.fillRect(r.x, r.y, 6, r.h)
  g.fillRect(r.x + r.w - 6, r.y, 6, r.h)
  g.font = `800 54px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = '#1c1210'
  g.fillText('油', r.x + r.w / 2, r.y + 86)
  g.fillText('茶', r.x + r.w / 2, r.y + 156)
  // 下摆两条飘带
  g.fillStyle = '#9c1e14'
  g.fillRect(r.x + 12, r.y + r.h - 34, 14, 34)
  g.fillRect(r.x + r.w - 26, r.y + r.h - 34, 14, 34)
}

function paintAtlas(g: CanvasRenderingContext2D) {
  g.clearRect(0, 0, ATLAS, ATLAS)
  paintPlaque(g)
  paintSide(g, SIDE_A, '恭城油茶')
  paintSide(g, SIDE_B, '现捶现煮')
  paintLattice(g, LAT_A, 'guests')
  paintLattice(g, LAT_B, 'meat')
  paintDoorGlow(g)
  paintLantern(g)
  paintCurtain(g)
  paintBanner(g)
}

function blob(g: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, rgb: string, a: number) {
  g.save()
  g.translate(x, y)
  g.scale(1, ry / rx)
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, rx)
  grad.addColorStop(0, `rgba(${rgb},${a})`)
  grad.addColorStop(0.45, `rgba(${rgb},${a * 0.4})`)
  grad.addColorStop(1, `rgba(${rgb},0)`)
  g.fillStyle = grad
  g.fillRect(-rx, -rx, rx * 2, rx * 2)
  g.restore()
}

function paintSpill(g: CanvasRenderingContext2D) {
  g.fillStyle = '#000'
  g.fillRect(0, 0, SPILL_W, SPILL_H)
  // 地面：u 沿墙（x0→x1），v 从墙根往外（z0→z1），图上 y=0 是墙根
  const u = (x: number) => ((x - GROUND.x0) / (GROUND.x1 - GROUND.x0)) * SPILL_W
  blob(g, u(0), 0, 92, 120, '255,170,90', 0.9)
  for (const x of LANTERNS) blob(g, u(x), 34, 40, 46, '255,80,40', 0.55)
  for (const x of BAYS) blob(g, u(x), 0, 70, 52, '255,160,80', 0.42)
  g.clearRect(0, 128, SPILL_W, 128)
  g.fillStyle = '#000'
  g.fillRect(0, 128, SPILL_W, 128)
  blob(g, BLOB.x + 64, BLOB.y + 64, 64, 64, '255,255,255', 1)
}

// ── 几何 ──

/** 圆柱侧面按图集分区取 UV（灯笼身） */
function atlasCylinder(r: Rect, radius: number, h: number, x: number, y: number, z: number) {
  const geo = new THREE.CylinderGeometry(radius, radius, h, 14, 1, true)
  const uv = geo.getAttribute('uv')
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, (r.x + uv.getX(i) * r.w) / ATLAS, 1 - (r.y + (1 - uv.getY(i)) * r.h) / ATLAS)
  // 灯笼肚子鼓一点
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const k = 1 - (pos.getY(i) / (h / 2)) ** 2 * 0.22
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i), pos.getZ(i) * k)
  }
  return white(geo.translate(x, y, z))
}

/** 图集里取一段子区：窗边窄格、门两侧用 */
function sub(r: Rect, u0: number, u1: number): Rect {
  return {x: r.x + r.w * u0, y: r.y, w: r.w * (u1 - u0), h: r.h}
}

function facesGeometry(): THREE.BufferGeometry {
  const p = (r: Rect, w: number, h: number) => white(atlasPlane(r, w, h, ATLAS))
  const parts: THREE.BufferGeometry[] = [
    p(PLAQUE, 6.9, 1.62).translate(0, 4.12, 0.302),
    p(SIDE_A, 7.86, 0.94).translate(-7.8, 3.52, 0.232),
    p(SIDE_B, 7.86, 0.94).translate(7.8, 3.52, 0.232),
    p(DOOR_GLOW, 2.3, 2.2).translate(0, 1.9, 0.035),
    // 门两侧窄格窗（门亭里）
    p(sub(LAT_B, 0, 0.18), 0.74, 1.9).translate(-1.62, 1.87, 0.06),
    p(sub(LAT_B, 0.82, 1), 0.74, 1.9).translate(1.62, 1.87, 0.06),
    // 门帘两扇，中间留一道缝透光
    p(CURTAIN, 1.14, 1.5).translate(-0.6, 2.23, 0.13),
    p(CURTAIN, 1.14, 1.5).translate(0.6, 2.23, 0.135),
    // 幌子两面
    p(BANNER, 0.46, 1.5)
      .rotateY(Math.PI / 2)
      .translate(2.57, 2.17, 0.92),
    p(BANNER, 0.46, 1.5)
      .rotateY(-Math.PI / 2)
      .translate(2.53, 2.17, 0.92),
    ...LANTERNS.map(x => atlasCylinder(LANTERN, 0.27, 0.44, x, 2.38, 1.66)),
  ]
  for (const [i, x] of BAYS.entries()) parts.push(p(i % 2 ? LAT_A : LAT_B, 3.96, 1.86).translate(x, 1.9, 0.09))
  return merge(parts)
}

function shellGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const add = (g: THREE.BufferGeometry) => parts.push(g)
  // 大匾：漆板、上头一道小瓦檐、金边檐口
  add(box(7.3, 1.78, 0.18, 0, 4.12, 0.2, LACQUER_DARK))
  add(box(7.7, 0.09, 0.46, 0, 5.05, 0.25, TILE))
  add(box(7.72, 0.04, 0.03, 0, 5.0, 0.48, GOLD))
  // 两条长匾的底板
  for (const s of [-1, 1]) add(box(8.12, 1.12, 0.15, s * 7.8, 3.52, 0.15, LACQUER_DARK))

  // 门亭：石础、红柱、柱头金箍、额枋、两侧穿枋、雀替
  for (const s of [-1, 1]) {
    const x = s * PILLAR_X
    add(box(0.44, 0.76, 0.44, x, 0.05, PILLAR_Z, STONE, {shade: 0.1}))
    add(cyl(0.12, 0.13, 2.32, x, 1.59, PILLAR_Z, 0x8e1a12, 12, {bottom: 0x6a120c}))
    add(cyl(0.135, 0.135, 0.05, x, 2.7, PILLAR_Z, GOLD))
    add(box(0.16, 0.18, 1.45, x, 2.86, 0.72, LACQUER))
    add(box(0.46, 0.2, 0.07, x - s * 0.33, 2.66, PILLAR_Z, LACQUER, {bottom: LACQUER_DARK}))
    add(box(0.42, 0.025, 0.075, x - s * 0.33, 2.565, PILLAR_Z, GOLD))
  }
  add(box(3.62, 0.22, 0.2, 0, 2.86, PILLAR_Z, LACQUER))
  add(box(3.62, 0.03, 0.21, 0, 2.745, PILLAR_Z, GOLD))
  // 单坡瓦顶：从墙上 3.22 m 斜下到外沿 2.92 m；瓦垄一条条压在上面
  const slope = Math.atan2(0.3, 1.8)
  add(box(4.36, 0.1, 1.84, 0, 3.07, 0.95, TILE, {rotX: slope, shade: 0.12}))
  for (let x = -2.05; x <= 2.06; x += 0.41)
    add(cyl(0.045, 0.045, 1.86, x, 3.14, 0.95, 0x2a2c27, 6, {rotX: Math.PI / 2 + slope}))
  add(box(4.4, 0.13, 0.06, 0, 2.9, 1.87, LACQUER_DARK))
  add(box(4.42, 0.03, 0.07, 0, 2.84, 1.87, GOLD))
  // 门框、门楣、门帘杆
  for (const s of [-1, 1]) add(box(0.14, 2.3, 0.12, s * 1.22, 1.88, 0.07, LACQUER_DARK))
  add(box(2.6, 0.16, 0.14, 0, 3.05, 0.08, LACQUER_DARK))
  add(cyl(0.022, 0.022, 2.4, 0, 2.99, 0.14, INK, 6, {rotZ: Math.PI / 2}))
  // 灯笼：铜帽、流苏、吊绳挂到檐下
  for (const x of LANTERNS) {
    add(cyl(0.15, 0.2, 0.07, x, 2.63, 1.66, GOLD))
    add(cyl(0.2, 0.15, 0.07, x, 2.13, 1.66, GOLD))
    add(box(0.06, 0.3, 0.06, x, 1.93, 1.66, 0xa3241a))
    add(box(0.018, 0.22, 0.018, x, 2.78, 1.66, INK))
  }
  // 幌杆：从墙上挑出来
  add(cyl(0.025, 0.025, 1.3, 2.55, 2.96, 0.68, INK, 6, {rotX: Math.PI / 2}))
  add(cyl(0.035, 0.035, 0.06, 2.55, 2.96, 1.34, GOLD, 8, {rotX: Math.PI / 2}))

  // 四跨木格窗：护墙板（往下埋进地里）、窗台、窗楣、两边立框
  BAYS.forEach((x, i) => {
    const g0 = BAY_GROUND[i] - 0.5
    const top = 0.97
    add(box(4.1, top - g0, 0.12, x, (top + g0) / 2, 0.07, LACQUER_DARK, {shade: 0.08}))
    add(box(3.7, 0.03, 0.13, x, 0.55, 0.08, GOLD))
    add(box(4.24, 0.1, 0.22, x, top + 0.02, 0.12, LACQUER))
    add(box(4.24, 0.16, 0.16, x, 2.87, 0.1, LACQUER))
    for (const s of [-1, 1]) add(box(0.15, 2.95 - g0, 0.16, x + s * 2.06, (2.95 + g0) / 2, 0.1, LACQUER))
  })
  // 门亭两侧窄窗的护墙
  for (const s of [-1, 1]) add(box(0.78, 1.5, 0.1, s * 1.62, 0.17, 0.06, LACQUER_DARK))
  return merge(parts)
}

/** 地面暖光：贴地的网格，第一次画的时候按真实地面抬高（地块可能还没载入，载入前不画） */
function groundGeometry(): THREE.BufferGeometry {
  const {x0, x1, z0, z1, nx, nz} = GROUND
  const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, nx, nz)
  g.rotateX(-Math.PI / 2)
  g.translate((x0 + x1) / 2, 0, (z0 + z1) / 2)
  const uv = g.getAttribute('uv')
  const pos = g.getAttribute('position')
  for (let i = 0; i < uv.count; i++) {
    const u = (pos.getX(i) - x0) / (x1 - x0)
    const v = (pos.getZ(i) - z0) / (z1 - z0)
    uv.setXY(i, u, 1 - (v * 128) / SPILL_H)
  }
  return g
}

function haloGeometry(): THREE.BufferGeometry {
  const parts = LANTERNS.map(x => {
    const g = new THREE.PlaneGeometry(1.25, 1.25)
    const uv = g.getAttribute('uv')
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (BLOB.x + uv.getX(i) * BLOB.w) / SPILL_W, 1 - (BLOB.y + (1 - uv.getY(i)) * BLOB.h) / SPILL_H)
    return g.translate(x, 2.38, 1.95)
  })
  return merge(parts)
}

export interface YouchaStorefrontHost {
  scene: THREE.Scene
  /** 主城地面高（世界坐标），地块没载入给 null */
  groundAt(x: number, z: number): number | null | undefined
}

export function createYouchaStorefront(host: YouchaStorefrontHost) {
  const F = YOUCHA_FRONT
  const [atlasCanvas, ag] = canvas(ATLAS, ATLAS)
  paintAtlas(ag)
  const map = texture(atlasCanvas)
  // 衬线字体可能还没下载：下好后重画一次
  if (document.fonts && document.fonts.status !== 'loaded')
    void document.fonts.ready.then(() => {
      paintAtlas(ag)
      map.needsUpdate = true
    })
  const [spillCanvas, sg] = canvas(SPILL_W, SPILL_H)
  paintSpill(sg)
  const spillMap = texture(spillCanvas)

  const facesMat = new THREE.MeshBasicMaterial({map, vertexColors: true, color: 0xe8e2dc})
  const shellMat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.62, metalness: 0.06})
  const spillMat = new THREE.MeshBasicMaterial({
    map: spillMap,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    opacity: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  })
  const steamMat = new THREE.MeshBasicMaterial({
    map: spillMap,
    transparent: true,
    depthWrite: false,
    vertexColors: true,
  })

  const faces = new THREE.Mesh(facesGeometry(), facesMat)
  const shell = new THREE.Mesh(shellGeometry(), shellMat)

  const groundGeo = groundGeometry()
  const haloGeo = haloGeometry()
  const ground = new THREE.Mesh(groundGeo, spillMat)
  const halo = new THREE.Mesh(haloGeo, spillMat)
  ground.visible = false
  ground.renderOrder = 2
  halo.renderOrder = 3

  // 热气：4 片随相机转的柔光斑，从门帘上沿钻出来、出了檐口往上散
  const steamGeo = new THREE.BufferGeometry()
  const sPos = new Float32Array(STEAM * 4 * 3)
  const sCol = new Float32Array(STEAM * 4 * 4)
  const sUv = new Float32Array(STEAM * 4 * 2)
  const sIdx: number[] = []
  for (let i = 0; i < STEAM; i++) {
    const u0 = BLOB.x / SPILL_W,
      u1 = (BLOB.x + BLOB.w) / SPILL_W
    const v0 = 1 - (BLOB.y + BLOB.h) / SPILL_H,
      v1 = 1 - BLOB.y / SPILL_H
    sUv.set([u0, v0, u1, v0, u1, v1, u0, v1], i * 8)
    const b = i * 4
    sIdx.push(b, b + 1, b + 2, b, b + 2, b + 3)
  }
  steamGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3))
  steamGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 4))
  steamGeo.setAttribute('uv', new THREE.BufferAttribute(sUv, 2))
  steamGeo.setIndex(sIdx)
  steamGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.2, 1.4), 2.6)
  const steam = new THREE.Mesh(steamGeo, steamMat)
  steam.renderOrder = 4

  const right = new THREE.Vector3()
  const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -F.yaw)
  steam.onBeforeRender = (_r, _s, camera) => {
    const t = performance.now() / 1000
    // 相机右方向转进门面局部系，只取水平分量：热气始终正对镜头、保持竖直
    right.set(1, 0, 0).applyQuaternion(camera.quaternion).applyQuaternion(yawQ)
    right.y = 0
    if (right.lengthSq() < 1e-4) right.set(1, 0, 0)
    right.normalize()
    const night = env.night
    for (let i = 0; i < STEAM; i++) {
      const p = (t * 0.16 + i / STEAM) % 1
      const k = p < 0.45 ? p / 0.45 : 1
      const q = p < 0.45 ? 0 : (p - 0.45) / 0.55
      const x = (i - (STEAM - 1) / 2) * 0.32 + Math.sin(t * 0.7 + i * 1.7) * 0.12 * (0.3 + q)
      const y = 2.5 + k * 0.32 + q * 1.15
      const z = 0.35 + k * 1.65 + q * 0.35
      const s = (0.45 + p * 1.1) / 2
      const a = Math.min(1, p * 5) * (1 - p) * 0.26
      const base = i * 12
      for (let c = 0; c < 4; c++) {
        const sx = c === 0 || c === 3 ? -s : s
        const sy = c < 2 ? -s : s
        sPos[base + c * 3] = x + right.x * sx
        sPos[base + c * 3 + 1] = y + sy
        sPos[base + c * 3 + 2] = z + right.z * sx
        const ci = i * 16 + c * 4
        sCol[ci] = 1
        sCol[ci + 1] = 0.93 - night * 0.1
        sCol[ci + 2] = 0.86 - night * 0.16
        sCol[ci + 3] = a
      }
    }
    steamGeo.getAttribute('position').needsUpdate = true
    steamGeo.getAttribute('color').needsUpdate = true
  }
  // 灯笼外晕和地上暖光：天黑才显，白天只留一点
  halo.onBeforeRender = () => {
    spillMat.opacity = 0.1 + env.night * 0.5
  }

  // 地面网格：第一次能取到地面高时贴上去；之后不再动
  let fitted = false
  const fit = () => {
    if (fitted) return
    const pos = groundGeo.getAttribute('position')
    const c = Math.cos(F.yaw),
      s = Math.sin(F.yaw)
    const ys: number[] = []
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i),
        lz = pos.getZ(i)
      const wx = F.x + lx * c + lz * s
      const wz = F.z - lx * s + lz * c
      const gy = host.groundAt(wx, wz)
      if (gy == null || !Number.isFinite(gy)) return
      ys.push(gy - F.y + 0.035)
    }
    for (const [i, y] of ys.entries()) pos.setY(i, y)
    pos.needsUpdate = true
    groundGeo.computeBoundingSphere()
    fitted = true
    ground.visible = true
  }
  faces.onBeforeRender = fit

  const root = new THREE.Group()
  root.name = 'youcha-storefront'
  root.add(shell, faces, ground, halo, steam)
  for (const m of [shell, faces, ground, halo, steam]) m.matrixAutoUpdate = false
  const lod = new THREE.LOD()
  lod.position.set(F.x, F.y, F.z)
  lod.rotation.y = F.yaw
  lod.addLevel(root, 0)
  lod.addLevel(new THREE.Object3D(), SHOW)
  lod.updateMatrixWorld(true)
  host.scene.add(lod)

  /** 门亭两根柱子撞得上；格窗贴墙，楼体本身挡着 */
  const collider: ObstacleVolumeSpec = {
    id: 'youcha-storefront',
    origin: [F.x, F.y, F.z],
    rotationY: F.yaw,
    boxes: [-1, 1].map(s => ({
      minX: s * PILLAR_X - 0.22,
      maxX: s * PILLAR_X + 0.22,
      minZ: PILLAR_Z - 0.22,
      maxZ: PILLAR_Z + 0.22,
      minY: -0.6,
      maxY: 2.9,
      label: 'youcha-pillar',
    })),
  }

  return {
    collider,
    dispose() {
      host.scene.remove(lod)
      faces.geometry.dispose()
      shell.geometry.dispose()
      groundGeo.dispose()
      haloGeo.dispose()
      steamGeo.dispose()
      map.dispose()
      spillMap.dispose()
      facesMat.dispose()
      shellMat.dispose()
      spillMat.dispose()
      steamMat.dispose()
    },
  }
}

export type YouchaStorefront = ReturnType<typeof createYouchaStorefront>
