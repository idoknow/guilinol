"""Guilin Station after the 2021 refurbishment. All survey rings are project metres."""

import json
import math
from pathlib import Path
import sys

import numpy as np
from shapely import from_wkb
from PIL import Image, ImageDraw
from shapely import constrained_delaunay_triangles, get_parts, union_all
from shapely.geometry import LineString, Point, Polygon
from shapely.affinity import affine_transform, translate

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import ll2xz, load_osm
from features import area, points
from seam_streets import Streets
from m26_16_kit import export_landmark_glb, get_font
from station_site import CENTER, ROOT, canopy_stations, footprints
from uni_kit import ccw, edges, fin, quad, slab
from world_surface import LandmarkSurface, Surface

RAILWAY_STYLE = json.loads((ROOT / "pipeline/railway-style.json").read_text(encoding='utf-8'))
STYLE = RAILWAY_STYLE["station"]
LEVELS = RAILWAY_STYLE["stationLevels"]
NAME = "guilin_station"


def local(poly):
    return translate(poly, -CENTER[0], -CENTER[1])


def facade(b, polygon, height, curtain=False):
    ring = ccw(polygon.exterior.coords)
    top = max(b.grade(*p) for p in ring) + height
    floor = LEVELS["hallFloor"] - b.surface.y
    if not curtain:
        sill, head = top - 4.0, top - 1.65
        base = min(b.grade(*p) for p in ring) - 0.045
        b.prism(ring, base, sill - base, "wall", collide=True, footing=True)
        b.prism(ring, head, top - head, "wall", cap_region="roof")
        for _, a, end, length, unit, normal in edges(ring, min_len=0.05):
            unit, normal = np.asarray(unit), np.asarray(normal)
            last = a
            for center in np.arange(4, length - 2, 6.5):
                left, right = a + unit * (center - 1.45), a + unit * (center + 1.45)
                quad(b, last, left, sill, head, 0, normal, "wall")
                quad(b, left, right, sill, head, -0.22, normal, "glass")
                if b.detail:
                    quad(b, left, left - 0.22 * normal, sill, head, 0, unit, "wall")
                    quad(b, right, right - 0.22 * normal, sill, head, 0, -unit, "wall")
                last = right
            quad(b, last, end, sill, head, 0, normal, "wall")
            b.hit_quad([(p[0], h, p[1]) for p, h in
                        ((a, sill), (end, sill), (end, top), (a, top))],
                       (normal[0], 0, normal[1]))
        return top

    # Cut the three passages through both the visible shell and its collision mesh.
    _, a, _, length, unit, normal = max(
        (e for e in edges(ring) if e[-1][0] > 0.8), key=lambda e: e[3]
    )
    unit, normal = np.asarray(unit), np.asarray(normal)
    portals = []
    lintel = floor + STYLE["entryHeight"]
    for fraction in (0.18, 0.50, 0.82):
        mid = a + unit * length * fraction
        axis = LineString([mid + normal * 5, mid - normal * 100])
        portals.append(axis.buffer(STYLE["entryWidth"] / 2, cap_style="flat"))
        # Fixed glazed sidelights frame a clear double-door opening.
        for side in (-1, 1):
            jamb = mid + unit * side * (STYLE["entryWidth"] / 2 - 1.05)
            p0, p1 = jamb - unit, jamb + unit
            quad(b, p0, p1, floor, lintel, -0.35, normal, "glass")
            quad(b, p0, p1, floor + 3.2, floor + 3.33, -0.32, normal, "frame")
            b.hit_quad([(p[0] - normal[0] * 0.35, h, p[1] - normal[1] * 0.35)
                        for p, h in ((p0, floor), (p1, floor), (p1, lintel), (p0, lintel))],
                       (normal[0], 0, normal[1]))
        if b.detail:
            slab(b, mid - unit * 5.5, mid + unit * 5.5,
                 lintel, 0.24, 1.3, normal, "frame")
    for pier in get_parts(polygon.difference(union_all(portals))):
        b.prism(pier.exterior.coords, 0, lintel, "wall", collide=True, footing=True)
    b.prism(ring, lintel, top - lintel, "wall", cap_region="roof")
    for clipped in get_parts(polygon.intersection(union_all(portals))):
        for tri in constrained_delaunay_triangles(clipped).geoms:
            b.face([(x, lintel, z) for x, z in list(tri.exterior.coords)[:3]],
                   (0, -1, 0), "soffit")
    # Continuous blue wayfinding band across the entrance front, as in the reference photos (IDOK-1259).
    fu, fn = np.asarray(unit), np.asarray(normal)
    segments = max(1, round(length / 9.0))
    for i in range(segments):
        p0 = a + fu * (length * i / segments) + fn * 0.10
        p1 = a + fu * (length * (i + 1) / segments) + fn * 0.10
        b.face([(p0[0], lintel - 1.0, p0[1]), (p1[0], lintel - 1.0, p1[1]),
                (p1[0], lintel - 0.02, p1[1]), (p0[0], lintel - 0.02, p0[1])],
               (fn[0], 0, fn[1]), "band",
               uvs=[(1.0, 1.0), (0.0, 1.0), (0.0, 0.0), (1.0, 0.0)])
    # Zhuang-brocade frieze on the upper white stone wall; the photos show no glazing up there.
    # One full lattice tile per ~1.35 m segment with explicit UVs — a single long quad would
    # stretch a partial tile instead of repeating the pattern.
    for _, a, end, length, unit, normal in edges(ring):
        if abs(normal[0]) < 0.8 or length < 60:
            continue
        unit, normal = np.asarray(unit), np.asarray(normal)
        start, stop = a + unit * 2, end - unit * 2
        span = length - 4
        tiles = max(1, round(span / 1.35))
        for i in range(tiles):
            p0 = start + unit * (span * i / tiles) + normal * 0.07
            p1 = start + unit * (span * (i + 1) / tiles) + normal * 0.07
            b.face([(p0[0], floor + 7.3, p0[1]), (p1[0], floor + 7.3, p1[1]),
                    (p1[0], floor + 8.6, p1[1]), (p0[0], floor + 8.6, p0[1])],
                   (normal[0], 0, normal[1]), "frieze",
                   uvs=[(1.0, 1.0), (0.0, 1.0), (0.0, 0.0), (1.0, 0.0)])
    return top


