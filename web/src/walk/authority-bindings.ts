import R from '@dimforge/rapier3d-compat'
import {collisionPackDigest} from '../../../lib/sim/collision-world.mjs'
import {walkConfig as cfg} from './config'
import {knockdown} from './knockdown'
import type {WalkCtx} from './walker-ctx'
import type {VehicleRideControlInput} from '../ui/vehicle-controls'

export const WALKER_AUTHORITY_SCHEMA = 'walker-authority/v1' as const
export const AUTHORITY_BUTTONS = Object.freeze({RUN: 1, CROUCH: 2, JUMP: 4, ASCEND: 8, DIVE: 16})
export const AUTHORITY_VEHICLE_FLAGS = Object.freeze({HANDBRAKE: 1, WHEELIE: 2, TUCK: 4, HORN: 8})
const TICK_SECONDS = 1 / 20
const PHYSICS_SUBSTEPS = 3
const INPUT_KEYS = new Set(['seq', 'ax', 'az', 'yaw', 'pitch', 'buttons', 'vehicle'])
const VEHICLE_KEYS = new Set(['steer', 'throttle', 'brake', 'flags'])
const WORLD_ONLY_KEYS = ['x', 'y', 'z', 'position', 'pos', 'v', 'vx', 'vy', 'vz', 'velocity', 'timestamp']

export interface AuthorityVehicleIntent {
  steer: number
  throttle: number
  brake: number
  flags: number
}

export interface AuthorityInput {
  seq: number
  ax: number
  az: number
  yaw: number
  pitch?: number
  buttons: number
  vehicle?: AuthorityVehicleIntent
}

export interface AuthorityTickInput {
  keys: {right: number; forward: number; run: boolean; crouch: boolean; jump: boolean; ascend: boolean; dive: boolean}
  ride: VehicleRideControlInput
}

type TickSource = () => {input: AuthorityInput; tick: AuthorityTickInput} | null
const tickSources = new WeakMap<WalkCtx, TickSource>()

