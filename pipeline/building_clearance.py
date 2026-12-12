"""Cut packed buildings back off the final carriageways and sidewalks (docs/foundation-repair.md P1b).

Fix step for pipeline/fixes/zzzz-2-building-clearance.json, after zzzz-1-building-seat:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzzz-2-building-clearance
    uv run --locked python pipeline/building_clearance.py WORLD_DIR [--dry-run]   # standalone, no marker

Building outlines were clipped once, against the streets of the full bake; twenty-odd street fixes have added
paving since (junction mouths, filled holes, corners, ramps) and the frozen core comes from an older archive, so a
few hundred buildings stand on a carriageway or a sidewalk. The streets are the newer and more deliberate data, so
the building gives way:

- Overlap is measured as in pipeline/audit_buildings.py: the street paths of sections 0, 20, 21, 25 and 26 of each
  tile, kind 0 (carriageway) and kind 1 (sidewalk). A part is handled when it covers at least `roadMin` m2 of
  carriageway or `sidewalkMin` m2 of sidewalk, the street there runs within `levelReach` m of its base (a viaduct
  over a building or a tunnel under it is not a conflict), and it is not raised, a walk plane, hidden, or one of
  the parts the client draws by hand.
- Its outline loses the carriageway grown by `roadBuffer` m and the sidewalk grown by `sidewalkBuffer` m. The
  largest remaining piece is kept when it holds at least `keepShare` of the area and `minKeep` m2; otherwise the
  part is hidden (manifest chunk `hiddenParts`, the legacy-hidden mechanism: no part is removed, so every index
  that city-upgrade overrides, colliders and foundations are keyed by stays).
- A kept part is meshed again with pipeline/features.building_mesh (roof cap and walls, same quantisation) and
  spliced into segments 5-7 in place of its old vertices and triangles; its collision entry gets the new rings and,
  for a pitched roof, the new outline's minimum rotated rectangle (index 7) and shape flag (index 8), as features.py
  derives them.
- A part whose outline reaches over water or onto the bank slope down to the bed (ground along it, sampled every
  `waterStep` m, under the water surface) has its walls continued down into the water by the client
  (web/src/buildings.ts hangingFoundations: to 0.3 m under the lowest ground along the outline). It loses the reach of
  the water: the ground triangles
  that touch a wet grid sample (water above the ground), i.e. a square of one grid step around each. It is then kept or
  hidden by the same `keepShare` / `minKeep` rule. Otherwise it is drawn as a tower standing in the river.
- City-upgrade props (repository shards) that hung on a wall that is gone, or on a hidden part, are dropped in the
  pack's seat tables (`drop`, see web/src/city-upgrade/seat.ts) unless another visible wall still carries them.

The step is re-entrant: the manifest's `buildingClearance` field (parts changed) marks a pack as done.
"""
import argparse
import gzip
import json
import struct
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.ndimage import label
from shapely import Point, Polygon, STRtree, unary_union
from shapely.geometry.polygon import orient
from shapely.validation import make_valid

sys.path.insert(0, str(Path(__file__).resolve().parent))
import audit_buildings as ab
import building_seat as bs
import features
import road_terrain_grade as rtg

ROOT = Path(__file__).resolve().parents[1]
SIZE = 256
DEFAULTS = {'roadMin': 2.0, 'sidewalkMin': 4.0, 'roadBuffer': 0.2, 'sidewalkBuffer': 0.0, 'keepShare': 0.4,
            'minKeep': 12.0, 'levelReach': 3.0, 'propGone': 0.6, 'propReach': 1.0, 'waterStep': 1.0}
PROP_Y = bs.PROP_Y


def street_paths(streets):
    """{kind: [(polygon, sunken) per path]} of the carriageway (0) and sidewalk (1) paths, in tile metres. Kept per
    path: a sunken path and a level one of the same kind are judged on their own heights (cut_for_kind). `sunken` is
    the grader's rule (road_terrain_grade Tile._street_mask): section 0 paths from index streets[11][0] on."""
    lower = streets[11] if len(streets) > 11 and streets[11] else None
    out = defaultdict(list)
    for section in ab.PATH_SECTIONS:
        for number, path in enumerate(streets[section] if section < len(streets) and streets[section] else []):
            if not path or path[0] not in (0, 1) or len(path) < 2 or len(path[1]) < 3:
                continue
            rings = [[(x / 100, z / 100) for x, z in ring] for ring in path[1:] if len(ring) >= 3]
            poly = make_valid(Polygon(rings[0], rings[1:]))
            if not poly.is_empty:
                out[path[0]].append((poly, bool(section == 0 and lower and number >= lower[0])))
    return dict(out)


