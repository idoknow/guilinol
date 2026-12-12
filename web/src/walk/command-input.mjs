import {InputV5Error, encodeInput} from '../../../lib/input-v5.mjs'

export const INPUT_BUTTONS = Object.freeze({RUN: 1, CROUCH: 2, JUMP: 4, ASCEND: 8, DIVE: 16})
export const VEHICLE_FLAGS = Object.freeze({HANDBRAKE: 1, WHEELIE: 2, TUCK: 4, HORN: 8})

const WORLD_FIELDS = ['x', 'y', 'z', 'position', 'pos', 'v', 'velocity', 'timestamp']
const RIDE_KINDS = new Set(['car', 'bike', 'bicycle', 'boat'])
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

function assertIntentRecord(value, field) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new InputV5Error('type', `${field} must be an object`)
  }
  for (const name of WORLD_FIELDS) {
    if (Object.hasOwn(value, name)) {
      throw new InputV5Error('type', `world-state field is not input: ${name}`)
    }
  }
}

function uint16(value, field) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffff) {
    throw new InputV5Error('range', `${field} must be a uint16`)
  }
  return value
}

/**
 * Collect the same local control meanings consumed by walk/tick: held WASD,
 * Shift sprint, toggled X crouch, a Space jump pulse plus held swim ascend,
 * and X/Ctrl swim dive. Camera yaw stays an angle; no world pose is accepted.
 */
export function createCommandInput(options = {}) {
  assertIntentRecord(options, 'options')
  let yaw = options.yaw ?? 0
  if (typeof yaw !== 'number' || !Number.isFinite(yaw)) {
    throw new InputV5Error('range', 'yaw must be a finite number')
  }

  const keys = new Set()
  let crouch = false
  let jumpPending = false
  let closed = false

  function keyDown(code, repeat = false) {
    if (closed || repeat || typeof code !== 'string' || keys.has(code)) return false
    keys.add(code)
    if (code === 'Space') jumpPending = true
    else if (code === 'KeyX') crouch = !crouch
    return true
  }

  function keyUp(code) {
    if (closed || typeof code !== 'string') return false
    return keys.delete(code)
  }

  function sample(sampleOptions = {}) {
    assertIntentRecord(sampleOptions, 'sample options')
    const driving = sampleOptions.driving ?? sampleOptions.ride !== undefined
    const swimming = sampleOptions.swimming ?? false
    const ride = sampleOptions.ride
    const extraFlags = sampleOptions.vehicleFlags ?? 0
    if (typeof driving !== 'boolean' || typeof swimming !== 'boolean') {
      throw new InputV5Error('type', 'driving and swimming must be booleans')
    }
    if (ride !== undefined && !RIDE_KINDS.has(ride)) {
      throw new InputV5Error('range', 'ride must be car, bike, bicycle or boat')
    }
    uint16(extraFlags, 'vehicleFlags')

    if (closed) return {ax: 0, az: 0, yaw, buttons: 0}
    const right = +keys.has('KeyD') + +keys.has('ArrowRight') - +keys.has('KeyA') - +keys.has('ArrowLeft')
    const forward = +keys.has('KeyW') + +keys.has('ArrowUp') - +keys.has('KeyS') - +keys.has('ArrowDown')
    const running = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const jumping = jumpPending
    jumpPending = false

    if (driving) {
      let flags = extraFlags
      if (ride === 'car' && keys.has('Space')) flags |= VEHICLE_FLAGS.HANDBRAKE
      if ((ride === 'bike' || ride === 'bicycle') && keys.has('Space')) flags |= VEHICLE_FLAGS.WHEELIE
      if ((ride === 'bike' || ride === 'bicycle') && running) flags |= VEHICLE_FLAGS.TUCK
      if ((ride === 'car' || ride === 'bike' || ride === 'bicycle') && keys.has('KeyH')) {
        flags |= VEHICLE_FLAGS.HORN
      }
      return {
        ax: 0,
        az: 0,
        yaw,
        buttons: 0,
        vehicle: {
          steer: clamp(right, -1, 1),
          throttle: clamp(forward, 0, 1),
          brake: clamp(-forward, 0, 1),
          flags,
        },
      }
    }

    let ax = clamp(right, -1, 1)
    let az = clamp(forward, -1, 1)
    const length = Math.hypot(ax, az)
    if (length > 1) {
      ax /= length
      az /= length
    }
    let buttons = 0
    if (running) buttons |= INPUT_BUTTONS.RUN
    if (crouch) buttons |= INPUT_BUTTONS.CROUCH
    if (jumping) buttons |= INPUT_BUTTONS.JUMP
    if (keys.has('Space')) buttons |= INPUT_BUTTONS.ASCEND
    if (keys.has('KeyX') || keys.has('ControlLeft') || keys.has('ControlRight') || (swimming && crouch)) {
      buttons |= INPUT_BUTTONS.DIVE
    }
    return {ax, az, yaw, buttons}
  }

  return {
    keyDown,
    keyUp,
    setCameraYaw(nextYaw) {
      if (typeof nextYaw !== 'number' || !Number.isFinite(nextYaw)) {
        throw new InputV5Error('range', 'yaw must be a finite number')
      }
      if (!closed) yaw = nextYaw
    },
    setCrouch(on) {
      if (closed) return false
      const next = Boolean(on)
      const changed = crouch !== next
      crouch = next
      return changed
    },
    sample,
    clear() {
      keys.clear()
      crouch = false
      jumpPending = false
    },
    close() {
      if (closed) return false
      closed = true
      keys.clear()
      crouch = false
      jumpPending = false
      return true
    },
    disconnect() {
      return this.close()
    },
  }
}

