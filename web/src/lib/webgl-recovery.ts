// WebGL context-loss recovery watchdog, 10-minute shared reload debounce,
// repeat-loss quality/DPR step-down policy, and structured recovery telemetry (IDOK-661 / IDOK-662).

import type { StorageLike } from './chunk-recovery'

const RECOVERY_RELOAD_KEY = 'glol.recoveryReload'
const WEBGL_LOSSES_KEY = 'glol.webglLosses'
const WEBGL_DPR_PENALTY_KEY = 'glol.webglDprPenalty'

export const DEFAULT_RESTORE_TIMEOUT_MS = 8_000
export const DEFAULT_RECOVERY_WINDOW_MS = 10 * 60_000

/**
 * Shared 10-minute auto-reload debounce used by both WebGL unrecovered-context timeout
 * and Rapier physics-world lock exhaustion. Allows at most 1 automatic reload per window
 * so unstable devices never enter a reload loop.
 */
export function tryRecoveryAutoReload(
  storage: StorageLike | null | undefined,
  now = Date.now(),
  windowMs = DEFAULT_RECOVERY_WINDOW_MS,
): boolean {
  if (!storage) return false
  try {
    const raw = storage.getItem(RECOVERY_RELOAD_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { at?: unknown }
      if (typeof parsed?.at === 'number' && now - parsed.at < windowMs) {
        return false
      }
    }
    storage.setItem(RECOVERY_RELOAD_KEY, JSON.stringify({ at: now }))
    return true
  } catch {
    return false
  }
}

/**
 * Records a WebGL context loss timestamp in a 10-minute sliding window.
 * When >= `threshold` (default 2) losses occur inside the window, marks a persistent
 * DPR downgrade hint so the current session (and any subsequent reload) steps down load.
 */
export function recordWebGLLossInWindow(
  storage: StorageLike | null | undefined,
  now = Date.now(),
  windowMs = DEFAULT_RECOVERY_WINDOW_MS,
  threshold = 2,
): { lossesInWindow: number; shouldDowngrade: boolean } {
  let recent: number[] = []
  if (storage) {
    try {
      const raw = storage.getItem(WEBGL_LOSSES_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) {
          recent = parsed.filter((t): t is number => typeof t === 'number' && Number.isFinite(t) && now - t < windowMs)
        }
      }
    } catch {
      recent = []
    }
  }
  recent.push(now)
  const shouldDowngrade = recent.length >= threshold
  if (storage) {
    try {
      storage.setItem(WEBGL_LOSSES_KEY, JSON.stringify(recent.slice(-8)))
      if (shouldDowngrade) {
        storage.setItem(WEBGL_DPR_PENALTY_KEY, JSON.stringify({ at: now, penalty: 0.25 }))
      }
    } catch {
      // ignore private-mode storage errors
    }
  }
  return { lossesInWindow: recent.length, shouldDowngrade }
}

export function readWebGLDprPenalty(
  storage: StorageLike | null | undefined,
  now = Date.now(),
  windowMs = DEFAULT_RECOVERY_WINDOW_MS,
): number {
  if (!storage) return 0
  try {
    const raw = storage.getItem(WEBGL_DPR_PENALTY_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw) as { at?: unknown; penalty?: unknown }
    if (
      typeof parsed?.at === 'number' &&
      now - parsed.at < windowMs &&
      typeof parsed?.penalty === 'number' &&
      Number.isFinite(parsed.penalty) &&
      parsed.penalty > 0
    ) {
      return parsed.penalty
    }
    return 0
  } catch {
    return 0
  }
}

export interface WebGLRecoveryReport {
  recovered: boolean
  durationMs: number
  action: 'restored' | 'auto-reload' | 'manual-banner'
  quality: string
  dpr: number
  lossesInWindow: number
  downgraded: boolean
}

export interface WebGLRestoreWatchdogOptions {
  timeoutMs?: number
  windowMs?: number
  storage?: StorageLike | null
  now?: () => number
  isHidden?: () => boolean
  getQuality: () => string
  getDpr: () => number
  onDowngrade: (lossesInWindow: number) => boolean
  onBeforeReload: () => void
  reload: () => void
  onManualFallback: () => void
  onReport?: (report: WebGLRecoveryReport) => void
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
}

export interface WebGLRestoreWatchdog {
  readonly waiting: boolean
  readonly lastReport: WebGLRecoveryReport | null
  onLost(): { lossesInWindow: number; shouldDowngrade: boolean; downgraded: boolean }
  onRestored(): WebGLRecoveryReport | null
  onVisibilityChange(): void
  dispose(): void
}

