/**
 * Shared e-bike v1 unlock & v2 lifecycle extension hook.
 *
 * v1 handles immediate wallet-backed unlocking (¥2 upfront in solo mode,
 * explicit tour-mode fallback when solo wallet is inactive). Future v2 can
 * plug in mobile QR scan animation and parking-box return verification via
 * `registerSharedEbikeUnlockHooks` without rewriting vehicle physics.
 */

import {EBIKE_SHARED_MAX_KMH} from './tuning'

export type SharedEbikeUnlockPhase =
  | 'idle'
  | 'unlocking'
  | 'active'
  | 'returning'
  | 'insufficient_funds'
  | 'blocked'

export interface SharedEbikeUnlockRequest {
  bikeId: string
  sessionKey: string
  soloEnabled: boolean
  alreadyUnlocked: boolean
  feeYuan?: number
  damaged?: boolean
}

export type SharedEbikeUnlockCode =
  | 'OK'
  | 'ALREADY_UNLOCKED'
  | 'INSUFFICIENT_FUNDS'
  | 'TOUR_FREE_FALLBACK'
  | 'IN_PROGRESS'
  | 'BLOCKED'
  | 'DAMAGED'

export interface SharedEbikeUnlockDecision {
  ok: boolean
  code: SharedEbikeUnlockCode
  charged: number
  balanceAfter: number | null
  feeYuan: number
  deficitYuan?: number
  message: string
  phase: SharedEbikeUnlockPhase
}

export interface SharedEbikeReturnRequest {
  bikeId: string
  sessionKey: string
  soloEnabled: boolean
  inParkingZone?: boolean
}

export interface SharedEbikeReturnDecision {
  ok: boolean
  phase: SharedEbikeUnlockPhase
  message?: string
}

export type SharedEbikeUnlockBackend = (req: {
  sessionKey: string
  feeYuan?: number
}) => {
  ok: boolean
  code: 'OK' | 'IDEMPOTENT_REPLAY' | 'INSUFFICIENT_FUNDS' | 'FAILED'
  charged: number
  balanceAfter: number
  feeYuan: number
  deficitYuan: number
  message: string
}

export interface SharedEbikeUnlockHooks {
  /** Override/extend unlock flow (e.g. v2 phone QR scan modal/timer). */
  beforeUnlock?: (req: SharedEbikeUnlockRequest) => SharedEbikeUnlockDecision | null
  /** Override/extend return verification (e.g. v2 designated parking bay check). */
  onReturn?: (req: SharedEbikeReturnRequest) => SharedEbikeReturnDecision | null
}

export const SHARED_EBIKE_V1_DEFAULT_FEE_YUAN = 2
/** Horizontal distance (m) beyond which the player counts as away from their unlocked shared e-bike. */
export const SHARED_EBIKE_OCCUPANCY_AWAY_RADIUS_M = 15
/** Continuous seconds spent beyond `SHARED_EBIKE_OCCUPANCY_AWAY_RADIUS_M` before occupancy is released. */
export const SHARED_EBIKE_OCCUPANCY_AWAY_GRACE_SEC = 30
/** Continuous seconds spent off-bike (even nearby) before occupancy is automatically released. */
export const SHARED_EBIKE_OCCUPANCY_IDLE_TIMEOUT_SEC = 180

export interface SharedEbikeOccupancyConfig {
  awayRadiusM: number
  awayGraceSec: number
  idleTimeoutSec: number
}

export const DEFAULT_SHARED_EBIKE_OCCUPANCY_CONFIG: Readonly<SharedEbikeOccupancyConfig> = {
  awayRadiusM: SHARED_EBIKE_OCCUPANCY_AWAY_RADIUS_M,
  awayGraceSec: SHARED_EBIKE_OCCUPANCY_AWAY_GRACE_SEC,
  idleTimeoutSec: SHARED_EBIKE_OCCUPANCY_IDLE_TIMEOUT_SEC,
}

export interface SharedEbikeOccupancyTarget {
  userData: Record<string, unknown>
}

export interface SharedEbikeOccupancySession<T extends SharedEbikeOccupancyTarget = SharedEbikeOccupancyTarget> {
  sessionKey: string
  bikeId: string
  target: T | null
  decorId?: string
  mounted: boolean
  awayElapsedSec: number
  dismountedElapsedSec: number
}

export type SharedEbikeReleaseReason =
  | 'switch_vehicle'
  | 'away_timeout'
  | 'idle_timeout'
  | 'damaged'
  | 'taken_by_peer'
  | 'forced_reset'
  | 'invalid_target'

export interface SharedEbikeOccupancyStepInput {
  dt: number
  mounted: boolean
  distanceM: number
  takenByPeer?: boolean
  soloEnabled: boolean
}

