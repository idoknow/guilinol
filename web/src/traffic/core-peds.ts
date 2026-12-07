// IDOK-1163 — crossing walkers and e-bike riders driven by the shared pedestrian core
// (lib/traffic-core/pedestrians.mjs), the browser's offline street sim.
//
// Walkers: the core spawns its own crossing walkers at signalled junctions near the camera (routes from
// ped-network.mjs over painted and inferred crosswalks), each wrapped in a street `Actor` of kind 'person' so the
// crowd renderer draws it. Legacy sidewalk walkers keep their driver. Riders: plain street scooters (no
// violation profile, no duty state, not wrong-way) on a lane the core knows are adopted and ridden by the core
// (kerb side, motor signals, two-stage left turns). `?peds=legacy` (browser) / `GLOL_PEDS=legacy` (node) turns
// it off. The vehicle core sees every core walker and rider through `vehicleInputs()`.
import {type Crossing, buildCrossings, junctionRoute, roadTester} from '../../../lib/traffic-core/ped-network.mjs'
import {type PedSim, type PedWalker, type Rider, createPedSim} from '../../../lib/traffic-core/pedestrians.mjs'
import type {CoreLane, Network, Vehicle} from '../../../lib/traffic-core/vehicles.mjs'
import {simRandom} from '../sim/random.ts'
import {takeActorUid, trackHeight} from './sim-shared.ts'
import type {Actor, Graph, Position, Track} from './sim-types.ts'
import {citySignalClock, citySignalColor, citySignals} from './signals.ts'

export const CORE_PEDS_ENABLED =
  typeof location === 'undefined'
    ? (globalThis as {process?: {env?: Record<string, string | undefined>}}).process?.env?.GLOL_PEDS !== 'legacy'
    : new URLSearchParams(location.search).get('peds') !== 'legacy'

/** Crossing walkers per signalled junction near the camera, and the overall cap. */
const PER_JUNCTION = 5
const MAX_WALKERS = 30
const JUNCTION_RANGE = 170

type Ground = (x: number, z: number, reference: number, car: boolean) => number | undefined

export class CorePeds {
  readonly sim: PedSim
  private readonly random = simRandom.stream('core-peds')
  private readonly walkers = new Map<Actor, PedWalker>()
  private readonly riders = new Map<Actor, Rider>()
  private readonly retryAt = new WeakMap<Actor, number>()
  private readonly byJunction = new Map<number, Crossing[]>()
  private readonly junctionAt = new Map<number, {x: number; z: number}>()
  private readonly onRoad: (x: number, z: number) => boolean
  private readonly walkTracks: Track[]
  private readonly laneTracks = new Map<number, Track>()
  private camera: Position = {x: 0, y: 0, z: 0}
  private visibleFn: ((point: Position) => boolean) | undefined
  private readonly probe: Position = {x: 0, y: 0, z: 0}
  private clock = 0
  private spawnAt = 0
  private lastDt = 0
  /** Mean core step time (ms). */
  stepMs = 0

  constructor(
    net: Network,
    graph: Graph,
    tracks: Iterable<Track>,
    private readonly sampleGround?: Ground,
    seed = 1163,
  ) {
    const all = [...tracks]
    this.walkTracks = all.filter(t => t.walk)
    for (const t of all) if (t.virtual && t.sourceLaneId != null) this.laneTracks.set(t.sourceLaneId, t)
    const junctions = (graph.junctions ?? []).filter(j => j.signal != null)
    for (const c of buildCrossings(junctions)) {
      let list = this.byJunction.get(c.junction)
      if (!list) {
        list = []
        this.byJunction.set(c.junction, list)
      }
      list.push(c)
    }
    for (const j of junctions) this.junctionAt.set(j.id, {x: j.p?.[0] ?? 0, z: j.p?.[1] ?? 0})
    this.onRoad = roadTester(net)
    this.sim = createPedSim({
      net,
      plans: citySignals,
      signalColor: (node: number, lane: number) => citySignalColor(node, lane),
      visible: (x: number, z: number) => this.seen(x, z),
      seed,
    })
  }

