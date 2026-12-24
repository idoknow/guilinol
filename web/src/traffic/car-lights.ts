// The street batch already contains each model's lenses. Reuse their triangles and final wheel-aligned
// transform for switched lights, plus one camera-facing glow batch. No extra light sources.
import {CAR_KINDS} from '../walk/car-catalog'
import {lensCenter, lensSurfaces} from '../walk/lens-surfaces'
import * as THREE from 'three'
import {atmo} from '../look/time'
import type {Actor} from './sim-types.ts'

const LAMP_MAX = 512
const GLOW_MAX = 384
/** Lens surfaces only this close (squared metres); halos further out. */
const LAMP_NEAR = 75 ** 2
const GLOW_FAR = 180 ** 2
const BLINK_HZ = 1.5
/** Lit share of a blink period (indicator flashers run about half on). */
const BLINK_DUTY = 0.55
const BRAKE = new THREE.Color(0xff2414)
const AMBER = new THREE.Color(0xffa018)
/** Halo diameter: never under GLOW_MIN, about GLOW_PER_M per metre of distance (keeps a steady size on screen). */
const GLOW_MIN = 0.38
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

function signals(g: THREE.BufferGeometry) {
  const head = lensSurfaces(g, 'car', true)
  const tail = lensSurfaces(g, 'car', false)
  const side = (key: 'left' | 'right') => {
    const front = head[key].turn.length ? head[key].turn : head[key].main
    const rear = tail[key].turn.length ? tail[key].turn : tail[key].main
    return {
      front: lensCenter(front),
      rear: lensCenter(rear),
      brake: lensCenter(tail[key].main),
      turn: [...front, ...rear],
    }
  }
  return {left: side('left'), right: side('right'), stop: [...tail.left.main, ...tail.right.main, ...tail.center]}
}

export function carLights(scene: THREE.Scene, camera: THREE.Camera, geometries: THREE.BufferGeometry[]) {
  const kinds = new Set<string>(CAR_KINDS)
  const layouts = geometries.map(g => (kinds.has(g.name.split('@')[0]) ? signals(g) : undefined))
  const capacity = layouts.reduce(
    (n, l) => n + (l ? (l.stop.length + l.left.turn.length + l.right.turn.length) / 3 : 0),
    0,
  )
  const lamps = new THREE.BatchedMesh(
    LAMP_MAX,
    capacity,
    0,
    new THREE.MeshBasicMaterial({
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetUnits: -2,
      polygonOffsetFactor: -1,
    }),
  )
  const register = (vertices: number[]) => {
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
    const id = lamps.addGeometry(geometry)
    geometry.dispose()
    return id
  }
  const models = layouts.map(
    l =>
      l && {
        stop: register(l.stop),
        left: {...l.left, turn: register(l.left.turn)},
        right: {...l.right, turn: register(l.right.turn)},
      },
  )
  lamps.sortObjects = false
  lamps.frustumCulled = false
  lamps.renderOrder = 1
  scene.add(lamps)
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
  glow.frustumCulled = false
  glow.count = 0
  glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  scene.add(glow)
  const slots: number[] = []
  const body = new THREE.Matrix4()
  const view = new THREE.Vector3()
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

  const lamp = (geometry: number, color: THREE.Color) => {
    if (lampCount >= LAMP_MAX) return
    if (lampCount === slots.length) slots.push(lamps.addInstance(geometry))
    const id = slots[lampCount]
    lamps.setVisibleAt(id, true)
    lamps.setGeometryIdAt(id, geometry)
    lamps.setMatrixAt(id, body)
    lamps.setColorAt(id, color)
    lampCount++
  }
  const halo = (anchor: THREE.Vector3, distance: number, color: THREE.Color, gain: number) => {
    if (glowCount >= GLOW_MAX) return
    const d = Math.max(GLOW_MIN, distance * GLOW_PER_M) * glowSize
    at.copy(anchor).applyMatrix4(body)
    at.addScaledVector(view.subVectors(camera.position, at).normalize(), 0.045)
    matrix.compose(at, camera.quaternion, size.set(d, d, 1))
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
    /** Read the exact matrix even on cached frames, after slope and suspension alignment. */
    add(actor: Actor, geometry: number, transform: THREE.Matrix4) {
      const model = models[geometry]
      if (!model || actor.scale < 0.5) return
      const indicator = actor.indicator ?? 'none'
      const flashing = indicator !== 'none' && blinkOn(actor)
      if (!actor.brake && !flashing) return
      body.copy(transform)
      const e = body.elements
      view.setFromMatrixPosition(body).sub(camera.position)
      const far2 = view.x * view.x + view.z * view.z
      if (far2 > GLOW_FAR) return
      const distance = Math.sqrt(far2)
      const facing = (view.x * e[8] + view.y * e[9] + view.z * e[10]) / Math.max(0.001, actor.scale * view.length())
      const gain = THREE.MathUtils.smoothstep(Math.abs(facing), 0.12, 0.65)
      const near = far2 <= LAMP_NEAR
      if (actor.brake) {
        if (near) lamp(model.stop, BRAKE)
        if (facing > 0 && gain > 0) {
          halo(model.left.brake, distance, BRAKE, 0.58 * gain)
          halo(model.right.brake, distance, BRAKE, 0.58 * gain)
        }
      }
      if (!flashing) return
      for (const key of ['left', 'right'] as const) {
        if (indicator !== key && indicator !== 'hazard') continue
        const side = model[key]
        if (near) lamp(side.turn, AMBER)
        if (gain > 0) halo(facing > 0 ? side.rear : side.front, distance, AMBER, 0.5 * gain)
      }
    },
    end() {
      for (let i = lampCount; i < slots.length; i++) lamps.setVisibleAt(slots[i], false)
      lamps.visible = lampCount > 0
      glow.count = glowCount
      glow.instanceMatrix.needsUpdate = true
      if (glow.instanceColor) glow.instanceColor.needsUpdate = true
    },
    dispose() {
      scene.remove(lamps, glow)
      lamps.material.dispose()
      lamps.dispose()
      glow.geometry.dispose()
      glow.material.map?.dispose()
      glow.material.dispose()
      glow.dispose()
    },
  }
}