export interface SharedEbikeOccupancyStepResult {
  released: boolean
  reason: SharedEbikeReleaseReason | null
}

export interface SharedEbikeOccupancyController<T extends SharedEbikeOccupancyTarget = SharedEbikeOccupancyTarget> {
  getSession(): Readonly<SharedEbikeOccupancySession<T>> | null
  matches(target: T | null | undefined): boolean
  claim(params: {sessionKey: string; bikeId: string; target: T; decorId?: string; soloEnabled: boolean}): void
  rebindTarget(target: T): void
  markMounted(target?: T): void
  markDismounted(target?: T): void
  touchTarget(target?: T): void
  release(soloEnabled: boolean, reason: SharedEbikeReleaseReason): boolean
  step(input: SharedEbikeOccupancyStepInput): SharedEbikeOccupancyStepResult
}

/**
 * Tracks single-bike occupancy for a paid shared e-bike session.
 *
 * Occupancy survives dismounting, kickstand tip-overs, non-fatal crashes, and pickup
 * mesh<->marker conversions, and is only released when:
 *  - the player switches to another vehicle (`claim` with a new sessionKey or explicit `release`),
 *  - the player stays beyond `awayRadiusM` continuously for `awayGraceSec`,
 *  - the player remains off-bike continuously for `idleTimeoutSec`,
 *  - the bike is damaged, taken by a multiplayer peer, or force-reset (leaving walk mode).
 */
export function createSharedEbikeOccupancy<T extends SharedEbikeOccupancyTarget = SharedEbikeOccupancyTarget>(
  options?: Partial<SharedEbikeOccupancyConfig>,
): SharedEbikeOccupancyController<T> {
  const cfg: SharedEbikeOccupancyConfig = {
    ...DEFAULT_SHARED_EBIKE_OCCUPANCY_CONFIG,
    ...options,
  }
  let session: SharedEbikeOccupancySession<T> | null = null

  function matches(target: T | null | undefined): boolean {
    if (!target || !session) return false
    return (
      session.target === target ||
      (typeof target.userData.sharedUnlockSession === 'string' &&
        target.userData.sharedUnlockSession === session.sessionKey)
    )
  }

  function release(soloEnabled: boolean, _reason: SharedEbikeReleaseReason): boolean {
    if (!session) return false
    const prev = session
    session = null
    if (prev.target?.userData) delete prev.target.userData.sharedUnlockSession
    requestSharedEbikeReturn({
      bikeId: prev.bikeId,
      sessionKey: prev.sessionKey,
      soloEnabled,
    })
    return true
  }

  function claim(params: {sessionKey: string; bikeId: string; target: T; decorId?: string; soloEnabled: boolean}): void {
    if (session && session.sessionKey !== params.sessionKey) {
      release(params.soloEnabled, 'switch_vehicle')
    }
    params.target.userData.sharedUnlockSession = params.sessionKey
    session = {
      sessionKey: params.sessionKey,
      bikeId: params.bikeId,
      target: params.target,
      decorId: params.decorId,
      mounted: true,
      awayElapsedSec: 0,
      dismountedElapsedSec: 0,
    }
  }

  function rebindTarget(target: T): void {
    if (!session) return
    if (session.target === target || target.userData.sharedUnlockSession === session.sessionKey) {
      session.target = target
      target.userData.sharedUnlockSession = session.sessionKey
    }
  }

  function markMounted(target?: T): void {
    if (!session) return
    if (target) {
      session.target = target
      target.userData.sharedUnlockSession = session.sessionKey
    }
    session.mounted = true
    session.awayElapsedSec = 0
    session.dismountedElapsedSec = 0
  }

  function markDismounted(target?: T): void {
    if (!session) return
    if (target && !matches(target)) return
    if (target) {
      session.target = target
      target.userData.sharedUnlockSession = session.sessionKey
    }
    session.mounted = false
    session.awayElapsedSec = 0
    session.dismountedElapsedSec = 0
  }

  function touchTarget(target?: T): void {
    if (!session) return
    if (target && !matches(target)) return
    session.awayElapsedSec = 0
    session.dismountedElapsedSec = 0
  }

  function step(input: SharedEbikeOccupancyStepInput): SharedEbikeOccupancyStepResult {
    if (!session) return {released: false, reason: null}
    if (input.mounted) {
      session.mounted = true
      session.awayElapsedSec = 0
      session.dismountedElapsedSec = 0
      return {released: false, reason: null}
    }
    session.mounted = false
    if (input.takenByPeer) {
      release(input.soloEnabled, 'taken_by_peer')
      return {released: true, reason: 'taken_by_peer'}
    }
    if (!Number.isFinite(input.distanceM)) {
      release(input.soloEnabled, 'invalid_target')
      return {released: true, reason: 'invalid_target'}
    }
    const cdt = Number.isFinite(input.dt) ? Math.min(0.12, Math.max(0, input.dt)) : 0
    session.dismountedElapsedSec += cdt
    if (input.distanceM > cfg.awayRadiusM) {
      session.awayElapsedSec += cdt
    } else {
      session.awayElapsedSec = 0
    }
    if (session.awayElapsedSec + 1e-6 >= cfg.awayGraceSec) {
      release(input.soloEnabled, 'away_timeout')
      return {released: true, reason: 'away_timeout'}
    }
    if (session.dismountedElapsedSec + 1e-6 >= cfg.idleTimeoutSec) {
      release(input.soloEnabled, 'idle_timeout')
      return {released: true, reason: 'idle_timeout'}
    }
    return {released: false, reason: null}
  }

  return {
    getSession: () => session,
    matches,
    claim,
    rebindTarget,
    markMounted,
    markDismounted,
    touchTarget,
    release,
    step,
  }
}

