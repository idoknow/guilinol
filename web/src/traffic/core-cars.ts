// IDOK-1162 — street cars driven by the shared vehicle core (lib/traffic-core/vehicles.mjs).
//
// The street `Traffic` still spawns, recycles and renders car actors; this adapter owns their motion.
// Each adopted car gets a core vehicle on the same lane; every street step the core drives all of
// them (signals from the city signal clock, pedestrians and two-wheelers as obstacles) and the pose
// is copied back onto the actor (x/y/z/yaw/speed/track/dist, `indicator`, `brake`, `coreIntent`).
// Scooters, pedestrians, buses and duty traffic keep the legacy driver. `?vehicles=legacy` turns it off.
import {worldHour} from '../../../lib/traffic-core/signals.mjs'
import {
  type CoreLane,
  type Network,
  type Vehicle,
  type VehicleSim,
  buildNetwork,
  buildNetworkSteps,
  createVehicleSim,
} from '../../../lib/traffic-core/vehicles.mjs'
import {createTaxiLayer} from '../../../lib/traffic-core/taxi.mjs'
import {simNowMs} from '../sim/clock.ts'
import {simRandom} from '../sim/random.ts'
import type {Blocker} from './overtake.ts'
import {trackHeight} from './sim-shared.ts'
import type {Actor, Graph, Position, Track} from './sim-types.ts'
import {citySignalClock, citySignalColor, citySignals} from './signals.ts'

/** On by default; `?vehicles=legacy` (browser) or `GLOL_VEHICLES=legacy` (node) keeps the old driver for cars. */
export const CORE_CARS_ENABLED =
  typeof location === 'undefined'
    ? (globalThis as {process?: {env?: Record<string, string | undefined>}}).process?.env?.GLOL_VEHICLES !== 'legacy'
    : new URLSearchParams(location.search).get('vehicles') !== 'legacy'

/** The network `CoreCars` builds for `graph`, a slice per `next()` (lib/traffic-core/network.mjs `buildNetworkSteps`). */
export function coreNetworkSteps(graph: Graph) {
  return buildNetworkSteps({nodes: graph.nodes, lanes: graph.lanes, junctions: graph.junctions ?? []})
}

export class CoreCars {
  readonly sim: VehicleSim
  /** NPC taxis (IDOK-1165): a share of adopted cars cruise empty, pull over for fares, drive occupied. */
  readonly taxis: ReturnType<typeof createTaxiLayer>
  private readonly bound = new Map<Actor, Vehicle>()
  private readonly tracks = new Map<number, Track>()
  /** Next time (sim s) a car that could not be adopted is tried again. */
  private readonly retryAt = new WeakMap<Actor, number>()
  private clock = 0
  private readonly peds: {x: number; z: number; vx: number; vz: number}[] = []
  private readonly obstacles: {x: number; z: number; r: number; half?: number; hx?: number; hz?: number}[] = []
  private visibleFn: ((point: Position) => boolean) | undefined
  private camera: Position = {x: 0, y: 0, z: 0}
  private readonly probe: Position = {x: 0, y: 0, z: 0}
  /** Mean core step time (ms), for the trafficProbe / PR numbers. */
  stepMs = 0
  private readonly sampleGround?: (x: number, z: number, reference: number, car: boolean) => number | undefined
  private lastDt = 0

  constructor(
    graph: Graph,
    tracks: Iterable<Track>,
    sampleGround?: (x: number, z: number, reference: number, car: boolean) => number | undefined,
    seed = 1162,
    /** The cell's network from `coreNetworkSteps(graph)`, built ahead in slices; without it the constructor builds it. */
    prebuilt?: Network,
  ) {
    this.sampleGround = sampleGround
    for (const track of tracks)
      if (!track.walk && !track.virtual && !this.tracks.has(track.id)) this.tracks.set(track.id, track)
    const net = prebuilt ?? buildNetwork({nodes: graph.nodes, lanes: graph.lanes, junctions: graph.junctions ?? []})
    this.sim = createVehicleSim(net, {
      seed,
      signalColor: (node, lane) => citySignalColor(node, lane),
      nightFlash: (node, time) => {
        const spec = citySignals.spec(node)
        const hour = worldHour(time)
        return Boolean(spec?.nightFlash) && hour >= 0 && hour < 6
      },
      visible: (x, z) => this.seen(x, z),
    })
    this.taxis = createTaxiLayer(this.sim, simRandom.stream('traffic:taxi'))
  }

  /** Does the core drive this actor? */
  drives(actor: Actor) {
    return this.bound.has(actor)
  }

  get count() {
    return this.bound.size
  }

  /** Hands a freshly spawned (or inherited) street car to the core. False = keep the legacy driver. */
  adopt(actor: Actor): boolean {
    if (actor.kind !== 'car' || actor.dutyState || actor.remote !== undefined || this.bound.has(actor)) return false
    const laneId = actor.track.sourceLaneId ?? actor.track.id
    const lane = this.sim.net.lanes.get(laneId) as CoreLane | undefined
    if (!lane?.link) return false
    const length = Math.max(3.6, actor.halfLength * 2 || 4.6)
    // Clamp onto the trimmed lane (the core cuts lanes at the stop line / junction box edge).
    const s = Math.min(lane.len, Math.max(length, actor.dist - lane.trim + length / 2))
    const vehicle = this.sim.spawn({
      lane: laneId,
      s,
      v: actor.speed,
      length,
      width: Math.max(1.5, actor.halfWidth * 2 || 1.8),
    })
    if (!vehicle) return false
    this.bound.set(actor, vehicle)
    this.taxis.consider(vehicle)
    return true
  }

