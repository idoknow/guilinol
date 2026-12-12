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
  (kinds 0, 1, 4, 5, 6) wants the level of the street as drawn at the nearest such pixel (also a neighbour tile's),
  rounded down to the decimetre, so the ground meets the street edge instead of falling away under it. Where the
  vertex is on a dry tile edge the two 32 m nodes it is interpolated from rise instead, so neighbouring tiles keep
  one edge.
- Only raise, only dry vertices, at most `maxLift` m: a street more than `elevated` m above all the ground within
  `gradeSearch` m is a flyover drawn without structure (`elevated-road-without-structure`), which gets piers and decks
  in IDOK-1171, not an embankment. Under a bridge deck the ground stays `deckClearance` m below the deck surface
  (`landingClearance` where the deck already rests on the ground, a landing).
- Streets never move: the drawn ground at every street pixel stays at or below `max(roadCtrl - clearance, old ground)`,
  so `baseLevel` and every street, kerb, collider and prop placed on it are unchanged. The samples rise
  together in rounds (each the same fraction of its remaining rise, the largest no street pixel refuses, then single
  decimetres), so one sample's overshoot never holds its neighbours down.
- Paths drawn at their own level (sunken sections, non-walkable kinds) keep the ground under them as it was, and the
  places listed in the fix's `skip` param ([x, z, r, owning issue]) are left alone, also at seams.
- Shared tile edges: where two tiles disagree on a dry edge sample (one has a separate drawn grid, the other not, or
  an earlier fix lifted one side), both take the higher value (`tile-seam` ground cracks).
- Trees and lawn grass within 1 m of the old ground move with it; buildings stay (the raised ground can only cover
  their foot, never expose it). The overview grids (128 m) follow their nodes.

Data for the embankment look (designed separately): each graded tile gets `<tile>.grade`, gzip of 65 x 65 uint8,
the lift of each grid sample in decimetres (0 = untouched), listed as `grade` in the manifest chunk entry.
Old clients ignore both.
"""
import collections
import gzip
import json
import math
import re
import struct
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import (
    binary_dilation,
    distance_transform_edt,
    maximum_filter,
    minimum_filter,
)

CELLS, GRID, SIZE = 65, 4, 256
FIELD = CELLS * CELLS * 2
DRY = -32768
WALK_KINDS = {0, 1, 4, 5, 6}
PATH_SECTIONS = (0, 20, 21, 25, 26)
KEEP_MARGIN = 2  # m around streets drawn at another level
FINE = 4  # m; the `mesh` value of refined dry tiles in the manifest
DEFAULTS = {'embankReach': 0, 'embankDeck': 20, 'embankOnly': False, 'fineMesh': True, 'pressDepth': 0.05, 'pressMax': 1.5, 'reach': 1.5, 'maxLift': 9.0, 'elevated': 3.0, 'gradeSearch': 4, 'deckClearance': 0.8, 'landingClearance': 0.4, 'clearance': 0.01, 'treeBand': 1.0, 'iterations': 40}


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
        # the archive's bank walls (street list 2, dm) as tile-local metre segments
        self.banks = np.asarray([seg[:4] for seg in (streets[2] if len(streets) > 2 and streets[2] else [])],
                                np.float64).reshape(-1, 4) / 10
        self.mask, self.keepout, self.fixed, self.lowered = self._street_mask(streets) if self.ctrl else (None, None, None, None)
        self.lower = streets[11] if self.lowered is not None else None
        # station roads (segment 14) with an explicit level: [ax, az, bx, bz, half width, level a, level b, ...]
        self.stations = np.asarray([seg[:7] for seg in (streets[14] if len(streets) > 14 and streets[14] else [])
                                    if len(seg) >= 7 and seg[5] is not None and seg[6] is not None], dtype=np.float64)
        # curb cuts (section 10, cm polylines) as metre segments: the worker lowers a .195 m path toward them
        self.curb_segments = [(a[0] / 100, a[1] / 100, b[0] / 100, b[1] / 100)
                              for line in (streets[10] if len(streets) > 10 and streets[10] else [])
                              for a, b in zip(line, line[1:]) if (a[0], a[1]) != (b[0], b[1])]
        # every station road segment, protected main pavement (null levels) included, as station-road-surface.ts
        self.station_segments = [seg for seg in (streets[14] if len(streets) > 14 and streets[14] else []) if len(seg) >= 7]
        self.deck_floor = self._deck_floor(self.decks) if self.ctrl and len(self.decks) else None
        self.plateau = None  # street pixels at grade (set by Grade)
        self.top = None  # drawn street level on those pixels
        self.wet = self.water != DRY
        self.rail_cuts = bool(len(sections) > 6 and sections[6])
        self.step = mesh_step(entry, self.wet)
        self.fine = False  # switched to the 4 m mesh by this grading (Grade.refine)
        # left, right, top, bottom edges drawn per sample instead of interpolated between 32 m nodes
        self.wet_edges = drawn_edges(entry, self.wet)  # world.ts edgeWet / fineEdges
        self.fine_bits = int(entry.get('fineEdges') or 0)

    @staticmethod
    def _deck_floor(decks):
        """1 m raster of the lowest bridge deck surface over each pixel centre (inf where there is none), from the
        deck triangles' own heights, not their lowest corner, so a ramp's low end does not cap its whole span."""
        floor = np.full((SIZE, SIZE), 1e9)
        for ax, ay, az, bx, by, bz, cx, cy, cz in decks:
            x0, x1 = max(0, int(np.floor(min(ax, bx, cx)))), min(SIZE, int(np.ceil(max(ax, bx, cx))) + 1)
            z0, z1 = max(0, int(np.floor(min(az, bz, cz)))), min(SIZE, int(np.ceil(max(az, bz, cz))) + 1)
            if x0 >= x1 or z0 >= z1:
                continue
            det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
            zz, xx = np.mgrid[z0:z1, x0:x1] + 0.5
            if abs(det) < 1e-9:
                continue
            u = ((bz - cz) * (xx - cx) + (cx - bx) * (zz - cz)) / det
            v = ((cz - az) * (xx - cx) + (ax - cx) * (zz - cz)) / det
            w = 1 - u - v
            # pixels within 0.75 m of the triangle count too (a barycentric weight times the height over the opposite
            # edge is the distance from that edge), so long thin ramp strips are never missed
            heights = [abs(det) / max(np.hypot(px - qx, pz - qz), 1e-9)
                       for (px, pz), (qx, qz) in (((bx, bz), (cx, cz)), ((cx, cz), (ax, az)), ((ax, az), (bx, bz)))]
            inside = (u * heights[0] >= -0.75) & (v * heights[1] >= -0.75) & (w * heights[2] >= -0.75)
            y = np.clip(u, 0, 1) * ay + np.clip(v, 0, 1) * by + np.clip(w, 0, 1) * cy
            y /= np.maximum(np.clip(u, 0, 1) + np.clip(v, 0, 1) + np.clip(w, 0, 1), 1e-9)
            window = floor[z0:z1, x0:x1]
            floor[z0:z1, x0:x1] = np.where(inside, np.minimum(window, y), window)
        return floor.astype(np.float32)

    def street_level(self, px, pz):
        """Street level the worker builds at points (ctrl, or the station road level, station-road-surface.ts) and
        whether the point is in a station road's core, where the level no longer depends on the ground."""
        level = eval_ctrl(self.ctrl, px, pz)
        core = np.zeros(np.shape(px), bool)
        if not len(self.stations):
            return level, core
        best = np.full(np.shape(px), np.inf)
        px, pz = np.broadcast_to(px, np.shape(level)), np.broadcast_to(pz, np.shape(level))
        level = np.array(level, dtype=np.float64)
        for ax, az, bx, bz, width, ya, yb in self.stations:
            near = np.flatnonzero((px > min(ax, bx) - width) & (px < max(ax, bx) + width)
                                  & (pz > min(az, bz) - width) & (pz < max(az, bz) + width))
            if not len(near):
                continue
            x, z = px.flat[near], pz.flat[near]
            dx, dz = bx - ax, bz - az
            t = np.clip(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz or 1), 0, 1)
            distance = np.hypot(x - ax - t * dx, z - az - t * dz)
            hit = (distance < width) & (distance < best.flat[near])
            best.flat[near[hit]] = distance[hit]
            level.flat[near[hit]] = (ya + t * (yb - ya))[hit]
            core.flat[near[hit]] = distance[hit] <= width - 4
        return level, core

    def path_offset(self, x, z, kind):
        """The height a path of `kind` is drawn above its base at one point (street-worker.ts vector): KIND_OFFSET,
        a .195 m path eased down to .045 m within 2 m of a curb cut."""
        offset = KIND_OFFSET[kind]
        if offset != .195 or not getattr(self, 'curb_segments', None):
            return offset
        distance = 2.0
        for ax, az, bx, bz in self.curb_segments:
            dx, dz = bx - ax, bz - az
            t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)))
            distance = min(distance, math.hypot(x - ax - t * dx, z - az - t * dz))
        return .045 + .15 * distance / 2

    def ground_at(self, px, pz):
        """The tile's own drawn ground (m) at points, interpolated on its rendered mesh (world.ts detail): the
        mesh step and the coarse non-wet edges as the client builds them."""
        if getattr(self, '_ground_vertices', None) is None:
            idx, w = lattice(self)
            self._ground_vertices = (self.drawn.reshape(-1).astype(np.float64)[idx.reshape(-1, 2)]
                                     * w.reshape(-1, 2)).sum(1) / 10
        ids, bary = triangles_at(self.step, np.clip(px, 0, SIZE - 1e-3), np.clip(pz, 0, SIZE - 1e-3))
        return (self._ground_vertices[ids] * bary).sum(1)

    def drawn_base(self, x, z, ground):
        """The street worker's base level at one point (street-worker.ts rawBaseLevel): `max(ctrl, ground)` blended
        towards the station road level across each station road's 4 m band (station-road-surface.ts height)."""
        base = max(float(eval_ctrl(self.ctrl, np.array([x]), np.array([z]))[0]), ground) if self.ctrl else ground
        return station_height(self.station_segments, x, z, base)

    @staticmethod
    def _street_mask(streets):
        """1 m rasters (rows = south): the walkable street paths the street worker draws at `baseLevel`, and the
        keep-out where streets are drawn at another level (sunken sections), whose ground is left as it is, and the
        pixels of every other drawn path (sunken sections, other kinds), where the ground may not rise at all."""
        image = Image.new('1', (SIZE, SIZE), 0)
        canvas = ImageDraw.Draw(image)
        keep = Image.new('1', (SIZE, SIZE), 0)
        keep_canvas = ImageDraw.Draw(keep)
        other = Image.new('1', (SIZE, SIZE), 0)
        other_canvas = ImageDraw.Draw(other)
        lower = streets[11] if len(streets) > 11 and streets[11] else None
        lowered = np.full((SIZE, SIZE), -1, np.int8)  # kind of the sunken walkable path drawn over each pixel
        for section in PATH_SECTIONS:
            if section >= len(streets) or not streets[section]:
                continue
            for number, path in enumerate(streets[section]):
                if not path:
                    continue
                if path[0] not in WALK_KINDS or (section == 0 and lower and number >= lower[0]):
                    rings = [[(x / 100, z / 100) for x, z in ring] for ring in path[1:] if len(ring) >= 3]
                    for ring in rings[:1]:
                        other_canvas.polygon(ring, fill=1, outline=1)
                        if path[0] in WALK_KINDS:
                            keep_canvas.polygon(ring, fill=1, outline=1)
                            one = Image.new('1', (SIZE, SIZE), 0)
                            ImageDraw.Draw(one).polygon(ring, fill=1)
                            lowered[np.asarray(one, dtype=bool)] = path[0]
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
        fixed = np.asarray(other, dtype=bool) & ~mask
        if keepout.any():
            keepout = binary_dilation(keepout, iterations=KEEP_MARGIN)
        return ((mask if mask.any() else None), (keepout if keepout.any() else None), (fixed if fixed.any() else None),
                (lowered if (lowered >= 0).any() else None))


