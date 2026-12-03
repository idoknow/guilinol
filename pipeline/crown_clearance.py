"""Check transformed near-LOD foliage against a lane at its own height."""
from functools import lru_cache
import json
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation
from shapely import STRtree, points, intersects_xy

from trees import build_lod_arrays


@lru_cache(maxsize=64)
def crown_vertices(kind, seed_variant):
    spec = json.loads(Path(__file__).with_name('tree-specs.json').read_bytes())['species'][kind]
    foliage = [part for part in spec['near'] if part['op'] not in ('tube', 'bundles')]
    vertices = build_lod_arrays(dict(spec, near=foliage), 'near', seed_variant)[0]
    return np.unique(vertices, axis=0)


def low_crowns(records, lanes, support_at):
    if not lanes:
        return set()
    index = STRtree(lanes)
    indices, surfaces = index.query(points(records[:, :2]), predicate='dwithin', distance=1800)
    nearby = {}
    for tree, surface in zip(indices, surfaces):
        nearby.setdefault(tree, []).append(surface)
    hits = set()
    for tree, candidates in nearby.items():
        record = records[tree]
        kind, scale, yaw, seed, normal_x, normal_z = record.view('u1')[6:12].tolist()
        if kind == 5:
            continue
        position = crown_vertices(kind, seed % 3) * (scale / 100)
        angle = yaw * np.pi / 128
        position = Rotation.from_rotvec([0, angle, 0]).apply(position)
        nx, nz = (np.array([normal_x, normal_z], dtype='u1').view('i1')/127)
        tilt = np.hypot(nx, nz)
        if tilt:
            rotation = min(.14, np.arcsin(min(1, tilt))) * np.array([nz, 0, -nx]) / tilt
            position = Rotation.from_rotvec(rotation).apply(position)
        x = position[:, 0] + record[0]/100
        z = position[:, 2] + record[1]/100
        for candidate in candidates:
            face = lanes[candidate]
            inside = intersects_xy(face, x*100, z*100)
            if inside.any():
                height = record[2].view('<i2')/10 + position[inside, 1] - support_at(x[inside], z[inside])
                if ((height >= 0) & (height < 3)).any():
                    hits.add(tree)
                    break
    return hits


def terrain_support(raw, streets):
    """Road-surface height (m) at tile-local metres, matching audit_paved_trunks' support level."""
    import numpy as np
    from road_grading import eval_bspline_grid
    ground = np.frombuffer(raw, '<i2', 65**2, 24).reshape(65, 65)

    def support_at(east, south):
        east, south = np.clip(np.asarray(east, float), 0, 255.999), np.clip(np.asarray(south, float), 0, 255.999)
        grid_x, grid_z = east/4, south/4
        col, row = np.minimum(grid_x.astype(int), 63), np.minimum(grid_z.astype(int), 63)
        fx, fz = grid_x-col, grid_z-row
        nw, ne, sw, se = ground[row, col], ground[row, col+1], ground[row+1, col], ground[row+1, col+1]
        level = np.where(fx+fz <= 1, nw+(ne-nw)*fx+(sw-nw)*fz, se+(sw-se)*(1-fx)+(ne-se)*(1-fz))/10
        if len(streets) > 5 and streets[5]:
            base, deltas = streets[5]
            level = np.maximum(level, eval_bspline_grid((base+np.asarray(deltas)).reshape(35, 35)/1000, 0, 0, east, south))
        return level
    return support_at


def review(world):
    """Count trees whose near-LOD crown hangs below 3 m over an at-grade carriageway face."""
    import gzip
    import struct
    import numpy as np
    from shapely import Polygon, make_valid
    manifest = json.loads((world/'manifest.json').read_bytes())
    found = {}
    for tile in manifest['chunks']:
        file = world/tile['file']
        records = np.frombuffer(gzip.decompress(file.with_suffix('.trees').read_bytes()), '<u2').reshape(-1, 6)
        if not len(records):
            continue
        raw = gzip.decompress(file.read_bytes())
        vertices, indices, size = struct.unpack_from('<3I', raw, 4)
        start = 24+16900+9*vertices+4*indices
        streets = json.loads(raw[start:start+size])[1]
        faces = streets[0][:streets[11][0]] if len(streets) > 11 and streets[11] else streets[0]
        if len(streets) > 19 and streets[19]:
            faces = [*faces, *streets[19]]
        lanes = [make_valid(Polygon(shell, holes)) for kind, shell, *holes in faces if kind in (0, 5)]
        hits = low_crowns(records, lanes, terrain_support(raw, streets))
        if hits:
            found[f"{tile['x']},{tile['z']}"] = sorted(int(i) for i in hits)
    return found


if __name__ == '__main__':
    import sys
    result = review(Path(sys.argv[1]))
    print(json.dumps(dict(tiles=len(result), trees=sum(map(len, result.values())), sample=dict(list(result.items())[:10]))))
