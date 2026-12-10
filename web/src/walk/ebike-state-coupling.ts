/**
 * Deterministic cross-module state-coupling rules between two-wheel crash/standup/pickup flow
 * and operational states (hazard flashers, headlight mode).
 *
 * E-bikes and bicycles have no P-gear lock or side kickstand: they start ready to ride on mount,
 * stand upright cleanly on dismount (`roll = 0`), and keep hazard flashers while downed after a crash
 * until picked upright.
 */

export type TwoWheelHeadlightMode = 'off' | 'low' | 'high'
export type TwoWheelVehicleKind = 'bike' | 'bicycle'

export const KICKSTAND_REST_ROLL_RAD = 0
export const PARK_ENGAGE_MAX_SPEED_MS = 1.25
export const NIGHT_AUTO_HEADLIGHT_THRESHOLD = 0.45

export interface TwoWheelOperationalState {
  parkLocked: boolean
  kickstandDown: boolean
  hazard: boolean
  headlight: TwoWheelHeadlightMode
  headlightManual: boolean
}

export function createInitialTwoWheelOpState(): TwoWheelOperationalState {
  return {
    parkLocked: false,
    kickstandDown: false,
    hazard: false,
    headlight: 'off',
    headlightManual: false,
  }
}

export type TwoWheelLifecycleEvent =
  | {type: 'mount'; kind: TwoWheelVehicleKind; verifyMode: boolean; nightLevel: number; parkStart?: boolean; shared?: boolean}
  | {type: 'dismount'; kind: TwoWheelVehicleKind; shared?: boolean}
  | {type: 'crash'; kind: TwoWheelVehicleKind}
  | {type: 'standup'; kind: TwoWheelVehicleKind}
  | {type: 'pickup_start'; kind: TwoWheelVehicleKind}
  | {type: 'pickup_complete'; kind: TwoWheelVehicleKind; shared?: boolean}
  | {type: 'cycle_headlight'; kind: TwoWheelVehicleKind; crashLocked: boolean; shared?: boolean}
  | {type: 'set_headlight'; kind: TwoWheelVehicleKind; mode: TwoWheelHeadlightMode; manual?: boolean; shared?: boolean}
  | {type: 'night_sync'; kind: TwoWheelVehicleKind; nightLevel: number; crashLocked: boolean}

export interface TwoWheelTransitionResult {
  state: TwoWheelOperationalState
  changed: boolean
  rejectedReason?: 'speed_too_high' | 'crash_locked' | 'not_supported'
}

const HEADLIGHT_ORDER: readonly TwoWheelHeadlightMode[] = ['off', 'low', 'high']

export function nextHeadlightMode(current: TwoWheelHeadlightMode): TwoWheelHeadlightMode {
  const idx = HEADLIGHT_ORDER.indexOf(current)
  return HEADLIGHT_ORDER[(idx + 1) % HEADLIGHT_ORDER.length]
}

export function isDriveLockedByParkOrStand(_state: TwoWheelOperationalState): boolean {
  return false
}

export function computeParkedRoll(downed: boolean, downedRoll: number, _kickstandDown = false): number {
  return downed ? downedRoll : 0
}

export function computePickupRoll(startRoll: number, progress: number, _targetKickstandDown = false): number {
  const u = Math.max(0, Math.min(1, progress))
  const liftT =
    u <= 0.3
      ? 0
      : u >= 0.92
        ? 1
        : (() => {
            const t = (u - 0.3) / 0.62
            return t * t * (3 - 2 * t)
          })()
  return startRoll * (1 - liftT)
}

export function resolveTwoWheelTransition(
  prev: TwoWheelOperationalState,
  event: TwoWheelLifecycleEvent,
): TwoWheelTransitionResult {
  const next: TwoWheelOperationalState = {...prev}

  switch (event.type) {
    case 'mount': {
      next.parkLocked = false
      next.kickstandDown = false
      next.hazard = false
      next.headlightManual = false
      next.headlight = event.kind === 'bike' && event.nightLevel >= NIGHT_AUTO_HEADLIGHT_THRESHOLD ? 'low' : 'off'
      return {state: next, changed: true}
    }

    case 'dismount': {
      next.parkLocked = false
      next.kickstandDown = false
      next.hazard = false
      next.headlight = 'off'
      next.headlightManual = false
      return {state: next, changed: true}
    }

    case 'crash':
    case 'standup':
    case 'pickup_start': {
      next.parkLocked = false
      next.kickstandDown = false
      next.hazard = event.kind === 'bike'
      return {state: next, changed: true}
    }

    case 'pickup_complete': {
      next.parkLocked = false
      next.kickstandDown = false
      next.hazard = false
      next.headlight = 'off'
      next.headlightManual = false
      return {state: next, changed: true}
    }

    case 'cycle_headlight': {
      if (event.kind !== 'bike' || event.shared) return {state: prev, changed: false, rejectedReason: 'not_supported'}
      if (event.crashLocked) return {state: prev, changed: false, rejectedReason: 'crash_locked'}
      next.headlight = nextHeadlightMode(prev.headlight)
      next.headlightManual = true
      return {state: next, changed: next.headlight !== prev.headlight}
    }

    case 'set_headlight': {
      if (event.kind !== 'bike') return {state: prev, changed: false, rejectedReason: 'not_supported'}
      if (event.shared && event.manual && event.mode === 'high') {
        return {state: prev, changed: false, rejectedReason: 'not_supported'}
      }
      next.headlight = event.mode
      if (event.manual !== undefined) next.headlightManual = event.manual
      return {state: next, changed: next.headlight !== prev.headlight}
    }

    case 'night_sync': {
      if (event.kind !== 'bike' || event.crashLocked || prev.headlightManual) {
        return {state: prev, changed: false}
      }
      const desired: TwoWheelHeadlightMode = event.nightLevel >= NIGHT_AUTO_HEADLIGHT_THRESHOLD ? 'low' : 'off'
      if (desired === prev.headlight) return {state: prev, changed: false}
      next.headlight = desired
      return {state: next, changed: true}
    }
  }
}
