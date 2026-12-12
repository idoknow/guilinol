"""Cut the ground that still buries a seated building's wall foot down to its base (foundation repair P1d).

Fix step for pipeline/fixes/zzzz-2b-wall-foot.json, run after the seat (zzzz-1) and the clearance (zzzz-2):

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzzz-2b-wall-foot
    uv run --locked python pipeline/wall_foot.py WORLD_DIR [--dry-run]

Why: zzzz-1-building-seat puts the door at the pavement and climbs at most `stepUp` (0.5 m) where the ground behind
rises, so on a slope the uphill wall foot stays buried (audit_buildings `sunk`: 118 buildings on the dev pack, most a
1 m bank along a quarter to a half of the wall). Lifting those buildings further would float the door above the
street; the ground is what is wrong: a real house on a slope stands in a cut.

Rule, per building part the audit measures (same skips: hidden, raised, walk-plane and landmark-covered parts):

- The wall foot is sampled every 0.5 m along every outline edge (tile-border cuts skipped), on the ground mesh the
  client draws. Where the ground is more than `cutAbove` m over the base, each vertex of that ground triangle that
  stands more than `clear` m over the base comes down to base + `clear`, if that is at most `maxCut` m down (a
  building buried deeper is a data error to look at, left as it is) and the vertex lies within `reach` m of the footprint (the cut stays at the wall, it does not dig a pit across an 8 m
  triangle).
- Where its ground triangles come within `streetReach` m of a walkable street, a vertex comes down no lower than that
  street's control level (rounded up to whole decimetres; above the base it is cut that far, not left): the worker draws a street at max(control level, ground),
  so above that level the street lies on the ground and comes down with the cut, below it the street would stand
  over the cut with an open kerb (the grading brought the ground up to the street edge there). A street whose level
  does not follow the ground (no control grid, a sunken path, within 8 m of a bridge deck, the 解放桥 bridgehead tile,
  the blended edge of a station road) keeps the ground near it at any height; a station road drawn at its own level
  whatever the ground (more than 4 m inside its width) keeps it at that level. A vertex never comes down where its
  triangles come within `landmarkReach` m of a landmark model's footprint (its edge would stand over the cut), nor on water, on a tile border (drawn from the 32 m
  edge nodes), or within the `skip` places of z-road-terrain-grade. Where two buildings ask, the lower target wins.
  Every landmark model the manifest lists must be in public/landmarks: a missing one stops the step before it writes
  (and fixes.py does not record it as baked), since the cut could not keep clear of that model.

- Only the drawn grid changes: segment 11 where the tile has one, and segment 3 with it (lowered to the cut where it
  stood higher, so the walk collider, which stands on the higher of the two, follows the cut), and the overview heights
  and underlay at the samples the cut moved (the fallback collider and the far terrain). Trees and grass follow the
  ground (Grade.write). Buildings, streets, decks and the `.grade` lift record are untouched.
- `maxCut` counts from the ground as it was before this step: two buildings sharing a vertex never take it down more
  than `maxCut` together. Planning repeats on the cut ground until a round lowers nothing (at most MAX_ROUNDS rounds;
  a pack that has not settled by then stops the step with an error, and fixes.py does not record it as baked).

params (pipeline/fixes/zzzz-2b-wall-foot.json; the defaults below apply to a missing key):

    cutAbove       0.2 m   wall-foot ground this far over the base counts as burying it
    clear          0.05 m  a cut vertex comes down to base + clear (rounded up to whole decimetres)
    maxCut         3.2 m   the deepest a vertex is cut, from the ground before this step
    reach          6.0 m   a cut vertex lies within this distance of the building footprint
    streetReach    1.5 m   a ground triangle this close to a walkable street is cut no lower than its control level
    landmarkReach  2.0 m   no cut where a ground triangle comes this close to a landmark model footprint
    edgeStep       0.5 m   spacing of the wall-foot samples along each outline edge

Idempotent: a second run finds every cut wall foot within `cutAbove` and changes nothing.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import distance_transform_edt, grey_dilation
from shapely import Point, Polygon

sys.path.insert(0, str(Path(__file__).resolve().parent))
import audit_buildings as ab  # noqa: E402
import road_terrain_grade as rtg  # noqa: E402
import tile_json  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DEFAULTS = {'landmarkReach': 2.0, 'streetReach': 1.5, 'cutAbove': 0.2, 'clear': 0.05, 'maxCut': 3.2, 'reach': 6.0, 'edgeStep': 0.5}
SIZE = rtg.SIZE
MAX_ROUNDS = 32  # planning rounds before the step gives up (the dev pack settles in two)


def wall_samples(rings, step):
    """(x, z) tile-local metres every `step` m along every outline edge, tile-border cuts skipped."""
    xs, zs = [], []
    for ring in rings:
        pts = np.asarray(ring, dtype=np.float64) / 100
        for i in range(len(pts)):
            a, c = pts[i], pts[(i + 1) % len(pts)]
            length = float(np.hypot(*(c - a)))
            if length < 1e-3 or any(a[k] == c[k] and a[k] in (0, SIZE) for k in (0, 1)):
                continue
            n = max(1, int(np.ceil(length / step)))
            t = (np.arange(n) + .5) / n
            xs.append(a[0] + (c[0] - a[0]) * t)
            zs.append(a[1] + (c[1] - a[1]) * t)
    return (np.concatenate(xs), np.concatenate(zs)) if xs else (np.zeros(0), np.zeros(0))


HELD = np.inf  # a street level that does not follow the ground: no cut near it at all
DECK_REACH = 8.0  # street-worker.ts deckCells: a street this close to a bridge deck keeps its landing level
JIEFANG_TILE = (-512, -256)  # road-divider-profiles.ts jiefangBridgeheadBaseLevel reshapes the street level there


OWN_BASE = 1e4  # m: a base far above any street; a station road drawn the same under two such bases is at its own level


def station_mask(segments):
    """Tile pixels (z, x) within the half width of a station road segment (street section 14)."""
    mask = np.zeros((SIZE, SIZE), bool)
    for ax, az, bx, bz, width in (seg[:5] for seg in segments):
        x0, x1 = max(0, math.floor(min(ax, bx) - width)), min(SIZE, math.ceil(max(ax, bx) + width) + 1)
        z0, z1 = max(0, math.floor(min(az, bz) - width)), min(SIZE, math.ceil(max(az, bz) + width) + 1)
        if x0 >= x1 or z0 >= z1:
            continue
        zz, xx = np.mgrid[z0:z1, x0:x1] + .5
        dx, dz = bx - ax, bz - az
        t = np.clip(((xx - ax) * dx + (zz - az) * dz) / (dx * dx + dz * dz or 1), 0, 1)
        mask[z0:z1, x0:x1] |= np.hypot(xx - ax - t * dx, zz - az - t * dz) < width
    return mask


def pinned_vertices(tile, streets, reach):
    """{mesh vertex id (tile-local): lowest cut target, dm} for every ground triangle within `reach` m of a walkable
    street pixel. The worker draws a street at max(control level, ground) (street-worker.ts rawBaseLevel): where the
    ground stands over the control level the street lies on it and comes down with a cut, so a vertex may come down
    to the highest control level near it; below that the street would stand over the cut ground with an open kerb (the
    grading brought the ground up to it there). A street whose level does not follow the ground (no control grid, a
    sunken path, a deck landing, the 解放桥 bridgehead, a station road that blends with the ground) pins its vertices at
    any height (HELD); a station road drawn at its own level whatever the ground pins them at that level."""
    walk = np.zeros((SIZE, SIZE), bool)
    for section in ab.PATH_SECTIONS:
        for path in (streets[section] if section < len(streets) and streets[section] else []):
            if path and len(path) >= 2 and path[0] in ab.KERB:
                walk |= ab.raster(path[1:])
    # station roads (street section 14) are drawn whether or not a kerb path lies under them: their cells count too,
    # but only where the road is drawn at its own level (below); elsewhere they follow the ground as before
    station_cells = station_mask(tile.station_segments)
    kerb = walk.copy()
    walk |= station_cells
    if not walk.any():
        return {}
    zs, xs = np.nonzero(walk)
    station = station_cells[zs, xs]
    on_kerb = kerb[zs, xs]
    no_grid = tile.ctrl is None or (tile.x, tile.z) == JIEFANG_TILE
    level = np.full(len(xs), HELD) if no_grid else np.ceil(rtg.eval_ctrl(tile.ctrl, xs + .5, zs + .5) * 10 - 1e-9)
    fixed = np.zeros(len(xs), bool)  # a sunken path or a deck landing: held whatever else lies there
    if tile.lowered is not None:
        fixed |= tile.lowered[zs, xs] >= 0
    if len(tile.decks):
        deck = np.zeros((SIZE, SIZE), bool)
        corners = np.floor(tile.decks.reshape(-1, 3)[:, [2, 0]]).astype(int)
        corners = corners[((corners >= 0) & (corners < SIZE)).all(1)]
        deck[corners[:, 0], corners[:, 1]] = True
        if deck.any():
            fixed |= distance_transform_edt(~deck)[zs, xs] < DECK_REACH
    held = fixed | no_grid
    for i in np.flatnonzero(station & ~fixed):
        # a station road drawn at its own level whatever the ground above that level (base = max(control, ground);
        # a graded carriageway is drawn at min(its level, base)) holds the ground at that level: cut no lower, and
        # the road stays where it is, also when that is below the control level or the tile has no control grid
        # (base = ground there). One drawn at the base itself (a paved segment without levels) is an ordinary
        # street; one that blends with the ground (its 4 m edge) is held where a kerb path lies under it.
        x, z = xs[i] + .5, zs[i] + .5
        road = rtg.station_height(tile.station_segments, x, z, OWN_BASE)
        own = abs(rtg.station_height(tile.station_segments, x, z, 2 * OWN_BASE) - road) < .005
        base = road if no_grid else max(level[i] / 10, road)
        if own and abs(rtg.station_height(tile.station_segments, x, z, base) - road) < .005:
            level[i] = math.ceil(road * 10 - 1e-9)
            held[i] = False
        elif abs(road - OWN_BASE) < .005:
            # drawn at the base itself (a paved segment without levels): an ordinary street, the control rule holds
            if on_kerb[i]:
                held[i] = no_grid
            else:
                level[i], held[i] = -np.inf, False
        elif on_kerb[i]:
            held[i] = True
        else:
            level[i] = -np.inf  # a station cell without a kerb path that follows the ground: no constraint
            held[i] = False
    level[held] = HELD
    field = np.full((SIZE, SIZE), -np.inf)
    field[zs, xs] = level
    k = math.ceil(reach)
    yy, xx = np.mgrid[-k:k + 1, -k:k + 1]
    field = grey_dilation(field, footprint=(xx ** 2 + yy ** 2) <= reach * reach, mode='constant', cval=-np.inf)
    zs, xs = np.nonzero(np.isfinite(field) | (field == HELD))
    ids, _ = rtg.triangles_at(tile.step, xs + .5, zs + .5)
    floor = np.full((SIZE // tile.step + 1) ** 2, -np.inf)
    np.maximum.at(floor, ids, np.repeat(field[zs, xs], 3).reshape(-1, 3))
    return {int(v): float(floor[v]) for v in np.flatnonzero(floor > -np.inf)}


def near_landmark(x, z, reach):
    """A landmark model's footprint (audit_buildings coverage, world metres) within `reach` m of (x, z)."""
    if ab.LANDMARKS is None or not len(ab.LANDMARKS.geometries):
        return False
    point = Point(x, z)
    return any(ab.LANDMARKS.geometries[i].distance(point) <= reach for i in ab.LANDMARKS.query(point.buffer(reach)))