/** Called by the production tick. No source is installed during ordinary local play. */
export function authorityTickInput(ctx: WalkCtx): AuthorityTickInput | null {
  return tickSources.get(ctx)?.()?.tick ?? null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
function uint16(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= 0xffff
}
function validateIntent(frame: unknown): AuthorityInput {
  if (!isRecord(frame)) throw new TypeError('authority input must be an object')
  for (const key of WORLD_ONLY_KEYS) {
    if (Object.hasOwn(frame, key)) throw new TypeError(`client world-state field is not input: ${key}`)
  }
  for (const key of Object.keys(frame)) {
    if (!INPUT_KEYS.has(key)) throw new TypeError(`input key is outside the intent whitelist: ${key}`)
  }
  if (!uint16(frame.seq)) throw new RangeError('input seq must be uint16')
  if (![frame.ax, frame.az, frame.yaw].every(finite)) throw new RangeError('input axes and yaw must be finite')
  if (Math.abs(frame.ax as number) > 1 || Math.abs(frame.az as number) > 1) throw new RangeError('input axes must be in [-1,1]')
  if (frame.pitch !== undefined && !finite(frame.pitch)) throw new RangeError('input pitch must be finite')
  if (!uint16(frame.buttons)) throw new RangeError('input buttons must be uint16')
  if (frame.vehicle !== undefined) {
    const vehicle = frame.vehicle
    if (!isRecord(vehicle)) throw new TypeError('vehicle must be an intent object')
    for (const key of Object.keys(vehicle)) {
      if (!VEHICLE_KEYS.has(key)) throw new TypeError(`vehicle key is outside the intent whitelist: ${key}`)
    }
    if (![vehicle.steer, vehicle.throttle, vehicle.brake].every(finite) || !uint16(vehicle.flags)) {
      throw new RangeError('vehicle axes or flags are invalid')
    }
    if (Math.abs(vehicle.steer as number) > 1 || (vehicle.throttle as number) < 0 || (vehicle.throttle as number) > 1 ||
      (vehicle.brake as number) < 0 || (vehicle.brake as number) > 1) {
      throw new RangeError('vehicle axes are outside the protocol range')
    }
  }
  return structuredClone(frame) as unknown as AuthorityInput
}

function neutralRide(ctx: WalkCtx): VehicleRideControlInput {
  return {...ctx.ZERO_RIDE_INPUT}
}

export function authorityControls(ctx: WalkCtx, input: AuthorityInput): AuthorityTickInput {
  const vehicle = input.vehicle
  const forward = vehicle ? vehicle.throttle - vehicle.brake : input.az
  const right = vehicle ? vehicle.steer : input.ax
  const flags = vehicle?.flags ?? 0
  return {
    keys: {
      right,
      forward,
      run: Boolean(input.buttons & AUTHORITY_BUTTONS.RUN),
      crouch: Boolean(input.buttons & AUTHORITY_BUTTONS.CROUCH),
      jump: Boolean(input.buttons & AUTHORITY_BUTTONS.JUMP),
      ascend: Boolean(input.buttons & AUTHORITY_BUTTONS.ASCEND),
      dive: Boolean(input.buttons & AUTHORITY_BUTTONS.DIVE),
    },
    ride: {
      ...neutralRide(ctx),
      wheelie: Boolean(flags & (AUTHORITY_VEHICLE_FLAGS.HANDBRAKE | AUTHORITY_VEHICLE_FLAGS.WHEELIE)),
      tuck: Boolean(flags & AUTHORITY_VEHICLE_FLAGS.TUCK),
      horn: Boolean(flags & AUTHORITY_VEHICLE_FLAGS.HORN),
      carHorn: Boolean(flags & AUTHORITY_VEHICLE_FLAGS.HORN),
    },
  }
}

/**
 * Serializable transition journal for the production controllers whose state lives in closures.
 * It is not another dynamics model: restore resets and invokes the exact production methods,
 * including recorded collision-query/RNG results. A mount/reset is a compact new baseline.
 */
type Json = null | boolean | number | string | Json[] | {[key: string]: Json | undefined}
type JournalEntry =
  | {root: string; args: Json[]}
  | {fn: string; args: Json[]; result?: Json}
export interface AuthorityJournal {
  version: 1
  initial: string
  entries: JournalEntry[]
}
interface ReplayOptions {
  readOnly?: readonly string[]
  barriers?: readonly string[]
  initial: string
  initialArgs?: unknown[]
}
interface CallbackRecord {fn: (...args: unknown[]) => unknown; id: string}
const UNPORTABLE = '__authority_unportable__'
const REFERENCE = '__authority_reference__:'

function cloneJournal(value: unknown): Json {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value as Json
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      if (Number.isNaN(value)) return UNPORTABLE
      return value > 0 ? 'Infinity' : '-Infinity'
    }
    return value
  }
  if (value === undefined) return UNPORTABLE
  if (Array.isArray(value)) return value.map(cloneJournal)
  if (isRecord(value)) {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return UNPORTABLE
    const out: {[key: string]: Json | undefined} = {}
    for (const [key, child] of Object.entries(value)) out[key] = cloneJournal(child)
    return out
  }
  return UNPORTABLE
}
function reviveJournal(value: Json): unknown {
  if (value === UNPORTABLE) return undefined
  if (value === 'Infinity') return Infinity
  if (value === '-Infinity') return -Infinity
  if (Array.isArray(value)) return value.map(reviveJournal)
  if (isRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value)) out[key] = reviveJournal(child as Json)
    return out
  }
  return value
}
function encodeJournal(entries: readonly JournalEntry[]): Json {
  return cloneJournal(entries)
}

export interface AuthorityReplayChannel {
  snapshot(): AuthorityJournal
  restore(snapshot: AuthorityJournal): void
  dispose(): void
}

