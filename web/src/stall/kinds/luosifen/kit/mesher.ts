import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

/**
 * C 路摊种（螺蛳粉 / 烧烤）共用的程序化建模器：一组零件合成一张顶点色几何，一次 draw call。
 *
 * 每个零件带两样顶点属性：
 *  - color：线性空间颜色（setHex 按 sRGB 写入），叠 ±4% 的确定性明度抖动，免得像塑料；
 *  - aGlow：(白天自发光, 夜里追加)，摊位开着时才亮（灯箱、灯泡、炭火都靠它）。
 * 几何统一转成非索引三角形，丢掉 uv（需要贴图的零件走招牌图集那张材质）。
 */
export type Vec3 = readonly [number, number, number]

export interface PartOpts {
  /** 白天 / 夜间自发光强度（乘本色），默认不发光。 */
  glow?: readonly [number, number]
  /** 绕 X、Y、Z 的欧拉角（弧度）。 */
  rot?: Vec3
  scale?: Vec3
  /** 关掉明度抖动（灯泡、灯箱这种要纯色的）。 */
  flat?: boolean
  /** 直接给变换，忽略 at / rot / scale。 */
  matrix?: THREE.Matrix4
  /** 几何自带 color / aGlow（另一个 Mesher 的成品）时原样保留，color 参数忽略。 */
  keepColor?: boolean
}

const tmpColor = new THREE.Color()
const tmpEuler = new THREE.Euler()
const tmpQuat = new THREE.Quaternion()
const tmpMat = new THREE.Matrix4()
const tmpPos = new THREE.Vector3()
const tmpScale = new THREE.Vector3()

/** 确定性 0..1 哈希（不用全局随机，录制回放不受影响）。 */
export function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

export class Mesher {
  private parts: THREE.BufferGeometry[] = []
  private seed = 1

  /** 加一个零件；geo 归 Mesher 所有（合并后释放）。 */
  add(geo: THREE.BufferGeometry, color: number, at: Vec3 = [0, 0, 0], opts: PartOpts = {}): this {
    const g = geo.index ? geo.toNonIndexed() : geo
    if (g !== geo) geo.dispose()
    g.deleteAttribute('uv')
    g.deleteAttribute('uv1')
    if (opts.matrix) g.applyMatrix4(opts.matrix)
    else {
      tmpEuler.set(opts.rot?.[0] ?? 0, opts.rot?.[1] ?? 0, opts.rot?.[2] ?? 0)
      tmpQuat.setFromEuler(tmpEuler)
      tmpScale.set(opts.scale?.[0] ?? 1, opts.scale?.[1] ?? 1, opts.scale?.[2] ?? 1)
      tmpPos.set(at[0], at[1], at[2])
      g.applyMatrix4(tmpMat.compose(tmpPos, tmpQuat, tmpScale))
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals()
    if (opts.keepColor && g.getAttribute('color') && g.getAttribute('aGlow')) {
      this.parts.push(g)
      return this
    }
    const n = g.getAttribute('position').count
    const col = new Float32Array(n * 3)
    const glow = new Float32Array(n * 2)
    tmpColor.setHex(color)
    const seed = this.seed++
    for (let i = 0; i < n; i += 3) {
      // 每个三角形一个抖动值：平直着色下像一块块手工面
      const k = opts.flat ? 1 : 0.96 + hash01(seed * 131 + i) * 0.08
      for (let v = i; v < Math.min(n, i + 3); v++) {
        col[v * 3] = tmpColor.r * k
        col[v * 3 + 1] = tmpColor.g * k
        col[v * 3 + 2] = tmpColor.b * k
        glow[v * 2] = opts.glow?.[0] ?? 0
        glow[v * 2 + 1] = opts.glow?.[1] ?? 0
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 2))
    this.parts.push(g)
    return this
  }

  /** 中心在 at 的长方体。 */
  box(w: number, h: number, d: number, color: number, at: Vec3, opts?: PartOpts): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, at, opts)
  }

  /** 底面中心在 at 的长方体（摆在台面上的东西用它，少算一半高度）。 */
  boxOn(w: number, h: number, d: number, color: number, at: Vec3, opts?: PartOpts): this {
    return this.add(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), color, at, opts)
  }

  /** 竖直圆柱，底面中心在 at。 */
  cyl(
    rTop: number,
    rBot: number,
    h: number,
    color: number,
    at: Vec3,
    seg = 12,
    opts?: PartOpts & {open?: boolean},
  ): this {
    return this.add(
      new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, opts?.open ?? false).translate(0, h / 2, 0),
      color,
      at,
      opts,
    )
  }

  /** 两点之间的圆杆（立柱、铁签、横梁）。 */
  rod(a: Vec3, b: Vec3, r: number, color: number, seg = 6, opts?: PartOpts): this {
    const va = new THREE.Vector3(...a),
      vb = new THREE.Vector3(...b)
    const len = va.distanceTo(vb)
    const g = new THREE.CylinderGeometry(r, r, len, seg, 1, false)
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize())
    const m = new THREE.Matrix4().compose(va.clone().add(vb).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1))
    return this.add(g, color, [0, 0, 0], {...opts, matrix: m})
  }

  /** 回转体（锅、碗、汤桶）：profile 是 [半径, 高] 折线，自下而上。 */
  lathe(profile: readonly (readonly [number, number])[], color: number, at: Vec3, seg = 14, opts?: PartOpts): this {
    const pts = profile.map(([r, y]) => new THREE.Vector2(r, y))
    return this.add(new THREE.LatheGeometry(pts, seg), color, at, opts)
  }

  /** 水平圆片（汤面、炭面、碗里的粉），中心在 at。 */
  disc(r: number, color: number, at: Vec3, seg = 14, opts?: PartOpts): this {
    return this.add(new THREE.CircleGeometry(r, seg).rotateX(-Math.PI / 2), color, at, opts)
  }

  /** 球（灯泡、花生、丸子），中心在 at。 */
  ball(r: number, color: number, at: Vec3, detail = 0, opts?: PartOpts): this {
    return this.add(new THREE.IcosahedronGeometry(r, detail), color, at, opts)
  }

  get count(): number {
    return this.parts.length
  }

  /** 合并成一张几何；Mesher 清空可复用。 */
  build(): THREE.BufferGeometry {
    const merged = this.parts.length ? mergeGeometries(this.parts, false) : new THREE.BufferGeometry()
    for (const p of this.parts) p.dispose()
    this.parts = []
    if (!merged) throw new Error('stall mesher: merge failed (attribute mismatch)')
    merged.computeBoundingSphere()
    merged.computeBoundingBox()
    return merged
  }
}