  /** Does the pedestrian core drive this actor? */
  drives(actor: Actor) {
    return this.walkers.has(actor) || this.riders.has(actor)
  }

  get walkerCount() {
    return this.walkers.size
  }

  get riderCount() {
    return this.riders.size
  }

  private seen(x: number, z: number) {
    if (Math.hypot(x - this.camera.x, z - this.camera.z) < 60) return true
    if (!this.visibleFn) return false
    this.probe.x = x
    this.probe.y = this.camera.y
    this.probe.z = z
    return this.visibleFn(this.probe)
  }

  /** Walk track nearest to (x, z): a valid track for systems that read `actor.track` (floor, layer). */
  private nearestWalk(x: number, z: number): Track | undefined {
    let best: Track | undefined
    let bestD = Infinity
    for (const t of this.walkTracks) {
      const d = Math.hypot((t.start.x + t.end.x) / 2 - x, (t.start.z + t.end.z) / 2 - z)
      if (d < bestD) {
        bestD = d
        best = t
      }
    }
    return best
  }

  /** New crossing walkers at signalled junctions near the camera, starting where nobody looks. */
  private spawnWalkers(actors: Actor[]) {
    if (this.clock < this.spawnAt || this.walkers.size >= MAX_WALKERS) return
    this.spawnAt = this.clock + 0.5
    const near: number[] = []
    for (const [id, at] of this.junctionAt)
      if (Math.hypot(at.x - this.camera.x, at.z - this.camera.z) < JUNCTION_RANGE) near.push(id)
    if (!near.length) return
    const count = new Map<number, number>()
    for (const p of this.walkers.values()) count.set(p.home as number, (count.get(p.home as number) ?? 0) + 1)
    const id = near[Math.floor(this.random() * near.length)]
    if ((count.get(id) ?? 0) >= PER_JUNCTION) return
    const route = junctionRoute(this.byJunction.get(id) ?? [], this.random, {onRoad: this.onRoad})
    if (!route || this.seen(route[0].ax, route[0].az)) return
    const track = this.nearestWalk(route[0].ax, route[0].az)
    if (!track) return
    const walker = this.sim.spawnPed({path: route, s: 0})
    if (!walker) return
    walker.home = id
    const actor: Actor = {
      id: `actor_${takeActorUid()}`,
      track,
      dist: 0,
      speed: 0,
      kind: 'person',
      down: 0,
      dodge: 0,
      x: walker.x,
      y: 0,
      z: walker.z,
      yaw: Math.atan2(walker.hx, walker.hz),
      scale: 0,
      leaving: false,
      halfWidth: 0.3,
      halfLength: 0.3,
      height: 1.5,
      laneCompliant: true,
      encroachmentKind: 'none',
      encroachOffset: 0,
    }
    this.walkers.set(actor, walker)
    this.place(actor, walker.x, walker.z, track)
    actors.push(actor)
  }

  /** Hands a plain street scooter to the core. False = keep the legacy driver. */
  private adopt(actor: Actor): boolean {
    if (actor.kind !== 'scooter' || actor.leaving || actor.remote !== undefined || this.riders.has(actor)) return false
    if (actor.wrongWay || actor.violations?.length || (actor.dutyState && actor.dutyState !== 'normal')) return false
    const laneId = actor.track.sourceLaneId ?? actor.track.id
    const lane = this.sim.net?.lanes.get(laneId) as CoreLane | undefined
    if (!lane?.link) return false
    const right = lane.link.lanes[lane.link.lanes.length - 1]
    const s = Math.min(right.len, Math.max(0, actor.dist - right.trim))
    const rider = this.sim.spawnBike({lane: right, s, contra: false})
    if (!rider) return false
    rider.v = actor.speed
    this.riders.set(actor, rider)
    return true
  }

  private place(actor: Actor, x: number, z: number, track: Track) {
    actor.x = x
    actor.z = z
    const reference = trackHeight(track, Math.min(track.length, actor.dist))
    actor.y = this.sampleGround?.(x, z, reference, false) ?? reference
  }

  /** What the vehicle core must yield to / stop behind (core walkers and riders). */
  vehicleInputs() {
    return this.sim.vehicleInputs()
  }

