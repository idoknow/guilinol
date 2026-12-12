"""Stone quay walls along high urban banks (docs/foundation-repair.md P3-3).

Fix step for pipeline/fixes/zzz-water-quays.json, run after every step that moves the ground, the streets or the
bridge decks, and before the building steps (zzzz-*):

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzz-water-quays

Why: the bank between a street and a river or lake is drawn by the 4 m ground mesh. Where the street stands 2-10 m
above the water (D `high-bank`, 740 findings on the dev pack, half of them registered embankments) the bank is one
or two 4 m triangles of rock dropping from the street to the river bed: a ragged scree slope with no edge, nothing
between the pavement and the drop, the water's edge zig-zagging over the grid. A city embankment is a vertical stone
quay with a parapet.

Rule:

- A crest sample is a dry sample of a wet tile that stands at least `minHeight` m above the water of a wet sample
  next to it, within `streetReach` m of a drawn street (any tile) or `bankReach` m of an archive bank wall (street
  list 2 of the tile or a neighbour, retired or not): the archive marks that bank as a built one.
- Every triangle of the tile's mesh with two crest samples and one wet sample gives a wall edge between the two
  crest samples, facing the wet one. Wall edges chain into polylines through shared samples; runs shorter than
  `minRun` m are dropped.
- A shore running across the mesh diagonal is a 4 m staircase of crest samples: the wall runs straight between its
  outer corners (`maxNotch`, `maxSpan`, never across a tile border, so each tile stores and draws whole walls), and
  a slab at the crest fills the notches behind it.
- Where a street is drawn out over the bank the wall steps out to clear it (up to `maxShift` m), with the same slab
  between the crest line and the wall; there and in the notches the wall stands free down to its foot. Where no
  shift clears the street the wall stands as far out as the bank triangle allows and its top stays 5 cm under the
  lowest street over it (no parapet: the street is drawn on the quay).
- The wall: `thickness` m of stone from `foot` m under the water up to `parapet` m above the crest, with a coping,
  end faces and the inner face down to `bury` m under the crest. Outer corners are mitred so a bent run stays
  closed. Under a bridge deck within 2 m the wall is the abutment: its top stays `deckClearance` m under the deck,
  but never below the crest.
- The ground between the crest and the wet sample is one triangle: whatever of it stands above the water in front
  of the wall would read as a rock ramp leaning on the quay. The wet samples whose dry neighbours all carry a wall
  are lowered until that part is no wider than `sliver` m in front of the wall line, at most `maxDepth` m under the
  water: deep water at the quay foot. Not within `deckReach` m of a bridge deck, whose ends land on that ground
  (zz-deck-end-refit). Only wet samples move, only down; the water grid is unchanged.
- Where a street is drawn out over the water itself, or so far over the bank that no crest wall fits outside it,
  the street's own outer edge is the quay (an edge quay): along every edge piece (`edgePiece` m) of a walkable
  street at grade (or within `edgeReach` m of street at grade) whose outside is no street, has water within one 4 m cell, lies `edgeOpen` m below the street
  2 m out, and is `minHeight` m above that water, with no bank quay within `edgeClear` m outside it and no bridge
  deck over it, a wall stands just outside the edge: `thickness` m thick, from `foot` m under the water to
  `parapet` m above the street, its inner face down to `bury` m under the street. The bed is not lowered there.
- The triangles go into collision element 11 (chunk-local cm, 9 integers per triangle, y absolute cm), separate
  from zz-edge-structures' element 10, which world step 0005 recomputes. The client draws them in stone and gives
  them the same collider as element 10 (web/src/world.ts, web/src/look/bridge.ts, web/src/walk/physics.ts).
- The archive bank wall segments a bank quay replaces (both ends and the middle within `retireReach` m of a crest
  sample carrying a quay wall) get an 8th field, 1, after their endTop: retired. The client neither draws nor
  collides them (street-worker.ts, walk/physics.ts); a client that does not know the field draws them as before.
  Every other segment loses the field, so the flags follow the walls of the run. The archive walls stand on the
  waterline in front of the crest, so a quay and an archive wall drawn together are two walls one cell apart.
- The 阳桥 channel (tiles 100_40 / 101_40) is cut by the client only (`openYangqiaoChannel`): its cut samples below
  the channel water count as water here, so its banks get quays too; the channel and its bed are not written.

Idempotent: the crest test only reads dry samples, the water grid and the archive walls (flagged or not); lowered wet
samples never rise again, and the same walls and flags come out of the same ground (a second run changes no byte).
"""
import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.ndimage import binary_dilation, distance_transform_edt, minimum_filter
from shapely.geometry import Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

import tile_json
from PIL import Image, ImageDraw

from road_terrain_grade import CELLS, DRY, GRID, PATH_SECTIONS, SIZE, WALK_KINDS, triangles_at
from water_banks import Banks

