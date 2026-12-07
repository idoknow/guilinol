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
OUTSET = .1              # outer face beyond the packed deck edge (in front of the client's 1.2 m fascia)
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
    """Join open edges that share end points into polylines (lists of (x, y, z)), each with its inward normal side."""
    key = lambda p: (round(p[0]*20), round(p[2]*20))
    nxt = {}
    for deck, a, c, inward in edges:
        nxt.setdefault(key(a), []).append((deck, a, c, inward))
    used, out = set(), []
    for deck, a, c, inward in edges:
        if id(a) in used:
            continue
        line, side = [a, c], inward
        used.add(id(a))
        while True:
            options = [e for e in nxt.get(key(line[-1]), []) if id(e[1]) not in used and e[0] is deck]
            if not options:
                break
            used.add(id(options[0][1]))
            line.append(options[0][2])
        out.append((deck, np.array(line), side))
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


def parapets(b, decks, tiles):
    """A 1.1 m wall along every open side of the packed decks; none across the deck ends, where they meet a road, and
    none where another deck carries on beyond the edge (overlapping decks at a branch)."""
    from shapely.geometry import LineString as Line
    tree, shapes = deck_cover(tiles)

    def on_deck(x, z):
        here = Point(x, z)
        return any(shapes[i].covers(here) for i in tree.query(here))

    for deck, line, _ in chains(deck_edges(tiles, decks)):
        if len(line) < 2:
            continue
        flat = Line(line[:, ::2]).simplify(.1)
        pts = np.array(flat.coords)
        # Heights at the kept points, from the nearest original vertex.
        ys = np.array([line[np.argmin(np.hypot(line[:, 0] - x, line[:, 2] - z)), 1] for x, z in pts])
        previous = False
        for k in range(len(pts) - 1):
            a, c = pts[k], pts[k+1]
            length = np.hypot(*(c - a))
            if length < .05:
                previous = False
                continue
            along = (c - a)/length
            mid = Point(*(a + c)/2)
            s = deck.line.project(mid)
            _, tangent, normal = frame(deck.line, s)
            if abs(float(np.dot(along, tangent))) < .5 and min(s, deck.line.length - s) < 25:
                previous = False
                continue   # the deck end, or the joint with the next deck
            inward = np.array([-along[1], along[0]])
            # Inward points back towards the deck's centre line.
            centre = np.array(deck.line.interpolate(s).coords[0])
            if np.dot(inward, centre - (a + c)/2) < 0:
                inward = -inward
            outside = (a + c)/2 - inward*.3
            if on_deck(*outside):
                previous = False
                continue
            thick = PARAPET[1]
            oa, oc = a - inward*OUTSET, c - inward*OUTSET
            corners = [tuple(oa), tuple(oc), tuple(c + inward*thick), tuple(a + inward*thick)]
            # The inner face stands on the deck; the outer face carries on down as the girder's edge beam (in front of
            # the client's fascia) to the pier caps, clear of the ground on the ramps.
            drop = [max(y - GIRDER, ground(tiles, *q) + .05) for y, q in ((ys[k], oa), (ys[k+1], oc))]
            lows = [drop[0], drop[1], ys[k+1] - .02, ys[k] - .02]
            highs = [ys[k] + PARAPET[0], ys[k+1] + PARAPET[0], ys[k+1] + PARAPET[0], ys[k] + PARAPET[0]]
            # Outer face, top and inner face; end caps only where a run starts or stops.
            last = k == len(pts) - 2
            b.box('parapet', corners, lows, highs, faces='tns' + ('' if previous else 'w') + ('e' if last else ''))
            previous = True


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
    fix = json.loads(FIX.read_text())
    decks = [Deck(p, fix) for p in fix['places'] if p['params']['role'] == 'deck']
    manifest = json.loads((WORLD/'manifest.json').read_text())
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
