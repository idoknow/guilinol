import type R from '@dimforge/rapier3d-compat'

export type TrimeshData = {
  vertices: Float32Array
  indices: Uint32Array
  flags?: number
}

export type TrimeshDiag = {
  label: string
  verts: number
  tris: number
  droppedTris: number
  fallbackNoFix: boolean
}

export function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

export function isFiniteVec3(x: number, y: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
}

export function sanitizeTrimesh(
  vertices: Float32Array,
  rawIndices: Uint32Array | readonly number[],
): { vertices: Float32Array; indices: Uint32Array; droppedTris: number } | null {
  const vertexCount = Math.floor(vertices.length / 3)
  if (vertexCount < 3 || rawIndices.length < 3) return null

  let nonFiniteVert = false
  for (let i = 0; i < vertexCount * 3; i++) {
    if (!Number.isFinite(vertices[i])) {
      nonFiniteVert = true
      break
    }
  }

  let needsFilter = false
  const triCount = Math.floor(rawIndices.length / 3)
  if (nonFiniteVert) {
    needsFilter = true
  } else {
    for (let t = 0; t < triCount; t++) {
      const a = rawIndices[t * 3]
      const b = rawIndices[t * 3 + 1]
      const c = rawIndices[t * 3 + 2]
      if (
        !Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(c) ||
        a < 0 || b < 0 || c < 0 ||
        a >= vertexCount || b >= vertexCount || c >= vertexCount ||
        a === b || b === c || c === a
      ) {
        needsFilter = true
        break
      }
      const ax = vertices[a * 3], ay = vertices[a * 3 + 1], az = vertices[a * 3 + 2]
      const bx = vertices[b * 3], by = vertices[b * 3 + 1], bz = vertices[b * 3 + 2]
      const cx = vertices[c * 3], cy = vertices[c * 3 + 1], cz = vertices[c * 3 + 2]
      if (
        (ax === bx && ay === by && az === bz) ||
        (bx === cx && by === cy && bz === cz) ||
        (cx === ax && cy === ay && cz === az)
      ) {
        needsFilter = true
        break
      }
    }
  }

  if (!needsFilter) {
    const cleanIndices = rawIndices instanceof Uint32Array
      ? (rawIndices.length === triCount * 3 ? rawIndices : rawIndices.subarray(0, triCount * 3))
      : Uint32Array.from(rawIndices.slice(0, triCount * 3))
    const cleanVertices = vertices.length === vertexCount * 3 ? vertices : vertices.subarray(0, vertexCount * 3)
    return { vertices: cleanVertices, indices: cleanIndices, droppedTris: 0 }
  }

  const kept: number[] = []
  let droppedTris = 0
  for (let t = 0; t < triCount; t++) {
    const a = rawIndices[t * 3]
    const b = rawIndices[t * 3 + 1]
    const c = rawIndices[t * 3 + 2]
    if (
      !Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(c) ||
      a < 0 || b < 0 || c < 0 ||
      a >= vertexCount || b >= vertexCount || c >= vertexCount ||
      a === b || b === c || c === a
    ) {
      droppedTris++
      continue
    }
    const ax = vertices[a * 3], ay = vertices[a * 3 + 1], az = vertices[a * 3 + 2]
    const bx = vertices[b * 3], by = vertices[b * 3 + 1], bz = vertices[b * 3 + 2]
    const cx = vertices[c * 3], cy = vertices[c * 3 + 1], cz = vertices[c * 3 + 2]
    if (
      !isFiniteVec3(ax, ay, az) ||
      !isFiniteVec3(bx, by, bz) ||
      !isFiniteVec3(cx, cy, cz) ||
      (ax === bx && ay === by && az === bz) ||
      (bx === cx && by === cy && bz === cz) ||
      (cx === ax && cy === ay && cz === az)
    ) {
      droppedTris++
      continue
    }
    kept.push(a, b, c)
  }

  if (!kept.length) return null

  // Parry's TriMesh AABB scans the full vertex array, so scrub any unreferenced NaN/Inf vertices.
  let cleanVertices = vertices.length === vertexCount * 3 ? vertices : vertices.subarray(0, vertexCount * 3)
  if (nonFiniteVert) {
    cleanVertices = new Float32Array(cleanVertices)
    for (let i = 0; i < cleanVertices.length; i++) {
      if (!Number.isFinite(cleanVertices[i])) cleanVertices[i] = 0
    }
  }
  return { vertices: cleanVertices, indices: Uint32Array.from(kept), droppedTris }
}

