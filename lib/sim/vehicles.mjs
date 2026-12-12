import R from '@dimforge/rapier3d-compat'

export const VEHICLE_CONTROL = Object.freeze({
  HANDBRAKE: 1,
  WHEELIE: 2,
  TUCK: 4,
  HORN: 8,
  ASCEND: 16,
  DESCEND: 32,
})

export const VEHICLE_MODES = Object.freeze(['foot', 'car', 'bike', 'bicycle', 'boat', 'aircraft', 'bus', 'passenger'])

const DT = 1 / 60
const SUBSTEPS = 3
const INPUT_KEYS = new Set(['seq', 'ax', 'az', 'yaw', 'buttons', 'vehicle', 'action'])
const VEHICLE_KEYS = new Set(['steer', 'throttle', 'brake', 'flags'])
const WORLD_KEYS = ['x', 'y', 'z', 'v', 'vx', 'vy', 'vz', 'position', 'pos', 'velocity', 'worldPose', 'timestamp']
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const lerp = (a, b, t) => a + (b - a) * t
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt))
const smoothstep = t => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x) }
const finite = value => typeof value === 'number' && Number.isFinite(value)
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const uint16 = value => Number.isSafeInteger(value) && value >= 0 && value <= 0xffff
const deadzone = (value, threshold) => {
  const abs = Math.abs(value)
  return abs <= threshold ? 0 : Math.sign(value) * (abs - threshold) / (1 - threshold)
}
const yawQuaternion = yaw => ({x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2)})
const clone = value => structuredClone(value)

const CAR_MODES = Object.freeze({
  cruise: {maxKmh: 40, accelScale: 1, driftSlipGain: 0.75},
  street: {maxKmh: 75, accelScale: 1.38, driftSlipGain: 1.05},
  sport: {maxKmh: 108, accelScale: 1.78, driftSlipGain: 1.35},
})
const CAR_ORDER = ['cruise', 'street', 'sport']
const SEDAN = Object.freeze({
  massKg: 1450,
  halfExtents: [0.86, 0.65, 2.12],
  wheelbase: 2.253,
  maxSteerAngle: 0.45,
  accel: 5.6,
  torqueDecay: 0.52,
  torquePow: 0.72,
  brake: 13.2,
  revHold: 0.24,
  revAccel: 4.2,
  rollDrag: 0.34,
  aeroDrag: 0.0048,
  reverseMax: 14 / 3.6,
  speedSteer: 2.4,
  steerDamp: 6,
  rearGrip: 10.6,
  handbrakeRearGrip: 2.1,
  handbrakeDrag: 5,
  driftYawBoost: 1.45,
  driftCounterAssist: 2.4,
  yawDamp: 9.5,
  bodyRollMax: 0.105,
  rollDamp: 7.5,
  pitchDamp: 9,
  dynPitchMax: 0.072,
  reboundRestitution: 0.24,
  reboundMinSpeed: 4,
  reboundDuration: 0.22,
  stickDeadFwd: 0.1,
  stickDeadTurn: 0.12,
  gearUpshiftKmh: [18, 36, 56, 80],
  gearTorque: [1.3, 1.14, 1, 0.9, 0.82],
})

function rapierAdapter(world) {
  if (!record(world)) throw new TypeError('a raw Rapier world is required')
  const candidate = typeof world.createRigidBody === 'function' ? world
    : typeof world.rawRapier?.createRigidBody === 'function' ? world.rawRapier
      : typeof world.rawRapier?.world?.createRigidBody === 'function' ? world.rawRapier.world
        : typeof world.rapierWorld?.createRigidBody === 'function' ? world.rapierWorld
          : typeof world.world?.createRigidBody === 'function' ? world.world : null
  if (!candidate) throw new TypeError('a raw Rapier world is required; no flat/no-op fallback exists')
  return {world: candidate, owner: world}
}

function waterAdapter(world, raw) {
  const candidates = [world.waterLevelAt, world.waterAt, world.water?.levelAt, raw.waterLevelAt]
  for (const candidate of candidates) {
    if (typeof candidate === 'function') return (x, z) => candidate.call(world, x, z)
  }
  if (finite(world.waterLevel)) return () => world.waterLevel
  throw new TypeError('boat requires a real water-level adapter; no flat water fallback exists')
}

function validateEntry(entry) {
  if (!record(entry) || !VEHICLE_MODES.includes(entry.mode)) throw new TypeError('server entry mode is invalid')
  if (typeof entry.actorId !== 'string' || !entry.actorId || typeof entry.vehicleId !== 'string' || !entry.vehicleId) {
    throw new TypeError('server entry actorId and vehicleId are required')
  }
  if (!Number.isSafeInteger(entry.seat) || entry.seat < 0 || entry.seat > 63) throw new RangeError('server entry seat is invalid')
  if (![entry.x, entry.y, entry.z, entry.yaw].every(finite)) throw new TypeError('server entry must provide a finite approved spawn')
  return Object.freeze({...entry})
}

function profileFor(mode, profile) {
  if (!record(profile) || typeof profile.kind !== 'string') throw new TypeError('a server vehicle profile is required')
  if (mode === 'car') {
    const massKg = profile.massKg ?? SEDAN.massKg
    const halfExtents = profile.halfExtents ?? SEDAN.halfExtents
    if (!finite(massKg) || massKg <= 0 || !Array.isArray(halfExtents) || halfExtents.length !== 3
        || !halfExtents.every(v => finite(v) && v > 0 && v < 20)) throw new RangeError('server car mass/geometry is invalid')
    return {...SEDAN, ...profile, massKg, halfExtents: [...halfExtents], driveMode: profile.driveMode ?? 'street'}
  }
  if (mode === 'bike' || mode === 'bicycle') return twoWheelProfile(mode, profile)
  if (mode === 'boat') {
    const raft = profile.kind === 'freeRaft' || profile.kind === 'raft'
    return {
      kind: raft ? 'freeRaft' : 'rowboat', massKg: profile.massKg ?? (raft ? 180 : 240),
      halfExtents: profile.halfExtents ?? (raft ? [0.665, 0.25, 2.15] : [0.675, 0.3, 1.7]),
      vMaxFwd: profile.vMaxFwd ?? (raft ? 3.4 : 3.6), vMaxRev: profile.vMaxRev ?? (raft ? 1.5 : 1.7),
      aFwd: profile.aFwd ?? (raft ? 2.6 : 3), aRev: profile.aRev ?? (raft ? 3.2 : 3.5),
      kLong: profile.kLong ?? (raft ? 0.85 : 0.9), kLat: profile.kLat ?? (raft ? 3.4 : 3.8),
      turnAccel: profile.turnAccel ?? (raft ? 4.2 : 5), turnMax: profile.turnMax ?? (raft ? 1.05 : 1.25),
      kYaw: profile.kYaw ?? (raft ? 5 : 5.4), seatOffset: profile.seatOffset ?? (raft ? -0.44 : -0.49),
      ...profile,
    }
  }
  if (mode === 'aircraft') {
    const heavy = profile.kind === 'flycart200'
    return {
      kind: heavy ? 'flycart200' : 'fpv', massKg: profile.massKg ?? (heavy ? 98.8 : 0.795),
      halfExtents: profile.halfExtents ?? (heavy ? [1.665, 0.525, 1.665] : [0.275, 0.06, 0.275]),
      weightG: profile.weightG ?? (heavy ? 98800 : 795), payloadG: profile.payloadG ?? (heavy ? 200000 : 0),
      flightMin: profile.flightMin ?? (heavy ? 25 : 20), speed: profile.speed ?? (heavy ? 25 : 75),
      ascent: profile.ascent ?? (heavy ? 5 : 24), descent: profile.descent ?? (heavy ? 5 : 20),
      wind: profile.wind ?? (heavy ? 12 : 13), transmitKm: profile.transmitKm ?? (heavy ? 40 : 20),
      maxAgl: profile.maxAgl ?? 1100, batteryPct: profile.batteryPct ?? 100, ...profile,
    }
  }
  return {...profile}
}

