"""Delete a whole procedural karst peak from a published world pack (IDOK-978).

Fix step for pipeline/fixes/peak-removals.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only peak-removals

Each place names a PK02 peak (`params.peak`) to remove entirely. This is for DEM
auto-peaks that `auto_peaks.detect` mistook for mountains — e.g. a terminal roof
or apron bump inside the Liangjiang airport fence. Unlike `peak_setbacks`, which
only retracts peaks listed in `pipeline/peaks.json`, this removes the entry from
`peaks.bin`, `peaks-far.bin`, the `peaks-<x>_<z>.bin` sectors, the auto catalog
and the manifest, then restores any terrain, slope trees and overview heights the
peak imprinted. It reads only the world directory and repository config files, so
it runs cleanly inside `pipeline/world-steps/0002-fixes.json` (no raw, no network).

Idempotent: once the entry is gone a second run changes nothing.
"""
import gzip
import json
import math
import struct
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import Point, Polygon, box

from common import CHUNK, GRID
from karst import imprint
from peak_setbacks import _Tile, _set_overview, lod_faces, lod_positions


def check(fix):
    """Validate peak-removals params beyond fixes.py's generic schema."""
    from fixes import FixError

    base = fix.get('params', {})
    for place in fix.get('places', []):
        params = {**base, **place.get('params', {})}
        where = f'fixes/{fix["fix"]}.json {place["id"]}'
        peak = params.get('peak')
        if not isinstance(peak, str) or not peak.strip():
            raise FixError(f'{where}: params.peak must be a non-empty peak name')


def _rebuild_peaks(data, entries, removed):
    """Re-serialize PK02 without the removed entries, rebasing every LOD offset.

    Index templates are shared between peaks of the same topology, so blobs are
    deduplicated by their original offset (same scheme as legacy_core.peaks).
    Model peaks carry no payload and are kept verbatim.
    """
    payload = bytearray(b'PK02')
    index_offsets, vertex_offsets = {}, {}
    kept = []
    for entry in entries:
        if entry.get('model'):
            kept.append(entry)
            continue
        if entry['name'] in removed:
            continue
        for lod in entry['lods']:
            io, ilen = lod['indexOffset'], lod['indices']*2
            if io not in index_offsets:
                index_offsets[io] = len(payload)
                payload.extend(data[io:io + ilen])
            lod['indexOffset'] = index_offsets[io]
            vo, vlen = lod['offset'], lod['vertices']*11
            if vo not in vertex_offsets:
                vertex_offsets[vo] = len(payload)
                payload.extend(data[vo:vo + vlen])
            lod['offset'] = vertex_offsets[vo]
        kept.append(entry)
    return bytes(payload), kept


def _rewrite_peak_files(world, peaks_meta, removed_sectors):
    """Regenerate peaks-far.bin and only the sectors that lost a peak.

    The far file lists every procedural peak positionally, so removing one shifts
    all later header slots and it must be rebuilt whole. Sector files are independent
    per group; untouched sectors are left byte-identical to avoid release churn.
    Mirrors peak_sectors.write_peak_sectors's packing scheme.
    """
    source = gzip.decompress((world/peaks_meta['file']).read_bytes())
    entries = [e for e in peaks_meta['entries'] if not e.get('model')]
    size = peaks_meta['sectorSize']

    def write(name, selected, coarse):
        data = bytearray(b'PK02')
        offsets = {}
        table = bytearray()
        for entry in selected:
            for level in range(2):
                section = entry['lods'][1 if coarse else level]
                for key, length in [('indexOffset', section['indices']*2), ('offset', section['vertices']*11)]:
                    pos = section[key]
                    if pos not in offsets:
                        offsets[pos] = len(data)
                        data.extend(source[pos:pos + length])
                    table.extend(struct.pack('<I', offsets[pos]))
        (world/name).write_bytes(table + gzip.compress(data, compresslevel=6, mtime=0))

    write('peaks-far.bin', entries, True)
    groups = {}
    for entry in entries:
        key = (math.floor(entry['center'][0]/size), math.floor(entry['center'][2]/size))
        groups.setdefault(key, []).append(entry)
    for key in sorted(removed_sectors):
        path = world/f'peaks-{key[0]}_{key[1]}.bin'
        if key in groups:
            write(path.name, groups[key], False)
        elif path.exists():
            path.unlink()


