"""Building grounding audit, category G (docs/foundation-repair.md P0-2, docs/audit-connectivity.md).

Measures every packed building of a world pack against the surfaces the client draws around it and reports the
buildings a player sees sunk into the ground, below the pavement in front of them, floating above it, or standing
on a carriageway / sidewalk.

    uv run --locked python pipeline/audit_buildings.py WORLD_DIR [--out DIR] [--tiles 105_43,99_44]
                                                                  [--jobs N] [--baseline DIR/report.json]

Writes DIR (default `audit-buildings`): `buildings.jsonl` (one line per building, sorted), `report.json` (counts per
sub-category, thresholds, findings sorted by severity) and `report.md`. With `--baseline` the exit code is 1 when any
sub-category has more findings than the baseline report, or when any building (matched by a shared tile part, or by
position when parts were renumbered; see membership) enters a sub-category it was not in before, so a fix elsewhere
cannot hide a new defect; `gate.json` lists the new, resolved and persistent members per sub-category. Same pack,
same bytes.

What is measured, per building (parts of one building split across tiles are merged: same seed, base, roof, kind and
floors in neighbouring tiles):

- Drawn ground: the world.ts detail() mesh of the tile (8 m on dry tiles, 4 m on wet ones, dry edges interpolated
  between 32 m nodes; segment 11 when present, else segment 3), the same lattice road_terrain_grade grades.
- Wall foot: the ground under every outline edge every 0.5 m. Edges lying on the tile border are cuts of a building
  that continues in the next tile, not walls, and are skipped.
- Frontage: walkable street pixels (sections 0, 20, 21, 25, 26; kinds 0, 1, 4, 5, 6) between 1 and 3 m outside
  the footprint, neighbour tiles included. Street top = station road level in a station road's core, else
  max(road control surface or station blend, drawn ground), plus the street worker's kind lift (0.045 road,
  0.195 sidewalk / walkway, 0.06 cycle track) - the level street-worker.ts draws at.
- Overlap: m2 of the footprint covered by street paths per kind, exact polygon intersection (audit version 4; the
  1 m raster of version 3 counted boundary pixels on both sides, so a wall merely touching a sidewalk scored ~10 m2).

Sub-categories (thresholds in THRESHOLDS):

- `sunk`: ground above the base by more than `sunk` m along at least `sunkShare` of the wall foot, or by more than
  `deep` m along at least `deepLength` m of it. Interior ground above the base is hidden by the walls and roof and does
  not count on its own (`gmax` reports it).
- `street-above-base`: median frontage top above the base by more than `streetAbove` m (doors below the pavement),
  over at least `frontMin` m2 of frontage.
- `floating`: the walls as drawn end above the median frontage top by more than `floating` m. The client draws a
  part's walls down to `PACKED_SKIRT` m under its base, or, where the ground along its outline lies lower than that,
  down to `FOOTING` m under the lowest of it with storeys continued below the base (`hangingFoundations` in
  web/src/buildings.ts). A base above the pavement is therefore no gap on its own; `frontMed` still reports it.
- `tall-footing`: those continued walls reach more than `tallFooting` m under the base: a low building on the edge of
  a drop is drawn as a tower down to the ground below (a ground or base error, fixed in the data, not by the walls).
- `on-road`: at least `onRoad` m2 of carriageway (kind 0) inside the footprint.
- `on-sidewalk`: at least `onSidewalk` m2 of sidewalk (kind 1) inside the footprint.

Hidden parts (`hiddenParts`), raised parts and walk planes are excluded. A part entirely covered by a landmark's
transformed LOD0 surface projection is excluded too; holes and partial coverage stay measurable. Landmark geometry
itself is checked by `npm run audit:landmarks`. Findings carry a view link, the legacy-core frozen flag and the pack-edge flag
(`packEdge`: a tile on the pack's outer ring, see `pack_edge`).
"""
import argparse
import base64
import gzip
import json
import math
import struct
import subprocess
import sys
from collections import Counter, defaultdict
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_dilation
from shapely import Polygon, STRtree, polygons, union_all
from shapely.validation import make_valid

