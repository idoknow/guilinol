"""Grade the ground beside every street up to the street (IDOK-1170, part of IDOK-1153).

Fix step for pipeline/fixes/z-road-terrain-grade.json, run on all tiles of a built or published pack:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only z-road-terrain-grade

Why: streets are drawn at `baseLevel = max(roadCtrl, ground)` (web/src/street-worker.ts), where roadCtrl is the
smoothed 8 m B-spline of the road grading. Over every dip the spline runs above the DEM and nothing raised the ground
next to it, so sidewalks stood on a 0.4–3 m open cliff and small lanes floated as flat sheets (IDOK-1155 audit,
`roadctrl-over-terrain`, 45k findings; `terrain-step`).

Rule (one rule for the whole city, frozen core included):

- The ground the client draws is a 4 m (wet tiles) or 8 m (dry tiles) triangle mesh sampled from the tile's drawn
  grid (segment 11 when present, else segment 3), with dry tile edges interpolated between 32 m nodes
  (world.ts `detail()`). Every vertex of a mesh triangle that comes within `reach` m of a walkable street path
  (kinds 0, 1, 4, 5, 6) is raised to the road control surface at that vertex (rounded down to the decimetre), so
  the ground meets the street edge instead of falling away under it. Where the vertex is on a dry tile edge the two
  32 m nodes it is interpolated from are raised instead, so neighbouring tiles keep one edge.
- Only raise, only dry vertices, at most `maxLift` m: a street more than that above the ground is a flyover drawn
  without structure (`elevated-road-without-structure`), which gets piers and decks in IDOK-1171, not an embankment.
- Streets never move: after raising, the drawn ground at every street pixel must stay at or below
  `max(roadCtrl - clearance, old ground)`, so `baseLevel` and therefore every street, kerb, collider and prop
  placed on it are unchanged. Vertices that break this are lowered back step by step until none does.
- Shared tile edges: where two tiles disagree on a dry edge sample (one has a separate drawn grid, the other not, or
  an earlier fix lifted one side), both take the higher value (`tile-seam` ground cracks).
- Trees and lawn grass within 1 m of the old ground move with it; buildings stay (the raised ground can only cover
  their foot, never expose it). The overview grids (128 m) follow their nodes.

Data for the embankment look (designed separately): each graded tile gets `<tile>.grade`, gzip of 65 x 65 uint8,
the lift of each grid sample in decimetres (0 = untouched), listed as `grade` in the manifest chunk entry.
Old clients ignore both.
"""
import gzip
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_dilation, maximum_filter, minimum_filter

import tile_json  # noqa: F401  (same GL04 layout helpers as the other steps)

CELLS, GRID, SIZE = 65, 4, 256
FIELD = CELLS * CELLS * 2
DRY = -32768
WALK_KINDS = {0, 1, 4, 5, 6}
PATH_SECTIONS = (0, 20, 21, 25, 26)
KEEP_MARGIN = 2  # m around streets drawn at another level
DEFAULTS = {'reach': 1.5, 'maxLift': 6.0, 'elevated': 3.0, 'gradeSearch': 4, 'deckClearance': 0.8, 'clearance': 0.01, 'treeBand': 1.0, 'iterations': 40}


