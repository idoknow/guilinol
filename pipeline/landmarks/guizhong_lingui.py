"""桂林中学·临桂校区 (IDOK-758): procedural campus from measured footprints.

Input is ``pipeline/data/landmarks/guizhong_lingui-site.json``, distilled from the
IDOK-757 survey extraction (DSM/DTM/DOM of the school's own flight, 2026-12-02):
45 building outlines (WGS84 rings, <= 24 vertices) with eave heights measured
against the ground just outside each footprint, and the site layout (track, courts,
stands, gates, roads, plazas, green, water, survey coverage). No imagery is used as
texture; everything is drawn with the shared school atlas.

Rules agreed on the issue:
- Geometry height = ``eave_h`` only; ``floors`` only sets the number of window bands.
  No roof plant / stair boxes (``top_h`` is polluted by neighbours), except the two
  domes, whose rise (top − eave) is measured in open ground.
- The campus sits on one flattened level (model y = 0 = ``flatten.elevation``).
  Survey relief inside the campus is reported, not modelled, except two raised
  areas: the gym podium and the east terrace (DTM rise over their surroundings).
- The south-east gate is the main gate and stays open; the campus is car-free.

Model frame: x east, y up, z south, metres from ``anchor``.
"""
import json
import math
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

import mapbox_earcut
import numpy as np
import trimesh
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

from common import ll2xz
from dome_kit import canopy, ribbed_dome, soffit
from g3_kit import Builder, _to_trimesh, make_school_atlas
import uni_kit as U

ID = 'guizhong_lingui'
DATA = HERE.parent / 'data' / 'landmarks' / f'{ID}-site.json'

PARAPET = 1.0      # 757 eave = parapet top; floors were derived with a 1.0 m parapet
PODIUM_SKIRT = 3.0  # walkable slope band around raised areas (m)
TERRACE_SKIRT = 3.5  # 757: deck 1.6–2.4 m above its surroundings, single 2.0 m deck with a 3–4 m slope

STYLES = {
    'teaching':    dict(style='ribbon',   wall='white',  accent='brick_red', trim='granite'),
    'complex':     dict(style='grid',     wall='white',  accent='granite',   trim='granite'),
    'library':     dict(style='pilaster', wall='cream',  accent='granite',   trim='white'),
    'auditorium':  dict(style='pilaster', wall='white',  accent='granite',   trim='granite'),
    'support':     dict(style='punched',  wall='white',  accent='granite',   trim='granite'),
    'dorm':        dict(style='balcony',  wall='cream',  accent='white',     trim='granite'),
    'staff_tower': dict(style='punched',  wall='cream',  accent='terracotta', trim='white'),
    'canteen':     dict(style='ribbon',   wall='cream',  accent='terracotta', trim='granite'),
    'gym_annex':   dict(style='ribbon',   wall='white',  accent='granite',   trim='granite'),
}
COURT_SURFACE = {'篮球': 'court_green', '排球': 'court_blue', '羽毛球': 'turf_light', '未注明': 'track_red'}
SEAT = {'blue': 'court_blue', 'yellow': 'yellow_wall'}
SIGNS = [dict(key='gz_gate', title='桂 林 中 学', sub='', fg=(236, 206, 120), bg=(132, 36, 32), sans=False)]


class Campus:
    def __init__(self, data=None):
        self.data = data or json.loads(DATA.read_text())
        lon, lat = self.data['anchor']
        self.ax, self.az = ll2xz(lat, lon)

    def xz(self, p):
        x, z = ll2xz(p[1], p[0])
        return (x - self.ax, z - self.az)

    def ring(self, ring):
        pts = [self.xz(p) for p in ring]
        if len(pts) > 1 and math.dist(pts[0], pts[-1]) < 1e-6:
            pts = pts[:-1]
        return pts

    def poly(self, ring, holes=()):
        p = Polygon(self.ring(ring), [self.ring(h) for h in holes])
        return p if p.is_valid else p.buffer(0)

    def coverage(self):
        """Surveyed area: everything the model draws on the ground stays inside it."""
        return self.poly(self.data['coverage'])

    def buildings(self):
        return self.data['buildings']

    def raised(self):
        """(polygon, rise, skirt) for the modelled raised ground areas."""
        bs = {b['id']: b for b in self.buildings()}
        gym = ('B27', 'B28', 'B33', 'B35', 'B38')
        podium_z = float(np.median([bs[k]['ground_z'] for k in gym]))
        rise = round(max(0.0, podium_z - self.data['sportsGroundZ']), 2)
        podium = unary_union([self.poly(bs[k]['ring']).buffer(4.0, join_style=2) for k in gym]).buffer(2.0).buffer(-2.0)
        out = [(podium.simplify(0.4), rise, PODIUM_SKIRT)]
        for t in self.data['terraces']:
            out.append((self.poly(t['ring']), float(t['rise']), TERRACE_SKIRT))
        return out


