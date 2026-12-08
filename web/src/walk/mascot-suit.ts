/**
 * Full-body mascot costumes (玩偶服, IDOK-1216) worn over the player rig (`web/src/walk/mascot-suit.ts`).
 *
 * A costume is a `top` item listed in `MASCOT_SUITS`. While it is the applied top, the human body (one skinned mesh +
 * its ink hull, hidden through `setDrawRange(0, 0)`), face, hair, skirt, hats and bags are hidden and one procedural
 * SkinnedMesh bound to the same skeleton is shown instead, so every walk / ride / emote animation drives it unchanged.
 *
 * - Geometry is authored in the canonical `figure.glb` bind pose (+z front, +x anatomical left, T-pose arms, height
 *   1.77 m) and scaled by the body's bind head height, so `figure_m` / `figure_f` wear the same suit. One geometry and one
 *   material per body scale are shared by every wearer (2 draws per wearer: suit + ink hull, the hidden body costs 0).
 * - The arms are modelled raised by `ARM_RAISE` and offset outward in the T-pose, so after the rig's arms-down drop they
 *   hang around the round belly instead of through it (held props stay on the real hand bone, a few cm inboard).
 * - Surface detail lives in the shader (rest-space): the belly patch with its stitched seam, a hidden back zipper,
 *   plush micro-fibre, soft occlusion and glossy molded eyes. Lighting follows the shared toon `characterLight`.
 */
import * as T from 'three'
import {characterLight} from './character-light'
import type {AvatarOutfitController} from './outfits'

interface MascotPalette {
  body: string
  belly: string
  limb: string
  limbDark: string
  iris: string
  irisRim: string
  pupil: string
  mouth: string
  zipper: string
}

/** Costume top id -> palette. Shapes are shared; a new costume colourway is one entry here + one catalog item. */
export const MASCOT_SUITS: Readonly<Record<string, MascotPalette>> = {
  top_naiwa_suit: {
    body: '#f4c21f',
    belly: '#f2e4c6',
    limb: '#5e4d2b',
    limbDark: '#43371f',
    iris: '#7fc447',
    irisRim: '#2e4a1c',
    pupil: '#101410',
    mouth: '#4a3618',
    zipper: '#c99712',
  },
}

export function isMascotSuit(topId: string | undefined | null): boolean {
  return !!topId && Object.hasOwn(MASCOT_SUITS, topId)
}

const ARM_RAISE = THREE_DEG(11)
const ARM_OUT = 0.1
const OUTLINE_WIDTH = 0.006
function THREE_DEG(d: number) {
  return (d * Math.PI) / 180
}

// Region ids carried in aSuit.z (the shader picks surface detail by it).
const R_BODY = 0
const R_LIMB = 1
const R_EYE = 2
const R_DETAIL = 3

// ---------------------------------------------------------------- body profile (canonical bind space)
// [y, rx, rz front, rz back, z centre] from the bottom pole to the crown; Catmull-Rom between rows.
const PROFILE: readonly (readonly [number, number, number, number, number])[] = [
  [0.525, 0, 0, 0, -0.03],
  [0.532, 0.1, 0.095, 0.09, -0.03],
  [0.556, 0.18, 0.17, 0.155, -0.03],
  [0.605, 0.255, 0.242, 0.205, -0.03],
  [0.69, 0.318, 0.3, 0.24, -0.03],
  [0.83, 0.356, 0.334, 0.262, -0.03],
  [0.985, 0.36, 0.322, 0.268, -0.03],
  [1.135, 0.334, 0.283, 0.263, -0.03],
  [1.275, 0.29, 0.236, 0.244, -0.026],
  [1.405, 0.242, 0.197, 0.215, -0.02],
  [1.515, 0.203, 0.174, 0.19, -0.012],
  [1.605, 0.174, 0.162, 0.172, -0.005],
  [1.675, 0.15, 0.144, 0.153, 0],
  [1.73, 0.113, 0.108, 0.115, 0],
  [1.762, 0.062, 0.06, 0.064, 0],
  [1.773, 0, 0, 0, 0],
]