# street-worker.ts: height of each path kind's top above its base level
KIND_OFFSET = (.045, .195, .072, 0, .195, .06, .195)


def lower_height(x, z, base, terrain, lower):
    """street-worker.ts `lowerHeight`: level (m) of a sunken path at (x, z) before its kind offset."""
    _, corners, profile = lower
    start, end, _, side = corners
    if (x - (start[0] + end[0]) / 2) * (end[0] - start[0]) + (z - (start[1] + end[1]) / 2) * (end[1] - start[1]) > 0:
        best, height = math.inf, base
        for a, b in zip(profile, profile[1:]):
            dx, dz = b[0] - a[0], b[1] - a[1]
            t = min(1.0, max(0.0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)))
            distance = (x - a[0] - t * dx) ** 2 + (z - a[1] - t * dz) ** 2
            if distance < best:
                best, height = distance, base + (a[2] + t * (b[2] - a[2]) - base) * (a[3] + t * (b[3] - a[3]))
        return height

    def outside(point):
        dx, dz = point[0] - start[0], point[1] - start[1]
        length = math.hypot(dx, dz)
        along = ((x - start[0]) * dx + (z - start[1]) * dz) / length
        return max(0.0, -along, along - length)

    t = min(1.0, max(0.0, (math.hypot(outside(end), outside(side)) - 2) / 22))
    return terrain + t * t * (3 - 2 * t) * (base - terrain)


