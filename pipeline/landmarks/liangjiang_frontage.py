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
OUTSET = .15             # outer face beyond the packed deck edge, so it never z-fights the client's deck fascia
MIN_CLEAR = 2.6          # no pier where the deck soffit is lower than this above the ground
COLORS = dict(parapet=(188, 186, 178), pier=(168, 166, 158), cap=(176, 174, 166), coping=(204, 202, 194))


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


def others(decks, deck):
    return [d for d in decks if d is not deck]


def parapets(b, decks):
    for deck in decks:
        line = deck.line
        stations = np.arange(3.0, line.length - 3.0, 4.0)
        for side in (-1, 1):
            run = []
            for s in stations:
                c, t, n = frame(line, s)
                edge = c + n*side*(deck.half - PARAPET[1]/2)
                # No wall where another deck carries on beside this one.
                if any(o.line.distance(Point(*edge)) < o.half + .6 for o in others(decks, deck)):
                    run.append(None)
                    continue
                run.append((s, c, t, n))
            for k in range(len(run) - 1):
                if run[k] is None or run[k+1] is None:
                    continue
                (s0, c0, _, n0), (s1, c1, _, n1) = run[k], run[k+1]
                y0, y1 = float(deck.height(s0)), float(deck.height(s1))
                outer = [c0 + n0*side*(deck.half + OUTSET), c1 + n1*side*(deck.half + OUTSET)]
                inner = [c0 + n0*side*(deck.half - PARAPET[1]), c1 + n1*side*(deck.half - PARAPET[1])]
                corners = [tuple(outer[0]), tuple(outer[1]), tuple(inner[1]), tuple(inner[0])]
                if side < 0:
                    corners = corners[::-1]
                lows = [y0 - FASCIA - .05, y1 - FASCIA - .05, y1 - .02, y0 - .02]
                highs = [y0 + PARAPET[0], y1 + PARAPET[0], y1 + PARAPET[0], y0 + PARAPET[0]]
                if side < 0:
                    lows, highs = lows[::-1], highs[::-1]
                b.box('parapet', corners, lows, highs, faces='tnesw')
                # A lighter coping along the top.
                b.box('coping', corners, [h - .08 for h in highs], [h + .04 for h in highs], solid=False, faces='t')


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
                levels = [ground(tiles, *f) for f in feet]
                if min(top - CAP - g for g in levels) < MIN_CLEAR:
                    break
                if any(roads.buffer(.8).intersects(p) for p in foot_shapes):
                    continue
                if any(p.buffer(1.5).intersects(q) for p in foot_shapes for q in taken):
                    continue
                # Pier cap across the deck soffit, then the columns down to the ground.
                w = deck.half - .6
                cap = [tuple(c - t*.8 - n*w), tuple(c + t*.8 - n*w), tuple(c + t*.8 + n*w), tuple(c - t*.8 + n*w)]
                b.box('cap', cap, [top - CAP]*4, [top + .02]*4)
                for shape, g in zip(foot_shapes, levels):
                    corners = list(shape.exterior.coords)[:4]
                    b.box('pier', corners, [g - .4]*4, [top - CAP + .02]*4, faces='nesw')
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
    parapets(b, decks)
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
            if level and part == 'coping':
                continue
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
