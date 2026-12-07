// IDOK-1162 placeholder: brake lights and turn indicators of core-driven street cars
// (`actor.brake`, `actor.indicator` from lib/traffic-core). One InstancedMesh (one draw call), only for
// cars within 75 m. The real look — lamp shapes, glow, blink feel — belongs to the design issue IDOK-1160.
import * as THREE from 'three'
import type {Actor} from './sim-types.ts'

const MAX = 96
const NEAR = 75 ** 2
const BRAKE = new THREE.Color(0xff2a1a)
const AMBER = new THREE.Color(0xffa31a)

export function carLights(scene: THREE.Scene, camera: THREE.Camera) {
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({toneMapped: false}),
    MAX,
  )
  mesh.name = 'car lights (placeholder)'
  mesh.frustumCulled = false
  mesh.count = 0
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  scene.add(mesh)
  const pose = new THREE.Object3D()
  pose.rotation.order = 'YXZ'
  let count = 0
  let blinkOn = true

  const put = (x: number, y: number, z: number, yaw: number, sx: number, color: THREE.Color) => {
    if (count >= MAX) return
    pose.position.set(x, y, z)
    pose.rotation.set(0, yaw, 0)
    pose.scale.set(sx, 0.09, 0.05)
    pose.updateMatrix()
    mesh.setMatrixAt(count, pose.matrix)
    mesh.setColorAt(count, color)
    count++
  }

  return {
    /** Call once per frame before `add`; `elapsed` drives the 1.5 Hz blink. */
    begin(elapsed: number) {
      count = 0
      blinkOn = elapsed * 1.5 - Math.floor(elapsed * 1.5) < 0.5
    },
    /** One car at its drawn pose (`yaw = atan2(dx, dz)`, forward = (sin, cos)). */
    add(actor: Actor, x: number, y: number, z: number) {
      if (actor.kind !== 'car' || actor.scale < 0.5) return
      const lit = actor.brake
      const indicator = actor.indicator ?? 'none'
      if (!lit && (indicator === 'none' || !blinkOn)) return
      if ((x - camera.position.x) ** 2 + (z - camera.position.z) ** 2 > NEAR) return
      const fx = Math.sin(actor.yaw),
        fz = Math.cos(actor.yaw)
      const back = actor.halfLength + 0.02
      const rx = -fz,
        rz = fx // right of the heading (x east, z south)
      const half = Math.max(0.6, actor.halfWidth - 0.15)
      const lampY = y + Math.min(0.9, actor.height ? actor.height * 0.55 : 0.8)
      const bx = x - fx * back,
        bz = z - fz * back
      if (lit) put(bx, lampY, bz, actor.yaw, 0.7, BRAKE)
      if (!blinkOn) return
      if (indicator === 'left' || indicator === 'hazard')
        put(bx - rx * half, lampY, bz - rz * half, actor.yaw, 0.18, AMBER)
      if (indicator === 'right' || indicator === 'hazard')
        put(bx + rx * half, lampY, bz + rz * half, actor.yaw, 0.18, AMBER)
    },
    end() {
      mesh.count = count
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    },
    dispose() {
      scene.remove(mesh)
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
      mesh.dispose()
    },
  }
}