def _bspline_weights(t):
    return ((1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6)


def eval_ctrl(ctrl, lx, lz):
    """street-worker evalRoadCtrl: metres at tile-local (lx, lz) arrays; ctrl = (baseMm, 35*35 deltas)."""
    base, deltas = ctrl
    d = np.asarray(deltas, dtype=np.float64).reshape(35, 35)
    u, v = lx / 8 + 1, lz / 8 + 1
    ic = np.clip(np.floor(u), 1, 32).astype(np.int64)
    ir = np.clip(np.floor(v), 1, 32).astype(np.int64)
    tu, tv = np.clip(u - ic, 0, 1), np.clip(v - ir, 0, 1)
    wu, wv = _bspline_weights(tu), _bspline_weights(tv)
    total = np.zeros(np.shape(lx))
    for dr in range(4):
        for dc in range(4):
            total += wv[dr] * wu[dc] * d[ir - 1 + dr, ic - 1 + dc]
    return (base + total) / 1000


class Tile:
    """What the grading needs from one GL04 tile; the bytes are re-read when writing."""

    def __init__(self, world, entry):
        self.entry, self.path = entry, world / entry['file']
        self.x, self.z = entry['x'], entry['z']
        data = gzip.decompress(self.path.read_bytes())
        vertices, indices, collision, image, decks = struct.unpack_from('<5I', data, 4)
        start = 24 + 2 * FIELD + 9 * vertices + 4 * indices
        tail = start + collision + image + 18 * decks
        if data[:4] != b'GL04' or len(data) not in (tail, tail + FIELD):
            raise ValueError(f'unexpected GL04 layout in {self.path.name}')
        self.terrain = np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS)
        self.water = np.frombuffer(data, '<i2', CELLS * CELLS, 24 + FIELD).reshape(CELLS, CELLS)
        self.has_underlay = len(data) == tail + FIELD
        self.drawn = (np.frombuffer(data, '<i2', CELLS * CELLS, tail).reshape(CELLS, CELLS)
                      if self.has_underlay else self.terrain)
        sections = json.loads(data[start:start + collision])
        streets = sections[1]
        # bridge decks: segment 10 plus the baked repair triangles (collision element 8), tile-local metres
        decks = [np.frombuffer(data, '<i2', 9 * decks, start + collision + image).reshape(-1, 9).astype(np.float64)]
        if len(sections) > 8 and sections[8] and sections[8][0]:
            decks.append(np.asarray(sections[8][0], dtype=np.float64).reshape(-1, 9))
        self.decks = np.concatenate(decks) / 100
        self.ctrl = streets[5] if len(streets) > 5 and streets[5] else None
        self.mask, self.keepout = self._street_mask(streets) if self.ctrl else (None, None)
        # station roads (segment 14) with an explicit level: [ax, az, bx, bz, half width, level a, level b, ...]
        self.stations = np.asarray([seg[:7] for seg in (streets[14] if len(streets) > 14 and streets[14] else [])
                                    if len(seg) >= 7 and seg[5] is not None and seg[6] is not None], dtype=np.float64)
        self.deck_floor = self._deck_floor(self.decks) if self.ctrl and len(self.decks) else None
        self.plateau = None  # street pixels at grade (set by Grade)
        self.wet = self.water != DRY
        self.step = 4 if self.wet.any() else 8
        edge = lambda line: bool(line.any())  # noqa: E731  (world.ts edgeWet)
        # left, right, top, bottom edges drawn per sample instead of interpolated between 32 m nodes
        self.wet_edges = (edge(self.wet[:, 0]), edge(self.wet[:, 64]), edge(self.wet[0, :]), edge(self.wet[64, :]))

    @staticmethod
    def _deck_floor(decks):
        """1 m raster of the lowest bridge deck over each pixel (inf where there is none)."""
        image = Image.new('F', (SIZE, SIZE), 1e9)
        canvas = ImageDraw.Draw(image)
        for tri in sorted(decks, key=lambda t: -min(t[1], t[4], t[7])):
            low = float(min(tri[1], tri[4], tri[7]))
            canvas.polygon([(tri[0], tri[2]), (tri[3], tri[5]), (tri[6], tri[8])], fill=low, outline=low)
        return np.asarray(image, dtype=np.float64)

    def street_level(self, px, pz):
        """Street level the worker builds at points (ctrl, or the station road level, station-road-surface.ts) and
        whether the point is in a station road's core, where the level no longer depends on the ground."""
        level = eval_ctrl(self.ctrl, px, pz)
        core = np.zeros(np.shape(px), bool)
        if not len(self.stations):
            return level, core
        best = np.full(np.shape(px), np.inf)
        for ax, az, bx, bz, width, ya, yb in self.stations:
            dx, dz = bx - ax, bz - az
            t = np.clip(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz or 1), 0, 1)
            distance = np.hypot(px - ax - t * dx, pz - az - t * dz)
            hit = (distance < width) & (distance < best)
            best = np.where(hit, distance, best)
            level = np.where(hit, ya + t * (yb - ya), level)
            core = np.where(hit, distance <= width - 4, core)
        return level, core

    @staticmethod
    def _street_mask(streets):
        """1 m rasters (rows = south): the walkable street paths the street worker draws at `baseLevel`, and the
        keep-out where streets are drawn at another level (sunken sections),
        whose ground is left as it is."""
        image = Image.new('1', (SIZE, SIZE), 0)
        canvas = ImageDraw.Draw(image)
        keep = Image.new('1', (SIZE, SIZE), 0)
        keep_canvas = ImageDraw.Draw(keep)
        lower = streets[11] if len(streets) > 11 and streets[11] else None
        for section in PATH_SECTIONS:
            if section >= len(streets) or not streets[section]:
                continue
            for number, path in enumerate(streets[section]):
                if not path or path[0] not in WALK_KINDS:
                    continue
                if section == 0 and lower and number >= lower[0]:
                    rings = [[(x / 100, z / 100) for x, z in ring] for ring in path[1:] if len(ring) >= 3]
                    for ring in rings[:1]:
                        keep_canvas.polygon(ring, fill=1, outline=1)
                    continue
                rings = [[(x / 100, z / 100) for x, z in ring] for ring in path[1:] if len(ring) >= 3]
                if not rings:
                    continue
                if len(rings) == 1:
                    canvas.polygon(rings[0], fill=1)
                    continue
                part = Image.new('1', (SIZE, SIZE), 0)
                draw = ImageDraw.Draw(part)
                draw.polygon(rings[0], fill=1)
                for hole in rings[1:]:
                    draw.polygon(hole, fill=0)
                image.paste(1, mask=part)
        mask, keepout = np.asarray(image, dtype=bool), np.asarray(keep, dtype=bool)
        if keepout.any():
            keepout = binary_dilation(keepout, iterations=KEEP_MARGIN)
        return (mask if mask.any() else None), (keepout if keepout.any() else None)


