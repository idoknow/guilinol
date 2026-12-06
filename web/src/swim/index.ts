/**
 * Swimming system coordinator (`web/src/swim/index.ts`, IDOK-951).
 *
 * Bridges the pure water sampler + fixed-step swim state machine with Three.js poses,
 * instanced water splash/ripple/bubble FX, planar water shader ripples, oxygen HUD, and WebAudio SFX.
 */

import './swim.css'
import type * as THREE from 'three'
import type {Stream} from '../stream'
import type {AvatarRig} from '../walk/avatar-rig'
import {walkConfig as cfg} from '../walk/config'
import type {createPhysics} from '../walk/physics'
import {createSwimAudio} from './audio'
import {createSwimFx} from './fx'
import {createSwimHud, WALK_SWIM_OXYGEN_EVENT} from './oxygen-hud'
import {applySwimPose, clearSwimPose} from './pose'
import {createSwimController, type SwimStepResult} from './state'
import {
  DEFAULT_SWIM_CONFIG,
  DRY_WATER_SAMPLE,
  type ShoreClimbTarget,
  type SwimConfig,
  type SwimInput,
  type SwimPhase,
  type SwimProbe,
  type SwimSnapshot,
  type WaterSample,
} from './types'
import {isDryAboveWater, sampleTileWater} from './water-query'

export * from './types'
export * from './water-query'
export * from './state'
export * from './pose'
export * from './oxygen-hud'

type Physics = Awaited<ReturnType<typeof createPhysics>>

export interface SwimSystemDeps {
  readonly scene: THREE.Scene
  readonly sim: Physics
  readonly stream: Stream
  readonly figure: THREE.Group
  readonly traveller?: THREE.Object3D
  readonly rig: AvatarRig
  readonly enabled?: boolean
  readonly config?: Partial<SwimConfig>
  readonly onToast?: (text: string, ms?: number) => void
}

export interface SwimSystemHandle {
  readonly enabled: boolean
  readonly active: boolean
  readonly phase: SwimPhase
  /** Samples water and dry-bridge support at (x, z, footY). */
  sampleAt(x: number, z: number, footY: number): {water: WaterSample; onDryBridge: boolean}
  /** Advances one fixed physics substep (1/60s). */
  stepFixed(
    dt: number,
    pos: {x: number; footY: number; z: number},
    vel: {vx: number; vy: number; vz: number},
    input: SwimInput,
  ): SwimStepResult
  /** Updates visuals, FX, HUD, underwater veil, and DOM dataset once per rendered frame. */
  present(dt: number, x: number, z: number, facingYaw: number, cameraPos: THREE.Vector3, isWalkActive: boolean): void
  /** Applies procedural swimming pose during `follow()`. Returns true if swim owns the figure pose this frame. */
  applyPose(x: number, z: number, facingYaw: number): boolean
  /** Clears procedural swim pose when leaving swimming/wading/walking. */
  clearPose(): void
  /** Attempts to climb onto the nearest climbable dry bank/dock. */
  climbShore(): boolean
  /** Returns active shore climb prompt for `interact-arbiter.ts`, if any. */
  getShorePrompt(): {label: string; distance: number} | null
  /** Returns effective floor Y for underwater camera clamping (NaN when not diving/submerged). */
  getUnderwaterCameraFloorY(): number
  /** Resets swimming state & clears FX/HUD (teleport, respawn, vehicle mount, mode exit). */
  reset(): void
  /** Debug/test helper to override oxygen value. */
  setOxygen(sec: number, exhausted?: boolean): ReturnType<ReturnType<typeof createSwimController>['setOxygen']>
  getSnapshot(): SwimSnapshot
  getProbe(): SwimProbe
  getFxCounts(): {rings: number; drops: number; bubbles: number; visible: boolean}
  dispose(): void
}

const CLIMB_ANGLES = [0, 0.42, -0.42, 0.85, -0.85] as const
const CLIMB_DISTANCES = [1.05, 1.55, 2.15, 2.75] as const

