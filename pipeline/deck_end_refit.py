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
2. The ends and their landings come from the audit itself (`scripts/audit-connectivity.mjs --ends`, IDOK-1202):
   every open deck edge that faces along the bridge's local axis, sampled every 0.5 m, with every walkable height
   (drawn road, sidewalk, platform, another deck, ground) 0.3 m beyond. Estimating those heights in Python missed
   station and platform levels by metres and found different ends than the audit (whole-bridge axis), so 114 ends
   of 0.3–2.5 m were never landed.
3. A sample lands on the walkable height nearest the deck; ends over water are left alone.
4. The end-edge vertices get the least-squares shift that makes the end edges meet the sampled landings; the
   shift fades linearly to zero inward over a ramp of at least `minRamp` m and at most `maxSlope` grade and is
   interpolated across the deck's width. Three passes re-measure, so ramps of neighbouring ends settle. The
   correction is a function of position and deck only, so the copies of a vertex on both sides of a tile
   border stay together. Over water the deck is never lowered below `waterClear` above the surface; within
   `bankReach` of water it keeps `bankClear` above the water, unless the vertex is over dry ground: then it may
   come down onto that ground (never below the water when the ground is higher, and when the ground is lower, not
   below `bankBelow` under the water).

`params` (all optional, units and defaults in `DEFAULTS` below, stair keys from deck_stairs.DEFAULTS) override the
defaults; `check(fix)` rejects unknown keys, non-boolean switches and numbers that are not finite and >= 0.

Ends whose step exceeds `maxStep` are reported, not changed: they are deliberate grade separations
(footbridges over rails, ramps the deck does not reach) and need stairs or structure instead.
Idempotent: a second run finds every refitted end within `minStep` and changes nothing.
"""
import json
import math
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

import tile_json
from deck_stairs import DEFAULTS as STAIRS
from block_lifts import CELLS, CHUNK, DRY, GRID, patch_bytes
from road_terrain_grade import drawn_edges, lattice, mesh_step, triangles_at

FIELD = CELLS*CELLS*2
REPAIR = 8         # collision element with [added triangles (cm), thin]
YANGQIAO = 9       # tiles whose deck the client replaces with element 9 (landmark-graded)
DEFAULTS = {
    'endsAbove': 0.02,   # m above the walking surface at a landing
    'minStep': 0.08,     # m; smaller steps are left alone (audit threshold 0.1)
    'maxStep': 2.5,      # m; larger steps are grade separations, reported only
    'maxSlope': 0.08,    # ramp grade the correction may introduce
    'minRamp': 4.0,      # m
    'waterClear': 2.0,   # m above water a lowered deck keeps
    'bankClear': 0.3,    # m above water within `bankReach` a lowered deck keeps
    'bankReach': 3.0,    # m (8 m held pond-side ends 0.5-0.8 m above dry landings, IDOK-1204)
    'bankBelow': 1.0,    # m; on dry ground beside water a deck may come down to the ground, but where that ground
                         # is lower than the water no further than this below the water surface
    'splitEvery': 1.0,   # m; end edges get vertices this often so an end can follow its landing
    'streetReach': 0.6,  # m; a street, sidewalk or deck this close to the deck is the landing even if the ground is nearer
    'sideStep': 0.5,     # m; a side edge lands only on a street at most this far from it (a deck lying on the road)
    **STAIRS,
    'risers': True,
    'riserMax': 0.4,     # m; taller faces between treads on one plan edge are not a stair's risers
    'passes': 6,         # re-measure and refit; skewed ends and shared ramps converge in up to six
}


def check(fix):
    """Validate `params` beyond fixes.py's generic schema: known keys, booleans for switches, finite numbers >= 0."""
    from fixes import FixError

    params = fix.get('params', {})
    if not isinstance(params, dict):
        raise FixError(f'fixes/{fix["fix"]}.json: params must be an object')
    for key, value in params.items():
        where = f'fixes/{fix["fix"]}.json params.{key}'
        if key not in DEFAULTS:
            raise FixError(f'{where}: unknown parameter')
        if isinstance(DEFAULTS[key], bool):
            if not isinstance(value, bool):
                raise FixError(f'{where}: must be true or false')
        elif (isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value)
              or value < 0):
            raise FixError(f'{where}: must be a finite number >= 0')


