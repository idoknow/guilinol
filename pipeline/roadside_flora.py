"""Bake roadside shrubs and flowers onto raised green verges (IDOK-1228).

Reads the finished ``.glc`` tiles, so it runs after every step that moves verges or ground. Plants go on
``kind 4`` verge polygons only, clear of paving, buildings, deck triangles, tree beds, trunks and the
divider planter strips the client draws along verge anchors (those planters get their own plants at
runtime because crossing openings cut them there). Writes ``<tile>.flora`` beside each tile and records
it as ``manifest.chunks[].flora``.

Record: 16 bytes little-endian ``<iiiBBBB`` = x, z (cm, tile-local), y (cm, absolute), species, scale
x100, seed x255, 0. Species numbers match ``web/src/flora/species.ts``.
"""
import gzip
import json
import math
import os
import struct
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from shapely import LineString, Point, Polygon, intersects_xy, make_valid, union_all

from paving_coverage import infill

RECORD = struct.Struct('<iiiBBBB')
LOROPETALUM, GOLDEN_PRIVET, AZALEA, PITTOSPORUM, CANNA, MONDO, BOUGAINVILLEA, DAYLILY = range(8)
VERGE_ANCHORS = {5, 6, 13, 14, 15}


def parse_tile(raw):
    """Return (collision, streets, image_at, image_size, decks) from a decompressed .glc."""
    vertices, indices, size, image_size, decks = struct.unpack_from('<5I', raw, 4)
    start = 24 + 16900 + vertices * 9 + indices * 4
    collision = json.loads(raw[start:start + size])
    return collision, collision[1], start + size, image_size, decks