function validateInput(input) {
  if (!record(input)) throw new TypeError('input must be an intent object')
  for (const key of WORLD_KEYS) if (Object.hasOwn(input, key)) throw new TypeError(`world-state field is not input: ${key}`)
  for (const key of Object.keys(input)) if (!INPUT_KEYS.has(key)) throw new TypeError(`input key is outside the intent whitelist: ${key}`)
  if (!uint16(input.seq)) throw new RangeError('input seq must be uint16')
  if (![input.ax, input.az, input.yaw].every(finite)) throw new RangeError('input axes and yaw must be finite')
  if (!uint16(input.buttons)) throw new RangeError('input buttons must be uint16')
  if (input.vehicle !== undefined) {
    if (!record(input.vehicle)) throw new TypeError('vehicle must be an intent object')
    for (const key of Object.keys(input.vehicle)) if (!VEHICLE_KEYS.has(key)) throw new TypeError(`vehicle key is outside the intent whitelist: ${key}`)
    if (!finite(input.vehicle.steer) || !finite(input.vehicle.throttle) || !finite(input.vehicle.brake)) {
      throw new RangeError('vehicle axes must be finite')
    }
    if (!uint16(input.vehicle.flags)) throw new RangeError('vehicle flags must be uint16')
  }
  if (input.action !== undefined && !record(input.action)) throw new TypeError('action must be a non-position object')
  if (record(input.action)) {
    for (const key of WORLD_KEYS) if (Object.hasOwn(input.action, key)) throw new TypeError(`world-state action is not input: ${key}`)
  }
}

function groundAt(raw, collider, body, x, z, referenceY) {
  const ray = new R.Ray({x, y: referenceY + 3, z}, {x: 0, y: -1, z: 0})
  const hit = raw.castRayAndGetNormal(ray, 30, true, undefined, undefined, collider, body)
  if (!hit || hit.normal.y < 0.35) return null
  return {y: ray.origin.y - hit.timeOfImpact, normalY: hit.normal.y}
}

function createBody(adapter, entry, halfExtents) {
  const {world} = adapter
  const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(
    entry.x, entry.y + halfExtents[1] + 0.02, entry.z,
  ))
  const collider = world.createCollider(R.ColliderDesc.cuboid(...halfExtents), body)
  return {body, collider}
}

function bodyOverlaps(adapter, body, collider, shape, x, y, z, yaw) {
  return adapter.world.intersectionWithShape({x, y, z}, yawQuaternion(yaw), shape,
    undefined, undefined, collider, body) !== null
}

