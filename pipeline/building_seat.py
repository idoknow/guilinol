"""Seat every packed building on the street and ground around it (docs/foundation-repair.md P1).

Fix step for pipeline/fixes/zzzz-1-building-seat.json, run on all tiles of a built or published pack after every step
that changes the ground, the streets or the bridge decks:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzzz-1-building-seat
    uv run --locked python pipeline/building_seat.py WORLD_DIR [--dry-run] [--jobs N]   # standalone, no marker

Why: the bake gives every building one base, the DEM at a single representative point of its footprint
(features.py `buildings()`), and later fixes raise the ground beside the streets without moving the buildings
(road_terrain_grade, water_banks). On any slope one side of the wall foot ends up buried and the other hanging, and
next to a graded street the pavement runs above the ground floor (audit category G: `sunk`, `street-above-base`).

Rule, per building (parts split across tiles are one building; the same measurement as pipeline/audit_buildings.py,
so the seat and its acceptance use one definition of "ground" and "street"):

- `top`: the lowest base that leaves at most `buryShare` of the wall foot (by length) buried more than `buryDepth` m
  and at most `deepLength` m buried more than 1 m, and not below the median wall foot - the drawn ground the client
  shows along every outline edge, sampled every 0.5 m. Raising a building to its highest wall foot instead would leave
  the downhill side hanging for nothing.
- `front`: the median top of the walkable street 1-3 m outside the footprint (kerb lift included), when the building
  has at least `frontMin` such pixels.
- Target base: with a frontage, `max(front, min(top, front + stepUp))` - the door at the pavement, at most `stepUp` m
  of steps up where the ground behind rises; without one, `top`. The whole building moves by the difference (rounded
  to the decimetre): walls, roof, floors and collision keep their shape. The downhill side keeps its packed 3 m skirt,
  and the client still extends hanging walls to the ground (`hangingFoundations`).

Left alone (reported): shifts under `minShift` m or over `maxShift` m (data errors to look at; up to `maxFrontShift`
m when the move puts the door at the measured street: a building found metres below the street it fronts), buildings with a raised
part or a walk plane, hidden parts or parts under a landmark model (the audit skips them too), buildings that continue
into a tile missing from the pack, buildings over water that would move down, and buildings whose city-upgrade
override grounds the shopfronts per bay (`g`, scripts/city-upgrade/ground-storefronts.ts already drew those at the
street; moving the base would move the street with it).

City-upgrade props (shop fascias, blade signs, eaves, AC units in public/city-upgrade/shards) sit at absolute heights
on the walls. They are repository data, not part of the pack, so this step writes `seat/<shard>.json` into the pack:
for every prop within `propReach` m of a moved building (nearest building wins), `[index, y in cm before, cm
added]` per list. The client applies them when it loads the shard (web/src/city-upgrade/seat.ts) and only where the
prop still has the recorded height, so a shard rebuilt later is never moved by a stale table. The manifest gets
`seat: {dir, shards, buildings}`; a pack that has it is left as it is (the step is re-entrant).
"""
import argparse
import gzip
import json
import math
import os
import struct
import sys
from collections import defaultdict
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from shapely import Point, Polygon, STRtree
from shapely.validation import make_valid

sys.path.insert(0, str(Path(__file__).resolve().parent))
import audit_buildings as ab
import road_terrain_grade as rtg
import wall_foot

ROOT = Path(__file__).resolve().parents[1]
SIZE = 256
DEFAULTS = {'buryDepth': 0.2, 'buryShare': 0.15, 'deepLength': 2.0, 'stepUp': 0.5, 'shopBury': 0.6, 'minShift': 0.2, 'maxShift': 6.0, 'maxFrontShift': 8.0, 'frontMin': 2, 'propReach': 1.0}
# Parts the client draws with hand-tuned vertex handling (web/src/buildings.ts): never moved.
SPECIAL = {(-1536, -256, 21599642), (-1280, 256, 3294284245)}
PROP_Y = {'fascias': 1, 'acUnits': 1, 'blades': 1, 'eaves': 4}
NO_SHOP = 999  # storefront bay without a shop (web/src/city-upgrade/storefront.ts)