class CampusGround:
    """Model-local ground: the rendered world terrain under the campus (flattened to the landmark's
    elevation by ``flatten``, blending back to the surroundings in the ``transitionMeters`` edge band),
    plus the two raised areas. Without a world that places this landmark yet, the flattened level is 0.

    Raised areas fall off linearly over their skirt so every edge stays walkable."""
    def __init__(self, raised, base=None):
        self.raised = [(p, h, s, p.buffer(s)) for p, h, s in raised]
        self.base = base
        self._cache = {}

    def terrain(self, x, z):
        if self.base is None:
            return 0.0
        key = (round(x * 4), round(z * 4))
        if key not in self._cache:
            g, w = self.base.sample(x, z)
            self._cache[key] = g if w is None else max(g, w)
        return self._cache[key]

    def ground(self, x, z):
        pt = Point(x, z)
        best = 0.0
        for poly, h, skirt, outer in self.raised:
            if not outer.contains(pt):
                continue
            if poly.contains(pt):
                best = h
                break
            best = max(best, h * (1.0 - poly.distance(pt) / skirt))
        return self.terrain(x, z) + best

    def water(self, x, z):
        return None


def world_base():
    """LandmarkSurface for this landmark if the installed world already places it, else None."""
    try:
        from c_kit import landmark_surface
        return landmark_surface(ID)
    except (KeyError, FileNotFoundError, ValueError):
        return None


def flat(b, pts, y, region, holes=(), tile=3.0):
    """Ground-hugging polygon (earcut), lifted ``y`` above the campus ground at each vertex."""
    outer = np.asarray(U.ccw(pts), dtype=np.float64)
    rings = [outer, *(np.asarray(U.ccw(h)[::-1], dtype=np.float64) for h in holes)]
    verts = np.concatenate(rings)
    tris = mapbox_earcut.triangulate_float64(verts, np.cumsum([len(r) for r in rings], dtype=np.uint32)).reshape(-1, 3)
    g = [b.surface.ground(float(x), float(z)) + y for x, z in verts]
    for t in tris:
        tri = [(verts[i, 0], g[i], verts[i, 1]) for i in t]
        cy = (tri[1][2] - tri[0][2]) * (tri[2][0] - tri[0][0]) - (tri[1][0] - tri[0][0]) * (tri[2][2] - tri[0][2])
        b.face(tri if cy >= 0 else [tri[0], tri[2], tri[1]], (0, 1, 0), region, tile=tile)


def flat_shape(b, shape, y, region, tile=3.0):
    clip = getattr(b, 'clip', None)
    if clip is not None:
        shape = shape.intersection(clip)
    for part in getattr(shape, 'geoms', [shape]):
        if part.geom_type != 'Polygon' or part.area < 0.05:
            continue
        flat(b, list(part.exterior.coords)[:-1], y, region, [list(h.coords)[:-1] for h in part.interiors], tile)


def outline(b, shape, y, width=0.08, region='line_white'):
    """Thin painted line along a polygon's boundary (detail LOD only)."""
    if not b.detail:
        return
    band = shape.difference(shape.buffer(-width, join_style=2))
    flat_shape(b, band, y, region, tile=1.0)


# ---------------------------------------------------------------- site


