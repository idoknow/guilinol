"""Close the ground cracks railway cuttings leave on tile seams (foundation repair P5-A, audit A `ground-crack`
`tile-seam`).

Fix step for pipeline/fixes/zzz-y-rail-seams.json, run after the last step that changes the drawn ground
(zzz-x-landmark-edges) and before the building steps:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzz-y-rail-seams
    uv run --locked python pipeline/rail_seams.py WORLD_DIR --dry-run   # report, write nothing

The archive's railway cuttings are mesh-vertex overrides (collision element 6, `[mesh index, cm]`): world.ts sets the
drawn ground of those vertices to the cut level, the walk height field follows it (physics.ts `railCut`), and the
street worker lays the rails on it. They were baked per tile, so where a cutting meets a tile edge only the tile
that owns the rails lowers its border vertices; the neighbour draws the same edge at the old ground. The dev pack has
nine such seams, the worst between 99_29 and 99_30 (196 m, up to 6.9 m open).

Rules:

- Both tiles of a seam draw it as a line through their own border vertices (4 or 8 m apart; the vertex heights come
  from the drawn ground with its 32 m edge interpolation, `fineEdges`, water, and the cuts). A seam whose lines part by
  more than `tolerance` m somewhere is split into spans of the coarser mesh (8 m when either tile is on 8 m).
- A span where the lines part and a cut vertex lies (either end included) takes the line of the tile with more cut
  vertices on it (the lower of the two lines on a tie). Where the two meshes differ, the span becomes straight between
  its ends, so the coarse tile can draw it too.
- Each tile gets a cut entry on every vertex of those spans whose drawn height differs from that line (an existing cut
  is overwritten). A changed tile corner is set on every tile that shares it, so the perpendicular seams stay closed;
  the seams are checked again until none changes (at most `passes` times).
- Spans that part without any cut are reported, not changed (different data, not a cutting).
- Only collision element 6 changes: the ground samples, the overview, trees and grass stay.

params (pipeline/fixes/zzz-y-rail-seams.json; the defaults below apply to a missing key):

    tolerance  0.02 m   lines closer than this count as closed (audit A `aSeam` reports 0.05 m)
    passes     8        checks of every seam at most

Idempotent: a second run finds every seam closed and changes nothing.
"""
import argparse
import json
from pathlib import Path

import numpy as np

import tile_json
from block_lifts import patch_bytes
from edge_structures import Tile
from road_terrain_grade import SIZE

DEFAULTS = {'tolerance': 0.02, 'passes': 8}
CUTS = 6  # collision element: railway cut vertices [mesh index, cm]