def plinth(b, x, z, width, top, floor=None):
    half = width / 2
    ring = [(x - half, z - half), (x + half, z - half),
            (x + half, z + half), (x - half, z + half)]
    if floor is None:
        low = min(b.grade(*p) for p in ring) - 0.05
        b.prism(ring, low, max(0.05, top - low), "frame", footing=True)
    else:
        b.prism(ring, floor, max(0.05, top - floor), "frame", footing=False)


def _iter_lines(geom):
    if geom is None or geom.is_empty:
        return
    if geom.geom_type in ("LineString", "LinearRing"):
        if len(geom.coords) >= 2:
            yield geom
    elif hasattr(geom, "geoms"):
        for part in geom.geoms:
            yield from _iter_lines(part)


def _frame_underpass(underpass, mid, front):
    if underpass is None or underpass.is_empty:
        return None
    ln = math.hypot(front[0], front[1])
    nx, nz = (front[0] / ln, front[1] / ln) if ln > 1e-9 else (0.0, 1.0)
    return affine_transform(
        underpass,
        [nz, -nx, nx, nz, -(mid[0] * nz - mid[1] * nx), -(mid[0] * nx + mid[1] * nz)],
    )


def platform(b, poly, underpass=None):
    ring = ccw(poly.exterior.coords)
    _, a, end, length, u, normal = max(edges(ring), key=lambda edge: edge[3])
    width = poly.area / length
    front = np.array(normal)
    # Frame X follows the long axis; all columns stay on the OSM platform.
    mid = np.array(poly.centroid.coords[0])
    old = b.set_frame((mid[0], 0, mid[1]), front)
    # The corridor produces a level 1.25 m platform above the station railhead.
    platform_y = LEVELS["hallFloor"] + LEVELS["platformRise"] - b.surface.y
    girder_y = platform_y - LEVELS["platformHeight"]
    x_min, x_max = -length / 2 + 0.45, length / 2 - 0.45
    along = list(
        np.linspace(x_min, x_max, math.ceil(length / (12 if b.detail else 36)) + 1)
    )
    half = width / 2 - 0.35
    # In tile 96_46 (z >= 1792), the baked tile renders the un-inset ±width/2 platform curbs ~3 m below
    # platform_y; extending the south-tile vertical wall slightly outside ±width/2 encloses those sunken
    # curbs completely so no mid-air dark band or bottom Z-fighting pokes through Platform 0's east face.
    south_half = width / 2 + 0.08
    clear_underpass = (
        underpass.buffer(-0.30, join_style="mitre")
        if underpass is not None and not underpass.is_empty
        else None
    )
    local_underpass = _frame_underpass(underpass, mid, front)
    local_clear = _frame_underpass(clear_underpass, mid, front)
    tile_seam = _frame_underpass(
        LineString([(-500.0, 1792.0 - CENTER[1]), (500.0, 1792.0 - CENTER[1])]),
        mid,
        front,
    )
    cuts = []
    if local_clear is not None and not local_clear.is_empty:
        boundary = local_clear.boundary
        for z_line in (-south_half, -half, 0.0, half, south_half):
            hits = LineString([(x_min, z_line), (x_max, z_line)]).intersection(boundary)
            for part in get_parts(hits):
                if part.geom_type == "Point":
                    cuts.append(part.x)
                elif part.geom_type == "LineString":
                    cuts.extend(c[0] for c in part.coords)
    if tile_seam is not None and not tile_seam.is_empty:
        for z_line in (-half, 0.0, half):
            hits = LineString([(x_min, z_line), (x_max, z_line)]).intersection(tile_seam)
            for part in get_parts(hits):
                if part.geom_type == "Point":
                    cuts.append(part.x)
    if cuts:
        merged = sorted(along + [cx for cx in cuts if x_min < cx < x_max])
        along = [merged[0]]
        for cx in merged[1:]:
            if cx - along[-1] > 0.05:
                along.append(cx)
            elif any(abs(cx - cut) < 1e-6 for cut in cuts):
                along[-1] = cx

    def in_clear(x_val, z_val):
        return (
            local_clear is not None
            and not local_clear.is_empty
            and local_clear.covers(Point(x_val, z_val))
        )

    def emit_abutment(x_cut, normal_x, cur_half):
        y_top = platform_y + 0.025
        y_bot = girder_y - 0.30
        b.face(
            [
                (x_cut, y_top, -cur_half),
                (x_cut, y_top, cur_half),
                (x_cut, y_bot, cur_half),
                (x_cut, y_bot, -cur_half),
            ],
            (normal_x, 0, 0),
            "soffit",
        )

    def emit_side_return(x_cut, normal_x, side, cur_half):
        # 0.35 m vertical pilaster return closing the portal corner squarely onto the recessed concrete abutment.
        z_out = side * cur_half
        z_in = side * (cur_half - 0.35)
        y_top = platform_y + 0.025
        y_sh = y_top - 0.22
        y_bot = min(b.grade(x_cut, z_out), b.grade(x_cut, z_in)) - 0.08
        b.face(
            [(x_cut, y_top, z_out), (x_cut, y_top, z_in), (x_cut, y_sh, z_in), (x_cut, y_sh, z_out)],
            (normal_x, 0, 0),
            "frame",
        )
        b.face(
            [(x_cut, y_sh, z_out), (x_cut, y_sh, z_in), (x_cut, y_bot, z_in), (x_cut, y_bot, z_out)],
            (normal_x, 0, 0),
            "soffit",
        )

    prev_x = along[0]
    prev_bridged = None
    prev_south_tile = None
    prev_side_bridged = [None, None]
    for x in along[1:]:
        xm = (prev_x + x) / 2
        in_south_tile = all(
            CENTER[1] + b.xf((xm, 0, z_val))[2] >= 1792.0 for z_val in (-half, half)
        )
        cur_half = south_half if in_south_tile else half
        previous = [(prev_x, platform_y + 0.025, -cur_half), (prev_x, platform_y + 0.025, cur_half)]
        row = [(x, platform_y + 0.025, -cur_half), (x, platform_y + 0.025, cur_half)]
        bridged = any(in_clear(xm, z_val) for z_val in (-cur_half, 0.0, cur_half))
        if prev_south_tile is not None and in_south_tile != prev_south_tile:
            # Close the small width step right at the 96_45 / 96_46 tile border (z = 1792 m).
            step_nx = -1 if in_south_tile else 1
            y_top = platform_y + 0.025
            y_sh = y_top - 0.22
            for side in (-1, 1):
                z0, z1 = side * half, side * south_half
                yb = min(b.grade(prev_x, z0), b.grade(prev_x, z1)) - 0.08
                b.face([(prev_x, y_top, z0), (prev_x, y_top, z1), (prev_x, y_sh, z1), (prev_x, y_sh, z0)], (step_nx, 0, 0), "frame")
                b.face([(prev_x, y_sh, z0), (prev_x, y_sh, z1), (prev_x, yb, z1), (prev_x, yb, z0)], (step_nx, 0, 0), "soffit")
        prev_south_tile = in_south_tile
        if prev_bridged is not None and bridged != prev_bridged:
            # Close the embankment underside where the platform enters/exits the underpass span.
            emit_abutment(prev_x, 1 if bridged else -1, cur_half)
        prev_bridged = bridged

        # Evaluate each side wall independently against the abutment-inset corridor so skewed portal
        # corners (especially NE & SE on Platform 0) stay solid down to ground right up to the abutment face.
        for slot, (index, side) in enumerate(((0, -1), (1, 1))):
            p, q = previous[index], row[index]
            side_bridged = in_clear(xm, p[2])
            if prev_side_bridged[slot] is not None and side_bridged != prev_side_bridged[slot]:
                emit_side_return(prev_x, 1 if side_bridged else -1, side, cur_half)
            prev_side_bridged[slot] = side_bridged
            if side_bridged:
                girder_top = platform_y + 0.025 - 0.22
                b.face(
                    [p, q, (q[0], girder_top, q[2]), (p[0], girder_top, p[2])],
                    (0, 0, side),
                    "frame",
                )
                b.face(
                    [
                        (p[0], girder_top, p[2]),
                        (q[0], girder_top, q[2]),
                        (q[0], girder_y, q[2]),
                        (p[0], girder_y, p[2]),
                    ],
                    (0, 0, side),
                    "soffit",
                )
            elif in_south_tile:
                y_sh_p, y_sh_q = p[1] - 0.22, q[1] - 0.22
                y_bp, y_bq = b.grade(p[0], p[2]) - 0.08, b.grade(q[0], q[2]) - 0.08
                b.face([p, q, (q[0], y_sh_q, q[2]), (p[0], y_sh_p, p[2])], (0, 0, side), "frame")
                b.face(
                    [(p[0], y_sh_p, p[2]), (q[0], y_sh_q, q[2]), (q[0], y_bq, q[2]), (p[0], y_bp, p[2])],
                    (0, 0, side),
                    "soffit",
                )
            else:
                toe_z = p[2] + side * 0.25

                def base(vertex):
                    return (vertex[0], b.grade(vertex[0], toe_z) - 0.04, toe_z)

                def shoulder(vertex):
                    return (vertex[0], max(base(vertex)[1], vertex[1] - 0.22), vertex[2])

                b.face([p, q, shoulder(q), shoulder(p)], (0, 0, side), "frame")
                b.face(
                    [shoulder(p), shoulder(q), base(q), base(p)], (0, 0.4, side), "soffit"
                )
        if bridged or in_south_tile:
            # In tile 96_46 (z >= 1792) and across the underpass span, cap the platform flush at
            # platform_y (155.05 m) so the bridged span joins seamlessly with the adjacent platform
            # without a step or gap while leaving 96_45's baked platform surface untouched.
            deck_top = [
                (pt[0], platform_y, pt[2])
                for pt in (previous[0], row[0], row[1], previous[1])
            ]
            b.face(deck_top, (0, 1, 0), "frame", street_role="sidewalk")
            b.hit_quad(deck_top, (0, 1, 0))
        if bridged:
            b.face(
                [(pt[0], girder_y, pt[2]) for pt in (previous[0], previous[1], row[1], row[0])],
                (0, -1, 0),
                "soffit",
            )
        prev_x = x
    for x_end, end_nx in ((along[0], -1), (along[-1], 1)):
        if all(CENTER[1] + b.xf((x_end, 0, z_val))[2] >= 1792.0 for z_val in (-half, half)):
            y_top = platform_y + 0.025
            y_sh = y_top - 0.22
            y_b0 = b.grade(x_end, -south_half) - 0.08
            y_b1 = b.grade(x_end, south_half) - 0.08
            b.face(
                [(x_end, y_top, -south_half), (x_end, y_top, south_half), (x_end, y_sh, south_half), (x_end, y_sh, -south_half)],
                (end_nx, 0, 0),
                "frame",
            )
            b.face(
                [(x_end, y_sh, -south_half), (x_end, y_sh, south_half), (x_end, y_b1, south_half), (x_end, y_b0, -south_half)],
                (end_nx, 0, 0),
                "soffit",
            )
    positions = canopy_stations(length, STYLE["columnSpacing"])
    levels = [platform_y + STYLE["canopyHeight"]] * len(positions)
    for i, (x, y) in enumerate(zip(positions, levels)):
        base = platform_y + 0.11
        on_bridge = (
            local_underpass is not None
            and not local_underpass.is_empty
            and Point(x, 0.0).buffer(STYLE["columnPlinth"]).intersects(local_underpass)
        )
        plinth(b, x, 0, STYLE["columnPlinth"], base, floor=platform_y - 0.25 if on_bridge else None)
        b.cylinder_y(x, base, y - base, 0, 0.30, "wall", sections=8, collide=True)
        if i:
            prev, py = positions[i - 1], levels[i - 1]
            w = width * 0.47
            for side in (-1, 1):
                edge = side * w
                b.face(
                    [
                        (prev, py, 0),
                        (x, y, 0),
                        (x, y + 0.42, edge),
                        (prev, py + 0.42, edge),
                    ],
                    (0, 1, 0),
                    "roof",
                )
                b.face(
                    [
                        (prev, py - 0.22, 0),
                        (x, y - 0.22, 0),
                        (x, y + 0.20, edge),
                        (prev, py + 0.20, edge),
                    ],
                    (0, -1, 0),
                    "wall",
                )
                b.face(
                    [
                        (prev, py + 0.20, edge),
                        (x, y + 0.20, edge),
                        (x, y + 0.42, edge),
                        (prev, py + 0.42, edge),
                    ],
                    (0, 0, side),
                    "frame",
                )
    b.restore_frame(old)


