// AAA Dynamic Guilin Sky Engine V7 (Full-Range 3D Perlin-Worley Volumetric Clouds + Pure-Additive Blurred Moon + Daily Weather Theatre):
// - Normalized full-contrast 48^3 tileable 3D Perlin-Worley volume texture with high-extinction solid cauliflower cumulus,
//   dramatic 3-band sunset fire-clouds (deep indigo zenith + dark violet-slate cloud tops + molten gold undersides),
//   and cold brooding steel-navy storm mammatus canopy + radiant silver horizon opening + slanted virga rain shafts
// - 100% pure-additive softly blurred realistic Moon (zero black-eclipse artifact!) with smooth aureole + asymmetric
//   cloud-broken 22° ice halo (only on misty-halo days — zero compass-donut fatigue!) + real cloud-transmittance veiling
// - Every-day-is-different meteorological theatre (synced to server game-day + local wraparound + `?skyDay=N`):
//   4 genuinely distinct daily skies each for Morning (with linked ground-fog elevation), Sunset, Blue Hour & Starry Night
// Toggleable via `?skyOverhaul=0` or `window.__glolSkyOverhaul.setEnabled(false)` for exact baseline comparison.
import * as THREE from 'three'
import {DAY_MS, EPOCH_MS} from '../../../lib/world-time'
import {disposeCloudVolumeTexture, getCloudVolumeTexture} from './sky-noise'
import {atmo, env} from './time'

function readInitialSkyOverhaul(): boolean {
  if (typeof location === 'undefined') return true
  const raw = new URLSearchParams(location.search).get('skyOverhaul')
  if (raw === '0' || raw === 'false') return false
  return true
}

function readInitialSkySeed(): number {
  if (typeof location === 'undefined') return 1.37
  const raw = new URLSearchParams(location.search).get('skySeed')
  const parsed = raw !== null ? Number(raw) : NaN
  return Number.isFinite(parsed) ? parsed : 1.37
}

function readInitialSkyDay(): number | null {
  if (typeof location === 'undefined') return null
  const raw = new URLSearchParams(location.search).get('skyDay')
  if (raw === null) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? Math.floor(parsed) : null
}

