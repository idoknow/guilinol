/**
 * Pure running stamina state machine (IDOK-691, single-stage rework).
 *
 * Dependency-free (zero DOM / zero Three.js) so `walk/index.ts`, HUD layers,
 * and unit tests share a single source of truth:
 * - One stage only: while stamina > 0 (and not in exhausted lockout) sprint is always
 *   full run speed (9 m/s, 32.4 km/h). No mid-run slowdown tiers.
 * - Total stamina: 40 s of full-speed sprinting (≈ 360 m at 9 m/s).
 * - Drain: 1 s/s only while on foot, holding run, and actively moving horizontally.
 * - Exhausted: hitting 0 drops to walk speed (1.65 m/s) and locks sprint until stamina
 *   regenerates to >= 8 s (20 %), so holding Shift / max touch joystick doesn't sputter.
 * - Auto-regen: after a 0.5 s stop-running delay, recovers at 8 s/s standing / non-foot
 *   (empty → full in 5.5 s) or 5 s/s while walking (empty → full in 8.5 s).
 *   Exhausted unlock takes 1.5 s standing / 2.1 s walking.
 * - `lowSec` (25 %) is a HUD warning threshold only; it never changes speed.
 */

export const STAMINA_MAX_SEC = 40
/** Kept for HUD / API compatibility: stamina now has exactly one stage. */
export const STAMINA_TIERS = 1
export const STAMINA_TIER_MULTIPLIERS = [0, 1] as const
export const STAMINA_DRAIN_RATE = 1.0
export const STAMINA_REGEN_DELAY_SEC = 0.5
export const STAMINA_REGEN_RATE_IDLE = 8
export const STAMINA_REGEN_RATE_WALK = 5
export const STAMINA_RESTART_MIN_SEC = 8
export const STAMINA_LOW_RATIO = 0.25
export const STAMINA_DEFAULT_RUN_SPEED = 9
export const STAMINA_DEFAULT_WALK_SPEED = 1.65

/** 1 = can sprint at full speed, 0 = empty or exhausted lockout (walk speed). */
export type StaminaTier = 0 | 1
export type StaminaPhase = 'full' | 'draining' | 'delay' | 'recovering' | 'exhausted'

export interface StaminaConfig {
  readonly maxSec: number
  readonly drainRate: number
  readonly regenDelaySec: number
  readonly regenRateIdle: number
  readonly regenRateWalk: number
  readonly restartMinSec: number
  /** HUD warning threshold as a fraction of maxSec (display only, never slows the runner). */
  readonly lowRatio: number
  readonly runSpeed: number
  readonly walkSpeed: number
}

export const DEFAULT_STAMINA_CONFIG: Readonly<StaminaConfig> = {
  maxSec: STAMINA_MAX_SEC,
  drainRate: STAMINA_DRAIN_RATE,
  regenDelaySec: STAMINA_REGEN_DELAY_SEC,
  regenRateIdle: STAMINA_REGEN_RATE_IDLE,
  regenRateWalk: STAMINA_REGEN_RATE_WALK,
  restartMinSec: STAMINA_RESTART_MIN_SEC,
  lowRatio: STAMINA_LOW_RATIO,
  runSpeed: STAMINA_DEFAULT_RUN_SPEED,
  walkSpeed: STAMINA_DEFAULT_WALK_SPEED,
}

export interface StaminaStepContext {
  /** True only when on foot and eligible to sprint (not riding/driving/boat/bus/drone/fly/down/crouch/cutscene). */
  onFoot: boolean
  /** True when the player is holding Sprint / pushing stick past run threshold. */
  wantsRun: boolean
  /** True when there is actual horizontal movement input/displacement (standing still holding Shift = false). */
  moving: boolean
  /** True when actively walking on foot without draining stamina (selects slower walk regen rate). */
  walking?: boolean
  /** Set false to freeze both drain and regen (e.g. paused/locked simulation). Defaults to true. */
  canRegen?: boolean
}

export interface StaminaSnapshot {
  readonly value: number
  readonly max: number
  readonly ratio: number
  /** 1 = sprint available at full speed, 0 = empty / exhausted lockout. */
  readonly tier: StaminaTier
  /** 1 when sprinting is available, 0 otherwise. */
  readonly speedMultiplier: number
  /** Effective target speed when holding run: runSpeed, or walkSpeed while exhausted. */
  readonly speedMs: number
  readonly draining: boolean
  readonly recovering: boolean
  readonly exhausted: boolean
  readonly canRun: boolean
  /** Remaining stamina is at or below the HUD warning threshold (still full speed). */
  readonly low: boolean
  readonly phase: StaminaPhase
  readonly regenDelay: number
}

