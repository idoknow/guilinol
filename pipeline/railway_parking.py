"""Keep parked vehicles out of the railway clearance (IDOK-843).

Runs on a finished world after railways are baked, so it can also be overlaid
on a published pack. A vehicle is removed when its footprint comes within 3 m
of the outer rail, or touches level-crossing paving, at the track's height.
Track in tunnels never blocks; track on bridges only blocks vehicles at deck
height, so cars parked on the road below a viaduct stay.
"""
import argparse
from collections import Counter
import gzip
import json
import math
from pathlib import Path
import struct

from shapely import LineString, Point, STRtree, box

BRIDGE, TUNNEL, LEVEL = 1, 2, 16
CLEAR_M = 3.0
HEIGHT_BAND_M = 4.0
CAR_RADIUS_M = 2.5
BIKE_RADIUS_M = 1.1
SLOTS = (-1.25, 0, 1.25)  # sidewalk e-bike row, see web/src/street-worker.ts


def compact(obj):
    return json.dumps(obj, separators=(',', ':')).encode()


def tile_data(path):
    data = gzip.decompress(path.read_bytes())
    vertices, indices, size = struct.unpack_from('<3I', data, 4)
    start = 24 + 16900 + 9*vertices + 4*indices
    return data, start, size, json.loads(data[start:start+size])


def write_tile(path, data, start, size, collision):
    packed = compact(collision)
    path.write_bytes(gzip.compress(data[:12]+struct.pack('<I', len(packed))+data[16:start]+packed+data[start+size:], mtime=0))


class Corridors:
    def __init__(self, sections, style):
        # sections: (x0, z0, y0, x1, z1, y1, flags) in world metres
        self.rows = [s for s in sections if not s[6] & TUNNEL]
        self.lines = [LineString([(a, b), (d, e)]) for a, b, _, d, e, _, _ in self.rows]
        self.tree = STRtree(self.lines)
        self.radius = style['gauge']/2 + style['headWidth'] + CLEAR_M
        self.paving = style['ballastHalfWidth']

    def blocked(self, x, z, footprint, y=None):
        point = Point(x, z)
        for i in self.tree.query(point, predicate='dwithin', distance=self.radius+footprint):
            x0, z0, y0, x1, z1, y1, flags = self.rows[i]
            line = self.lines[i]
            reach = self.radius if not flags & LEVEL else max(self.radius, self.paving)
            if line.distance(point) > reach+footprint:
                continue
            if y is None:
                if flags & BRIDGE:
                    continue
                return True
            t = line.project(point)/line.length if line.length else 0
            if abs(y-(y0+(y1-y0)*t)) <= HEIGHT_BAND_M:
                return True
        return False


def load_sections(root, manifest):
    sections = []
    for tile in manifest['chunks']:
        _, _, _, collision = tile_data(root/tile['file'])
        for ax, az, ay, bx, bz, by, _, flags, *_ in (collision[4] if len(collision) > 4 and collision[4] else []):
            sections.append((tile['x']+ax/100, tile['z']+az/100, ay/100, tile['x']+bx/100, tile['z']+bz/100, by/100, flags))
    return sections


def filter_world(root, manifest):
    style = json.loads(Path(__file__).with_name('railway-style.json').read_bytes())
    corridors = Corridors(load_sections(root, manifest), style)
    removed = Counter()
    if not corridors.rows:
        return dict(removed)

    def filter_rows(rows, kind, footprint):
        kept = [r for r in rows if not corridors.blocked(r[0], r[2], footprint, r[1])]
        removed[kind] += len(rows)-len(kept)
        return kept

    vehicles = root/manifest['vehicles']['file']
    data = json.loads(gzip.decompress(vehicles.read_bytes()))
    before = sum(removed.values())
    for key in ('bikes', 'bicycles', 'sharedBikes', 'cars'):
        if isinstance(data.get(key), list):
            data[key] = filter_rows(data[key], key, CAR_RADIUS_M if key == 'cars' else BIKE_RADIUS_M)
    if sum(removed.values()) != before:
        vehicles.write_bytes(gzip.compress(json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode(), mtime=0))
        manifest['vehicles']['bytes'] = vehicles.stat().st_size

    parking = root/'roads'/'parking'
    if (parking/'index.json').exists():
        index = json.loads((parking/'index.json').read_bytes())
        changed = False
        for cell in list(index):
            path = parking/f'{cell}.json.gz'
            rows = json.loads(gzip.decompress(path.read_bytes()))
            kept = filter_rows(rows, 'roadsideCars', CAR_RADIUS_M)
            if len(kept) != len(rows):
                index[cell] = len(kept)
                path.write_bytes(gzip.compress(compact(kept), mtime=0))
                changed = True
        if changed:
            (parking/'index.json').write_bytes(compact(index))

    # Sidewalk e-bike rows (street decor kind 3) carry a slot mask at index 5.
    near = STRtree([box(t['x'], t['z'], t['x']+256, t['z']+256) for t in manifest['chunks']])
    for i in sorted(set(near.query(corridors.lines, predicate='dwithin', distance=corridors.radius+BIKE_RADIUS_M+2)[1].tolist())):
        tile = manifest['chunks'][i]
        path = root/tile['file']
        data, start, size, collision = tile_data(path)
        streets = collision[1]
        modified = False
        for row in streets[9] if len(streets) > 9 and streets[9] else []:
            if row[0] != 3:
                continue
            old = row[5] if len(row) > 5 else 7
            mask, heading = old, -row[3]/100
            for slot, along in enumerate(SLOTS):
                if corridors.blocked(tile['x']+row[1]/10+along*math.cos(heading), tile['z']+row[2]/10-along*math.sin(heading), BIKE_RADIUS_M):
                    mask &= ~(1 << slot)
            if mask != old:
                removed['sidewalkBikes'] += bin(old).count('1')-bin(mask).count('1')
                while len(row) < 5:
                    row.append(0)
                row[5:] = [mask]
                modified = True
        if modified:
            write_tile(path, data, start, size, collision)
            tile['bytes'] = path.stat().st_size
    return dict(removed)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('world', type=Path)
    root = parser.parse_args().world
    path = root/'manifest.json'
    manifest = json.loads(path.read_bytes())
    print(json.dumps(filter_world(root, manifest)))
    path.write_bytes(compact(manifest)+b'\n')