def raised_ground(b, campus):
    """Retaining blocks for the raised areas: a skirt of graded slope plus a paved top."""
    for poly, rise, skirt in campus.raised():
        if rise < 0.2:
            continue
        top_region = 'track_red' if skirt == TERRACE_SKIRT else 'pave_plaza'
        if b.lod >= 2:
            flat_shape(b, poly, 0.0, top_region)
            continue
        # top deck
        flat_shape(b, poly, 0.02, top_region)
        # skirt: quads from the top edge down to the campus level along the outward offset
        ring = [tuple(p) for p in U.ccw(list(poly.exterior.coords))]
        ring.append(ring[0])
        outer = poly.buffer(skirt, join_style=2)
        for a, c in zip(ring, ring[1:]):
            if math.dist(a, c) < 0.2:
                continue
            pa, pc = outer.exterior.interpolate(outer.exterior.project(Point(a))), outer.exterior.interpolate(outer.exterior.project(Point(c)))
            clip = getattr(b, 'clip', None)
            if clip is not None and not (clip.buffer(0.5).contains(pa) and clip.buffer(0.5).contains(pc)):
                # slope would leave the surveyed area: stand a retaining wall on the top edge instead
                nx, nz = c[1] - a[1], a[0] - c[0]
                b.face([(a[0], -0.3, a[1]), (c[0], -0.3, c[1]), (c[0], rise + 0.02, c[1]), (a[0], rise + 0.02, a[1])],
                       (nx, 0.0, nz), 'granite', tile=2.0)
                if b.collide:
                    b.hit.add_poly([b._xf(p) for p in ((a[0], 0.0, a[1]), (c[0], 0.0, c[1]), (c[0], rise, c[1]), (a[0], rise, a[1]))],
                                   b._xf_dir((nx, 0.0, nz)), None)
                continue
            quad = [(a[0], rise + 0.02, a[1]), (c[0], rise + 0.02, c[1]), (pc.x, 0.03, pc.y), (pa.x, 0.03, pa.y)]
            nrm = np.cross(np.subtract(quad[1], quad[0]), np.subtract(quad[3], quad[0]))
            if nrm[1] < 0:
                quad = quad[::-1]
            b.face(quad, (0, 1, 0), 'lawn' if skirt > 4 else 'pave', tile=3.0)
            if b.collide:
                b.hit.add_poly([b._xf(p) for p in quad], b._xf_dir((0, 1, 0)), None)
        if b.collide:
            for t in _earcut(poly):
                tri = [(x, rise, z) for x, z in t]
                b.hit.add_poly([b._xf(p) for p in tri], b._xf_dir((0, 1, 0)), None)


def _earcut(poly):
    ext = np.asarray(U.ccw(list(poly.exterior.coords)), dtype=np.float64)
    tris = mapbox_earcut.triangulate_float64(ext, np.array([len(ext)], dtype=np.uint32)).reshape(-1, 3)
    return [[tuple(ext[i]) for i in t] for t in tris]


def site(b, campus):
    d = campus.data
    for road in d['roads']:
        flat_shape(b, campus.poly(road), 0.03, 'dark_stone', tile=4.0)
    for path in d['paths']:
        flat_shape(b, campus.poly(path), 0.035, 'pave', tile=3.0)
    for plaza in d['plazas']:
        flat_shape(b, campus.poly(plaza), 0.04, 'pave_plaza', tile=3.0)
    for g in d['green']:
        flat_shape(b, campus.poly(g['ring']), 0.045, 'lawn', tile=4.0)
    for w in d['water']:
        poly = campus.poly(w)
        flat_shape(b, poly.buffer(0.6), 0.05, 'granite', tile=2.0)
        flat_shape(b, poly, 0.06, 'blue_facade', tile=5.0)
    track(b, campus)
    for court in d['courts']:
        poly = campus.poly(court['ring'])
        kind = next((v for k, v in COURT_SURFACE.items() if court['type'].startswith(k) or k in court['type']), 'court_green')
        flat_shape(b, poly, 0.08, kind, tile=4.0)
        outline(b, poly.buffer(-0.4, join_style=2), 0.09)
        n = int(court.get('count') or 1)
        if n > 1 and b.detail:
            rect = list(poly.minimum_rotated_rectangle.exterior.coords)
            e0, e1 = math.dist(rect[0], rect[1]), math.dist(rect[1], rect[2])
            a, c, side = (rect[0], rect[1], (rect[1], rect[2])) if e0 >= e1 else (rect[1], rect[2], (rect[2], rect[3]))
            for k in range(1, n):
                t = k / n
                p = (a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t)
                q = (p[0] + side[1][0] - side[0][0], p[1] + side[1][1] - side[0][1])
                flat_shape(b, LineString([p, q]).buffer(0.05, cap_style=2), 0.09, 'line_white', tile=1.0)
    for st in d['stands']:
        stand(b, campus, st)


def track(b, campus):
    t = campus.data['track']
    outer, field = campus.poly(t['outer']), campus.poly(t['infield'])
    flat_shape(b, outer.difference(field), 0.06, 'track_red', tile=4.0)
    flat_shape(b, field, 0.065, 'turf_green', tile=6.0)
    if not b.detail:
        return
    # 8 lanes of 1.22 m from the outer kerb, then the inner kerb line
    for k in range(1, 9):
        ring = outer.buffer(-1.22 * k, join_style=1)
        if ring.is_empty:
            break
        flat_shape(b, ring.difference(ring.buffer(-0.06)), 0.07, 'line_white', tile=1.0)
    outline(b, field, 0.075, 0.12)
    c = field.centroid
    mid = field.minimum_rotated_rectangle.exterior.coords
    e = [math.dist(mid[i], mid[i + 1]) for i in range(2)]
    # half-way line + centre circle on the long (north-south) pitch
    i = 0 if e[0] < e[1] else 1
    pa, pb = mid[i], mid[i + 1]
    ux, uz = (pb[0] - pa[0]) / e[i], (pb[1] - pa[1]) / e[i]
    half = e[i] / 2 - 0.6
    flat_shape(b, LineString([(c.x - ux * half, c.y - uz * half), (c.x + ux * half, c.y + uz * half)]).buffer(0.06, cap_style=2),
               0.075, 'line_white', tile=1.0)
    circle = Point(c.x, c.y).buffer(9.15, quad_segs=12)
    flat_shape(b, circle.difference(circle.buffer(-0.12)), 0.075, 'line_white', tile=1.0)