/** Production sedan longitudinal, Ackermann, lateral grip and handbrake equations (web/walk car model). */
function createCarModel(profile) {
  let vx = 0, vz = 0, vLong = 0, vLat = 0, yawRate = 0
  let heading = 0, roll = 0, pitch = 0, dynPitch = 0, steerInput = 0, revHold = 0
  let mode = CAR_MODES[profile.driveMode] ? profile.driveMode : 'street'
  let gear = 1, rpm = 900, shiftTimer = 0
  let handbrake = false, braking = false, slipAngle = 0, driftIntensity = 0
  let rearGripState = profile.rearGrip * 1.88
  let reboundTimer = 0

  const syncWorldVelocity = () => {
    const fx = -Math.sin(heading), fz = -Math.cos(heading)
    const rx = Math.cos(heading), rz = -Math.sin(heading)
    vx = fx * vLong + rx * vLat
    vz = fz * vLong + rz * vLat
  }

  function updateGearAndRpm(dt, throttle) {
    const absKmh = (vLong < -0.12 ? Math.abs(vLong) : Math.hypot(vLong, vLat)) * 3.6
    if (vLong < -0.12) {
      gear = -1
      rpm = damp(rpm, 1100 + Math.min(1, absKmh / 16) * 3400, 10, dt)
      shiftTimer = Math.max(0, shiftTimer - dt)
      return
    }
    if (absKmh < 0.35 && throttle <= 0.05) {
      gear = 0
      rpm = damp(rpm, 850, 9, dt)
      shiftTimer = Math.max(0, shiftTimer - dt)
      return
    }
    let target = 1
    for (let i = 0; i < profile.gearUpshiftKmh.length; i++) {
      const hysteresis = gear > i + 1 ? -3 : 0
      if (absKmh >= profile.gearUpshiftKmh[i] + hysteresis) target = i + 2
    }
    target = Math.min(mode === 'cruise' ? 3 : mode === 'street' ? 4 : 5, Math.max(1, target))
    if (gear > 0 && target > gear) shiftTimer = 0.095
    gear = target
    shiftTimer = Math.max(0, shiftTimer - dt)
    const low = gear <= 1 ? 0 : profile.gearUpshiftKmh[gear - 2] * 0.72
    const high = gear >= profile.gearUpshiftKmh.length + 1 ? CAR_MODES[mode].maxKmh
      : Math.min(CAR_MODES[mode].maxKmh, profile.gearUpshiftKmh[gear - 1] * 1.08)
    const fraction = clamp((absKmh - low) / Math.max(6, high - low), 0, 1)
    const targetRpm = 1150 + fraction * 5250 + (handbrake && throttle > 0.1 ? 850 : 0) - (shiftTimer > 0 ? 700 : 0)
    rpm = damp(rpm, clamp(targetRpm, 850, 6800), 12, dt)
  }

  function step(control, dt) {
    reboundTimer = Math.max(0, reboundTimer - dt)
    const uFwd = deadzone(clamp(control.throttle - control.brake, -1, 1), profile.stickDeadFwd)
    const uTurn = deadzone(clamp(control.steer, -1, 1), profile.stickDeadTurn)
    const attack = Math.abs(uTurn) > Math.abs(steerInput)
    steerInput = damp(steerInput, uTurn, attack ? profile.steerDamp : Math.max(profile.steerDamp * 1.4, 8.5), dt)
    handbrake = (control.flags & VEHICLE_CONTROL.HANDBRAKE) !== 0
    const fx = -Math.sin(heading), fz = -Math.cos(heading)
    const rx = Math.cos(heading), rz = -Math.sin(heading)
    vLong = vx * fx + vz * fz
    vLat = vx * rx + vz * rz
    const entryPlanarSpeed = Math.hypot(vLong, vLat)
    const previousLong = vLong
    const cap = CAR_MODES[mode].maxKmh / 3.6
    const reverseCap = profile.reverseMax
    const uphillSin = Math.max(0, Math.sin(pitch) - 0.015)
    const downhillSin = Math.max(0, -Math.sin(pitch) - 0.015)
    braking = false
    let canAccelerate = false

    if (reboundTimer > 0) {
      vLong *= Math.max(0, 1 - 5.2 * dt)
      vLat *= Math.max(0, 1 - 6.5 * dt)
    } else if (handbrake) {
      revHold = 0
      braking = entryPlanarSpeed > 0.25
      const baseDrag = profile.rollDrag + profile.aeroDrag * entryPlanarSpeed ** 2
      const slopeDrag = uphillSin > 0 ? 4.5 * uphillSin : 0
      if (vLong > 0) {
        const footBrake = uFwd < -0.05 ? profile.brake * Math.abs(uFwd) : 0
        const hbBrake = uFwd > 0.05 ? profile.handbrakeDrag * 0.55 : profile.handbrakeDrag * 1.55
        vLong = Math.max(0, vLong - (baseDrag + slopeDrag + hbBrake + footBrake) * dt)
      } else if (vLong < 0) {
        const footBrake = uFwd > 0.05 ? profile.brake * uFwd : 0
        vLong = Math.min(0, vLong + (baseDrag * 1.6 + profile.handbrakeDrag * 1.55 + footBrake) * dt)
      }
    } else if (uFwd > 0.05) {
      revHold = 0
      if (vLong < -0.05) {
        braking = true
        vLong = Math.min(0, vLong + profile.brake * uFwd * dt)
      } else {
        canAccelerate = true
        const effectiveSpeed = Math.max(Math.max(0, vLong), entryPlanarSpeed)
        const ratio = clamp(effectiveSpeed / cap, 0, 1.15)
        const gearMul = profile.gearTorque[clamp(gear - 1, 0, 4)] ?? 1
        const shiftDip = shiftTimer > 0 ? 0.85 : 1
        const slipRatio = entryPlanarSpeed > 0.5 ? Math.min(1, Math.abs(vLat) / entryPlanarSpeed) : 0
        const traction = Math.max(0.65, 1 - Math.max(0, slipRatio - 0.12) * 0.65)
        const scrub = Math.max(Math.abs(steerInput), Math.abs(uTurn) * 0.45) * Math.min(1, entryPlanarSpeed / 6) * 0.72
        const cornerDrag = scrub + Math.max(0, Math.abs(vLat) - 1.5) * 0.12
        const drive = profile.accel * CAR_MODES[mode].accelScale * gearMul * shiftDip * traction
          * (1 - profile.torqueDecay * Math.min(1, ratio) ** profile.torquePow) * uFwd
        const gravityLoss = uphillSin > 0 ? Math.min(drive * 0.45, 5.5 * uphillSin) : -Math.min(2.2, 4 * downhillSin)
        const nextSpeed = vLong + (drive - gravityLoss - cornerDrag) * dt
        if (entryPlanarSpeed > cap + 1e-4) vLong = damp(vLong, Math.min(cap, vLong), 3.5, dt)
        else {
          const maxLong = Math.sqrt(Math.max(0, cap * cap - vLat * vLat))
          vLong = vLong <= maxLong ? Math.min(maxLong, Math.max(0, nextSpeed)) : damp(vLong, maxLong, 3.5, dt)
        }
      }
    } else if (uFwd < -0.05) {
      if (vLong > 0.05) {
        revHold = 0
        braking = true
        vLong = Math.max(0, vLong + profile.brake * uFwd * dt)
      } else if (vLong < -0.01) {
        canAccelerate = true
        revHold = profile.revHold
        const limit = Math.sqrt(Math.max(0, reverseCap ** 2 - vLat ** 2))
        vLong = clamp(vLong + profile.revAccel * uFwd * dt, -limit, 0)
      } else {
        revHold += dt
        if (revHold >= profile.revHold) {
          canAccelerate = true
          const limit = Math.sqrt(Math.max(0, reverseCap ** 2 - vLat ** 2))
          vLong = clamp(vLong + profile.revAccel * uFwd * dt, -limit, 0)
        } else vLong = 0
      }
    } else {
      revHold = 0
      const drag = profile.rollDrag + profile.aeroDrag * entryPlanarSpeed ** 2 + Math.max(0, Math.abs(vLat) - 1.2) * 0.25
      if (vLong > 0) vLong = Math.max(0, vLong - (drag + (uphillSin > 0 ? 4.5 * uphillSin : 0)) * dt)
      else if (vLong < 0) vLong = Math.min(0, vLong + drag * 1.6 * dt)
    }

    const postSpeed = Math.hypot(vLong, vLat)
    if (postSpeed <= 0.015) {
      vLong = vLat = yawRate = slipAngle = driftIntensity = 0
    } else {
      const speedRatio = Math.min(1, Math.abs(vLong) / Math.max(13, cap))
      const effectiveSteer = profile.maxSteerAngle / (1 + profile.speedSteer * speedRatio ** 2)
      const shapedSteer = Math.sign(steerInput) * Math.abs(steerInput) ** 1.2
      const ackermann = vLong / profile.wheelbase * Math.tan(shapedSteer * effectiveSteer)
      if (Math.abs(vLong) < 4.5 && !handbrake && Math.abs(vLat) <= 0.35) {
        rearGripState = damp(rearGripState, profile.rearGrip * 1.88, 5, dt)
        yawRate = ackermann
        heading -= yawRate * dt
        vLat = damp(vLat, 0, 14, dt)
      } else {
        const speedGate = clamp((Math.abs(vLong) - 3.5) / 9.5, 0, 1)
        const currentSlip = Math.abs(Math.atan2(vLat, Math.max(1.5, Math.abs(vLong))))
        const yawSaturation = handbrake ? clamp(1 - Math.max(0, currentSlip - 0.42) / 0.45, 0.18, 1) : 1
        const hbOversteer = handbrake && vLong > 2.2
          ? shapedSteer * profile.driftYawBoost * CAR_MODES[mode].driftSlipGain * Math.min(1, vLong / 10.5) * yawSaturation : 0
        let counterRestore = 0
        if (!handbrake && currentSlip > 0.16 && Math.abs(vLat) > 0.45) {
          const weight = clamp((currentSlip - 0.16) / 0.2, 0, 1)
          const intoTurn = steerInput * vLat < -0.05
          const yieldFactor = intoTurn ? Math.max(0.2, 1 - Math.abs(steerInput) * 0.8) : 1
          counterRestore = clamp(vLat / Math.max(4, Math.abs(vLong)) * profile.driftCounterAssist * 1.45 * weight * yieldFactor, -2.1, 2.1)
        }
        yawRate = damp(yawRate, ackermann * (handbrake ? 1.26 : 1) * yawSaturation + hbOversteer + counterRestore,
          handbrake ? 7.2 : profile.yawDamp, dt)
        heading -= yawRate * dt
        const nfx = -Math.sin(heading), nfz = -Math.cos(heading)
        const nrx = Math.cos(heading), nrz = -Math.sin(heading)
        const carryX = fx * vLong + rx * vLat, carryZ = fz * vLong + rz * vLat
        const projectedLong = carryX * nfx + carryZ * nfz
        const projectedLat = carryX * nrx + carryZ * nrz
        const projectedSlip = Math.abs(Math.atan2(projectedLat, Math.max(1.5, Math.abs(projectedLong))))
        if (handbrake) rearGripState = profile.handbrakeRearGrip
        else {
          const normalGrip = profile.rearGrip * 1.88 - speedGate * 2.2 * (Math.abs(steerInput) > 0.65 ? 1 : 0.45)
          const sliding = clamp((projectedSlip - 0.12) / 0.28, 0, 1)
          rearGripState = damp(rearGripState, lerp(normalGrip, profile.handbrakeRearGrip * 1.35, sliding), 4.5, dt)
        }
        const grip = rearGripState + (handbrake ? Math.max(0, projectedSlip - 0.52) * 4 : 0)
        vLat = projectedLat * Math.exp(-grip * dt)
        vLong = clamp(projectedLong, -reverseCap, cap)
      }
      const modeCap = vLong < -0.05 ? reverseCap : cap
      const maxOut = handbrake || !canAccelerate ? Math.min(postSpeed, entryPlanarSpeed, modeCap) : Math.min(postSpeed, modeCap)
      const outSpeed = Math.hypot(vLong, vLat)
      if (outSpeed > maxOut && outSpeed > 1e-6) {
        const scale = maxOut / outSpeed
        vLong *= scale
        vLat *= scale
      }
      const finalSpeed = Math.hypot(vLong, vLat)
      slipAngle = Math.atan2(vLat, Math.max(1.5, Math.abs(vLong)))
      const rawDrift = clamp((Math.abs(slipAngle) - 0.1) / 0.38 * clamp((finalSpeed - 3) / 5, 0, 1)
        + (handbrake && finalSpeed > 3.2 && Math.abs(steerInput) > 0.2 ? 0.32 : 0), 0, 1)
      driftIntensity = damp(driftIntensity, rawDrift, 9, dt)
    }
    syncWorldVelocity()
    updateGearAndRpm(dt, uFwd)
    const lateralAcceleration = vLong * yawRate - vLat * 1.4
    roll = damp(roll, clamp(lateralAcceleration / 9 * profile.bodyRollMax, -profile.bodyRollMax, profile.bodyRollMax), profile.rollDamp, dt)
    const longAcceleration = dt > 1e-4 ? clamp((vLong - previousLong) / dt, -16, 16) : 0
    dynPitch = damp(dynPitch, clamp(longAcceleration * 0.0054 - (handbrake && vLong > 2 ? 0.018 : 0),
      -profile.dynPitchMax, profile.dynPitchMax * 0.82), 10.5, dt)
  }

  return {
    step,
    stop() { vx = vz = vLong = vLat = yawRate = 0; slipAngle = driftIntensity = 0 },
    mount(yaw) { heading = yaw },
    get heading() { return heading },
    get vx() { return vx },
    get vz() { return vz },
    setGroundPitch(front, back, dt) {
      const target = front !== null && back !== null && Math.abs(front.y - back.y) < 1.5
        ? clamp(Math.atan2(front.y - back.y, profile.wheelbase), -0.5, 0.5) : 0
      pitch = damp(pitch, target, profile.pitchDamp, dt)
    },
    action(action) {
      if (action.type === 'drive-mode' && CAR_MODES[action.value]) mode = action.value
      else if (action.type === 'gear' && Number.isSafeInteger(action.value)) {
        const index = clamp(Math.round(action.value) - 1, 0, CAR_ORDER.length - 1)
        mode = CAR_ORDER[index]
      }
    },
    telemetry() {
      return {vx, vz, vLong, vLat, yawRate, heading, roll, pitch, dynPitch, steerInput, handbrake,
        braking, slipAngle, driftIntensity, gear, rpm, driveMode: mode, reboundTimer}
    },
  }
}