def weighted_quantile(values, weights, q):
    order = np.argsort(values, kind='stable')
    values, weights = values[order], weights[order]
    cumulative = np.cumsum(weights) / weights.sum()
    return float(values[min(len(values) - 1, int(np.searchsorted(cumulative, q)))])


def flags(fg, fl, front, dm):
    """(audit sub-categories, buried wall area m2) of a building moved by `dm` decimetres (audit_buildings.assess)."""
    T, d = ab.THRESHOLDS, dm / 10
    over = fg - d
    perimeter = fl.sum()
    found = 0
    if perimeter and (fl[over > T['sunk']].sum() / perimeter >= T['sunkShare'] or fl[over > T['deep']].sum() >= T['deepLength']):
        found += 1
    if front.size >= T['frontMin']:
        median = float(np.median(front)) - d
        found += median > T['streetAbove'] or median < -T['floating']
    return found, float((np.clip(over, 0, None) * fl).sum())


def lowest_unburied(fg, fl, p):
    """The lowest base (m above the current one) that buries at most `buryShare` of the wall foot by more than
    `buryDepth` m and at most `deepLength` m of it by more than 1 m - inside the audit's `sunk` limits with a margin -
    but never below the median wall foot, so a building on level ground is not sunk into it."""
    floor = weighted_quantile(fg, fl, 1 - p['buryShare']) - p['buryDepth']
    order = np.argsort(-fg, kind='stable')
    reach = np.searchsorted(np.cumsum(fl[order]), p['deepLength'])
    deep = fg[order][reach] - ab.THRESHOLDS['deep'] if reach < len(fg) else -math.inf
    return max(floor, deep, weighted_quantile(fg, fl, 0.5))


def target_shift(group, p, shop=False, relief=None):
    """Decimetres to move one building (merged audit parts) by, or None when it has no wall foot.

    `top` is the lowest unburied base (lowest_unburied, rounded up); with a frontage the door is held between the
    street (less 5 cm) and `stepUp` above it. That rule level wins unless it leaves the building with more audit
    findings than seating it on `top` or not moving it; when every choice leaves a finding, the one burying the least
    wall wins (a floating base is drawn down to the ground by the 3 m skirt and hangingFoundations, a buried wall is
    not). A building on a ledge above a sunken road is not dropped to the road with its uphill side buried metres deep.
    A shop (`shop`, a city-upgrade override with a shopfront) keeps its door at the street when the rule only buries
    the back, at most `shopBury` m on average along the wall foot: a shop cut into the slope behind it, as built.

    `relief(fg, dm)`, when given, is the ground (m per wall-foot sample) the later wall-foot cut (zzzz-2b-wall-foot,
    wall_foot.Reach) takes away around a building moved by `dm`: every choice is judged on the wall foot as it will
    stand after that cut, so a building whose uphill side the cut can clear keeps its door at the street instead of
    floating above it on `top`. That choice is taken only when it leaves no finding at all and the wall foot after
    the cut within lowest_unburied's limits (`buryShare`, `buryDepth`, `deepLength`); otherwise the choice is made as
    without the cut."""
    fg = np.concatenate([np.asarray(part['foot'][0], dtype=np.float64) for part in group])
    fl = np.concatenate([np.asarray(part['foot'][1], dtype=np.float64) for part in group])
    front = np.concatenate([np.asarray(part['front'], dtype=np.float64) for part in group])
    if not fg.size or fl.sum() <= 0:
        return None
    top = math.ceil(lowest_unburied(fg, fl, p) * 10 - 1e-6)
    rule = top
    if front.size >= p['frontMin']:
        street = float(np.median(front))
        # rounded inside the band: at least the street less 5 cm, at most stepUp above it
        low, high = math.ceil((street - .05) * 10), math.floor((street + p['stepUp']) * 10)
        rule = min(max(top, low), max(low, high))
    if shop and rule != top:
        found, buried = flags(fg, fl, front, rule)
        street_ok = front.size >= p['frontMin'] and -ab.THRESHOLDS['floating'] <= float(np.median(front)) - rule / 10 <= ab.THRESHOLDS['streetAbove']
        if street_ok and buried <= p['shopBury'] * fl.sum():
            return rule

    def choose(foot):
        best = None
        for rank, dm in enumerate(dict.fromkeys((rule, top, 0))):
            found, buried = flags(foot(dm), fl, front, dm)
            key = (found, round(buried, 1) if found else 0, rank)
            if best is None or key < best[0]:
                best = (key, dm)
        return best

    if relief is not None and any((fg - dm / 10 > 0).any() for dm in (rule, top, 0)):
        # the cut may only turn the choice to a building it leaves with no finding at all: where it cannot clear the
        # wall foot (deeper than maxCut, by a street) the choice is the one without it, so a floating base is never
        # traded for a buried wall
        key, dm = choose(lambda dm: fg - relief(fg, dm))
        over = fg - relief(fg, dm) - dm / 10
        # with the margin lowest_unburied keeps under the audit's `sunk` limits: the clearance step between seat and
        # cut can still trim the outline the cut is planned on
        if (key[0] == 0 and fl[over > p['buryDepth']].sum() <= p['buryShare'] * fl.sum()
                and fl[over > ab.THRESHOLDS['deep']].sum() <= p['deepLength']):
            return dm
    return choose(lambda dm: fg)[1]


