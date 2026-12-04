import type {Tier} from './gfx-state'

/**
 * Four-step quality table (IDOK-923).
 *
 * One row per runtime `gfx` tier. Everything that used to be implied by `quality==='high'`
 * (PCSS blockers, full-resolution mirror, extra passes) is stated here once, so the
 * post-processing chain, the sun shadows and the water mirror read the same numbers.
 *
 * This is a front-end constant table only: `lib/gfx.ts` and the `/api/gfx` contract are
 * unchanged. Presets from the API still own exposure, bloom, AO, shadow strength and the
 * tone mapper; this table bounds cost per tier.
 *
 * - `renderResolution`: multiplier on the adaptive-DPR ceiling. 1 keeps today's pixels.
 * - `shadowDistance`: cap in metres for `shadow.distance` (the shadow camera width).
 * - `shadowQuality`: `off` skips the shadow map, `pcf` is the soft PCF path,
 *   `pcss` adds the blocker search.
 * - `reflectionQuality`: planar water-mirror render scale relative to the main drawing buffer.
 * - `temporalAA`: resolve with temporal anti-aliasing instead of SMAA (high only today).
 * - `dof`: depth of field on the high tier (IDOK-924). `focus` is the subject distance in
 *   metres, `band` the CoC ramp width as a fraction of `focus`, `fstop` the aperture the
 *   blur radius is normalised against; `null` leaves DOF off.
 * - `clouds`: low-cost volumetric cloud layer (IDOK-924), high only.
 */
export interface QualityRow {
  renderResolution: number
  shadowDistance: number
  shadowQuality: 'off' | 'pcf' | 'pcss'
  reflectionQuality: number
  temporalAA: boolean
  dof: {focus: number; band: number; fstop: number} | null
  clouds: boolean
}

export const qualityTable: Record<Tier, QualityRow> = {
  low: {renderResolution: 0.85, shadowDistance: 120, shadowQuality: 'off', reflectionQuality: 0.25, temporalAA: false, dof: null, clouds: false},
  mid: {renderResolution: 1, shadowDistance: 150, shadowQuality: 'pcf', reflectionQuality: 0.5, temporalAA: false, dof: null, clouds: false},
  high: {renderResolution: 1, shadowDistance: 180, shadowQuality: 'pcss', reflectionQuality: 0.5, temporalAA: true, dof: {focus: 5, band: 0.06, fstop: 2.8}, clouds: true},
}

export function qualityFor(tier: Tier): QualityRow {
  return qualityTable[tier] ?? qualityTable.mid
}
