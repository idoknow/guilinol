"""Seven Star Park core scenic ensemble: Huaxia Light Relief Wall & Plaza, Huaqiao East
Welcome Forecourt, Valley Pond Bridge Balustrades & Island Hexagonal Pavilion, Camel Hill
Lakeside Pavilion & Terrace, and unified park guide boards & garden lanterns (IDOK-398).

All geometry stays strictly inside OSM `way/243874128` (Seven Star Park) and shares the
deterministic 1024x1024 `qixing_atlas` KTX2 texture with `guihai_gate` and
`qixing_tuofeng_gate` (only 2 batched draw calls total, zero dynamic light sources).
"""
import math
from pathlib import Path
import sys

import numpy as np
import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qixing_kit import (
    QixingBuilder,
    _apply_planar_uv,
    _box_mesh,
    _cylinder_mesh,
    hex_pavilion_roof,
    swept_hip_roof,
)


def _add_paving_disc(b: QixingBuilder, cx: float, cz: float, radius: float, segments: int,
                     slot: str, y_lift: float = 0.03, skirt: float = 0.08):
    """Thin grounded polygonal plaza paving slab (top at floor + y_lift, grounded skirt)."""
    g = b.floor(cx, cz, include_peaks=False)
    top_y = g + y_lift
    bot_y = g - skirt
    verts = [(cx, top_y, cz)]
    ring_top = []
    ring_bot = []
    for i in range(segments):
        ang = 2.0 * math.pi * i / segments
        px, pz = cx + radius * math.cos(ang), cz + radius * math.sin(ang)
        ring_top.append(len(verts))
        verts.append((px, top_y, pz))
        ring_bot.append(len(verts))
        verts.append((px, bot_y, pz))
    faces = []
    for i in range(segments):
        j = (i + 1) % segments
        # Top fan (winding upward: +Y)
        faces.append((0, ring_top[j], ring_top[i]))
        # Outer rim skirt
        faces.append((ring_top[i], ring_top[j], ring_bot[j]))
        faces.append((ring_top[i], ring_bot[j], ring_bot[i]))
    mesh = trimesh.Trimesh(np.array(verts, float), np.array(faces, int), process=False)
    _apply_planar_uv(mesh, slot)
    b.add_mesh(mesh, collide=False)


def _add_paving_ring(b: QixingBuilder, cx: float, cz: float, r_in: float, r_out: float,
                     segments: int, slot: str, y_lift: float = 0.036):
    g = b.floor(cx, cz, include_peaks=False)
    y = g + y_lift
    verts = []
    for i in range(segments):
        ang = 2.0 * math.pi * i / segments
        ca, sa = math.cos(ang), math.sin(ang)
        verts.append((cx + r_in * ca, y, cz + r_in * sa))
        verts.append((cx + r_out * ca, y, cz + r_out * sa))
    faces = []
    for i in range(segments):
        j = (i + 1) % segments
        a0, a1 = 2 * i, 2 * i + 1
        b0, b1 = 2 * j, 2 * j + 1
        faces.append((a0, b0, b1))
        faces.append((a0, b1, a1))
    mesh = trimesh.Trimesh(np.array(verts, float), np.array(faces, int), process=False)
    _apply_planar_uv(mesh, slot)
    b.add_mesh(mesh, collide=False)