def platform_access(b, streets):
    # Join the north exit forecourt to the east edge of the first platform.
    x, z = -2247.05 - CENTER[0], 1749.50 - CENTER[1]
    outward = np.array([0.993, -0.118])
    along = np.array([0.118, 0.993])
    rows = []
    for inset in (-1.5, 1.2, 11):
        row = []
        for side in (-2, 2):
            px, pz = np.asarray((x, z)) + inset * outward + side * along
            if inset <= 1.2:
                height = LEVELS["hallFloor"] + LEVELS["platformRise"]
            else:
                height, _ = streets.at(px + CENTER[0], pz + CENTER[1])
            row.append((px, height - b.surface.y + 0.025, pz))
        rows.append(row)
    for near, far in zip(rows, rows[1:]):
        floor = [near[0], near[1], far[1], far[0]]
        b.face(floor, (0, 1, 0), "frame", street_role="sidewalk")
        b.hit_quad(floor, (0, 1, 0))
        for index, side in ((0, -1), (1, 1)):
            a, c = near[index], far[index]
            wall = [a, c, (c[0], b.grade(c[0], c[2]) - 0.04, c[2]),
                    (a[0], b.grade(a[0], a[2]) - 0.04, a[2])]
            b.face(wall, (side * along[0], 0, side * along[1]), "frame")


