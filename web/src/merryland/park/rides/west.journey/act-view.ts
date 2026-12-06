/**
 * 梦幻旅程 V2 暗乘五幕的幕灯网格（three）：一个叠加发光网格（MeshBasic + 加色混合，不写深度，不受雾）——
 * 光池 / 墙面晕光 / 晶簇 / 星河 / 车头灯光柱 / 宝箱金光全是顶点色三角（扇形中心亮、外沿 0），叠在场景上就是「被照亮」，不加实时光源、不开后处理。
 *
 * - 顶点建在占地局部，首次乘 site 定死；只有星河旋臂的星点逐帧绕银心转（重算那一小段位置）。
 * - 每个顶点记一个通道：0…4 = 五幕（亮度 = ActLights.level），5 = 宝箱金光（亮度 = 盖子进度）；逐帧颜色 = 底色 × 通道亮度，没变就不上传。
 * - 只在玩家进馆时显示（和拖挂车厢同一套互斥显示）；移动档每幕只留 1–2 个光点。
 */
import * as THREE from 'three'
import { ACTS, CHEST } from './acts.ts'

type V3 = readonly [number, number, number]

/** 通道：五幕 + 宝箱金光。 */
export const CH_CHEST = ACTS.length
const NCH = ACTS.length + 1

const MINE = 0
const CANYON = 1
const STARS = 2
const TRAIN = 3
const GOLD = 4

const col = (hex: number, k = 1) => new THREE.Color(hex).multiplyScalar(k)
const BLACK = new THREE.Color(0, 0, 0)

class Buf {
  readonly pos: number[] = []
  readonly col: number[] = []
  readonly ch: number[] = []
  get n(): number {
    return this.ch.length
  }
  v(p: V3, c: THREE.Color, ch: number): void {
    this.pos.push(p[0], p[1], p[2])
    this.col.push(c.r, c.g, c.b)
    this.ch.push(ch)
  }
  tri(a: V3, ca: THREE.Color, b: V3, cb: THREE.Color, c: V3, cc: THREE.Color, ch: number): void {
    this.v(a, ca, ch)
    this.v(b, cb, ch)
    this.v(c, cc, ch)
  }
  quad(a: V3, b: V3, c: V3, d: V3, ca: THREE.Color, cb: THREE.Color, cc: THREE.Color, cd: THREE.Color, ch: number): void {
    this.tri(a, ca, b, cb, c, cc, ch)
    this.tri(a, ca, c, cc, d, cd, ch)
  }
  /** 椭圆扇（中心 c 色 → 外沿 rim 色）：平面由 u / v 两个单位轴张成。 */
  fan(o: V3, u: V3, v: V3, ru: number, rv: number, seg: number, c: THREE.Color, ch: number, rim: THREE.Color = BLACK): void {
    const at = (i: number): V3 => {
      const a = (i / seg) * Math.PI * 2
      const cu = Math.cos(a) * ru
      const sv = Math.sin(a) * rv
      return [o[0] + u[0] * cu + v[0] * sv, o[1] + u[1] * cu + v[1] * sv, o[2] + u[2] * cu + v[2] * sv]
    }
    for (let i = 0; i < seg; i++) this.tri(o, c, at(i), rim, at(i + 1), rim, ch)
  }
  /** 地面光池（y 抬 3 cm）。 */
  pool(x: number, z: number, ru: number, rv: number, c: THREE.Color, ch: number, seg = 10, y = 0.03): void {
    this.fan([x, y, z], [1, 0, 0], [0, 0, 1], ru, rv, seg, c, ch)
  }
  /** 竖直晕光（法线沿 x 或 z 轴）。 */
  halo(x: number, y: number, z: number, axis: 'x' | 'z', ru: number, rv: number, c: THREE.Color, ch: number, seg = 10): void {
    this.fan([x, y, z], axis === 'x' ? [0, 0, 1] : [1, 0, 0], [0, 1, 0], ru, rv, seg, c, ch)
  }
  /** 晶体：四棱锥（底在 y，尖朝 tilt 方向斜），底暗尖亮。 */
  crystal(x: number, y: number, z: number, r: number, h: number, lean: number, yaw: number, c: THREE.Color, ch: number): void {
    const tip: V3 = [x + Math.sin(yaw) * lean, y + h, z + Math.cos(yaw) * lean]
    const base = (i: number): V3 => [x + Math.cos(yaw + (i * Math.PI) / 2) * r, y, z + Math.sin(yaw + (i * Math.PI) / 2) * r]
    const dim = c.clone().multiplyScalar(0.35)
    for (let i = 0; i < 4; i++) this.tri(base(i), dim, base(i + 1), dim, tip, c, ch)
  }
  /** 星点：菱形（两三角），平面由 u / v 张成。 */
  star(o: V3, u: V3, v: V3, s: number, c: THREE.Color, ch: number): void {
    const p = (a: number, b: number): V3 => [o[0] + u[0] * a + v[0] * b, o[1] + u[1] * a + v[1] * b, o[2] + u[2] * a + v[2] * b]
    this.quad(p(-s, 0), p(0, -s), p(s, 0), p(0, s), c, c, c, c, ch)
  }
}

