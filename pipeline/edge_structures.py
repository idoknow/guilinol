"""Structures under street edges that stand high above the ground (IDOK-1201).

Fix step for pipeline/fixes/zz-edge-structures.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zz-edge-structures

The connectivity audit (scripts/audit-connectivity.mjs, `elevated-road-without-structure`) finds street edges
that drop 3 m or more to the ground with nothing under them: a street ribbon drawn in the air. About 20 of them
are on OSM bridges; the rest are station platforms, drop-off decks and service roads at the stations, roads
beside rail viaducts and roads on slopes or embankments. Since docs/foundation-repair.md P2-3 every edge that drops
`elevated` (0.6 m, a kerb and a half) gets one, so the 0.6-2.5 m steps the audit counted as `face-wall` (a bare street
skirt) are retaining walls too; an edge dropping `open` (0.4 m, the audit's B threshold) where no vertical face
(kerb skirt, plinth) closes the drop gets one as well, since nothing else would close it (the audit's `cliff-open`).
This step gives every such edge a structure:

* An edge whose street is high on one side only gets a retaining wall: a 0.3 m thick concrete wall along the
  edge from `bury` below the ground up to `parapet` above the street, with a top cap.
* An edge facing another high edge across the street within `pairReach` (the street stands in the air on both
  sides), dropping at least `viaduct` m, is a viaduct: an edge beam `beam` deep under the street edge (with the same parapet), a soffit under
  the street at the beam's foot, and piers about every `pierSpacing` m down to the ground (or the river bed).

Detection mirrors the audit's B/C edge rule on the pack only (no raw OSM, reaches the frozen core): every walk
polygon edge (street lists 0, 20, 21, 25, 26) is sampled every `step` m; the outside side is the one no walk
polygon covers; the street top is max(road control, drawn ground) plus the worker's kind lift; the drop is the
top minus the highest drawn ground 0.5-1 m outside. Edges continued by another street near the same level, a
deck, a building or the tile border, and edges over water, are skipped, as in the audit.

The triangles go into collision element 10 (chunk-local cm, 9 per triangle, y absolute cm; elements 8 and 9 are
padded with null). The client draws them with the bridge material and gives them a collider (web/src/world.ts,
web/src/walk/physics.ts); the audit treats an edge whose face such a structure covers as closed.
Idempotent: the element is recomputed from the streets, which this step does not change.
"""
import json
import struct
import subprocess
import tempfile
from pathlib import Path

import numpy as np

import tile_json
from block_lifts import CELLS, DRY, patch_bytes
from road_terrain_grade import lattice, mesh_step, triangles_at

FIELD = CELLS*CELLS*2
STRUCTURES = 10    # collision element with the structure triangles (cm)
DEFAULTS = {
    'step': 0.5,          # m between the audit's edge samples (THRESHOLDS.edgeStep)
    'elevated': 0.6,      # m drop that gets a structure: above a kerb step it is a wall, not a street skirt (P2-3)
    'viaduct': 2.5,       # m drop below which a paired edge still gets a wall, not beams, soffit and piers
    'extend': 0.4,        # m; the structure runs on along the edge while the drop stays above this (audit bDrop)
    'open': 0.4,          # m drop that gets a wall where no face (kerb skirt, plinth) closes it (audit bDrop)
    'parapet': 0.35,      # m the wall / edge beam stands above the street edge
    'thickness': 0.3,     # m wall / beam thickness, outward of the edge
    'beam': 1.2,          # m edge beam depth under the street edge of a viaduct
    'bury': 0.3,          # m walls and piers reach below the ground
    'pairReach': 40.0,    # m across the street to the opposite high edge of a viaduct
    'pierSpacing': 25.0,  # m
    'pier': 1.2,          # m pier size along the edge
}


