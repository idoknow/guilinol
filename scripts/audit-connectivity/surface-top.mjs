// Which street face a walk polygon edge belongs to, for the B/C edge samples (and the high edges
// `pipeline/edge_structures.py` builds retaining walls and viaducts under, IDOK-1201).
//
// The highest street face at the point, except divider geometry (street kind 7: railings, hedges,
// planters, the crape-myrtle clumps in the median) floating DIVIDER_TOP–TREE_TOP above the next face
// below it (or the ground) with no deck or platform beside it: that is a median tree's crown, not a
// street 3–4 m in the air. Counting crowns gave every median tree a box of retaining walls, which reads
// as a concrete pillar in the planting. Railings and planters on a deck or a station platform still count,
// and so does divider geometry higher than any tree (it rides an elevated road).

/** Street surface kind of divider geometry (`street-worker.ts` `emitSurfaceTri`). */
const DIVIDER = 7
/** m; a divider face at most this high above the face below it is a low top (planter, kerb) and counts. */
export const DIVIDER_TOP = 1.5
/** m; median tree crowns top out near 3.5 m (`road-divider-profiles.ts`); divider geometry higher above the
 * face below rides an elevated road. */
export const TREE_TOP = 4.5
/** m; how far around a divider face to look for the deck or platform it stands on. */
export const DIVIDER_REACH = 0.6
const AROUND = [
  [0, 0],
  [DIVIDER_REACH, 0],
  [-DIVIDER_REACH, 0],
  [0, DIVIDER_REACH],
  [0, -DIVIDER_REACH],
]

/**
 * `top`: street top faces (TriIndex, `tag` = surface kind); `deck`: bridge deck faces (TriIndex);
 * `ground(x, z)`: drawn ground height. Returns `(x, z) => hit | undefined`, a hit of `top.at`.
 */
export function surfaceTopOf(top, deck, ground) {
  // a railing or planter at the edge of a deck or platform: a street face (not divider) or deck a step away,
  // from DIVIDER_TOP below it to half a metre above (platform paving laid a little higher than a railing's foot)
  const standsOn = (x, z, y) =>
    AROUND.some(
      ([dx, dz]) =>
        top.at(x + dx, z + dz, []).some(h => h.tag !== DIVIDER && h.y <= y + 0.5 && h.y >= y - DIVIDER_TOP) ||
        deck.within(x + dx, z + dz, y - DIVIDER_TOP, y + 0.5),
    )
  return (x, z) => {
    const hits = top.at(x, z, [])
    let floating = false
    for (let k = 0; k < hits.length; k++) {
      if (hits[k].tag !== DIVIDER) return hits[k]
      // the rest of a floating crown (its lower faces) floats with it
      if (floating) continue
      const y = hits[k].y
      const gap = y - (hits.slice(k + 1).find(h => h.tag !== DIVIDER)?.y ?? ground(x, z))
      if (gap <= DIVIDER_TOP || gap > TREE_TOP || standsOn(x, z, y)) return hits[k]
      floating = true
    }
    return undefined
  }
}
