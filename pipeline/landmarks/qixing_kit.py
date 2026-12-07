"""Shared procedural textures and architectural builders for Seven Star Park (IDOK-398).

Produces a single deterministic 1024x1024 atlas shared byte-for-byte across
`guihai_gate`, `qixing_tuofeng_gate`, and `qixing_park` so the runtime KTX2 content cache
keeps only one GPU texture (1.33 MB VRAM) for the entire park suite.
Each packed LOD emits up to 3 merged draw batches (`qixing_park_mat` non-emissive surfaces,
`qixing_plaque_lit` warm night-wash plaques/reliefs sharing the same atlas, and
`qixing_lantern_lit` warm palace lanterns) with zero dynamic light sources. The base
material deliberately avoids the `*_atlas`/`*_surfaces`/`*_pave` suffixes so `night.ts`
`landmarkNight` never misclassifies grey roof tiles as lit office-tower glazing.
CJK serif plaque text falls back deterministically from Songti / NotoSerifCJK-Bold to
NotoSansCJK-Bold / Hiragino Sans GB / STHeiti Medium.
"""
from functools import cache
from io import BytesIO
import json
import math
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont
import trimesh

PIPELINE = Path(__file__).resolve().parents[1]
if str(PIPELINE) not in sys.path:
    sys.path.insert(0, str(PIPELINE))
from common import ll2xz
from world_surface import Surface

ATLAS = 1024

# Pixel rects (x, y, w, h) measured from top-left of the 1024x1024 atlas.
RECTS = {
    'granite_light':    (0,   0,   256, 256),
    'granite_dark':     (256, 0,   256, 256),
    'roof_tile':        (512, 0,   256, 256),
    'timber_vermilion': (768, 0,   256, 256),
    'timber_dark':      (0,   256, 256, 192),
    'plaster_wall':     (256, 256, 256, 192),
    'huaxia_relief':    (512, 256, 512, 192),
    'sign_tuofeng':     (0,   448, 512, 128),
    'sign_guihai':      (512, 448, 512, 128),
    'sign_qixing':      (0,   576, 512, 128),
    'sign_camel':       (512, 576, 512, 128),
    'sign_guide':       (0,   704, 512, 192),
    'sign_huaxia':      (512, 704, 512, 192),
    'stone_rock':       (0,   896, 512, 128),
    'foliage_bed':      (512, 896, 512, 128),
}

# Self-check: guarantee atlas slots never overlap or exceed 1024x1024.
def _assert_disjoint_rects():
    items = list(RECTS.items())
    for i, (ka, (xa, ya, wa, ha)) in enumerate(items):
        assert 0 <= xa and 0 <= ya and xa + wa <= ATLAS and ya + ha <= ATLAS, f'atlas rect out of bounds: {ka}'
        for kb, (xb, yb, wb, hb) in items[i + 1:]:
            overlap = (xa < xb + wb) and (xb < xa + wa) and (ya < yb + hb) and (yb < ya + ha)
            assert not overlap, f'atlas rect overlap: {ka} vs {kb}'

_assert_disjoint_rects()


def _font(size, bold=True):
    noto = '/usr/share/fonts/opentype/noto'
    candidates = []
    if bold:
        candidates.append(('/System/Library/Fonts/Supplemental/Songti.ttc', 0))
    candidates.extend((
        (f'{noto}/NotoSerifCJK-Bold.ttc', 2),
        (f'{noto}/NotoSansCJK-Bold.ttc', 2),
        (f'{noto}/NotoSerifCJK-Regular.ttc', 2),
        ('/System/Library/Fonts/Supplemental/Songti.ttc', 0 if bold else 1),
        ('/System/Library/Fonts/Hiragino Sans GB.ttc', 0),
        ('/System/Library/Fonts/STHeiti Medium.ttc', 0),
    ))
    for path, index in candidates:
        if not Path(path).exists():
            continue
        try:
            return ImageFont.truetype(path, size, index=index)
        except OSError:
            try:
                return ImageFont.truetype(path, size, index=0)
            except OSError:
                continue
    raise SystemExit('qixing_kit: no CJK serif/sans font available for park plaques')


