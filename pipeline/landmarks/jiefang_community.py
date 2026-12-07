"""Build & store optimized community Guilin Jiefang Bridge assets (by AaaHai).

Reads raw community contribution GLB (`~/Downloads/桂林解放桥_日景.glb`
by default, or `--src` / `JIEFANG_COMMUNITY_GLB`), strips showcase environment / lights / 104k formwork seam decals /
23.6M high-poly leaves / 638k coiled knot bloat / non-aligned switchback stairs,
aligns geometry to Guilin OL (`JIEFANG_CROSS_SECTION`, `deck_level(x)`,
`-1.70m` river water, `EAST_STAIRS` & `WEST_STAIRS` mouth openings), synthesizes
compact textures, and writes compressed `pipeline/data/landmarks/jiefang_bridge_community.glb.gz`.
"""
from __future__ import annotations

import argparse
import gzip
import io
import json
import math
import os
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
import trimesh

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'pipeline'))
sys.path.insert(0, str(ROOT / 'pipeline/landmarks'))
from jiefang_layout import deck_level  # noqa: E402
from c_kit import landmark_surface  # noqa: E402

DEFAULT_SRC = Path(os.environ.get('JIEFANG_COMMUNITY_GLB', Path.home() / 'Downloads/桂林解放桥_日景.glb'))
OUT_GZ = ROOT / 'pipeline/data/landmarks/jiefang_bridge_community.glb.gz'

_SURFACE_CACHE = None

def _surface():
    global _SURFACE_CACHE
    if _SURFACE_CACHE is None:
        try:
            _SURFACE_CACHE = landmark_surface('jiefang_bridge')
        except Exception:
            _SURFACE_CACHE = False
    return _SURFACE_CACHE or None

def _sample_ground(x: float, z: float) -> float:
    surf = _surface()
    if surf is None:
        return -3.70 if abs(x) < 90.0 else 0.90
    g, _ = surf.sample(float(x), float(z))
    return float(g)

# Four OSM bank stair mouth openings along the outer river balustrade (z = +-21.30):
STAIR_OPENINGS = {
    'N': [(-99.49, -96.20), (108.02, 111.31)],  # NW (1382486206), NE (1382522760)
    'S': [(-98.84, -95.55), (97.05, 100.34)],    # SW (1382486208), SE (1382522758)
}


def comm_deck_y(x: np.ndarray | float) -> np.ndarray | float:
    return 12.050 - 2.685 * (np.asarray(x, dtype=np.float64) / 140.0) ** 2


def target_deck_y(x: np.ndarray | float) -> np.ndarray:
    # Match JIEFANG_ROAD_SURFACE_OFFSET_Y = +0.05m in jiefang-railings.ts / jiefang_materials.py.
    return deck_level(np.asarray(x, dtype=np.float64)) + 0.05


def target_sidewalk_y(x: np.ndarray | float) -> np.ndarray:
    # 0.14m curb above carriageway (+0.19m above deck_level), matching bank stair landing tolerances.
    return target_deck_y(x) + 0.14


def map_z_piecewise(z: np.ndarray, flush_arch_edge: bool = False, outer_z_target: float | None = None) -> np.ndarray:
    """Symmetric piecewise-linear Z alignment to Guilin OL JIEFANG_CROSS_SECTION (+-21.50m deck)."""
    az = np.abs(z)
    sgn = np.sign(z)
    oz = outer_z_target if outer_z_target is not None else (21.48 if flush_arch_edge else 21.50)
    if flush_arch_edge or outer_z_target is not None:
        xp = np.array([0.0, 0.14, 11.05, 13.30, 17.90, 21.78, 22.60, 30.0])
        fp = np.array([0.0, 0.18, 11.15, 12.12, 16.01, oz, oz, oz + 7.40])
    else:
        xp = np.array([0.0, 0.14, 11.05, 13.30, 17.90, 22.40, 22.60, 30.0])
        fp = np.array([0.0, 0.18, 11.15, 12.12, 16.01, 21.50, 21.50, 28.90])
    return sgn * np.interp(az, xp, fp)


def map_y_arch_and_pier(x: np.ndarray, y: np.ndarray, z_new: np.ndarray, mode: str) -> np.ndarray:
    """Map community water=0 / deck=9.37..12.05 to Guilin OL water=-1.70 / deck=deck_level(x)+0.05."""
    yc = comm_deck_y(x)
    yt = target_deck_y(x)
    if mode == 'pier':
        y_out = y - 1.70
        # Clamp pier bases (-3.00..-1.5 in comm) accurately to sampled ground - 0.12m (passes audit_grounding & keeps in riverbed/bank)
        bot = y <= -1.0
        if np.any(bot):
            g_arr = np.array([_sample_ground(float(px), float(pz)) for px, pz in zip(x[bot], z_new[bot])])
            floor_y = g_arr - 0.12
            # If ground rises above pier cap (+0.23), keep below 0.23; otherwise embed cleanly to ground - 0.12
            y_out[bot] = np.maximum(y_out[bot], np.minimum(0.15, floor_y))
            # Exact cutwater bottom vertices (y <= -2.90) snap right to ground - 0.12 when on riverbed (-3.70 -> -3.82)
            deep = y[bot] <= -2.90
            sub_y = y_out[bot]
            sub_y[deep] = np.minimum(0.15, floor_y[deep])
            y_out[bot] = sub_y
        return y_out
    if mode == 'deck':
        return y + (yt - yc)
    y_spring_comm = 1.18
    y_spring_glol = 0.23
    y_out = np.empty_like(y, dtype=np.float64)
    above = y >= yc - 0.12
    y_out[above] = y[above] + (yt[above] - yc[above])
    sub = ~above
    if np.any(sub):
        xs, ys, zs, ycs, yts = x[sub], y[sub], z_new[sub], yc[sub], yt[sub]
        t = np.clip((ys - y_spring_comm) / np.maximum(0.5, ycs - y_spring_comm), -2.0, 1.0)
        y_remapped = np.where(t >= 0.0, y_spring_glol + t * (yts - y_spring_glol), y_spring_glol + t * 2.2)
        east_under = (xs >= 112.0) & (xs <= 138.0) & (t >= 0.55) & (t < 0.96)
        west_under = (xs <= -112.0) & (xs >= -138.0) & (t >= 0.55) & (t < 0.96)
        if np.any(east_under):
            min_s = np.maximum(4.65, yts[east_under] - 1.15)
            y_remapped[east_under] = np.where(
                y_remapped[east_under] < min_s,
                np.minimum(yts[east_under] - 0.15, min_s + (y_remapped[east_under] - min_s) * 0.25),
                y_remapped[east_under],
            )
        if np.any(west_under):
            min_w = np.maximum(4.75, yts[west_under] - 1.35)
            y_remapped[west_under] = np.where(
                y_remapped[west_under] < min_w,
                np.minimum(yts[west_under] - 0.15, min_w + (y_remapped[west_under] - min_w) * 0.25),
                y_remapped[west_under],
            )
        # Keep west/east abutment seats (t < 0.15 & |x| > 136) seated cleanly at ground - 0.12 (never burying >0.2m deep)
        abut_low = (t < 0.15) & (np.abs(xs) >= 135.0)
        if np.any(abut_low):
            g_abut = np.array([_sample_ground(float(px), float(pz)) for px, pz in zip(xs[abut_low], zs[abut_low])])
            y_remapped[abut_low] = np.maximum(y_remapped[abut_low], np.minimum(yts[abut_low] - 1.5, g_abut - 0.12))
        y_out[sub] = y_remapped
    return y_out


def clip_tris_x(verts: np.ndarray, uvs: np.ndarray | None, xmin: float, xmax: float):
    def clip_plane(v_arr, uv_arr, plane_x: float, keep_ge: bool):
        if len(v_arr) == 0:
            return v_arr, uv_arr
        d = (v_arr[:, :, 0] - plane_x) if keep_ge else (plane_x - v_arr[:, :, 0])
        inside = d >= -1e-6
        all_in = inside.all(axis=1)
        all_out = (~inside).all(axis=1)
        keep_v = [v_arr[all_in]]
        keep_uv = [uv_arr[all_in]] if uv_arr is not None else None
        mix = ~(all_in | all_out)
        if np.any(mix):
            out_v, out_uv = [], ([] if uv_arr is not None else None)
            for idx in np.flatnonzero(mix):
                pts, ds, ins = v_arr[idx], d[idx], inside[idx]
                uv = uv_arr[idx] if uv_arr is not None else None
                poly_v, poly_uv = [], ([] if uv is not None else None)
                for i in range(3):
                    j = (i + 1) % 3
                    if ins[i]:
                        poly_v.append(pts[i])
                        if uv is not None:
                            poly_uv.append(uv[i])
                    if ins[i] != ins[j]:
                        t = ds[i] / (ds[i] - ds[j])
                        poly_v.append(pts[i] + t * (pts[j] - pts[i]))
                        if uv is not None:
                            poly_uv.append(uv[i] + t * (uv[j] - uv[i]))
                if len(poly_v) >= 3:
                    for k in range(1, len(poly_v) - 1):
                        out_v.append([poly_v[0], poly_v[k], poly_v[k + 1]])
                        if out_uv is not None:
                            out_uv.append([poly_uv[0], poly_uv[k], poly_uv[k + 1]])
            if out_v:
                keep_v.append(np.asarray(out_v, dtype=np.float64))
                if keep_uv is not None:
                    keep_uv.append(np.asarray(out_uv, dtype=np.float64))
        v_res = np.concatenate(keep_v, axis=0) if keep_v else np.zeros((0, 3, 3), dtype=np.float64)
        uv_res = np.concatenate(keep_uv, axis=0) if (keep_uv is not None and keep_uv) else (np.zeros((0, 3, 2), dtype=np.float64) if uv_arr is not None else None)
        return v_res, uv_res

    v1, u1 = clip_plane(verts, uvs, xmin, True)
    return clip_plane(v1, u1, xmax, False)


