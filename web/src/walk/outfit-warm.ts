/**
 * Shader pre-warm for boutique try-ons (`web/src/boutique`).
 *
 * The cloth program bakes each garment's construction in as compile-time constants (IDOK-846, `craftSignature`), so a
 * new top or bottom used to stall the first studio frame for 0.3–0.5 s while the driver compiled. Before a try-on is
 * applied we compile the same program on a throwaway twin of the player's garment material (same geometry, skeleton,
 * flags, studio lights) with `compileAsync`; when the real material switches, three.js finds the program in its cache.
 * Shoes and colours are uniforms and never recompile. Twins are kept (LRU) so their programs stay alive.
 */
import * as THREE from 'three'
import {BOTTOM_CRAFT, TOP_CRAFT, type EquippedOutfit} from '../game/catalog'
import {
  craftSignature,
  setBottomCraftUniforms,
  setTopCraftUniforms,
  streetShading,
  type CreatorClothUniforms,
} from './creator-ink'
import type {FittingStageHandle} from './fitting-stage'

const KEEP = 40
const twins = new Map<string, THREE.MeshStandardMaterial>()
const inflight = new Map<string, Promise<void>>()
const neutral = new THREE.Color(0.5, 0.5, 0.5)

function garmentMesh(figure: THREE.Object3D): THREE.SkinnedMesh | null {
  let found: THREE.SkinnedMesh | null = null
  figure.traverse(node => {
    if (found || !(node as THREE.SkinnedMesh).isSkinnedMesh) return
    const mesh = node as THREE.SkinnedMesh
    const mat = mesh.material
    if (!Array.isArray(mat) && mat.userData?.clothing && mesh.geometry.hasAttribute('clothZone')) found = mesh
  })
  return found
}

function remember(key: string, material: THREE.MeshStandardMaterial): void {
  twins.set(key, material)
  while (twins.size > KEEP) {
    const [oldest, mat] = twins.entries().next().value as [string, THREE.MeshStandardMaterial]
    twins.delete(oldest)
    mat.dispose()
  }
}

/** Resolves once `equipped`'s cloth program is ready for the studio (immediately when nothing new is needed). */
export function warmOutfit(
  figure: THREE.Object3D,
  stage: FittingStageHandle,
  equipped: Readonly<EquippedOutfit>,
): Promise<void> {
  const real = garmentMesh(figure)
  if (!real || !stage.isActive()) return Promise.resolve()
  const realMat = real.material as THREE.MeshStandardMaterial
  // Duty / officer pieces wrap the program key (outfits.ts syncVolunteerClothShader); the shop never sells them.
  if (realMat.userData.volunteerUniforms) return Promise.resolve()

  const userData = realMat.userData
  realMat.userData = {}
  const twin = new THREE.MeshStandardMaterial()
  try {
    twin.copy(realMat)
  } finally {
    realMat.userData = userData
  }
  streetShading(twin, true)
  const u = twin.userData.clothing as CreatorClothUniforms
  setTopCraftUniforms(u, TOP_CRAFT[equipped.top], neutral)
  setBottomCraftUniforms(u, BOTTOM_CRAFT[equipped.bottom], neutral)
  const key = craftSignature(u)
  const current = craftSignature(userData.clothing as CreatorClothUniforms)
  const known = twins.get(key)
  if (key === current || known) {
    twin.dispose()
    if (known) {
      twins.delete(key)
      twins.set(key, known)
    }
    return Promise.resolve()
  }
  const pending = inflight.get(key)
  if (pending) {
    twin.dispose()
    return pending
  }
  const mesh = new THREE.SkinnedMesh(real.geometry, twin)
  mesh.bind(real.skeleton, real.bindMatrix)
  mesh.frustumCulled = false
  const job = stage
    .precompile(mesh)
    .then(ok => {
      if (ok) remember(key, twin)
      else twin.dispose()
    })
    .catch(() => twin.dispose())
    .finally(() => inflight.delete(key))
  inflight.set(key, job)
  return job
}

/** Debug probe: how many studio programs are being held warm. */
export function warmedOutfitCount(): number {
  return twins.size
}
