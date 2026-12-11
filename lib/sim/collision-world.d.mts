import type R from '@dimforge/rapier3d-compat'

export const COLLISION_PACK_SCHEMA: 'authority-collision/v1'
export const RAPIER_VERSION: '0.21.0'
export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]
export type EncodedArray = string

export interface ColliderBase {
  kind: string
  source?: string
  translation: Vec3
  rotation: Quat
  friction?: number
  restitution?: number
  density?: number
  contactSkin?: number
  collisionGroups?: number
  solverGroups?: number
}
export type ColliderDescription = ColliderBase & (
  | {type: 'cuboid', halfExtents: Vec3}
  | {type: 'roundCuboid', halfExtents: Vec3, borderRadius: number}
  | {type: 'ball', radius: number}
  | {type: 'capsule' | 'cylinder' | 'cone', halfHeight: number, radius: number}
  | {type: 'roundCylinder' | 'roundCone', halfHeight: number, radius: number, borderRadius: number}
  | {type: 'trimesh', vertices: EncodedArray, indices: EncodedArray, flags?: number}
  | {type: 'convexPolyhedron', vertices: EncodedArray, indices?: EncodedArray}
  | {type: 'heightfield', nrows: number, ncols: number, heights: EncodedArray, scale: Vec3, flags?: number}
)

export interface ActorDescription {
  halfHeight: number
  radius: number
  height: number
  controller: {
    offset: number
    up: Vec3
    maxSlopeClimbAngle: number
    minSlopeSlideAngle: number
    autostep?: [number, number, boolean] | null
    snapToGround?: number | null
    slideEnabled: boolean
    normalNudgeFactor: number
  }
}
export interface CollisionRaySample {
  colliderIndex?: number
  kind?: string
  source?: string
  origin: Vec3
  direction: Vec3
  maxToi: number
  solid?: boolean
  timeOfImpact?: number
  normal?: Vec3
  point?: Vec3
}
export interface CollisionPack {
  readonly schema: 'authority-collision/v1'
  readonly rapier: '0.21.0'
  readonly manifest: {
    version: number
    formatVersion?: number
    bbox: [number, number, number, number]
    extent: [number, number, number, number]
    chunkSize: number
    chunks: Array<{file: string, x: number, z: number}>
    region?: {local: Array<[number, number]>}
    [key: string]: unknown
  }
  readonly source: {kind: string, manifestSha256: string}
  readonly bounds?: {kind: 'rect', minX: number, maxX: number, minZ: number, maxZ: number} | {kind: 'region', local: Array<[number, number]>}
  readonly coverage: {kind: string, center?: [number, number], radius?: number, [key: string]: unknown}
  readonly physics: {gravity: Vec3, timestep: number}
  readonly actor: ActorDescription
  readonly colliders: readonly ColliderDescription[]
  readonly water: readonly {file: string, x: number, z: number, water: EncodedArray, terrain: EncodedArray}[]
  readonly verification: {rays: readonly CollisionRaySample[]}
  readonly integrity: {algorithm: 'SHA-256', digest: string}
}
export interface CollisionWorldOptions {
  /** Must only be true for local, trusted build-time packs; it is not a network authentication mechanism. */
  trusted?: boolean
  expectedSource?: string
  expectedManifestSha256?: string
  rapierInit?: Promise<void>
}
export interface Spawn {x: number, y: number, z: number, yaw?: number}
export interface WorldLease {
  readonly world: R.World
  readonly body: R.RigidBody
  readonly capsule: R.Collider
  readonly controller: R.KinematicCharacterController
  readonly shape: R.Capsule
  readonly kinds: ReadonlyMap<number, string>
  readonly sources: ReadonlyMap<number, string>
  computeMovement(delta: {x: number, y: number, z: number}): {x: number, y: number, z: number}
  applyMovement(movement: {x: number, y: number, z: number}): {x: number, y: number, z: number}
  step(): void
  dispose(): void
}
export interface CollisionWorld {
  readonly world: R.World
  readonly colliders: readonly R.Collider[]
  readonly kinds: ReadonlyMap<number, string>
  readonly sources: ReadonlyMap<number, string>
  readonly worldId: string
  createWorldLease(options: {spawn: Spawn, worldId?: string}): Promise<WorldLease>
  createPlayer(options: {spawn: Spawn, worldId?: string}): Promise<WorldLease>
  withinBounds(x: number, z: number): boolean
  waterAt(x: number, z: number): number | null
  exportColliders(): ColliderDescription[]
  castSample(sample: CollisionRaySample): null | {
    timeOfImpact: number
    kind?: string
    source?: string
    normal: Vec3
    point: Vec3
  }
  stats(): {
    colliders: number
    types: Record<string, number>
    kinds: Record<string, number>
    triangles: number
    waterTiles: number
    actorCount: number
    coverage: CollisionPack['coverage']
    manifestSha256: string
  }
  dispose(): void
}

export function canonicalCollisionJson(value: unknown): string
export function collisionPackDigest(value: unknown): Promise<string>
export function encodeTypedArray(value: ArrayBufferView): string
export function decodeTypedArray<T extends Float32Array | Uint32Array | Int16Array>(text: string, Type: {new(buffer: ArrayBuffer, byteOffset?: number, length?: number): T, BYTES_PER_ELEMENT: number}, label?: string): T
export function describeCollider(collider: R.Collider, kind: string, source?: string): ColliderDescription
export function colliderFromDescription(spec: ColliderDescription): R.ColliderDesc
export function sealCollisionPack(pack: Omit<CollisionPack, 'integrity'> & {integrity?: Partial<CollisionPack['integrity']>}): Promise<CollisionPack>
export function createCollisionWorld(pack: CollisionPack, options?: CollisionWorldOptions): Promise<CollisionWorld>