function catmull(t: number, ch: number): number {
  const n = PROFILE.length - 1
  const i = Math.min(n - 1, Math.max(0, Math.floor(t)))
  const f = t - i
  const p0 = PROFILE[Math.max(0, i - 1)][ch],
    p1 = PROFILE[i][ch],
    p2 = PROFILE[i + 1][ch],
    p3 = PROFILE[Math.min(n, i + 2)][ch]
  const f2 = f * f,
    f3 = f2 * f
  return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f3)
}
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** Body surface point at profile parameter t (0..rows-1) and angle phi (0 = front, +pi/2 = left). */
function bodyPoint(t: number, phi: number, out = new T.Vector3()) {
  const y = catmull(t, 0),
    rx = Math.max(0, catmull(t, 1)),
    rzF = Math.max(0, catmull(t, 2)),
    rzB = Math.max(0, catmull(t, 3)),
    cz = catmull(t, 4)
  const c = Math.cos(phi)
  const rz = rzB + (rzF - rzB) * smooth(-0.35, 0.35, c)
  return out.set(rx * Math.sin(phi), y, cz + rz * c)
}
function tOfY(y: number) {
  let lo = 0,
    hi = PROFILE.length - 1
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2
    if (catmull(mid, 0) < y) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
/** Projects a point near the front of the body onto its surface; returns point + outward normal. */
function onBody(x: number, y: number, frontZ = 1) {
  const t = tOfY(y)
  const a = Math.asin(Math.min(1, Math.max(-1, x / catmull(t, 1))))
  const phi = frontZ > 0 ? a : Math.PI - a
  const p = bodyPoint(t, phi)
  const e = 1e-3
  const dt = bodyPoint(t + e, phi).sub(bodyPoint(t - e, phi))
  const dp = bodyPoint(t, phi + e).sub(bodyPoint(t, phi - e))
  const n = new T.Vector3().crossVectors(dp, dt).normalize()
  if (n.z * frontZ < 0) n.negate()
  return {p, n}
}

// ---------------------------------------------------------------- mesh builder
type Weights = Readonly<Record<string, number>>

class Builder {
  pos: number[] = []
  canon: number[] = []
  col: number[] = []
  suit: number[] = []
  si: number[] = []
  sw: number[] = []
  idx: number[] = []
  constructor(
    readonly scale: number,
    readonly bone: (name: string) => number,
  ) {}
  vert(p: T.Vector3, color: T.Color, w: Weights, gloss: number, outline: number, region: number) {
    const s = this.scale
    this.pos.push(p.x * s, p.y * s, p.z * s)
    this.canon.push(p.x, p.y, p.z)
    this.col.push(color.r, color.g, color.b)
    this.suit.push(gloss, outline, region)
    const list = Object.entries(w)
      .filter(([, v]) => v > 1e-4)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
    const sum = list.reduce((acc, [, v]) => acc + v, 0) || 1
    for (let k = 0; k < 4; k++) {
      const e = list[k]
      this.si.push(e ? Math.max(0, this.bone(e[0])) : 0)
      this.sw.push(e ? e[1] / sum : 0)
    }
    return this.pos.length / 3 - 1
  }
  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c)
  }
  /** Rings of vertices (ring[i][j]) closed around j, with optional single-vertex poles. */
  grid(rings: number[][], flip = false) {
    const tri = flip
      ? (a: number, b: number, c: number) => this.tri(a, c, b)
      : (a: number, b: number, c: number) => this.tri(a, b, c)
    for (let i = 0; i + 1 < rings.length; i++) {
      const A = rings[i],
        B = rings[i + 1]
      const n = Math.max(A.length, B.length)
      for (let j = 0; j < n; j++) {
        const j1 = (j + 1) % n
        if (A.length === 1) tri(A[0], B[j1], B[j])
        else if (B.length === 1) tri(A[j], A[j1], B[0])
        else {
          tri(A[j], A[j1], B[j1])
          tri(A[j], B[j1], B[j])
        }
      }
    }
  }
  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('aCanon', new T.Float32BufferAttribute(this.canon, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aSuit', new T.Float32BufferAttribute(this.suit, 3))
    g.setAttribute('skinIndex', new T.Uint16BufferAttribute(this.si, 4))
    g.setAttribute('skinWeight', new T.Float32BufferAttribute(this.sw, 4))
    g.setIndex(this.idx)
    g.computeVertexNormals()
    return g
  }
}

interface TubeOpts {
  points: T.Vector3[]
  radii: number[]
  segs: number
  /** Cross-section squash: [scale along side, scale along up] of the transported frame. */
  squash?: [number, number]
  up?: T.Vector3
  caps?: [boolean, boolean]
  color: (u: number, p: T.Vector3) => T.Color
  weights: (u: number, p: T.Vector3) => Weights
  gloss?: number
  outline?: number
  region: number
}

