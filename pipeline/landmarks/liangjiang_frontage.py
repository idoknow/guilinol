"""Liangjiang T2 departure viaduct structure (IDOK-1122): piers, pier caps and parapets under and along the decks.

Local frame: x east, z south, y up, origin ORIGIN / BASE in world metres, no rotation.
The decks themselves are the packed GL04 bridge decks, lifted by pipeline/fixes/airport-frontage.json; this model
adds what the packed deck cannot draw. Reference: 汪岩, 《桂林两江国际机场扩建工程楼前桥梁设计》 (城市道桥与防洪):
cast-in-place continuous box girder, usual span 23 m, rectangular piers 2.0 x 1.2 m at the sides, twin 1.2 x 1.2 m
columns where the arrival road runs under the approach. Pier positions avoid the drawn carriageways below.

Build it on a world that already has the airport-frontage fix (public/world after `fixes.py apply`).
"""
import json
import sys
from pathlib import Path

import numpy as np
import trimesh
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from airport_frontage import Deck, drawn_ground, load_tiles  # noqa: E402
from block_lifts import CHUNK  # noqa: E402

ORIGIN = (-25450.0, 7300.0)
BASE = 160.0
WORLD = Path(__file__).resolve().parents[2]/'public/world'
FIX = Path(__file__).resolve().parents[1]/'fixes/airport-frontage.json'

SPAN = 23.0              # m between piers
FASCIA = 1.2             # the client draws the deck edge this deep (pipeline/vessel-bounds.json bridgeDepth)
CAP = 1.2                # pier cap depth below the fascia
PARAPET = (1.1, .35)     # height, thickness (m)
OUTSET = .18             # outer face beyond the packed deck edge (cleanly wraps the client's 1.2 m fascia on curves)
GIRDER = 1.45            # edge beam depth below the deck top (box girder 1.4 m)
MIN_CLEAR = 2.6          # no pier where the deck soffit is lower than this above the ground
COLORS = dict(parapet=(188, 186, 178), pier=(168, 166, 158), cap=(176, 174, 166))


class Builder:
    def __init__(self):
        self.parts, self.solid = {}, []

    def quad(self, part, a, b, c, d, solid):
        for face in ((a, b, c), (a, c, d)):
            self.parts.setdefault(part, []).append(face)
            if solid:
                self.solid.append(face)

    def box(self, part, corners, low, high, solid=True, faces='tbnsew'):
        """corners: four (x, z) world points counter-clockwise seen from above; low/high: four heights each."""
        lo = [(x - ORIGIN[0], y - BASE, z - ORIGIN[1]) for (x, z), y in zip(corners, low)]
        hi = [(x - ORIGIN[0], y - BASE, z - ORIGIN[1]) for (x, z), y in zip(corners, high)]
        sides = dict(t=(hi[0], hi[3], hi[2], hi[1]), b=(lo[0], lo[1], lo[2], lo[3]),
                     n=(lo[0], hi[0], hi[1], lo[1]), e=(lo[1], hi[1], hi[2], lo[2]),
                     s=(lo[2], hi[2], hi[3], lo[3]), w=(lo[3], hi[3], hi[0], lo[0]))
        for key in faces:
            self.quad(part, *sides[key], solid)


def frame(line, s):
    s = float(np.clip(s, 0, line.length))
    a, b = line.interpolate(max(0, s - .5)), line.interpolate(min(line.length, s + .5))
    t = np.array([b.x - a.x, b.y - a.y])
    t /= np.linalg.norm(t)
    p = line.interpolate(s)
    return np.array([p.x, p.y]), t, np.array([-t[1], t[0]])


def carriageways(tiles):
    """Drawn road polygons (kind 0) of the loaded tiles, in world metres."""
    out = []
    for tile in tiles.values():
        for item in tile.collision[1][0]:
            if item[0] != 0:
                continue
            rings = [np.array(r).reshape(-1, 2)/100 + [tile.x, tile.z] for r in item[1:]]
            shape = Polygon(rings[0], rings[1:]).buffer(0)
            if not shape.is_empty:
                out.append(shape)
    return unary_union(out)


def ground(tiles, x, z):
    tile = tiles[(int(np.floor(x/CHUNK))*CHUNK, int(np.floor(z/CHUNK))*CHUNK)]
    return drawn_ground(tile, x - tile.x, z - tile.z)