def _paint_ashlar(arr, rect, base_rgb, mortar_rgb, bw, bh, seed, noise=10):
    x0, y0, w, h = rect
    rng = np.random.default_rng(seed)
    patch = np.empty((h, w, 3), np.uint8)
    patch[:] = mortar_rgb
    row = 0
    yy = 0
    while yy < h:
        off = (bw // 2) if (row % 2) else 0
        xx = -off
        while xx < w:
            jitter = rng.integers(-noise, noise + 1, 3)
            col = np.clip(np.array(base_rgb) + jitter, 0, 255)
            xa, xb = max(0, xx + 2), min(w, xx + bw - 1)
            ya, yb = min(h, yy + 2), min(h, yy + bh - 1)
            if xb > xa and yb > ya:
                patch[ya:yb, xa:xb] = col
                # Subtle granite speckle
                grain = rng.integers(-6, 7, (yb - ya, xb - xa, 1))
                patch[ya:yb, xa:xb] = np.clip(patch[ya:yb, xa:xb].astype(int) + grain, 0, 255).astype(np.uint8)
                # Top chamfer highlight
                patch[ya:min(yb, ya + 2), xa:xb] = np.clip(col + 12, 0, 255)
            xx += bw
        yy += bh
        row += 1
    arr[y0:y0 + h, x0:x0 + w] = patch


def _paint_tiles(arr, rect):
    x0, y0, w, h = rect
    rng = np.random.default_rng(3981)
    yy, xx = np.mgrid[0:h, 0:w]
    # Vertical cylindrical tile flutes (every 16 px) + horizontal overlap steps (every 28 px)
    flute = np.sin((xx % 16) / 16.0 * math.pi)
    overlap = ((yy % 28) < 3).astype(float)
    row_shade = 1.0 - 0.14 * ((yy % 28) / 28.0)
    lum = (56 + 26 * flute - 16 * overlap) * row_shade
    grain = rng.integers(-4, 5, (h, w))
    r = np.clip(lum * 0.96 + grain, 28, 128)
    g = np.clip(lum * 1.00 + grain, 30, 132)
    b = np.clip(lum * 1.04 + grain, 32, 138)
    arr[y0:y0 + h, x0:x0 + w] = np.stack([r, g, b], axis=-1).astype(np.uint8)


def _paint_wood(arr, rect, base_rgb, vertical, seed):
    x0, y0, w, h = rect
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w]
    axis = xx if vertical else yy
    cross = yy if vertical else xx
    wave = np.sin(axis * 0.42 + np.sin(cross * 0.04) * 2.1) * 7.0
    streak = rng.integers(-4, 5, (h, w))
    for ch in range(3):
        arr[y0:y0 + h, x0:x0 + w, ch] = np.clip(base_rgb[ch] + wave + streak, 18, 240).astype(np.uint8)


def _paint_plaster(arr, rect):
    x0, y0, w, h = rect
    rng = np.random.default_rng(3984)
    base = np.full((h, w, 3), (223, 217, 204), np.int16)
    base += rng.integers(-5, 6, (h, w, 1))
    # Subtle darker weathering at bottom dado
    dado = h - 36
    base[dado:, :] = np.clip(base[dado:, :] - 42, 0, 255)
    base[dado - 2:dado + 2, :] = (132, 130, 124)
    arr[y0:y0 + h, x0:x0 + w] = np.clip(base, 0, 255).astype(np.uint8)


def _paint_huaxia_relief(img, rect):
    """Polychrome granite bas-relief mural inspired by Seven Star Park's Huaxia Light wall."""
    x0, y0, w, h = rect
    draw = ImageDraw.Draw(img)
    # Multi-tone natural granite panel palette (black basalt, red porphyry, ochre, warm grey, cream)
    palette = [
        (68, 70, 74),    # basalt slate
        (142, 76, 62),   # crimson porphyry
        (178, 138, 92),  # ochre sandstone
        (158, 152, 140), # warm grey granite
        (124, 96, 74),   # umber granite
        (196, 186, 168), # pale limestone
    ]
    # Top cornice & bottom dado stone bands
    draw.rectangle([x0, y0, x0 + w, y0 + h], fill=(138, 133, 123))
    draw.rectangle([x0, y0, x0 + w, y0 + 18], fill=(102, 100, 95))
    draw.rectangle([x0, y0 + h - 22, x0 + w, y0 + h], fill=(92, 90, 86))

    # 8 carved historical relief bays across the 512 px strip
    bays = 8
    bw = w // bays
    for i in range(bays):
        bx = x0 + i * bw
        bg = palette[i % len(palette)]
        hi = tuple(min(255, c + 28) for c in bg)
        lo = tuple(max(0, c - 26) for c in bg)
        draw.rectangle([bx + 2, y0 + 20, bx + bw - 3, y0 + h - 24], fill=bg, outline=(80, 78, 74), width=2)
        cx, cy = bx + bw // 2, y0 + h // 2
        # Alternate authentic relief motifs: bi-disc (和氏璧), karst mountains, cloud scrolls, ancient sun-wheel
        motif = i % 4
        if motif == 0:
            # 和氏璧 / jade bi-disc with concentric carved rings
            draw.ellipse([cx - 21, cy - 21, cx + 21, cy + 21], fill=hi, outline=lo, width=3)
            draw.ellipse([cx - 9, cy - 9, cx + 9, cy + 9], fill=bg, outline=lo, width=2)
            draw.arc([bx + 6, y0 + 24, bx + bw - 6, y0 + 58], 190, 350, fill=hi, width=3)
            draw.arc([bx + 6, y0 + h - 58, bx + bw - 6, y0 + h - 24], 10, 170, fill=hi, width=3)
        elif motif == 1:
            # Stylized Guilin karst peaks + flowing river waves (山水灵渠)
            peaks = [(bx + 6, cy + 34), (bx + 18, cy - 26), (bx + 30, cy + 14),
                     (bx + 42, cy - 40), (bx + 56, cy + 34)]
            draw.polygon(peaks, fill=hi, outline=lo)
            for wy in (cy + 44, cy + 56):
                draw.line([(bx + 8, wy), (bx + 22, wy - 4), (bx + 38, wy + 4), (bx + bw - 8, wy - 2)], fill=hi, width=3)
        elif motif == 2:
            # Ancient bronze/astronomical wheel + vertical architectural columns
            draw.rectangle([bx + 12, y0 + 32, bx + bw - 12, y0 + h - 34], outline=hi, width=3)
            draw.ellipse([cx - 17, cy - 17, cx + 17, cy + 17], outline=hi, width=3)
            for ang in range(0, 360, 45):
                rx = cx + int(17 * math.cos(math.radians(ang)))
                ry = cy + int(17 * math.sin(math.radians(ang)))
                draw.line([(cx, cy), (rx, ry)], fill=hi, width=2)
        else:
            # Traditional cloud scroll medallions + terracotta arch figures
            for dy in (-38, 0, 38):
                draw.rounded_rectangle([bx + 10, cy + dy - 11, bx + bw - 10, cy + dy + 11], radius=7, fill=hi, outline=lo, width=2)
                draw.line([(bx + 18, cy + dy), (bx + bw - 18, cy + dy)], fill=lo, width=2)


