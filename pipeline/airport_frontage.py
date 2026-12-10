"""Liangjiang T2 landside frontage: departure viaduct at its real height over a level arrival forecourt (IDOK-1122).

The packed world drew the three departure bridges (OSM way/631243399 T1 departure bridge, way/710595378 the F3
viaduct, way/710595379 its inner T2 kerb loop) as flat slabs 0.2-0.3 m above the ground, on top of the arrival
roads below them. The DEM under the terminal roof also raised the forecourt and the covered arrival road up to
4 m above the terminal floor (`grade_terminal_lanes` took its end heights from roof samples), so the roads floated
and cars sank into or hovered over them.

Reference (汪岩, 《桂林两江国际机场扩建工程楼前桥梁设计》, 城市道桥与防洪): F3 is 1064.7 m long including both
approaches, a 1.4 m deep box girder on 23 m spans; the arrival road runs at ground level underneath. The T2 model's
departure platform (pipeline/landmarks/liangjiang_kit.py `terminal_two`, +7 m) sets the deck level.

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only airport-frontage
    uv run --locked python pipeline/airport_frontage.py make   # rewrite fixes/airport-frontage.json from raw OSM

Data file (fixes/airport-frontage.json, crs `world`):

- `params.deck` (m): the deck level along the T2 kerb; `params.grade` the steepest ramp grade; `params.curve` (m)
  the length of the vertical curve at the foot and the crest of each ramp.
- places with `params.role == "deck"`: one bridge way (its OSM line in world metres), `halfWidth` of its packed deck
  (m), and for each end the height of the ground at the ramp toe (`southToe`, `northToe`, m) and the extra ramp
  length already climbed before this end (`southOffset`, `northOffset`, m; non-zero for a way that branches off
  another bridge, so both meet at the same height).
- the place with `params.role == "forecourt"`: Polygon of the arrival forecourt; `level` is a table of
  [south m, ground m] the forecourt follows, `feather` (m) the blend into the ground around it.
- the place with `params.role == "kerb"`: Polygon of the pick-up kerb along the T2 doors. The drawn carriageway
  there becomes sidewalk (GL04 street path kind 1), so taxis and traffic stop at a kerb instead of at the glass.

The step rewrites the deck triangles (GL04 segment 10) of the three ways, the terrain, underlay and street-level
spline inside the forecourt (so `max(street spline, ground)` is the level ground), trees and lawn grass by the
same change, and the baked heights of every motor lane on the decks or in the forecourt (roads/graph.json.gz and
the per-cell copies).
"""
import argparse
import gzip
import json
import struct
import sys
from pathlib import Path

import numpy as np
from shapely import intersects_xy
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import unary_union

from block_lifts import CELLS, CHUNK, DRY, GRID, Tile, bilinear, patch_bytes
from bridge_landings import deck_triangles
from road_grading import eval_bspline_grid

ROAD_TOP = 0.035     # m, drawn carriageway above the street level (bridge_landings.LIFT[0])
STATION = 1.0        # m between sampled lane heights (simplified to SIMPLIFY m before baking)
SPLINE = 8.0         # m between street-spline control points (road_grading.STEP)


def ramp(d, rise, grade, curve):
    """Height gained `d` metres up a ramp that climbs `rise` m: parabolic foot, straight `grade`, parabolic crest."""
    d = np.clip(np.asarray(d, dtype=np.float64), 0, None)
    top = max(rise/grade, curve)          # where the crest curve starts
    g = rise/top
    out = np.where(d <= curve, g*d*d/(2*curve), g*(d - curve/2))
    crest = (d > top) & (d < top + curve)
    out = np.where(crest, rise - g*(top + curve - d)**2/(2*curve), out)
    return np.where(d >= top + curve, rise, out)


class Deck:
    def __init__(self, place, fix):
        p, shared = place['params'], fix['params']
        self.id = place['id']
        self.line = LineString(place['geometry']['coordinates'])
        self.half = float(p['halfWidth'])
        self.south = (float(p['southToe']), float(p['southOffset']))
        self.north = (float(p['northToe']), float(p['northOffset']))
        self.level, self.grade, self.curve = float(shared['deck']), float(shared['grade']), float(shared['curve'])

    def height(self, s):
        s = np.asarray(s, dtype=np.float64)
        (ys, os_), (yn, on) = self.south, self.north
        up = ys + ramp(s + os_, self.level - ys, self.grade, self.curve)
        down = yn + ramp(self.line.length - s + on, self.level - yn, self.grade, self.curve)
        return np.minimum(up, down)