def shift_allowed(group, p, dm):
    """A move of `dm` dm is taken up to `maxShift` m, and up to `maxFrontShift` m only when it puts the door at the
    street it fronts (at_street)."""
    return abs(dm) <= round(p['maxShift'] * 10) or (abs(dm) <= round(p['maxFrontShift'] * 10) and at_street(group, p, dm))


def at_street(group, p, dm):
    """Whether moving the building by `dm` dm puts its door at the measured street (target_shift's frontage band)."""
    front = np.concatenate([np.asarray(part['front'], dtype=np.float64) for part in group])
    if front.size < p['frontMin']:
        return False
    street = float(np.median(front))
    return street - .05 - 1e-6 <= dm / 10 <= street + p['stepUp'] + 1e-6


def vertex_ranges(parts, positions, normals):
    """[start, end) of each part's vertices in segment 5: the roof cap (one vertex per ring point, normal straight up),
    then four per wall quad whose first and third vertices sit on the edge's ends (web/src/buildings.ts). Some packed
    tiles carry orphan geometry with no collision part (41 of the 325 development tiles, e.g. 104_29 starts with a
    3-point roof and two walls); the cap is searched forward from the previous part's end, so those stay untouched."""
    count, cursor, out = len(positions), 0, []
    up = normals[:, 1] == 127
    for part in parts:
        rings = part[2]
        flat = np.asarray([point for ring in rings for point in ring], dtype=np.int64).reshape(-1, 2)
        cap = len(flat)
        start = None
        candidates = np.flatnonzero((positions[cursor:count - cap + 1, 0] == flat[0, 0])
                                    & (positions[cursor:count - cap + 1, 2] == flat[0, 1])) + cursor if cap else []
        for s in candidates:
            if up[s:s + cap].all() and (positions[s:s + cap, 0] == flat[:, 0]).all() and (positions[s:s + cap, 2] == flat[:, 1]).all():
                start = int(s)
                break
        if start is None:
            raise ValueError('roof cap of a part not found after the previous part')
        cursor = start + cap
        for ring in rings:
            for i in range(len(ring)):
                (ax, az), (bx, bz) = ring[i], ring[(i + 1) % len(ring)]
                if (cursor + 3 < count and normals[cursor, 1] == 0 and positions[cursor, 0] == ax
                        and positions[cursor, 2] == az and positions[cursor + 2, 0] == bx and positions[cursor + 2, 2] == bz):
                    cursor += 4
        out.append((start, cursor))
    return out