def deck_edges(tiles, decks):
    """Open edges of the packed deck triangles of our ways (world metres, deck height), with the inward normal."""
    from bridge_landings import deck_triangles
    tris = []
    for tile in tiles.values():
        _, tri = deck_triangles(tile)
        tris.extend(tri)
    key = lambda p: (round(p[0]*20), round(p[2]*20))
    count = {}
    for t in tris:
        for k in range(3):
            a, c = key(t[k]), key(t[(k+1) % 3])
            edge = (a, c) if a < c else (c, a)
            count[edge] = count.get(edge, 0) + 1
    out = []
    for t in tris:
        centre = Point(t[:, 0].mean(), t[:, 2].mean())
        deck = min(decks, key=lambda d: d.line.distance(centre))
        if deck.line.distance(centre) > deck.half + 2:
            continue
        for k in range(3):
            a, c, o = t[k], t[(k+1) % 3], t[(k+2) % 3]
            ka, kc = key(a), key(c)
            if count[(ka, kc) if ka < kc else (kc, ka)] != 1 or np.hypot(*(c - a)[::2]) < .05:
                continue
            along = (c - a)[::2]/np.hypot(*(c - a)[::2])
            inward = np.array([-along[1], along[0]])
            if np.dot(inward, (o - a)[::2]) < 0:
                inward = -inward
            out.append((deck, a, c, inward))
    return out


def chains(edges):
    """Join open edges that share end points (undirected, regardless of triangle winding) into continuous polylines."""
    key = lambda p: (round(p[0]*20), round(p[2]*20))
    adj = {}
    for idx, (deck, a, c, inward) in enumerate(edges):
        adj.setdefault((deck.id, key(a)), []).append((idx, a, c, inward))
        adj.setdefault((deck.id, key(c)), []).append((idx, c, a, inward))
    used, out = set(), []
    for idx, (deck, a, c, inward) in enumerate(edges):
        if idx in used:
            continue
        used.add(idx)
        line = [a, c]
        # Extend forward from line[-1]
        while True:
            options = [e for e in adj.get((deck.id, key(line[-1])), []) if e[0] not in used]
            if not options:
                break
            e_idx, _, nxt_pt, _ = options[0]
            used.add(e_idx)
            line.append(nxt_pt)
        # Extend backward from line[0]
        while True:
            options = [e for e in adj.get((deck.id, key(line[0])), []) if e[0] not in used]
            if not options:
                break
            e_idx, _, prev_pt, _ = options[0]
            used.add(e_idx)
            line.insert(0, prev_pt)
        out.append((deck, np.array(line), inward))
    return out


def deck_cover(tiles):
    """All packed deck triangles of the loaded tiles as 2D polygons, for "is there deck here" tests."""
    from shapely import STRtree
    from bridge_landings import deck_triangles
    shapes = []
    for tile in tiles.values():
        _, tri = deck_triangles(tile)
        shapes += [Polygon(t[:, ::2]) for t in tri if Polygon(t[:, ::2]).area > 1e-4]
    return STRtree(shapes), shapes


def simplify_3d(line, deck, xy_tol=.05, y_tol=.02, max_seg=12.0):
    """Simplify a 3D polyline preserving both horizontal and vertical deck curve accuracy, then cap segment length."""
    line = np.asarray(line, dtype=np.float64)
    n = len(line)
    if n < 2:
        return line[:, ::2], line[:, 1]
    keep = {0, n - 1}
    stack = [(0, n - 1)]
    while stack:
        i, j = stack.pop()
        if j - i < 2:
            continue
        p0, p1 = line[i], line[j]
        seg_xz = p1[::2] - p0[::2]
        seg_len2 = float(seg_xz[0]**2 + seg_xz[1]**2)
        mid = line[i + 1:j]
        if seg_len2 < 1e-9:
            t = np.zeros(len(mid))
        else:
            t = np.clip(((mid[:, 0] - p0[0])*seg_xz[0] + (mid[:, 2] - p0[1])*seg_xz[1])/seg_len2, 0.0, 1.0)
        proj_x = p0[0] + t*seg_xz[0]
        proj_z = p0[2] + t*seg_xz[1]
        proj_y = p0[1] + t*(p1[1] - p0[1])
        xy_err = np.hypot(mid[:, 0] - proj_x, mid[:, 2] - proj_z)
        y_err = np.abs(mid[:, 1] - proj_y)
        score = np.maximum(xy_err/xy_tol, y_err/y_tol)
        k = int(np.argmax(score))
        if score[k] > 1.0:
            idx = i + 1 + k
            keep.add(idx)
            stack.append((i, idx))
            stack.append((idx, j))
    kept = line[sorted(keep)]
    # Subdivide any segment longer than max_seg so vertical curves and ground sampling stay tight.
    out_xz = [kept[0, ::2]]
    out_y = [float(kept[0, 1])]
    for k in range(len(kept) - 1):
        a, c = kept[k], kept[k + 1]
        dist = float(np.hypot(c[0] - a[0], c[2] - a[2]))
        steps = max(1, int(np.ceil(dist/max_seg)))
        for s_idx in range(1, steps + 1):
            frac = s_idx/steps
            px = a[0] + (c[0] - a[0])*frac
            pz = a[2] + (c[2] - a[2])*frac
            if s_idx == steps:
                py = float(c[1])
            else:
                py = float(deck.height(deck.line.project(Point(px, pz))))
            out_xz.append(np.array([px, pz]))
            out_y.append(py)
    return np.asarray(out_xz, dtype=np.float64), np.asarray(out_y, dtype=np.float64)