/** 小 PRNG（固定种子：星点 / 晶簇每次一样）。 */
function rand(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 银心（东墙内面，法线 −x）与旋臂。 */
const GAL = { x: 11.96, y: 3.0, z: -0.6 }

export interface ActView {
  readonly mesh: THREE.Mesh | null
  readonly tri: number
  /** 通道亮度（0…4 幕、5 宝箱）。 */
  setLevels(levels: ArrayLike<number>, chest: number): void
  /** 星河旋臂转角（弧度）。 */
  spin(angle: number): void
  /** site = 占地 → 园区（首次 / 换片区时定死静态段）。 */
  place(site: THREE.Matrix4): void
  flush(): void
  dispose(): void
}

export function createActView(mobile: boolean): ActView {
  const B = new Buf()
  const R = rand(644)
  const cyan = (k: number) => col(ACTS[MINE].color, k)
  const orange = (k: number) => col(ACTS[CANYON].color, k)
  const violet = (k: number) => col(ACTS[STARS].color, k)
  const warm = (k: number) => col(ACTS[TRAIN].color, k)
  const gold = (k: number) => col(ACTS[GOLD].color, k)

  // ── ① 荧光矿洞（A 道 z 2.4 西行，北墙 z 3.6）：北墙根 + 岩墙顶的荧光晶簇，脚下青色光池、墙上晕光；矿灯下暖光池 ──
  const clusters: V3[] = mobile
    ? [[-5.6, 0, 3.32], [-1.2, 1.0, 1.2]]
    : [[-8.8, 0, 3.32], [-5.9, 0, 3.36], [-3.1, 0, 3.32], [-0.3, 0, 3.36], [2.8, 0, 3.3], [-6.2, 1.0, 1.2], [-1.4, 1.0, 1.2]]
  for (const [x, y, z] of clusters) {
    const n = mobile ? 2 : 3
    for (let i = 0; i < n; i++) {
      const yaw = R() * Math.PI * 2
      const h = 0.32 + R() * 0.4
      B.crystal(x + (R() - 0.5) * 0.36, y, z + (R() - 0.5) * 0.16, 0.06 + R() * 0.06, h, 0.06 + R() * 0.1, yaw, cyan(0.9), MINE)
    }
    if (y < 0.5) {
      B.pool(x, z - 0.4, 1.0, 0.7, cyan(0.42), MINE, mobile ? 8 : 10)
      if (!mobile) B.halo(x, 0.7, 3.57, 'z', 1.1, 0.9, cyan(0.3), MINE, 8)
    } else B.halo(x, 1.35, 1.36, 'z', 0.7, 0.5, cyan(0.32), MINE, 8)
  }
  // 车道底色：A 道一长条青光（停站 / 回站都在这）
  B.pool(-1.5, 2.4, 9.5, 0.9, cyan(0.12), MINE, mobile ? 10 : 14)
  if (!mobile) for (const x of [-7, -4.5, -2]) B.pool(x, 2.4, 0.9, 0.8, col(0xffb050, 0.3), MINE, 8)

  // ── ② 奇幻峡谷（B 道西半 z 0 东行）：石笋背后橙色逆光（剪影）、脚下橙光池、头顶一片「晚霞」 ──
  const spires: V3[] = mobile ? [[-3.0, 0, 1.2]] : [[-6.8, 0, -1.2], [-3.0, 0, 1.2], [0.0, 0, -1.2]]
  for (const [x, , z] of spires) {
    B.halo(x + 0.45, 1.5, z, 'x', 1.1, 1.7, orange(0.55), CANYON, mobile ? 8 : 12)
    B.pool(x - 0.3, z * 0.55, 1.0, 0.75, orange(0.38), CANYON, mobile ? 8 : 10)
  }
  B.fan([-4.5, 5.55, 0], [1, 0, 0], [0, 0, 1], 6.2, 3.2, mobile ? 10 : 16, orange(0.22), CANYON)
  B.pool(-4.5, 0, 5.6, 0.85, orange(0.1), CANYON, mobile ? 10 : 12)

  // ── ③ 星河漩涡（B 道东半 + 东 U 弯）：东墙迎面一团旋转星河（银心 + 两条旋臂）+ 东半顶棚散星，脚下冷紫光池 ──
  const wallU: V3 = [0, 0, 1]
  const wallV: V3 = [0, 1, 0]
  B.fan([GAL.x, GAL.y, GAL.z], wallU, wallV, 2.7, 1.9, mobile ? 10 : 16, violet(0.3), STARS)
  B.fan([GAL.x - 0.01, GAL.y, GAL.z], wallU, wallV, 0.75, 0.6, mobile ? 8 : 12, col(0xeef0ff, 0.85), STARS)
  const armA = B.n
  const nArm = mobile ? 10 : 30
  const armBase: [number, number, number][] = []
  for (let i = 0; i < nArm; i++) {
    const arm = i % 2
    const k = Math.floor(i / 2) / (nArm / 2)
    const th = arm * Math.PI + k * Math.PI * 2.2 + (R() - 0.5) * 0.25
    const r = 0.45 + k * 2.0 + (R() - 0.5) * 0.18
    const s = 0.045 + R() * 0.05 + (1 - k) * 0.03
    const c = R() < 0.35 ? col(0x00d2d3, 0.9) : R() < 0.5 ? col(0xffffff, 0.95) : violet(1.0)
    armBase.push([th, r * 1.0, r * 0.72])
    B.star([GAL.x - 0.02, GAL.y, GAL.z], wallU, wallV, s, c, STARS)
  }
  const armB = B.n
  const ceilStars = mobile ? 6 : 26
  for (let i = 0; i < ceilStars; i++) {
    const x = 1.2 + R() * 10.5
    const z = -5.2 + R() * 8.6
    const c = R() < 0.3 ? col(0x00d2d3, 0.8) : R() < 0.6 ? col(0xffffff, 0.85) : violet(0.9)
    B.star([x, 5.57, z], [1, 0, 0], [0, 0, 1], 0.04 + R() * 0.05, c, STARS)
  }
  if (!mobile) {
    for (let i = 0; i < 10; i++) {
      const z = -5.2 + R() * 8.6
      const y = 0.9 + R() * 4.4
      if (Math.hypot((z - GAL.z) / 2.7, (y - GAL.y) / 1.9) < 1.05) continue
      B.star([GAL.x - 0.02, y, z], wallU, wallV, 0.035 + R() * 0.04, col(0xffffff, 0.8), STARS)
    }
    for (const x of [3.0, 6.5]) B.pool(x, 0, 1.6, 0.8, violet(0.2), STARS, 10)
  } else B.pool(5.0, 0, 2.6, 0.8, violet(0.18), STARS, 8)

  // ── ④ 蒸汽火车（C 道 z −2.4 西行，迎面西墙火车头）：大灯灯面 + 晕光 + 地上一道光柱、炉膛橙光、西墙暖光 ──
  const HL: V3 = [-11.57, 2.3, -2.4]
  B.fan(HL, [0, 0, 1], [0, 1, 0], 0.15, 0.15, 10, col(0xfffbe8, 1.0), TRAIN, col(0xfff0c0, 0.9))
  B.fan([HL[0] + 0.02, HL[1], HL[2]], [0, 0, 1], [0, 1, 0], 1.0, 0.85, mobile ? 10 : 14, warm(0.55), TRAIN)
  {
    // 光柱：从车头脚下往东铺到 x −2.8，近亮远灭、越远越宽（贴地 4 cm）
    const y = 0.04
    const x0 = -11.3
    const x1 = -6.8
    const x2 = -2.8
    const z = -2.4
    const n0 = warm(0.42)
    const n1 = warm(0.16)
    B.quad([x0, y, z - 0.45], [x1, y, z - 0.95], [x1, y, z + 0.95], [x0, y, z + 0.45], n0, n1, n1, n0, TRAIN)
    B.quad([x1, y, z - 0.95], [x2, y, z - 1.05], [x2, y, z + 1.05], [x1, y, z + 0.95], n1, BLACK, BLACK, n1, TRAIN)
  }
  B.halo(-11.5, 0.55, -2.4, 'x', 0.7, 0.4, orange(0.5), TRAIN, 8)
  if (!mobile) B.fan([-12.55, 1.9, -2.4], [0, 0, 1], [0, 1, 0], 2.6, 1.9, 14, warm(0.24), TRAIN)
  B.pool(-6.5, -2.4, 4.5, 0.8, warm(0.08), TRAIN, mobile ? 8 : 12)

  // ── ⑤ 黄金归途（D 道 z −4.6 东行）：金堆背后金色晕光 + 闪点、脚下金光池、南墙暖光；宝箱金光（通道 5，跟盖子） ──
  const piles = mobile ? [1] : [-1, 2, 5]
  for (const x of piles) {
    B.halo(x, 1.35, -3.82, 'z', 0.85, 0.6, gold(0.5), GOLD, mobile ? 8 : 12)
    B.pool(x, -4.4, 1.1, 0.7, gold(0.3), GOLD, mobile ? 8 : 10)
    if (!mobile) {
      B.halo(x, 1.1, -5.55, 'z', 1.7, 1.1, gold(0.08), GOLD, 14)
      for (let i = 0; i < 2; i++) {
        const sx = x + (R() - 0.5) * 0.6
        const sy = 1.35 + R() * 0.35
        B.star([sx, sy, -3.85], [1, 0, 0], [0, 1, 0], 0.07, col(0xfff4d0, 0.95), GOLD)
        B.star([sx, sy, -3.85], [0.7071, 0.7071, 0], [-0.7071, 0.7071, 0], 0.035, col(0xfff4d0, 0.6), GOLD)
      }
    }
  }
  B.pool(0.2, -4.6, 9.6, 0.75, gold(0.1), GOLD, mobile ? 10 : 14)
  {
    // 宝箱金光：箱口一片 + 往上两片交叉的光柱 + 朝车道的晕光
    const [cx, cy, cz] = CHEST.at
    const top = cy + 0.5
    B.fan([cx, top, cz], [Math.cos(CHEST.ry), 0, -Math.sin(CHEST.ry)], [Math.sin(CHEST.ry), 0, Math.cos(CHEST.ry)], 0.4, 0.24, 8, col(0xfff0c0, 1.0), CH_CHEST)
    const g0 = gold(0.6)
    for (const [ux, uz] of [[1, 0], [0, 1]] as const) {
      B.quad([cx - ux * 0.32, top, cz - uz * 0.32], [cx - ux * 0.55, top + 1.6, cz - uz * 0.55], [cx + ux * 0.55, top + 1.6, cz + uz * 0.55], [cx + ux * 0.32, top, cz + uz * 0.32], g0, BLACK, BLACK, g0, CH_CHEST)
    }
    B.halo(cx, top - 0.1, cz - 0.45, 'z', 1.0, 0.7, gold(0.45), CH_CHEST, mobile ? 8 : 12)
    B.pool(cx - 0.4, -4.4, 1.3, 0.8, gold(0.35), CH_CHEST, mobile ? 8 : 10)
  }

  const n = B.n
  if (!n) {
    return { mesh: null, tri: 0, setLevels() {}, spin() {}, place() {}, flush() {}, dispose() {} }
  }
  const pos = new Float32Array(B.pos)
  const base = new Float32Array(B.col)
  const ch = Uint8Array.from(B.ch)
  const g = new THREE.BufferGeometry()
  const P = new THREE.BufferAttribute(pos.slice(), 3)
  const C = new THREE.BufferAttribute(new Float32Array(n * 3), 3)
  P.setUsage(THREE.DynamicDrawUsage)
  C.setUsage(THREE.DynamicDrawUsage)
  g.setAttribute('position', P)
  g.setAttribute('color', C)
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
  })
  mat.name = 'west.journey-acts'
  const mesh = new THREE.Mesh(g, mat)
  mesh.name = 'west.journey-acts'
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.visible = false
  mesh.renderOrder = 2
  mesh.onAfterRender = () => {
    fullPending = false
  }

  const gain = new Float32Array(NCH).fill(-1)
  let dirty = false
  let site: THREE.Matrix4 | null = null
  let spinA = 0
  /** 待上传：2 = 整条位置（首次定位），1 = 只旋臂那段。 */
  let posUp = 0
  /** 整条位置已请求但还没画过一次（渲染门控跳帧时不能被下一帧的旋臂局部范围盖掉）。 */
  let fullPending = false
  const v = new THREE.Vector3()

  const writeArm = () => {
    if (!site) return
    const a = P.array as Float32Array
    const c = Math.cos(spinA)
    const s = Math.sin(spinA)
    for (let i = 0; i < nArm; i++) {
      const [th, ru, rv] = armBase[i]
      // 星点中心绕银心转（压扁椭圆盘：先还原成圆转，再压回去），星形本身不转
      const u0 = Math.cos(th) * ru
      const w0 = (Math.sin(th) * rv) / 0.72
      const dz = u0 * c - w0 * s
      const dy = (u0 * s + w0 * c) * 0.72
      for (let j = 0; j < 6; j++) {
        const o = armA + i * 6 + j
        v.fromArray(pos, o * 3)
        v.z += dz
        v.y += dy
        v.applyMatrix4(site).toArray(a, o * 3)
      }
    }
    posUp = Math.max(posUp, 1)
  }

  return {
    mesh,
    tri: Math.round(n / 3),
    setLevels(levels, chest) {
      for (let i = 0; i < NCH; i++) {
        const k = i < ACTS.length ? levels[i] : chest
        if (Math.abs(k - gain[i]) > 1e-3) {
          gain[i] = k
          dirty = true
        }
      }
    },
    spin(angle) {
      if (Math.abs(angle - spinA) < 1e-3) return
      spinA = angle
      writeArm()
    },
    place(m) {
      if (site === m) return
      site = m
      const a = P.array as Float32Array
      for (let o = 0; o < n; o++) v.fromArray(pos, o * 3).applyMatrix4(m).toArray(a, o * 3)
      writeArm()
      posUp = 2
      fullPending = true
    },
    flush() {
      if (posUp) {
        P.clearUpdateRanges()
        if (posUp === 1 && !fullPending) P.addUpdateRange(armA * 3, (armB - armA) * 3)
        P.needsUpdate = true
        posUp = 0
      }
      if (!dirty) return
      dirty = false
      const a = C.array as Float32Array
      for (let o = 0; o < n; o++) {
        const k = Math.max(0, gain[ch[o]])
        a[o * 3] = base[o * 3] * k
        a[o * 3 + 1] = base[o * 3 + 1] * k
        a[o * 3 + 2] = base[o * 3 + 2] * k
      }
      C.clearUpdateRanges()
      C.needsUpdate = true
    },
    dispose() {
      g.dispose()
      mat.dispose()
    },
  }
}
