// Server-hosted pedestrians (rt, lib/traffic-core/city-peds.mjs) shown by the street sim.
//
// While rt traffic is active and its frames say the server hosts the pedestrians (`rtTraffic.pedsHosted`),
// every rt walker near the camera becomes a street `Actor` of kind 'person' (`actor.remote = id`, id
// `rt_p<id>` so every client draws the same passer-by), faded in, posed from the rt pose history (walkers
// are dead-reckoned: an omitted one goes on at its speed and heading), and dropped when rt removes it.
// The street sim then spawns no walkers of its own; local walkers nobody sees are retired, the ones in view
// walk on until they leave it. Without rt (offline harness, rt down) the local walkers come back by
// themselves: the sim spawns them again and the rt walkers fade out where they stand.
import {type RtSample, rtPose, rtTraffic} from './rt-feed.ts'
import {trackHeight} from './sim-shared.ts'
import type {Actor, Position, Track} from './sim-types.ts'

/** rt walkers are shown within this distance of the camera (rt sends them within 145 m, city-peds.mjs). */
const SHOW_M = 140
const FADE_S = 0.4
const GRID = 32

export class RtPeds {
  private readonly bound = new Map<number, Actor>()
  private readonly grid = new Map<number, Track[]>()
  private readonly pose: RtSample = {
    t: 0,
    x: 0,
    z: 0,
    yaw: 0,
    v: 0,
    indicator: 'none',
    brake: false,
  }
  /** Walk track of each bound actor, refreshed when it walks off it. */
  private readonly trackAt = new WeakMap<Actor, {x: number; z: number}>()
  stats = {shown: 0, retired: 0, faded: 0}

  constructor(
    tracks: Iterable<Track>,
    private readonly sampleGround?: (x: number, z: number, reference: number, car: boolean) => number | undefined,
  ) {
    for (const track of tracks) {
      if (!track.walk) continue
      const x0 = Math.floor(Math.min(track.start.x, track.end.x) / GRID),
        x1 = Math.floor(Math.max(track.start.x, track.end.x) / GRID)
      const z0 = Math.floor(Math.min(track.start.z, track.end.z) / GRID),
        z1 = Math.floor(Math.max(track.start.z, track.end.z) / GRID)
      for (let gx = x0; gx <= x1; gx++)
        for (let gz = z0; gz <= z1; gz++) {
          const key = gx * 65536 + gz
          let cell = this.grid.get(key)
          if (!cell) {
            cell = []
            this.grid.set(key, cell)
          }
          cell.push(track)
        }
    }
  }

  /** True while the server hosts the walkers: the street sim spawns none of its own. */
  get active() {
    return rtTraffic.active && rtTraffic.pedsHosted
  }

  get count() {
    return this.bound.size
  }

  /** Walk track nearest to (x, z) (for the layer height); undefined when none is within two cells. */
  private nearestWalk(x: number, z: number): Track | undefined {
    let best: Track | undefined
    let bestD = Infinity
    const cx = Math.floor(x / GRID),
      cz = Math.floor(z / GRID)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const t of this.grid.get((cx + i) * 65536 + (cz + j)) ?? []) {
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
   * Runs before the local walkers each street step. `actors` = the street sim's live list (rt walkers are
   * pushed into it); `localWalker(actor)` = a walker some local driver moves (legacy or core).
   */
  step(
    dt: number,
    actors: Actor[],
    camera: Position,
    visible: ((point: Position) => boolean) | undefined,
    localWalker: (actor: Actor) => boolean,
  ) {
    if (!this.active) {
      // rt stopped hosting: its walkers fade out where they stand; local walkers spawn again.
      if (this.bound.size) {
        // Without `remote` the street sim's own driver moves and fades them (it never drives rt actors).
        for (const actor of this.bound.values()) {
          actor.leaving = true
          actor.remote = undefined
          this.stats.faded++
        }
        this.bound.clear()
      }
      return
    }
    const live = new Set(actors)
    for (const [id, actor] of this.bound)
      if (!live.has(actor) || actor.remote !== id || !rtTraffic.entities.has(id)) {
        this.bound.delete(id)
        if (live.has(actor) && actor.remote === id) {
          actor.leaving = true
          actor.scale = 0
          actor.remote = undefined
        }
      }
    for (const actor of actors)
      if (actor.kind === 'person' && actor.remote !== undefined && !this.bound.has(actor.remote) && !actor.leaving)
        this.bound.set(actor.remote, actor)
    // Local walkers nobody sees are retired; rt walkers take the sidewalks.
    for (const actor of actors) {
      if (actor.kind !== 'person' || actor.remote !== undefined || actor.leaving || !localWalker(actor)) continue
      const seen = visible ? visible(actor) : Math.hypot(actor.x - camera.x, actor.z - camera.z) < 60
      if (!seen) {
        actor.leaving = true
        actor.scale = 0
        this.stats.retired++
      }
    }
    const t = rtTraffic.renderTime()
    for (const entity of rtTraffic.entities.values()) {
      if (entity.kind !== 'person' || !entity.samples.length) continue
      const pose = rtPose(entity, t, this.pose)
      let actor = this.bound.get(entity.id)
      if (!actor) {
        if (Math.hypot(pose.x - camera.x, pose.z - camera.z) > SHOW_M) continue
        const track = this.nearestWalk(pose.x, pose.z)
        if (!track) continue // outside this cell's streets: shown once the camera's cell has them
        actor = {
          id: `rt_p${entity.id}`,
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
          remote: entity.id,
        } as Actor
        actors.push(actor)
        this.bound.set(entity.id, actor)
        this.trackAt.set(actor, {x: pose.x, z: pose.z})
        this.stats.shown++
      } else if (Math.hypot(pose.x - camera.x, pose.z - camera.z) > SHOW_M + 10) {
        // Walked out of the shown range (rt still sends it a little further): fade, rt re-creates it if it returns.
        actor.leaving = true
        actor.remote = undefined
        this.bound.delete(entity.id)
        continue
      }
      this.apply(actor, pose, entity.conn, dt)
    }
  }

  private apply(actor: Actor, pose: RtSample, crossing: boolean, dt: number) {
    const at = this.trackAt.get(actor)
    if (!at || Math.hypot(pose.x - at.x, pose.z - at.z) > 12) {
      actor.track = this.nearestWalk(pose.x, pose.z) ?? actor.track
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
    // `brake` on a walker = standing (at a kerb for the light, or a stop of its own); `conn` = on a crossing.
    actor.waitingForSignal = pose.brake && pose.v < 0.1
    actor.onCrossing = crossing
  }
}
