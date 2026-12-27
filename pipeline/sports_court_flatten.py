"""Level a sports court bench that the DEM left sloping (IDOK-1281).

Fix step for pipeline/fixes/zzzz-4-sports-court-flatten.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzzz-4-sports-court-flatten

Why: the basketball courts at 中山中学城北校区 are paved by the landmark generator straight onto the terrain
triangles (`drape`), so a DEM that falls ~3.6 m across the court row reads as a sloping pitch. The courts are
built flat in reality; the ground under them is what is wrong. This refills the court bench (the mapped courts
plus a 4 m apron) to one survey level and blends it back into the hillside over `span` metres, so the approach
strip and the gaps between courts stay walkable and no retaining wall is needed.

Rule: dry grid cells inside the region take `elevation`; cells in the surrounding `span` band interpolate between
that level and the height of the nearest dry cell outside the band, by distance to the region boundary. Anchoring
the blend on the untouched outer ground (rather than on the band's own drawn height) is what makes the step
idempotent. Only the drawn grid changes (and the underlay with it); trees and lawn grass inside the
band move with the ground. Buildings are not moved (the bench carries none); a solid whose centroid falls inside
the region aborts the step.

Sorts after the ground/street/deck steps and the landmark-edge pass (zzz-x) and before the roadside flora
(zzzzz), which then plants on the finished ground. Re-running on an already-level bench changes nothing.
"""
import gzip
import json
from pathlib import Path

import numpy as np
from shapely import STRtree, distance, intersects_xy, points as shapely_points
from shapely.geometry import Polygon
from shapely.ops import unary_union

from block_lifts import CHUNK, GRID, CELLS, DRY, Tile, bilinear


def _region(fix):
    parts = []
    for place in fix['places']:
        geometry = place['geometry']
        rings = geometry['coordinates'] if geometry['type'] == 'Polygon' else \
            [ring for poly in geometry['coordinates'] for ring in poly]
        for ring in rings:
            parts.append(Polygon([(p[0], p[1]) for p in ring]))
    return unary_union(parts)


def apply(world, fix):
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    params = fix.get('params') or {}
    span = float(params.get('span', 8.0))
    level_dm = float(params['elevation']) * 10
    region = _region(fix)
    reach = region.buffer(span + GRID)
    x0, z0, x1, z1 = reach.bounds
    tiles = {}
    for chunk in manifest['chunks']:
        if chunk['x'] < x1 and chunk['x'] + CHUNK > x0 and chunk['z'] < z1 and chunk['z'] + CHUNK > z0:
            tiles[(chunk['x'], chunk['z'])] = Tile(world, chunk)
    if not tiles:
        return 'skipped (not in pack)'
    left, top = min(x for x, _ in tiles), min(z for _, z in tiles)
    cols = (max(x for x, _ in tiles) - left) // GRID + CELLS
    rows = (max(z for _, z in tiles) - top) // GRID + CELLS
    terrain = np.zeros((rows, cols))
    dry = np.zeros((rows, cols), bool)
    for (x, z), tile in tiles.items():
        window = np.s_[(z - top) // GRID:(z - top) // GRID + CELLS, (x - left) // GRID:(x - left) // GRID + CELLS]
        terrain[window] = tile.terrain
        dry[window] = tile.water == DRY
    xx, zz = np.meshgrid(left + np.arange(cols) * GRID, top + np.arange(rows) * GRID)
    inside = intersects_xy(region, xx, zz) & dry
    graded = intersects_xy(region.buffer(span), xx, zz) & dry
    band = graded & ~inside
    outer = dry & ~graded
    target = terrain.copy()
    target[inside] = level_dm
    if band.any():
        if outer.any():
            tree = STRtree(shapely_points(xx[outer], zz[outer]))
            queried, found = tree.query_nearest(shapely_points(xx[band], zz[band]))
            # (query, tree) index pairs, with equidistant ties repeated: keep the first match per band cell
            nearest = found[np.unique(queried, return_index=True)[1]]
            edge = distance(shapely_points(xx[band], zz[band]), region.boundary)
            target[band] = level_dm + (terrain[outer][nearest] - level_dm) * np.clip(edge / span, 0, 1)
        else:
            target[band] = level_dm
    delta = np.where(inside | band, np.rint(target) - terrain, 0)

    for (x, z), tile in tiles.items():
        for solid in tile.collision[0]:
            ring = np.asarray(solid[2][0], dtype=np.float64) / 100
            if region.contains(Polygon(ring).centroid):
                raise ValueError(f'{tile.entry["file"]}: building inside the court bench, refusing to flatten')

    changed = dict(cells=int((delta != 0).sum()), cut=0, fill=0, trees=0, grass=0)
    for (x, z), tile in tiles.items():
        window = np.s_[(z - top) // GRID:(z - top) // GRID + CELLS, (x - left) // GRID:(x - left) // GRID + CELLS]
        local = delta[window]
        if not local.any():
            continue
        changed['cut'] += int((local < 0).sum())
        changed['fill'] += int((local > 0).sum())
        tile.terrain += local.astype('<i2')
        tile.raw[24:24 + 8450] = tile.terrain.tobytes()
        if tile.underlay is not None:
            tile.underlay += local.astype('<i2')
            tile.raw[tile.underlay_at:tile.underlay_at + 8450] = tile.underlay.tobytes()
        tile.path.write_bytes(gzip.compress(bytes(tile.raw), compresslevel=5, mtime=0))
        tile.entry['bytes'] = tile.path.stat().st_size
        trees_path = tile.path.with_suffix('.trees')
        if trees_path.exists():
            trees = np.frombuffer(gzip.decompress(trees_path.read_bytes()), '<u2').reshape(-1, 6).copy()
            if len(trees):
                east, south = trees[:, 0] / 100, trees[:, 1] / 100
                hit = intersects_xy(region.buffer(span), x + east, z + south)
                trees[hit, 2] += np.rint(bilinear(local, east[hit], south[hit])).astype('<u2')
                changed['trees'] += int(hit.sum())
                trees_path.write_bytes(gzip.compress(trees.tobytes(), mtime=0))
        if tile.entry.get('grass'):
            grass_path = world / tile.entry['grass']
            grass = np.frombuffer(gzip.decompress(grass_path.read_bytes()), '<i4').reshape(-1, 3).copy()
            if len(grass):
                east, south = grass[:, 0] / 100, grass[:, 1] / 100
                hit = intersects_xy(region.buffer(span), x + east, z + south)
                grass[hit, 2] += np.rint(bilinear(local, east[hit], south[hit]) * 10).astype('<i4')
                changed['grass'] += int(hit.sum())
                grass_path.write_bytes(gzip.compress(grass.tobytes(), compresslevel=5, mtime=0))
    return (f'{changed["cells"]} cells levelled to {params["elevation"]} m '
            f'({changed["fill"]} filled, {changed["cut"]} cut), {changed["trees"]} trees, {changed["grass"]} grass moved')


if __name__ == '__main__':
    import argparse
    import sys
    sys.path.insert(0, str(Path(__file__).parent))
    from fixes import load
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    print(apply(parser.parse_args().world, load('zzzz-4-sports-court-flatten')))