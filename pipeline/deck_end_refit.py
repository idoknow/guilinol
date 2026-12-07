"""Land every procedural deck end on the walking surface it meets (IDOK-1171).

Fix step for pipeline/fixes/zz-deck-end-refit.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zz-deck-end-refit

`road_grading.finalize_bridges` snaps deck ends to the road control surface while the world is built, but
later steps move the surfaces a deck lands on (sidewalk tops, graded ground, block lifts, the frozen core
that never ran it), and the deck repair (collision element 8) extends abutments onto banks at their own
height. The connectivity audit (scripts/audit-connectivity.mjs, category E) counts ~900 deck ends that
stand above or below the road, sidewalk or ground beyond them.

This step works on the published pack only, so it needs no raw OSM and reaches the frozen core too:

1. Every deck triangle of every tile (GL04 section 10 plus the collision element 8 repair triangles) is
   welded on exact centimetre positions, across tile borders, into connected decks.
2. A deck's open edges that face along its principal axis are its ends (the audit's rule). Ends over water,
   ends another deck continues and ends on a tile border are left alone.
3. Beyond each end sample the walking surface: a drawn road (+3.5 cm) or sidewalk (+18.5 cm) over
   max(road control, drawn ground) when one covers the point (at a kerb the one nearer the deck), otherwise the
   drawn ground on the client's mesh.
4. The end-edge vertices get the least-squares shift that makes the end edges meet the sampled landings; the
   shift fades linearly to zero inward over a ramp of at least `minRamp` m and at most `maxSlope` grade and is
   interpolated across the deck's width. Three passes re-measure, so ramps of neighbouring ends settle. The
   correction is a function of position and deck only, so the copies of a vertex on both sides of a tile
   border stay together. Over water the deck is never lowered below `waterClear` above the surface.

Ends whose step exceeds `maxStep` are reported, not changed: they are deliberate grade separations
(footbridges over rails, ramps the deck does not reach) and need stairs or structure instead.
Idempotent: a second run finds every refitted end within `minStep` and changes nothing.
"""
import json
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from shapely import STRtree, intersects_xy
from shapely.geometry import Polygon

import tile_json
from block_lifts import CELLS, CHUNK, DRY, GRID, patch_bytes
from road_grading import eval_bspline_grid
from road_terrain_grade import lattice, triangles_at

FIELD = CELLS*CELLS*2
REPAIR = 8         # collision element with [added triangles (cm), thin]
YANGQIAO = 9       # tiles whose deck the client replaces with element 9 (landmark-graded)
LIFT = {0: 0.035, 1: 0.185}   # drawn road / sidewalk top above the street level
ADDITIONS = (0, 20, 21, 25, 26)   # street lists that draw road / sidewalk polygons
DEFAULTS = {
    'endsAbove': 0.02,   # m above the walking surface at a landing
    'minStep': 0.08,     # m; smaller steps are left alone (audit threshold 0.1)
    'maxStep': 2.5,      # m; larger steps are grade separations, reported only
    'maxSlope': 0.08,    # ramp grade the correction may introduce
    'minRamp': 4.0,      # m
    'waterClear': 2.0,   # m above water a lowered deck keeps
    'beyond': 0.3,       # m outside the end where the landing is sampled (the audit's distance)
    'passes': 3,         # re-measure and refit; skewed ends and shared ramps converge in two or three
}


def _origin(name):
    i, j = map(int, name.split('_'))
    return i*CHUNK - 26880, j*CHUNK - 9984