def station_height(segments, x, z, base):
    """station-road-surface.ts `height(x, z, base)`: the drawn street level at one point given the base level."""
    grades = {}
    closest, y, blend, protection, precise, paved = math.inf, base, 0.0, 1.0, False, False
    ix, iz = math.floor(x / 8), math.floor(z / 8)
    for segment in segments:
        ax, az, bx, bz, width, ya, yb = segment[:7]
        graded = segment[7] if len(segment) > 7 else None
        # the worker only sees the segments binned into the point's 8 m cell
        if not (math.floor((min(ax, bx) - width - 4) / 8) <= ix <= math.floor((max(ax, bx) + width + 4) / 8)
                and math.floor((min(az, bz) - width - 4) / 8) <= iz <= math.floor((max(az, bz) + width + 4) / 8)):
            continue
        dx, dz = bx - ax, bz - az
        t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz or 1)))
        distance = math.hypot(x - ax - t * dx, z - az - t * dz)
        if ya is None or yb is None:
            paved = paved or distance <= width + .02
            protection = min(protection, max(0.0, (distance - width - 4.1) / 4))
            continue
        if graded and distance < width and distance < grades.get(graded, (math.inf,))[0]:
            grades[graded] = (distance, ya + t * (yb - ya), width)
        if distance >= closest or distance >= width:
            continue
        closest, precise, y = distance, bool(graded), ya + t * (yb - ya)
        blend = min(1.0, (width - distance) / 4)
    if precise and len(grades) > 1:  # an at-grade fork blends both carriageways across their shared shoulder
        for distance, level, width in grades.values():
            blend = max(blend, min(1.0, (width - distance) / 4))
            weight = min(1.0, (width - distance) / 3)
            y = min(y, y + (level - y) * weight)
    if precise:
        y = min(y, base)
    return base + (y - base) * blend * ((not paved) if precise else protection)


def drawn_edges(entry, wet):
    """Left, right, top and bottom tile edges world.ts detail() draws per sample: an edge with a wet sample, or one the
    manifest chunk marks in `fineEdges` (bits 1, 2, 4, 8 in that order; zzz-seam-sunken). Any other edge is drawn
    interpolated between its 32 m nodes, so it meets the 32 m overview of a neighbour not loaded yet."""
    fine = int(entry.get('fineEdges') or 0)
    return tuple(bool(line.any()) or bool(fine >> k & 1)
                 for k, line in enumerate((wet[:, 0], wet[:, 64], wet[0, :], wet[64, :])))


def fine_border(tile, line, column, bits=None):
    """True when a border vertex of the tile's mesh lies on an edge the manifest marks `fineEdges` (drawn per sample on
    both tiles; `bits` instead of the tile's own marks when given) and is not a tile corner (corners are nodes of the
    perpendicular edge too)."""
    last = SIZE // tile.step
    if line in (0, last) and column in (0, last):
        return False
    bit = 0 if column == 0 else 1 if column == last else 2 if line == 0 else 3
    return bool((getattr(tile, 'fine_bits', 0) if bits is None else bits) >> bit & 1)