/** Swept tube along a polyline with rounded caps; u runs 0..1 along the polyline. */
function tube(b: Builder, o: TubeOpts) {
  const n = o.points.length
  const len: number[] = [0]
  for (let i = 1; i < n; i++) len.push(len[i - 1] + o.points[i].distanceTo(o.points[i - 1]))
  const total = len[n - 1] || 1
  const tangents = o.points.map((_, i) =>
    o.points[Math.min(n - 1, i + 1)]
      .clone()
      .sub(o.points[Math.max(0, i - 1)])
      .normalize(),
  )
  const hint = o.up ?? new T.Vector3(0, 1, 0)
  let side = new T.Vector3().crossVectors(tangents[0], hint)
  if (side.lengthSq() < 1e-6) side = new T.Vector3().crossVectors(tangents[0], new T.Vector3(0, 0, 1))
  side.normalize()
  const [sqS, sqU] = o.squash ?? [1, 1]
  const rings: number[][] = []
  const ringAt = (c: T.Vector3, tan: T.Vector3, sd: T.Vector3, r: number, u: number) => {
    const up = new T.Vector3().crossVectors(sd, tan).normalize()
    const ring: number[] = []
    for (let j = 0; j < o.segs; j++) {
      const a = (j / o.segs) * Math.PI * 2
      const p = c
        .clone()
        .addScaledVector(sd, Math.cos(a) * r * sqS)
        .addScaledVector(up, Math.sin(a) * r * sqU)
      ring.push(b.vert(p, o.color(u, p), o.weights(u, p), o.gloss ?? 0, o.outline ?? 1, o.region))
    }
    return ring
  }
  const capRings = 5
  const sides: T.Vector3[] = []
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      // parallel transport
      const axis = new T.Vector3().crossVectors(tangents[i - 1], tangents[i])
      const ang = Math.asin(Math.min(1, axis.length()))
      if (ang > 1e-6) side.applyAxisAngle(axis.normalize(), ang)
    }
    sides.push(side.clone())
  }
  const pole = (c: T.Vector3, u: number) => [
    b.vert(c, o.color(u, c), o.weights(u, c), o.gloss ?? 0, o.outline ?? 1, o.region),
  ]
  if (o.caps?.[0] ?? true) {
    const t0 = tangents[0],
      r0 = o.radii[0]
    rings.push(pole(o.points[0].clone().addScaledVector(t0, -r0 * sqU), 0))
    for (let k = 1; k < capRings; k++) {
      const a = (k / capRings) * (Math.PI / 2)
      rings.push(
        ringAt(o.points[0].clone().addScaledVector(t0, -Math.cos(a) * r0 * sqU), t0, sides[0], Math.sin(a) * r0, 0),
      )
    }
  }
  for (let i = 0; i < n; i++) rings.push(ringAt(o.points[i], tangents[i], sides[i], o.radii[i], len[i] / total))
  if (o.caps?.[1] ?? true) {
    const t1 = tangents[n - 1],
      r1 = o.radii[n - 1]
    for (let k = capRings - 1; k >= 1; k--) {
      const a = (k / capRings) * (Math.PI / 2)
      rings.push(
        ringAt(
          o.points[n - 1].clone().addScaledVector(t1, Math.cos(a) * r1 * sqU),
          t1,
          sides[n - 1],
          Math.sin(a) * r1,
          1,
        ),
      )
    }
    rings.push(pole(o.points[n - 1].clone().addScaledVector(t1, r1 * sqU), 1))
  }
  b.grid(rings, true) // tube rings wind the other way round
}

/** Ellipsoid in a local frame (ax = length axis); `shape` may bend each unit-sphere point before placement. */
function ellipsoid(
  b: Builder,
  c: T.Vector3,
  ax: [T.Vector3, T.Vector3, T.Vector3],
  r: [number, number, number],
  lat: number,
  lon: number,
  color: (p: T.Vector3, q: T.Vector3) => T.Color,
  weights: (p: T.Vector3) => Weights,
  region: number,
  shape?: (q: T.Vector3) => void,
  gloss = 0,
) {
  const rings: number[][] = []
  for (let i = 0; i <= lat; i++) {
    const th = (i / lat) * Math.PI
    const ring: number[] = []
    const count = i === 0 || i === lat ? 1 : lon
    for (let j = 0; j < count; j++) {
      const ph = (j / lon) * Math.PI * 2
      const q = new T.Vector3(Math.cos(th), Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph))
      shape?.(q)
      const p = c
        .clone()
        .addScaledVector(ax[0], q.x * r[0])
        .addScaledVector(ax[1], q.y * r[1])
        .addScaledVector(ax[2], q.z * r[2])
      ring.push(b.vert(p, color(p, q), weights(p), gloss, 1, region))
    }
    rings.push(ring)
  }
  b.grid(rings)
}

// ---------------------------------------------------------------- the suit
const CANON = {
  head: 1.568,
  shoulder: new T.Vector3(0.174, 1.446, -0.065),
  elbow: new T.Vector3(0.47, 1.444, -0.073),
  wrist: new T.Vector3(0.75, 1.439, -0.068),
  hip: new T.Vector3(0.089, 0.932, 0.001),
  knee: new T.Vector3(0.089, 0.526, 0.019),
  ankle: new T.Vector3(0.089, 0.098, -0.048),
  ball: new T.Vector3(0.089, 0.015, 0.113),
}

function bodyWeights(p: T.Vector3): Weights {
  const chain: [number, string][] = [
    [0.9, 'pelvis'],
    [1.06, 'spine_01'],
    [1.2, 'spine_02'],
    [1.34, 'spine_03'],
    [1.5, 'neck_01'],
    [1.61, 'head'],
  ]
  const w: Record<string, number> = {}
  if (p.y <= chain[0][0]) w.pelvis = 1
  else if (p.y >= chain[chain.length - 1][0]) w.head = 1
  else
    for (let i = 0; i + 1 < chain.length; i++) {
      const [y0, b0] = chain[i],
        [y1, b1] = chain[i + 1]
      if (p.y >= y0 && p.y < y1) {
        const f = smooth(y0, y1, p.y)
        w[b0] = 1 - f
        w[b1] = f
      }
    }
  // The skirt of the egg follows the thighs a little so a stride lifts the hem instead of piercing it.
  const leg = (1 - smooth(0.53, 0.8, p.y)) * Math.exp(-(((Math.abs(p.x) - 0.09) / 0.11) ** 2)) * 0.45
  if (leg > 0.01) {
    for (const k of Object.keys(w)) w[k] *= 1 - leg
    w[p.x >= 0 ? 'thigh_l' : 'thigh_r'] = leg
  }
  return w
}