class PackTile:
    def __init__(self, world, entry):
        self.entry, self.path = entry, world / entry['file']
        self.data = gzip.decompress(self.path.read_bytes())
        self.V, self.I, self.C = struct.unpack_from('<3I', self.data, 4)
        self.start = 24 + 2 * rtg.FIELD + 9 * self.V + 4 * self.I
        self.collision = json.loads(self.data[self.start:self.start + self.C])
        self.parts = self.collision[0]
        water = np.frombuffer(self.data, '<i2', rtg.CELLS * rtg.CELLS, 24 + rtg.FIELD).reshape(rtg.CELLS, rtg.CELLS)
        self.wet = water != rtg.DRY

    def positions(self):
        return np.frombuffer(self.data, '<i2', 3 * self.V, 24 + 2 * rtg.FIELD).reshape(-1, 3).copy()

    def normals(self):
        return np.frombuffer(self.data, '<i1', 3 * self.V, 24 + 2 * rtg.FIELD + 6 * self.V).reshape(-1, 3)

    def over_water(self, index):
        """Whether any outline point or the centre of a part lies on a wet 4 m sample."""
        rings = self.parts[index][2]
        pts = np.asarray([point for ring in rings for point in ring], dtype=np.float64) / 100
        pts = np.vstack([pts, pts.mean(0)])
        cells = np.clip(np.rint(pts / rtg.GRID).astype(int), 0, rtg.CELLS - 1)
        return bool(self.wet[cells[:, 1], cells[:, 0]].any())

    def rebuild(self, shifts):
        """The tile's gzip bytes with parts {index: decimetres} moved; every other byte stays."""
        positions = self.positions()
        ranges = vertex_ranges(self.parts, positions, self.normals())
        for index, dm in shifts.items():
            start, end = ranges[index]
            positions[start:end, 1] += dm
            self.parts[index][0] += dm
            self.parts[index][1] += dm
        if np.abs(positions[:, 1].astype(np.int32)).max() > 32767:
            raise ValueError(f'{self.path.name}: building height outside int16')
        body = json.dumps(self.collision, separators=(',', ':')).encode()
        at = 24 + 2 * rtg.FIELD
        data = (self.data[:12] + struct.pack('<I', len(body)) + self.data[16:at] + positions.astype('<i2').tobytes()
                + self.data[at + 6 * self.V:self.start] + body + self.data[self.start + self.C:])
        return gzip.compress(data, compresslevel=5, mtime=0)


def border_sides(ring):
    """Tile sides (dx, dz) an outline is cut on: edges lying on the tile border."""
    sides = set()
    for i in range(len(ring)):
        (ax, az), (bx, bz) = ring[i], ring[(i + 1) % len(ring)]
        if ax == bx and ax in (0, SIZE * 100):
            sides.add((-1 if ax == 0 else 1, 0))
        if az == bz and az in (0, SIZE * 100):
            sides.add((0, -1 if az == 0 else 1))
    return sides


def load_overrides(directory):
    """({override key 'x,z:part': (shard file stem, g)} for the overrides that ground their shopfronts per bay (`g`),
    the set of keys with a shopfront)."""
    grounded, shops = {}, set()
    for path in sorted((directory / 'shards').glob('*.json')):
        shard = json.loads(path.read_text(encoding='utf-8'))
        for key, override in sorted((shard.get('overrides') or {}).items()):
            if override.get('g'):
                grounded[key] = (path.stem, override['g'])
            if override.get('s', -1) >= 0:
                shops.add(key)
    return grounded, shops


def frontage_relief(group, p, make):
    """The relief target_shift judges a building with a frontage by, built by `make()` (group_relief) the first time
    it is asked for: target_shift asks only when some choice buries part of the wall, so a building whose wall foot is
    at or under its base now but would be buried once lowered to the street gets it too. None without a frontage
    (the cut never changes the choice there: every choice is judged on the same wall foot)."""
    if sum(len(part['front']) for part in group) < p['frontMin']:
        return None
    built = []

    def relief(fg, dm):
        if not built:
            built.append(make())
        return np.zeros_like(fg) if built[0] is None else built[0](fg, dm)
    return relief


def group_relief(reach, group, by_name):
    """wall_foot.Reach.relief for one building (its parts in the audit's order), or None when a part's wall-foot
    samples cannot be matched to the audit's."""
    cuts = []
    for part in group:
        cut = reach.part(by_name[part['tile']], part['part'])
        if cut is None or len(cut[0]) != len(part['foot'][0]):
            return None
        cuts.append(cut)
    stacked = tuple(np.concatenate([cut[k] for cut in cuts]) for k in range(len(cuts[0])))
    base = group[0]['key'][1]
    return lambda fg, dm: reach.relief(stacked, fg, base, dm)


