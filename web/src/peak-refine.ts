// Load-time refinement of procedural karst peaks (IDOK-1215).
//
// The world pack stores every procedural peak as 12 rings × 128 segments plus a cap vertex
// (pipeline/karst.py `mesh` / `ring_faces`). That is enough for the silhouette from far away but
// reads as a faceted cylinder up close. Here the near LOD of such a peak is resampled to
// 32 rings × 256 segments with smooth (4-point / Catmull-Rom) interpolation, then the exposed
// limestone is carved with vertical solution grooves, bedding ledges and crag noise.
//
// Invariants kept for the rest of the game:
// - ring 0 (buried skirt) and ring 1 (where the peak meets the street) are copied unchanged, and the
//   carving fades in over the first 12 m above ring 1, so roads, pavements and tunnel mouths at the
//   foot are untouched;
// - only limestone (rock weight ≥ .55) is carved and mostly inward (−4…+1.2 m), so the trees the
//   pipeline plants on vegetated faces stay rooted;
// - the output is an ordinary indexed mesh; colliders, raycasts and peak-bores use it as before.

export const RING_SEGMENTS = 128
export const RING_LEVELS = 12
const OUT_SEGMENTS = 256
const SUBDIVIDE = 3 // rings per original interval above ring 1

export interface PeakLevel {
  /** local positions relative to the peak centre, xyz */
  pos: Float32Array
  /** smooth vertex normals, int8 × 127 */
  norm: Int8Array
  /** rock weight, height weight (0–255) per vertex */
  weights: Uint8Array
  /** shading hint per vertex: 0 = none, 1 = deepest groove */
  groove: Float32Array
  index: Uint32Array
}

let canonical: Uint16Array | null = null
function canonicalFaces() {
  if (!canonical) canonical = Uint16Array.from(ringFaces(RING_SEGMENTS, RING_LEVELS))
  return canonical
}

/** Same layout and winding as pipeline/karst.py `ring_faces`. */
export function ringFaces(segments: number, levels: number) {
  const faces = new Uint32Array(((levels - 1) * segments * 2 + segments) * 3)
  let k = 0
  for (let level = 0; level < levels - 1; level++) {
    for (let i = 0; i < segments; i++) {
      const a = level * segments + i,
        b = level * segments + ((i + 1) % segments)
      faces[k++] = a
      faces[k++] = a + segments
      faces[k++] = b
      faces[k++] = b
      faces[k++] = a + segments
      faces[k++] = b + segments
    }
  }
  const cap = levels * segments
  for (let i = 0; i < segments; i++) {
    faces[k++] = cap - segments + i
    faces[k++] = cap
    faces[k++] = cap - segments + ((i + 1) % segments)
  }
  return faces
}

/** True when a near-LOD peak uses the plain ring template (not 伏波山/明月峰-style site meshes). */
export function isRingPeak(vertices: number, template: ArrayLike<number>) {
  if (vertices !== RING_LEVELS * RING_SEGMENTS + 1) return false
  const ref = canonicalFaces()
  if (template.length !== ref.length) return false
  for (let i = 0; i < ref.length; i++) if (template[i] !== ref[i]) return false
  return true
}

