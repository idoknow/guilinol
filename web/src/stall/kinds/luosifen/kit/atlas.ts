import * as THREE from 'three'
import type {PartOpts, Vec3} from './mesher'

/**
 * 招牌图集：一张画布画全摊的灯箱、价目牌、贴纸，所有贴图面片合成一张几何、一次 draw call。
 * 不加载网络字体，字族走系统中文字体；招牌字形自己画，不搬任何真实商标。
 */
export const FONT_SANS =
  '"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Source Han Sans SC","Microsoft YaHei",sans-serif'
export const FONT_BRUSH = '"STKaiti","Kaiti SC","KaiTi","BiauKai","Songti SC","Noto Serif SC",serif'
export const FONT_SERIF = '"Songti SC","Noto Serif SC","Source Han Serif SC","STSong","SimSun",serif'

export type UvRect = readonly [number, number, number, number]

export interface Atlas {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  texture: THREE.CanvasTexture
  /** 像素矩形 → uv 矩形（u0, v0, u1, v1；v 向上）。 */
  uv(x: number, y: number, w: number, h: number): UvRect
}

export function createAtlas(w: number, h: number): Atlas {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('stall atlas: no 2d context')
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  texture.generateMipmaps = true
  return {
    canvas,
    ctx,
    texture,
    uv: (x, y, rw, rh) => [x / w, 1 - (y + rh) / h, (x + rw) / w, 1 - y / h],
  }
}

/** 字号自动缩到放得下宽度。 */
export function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  size: number,
  font: string,
  weight = '900',
): number {
  let s = size
  for (; s > 8; s -= 2) {
    ctx.font = `${weight} ${s}px ${font}`
    if (ctx.measureText(text).width <= maxW) break
  }
  return s
}

/** 竖直贴图面片（朝 +Z 法线）合批器：保留 uv，颜色固定白色，可带自发光。 */
export class AtlasMesher {
  private parts: THREE.BufferGeometry[] = []
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private e = new THREE.Euler()

  quad(w: number, h: number, uv: UvRect, at: Vec3, opts: PartOpts & {tint?: number} = {}): this {
    const g = new THREE.PlaneGeometry(w, h).toNonIndexed()
    const uvs = g.getAttribute('uv') as THREE.BufferAttribute
    for (let i = 0; i < uvs.count; i++) {
      const u = uvs.getX(i),
        v = uvs.getY(i)
      uvs.setXY(i, uv[0] + (uv[2] - uv[0]) * u, uv[1] + (uv[3] - uv[1]) * v)
    }
    this.e.set(opts.rot?.[0] ?? 0, opts.rot?.[1] ?? 0, opts.rot?.[2] ?? 0)
    this.q.setFromEuler(this.e)
    g.applyMatrix4(opts.matrix ?? this.m.compose(new THREE.Vector3(...at), this.q, new THREE.Vector3(1, 1, 1)))
    const n = g.getAttribute('position').count
    const c = new THREE.Color(opts.tint ?? 0xffffff)
    const col = new Float32Array(n * 3),
      glow = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) {
      col.set([c.r, c.g, c.b], i * 3)
      glow.set([opts.glow?.[0] ?? 0, opts.glow?.[1] ?? 0], i * 2)
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 2))
    this.parts.push(g)
    return this
  }

  build(): THREE.BufferGeometry {
    const out = new THREE.BufferGeometry()
    if (!this.parts.length) return out
    let total = 0
    for (const p of this.parts) total += p.getAttribute('position').count
    const names = ['position', 'normal', 'uv', 'color', 'aGlow'] as const
    const sizes = [3, 3, 2, 3, 2]
    names.forEach((name, k) => {
      const arr = new Float32Array(total * sizes[k])
      let off = 0
      for (const p of this.parts) {
        const a = p.getAttribute(name).array as Float32Array
        arr.set(a, off)
        off += a.length
      }
      out.setAttribute(name, new THREE.BufferAttribute(arr, sizes[k]))
    })
    for (const p of this.parts) p.dispose()
    this.parts = []
    out.computeBoundingSphere()
    return out
  }
}