def track_limits(ways, platforms):
    """Pedestrian collision at the rolling-stock envelope below the bridge deck."""
    extent = union_all(platforms).convex_hull.buffer(5)
    beds = []
    for way in ways.values():
        if way.get("tags", {}).get("railway") != "rail":
            continue
        line = local(LineString(points(way)))
        if extent.intersects(line):
            beds.append(line.buffer(1.7).intersection(extent))
    return union_all(beds)


def underpass_corridor(ways, yard):
    """Clearance corridor for underpasses crossing below the station rail yard."""
    from railways import road_radius

    crossings = json.loads((ROOT / "docs/railway-crossings.json").read_text(encoding='utf-8'))
    search_zone = yard.buffer(30)
    expected_ids = set()
    for row in crossings:
        if row.get("type") != "rail_over" or row.get("status") == "construction_unverified":
            continue
        lat, lon = row.get("lat"), row.get("lon")
        if lat is None or lon is None:
            continue
        wx, wz = ll2xz(lat, lon)
        if search_zone.covers(Point(wx - CENTER[0], wz - CENTER[1])):
            expected_ids.add(row["road"])
    if not expected_ids:
        raise RuntimeError(
            "guilin_station: no active rail_over crossings found near station yard in docs/railway-crossings.json"
        )
    missing = sorted(rid for rid in expected_ids if rid not in ways)
    if missing:
        raise RuntimeError(
            f"guilin_station: underpass road way(s) missing from OSM snapshot: {missing}"
        )
    roads = []
    for rid in sorted(expected_ids):
        way = ways[rid]
        zone = local(LineString(points(way))).buffer(
            max(4.5, road_radius(way["tags"]) + 1.5), cap_style="flat"
        )
        if yard.intersects(zone):
            roads.append(zone)
    if not roads:
        raise RuntimeError(
            f"guilin_station: none of expected underpass road way(s) {sorted(expected_ids)} intersect station yard"
        )
    return union_all(roads)