def _build_huaqiao_east(b: QixingBuilder, level: int):
    """Sub-site A: Huaqiao East Welcome Forecourt (clear of IDOK-22 huaqiao.glb)."""
    # Anchor is (578.0, 405.0); Huaqiao east stairs land around (438.7, 372.1).
    # Place scenic boulder & welcome amenities at world (453, 366) & (456, 379) -> local (-125, -39) & (-122, -26).
    rx, rz = -125.0, -39.0
    rg = b.floor(rx, rz, include_peaks=False)
    # Granite landscaped planter pedestal (terrain-hugging base!) + engraved karst scenic boulder "七星公园"
    b.grounded_box(rx, rz, 4.6, 2.2, 0.44, 'granite_dark', skirt=0.09, collide=True, yaw=0.45)
    b.box((rx, rg + 0.52, rz), (4.2, 0.14, 1.85), 'foliage_bed', yaw=0.45)
    # Asymmetric sculpted karst boulder cluster (high crag left, low wide rock right, tilted apex)
    byaw = 0.45
    bc, bs = math.cos(byaw), math.sin(byaw)
    b.tapered_rock((rx, rg + 1.56, rz), 3.40, 2.20, 2.38, 1.24, 0.86,
                   top_shift_x=-0.34, top_shift_z=-0.06, collide=True, yaw=byaw)
    # Asymmetric flanking crags: tall slender crag on left, lower broad shoulder rock on right
    for wing_lx, bw, tw, wh, bd, td, shift in (
        (-1.72, 1.48, 0.50, 2.08, 0.92, 0.50, 0.34),
        (1.68, 1.58, 0.78, 1.32, 0.90, 0.58, -0.22),
    ):
        wx = rx + bc * wing_lx
        wz = rz - bs * wing_lx
        b.tapered_rock((wx, rg + 0.42 + wh / 2.0, wz), bw, tw, wh, bd, td,
                       top_shift_x=shift, collide=True, yaw=byaw)
    # Organic low foreground karst stones framing planter corners
    if level < 2:
        for lx_s, lz_s, bw, tw, wh in ((-1.38, 0.62, 0.95, 0.44, 0.68), (1.35, -0.58, 0.88, 0.40, 0.56)):
            ax_r = rx + bc * lx_s + bs * lz_s
            az_r = rz - bs * lx_s + bc * lz_s
            b.tapered_rock((ax_r, rg + 0.42 + wh / 2.0, az_r), bw, tw, wh, 0.66, 0.38,
                           top_shift_x=0.10, collide=False, yaw=byaw + 0.28)
    # High-contrast engraved red-lettered "七星公园" front & back dressed-stone faces
    for side in (-1, 1):
        nx, nz = bs * side * 0.56, bc * side * 0.56
        b.box((rx + nx, rg + 1.48, rz + nz), (2.48, 0.76, 0.04), 'sign_qixing',
              glow=True, yaw=byaw + (math.pi if side < 0 else 0.0))
    # Subtle warm ground uplight strip at boulder base
    if level < 2:
        b.box((rx, rg + 0.56, rz), (2.2, 0.06, 1.15), 'granite_light', lit=True, yaw=0.45)
        b.garden_lamp(-128.5, -36.5, height=3.1, collide=True)
        b.garden_lamp(-121.0, -41.0, height=3.1, collide=True)

    # Park map guide board & resting stone bench south of east approach
    b.guide_board(-122.0, -26.5, yaw=-2.35, collide=True)
    if level == 0:
        b.stone_bench(-118.5, -29.0, yaw=-2.35, length=1.8, collide=True)