QUAYS = 11  # collision element with the quay triangles (cm)
CHANNEL = Path(__file__).resolve().parent / 'data/landmarks/yangqiao-channel.json'
CHANNEL_TILES = {(-1280, 256), (-1024, 256)}  # the tiles the client cuts the 阳桥 channel into
DEFAULTS = {
    'fineMesh': False,    # never re-mesh a dry tile here (z-road-terrain-grade did)
    'minHeight': 1.5,     # m crest above the water that gets a quay
    'streetReach': 15.0,  # m from a street at grade
    'bankReach': 6.0,     # m from an archive bank wall (street list 2): a crest there gets a quay too
    'retireReach': 5.0,   # m from a quay-walled crest sample: an archive bank segment there is retired
    'deckClearance': 0.3, # m the wall top stays under a bridge deck within 2 m (not below the crest)
    'deckReach': 8,       # m from a bridge deck the bed is not lowered: the deck ends land on it
    'minRun': 4.0,        # m shortest wall run kept
    'parapet': 0.9,       # m the wall stands above the crest
    'thickness': 0.6,     # m wall thickness, outward of the crest line
    'foot': 1.5,          # m the outer face reaches under the water
    'bury': 0.4,          # m the inner face reaches under the crest
    'sliver': 0.5,        # m of ground left above the water in front of the crest line
    'maxShift': 2.5,      # m the wall may stand out of the crest line, under a street drawn over the bank
    'maxSpan': 40.0,      # m longest straight wall between two crest samples
    'maxNotch': 3.0,      # m deepest notch of the crest staircase behind a straight wall
    'maxDepth': 20.0,     # m deepest bed at the quay foot
    'edgePiece': 2.0,     # m longest piece of a street edge tested for an edge quay
    'edgeOpen': 1.0,      # m the ground 2 m out of a street edge lies below the street for an edge quay
    'edgeClear': 3.5,     # m out of a street edge within which a bank quay already closes the drop
    'edgeReach': 12,      # m from street at grade a street drawn out over the water may be to get an edge quay
}

# the tile mesh at the 4 m step (world.ts detail): per cell a=(r,c) b=(r,c+1) c=(r+1,c) d=(r+1,c+1), (a,b,c) (d,c,b)
_TRIANGLES = (((0, 0), (0, 1), (1, 0)), ((1, 1), (1, 0), (0, 1)))


