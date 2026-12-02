"""Acceptance checks for 桂林中学·临桂校区 (IDOK-758).

1. Every surveyed building is in the model: a horizontal section of the lod0 mesh
   2 m above each building's base matches its IDOK-757 outline. Deviation = 95th
   percentile of the two-way point-to-outline distance (sampled every 0.25 m) <= 1.5 m;
   the maximum and the mean (symmetric difference / perimeter) are reported too.
2. No generated world building is left inside the cull region (``replace`` polygon),
   using the same building pipeline and landmark layout as ``npm run world``.
3. The track's outer edge (union of its surface triangles) matches the surveyed ring (P95 <= 2 m).
Prints one JSON report; exits 1 on any failure.
"""
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'landmarks'))

import numpy as np
import trimesh
from shapely import STRtree
from shapely.geometry import MultiPolygon, Polygon, box
from shapely.ops import unary_union

import guizhong_lingui as G

TOL_BUILDING = 1.5
TOL_TRACK = 2.0


def lod0_mesh(path):
    scene = trimesh.load_scene(path, process=False)
    meshes = []
    for node in scene.graph.nodes_geometry:
        if not node.startswith('lod0'):
            continue
        transform, geom = scene.graph[node]
        m = scene.geometry[geom].copy()
        m.apply_transform(transform)
        meshes.append(m)
    return trimesh.util.concatenate(meshes)


def section(mesh, y, region):
    """Polygons of the mesh cut at height y, clipped to a search window."""
    sl = mesh.section(plane_origin=[0, y, 0], plane_normal=[0, 1, 0])
    if sl is None:
        return Polygon()
    segs = []
    for e in sl.entities:
        pts = sl.vertices[e.points]
        segs.extend(zip(pts[:-1], pts[1:]))
    from shapely.geometry import LineString
    from shapely.ops import polygonize, unary_union as uu
    ls = [LineString([(a[0], a[2]), (b[0], b[2])]) for a, b in segs]
    ls = [l for l in ls if l.intersects(region)]
    polys = list(polygonize(uu(ls))) if ls else []
    return unary_union(polys) if polys else Polygon()


def deviation(model, ref, step=0.25):
    """(p95, max, mean) two-way distance between two shapes' outlines (exteriors only)."""
    def ext(g):
        g = g.buffer(0.3, join_style=2).buffer(-0.3, join_style=2)
        parts = [p for p in getattr(g, 'geoms', [g]) if p.area > 1]
        return unary_union([Polygon(p.exterior) for p in parts])
    m, r = ext(model), ext(ref)
    if m.is_empty:
        return None, None, None
    def samples(g):
        out = []
        for p in getattr(g, 'geoms', [g]):
            line = p.exterior
            out += [line.interpolate(t) for t in np.arange(0, line.length, step)]
        return out
    d = [r.boundary.distance(q) for q in samples(m)] + [m.boundary.distance(q) for q in samples(r)]
    return float(np.percentile(d, 95)), float(max(d)), float(m.symmetric_difference(r).area / r.length)


def main():
    campus = G.Campus()
    ground = G.CampusGround(campus.raised(), G.world_base())
    report = dict(buildings=[], failures=[])
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / 'guizhong_lingui.glb'
        import contextlib, io
        with contextlib.redirect_stdout(io.StringIO()):
            G.export(path, campus)
        mesh = lod0_mesh(path)
    for rec in campus.buildings():
        ring = campus.poly(rec['ring'], rec.get('holes') or ())
        if rec['group'] in ('corridor', 'gate'):
            y = max(ground.ground(x, z) for x, z in ring.exterior.coords) + float(rec['eave_h']) - 0.15
        else:
            y = min(ground.ground(x, z) for x, z in ring.exterior.coords) + 2.0
        cut = section(mesh, y, ring.buffer(3.0))
        cut = cut.intersection(ring.buffer(3.0))
        # A section at 2 m also slices neighbouring blocks that share a wall; keep the parts over this footprint.
        parts = [p for p in getattr(cut, 'geoms', [cut]) if not p.is_empty and p.intersection(ring).area > 0.3 * p.area]
        shape = unary_union(parts) if parts else Polygon()
        ref = ring
        if rec['group'] == 'gym':
            for dome in campus.data.get('domes', []):
                if dome.get('host') == rec['id']:
                    ref = ring.union(campus.poly(dome['ring']))
        p95, dmax, mean = deviation(shape, ref) if not shape.is_empty else (None, None, None)
        row = dict(id=rec['id'], name=rec['name'], p95M=None if p95 is None else round(p95, 2),
                   maxM=None if dmax is None else round(dmax, 2), meanM=None if mean is None else round(mean, 2))
        report['buildings'].append(row)
        if p95 is None or p95 > TOL_BUILDING:
            report['failures'].append(f"{rec['id']} footprint deviation P95 {row['p95M']} m > {TOL_BUILDING}")
    t = campus.data['track']
    outer = campus.poly(t['outer'])
    tris = mesh.triangles
    ys = tris[:, :, 1]
    flat = (ys.min(axis=1) > 0.05) & (ys.max(axis=1) < 0.07)
    from shapely.geometry import Polygon as P
    surface = unary_union([P(tri[:, ::2]) for tri in tris[flat] if P(tri[:, ::2]).intersects(outer.buffer(3))])
    surface = surface.intersection(outer.buffer(3))
    p95, dmax, _ = deviation(surface, outer) if not surface.is_empty else (None, None, None)
    report['trackOuter'] = dict(p95M=None if p95 is None else round(p95, 2), maxM=None if dmax is None else round(dmax, 2))
    if p95 is None or p95 > TOL_TRACK:
        report['failures'].append(f'track outer deviation P95 {p95} m > {TOL_TRACK}')
    report['buildingCount'] = dict(model=len(report['buildings']), survey=len(campus.buildings()))

    # Residual world buildings inside the cull region, from the world's own building pipeline.
    from common import ll2xz
    from features import buildings
    from landmark_layout import Layout
    layout = Layout()
    cull = Polygon([ll2xz(lat, lon) for lon, lat in campus.data['coverage']])
    bounds = box(*cull.buffer(60).bounds)
    footprints, _ = buildings(bounds, lambda east, south: 0, STRtree([]), layout)
    left = [f for f in footprints if f.intersects(cull) and f.intersection(cull).area > 0.5 * f.area]
    report['residualWorldBuildings'] = len(left)
    if left:
        report['failures'].append(f'{len(left)} world buildings left inside the cull region')
    print(json.dumps(report, ensure_ascii=False))
    return 1 if report['failures'] else 0


if __name__ == '__main__':
    sys.exit(main())
