"""Draw the tile edges a sunken path crosses per sample, and press the ground on them under the path (foundation
repair P5, audit C `terrain-through` / F `ground-heightfield-above-street` at a tile seam).

Fix step for pipeline/fixes/zzz-seam-sunken.json, run after the last step that sets the ground mesh (zzz-regrade) and
before the steps that land on the ground (zzz-settle-deck-ends, quays, landmark edges, buildings):

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzz-seam-sunken
    uv run --locked python pipeline/seam_sunken.py WORLD_DIR [--dry-run]

Why: world.ts detail() draws a dry tile edge interpolated between its 32 m nodes, so the edge meets the 32 m overview
of a neighbour that is not loaded yet. z-road-terrain-grade presses the ground under sunken paths (an underpass
approach drawn below the ground around it, street section 11), but only interior vertices: an edge vertex is a
straight line between two nodes 32 m apart. Where a sunken path crosses a tile edge the ground there stays at the
level of the nodes and covers the path (on the development pack the 104_39 / 105_39 seam: the ramp of the cut from
world (13, -10) down to 147.6 m crosses x = 0 for 28 m under up to 1.9 m of ground).

Rule:

- An edge between two tiles both on the 4 m mesh where a walkable sunken path of either tile comes within `reach` m
  of it is marked in the manifest chunk of both tiles (`fineEdges`, bits 1, 2, 4, 8 for the left, right, top and
  bottom edge; docs/chunk-format.md). world.ts, the audit and the pipeline (road_terrain_grade.drawn_edges) then
  draw that edge per sample, as they draw an edge with water on it.
- When an edge is first marked, its samples between the 32 m nodes take the height the interpolation drew there
  (they were never drawn, and may hold anything), so the edge looks the same as before; that height is also the
  baseline the tree / grass moves measure from, and the press sinks no sample more than `pressMax` under the lower
  of it and the stored sample. An edge one of the two tiles already draws per
  sample (water on it) keeps its samples: they are what that side shows.
- Then z-road-terrain-grade's press runs again on the vertices of the newly marked edges only (tile corners stay:
  they are nodes of the perpendicular edge too). Interior vertices were pressed by z-road-terrain-grade already; a
  second press would chase a path whose level follows the ground and sink it further on every run.
- Only the drawn ground changes (segment 11, segment 3 where it stood higher, the overview heights, trees and grass);
  nothing is added to the `.grade` lift record. An edge with a sunken path where a tile is on the 8 m mesh is
  reported, not marked.

Trade-off: while the neighbour across a marked edge is still drawn by the overview (beyond the load radius), its
32 m triangle and the per-sample edge can part by the depth of the press (at most `pressMax` m) along the path.

params (pipeline/fixes/zzz-seam-sunken.json; the defaults below apply to a missing key):

    reach   4.0 m   a sunken path this close to an edge marks it

Idempotent: a second run finds the edges marked, the samples pressed, and changes nothing.
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import road_terrain_grade as rtg  # noqa: E402

DEFAULTS = {'reach': 4.0}
SIZE, CELLS = rtg.SIZE, rtg.CELLS
NODE = 8  # samples between 32 m nodes


def edges(tile, reach):
    """Bits (1 left, 2 right, 4 top, 8 bottom) of the tile's edges a walkable sunken path comes within `reach` m of."""
    if tile.lowered is None:
        return 0
    low = tile.lowered >= 0
    r = max(1, int(np.ceil(reach)))
    near = (low[:, :r].any(), low[:, -r:].any(), low[:r, :].any(), low[-r:, :].any())
    return sum(1 << k for k, hit in enumerate(near) if hit)


OFFSET = ((-1, 0), (1, 0), (0, -1), (0, 1))  # neighbour across the left, right, top, bottom edge


def plan(tiles, reach):
    """({tile key: bits to mark}, [edges left unmarked: (file, bit, reason)]). Marks pair up: a tile's left edge is its
    left neighbour's right edge."""
    marks, skipped = {}, []
    for key, tile in sorted(tiles.items()):
        hits = edges(tile, reach)
        for bit in range(4):
            if not hits >> bit & 1:
                continue
            dx, dz = OFFSET[bit]
            other_key = (tile.x + dx * SIZE, tile.z + dz * SIZE)
            other = tiles.get(other_key)
            if other is None:
                skipped.append((tile.entry['file'], bit, 'no neighbour in the pack'))
                continue
            if tile.step != 4 or other.step != 4:
                skipped.append((tile.entry['file'], bit, '8 m mesh'))
                continue
            marks[key] = marks.get(key, 0) | 1 << bit
            marks[other_key] = marks.get(other_key, 0) | 1 << (bit ^ 1)
    return marks, skipped


