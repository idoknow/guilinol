"""Ribbed domes and walkway canopies on measured footprints (IDOK-758).

Two roof kinds the school / university kits do not have:

- ``ribbed_dome``: a drum wall up to the eave, then a shell that rises from the
  footprint itself to ``top_h`` (so an oval or rounded-rectangle hall gets an oval
  dome, not a hemisphere sitting on a box), an eave ring beam, proud radial ribs
  in a regular rhythm and a small crown cap.
- ``canopy``: a thin flat roof slab on two rows of posts, for covered walkways and
  gate canopies.

Both draw through ``g3_kit.Builder`` faces only, so they share the school atlas and
add no material. Coordinates are Builder-local (x east, y up, z south), heights in
metres above the local ground origin.
"""
import math

import numpy as np
from shapely.geometry import LineString, Point, Polygon


def _open_ring(pts):
    arr = np.asarray(pts, dtype=np.float64)
    if len(arr) >= 2 and np.allclose(arr[0], arr[-1]):
        arr = arr[:-1]
    return arr


def _ccw(arr):
    """Counter-clockwise in (x, z) maths orientation (positive shoelace)."""
    area2 = np.sum(arr[:, 0] * np.roll(arr[:, 1], -1) - np.roll(arr[:, 0], -1) * arr[:, 1])
    return arr if area2 > 0 else arr[::-1]


def dome_base(pts, samples=96, shell=None):
    """Resample the footprint into ``samples`` points evenly spaced by angle about the
    centre, so every meridian has a partner on the drum. Footprints that are not
    star-shaped from their centroid fall back to their convex hull (the shell only;
    the drum always follows the real footprint)."""
    ring = _ccw(_open_ring(pts))
    poly = Polygon(ring)
    if not poly.is_valid or poly.area <= 1.0:
        raise ValueError('dome footprint must be a valid polygon')
    poly = shell_outline(poly) if shell is None else Polygon(_ccw(_open_ring(shell)))
    c = poly.centroid
    reach = math.sqrt(poly.envelope.area) * 4 + 10
    out = []
    boundary = poly.exterior
    for k in range(samples):
        a = 2 * math.pi * k / samples
        ray = LineString([(c.x, c.y), (c.x + reach * math.cos(a), c.y + reach * math.sin(a))])
        hit = ray.intersection(boundary)
        pts_hit = [hit] if hit.geom_type == 'Point' else list(getattr(hit, 'geoms', []))
        pts_hit = [p for p in pts_hit if p.geom_type == 'Point']
        if not pts_hit:
            raise ValueError('ray missed dome footprint')
        far = max(pts_hit, key=lambda p: p.distance(c))
        out.append((far.x, far.y))
    return np.asarray(out), (c.x, c.y)


def shell_outline(poly):
    """Outline the shell springs from: the footprint with corners rounded and small
    annexes (entrance bays, stair towers) opened away, so the dome reads as one smooth
    vault. Annexes keep the flat roof drawn at the eave. Falls back to the hull only
    when no opening radius gives a star-shaped outline."""
    size = math.sqrt(poly.area)
    for frac in (0.05, 0.1, 0.15, 0.2, 0.25):
        r = size * frac
        opened = poly.buffer(-r, quad_segs=8).buffer(r, quad_segs=8)
        if opened.is_empty:
            break
        if opened.geom_type == 'MultiPolygon':
            opened = max(opened.geoms, key=lambda g: g.area)
        opened = opened.intersection(poly)
        if opened.geom_type == 'MultiPolygon':
            opened = max(opened.geoms, key=lambda g: g.area)
        if opened.area > 0.6 * poly.area and star_shaped(opened, opened.centroid.coords[0]):
            return Polygon(opened.exterior)
    return poly.convex_hull