class Quays(Banks):
    def __init__(self, world, params=None, only=None):
        # a scoped run writes the selected tiles and their neighbours (shared edge samples must agree), so it loads
        # one more ring as context: a neighbour's quay can depend on a street in the tile beyond it
        super().__init__(world, {**DEFAULTS, **(params or {})}, only, halo=2 if only else 1)
        self.domain = None  # tile keys a scoped run writes (beds and walls); None: every tile
        if only:
            chosen = [key for key, tile in self.tiles.items() if tile.entry['file'][:-4] in only]
            self.domain = {(x + dx * SIZE, z + dz * SIZE) for x, z in chosen for dx in (-1, 0, 1) for dz in (-1, 0, 1)}
            self.domain &= set(self.tiles)
            self.write_domain = self.domain  # the context ring is never written, not even its shared seam samples
        self.ceiling = {}  # global sample -> highest wall top under a bridge deck (m)
        self.near_deck = set()  # global samples within deckReach of a bridge deck: the bed there stays
        self._open_channel()

    def _open_channel(self):
        """The 阳桥 river channel is cut into tiles 100_40 / 101_40 by the client (`openYangqiaoChannel`, a C-class
        runtime fix: the street worker samples the ground before the cut). Its water is real to the player, so the
        quays see it too: the cut samples below the channel water become wet here. Their bed is the client's to
        lower, so it stays (kept out of the bed trench like a deck end). Nothing about the channel is written."""
        channel = json.loads(CHANNEL.read_bytes())
        for (x, z), tile in self.tiles.items():
            if (x, z) not in CHANNEL_TILES:
                continue
            water = tile.water.copy()
            for east, south, level in channel['cuts']:
                col, row = (east - x) // GRID, (south - z) // GRID
                if 0 <= col < CELLS and 0 <= row < CELLS and min(int(tile.drawn[row, col]), level) < channel['waterDm']:
                    water[row, col] = channel['waterDm']
                    self.near_deck.add(int(self.flat(tile)[row * CELLS + col]))
            tile.water, tile.wet = water, water != DRY

    def _bank_near(self, tile):
        """Per sample: within bankReach of an archive bank wall segment of this tile or a neighbour, retired or not
        (so a second run sees the same banks)."""
        segs = [other.banks + np.array([other.x - tile.x, other.z - tile.z] * 2)
                for dx in (-1, 0, 1) for dz in (-1, 0, 1)
                if (other := self.tiles.get((tile.x + dx * SIZE, tile.z + dz * SIZE))) is not None and len(other.banks)]
        if not segs:
            return np.zeros((CELLS, CELLS), bool)
        return segment_distance(np.mgrid[0:CELLS, 0:CELLS][::-1].reshape(2, -1).T * GRID,
                                np.concatenate(segs)).reshape(CELLS, CELLS) <= self.p['bankReach']

    def _crest_tests(self, tile):
        """Per sample of a wet tile: within streetReach of a drawn street or bankReach of an archive bank wall. The lowest bridge deck within 2 m less
        `deckClearance` is noted in self.ceiling: there the wall is the bridge abutment, its top under the deck."""
        pad = math.ceil(self.p['streetReach']) + 2
        big, _ = self.neighbourhood_mask(tile, 'mask', pad=pad)
        rows, cols = np.mgrid[0:CELLS, 0:CELLS]
        sr = np.clip(rows * GRID + pad, 0, big.shape[0] - 1)
        sc = np.clip(cols * GRID + pad, 0, big.shape[1] - 1)
        near = (distance_transform_edt(~big)[sr, sc] <= self.p['streetReach']) if big.any() else np.zeros((CELLS, CELLS), bool)
        near |= self._bank_near(tile)
        decks, _ = self.neighbourhood_mask(tile, 'deck_floor', pad=2, fill=1e9)
        reach = self.p['deckReach']
        wide, _ = self.neighbourhood_mask(tile, 'deck_floor', pad=reach, fill=1e9)
        if (wide < 1e8).any():
            under = minimum_filter(wide, size=2 * reach + 1)[reach:reach + SIZE + 1:GRID, reach:reach + SIZE + 1:GRID] < 1e8
            self.near_deck.update(int(i) for i in self.flat(tile)[under.reshape(-1)])
        if (decks < 1e8).any():
            floor = minimum_filter(decks, size=5)[2:SIZE + 3:GRID, 2:SIZE + 3:GRID] - self.p['deckClearance']
            for idx, cap in zip(self.flat(tile)[(floor < 1e8).reshape(-1)], floor[floor < 1e8]):
                self.ceiling[int(idx)] = min(self.ceiling.get(int(idx), 1e9), float(cap))
        return near

    def find(self):
        """Wall edges {(u, v): (w, level dm, shift m, cap m)} keyed by global sample ids, u < v; w is the wet sample
        faced, shift how far out of the crest line the wall stands to clear a street drawn out over the bank, and cap
        the highest its top may stand (under a street it could not clear), else None."""
        self.mark_plateau()
        minimum = round(self.p['minHeight'] * 10)
        edges = {}
        for tile in self.tiles.values():
            if not tile.wet.any():
                continue
            ok = self._crest_tests(tile)
            if not ok.any():
                continue
            flat = self.flat(tile).reshape(CELLS, CELLS)
            g = self.g.reshape(-1)
            for r in range(CELLS - 1):
                for c in range(CELLS - 1):
                    for tri in _TRIANGLES:
                        pts = [(r + a, c + b) for a, b in tri]
                        wet = [tile.wet[p] for p in pts]
                        if sum(wet) != 1:
                            continue
                        w = pts[wet.index(True)]
                        u, v = (p for p in pts if p != w)
                        level = int(tile.water[w])
                        if not (ok[u] and ok[v]):
                            continue
                        if g[flat[u]] - level < minimum or g[flat[v]] - level < minimum:
                            continue
                        a, b = sorted((int(flat[u]), int(flat[v])))
                        found = self._shift(a, b, int(flat[w]))
                        if found is None:
                            continue
                        edges[(a, b)] = (int(flat[w]), level, *found)
        return edges

    def _street(self, x, z):
        """Any street path drawn over the world point (1 m rasters of every tile)."""
        tile = self.tiles.get((math.floor(x / SIZE) * SIZE, math.floor(z / SIZE) * SIZE))
        if tile is None:
            return False
        col, row = min(int(x - tile.x), SIZE - 1), min(int(z - tile.z), SIZE - 1)
        return any(m is not None and m[row, col] for m in (tile.mask, tile.fixed))

    def _shift(self, a, b, w):
        """(shift, cap) for the wall between samples a and b facing w. shift: how far out of the crest line (m, toward
        w) the wall must stand to clear the streets: a street drawn out over the bank keeps its edge and the quay
        stands under it, with a slab between (`maxShift`). Where no shift clears them the wall stands as far out as
        the bank triangle allows and its top stays just under the lowest street over it (cap, m): the street is
        drawn on the quay, its edge over the water. None where not even that leaves room, or where the street runs
        out over the wet sample itself (edge_quays builds the quay at the street's own edge)."""
        pa, pb, pw = self.xz(a), self.xz(b), self.xz(w)
        d = pb - pa
        n = np.array([d[1], -d[0]]) / np.hypot(*d)
        if np.dot(pw - pa, n) < 0:
            n = -n
        room = float(np.dot(pw - pa, n)) - self.p['thickness'] - 0.5
        if room < 0:
            return None
        ts = np.linspace(0, 1, max(2, round(np.hypot(*d) / 0.5) + 1))
        footprint = lambda shift: [pa + d * t + n * o for t in ts for o in (
            shift + 0.2, shift + 0.5 * self.p['thickness'] + 0.1, shift + self.p['thickness'] + 0.2)]
        widest = 0.0
        for shift in np.arange(0, min(self.p['maxShift'], room) + 1e-9, 0.25):
            widest = float(shift)
            if not any(self._street(*q) for q in footprint(shift)):
                return float(shift), None
        if self._street(*((pa + pb + pw) / 3)) and self._street(*(pw * 0.8 + (pa + pb) * 0.1)):
            return None  # the street runs out over the water itself: its own edge gets the quay (edge_quays)
        tops = [t for t in (self._street_top(*q) for q in footprint(widest)) if t is not None]
        return (widest, min(tops) - 0.05) if tops else None

    def _street_top(self, x, z):
        """The drawn street level (m) at a world point on a walkable street at grade, else None."""
        tile = self.tiles.get((math.floor(x / SIZE) * SIZE, math.floor(z / SIZE) * SIZE))
        if tile is None or tile.top is None:
            return None
        value = tile.top[min(int(z - tile.z), SIZE - 1), min(int(x - tile.x), SIZE - 1)]
        return float(value) if value < 1e8 else None

    def chains(self, edges):
        """Polylines of global sample ids through the wall edges (open runs and closed loops)."""
        links = defaultdict(list)
        for a, b in edges:
            links[a].append(b)
            links[b].append(a)
        seen, runs = set(), []

        def walk(start, nxt):
            run = [start, nxt]
            seen.add(tuple(sorted((start, nxt))))
            while True:
                here = run[-1]
                options = [n for n in links[here] if tuple(sorted((here, n))) not in seen]
                if len(links[here]) != 2 or not options:
                    return run
                seen.add(tuple(sorted((here, options[0]))))
                run.append(options[0])

        # open runs start at a sample that is not a plain chain link, loops anywhere
        for node in sorted(links):
            if len(links[node]) != 2:
                for n in sorted(links[node]):
                    if tuple(sorted((node, n))) not in seen:
                        runs.append(walk(node, n))
        for node in sorted(links):
            for n in sorted(links[node]):
                if tuple(sorted((node, n))) not in seen:
                    runs.append(walk(node, n))
        return runs

    def xz(self, idx):
        r, c = divmod(int(idx), self.cols)
        return np.array([c * GRID + self.left, r * GRID + self.top], np.float64)

    def _straighten(self, pts, normals, pinned=()):
        """Indices of the run samples the wall runs straight between: from each kept sample the farthest one such that
        every sample skipped lies on the land side of the line (at most `maxNotch` m behind it) and the line turns no
        more than ~45 degrees from the skipped edges. A shore running across the mesh diagonal is a 4 m staircase of
        crest samples; the wall takes its outer corners and the notches behind it get a slab. A pinned sample (under
        a bridge deck, where the wall top drops) is never skipped, so the lowered top is not interpolated away."""
        p = self.p
        keep, i, last = [0], 0, len(pts) - 1
        while i < last:
            best = i + 1
            for j in range(i + 2, last + 1) if best not in pinned else ():
                d = pts[j] - pts[i]
                if np.hypot(*d) > p['maxSpan'] or self._crosses_tile(pts[i], pts[j]):
                    break
                n = np.array([d[1], -d[0]]) / np.hypot(*d)
                mean = sum(normals[i:j])
                if np.dot(n, mean) < 0:
                    n = -n
                if np.dot(n, mean / (np.hypot(*mean) or 1)) < 0.7:
                    break
                behind = [float(np.dot(pts[k] - pts[i], n)) for k in range(i + 1, j)]
                if max(behind) > 0.05 or min(behind) < -p['maxNotch']:
                    break
                best = j
                if j in pinned:
                    break
            keep.append(best)
            i = best
        return keep

    @staticmethod
    def _crosses_tile(a, b):
        """The open segment a-b crosses a tile border: a straight wall stays in one tile, which stores and draws it."""
        for k in (0, 1):
            lo, hi = sorted((a[k], b[k]))
            if math.floor(hi / SIZE - 1e-9) > math.floor(lo / SIZE + 1e-9):
                return True
        return False

    def walls(self, edges, runs):
        """World-space wall triangles (n, 3, 3) and the trench targets {wet sample: bed dm}."""
        p = self.p
        g = self.g.reshape(-1)
        tris, trench, kept, heights, reach = [], {}, 0, {}, {}

        def quad(a, b, c, d):
            tris.extend([(a, b, c), (a, c, d)])

        def v(q, y):
            return (q[0], y, q[1])

        for run in runs:
            pts = [self.xz(i) for i in run]
            closed = run[0] == run[-1]
            length = sum(np.hypot(*(pts[i + 1] - pts[i])) for i in range(len(pts) - 1))
            if length < p['minRun']:
                continue
            kept += length
            # outward (water side) unit normal, water level and street shift of each crest edge
            normals, levels, shifts, caps = [], [], [], []
            for a, b in zip(run, run[1:]):
                w, level, shift, cap = edges[tuple(sorted((a, b)))]
                caps.append(1e9 if cap is None else cap)
                d = self.xz(b) - self.xz(a)
                n = np.array([d[1], -d[0]]) / np.hypot(*d)
                if np.dot(self.xz(w) - self.xz(a), n) < 0:
                    n = -n
                normals.append(n)
                levels.append(level / 10)
                shifts.append(shift)
            crest = [g[i] / 10 for i in run]
            # samples under a bridge deck keep their own (lower) wall top; a street's cap holds for its whole span
            keep = self._straighten(pts, normals, {k for k, idx in enumerate(run) if idx in self.ceiling})
            spans = list(zip(keep, keep[1:]))
            # each span: the straight line's outward normal, its water, shift, and the top it must clear
            span_n, span_water, span_shift, span_top, span_cap = [], [], [], [], []
            for i, j in spans:
                d = pts[j] - pts[i]
                n = np.array([d[1], -d[0]]) / np.hypot(*d)
                if np.dot(n, sum(normals[i:j])) < 0:
                    n = -n
                span_n.append(n)
                span_water.append(min(levels[i:j]))
                span_shift.append(max(shifts[i:j]))
                span_top.append(max(crest[i:j + 1]) + p['parapet'])
                span_cap.append(min(caps[i:j]))
            m = len(keep)
            adjacent = lambda values, k, pick: pick(values[s] for s in (k - 1, k) if 0 <= s < len(values))
            loop = closed and m > 2
            mitres, water, shift, top, low = [], [], [], [], []
            for k in range(m):
                adj = [span_n[s] for s in (k - 1, k) if 0 <= s < len(spans)]
                around = [s for s in (k - 1, k) if 0 <= s < len(spans)]
                if loop and k in (0, m - 1):
                    adj, around = [span_n[-1], span_n[0]], [len(spans) - 1, 0]
                mean = sum(adj)
                mean = mean / (np.hypot(*mean) or 1)
                mitres.append(mean / max(min(float(np.dot(mean, n)) for n in adj), 0.35))
                water.append(min(span_water[s] for s in around))
                shift.append(max(span_shift[s] for s in around))
                # under a bridge deck the wall is its abutment: up to the deck, never below the crest
                cap = max(min(self.ceiling.get(run[keep[k]], 1e9), min(span_cap[s] for s in around)), crest[keep[k]] - 0.05)
                top.append(min(max(span_top[s] for s in around), cap))
                low.append(water[-1] - p['foot'])
            inside = [pts[keep[k]] + mitres[k] * shift[k] for k in range(m)]
            outside = [pts[keep[k]] + mitres[k] * (shift[k] + p['thickness']) for k in range(m)]
            for s_, (i, j) in enumerate(spans):
                a, b = s_, s_ + 1
                # slab from the crest samples out to the wall's inner face, wherever they lie apart
                foot = []
                for k in range(i, j + 1):
                    t = (k - i) / (j - i)
                    line = inside[a] + (inside[b] - inside[a]) * t
                    gap = float(np.dot(line - pts[k], span_n[s_]))
                    foot.append((line, gap))
                    reach[run[k]] = max(reach.get(run[k], 0.0), gap)
                    heights[run[k]] = max(heights.get(run[k], 0.0), crest[k] - span_water[s_])
                free = any(gap > 0.05 for _, gap in foot)
                for k in range(i, j):
                    if foot[k - i][1] > 0.05 or foot[k + 1 - i][1] > 0.05:
                        y0, y1 = crest[k] - 0.05, crest[k + 1] - 0.05
                        quad(v(pts[k], y0), v(foot[k - i][0], y0), v(foot[k + 1 - i][0], y1), v(pts[k + 1], y1))
                inner = [low[a], low[b]] if free else [crest[i] - p['bury'], crest[j] - p['bury']]
                I0, I1, O0, O1 = inside[a], inside[b], outside[a], outside[b]
                quad(v(O0, low[a]), v(O1, low[b]), v(O1, top[b]), v(O0, top[a]))        # outer face
                quad(v(I0, top[a]), v(O0, top[a]), v(O1, top[b]), v(I1, top[b]))        # coping
                quad(v(I1, inner[1]), v(I0, inner[0]), v(I0, top[a]), v(I1, top[b]))    # inner face
            if not loop:
                for k in (0, m - 1):
                    quad(v(inside[k], low[k]), v(outside[k], low[k]), v(outside[k], top[k]), v(inside[k], top[k]))
        self.walled = set(heights)  # crest samples carrying a bank quay
        # the bed in front: no more than `sliver` m of a crest triangle above the water in front of the wall. Only
        # wet samples whose dry neighbours all carry a wall sink, so a bank without a quay keeps its slope
        walled = set(heights)
        for a in sorted(walled):
            for w, distance in self._wet_neighbours(a):
                if w in self.near_deck or not all(n in walled for n in self._dry_neighbours(w)):
                    continue
                level = self.water_level[w] / 10
                depth = min(max(heights[a] * (distance / (reach[a] + p['sliver']) - 1), p['foot']), p['maxDepth'])
                target = math.floor((level - depth) * 10)
                trench[w] = min(trench.get(w, target), target)
        return np.asarray(tris, np.float64).reshape(-1, 3, 3), trench, kept

    def _dry_neighbours(self, idx):
        r, c = divmod(int(idx), self.cols)
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                rr, cc = r + dr, c + dc
                if (dr or dc) and 0 <= rr < self.rows and 0 <= cc < self.cols and self.water_level[rr * self.cols + cc] == DRY:
                    yield rr * self.cols + cc

    def _wet_neighbours(self, idx):
        r, c = divmod(int(idx), self.cols)
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                rr, cc = r + dr, c + dc
                if (dr or dc) and 0 <= rr < self.rows and 0 <= cc < self.cols and self.water_level[rr * self.cols + cc] != DRY:
                    yield rr * self.cols + cc, GRID * math.hypot(dr, dc)

    def edge_quays(self, bank):
        """World-space triangles of the edge quays (see Rule) and their length (m); bank: the crest quays' triangles."""
        p = self.p
        taken = {}
        for tri in bank:  # 1 m footprint of the bank quays, per tile
            key = (math.floor(tri[:, 0].mean() / SIZE) * SIZE, math.floor(tri[:, 2].mean() / SIZE) * SIZE)
            image = taken.setdefault(key, Image.new('1', (SIZE + 2 * 8, SIZE + 2 * 8), 0))
            ImageDraw.Draw(image).polygon([(x - key[0] + 8, z - key[1] + 8) for x, _, z in tri], fill=1, outline=1)
        taken = {k: np.asarray(v, dtype=bool) for k, v in taken.items()}

        def near_bank(key, pt, n):
            image = taken.get(key)
            if image is None:
                return False
            for d in np.arange(0, p['edgeClear'] + 1e-9, 0.5):
                x, z = pt + n * d + 8
                if 0 <= x < SIZE + 16 and 0 <= z < SIZE + 16 and image[int(z), int(x)]:
                    return True
            return False

        tris, length = [], 0.0

        def quad(a, b, c, d):
            tris.extend([(a, b, c), (a, c, d)])

        for tile in self.tiles.values():
            if not tile.wet.any() or tile.plateau is None:
                continue
            key = (tile.x, tile.z)
            streets = tile_json.read(tile.path)[3][1]
            gidx, gw = self.mesh(tile)
            # walkable street at base level, at grade or within `edgeReach` m of street at grade (drawn out over
            # the water, where no ground is near to call it at grade; a flyover far from any is left alone)
            reach = round(p['edgeReach'])
            yy, xx = np.mgrid[-reach:reach + 1, -reach:reach + 1]
            usable = tile.mask & binary_dilation(tile.plateau, structure=xx ** 2 + yy ** 2 <= reach * reach)
            if tile.keepout is not None:
                usable &= ~tile.keepout

            def top_at(pt):
                x, z = int(np.floor(pt[0])), int(np.floor(pt[1]))
                if not (0 <= x < SIZE and 0 <= z < SIZE) or not usable[z, x]:
                    return None
                if tile.deck_floor is not None and tile.deck_floor[z, x] < 1e8:
                    return None
                # as the street worker draws it: max(ctrl, ground), blended across station road bands
                return tile.drawn_base(x + 0.5, z + 0.5, float(ground_at((x + 0.5, z + 0.5))))

            def water_near(pt):
                c, r = int(np.floor(pt[0] / GRID)), int(np.floor(pt[1] / GRID))
                levels = [tile.water[rr, cc] for rr in (r, r + 1) for cc in (c, c + 1)
                          if 0 <= rr < CELLS and 0 <= cc < CELLS and tile.water[rr, cc] != DRY]
                return max(levels) / 10 if levels else None

            def ground_at(pt):
                if not (0 <= pt[0] < SIZE and 0 <= pt[1] < SIZE):
                    return None
                ids, bary = triangles_at(tile.step, np.array([pt[0]]), np.array([pt[1]]))
                return float(self.render(gidx, gw, ids, bary, self.g)[0])

            # the outline of everything drawn as street (all paths, all kinds): its edge pieces are tested, each with
            # the outward normal; the union's exteriors run counter-clockwise, holes clockwise (shapely orient)
            shapes = []
            for section in PATH_SECTIONS:
                for path in (streets[section] if section < len(streets) and streets[section] else []):
                    rings = [np.asarray(ring, np.float64) / 100 for ring in (path[1:] if path else []) if len(ring) >= 3]
                    if rings:  # holes kept: a water opening inside a paved area has a quay edge too
                        shape = Polygon(rings[0], rings[1:]).buffer(0)
                        if not shape.is_empty:
                            shapes.append(shape)
            if not shapes:
                continue
            union = unary_union(shapes).buffer(0.05).buffer(-0.05)
            outlines = []
            for poly in getattr(union, 'geoms', [union]):
                poly = orient(poly, 1.0)
                outlines.extend([poly.exterior] + list(poly.interiors))
            for outline in outlines:
                ring = np.asarray(outline.coords, np.float64)[:-1]
                if len(ring) < 3:
                    continue
                pieces = []  # (a, b, outward normal, water level, street) of accepted pieces in order; None between
                for a, b in zip(ring, np.roll(ring, -1, axis=0)):
                    d = b - a
                    length_ab = float(np.hypot(*d))
                    if length_ab < 1e-6:
                        continue
                    n = np.array([d[1], -d[0]]) / length_ab
                    count = max(1, math.ceil(length_ab / p['edgePiece']))
                    for k in range(count):
                        a_k, b_k = a + d * k / count, a + d * (k + 1) / count
                        mid = (a_k + b_k) / 2
                        street = top_at(mid - n * 0.4)
                        level = water_near(mid + n * 2)
                        ground = ground_at(mid + n * 2)
                        ok = (street is not None and level is not None and ground is not None
                              and street - level >= p['minHeight']
                              and max(ground, level) <= street - p['edgeOpen']
                              and not near_bank(key, mid, n))
                        pieces.append((a_k, b_k, n, level, street) if ok else None)
                runs, current = [], []
                for piece in pieces + [None]:
                    if piece is None:
                        if current:
                            runs.append(current)
                        current = []
                    else:
                        current.append(piece)
                for run in runs:
                    run_length = sum(float(np.hypot(*(b - a))) for a, b, *_ in run)
                    if run_length < p['minRun']:
                        continue
                    length += run_length
                    pts = [run[0][0]] + [b for _, b, *_ in run]
                    normals = [n for _, _, n, *_ in run]
                    m = len(pts)
                    verts = []
                    for k in range(m):
                        adj = [normals[j] for j in (k - 1, k) if 0 <= j < len(normals)]
                        mean = sum(adj)
                        mean = mean / (np.hypot(*mean) or 1)
                        mitre = mean / max(min(float(np.dot(mean, n)) for n in adj), 0.35)
                        near = [run[j] for j in (k - 1, k) if 0 <= j < len(run)]
                        street = top_at(pts[k] - mean * 0.4)
                        street = max(x[4] for x in near) if street is None else street
                        low = min(x[3] for x in near) - p['foot']
                        origin = np.array([tile.x, tile.z])
                        verts.append((pts[k] + origin, pts[k] + origin + mitre * p['thickness'],
                                      street + p['parapet'], street - p['bury'], low))
                    v = lambda q, y: (q[0], y, q[1])
                    for (I0, O0, t0, b0, l0), (I1, O1, t1, b1, l1) in zip(verts, verts[1:]):
                        quad(v(O0, l0), v(O1, l1), v(O1, t1), v(O0, t0))  # outer face
                        quad(v(I0, t0), v(O0, t0), v(O1, t1), v(I1, t1))  # coping
                        quad(v(I1, b1), v(I0, b0), v(I0, t0), v(I1, t1))  # inner face
                    for I, O, t, _, l in (verts[0], verts[-1]):
                        quad(v(I, l), v(O, l), v(O, t), v(I, t))
        return np.asarray(tris, np.float64).reshape(-1, 3, 3), length

    def run(self):
        self.water_level = self._globals().reshape(-1)
        edges = self.find()
        runs = self.chains(edges)
        tris, trench, length = self.walls(edges, runs)
        edge, edge_length = self.edge_quays(tris)
        tris, length = np.concatenate([tris, edge]), length + edge_length
        g = self.g.reshape(-1)
        writable = None
        if self.domain is not None:
            # only samples no tile outside the written domain shares: the context ring stays exactly as it is
            inside, outside = np.zeros(self.g.shape, bool), np.zeros(self.g.shape, bool)
            for key, tile in self.tiles.items():
                (inside if key in self.domain else outside)[self.window(tile)] = True
            writable = (inside & ~outside).reshape(-1)
        lowered = 0
        for w, target in sorted(trench.items()):
            if writable is not None and not writable[w]:
                continue
            if target < g[w]:
                g[w] = target
                lowered += 1
        return tris, lowered, length