def measure(world, chunks, jobs):
    """Audit measurement of every part (audit_buildings._measure) and the landmark-covered parts it skipped."""
    by_xy = {(c['x'], c['z']): c for c in chunks}
    coverage = ab.landmark_coverage(world, ROOT / 'public/landmarks')
    with Pool(max(1, jobs), initializer=ab.init_landmarks, initargs=(coverage,)) as pool:
        bands = dict(pool.map(ab._bands, [(world, c) for c in chunks], chunksize=4))
        work = []
        for c in chunks:
            neighbours = {}
            for dz in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    other = by_xy.get((c['x'] + dx * SIZE, c['z'] + dz * SIZE))
                    if (dx or dz) and other is not None:
                        neighbours[(dx, dz)] = bands[ab.tile_name(other)][(-dx, -dz)]
            work.append((world, c, neighbours, set(c.get('hiddenParts', []))))
        measured = pool.map(ab._measure, work, chunksize=2)
    return [part for result, _ in measured for part in result]


def plan(world, manifest, p, jobs, city_upgrade):
    chunks = sorted(manifest['chunks'], key=lambda c: c['file'])
    by_name = {ab.tile_name(c): c for c in chunks}
    by_xy = {(c['x'], c['z']) for c in chunks}
    tiles_xy = {name: (c['x'], c['z']) for name, c in by_name.items()}
    parts = measure(world, chunks, jobs)
    groups = ab.merge(parts, tiles_xy)
    measured = {(part['tile'], part['part']) for part in parts}
    grounded, shops = load_overrides(city_upgrade) if city_upgrade.is_dir() else ({}, set())
    tiles = {}

    def tile(name):
        if name not in tiles:
            tiles[name] = PackTile(world, by_name[name])
        return tiles[name]

    # every part of the pack by key, to catch a building whose other parts the audit skipped
    keyed = defaultdict(set)
    for name in sorted(by_name):
        t = tile(name)
        hidden = set(t.entry.get('hiddenParts', []))
        for index, part in enumerate(t.parts):
            if index not in hidden:
                keyed[(part[5], part[0], part[1], part[3], part[4])].add((name, index))
    moves, report = {}, defaultdict(int)
    reach = None  # what zzzz-2b-wall-foot will cut, built the first time a building's relief is asked for
    for group in groups:
        members = sorted((part['tile'], part['part']) for part in group)
        key = tuple(group[0]['key'])
        if any(member not in measured for member in keyed[key]
               if any(max(abs(tiles_xy[member[0]][0] - tiles_xy[t][0]), abs(tiles_xy[member[0]][1] - tiles_xy[t][1])) <= SIZE
                      for t, _ in members)):
            report['skippedPartial'] += 1
            continue
        shop = any(f'{tiles_xy[name][0]},{tiles_xy[name][1]}:{index}' in shops for name, index in members)
        def make(group=group):
            nonlocal reach
            if reach is None:
                reach = wall_foot.Reach(world)
            return group_relief(reach, group, by_name)

        dm = target_shift(group, p, shop, frontage_relief(group, p, make))
        if dm is None:
            report['noFoot'] += 1
            continue
        if abs(dm) < round(p['minShift'] * 10):
            report['level'] += 1
            continue
        if not shift_allowed(group, p, dm):
            report['skippedLarge'] += 1
            continue
        blocked = None
        for name, index in members:
            part = tile(name).parts[index]
            x, z = tiles_xy[name]
            if (x, z, part[5]) in SPECIAL:
                blocked = 'skippedSpecial'
            elif any((x + dx * SIZE, z + dz * SIZE) not in by_xy for ring in part[2] for dx, dz in border_sides(ring)):
                blocked = 'skippedEdge'
            elif dm < 0 and tile(name).over_water(index):
                blocked = 'skippedWater'
            if blocked:
                break
        if blocked:
            report[blocked] += 1
            continue
        for member in members:
            moves[member] = dm
        report['raised' if dm > 0 else 'lowered'] += 1
        if any(f'{tiles_xy[name][0]},{tiles_xy[name][1]}:{index}' in grounded for name, index in members):
            report['groundedShopfronts'] += 1
    return moves, tiles, by_name, grounded, dict(sorted(report.items()))


