const DRY_GRIP = Object.freeze({slipAmount: 0, decelScale: 1, gripScale: 1, accelScale: 1, pivotScale: 1, fastDropScale: 1})

/** Production Walker grounded locomotion, including the wet-pavement inertia path. */
export function stepGroundedVelocity(vx, vz, wishX, wishZ, inputMag, targetSpeed, dt, cfg, allowFastDrop = true, grip = DRY_GRIP) {
  const decelEff = cfg.decel * grip.decelScale
  if (inputMag <= 1e-3) {
    const speed = Math.hypot(vx, vz)
    const drop = decelEff * dt
    if (speed <= drop || speed < 0.08) return {vx: 0, vz: 0}
    const scale = (speed - drop) / speed
    return {vx: vx * scale, vz: vz * scale}
  }
  let along = vx * wishX + vz * wishZ
  let lateralX = vx - along * wishX
  let lateralZ = vz - along * wishZ
  const lateralLength = Math.hypot(lateralX, lateralZ)
  const lateralDrop = cfg.grip * grip.gripScale * dt
  if (lateralLength <= lateralDrop) {
    lateralX = 0
    lateralZ = 0
  } else {
    const scale = (lateralLength - lateralDrop) / lateralLength
    lateralX *= scale
    lateralZ *= scale
  }
  if (along < 0) {
    const reverseRate = grip.slipAmount > 0
      ? Math.max(decelEff * cfg.pivotBoost * grip.pivotScale, cfg.decel * 0.28)
      : cfg.decel * cfg.pivotBoost
    along = Math.min(targetSpeed, along + reverseRate * dt)
  } else if (along < targetSpeed) {
    along = Math.min(targetSpeed, along + cfg.accel * grip.accelScale * dt)
  } else if (along > targetSpeed) {
    const dropRate = allowFastDrop && along > cfg.walk * 1.1 ? 14 * grip.fastDropScale : decelEff
    along = Math.max(targetSpeed, along - dropRate * dt)
  }
  return {vx: wishX * along + lateralX, vz: wishZ * along + lateralZ}
}
