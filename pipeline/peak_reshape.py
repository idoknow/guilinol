"""Reshape procedural PK02 karst peaks to the real silhouettes (IDOK-1217 B 段).

Fix step for pipeline/fixes/peak-reshape.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only peak-reshape

Each place names one peak from pipeline/peaks.json (`params.peak`). The shape
comes from `pipeline/peak-profiles.json` (A 段): the peak's class curve, its
four azimuth profiles, its plan ellipse and its lobes. Nothing is duplicated
into the fix file.

The reshape keeps the published template topology (LOD0 128 columns × 12 rings
+ apex, LOD1 32 × 6), so `web/src/peak-refine.ts` still refines the mesh to
256 × 32 and `peak-bores` still cuts tunnels:

- ring 0 and ring 1 are left bit-identical, so occupancy, roads, setback
  corridors and building cuts do not move;
- ring k >= 2 sits at `s_k` × that column's ring-1 radius (no column grows);
  `s_k` runs from ~0.95 at ring 2 to ~0.05 at ring 11, shaped by the class
  curve, so the 21 baked vertical ridges stay because they live in ring 1;
- vertex height is `floor + relief × H(x, z)`, H the maximum over the lobes:
  the main lobe follows the class curve at the ring's height fraction and the
  per-column ring-1 radius keeps the azimuth profile. Sub-lobes are first shrunk
  into the frozen footprint by (ring-1 radius / plan-ellipse radius) along their
  direction, and a lobe that ends up within its own (scaled) radius of ring 1 has
  its heightFraction faded linearly to 0 at the edge, so nothing is cut off at
  the boundary. No vertex is snapped or raised on its own — a lone raised column
  vertex is exactly the needle sg saw on the silhouette;
- LOD1 reuses the same field at columns `::4` and rings `[0, 1, 4, 6, 8, 10]`;
- the 叠彩山 group and the 辅星山–月牙山 pair keep their saddles: rings 2–4
  are never lower than the baked pack;
- normals, aRock and aHeight are recomputed with `karst.vertex_data`.

It then raises GL04 terrain (segment 3) under the new faces, re-seeds slope
trees deterministically, updates `overview.i16` / `opening.bin`, `peaks.bin`,
`peaks-far.bin` and the touched `peaks-<x>_<z>.bin` sectors, and the manifest
byte count — the same file set as `peak-setbacks`.

Idempotent: a second run on a reshaped pack moves 0 vertices and writes no
file. 伏波山 and 明月峰 keep their dedicated templates and are skipped.
"""
import gzip
import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import Point, Polygon, box

from common import CHUNK, GRID
from karst import imprint, ring_faces, vertex_data
from peak_setbacks import (LEVELS, _Tile, _hill_trees, _set_overview,
                           _sync_peak_sectors, lod_faces, lod_positions)

HERE = Path(__file__).parent
SKIP = {'伏波山', '明月峰'}  # dedicated site template / wind cave + trail
RING_LEVELS = [0, 1, 4, 6, 8, 10]  # LOD1 rings selected from the LOD0 ladder
FAR_STRIDE = 4
SADDLE_RINGS = (2, 3, 4)
SADDLES = [('仙鹤峰', '四望山'), ('四望山', '于越山'), ('于越山', '明月峰'), ('辅星山', '月牙山')]
SADDLE_PEAKS = {p for pair in SADDLES for p in pair}

CURVES = {
    'tower': lambda t: 1 - 0.06*t - 0.44*t**3.2,
    'spire': lambda t: 1 - 0.1*t - 0.6*t**2.6,
    'dome': lambda t: (1 - t**1.7)**0.8,
    'cone': lambda t: 1 - 0.85*t - 0.15*t**3,
    'ridge': lambda t: (1 - t**4.5)**0.6,
    'belfry': lambda t: np.where(t < 0.72, 1 - 0.03*t, 0.98 - 0.9*np.clip((t - 0.72)/0.28, 0, None)**1.15),
    'camel': lambda t: np.where(t < 0.55, 1 - 0.05*t, 0.97 - 0.85*np.clip((t - 0.55)/0.45, 0, None)**0.9),
}
H_STEPS = np.array([0.0, 0.02] + [0.10*k for k in range(1, 11)])
# Cap for the height step between two adjacent columns, as a fraction of the
# relative height. The silhouette guard in the tests allows 0.15; 0.13 leaves
# room for the centimetre quantisation when positions are packed.
SILHOUETTE_STEP = 0.13