  /**
   * Steps walkers and riders by `dt`. `actors` = the street sim's live actors (adds core walkers, adopts
   * scooters, releases dead ones); `vehicles` = the vehicle core's cars; every other actor is an obstacle.
   */
  step(
    dt: number,
    actors: Actor[],
    camera: Position,
    coreVehicles: readonly Vehicle[],
    visible?: (p: Position) => boolean,
  ) {
    const start = performance.now()
    this.lastDt = dt
    this.camera = camera
    this.visibleFn = visible
    this.clock += dt
    const live = new Set(actors)
    for (const [actor, walker] of this.walkers)
      if (!live.has(actor)) {
        this.walkers.delete(actor)
        this.sim.remove(walker)
      }
    for (const [actor, rider] of this.riders)
      if (
        !live.has(actor) ||
        actor.leaving ||
        actor.remote !== undefined ||
        (actor.dutyState && actor.dutyState !== 'normal')
      ) {
        this.riders.delete(actor)
        this.sim.remove(rider)
      }
    for (const actor of actors) {
      if (actor.kind !== 'scooter' || this.riders.has(actor) || (this.retryAt.get(actor) ?? 0) > this.clock) continue
      if (!this.adopt(actor)) this.retryAt.set(actor, this.clock + 1)
    }
    this.spawnWalkers(actors)
    // Everything the core doesn't drive is a body to keep out of: core cars (with their planned paths) and boxes.
    const others: {x: number; z: number; hx: number; hz: number; v: number; length: number; width: number}[] = [
      ...(coreVehicles as unknown as {
        x: number
        z: number
        hx: number
        hz: number
        v: number
        length: number
        width: number
      }[]),
    ]
    for (const actor of actors) {
      if (this.drives(actor) || actor.kind === 'car') continue
      others.push({
        x: actor.x,
        z: actor.z,
        hx: Math.sin(actor.yaw),
        hz: Math.cos(actor.yaw),
        v: actor.speed,
        length: actor.halfLength * 2,
        width: actor.halfWidth * 2,
      })
    }
    for (const actor of actors)
      if (actor.kind === 'car' && actor.remote !== undefined)
        others.push({
          x: actor.x,
          z: actor.z,
          hx: Math.sin(actor.yaw),
          hz: Math.cos(actor.yaw),
          v: actor.speed,
          length: actor.halfLength * 2,
          width: actor.halfWidth * 2,
        })
    this.sim.step(dt, {time: citySignalClock.now, vehicles: others})
    for (const [actor, walker] of this.walkers) this.syncWalker(actor, walker)
    for (const [actor, rider] of this.riders) this.syncRider(actor, rider)
    this.sim.drainEvents()
    this.stepMs = this.stepMs * 0.95 + (performance.now() - start) * 0.05
  }

  private syncWalker(actor: Actor, walker: PedWalker) {
    this.place(actor, walker.x, walker.z, actor.track)
    actor.yaw = Math.atan2(walker.hx, walker.hz)
    actor.speed = walker.v
    actor.down = 0
    actor.waitingForSignal = walker.state === 'wait'
    if (walker.done) {
      actor.speed = 0
      actor.arrived = true
      if (!this.seen(walker.x, walker.z)) actor.leaving = true
    } else actor.scale = Math.min(1, actor.scale + this.lastDt / 0.4)
  }

  private syncRider(actor: Actor, rider: Rider) {
    const lane = rider.edge.type === 'lane' ? rider.edge : rider.edge.type === 'conn' ? rider.edge.from : null
    const track = lane ? this.laneTracks.get(lane.id) : undefined
    if (track && rider.edge.type === 'lane') {
      actor.track = track
      actor.dist = Math.max(0, Math.min(track.length, lane!.trim + rider.s))
    }
    this.place(actor, rider.x, rider.z, actor.track)
    actor.yaw = Math.atan2(rider.hx, rider.hz)
    actor.speed = rider.v
    actor.pitch = 0
    actor.roll = 0
    if (rider.done && !this.seen(rider.x, rider.z)) actor.leaving = true
  }
}