class Forecourt:
    def __init__(self, place):
        self.region = shape(place['geometry'])
        table = np.asarray(place['params']['level'], dtype=np.float64)
        self.south, self.ground = table[:, 0], table[:, 1]
        self.feather = float(place['params']['feather'])
        self.outer = self.region.buffer(self.feather)

    def target(self, z):
        return np.interp(z, self.south, self.ground)

    def weight(self, x, z):
        """1 inside the forecourt, easing to 0 at `feather` metres outside it."""
        x, z = np.broadcast_arrays(np.asarray(x, float), np.asarray(z, float))
        w = np.zeros(x.shape)
        near = intersects_xy(self.outer, x, z)
        if near.any():
            d = np.array([self.region.distance(Point(a, b)) for a, b in zip(x[near], z[near])])
            t = np.clip(1 - d/self.feather, 0, 1)
            w[near] = t*t*(3 - 2*t)
        return w


def load_tiles(world, manifest, bounds):
    x0, z0, x1, z1 = bounds
    tiles = {(c['x'], c['z']): Tile(world, c) for c in manifest['chunks']
             if c['x'] < x1 and c['x'] + CHUNK > x0 and c['z'] < z1 and c['z'] + CHUNK > z0}
    for tile in tiles.values():
        tile.water = tile.water.copy()   # release the view so the JSON segment can change size
    return tiles


def write_json(tile):
    body = json.dumps(tile.collision, separators=(',', ':')).encode()
    tile.raw[tile.json_at:tile.json_at + tile.json_size] = body
    struct.pack_into('<I', tile.raw, 12, len(body))
    if tile.underlay_at is not None:
        tile.underlay_at += len(body) - tile.json_size
    tile.json_size = len(body)


def add_kerb(tiles, kerb, report):
    """Carriageway (path kind 0) inside `kerb` becomes sidewalk (kind 1). Road items keep their index (other street
    data refers to paths by index); the sidewalk pieces and any split-off road pieces go at the end of the list."""
    from shapely.geometry import MultiPolygon
    from shapely.ops import unary_union

    def items(shape, kind, tile):
        out = []
        for part in getattr(shape, 'geoms', [shape]):
            if part.geom_type != 'Polygon' or part.area < .05:
                continue
            part = part.simplify(.02)
            rings = [part.exterior, *part.interiors]
            out.append([kind, *[[[int(round((x - tile.x)*100)), int(round((z - tile.z)*100))] for x, z in ring.coords[:-1]]
                                for ring in rings]])
        return out

    for tile in tiles.values():
        streets = tile.collision[1]
        paths = streets[0]
        if len(streets) > 11 and (streets[11] or (len(streets) > 12 and streets[12])):
            raise ValueError('kerb tile has lower/platform path ranges; appending paths would shift them')
        added = []
        for index, item in enumerate(paths):
            if item[0] != 0:
                continue
            rings = [np.asarray(r, dtype=np.float64)/100 + [tile.x, tile.z] for r in item[1:]]
            road = Polygon(rings[0], rings[1:]).buffer(0)
            if not road.intersects(kerb):
                continue
            kept = road.difference(kerb)
            walk = road.intersection(kerb)
            pieces = items(kept, 0, tile)
            if not pieces:
                raise ValueError('kerb would remove a whole road path')
            pieces.sort(key=lambda it: -Polygon(it[1]).area)
            paths[index] = pieces[0]
            added += pieces[1:] + items(walk, 1, tile)
            report['kerbArea'] += round(walk.area, 1)
        if added:
            paths.extend(added)
            write_json(tile)
            tile.dirty = True


def raise_decks(tiles, decks, report):
    for tile in tiles.values():
        at, tri = deck_triangles(tile)
        if not len(tri):
            continue
        ints = np.frombuffer(tile.raw, '<i2', len(tri)*9, at).reshape(-1, 3, 3).copy()
        changed = 0
        for t in range(len(tri)):
            # A triangle belongs to the way nearest its centre; all three corners then follow that way, so a
            # triangle reaching past the packed width is not left sloping down to its old height.
            centre = Point(tri[t, :, 0].mean(), tri[t, :, 2].mean())
            best = min(decks, key=lambda d: d.line.distance(centre))
            if best.line.distance(centre) > best.half + 2.0:
                continue
            for v in range(3):
                here = Point(tri[t, v, 0], tri[t, v, 2])
                ints[t, v, 1] = int(round(float(best.height(best.line.project(here)))*100))
                changed += 1
        if changed:
            tile.raw[at:at + ints.nbytes] = ints.tobytes()
            tile.dirty = True
            report['deckVertices'] += changed


