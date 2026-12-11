/**
 * 体验节拍补齐（L0 · 纯数据 · R4 各区共用）：片区 spec 先手写命名节拍（B0–B10 等），再沿 core/paths 主路
 * 每 5 m 采样，凡落在本区（collision.zoneAt）且离已有节拍 > maxGapM 的点补一个「沿路」节拍，
 * 注记取该区路边带主题。保证"每 30 m 一个节拍"（ARCHITECTURE B2 / lands-r3 单测），确定性（图序）。
 */
import { zoneAt } from '../../collision.ts'
import { getPathQuery } from '../core/paths.ts'
import type { BeatSpec, LandId } from '../core/types.ts'

export const BEAT_SAMPLE_M = 5

/** 主路采样点（本区）。单测与补齐共用同一采样，避免口径漂移。 */
export function mainRoadSamples(lands: readonly LandId[], stepM = BEAT_SAMPLE_M): [number, number][] {
  const g = getPathQuery().graph
  const out: [number, number][] = []
  for (const e of g.edges) {
    if (e.kind !== 'main') continue
    let carry = 0
    for (let i = 1; i < e.points.length; i++) {
      const [ax, az] = e.points[i - 1]
      const [bx, bz] = e.points[i]
      const L = Math.hypot(bx - ax, bz - az)
      if (L < 1e-6) continue
      let s = carry
      while (s <= L) {
        const t = s / L
        const x = ax + (bx - ax) * t
        const z = az + (bz - az) * t
        if (lands.includes(zoneAt(x, z))) out.push([x, z])
        s += stepM
      }
      carry = s - L
    }
    const last = e.points[e.points.length - 1]
    if (lands.includes(zoneAt(last[0], last[1]))) out.push([last[0], last[1]])
  }
  return out
}

/** 在命名节拍之外沿本区主路补齐节拍（id = `${land}.road-${n}`）。 */
export function fillRoadBeats(land: LandId, named: readonly BeatSpec[], note: string, maxGapM = 24): BeatSpec[] {
  const out: BeatSpec[] = [...named]
  let n = 0
  for (const [x, z] of mainRoadSamples([land])) {
    let best = Infinity
    for (const b of out) {
      const d = Math.hypot(b.at[0] - x, b.at[1] - z)
      if (d < best) best = d
      if (best <= maxGapM) break
    }
    if (best <= maxGapM) continue
    out.push({ id: `${land}.road-${++n}`, at: [Math.round(x * 10) / 10, Math.round(z * 10) / 10], kind: 'look', note })
  }
  return out
}
