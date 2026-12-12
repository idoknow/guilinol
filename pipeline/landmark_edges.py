"""Grade the bare ground beside landmark paving edges to meet the paving (foundation repair P5-L).

Fix step for pipeline/fixes/zzz-x-landmark-edges.json, run after every step that changes the ground, the streets or
the decks (it sorts after zzz-water-quays) and before the building steps (zzzz-*), which seat the buildings on the
ground it leaves:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzz-x-landmark-edges
    uv run --locked python pipeline/landmark_edges.py WORLD_DIR [--dry-run]

Why: a landmark model (school grounds, plazas, bridge ends, station forecourts) is laid over the world ground at the
height its generator chose; the ground around it is whatever the terrain and the grading left. The connectivity audit's
L class measures the paving edge against the world surface 1 m off it: on the development pack 434 runs, most a
0.4-0.7 m step, 357 of them with bare ground (no street, deck, water or building) outside the edge. Nothing stands
there to close the step; the ground is what is wrong.

Rule:

- The edge samples come from the audit itself (`scripts/audit-connectivity.mjs --paving`, the same paving and edge
  test as L): per landmark paving edge, the paving cell (x, z, paving height) and the world point 1 m off it, kept only
  where the world surface there is bare ground and no vertical face (plinth, kerb, skirt) closes the step. Only tiles
  within a landmark's bounding sphere are sampled.
- Per tile, the ground mesh vertices the samples' triangles use solve a least-squares problem: the drawn ground
  at each outside point equals the paving height (an edge stepping more than `maxStep` m is left: that is a model
  placed wrong, not ground to move), and at the paving cell itself the ground stays at least `below` m under the paving
  (it must not poke through); every moved vertex also stays near the mean of its four mesh neighbours (`smooth`).
  Inside points the first solve leaves above that bound join as equations, up to `rounds` times. No vertex moves more
  than `maxStep` m.
- A vertex moves only if it is a grid sample of its own (not an interpolated edge node), off the tile border, dry and
  not in a `skip` place of z-road-terrain-grade, and its triangles stay `streetReach` m clear of every walkable street
  (a street is drawn at max(control level, ground): moving the ground under it would move the street), and it is
  `deckReach` m from every bridge deck vertex (zzz-settle-deck-ends landed the deck ends on this ground).
- Only the drawn grid changes (segment 11 with segment 3 where it stood higher, the overview heights, trees and grass:
  Grade.write with `lower_terrain`). The raise is not added to the `.grade` lift record: that records the road grading,
  which the T audit (raised platforms away from streets) reads.

params (pipeline/fixes/zzz-x-landmark-edges.json; the defaults below apply to a missing key):

    maxStep      2.5 m   the largest paving step the ground is moved to meet, and the most a vertex moves
    below        0.1 m   the ground under a paving cell stays this far below the paving
    streetReach  1.5 m   a vertex whose triangles come this close to a walkable street stays
    deckReach    4.0 m   a vertex this close to a bridge deck vertex stays (deck ends land on the ground there)
    smooth       0.3     weight of the smoothness term: a moved vertex stays near the mean of its mesh neighbours
    rounds       4       solves with the inside points that still poke through added as equations

Idempotent: a second run finds every bare edge within 0.1 m of the paving (or held by a street, border or `maxStep`)
and changes nothing.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import lsqr

sys.path.insert(0, str(Path(__file__).resolve().parent))
import road_terrain_grade as rtg  # noqa: E402
import tile_json  # noqa: E402
import wall_foot  # noqa: E402
from edge_structures import run_audit  # noqa: E402

DEFAULTS = {'maxStep': 2.5, 'below': 0.1, 'streetReach': 1.5, 'deckReach': 4.0, 'smooth': 0.3, 'rounds': 4}
SIZE = rtg.SIZE
TOLERANCE = 0.1  # m: an edge this close to its paving is met; nothing to move for it
HOLDS = 8  # re-solves after holding vertices the fit would move more than maxStep


def landmark_tiles(manifest):
    """Tile names (`<col>_<row>`) within any landmark model's bounding sphere."""
    out = set()
    for chunk in manifest['chunks']:
        x0, z0 = chunk['x'], chunk['z']
        for entry in manifest.get('landmarks') or []:
            (px, _, pz), sphere = entry['position'], entry.get('sphere') or [0, 0, 0, 0]
            # the sphere centre is in the model's own frame; its radius plus the offset bounds the model either way
            r = sphere[3] + math.hypot(sphere[0], sphere[2]) + 2
            if x0 - r <= px <= x0 + SIZE + r and z0 - r <= pz <= z0 + SIZE + r:
                out.add(chunk['file'].removesuffix('.glc'))
                break
    return sorted(out)


