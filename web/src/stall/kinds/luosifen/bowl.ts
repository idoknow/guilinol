import * as THREE from 'three'
import {Mesher, hash01, type Vec3} from './kit/mesher'
import {BOWL, TOPPINGS, TOPPING_COLOR, type ToppingId} from './layout'
import type {BowlContents} from './sim'

/**
 * 一碗螺蛳粉的样子：碗、粉、汤、六样料、辣油。内容一变就重建这一碗的几何（几百个三角形，一次 draw call）。
 * 料按扇区码在汤面上（真摊子就是一格一格码的），顾客一眼能看出「酸笋多了」「没放葱」。
 */
export {emptyBowl, type BowlContents} from './sim'

const BOWL_WHITE = 0xf3efe6
const BOWL_RIM = 0x2c5aa3
const BROTH = new THREE.Color(0xa24a1e)
const CHILI_RED = new THREE.Color(0xb3200c)
const tmpC = new THREE.Color()

/** 碗内壁在高度 y 处的半径。 */
function innerR(y: number): number {
  const t = Math.min(1, Math.max(0, (y - 0.014) / (BOWL.h - 0.014)))
  return 0.044 + t * (BOWL.r - 0.008 - 0.044)
}

export function bowlShell(m: Mesher, at: Vec3 = [0, 0, 0]): void {
  const r = BOWL.r,
    h = BOWL.h
  m.lathe(
    [
      [0, 0],
      [0.042, 0],
      [0.048, 0.008],
      [r - 0.004, h - 0.006],
      [r, h],
      [r - 0.008, h],
      [0.044, 0.014],
      [0, 0.014],
    ],
    BOWL_WHITE,
    at,
    16,
  )
  m.cyl(r + 0.0015, r - 0.001, 0.009, BOWL_RIM, [at[0], at[1] + h - 0.016, at[2]], 16, {open: true, flat: true})
}

/** 一碗的全部几何（碗局部坐标，原点在碗底中心）。 */
export function buildBowlGeometry(c: BowlContents, seed = 1, lite = false): THREE.BufferGeometry {
  const m = new Mesher()
  bowlShell(m)
  let surface = 0.016
  if (c.noodles > 0) {
    const d = c.noodles
    const col = d < 0.7 ? 0xf6f3ea : d < 1.35 ? 0xf2e7c9 : 0xe6d7b4
    const top = 0.048
    m.ball(0.066, col, [0, 0.024, 0], 1, {scale: [1, 0.42, 1]})
    const strands = lite ? 6 : 11
    for (let i = 0; i < strands; i++) {
      const a = hash01(seed * 7 + i) * Math.PI * 2
      const rr = 0.02 + hash01(seed * 11 + i) * 0.03
      const x = Math.cos(a) * rr,
        z = Math.sin(a) * rr
      const yaw = hash01(seed * 13 + i) * Math.PI
      const len = 0.06 + hash01(seed * 17 + i) * 0.03
      const dx = Math.cos(yaw) * len * 0.5,
        dz = Math.sin(yaw) * len * 0.5
      m.rod([x - dx, top - 0.004, z - dz], [x + dx, top + 0.002, z + dz], 0.0035, col, 4)
    }
    surface = top
  }
  if (c.soup > 0) {
    const level = 0.016 + Math.min(c.soup, 1.15) * 0.04
    const k = Math.min(1, c.chili / 3)
    tmpC.copy(BROTH).lerp(CHILI_RED, k * 0.75)
    m.disc(innerR(level), tmpC.getHex(), [0, level, 0], 16)
    // 红油花：辣油越多越密、越红
    const dots = Math.round((lite ? 4 : 7) + c.chili * (lite ? 3 : 6))
    for (let i = 0; i < dots; i++) {
      const a = hash01(seed * 23 + i) * Math.PI * 2
      const rr = hash01(seed * 29 + i) * innerR(level) * 0.85
      const s = 0.006 + hash01(seed * 31 + i) * 0.01
      m.disc(s, i % 3 === 0 ? 0xe0661c : 0xc8340f, [Math.cos(a) * rr, level + 0.0015, Math.sin(a) * rr], 6, {
        flat: true,
      })
    }
    surface = Math.max(surface, level)
  } else if (c.chili > 0) {
    m.disc(0.03 + c.chili * 0.008, 0xb3200c, [0, surface + 0.002, 0], 10)
  }
  // 料：六个扇区，从 -60° 起顺时针码一圈（中间留粉）
  const y = surface + 0.004
  TOPPINGS.forEach((id, s) => {
    const n = c.toppings[id] ?? 0
    if (n <= 0) return
    const a0 = -Math.PI / 3 + (s / TOPPINGS.length) * Math.PI * 2
    piecesInSector(m, id, n, a0, (Math.PI * 2) / TOPPINGS.length, y, seed * 37 + s * 101, lite)
  })
  return m.build()
}