def _build_huaxia_plaza(b: QixingBuilder, level: int):
    """Sub-site B: Huaxia Light Plaza concentric granite paving & curved relief wall."""
    # Anchor sits at plaza center (578.0, 405.0) -> local (0, 0).
    segs = 28 if level == 0 else (20 if level == 1 else 12)
    # Multi-tone granite paving disc + concentric dark bluestone rings sitting cleanly
    # above the +0.22 m road slab (skirt bites -0.10 m into terrain so grounding stays 0-fail).
    _add_paving_disc(b, 0.0, 0.0, 27.5, segs, 'granite_light', y_lift=0.255, skirt=0.10)
    _add_paving_ring(b, 0.0, 0.0, 25.8, 27.4, segs, 'granite_dark', y_lift=0.266)
    _add_paving_ring(b, 0.0, 0.0, 14.2, 15.2, segs, 'granite_dark', y_lift=0.266)
    _add_paving_ring(b, 0.0, 0.0, 4.6, 5.4, segs, 'granite_dark', y_lift=0.266)

    # Curved monumental polychrome granite relief wall "华夏之光" along NE rim of way/1026675593
    # Arc center (local -1, +2), radius 30.8 m, angle from -112 deg (NW) through -45 deg (NE) to +14 deg (SE)
    arc_cx, arc_cz, arc_r = -1.0, 2.0, 30.8
    n_bays = 12 if level < 2 else 8
    a0 = math.radians(-112.0)
    a1 = math.radians(14.0)
    angles = np.linspace(a0, a1, n_bays + 1)

    for i in range(n_bays):
        ang0, ang1 = float(angles[i]), float(angles[i + 1])
        amid = 0.5 * (ang0 + ang1)
        p0 = (arc_cx + arc_r * math.cos(ang0), arc_cz + arc_r * math.sin(ang0))
        p1 = (arc_cx + arc_r * math.cos(ang1), arc_cz + arc_r * math.sin(ang1))
        mx, mz = 0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1])
        chord = math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + 0.14
        # Tangent yaw so local +X runs along chord, local +Z faces inward toward plaza center
        yaw = -math.atan2(p1[1] - p0[1], p1[0] - p0[0])
        g = b.floor(mx, mz, include_peaks=False)

        # Stepped dark granite plinth base (grounded -0.18 m into terrain)
        b.box((mx, g + 0.28, mz), (chord, 0.92, 1.35), 'granite_dark', collide=True, yaw=yaw)
        # Main carved polychrome granite relief bay (height 3.65 m -> total ~4.4 m, warm night wash)
        b.box((mx, g + 2.54, mz), (chord - 0.12, 3.62, 0.88), 'huaxia_relief', collide=True, glow=True, yaw=yaw)
        # Granite cornice coping cap
        b.box((mx, g + 4.46, mz), (chord + 0.08, 0.24, 1.12), 'granite_light', collide=True, yaw=yaw)

        # Pilaster divider column at each bay joint
        if level < 2:
            pg = b.floor(p0[0], p0[1], include_peaks=False)
            b.box((p0[0], pg + 2.30, p0[1]), (0.48, 4.95, 1.18), 'granite_light', collide=True, yaw=yaw)
            # Subtle warm wash light strip embedded along plinth ledge facing plaza
            inward_x = -math.cos(amid) * 0.58
            inward_z = -math.sin(amid) * 0.58
            b.box((mx + inward_x, g + 0.78, mz + inward_z), (chord * 0.72, 0.07, 0.08),
                  'granite_light', lit=True, yaw=yaw)

    # Central monumental "华夏之光" stele centerpiece at midpoint of arc (facing SW toward Flower Bridge)
    mid_ang = 0.5 * (a0 + a1)
    cx = arc_cx + (arc_r - 0.35) * math.cos(mid_ang)
    cz = arc_cz + (arc_r - 0.35) * math.sin(mid_ang)
    # Face inward toward plaza center (-cos, -sin)
    face_yaw = math.atan2(-math.cos(mid_ang), -math.sin(mid_ang))
    cg = b.floor(cx, cz, include_peaks=False)
    b.box((cx, cg + 2.75, cz), (6.1, 5.8, 1.38), 'granite_dark', collide=True, yaw=face_yaw)
    b.box((cx, cg + 5.75, cz), (6.5, 0.30, 1.62), 'granite_light', collide=True, yaw=face_yaw)
    # Gold-inscribed "华夏之光" centerpiece plaque facing plaza (warm night glow)
    nx, nz = math.sin(face_yaw) * 0.72, math.cos(face_yaw) * 0.72
    b.box((cx + nx, cg + 3.65, cz + nz), (5.1, 1.72, 0.04), 'sign_huaxia', glow=True, yaw=face_yaw)
    if level < 2:
        b.box((cx + nx * 1.05, cg + 2.66, cz + nz * 1.05), (4.8, 0.08, 0.08), 'granite_light', lit=True, yaw=face_yaw)

    # Perimeter stone benches, courtyard lanterns (kept at all LODs so night lamps never vanish at mid-range)
    for deg in (-155, -128, 32, 65, 115, 165):
        rad = math.radians(deg)
        lx, lz = 24.5 * math.cos(rad), 24.5 * math.sin(rad)
        b.garden_lamp(lx, lz, height=3.35, collide=True)
    if level == 0:
        for deg in (-142, 48, 92, 145):
            rad = math.radians(deg)
            bx, bz = 21.8 * math.cos(rad), 21.8 * math.sin(rad)
            byaw = math.atan2(-math.cos(rad), -math.sin(rad))
            b.stone_bench(bx, bz, yaw=byaw, length=2.1, collide=True, y_offset=0.25)
    # Guide board near SW plaza entry (local -24, -6 -> world 554, 399)
    b.guide_board(-24.0, -6.5, yaw=0.72, collide=True)