def movable(tile, gidx, free, pinned, deck_reach=0.0):
    """Mask over the tile's mesh vertices that may move."""
    stride = SIZE // tile.step + 1
    line, column = np.divmod(np.arange(stride * stride), stride)
    own = gidx[:, 0] == gidx[:, 1]
    inside = (line > 0) & (line < stride - 1) & (column > 0) & (column < stride - 1)
    ok = own & inside & free[gidx[:, 0]]
    if deck_reach > 0 and len(tile.decks):
        # a bridge end lands on the ground (zzz-settle-deck-ends fitted it): the ground there stays
        corners = tile.decks.reshape(-1, 3)[:, [0, 2]]
        xz = np.stack([column, line], 1) * tile.step
        near = np.zeros(len(xz), bool)
        for start in range(0, len(corners), 2048):
            c = corners[start:start + 2048]
            near |= (np.hypot(xz[:, None, 0] - c[None, :, 0], xz[:, None, 1] - c[None, :, 1]) < deck_reach).any(1)
        ok &= ~near
    if pinned:
        ok[np.fromiter(pinned.keys(), np.int64)] = False
    return ok


def drawn_at(row, vertex, delta):
    """Drawn ground (m) at one row's point with the unknowns moved by `delta`."""
    unknowns, bary, mesh = row[0], row[1], row[4]
    moved = np.where(unknowns >= 0, delta[np.maximum(unknowns, 0)], 0.0) if len(delta) else 0.0
    return float(((vertex[mesh] + moved) * bary).sum())


def solve(rows, vertex, local, stride, p):
    """Deltas (m) of the unknown mesh vertices of one tile (`local`: mesh vertex id -> unknown index). `rows`: (unknown
    index per triangle vertex or -1, barycentric weights, target m, kind, mesh vertex ids); kind 0 an outside point
    (ground = target), 1 a paving cell (ground <= target). `vertex`: the drawn height of every mesh vertex now.

    Least squares over the edge equations and a smoothness term on the resulting heights: every unknown vertex stays
    near the mean of its four mesh neighbours (weight `smooth`). The term is on heights, not on the move, so the answer
    does not depend on where the ground starts: a second run solves the same problem and moves nothing. (A damped
    solve, which keeps the move small, drifts instead: a vertex a sample touches with a small weight goes on moving by
    maxStep each run.)"""
    n = len(local)
    ids = np.fromiter(local.keys(), np.int64, n)
    smooth_rows = []
    for v, i in zip(ids, range(n)):
        line, column = divmod(int(v), stride)
        around = [u for u, ok in ((v - 1, column > 0), (v + 1, column < stride - 1), (v - stride, line > 0),
                                  (v + stride, line < stride - 1)) if ok]
        smooth_rows.append((i, around))
    equations = [k for k, r in enumerate(rows) if r[3] == 0]
    added = set()
    delta = np.zeros(n)
    held = np.zeros(n, bool)
    w = p['smooth']
    rounds = holds = 0
    while True:
        data, ri, ci, rhs = [], [], [], []
        for e, k in enumerate(equations):
            unknowns, bary, target = rows[k][:3]
            for i, b in zip(unknowns, bary):
                if i >= 0 and b > 1e-9 and not held[i]:
                    ri.append(e)
                    ci.append(int(i))
                    data.append(float(b))
            rhs.append(target - drawn_at(rows[k], vertex, np.zeros(0)))
        e = len(equations)
        for i, around in smooth_rows:
            if held[i]:
                continue
            # w * (h_i + d_i - mean(h_n + d_n)) = 0
            ri.append(e)
            ci.append(i)
            data.append(w)
            for u in around:
                j = local.get(int(u), -1)
                if j >= 0 and not held[j]:
                    ri.append(e)
                    ci.append(j)
                    data.append(-w / len(around))
            rhs.append(-w * (vertex[ids[i]] - vertex[around].mean()))
            e += 1
        a = coo_matrix((data, (ri, ci)), shape=(e, n)).tocsr()
        delta = lsqr(a, np.asarray(rhs), atol=1e-10, btol=1e-10, iter_lim=20 * n)[0]
        delta[held] = 0
        far = np.abs(delta) > p['maxStep']
        if far.any() and holds < HOLDS:
            # a vertex the fit would move more than maxStep stays where it is (as an edge stepping that much does):
            # clipping it instead would leave it short, and the next run would move it on by maxStep again
            held |= far
            holds += 1
            continue
        poke = [k for k, r in enumerate(rows) if r[3] == 1 and k not in added and drawn_at(r, vertex, delta) > r[2] + 1e-3]
        rounds += 1
        if not poke or rounds >= p['rounds']:
            break
        added.update(poke)
        equations += poke
    # a vertex still over maxStep once the holds ran out stays where it is too (clipping would move it by maxStep
    # now and again on the next run)
    delta[held | (np.abs(delta) > p['maxStep'])] = 0
    return delta