def level_forecourt(world, tiles, court, report):
    """Ground, underlay and street spline to the forecourt level; buildings, trees, grass and parked cars follow."""
    before = {key: (tile.terrain.copy(), None if tile.ctrl is None else tile.ctrl.copy()) for key, tile in tiles.items()}
    deltas = {}
    east, south = np.meshgrid(np.arange(CELLS)*GRID, np.arange(CELLS)*GRID)
    for (x, z), tile in tiles.items():
        w = court.weight(x + east, z + south)
        if not w.any():
            continue
        dry = tile.water == DRY
        target = court.target(z + south)*10
        old = tile.terrain.astype(np.float64)
        new = np.where(dry, np.rint(old*(1 - w) + target*w), old)
        delta = (new - old).astype(np.int32)
        if delta.any():
            tile.terrain = new.astype('<i2')
            tile.raw[24:24 + 2*CELLS*CELLS] = tile.terrain.tobytes()
            if tile.underlay is not None:
                tile.underlay = np.where(dry & (w > 0), tile.terrain, tile.underlay).astype('<i2')
                tile.raw[tile.underlay_at:tile.underlay_at + 2*CELLS*CELLS] = tile.underlay.tobytes()
            tile.dirty = True
            deltas[(x, z)] = delta
            report['groundCells'] += int((delta != 0).sum())
            report['groundRange'] = [min(report['groundRange'][0], float(delta.min())/10),
                                     max(report['groundRange'][1], float(delta.max())/10)]
        if tile.ctrl is not None:
            n = tile.ctrl.shape[0]
            ce, cs = np.meshgrid((np.arange(n) - 1)*SPLINE, (np.arange(n) - 1)*SPLINE)
            wc = court.weight(x + ce, z + cs)
            blended = tile.ctrl*(1 - wc) + court.target(z + cs)*wc
            moved = int((np.abs(blended - tile.ctrl) > 1e-3).sum())
            if moved:
                streets = tile.collision[1]
                base = streets[5][0]
                streets[5][1] = [int(v) for v in np.rint(blended*1000 - base).astype(np.int64).ravel()]
                tile.ctrl = (np.asarray(streets[5][1], dtype=np.float64).reshape(n, n) + base)/1000
                write_json(tile)
                tile.dirty = True
                report['splinePoints'] += moved
    move_buildings(tiles, deltas, report)
    move_parked_cars(world, tiles, before, court, report)
    report['before'] = before
    for (x, z), delta in deltas.items():
        tile = tiles[(x, z)]
        trees_path = tile.path.with_suffix('.trees')
        if trees_path.exists():
            trees = np.frombuffer(gzip.decompress(trees_path.read_bytes()), '<u2').reshape(-1, 6).copy()
            if len(trees):
                move = np.rint(bilinear(delta.astype(np.float64), trees[:, 0]/100, trees[:, 1]/100)).astype(np.int32)
                if move.any():
                    trees[:, 2] = (trees[:, 2].astype(np.int32) + move).astype('<u2')
                    trees_path.write_bytes(gzip.compress(trees.tobytes(), mtime=0))
                    report['trees'] += int((move != 0).sum())
        if tile.entry.get('grass'):
            grass_path = world/tile.entry['grass']
            grass = np.frombuffer(gzip.decompress(grass_path.read_bytes()), '<i4').reshape(-1, 3).copy()
            if len(grass):
                move = np.rint(bilinear(delta.astype(np.float64), grass[:, 0]/100, grass[:, 1]/100)*10).astype(np.int32)
                if move.any():
                    grass[:, 2] += move
                    grass_path.write_bytes(gzip.compress(grass.tobytes(), compresslevel=5, mtime=0))
                    report['grass'] += int((move != 0).sum())


def _patch_manifest_asset(world, prop, filename, old_bytes, new_bytes):
    if old_bytes == new_bytes:
        return
    manifest_path = world/'manifest.json'
    text = manifest_path.read_text(encoding='utf-8')
    key = f'"{prop}":{{"file":"{filename}","bytes":{old_bytes}}}'
    if text.count(key) != 1:
        raise ValueError(f'Cannot locate {prop} in the manifest')
    manifest_path.write_text(text.replace(key, f'"{prop}":{{"file":"{filename}","bytes":{new_bytes}}}'), encoding='utf-8', newline='')


def clear_viaduct_trees(tiles, decks, report):
    """Remove trees whose trunks or crowns sit under or clip the departure viaduct decks (IDOK-1177)."""
    zone = unary_union([d.line.buffer(d.half + 10.5) for d in decks])
    removed = 0
    for (x, z), tile in sorted(tiles.items()):
        trees_path = tile.path.with_suffix('.trees')
        if not trees_path.exists():
            continue
        trees = np.frombuffer(gzip.decompress(trees_path.read_bytes()), '<u2').reshape(-1, 6)
        if not len(trees):
            continue
        keep = ~intersects_xy(zone, x + trees[:, 0]/100.0, z + trees[:, 1]/100.0)
        dropped = int((~keep).sum())
        if dropped:
            trees_path.write_bytes(gzip.compress(trees[keep].tobytes(), mtime=0))
            removed += dropped
    report['viaductTreesRemoved'] = removed


def _ground_at(tiles, x, z):
    tile = tiles.get((int(np.floor(x/CHUNK))*CHUNK, int(np.floor(z/CHUNK))*CHUNK))
    if tile is None:
        return None
    grid = tile.underlay if tile.underlay is not None else tile.terrain
    return drawn_ground(tile, x - tile.x, z - tile.z, grid)