def segment_distance(points, segments):
    """Distance (m) from each point (n, 2) to the nearest segment (m, 4: ax, az, bx, bz)."""
    a, d = segments[:, :2], segments[:, 2:] - segments[:, :2]
    l2 = np.maximum((d * d).sum(1), 1e-9)
    rel = points[:, None, :] - a[None, :, :]
    t = np.clip((rel * d[None]).sum(2) / l2[None], 0, 1)
    return np.hypot(*(rel - t[..., None] * d[None]).transpose(2, 0, 1)).min(1)


RETIRED = 7  # archive bank segment field: 1 where a quay replaces the wall (the client draws nor collides it)


def retire_banks(world, manifest, quays, only=None):
    """Flag the archive bank segments a bank quay replaces: both ends and the middle within retireReach of a walled
    crest sample. The others lose the flag, so the flags follow the walls of this run. Returns (files, retired)."""
    from scipy.spatial import cKDTree
    walled = np.array([quays.xz(i) for i in sorted(quays.walled)], np.float64).reshape(-1, 2)
    tree = cKDTree(walled) if len(walled) else None
    reach, changed, retired = quays.p['retireReach'], [], 0
    for entry in manifest['chunks']:
        if only is not None and entry['file'][:-4] not in only:
            continue
        path = world / entry['file']
        data, start, size, collision = tile_json.read(path)
        banks = collision[1][2] if len(collision) > 1 and len(collision[1]) > 2 else None
        if not banks:
            continue
        new = []
        for seg in banks:
            ax, az, bx, bz = (v / 10 for v in seg[:4])
            pts = np.array([[ax, az], [bx, bz], [(ax + bx) / 2, (az + bz) / 2]]) + [entry['x'], entry['z']]
            gone = tree is not None and bool((tree.query(pts)[0] <= reach).all())
            # a retired row spells out endTop before its flag; any other row loses a stale flag and is kept as it is
            new.append(list(seg[:6]) + [seg[6] if len(seg) > 6 else seg[4], 1] if gone else list(seg[:RETIRED]))
            retired += gone
        if new != banks:
            collision[1][2] = new
            tile_json.write(path, data, start, size, collision)
            changed.append(entry['file'])
    return changed, retired