def profiles():
    return {p['name']: p for p in json.loads((HERE/'peak-profiles.json').read_text(encoding='utf-8'))}


def curve_lut(shape):
    """Class-curve samples and the inverse lookup (radius fraction -> height)."""
    h = np.linspace(0.0, 1.0, 2001)
    c = CURVES[shape](h)
    return h, c, c[::-1], h[::-1]


def invert(c_lut, lut_c, lut_h, value):
    """Height at which the class curve equals `value` (0 at the foot, 1 at the top)."""
    return np.interp(np.clip(value, c_lut[-1], c_lut[0]), lut_c, lut_h)


def profile_radii(prof, az_deg, h):
    """Azimuth-interpolated, height-normalised profile radius at height `h`."""
    azs = sorted(p['azimuth'] for p in prof)
    points = {p['azimuth']: p['points'] for p in prof}
    vals = [float(np.interp(h, [q[0] for q in points[a]], [q[1] for q in points[a]])) for a in azs]
    ext = azs + [azs[0] + 360]
    return np.interp(az_deg, ext, vals + [vals[0]])


def ring_scales(cfg, az_deg):
    """Height fraction per ring and per-column radial scale taken from the profiles.

    Ring k holds the profile radius at its height fraction divided by the
    profile's foot radius, so the mesh radius at h = 0.25/0.5/0.75 is the
    periodic interpolation of the four azimuth profiles (within the linear
    interpolation between rings). The last ring closes to a small cap.
    """
    hs = H_STEPS
    base = np.maximum(profile_radii(cfg['profiles'], az_deg, 0.0), 1e-6)
    ss = np.ones((len(hs), len(az_deg)))
    for k in range(2, len(hs)):
        ss[k] = np.clip(profile_radii(cfg['profiles'], az_deg, hs[k])/base, 0.02, 1.0)
    ss[11] = np.minimum(ss[11], 0.22)
    for k in range(3, len(hs)):
        ss[k] = np.minimum(ss[k], ss[k-1])
    return hs, ss


def plan_radius(cfg, az_deg):
    """Radius of the A 段 plan ellipse along `az_deg` (metres)."""
    plan = cfg['plan']
    a, b = plan['lengthM']/2.0, plan['widthM']/2.0
    phi = np.radians(np.asarray(az_deg, dtype=float) - float(plan.get('longAxisAzimuth', 0.0)))
    return a*b/np.sqrt((b*np.cos(phi))**2 + (a*np.sin(phi))**2)


def lobe_layout(cfg, reach, col_ang):
    """Scale the plan lobes into the frozen ring-1 footprint.

    The published pack's footprint is much smaller than the real plan, so each
    lobe is shrunk by the ratio (ring-1 radius in its direction / plan-ellipse
    radius in that direction); `dx`, `dz` and `radiusM` all take the same
    factor, which keeps the relative layout of the group. A lobe whose centre
    ends up closer to ring 1 than its own (scaled) radius would be cut off at
    the footprint edge — that is what used to be snapped into a needle — so its
    heightFraction is faded linearly with that clearance and reaches 0 at the
    edge. No vertex is ever moved or raised on its own.
    """
    lobes = []
    for lobe in cfg['lobes']:
        dx, dz = float(lobe['dx']), float(lobe['dz'])
        hf, radius = float(lobe['heightFraction']), float(lobe['radiusM'])
        if radius <= 0 or hf <= 0 or (hf >= 0.999 and abs(dx) < 1e-6 and abs(dz) < 1e-6):
            continue  # the main lobe is the ring ladder itself
        az = (math.degrees(math.atan2(dx, -dz)) + 360.0) % 360.0
        col = int(np.argmin(np.abs(np.angle(np.exp(1j*(col_ang - math.atan2(dz, dx)))))))
        foot = float(reach[col])
        plan = float(plan_radius(cfg, az))
        scale = min(1.0, foot/max(plan, 1e-6), foot/max(math.hypot(dx, dz), 1e-6))
        dist = math.hypot(dx, dz)*scale
        radius_s = radius*scale
        clear = max(foot - dist, 0.0)
        hf_s = hf*min(1.0, clear/max(radius_s, 1e-6))
        lobes.append({'name': lobe['name'], 'dx': dx*scale, 'dz': dz*scale,
                      'radiusM': radius_s, 'heightFraction': hf_s, 'scale': scale,
                      'footM': foot, 'planRadiusM': plan, 'planHeightFraction': hf})
    return lobes


