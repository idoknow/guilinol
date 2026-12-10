// IDOK-1164 — street cars from the server (rt) instead of the local vehicle core.
//
// While `rtTraffic.active` (frames arriving), each cell's street `Traffic` shows the rt vehicles near
// the camera as ordinary car actors (`actor.remote = id`): created at scale 0 and faded in, posed
// ~110 ms in the past from the rt pose history (rt-feed.ts), removed when rt removes them. The local
// street sim stops spawning cars; local core cars that are out of view are retired, the ones in view
// keep driving (and yield to the rt cars) until they leave it — no pop either way.
// When rt traffic stops (socket closed, rt restarted, no frame for 1.6 s) every rt car becomes a
// local car on the spot: `remote` is cleared and CoreCars adopts it on its lane at the next step.
import type {Actor, Position, Track} from './sim-types.ts'
import {trackHeight} from './sim-shared.ts'
import {type RtSample, rtPose, rtTraffic} from './rt-feed.ts'

/** rt cars are shown within this distance of the camera (the street sim keeps actors ≤ 200 m). */
const SHOW_M = 195
const FADE_S = 0.4

function hash01(id: number, salt: number) {
  let h = Math.imul(id ^ salt, 2654435761) >>> 0
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}

export class RtCars {
  private readonly tracks = new Map<number, Track>()
  private readonly bound = new Map<number, Actor>()
  private readonly pose: RtSample = {t: 0, x: 0, z: 0, yaw: 0, v: 0, indicator: 'none', brake: false}
  private seq = 0
  /** rt cars handed to the local core when rt traffic stopped; taken back by id when it resumes. */
  private readonly handedBack = new Map<number, Actor>()
  /** Was rt traffic active at the previous step? */
  private wasActive = false
  /** rt cars shown / local cars retired since the switch (diagnostics, trafficProbe). */
  stats = {shown: 0, retired: 0, handedBack: 0}

  constructor(
    tracks: Iterable<Track>,
    private readonly sampleGround?: (x: number, z: number, reference: number, car: boolean) => number | undefined,
  ) {
    for (const track of tracks)
      if (!track.walk && !track.virtual && !this.tracks.has(track.id)) this.tracks.set(track.id, track)
  }

  get active() {
    return rtTraffic.active
  }

  get count() {
    return this.bound.size
  }

