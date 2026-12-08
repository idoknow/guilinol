"""Middle Zhongshan Road Streetscape (中山中路街景: 阳桥—中心广场—十字街段).

Anchor [110.2903834, 25.2790956] spans the 430 m arterial corridor of Middle
Zhongshan Rd (OSM way/258911170 northbound, way/259016852 & way/259020518
southbound) from Yangqiao north to Weixiaotang / Shizijie.

Hand-authored street frontages replace procedural extrusions on OSM & Overture
parcels with heights estimated against 4.2 m double-decker buses in the 2024
Yangqiao Commons series (00..11-2024.jpg) and 2018–2025 street views:
- West side: commercial block way/675593163 (6F / 20.6 m), Bagui Mansion
  (八桂大厦, way/264328067, 6F / 23.2 m podium + 11F / 38.4 m north tower),
  Yangqiao white-tiled Jinma block (Overture 09ade280..., 8F / 27.2 m with dark
  '金马大厦' vertical shaft & '和谐心理咨询中心' blue sign in 02..04-2024.jpg).
- East side: shopfront blocks way/679990110 (5F / 17.6 m), way/679990111
  (5F / 18.4 m), L-shaped colonnade hotel way/264904810 (6F / 21.6 m), gateway
  retail way/675591854 (4F / 15.2 m), and Yangqiao east podium + hotel tower
  way/675586420 (3F / 12.2 m molded podium + 7F / 24.8 m tower).
- Streetscape computed directly from IDOK-17 road_profile.py: central green
  hedge median along the paired-carriageway midpoint, linked redwood flower
  planter dividers placed on each carriageway's outermost lane line
  (width * ((lanes - 1) / lanes - 0.5)) so the outer lane next to the sidewalk
  is a clean bike lane with no motor-lane markings outside the planters
  (89188-Guilin.jpg), sidewalk camphor street trees, Shizijie bus shelters,
  and Yangqiao municipal blue road sign gantry.
"""
from collections import defaultdict
import json
from types import SimpleNamespace
import math
from pathlib import Path
import sys

import numpy as np
from shapely import STRtree, from_wkb
from shapely.affinity import translate
from shapely.geometry import LineString, Point, box
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import RAW, ll2xz, load_osm  # noqa: E402
from features import points  # noqa: E402
from road_profile import RULES, pair_carriageways, profile  # noqa: E402

from c_kit import landmark_surface
from shizijie_layout import surfaces
from nikoniko import Builder, export_landmark  # noqa: E402
from yangqiao import pedestrian_wings


AX, AZ = ll2xz(25.2790956, 110.2903834)

WEST_NORTH_675593163 = [
    (-30.97, -93.55), (-13.31, -88.25), (-6.34, -88.73), (-0.73, -91.13),
    (5.76, -95.91), (24.48, -157.39), (7.19, -162.58), (1.02, -142.31),
    (-27.69, -150.93), (-34.01, -130.18), (-4.79, -121.41), (-9.04, -107.46),
    (-25.25, -112.34),
]

WEST_BAGUI_264328067 = [
    (-48.51, 94.53), (-72.72, 86.87), (-64.33, 60.69),
    (-82.04, 54.62), (-44.00, -66.77), (-1.31, -52.66),
]

WEST_JINMA_OV = [
    (-84.53, 195.61), (-48.10, 101.30), (-60.73, 95.25),
    (-89.22, 174.20), (-100.55, 170.46), (-107.07, 188.11),
]

EAST_679990110 = [
    (76.25, -176.64), (93.93, -171.39), (82.96, -134.93), (65.27, -140.18),
]

EAST_679990111 = [
    (82.12, -132.17), (76.37, -112.98), (70.06, -91.91),
    (52.37, -97.14), (58.67, -118.12), (64.44, -137.42),
]

EAST_264904810 = [
    (52.07, -80.70), (54.96, -83.12), (58.45, -83.50), (90.19, -73.36),
    (95.43, -89.55), (114.96, -83.30), (100.16, -37.58), (58.80, -50.99),
    (52.51, -32.03), (37.86, -36.80),
]

EAST_675591854 = [
    (36.14, -30.97), (52.13, -25.63), (47.69, -12.70), (70.28, -5.69),
    (64.11, 12.63), (32.68, 2.14), (29.50, -0.73), (28.14, -4.54), (28.70, -9.00),
]

EAST_YANGQIAO_675586420 = [
    (-23.12, 171.54), (-17.27, 170.23), (26.55, 193.83), (24.97, 197.70),
    (16.25, 205.63), (11.70, 204.61), (-19.42, 234.59), (-6.59, 249.57),
    (-14.86, 257.54), (-47.91, 221.97), (-48.81, 219.14), (-48.44, 216.04),
    (-46.64, 212.92),
]


def _iter_lines(geom):
    if geom.is_empty:
        return
    if geom.geom_type == 'LineString':
        if geom.length > 6.0:
            yield geom
    elif hasattr(geom, 'geoms'):
        for part in geom.geoms:
            yield from _iter_lines(part)


def _load_zhongshan_street_profile():
    """Load paired Road profiles and intersection masks from OSM via road_profile.py."""
    if not Path(RAW).exists():
        doc = json.loads((Path(__file__).resolve().parents[1]/'data/landmarks/zhongshan_road.json').read_bytes())
        roads = {int(key): SimpleNamespace(line=LineString(row['line']), width=row['width'], right=row['right'], lanes=row['lanes']) for key,row in doc['roads'].items()}
        return roads, from_wkb(bytes.fromhex(doc['junction_mask']))
    raw_roads = []
    empty_index = STRtree([])
    signal_pts = []
    for el in load_osm():
        tags = el.get('tags', {})
        if el['type'] == 'way' and tags.get('highway') in RULES['defaultWidth']:
            if tags.get('bridge', 'no') == 'no' and tags.get('tunnel', 'no') == 'no':
                pts = points(el)
                if len(pts) > 1:
                    raw_roads.append(profile(LineString(pts), tags, empty_index, el['id']))
        elif el['type'] == 'node' and tags.get('highway') in ('traffic_signals', 'crossing'):
            signal_pts.append(Point(ll2xz(el['lat'], el['lon'])))

    paired = list(pair_carriageways(raw_roads))
    junctions = defaultdict(list)
    for r in paired:
        coords = list(r.line.coords)
        for c in set(coords):
            junctions[c].extend([r.width] * (1 if c in (coords[0], coords[-1]) else 2))

    masks = [Point(c).buffer(max(ws) / 2.0 + 4.5) for c, ws in junctions.items() if len(ws) > 2]
    for pt in signal_pts:
        masks.append(pt.buffer(5.5))
    junc_mask = unary_union(masks)
    by_way = {r.way: r for r in paired}
    return by_way, junc_mask


