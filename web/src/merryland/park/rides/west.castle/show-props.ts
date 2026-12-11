// 魔术城堡演出道具与活体人形的几何（three 侧，不含时间轴）：
// - buildProps：五顶礼帽 + 五枚帽位金圈 + 白鸽（身 + 两翅）+ 大变活人丝绒幕与幕杆，一个动态合批网格，每帧按件 CPU 变换写回；
// - magicianWithProps / liveFigure：魔术师底稿加礼帽面具魔杖、可每帧摆肢的人形网格。
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Euler, Matrix4, Mesh, Quaternion, RingGeometry, Vector3 } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { figureGeometry, figureRest, swingLimbs, type FigureRest } from '../../life/glol-bake.ts'
import { LIMB_NONE } from '../../life/guest-codes.ts'
import { MAX_HATS } from './act-dove.ts'
import { CLOTH } from './act-vanish.ts'
import { drape, topHat } from './hall.ts'
import type { Figure } from './magician.ts'
import { hatSize } from './stage.ts'

export const felt = 0x1e1a24
export const wine = 0x992638
export const ivory = 0xf2e4c6
export const brass = 0xdba65b
/** 大变活人的幕：藏青丝绒（台背是酒红大幕，同色就看不见幕）。 */
export const velvet = 0x23376b
const dove = 0xf4f1ea
const dove2 = 0xe6e1d6
const beak = 0xe0953a
const eye = 0x1a1418
const foot = 0xd98a8a

export interface Piece {
  readonly start: number
  readonly end: number
}

/**
 * 魔术师底稿 + 高礼帽 / 歌剧半面具 / 燕尾服前襟（挂 0 号肢，随躯干）+ 指挥棒（挂举杖手臂码、关节点取该臂枢轴）：
 * swingLimbs 摆臂时魔杖与手精确同动、礼帽不飘。
 */