def _origin(name):
    i, j = map(int, name.split('_'))
    return i*CHUNK - 26880, j*CHUNK - 9984


class Tile:
    """Deck, repair triangles and ground of one tile."""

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
        self.published = len(self.deck), len(self.repair)
        # thin / asphalt section-10 faces (collision 2, 3) and thin repair faces, kept in step when triangles are added
        self.members = {0: [set(collision[s]) if len(collision) > s and collision[s] else set() for s in (2, 3)],
                        1: [set(repair[1])]}
        self.water = np.frombuffer(data, '<i2', CELLS*CELLS, 24 + FIELD).reshape(CELLS, CELLS)
        tail = self.deck_at + 18*decks
        # drawn ground: the underlay when the tile carries one, else section 3, on world.ts detail()'s mesh
        self.drawn = np.frombuffer(data, '<i2', CELLS*CELLS, tail if len(data) == tail + FIELD else 24)
        self.wet = self.water != DRY
        self.step = mesh_step(entry, self.wet)
        self.wet_edges = drawn_edges(entry, self.wet)
        idx, w = lattice(self)
        self.mesh_y = (self.drawn.astype(np.float64)[idx]*w).sum(1)/10

    def ground(self, x, z):
        """Drawn ground (m) on the client's mesh and the water surface of the nearest cell (None when dry)."""
        lx, lz = min(max(x - self.x, 0.0), 256.0), min(max(z - self.z, 0.0), 256.0)
        ids, bary = triangles_at(self.step, np.array([lx]), np.array([lz]))
        g = float((self.mesh_y[ids[0]]*bary[0]).sum())
        near = self.water[int(round(lz/GRID)), int(round(lx/GRID))]
        return g, None if near == DRY else near/10

    def water_near(self, x, z, reach=8.0):
        """Highest water surface (m) of the cells within `reach` m, None when all are dry."""
        lx, lz = x - self.x, z - self.z
        i0, i1 = max(int(np.floor((lz - reach)/GRID)), 0), min(int(np.ceil((lz + reach)/GRID)), CELLS - 1)
        j0, j1 = max(int(np.floor((lx - reach)/GRID)), 0), min(int(np.ceil((lx + reach)/GRID)), CELLS - 1)
        cells = self.water[i0:i1 + 1, j0:j1 + 1]
        wet = cells[cells != DRY]
        return float(wet.max())/10 if len(wet) else None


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
        self.index = {tuple(k): i for i, k in enumerate(keys.tolist())}   # packed cm position -> vertex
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


def end_samples(world, tiles, p):
    """Every deck end sample category E of the connectivity audit measures, from the audit itself (client street
    geometry, so station and platform levels are the drawn ones): {tile name: rows}, see scripts/audit-connectivity.mjs
    `--ends`."""
    from edge_structures import run_audit
    return run_audit(world, '--ends', {'jobs': p.get('jobs'), 'tiles': sorted(t.name for t in tiles)})