def _add_bridge_balustrade(b: QixingBuilder, p0, p1, end0: float, end1: float, arch_lift: float,
                           half_width: float, level: int):
    """Granite bridge parapets, newel posts, and terrain-hugging submerged stone piers."""
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    length = math.hypot(dx, dz)
    ux, uz = dx / length, dz / length
    nx, nz = -uz, ux
    yaw = -math.atan2(dz, dx)
    datum = b.datum

    # Submerged granite bridge piers at 25% & 75% span, bottom vertices following pond bed slope
    for frac in (0.25, 0.75):
        px, pz = p0[0] + dx * frac, p0[1] + dz * frac
        deck_y = (end0 * (1.0 - frac) + end1 * frac + arch_lift * math.sin(math.pi * frac)) - datum
        # Extend pier top slightly into curb underside so parapet & pier form one connected assembly
        b.slope_pier(px, pz, 0.68, half_width * 2.0 + 0.36, deck_y + 0.08,
                     'granite_dark', skirt=0.10, collide=True, yaw=yaw)

    # Segmented arched stone parapets on both sides (all connected to the grounded piers & end posts)
    segs = 6 if level < 2 else 3
    for side in (-1, 1):
        ox, oz = nx * side * half_width, nz * side * half_width
        for i in range(segs):
            f0, f1 = i / segs, (i + 1) / segs
            fm = 0.5 * (f0 + f1)
            mx = p0[0] + dx * fm + ox
            mz = p0[1] + dz * fm + oz
            seg_len = length / segs + 0.18
            y_deck = (end0 * (1.0 - fm) + end1 * fm + arch_lift * math.sin(math.pi * fm)) - datum
            # Curb overlaps both piers and adjacent segments into one rigid connected bridge frame
            b.box((mx, y_deck + 0.08, mz), (seg_len, 0.28, 0.26), 'granite_dark', collide=True, yaw=yaw)
            b.box((mx, y_deck + 0.86, mz), (seg_len, 0.12, 0.22), 'granite_light', collide=True, yaw=yaw)
            if level < 2:
                b.box((mx, y_deck + 0.48, mz), (seg_len - 0.08, 0.64, 0.14), 'granite_light', yaw=yaw)
        # End & mid stone newel posts (+ warm lantern finials on ends)
        post_fracs = (0.0, 0.5, 1.0) if level < 2 else (0.0, 1.0)
        for pf in post_fracs:
            px = p0[0] + dx * pf + ox
            pz = p0[1] + dz * pf + oz
            y_deck = (end0 * (1.0 - pf) + end1 * pf + arch_lift * math.sin(math.pi * pf)) - datum
            y_top = y_deck + 1.06
            if pf in (0.0, 1.0):
                b.slope_pier(px, pz, 0.30, 0.30, y_top, 'granite_light', skirt=0.10, collide=True, yaw=yaw)
            else:
                b.box((px, (y_deck - 0.06 + y_top) / 2.0, pz), (0.28, y_top - (y_deck - 0.06), 0.28),
                      'granite_light', collide=True, yaw=yaw)
            if level < 2 and pf in (0.0, 1.0):
                b.box((px, y_top + 0.08, pz), (0.22, 0.20, 0.22), 'granite_light', lit=True, yaw=yaw)


