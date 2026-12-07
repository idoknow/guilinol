import * as THREE from 'three'
import {computePickupRoll} from './ebike-state-coupling'
import {RIDER_JOINT_NAMES, type RiderJointName, type RiderJoints} from './ebike-fx'
import type {DownedBikeEntry} from './walker-types'

// Rider pose helpers for the walker: pedal IK, stand-up after a crash, picking a bike up (moved from walk/index.ts, IDOK-1128).

export function shortestAngle(from: number, to: number) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from))
}

export function solveBicyclePedalIK(phase: number): [number, number] {
  const dy = 0.33 + 0.15 * Math.cos(phase) - 0.88
  const dz = 0.05 - 0.15 * Math.sin(phase) - 0.23
  const d = THREE.MathUtils.clamp(Math.hypot(dy, dz), 0.24, 0.88)
  const alpha = Math.atan2(-dz, -dy)
  const L1 = 0.45,
    L2 = 0.45
  const cosKnee = THREE.MathUtils.clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1)
  const beta = Math.acos(THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1))
  return [alpha + beta, -(Math.PI - Math.acos(cosKnee))]
}

export function setRiderJoints(
  joints: RiderJoints,
  targets: Partial<Record<RiderJointName, [number, number, number]>>,
  blend = 1,
) {
  for (const name of RIDER_JOINT_NAMES) {
    const j = joints[name],
      tgt = targets[name]
    if (!j || !tgt) continue
    if (blend >= 1) j.rotation.set(tgt[0], tgt[1], tgt[2])
    else j.rotation.set(tgt[0] * blend, tgt[1] * blend, tgt[2] * blend)
  }
}

export function applyStandUpAnimation(
  figure: THREE.Group,
  joints: RiderJoints,
  progress: number,
  side: -1 | 1,
  x: number,
  groundY: number,
  z: number,
  startYaw: number,
  targetYaw: number,
) {
  const u = THREE.MathUtils.clamp(progress, 0, 1)
  const pushT = THREE.MathUtils.smoothstep(u, 0, 0.38)
  const riseT = THREE.MathUtils.smoothstep(u, 0.32, 0.78)
  const settleT = THREE.MathUtils.smoothstep(u, 0.74, 1)
  const bodyPitch = THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.36, 0.52, pushT), 0, riseT)
  const bodyRoll = THREE.MathUtils.lerp(side * 0.28, 0, riseT) + Math.sin(riseT * Math.PI) * (-side * 0.09)
  const crouchDrop = Math.sin(riseT * Math.PI) * 0.1
  figure.position.set(x, groundY + THREE.MathUtils.lerp(0.24, 0, riseT) - crouchDrop, z)
  figure.rotation.set(bodyPitch, startYaw + shortestAngle(startYaw, targetYaw) * riseT, bodyRoll, 'YXZ')
  const dustSweep = Math.sin(settleT * Math.PI)
  const kneelBlend = (1 - settleT) * Math.sin(THREE.MathUtils.clamp((u - 0.12) / 0.66, 0, 1) * Math.PI)
  setRiderJoints(joints, {
    Hips: [0, 0, 0],
    Torso: [THREE.MathUtils.lerp(0.18, -0.34, pushT) * (1 - riseT) - 0.1 * kneelBlend, dustSweep * 0.1, 0],
    Head: [THREE.MathUtils.lerp(-0.44, 0.16, pushT) * (1 - settleT), 0, 0],
    ArmL: [THREE.MathUtils.lerp(1.38, 0.78, pushT) * (1 - riseT) + dustSweep * 0.45, 0, -0.12 * (1 - riseT)],
    ArmR: [THREE.MathUtils.lerp(1.38, 0.78, pushT) * (1 - riseT) + dustSweep * 0.45, 0, 0.12 * (1 - riseT)],
    ForearmL: [THREE.MathUtils.lerp(1.12, 0.52, pushT) * (1 - riseT) + dustSweep * 0.4, 0, 0],
    ForearmR: [THREE.MathUtils.lerp(1.12, 0.52, pushT) * (1 - riseT) + dustSweep * 0.4, 0, 0],
    ThighL: [THREE.MathUtils.lerp(0.68, 0.95, pushT) * (1 - riseT) + 0.42 * kneelBlend, 0, -0.1 * (1 - riseT)],
    ThighR: [THREE.MathUtils.lerp(0.9, 0.55, pushT) * (1 - riseT) + 0.22 * kneelBlend, 0, 0.1 * (1 - riseT)],
    ShinL: [THREE.MathUtils.lerp(-0.98, -1.35, pushT) * (1 - riseT) - 0.55 * kneelBlend, 0, 0],
    ShinR: [THREE.MathUtils.lerp(-1.2, -0.65, pushT) * (1 - riseT) - 0.3 * kneelBlend, 0, 0],
  })
}

export function applyPickupBikeAnimation(
  figure: THREE.Group,
  joints: RiderJoints,
  progress: number,
  pos: {x: number; y: number; z: number},
  yaw: number,
  rec: DownedBikeEntry,
) {
  const u = THREE.MathUtils.clamp(progress, 0, 1)
  const crouch = THREE.MathUtils.smoothstep(u, 0, 0.38) * (1 - THREE.MathUtils.smoothstep(u, 0.48, 1))
  const liftT = THREE.MathUtils.smoothstep(u, 0.3, 0.92)
  rec.mesh.position.set(rec.x, rec.y + rec.lift * (1 - liftT), rec.z)
  rec.mesh.rotation.set(0, rec.yaw, computePickupRoll(rec.roll, u, rec.kind === 'bike'), 'YXZ')
  figure.position.set(pos.x, pos.y - crouch * 0.08, pos.z)
  figure.rotation.set(crouch * 0.18, yaw, 0, 'YXZ')
  const pull = Math.sin(THREE.MathUtils.clamp((u - 0.22) / 0.72, 0, 1) * Math.PI)
  setRiderJoints(joints, {
    Hips: [0, 0, 0],
    Torso: [-0.46 * crouch - 0.16 * pull, 0, 0],
    Head: [0.18 * crouch, 0, 0],
    ArmL: [1.12 * crouch + 0.62 * pull, 0, -0.12 * crouch],
    ArmR: [1.12 * crouch + 0.62 * pull, 0, 0.12 * crouch],
    ForearmL: [0.34 * crouch + 0.48 * pull, 0, 0],
    ForearmR: [0.34 * crouch + 0.48 * pull, 0, 0],
    ThighL: [0.58 * crouch + 0.18 * pull, 0, -0.06 * crouch],
    ThighR: [0.58 * crouch + 0.18 * pull, 0, 0.06 * crouch],
    ShinL: [-0.88 * crouch - 0.26 * pull, 0, 0],
    ShinR: [-0.88 * crouch - 0.26 * pull, 0, 0],
  })
}