def _paint_plaque(img, rect, text, bg, border, fg, font_size):
    x0, y0, w, h = rect
    draw = ImageDraw.Draw(img)
    draw.rectangle([x0, y0, x0 + w, y0 + h], fill=bg)
    draw.rectangle([x0 + 6, y0 + 6, x0 + w - 7, y0 + h - 7], outline=border, width=4)
    draw.rectangle([x0 + 13, y0 + 13, x0 + w - 14, y0 + h - 14], outline=border, width=2)
    font = _font(font_size, bold=True)
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = x0 + (w - tw) / 2 - bbox[0]
    ty = y0 + (h - th) / 2 - bbox[1]
    draw.text((tx, ty), text, fill=fg, font=font)


def _paint_guide_board(img, rect):
    """Guilin '山水印' rice-paper park guide board."""
    x0, y0, w, h = rect
    draw = ImageDraw.Draw(img)
    paper = (242, 236, 222)
    seal = (169, 80, 60)
    ink = (43, 38, 34)
    sage = (92, 118, 96)
    draw.rectangle([x0, y0, x0 + w, y0 + h], fill=paper)
    draw.rectangle([x0 + 8, y0 + 8, x0 + w - 9, y0 + h - 9], outline=seal, width=4)
    # Left vermilion seal block
    draw.rounded_rectangle([x0 + 24, y0 + 28, x0 + 118, y0 + 122], radius=8, fill=seal)
    draw.rounded_rectangle([x0 + 32, y0 + 36, x0 + 110, y0 + 114], radius=5, outline=paper, width=3)
    f_seal = _font(58, bold=True)
    sb = draw.textbbox((0, 0), '七', font=f_seal)
    draw.text((x0 + 71 - (sb[2] - sb[0]) / 2 - sb[0], y0 + 75 - (sb[3] - sb[1]) / 2 - sb[1]), '七', fill=paper, font=f_seal)
    f_title = _font(36, bold=True)
    f_sub = _font(21, bold=False)
    draw.text((x0 + 138, y0 + 30), '七星公园游览导览', fill=ink, font=f_title)
    draw.line([(x0 + 138, y0 + 78), (x0 + w - 26, y0 + 78)], fill=sage, width=2)
    draw.text((x0 + 138, y0 + 90), '花桥 · 华夏之光 · 湖心亭', fill=ink, font=f_sub)
    draw.text((x0 + 138, y0 + 124), '骆驼山 · 驼峰门 · 桂海碑林', fill=sage, font=f_sub)
    # Minimal ink karst peak silhouette bottom-left
    draw.polygon([(x0 + 24, y0 + 164), (x0 + 48, y0 + 134), (x0 + 70, y0 + 150),
                  (x0 + 92, y0 + 130), (x0 + 118, y0 + 164)], fill=sage)


def _paint_rock(arr, rect):
    """Organic Guilin karst limestone texture (horizontal strata + weathered pockets, zero vertical stripes)."""
    x0, y0, w, h = rect
    rng = np.random.default_rng(3989)
    yy, xx = np.mgrid[0:h, 0:w].astype(float)
    # Multi-frequency organic mottled limestone with gentle irregular horizontal sedimentary strata
    strata = np.sin(yy * 0.11 + np.sin(xx * 0.035) * 2.8 + np.cos(xx * 0.017 + yy * 0.02) * 2.0) * 9.0
    mottle = (
        np.sin(xx * 0.028 + yy * 0.041) * 8.0
        + np.cos(xx * 0.063 - yy * 0.052) * 6.0
        + np.sin((xx + yy * 1.4) * 0.09) * 4.0
    )
    # Subtle karst pitting & mineral warmth variation
    grain = rng.integers(-7, 8, (h, w)).astype(float)
    base = 158.0 + strata + mottle + grain
    r = np.clip(base * 1.01, 86, 214)
    g = np.clip(base * 0.99, 86, 210)
    b = np.clip(base * 0.93, 80, 198)
    arr[y0:y0 + h, x0:x0 + w] = np.stack([r, g, b], axis=-1).astype(np.uint8)


def _paint_foliage(arr, rect):
    x0, y0, w, h = rect
    rng = np.random.default_rng(3990)
    base = np.zeros((h, w, 3), np.uint8)
    base[:, :, 0] = rng.integers(46, 74, (h, w))
    base[:, :, 1] = rng.integers(82, 118, (h, w))
    base[:, :, 2] = rng.integers(42, 66, (h, w))
    # Subtle golden osmanthus blossom specks
    bloom = rng.random((h, w)) < 0.028
    base[bloom] = (205, 168, 78)
    arr[y0:y0 + h, x0:x0 + w] = base


