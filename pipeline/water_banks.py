"""Grade the river and lake banks beside streets (IDOK-1172, part of IDOK-1153).

Fix step for pipeline/fixes/z-water-banks.json, run after z-road-terrain-grade on all tiles of a built or published
pack:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only z-water-banks

Why: z-road-terrain-grade raises only dry ground. Where a street runs along a river or lake the grid samples between
the street and the water are wet (their drawn height is the river bed), so the street edge stood as a 1-2 m vertical
skirt over the water's edge (IDOK-1155 audit `street-edge-wall-at-water`, 4.8k findings) and street pixels within
1.5 m of the shore stayed above the ground (741 `roadctrl-over-terrain` >= 1 m points next to water).

Rule (one rule for every shore, frozen core included, uses the same mesh model as road_terrain_grade):

- A bank profile runs out from every at-grade street pixel: within `reach` m of the street the ground is the street
  level (road control surface, or the station road level), further out it falls `slope` m per metre, down to
  `bankReach` m. Grid samples of wet tiles within `bankReach` m of a street and within `shoreBand` samples of water
  (dry and wet ones) are raised to that profile, never lowered, at most `maxLift` m.
- A wet sample raised above its water level becomes bank: the water surface is clipped where the bed rises above it
  (look/water.ts), so the water's edge moves to the foot of the new bank; the water grid itself is unchanged, so the
  tile mesh and its neighbours' edges stay as they are.
- The steep part between the raised bank and the river bed is drawn as stone by the ground shader (slope above
  ~40 degrees is full rock, look/urban-ground.ts); gentle profiles stay grass. That gives the two bank sections:
  stone revetment where the street is high above the water, grass slope where it is low.
- Streets never move: the same ceiling as road_terrain_grade (ground under every street pixel at or below
  `max(ctrl - clearance, old ground)`), kept by its settle loop. Bridge decks keep `deckClearance` m above the bank.
- Trees and grass within 1 m of the old ground move with it. `<tile>.grade` accumulates this lift on top of the
  road grade lift.
"""
import gzip
import math
from pathlib import Path

import numpy as np
from scipy.ndimage import binary_dilation, distance_transform_edt, minimum_filter

import road_terrain_grade as rtg
from road_terrain_grade import CELLS, GRID, SIZE, Grade

DEFAULTS = {**rtg.DEFAULTS, 'reach': 1.5, 'slope': 0.5, 'bankReach': 6.0, 'shoreBand': 2, 'maxLift': 8.0,
            'deckClearance': 0.8, 'deckReach': 8, 'maxSlope': 1.5, 'rings': 2, 'keepWet': 12}


def _shift(a, dr, dc, fill):
    """b[r, c] = a[r + dr, c + dc] (fill outside)."""
    b = np.full(a.shape, fill, a.dtype)
    R, C = a.shape
    b[max(0, -dr):R - max(0, dr), max(0, -dc):C - max(0, dc)] = a[max(0, dr):R - max(0, -dr), max(0, dc):C - max(0, -dc)]
    return b


