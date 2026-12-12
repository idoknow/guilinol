import {DEFAULT_SWIM_CONFIG, DRY_WATER_SAMPLE} from './tuning.mjs'

/** Water coordinator shared by server and browser; filled by the real pool state machine. */
export function createSwimCoordinator(options) {
  let snapshot = {
    phase: 'dry', stroke: 'none', inWater: false, submerged: false,
    waterY: NaN, bedY: NaN, depth: 0, submersion: 0, bodyY: 0,
    vx: 0, vz: 0, vy: 0, swimSpeed: 0, flowX: 0, flowZ: 0,
    strokePhase: 0, poseWeight: 0, bodyPitch: 0, bobOffset: 0,
    headUnderWater: false, climbTarget: null, climbProgress: 0,
    oxygen: {
      value: DEFAULT_SWIM_CONFIG.oxygenMaxSec, max: DEFAULT_SWIM_CONFIG.oxygenMaxSec,
      ratio: 1, tone: 'full', draining: false, recovering: false,
      exhausted: false, emergencySurfacing: false, visible: false,
    },
    needsShoreRescue: false,
  }
  return {
    enabled: options.enabled !== false,
    active: false,
    deep: false,
    rebind(next) {
      options.body = next.body
      options.controller = next.controller
      options.capsule = next.capsule
      options.io = next.io
    },
    enterFromFoot() { return null },
    stepSubstep() { throw new Error('pool state machine is not initialized') },
    getSnapshot() { return structuredClone(snapshot) },
    snapshot() { return {controller: structuredClone(snapshot)} },
    restore() {},
    requestClimbShore() { return false },
    setOxygen(sec) {
      snapshot.oxygen.value = sec
      snapshot.oxygen.ratio = sec / DEFAULT_SWIM_CONFIG.oxygenMaxSec
      return structuredClone(snapshot.oxygen)
    },
    reset() {},
    canMoveTo() { return false },
    sampleAt() { return {water: DRY_WATER_SAMPLE, onDryBridge: true} },
  }
}