def footprints(tiles, by_name):
    """World polygons of every drawn part, with its (tile, index)."""
    shapes, owners = [], []
    for name in sorted(tiles):
        t, entry = tiles[name], by_name[name]
        hidden = set(entry.get('hiddenParts', []))
        for index, part in enumerate(t.parts):
            rings = part[2]
            if index in hidden or not rings or len(rings[0]) < 3:
                continue
            world = [[(entry['x'] + x / 100, entry['z'] + z / 100) for x, z in ring] for ring in rings if len(ring) >= 3]
            shape = make_valid(Polygon(world[0], world[1:]))
            if shape.is_empty:
                continue
            shapes.append(shape)
            owners.append((name, index))
    return shapes, owners


def nearest_edge(ring, x, z):
    """Index of the outline edge (ring of world points) closest to (x, z)."""
    best, at = math.inf, 0
    for i in range(len(ring)):
        (ax, az), (bx, bz) = ring[i], ring[(i + 1) % len(ring)]
        dx, dz = bx - ax, bz - az
        t = min(1, max(0, ((x - ax) * dx + (z - az) * dz) / ((dx * dx + dz * dz) or 1)))
        d = math.hypot(x - ax - t * dx, z - az - t * dz)
        if d < best:
            best, at = d, i
    return at


def seat_shards(moves, tiles, by_name, grounded, directory, reach):
    """{shard file stem: {'lift': {list: [[index, y cm, cm added], ...]}, 'g': [[key, old g, new g], ...]}}.

    A prop belongs to the nearest drawn building within `reach` m and rises with it. On a building whose override
    grounds its shopfronts per bay (`g`), the bays keep their absolute street level (each drops by the shift) and the
    props of those walls stay where ground-storefronts.ts put them; props on its other walls rise with the building."""
    if not moves or not directory.is_dir():
        return {}
    out = defaultdict(lambda: {'lift': defaultdict(list), 'g': []})
    for (name, index), dm in sorted(moves.items()):
        x, z = by_name[name]['x'], by_name[name]['z']
        key = f'{x},{z}:{index}'
        if key in grounded:
            stem, g = grounded[key]
            fresh = [[edge, *[b if b == NO_SHOP else b - dm for b in bays]] for edge, *bays in g]
            out[stem]['g'].append([key, g, fresh])
    shapes, owners = footprints(tiles, by_name)
    tree = STRtree(shapes)
    moved = [i for i, owner in enumerate(owners) if owner in moves]
    if moved:
        x0 = min(shapes[i].bounds[0] for i in moved) - reach
        z0 = min(shapes[i].bounds[1] for i in moved) - reach
        x1 = max(shapes[i].bounds[2] for i in moved) + reach
        z1 = max(shapes[i].bounds[3] for i in moved) + reach
        size = json.loads((directory / 'index.json').read_text(encoding='utf-8'))['shardSize']
        for path in sorted((directory / 'shards').glob('*.json')):
            i, j = (int(v) for v in path.stem.split('_'))
            if i * size > x1 or (i + 1) * size < x0 or j * size > z1 or (j + 1) * size < z0:
                continue
            shard = json.loads(path.read_text(encoding='utf-8'))
            for list_name, yi in PROP_Y.items():
                for k, item in enumerate(shard.get(list_name) or []):
                    px, pz = ((item[0] + item[2]) / 2, (item[1] + item[3]) / 2) if list_name == 'eaves' else (item[0], item[2])
                    if not (x0 <= px <= x1 and z0 <= pz <= z1):
                        continue
                    point = Point(px, pz)
                    hits = tree.query(point.buffer(reach))
                    if not len(hits):
                        continue
                    distance, owner = min((shapes[h].distance(point), owners[h]) for h in hits)
                    if distance > reach or owner not in moves:
                        continue
                    name, index = owner
                    entry = by_name[name]
                    key = f'{entry["x"]},{entry["z"]}:{index}'
                    if key in grounded:
                        ring = [(entry['x'] + a / 100, entry['z'] + b / 100) for a, b in tiles[name].parts[index][2][0]]
                        if nearest_edge(ring, px, pz) in {edge for edge, *_ in grounded[key][1]}:
                            continue
                    out[path.stem]['lift'][list_name].append([k, round(item[yi] * 100), moves[owner] * 10])
    return {stem: {'lift': dict(v['lift']), 'g': v['g']} for stem, v in sorted(out.items()) if v['lift'] or v['g']}