def _street_facade(m: Builder, p0, p1, nx_sign, y0, ground_h, total_h, wall_mat, shop_seed, bays, canopy=True):
    """Hand-authored street frontage with shop band, rain canopy, CJK sign fascia & upper bays."""
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    length = math.hypot(dx, dz)
    if length < 5.0:
        return
    ux, uz = dx / length, dz / length
    nx, nz = -uz * nx_sign, ux * nx_sign
    yaw = math.atan2(nx, nz)
    mx, mz = (p0[0] + p1[0]) / 2.0 + nx * 0.30, (p0[1] + p1[1]) / 2.0 + nz * 0.30

    m.pose = (mx, y0, mz, yaw)
    m.box(0, ground_h - 0.2, 0.16, length + 0.3, 0.52, 0.72, wall_mat)
    m.box(0, ground_h + 0.32, 0.04, length - 0.6, total_h - ground_h - 1.05, 0.26, 'glass')
    m.box(0, total_h - 0.75, 0.18, length + 0.4, 0.78, 0.82, wall_mat)
    m.box(0, total_h + 0.03, 0.20, length + 0.55, 0.24, 0.96, 'dark')

    if not m.detail:
        m.pose = (0.0, 0.0, 0.0, 0.0)
        return

    bay_w = length / bays
    floors = max(2, round((total_h - ground_h - 0.8) / 3.35))
    fl_h = (total_h - ground_h - 1.05) / floors
    for i in range(bays + 1):
        lx = -length / 2.0 + i * bay_w
        m.box(lx, -1.8, 0.20, 0.58, total_h + 1.8, 0.58, wall_mat, collide=True, footing=True)
        if i < bays:
            cx = lx + bay_w / 2.0
            m.box(cx, 0.12, -0.04, bay_w - 0.68, 3.05, 0.20, 'glass', footing=True)
            m.box(cx, 0.12, 0.08, 0.14, 2.95, 0.14, 'dark', footing=True)
            if canopy:
                m.box(cx, 3.08, 0.78, bay_w - 0.36, 0.15, 1.45, 'alum')
            m.box(cx, 3.32, 0.28, bay_w - 0.58, 0.88, 0.24, 'dark')
            m.sign_quad(cx, 3.35, 0.42, bay_w - 0.64, 0.82, f'shop_{(i + shop_seed) % 8}')
            for fl in range(1, floors):
                m.box(cx, ground_h + 0.32 + fl * fl_h, 0.18, bay_w - 0.46, 0.38, 0.30, wall_mat)
    m.pose = (0.0, 0.0, 0.0, 0.0)