sys.path.insert(0, str(Path(__file__).resolve().parent))
import road_terrain_grade as rtg  # noqa: E402
from legacy_core import EXTENT  # noqa: E402

SIZE, PAD = 256, 4
KERB = {0: .045, 1: .195, 4: .195, 5: .06, 6: .195}  # street-worker.ts kind lift ([.045,.195,.072,0,.195,.06,.195])
PATH_SECTIONS = (0, 20, 21, 25, 26)
PACKED_SKIRT, FOOTING = 3.0, 0.3  # as web/src/buildings.ts

THRESHOLDS = {
    'sunk': 0.3, 'sunkShare': 0.25, 'deep': 1.0, 'deepLength': 4.0,
    'streetAbove': 0.3, 'floating': 0.6, 'frontMin': 2, 'tallFooting': 12.0,
    'onRoad': 2, 'onSidewalk': 4,
    'edgeStep': 0.5, 'frontNear': 1, 'frontFar': 3,
}
SUBS = ('sunk', 'street-above-base', 'floating', 'tall-footing', 'on-road', 'on-sidewalk')
ROOT = Path(__file__).resolve().parents[1]
LANDMARKS = None


def landmark_coverage(world, directory):
    """Use the connectivity audit's LOD0 transforms and actual projected surfaces."""
    if not directory.is_dir():
        print(f'No landmark models in {directory}; landmark exclusion is unavailable', file=sys.stderr)
        return []
    coverage = []
    with subprocess.Popen(
            ['node', str(ROOT/'scripts/audit-connectivity/landmarks.mjs'), str(world), str(directory)],
            stdout=subprocess.PIPE, text=True, encoding='utf-8', cwd=ROOT) as process:
        for line in process.stdout:
            record = json.loads(line)
            if record['footprints']:
                triangles = np.asarray(record['footprints']).reshape(-1, 3, 2)
                # GLB float coordinates contain coincident edges with sub-millimetre differences.
                coverage.append(union_all(polygons(triangles), grid_size=.001).buffer(.01))
        if process.wait():
            raise RuntimeError('Landmark surface extraction failed')
    return coverage


def init_landmarks(coverage):
    global LANDMARKS
    LANDMARKS = STRtree(coverage)


def covered_by_landmark(rings, entry):
    if LANDMARKS is None or not len(LANDMARKS.geometries):
        return False
    world_rings = [[(entry['x'] + x/100, entry['z'] + z/100) for x, z in ring] for ring in rings]
    footprint = Polygon(world_rings[0], world_rings[1:])
    return any(LANDMARKS.geometries[i].covers(footprint) for i in LANDMARKS.query(footprint))


def frozen_tile(entry):
    west, north, width, height = EXTENT
    x, z = entry['x'] + SIZE/2, entry['z'] + SIZE/2
    return min(x-west, west+width-x, z-north, north+height-z) >= 1.5*SIZE


def view_link(finding, build):
    x, z, y = finding['x'] + 4, finding['z'] + 7, finding['y'] + 1.7
    yaw = round(math.degrees(math.atan2(4, 7)), 1)
    view = dict(mode='fly', x=round(x, 6), y=round(y, 6), z=round(z, 6),
                lat=round(25.28-z/110574, 9),
                lon=round(110.3+x/(111320*math.cos(math.radians(25.28))), 9),
                yaw=yaw, pitch=round(math.degrees(math.atan2(-1.7, math.hypot(4, 7))), 1),
                fov=60, alt=round(y, 6), heading=round((-yaw) % 360, 1),
                target=None, landmark_id=None, build=build)
    token = base64.urlsafe_b64encode(json.dumps(view, separators=(',', ':')).encode('utf-8')).decode('ascii').rstrip('=')
    return f'https://glol.rcpd.cc/?view={token}'


def tile_name(entry):
    return entry['file'][:-4]


