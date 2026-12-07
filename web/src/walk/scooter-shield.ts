import * as T from 'three'
import type {V3} from './vehicle-parts'

// IDOK-1042 宽体踏板电摩（emoto）前护板的外表面：车模放样、内嵌大灯 / 日行灯眉 / 转向灯贴片、
// 改装天使眼灯框和动态灯组共用同一份截面数据，保证所有灯件都贴在护板曲面上（车身坐标，车头朝 −Z）。

/**
 * Shield rows: y, front-centre z, half width, inner depth. The lowest row sinks into the low footboard
 * (top y = 0.236); the two lower rows keep a shallow inner knee pocket so the rider's shoes stay clear of it.
 * The top row rises into the handlebar cowl's underside (cowl base y = 1.065, 0.40 m wide, front z = −0.48),
 * so the shield itself is the neck cover: no separate shroud, no gap or V notch between shield and cowl.
 */
export const SHIELD_ROWS: readonly (readonly [number, number, number, number])[] = [
  [0.215, -0.4, 0.13, 0.065],
  [0.4, -0.47, 0.16, 0.085],
  [0.6, -0.58, 0.215, 0.16],
  [0.8, -0.585, 0.23, 0.16],
  [0.98, -0.52, 0.2, 0.14],
  [1.07, -0.472, 0.188, 0.09],
]
/** Lateral samples (u = −1 left edge … 1 right edge); the skin is planar between neighbouring samples. */
export const SHIELD_US: readonly number[] = [-1, -0.5, 0, 0.5, 1]

/**
 * Headlamp recessed in the lower-middle of the shield (|u| ranges are symmetric): smoked housing band,
 * twin flat LED lenses, DRL brow above them, amber turn lamps in the upper outer corners.
 */
export const SHIELD_LAMP = {
  housing: {y0: 0.655, y1: 0.758, u: 0.64},
  lens: {y0: 0.68, y1: 0.724, u0: 0.1, u1: 0.5},
  brow: {y0: 0.734, y1: 0.746, u0: 0.06, u1: 0.6},
  turn: {y0: 0.868, y1: 0.892, u0: 0.66, u1: 0.94},
} as const

export function shieldOuter(row: readonly [number, number, number, number], u: number): V3 {
  return [u * row[2], row[0], row[1] + 0.13 * Math.abs(u) ** 1.6]
}

const lerp = (p: V3, q: V3, k: number): V3 => [
  p[0] + (q[0] - p[0]) * k,
  p[1] + (q[1] - p[1]) * k,
  p[2] + (q[2] - p[2]) * k,
]

/** Point on the faceted outer skin at height y and lateral u, pushed `off` metres out along the facet normal. */
export function shieldPoint(y: number, u: number, off = 0): V3 {
  let r = 0
  while (r < SHIELD_ROWS.length - 2 && y > SHIELD_ROWS[r + 1][0]) r++
  let i = 0
  while (i < SHIELD_US.length - 2 && u > SHIELD_US[i + 1]) i++
  const A = SHIELD_ROWS[r],
    B = SHIELD_ROWS[r + 1],
    t = (y - A[0]) / (B[0] - A[0])
  const u0 = SHIELD_US[i],
    u1 = SHIELD_US[i + 1],
    s = (u - u0) / (u1 - u0)
  const a = lerp(shieldOuter(A, u0), shieldOuter(B, u0), t),
    b = lerp(shieldOuter(A, u1), shieldOuter(B, u1), t)
  const p = lerp(a, b, s)
  if (!off) return p
  const pA = lerp(shieldOuter(A, u0), shieldOuter(A, u1), s),
    pB = lerp(shieldOuter(B, u0), shieldOuter(B, u1), s)
  const ty: V3 = [pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]]
  const tu: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  let nx = tu[1] * ty[2] - tu[2] * ty[1],
    ny = tu[2] * ty[0] - tu[0] * ty[2],
    nz = tu[0] * ty[1] - tu[1] * ty[0]
  if (nz > 0) {
    nx = -nx
    ny = -ny
    nz = -nz
  }
  const len = Math.hypot(nx, ny, nz) || 1
  return [p[0] + (nx / len) * off, p[1] + (ny / len) * off, p[2] + (nz / len) * off]
}

/**
 * Decal patch on the shield between heights y0..y1 and lateral u0..u1 (u0 < u1), `off` metres proud of the
 * skin. Split at every shield row and lateral sample inside the range, so each quad lies on one facet.
 * Returns a non-indexed position + normal geometry facing forward (−Z side).
 */
export function shieldPatch(y0: number, y1: number, u0: number, u1: number, off: number): T.BufferGeometry {
  const ys = [y0, ...SHIELD_ROWS.map(r => r[0]).filter(y => y > y0 + 1e-4 && y < y1 - 1e-4), y1]
  const us = [u0, ...SHIELD_US.filter(u => u > u0 + 1e-4 && u < u1 - 1e-4), u1]
  const pos: number[] = []
  // Wind every triangle so its normal points forward (−Z), the side the shield faces.
  const tri = (a: V3, b: V3, c: V3) => {
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (nz <= 0) pos.push(...a, ...b, ...c)
    else pos.push(...a, ...c, ...b)
  }
  for (let j = 0; j < ys.length - 1; j++)
    for (let i = 0; i < us.length - 1; i++) {
      const ym = (ys[j] + ys[j + 1]) / 2,
        um = (us[i] + us[i + 1]) / 2
      // Offset along the facet normal at the cell centre (uniform per cell keeps it planar).
      const c = shieldPoint(ym, um),
        o = shieldPoint(ym, um, off),
        d: V3 = [o[0] - c[0], o[1] - c[1], o[2] - c[2]]
      const P = (y: number, u: number): V3 => {
        const p = shieldPoint(y, u)
        return [p[0] + d[0], p[1] + d[1], p[2] + d[2]]
      }
      const a = P(ys[j], us[i]),
        b = P(ys[j], us[i + 1]),
        cc = P(ys[j + 1], us[i + 1]),
        dd = P(ys[j + 1], us[i])
      tri(a, b, cc)
      tri(a, cc, dd)
    }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** Mirrored pair of patches at |u| in [u0, u1] (left and right). */
export function shieldPair(y0: number, y1: number, u0: number, u1: number, off: number): T.BufferGeometry[] {
  return [shieldPatch(y0, y1, -u1, -u0, off), shieldPatch(y0, y1, u0, u1, off)]
}
