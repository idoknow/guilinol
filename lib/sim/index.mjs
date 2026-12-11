import R from '@dimforge/rapier3d-compat'
import {PHYSICS_DT, WALK_TUNING as tuning} from './tuning.mjs'
import {createLocomotion} from './locomotion.mjs'
import {createSwimCoordinator} from './swimmer.mjs'

export {createFixedTickClock} from './clock.mjs'

export const BUTTON_NONE = 0
export const BUTTON_RUN = 1
export const BUTTON_CROUCH = 2
export const BUTTON_JUMP = 4
export const BUTTON_ASCEND = 8
export const BUTTON_DIVE = 16

const CLIENT_WORLD_FIELDS = ['grounded', 'pos', 'position', 'v', 'velocity', 'vx', 'vy', 'vz', 'x', 'y', 'z']
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const uint16 = value => Number.isSafeInteger(value) && value >= 0 && value <= 0xffff
const finite = value => typeof value === 'number' && Number.isFinite(value)

function validateInput(input) {
  if (!isRecord(input)) throw new TypeError('input must be an object')
  const fields = CLIENT_WORLD_FIELDS.filter(field => Object.hasOwn(input, field)).sort()
  if (fields.length) throw new TypeError(`input contains client world fields: ${fields.join(',')}`)
  if (!uint16(input.seq)) throw new RangeError('input seq must be uint16')
  if (![input.ax, input.az, input.yaw].every(finite)) throw new RangeError('input axes and yaw must be finite')
  if (input.pitch !== undefined && !finite(input.pitch)) throw new RangeError('input pitch must be finite')
  if (!uint16(input.buttons)) throw new RangeError('input buttons must be uint16')
}

function intentFrom(input, modelYaw) {
  const ax = Math.max(-1, Math.min(1, input.ax))
  const az = Math.max(-1, Math.min(1, input.az))
  const rawX = ax * Math.cos(input.yaw) - az * Math.sin(input.yaw)
  const rawZ = -az * Math.cos(input.yaw) - ax * Math.sin(input.yaw)
  const rawLength = Math.hypot(rawX, rawZ)
  return {
    buttons: input.buttons,
    wishX: rawLength > 1e-5 ? rawX / rawLength : 0,
    wishZ: rawLength > 1e-5 ? rawZ / rawLength : 0,
    inputMag: Math.min(1, rawLength),
    wantsRun: Boolean(input.buttons & BUTTON_RUN),
    crouch: Boolean(input.buttons & BUTTON_CROUCH),
    jump: Boolean(input.buttons & BUTTON_JUMP),
    ascend: Boolean(input.buttons & BUTTON_ASCEND),
    dive: Boolean(input.buttons & BUTTON_DIVE),
    cameraPitch: input.pitch ?? tuning.pitch,
    modelYaw,
  }
}

function validateSnapshot(snapshot, worldId, ownsWorld) {
  if (!isRecord(snapshot)) throw new TypeError('snapshot must be an object')
  if (snapshot.worldId !== worldId) throw new Error(`world version mismatch: ${snapshot.worldId} !== ${worldId}`)
  if (!Number.isSafeInteger(snapshot.tick) || snapshot.tick < 0) throw new RangeError('snapshot tick is invalid')
  if (!(snapshot.seq === null || uint16(snapshot.seq))) throw new RangeError('snapshot seq is invalid')
  if (![snapshot.x, snapshot.y, snapshot.z, snapshot.yaw, snapshot.vx, snapshot.vy, snapshot.vz].every(finite)) {
    throw new RangeError('snapshot contains non-finite state')
  }
  if (ownsWorld && !(snapshot.physics instanceof Uint8Array)) throw new TypeError('snapshot physics state is missing')
  if (!ownsWorld && snapshot.physics !== null) throw new TypeError('shared actors must not replace their regional physics world')
  if (snapshot.grounded !== true && snapshot.grounded !== false) throw new TypeError('snapshot grounded is invalid')
  if (snapshot.mode !== 'foot') throw new RangeError('snapshot mode is unsupported')
  if (!isRecord(snapshot.simulation)) throw new TypeError('snapshot locomotion state is missing')
  return structuredClone(snapshot)
}

function colliderDesc(spec) {
  if (spec.type !== 'cuboid') throw new TypeError(`unsupported collider type: ${spec.type}`)
  const [hx, hy, hz] = spec.halfExtents
  const [x, y, z] = spec.translation ?? [0, 0, 0]
  const desc = R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z)
  const yaw = spec.yaw ?? 0
  if (yaw) desc.setRotation({x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2)})
  return desc
}

function createController(world) {
  const controller = world.createCharacterController(tuning.skin)
  controller.setMaxSlopeClimbAngle(tuning.slope)
  controller.setMinSlopeSlideAngle(tuning.slope)
  controller.enableAutostep(tuning.step, tuning.stepWidth, false)
  controller.enableSnapToGround(tuning.snap)
  return controller
}

/**
 * Real shared Walker/swimmer simulation. Pass an existing {physicsWorld, controller, body, capsule}
 * (or the createPhysics handle as `physics`) to adopt the Walker's only capsule in a regional RWorld.
 */