function buildSuit(b: Builder, pal: MascotPalette) {
  const C = (hex: string) => new T.Color(hex)
  const body = C(pal.body),
    limb = C(pal.limb),
    limbDark = C(pal.limbDark)
  const mix = (a: T.Color, c: T.Color, f: number) => a.clone().lerp(c, Math.min(1, Math.max(0, f)))

  // Body egg: 70 rings x 56 segments, poles single vertices (the seam wraps, so normals stay smooth).
  {
    const rows = PROFILE.length - 1
    const ringsN = 70,
      segs = 56
    const rings: number[][] = []
    for (let i = 0; i <= ringsN; i++) {
      const t = (i / ringsN) * rows
      const ring: number[] = []
      const count = i === 0 || i === ringsN ? 1 : segs
      for (let j = 0; j < count; j++) {
        const p = bodyPoint(t, (j / segs) * Math.PI * 2)
        ring.push(b.vert(p, body, bodyWeights(p), 0, 1, R_BODY))
      }
      rings.push(ring)
    }
    b.grid(rings)
  }

  // Arms: raised + pushed outward in the T-pose so they hang clear of the belly; hand mitten with 3 fingers + thumb.
  for (const side of [1, -1]) {
    const sfx = side > 0 ? '_l' : '_r'
    const S = CANON.shoulder.clone().setX(CANON.shoulder.x * side)
    const along = new T.Vector3(side * Math.cos(ARM_RAISE), Math.sin(ARM_RAISE), 0)
    const up = new T.Vector3(-side * Math.sin(ARM_RAISE), Math.cos(ARM_RAISE), 0)
    const fwd = new T.Vector3(0, 0, 1)
    const Le = CANON.elbow.x - CANON.shoulder.x,
      Lw = CANON.wrist.x - CANON.shoulder.x
    const at = (s: number, u = 0, f = 0) =>
      S.clone()
        .addScaledVector(along, s)
        .addScaledVector(up, ARM_OUT * smooth(0, 0.2, s) + u)
        .addScaledVector(fwd, f)
    const armW = (s: number): Weights => {
      const a = smooth(Le - 0.05, Le + 0.04, s),
        h = smooth(Lw - 0.07, Lw - 0.01, s)
      return {[`upperarm${sfx}`]: 1 - a, [`lowerarm${sfx}`]: a * (1 - h), [`hand${sfx}`]: h}
    }
    const steps = 26
    const pts: T.Vector3[] = [],
      radii: number[] = []
    for (let i = 0; i <= steps; i++) {
      const s = -0.02 + (i / steps) * (Lw + 0.03)
      pts.push(at(s))
      radii.push(
        0.082 - 0.003 * smooth(0, 0.16, s) - 0.012 * smooth(0.16, Lw, s) + 0.004 * Math.exp(-(((s - Le) / 0.05) ** 2)),
      )
    }
    tube(b, {
      points: pts,
      radii,
      segs: 22,
      up,
      color: u => mix(body, limb, smooth(0.76, 0.98, u)),
      weights: u => armW(-0.02 + u * (Lw + 0.03)),
      region: R_BODY,
    })
    // mitten: palm flat in the T-pose (palm down) -> faces the belly once the arm hangs
    const handW: Weights = {[`hand${sfx}`]: 1}
    const handCol = (p: T.Vector3) => mix(limb, limbDark, smooth(Lw + 0.06, Lw + 0.13, along.dot(p.clone().sub(S))))
    ellipsoid(
      b,
      at(Lw + 0.04, -0.004),
      [along, up, fwd],
      [0.06, 0.034, 0.05],
      12,
      20,
      p => handCol(p),
      () => handW,
      R_LIMB,
      undefined,
      0.15,
    )
    const fingers: [number, number][] = [
      [0.027, 0.02],
      [0, 0.03],
      [-0.027, 0.02],
    ]
    for (const [f, splay] of fingers) {
      const p0 = at(Lw + 0.07, -0.006, f)
      const p1 = at(Lw + 0.07 + 0.048 + (f === 0 ? 0.006 : 0), -0.012, f + Math.sign(f) * splay * 0.5)
      tube(b, {
        points: [p0, p0.clone().lerp(p1, 0.5), p1],
        radii: [0.019, 0.018, 0.016],
        segs: 12,
        up,
        squash: [1, 0.85],
        color: (_u, p) => handCol(p),
        weights: () => handW,
        gloss: 0.15,
        region: R_LIMB,
      })
    }
    const t0 = at(Lw + 0.02, -0.004, 0.04),
      t1 = at(Lw + 0.065, -0.016, 0.07)
    tube(b, {
      points: [t0, t0.clone().lerp(t1, 0.5), t1],
      radii: [0.02, 0.018, 0.016],
      segs: 12,
      up,
      color: (_u, p) => handCol(p),
      weights: () => handW,
      gloss: 0.15,
      region: R_LIMB,
    })
  }

  // Legs: short tubes leaving the egg, darkening into broad three-toed feet.
  for (const side of [1, -1]) {
    const sfx = side > 0 ? '_l' : '_r'
    const H = CANON.hip.clone().setX(CANON.hip.x * side),
      K = CANON.knee.clone().setX(CANON.knee.x * side),
      A = CANON.ankle.clone().setX(CANON.ankle.x * side)
    const pts: T.Vector3[] = [],
      radii: number[] = []
    const yTop = 0.8,
      yEnd = 0.075
    for (let i = 0; i <= 30; i++) {
      const y = yTop + (yEnd - yTop) * (i / 30)
      const p = y > K.y ? H.clone().lerp(K, (H.y - y) / (H.y - K.y)) : K.clone().lerp(A, (K.y - y) / (K.y - A.y))
      if (y < A.y) p.copy(A).setY(y)
      pts.push(p)
      const thigh = 0.07 + 0.016 * smooth(K.y, yTop, y),
        shin = 0.057 + 0.011 * smooth(0.12, K.y, y)
      radii.push((y > K.y ? thigh : shin) + 0.004 * Math.exp(-(((y - K.y) / 0.05) ** 2)))
    }
    const legW = (y: number): Weights => {
      const c = smooth(K.y + 0.06, K.y - 0.05, y),
        f = smooth(A.y + 0.07, A.y + 0.015, y)
      return {[`thigh${sfx}`]: 1 - c, [`calf${sfx}`]: c * (1 - f), [`foot${sfx}`]: f}
    }
    tube(b, {
      points: pts,
      radii,
      segs: 22,
      caps: [true, true],
      color: (_u, p) => mix(body, limb, smooth(0.27, 0.08, p.y)),
      weights: (_u, p) => legW(p.y),
      region: R_BODY,
    })
    const footW = (p: T.Vector3): Weights => {
      const t = smooth(CANON.ball.z - 0.03, CANON.ball.z + 0.03, p.z)
      return {[`foot${sfx}`]: 1 - t, [`ball${sfx}`]: t}
    }
    const footCol = (p: T.Vector3) => mix(limb, limbDark, smooth(0.04, 0.0, p.y) * 0.6)
    const X = new T.Vector3(0, 0, 1),
      Y = new T.Vector3(0, 1, 0),
      Z = new T.Vector3(1, 0, 0)
    ellipsoid(
      b,
      new T.Vector3(A.x, 0.04, 0.05),
      [X, Y, Z],
      [0.15, 0.045, 0.07],
      14,
      22,
      p => footCol(p),
      footW,
      R_LIMB,
      q => {
        // flat sole, a raised instep behind the toes, a rounded heel
        if (q.y < -0.35) q.y = -0.35 - (q.y + 0.35) * 0.2
        q.y += 0.25 * Math.exp(-(((q.x + 0.25) / 0.45) ** 2)) * Math.max(0, q.y + 0.2)
      },
      0.12,
    )
    for (const [dx, splay] of [
      [-0.042, -0.03],
      [0, 0],
      [0.042, 0.03],
    ] as const) {
      const p0 = new T.Vector3(A.x + dx, 0.026, 0.13),
        p1 = new T.Vector3(A.x + dx + splay, 0.02, 0.24 + (dx === 0 ? 0.014 : 0))
      tube(b, {
        points: [p0, p0.clone().lerp(p1, 0.5), p1],
        radii: [0.028, 0.026, 0.021],
        segs: 12,
        up: new T.Vector3(0, 1, 0),
        squash: [1, 0.7],
        color: (_u, p) => footCol(p),
        weights: (_u, p) => footW(p),
        gloss: 0.12,
        region: R_LIMB,
      })
    }
  }

  // Molded eyes: domes conforming to the head (rim / iris / pupil by radius) with a separate catch-light.
  for (const side of [1, -1]) {
    const cx = 0.1 * side,
      cy = 1.65,
      R = 0.041
    const {n: n0} = onBody(cx, cy)
    const tx = new T.Vector3(0, 1, 0).cross(n0).normalize(),
      ty = new T.Vector3().crossVectors(n0, tx).normalize()
    const centre = onBody(cx, cy).p
    const rings: number[][] = []
    const RN = 11,
      SN = 30
    for (let i = 0; i <= RN; i++) {
      const rho = i / RN
      const ring: number[] = []
      const count = i === 0 ? 1 : SN
      for (let j = 0; j < count; j++) {
        const a = (j / SN) * Math.PI * 2
        const q = centre
          .clone()
          .addScaledVector(tx, Math.cos(a) * rho * R)
          .addScaledVector(ty, Math.sin(a) * rho * R)
        const s = onBody(q.x, q.y)
        const lift = 0.0015 + 0.0055 * (1 - rho * rho)
        const p = s.p.addScaledVector(s.n, lift - (rho > 0.97 ? 0.003 : 0))
        const col =
          rho > 0.86
            ? C(pal.irisRim)
            : rho < 0.44
              ? C(pal.pupil)
              : mix(C(pal.iris), C(pal.irisRim), smooth(0.6, 0.88, rho) * 0.55)
        ring.push(b.vert(p, col, {head: 1}, 1, 0, R_EYE))
      }
      rings.push(ring)
    }
    // reversed winding so faces point outward (rings grow from the centre)
    for (let i = 0; i + 1 < rings.length; i++) {
      const A = rings[i],
        B = rings[i + 1]
      for (let j = 0; j < SN; j++) {
        const j1 = (j + 1) % SN
        if (A.length === 1) b.tri(A[0], B[j], B[j1])
        else {
          b.tri(A[j], B[j], B[j1])
          b.tri(A[j], B[j1], A[j1])
        }
      }
    }
    // catch-light
    const hq = centre
      .clone()
      .addScaledVector(tx, -0.011 * side)
      .addScaledVector(ty, 0.012)
    const hs = onBody(hq.x, hq.y)
    const hc = hs.p.addScaledVector(hs.n, 0.0072)
    const white = new T.Color('#fbfbf4')
    const ring: number[] = []
    const c0 = b.vert(hc, white, {head: 1}, 1, 0, R_EYE)
    for (let j = 0; j < 12; j++) {
      const a = (j / 12) * Math.PI * 2
      ring.push(
        b.vert(
          hc
            .clone()
            .addScaledVector(tx, Math.cos(a) * 0.0068)
            .addScaledVector(ty, Math.sin(a) * 0.0058),
          white,
          {head: 1},
          1,
          0,
          R_EYE,
        ),
      )
    }
    for (let j = 0; j < 12; j++) b.tri(c0, ring[j], ring[(j + 1) % 12])
  }

  // Smile: a thin pressed line, half-sunk into the face, curling up at the corners.
  {
    const pts: T.Vector3[] = []
    for (let i = 0; i <= 28; i++) {
      const u = -1 + (2 * i) / 28
      const x = u * 0.062,
        y = 1.574 + 0.016 * u * u * u * u + 0.006 * u * u
      const s = onBody(x, y)
      pts.push(s.p.addScaledVector(s.n, 0.0008))
    }
    tube(b, {
      points: pts,
      radii: pts.map((_, i) => 0.0034 * (0.65 + 0.35 * Math.sin((i / 28) * Math.PI))),
      segs: 8,
      up: new T.Vector3(0, 0, 1),
      color: () => C(pal.mouth),
      weights: () => ({head: 1}),
      outline: 0,
      region: R_DETAIL,
    })
  }

  // Back zipper pull, hanging from the top of the hidden zip.
  {
    const s = onBody(0, 1.5, -1)
    const top = s.p.addScaledVector(s.n, 0.004)
    const bot = top.clone().add(new T.Vector3(0, -0.034, -0.004))
    tube(b, {
      points: [top, top.clone().lerp(bot, 0.5), bot],
      radii: [0.007, 0.009, 0.008],
      segs: 10,
      up: new T.Vector3(0, 0, -1),
      squash: [1.2, 0.45],
      color: () => C(pal.zipper).multiplyScalar(0.85),
      weights: () => bodyWeights(top),
      gloss: 0.8,
      outline: 0,
      region: R_DETAIL,
    })
  }
}