def cut_for_kind(poly, paths, minimum, grow, reach, base, level_of):
    """What of one street kind to cut out of a building footprint: None when the kind covers less than `minimum` m2 of
    it; otherwise the paths (buffered by `grow`) whose own street top under the building lies within `reach` m of
    the base (level_of(overlap, sunken) -> m or None), and how many overlapping paths were left as viaducts or sunken
    roads. `paths` is [(polygon, sunken)] (street_paths)."""
    pieces = [(path, sunken, poly.intersection(path)) for path, sunken in paths]
    pieces = [piece for piece in pieces if piece[2].area > 0]
    if not pieces or unary_union([overlap for *_, overlap in pieces]).area < minimum:
        return None, 0
    keep = []
    for path, sunken, overlap in pieces:
        level = level_of(overlap, sunken)
        if level is None or abs(level - base) <= reach:
            keep.append(path.buffer(grow) if grow else path)
    return keep, len(pieces) - len(keep)


def part_polygon(rings):
    return make_valid(Polygon([(x / 100, z / 100) for x, z in rings[0]],
                              [[(x / 100, z / 100) for x, z in ring] for ring in rings[1:] if len(ring) >= 3]))


def cm_rings(polygon):
    """Outline and holes as int cm rings (no closing point, no repeated points), counter-clockwise outer."""
    polygon = orient(polygon, sign=1)
    out = []
    for ring in [polygon.exterior, *polygon.interiors]:
        pts = np.rint(np.asarray(ring.coords)[:-1] * 100).astype(int).tolist()
        clean = [p for i, p in enumerate(pts) if p != pts[i - 1]] if len(pts) > 1 else pts
        if len(clean) >= 3:
            out.append(clean)
    return out


def largest_piece(geometry):
    pieces = [g for g in getattr(geometry, 'geoms', [geometry]) if g.geom_type == 'Polygon' and not g.is_empty]
    return max(pieces, key=lambda g: g.area) if pieces else None


def street_level_near(tile, mask_poly, base, sunken=None, kind=0):
    """Median street top (m) under a polygon, or None, as the street worker draws it: baseLevel = max(control level,
    ground on the rendered mesh), blended towards a station road's level across its 4 m band, plus the path offset
    (Tile.path_offset: eased toward curb cuts); a sunken path at its lowered height (lowerHeight) plus the offset.
    The pixel centres the polygon covers are sampled (a polygon too thin to hold one at a point inside it).
    sunken=True/False: the path the polygon lies on is / is not a sunken one; None: read that, and the sunken path's
    kind, from the tile's lowered mask."""
    if mask_poly.is_empty or not tile.ctrl:
        return None
    minx, minz, maxx, maxz = mask_poly.bounds
    gx, gz = np.meshgrid(np.arange(np.floor(minx) + .5, maxx, 1.0), np.arange(np.floor(minz) + .5, maxz, 1.0))
    gx, gz = gx.ravel(), gz.ravel()
    inside = np.fromiter((mask_poly.covers(Point(x, z)) for x, z in zip(gx, gz)), bool, len(gx))
    if inside.any():
        px, pz = gx[inside], gz[inside]
    else:
        point = mask_poly.representative_point()
        px, pz = np.array([point.x]), np.array([point.y])
    out = np.empty(len(px))
    grounds = tile.ground_at(px, pz)  # on the rendered mesh, as the worker reads it
    for n in range(len(px)):
        col, row = min(int(px[n]), rtg.SIZE - 1), min(int(pz[n]), rtg.SIZE - 1)
        ground = float(grounds[n])
        drawn = tile.drawn_base(float(px[n]), float(pz[n]), float(ground))  # street-worker.ts rawBaseLevel
        lowered_kind = kind if sunken else -1 if sunken is False or tile.lowered is None else tile.lowered[row, col]
        if lowered_kind >= 0 and tile.lower is not None:
            out[n] = rtg.lower_height(px[n], pz[n], drawn, ground, tile.lower) + tile.path_offset(px[n], pz[n], lowered_kind)
        else:
            out[n] = drawn + tile.path_offset(px[n], pz[n], kind)
    return float(np.median(out))


