/**
 * 七彩溶洞：确定性值噪声（不引 three、不取随机数），洞形、地面起伏、贴图都从这里取。
 * 同一坐标永远给同一个值：网格化、碰撞、着色读到的是同一座洞。
 */

function hash3(x: number, y: number, z: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440670441)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967295
}

function hash2(x: number, y: number): number {
  return hash3(x, y, 1013)
}

const fade = (t: number): number => t * t * (3 - 2 * t)

/** 三维值噪声，返回 [-1, 1] */
export function vnoise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    zi = Math.floor(z)
  const fx = fade(x - xi),
    fy = fade(y - yi),
    fz = fade(z - zi)
  const a = hash3(xi, yi, zi),
    b = hash3(xi + 1, yi, zi),
    c = hash3(xi, yi + 1, zi),
    d = hash3(xi + 1, yi + 1, zi)
  const e = hash3(xi, yi, zi + 1),
    f = hash3(xi + 1, yi, zi + 1),
    g = hash3(xi, yi + 1, zi + 1),
    h = hash3(xi + 1, yi + 1, zi + 1)
  const x1 = a + (b - a) * fx,
    x2 = c + (d - c) * fx,
    x3 = e + (f - e) * fx,
    x4 = g + (h - g) * fx
  const y1 = x1 + (x2 - x1) * fy,
    y2 = x3 + (x4 - x3) * fy
  return (y1 + (y2 - y1) * fz) * 2 - 1
}

/** 二维值噪声，返回 [-1, 1] */
export function vnoise2(x: number, y: number): number {
  const xi = Math.floor(x),
    yi = Math.floor(y)
  const fx = fade(x - xi),
    fy = fade(y - yi)
  const a = hash2(xi, yi),
    b = hash2(xi + 1, yi),
    c = hash2(xi, yi + 1),
    d = hash2(xi + 1, yi + 1)
  const x1 = a + (b - a) * fx,
    x2 = c + (d - c) * fx
  return (x1 + (x2 - x1) * fy) * 2 - 1
}

/** 分形叠加：octaves 层，每层频率 ×2.03、幅度 ×0.5；返回约 [-1, 1] */
export function fbm3(x: number, y: number, z: number, octaves = 3): number {
  let sum = 0,
    amp = 0.5,
    norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += vnoise3(x, y, z) * amp
    norm += amp
    x = x * 2.03 + 17.1
    y = y * 2.03 + 3.7
    z = z * 2.03 + 29.3
    amp *= 0.5
  }
  return sum / norm
}

/** 可复现的伪随机序列（摆放钟乳石、石笋用），种子相同顺序相同 */
export function seq(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
