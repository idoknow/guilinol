import R from '@dimforge/rapier3d-compat'

export const COLLISION_PACK_SCHEMA = 'authority-collision/v1'
export const RAPIER_VERSION = '0.21.0'
const ACTOR_GROUPS = (2 << 16) | 1
const SHAPE_TYPES = Object.freeze({
  0: 'ball', 1: 'cuboid', 2: 'capsule', 10: 'cylinder', 11: 'cone',
  12: 'roundCuboid', 14: 'roundCylinder', 15: 'roundCone',
  6: 'trimesh', 7: 'heightfield', 9: 'convexPolyhedron',
})
const finite = value => typeof value === 'number' && Number.isFinite(value)
const vector = (value, length = 3, label = 'vector') => {
  if (!Array.isArray(value) || value.length !== length || !value.every(finite)) throw new TypeError(`${label} must contain ${length} finite numbers`)
  return value
}
const nonEmpty = (value, label) => {
  if (typeof value !== 'string' || !value) throw new TypeError(`${label} must be a non-empty string`)
  return value
}
const uint = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${label} must be a non-negative integer`)
  return value
}

function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('pack contains a non-finite number')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(item => canonical(item ?? null)).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter(key => value[key] !== undefined).sort()
      .map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  throw new TypeError('pack contains a non-JSON value')
}

export const canonicalCollisionJson = canonical

export async function collisionPackDigest(value) {
  const bytes = new TextEncoder().encode(canonical(value))
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('Web Crypto SHA-256 is required in both Node 20 and browsers')
  return Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function encodeTypedArray(value) {
  if (!ArrayBuffer.isView(value)) throw new TypeError('a typed array is required')
  const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
  let text = ''
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 32768))
  }
  return btoa(text)
}

export function decodeTypedArray(text, Type, label = 'geometry') {
  nonEmpty(text, `${label} base64`)
  let bytes
  if (typeof Buffer !== 'undefined') bytes = new Uint8Array(Buffer.from(text, 'base64'))
  else {
    const raw = atob(text)
    bytes = Uint8Array.from(raw, char => char.charCodeAt(0))
  }
  if (bytes.byteLength % Type.BYTES_PER_ELEMENT) throw new RangeError(`${label} has a partial element`)
  const aligned = bytes.byteOffset % Type.BYTES_PER_ELEMENT === 0 ? bytes : Uint8Array.from(bytes)
  const out = new Type(aligned.buffer, aligned.byteOffset, aligned.byteLength / Type.BYTES_PER_ELEMENT)
  for (const value of out) if (!Number.isFinite(value)) throw new RangeError(`${label} contains non-finite data`)
  return out
}

const commonFields = (collider, kind, source) => ({
  kind: nonEmpty(kind, 'collider kind'),
  ...(source === undefined ? {} : {source: nonEmpty(source, 'collider source')}),
  translation: Object.values(collider.translation()),
  rotation: Object.values(collider.rotation()),
  friction: collider.friction(),
  restitution: collider.restitution(),
  density: collider.density(),
  contactSkin: collider.contactSkin(),
  collisionGroups: collider.collisionGroups(),
  solverGroups: collider.solverGroups(),
})

export function describeCollider(collider, kind, source) {
  const type = SHAPE_TYPES[collider.shape?.type ?? collider.shapeType()]
  if (!type) throw new TypeError(`unsupported real collider shape: ${collider.shapeType()}`)
  const common = commonFields(collider, kind, source), shape = collider.shape
  if (type === 'cuboid' || type === 'roundCuboid') {
    return {type, ...common, halfExtents: Object.values(collider.halfExtents()), ...(type === 'roundCuboid' ? {borderRadius: shape.borderRadius} : {})}
  }
  if (type === 'ball') return {type, ...common, radius: collider.radius()}
  if (type === 'capsule' || type === 'cylinder' || type === 'cone' || type === 'roundCylinder' || type === 'roundCone') {
    return {type, ...common, halfHeight: collider.halfHeight(), radius: collider.radius(), ...(type.startsWith('round') ? {borderRadius: shape.borderRadius} : {})}
  }
  if (type === 'trimesh' || type === 'convexPolyhedron') {
    return {
      type, ...common,
      vertices: encodeTypedArray(collider.vertices()),
      ...(collider.indices() ? {indices: encodeTypedArray(collider.indices())} : {}),
      ...(type === 'trimesh' ? {flags: shape.flags} : {}),
    }
  }
  return {
    type, ...common,
    nrows: collider.heightfieldNRows(), ncols: collider.heightfieldNCols(),
    heights: encodeTypedArray(collider.heightfieldHeights()),
    scale: Object.values(collider.heightfieldScale()), flags: shape.flags,
  }
}

export function colliderFromDescription(spec) {
  if (!spec || typeof spec !== 'object') throw new TypeError('collider must be an object')
  const type = nonEmpty(spec.type, 'collider type')
  nonEmpty(spec.kind, 'collider kind')
  vector(spec.translation, 3, 'collider translation')
  vector(spec.rotation, 4, 'collider rotation')
  let desc
  if (type === 'cuboid' || type === 'roundCuboid') {
    vector(spec.halfExtents, 3, `${type} halfExtents`)
    desc = type === 'cuboid' ? R.ColliderDesc.cuboid(...spec.halfExtents) : R.ColliderDesc.roundCuboid(...spec.halfExtents, spec.borderRadius)
  } else if (type === 'ball') desc = R.ColliderDesc.ball(spec.radius)
  else if (type === 'capsule') desc = R.ColliderDesc.capsule(spec.halfHeight, spec.radius)
  else if (type === 'cylinder') desc = R.ColliderDesc.cylinder(spec.halfHeight, spec.radius)
  else if (type === 'cone') desc = R.ColliderDesc.cone(spec.halfHeight, spec.radius)
  else if (type === 'roundCylinder') desc = R.ColliderDesc.roundCylinder(spec.halfHeight, spec.radius, spec.borderRadius)
  else if (type === 'roundCone') desc = R.ColliderDesc.roundCone(spec.halfHeight, spec.radius, spec.borderRadius)
  else if (type === 'trimesh') {
    desc = R.ColliderDesc.trimesh(decodeTypedArray(spec.vertices, Float32Array, 'trimesh vertices'),
      decodeTypedArray(spec.indices, Uint32Array, 'trimesh indices'), spec.flags)
  } else if (type === 'heightfield') {
    uint(spec.nrows, 'heightfield nrows'); uint(spec.ncols, 'heightfield ncols')
    desc = R.ColliderDesc.heightfield(spec.nrows, spec.ncols,
      decodeTypedArray(spec.heights, Float32Array, 'heightfield heights'), {x: spec.scale[0], y: spec.scale[1], z: spec.scale[2]}, spec.flags)
  } else if (type === 'convexPolyhedron') {
    desc = R.ColliderDesc.convexMesh(decodeTypedArray(spec.vertices, Float32Array, 'convex vertices'),
      spec.indices ? decodeTypedArray(spec.indices, Uint32Array, 'convex indices') : null)
    if (!desc) throw new RangeError('invalid convexPolyhedron')
  } else throw new TypeError(`unsupported collider type: ${type}`)
  desc.setTranslation(...spec.translation).setRotation({x: spec.rotation[0], y: spec.rotation[1], z: spec.rotation[2], w: spec.rotation[3]})
  for (const [field, method] of [['friction', 'setFriction'], ['restitution', 'setRestitution'], ['density', 'setDensity'], ['contactSkin', 'setContactSkin'], ['collisionGroups', 'setCollisionGroups'], ['solverGroups', 'setSolverGroups']]) {
    if (finite(spec[field]) || (field.endsWith('Groups') && Number.isSafeInteger(spec[field]))) desc[method](spec[field])
  }
  return desc
}

function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) frozen(child)
    Object.freeze(value)
  }
  return value
}

export async function sealCollisionPack(unsignedPack) {
  if (!unsignedPack || typeof unsignedPack !== 'object') throw new TypeError('collision pack must be an object')
  const {integrity, ...raw} = unsignedPack
  const input = JSON.parse(JSON.stringify(raw))
  if (input.schema !== COLLISION_PACK_SCHEMA) throw new RangeError(`unsupported collision pack schema: ${input.schema}`)
  if (input.rapier !== RAPIER_VERSION) throw new RangeError(`collision pack requires Rapier ${RAPIER_VERSION}`)
  if (!input.manifest || typeof input.manifest !== 'object') throw new TypeError('manifest is required')
  const manifestSha256 = await collisionPackDigest(input.manifest)
  if (input.source?.manifestSha256 !== manifestSha256) throw new Error('source manifestSha256 does not hash the packaged world manifest')
  if (!Array.isArray(input.colliders)) throw new TypeError('colliders must be an array')
  const pack = {integrity: {algorithm: 'SHA-256', digest: ''}, ...input}
  pack.integrity.digest = await collisionPackDigest(input)
  return frozen(pack)
}

async function verifyPack(pack, options) {
  if (!pack || typeof pack !== 'object') throw new TypeError('collision pack must be an object')
  if (pack.rapier !== RAPIER_VERSION) throw new RangeError(`Rapier ${RAPIER_VERSION} is required, received ${pack.rapier}`)
  if (pack.source?.kind !== options.expectedSource && options.expectedSource) throw new Error(`unexpected collision source: ${pack.source?.kind}`)
  if (pack.source?.kind === 'createPhysics' && options.trusted !== true) {
    throw new Error('real createPhysics packs require explicit trusted build-time loading; never accept a client pack')
  }
  if (options.expectedManifestSha256 !== undefined && pack.source?.manifestSha256 !== options.expectedManifestSha256) {
    throw new Error('world manifest version mismatch')
  }
  const {integrity, ...rest} = pack
  const digest = await collisionPackDigest(rest)
  if (integrity?.algorithm !== 'SHA-256' || integrity.digest !== digest) throw new Error('collision pack integrity mismatch')
  if (pack.source?.manifestSha256 !== await collisionPackDigest(pack.manifest)) throw new Error('packaged manifest identity mismatch')
  if (pack.schema !== COLLISION_PACK_SCHEMA || !Array.isArray(pack.colliders)) throw new RangeError('invalid collision pack')
}

function insideBounds(bounds, x, z) {
  if (!bounds || !finite(x) || !finite(z)) return false
  if (bounds.kind === 'rect') return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ
  if (bounds.kind !== 'region' || !Array.isArray(bounds.local)) return false
  let inside = false
  for (let index = 1; index < bounds.local.length; index++) {
    const a = bounds.local[index - 1], b = bounds.local[index]
    vector(a, 2, 'region vertex'); vector(b, 2, 'region vertex')
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside
    if (x >= Math.min(a[0], b[0]) - 1e-6 && x <= Math.max(a[0], b[0]) + 1e-6 && z >= Math.min(a[1], b[1]) - 1e-6 && z <= Math.max(a[1], b[1]) + 1e-6) {
      const dx = b[0] - a[0], dz = b[1] - a[1]
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
      if (Math.hypot(a[0] + t * dx - x, a[1] + t * dz - z) < 1e-6) return true
    }
  }
  return inside
}

function createController(world, settings) {
  const offset = settings?.offset ?? 0.025
  const controller = world.createCharacterController(offset)
  if (settings?.up) controller.setUp({x: settings.up[0], y: settings.up[1], z: settings.up[2]})
  if (finite(settings?.maxSlopeClimbAngle)) controller.setMaxSlopeClimbAngle(settings.maxSlopeClimbAngle)
  if (finite(settings?.minSlopeSlideAngle)) controller.setMinSlopeSlideAngle(settings.minSlopeSlideAngle)
  if (Array.isArray(settings?.autostep)) controller.enableAutostep(...settings.autostep)
  else controller.disableAutostep()
  if (finite(settings?.snapToGround)) controller.enableSnapToGround(settings.snapToGround)
  else controller.disableSnapToGround()
  if (typeof settings?.slideEnabled === 'boolean') controller.setSlideEnabled(settings.slideEnabled)
  if (finite(settings?.normalNudgeFactor)) controller.setNormalNudgeFactor(settings.normalNudgeFactor)
  return controller
}

/** Build a trusted, actor-free Rapier world from an immutable pack generated by the game's real createPhysics. */
export async function createCollisionWorld(pack, options = {}) {
  await verifyPack(pack, options)
  await (options.rapierInit ?? R.init())
  const gravity = vector(pack.physics?.gravity, 3, 'gravity')
  const world = new R.World({x: gravity[0], y: gravity[1], z: gravity[2]})
  if (!finite(pack.physics?.timestep) || pack.physics.timestep <= 0) { world.free(); throw new RangeError('invalid physics timestep') }
  world.timestep = pack.physics.timestep
  const kinds = new Map(), sources = new Map(), colliders = [], actorColliders = new Set(), leases = new Set()
  let destroyed = false
  try {
    for (const spec of pack.colliders) {
      const collider = world.createCollider(colliderFromDescription(spec))
      colliders.push(collider)
      kinds.set(collider.handle, spec.kind)
      if (spec.source !== undefined) sources.set(collider.handle, spec.source)
    }
  } catch (error) {
    world.free()
    throw error
  }
  const waterTiles = new Map()
  try {
    for (const tile of pack.water ?? []) {
      nonEmpty(tile.file, 'water tile file')
      const water = decodeTypedArray(tile.water, Int16Array, 'water samples')
      const terrain = decodeTypedArray(tile.terrain, Int16Array, 'terrain samples')
      if (water.length !== 4225 || terrain.length !== 4225) throw new RangeError(`water tile ${tile.file} must have 65x65 samples`)
      waterTiles.set(`${tile.x},${tile.z}`, {water, terrain})
    }
  } catch (error) {
    world.free()
    throw error
  }
  const actorSpec = pack.actor
  if (!actorSpec || !finite(actorSpec.halfHeight) || !finite(actorSpec.radius) || !finite(actorSpec.height)) {
    world.free(); throw new TypeError('actor capsule descriptor is required')
  }
  const shape = new R.Capsule(actorSpec.halfHeight, actorSpec.radius)
  const active = () => { if (destroyed) throw new Error('collision world disposed') }
  async function createWorldLease({spawn, worldId = 'unscoped-instance'} = {}) {
    active()
    nonEmpty(worldId, 'world id')
    if (!spawn || ![spawn.x, spawn.y, spawn.z].every(finite)) throw new TypeError('a finite approved spawn is required')
    const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + actorSpec.height / 2, spawn.z))
    const capsule = world.createCollider(new R.ColliderDesc(shape).setCollisionGroups(ACTOR_GROUPS).setSolverGroups(ACTOR_GROUPS), body)
    const controller = createController(world, actorSpec.controller)
    actorColliders.add(capsule.handle)
    let disposed = false
    const withoutActors = collider => !actorColliders.has(collider.handle)
    const lease = {
      world, body, capsule, controller, shape, kinds, sources,
      computeMovement(delta) {
        if (disposed || destroyed) throw new Error('world lease disposed')
        vector([delta?.x, delta?.y, delta?.z], 3, 'movement')
        controller.computeColliderMovement(capsule, delta, undefined, ACTOR_GROUPS, withoutActors)
        const value = controller.computedMovement()
        return {x: value.x, y: value.y, z: value.z}
      },
      applyMovement(movement) {
        if (disposed || destroyed) throw new Error('world lease disposed')
        const at = body.translation(), next = {x: at.x + movement.x, y: at.y + movement.y, z: at.z + movement.z}
        body.setNextKinematicTranslation(next)
        return next
      },
      step() {
        if (disposed || destroyed) throw new Error('world lease disposed')
        world.step()
      },
      dispose() {
        if (disposed) return
        disposed = true
        leases.delete(lease)
        actorColliders.delete(capsule.handle)
        if (!destroyed) {
          world.removeCharacterController(controller)
          world.removeRigidBody(body)
        }
      },
    }
    leases.add(lease)
    return lease
  }
  return {
    world, kinds, sources, colliders,
    createWorldLease,
    createPlayer: createWorldLease,
    get worldId() { return pack.source.manifestSha256 },
    withinBounds(x, z) {
      const fallback = pack.manifest.region ? {kind: 'region', local: pack.manifest.region.local} : null
      return insideBounds(pack.bounds ?? fallback, x, z)
    },
    waterAt(x, z) {
      const tileX = Math.floor(x / 256) * 256, tileZ = Math.floor(z / 256) * 256
      const tile = waterTiles.get(`${tileX},${tileZ}`)
      if (!tile) return null
      const column = Math.round((x - tileX) / 4), row = Math.round((z - tileZ) / 4)
      if (column < 0 || column > 64 || row < 0 || row > 64) return null
      const at = row * 65 + column, raw = tile.water[at]
      return raw !== -32768 && raw - tile.terrain[at] > 5 ? raw / 10 : null
    },
    exportColliders() {
      return colliders.map(collider => describeCollider(collider, kinds.get(collider.handle), sources.get(collider.handle)))
    },
    castSample(sample) {
      active()
      const origin = vector(sample.origin, 3, 'ray origin'), direction = vector(sample.direction, 3, 'ray direction')
      const ray = new R.Ray({x: origin[0], y: origin[1], z: origin[2]}, {x: direction[0], y: direction[1], z: direction[2]})
      const hit = world.castRayAndGetNormal(ray, sample.maxToi, sample.solid ?? false, undefined, ACTOR_GROUPS, undefined, undefined, collider => {
        if (actorColliders.has(collider.handle)) return false
        if (Number.isSafeInteger(sample.colliderIndex)) return collider === colliders[sample.colliderIndex]
        return !sample.kind || kinds.get(collider.handle) === sample.kind
      })
      if (!hit) return null
      return {
        timeOfImpact: hit.timeOfImpact,
        kind: kinds.get(hit.collider.handle), source: sources.get(hit.collider.handle),
        normal: [hit.normal.x, hit.normal.y, hit.normal.z],
        point: [origin[0] + direction[0] * hit.timeOfImpact, origin[1] + direction[1] * hit.timeOfImpact, origin[2] + direction[2] * hit.timeOfImpact],
      }
    },
    stats() {
      const types = {}, colliderKinds = {}
      for (const spec of pack.colliders) {
        types[spec.type] = (types[spec.type] ?? 0) + 1
        colliderKinds[spec.kind] = (colliderKinds[spec.kind] ?? 0) + 1
      }
      return {
        colliders: colliders.length, types, kinds: colliderKinds,
        triangles: pack.colliders.reduce((total, spec) => total + (spec.indices ? decodeTypedArray(spec.indices, Uint32Array).length / 3 : 0), 0),
        waterTiles: waterTiles.size, actorCount: actorColliders.size,
        coverage: pack.coverage, manifestSha256: pack.source.manifestSha256,
      }
    },
    dispose() {
      if (destroyed) return
      for (const lease of [...leases]) lease.dispose()
      destroyed = true
      world.free()
    },
  }
}