def reground_markings(world, tiles, court, report):
    """Re-drape baked airport pavement/parking markings inside the leveled forecourt to the new ground (IDOK-1177)."""
    path = world/'airport-markings.json'
    if not path.exists():
        return
    old_bytes = path.stat().st_size
    data = json.loads(path.read_text(encoding='utf-8'))
    moved = 0
    for coords in data.values():
        if not coords:
            continue
        pts = np.asarray(coords, dtype=np.float64).reshape(-1, 3)
        w = court.weight(pts[:, 0], pts[:, 2])
        indices = np.flatnonzero(w > 0)
        if not len(indices):
            continue
        changed = False
        for i in indices:
            px, pz = float(pts[i, 0]), float(pts[i, 2])
            g = _ground_at(tiles, px, pz)
            if g is None:
                continue
            lift = 0.045 if px > -25605.0 else 0.025
            ny = round(g + lift, 3)
            if abs(ny - pts[i, 1]) > 1e-4:
                coords[i*3 + 1] = ny
                moved += 1
                changed = True
        if not changed:
            continue
    if not moved:
        return
    path.write_text(json.dumps(data, separators=(',', ':')), encoding='utf-8', newline='')
    _patch_manifest_asset(world, 'airportMarkings', path.name, old_bytes, path.stat().st_size)
    report['markings'] = moved


def reground_props(world, tiles, court, report):
    """Re-drape landside airport props (fences) inside the leveled forecourt to the new ground (IDOK-1177)."""
    path = world/'airport-props.json'
    if not path.exists():
        return
    old_bytes = path.stat().st_size
    data = json.loads(path.read_text(encoding='utf-8'))
    moved = 0
    for row in data.get('fence', []):
        x, y, z, yaw = float(row[0]), float(row[1]), float(row[2]), float(row[3])
        if not court.weight(x, z).any():
            continue
        span = float(row[6])
        dx, dz = 0.5*span*np.sin(yaw), 0.5*span*np.cos(yaw)
        g0 = _ground_at(tiles, x - dx, z - dz)
        g1 = _ground_at(tiles, x + dx, z + dz)
        if g0 is None or g1 is None:
            continue
        mid = round((g0 + g1)/2, 4)
        rise = round(g1 - g0, 4)
        if abs(mid - y) > 1e-3 or abs(rise - float(row[7])) > 1e-3:
            row[1] = mid
            row[7] = rise
            moved += 1
    if not moved:
        return
    path.write_text(json.dumps(data, separators=(',', ':')), encoding='utf-8', newline='')
    _patch_manifest_asset(world, 'airportProps', path.name, old_bytes, path.stat().st_size)
    report['props'] = moved


def move_buildings(tiles, deltas, report):
    """Each building moves by the mean ground change under its footprint (one offset per building id, so a
    building split across tiles stays whole), rounded to decimetres, like block_lifts."""
    from shapely import STRtree
    sums = {}
    for key, delta in deltas.items():
        tile = tiles[key]
        for solid in tile.collision[0]:
            ring = np.asarray(solid[2][0], dtype=np.float64)/100
            change = bilinear(delta.astype(np.float64), ring[:, 0], ring[:, 1])
            total, count = sums.get(solid[5], (0.0, 0))
            sums[solid[5]] = (total + float(change.sum()), count + len(ring))
    offsets = {k: int(round(t/c)) for k, (t, c) in sums.items() if c and round(t/c)}
    for key in deltas:
        tile = tiles[key]
        shapes, moves = [], []
        for solid in tile.collision[0]:
            offset = offsets.get(solid[5])
            if not offset:
                continue
            solid[0] += offset
            solid[1] += offset
            shapes.append(Polygon(np.asarray(solid[2][0], dtype=np.float64)/100).buffer(.3))
            moves.append(offset)
            report['buildings'] += 1
        if not shapes:
            continue
        at = 24 + 2*CELLS*CELLS
        positions = np.frombuffer(tile.raw, '<i2', tile.vertices*3, at).reshape(-1, 3).copy()
        tree = STRtree(shapes)
        vertex, shape_index = tree.query([Point(px/100, pz/100) for px, _, pz in positions], predicate='within')
        moved = np.zeros(len(positions), np.int32)
        moved[vertex] = np.asarray(moves)[shape_index]
        positions[:, 1] = (positions[:, 1].astype(np.int32) + moved).astype('<i2')
        tile.raw[at:at + tile.vertices*6] = positions.tobytes()
        write_json(tile)
        tile.dirty = True


