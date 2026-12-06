/**
 * Procedural swimming poses for `figure.glb` / `AvatarRig` (IDOK-951).
 *
 * Coordinate convention (verified in `walk/knockdown.ts`):
 *   Character local forward = -Z, right = +X, up = +Y.
 *   - figure rotX < 0 pitches forward (-π/2 = horizontal prone).
 *   - figure rotZ > 0 tilts/rolls left.
 *   - Torso / Head x < 0 bends forward/down; x > 0 arches/looks up.
 *   - Arm x > 0 raises forward/overhead; ArmL z < 0 / ArmR z > 0 abducts outward; Forearm x > 0 flexes elbow.
 *   - Thigh x > 0 flexes hip forward; ThighL z < 0 / ThighR z > 0 abducts outward; Shin x < 0 flexes knee.
 *
 * `computeSwimPoseAngles` is pure math (zero Three.js) so unit tests verify symmetry, phase continuity, and finite bounds.
 */

import type * as THREE from 'three'
import type {AvatarJointName, AvatarRig} from '../walk/avatar-rig'
import type {SwimSnapshot, SwimStroke} from './types'

export type Vec3Tuple = [number, number, number]

/** Local Y height of chest/sternum pivot inside `Traveller` (feet = 0, hips = 0.92, chest = 1.25, head = 1.64). */
export const SWIM_PIVOT_HEIGHT = 1.02