def raster(rings):
    img = Image.new('1', (SIZE, SIZE), 0)
    draw = ImageDraw.Draw(img)
    if rings and len(rings[0]) >= 3:
        draw.polygon([(x / 100, z / 100) for x, z in rings[0]], fill=1)
        for hole in rings[1:]:
            if len(hole) >= 3:
                draw.polygon([(x / 100, z / 100) for x, z in hole], fill=0)
    return np.asarray(img, dtype=bool)


def street_polygons(streets):
    """{kind: union polygon} of the street paths (sections PATH_SECTIONS), tile metres."""
    out = defaultdict(list)
    for section in PATH_SECTIONS:
        for path in (streets[section] if section < len(streets) and streets[section] else []):
            if not path or len(path) < 2 or len(path[1]) < 3:
                continue
            rings = [[(x / 100, z / 100) for x, z in ring] for ring in path[1:] if len(ring) >= 3]
            out[path[0]].append(make_valid(Polygon(rings[0], rings[1:])))
    return {kind: union_all(polys) for kind, polys in out.items()}


class Surfaces:
    """Drawn ground and street top of one tile, 1 m pixel centres (rows = south)."""

    def __init__(self, world, entry):
        self.tile = rtg.Tile(world, entry)
        data = gzip.decompress(self.tile.path.read_bytes())
        V, I, C = struct.unpack_from('<3I', data, 4)
        start = 24 + 2 * rtg.FIELD + 9 * V + 4 * I
        sections = json.loads(data[start:start + C])
        self.parts, streets = sections[0], sections[1]
        idx, w = rtg.lattice(self.tile)
        self.verts = (self.tile.drawn.astype(np.float64).reshape(-1) / 10)[idx]
        self.verts = (self.verts * w).sum(1)
        zz, xx = np.mgrid[0:SIZE, 0:SIZE] + .5
        self.ground = self.ground_at(xx.reshape(-1), zz.reshape(-1)).reshape(SIZE, SIZE)
        self.kinds = {}
        self.streets = street_polygons(streets)
        for section in PATH_SECTIONS:
            for path in (streets[section] if section < len(streets) and streets[section] else []):
                if path and len(path) >= 2:
                    self.kinds[path[0]] = self.kinds.get(path[0], np.zeros((SIZE, SIZE), bool)) | raster(path[1:])
        walk = np.zeros((SIZE, SIZE), bool)
        kerb = np.zeros((SIZE, SIZE))
        for kind, lift in KERB.items():
            if kind in self.kinds:
                walk |= self.kinds[kind]
                kerb = np.where(self.kinds[kind], np.maximum(kerb, lift), kerb)
        self.top = np.full((SIZE, SIZE), np.nan, np.float32)
        if walk.any():
            zs, xs = np.nonzero(walk)
            px, pz = xs + .5, zs + .5
            g = self.ground[zs, xs]
            if self.tile.ctrl:
                level, core = self.tile.street_level(px, pz)
                # as road_terrain_grade.street_pixels: the station blend band is drawn at most at the road control
                level = np.where(core, level, np.minimum(level, rtg.eval_ctrl(self.tile.ctrl, px, pz)))
                top = np.where(core, level, np.maximum(level, g))
            else:
                top = g
            self.top[zs, xs] = top + kerb[zs, xs]

    def ground_at(self, px, pz):
        ids, bary = rtg.triangles_at(self.tile.step, np.clip(px, 0, SIZE - 1e-3), np.clip(pz, 0, SIZE - 1e-3))
        return (self.verts[ids] * bary).sum(1)

    def bands(self):
        """The PAD-pixel border strips of the street top a neighbour needs: {(dx, dz): array}."""
        t, out = self.top, {}
        for dz in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dx == dz == 0:
                    continue
                rows = slice(0, PAD) if dz == -1 else slice(SIZE - PAD, SIZE) if dz == 1 else slice(0, SIZE)
                cols = slice(0, PAD) if dx == -1 else slice(SIZE - PAD, SIZE) if dx == 1 else slice(0, SIZE)
                out[(dx, dz)] = t[rows, cols].copy()
        return out


def _bands(args):
    world, entry = args
    return tile_name(entry), Surfaces(world, entry).bands()