  /**
   * A vehicle the core drives that no street actor owns (IDOK-1165: the hailed taxi). The host reads
   * its pose and steers it with core commands (`sim.plan`, `sim.dock`, `sim.depart`); `removeGuest` ends it.
   */
  addGuest(options: {lane: number; s: number; v?: number; kind?: string; length?: number; width?: number}) {
    return this.sim.spawn({...options, style: 1})
  }

  removeGuest(vehicle: Vehicle) {
    if (!vehicle.removed) this.sim.remove(vehicle)
  }

  release(actor: Actor) {
    const vehicle = this.bound.get(actor)
    if (!vehicle) return
    this.bound.delete(actor)
    this.taxis.forget(vehicle)
    actor.taxi = undefined
    if (!vehicle.removed) this.sim.remove(vehicle)
  }

  private seen(x: number, z: number) {
    if (Math.hypot(x - this.camera.x, z - this.camera.z) < 130) return true
    if (!this.visibleFn) return false
    this.probe.x = x
    this.probe.y = this.camera.y
    this.probe.z = z
    return this.visibleFn(this.probe)
  }

  /**
   * Drives every adopted car by `dt`. `actors` = the street sim's live actors (to release dead ones
   * and collect pedestrians / two-wheelers as obstacles); `player` = the player on foot (camera
   * centre) and `vehicle` the player's vehicle when driving.
   */
  step(
    dt: number,
    actors: readonly Actor[],
    player: Position,
    vehicle: Blocker | undefined,
    buses: readonly {x: number; z: number; halfWidth: number; halfLength: number}[],
    visible?: (point: Position) => boolean,
    peds?: {drives(actor: Actor): boolean; vehicleInputs(): {peds: object[]; obstacles: object[]}},
  ) {
    const start = performance.now()
    this.lastDt = dt
    this.camera = player
    this.visibleFn = visible
    const live = new Set<Actor>()
    this.peds.length = 0
    this.obstacles.length = 0
    for (const actor of actors) {
      live.add(actor)
      if (this.bound.has(actor) || peds?.drives(actor)) continue
      if (actor.kind === 'person') {
        const speed = actor.speed ?? 0
        this.peds.push({x: actor.x, z: actor.z, vx: Math.sin(actor.yaw) * speed, vz: Math.cos(actor.yaw) * speed})
      } else
        this.obstacles.push({
          x: actor.x,
          z: actor.z,
          r: actor.halfWidth || 0.5,
          half: actor.halfLength || 1,
          hx: Math.sin(actor.yaw),
          hz: Math.cos(actor.yaw),
        })
    }
    if (vehicle)
      this.obstacles.push({x: vehicle.x, z: vehicle.z, r: vehicle.halfWidth ?? 1, half: vehicle.halfLength ?? 2.3})
    else this.obstacles.push({x: player.x, z: player.z, r: 0.5})
    for (const bus of buses) this.obstacles.push({x: bus.x, z: bus.z, r: bus.halfWidth, half: bus.halfLength})
    // Core walkers (crosswalk yielding + plain obstacles) and riders (IDOK-1163).
    if (peds) {
      const input = peds.vehicleInputs()
      for (const p of input.peds) this.peds.push(p as (typeof this.peds)[number])
      for (const o of input.obstacles) this.obstacles.push(o as (typeof this.obstacles)[number])
    }
    // Adopt street cars spawned (or inherited from the previous cell) since the last step.
    this.clock += dt
    for (const actor of actors) {
      if (actor.kind !== 'car' || actor.leaving || actor.remote !== undefined || this.bound.has(actor)) continue
      if ((this.retryAt.get(actor) ?? 0) > this.clock) continue
      if (!this.adopt(actor)) this.retryAt.set(actor, this.clock + 1)
    }
    const now = simNowMs()
    for (const [actor, core] of this.bound) {
      if (!live.has(actor) || actor.leaving || actor.dutyState || core.removed || actor.remote !== undefined) {
        this.release(actor)
        if (core.removed && live.has(actor) && actor.remote === undefined) actor.leaving = true // deadlock level 3: only ever out of view
        continue
      }
      this.sim.hold(core, Boolean(actor.holdUntil && actor.holdUntil > now))
    }
    this.taxis.step()
    this.sim.step(dt, {time: citySignalClock.now, peds: this.peds, obstacles: this.obstacles})
    for (const [actor, core] of this.bound) this.sync(actor, core)
    this.sim.drainEvents()
    this.stepMs = this.stepMs * 0.95 + (performance.now() - start) * 0.05
  }

  private sync(actor: Actor, core: Vehicle) {
    const lane = core.edge.type === 'lane' ? core.edge : core.edge.from
    const track = this.tracks.get(lane.id)
    if (track) {
      actor.track = track
      const along = core.edge.type === 'lane' ? core.s : lane.len
      actor.dist = Math.max(0, Math.min(track.length, lane.trim + along - core.length / 2))
    }
    actor.x = core.x
    actor.z = core.z
    const reference = core.y ?? trackHeight(actor.track, actor.dist)
    actor.y = this.sampleGround?.(core.x, core.z, reference, true) ?? reference
    actor.yaw = Math.atan2(core.hx, core.hz)
    actor.speed = core.v
    actor.scale = Math.min(1, actor.scale + this.lastDt / 0.4)
    actor.pitch = 0
    actor.roll = 0
    actor.indicator = core.indicator
    actor.brake = core.brake
    actor.coreIntent = core.intent
    // NPC taxi state for the roof sign / admin (look belongs to IDOK-1160).
    actor.taxi = (core.taxi as {state: Actor['taxi']} | undefined)?.state
  }
}
