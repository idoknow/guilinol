"""Fill ground cells that still carry a no-data height (IDOK-1214).

A few frozen-core tiles came out of the archive with DEM holes: terrain/underlay cells at about -3,270 m (the int16
no-data value, later nudged by the grading steps). world.ts draws them as they are, so the ground mesh drops into a
3 km deep pit there (a black "missing piece" in the street), and the connectivity audit read them as 3,428 m drops.

Cells below `floor` metres (far below any real ground in the city) are refilled with a harmonic membrane over the
valid cells around them, in a window that spans the neighbouring tiles so the patch meets them without a step. Water
cells and every other byte of the tile are left unchanged.

The grading steps can nudge a no-data cell to a plausible-but-wrong height that stays above `floor` (IDOK-1242: a
91.7 m cell on a 157 m plateau in 114_11, a 65 m single-cell pit a player fell into and could not reset out of). The
absolute floor misses it, so within a tile that already carries no-data holes we also flag a dry cell sitting far
below EVERY valid 8-neighbour. On a 4 m grid that needs >78° cliffs on all sides, which only a DEM artifact makes;
real valleys and karst pits span many cells. The check only ever raises cells to their neighbours, never lowers
ground, and never runs on a tile without no-data holes, so clean terrain is untouched.
"""
from __future__ import annotations

import argparse
import gzip
import json
from pathlib import Path

import numpy as np

from block_lifts import CELLS, CHUNK, DRY, GRID, Tile, membrane

SPIKE_DROP_DM = 200      # a dry cell this far below every valid neighbour is an isolated DEM pit
SPIKE_MIN_NEIGHBOURS = 3  # need this many valid neighbours to trust the local surface


def _spikes(field, dry, drop_dm=SPIKE_DROP_DM, min_n=SPIKE_MIN_NEIGHBOURS):
    """Valid dry cells >= drop_dm below every valid 8-neighbour. `field` is float, NaN marks invalid cells."""
    pad = np.pad(field, 1, mode='constant', constant_values=np.nan)
    h, w = field.shape
    neigh = np.stack([pad[dy:dy + h, dx:dx + w] for dy in (0, 1, 2) for dx in (0, 1, 2) if (dy, dx) != (1, 1)])
    finite = np.isfinite(neigh)
    nvalid = finite.sum(axis=0)
    nmin = np.where(finite, neigh, np.inf).min(axis=0)
    return dry & np.isfinite(field) & (nvalid >= min_n) & (field < nmin - drop_dm)


def holes(tile, floor_dm):
    dry = tile.water == DRY
    bad = tile.terrain < floor_dm
    mask = bad | _spikes(np.where(bad, np.nan, tile.terrain.astype(np.float64)), dry)
    if tile.underlay is not None:
        ubad = tile.underlay < floor_dm
        mask = mask | ubad | _spikes(np.where(ubad, np.nan, tile.underlay.astype(np.float64)), dry)
    return mask


def _window(tiles, name, floor_dm):
    """The 3x3-tile window of one grid as float (NaN below the floor) and its dry mask. A seam sample takes the centre
    tile's own copy where that is valid (the copy fill() judges and writes), else a neighbour's (the first one listed),
    so a filled no-data seam sample takes the value its neighbour already holds."""
    size = 3 * (CELLS - 1) + 1
    field = np.full((size, size), np.nan)
    drywin = np.zeros((size, size), dtype=bool)
    for (dx, dz), tile in sorted(tiles.items(), key=lambda item: item[0] == (0, 0)):
        grid = getattr(tile, name) if getattr(tile, name) is not None else tile.terrain
        r0, c0 = (dz + CHUNK) // GRID, (dx + CHUNK) // GRID
        valid = np.where(grid < floor_dm, np.nan, grid.astype(np.float64))
        window = field[r0:r0 + CELLS, c0:c0 + CELLS]
        if (dx, dz) == (0, 0):  # its own valid copy; a no-data one takes the neighbour's, so the copies agree
            field[r0:r0 + CELLS, c0:c0 + CELLS] = np.where(np.isnan(valid), window, valid)
        else:
            field[r0:r0 + CELLS, c0:c0 + CELLS] = np.where(np.isnan(window), valid, window)
        drywin[r0:r0 + CELLS, c0:c0 + CELLS] = tile.water == DRY
    return field, drywin


def _own_holes(tiles, name, floor_dm):
    """Cells of the centre tile below the floor or a spike, judged in the window: a tile-edge cell is a pit or not by
    its neighbours across the seam too (alone the tile sees five of its eight, and a valley crossing the seam reads as
    a pit)."""
    grid = getattr(tiles[(0, 0)], name)
    field, drywin = _window(tiles, name, floor_dm)
    spike = _spikes(field, drywin)
    r0 = CHUNK // GRID
    return (grid < floor_dm) | spike[r0:r0 + CELLS, r0:r0 + CELLS], field, spike


def fill(world, manifest, entry, floor_dm, iterations, passes=4):
    """Refill the no-data cells of one tile; the window covers its 8 neighbours as fixed boundary. A cell the first
    fill turns into a lone pit (an edge sample with too few valid neighbours to be judged before) is caught by the
    next pass, judged again in the filled window."""
    chunks = {(c['x'], c['z']): c for c in manifest['chunks']}
    tiles = {}
    for dx in (-CHUNK, 0, CHUNK):
        for dz in (-CHUNK, 0, CHUNK):
            chunk = chunks.get((entry['x'] + dx, entry['z'] + dz))
            if chunk:
                tiles[(dx, dz)] = Tile(world, chunk)
    own = tiles[(0, 0)]
    r0 = CHUNK // GRID
    count = 0
    for name in ('terrain', 'underlay'):
        grid = getattr(own, name)
        if grid is None:
            continue
        for _ in range(passes):
            bad, field, spike = _own_holes(tiles, name, floor_dm)
            if not bad.any():
                break
            field[spike] = np.nan
            missing = np.isnan(field)
            if missing.all():
                raise ValueError(f'{entry["file"]}: no valid {name} cells to fill from')
            filled = membrane(np.where(missing, 0, field), missing, iterations)
            grid[bad] = np.rint(filled[r0:r0 + CELLS, r0:r0 + CELLS][bad]).astype('<i2')
        count += int(_own_holes(tiles, name, floor_dm)[0].sum())
    if count:
        raise ValueError(f'{entry["file"]}: {count} cells still below the floor')
    own.raw[24:24 + 2 * CELLS * CELLS] = own.terrain.tobytes()
    if own.underlay is not None:
        own.raw[own.underlay_at:own.underlay_at + 2 * CELLS * CELLS] = own.underlay.tobytes()
    own.path.write_bytes(gzip.compress(bytes(own.raw), compresslevel=5, mtime=0))


def apply(world, fix):
    """Fix step for fixes/zzz-ground-nodata.json (see pipeline/fixes.py). A tile is filled where its terrain or its
    underlay holds no-data cells."""
    world = Path(world)
    params = fix.get('params', {})
    floor_dm = round(params.get('floor', 50.0) * 10)
    iterations = int(params.get('iterations', 3000))
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    fixed = []
    for entry in manifest['chunks']:
        tile = Tile(world, entry)
        below = tile.terrain < floor_dm
        if tile.underlay is not None:
            below = below | (tile.underlay < floor_dm)
        count = int(holes(tile, floor_dm).sum()) if below.any() else 0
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
