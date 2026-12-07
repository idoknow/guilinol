// Triangle index of the connectivity audit (scripts/audit-connectivity.mjs): drawn triangles bucketed on a plan grid,
// tile-local metres, with height lookups and vertical-face coverage queries.
export class TriIndex {
  constructor(cell = 4) {
    this.cell = cell
    this.dim = Math.ceil(256 / cell) + 2
    this.buckets = new Map()
    this.tris = []
    this.tags = []
  }
  add(ax, ay, az, bx, by, bz, cx, cy, cz, tag) {
    const id = this.tags.length
    this.tris.push(ax, ay, az, bx, by, bz, cx, cy, cz)
    this.tags.push(tag)
    const c = this.cell,
      d = this.dim
    const x0 = Math.max(-1, Math.floor(Math.min(ax, bx, cx) / c)),
      x1 = Math.min(d - 2, Math.floor(Math.max(ax, bx, cx) / c))
    const z0 = Math.max(-1, Math.floor(Math.min(az, bz, cz) / c)),
      z1 = Math.min(d - 2, Math.floor(Math.max(az, bz, cz) / c))
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const k = (z + 1) * d + x + 1
        let list = this.buckets.get(k)
        if (!list) {
          list = []
          this.buckets.set(k, list)
        }
        list.push(id)
      }
  }
  /** Every triangle covering (x, z): [{y, tag, id}], highest first. */
  at(x, z, out = []) {
    out.length = 0
    const list = this.buckets.get((Math.floor(z / this.cell) + 1) * this.dim + Math.floor(x / this.cell) + 1)
    if (!list) return out
    const t = this.tris
    for (const id of list) {
      const o = id * 9
      const ax = t[o],
        az = t[o + 2],
        bx = t[o + 3],
        bz = t[o + 5],
        cx = t[o + 6],
        cz = t[o + 8]
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
      if (Math.abs(det) < 1e-9) continue
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det,
        l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det,
        l3 = 1 - l1 - l2
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue
      out.push({y: l1 * t[o + 1] + l2 * t[o + 4] + l3 * t[o + 7], tag: this.tags[id], id})
    }
    return out.sort((a, b) => b.y - a.y)
  }
  /** Whether a triangle (with `tag`) passes within r of (x, z) in plan and spans heights lo..hi (a vertical face). */
  nearEdge(x, z, r, lo, hi, tag) {
    const list = this.buckets.get((Math.floor(z / this.cell) + 1) * this.dim + Math.floor(x / this.cell) + 1)
    if (!list) return false
    const t = this.tris
    for (const id of list) {
      const o = id * 9
      // the face must reach from the surface (≥ hi) down to the ground (≤ lo)
      if (
        (tag !== undefined && this.tags[id] !== tag) ||
        Math.max(t[o + 1], t[o + 4], t[o + 7]) < hi ||
        Math.min(t[o + 1], t[o + 4], t[o + 7]) > lo
      )
        continue
      for (let k = 0; k < 3; k++) {
        const ax = t[o + k * 3],
          az = t[o + k * 3 + 2],
          bx = t[o + ((k + 1) % 3) * 3],
          bz = t[o + ((k + 1) % 3) * 3 + 2]
        const dx = bx - ax,
          dz = bz - az,
          l2 = dx * dx + dz * dz
        const u = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0
        if ((x - ax - u * dx) ** 2 + (z - az - u * dz) ** 2 <= r * r) return true
      }
    }
    return false
  }
  /**
   * Whether the vertical faces passing within r of (x, z) in plan together cover heights lo..hi with no gap over `gap`
   * (a kerb face above a skirt counts). Each face contributes the heights of its edges at their closest plan point.
   */
  covers(x, z, r, lo, hi, gap = 0.06) {
    const list = this.buckets.get((Math.floor(z / this.cell) + 1) * this.dim + Math.floor(x / this.cell) + 1)
    if (!list) return false
    const t = this.tris,
      spans = []
    for (const id of list) {
      const o = id * 9
      if (Math.max(t[o + 1], t[o + 4], t[o + 7]) < lo || Math.min(t[o + 1], t[o + 4], t[o + 7]) > hi) continue
      let a = Infinity,
        b = -Infinity
      for (let k = 0; k < 3; k++) {
        const p = o + k * 3,
          q = o + ((k + 1) % 3) * 3
        const ax = t[p],
          az = t[p + 2],
          dx = t[q] - ax,
          dz = t[q + 2] - az,
          l2 = dx * dx + dz * dz
        if (l2 < 1e-6) {
          // a vertical edge: its whole height stands at one plan point
          if ((x - ax) ** 2 + (z - az) ** 2 <= r * r) {
            a = Math.min(a, t[p + 1], t[q + 1])
            b = Math.max(b, t[p + 1], t[q + 1])
          }
          continue
        }
        const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
        if ((x - ax - u * dx) ** 2 + (z - az - u * dz) ** 2 > r * r) continue
        const y = t[p + 1] + (t[q + 1] - t[p + 1]) * u
        a = Math.min(a, y)
        b = Math.max(b, y)
      }
      if (b > a) spans.push([a, b])
    }
    spans.sort((m, n) => m[0] - n[0])
    let reach = lo
    for (const [a, b] of spans) {
      if (a > reach + gap) break
      reach = Math.max(reach, b)
      if (reach >= hi) return true
    }
    return reach >= hi
  }
  /** Highest surface within [lo, hi] at (x, z), or null. */
  within(x, z, lo, hi) {
    if (!this.scratch) this.scratch = []
    for (const hit of this.at(x, z, this.scratch)) if (hit.y <= hi && hit.y >= lo) return hit
    return null
  }
}