def parapets(b, decks, tiles):
    """A 1.1 m continuous wall along every open side of the packed decks; none across any deck end/merge, and
    none where another deck carries on beyond the edge (overlapping decks at a branch)."""
    tree, shapes = deck_cover(tiles)
    deck_ends = [Point(*end) for d in decks for end in (d.line.coords[0], d.line.coords[-1])]

    def on_deck(x, z):
        here = Point(x, z)
        return any(shapes[i].covers(here) for i in tree.query(here))

    for deck, line, _ in chains(deck_edges(tiles, decks)):
        if len(line) < 2:
            continue
        pts, ys = simplify_3d(line, deck)
        # First filter out invalid/branch/end segments into contiguous kept runs so curved parapets mitre seamlessly.
        runs = []
        current = []
        for k in range(len(pts) - 1):
            a, c = pts[k], pts[k+1]
            length = np.hypot(*(c - a))
            if length < .05:
                if current:
                    runs.append(current); current = []
                continue
            along = (c - a)/length
            mid_xy = (a + c)/2
            mid = Point(*mid_xy)
            s = deck.line.project(mid)
            _, tangent, _ = frame(deck.line, s)
            # Skip deck ends and branch/merge transverse seams near ANY deck endpoint.
            if abs(float(np.dot(along, tangent))) < .5 and any(mid.distance(e) < 25 for e in deck_ends):
                if current:
                    runs.append(current); current = []
                continue
            inward = np.array([-along[1], along[0]])
            centre = np.array(deck.line.interpolate(s).coords[0])
            if np.dot(inward, centre - mid_xy) < 0:
                inward = -inward
            # Check just outside and slightly farther outside so overlapping decks at merges never get interior walls.
            if on_deck(*(mid_xy - inward*.3)) or on_deck(*(mid_xy - inward*1.1)):
                if current:
                    runs.append(current); current = []
                continue
            current.append((a, c, ys[k], ys[k+1], inward))
        if current:
            runs.append(current)

        thick = PARAPET[1]
        for run in runs:
            # Compute smooth mitered inward normal at each vertex of the contiguous run (zero wedge gaps on curves).
            n_seg = len(run)
            r_pts = [run[0][0]] + [seg[1] for seg in run]
            r_ys = [run[0][2]] + [seg[3] for seg in run]
            v_inw = []
            for i in range(n_seg + 1):
                if i == 0:
                    nvec = run[0][4]
                elif i == n_seg:
                    nvec = run[-1][4]
                else:
                    n0, n1 = run[i - 1][4], run[i][4]
                    bis = n0 + n1
                    bl = np.hypot(*bis)
                    if bl < 1e-4:
                        nvec = n1
                    else:
                        bis = bis / bl
                        scale = min(1.6, 1.0 / max(float(np.dot(bis, n0)), 0.5))
                        nvec = bis * scale
                v_inw.append(nvec)
            for k in range(n_seg):
                a, c = r_pts[k], r_pts[k + 1]
                ya, yc = r_ys[k], r_ys[k + 1]
                oa, oc = a - v_inw[k]*OUTSET, c - v_inw[k + 1]*OUTSET
                ia, ic = a + v_inw[k]*thick, c + v_inw[k + 1]*thick
                corners = [tuple(oa), tuple(oc), tuple(ic), tuple(ia)]
                drop = [max(y - GIRDER, ground(tiles, *q) + .05) for y, q in ((ya, oa), (yc, oc))]
                lows = [drop[0], drop[1], yc - .02, ya - .02]
                highs = [ya + PARAPET[0], yc + PARAPET[0], yc + PARAPET[0], ya + PARAPET[0]]
                faces = 'tns' + ('w' if k == 0 else '') + ('e' if k == n_seg - 1 else '')
                b.box('parapet', corners, lows, highs, faces=faces)


