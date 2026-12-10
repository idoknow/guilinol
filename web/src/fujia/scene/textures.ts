/** 程序化贴图：石板刻字图集、大漆桌面、卡面、朱印旗、粒子精灵。全部 canvas 生成，不下载素材。 */
import * as THREE from 'three'
import type {TileDef} from '../contract'
import {must, rng} from './util'

export const SERIF = '"Noto Serif SC", "Songti SC", "STSong", "SimSun", serif'

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, must(c.getContext('2d'), '2d canvas')]
}

function tex(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c)
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** 石板面：青灰石、细颗粒、刻字（阴刻：暗字 + 下沿一道高光） */
export const ATLAS_COLS = 4,
  ATLAS_ROWS = 8,
  CELL_W = 512,
  CELL_H = 320

export function tileAtlas(tiles: readonly TileDef[]): THREE.CanvasTexture {
  const [c, g] = canvas(CELL_W * ATLAS_COLS, CELL_H * ATLAS_ROWS)
  const r = rng(11)
  tiles.forEach((t, i) => {
    const x0 = (i % ATLAS_COLS) * CELL_W,
      y0 = Math.floor(i / ATLAS_COLS) * CELL_H
    const corner = t.kind === 'start' || t.kind === 'corner'
    const water = !!t.water
    g.fillStyle = water ? '#b99a62' : corner ? '#8f8a7c' : '#9a978b'
    g.fillRect(x0, y0, CELL_W, CELL_H)
    // 石纹 / 竹纹
    if (water) {
      for (let k = 0; k < 9; k++) {
        const y = y0 + (k * CELL_H) / 9
        g.fillStyle = k % 2 ? 'rgba(90,60,20,.18)' : 'rgba(255,240,200,.12)'
        g.fillRect(x0, y, CELL_W, CELL_H / 9 - 3)
        g.fillStyle = 'rgba(60,40,10,.35)'
        g.fillRect(x0, y + CELL_H / 9 - 3, CELL_W, 3)
      }
    } else {
      for (let k = 0; k < 900; k++) {
        const v = r()
        g.fillStyle = v < 0.5 ? `rgba(40,44,40,${0.05 + r() * 0.08})` : `rgba(255,255,245,${0.04 + r() * 0.07})`
        g.fillRect(x0 + r() * CELL_W, y0 + r() * CELL_H, 1 + r() * 3, 1 + r() * 3)
      }
    }
    // 边框：内衬一道细线
    g.strokeStyle = water ? 'rgba(60,35,10,.55)' : 'rgba(40,40,36,.45)'
    g.lineWidth = 4
    g.strokeRect(x0 + 16, y0 + 16, CELL_W - 32, CELL_H - 32)
    // 刻字
    const name = t.name
    const size = name.length > 4 ? 64 : name.length > 3 ? 78 : corner ? 96 : 92
    g.font = `700 ${size}px ${SERIF}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    const cx = x0 + CELL_W / 2,
      cy = y0 + CELL_H / 2 - (t.price ? 16 : 0)
    g.fillStyle = 'rgba(255,250,235,.45)'
    g.fillText(name, cx, cy + 3)
    g.fillStyle = water ? '#3a230b' : '#2a2b27'
    g.fillText(name, cx, cy)
    if (t.price) {
      g.font = `600 38px ${SERIF}`
      g.fillStyle = water ? 'rgba(58,35,11,.75)' : 'rgba(42,43,39,.7)'
      g.fillText(String(t.price), cx, y0 + CELL_H - 50)
    }
  })
  return tex(c)
}

export function atlasUV(i: number): [number, number, number, number] {
  const col = i % ATLAS_COLS,
    row = Math.floor(i / ATLAS_COLS)
  const u0 = col / ATLAS_COLS,
    u1 = (col + 1) / ATLAS_COLS
  const v1 = 1 - row / ATLAS_ROWS,
    v0 = 1 - (row + 1) / ATLAS_ROWS
  return [u0, v0, u1, v1]
}

/** 大漆木桌：深红黑漆，木纹透出，细小高光颗粒 */
export function lacquer(): THREE.CanvasTexture {
  const [c, g] = canvas(1024, 1024)
  const r = rng(3)
  g.fillStyle = '#2a0f0b'
  g.fillRect(0, 0, 1024, 1024)
  for (let i = 0; i < 160; i++) {
    const y = r() * 1024,
      a = 0.03 + r() * 0.06
    g.strokeStyle = r() < 0.5 ? `rgba(120,40,24,${a})` : `rgba(10,3,2,${a * 1.5})`
    g.lineWidth = 1 + r() * 6
    g.beginPath()
    g.moveTo(0, y)
    for (let x = 0; x <= 1024; x += 64) g.lineTo(x, y + Math.sin(x * 0.006 + i) * 10 + (r() - 0.5) * 4)
    g.stroke()
  }
  const t = tex(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(3, 3)
  return t
}

/** 柔光圆点精灵（粒子、萤火、灯晕） */
export function softDot(): THREE.CanvasTexture {
  const [c, g] = canvas(64, 64)
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grd.addColorStop(0, 'rgba(255,255,255,1)')
  grd.addColorStop(0.35, 'rgba(255,255,255,.55)')
  grd.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grd
  g.fillRect(0, 0, 64, 64)
  return tex(c, false)
}

/** 雾团精灵：边缘蓬松的大团 */
export function mistPuff(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256)
  const r = rng(5)
  for (let i = 0; i < 40; i++) {
    const x = 128 + (r() - 0.5) * 110,
      y = 128 + (r() - 0.5) * 70,
      rad = 30 + r() * 60
    const grd = g.createRadialGradient(x, y, 0, x, y, rad)
    grd.addColorStop(0, 'rgba(255,255,255,.16)')
    grd.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grd
    g.fillRect(0, 0, 256, 256)
  }
  return tex(c, false)
}

/** 桂花瓣：四瓣小花 */
export function petal(): THREE.CanvasTexture {
  const [c, g] = canvas(64, 64)
  g.translate(32, 32)
  for (let k = 0; k < 4; k++) {
    g.rotate(Math.PI / 2)
    g.fillStyle = 'rgba(255,255,255,1)'
    g.beginPath()
    g.ellipse(0, -11, 7, 12, 0, 0, Math.PI * 2)
    g.fill()
  }
  return tex(c, false)
}

/** 朱印旗面：朱砂底，白字座位名首字，残边 */
export function sealFlag(char: string, color: string): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256)
  g.fillStyle = color
  g.fillRect(0, 0, 256, 256)
  g.strokeStyle = 'rgba(255,245,225,.9)'
  g.lineWidth = 12
  g.strokeRect(26, 26, 204, 204)
  g.font = `700 150px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = 'rgba(255,245,225,.95)'
  g.fillText(char, 128, 136)
  // 残边：随机擦掉一些
  const r = rng(char.charCodeAt(0))
  g.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 60; i++) {
    g.beginPath()
    g.arc(r() * 256, r() < 0.5 ? r() * 20 : 256 - r() * 20, 2 + r() * 6, 0, Math.PI * 2)
    g.fill()
  }
  return tex(c)
}

/** 建筑窗格自发光：暖窗随机亮 */
export function windowsMap(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256)
  const r = rng(9)
  g.fillStyle = '#000'
  g.fillRect(0, 0, 256, 256)
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      if (r() < 0.45) continue
      const v = 150 + r() * 105
      g.fillStyle = `rgb(${v},${v * 0.72},${v * 0.38})`
      g.fillRect(x * 32 + 9, y * 32 + 8, 14, 16)
    }
  const t = tex(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

/** 地标牌匾：黑漆底、金边金字，宽随字数 */
export function plaqueTex(name: string): {map: THREE.CanvasTexture; aspect: number} {
  const n = [...name].length
  const W = 140 + n * 112,
    H = 176
  const [c, g] = canvas(W, H)
  g.fillStyle = '#231812'
  g.fillRect(0, 0, W, H)
  g.strokeStyle = '#d9b36a'
  g.lineWidth = 10
  g.strokeRect(14, 14, W - 28, H - 28)
  g.lineWidth = 3
  g.strokeRect(30, 30, W - 60, H - 60)
  g.font = `700 104px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = '#ecc97e'
  g.fillText(name, W / 2, H / 2 + 6, W - 90)
  return {map: tex(c), aspect: W / H}
}