def star_shaped(poly, centre, rays=180):
    """True when every ray from ``centre`` crosses the boundary exactly once."""
    c = Point(centre)
    if not poly.contains(c):
        return False
    reach = math.sqrt(poly.envelope.area) * 4 + 10
    for k in range(rays):
        a = 2 * math.pi * (k + 0.5) / rays
        ray = LineString([centre, (centre[0] + reach * math.cos(a), centre[1] + reach * math.sin(a))])
        hit = ray.intersection(poly.exterior)
        n = 1 if hit.geom_type == 'Point' else len(getattr(hit, 'geoms', []))
        if n != 1:
            return False
    return True


def soffit(b, pts, y, region):
    """Downward-facing underside of a slab over ``pts`` at height ``y``. Seen from below it
    closes the slab, and the posts or piers carrying it bear on it (grounding audit)."""
    import mapbox_earcut
    ring = _ccw(_open_ring(pts))
    tris = mapbox_earcut.triangulate_float64(ring, np.array([len(ring)], dtype=np.uint32)).reshape(-1, 3)
    for t in tris:
        b.face([(ring[i, 0], y, ring[i, 1]) for i in t], (0, -1, 0), region)


def _shell_point(base, centre, i, t, eave_h, top_h, crown=0.0):
    """Point on meridian ``i`` at latitude t in [0, 1] (0 = eave, 1 = crown).

    Horizontal reach follows cos and height follows sin of the latitude angle, scaled
    to the footprint, so the shell meets the drum vertically-ish and closes smoothly."""
    th = t * math.pi / 2
    s = math.cos(th) * (1 - crown) + crown
    bx, bz = base[i % len(base)]
    cx, cz = centre
    return (cx + (bx - cx) * s, eave_h + (top_h - eave_h) * math.sin(th), cz + (bz - cz) * s)


def _normal(a, b, c):
    n = np.cross(np.subtract(b, a), np.subtract(c, a))
    ln = np.linalg.norm(n)
    return tuple(n / ln) if ln > 1e-9 else (0.0, 1.0, 0.0)


def _outward(p, centre, n):
    """Flip ``n`` so it points away from the dome axis / upward."""
    v = (p[0] - centre[0], 0.0, p[2] - centre[1])
    if v[0] * n[0] + v[2] * n[2] + 0.2 * n[1] < 0:
        return tuple(-x for x in n)
    return n