// ---------------------------------------------------------------- material
const SHADER_HELPERS = /* glsl */ `
float msHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float msNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(msHash(i), msHash(i + vec3(1,0,0)), f.x), mix(msHash(i + vec3(0,1,0)), msHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(msHash(i + vec3(0,0,1)), msHash(i + vec3(1,0,1)), f.x), mix(msHash(i + vec3(0,1,1)), msHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
`

function suitMaterial(pal: MascotPalette) {
  const mat = new T.MeshStandardMaterial({vertexColors: true, roughness: 0.85, metalness: 0})
  const uniforms = {uBelly: {value: new T.Color(pal.belly)}, uZip: {value: new T.Color(pal.zipper)}}
  mat.customProgramCacheKey = () => 'mascot-suit-v1'
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, characterLight, uniforms)
    shader.vertexShader =
      'attribute vec3 aSuit; attribute vec3 aCanon; varying vec3 vSuit; varying vec3 vCanon;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSuit = aSuit; vCanon = aCanon;')
    shader.fragmentShader =
      'uniform float uRim, uContrast, uLevel; uniform vec3 uRimColor, uRimFrom, uShade, uLit, uKeyFrom, uBelly, uZip;\n' +
      'varying vec3 vSuit; varying vec3 vCanon;\n' +
      SHADER_HELPERS +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
        float msAO = 1.0;
        if (vSuit.z < 0.5) {
          vec3 p = vCanon;
          // belly patch (front), sewn on: a soft seam groove at the edge and a stitch line just inside it
          vec2 q = vec2(p.x / 0.3, (p.y - 1.0) / 0.245);
          float e = length(q);
          float ea = max(fwidth(e), 1e-4);
          float front = smoothstep(0.02, 0.1, p.z + 0.03);
          float msPatch = (1.0 - smoothstep(1.0 - ea, 1.0 + ea, e)) * front;
          diffuseColor.rgb = mix(diffuseColor.rgb, uBelly, msPatch);
          float groove = 1.0 - smoothstep(0.0, 0.016 + ea, abs(e - 1.0));
          diffuseColor.rgb *= 1.0 - 0.16 * groove * front;
          float ang = atan(q.y, q.x);
          float dash = smoothstep(0.25, 0.35, abs(fract(ang * 15.0) - 0.5));
          float stitch = (1.0 - smoothstep(0.004, 0.004 + ea, abs(e - 0.955))) * front * (1.0 - smoothstep(0.02, 0.06, ea));
          diffuseColor.rgb = mix(diffuseColor.rgb, uBelly * 0.72, 0.6 * stitch * (1.0 - dash));
          // hidden back zipper: tape + fine teeth down the spine
          float back = smoothstep(-0.12, -0.2, p.z);
          float zy = smoothstep(0.86, 0.9, p.y) * (1.0 - smoothstep(1.49, 1.51, p.y));
          float xa = max(fwidth(p.x), 1e-4);
          float tape = (1.0 - smoothstep(0.007, 0.007 + xa, abs(p.x))) * back * zy;
          float teeth = step(0.5, fract(p.y * 190.0 + step(0.0, p.x) * 0.5)) * (1.0 - smoothstep(0.0025, 0.0025 + xa, abs(p.x)));
          diffuseColor.rgb = mix(diffuseColor.rgb, uZip * (0.86 + 0.22 * teeth), 0.7 * tape);
          // plush micro-fibre, faded out where it would alias
          float fib = msNoise(p * 260.0) * 0.6 + msNoise(p * 90.0) * 0.4;
          diffuseColor.rgb *= 1.0 + (fib - 0.5) * 0.07 * (1.0 - smoothstep(0.002, 0.01, fwidth(p.y)));
          // contact shading: under the belly, the arm pits and the crotch
          msAO *= 1.0 - 0.22 * (1.0 - smoothstep(0.53, 0.7, p.y)) * smoothstep(0.05, 0.25, 0.3 - abs(p.x));
        }`,
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        vec3 keyDir = normalize(mat3(viewMatrix) * uKeyFrom);
        vec3 shadeN = normal;
        float lit = smoothstep(-0.55, 0.85, dot(shadeN, keyDir));
        vec3 toEye = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
        vec3 tone = mix(uShade, uLit, lit) * (1.02 - uContrast * (1.0 - lit));
        outgoingLight = diffuseColor.rgb * tone * uLevel * msAO;
        float edge = 1.0 - clamp(dot(shadeN, toEye), 0.0, 1.0);
        float rim = uRim * smoothstep(0.42, 0.95, edge) * smoothstep(-0.25, 0.55, dot(shadeN, normalize(mat3(viewMatrix) * uRimFrom)));
        outgoingLight += rim * uRimColor * mix(vec3(0.55), diffuseColor.rgb * 1.6 + 0.2, 0.45);
        // plush sheen: fibres catch light at grazing angles
        if (vSuit.z < 0.5) outgoingLight += 0.16 * uLevel * pow(edge, 2.6) * (diffuseColor.rgb * 0.8 + 0.12) * (0.4 + 0.6 * lit);
        // molded / rubber parts: a crisp key highlight
        if (vSuit.x > 0.0) {
          vec3 h = normalize(keyDir + toEye);
          float sp = pow(max(dot(shadeN, h), 0.0), mix(24.0, 90.0, vSuit.x));
          outgoingLight += vSuit.x * sp * mix(0.35, 0.9, vSuit.x) * uLevel;
        }
        #include <opaque_fragment>`,
        )
  }
  return mat
}