class Tile:
    def __init__(self, path, entry):
        self.path, self.entry, self.name = path, entry, path.stem
        self.x, self.z = entry['x'], entry['z']
        data, start, size, collision = tile_json.read(path)
        self.data, self.start, self.size, self.collision = data, start, size, collision
        _, _, _, image, decks = struct.unpack_from('<5I', data, 4)
        deck_at = start + size + image
        self.water = np.frombuffer(data, '<i2', CELLS*CELLS, 24 + FIELD).reshape(CELLS, CELLS)
        tail = deck_at + 18*decks
        self.drawn = np.frombuffer(data, '<i2', CELLS*CELLS, tail if len(data) == tail + FIELD else 24)
        self.wet = self.water != DRY
        self.step = mesh_step(entry, self.wet)
        self.wet_edges = tuple(bool(line.any()) for line in
                               (self.wet[:, 0], self.wet[:, 64], self.wet[0, :], self.wet[64, :]))
        self.mesh_y = None
        # mesh vertices rail cuts lower (collision element 6: [mesh index, cm])
        self.rail_cuts = collision[6] if len(collision) > 6 and collision[6] else []

    def ground(self, lx, lz):
        """Drawn ground (m) on the client's mesh at tile-local points (arrays)."""
        if self.mesh_y is None:
            idx, w = lattice(self)
            self.mesh_y = (self.drawn.astype(np.float64)[idx]*w).sum(-1).reshape(-1)/10
            for index, cm in self.rail_cuts:
                self.mesh_y[index] = cm/100
        ids, bary = triangles_at(self.step, np.clip(lx, 0, 256), np.clip(lz, 0, 256))
        return (self.mesh_y[ids]*bary).sum(1)


def load_samples(rows):
    """Columns of the audit's high edge samples of one tile ([ring, along, x, z, nx, nz, top, ground, kind, seg, open]);
    `open` (no face closes the drop) is 0 for rows from an audit that did not export it."""
    r = np.asarray(rows, dtype=np.float64)
    return dict(ring=r[:, 0].astype(int), along=r[:, 1], x=r[:, 2], z=r[:, 3], nx=r[:, 4], nz=r[:, 5],
                top=r[:, 6], g_out=r[:, 7], kind=r[:, 8].astype(int), seg=r[:, 9:13].copy(),
                open=r[:, 13].astype(bool) if r.shape[1] > 13 else np.zeros(len(r), bool))


def runs(s, p):
    """Keep the samples of edge runs (same ring, consecutive along it) that drop `elevated` somewhere, or `open`
    somewhere no face closes the drop."""
    order = np.lexsort((s['along'], s['ring']))
    ring, along, drop = s['ring'][order], s['along'][order], s['top'][order] - s['g_out'][order]
    brk = np.r_[True, (ring[1:] != ring[:-1]) | (np.diff(along) > p['step']*1.6)]
    group = np.cumsum(brk) - 1
    high = np.zeros(group.max() + 1, bool)
    np.logical_or.at(high, group, (drop >= p['elevated']) | (s['open'][order] & (drop >= p['open'])))
    keep = order[high[group]]
    return {k: v[keep] for k, v in s.items()}


def run_audit(world, mode, p):
    """Run scripts/audit-connectivity.mjs in a sampling mode (`--edges` or `--ends`) over the pack: {tile: rows}."""
    root = Path(__file__).resolve().parent.parent
    if not (root/'node_modules'/'three').exists():
        subprocess.run(['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], cwd=root, check=True,
                       stdout=subprocess.DEVNULL)
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp)/'samples.json'
        cmd = ['node', str(root/'scripts'/'audit-connectivity.mjs'), str(Path(world).resolve()), mode, str(out),
               *p.get('args', []), '--landmarks', str(root/'public'/'landmarks')]
        if p.get('jobs'):
            cmd += ['--jobs', str(p['jobs'])]
        if p.get('tiles'):
            cmd += ['--tiles', ','.join(p['tiles'])]
        subprocess.run(cmd, cwd=root, check=True)
        return json.loads(out.read_text(encoding='utf-8'))