  /**
   * Runs before the core cars each street step. `actors` is the street sim's live list (rt cars are
   * pushed into it); `drivesLocally(actor)` tells which actors the local core drives.
   */
  step(
    dt: number,
    actors: Actor[],
    camera: Position,
    visible: ((point: Position) => boolean) | undefined,
    drivesLocally: (actor: Actor) => boolean,
  ) {
    const active = rtTraffic.active
    if (!active) {
      if (this.wasActive || this.bound.size) this.handBack(actors)
      this.wasActive = false
      return
    }
    if (!this.wasActive) {
      // Handed-back cars that rt no longer has stay local until they leave the view.
      for (const [id, actor] of this.handedBack)
        if (!rtTraffic.entities.has(id) || actor.leaving) this.handedBack.delete(id)
    }
    this.wasActive = true
    // Removed by rt (left the player's interest area or despawned out of everyone's view).
    const removed = new Set(rtTraffic.removed.splice(0))
    for (const actor of actors)
      if (actor.remote !== undefined && (removed.has(actor.remote) || !rtTraffic.entities.has(actor.remote))) {
        actor.leaving = true
        actor.scale = 0
        this.bound.delete(actor.remote)
        actor.remote = undefined
      }
    // Bindings whose actor the street sim dropped (beyond 200 m, or another cell took it over).
    const live = new Set(actors)
    for (const [id, actor] of this.bound) if (!live.has(actor) || actor.remote !== id) this.bound.delete(id)
    for (const actor of actors)
      if (actor.remote !== undefined && !this.bound.has(actor.remote)) this.bound.set(actor.remote, actor)
    // Local core cars nobody sees are retired; rt replaces them.
    for (const actor of actors) {
      if (actor.kind !== 'car' || actor.remote !== undefined || actor.leaving || actor.dutyState) continue
      if (!drivesLocally(actor)) continue
      const seen = visible ? visible(actor) : Math.hypot(actor.x - camera.x, actor.z - camera.z) < 60
      if (!seen) {
        actor.leaving = true
        actor.scale = 0
        this.stats.retired++
      }
    }
    const t = rtTraffic.renderTime()
    for (const entity of rtTraffic.entities.values()) {
      if (entity.kind === 'person' || entity.kind === 'scooter' || !entity.samples.length) continue
      const pose = rtPose(entity, t, this.pose)
      let actor = this.bound.get(entity.id)
      const back = this.handedBack.get(entity.id)
      if (!actor && back) {
        this.handedBack.delete(entity.id)
        if (live.has(back) && !back.leaving) {
          back.remote = entity.id // CoreCars releases it at its next step
          actor = back
          this.bound.set(entity.id, actor)
        }
      }
      if (!actor) {
        if (Math.hypot(pose.x - camera.x, pose.z - camera.z) > SHOW_M) continue
        const track = this.tracks.get(entity.lane)
        if (!track) continue // lane outside this cell's graph: shown once the camera's cell has it
        // Right after going online rt cars can sit where a local car still drives: wait (unshown)
        // until the local one has moved on or left the view, rather than draw two cars in one place.
        if (this.overlapsLocal(actors, pose.x, pose.z)) continue
        actor = {
          id: `rt_${entity.id}_${++this.seq}`,
          track,
          dist: 0,
          speed: pose.v,
          kind: 'car',
          down: 0,
          dodge: 0,
          x: pose.x,
          y: 0,
          z: pose.z,
          yaw: 0,
          scale: 0,
          leaving: false,
          halfWidth: entity.width / 2,
          halfLength: entity.length / 2,
          height: 1.5,
          laneCompliant: true,
          encroachmentKind: 'none',
          encroachOffset: 0,
          remote: entity.id,
          variantSeed: [hash01(entity.id, 0x51), hash01(entity.id, 0x7f)],
        } as Actor
        actors.push(actor)
        this.bound.set(entity.id, actor)
        this.stats.shown++
      }
      this.apply(actor, entity.lane, pose, dt)
    }
  }

  private overlapsLocal(actors: Actor[], x: number, z: number) {
    for (const other of actors)
      if (
        other.kind === 'car' &&
        other.remote === undefined &&
        !other.leaving &&
        Math.abs(other.x - x) < 7 &&
        Math.abs(other.z - z) < 7
      )
        return true
    return false
  }

  private apply(actor: Actor, laneId: number, pose: RtSample, dt: number) {
    const track = this.tracks.get(laneId)
    if (track) actor.track = track
    const tr = actor.track
    const along = (pose.x - tr.start.x) * tr.dx + (pose.z - tr.start.z) * tr.dz
    actor.dist = Math.max(0, Math.min(tr.length, along))
    // Core yaw = atan2(hz, hx); actor yaw = atan2(dx, dz).
    const hx = Math.cos(pose.yaw),
      hz = Math.sin(pose.yaw)
    actor.x = pose.x
    actor.z = pose.z
    const reference = trackHeight(tr, actor.dist)
    actor.y = this.sampleGround?.(pose.x, pose.z, reference, true) ?? reference
    actor.yaw = Math.atan2(hx, hz)
    actor.speed = pose.v
    actor.scale = Math.min(1, actor.scale + dt / FADE_S)
    actor.pitch = 0
    actor.roll = 0
    actor.indicator = pose.indicator
    actor.brake = pose.brake
  }

  /** rt traffic stopped: every rt car becomes a local car where it is (CoreCars adopts it next step). */
  private handBack(actors: Actor[]) {
    this.handedBack.clear()
    for (const actor of actors)
      if (actor.remote !== undefined) {
        this.handedBack.set(actor.remote, actor)
        actor.remote = undefined
        this.stats.handedBack++
      }
    this.bound.clear()
    rtTraffic.removed.length = 0
  }
}