function outlineMaterial(scale: number) {
  const ink = new T.MeshBasicMaterial({color: '#1f2326', side: T.BackSide})
  ink.customProgramCacheKey = () => `mascot-suit-ink-v1-${scale.toFixed(3)}`
  ink.onBeforeCompile = shader => {
    shader.vertexShader =
      'attribute vec3 aSuit;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\ntransformed += normalize(normal) * ${(OUTLINE_WIDTH * scale).toFixed(5)} * aSuit.y;`,
      )
  }
  return ink
}

interface SuitAsset {
  geometry: T.BufferGeometry
  material: T.Material
  ink: T.Material
}
const assets = new Map<string, SuitAsset>()

function suitAsset(topId: string, skeleton: T.Skeleton): SuitAsset | null {
  const pal = MASCOT_SUITS[topId]
  const names = skeleton.bones.map(bone => bone.name)
  const required = [
    'pelvis',
    'spine_01',
    'spine_02',
    'spine_03',
    'neck_01',
    'head',
    'upperarm_l',
    'lowerarm_l',
    'hand_l',
    'thigh_l',
    'calf_l',
    'foot_l',
    'ball_l',
  ]
  if (!pal || required.some(n => !names.includes(n) || !names.includes(n.replace(/_l$/, '_r')))) return null
  const headIdx = names.indexOf('head')
  const headY = new T.Matrix4().copy(skeleton.boneInverses[headIdx]).invert().elements[13]
  const scale = headY > 0.5 ? headY / CANON.head : 1
  const key = `${topId}|${names.length}|${scale.toFixed(3)}`
  let asset = assets.get(key)
  if (!asset) {
    const b = new Builder(scale, n => names.indexOf(n))
    buildSuit(b, pal)
    asset = {geometry: b.geometry(), material: suitMaterial(pal), ink: outlineMaterial(scale)}
    assets.set(key, asset)
  }
  return asset
}