def wrap_uv_per_tri(uvs: np.ndarray) -> np.ndarray:
    if uvs is None or len(uvs) == 0:
        return uvs
    return uvs - np.floor(uvs.min(axis=1, keepdims=True))


def _glb_parse(path: Path):
    raw = path.read_bytes()
    jlen = struct.unpack_from('<I', raw, 12)[0]
    doc = json.loads(raw[20:20 + jlen])
    blen = struct.unpack_from('<I', raw, 20 + jlen)[0]
    bin_buf = raw[28 + jlen:28 + jlen + blen]
    return doc, bin_buf


def _read_accessor(doc, bin_buf, acc_idx: int) -> np.ndarray:
    acc = doc['accessors'][acc_idx]
    bv = doc['bufferViews'][acc['bufferView']]
    comp_map = {5120: '<b', 5121: '<B', 5122: '<h', 5123: '<H', 5125: '<I', 5126: '<f'}
    np_map = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    dim_map = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
    dim = dim_map[acc['type']]
    dtype = np_map[acc['componentType']]
    fmt_char = comp_map[acc['componentType']][1]
    cnt = acc['count']
    off = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    stride = bv.get('byteStride', dim * np.dtype(dtype).itemsize)
    elem_bytes = dim * np.dtype(dtype).itemsize
    if stride == elem_bytes:
        arr = np.frombuffer(bin_buf, dtype=dtype, count=cnt * dim, offset=off).reshape(cnt, dim) if dim > 1 else np.frombuffer(bin_buf, dtype=dtype, count=cnt, offset=off)
        return arr.astype(np.float64 if dtype == np.float32 else dtype)
    out = np.empty((cnt, dim), dtype=dtype)
    for i in range(cnt):
        out[i] = struct.unpack_from('<' + str(dim) + fmt_char, bin_buf, off + i * stride)
    return out.astype(np.float64 if dtype == np.float32 else dtype)


def _node_world_matrices(doc):
    nodes = doc.get('nodes', [])
    parents = {}
    for idx, n in enumerate(nodes):
        for ch in n.get('children', []):
            parents[ch] = idx

    def local_mat(n):
        if 'matrix' in n:
            return np.array(n['matrix'], dtype=np.float64).reshape(4, 4).T
        m = np.eye(4, dtype=np.float64)
        s = n.get('scale', [1.0, 1.0, 1.0])
        r = n.get('rotation', [0.0, 0.0, 0.0, 1.0])
        t = n.get('translation', [0.0, 0.0, 0.0])
        x, y, z, w = r
        R = np.array([
            [1 - 2*(y*y + z*z), 2*(x*y - z*w), 2*(x*z + y*w)],
            [2*(x*y + z*w), 1 - 2*(x*x + z*z), 2*(y*z - x*w)],
            [2*(x*z - y*w), 2*(y*z + x*w), 1 - 2*(x*x + y*y)],
        ], dtype=np.float64)
        m[:3, :3] = R * np.asarray(s)[None, :]
        m[:3, 3] = t
        return m

    cache = {}
    def world_mat(idx):
        if idx not in cache:
            lm = local_mat(nodes[idx])
            cache[idx] = world_mat(parents[idx]) @ lm if idx in parents else lm
        return cache[idx]

    for i in range(len(nodes)):
        world_mat(i)
    return cache, parents


def _extract_image(doc, bin_buf, img_name_substr: str) -> Image.Image:
    for im in doc['images']:
        if img_name_substr in im.get('name', ''):
            bv = doc['bufferViews'][im['bufferView']]
            raw = bin_buf[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]
            return Image.open(io.BytesIO(raw)).convert('RGB')
    raise KeyError(f'Image matching {img_name_substr!r} not found')