class ClearTile(bs.PackTile):
    def indices(self):
        return np.frombuffer(self.data, '<u4', self.I, 24 + 2 * rtg.FIELD + 9 * self.V).copy()

    def rebuild_parts(self, rings_by_part):
        """The tile's gzip bytes with parts {index: new cm rings} meshed again; every other byte stays."""
        positions, normals, indices = self.positions(), self.normals().copy(), self.indices()
        ranges = bs.vertex_ranges(self.parts, positions, normals)
        # Splice from the last part back, so earlier ranges stay valid.
        for index in sorted(rings_by_part, reverse=True):
            start, end = ranges[index]
            part = self.parts[index]
            rings = rings_by_part[index]
            poly = Polygon([(x / 100, z / 100) for x, z in rings[0]], [[(x / 100, z / 100) for x, z in r] for r in rings[1:]])
            center = poly.representative_point()
            pos, nor, idx, coll = features.building_mesh(
                [(poly, (part[0] / 10, part[1] / 10, part[3], part[4], part[5], center, [], part[8] if len(part) > 8 else 0))],
                np.zeros(2))
            pos = np.frombuffer(pos, '<i2').reshape(-1, 3)
            nor = np.frombuffer(nor, 'i1').reshape(-1, 3)
            idx = np.frombuffer(idx, '<u4').astype(np.int64)
            uses = (indices >= start) & (indices < end)
            tri = uses.reshape(-1, 3).any(1)
            rows = np.flatnonzero(tri)
            if not len(rows) or rows[-1] - rows[0] + 1 != len(rows) or not uses.reshape(-1, 3)[rows].all():
                raise ValueError(f'{self.path.name}: triangles of part {index} are not one block')
            delta = len(pos) - (end - start)
            flat = indices.astype(np.int64)
            flat[flat >= end] += delta
            head, tail = flat[:rows[0] * 3], flat[(rows[-1] + 1) * 3:]
            indices = np.concatenate([head, idx + start, tail]).astype('<u4')
            positions = np.concatenate([positions[:start], pos, positions[end:]])
            normals = np.concatenate([normals[:start], nor, normals[end:]])
            part[2] = coll[0][2]
            anchor = part[6]
            if anchor and not poly.covers(Point(anchor[0] / 100, anchor[1] / 100)):
                anchor = part[6] = [round(center.x * 100), round(center.y * 100)]
            # Pitched roofs (kinds 1, 2) span the outline's minimum rotated rectangle, relative to the anchor.
            if anchor and part[7]:
                rect = poly.minimum_rotated_rectangle
                part[7] = [[round(x * 100 - anchor[0]), round(z * 100 - anchor[1])] for x, z in list(rect.exterior.coords)[:4]]
                part[8] = int(poly.area / rect.area < .78)
        body = json.dumps(self.collision, separators=(',', ':')).encode()
        at = 24 + 2 * rtg.FIELD
        V, I = len(positions), len(indices)
        data = (self.data[:4] + struct.pack('<4I', V, I, len(body), struct.unpack_from('<I', self.data, 16)[0])
                + self.data[20:at] + positions.astype('<i2').tobytes() + normals.astype('i1').tobytes()
                + indices.astype('<u4').tobytes() + body + self.data[self.start + self.C:])
        return gzip.compress(data, compresslevel=5, mtime=0)