/** Builds the suit mesh (+ ink hull child) bound to `base`'s skeleton, or null if the rig lacks the humanoid bones. */
export function createMascotSuitMesh(topId: string, base: T.SkinnedMesh): T.SkinnedMesh | null {
  const asset = suitAsset(topId, base.skeleton)
  if (!asset) return null
  const mesh = new T.SkinnedMesh(asset.geometry, asset.material)
  mesh.name = 'mascot-suit'
  mesh.userData.mascotSuit = topId
  mesh.frustumCulled = false
  mesh.castShadow = base.castShadow
  mesh.receiveShadow = base.receiveShadow
  mesh.bind(base.skeleton, base.bindMatrix)
  const hull = new T.SkinnedMesh(asset.geometry, asset.ink)
  hull.name = 'mascot-suit-outline'
  hull.frustumCulled = false
  hull.bind(base.skeleton, base.bindMatrix)
  mesh.add(hull)
  return mesh
}

/** Vertex / triangle counts of a suit (for budgets and tests). */
export function mascotSuitStats(topId: string, skeleton: T.Skeleton) {
  const asset = suitAsset(topId, skeleton)
  if (!asset) return null
  return {vertices: asset.geometry.getAttribute('position').count, triangles: (asset.geometry.index?.count ?? 0) / 3}
}