def shape_quality(rings, center, relief, lobes, step_limit=0.15):
    """Silhouette guards: adjacent-column step and per-column monotonicity.

    Returns (worst adjacent-column step / relative height, offending (ring, col)
    pairs, non-monotone (col, ring) pairs). Columns inside a scaled sub-lobe
    radius may rise and fall again (that is the shoulder itself); every other
    column has to keep growing from ring 2 towards the apex, otherwise a single
    raised vertex would show up as a needle on the ridge line.
    """
    h = rings[2:, :, 1]
    relief = max(float(relief), 1e-6)
    step = np.abs(h - np.roll(h, 1, axis=1))/relief
    offenders = [(int(k) + 2, int(c)) for k, c in np.argwhere(step > step_limit)]
    exempt = np.zeros(h.shape[1], bool)
    for lobe in lobes:
        if lobe['heightFraction'] <= 0:
            continue
        d = np.hypot(rings[2:, :, 0] - (center[0] + lobe['dx']),
                     rings[2:, :, 2] - (center[1] + lobe['dz']))
        exempt |= (d <= lobe['radiusM']).any(axis=0)
    drops = []
    for col in range(h.shape[1]):
        if exempt[col]:
            continue
        for i, dv in enumerate(np.diff(h[:, col])):
            if dv < -1e-6:
                drops.append((col, i + 2))
    return float(step.max()), offenders, drops


def smooth_reach(reach, window=7):
    """Circular moving average of the ring-1 radii (kills the 21-ridge waviness)."""
    half = window//2
    total = np.zeros_like(reach)
    for shift in range(-half, half + 1):
        total += np.roll(reach, shift)
    return total/window


def limit_steps(frac, limit, max_passes=200):
    """Cap the height step between neighbouring columns, per ring (circular).

    A sub-lobe whose class curve is a cliff can still ask for a bigger step than
    the silhouette budget between two adjacent columns; the cap shaves that
    shoulder into a slope (and fills a one-column notch, which is the same fin
    seen from the other side) instead of leaving a needle. The main ladder is
    uniform across columns, so it is a fixed point.
    """
    frac = frac.copy()
    for _ in range(max_passes):
        n1, n2 = np.roll(frac, 1, axis=1), np.roll(frac, -1, axis=1)
        updated = np.clip(frac, np.maximum(n1, n2) - limit, np.minimum(n1, n2) + limit)
        if np.array_equal(updated, frac):
            break
        frac = updated
    return frac


def peak_seed(cfg):
    return int(cfg.get('seed', cfg.get('osm', 0)))


