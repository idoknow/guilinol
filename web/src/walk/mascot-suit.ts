/**
 * Full-body mascot costumes (玩偶服, IDOK-1216) worn over the player rig (`web/src/walk/mascot-suit.ts`).
 *
 * A costume is a `top` item listed in `MASCOT_SUITS`. While it is the applied top, the human body (one skinned mesh +
 * its ink hull, hidden through `setDrawRange(0, 0)`), face, hair, skirt, hats and bags are hidden and one procedural
 * SkinnedMesh bound to the same skeleton is shown instead, so every walk / ride / emote animation drives it unchanged.
 *
 * - Geometry is authored in the canonical `figure.glb` bind pose (+z front, +x anatomical left, T-pose arms, height
 *   1.77 m) and scaled by the body's bind head height, so `figure_m` / `figure_f` wear the same suit. One geometry and one
 *   material per body scale are shared by every wearer (1 draw per wearer, the hidden body costs 0).
 * - The arms are authored in the hanging pose (bowed round the belly) and rotated into the T-pose about the shoulder
 *   joint, so after the rig's arms-down drop they hang where they were drawn; the legs are offset outward from the hip
 *   bones. Held props stay on the real hand bone, so they sit inboard of the mitten.
 * - It is the character itself, not a person in a costume (IDOK-1216 feedback): no ink outline (seams where the arms
 *   meet the body would read as separate clothing), no stitches or zip, a belly that blends into the body, brown only
 *   on the hands and feet. The toon `characterLight` ramp is warmed toward amber on the shadow side.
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
}

/** Costume top id -> palette. Shapes are shared; a new costume colourway is one entry here + one catalog item. */
export const MASCOT_SUITS: Readonly<Record<string, MascotPalette>> = {
  top_naiwa_suit: {
    body: '#f6c22e',
    belly: '#f2e4c6',
    limb: '#665234',
    limbDark: '#4a3a22',
    iris: '#8ba955',
    irisRim: '#3f5226',
    pupil: '#101410',
    mouth: '#4a3618',
  },
}

export function isMascotSuit(topId: string | undefined | null): boolean {
  return !!topId && Object.hasOwn(MASCOT_SUITS, topId)
}

/** The rig drops T-pose arms by 0.48 pi (avatar-rig ARMS_DROP_ANGLE); arms are authored hanging and rotated back. */
const ARM_DROP = Math.PI * 0.48
/** Share of the elbow bend the plush forearm and mitten follow (the rest stays rigid with the upper arm). */
const ELBOW_FOLLOW = 0.3
/** Leg mesh offset outward from the hip bones (m): wide stance at the thigh, wider at the feet, as in the four-view. */
const LEG_OUT_TOP = 0.1
const LEG_OUT_FOOT = 0.14

// Region ids carried in aSuit.z (the shader picks surface detail by it).
const R_BODY = 0
/** Body-coloured arm: plush shading but no belly patch (arms are authored in hanging space, inside the patch box). */
const R_ARM = 0.3
const R_LIMB = 1
const R_EYE = 2
const R_DETAIL = 3