def find_ends(decks, rows, p):
    """Deck ends with their steps: list of dict(comp, centre, normal, along, us, steps, edges, y, span).

    `rows` are the audit's end samples; the landing of a sample is the walkable height beyond it nearest the deck
    (the audit's rule), re-chosen each pass as the deck moves."""
    vid, vert = decks.vid, decks.vert
    index = decks.index
    span = {}
    for c in np.unique(decks.comp):
        pts = vert[decks.comp == c][:, [0, 2]]
        if len(pts) < 3:
            continue
        _, v = np.linalg.eigh(np.cov((pts - pts.mean(axis=0)).T))
        span[c] = np.ptp(pts @ v[:, 1])
    samples = defaultdict(list)   # (comp, side) -> [(x, z, y, nx, nz, step or None, a, b, f, row key)]
    for name, tile_rows in rows.items():
        ox, oz = (v*100 for v in _origin(name))
        for ax_, ay, az, bx, by, bz, f, nx, nz, water, lands, *rest in tile_rows:
            side = bool(rest and rest[0])
            a, b = index.get((ax_ + ox, ay, az + oz)), index.get((bx + ox, by, bz + oz))
            key = (name, (ax_, ay, az), (bx, by, bz))
            if a is None or b is None or decks.comp[a] not in span:
                continue
            c = decks.comp[a]
            x, z = (vert[a, [0, 2]]*(1 - f) + vert[b, [0, 2]]*f)
            y = vert[a, 1]*(1 - f) + vert[b, 1]*f
            step = None
            if lands:
                # the ground is listed last; a street, sidewalk or deck near the deck wins over a nearer ground (the
                # street's welded skirt would otherwise lie over an end lowered onto the ground beside it)
                street = [h for h in lands[:-1] if abs(h - y) <= p['streetReach']]
                land = min(street or lands, key=lambda h: abs(h - y))
                # a side only comes down onto a street it hovers over: raising one tilts the deck and lifts its ends
                if side and (not street or not 0 < y - land - p['endsAbove'] <= p['sideStep']):
                    land = None
                if land is not None and (water is None or water <= land - 0.05):
                    step = land + p['endsAbove'] - y
            if side and step is None:
                continue
            samples[(c, side)].append((x, z, y, nx, nz, step, a, b, f, key))
    ends = []
    for (c, side), pts in samples.items():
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
                             keys={pts[i][9] for i in idx},
                             y=float(arr[idx, 2].mean()), span=span[c], side=side))
    return ends