class Mesh:
    """A tile's drawn ground mesh at its vertices, with the railway cuts it draws."""

    def __init__(self, world, entry):
        self.entry = entry
        self.tile = Tile(world / entry['file'], entry)
        self.step = self.tile.step
        self.n = SIZE // self.step
        self.stride = self.n + 1
        self.tile.ground(np.zeros(1), np.zeros(1))  # builds mesh_y (cuts applied)
        self.y = self.tile.mesh_y
        self.cuts = {int(index): int(cm) for index, cm in self.tile.rail_cuts}
        self.added = {}

    def border(self, side):
        """(mesh indices, positions along the edge in m) of the left/right/top/bottom border vertices."""
        k = np.arange(self.n + 1)
        index = {'L': k * self.stride, 'R': k * self.stride + self.n, 'T': k, 'B': self.n * self.stride + k}[side]
        return index, k * self.step

    def corner(self, east, south):
        """Mesh index of the tile corner at tile-local (0|256, 0|256)."""
        return (south // self.step) * self.stride + east // self.step

    def set(self, index, level):
        """Draw the vertex at `level` m as a cut; False when it already draws there."""
        cm = int(round(level * 100))
        if abs(self.y[index] - cm / 100) <= 0.005:
            return False
        self.y[index] = cm / 100
        self.cuts[int(index)] = cm
        self.added[int(index)] = cm
        return True


def span_targets(pa, va, ca, pb, vb, cb, tolerance):
    """Target line of one seam: {position m: level} for the spans that part, and the number of spans that part with no
    cut. `p*` are the positions of each tile's border vertices, `v*` their drawn heights, `c*` which of them are cuts."""
    fine, coarse = min(pa[1], pb[1]), max(pa[1], pb[1])
    at = np.arange(0, SIZE + 1, fine)
    la, lb = np.interp(at, pa, va), np.interp(at, pb, vb)
    if np.abs(la - lb).max() <= tolerance:
        return {}, 0
    targets, uncut = {}, 0
    for k in range(SIZE // coarse):
        lo, hi = k * coarse, (k + 1) * coarse
        span = (at >= lo) & (at <= hi)
        if np.abs(la[span] - lb[span]).max() <= tolerance:
            continue
        na = int(ca[(pa >= lo) & (pa <= hi)].sum())
        nb = int(cb[(pb >= lo) & (pb <= hi)].sum())
        if not na and not nb:
            uncut += 1
            continue
        line = la if na > nb else lb if nb > na else np.minimum(la, lb)
        level = line[span]
        if pa[1] != pb[1]:
            level = np.interp(at[span], [lo, hi], [level[0], level[-1]])
        for p, y in zip(at[span].tolist(), level.tolist()):
            targets[int(p)] = float(y)
    return targets, uncut


def seams(meshes):
    """(tile a, side of a, tile b, side of b, along-x) for every seam of two tiles in the pack."""
    at = {(m.entry['x'], m.entry['z']): m for m in meshes.values()}
    for (x, z), a in at.items():
        if (x + SIZE, z) in at:
            yield a, 'R', at[(x + SIZE, z)], 'L', False
        if (x, z + SIZE) in at:
            yield a, 'B', at[(x, z + SIZE)], 'T', True


def close(meshes, p):
    """Close the seams in place; (seams changed, spans that part without a cut)."""
    at = {(m.entry['x'], m.entry['z']): m for m in meshes.values()}
    changed_seams, uncut = set(), {}
    for _ in range(p['passes']):
        changed = False
        for a, sa, b, sb, along_x in seams(meshes):
            ia, pa = a.border(sa)
            ib, pb = b.border(sb)
            ca = np.array([int(i) in a.cuts for i in ia])
            cb = np.array([int(i) in b.cuts for i in ib])
            targets, open_spans = span_targets(pa, a.y[ia], ca, pb, b.y[ib], cb, p['tolerance'])
            key = (a.entry['file'], b.entry['file'])
            uncut[key] = open_spans
            for mesh, index, pos in ((a, ia, pa), (b, ib, pb)):
                for i, q in zip(index.tolist(), pos.tolist()):
                    if q not in targets or not mesh.set(i, targets[q]):
                        continue
                    changed = True
                    changed_seams.add(key)
                    if q in (0, SIZE):  # a tile corner: every tile sharing it draws it there
                        wx = mesh.entry['x'] + (i % mesh.stride) * mesh.step
                        wz = mesh.entry['z'] + (i // mesh.stride) * mesh.step
                        for ox in (0, SIZE):
                            for oz in (0, SIZE):
                                other = at.get((wx - ox, wz - oz))
                                if other is not None and other is not mesh:
                                    other.set(other.corner(ox, oz), targets[q])
        if not changed:
            break
    else:
        raise SystemExit(f'zzz-y-rail-seams: seams still open after {p["passes"]} passes')
    return len(changed_seams), sum(uncut.values())


def run(world, params=None, dry_run=False):
    p = {**DEFAULTS, **(params or {})}
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    from fixes import check_paths
    check_paths(world, manifest)  # the standalone CLI too: no path in the manifest may leave the world directory
    meshes = {c['file']: Mesh(world, c) for c in manifest['chunks']}
    count, uncut = close(meshes, p)
    touched = [m for m in meshes.values() if m.added]
    stats = dict(seams=count, tiles=len(touched), vertices=sum(len(m.added) for m in touched), uncut=uncut,
                 written=0)
    if dry_run or not touched:
        return stats
    before = {c['file']: c['bytes'] for c in manifest['chunks']}
    for mesh in touched:
        path = world / mesh.entry['file']
        data, start, size, collision = tile_json.read(path)
        collision = list(collision)
        while len(collision) <= CUTS:
            collision.append([])
        old = [[int(i), int(cm)] for i, cm in (collision[CUTS] or [])]
        kept = [[i, mesh.cuts[i]] for i, _ in old]
        known = {i for i, _ in old}
        collision[CUTS] = kept + [[i, cm] for i, cm in sorted(mesh.added.items()) if i not in known]
        tile_json.write(path, data, start, size, collision)
        stats['written'] += 1
    for chunk in manifest['chunks']:
        chunk['bytes'] = (world / chunk['file']).stat().st_size
    patch_bytes(world, manifest, before)
    return stats


def summary(s):
    return (f"{s['seams']} tile seams closed under railway cuttings ({s['vertices']} border vertices cut in "
            f"{s['tiles']} tiles, {s['uncut']} spans open without a cut left), {s['written']} tiles rewritten")


def apply(world, fix):
    """Fix step for fixes/zzz-y-rail-seams.json (see pipeline/fixes.py)."""
    stats = run(world, fix.get('params'))
    print(json.dumps(stats))
    return summary(stats)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    parser.add_argument('--dry-run', action='store_true', help='report, write nothing')
    args = parser.parse_args()
    from fixes import load
    stats = run(args.world, load('zzz-y-rail-seams').get('params'), args.dry_run)
    print(json.dumps(stats))
    print(summary(stats))


if __name__ == '__main__':
    main()
