// 飞牌大牌、悬浮铜环两件独立网格（three 侧）：
// - 大牌：正反两片，正面 UV 每次换牌改到图集的那一格；图集是画布手绘（8 张牌面 + 1 张牌背），Node 无 document 时用空白纹理。
// - 铜环：横躺的细圆环，腰在环里亮金、出环发暗红。
// 各 1 DC，只在各自那一幕显示。
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, Texture,
  TorusGeometry,
} from 'three'
import { FACE_COUNT, bigCard, faceRank, faceRed, faceSuit } from './act-card.ts'

/** 图集：5 列 × 2 行，前 8 格牌面，第 9 格牌背。 */
const COLS = 5
const ROWS = 2
const BACK = FACE_COUNT

function cellUV(i: number): [number, number, number, number] {
  const c = i % COLS, r = Math.floor(i / COLS)
  // 画布 y 向下、UV v 向上（每格牌面四周内缩 2 像素，格边透明，alphaTest 裁成圆角）
  const u0 = c / COLS, u1 = (c + 1) / COLS
  const v1 = 1 - r / ROWS, v0 = 1 - (r + 1) / ROWS
  return [u0, v0, u1, v1]
}

/** 花色路径（中心 0,0，高约 2 个单位）。 */
function suitPath(g: CanvasRenderingContext2D, suit: number) {
  g.beginPath()
  if (suit === 0) {
    // ♥
    g.moveTo(0, 0.95)
    g.bezierCurveTo(-1.2, 0.1, -1.05, -1.0, -0.5, -1.0)
    g.bezierCurveTo(-0.18, -1.0, 0, -0.75, 0, -0.5)
    g.bezierCurveTo(0, -0.75, 0.18, -1.0, 0.5, -1.0)
    g.bezierCurveTo(1.05, -1.0, 1.2, 0.1, 0, 0.95)
  } else if (suit === 1) {
    // ♦
    g.moveTo(0, -1.05)
    g.quadraticCurveTo(0.4, -0.4, 0.78, 0)
    g.quadraticCurveTo(0.4, 0.4, 0, 1.05)
    g.quadraticCurveTo(-0.4, 0.4, -0.78, 0)
    g.quadraticCurveTo(-0.4, -0.4, 0, -1.05)
  } else if (suit === 2) {
    // ♠
    g.moveTo(0, -1.0)
    g.bezierCurveTo(-1.2, -0.15, -1.05, 0.75, -0.48, 0.75)
    g.bezierCurveTo(-0.2, 0.75, -0.05, 0.55, -0.02, 0.4)
    g.lineTo(-0.3, 1.0)
    g.lineTo(0.3, 1.0)
    g.lineTo(0.02, 0.4)
    g.bezierCurveTo(0.05, 0.55, 0.2, 0.75, 0.48, 0.75)
    g.bezierCurveTo(1.05, 0.75, 1.2, -0.15, 0, -1.0)
  } else {
    // ♣
    g.arc(0, -0.5, 0.42, 0, Math.PI * 2)
    g.moveTo(-0.08, 0.12)
    g.arc(-0.48, 0.12, 0.4, 0, Math.PI * 2)
    g.moveTo(0.88, 0.12)
    g.arc(0.48, 0.12, 0.4, 0, Math.PI * 2)
    g.moveTo(-0.07, 0.1)
    g.lineTo(-0.3, 1.0)
    g.lineTo(0.3, 1.0)
    g.lineTo(0.07, 0.1)
  }
  g.closePath()
  g.fill()
}