def new_vertices(entry, old, cfg, floor):
    """Rebuild rings 2+ from the profiles and lobes; rings 0 and 1 stay bit-identical."""
    levels = LEVELS[False]
    center = np.array(entry['center'][::2], dtype=float)
    summit = float(entry['center'][1])
    relief = max(summit - floor, 1.0)
    count = (len(old) - 1)//levels
    rings = old[:-1].reshape(levels, count, 3).copy()
    apex = old[-1].copy()

    h_lut, c_lut, inv_c, inv_h = curve_lut(cfg['shapeClass'])
    offset = rings[1][:, [0, 2]] - center
    reach = np.hypot(*offset.T)
    col_ang = np.arctan2(offset[:, 1], offset[:, 0])
    az_deg = (np.degrees(np.arctan2(offset[:, 0], -offset[:, 1])) + 360) % 360
    hs, ss = ring_scales(cfg, az_deg)

    for k in range(2, levels):
        rings[k, :, 0] = center[0] + offset[:, 0]*ss[k]
        rings[k, :, 2] = center[1] + offset[:, 1]*ss[k]
        rings[k, :, 1] = floor + relief*hs[k]

    # Sub-lobe field: invert the class curve out to the scaled radiusM, scaled by
    # the (edge-faded) heightFraction. The field is sampled on the smoothed
    # footprint radius: the 21 baked ridges make ring 1 wavy, and sampling on the
    # wavy ring turned the lobe contour into alternating high/low columns — the
    # fins sg saw. Nothing is snapped or raised on its own.
    lobes = lobe_layout(cfg, reach, col_ang)
    dirs = np.divide(offset, reach[:, None], out=np.zeros_like(offset), where=reach[:, None] > 0)
    smooth = smooth_reach(reach)
    rr = ss[2:]*smooth[None, :]
    sx = center[0] + dirs[None, :, 0]*rr
    sz = center[1] + dirs[None, :, 1]*rr
    frac = np.broadcast_to(hs[2:][:, None], rr.shape).copy()
    for lobe in lobes:
        d = np.hypot(sx - (center[0] + lobe['dx']), sz - (center[1] + lobe['dz']))
        frac = np.maximum(frac, lobe['heightFraction'] *
                          invert(c_lut, inv_c, inv_h, d/max(lobe['radiusM'], 1e-6)))
    frac = np.clip(frac, 0.0, 1.0)
    rings[2:, :, 1] = floor + relief*limit_steps(frac, SILHOUETTE_STEP)

    apex[0], apex[1], apex[2] = center[0], summit, center[1]
    out = np.vstack((rings.reshape(-1, 3), apex[None, :]))
    # Store on the same 1 cm grid as peaks.bin (relative to the peak centre) so
    # a second run recomputes the exact same positions and normals.
    c3 = np.array(entry['center'], dtype=float)
    out[2*count:] = c3 + np.rint((out[2*count:] - c3)*100)/100
    rings[2:] = out[2*count:-1].reshape(rings[2:].shape)
    return out, rings, ss


def saddle_guard(old, rings):
    """Rings 2–4 facing a sibling stay no lower than the baked pack."""
    levels, count = rings.shape[0], rings.shape[1]
    old_rings = old[:-1].reshape(levels, count, 3)
    for k in SADDLE_RINGS:
        rings[k, :, 1] = np.maximum(rings[k, :, 1], old_rings[k, :, 1])
    return rings


def far_vertices(entry, lod, data, rings, apex, ss):
    """LOD1: keep its own rings 0–1, scale rings 2–5 like LOD0 and reuse LOD0 heights.

    The baked far LOD drops the 21 ridges (``karst.mesh`` zeroes them when far),
    so its ring-1 footprint is not the near one; scaling from it keeps the far
    columns and stays idempotent.
    """
    levels = LEVELS[True]
    count = (lod['vertices'] - 1)//levels
    out = lod_positions(entry, lod, data).copy()
    center = np.array(entry['center'][::2], dtype=float)
    offset = out[count:2*count][:, [0, 2]] - center
    for j, k in enumerate(RING_LEVELS):
        if k <= 1:
            continue
        out[j*count:(j+1)*count, 0] = center[0] + offset[:, 0]*ss[k][::FAR_STRIDE]
        out[j*count:(j+1)*count, 1] = rings[k][::FAR_STRIDE, 1]
        out[j*count:(j+1)*count, 2] = center[1] + offset[:, 1]*ss[k][::FAR_STRIDE]
    out[-1] = apex
    return out


def moved_mask(old, new):
    return np.any(old != new, axis=1)


