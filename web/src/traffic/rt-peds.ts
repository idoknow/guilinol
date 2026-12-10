// Server-hosted pedestrians and riders (rt: lib/traffic-core/city-peds.mjs, city-bikes.mjs) shown by the street sim.
//
// While rt traffic is active and its frames say the server hosts the pedestrians (`rtTraffic.pedsHosted`) or the
// riders (`rtTraffic.bikesHosted`), every rt walker / rider near the camera becomes a street `Actor` of kind
// 'person' / 'scooter' (`actor.remote = id`, id `rt_p<id>` / `rt_b<id>` so every client draws the same one),
// faded in, posed from the rt pose history (both are dead-reckoned: an omitted one goes on at its speed and
// heading), and dropped when rt removes it. The street sim then spawns none of that kind of its own; local ones
// nobody sees are retired, the ones in view go on until they leave it. Without rt (offline harness, rt down) the
// local ones come back by themselves: the sim spawns them again and the rt ones fade out where they stand.
// rt riders keep every rule (no violations to cite): traffic duty keeps spawning its own violating riders.
import {type RtSample, rtPose, rtTraffic} from './rt-feed.ts'
import {trackHeight} from './sim-shared.ts'
import type {Actor, Position, Track} from './sim-types.ts'

type Kind = 'person' | 'scooter'
/** Shown within this distance of the camera: rt sends walkers within 145 m (city-peds.mjs), riders within 200 m
 * (city-bikes.mjs). */
const SHOW_M: Record<Kind, number> = {person: 140, scooter: 190}
const FADE_S = 0.4
const GRID = 32

/** Same appearance on every client: 72 % e-bikes, the rest bicycles (as the local spawner). */
const subtypeOf = (id: number) => ((Math.imul(id, 2654435761) >>> 0) % 100 < 72 ? 'ebike' : 'bicycle')

export class RtPeds {
  private readonly bound = new Map<number, Actor>()
  private readonly grids: Record<Kind, Map<number, Track[]>> = {person: new Map(), scooter: new Map()}
  private readonly pose: RtSample = {
    t: 0,
    x: 0,
    z: 0,
    yaw: 0,
    v: 0,
    indicator: 'none',
    brake: false,
  }
  /** Track of each bound actor, refreshed when it moves off it. */
  private readonly trackAt = new WeakMap<Actor, {x: number; z: number}>()
  stats = {shown: 0, retired: 0, faded: 0}

  constructor(
    tracks: Iterable<Track>,
    private readonly sampleGround?: (x: number, z: number, reference: number, car: boolean) => number | undefined,
  ) {
    for (const track of tracks) {
      // Walkers stand on walk tracks; riders on motor and cycle lanes.
      const grid = this.grids[track.walk ? 'person' : 'scooter']
      const x0 = Math.floor(Math.min(track.start.x, track.end.x) / GRID),
        x1 = Math.floor(Math.max(track.start.x, track.end.x) / GRID)
      const z0 = Math.floor(Math.min(track.start.z, track.end.z) / GRID),
        z1 = Math.floor(Math.max(track.start.z, track.end.z) / GRID)
      for (let gx = x0; gx <= x1; gx++)
        for (let gz = z0; gz <= z1; gz++) {
          const key = gx * 65536 + gz
          let cell = grid.get(key)
          if (!cell) {
            cell = []
            grid.set(key, cell)
          }
          cell.push(track)
        }
    }
  }

  /** True while the server hosts the walkers: the street sim spawns none of its own. */
  get active() {
    return this.hosts('person')
  }

  /** True while the server hosts the riders: the street sim spawns no scooters of its own (traffic duty aside). */
  get bikesActive() {
    return this.hosts('scooter')
  }

  private hosts(kind: Kind) {
    return rtTraffic.active && (kind === 'person' ? rtTraffic.pedsHosted : rtTraffic.bikesHosted)
  }

  get count() {
    return this.bound.size
  }