class Water:
    """The tile's wet grid samples, grouped into connected bodies, and its drawn ground, for the walls-under-water
    test."""

    def __init__(self, grade):
        self.grade = grade
        level = grade.water.astype(np.float64) / 10
        self.wet = grade.wet & (level > grade.drawn / 10)
        self.level = np.where(self.wet, level, -np.inf)
        self.body, _ = label(self.wet, structure=np.ones((3, 3), bool))
        if self.wet.any():
            idx, w = rtg.lattice(grade)
            self.verts = ((grade.drawn.astype(np.float64).reshape(-1) / 10)[idx] * w).sum(1)

    def ground(self, px, pz):
        ids, bary = rtg.triangles_at(self.grade.step, np.clip(px, 0, SIZE - 1e-3), np.clip(pz, 0, SIZE - 1e-3))
        return (self.verts[ids] * bary).sum(1)

    def hexagon(self, r, c):
        """The ground triangles that touch wet sample (r, c): the six around it in the client's split."""
        g, h = rtg.GRID, self.grade.step
        x, z = c * g, r * g
        return Polygon([(x + h, z), (x + h, z - h), (x, z - h), (x - h, z), (x - h, z + h), (x, z + h)])

    def reach(self, poly, step):
        """The wet reach to cut out of a footprint whose continued walls end under the water, or None.

        Each water body near the footprint is judged on its own: its zone is the ground triangles touching its wet
        samples, and it is cut out when the footprint's outline (every ring) dips below the water where it crosses the
        zone: an outline point inside a triangle with a wet vertex of the body is compared with the highest water level
        among those vertices, not with the body's level elsewhere (a river falls along its course)."""
        if not self.wet.any():
            return None
        x0, z0, x1, z1 = poly.bounds
        g, h = rtg.GRID, self.grade.step
        pad = int(np.ceil(h / g))
        r0, r1 = max(0, int(z0 // g) - pad), min(rtg.CELLS - 1, int(z1 // g) + pad + 1)
        c0, c1 = max(0, int(x0 // g) - pad), min(rtg.CELLS - 1, int(x1 // g) + pad + 1)
        window = self.body[r0:r1 + 1, c0:c1 + 1]
        bodies = [b for b in np.unique(window) if b]
        if not bodies:
            return None
        polys = getattr(poly, 'geoms', [poly])
        rings = [ring for part in polys if part.geom_type == 'Polygon' for ring in (part.exterior, *part.interiors)]
        pts = np.concatenate([np.array([ring.interpolate(d).coords[0] for d in
                                        np.linspace(0, ring.length, max(2, int(np.ceil(ring.length / step)) + 1))])
                              for ring in rings])
        # the grid samples at the vertices of each outline point's ground triangle (wet tiles draw a 4 m mesh, one vertex
        # per sample)
        px, pz = np.clip(pts[:, 0], 0, SIZE - 1e-3), np.clip(pts[:, 1], 0, SIZE - 1e-3)
        ids, _ = rtg.triangles_at(h, px, pz)
        vr, vc = np.divmod(ids, SIZE // h + 1)
        vr, vc = np.minimum(vr * h // g, rtg.CELLS - 1), np.minimum(vc * h // g, rtg.CELLS - 1)
        ground = self.ground(px, pz)
        cut = []
        for b in bodies:
            mine = self.body[vr, vc] == b
            near = mine.any(axis=1)
            if not near.any():
                continue
            local = np.where(mine, self.level[vr, vc], -np.inf).max(axis=1)
            if not (ground[near] < local[near]).any():
                continue
            rows, cols = np.nonzero(window == b)
            zone = unary_union([self.hexagon(r, c) for r, c in zip(rows + r0, cols + c0)])
            if poly.intersects(zone):
                cut.append(zone)
        return unary_union(cut) if cut else None


def plan_tile(world, entry, hidden, p):
    tile = ClearTile(world, entry)
    streets = street_paths(tile.collision[1])
    grade = rtg.Tile(world, entry)
    water = Water(grade)
    if not streets and not water.wet.any():
        return tile, {}, set(), {}
    trims, hide, report = {}, set(), defaultdict(int)
    for n, part in enumerate(tile.parts):
        base, rings = part[0], part[2]
        raised = len(part) > 9 and part[9]
        walk = len(part) > 10 and part[10]
        if n in hidden or raised or walk or not rings or len(rings[0]) < 3:
            continue
        if (entry['x'], entry['z'], part[5]) in bs.SPECIAL:
            continue
        poly = part_polygon(rings)
        if poly.is_empty or poly.area < 1:
            continue
        cut = []
        for kind, minimum, grow in ((0, p['roadMin'], p['roadBuffer']), (1, p['sidewalkMin'], p['sidewalkBuffer'])):
            if kind not in streets:
                continue
            keep, skipped = cut_for_kind(poly, streets[kind], minimum, grow, p['levelReach'], base / 10,
                                         lambda overlap, sunken: street_level_near(grade, overlap, base / 10,
                                                                                   sunken, kind))
            report['skippedLevel'] += skipped
            cut.extend(keep or [])
        wet = water.reach(poly, p['waterStep'])
        if wet is not None:
            cut.append(wet)
            report['water'] += 1
        if not cut:
            continue
        rest = largest_piece(make_valid(poly.difference(unary_union(cut))))
        if rest is None or rest.area < max(p['minKeep'], p['keepShare'] * poly.area):
            hide.add(n)
            report['hidden'] += 1
            continue
        new = cm_rings(rest)
        if not new:
            hide.add(n)
            report['hidden'] += 1
            continue
        trims[n] = new
        report['trimmed'] += 1
        report['areaRemoved'] += poly.area - rest.area
    return tile, trims, hide, dict(report)


def outline_lines(rings, entry):
    from shapely import LineString
    return [LineString([(entry['x'] + x / 100, entry['z'] + z / 100) for x, z in ring + ring[:1]]) for ring in rings]


def prop_point(list_name, item):
    if list_name == 'eaves':
        return (item[0] + item[2]) / 2, (item[1] + item[3]) / 2
    return item[0], item[2]


def drop_props(changes, visible, directory, p):
    """{shard stem: {list: [[index, y cm], ...]}} for props left without a wall."""
    old_lines, keep_lines = [], []
    for entry, before, after in changes:
        old_lines.extend(outline_lines(before, entry))
        if after:
            keep_lines.extend(outline_lines(after, entry))
    keep_lines.extend(visible)
    if not old_lines:
        return {}
    old_tree, keep_tree = STRtree(old_lines), STRtree(keep_lines)
    out = {}
    for path in sorted((directory / 'shards').glob('*.json')):
        shard = json.loads(path.read_text(encoding='utf-8'))
        table = defaultdict(list)
        for list_name, yi in PROP_Y.items():
            for k, item in enumerate(shard.get(list_name) or []):
                point = Point(*prop_point(list_name, item))
                near_old = old_tree.query(point, predicate='dwithin', distance=p['propReach'])
                if not len(near_old):
                    continue
                if len(keep_tree.query(point, predicate='dwithin', distance=p['propGone'])):
                    continue
                table[list_name].append([k, round(item[yi] * 100)])
        if table:
            out[path.stem.replace('_', ',', 1)] = dict(table)
    return out


def merge_drops(world, record, drops):
    """Add drop rows to the pack's seat tables; returns the updated seat record."""
    record = record or {'dir': 'seat', 'shards': [], 'buildings': 0}
    listed = set(record['shards'])
    directory = world / record['dir']
    directory.mkdir(exist_ok=True)
    for key, lists in sorted(drops.items()):
        file = directory / f"{key.replace(',', '_', 1)}.json"
        table = json.loads(file.read_text(encoding='utf-8')) if file.exists() else {'v': 1}
        drop = table.setdefault('drop', {})
        for list_name, rows in lists.items():
            have = {row[0] for row in drop.get(list_name, [])}
            drop[list_name] = sorted(drop.get(list_name, []) + [row for row in rows if row[0] not in have])
        file.write_text(json.dumps(table, separators=(',', ':')) + '\n', encoding='utf-8', newline='')
        listed.add(key)
    record['shards'] = sorted(listed)
    return record


def top_level_key(text, name):
    """Offset of `"name":` as a key of the manifest's top-level object, or -1 (names like "clearance" recur inside)."""
    depth, i, key = 0, 0, f'"{name}":'
    in_string = False
    while i < len(text):
        c = text[i]
        if in_string:
            if c == '\\':
                i += 1
            elif c == '"':
                in_string = False
        elif c == '"':
            if depth == 1 and text.startswith(key, i):
                return i
            in_string = True
        elif c in '{[':
            depth += 1
        elif c in '}]':
            depth -= 1
        i += 1
    return -1


def set_manifest_field(text, name, value):
    """Replace or append a top-level `"name":value` field in the compact manifest text, every other byte kept."""
    field = f'"{name}":' + json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    at = top_level_key(text, name)
    if at < 0:
        body = text.rstrip()
        return body[:-1].rstrip() + ',' + field + '}' + text[len(body):]
    end = at + len(name) + 3
    if text[end] in '{[':
        depth = 0
        for i in range(end, len(text)):
            depth += {'{': 1, '[': 1, '}': -1, ']': -1}.get(text[i], 0)
            if depth == 0:
                end = i + 1
                break
    else:
        while text[end] not in ',}':
            end += 1
    return text[:at] + field + text[end:]


def add_hidden(text, manifest, hidden):
    for chunk in manifest['chunks']:
        parts = hidden.get(chunk['file'])
        if not parts:
            continue
        old_parts = chunk.get('hiddenParts')
        merged = sorted(set(old_parts or []) | parts)
        head = f'"file":"{chunk["file"]}","bytes":{chunk["bytes"]}'
        if text.count(head) != 1:
            raise ValueError(f'Cannot locate {chunk["file"]} in the manifest')
        if old_parts is not None:
            old = head + ',"hiddenParts":' + json.dumps(old_parts, separators=(',', ':'))
            text = text.replace(old, head + ',"hiddenParts":' + json.dumps(merged, separators=(',', ':')))
        else:
            text = text.replace(head, head + ',"hiddenParts":' + json.dumps(merged, separators=(',', ':')))
    return text


def run(world, params=None, dry_run=False, city_upgrade=None):
    world = Path(world)
    p = {**DEFAULTS, **(params or {})}
    city_upgrade = Path(city_upgrade or ROOT / 'public' / 'city-upgrade')
    text = (world / 'manifest.json').read_text(encoding='utf-8')
    manifest = json.loads(text)
    if 'buildingClearance' in manifest:
        return 'already cleared'
    if 'legacy-hidden' not in manifest.get('bakedFixes', []):
        raise ValueError('hiddenParts needs the legacy-hidden fix baked first')
    planned, totals, changes, visible = [], defaultdict(float), [], []
    for entry in manifest['chunks']:
        hidden = set(entry.get('hiddenParts', []))
        tile, trims, hide, report = plan_tile(world, entry, hidden, p)
        for key, value in report.items():
            totals[key] += value
        for n, part in enumerate(tile.parts):
            if n in hidden or n in hide:
                continue
            rings = trims.get(n, part[2])
            if n not in trims and rings and len(rings[0]) >= 3:
                visible.extend(outline_lines(rings, entry))
        if trims or hide:
            planned.append((entry, tile, trims, hide))
            for n in sorted(set(trims) | hide):
                changes.append((entry, tile.parts[n][2], trims.get(n)))
    summary = (f"{int(totals['trimmed'])} parts trimmed ({totals['areaRemoved']:.0f} m2), {int(totals['hidden'])} hidden, "
               f"{int(totals['skippedLevel'])} overlaps over or under the street skipped, {int(totals['water'])} parts cut back "
               f"from water, in {len(planned)} tiles")
    if dry_run:
        return summary
    blobs = {entry['file']: tile.rebuild_parts(trims) for entry, tile, trims, hide in planned if trims}
    drops = drop_props(changes, visible, city_upgrade, p) if city_upgrade.is_dir() else {}
    for name, blob in blobs.items():
        (world / name).write_bytes(blob)
    sizes = {name: len(blob) for name, blob in blobs.items()}
    for chunk in manifest['chunks']:
        if chunk['file'] in sizes:
            old = f'"file":"{chunk["file"]}","bytes":{chunk["bytes"]}'
            if text.count(old) != 1:
                raise ValueError(f'Cannot locate {chunk["file"]} in the manifest')
            text = text.replace(old, f'"file":"{chunk["file"]}","bytes":{sizes[chunk["file"]]}')
            chunk['bytes'] = sizes[chunk['file']]
    text = add_hidden(text, manifest, {entry['file']: hide for entry, tile, trims, hide in planned if hide})
    if drops:
        text = set_manifest_field(text, 'seat', merge_drops(world, manifest.get('seat'), drops))
    text = set_manifest_field(text, 'buildingClearance', int(totals['trimmed'] + totals['hidden']))
    (world / 'manifest.json').write_text(text, encoding='utf-8', newline='')
    props = sum(len(rows) for lists in drops.values() for rows in lists.values())
    return f'{summary}; {props} city-upgrade props dropped'


def apply(world, fix):
    """Fix step for fixes/zzzz-2-building-clearance.json (see pipeline/fixes.py)."""
    return run(world, fix.get('params'))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('world')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--city-upgrade')
    args = parser.parse_args()
    print(run(args.world, dry_run=args.dry_run, city_upgrade=args.city_upgrade))


if __name__ == '__main__':
    main()