@cache
def qixing_atlas_image() -> Image.Image:
    """Generate the shared deterministic 1024x1024 Seven Star Park atlas."""
    arr = np.full((ATLAS, ATLAS, 3), 180, np.uint8)
    _paint_ashlar(arr, RECTS['granite_light'], (198, 191, 177), (154, 148, 138), 64, 32, seed=3980, noise=8)
    _paint_ashlar(arr, RECTS['granite_dark'], (126, 131, 128), (94, 98, 96), 48, 24, seed=3982, noise=8)
    _paint_tiles(arr, RECTS['roof_tile'])
    _paint_wood(arr, RECTS['timber_vermilion'], (146, 52, 40), vertical=True, seed=3983)
    _paint_wood(arr, RECTS['timber_dark'], (92, 64, 48), vertical=False, seed=3985)
    _paint_plaster(arr, RECTS['plaster_wall'])
    _paint_rock(arr, RECTS['stone_rock'])
    _paint_foliage(arr, RECTS['foliage_bed'])

    img = Image.fromarray(arr, 'RGB')
    _paint_huaxia_relief(img, RECTS['huaxia_relief'])
    _paint_plaque(img, RECTS['sign_tuofeng'], '七星景区 · 驼峰门', (44, 28, 22), (212, 174, 96), (242, 210, 128), 46)
    _paint_plaque(img, RECTS['sign_guihai'], '桂海碑林', (42, 26, 20), (218, 180, 102), (246, 216, 136), 68)
    _paint_plaque(img, RECTS['sign_qixing'], '七星公园', (242, 236, 224), (72, 82, 76), (188, 34, 24), 68)
    _paint_plaque(img, RECTS['sign_camel'], '骆驼山 · 壶山赤霞', (242, 236, 224), (72, 82, 76), (188, 34, 24), 48)
    _paint_guide_board(img, RECTS['sign_guide'])
    _paint_plaque(img, RECTS['sign_huaxia'], '华夏之光', (54, 52, 50), (214, 178, 104), (244, 214, 134), 74)
    return img


def uv_rect(slot: str, inset: float = 2.0):
    x, y, w, h = RECTS[slot]
    u0 = (x + inset) / ATLAS
    u1 = (x + w - inset) / ATLAS
    # glTF UV v=0 is bottom of image, PIL y=0 is top
    v1 = 1.0 - (y + inset) / ATLAS
    v0 = 1.0 - (y + h - inset) / ATLAS
    return u0, v0, u1, v1


def _box_mesh(center, extents, slot, tile_m=None):
    """Axis-aligned box with clean planar UVs mapped into `slot`."""
    cx, cy, cz = center
    sx, sy, sz = extents
    hx, hy, hz = sx / 2.0, sy / 2.0, sz / 2.0
    u0, v0, u1, v1 = uv_rect(slot)
    du, dv = u1 - u0, v1 - v0

    # 6 faces (4 vertices each -> crisp normals & UVs)
    faces_spec = [
        # (+z front)
        ([(cx - hx, cy - hy, cz + hz), (cx + hx, cy - hy, cz + hz), (cx + hx, cy + hy, cz + hz), (cx - hx, cy + hy, cz + hz)], sx, sy),
        # (-z back)
        ([(cx + hx, cy - hy, cz - hz), (cx - hx, cy - hy, cz - hz), (cx - hx, cy + hy, cz - hz), (cx + hx, cy + hy, cz - hz)], sx, sy),
        # (+x right)
        ([(cx + hx, cy - hy, cz + hz), (cx + hx, cy - hy, cz - hz), (cx + hx, cy + hy, cz - hz), (cx + hx, cy + hy, cz + hz)], sz, sy),
        # (-x left)
        ([(cx - hx, cy - hy, cz - hz), (cx - hx, cy - hy, cz + hz), (cx - hx, cy + hy, cz + hz), (cx - hx, cy + hy, cz - hz)], sz, sy),
        # (+y top)
        ([(cx - hx, cy + hy, cz + hz), (cx + hx, cy + hy, cz + hz), (cx + hx, cy + hy, cz - hz), (cx - hx, cy + hy, cz - hz)], sx, sz),
        # (-y bottom)
        ([(cx - hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz + hz), (cx - hx, cy - hy, cz + hz)], sx, sz),
    ]
    verts, tris, uvs = [], [], []
    for quad, fw, fh in faces_spec:
        base = len(verts)
        verts.extend(quad)
        tris.extend([(base, base + 1, base + 2), (base, base + 2, base + 3)])
        if tile_m is not None:
            su = min(1.0, max(0.08, fw / tile_m))
            sv = min(1.0, max(0.08, fh / tile_m))
        else:
            su, sv = 1.0, 1.0
        uvs.extend([
            (u0, v0),
            (u0 + du * su, v0),
            (u0 + du * su, v0 + dv * sv),
            (u0, v0 + dv * sv),
        ])
    mesh = trimesh.Trimesh(np.array(verts, float), np.array(tris, int), process=False)
    mesh._qx_uv = np.array(uvs, float)
    return mesh


def _cylinder_mesh(cx, y0, y1, cz, radius, slot, sections=10):
    mesh = trimesh.creation.cylinder(radius=radius, height=max(0.02, y1 - y0), sections=sections)
    # trimesh cylinder runs along Z; rotate to Y
    mesh.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2.0, [1, 0, 0]))
    mesh.apply_translation((cx, (y0 + y1) / 2.0, cz))
    u0, v0, u1, v1 = uv_rect(slot)
    ang = (np.arctan2(mesh.vertices[:, 2] - cz, mesh.vertices[:, 0] - cx) / (2.0 * math.pi)) % 1.0
    v = np.clip((mesh.vertices[:, 1] - y0) / max(0.05, y1 - y0), 0.0, 1.0)
    mesh._qx_uv = np.column_stack([u0 + ang * (u1 - u0), v0 + v * (v1 - v0)])
    return mesh