def move_vehicles(world, tiles, before, court, report):
    """Rentable cars, scooters and bicycles (vehicles.bin, rows [x, y, z, yaw, kind]) follow the street level change."""
    path = world/'vehicles.bin'
    data = json.loads(gzip.decompress(path.read_bytes()))
    moved = 0
    for kind in ('cars', 'bikes', 'bicycles'):
        for row in data.get(kind, []):
            key = (int(np.floor(row[0]/CHUNK))*CHUNK, int(np.floor(row[2]/CHUNK))*CHUNK)
            if key not in tiles or not court.weight(row[0], row[2]).any():
                continue
            change = street_level(tiles, row[0], row[2]) - street_level(tiles, row[0], row[2], before[key])
            if abs(change) >= .05:
                row[1] = round(row[1] + change, 1)
                moved += 1
    if not moved:
        return
    old = path.stat().st_size
    path.write_bytes(gzip.compress(json.dumps(data, separators=(',', ':'), ensure_ascii=False).encode(), mtime=0))
    manifest_path = world/'manifest.json'
    text = manifest_path.read_text(encoding='utf-8')
    key = f'"vehicles":{{"file":"vehicles.bin","bytes":{old}}}'
    if text.count(key) != 1:
        raise ValueError('Cannot locate vehicles in the manifest')
    manifest_path.write_text(text.replace(key, f'"vehicles":{{"file":"vehicles.bin","bytes":{path.stat().st_size}}}'), encoding='utf-8', newline='')
    report['vehicles'] = moved


def move_parked_cars(world, tiles, before, court, report):
    """Parked cars (roads/parking/<cell>.json.gz rows [x, y, z, yaw, lane, kind]) follow the street level change."""
    folder = world/'roads'/'parking'
    x0, z0, x1, z1 = court.outer.bounds
    for cx in range(int(np.floor(x0/CHUNK)), int(np.floor(x1/CHUNK)) + 1):
        for cz in range(int(np.floor(z0/CHUNK)), int(np.floor(z1/CHUNK)) + 1):
            path = folder/f'{cx}_{cz}.json.gz'
            if not path.exists():
                continue
            cars = json.loads(gzip.decompress(path.read_bytes()))
            changed = False
            for car in cars:
                key = (int(np.floor(car[0]/CHUNK))*CHUNK, int(np.floor(car[2]/CHUNK))*CHUNK)
                if key not in tiles or not court.weight(car[0], car[2]).any():
                    continue
                old = street_level(tiles, car[0], car[2], before[key])
                new = street_level(tiles, car[0], car[2])
                if abs(new - old) >= .005:
                    car[1] = round(car[1] + new - old, 2)
                    changed = True
                    report['parkedCars'] += 1
            if changed:
                path.write_bytes(gzip.compress(json.dumps(cars, separators=(',', ':'), ensure_ascii=False).encode(), mtime=0))


