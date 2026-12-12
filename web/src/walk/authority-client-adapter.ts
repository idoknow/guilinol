import type {InputV5Frame} from '../../../lib/input-v5.mjs'
import type {AuthoritySelf} from '../net-authority'
import type {AuthorityPresentationCorrection, WalkerAuthorityAdapter} from '../net-authority-client'
import type {AuthorityWelcome} from '../net-authority-transport'
import type {CommandInputFrame} from './command-input.mjs'
import {walkConfig as cfg} from './config'
import {
  AUTHORITY_BUTTONS,
  AUTHORITY_VEHICLE_FLAGS,
  WALKER_AUTHORITY_SCHEMA,
  type AuthorityInput,
  type WalkerAuthorityBindings,
  type WalkerAuthorityState,
} from './authority-bindings'
import type {WalkCtx} from './walker-ctx'

type Checkpoint = ReturnType<WalkerAuthorityBindings['snapshot']>
export interface WalkerPredictionState extends WalkerAuthorityState {
  id: string
  checkpoint: Checkpoint
  /** At most four real input frames after the complete physics checkpoint. */
  pending: AuthorityInput[]
}

const CHECKPOINT_INTERVAL = 4
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

function predictionState(value: unknown): value is WalkerPredictionState {
  return record(value) && typeof value.id === 'string' && record(value.checkpoint) &&
    value.checkpoint.schema === WALKER_AUTHORITY_SCHEMA && Array.isArray(value.pending)
}

/**
 * Connects prediction to the real WalkCtx/Rapier/controllers. A history row is a complete
 * physics checkpoint plus a bounded input suffix; it is never just an xyz pose.
 */