const INPUT_INTERVAL_SECONDS = 1 / 20
const MAX_CATCH_UP = 4
const CLOCK_EPSILON = 1e-12

/**
 * Turn local intent into 20 Hz v5 packets from a monotonic elapsed-second clock.
 * The first tick establishes the clock origin. Real frame deltas feed the
 * catch-up queue and metadata only; they are never written into the protocol.
 */
export function createInputSequencer(options = {}) {
  assertIntentRecord(options, 'sequencer options')
  const read = options.read
  const emit = options.emit
  if (typeof read !== 'function') throw new InputV5Error('type', 'read must be a function')
  if (emit !== undefined && typeof emit !== 'function') throw new InputV5Error('type', 'emit must be a function')
  let seq = uint16(options.initialSeq ?? 0, 'initialSeq')
  let elapsed = null
  let pending = 0
  let lastDt = 0
  let frames = 0
  let resets = 0
  let jumpWasDown = false
  let closed = false

  function tick(nextElapsed) {
    if (closed) return []
    if (typeof nextElapsed !== 'number' || !Number.isFinite(nextElapsed)) {
      throw new InputV5Error('range', 'elapsed must be a finite number of seconds')
    }
    if (elapsed === null) {
      elapsed = nextElapsed
      lastDt = 0
      return []
    }
    const dt = nextElapsed - elapsed
    if (dt < 0) throw new InputV5Error('range', 'elapsed clock must be monotonic')
    elapsed = nextElapsed
    lastDt = dt
    pending += dt

    const output = []
    // 一次 tick 最多补 MAX_CATCH_UP 帧：切后台 5 分钟回来不能一次补出 6000 帧，
    // 多出来的只丢时间、不消耗 seq（否则服务端看到空洞或限速丢帧，预测层直接断线）。
    let catchUp = 0
    while (pending + CLOCK_EPSILON >= INPUT_INTERVAL_SECONDS) {
      if (catchUp >= MAX_CATCH_UP) {
        pending = 0
        break
      }
      catchUp++
      const intent = read()
      assertIntentRecord(intent, 'input')
      uint16(intent.buttons, 'buttons')
      const jumpDown = (intent.buttons & INPUT_BUTTONS.JUMP) !== 0
      let buttons = intent.buttons
      if (jumpDown && jumpWasDown) buttons &= ~INPUT_BUTTONS.JUMP
      const frame = {
        seq,
        ax: intent.ax,
        az: intent.az,
        yaw: intent.yaw,
        buttons,
      }
      if (intent.vehicle !== undefined) {
        assertIntentRecord(intent.vehicle, 'vehicle')
        frame.vehicle = {
          steer: intent.vehicle.steer,
          throttle: intent.vehicle.throttle,
          brake: intent.vehicle.brake,
          flags: intent.vehicle.flags,
        }
      }

      // Encoding validates before any sequence, edge, queue or output state advances.
      const bytes = encodeInput(frame)
      const packetSeq = seq
      // emit 返回 false = 下游队列满了，这一帧根本没发出去：不能推进 seq，
      // 否则服务端看到序号空洞，预测层判 out_of_order_seq 直接断线。
      if (emit && emit(bytes, {seq: packetSeq, dt, elapsed: nextElapsed}) === false) break
      seq = (seq + 1) & 0xffff
      jumpWasDown = jumpDown
      pending -= INPUT_INTERVAL_SECONDS
      if (pending < 0 && pending > -CLOCK_EPSILON) pending = 0
      frames++
      output.push(bytes)
    }
    return output
  }

  function close() {
    if (closed) return false
    closed = true
    pending = 0
    return true
  }

  return {
    tick,
    /** Explicit whole-session resync; idle clocks never call this implicitly. */
    reset(initialSeq = 0) {
      if (closed) return false
      seq = uint16(initialSeq, 'initialSeq')
      elapsed = null
      pending = 0
      lastDt = 0
      frames = 0
      jumpWasDown = false
      resets++
      return true
    },
    close,
    disconnect: close,
    get seq() {
      return seq
    },
    get closed() {
      return closed
    },
    get stats() {
      return {dt: lastDt, elapsed: elapsed ?? 0, pending, frames, resets}
    },
  }
}