def _by_tile(tris, manifest):
    """Triangles per tile file (by centroid), as chunk-local cm integers."""
    size = manifest.get('chunkSize', SIZE)
    by_xz = {(c['x'], c['z']): c['file'] for c in manifest['chunks']}
    out = defaultdict(list)
    for tri in tris:
        cx, cz = tri[:, 0].mean(), tri[:, 2].mean()
        key = (math.floor(cx / size) * size, math.floor(cz / size) * size)
        if key not in by_xz:
            continue
        local = tri - np.array([key[0], 0, key[1]])
        out[by_xz[key]].extend(np.round(local * 100).astype(np.int64).reshape(-1).tolist())
    return out


def write_quays(world, manifest, per_tile, only=None):
    """Element 11 of every tile (or of the `only` tiles: a scoped run leaves the quays of the rest as they are)."""
    changed = []
    for entry in manifest['chunks']:
        if only is not None and entry['file'][:-4] not in only:
            continue
        path = world / entry['file']
        data, start, size, collision = tile_json.read(path)
        old = collision[QUAYS] if len(collision) > QUAYS else None
        new = per_tile.get(entry['file']) or None
        if new == old:
            continue
        collision = list(collision)
        if new is None:
            del collision[QUAYS:]
            while len(collision) > 8 and collision[-1] is None:
                collision.pop()
        else:
            while len(collision) < QUAYS:
                collision.append([] if len(collision) < 8 else None)
            collision[QUAYS:QUAYS + 1] = [new]
        tile_json.write(path, data, start, size, collision)
        changed.append(entry['file'])
    return changed


