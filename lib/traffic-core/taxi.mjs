// IDOK-1165 — NPC taxis on the vehicle core: a share of street cars are taxis that cruise empty, pull over
// (art. 63, via sim.pullOver) to pick a fare up, drive occupied for a while, then pull over again to drop it.
// Pure ES module (browser street traffic and the rt server). See docs/traffic-services.md.

export const TAXI_RULES = Object.freeze({
  /** Share of adopted street cars that are taxis. */
  share: 0.12,
  /** Empty cruising before the next fare, s. */
  cruiseSec: [40, 120],
  /** Occupied trip length, s. */
  fareSec: [60, 200],
  /** Standing at the kerb while the fare gets in / out, s. */
  boardSec: [6, 14],
  /** Retry when no legal kerb spot is ahead, s. */
  retrySec: 8,
})

export const TAXI_STATES = Object.freeze(['empty', 'pickup', 'occupied', 'dropoff'])

const range = (random, [a, b]) => a + (b - a) * random()

/**
 * Taxi layer over a vehicle simulation. `random` is a seeded generator (simulation randomness must be
 * reproducible). `consider(vehicle)` decides once per adopted car whether it is a taxi.
 */
export function createTaxiLayer(sim, random, rules = TAXI_RULES) {
  const taxis = new Set()
  const counts = {empty: 0, pickup: 0, occupied: 0, dropoff: 0, fares: 0}

  function make(vehicle, state = 'empty') {
    vehicle.kind = 'taxi'
    vehicle.taxi = {
      state,
      next: sim.time + range(random, state === 'empty' ? rules.cruiseSec : rules.fareSec),
      stopped: false,
    }
    taxis.add(vehicle)
    return vehicle
  }

  function pullIn(vehicle, then) {
    const spot = sim.pullOver(vehicle, range(random, rules.boardSec), 15)
    const t = vehicle.taxi
    if (!spot) {
      t.next = sim.time + rules.retrySec
      return
    }
    t.state = then
    t.stopped = false
  }

  return {
    taxis,
    counts,
    /** Marks `vehicle` a taxi with probability `rules.share`; returns true when it became one. */
    consider(vehicle) {
      if (random() >= rules.share) return false
      make(vehicle, random() < 0.5 ? 'empty' : 'occupied')
      return true
    },
    make,
    forget(vehicle) {
      taxis.delete(vehicle)
    },
    step() {
      counts.empty = counts.pickup = counts.occupied = counts.dropoff = 0
      for (const v of taxis) {
        if (v.removed) {
          taxis.delete(v)
          continue
        }
        const t = v.taxi
        if (t.state === 'empty' || t.state === 'occupied') {
          if (sim.time >= t.next && !v.pullOver) pullIn(v, t.state === 'empty' ? 'pickup' : 'dropoff')
        } else {
          // pickup / dropoff: wait for the stop to happen and end (pullOver cleared after standing).
          if (v.pullOver?.stage === 'stopped') t.stopped = true
          if (!v.pullOver) {
            if (t.stopped && t.state === 'pickup') counts.fares++
            const next = t.stopped
              ? t.state === 'pickup'
                ? 'occupied'
                : 'empty'
              : t.state === 'pickup'
                ? 'empty'
                : 'occupied'
            t.state = next
            t.next = sim.time + range(random, next === 'empty' ? rules.cruiseSec : rules.fareSec)
          }
        }
        counts[t.state]++
      }
    },
  }
}