/** 料块：各有各的形状，别让人分不清酸笋和腐竹。 */
export function pieceOf(m: Mesher, id: ToppingId, at: Vec3, yaw: number, k: number, size = 1): void {
  const base = TOPPING_COLOR[id]
  const S = size
  const shade = k < 0.33 ? base : k < 0.66 ? shadeHex(base, 1.12) : shadeHex(base, 0.86)
  switch (id) {
    case 'suansun':
      // 酸笋丝：细长扁条
      m.box(0.042 * S, 0.004 * S, 0.0065 * S, shade, at, {rot: [0, yaw, 0.12]})
      break
    case 'fuzhu':
      // 炸腐竹：金黄卷筒，两截叉着，起泡的浅色斑
      m.cyl(0.0075 * S, 0.0075 * S, 0.03 * S, shade, at, 6, {rot: [Math.PI / 2, yaw, 0.25], scale: [1, 1, 0.7]})
      m.cyl(0.006 * S, 0.006 * S, 0.022 * S, shadeHex(base, 1.1), [at[0], at[1] + 0.004 * S, at[2]], 6, {
        rot: [Math.PI / 2, yaw + 1.1, -0.2],
        scale: [1, 1, 0.7],
      })
      m.ball(0.0035 * S, 0xf2c56a, [at[0], at[1] + 0.008 * S, at[2]], 0, {scale: [1, 0.5, 1]})
      break
    case 'huasheng':
      // 炸花生米：红衣椭圆粒，少数搓掉皮露出米白
      m.ball(0.0072 * S, k < 0.22 ? 0xe8c48a : shade, at, 0, {scale: [1.3, 0.85, 0.9], rot: [0, yaw, 0]})
      break
    case 'muer':
      // 木耳：黑亮的皱边朵，两片错开叠着
      m.ball(0.017 * S, shade, at, 0, {scale: [1, 0.16, 0.72], rot: [0.25, yaw, 0.1]})
      m.ball(0.012 * S, shadeHex(base, 1.35), [at[0], at[1] + 0.003 * S, at[2]], 0, {
        scale: [1, 0.2, 0.8],
        rot: [-0.3, yaw + 1.4, 0.2],
      })
      break
    case 'qingcai':
      // 青菜：一片椭圆绿叶 + 白梗
      m.ball(0.02 * S, shade, at, 1, {scale: [1.4, 0.1, 0.8], rot: [0.08, yaw, 0]})
      m.box(0.026 * S, 0.005 * S, 0.006 * S, 0xdcebb8, [at[0], at[1] + 0.002 * S, at[2]], {rot: [0, yaw, 0]})
      break
    case 'cong':
      // 葱花：一圈一圈的绿环，少数白葱段
      m.add(
        new THREE.TorusGeometry(0.0048 * S, 0.0017 * S, 4, 8).rotateX(Math.PI / 2),
        k < 0.2 ? 0xe9f0cf : shade,
        at,
        {
          rot: [0.2, yaw, 0],
        },
      )
      break
  }
}

const PIECES_PER_SPOON: Record<ToppingId, number> = {suansun: 7, fuzhu: 4, huasheng: 9, muer: 4, qingcai: 3, cong: 10}

function piecesInSector(
  m: Mesher,
  id: ToppingId,
  spoons: number,
  a0: number,
  span: number,
  y: number,
  seed: number,
  lite: boolean,
): void {
  const n = Math.round(PIECES_PER_SPOON[id] * Math.min(spoons, 3) * (lite ? 0.6 : 1))
  for (let i = 0; i < n; i++) {
    const a = a0 + (0.12 + hash01(seed + i * 3) * 0.76) * span
    const rr = 0.024 + hash01(seed + i * 5) * 0.045
    const lift = (i / n) * 0.006 * spoons
    pieceOf(
      m,
      id,
      [Math.cos(a) * rr, y + lift, Math.sin(a) * rr],
      hash01(seed + i * 7) * Math.PI,
      hash01(seed + i * 11),
    )
  }
}

export function shadeHex(hex: number, k: number): number {
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * k))
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * k))
  const b = Math.min(255, Math.round((hex & 255) * k))
  return (r << 16) | (g << 8) | b
}
