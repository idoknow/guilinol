/** 金龍寨室内的几何小工具：刷顶点色、按图集分区改 UV、合并、画布贴图。 */
import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

export type Rect = {x: number; y: number; w: number; h: number}

const tmp = new THREE.Color()

/** 整块几何刷一个顶点色（sRGB 十六进制），可带上下渐变：bottom 给了就从底到顶插值 */
export function paint(geo: THREE.BufferGeometry, hex: number, bottom?: number, shade = 0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo
  if (g !== geo) geo.dispose()
  const pos = g.getAttribute('position')
  const n = pos.count
  const col = new Float32Array(n * 3)
  g.computeBoundingBox()
  const bb = g.boundingBox as THREE.Box3
  const h = Math.max(1e-4, bb.max.y - bb.min.y)
  const top = new THREE.Color().setHex(hex, THREE.SRGBColorSpace)
  const bot = new THREE.Color().setHex(bottom ?? hex, THREE.SRGBColorSpace)
  for (let i = 0; i < n; i++) {
    const k = (pos.getY(i) - bb.min.y) / h
    tmp.copy(bot).lerp(top, k)
    // 每个三角面一点点明暗抖动：大块平面不至于像塑料
    const j = 1 + shade * (((Math.floor(i / 3) * 7919) % 97) / 97 - 0.5) // rng:visual
    col[i * 3] = tmp.r * j
    col[i * 3 + 1] = tmp.g * j
    col[i * 3 + 2] = tmp.b * j
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  g.deleteAttribute('uv')
  g.deleteAttribute('normal')
  g.computeVertexNormals()
  return g
}

/** 只留 position / normal / color，合并时属性对得上 */
function slim(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const k of Object.keys(g.attributes))
    if (k !== 'position' && k !== 'normal' && k !== 'color' && k !== 'uv') g.deleteAttribute(k)
  return g
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const slimmed = parts.map(p => slim(p.index ? p.toNonIndexed() : p))
  const out = mergeGeometries(slimmed, false)
  for (const p of parts) p.dispose()
  for (const p of slimmed) p.dispose()
  if (!out) throw new Error('youcha: merge failed')
  return out
}

/** 一个盒子：宽高深、中心、可绕 Y 转、顶点色 */
export function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  opts: {rotY?: number; rotX?: number; rotZ?: number; bottom?: number; shade?: number} = {},
): THREE.BufferGeometry {
  const g = paint(new THREE.BoxGeometry(w, h, d), hex, opts.bottom, opts.shade ?? 0.06)
  if (opts.rotX) g.rotateX(opts.rotX)
  if (opts.rotZ) g.rotateZ(opts.rotZ)
  if (opts.rotY) g.rotateY(opts.rotY)
  return g.translate(x, y, z)
}

export function cyl(
  rt: number,
  rb: number,
  h: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  seg = 12,
  opts: {bottom?: number; open?: boolean; rotX?: number; rotZ?: number; rotY?: number} = {},
): THREE.BufferGeometry {
  const g = paint(new THREE.CylinderGeometry(rt, rb, h, seg, 1, !!opts.open), hex, opts.bottom, 0.04)
  if (opts.rotX) g.rotateX(opts.rotX)
  if (opts.rotZ) g.rotateZ(opts.rotZ)
  if (opts.rotY) g.rotateY(opts.rotY)
  return g.translate(x, y, z)
}

/** 车床旋出来的碗、锅、坛子：pts 是 [半径, 高] */
export function lathe(pts: [number, number][], hex: number, seg = 24, bottom?: number): THREE.BufferGeometry {
  return paint(
    new THREE.LatheGeometry(
      pts.map(([r, y]) => new THREE.Vector2(r, y)),
      seg,
    ),
    hex,
    bottom,
    0.02,
  )
}

/** 平面按图集分区取 UV（图集左上为原点，像素） */
export function atlasPlane(r: Rect, w: number, h: number, size: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h)
  const uv = g.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i)
    uv.setXY(i, (r.x + u * r.w) / size, 1 - (r.y + (1 - v) * r.h) / size)
  }
  return g
}

/** 给贴图网格补一个白色顶点色，好和别的贴图片合并 */
export function white(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.getAttribute('position').count
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3))
  return g
}

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  if (!g) throw new Error('youcha: no 2d context')
  return [c, g]
}

export function texture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c)
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** 可复现的伪随机（画布纹理用，免得每次进店纹理都变） */
export function hashRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif'
export const SANS = '"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif'

export const ease = {
  out: (k: number) => 1 - (1 - k) ** 3,
  in: (k: number) => k * k * k,
  inOut: (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2),
  back: (k: number) => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2,
}
