/**
 * 桂火改装 · 乐群路旗舰店的门面（docs/emoto-mod.md「门店」）。贴着临街楼面的三开间改装店：
 * 卷闸全收起、店内亮灯——右间举升台上停一台爆改鬼火，中间是品牌墙和改装台，左间轮胎墙 + 轮毂墙；
 * 门头一条通长灯箱招牌，侧挂竖招，门槛刷黄黑警示线。
 * 局部坐标见 site.ts：原点在楼面、店中线、人行道高度，+Z 朝马路，+X 沿街。店身宽 13.6 m、高 5.3 m，
 * 整个店堂凸出楼面 3.0 m（楼体网格不透明，店里的东西都得在楼面外面才看得见），壳体往楼里埋 0.3 m 免得露缝。
 * 网格：亮面（店内墙、顶、地坪、竖招，共用一张画布，不受光照）、招牌（单独一张高清画布）、壳体（顶点色）、样车。
 * 无光源、不投影；离店 180 m 外整组隐藏。进 180 m 后从店两侧（避开自己的碰撞体）用楼体射线量真实楼面，
 * 量到后贴地、挪触发点、加碰撞体；楼体碰撞没加载完就先按选址估算摆着，最多等 20 s。
 */
import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {getShop, MOD_GARAGE_SHOP_ID, updateShopTrigger} from '../game/shops'
import {vehicleModel} from '../walk/vehicle-model'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'
import {type BenchFx, createBenchFx} from './bench-fx'
import {
  BAY_D,
  BAY_U,
  FACADE_EST,
  FACADE_SETBACK,
  FACADE_YAW,
  type Frame,
  facadeToWorld,
  GARAGE_FRONT,
  GARAGE_HALF,
  OUT,
  START_YAW,
} from './site'

const SHOW = 180
const HALF = GARAGE_HALF
const W = HALF * 2
const FRONT = GARAGE_FRONT
const BACK = 0.3
/** 店堂后墙离楼面：楼面自带的店招、雨棚最多凸出 0.55 m，后墙要在它们前面。 */
const INNER = 0.62
const OPEN_H = 3.5
const BEAM_Y = 3.72
const TOP = 5.3
/** 柱中心（沿街）：两端 + 两根中柱，把门面分成三间。 */
const PILLARS = [-6.62, -2.24, 2.24, 6.62]
const PILLAR_W = 0.36
/** 举升台中心离楼面。 */
const LIFT_Z = 1.78
/** 地坪：后墙到门外 1.2 m。 */
const FLOOR_LEN = FRONT - INNER + 1.2
const SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",serif'
const SANS = '"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif'
const GOLD = '#f2b53a'
const CINNABAR = '#d8382c'
const INK = '#121315'

type WallProbe = (
  x: number,
  y: number,
  z: number,
  dx: number,
  dz: number,
  max: number,
) => {distance: number; normal?: readonly [number, number, number]} | undefined

/** 爆改样车：鬼火街霸 + 鎏金锻造轮毂、变色龙膜、恶魔眼、流水底盘灯、牛角把、对四卡钳。 */
const DEMO_BIKE = {
  paintColor: 0x17191d,
  windshield: 'none',
  topbox: 'none',
  underglow: true,
  underglowColor: 0xff3b5c,
  demonEye: true,
  exhaust: true,
  headlightTier: 1,
  rim: 'gold',
  wrap: 'chameleon',
  brake: 'caliper',
  tire: 'sport',
  bars: 'bull',
  glowMode: 'flow',
  bodyStyle: 'emoto',
  modelId: 'emoto_guihuo',
} as const

// ── 画布 ─────────────────────────────────────────────────────────────────────────────────────────────

/** 店内画布 1024×512：[0,0,768,256] 后墙（三间连着画），[0,256,768,128] 吊顶，[0,384,768,128] 地坪，
 * [784,0,224,512] 竖招（两面同图）。 */
const AW = 1024,
  AH = 512
type Rect = {x: number; y: number; w: number; h: number}
const R_WALL: Rect = {x: 0, y: 0, w: 768, h: 256}
const R_CEIL: Rect = {x: 0, y: 256, w: 768, h: 128}
const R_FLOOR: Rect = {x: 0, y: 384, w: 768, h: 128}
const R_BLADE: Rect = {x: 784, y: 0, w: 224, h: 512}