function hashDay(day: number, salt: number): number {
  let x = Math.imul((day | 0) ^ (salt * 374761393), 0x85ebca6b)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

function modPos(n: number, m: number): number {
  return ((n % m) + m) % m
}

/** 天空云层漂移速度的整体系数（作用于 uSkyFx.xy，体积云和简化云同步变慢）。1 为原速。 */
const SKY_CLOUD_DRIFT_SCALE = 0.5

let pinnedDay: number | null = readInitialSkyDay()
let localDayOffset = 0
let lastTrackedHour: number | null = null
let lastServerDay: number | null = null
let activeDayIndex = pinnedDay ?? 0
let lastCameraY = 160

const MORNING_NAMES = ['漓江青白晨雾', '玫瑰金朝霞云海', '冰蓝碎云晴晨', '重云破晓金裂'] as const
const SUNSET_NAMES = ['黄金维纳斯火烧云', '绯红赤霞云海', '粉紫水彩暮光', '雨后重云琥珀边'] as const
const NIGHT_NAMES = ['冰晶月华银河', '彩云追月银夜', '朔月巅峰银河', '清冷蓝宝石细月'] as const

const skyListeners = new Set<(on: boolean) => void>()

export const skyOverhaulUniforms = {
  uSkyOverhaul: {value: readInitialSkyOverhaul() ? 1.0 : 0.0},
  uCloudVol: {value: null as THREE.Data3DTexture | null},
  uHasCloudVol: {value: 0.0},
  // x: twilight (0..1), y: dawn weight (0..1), z: blueHour (0..1), w: mist (0..1)
  uSkyMood: {value: new THREE.Vector4(0, 0, 0, 0)},
  // x: storm (0..1), y: cover (0..1), z: cirrusAmt (0..1), w: varietySeed
  uSkyCloud: {value: new THREE.Vector4(0, 0.44, 0.48, readInitialSkySeed())},
  // xy: wind-driven drift offset, z: crepuscular strength, w: rare storm lightning pulse
  uSkyFx: {value: new THREE.Vector4(0, 0, 0, 0)},
  uMoonDir: {value: new THREE.Vector3(-0.42, 0.34, -0.84).normalize()},
  // Daily variation parameters (preserve cold Rayleigh zenith + warm cloud contrast; NEVER flat monochrome tint!)
  uDayZenith: {value: new THREE.Vector4(0, 0, 0, 0)},
  uDayHorizon: {value: new THREE.Vector4(0, 0, 0, 0)},
  uDayCloudLit: {value: new THREE.Vector4(1.65, 0.96, 0.24, 0)},
  uDayCloudMid: {value: new THREE.Vector4(0.95, 0.24, 0.14, 0)},
  uDayCloudShd: {value: new THREE.Vector4(0.032, 0.042, 0.095, 0)},
  // x: moonPhase (0=new, 0.22=slender crescent, 0.52=half, 0.85=gibbous), y: haloRingAmt (ONLY non-zero on halo days!),
  // z: moonCloudForwardGlow, w: milkyWayBoost
  uLunarParams: {value: new THREE.Vector4(0.52, 0.88, 0.62, 1.15)},
  // xy: per-day cloud world offset, z: godrayBoost, w: cloudThicknessScale
  uDayCloudFx: {value: new THREE.Vector4(0, 0, 1.0, 1.0)},
}

export function getSkyCloudVolumeUniform() {
  return skyOverhaulUniforms.uCloudVol
}

function syncCloudVolumeLifecycle(): void {
  const hasTex = skyOverhaulUniforms.uCloudVol.value !== null
  if (!isSkyOverhaulEnabled() || lastCameraY > 720 || (!hasTex && lastCameraY > 680)) {
    if (hasTex || skyOverhaulUniforms.uHasCloudVol.value > 0.5) {
      skyOverhaulUniforms.uCloudVol.value = null
      skyOverhaulUniforms.uHasCloudVol.value = 0.0
      disposeCloudVolumeTexture()
    }
    return
  }
  if (!hasTex) {
    skyOverhaulUniforms.uCloudVol.value = getCloudVolumeTexture()
  }
  skyOverhaulUniforms.uHasCloudVol.value = 1.0
}

export function isSkyOverhaulEnabled(): boolean {
  return skyOverhaulUniforms.uSkyOverhaul.value > 0.5
}

export function setSkyOverhaulEnabled(on: boolean): void {
  const next = on ? 1.0 : 0.0
  if (skyOverhaulUniforms.uSkyOverhaul.value === next) return
  skyOverhaulUniforms.uSkyOverhaul.value = next
  syncCloudVolumeLifecycle()
  for (const fn of skyListeners) fn(on)
}

export function setSkyDay(day: number | null): void {
  pinnedDay = day !== null && Number.isFinite(day) ? Math.floor(day) : null
  if (pinnedDay !== null) activeDayIndex = pinnedDay
  syncSkyOverhaulEnv()
}

export function getSkyDayInfo() {
  const d = activeDayIndex
  return {
    day: d,
    morning: MORNING_NAMES[modPos(d, 4)],
    sunset: SUNSET_NAMES[modPos(d, 4)],
    night: NIGHT_NAMES[modPos(d, 4)],
  }
}

export function onSkyOverhaulToggle(fn: (on: boolean) => void): () => void {
  skyListeners.add(fn)
  return () => {
    skyListeners.delete(fn)
  }
}

if (typeof globalThis !== 'undefined') {
  ;(globalThis as Record<string, unknown>).__glolSkyOverhaul = {
    isEnabled: isSkyOverhaulEnabled,
    setEnabled: setSkyOverhaulEnabled,
    setDay: setSkyDay,
    getDayInfo: getSkyDayInfo,
    setSeed(seed: number) {
      if (Number.isFinite(seed)) skyOverhaulUniforms.uSkyCloud.value.w = seed
    },
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function computeCurrentDayIndex(hour: number, worldMs?: number): number {
  if (pinnedDay !== null) return pinnedDay
  const nowMs = worldMs !== undefined && Number.isFinite(worldMs) ? worldMs : Date.now()
  const serverDay = Math.floor((nowMs - EPOCH_MS) / DAY_MS)
  if (lastTrackedHour !== null && lastServerDay !== null && serverDay === lastServerDay) {
    if (lastTrackedHour > 20 && hour < 4) localDayOffset++
    else if (lastTrackedHour < 4 && hour > 20) localDayOffset--
  }
  lastTrackedHour = hour
  lastServerDay = serverDay
  return serverDay + localDayOffset
}

export function syncSkyOverhaulEnv(worldMs?: number, cameraY?: number): void {
  if (cameraY !== undefined && Number.isFinite(cameraY)) {
    lastCameraY = cameraY
  }
  syncCloudVolumeLifecycle()
  const hour = env.hour
  const sunY = env.sunDir.y
  const night = env.night
  const rain = env.rain
  const mistMix = env.weather === 'mist' ? 1.0 : THREE.MathUtils.clamp((env.mix.boost - 0.1) / 2.1, 0, 1)

  activeDayIndex = computeCurrentDayIndex(hour, worldMs)
  const day = activeDayIndex
  const variant = modPos(day, 4)

  const rCloudX = (hashDay(day, 1) - 0.5) * 16.0
  const rCloudZ = (hashDay(day, 2) - 0.5) * 16.0
  const rMoonAz = (hashDay(day, 5) - 0.5) * 0.22
  const rMoonEl = (hashDay(day, 6) - 0.5) * 0.06

  const lowSun = smoothstep(-0.1, 0.04, sunY) * (1.0 - smoothstep(0.14, 0.36, sunY))
  const duskClock = smoothstep(16.5, 17.6, hour) * (1.0 - smoothstep(18.6, 19.12, hour))
  const dawnClock = smoothstep(5.1, 6.1, hour) * (1.0 - smoothstep(7.4, 8.7, hour))
  const twilight = THREE.MathUtils.clamp(Math.max(lowSun * (1.0 - night * 0.55), duskClock, dawnClock * 0.85), 0, 1)

  const dawn = smoothstep(4.6, 5.8, hour) * (1.0 - smoothstep(7.8, 9.4, hour))
  const eveBlue = smoothstep(18.66, 19.04, hour) * (1.0 - smoothstep(19.55, 20.15, hour))
  const mornBlue = smoothstep(4.95, 5.4, hour) * (1.0 - smoothstep(5.85, 6.35, hour))
  const blueHour = THREE.MathUtils.clamp(Math.max(eveBlue, mornBlue), 0, 1)
  const sunset = twilight * (1.0 - dawn) * (1.0 - blueHour)
  const nightFull = smoothstep(0.45, 0.96, night) * (1.0 - blueHour * 0.92)
  const storm = THREE.MathUtils.clamp(rain * 0.92 + env.mix.rain * 0.18, 0, 1)

  // ==================== DAILY MULTI-MOOD METEOROLOGICAL THEATRE ====================
  let dayZenR = 0.0
  let dayZenG = 0.0
  let dayZenB = 0.0
  let dayZenW = 0.0

  let dayHorR = 0.0
  let dayHorG = 0.0
  let dayHorB = 0.0
  let dayHorW = 0.0

  let dayLitR = 1.65
  let dayLitG = 0.96
  let dayLitB = 0.24
  let dayLitW = 0.0

  let dayMidR = 0.95
  let dayMidG = 0.24
  let dayMidB = 0.14
  let dayMidW = 0.0

  let dayShdR = 0.032
  let dayShdG = 0.042
  let dayShdB = 0.095
  let dayShdW = 0.0

  let baseCover = 0.42
  let baseCirrus = 0.56
  let mistScale = 1.0
  let godrayBoost = 1.0
  let cloudHeightMul = 1.0

  let fogLenMul = 1.0
  let fogBoostMul = 1.0
  let fogFalloffOverride = -1

  // --- MORNING DAILY VARIATION (4 distinct meteorological mornings, linked with ground fog!) ---
  if (dawn > 0.05 && storm < 0.5) {
    if (variant === 0) {
      baseCover = 0.34
      baseCirrus = 0.24
      mistScale = 1.05
      godrayBoost = 1.55
      cloudHeightMul = 0.62
      fogLenMul = 1.85
      fogBoostMul = 0.62
      fogFalloffOverride = 22
    } else if (variant === 1) {
      dayZenR = 0.045
      dayZenG = 0.14
      dayZenB = 0.36
      dayZenW = dawn * 0.92
      dayHorR = 0.88
      dayHorG = 0.46
      dayHorB = 0.38
      dayHorW = dawn * 0.52
      dayLitR = 1.48
      dayLitG = 0.68
      dayLitB = 0.46
      dayLitW = dawn * 0.96
      dayMidR = 0.92
      dayMidG = 0.34
      dayMidB = 0.38
      dayMidW = dawn * 0.94
      dayShdR = 0.085
      dayShdG = 0.105
      dayShdB = 0.22
      dayShdW = dawn * 0.92
      baseCover = 0.56
      baseCirrus = 0.58
      mistScale = 0.45
      godrayBoost = 0.72
      cloudHeightMul = 0.96
      fogLenMul = 2.35
      fogBoostMul = 0.42
      fogFalloffOverride = 20
    } else if (variant === 2) {
      dayZenR = 0.012
      dayZenG = 0.13
      dayZenB = 0.48
      dayZenW = dawn * 0.94
      dayHorR = 0.48
      dayHorG = 0.72
      dayHorB = 0.88
      dayHorW = dawn * 0.55
      dayLitR = 1.42
      dayLitG = 1.38
      dayLitB = 1.3
      dayLitW = dawn * 0.96
      dayMidR = 0.62
      dayMidG = 0.72
      dayMidB = 0.85
      dayMidW = dawn * 0.9
      dayShdR = 0.14
      dayShdG = 0.26
      dayShdB = 0.46
      dayShdW = dawn * 0.92
      baseCover = 0.38
      baseCirrus = 0.74
      mistScale = 0.2
      godrayBoost = 0.35
      cloudHeightMul = 1.05
      fogLenMul = 3.2
      fogBoostMul = 0.24
      fogFalloffOverride = 18
    } else {
      dayZenR = 0.036
      dayZenG = 0.095
      dayZenB = 0.22
      dayZenW = dawn * 0.94
      dayHorR = 0.98
      dayHorG = 0.62
      dayHorB = 0.26
      dayHorW = dawn * 0.55
      dayLitR = 1.56
      dayLitG = 0.88
      dayLitB = 0.28
      dayLitW = dawn * 0.96
      dayMidR = 0.66
      dayMidG = 0.36
      dayMidB = 0.2
      dayMidW = dawn * 0.92
      dayShdR = 0.048
      dayShdG = 0.082
      dayShdB = 0.155
      dayShdW = dawn * 0.95
      baseCover = 0.66
      baseCirrus = 0.28
      mistScale = 0.55
      godrayBoost = 1.75
      cloudHeightMul = 1.15
      fogLenMul = 2.1
      fogBoostMul = 0.48
      fogFalloffOverride = 22
    }
  }

  // --- SUNSET / EVENING DAILY VARIATION (ALWAYS preserve cold Rayleigh zenith + bold 3D fire-clouds!) ---
  if (sunset > 0.05 && storm < 0.5) {
    if (variant === 0) {
      baseCover = 0.64
      baseCirrus = 0.44
      godrayBoost = 0.85
      cloudHeightMul = 1.18
    } else if (variant === 1) {
      dayZenR = 0.01
      dayZenG = 0.022
      dayZenB = 0.095
      dayZenW = sunset * 0.96
      dayHorR = 0.92
      dayHorG = 0.18
      dayHorB = 0.14
      dayHorW = sunset * 0.45
      dayLitR = 1.58
      dayLitG = 0.38
      dayLitB = 0.14
      dayLitW = sunset * 0.96
      dayMidR = 0.88
      dayMidG = 0.13
      dayMidB = 0.18
      dayMidW = sunset * 0.94
      dayShdR = 0.026
      dayShdG = 0.022
      dayShdB = 0.078
      dayShdW = sunset * 0.96
      baseCover = 0.62
      baseCirrus = 0.52
      godrayBoost = 0.62
      cloudHeightMul = 1.16
    } else if (variant === 2) {
      dayZenR = 0.024
      dayZenG = 0.044
      dayZenB = 0.175
      dayZenW = sunset * 0.96
      dayHorR = 0.86
      dayHorG = 0.44
      dayHorB = 0.52
      dayHorW = sunset * 0.42
      dayLitR = 1.32
      dayLitG = 0.66
      dayLitB = 0.68
      dayLitW = sunset * 0.94
      dayMidR = 0.66
      dayMidG = 0.3
      dayMidB = 0.52
      dayMidW = sunset * 0.92
      dayShdR = 0.055
      dayShdG = 0.068
      dayShdB = 0.175
      dayShdW = sunset * 0.95
      baseCover = 0.48
      baseCirrus = 0.72
      godrayBoost = 0.45
      cloudHeightMul = 0.82
    } else {
      dayZenR = 0.008
      dayZenG = 0.022
      dayZenB = 0.072
      dayZenW = sunset * 0.98
      dayHorR = 1.18
      dayHorG = 0.52
      dayHorB = 0.1
      dayHorW = sunset * 0.48
      dayLitR = 1.72
      dayLitG = 0.88
      dayLitB = 0.18
      dayLitW = sunset * 0.98
      dayMidR = 0.54
      dayMidG = 0.22
      dayMidB = 0.12
      dayMidW = sunset * 0.9
      dayShdR = 0.016
      dayShdG = 0.028
      dayShdB = 0.064
      dayShdW = sunset * 0.98
      baseCover = 0.74
      baseCirrus = 0.22
      godrayBoost = 1.25
      cloudHeightMul = 1.28
    }
  }

  // --- NIGHT & BLUE HOUR DAILY VARIATION (NO repeated donuts! 4 truly distinct moods!) ---
  let moonPhase = 0.52
  let moonHaloRing = 0.0
  let moonCloudGlow = 0.45
  let milkyWayBoost = 1.25

  if (blueHour > 0.15) {
    if (variant === 0) {
      baseCover = 0.22
      baseCirrus = 0.36
      moonPhase = 0.22
      moonHaloRing = 0.42
      moonCloudGlow = 0.18
      milkyWayBoost = 0.12
    } else if (variant === 1) {
      dayZenR = 0.0035
      dayZenG = 0.016
      dayZenB = 0.125
      dayZenW = blueHour * 0.88
      dayHorR = 0.96
      dayHorG = 0.42
      dayHorB = 0.36
      dayHorW = blueHour * 0.55
      dayLitR = 0.88
      dayLitG = 0.44
      dayLitB = 0.42
      dayLitW = blueHour * 0.92
      dayMidR = 0.22
      dayMidG = 0.16
      dayMidB = 0.38
      dayMidW = blueHour * 0.9
      dayShdR = 0.022
      dayShdG = 0.032
      dayShdB = 0.105
      dayShdW = blueHour * 0.9
      baseCover = 0.46
      baseCirrus = 0.56
      moonPhase = 0.72
      moonHaloRing = 0.0
      moonCloudGlow = 0.45
      milkyWayBoost = 0.1
    } else if (variant === 2) {
      dayZenR = 0.001
      dayZenG = 0.01
      dayZenB = 0.085
      dayZenW = blueHour * 0.94
      baseCover = 0.04
      baseCirrus = 0.08
      moonPhase = 0.0
      moonHaloRing = 0.0
      moonCloudGlow = 0.0
      milkyWayBoost = 0.55
    } else {
      dayZenR = 0.002
      dayZenG = 0.038
      dayZenB = 0.095
      dayZenW = blueHour * 0.96
      dayHorR = 1.05
      dayHorG = 0.62
      dayHorB = 0.22
      dayHorW = blueHour * 0.62
      baseCover = 0.24
      baseCirrus = 0.44
      moonPhase = 0.18
      moonHaloRing = 0.0
      moonCloudGlow = 0.15
      milkyWayBoost = 0.18
    }
  } else if (nightFull > 0.15) {
    if (variant === 0) {
      baseCover = 0.24
      baseCirrus = 0.44
      moonPhase = 0.52
      moonHaloRing = 0.92
      moonCloudGlow = 0.78
      milkyWayBoost = 1.3
    } else if (variant === 1) {
      dayZenR = 0.0014
      dayZenG = 0.0044
      dayZenB = 0.018
      dayZenW = nightFull * 0.85
      baseCover = 0.56
      baseCirrus = 0.36
      moonPhase = 0.82
      moonHaloRing = 0.0
      moonCloudGlow = 1.35
      milkyWayBoost = 0.35
    } else if (variant === 2) {
      dayZenR = 0.0003
      dayZenG = 0.001
      dayZenB = 0.0058
      dayZenW = nightFull * 0.94
      baseCover = 0.05
      baseCirrus = 0.08
      moonPhase = 0.0
      moonHaloRing = 0.0
      moonCloudGlow = 0.0
      milkyWayBoost = 1.85
    } else {
      dayZenR = 0.001
      dayZenG = 0.0055
      dayZenB = 0.026
      dayZenW = nightFull * 0.9
      dayHorR = 0.018
      dayHorG = 0.036
      dayHorB = 0.068
      dayHorW = nightFull * 0.55
      baseCover = 0.14
      baseCirrus = 0.22
      moonPhase = 0.2
      moonHaloRing = 0.0
      moonCloudGlow = 0.2
      milkyWayBoost = 0.95
    }
  }

  if (isSkyOverhaulEnabled() && dawn > 0.05 && storm < 0.5) {
    const wFog = dawn * (1.0 - storm * 2.0)
    if (fogLenMul !== 1.0) atmo.uFog.value.x *= THREE.MathUtils.lerp(1.0, fogLenMul, wFog)
    if (fogBoostMul !== 1.0) atmo.uFog.value.y *= THREE.MathUtils.lerp(1.0, fogBoostMul, wFog)
    if (fogFalloffOverride > 0) atmo.uFog.value.w = THREE.MathUtils.lerp(atmo.uFog.value.w, fogFalloffOverride, wFog)
  }

  const mist = THREE.MathUtils.clamp((mistMix * 0.95 + dawn * 0.78 * (1.0 - rain * 0.5)) * mistScale, 0, 1)
  const cover = THREE.MathUtils.clamp(THREE.MathUtils.lerp(baseCover, 0.88, storm), 0.04, 0.94)
  const cirrus = THREE.MathUtils.clamp(THREE.MathUtils.lerp(baseCirrus, 0.06, storm), 0.04, 0.85)
  const crepuscular = THREE.MathUtils.clamp(
    (dawn * 1.15 + duskClock * 0.45) * godrayBoost * (1.0 - storm) * (1.0 - night),
    0,
    1.8,
  )

  const t = atmo.uTime.value
  const flashCycle = Math.sin(t * 0.47 + 1.3) * Math.sin(t * 1.13 + 0.7) * Math.sin(t * 3.7 + 2.1)
  const lightning = storm > 0.55 ? smoothstep(0.935, 0.995, flashCycle) * storm * 0.65 : 0.0

  const w = atmo.uWind.value
  const windSpeed = Math.min(45, Math.max(3, w.w)) * 0.00055
  const seed = skyOverhaulUniforms.uSkyCloud.value.w
  skyOverhaulUniforms.uSkyFx.value.set(
    (w.x * windSpeed + 0.0022) * SKY_CLOUD_DRIFT_SCALE,
    (w.z * windSpeed + 0.0014) * SKY_CLOUD_DRIFT_SCALE,
    crepuscular,
    lightning,
  )
  skyOverhaulUniforms.uSkyMood.value.set(twilight, dawn, blueHour, mist)
  skyOverhaulUniforms.uSkyCloud.value.set(storm, cover, cirrus, seed)

  skyOverhaulUniforms.uDayZenith.value.set(dayZenR, dayZenG, dayZenB, dayZenW)
  skyOverhaulUniforms.uDayHorizon.value.set(dayHorR, dayHorG, dayHorB, dayHorW)
  skyOverhaulUniforms.uDayCloudLit.value.set(dayLitR, dayLitG, dayLitB, dayLitW)
  skyOverhaulUniforms.uDayCloudMid.value.set(dayMidR, dayMidG, dayMidB, dayMidW)
  skyOverhaulUniforms.uDayCloudShd.value.set(dayShdR, dayShdG, dayShdB, dayShdW)
  skyOverhaulUniforms.uLunarParams.value.set(moonPhase, moonHaloRing, moonCloudGlow, milkyWayBoost)
  skyOverhaulUniforms.uDayCloudFx.value.set(rCloudX, rCloudZ, godrayBoost, cloudHeightMul)

  const dayAzOff = variant === 0 ? 0.0 : rMoonAz
  const dayElOff = variant === 0 ? 0.0 : rMoonEl
  if (blueHour > 0.2) {
    skyOverhaulUniforms.uMoonDir.value.set(-0.84 + dayAzOff * 0.35, 0.35 + dayElOff, 0.42 + dayAzOff * 0.6).normalize()
  } else {
    const nightAngle = ((hour + 4) % 24) * 0.12
    skyOverhaulUniforms.uMoonDir.value
      .set(
        -0.52 + 0.18 * Math.cos(nightAngle) + dayAzOff * 0.75,
        0.34 + dayElOff,
        -0.78 + 0.12 * Math.sin(nightAngle) - dayAzOff * 0.45,
      )
      .normalize()
  }
}

export const AAA_SKY_VERTEX_SHADER = `
out vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}
`

export const AAA_SKY_FRAGMENT_SHADER = `
out vec4 pc_fragColor;
#define gl_FragColor pc_fragColor
uniform mediump sampler3D uCloudVol;
uniform vec3 zenith, horizon, glow, cloudLit, cloudShade, uSun, uMoonDir;
uniform float sunUp, cover, uNight, uTime, uSkyOverhaul, uHasCloudVol;
uniform vec4 uSkyMood;     // x: twilight, y: dawn, z: blueHour, w: mist
uniform vec4 uSkyCloud;    // x: storm, y: cover, z: cirrus, w: seed
uniform vec4 uSkyFx;       // xy: drift, z: crepuscular, w: lightning
uniform vec4 uDayZenith;   // rgb + weight
uniform vec4 uDayHorizon;  // rgb + weight
uniform vec4 uDayCloudLit; // rgb + weight
uniform vec4 uDayCloudMid; // rgb + weight
uniform vec4 uDayCloudShd; // rgb + weight
uniform vec4 uLunarParams; // x: phase (0..1), y: haloRingAmt, z: moonCloudGlow, w: milkyWayBoost
uniform vec4 uDayCloudFx;  // xy: cloud world offset, z: godrayBoost, w: heightScale
in vec3 vDir;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for(int i = 0; i < 5; i++){
    s += a * noise(p);
    p = rot * p * 2.04 + vec2(17.1, 11.7);
    a *= 0.5;
  }
  return s;
}

vec3 hash3(vec3 p){
  p = fract(p * vec3(.1031, .1030, .0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

vec3 starLayer(vec3 dir, float px, float grid, float fill, float slope, float low, float vis, float sizeMul){
  vec3 a = abs(dir);
  vec3 f = a.x > a.y && a.x > a.z
    ? vec3(dir.yz / a.x, sign(dir.x))
    : a.y > a.z
      ? vec3(dir.xz / a.y, 3.0 * sign(dir.y))
      : vec3(dir.xy / a.z, 5.0 * sign(dir.z));
  vec2 g = (atan(f.xy) * 1.2732395 + 1.0) * 0.5 * grid, cell = floor(g);
  vec3 r = hash3(vec3(cell + 1.0, f.z + grid + 6.0));
  if (r.x > fill) return vec3(0.0);
  vec3 q = hash3(vec3(cell + 91.0, f.z + grid + 17.0));
  float cellAngle = 1.5707963 / grid;
  float mag = pow(q.x, slope);
  float size = min(px * (0.42 + 0.72 * mag) * sizeMul, cellAngle * 0.08);
  vec2 at = tan(((cell + 0.25 + 0.5 * r.yz) / grid * 2.0 - 1.0) * 0.7853982);
  float face = abs(f.z), side = sign(f.z);
  vec3 star = normalize(face < 2.0 ? vec3(side, at) : face < 4.0 ? vec3(at.x, side, at.y) : vec3(at, side));
  float d = length(dir - star) / size;
  float twinkle = 1.0 - (0.08 + 0.28 * low) * (0.5 + 0.5 * sin(uTime * (1.2 + 3.0 * q.y) + q.z * 40.0));
  float out1 = smoothstep(0.68 - 0.68 * mag, 0.98 - 0.52 * mag, vis);
  vec3 tint = q.z < 0.22 ? vec3(1.0, 0.76, 0.50) : q.z < 0.58 ? vec3(0.98, 0.97, 0.94) : vec3(0.72, 0.88, 1.0);
  return tint * exp(-d * d * 1.65) * (0.03 + 0.97 * mag) * twinkle * out1;
}

vec3 renderStarfield(vec3 dir, float towardMoon, float nightVis, float mwBoost, float moonPresence, float blueHourAmt){
  float px = max(0.5 * (length(dFdx(dir)) + length(dFdy(dir))), 1e-5);
  float low = 1.0 - smoothstep(0.04, 0.44, dir.y);
  float deepNight = smoothstep(0.20, 0.85, nightVis * (1.0 - blueHourAmt * 0.92));

  vec3 galNorm = normalize(vec3(0.74, 0.48, -0.47));
  vec3 galU = normalize(cross(vec3(0.0, 1.0, 0.0), galNorm));
  vec3 galV = cross(galNorm, galU);
  float across = dot(dir, galNorm);
  float along = atan(dot(dir, galV), dot(dir, galU));
  float band = exp(-across * across * 14.5);
  float mw = 0.0;
  float coreGlow = 0.0;
  float dustFissure = 0.0;
  if (band > 0.010 && mwBoost > 0.05 && deepNight > 0.05) {
    float coreElev = (1.0 - smoothstep(0.06, 0.46, dir.y)) * smoothstep(0.02, 0.14, dir.y);
    if (uHasCloudVol > 0.5) {
      vec3 gPos = vec3(along * 0.52, across * 0.52, 0.35);
      vec4 nA = textureLod(uCloudVol, gPos * 1.35, 0.0);
      vec4 nB = textureLod(uCloudVol, gPos * 3.15 + vec3(nA.a * 0.24, -nA.r * 0.20, 0.41), 0.0);
      vec4 nC = textureLod(uCloudVol, gPos * 6.80 - vec3(nB.g * 0.16, nA.b * 0.14, 0.72), 0.0);
      float riftWave = (nA.a - 0.5) * 0.14 + (nB.a - 0.5) * 0.05;
      float spineMask = exp(-pow((across + riftWave) / 0.052, 2.0));
      float darkRidges = 1.0 - abs(nB.a * 2.0 - 1.0);
      dustFissure = clamp(spineMask * (0.48 + 0.52 * smoothstep(0.25, 0.78, darkRidges)) + band * smoothstep(0.62, 0.90, nC.g) * 0.45, 0.0, 0.95);
      float starCloud = smoothstep(0.18, 0.82, nA.a * 0.48 + nB.a * 0.32 + nC.a * 0.20);
      mw = band * starCloud * (1.0 - dustFissure) * mwBoost * deepNight;
      coreGlow = band * coreElev * smoothstep(0.22, 0.78, nB.r * 0.6 + nA.r * 0.4) * (1.0 - dustFissure * 0.85) * mwBoost * deepNight;
    } else {
      vec2 g2 = vec2(along * 0.85, across * 2.2);
      float nA2 = fbm(g2 * 1.35);
      float nB2 = fbm(g2 * 2.8 + vec2(nA2 * 0.4, -nA2 * 0.3));
      float riftWave = (nA2 - 0.5) * 0.14 + (nB2 - 0.5) * 0.05;
      float spineMask = exp(-pow((across + riftWave) / 0.052, 2.0));
      float darkRidges = 1.0 - abs(nB2 * 2.0 - 1.0);
      dustFissure = clamp(spineMask * (0.48 + 0.52 * smoothstep(0.25, 0.78, darkRidges)), 0.0, 0.92);
      float starCloud = smoothstep(0.18, 0.82, nA2 * 0.6 + nB2 * 0.4);
      mw = band * starCloud * (1.0 - dustFissure) * mwBoost * deepNight;
      coreGlow = band * coreElev * smoothstep(0.22, 0.78, nB2 * 0.6 + nA2 * 0.4) * (1.0 - dustFissure * 0.85) * mwBoost * deepNight;
    }
  }

  vec3 s = starLayer(dir, px, 15.0, mix(0.38, 0.10, blueHourAmt), mix(5.8, 8.5, blueHourAmt), low, nightVis, 1.0) * 2.4;
  if (deepNight > 0.02) {
    s += starLayer(dir, px, 48.0, 0.28 + 0.42 * mw, 3.8, low, deepNight, 0.82) * 0.82 * deepNight;
    s += starLayer(dir, px, 118.0, 0.20 + 0.68 * mw, 2.5, low, deepNight, 0.68) * 0.56 * deepNight;
    s += starLayer(dir, px, 220.0, 0.14 + 0.80 * mw, 2.0, low, deepNight, 0.56) * 0.38 * deepNight;
  }

  vec3 mwOuter = vec3(0.012, 0.026, 0.064);
  vec3 mwMid = vec3(0.036, 0.044, 0.072);
  vec3 mwWarmCore = vec3(0.145, 0.076, 0.046);
  vec3 mwCol = mix(mwOuter, mwMid, smoothstep(0.15, 0.70, mw));
  s += (mwCol * mw + mwWarmCore * coreGlow * 0.62) * deepNight;

  float moonSuppress = 1.0 - 0.84 * moonPresence * smoothstep(0.96, 0.999, towardMoon);
  return s * smoothstep(0.03, 0.24, dir.y) * moonSuppress * nightVis;
}

float shellDist(float dirY, float hKm){
  float R = 6371.0;
  float y = max(dirY, 0.004);
  return sqrt(R * R * y * y + 2.0 * R * hKm + hKm * hKm) - R * y;
}

float hgPhase(float cosTheta, float g){
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.015), 1.5));
}

float remap01(float v, float lo, float hi){
  return clamp((v - lo) / max(hi - lo, 1e-4), 0.0, 1.0);
}

float sampleCloud3D(vec2 p, float hFrac, float cov, float storm, float sunset, float dawn, vec2 dayOff, float seed, bool detail){
  vec2 stretch = mix(vec2(1.0, 1.0), vec2(1.22, 0.86), clamp(sunset * 0.45 + dawn * 1.0, 0.0, 1.0));
  vec2 wp = (p * stretch + dayOff) * mix(0.115, 0.095, storm) + vec2(seed * 0.37, seed * 0.19);

  vec4 wTap = textureLod(uCloudVol, vec3(wp * 0.32, 0.19 + seed * 0.09), 0.0);
  vec4 wWarp = textureLod(uCloudVol, vec3(wp * 0.22 + vec2(0.31, 0.57), 0.67), 0.0);
  float weather = mix(wTap.r * 0.62 + wWarp.a * 0.38, wTap.r * 0.55 + wTap.g * 0.45, storm);

  vec3 uvw = vec3(wp * 1.10 + (wWarp.rg - 0.5) * 0.20, hFrac * mix(0.68, 0.92, storm) + 0.08);
  vec4 shape = textureLod(uCloudVol, uvw, 0.0);

  float topScale = clamp(0.46 + weather * 0.58 + storm * 0.18, 0.46, 1.0);
  float baseFlat = smoothstep(0.0, mix(0.11, 0.18, storm), hFrac);
  float topDome = 1.0 - smoothstep(topScale * 0.52, topScale, hFrac);
  float heightGrad = baseFlat * topDome;
  if (heightGrad < 0.005) return 0.0;

  float baseMass = mix(shape.r * 0.58 + shape.g * 0.42, shape.g * 0.58 + shape.r * 0.42, storm) * 0.68 + weather * 0.32;
  float lo = mix(0.76 - cov * 0.56, 0.56 - cov * 0.40, storm);
  float hi = lo + mix(0.18, 0.24, storm);
  float d = smoothstep(lo, hi, baseMass) * heightGrad;
  if (d < 0.004) return 0.0;

  if (detail) {
    vec4 eTap = textureLod(uCloudVol, vec3(wp * 2.65 + vec2(hFrac * 0.20, -hFrac * 0.15), hFrac * 1.45 + 0.37), 0.0);
    float hiFreq = eTap.b * 0.64 + eTap.g * 0.36;
    float erodeMask = mix(0.30 + 0.70 * hFrac, 0.92 - 0.48 * hFrac, storm);
    float erodeAmt = mix(0.36, 0.46, storm) * erodeMask * (1.0 - d * 0.55);
    d = remap01(d - (1.0 - hiFreq) * erodeAmt, 0.01, 0.56);
  }

  return clamp(d * mix(2.45, 3.10, storm), 0.0, 1.0);
}

void main(){
  vec3 dir = normalize(vDir);
  float up = clamp(dir.y, 0.0, 1.0);
  float toward = max(dot(dir, uSun), 0.0);

  // IDOK-1198: the fallback sky only exists in the program compiled with the overhaul off. Both paths in one program
  // inlined the starfield twice, and fxc (ANGLE D3D11) took 4.4 s to compile it; one path takes ~2.4 s.
  #ifndef SKY_OVERHAUL
  {
    vec3 col = mix(horizon, zenith, 1.0 - pow(1.0 - up, 3.2));
    float lift = smoothstep(-0.01, 0.1, dir.y);
    col = mix(col, glow, pow(toward, 6.0) * 0.5 * (1.0 - up * 0.6) * lift);
    if (uNight > 0.01 && dir.y > 0.0) col += renderStarfield(dir, toward, uNight, 0.4, 0.5, 0.0) * 0.8;
    float disc = smoothstep(0.9993, 0.9997, toward);
    col += mix(vec3(1.0, 0.93, 0.8) * 1.6 * sunUp, vec3(0.8, 0.86, 0.95) * uNight, uNight) * disc;
    col += vec3(0.5, 0.56, 0.7) * pow(toward, 400.0) * uNight * 0.5;
    if (dir.y > 0.0) {
      vec2 p = dir.xz / (dir.y + 0.12) * 1.6 + vec2(uTime * 0.004, uTime * 0.0015);
      float shape = fbm(p) + 0.18 * fbm(p * 3.1 - uTime * 0.006);
      float mask = smoothstep(1.02 - cover, 1.32 - cover * 0.6, shape) * smoothstep(0.03, 0.3, dir.y);
      vec3 cloud = mix(cloudShade, cloudLit, clamp(0.35 + 0.65 * pow(toward, 3.0) + (shape - 0.6), 0.0, 1.0));
      col = mix(col, cloud, mask * 0.88);
    }
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    return;
  }
  #endif

  // ==================== AAA DYNAMIC GUILIN SKY ENGINE V7 ====================
  float twilight = uSkyMood.x;
  float dawn = uSkyMood.y;
  float blueHour = uSkyMood.z;
  float mist = uSkyMood.w;
  float storm = uSkyCloud.x;
  float cloudCov = uSkyCloud.y;
  float cirrusAmt = uSkyCloud.z;
  float seed = uSkyCloud.w;
  vec2 drift = uSkyFx.xy;
  float crepuscular = uSkyFx.z;
  float lightning = uSkyFx.w;
  float sunset = twilight * (1.0 - dawn) * (1.0 - blueHour);
  float nightFull = smoothstep(0.45, 0.96, uNight) * (1.0 - blueHour * 0.92);
  float moonPhase = uLunarParams.x;
  float moonHaloRingAmt = uLunarParams.y;
  float moonCloudGlow = uLunarParams.z;
  float milkyWayBoost = uLunarParams.w;
  vec2 dayOff = uDayCloudFx.xy;
  float heightMul = uDayCloudFx.w;

  float dayClean = (1.0 - uNight) * (1.0 - storm) * (1.0 - twilight * 0.8) * (1.0 - mist * 0.65);
  vec3 clearZenith = mix(zenith, vec3(0.007, 0.092, 0.50), 0.78 * (1.0 - uNight) * (1.0 - storm) * (1.0 - mist * 0.45));
  vec3 clearMid = vec3(0.075, 0.34, 0.76);
  vec3 dawnZenith = vec3(0.24, 0.52, 0.54);
  vec3 sunsetZenith = vec3(0.014, 0.032, 0.125);
  vec3 blueZenith = vec3(0.0022, 0.024, 0.185);
  vec3 blueMid = vec3(0.012, 0.088, 0.38);
  vec3 stormZenith = vec3(0.010, 0.026, 0.052);
  vec3 stormRiftSky = vec3(0.32, 0.46, 0.58);
  vec3 nightZenith = vec3(0.0004, 0.0015, 0.0085);
  vec3 nightMid = vec3(0.0028, 0.010, 0.038);

  vec3 targetZenith = clearZenith;
  targetZenith = mix(targetZenith, dawnZenith, dawn * 0.94);
  targetZenith = mix(targetZenith, sunsetZenith, sunset * 0.96);
  targetZenith = mix(targetZenith, blueZenith, blueHour * 0.98);
  targetZenith = mix(targetZenith, stormZenith, storm * 0.98 * (1.0 - nightFull * 0.7));
  targetZenith = mix(targetZenith, nightZenith, nightFull * 0.96);
  targetZenith = mix(targetZenith, uDayZenith.rgb, uDayZenith.a * (1.0 - storm * 0.90));

  vec3 moodHorizon = horizon;
  moodHorizon = mix(moodHorizon, vec3(0.62, 0.84, 0.95), dayClean * 0.48);
  moodHorizon = mix(moodHorizon, vec3(0.64, 0.72, 0.70), dawn * 0.72 * (1.0 - storm));
  moodHorizon = mix(moodHorizon, vec3(0.76, 0.34, 0.20), sunset * (1.0 - smoothstep(0.02, 0.14, up)) * (1.0 - storm) * 0.65);
  vec3 blueHorClean = mix(vec3(0.018, 0.085, 0.30), uDayZenith.rgb * 2.2, uDayZenith.a * 0.55);
  moodHorizon = mix(moodHorizon, blueHorClean, blueHour * smoothstep(0.015, 0.082, up) * 0.96);
  moodHorizon = mix(moodHorizon, stormRiftSky, storm * (1.0 - nightFull * 0.7) * 0.98);
  moodHorizon = mix(moodHorizon, vec3(0.005, 0.014, 0.040), nightFull * smoothstep(0.008, 0.075, up) * 0.96);
  moodHorizon = mix(moodHorizon, uDayHorizon.rgb, uDayHorizon.a * (1.0 - smoothstep(0.01, 0.16, up)) * (1.0 - storm * 0.90));

  float rayExp = mix(2.75, 4.8, clamp(blueHour + nightFull * 0.75 + sunset * 0.45, 0.0, 1.0));
  float rayT = 1.0 - pow(1.0 - up, rayExp);
  vec3 col = mix(moodHorizon, targetZenith, rayT);

  col = mix(col, clearMid, exp(-pow((up - 0.22) / 0.22, 2.0)) * dayClean * 0.38);
  col = mix(col, blueMid, exp(-pow((up - 0.22) / 0.20, 2.0)) * blueHour * (1.0 - uDayZenith.a * 0.55) * 0.68);
  col = mix(col, nightMid, exp(-pow((up - 0.14) / 0.18, 2.0)) * nightFull * 0.42);
  col = mix(col, vec3(0.24, 0.24, 0.52), exp(-pow((up - 0.072) / 0.044, 2.0)) * blueHour * (1.0 - uDayZenith.a * 0.45) * 0.36);

  float venusBand = exp(-pow((up - 0.185) / 0.095, 2.0)) * smoothstep(0.03, 0.09, up);
  vec3 venusTint = mix(vec3(0.46, 0.18, 0.34), uDayCloudMid.rgb * 0.48, uDayCloudMid.a * 0.50);
  col = mix(col, venusTint, venusBand * sunset * (1.0 - storm * 0.85) * 0.58);
  col = mix(col, targetZenith, smoothstep(0.20, 0.44, up) * sunset * 0.88);

  float lift = smoothstep(0.0, 0.045, dir.y);
  float lowSunsetEnv = exp(-up * 12.5) * lift;
  float lowDawnEnv = exp(-up * 8.5) * lift;
  float mieDay = (pow(toward, 4.5) * 0.34 + pow(toward, 36.0) * 0.22) * dayClean * lift;
  col = mix(col, mix(glow, vec3(1.0, 0.96, 0.88), 0.45), clamp(mieDay, 0.0, 0.52));

  vec3 dawnWarmCol = mix(vec3(0.92, 0.66, 0.40), uDayHorizon.rgb, uDayHorizon.a * 0.65);
  col += dawnWarmCol * lowDawnEnv * (0.18 + 0.82 * pow(toward, 2.4)) * dawn * (1.0 - storm * 0.95) * 0.36;

  vec3 sunsetBurstCol = mix(vec3(1.32, 0.56, 0.11), uDayHorizon.rgb * 1.15, uDayHorizon.a * 0.60);
  col += sunsetBurstCol * lowSunsetEnv * (0.20 + 0.80 * pow(toward, 2.6)) * sunset * (1.0 - storm * 0.92) * 0.72;

  vec3 blueWarmCol = mix(vec3(0.98, 0.52, 0.28), uDayHorizon.rgb, uDayHorizon.a * 0.78);
  float blueEdge = exp(-up * 26.0) * smoothstep(0.0, 0.015, up);
  col += blueWarmCol * blueEdge * (0.28 + 0.72 * pow(toward, 2.0)) * blueHour * (1.0 - storm * 0.85) * 0.85;

  vec2 stormDir = normalize(vec2(-0.78, 0.62));
  float stormBreakAz = pow(0.5 + 0.5 * dot(normalize(dir.xz + vec2(1e-4)), stormDir), 1.25);
  float breakNoise = uHasCloudVol > 0.5
    ? (textureLod(uCloudVol, vec3(dir.xz * 0.65 + dayOff * 0.02, 0.25), 0.0).a - 0.5) * 0.048
    : (noise(dir.xz * 2.6 + dayOff * 0.08) - 0.5) * 0.048;
  float stormBreakBand = smoothstep(0.002, 0.025, up) * (1.0 - smoothstep(0.11 + breakNoise, 0.25 + breakNoise, up));
  vec3 silverBreak = mix(vec3(0.76, 0.88, 0.96), vec3(0.05, 0.08, 0.14), nightFull);
  col = mix(col, silverBreak, stormBreakBand * (0.48 + 0.52 * stormBreakAz) * storm * 0.94);

  float cityGlow = exp(-up * 22.0) * smoothstep(0.0, 0.016, up) * nightFull * (1.0 - storm * 0.5);
  vec3 cityCol = mix(vec3(0.055, 0.028, 0.013), uDayHorizon.rgb, uDayHorizon.a * 0.75);
  col += cityCol * cityGlow;

  float moonActive = smoothstep(0.04, 0.14, moonPhase);
  float starVis = clamp(nightFull + blueHour * 0.65, 0.0, 1.0) * (1.0 - storm * 0.96);
  float towardMoon = dot(dir, uMoonDir);
  if (starVis > 0.02 && dir.y > 0.01) {
    col += renderStarfield(dir, max(towardMoon, 0.0), starVis, milkyWayBoost, moonActive, blueHour);
  }

  float sunVis = sunUp * (1.0 - smoothstep(0.08, 0.32, storm)) * (1.0 - blueHour * 0.96);
  if (sunVis > 0.01 && dir.y > -0.01) {
    float sDisc = smoothstep(mix(0.99950, 0.9992, dawn), mix(0.99988, 0.99978, dawn), toward);
    float sHalo = pow(toward, mix(105.0, 48.0, dawn)) * mix(0.45, 0.22, dawn);
    vec3 sCol = mix(vec3(1.08, 0.98, 0.84), vec3(1.52, 0.82, 0.26), sunset);
    sCol = mix(sCol, vec3(1.05, 0.78, 0.50), dawn * 0.92);
    col += sCol * (sDisc * mix(1.30, 0.58, dawn) + sHalo) * sunVis * smoothstep(-0.005, 0.022, dir.y);
  }

  float totalCloudTrans = 1.0;
  float cirrusFieldAtRay = 0.0;
  if (dir.y > 0.004) {
    float horFade = smoothstep(0.010, 0.072, up);
    vec2 windOff = drift * uTime * 22.0;
    float thinMood = clamp(dawn * 0.74 + blueHour * 0.88 + nightFull * 0.68, 0.0, 1.0) * (1.0 - storm);

    vec3 litDay = vec3(1.65, 1.64, 1.62);
    vec3 midDay = vec3(0.74, 0.84, 0.96);
    vec3 shdDay = vec3(0.19, 0.32, 0.52);

    vec3 litDawn = vec3(1.18, 0.96, 0.78);
    vec3 midDawn = vec3(0.60, 0.58, 0.64);
    vec3 shdDawn = vec3(0.24, 0.28, 0.38);

    vec3 litSunset = vec3(1.85, 0.98, 0.24);
    vec3 midSunset = vec3(0.96, 0.24, 0.15);
    vec3 shdSunset = vec3(0.032, 0.038, 0.095);

    vec3 litBlue = mix(vec3(0.08, 0.14, 0.34), vec3(0.95, 0.46, 0.30), pow(toward, 1.8) * (1.0 - up * 0.60));
    vec3 midBlue = vec3(0.036, 0.072, 0.205);
    vec3 shdBlue = vec3(0.010, 0.026, 0.095);

    vec3 litStorm = vec3(0.46, 0.62, 0.76);
    vec3 midStorm = vec3(0.068, 0.125, 0.200);
    vec3 shdStorm = vec3(0.005, 0.014, 0.028);

    float moonFwd = pow(max(towardMoon, 0.0), 10.0) * moonActive;
    vec3 litNight = vec3(0.010, 0.022, 0.050) + vec3(0.34, 0.54, 0.84) * moonFwd * (0.45 + 0.85 * moonCloudGlow);
    vec3 midNight = vec3(0.004, 0.010, 0.026) + vec3(0.11, 0.20, 0.36) * moonFwd * moonCloudGlow;
    vec3 shdNight = vec3(0.0010, 0.0028, 0.0078);

    vec3 cLit = litDay;
    vec3 cMid = midDay;
    vec3 cShd = shdDay;
    cLit = mix(cLit, litDawn, dawn * 0.94);
    cMid = mix(cMid, midDawn, dawn * 0.94);
    cShd = mix(cShd, shdDawn, dawn * 0.94);
    cLit = mix(cLit, litSunset, sunset * 0.96);
    cMid = mix(cMid, midSunset, sunset * 0.96);
    cShd = mix(cShd, shdSunset, sunset * 0.96);
    cLit = mix(cLit, litBlue, blueHour * 0.96);
    cMid = mix(cMid, midBlue, blueHour * 0.96);
    cShd = mix(cShd, shdBlue, blueHour * 0.96);
    cLit = mix(cLit, litStorm, storm * 0.99);
    cMid = mix(cMid, midStorm, storm * 0.99);
    cShd = mix(cShd, shdStorm, storm * 0.99);
    cLit = mix(cLit, litNight, nightFull * 0.96);
    cMid = mix(cMid, midNight, nightFull * 0.96);
    cShd = mix(cShd, shdNight, nightFull * 0.96);

    cLit = mix(cLit, uDayCloudLit.rgb, uDayCloudLit.a * (1.0 - storm * 0.90));
    cMid = mix(cMid, uDayCloudMid.rgb, uDayCloudMid.a * (1.0 - storm * 0.90));
    cShd = mix(cShd, uDayCloudShd.rgb, uDayCloudShd.a * (1.0 - storm * 0.90));

    if (uHasCloudVol > 0.5) {
      float dCir = shellDist(up, 8.5);
      vec2 pCir = (dir.xz * dCir + dayOff * 1.4) * 0.019 + windOff * 0.04;
      vec2 cShear = vec2(pCir.x * 1.72 + pCir.y * 0.34, pCir.y * 0.62 - pCir.x * 0.22);
      vec2 cWarp = (textureLod(uCloudVol, vec3(cShear * 0.82, 0.44), 0.0).rg - 0.5) * 0.46;
      float cFib1 = textureLod(uCloudVol, vec3(cShear * 1.45 + cWarp, 0.72), 0.0).a;
      float cFib2 = textureLod(uCloudVol, vec3(cShear * 3.40 - cWarp * 1.2, 0.21), 0.0).b;
      cirrusFieldAtRay = cFib1 * 0.65 + cFib2 * 0.35;
      float cMask = smoothstep(0.56 - cirrusAmt * 0.22, 0.82 - cirrusAmt * 0.08, cirrusFieldAtRay) * cirrusAmt * horFade * 0.64;
      if (cMask > 0.004) {
        vec3 cirDay = vec3(1.16, 1.18, 1.22);
        vec3 cirDawn = mix(vec3(1.04, 0.88, 0.78), uDayCloudLit.rgb, uDayCloudLit.a * 0.65);
        vec3 cirSunset = mix(vec3(0.88, 0.36, 0.40), vec3(1.42, 0.74, 0.24), pow(toward, 1.4));
        cirSunset = mix(cirSunset, uDayCloudLit.rgb, uDayCloudLit.a * 0.65);
        vec3 cirBlue = mix(vec3(0.08, 0.14, 0.34), vec3(0.88, 0.42, 0.30), pow(toward, 1.9) * (1.0 - up * 0.68));
        cirBlue = mix(cirBlue, uDayCloudLit.rgb * 0.85, uDayCloudLit.a * 0.5);
        vec3 cirNight = vec3(0.010, 0.022, 0.050) + vec3(0.16, 0.28, 0.46) * pow(max(towardMoon, 0.0), 6.0) * moonActive;
        vec3 cirCol = cirDay;
        cirCol = mix(cirCol, cirDawn, dawn * 0.88);
        cirCol = mix(cirCol, cirSunset, sunset * 0.95);
        cirCol = mix(cirCol, cirBlue, blueHour * 0.95);
        cirCol = mix(cirCol, cirNight, nightFull * 0.95);
        float cirAlpha = cMask * (1.0 - storm * 0.96);
        col = mix(col, cirCol, cirAlpha);
        totalCloudTrans *= 1.0 - cirAlpha * 0.45;
      }

      float hBot = mix(mix(1.65, 1.05, storm), 2.25, thinMood);
      float hThick = mix(mix(1.55, 2.15, storm), 0.62, thinMood) * heightMul;
      float hTop = hBot + hThick;
      float t0 = shellDist(up, hBot);
      float t1 = shellDist(up, hTop);
      float tMid = 0.5 * (t0 + t1);
      vec2 pMid = dir.xz * tMid + windOff;
      int stepCount = storm > 0.5 ? 16 : 22;
      float fSteps = float(stepCount);
      float stepLen = (t1 - t0) / fSteps;
      float sliceDepth = min(stepLen, mix(0.32, 0.42, storm));

      float cosTheta = dot(dir, uSun);
      float phase = hgPhase(cosTheta, 0.82) * 0.70 + hgPhase(cosTheta, -0.28) * 0.30;
      float silverRim = clamp(phase * 2.1, 0.25, 3.2);

      float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float shelfOpen = storm * (1.0 - smoothstep(0.115 + breakNoise * 1.6, 0.245 + breakNoise * 1.6, up)) * (0.45 + 0.55 * stormBreakAz);
      float covLocal = clamp(cloudCov - shelfOpen * 0.85, 0.02, 0.94);

      vec3 accumCol = vec3(0.0);
      float trans = 1.0;

      // IDOK-1198: a runtime trip count keeps fxc (ANGLE D3D11) from unrolling 22 steps x 4 sampleCloud3D calls, which
      // took ~6 s to compile on Windows. uCloudVol has no mipmaps, so textureLod(.., 0.0) samples the same texels and
      // needs no derivatives inside the loop.
      for (int i = 0; i < stepCount; i++) {
        float fi = (float(i) + dither) / fSteps;
        float tRay = t0 + (t1 - t0) * fi;
        vec2 pRay = dir.xz * tRay + windOff;
        vec2 pSample = mix(pMid, pRay, mix(0.64, 0.80, storm));
        float d = sampleCloud3D(pSample, fi, covLocal, storm, sunset, dawn, dayOff, seed, true);
        if (d > 0.006) {
          vec2 sunStep = uSun.xz * mix(0.42, 0.55, storm);
          float dS1 = sampleCloud3D(pSample + sunStep * 0.45, clamp(fi + max(uSun.y, 0.10) * 0.18, 0.0, 1.0), covLocal, storm, sunset, dawn, dayOff, seed, false);
          float dS2 = sampleCloud3D(pSample + sunStep * 1.35, clamp(fi + max(uSun.y, 0.10) * 0.44, 0.0, 1.0), covLocal, storm, sunset, dawn, dayOff, seed, false);
          float dS3 = sampleCloud3D(pSample + sunStep * 2.65, clamp(fi + max(uSun.y, 0.10) * 0.76, 0.0, 1.0), covLocal, storm, sunset, dawn, dayOff, seed, false);
          float opticalSun = dS1 * 0.55 + dS2 * 0.80 + dS3 * 1.05;

          float sigma = mix(2.2, 3.6, storm);
          float beer1 = exp(-opticalSun * sigma);
          float beer2 = exp(-opticalSun * sigma * 0.28) * 0.55;
          float multiScatter = max(beer1, beer2);
          float powder = mix(0.32, 1.0, 1.0 - exp(-d * mix(2.6, 4.4, storm)));
          float heightAmb = mix(0.14, 1.0, smoothstep(0.04, 0.72, fi));

          float dayLit = (1.0 - storm) * (1.0 - sunset * 0.80) * (multiScatter * powder * heightAmb * mix(1.08, silverRim, 0.36));
          float sunUnder = pow(1.0 - fi, 1.75) * (0.24 + 0.76 * pow(toward, 1.45)) * (1.0 - d * 0.32);
          float sunsetRim = exp(-dS1 * 3.4) * (1.0 - fi * 0.58) * (0.30 + 0.70 * pow(toward, 1.75));
          float stormFoldContrast = smoothstep(0.18, 0.86, 1.0 - d * 0.72) * (0.35 + 0.65 * fi);
          float shelfRimLit = storm * (1.0 - smoothstep(0.09, 0.28, up)) * (1.0 - fi * 0.65) * (0.45 + 0.55 * stormBreakAz) * 0.82;
          float stormLit = storm * (beer1 * heightAmb * 0.75 + stormFoldContrast * 0.58 + shelfRimLit);
          float nightRim = nightFull * moonFwd * exp(-d * 2.2) * (0.45 + 0.55 * moonCloudGlow);

          float midWeight = clamp(
            dayLit * 1.18 + sunset * (sunUnder * 1.15 + beer2 * 0.42) + dawn * (sunUnder * 0.85 + multiScatter * 0.45) + stormLit * 1.05 + nightRim * 1.2,
            0.0,
            1.0
          );
          float hiWeight = clamp(
            pow(clamp(dayLit * 0.98, 0.0, 1.35), 1.35) + sunset * (sunsetRim * 1.25 + pow(sunUnder, 1.5) * 0.92) + dawn * (sunUnder * 0.72) + pow(clamp(stormLit, 0.0, 1.0), 1.9) + pow(clamp(nightRim, 0.0, 1.0), 1.4),
            0.0,
            1.0
          );

          vec3 sampleCol = mix(cShd, cMid, midWeight);
          sampleCol = mix(sampleCol, cLit, hiWeight);

          vec3 rimBoost = mix(vec3(0.48, 0.52, 0.56), vec3(1.55, 0.78, 0.14), sunset) * (1.0 - nightFull * 0.95) * (1.0 - storm * 0.82);
          sampleCol += rimBoost * beer1 * (1.0 - d * 0.58) * clamp(silverRim - 0.36, 0.0, 1.75) * 0.58;
          if (lightning > 0.01) {
            float boltCell = smoothstep(0.62, 0.90, textureLod(uCloudVol, vec3(pSample * 0.025 + vec2(0.31, 0.72), 0.5), 0.0).r);
            sampleCol += vec3(0.55, 0.74, 1.05) * lightning * boltCell * (1.0 - fi * 0.55) * 1.25;
          }

          float stepAlpha = 1.0 - exp(-d * sliceDepth * mix(3.4, 4.2, storm));
          accumCol += trans * sampleCol * stepAlpha;
          trans *= 1.0 - stepAlpha;
          if (trans < 0.025) break;
        }
      }

      float cloudAlpha = (1.0 - trans) * horFade;
      totalCloudTrans *= 1.0 - cloudAlpha * mix(0.88, 0.65, thinMood);
      if (cloudAlpha > 0.002) {
        vec3 cloudFinal = accumCol / max(1.0 - trans, 1e-4);
        float distHaze = (1.0 - smoothstep(0.012, mix(0.11, 0.045, storm), up)) * mix(0.34, 0.10, storm);
        cloudFinal = mix(cloudFinal, moodHorizon, distHaze);
        col = mix(col, cloudFinal, cloudAlpha * mix(0.98, 0.88, thinMood));
      }

      if (mist > 0.04 && up < 0.15) {
        float mBand = smoothstep(0.003, 0.028, up) * (1.0 - smoothstep(0.062, 0.140, up));
        vec2 mCoord = dir.xz * 0.85 + vec2(uTime * 0.0018, -uTime * 0.0012) + dayOff * 0.03;
        float mWave = textureLod(uCloudVol, vec3(mCoord, up * 5.2 + 0.15), 0.0).a;
        float mRibbons = smoothstep(0.34, 0.74, mWave * 0.70 + 0.30 * sin(up * 68.0 + mWave * 4.2));
        vec3 mistCol = mix(vec3(0.68, 0.82, 0.84), vec3(0.96, 0.84, 0.68), pow(toward, 2.0) * dawn * 0.58);
        col = mix(col, mistCol, mBand * mRibbons * mist * 0.48 * (1.0 - nightFull * 0.7));
      }

      if (storm > 0.22 && up < 0.28) {
        float vBand = smoothstep(0.0, 0.035, up) * (1.0 - smoothstep(0.175 + breakNoise, 0.265 + breakNoise, up));
        vec2 stormSide = vec2(-stormDir.y, stormDir.x);
        float lateral = dot(normalize(dir.xz + vec2(1e-4)), stormSide);
        float slantA = lateral * 1.85 - up * 0.72;
        float slantB = lateral * 4.10 - up * 1.60;
        float sA = textureLod(uCloudVol, vec3(slantA + dayOff.x * 0.02, up * 0.35 - uTime * 0.010, 0.33), 0.0).a;
        float sB = textureLod(uCloudVol, vec3(slantB - dayOff.y * 0.02, up * 0.65 - uTime * 0.016, 0.71), 0.0).a;
        float curtainField = smoothstep(0.34, 0.80, sA * 0.64 + sB * 0.36);
        float virgaMask = curtainField * vBand * storm * (0.35 + 0.65 * stormBreakAz) * smoothstep(0.05, 0.45, totalCloudTrans);
        vec3 virgaShade = mix(vec3(0.14, 0.22, 0.31), vec3(0.01, 0.015, 0.025), nightFull);
        col = mix(col, virgaShade, virgaMask * 0.52);
      }

      if (crepuscular > 0.06 && storm < 0.15 && up < max(uSun.y + 0.08, 0.32)) {
        float sunLo = max(uSun.y - 0.20, 0.0);
        float sunHi = max(uSun.y + 0.06, sunLo + 0.01);
        float belowSun = 1.0 - smoothstep(sunLo, sunHi, up);
        vec2 sunHor = normalize(uSun.xz + vec2(1e-4));
        vec2 sunPerp = vec2(-sunHor.y, sunHor.x);
        vec2 dirHor = normalize(dir.xz + vec2(1e-4));
        float azForward = max(dot(dirHor, sunHor), 0.0);
        float azOffset = dot(dirHor, sunPerp);
        float azCone = pow(azForward, mix(5.0, 3.4, dawn)) * smoothstep(0.002, 0.032, up);
        if (azCone * belowSun > 0.012) {
          float beamCoord = azOffset * 2.6 + (uSun.y - up) * 1.65;
          float b1 = textureLod(uCloudVol, vec3(beamCoord + dayOff.x * 0.03, 0.22, 0.54), 0.0).a;
          float b2 = textureLod(uCloudVol, vec3(beamCoord * 2.4 - 0.17, 0.61, 0.28), 0.0).a;
          float shaft = pow(smoothstep(0.38, 0.78, b1 * 0.62 + b2 * 0.38), 1.25);
          vec3 beamCol = mix(vec3(1.18, 0.88, 0.48), vec3(1.24, 0.60, 0.20), sunset);
          beamCol = mix(beamCol, uDayCloudLit.rgb * 0.92, uDayCloudLit.a * 0.40);
          col += beamCol * azCone * belowSun * shaft * crepuscular * (0.42 + 0.58 * totalCloudTrans) * mix(0.18, 0.34, dawn);
        }
      }
    } else {
      vec2 p2 = dir.xz / (dir.y + 0.14) * 1.45 + drift * uTime * 3.0 + dayOff * 0.08;
      float shape2 = fbm(p2) * 0.72 + fbm(p2 * 2.4 - vec2(uTime * 0.005, -uTime * 0.003)) * 0.28;
      float mask2 = smoothstep(0.74 - cloudCov * 0.36, 0.96 - cloudCov * 0.16, shape2) * horFade;
      if (mask2 > 0.004) {
        float litT = clamp(0.28 + 0.52 * pow(toward, 2.2) + (shape2 - 0.52) * 0.75, 0.0, 1.0);
        vec3 cloud2 = mix(cShd, cMid, smoothstep(0.0, 0.55, litT));
        cloud2 = mix(cloud2, cLit, smoothstep(0.45, 1.0, litT));
        float distHaze2 = (1.0 - smoothstep(0.012, mix(0.11, 0.045, storm), up)) * mix(0.34, 0.10, storm);
        cloud2 = mix(cloud2, moodHorizon, distHaze2);
        float alpha2 = mask2 * mix(0.84, 0.68, thinMood);
        col = mix(col, cloud2, alpha2);
        totalCloudTrans *= 1.0 - alpha2 * 0.65;
      }
    }
  }

  // 4) 100% PURE-ADDITIVE SOFTLY BLURRED REALISTIC MOON + ASYMMETRIC CLOUD-BROKEN 22° ICE HALO!
  float moonVis = clamp(smoothstep(0.24, 0.70, uNight) + blueHour * 0.96, 0.0, 1.0) * (1.0 - storm * 0.94) * moonActive;
  if (moonVis > 0.01 && dir.y > 0.01) {
    vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
    vec3 mUp = cross(uMoonDir, mRight);
    vec2 mOff = vec2(dot(dir - uMoonDir, mRight), dot(dir - uMoonDir, mUp));
    float mAng = length(mOff);
    float mR = mix(0.0096, 0.0084, blueHour);
    float limbSoft = 1.0 - smoothstep(mR * 0.58, mR * 1.24, mAng);

    vec2 sunInMoon = vec2(dot(uSun - uMoonDir, mRight), dot(uSun - uMoonDir, mUp));
    vec2 litAxis = blueHour > 0.25 ? normalize(sunInMoon + vec2(1e-4)) : normalize(vec2(0.88, -0.30));
    float proj = dot(mOff / mR, litAxis);
    float phaseCut = mix(0.55, -0.92, moonPhase);
    float phaseLit = smoothstep(phaseCut - 0.26, phaseCut + 0.30, proj);
    if (moonPhase < 0.36) {
      float shift = mix(0.42, 0.68, moonPhase / 0.36);
      float innerCut = 1.0 - smoothstep(mR * 0.60, mR * 1.12, length(mOff + litAxis * (mR * shift)));
      phaseLit = clamp(1.0 - innerCut * 1.05, 0.0, 1.0);
    }

    float mareTex = 0.94;
    if (uHasCloudVol > 0.5) {
      vec4 mariaTap = textureLod(uCloudVol, vec3(mOff / mR * 0.36 + 0.5, 0.22), 0.0);
      mareTex = mix(0.84, 1.04, smoothstep(0.25, 0.78, mariaTap.a * 0.7 + mariaTap.r * 0.3));
    }
    float earthshine = 0.010 * nightFull * limbSoft;

    vec3 moonTint = mix(vec3(0.95, 0.97, 1.02), vec3(1.02, 0.98, 0.90), blueHour * 0.32);
    float moonBright = mix(1.08, 1.18, blueHour);
    float cloudVeil = mix(0.28, 1.0, totalCloudTrans);
    vec3 moonRad = moonTint * (phaseLit * mareTex * moonBright + earthshine) * limbSoft * cloudVeil;

    float tightBloom = exp(-mAng / (mR * 2.3)) * mix(0.42, 0.32, blueHour);
    float aureole = exp(-mAng / (mR * 7.6)) * mix(0.15, 0.085, blueHour);
    float haloR = mix(0.068, 0.032, blueHour);
    float haloW = mix(0.018, 0.009, blueHour);
    float rDelta = mAng - haloR;
    float sigma = rDelta < 0.0 ? haloW * 0.62 : haloW * 1.65;
    float rawRing = exp(-(rDelta * rDelta) / (2.0 * sigma * sigma));
    float cloudBreak = 0.6;
    float wispMix = 0.52;
    if (uHasCloudVol > 0.5) {
      vec2 swirlUv = mOff * 2.8 + vec2(uTime * 0.002, -uTime * 0.001) + dayOff * 0.03;
      float wispA = textureLod(uCloudVol, vec3(swirlUv, 0.76), 0.0).a;
      float wispB = textureLod(uCloudVol, vec3(swirlUv * 2.3 + vec2(0.41, 0.19), 0.28), 0.0).a;
      cloudBreak = smoothstep(0.18, 0.84, cirrusFieldAtRay * 0.50 + wispA * 0.32 + wispB * 0.18);
      wispMix = wispA * 0.6 + wispB * 0.4;
    }
    float brokenRing = rawRing * mix(0.22, 1.25, cloudBreak) * moonHaloRingAmt * mix(0.26, 0.13, blueHour);

    float lowerWisp = (1.0 - smoothstep(-0.095, 0.03, mOff.y)) * (1.0 - smoothstep(0.025, 0.16, mAng))
      * smoothstep(0.34, 0.78, wispMix) * moonHaloRingAmt * (1.0 - blueHour * 0.75) * 0.26;
    float moonCloudScatter = pow(max(towardMoon, 0.0), 14.0) * (1.0 - totalCloudTrans) * 0.38 * moonCloudGlow;

    vec3 iceHaloTint = mix(vec3(0.46, 0.68, 0.96), vec3(0.55, 0.76, 1.0), blueHour);
    vec3 haloRad = iceHaloTint * (tightBloom * cloudVeil + aureole + brokenRing + lowerWisp + moonCloudScatter);

    float elevVis = smoothstep(0.01, 0.055, dir.y);
    col += (moonRad + haloRad) * moonVis * elevVis;
  }

  vec3 excess = max(col - vec3(0.90), vec3(0.0));
  col = min(col, vec3(0.90)) + excess / (vec3(1.0) + excess * 1.15);

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`