def verge_heights(raw, streets, east, south, image_at, image_size, decks):
    """Verge-top height (m) at tile-local metres, matching pipeline/lawn_grass.py."""
    terrain = np.frombuffer(raw, '<i2', 65 ** 2, 24).reshape(65, 65)
    tail = image_at + image_size + decks * 18
    if len(raw) - tail == 8450:
        terrain = np.frombuffer(raw, '<i2', 65 ** 2, tail).reshape(65, 65)
    water = np.frombuffer(raw, '<i2', 65 ** 2, 24 + 8450).reshape(65, 65)
    step = 4 if np.any(water != -32768) else 8
    grid = terrain[::step // 4, ::step // 4]
    col = np.minimum((east / step).astype(int), grid.shape[1] - 2)
    row = np.minimum((south / step).astype(int), grid.shape[0] - 2)
    u, v = east / step - col, south / step - row
    a, b, c, d = grid[row, col], grid[row, col + 1], grid[row + 1, col], grid[row + 1, col + 1]
    y = np.where(u + v <= 1, a + (b - a) * u + (c - a) * v, d + (c - d) * (1 - u) + (b - d) * (1 - v)) / 10
    if len(streets) > 5 and streets[5]:
        from road_grading import eval_bspline_grid
        base, deltas = streets[5]
        y = np.maximum(y, eval_bspline_grid((base + np.asarray(deltas)).reshape(35, 35) / 1000, 0, 0, east, south))
    return y + .195


def street_paths(streets):
    """Every drawn path: section 0, infill, and what repair steps appended (21, 25, and 24's asphalt/sidewalk pairs)."""
    paths = list(streets[0]) + list(infill(streets))
    for index in (21, 25):
        if len(streets) > index and streets[index]:
            paths.extend(streets[index])
    if len(streets) > 24 and streets[24]:
        for pair in streets[24]:
            paths.extend(item for item in pair if item)
    return [p for p in paths if isinstance(p, list) and len(p) > 1 and isinstance(p[0], int) and len(p[1]) >= 3]


def anchor_lines(decor):
    """Verge planter strips the client draws: one segment per anchor (decimetre fields)."""
    lines = []
    for item in decor:
        if item[0] not in VERGE_ANCHORS:
            continue
        x, z, heading, span = item[1] * 10, item[2] * 10, item[3] / 100, (item[4] or 0) * 10
        if len(item) > 8 and item[8] is not None:
            lines.append(LineString([(item[5], item[6]), (item[7], item[8])]))
            continue
        dx, dz = math.cos(heading) * span / 2, math.sin(heading) * span / 2
        lines.append(LineString([(x - dx, z - dz), (x + dx, z + dz)]))
    return lines


def trunk_points(path):
    if not path.exists():
        return []
    data = gzip.decompress(path.read_bytes())
    count = len(data) // 12
    if not count:
        return []
    rec = np.frombuffer(data[:count * 12], dtype=np.dtype([('x', '<u2'), ('z', '<u2'), ('rest', 'V8')]))
    return [Point(x, z) for x, z in zip(rec['x'].astype(float), rec['z'].astype(float))]


def unit_hash(x, z, salt):
    h = np.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453
    return h - np.floor(h)


def choose(east_w, south_w, bands, grid, spacing):
    """Species per candidate from 6 m colour bands, plus whether the candidate survives thinning."""
    band_key = np.floor((east_w * 0.6 + south_w * 0.8) / 6.0)
    band = (unit_hash(band_key, 0, 41) * len(bands)).astype(int)
    pick = unit_hash(east_w, south_w, 7)
    species = np.array([bands[b][int(p * 7) % len(bands[b])] for b, p in zip(band, pick)], dtype=int)
    density = np.minimum(1.0, (grid / np.asarray(spacing, dtype=float)[species]) ** 2)
    return species, unit_hash(east_w, south_w, 13) < density


def bake_tile(world, tile, params):
    raw = gzip.decompress((world / tile['file']).read_bytes())
    collision, streets, image_at, image_size, decks = parse_tile(raw)
    paths = street_paths(streets)
    belts = [make_valid(Polygon(shell, holes)) for kind, shell, *holes in paths if kind == 4]
    belts = [b for b in belts if b.area]
    if not belts:
        return None
    area = union_all(belts).buffer(-params['edge'] * 100)
    blocked = [make_valid(Polygon(shell, holes)) for kind, shell, *holes in paths if kind != 4]
    blocked.extend(make_valid(Polygon(item[2][0], item[2][1:])) for item in collision[0] if item[2])
    tris = np.frombuffer(raw, '<i2', decks * 9, image_at + image_size).reshape(-1, 3, 3)
    blocked.extend(Polygon(tri[:, [0, 2]]) for tri in tris)
    cut = [shape.buffer(15) for shape in blocked if shape.area]
    decor = streets[9] if len(streets) > 9 and streets[9] else []
    cut.extend(line.buffer(params['planterClear'] * 100) for line in anchor_lines(decor))
    beds = streets[7] if len(streets) > 7 and streets[7] else []
    cut.extend(Point(b[0] * 10, b[1] * 10).buffer(params['bedClear'] * 100) for b in beds)
    cut.extend(p.buffer(params['trunkClear'] * 100) for p in trunk_points(world / tile['file'].replace('.glc', '.trees')))
    if cut:
        area = area.difference(union_all(cut))
    if area.is_empty:
        return None
    grid = params['grid']
    west, south_edge, east_edge, north = (np.asarray(area.bounds) / 100).tolist()
    rng = np.random.default_rng([tile['x'] & 0xffffffff, tile['z'] & 0xffffffff, 1228])
    xs = np.arange(math.floor(west / grid) * grid, east_edge + grid, grid)
    zs = np.arange(math.floor(south_edge / grid) * grid, north + grid, grid)
    gx, gz = np.meshgrid(xs, zs)
    east = (gx.ravel() + rng.uniform(-.35, .35, gx.size) * grid).clip(0.01, 255.99)
    south = (gz.ravel() + rng.uniform(-.35, .35, gz.size) * grid).clip(0.01, 255.99)
    inside = intersects_xy(area, east * 100, south * 100)
    east, south = east[inside], south[inside]
    if not len(east):
        return None
    species, keep = choose(east + tile['x'], south + tile['z'], params['bands'], grid, params['spacing'])
    east, south, species = east[keep], south[keep], species[keep]
    if not len(east):
        return None
    y = verge_heights(raw, streets, east, south, image_at, image_size, decks)
    scale = 0.86 + unit_hash(east, south, 3) * 0.26
    seed = unit_hash(south, east, 5)
    out = bytearray()
    for i in range(len(east)):
        out += RECORD.pack(round(east[i] * 100), round(south[i] * 100), round((y[i] - .04) * 100), int(species[i]),
                           round(scale[i] * 100), round(seed[i] * 255), 0)
    return bytes(out)


def _bake(job):
    world, tile, params = job
    return bake_tile(world, tile, params)


def apply(world, fix, jobs=None):
    """Fix step for fixes/zzzzz-roadside-flora.json (see pipeline/fixes.py). Tiles bake in parallel."""
    world = Path(world)
    manifest_path = world / 'manifest.json'
    manifest = json.loads(manifest_path.read_bytes())
    chunks = manifest['chunks']
    work = [(world, tile, fix['params']) for tile in chunks]
    jobs = jobs or min(4, os.cpu_count() or 1)
    if jobs > 1 and len(work) > 1:
        with Pool(jobs) as pool:
            baked = pool.map(_bake, work, chunksize=4)
    else:
        baked = [_bake(job) for job in work]
    tiles = plants = 0
    for tile, data in zip(chunks, baked):
        name = tile['file'].removesuffix('.glc') + '.flora'
        if not data:
            tile.pop('flora', None)
            (world / name).unlink(missing_ok=True)
            continue
        (world / name).write_bytes(gzip.compress(data, compresslevel=6, mtime=0))
        tile['flora'] = name
        tiles += 1
        plants += len(data) // RECORD.size
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8', newline='')
    return f'{plants} plants on {tiles} tiles'