class Tile:
    """Deck, repair triangles, ground and street outlines of one tile."""

    def __init__(self, path, entry):
        self.path, self.entry, self.name = path, entry, path.stem
        self.x, self.z = entry['x'], entry['z']
        assert (self.x, self.z) == _origin(self.name), path
        data, start, size, collision = tile_json.read(path)
        self.data, self.start, self.size, self.collision = bytearray(data), start, size, collision
        _, _, _, image, decks = struct.unpack_from('<5I', data, 4)
        self.deck_at = start + size + image
        self.deck = np.frombuffer(data, '<i2', decks*9, self.deck_at).reshape(-1, 3, 3).astype(np.int64)
        repair = collision[REPAIR] if len(collision) > REPAIR and collision[REPAIR] else [[], []]
        self.repair = np.asarray(repair[0], dtype=np.int64).reshape(-1, 3, 3)
        self.water = np.frombuffer(data, '<i2', CELLS*CELLS, 24 + FIELD).reshape(CELLS, CELLS)
        tail = self.deck_at + 18*decks
        # drawn ground: the underlay when the tile carries one, else section 3, on world.ts detail()'s mesh
        self.drawn = np.frombuffer(data, '<i2', CELLS*CELLS, tail if len(data) == tail + FIELD else 24)
        self.wet = self.water != DRY
        self.step = 4 if self.wet.any() else 8
        self.wet_edges = tuple(bool(line.any()) for line in
                               (self.wet[:, 0], self.wet[:, 64], self.wet[0, :], self.wet[64, :]))
        idx, w = lattice(self)
        self.mesh_y = (self.drawn.astype(np.float64)[idx]*w).sum(1)/10
        streets = collision[1]
        self.ctrl = (np.asarray(streets[5][1], dtype=np.float64).reshape(35, 35) + streets[5][0])/1000 \
            if len(streets) > 5 and streets[5] else None
        self._paths = None

    def paths(self):
        """(lift, polygons STRtree) of drawn road and sidewalk outlines in world metres."""
        if self._paths is None:
            shapes, lifts = [], []
            streets = self.collision[1]
            for slot in ADDITIONS:
                for item in (streets[slot] if len(streets) > slot and streets[slot] else []):
                    if not item or item[0] not in LIFT or len(item) < 2 or len(item[1]) < 6:
                        continue
                    rings = [np.array(r, dtype=np.float64).reshape(-1, 2)/100 + [self.x, self.z]
                             for r in item[1:] if len(r) >= 6]
                    poly = Polygon(rings[0], rings[1:]).buffer(0)
                    if not poly.is_empty:
                        shapes.append(poly)
                        lifts.append(LIFT[item[0]])
            self._paths = (np.array(lifts), STRtree(shapes) if shapes else None, shapes)
        return self._paths

    def ground(self, x, z):
        """Drawn ground (m) on the client's mesh and the water surface of the nearest cell (None when dry)."""
        lx, lz = min(max(x - self.x, 0.0), 256.0), min(max(z - self.z, 0.0), 256.0)
        ids, bary = triangles_at(self.step, np.array([lx]), np.array([lz]))
        g = float((self.mesh_y[ids[0]]*bary[0]).sum())
        near = self.water[int(round(lz/GRID)), int(round(lx/GRID))]
        return g, None if near == DRY else near/10

    def surface(self, x, z, near):
        """Walking surface at a point closest to height `near`: a drawn road or sidewalk top where one covers the
        point (a kerb offers both), otherwise the ground; None over water."""
        g, water = self.ground(x, z)
        lifts, tree, shapes = self.paths()
        found = set()
        if tree is not None:
            for k in tree.query(_pt(x, z)):
                if intersects_xy(shapes[k], x, z):
                    found.add(float(lifts[k]))
        if found and self.ctrl is not None:
            street = max(float(eval_bspline_grid(self.ctrl, 0, 0, np.array([x - self.x]),
                                                 np.array([z - self.z]))[0]), g)
            return min((street + lift for lift in found), key=lambda top: abs(top - near))
        if water is not None and water > g - 0.05:
            return None
        return g


def _pt(x, z):
    from shapely import points
    return points(x, z)