def _build_pond_bridges_and_island(b: QixingBuilder, level: int):
    """Sub-site C: Twin valley pond bridges + hexagonal island pavilion「揽胜亭」."""
    # World -> local relative to anchor (578.0, 405.0)
    ax, az = 578.0, 405.0
    # North bridge way/839252967: (647.81, 625.76) -> (642.79, 621.59)
    _add_bridge_balustrade(
        b, (647.81 - ax, 625.76 - az), (642.79 - ax, 621.59 - az),
        155.86, 155.86, 0.56, 1.48, level,
    )
    # South bridge way/839252969: (659.74, 656.35) -> (664.93, 647.16)
    _add_bridge_balustrade(
        b, (659.74 - ax, 656.35 - az), (664.93 - ax, 647.16 - az),
        155.74, 155.85, 0.58, 1.48, level,
    )

    # Hexagonal lakeside pavilion「揽胜亭」on dry flat island center (world 654.0, 636.0 -> local 76.0, 231.0)
    px, pz = 654.0 - ax, 636.0 - az
    pg = b.floor(px, pz, include_peaks=False)
    # Two-tier octagonal granite terrace grounded -0.18 m into island earth
    _add_paving_disc(b, px, pz, 3.65, 6, 'granite_dark', y_lift=0.18, skirt=0.22)
    _add_paving_disc(b, px, pz, 3.15, 6, 'granite_light', y_lift=0.34, skirt=0.16)
    r_col = 2.55
    eave_y = pg + 3.25
    secs = 10 if level == 0 else (8 if level == 1 else 6)
    corners = []
    for i in range(6):
        ang = i * math.pi / 3.0 + math.pi / 6.0
        cx, cz = px + r_col * math.cos(ang), pz + r_col * math.sin(ang)
        corners.append((cx, cz, ang))
        b.column(cx, cz, eave_y, 0.13, plinth_h=0.44, sections=secs, collide=True)
    # Perimeter tie-beams + 4 timber美人靠 seats (leaving 2 opposite entry bays wide open!)
    for i in range(6):
        j = (i + 1) % 6
        x0, z0, _ = corners[i]
        x1, z1, _ = corners[j]
        mx, mz = 0.5 * (x0 + x1), 0.5 * (z0 + z1)
        span = math.hypot(x1 - x0, z1 - z0)
        yaw = -math.atan2(z1 - z0, x1 - x0)
        b.box((mx, eave_y - 0.14, mz), (span, 0.22, 0.20), 'timber_vermilion', collide=True, yaw=yaw)
        if level < 2 and i not in (1, 4):
            # Traditional perimeter seat bench & backrest anchored down into the stone terrace
            b.box((mx, pg + 0.72, mz), (span - 0.12, 0.08, 0.42), 'timber_dark', collide=True, yaw=yaw)
            b.box((mx, pg + 0.48, mz), (span - 0.24, 0.44, 0.18), 'granite_dark', collide=True, yaw=yaw)
            b.box((mx, pg + 1.12, mz), (span - 0.12, 0.10, 0.10), 'timber_vermilion', collide=True, yaw=yaw)
            b.box((mx, pg + 0.92, mz), (0.12, 0.44, 0.12), 'timber_vermilion', yaw=yaw)
    # Sweeping six-sided Guilin upturned tiled roof
    for part in hex_pavilion_roof(px, eave_y + 0.02, pz, 3.95, 2.05, flare=0.42):
        b.add_mesh(part, collide=True)
    # Warm central palace lantern inside pavilion
    if level < 2:
        b.lantern(px, eave_y - 0.10, pz, detail=(level == 0))
    # Guide board near island bridge path (world 661.0, 642.5)
    b.guide_board(661.2 - ax, 642.2 - az, yaw=-1.15, collide=True)