def stand(b, campus, st):
    """Low seat steps along the stand's centreline, rising away from the field."""
    line = [campus.xz(p) for p in st['centerline']]
    field = campus.poly(campus.data['track']['infield']).centroid
    h, w = float(st['height']), float(st['width'])
    steps = max(2, round(h / 0.4))
    rise = h / steps
    seat = SEAT.get(st['color'], 'court_blue')
    for a, c in zip(line, line[1:]):
        L = math.dist(a, c)
        if L < 0.3:
            continue
        u = ((c[0] - a[0]) / L, (c[1] - a[1]) / L)
        n = (u[1], -u[0])
        mid = ((a[0] + c[0]) / 2, (a[1] + c[1]) / 2)
        if (mid[0] - field.x) * n[0] + (mid[1] - field.y) * n[1] < 0:
            n = (-n[0], -n[1])
        full = [(a[0] - n[0] * w / 2, a[1] - n[1] * w / 2), (c[0] - n[0] * w / 2, c[1] - n[1] * w / 2),
                (c[0] + n[0] * w / 2, c[1] + n[1] * w / 2), (a[0] + n[0] * w / 2, a[1] + n[1] * w / 2)]
        g = min(b.surface.ground(x, z) for x, z in full)
        for k in range(steps):
            # each step is a solid block standing on the ground (no stacked slabs to hang off)
            o0, o1 = -w / 2 + w * k / steps, -w / 2 + w * (k + 1) / steps
            quad = [(a[0] + n[0] * o0, a[1] + n[1] * o0), (c[0] + n[0] * o0, c[1] + n[1] * o0),
                    (c[0] + n[0] * o1, c[1] + n[1] * o1), (a[0] + n[0] * o1, a[1] + n[1] * o1)]
            top = g + (k + 1) * rise + (0.02 if k == 0 else 0)
            b.prism(quad, g - 0.04, top - g + 0.04, 'granite', cap_region=seat, collide=True, footing=True)


# ---------------------------------------------------------------- buildings


def building_parts(campus, rec):
    poly = campus.poly(rec['ring'], rec.get('holes') or ())
    parts = list(getattr(poly, 'geoms', [poly]))
    return [p for p in parts if p.area > 8]


def block(b, campus, rec):
    group = rec['group']
    eave = float(rec['eave_h'])
    for poly in building_parts(campus, rec):
        pts = U.ccw(list(poly.exterior.coords))
        holes = [U.ccw(list(h.coords))[::-1] for h in poly.interiors]
        if group in ('gym',):
            gym_hall(b, campus, rec, poly)
            continue
        if group == 'gate':
            gate_building(b, campus, rec, poly)
            continue
        if group == 'corridor':
            g = max(b.surface.ground(float(x), float(z)) for x, z in pts)
            canopy(b, pts, deck_h=g + eave - 0.35, thickness=0.35, post=0.3, post_spacing=6.0, roof='silver_roof',
                   fascia='white', post_region='steel',
                   y0=min(b.surface.ground(float(x), float(z)) for x, z in pts) - 0.3, collide=b.collide)
            continue
        spec = dict(STYLES.get(group, STYLES['support']))
        floors = rec.get('floors') or max(1, round((eave - PARAPET) / 3.8))
        parapet = PARAPET if eave > 4.5 else 0.4
        fh = (eave - parapet - 0.15) / floors
        if b.lod >= 2:
            g_lo, g_hi = U.ground_range(b, pts)
            b.prism(pts, g_lo - 0.4, g_hi + eave - g_lo + 0.4, spec['wall'], cap_region='silver_roof', holes=holes)
            continue
        U.building(b, pts, floors=int(floors), fh=fh, parapet=parapet, holes=holes, roof='flat', roof_box=False,
                   roof_tile='silver_roof', **spec)