/**
 * Tracks a lost WebGL context and enforces a visible-only timeout (default 8 s):
 * - Background time does not count toward the timeout.
 * - On expiry while visible: saves state, attempts one debounced auto-reload per 10 min,
 *   or falls back to keeping the manual refresh banner.
 */
export function createWebGLRestoreWatchdog(
  options: WebGLRestoreWatchdogOptions,
): WebGLRestoreWatchdog {
  const timeoutMs = options.timeoutMs ?? DEFAULT_RESTORE_TIMEOUT_MS
  const windowMs = options.windowMs ?? DEFAULT_RECOVERY_WINDOW_MS
  const nowFn = options.now ?? (() => Date.now())
  const isHiddenFn = options.isHidden ?? (() => (typeof document !== 'undefined' ? document.hidden : false))
  const setTimer = options.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimeoutFn ?? ((id) => clearTimeout(id))

  let waiting = false
  let lostAt = 0
  let remainingMs = timeoutMs
  let visibleSince: number | null = null
  let timerId: ReturnType<typeof setTimeout> | null = null
  let currentLossesInWindow = 0
  let currentDowngraded = false
  let lastReport: WebGLRecoveryReport | null = null

  function clearActiveTimer() {
    if (timerId !== null) {
      clearTimer(timerId)
      timerId = null
    }
  }

  function handleTimeout() {
    clearActiveTimer()
    if (!waiting) return
    if (isHiddenFn()) {
      visibleSince = null
      return
    }
    waiting = false
    visibleSince = null
    const now = nowFn()
    const durationMs = Math.max(0, Math.round(now - lostAt))
    try {
      options.onBeforeReload()
    } catch {
      // Never block recovery fallback on persistence failure.
    }
    const allowReload = tryRecoveryAutoReload(options.storage, now, windowMs)
    const report: WebGLRecoveryReport = {
      recovered: false,
      durationMs,
      action: allowReload ? 'auto-reload' : 'manual-banner',
      quality: options.getQuality(),
      dpr: options.getDpr(),
      lossesInWindow: currentLossesInWindow,
      downgraded: currentDowngraded,
    }
    lastReport = report
    try {
      options.onReport?.(report)
    } catch {
      // ignore report failure
    }
    if (allowReload) {
      options.reload()
    } else {
      options.onManualFallback()
    }
  }

  function scheduleIfVisible() {
    clearActiveTimer()
    if (!waiting) return
    if (isHiddenFn()) {
      visibleSince = null
      return
    }
    const now = nowFn()
    visibleSince = now
    const delay = Math.max(0, remainingMs)
    if (delay === 0) {
      handleTimeout()
      return
    }
    timerId = setTimer(handleTimeout, delay)
  }

  return {
    get waiting() {
      return waiting
    },
    get lastReport() {
      return lastReport
    },
    onLost() {
      const now = nowFn()
      const { lossesInWindow, shouldDowngrade } = recordWebGLLossInWindow(options.storage, now, windowMs, 2)
      currentLossesInWindow = lossesInWindow
      currentDowngraded = shouldDowngrade ? Boolean(options.onDowngrade(lossesInWindow)) : false
      if (!waiting) {
        waiting = true
        lostAt = now
        remainingMs = timeoutMs
      }
      scheduleIfVisible()
      return { lossesInWindow, shouldDowngrade, downgraded: currentDowngraded }
    },
    onRestored() {
      clearActiveTimer()
      if (!waiting) return null
      waiting = false
      visibleSince = null
      const durationMs = Math.max(0, Math.round(nowFn() - lostAt))
      const report: WebGLRecoveryReport = {
        recovered: true,
        durationMs,
        action: 'restored',
        quality: options.getQuality(),
        dpr: options.getDpr(),
        lossesInWindow: currentLossesInWindow,
        downgraded: currentDowngraded,
      }
      lastReport = report
      try {
        options.onReport?.(report)
      } catch {
        // ignore
      }
      return report
    },
    onVisibilityChange() {
      if (!waiting) return
      if (isHiddenFn()) {
        if (visibleSince !== null) {
          remainingMs = Math.max(0, remainingMs - Math.max(0, nowFn() - visibleSince))
          visibleSince = null
        }
        clearActiveTimer()
      } else {
        scheduleIfVisible()
      }
    },
    dispose() {
      waiting = false
      visibleSince = null
      clearActiveTimer()
    },
  }
}