def _measure(args):
    world, entry, neighbours, hidden = args
    s = Surfaces(world, entry)
    big = np.full((SIZE + 2 * PAD, SIZE + 2 * PAD), np.nan, np.float32)
    big[PAD:PAD + SIZE, PAD:PAD + SIZE] = s.top
    for (dx, dz), band in neighbours.items():
        # the neighbour at (dx, dz) gave the strip of its side facing us: (-dx, -dz)
        r0 = 0 if dz == -1 else PAD + SIZE if dz == 1 else PAD
        c0 = 0 if dx == -1 else PAD + SIZE if dx == 1 else PAD
        big[r0:r0 + band.shape[0], c0:c0 + band.shape[1]] = band
    T = THRESHOLDS
    near_r, far_r = max(1, int(T['frontNear'])), max(2, int(T['frontFar']))  # iterations=0 would dilate to fixpoint
    out = []
    excluded = 0
    for n, part in enumerate(s.parts):
        base, roof, rings, kind, floors, seed = part[:6]
        raised = len(part) > 9 and part[9]
        walk_plane = len(part) > 10 and part[10]
        if n in hidden or raised or walk_plane or not rings or len(rings[0]) < 3:
            continue
        if covered_by_landmark(rings, entry):
            excluded += 1
            continue
        b = base / 10
        # wall foot samples, tile-border cuts skipped
        foot = []
        for ring in rings:
            pts = np.asarray(ring, dtype=np.float64) / 100
            for i in range(len(pts)):
                a, c = pts[i], pts[(i + 1) % len(pts)]
                on_border = any((a[k] == c[k] and a[k] in (0, SIZE)) for k in (0, 1))
                length = float(np.hypot(*(c - a)))
                if on_border or length < 1e-3:
                    continue
                steps = max(1, int(np.ceil(length / T['edgeStep'])))
                t = (np.arange(steps) + .5) / steps
                foot.append((a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, length / steps))
        if foot:
            fx = np.concatenate([f[0] for f in foot])
            fz = np.concatenate([f[1] for f in foot])
            fl = np.concatenate([np.full(len(f[0]), f[2]) for f in foot])
            fg = s.ground_at(fx, fz) - b
        else:
            fg, fl = np.zeros(0), np.zeros(0)
        cx, cz, cw = client_outline(rings)
        cg = s.ground_at(cx, cz) - b if cx.size else np.zeros(0)
        drawn = drawn_bottom(cg) if cx.size else -PACKED_SKIRT
        tall = float(cw[cg < -T['tallFooting']].sum())  # outline length (m) over ground deeper than tallFooting
        mask = raster(rings)
        area = int(mask.sum())
        inner = s.ground[mask] - b if area else np.zeros(0)
        # frontage ring 1-3 m outside (frontNear..frontFar pixels), on the padded street top
        pm = np.zeros_like(big, dtype=bool)
        pm[PAD:PAD + SIZE, PAD:PAD + SIZE] = mask
        if area:
            outer = binary_dilation(pm, iterations=far_r) & ~binary_dilation(pm, iterations=near_r)
            tops = big[outer]
            tops = tops[~np.isnan(tops)] - b
        else:
            tops = np.zeros(0)
        footprint = make_valid(Polygon([(x / 100, z / 100) for x, z in rings[0]],
                                       [[(x / 100, z / 100) for x, z in r] for r in rings[1:] if len(r) >= 3]))
        overlap = street_overlap(footprint, s.streets)
        outline = np.asarray(rings[0], dtype=np.float64) / 100
        out.append(dict(
            tile=tile_name(entry), part=n, key=[seed, base, roof, kind, floors],
            x=entry['x'] + float(outline[:, 0].mean()), z=entry['z'] + float(outline[:, 1].mean()),
            area=area, foot=[fg.round(3).tolist(), fl.round(3).tolist()], drawn=drawn, tall=round(tall, 3), inner=[
                float(inner.max()) if inner.size else None, float(inner.min()) if inner.size else None],
            front=tops.round(3).tolist(), overlap=overlap))
    return out, excluded


