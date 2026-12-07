// IDOK-1161 — junction records baked by pipeline/traffic_rules.py (roads `junctions`, docs/chunk-format.md).
// Pure data helpers shared by the street sim and verify probes; the vehicle core (IDOK-1162) reads the same records.

/** [approach lane ids left→right, stop line metres from the lane start (negative = up the feeding lane), connectors]. */
export type BakedApproach = [lanes: number[], stopS: number, connectors: number[]]

export type BakedJunction = {
  id: number
  /** Every node of the junction when more than `id`. */
  n?: number[]
  /** Highest road rank meeting here (motorway 6 … service/living street 0). */
  r: number
  /** Junction box polygon, flat [x, z, x, z, …]. */
  p: number[]
  /** Approaches; connectors are flat pairs [exit lane id, move + 4 × lane index], move 0 L, 1 U, 2 S, 3 R. */
  a: BakedApproach[]
  /** Lanes inside the junction box. */
  i?: number[]
  /** Signal group id when signalised. */
  signal?: number
  crosswalks?: {a: [number, number]; b: [number, number]; approach?: number; inferred?: boolean}[]
}

export const BAKED_MOVES = ['L', 'U', 'S', 'R'] as const

/** Lane id → baked stop line distance from the lane start (clamped to the lane), for every approach lane. */
export function bakedStopLines(junctions: readonly BakedJunction[] | undefined, out = new Map<number, number>()) {
  out.clear()
  for (const junction of junctions ?? [])
    for (const [lanes, stopS] of junction.a) for (const lane of lanes) out.set(lane, Math.max(0, stopS))
  return out
}

/** Movements a lane may make, as letters (e.g. "LU", "S", "SR"); empty when the lane is not an approach. */
export function laneMoves(junction: BakedJunction, lane: number): string {
  for (const [lanes, , connectors] of junction.a) {
    const index = lanes.indexOf(lane)
    if (index < 0) continue
    let moves = ''
    for (let i = 1; i < connectors.length; i += 2) {
      if (connectors[i] >> 2 !== index) continue
      const move = BAKED_MOVES[connectors[i] & 3]
      if (!moves.includes(move)) moves += move
    }
    return moves
  }
  return ''
}
