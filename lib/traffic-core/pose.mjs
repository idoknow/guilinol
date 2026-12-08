// Vehicle pose for the traffic core (vehicles.mjs): where the body is, given where the vehicle is on
// the network (`edge`, `s` = front bumper along it, `lateral` offset).
//
// Kinematic bicycle model (./axles.mjs): the front axle drives the line (`follow` 1 — buses — takes
// corners wide so the rear axle tracks the line), the rear axle trails it, heading = rear → front.
// The reported pose (`x`, `z`, `yaw`, `hx`, `hz`) is the body centre. Lateral offsets (lane change,
// bypass, kerb pull-in; always on straight lanes) shift the whole body sideways.
//
// Per-vehicle state kept here: `fx`/`fz` front axle and `rx`/`rz` rear axle (both without the
// lateral offset), `poseEdge`/`poseS`/`poseLat` (edge, s and lateral at the last pose).
import {TANGENT_SPAN, frontAxle, trailAxle} from './axles.mjs'
import {clamp, lerp, polyPose} from './network.mjs'

export function edgePose(edge, s, out) {
  if (edge.type === 'lane') {
    out.x = edge.ax + edge.dx * s
    out.z = edge.az + edge.dz * s
    out.dx = edge.dx
    out.dz = edge.dz
    return out
  }
  return polyPose(edge.poly, s, out)
}

/** Road height at `s` on an edge (lane `heights` profile; connectors blend their ends); null if unknown. */
export function heightOf(edge, s) {
  if (edge.type === 'conn') {
    const a = heightOf(edge.from, edge.from.len),
      b = heightOf(edge.to, 0)
    return a == null || b == null ? (a ?? b) : lerp(a, b, clamp(s / edge.len, 0, 1))
  }
  const h = edge.heights
  if (!h || h.length < 2) return null
  const t = clamp((edge.trim + s) / edge.fullLen, 0, 1)
  if (t <= h[0]) return h[1]
  for (let i = 2; i < h.length; i += 2)
    if (t <= h[i]) return lerp(h[i - 1], h[i + 1], (t - h[i - 2]) / Math.max(h[i] - h[i - 2], 1e-6))
  return h[h.length - 1]
}

/** Centre-line point `d` m from the front bumper (< 0 behind) along prevEdge → edge → path ahead. */
function lineAt(vehicle, d, out) {
  let edge = vehicle.edge,
    s = vehicle.s + d
  if (s < 0 && vehicle.prevEdge) {
    edge = vehicle.prevEdge
    s += edge.len
  }
  if (s > edge.len)
    for (let k = vehicle.path?.indexOf(edge) ?? -1; s > edge.len; ) {
      const next = k >= 0 ? vehicle.path[++k] : edge.type === 'conn' ? edge.to : null
      if (!next) break
      s -= edge.len
      edge = next
    }
  edgePose(edge, clamp(s, 0, edge.len), out)
  if (!out.dx && !out.dz) {
    // Zero-length connector piece: no direction of its own.
    out.dx = vehicle.hx || vehicle.hz ? vehicle.hx : 1
    out.dz = vehicle.hx || vehicle.hz ? vehicle.hz : 0
  }
  if (s < 0) {
    // Behind the known line (spawned near a lane start): extend it straight.
    out.x += out.dx * s
    out.z += out.dz * s
  }
  return out
}

const P = {x: 0, z: 0, dx: 1, dz: 0},
  Q = {x: 0, z: 0, dx: 1, dz: 0},
  A = {x: 0, z: 0, dx: 1, dz: 0},
  B = {x: 0, z: 0, dx: 1, dz: 0},
  F = {x: 0, z: 0}

/** Updates `x`, `y`, `z`, `hx`, `hz`, `yaw` of a core vehicle from its network position. */
export function poseVehicle(vehicle) {
  // Standing still (same edge, s and offset): nothing moved.
  if (
    vehicle.rx != null &&
    vehicle.s === vehicle.poseS &&
    vehicle.edge === vehicle.poseEdge &&
    vehicle.lateral === vehicle.poseLat
  )
    return
  vehicle.poseS = vehicle.s
  const {wheelbase: W, frontHang} = vehicle
  lineAt(vehicle, -frontHang, P)
  // On a straight lane the wide line is the line itself: only look back on curves.
  const follow = vehicle.edge.type === 'lane' && vehicle.s - frontHang - W - TANGENT_SPAN >= 0 ? 0 : vehicle.follow
  if (follow > 0) {
    lineAt(vehicle, -frontHang - W, Q)
    lineAt(vehicle, -frontHang - W - TANGENT_SPAN, A)
    lineAt(vehicle, -frontHang - W + TANGENT_SPAN, B)
  }
  const {x: fx, z: fz} = frontAxle(P, Q, A, B, W, follow, F)
  const prev = vehicle.poseEdge
  if (prev && prev !== vehicle.edge && prev.type === 'lane' && prev.link && prev.link === vehicle.edge.link) {
    // Lane change committed: the line jumped to the sibling lane and `lateral` jumped the other way
    // so the body stays put. Move the stored axles with the line, or the rear would swing round.
    const jump = vehicle.poseLat - vehicle.lateral
    const sx = -P.dz * jump,
      sz = P.dx * jump
    vehicle.fx += sx
    vehicle.fz += sz
    vehicle.rx += sx
    vehicle.rz += sz
  }
  vehicle.poseEdge = vehicle.edge
  vehicle.poseLat = vehicle.lateral
  if (vehicle.rx == null || Math.hypot(fx - vehicle.fx, fz - vehicle.fz) > 15) {
    vehicle.rx = fx - P.dx * W
    vehicle.rz = fz - P.dz * W
  } else trailAxle(vehicle, vehicle.fx, vehicle.fz, fx, fz, W)
  vehicle.fx = fx
  vehicle.fz = fz
  const hx = (fx - vehicle.rx) / W,
    hz = (fz - vehicle.rz) / W
  const back = vehicle.length / 2 - frontHang
  vehicle.x = fx - hx * back - P.dz * vehicle.lateral
  vehicle.z = fz - hz * back + P.dx * vehicle.lateral
  let s = vehicle.s - vehicle.length / 2,
    edge = vehicle.edge
  if (s < 0 && vehicle.prevEdge) {
    edge = vehicle.prevEdge
    s += edge.len
  }
  vehicle.y = heightOf(edge, Math.max(0, s))
  vehicle.hx = hx
  vehicle.hz = hz
  vehicle.yaw = Math.atan2(hz, hx)
}
