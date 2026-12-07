// IDOK-1163 — vehicle ↔ pedestrian conflict tests shared by the vehicle core (vehicles.mjs) and the
// pedestrian core (pedestrians.mjs). One judgement for both sides: a vehicle stops for a walker this
// function calls "in its path", and a walker only steps out when no vehicle is "committed" (too close to
// stop). Pure functions, no state.

/** Deceleration (m/s²) a walker assumes a driver can still use; vehicles brake up to 6 m/s². */
export const PED_SAFE_BRAKE = 4
/** The vehicle core stops this far (m) before a crosswalk with walkers on it. */
export const CROSSWALK_STOP = 3

/**
 * Is pedestrian `p` ({x, z, vx?, vz?}) on, or stepping into, a vehicle path that crosses a crosswalk at
 * `hit` ({x, z}: where the path crosses the crosswalk line)? `half` = half the vehicle path width (m).
 */
export function pedInPath(p, hit, half) {
  const d = Math.hypot(p.x - hit.x, p.z - hit.z)
  if (d <= half + 1.5) return true
  // Walking toward the vehicle's path within 6 m.
  if (d < 6 && p.vx != null) {
    const toward = ((hit.x - p.x) * p.vx + (hit.z - p.z) * (p.vz ?? 0)) / (d || 1)
    if (toward > 0.4) return true
  }
  return false
}

/**
 * Distance (m) from a vehicle's front bumper to where its heading ray meets the band around segment
 * a→b (`pad` metres either side of the segment ends), or null when it doesn't. Negative = the front is
 * already past the line; the body may still cover it.
 */
export function rayToSegment(vx, vz, hx, hz, ax, az, bx, bz, pad = 1.5) {
  const ex = bx - ax,
    ez = bz - az
  const len = Math.hypot(ex, ez) || 1
  const ux = ex / len,
    uz = ez / len
  const denom = hx * uz - hz * ux
  if (Math.abs(denom) < 1e-6) return null
  // Solve v + t·h = a + u·w.
  const qx = ax - vx,
    qz = az - vz
  const t = (qx * uz - qz * ux) / denom
  const w = (qx * hz - qz * hx) / denom
  if (w < -pad || w > len + pad) return null
  return t
}

/** Distance from point (px, pz) to segment a→b. */
function segDist(px, pz, ax, az, bx, bz) {
  const ex = bx - ax,
    ez = bz - az
  const l2 = ex * ex + ez * ez || 1
  const t = Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / l2))
  return Math.hypot(px - ax - ex * t, pz - az - ez * t)
}

/**
 * Is vehicle `v` a threat to someone stepping onto crossing a→b now? True when its body covers the
 * crossing, or it is heading for it and cannot stop before it at PED_SAFE_BRAKE (0.3 s reaction).
 * Vehicles of the vehicle core are judged along their planned path (`v.path`, edges with `crossings`), so a
 * turning car counts before it has turned; anything else ({x, z, hx, hz, v, length?, width?}, x/z = body
 * centre) along its heading.
 */
export function vehicleCommitted(v, ax, az, bx, bz) {
  const length = v.length ?? 4.5
  const stop = (v.v * v.v) / (2 * PED_SAFE_BRAKE) + v.v * 0.3
  if (v.path && v.edge) {
    let base = -v.s
    for (const e of v.path) {
      if (base > 45) break
      for (const hit of e.crossings ?? []) {
        if (segDist(hit.x, hit.z, ax, az, bx, bz) > 1.5) continue
        const d = base + hit.s
        if (d < -length - 1.5) continue
        if (d <= 0.5) return true
        return v.v >= 0.5 && stop > d - CROSSWALK_STOP - 0.5
      }
      base += e.len
    }
    return false
  }
  const halfLen = length / 2
  const fx = v.x + v.hx * halfLen,
    fz = v.z + v.hz * halfLen
  const t = rayToSegment(fx, fz, v.hx, v.hz, ax, az, bx, bz, (v.width ?? 1.8) / 2 + 0.6)
  if (t == null) return false
  // Body over the crossing (front past it, rear not yet).
  if (t <= 0.5 && t >= -length - 1.5) return true
  if (t < 0 || v.v < 0.5) return false
  return stop > t - CROSSWALK_STOP - 0.5
}