def lattice(tile):
    """The ground mesh of world.ts detail() as a linear map from the tile's 65 x 65 grid.

    Returns (idx, w): for every mesh vertex (stride x stride, row-major) two grid indices and weights.
    """
    step = tile.step
    seg = SIZE // step
    stride = seg + 1
    idx = np.zeros((stride, stride, 2), np.int64)
    w = np.zeros((stride, stride, 2))
    for line in range(stride):
        for column in range(stride):
            col, row = column * step // 4, line * step // 4
            if (col == 0 and not tile.wet_edges[0]) or (col == 64 and not tile.wet_edges[1]):
                a, t = row & ~7, (row % 8) / 8
                b = min(64, a + 8)
                idx[line, column] = (a * 65 + col, b * 65 + col)
                w[line, column] = (1 - t, t)
            elif (row == 0 and not tile.wet_edges[2]) or (row == 64 and not tile.wet_edges[3]):
                a, t = col & ~7, (col % 8) / 8
                b = min(64, a + 8)
                idx[line, column] = (row * 65 + a, row * 65 + b)
                w[line, column] = (1 - t, t)
            else:
                idx[line, column] = (row * 65 + col, row * 65 + col)
                w[line, column] = (1, 0)
    return idx.reshape(-1, 2), w.reshape(-1, 2)


def triangles_at(step, px, pz):
    """Mesh vertex ids (stride-based) and barycentric weights of the ground triangle under each point.

    Same split as the audit's sampler / THREE PlaneGeometry: u + v <= 1 -> (a, b, c), else (d, c, b).
    """
    seg = SIZE // step
    stride = seg + 1
    col = np.clip(np.floor(px / step), 0, seg - 1).astype(np.int64)
    row = np.clip(np.floor(pz / step), 0, seg - 1).astype(np.int64)
    u, v = px / step - col, pz / step - row
    a = row * stride + col
    lower = u + v <= 1
    ids = np.where(lower[:, None], np.stack([a, a + 1, a + stride], 1), np.stack([a + stride + 1, a + stride, a + 1], 1))
    bary = np.where(lower[:, None], np.stack([1 - u - v, u, v], 1), np.stack([u + v - 1, 1 - u, 1 - v], 1))
    return ids, bary