  /** Track of `kind` nearest to (x, z) (for the layer height); undefined when none is within two cells. */
  private nearest(kind: Kind, x: number, z: number): Track | undefined {
    let best: Track | undefined
    let bestD = Infinity
    const cx = Math.floor(x / GRID),
      cz = Math.floor(z / GRID)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const t of this.grids[kind].get((cx + i) * 65536 + (cz + j)) ?? []) {
          const ex = t.end.x - t.start.x,
            ez = t.end.z - t.start.z
          const k = Math.max(0, Math.min(1, ((x - t.start.x) * ex + (z - t.start.z) * ez) / (ex * ex + ez * ez || 1)))
          const d = Math.hypot(t.start.x + ex * k - x, t.start.z + ez * k - z)
          if (d < bestD) {
            bestD = d
            best = t
          }
        }
    return best
  }

  /**
   * Runs before the local walkers and riders each street step. `actors` = the street sim's live list (rt ones
   * are pushed into it); `local(actor)` = a walker / rider some local driver moves that may be retired (not one
   * traffic duty is dealing with).
   */
  step(
    dt: number,
    actors: Actor[],
    camera: Position,
    visible: ((point: Position) => boolean) | undefined,
    local: (actor: Actor) => boolean,
  ) {
    const hosted: Record<Kind, boolean> = {person: this.hosts('person'), scooter: this.hosts('scooter')}
    const live = new Set(actors)
    for (const [id, actor] of this.bound) {
      const kind = actor.kind as Kind
      if (!hosted[kind] || !live.has(actor) || actor.remote !== id || !rtTraffic.entities.has(id)) {
        // rt stopped hosting it or removed it: it fades out where it stands. Without `remote` the street sim's
        // own driver moves and fades it (it never drives rt actors); local ones spawn again.
        this.bound.delete(id)
        if (live.has(actor) && actor.remote === id) {
          actor.leaving = true
          if (hosted[kind]) actor.scale = 0
          actor.remote = undefined
          this.stats.faded++
        }
      }
    }
    if (!hosted.person && !hosted.scooter) return
    for (const actor of actors)
      if (
        (actor.kind === 'person' || actor.kind === 'scooter') &&
        actor.remote !== undefined &&
        !this.bound.has(actor.remote) &&
        !actor.leaving
      )
        this.bound.set(actor.remote, actor)
    // Local walkers and riders nobody sees are retired; rt ones take the sidewalks and roads.
    for (const actor of actors) {
      if (actor.kind !== 'person' && actor.kind !== 'scooter') continue
      if (!hosted[actor.kind] || actor.remote !== undefined || actor.leaving || !local(actor)) continue
      const seen = visible ? visible(actor) : Math.hypot(actor.x - camera.x, actor.z - camera.z) < 60
      if (!seen) {
        actor.leaving = true
        actor.scale = 0
        this.stats.retired++
      }
    }
    const t = rtTraffic.renderTime()
    for (const entity of rtTraffic.entities.values()) {
      const kind = entity.kind
      if ((kind !== 'person' && kind !== 'scooter') || !hosted[kind] || !entity.samples.length) continue
      const pose = rtPose(entity, t, this.pose)
      let actor = this.bound.get(entity.id)
      const far = Math.hypot(pose.x - camera.x, pose.z - camera.z)
      if (!actor) {
        if (far > SHOW_M[kind]) continue
        const track = this.nearest(kind, pose.x, pose.z)
        if (!track) continue // outside this cell's streets: shown once the camera's cell has them
        actor = kind === 'person' ? this.walker(entity.id, track, pose) : this.rider(entity.id, track, pose)
        actors.push(actor)
        this.bound.set(entity.id, actor)
        this.trackAt.set(actor, {x: pose.x, z: pose.z})
        this.stats.shown++
      } else if (far > SHOW_M[kind] + 10) {
        // Out of the shown range (rt still sends it a little further): fade, rt re-creates it if it returns.
        actor.leaving = true
        actor.remote = undefined
        this.bound.delete(entity.id)
        continue
      }
      this.apply(actor, kind, pose, entity.conn, dt)
    }
  }

  private walker(id: number, track: Track, pose: RtSample): Actor {
    return {
      id: `rt_p${id}`,
      track,
      dist: 0,
      speed: pose.v,
      kind: 'person',
      down: 0,
      dodge: 0,
      x: pose.x,
      y: 0,
      z: pose.z,
      yaw: 0,
      scale: 0,
      leaving: false,
      halfWidth: 0.3,
      halfLength: 0.3,
      height: 1.5,
      laneCompliant: true,
      encroachmentKind: 'none',
      encroachOffset: 0,
      remote: id,
    } as Actor
  }

  private rider(id: number, track: Track, pose: RtSample): Actor {
    return {
      id: `rt_b${id}`,
      track,
      dist: 0,
      speed: pose.v,
      kind: 'scooter',
      down: 0,
      dodge: 0,
      x: pose.x,
      y: 0,
      z: pose.z,
      yaw: 0,
      scale: 0,
      leaving: false,
      halfWidth: 0.3,
      halfLength: 0.85,
      height: 1.5,
      violation: 'none',
      violations: [],
      violationMask: 0,
      vehicleSubtype: subtypeOf(id),
      laneCompliant: true,
      encroachmentKind: 'none',
      encroachOffset: 0,
      cited: false,
      dutyState: 'normal',
      remote: id,
    } as Actor
  }

  private apply(actor: Actor, kind: Kind, pose: RtSample, conn: boolean, dt: number) {
    const at = this.trackAt.get(actor)
    if (!at || Math.hypot(pose.x - at.x, pose.z - at.z) > 12) {
      actor.track = this.nearest(kind, pose.x, pose.z) ?? actor.track
      this.trackAt.set(actor, {x: pose.x, z: pose.z})
    }
    const tr = actor.track
    actor.dist = Math.max(0, Math.min(tr.length, (pose.x - tr.start.x) * tr.dx + (pose.z - tr.start.z) * tr.dz))
    // Core yaw = atan2(hz, hx); actor yaw = atan2(dx, dz).
    actor.yaw = Math.atan2(Math.cos(pose.yaw), Math.sin(pose.yaw))
    actor.x = pose.x
    actor.z = pose.z
    const reference = trackHeight(tr, actor.dist)
    actor.y = this.sampleGround?.(pose.x, pose.z, reference, false) ?? reference
    actor.speed = pose.v
    actor.down = 0
    actor.scale = Math.min(1, actor.scale + dt / FADE_S)
    // `brake`: a walker standing (at a kerb for the light, or a stop of its own) or a rider waiting at the
    // line; `conn`: a walker on a crossing, a rider in a junction.
    actor.waitingForSignal = pose.brake && pose.v < 0.1
    if (kind === 'person') actor.onCrossing = conn
    else {
      actor.pitch = 0
      actor.roll = 0
    }
  }
}