def mesh_step(entry, wet):
    """Ground mesh spacing (m) world.ts `detail()` draws a tile with: 4 on tiles with water or the manifest flag
    `mesh: 4` (dry tiles this grading refined, so the ground follows the street within 4 m), else 8."""
    return 4 if np.any(wet) or entry.get('mesh') == FINE else 8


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
    def __init__(self, world, params, only=None, restore=False, halo=1):
        self.world = Path(world)
        self.p = {**DEFAULTS, **(params or {})}
        self.manifest_text = (self.world / 'manifest.json').read_text(encoding='utf-8')
        self.manifest = json.loads(self.manifest_text)
        from fixes import check_paths
        check_paths(self.world, self.manifest)  # every step that grades through Grade, also when run directly
        left, top, width, depth = self.manifest['extent']
        self.left, self.top = left, top
        self.cols, self.rows = width // GRID + 1, depth // GRID + 1
        self.tiles = {}
        keep = None
        if only:  # debugging: these tiles and `halo` rings of neighbours around them
            keep = set()
            ring = range(-halo, halo + 1)
            for entry in self.manifest['chunks']:
                if entry['file'][:-4] in only:
                    keep |= {(entry['x'] + dx * SIZE, entry['z'] + dz * SIZE) for dx in ring for dz in ring}
        for entry in self.manifest['chunks']:
            if keep is None or (entry['x'], entry['z']) in keep:
                self.tiles[(entry['x'], entry['z'])] = Tile(self.world, entry)
        self.raw = {key: tile.drawn.astype(np.int32) for key, tile in self.tiles.items()}
        self.restored = {}
        self.restoring = restore
        if restore:
            for key, tile in self.tiles.items():
                self.restore(key, tile)
        if self.p['fineMesh']:
            for tile in self.tiles.values():
                self.refine(tile)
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
        # places left as they are (each with the issue that owns it): no sample within r m rises, not even at a seam
        self.frozen = np.zeros_like(self.dry)
        for x, z, r, *_ in self.p.get('skip', []):
            rows, cols = np.ogrid[0:self.rows, 0:self.cols]
            self.frozen |= (cols * GRID + self.left - x) ** 2 + (rows * GRID + self.top - z) ** 2 <= r * r
        self.g0 = np.where(self.dry & (seam > DRY) & ~self.frozen, seam, self.g0)
        self.original = self.raw
        self.g = self.g0.copy()
        self.write_domain = None  # tile keys write() may change (a step's scoped run); None: every loaded tile
        # a step that cuts the drawn ground (wall_foot) lowers section 3 and the overview heights with it; grading only
        # raises, and there section 3 keeps the higher terrain where it already stood above the drawn ground
        self.lower_terrain = False
        # dm per grid sample a step raised for its own reason (zzz-x-landmark-edges), kept out of the .grade lift
        # record, which records the road grading only
        self.unrecorded = None
        self.fine_edges = {}  # chunk file -> `fineEdges` bits to add to the manifest (zzz-seam-sunken)
        # the ground the overview was made from: g0 with the lifts restore() took off put back, so a restored sample
        # that ends up lower than before reaches the overview too (_write_overview). Neighbouring tiles share their
        # edge samples: each puts its own lift back once and the higher ground wins, as the seam rule above does
        self.g_before = self.g0.copy()
        self.restored_at = np.zeros_like(self.dry)
        for key, lift in self.restored.items():
            window = self.window(self.tiles[key])
            self.g_before[window] = np.maximum(self.g_before[window], self.g0[window] + lift)
            self.restored_at[window] |= lift > 0
        self.lattices = {}
        self.streets = {}

    def restore(self, key, tile):
        """Re-grading a pack whose grading ran under the 8 m rule (pipeline/regrade.py): a dry tile that would now be
        refined but carries an old lift (manifest `grade`, no `mesh` flag) gets its drawn ground back as it was before
        the lift (drawn less the recorded `.grade` decimetres, road and bank lift together), so the grading starts
        again from the original ground instead of on top of the old platforms."""
        name = tile.entry.get('grade')
        if not name or tile.step != 8 or tile.ctrl is None or tile.rail_cuts or not (self.world / name).exists():
            return
        lift = np.frombuffer(gzip.decompress((self.world / name).read_bytes()), np.uint8).reshape(CELLS, CELLS)
        if not lift.any():
            return
        tile.drawn = (tile.drawn.astype(np.int32) - lift).astype(np.int16)
        self.restored[key] = lift.astype(np.int32)

    @staticmethod
    def refine(tile):
        """Draw a dry street tile with the 4 m mesh (foundation repair P2-1/P2-2): on the 8 m mesh every vertex of a
        triangle touching a street rose to the street, so the ground stood as a flat platform up to ~10 m out (audit T
        `raised-platform`); on the 4 m mesh the lifted vertices lie within ~5 m. The samples between the 8 m vertices
        first take the ground the 8 m mesh draws there, so the tile looks the same until the grading lifts it. Edge
        samples keep their 32 m interpolation (world.ts draws them the same on both meshes). Tiles with railway cuts
        keep the 8 m mesh: their cut vertices are stored as 8 m mesh indices (collision element 6)."""
        if tile.step != 8 or tile.ctrl is None or tile.rail_cuts:
            return
        idx, w = lattice(tile)
        rows, cols = np.mgrid[0:CELLS, 0:CELLS]
        ids, bary = triangles_at(8, (cols * GRID).reshape(-1).astype(np.float64), (rows * GRID).reshape(-1).astype(np.float64))
        drawn = tile.drawn.astype(np.float64).reshape(-1)
        vertex = (drawn[idx] * w).sum(1)
        coarse = np.rint((vertex[ids] * bary).sum(1)).reshape(CELLS, CELLS)
        inner = np.zeros((CELLS, CELLS), bool)
        inner[1:-1, 1:-1] = True
        tile.drawn = np.where(inner & ((rows % 2 == 1) | (cols % 2 == 1)), coarse, tile.drawn).astype(np.int16)
        tile.step, tile.fine = 4, True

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
            street = np.where(core, level, np.minimum(level, ctrl))  # the station blend band is drawn at most at ctrl
            ceiling = np.maximum(street - self.p['clearance'], old)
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
        `gradeSearch` m. A street that high above all the ground around it is a flyover drawn without structure,
        except within `embankReach` m of water and more than `embankDeck` m from a bridge deck: a riverside street
        above a low bank stands on a flood embankment the terrain data lacks (foundation repair P3-4), so it is graded."""
        reach = round(self.p['gradeSearch'])
        zz, xx = np.mgrid[0:SIZE, 0:SIZE]
        cx, cz = (xx + 0.5).reshape(-1), (zz + 0.5).reshape(-1)
        embank = self.p.get('embankReach', 0)
        if embank:
            wet = np.zeros((self.rows, self.cols), bool)
            for tile in self.tiles.values():
                wet[self.window(tile)] |= tile.wet
            to_water = distance_transform_edt(~wet) * GRID if wet.any() else None
        for tile in self.tiles.values():
            if tile.mask is None:
                continue
            ids, bary = triangles_at(tile.step, cx, cz)
            gidx, gw = self.mesh(tile)
            drawn = self.render(gidx, gw, ids, bary, self.g0).reshape(SIZE, SIZE)
            ground = maximum_filter(drawn, size=2 * reach + 1)
            zs, xs = np.nonzero(tile.mask)
            level = tile.street_level(xs + 0.5, zs + 0.5)[0]
            at_grade = level - ground[zs, xs] < self.p['elevated']
            embanked = np.zeros_like(at_grade)
            if embank and to_water is not None and not at_grade.all():
                r0, c0 = (tile.z - self.top) // GRID, (tile.x - self.left) // GRID
                shore = to_water[r0 + np.rint((zs + 0.5) / GRID).astype(int), c0 + np.rint((xs + 0.5) / GRID).astype(int)] <= embank
                gap = round(self.p['embankDeck'])
                decks, _ = self.neighbourhood_mask(tile, 'deck_floor', pad=gap, fill=1e9)
                bridged = (minimum_filter(decks, size=2 * gap + 1)[gap:gap + SIZE, gap:gap + SIZE] < 1e8)[zs, xs]
                embanked = shore & ~bridged & ~at_grade & (level - ground[zs, xs] < self.p['maxLift'])
            # embankOnly (zzz-shore-embank on a graded pack): only the embankments are graded this time
            at_grade = embanked if self.p.get('embankOnly') else at_grade | embanked
            plateau = np.zeros_like(tile.mask)
            plateau[zs[at_grade], xs[at_grade]] = True
            if tile.keepout is not None:
                plateau &= ~tile.keepout
            tile.plateau = plateau if plateau.any() else None
            # the street surface as drawn (baseLevel = max(level, ground)) on the plateau, +inf elsewhere
            top = np.full((SIZE, SIZE), 1e9)
            top[zs, xs] = np.maximum(level, drawn[zs, xs])
            tile.top = np.where(plateau, top, 1e9).astype(np.float32) if tile.plateau is not None else None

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
        self.desired = self.g0.copy()
        flat_d = self.desired.reshape(-1)
        flat_0 = self.g0.reshape(-1)
        dry_flat = (self.dry & ~self.frozen).reshape(-1)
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
            # the drawn street at the nearest plateau pixel (also a neighbour's): the ground meets the street edge
            pad = tile.step + 3
            top, _ = self.neighbourhood_mask(tile, 'top', pad=pad, fill=1e9)
            nearest = distance_transform_edt(top >= 1e8, return_distances=False, return_indices=True)
            row, col = np.minimum(vz + pad, top.shape[0] - 1), np.minimum(vx + pad, top.shape[1] - 1)
            street = top[nearest[0][row, col], nearest[1][row, col]]
            old = (self.g0.reshape(-1)[gidx[vertices]] * gw[vertices]).sum(1) / 10
            target = np.floor(np.minimum(street, 1e4) * 10 + 1e-6).astype(np.int32)
            floor = self.deck_floor_at(tile)
            if floor is not None:  # stay under bridge decks, also a neighbour's (their ends are IDOK-1171's)
                target = np.minimum(target, np.floor(np.minimum(self.under_deck(floor[vz // tile.step, vx // tile.step], old), 1e5) * 10)).astype(np.int32)
            want = target > np.round(old * 10)
            for slot in (0, 1):
                j, weight = gidx[vertices[want], slot], gw[vertices[want], slot]
                ok = (weight > 0) & dry_flat[j]
                np.maximum.at(flat_d, j[ok], np.minimum(target[want][ok], flat_0[j[ok]] + cap))
            lifted_vertices += int(want.sum())
        return lifted_vertices

    def press(self, passes=4, only=None, base=None):
        """Hold the ground `pressDepth` m under sunken walkable paths (an underpass approach drawn below the ground
        around it, street section 11): their pixels where the drawn ground covers the drawn path lower the interior
        vertices of the ground triangle by the overlap (foundation repair P2-5; audit C `terrain-through`, F
        `street-drawn-under-ground`). Only overlaps up to `pressMax` m count (street-worker.ts likewise reads ground more
        than 1.5 m over a path as a cut or a tunnel mouth), and no sample sinks more than that. Only lowers dry interior
        samples; tile-edge samples, drawn from 32 m nodes, and the `skip` places stay. Repeated because a path drawn from `max(ctrl, ground)` follows the ground down.

        `only` ({manifest file: edge bits}, zzz-seam-sunken) restricts the press to the vertices of those tile edges
        (bits as `fineEdges`; the edges must be marked), leaving every other vertex as it is.
        `base` (shaped as g) replaces g0 as the height no sample sinks more than `pressMax` m under."""
        flat = self.g.reshape(-1)
        start = (self.g0 if base is None else base).reshape(-1)
        free = (self.dry & ~self.frozen).reshape(-1)
        pressed = set()
        depth, floor = self.p['pressDepth'], round(self.p['pressMax'] * 10)
        for _ in range(passes):
            changed = False
            for tile in self.tiles.values():
                if tile.lowered is None or only is not None and not only.get(tile.entry['file']):
                    continue
                zs, xs = np.nonzero(tile.lowered >= 0)
                px, pz = xs + 0.5, zs + 0.5
                ids, bary = triangles_at(tile.step, px, pz)
                gidx, gw = self.mesh(tile)
                ground = self.render(gidx, gw, ids, bary, self.g)
                # streets drawn on the ground (ground above their spline) would sink with it: their vertices stay
                pinned = set()
                if tile.mask is not None:
                    mz, mx = np.nonzero(tile.mask & ~(tile.lowered >= 0))
                    mids, mbary = triangles_at(tile.step, mx + 0.5, mz + 0.5)
                    on_ground = self.render(gidx, gw, mids, mbary, self.g) >= eval_ctrl(tile.ctrl, mx + 0.5, mz + 0.5) - 0.01
                    pinned = set(np.unique(mids[on_ground]).tolist())
                ctrl = eval_ctrl(tile.ctrl, px, pz)
                for n in range(len(px)):
                    level = lower_height(px[n], pz[n], max(ctrl[n], ground[n]), ground[n], tile.lower)
                    over = ground[n] - (level + KIND_OFFSET[tile.lowered[zs[n], xs[n]]] - depth)
                    if over <= 0.005 or over > self.p['pressMax']:
                        continue  # deeper is the covered part of an underpass or a cut, drawn under the ground on purpose
                    for vertex in ids[n]:
                        a, b = gidx[vertex]
                        line, column = divmod(int(vertex), SIZE // tile.step + 1)
                        # tile-border vertices stay (a == b also at a dry tile corner, where the neighbour's 32 m
                        # edge interpolation would spread the dip), except on an edge both tiles draw per sample
                        # (`fineEdges`, zzz-seam-sunken)
                        border = line in (0, SIZE // tile.step) or column in (0, SIZE // tile.step)
                        if (a != b or not free[a] or int(vertex) in pinned
                                or border and not fine_border(tile, line, column)
                                or only is not None and not (border and fine_border(tile, line, column, only.get(tile.entry['file'], 0)))):
                            continue
                        target = max(flat[a] - math.ceil(over * 10 - 1e-6), start[a] - floor)
                        if target < flat[a]:
                            flat[a] = target
                            pressed.add(int(a))
                            changed = True
            if not changed:
                break
        return len(pressed)

    def deck_floor_at(self, tile):
        """Lowest bridge deck surface (m) over any ground triangle at each mesh vertex (stride x stride), or None."""
        reach = tile.step + 4  # the deck over any triangle at this vertex, and its kerb
        decks, _ = self.neighbourhood_mask(tile, 'deck_floor', pad=reach, fill=1e9)
        if not (decks < 1e8).any():
            return None
        return minimum_filter(decks, size=2 * reach + 1)[reach:reach + SIZE + 1:tile.step, reach:reach + SIZE + 1:tile.step]

    def under_deck(self, floor, old):
        """Highest ground under a deck: a span keeps deckClearance; where the deck already sits on the old ground (a
        landing) the ground may come up to landingClearance under it."""
        span = floor - old > self.p['deckClearance'] + 0.5
        return floor - np.where(span, self.p['deckClearance'], self.p['landingClearance'])

    def _deck_constraints(self):
        """Every ground mesh vertex under or beside a deck stays under it (the vertex itself, not only its target:
        a dry edge vertex also rises with the 32 m nodes it is interpolated from)."""
        from scipy.sparse import csr_matrix
        rising = self.desired.reshape(-1) > self.g0.reshape(-1)
        out = []
        for tile in self.tiles.values():
            floor = self.deck_floor_at(tile)
            if floor is None:
                continue
            vertices = np.flatnonzero(floor.reshape(-1) < 1e8)
            gidx, gw = self.mesh(tile)
            cols, weights = gidx[vertices], gw[vertices] / 10
            keep = (rising[cols] & (weights > 0)).any(1)
            if not keep.any():
                continue
            vertices, cols, weights = vertices[keep], cols[keep], weights[keep]
            old = (self.g0.reshape(-1)[cols] * weights).sum(1)
            ceiling = np.maximum(self.under_deck(floor.reshape(-1)[vertices], old), old)
            used, local = np.unique(cols, return_inverse=True)
            rows = np.repeat(np.arange(len(vertices)), 2)
            matrix = csr_matrix((weights.reshape(-1), (rows, local.reshape(-1))), shape=(len(vertices), len(used)))
            out.append((used, matrix, ceiling + 1e-6))
        return out

    def _constraints(self):
        """Per street tile: the grid samples its street pixels read, the sparse render matrix (pixels x those
        samples, metres per decimetre) and each pixel's ceiling."""
        from scipy.sparse import csr_matrix
        rising = self.desired.reshape(-1) > self.g0.reshape(-1)
        out = []
        for tile in self.tiles.values():
            if tile.mask is None:
                continue
            gidx, gw = self.mesh(tile)
            if not rising[gidx[gw > 0]].any():
                continue
            ids, bary, ceiling = self.street_pixels(tile)
            self.streets.pop(tile, None)
            cols = gidx[ids]  # (pixels, 3, 2)
            weights = gw[ids] * bary[:, :, None] / 10
            cols, weights = cols.reshape(len(ids), 6), weights.reshape(len(ids), 6)
            # only the pixels over a sample that may rise can be broken
            keep = (rising[cols] & (weights > 0)).any(1)
            if not keep.any():
                continue
            cols, weights, ceiling = cols[keep], weights[keep], ceiling[keep]
            used, local = np.unique(cols, return_inverse=True)
            rows = np.repeat(np.arange(len(cols)), 6)
            matrix = csr_matrix((weights.reshape(-1), (rows, local.reshape(-1))), shape=(len(cols), len(used)))
            out.append((used, matrix, ceiling + 1e-6))
        return out + self._fixed_constraints(rising) + self._deck_constraints()

    def _fixed_constraints(self, rising):
        """Pixels of paths drawn at their own level (sunken sections, other kinds): the ground under them stays as it
        was, also where a raised dry edge node or a neighbour's sample would lift it by interpolation."""
        from scipy.sparse import csr_matrix
        out = []
        for tile in self.tiles.values():
            if tile.fixed is None:
                continue
            gidx, gw = self.mesh(tile)
            if not rising[gidx[gw > 0]].any():
                continue
            zs, xs = np.nonzero(tile.fixed)
            ids, bary = triangles_at(tile.step, xs + 0.5, zs + 0.5)
            cols = gidx[ids].reshape(len(ids), 6)
            weights = (gw[ids] * bary[:, :, None] / 10).reshape(len(ids), 6)
            keep = (rising[cols] & (weights > 0)).any(1)
            if not keep.any():
                continue
            cols, weights = cols[keep], weights[keep]
            ceiling = (self.g0.reshape(-1)[cols] * weights).sum(1)
            used, local = np.unique(cols, return_inverse=True)
            rows = np.repeat(np.arange(len(cols)), 6)
            matrix = csr_matrix((weights.reshape(-1), (rows, local.reshape(-1))), shape=(len(cols), len(used)))
            out.append((used, matrix, ceiling + 1e-6))
        return out

    def settle(self):
        """Raise every sample toward its wanted level without lifting the ground above any street pixel's ceiling,
        so streets never move. Each round, every rising sample moves the same fraction of its remaining rise, the
        largest fraction no street pixel it lies under can refuse (so simultaneous moves never overshoot); when that
        rounds down to nothing, single decimetre steps are tried and undone where they would break a ceiling."""
        flat_g, flat_d = self.g.reshape(-1), self.desired.reshape(-1)
        active = np.flatnonzero(flat_d > flat_g)
        if not len(active):
            return 0
        g, want = flat_g[active].astype(np.int64), flat_d[active].astype(np.int64)
        constraints = []
        for used, matrix, ceiling in self._constraints():
            slot = np.searchsorted(active, used)
            slot = np.where((slot < len(active)) & (active[np.minimum(slot, len(active) - 1)] == used), slot, -1)
            if (slot < 0).all():
                continue
            fixed = np.where(slot < 0, flat_g[used], 0).astype(np.float64)
            coo = matrix.tocoo()
            keep = (coo.data > 0) & (slot[coo.col] >= 0)
            constraints.append((slot, matrix, ceiling, fixed, coo.row[keep], slot[coo.col[keep]]))
        rounds = 0
        while rounds < 4 * self.p['iterations']:
            rounds += 1
            room = (want - g).astype(np.float64)
            rising = room > 0
            if not rising.any():
                break
            fraction = rising.astype(np.float64)
            heights = [np.where(slot >= 0, g[slot], fixed) for slot, _, _, fixed, _, _ in constraints]
            for (slot, matrix, ceiling, _, rows, cols), height in zip(constraints, heights):
                need = np.where(slot >= 0, room[slot], 0)
                if not need.any():
                    continue
                slack = np.maximum(ceiling - matrix @ height, 0)
                demand = matrix @ need
                share = np.where(demand > 1e-12, np.minimum(1, slack / np.maximum(demand, 1e-12)), 1)
                tight = share[rows] < 1
                if tight.any():
                    np.minimum.at(fraction, cols[tight], share[rows[tight]])
            step = np.floor(fraction * room + 1e-9).astype(np.int64)
            if (step > 0).any():
                g += step
                continue
            blocked = np.zeros(len(g), bool)
            for (slot, matrix, ceiling, _, rows, cols), height in zip(constraints, heights):
                trial = height + np.where(slot >= 0, rising[np.maximum(slot, 0)] & (slot >= 0), 0)
                bad = matrix @ trial > ceiling
                if bad.any():
                    hit = slot[np.unique(matrix[bad].indices)]
                    blocked[hit[hit >= 0]] = True
            accepted = rising & ~blocked
            if not accepted.any():
                break
            g[accepted] += 1
        flat_g[active] = g
        return rounds

    def write(self):
        stats = {'tiles': 0, 'samples': 0, 'maxLiftDm': 0, 'trees': 0, 'grass': 0, 'refined': 0}
        before = {c['file']: c['bytes'] for c in self.manifest['chunks']}
        graded = {}
        self.refined = set()
        for key, tile in self.tiles.items():
            if self.write_domain is not None and key not in self.write_domain:
                continue  # read-only context
            window = self.window(tile)
            new = self.g[window]
            old = self.original[key]
            if (new == old).all():
                continue
            lift = new - self.g0[window]
            if self.unrecorded is not None:
                lift = lift - self.unrecorded[window]
            if tile.fine:
                self.refined.add(tile.entry['file'])
            stats['tiles'] += 1
            stats['samples'] += int((lift > 0).sum())
            stats['maxLiftDm'] = max(stats['maxLiftDm'], int(lift.max()))
            data = bytearray(gzip.decompress(tile.path.read_bytes()))
            terrain = np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS).astype(np.int32)
            if key in self.restored and tile.has_underlay:
                # the old grading wrote max(section 3, lifted underlay) where it lifted: take that lift back out
                back = (self.restored[key] > 0) & (terrain == old)
                terrain = np.where(back, old - self.restored[key], terrain)
            if tile.has_underlay:
                data[len(data) - FIELD:] = new.astype('<i2').tobytes()
                below = terrain
                terrain = np.where(new != old, np.maximum(terrain, new), terrain)
                if self.lower_terrain:
                    # the walk collider stands on max(section 3, drawn ground): a cut takes section 3 down to the cut
                    # where it stood higher, and leaves it where it already stood lower
                    terrain = np.where(new < old, np.minimum(below, new), terrain)
            else:
                terrain = np.where(new != old, new, terrain)
            data[24:24 + FIELD] = terrain.astype('<i2').tobytes()
            tile.path.write_bytes(gzip.compress(bytes(data), compresslevel=5, mtime=0))
            tile.entry['bytes'] = tile.path.stat().st_size
            gidx, gw = self.mesh(tile)
            stats['trees'] += self._move_trees(tile, gidx, gw)
            stats['grass'] += self._move_grass(tile, gidx, gw)
            if (lift > 0).any() or key in self.restored:
                record = np.clip(lift, 0, 255)
                if self.restoring and key not in self.restored and tile.entry.get('grade'):
                    # re-grading a pack graded before (regrade.py): this tile kept its old lift, add the new one to it
                    path = self.world / tile.entry['grade']
                    if path.exists():
                        old_lift = np.frombuffer(gzip.decompress(path.read_bytes()), np.uint8).reshape(CELLS, CELLS)
                        record = np.clip(old_lift.astype(np.int32) + record, 0, 255)
                graded[tile.entry['file']] = self._write_grade(tile, record)
        self._write_overview()
        self._patch_manifest(before, graded)
        stats['refined'] = len(self.refined)
        return stats

    def _delta(self, tile, gidx, gw, east, south):
        ids, bary = triangles_at(tile.step, east, south)
        new = self.render(gidx, gw, ids, bary, self.g)
        key = (tile.x, tile.z)
        if key not in self.restored:
            return self.render(gidx, gw, ids, bary, self.g0), new
        # trees and grass stand on the ground as the file draws it: the old lift on the 8 m mesh
        coarse = SimpleNamespace(step=8, wet_edges=tile.wet_edges)
        idx, w = lattice(coarse)
        vertex = (self.raw[key].reshape(-1)[idx] * w).sum(1) / 10
        ids8, bary8 = triangles_at(8, east, south)
        return (vertex[ids8] * bary8).sum(1), new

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
        move = (np.abs(y - old) <= self.p['treeBand']) & (new != old)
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
        move = (np.abs(grass[:, 2] / 100 - old) <= self.p['treeBand']) & (new != old)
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
        old, new = self.g_before[sub], self.g[sub]
        changed = (old != new) & self.dry[sub]
        if self.write_domain is not None:
            written = np.zeros_like(self.dry)
            for key in self.write_domain:
                written[self.window(self.tiles[key])] = True
            changed &= written[sub]
        if not changed.any():
            return
        for key in ('heights', 'underlay'):
            path = self.world / overview[key]['file']
            grid = np.frombuffer(path.read_bytes(), '<i2').reshape(old.shape).astype(np.int32)
            hit = changed & (grid == old)
            if key == 'heights':  # only raised, except where restore() took an old lift off or a cut lowered it
                hit = changed & ((grid <= new) | (self.restored_at[sub] & (grid == old)))
                if self.lower_terrain:
                    hit |= changed & (new < old)
            grid = np.where(hit, new, grid)
            path.write_bytes(grid.astype('<i2').tobytes())
            if key == 'underlay' and overview.get('packedUnderlay'):
                packed = self.world / overview['packedUnderlay']['file']
                packed.write_bytes(gzip.compress(path.read_bytes(), compresslevel=9, mtime=0))

    def _patch_manifest(self, before, graded):
        text = (self.world / 'manifest.json').read_text(encoding='utf-8')
        chunks = {chunk['file']: chunk for chunk in self.manifest['chunks']}
        seen = collections.Counter()

        def patch(match):
            file, size = match.group(1), int(match.group(2))
            chunk = chunks.get(file)
            if chunk is None or size != before[file]:
                return match.group(0)
            seen[file] += 1
            out = f'"file":"{file}","bytes":{chunk["bytes"]}'
            if file in graded and not chunk.get('grade'):
                out += f',"grade":"{graded[file][0]}"'
            if file in self.refined:
                out += f',"mesh":{FINE}'
            bits = self.fine_edges.get(file, 0)
            if bits & ~int(chunk.get('fineEdges') or 0):
                if chunk.get('fineEdges'):
                    raise ValueError(f'{file} already marks fineEdges {chunk["fineEdges"]}, cannot add {bits}')
                out += f',"fineEdges":{bits}'
            return out

        # one pass over the text (a replace per chunk is quadratic in the manifest size)
        text = re.sub(r'"file":"([^"]+)","bytes":(\d+)', patch, text)
        missing = [file for file in chunks if seen[file] != 1]
        if missing:
            raise ValueError(f'cannot locate {missing[0]} in the manifest')
        overview = self.manifest['overview']
        for key in ('heights', 'underlay', 'packedUnderlay'):
            asset = overview.get(key)
            if not asset:
                continue
            size = (self.world / asset['file']).stat().st_size
            old = f'"file":"{asset["file"]}","bytes":{asset["bytes"]}'
            if old in text:
                text = text.replace(old, f'"file":"{asset["file"]}","bytes":{size}', 1)
        (self.world / 'manifest.json').write_text(text, encoding='utf-8', newline='')


def apply(world, fix):
    grade = Grade(world, fix.get('params'))
    lifted = grade.raise_ground()
    rounds = grade.settle()
    pressed = grade.press()
    stats = grade.write()
    return (f'{lifted} mesh vertices graded, {rounds} settle rounds, seam tiles {grade.seam_raised}, '
            f'{stats["tiles"]} tiles rewritten ({stats["samples"]} samples raised, max {stats["maxLiftDm"] / 10} m), '
            f'{stats["trees"]} trees, {stats["grass"]} grass tufts moved, {stats["refined"]} tiles on the 4 m mesh, '
            f'{pressed} samples pressed under sunken paths')


if __name__ == '__main__':
    import sys
    sys.path.insert(0, str(Path(__file__).parent))
    from fixes import load
    print(apply(Path(sys.argv[1]), load('z-road-terrain-grade')))