def _build_camel_lookout(b: QixingBuilder, level: int):
    """Sub-site D: Camel Hill lakeside balustrade, viewing pavilion「观驼亭」& carved rock plaque."""
    ax, az = 578.0, 405.0
    # 1. Lakeside granite balustrade along CAMEL_LOOKOUT west edge: (858.2, 856.2) -> (871.4, 822.2)
    p0 = (858.2 - ax, 856.2 - az)
    p1 = (871.4 - ax, 822.2 - az)
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    length = math.hypot(dx, dz)
    yaw = -math.atan2(dz, dx)
    n_seg = 10 if level < 2 else 5
    for i in range(n_seg):
        f0, f1 = i / n_seg, (i + 1) / n_seg
        fm = 0.5 * (f0 + f1)
        mx, mz = p0[0] + dx * fm, p0[1] + dz * fm
        g = b.floor(mx, mz, include_peaks=False)
        seg_len = length / n_seg + 0.06
        # Terrain-hugging coping curb + granite top handrail
        b.slope_pier(mx, mz, seg_len, 0.30, g + 0.24, 'granite_dark', skirt=0.09, collide=True, yaw=yaw)
        b.box((mx, g + 0.90, mz), (seg_len, 0.12, 0.24), 'granite_light', collide=True, yaw=yaw)
        if level < 2:
            b.box((mx, g + 0.56, mz), (seg_len - 0.14, 0.64, 0.14), 'granite_light', yaw=yaw)
        # Vertical newel post at joint (terrain-hugging bottom)
        jx, jz = p0[0] + dx * f0, p0[1] + dz * f0
        jg = b.floor(jx, jz, include_peaks=False)
        b.slope_pier(jx, jz, 0.28, 0.28, jg + 1.10, 'granite_light', skirt=0.09, collide=True, yaw=yaw)
        if level < 2 and i % 3 == 0:
            b.box((jx, jg + 1.18, jz), (0.20, 0.18, 0.20), 'granite_light', lit=True, yaw=yaw)
    # Final post
    jg1 = b.floor(p1[0], p1[1], include_peaks=False)
    b.slope_pier(p1[0], p1[1], 0.28, 0.28, jg1 + 1.10, 'granite_light', skirt=0.09, collide=True, yaw=yaw)

    # 2. Single-eave Guilin viewing pavilion「观驼亭」on east terrace edge (world 874.5, 839.0)
    # Faces NW directly toward Camel Hill (828.5, 797.1) across the pond!
    px, pz = 874.5 - ax, 839.0 - az
    pg = b.floor(px, pz, include_peaks=False)
    pav_yaw = math.atan2(828.5 - 874.5, 797.1 - 839.0)  # faces Camel Hill
    c, s = math.cos(pav_yaw), math.sin(pav_yaw)
    # Terrain-hugging granite platform deck (no deep uphill burial!)
    b.grounded_box(px, pz, 4.8, 3.8, 0.24, 'granite_light', skirt=0.10, collide=True, yaw=pav_yaw)
    plat_top = max(
        b.floor(px + c * dx_c + s * dz_c, pz - s * dx_c + c * dz_c, include_peaks=False)
        for dx_c in (-2.4, 2.4) for dz_c in (-1.9, 1.9)
    ) + 0.24
    secs = 10 if level == 0 else (8 if level == 1 else 6)
    eave_y = plat_top + 3.05
    for lx in (-1.95, 1.95):
        for lz in (-1.45, 1.45):
            wx = px + c * lx + s * lz
            wz = pz - s * lx + c * lz
            b.column(wx, wz, eave_y, 0.14, plinth_h=0.45, sections=secs, collide=True)
    # Tie beams & back bench anchored solidly into platform deck
    b.box((px, eave_y - 0.14, pz), (4.2, 0.24, 3.2), 'timber_vermilion', collide=True, yaw=pav_yaw)
    if level < 2:
        bx = px + s * (-1.25)
        bz = pz + c * (-1.25)
        b.box((bx, plat_top + 0.44, bz), (3.4, 0.09, 0.48), 'timber_dark', collide=True, yaw=pav_yaw)
        b.box((bx, plat_top + 0.18, bz), (3.1, 0.46, 0.20), 'granite_dark', collide=True, yaw=pav_yaw)
        b.box((bx, plat_top + 0.84, bz), (3.4, 0.10, 0.10), 'timber_vermilion', collide=True, yaw=pav_yaw)
        b.box((bx, plat_top + 0.64, bz), (0.12, 0.42, 0.12), 'timber_vermilion', yaw=pav_yaw)
    # Swept upturned grey-tile hip roof rotated to pavilion yaw
    for part in swept_hip_roof(0.0, eave_y, 0.0, 5.9, 4.9, 1.38, flare=0.34):
        part.apply_transform(trimesh.transformations.rotation_matrix(pav_yaw, [0, 1, 0]))
        part.apply_translation((px, 0.0, pz))
        b.add_mesh(part, collide=True)
    if level < 2:
        b.lantern(px, eave_y - 0.08, pz, detail=(level == 0))

    # 3. Asymmetric sculpted karst boulder "骆驼山 · 壶山赤霞" on open SE terrace (world 870.2, 851.6),
    # angled toward SW/SE afternoon sunlight (yaw=0.36) and 8.9 m clear of balustrade & 13.3 m south of pavilion.
    rx, rz = 870.2 - ax, 851.6 - az
    rg = b.floor(rx, rz, include_peaks=False)
    rock_yaw = 0.36
    rs, rc = math.sin(rock_yaw), math.cos(rock_yaw)
    b.grounded_box(rx, rz, 4.3, 1.72, 0.38, 'granite_dark', skirt=0.09, collide=True, yaw=rock_yaw)
    b.tapered_rock((rx, rg + 1.34, rz), 2.98, 2.05, 1.94, 1.02, 0.74,
                   top_shift_x=-0.30, top_shift_z=-0.05, collide=True, yaw=rock_yaw)
    for wing_lx, bw, tw, wh, bd, td, shift in (
        (-1.56, 1.24, 0.44, 1.66, 0.80, 0.44, 0.30),
        (1.52, 1.38, 0.66, 1.08, 0.78, 0.48, -0.18),
    ):
        wx = rx + rc * wing_lx
        wz = rz - rs * wing_lx
        b.tapered_rock((wx, rg + 0.36 + wh / 2.0, wz), bw, tw, wh, bd, td,
                       top_shift_x=shift, collide=True, yaw=rock_yaw)
    if level < 2:
        fx_r = rx + rc * 1.22 + rs * 0.58
        fz_r = rz - rs * 1.22 + rc * 0.58
        b.tapered_rock((fx_r, rg + 0.64, fz_r), 0.84, 0.42, 0.56, 0.58, 0.34,
                       top_shift_x=-0.10, collide=False, yaw=rock_yaw - 0.25)
    for side in (-1, 1):
        b.box((rx + rs * side * 0.48, rg + 1.26, rz + rc * side * 0.48), (2.36, 0.64, 0.04),
              'sign_camel', glow=True, yaw=rock_yaw + (math.pi if side < 0 else 0.0))

    # 4. Lakeside stone benches, garden lamps & guide board
    b.garden_lamp(864.5 - ax, 854.0 - az, height=3.2, collide=True)
    b.garden_lamp(875.5 - ax, 823.5 - az, height=3.2, collide=True)
    if level == 0:
        b.stone_bench(866.2 - ax, 845.5 - az, yaw=pav_yaw, length=1.85, collide=True)
        b.guide_board(873.5 - ax, 856.2 - az, yaw=pav_yaw, collide=True)


