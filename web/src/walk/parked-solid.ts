import type {Solid} from '../traffic/contact'

type ParkedMesh = {
  name: string
  position: {x: number; y: number; z: number}
  rotation: {y: number}
  userData: {downed?: unknown; rolling?: unknown; damaged?: unknown}
}

/** IDOK-1226: parked (unmounted) vehicles block walkers. Upright e-bikes only — a downed / rolling / damaged bike lies flat and stays walkable. */
export function parkedSolid(mesh: ParkedMesh, carScale: number): Solid | undefined {
  const base = {x: mesh.position.x, y: mesh.position.y, z: mesh.position.z, yaw: mesh.rotation.y, height: 1.5}
  if (mesh.name === 'car') return {...base, halfWidth: 0.9 * carScale, halfLength: 2.12 * carScale}
  if (mesh.name === 'bike' && !mesh.userData.downed && !mesh.userData.rolling && !mesh.userData.damaged)
    return {...base, halfWidth: 0.32, halfLength: 0.85}
  return undefined
}
