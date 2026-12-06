"""Repair overlapping Cuizhu Road underpass tunnel bores and missing rail BRIDGE flags (IDOK-723).

Fix step for pipeline/fixes/cuizhu-underpass.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only cuizhu-underpass

Reads only the world directory (manifest.json + affected .glc tiles), with zero raw/ dependency:
1. Clamps `halfWidth` on overlapping Cuizhu underpass tunnel chords and west portal approaches,
   rebuilding portal `joints` only at the nodes touched by resized chords.
2. Updates `streets[15]` (`stationCuts`) strip widths and portal joint wedge cuts in affected tiles.
3. Sets the `GALLERY` flag (bit 7, 128) and clears `BRIDGE` (bit 0, 1) on pre-split `RESERVED`
   railway segments crossing the covered Cuizhu underpass roof slab in `96_46.glc`, eliminating
   both ballast slope intrusion and -1.2 m bridge girder drops through the tunnel ceiling.

Idempotent: running a second time sees all target widths and rail flags already in place and
leaves every file unchanged.
"""
from collections import defaultdict
import copy
import math
from pathlib import Path

from shapely import Polygon, STRtree, constrained_delaunay_triangles

import manifest_edit
import station_junctions
import station_roads
import tile_json

BRIDGE = 1
TUNNEL = 2
RESERVED = 32
GALLERY = 128


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def check(fix):
    """Validate cuizhu-underpass params beyond fixes.py's generic schema."""
    from fixes import TILE, FixError

    for place in fix.get('places', []):
        where = f'fixes/{fix["fix"]}.json {place["id"]}'
        params = place.get('params')
        if not isinstance(params, dict):
            raise FixError(f'{where}: params must be an object')
        chords = params.get('chords')
        if not isinstance(chords, list) or not chords:
            raise FixError(f'{where}: params.chords must be a non-empty list')
        seen = set()
        for i, item in enumerate(chords):
            at = f'{where} chords[{i}]'
            if not isinstance(item, dict):
                raise FixError(f'{at}: must be an object')
            way = item.get('way')
            nodes = item.get('nodes')
            hw = item.get('halfWidth')
            if not isinstance(way, int) or isinstance(way, bool) or way <= 0:
                raise FixError(f'{at}: "way" must be a positive int')
            if (not isinstance(nodes, list) or len(nodes) != 2
                    or not all(isinstance(n, int) and not isinstance(n, bool) for n in nodes)):
                raise FixError(f'{at}: "nodes" must be a 2-element list of ints')
            if not _is_number(hw) or not (0.5 <= float(hw) <= 12.0):
                raise FixError(f'{at}: "halfWidth" must be a number in [0.5, 12.0]')
            key = (way, tuple(nodes))
            if key in seen:
                raise FixError(f'{at}: duplicate chord {key}')
            seen.add(key)
        rail = params.get('railGallery')
        if rail is not None:
            if not isinstance(rail, dict):
                raise FixError(f'{where}: params.railGallery must be an object')
            tile = rail.get('tile')
            if not isinstance(tile, str) or not TILE.match(tile):
                raise FixError(f'{where}: params.railGallery.tile must be a tile key like "96_46"')
            bounds = rail.get('bounds')
            if (not isinstance(bounds, list) or len(bounds) != 4
                    or not all(_is_number(v) for v in bounds)
                    or bounds[0] >= bounds[2] or bounds[1] >= bounds[3]):
                raise FixError(f'{where}: params.railGallery.bounds must be [x0, z0, x1, z1]')


def _rebuild_joints_for_nodes(tunnels, touched_nodes):
    """Rebuild stitch + trim_joint_floors + station_junctions.build ONLY at touched_nodes."""
    incident_indices = [i for i, t in enumerate(tunnels)
                        if any(n in touched_nodes for n in t.get('nodes', ()))]
    if not incident_indices:
        return
    work = [copy.deepcopy(tunnels[i]) for i in incident_indices]
    ends = defaultdict(list)
    for t in work:
        for end, n in enumerate(t.get('nodes', ())):
            ends[n].append((t, end))
            if n in touched_nodes and t.get('joints'):
                t['joints'][end] = None
    station_roads.stitch(ends, touched_nodes)
    station_roads.trim_joint_floors(work)
    station_junctions.build(work, STRtree([]))
    for orig_idx, rebuilt in zip(incident_indices, work):
        orig = tunnels[orig_idx]
        if 'joints' not in rebuilt:
            continue
        orig_joints = orig.setdefault('joints', [None, None])
        for end, n in enumerate(orig.get('nodes', ())):
            if n in touched_nodes:
                orig_joints[end] = rebuilt['joints'][end]


def _triangulate_wedge_cuts(tunnels, touched_nodes):
    """Emit tile-local streets[15] wedge cuts for rebuilt draw=True joints at touched_nodes."""
    by_tile = defaultdict(list)
    for t in tunnels:
        for end, joint in enumerate(t.get('joints', ())):
            if not joint or not joint.get('draw'):
                continue
            if t['nodes'][end] not in touched_nodes:
                continue
            level = t['portals'][end][1]
            for wedge in joint.get('wedges', ()):
                area = Polygon(wedge)
                for face in constrained_delaunay_triangles(area).geoms:
                    if face.area < 1.e-8:
                        continue
                    left, top, right, bottom = face.bounds
                    middle = (top + bottom) / 2
                    for col in range(math.floor(left / 256), math.floor(right / 256) + 1):
                        for row in range(math.floor(top / 256), math.floor(bottom / 256) + 1):
                            ox, oz = col * 256, row * 256
                            by_tile[ox, oz].append([
                                left - ox, middle - oz, right - ox, middle - oz,
                                (bottom - top) / 2, level, level, False,
                                [[u - ox, v - oz] for u, v in list(face.exterior.coords)[:3]],
                            ])
    return by_tile