export async function createSimulation(options = {}) {
  const worldId = options.worldId ?? 'default'
  if (typeof worldId !== 'string' || !worldId) throw new TypeError('worldId must be a non-empty string')
  await R.init()
  const adopted = options.physics ?? null
  const ownsWorld = !options.physicsWorld && !adopted
  const spawn = options.spawn ?? {x: 0, y: 0.03, z: 0, yaw: 0}
  let world = options.physicsWorld ?? adopted?.world ?? new R.World({x: 0, y: tuning.gravity, z: 0})
  if (ownsWorld) world.timestep = PHYSICS_DT
  let body
  let capsule
  let controller
  if (ownsWorld) {
    controller = createController(world)
    const shape = new R.Capsule(tuning.height / 2 - tuning.radius, tuning.radius)
    body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(
      spawn.x, spawn.y + tuning.height / 2, spawn.z,
    ))
    capsule = world.createCollider(new R.ColliderDesc(shape), body)
  } else {
    body = options.body ?? adopted?.body
    capsule = options.capsule ?? adopted?.capsule
    controller = options.controller ?? adopted?.controller
    if (!world || !body || !capsule || !controller) {
      throw new TypeError('physicsWorld, body, capsule and controller must be adopted together')
    }
  }
  const bodyHandle = body.handle
  const capsuleHandle = capsule.handle
  if (ownsWorld) for (const spec of options.colliders ?? []) world.createCollider(colliderDesc(spec))

  let tick = 0
  let seq = null
  let destroyed = false

  const groundRay = ownsWorld ? new R.Ray({x: 0, y: 0, z: 0}, {x: 0, y: -1, z: 0}) : null
  const exported = {}
  function makeIO() {
    return {
      stepWorld: () => {
        if (options.stepWorld) return options.stepWorld(exported)
        if (adopted?.safeStep) {
          const result = adopted.safeStep('authority:locomotion')
          if (result === false && adopted.locked) throw new Error('physics world is locked')
          return result
        }
        return world.step()
      },
      groundSurface: adopted?.groundSurface ?? ((x, z, footY) => {
        if (!groundRay) return null
        groundRay.origin.x = x
        groundRay.origin.y = footY + 0.18
        groundRay.origin.z = z
        const hit = world.castRayAndGetNormal(groundRay, 0.5, false, undefined, undefined, capsule)
        if (!hit) return null
        const slope = Math.acos(Math.min(1, Math.abs(hit.normal.y)))
        return slope > tuning.slope + 0.18 ? null : {y: groundRay.origin.y - hit.timeOfImpact, slope, kind: 'ground'}
      }),
      footRoadFilter: adopted
        ? (pos, foot) => options.footRoadFilter?.(pos, foot)
        : undefined,
      rain: options.rain ?? (() => 0),
      syncCachedBodyPose: adopted?.syncCachedBodyPose,
      sync: adopted?.sync,
      ...(options.worldIO ?? {}),
    }
  }
  let io = makeIO()
  const swimmer = createSwimCoordinator({
    body,
    controller,
    capsule,
    tuning,
    io,
    enabled: options.swim !== false,
    config: options.swimConfig,
  })
  const locomotion = createLocomotion({body, controller, capsule, io, spawn, swimmer, tuning})

  function rebindPhysics() {
    io = makeIO()
    swimmer.rebind({body, controller, capsule, io})
    locomotion.rebind({body, controller, capsule, io})
  }

  function state() {
    const pos = body.translation()
    return {
      worldId,
      tick,
      seq,
      x: pos.x,
      y: pos.y - tuning.height / 2,
      z: pos.z,
      ...locomotion.state(),
      mode: 'foot',
    }
  }

  Object.assign(exported, {
    step(input) {
      if (destroyed) throw new Error('simulation disposed')
      validateInput(input)
      if (seq !== null) {
        const delta = (input.seq - seq) & 0xffff
        if (delta === 0 || delta >= 32768) throw new Error('stale or duplicate input sequence')
      }
      io.sync?.(body.translation().x, body.translation().z, true)
      const result = locomotion.step(intentFrom(input, options.modelYaw ?? 0))
      io.syncCachedBodyPose?.(body.translation())
      tick++
      seq = input.seq
      return {...result, ...state()}
    },
    state() {
      if (destroyed) throw new Error('simulation disposed')
      return structuredClone(state())
    },
    snapshot() {
      if (destroyed) throw new Error('simulation disposed')
      return structuredClone({...state(), simulation: locomotion.snapshot(), physics: ownsWorld ? world.takeSnapshot() : null})
    },
    restore(snapshot) {
      if (destroyed) throw new Error('simulation disposed')
      const restored = validateSnapshot(snapshot, worldId, ownsWorld)
      if (ownsWorld) {
        const nextWorld = R.World.restoreSnapshot(restored.physics)
        nextWorld.timestep = PHYSICS_DT
        world.removeCharacterController(controller)
        world.free()
        world = nextWorld
        body = world.getRigidBody(bodyHandle)
        capsule = world.getCollider(capsuleHandle)
        controller = createController(world)
      } else {
        const target = {x: restored.x, y: restored.y + tuning.height / 2, z: restored.z}
        body.setTranslation(target, true)
        body.setNextKinematicTranslation(target)
        adopted?.syncCachedBodyPose?.(target)
      }
      rebindPhysics()
      locomotion.restore(restored.simulation)
      tick = restored.tick
      seq = restored.seq
      return structuredClone(state())
    },
    dispose() {
      if (destroyed) return
      destroyed = true
      if (ownsWorld) {
        world.removeCharacterController(controller)
        world.free()
      }
    },
    climbShore() {
      return locomotion.requestClimbShore()
    },
    setOxygen(sec, exhausted) {
      return locomotion.setOxygen(sec, exhausted)
    },
    resetSwim() {
      locomotion.resetSwim()
    },
    canMoveSwimTo(...args) {
      return locomotion.canMoveSwimTo(...args)
    },
    get physicsWorld() { return world },
    get body() { return body },
    get capsule() { return capsule },
    get controller() { return controller },
  })
  return exported
}
