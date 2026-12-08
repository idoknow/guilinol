// IDOK-1160 — brake lights and turn indicators of core-driven street cars (`actor.brake`,
// `actor.indicator` from lib/traffic-core, IDOK-1162). Head and tail lamps that are always on are part of
// the car models (LAMP mask, glowing with `uNight`); this module only draws what the driver switches.
//
// Two instanced meshes, two draw calls:
// - lamps: flat unlit lenses on the body, near cars only (≤ 60 m): a tail lamp in each rear corner, a
//   high-mounted brake light under the rear window, amber indicators at the four corners;
// - glow: camera-facing additive halos, one per lit corner, out to 180 m. They grow with distance so a
//   braking car far down the road still reads as two red dots, and are larger and brighter at night.
// Indicators blink at 1.5 Hz (90 per minute, inside the 60–120 of the vehicle lighting standard), each car
// on its own phase so a queue of turning cars does not flash in unison.
import * as THREE from 'three'
import {atmo} from '../look/time'
import type {Actor} from './sim-types.ts'

const LAMP_MAX = 512
const GLOW_MAX = 384
/** Lens boxes only this close (squared metres); halos further out. */
const LAMP_NEAR = 60 ** 2
const GLOW_FAR = 180 ** 2
const BLINK_HZ = 1.5
/** Lit share of a blink period (indicator flashers run about half on). */
const BLINK_DUTY = 0.55
const BRAKE = new THREE.Color(0xff2414)
const AMBER = new THREE.Color(0xffa018)
/** Halo diameter: never under GLOW_MIN, about GLOW_PER_M per metre of distance (keeps a steady size on screen). */
const GLOW_MIN = 0.55
const GLOW_PER_M = 0.013
const GLOW_DAY = 0.45
const GLOW_NIGHT_SIZE = 1.6

