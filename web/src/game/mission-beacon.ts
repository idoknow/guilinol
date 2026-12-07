import * as THREE from 'three'

// 任务路标的画面部分（光柱 + 地面光圈）。任务状态机在 ./missions.ts，保持纯逻辑、可在 Node 单测（IDOK-937）。

export interface MissionBeaconController {
  sync(target: [number, number] | undefined, playerPos: {x: number; z: number}, hidden: boolean, dt: number): void
  isVisible(): boolean
  getTarget(): [number, number] | null
  dispose(): void
}

/**
 * Zero-light 3D waypoint light pillar + pulsing ground ring for active mission steps.
 * Strictly adds 0 Three.js lights (uses MeshBasicMaterial only).
 */
export function createMissionBeacon(
  scene: THREE.Scene,
  sampleGroundY: (x: number, z: number) => number,
): MissionBeaconController {
  const group = new THREE.Group()
  group.name = 'mission-waypoint-beacon'
  group.visible = false

  const ringGeo = new THREE.RingGeometry(2.4, 3.3, 40).rotateX(-Math.PI / 2)
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x20d6c1,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  })
  const ring = new THREE.Mesh(ringGeo, ringMat)
  ring.position.y = 0.22
  ring.renderOrder = 8

  const pillarGeo = new THREE.CylinderGeometry(0.55, 1.35, 34, 16, 1, true)
  const pillarMat = new THREE.MeshBasicMaterial({
    color: 0x20d6c1,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  })
  const pillar = new THREE.Mesh(pillarGeo, pillarMat)
  pillar.position.y = 17
  pillar.renderOrder = 8

  const capGeo = new THREE.OctahedronGeometry(0.95, 0)
  const capMat = new THREE.MeshBasicMaterial({color: 0xffc53d, fog: false})
  const cap = new THREE.Mesh(capGeo, capMat)
  cap.position.y = 4.6
  cap.renderOrder = 9

  group.add(ring, pillar, cap)
  scene.add(group)

  let pulse = 0
  let cachedTarget: [number, number] | null = null
  let cachedGroundY = NaN

  return {
    sync(target, _playerPos, hidden, dt) {
      if (!target || hidden) {
        group.visible = false
        cachedTarget = null
        cachedGroundY = NaN
        return
      }
      if (!cachedTarget || cachedTarget[0] !== target[0] || cachedTarget[1] !== target[1]) {
        cachedTarget = [target[0], target[1]]
        cachedGroundY = NaN
      }
      if (!Number.isFinite(cachedGroundY)) {
        cachedGroundY = sampleGroundY(target[0], target[1])
      }
      const gy = Number.isFinite(cachedGroundY) ? cachedGroundY : 153
      pulse += Math.min(0.1, Math.max(0, dt))
      group.visible = true
      group.position.set(target[0], gy, target[1])
      const wave = 0.5 + 0.5 * Math.sin(pulse * 3.2)
      ringMat.opacity = 0.48 + 0.32 * wave
      ring.scale.setScalar(0.96 + 0.08 * wave)
      pillarMat.opacity = 0.16 + 0.12 * wave
      cap.position.y = 4.4 + 0.45 * Math.sin(pulse * 2.4)
      cap.rotation.y += Math.min(0.1, Math.max(0, dt)) * 1.6
    },
    isVisible() {
      return group.visible
    },
    getTarget() {
      return cachedTarget ? [cachedTarget[0], cachedTarget[1]] : null
    },
    dispose() {
      group.removeFromParent()
      ringGeo.dispose()
      ringMat.dispose()
      pillarGeo.dispose()
      pillarMat.dispose()
      capGeo.dispose()
      capMat.dispose()
    },
  }
}
