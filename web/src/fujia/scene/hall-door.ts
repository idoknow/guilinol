/**
 * 大厅南门的两扇格扇门：上半格心糊纸、屋里的灯透出来，下半裙板朱漆描金，门边一只铜环。
 * 开场时镜头在门外廊下，两扇门向屋里推开，镜头穿门进屋（index.ts 的 hall()）。
 * 一张贴图两扇共用，右扇横向翻 UV，铜环都在开口那边；格心纸面走自发光，门关着时从廊下看是亮的。
 */
import * as THREE from 'three'
import {HALL_K as K} from './board'
import type {Bin} from './util'

/** 一扇门：宽、高、厚（米）。门洞 2.6 × 3.4 m，两扇各留 1 cm 缝 */
const LW = 1.29,
  LH = 3.38,
  LT = 0.07
/** 推开的角度：过一点直角，靠向墙里 */
const SWING = 1.72
const TW = 256,
  TH = 672

const LATTICE = [18, 22, 238, 372] as const

function paintLeaf(g: CanvasRenderingContext2D): void {
  const lac = g.createLinearGradient(0, 0, TW, 0)
  lac.addColorStop(0, '#4d120b')
  lac.addColorStop(0.5, '#741c11')
  lac.addColorStop(1, '#4d120b')
  g.fillStyle = lac
  g.fillRect(0, 0, TW, TH)
  // 格心：纸面，往下略暗
  const [x0, y0, x1, y1] = LATTICE
  const paper = g.createLinearGradient(0, y0, 0, y1)
  paper.addColorStop(0, '#f6dfae')
  paper.addColorStop(1, '#e2b679')
  g.fillStyle = paper
  g.fillRect(x0, y0, x1 - x0, y1 - y0)
  bars(g, '#36200f')
  g.strokeStyle = '#2a170b'
  g.lineWidth = 6
  g.strokeRect(x0 + 3, y0 + 3, x1 - x0 - 6, y1 - y0 - 6)
  g.strokeStyle = '#c69a4c'
  g.lineWidth = 2
  g.strokeRect(x0 - 3, y0 - 3, x1 - x0 + 6, y1 - y0 + 6)
  // 绦环板、裙板：深一号的朱漆，描金线
  panel(g, 392, 446, false)
  panel(g, 466, 636, true)
  g.fillStyle = 'rgba(20,6,3,.35)'
  g.fillRect(0, 636, TW, TH - 636)
  // 铜环（铺首）：开口那边，离地约 1.4 m
  g.fillStyle = '#7a5a26'
  g.beginPath()
  g.arc(214, 402, 9, 0, Math.PI * 2)
  g.fill()
  g.strokeStyle = '#d6ae5c'
  g.lineWidth = 4
  g.beginPath()
  g.arc(214, 418, 13, 0, Math.PI * 2)
  g.stroke()
}

/** 格心的木棂：竖 6 格、横 9 格，交叉处留个小方 */
function bars(g: CanvasRenderingContext2D, color: string): void {
  const [x0, y0, x1, y1] = LATTICE
  g.fillStyle = color
  for (let i = 1; i < 6; i++) g.fillRect(x0 + ((x1 - x0) * i) / 6 - 2.5, y0, 5, y1 - y0)
  for (let j = 1; j < 9; j++) g.fillRect(x0, y0 + ((y1 - y0) * j) / 9 - 2.5, x1 - x0, 5)
  for (let i = 1; i < 6; i++)
    for (let j = 1; j < 9; j++) g.fillRect(x0 + ((x1 - x0) * i) / 6 - 5, y0 + ((y1 - y0) * j) / 9 - 5, 10, 10)
}

function panel(g: CanvasRenderingContext2D, top: number, bottom: number, big: boolean): void {
  g.fillStyle = '#56130c'
  g.fillRect(26, top, TW - 52, bottom - top)
  g.strokeStyle = '#c69a4c'
  g.lineWidth = 2
  g.strokeRect(33, top + 7, TW - 66, bottom - top - 14)
  const cx = TW / 2,
    cy = (top + bottom) / 2
  if (big) {
    g.strokeRect(40, top + 14, TW - 80, bottom - top - 28)
    g.lineWidth = 3
    g.beginPath()
    g.arc(cx, cy, 30, 0, Math.PI * 2)
    g.stroke()
    g.lineWidth = 2
    g.beginPath()
    g.arc(cx, cy, 16, 0, Math.PI * 2)
    g.stroke()
  } else {
    g.beginPath()
    g.moveTo(cx, cy - 12)
    g.lineTo(cx + 18, cy)
    g.lineTo(cx, cy + 12)
    g.lineTo(cx - 18, cy)
    g.closePath()
    g.stroke()
  }
}

/** 自发光：只有格心纸面亮，木棂是黑的 */
function paintGlow(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#000'
  g.fillRect(0, 0, TW, TH)
  const [x0, y0, x1, y1] = LATTICE
  const lamp = g.createRadialGradient((x0 + x1) / 2, y1 - 40, 10, (x0 + x1) / 2, y1 - 40, 360)
  lamp.addColorStop(0, '#fff')
  lamp.addColorStop(1, '#a8a8a8')
  g.fillStyle = lamp
  g.fillRect(x0 + 6, y0 + 6, x1 - x0 - 12, y1 - y0 - 12)
  bars(g, '#000')
}

function canvasTex(paint: (g: CanvasRenderingContext2D) => void, srgb: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = TW
  c.height = TH
  const g = c.getContext('2d')
  if (g) paint(g)
  const t = new THREE.CanvasTexture(c)
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

export interface HallDoors {
  group: THREE.Group
  /** 0 关着，1 推开 */
  open(k: number): void
  /** 跟大厅一起渐暗 */
  dim(k: number): void
}

/** z：门在墙里的位置（米）；y0：地面高度（场景单位） */
export function buildHallDoors(bin: Bin, y0: number, z: number): HallDoors {
  const group = new THREE.Group()
  group.name = 'hall-doors'
  const map = bin.add(canvasTex(paintLeaf, true))
  const glow = bin.add(canvasTex(paintGlow, false))
  const mat = bin.add(
    new THREE.MeshStandardMaterial({
      map,
      emissiveMap: glow,
      emissive: 0xffc98a,
      emissiveIntensity: 0.9,
      roughness: 0.55,
      metalness: 0.04,
    }),
  )
  const leaves = [-1, 1].map(side => {
    // 门轴在门洞两边；左扇往 +x 伸，右扇往 −x 伸，右扇贴图翻过来
    const geo = bin.add(new THREE.BoxGeometry(LW * K, LH * K, LT * K).translate((-side * LW * K) / 2, (LH * K) / 2, 0))
    if (side > 0) {
      const uv = geo.getAttribute('uv')
      for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i))
    }
    const leaf = new THREE.Mesh(geo, mat)
    leaf.position.set(side * 1.3 * K, y0, z * K)
    leaf.receiveShadow = true
    leaf.name = side < 0 ? 'hall-door-l' : 'hall-door-r'
    group.add(leaf)
    return leaf
  })
  const base = mat.emissiveIntensity
  return {
    group,
    open(k) {
      // 左扇正转、右扇反转：开口那边都朝屋里（−z）
      leaves[0].rotation.y = k * SWING
      leaves[1].rotation.y = -k * SWING
    },
    dim(k) {
      mat.color.setScalar(1 - k)
      mat.emissiveIntensity = base * (1 - k)
    },
  }
}