function paintTireWall(g: CanvasRenderingContext2D, x0: number, w: number, h: number) {
  // 轮胎墙：浅灰洞洞板 + 三排挂架，胎面一圈胎纹高光；顶上一条朱砂色价目带。
  g.fillStyle = '#8d939a'
  g.fillRect(x0, 0, w, h)
  g.fillStyle = 'rgba(0,0,0,0.22)'
  for (let y = 26; y < h; y += 10) for (let x = x0 + 6; x < x0 + w; x += 10) g.fillRect(x, y, 2, 2)
  g.fillStyle = CINNABAR
  g.fillRect(x0, 0, w, 18)
  g.fillStyle = '#f4efe4'
  g.font = `700 12px ${SANS}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('半热熔 · 直线加速胎 · 全地形', x0 + w / 2, 10)
  const r = 19
  for (let row = 0; row < 3; row++) {
    const cy = 54 + row * 66
    g.fillStyle = '#3a3e44'
    g.fillRect(x0 + 6, cy + r + 4, w - 12, 4)
    for (let cx = x0 + 28; cx < x0 + w - 18; cx += 42) {
      g.fillStyle = '#111214'
      g.beginPath()
      g.arc(cx, cy, r, 0, Math.PI * 2)
      g.fill()
      g.strokeStyle = '#3c4046'
      g.lineWidth = 3
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2
        g.beginPath()
        g.moveTo(cx + Math.cos(a) * (r - 6), cy + Math.sin(a) * (r - 6))
        g.lineTo(cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1))
        g.stroke()
      }
      g.fillStyle = '#26282c'
      g.beginPath()
      g.arc(cx, cy, r - 8, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = 'rgba(255,255,255,0.10)'
      g.beginPath()
      g.arc(cx - 5, cy - 6, r - 11, Math.PI * 1.1, Math.PI * 1.6)
      g.lineTo(cx, cy)
      g.fill()
    }
  }
}

function paintRim(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, metal: string, spokes: number) {
  g.fillStyle = '#0f1012'
  g.beginPath()
  g.arc(cx, cy, r + 5, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = metal
  g.beginPath()
  g.arc(cx, cy, r, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#16171a'
  for (let k = 0; k < spokes; k++) {
    const a0 = (k / spokes) * Math.PI * 2 + 0.28
    g.beginPath()
    g.moveTo(cx + Math.cos(a0) * r * 0.3, cy + Math.sin(a0) * r * 0.3)
    g.arc(cx, cy, r * 0.84, a0, a0 + (Math.PI * 2) / spokes - 0.62)
    g.closePath()
    g.fill()
  }
  g.fillStyle = metal
  g.beginPath()
  g.arc(cx, cy, r * 0.24, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = 'rgba(255,255,255,0.35)'
  g.beginPath()
  g.arc(cx, cy, r - 2, Math.PI * 1.15, Math.PI * 1.45)
  g.arc(cx, cy, r - 7, Math.PI * 1.45, Math.PI * 1.15, true)
  g.fill()
}

function paintRimWall(g: CanvasRenderingContext2D, x0: number, w: number, h: number) {
  // 轮毂墙：黑底灰格栅，鎏金 / 朱砂 / 电镀三排轮毂。
  g.fillStyle = '#1d1f23'
  g.fillRect(x0, 0, w, h)
  g.strokeStyle = 'rgba(255,255,255,0.06)'
  g.lineWidth = 1
  for (let x = x0 + 8; x < x0 + w; x += 16) {
    g.beginPath()
    g.moveTo(x, 0)
    g.lineTo(x, h)
    g.stroke()
  }
  const metals = ['#d9a640', '#c23a30', '#c9ced4']
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      paintRim(g, x0 + 34 + col * 58, 50 + row * 70, 22, metals[(row + col) % 3], 5)
    }
  }
}

function paintBrandWall(g: CanvasRenderingContext2D, x0: number, w: number, h: number) {
  // 品牌墙：墨黑底、朱砂竖条、金色「桂火」大字 + 火苗纹，下面一排工具挂板。
  const grd = g.createLinearGradient(0, 0, 0, h)
  grd.addColorStop(0, '#1b1c1f')
  grd.addColorStop(1, '#0d0e10')
  g.fillStyle = grd
  g.fillRect(x0, 0, w, h)
  g.fillStyle = CINNABAR
  g.fillRect(x0 + 14, 0, 10, h)
  g.fillRect(x0 + w - 24, 0, 10, h)
  // 火苗纹：三道金色弧刃。
  g.fillStyle = GOLD
  const cx = x0 + w / 2
  for (let k = -1; k <= 1; k++) {
    g.beginPath()
    g.moveTo(cx + k * 30, 118)
    g.quadraticCurveTo(cx + k * 30 - 18, 84, cx + k * 22 + 6, 36 + Math.abs(k) * 16)
    g.quadraticCurveTo(cx + k * 30 + 2, 82, cx + k * 30 + 14, 118)
    g.closePath()
    g.fill()
  }
  g.font = `900 46px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('桂 火', cx, 146)
  g.font = `700 13px ${SANS}`
  g.fillStyle = 'rgba(242,181,58,0.75)'
  g.fillText('GUIHUO  MOTO  CUSTOM', cx, 176)
  // 工具挂板：洞洞板 + 扳手剪影。
  g.fillStyle = '#3a3e44'
  g.fillRect(x0 + 34, 194, w - 68, 54)
  g.fillStyle = 'rgba(0,0,0,0.45)'
  for (let y = 200; y < 246; y += 8) for (let x = x0 + 40; x < x0 + w - 36; x += 8) g.fillRect(x, y, 2, 2)
  g.fillStyle = '#c9ced4'
  for (let k = 0; k < 7; k++) {
    const x = x0 + 52 + k * ((w - 104) / 6)
    const len = 30 + (k % 3) * 6
    g.fillRect(x - 2, 204, 4, len)
    g.beginPath()
    g.arc(x, 204, 6, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = '#3a3e44'
    g.fillRect(x - 2, 196, 4, 8)
    g.fillStyle = '#c9ced4'
  }
}

function paintAtlas(g: CanvasRenderingContext2D) {
  const third = R_WALL.w / 3
  paintRimWall(g, 0, third, R_WALL.h)
  paintBrandWall(g, third, third, R_WALL.h)
  paintTireWall(g, third * 2, third, R_WALL.h)
  // 吊顶：暖白长条灯带 + 深灰格栅。
  g.fillStyle = '#5a5d62'
  g.fillRect(R_CEIL.x, R_CEIL.y, R_CEIL.w, R_CEIL.h)
  for (let i = 0; i < 9; i++) {
    const x = 18 + i * 84
    const grd = g.createLinearGradient(0, R_CEIL.y + 20, 0, R_CEIL.y + 108)
    grd.addColorStop(0, '#fff6e2')
    grd.addColorStop(1, '#ffe9bd')
    g.fillStyle = grd
    g.fillRect(x, R_CEIL.y + 22, 46, 84)
  }
  // 地坪：深灰环氧 + 门槛黄黑警示线（地坪 v 向：上 = 店里，下 = 门外）。
  const fy = R_FLOOR.y
  const grd = g.createLinearGradient(0, fy, 0, fy + R_FLOOR.h)
  grd.addColorStop(0, '#4b4f55')
  grd.addColorStop(0.62, '#3c4045')
  grd.addColorStop(1, '#33363a')
  g.fillStyle = grd
  g.fillRect(R_FLOOR.x, fy, R_FLOOR.w, R_FLOOR.h)
  // 警示线压在门槛（离后墙 FRONT - INNER - 0.12 m）。
  const sy = fy + Math.round((R_FLOOR.h * (FRONT - INNER - 0.12)) / FLOOR_LEN) - 12
  g.fillStyle = '#e2b13c'
  g.fillRect(0, sy, R_FLOOR.w, 12)
  g.fillStyle = INK
  for (let x = -12; x < R_FLOOR.w; x += 24) {
    g.beginPath()
    g.moveTo(x, sy + 12)
    g.lineTo(x + 12, sy)
    g.lineTo(x + 20, sy)
    g.lineTo(x + 8, sy + 12)
    g.fill()
  }
  // 竖招：墨黑灯箱、金字「改装」、朱砂边。
  const b = R_BLADE
  g.fillStyle = CINNABAR
  g.fillRect(b.x, b.y, b.w, b.h)
  g.fillStyle = INK
  g.fillRect(b.x + 12, b.y + 12, b.w - 24, b.h - 24)
  g.fillStyle = GOLD
  g.font = `900 96px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('改', b.x + b.w / 2, b.y + 150)
  g.fillText('装', b.x + b.w / 2, b.y + 290)
  g.font = `700 22px ${SANS}`
  g.fillStyle = '#f4efe4'
  g.fillText('轮 毂 · 灯 光', b.x + b.w / 2, b.y + 400)
  g.fillText('喇 叭 · 烧 胎', b.x + b.w / 2, b.y + 440)
}

function paintSign(): HTMLCanvasElement {
  // 门头灯箱 2048×180（13.6 m × 1.2 m）：墨黑底、左右朱砂收边、中间金色宋体大字，两侧小字分列服务项目。
  const c = document.createElement('canvas')
  c.width = 2048
  c.height = 180
  const g = c.getContext('2d')
  if (!g) return c
  const grd = g.createLinearGradient(0, 0, 0, 180)
  grd.addColorStop(0, '#1a1b1e')
  grd.addColorStop(1, '#0e0f11')
  g.fillStyle = grd
  g.fillRect(0, 0, 2048, 180)
  g.fillStyle = CINNABAR
  g.fillRect(0, 0, 2048, 8)
  g.fillRect(0, 172, 2048, 8)
  g.fillRect(0, 0, 40, 180)
  g.fillRect(2008, 0, 40, 180)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = GOLD
  g.font = `900 112px ${SERIF}`
  g.fillText('桂火改装', 1024, 84)
  g.fillStyle = '#f4efe4'
  g.font = `700 30px ${SANS}`
  g.fillText('乐群路旗舰店', 1024, 150)
  g.font = `700 40px ${SANS}`
  g.fillStyle = 'rgba(244,239,228,0.92)'
  g.fillText('轮毂  ·  车膜  ·  灯光', 420, 90)
  g.fillText('声浪  ·  烧胎  ·  动力', 1628, 90)
  g.fillStyle = GOLD
  g.fillRect(250, 126, 340, 4)
  g.fillRect(1458, 126, 340, 4)
  return c
}

// ── 几何 ─────────────────────────────────────────────────────────────────────────────────────────────

const _c = new THREE.Color()

function tint(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo
  _c.setHex(hex).convertSRGBToLinear()
  const n = g.getAttribute('position').count
  const col = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) col.set([_c.r, _c.g, _c.b], i * 3)
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  g.deleteAttribute('uv')
  return g
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) =>
  tint(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), hex)

function shellGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const depth = FRONT + BACK
  const zMid = (FRONT - BACK) / 2
  for (const x of PILLARS) parts.push(box(PILLAR_W, BEAM_Y, depth + 0.06, x, 0, zMid + 0.03, 0x2b2e33))
  // 门头梁（灯箱背板）+ 顶盖 + 顶沿金属压条。
  parts.push(box(W + 0.24, TOP - BEAM_Y, depth + 0.1, 0, BEAM_Y, zMid + 0.05, 0x1b1d20))
  parts.push(box(W + 0.4, 0.1, depth + 0.3, 0, TOP, zMid + 0.15, 0x3d4046))
  // 卷闸罩：每间一根，卷闸全收起。
  for (let i = 0; i < 3; i++) {
    const cx = (PILLARS[i] + PILLARS[i + 1]) / 2
    const span = PILLARS[i + 1] - PILLARS[i] - PILLAR_W
    parts.push(box(span, 0.26, 0.34, cx, OPEN_H - 0.02, FRONT - 0.22, 0x50555c))
  }
  // 店内两端墙（后墙是画布）。柱子正面嵌一道朱砂竖线。
  parts.push(box(0.12, OPEN_H, depth, -HALF + 0.24, 0, zMid, 0x26282c))
  parts.push(box(0.12, OPEN_H, depth, HALF - 0.24, 0, zMid, 0x26282c))
  for (const x of PILLARS) parts.push(box(0.07, BEAM_Y - 0.5, 0.02, x, 0.25, FRONT + 0.065, 0xd8382c))
  // 右间：剪式举升台（朱砂红台面 + 两组 X 腿 + 坡板）。
  const lx = 4.43,
    lz = LIFT_Z
  parts.push(box(2.5, 0.12, 0.82, lx, 0.62, lz, 0xb8322a))
  parts.push(box(2.5, 0.05, 0.86, lx, 0.0, lz, 0x2b2e33))
  for (const side of [-1, 1]) {
    for (const lean of [-1, 1]) {
      const leg = new THREE.BoxGeometry(1.3, 0.07, 0.06).rotateZ(lean * 0.42).translate(lx, 0.33, lz + side * 0.36)
      parts.push(tint(leg, 0x8c2620))
    }
  }
  parts.push(tint(new THREE.BoxGeometry(0.9, 0.05, 0.62).rotateZ(-0.62).translate(lx - 1.58, 0.36, lz), 0x6b7078))
  // 左间：三摞轮胎 + 一台红色工具车。
  const tire = new THREE.CylinderGeometry(0.32, 0.32, 0.2, 18)
  for (let s = 0; s < 3; s++) {
    const tx = -5.7 + s * 0.78
    for (let k = 0; k < 4 - (s % 2); k++)
      parts.push(tint(tire.clone().translate(tx, 0.1 + k * 0.205, INNER + 0.42), 0x141517))
  }
  parts.push(box(0.84, 0.96, 0.5, -3.1, 0.08, INNER + 0.36, 0xb8322a))
  for (let k = 0; k < 4; k++) parts.push(box(0.78, 0.02, 0.02, -3.1, 0.26 + k * 0.2, INNER + 0.62, 0xd9dde2))
  for (const dx of [-0.34, 0.34])
    parts.push(
      tint(
        new THREE.CylinderGeometry(0.05, 0.05, 0.05, 10).rotateX(Math.PI / 2).translate(-3.1 + dx, 0.05, INNER + 0.36),
        0x111111,
      ),
    )
  // 中间：改装台（钢面工作台 + 显示屏）。
  parts.push(box(2.4, 0.86, 0.72, 0, 0, INNER + 0.42, 0x3a3e44))
  parts.push(box(2.48, 0.05, 0.8, 0, 0.86, INNER + 0.42, 0x9aa0a8))
  parts.push(box(0.7, 0.44, 0.04, 0.6, 0.91, INNER + 0.14, 0x0d0e10))
  // 门外：两块防撞石墩，免得样车被路过的车撞到（也挡住玩家直接冲进店）。
  for (const x of [-HALF + 0.2, HALF - 0.2]) parts.push(box(0.4, 0.5, 0.4, x, 0, FRONT + 0.5, 0x8d8a83))
  return mergeGeometries(parts) as THREE.BufferGeometry
}

/** 一张贴画布矩形的平面：w×h，局部朝 +Z。 */
function quad(w: number, h: number, r: Rect, flipU = false): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h)
  const uv = g.getAttribute('uv') as THREE.BufferAttribute
  for (let i = 0; i < uv.count; i++) {
    const u = flipU ? 1 - uv.getX(i) : uv.getX(i)
    uv.setXY(i, (r.x + u * r.w) / AW, 1 - (r.y + (1 - uv.getY(i)) * r.h) / AH)
  }
  return g
}

function shade(geo: THREE.BufferGeometry, top: number, bottom: number): THREE.BufferGeometry {
  // 顶点色做明暗：靠里的墙脚压暗一点，有纵深。
  const g = geo.index ? geo.toNonIndexed() : geo
  const pos = g.getAttribute('position')
  let lo = Infinity,
    hi = -Infinity
  for (let i = 0; i < pos.count; i++) {
    lo = Math.min(lo, pos.getY(i))
    hi = Math.max(hi, pos.getY(i))
  }
  const col = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const t = hi > lo ? (pos.getY(i) - lo) / (hi - lo) : 1
    const v = bottom + (top - bottom) * t
    col.set([v, v, v], i * 3)
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return g
}

function litGeometry(): THREE.BufferGeometry {
  const inner = W - 0.72
  const parts: THREE.BufferGeometry[] = []
  parts.push(shade(quad(inner, OPEN_H, R_WALL).translate(0, OPEN_H / 2, INNER), 1, 0.8))
  parts.push(
    shade(
      quad(inner, FRONT - INNER, R_CEIL)
        .rotateX(Math.PI / 2)
        .translate(0, OPEN_H - 0.02, (FRONT + INNER) / 2),
      1,
      1,
    ),
  )
  // 地坪：店里 + 门外 1.2 m 的门前坡（同一张，门槛线落在门口）。
  parts.push(
    shade(
      quad(W, FLOOR_LEN, R_FLOOR)
        .rotateX(-Math.PI / 2)
        .translate(0, 0.035, INNER + FLOOR_LEN / 2),
      0.9,
      0.9,
    ),
  )
  // 竖招：挂在右端柱外侧，垂直楼面伸出，两面同图。
  const blade = quad(0.62, 2.0, R_BLADE)
    .rotateY(Math.PI / 2)
    .translate(HALF + 0.24, 3.9, FRONT + 0.55)
  const bladeBack = quad(0.62, 2.0, R_BLADE)
    .rotateY(-Math.PI / 2)
    .translate(HALF + 0.22, 3.9, FRONT + 0.55)
  parts.push(shade(blade, 1, 1), shade(bladeBack, 1, 1))
  return mergeGeometries(parts.map(p => (p.index ? p.toNonIndexed() : p))) as THREE.BufferGeometry
}

// ── 门面 ─────────────────────────────────────────────────────────────────────────────────────────────

export interface ModGarageStorefront {
  /** 每帧：玩家位置（只在显隐切换、量楼面时做事）。 */
  tick(px: number, pz: number): void
  /** 当前门面原点（楼面、店中线、人行道高度）。 */
  frame(): Frame
  /** 改装台的火花 / 镜头反馈；`create` 时没有就建（第一次开改装台才建）。 */
  bench(create?: boolean): BenchFx | undefined
  dispose(): void
}

export function createModGarageStorefront(
  scene: THREE.Scene,
  addCollider?: (spec: ObstacleVolumeSpec) => void,
  groundAt?: (x: number, z: number, refY: number) => number | undefined,
  wallProbe?: WallProbe,
): ModGarageStorefront | undefined {
  const canvas = document.createElement('canvas')
  canvas.width = AW
  canvas.height = AH
  const g = canvas.getContext('2d')
  if (!g) return undefined
  paintAtlas(g)
  const atlas = new THREE.CanvasTexture(canvas)
  atlas.colorSpace = THREE.SRGBColorSpace
  atlas.anisotropy = 4
  const signTex = new THREE.CanvasTexture(paintSign())
  signTex.colorSpace = THREE.SRGBColorSpace
  signTex.anisotropy = 8
  // 亮面略压暗：白天不过曝，夜里像开着灯的店。
  const litMat = new THREE.MeshBasicMaterial({map: atlas, vertexColors: true, color: 0xe4e2dd})
  const signMat = new THREE.MeshBasicMaterial({map: signTex, color: 0xf0eee8})
  const ledMat = new THREE.MeshBasicMaterial({color: 0xfff1cf})
  const shellMat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.68, metalness: 0.12})
  const litGeo = litGeometry()
  const shellGeo = shellGeometry()
  const signGeo = new THREE.PlaneGeometry(W - 0.1, 1.24).translate(0, (BEAM_Y + TOP) / 2 + 0.02, FRONT + 0.12)
  const ledGeo = new THREE.BoxGeometry(W - 0.6, 0.035, 0.035).translate(0, BEAM_Y - 0.03, FRONT + 0.02)

  const root = new THREE.Group()
  root.name = 'mod-garage-storefront'
  const lit = new THREE.Mesh(litGeo, litMat)
  const shell = new THREE.Mesh(shellGeo, shellMat)
  const sign = new THREE.Mesh(signGeo, signMat)
  const led = new THREE.Mesh(ledGeo, ledMat)
  root.add(lit, shell, sign, led)
  // 举升台上的爆改样车（静态车模，车头朝东侧坡板反方向）。
  const demo = vehicleModel('bike', 0, {visual: {...DEMO_BIKE}})
  demo.name = 'mod-garage-demo-bike'
  demo.position.set(4.43, 0.74, LIFT_Z)
  demo.rotation.y = Math.PI / 2
  root.add(demo)
  for (const m of [lit, sign, led]) m.matrixAutoUpdate = false
  root.visible = false
  scene.add(root)

  let origin: Frame = {...FACADE_EST}
  let settled = false
  let placed = false
  let tries = 0

  function apply() {
    root.position.set(origin.x, origin.y, origin.z)
    root.rotation.y = FACADE_YAW
    root.updateMatrixWorld(true)
  }
  apply()

  /** 按当前 origin 贴地、挪触发点和展台；final 时加碰撞体（只加一次）。 */
  function place(final: boolean) {
    const door = facadeToWorld(origin, 0, FRONT + 0.4)
    const y = groundAt?.(door.x, door.z, origin.y + 1)
    if (y !== undefined && Math.abs(y - FACADE_EST.y) < 3) origin.y = y
    apply()
    placed = true
    const shop = getShop(MOD_GARAGE_SHOP_ID)
    if (shop) {
      const trig = facadeToWorld(origin, 0, FRONT + 0.9)
      const stage = facadeToWorld(origin, -1.2, FRONT + 3.4)
      const bay = facadeToWorld(origin, BAY_U, BAY_D)
      updateShopTrigger(MOD_GARAGE_SHOP_ID, {
        triggerPos: [trig.x, origin.y, trig.z],
        cameraRig: {...shop.cameraRig, stagePos: [stage.x, origin.y, stage.z]},
        // 买车和「出街炸街」都把车停这里：门口西侧人行道，车头朝东
        deliveryBay: {x: bay.x, y: origin.y, z: bay.z, yaw: START_YAW},
      })
    }
    if (!final) return
    settled = true
    addCollider?.({
      id: root.name,
      origin: [origin.x, origin.y, origin.z],
      rotationY: FACADE_YAW,
      boxes: [
        // 店身（门洞不开：玩家在门口按键进店）+ 两块石墩。
        {
          minX: -HALF - 0.1,
          maxX: HALF + 0.1,
          minZ: -BACK,
          maxZ: FRONT,
          minY: -0.5,
          maxY: TOP + 0.1,
          label: 'mod-garage',
        },
        {
          minX: -HALF,
          maxX: -HALF + 0.4,
          minZ: FRONT + 0.3,
          maxZ: FRONT + 0.7,
          minY: -0.5,
          maxY: 0.5,
          label: 'mod-garage-bollard',
        },
        {
          minX: HALF - 0.4,
          maxX: HALF,
          minZ: FRONT + 0.3,
          maxZ: FRONT + 0.7,
          minY: -0.5,
          maxY: 0.5,
          label: 'mod-garage-bollard',
        },
      ],
    })
  }

  /** 店两侧各打一条（避开自己的碰撞体），取平均楼面；都没打到返回 undefined。 */
  function measure(): number | undefined {
    const start = FACADE_SETBACK - 5
    const hits: number[] = []
    for (const u of [-HALF - 0.9, HALF + 0.9]) {
      const from = facadeToWorld(FACADE_EST, u, start)
      const hit = wallProbe?.(from.x, FACADE_EST.y + 1.5, from.z, -OUT.x, -OUT.z, 14)
      if (hit && Math.abs(start - hit.distance) < 3) hits.push(start - hit.distance)
    }
    return hits.length ? hits.reduce((a, b) => a + b, 0) / hits.length : undefined
  }

  let benchFx: BenchFx | undefined
  return {
    tick(px, pz) {
      const near = Math.hypot(px - origin.x, pz - origin.z) < SHOW
      if (near !== root.visible) root.visible = near
      if (!near || settled) return
      tries++
      if (tries % 10 !== 1) return
      if (!placed) place(false)
      const wall = measure()
      if (wall !== undefined) {
        const at = facadeToWorld(FACADE_EST, 0, wall)
        origin = {x: at.x, y: origin.y, z: at.z}
        place(true)
      } else if (tries >= 1200 || !wallProbe) place(true)
    },
    frame: () => ({...origin}),
    bench: create => {
      if (create && !benchFx) benchFx = createBenchFx(scene)
      return benchFx
    },
    dispose() {
      benchFx?.dispose()
      benchFx = undefined
      scene.remove(root)
      for (const geo of [litGeo, shellGeo, signGeo, ledGeo]) geo.dispose()
      for (const m of [litMat, signMat, ledMat, shellMat]) m.dispose()
      atlas.dispose()
      signTex.dispose()
    },
  }
}