type RapierLike = {
  ColliderDesc: {
    trimesh: (vertices: Float32Array, indices: Uint32Array, flags?: number) => R.ColliderDesc
    heightfield?: (
      nrows: number,
      ncols: number,
      heights: Float32Array,
      scale: { x: number; y: number; z: number },
      flags?: number,
    ) => R.ColliderDesc
  }
  TriMeshFlags: {
    FIX_INTERNAL_EDGES: number
  }
  HeightFieldFlags?: {
    FIX_INTERNAL_EDGES: number
  }
}

type WorldLike = {
  createCollider: (desc: R.ColliderDesc) => R.Collider
  step: () => void
}

export type HeightfieldDiag = {
  label: string
  cells: number
  fallbackNoFix: boolean
}

const WASM_TRAP_MESSAGE_RE =
  /\bunreachable\b|recursive use of an object|unsafe aliasing|memory access out of bounds|wasm trap|null pointer passed to rust/i

export function isRapierWasmTrap(error: unknown): boolean {
  if (typeof WebAssembly !== 'undefined' && error instanceof WebAssembly.RuntimeError) return true
  if (error instanceof Error) {
    if (error.name === 'RuntimeError') return true
    if (WASM_TRAP_MESSAGE_RE.test(error.message)) return true
  }
  if (typeof error === 'string') return WASM_TRAP_MESSAGE_RE.test(error)
  return false
}

export interface RapierHealthGuard {
  readonly poisoned: boolean
  readonly poisonCount: number
  readonly consecutiveStepFailures: number
  readonly lastContext: string
  readonly lastError: unknown
  readonly inStep: boolean
  markPoisoned(context: string, error: unknown): boolean
  noteStepSuccess(): void
  noteStepFailure(context: string, error: unknown, probeHealth?: () => boolean): boolean
  enterStep(): void
  leaveStep(): void
  reset(): void
}

export function createRapierHealthGuard(
  onPoison?: (context: string, error: unknown, poisonCount: number) => void,
): RapierHealthGuard {
  let poisoned = false
  let poisonCount = 0
  let consecutiveStepFailures = 0
  let lastContext = ''
  let lastError: unknown = null
  let stepDepth = 0
  const markPoisoned = (context: string, error: unknown) => {
    if (poisoned) return false
    poisoned = true
    poisonCount++
    lastContext = context
    lastError = error
    onPoison?.(context, error, poisonCount)
    return true
  }
  return {
    get poisoned() { return poisoned },
    get poisonCount() { return poisonCount },
    get consecutiveStepFailures() { return consecutiveStepFailures },
    get lastContext() { return lastContext },
    get lastError() { return lastError },
    get inStep() { return stepDepth > 0 },
    markPoisoned,
    noteStepSuccess() {
      consecutiveStepFailures = 0
    },
    noteStepFailure(context: string, error: unknown, probeHealth?: () => boolean) {
      consecutiveStepFailures++
      const alive = probeHealth ? probeHealth() : false
      if (!alive || consecutiveStepFailures >= 2) {
        markPoisoned(context, error)
        return true
      }
      return false
    },
    enterStep() { stepDepth++ },
    leaveStep() { stepDepth = Math.max(0, stepDepth - 1) },
    reset() {
      poisoned = false
      consecutiveStepFailures = 0
      stepDepth = 0
    },
  }
}