def _build_textures(doc, bin_buf) -> dict[str, Image.Image]:
    out = {}
    soffit = np.asarray(_extract_image(doc, bin_buf, '灰砂色_color').resize((256, 256), Image.Resampling.LANCZOS), dtype=np.float32)
    soffit = np.clip(soffit * 1.16 + 10.0, 0, 255).astype(np.uint8)
    img_soffit = Image.fromarray(soffit, 'RGB')
    draw = ImageDraw.Draw(img_soffit)
    for k in (64, 128, 192):
        draw.line([(0, k), (255, k)], fill=(128, 124, 116), width=1)
        draw.line([(k, 0), (k, 255)], fill=(132, 128, 120), width=1)
    out['stone'] = img_soffit

    ivory = np.asarray(_extract_image(doc, bin_buf, '浅象牙白_color').resize((256, 256), Image.Resampling.LANCZOS), dtype=np.float32)
    out['arch_ivory'] = Image.fromarray(np.clip(ivory * 1.04 + 6.0, 0, 255).astype(np.uint8), 'RGB')

    pw = np.asarray(_extract_image(doc, bin_buf, '灰褐色_color').resize((256, 256), Image.Resampling.LANCZOS), dtype=np.float32)
    out['pier_water'] = Image.fromarray(np.clip(pw * 1.12 + 8.0, 0, 255).astype(np.uint8), 'RGB')

    out['bridge_kerb'] = _extract_image(doc, bin_buf, '灰色花岗岩_color').resize((256, 256), Image.Resampling.LANCZOS)

    rng = np.random.default_rng(1166)
    tiles = [np.asarray(_extract_image(doc, bin_buf, f'步道石板_·_0{i}_color').resize((256, 256), Image.Resampling.LANCZOS)) for i in range(4)]
    canvas = Image.new('RGB', (512, 512), (120, 122, 124))
    rows, cols = 8, 4
    rh, cw = 512 // rows, 512 // cols
    for r in range(rows):
        x_off = (cw // 2) if (r % 2 == 1) else 0
        for c in range(-1, cols + 1):
            t = tiles[int(rng.integers(0, 4))]
            sx, sy = int(rng.integers(0, 256 - cw)), int(rng.integers(0, 256 - rh))
            canvas.paste(Image.fromarray(t[sy:sy + rh - 2, sx:sx + cw - 2]), (c * cw + x_off + 1, r * rh + 1))
    out['bridge_pave'] = canvas

    nm = np.asarray(_extract_image(doc, bin_buf, '非机动车道_color').resize((256, 256), Image.Resampling.LANCZOS), dtype=np.float32)
    # Cool medium-dark slate asphalt (~[92,98,104] sRGB) with subtle _lit cool ambient at night (avoids _pave yellow wash)
    out['bridge_nonmotor_lit'] = Image.fromarray(np.clip(nm * 1.05 + 42.0, 68, 128).astype(np.uint8), 'RGB')

    out['bridge_dir_lit'] = _extract_image(doc, bin_buf, 'east_direction_face').resize((512, 1024), Image.Resampling.LANCZOS)
    out['bridge_stair_lit'] = _extract_image(doc, bin_buf, 'stair_face').resize((256, 256), Image.Resampling.LANCZOS)

    fol = np.zeros((512, 512, 3), dtype=np.uint8)
    palettes = [
        (0, 256, 0, 256, (148, 178, 56), (92, 122, 28), (186, 208, 86)),
        (256, 512, 0, 256, (86, 152, 62), (48, 98, 36), (124, 184, 92)),
        (0, 256, 256, 512, (112, 138, 58), (64, 88, 34), (144, 168, 84)),
        (256, 384, 256, 512, (124, 52, 68), (74, 28, 40), (156, 76, 94)),
        (384, 512, 256, 512, (206, 58, 118), (138, 30, 74), (236, 98, 154)),
    ]
    for x0, x1, y0, y1, mid, dark, hi in palettes:
        w, h = x1 - x0, y1 - y0
        patch = np.full((h, w, 3), mid, dtype=np.float32)
        noise = np.repeat(np.repeat(rng.normal(0.0, 1.0, (h // 4, w // 4)), 4, axis=0), 4, axis=1)
        patch[noise < -0.55] = dark
        patch[noise > 0.75] = hi
        fleck = rng.random((h, w))
        patch[fleck < 0.14] = np.asarray(dark) * 0.85
        patch[fleck > 0.88] = hi
        fol[y0:y1, x0:x1] = np.clip(patch, 0, 255).astype(np.uint8)
    out['bridge_foliage'] = Image.fromarray(fol, 'RGB')

    # Separate daytime baseColor (neutral stone-ivory housing + milky glass globes) from night emissiveTexture!
    # Quadrants in GLTF UV (v=0 top): TL [0.25,0.25] frosted lamp/balustrade globe; TR [0.75,0.25] arch LED channel;
    # BL [0.25,0.75] knot core; BR [0.75,0.75] nav reflector.
    lit = np.zeros((256, 256, 3), dtype=np.uint8)
    lit[:128, :128] = (238, 236, 228)
    lit[:128, 128:] = (206, 204, 196)
    lit[128:, :128] = (196, 28, 30)
    lit[128:, 128:] = (225, 222, 210)
    out['deck_lit'] = Image.fromarray(lit, 'RGB')

    lit_em = np.zeros((128, 128, 3), dtype=np.uint8)
    lit_em[:64, :64] = (255, 236, 184)
    lit_em[:64, 64:] = (255, 186, 78)
    lit_em[64:, :64] = (255, 72, 48)
    lit_em[64:, 64:] = (255, 234, 192)
    out['deck_lit_em'] = Image.fromarray(lit_em, 'RGB')
    return out


def make_box_tris(x0, x1, y0, y1, z0, z1):
    p = np.array([
        [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
        [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ], dtype=np.float64)
    idx = np.array([[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,4,7],[0,7,3],[1,2,6],[1,6,5],[3,7,6],[3,6,2],[0,1,5],[0,5,4]])
    return p[idx]


def make_prismatic_bar(p0: np.ndarray, p1: np.ndarray, hw: float, hh: float):
    d = p1 - p0
    length = np.linalg.norm(d)
    if length < 1e-6:
        return np.zeros((0, 3, 3))
    side = np.cross(d / length, np.array([0.0, 1.0, 0.0]))
    sn = np.linalg.norm(side)
    side = np.array([0.0, 0.0, 1.0]) if sn < 1e-4 else (side / sn)
    up2 = np.cross(side, d / length)
    offs = [-side * hw - up2 * hh, side * hw - up2 * hh, side * hw + up2 * hh, -side * hw + up2 * hh]
    v0 = np.array([p0 + o for o in offs])
    v1 = np.array([p1 + o for o in offs])
    tris = []
    for k in range(4):
        nk = (k + 1) % 4
        tris.extend([[v0[k], v1[k], v1[nk]], [v0[k], v1[nk], v0[nk]]])
    return np.asarray(tris, dtype=np.float64)


def make_oct_prism(p0: np.ndarray, p1: np.ndarray, r0: float, r1: float | None = None, sides: int = 8):
    if r1 is None:
        r1 = r0
    d = p1 - p0
    length = np.linalg.norm(d)
    if length < 1e-6:
        return np.zeros((0, 3, 3))
    fwd = d / length
    ref = np.array([1.0, 0.0, 0.0]) if abs(fwd[0]) < 0.8 else np.array([0.0, 1.0, 0.0])
    u = np.cross(fwd, ref); u /= np.linalg.norm(u)
    v = np.cross(fwd, u)
    ang = np.linspace(0, 2 * math.pi, sides, endpoint=False)
    ca, sa = np.cos(ang)[:, None], np.sin(ang)[:, None]
    ring0 = p0 + r0 * (ca * u + sa * v)
    ring1 = p1 + r1 * (ca * u + sa * v)
    tris = []
    for k in range(sides):
        nk = (k + 1) % sides
        tris.extend([[ring0[k], ring1[k], ring1[nk]], [ring0[k], ring1[nk], ring0[nk]]])
    return np.asarray(tris, dtype=np.float64)


def is_in_stair_opening(x: float, side: str) -> bool:
    return any(a <= x <= b for a, b in STAIR_OPENINGS[side])


def _make_octa_globe(cx: float, cy: float, cz: float, r: float = 0.095) -> np.ndarray:
    top = np.array([cx, cy + r * 1.15, cz])
    bot = np.array([cx, cy - r * 0.90, cz])
    ring = np.array([[cx + r, cy, cz], [cx, cy, cz + r], [cx - r, cy, cz], [cx, cy, cz - r]])
    tl = []
    for k in range(4):
        nk = (k + 1) % 4
        tl.append([ring[nk], ring[k], top])
        tl.append([ring[k], ring[nk], bot])
    return np.asarray(tl, dtype=np.float64)


def _build_procedural_railings_and_sidewalks():
    buckets = {k: [] for k in ('soffit_shadow', 'bridge_pave', 'bridge_kerb', 'stainless', 'galvanized', 'dark_hardware', 'vermilion', 'white_marking', 'deck_lit')}

    def add(key, tris, uvs=None):
        if len(tris):
            buckets[key].append((tris, np.zeros((len(tris), 3, 2)) if uvs is None else uvs))

    xs = np.linspace(-140.5, 140.5, 72)
    ys_sw = target_sidewalk_y(xs)
    ys_road = target_deck_y(xs)
    # 0. Opaque dark-concrete underside deck soffit plate (-Y facing downward) closing off road underside & inter-rib light slits!
    soff_t = []
    for i in range(len(xs) - 1):
        xa, xb = xs[i], xs[i + 1]
        if xa >= 139.5 or xb <= -139.5:
            continue
        xa_c, xb_c = max(-139.5, xa), min(139.5, xb)
        ya, yb = float(target_deck_y(xa_c)) - 0.14, float(target_deck_y(xb_c)) - 0.14
        q = np.array([[xa_c, ya, -21.42], [xb_c, yb, -21.42], [xb_c, yb, 21.42], [xa_c, ya, 21.42]])
        # Winding strictly downward (-Y): (q1-q0)x(q2-q0) = (+dx,0,0)x(+dx,0,+dz) = (0,-dx*dz,0)
        soff_t.extend([[q[0], q[1], q[2]], [q[0], q[2], q[3]]])
    add('soffit_shadow', np.asarray(soff_t))
    for sgn in (-1.0, 1.0):
        z0, z1 = min(sgn * 16.175, sgn * 21.50), max(sgn * 16.175, sgn * 21.50)
        tris_sw, uvs_sw, tris_kb, uvs_kb = [], [], [], []
        for i in range(len(xs) - 1):
            xa, xb = xs[i], xs[i + 1]
            ya, yb = ys_sw[i], ys_sw[i + 1]
            yar, ybr = ys_road[i], ys_road[i + 1]
            q = np.array([[xa, ya, z0], [xb, yb, z0], [xb, yb, z1], [xa, ya, z1]])
            tris_sw.extend([[q[0], q[2], q[1]], [q[0], q[3], q[2]]])
            u0, u1 = (xa - xs[0]) * 0.35 % 4.0, (xb - xs[0]) * 0.35 % 4.0
            if u1 < u0:
                u1 += 4.0
            uvs_sw.extend([[[u0, 0.0], [u1, 1.5], [u1, 0.0]], [[u0, 0.0], [u0, 1.5], [u1, 1.5]]])
            zc0, zc1 = (16.01, 16.175) if sgn > 0 else (-16.175, -16.01)
            qc = np.array([[xa, ya + 0.02, zc0], [xb, yb + 0.02, zc0], [xb, yb + 0.02, zc1], [xa, ya + 0.02, zc1]])
            tris_kb.extend([[qc[0], qc[2], qc[1]], [qc[0], qc[3], qc[2]]])
            zcf = sgn * 16.01
            tris_kb.extend([
                [[xa, yar, zcf], [xb, ybr, zcf], [xb, yb + 0.02, zcf]],
                [[xa, yar, zcf], [xb, yb + 0.02, zcf], [xa, ya + 0.02, zcf]],
            ])
            uvs_kb.extend([[[0, 0], [1, 0], [1, 1]], [[0, 0], [1, 1], [0, 1]]] * 2)
        add('bridge_pave', np.asarray(tris_sw), np.asarray(uvs_sw))
        add('bridge_kerb', np.asarray(tris_kb), np.asarray(uvs_kb))
        # Architectural granite threshold bands at west & east abutment mouths (-140.4 and +140.4)
        for xe in (-140.42, 140.42):
            ye = float(target_sidewalk_y(xe))
            add('bridge_kerb', make_box_tris(xe - 0.10, xe + 0.10, ye - 0.01, ye + 0.025, z0, z1))

    bay_edges = np.linspace(-140.5, 140.5, 107)
    for x in bay_edges:
        y0 = float(target_deck_y(x))
        add('dark_hardware', make_box_tris(x - 0.09, x + 0.09, y0, y0 + 0.11, -0.14, 0.14))
        add('stainless', make_box_tris(x - 0.045, x + 0.045, y0 + 0.04, y0 + 0.88, -0.045, 0.045))
        # Extend finial stem slightly into post top (grounded cleanly through bay)
        add('vermilion', make_box_tris(x - 0.052, x + 0.052, y0 + 0.03, y0 + 0.08, -0.052, 0.052))
        add('vermilion', make_box_tris(x - 0.055, x + 0.055, y0 + 0.87, y0 + 0.94, -0.055, 0.055))
    for i in range(len(bay_edges) - 1):
        xa, xb = bay_edges[i], bay_edges[i + 1]
        xm = 0.5 * (xa + xb)
        ya, yb = float(target_deck_y(xa)), float(target_deck_y(xb))
        ym = 0.5 * (ya + yb)
        add('stainless', make_prismatic_bar(np.array([xa, ya + 0.16, 0]), np.array([xb, yb + 0.16, 0]), 0.025, 0.025))
        add('stainless', make_prismatic_bar(np.array([xa, ya + 0.80, 0]), np.array([xm, ym + 0.86, 0]), 0.028, 0.028))
        add('stainless', make_prismatic_bar(np.array([xm, ym + 0.86, 0]), np.array([xb, yb + 0.80, 0]), 0.028, 0.028))
        # Continuous thin lower base shoe along z=0 at y0+0.03 so every bay's white petals & vertical bars ground cleanly (audit_grounding <= 0.04m)!
        add('white_marking', make_prismatic_bar(np.array([xa + 0.08, ya + 0.05, 0]), np.array([xb - 0.08, yb + 0.05, 0]), 0.022, 0.03))
        for off in (-0.82, -0.45, 0.45, 0.82):
            xo = xm + off
            yo = float(target_deck_y(xo))
            add('white_marking', make_box_tris(xo - 0.02, xo + 0.02, yo + 0.05, yo + 0.78, -0.02, 0.02))
        # Center vertical stem grounding the 4-petal white lotus + crimson jewel straight down to y0+0.04!
        add('white_marking', make_box_tris(xm - 0.024, xm + 0.024, ym + 0.04, ym + 0.72, -0.018, 0.018))
        # Connected horizontal bar & 4 petals (continuous cross spanning xm+-0.25 overlapping center stem)
        add('white_marking', make_box_tris(xm - 0.25, xm + 0.25, ym + 0.44, ym + 0.56, -0.022, 0.022))
        add('white_marking', make_box_tris(xm - 0.06, xm + 0.06, ym + 0.25, ym + 0.75, -0.022, 0.022))
        add('vermilion', make_box_tris(xm - 0.018, xm + 0.018, ym + 0.04, ym + 0.48, -0.020, 0.020))
        add('vermilion', make_box_tris(xm - 0.05, xm + 0.05, ym + 0.45, ym + 0.55, -0.026, 0.026))

    # 3. Outer River Wave Balustrade (z = +-21.30, exact stair mouth cutouts at STAIR_OPENINGS)
    def split_excluding_openings(xmin: float, xmax: float, side: str, step: float = 2.60):
        intervals = [(xmin, xmax)]
        for oa, ob in sorted(STAIR_OPENINGS[side]):
            nxt = []
            for a, b in intervals:
                if ob <= a or oa >= b:
                    nxt.append((a, b))
                else:
                    if a < oa:
                        nxt.append((a, oa))
                    if ob < b:
                        nxt.append((ob, b))
            intervals = nxt
        segs = []
        for a, b in intervals:
            if b - a < 0.05:
                continue
            n = max(1, int(round((b - a) / step)))
            segs.append(np.linspace(a, b, n + 1))
        return segs

    for side, sgn in (('N', -1.0), ('S', 1.0)):
        zc = sgn * 21.30
        for rail_edges in split_excluding_openings(-139.0, 140.5, side, step=2.60):
            for i in range(len(rail_edges)):
                x = rail_edges[i]
                ysw = float(target_sidewalk_y(x))
                if (i % 2 == 0) or i == 0 or i == len(rail_edges) - 1:
                    add('bridge_kerb', make_box_tris(x - 0.10, x + 0.10, ysw, ysw + 1.22, zc - 0.10, zc + 0.10))
                    add('bridge_kerb', make_box_tris(x - 0.12, x + 0.12, ysw + 1.20, ysw + 1.26, zc - 0.12, zc + 0.12))
                    add('dark_hardware', make_box_tris(x - 0.055, x + 0.055, ysw + 1.26, ysw + 1.29, zc - 0.055, zc + 0.055))
                    gt = _make_octa_globe(x, ysw + 1.37, zc, r=0.095)
                    add('deck_lit', gt, np.full((len(gt), 3, 2), [0.25, 0.25], dtype=np.float64))
                if i == len(rail_edges) - 1:
                    continue
                xa, xb = rail_edges[i], rail_edges[i + 1]
                ya, yb = float(target_sidewalk_y(xa)), float(target_sidewalk_y(xb))
                add('stainless', make_prismatic_bar(np.array([xa, ya + 1.12, zc]), np.array([xb, yb + 1.12, zc]), 0.032, 0.026))
                add('stainless', make_prismatic_bar(np.array([xa, ya + 0.16, zc]), np.array([xb, yb + 0.16, zc]), 0.026, 0.022))
                xs_w = np.linspace(xa, xb, 5)
                for j, xw in enumerate(xs_w):
                    yw = float(target_sidewalk_y(xw))
                    wh = 0.68 + 0.24 * math.sin((xw / 5.2) * math.pi)
                    if 0 < j < 4:
                        add('stainless', make_box_tris(xw - 0.018, xw + 0.018, yw + 0.16, yw + wh, zc - 0.018, zc + 0.018))
                    if j < 4:
                        xw2 = xs_w[j + 1]
                        yw2 = float(target_sidewalk_y(xw2))
                        wh2 = 0.68 + 0.24 * math.sin((xw2 / 5.2) * math.pi)
                        add('stainless', make_prismatic_bar(np.array([xw, yw + wh, zc]), np.array([xw2, yw2 + wh2, zc]), 0.02, 0.02))

    pg_edges = np.linspace(-139.0, 140.5, 96)
    for sgn in (-1.0, 1.0):
        zc = sgn * 11.16
        for x in pg_edges:
            y0 = float(target_deck_y(x)) + 0.14
            add('galvanized', make_box_tris(x - 0.04, x + 0.04, y0, y0 + 0.56, zc - 0.04, zc + 0.04))
        for i in range(len(pg_edges) - 1):
            xa, xb = pg_edges[i], pg_edges[i + 1]
            ya, yb = float(target_deck_y(xa)) + 0.14, float(target_deck_y(xb)) + 0.14
            ya0, yb0 = float(target_deck_y(xa)), float(target_deck_y(xb))
            ym_lo, ym_hi = min(ya0, yb0), max(ya0, yb0) + 0.17
            # Raised granite flower-box curb border framing z=+-11.20..+-12.06 around the planter shrubs
            z_box_in, z_box_out = (11.20, 11.30) if sgn > 0 else (-11.30, -11.20)
            z_edge_in, z_edge_out = (11.96, 12.06) if sgn > 0 else (-12.06, -11.96)
            add('bridge_kerb', make_box_tris(xa, xb, ym_lo, ym_hi, z_box_in, z_box_out))
            add('bridge_kerb', make_box_tris(xa, xb, ym_lo, ym_hi, z_edge_in, z_edge_out))
            add('galvanized', make_prismatic_bar(np.array([xa, ya + 0.50, zc]), np.array([xb, yb + 0.50, zc]), 0.026, 0.022))
            add('galvanized', make_prismatic_bar(np.array([xa, ya + 0.26, zc]), np.array([xb, yb + 0.26, zc]), 0.020, 0.018))

    return buckets


def _build_arch_contour_strips(arch_tris_list: list[np.ndarray]):
    """Build flush warm night LED contour strips directly along sampled real outer arch soffit geometry across all 5 spans."""
    if not arch_tris_list:
        return np.zeros((0, 3, 3), dtype=np.float64), np.zeros((0, 3, 2), dtype=np.float64)
    pts = np.concatenate(arch_tris_list, axis=0).reshape(-1, 3)
    mask = (np.abs(pts[:, 2]) >= 21.15) & (pts[:, 1] < target_deck_y(pts[:, 0]) - 0.25)
    ap = pts[mask]
    out_t = []
    spans = ((-135.0, -97.5, 24), (-96.5, -36.5, 24), (-35.5, 35.5, 26), (36.5, 96.5, 24), (97.5, 135.0, 24))
    for x0, x1, steps in spans:
        xs_a = np.linspace(x0, x1, steps)
        for sgn in (-1.0, 1.0):
            side_p = ap[(ap[:, 2] * sgn) > 21.15]
            ys_s = []
            valid_x = []
            for xq in xs_a:
                near = side_p[np.abs(side_p[:, 0] - xq) <= 0.45]
                if len(near):
                    # Tuck 5cm inside real outer arch soffit edge so zero floating cord or low clearance dip appears over Linjiang/Binjiang Rd!
                    y_val = float(np.percentile(near[:, 1], 10)) + 0.05
                    if x0 <= -110.0 and -135.0 <= xq <= -114.0:
                        y_val = max(y_val, 4.70)
                    elif x1 >= 110.0 and 114.0 <= xq <= 135.0:
                        y_val = max(y_val, 4.70)
                    valid_x.append(xq)
                    ys_s.append(y_val)
            zc = sgn * 21.46
            for j in range(len(valid_x) - 1):
                out_t.append(make_prismatic_bar(np.array([valid_x[j], ys_s[j], zc]), np.array([valid_x[j + 1], ys_s[j + 1], zc]), 0.042, 0.042))
    if not out_t:
        return np.zeros((0, 3, 3), dtype=np.float64), np.zeros((0, 3, 2), dtype=np.float64)
    all_t = np.concatenate(out_t, axis=0)
    return all_t, np.full((len(all_t), 3, 2), [0.75, 0.25], dtype=np.float64)


def _build_lamp_prototype():
    parts = {k: [] for k in ('lamp_pole', 'galvanized', 'lamp_dark', 'knot_red_lit', 'knot_crimson_lit', 'brass', 'deck_lit')}

    def push(key, tris, uv_const=None):
        if len(tris):
            uv = np.zeros((len(tris), 3, 2)) if uv_const is None else np.broadcast_to(uv_const, (len(tris), 3, 2)).copy()
            parts[key].append((tris, uv))

    push('galvanized', make_oct_prism(np.array([0, 0.0, 0]), np.array([0, 0.45, 0]), 0.19, 0.14, 8))
    push('lamp_pole', make_oct_prism(np.array([0, 0.45, 0]), np.array([0, 8.90, 0]), 0.115, 0.068, 8))
    arm_pts = [np.array([0, 8.85, 0.0]), np.array([0, 9.45, -0.55]), np.array([0, 9.95, -1.45]), np.array([0, 10.20, -2.55]), np.array([0, 10.22, -2.95])]
    for i in range(len(arm_pts) - 1):
        push('lamp_pole', make_oct_prism(arm_pts[i], arm_pts[i + 1], 0.068 - i * 0.006, 0.068 - (i + 1) * 0.006, 6))
    push('lamp_pole', make_box_tris(-0.24, 0.24, 10.17, 10.28, -3.32, -2.62))
    push('lamp_dark', make_box_tris(-0.22, 0.22, 10.12, 10.18, -3.28, -2.65))
    push('deck_lit', make_box_tris(-0.20, 0.20, 10.04, 10.14, -3.25, -2.68), np.array([0.25, 0.25]))
    push('galvanized', make_prismatic_bar(np.array([0, 4.42, 0.0]), np.array([0, 4.42, -0.65]), 0.03, 0.03))
    push('galvanized', make_prismatic_bar(np.array([0, 3.05, 0.0]), np.array([0, 3.05, -0.65]), 0.03, 0.03))
    kc, ky, r = -0.62, 3.75, 0.42
    top, bot, lft, rgt = np.array([0, ky + r, kc]), np.array([0, ky - r, kc]), np.array([0, ky, kc - r]), np.array([0, ky, kc + r])
    for a, b in ((top, lft), (lft, bot), (bot, rgt), (rgt, top)):
        push('knot_crimson_lit', make_prismatic_bar(a, b, 0.045, 0.045))
    for t in (-0.35, 0.0, 0.35):
        push('knot_red_lit', make_prismatic_bar(np.array([0, ky + r * 0.55 + t * 0.25, kc - r * 0.45 + t * 0.25]), np.array([0, ky - r * 0.45 + t * 0.25, kc + r * 0.55 + t * 0.25]), 0.034, 0.034))
        push('knot_red_lit', make_prismatic_bar(np.array([0, ky + r * 0.55 - t * 0.25, kc + r * 0.45 - t * 0.25]), np.array([0, ky - r * 0.45 - t * 0.25, kc - r * 0.55 - t * 0.25]), 0.034, 0.034))
    push('deck_lit', make_box_tris(-0.045, 0.045, ky - 0.14, ky + 0.14, kc - 0.14, kc + 0.14), np.array([0.25, 0.75]))
    push('knot_red_lit', make_box_tris(-0.04, 0.04, ky + r - 0.02, ky + r + 0.14, kc - 0.06, kc + 0.06))
    push('brass', make_box_tris(-0.045, 0.045, ky + r - 0.05, ky + r + 0.03, kc - 0.07, kc + 0.07))
    for tz in (-0.11, 0.11):
        push('brass', make_box_tris(-0.045, 0.045, ky - r - 0.08, ky - r + 0.02, kc + tz - 0.05, kc + tz + 0.05))
        push('knot_crimson_lit', make_oct_prism(np.array([0, ky - r - 0.08, kc + tz]), np.array([0, ky - r - 0.52, kc + tz]), 0.038, 0.058, 6))
    return {k: (np.concatenate([x[0] for x in v], axis=0), np.concatenate([x[1] for x in v], axis=0)) for k, v in parts.items() if v}


def _build_foliage_prototypes():
    uv_boxes = {
        'hedge_yg': (0.04, 0.46, 0.04, 0.46),
        'hedge_em': (0.54, 0.96, 0.04, 0.46),
        'hedge_ol': (0.04, 0.46, 0.54, 0.96),
        'hedge_bg': (0.52, 0.73, 0.54, 0.96),
        'hedge_fl': (0.77, 0.98, 0.54, 0.96),
    }

    def make_crown(flat_top: bool):
        if flat_top:
            sides = 10
            ang = np.linspace(0, 2 * math.pi, sides, endpoint=False)
            ca, sa = np.cos(ang), np.sin(ang)
            wob = 1.0 + 0.08 * np.sin(ang * 3.0 + 0.7)
            p0 = np.column_stack([0.42 * wob * ca, np.full(sides, 0.0), 0.42 * wob * sa])
            p1 = np.column_stack([0.52 * wob * ca, np.full(sides, 0.58), 0.52 * wob * sa])
            p2 = np.column_stack([0.34 * wob * ca, np.full(sides, 0.92), 0.34 * wob * sa])
            top_c = np.array([0.0, 1.0, 0.0])
            tl = []
            for k in range(sides):
                nk = (k + 1) % sides
                tl.extend([[p0[k], p1[k], p1[nk]], [p0[k], p1[nk], p0[nk]], [p1[k], p2[k], p2[nk]], [p1[k], p2[nk], p1[nk]], [p2[k], top_c, p2[nk]]])
            tris = np.asarray(tl, dtype=np.float64)
        else:
            lat_bands, lon_segs = 4, 8
            rings = []
            for i in range(1, lat_bands):
                phi = math.pi * i / lat_bands
                r, y = 0.5 * math.sin(phi), 0.5 - 0.5 * math.cos(phi)
                ang = np.linspace(0, 2 * math.pi, lon_segs, endpoint=False)
                rings.append(np.column_stack([r * np.cos(ang), np.full(lon_segs, y), r * np.sin(ang)]))
            bot_c, top_c = np.array([0.0, 0.0, 0.0]), np.array([0.0, 1.0, 0.0])
            tl = []
            for k in range(lon_segs):
                nk = (k + 1) % lon_segs
                tl.append([bot_c, rings[0][nk], rings[0][k]])
                for ri in range(len(rings) - 1):
                    tl.extend([[rings[ri][k], rings[ri][nk], rings[ri + 1][nk]], [rings[ri][k], rings[ri + 1][nk], rings[ri + 1][k]]])
                tl.append([rings[-1][k], rings[-1][nk], top_c])
            tris = np.asarray(tl, dtype=np.float64)
        u = np.clip((tris[:, :, 0] + tris[:, :, 2] + 1.0) * 0.5, 0.0, 1.0)
        w = np.clip(tris[:, :, 1], 0.0, 1.0)
        return tris, np.stack([u, w], axis=-1)

    sphere_tris, sphere_uv = make_crown(flat_top=False)
    hedge_tris, hedge_uv = make_crown(flat_top=True)
    out = {}
    for k, (u0, u1, v0, v1) in uv_boxes.items():
        uv_m = np.empty_like(hedge_uv)
        uv_m[:, :, 0] = u0 + hedge_uv[:, :, 0] * (u1 - u0)
        uv_m[:, :, 1] = v0 + hedge_uv[:, :, 1] * (v1 - v0)
        out[k] = (hedge_tris, uv_m)
    u0, u1, v0, v1 = uv_boxes['hedge_ol']
    uv_sp = np.empty_like(sphere_uv)
    uv_sp[:, :, 0] = u0 + sphere_uv[:, :, 0] * (u1 - u0)
    uv_sp[:, :, 1] = v0 + sphere_uv[:, :, 1] * (v1 - v0)
    out['sphere_ol'] = (sphere_tris, uv_sp)
    return out


def build_community_glb_gz(src_glb: Path = DEFAULT_SRC, out_gz: Path = OUT_GZ) -> Path:
    doc, bin_buf = _glb_parse(src_glb)
    world_mats, parents = _node_world_matrices(doc)

    def ancestor_names(node_idx: int) -> list[str]:
        names, cur = [], node_idx
        while cur is not None:
            names.append(doc['nodes'][cur].get('name', ''))
            cur = parents.get(cur)
        return names

    textures = _build_textures(doc, bin_buf)
    MAT_REMAP = {
        '灰砂色 | soffit formwork': 'stone',
        '浅象牙白 | arch faces': 'arch_ivory',
        '灰褐色 | pier waterline': 'pier_water',
        '灰色花岗岩 | kerbs': 'bridge_kerb',
        '嵌缝及夹件': 'dark_hardware',
        '种植土': 'soil',
        '非机动车道 | finer asphalt': 'bridge_nonmotor_lit',
        '炭灰沥青': 'road',
        '路面反光标线 · 黄': 'yellow_marking',
        '路面反光标线 · 白': 'road_paint',
        '拉丝不锈钢': 'stainless',
        '朱红漆 | 中国结': 'vermilion',
        '热熔白标线': 'white_marking',
        '五金 | 热镀锌': 'galvanized',
        '路牌 | 铝板折边': 'sign_frame',
        '紧固件 | 拉丝不锈钢': 'stainless',
        '路牌 | 灰绿背板': 'sign_back',
        '指路牌 | 三行中英路名与原图路网': 'bridge_dir_lit',
        '梯口 | 蓝底白色梯级图形': 'bridge_stair_lit',
        '乳白灯罩': 'deck_lit',
    }

    lod0_buckets: dict[str, list] = {}
    collision_arch_tris, collision_pier_tris = [], []
    foliage_instances, stair_sign_templates, lamp_positions = [], [], []

    def push_bucket(key, tris, uvs):
        if len(tris):
            lod0_buckets.setdefault(key, []).append((tris, uvs))

    for n_idx, node in enumerate(doc['nodes']):
        if 'mesh' not in node:
            continue
        anc = ancestor_names(n_idx)
        joined = ' / '.join(anc)
        n_name = node.get('name', '')
        if any(skip in joined for skip in ('展示环境', '取景', '影棚', '拱底拼模缝', '人行道 | 错缝石板', '06 · 桥头旋梯', '03 · 栏杆与中央花饰', '分隔带护栏')):
            continue
        if '路灯 · 26 个安装点' in joined:
            if '主杆与灯臂' in n_name:
                px, _, pz = world_mats[parents[n_idx]][:3, 3]
                lamp_positions.append((px, float(map_z_piecewise(np.array([pz]))[0]), 'S' if pz > 0 else 'N'))
            continue

        wm = world_mats[n_idx]
        mesh = doc['meshes'][node['mesh']]
        if '05 · 分隔带植物' in joined:
            mats_s, pts = set(), []
            for prim in mesh.get('primitives', []):
                mats_s.add(doc['materials'][prim['material']]['name'] if 'material' in prim else '')
                pl = _read_accessor(doc, bin_buf, prim['attributes']['POSITION'])
                corners = np.array([pl.min(axis=0), pl.max(axis=0)], dtype=np.float64)
                pts.append((np.concatenate([corners, np.ones((2, 1))], axis=1) @ wm.T)[:, :3])
            all_p = np.concatenate(pts, axis=0)
            bmin, bmax = all_p.min(axis=0), all_p.max(axis=0)
            cx = float(0.5 * (bmin[0] + bmax[0]))
            if abs(cx) <= 139.8:
                cz_raw = float(map_z_piecewise(np.array([0.5 * (bmin[2] + bmax[2])]))[0])
                cz = math.copysign(11.62, cz_raw)
                sx = float(max(0.55, bmax[0] - bmin[0]))
                sz = float(max(0.36, min(0.58, (bmax[2] - bmin[2]) * 0.34)))
                sy = float(max(0.42, (bmax[1] - bmin[1]) * (0.88 if '球形灌木' in joined else 0.85)))
                cy_base = float(target_deck_y(cx)) + 0.14
                ms = ' '.join(mats_s)
                kind = 'sphere_ol' if '球形灌木' in joined else ('hedge_fl' if '花带' in ms else ('hedge_bg' if '酒红' in ms else ('hedge_yg' if '嫩黄绿' in ms else ('hedge_em' if '翠绿' in ms else 'hedge_ol'))))
                foliage_instances.append((cx, cy_base, cz, sx, sy, sz, kind))
            continue

        is_stair_sign = any(a.startswith('梯口标识') for a in anc)
        is_dir_sign = any(a.startswith('东行指路牌') for a in anc)
        if is_stair_sign and not any('安装点 1' in a for a in anc):
            continue
        is_pier = '墩柱及基础' in joined
        is_arch = ('主跨' in joined or '墩上腹拱' in joined)
        is_deck_part = any(k in joined for k in ('六车道', '标线 | 分道线', '通航标志')) or is_dir_sign
        y_mode = 'pier' if is_pier else ('deck' if is_deck_part else 'arch')

        for prim in mesh.get('primitives', []):
            mat_name = doc['materials'][prim['material']]['name'] if 'material' in prim else ''
            mat_key = MAT_REMAP.get(mat_name)
            if not mat_key:
                continue
            pos_local = _read_accessor(doc, bin_buf, prim['attributes']['POSITION'])
            pos_w = (np.concatenate([pos_local, np.ones((len(pos_local), 1))], axis=1) @ wm.T)[:, :3]
            uvs_raw = _read_accessor(doc, bin_buf, prim['attributes']['TEXCOORD_0']) if 'TEXCOORD_0' in prim['attributes'] else np.zeros((len(pos_w), 2))
            indices = _read_accessor(doc, bin_buf, prim['indices']).astype(np.int64).reshape(-1, 3) if 'indices' in prim else np.arange(len(pos_w), dtype=np.int64).reshape(-1, 3)
            tris_w, uvs_w = pos_w[indices], uvs_raw[indices]

            if is_stair_sign:
                local_t = tris_w - np.array([-99.72, 10.898, 21.97])
                local_t[:, :, 0] = -local_t[:, :, 0]
                local_t[:, :, 2] = -local_t[:, :, 2]
                stair_sign_templates.append((mat_key, local_t, uvs_w))
                continue

            if is_deck_part or '桥面板' in joined or '桥台' in joined:
                tris_w, uvs_w = clip_tris_x(tris_w, uvs_w, -140.50, 140.50)
                if len(tris_w) == 0:
                    continue

            xf, yf, zf = tris_w[:, :, 0], tris_w[:, :, 1], tris_w[:, :, 2]
            if is_dir_sign:
                bz = float(map_z_piecewise(np.array([12.23]))[0])
                x_new, z_new, y_new = xf, (zf - 12.23) + bz, yf + float(target_deck_y(74.0) + 0.14 - 11.45)
            elif '通航标志' in joined:
                x_new = xf
                # Embed back brackets cleanly into +-21.46m Span 3 fascia (22.505->21.46) with illuminated face proud at +-21.55m.
                z_new = np.sign(zf) * (21.460 + (np.abs(zf) - 22.505))
                y_new = yf + (target_deck_y(xf) - comm_deck_y(xf))
                if mat_key == 'deck_lit':
                    uvs_w = np.full_like(uvs_w, [0.75, 0.75])
            else:
                x_new = xf
                oz = 21.46 if is_arch else (21.50 if '桥台 |' in joined else (21.55 if '桥面板 |' in joined else None))
                z_new = map_z_piecewise(zf, flush_arch_edge=(oz is not None), outer_z_target=oz)
                if '桥台 |' in joined and mat_key == 'pier_water':
                    outer_m = np.abs(z_new) >= 21.48
                    if np.any(outer_m):
                        z_new = np.where(outer_m, z_new + np.sign(z_new) * 0.015, z_new)
                elif '桥面板 |' in joined and mat_key == 'pier_water':
                    outer_m = np.abs(z_new) >= 21.52
                    if np.any(outer_m):
                        z_new = np.where(outer_m, z_new + np.sign(z_new) * 0.012, z_new)
                y_new = map_y_arch_and_pier(xf, yf, z_new, y_mode)
                if '桥面板 |' in joined:
                    # Drop coping rim flush with sidewalk pave across all 4 stair thresholds so walkers see no step lip.
                    max_sw = target_sidewalk_y(x_new) - 0.005
                    for side_s, z_dir in (('N', -1.0), ('S', 1.0)):
                        for oa, ob in STAIR_OPENINGS[side_s]:
                            op_mask = (x_new >= oa - 0.15) & (x_new <= ob + 0.15) & (z_new * z_dir >= 21.0) & (y_new > max_sw)
                            if np.any(op_mask):
                                y_new = np.where(op_mask, max_sw, y_new)

            tris_m = np.stack([x_new, y_new, z_new], axis=-1)
            if mat_key in ('road', 'road_paint', 'bridge_nonmotor_lit', 'bridge_pave'):
                # Strip bottom (-Y) faces on top roadway & dashed markings so river/reflection views never see upside-down lines!
                fn = np.cross(tris_m[:, 1] - tris_m[:, 0], tris_m[:, 2] - tris_m[:, 0])
                fny = fn[:, 1] / (np.linalg.norm(fn, axis=1) + 1e-12)
                keep_f = fny >= -0.30
                tris_m, uvs_w = tris_m[keep_f], uvs_w[keep_f]
                if len(tris_m) == 0:
                    continue
            if is_pier:
                collision_pier_tris.append(tris_m)
            elif ('主跨' in joined or '墩上腹拱' in joined or '桥台 |' in joined) and '桥面板 |' not in joined:
                # Keep bank-side Span 1/5 arch collisions above y >= 3.8m so Linjiang/Binjiang road underpass headroom (>=4.6m) stays intact without capsule-blocking riverside ground walk/spawn below.
                cx_t = tris_m[:, :, 0].mean(axis=1)
                ymn_t = tris_m[:, :, 1].min(axis=1)
                keep_col = (np.abs(cx_t) < 96.5) | (ymn_t >= 3.8)
                if np.any(keep_col):
                    collision_arch_tris.append(tris_m[keep_col])
            if mat_key not in ('bridge_dir_lit', 'bridge_stair_lit', 'deck_lit', 'stainless', 'galvanized', 'dark_hardware', 'vermilion', 'sign_frame', 'sign_back'):
                uvs_w = wrap_uv_per_tri(uvs_w)
            push_bucket(mat_key, tris_m, uvs_w)

    for k, lst in _build_procedural_railings_and_sidewalks().items():
        lod0_buckets.setdefault(k, []).extend(lst)
    ct_t, ct_u = _build_arch_contour_strips([p[0] for p in lod0_buckets.get('arch_ivory', [])])
    if len(ct_t):
        lod0_buckets.setdefault('deck_lit', []).append((ct_t, ct_u))

    for sx, sz, rot_y in ((-99.75, -21.25, math.pi), (-99.10, 21.25, 0.0), (96.80, 21.25, 0.0), (107.75, -21.25, math.pi)):
        sy = float(target_sidewalk_y(sx))
        ca, sa = math.cos(rot_y), math.sin(rot_y)
        for mat_key, local_t, uvs_w in stair_sign_templates:
            rx = local_t[:, :, 0] * ca + local_t[:, :, 2] * sa + sx
            rz = -local_t[:, :, 0] * sa + local_t[:, :, 2] * ca + sz
            push_bucket(mat_key, np.stack([rx, local_t[:, :, 1] + sy, rz], axis=-1), uvs_w)

    def make_mat(name, bc=None, met=0.0, rgh=0.8, tex_key=None, em=None, em_tex_key=None, double_sided=True):
        kw = {'name': name, 'metallicFactor': met, 'roughnessFactor': rgh, 'doubleSided': double_sided}
        if tex_key is not None:
            kw['baseColorTexture'] = textures[tex_key]
        elif bc is not None:
            kw['baseColorFactor'] = bc
        if em is not None:
            kw['emissiveFactor'] = em
        if em_tex_key is not None:
            kw['emissiveTexture'] = textures[em_tex_key]
        return trimesh.visual.material.PBRMaterial(**kw)

    MAT_DEFS = {
        'stone': make_mat('stone', met=0.0, rgh=0.84, tex_key='stone', em=[0.12, 0.12, 0.12]),
        'soffit_shadow': make_mat('soffit_shadow', bc=[58, 56, 54, 255], met=0.0, rgh=0.95, double_sided=False),
        'arch_ivory': make_mat('arch_ivory', met=0.0, rgh=0.78, tex_key='arch_ivory', em=[0.12, 0.12, 0.12]),
        'pier_water': make_mat('pier_water', met=0.0, rgh=0.86, tex_key='pier_water', em=[0.10, 0.10, 0.10]),
        'bridge_kerb': make_mat('bridge_kerb', met=0.0, rgh=0.80, tex_key='bridge_kerb', em=[0.10, 0.10, 0.10]),
        'bridge_pave': make_mat('bridge_pave', met=0.0, rgh=0.82, tex_key='bridge_pave', em=[0.10, 0.10, 0.10], double_sided=False),
        'bridge_nonmotor_lit': make_mat('bridge_nonmotor_lit', met=0.0, rgh=0.86, tex_key='bridge_nonmotor_lit', em=[0.07, 0.07, 0.08], double_sided=False),
        'road': make_mat('road', bc=[76, 83, 91, 255], met=0.0, rgh=0.80, double_sided=False),
        'road_paint': make_mat('road_paint', bc=[239, 240, 235, 255], met=0.0, rgh=0.80, double_sided=False),
        'yellow_marking': make_mat('yellow_marking', bc=[230, 152, 24, 255], met=0.0, rgh=0.68),
        'soil': make_mat('soil', bc=[54, 42, 28, 255], met=0.0, rgh=0.95),
        'stainless': make_mat('stainless', bc=[168, 178, 184, 255], met=0.42, rgh=0.36),
        'galvanized': make_mat('galvanized', bc=[138, 148, 152, 255], met=0.38, rgh=0.40),
        'dark_hardware': make_mat('dark_hardware', bc=[48, 56, 58, 255], met=0.28, rgh=0.52),
        'vermilion': make_mat('vermilion', bc=[192, 24, 26, 255], met=0.06, rgh=0.40),
        'white_marking': make_mat('white_marking', bc=[226, 228, 218, 255], met=0.0, rgh=0.72),
        'sign_frame': make_mat('sign_frame', bc=[162, 174, 178, 255], met=0.45, rgh=0.35),
        'sign_back': make_mat('sign_back', bc=[116, 142, 146, 255], met=0.25, rgh=0.55),
        'bridge_dir_lit': make_mat('bridge_dir_lit', met=0.05, rgh=0.45, tex_key='bridge_dir_lit', em=[0.72, 0.72, 0.72]),
        'bridge_stair_lit': make_mat('bridge_stair_lit', met=0.05, rgh=0.45, tex_key='bridge_stair_lit', em=[0.72, 0.72, 0.72]),
        'deck_lit': make_mat('deck_lit', met=0.0, rgh=0.35, tex_key='deck_lit', em=[1.0, 1.0, 1.0], em_tex_key='deck_lit_em'),
        'bridge_foliage': make_mat('bridge_foliage', met=0.0, rgh=0.84, tex_key='bridge_foliage'),
        'lamp_pole': make_mat('lamp_pole', bc=[162, 170, 170, 255], met=0.36, rgh=0.38),
        'lamp_dark': make_mat('lamp_dark', bc=[42, 46, 46, 255], met=0.10, rgh=0.55),
        'knot_red_lit': make_mat('knot_red_lit', bc=[190, 22, 24, 255], met=0.05, rgh=0.40, em=[0.88, 0.12, 0.08]),
        'knot_crimson_lit': make_mat('knot_crimson_lit', bc=[218, 34, 34, 255], met=0.05, rgh=0.36, em=[0.98, 0.18, 0.10]),
        'brass': make_mat('brass', bc=[196, 128, 42, 255], met=0.55, rgh=0.34),
    }

    scene = trimesh.Scene()
    scene.graph.update(frame_to='lod0', matrix=np.eye(4))
    scene.graph.update(frame_to='lod1', matrix=np.eye(4))

    def tris_to_mesh(tris: np.ndarray, uvs: np.ndarray, mat_key: str) -> trimesh.Trimesh:
        v, u = tris.reshape(-1, 3), uvs.reshape(-1, 2)
        key_arr = np.round(np.hstack([v, u]), 4)
        void_view = np.ascontiguousarray(key_arr).view(np.dtype((np.void, key_arr.dtype.itemsize * key_arr.shape[1]))).ravel()
        _, uniq_idx, inv_idx = np.unique(void_view, return_index=True, return_inverse=True)
        m = trimesh.Trimesh(vertices=v[uniq_idx], faces=inv_idx.reshape(-1, 3), process=False)
        # trimesh TextureVisuals converts OpenGL v=1-top -> GLTF v=0-top on export; invert v here so signs & atlases stay upright!
        u_gl = u[uniq_idx].copy()
        u_gl[:, 1] = 1.0 - u_gl[:, 1]
        m.visual = trimesh.visual.TextureVisuals(uv=u_gl, material=MAT_DEFS[mat_key])
        return m

    for mat_key, parts in sorted(lod0_buckets.items()):
        t_all = np.concatenate([p[0] for p in parts], axis=0)
        u_all = np.concatenate([p[1] for p in parts], axis=0)
        m = tris_to_mesh(t_all, u_all, mat_key)
        scene.add_geometry(m, node_name=f'lod0_{mat_key}', geom_name=f'lod0_{mat_key}', parent_node_name='lod0')

    lamp_proto = _build_lamp_prototype()
    lamp_geoms = {}
    for pk, (lt, luv) in lamp_proto.items():
        gname = f'proto_lamp_{pk}'
        scene.geometry[gname] = tris_to_mesh(lt, luv, pk)
        lamp_geoms[pk] = gname
    scene.graph.update(frame_from='lod0', frame_to='lod0_lamps', matrix=np.eye(4))
    for i, (lx, lz, side) in enumerate(lamp_positions):
        mat4 = np.eye(4)
        if side == 'N':
            mat4[0, 0] = -1.0; mat4[2, 2] = -1.0
        mat4[:3, 3] = [lx, float(target_sidewalk_y(lx)), lz]
        slot = f'LGT_{i + 1:02d}'
        scene.graph.update(frame_from='lod0_lamps', frame_to=slot, matrix=mat4)
        for pk, gname in lamp_geoms.items():
            scene.graph.update(frame_from=slot, frame_to=f'{slot}_{pk}', matrix=np.eye(4), geometry=gname)

    fol_protos = _build_foliage_prototypes()
    fol_geoms = {}
    for fk, (ft, fuv) in fol_protos.items():
        gname = f'proto_{fk}'
        scene.geometry[gname] = tris_to_mesh(ft, fuv, 'bridge_foliage')
        fol_geoms[fk] = gname
    scene.graph.update(frame_from='lod0', frame_to='lod0_foliage', matrix=np.eye(4))
    for idx_f, (cx, cy_base, cz, sx, sy, sz, kind) in enumerate(foliage_instances):
        mat4 = np.diag([sx, sy, sz, 1.0])
        mat4[:3, 3] = [cx, cy_base, cz]
        scene.graph.update(frame_from='lod0_foliage', frame_to=f'SHB_{idx_f:03d}', matrix=mat4, geometry=fol_geoms[kind])

    # Lean LOD1 for distant camera (>200m)
    for mat_key in ('stone', 'soffit_shadow', 'arch_ivory', 'pier_water', 'bridge_kerb', 'bridge_pave', 'bridge_nonmotor_lit', 'road', 'deck_lit'):
        if mat_key in lod0_buckets:
            t_all = np.concatenate([p[0] for p in lod0_buckets[mat_key]], axis=0)
            u_all = np.concatenate([p[1] for p in lod0_buckets[mat_key]], axis=0)
            scene.add_geometry(tris_to_mesh(t_all, u_all, mat_key), node_name=f'lod1_{mat_key}', geom_name=f'lod1_{mat_key}', parent_node_name='lod1')
    xs_r = np.linspace(-140.5, 140.5, 36)
    rib_h_t, rib_h_u = [], []
    for sgn in (-1.0, 1.0):
        for i in range(len(xs_r) - 1):
            xa, xb = xs_r[i], xs_r[i + 1]
            ya, yb = float(target_deck_y(xa)) + 0.14, float(target_deck_y(xb)) + 0.14
            b = make_box_tris(xa, xb, min(ya, yb), max(ya, yb) + 0.65, sgn * 11.64 - 0.35, sgn * 11.64 + 0.35)
            rib_h_t.append(b)
            rib_h_u.append(np.full((len(b), 3, 2), [0.25 if (i % 3 != 0) else 0.62, 0.25 if (i % 3 == 1) else 0.75]))
    scene.add_geometry(tris_to_mesh(np.concatenate(rib_h_t), np.concatenate(rib_h_u), 'bridge_foliage'), node_name='lod1_foliage_ribbon', geom_name='lod1_foliage_ribbon', parent_node_name='lod1')

    # Smooth continuous collision surface with upward (+Y) triangle normals and gentle West approach ramp
    col_parts = []
    xs_c = np.concatenate((np.array([-141.2]), np.linspace(-140.5, 140.5, 112)))
    t_west = np.clip((xs_c - (-140.5)) / 2.5, 0.0, 1.0)
    yc_base = deck_level(xs_c)
    yc_road = yc_base + 0.05 * t_west
    yc_sw = yc_base + 0.19 * t_west
    # Bury the -141.2m leading lip slightly below the west terrain deck so walkers transition up cleanly with zero lip snag.
    yc_road[0] = yc_base[0] - 0.06
    yc_sw[0] = yc_base[0] - 0.06
    for i in range(len(xs_c) - 1):
        xa, xb = xs_c[i], xs_c[i + 1]
        ya, yb, ysa, ysb = yc_road[i], yc_road[i + 1], yc_sw[i], yc_sw[i + 1]
        col_parts.append(np.array([[[xa, ya, -16.01], [xa, ya, 16.01], [xb, yb, 16.01]], [[xa, ya, -16.01], [xb, yb, 16.01], [xb, yb, -16.01]]]))
        for z0, z1 in ((-21.50, -16.01), (16.01, 21.50)):
            col_parts.append(np.array([[[xa, ysa, z0], [xa, ysa, z1], [xb, ysb, z1]], [[xa, ysa, z0], [xb, ysb, z1], [xb, ysb, z0]]]))
        if xa < -140.5:
            continue
        for zc, hw, hh in ((0.0, 0.16, 0.92), (-11.64, 0.48, 0.82), (11.64, 0.48, 0.82)):
            ymn = min(ya, yb)
            col_parts.append(make_box_tris(xa, xb, ymn, ymn + hh, zc - hw, zc + hw))
    # Outer river balustrade colliders: exact breakpoints aligned to STAIR_OPENINGS!
    for side, zc in (('N', -21.30), ('S', 21.30)):
        intervals = [(-139.0, 140.5)]
        for oa, ob in sorted(STAIR_OPENINGS[side]):
            nxt = []
            for a, b in intervals:
                if ob <= a or oa >= b:
                    nxt.append((a, b))
                else:
                    if a < oa:
                        nxt.append((a, oa))
                    if ob < b:
                        nxt.append((ob, b))
            intervals = nxt
        for a, b in intervals:
            if b - a < 0.05:
                continue
            pts_seg = np.linspace(a, b, max(2, int(round((b - a) / 2.5)) + 1))
            y_seg = target_sidewalk_y(pts_seg)
            for j in range(len(pts_seg) - 1):
                ymn = float(min(y_seg[j], y_seg[j + 1]))
                col_parts.append(make_box_tris(pts_seg[j], pts_seg[j + 1], ymn, ymn + 1.25, zc - 0.14, zc + 0.14))
    col_parts.extend(collision_pier_tris)
    col_parts.extend(collision_arch_tris)
    col_all = np.concatenate(col_parts, axis=0)
    col_mesh = trimesh.Trimesh(vertices=col_all.reshape(-1, 3), faces=np.arange(len(col_all) * 3).reshape(-1, 3), process=False)
    scene.add_geometry(col_mesh, node_name='collision_surface', geom_name='collision_surface')

    raw_glb = _finalize_glb(bytearray(scene.export(file_type='glb')), compress_jpeg=True)
    out_gz.parent.mkdir(parents=True, exist_ok=True)
    out_gz.write_bytes(gzip.compress(raw_glb, compresslevel=9))
    print(f'Wrote {out_gz} ({out_gz.stat().st_size / 1024:.1f} KB gzipped, raw {len(raw_glb) / 1024:.1f} KB)')
    return out_gz


def _finalize_glb(raw_glb: bytearray, compress_jpeg: bool = False) -> bytes:
    """Restore emissiveTexture & subtle ambient emissive on bridge GLB, optionally JPEG-compressing opaque photo textures."""
    jlen = struct.unpack_from('<I', raw_glb, 12)[0]
    doc = json.loads(raw_glb[20:20 + jlen])
    blen = struct.unpack_from('<I', raw_glb, 20 + jlen)[0]
    bin_buf = bytearray(raw_glb[28 + jlen:28 + jlen + blen])

    # Optionally re-encode bulky PNG opaque photo textures into high-quality JPEG (saves ~2.5MB in source .glb.gz)
    if compress_jpeg and doc.get('images'):
        tex_mat_names = {}
        for mat in doc.get('materials', []):
            t = mat.get('pbrMetallicRoughness', {}).get('baseColorTexture')
            if t is not None:
                img_idx = doc['textures'][t['index']]['source']
                tex_mat_names.setdefault(img_idx, set()).add(mat.get('name', ''))
        new_chunks = []
        # Rebuild buffer cleanly from bufferViews
        old_bvs = doc.get('bufferViews', [])
        new_bin = bytearray()
        bv_data = []
        for bv_idx, bv in enumerate(old_bvs):
            off = bv.get('byteOffset', 0)
            ln = bv['byteLength']
            bv_data.append(bytes(bin_buf[off:off + ln]))
        for img_idx, img in enumerate(doc.get('images', [])):
            names = tex_mat_names.get(img_idx, set())
            # Keep signs & emissive mask & small procedural atlases lossless PNG; compress large bridge concrete/pave/foliage photos as JPEG
            if any(n in names for n in ('stone', 'arch_ivory', 'pier_water', 'bridge_kerb', 'bridge_pave', 'bridge_nonmotor_lit', 'bridge_foliage')):
                bv_i = img['bufferView']
                im = Image.open(io.BytesIO(bv_data[bv_i])).convert('RGB')
                buf = io.BytesIO()
                im.save(buf, format='JPEG', quality=92, optimize=True)
                if buf.tell() < len(bv_data[bv_i]):
                    bv_data[bv_i] = buf.getvalue()
                    img['mimeType'] = 'image/jpeg'
        for bv_idx, bv in enumerate(old_bvs):
            pad = (-len(new_bin)) % 4
            new_bin.extend(b'\x00' * pad)
            bv['byteOffset'] = len(new_bin)
            bv['byteLength'] = len(bv_data[bv_idx])
            new_bin.extend(bv_data[bv_idx])
        new_bin.extend(b'\x00' * ((-len(new_bin)) % 4))
        doc['buffers'][0]['byteLength'] = len(new_bin)
        bin_buf = new_bin

    for mat in doc.get('materials', []):
        name = mat.get('name', '')
        if name in ('road', 'road_paint', 'bridge_pave', 'bridge_nonmotor_lit', 'soffit_shadow'):
            mat['doubleSided'] = False
        if name == 'knot_red_lit':
            mat['emissiveFactor'] = [0.88, 0.12, 0.08]
        elif name == 'knot_crimson_lit':
            mat['emissiveFactor'] = [0.98, 0.18, 0.10]
        tex_info = mat.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        if not tex_info:
            continue
        if name == 'deck_lit':
            mat.setdefault('emissiveTexture', {'index': tex_info['index']})
            mat['emissiveFactor'] = [1.0, 1.0, 1.0]
        elif name in ('bridge_dir_lit', 'bridge_stair_lit'):
            mat['emissiveTexture'] = {'index': tex_info['index']}
            mat['emissiveFactor'] = [0.72, 0.72, 0.72]
        elif name == 'bridge_nonmotor_lit':
            mat['emissiveTexture'] = {'index': tex_info['index']}
            mat['emissiveFactor'] = [0.07, 0.07, 0.08]
        elif name in ('stone', 'arch_ivory', 'pier_water', 'bridge_kerb', 'bridge_pave'):
            mat['emissiveTexture'] = {'index': tex_info['index']}
            val = 0.12 if name != 'pier_water' else 0.10
            mat['emissiveFactor'] = [val, val, val]

    new_json = json.dumps(doc, separators=(',', ':')).encode('utf-8')
    new_json += b' ' * ((-len(new_json)) % 4)
    bin_bytes = bytes(bin_buf) + b'\x00' * ((-len(bin_buf)) % 4)
    total = 20 + len(new_json) + 8 + len(bin_bytes)
    return (
        struct.pack('<III', 0x46546C67, 2, total)
        + struct.pack('<II', len(new_json), 0x4E4F534A)
        + new_json
        + struct.pack('<II', len(bin_bytes), 0x004E4942)
        + bin_bytes
    )


def patch_glb_emissive(path: Path) -> None:
    path.write_bytes(_finalize_glb(bytearray(path.read_bytes()), compress_jpeg=False))


def merge_into_scene(approach_scene: trimesh.Scene, gz_path: Path = OUT_GZ) -> trimesh.Scene:
    """Merge pre-built community bridge scene into approach_scene (`lod0`, `lod1`, `collision_surface`)."""
    raw = gzip.decompress(gz_path.read_bytes())
    comm = trimesh.load(io.BytesIO(raw), file_type='glb', process=False)

    # Remap material instances when names collide (`road`, `road_paint`, `stone`) so approaches & bridge share seamlessly!
    shared_mats = {}
    for geom in approach_scene.geometry.values():
        mat = getattr(getattr(geom, 'visual', None), 'material', None)
        if mat and getattr(mat, 'name', None) in ('road', 'road_paint'):
            shared_mats[mat.name] = mat
        elif mat and getattr(mat, 'name', None) == 'stone':
            shared_mats['stone_approach'] = mat

    # Share community lifted `stone` formwork material onto approach `stone` masonry if desired or keep both crisp:
    # Actually replace approach `stone` with community `stone` material? Better: keep community `stone` material named `'stone'`
    # and assign it to approach `stone` meshes too so only ONE `'stone'` material & KTX2 texture exists!
    comm_stone = None
    for geom in comm.geometry.values():
        mat = getattr(getattr(geom, 'visual', None), 'material', None)
        if mat and getattr(mat, 'name', None) == 'stone':
            comm_stone = mat
            break
    if comm_stone is not None:
        for geom in approach_scene.geometry.values():
            vis = getattr(geom, 'visual', None)
            if vis and getattr(getattr(vis, 'material', None), 'name', None) == 'stone':
                vis.material = comm_stone

    for geom in comm.geometry.values():
        vis = getattr(geom, 'visual', None)
        mat = getattr(vis, 'material', None) if vis else None
        if mat and getattr(mat, 'name', None) in shared_mats:
            vis.material = shared_mats[mat.name]

    # Collect collision triangles from both approach & community
    col_chunks = []
    for sc in (approach_scene, comm):
        if 'collision_surface' in sc.graph:
            _, gname = sc.graph['collision_surface']
            g = sc.geometry[gname]
            col_chunks.append(g.vertices[g.faces])
    if col_chunks:
        all_col = np.concatenate(col_chunks, axis=0)
        col_mesh = trimesh.Trimesh(vertices=all_col.reshape(-1, 3), faces=np.arange(len(all_col) * 3).reshape(-1, 3), process=False)
        _, old_cg = approach_scene.graph['collision_surface']
        approach_scene.geometry[old_cg] = col_mesh

    # Add unique community geometries (prefix `comm_`) and copy lod0 / lod1 hierarchy cleanly
    geom_rename = {}
    for gname, geom in comm.geometry.items():
        if gname == 'collision_surface':
            continue
        new_g = f'comm_{gname}'
        approach_scene.geometry[new_g] = geom
        geom_rename[gname] = new_g

    existing_nodes = set(approach_scene.graph.nodes)
    for root_name in ('lod0', 'lod1'):
        stack = list(comm.graph.transforms.children.get(root_name, []))
        node_remap = {root_name: root_name}
        while stack:
            node = stack.pop(0)
            parent = comm.graph.transforms.parents[node]
            edge_data = comm.graph.transforms.edge_data.get((parent, node), {})
            mat = edge_data.get('matrix', np.eye(4))
            gname = edge_data.get('geometry')
            target_node = f'comm_{node}' if node in existing_nodes else node
            existing_nodes.add(target_node)
            node_remap[node] = target_node
            target_parent = node_remap.get(parent, root_name)
            kw = {'frame_from': target_parent, 'frame_to': target_node, 'matrix': mat}
            if gname in geom_rename:
                kw['geometry'] = geom_rename[gname]
            approach_scene.graph.update(**kw)
            for ch in comm.graph.transforms.children.get(node, []):
                stack.append(ch)
    return approach_scene


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', type=Path, default=DEFAULT_SRC)
    ap.add_argument('--out', type=Path, default=OUT_GZ)
    args = ap.parse_args()
    build_community_glb_gz(args.src, args.out)