def _apply_planar_uv(mesh, slot, scale_m=2.0):
    u0, v0, u1, v1 = uv_rect(slot)
    verts = mesh.vertices
    # Map bounding range cleanly inside the atlas cell so UVs never bleed across cells
    span_x = max(0.2, float(np.ptp(verts[:, 0])))
    span_y = max(0.2, float(np.ptp(verts[:, 1])))
    span_z = max(0.2, float(np.ptp(verts[:, 2])))
    if span_y >= max(span_x, span_z) * 0.55:
        uu = (verts[:, 0] - verts[:, 0].min()) / span_x
        vv = (verts[:, 1] - verts[:, 1].min()) / span_y
    else:
        uu = (verts[:, 0] - verts[:, 0].min()) / span_x
        vv = (verts[:, 2] - verts[:, 2].min()) / span_z
    mesh._qx_uv = np.column_stack([u0 + np.clip(uu, 0, 1) * (u1 - u0), v0 + np.clip(vv, 0, 1) * (v1 - v0)])
    return mesh


def _orient_outward(verts, faces, center):
    """Ensure every triangle winds outward from `center` without requiring networkx."""
    v = np.asarray(verts, float)
    f = np.asarray(faces, int).copy()
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    n = np.cross(b - a, c - a)
    mid = (a + b + c) / 3.0 - np.asarray(center, float)
    flip = (n * mid).sum(axis=1) < 0
    f[flip] = f[flip][:, [0, 2, 1]]
    return trimesh.Trimesh(v, f, process=False)


def swept_hip_roof(cx, eave_y, cz, width, depth, rise, flare=0.34, slot='roof_tile'):
    """Guilin upturned curved-eave hipped roof with ridge & closed soffit."""
    ridge = max(0.18, (width - depth) * 0.45)
    hx, hz = width / 2.0, depth / 2.0
    # 3 concentric rings from eaves -> mid-sag -> ridge for authentic concave Chinese roof sweep
    ring_eave = [(-hx, -hz), (0, -hz), (hx, -hz), (hx, 0), (hx, hz), (0, hz), (-hx, hz), (-hx, 0)]
    verts = []
    for x, z in ring_eave:
        corner = flare if (x != 0 and z != 0) else 0.0
        verts.append((cx + x, eave_y + corner, cz + z))
    # Mid ring (concave dip for authentic Guilin swept curve)
    for x, z in ring_eave:
        mx = x * 0.52 + (math.copysign(ridge * 0.48, x) if x != 0 else 0.0)
        mz = z * 0.52
        corner = flare * 0.28 if (x != 0 and z != 0) else 0.0
        verts.append((cx + mx, eave_y + rise * 0.42 + corner, cz + mz))
    # Ridge endpoints
    r_left = len(verts)
    verts.append((cx - ridge, eave_y + rise, cz))
    r_right = len(verts)
    verts.append((cx + ridge, eave_y + rise, cz))
    # Closed soffit underside
    soffit = len(verts)
    for x, z in ring_eave:
        verts.append((cx + x * 0.95, eave_y - 0.10, cz + z * 0.95))
    center_bot = len(verts)
    verts.append((cx, eave_y - 0.10, cz))

    faces = []
    # Lower slope (ring 0 -> ring 1)
    for i in range(8):
        j = (i + 1) % 8
        faces.extend([(i, j, 8 + j), (i, 8 + j, 8 + i)])
    # Upper slope (ring 1 -> ridge)
    faces.extend([
        (8, r_left, 9), (9, r_left, r_right), (9, r_right, 10),
        (10, r_right, 11), (11, r_right, 12),
        (12, r_right, 13), (13, r_right, r_left), (13, r_left, 14),
        (14, r_left, 15), (15, r_left, 8),
    ])
    # Soffit & fascia
    for i in range(8):
        j = (i + 1) % 8
        faces.extend([
            (i, soffit + j, j), (i, soffit + i, soffit + j),
            (soffit + i, center_bot, soffit + j),
        ])
    mesh = _orient_outward(verts, faces, (cx, eave_y + rise * 0.25, cz))
    _apply_planar_uv(mesh, slot)
    # Main roof ridge bar + proportionally scaled upturned finials (compact lotus cap on small lamp roofs)
    span_min = min(width, depth)
    if span_min < 1.2:
        cap = _box_mesh((cx, eave_y + rise + 0.05, cz), (0.10, 0.12, 0.10), 'granite_dark')
        return [mesh, cap]
    sc = max(0.55, min(1.0, span_min / 3.2))
    ridge_bar = _box_mesh((cx, eave_y + rise + 0.07 * sc, cz), (ridge * 2.0 + 0.22 * sc, 0.16 * sc, 0.18 * sc), 'granite_dark')
    fin_l = _box_mesh((cx - ridge - 0.10 * sc, eave_y + rise + 0.16 * sc, cz), (0.16 * sc, 0.22 * sc, 0.20 * sc), 'granite_dark')
    fin_r = _box_mesh((cx + ridge + 0.10 * sc, eave_y + rise + 0.16 * sc, cz), (0.16 * sc, 0.22 * sc, 0.20 * sc), 'granite_dark')
    return [mesh, ridge_bar, fin_l, fin_r]