def _bus_shelter(m: Builder, x, y0, z, yaw, station_key='bus_shizijie', *, graded=False):
    """Guilin Zhongshan Road authentic brushed-stainless transit shelter + 1:1 lightbox totem."""
    # Local +X of pose points toward carriageway; local +Z runs along sidewalk.
    m.pose = (x, y0, z, yaw)
    from plaza_seam import civic_plaza
    outline = m._transform([[-1.25, 0, -5.6], [1.25, 0, -5.6], [1.25, 0, 5.6], [-1.25, 0, 5.6]])[:, ::2]
    m.pose = (0, 0, 0, 0)
    paving_start = len(m.tiled['pave'])
    civic_plaza(m, outline, refine_outer=True)
    paving = [triangle for batch, _ in m.tiled['pave'][paving_start:] for triangle in batch]

    # Real Guilin outdoor transit PBR material palette (natural lower-saturation street realism)
    ST_ARGS = ('bus_stainless', 'B_bus_stainless', [196, 200, 204, 255])
    ST_PBR = dict(roughness=0.34, metallic=0.22)
    FR_ARGS = ('bus_frame', 'B_bus_frame', [76, 82, 88, 255])
    FR_PBR = dict(roughness=0.42, metallic=0.18)
    BL_ARGS = ('bus_blue', 'B_bus_blue', [46, 88, 122, 255])
    BL_PBR = dict(roughness=0.38, metallic=0.10, emissive=[0.03, 0.06, 0.09])
    BL_LIT_ARGS = ('bus_blue_lit', 'B_bus_blue_lit', [46, 88, 122, 255])
    LED_ARGS = ('bus_canopy_led_lit', 'B_bus_canopy_led_lit', [242, 230, 206, 255])
    LED_PBR = dict(roughness=0.22, metallic=0.0, emissive=[0.92, 0.80, 0.58])
    SOFFIT_ARGS = ('bus_soffit_lit', 'B_bus_soffit_lit', [206, 210, 214, 255])
    SOFFIT_PBR = dict(roughness=0.50, metallic=0.10, emissive=[0.16, 0.13, 0.09])

    def pavement(sx, sz):
        east, _, south = m._transform([[sx, 0, sz]])[0]
        height = m.surface.ground(east, south)
        for triangle in paving:
            start, second, third = triangle
            edges = np.array([second - start, third - start])
            matrix = edges[:, [0, 2]].T
            if abs(np.linalg.det(matrix)) < 1e-10:
                continue
            weights = np.linalg.solve(matrix, [east - start[0], south - start[2]])
            if min(weights) >= -1e-8 and sum(weights) <= 1 + 1e-8:
                height = max(height, start[1] + weights @ edges[:, 1])
        return height

    def place_roof_or_totem(samples):
        m.pose = (x, y0, z, yaw)
        if graded:
            rise = max(m.feet_at_grade(samples)) + .195
            m.pose = (x, y0 + rise, z, yaw)

    # 1. Twin brushed-stainless tubular column pairs + charcoal flanges + cantilever brackets
    place_roof_or_totem([[sx, 0, sz] for sx in (-1.25, 1.25) for sz in (-5.6, 0, 5.6)])
    col_zs = (-4.60, -1.55, 1.55, 4.60)
    for sz in col_zs:
        base_back = m.feet_at_grade([[-0.94, 0, sz]])[0] - 0.04
        base_front = m.feet_at_grade([[-0.70, 0, sz]])[0] - 0.04
        # Base flange plate grounded cleanly onto paving
        m.part_box(-0.82, 0.0, sz, 0.36, 0.075, 0.18, *FR_ARGS, **FR_PBR, collide=True, footing=True)
        # Parallel twin brushed-stainless tubes (Guilin Route 10 shelter signature)
        m.part_beam([-0.94, base_back, sz], [-0.94, 2.86, sz], 0.036, *ST_ARGS, sections=10, **ST_PBR, collide=True)
        m.part_beam([-0.70, base_front, sz], [-0.70, 2.86, sz], 0.036, *ST_ARGS, sections=10, **ST_PBR, collide=True)
        # Tie collars + slender cantilever diagonal arm supporting slim roof
        m.part_box(-0.82, 0.66, sz, 0.24, 0.035, 0.06, *ST_ARGS, **ST_PBR)
        m.part_box(-0.82, 2.34, sz, 0.24, 0.04, 0.065, *ST_ARGS, **ST_PBR)
        m.part_beam([-0.70, 2.46, sz], [0.46, 2.84, sz], 0.024, *ST_ARGS, sections=8, **ST_PBR)
        # Transverse cantilever roof rib tying columns to front beam
        m.part_box(0.04, 2.81, sz, 2.26, 0.075, 0.07, *FR_ARGS, **FR_PBR)

    # 2. Slim double-layer pitched aluminum-stainless canopy (~0.075 m thin, airy 2.80 m clearance)
    m.part_box(-0.82, 2.78, 0.0, 0.28, 0.08, 10.9, *FR_ARGS, **FR_PBR)
    m.part_box(0.86, 2.84, 0.0, 0.12, 0.06, 10.9, *FR_ARGS, **FR_PBR)
    # Pitched slim stainless canopy roof deck (rear y=2.86 -> front y=2.93, thick=0.065 m)
    rx0, rx1 = -1.12, 1.22
    rz0, rz1 = -5.55, 5.55
    rb0, rb1, rt = 2.86, 2.93, 0.065
    roof_v = [
        (rx0, rb0, rz0), (rx1, rb1, rz0), (rx1, rb1, rz1), (rx0, rb0, rz1),
        (rx0, rb0 + rt, rz0), (rx1, rb1 + rt, rz0), (rx1, rb1 + rt, rz1), (rx0, rb0 + rt, rz1),
    ]
    roof_f = [
        (4, 7, 6), (4, 6, 5), (0, 1, 2), (0, 2, 3),
        (3, 2, 6), (3, 6, 7), (1, 0, 4), (1, 4, 5),
        (2, 1, 5), (2, 5, 6), (0, 3, 7), (0, 7, 4),
    ]
    m.part_mesh(roof_v, roof_f, *ST_ARGS, **ST_PBR)
    # Slim charcoal perimeter fascia trim + translucent skylight strip along upper roof center
    m.part_box(-1.13, 2.85, 0.0, 0.04, 0.085, 11.12, *FR_ARGS, **FR_PBR)
    m.part_box(1.22, 2.92, 0.0, 0.04, 0.085, 11.12, *FR_ARGS, **FR_PBR)
    for ez in (-5.55, 5.55):
        m.part_box(0.05, 2.885, ez, 2.38, 0.08, 0.04, *FR_ARGS, **FR_PBR)
    if m.detail:
        m.box(0.08, 2.96, 0.0, 0.96, 0.025, 10.2, 'white')
    # Subtle under-eave warm-white linear LED strips + warm ceiling wash panel (zero extra dynamic lights)
    m.part_box(0.05, 2.86, 0.0, 1.80, 0.014, 10.6, *SOFFIT_ARGS, **SOFFIT_PBR)
    for lx_led in (-0.24, 0.56):
        m.part_box(lx_led, 2.838, 0.0, 0.085, 0.022, 10.2, *LED_ARGS, **LED_PBR)
    # Full-width Guilin cobalt-blue front eave fascia spanning entire 11.12 m shelter + crisp center 3.60 x 0.24 m name lightbox
    m.part_box(1.20, 2.775, 0.0, 0.11, 0.25, 11.12, *BL_LIT_ARGS, **BL_PBR)
    m.part_box(1.20, 2.75, 0.0, 0.125, 0.026, 11.14, *FR_ARGS, **FR_PBR)
    m.part_box(1.20, 3.025, 0.0, 0.125, 0.026, 11.14, *ST_ARGS, **ST_PBR)
    m.bus_sign_quad(1.264, 2.78, 0.0, 3.60, 0.24, 'fascia_szj', facing='+x')

    # 3. Three level-aligned brushed-stainless & tempered-glass back lightboxes facing +X
    #    Mounted at a single unified shelter datum (parallel to the canopy, zero stepped drop on slope)
    #    while twin grounded pedestal legs telescope cleanly down into local sloped paving.
    place_roof_or_totem([[sx, 0, sz] for sx in (-1.25, 1.25) for sz in (-5.6, 0, 5.6)])
    lb_base_y = 0.22 if graded else 0.56
    for sz, lb_key in ((-3.08, 'lb_scenic'), (0.0, 'lb_routes'), (3.08, 'lb_map')):
        # Dual charcoal grounded pedestal legs reaching down to exact local paving - 0.04 m
        for leg_s in (-1, 1):
            leg_z = sz + leg_s * 0.90
            leg_bot = m.feet_at_grade([[-0.78, 0, leg_z]])[0] - 0.04
            m.part_box(-0.78, leg_bot, leg_z, 0.14, (lb_base_y + 0.06) - leg_bot, 0.14, *FR_ARGS, **FR_PBR, collide=True)
        # Brushed-stainless lightbox cabinet + charcoal inner glazing bezel (all 3 flush & level)
        m.part_box(-0.78, lb_base_y, sz, 0.14, 1.24, 2.16, *ST_ARGS, **ST_PBR, collide=True)
        m.part_box(-0.715, lb_base_y + 0.04, sz, 0.025, 1.16, 2.08, *FR_ARGS, **FR_PBR)
        # Clean brushed rear trim ribs so back view from sidewalk/shops stays architectural
        for rib in (-0.98, 0.0, 0.98):
            m.part_box(-0.855, lb_base_y + 0.02, sz + rib, 0.018, 1.20, 0.04, *FR_ARGS, **FR_PBR)
        # 1:1 UV lightbox face (2.00 x 1.12 m <-> 456 x 256 px, err 0.25%)
        m.bus_sign_quad(-0.696, lb_base_y + 0.06, sz, 2.00, 1.12, lb_key, facing='+x')

    # 4. Modern folded brushed-stainless waiting benches (3 bays matching the 3 lightboxes)
    #    Each bench is a single continuous welded inverted-U stainless shell with both legs
    #    grounded cleanly to local paving (zero detached floating sub-parts in BEARING_BAND).
    bench_len = 1.38 if graded else 1.50
    half_b = bench_len / 2.0
    for centre in (-3.08, 0.0, 3.08):
        grade = max(
            pavement(sx, centre + end)
            for sx in (-0.42, -0.06)
            for end in (-half_b, 0.0, half_b)
        ) if graded else y0
        m.pose = (x, grade, z, yaw)
        # Continuous folded stainless steel arch bench along Z (ends grounded to local paving)
        bx0, bx1 = -0.41, -0.07
        z_out0, z_in0 = centre - half_b, centre - half_b + 0.075
        z_in1, z_out1 = centre + half_b - 0.075, centre + half_b
        y_top, y_und = 0.46, 0.39
        # Sample exact local paving under each grounded leg foot
        f_l0 = m.feet_at_grade([[bx0, 0, z_out0]])[0] - 0.04
        f_l1 = m.feet_at_grade([[bx1, 0, z_out0]])[0] - 0.04
        f_li0 = m.feet_at_grade([[bx0, 0, z_in0]])[0] - 0.04
        f_li1 = m.feet_at_grade([[bx1, 0, z_in0]])[0] - 0.04
        f_ri0 = m.feet_at_grade([[bx0, 0, z_in1]])[0] - 0.04
        f_ri1 = m.feet_at_grade([[bx1, 0, z_in1]])[0] - 0.04
        f_r0 = m.feet_at_grade([[bx0, 0, z_out1]])[0] - 0.04
        f_r1 = m.feet_at_grade([[bx1, 0, z_out1]])[0] - 0.04
        # 8-point inverted-U profile in YZ, extruded across X in [bx0, bx1] -> 16 shared vertices
        # Profile CCW in (z, y):
        # 0:(z_out0, f_l), 1:(z_in0, f_li), 2:(z_in0, y_und), 3:(z_in1, y_und),
        # 4:(z_in1, f_ri), 5:(z_out1, f_r), 6:(z_out1, y_top), 7:(z_out0, y_top)
        v_back = [
            (bx0, f_l0, z_out0), (bx0, f_li0, z_in0), (bx0, y_und, z_in0), (bx0, y_und, z_in1),
            (bx0, f_ri0, z_in1), (bx0, f_r0, z_out1), (bx0, y_top, z_out1), (bx0, y_top, z_out0),
        ]
        v_front = [
            (bx1, f_l1, z_out0), (bx1, f_li1, z_in0), (bx1, y_und, z_in0), (bx1, y_und, z_in1),
            (bx1, f_ri1, z_in1), (bx1, f_r1, z_out1), (bx1, y_top, z_out1), (bx1, y_top, z_out0),
        ]
        bv = v_back + v_front
        bf = []
        # Side caps (split concave U into 3 convex quads: left leg, top bar, right leg)
        for quad in ((0, 1, 2, 7), (7, 2, 3, 6), (4, 5, 6, 3)):
            a, b_, c_, d_ = quad
            bf.extend([(a, b_, c_), (a, c_, d_)])
            bf.extend([(a + 8, c_ + 8, b_ + 8), (a + 8, d_ + 8, c_ + 8)])
        # Perimeter strip connecting back (0..7) to front (8..15)
        for i in range(8):
            j = (i + 1) % 8
            bf.extend([(i, i + 8, j + 8), (i, j + 8, j)])
        m.part_mesh(bv, bf, *ST_ARGS, **ST_PBR, collide=True)
        # Charcoal anti-slip foot pads + continuous dark seat-edge inlay strips (grounded or high)
        for z_pad in (z_out0 + 0.038, z_out1 - 0.038):
            m.part_box(-0.24, 0.0, z_pad, 0.38, 0.045, 0.11, *FR_ARGS, **FR_PBR, footing=True)

    # 5. Grounded brushed-stainless double-sided standing totem (front: Guilin 5-line sign, back: smart LCD)
    #    Positioned with generous >= 0.40 m clearance from planter & kerb edges inside civic_plaza.
    totem_x, totem_z = 0.38, 4.95
    place_roof_or_totem([[totem_x, 0, totem_z]])
    foot_y = min(m.feet_at_grade([[totem_x - 0.28, 0, totem_z], [totem_x + 0.28, 0, totem_z]])) - 0.04
    # Twin cylindrical stainless legs + charcoal flanges (airy 0.56 m clearance > BEARING_BAND, no hollow blue block!)
    for dx_leg in (-0.28, 0.28):
        m.part_box(totem_x + dx_leg, 0.0, totem_z, 0.16, 0.06, 0.18, *FR_ARGS, **FR_PBR, collide=True, footing=True)
        m.part_beam([totem_x + dx_leg, foot_y, totem_z], [totem_x + dx_leg, 0.64, totem_z], 0.042, *ST_ARGS, sections=12, **ST_PBR, collide=True)
    # Brushed-stainless cabinet (0.94 x 1.72 x 0.14 m, y=0.56..2.28) + inner dark bezel + slim stepped stainless cap
    m.part_box(totem_x, 0.56, totem_z, 0.94, 1.72, 0.14, *ST_ARGS, **ST_PBR, collide=True)
    m.part_box(totem_x, 0.61, totem_z, 0.89, 1.62, 0.150, *FR_ARGS, **FR_PBR)
    m.part_box(totem_x, 2.28, totem_z, 0.98, 0.045, 0.165, *ST_ARGS, **ST_PBR)
    m.part_box(totem_x, 2.325, totem_z, 0.92, 0.025, 0.14, *FR_ARGS, **FR_PBR)
    # Front (+Z): 1:1 Guilin modern standing bus sign ('totem_szj'); Back (-Z): Smart LCD ('smart_szj')
    # Window: 0.84 x 1.54 m (0.5455) <-> 280 x 512 px (0.5469), aspect error 0.25%
    front_key = 'totem_yq' if station_key == 'bus_yangqiao' else 'totem_szj'
    m.bus_sign_quad(
        totem_x, 0.65, totem_z + 0.081, 0.84, 1.54, front_key,
        facing='+z', double_sided=True, back_key='smart_szj', back_offset=0.162,
    )
    m.pose = (0.0, 0.0, 0.0, 0.0)