function drawAtlas(cellW: number): Texture {
  if (typeof document === 'undefined') return new Texture()
  const cellH = Math.round(cellW * (bigCard.h / bigCard.w))
  const cv = document.createElement('canvas')
  cv.width = cellW * COLS
  cv.height = cellH * ROWS
  const g = cv.getContext('2d')
  if (!g) return new Texture()
  const R = cellW * 0.07
  const round = (x: number, y: number, w: number, h: number, r: number) => {
    g.beginPath()
    g.moveTo(x + r, y)
    g.arcTo(x + w, y, x + w, y + h, r)
    g.arcTo(x + w, y + h, x, y + h, r)
    g.arcTo(x, y + h, x, y, r)
    g.arcTo(x, y, x + w, y, r)
    g.closePath()
  }
  for (let i = 0; i <= BACK; i++) {
    const x0 = (i % COLS) * cellW, y0 = Math.floor(i / COLS) * cellH
    g.save()
    g.translate(x0, y0)
    if (i === BACK) {
      // 牌背：酒红底 + 黄铜细框 + 斜格菱纹 + 正中星月圆章
      g.fillStyle = '#6e1626'
      round(2, 2, cellW - 4, cellH - 4, R)
      g.fill()
      g.strokeStyle = '#d9ad5c'
      g.lineWidth = cellW * 0.018
      round(cellW * 0.08, cellW * 0.08, cellW * 0.84, cellH - cellW * 0.16, R * 0.6)
      g.stroke()
      g.save()
      round(cellW * 0.1, cellW * 0.1, cellW * 0.8, cellH - cellW * 0.2, R * 0.5)
      g.clip()
      g.strokeStyle = 'rgba(217,173,92,0.35)'
      g.lineWidth = cellW * 0.008
      const step = cellW * 0.12
      for (let d = -cellH; d < cellW + cellH; d += step) {
        g.beginPath()
        g.moveTo(d, 0)
        g.lineTo(d + cellH, cellH)
        g.moveTo(d, cellH)
        g.lineTo(d + cellH, 0)
        g.stroke()
      }
      g.restore()
      g.fillStyle = '#d9ad5c'
      g.beginPath()
      g.arc(cellW / 2, cellH / 2, cellW * 0.2, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = '#6e1626'
      g.beginPath()
      g.arc(cellW / 2, cellH / 2, cellW * 0.17, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = '#f2e4c6'
      g.beginPath()
      g.arc(cellW / 2 - cellW * 0.03, cellH / 2, cellW * 0.12, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = '#6e1626'
      g.beginPath()
      g.arc(cellW / 2 + cellW * 0.02, cellH / 2 - cellW * 0.02, cellW * 0.1, 0, Math.PI * 2)
      g.fill()
    } else {
      // 牌面：象牙底 + 两角点数花色 + 正中大花色（K 加一顶小王冠）
      const red = faceRed(i)
      const ink = red ? '#c23a4c' : '#1d1a2b'
      g.fillStyle = '#f6eedb'
      round(2, 2, cellW - 4, cellH - 4, R)
      g.fill()
      g.strokeStyle = '#d9ad5c'
      g.lineWidth = cellW * 0.012
      round(cellW * 0.05, cellW * 0.05, cellW * 0.9, cellH - cellW * 0.1, R * 0.7)
      g.stroke()
      g.fillStyle = ink
      g.font = `800 ${Math.round(cellW * 0.2)}px Georgia, "Times New Roman", serif`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      const rank = faceRank(i)
      for (const flip of [false, true]) {
        g.save()
        if (flip) {
          g.translate(cellW, cellH)
          g.rotate(Math.PI)
        }
        g.fillText(rank, cellW * 0.16, cellW * 0.2)
        g.save()
        g.translate(cellW * 0.16, cellW * 0.4)
        g.scale(cellW * 0.065, cellW * 0.065)
        suitPath(g, faceSuit(i))
        g.restore()
        g.restore()
      }
      g.save()
      g.translate(cellW / 2, cellH / 2 + (rank === 'K' ? cellW * 0.06 : 0))
      const big = rank === 'A' ? 0.22 : 0.17
      g.scale(cellW * big, cellW * big)
      suitPath(g, faceSuit(i))
      g.restore()
      if (rank === 'K') {
        // 小王冠：三尖 + 底带
        const cx = cellW / 2, cy = cellH / 2 - cellW * 0.26, w = cellW * 0.32, h = cellW * 0.14
        g.fillStyle = '#d9ad5c'
        g.beginPath()
        g.moveTo(cx - w / 2, cy + h / 2)
        g.lineTo(cx - w / 2, cy - h / 2)
        g.lineTo(cx - w / 4, cy)
        g.lineTo(cx, cy - h / 2 - h * 0.25)
        g.lineTo(cx + w / 4, cy)
        g.lineTo(cx + w / 2, cy - h / 2)
        g.lineTo(cx + w / 2, cy + h / 2)
        g.closePath()
        g.fill()
      }
    }
    g.restore()
  }
  const tex = new CanvasTexture(cv)
  tex.colorSpace = SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** 大牌：正面一片（UV 可换）+ 背面一片（固定牌背），原点在牌心、正面朝 +z。setFace(-1) = 正面也画牌背。 */
export function createCardMesh(tier: 'desktop' | 'mobile') {
  const front = new PlaneGeometry(bigCard.w, bigCard.h)
  const back = new PlaneGeometry(bigCard.w, bigCard.h)
  back.rotateY(Math.PI)
  const pos = new Float32Array(8 * 3), nor = new Float32Array(8 * 3), uv = new Float32Array(8 * 2)
  pos.set(front.getAttribute('position').array as Float32Array, 0)
  pos.set(back.getAttribute('position').array as Float32Array, 12)
  nor.set(front.getAttribute('normal').array as Float32Array, 0)
  nor.set(back.getAttribute('normal').array as Float32Array, 12)
  const idx = [0, 2, 1, 2, 3, 1, 4, 6, 5, 6, 7, 5]
  front.dispose()
  back.dispose()
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(pos, 3))
  geometry.setAttribute('normal', new BufferAttribute(nor, 3))
  const uvAttr = new BufferAttribute(uv, 2)
  geometry.setAttribute('uv', uvAttr)
  geometry.setIndex(idx)
  // PlaneGeometry 顶点序：左上、右上、左下、右下
  const setCell = (o: number, cell: number) => {
    const [u0, v0, u1, v1] = cellUV(cell)
    uv.set([u0, v1, u1, v1, u0, v0, u1, v0], o)
  }
  setCell(8, BACK)
  setCell(0, BACK)
  const map = drawAtlas(tier === 'desktop' ? 180 : 112)
  const material = new MeshBasicMaterial({ map, color: new Color(0.86, 0.84, 0.8), alphaTest: 0.5 })
  const mesh = new Mesh(geometry, material)
  mesh.name = 'west.castle:card'
  mesh.frustumCulled = false
  mesh.visible = false
  let face = -2
  return {
    mesh,
    setFace(f: number) {
      if (f === face) return
      face = f
      setCell(0, f < 0 ? BACK : f)
      uvAttr.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      map.dispose()
    },
  }
}

/** 悬浮铜环：横躺圆环（腰在环里亮金、出环暗红）。 */
export function createHoopMesh(tier: 'desktop' | 'mobile') {
  const geometry = new TorusGeometry(0.36, 0.022, tier === 'desktop' ? 6 : 5, tier === 'desktop' ? 32 : 20)
  geometry.rotateX(Math.PI / 2)
  const on = new Color(0xf4cf6a)
  const off = new Color(0x9a3040)
  const material = new MeshBasicMaterial({ color: off.clone(), side: DoubleSide })
  const mesh = new Mesh(geometry, material)
  mesh.name = 'west.castle:hoop'
  mesh.frustumCulled = false
  mesh.visible = false
  let lit: boolean | null = null
  return {
    mesh,
    setInside(v: boolean) {
      if (v === lit) return
      lit = v
      material.color.copy(v ? on : off)
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