export function createSwimSystem(deps: SwimSystemDeps): SwimSystemHandle {
  const {scene, sim, stream, figure, traveller, rig, onToast} = deps
  const enabled = deps.enabled !== false
  const controller = createSwimController(deps.config)
  const fx = createSwimFx(scene)
  const hud = createSwimHud()
  const audio = createSwimAudio()

  let lastDomPhase: SwimPhase = 'dry'
  let lastPoseOwned = false
  let lastEmergencyToastAt = -Infinity
  let lastOxygenEmitKey = ''
  let climbProbeThrottle = 0
  let cachedClimbCandidate: ShoreClimbTarget | null = null

  function sampleRawWater(x: number, z: number): WaterSample {
    const tile = sim.tileAt(x, z)
    const data = tile && stream.loaded.get(tile)
    if (!tile || !data) return DRY_WATER_SAMPLE
    return sampleTileWater(x, z, {
      tileX: tile.x,
      tileZ: tile.z,
      water: data.water,
      bed: data.underlay,
    })
  }

  function sampleDrySupportAboveWater(x: number, z: number, footY: number, waterY: number): number | null {
    if (sim.locked) return null
    const origin = footY + 0.65
    const deck = sim.surface(x, z, 'deck', origin, 2.4)
    if (deck && deck.y >= waterY + 0.08) return deck.y
    const lm = sim.surface(x, z, 'landmark', origin, 2.4)
    if (lm && lm.slope <= cfg.slope && lm.y >= waterY + 0.08) return lm.y
    const sw = sim.surface(x, z, 'sidewalk', origin, 2.4)
    if (sw && sw.slope <= cfg.slope && sw.y >= waterY + 0.08) return sw.y
    const rd = sim.surface(x, z, 'road', origin, 2.4)
    if (rd && rd.slope <= cfg.slope && rd.y >= waterY + 0.08) return rd.y
    return null
  }

  function sampleAt(x: number, z: number, footY: number): {water: WaterSample; onDryBridge: boolean} {
    const water = sampleRawWater(x, z)
    if (!water.inWater) return {water: DRY_WATER_SAMPLE, onDryBridge: true}
    const dryY = sampleDrySupportAboveWater(x, z, footY, water.waterY)
    const onDryBridge = isDryAboveWater(footY, water, dryY)
    return {water, onDryBridge}
  }

  function probeShoreClimb(
    x: number,
    z: number,
    waterY: number,
    dirX: number,
    dirZ: number,
    facingYaw: number,
  ): ShoreClimbTarget | null {
    if (sim.locked || !Number.isFinite(waterY)) return null
    const dirLen = Math.hypot(dirX, dirZ)
    const baseAngle = dirLen > 0.1 ? Math.atan2(dirX, dirZ) : Math.atan2(-Math.sin(facingYaw), -Math.cos(facingYaw))
    const maxRise = controller.config.maxClimbRise
    let best: ShoreClimbTarget | null = null

    for (const dist of CLIMB_DISTANCES) {
      for (const aOff of CLIMB_ANGLES) {
        const ang = baseAngle + aOff
        const cx = x + Math.sin(ang) * dist
        const cz = z + Math.cos(ang) * dist
        if (!sim.withinBounds(cx, cz)) continue

        const wSample = sampleRawWater(cx, cz)
        // Check dry ground or pier/deck/sidewalk/landmark above waterline.
        const origin = waterY + maxRise + 0.5
        const reach = maxRise + 1.0
        const deck = sim.surface(cx, cz, 'deck', origin, reach)
        const lm = sim.surface(cx, cz, 'landmark', origin, reach)
        const sw = sim.surface(cx, cz, 'sidewalk', origin, reach)
        const rd = sim.surface(cx, cz, 'road', origin, reach)
        const gr = sim.surface(cx, cz, 'ground', origin, reach)

        let chosen: {y: number; slope: number} | null = null
        for (const cand of [deck, lm, sw, rd, gr]) {
          if (!cand || cand.slope > cfg.slope) continue
          const rise = cand.y - waterY
          if (rise < -0.12 || rise > maxRise) continue
          if (wSample.inWater && cand.y < wSample.waterY + 0.10) continue
          if (!chosen || cand.y > chosen.y) chosen = cand
        }
        if (!chosen) continue
        if (wSample.inWater && chosen.y < wSample.waterY + 0.10) continue
        if (sim.insideHouse(cx, cz, chosen.y + 0.5)) continue
        if (!sim.freeCapsule(cx, chosen.y + cfg.height / 2 + 0.06, cz)) continue

        const rise = chosen.y - waterY
        const score = dist + Math.abs(aOff) * 0.7
        if (!best || score < best.dist) {
          best = {
            x: cx,
            y: chosen.y,
            z: cz,
            dist,
            rise,
            yaw: Math.atan2(-(cx - x), -(cz - z)),
          }
        }
      }
      if (best) break
    }
    return best
  }

  function syncDomPhase(phase: SwimPhase): void {
    if (typeof document === 'undefined') return
    if (phase === lastDomPhase) return
    lastDomPhase = phase
    if (phase === 'dry') {
      delete document.body.dataset.swim
    } else {
      document.body.dataset.swim = phase
    }
    window.dispatchEvent(new CustomEvent('walk:swim', {detail: {phase}}))
  }

  function emitOxygenEvent(snap: SwimSnapshot): void {
    const ox = snap.oxygen
    const key = `${Math.round(ox.ratio * 200)}|${ox.tone}|${ox.visible ? 1 : 0}|${ox.emergencySurfacing ? 1 : 0}`
    if (key === lastOxygenEmitKey) return
    lastOxygenEmitKey = key
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(WALK_SWIM_OXYGEN_EVENT, {detail: ox}))
    }
  }

  function stepFixed(
    dt: number,
    pos: {x: number; footY: number; z: number},
    vel: {vx: number; vy: number; vz: number},
    input: SwimInput,
  ): SwimStepResult {
    if (!enabled) {
      const snap = controller.getSnapshot()
      return {
        snapshot: snap,
        moveX: 0,
        moveZ: 0,
        resolvedFootY: pos.footY,
        vx: vel.vx,
        vz: vel.vz,
        vy: vel.vy,
        justClimbedOut: false,
        climbLandPos: null,
        triggeredEmergencySurface: false,
        events: [],
      }
    }

    const {water, onDryBridge} = sampleAt(pos.x, pos.z, pos.footY)
    const ceilingY = water.inWater && !onDryBridge ? sim.waterCeiling(pos.x, pos.z, water.waterY) : Infinity
    const curPhase = controller.getSnapshot().phase

    // Throttle shore-climb ray probes to ~10 Hz (or immediate on jumpPulse) for minimal CPU cost.
    if (curPhase === 'surface' || curPhase === 'wading') {
      climbProbeThrottle -= dt
      if (climbProbeThrottle <= 0 || input.jumpPulse) {
        climbProbeThrottle = 0.1
        cachedClimbCandidate = water.inWater
          ? probeShoreClimb(pos.x, pos.z, water.waterY, input.wishX, input.wishZ, input.facingYaw)
          : null
      }
    } else {
      cachedClimbCandidate = null
      climbProbeThrottle = 0
    }

    const result = controller.step(
      dt,
      {
        x: pos.x,
        z: pos.z,
        footY: pos.footY,
        incomingVx: vel.vx,
        incomingVy: vel.vy,
        incomingVz: vel.vz,
        water,
        onDryBridge,
        ceilingY,
        climbCandidate: cachedClimbCandidate,
      },
      input,
    )

    for (const ev of result.events) {
      fx.emit(ev)
      audio.playEvent(ev)
      if (ev.kind === 'breach' && ev.power > 1.1) {
        audio.playGasp()
      }
    }

    if (result.triggeredEmergencySurface) {
      const now = typeof performance !== 'undefined' ? performance.now() : 0
      if (now - lastEmergencyToastAt > 2500) {
        lastEmergencyToastAt = now
        onToast?.('氧气耗尽，正在自动上浮换气', 2200)
      }
    }

    return result
  }

  function present(
    dt: number,
    x: number,
    z: number,
    _facingYaw: number,
    cameraPos: THREE.Vector3,
    isWalkActive: boolean,
  ): void {
    const snap = controller.getSnapshot()
    if (!enabled || !isWalkActive) {
      syncDomPhase('dry')
      hud.hide()
      fx.update(dt, {...snap, inWater: false, phase: 'dry'}, x, z)
      return
    }

    syncDomPhase(snap.phase)
    fx.update(dt, snap, x, z, cameraPos)
    hud.updateOxygen(snap.oxygen)
    emitOxygenEvent(snap)

    const cameraSubDepth =
      snap.inWater && Number.isFinite(snap.waterY) && cameraPos.y < snap.waterY
        ? snap.waterY - cameraPos.y
        : 0
    hud.updateUnderwater(cameraSubDepth, snap.oxygen.tone)
  }

  function applyPose(x: number, z: number, facingYaw: number): boolean {
    const snap = controller.getSnapshot()
    const ownsPose =
      enabled && (snap.phase === 'surface' || snap.phase === 'diving' || snap.phase === 'climbing')
    if (ownsPose) {
      applySwimPose(figure, traveller, rig, snap, facingYaw, x, z)
      lastPoseOwned = true
      return true
    }
    if (lastPoseOwned) {
      clearSwimPose(figure, traveller, rig)
      lastPoseOwned = false
    }
    return false
  }

  function clearPose(): void {
    if (lastPoseOwned) {
      clearSwimPose(figure, traveller, rig)
      lastPoseOwned = false
    }
  }

  function climbShore(): boolean {
    if (!enabled) return false
    return controller.requestClimbShore()
  }

  function getShorePrompt(): {label: string; distance: number} | null {
    if (!enabled) return null
    const snap = controller.getSnapshot()
    if ((snap.phase !== 'surface' && snap.phase !== 'wading') || !snap.climbTarget) return null
    return {label: '上岸', distance: snap.climbTarget.dist}
  }

  function getUnderwaterCameraFloorY(): number {
    const snap = controller.getSnapshot()
    if (!enabled || !snap.inWater || !Number.isFinite(snap.bedY)) return NaN
    if (snap.phase === 'diving') return snap.bedY
    return NaN
  }

  function reset(): void {
    controller.reset()
    cachedClimbCandidate = null
    climbProbeThrottle = 0
    clearPose()
    fx.clear()
    hud.hide()
    syncDomPhase('dry')
    lastOxygenEmitKey = ''
  }

  function dispose(): void {
    reset()
    fx.dispose()
    hud.dispose()
    audio.dispose()
  }

  return {
    enabled,
    get active() {
      return enabled && controller.getSnapshot().phase !== 'dry'
    },
    get phase() {
      return controller.getSnapshot().phase
    },
    sampleAt,
    stepFixed,
    present,
    applyPose,
    clearPose,
    climbShore,
    getShorePrompt,
    getUnderwaterCameraFloorY,
    reset,
    setOxygen: (sec, exhausted) => {
      const ox = controller.setOxygen(sec, exhausted)
      hud.updateOxygen(ox)
      emitOxygenEvent(controller.getSnapshot())
      return ox
    },
    getSnapshot: () => controller.getSnapshot(),
    getProbe: () => controller.getProbe(),
    getFxCounts: () => fx.getActiveCounts(),
    dispose,
  }
}

export {DEFAULT_SWIM_CONFIG}