def _median_curve(m: Builder, world_line: LineString):
    """Build central green hedge median + topiary shrubs + 5-globe lamps along world_line."""
    # Subdivide into ~18 m chords so local ground transition is smooth
    n_segs = max(1, round(world_line.length / 18.0))
    pts = [world_line.interpolate(world_line.length * i / n_segs) for i in range(n_segs + 1)]
    for i in range(n_segs):
        p0 = (pts[i].x - AX, pts[i].y - AZ)
        p1 = (pts[i + 1].x - AX, pts[i + 1].y - AZ)
        dx, dz = p1[0] - p0[0], p1[1] - p0[1]
        seg_len = math.hypot(dx, dz)
        if seg_len < 2.0:
            continue
        yaw = math.atan2(dx, dz)
        mx, mz = (p0[0] + p1[0]) / 2.0, (p0[1] + p1[1]) / 2.0
        m.follow_grade = True
        m.pose = (mx, 0, mz, yaw)
        # 1.48 m wide median curb stays strictly inside the paired-carriageway gap
        m.box(0, -0.04, 0, 1.48, 0.26, seg_len + 0.15, 'beige', collide=True)
        m.box(0, 0.22, 0, 1.16, 0.56, max(0.5, seg_len - 0.3), 'hedge')
        m.box(0, 0.78, 0, 0.06, 0.36, max(0.5, seg_len - 0.5), 'alum')
        if m.detail:
            n_shrubs = max(1, int(seg_len // 8.5))
            for k in range(n_shrubs):
                sz = -seg_len / 2.0 + (k + 0.5) * (seg_len / n_shrubs)
                m.cylinder_y(0, 0.76, 0.65, sz, 0.68, 'leaf' if k % 2 == 0 else 'hedge', sections=8)
                if (i + k) % 2 == 1:
                    m.cylinder_y(0, 1.40, 0.34, sz, 0.48, 'red', sections=7)
        m.follow_grade = False
        m.pose = (0.0, 0.0, 0.0, 0.0)

    n_lamps = max(1, int(world_line.length // 28.0))
    for k in range(n_lamps):
        pt = world_line.interpolate(world_line.length * (k + 0.5) / n_lamps)
        lx, lz = pt.x - AX, pt.y - AZ
        m.cluster_lamp(lx, m.surface.ground(lx,lz) + 0.20, lz, height=7.4, globes=5, collide=True)


def _planter_divider_curve(m: Builder, world_line: LineString):
    """Linked redwood flower planter barrier on the motor/bike divider line (89188-Guilin.jpg)."""
    if not m.detail:
        return
    n_segs = max(1, round(world_line.length / 16.0))
    pts = [world_line.interpolate(world_line.length * i / n_segs) for i in range(n_segs + 1)]
    for i in range(n_segs):
        p0 = (pts[i].x - AX, pts[i].y - AZ)
        p1 = (pts[i + 1].x - AX, pts[i + 1].y - AZ)
        dx, dz = p1[0] - p0[0], p1[1] - p0[1]
        seg_len = math.hypot(dx, dz)
        if seg_len < 2.2:
            continue
        yaw = math.atan2(dx, dz)
        mx, mz = (p0[0] + p1[0]) / 2.0, (p0[1] + p1[1]) / 2.0
        m.follow_grade = True
        m.pose = (mx, 0, mz, yaw)
        # Continuous redwood slat planter wall covering the outer lane stripe (0.64 m wide)
        m.box(0, -0.05, 0, 0.64, 0.67, seg_len, 'wood', collide=True)
        m.box(0, 0.62, 0, 0.70, 0.06, seg_len + 0.06, 'dark')
        m.box(0, 0.66, 0, 0.48, 0.14, max(0.4, seg_len - 0.2), 'red')
        # Periodic black steel frame posts & taller green shrub planter boxes (89188-Guilin.jpg)
        n_posts = max(1, int(seg_len // 5.2))
        for k in range(n_posts):
            sz = -seg_len / 2.0 + (k + 0.5) * (seg_len / n_posts)
            m.box(0, 0.0, sz - 0.62, 0.68, 0.84, 0.08, 'dark')
            m.box(0, 0.0, sz + 0.62, 0.68, 0.84, 0.08, 'dark')
            m.box(0, 0.64, sz, 0.66, 0.20, 1.24, 'wood')
            m.box(0, 0.84, sz, 0.72, 0.05, 1.30, 'dark')
            m.cylinder_y(0, 0.86, 0.58, sz, 0.44, 'leaf' if k % 2 == 0 else 'hedge', sections=7)
        m.follow_grade = False
        m.pose = (0.0, 0.0, 0.0, 0.0)


def _rail_wall(m: Builder, start, end):
    """Collision only: a wall from `.35 m` under to 1.05 m over the line between two foot points."""
    p, q = np.asarray(start, dtype=float), np.asarray(end, dtype=float)
    wall = m._transform([p - [0, .35, 0], q - [0, .35, 0], q + [0, 1.05, 0], p + [0, 1.05, 0]])
    m.solid.append(wall[[[0, 1, 2], [0, 2, 3], [2, 1, 0], [3, 2, 0]]])


SANDUO_WEST = (25.2797577, 110.2904579)
SANDUO_EAST = (25.2796609, 110.2907991)
SANDUO_STAIRS = (
    (SANDUO_WEST, [(25.2794586, 110.2903574), (25.2799372, 110.2905181)]),
    (SANDUO_EAST, [(25.2794934, 110.2907425), (25.2798511, 110.2908635)]),
)


def _sanduo_footbridge_footprint():
    """World-space footprint of Sanduo footbridge deck, landings, and four staircases."""
    west_w = ll2xz(*SANDUO_WEST)
    east_w = ll2xz(*SANDUO_EAST)
    parts = [
        LineString([west_w, east_w]).buffer(1.85, cap_style=2),
        Point(west_w).buffer(2.2),
        Point(east_w).buffer(2.2),
    ]
    for landing_ll, ends in SANDUO_STAIRS:
        landing_w = ll2xz(*landing_ll)
        for end_ll in ends:
            parts.append(LineString([landing_w, ll2xz(*end_ll)]).buffer(1.45, cap_style=2))
    return unary_union(parts)


def sanduo_footbridge(m: Builder):
    """Approaches to the existing GL04 deck (OSM 1469989701, top 158.61 m).

    Ways 1469989702/3 meet the west landing; 1469989704 crosses the east
    landing at its middle node. Run a flight to each of the four sidewalks.
    """
    def local(lat, lon):
        return np.array(ll2xz(lat, lon)) - [AX, AZ]

    west = local(*SANDUO_WEST)
    east = local(*SANDUO_EAST)
    level = 158.61 - m.surface.y
    axis = (east - west) / np.linalg.norm(east - west)
    side = np.array([-axis[1], axis[0]])
    for sign in (-1, 1):
        start = west + side * sign * 1.68 + axis * 1.35
        end = east + side * sign * 1.68 - axis * 1.35
        def rail_point(point, height):
            return [point[0], level + height, point[1]]
        m.beam(rail_point(start, 1.03), rail_point(end, 1.03), .055, 'alum')
        m.beam(rail_point(start, .51), rail_point(end, .51), .035, 'alum')
        for point in np.linspace(start, end, 16):
            m.cylinder_y(point[0], level, 1.03, point[1], .055, 'alum', sections=6)
        _rail_wall(m, rail_point(start, 0), rail_point(end, 0))

    # The outer side of each landing, between the two flights, and the short
    # returns from the deck rails to the inner rails of the flights.
    for landing, outward in ((west, -axis), (east, axis)):
        a, b = (landing + outward * 1.30 + side * sign * 1.85 for sign in (-1, 1))
        rail = [[p[0], level, p[1]] for p in (a, b)]
        for height, radius in ((1.03, .045), (.55, .045)):
            m.beam([rail[0][0], level + height, rail[0][2]], [rail[1][0], level + height, rail[1][2]], radius, 'alum')
        for point in np.linspace(a, b, 3)[1:-1]:
            m.cylinder_y(point[0], level - .10, 1.13, point[1], .045, 'alum', sections=6)
        _rail_wall(m, *rail)
        for sign in (-1, 1):
            p = landing - outward * 1.35 + side * sign * 1.68
            q = landing - outward * 1.30 + side * sign * 1.85
            for height in (.55, 1.03):
                m.beam([p[0], level + height, p[1]], [q[0], level + height, q[1]], .045, 'alum')
            _rail_wall(m, [p[0], level, p[1]], [q[0], level, q[1]])

    for landing_ll, ends in SANDUO_STAIRS:
        landing = local(*landing_ll)
        grade = m.surface.ground(*landing)
        m.cylinder_y(landing[0], grade - .2, level - grade, landing[1], .5, 'beige', collide=True)
        for endpoint in ends:
            bottom = local(*endpoint)
            dx, dz = bottom - landing
            length = math.hypot(dx, dz)
            low = m.surface.ground(*bottom) + .10
            count = math.ceil((level - low) / .16)
            rise = (level - low) / count
            landing_run = 1.85
            run = (length - landing_run) / count
            m.pose = (landing[0], 0, landing[1], math.atan2(dx, dz))
            m.box(0, level - .29, landing_run / 2, 2.7, .31, landing_run, 'beige', collide=True)
            for index in range(count):
                top = level - (index + 1) * rise
                m.box(0, top - .30, landing_run + (index + .5) * run,
                      2.7, .30, run, 'beige', collide=True)
            for edge in (-1.30, 1.30):
                for height in (.55, 1.03):
                    m.beam([edge, level + height, landing_run], [edge, low + height, length], .045, 'alum')
                _rail_wall(m, [edge, level, landing_run], [edge, low, length])
                for fraction in np.linspace(0, 1, math.ceil(length / 2.2)):
                    m.cylinder_y(edge, level - fraction * (level - low) - .10, 1.13,
                                 landing_run + fraction * (length - landing_run), .045, 'alum', sections=6)
        m.pose = (0., 0., 0., 0.)


def build_zhongshan_road(m: Builder):
    m.surface = landmark_surface('zhongshan_road')
    sanduo_footbridge(m)
    pedestrian_wings(m, (AX, AZ))
    # ------------------------------------------------------------------
    # 1. West Frontage 1: Commercial Complex way/675593163 (6F / 20.6 m)
    # ------------------------------------------------------------------
    y_wn = -1.2
    m.prism(WEST_NORTH_675593163, y_wn - 2.0, 6.5, 'dark', collide=True, cap_mat='alum', footing=True)
    m.prism(WEST_NORTH_675593163, y_wn + 4.5, 16.1, 'white', collide=True, cap_mat='roof')
    _street_facade(m, (-0.73, -91.13), (24.48, -157.39), 1, y_wn, 4.5, 20.6, 'white', 0, 9)

    # ------------------------------------------------------------------
    # 2. West Frontage 2: Bagui Mansion (八桂大厦, way/264328067)
    # ------------------------------------------------------------------
    m.prism(WEST_BAGUI_264328067, -2.5, 7.3, 'dark', collide=True, cap_mat='beige', footing=True)
    m.prism(WEST_BAGUI_264328067, 4.8, 18.4, 'beige', collide=True, cap_mat='roof')
    _street_facade(m, (-48.51, 94.53), (-1.31, -52.66), 1, 0.0, 4.8, 23.2, 'beige', 2, 18)

    # Bagui Mansion 11-storey north-end signature tower crown + '八桂大厦' sign
    m.pose = (-14.5, 0.0, -40.5, math.atan2(0.952, 0.305))
    m.box(0, 23.2, 0, 26.0, 14.2, 22.0, 'beige', collide=True)
    m.box(0, 24.0, 11.1, 21.5, 12.2, 0.35, 'glass')
    m.box(0, 37.4, 0, 27.2, 1.1, 23.2, 'alum')
    m.box(0, 38.5, 10.6, 9.8, 1.9, 0.28, 'dark')
    m.sign_quad(0, 38.55, 10.78, 9.5, 1.78, 'bagui_roof')
    if m.detail:
        for bx in (-8.5, -2.8, 2.8, 8.5):
            m.box(bx, 23.8, 11.25, 0.72, 12.8, 0.45, 'beige')
        m.beam([0, 38.5, 0], [0, 44.5, 0], 0.16, 'alum', sections=6)
    m.pose = (-54.0, 0.0, 78.0, math.atan2(0.952, 0.305))
    m.box(0, 23.2, 0, 22.0, 6.8, 18.0, 'beige')
    m.box(0, 23.8, 9.1, 18.5, 5.4, 0.32, 'glass')
    m.pose = (0.0, 0.0, 0.0, 0.0)

    # ------------------------------------------------------------------
    # 3. West Frontage 3: Yangqiao White-Tiled Block & '金马大厦' Shaft
    # ------------------------------------------------------------------
    m.prism(WEST_JINMA_OV, -2.5, 7.0, 'dark', collide=True, cap_mat='white', footing=True)
    m.prism(WEST_JINMA_OV, 4.5, 22.7, 'white', collide=True, cap_mat='roof')
    annex = [(-93.23,170.59),(-87.41,157.37),(-96.83,153.17),(-102.55,166.72)]
    m.prism(annex, -2.5, 10.5, 'white', collide=True, cap_mat='roof', footing=True)
    _street_facade(m, (-84.53, 195.61), (-48.10, 101.30), 1, 0.0, 4.5, 27.2, 'white', 4, 12)
    m.pose = (-64.6, 0.0, 144.0, math.atan2(0.933, 0.360))
    m.box(-2.0, 5.0, 0.85, 3.8, 23.2, 0.85, 'dark')
    m.sign_quad(-2.0, 12.6, 1.32, 3.4, 14.4, 'jinma_vert')
    m.box(-18.0, 17.6, 0.78, 14.6, 1.85, 0.28, 'dark')
    m.sign_quad(-18.0, 17.66, 0.925, 14.3, 1.72, 'hexie_sign')
    m.pose = (0.0, 0.0, 0.0, 0.0)

    # ------------------------------------------------------------------
    # 4. East Frontages 1..4 (Shizijie S to Central Square NW)
    # ------------------------------------------------------------------
    m.prism(EAST_679990110, -4.5, 6.6, 'dark', collide=True, cap_mat='beige', footing=True)
    m.prism(EAST_679990110, 2.1, 13.2, 'white', collide=True, cap_mat='roof')
    _street_facade(m, (76.25, -176.64), (65.27, -140.18), 1, -2.3, 4.4, 17.6, 'white', 1, 5)

    m.prism(EAST_679990111, -3.0, 7.4, 'dark', collide=True, cap_mat='white', footing=True)
    m.prism(EAST_679990111, 4.4, 14.0, 'white', collide=True, cap_mat='roof')
    _street_facade(m, (64.44, -137.42), (52.37, -97.14), 1, 0.0, 4.4, 18.4, 'white', 3, 6)

    m.prism(EAST_264904810, -2.5, 7.3, 'dark', collide=True, cap_mat='beige', footing=True)
    m.prism(EAST_264904810, 4.8, 16.8, 'beige', collide=True, cap_mat='roof')
    _street_facade(m, (52.07, -80.70), (37.86, -36.80), 1, 0.0, 4.8, 21.6, 'beige', 5, 6)

    m.prism(EAST_675591854, -2.5, 6.7, 'dark', collide=True, cap_mat='white', footing=True)
    m.prism(EAST_675591854, 4.2, 11.0, 'white', collide=True, cap_mat='roof')
    _street_facade(m, (36.14, -30.97), (28.70, -9.00), 1, 0.0, 4.2, 15.2, 'white', 7, 4)

    # ------------------------------------------------------------------
    # 5. East Frontage 5: Yangqiao East Molded Podium & Hotel Tower (way/675586420)
    # ------------------------------------------------------------------
    m.prism(EAST_YANGQIAO_675586420, -2.5, 14.7, 'alum', collide=True, cap_mat='roof', footing=True)
    _street_facade(m, (-23.12, 171.54), (-46.64, 212.92), 1, 0.0, 4.5, 12.2, 'alum', 6, 6)
    m.pose = (-14.0, 0.0, 214.0, math.atan2(-0.92, 0.38))
    m.box(0, 12.2, 0, 32.0, 12.6, 22.0, 'beige', collide=True)
    m.box(0, 13.0, 11.1, 28.0, 10.8, 0.30, 'glass')
    m.pose = (0.0, 0.0, 0.0, 0.0)

    # ------------------------------------------------------------------
    # 6. Street-Profile-Driven Medians, Redwood Planter Dividers, Bus Stops & Trees
    # ------------------------------------------------------------------
    by_way, junc_mask = _load_zhongshan_street_profile()
    corridor_clip = box(-1060.0, -76.0, -885.0, 302.0)

    east_road = by_way[258911170]
    west_roads = [by_way[259016852], by_way[259020518]]

    # Yangqiao platforms 2642197676 / 2643390973 are already emitted by streets.py south of the bridge.
    bus_specs = [
        # (road, fraction_along, station_key)
        (east_road, 0.78, 'bus_shizijie'),
        (west_roads[0], 0.16, 'bus_shizijie'),
        (east_road, 0.31, None),
        (west_roads[1], 0.42, None),
    ]
    bus_pullin_zones = []
    for road, frac, station_key in bus_specs:
        sw_line = road.line.offset_curve(road.width / 2.0 + max(road.right, 2.5) * 0.58)
        d = sw_line.length * frac
        pt = sw_line.interpolate(d)
        bus_pullin_zones.append(pt.buffer(11.5))
        if station_key is None:
            continue
        p_a = sw_line.interpolate(max(0.0, d - 1.0))
        p_b = sw_line.interpolate(min(sw_line.length, d + 1.0))
        tx, tz = p_b.x - p_a.x, p_b.y - p_a.y
        # Outward (+offset) on both one-way carriageways is to the right of travel:
        # travel tangent is (tx, tz), so inward toward carriageway (+X of pose) is (-tz, tx)?
        # Check: inBuilder._transform, local +X maps to (cos(yaw), -sin(yaw)), local +Z maps to (sin(yaw), cos(yaw)).
        # Setting local +Z along (-tx, -tz) or (+tx, +tz) so local +X points INWARD toward road.line:
        road_pt = road.line.interpolate(road.line.project(pt))
        inward_x, inward_z = road_pt.x - pt.x, road_pt.y - pt.y
        # Local +X = (cos(yaw), -sin(yaw)) == normalized (inward_x, inward_z) -> yaw = atan2(-inward_z, inward_x)
        shelter_yaw = math.atan2(-inward_z, inward_x)
        lx, lz = pt.x - AX, pt.y - AZ
        _bus_shelter(m, lx, m.surface.ground(lx,lz), lz, shelter_yaw, station_key=station_key,
                     graded=road is west_roads[0] and station_key == 'bus_shizijie')

    divider_mask = unary_union([junc_mask, *bus_pullin_zones])
    footbridge_fp = _sanduo_footbridge_footprint()
    road_surface, sidewalk = surfaces('zhongshan_road', 260)
    paved = translate(road_surface.union(sidewalk), AX, AZ)

    # Central green median along exact midpoint between east & west paired carriageways
    median_raw = east_road.line.offset_curve(-(east_road.width / 2.0 + 0.40)).intersection(corridor_clip).difference(junc_mask).difference(paved.buffer(.85))
    for seg in _iter_lines(median_raw):
        _median_curve(m, seg)

    # Redwood flower planter dividers on each carriageway's outermost lane line:
    # offset = road.width * ((road.lanes - 1) / road.lanes - 0.5)
    for road in [east_road, *west_roads]:
        divider_offset = road.width * ((road.lanes - 1) / float(road.lanes) - 0.5)
        div_raw = road.line.offset_curve(divider_offset).intersection(corridor_clip).difference(divider_mask).difference(paved.buffer(.50))
        for seg in _iter_lines(div_raw):
            _planter_divider_curve(m, seg)

        # Sidewalk camphor street trees along the 2.5 m sidewalk (clear of intersections & bus shelters)
        if m.detail:
            tree_line = road.line.offset_curve(road.width / 2.0 + max(road.right, 2.5) * 0.62).intersection(corridor_clip).difference(divider_mask)
            idx_counter = 0
            for seg in _iter_lines(tree_line):
                n_trees = max(1, int(seg.length // 26.0))
                for k in range(n_trees):
                    pt = seg.interpolate(seg.length * (k + 0.5) / n_trees)
                    if pt.distance(footbridge_fp) < 4.5:
                        idx_counter += 1
                        continue
                    tx, tz = pt.x - AX, pt.y - AZ
                    m.street_tree(
                        tx, m.surface.ground(tx,tz), tz,
                        height=8.8, spread=3.5, kind='camphor',
                        lanterns=(idx_counter % 2 == 0), collide=True,
                    )
                    idx_counter += 1

    # Overhead municipal blue road direction sign gantry on Yangqiao north approach (02-2024.jpg left)
    sw_yq = west_roads[1].line.offset_curve(west_roads[1].width / 2.0 + 1.4)
    g_pt = sw_yq.interpolate(sw_yq.length * 0.72)
    g_a = sw_yq.interpolate(sw_yq.length * 0.68)
    g_b = sw_yq.interpolate(sw_yq.length * 0.76)
    # Gantry faces south (+Z) toward northbound/approaching traffic
    g_yaw = math.atan2(g_b.x - g_a.x, g_b.y - g_a.y)
    gx, gz = g_pt.x - AX, g_pt.y - AZ
    m.pose = (gx, m.surface.ground(gx,gz), gz, g_yaw)
    m.cylinder_y(0, 0.0, 6.8, 0, 0.22, 'alum', sections=8 if m.detail else 5, collide=True)
    m.beam([0, 6.2, 0], [8.8, 6.2, 0], 0.09, 'alum', sections=6)
    m.box(4.6, 5.05, 0.12, 3.7, 2.15, 0.08, 'alum')
    m.sign_quad(4.6, 5.08, 0.18, 3.6, 2.08, 'road_yangqiao', double_sided=True)
    m.pose = (0.0, 0.0, 0.0, 0.0)


if __name__ == '__main__':
    export_landmark('zhongshan_road', build_zhongshan_road, reuse_atlas=True)