class Banks(Grade):
    def __init__(self, world, params, only=None, halo=1):
        super().__init__(world, {**DEFAULTS, **(params or {})}, only, halo=halo)
        self.p = {**DEFAULTS, **(params or {})}
        self.has_tile = np.zeros(self.g.shape, bool)
        for tile in self.tiles.values():
            self.has_tile[self.window(tile)] = True

    def _owner_level(self, tile, bx, bz):
        """Street level at points given in the tile's local metres (may lie in a neighbour tile)."""
        level = np.full(bx.shape, np.nan)
        ox, oz = np.floor(bx / SIZE).astype(int), np.floor(bz / SIZE).astype(int)
        for dx, dz in set(zip(ox.tolist(), oz.tolist())):
            other = self.tiles.get((tile.x + dx * SIZE, tile.z + dz * SIZE))
            if other is None or other.ctrl is None:
                continue
            pick = (ox == dx) & (oz == dz)
            level[pick] = other.street_level(bx[pick] - dx * SIZE, bz[pick] - dz * SIZE)[0]
        return level

    def raise_banks(self):
        self.mark_plateau()
        flat_g = self.g.reshape(-1)
        flat_0 = self.g0.reshape(-1)
        cap = round(self.p['maxLift'] * 10)
        reach, slope, far = self.p['reach'], self.p['slope'], self.p['bankReach']
        pad = math.ceil(far) + 2
        rows, cols = np.mgrid[0:CELLS, 0:CELLS]
        raised = 0
        for tile in self.tiles.values():
            if not tile.wet.any():
                continue
            big, _ = self.neighbourhood_mask(tile, 'plateau', pad=pad)
            if not big.any():
                continue
            # sample positions in the big raster (pixel centres are at +0.5; sample at the pixel whose corner it is)
            sr = np.clip(rows * GRID + pad, 0, big.shape[0] - 1)
            sc = np.clip(cols * GRID + pad, 0, big.shape[1] - 1)
            dist, (iz, ix) = distance_transform_edt(~big, return_indices=True)
            d = dist[sr, sc]
            band = binary_dilation(tile.wet, iterations=self.p['shoreBand'])
            # dry tile edges are drawn between 32 m nodes: only their nodes can move
            edge = np.zeros_like(band)
            for flag, sl in zip(tile.wet_edges, (np.s_[:, 0], np.s_[:, 64], np.s_[0, :], np.s_[64, :])):
                if not flag:
                    edge[sl] = True
            node = (rows % 8 == 0) & (cols % 8 == 0)
            pick = band & (d <= far) & (~edge | node)
            if tile.keepout is not None:
                keep = binary_dilation(tile.keepout, iterations=2)
                pick &= ~keep[np.clip(rows * GRID, 0, SIZE - 1), np.clip(cols * GRID, 0, SIZE - 1)]
            if not pick.any():
                continue
            pr, pc = np.nonzero(pick)
            nx = ix[sr[pr, pc], sc[pr, pc]] - pad + 0.5
            nz = iz[sr[pr, pc], sc[pr, pc]] - pad + 0.5
            level = self._owner_level(tile, nx, nz)
            profile = level - slope * np.maximum(0.0, d[pr, pc] - reach)
            target = np.floor(profile * 10)
            # bridge decks overhead (own or a neighbour's): stay deckClearance below the lowest one nearby
            dreach = self.p['deckReach']
            decks, _ = self.neighbourhood_mask(tile, 'deck_floor', pad=dreach, fill=1e9)
            if (decks < 1e8).any():
                floor = minimum_filter(decks, size=2 * dreach + 1)[dreach:dreach + SIZE + 1, dreach:dreach + SIZE + 1]
                under = floor[np.clip(pr * GRID, 0, SIZE), np.clip(pc * GRID, 0, SIZE)] - self.p['deckClearance']
                target = np.minimum(target, np.floor(np.minimum(under, 1e5) * 10))
            flat = self.flat(tile).reshape(CELLS, CELLS)[pr, pc]
            ok = np.isfinite(target)
            for j, t in zip(flat[ok], target[ok].astype(np.int64)):
                t = int(min(t, flat_0[j] + cap))
                if t > flat_g[j]:
                    flat_g[j] = t
                    raised += 1
        return raised

    def _globals(self):
        """Global water level (dm, DRY where dry) on the same grid as self.g."""
        level = np.full(self.g.shape, rtg.DRY, np.int32)
        for tile in self.tiles.values():
            if tile.wet.any():
                window = self.window(tile)
                level[window] = np.where(tile.wet, tile.water, level[window])
        return level

    def steepen(self):
        """Cap the bank slope at `maxSlope` (m/m) by raising the river bed at the bank foot, ring by ring.

        A wet sample next to a dry one at height H is raised to H - maxSlope x spacing. It may rise above the water
        (the shore moves out) only where the water stays wide: at least `keepWet` wet samples within 2 samples;
        in narrow channels it stops 0.2 m under the water."""
        level = self._globals()
        wet = level != rtg.DRY
        if not wet.any():
            return 0
        rows, cols = np.nonzero(binary_dilation(wet, iterations=self.p['rings'] + 1))
        r0, r1, c0, c1 = rows.min(), rows.max() + 1, cols.min(), cols.max() + 1
        g = self.g[r0:r1, c0:c1]
        g0 = self.g0[r0:r1, c0:c1]
        lv = level[r0:r1, c0:c1]
        wt = wet[r0:r1, c0:c1]
        known = self.has_tile[r0:r1, c0:c1]
        cap = round(self.p['maxLift'] * 10)
        raised = 0
        from scipy.ndimage import uniform_filter
        for _ in range(self.p['rings']):
            land = (~wt | (g >= lv)) & known
            wide = uniform_filter((wt & (g < lv)).astype(np.float32), size=5, mode='constant') * 25 >= self.p['keepWet']
            best = np.full(g.shape, -10 ** 9, np.int64)
            for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
                drop = round(self.p['maxSlope'] * GRID * math.hypot(dr, dc) * 10)
                h = _shift(np.where(land, g, -10 ** 9).astype(np.int64), dr, dc, -10 ** 9)
                best = np.maximum(best, h - drop)
            target = np.where(wide, best, np.minimum(best, lv - 2))
            target = np.minimum(target, g0 + cap)
            hit = wt & ~land & known & (target > g)
            if not hit.any():
                break
            g[hit] = target[hit]
            raised += int(hit.sum())
        return raised

    def _deck_clamp(self):
        """Undo this step's lift within deckReach of any bridge deck (own or a neighbour's)."""
        dreach = self.p['deckReach']
        for tile in self.tiles.values():
            if tile.deck_floor is None:
                continue
            window = self.window(tile)
            new, old = self.g[window], self.g0[window]
            if (new == old).all():
                continue
            decks, _ = self.neighbourhood_mask(tile, 'deck_floor', pad=dreach, fill=1e9)
            floor = minimum_filter(decks, size=2 * dreach + 1)[dreach:dreach + SIZE + 1:GRID, dreach:dreach + SIZE + 1:GRID]
            # bridge landings stay as they are (their refit is IDOK-1171): no bank lift within deckReach of a deck
            near_deck = floor < 1e8
            self.g[window] = np.where((new > old) & near_deck, old, new).astype(self.g.dtype)

    def _write_grade(self, tile, lift):
        """Accumulate on top of an earlier step's lift (z-road-terrain-grade)."""
        name = tile.entry['file'].replace('.glc', '.grade')
        path = self.world / name
        if path.exists():
            old = np.frombuffer(gzip.decompress(path.read_bytes()), np.uint8).reshape(CELLS, CELLS)
            lift = np.clip(old.astype(np.int32) + lift, 0, 255)
        path.write_bytes(gzip.compress(lift.astype(np.uint8).tobytes(), compresslevel=9, mtime=0))
        return name, path.stat().st_size


def apply(world, fix, only=None):
    banks = Banks(world, fix.get('params'), only)
    raised = banks.raise_banks()
    steep = banks.steepen()
    banks._deck_clamp()
    # road_terrain_grade's settle raises self.g toward self.desired under the street/deck ceilings
    banks.desired = banks.g.copy()
    banks.g[:] = banks.g0
    rounds = banks.settle()
    stats = banks.write()
    return (f'{raised} bank samples raised, {steep} bank feet raised, {rounds} settle rounds, {stats["tiles"]} tiles rewritten '
            f'({stats["samples"]} samples, max {stats["maxLiftDm"] / 10} m), {stats["trees"]} trees and '
            f'{stats["grass"]} grass tufts moved')


if __name__ == '__main__':
    import sys
    from fixes import load
    only = set(sys.argv[2].split(',')) if len(sys.argv) > 2 else None
    print(apply(Path(sys.argv[1]), load('z-water-banks'), only))