def edge_samples(bit):
    """(rows, cols) of the samples of one tile edge, 0..64 along it."""
    at = np.arange(CELLS)
    fixed = np.full(CELLS, 0 if bit in (0, 2) else CELLS - 1)
    return (at, fixed) if bit < 2 else (fixed, at)


def interpolate(values):
    """The 32 m interpolation world.ts draws along a dry edge (65 samples, nodes every 8)."""
    out = values.astype(np.float64).copy()
    for k in range(CELLS):
        a = k & ~(NODE - 1)
        b = min(CELLS - 1, a + NODE)
        out[k] = values[a] + (values[b] - values[a]) * ((k % NODE) / NODE)
    return np.rint(out).astype(values.dtype)


def run(world, params=None, dry_run=False):
    from fixes import load
    p = {**DEFAULTS, **(params or {})}
    world = Path(world)
    grade = rtg.Grade(world, load('z-road-terrain-grade').get('params') or {}, restore=True)
    if grade.restored:
        raise SystemExit('zzz-seam-sunken: tiles still graded under the 8 m rule; run zzz-regrade first')
    marks, skipped = plan(grade.tiles, p['reach'])
    flat = grade.g.reshape(-1)
    before = flat.copy()
    base = grade.g0.reshape(-1)
    stored = base.copy()
    new_edges = 0
    fresh_edges = {}
    drawn_before = {key: tile.wet_edges for key, tile in grade.tiles.items()}
    for key, bits in sorted(marks.items()):
        tile = grade.tiles[key]
        fresh = bits & ~tile.fine_bits
        index = grade.flat(tile).reshape(CELLS, CELLS)
        for bit in range(4):
            if fresh >> bit & 1:
                new_edges += 1
                dx, dz = OFFSET[bit]
                other = drawn_before.get((tile.x + dx * SIZE, tile.z + dz * SIZE))
                if drawn_before[key][bit] or (other is not None and other[bit ^ 1]):
                    continue  # one side already draws this edge per sample (water): its samples are what it shows
                rows, cols = edge_samples(bit)
                ids = index[rows, cols]
                dry = grade.dry.reshape(-1)[ids]
                drawn = np.where(dry, interpolate(flat[ids]), flat[ids])
                flat[ids] = drawn
                base[ids] = drawn  # what was drawn there: press's floor and the tree / grass baseline
        if fresh:
            grade.fine_edges[tile.entry['file']] = bits | tile.fine_bits
            fresh_edges[tile.entry['file']] = fresh
        tile.fine_bits |= bits
        tile.wet_edges = tuple(w or bool(tile.fine_bits >> k & 1) for k, w in enumerate(tile.wet_edges))
    grade.lattices.clear()
    # the press may sink a sample pressMax under the lower of the line drawn there and the sample stored there: a
    # stale high sample does not hold it up, and a stored sample under the line (the ground the interior beside it
    # was pressed from) does not stop it short
    floor_base = np.minimum(base, stored).reshape(grade.g.shape)
    pressed = grade.press(only=fresh_edges, base=floor_base) if fresh_edges else 0
    moved = flat != before
    stats = dict(edges=new_edges // 2, tiles=len(marks), skipped=skipped, pressed=pressed, moved=int(moved.sum()),
                 lowered=int((flat < before).sum()), maxDropDm=int((before - flat).max()) if moved.any() else 0,
                 written=0)
    if (moved.any() or grade.fine_edges) and not dry_run:
        grade.unrecorded = np.maximum(flat - base, 0).reshape(grade.g.shape)
        grade.lower_terrain = True
        written = grade.write()  # the manifest marks are written even when no sample moved
        stats.update(written=written['tiles'], trees=written['trees'], grass=written['grass'])
    return stats


def apply(world, fix):
    s = run(Path(world), fix.get('params'))
    left = '; '.join(f'{f} edge {b} ({why})' for f, b, why in s['skipped'])
    if not s['moved'] and not s['edges']:
        return 'no new tile edge under a sunken path, nothing to do' + (f'; left: {left}' if left else '')
    return (f"{s['edges']} tile edges under sunken paths drawn per sample ({s['tiles']} tiles), {s['moved']} ground "
            f"samples changed ({s['lowered']} lowered, max {s['maxDropDm'] / 10} m, {s['pressed']} pressed), "
            f"{s['written']} tiles rewritten" + (f'; left: {left}' if left else ''))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    fix = json.loads((Path(__file__).parent / 'fixes/zzz-seam-sunken.json').read_text(encoding='utf-8'))
    print(run(args.world, fix.get('params'), dry_run=True) if args.dry_run else apply(args.world, fix))


if __name__ == '__main__':
    main()
