/**
 * Where a building part's vertices start in a packed tile (GL04 segment 5). Parts are packed in order, each a roof
 * cap (one vertex per outline point, normal straight up) then its wall quads, but some frozen-core tiles carry
 * vertices no collision part owns between parts (41 of the 325 development tiles, e.g. 104_29 starts with a 3-point
 * roof and two walls). Reading on from the previous part would tag that stray geometry as the next part's roof, lift
 * it to the override level and skip every wall of the real part, so the cap is looked up, as pipeline/building_seat.py
 * `vertex_ranges` does.
 */
export function roofCapStart(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  from: number,
  loops: readonly (readonly (readonly [number, number])[])[],
) {
  const points = loops.flat()
  const count = positions.length / 3
  for (let start = from; start + points.length <= count; start++) {
    let match = true
    for (let k = 0; k < points.length && match; k++) {
      const at = 3 * (start + k)
      match = normals[at + 1] === 127 && positions[at] === points[k][0] && positions[at + 2] === points[k][1]
    }
    if (match) return start
  }
  return from
}