class Decks:
    """All deck triangles of the world, welded."""

    def __init__(self, tiles):
        self.tiles = tiles
        parts, owner = [], []
        for ti, tile in enumerate(tiles):
            for kind, tri in ((0, tile.deck), (1, tile.repair)):
                if not len(tri):
                    continue
                w = tri.copy()
                w[:, :, 0] += tile.x*100
                w[:, :, 2] += tile.z*100
                parts.append(w)
                owner.append(np.column_stack([np.full(len(w), ti), np.full(len(w), kind), np.arange(len(w))]))
        self.tri = np.concatenate(parts)                 # world cm, [n, 3, 3]
        self.owner = np.concatenate(owner)               # tile index, 0 deck / 1 repair, row
        keys, inverse = np.unique(self.tri.reshape(-1, 3), axis=0, return_inverse=True)
        self.vert = keys.astype(np.float64)/100          # world m
        self.vid = inverse.reshape(-1, 3)
        n = len(self.vert)
        a = np.concatenate([self.vid[:, 0], self.vid[:, 1]])
        b = np.concatenate([self.vid[:, 1], self.vid[:, 2]])
        _, self.comp = connected_components(coo_matrix((np.ones(len(a)), (a, b)), shape=(n, n)), directed=False)
        self.tri_comp = self.comp[self.vid[:, 0]]
        # spatial hash of triangles (8 m cells) for "another deck continues here"
        self.cells = defaultdict(list)
        xz = self.vert[self.vid][:, :, [0, 2]]
        lo, hi = np.floor(xz.min(axis=1)/8).astype(int), np.floor(xz.max(axis=1)/8).astype(int)
        for t in range(len(self.vid)):
            for cx in range(lo[t, 0], hi[t, 0] + 1):
                for cz in range(lo[t, 1], hi[t, 1] + 1):
                    self.cells[(cx, cz)].append(t)

    def heights_at(self, x, z):
        """(deck y, component) of every deck triangle covering a point."""
        out = []
        for t in self.cells.get((int(np.floor(x/8)), int(np.floor(z/8))), ()):
            p = self.vert[self.vid[t]]
            (ax, ay, az), (bx, by, bz), (cx, cy, cz) = p
            d = (bz - cz)*(ax - cx) + (cx - bx)*(az - cz)
            if abs(d) < 1e-9:
                continue
            l1 = ((bz - cz)*(x - cx) + (cx - bx)*(z - cz))/d
            l2 = ((cz - az)*(x - cx) + (ax - cx)*(z - cz))/d
            l3 = 1 - l1 - l2
            if min(l1, l2, l3) >= -1e-6:
                out.append((l1*ay + l2*by + l3*cy, self.tri_comp[t]))
        return out


def _tile_of(tiles_at, x, z):
    return tiles_at.get((int(np.floor(x/CHUNK))*CHUNK, int(np.floor(z/CHUNK))*CHUNK))