const BICYCLE_GEARS = Object.freeze([
  {label: '1挡', maxKmh: 14, accelScale: 1.42, launchTorque: 1.55, throttleExp: 1.05, leanScale: 0.76, wheelieGain: 1.15, uphillMul: 0.52},
  {label: '2挡', maxKmh: 21, accelScale: 1, launchTorque: 1, throttleExp: 1, leanScale: 0.95, wheelieGain: 0.76, uphillMul: 1},
  {label: '3挡', maxKmh: 29, accelScale: 0.8, launchTorque: 0.64, throttleExp: 0.9, leanScale: 1.18, wheelieGain: 0.48, uphillMul: 1.38},
])
const EBIKE_GEARS = Object.freeze([
  {label: 'D1', maxKmh: 16, accelScale: 0.56, launchTorque: 0.6, throttleExp: 1.4, leanScale: 0.72, wheelieGain: 0.55, uphillMul: 1.15},
  {label: 'D2', maxKmh: 25, accelScale: 0.96, launchTorque: 0.94, throttleExp: 1.12, leanScale: 0.92, wheelieGain: 0.92, uphillMul: 1},
  {label: 'D3', maxKmh: 38, accelScale: 1.42, launchTorque: 1.38, throttleExp: 0.94, leanScale: 1.14, wheelieGain: 1.22, uphillMul: 0.86},
  {label: 'S', maxKmh: 50, accelScale: 1.86, launchTorque: 1.82, throttleExp: 0.78, leanScale: 1.32, wheelieGain: 1.55, uphillMul: 0.72},
])
const SHARED_GEAR = Object.freeze([{label: 'D', maxKmh: 38, accelScale: 0.86, launchTorque: 0.84, throttleExp: 1.12, leanScale: 0.92, wheelieGain: 0, uphillMul: 1.32}])