// ---------------------------------------------------------------- body profile (canonical bind space)
// [y, rx, rz front, rz back, z centre] from the bottom pole to the crown; Catmull-Rom between rows.
const PROFILE: readonly (readonly [number, number, number, number, number])[] = [
  [0.548, 0, 0, 0, 0],
  [0.556, 0.12, 0.11, 0.13, 0],
  [0.58, 0.22, 0.19, 0.22, 0],
  [0.625, 0.31, 0.245, 0.32, 0],
  // a round, heavy seat and a bulging back (IDOK-1216: "背部和屁股太直了，要肥一点、臃肿一点")
  [0.714, 0.365, 0.304, 0.385, 0],
  [0.804, 0.388, 0.33, 0.398, 0],
  [0.893, 0.408, 0.341, 0.382, 0],
  [0.982, 0.406, 0.325, 0.364, 0],
  [1.072, 0.394, 0.298, 0.35, 0],
  [1.161, 0.378, 0.248, 0.337, 0],
  [1.25, 0.354, 0.212, 0.322, 0],
  [1.322, 0.33, 0.18, 0.31, 0],
  [1.393, 0.268, 0.168, 0.296, 0],
  [1.465, 0.221, 0.174, 0.27, 0],
  [1.518, 0.198, 0.197, 0.245, 0],
  [1.572, 0.186, 0.209, 0.218, 0],
  [1.607, 0.177, 0.2, 0.202, 0],
  [1.65, 0.168, 0.185, 0.18, 0],
  [1.697, 0.152, 0.163, 0.15, 0],
  [1.75, 0.116, 0.118, 0.1, 0],
  [1.772, 0.07, 0.07, 0.06, 0],
  [1.786, 0, 0, 0, 0],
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
  /** Bind-space positions before the head rest compensation: normals are computed on the shape as rendered. */
  shape: number[] = []
  col: number[] = []
  suit: number[] = []
  si: number[] = []
  sw: number[] = []
  idx: number[] = []
  /** Optional rigid map from authoring space to bind space (arms are authored hanging, see `hangToBind`). */
  xf: ((p: T.Vector3) => T.Vector3) | null = null
  /** Rest-pose skinning matrix of the head bone in bind space (identity when the rig's head sits at its bind pose). */
  headRest: T.Matrix4 | null = null
  constructor(
    readonly scale: number,
    readonly bone: (name: string) => number,
  ) {}
  vert(p: T.Vector3, color: T.Color, w: Weights, gloss: number, outline: number, region: number) {
    const s = this.scale
    const q = this.xf ? this.xf(p) : p
    // The figure's head bone is not at its bind scale at rest (glb rest scale 1.14 x refineProportions 1.06, plus a
    // shifted pivot): undo that rest transform on head-weighted vertices so the rendered head keeps the authored shape
    // instead of ballooning into an egg above the neck.
    const total = Object.values(w).reduce((acc, v) => acc + v, 0) || 1
    const h = (w.head ?? 0) / total
    let out = new T.Vector3(q.x * s, q.y * s, q.z * s)
    if (h > 0 && this.headRest) {
      const e = this.headRest.elements
      const blend = new T.Matrix4().fromArray(e.map((v, i) => v * h + (i % 5 === 0 ? 1 - h : 0)))
      out = out.applyMatrix4(blend.invert())
    }
    this.pos.push(out.x, out.y, out.z)
    this.shape.push(q.x * s, q.y * s, q.z * s)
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
    const shaped = new T.BufferGeometry()
    shaped.setAttribute('position', new T.Float32BufferAttribute(this.shape, 3))
    shaped.setIndex(this.idx)
    shaped.computeVertexNormals()
    g.setAttribute('normal', shaped.getAttribute('normal'))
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
  const leg = (1 - smooth(0.55, 0.8, p.y)) * Math.exp(-(((Math.abs(p.x) - 0.19) / 0.13) ** 2)) * 0.45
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
  // lemon toward the crown, golden mid-body, warm amber toward the bottom (sampled from the reference four-view)
  const crown = new T.Color('#fcd24a'),
    amber = new T.Color('#e9a926')
  const bodyAt = (y: number) => {
    const c = body.clone()
    if (y > 1.15) c.lerp(crown, smooth(1.15, 1.6, y))
    else c.lerp(amber, smooth(0.95, 0.55, y))
    return c
  }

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
        ring.push(b.vert(p, bodyAt(p.y), bodyWeights(p), 0, 1, R_BODY))
      }
      rings.push(ring)
    }
    b.grid(rings)
  }

  // Arms: authored in the hanging pose (bowed round the belly, hands back in at the hips, as in the four-view) and
  // rotated into the T-pose about the shoulder joint, so the rig's arms-down drop puts them back where they were drawn.
  for (const side of [1, -1]) {
    const sfx = side > 0 ? '_l' : '_r'
    const S = CANON.shoulder.clone().setX(CANON.shoulder.x * side)
    const drop = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), side * ARM_DROP)
    b.xf = p => p.clone().sub(S).applyQuaternion(drop).add(S)
    const m = (x: number, y: number, z: number) => new T.Vector3(x * side, y, z)
    const curve = new T.CatmullRomCurve3([
      m(0.17, 1.34, 0.02),
      m(0.3, 1.24, 0.035),
      m(0.4, 1.1, 0.045),
      m(0.435, 0.93, 0.055),
      m(0.425, 0.79, 0.07),
      m(0.4, 0.7, 0.085),
    ])
    const steps = 34
    const pts = curve.getSpacedPoints(steps)
    const radii = pts.map((_, i) => {
      const t = i / steps
      return 0.1 - 0.008 * smooth(0.1, 0.45, t) - 0.024 * smooth(0.45, 1, t) // sturdy upper arm, tapering to the wrist
    })
    // A plush arm swings as one piece from the shoulder: the game's run/sprint bends the human elbow ~90 degrees,
    // which made the long bowed forearm stick straight out. Only the tip follows the elbow a little.
    const armW = (t: number): Weights => {
      const a = ELBOW_FOLLOW * smooth(0.55, 1, t)
      return {[`upperarm${sfx}`]: 1 - a, [`lowerarm${sfx}`]: a}
    }
    tube(b, {
      points: pts,
      radii,
      segs: 24,
      up: new T.Vector3(0, 0, 1),
      color: (u, p) => mix(bodyAt(p.y), limb, smooth(0.93, 1.0, u)),
      weights: u => armW(u),
      region: R_ARM,
    })
    // mitten hand: palm faces the hip, three short fingers pointing down, thumb forward
    const handW: Weights = {[`upperarm${sfx}`]: 1 - ELBOW_FOLLOW, [`lowerarm${sfx}`]: ELBOW_FOLLOW}
    const down = m(-0.2, -1, 0.05).normalize()
    const across = m(1, -0.2, 0).normalize()
    const wide = new T.Vector3().crossVectors(down, across).normalize()
    if (wide.z < 0) wide.negate()
    const palm = m(0.398, 0.645, 0.09)
    const handCol = (p: T.Vector3) => mix(limb, limbDark, smooth(0.62, 0.55, p.y))
    ellipsoid(
      b,
      palm,
      [down, across, wide],
      [0.056, 0.032, 0.05],
      12,
      20,
      p => handCol(p),
      () => handW,
      R_LIMB,
      undefined,
      0.15,
    )
    for (const f of [-0.026, 0, 0.026]) {
      const p0 = palm.clone().addScaledVector(down, 0.035).addScaledVector(wide, f)
      const p1 = palm
        .clone()
        .addScaledVector(down, 0.082 + (f === 0 ? 0.006 : 0))
        .addScaledVector(wide, f * 1.35)
        .addScaledVector(across, -0.006)
      tube(b, {
        points: [p0, p0.clone().lerp(p1, 0.5), p1],
        radii: [0.019, 0.018, 0.016],
        segs: 12,
        up: across,
        squash: [1, 0.85],
        color: (_u, p) => handCol(p),
        weights: () => handW,
        gloss: 0.15,
        region: R_LIMB,
      })
    }
    const t0 = palm.clone().addScaledVector(wide, 0.04).addScaledVector(down, -0.005),
      t1 = palm.clone().addScaledVector(wide, 0.066).addScaledVector(down, 0.04).addScaledVector(across, -0.008)
    tube(b, {
      points: [t0, t0.clone().lerp(t1, 0.5), t1],
      radii: [0.02, 0.018, 0.016],
      segs: 12,
      up: across,
      color: (_u, p) => handCol(p),
      weights: () => handW,
      gloss: 0.15,
      region: R_LIMB,
    })
    b.xf = null
  }

  // Legs: thick and set wide apart under the belly (the leg mesh is offset outward from the hip bones), tapering
  // into long turned-out three-toed feet.
  for (const side of [1, -1]) {
    const sfx = side > 0 ? '_l' : '_r'
    const H = CANON.hip.clone().setX(CANON.hip.x * side),
      K = CANON.knee.clone().setX(CANON.knee.x * side),
      A = CANON.ankle.clone().setX(CANON.ankle.x * side)
    const pts: T.Vector3[] = [],
      radii: number[] = []
    const yTop = 0.66,
      yEnd = 0.07
    const out = (y: number) => LEG_OUT_TOP + (LEG_OUT_FOOT - LEG_OUT_TOP) * smooth(0.6, 0.1, y)
    for (let i = 0; i <= 30; i++) {
      const y = yTop + (yEnd - yTop) * (i / 30)
      const p = y > K.y ? H.clone().lerp(K, (H.y - y) / (H.y - K.y)) : K.clone().lerp(A, (K.y - y) / (K.y - A.y))
      if (y < A.y) p.copy(A).setY(y)
      p.x += side * out(y)
      pts.push(p)
      radii.push(0.05 + 0.006 * smooth(0.08, 0.15, y) + 0.062 * smooth(0.12, 0.62, y) ** 1.3)
    }
    const legW = (y: number): Weights => {
      const c = smooth(K.y + 0.06, K.y - 0.05, y),
        f = smooth(A.y + 0.07, A.y + 0.015, y)
      return {[`thigh${sfx}`]: 1 - c, [`calf${sfx}`]: c * (1 - f), [`foot${sfx}`]: f}
    }
    tube(b, {
      points: pts,
      radii,
      segs: 24,
      caps: [true, true],
      color: (_u, p) => mix(bodyAt(p.y), limb, smooth(0.15, 0.085, p.y)),
      weights: (_u, p) => legW(p.y),
      region: R_BODY,
    })
    const footW = (p: T.Vector3): Weights => {
      const t = smooth(CANON.ball.z - 0.03, CANON.ball.z + 0.03, p.z)
      return {[`foot${sfx}`]: 1 - t, [`ball${sfx}`]: t}
    }
    const footCol = (p: T.Vector3) => mix(new T.Color('#8f6c38'), limbDark, smooth(0.05, 0.0, p.y) * 0.7)
    const turn = 0.2 // ~11 degrees, toes out
    const X = new T.Vector3(side * Math.sin(turn), 0, Math.cos(turn)),
      Y = new T.Vector3(0, 1, 0),
      Z = new T.Vector3(Math.cos(turn), 0, -side * Math.sin(turn))
    const fc = new T.Vector3(A.x + side * LEG_OUT_FOOT, 0.046, 0.03)
    ellipsoid(
      b,
      fc,
      [X, Y, Z],
      [0.168, 0.054, 0.076],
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
      [-0.044, -0.032],
      [0, 0],
      [0.044, 0.032],
    ] as const) {
      const p0 = fc.clone().addScaledVector(X, 0.1).addScaledVector(Z, dx).setY(0.026)
      const p1 = fc
        .clone()
        .addScaledVector(X, 0.215 + (dx === 0 ? 0.015 : 0))
        .addScaledVector(Z, dx + splay)
        .setY(0.02)
      tube(b, {
        points: [p0, p0.clone().lerp(p1, 0.5), p1],
        radii: [0.029, 0.027, 0.021],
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

  // Molded eyes: glossy bulging eyeballs conforming to the head, pupils set a touch up and inward (a lively, attentive
  // look), a bright iris ring and two wet catch-lights.
  for (const side of [1, -1]) {
    const cx = 0.109 * side,
      cy = 1.663,
      R = 0.048
    const {n: n0} = onBody(cx, cy)
    const tx = new T.Vector3(0, 1, 0).cross(n0).normalize(),
      ty = new T.Vector3().crossVectors(n0, tx).normalize()
    const centre = onBody(cx, cy).p
    const rings: number[][] = []
    const RN = 22,
      SN = 44
    const lift = (rho: number) => 0.002 + 0.02 * Math.sqrt(Math.max(0, 1 - rho * rho)) // bulging eyeball
    // seen from the front, the left eye's pupil sits low-right and the right eye's low-left: both low and toward the nose
    const pupil = {x: -0.27 * side * Math.sign(tx.x || 1), y: -0.22}
    const irisHi = C(pal.iris).lerp(new T.Color('#c4d68a'), 0.35),
      irisLo = C(pal.iris),
      pupilC = C(pal.pupil),
      rimC = C(pal.irisRim)
    for (let i = 0; i <= RN; i++) {
      const rho = i / RN
      const ring: number[] = []
      const count = i === 0 ? 1 : SN
      for (let j = 0; j < count; j++) {
        const a = (j / SN) * Math.PI * 2
        const u = Math.cos(a) * rho,
          v = Math.sin(a) * rho
        const q = centre
          .clone()
          .addScaledVector(tx, u * R)
          .addScaledVector(ty, v * R)
        const s = onBody(q.x, q.y)
        const p = s.p.addScaledVector(s.n, lift(rho) - (rho > 0.97 ? 0.004 : 0))
        const dp = Math.hypot(u - pupil.x, v - pupil.y)
        const col =
          rho > 0.93
            ? rimC.clone()
            : mix(irisHi, irisLo, smooth(0.5, 0.86, dp)).lerp(rimC, smooth(0.84, 0.93, rho) * 0.6)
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
    // pupil: its own disc laid on the dome, so its edge stays round wherever it sits
    {
      const PR = 0.52,
        PS = 36
      const at = (u: number, v: number, extra: number) => {
        const q = centre
          .clone()
          .addScaledVector(tx, u * R)
          .addScaledVector(ty, v * R)
        const hs = onBody(q.x, q.y)
        return hs.p.addScaledVector(hs.n, lift(Math.hypot(u, v)) + extra)
      }
      const rings: number[][] = [[b.vert(at(pupil.x, pupil.y, 0.0007), pupilC, {head: 1}, 1, 0, R_EYE)]]
      for (const k of [0.5, 1]) {
        const ring: number[] = []
        for (let j = 0; j < PS; j++) {
          const a = (j / PS) * Math.PI * 2
          ring.push(
            b.vert(
              at(pupil.x + Math.cos(a) * PR * k, pupil.y + Math.sin(a) * PR * k, 0.0007),
              pupilC,
              {head: 1},
              1,
              0,
              R_EYE,
            ),
          )
        }
        rings.push(ring)
      }
      for (let i = 0; i + 1 < rings.length; i++)
        for (let j = 0; j < PS; j++) {
          const A = rings[i],
            B = rings[i + 1],
            j1 = (j + 1) % PS
          if (A.length === 1) b.tri(A[0], B[j], B[j1])
          else {
            b.tri(A[j], B[j], B[j1])
            b.tri(A[j], B[j1], A[j1])
          }
        }
    }
    // catch-lights: a big soft one up toward the key light, a small one opposite
    const white = new T.Color('#fdfdf6')
    for (const [u, v, r, ry] of [
      [-0.34, 0.34, 0.24, 0.2],
      [0.3, -0.3, 0.09, 0.08],
    ] as const) {
      const rho = Math.hypot(u, v)
      const hq = centre
        .clone()
        .addScaledVector(tx, u * R)
        .addScaledVector(ty, v * R)
      const hs = onBody(hq.x, hq.y)
      const hc = hs.p.addScaledVector(hs.n, lift(rho) + 0.0016)
      const c0 = b.vert(hc, white, {head: 1}, 1, 0, R_EYE)
      const ring: number[] = []
      for (let j = 0; j < 14; j++) {
        const a = (j / 14) * Math.PI * 2
        ring.push(
          b.vert(
            hc
              .clone()
              .addScaledVector(tx, Math.cos(a) * r * R)
              .addScaledVector(ty, Math.sin(a) * ry * R),
            white,
            {head: 1},
            1,
            0,
            R_EYE,
          ),
        )
      }
      for (let j = 0; j < 14; j++) b.tri(c0, ring[j], ring[(j + 1) % 14])
    }
  }

  // Smile: a thin pressed line, half-sunk into the face, curling up at the corners.
  {
    const pts: T.Vector3[] = []
    for (let i = 0; i <= 28; i++) {
      const u = -1 + (2 * i) / 28
      const x = u * 0.07,
        y = 1.574 + 0.009 * u * u + 0.006 * u * u * u * u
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
}

// ---------------------------------------------------------------- material

function suitMaterial(pal: MascotPalette) {
  const mat = new T.MeshStandardMaterial({vertexColors: true, roughness: 0.85, metalness: 0})
  const uniforms = {uBelly: {value: new T.Color(pal.belly)}}
  mat.customProgramCacheKey = () => 'mascot-suit-v8'
  mat.onBeforeCompile = (shader, renderer) => {
    // Keep the game's shared atmosphere uniforms (look/atmosphere.ts patches the fog chunk globally and installs them
    // via Material.prototype.onBeforeCompile). Without this call the in-game fog/grade uniforms stay zero and the whole
    // suit renders black (IDOK-1216 "实机里是一团黑"); the creator stage has no atmosphere, so it looked fine there.
    T.Material.prototype.onBeforeCompile.call(mat, shader, renderer)
    Object.assign(shader.uniforms, characterLight, uniforms)
    shader.vertexShader =
      'attribute vec3 aSuit; attribute vec3 aCanon; varying vec3 vSuit; varying vec3 vCanon;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSuit = aSuit; vCanon = aCanon;')
    shader.fragmentShader =
      'uniform float uRim, uContrast, uLevel; uniform vec3 uRimColor, uRimFrom, uShade, uLit, uKeyFrom, uBelly;\n' +
      'varying vec3 vSuit; varying vec3 vCanon;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
        float msAO = 1.0;
        if (vSuit.z < 0.1) {
          vec3 p = vCanon;
          // cream belly: one piece with the body, its edge blends over ~2 cm (no seam, no stitching)
          vec2 bq = abs(vec2(p.x / 0.36, (p.y - 1.025) / 0.248));
          float e = pow(pow(bq.x, 2.6) + pow(bq.y, 2.6), 1.0 / 2.6);
          float front = smoothstep(0.0, 0.1, p.z + 0.03);
          diffuseColor.rgb = mix(diffuseColor.rgb, uBelly, (1.0 - smoothstep(0.95, 1.02, e)) * front);
          // contact shading under the belly and between the legs
          msAO *= 1.0 - 0.18 * (1.0 - smoothstep(0.53, 0.68, p.y)) * smoothstep(0.05, 0.25, 0.3 - abs(p.x));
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
        // soft vinyl: the shadow side warms toward amber instead of greying (light scatters into the yellow)
        vec3 warm = mix(vec3(1.0), vec3(1.0, 0.82, 0.6), (1.0 - lit) * 0.35);
        outgoingLight = diffuseColor.rgb * tone * warm * uLevel * msAO;
        float edge = 1.0 - clamp(dot(shadeN, toEye), 0.0, 1.0);
        float rim = uRim * smoothstep(0.42, 0.95, edge) * smoothstep(-0.25, 0.55, dot(shadeN, normalize(mat3(viewMatrix) * uRimFrom)));
        outgoingLight += 0.6 * rim * uRimColor * mix(vec3(0.55), diffuseColor.rgb * 1.6 + 0.2, 0.45);
        vec3 h = normalize(keyDir + toEye);
        // broad soft sheen over the dome and belly, like a smooth soft-touch figure
        if (vSuit.z < 0.5) outgoingLight += 0.1 * uLevel * pow(max(dot(shadeN, h), 0.0), 10.0) * (diffuseColor.rgb * 0.6 + 0.4);
        // eyes and rubbery hands / feet: a crisp key highlight
        if (vSuit.x > 0.0) {
          float sp = pow(max(dot(shadeN, h), 0.0), mix(24.0, 90.0, vSuit.x));
          outgoingLight += vSuit.x * sp * mix(0.35, 0.9, vSuit.x) * uLevel;
        }
        #include <opaque_fragment>`,
        )
  }
  return mat
}

/**
 * Head skinning matrix at rest: neck at its bind pose, head at its current rest position / scale (glb rest scale and
 * character.ts refineProportions) with its bind rotation. Head rotation from poses is applied on top at runtime.
 */
function headRestMatrix(skeleton: T.Skeleton, names: string[]): T.Matrix4 {
  const iH = names.indexOf('head'),
    iN = names.indexOf('neck_01')
  const bindH = new T.Matrix4().copy(skeleton.boneInverses[iH]).invert()
  const bindN = new T.Matrix4().copy(skeleton.boneInverses[iN]).invert()
  const localBind = new T.Matrix4().copy(bindN).invert().multiply(bindH)
  const pb = new T.Vector3(),
    qb = new T.Quaternion(),
    sb = new T.Vector3()
  localBind.decompose(pb, qb, sb)
  const bone = skeleton.bones[iH]
  const localRest = new T.Matrix4().compose(bone.position, qb, bone.scale)
  return new T.Matrix4().copy(bindN).multiply(localRest).multiply(new T.Matrix4().copy(bindH).invert())
}

interface SuitAsset {
  geometry: T.BufferGeometry
  material: T.Material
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
  const headS = skeleton.bones[headIdx].scale.x
  const key = `${topId}|${names.length}|${scale.toFixed(3)}|${headS.toFixed(3)}`
  let asset = assets.get(key)
  if (!asset) {
    const b = new Builder(scale, n => names.indexOf(n))
    b.headRest = headRestMatrix(skeleton, names)
    buildSuit(b, pal)
    asset = {geometry: b.geometry(), material: suitMaterial(pal)}
    assets.set(key, asset)
  }
  return asset
}

/** Builds the suit mesh bound to `base`'s skeleton, or null if the rig lacks the humanoid bones. */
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