class Grade:
    def __init__(self, world, params, only=None):
        self.world = Path(world)
        self.p = {**DEFAULTS, **(params or {})}
        self.manifest_text = (self.world / 'manifest.json').read_text()
        self.manifest = json.loads(self.manifest_text)
        left, top, width, depth = self.manifest['extent']
        self.left, self.top = left, top
        self.cols, self.rows = width // GRID + 1, depth // GRID + 1
        self.tiles = {}
        keep = None
        if only:  # debugging: these tiles and their neighbours
            keep = set()
            for entry in self.manifest['chunks']:
                if entry['file'][:-4] in only:
                    keep |= {(entry['x'] + dx * SIZE, entry['z'] + dz * SIZE) for dx in (-1, 0, 1) for dz in (-1, 0, 1)}
        for entry in self.manifest['chunks']:
            if keep is None or (entry['x'], entry['z']) in keep:
                self.tiles[(entry['x'], entry['z'])] = Tile(self.world, entry)
        self.g0 = np.full((self.rows, self.cols), DRY, np.int32)
        self.dry = np.zeros((self.rows, self.cols), bool)
        for tile in self.tiles.values():
            window = self.window(tile)
            drawn = tile.drawn.astype(np.int32)
            current = self.g0[window]
            self.g0[window] = np.where(current == DRY, drawn, current)
        # shared dry edge samples: both tiles take the higher drawn value (tile-seam ground cracks)
        seam = np.full_like(self.g0, DRY)
        for tile in self.tiles.values():
            window = self.window(tile)
            dry = ~tile.wet
            seam[window] = np.where(dry, np.maximum(seam[window], tile.drawn), seam[window])
            self.dry[window] |= dry
        self.seam_raised = 0
        for tile in self.tiles.values():
            window = self.window(tile)
            if (tile.drawn.astype(np.int32)[~tile.wet] != seam[window][~tile.wet]).any():
                self.seam_raised += 1
        self.g0 = np.where(self.dry & (seam > DRY), seam, self.g0)
        self.original = {key: tile.drawn.astype(np.int32) for key, tile in self.tiles.items()}
        self.g = self.g0.copy()
        self.lattices = {}
        self.streets = {}

    def window(self, tile):
        r, c = (tile.z - self.top) // GRID, (tile.x - self.left) // GRID
        return np.s_[r:r + CELLS, c:c + CELLS]

    def flat(self, tile):
        """Global flat index of each of the tile's 65 x 65 samples."""
        r, c = (tile.z - self.top) // GRID, (tile.x - self.left) // GRID
        rows, cols = np.meshgrid(np.arange(CELLS) + r, np.arange(CELLS) + c, indexing='ij')
        return (rows * self.cols + cols).reshape(-1)

    def mesh(self, tile):
        if tile not in self.lattices:
            idx, w = lattice(tile)
            self.lattices[tile] = (self.flat(tile)[idx], w)
        return self.lattices[tile]

    def neighbourhood_mask(self, tile, field='plateau', pad=None, fill=False):
        pad = math.ceil(self.p['reach']) + 1 if pad is None else pad
        big = np.full((SIZE + 2 * pad, SIZE + 2 * pad), fill)
        for dz in (-1, 0, 1):
            for dx in (-1, 0, 1):
                other = self.tiles.get((tile.x + dx * SIZE, tile.z + dz * SIZE))
                src = None if other is None else getattr(other, field)
                if src is None:
                    continue
                # place `src` at offset (dz*SIZE + pad, dx*SIZE + pad) and crop to the big window
                r0, c0 = dz * SIZE + pad, dx * SIZE + pad
                r_lo, r_hi = max(0, r0), min(big.shape[0], r0 + SIZE)
                c_lo, c_hi = max(0, c0), min(big.shape[1], c0 + SIZE)
                if r_lo >= r_hi or c_lo >= c_hi:
                    continue
                part = src[r_lo - r0:r_hi - r0, c_lo - c0:c_hi - c0]
                big[r_lo:r_hi, c_lo:c_hi] = (big[r_lo:r_hi, c_lo:c_hi] | part) if big.dtype == bool else np.minimum(big[r_lo:r_hi, c_lo:c_hi], part)
        return big, pad

    def street_pixels(self, tile):
        """Pixel centres of the tile's own street paths and the ceiling `max(ctrl - clearance, old ground)` there."""
        if tile not in self.streets:
            zs, xs = np.nonzero(tile.mask)
            px, pz = xs + 0.5, zs + 0.5
            ids, bary = triangles_at(tile.step, px, pz)
            gidx, gw = self.mesh(tile)
            old = self.render(gidx, gw, ids, bary, self.g0)
            ctrl = eval_ctrl(tile.ctrl, px, pz)
            level, core = tile.street_level(px, pz)
            ceiling = np.maximum(np.where(core, level, ctrl) - self.p['clearance'], old)
            self.streets[tile] = (ids, bary, ceiling)
        return self.streets[tile]

    @staticmethod
    def render(gidx, gw, ids, bary, grid):
        """Drawn ground (m) at points given by mesh triangle ids and weights."""
        values = grid.reshape(-1)[gidx] * gw  # (vertices, 2)
        vertex = values.sum(1) / 10
        return (vertex[ids] * bary).sum(1)

    def mark_plateau(self):
        """Street pixels at grade: street level less than `elevated` m above the highest old drawn ground within
        `gradeSearch` m. A street that high above all the ground around it is a flyover drawn without structure."""
        reach = round(self.p['gradeSearch'])
        zz, xx = np.mgrid[0:SIZE, 0:SIZE]
        cx, cz = (xx + 0.5).reshape(-1), (zz + 0.5).reshape(-1)
        for tile in self.tiles.values():
            if tile.mask is None:
                continue
            ids, bary = triangles_at(tile.step, cx, cz)
            gidx, gw = self.mesh(tile)
            ground = maximum_filter(self.render(gidx, gw, ids, bary, self.g0).reshape(SIZE, SIZE), size=2 * reach + 1)
            zs, xs = np.nonzero(tile.mask)
            at_grade = tile.street_level(xs + 0.5, zs + 0.5)[0] - ground[zs, xs] < self.p['elevated']
            plateau = np.zeros_like(tile.mask)
            plateau[zs[at_grade], xs[at_grade]] = True
            if tile.keepout is not None:
                plateau &= ~tile.keepout
            tile.plateau = plateau if plateau.any() else None

    def near(self, tile, field):
        big, pad = self.neighbourhood_mask(tile, field)
        if not big.any():
            return None
        r = self.p['reach']
        k = math.ceil(r)
        yy, xx = np.mgrid[-k:k + 1, -k:k + 1]
        return binary_dilation(big, structure=(xx ** 2 + yy ** 2) <= r * r)[pad:pad + SIZE, pad:pad + SIZE]

    def raise_ground(self):
        self.mark_plateau()
        lifted_vertices = 0
        flat_g = self.g.reshape(-1)
        flat_0 = self.g0.reshape(-1)
        dry_flat = self.dry.reshape(-1)
        cap = round(self.p['maxLift'] * 10)
        for tile in self.tiles.values():
            if tile.ctrl is None:
                continue
            near = self.near(tile, 'plateau')
            if near is None:
                continue
            zs, xs = np.nonzero(near)
            ids, _ = triangles_at(tile.step, xs + 0.5, zs + 0.5)
            vertices = np.unique(ids)
            keep = self.near(tile, 'keepout')
            if keep is not None:
                kz, kx = np.nonzero(keep)
                vertices = np.setdiff1d(vertices, triangles_at(tile.step, kx + 0.5, kz + 0.5)[0])
            if not len(vertices):
                continue
            gidx, gw = self.mesh(tile)
            stride = SIZE // tile.step + 1
            vx = (vertices % stride) * tile.step
            vz = (vertices // stride) * tile.step
            ctrl = tile.street_level(vx.astype(float), vz.astype(float))[0]
            old = (self.g0.reshape(-1)[gidx[vertices]] * gw[vertices]).sum(1) / 10
            target = np.rint(ctrl * 10).astype(np.int32)
            reach = tile.step + 4
            decks, _ = self.neighbourhood_mask(tile, 'deck_floor', pad=reach, fill=1e9)
            if (decks < 1e8).any():  # stay under bridge decks, also a neighbour's (their ends are IDOK-1171's)
                floor = minimum_filter(decks, size=2 * reach + 1)[reach:reach + SIZE + 1, reach:reach + SIZE + 1]
                under = floor[vz, vx] - self.p['deckClearance']
                target = np.minimum(target, np.floor(np.minimum(under, 1e5) * 10).astype(np.int64)).astype(np.int32)
            want = target > np.round(old * 10)
            for vertex, t in zip(vertices[want], target[want]):
                for j, weight in zip(gidx[vertex], gw[vertex]):
                    if weight > 0 and dry_flat[j] and flat_g[j] < t:
                        flat_g[j] = min(t, flat_0[j] + cap)
                lifted_vertices += 1
        return lifted_vertices

    def settle(self):
        """Lower raised samples until no street pixel has ground above its ceiling (streets never move)."""
        flat_g = self.g.reshape(-1)
        flat_0 = self.g0.reshape(-1)
        for iteration in range(self.p['iterations']):
            lowered = {}
            for tile in self.tiles.values():
                if tile.mask is None:
                    continue
                gidx, gw = self.mesh(tile)
                touched = gidx[gw > 0]
                if not (flat_g[touched] != flat_0[touched]).any():
                    continue
                ids, bary, ceiling = self.street_pixels(tile)
                now = self.render(gidx, gw, ids, bary, self.g)
                excess = now - ceiling
                bad = np.nonzero(excess > 1e-6)[0]
                if not len(bad):
                    continue
                for p in bad:
                    contrib = {}
                    for vertex, b in zip(ids[p], bary[p]):
                        for j, weight in zip(gidx[vertex], gw[vertex]):
                            if weight > 0 and flat_g[j] > flat_0[j]:
                                contrib[j] = contrib.get(j, 0.0) + b * weight
                    total = sum(contrib.values())
                    if total <= 1e-9:
                        continue
                    drop = math.ceil(excess[p] * 10 / total + 1e-9)
                    for j in contrib:
                        lowered[j] = max(lowered.get(j, 0), drop)
            if not lowered:
                return iteration
            for j, drop in lowered.items():
                flat_g[j] = max(flat_0[j], flat_g[j] - drop)
        raise SystemExit('z-road-terrain-grade: street ceiling not met after the iteration limit')

    def write(self):
        stats = dict(tiles=0, samples=0, maxLiftDm=0, trees=0, grass=0)
        before = {c['file']: c['bytes'] for c in self.manifest['chunks']}
        graded = {}
        for key, tile in self.tiles.items():
            window = self.window(tile)
            new = self.g[window]
            old = self.original[key]
            if (new == old).all():
                continue
            lift = new - self.g0[window]
            stats['tiles'] += 1
            stats['samples'] += int((lift > 0).sum())
            stats['maxLiftDm'] = max(stats['maxLiftDm'], int(lift.max()))
            data = bytearray(gzip.decompress(tile.path.read_bytes()))
            terrain = np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS).astype(np.int32)
            if tile.has_underlay:
                data[len(data) - FIELD:] = new.astype('<i2').tobytes()
                terrain = np.where(new != old, np.maximum(terrain, new), terrain)
            else:
                terrain = np.where(new != old, new, terrain)
            data[24:24 + FIELD] = terrain.astype('<i2').tobytes()
            tile.path.write_bytes(gzip.compress(bytes(data), compresslevel=5, mtime=0))
            tile.entry['bytes'] = tile.path.stat().st_size
            gidx, gw = self.mesh(tile)
            stats['trees'] += self._move_trees(tile, gidx, gw)
            stats['grass'] += self._move_grass(tile, gidx, gw)
            if (lift > 0).any():
                graded[tile.entry['file']] = self._write_grade(tile, np.clip(lift, 0, 255))
        self._write_overview()
        self._patch_manifest(before, graded)
        return stats

    def _delta(self, tile, gidx, gw, east, south):
        ids, bary = triangles_at(tile.step, east, south)
        return (self.render(gidx, gw, ids, bary, self.g0), self.render(gidx, gw, ids, bary, self.g))

    def _move_trees(self, tile, gidx, gw):
        path = tile.path.with_suffix('.trees')
        if not path.exists():
            return 0
        trees = np.frombuffer(gzip.decompress(path.read_bytes()), '<u2').reshape(-1, 6).copy()
        if not len(trees):
            return 0
        east, south = trees[:, 0] / 100, trees[:, 1] / 100
        y = trees[:, 2].view('<i2').astype(np.float64) / 10
        old, new = self._delta(tile, gidx, gw, east, south)
        move = (np.abs(y - old) <= self.p['treeBand']) & (new > old)
        if not move.any():
            return 0
        ys = trees[:, 2].view('<i2').astype(np.int32)
        ys[move] += np.rint((new - old)[move] * 10).astype(np.int32)
        trees[:, 2] = ys.astype('<i2').view('<u2')
        path.write_bytes(gzip.compress(trees.tobytes(), mtime=0))
        return int(move.sum())

    def _move_grass(self, tile, gidx, gw):
        name = tile.entry.get('grass')
        if not name:
            return 0
        path = self.world / name
        grass = np.frombuffer(gzip.decompress(path.read_bytes()), '<i4').reshape(-1, 3).copy()
        if not len(grass):
            return 0
        east, south = grass[:, 0] / 100, grass[:, 1] / 100
        old, new = self._delta(tile, gidx, gw, east, south)
        move = (np.abs(grass[:, 2] / 100 - old) <= self.p['treeBand']) & (new > old)
        if not move.any():
            return 0
        grass[move, 2] += np.rint((new - old)[move] * 100).astype(np.int32)
        path.write_bytes(gzip.compress(grass.tobytes(), compresslevel=5, mtime=0))
        return int(move.sum())

    def _write_grade(self, tile, lift):
        name = tile.entry['file'].replace('.glc', '.grade')
        path = self.world / name
        path.write_bytes(gzip.compress(lift.astype(np.uint8).tobytes(), compresslevel=9, mtime=0))
        return name, path.stat().st_size

    def _write_overview(self):
        overview = self.manifest['overview']
        step = overview['step'] // GRID
        sub = np.s_[::step, ::step]
        old, new = self.g0[sub], self.g[sub]
        changed = (old != new) & self.dry[sub]
        if not changed.any():
            return
        for key in ('heights', 'underlay'):
            path = self.world / overview[key]['file']
            grid = np.frombuffer(path.read_bytes(), '<i2').reshape(old.shape).astype(np.int32)
            hit = changed & (grid == old)
            if key == 'heights':
                hit = changed & (grid <= new)
            grid = np.where(hit, new, grid)
            path.write_bytes(grid.astype('<i2').tobytes())
            if key == 'underlay' and overview.get('packedUnderlay'):
                packed = self.world / overview['packedUnderlay']['file']
                packed.write_bytes(gzip.compress(path.read_bytes(), compresslevel=9, mtime=0))

    def _patch_manifest(self, before, graded):
        text = (self.world / 'manifest.json').read_text()
        for chunk in self.manifest['chunks']:
            file = chunk['file']
            old = f'"file":"{file}","bytes":{before[file]}'
            if text.count(old) != 1:
                raise ValueError(f'cannot locate {file} in the manifest')
            new = f'"file":"{file}","bytes":{chunk["bytes"]}'
            if file in graded:
                name, size = graded[file]
                new += f',"grade":"{name}"'
            text = text.replace(old, new)
        overview = self.manifest['overview']
        for key in ('heights', 'underlay', 'packedUnderlay'):
            asset = overview.get(key)
            if not asset:
                continue
            size = (self.world / asset['file']).stat().st_size
            old = f'"file":"{asset["file"]}","bytes":{asset["bytes"]}'
            if old in text:
                text = text.replace(old, f'"file":"{asset["file"]}","bytes":{size}', 1)
        (self.world / 'manifest.json').write_text(text)


def apply(world, fix):
    grade = Grade(world, fix.get('params'))
    lifted = grade.raise_ground()
    rounds = grade.settle()
    stats = grade.write()
    return (f'{lifted} mesh vertices graded, {rounds} settle rounds, seam tiles {grade.seam_raised}, '
            f'{stats["tiles"]} tiles rewritten ({stats["samples"]} samples raised, max {stats["maxLiftDm"] / 10} m), '
            f'{stats["trees"]} trees, {stats["grass"]} grass tufts moved')


if __name__ == '__main__':
    import sys
    sys.path.insert(0, str(Path(__file__).parent))
    from fixes import load
    print(apply(Path(sys.argv[1]), load('z-road-terrain-grade')))