def apply(world, fix):
    """Fix step for fixes/peak-removals.json (see pipeline/fixes.py)."""
    world = Path(world)
    manifest_path = world/'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    peaks_meta = manifest['peaks']
    peaks_path = world/peaks_meta['file']
    data = gzip.decompress(peaks_path.read_bytes())
    base_params = fix.get('params', {})
    entries_by_name = {e['name']: e for e in peaks_meta['entries'] if not e.get('model')}

    removed, notes = {}, []
    removed_sectors = set()
    sector_size = peaks_meta.get('sectorSize')
    for place in fix['places']:
        params = {**base_params, **place.get('params', {})}
        name = params['peak']
        entry = entries_by_name.get(name)
        if entry is None:
            notes.append(f'{place["id"]}({name}): absent')
            continue
        lod0 = entry['lods'][0]
        removed[name] = lod_positions(entry, lod0, data)[lod_faces(lod0, data)]
        if sector_size:
            removed_sectors.add((math.floor(entry['center'][0]/sector_size), math.floor(entry['center'][2]/sector_size)))
        notes.append(f'{place["id"]}({name}): removed')

    if not removed:
        # Guard against an interrupted earlier run where peaks.bin changed before bytes committed.
        actual = peaks_path.stat().st_size
        if actual != peaks_meta['bytes']:
            old_meta = f'"file":"{peaks_meta["file"]}","bytes":{peaks_meta["bytes"]}'
            new_meta = f'"file":"{peaks_meta["file"]}","bytes":{actual}'
            text = manifest_path.read_text(encoding='utf-8')
            if text.count(old_meta) == 1:
                manifest_path.write_text(text.replace(old_meta, new_meta), encoding='utf-8', newline='')
        return '; '.join(notes)

    all_tris = np.concatenate(list(removed.values()), axis=0)
    minx, minz = float(all_tris[:, :, 0].min()), float(all_tris[:, :, 2].min())
    maxx, maxz = float(all_tris[:, :, 0].max()), float(all_tris[:, :, 2].max())
    reach = box(minx - 32, minz - 32, maxx + 32, maxz + 32)

    new_data, kept = _rebuild_peaks(data, peaks_meta['entries'], set(removed))

    # Restore terrain, slope trees and overview wherever the peak imprinted them. Where airport
    # grading already flattened the ground (no underlay, terrain at pavement height) this is a no-op.
    tiles = [_Tile(world, c) for c in manifest['chunks']
             if reach.intersects(box(c['x'], c['z'], c['x'] + CHUNK, c['z'] + CHUNK))]
    lowered_cells = trees_removed = tiles_written = 0
    if tiles:
        left = min(t.origin[0] for t in tiles)
        top = min(t.origin[1] for t in tiles)
        cols = (max(t.origin[0] for t in tiles) - left + CHUNK)//GRID + 1
        rows = (max(t.origin[1] for t in tiles) - top + CHUNK)//GRID + 1
        ground = np.zeros((rows, cols), '<i2')
        terrain = np.zeros((rows, cols), '<i2')
        dry = np.zeros((rows, cols), bool)
        for t in tiles:
            t.window = np.s_[(t.origin[1] - top)//GRID:(t.origin[1] - top)//GRID + 65,
                             (t.origin[0] - left)//GRID:(t.origin[0] - left)//GRID + 65]
            ground[t.window] = t.ground
            terrain[t.window] = t.terrain
            dry[t.window] = (t.water == -32768)
        old_grid, new_grid = ground.copy(), ground.copy()
        for tris in removed.values():
            imprint(old_grid, left, top, tris)
        grid_box = box(left, top, left + (cols - 1)*GRID, top + (rows - 1)*GRID)
        for other in kept:
            if other.get('model'):
                continue
            cx, _, cz = other['center']
            if grid_box.distance(Point(cx, cz)) > 600:
                continue
            lod = other['lods'][0]
            imprint(new_grid, left, top, lod_positions(other, lod, new_data)[lod_faces(lod, new_data)])
        lowered = (old_grid > new_grid) & dry
        terrain[lowered] = np.minimum(terrain, new_grid)[lowered]
        for t in tiles:
            wet = t.water != -32768
            t.terrain = np.where(wet, t.terrain, terrain[t.window]).astype('<i2')
        old_poly = shapely.union_all([Polygon(tri[:, [0, 2]]) for tri in all_tris]).buffer(2.0)
        for t in tiles:
            if t.trees is not None:
                kept_trees = []
                for tree in t.trees:
                    x, z, y = t.origin[0] + tree[0]/100, t.origin[1] + tree[1]/100, tree[2]/10
                    is_slope = (tree[7] != 0) or (tree[8] != 0)
                    gr = min(rows - 1, max(0, round((z - top)/GRID)))
                    gc = min(cols - 1, max(0, round((x - left)/GRID)))
                    if is_slope and old_poly.covers(Point(x, z)):
                        trees_removed += 1
                        continue
                    if lowered[gr, gc] and y > terrain[gr, gc]/10 + 1.0:
                        trees_removed += 1
                        continue
                    kept_trees.append(tree)
                t.trees = kept_trees
            glc_changed, trees_changed = t.write()
            if glc_changed or trees_changed:
                tiles_written += 1
        xs, zs = left + GRID*np.arange(cols), top + GRID*np.arange(rows)
        _set_overview(world, manifest, {(int(xs[c]), int(zs[r])): int(terrain[r, c]) for r, c in np.argwhere(lowered)})
        lowered_cells = int(np.count_nonzero(lowered))

    # Commit the mesh, regenerate the positional far/sector files, the auto catalog and the manifest.
    packed = gzip.compress(new_data, compresslevel=6, mtime=0)
    peaks_path.write_bytes(packed)
    peaks_meta['entries'] = kept
    peaks_meta['bytes'] = len(packed)
    if peaks_meta.get('sectorSize'):
        _rewrite_peak_files(world, peaks_meta, removed_sectors)
    catalog_path = world/peaks_meta.get('autoCatalog', 'auto-peaks.json')
    if catalog_path.exists():
        rows = [r for r in json.loads(catalog_path.read_text(encoding='utf-8')) if r['name'] not in removed]
        catalog_path.write_text(json.dumps(rows, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8', newline='')
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8', newline='')
    return f'{"; ".join(notes)}; {lowered_cells} cells lowered, trees -{trees_removed}, {tiles_written} tiles'