def underpass_abutments(b, underpass, platforms, track_envelope):
    """Concrete retaining abutment walls sealing the rail/platform embankments along both sides of the underpass."""
    if underpass is None or underpass.is_empty:
        return
    rail_y = (
        LEVELS["hallFloor"]
        + LEVELS["platformRise"]
        - LEVELS["platformHeight"]
        - b.surface.y
    )
    # Tuck the concrete abutments 0.05 m inside the OSM platform edge (which sits 0.13 m inside
    # Platform 0's south-tile east wall at `width/2 + 0.08`, overlapped 0.22 m by its 0.35 m corner
    # return pilaster) so zero white concrete face protrudes outside Platform 0's east wall.
    inset_platforms = [p.buffer(-0.05) for p in platforms]
    inset_platforms = [p for p in inset_platforms if not p.is_empty]
    yard = union_all([*inset_platforms, track_envelope.buffer(6.5)])
    # Between Platforms 0 & 3 (including Track 1), raise the thin front coping flush with the
    # platform girder underside (rail_y - 0.01) so low underpass views cannot peek through to
    # ballast/sleepers; across the open western tracks, keep it below the -0.22 m ballast top.
    platform_zone = union_all([platforms[0], platforms[3]]).buffer(4.5)
    for poly in get_parts(underpass):
        if poly.geom_type != "Polygon" or poly.is_empty:
            continue
        center = poly.centroid
        coords = list(poly.exterior.coords)
        for (x0, z0), (x1, z1) in zip(coords, coords[1:]):
            seg = LineString([(x0, z0), (x1, z1)])
            if seg.length < 40:
                continue
            ux, uz = (x1 - x0) / seg.length, (z1 - z0) / seg.length
            # Normal pointing INTO the underpass corridor (toward this polygon's centroid).
            nx, nz = -uz, ux
            mid_x, mid_z = (x0 + x1) / 2, (z0 + z1) / 2
            if (center.x - mid_x) * nx + (center.y - mid_z) * nz < 0:
                nx, nz = -nx, -nz
            # Place front concrete face 0.30 m inside corridor (clear of sidewalks, covering platform curbs
            # and clipped embankment ends) with 0.90 m solid bridge seat tucked beneath the -0.48 m ballast shoulder.
            inward = 0.30
            depth = 0.90
            front_line = LineString([
                (x0 + nx * inward, z0 + nz * inward),
                (x1 + nx * inward, z1 + nz * inward),
            ])
            back_line = LineString([
                (x0 + nx * (inward - depth), z0 + nz * (inward - depth)),
                (x1 + nx * (inward - depth), z1 + nz * (inward - depth)),
            ])
            back_span = back_line.intersection(yard)
            back_endpoints = [
                pt for part in _iter_lines(back_span) for pt in (part.coords[0], part.coords[-1])
            ]
            for part in _iter_lines(front_line.intersection(yard)):
                f_pts = list(part.segmentize(6).coords)
                b_pts = [(x - nx * depth, z - nz * depth) for x, z in f_pts]
                # Snap the back-edge end vertices onto the inset yard boundary so skewed platform corners
                # never protrude past Platform 0's east wall along the back of the abutment.
                if back_endpoints:
                    for idx in (0, -1):
                        bx0, bz0 = b_pts[idx]
                        nearest = min(
                            back_endpoints,
                            key=lambda p: (p[0] - bx0) ** 2 + (p[1] - bz0) ** 2,
                        )
                        if math.hypot(nearest[0] - bx0, nearest[1] - bz0) < 2.0:
                            b_pts[idx] = nearest
                for i in range(len(f_pts) - 1):
                    (ax, az), (bx, bz) = f_pts[i], f_pts[i + 1]
                    (bax, baz), (bbx, bbz) = b_pts[i], b_pts[i + 1]
                    ya = b.grade(ax, az) - 0.25
                    yb = b.grade(bx, bz) - 0.25
                    in_plat = platform_zone.intersects(LineString([(ax, az), (bx, bz)]))
                    front_top = rail_y - (0.01 if in_plat else 0.23)
                    # Horizontal bridge seat sits at rail_y - 0.52 (below -0.48 m ballast shoulders) so it never peeks through.
                    seat_top = rail_y - 0.52
                    cope = seat_top - 0.24
                    # Main concrete abutment wall + upper coping band facing the underpass
                    b.face([(ax, ya, az), (bx, yb, bz), (bx, cope, bz), (ax, cope, az)], (nx, 0, nz), "roof")
                    b.face([(ax, cope, az), (bx, cope, bz), (bx, front_top, bz), (ax, front_top, az)], (nx, 0, nz), "frame")
                    b.hit_quad([(ax, ya, az), (bx, yb, bz), (bx, front_top, bz), (ax, front_top, az)], (nx, 0, nz))
                    # Solid bridge-seat top cap tucked below the ballast shoulders behind the front coping
                    b.face([(ax, seat_top, az), (bx, seat_top, bz), (bbx, seat_top, bbz), (bax, seat_top, baz)], (0, 1, 0), "frame")
                # Close the east/west wing ends of the abutment wall
                for idx, end_dir in ((0, -1.0), (-1, 1.0)):
                    ex, ez = f_pts[idx]
                    bex, bez = b_pts[idx]
                    ye = min(b.grade(ex, ez), b.grade(bex, bez)) - 0.25
                    # Under Platform 0, bring the recessed wing face flush up to the platform girder underside
                    # (rail_y - 0.01) so there is no half-height notch at seat_top; at the open west end stay at seat_top.
                    wing_top = (
                        rail_y - 0.01
                        if platform_zone.intersects(Point(ex, ez))
                        else rail_y - 0.52
                    )
                    b.face(
                        [(ex, ye, ez), (bex, ye, bez), (bex, wing_top, bez), (ex, wing_top, ez)],
                        (end_dir * ux, 0, end_dir * uz),
                        "roof",
                    )