const HIDDEN_PARTS = ['creator-face', 'creator-hair', 'creator-skirt']

/**
 * Wraps an outfit controller so a mascot-suit top swaps the whole figure for the costume. All other outfit logic stays
 * in outfits.ts; the wrapper only runs after each state change and reads `figure.userData.appliedOutfit`.
 */
export function withMascotSuit(
  inner: AvatarOutfitController,
  figure: T.Object3D,
  base: T.SkinnedMesh | undefined,
): AvatarOutfitController {
  let suit: T.SkinnedMesh | null = null
  let worn: string | null = null
  const hiddenFace = new Set<T.Object3D>()

  function hideHuman() {
    if (!base) return
    base.geometry.setDrawRange(0, 0)
    figure.traverse(node => {
      if (node === suit || node.parent === suit) return
      if (
        HIDDEN_PARTS.includes(node.name) ||
        node.name.startsWith('outfit_hat_') ||
        node.name.startsWith('outfit_bag_')
      ) {
        if (node.name === 'creator-face' && node.visible) hiddenFace.add(node)
        node.visible = false
      }
    })
  }
  function showHuman() {
    if (base && base.geometry.drawRange.count === 0) base.geometry.setDrawRange(0, Infinity)
    for (const node of hiddenFace) node.visible = true
    hiddenFace.clear()
  }
  function sync() {
    const top = (figure.userData.appliedOutfit as {top?: string} | undefined)?.top
    const want = base && isMascotSuit(top) ? (top as string) : null
    if (want !== worn) {
      suit?.removeFromParent()
      suit = null
      if (want && base?.parent) {
        suit = createMascotSuitMesh(want, base)
        if (suit) base.parent.add(suit)
      }
      worn = suit ? want : null
      if (!worn) showHuman()
    }
    // outfits.ts re-shows hats / bags / hair and resets the body draw range on every render, so re-hide each time
    if (worn) hideHuman()
  }
  sync()
  const after =
    <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A) => {
      fn(...args)
      sync()
    }
  return {
    applyEquipped: after(inner.applyEquipped),
    setRidingEbike: after(inner.setRidingEbike),
    setAutoHelmet: after(inner.setAutoHelmet),
    ...(inner.setVestMode ? {setVestMode: after(inner.setVestMode)} : {}),
    setPreview: after(inner.setPreview),
    clearPreview: after(inner.clearPreview),
    getSnapshot: () => inner.getSnapshot(),
    dispose() {
      inner.dispose()
      suit?.removeFromParent()
      suit = null
      worn = null
      showHuman()
    },
  }
}