/** Journal a controller in place; getters and read-only probes remain untouched. */
export function attachAuthorityReplay<T extends Record<string, unknown>>(target: T, options: ReplayOptions): AuthorityReplayChannel {
  let entries: JournalEntry[] = []
  let restoring = false
  let replayEntries: JournalEntry[] = []
  let replayAt = 0
  let disposed = false
  const callbacks = new Map<string, CallbackRecord>()
  const originals = new Map<string, (...args: unknown[]) => unknown>()
  const readOnly = new Set(options.readOnly ?? [])
  const barriers = new Set(options.barriers ?? ['mount', 'reset'])
  let callbackSeq = 0
  let referenceSeq = 0
  const references = new Map<string, object>()
  const referenceIds = new WeakMap<object, string>()

  function reference(value: object): string {
    const existing = referenceIds.get(value)
    if (existing) return existing
    const id = `${REFERENCE}${referenceSeq++}`
    referenceIds.set(value, id)
    references.set(id, value)
    return id
  }
  function cloneValue(value: unknown): Json {
    if (value === null || typeof value === 'boolean' || typeof value === 'string') return value as Json
    if (typeof value === 'number') {
      if (Number.isNaN(value)) return UNPORTABLE
      if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity'
      return value
    }
    if (value === undefined) return UNPORTABLE
    if (Array.isArray(value)) return value.map(cloneValue)
    if (isRecord(value)) {
      const proto = Object.getPrototypeOf(value)
      if (proto !== Object.prototype && proto !== null) return reference(value)
      const out: {[key: string]: Json | undefined} = {}
      for (const [key, child] of Object.entries(value)) out[key] = cloneValue(child)
      return out
    }
    return UNPORTABLE
  }
  function reviveValue(value: Json): unknown {
    if (typeof value === 'string' && value.startsWith(REFERENCE)) {
      const original = references.get(value)
      if (!original) throw new Error(`object reference ${value} is not portable`)
      return original
    }
    return reviveJournal(value)
  }
  function journalArgs(args: unknown[], prefix: string): Json[] {
    return args.map((arg, index) => typeof arg === 'function' ? `callback:${prefix}:${index}` : cloneValue(arg))
  }
  function recordArgs(args: unknown[], prefix: string): unknown[] {
    return args.map((arg, index) => {
      if (typeof arg !== 'function') return arg
      const id = `callback:${prefix}:${index}:${callbackSeq++}`
      const fn = arg as (...args: unknown[]) => unknown
      callbacks.set(id, {fn, id})
      return (...callbackArgs: unknown[]) => {
        const result = fn(...callbackArgs)
        if (!restoring) entries.push({fn: id, args: journalArgs(callbackArgs, id), ...(result === undefined ? {} : {result: cloneValue(result)})})
        return result
      }
    })
  }
  function replayValue(value: Json): unknown {
    if (typeof value === 'string' && value.startsWith('callback:')) {
      return (...args: unknown[]) => {
        if (restoring) {
          const entry = replayEntries[replayAt++]
          if (!entry || !('fn' in entry) || entry.fn !== value) {
            throw new Error(`production callback journal diverged at ${value}`)
          }
          return reviveJournal(entry.result as Json)
        }
        const original = callbacks.get(value)
        if (!original) throw new Error(`callback ${value} is not portable; install a deterministic server callback`)
        const result = original.fn(...args)
        entries.push({fn: value, args: journalArgs(args, value), ...(result === undefined ? {} : {result: cloneValue(result)})})
        return result
      }
    }
    if (Array.isArray(value)) return value.map(replayValue)
    if (isRecord(value)) {
      const out: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(value)) out[key] = replayValue(child as Json)
      return out
    }
    return reviveJournal(value)
  }
  function replayArg(value: Json): unknown {
    if (Array.isArray(value)) return value.map(replayArg)
    if (isRecord(value)) {
      const out: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(value)) out[key] = replayValue(child as Json)
      return out
    }
    return replayValue(value)
  }

  for (const [name, candidate] of Object.entries(target)) {
    if (typeof candidate !== 'function' || readOnly.has(name)) continue
    const original = candidate as (...args: unknown[]) => unknown
    originals.set(name, original)
    ;(target as Record<string, unknown>)[name] = function(this: unknown, ...args: unknown[]) {
      if (disposed) throw new Error('authority controller is disposed')
      if (restoring) return original.apply(this, args)
      if (barriers.has(name)) entries = []
      const id = `${options.initial}:${entries.length}:${name}`
      entries.push({root: name, args: journalArgs(args, id)})
      return original.apply(this, recordArgs(args, id))
    }
  }

  return {
    snapshot() {
      return {version: 1, initial: options.initial, entries: structuredClone(encodeJournal(entries) as unknown as JournalEntry[])}
    },
    restore(snapshot) {
      if (disposed) throw new Error('authority controller is disposed')
      if (!snapshot || snapshot.version !== 1 || snapshot.initial !== options.initial || !Array.isArray(snapshot.entries)) {
        throw new TypeError(`invalid ${options.initial} authority journal`)
      }
      replayEntries = structuredClone(snapshot.entries)
      entries = []
      restoring = true
      replayAt = 0
      try {
        const reset = originals.get(options.initial)
        if (!reset) throw new Error(`missing initial production method ${options.initial}`)
        const first = replayEntries[0]
        if (!first || !('root' in first) || first.root !== options.initial) {
          reset.apply(target, options.initialArgs ?? [])
        }
        while (replayAt < replayEntries.length) {
          const entry = replayEntries[replayAt++]
          if (!('root' in entry)) throw new Error(`orphaned production callback at ${replayAt - 1}`)
          const method = originals.get(entry.root)
          if (!method) throw new Error(`missing production method ${entry.root}`)
          method.apply(target, entry.args.map(replayArg))
        }
        if (replayAt !== replayEntries.length) throw new Error('production journal did not restore exactly')
        entries = replayEntries
      } finally {
        restoring = false
      }
    },
    dispose() {
      if (disposed) return
      for (const [name, original] of originals) (target as Record<string, unknown>)[name] = original
      disposed = true
      callbacks.clear()
      entries = []
    },
  }
}

