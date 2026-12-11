/**
 * 票根照片冲印调色（12-09 v2，2D Canvas 像素一次过，就地改）：
 * 暖调胶片曲线（黑位微抬、高光柔肩、S 曲线）、分离色调（高光暖 / 阴影微青）、饱和略提、椭圆暗角、2 px 细颗粒，
 * 再叠一层高光暖晕（halation：高光阈值 → 缩小模糊 → 滤色叠回）。种子固定，同一张照片结果可复现。
 * 2.25× 照片（2952×1791）桌面约 60 ms；失败（画布读不回）原样返回 false，票根照常出。
 */

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** 三通道曲线（0..255 → 0..255）。 */
export function filmCurves(): {r: Uint8ClampedArray; g: Uint8ClampedArray; b: Uint8ClampedArray} {
  const r = new Uint8ClampedArray(256)
  const g = new Uint8ClampedArray(256)
  const b = new Uint8ClampedArray(256)
  for (let i = 0; i < 256; i++) {
    const x = i / 255
    const s = 0.6 * x + 0.4 * smooth(0, 1, x)
    const y = 0.025 + 0.955 * s
    const hi = smooth(0.42, 1, x)
    const lo = 1 - smooth(0, 0.42, x)
    r[i] = Math.round((y + 0.03 * hi - 0.006 * lo) * 255)
    g[i] = Math.round((y + 0.01 * hi + 0.004 * lo) * 255)
    b[i] = Math.round((y - 0.04 * hi + 0.022 * lo) * 255)
  }
  return {r, g, b}
}

function lcg(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 高光暖晕层：缩到 1/12 取高光、两轮缩放模糊，返回小画布（调用方放大滤色叠回）。 */
function halation(src: HTMLCanvasElement): HTMLCanvasElement | null {
  const sw = Math.max(16, Math.round(src.width / 12))
  const sh = Math.max(16, Math.round(src.height / 12))
  const a = document.createElement('canvas')
  a.width = sw
  a.height = sh
  const c = a.getContext('2d')
  if (!c) return null
  c.imageSmoothingQuality = 'high'
  c.drawImage(src, 0, 0, sw, sh)
  const img = c.getImageData(0, 0, sw, sh)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i]! * 54 + d[i + 1]! * 183 + d[i + 2]! * 19) >> 8
    const k = Math.min(1, Math.max(0, (l - 178) / 70))
    d[i] = 255 * k
    d[i + 1] = 150 * k
    d[i + 2] = 80 * k
  }
  c.putImageData(img, 0, 0)
  // 缩放模糊：1/4 → 回原尺寸，两轮
  const b = document.createElement('canvas')
  b.width = Math.max(4, sw >> 2)
  b.height = Math.max(4, sh >> 2)
  const bc = b.getContext('2d')
  if (bc) {
    bc.imageSmoothingQuality = 'high'
    for (let k = 0; k < 2; k++) {
      bc.clearRect(0, 0, b.width, b.height)
      bc.drawImage(a, 0, 0, b.width, b.height)
      c.clearRect(0, 0, sw, sh)
      c.drawImage(b, 0, 0, sw, sh)
    }
  }
  b.width = 0
  b.height = 0
  return a
}

export function filmGrade(canvas: HTMLCanvasElement, seed = 1): boolean {
  const w = canvas.width
  const h = canvas.height
  const ctx = canvas.getContext('2d')
  if (!ctx || w < 4 || h < 4) return false
  let glow: HTMLCanvasElement | null = null
  try {
    glow = halation(canvas)
    const img = ctx.getImageData(0, 0, w, h)
    const d = img.data
    const {r: LR, g: LG, b: LB} = filmCurves()
    // 暗角：椭圆半径 → 压暗系数（逐行 / 逐列预算平方）
    const vx = new Float32Array(w)
    const vy = new Float32Array(h)
    for (let x = 0; x < w; x++) vx[x] = ((x + 0.5) / w - 0.5) ** 2 * 4
    for (let y = 0; y < h; y++) vy[y] = ((y + 0.5) / h - 0.5) ** 2 * 4
    // 颗粒：128² 噪声块，2 px 一粒
    const N = 128
    const noise = new Int8Array(N * N)
    const rnd = lcg(seed * 2654435761)
    for (let i = 0; i < noise.length; i++) noise[i] = Math.round((rnd() + rnd() - 1) * 9)
    const SAT = 1.06
    for (let y = 0; y < h; y++) {
      const ry = vy[y]!
      const ny = ((y >> 1) % N) * N
      let i = y * w * 4
      for (let x = 0; x < w; x++, i += 4) {
        let r = d[i]!
        let g = d[i + 1]!
        let b = d[i + 2]!
        const l = (r * 54 + g * 183 + b * 19) >> 8
        // 提饱和会越出 0..255：钳回再查曲线表
        r = Math.min(255, Math.max(0, l + (r - l) * SAT))
        g = Math.min(255, Math.max(0, l + (g - l) * SAT))
        b = Math.min(255, Math.max(0, l + (b - l) * SAT))
        const rr = vx[x]! + ry
        const v = rr > 0.3 ? 1 - 0.3 * smooth(0.3, 2, rr) : 1
        const n = noise[ny + ((x >> 1) % N)]! * (1 - Math.abs(l - 128) / 180)
        d[i] = LR[r | 0]! * v + n
        d[i + 1] = LG[g | 0]! * v + n
        d[i + 2] = LB[b | 0]! * v + n
      }
    }
    ctx.putImageData(img, 0, 0)
    if (glow) {
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      ctx.globalAlpha = 0.32
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(glow, 0, 0, w, h)
      ctx.restore()
    }
    return true
  } catch {
    return false
  } finally {
    if (glow) {
      glow.width = 0
      glow.height = 0
    }
  }
}