def street_overlap(footprint, streets):
    """Area (m²) of the footprint on each street kind, at full precision and with no small pieces dropped: a building
    split across tiles is summed in assess() before any threshold, and report rows round and trim there."""
    return {str(k): a for k, a in ((k, footprint.intersection(p).area) for k, p in sorted(streets.items())) if a > 0}


def merge(parts, tiles_xy):
    """Union parts of one building split across neighbouring tiles."""
    by_key = defaultdict(list)
    for i, p in enumerate(parts):
        by_key[tuple(p['key'])].append(i)
    parent = list(range(len(parts)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for members in by_key.values():
        for a in range(len(members)):
            for c in range(a + 1, len(members)):
                pa, pc = parts[members[a]], parts[members[c]]
                (ax, az), (cx, cz) = tiles_xy[pa['tile']], tiles_xy[pc['tile']]
                if pa['tile'] == pc['tile'] or max(abs(ax - cx), abs(az - cz)) <= SIZE:
                    parent[find(members[a])] = find(members[c])
    groups = defaultdict(list)
    for i in range(len(parts)):
        groups[find(i)].append(parts[i])
    return list(groups.values())


def pack_edge(chunks):
    """Tiles on the pack's outer ring: one of the four neighbours is missing. A cut-out pack such as the dev pack has
    no ground (0 m) past its cut line there, so wall-foot numbers on these tiles do not hold for the full city."""
    have = {(c['x'], c['z']) for c in chunks}
    return {tile_name(c) for c in chunks
            if any((c['x'] + dx, c['z'] + dz) not in have for dx, dz in ((SIZE, 0), (-SIZE, 0), (0, SIZE), (0, -SIZE)))}


def client_outline(rings):
    """The points where the client reads the ground for a part's hanging foundation (hangingFoundations): every edge
    of every ring, tile edges included, split into steps of at most 2 m, each step's start point; in m, with the
    length (m) of outline each point stands for."""
    xs, zs, ws = [], [], []
    for ring in rings:
        pts = np.asarray(ring, dtype=np.float64)
        if len(pts) < 2:
            continue
        nxt = np.roll(pts, -1, 0)
        for a, c in zip(pts, nxt):
            length = np.hypot(*(c - a))
            steps = max(1, int(np.ceil(length / 200)))
            t = np.arange(steps) / steps
            ws.append(np.full(steps, length / 100 / steps))
            xs.append((a[0] + (c[0] - a[0]) * t) / 100)
            zs.append((a[1] + (c[1] - a[1]) * t) / 100)
    return (np.concatenate(xs), np.concatenate(zs), np.concatenate(ws)) if xs else (np.zeros(0),) * 3


def drawn_bottom(fg):
    """Where the client ends a part's walls, in m relative to its base, from the ground along its outline (m relative
    to the base): the packed skirt, or a footing under the lowest ground when that lies lower (hangingFoundations)."""
    low = float(np.min(fg)) if len(fg) else 0.0
    return round(low - FOOTING if -PACKED_SKIRT > low + .05 else -PACKED_SKIRT, 3)


def assess(group):
    T = THRESHOLDS
    seed, base, roof, kind, floors = group[0]['key']
    fg = np.concatenate([np.asarray(p['foot'][0]) for p in group])
    fl = np.concatenate([np.asarray(p['foot'][1]) for p in group])
    front = np.concatenate([np.asarray(p['front']) for p in group])
    area = sum(p['area'] for p in group)
    overlap = Counter()
    for p in group:
        overlap.update(p['overlap'])
    perimeter = float(fl.sum())
    buried = float(fl[fg > T['sunk']].sum())
    deep = float(fl[fg > T['deep']].sum())
    inner = [p['inner'] for p in group if p['inner'][0] is not None]
    row = dict(
        id=None, tile=min(p['tile'] for p in group), parts=sorted([p['tile'], p['part']] for p in group),
        seed=seed, kind=kind, floors=floors, base=round(base / 10, 1), area=area,
        x=round(sum(p['x'] * max(p['area'], 1) for p in group) / sum(max(p['area'], 1) for p in group), 1),
        z=round(sum(p['z'] * max(p['area'], 1) for p in group) / sum(max(p['area'], 1) for p in group), 1),
        perimeter=round(perimeter, 1), buriedShare=round(buried / perimeter, 3) if perimeter else 0,
        buriedLength=round(buried, 1), deepLength=round(deep, 1),
        footMax=round(float(fg.max()), 2) if fg.size else None, footMin=round(float(fg.min()), 2) if fg.size else None,
        gmax=round(max(i[0] for i in inner), 2) if inner else None,
        frontage=int(front.size), frontMed=round(float(np.median(front)), 2) if front.size else None,
        frontMax=round(float(front.max()), 2) if front.size else None,
        drawn=round(min(p.get('drawn', -PACKED_SKIRT) for p in group), 2),
        overlap={k: round(v, 1) for k, v in sorted(overlap.items()) if v >= .05}, subs=[])
    sev = {}
    if perimeter and (row['buriedShare'] >= T['sunkShare'] or deep >= T['deepLength']):
        sev['sunk'] = float((np.clip(fg, 0, None) * fl).sum())
    if front.size >= T['frontMin'] and row['frontMed'] > T['streetAbove']:
        sev['street-above-base'] = row['frontMed'] * front.size
    # each part against its own frontage: a part's walls end at its own foundation
    gaps = [(p.get('drawn', -PACKED_SKIRT) - float(np.median(p['front'])), len(p['front'])) for p in group
            if len(p['front']) >= T['frontMin']]
    gaps = [(gap, n) for gap, n in gaps if gap > T['floating']]
    if gaps:
        sev['floating'] = sum(gap * n for gap, n in gaps)
    if row['drawn'] < -T['tallFooting']:
        sev['tall-footing'] = sum(-p.get('drawn', -PACKED_SKIRT) * p.get('tall', 0.0) for p in group)
    if overlap.get('0', 0) >= T['onRoad']:
        sev['on-road'] = float(overlap['0'])
    if overlap.get('1', 0) >= T['onSidewalk']:
        sev['on-sidewalk'] = float(overlap['1'])
    row['subs'] = sorted(sev)
    row['severity'] = {k: round(v, 2) for k, v in sorted(sev.items())}
    return row


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('world', type=Path)
    ap.add_argument('--out', type=Path, default=Path('audit-buildings'))
    ap.add_argument('--tiles')
    ap.add_argument('--jobs', type=int, default=2)
    ap.add_argument('--baseline', type=Path)
    ap.add_argument('--landmarks', type=Path, default=ROOT/'public/landmarks')
    ap.add_argument('--build', help='40-character build SHA for view links; defaults to HEAD')
    a = ap.parse_args()
    build = a.build or subprocess.check_output(
        ['git', 'rev-parse', 'HEAD'], cwd=ROOT, encoding='utf-8').strip()
    if len(build) != 40 or any(c not in '0123456789abcdef' for c in build):
        ap.error('--build must be a 40-character lowercase hexadecimal SHA')
    manifest = json.loads((a.world / 'manifest.json').read_text(encoding='utf-8'))
    chunks = sorted(manifest['chunks'], key=lambda c: c['file'])
    by_xy = {(c['x'], c['z']): c for c in chunks}
    wanted = set(a.tiles.split(',')) if a.tiles else None
    targets = [c for c in chunks if wanted is None or tile_name(c) in wanted]
    need = {(c['x'] + dx * SIZE, c['z'] + dz * SIZE) for c in targets for dx in (-1, 0, 1) for dz in (-1, 0, 1)}
    band_src = [by_xy[xy] for xy in sorted(need) if xy in by_xy]
    coverage = landmark_coverage(a.world, a.landmarks)
    with Pool(max(1, a.jobs), initializer=init_landmarks, initargs=(coverage,)) as pool:
        bands = dict(pool.map(_bands, [(a.world, c) for c in band_src], chunksize=4))
        jobs = []
        for c in targets:
            neighbours = {}
            for dz in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    other = by_xy.get((c['x'] + dx * SIZE, c['z'] + dz * SIZE))
                    if (dx or dz) and other is not None:
                        neighbours[(dx, dz)] = bands[tile_name(other)][(-dx, -dz)]
            jobs.append((a.world, c, neighbours, set(c.get('hiddenParts', []))))
        measured = pool.map(_measure, jobs, chunksize=2)
        parts = [p for result, _ in measured for p in result]
    tiles_xy = {tile_name(c): (c['x'], c['z']) for c in chunks}
    rows = sorted((assess(g) for g in merge(parts, tiles_xy)), key=lambda r: (r['tile'], r['parts']))
    counts = Counter(sub for r in rows for sub in r['subs'])
    findings = []
    frozen = {tile_name(c): frozen_tile(c) for c in chunks}
    edge = pack_edge(chunks)
    for sub in SUBS:
        hits = sorted((r for r in rows if sub in r['subs']), key=lambda r: (-r['severity'][sub], r['tile'], r['parts']))
        for i, r in enumerate(hits, 1):
            finding = dict(id=f'G-{sub}-{i:05d}', cat='G', sub=sub, tile=r['tile'], parts=r['parts'], x=r['x'],
                           z=r['z'], y=r['base'], severity=r['severity'][sub], buriedShare=r['buriedShare'],
                           footMax=r['footMax'], frontMed=r['frontMed'], overlap=r['overlap'],
                           frozen=any(frozen[tile] for tile, _ in r['parts']),
                           packEdge=any(tile in edge for tile, _ in r['parts']))
            finding['view'] = view_link(finding, build)
            findings.append(finding)
    report = dict(auditVersion=7, world=str(a.world).replace('\\', '/'), tiles=len(targets), buildings=len(rows),
                  landmarks=len(coverage), excluded={'landmarkParts': sum(n for _, n in measured)},
                  thresholds=THRESHOLDS, counts={s: counts.get(s, 0) for s in SUBS}, findings=findings)
    baseline = None
    if a.baseline:
        # read before writing: --baseline may point at this run's own report.json
        baseline = json.loads(a.baseline.read_text(encoding='utf-8'))
        if baseline.get('auditVersion') != report['auditVersion'] or baseline.get('thresholds') != THRESHOLDS:
            print('Baseline audit version or thresholds differ; re-audit the baseline pack with these rules',
                  file=sys.stderr)
            sys.exit(2)
    a.out.mkdir(parents=True, exist_ok=True)
    # a gate.json left by an earlier run must not sit next to this report as if it compared it
    (a.out / 'gate.json').unlink(missing_ok=True)
    (a.out / 'buildings.jsonl').write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rows), encoding='utf-8', newline='')
    (a.out / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=1) + '\n', encoding='utf-8', newline='')
    names = {'sunk': '墙脚被埋', 'street-above-base': '门前街面高于底面', 'floating': '墙底高于门前街面', 'tall-footing': '墙脚下延过深',
             'on-road': '压在车行道上', 'on-sidewalk': '压在人行道上'}
    md = [f'# 建筑落地审计（G 类）\n', f'世界包：`{report["world"]}` · {report["tiles"]} 块 · {report["buildings"]} 栋\n',
          f'地标投影排除 {report["excluded"]["landmarkParts"]} 个部件，使用 {report["landmarks"]} 个模型。\n',
          '| 子类 | 说明 | 栋数 |', '|---|---|---:|']
    md += [f'| `{s}` | {names[s]} | {report["counts"][s]} |' for s in SUBS]
    md.append(f'\n"包边"：楼在世界包最外圈的块上（缺一个相邻块）。开发包是裁出来的，裁剪线外的地面为 0 m，'
              f'这些楼的墙脚、地面数字不代表全城包。\n')
    for s in SUBS:
        md += [f'\n## {s} {names[s]}（前 20）\n', '| id | 块 | x | z | 底面 m | 被埋比例 | 墙脚最高 m | 街面中位 m | 重叠 m² | 严重度 | 冻结 | 视角 |',
               '|---|---|---:|---:|---:|---:|---:|---:|---|---:|---|---|']
        md[-2] = md[-2].replace('| 冻结 |', '| 冻结 | 包边 |')
        md[-1] = md[-1] + '---|'
        for f in [f for f in findings if f['sub'] == s][:20]:
            md.append(f'| {f["id"]} | {f["tile"]} | {f["x"]} | {f["z"]} | {f["y"]} | {f["buriedShare"]:.0%} | {f["footMax"]} | '
                      f'{f["frontMed"]} | {f["overlap"]} | {f["severity"]} | {"是" if f["frozen"] else ""} | '
                      f'{"是" if f["packEdge"] else ""} | [打开]({f["view"]}) |')
    (a.out / 'report.md').write_text('\n'.join(md) + '\n', encoding='utf-8', newline='')
    print(json.dumps(report['counts'], ensure_ascii=False), f'{len(rows)} buildings, {len(targets)} tiles → {a.out}')
    on_edge = Counter(f['sub'] for f in findings if f['packEdge'])
    if on_edge:
        print('on the pack edge:', json.dumps(dict(sorted(on_edge.items())), ensure_ascii=False))
    if baseline is not None:
        # a --tiles run only measured these tiles: baseline buildings elsewhere are neither compared nor resolved
        scope = {tile_name(c) for c in targets} if wanted is not None else None
        before = [f for f in baseline['findings'] if scope is None or any(t in scope for t, _ in f['parts'])]
        old = baseline['counts'] if scope is None else Counter(f['sub'] for f in before)
        worse = {s: (old.get(s, 0), report['counts'][s]) for s in SUBS if report['counts'][s] > old.get(s, 0)}
        for s, (before_n, after_n) in worse.items():
            print(f'regression {s}: {before_n} -> {after_n}')
        gate = membership(before, findings)
        (a.out / 'gate.json').write_text(json.dumps(gate, ensure_ascii=False, indent=1) + '\n', encoding='utf-8',
                                         newline='')
        for s in SUBS:
            g = gate[s]
            print(f'{s}: new {len(g["new"])}, resolved {g["resolved"]}, persistent {g["persistent"]}')
            for f in g['new'][:20]:
                print(f'  new {s}: {f["id"]} {f["tile"]} ({f["x"]}, {f["z"]}) {f["view"]}')
        entered = any(gate[s]['new'] for s in SUBS)
        sys.exit(1 if worse or entered else 0)