def ribbed_dome(b, pts, eave_h, top_h, ribs=24, wall='white', shell='silver_roof', rib='white',
                beam='granite', glazing='glass', y0=0.0, collide=True, shell_ring=None, crown=0.06, rib_depth=None):
    """Drum + shell + ribs on footprint ``pts`` (Builder-local xz).

    ``eave_h`` is the springing height (top of the drum), ``top_h`` the crown. The rib
    rhythm survives at every LOD; the far LOD just uses fewer shell segments.
    ``shell_ring`` pins the vault outline (e.g. an oval sub-dome over part of a wing);
    the rest of the footprint keeps a flat roof at the eave."""
    if top_h <= eave_h + 0.5:
        raise ValueError('dome crown must be above the eave')
    detail = getattr(b, 'detail', True)
    samples = 96 if detail else 48
    lat = 10 if detail else 5
    ribs = max(8, int(ribs))
    samples = max(samples, ribs * (2 if detail else 1))
    samples -= samples % ribs
    base, centre = dome_base(pts, samples, shell_ring)
    footprint = _ccw(_open_ring(pts))

    # Drum: the real footprint, with a glazed clerestory band just under the eave.
    band = min(2.2, max(0.0, (eave_h - y0) * 0.22))
    b.prism(footprint, y0, eave_h - band - y0, wall, cap_region=None, collide=collide, footing=True)
    if band > 0.3:
        for i in range(len(footprint)):
            a, c = footprint[i], footprint[(i + 1) % len(footprint)]
            q = [(a[0], eave_h - band, a[1]), (c[0], eave_h - band, c[1]), (c[0], eave_h, c[1]), (a[0], eave_h, a[1])]
            b.face(q, (c[1] - a[1], 0.0, a[0] - c[0]), glazing, lit=detail)

    # Eave ring beam: a 0.6 m deep band pushed 0.25 m out of the drum line, closed above and
    # below back to the drum so it reads (and bears) as one solid beam, not a floating ribbon.
    if detail:
        for i in range(len(footprint)):
            a, c = footprint[i], footprint[(i + 1) % len(footprint)]
            L = math.hypot(c[0] - a[0], c[1] - a[1])
            if L < 0.2:
                continue
            nx, nz = (c[1] - a[1]) / L, -(c[0] - a[0]) / L  # outward for a ccw ring
            o = 0.25
            lo, hi = eave_h - 0.6, eave_h
            ao, co = (a[0] + nx * o, a[1] + nz * o), (c[0] + nx * o, c[1] + nz * o)
            b.face([(ao[0], lo, ao[1]), (co[0], lo, co[1]), (co[0], hi, co[1]), (ao[0], hi, ao[1])], (nx, 0.0, nz), beam)
            b.face([(a[0], lo, a[1]), (c[0], lo, c[1]), (co[0], lo, co[1]), (ao[0], lo, ao[1])], (0, -1, 0), beam)
            b.face([(a[0], hi, a[1]), (c[0], hi, c[1]), (co[0], hi, co[1]), (ao[0], hi, ao[1])], (0, 1, 0), beam)

    # Shell. A flat lid seals any gap between the real drum and the resampled base.
    b.prism(footprint, eave_h - 0.02, 0.02, shell, cap_region=shell)
    n = len(base)
    for j in range(lat):
        t0, t1 = j / lat, (j + 1) / lat
        for i in range(n):
            p00 = _shell_point(base, centre, i, t0, eave_h, top_h, crown * t0)
            p10 = _shell_point(base, centre, i + 1, t0, eave_h, top_h, crown * t0)
            p11 = _shell_point(base, centre, i + 1, t1, eave_h, top_h, crown * t1)
            p01 = _shell_point(base, centre, i, t1, eave_h, top_h, crown * t1)
            nrm = _outward(p00, centre, _normal(p00, p10, p11))
            b.face([p00, p10, p11, p01], nrm, shell, tile=3.0)
            if collide and getattr(b, 'collide', False) and j % 2 == 0:
                b.hit.add_poly([b._xf(p) for p in (p00, p10, p11, p01)], b._xf_dir(nrm), None)
    # Crown cap (small lantern disc) closes the oculus left by ``crown``.
    top = [_shell_point(base, centre, i, 1.0, eave_h, top_h, crown) for i in range(n)]
    if crown >= 0.1 and detail:
        # ring-shaped crown: a raised compression ring around a flat roof-light disc
        ring_h = 0.6
        for i in range(n):
            a, c = top[i], top[(i + 1) % n]
            nrm = _outward(a, centre, (a[0] - centre[0], 0.0, a[2] - centre[1]))
            b.face([a, c, (c[0], c[1] + ring_h, c[2]), (a[0], a[1] + ring_h, a[2])], nrm, rib)
        inner = [(centre[0] + (p[0] - centre[0]) * 0.82, p[1] + ring_h, centre[1] + (p[2] - centre[1]) * 0.82) for p in top]
        for i in range(n):
            a, c = top[i], top[(i + 1) % n]
            b.face([(a[0], a[1] + ring_h, a[2]), (c[0], c[1] + ring_h, c[2]), inner[(i + 1) % n], inner[i]], (0, 1, 0), rib)
        # roof-light disc seated on the ring's inner edge (a few cm proud, not floating above it)
        b.face([(p[0], p[1] + 0.02, p[2]) for p in inner], (0, 1, 0), glazing)
    else:
        b.face(top, (0, 1, 0), beam)

    # Radial ribs: proud bands along every (n / ribs)-th meridian.
    step = n // ribs
    depth, half_w = (0.35, 0.35) if detail else (0.3, 0.45)
    if rib_depth is not None:
        depth = rib_depth
    for r in range(ribs):
        i = r * step
        prev = None
        for j in range(lat + 1):
            t = j / lat
            p = np.array(_shell_point(base, centre, i, t, eave_h, top_h, crown * t))
            ahead = np.array(_shell_point(base, centre, i, min(1.0, t + 0.02), eave_h, top_h, crown * min(1.0, t + 0.02)))
            behind = np.array(_shell_point(base, centre, i, max(0.0, t - 0.02), eave_h, top_h, crown * max(0.0, t - 0.02)))
            tangent = ahead - behind
            side = np.array(_shell_point(base, centre, i + 1, t, eave_h, top_h, crown * t)) - p
            side -= tangent * (side @ tangent) / max(tangent @ tangent, 1e-9)
            ln = np.linalg.norm(side)
            side = side / ln if ln > 1e-9 else np.array([1.0, 0.0, 0.0])
            nrm = np.array(_outward(tuple(p), centre, tuple(np.cross(tangent, side) / max(np.linalg.norm(np.cross(tangent, side)), 1e-9))))
            l_in, r_in = p - side * half_w, p + side * half_w
            l_out, r_out = l_in + nrm * depth, r_in + nrm * depth
            cur = (l_in, r_in, l_out, r_out, nrm, side)
            if prev is not None:
                pl_in, pr_in, pl_out, pr_out, pn, ps = prev
                b.face([pl_out, pr_out, r_out, l_out], tuple((pn + nrm) / 2), rib)
                b.face([pl_in, pl_out, l_out, l_in], tuple(-(ps + side) / 2), rib)
                b.face([pr_out, pr_in, r_in, r_out], tuple((ps + side) / 2), rib)
            prev = cur
    return dict(centre=centre, base=base, ribs=ribs, meridians=n)