def gym_hall(b, campus, rec, poly):
    """B35: ribbed main dome with a ring crown, plus the flat sub-dome (757 domes[0]) in its south-east corner.

    The sub-dome ellipse is cut out of the main drum and gets its own lower drum and a 1.3 m shell,
    so the two read as one hall with a low bulge, not two separate buildings."""
    eave = float(rec['eave_h'])
    pts_all = list(poly.exterior.coords)
    g = max(b.surface.ground(float(x), float(z)) for x, z in pts_all)
    y0 = min(b.surface.ground(float(x), float(z)) for x, z in pts_all) - 0.3
    sub = next((d for d in campus.data.get('domes', []) if d.get('host') == rec['id']), None)
    main = poly
    if sub is not None:
        ell = campus.poly(sub['ring'])
        main = poly.difference(ell.buffer(0.05))
        if main.geom_type == 'MultiPolygon':
            main = max(main.geoms, key=lambda p: p.area)
        cut = ell.intersection(poly) if ell.intersection(poly).area > 0.6 * ell.area else ell
        sub_eave = g + float(sub['eave_h']) + (float(sub['ground_z']) - float(rec['ground_z']))
        ribbed_dome(b, U.ccw(list(cut.exterior.coords)), eave_h=sub_eave, top_h=sub_eave + float(sub['rise']),
                    ribs=12, y0=y0, collide=b.collide, shell_ring=U.ccw(list(ell.exterior.coords)), rib_depth=0.12)
    ribbed_dome(b, U.ccw(list(main.exterior.coords)), eave_h=g + eave, top_h=g + eave + float(rec.get('dome_rise') or 3.0),
                ribs=24, y0=y0, collide=b.collide, crown=0.125)


GATE_PORTAL = 16.0   # clear span of the main portal (m)
GATE_PIER = 2.4


def _box_st(b, P, s0, s1, t0, t1, y0, y1, region, cap=None, collide=False, clip=None, footing=False):
    """Axis box in the gate's (s along the building, t outward) frame, optionally clipped to the roof outline.
    ``footing`` drops every wall foot to the local ground instead of one flat ``y0``. Returns the drawn polygon."""
    quad = Polygon([P(s0, t0), P(s1, t0), P(s1, t1), P(s0, t1)])
    if clip is not None:
        quad = quad.intersection(clip)
    parts = [p for p in getattr(quad, 'geoms', [quad]) if p.geom_type == 'Polygon' and p.area > 0.05]
    for part in parts:
        b.prism(U.ccw(list(part.exterior.coords)), y0, y1 - y0, region, cap_region=cap or region, collide=collide, footing=footing)
    return max(parts, key=lambda p: p.area) if parts else None


def _face_t(shape, P, s_, side, depth):
    """t of ``shape``'s face on ``side`` (+1 street, -1 campus) along the line s = s_."""
    hit = LineString([P(s_, -depth), P(s_, depth)]).intersection(shape)
    pts = [q for g in getattr(hit, 'geoms', [hit]) for q in getattr(g, 'coords', [])]
    if not pts:
        return None
    c0 = P(0.0, 0.0); c1 = P(0.0, 1.0); n = (c1[0] - c0[0], c1[1] - c0[1])
    ts = [(x - c0[0]) * n[0] + (z - c0[1]) * n[1] for x, z in pts]
    return max(ts) if side > 0 else min(ts)