function twoWheelProfile(mode, profile) {
  const bicycle = mode === 'bicycle'
  const shared = !bicycle && profile.kind === 'shared'
  const base = bicycle ? {
    massKg: 15, halfExtents: [0.3, 0.55, 0.82], maxKmh: 21, reverseMax: 5.04 / 3.6,
    wheelbase: 1.05, accel: 2.9, torqueDecay: 0.48, torquePow: 0.82, brake: 8,
    revHold: 0.2, revAccel: 2, rollDrag: 0.17, aeroDrag: 0.0056, pivotTurn: 1.05,
    peakTurn: 1.8, topTurn: 1.2, steerDamp: 11, leanMax: 0.4, tuckLeanMax: 0.6,
    leanRateMin: 2.6, leanRateMax: 12.4, leanRecoverRate: 9, leanTargetMinRad: 0.13,
    pitchMax: 0.2, pitchDamp: 8.5, stickDeadFwd: 0.1, stickDeadTurn: 0.12,
    uphillDrag: 21, uphillCapScale: 4.5, mandatoryFallLeanRad: 0.48,
  } : {
    massKg: 85, halfExtents: [0.34, 0.55, 0.86], maxKmh: 25, reverseMax: 6.84 / 3.6,
    wheelbase: 1.25, accel: 4.8, torqueDecay: 0.56, torquePow: 0.74, brake: 9.6,
    revHold: 0.2, revAccel: 2.5, rollDrag: 0.21, aeroDrag: 0.0048, pivotTurn: 0.98,
    peakTurn: 1.7, topTurn: 1.14, steerDamp: 10.5, leanMax: 0.43, tuckLeanMax: 0.68,
    leanRateMin: 2.3, leanRateMax: 11.4, leanRecoverRate: 8.6, leanTargetMinRad: 0.14,
    pitchMax: 0.22, pitchDamp: 8.5, stickDeadFwd: 0.1, stickDeadTurn: 0.12,
    uphillDrag: 5.5, uphillCapScale: 1.1, mandatoryFallLeanRad: 0.7,
  }
  return {...base, ...profile, bicycle, shared,
    gears: bicycle ? BICYCLE_GEARS : shared ? SHARED_GEAR : EBIKE_GEARS,
    gear: profile.gear ?? (bicycle || !shared ? 2 : 1), batteryPct: profile.batteryPct ?? 100,
    accelMul: profile.accelMul ?? (shared ? 0.78 : 1), capacityScale: profile.capacityScale ?? (shared ? 0.48 : 1)}
}