def high_edges(world, p):
    """Run the audit's edge sampler (client street geometry) over the pack: {tile: rows}."""
    return run_audit(world, '--edges', {**p, 'args': ['--edges-min', str(p['extend'])]})


def _quad(out, a, b, c, d):
    out.append((*a, *b, *c))
    out.append((*a, *c, *d))


def _to_border(ax, az, bx, bz, reach):
    """Move a segment end that stops within `reach` of a tile border (the audit samples stop 0.6 m short) onto it."""
    dx, dz = bx - ax, bz - az
    length = np.hypot(dx, dz) or 1.0
    ux, uz = dx/length, dz/length
    best = None
    for lim, pos, u in ((0.0, bx, ux), (256.0, bx, ux), (0.0, bz, uz), (256.0, bz, uz)):
        if abs(u) < 0.3:
            continue
        d = (lim - pos)/u
        if 0 < d <= reach and (best is None or d < best):
            best = d
    if best is not None:
        bx, bz = min(max(bx + ux*best, 0.0), 256.0), min(max(bz + uz*best, 0.0), 256.0)
    return bx, bz


def _simplify(u, ys, tol):
    """Indices of the points of a run to keep so every height in `ys` stays within `tol` of the kept polyline."""
    keep, start = [0], 0
    for end in range(2, len(u)):
        span = u[end] - u[start]
        for y, t in zip(ys, tol):
            line = y[start] + (y[end] - y[start])*(u[start + 1:end] - u[start])/span
            if np.abs(line - y[start + 1:end]).max() > t:
                keep.append(end - 1)
                start = end - 1
                break
    keep.append(len(u) - 1)
    return keep