def missing_landmarks(manifest, directory):
    """Model files the manifest lists that `directory` lacks: without them the cut cannot keep clear of those models."""
    return [entry['file'] for entry in manifest.get('landmarks') or []
            if not (directory / entry['file'].removeprefix('landmarks/')).is_file()]


def plan(world, p, grade, entries, origin):
    """{global sample: target dm} for every vertex a buried wall foot pulls down, and per-part counts. `origin` is
    the flat ground grid before the step: `maxCut` is measured from it, not from an earlier round's cut."""
    flat_g = grade.g.reshape(-1)
    free = (grade.dry & ~grade.frozen).reshape(-1)
    want, parts = {}, 0
    for entry in entries:
        tile = grade.tiles.get((entry['x'], entry['z']))
        if tile is None:
            continue
        sections = tile_json.read(tile.path)[3]
        hidden = set(entry.get('hiddenParts', []))
        streets = sections[1]
        pinned = None
        gidx, gw = grade.mesh(tile)
        for n, part in enumerate(sections[0]):
            base, _, rings = part[:3]
            if n in hidden or (len(part) > 9 and part[9]) or (len(part) > 10 and part[10]) or not rings or len(rings[0]) < 3:
                continue
            if ab.covered_by_landmark(rings, entry):
                continue
            fx, fz = wall_samples(rings, p['edgeStep'])
            if not len(fx):
                continue
            ids, bary = rtg.triangles_at(tile.step, np.clip(fx, 0, SIZE - 1e-3), np.clip(fz, 0, SIZE - 1e-3))
            over = grade.render(gidx, gw, ids, bary, grade.g) - base / 10
            buried = over > p['cutAbove']
            if not buried.any():
                continue
            if pinned is None:
                pinned = pinned_vertices(tile, streets, p['streetReach'])
            outline = np.asarray(rings[0], dtype=np.float64) / 100
            lo, hi = outline.min(0) - p['reach'], outline.max(0) + p['reach']  # broad phase; footprint distance below
            footprint = Polygon(outline)
            target = base + math.ceil(p['clear'] * 10 - 1e-9)  # whole decimetres: 0.05 m is 1 dm over the base
            asked = False
            for vertex in np.unique(ids[buried]):
                a = int(gidx[vertex][0])
                # a street lies on this ground: it comes down with the cut only to its control level
                to = max(target, pinned.get(int(vertex), -np.inf))
                if flat_g[a] <= to or origin[a] - to > round(p['maxCut'] * 10):
                    continue  # deeper than maxCut: a building sunk that far is a data error to look at, not a cut
                if not cuttable(p, tile, gidx, int(vertex), pinned, free, (lo, hi, footprint)):
                    continue
                want[a] = min(want.get(a, int(to)), int(to))
                asked = True
            parts += asked
    return want, parts