function captureMesh(mesh: import('three').Object3D | null) {
  if (!mesh) return null
  return {
    name: mesh.name,
    instanceId: typeof mesh.userData.instanceId === 'string' ? mesh.userData.instanceId : null,
    spawnKey: typeof mesh.userData.spawnCoordKey === 'string' ? mesh.userData.spawnCoordKey :
      typeof mesh.userData.coordKey === 'string' ? mesh.userData.coordKey : null,
    position: mesh.position.toArray(),
    quaternion: mesh.quaternion.toArray(),
    visible: mesh.visible,
  }
}

/**
 * While the authority client owns the walker's body, the legacy fixed-step loop must not
 * step the same Rapier world again. The walker tick consumes this once per phase.
 */
const authorityDriven = new WeakSet<WalkCtx>()
export function setAuthorityPhysicsCredit(ctx: WalkCtx, on: boolean): void {
  if (on) authorityDriven.add(ctx)
  else authorityDriven.delete(ctx)
}
export function consumeAuthorityPhysicsCredit(ctx: WalkCtx): boolean {
  return authorityDriven.has(ctx)
}

export interface WalkerAuthorityState {
  worldId: string
  tick: number
  seq: number | null
  x: number
  y: number
  z: number
  yaw: number
  v: number
  vx: number
  vy: number
  vz: number
  grounded: boolean
  mode: 'foot' | 'car' | 'bike' | 'bicycle' | 'boat' | 'passenger'
  crouching: boolean
  jumpStage: string
  swim: unknown
  vehicle: unknown
  seat: {index: number; vehicleId: string | null; holder: string | null; mounted: boolean}
}

