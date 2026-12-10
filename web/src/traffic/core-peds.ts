// IDOK-1163 — crossing walkers and e-bike riders driven by the shared pedestrian core
// (lib/traffic-core/pedestrians.mjs), the browser's offline street sim.
//
// Walkers: the core spawns its own crossing walkers at signalled junctions near the camera (routes from
// ped-network.mjs over painted and inferred crosswalks), each wrapped in a street `Actor` of kind 'person' so the
// crowd renderer draws it. Legacy sidewalk walkers keep their driver. Riders: street scooters on a lane the core
// knows, without a movement violation (wrong way, red-light run, sidewalk riding) or a duty state, are adopted and
// ridden by the core (kerb side, motor signals, two-stage left turns). `?peds=legacy` (browser) / `GLOL_PEDS=legacy` (node) turns
// it off. The vehicle core sees every core walker and rider through `vehicleInputs()`.
import {type Crossing, buildCrossings, junctionRoute, roadTester} from '../../../lib/traffic-core/ped-network.mjs'
import {type PedSim, type PedWalker, type Rider, createPedSim} from '../../../lib/traffic-core/pedestrians.mjs'
import type {CoreLane, Network, Vehicle} from '../../../lib/traffic-core/vehicles.mjs'
import {simRandom} from '../sim/random.ts'
import {simNowMs} from '../sim/clock.ts'
import {rtTraffic} from './rt-feed.ts'
import {takeActorUid, trackHeight} from './sim-shared.ts'
import type {Blocker} from './overtake.ts'
import type {Actor, Graph, Position, Track} from './sim-types.ts'
import {citySignalClock, citySignalColor, citySignals} from './signals.ts'

export const CORE_PEDS_ENABLED =
  typeof location === 'undefined'
    ? (globalThis as {process?: {env?: Record<string, string | undefined>}}).process?.env?.GLOL_PEDS !== 'legacy'
    : new URLSearchParams(location.search).get('peds') !== 'legacy'

/** Crossing walkers per signalled junction near the camera, and the overall cap. */
const PER_JUNCTION = 8
/** Violations the legacy rider acts out (riding against the flow, through a red, on the sidewalk). */
const MOVEMENT_VIOLATIONS = new Set(['wrong_way', 'red_light_run', 'sidewalk_riding'])
const MAX_WALKERS = 30
const JUNCTION_RANGE = 170

type Ground = (x: number, z: number, reference: number, car: boolean) => number | undefined

export class CorePeds {
  readonly sim: PedSim
  private readonly random = simRandom.stream('core-peds')
  private readonly walkers = new Map<Actor, PedWalker>()
  private readonly riders = new Map<Actor, Rider>()
  private readonly retryAt = new WeakMap<Actor, number>()
  private readonly segOf = new WeakMap<Actor, number>()
  /** Seconds each rider has stood blocked (not at a light): past 1.5 s the legacy driver, which goes around, takes over. */
  private readonly blockedFor = new WeakMap<Actor, number>()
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
  /** Why walker spawns were skipped (verify-core-peds prints it). */
  readonly rejects = {route: 0, seen: 0, median: 0, spawn: 0}
  /** Mean core step time (ms). */
  stepMs = 0

