// IDOK-1156: Central runtime toggle and shared uniforms for the physical material overhaul.
// Default enabled (`1.0`); pass `?materialOverhaul=0` (or toggle `window.__glolMaterialOverhaul`)
// for pixel-aligned Before/After comparison without touching atmosphere/time/post curves.
import * as THREE from 'three'
import {env} from './time'

function readInitialEnabled(): boolean {
  if (typeof location === 'undefined') return true
  const raw = new URLSearchParams(location.search).get('materialOverhaul')
  if (raw === '0' || raw === 'false') return false
  return true
}

const listeners = new Set<(on: boolean) => void>()

export const materialOverhaulUniforms = {
  uMaterialOverhaul: {value: readInitialEnabled() ? 1.0 : 0.0},
  uWaterLevel: {value: 148.0},
  uTwilight: {value: 0.0},
}

export function isMaterialOverhaulEnabled(): boolean {
  return materialOverhaulUniforms.uMaterialOverhaul.value > 0.5
}

export function setMaterialOverhaulEnabled(on: boolean): void {
  const next = on ? 1.0 : 0.0
  if (materialOverhaulUniforms.uMaterialOverhaul.value === next) return
  materialOverhaulUniforms.uMaterialOverhaul.value = next
  for (const fn of listeners) fn(on)
}

export function onMaterialOverhaulToggle(fn: (on: boolean) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function setOverhaulWaterLevel(level: number): void {
  if (Number.isFinite(level) && level > 100 && level < 220) {
    materialOverhaulUniforms.uWaterLevel.value = level
  }
}

/** Read-only update derived from `env` each frame (never mutates `env` or `time.ts`). */
export function syncMaterialOverhaulEnv(): void {
  // Smooth golden-hour / blue-hour twilight envelope: rises as sun dips below ~18 deg (y < 0.31)
  // or whenever night/rain darkens the sky, so landmark floodlights & pagoda uplights come alive at dusk.
  const sunElev = THREE.MathUtils.clamp(env.sunDir.y, -0.2, 1.0)
  const lowSun = 1.0 - THREE.MathUtils.smoothstep(sunElev, 0.04, 0.34)
  const duskEvening = env.hour >= 16.4 || env.hour <= 6.2 ? lowSun : lowSun * 0.35
  materialOverhaulUniforms.uTwilight.value = Math.max(env.night, THREE.MathUtils.clamp(duskEvening, 0, 1))
}

if (typeof globalThis !== 'undefined') {
  ;(globalThis as Record<string, unknown>).__glolMaterialOverhaul = {
    isEnabled: isMaterialOverhaulEnabled,
    setEnabled: setMaterialOverhaulEnabled,
  }
}