def plan(world, p, grade, samples):
    """{global grid sample: new dm} and counts."""
    flat = grade.g.reshape(-1)
    free = (grade.dry & ~grade.frozen).reshape(-1)
    want, stats = {}, {'edges': 0, 'met': 0, 'held': 0, 'tooHigh': 0}
    by_name = {t.entry['file'].removesuffix('.glc'): t for t in grade.tiles.values()}
    for name, raw in sorted(samples.items()):
        tile = by_name.get(name)
        if tile is None or not raw:
            continue
        s = np.asarray(raw, dtype=np.float64)  # x, z, paving, ox, oz, world surface
        gidx, gw = grade.mesh(tile)
        out_ids, out_bary = rtg.triangles_at(tile.step, np.clip(s[:, 3], 0, SIZE - 1e-3), np.clip(s[:, 4], 0, SIZE - 1e-3))
        in_ids, in_bary = rtg.triangles_at(tile.step, np.clip(s[:, 0], 0, SIZE - 1e-3), np.clip(s[:, 1], 0, SIZE - 1e-3))
        drawn = grade.render(gidx, gw, out_ids, out_bary, grade.g)
        step = s[:, 2] - drawn
        stats['edges'] += len(s)
        stats['tooHigh'] += int((np.abs(step) > p['maxStep']).sum())
        open_ = (np.abs(step) > TOLERANCE) & (np.abs(step) <= p['maxStep'])
        under = grade.render(gidx, gw, in_ids, in_bary, grade.g)
        poking = under > s[:, 2] - p['below'] + 1e-3
        if not (open_ | poking).any():
            continue
        streets = tile_json.read(tile.path)[3][1]
        ok = movable(tile, gidx, free, wall_foot.pinned_vertices(tile, streets, p['streetReach']), p['deckReach'])
        vertex = (flat[gidx] * gw).sum(1) / 10  # drawn height per mesh vertex
        local = {}  # mesh vertex -> unknown index

        def index(ids):
            return np.array([local.setdefault(int(v), len(local)) if ok[v] else -1 for v in ids])

        rows = []
        for k in range(len(s)):
            if abs(step[k]) > p['maxStep']:
                continue
            rows.append((index(out_ids[k]), out_bary[k], s[k, 2], 0, out_ids[k]))
            rows.append((index(in_ids[k]), in_bary[k], s[k, 2] - p['below'], 1, in_ids[k]))
        if not local:
            stats['held'] += int(open_.sum())
            continue
        delta = solve(rows, vertex, local, SIZE // tile.step + 1, p)
        for v, i in local.items():
            if abs(delta[i]) < TOLERANCE:
                continue
            a = int(gidx[v][0])
            want[a] = int(round(flat[a] + delta[i] * 10))
        met = [abs(drawn_at(r, vertex, delta) - r[2]) <= TOLERANCE for r in rows if r[3] == 0]
        stats['met'] += int(sum(met))
    return want, stats


def run(world, params=None, dry_run=False):
    from fixes import load
    p = {**DEFAULTS, **(params or {})}
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    grade = rtg.Grade(world, load('z-road-terrain-grade').get('params') or {}, restore=True)
    if grade.restored:
        raise SystemExit('zzz-x-landmark-edges: tiles still graded under the 8 m rule; run zzz-regrade first')
    models = wall_foot.ROOT / 'public/landmarks'
    missing = wall_foot.missing_landmarks(manifest, models)
    if missing:
        raise SystemExit(f'zzz-x-landmark-edges: {len(missing)} landmark models the pack lists are missing from '
                         f'{models} (first {missing[0]}); their edges cannot be measured, nothing written')
    tiles = landmark_tiles(manifest)
    samples = run_audit(world, '--paving', {'jobs': p.get('jobs'), 'tiles': tiles}) if tiles else {}
    want, stats = plan(world, p, grade, samples)
    flat = grade.g.reshape(-1)
    before = flat.copy()
    for a, value in want.items():
        flat[a] = value
    moved = flat != before
    stats.update(moved=int(moved.sum()), raised=int((flat > before).sum()),
                 maxMoveDm=int(np.abs(flat - before).max()) if moved.any() else 0, tiles=0)
    if moved.any() and not dry_run:
        raise_dm = np.maximum(flat - before, 0).reshape(grade.g.shape)
        grade.unrecorded = raise_dm  # not road grading: kept out of the .grade lift record
        grade.lower_terrain = True
        written = grade.write()
        stats.update(tiles=written['tiles'], trees=written['trees'], grass=written['grass'])
    return stats


def apply(world, fix):
    s = run(Path(world), fix.get('params'))
    if not s['moved']:
        return f"no landmark edge to meet ({s['edges']} edge samples), nothing to do"
    return (f"{s['moved']} ground samples moved ({s['raised']} raised, max {s['maxMoveDm'] / 10} m) at {s['edges']} "
            f"landmark edge samples ({s['tooHigh']} over maxStep left), {s['tiles']} tiles rewritten, "
            f"{s.get('trees', 0)} trees and {s.get('grass', 0)} grass tufts moved")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    fix = json.loads((Path(__file__).parent / 'fixes/zzz-x-landmark-edges.json').read_text(encoding='utf-8'))
    print(run(args.world, fix.get('params'), dry_run=args.dry_run) if args.dry_run else apply(args.world, fix))


if __name__ == '__main__':
    main()