# A building keeps its identity when one of its parts leaves the group (a hidden or landmark-covered part) or when a
# --tiles run measured only some of its parts: findings that share a (tile, part) and whose centres lie within SHARE_M
# are the same building. A rebuild that renumbers parts still matches a building whose centre stayed within SAME_M in
# the same tile with its base within SAME_M too (a tower on a podium shares the podium's centre, not its base); the
# SHARE_M bound keeps a renumbered index that now names another building from matching.
SHARE_M = 60.0
SAME_M = 1.0


def _apart(a, b):
    return math.hypot(a['x'] - b['x'], a['z'] - b['z'])


def membership(before, after):
    """Per sub-category: findings of buildings not in it before, and how many left it or stayed."""
    gate = {}
    for s in SUBS:
        old = [f for f in before if f['sub'] == s]
        by_part, by_tile = {}, {}
        for i, f in enumerate(old):
            for part in f['parts']:
                by_part.setdefault(tuple(part), []).append(i)
            by_tile.setdefault(f['tile'], []).append(i)
        matched, new = set(), []
        for f in after:
            if f['sub'] != s:
                continue
            hits = {i for part in f['parts'] for i in by_part.get(tuple(part), ()) if _apart(old[i], f) <= SHARE_M}
            hits |= {i for i in by_tile.get(f['tile'], ()) if _apart(old[i], f) <= SAME_M
                     and abs(old[i].get('y', 0) - f.get('y', 0)) <= SAME_M}
            if hits:
                matched |= hits
            else:
                new.append(dict(id=f['id'], tile=f['tile'], parts=f['parts'], x=f['x'], z=f['z'], view=f['view']))
        gate[s] = dict(new=new, resolved=len(old) - len(matched), persistent=len(matched))
    return gate


if __name__ == '__main__':
    main()