def hex_pavilion_roof(cx, eave_y, cz, radius, rise, flare=0.38, slot='roof_tile'):
    """Six-sided Guilin hexagonal pavilion roof with upturned curved corners and lotus finial."""
    angles = [i * math.pi / 3.0 + math.pi / 6.0 for i in range(6)]
    verts = []
    # Ring 0: outer eaves (6 corners + 6 midpoints = 12)
    ring0 = []
    for i in range(6):
        a0, a1 = angles[i], angles[(i + 1) % 6]
        c0 = (radius * math.cos(a0), radius * math.sin(a0))
        c1 = (radius * math.cos(a1), radius * math.sin(a1))
        ring0.append((c0[0], c0[1], flare))
        ring0.append(((c0[0] + c1[0]) * 0.5, (c0[1] + c1[1]) * 0.5, 0.0))
    for rx, rz, up in ring0:
        verts.append((cx + rx, eave_y + up, cz + rz))
    # Ring 1: mid-curve concave dip
    for rx, rz, up in ring0:
        verts.append((cx + rx * 0.52, eave_y + rise * 0.40 + up * 0.22, cz + rz * 0.52))
    apex = len(verts)
    verts.append((cx, eave_y + rise, cz))
    soffit = len(verts)
    for rx, rz, _ in ring0:
        verts.append((cx + rx * 0.94, eave_y - 0.10, cz + rz * 0.94))
    bot_c = len(verts)
    verts.append((cx, eave_y - 0.10, cz))

    faces = []
    n = 12
    for i in range(n):
        j = (i + 1) % n
        faces.extend([
            (i, j, n + j), (i, n + j, n + i),
            (n + i, n + j, apex),
            (i, soffit + j, j), (i, soffit + i, soffit + j),
            (soffit + i, bot_c, soffit + j),
        ])
    mesh = _orient_outward(verts, faces, (cx, eave_y + rise * 0.25, cz))
    _apply_planar_uv(mesh, slot)
    finial = _cylinder_mesh(cx, eave_y + rise - 0.05, eave_y + rise + 0.52, cz, 0.14, 'granite_dark', sections=8)
    return [mesh, finial]