def find_ends(decks, tiles_at, p):
    """Deck ends with their sampled steps: list of dict(comp, centre, normal, along, us, steps)."""
    vid, vert = decks.vid, decks.vert
    edges = np.concatenate([vid[:, [0, 1]], vid[:, [1, 2]], vid[:, [2, 0]]])
    third = np.concatenate([vid[:, 2], vid[:, 0], vid[:, 1]])
    key = np.sort(edges, axis=1)
    _, first, count = np.unique(key, axis=0, return_index=True, return_counts=True)
    open_edges = first[count == 1]
    # principal axis per component
    axis = {}
    for c in np.unique(decks.comp):
        pts = vert[decks.comp == c][:, [0, 2]]
        if len(pts) < 3:
            continue
        cov = np.cov((pts - pts.mean(axis=0)).T)
        w, v = np.linalg.eigh(cov)
        span = np.ptp(pts @ v[:, 1])
        axis[c] = (v[:, 1], span)
    samples = defaultdict(list)   # comp -> [(x, z, y, nx, nz, step or None)]
    for e in open_edges:
        a, b = edges[e]
        c = decks.comp[a]
        if c not in axis:
            continue
        (ax_, ay, az), (bx, by, bz) = vert[a], vert[b]
        if (ax_ % CHUNK == 0 and bx % CHUNK == 0 and ax_ == bx) or (az % CHUNK == 0 and bz % CHUNK == 0 and az == bz):
            continue   # tile border: the next tile's deck carries on
        length = np.hypot(bx - ax_, bz - az)
        if length < 0.3:
            continue
        nx, nz = (bz - az)/length, -(bx - ax_)/length
        cx_, _, cz_ = vert[third[e]]
        if (cx_ - (ax_ + bx)/2)*nx + (cz_ - (az + bz)/2)*nz > 0:
            nx, nz = -nx, -nz
        if abs(nx*axis[c][0][0] + nz*axis[c][0][1]) < 0.7:
            continue   # a side, not an end
        n = max(1, int(round(length/0.5)))
        for s in range(n):
            f = (s + 0.5)/n
            x, z, y = ax_ + (bx - ax_)*f, az + (bz - az)*f, ay + (by - ay)*f
            ox, oz = x + nx*p['beyond'], z + nz*p['beyond']
            tile = _tile_of(tiles_at, ox, oz)
            step = None
            if tile is not None and not any(abs(h - y) <= 0.35 for h, _ in decks.heights_at(ox, oz)):
                land = tile.surface(ox, oz, y - p['endsAbove'])
                if land is not None:
                    step = land + p['endsAbove'] - y
            samples[c].append((x, z, y, nx, nz, step, a, b, f))
    ends = []
    for c, pts in samples.items():
        arr = np.array([q[:5] for q in pts])
        # group the samples of one component into ends: same facing, within 1.5 m of each other
        n = len(arr)
        if not n:
            continue
        d = np.hypot(arr[:, None, 0] - arr[None, :, 0], arr[:, None, 1] - arr[None, :, 1])
        facing = arr[:, None, 3]*arr[None, :, 3] + arr[:, None, 4]*arr[None, :, 4]
        _, group = connected_components(coo_matrix((d <= 1.5) & (facing > 0.5)), directed=False)
        for g in np.unique(group):
            idx = np.nonzero(group == g)[0]
            if len(idx) < 2:
                continue
            steps = [pts[i][5] for i in idx]
            valid = [i for i, s in zip(idx, steps) if s is not None]
            if len(valid) < max(2, len(idx)//2):
                continue
            normal = arr[idx, 3:5].mean(axis=0)
            normal /= np.linalg.norm(normal)
            along = np.array([-normal[1], normal[0]])
            centre = arr[idx, 0:2].mean(axis=0)
            us = (arr[valid, 0:2] - centre) @ along
            order = np.argsort(us)
            ends.append(dict(comp=c, centre=centre, normal=normal, along=along,
                             us=us[order], steps=np.array([pts[i][5] for i in valid])[order],
                             at=arr[valid][order][:, [0, 1]], normals=arr[valid][order][:, 3:5],
                             edges=[pts[i][6:9] for i in np.asarray(valid)[order]],
                             y=float(arr[idx, 2].mean()), span=axis[c][1]))
    return ends


def refit(world, p):
    world = Path(world)
    manifest = json.loads((world/'manifest.json').read_text())
    tiles = []
    for entry in manifest['chunks']:
        path = world/entry['file']
        tile = Tile(path, entry)
        if len(tile.deck) or len(tile.repair):
            tiles.append(tile)
    # ground/street lookups for landings need every tile, not just deck tiles
    tiles_at = {(t.x, t.z): t for t in tiles}
    lazy = {(e['x'], e['z']): e for e in manifest['chunks']}

    class Lookup(dict):
        def get(self, key, default=None):
            if key not in self and key in lazy:
                self[key] = Tile(world/lazy[key]['file'], lazy[key])
            return dict.get(self, key, default)
    tiles_at = Lookup(tiles_at)
    decks = Decks(tiles)
    skip = {decks.comp[v] for t, tile in enumerate(tiles)
            if len(tile.collision) > YANGQIAO and tile.collision[YANGQIAO]
            for v in decks.vid[decks.owner[:, 0] == t].ravel()}
    original = decks.vert[:, 1].copy()
    report = dict(passes=[], large=[], skipped=0)
    for k in range(p['passes']):
        ends = find_ends(decks, tiles_at, p)
        delta = np.zeros(len(decks.vert))
        fixed, small, large = 0, 0, []
        for end in ends:
            if end['comp'] in skip:
                continue
            worst = float(np.max(np.abs(end['steps'])))
            if worst < p['minStep']:
                small += 1
                continue
            if worst > p['maxStep']:
                large.append(dict(x=round(float(end['centre'][0]), 1), z=round(float(end['centre'][1]), 1),
                                  y=round(end['y'], 2), step=round(float(np.median(end['steps'])), 2)))
                continue
            ramp = min(max(worst/p['maxSlope'], p['minRamp']), max(end['span']*0.45, 1.0))
            # least squares: the end-edge vertices move so the edges between them meet the sampled landings
            ids = sorted({v for a, b, _ in end['edges'] for v in (a, b)})
            col = {v: n for n, v in enumerate(ids)}
            A = np.zeros((len(end['edges']), len(ids)))
            for r, (a, b, f) in enumerate(end['edges']):
                A[r, col[a]] += 1 - f
                A[r, col[b]] += f
            shift = np.linalg.lstsq(A, end['steps'], rcond=None)[0]
            members = np.nonzero(decks.comp == end['comp'])[0]
            xz = decks.vert[members][:, [0, 2]]
            anchors = decks.vert[ids][:, [0, 2]]
            # the ramp runs inward from the end line; across the deck the fitted end shifts are interpolated
            lat_a = (anchors - end['centre']) @ end['along']
            order = np.argsort(lat_a)
            lat = (xz - end['centre']) @ end['along']
            dist = np.hypot(xz[:, None, 0] - anchors[None, :, 0], xz[:, None, 1] - anchors[None, :, 1])
            near = dist.argmin(axis=1)
            inward = -((xz - anchors[near]) @ end['normal'])
            half = max(abs(lat_a.min()), abs(lat_a.max())) + 1.0
            w = np.clip(1 - np.maximum(inward, 0)/ramp, 0, 1)*(inward > -0.6)*(np.abs(lat) <= half)
            w[np.isin(members, ids)] = 1.0
            amount = np.interp(lat, lat_a[order], shift[order])
            amount[np.isin(members, ids)] = shift[[col[v] for v in members[np.isin(members, ids)]]]
            delta[members] += w*amount
            fixed += 1
        report['passes'].append(dict(ends=len(ends), fixed=fixed, small=small, large=len(large)))
        if len(report['passes']) == 1:
            report['large'] = large
        if not fixed:
            break
        decks.vert[:, 1] += delta
    delta = decks.vert[:, 1] - original
    decks.vert[:, 1] = original
    # water clearance for lowered vertices
    new = decks.vert[:, 1] + delta
    for i in np.nonzero(delta < 0)[0]:
        x, _, z = decks.vert[i]
        tile = _tile_of(tiles_at, x, z)
        if tile is None:
            continue
        _, water = tile.ground(x, z)
        if water is not None:
            new[i] = max(new[i], min(decks.vert[i, 1], water + p['waterClear']))
    moved = np.nonzero(np.abs(np.round(new*100) - np.round(decks.vert[:, 1]*100)) >= 1)[0]
    if not len(moved):
        return report, []
    ycm = np.round(new*100).astype(np.int64)
    changed = set()
    for t, tile in enumerate(tiles):
        rows = decks.owner[:, 0] == t
        if not rows.any():
            continue
        tri_ids = np.nonzero(rows)[0]
        new_y = ycm[decks.vid[tri_ids]]
        kinds, idx = decks.owner[tri_ids, 1], decks.owner[tri_ids, 2]
        dk, rp = kinds == 0, kinds == 1
        deck = tile.deck.copy()
        deck[idx[dk], :, 1] = new_y[dk]
        repair = tile.repair.copy()
        repair[idx[rp], :, 1] = new_y[rp]
        if np.array_equal(deck, tile.deck) and np.array_equal(repair, tile.repair):
            continue
        if deck.min() < -32768 or deck.max() > 32767:
            raise SystemExit(f'{tile.name}: deck outside the int16 cm range')
        tile.data[tile.deck_at:tile.deck_at + deck.size*2] = deck.astype('<i2').tobytes()
        collision = tile.collision
        if len(repair):
            collision = list(collision)
            collision[REPAIR] = [repair.reshape(-1).tolist(), collision[REPAIR][1]]
        tile_json.write(tile.path, bytes(tile.data), tile.start, tile.size, collision)
        tile.entry['bytes'] = tile.path.stat().st_size
        changed.add(tile.name)
    report['vertices'] = int(len(moved))
    return report, sorted(changed)


def apply(world, fix):
    """Fix step for fixes/zz-deck-end-refit.json (see pipeline/fixes.py)."""
    world = Path(world)
    p = {**DEFAULTS, **fix.get('params', {})}
    manifest = json.loads((world/'manifest.json').read_text())
    before = {chunk['file']: chunk['bytes'] for chunk in manifest['chunks']}
    report, changed = refit(world, p)
    after = json.loads((world/'manifest.json').read_text())
    sizes = {name + '.glc': (world/(name + '.glc')).stat().st_size for name in changed}
    for chunk in after['chunks']:
        if chunk['file'] in sizes:
            chunk['bytes'] = sizes[chunk['file']]
    patch_bytes(world, after, before)
    print(json.dumps({k: v for k, v in report.items() if k != 'large'}))
    for item in report['large'][:40]:
        print('  left (grade separation):', item)
    first = report['passes'][0]
    return (f'{first["fixed"]} of {first["ends"]} deck ends refitted in {len(changed)} tiles, '
            f'{len(report["large"])} steps over {p["maxStep"]} m left')


def main():
    import argparse
    from fixes import load
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    print(apply(parser.parse_args().world, load("zz-deck-end-refit")))


if __name__ == '__main__':
    main()