def piers(b, decks, tiles, roads, report):
    taken = []
    for deck in decks:
        line = deck.line
        s = SPAN/2
        while s < line.length - 4:
            placed = False
            for shift in (0, 3, -3, 6, -6, 9, -9):
                station = s + shift
                if not 4 <= station <= line.length - 4:
                    continue
                c, t, n = frame(line, station)
                top = float(deck.height(station)) - FASCIA
                offsets = (-4.0, 4.0) if deck.half > 6 else (0.0,)
                feet = [c + n*o for o in offsets]
                size = (1.2, 1.2) if len(feet) > 1 else (2.0, 1.2)
                foot_shapes = [Polygon([tuple(f + t*a*size[0]/2 + n*q*size[1]/2) for a, q in
                                        ((-1, -1), (1, -1), (1, 1), (-1, 1))]) for f in feet]
                # Each footing corner sits 0.25 m into the ground under it (audit tolerance −0.30…+0.15 m).
                levels = [[ground(tiles, *q) for q in list(p.exterior.coords)[:4]] for p in foot_shapes]
                if min(top - CAP - max(g) for g in levels) < MIN_CLEAR:
                    break
                if any(roads.buffer(.8).intersects(p) for p in foot_shapes):
                    continue
                if any(p.buffer(1.5).intersects(q) for p in foot_shapes for q in taken):
                    continue
                # Pier cap across the deck soffit, then the columns down to the ground.
                w = deck.half + OUTSET
                cap = [tuple(c - t*.8 - n*w), tuple(c + t*.8 - n*w), tuple(c + t*.8 + n*w), tuple(c - t*.8 + n*w)]
                b.box('cap', cap, [top - CAP]*4, [top + .02]*4)
                for shape, g in zip(foot_shapes, levels):
                    corners = list(shape.exterior.coords)[:4]
                    b.box('pier', corners, [h - .25 for h in g], [top - CAP + .02]*4, faces='nesw')
                    taken.append(shape)
                report['piers'] += len(feet)
                placed = True
                break
            if not placed:
                report['skipped'] += 1
            s += SPAN


def build():
    fix = json.loads(FIX.read_text(encoding='utf-8'))
    decks = [Deck(p, fix) for p in fix['places'] if p['params']['role'] == 'deck']
    manifest = json.loads((WORLD/'manifest.json').read_text(encoding='utf-8'))
    if 'airport-frontage' not in manifest.get('bakedFixes', []):
        raise SystemExit('public/world must have the airport-frontage fix applied first')
    x0, z0, x1, z1 = np.array([d.line.buffer(d.half + 30).bounds for d in decks]).T.tolist()
    tiles = load_tiles(WORLD, manifest, (min(x0), min(z0), max(x1), max(z1)))
    roads = carriageways(tiles)
    b = Builder()
    report = dict(piers=0, skipped=0)
    parapets(b, decks, tiles)
    piers(b, decks, tiles, roads, report)
    print('liangjiang_frontage', report, file=sys.stderr)
    return b


def export(target):
    b = build()
    scene = trimesh.Scene()
    for level in (0, 1):
        group = f'lod{level}'
        scene.graph.update(frame_to=group)
        for part, faces in b.parts.items():
            vertices = np.array(faces, float).reshape(-1, 3)
            mesh = trimesh.Trimesh(vertices, np.arange(len(vertices)).reshape(-1, 3), process=False)
            material = trimesh.visual.material.PBRMaterial(name=part, baseColorFactor=[*COLORS[part], 255],
                                                           roughnessFactor=.92, metallicFactor=0, doubleSided=True)
            mesh.visual = trimesh.visual.TextureVisuals(uv=vertices[:, ::2]/4, material=material)
            scene.add_geometry(mesh, node_name=f'{group}_{part}', parent_node_name=group)
    solid = np.array(b.solid, float).reshape(-1, 3)
    scene.add_geometry(trimesh.Trimesh(solid, np.arange(len(solid)).reshape(-1, 3), process=False),
                       node_name='collision_surface')
    scene.export(Path(target)/'liangjiang_frontage.glb')


if __name__ == '__main__':
    export(sys.argv[1])