export function magicianWithProps(fig: Figure): { rest: FigureRest; wandArm: number } {
  const base = fig.rest ?? figureRest(fig.geometry)
  const hb = new Bucket()
  const hk = new Kit(hb)
  const [cx, cy, cz] = fig.crown
  hk.cyl(felt, 0.17, 0.17, 0.014, 10, cx, cy - 0.065, cz)
  hk.cyl(felt, 0.1, 0.108, 0.19, 10, cx, cy - 0.045, cz)
  // 帽箍离帽身 ≥ 5 mm（原 0.104 与外扩帽身只差 1–3 mm，远看抢深度闪）。
  hk.cyl(wine, 0.107, 0.107, 0.035, 10, cx, cy - 0.03, cz, 0, 0, 0, true)
  if (fig.face) {
    const [fx, fy, fz] = fig.face
    const mz = fz + 0.085
    hk.ball(felt, 0.052, fx, fy + 0.006, mz, 8, 5, 0.62, 1, 0.5)
    const ca = Math.cos(0.35), sa = Math.sin(0.35)
    for (const s of [-1, 1]) {
      const rz = s * 0.35
      const wx = fx + s * 0.052, wy = fy + 0.018
      hk.box(felt, 0.088, 0.038, 0.013, wx, wy, mz + 0.004, 0, 0, rz)
      hk.box(felt, 0.036, 0.018, 0.012, wx + s * 0.056 * ca, wy + 0.056 * sa, mz + 0.004, 0, 0, s * 0.62)
      hk.box(brass, 0.09, 0.005, 0.014, wx - Math.sin(rz) * 0.021, wy + Math.cos(rz) * 0.021, mz + 0.005, 0, 0, rz)
    }
  }
  if (fig.chest) {
    const [tx, ty, tz] = fig.chest
    const bz = tz + 0.095
    hk.box(ivory, 0.1, 0.17, 0.018, tx, ty - 0.03, bz)
    hk.box(felt, 0.03, 0.16, 0.02, tx - 0.055, ty - 0.02, bz + 0.004, 0, 0, 0.28)
    hk.box(felt, 0.03, 0.16, 0.02, tx + 0.055, ty - 0.02, bz + 0.004, 0, 0, -0.28)
    hk.box(wine, 0.045, 0.028, 0.02, tx - 0.026, ty + 0.055, bz + 0.012, 0, 0, 0.35)
    hk.box(wine, 0.045, 0.028, 0.02, tx + 0.026, ty + 0.055, bz + 0.012, 0, 0, -0.35)
    hk.box(wine, 0.018, 0.022, 0.024, tx, ty + 0.055, bz + 0.014)
    for (let b = 0; b < 3; b++) hk.ball(brass, 0.009, tx, ty - 0.055 - b * 0.038, bz + 0.012, 6, 4)
  }
  const hatG = hb.build()!
  const wb = new Bucket()
  const wk = new Kit(wb)
  const grip = new Vector3(...fig.grip), tip = new Vector3(...fig.tip)
  const pt = (u: number) => grip.clone().lerp(tip, u)
  wk.beam(brass, pt(-0.02), pt(0.04), 0.015)
  wk.beam(felt, pt(0.04), pt(0.68), 0.012)
  wk.beam(brass, pt(0.66), pt(0.71), 0.015)
  wk.beam(ivory, pt(0.7), pt(1), 0.013)
  const wandG = wb.build()!

  const parts = [hatG, wandG]
  const n = base.n + parts.reduce((s, g) => s + g.getAttribute('position').count, 0)
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3)
  pos.set(base.pos)
  nor.set(base.nor)
  col.set(base.col)
  let o = base.n
  let wandStart = o
  for (const g of parts) {
    if (g === wandG) wandStart = o
    const p = g.getAttribute('position'), q = g.getAttribute('normal'), c = g.getAttribute('color')
    for (let i = 0; i < p.count; i++, o++) {
      pos[o * 3] = p.getX(i); pos[o * 3 + 1] = p.getY(i); pos[o * 3 + 2] = p.getZ(i)
      nor[o * 3] = q.getX(i); nor[o * 3 + 1] = q.getY(i); nor[o * 3 + 2] = q.getZ(i)
      col[o * 3] = c.getX(i); col[o * 3 + 1] = c.getY(i); col[o * 3 + 2] = c.getZ(i)
    }
  }
  const limb = new Float32Array(n * 4)
  for (let i = 0; i < base.n; i++) {
    const code = base.limb[i]
    if (code === LIMB_NONE) continue
    limb[i * 4] = base.pivots[code * 3]
    limb[i * 4 + 1] = base.pivots[code * 3 + 1]
    limb[i * 4 + 2] = base.pivots[code * 3 + 2]
    limb[i * 4 + 3] = code * 10
  }
  let wandArm = fig.wandArm ?? LIMB_NONE
  if (wandArm !== LIMB_NONE && Number.isNaN(base.pivots[wandArm * 3])) wandArm = LIMB_NONE
  if (wandArm !== LIMB_NONE) {
    const px = base.pivots[wandArm * 3], py = base.pivots[wandArm * 3 + 1], pz = base.pivots[wandArm * 3 + 2]
    for (let i = wandStart; i < n; i++) {
      limb[i * 4] = px; limb[i * 4 + 1] = py; limb[i * 4 + 2] = pz; limb[i * 4 + 3] = wandArm * 10
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  g.setAttribute('normal', new BufferAttribute(nor, 3))
  g.setAttribute('color', new BufferAttribute(col, 3))
  g.setAttribute('aLimb', new BufferAttribute(limb, 4))
  const rest = figureRest(g)
  g.dispose()
  hatG.dispose()
  wandG.dispose()
  return { rest, wandArm }
}

/** 活体人形：底稿 → 可写几何；pose(angles) 每帧摆肢（零分配）。 */
export function liveFigure(rest: FigureRest, material: Mesh['material'], name: string) {
  const geometry = figureGeometry(rest)
  const pos = geometry.getAttribute('position') as BufferAttribute
  const nor = geometry.getAttribute('normal') as BufferAttribute
  pos.setUsage(DynamicDrawUsage)
  nor.setUsage(DynamicDrawUsage)
  const mesh = new Mesh(geometry, material)
  mesh.name = name
  mesh.frustumCulled = false
  mesh.rotation.order = 'YXZ'
  return {
    mesh,
    pose(angles: ArrayLike<number>) {
      swingLimbs(rest, angles, pos.array as Float32Array, nor.array as Float32Array)
      pos.needsUpdate = true
      nor.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
    },
  }
}
export type LiveFigure = ReturnType<typeof liveFigure>

/**
 * 合批道具：礼帽 ×5、帽位金圈 ×5（随帽数挪位）、白鸽（身 + 两翅）、丝绒幕（原点 = 幕杆、往下垂）+ 幕杆。
 * 各件在自己的局部系建好，每帧整件变换写回。
 */
export function buildProps(tier: 'desktop' | 'mobile') {
  const D = tier === 'desktop'
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const count = () => bucket.parts.reduce((n, p) => n + (p.geo.index ? p.geo.index.count : p.geo.attributes.position.count), 0)
  const piece = (draw: (k: Kit) => void): Piece => {
    const start = count()
    draw(k)
    return { start, end: count() }
  }
  const hats = Array.from({ length: MAX_HATS }, () => piece(h => topHat(h, D ? 14 : 10)))
  const rings = Array.from({ length: MAX_HATS }, () =>
    piece(r => r.geo(brass, new RingGeometry(hatSize.brim + 0.012, hatSize.brim + 0.034, D ? 24 : 14), 0, 0, 0, 0, -Math.PI / 2)))
  // 白鸽（脚底原点、面朝 +z）：椭圆身 + 圆头 + 橙喙 + 黑眼 + 扇形尾 + 粉脚
  const body = piece(b => {
    b.ball(dove, 0.07, 0, 0.085, 0, D ? 10 : 7, D ? 7 : 5, 0.72, 0.78, 1.35)
    b.ball(dove, 0.042, 0, 0.145, 0.075, D ? 8 : 6, D ? 6 : 4)
    b.cyl(beak, 0.011, 0.002, 0.03, 5, 0, 0.14, 0.11, 0, Math.PI / 2)
    for (const s of [-1, 1]) {
      b.ball(eye, 0.0075, s * 0.028, 0.155, 0.105, 4, 3)
      b.beam(foot, new Vector3(s * 0.022, 0.04, 0.005), new Vector3(s * 0.024, 0, 0.02), 0.009)
    }
    b.box(dove2, 0.08, 0.014, 0.11, 0, 0.09, -0.125, 0, -0.25)
  })
  const wings = [-1, 1].map(s => piece(w => {
    w.box(dove2, 0.12, 0.014, 0.1, s * 0.06, 0, -0.01)
    w.box(dove, 0.07, 0.012, 0.07, s * 0.145, 0, -0.03)
  }))
  // 丝绒幕：波浪褶 + 扇贝下摆，底边一道金穗；原点在幕杆，幕往 -y 垂
  const cloth = piece(c => {
    drape(c, velvet, CLOTH.w, CLOTH.h, D ? 12 : 6, 1, 4, 0.04, 0, -CLOTH.h / 2, 0, 0.05)
    c.box(brass, CLOTH.w, 0.028, 0.02, 0, -CLOTH.h + 0.02, 0.045)
  })
  const rod = piece(r => {
    r.cyl(brass, 0.018, 0.018, CLOTH.w + 0.14, D ? 8 : 6, 0, 0, 0, 0, 0, Math.PI / 2)
    for (const s of [-1, 1]) r.ball(brass, 0.034, s * (CLOTH.w / 2 + 0.08), 0, 0, D ? 8 : 6, D ? 6 : 4)
  })
  const geometry = bucket.build()!
  const pos = geometry.getAttribute('position') as BufferAttribute
  const nor = geometry.getAttribute('normal') as BufferAttribute
  pos.setUsage(DynamicDrawUsage)
  nor.setUsage(DynamicDrawUsage)
  return {
    geometry, pos, nor,
    restP: (pos.array as Float32Array).slice(), restN: (nor.array as Float32Array).slice(),
    hats, rings, body, wings, cloth, rod,
  }
}
export type Props = ReturnType<typeof buildProps>

/** 道具件变换：compose 出矩阵（旋转 YXZ + 平移 + 缩放，sy = 竖向额外缩放），apply 把静止顶点乘矩阵写回。零分配。 */
export function createPoser(props: Props) {
  const q = new Quaternion()
  const e3 = new Euler(0, 0, 0, 'YXZ')
  const at3 = new Vector3()
  const sc3 = new Vector3()
  return {
    compose(out: Matrix4, x: number, y: number, z: number, ry: number, rx: number, rz: number, s = 1, sy = 1) {
      e3.set(rx, ry, rz, 'YXZ')
      q.setFromEuler(e3)
      return out.compose(at3.set(x, y, z), q, sc3.set(s, s * sy, s))
    },
    apply(p: Piece, m: Matrix4) {
      const el = m.elements
      const { pos, nor, restP, restN } = props
      const P = pos.array as Float32Array, N = nor.array as Float32Array
      for (let i = p.start * 3; i < p.end * 3; i += 3) {
        const x = restP[i], y = restP[i + 1], z = restP[i + 2]
        P[i] = el[0] * x + el[4] * y + el[8] * z + el[12]
        P[i + 1] = el[1] * x + el[5] * y + el[9] * z + el[13]
        P[i + 2] = el[2] * x + el[6] * y + el[10] * z + el[14]
        const nx = restN[i], ny = restN[i + 1], nz = restN[i + 2]
        N[i] = el[0] * nx + el[4] * ny + el[8] * nz
        N[i + 1] = el[1] * nx + el[5] * ny + el[9] * nz
        N[i + 2] = el[2] * nx + el[6] * ny + el[10] * nz
      }
    },
  }
}