/** Production two-wheel longitudinal, gear, slope, steering, lean and wheelie equations. */
function createTwoWheelModel(profile) {
  let speed = 0, heading = 0, lean = 0, pitch = 0, steerInput = 0, revHold = 0
  let gear = clamp(profile.gear, 1, profile.gears.length)
  let wheelie = 0, wheelieVel = 0, longPitch = 0, tucking = false, braking = false
  let cruise = false, cruiseTarget = 0, batteryPct = profile.batteryPct
  let headlight = 'off', turnSignal = 'off', hazard = false, crashed = false
  const maxSpeed = profile.maxKmh / 3.6
  const gearSpec = () => profile.gears[gear - 1]
  const turnRate = value => {
    const ratio = clamp(Math.abs(value) / Math.max(0.5, maxSpeed), 0, 1)
    return ratio <= 0.4 ? lerp(profile.pivotTurn, profile.peakTurn, smoothstep(ratio / 0.4))
      : lerp(profile.peakTurn, profile.topTurn, smoothstep((ratio - 0.4) / 0.6))
  }
  function stop() { speed = 0; cruise = false; wheelieVel = 0 }
  function step(control, dt) {
    const forward = clamp(control.throttle - control.brake, -1, 1)
    const uFwd = deadzone(forward, profile.stickDeadFwd)
    const uTurn = deadzone(clamp(control.steer, -1, 1), profile.stickDeadTurn)
    steerInput = damp(steerInput, uTurn, profile.steerDamp, dt)
    tucking = (control.flags & VEHICLE_CONTROL.TUCK) !== 0 && Math.abs(speed) > 1.8
    const canWheelie = profile.bicycle || !profile.shared
    const requestedWheelie = canWheelie && (control.flags & VEHICLE_CONTROL.WHEELIE) !== 0 ? 1 : 0
    const previousSpeed = speed
    const g = gearSpec()
    const batteryCap = batteryPct <= 0 ? 10 : batteryPct <= 10 ? 16 : batteryPct <= 20 ? 22 : g.maxKmh
    const cap = Math.min(g.maxKmh, batteryCap) / 3.6
    const uphill = Math.max(0, Math.sin(pitch) - 0.012)
    const downhill = Math.max(0, -Math.sin(pitch) - 0.012)
    const effectiveMax = uphill > 0 ? Math.max(2, cap * (1 - profile.uphillCapScale * 0.28 * g.uphillMul * uphill)) : cap
    const torqueMul = profile.bicycle ? 1 : profile.accelMul * (batteryPct <= 20 ? 0.5 : batteryPct <= 40 ? 0.72 : 1)
    braking = (uFwd < -0.05 && speed > 0.05) || (uFwd > 0.05 && speed < -0.05)
    if (uFwd < -0.05 || batteryPct <= 0) cruise = false
    let effort = 0
    if (uFwd > 0.05) {
      revHold = 0
      if (speed < 0) speed = Math.min(0, speed + profile.brake * uFwd * dt)
      else {
        effort = uFwd ** g.throttleExp
        const ratio = clamp(speed / Math.max(0.8, effectiveMax), 0, 1.1)
        const gearAccel = lerp(g.launchTorque, g.accelScale, smoothstep(Math.min(1, ratio))) * torqueMul
        const drive = profile.accel * gearAccel * (1 - profile.torqueDecay * Math.min(1, ratio) ** profile.torquePow) * effort
        const slopeDrag = uphill > 0 ? Math.min(drive * 0.72, profile.uphillDrag * g.uphillMul * uphill) : -9.8 * downhill * 0.32
        const next = speed + (drive - slopeDrag) * dt
        speed = next <= effectiveMax ? next : Math.max(effectiveMax, speed - profile.rollDrag * dt)
      }
    } else if (uFwd < -0.05) {
      if (speed > 0.05) {
        revHold = 0
        speed = Math.max(0, speed + profile.brake * uFwd * dt)
      } else if (speed < -0.01) {
        revHold = profile.revHold
        speed = clamp(speed + profile.revAccel * uFwd * dt, -profile.reverseMax, 0)
      } else {
        revHold += dt
        speed = revHold >= profile.revHold ? clamp(speed + profile.revAccel * uFwd * dt, -profile.reverseMax, 0) : 0
      }
    } else if (cruise && speed >= 0) {
      revHold = 0
      const target = Math.min(cruiseTarget, effectiveMax)
      effort = clamp((target - speed) * 0.85 + 0.18, 0, 1)
      const ratio = clamp(speed / Math.max(0.8, effectiveMax), 0, 1.1)
      const gearAccel = lerp(g.launchTorque, g.accelScale, smoothstep(Math.min(1, ratio))) * torqueMul
      const drive = profile.accel * gearAccel * (1 - profile.torqueDecay * Math.min(1, ratio) ** profile.torquePow) * effort
      speed = Math.min(target, speed + drive * dt)
    } else {
      revHold = 0
      if (speed > 0) {
        const gravity = uphill > 0 ? 9.8 * uphill * (profile.bicycle ? g.uphillMul : 0.75) : -9.8 * downhill * 0.35
        speed = Math.max(0, speed - (profile.rollDrag + profile.aeroDrag * speed ** 2 + gravity) * dt)
      } else if (speed < 0) speed = Math.min(0, speed + (profile.rollDrag * 2.2 + profile.aeroDrag * speed ** 2) * dt)
    }
    const acceleration = dt > 1e-4 ? clamp((speed - previousSpeed) / dt, -14, 14) : 0
    longPitch = damp(longPitch, wheelie > 0.12 ? 0 : clamp(acceleration * 0.0055, -0.065, 0.035), 11, dt)
    if (canWheelie && requestedWheelie && speed >= (profile.bicycle ? 1 : 0.6) && !braking) {
      const targetVel = Math.max(0, (profile.bicycle ? 3.6 : 4.8) * g.wheelieGain * clamp(speed / 2.6, 0.72, 1.35) * 1.35 * 0.46)
      if (wheelie < 0.14 && wheelieVel < targetVel * 0.55) wheelieVel = targetVel * 0.55
      wheelieVel = damp(wheelieVel, targetVel, 11, dt)
      wheelie = clamp(wheelie + wheelieVel * dt, 0, 52 * Math.PI / 180)
    } else {
      wheelieVel = damp(wheelieVel, 0, 13, dt)
      wheelie = Math.max(0, damp(wheelie, 0, profile.bicycle ? 6.8 : 9.5, dt))
    }
    const direction = speed < -0.05 ? -1 : 1
    const frontGrip = wheelie > 0.18 ? lerp(1, 0.52, clamp((wheelie - 0.18) / 0.35, 0, 1)) : 1
    heading -= steerInput * turnRate(speed) * direction * frontGrip * dt
    const absSpeed = Math.abs(speed)
    const ratio = clamp((absSpeed - 0.5) / (profile.bicycle ? 7.4 : 12.5), 0, 1.15)
    const rate = absSpeed > 0.45 ? lerp(profile.leanRateMin, profile.leanRateMax, Math.min(1, ratio) ** 1.15) : profile.leanRecoverRate
    const curve = clamp(ratio * g.leanScale, 0, 1.12) ** 1.25
    const baseLean = lerp(profile.leanTargetMinRad, profile.leanMax, curve)
    const envelope = tucking ? Math.max(baseLean * 1.28, Math.min(profile.tuckLeanMax, baseLean + 0.18)) : baseLean
    const targetLean = absSpeed > 0.45 ? clamp(-steerInput * envelope, -(tucking ? profile.tuckLeanMax : profile.leanMax), tucking ? profile.tuckLeanMax : profile.leanMax) : 0
    lean = damp(lean, targetLean, Math.abs(targetLean) > Math.abs(lean) ? rate : Math.max(rate, profile.leanRecoverRate), dt)
    if (!profile.bicycle && dt > 0) {
      const drain = (0.002 + (headlight === 'high' ? 0.018 : headlight === 'low' ? 0.008 : 0)
        + effort * (0.028 * (profile.shared ? 1.25 : 1) + 0.032 * (absSpeed * 3.6 / 25) ** 2)) / Math.max(0.25, profile.capacityScale)
      batteryPct = Math.max(0, batteryPct - drain * dt)
    }
  }
  return {
    step, stop,
    mount(yaw) { heading = yaw },
    get heading() { return heading },
    get vx() { return -Math.sin(heading) * speed },
    get vz() { return -Math.cos(heading) * speed },
    setGroundPitch(front, back, dt) {
      const target = front && back && Math.abs(front.y - back.y) < 0.45
        ? clamp(Math.atan2(front.y - back.y, 1.1), -profile.pitchMax, profile.pitchMax) : 0
      pitch = damp(pitch, target, profile.pitchDamp, dt)
    },
    action(action) {
      if (action.type === 'gear') {
        if (!profile.shared) gear = clamp(Math.round(Number(action.value) || gear + Number(action.delta || 0)), 1, profile.gears.length)
      } else if (action.type === 'cruise') {
        if (action.value === false) cruise = false
        else if (!profile.bicycle && speed >= 10 / 3.6 && batteryPct > 0 && !braking) {
          cruiseTarget = clamp(speed, 10 / 3.6, gearSpec().maxKmh / 3.6)
          cruise = true
        }
      } else if (action.type === 'light') {
        if (profile.bicycle) headlight = 'off'
        else if (profile.shared) headlight = 'low'
        else headlight = ['off', 'low', 'high'].includes(action.value) ? action.value : headlight === 'off' ? 'low' : headlight === 'low' ? 'high' : 'off'
      } else if (action.type === 'turn-signal') turnSignal = action.value === turnSignal ? 'off' : action.value
      else if (action.type === 'hazard') hazard = action.value ?? !hazard
      else if (action.type === 'recover') { crashed = false; stop(); lean = 0; wheelie = 0 }
    },
    telemetry() {
      return {vLong: speed, vLat: 0, heading, roll: lean, pitch: pitch + longPitch,
        steerInput, wheelie, tucking, braking, gear, gearLabel: gearSpec().label,
        cruiseControl: cruise, cruiseTargetKmh: cruiseTarget * 3.6, batteryPct,
        headlight, turnSignal, hazard, crashed}
    },
  }
}