def drawn_ground(tile, east, south, terrain=None):
    """Ground (m) as the client triangulates it (scripts/vehicle-surface.ts `ground`): 4 m cells in a tile with
    water or the manifest flag `mesh: 4`, 8 m otherwise, each cell split along its north-east to south-west diagonal."""
    from road_terrain_grade import mesh_step
    grid = (tile.terrain if terrain is None else terrain).astype(np.float64)/10
    step = mesh_step(tile.entry, tile.water != DRY)
    k = step//GRID
    col = min(max(int(np.floor(east/step)), 0), CHUNK//step - 1)
    row = min(max(int(np.floor(south/step)), 0), CHUNK//step - 1)
    u, v = east/step - col, south/step - row
    a, b = grid[row*k, col*k], grid[row*k, (col + 1)*k]
    c, d = grid[(row + 1)*k, col*k], grid[(row + 1)*k, (col + 1)*k]
    return a + (b - a)*u + (c - a)*v if u + v <= 1 else d + (c - d)*(1 - u) + (b - d)*(1 - v)


def street_level(tiles, x, z, state=None):
    """max(street spline, ground) in metres, as the street worker draws it; `state` = (terrain, ctrl) to read an
    earlier version of the tile."""
    tile = tiles.get((int(np.floor(x/CHUNK))*CHUNK, int(np.floor(z/CHUNK))*CHUNK))
    if tile is None:
        return None
    terrain, ctrl = state if state else (tile.terrain, tile.ctrl)
    east, south = x - tile.x, z - tile.z
    ground = drawn_ground(tile, east, south, terrain)
    if ctrl is None:
        return ground
    return max(float(eval_bspline_grid(ctrl, 0, 0, np.array([east]), np.array([south]))[0]), ground)


def simplify(fr, ys, tolerance=.03):
    """Douglas-Peucker on the height profile: keep the stations a straight interpolation would miss."""
    keep = {0, len(fr) - 1}
    stack = [(0, len(fr) - 1)]
    while stack:
        i, j = stack.pop()
        if j - i < 2:
            continue
        line = ys[i] + (ys[j] - ys[i])*(fr[i+1:j] - fr[i])/(fr[j] - fr[i])
        err = np.abs(ys[i+1:j] - line)
        k = int(np.argmax(err))
        if err[k] > tolerance:
            keep.add(i + 1 + k)
            stack += [(i, i + 1 + k), (i + 1 + k, j)]
    return sorted(keep)


def bake_lanes(world, tiles, decks, court):
    """Lane id -> new `heights` for motor lanes on the decks or touching the forecourt."""
    graph = json.loads(gzip.decompress((world/'roads'/'graph.json.gz').read_bytes()))
    nodes = {n['id']: n for n in graph['nodes']}
    names = {d.id for d in decks}
    changes, counts = {}, dict(deck=0, ground=0)
    for lane in graph['lanes']:
        if lane.get('kind') == 'nonmotor' or lane.get('floor'):
            continue
        a, b = nodes[lane['from']], nodes[lane['to']]
        length = float(np.hypot(b['x'] - a['x'], b['z'] - a['z']))
        if length < .01:
            continue
        n = max(1, int(np.ceil(length/STATION)))
        fr = np.linspace(0, 1, n + 1)
        xs, zs = a['x'] + (b['x'] - a['x'])*fr, a['z'] + (b['z'] - a['z'])*fr
        bridge = lane.get('gradeSeparated') == 'linear'
        if bridge:
            # Every station within the packed deck of one of our ways: the lane rides that deck.
            owner = None
            for d in decks:
                if all(d.line.distance(Point(x, z)) <= d.half + 1.0 for x, z in zip(xs, zs)):
                    owner = d
                    break
            if owner is None:
                continue
            ys = [float(owner.height(owner.line.project(Point(x, z)))) for x, z in zip(xs, zs)]
            counts['deck'] += 1
        else:
            if not court.weight(xs, zs).any():
                continue
            if any(d.line.distance(Point(x, z)) <= d.half + 1.0 for d in decks for x, z in ((xs[0], zs[0]), (xs[-1], zs[-1])))\
                    and lane.get('street') == '送客通道':
                continue
            ys = []
            for x, z in zip(xs, zs):
                level = street_level(tiles, x, z)
                if level is None:
                    break
                ys.append(level + ROAD_TOP)
            if len(ys) != len(xs):
                continue
            counts['ground'] += 1
        ys = np.asarray(ys)
        heights = []
        for i in simplify(fr, ys):
            heights += [round(float(fr[i]), 10), round(float(ys[i]), 2)]
        heights[0], heights[-2] = 0, 1
        changes[str(lane['id'])] = {'heights': heights}
    return changes, counts


def write_lanes(world, changes):
    roads = world/'roads'
    written = 0
    for path in [roads/'graph.json.gz', *sorted(roads.glob('*_*.json.gz'))]:
        content = json.loads(gzip.decompress(path.read_bytes()))
        changed = False
        for lane in content.get('lanes', []):
            data = changes.get(str(lane['id']))
            if data:
                lane.update(data)
                changed = True
        if changed:
            path.write_bytes(gzip.compress(json.dumps(content, separators=(',', ':'), ensure_ascii=False).encode(), mtime=0))
            written += 1
    return written


def _drape_final(world, fix):
    """Post-grading drape step (fixes/zz-airport-drape.json): re-drape landside airport markings and airport
    fences onto the final post-z-road-terrain-grade terrain surface (IDOK-1177)."""
    from landmarks.world_surface import Surface
    world = Path(world)
    params = fix.get('params', {})
    min_x = float(params.get('landsideMinX', -25605.0))
    min_z = float(params.get('landsideMinZ', 6600.0))
    max_z = float(params.get('landsideMaxZ', 8000.0))
    lift = float(params.get('markingLift', 0.045))
    surface = Surface(world)
    report = dict(markings=0, fences=0)

    # 1. Re-drape landside white parking markings to final terrain surface.
    mpath = world/'airport-markings.json'
    if mpath.exists():
        old_bytes = mpath.stat().st_size
        data = json.loads(mpath.read_text(encoding='utf-8'))
        coords = data.get('marking_white')
        if coords:
            pts = np.asarray(coords, dtype=np.float64).reshape(-1, 3)
            mask = (pts[:, 0] > min_x) & (pts[:, 2] >= min_z) & (pts[:, 2] <= max_z)
            for i in np.flatnonzero(mask):
                g = surface.sample(float(pts[i, 0]), float(pts[i, 2]), include_peaks=False)[0]
                if not np.isfinite(g):
                    continue
                ny = round(float(g) + lift, 3)
                if abs(ny - pts[i, 1]) > 1e-4:
                    coords[i*3 + 1] = ny
                    report['markings'] += 1
        if report['markings']:
            mpath.write_text(json.dumps(data, separators=(',', ':')), encoding='utf-8', newline='')
            _patch_manifest_asset(world, 'airportMarkings', mpath.name, old_bytes, mpath.stat().st_size)

    # 2. Re-drape airport perimeter fences whose end heights diverged after terrain grading.
    ppath = world/'airport-props.json'
    if ppath.exists():
        old_bytes = ppath.stat().st_size
        data = json.loads(ppath.read_text(encoding='utf-8'))
        for row in data.get('fence', []):
            x, y, z, yaw = float(row[0]), float(row[1]), float(row[2]), float(row[3])
            span = float(row[6])
            dx, dz = 0.5*span*np.sin(yaw), 0.5*span*np.cos(yaw)
            g0 = surface.sample(x - dx, z - dz, include_peaks=False)[0]
            g1 = surface.sample(x + dx, z + dz, include_peaks=False)[0]
            if not (np.isfinite(g0) and np.isfinite(g1)):
                continue
            mid = round(float(g0 + g1)/2, 4)
            rise = round(float(g1 - g0), 4)
            if abs(mid - y) > 1e-3 or abs(rise - float(row[7])) > 1e-3:
                row[1] = mid
                row[7] = rise
                report['fences'] += 1
        if report['fences']:
            ppath.write_text(json.dumps(data, separators=(',', ':')), encoding='utf-8', newline='')
            _patch_manifest_asset(world, 'airportProps', ppath.name, old_bytes, ppath.stat().st_size)

    print('zz-airport-drape', json.dumps(report))
    return f"{report['markings']} markings, {report['fences']} fences draped"


def apply(world, fix):
    """Fix step for fixes/airport-frontage.json and fixes/zz-airport-drape.json (see pipeline/fixes.py)."""
    if fix.get('fix') == 'zz-airport-drape':
        return _drape_final(world, fix)
    world = Path(world)
    manifest = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    before = {chunk['file']: chunk['bytes'] for chunk in manifest['chunks']}
    decks = [Deck(p, fix) for p in fix['places'] if p['params']['role'] == 'deck']
    court = Forecourt(next(p for p in fix['places'] if p['params']['role'] == 'forecourt'))
    x0, z0, x1, z1 = court.outer.bounds
    for d in decks:
        bx0, bz0, bx1, bz1 = d.line.buffer(d.half + 2).bounds
        x0, z0, x1, z1 = min(x0, bx0), min(z0, bz0), max(x1, bx1), max(z1, bz1)
    tiles = load_tiles(world, manifest, (x0 - GRID, z0 - GRID, x1 + GRID, z1 + GRID))
    for tile in tiles.values():
        tile.dirty = False
    report = dict(deckVertices=0, kerbArea=0.0, groundCells=0, groundRange=[0.0, 0.0], splinePoints=0, buildings=0, parkedCars=0, vehicles=0,
                  trees=0, viaductTreesRemoved=0, grass=0, markings=0, props=0)
    raise_decks(tiles, decks, report)
    level_forecourt(world, tiles, court, report)
    clear_viaduct_trees(tiles, decks, report)
    for place in fix['places']:
        if place['params']['role'] == 'kerb':
            add_kerb(tiles, shape(place['geometry']), report)
    for tile in tiles.values():
        if tile.dirty:
            tile.path.write_bytes(gzip.compress(bytes(tile.raw), compresslevel=5, mtime=0))
            tile.entry['bytes'] = tile.path.stat().st_size
    patch_bytes(world, manifest, before)
    move_vehicles(world, tiles, report.pop('before'), court, report)
    reground_markings(world, tiles, court, report)
    reground_props(world, tiles, court, report)
    changes, counts = bake_lanes(world, tiles, decks, court)
    report['lanes'] = counts
    report['laneFiles'] = write_lanes(world, changes)
    report['tiles'] = sum(t.dirty for t in tiles.values())
    print('airport-frontage', json.dumps(report))
    return f"{report['deckVertices']} deck vertices, {report['groundCells']} ground cells, {counts['deck']}+{counts['ground']} lanes"


# ---------- data file ----------

WAYS = {  # OSM way -> place id
    631243399: 't1-departure-bridge',
    710595378: 'f3-departure-viaduct',
    710595379: 't2-kerb-loop',
}
FORECOURT_ROADS = [843500806, 843500807, 256943438, 710598125, 710598126, 1034238750]
PARKING = 334128974  # 机场前停车场


def make(world):
    """Rebuild fixes/airport-frontage.json from raw OSM and the packed decks of `world` (run once, by hand)."""
    from common import load_osm
    from features import points
    from fixes import DIR
    path = DIR/'airport-frontage.json'
    old = json.loads(path.read_text(encoding='utf-8')) if path.exists() else None
    manifest = json.loads((Path(world)/'manifest.json').read_text(encoding='utf-8'))
    osm = {e['id']: e for e in load_osm() if e['type'] == 'way'}
    lines = {w: LineString(points(osm[w])) for w in WAYS}
    tiles = load_tiles(Path(world), manifest, (-25700, 6600, -25200, 7900))
    deck_points = []
    for tile in tiles.values():
        _, tri = deck_triangles(tile)
        deck_points.extend(map(tuple, tri.reshape(-1, 3)))
    deck_points = np.array(deck_points)

    def packed(x, z):
        near = np.hypot(deck_points[:, 0] - x, deck_points[:, 2] - z)
        return float(deck_points[np.argmin(near), 1])

    def half(way):
        d = [lines[way].distance(Point(x, z)) for x, _, z in deck_points]
        mine = [v for v, (x, _, z) in zip(d, deck_points)
                if min(lines[o].distance(Point(x, z)) for o in WAYS) == v and v < 9]
        return round(float(np.percentile(mine, 90)), 2)

    t1, f3, kerb = (lines[w] for w in WAYS)
    nodes = {w: osm[w]['nodes'] for w in WAYS}
    def station(line, way, node):
        index = nodes[way].index(node)
        return line.project(Point(points(osm[way])[index]))
    f3_north = round(t1.length - station(t1, 631243399, nodes[710595378][-1]), 2)
    places = []
    for way, line, south_offset, north_offset in [
            (631243399, t1, 0.0, 0.0),
            (710595378, f3, 0.0, f3_north),
            (710595379, kerb, round(station(f3, 710595378, nodes[710595379][0]), 2),
             round(f3.length - station(f3, 710595378, nodes[710595379][-1]) + f3_north, 2))]:
        s0, n0 = line.coords[0], line.coords[-1]
        places.append(dict(
            id=WAYS[way], issue='IDOK-1122', osm=f'way/{way}',
            note={631243399: 'T1 出发高架（送客通道）：原先只比地面高 0.2–0.3 m，压在接客通道上。',
                  710595378: 'F3 出发高架（送客通道，全长约 1065 m）：原先是贴地平板，和下面的到达层道路重叠。',
                  710595379: 'T2 出发层落客车道（F3 内侧环道）：原先只高 2.5–3 m，随屋顶 DEM 起伏。'}[way],
            geometry=dict(type='LineString', coordinates=[[round(x, 2), round(z, 2)] for x, z in line.coords]),
            params=dict(role='deck', halfWidth=half(way),
                        southToe=round(packed(*s0), 2) if south_offset == 0 else None, southOffset=south_offset,
                        northToe=round(packed(*n0), 2) if north_offset == 0 else None, northOffset=north_offset)))
    # A branch takes its toe heights from the way it branches off.
    for place in places[1:]:
        p = place['params']
        if p['southToe'] is None:
            p['southToe'] = places[1]['params']['southToe']
        if p['northToe'] is None:
            p['northToe'] = places[0]['params']['northToe']
    from shapely.ops import unary_union
    from shapely.geometry import box
    from features import area
    roads = unary_union([LineString(points(osm[w])).buffer(14) for w in FORECOURT_ROADS] +
                        [lines[w].buffer(14) for w in WAYS]).intersection(box(-25600, 7130, -25340, 7800))
    # The front car park and the planted strip between it and the frontage roads: the same lumpy roof DEM.
    region = unary_union([roads, area(osm[PARKING])]).buffer(12).buffer(-12)
    if region.geom_type != 'Polygon':
        region = max(region.geoms, key=lambda g: g.area)
    region = Polygon(region.exterior).simplify(1.0)
    ring = [[round(x, 1), round(z, 1)] for x, z in region.exterior.coords]
    places.append(dict(
        id='t2-arrival-forecourt', issue='IDOK-1122',
        note='T2 到达层（接客通道、上客区、高架下方）和楼前停车场：屋顶和雨棚混进 DEM，路面比航站楼一层地面高 2.5–4 m、停车场起伏 2–3 m，路悬空、车陷地。整平到航站楼一层地面高度。',
        geometry=dict(type='Polygon', coordinates=[ring]),
        params=dict(role='forecourt', feather=20.0,
                    level=[[6700, 160.95], [7100, 160.45], [7300, 160.25], [7450, 160.2], [7600, 160.2], [7800, 159.75]])))
    # Pick-up kerb along the T2 doors: 2.5 m on the terminal side of the covered arrival road (the solid's wall is the
    # 6 m passage edge, airport.airfield), so the carriageway keeps 3.5 m from its centre line.
    covered = LineString(points(osm[843500806]))
    sides = [covered.buffer(-6.0, single_sided=True), covered.buffer(6.0, single_sided=True)]
    west = min(sides, key=lambda g: g.centroid.x)
    strip = west.difference(covered.buffer(3.5)).intersection(box(-25600, 7330, -25400, 7550)).simplify(.3)
    places.append(dict(
        id='t2-arrival-kerb', issue='IDOK-1122', osm='way/843500806',
        note='T2 到达厅 1–6 号门外的上客路沿：原先接客通道的车行道一直画到玻璃门前，没有人行道，出租车会靠到门里。',
        geometry=dict(type='Polygon', coordinates=[[[round(x, 2), round(z, 2)] for x, z in strip.exterior.coords]]),
        params=dict(role='kerb')))
    fix = dict(fix='airport-frontage', **{'class': 'B'}, step='airport_frontage',
               summary='两江机场 T2 楼前：出发高架按实际高度架起（贴合两端匝道），到达层路面和高架下方整平到航站楼一层地面。',
               crs='world', params=dict(deck=167.0, grade=0.045, curve=40.0), places=places)
    if old:
        fix['params'] = old['params']
    path.write_text(json.dumps(fix, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='')
    print('wrote', path)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('make').add_argument('world', type=Path)
    run = sub.add_parser('apply')
    run.add_argument('world', type=Path)
    args = parser.parse_args()
    if args.command == 'make':
        make(args.world)
    else:
        from fixes import load
        print(apply(args.world, load('airport-frontage')))


if __name__ == '__main__':
    sys.exit(main())