export interface SwimPoseAngles {
  readonly figPitch: number
  readonly figRoll: number
  /** Local Y pivot offset on `Traveller` so prone rotation pivots around chest (`-1.02`) without lifting feet into the air. */
  readonly travellerY: number
  /** Local Z offset on `Traveller` (0 during prone swim so `Rx` never converts +Z into upward lift). */
  readonly travellerZ: number
  readonly joints: Record<AvatarJointName, Vec3Tuple>
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth01 = (t: number) => {
  const c = clamp(t, 0, 1)
  return c * c * (3 - 2 * c)
}

function emptyJoints(): Record<AvatarJointName, Vec3Tuple> {
  return {
    Hips: [0, 0, 0],
    Torso: [0, 0, 0],
    Head: [0, 0, 0],
    ArmL: [0, 0, 0],
    ArmR: [0, 0, 0],
    ForearmL: [0, 0, 0],
    ForearmR: [0, 0, 0],
    ThighL: [0, 0, 0],
    ThighR: [0, 0, 0],
    ShinL: [0, 0, 0],
    ShinR: [0, 0, 0],
  }
}

/**
 * Pure procedural pose solver for every swimming stroke.
 */
export function computeSwimPoseAngles(
  stroke: SwimStroke,
  phase: number,
  bodyPitch: number,
  climbProgress = 0,
): SwimPoseAngles {
  const j = emptyJoints()
  const p = Number.isFinite(phase) ? phase : 0
  const pitch = clamp(Number.isFinite(bodyPitch) ? bodyPitch : 0, 0, 2.2)

  if (stroke === 'tread') {
    // Upright water-treading: sculling hands at chest level + gentle alternating kick.
    const armWave = Math.sin(p)
    const armOut = Math.cos(p)
    const kickL = Math.sin(p * 1.45)
    const kickR = Math.sin(p * 1.45 + Math.PI)
    const figPitch = -0.14 + Math.sin(p * 0.5) * 0.03
    const figRoll = Math.sin(p * 0.7) * 0.04

    j.Hips = [0.06, Math.sin(p * 0.7) * 0.06, 0]
    j.Torso = [-0.06, -Math.sin(p * 0.7) * 0.05, 0]
    j.Head = [0.16, 0, 0]

    j.ArmL = [0.68 + armWave * 0.24, 0.14 * armOut, -0.58 - armOut * 0.28]
    j.ArmR = [0.68 + armWave * 0.24, -0.14 * armOut, 0.58 + armOut * 0.28]
    j.ForearmL = [0.88 + armOut * 0.22, 0, 0]
    j.ForearmR = [0.88 + armOut * 0.22, 0, 0]

    j.ThighL = [0.44 + kickL * 0.26, 0, -0.14 - Math.max(0, kickL) * 0.12]
    j.ThighR = [0.44 + kickR * 0.26, 0, 0.14 + Math.max(0, kickR) * 0.12]
    j.ShinL = [-0.72 - Math.max(0, -kickL) * 0.48, 0, 0]
    j.ShinR = [-0.72 - Math.max(0, -kickR) * 0.48, 0, 0]

    return {figPitch, figRoll, travellerY: -SWIM_PIVOT_HEIGHT, travellerZ: 0, joints: j}
  }

  if (stroke === 'breaststroke') {
    // Symmetric head-up Guilin river breaststroke: surface reach/glide -> wide catch pull -> submerged frog kick.
    const u = ((p % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI * 2)
    // Pull peaks at u ≈ 0.38; recovery sweeps forward u = 0.55..1.0
    const reach = 0.5 + 0.5 * Math.cos(u * Math.PI * 2) // 1 at glide, 0 at pull end
    const sweepOut = Math.sin(u * Math.PI * 2) // + during outsweep, - during recovery tuck
    const breathLift = Math.max(0, Math.sin((u - 0.18) * Math.PI * 2))

    // Frog kick lags arm pull by ~half cycle while keeping knees & heels comfortably below the waterline.
    const kickDraw = Math.max(0, Math.sin((u - 0.52) * Math.PI * 2))
    const figPitch = -pitch + breathLift * 0.09

    j.Hips = [0.06 - breathLift * 0.04, 0, 0]
    j.Torso = [0.16 + breathLift * 0.10, 0, 0]
    j.Head = [0.54 + breathLift * 0.18, 0, 0]

    const armX = lerp(1.18, 2.38, reach)
    const armAbduct = 0.22 + Math.max(0, sweepOut) * 1.05 + Math.max(0, -sweepOut) * 0.18
    const elbowBend = lerp(0.92, 0.22, reach) + Math.max(0, -sweepOut) * 0.35

    j.ArmL = [armX, -sweepOut * 0.24, -armAbduct]
    j.ArmR = [armX, sweepOut * 0.24, armAbduct]
    j.ForearmL = [elbowBend, 0, 0]
    j.ForearmR = [elbowBend, 0, 0]

    const thighX = lerp(0.14, 0.68, kickDraw)
    const thighOut = 0.10 + kickDraw * 0.38
    const shinX = lerp(-0.14, -0.92, kickDraw)

    j.ThighL = [thighX, 0, -thighOut]
    j.ThighR = [thighX, 0, thighOut]
    j.ShinL = [shinX, 0, 0]
    j.ShinR = [shinX, 0, 0]

    return {figPitch, figRoll: 0, travellerY: -SWIM_PIVOT_HEIGHT, travellerZ: 0, joints: j}
  }

  if (stroke === 'freestyle') {
    // Authentic full-360 high-elbow front crawl: one arm visibly arcs above water in recovery while the other pulls,
    // head lifts smoothly for breathing, and flutter kick stays submerged below the waterline (zero floating shoes).
    const TAU = Math.PI * 2
    const uL = ((p % TAU) + TAU) % TAU
    const uR = (((p + Math.PI) % TAU) + TAU) % TAU
    const sL = Math.sin(uL)
    const sR = Math.sin(uR)
    const pullL = Math.max(0, sL)
    const pullR = Math.max(0, sR)
    const recovL = Math.max(0, -sL)
    const recovR = Math.max(0, -sR)

    // Roll torso/shoulders smoothly so the recovering shoulder lifts clear of the waterline.
    const bodyRoll = sL * 0.28
    const breathCycle = Math.max(0, Math.sin(p * 0.5))
    const breathTurn = 0.24 + recovL * 0.32
    const figPitch = -pitch + breathCycle * 0.05

    j.Hips = [0.05, sL * 0.12, bodyRoll * 0.38]
    j.Torso = [0.18, -sL * 0.22, bodyRoll * 0.68]
    j.Head = [0.72 + recovL * 0.14, breathTurn, -bodyRoll * 0.58]

    // Continuous 360-degree shoulder revolution:
    // u = 0 -> +2.55 (forward catch at surface) -> u = PI -> -0.59 (underwater pull exit)
    // -> u = 3PI/2 -> -2.16 (high-elbow over-water recovery arc) -> wraps smoothly back to +2.55.
    const armLX = 2.55 - uL
    const armRX = 2.55 - uR

    j.ArmL = [armLX, -pullL * 0.18 + recovL * 0.14, -0.24 - recovL * 0.58 - pullL * 0.14]
    j.ArmR = [armRX, pullR * 0.18 - recovR * 0.14, 0.24 + recovR * 0.58 + pullR * 0.14]
    j.ForearmL = [0.22 + recovL * 1.02 + pullL * 0.44, 0, 0]
    j.ForearmR = [0.22 + recovR * 1.02 + pullR * 0.44, 0, 0]

    // Sleek 6-beat flutter kick kept comfortably submerged (positive hip flexion + minimal knee bend).
    const kL = Math.sin(p * 3.0)
    const kR = Math.sin(p * 3.0 + Math.PI)
    const kLagL = Math.sin(p * 3.0 - 0.7)
    const kLagR = Math.sin(p * 3.0 + Math.PI - 0.7)

    j.ThighL = [0.28 + kL * 0.14, 0, -0.05]
    j.ThighR = [0.28 + kR * 0.14, 0, 0.05]
    j.ShinL = [-0.08 - Math.max(0, -kLagL) * 0.14, 0, 0]
    j.ShinR = [-0.08 - Math.max(0, -kLagR) * 0.14, 0, 0]

    return {figPitch, figRoll: bodyRoll * 0.45, travellerY: -SWIM_PIVOT_HEIGHT, travellerZ: 0, joints: j}
  }

  if (stroke === 'underwater') {
    // Graceful horizontal underwater glide: wide expressive breaststroke sweep + streamlined 180° anti-phase flutter kick
    // (gentle knee flex, never synchronized upward U-bend).
    const reach = 0.5 + 0.5 * Math.cos(p)
    const sweep = Math.sin(p)
    const kL = Math.sin(p * 2.2)
    const kR = Math.sin(p * 2.2 + Math.PI)
    const kLagL = Math.sin(p * 2.2 - 0.65)
    const kLagR = Math.sin(p * 2.2 + Math.PI - 0.65)
    const figPitch = -clamp(pitch, 1.15, 1.72)

    j.Hips = [kL * 0.06, 0, kL * 0.05]
    j.Torso = [0.16 - kL * 0.04, 0, -kL * 0.04]
    j.Head = [0.64, 0, 0]

    const armX = lerp(0.85, 2.25, reach)
    const armOut = 0.26 + Math.max(0, sweep) * 1.04 + Math.max(0, -sweep) * 0.24
    const elbow = lerp(0.88, 0.28, reach) + Math.max(0, -sweep) * 0.30

    j.ArmL = [armX, -sweep * 0.24, -armOut]
    j.ArmR = [armX, sweep * 0.24, armOut]
    j.ForearmL = [elbow, 0, 0]
    j.ForearmR = [elbow, 0, 0]

    j.ThighL = [0.10 + kL * 0.18, 0, -0.06]
    j.ThighR = [0.10 + kR * 0.18, 0, 0.06]
    j.ShinL = [-0.06 - Math.max(0, -kLagL) * 0.16, 0, 0]
    j.ShinR = [-0.06 - Math.max(0, -kLagR) * 0.16, 0, 0]

    return {figPitch, figRoll: 0, travellerY: -SWIM_PIVOT_HEIGHT, travellerZ: 0, joints: j}
  }

  if (stroke === 'climb') {
    // Two-stage bank vault: grab & pull (0..0.55) -> push up to stand (0.55..1.0).
    const u = clamp(climbProgress, 0, 1)
    const grab = smooth01(u / 0.42) * (1 - smooth01((u - 0.55) / 0.45))
    const stand = smooth01((u - 0.48) / 0.52)
    const figPitch = -lerp(0.55, 0, stand)

    j.Hips = [-0.14 * grab, 0, 0]
    j.Torso = [-0.42 * grab, 0, 0]
    j.Head = [0.24 * grab, 0, 0]
    j.ArmL = [lerp(1.75, 0.18, stand), 0, -0.22 * grab]
    j.ArmR = [lerp(1.75, 0.18, stand), 0, 0.22 * grab]
    j.ForearmL = [0.95 * grab + 0.2 * (1 - stand), 0, 0]
    j.ForearmR = [0.95 * grab + 0.2 * (1 - stand), 0, 0]
    j.ThighL = [0.98 * grab, 0, -0.10 * grab]
    j.ThighR = [0.58 * grab, 0, 0.10 * grab]
    j.ShinL = [-1.25 * grab, 0, 0]
    j.ShinR = [-0.88 * grab, 0, 0]

    return {figPitch, figRoll: 0, travellerY: 0, travellerZ: 0, joints: j}
  }

  return {figPitch: 0, figRoll: 0, travellerY: 0, travellerZ: 0, joints: j}
}

const JOINT_NAMES: readonly AvatarJointName[] = [
  'Hips',
  'Torso',
  'Head',
  'ArmL',
  'ArmR',
  'ForearmL',
  'ForearmR',
  'ThighL',
  'ThighR',
  'ShinL',
  'ShinR',
]

/**
 * Applies the procedural swimming pose directly to the character mesh & `AvatarRig`.
 * Only runs while in `surface`, `diving`, or `climbing` (wading keeps normal walk locomotion).
 */
export function applySwimPose(
  figure: THREE.Group,
  traveller: THREE.Object3D | undefined,
  rig: AvatarRig,
  snap: SwimSnapshot,
  facingYaw: number,
  x: number,
  z: number,
): void {
  const angles = computeSwimPoseAngles(snap.stroke, snap.strokePhase, snap.bodyPitch, snap.climbProgress)

  const posY = snap.phase === 'surface' ? snap.bodyY + snap.bobOffset : snap.bodyY

  figure.position.set(x, posY, z)
  figure.rotation.set(angles.figPitch, facingYaw, angles.figRoll, 'YXZ')
  if (traveller) {
    traveller.position.set(0, angles.travellerY, angles.travellerZ)
    traveller.rotation.set(0, 0, 0)
  }

  rig.batch?.(true)
  for (const name of JOINT_NAMES) {
    const h = rig.joints[name]
    if (!h) continue
    const [rx, ry, rz] = angles.joints[name]
    h.rotation.set(rx, ry, rz)
  }
  rig.batch?.(false)
}

/**
 * Restores neutral character root transforms and clears procedural swim joints when returning to dry land/wading.
 */
export function clearSwimPose(
  figure: THREE.Group,
  traveller: THREE.Object3D | undefined,
  rig: AvatarRig,
): void {
  figure.rotation.x = 0
  figure.rotation.z = 0
  if (traveller) {
    traveller.position.set(0, 0, 0)
    traveller.rotation.set(0, 0, 0)
  }
  rig.clearPose()
}