def canopy(b, pts, deck_h, thickness=0.35, post=0.3, post_spacing=6.0, roof='silver_roof',
           fascia='white', post_region='steel', y0=0.0, collide=True):
    """Flat canopy slab over footprint ``pts`` at ``deck_h`` (underside), carried on two
    rows of posts set 0.6 m inside the long sides of the footprint's minimum rectangle."""
    ring = _ccw(_open_ring(pts))
    poly = Polygon(ring)
    b.prism(ring, deck_h, thickness, fascia, cap_region=roof, collide=collide)
    soffit(b, ring, deck_h, fascia)
    rect =list(poly.minimum_rotated_rectangle.exterior.coords)[:4]
    sides = sorted(((math.dist(rect[k], rect[(k + 1) % 4]), rect[k], rect[(k + 1) % 4]) for k in range(4)),
                   key=lambda s: -s[0])[:2]
    posts = []
    for L, a, c in sides:
        u = ((c[0] - a[0]) / L, (c[1] - a[1]) / L)
        nx, nz = -u[1], u[0]
        mid = Point(a[0] + u[0] * L / 2 + nx * 0.6, a[1] + u[1] * L / 2 + nz * 0.6)
        if not poly.contains(mid):
            nx, nz = -nx, -nz
        count = max(2, int(L // post_spacing) + 1)
        for k in range(count):
            s = 0.6 + (L - 1.2) * k / (count - 1)
            px, pz = a[0] + u[0] * s + nx * 0.6, a[1] + u[1] * s + nz * 0.6
            if not poly.buffer(-0.2).contains(Point(px, pz)):
                # irregular (L/Z-shaped) footprints: pull the post in under the slab if it is close
                core = poly.buffer(-0.5)
                if core.is_empty or core.distance(Point(px, pz)) > 3.0:
                    continue
                snap = core.exterior.interpolate(core.exterior.project(Point(px, pz))) if core.geom_type == 'Polygon' else None
                if snap is None or any(math.dist((snap.x, snap.y), q) < 2.0 for q in posts):
                    continue
                px, pz = snap.x, snap.y
            h = post / 2
            b.prism([(px - h, pz - h), (px + h, pz - h), (px + h, pz + h), (px - h, pz + h)], y0,
                    deck_h - y0, post_region, collide=collide, footing=True)
            posts.append((px, pz))
    return dict(posts=posts)