def write_manifest(world, text, record):
    if '"seat":' in text:
        raise ValueError('manifest already has a seat record')
    end = text.rstrip()
    if not end.endswith('}'):
        raise ValueError('manifest.json does not end with an object')
    body = end[:-1].rstrip()
    field = '"seat":' + json.dumps(record, ensure_ascii=False, separators=(',', ':'))
    (world / 'manifest.json').write_text(body + ',' + field + '}' + text[len(end):], encoding='utf-8', newline='')


def run(world, params=None, jobs=None, dry_run=False, city_upgrade=None):
    world = Path(world)
    p = {**DEFAULTS, **(params or {})}
    text = (world / 'manifest.json').read_text(encoding='utf-8')
    manifest = json.loads(text)
    if 'seat' in manifest:
        return 'already seated'
    city_upgrade = Path(city_upgrade) if city_upgrade else ROOT / 'public/city-upgrade'
    jobs = jobs or min(4, os.cpu_count() or 1)
    moves, tiles, by_name, grounded, report = plan(world, manifest, p, jobs, city_upgrade)
    shards = seat_shards(moves, tiles, by_name, grounded, city_upgrade, p['propReach'])
    shifts = np.asarray(list(moves.values()) or [0]) / 10
    props = sum(len(rows) for shard in shards.values() for rows in shard['lift'].values())
    bays = sum(len(shard['g']) for shard in shards.values())
    summary = (f'{report.get("raised", 0)} buildings raised, {report.get("lowered", 0)} lowered '
               f'(parts {len(moves)}, shift p50 {np.percentile(np.abs(shifts), 50):.1f} m, max {np.abs(shifts).max():.1f} m), '
               f'{props} city-upgrade props and {bays} grounded shopfronts in {len(shards)} shards; '
               f'{json.dumps(report, separators=(",", ":"))}')
    if dry_run:
        return summary
    by_tile = defaultdict(dict)
    for (name, index), dm in sorted(moves.items()):
        by_tile[name][index] = dm
    # every tile is rebuilt before any is written, so a tile the walk cannot read leaves the pack as it was
    rebuilt = {name: tiles[name].rebuild(by_tile[name]) for name in sorted(by_tile)}
    for name, data in rebuilt.items():
        tiles[name].path.write_bytes(data)
    seat_dir = world / 'seat'
    if shards:
        seat_dir.mkdir(exist_ok=True)
    for stem, shard in shards.items():
        body = {'v': 1, 'lift': shard['lift']}
        if shard['g']:
            body['g'] = shard['g']
        (seat_dir / f'{stem}.json').write_text(json.dumps(body, separators=(',', ':')) + '\n', encoding='utf-8',
                                               newline='')
    record = {'dir': 'seat', 'shards': sorted(stem.replace('_', ',') for stem in shards),
              'buildings': report.get('raised', 0) + report.get('lowered', 0)}
    from block_lifts import patch_bytes
    before = {c['file']: c['bytes'] for c in json.loads(text)['chunks']}
    write_manifest(world, text, record)
    fresh = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    for chunk in fresh['chunks']:
        chunk['bytes'] = (world / chunk['file']).stat().st_size
    patch_bytes(world, fresh, before)
    return summary


def apply(world, fix):
    """Fix step for fixes/zzzz-1-building-seat.json (see pipeline/fixes.py)."""
    return run(world, fix.get('params'))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    parser.add_argument('--jobs', type=int)
    parser.add_argument('--dry-run', action='store_true', help='measure and report, change nothing')
    parser.add_argument('--city-upgrade', type=Path, help='city-upgrade directory (default public/city-upgrade)')
    args = parser.parse_args()
    from fixes import load
    print(run(args.world, load('zzzz-1-building-seat').get('params'), args.jobs, args.dry_run, args.city_upgrade))


if __name__ == '__main__':
    main()