def build(tile, s, p, placed=None, others=None):
    """Structure triangles (local m) for the high edge samples of one tile, and stats. `placed` collects the pier
    centres (world m) of the tiles built before, so piers keep their spacing across tile borders."""
    n = len(s['x'])
    x, z, nx, nz, top = s['x'], s['z'], s['nx'], s['nz'], s['top']
    # viaduct: an opposite-facing high edge straight across the street within pairReach, near the same level
    # (IDOK-1204: the partners include the neighbouring tiles' samples, `others` in this tile's metres; an oblique
    # viaduct's opposite edge lies across the tile border near it, and pairing within the tile made that stretch a
    # wall from the ground up, with a gap in the soffit beside it)
    width = np.full(n, np.nan)
    qx, qz, qnx, qnz, qtop = x, z, nx, nz, top
    if others is not None and len(others['x']):
        qx, qz = np.r_[x, others['x']], np.r_[z, others['z']]
        qnx, qnz, qtop = np.r_[nx, others['nx']], np.r_[nz, others['nz']], np.r_[top, others['top']]
    if len(qx) > 1:
        dx = qx[None, :] - x[:, None]
        dz = qz[None, :] - z[:, None]
        across = -(dx*nx[:, None] + dz*nz[:, None])          # distance inward
        lateral = np.abs(dx*nz[:, None] - dz*nx[:, None])
        facing = nx[:, None]*qnx[None, :] + nz[:, None]*qnz[None, :]
        level = np.abs(top[:, None] - qtop[None, :])
        cand = (across > 1.0) & (across < p['pairReach']) & (lateral < 1.5) & (facing < -0.7) & (level < 1.5)
        best = np.where(cand, across, np.inf).min(1)
        width[np.isfinite(best)] = best[np.isfinite(best)]
    # a street a little above the ground on both sides is an embankment between two low walls, not a viaduct
    viaduct = np.isfinite(width) & (top - s['g_out'] >= p['viaduct'])
    t, par, beam, bury = p['thickness'], p['parapet'], p['beam'], p['bury']
    seg = s['seg'].copy()
    for i in range(n):
        ax, az, bx, bz = seg[i]
        bx, bz = _to_border(ax, az, bx, bz, 1.0)
        ax, az = _to_border(bx, bz, ax, az, 1.0)
        seg[i] = ax, az, bx, bz
    # wall foot: below the ground at the segment ends, just outside them and where the audit sampled it
    g = tile.ground(np.r_[seg[:, 0], seg[:, 2], seg[:, 0] + nx*0.6, seg[:, 2] + nx*0.6],
                    np.r_[seg[:, 1], seg[:, 3], seg[:, 1] + nz*0.6, seg[:, 3] + nz*0.6]).reshape(4, n)
    foot = np.where(viaduct, top - beam, np.minimum(g.min(0), s['g_out']) - bury)
    stats = dict(wall=float(np.hypot(seg[~viaduct, 2] - seg[~viaduct, 0], seg[~viaduct, 3] - seg[~viaduct, 1]).sum()),
                 viaduct=float(np.hypot(seg[viaduct, 2] - seg[viaduct, 0], seg[viaduct, 3] - seg[viaduct, 1]).sum()),
                 piers=0)
    tris = []
    # runs: consecutive samples of one polygon edge (same ring, adjacent, same normal) of one structure type
    order = np.lexsort((s['along'], s['ring']))
    runs, cur = [], [order[0]]
    for a_, b_ in zip(order[:-1], order[1:]):
        same = (s['ring'][a_] == s['ring'][b_] and s['along'][b_] - s['along'][a_] <= p['step']*1.6
                and nx[a_]*nx[b_] + nz[a_]*nz[b_] > 0.999 and viaduct[a_] == viaduct[b_]
                and abs(top[a_] - top[b_]) < 0.3)
        if same:
            cur.append(b_)
        else:
            runs.append(cur)
            cur = [b_]
    runs.append(cur)
    for run in runs:
        run = np.array(run)
        k = len(run)
        # run vertices: the first segment's start, then every segment's end; heights shared at the joints
        px = np.r_[seg[run[0], 0], seg[run, 2]]
        pz = np.r_[seg[run[0], 1], seg[run, 3]]
        ytop = np.r_[top[run[0]], (top[run[:-1]] + top[run[1:]])/2, top[run[-1]]] + par
        yfoot = np.r_[foot[run[0]], np.minimum(foot[run[:-1]], foot[run[1:]]), foot[run[-1]]] if not viaduct[run[0]] \
            else np.r_[foot[run[0]], (foot[run[:-1]] + foot[run[1:]])/2, foot[run[-1]]]
        half = np.r_[width[run[0]], (width[run[:-1]] + width[run[1:]])/2, width[run[-1]]]/2 + 0.1
        u = np.r_[0, np.cumsum(np.hypot(np.diff(px), np.diff(pz)))]
        keep = _simplify(u, [ytop, yfoot] + ([half] if viaduct[run[0]] else []), [0.03, 0.12, 0.3]) \
            if k > 1 else [0, 1]
        ox, oz = nx[run[0]]*t, nz[run[0]]*t
        # soffit inner corners: square in from the edge, except at a run end on the tile border, where the corner slides
        # along the edge onto the border (an oblique viaduct otherwise leaves a triangle open under the deck, IDOK-1204)
        n0x, n0z = nx[run[0]], nz[run[0]]
        ix, iz = px - n0x*half, pz - n0z*half
        tx, tz = -n0z, n0x
        for e in (0, len(px) - 1):
            for coord, pc, ic, tc in ((0, px[e], ix[e], tx), (1, pz[e], iz[e], tz)):
                for border in (0.0, 256.0):
                    if abs(pc - border) < 0.05 and abs(tc) > 0.2:
                        shift = (border - ic)/tc
                        if abs(shift) < 3*half[e]:
                            ix[e], iz[e] = ix[e] + tx*shift, iz[e] + tz*shift
        for a_, b_ in zip(keep[:-1], keep[1:]):
            ax, az, bx, bz = px[a_], pz[a_], px[b_], pz[b_]
            a0, b0 = (ax, ytop[a_], az), (bx, ytop[b_], bz)
            a1, b1 = (ax + ox, ytop[a_], az + oz), (bx + ox, ytop[b_], bz + oz)
            af, bf = (ax, yfoot[a_], az), (bx, yfoot[b_], bz)
            af1, bf1 = (ax + ox, yfoot[a_], az + oz), (bx + ox, yfoot[b_], bz + oz)
            # street-side face (from the foot up), top cap, outer face
            _quad(tris, af, bf, b0, a0)
            _quad(tris, a0, b0, b1, a1)
            _quad(tris, bf1, af1, a1, b1)
            if viaduct[run[0]]:
                # beam underside and the soffit under the street to its middle
                _quad(tris, af1, bf1, bf, af)
                _quad(tris, af, bf, (ix[b_], yfoot[b_], iz[b_]), (ix[a_], yfoot[a_], iz[a_]))
        # end caps
        for e, sgn in ((0, 1), (len(px) - 1, -1)):
            ex, ez, yt, yf = px[e], pz[e], ytop[e], yfoot[e]
            _quad(tris, (ex + ox, yf, ez + oz), (ex, yf, ez), (ex, yt, ez), (ex + ox, yt, ez + oz))
    # piers every pierSpacing m (IDOK-1204): the carriageway and its sidewalks are separate rings, each pairing its own
    # edges, so per-ring slots gave two uneven rows. One greedy pass per tile instead: candidates are the pair centres
    # of one side of every viaduct sample, the longest ring first and in order along it; a candidate becomes a pier when
    # no pier stands within pierSpacing (other rings: 0.8 pierSpacing, they only fill what the main ring leaves)
    placed = [] if placed is None else placed
    cand = [i for i in np.nonzero(viaduct)[0] if (nx[i], nz[i]) >= (-nx[i], -nz[i])]
    length = {}
    for i in cand:
        length[int(s['ring'][i])] = length.get(int(s['ring'][i]), 0) + 1
    cand.sort(key=lambda i: (-length[int(s['ring'][i])], int(s['ring'][i]), s['along'][i]))
    main = cand and int(s['ring'][cand[0]])
    near = [q for q in placed if abs(q[0] - tile.x - 128) < 160 and abs(q[1] - tile.z - 128) < 160]
    for i in cand:
        cx, cz = x[i] - nx[i]*width[i]/2, z[i] - nz[i]*width[i]/2
        reach = p['pierSpacing']*(1.0 if int(s['ring'][i]) == main else 0.8)
        if any(np.hypot(cx + tile.x - qx, cz + tile.z - qz) < reach for qx, qz in near):
            continue
        half_w = max(0.7, min(width[i]*0.3, 4.0))
        ex, ez = -nz[i], nx[i]
        hl = p['pier']/2
        corners = [(cx + ex*hl + nx[i]*half_w, cz + ez*hl + nz[i]*half_w),
                   (cx - ex*hl + nx[i]*half_w, cz - ez*hl + nz[i]*half_w),
                   (cx - ex*hl - nx[i]*half_w, cz - ez*hl - nz[i]*half_w),
                   (cx + ex*hl - nx[i]*half_w, cz + ez*hl - nz[i]*half_w)]
        cs = np.clip(np.array(corners), 0, 256)
        gy = float(tile.ground(cs[:, 0], cs[:, 1]).min()) - bury
        if gy > foot[i] - 0.5:
            continue
        placed.append((cx + tile.x, cz + tile.z))
        near.append(placed[-1])
        for k in range(4):
            (qx0, qz0), (qx1, qz1) = corners[k], corners[(k + 1) % 4]
            _quad(tris, (qx0, gy, qz0), (qx1, gy, qz1), (qx1, foot[i], qz1), (qx0, foot[i], qz0))
        stats['piers'] += 1
    return np.array(tris, dtype=np.float64).reshape(-1, 3, 3), stats