def cuttable(p, tile, gidx, vertex, pinned, free, near):
    """Whether mesh vertex `vertex` of `tile` may come down at all (plan's rules that do not depend on the base):
    a grid sample of its own (not an edge node), off the tile border, not by a street that does not follow the ground
    (the street's control level, a lower bound on the target, is plan()'s and Reach.relief's), dry and not frozen, within
    `reach` m of the footprint (`near`: box low, box high, footprint) and clear of landmark models."""
    a, b = gidx[vertex]
    stride = SIZE // tile.step + 1
    line, column = divmod(vertex, stride)
    vx, vz = column * tile.step, line * tile.step
    lo, hi, footprint = near
    if (a != b or pinned.get(vertex, -np.inf) == HELD or not free[a] or line in (0, stride - 1) or column in (0, stride - 1)
            or not (lo[0] <= vx <= hi[0] and lo[1] <= vz <= hi[1])):
        return False
    if footprint.distance(Point(vx, vz)) > p['reach']:
        return False  # inside the box but past a corner of a turned footprint
    # a landmark model meets the ground there; its edge would stand over the cut
    return not near_landmark(tile.x + vx, tile.z + vz, p['landmarkReach'] + tile.step * math.sqrt(2))


class Reach:
    """What this step will cut under a building's wall foot, for zzzz-1-building-seat to seat by (building_seat
    target_shift): plan()'s vertex rules on the ground as it stands before the seat. The clearance step between the
    two does not change the ground; it only trims outlines, so the cut it plans for can be a little off there."""

    def __init__(self, world, params=None):
        from fixes import load
        self.p = {**DEFAULTS, **((load('zzzz-2b-wall-foot').get('params') or {}) if params is None else params)}
        self.grade = rtg.Grade(world, load('z-road-terrain-grade').get('params') or {}, restore=True)
        ab.init_landmarks(ab.landmark_coverage(Path(world), ROOT / 'public/landmarks'))
        self.free = (self.grade.dry & ~self.grade.frozen).reshape(-1)
        self.flat = self.grade.g.reshape(-1)
        self.sections, self.pinned = {}, {}

    def part(self, entry, n):
        """Under part `n` of the tile `entry`, per wall-foot sample in the audit's order: (grid sample ids (k, 3),
        weights (k, 3), ground dm (k, 3) where the vertex may be cut and -32768 where not, the lowest target dm
        (k, 3) a street on that ground allows, -inf where none), or None."""
        key = (entry['x'], entry['z'])
        tile = self.grade.tiles.get(key)
        if tile is None:
            return None
        if key not in self.sections:
            self.sections[key] = tile_json.read(tile.path)[3]
        sections = self.sections[key]
        part = sections[0][n]
        rings = part[2]
        fx, fz = wall_samples(rings, self.p['edgeStep'])
        if not len(fx):
            return None
        if key not in self.pinned:
            self.pinned[key] = pinned_vertices(tile, sections[1], self.p['streetReach'])
        gidx, _ = self.grade.mesh(tile)
        ids, bary = rtg.triangles_at(tile.step, np.clip(fx, 0, SIZE - 1e-3), np.clip(fz, 0, SIZE - 1e-3))
        outline = np.asarray(rings[0], dtype=np.float64) / 100
        near = (outline.min(0) - self.p['reach'], outline.max(0) + self.p['reach'], Polygon(outline))
        ok = {int(v): cuttable(self.p, tile, gidx, int(v), self.pinned[key], self.free, near) for v in np.unique(ids)}
        grid = gidx[ids][..., 0]
        g = np.where(np.vectorize(ok.get)(ids), self.flat[grid], rtg.DRY)
        pins = self.pinned[key]
        floor = np.vectorize(lambda v: pins.get(int(v), -np.inf), otypes=[np.float64])(ids)
        return grid, bary, g, floor

    def relief(self, cuts, fg, base, dm):
        """Metres the cut takes off the ground at each wall-foot sample (`fg`, m over `base` dm, the `part` results
        `cuts` stacked in the same order) once the building is moved by `dm` decimetres: plan()'s rule for one
        building - every cuttable vertex of a buried sample's triangle comes down to the new base + `clear`, unless
        that is more than `maxCut` down; beside a street lying on that ground only down to its control level."""
        grid, bary, g, floor = cuts
        target = np.maximum(base + dm + math.ceil(self.p['clear'] * 10 - 1e-9), floor)
        can = (g > target) & (g - target <= round(self.p['maxCut'] * 10))
        buried = fg - dm / 10 > self.p['cutAbove']
        hit = np.isin(grid, np.unique(grid[buried[:, None] & can])) & can
        return (bary * np.where(hit, g - target, 0)).sum(1) / 10