export function createWalkerAuthorityAdapter(ctx: WalkCtx, bindings: WalkerAuthorityBindings):
  WalkerAuthorityAdapter<WalkerPredictionState> & {dispose(): void} {
  let id = ''
  let closed = false

  function makeState(checkpoint: Checkpoint, pending: AuthorityInput[]): WalkerPredictionState {
    return {id, ...bindings.state(), checkpoint, pending}
  }

  function seedFoot(row: Record<string, unknown>): WalkerPredictionState {
    if (row.mode !== 'foot') throw Error('vehicle entry requires a complete controller snapshot')
    if (ctx.swim?.active) throw Error('swimming requires a complete controller snapshot')
    if (![row.x, row.y, row.z, row.yaw, row.v].every(value => typeof value === 'number' && Number.isFinite(value))) {
      throw new TypeError('invalid authoritative foot pose')
    }
    if (typeof row.id !== 'string' || row.id !== id) throw Error('authoritative player/session mismatch')
    if (typeof row.worldId === 'string' && row.worldId !== bindings.worldId) throw Error('authoritative world mismatch')
    const x = row.x as number, y = row.y as number, z = row.z as number
    const yaw = row.yaw as number, speed = row.v as number
    if (ctx.rides?.car || ctx.rides?.bike || ctx.rides?.boat) ctx.rides.resetAuthorityState()
    ctx.applyFootController()
    ctx.sim.sync(x, z, true)
    const center = {x, y: y + cfg.height / 2, z}
    ctx.sim.body.setTranslation(center, true)
    ctx.sim.body.setNextKinematicTranslation(center)
    ctx.sim.syncCachedBodyPose(center)
    if (!ctx.sim.safeStep('authority:seed') || ctx.sim.locked) throw Error('authoritative world is locked')
    ctx.yaw = yaw
    ctx.facing = yaw
    ctx.vx = Math.sin(yaw) * speed
    ctx.vz = -Math.cos(yaw) * speed
    ctx.velocity = 0
    ctx.grounded = row.grounded === true
    ctx.jumpStage = ctx.grounded ? 'none' : 'air'
    ctx.figure.position.set(x, y, z)
    ctx.figure.rotation.y = yaw
    ctx.poseInterp.snap(x, y, z, yaw)
    bindings.resetSession(Number(row.tick), Number(row.ackSeq))
    return makeState(bindings.snapshot(), [])
  }

  function restore(raw: unknown): WalkerPredictionState {
    if (closed) throw Error('walker authority adapter is disposed')
    if (predictionState(raw)) {
      if (raw.id !== id) throw Error('prediction session mismatch')
      restore(raw.checkpoint)
      for (const frame of raw.pending) bindings.step(frame)
      return makeState(raw.checkpoint, [...raw.pending])
    }
    if (record(raw) && raw.schema === WALKER_AUTHORITY_SCHEMA) {
      bindings.restore(raw as Checkpoint)
      return makeState(raw as Checkpoint, [])
    }
    // A future full server snapshot may be enveloped in a JSON control packet. It must
    // use the same real Walker schema; a vehicle pose alone is not promoted to a snapshot.
    if (record(raw) && record(raw.snapshot) && raw.snapshot.schema === WALKER_AUTHORITY_SCHEMA) {
      return restore(raw.snapshot)
    }
    if (record(raw)) return seedFoot(raw)
    throw new TypeError('invalid authoritative Walker state')
  }

  function readIntent(): CommandInputFrame {
    const keys = bindings.readLocalInput(1 / 20)
    let ax = clamp(keys.right, -1, 1), az = clamp(keys.forward, -1, 1)
    const magnitude = Math.hypot(ax, az)
    if (magnitude > 1) { ax /= magnitude; az /= magnitude }
    let buttons = 0
    if (keys.run) buttons |= AUTHORITY_BUTTONS.RUN
    if (keys.crouch) buttons |= AUTHORITY_BUTTONS.CROUCH
    if (keys.jump) buttons |= AUTHORITY_BUTTONS.JUMP
    if (keys.ascend) buttons |= AUTHORITY_BUTTONS.ASCEND
    if (keys.dive) buttons |= AUTHORITY_BUTTONS.DIVE
    const riding = !!(ctx.rides?.car || ctx.rides?.bike || ctx.rides?.boat)
    if (!riding) return {ax, az, yaw: ctx.yaw, buttons}
    const ride = bindings.readLocalRideInput()
    let flags = 0
    if (ctx.rides?.car && ride.wheelie) flags |= AUTHORITY_VEHICLE_FLAGS.HANDBRAKE
    if (!ctx.rides?.car && ride.wheelie) flags |= AUTHORITY_VEHICLE_FLAGS.WHEELIE
    if (ride.tuck) flags |= AUTHORITY_VEHICLE_FLAGS.TUCK
    if (ride.horn || ride.carHorn) flags |= AUTHORITY_VEHICLE_FLAGS.HORN
    return {
      ax: 0,
      az: 0,
      yaw: ctx.yaw,
      buttons,
      vehicle: {
        steer: clamp(keys.right, -1, 1),
        throttle: clamp(keys.forward, 0, 1),
        brake: clamp(-keys.forward, 0, 1),
        flags,
      },
    }
  }

  return {
    readIntent,
    begin(welcome: AuthorityWelcome) {
      if (closed) throw Error('walker authority adapter is disposed')
      if (!bindings.worldId) throw Error('await the real city collision digest before joining')
      if (welcome.worldId && welcome.worldId !== bindings.worldId) throw Error('server/client collision world mismatch')
      id = welcome.id
    },
    restore,
    step(state: WalkerPredictionState, input: InputV5Frame) {
      const restored = restore(state)
      bindings.step(input)
      let pending = [...restored.pending, input]
      let checkpoint = restored.checkpoint
      if (pending.length >= CHECKPOINT_INTERVAL) {
        checkpoint = bindings.snapshot()
        pending = []
      }
      return makeState(checkpoint, pending)
    },
    present(state: WalkerPredictionState, correction: AuthorityPresentationCorrection<WalkerPredictionState>) {
      restore(state)
      const pose = bindings.state()
      const residual = correction.hard ? {x: 0, y: 0, z: 0, yaw: 0, velocity: 0} : correction.position
      const yaw = pose.yaw + (correction.hard ? 0 : correction.yaw)
      const x = pose.x + residual.x, y = pose.y + residual.y, z = pose.z + residual.z
      // poseInterp and the figure are presentation-only. The real body remains at the
      // reconciled physical target restored above, so smoothing cannot become a speed hack.
      ctx.poseInterp.snap(x, y, z, yaw)
      ctx.figure.position.set(x, y, z)
      ctx.figure.rotation.y = yaw
      ctx.facing = yaw
      ctx.poseSpeedValue = Math.max(0, pose.v + (correction.hard ? 0 : correction.velocity))
    },
    end() { bindings.clearInput() },
    dispose() {
      if (closed) return
      closed = true
      bindings.dispose()
      id = ''
    },
  }
}