def _build_trail_rest_nodes(b: QixingBuilder, level: int):
    """Sub-site E: East ring & south valley trailside rest nodes (benches, lamps, guide boards)."""
    ax, az = 578.0, 405.0
    # East ring Putuo overlook rest node nestled right beside the footpath (world 821.5, 532.0)
    ex, ez = 821.5 - ax, 532.0 - az
    b.guide_board(ex, ez, yaw=-1.35, collide=True)
    if level < 2:
        b.garden_lamp(ex + 2.0, ez - 1.6, height=3.1, collide=True)
    if level == 0:
        b.stone_bench(ex + 1.4, ez + 1.9, yaw=-1.35, length=1.8, collide=True)

    # South valley promenade rest node between Guihai Gate & Tuofeng Gate (world 362.0, 779.0)
    sx, sz = 362.0 - ax, 779.0 - az
    b.guide_board(sx, sz, yaw=0.25, collide=True)
    if level < 2:
        b.garden_lamp(sx - 2.4, sz - 1.0, height=3.1, collide=True)
    if level == 0:
        b.stone_bench(sx + 2.2, sz - 0.6, yaw=0.25, length=1.8, collide=True)


def build(directory):
    # All Seven Star Park scenic sites sit on dry valley ground cleared by peak-setbacks.
    b = QixingBuilder('qixing_park', include_peaks=False)
    for level in range(3):
        b.clear_level()
        _build_huaqiao_east(b, level)
        _build_huaxia_plaza(b, level)
        _build_pond_bridges_and_island(b, level)
        _build_camel_lookout(b, level)
        _build_trail_rest_nodes(b, level)
        b.commit_level(level)
    b.save(directory)


if __name__ == '__main__':
    build(sys.argv[1])