def block_tracks(b, envelope, underpass=None):
    fence_top = LEVELS["hallFloor"] + LEVELS["platformRise"] + 2.2 - b.surface.y
    rail_base = (
        LEVELS["hallFloor"]
        + LEVELS["platformRise"]
        - LEVELS["platformHeight"]
        - b.surface.y
    )

    def emit_line(line, lift_to_rail):
        coordinates = list(line.segmentize(8).coords)
        for (x, z), (xx, zz) in zip(coordinates, coordinates[1:]):
            low, far = b.grade(x, z) - 0.08, b.grade(xx, zz) - 0.08
            if lift_to_rail:
                low, far = max(low, rail_base), max(far, rail_base)
            b.hit_quad(
                [
                    (x, low, z),
                    (xx, far, zz),
                    (xx, max(far + 2.2, fence_top), zz),
                    (x, max(low + 2.2, fence_top), z),
                ],
                (zz - z, 0, x - xx),
            )

    has_underpass = underpass is not None and not underpass.is_empty
    for polygon in get_parts(envelope):
        for ring in [polygon.exterior, *polygon.interiors]:
            line = LineString(ring.coords)
            if not has_underpass or not line.intersects(underpass):
                emit_line(line, False)
                continue
            for part in _iter_lines(line.difference(underpass)):
                emit_line(part, False)
            for part in _iter_lines(line.intersection(underpass)):
                emit_line(part, True)


def station_geometry():
    if not (ROOT/'raw').exists():
        document=json.loads((ROOT/'pipeline/data/landmarks/guilin_station.json').read_bytes())
        underpass = (
            from_wkb(bytes.fromhex(document["underpass_clearance"]))
            if "underpass_clearance" in document
            else Polygon()
        )
        return ([from_wkb(bytes.fromhex(value)) for value in document['platforms']],
                *(from_wkb(bytes.fromhex(document[key])) for key in ('track_envelope','annex','bus_shelter')),
                underpass)
    ways = {e["id"]: e for e in load_osm() if e["type"] == "way"}
    platforms = [local(area(ways[i])) for i in range(376029417, 376029421)]
    track_envelope = track_limits(ways, platforms)
    annex = local(area(ways[1017598908]))
    bus_shelter = local(area(ways[1017598916]))
    underpass = underpass_corridor(ways, union_all([*platforms, track_envelope]))
    return platforms, track_envelope, annex, bus_shelter, underpass