def gate_building(b, campus, rec, poly):
    """South-east main gate (B23). The measured roof outline (48.6 m x ~6 m along the street) stays;
    under it: a 16 m central portal between two solid piers carrying a portal beam with the school
    name, column-supported side bays, a single-storey gatehouse with windows facing the street, and
    two boom barriers. The campus wall joins its ends (``campus_wall``)."""
    gate = next(g for g in campus.data['gates'] if g.get('main'))
    gx, gz = campus.xz(gate['center'])
    out = (math.sin(math.radians(133)), -math.cos(math.radians(133)))   # (east, south) for bearing 133°
    rect = list(poly.minimum_rotated_rectangle.exterior.coords)[:4]
    e0, e1 = math.dist(rect[0], rect[1]), math.dist(rect[1], rect[2])
    a, c = (rect[0], rect[1]) if e0 >= e1 else (rect[1], rect[2])
    L, D = max(e0, e1), min(e0, e1)
    u = ((c[0] - a[0]) / L, (c[1] - a[1]) / L)
    n = (u[1], -u[0])
    if n[0] * out[0] + n[1] * out[1] < 0:
        n = (-n[0], -n[1])
    cen = poly.minimum_rotated_rectangle.centroid
    P = lambda s_, t_: (cen.x + u[0] * s_ + n[0] * t_, cen.y + u[1] * s_ + n[1] * t_)
    pts = list(poly.exterior.coords)
    g = max(b.surface.ground(float(x), float(z)) for x, z in pts)
    y0 = min(b.surface.ground(float(x), float(z)) for x, z in pts) - 0.3
    top = g + float(rec['eave_h'])
    roof0 = top - 0.8
    b.prism(U.ccw(pts), roof0, 0.8, 'white', cap_region='silver_roof', collide=b.collide)
    soffit(b, pts, roof0, 'white')
    half, dh = L / 2, D / 2
    inner = poly.buffer(-0.1)
    p0 = (gx - cen.x) * u[0] + (gz - cen.y) * u[1]
    p0 = max(-half + GATE_PORTAL / 2 + GATE_PIER + 2, min(half - GATE_PORTAL / 2 - GATE_PIER - 2, p0))
    ps0, ps1 = p0 - GATE_PORTAL / 2, p0 + GATE_PORTAL / 2
    # piers and portal beam (solid; the name board sits on the beam's street face)
    for s0, s1 in ((ps0 - GATE_PIER, ps0), (ps1, ps1 + GATE_PIER)):
        _box_st(b, P, s0, s1, -dh + 0.2, dh - 0.2, y0, roof0, 'granite', collide=b.collide, clip=inner, footing=True)
    beam0 = roof0 - 2.2
    beam = _box_st(b, P, ps0, ps1, -dh + 0.2, dh - 0.2, beam0, roof0, 'granite', collide=b.collide, clip=inner)
    if b.lod >= 2:
        return
    # side bays: columns every <= 6 m on both faces
    for lo, hi in ((-half + 0.4, ps0 - GATE_PIER), (ps1 + GATE_PIER, half - 0.4)):
        span = hi - lo
        if span < 1.0:
            continue
        k = max(1, math.ceil(span / 6.0))
        for i in range(k + 1):
            sc = lo + span * i / k
            if abs(sc - (ps0 - GATE_PIER)) < 0.8 or abs(sc - (ps1 + GATE_PIER)) < 0.8:
                continue
            for tc in (-dh + 0.6, dh - 0.6):
                if not inner.contains(Point(P(sc, tc))):
                    continue
                _box_st(b, P, sc - 0.35, sc + 0.35, tc - 0.35, tc + 0.35, y0, roof0, 'white', collide=b.collide, footing=True)
    # gatehouse: single storey in the longer side bay, next to the pier, windows on the street face
    bays = [(-half + 0.6, ps0 - GATE_PIER), (ps1 + GATE_PIER, half - 0.6)]
    lo, hi = max(bays, key=lambda r: r[1] - r[0])
    near_pier = hi if hi == ps0 - GATE_PIER else lo
    w = min(8.0, hi - lo - 0.5)
    g0, g1 = (near_pier - w, near_pier) if near_pier == hi else (near_pier, near_pier + w)
    house_h = g + 3.6
    house = _box_st(b, P, g0, g1, -dh + 0.9, dh - 0.9, y0, house_h, 'white', cap='silver_roof', collide=b.collide, clip=inner, footing=True)
    if b.detail and house is not None:
        # windows and door sit 3 cm proud of the gatehouse walls as clipped to the roof outline
        def on_face(s_a, s_b, side):
            ta, tb = _face_t(house, P, s_a, side, D), _face_t(house, P, s_b, side, D)
            if ta is None or tb is None:
                return None
            return P(s_a, ta + side * 0.03), P(s_b, tb + side * 0.03)
        for k in range(3):
            s_ = g0 + (g1 - g0) * (k + 0.5) / 3
            q = on_face(s_ - 0.8, s_ + 0.8, 1)
            if q is None:
                continue
            b.face([(q[0][0], g + 1.0, q[0][1]), (q[1][0], g + 1.0, q[1][1]), (q[1][0], g + 2.6, q[1][1]), (q[0][0], g + 2.6, q[0][1])],
                   (n[0], 0.0, n[1]), 'glass', lit=True)
        # door on the campus side
        sd = (g0 + g1) / 2
        q = on_face(sd - 0.5, sd + 0.5, -1)
        if q is not None:
            gd = max(b.surface.ground(x, z) for x, z in q)
            b.face([(q[1][0], gd, q[1][1]), (q[0][0], gd, q[0][1]), (q[0][0], gd + 2.2, q[0][1]), (q[1][0], gd + 2.2, q[1][1])],
                   (-n[0], 0.0, -n[1]), 'dark_stone')
        # boom barriers, one per lane (posts collide, raised-height booms do not)
        for post_s, boom_end in ((ps0 + 0.8, p0 - 0.4), (ps1 - 0.8, p0 + 0.4)):
            _box_st(b, P, post_s - 0.2, post_s + 0.2, -0.2, 0.2, g, g + 1.1, 'white', cap='vermilion', collide=b.collide, footing=True)
            s_lo, s_hi = sorted((post_s, boom_end))
            _box_st(b, P, s_lo, s_hi, -0.05, 0.05, g + 0.95, g + 1.05, 'vermilion')
    if b.detail and beam is not None:
        # name board on the beam's street face (as clipped to the roof outline), parallel to it
        ta, tb = _face_t(beam, P, p0 - 5.5, 1, D), _face_t(beam, P, p0 + 5.5, 1, D)
        qa, qb = P(p0 - 5.5, ta), P(p0 + 5.5, tb)
        ex, ez = qb[0] - qa[0], qb[1] - qa[1]
        el = math.hypot(ex, ez)
        fn = (ez / el, -ex / el)
        if fn[0] * n[0] + fn[1] * n[1] < 0:
            fn = (-fn[0], -fn[1])
        tm = _face_t(beam, P, p0, 1, D)
        face = P(p0, tm)
        face = (face[0] + fn[0] * 0.03, face[1] + fn[1] * 0.03)
        prev = b.pose
        b.pose = (face[0], 0.0, face[1], math.atan2(fn[0], fn[1]))
        b.sign_board(0.0, (beam0 + roof0) / 2, 0.0, 11.0, 1.7, 'gz_gate', backing=None, depth=0)
        b.pose = prev