def run(world, params=None, only=None):
    world = Path(world)
    quays = Quays(world, params, only)
    tris, lowered, length = quays.run()
    stats = quays.write()  # the lowered bed (segments 3 / 11); .grade only records lifts
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    # the walls go to the same tiles as the bed: a scoped run writes the selected tiles and their neighbours (shared
    # edge samples must agree), so a neighbour whose bed was deepened gets its walls too; the outer context ring
    # is read only
    domain = {quays.tiles[key].entry['file'][:-4] for key in quays.domain} if only else None
    changed = write_quays(world, manifest, _by_tile(tris, manifest), domain)
    flagged, retired = retire_banks(world, manifest, quays, domain)
    changed = sorted(set(changed) | set(flagged))
    if changed:
        _patch_sizes(world, manifest, changed)
    return {'metres': round(length), 'triangles': len(tris), 'lowered': lowered, 'tiles': len(changed),
            'groundTiles': stats['tiles'], 'retiredBanks': retired}


def _patch_sizes(world, manifest, files):
    """Rewrite the byte counts of the changed tiles in manifest.json, keeping its text otherwise as it is."""
    import re
    sizes = {file: (world / file).stat().st_size for file in files}
    seen = set()

    def patch(match):
        if match.group(1) not in sizes:
            return match.group(0)
        seen.add(match.group(1))
        return f'"file":"{match.group(1)}","bytes":{sizes[match.group(1)]}'

    text = re.sub(r'"file":"([^"]+)","bytes":(\d+)', patch, (world / 'manifest.json').read_text(encoding='utf-8'))
    if seen != set(sizes):
        raise ValueError(f'{sorted(set(sizes) - seen)[0]}: manifest entry not found')
    (world / 'manifest.json').write_text(text, encoding='utf-8', newline='')


def apply(world, fix, only=None):
    s = run(world, fix.get('params'), only)
    return (f"{s['metres']} m of quay wall ({s['triangles']} triangles) in {s['tiles']} tiles, "
            f"{s['lowered']} bed samples lowered at the quay foot in {s['groundTiles']} tiles, "
            f"{s['retiredBanks']} archive bank wall segments retired behind a quay")


if __name__ == '__main__':
    import sys
    from fixes import load
    print(apply(Path(sys.argv[1]), load('zzz-water-quays'), set(sys.argv[2].split(',')) if len(sys.argv) > 2 else None))
