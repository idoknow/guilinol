"""Fill ground cells that still carry a no-data height (IDOK-1214).

A few frozen-core tiles came out of the archive with DEM holes: terrain/underlay cells at about -3,270 m (the int16
no-data value, later nudged by the grading steps). world.ts draws them as they are, so the ground mesh drops into a
3 km deep pit there (a black "missing piece" in the street), and the connectivity audit read them as 3,428 m drops.

Cells below `floor` metres (far below any real ground in the city) are refilled with a harmonic membrane over the
valid cells around them, in a window that spans the neighbouring tiles so the patch meets them without a step. Water
cells and every other byte of the tile are left unchanged.
"""
from __future__ import annotations

import argparse
import gzip
import json
from pathlib import Path

import numpy as np

from block_lifts import CELLS, CHUNK, GRID, Tile, membrane


def holes(tile, floor_dm):
    return (tile.terrain < floor_dm) | ((tile.underlay < floor_dm) if tile.underlay is not None else False)


def fill(world, manifest, entry, floor_dm, iterations):
    """Refill the no-data cells of one tile; the window covers its 8 neighbours as fixed boundary."""
    chunks = {(c['x'], c['z']): c for c in manifest['chunks']}
    tiles = {}
    for dx in (-CHUNK, 0, CHUNK):
        for dz in (-CHUNK, 0, CHUNK):
            chunk = chunks.get((entry['x'] + dx, entry['z'] + dz))
            if chunk:
                tiles[(dx, dz)] = Tile(world, chunk)
    size = 3 * (CELLS - 1) + 1
    for name in ('terrain', 'underlay'):
        field = np.full((size, size), np.nan)
        for (dx, dz), tile in tiles.items():
            grid = getattr(tile, name) if getattr(tile, name) is not None else tile.terrain
            r0, c0 = (dz + CHUNK) // GRID, (dx + CHUNK) // GRID
            valid = np.where(grid < floor_dm, np.nan, grid.astype(np.float64))
            window = field[r0:r0 + CELLS, c0:c0 + CELLS]
            field[r0:r0 + CELLS, c0:c0 + CELLS] = np.where(np.isnan(window), valid, window)
        missing = np.isnan(field)
        if not missing.any():
            continue
        if missing.all():
            raise ValueError(f'{entry["file"]}: no valid {name} cells to fill from')
        filled = membrane(np.where(missing, 0, field), missing, iterations)
        own = tiles[(0, 0)]
        grid = getattr(own, name)
        if grid is None:
            continue
        r0 = c0 = CHUNK // GRID
        local = filled[r0:r0 + CELLS, c0:c0 + CELLS]
        bad = grid < floor_dm
        grid[bad] = np.rint(local[bad]).astype('<i2')
    own = tiles[(0, 0)]
    count = int(holes(own, floor_dm).sum())
    if count:
        raise ValueError(f'{entry["file"]}: {count} cells still below the floor')
    own.raw[24:24 + 2 * CELLS * CELLS] = own.terrain.tobytes()
    if own.underlay is not None:
        own.raw[own.underlay_at:own.underlay_at + 2 * CELLS * CELLS] = own.underlay.tobytes()
    own.path.write_bytes(gzip.compress(bytes(own.raw), compresslevel=5, mtime=0))


def apply(world, fix):
    """Fix step for fixes/zzz-ground-nodata.json (see pipeline/fixes.py)."""
    world = Path(world)
    params = fix.get('params', {})
    floor_dm = round(params.get('floor', 50.0) * 10)
    iterations = int(params.get('iterations', 3000))
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    fixed = []
    for entry in manifest['chunks']:
        raw = gzip.decompress((world / entry['file']).read_bytes())
        terrain = np.frombuffer(raw, '<i2', CELLS * CELLS, 24)
        count = int((terrain < floor_dm).sum())
        if count:
            count = int(holes(Tile(world, entry), floor_dm).sum())
        if not count:
            continue
        fill(world, manifest, entry, floor_dm, iterations)
        fixed.append(f'{entry["file"]}:{count}')
    return f'{len(fixed)} tiles refilled ({", ".join(fixed) or "none"})'


def main():
    from fixes import load
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    args = parser.parse_args()
    print(apply(args.world, load('zzz-ground-nodata')))


if __name__ == '__main__':
    main()