export interface RapierRecoveryOptions<TWorld> {
  resetWasm: () => boolean | void
  initWasm: () => Promise<void>
  rebuildWorld: (trustedPose: { x: number; y: number; z: number }) => TWorld
  resyncWorld?: (world: TWorld, trustedPose: { x: number; y: number; z: number }) => void
  maxRecoveriesInWindow?: number
  windowMs?: number
  now?: () => number
  onPoison?: (context: string, error: unknown, poisonCount: number) => void
  onRecovered?: (world: TWorld, recoveryCount: number, trustedPose: { x: number; y: number; z: number }) => void
  onRecoveryFailed?: (context: string, error: unknown) => void
  onExhausted?: (context: string, error: unknown) => void
}

export interface RapierRecoveryController<TWorld> {
  readonly guard: RapierHealthGuard
  readonly recoveryCount: number
  readonly recovering: boolean
  readonly noFixLabels: ReadonlySet<string>
  readonly quarantinedLabels: ReadonlySet<string>
  quarantineLabel(label: string): void
  noteLabelTrap(label: string, hadFixInternalEdges: boolean): 'strip-fix' | 'quarantine'
  shouldSkipLabel(label: string): boolean
  shouldStripFixInternalEdges(label: string): boolean
  recover(context: string, trustedPose: { x: number; y: number; z: number }): Promise<TWorld | null>
}

export function createRapierRecoveryController<TWorld>(
  options: RapierRecoveryOptions<TWorld>,
): RapierRecoveryController<TWorld> {
  const maxRecoveries = options.maxRecoveriesInWindow ?? 5
  const windowMs = options.windowMs ?? 30_000
  const nowFn = options.now ?? (() => Date.now())
  const guard = createRapierHealthGuard(options.onPoison)
  const noFixLabels = new Set<string>()
  const quarantinedLabels = new Set<string>()
  const recentRecoveries: number[] = []
  let recoveryCount = 0
  let inFlight: Promise<TWorld | null> | null = null

  return {
    guard,
    get recoveryCount() { return recoveryCount },
    get recovering() { return inFlight !== null },
    noFixLabels,
    quarantinedLabels,
    quarantineLabel(label: string) {
      quarantinedLabels.add(label)
    },
    noteLabelTrap(label: string, hadFixInternalEdges: boolean) {
      if (hadFixInternalEdges && !noFixLabels.has(label)) {
        noFixLabels.add(label)
        return 'strip-fix'
      }
      quarantinedLabels.add(label)
      return 'quarantine'
    },
    shouldSkipLabel(label: string) {
      return quarantinedLabels.has(label)
    },
    shouldStripFixInternalEdges(label: string) {
      return noFixLabels.has(label)
    },
    recover(context: string, trustedPose: { x: number; y: number; z: number }): Promise<TWorld | null> {
      if (inFlight) return inFlight
      const now = nowFn()
      while (recentRecoveries.length && now - recentRecoveries[0] > windowMs) recentRecoveries.shift()
      if (recentRecoveries.length >= maxRecoveries) {
        const err = new Error(`Rapier recovery rate limit exceeded (${maxRecoveries} in ${windowMs}ms)`)
        options.onRecoveryFailed?.(context, err)
        options.onExhausted?.(context, err)
        return Promise.resolve(null)
      }
      recentRecoveries.push(now)
      const poseCopy = { x: trustedPose.x, y: trustedPose.y, z: trustedPose.z }
      inFlight = (async () => {
        try {
          options.resetWasm()
          await options.initWasm()
          const nextWorld = options.rebuildWorld(poseCopy)
          guard.reset()
          recoveryCount++
          options.resyncWorld?.(nextWorld, poseCopy)
          options.onRecovered?.(nextWorld, recoveryCount, poseCopy)
          return nextWorld
        } catch (error) {
          options.onRecoveryFailed?.(context, error)
          options.onExhausted?.(context, error)
          return null
        } finally {
          inFlight = null
        }
      })()
      return inFlight
    },
  }
}