export interface StaminaController {
  readonly config: Readonly<StaminaConfig>
  step(dt: number, ctx: StaminaStepContext): StaminaSnapshot
  getSnapshot(): StaminaSnapshot
  resolveRunSpeed(wantsRun: boolean): {running: boolean; speedMs: number; tier: StaminaTier; multiplier: number}
  reset(): StaminaSnapshot
  setValue(sec: number, exhausted?: boolean): StaminaSnapshot
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/** Single stage: any stamina left (and not locked out) = 1, otherwise 0. */
export function resolveStaminaTier(valueSec: number, exhausted = false): StaminaTier {
  return exhausted || !Number.isFinite(valueSec) || valueSec <= 0 ? 0 : 1
}

/** Returns run speed multiplier (1 or 0) for a given stamina tier. */
export function staminaTierMultiplier(tier: StaminaTier): number {
  return STAMINA_TIER_MULTIPLIERS[tier] ?? 0
}

/** Returns effective target speed (m/s) when trying to run: full runSpeed, or walkSpeed at tier 0. */
export function resolveStaminaRunSpeed(
  tier: StaminaTier,
  runSpeed = STAMINA_DEFAULT_RUN_SPEED,
  walkSpeed = STAMINA_DEFAULT_WALK_SPEED,
): number {
  return tier === 0 ? walkSpeed : runSpeed
}

type ConfigCheck = (v: number) => boolean
const positive: ConfigCheck = v => v > 0
const nonNegative: ConfigCheck = v => v >= 0
const unit: ConfigCheck = v => v >= 0 && v <= 1
const CONFIG_CHECKS: Readonly<Record<keyof StaminaConfig, ConfigCheck>> = {
  maxSec: positive,
  drainRate: nonNegative,
  regenDelaySec: nonNegative,
  regenRateIdle: nonNegative,
  regenRateWalk: nonNegative,
  restartMinSec: nonNegative,
  lowRatio: unit,
  runSpeed: positive,
  walkSpeed: positive,
}

/** Merges overrides onto the defaults, dropping non-finite or out-of-range values. */
export function resolveStaminaConfig(overrides?: Partial<StaminaConfig>): StaminaConfig {
  const config = {...DEFAULT_STAMINA_CONFIG}
  for (const key of Object.keys(CONFIG_CHECKS) as (keyof StaminaConfig)[]) {
    const v = overrides?.[key]
    if (typeof v === 'number' && Number.isFinite(v) && CONFIG_CHECKS[key](v)) config[key] = v
  }
  // The restart threshold can never exceed the tank, or an exhausted runner would stay locked forever.
  config.restartMinSec = Math.min(config.restartMinSec, config.maxSec)
  return config
}

export function createStaminaController(overrides?: Partial<StaminaConfig>): StaminaController {
  const config: StaminaConfig = resolveStaminaConfig(overrides)
  const lowSec = config.maxSec * config.lowRatio

  let value = config.maxSec
  let exhausted = false
  let draining = false
  let recovering = false
  let regenDelay = 0

  function snapshot(): StaminaSnapshot {
    const tier = resolveStaminaTier(value, exhausted)
    const phase: StaminaPhase = draining
      ? 'draining'
      : exhausted
        ? 'exhausted'
        : value >= config.maxSec
          ? 'full'
          : regenDelay > 0
            ? 'delay'
            : 'recovering'
    return {
      value,
      max: config.maxSec,
      ratio: clamp(value / config.maxSec, 0, 1),
      tier,
      speedMultiplier: staminaTierMultiplier(tier),
      speedMs: resolveStaminaRunSpeed(tier, config.runSpeed, config.walkSpeed),
      draining,
      recovering,
      exhausted,
      canRun: tier > 0,
      low: value <= lowSec,
      phase,
      regenDelay,
    }
  }

  function step(dt: number, ctx: StaminaStepContext): StaminaSnapshot {
    if (!Number.isFinite(dt) || dt <= 0) return snapshot()

    const canDrain = Boolean(ctx.onFoot && ctx.wantsRun && ctx.moving && !exhausted && value > 0)
    if (canDrain) {
      draining = true
      recovering = false
      regenDelay = config.regenDelaySec
      value = Math.max(0, value - dt * config.drainRate)
      if (value <= 0) {
        value = 0
        exhausted = true
        draining = false
      }
      return snapshot()
    }

    draining = false
    const allowRegen = ctx.canRegen !== false
    if (!allowRegen || value >= config.maxSec) {
      recovering = false
      if (value >= config.maxSec) {
        value = config.maxSec
        regenDelay = 0
        exhausted = false
      }
      return snapshot()
    }

    let regenDt = dt
    if (regenDelay > 0) {
      if (regenDt <= regenDelay) {
        regenDelay = Math.max(0, regenDelay - regenDt)
        recovering = false
        return snapshot()
      }
      regenDt -= regenDelay
      regenDelay = 0
    }

    const rate = ctx.onFoot && ctx.walking ? config.regenRateWalk : config.regenRateIdle
    if (rate > 0 && regenDt > 0) {
      value = Math.min(config.maxSec, value + regenDt * rate)
      recovering = value < config.maxSec
      if (exhausted && value >= config.restartMinSec) exhausted = false
      if (value >= config.maxSec) {
        value = config.maxSec
        exhausted = false
        recovering = false
      }
    } else {
      recovering = false
    }
    return snapshot()
  }

  function resolveRunSpeed(wantsRun: boolean) {
    if (!wantsRun || exhausted || value <= 0) {
      return {running: false, speedMs: config.walkSpeed, tier: 0 as StaminaTier, multiplier: 0}
    }
    return {running: true, speedMs: config.runSpeed, tier: 1 as StaminaTier, multiplier: 1}
  }

  function reset(): StaminaSnapshot {
    value = config.maxSec
    exhausted = false
    draining = false
    recovering = false
    regenDelay = 0
    return snapshot()
  }

  function setValue(sec: number, nextExhausted?: boolean): StaminaSnapshot {
    const clamped = Number.isFinite(sec) ? clamp(sec, 0, config.maxSec) : config.maxSec
    value = clamped
    if (clamped <= 0) {
      exhausted = true
    } else if (typeof nextExhausted === 'boolean') {
      exhausted = nextExhausted
    } else if (clamped >= config.restartMinSec) {
      exhausted = false
    }
    draining = false
    recovering = false
    regenDelay = clamped < config.maxSec ? config.regenDelaySec : 0
    return snapshot()
  }

  return {
    config,
    step,
    getSnapshot: snapshot,
    resolveRunSpeed,
    reset,
    setValue,
  }
}
