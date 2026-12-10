/** 沙盘共用的小工具：种子随机、缓动、补间（由 frame(dt) 推进，不自己起动画循环）。 */
import * as THREE from 'three'

export function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : Math.min(v, b))

/** 取一定存在的值：缺了说明构建逻辑错了，直接抛出 */
export function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`[fujia] 缺少 ${what}`)
  return v
}
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const easeOut = (t: number) => 1 - (1 - t) ** 3
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
export const easeIn = (t: number) => t * t * t
/** 带回弹的出场，s 越大弹得越多 */
export const backOut = (t: number, s = 1.7) => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2

/** 二维值噪声 + 分形，地形和顶点色抖动用 */
function hash(x: number, y: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return h - Math.floor(h)
}
export function noise(x: number, y: number): number {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    fx = x - ix,
    fy = y - iy
  const ux = fx * fx * (3 - 2 * fx),
    uy = fy * fy * (3 - 2 * fy)
  const a = hash(ix, iy),
    b = hash(ix + 1, iy),
    c = hash(ix, iy + 1),
    d = hash(ix + 1, iy + 1)
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy) * 2 - 1
}
export function fbm(x: number, y: number, oct = 4): number {
  let v = 0,
    a = 0.5,
    f = 1
  for (let i = 0; i < oct; i++) {
    v += a * noise(x * f, y * f)
    f *= 2.03
    a *= 0.5
  }
  return v
}

interface Tween {
  t: number
  ms: number
  fn: (k: number) => void
  done: () => void
  delay: number
}

/** 补间表：add 返回 Promise，动画播完 resolve；tick 每帧推进。 */
export class Tweens {
  private list: Tween[] = []
  speed = 1
  add(ms: number, fn: (k: number) => void, delay = 0): Promise<void> {
    return new Promise(done => {
      if (ms <= 0 && delay <= 0) {
        fn(1)
        done()
        return
      }
      this.list.push({t: 0, ms: Math.max(1, ms), fn, done, delay})
    })
  }
  wait(ms: number): Promise<void> {
    return this.add(ms, () => {})
  }
  tick(dt: number): void {
    const step = dt * 1000 * this.speed
    for (let i = this.list.length - 1; i >= 0; i--) {
      const w = this.list[i]
      if (w.delay > 0) {
        w.delay -= step
        if (w.delay > 0) continue
        w.t = -w.delay
        w.delay = 0
      } else w.t += step
      const k = Math.min(1, w.t / w.ms)
      w.fn(k)
      if (k >= 1) {
        this.list.splice(i, 1)
        w.done()
      }
    }
  }
  get busy(): number {
    return this.list.length
  }
  clear(): void {
    const l = this.list
    this.list = []
    for (const w of l) {
      w.fn(1)
      w.done()
    }
  }
}

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
export const col = (hex: string | number) => new THREE.Color(hex)

/** 把 BufferGeometry 的所有顶点刷成一个颜色（合并几何前用） */
export function paint(g: THREE.BufferGeometry, c: THREE.Color | string): THREE.BufferGeometry {
  const color = typeof c === 'string' ? new THREE.Color(c) : c
  const n = g.attributes.position.count,
    a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    a[i * 3] = color.r
    a[i * 3 + 1] = color.g
    a[i * 3 + 2] = color.b
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3))
  return g
}

/** 几何体合并：只保留 position / normal / color（缺的补上），去掉 index */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const ps: number[] = [],
    ns: number[] = [],
    cs: number[] = []
  for (const p0 of parts) {
    const p = p0.index ? p0.toNonIndexed() : p0
    if (!p.attributes.normal) p.computeVertexNormals()
    const pos = p.attributes.position,
      nor = p.attributes.normal,
      c = p.attributes.color
    for (let i = 0; i < pos.count; i++) {
      ps.push(pos.getX(i), pos.getY(i), pos.getZ(i))
      ns.push(nor.getX(i), nor.getY(i), nor.getZ(i))
      if (c) cs.push(c.getX(i), c.getY(i), c.getZ(i))
      else cs.push(1, 1, 1)
    }
    if (p !== p0) p.dispose()
    p0.dispose()
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(ns, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3))
  return g
}

/** 统一回收：场景里建的东西都登记到这里，dispose 时一次放掉 */
export class Bin {
  private items = new Set<{dispose(): void}>()
  add<T extends {dispose(): void}>(x: T): T {
    this.items.add(x)
    return x
  }
  dispose(): void {
    for (const x of this.items) x.dispose()
    this.items.clear()
  }
}