function createBoatDriver(adapter, entry, profile) {
  const levelAt = waterAdapter(adapter.owner, adapter.world)
  const initialLevel = levelAt(entry.x, entry.z)
  if (!finite(initialLevel)) throw new Error('boat spawn is not on mapped water')
  const {body, collider} = createBody(adapter, entry, profile.halfExtents)
  body.setTranslation({x: entry.x, y: initialLevel + profile.halfExtents[1] + 0.02, z: entry.z}, true)
  adapter.world.step()
  let heading = entry.yaw, vx = 0, vz = 0, vLong = 0, vLat = 0, angularVelocity = 0
  let roll = 0, pitch = 0, waveTime = 0, light = false, blocked = false, blockedCode = '', lastPose = null
  const flowAt = typeof adapter.owner.waterFlowAt === 'function'
    ? (x, z) => adapter.owner.waterFlowAt(x, z) : () => ({vx: 0, vz: 0})
  const stop = () => { vx = vz = vLong = vLat = angularVelocity = 0 }
  function step(control) {
    blocked = false
    blockedCode = ''
    const forward = deadzone(clamp(control.throttle - control.brake, -1, 1), 0.1)
    const right = deadzone(clamp(control.steer, -1, 1), 0.1)
    for (let index = 0; index < SUBSTEPS; index++) {
      waveTime += DT
      const flow = flowAt(body.translation().x, body.translation().z) ?? {vx: 0, vz: 0}
      const flowX = finite(flow.vx ?? flow.x), flowZ = finite(flow.vz ?? flow.z)
      const fx = -Math.sin(heading), fz = -Math.cos(heading)
      const rx = Math.cos(heading), rz = -Math.sin(heading)
      const relX = vx - flowX, relZ = vz - flowZ
      let longitudinal = relX * fx + relZ * fz
      let lateral = relX * rx + relZ * rz
      if (Math.abs(forward) > 0.05) {
        const acceleration = forward > 0 ? profile.aFwd : profile.aRev
        longitudinal = clamp(longitudinal + acceleration * forward * DT, -profile.vMaxRev, profile.vMaxFwd)
      }
      longitudinal *= Math.exp(-profile.kLong * DT)
      lateral *= Math.exp(-profile.kLat * DT)
      vx = fx * longitudinal + rx * lateral + flowX
      vz = fz * longitudinal + rz * lateral + flowZ
      const turnScale = 0.7 + 0.3 * Math.min(1, Math.abs(longitudinal) / 1.5)
      const counter = right * angularVelocity > 0.01
      const yawDamp = Math.abs(right) <= 0.05 ? Math.max(profile.kYaw, 15) : counter ? profile.kYaw * 2.5 : 3
      angularVelocity = (angularVelocity - right * profile.turnAccel * (counter ? 1.8 : 1) * turnScale * DT) * Math.exp(-yawDamp * DT)
      angularVelocity = clamp(angularVelocity, -profile.turnMax, profile.turnMax)
      const nextHeading = heading + angularVelocity * DT
      const current = body.translation()
      const nextX = current.x + vx * DT, nextZ = current.z + vz * DT
      const nextLevel = levelAt(nextX, nextZ)
      if (!finite(nextLevel)) {
        stop()
        blocked = true
        blockedCode = 'boat_shallow'
        break
      }
      const nextY = nextLevel + profile.halfExtents[1] + 0.02
      if (bodyOverlaps(adapter, body, collider, collider.shape, nextX, nextY, nextZ, nextHeading)) {
        stop()
        blocked = true
        blockedCode = 'vehicle_collision'
        break
      }
      heading = nextHeading
      body.setNextKinematicTranslation({x: nextX, y: nextY, z: nextZ})
      body.setRotation(yawQuaternion(heading), true)
      adapter.world.step()
      vLong = longitudinal
      vLat = lateral
    }
    roll = damp(roll, clamp(right * 0.016 + 0.006 * Math.sin(waveTime * 1.7), -0.02, 0.02), 6, DT * SUBSTEPS)
    pitch = damp(pitch, clamp(-forward * 0.012, -0.015, 0.015), 6, DT * SUBSTEPS)
    const position = body.translation()
    const waterY = levelAt(position.x, position.z)
    const fx = -Math.sin(heading), fz = -Math.cos(heading)
    lastPose = {
      x: position.x + fx * profile.seatOffset,
      y: waterY + 0.48,
      z: position.z + fz * profile.seatOffset,
      yaw: heading, v: Math.hypot(vx, vz), vx, vy: 0, vz, grounded: false,
      vehicle: {x: position.x, y: waterY, z: position.z,
        yaw: heading, v: Math.hypot(vx, vz), vLong, vLat, vx, vz, roll, pitch, angularVelocity, light},
      blocked, blockedCode, invalidPose: false, discrete: false,
    }
    return lastPose
  }
  return {
    step,
    state: () => lastPose ?? step({steer: 0, throttle: 0, brake: 0, flags: 0}),
    action(action) { if (action.type === 'light') light = action.value ?? !light },
    capabilities: {differentialEquation: 'water-hull-drag-v1', collision: 'rapier-kinematic-cuboid',
      support: 'mapped-water-and-flow', actions: ['light']},
    dispose() { adapter.world.removeCollider(collider, true); adapter.world.removeRigidBody(body) },
  }
}