def campus_wall(b, campus, h=2.2, thick=0.24):
    """Boundary wall along the surveyed part of the OSM campus outline, open at roads, paths, the
    side entrances and the gate building (the gate's end piers close it off)."""
    if b.lod >= 2:
        return
    cov = campus.coverage()
    line = campus.poly(campus.data['boundary']).exterior.intersection(cov.buffer(1.0))
    holes = [campus.poly(r).buffer(1.0) for r in campus.data['roads'] + campus.data['paths']]
    gate = next(r for r in campus.buildings() if r['group'] == 'gate')
    holes.append(campus.poly(gate['ring']).buffer(0.8))
    holes += [Point(campus.xz(gt['center'])).buffer(5.0) for gt in campus.data['gates'] if not gt.get('main')]
    line = line.difference(unary_union(holes))
    for seg in getattr(line, 'geoms', [line]):
        if seg.geom_type != 'LineString' or seg.length < 2.0:
            continue
        cs = list(seg.coords)
        for p, q in zip(cs, cs[1:]):
            for p, q in _wall_pieces(b, p, q):
                Lq = math.dist(p, q)
                ux, uz = (q[0] - p[0]) / Lq, (q[1] - p[1]) / Lq
                nx, nz = -uz * thick / 2, ux * thick / 2
                quad = [(p[0] + nx, p[1] + nz), (q[0] + nx, q[1] + nz), (q[0] - nx, q[1] - nz), (p[0] - nx, p[1] - nz)]
                g = min(b.surface.ground(x, z) for x, z in quad)
                # stepped on slopes: each piece's foot follows the ground (sunk <= 0.25 m), coping level per piece
                b.prism(quad, g - 0.05, h + 0.05, 'white', cap_region='granite', collide=b.collide, footing=True)


def _wall_pieces(b, p, q, rise=0.2, shortest=0.5):
    """Split p-q so the ground under each piece varies by at most ``rise`` (stepped wall on slopes)."""
    Lq = math.dist(p, q)
    if Lq < 0.05:
        return []
    k = max(1, math.ceil(Lq / 0.5))
    gs = [b.surface.ground(p[0] + (q[0] - p[0]) * i / k, p[1] + (q[1] - p[1]) * i / k) for i in range(k + 1)]
    if max(gs) - min(gs) <= rise or Lq <= shortest:
        return [(p, q)]
    m = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
    return _wall_pieces(b, p, m, rise, shortest) + _wall_pieces(b, m, q, rise, shortest)