export function createSafeHeightfieldCollider(
  world: WorldLike,
  rapier: RapierLike,
  cells: number,
  heights: Float32Array,
  scale: { x: number; y: number; z: number },
  options: {
    flags?: number
    translate?: readonly [number, number, number]
    label: string
    guard?: RapierHealthGuard
    /** Optional health probe (e.g. body.translation()); if provided and returns true, the World is still alive and is NOT marked poisoned. */
    probeHealth?: () => boolean
    onFallback?: (diag: HeightfieldDiag, error: unknown) => void
    onFailure?: (diag: HeightfieldDiag, error: unknown) => void
  },
): R.Collider | null {
  if (options.guard?.poisoned) return null
  if (!Number.isInteger(cells) || cells < 1 || heights.length !== (cells + 1) * (cells + 1)) return null
  if (!isPositiveFinite(scale.x) || !isPositiveFinite(scale.y) || !isPositiveFinite(scale.z)) return null
  if (options.translate && !isFiniteVec3(options.translate[0], options.translate[1], options.translate[2])) {
    return null
  }
  if (typeof rapier.ColliderDesc.heightfield !== 'function') return null

  let cleanHeights = heights
  for (let i = 0; i < heights.length; i++) {
    if (!Number.isFinite(heights[i])) {
      if (cleanHeights === heights) cleanHeights = new Float32Array(heights)
      cleanHeights[i] = 0
    }
  }

  const build = (flags: number | undefined) => {
    const desc = flags !== undefined
      ? rapier.ColliderDesc.heightfield!(cells, cells, cleanHeights, scale, flags)
      : rapier.ColliderDesc.heightfield!(cells, cells, cleanHeights, scale)
    if (options.translate) {
      desc.setTranslation(options.translate[0], options.translate[1], options.translate[2])
    }
    return world.createCollider(desc)
  }

  const baseDiag: HeightfieldDiag = { label: options.label, cells, fallbackNoFix: false }
  try {
    return build(options.flags)
  } catch (firstError) {
    if (isRapierWasmTrap(firstError)) {
      // Never retry without FIX_INTERNAL_EDGES on a WASM trap (avoids leaking a second allocation).
      // Probe World health before declaring lockup: a single construction trap often leaves the World alive.
      if (options.guard) {
        const alive = options.probeHealth ? options.probeHealth() : false
        if (!alive) {
          options.guard.markPoisoned(options.label, firstError)
        }
      }
      options.onFailure?.(baseDiag, firstError)
      return null
    }
    const fixBit = rapier.HeightFieldFlags?.FIX_INTERNAL_EDGES ?? 0
    const hadFix = fixBit !== 0 && options.flags !== undefined && (options.flags & fixBit) !== 0
    if (hadFix) {
      const reducedFlags = options.flags! & ~fixBit
      const retryDiag: HeightfieldDiag = { ...baseDiag, fallbackNoFix: true }
      options.onFallback?.(retryDiag, firstError)
      try {
        return build(reducedFlags || undefined)
      } catch (secondError) {
        if (options.guard && isRapierWasmTrap(secondError)) {
          const alive = options.probeHealth ? options.probeHealth() : false
          if (!alive) options.guard.markPoisoned(options.label, secondError)
        }
        options.onFailure?.(retryDiag, secondError)
        return null
      }
    }
    options.onFailure?.(baseDiag, firstError)
    return null
  }
}