function glowTexture() {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const g = canvas.getContext('2d')
  if (!g) return null
  const gradient = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.18, 'rgba(255,255,255,.75)')
  gradient.addColorStop(0.45, 'rgba(255,255,255,.18)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = gradient
  g.fillRect(0, 0, 64, 64)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function carLights(scene: THREE.Scene, camera: THREE.Camera) {
  const lamps = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({toneMapped: false}),
    LAMP_MAX,
  )
  lamps.name = 'car lights (brake, indicators)'
  const glow = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: glowTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
    GLOW_MAX,
  )
  glow.name = 'car light glow'
  glow.renderOrder = 2
  for (const mesh of [lamps, glow]) {
    mesh.frustumCulled = false
    mesh.count = 0
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    scene.add(mesh)
  }
  const pose = new THREE.Object3D()
  pose.rotation.order = 'YXZ'
  const matrix = new THREE.Matrix4()
  const at = new THREE.Vector3()
  const size = new THREE.Vector3()
  const tint = new THREE.Color()
  const phases = new WeakMap<Actor, number>()
  let lampCount = 0
  let glowCount = 0
  let elapsed = 0
  let glowGain = GLOW_DAY
  let glowSize = 1

  const lamp = (x: number, y: number, z: number, yaw: number, w: number, h: number, color: THREE.Color) => {
    if (lampCount >= LAMP_MAX) return
    pose.position.set(x, y, z)
    pose.rotation.set(0, yaw, 0)
    pose.scale.set(w, h, 0.04)
    pose.updateMatrix()
    lamps.setMatrixAt(lampCount, pose.matrix)
    lamps.setColorAt(lampCount, color)
    lampCount++
  }
  const halo = (x: number, y: number, z: number, distance: number, color: THREE.Color, gain: number) => {
    if (glowCount >= GLOW_MAX) return
    const d = Math.max(GLOW_MIN, distance * GLOW_PER_M) * glowSize
    matrix.compose(at.set(x, y, z), camera.quaternion, size.set(d, d, 1))
    glow.setMatrixAt(glowCount, matrix)
    glow.setColorAt(glowCount, tint.copy(color).multiplyScalar(gain * glowGain))
    glowCount++
  }
  const blinkOn = (actor: Actor) => {
    let phase = phases.get(actor)
    if (phase === undefined) {
      phase = Math.random() // rng:visual
      phases.set(actor, phase)
    }
    const t = elapsed * BLINK_HZ + phase
    return t - Math.floor(t) < BLINK_DUTY
  }

  return {
    /** Call once per frame before `add`; `elapsed` (seconds) drives the blink. */
    begin(time: number) {
      lampCount = 0
      glowCount = 0
      elapsed = time
      const night = atmo.uNight.value
      glowGain = GLOW_DAY + (1 - GLOW_DAY) * night
      glowSize = 1 + (GLOW_NIGHT_SIZE - 1) * night
    },
    /** One car at its drawn pose (`yaw = atan2(dx, dz)`, forward = (sin, cos)). */
    add(actor: Actor, x: number, y: number, z: number) {
      if (actor.kind !== 'car' || actor.scale < 0.5) return
      const braking = !!actor.brake
      const indicator = actor.indicator ?? 'none'
      if (!braking && indicator === 'none') return
      const dx = x - camera.position.x,
        dz = z - camera.position.z
      const far2 = dx * dx + dz * dz
      if (far2 > GLOW_FAR) return
      const flashing = indicator !== 'none' && blinkOn(actor)
      if (!braking && !flashing) return
      const distance = Math.sqrt(far2)
      const fx = Math.sin(actor.yaw),
        fz = Math.cos(actor.yaw)
      const rx = -fz,
        rz = fx // right of the heading (x east, z south)
      const height = actor.height || 1.5
      const lampY = y + Math.min(0.95, height * 0.55)
      const back = actor.halfLength + 0.02
      const front = actor.halfLength + 0.02
      const corner = Math.max(0.55, actor.halfWidth - 0.14)
      const bx = x - fx * back,
        bz = z - fz * back
      // Seen from behind? Halos of the tail only show to people behind the car, the front ones to those ahead.
      const fromBehind = dx * fx + dz * fz > 0
      const near = far2 <= LAMP_NEAR
      const left = indicator === 'left' || indicator === 'hazard'
      const right = indicator === 'right' || indicator === 'hazard'
      if (braking) {
        if (near) {
          lamp(bx - rx * (corner - 0.1), lampY, bz - rz * (corner - 0.1), actor.yaw, 0.3, 0.13, BRAKE)
          lamp(bx + rx * (corner - 0.1), lampY, bz + rz * (corner - 0.1), actor.yaw, 0.3, 0.13, BRAKE)
          // High-mounted stop lamp under the rear window.
          lamp(bx + fx * 0.06, y + height * 0.9, bz + fz * 0.06, actor.yaw, 0.42, 0.045, BRAKE)
        }
        if (fromBehind) {
          const hx = bx - fx * 0.12,
            hz = bz - fz * 0.12
          halo(hx - rx * (corner - 0.1), lampY, hz - rz * (corner - 0.1), distance, BRAKE, 1)
          halo(hx + rx * (corner - 0.1), lampY, hz + rz * (corner - 0.1), distance, BRAKE, 1)
        }
      }
      if (!flashing) return
      const fxp = x + fx * front,
        fzp = z + fz * front
      for (const [on, sign] of [
        [left, -1],
        [right, 1],
      ] as const) {
        if (!on) continue
        const ox = rx * corner * sign,
          oz = rz * corner * sign
        if (near) {
          lamp(bx + ox, lampY + 0.13, bz + oz, actor.yaw, 0.16, 0.09, AMBER)
          lamp(fxp + ox, lampY - 0.08, fzp + oz, actor.yaw, 0.16, 0.08, AMBER)
        }
        if (fromBehind) halo(bx - fx * 0.12 + ox, lampY + 0.13, bz - fz * 0.12 + oz, distance, AMBER, 0.85)
        else halo(fxp + fx * 0.12 + ox, lampY - 0.08, fzp + fz * 0.12 + oz, distance, AMBER, 0.85)
      }
    },
    end() {
      lamps.count = lampCount
      glow.count = glowCount
      for (const mesh of [lamps, glow]) {
        mesh.instanceMatrix.needsUpdate = true
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      }
    },
    dispose() {
      for (const mesh of [lamps, glow]) {
        scene.remove(mesh)
        mesh.geometry.dispose()
        const material = mesh.material as THREE.MeshBasicMaterial
        material.map?.dispose()
        material.dispose()
        mesh.dispose()
      }
    },
  }
}
