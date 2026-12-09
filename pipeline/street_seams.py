"""Give tiles without a road grid the level of their neighbours' streets at the shared edge (foundation repair P2-6).

Fix step for pipeline/fixes/yy-street-seams.json, run on all tiles of a built or published pack:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only yy-street-seams

Why: streets are drawn at `max(roadCtrl, ground)` (web/src/street-worker.ts), where roadCtrl is the tile's road
control grid (street section 5: base mm and 35 x 35 deltas mm, an 8 m cubic B-spline whose nodes run from local -8 m
to 264 m; `eval_ctrl` in road_terrain_grade.py). Neighbouring tiles share the three node columns along their edge and
agree there, but tiles from the legacy archive carry no grid at all, so their streets lie on the ground while the
neighbour's continue at the spline: a 0.1-0.7 m step right on the tile edge (connectivity audit A `street-step`,
`tile-seam-street`).

Rule: a tile that has street paths but no grid, next to at least one tile that has one, gets a grid whose shared
nodes take the neighbours' levels (the mean where several tiles hold the node) and whose other nodes lie `below` m
under the tile's own ground at the node (segment 3). The spline then equals the neighbour's along the edge (value and
slope) and drops under the ground within 8-16 m, so `max(roadCtrl, ground)` ramps from the neighbour's street level
back to the ground the tile's streets always used. Tiles that have a grid and tiles without streets are untouched.

Runs before z-road-terrain-grade, so the grading lifts the ground beside the ramp like beside any street.
"""
import gzip
import json
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np

CELLS, FIELD = 65, 65 * 65 * 2
NODES, SPACING = 35, 8
DEFAULTS = {'below': 0.5}


class CtrlTile:
    """One tile's streets, road grid and ground; the rest of the tile's bytes are kept for writing back."""

    def __init__(self, world, entry):
        self.entry, self.path = entry, Path(world) / entry['file']
        self.x, self.z = entry['x'], entry['z']
        self.data = gzip.decompress(self.path.read_bytes())
        vertices, indices, self.size = struct.unpack_from('<3I', self.data, 4)
        self.start = 24 + 2 * FIELD + 9 * vertices + 4 * indices
        self.collision = json.loads(self.data[self.start:self.start + self.size])
        streets = self.collision[1] if len(self.collision) > 1 else None
        self.paths = len(streets[0]) if streets and streets[0] else 0
        ctrl = streets[5] if streets and len(streets) > 5 and streets[5] else None
        self.levels = (np.asarray(ctrl[1], dtype=np.int64).reshape(NODES, NODES) + ctrl[0]) if ctrl else None
        self.terrain = np.frombuffer(self.data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS)

    def ground_mm(self, row, col):
        """Segment-3 ground (mm) at a node; nodes beyond the edge take the edge sample."""
        r = min(CELLS - 1, max(0, 2 * (row - 1)))
        c = min(CELLS - 1, max(0, 2 * (col - 1)))
        return int(self.terrain[r, c]) * 100

    def bytes(self, levels):
        base = int(np.median(levels))
        streets = self.collision[1]
        streets.extend([None] * (6 - len(streets)))
        streets[5] = [base, (levels - base).astype(int).ravel().tolist()]
        body = json.dumps(self.collision, separators=(',', ':'), ensure_ascii=False).encode()
        data = (self.data[:12] + struct.pack('<I', len(body)) + self.data[16:self.start] + body
                + self.data[self.start + self.size:])
        return gzip.compress(data, compresslevel=5, mtime=0)


def node_world(tile, row, col):
    """World position (m) of a node: node (row, col) sits at local ((col - 1) * 8, (row - 1) * 8)."""
    return tile.x + (col - 1) * SPACING, tile.z + (row - 1) * SPACING


def plan(tiles, below=DEFAULTS['below']):
    """{tile: 35 x 35 levels (mm)} for every tile with streets and no grid that borders a tile with one."""
    known = defaultdict(list)
    for tile in tiles:
        if tile.levels is not None:
            for row in range(NODES):
                for col in range(NODES):
                    known[node_world(tile, row, col)].append(int(tile.levels[row, col]))
    out, added = {}, {}
    for tile in tiles:
        if tile.levels is not None or not tile.paths:
            continue
        levels = np.empty((NODES, NODES), dtype=np.int64)
        shared = 0
        for row in range(NODES):
            for col in range(NODES):
                values = known.get(node_world(tile, row, col))
                if values:
                    levels[row, col] = int(round(sum(values) / len(values)))
                    shared += not added.get(node_world(tile, row, col))
                else:
                    levels[row, col] = tile.ground_mm(row, col) - int(round(below * 1000))
        if shared:
            out[tile] = levels
            # a later grid-less neighbour takes these nodes too, so two new grids agree along their edge
            for row in range(NODES):
                for col in range(NODES):
                    key = node_world(tile, row, col)
                    if key not in known:
                        known[key].append(int(levels[row, col]))
                        added[key] = True
    return out


def run(world, params=None):
    p = {**DEFAULTS, **(params or {})}
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    tiles = [CtrlTile(world, entry) for entry in manifest['chunks']]
    grids = plan(tiles, p['below'])
    for tile, levels in grids.items():
        tile.path.write_bytes(tile.bytes(levels))
    return {'tiles': sorted(t.path.stem for t in grids)}


def apply(world, fix):
    tiles = run(world, fix.get('params'))['tiles']
    return f'{len(tiles)} tiles without a road grid matched to their neighbours' + (f" ({', '.join(tiles)})" if tiles else '')


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    print(run(parser.parse_args().world))