def main(out):
    site = {k: local(v) for k, v in footprints().items()}
    platforms, track_envelope, annex, bus_shelter, underpass = station_geometry()
    image = Image.new("RGBA", (512, 512), "#ffffff")
    draw = ImageDraw.Draw(image)
    rects = {}
    for i, key in enumerate(
        ("wall", "roof", "frame", "glass", "soffit", "green")
    ):
        x, y = (i % 4) * 128, (i // 4) * 128
        rects[key] = (x, y, 128, 128)
        draw.rectangle(
            (x, y, x + 127, y + 127),
            fill=STYLE[key],
        )
    rects["sign"] = (0, 256, 512, 128)
    draw.rectangle((0, 256, 511, 383), fill=(0, 0, 0, 0))
    draw.line((2, 370, 509, 370), fill=STYLE["frame"], width=2)
    for x in (97, 256, 415):
        draw.line((x, 310, x, 382), fill=STYLE["frame"], width=3)
    draw.text(
        (256, 319),
        STYLE["signText"],
        font=get_font(**STYLE["signFont"]),
        anchor="mm",
        fill=STYLE["signColor"],
    )
    rects["fascia"] = (384, 128, 128, 128)
    draw.rectangle((384, 128, 511, 255), fill=STYLE["fascia"])
    rects["frieze"] = (256, 128, 128, 128)
    fx, fy = 256, 128
    draw.rectangle((fx, fy, fx + 127, fy + 127), fill=STYLE["friezeBase"])
    ink = STYLE["friezeInk"]
    # Zhuang-brocade diamond lattice; corner motifs join across adjacent tiles into whole diamonds.
    draw.line([(fx + 64, fy + 6), (fx + 122, fy + 64), (fx + 64, fy + 122),
               (fx + 6, fy + 64), (fx + 64, fy + 6)], fill=ink, width=6)
    draw.line([(fx + 64, fy + 34), (fx + 94, fy + 64), (fx + 64, fy + 94),
               (fx + 34, fy + 64), (fx + 64, fy + 34)], fill=ink, width=5)
    for cx, cy in ((fx, fy), (fx + 128, fy), (fx, fy + 128), (fx + 128, fy + 128)):
        draw.line([(cx - 22, cy), (cx, cy - 22), (cx + 22, cy), (cx, cy + 22),
                   (cx - 22, cy)], fill=ink, width=5)
    rects["band"] = (0, 384, 512, 128)
    draw.rectangle((0, 384, 511, 511), fill=STYLE["bandBlue"])
    band_font = get_font(size=52, bold=True, sans=True)
    draw.text((256, 448), "进站口 Entrance", font=band_font, anchor="mm", fill="#ffffff")
    world = Surface()
    east, south = CENTER
    if NAME not in world.entries:
        world.entries[NAME] = dict(
            position=[east, world.sample(east, south)[0], south], rotation=0
        )
    surface = LandmarkSurface(world, NAME)

    streets = Streets(world)

    def build(b):
        top = facade(b, site["wall"], 16.2, curtain=True)
        roof_ring = ccw(site["roof"].exterior.coords)
        # Deep charcoal cantilevered fascia with a thin light coping, per the reference photos (IDOK-1259).
        b.prism(roof_ring, top, STYLE["eaveThickness"], "fascia", cap_region="roof")
        b.face([(x, top, z) for x, z in roof_ring], (0, -1, 0), "fascia")
        b.prism(roof_ring, top + STYLE["eaveThickness"], 0.14, "frame", cap_region="roof")
        front = max(
            edges(ccw(site["roof"].exterior.coords)), key=lambda edge: edge[-1][0]
        )
        _, a, end, _, _, normal = front
        mid = (a + end) / 2
        old = b.set_frame((mid[0], 0, mid[1]), normal)
        b.sign_quad(
            0,
            top + STYLE["eaveThickness"] + STYLE["signHeight"] / 2,
            -0.30,
            STYLE["signWidth"],
            STYLE["signHeight"],
            "sign",
        )
        b.restore_frame(old)
        for wing in ("north-wing", "south-wing"):
            facade(b, site[wing], 8.3)
        facade(b, annex, 4.2)
        # Light open-sided bus shelter along the divider; keep the queue lane clear.
        roof = bus_shelter.buffer(-0.65)
        canopy = max(b.grade(x, z) for x, z in roof.exterior.coords) + 3.3
        b.prism(roof.exterior.coords, canopy, 0.22, "frame", cap_region="roof")
        for tri in constrained_delaunay_triangles(roof).geoms:
            b.face(
                [(x, canopy, z) for x, z in list(tri.exterior.coords)[:3]],
                (0, -1, 0),
                "frame",
            )
        for _, a, end, length, u, n in edges(ccw(roof.exterior.coords)):
            if length > 9:
                for t in np.linspace(2, length - 2, math.ceil(length / 9)):
                    x, z = a + np.asarray(u) * t - np.asarray(n) * 0.35
                    g = b.grade(x, z) - 0.035
                    b.cylinder_y(x, g, canopy - g, z, 0.14, "frame", sections=6)
        if b.collide:
            block_tracks(b, track_envelope, underpass)
        for poly in platforms:
            platform(b, poly, underpass)
        underpass_abutments(b, underpass, platforms, track_envelope)
        platform_access(b, streets)
        crossing = site["crossing"]
        platform_y = LEVELS["hallFloor"] + LEVELS["platformRise"] - surface.y
        y = platform_y - LEVELS["platformHeight"] + LEVELS["overheadClearance"]
        b.prism(crossing.exterior.coords, y, 0.55, "frame", collide=True)
        b.prism(crossing.exterior.coords, y + 3.75, 0.25, "frame", cap_region="roof")
        b.face(
            [(x, y + 3.75, z) for x, z in crossing.exterior.coords[:-1]],
            (0, -1, 0),
            "wall",
        )
        for _, a, end, length, u, n in edges(ccw(crossing.exterior.coords)):
            pane = [
                (a[0], y + 0.55, a[1]),
                (end[0], y + 0.55, end[1]),
                (end[0], y + 3.75, end[1]),
                (a[0], y + 3.75, a[1]),
            ]
            (b.glass if b.detail else b.atlas).add_poly(pane, (n[0], 0, n[1]), "glass")
            if length > 20 and b.detail:
                for t in np.arange(1.5, length, 2.5):
                    fin(
                        b,
                        a + np.asarray(u) * t,
                        y + 0.55,
                        3.2,
                        0.10,
                        0.15,
                        u,
                        n,
                        "wall",
                    )
        for way_id, poly in zip(range(376029417, 376029421), platforms, strict=True):
            overlap = crossing.intersection(poly)
            if overlap.is_empty:
                continue
            x, z = overlap.centroid.coords[0]
            g = platform_y + 0.11
            b.cylinder_y(x, g, y - g, z, 0.42, "wall", collide=True)
            # Stair flights sit along the platform axis, clear of the track bed.
            _, _, _, _, axis, _ = max(
                edges(ccw(poly.exterior.coords)), key=lambda edge: edge[3]
            )
            old = b.set_frame((x, 0, z), axis)
            plinth(b, 0, 0, STYLE["bridgePlinth"], g)
            # Keep the foot of the stairs at its surveyed platform position.
            length = STYLE["bridgeStairRunByPlatform"][str(way_id)]
            bottom = platform_y - 0.02
            flight = LineString([(x, z), (x + axis[0] * length, z + axis[1] * length)])
            landing = flight.intersection(crossing).length
            run = length - landing
            steps = math.ceil((y + 0.55 - bottom) / 0.16)
            if b.detail:
                rise = (y + 0.55 - bottom) / steps
                tread = run / steps
                for k in range(steps):
                    toe, heel = length - k * tread, length - (k + 1) * tread
                    lower, upper = bottom + k * rise, bottom + (k + 1) * rise
                    b.face([(-1.1, upper, toe), (1.1, upper, toe),
                            (1.1, upper, heel), (-1.1, upper, heel)], (0, 1, 0), "roof")
                    b.face([(-1.1, lower, toe), (1.1, lower, toe),
                            (1.1, upper, toe), (-1.1, upper, toe)], (0, 0, 1), "frame")
                    for side in (-1, 1):
                        edge = side * 1.1
                        b.face([(edge, lower - 0.18, toe), (edge, upper, toe),
                                (edge, upper, heel), (edge, upper - 0.18, heel)],
                               (side, 0, 0), "wall")
                b.face([(-1.1, bottom - 0.18, length), (1.1, bottom - 0.18, length),
                        (1.1, y + 0.37, landing), (-1.1, y + 0.37, landing)],
                       (0, -1, 0), "soffit")
                # The first tread bears on a landing built up from the terrain.
                foot_ring = [(-1.1, length + 0.6), (1.1, length + 0.6),
                             (1.1, length), (-1.1, length)]
                low = min(b.grade(*p) for p in foot_ring) - 0.04
                b.prism(foot_ring, low, bottom - low, "frame", footing=True)
            if not b.detail:
                b.face([(-1.1, bottom, length), (1.1, bottom, length),
                        (1.1, y + 0.55, landing), (-1.1, y + 0.55, landing)], (0, 1, 0), "roof")
            b.hit_quad(
                [
                    (-1.1, bottom, length),
                    (1.1, bottom, length),
                    (1.1, y + 0.55, landing),
                    (-1.1, y + 0.55, landing),
                ],
                (0, 1, 0),
            )
            b.restore_frame(old)
        for key in ("planter-north", "planter-south"):
            ring = site[key].exterior.coords
            y = max(b.grade(x, z) for x, z in ring) + 0.35
            base = min(b.grade(x, z) for x, z in ring) - 0.04
            b.prism(
                ring,
                base,
                y - base,
                "frame",
                cap_region="green",
                footing=True,
                collide=True,
            )
        for planter in ("planter-north", "planter-south"):
            c = site[planter].centroid
            for dx in (-7, 7):
                x, z = c.x + dx, c.y
                g = b.grade(x, z) - 0.03
                b.cylinder_y(x, g, 5.8, z, 0.11, "frame", sections=6)
                b.box(x, g + 5.8, z, 1.5, 0.14, 0.48, "wall", bottom=True)
        c = site["plaza"].centroid
        b.cylinder_y(c.x, b.grade(c.x, c.y) - 0.03, 10, c.y, 0.10, "frame")

    export_landmark_glb(
        out / (NAME + ".glb"),
        image,
        rects,
        build,
        NAME,
        surface=surface,
        glass_opacity=STYLE["bridgeGlassOpacity"],
        # Lifts the shaded east facade toward the white of the 2021 photos.
        atlas_emissive=tuple(STYLE["facadeLift"]),
        masked_atlas=True,
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]))
