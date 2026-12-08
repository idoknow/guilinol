// Vehicle axle kinematics (kinematic bicycle model) shared by the traffic core and the bus renderer.
//
// A vehicle is two axles a wheelbase W apart. The REAR axle is dragged behind the front one like a
// trailer: each step it moves straight toward the front axle so their distance stays W (a
// tractrix), so the rear wheels never slide sideways. The body heading is rear → front. On a curve
// the rear therefore cuts inside the front's arc (≈ R − √(R² − W²)) and the nose turns before the
// tail, like a real vehicle.
//
// Where the front axle goes is the driver's line, chosen by `follow` (0…1):
//   0 — front axle on the lane line: the rear cuts inside (≈ 1 m for a car in a tight junction turn).
//       Cars use 0.3: still ≈ 1 m inside the nose's track, but the body stays within the lane.
//   1 — "take the corner wide": front axle W ahead of the rear axle's line point along the line's
//       tangent there. The rear axle then tracks the lane line itself and the nose swings out, so a
//       bus's tail stays off the inner kerb.
// Lateral offsets (lane change, bypass, kerb pull-in) are applied by the caller.
//
// Pure functions, no state of their own: the caller keeps `{rx, rz}` (rear axle) per vehicle.
// Coordinates: x east, z south.

/** Half-span (m) of the chord used as the line's tangent at the rear axle (smooths polyline corners). */
export const TANGENT_SPAN = 3
/** Largest distance (m) the front axle is taken off the line. */
export const MAX_SWING = 3
/** Tractrix sub-step (m of front-axle travel). */
const SUB_STEP = 0.5

/**
 * Axle layout from body length: cars 60 % wheelbase / 19 % front overhang (4.6 m → 2.76 / 0.87 m),
 * follow 0.3; vehicles ≥ 8 m (buses) 47 % / 27 % (12 m → 5.64 / 3.24 m; the 10.5 m bus
 * model → 4.94 / 2.84 m), follow 1 (rear axle on the line).
 */
export function axleSpec(length) {
  const long = length >= 8
  return {wheelbase: length * (long ? 0.47 : 0.6), frontHang: length * (long ? 0.27 : 0.19), follow: long ? 1 : 0.3}
}

/**
 * Front-axle target. `p` = line point at the front axle's arc position; `q` = line point one
 * wheelbase behind it (the rear axle's), `a` / `b` = line points TANGENT_SPAN before / after `q`.
 * Each is {x, z}. The swing off the line is capped at MAX_SWING (a cusp in the line data would
 * otherwise throw the nose metres sideways). Writes {x, z} into `out`.
 */
export function frontAxle(p, q, a, b, wheelbase, follow, out) {
  out.x = p.x
  out.z = p.z
  if (follow > 0) {
    const tx = b.x - a.x,
      tz = b.z - a.z
    const tl = Math.hypot(tx, tz) || 1
    let ox = follow * (q.x + (tx / tl) * wheelbase - p.x),
      oz = follow * (q.z + (tz / tl) * wheelbase - p.z)
    const ol = Math.hypot(ox, oz)
    if (ol > MAX_SWING) {
      ox *= MAX_SWING / ol
      oz *= MAX_SWING / ol
    }
    out.x += ox
    out.z += oz
  }
  return out
}

/**
 * Drags the rear axle `st = {rx, rz}` after a front axle that moved from (px, pz) to (fx, fz),
 * in ≤ 0.5 m sub-steps (the front is taken to move in a straight line between the two).
 */
export function trailAxle(st, px, pz, fx, fz, wheelbase) {
  const move = Math.hypot(fx - px, fz - pz)
  const n = Math.min(256, Math.max(1, Math.ceil(move / SUB_STEP)))
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const qx = px + (fx - px) * t,
      qz = pz + (fz - pz) * t
    const dx = qx - st.rx,
      dz = qz - st.rz
    const d = Math.hypot(dx, dz)
    if (d < 1e-6) continue
    st.rx = qx - (dx / d) * wheelbase
    st.rz = qz - (dz / d) * wheelbase
  }
  return st
}

/** Lead-in (m) before a baked block: the trailing rear axle has settled after ≥ 6 wheelbases. */
export const BAKE_LEAD = 30

/**
 * Bakes the axle track for front-axle arc positions [from, from + count·step) along a line (the bus
 * renderer: the pose is then a pure function of the arc position the server sends). `at(s, out)`
 * fills `out = {x, z}` with the driven line's point (lateral offsets such as bus bays included) at
 * any arc length s (the caller wraps closed lines); it is called once per `step` m and
 * interpolated in between. The rear axle starts BAKE_LEAD m earlier on the line's tangent.
 * Returns Float32Array [fx, fz, rx, rz] per sample.
 */
export function bakeAxleTrack(at, from, count, {wheelbase, follow, step = 0.5}) {
  const back = BAKE_LEAD + wheelbase + TANGENT_SPAN
  const start = from - back
  const m = Math.ceil(back / step) + count + 1
  const lx = new Float64Array(m),
    lz = new Float64Array(m)
  const o = {x: 0, z: 0}
  for (let i = 0; i < m; i++) {
    at(start + i * step, o)
    lx[i] = o.x
    lz[i] = o.z
  }
  const line = (s, out) => {
    const u = Math.max(0, Math.min(m - 1.000001, (s - start) / step))
    const i0 = Math.floor(u),
      t = u - i0
    out.x = lx[i0] + (lx[i0 + 1] - lx[i0]) * t
    out.z = lz[i0] + (lz[i0 + 1] - lz[i0]) * t
    return out
  }
  const out = new Float32Array(count * 4)
  const p = {x: 0, z: 0},
    q = {x: 0, z: 0},
    a = {x: 0, z: 0},
    b = {x: 0, z: 0},
    f = {x: 0, z: 0}
  const st = {rx: 0, rz: 0}
  let fx = 0,
    fz = 0
  const lead = Math.ceil(BAKE_LEAD / step)
  for (let i = -lead; i < count; i++) {
    const s = from + i * step
    line(s, p)
    line(s - wheelbase, q)
    line(s - wheelbase - TANGENT_SPAN, a)
    line(s - wheelbase + TANGENT_SPAN, b)
    frontAxle(p, q, a, b, wheelbase, follow, f)
    if (i === -lead) {
      const tl = Math.hypot(b.x - a.x, b.z - a.z) || 1
      st.rx = f.x - ((b.x - a.x) / tl) * wheelbase
      st.rz = f.z - ((b.z - a.z) / tl) * wheelbase
    } else trailAxle(st, fx, fz, f.x, f.z, wheelbase)
    fx = f.x
    fz = f.z
    if (i >= 0) {
      out[i * 4] = fx
      out[i * 4 + 1] = fz
      out[i * 4 + 2] = st.rx
      out[i * 4 + 3] = st.rz
    }
  }
  return out
}