let customHooks: SharedEbikeUnlockHooks = {}

/**
 * Registers v2 UI/flow hooks (phone scan, parking-box return) cleanly while
 * keeping v1 atomic billing + riding physics intact.
 */
export function registerSharedEbikeUnlockHooks(hooks: SharedEbikeUnlockHooks): void {
  customHooks = {...customHooks, ...hooks}
}

export function resetSharedEbikeUnlockHooks(): void {
  customHooks = {}
}

/**
 * Resolves whether mounting a shared e-bike is permitted and performs the
 * atomic v1 unlock fee settlement when riding in solo economy mode.
 */
export function requestSharedEbikeUnlock(
  req: SharedEbikeUnlockRequest,
  chargeSoloUnlock?: SharedEbikeUnlockBackend,
): SharedEbikeUnlockDecision {
  const feeYuan = Math.max(0, Math.round(req.feeYuan ?? SHARED_EBIKE_V1_DEFAULT_FEE_YUAN))

  // Hard lockout before any custom hook or tour-mode fallback: a damaged shared e-bike can never be unlocked again.
  if (req.damaged) {
    return {
      ok: false,
      code: 'DAMAGED',
      charged: 0,
      balanceAfter: null,
      feeYuan: 0,
      message: '该共享电动车已摔坏，无法再次解锁骑行',
      phase: 'blocked',
    }
  }

  if (customHooks.beforeUnlock) {
    const hooked = customHooks.beforeUnlock(req)
    if (hooked) return hooked
  }

  if (req.alreadyUnlocked) {
    return {
      ok: true,
      code: 'ALREADY_UNLOCKED',
      charged: 0,
      balanceAfter: null,
      feeYuan,
      message: '',
      phase: 'active',
    }
  }

  if (!req.soloEnabled || !chargeSoloUnlock) {
    return {
      ok: true,
      code: 'TOUR_FREE_FALLBACK',
      charged: 0,
      balanceAfter: null,
      feeYuan: 0,
      message: '',
      phase: 'active',
    }
  }

  const res = chargeSoloUnlock({sessionKey: req.sessionKey, feeYuan})
  if (!res.ok) {
    return {
      ok: false,
      code: res.code === 'INSUFFICIENT_FUNDS' ? 'INSUFFICIENT_FUNDS' : 'BLOCKED',
      charged: 0,
      balanceAfter: res.balanceAfter,
      feeYuan: res.feeYuan,
      deficitYuan: res.deficitYuan,
      message: res.message,
      phase: res.code === 'INSUFFICIENT_FUNDS' ? 'insufficient_funds' : 'blocked',
    }
  }

  return {
    ok: true,
    code: res.code === 'IDEMPOTENT_REPLAY' ? 'ALREADY_UNLOCKED' : 'OK',
    charged: res.charged,
    balanceAfter: res.balanceAfter,
    feeYuan: res.feeYuan,
    message: res.charged > 0 ? `已扣 ¥${res.charged} 解锁共享电动车（限速 ${EBIKE_SHARED_MAX_KMH} km/h · 单档 · 禁翘头）` : '',
    phase: 'active',
  }
}

/**
 * v2 hook placeholder invoked when the player ends a shared bike session.
 */
export function requestSharedEbikeReturn(req: SharedEbikeReturnRequest): SharedEbikeReturnDecision {
  if (customHooks.onReturn) {
    const hooked = customHooks.onReturn(req)
    if (hooked) return hooked
  }
  return {
    ok: true,
    phase: 'idle',
  }
}