def apply(world, fix):
    """Fix step for fixes/peak-reshape.json (see pipeline/fixes.py)."""
    world = Path(world)
    manifest_path = world/'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    meta = manifest['peaks']
    peaks_path = world/meta['file']
    data = bytearray(gzip.decompress(peaks_path.read_bytes()))
    cfg = profiles()
    entries = {e['name']: e for e in meta['entries'] if not e.get('model')}

    touched = []
    for place in fix['places']:
        name = place['params']['peak']
        entry = entries.get(name)
        if entry is None or name not in cfg or name in SKIP:
            touched.append((place['id'], name, None))
            continue
        frozen = bytes(data)
        old = lod_positions(entry, entry['lods'][0], frozen)
        floor = float(entry.get('baseHeight', 120.0))
        new, rings, ss = new_vertices(entry, old, cfg[name], floor)
        if name in SADDLE_PEAKS:
            rings = saddle_guard(old, rings)
            new = np.vstack((rings.reshape(-1, 3), new[-1:]))
        mask = moved_mask(old, new)
        touched.append((place['id'], name, None if not mask.any() else
                        {'entry': entry, 'old': old, 'new': new, 'mask': mask, 'rings': rings,
                         'ss': ss, 'floor': floor}))

    active = [t for t in touched if isinstance(t[2], dict)]
    if not active:
        return '; '.join(f'{pid}({name}): already shaped' for pid, name, _ in touched)

    for pid, name, info in active:
        entry, new, mask = info['entry'], info['new'], info['mask']
        phases = np.random.default_rng(peak_seed(cfg[name])).uniform(0, 2*np.pi, 3)
        summit = float(entry['center'][1])
        for far, lod in zip((False, True), entry['lods']):
            levels = LEVELS[far]
            v = far_vertices(entry, lod, bytes(data), info['rings'], new[-1], info['ss']) if far else new
            c3 = np.array(entry['center'], dtype=float)
            v = c3 + np.rint((v - c3)*100)/100
            shaded = vertex_data(v, ring_faces((len(v) - 1)//levels, levels), summit, phases)
            cm = np.rint((v - entry['center'])*100)
            if np.abs(cm).max() > 32767:
                raise ValueError(f'{name}: peak outside int16 range')
            n, at = len(v), lod['offset']
            data[at:at + n*6] = cm.astype('<i2').tobytes()
            data[at + n*6:at + n*9] = np.rint(shaded[:, 3:6]*127).astype('i1').tobytes()
            data[at + n*9:at + n*11] = np.rint(shaded[:, 6:]*255).astype('u1').tobytes()
            if not far:
                info['shaded'] = shaded

    final = bytes(data)
    packed = gzip.compress(final, compresslevel=6, mtime=0)
    old_meta = f'"file":"{meta["file"]}","bytes":{meta["bytes"]}'
    new_meta = f'"file":"{meta["file"]}","bytes":{len(packed)}'
    text = manifest_path.read_text(encoding='utf-8')
    if text.count(old_meta) != 1:
        raise ValueError('Cannot locate the peaks entry in the manifest')

    tiles = affected_tiles(world, manifest, active)
    left, top = min(t.origin[0] for t in tiles), min(t.origin[1] for t in tiles)
    cols = (max(t.origin[0] for t in tiles) - left + CHUNK)//GRID + 1
    rows = (max(t.origin[1] for t in tiles) - top + CHUNK)//GRID + 1
    ground = np.zeros((rows, cols), '<i2')
    dry = np.zeros((rows, cols), bool)
    for t in tiles:
        t.window = np.s_[(t.origin[1] - top)//GRID:(t.origin[1] - top)//GRID + 65,
                         (t.origin[0] - left)//GRID:(t.origin[0] - left)//GRID + 65]
        ground[t.window] = t.terrain
        dry[t.window] = (t.water == -32768)

    new_grid = ground.copy()
    old_tris, new_tris = [], []
    for _, name, info in active:
        entry, new, mask = info['entry'], info['new'], info['mask']
        faces = lod_faces(entry['lods'][0], final)
        sel = mask[faces].any(axis=1)
        imprint(new_grid, left, top, new[faces[sel]][:, :, :3])
        old_tris.append(info['old'][faces[sel]])
        new_tris.append((info['shaded'][faces[sel]], name))
    raised = (new_grid > ground) & dry
    terrain = np.maximum(ground, new_grid)

    for t in tiles:
        wet = t.water != -32768
        t.terrain = np.where(wet, t.terrain, terrain[t.window]).astype('<i2')

    streets = shapely.union_all([t.streets() for t in tiles])
    excluded = streets.buffer(0.45)
    veg_cfg = json.loads((HERE/'vegetation.json').read_text(encoding='utf-8'))
    grown = []
    for tris, name in new_tris:
        grown.extend(_hill_trees(tris, peak_seed(cfg[name]), excluded, veg_cfg))
    old_polys = shapely.union_all([Polygon(tri[:, [0, 2]]) for tris in old_tris for tri in tris]).buffer(2.0)

    removed = added = tiles_written = 0
    for t in tiles:
        if t.trees is not None:
            kept = []
            for tree in t.trees:
                x, z, y = t.origin[0] + tree[0]/100, t.origin[1] + tree[1]/100, tree[2]/10
                slope = (tree[7] != 0) or (tree[8] != 0)
                gr = min(rows - 1, max(0, round((z - top)/GRID)))
                gc = min(cols - 1, max(0, round((x - left)/GRID)))
                if slope and old_polys.covers(Point(x, z)):
                    removed += 1
                    continue
                if raised[gr, gc] and y > terrain[gr, gc]/10 + 1.0:
                    removed += 1
                    continue
                kept.append(tree)
            for x, z, *rest in grown:
                if t.origin[0] <= x < t.origin[0] + CHUNK and t.origin[1] <= z < t.origin[1] + CHUNK:
                    kept.append((round((x - t.origin[0])*100), round((z - t.origin[1])*100), *rest))
                    added += 1
            t.trees = kept
        glc, trs = t.write()
        if glc or trs:
            tiles_written += 1

    xs, zs = left + GRID*np.arange(cols), top + GRID*np.arange(rows)
    _set_overview(world, manifest, {(int(xs[c]), int(zs[r])): int(terrain[r, c]) for r, c in np.argwhere(raised)})

    _sync_peak_sectors(world, manifest, [info['entry'] for _, _, info in active], final)
    peaks_path.write_bytes(packed)
    manifest_path.write_text(text.replace(old_meta, new_meta), encoding='utf-8', newline='')

    parts = [f'{pid}({name}): {int(info["mask"].sum())} vertices' for pid, name, info in active]
    return f'{", ".join(parts)}; {int(np.count_nonzero(raised))} cells raised, trees -{removed}/+{added}, {tiles_written} tiles'


def affected_tiles(world, manifest, active):
    lo = np.array([np.inf, np.inf])
    hi = -lo
    for _, _, info in active:
        new = info['new']
        lo = np.minimum(lo, [new[:, 0].min() - 32, new[:, 2].min() - 32])
        hi = np.maximum(hi, [new[:, 0].max() + 32, new[:, 2].max() + 32])
    area = box(lo[0], lo[1], hi[0], hi[1])
    return [_Tile(world, c) for c in manifest['chunks']
            if area.intersects(box(c['x'], c['z'], c['x'] + CHUNK, c['z'] + CHUNK))]


def check(fix):
    from fixes import FixError

    cfg = profiles()
    catalog = {p['name']: p for p in json.loads((HERE/'peaks.json').read_text(encoding='utf-8'))}
    for place in fix.get('places', []):
        params = {**fix.get('params', {}), **place.get('params', {})}
        name = params.get('peak')
        where = f'fixes/{fix["fix"]}.json {place["id"]}'
        if not isinstance(name, str) or not name:
            raise FixError(f'{where}: params.peak is required')
        if name not in catalog:
            raise FixError(f'{where}: params.peak {name!r} is not in pipeline/peaks.json')
        if catalog[name].get('model'):
            raise FixError(f'{where}: {name!r} is a model peak, not procedural')
        if name in SKIP:
            raise FixError(f'{where}: {name!r} uses a dedicated template and must be skipped')
        if name not in cfg:
            raise FixError(f'{where}: {name!r} has no entry in pipeline/peak-profiles.json')
        if cfg[name]['shapeClass'] not in CURVES:
            raise FixError(f'{where}: {name!r} has unknown shapeClass {cfg[name]["shapeClass"]!r}')