def split_ends(tiles, rows, ends, p):
    """Give long end edges vertices every `splitEvery` m, so an end can follow a landing that is not straight (a
    kerb, a cambered road beside its sidewalks, a bank sloping into a pond).

    An end edge is open, so only its own triangle is cut: the triangle becomes a fan over the new vertices, the
    first piece keeps its slot and the others are appended to the same list (section 10 or element 8), copying its
    thin / asphalt membership (collision elements 2 and 3 for section 10, element 8's thin list for repairs). The
    new vertices lie on the old edge, so nothing moves until the refit. The audit rows are rewritten onto the
    pieces. Returns the number of edges split."""
    want = set()
    for end in ends:
        if end['side']:
            continue   # new vertices on a side edge make new edges, some of them ends
        keep = np.abs(end['steps']) <= p['maxStep']
        if keep.sum() >= max(2, (len(keep) + 1)//2) and np.max(np.abs(end['steps'][keep])) >= p['minStep']:
            want.update(end['keys'])
    by_name = {t.name: t for t in tiles}
    split = 0
    for name, tile_rows in rows.items():
        tile = by_name.get(name)
        if tile is None or (len(tile.collision) > YANGQIAO and tile.collision[YANGQIAO]):
            continue
        cuts = {}
        for r in tile_rows:
            a, b = tuple(r[0:3]), tuple(r[3:6])
            if (name, a, b) in want and (a, b) not in cuts:
                n = int(np.ceil(np.hypot(b[0] - a[0], b[2] - a[2])/100/p['splitEvery']))
                if n >= 2:
                    cuts[(a, b)] = n
        if not cuts:
            continue
        lists = {0: list(tile.deck), 1: list(tile.repair)}
        members = tile.members
        directed = {}
        for kind, tri in lists.items():
            for i, t in enumerate(tri):
                for j in range(3):
                    directed[(tuple(t[j]), tuple(t[(j + 1) % 3]))] = (kind, i, j)
        pieces = {}
        for (a, b), n in cuts.items():
            hit = directed.get((a, b))
            if hit is None:
                continue
            kind, i, j = hit
            t = lists[kind][i]
            c = t[(j + 2) % 3]
            pa, pb = np.array(a, np.float64), np.array(b, np.float64)
            pts = [tuple(int(v) for v in np.round(pa + (pb - pa)*k/n)) for k in range(n + 1)]
            pts[0], pts[-1] = a, b
            out = []
            for k in range(n):
                fan = np.array([pts[k], pts[k + 1], c], dtype=np.int64)
                if k == 0:
                    lists[kind][i] = fan
                    out.append((kind, i))
                else:
                    lists[kind].append(fan)
                    for m in members[kind]:
                        if i in m:
                            m.add(len(lists[kind]) - 1)
                    out.append((kind, len(lists[kind]) - 1))
            pieces[(a, b)] = pts
            split += 1
        tile.deck = np.array(lists[0], dtype=np.int64).reshape(-1, 3, 3)
        tile.repair = np.array(lists[1], dtype=np.int64).reshape(-1, 3, 3)
        new_rows = []
        for r in tile_rows:
            pts = pieces.get((tuple(r[0:3]), tuple(r[3:6])))
            if pts is None:
                new_rows.append(r)
                continue
            n = len(pts) - 1
            k = min(int(r[6]*n), n - 1)
            new_rows.append([*pts[k], *pts[k + 1], r[6]*n - k, *r[7:]])
        rows[name] = new_rows
    return split


def write_tile(tile, deck, repair):
    """Write a tile's section 10 and element 8 (cm), with the thin / asphalt lists when triangles were added."""
    if deck.min() < -32768 or deck.max() > 32767:
        raise SystemExit(f'{tile.name}: deck outside the int16 cm range')
    collision = list(tile.collision)
    if (len(deck), len(repair)) != tile.published:
        while len(collision) < 4:
            collision.append([])
        for slot, member in zip((2, 3), tile.members[0]):
            if collision[slot] or member:
                collision[slot] = sorted(member)
    if len(repair):
        thin = sorted(tile.members[1][0]) if len(repair) != tile.published[1] else collision[REPAIR][1]
        collision[REPAIR] = [repair.reshape(-1).tolist(), thin]
    at, count = tile.deck_at, tile.published[0]
    data = bytes(tile.data)
    head = data[:20] + struct.pack('<I', len(deck)) + data[24:at]
    tile_json.write(tile.path, head + deck.astype('<i2').tobytes() + data[at + count*18:], tile.start, tile.size,
                    collision)
    tile.entry['bytes'] = tile.path.stat().st_size


def load_tiles(world):
    """(deck tiles, lookup of every tile by origin that loads the others lazily)."""
    manifest = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    tiles = []
    for entry in manifest['chunks']:
        tile = Tile(world/entry['file'], entry)
        if len(tile.deck) or len(tile.repair):
            tiles.append(tile)
    lazy = {(e['x'], e['z']): e for e in manifest['chunks']}

    class Lookup(dict):
        def get(self, key, default=None):
            if key not in self and key in lazy:
                self[key] = Tile(world/lazy[key]['file'], lazy[key])
            return dict.get(self, key, default)
    return tiles, Lookup({(t.x, t.z): t for t in tiles})


def build_stairs(world, p):
    """Stairs at the footbridge ends that stand metres above their landing (pipeline/deck_stairs.py)."""
    from deck_stairs import add_stairs
    tiles, tiles_at = load_tiles(world)
    decks = Decks(tiles)
    built, report, left = add_stairs(tiles, decks, find_ends(decks, end_samples(world, tiles, p), p), tiles_at, p,
                                     _tile_of)
    print('stairs not built:', json.dumps(left))
    for tile in tiles:
        if tile.name not in built:
            continue
        tris = np.concatenate(built[tile.name])
        local = np.round((tris - [tile.x, 0, tile.z])*100).astype(np.int64)
        first = len(tile.deck)
        tile.members[0][0].update(range(first, first + len(local)))
        write_tile(tile, np.concatenate([tile.deck, local]), tile.repair)
    return report


def add_risers(world, p):
    """Close stair flights packed as treads without risers (IDOK-1204: 103_16, 95_46, 96_46 in the base pack): where
    two open section-10 edges lie on the same plan segment 0.05 to `riserMax` m apart, the vertical face between them
    becomes two deck triangles facing the lower tread (thin when the upper tread is). Returns the risers added;
    idempotent, an edge with its riser is no longer open."""
    tiles, _ = load_tiles(world)
    added = 0
    for tile in tiles:
        tri = tile.deck.tolist()
        count, owner = defaultdict(int), {}
        for i, t in enumerate(tri):
            for k in range(3):
                a, b = tuple(t[k]), tuple(t[(k + 1) % 3])
                key = (min(a, b), max(a, b))
                count[key] += 1
                owner[key] = (i, t[(k + 2) % 3])
        plan = defaultdict(list)
        for (a, b), n in count.items():
            if n == 1:
                plan[(min((a[0], a[2]), (b[0], b[2])), max((a[0], a[2]), (b[0], b[2])))].append((a, b))
        new, thin = [], tile.members[0][0]
        for edges in plan.values():
            if len(edges) < 2:
                continue
            edges.sort(key=lambda e: e[0][1] + e[1][1])
            for (la, lb), (ua, ub) in zip(edges, edges[1:]):
                if not 5 <= (ua[1] + ub[1] - la[1] - lb[1])/2 <= p['riserMax']*100:
                    continue
                if (la[0], la[2]) != (ua[0], ua[2]):
                    ua, ub = ub, ua
                lower = owner[(min(la, lb), max(la, lb))][1]   # the lower tread lies on the riser's front
                mid = (np.array(la) + np.array(lb))/2
                front = np.array([lower[0] - mid[0], 0.0, lower[2] - mid[2]])
                upper_thin = owner[(min(ua, ub), max(ua, ub))][0] in thin
                for t in ((la, lb, ub), (la, ub, ua)):
                    q = np.array(t, np.float64)
                    if np.dot(np.cross(q[1] - q[0], q[2] - q[0]), front) < 0:
                        t = (t[0], t[2], t[1])
                    new.append((t, upper_thin))
        if not new:
            continue
        first = len(tile.deck)
        thin.update(first + k for k, (_, th) in enumerate(new) if th)
        write_tile(tile, np.concatenate([tile.deck, np.array([t for t, _ in new], np.int64)]), tile.repair)
        added += len(new)//2
    return added


def lowered(y, want, ground, water, near, end, p):
    """Height a deck vertex at `y` (m) that the refit wants to lower to `want` may take: over open water it keeps
    `waterClear`, off the end edge it stays on the ground, and on a bank (`near`, the highest water within
    `bankReach`) it keeps `bankClear` above that water, unless it is over dry ground: the deck then lands on that
    ground like the ground around it. Ground at or above the water keeps the deck at or above the water; ground
    below it (a plaza or path below a neighbouring pond's level) lets it down at most `bankBelow` under the water.
    Never raised above `y`."""
    if water is not None and water > ground + 0.05:   # over open water, not on a bank beside it
        want = max(want, min(y, water + p['waterClear']))
    if not end:   # a ramp crossing a hump stays on the ground (the end itself meets its landing)
        want = max(want, min(y, ground + p['endsAbove']))
    if near is not None:
        floor = near + p['bankClear']
        if water is None:   # dry ground: land on it (ground >= near keeps the deck above the water anyway)
            floor = min(floor, max(ground, near - p['bankBelow']) + p['endsAbove'])
        want = max(want, min(y, floor))
    return want


def refit(world, p):
    world = Path(world)
    risers = add_risers(world, p) if p['risers'] else 0
    stairs = build_stairs(world, p) if p['stairs'] else []
    # ground lookups for landings and water need every tile, not just deck tiles
    tiles, tiles_at = load_tiles(world)
    decks = Decks(tiles)
    rows = end_samples(world, tiles, p)
    report = dict(passes=[], large=[], skipped=0, stairs=stairs, risers=risers)
    report['split'] = split_ends(tiles, rows, find_ends(decks, rows, p), p)
    if report['split']:
        decks = Decks(tiles)
    skip = {decks.comp[v] for t, tile in enumerate(tiles)
            if len(tile.collision) > YANGQIAO and tile.collision[YANGQIAO]
            for v in decks.vid[decks.owner[:, 0] == t].ravel()}
    original = decks.vert[:, 1].copy()
    for k in range(p['passes']):
        ends = find_ends(decks, rows, p)
        delta = np.zeros(len(decks.vert))
        fixed, small, large = 0, 0, []
        # end-edge vertices take only their own end's fitted shift (an end turning a corner into the next end of the
        # same deck would otherwise move it with its ramp, and the two would swap errors pass after pass)
        on_end = np.zeros(len(decks.vert), bool)
        for end in ends:
            on_end[[v for a, b, _ in end['edges'] for v in (a, b)]] = True
        pinned, pins = np.zeros(len(decks.vert)), np.zeros(len(decks.vert))
        for end in ends:
            if end['comp'] in skip:
                continue
            # samples that would climb more than maxStep land on another level (a road under the corner of a
            # flyover end): the end follows its other samples; mostly such samples make it a grade separation
            keep = np.abs(end['steps']) <= p['maxStep']
            if keep.sum() < max(2, (len(keep) + 1)//2):
                large.append(dict(x=round(float(end['centre'][0]), 1), z=round(float(end['centre'][1]), 1),
                                  y=round(end['y'], 2), step=round(float(np.median(end['steps'])), 2)))
                continue
            steps = end['steps'][keep]
            edges = [e for e, k_ in zip(end['edges'], keep) if k_]
            worst = float(np.max(np.abs(steps)))
            if worst < p['minStep']:
                small += 1
                continue
            ramp = min(max(worst/p['maxSlope'], p['minRamp']), max(end['span']*0.45, 1.0))
            # least squares: the end-edge vertices move so the edges between them meet the sampled landings
            ids = sorted({v for a, b, _ in edges for v in (a, b)})
            col = {v: n for n, v in enumerate(ids)}
            A = np.zeros((len(edges), len(ids)))
            for r, (a, b, f) in enumerate(edges):
                A[r, col[a]] += 1 - f
                A[r, col[b]] += f
            shift = np.linalg.lstsq(A, steps, rcond=None)[0]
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
            amount = np.interp(lat, lat_a[order], shift[order])
            free = ~on_end[members]
            delta[members[free]] += (w*amount)[free]
            np.add.at(pinned, ids, shift)
            np.add.at(pins, ids, 1)
            fixed += 1
        report['passes'].append(dict(ends=len(ends), fixed=fixed, small=small, large=len(large)))
        if len(report['passes']) == 1:
            report['large'] = large
        if not fixed:
            break
        delta[pins > 0] = pinned[pins > 0]/pins[pins > 0]
        decks.vert[:, 1] += delta
    delta = decks.vert[:, 1] - original
    decks.vert[:, 1] = original
    # lowered vertices keep clear of water and ground
    new = decks.vert[:, 1] + delta
    for i in np.nonzero(delta < 0)[0]:
        x, _, z = decks.vert[i]
        tile = _tile_of(tiles_at, x, z)
        if tile is None:
            continue
        ground, water = tile.ground(x, z)
        new[i] = lowered(decks.vert[i, 1], new[i], ground, water, tile.water_near(x, z, p['bankReach']), on_end[i], p)
    moved = np.nonzero(np.abs(np.round(new*100) - np.round(decks.vert[:, 1]*100)) >= 1)[0]
    if not len(moved) and not report['split']:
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
        if np.array_equal(deck, tile.deck) and np.array_equal(repair, tile.repair) and \
                (len(deck), len(repair)) == tile.published:
            continue
        write_tile(tile, deck, repair)
        changed.add(tile.name)
    report['vertices'] = int(len(moved))
    return report, sorted(changed)


def apply(world, fix):
    """Fix step for fixes/zz-deck-end-refit.json (see pipeline/fixes.py)."""
    world = Path(world)
    p = {**DEFAULTS, **fix.get('params', {})}
    manifest = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    before = {chunk['file']: chunk['bytes'] for chunk in manifest['chunks']}
    report, changed = refit(world, p)
    after = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    for chunk in after['chunks']:   # the stairs change tiles the refit may not touch again
        chunk['bytes'] = (world/chunk['file']).stat().st_size
    patch_bytes(world, after, before)
    print(json.dumps({k: v for k, v in report.items() if k not in ('large', 'stairs')}))
    for item in report['stairs']:
        print('  stairs:', item)
    for item in report['large'][:40]:
        print('  left (grade separation):', item)
    first = report['passes'][0]
    return (f'{report["risers"]} risers, {len(report["stairs"])} flights of stairs; {first["fixed"]} of {first["ends"]} deck ends refitted in '
            f'{len(changed)} tiles, {len(report["large"])} steps over {p["maxStep"]} m left')


def main():
    import argparse
    from fixes import load
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    print(apply(parser.parse_args().world, load("zz-deck-end-refit")))


if __name__ == '__main__':
    main()
