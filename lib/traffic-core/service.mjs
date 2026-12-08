// IDOK-1165 — service-vehicle extensions of the vehicle core (lib/traffic-core/vehicles.mjs): fixed lines
// (loop routes), service stops (dock / depart) and pulling out. See docs/traffic-services.md.
import {VEHICLE_RULES, routeLinks} from './network.mjs'

const R = VEHICLE_RULES

/** Helpers bound to one simulation: {net, stats, buildPath(vehicle)}. */
export function createServiceOps({net, stats, buildPath}) {
  /** Fixed line: from `start` onto the loop (route back to it when off the line), then whole laps. */
  function planLoop(vehicle, start, missed = null) {
    const loop = vehicle.loop
    let at = loop.indexOf(start)
    let prefix = []
    if (at < 0) {
      // Off the line. After a missed turn rejoin further along (the next 2–40 links), never at the missed
      // junction again (a short lane there would trap the vehicle in a circle); otherwise nearest links first.
      const from = missed ? loop.indexOf(missed) : -1
      const order =
        from >= 0
          ? Array.from({length: Math.min(39, loop.length - 1)}, (_, i) => ({k: (from + 2 + i) % loop.length}))
          : loop
              .map((link, k) => ({k, d: Math.hypot(link.x - start.x, link.z - start.z)}))
              .sort((p, q) => p.d - q.d)
              .slice(0, 12)
      let best = null
      for (let i = 0; i < order.length && !best; i++) {
        const r = routeLinks(net, start, loop[order[i].k], 3000)
        if (r && !(missed && r.includes(missed))) best = {r, k: order[i].k}
      }
      if (!best) return false
      prefix = best.r.slice(0, -1)
      at = best.k
      stats.reroutes++
    }
    vehicle.route = [...prefix, ...loop.slice(at), ...loop.slice(0, at)]
    vehicle.routeAt = 0
    vehicle.goal = null
    vehicle.path = null
    return true
  }

  /** Ends a stop: service stops signal left and pull out; plain pull-overs just drive on. */
  function departNow(vehicle) {
    const po = vehicle.pullOver
    if (!po) return
    vehicle.hazard = false
    if (po.stage !== 'stopped') vehicle.pullOver = null
    else {
      po.stage = 'depart'
      po.t = 0
      vehicle.curb = po.curb
    }
  }

  /** A moving vehicle behind on our lane (or feeding into it) that would have to brake hard if we pulled out now. */
  function closingBehind(vehicle) {
    const lane = vehicle.edge
    const tail = vehicle.s - vehicle.length
    const check = (o, gap) => o !== vehicle && o.v > 2 && gap > -1 && gap < 4 + (o.v * o.v) / (2 * R.comfortBrake)
    for (const o of lane.occ) if (o.s <= vehicle.s && check(o, tail - o.s)) return true
    if (lane.type === 'lane')
      for (const f of lane.feeders) for (const o of f.occ) if (o.edge === f && check(o, tail + f.len - o.s)) return true
    return false
  }

  /**
   * Service stop (bus stop, taxi kerb) at `s` on lane `laneId`: right indicator, ease `curb` m to the right,
   * stop there and stay until `depart(vehicle)`; then left indicator ≥ 1.5 s and pull out yielding to traffic behind.
   */
  function dock(vehicle, {lane: laneId, s, curb = 0}) {
    const target = typeof laneId === 'object' ? laneId : net.lanes.get(laneId)
    if (!target) return false
    vehicle.pullOver = makeStop(target, s, Infinity)
    vehicle.pullOver.service = true
    vehicle.pullOver.curb = curb
    return true
  }

  function makeStop(target, at, duration) {
    return {
      stage: 'approach',
      lane: target,
      s: at,
      duration,
      until: 0,
      curb: 0,
      t: 0,
      // Distance to the stop point along the path; any lane of the target's link counts (lane change pending).
      dist: veh => {
        if (veh.edge.type === 'lane' && veh.edge.link === target.link) return at - veh.s
        const p = veh.path ?? buildPath(veh)
        let acc = -veh.s
        for (const q of p) {
          if (q.type === 'lane' && q.link === target.link) return acc + at
          acc += q.len
        }
        return null
      },
    }
  }

  return {planLoop, departNow, closingBehind, dock, makeStop}
}