def run(world, params=None, dry_run=False):
    from fixes import load
    p = {**DEFAULTS, **(params or {})}
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    grade = rtg.Grade(world, load('z-road-terrain-grade').get('params') or {}, restore=True)
    if grade.restored:
        raise SystemExit('zzzz-2b-wall-foot: tiles still graded under the 8 m rule; run zzz-regrade first')
    models = ROOT / 'public/landmarks'
    missing = missing_landmarks(manifest, models)
    if missing:
        raise SystemExit(f'zzzz-2b-wall-foot: {len(missing)} landmark models the pack lists are missing from {models} '
                         f'(first {missing[0]}); the cut would not keep clear of them, nothing written')
    ab.init_landmarks(ab.landmark_coverage(world, models))
    flat = grade.g.reshape(-1)
    before = flat.copy()
    parts = 0
    # plan again on the cut ground until a round lowers nothing, so a second run finds nothing either
    for _ in range(MAX_ROUNDS):
        want, asked = plan(world, p, grade, manifest['chunks'], before)
        parts = max(parts, asked)
        lower = {i: t for i, t in want.items() if t < flat[i]}
        if not lower:
            break
        for i, t in lower.items():
            flat[i] = t
    else:
        raise SystemExit(f'zzzz-2b-wall-foot: the cuts did not settle in {MAX_ROUNDS} rounds; nothing written')
    cut = (before - flat)[flat < before]
    stats = {'parts': parts, 'cut': int(len(cut)), 'maxCutDm': int(cut.max()) if len(cut) else 0, 'tiles': 0}
    if len(cut) and not dry_run:
        grade.lower_terrain = True
        written = grade.write()
        stats.update(tiles=written['tiles'], trees=written['trees'], grass=written['grass'])
    return stats


def apply(world, fix):
    s = run(Path(world), fix.get('params'))
    if not s['cut']:
        return 'no wall foot buried, nothing to do'
    return (f"{s['cut']} ground samples cut (max {s['maxCutDm'] / 10} m) at {s['parts']} building parts, "
            f"{s['tiles']} tiles rewritten, {s.get('trees', 0)} trees and {s.get('grass', 0)} grass tufts moved")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    fix = json.loads((Path(__file__).parent / 'fixes/zzzz-2b-wall-foot.json').read_text(encoding='utf-8'))
    if args.dry_run:
        print(run(args.world, fix.get('params'), dry_run=True))
    else:
        print(apply(args.world, fix))


if __name__ == '__main__':
    main()