/** Bind authoritative intent and rollback to the actual WalkCtx/Rapier/controller instances. */
export function createWalkerAuthorityBindings(ctx: WalkCtx) {
  let tick = 0
  let seq: number | null = null
  let current: AuthorityInput | null = null
  let disposed = false
  let restoring = false
  let worldId = ''
  const ready = collisionPackDigest(ctx.manifest).then(digest => {
    if (disposed) throw new Error('walker authority is disposed')
    worldId = digest
    return digest
  })
  const swimChannels = new Map<object, AuthorityReplayChannel>()
  const swimming = () => {
    const handle = ctx.swim
    if (!handle) return null
    let channel = swimChannels.get(handle)
    if (!channel) {
      channel = attachAuthorityReplay(handle as unknown as Record<string, unknown>, {
        initial: 'reset',
        barriers: ['reset'],
        readOnly: ['sampleAt', 'present', 'applyPose', 'clearPose', 'canMoveTo', 'getShorePrompt', 'getUnderwaterCameraFloorY',
          'getSurfaceCameraWaterY', 'getSnapshot', 'getProbe', 'getFxCounts', 'dispose'],
      })
      swimChannels.set(handle, channel)
    }
    return {handle, channel}
  }
  const knockdownChannel = attachAuthorityReplay(knockdown as unknown as Record<string, unknown>, {
    initial: 'reset',
    barriers: ['reset'],
    readOnly: ['getSnapshot'],
  })
  tickSources.set(ctx, () => current ? {input: current, tick: authorityControls(ctx, current)} : null)
  const localRead = ctx.input.read.bind(ctx.input)
  const localRideRead = ctx.input.readRideControls.bind(ctx.input)
  // Boat control lives in tick-ride.ts rather than tick.ts; wrap the same read port so every
  // real vehicle path receives the identical intent without adding a second movement path.
  ctx.input.read = (dt?: number) => current ? authorityControls(ctx, current).keys : localRead(dt)
  ctx.input.readRideControls = () => current ? authorityControls(ctx, current).ride : localRideRead()

  function assertLive() {
    if (disposed) throw new Error('walker authority is disposed')
    if (restoring) throw new Error('walker authority restore is already running')
  }
  function assertNewer(next: number) {
    if (seq !== null) {
      const delta = (next - seq) & 0xffff
      if (delta === 0 || delta >= 32768) throw new Error('stale or duplicate input sequence')
    }
  }
  function currentPose(): WalkerAuthorityState {
    const rides = ctx.rides
    const boat = rides?.boat?.position
    const body = ctx.sim.body.translation()
    const mode: WalkerAuthorityState['mode'] = ctx.passengerHolder ? 'passenger' : rides?.car ? 'car' :
      rides?.bike ? rides.rideKind === 'bicycle' ? 'bicycle' : 'bike' : boat ? 'boat' : 'foot'
    const boatProbe = rides?.boatProbe()
    const heading = rides?.heading ?? ctx.facing
    const vx = rides?.car ? rides.carVelX : boatProbe ? boatProbe.vx : ctx.vx
    const vz = rides?.car ? rides.carVelZ : boatProbe ? boatProbe.vz : ctx.vz
    return {
      worldId,
      tick,
      seq,
      x: boat?.x ?? body.x,
      y: boat?.y ?? body.y - cfg.height / 2,
      z: boat?.z ?? body.z,
      yaw: heading,
      v: rides ? Math.abs(rides.speed) : Math.hypot(ctx.vx, ctx.vz),
      vx,
      vy: ctx.velocity,
      vz,
      grounded: boat ? false : ctx.grounded,
      mode,
      crouching: ctx.crouching,
      jumpStage: ctx.jumpStage,
      swim: ctx.swim?.getSnapshot() ?? null,
      vehicle: rides?.authorityState ? {...rides.authorityState(), grounded: ctx.grounded} : null,
      seat: {
        index: 0,
        vehicleId: rides?.spotId ?? null,
        holder: ctx.passengerHolder,
        mounted: rides?.car ? ctx.driverPose.mounted : rides?.bike ? ctx.ridePose.mounted : mode === 'foot',
      },
    }
  }
  function state() {
    assertLive()
    return structuredClone(currentPose())
  }
  function snapshot() {
    assertLive()
    if (!worldId) throw new Error('await walker.authority.ready before taking a world-bound snapshot')
    const body = ctx.sim.body.translation(), next = ctx.sim.body.nextTranslation()
    const swim = swimming()
    return structuredClone({
      schema: WALKER_AUTHORITY_SCHEMA,
      worldId,
      tick,
      seq,
      input: current,
      physics: ctx.sim.captureAuthorityState(),
      character: {
        body: {x: body.x, y: body.y, z: body.z}, next: {x: next.x, y: next.y, z: next.z},
        vx: ctx.vx, vz: ctx.vz, velocity: ctx.velocity, grounded: ctx.grounded, wasGroundedFoot: ctx.wasGroundedFoot,
        crouching: ctx.crouching, jumpStage: ctx.jumpStage, jumpStageTimer: ctx.jumpStageTimer,
        coyoteTimer: ctx.coyoteTimer, jumpTimer: ctx.jumpTimer, yaw: ctx.yaw, pitch: ctx.pitch,
        facing: ctx.facing, visualSpeed: ctx.visualSpeed, wasLandmarkHit: ctx.wasLandmarkHit,
        airTracked: ctx.airTracked, airLaunchFootY: ctx.airLaunchFootY, airPeakFootY: ctx.airPeakFootY, airMinVy: ctx.airMinVy,
        wasBoat: ctx.wasBoat, wasCar: ctx.wasCar, wasBike: ctx.wasBike, bikeObstacle: ctx.bikeObstacle,
        safe: ctx.safe.toArray(), figurePosition: ctx.figure.position.toArray(), figureQuaternion: ctx.figure.quaternion.toArray(),
        passengerHolder: ctx.passengerHolder, elapsed: ctx.elapsed, steps: ctx.steps,
      },
      swim: ctx.swim?.getSnapshot() ?? null,
      swimJournal: swim?.channel.snapshot() ?? null,
      knockdown: knockdown.getSnapshot(),
      knockdownJournal: knockdownChannel.snapshot(),
      stamina: ctx.stamina.getSnapshot(),
      staminaUnlimited: ctx.staminaUnlimited,
      vehicles: ctx.rides?.captureAuthorityState?.() ?? null,
    })
  }
  function step(frame: AuthorityInput) {
    assertLive()
    const input = validateIntent(frame)
    assertNewer(input.seq)
    current = input
    ctx.yaw = input.yaw
    if (input.pitch !== undefined) ctx.pitch = input.pitch
    ctx.external = null
    ctx.tick(TICK_SECONDS, PHYSICS_SUBSTEPS, 0)
    ctx.sim.syncCachedBodyPose(ctx.sim.body.translation())
    tick++
    seq = input.seq
    return state()
  }
  function restore(raw: ReturnType<typeof snapshot>) {
    assertLive()
    if (!isRecord(raw) || raw.schema !== WALKER_AUTHORITY_SCHEMA || raw.worldId !== worldId) {
      throw new Error('walker snapshot schema or worldId mismatch')
    }
    if (!Number.isSafeInteger(raw.tick) || (raw.tick as number) < 0 || !(raw.seq === null || uint16(raw.seq))) {
      throw new RangeError('walker snapshot tick/seq is invalid')
    }
    const saved = structuredClone(raw)
    restoring = true
    ctx.resetWalkClock()
    try {
      ctx.sim.restoreAuthorityState(saved.physics)
      const channels = [...swimChannels.values(), knockdownChannel]
      for (const channel of channels) {
        if (channel === knockdownChannel) channel.restore(saved.knockdownJournal)
      }
      const swim = swimming()
      if (swim && saved.swimJournal) swim.channel.restore(saved.swimJournal)
      if (ctx.rides && saved.vehicles) ctx.rides.restoreAuthorityState(saved.vehicles)
      const c = saved.character
      for (const [key, value] of Object.entries({
        vx: c.vx, vz: c.vz, velocity: c.velocity, grounded: c.grounded, wasGroundedFoot: c.wasGroundedFoot,
        crouching: c.crouching, jumpStage: c.jumpStage, jumpStageTimer: c.jumpStageTimer,
        coyoteTimer: c.coyoteTimer, jumpTimer: c.jumpTimer, yaw: c.yaw, pitch: c.pitch, facing: c.facing,
        visualSpeed: c.visualSpeed, wasLandmarkHit: c.wasLandmarkHit, airTracked: c.airTracked,
        airLaunchFootY: c.airLaunchFootY, airPeakFootY: c.airPeakFootY, airMinVy: c.airMinVy,
        wasBoat: c.wasBoat, wasCar: c.wasCar, wasBike: c.wasBike, bikeObstacle: c.bikeObstacle,
        passengerHolder: c.passengerHolder, elapsed: c.elapsed, steps: c.steps,
      })) (ctx as unknown as Record<string, unknown>)[key] = value
      ctx.sim.body.setTranslation(c.body, true)
      ctx.sim.body.setNextKinematicTranslation(c.next)
      ctx.sim.syncCachedBodyPose(c.body)
      ctx.safe.fromArray(c.safe)
      ctx.figure.position.fromArray(c.figurePosition)
      ctx.figure.quaternion.fromArray(c.figureQuaternion)
      ctx.poseInterp.snap(c.body.x, c.body.y, c.body.z, ctx.rides?.heading)
      ctx.external = null
      ctx.stamina.setValue(saved.stamina.value, saved.stamina.exhausted)
      ctx.staminaUnlimited = saved.staminaUnlimited
      tick = saved.tick
      seq = saved.seq
      current = saved.input ? validateIntent(saved.input) : null
      return state()
    } finally {
      restoring = false
    }
  }
  const exported = {
    ready,
    get worldId() { return worldId },
    get tick() { return tick },
    get seq() { return seq },
    step,
    setInput(frame: AuthorityInput) {
      assertLive()
      const input = validateIntent(frame)
      assertNewer(input.seq)
      current = input
      ctx.yaw = input.yaw
      if (input.pitch !== undefined) ctx.pitch = input.pitch
      return state()
    },
    state,
    readLocalInput(dt?: number) { return localRead(dt) },
    readLocalRideInput() { return localRideRead() },
    clearInput() { current = null },
    resetSession(nextTick: number, ackSeq: number) {
      if (!Number.isSafeInteger(nextTick) || nextTick < 0 || (ackSeq !== -1 && !uint16(ackSeq))) throw new RangeError('invalid authority session clock')
      tick = nextTick
      seq = ackSeq === -1 ? null : ackSeq
      current = null
    },
    snapshot,
    restore,
    rollback: restore,
    exportCollisionPack: (options?: {requireDetailed?: boolean}) => ctx.sim.exportCollisionPack(options),
    captureMesh: () => captureMesh(ctx.rides?.car ?? ctx.rides?.bike ?? null),
    dispose() {
      if (disposed) return
      disposed = true
      tickSources.delete(ctx)
      ctx.input.read = localRead
      ctx.input.readRideControls = localRideRead
      knockdownChannel.dispose()
      for (const channel of swimChannels.values()) channel.dispose()
      swimChannels.clear()
    },
  }
  return exported
}

export type WalkerAuthorityBindings = ReturnType<typeof createWalkerAuthorityBindings>

/** Owns a server-approved body in a raw Rapier world created from a sealed city pack. */
export function createRapierBodyPose(body: R.RigidBody) {
  const at = body.translation()
  return {x: at.x, y: at.y, z: at.z}
}