export function refinedVertexCount() {
  return (2 + (RING_LEVELS - 2) * SUBDIVIDE) * OUT_SEGMENTS + 1
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const hash2 = (x: number, z: number) => {
  const v = Math.sin(x * 127.1 + z * 311.7) * 43758.5453
  return v - Math.floor(v)
}
function vnoise(x: number, z: number) {
  const ix = Math.floor(x),
    iz = Math.floor(z),
    fx = x - ix,
    fz = z - iz
  const u = fx * fx * (3 - 2 * fx),
    v = fz * fz * (3 - 2 * fz)
  const a = hash2(ix, iz),
    b = hash2(ix + 1, iz),
    c = hash2(ix, iz + 1),
    d = hash2(ix + 1, iz + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}
const fbm = (x: number, z: number) =>
  vnoise(x, z) * 0.55 + vnoise(x * 2.07 + 5.3, z * 2.07 - 1.7) * 0.3 + vnoise(x * 4.3 - 9.1, z * 4.3 + 3.3) * 0.15

// Catmull-Rom weights for parameter t in [0,1] between p1 and p2.
function cr(t: number): [number, number, number, number] {
  const t2 = t * t,
    t3 = t2 * t
  return [0.5 * (-t3 + 2 * t2 - t), 0.5 * (3 * t3 - 5 * t2 + 2), 0.5 * (-3 * t3 + 4 * t2 + t), 0.5 * (t3 - t2)]
}

/**
 * Refine one ring peak.
 * @param src local positions (12×128+1 vertices, xyz)
 * @param srcWeights rock/height weights (2 bytes per vertex)
 * @param seed per-peak phase so neighbouring peaks don't share a pattern
 */
export function refineRingPeak(src: Float32Array, srcWeights: Uint8Array, seed: number): PeakLevel {
  const S0 = RING_SEGMENTS,
    S = OUT_SEGMENTS
  // 1. horizontal: 128 → 256 per ring (4-point interpolating subdivision, periodic)
  const hz = new Float32Array(RING_LEVELS * S * 3)
  const hw = new Float32Array(RING_LEVELS * S * 2)
  for (let level = 0; level < RING_LEVELS; level++) {
    for (let i = 0; i < S0; i++) {
      const at = (j: number) => (level * S0 + ((j + S0) % S0)) * 3
      const p0 = at(i - 1),
        p1 = at(i),
        p2 = at(i + 1),
        p3 = at(i + 2)
      const o = (level * S + 2 * i) * 3
      for (let k = 0; k < 3; k++) {
        hz[o + k] = src[p1 + k]
        hz[o + 3 + k] = (-src[p0 + k] + 9 * src[p1 + k] + 9 * src[p2 + k] - src[p3 + k]) / 16
      }
      // Skirt and base rings must not bulge past the original foot: use linear midpoints there.
      if (level < 2) for (let k = 0; k < 3; k++) hz[o + 3 + k] = (src[p1 + k] + src[p2 + k]) / 2
      const w1 = (level * S0 + i) * 2,
        w2 = (level * S0 + ((i + 1) % S0)) * 2
      const ow = (level * S + 2 * i) * 2
      for (let k = 0; k < 2; k++) {
        hw[ow + k] = srcWeights[w1 + k]
        hw[ow + 2 + k] = (srcWeights[w1 + k] + srcWeights[w2 + k]) / 2
      }
    }
  }
  // 2. vertical: keep rings 0 and 1, insert SUBDIVIDE-1 rings in every interval above ring 1
  const levels = 2 + (RING_LEVELS - 2) * SUBDIVIDE
  const count = levels * S + 1
  const pos = new Float32Array(count * 3)
  const w = new Float32Array(count * 2)
  const ringOf = new Float32Array(levels) // fractional original ring index
  let out = 0
  const emit = (fn: (i: number, p: Float32Array, o: number, wo: number) => void, ring: number) => {
    ringOf[out] = ring
    for (let i = 0; i < S; i++) fn(i, pos, (out * S + i) * 3, (out * S + i) * 2)
    out++
  }
  const copyRing = (level: number) =>
    emit((i, p, o, wo) => {
      const s = (level * S + i) * 3
      p[o] = hz[s]
      p[o + 1] = hz[s + 1]
      p[o + 2] = hz[s + 2]
      w[wo] = hw[(level * S + i) * 2]
      w[wo + 1] = hw[(level * S + i) * 2 + 1]
    }, level)
  copyRing(0)
  copyRing(1)
  const capSrc = RING_LEVELS * S0 * 3
  for (let a = 1; a < RING_LEVELS - 1; a++) {
    const b = a + 1
    for (let step = 1; step <= SUBDIVIDE; step++) {
      if (step === SUBDIVIDE) {
        copyRing(b)
        continue
      }
      const t = step / SUBDIVIDE
      const [c0, c1, c2, c3] = cr(t)
      emit((i, p, o, wo) => {
        const r1 = (a * S + i) * 3,
          r2 = (b * S + i) * 3
        // neighbours: below ring a is a-1 (≥1 so the skirt never shapes the wall); above b is b+1 or the cap
        const r0 = (Math.max(1, a - 1) * S + i) * 3
        for (let k = 0; k < 3; k++) {
          const v0 = hz[r0 + k],
            v1 = hz[r1 + k],
            v2 = hz[r2 + k]
          let v3: number
          if (b + 1 < RING_LEVELS) v3 = hz[((b + 1) * S + i) * 3 + k]
          else v3 = k === 1 ? src[capSrc + 1] : v2 + (v2 - v1) * 0.35 // toward the summit, damped
          p[o + k] = c0 * v0 + c1 * v1 + c2 * v2 + c3 * v3
        }
        // Never let the interpolated wall dip below the lower ring or rise above the upper one.
        const lo = Math.min(hz[r1 + 1], hz[r2 + 1]),
          hi = Math.max(hz[r1 + 1], hz[r2 + 1])
        p[o + 1] = clamp(p[o + 1], lo, hi)
        const wa = (a * S + i) * 2,
          wb = (b * S + i) * 2
        w[wo] = hw[wa] + (hw[wb] - hw[wa]) * t
        w[wo + 1] = hw[wa + 1] + (hw[wb + 1] - hw[wa + 1]) * t
      }, a + t)
    }
  }
  const cap = levels * S
  pos[cap * 3] = src[capSrc]
  pos[cap * 3 + 1] = src[capSrc + 1]
  pos[cap * 3 + 2] = src[capSrc + 2]
  w[cap * 2] = srcWeights[RING_LEVELS * S0 * 2]
  w[cap * 2 + 1] = srcWeights[RING_LEVELS * S0 * 2 + 1]

  // 3. carve the limestone
  let meanRadius = 0
  for (let i = 0; i < S; i++) meanRadius += Math.hypot(pos[(S + i) * 3], pos[(S + i) * 3 + 2])
  meanRadius /= S
  const summit = pos[cap * 3 + 1]
  const phase = seed * 97.13
  const groove = new Float32Array(count)
  const flutePitch = 7.5 + 3 * hash2(seed, 1.7) // metres between grooves
  const bedding = 9 + 5 * hash2(seed, 4.1) // metres between bedding planes
  for (let level = 2; level < levels; level++) {
    for (let i = 0; i < S; i++) {
      const v = level * S + i
      const o = v * 3
      const x = pos[o],
        y = pos[o + 1],
        z = pos[o + 2]
      const base = pos[(S + i) * 3 + 1]
      const above = y - base
      const relief = Math.max(1, summit - base)
      const rock = w[v * 2] / 255
      const mask = smooth(0.55, 0.85, rock) * smooth(3, 12, above) * (1 - smooth(0.9, 1, above / relief))
      const angle = Math.atan2(z, x)
      const s = angle * meanRadius // arc length around the peak, metres
      if (mask <= 0) {
        // Vegetated faces: canopy and soil pockets bulge outward only (planted trees sink, never float).
        const leafy = smooth(8, 16, above) * (1 - smooth(0.4, 0.55, rock)) * (1 - smooth(0.92, 1, above / relief))
        if (leafy > 0) {
          const lump = Math.max(0, fbm(s / 11 + phase, y / 9) - 0.42) * 2.2 * leafy
          const r = Math.hypot(x, z)
          if (r > 1e-3) {
            pos[o] = x + (x / r) * lump
            pos[o + 2] = z + (z / r) * lump
          }
        }
        continue
      }
      // Vertical solution grooves wander a little with height.
      const warp = 1.6 * (vnoise(s / 23 + phase, y / 31) - 0.5) + 0.45 * Math.sin(y / 17 + phase)
      const fl = Math.abs(Math.sin(Math.PI * (s / flutePitch + warp)))
      const g = (1 - fl) ** 2.4 * (0.55 + 0.45 * vnoise(s / 15 - phase, y / 40))
      // Bedding ledges: a short step out at each plane, then the face leans back in.
      const layer = y / bedding + 0.35 * vnoise(s / 45 + phase, y / 60)
      const f = layer - Math.floor(layer)
      const ledge = smooth(0, 0.18, f) * (1 - f) - 0.35
      // Crags: big lumpy blocks + smaller breakage.
      const crag = fbm(s / 17 + phase, y / 14) - 0.5
      const d = clamp(-2.4 * g + 1.5 * ledge + 3.2 * crag, -4, 1.2) * mask
      const r = Math.hypot(x, z)
      if (r > 1e-3) {
        pos[o] = x + (x / r) * d
        pos[o + 2] = z + (z / r) * d
      }
      pos[o + 1] = y + 0.6 * crag * mask
      groove[v] = clamp(g * mask * 1.2 + (ledge < -0.25 ? 0.25 * mask : 0), 0, 1)
    }
  }

  // 4. smooth normals (area weighted) on the refined topology
  const index = ringFaces(S, levels)
  const acc = new Float32Array(count * 3)
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3,
      b = index[t + 1] * 3,
      c = index[t + 2] * 3
    const ux = pos[b] - pos[a],
      uy = pos[b + 1] - pos[a + 1],
      uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a],
      vy = pos[c + 1] - pos[a + 1],
      vz = pos[c + 2] - pos[a + 2]
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx
    acc[a] += nx
    acc[a + 1] += ny
    acc[a + 2] += nz
    acc[b] += nx
    acc[b + 1] += ny
    acc[b + 2] += nz
    acc[c] += nx
    acc[c + 1] += ny
    acc[c + 2] += nz
  }
  // Orient outward whatever the template winding is: compare with the radial direction mid-wall.
  let outward = 0
  for (let i = 0; i < S; i++) {
    const o = (Math.floor(levels / 2) * S + i) * 3
    outward += acc[o] * pos[o] + acc[o + 2] * pos[o + 2]
  }
  const sign = outward < 0 ? -1 : 1
  const norm = new Int8Array(count * 3)
  for (let v = 0; v < count; v++) {
    const o = v * 3
    const len = (Math.hypot(acc[o], acc[o + 1], acc[o + 2]) || 1) * sign
    norm[o] = Math.round((acc[o] / len) * 127)
    norm[o + 1] = Math.round((acc[o + 1] / len) * 127)
    norm[o + 2] = Math.round((acc[o + 2] / len) * 127)
  }
  const weights = new Uint8Array(count * 2)
  for (let k = 0; k < weights.length; k++) weights[k] = Math.round(clamp(w[k], 0, 255))
  return {pos, norm, weights, groove, index}
}