def _chord_overlaps_tile(chord, ox, oz):
    a, b = chord['portals']
    w = chord['halfWidth']
    return (min(a[0], b[0]) - w < ox + 256 and max(a[0], b[0]) + w >= ox
            and min(a[2], b[2]) - w < oz + 256 and max(a[2], b[2]) + w >= oz)


def _match_strip(entry, ox, oz, resized_chords):
    ax, az, bx, bz = entry[0] + ox, entry[1] + oz, entry[2] + ox, entry[3] + oz
    for chord in resized_chords:
        p0, p1 = chord['portals']
        if math.hypot(ax - p0[0], az - p0[2]) < 0.05 and math.hypot(bx - p1[0], bz - p1[2]) < 0.05:
            return chord
    return None


def apply(world: Path, fix: dict) -> str:
    world = Path(world)
    manifest = manifest_edit.read(world)
    tunnels = manifest.get('tunnels', [])
    chunks = {c['file'][:-4]: (c['x'], c['z']) for c in manifest.get('chunks', []) if c['file'].endswith('.glc')}

    targets = {}
    rail_specs = []
    tile_keys = set()
    for place in fix.get('places', []):
        params = place.get('params', {})
        for item in params.get('chords', ()):
            targets[item['way'], tuple(item['nodes'])] = float(item['halfWidth'])
        if 'railGallery' in params:
            rail_specs.append(params['railGallery'])
            tile_keys.add(params['railGallery']['tile'])
        tile_keys.update(place.get('tiles', ()))

    resized = []
    for t in tunnels:
        key = (t.get('way'), tuple(t.get('nodes', ())))
        if key in targets and abs(float(t['halfWidth']) - targets[key]) > 1e-9:
            resized.append((t, targets[key]))

    touched_nodes = set()
    old_wedges = []
    if resized:
        touched_nodes = {n for t, _ in resized for n in t['nodes']}
        for t in tunnels:
            for end, joint in enumerate(t.get('joints', ())):
                if joint and joint.get('draw') and t['nodes'][end] in touched_nodes:
                    for wedge in joint.get('wedges', ()):
                        old_wedges.append(Polygon(wedge).buffer(0.02))
        for t, new_hw in resized:
            t['halfWidth'] = new_hw
        _rebuild_joints_for_nodes(tunnels, touched_nodes)
        manifest_edit.write(world, manifest)

    resized_chords = [t for t, _ in resized]
    new_wedge_cuts = _triangulate_wedge_cuts(tunnels, touched_nodes) if resized else {}
    rail_by_tile = defaultdict(list)
    for spec in rail_specs:
        rail_by_tile[spec['tile']].append(tuple(float(v) for v in spec['bounds']))

    tiles_rewritten = 0
    strips_updated = 0
    wedges_replaced = 0
    rails_flagged = 0

    for tk in sorted(tile_keys):
        if tk not in chunks:
            continue
        path = world / f'{tk}.glc'
        if not path.exists():
            continue
        ox, oz = chunks[tk]
        data, start, size, collision = tile_json.read(path)
        changed = False

        if resized and len(collision[1]) > 15 and collision[1][15]:
            old_s15 = collision[1][15]
            new_s15 = []
            for entry in old_s15:
                if len(entry) == 8:
                    matched = _match_strip(entry, ox, oz, resized_chords)
                    if matched is not None:
                        if _chord_overlaps_tile(matched, ox, oz):
                            updated = list(entry)
                            updated[4] = matched['halfWidth']
                            new_s15.append(updated)
                        strips_updated += 1
                        changed = True
                        continue
                elif len(entry) == 9 and old_wedges:
                    tri = Polygon([(u + ox, v + oz) for u, v in entry[8]])
                    if any(poly.contains(tri) for poly in old_wedges):
                        wedges_replaced += 1
                        changed = True
                        continue
                new_s15.append(entry)
            added = new_wedge_cuts.get((ox, oz), ())
            if added:
                new_s15.extend(added)
                changed = True
            if changed:
                collision[1][15] = new_s15

        if tk in rail_by_tile and len(collision) > 4 and collision[4]:
            for r in collision[4]:
                flags = r[7]
                if not (flags & RESERVED) or (flags & TUNNEL):
                    continue
                target_flags = (flags & ~BRIDGE) | GALLERY
                if target_flags == flags:
                    continue
                ax, az = r[0] / 100.0 + ox, r[1] / 100.0 + oz
                bx, bz = r[3] / 100.0 + ox, r[4] / 100.0 + oz
                for x0, z0, x1, z1 in rail_by_tile[tk]:
                    if (x0 <= min(ax, bx) and max(ax, bx) <= x1
                            and z0 <= min(az, bz) and max(az, bz) <= z1):
                        r[7] = target_flags
                        rails_flagged += 1
                        changed = True
                        break

        if changed:
            tile_json.write(path, data, start, size, collision)
            tiles_rewritten += 1

    if not resized and not rails_flagged:
        return 'Cuizhu underpass already clean (or absent in this pack)'
    return (f'resized {len(resized)} tunnel chords ({len(touched_nodes)} portal joints), '
            f'updated {strips_updated} cuts / {wedges_replaced} wedges, '
            f'flagged {rails_flagged} rail gallery segments across {tiles_rewritten} tiles')