  constructor(
    net: Network,
    graph: Graph,
    tracks: Iterable<Track>,
    private readonly sampleGround?: Ground,
    /** The street sim's own "on a motor lane" test: routes stay off both (they model lanes slightly differently). */
    hitsMotorLane?: (x: number, z: number) => boolean,
    /** The street sim's "between two carriageways" (median) test, along a walking direction. */
    private readonly inMedian?: (x: number, z: number, dx: number, dz: number) => boolean,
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
    const onCore = roadTester(net)
    this.onRoad = hitsMotorLane ? (x, z) => onCore(x, z) || hitsMotorLane(x, z) : onCore
    this.sim = createPedSim({
      net,
      plans: citySignals,
      signalColor: (node: number, lane: number) => citySignalColor(node, lane),
      visible: (x: number, z: number) => this.seen(x, z),
      onRoad: this.onRoad,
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

  /**
   * Walk track nearest to (x, z), preferring ones running along (dx, dz): a valid track for systems that read
   * `actor.track` (floor, layer, sidewalk direction).
   */
  private nearestWalk(x: number, z: number, dx = 0, dz = 0): Track | undefined {
    let best: Track | undefined
    let bestD = Infinity
    for (const t of this.walkTracks) {
      const align = dx || dz ? Math.abs(t.dx * dx + t.dz * dz) : 1
      const d = Math.hypot((t.start.x + t.end.x) / 2 - x, (t.start.z + t.end.z) / 2 - z) + (1 - align) * 30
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
    // The server hosts the walkers (rt-peds.ts): crossing walkers come from it too.
    if (rtTraffic.active && rtTraffic.pedsHosted) return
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
    if (!route) return void this.rejects.route++
    // Like legacy walkers they fade in (0.4 s), so 40 m from the camera is enough.
    if (Math.hypot(route[0].ax - this.camera.x, route[0].az - this.camera.z) < 40) return void this.rejects.seen++
    if (!this.sidewalksOk(route)) return void this.rejects.median++
    const track = this.nearestWalk(route[0].ax, route[0].az, route[0].dx, route[0].dz)
    if (!track) return
    const walker = this.sim.spawnPed({path: route, s: 0})
    if (!walker) return void this.rejects.spawn++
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

  /** Route start and end (where walkers appear and stand) clear of medians. */
  private sidewalksOk(route: {ax: number; az: number; bx: number; bz: number; dx: number; dz: number}[]) {
    if (!this.inMedian) return true
    const first = route[0],
      last = route[route.length - 1]
    return !this.inMedian(first.ax, first.az, first.dx, first.dz) && !this.inMedian(last.bx, last.bz, last.dx, last.dz)
  }

  /** Hands a plain street scooter to the core. False = keep the legacy driver. */
  private adopt(actor: Actor): boolean {
    if (actor.kind !== 'scooter' || actor.leaving || actor.remote !== undefined || this.riders.has(actor)) return false
    // Cosmetic violations (no helmet, overloaded, modified, a passenger) don't change how they ride; the ones that
    // do stay with the legacy driver, which plays them out for the duty police.
    if (actor.wrongWay || actor.violations?.some(v => MOVEMENT_VIOLATIONS.has(v))) return false
    if (actor.dutyState && actor.dutyState !== 'normal') return false
    const laneId = actor.track.sourceLaneId ?? actor.track.id
    const lane = this.sim.net?.lanes.get(laneId) as CoreLane | undefined
    if (!lane?.link) return false
    const right = lane.link.lanes[lane.link.lanes.length - 1]
    const s = Math.min(right.len, Math.max(0, actor.dist - right.trim))
    // Keeps its own cruising speed, at most 25 km/h (the e-bike limit).
    const speed = actor.speed > 1 ? Math.min(25 / 3.6, Math.max(3.5, actor.speed)) : null
    const rider = this.sim.spawnBike({lane: right, s, contra: false, speed})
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
    vehicle?: Blocker,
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
    const nowMs = simNowMs()
    for (const [actor, rider] of this.riders) {
      // Traffic duty (IDOK-1165): the duty state becomes a core command — the core brakes for a pull-over
      // (still yielding to traffic), stops a halted rider and rides a ticketed one off slowly. Once a pulling-over
      // rider stands, the legacy driver finishes the kerb sidestep and the pulled-over notification; fleeing /
      // evading riders go back to it straight away.
      const duty = actor.dutyState
      const cmd =
        duty === 'pulling_over'
          ? 'pull'
          : duty === 'halted' || (actor.holdUntil && actor.holdUntil > nowMs)
            ? 'hold'
            : duty === 'leaving_with_ticket'
              ? 'slow'
              : null
      const handBack = duty === 'pulling_over' ? rider.v < 0.08 : Boolean(duty && duty !== 'normal' && !cmd)
      if (!live.has(actor) || actor.leaving || actor.remote !== undefined || handBack) {
        this.riders.delete(actor)
        this.sim.remove(rider)
        if (handBack && duty !== 'pulling_over') this.retryAt.set(actor, this.clock + 2)
        continue
      }
      this.sim.command(rider, cmd)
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
    // The player's own vehicle (standing or driving) is a body too.
    if (vehicle) {
      const yaw = vehicle.yaw ?? 0
      others.push({
        x: vehicle.x,
        z: vehicle.z,
        hx: Math.sin(yaw),
        hz: Math.cos(yaw),
        v: 0,
        length: (vehicle.halfLength ?? 2.3) * 2,
        width: (vehicle.halfWidth ?? 1) * 2,
      })
    }
    this.sim.step(dt, {time: citySignalClock.now, vehicles: others})
    for (const [actor, walker] of this.walkers) this.syncWalker(actor, walker)
    for (const [actor, rider] of this.riders) {
      this.syncRider(actor, rider)
      const blocked = rider.state === 'blocked' ? (this.blockedFor.get(actor) ?? 0) + dt : 0
      this.blockedFor.set(actor, blocked)
      // Done (road ends) or blocked: the legacy driver goes on from here (recycling, going around).
      if (blocked > 1.5 || rider.done) {
        this.riders.delete(actor)
        this.sim.remove(rider)
        this.retryAt.set(actor, Number.POSITIVE_INFINITY)
      }
    }
    this.sim.drainEvents()
    this.stepMs = this.stepMs * 0.95 + (performance.now() - start) * 0.05
  }

  private syncWalker(actor: Actor, walker: PedWalker) {
    if (walker.seg !== this.segOf.get(actor)) {
      this.segOf.set(actor, walker.seg)
      const g = walker.path[walker.seg]
      if (g.kind === 'walk') actor.track = this.nearestWalk(walker.x, walker.z, g.dx, g.dz) ?? actor.track
    }
    this.place(actor, walker.x, walker.z, actor.track)
    actor.yaw = Math.atan2(walker.hx, walker.hz)
    actor.speed = walker.v
    actor.down = 0
    actor.waitingForSignal = walker.state === 'wait'
    // On a crossing, or standing at its kerb end (inferred crosswalk ends can sit on the lane edge).
    const seg = walker.path[walker.seg]
    const next = walker.path[walker.seg + 1]
    actor.onCrossing = seg?.kind !== 'walk' || (next !== undefined && next.kind !== 'walk' && seg.len - walker.s < 1.5)
    if (walker.done) {
      actor.speed = 0
      actor.arrived = true
      if (!this.seen(walker.x, walker.z)) actor.leaving = true
    } else actor.scale = Math.min(1, actor.scale + this.lastDt / 0.4)
  }

  private syncRider(actor: Actor, rider: Rider) {
    const lane = rider.edge.type === 'lane' ? rider.edge : rider.edge.type === 'conn' ? rider.edge.from : null
    const own = actor.track.sourceLaneId ?? actor.track.id
    const track = lane ? (this.laneTracks.get(lane.id) ?? (own === lane.id ? actor.track : undefined)) : undefined
    if (track && lane && rider.edge.type === 'lane') {
      actor.track = track
      actor.dist = Math.max(0, Math.min(track.length, lane.trim + rider.s))
    }
    this.place(actor, rider.x, rider.z, actor.track)
    actor.yaw = Math.atan2(rider.hx, rider.hz)
    actor.speed = rider.v
    actor.pitch = 0
    actor.roll = 0
  }
}