export function createSafeTrimeshCollider(
  world: WorldLike,
  rapier: RapierLike,
  vertices: Float32Array,
  rawIndices: Uint32Array | readonly number[],
  options: {
    flags?: number
    translate?: readonly [number, number, number]
    label: string
    guard?: RapierHealthGuard
    /** Optional health probe (e.g. body.translation()); if provided and returns true, the World is still alive and is NOT marked poisoned. */
    probeHealth?: () => boolean
    onFallback?: (diag: TrimeshDiag, error: unknown) => void
    onFailure?: (diag: TrimeshDiag, error: unknown) => void
  },
): R.Collider | null {
  if (options.guard?.poisoned) return null
  if (options.translate && !isFiniteVec3(options.translate[0], options.translate[1], options.translate[2])) {
    return null
  }
  const clean = sanitizeTrimesh(vertices, rawIndices)
  if (!clean) return null

  const build = (flags: number | undefined) => {
    const desc = flags !== undefined
      ? rapier.ColliderDesc.trimesh(clean.vertices, clean.indices, flags)
      : rapier.ColliderDesc.trimesh(clean.vertices, clean.indices)
    if (options.translate) {
      desc.setTranslation(options.translate[0], options.translate[1], options.translate[2])
    }
    return world.createCollider(desc)
  }

  const baseDiag: TrimeshDiag = {
    label: options.label,
    verts: clean.vertices.length / 3,
    tris: clean.indices.length / 3,
    droppedTris: clean.droppedTris,
    fallbackNoFix: false,
  }

  try {
    return build(options.flags)
  } catch (firstError) {
    if (isRapierWasmTrap(firstError)) {
      // Never retry without FIX_INTERNAL_EDGES on a WASM trap (avoids leaking a second allocation).
      // Probe World health before declaring lockup: a single construction trap often leaves the World alive.
      if (options.guard) {
        const alive = options.probeHealth ? options.probeHealth() : false
        if (!alive) {
          options.guard.markPoisoned(options.label, firstError)
        }
      }
      options.onFailure?.(baseDiag, firstError)
      return null
    }
    const fixBit = rapier.TriMeshFlags.FIX_INTERNAL_EDGES
    const hadFix = options.flags !== undefined && (options.flags & fixBit) !== 0
    if (hadFix) {
      const reducedFlags = options.flags! & ~fixBit
      const retryDiag: TrimeshDiag = { ...baseDiag, fallbackNoFix: true }
      options.onFallback?.(retryDiag, firstError)
      try {
        return build(reducedFlags || undefined)
      } catch (secondError) {
        if (options.guard && isRapierWasmTrap(secondError)) {
          const alive = options.probeHealth ? options.probeHealth() : false
          if (!alive) options.guard.markPoisoned(options.label, secondError)
        }
        options.onFailure?.(retryDiag, secondError)
        return null
      }
    }
    options.onFailure?.(baseDiag, firstError)
    return null
  }
}

export function safeWorldStep(
  world: Pick<WorldLike, 'step'>,
  body: Pick<R.RigidBody, 'translation' | 'setTranslation' | 'setNextKinematicTranslation'> | undefined,
  fallbackPose: { x: number; y: number; z: number },
  context: string,
  onFailure?: (context: string, error: unknown) => void,
  guard?: RapierHealthGuard,
): boolean {
  if (guard?.poisoned || guard?.inStep) return false
  if (body) {
    try {
      const pos = body.translation()
      if (!isFiniteVec3(pos.x, pos.y, pos.z)) {
        body.setTranslation(fallbackPose, true)
        body.setNextKinematicTranslation(fallbackPose)
      } else {
        fallbackPose.x = pos.x
        fallbackPose.y = pos.y
        fallbackPose.z = pos.z
      }
    } catch (error) {
      if (guard && isRapierWasmTrap(error)) {
        guard.markPoisoned(`${context}:pose`, error)
        onFailure?.(context, error)
        return false
      }
      // Ignore non-trap pose read failure; step guard below handles any WASM trap.
    }
  }
  guard?.enterStep()
  try {
    world.step()
    guard?.noteStepSuccess()
    return true
  } catch (error) {
    if (guard && isRapierWasmTrap(error)) {
      const probeAlive = () => {
        if (!body) return false
        try {
          const pos = body.translation()
          return isFiniteVec3(pos.x, pos.y, pos.z)
        } catch {
          return false
        }
      }
      guard.noteStepFailure(context, error, probeAlive)
    }
    onFailure?.(context, error)
    return false
  } finally {
    guard?.leaveStep()
  }
}