class QixingBuilder:
    """High-craft landmark builder exporting 2 batched draws (`qixing_atlas` + `qixing_lantern_lit`)."""

    def __init__(self, landmark_id: str, surface: Surface | None = None, *, include_peaks: bool = True):
        spec = next(e for e in json.loads((PIPELINE / 'landmarks.json').read_bytes()) if e['id'] == landmark_id)
        self.id = landmark_id
        self.x, self.z = ll2xz(*reversed(spec['anchor']))
        self.angle = math.radians(spec.get('rotation', 0.0))
        self.surface = surface or Surface()
        self.include_peaks = include_peaks
        self.datum = self.surface.sample(self.x, self.z, include_peaks=include_peaks)[0]
        self.scene = trimesh.Scene()
        self._atlas_parts: list[trimesh.Trimesh] = []
        self._glow_parts: list[trimesh.Trimesh] = []
        self._lit_parts: list[trimesh.Trimesh] = []
        self._colliders: list[trimesh.Trimesh] = []

    def world_xz(self, lx: float, lz: float):
        c, s = math.cos(self.angle), math.sin(self.angle)
        return self.x + c * lx + s * lz, self.z - s * lx + c * lz

    def floor(self, lx: float, lz: float, include_peaks: bool | None = None) -> float:
        wx, wz = self.world_xz(lx, lz)
        use_peaks = self.include_peaks if include_peaks is None else include_peaks
        return self.surface.sample(wx, wz, include_peaks=use_peaks)[0] - self.datum

    def clear_level(self):
        self._atlas_parts = []
        self._glow_parts = []
        self._lit_parts = []
        self._colliders = []

    def add_mesh(self, mesh: trimesh.Trimesh, *, collide=False, lit=False, glow=False):
        if lit:
            self._lit_parts.append(mesh)
        elif glow:
            self._glow_parts.append(mesh)
        else:
            self._atlas_parts.append(mesh)
        if collide:
            self._colliders.append(mesh)

    def box(self, center, extents, slot, *, collide=False, lit=False, glow=False, yaw=0.0, tile_m=None):
        mesh = _box_mesh((0, 0, 0), extents, slot, tile_m=tile_m)
        if yaw:
            mesh.apply_transform(trimesh.transformations.rotation_matrix(yaw, [0, 1, 0]))
        mesh.apply_translation(center)
        self.add_mesh(mesh, collide=collide, lit=lit, glow=glow)
        return mesh

    def grounded_box(self, lx, lz, width, depth, top_above_ground, slot, *,
                     skirt=0.09, collide=False, lit=False, yaw=0.0, tile_m=None):
        """Box whose bottom vertices individually follow local terrain (`floor(vx,vz) - skirt`)."""
        c, s = math.cos(yaw), math.sin(yaw)
        hx, hz = width / 2.0, depth / 2.0
        corners = [
            self.floor(lx + c * dx + s * dz, lz - s * dx + c * dz)
            for dx in (-hx, hx) for dz in (-hz, hz)
        ]
        y_top = max(corners) + top_above_ground
        mesh = _box_mesh((0, 0, 0), (width, 1.0, depth), slot, tile_m=tile_m)
        if yaw:
            mesh.apply_transform(trimesh.transformations.rotation_matrix(yaw, [0, 1, 0]))
        mesh.apply_translation((lx, 0.0, lz))
        verts = mesh.vertices.copy()
        for i, (vx, vy, vz) in enumerate(verts):
            if vy < 0.0:
                verts[i, 1] = min(y_top - 0.04, self.floor(vx, vz) - skirt)
            else:
                verts[i, 1] = y_top
        mesh.vertices = verts
        self.add_mesh(mesh, collide=collide, lit=lit)
        return mesh

    def slope_pier(self, lx, lz, width, depth, top_y, slot, *,
                   skirt=0.10, collide=True, yaw=0.0, tile_m=None):
        """Vertical pier/curb from individually terrain-following bottom up to fixed `top_y`."""
        mesh = _box_mesh((0, 0, 0), (width, 1.0, depth), slot, tile_m=tile_m)
        if yaw:
            mesh.apply_transform(trimesh.transformations.rotation_matrix(yaw, [0, 1, 0]))
        mesh.apply_translation((lx, 0.0, lz))
        verts = mesh.vertices.copy()
        for i, (vx, vy, vz) in enumerate(verts):
            if vy < 0.0:
                verts[i, 1] = min(top_y - 0.05, self.floor(vx, vz) - skirt)
            else:
                verts[i, 1] = top_y
        mesh.vertices = verts
        self.add_mesh(mesh, collide=collide)
        return mesh

    def column(self, lx, lz, top_y, radius, *, plinth_h=0.44, sections=10, collide=True):
        """Ground-following granite plinth + vermilion timber column."""
        g = self.floor(lx, lz)
        bot = g - 0.16
        plinth_top = g + plinth_h
        self.box((lx, (bot + plinth_top) / 2.0, lz), (radius * 2.75, plinth_top - bot, radius * 2.75),
                 'granite_light', collide=collide)
        # Upper stone collar
        self.box((lx, plinth_top + 0.05, lz), (radius * 2.35, 0.10, radius * 2.35),
                 'granite_dark', collide=False)
        col = _cylinder_mesh(lx, plinth_top, top_y, lz, radius, 'timber_vermilion', sections=sections)
        self.add_mesh(col, collide=collide)

    def lantern(self, lx, top_y, lz, *, detail=True, rod_up=0.45):
        """Traditional hanging palace lantern whose rod anchors solidly into the beam/soffit above."""
        # Hanging rod connects up into roof soffit / beam so it never floats detached
        rod_h = 0.22 + rod_up
        self.box((lx, top_y - 0.22 + rod_h / 2.0, lz), (0.045, rod_h, 0.045), 'timber_dark')
        self.box((lx, top_y - 0.20, lz), (0.28, 0.06, 0.28), 'timber_vermilion')
        # Emissive lantern body (lit at night!)
        core = _box_mesh((lx, top_y - 0.38, lz), (0.24, 0.30, 0.24), 'granite_light')
        self.add_mesh(core, lit=True)
        # Bottom cap
        self.box((lx, top_y - 0.55, lz), (0.24, 0.05, 0.24), 'timber_vermilion')
        if detail:
            self.box((lx, top_y - 0.64, lz), (0.05, 0.14, 0.05), 'timber_vermilion')

    def stone_bollard(self, lx, lz, *, collide=True):
        g = self.floor(lx, lz)
        self.box((lx, g + 0.12 - 0.08, lz), (0.42, 0.36, 0.42), 'granite_dark', collide=collide)
        ball = _cylinder_mesh(lx, g + 0.22, g + 0.56, lz, 0.18, 'granite_light', sections=8)
        self.add_mesh(ball, collide=collide)

    def stone_bench(self, lx, lz, yaw=0.0, length=1.75, *, collide=True, y_offset=0.0):
        """Guilin granite garden bench grounded onto local terrain (supports elevated plaza decks)."""
        g = self.floor(lx, lz)
        c, s = math.cos(yaw), math.sin(yaw)
        for off in (-length * 0.34, length * 0.34):
            px, pz = lx + c * off, lz - s * off
            pg = self.floor(px, pz)
            y0 = pg - 0.12
            y1 = g + y_offset + 0.44
            self.box((px, (y0 + y1) / 2.0, pz), (0.22, max(0.2, y1 - y0), 0.42),
                     'granite_dark', collide=collide, yaw=yaw)
        self.box((lx, g + y_offset + 0.46, lz), (length, 0.09, 0.48), 'granite_light', collide=collide, yaw=yaw)

    def tapered_rock(self, center, base_w, top_w, height, base_d, top_d, *,
                     top_shift_x=0.0, top_shift_z=0.0, collide=True, yaw=0.0):
        """Organic tapered karst stone frustum (avoids boxy rectangular slab look)."""
        hw0, hd0 = base_w / 2.0, base_d / 2.0
        hw1, hd1 = top_w / 2.0, top_d / 2.0
        hh = height / 2.0
        verts = np.array([
            [-hw0, -hh, -hd0], [hw0, -hh, -hd0], [hw0, -hh, hd0], [-hw0, -hh, hd0],
            [-hw1 + top_shift_x, hh, -hd1 + top_shift_z],
            [hw1 + top_shift_x, hh, -hd1 + top_shift_z],
            [hw1 + top_shift_x, hh, hd1 + top_shift_z],
            [-hw1 + top_shift_x, hh, hd1 + top_shift_z],
        ], float)
        faces = np.array([
            [0, 1, 2], [0, 2, 3],
            [4, 6, 5], [4, 7, 6],
            [0, 5, 1], [0, 4, 5],
            [1, 6, 2], [1, 5, 6],
            [2, 7, 3], [2, 6, 7],
            [3, 4, 0], [3, 7, 4],
        ], int)
        mesh = _orient_outward(verts, faces, (0.0, 0.0, 0.0))
        _apply_planar_uv(mesh, 'stone_rock')
        if yaw:
            mesh.apply_transform(trimesh.transformations.rotation_matrix(yaw, [0, 1, 0]))
        mesh.apply_translation(center)
        self.add_mesh(mesh, collide=collide)
        return mesh

    def garden_lamp(self, lx, lz, *, height=3.15, collide=True):
        """Traditional Chinese stone-and-timber courtyard lantern post with unobstructed glowing shade."""
        g = self.floor(lx, lz)
        self.box((lx, g + 0.14 - 0.08, lz), (0.44, 0.44, 0.44), 'granite_dark', collide=collide)
        self.box((lx, g + height / 2.0, lz), (0.14, height, 0.14), 'timber_dark', collide=collide)
        # Tall unobstructed warm lantern head below compact eaves (clearly visible from every angle)
        self.box((lx, g + height + 0.04, lz), (0.36, 0.08, 0.36), 'timber_dark')
        self.box((lx, g + height + 0.30, lz), (0.34, 0.44, 0.34), 'granite_light', lit=True)
        for part in swept_hip_roof(lx, g + height + 0.56, lz, 0.56, 0.56, 0.22, flare=0.05):
            self.add_mesh(part)

    def guide_board(self, lx, lz, yaw=0.0, *, collide=True):
        """Traditional timber-framed Seven Star Park map & directional signboard."""
        g = self.floor(lx, lz)
        c, s = math.cos(yaw), math.sin(yaw)
        for off in (-0.82, 0.82):
            px, pz = lx + c * off, lz - s * off
            pg = self.floor(px, pz)
            y0 = pg - 0.14
            y1 = g + 2.25
            self.box((px, (y0 + y1) / 2.0, pz), (0.14, max(0.5, y1 - y0), 0.14),
                     'timber_dark', collide=collide, yaw=yaw)
            self.box((px, (y0 + pg + 0.32) / 2.0, pz), (0.28, pg + 0.32 - y0, 0.28),
                     'granite_light', collide=collide, yaw=yaw)
        # Board backing frame
        self.box((lx, g + 1.56, lz), (1.76, 0.96, 0.10), 'timber_dark', collide=collide, yaw=yaw)
        # Front & back guide face (soft warm night wash via glow=True, shares atlas texture)
        for side in (-1, 1):
            fx = lx + s * (side * 0.056)
            fz = lz + c * (side * 0.056)
            self.box((fx, g + 1.56, fz), (1.60, 0.80, 0.015), 'sign_guide',
                     glow=True, yaw=yaw + (math.pi if side < 0 else 0.0))
        # Protective miniature pitched roof cap
        roof_parts = swept_hip_roof(0, 2.22, 0, 2.22, 0.78, 0.32, flare=0.08)
        for p in roof_parts:
            if yaw:
                p.apply_transform(trimesh.transformations.rotation_matrix(yaw, [0, 1, 0]))
            p.apply_translation((lx, g, lz))
            self.add_mesh(p)

    def commit_level(self, level: int):
        group = f'lod{level}'
        self.scene.graph.update(frame_from=self.scene.graph.base_frame, frame_to=group)
        if self._atlas_parts:
            merged = trimesh.util.concatenate(self._atlas_parts)
            uv = np.vstack([p._qx_uv for p in self._atlas_parts])
            merged.visual = trimesh.visual.TextureVisuals(
                uv=uv,
                image=qixing_atlas_image(),
                material=trimesh.visual.material.PBRMaterial(
                    # Avoid *_atlas/*_surfaces/*_pave so night.ts landmarkNight never lights up roof tiles as glazing.
                    name='qixing_park_mat',
                    baseColorTexture=qixing_atlas_image(),
                    metallicFactor=0.0,
                    roughnessFactor=0.86,
                    doubleSided=True,
                ),
            )
            self.scene.add_geometry(merged, node_name=f'{group}_qixing_park_mat', parent_node_name=group)
        if self._glow_parts:
            merged_glow = trimesh.util.concatenate(self._glow_parts)
            uv_glow = np.vstack([p._qx_uv for p in self._glow_parts])
            atlas_img = qixing_atlas_image()
            merged_glow.visual = trimesh.visual.TextureVisuals(
                uv=uv_glow,
                image=atlas_img,
                material=trimesh.visual.material.PBRMaterial(
                    name='qixing_plaque_lit',
                    baseColorTexture=atlas_img,
                    emissiveTexture=atlas_img,
                    emissiveFactor=[0.48, 0.41, 0.31],
                    metallicFactor=0.0,
                    roughnessFactor=0.82,
                    doubleSided=True,
                ),
            )
            self.scene.add_geometry(merged_glow, node_name=f'{group}_qixing_plaque_lit', parent_node_name=group)
        if self._lit_parts:
            merged_lit = trimesh.util.concatenate(self._lit_parts)
            merged_lit.visual = trimesh.visual.TextureVisuals(
                material=trimesh.visual.material.PBRMaterial(
                    name='qixing_lantern_lit',
                    baseColorFactor=[255, 224, 162, 255],
                    emissiveFactor=[1.0, 0.72, 0.34],
                    metallicFactor=0.0,
                    roughnessFactor=0.38,
                    doubleSided=True,
                ),
            )
            self.scene.add_geometry(merged_lit, node_name=f'{group}_qixing_lantern_lit', parent_node_name=group)
        if level == 0 and self._colliders:
            col = trimesh.util.concatenate(self._colliders)
            self.scene.add_geometry(col, node_name='collision_qixing')

    def save(self, directory):
        out = Path(directory) / f'{self.id}.glb'
        self.scene.export(out)