def track_edges(b, campus):
    """Kerbs on both track edges and a rail fence round the sports ground, open at the four ends and
    wherever a seat terrace or building is in the way."""
    t = campus.data['track']
    outer, field = campus.poly(t['outer']), campus.poly(t['infield'])
    for band in (outer.difference(outer.buffer(-0.15)), field.buffer(0.15).difference(field)):
        for part in getattr(band, 'geoms', [band]):
            if part.geom_type == 'Polygon' and part.area > 0.5:
                b.prism(U.ccw(list(part.exterior.coords)), 0.0, 0.12, 'granite',
                        holes=[U.ccw(list(h.coords))[::-1] for h in part.interiors])
    if b.lod >= 2:
        return
    ring = outer.buffer(2.6, join_style=1).exterior
    minx, minz, maxx, maxz = ring.bounds
    gaps = [Point((minx + maxx) / 2, minz), Point((minx + maxx) / 2, maxz), Point(minx, (minz + maxz) / 2), Point(maxx, (minz + maxz) / 2)]
    block_ = [Point(ring.interpolate(ring.project(g_))).buffer(2.5) for g_ in gaps]
    block_ += [campus.poly(st['ring']).buffer(1.0) for st in campus.data['stands']]
    block_ += [campus.poly(r['ring']).buffer(1.0) for r in campus.buildings()]
    fence = ring.intersection(campus.coverage()).difference(unary_union(block_))
    for seg in getattr(fence, 'geoms', [fence]):
        if seg.geom_type != 'LineString' or seg.length < 1.0:
            continue
        L = seg.length
        k = max(1, math.ceil(L / 3.0))
        pts = [seg.interpolate(L * i / k) for i in range(k + 1)]
        for q in pts:
            g = b.surface.ground(q.x, q.y)
            b.prism([(q.x - 0.05, q.y - 0.05), (q.x + 0.05, q.y - 0.05), (q.x + 0.05, q.y + 0.05), (q.x - 0.05, q.y + 0.05)],
                    g, 3.0, 'steel')
        for p, q in zip(pts, pts[1:]):
            gp, gq = b.surface.ground(p.x, p.y), b.surface.ground(q.x, q.y)
            dx, dz = q.x - p.x, q.y - p.y
            Lq = math.hypot(dx, dz) or 1.0
            nx, nz = -dz / Lq * 0.025, dx / Lq * 0.025
            for yr in (0.6, 1.5, 2.95):   # bottom rail clear of the bearing band, so it hangs on the posts
                b.prism([(p.x + nx, p.y + nz), (q.x + nx, q.y + nz), (q.x - nx, q.y - nz), (p.x - nx, p.y - nz)],
                        min(gp, gq) + yr, 0.05, 'steel')
            if b.collide:
                b.hit.add_poly([b._xf(v) for v in ((p.x, gp, p.y), (q.x, gq, q.y), (q.x, gq + 3.0, q.y), (p.x, gp + 3.0, p.y))],
                               b._xf_dir((-dz, 0.0, dx)), None)


def build(b, campus=None):
    campus = campus or Campus()
    site(b, campus)
    track_edges(b, campus)
    raised_ground(b, campus)
    campus_wall(b, campus)
    for rec in campus.buildings():
        block(b, campus, rec)


def export(path, campus=None):
    campus = campus or Campus()
    image, rects = make_school_atlas(SIGNS)
    ground = CampusGround(campus.raised(), world_base())
    print(f"{ID}: ground from {'world terrain' if ground.base is not None else 'flat campus level'}", file=sys.stderr)
    builders = []
    for lod in (0, 1, 2):
        b = Builder(rects, lod=lod, collide=(lod == 0))
        b.surface = ground
        b.clip = campus.coverage()
        build(b, campus)
        builders.append(b)
    scene = trimesh.Scene()
    base = scene.graph.base_frame
    counts = {}
    for lod, b in enumerate(builders):
        name = f'lod{lod}'
        scene.graph.update(frame_from=base, frame_to=name)
        m = _to_trimesh(b.atlas, image, 'g3_atlas', (0, 0, 0), 0.04, 0.88)
        if m is not None:
            scene.add_geometry(m, node_name=f'{name}_atlas', parent_node_name=name)
        lit = _to_trimesh(b.lit, image, 'g3_window_lit', (0.42, 0.28, 0.14), 0.06, 0.38) if lod < 2 else None
        if lit is not None:
            scene.add_geometry(lit, node_name=f'{name}_lit', parent_node_name=name)
        counts[name] = len(b.atlas) + (len(b.lit) if lod < 2 else 0)
    hit = builders[0].hit
    if hit.faces:
        scene.add_geometry(trimesh.Trimesh(vertices=np.asarray(hit.pos, np.float32),
                                           faces=np.asarray(hit.faces, np.int64), process=False),
                           node_name='collision_body')
    scene.export(path)
    print(f"{ID}: " + ', '.join(f'{k}={v} tris' for k, v in counts.items()) + f", collision={len(hit)} tris")
    return counts


if __name__ == '__main__':
    out_dir = Path(sys.argv[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    export(out_dir / f'{ID}.glb')