function makeGroundDriver(adapter, entry, profile, mode, model, capabilities) {
  const {body, collider} = createBody(adapter, entry, profile.halfExtents)
  model.mount(entry.yaw)
  // Rapier's query pipeline is broad-phase driven; a newly assembled real world must
  // be stepped once before support/collision queries are meaningful.
  adapter.world.step()
  const support = groundAt(adapter.world, collider, body, entry.x, entry.z, entry.y)
  if (!support) {
    adapter.world.removeCollider(collider, true)
    adapter.world.removeRigidBody(body)
    throw new Error('server spawn lacks real Rapier support geometry')
  }
  body.setTranslation({x: entry.x, y: support.y + profile.halfExtents[1] + 0.02, z: entry.z}, true)
  let blocked = false
  let blockedCode = ''
  let lastPose = null

  function step(control) {
    blocked = false
    blockedCode = ''
    for (let index = 0; index < SUBSTEPS; index++) {
      model.step(control, DT)
      const current = body.translation()
      const telemetry = model.telemetry()
      const nextX = current.x + telemetry.vx * DT
      const nextZ = current.z + telemetry.vz * DT
      const heading = model.heading
      const centerSupport = groundAt(adapter.world, collider, body, nextX, nextZ, current.y)
      const bottomY = centerSupport ? centerSupport.y : current.y - profile.halfExtents[1] - 20 * DT * DT
      const nextY = bottomY + profile.halfExtents[1] + 0.02
      if (bodyOverlaps(adapter, body, collider, collider.shape, nextX, nextY, nextZ, heading)) {
        model.stop()
        blocked = true
        blockedCode = 'vehicle_collision'
        break
      }
      body.setNextKinematicTranslation({x: nextX, y: nextY, z: nextZ})
      body.setRotation(yawQuaternion(heading), true)
      adapter.world.step()
      const fx = -Math.sin(heading), fz = -Math.cos(heading)
      const front = groundAt(adapter.world, collider, body, nextX + fx * profile.wheelbase / 2, nextZ + fz * profile.wheelbase / 2, nextY)
      const back = groundAt(adapter.world, collider, body, nextX - fx * profile.wheelbase / 2, nextZ - fz * profile.wheelbase / 2, nextY)
      model.setGroundPitch(front, back, DT)
    }
    const position = body.translation()
    const telemetry = model.telemetry()
    const fx = -Math.sin(telemetry.heading), fz = -Math.cos(telemetry.heading)
    const rx = Math.cos(telemetry.heading), rz = -Math.sin(telemetry.heading)
    const twoWheel = mode === 'bike' || mode === 'bicycle'
    const seatSide = twoWheel ? 0 : entry.seat === 0 ? -0.42 : entry.seat === 1 ? 0.42 : entry.seat === 2 ? -0.42 : 0.42
    const seatForward = twoWheel ? -0.23 : entry.seat < 2 ? 0.25 : -0.65
    lastPose = {
      x: position.x + rx * seatSide + fx * seatForward,
      y: position.y - profile.halfExtents[1] + (twoWheel ? 0.62 : 0.72),
      z: position.z + rz * seatSide + fz * seatForward,
      yaw: telemetry.heading,
      v: Math.hypot(telemetry.vx, telemetry.vz),
      vx: telemetry.vx,
      vy: 0,
      vz: telemetry.vz,
      grounded: !blocked,
      vehicle: {
        x: position.x,
        y: position.y - profile.halfExtents[1] - 0.02,
        z: position.z,
        yaw: telemetry.heading,
        v: Math.hypot(telemetry.vx, telemetry.vz),
        vLong: telemetry.vLong,
        vLat: telemetry.vLat,
        roll: telemetry.roll,
        pitch: telemetry.pitch + telemetry.dynPitch,
        ...telemetry,
      },
      blocked,
      blockedCode,
      invalidPose: false,
      discrete: false,
    }
    return lastPose
  }

  return {
    step,
    state: () => lastPose ?? step({steer: 0, throttle: 0, brake: 0, flags: 0}),
    action: action => model.action(action),
    capabilities: {...capabilities},
    dispose() {
      adapter.world.removeCollider(collider, true)
      adapter.world.removeRigidBody(body)
    },
  }
}

/**
 * Create one server-approved driver over a raw Rapier world. No client pose is read and no
 * empty-world/flat-ground implementation is provided. Browser and Node20 execute this same module.
 */
export async function createVehicleDriver({world, profile: rawProfile, entry: rawEntry, registry, clock} = {}) {
  await R.init()
  const entry = validateEntry(rawEntry)
  const profile = profileFor(entry.mode, rawProfile)
  if (!record(registry)) throw new TypeError('a server registry is required')
  const adapter = rapierAdapter(world)
  let ground = null
  if (entry.mode === 'car') {
    ground = makeGroundDriver(adapter, entry, profile, entry.mode, createCarModel(profile), {
      differentialEquation: 'planar-car-tire-slip-v1', collision: 'rapier-kinematic-cuboid',
      support: 'rapier-raycast-wheelbase', actions: ['gear', 'drive-mode', 'engine', 'light', 'horn'],
    })
  } else if (entry.mode === 'bike' || entry.mode === 'bicycle') {
    ground = makeGroundDriver(adapter, entry, profile, entry.mode, createTwoWheelModel(profile), {
      differentialEquation: 'two-wheel-gear-slope-lean-v1', collision: 'rapier-kinematic-cuboid',
      support: 'rapier-raycast-wheelbase', actions: ['gear', 'cruise', 'light', 'turn-signal', 'hazard', 'recover'],
    })
  } else if (entry.mode === 'boat') {
    ground = createBoatDriver(adapter, entry, profile)
  }
  if (ground) {
    let tick = 0
    let seq = null
    let disposed = false
    let previousClock = null
    const readClock = typeof clock === 'function' ? clock : typeof clock?.now === 'function' ? () => clock.now() : null
    return {
      actorId: entry.actorId,
      vehicleId: entry.vehicleId,
      mode: entry.mode,
      profileKind: profile.kind,
      massKg: profile.massKg,
      halfExtents: [...profile.halfExtents],
      capabilities: Object.freeze({...ground.capabilities}),
      state() {
        if (disposed) throw new Error('vehicle driver disposed')
        const current = ground.state()
        return clone({...current, actorId: entry.actorId, vehicleId: entry.vehicleId, seat: entry.seat,
          mode: entry.mode, profileKind: profile.kind, tick, seq, capabilities: ground.capabilities})
      },
      dispose() {
        if (disposed) return
        disposed = true
        ground.dispose()
      },
      step(input) {
        if (disposed) throw new Error('vehicle driver disposed')
        validateInput(input)
        if (seq !== null) {
          const delta = (input.seq - seq) & 0xffff
          if (delta === 0 || delta >= 32768) throw new Error('stale or duplicate input sequence')
        }
        const control = input.vehicle ?? {steer: 0, throttle: 0, brake: 0, flags: 0}
        if (input.action) ground.action(input.action)
        const current = ground.step({
          steer: clamp(control.steer, -1, 1),
          throttle: clamp(control.throttle, 0, 1),
          brake: clamp(control.brake, 0, 1),
          flags: control.flags,
        })
        tick++
        seq = input.seq
        if (readClock) previousClock = readClock()
        return clone({...current, actorId: entry.actorId, vehicleId: entry.vehicleId, seat: entry.seat,
          mode: entry.mode, profileKind: profile.kind, tick, seq, capabilities: ground.capabilities})
      },
    }
  }
  throw new RangeError(`vehicle mode is not implemented by this driver slice: ${entry.mode}`)
}

export function stepVehicle(driver, input) {
  if (!driver || typeof driver.step !== 'function') throw new TypeError('invalid vehicle driver')
  return driver.step(input)
}

export function disposeVehicleDriver(driver) {
  if (!driver || typeof driver.dispose !== 'function') return false
  driver.dispose()
  return true
}