def run(world, p, names=None):
    world = Path(world)
    manifest = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    totals = dict(tiles=0, wall=0.0, viaduct=0.0, piers=0, triangles=0)
    edges = high_edges(world, {**p, 'tiles': sorted(names) if names else None})
    changed, placed = [], []
    loaded = {}

    def samples_of(name):
        if name not in loaded:
            rows = edges.get(name)
            loaded[name] = runs(load_samples(rows), p) if rows else None
        return loaded[name]

    def neighbours(name):
        i, j = map(int, name.split('_'))
        parts = []
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                q = samples_of(f'{i + di}_{j + dj}') if (di or dj) else None
                if q is not None and len(q['x']):
                    near = (q['x'] + di*256 > -50) & (q['x'] + di*256 < 306) & (q['z'] + dj*256 > -50) & \
                        (q['z'] + dj*256 < 306)
                    parts.append(dict(x=q['x'][near] + di*256, z=q['z'][near] + dj*256, nx=q['nx'][near],
                                      nz=q['nz'][near], top=q['top'][near]))
        return {k: np.concatenate([q[k] for q in parts]) if parts else np.zeros(0) for k in ('x', 'z', 'nx', 'nz', 'top')}
    for entry in manifest['chunks']:
        path = world/entry['file']
        name = path.stem
        if names is not None and name not in names:
            continue
        rows = edges.get(name)
        data, start, size, collision = tile_json.read(path)
        old = collision[STRUCTURES] if len(collision) > STRUCTURES else None
        new = None
        if rows:
            tile = Tile(path, entry)
            samples = samples_of(name)
            tri, stats = build(tile, samples, p, placed, neighbours(name)) if len(samples['x']) else (np.zeros((0, 3, 3)), {})
            if len(tri):
                for k, v in stats.items():
                    totals[k] += v
                totals['tiles'] += 1
                totals['triangles'] += len(tri)
                new = np.round(tri*100).astype(np.int64).reshape(-1).tolist()
        if new == old:
            continue
        collision = list(collision)
        if new is None and len(collision) > STRUCTURES + 1:
            collision[STRUCTURES] = None  # zzz-water-quays' element 11 follows: keep it
        elif new is None:
            del collision[STRUCTURES:]
            while len(collision) > 8 and collision[-1] is None:
                collision.pop()
        else:
            while len(collision) < STRUCTURES:
                collision.append([] if len(collision) < 8 else None)
            collision[STRUCTURES:STRUCTURES + 1] = [new]
        tile_json.write(path, data, start, size, collision)
        changed.append(name)
    totals['wall'], totals['viaduct'] = round(totals['wall']), round(totals['viaduct'])
    return totals, changed

def apply(world, fix):
    """Fix step for fixes/zz-edge-structures.json (see pipeline/fixes.py)."""
    world = Path(world)
    p = {**DEFAULTS, **fix.get('params', {})}
    manifest = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    before = {chunk['file']: chunk['bytes'] for chunk in manifest['chunks']}
    totals, changed = run(world, p)
    after = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    for chunk in after['chunks']:
        chunk['bytes'] = (world/chunk['file']).stat().st_size
    patch_bytes(world, after, before)
    print(json.dumps(totals))
    return (f'{totals["wall"]} wall and {totals["viaduct"]} viaduct edge metres, {totals["piers"]} piers, '
            f'{totals["triangles"]} triangles in {totals["tiles"]} tiles')


def main():
    import argparse
    import time
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    parser.add_argument('--tiles', help='comma-separated tile names (QA)')
    args = parser.parse_args()
    t0 = time.time()
    if args.tiles:
        totals, changed = run(args.world, DEFAULTS, set(args.tiles.split(',')))
        print(totals, len(changed), f'{time.time() - t0:.1f}s')
    else:
        from fixes import load
        print(apply(args.world, load('zz-edge-structures')))


if __name__ == '__main__':
    main()
