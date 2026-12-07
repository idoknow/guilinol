"""Structures under street edges that stand high above the ground (IDOK-1201).

Fix step for pipeline/fixes/zz-edge-structures.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zz-edge-structures

The connectivity audit (scripts/audit-connectivity.mjs, `elevated-road-without-structure`) finds street edges
that drop 3 m or more to the ground with nothing under them: a street ribbon drawn in the air. About 20 of them
are on OSM bridges; the rest are station platforms, drop-off decks and service roads at the stations, roads
beside rail viaducts and roads on slopes or embankments. This step gives every such edge a structure:

* An edge whose street is high on one side only gets a retaining wall: a 0.3 m thick concrete wall along the
  edge from `bury` below the ground up to `parapet` above the street, with a top cap.
* An edge facing another high edge across the street within `pairReach` (the street stands in the air on both
  sides) is a viaduct: an edge beam `beam` deep under the street edge (with the same parapet), a soffit under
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
from road_terrain_grade import lattice, triangles_at

FIELD = CELLS*CELLS*2
STRUCTURES = 10    # collision element with the structure triangles (cm)
DEFAULTS = {
    'step': 0.5,          # m between the audit's edge samples (THRESHOLDS.edgeStep)
    'elevated': 2.5,      # m drop that gets a structure (the audit flags 3 m)
    'extend': 0.4,        # m; the structure runs on along the edge while the drop stays above this (audit bDrop)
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
        self.step = 4 if self.wet.any() else 8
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
    """Columns of the audit's high edge samples of one tile ([ring, along, x, z, nx, nz, top, ground, kind, seg])."""
    r = np.asarray(rows, dtype=np.float64)
    return dict(ring=r[:, 0].astype(int), along=r[:, 1], x=r[:, 2], z=r[:, 3], nx=r[:, 4], nz=r[:, 5],
                top=r[:, 6], g_out=r[:, 7], kind=r[:, 8].astype(int), seg=r[:, 9:13].copy())


def runs(s, p):
    """Keep the samples of edge runs (same ring, consecutive along it) that drop `elevated` somewhere."""
    order = np.lexsort((s['along'], s['ring']))
    ring, along, drop = s['ring'][order], s['along'][order], s['top'][order] - s['g_out'][order]
    brk = np.r_[True, (ring[1:] != ring[:-1]) | (np.diff(along) > p['step']*1.6)]
    group = np.cumsum(brk) - 1
    high = np.zeros(group.max() + 1, bool)
    np.logical_or.at(high, group, drop >= p['elevated'])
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
        return json.loads(out.read_text())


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


def build(tile, s, p):
    """Structure triangles (local m) for the high edge samples of one tile, and stats."""
    n = len(s['x'])
    x, z, nx, nz, top = s['x'], s['z'], s['nx'], s['nz'], s['top']
    # viaduct: an opposite-facing high edge straight across the street within pairReach, near the same level
    width = np.full(n, np.nan)
    if n > 1:
        dx = x[None, :] - x[:, None]
        dz = z[None, :] - z[:, None]
        across = -(dx*nx[:, None] + dz*nz[:, None])          # distance inward
        lateral = np.abs(dx*nz[:, None] - dz*nx[:, None])
        facing = nx[:, None]*nx[None, :] + nz[:, None]*nz[None, :]
        level = np.abs(top[:, None] - top[None, :])
        cand = (across > 1.0) & (across < p['pairReach']) & (lateral < 1.5) & (facing < -0.7) & (level < 1.5)
        best = np.where(cand, across, np.inf).min(1)
        width[np.isfinite(best)] = best[np.isfinite(best)]
    viaduct = np.isfinite(width)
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
                sa, sb = half[a_], half[b_]
                _quad(tris, af, bf, (bx - nx[run[0]]*sb, yfoot[b_], bz - nz[run[0]]*sb),
                      (ax - nx[run[0]]*sa, yfoot[a_], az - nz[run[0]]*sa))
        # end caps
        for e, sgn in ((0, 1), (len(px) - 1, -1)):
            ex, ez, yt, yf = px[e], pz[e], ytop[e], yfoot[e]
            _quad(tris, (ex + ox, yf, ez + oz), (ex, yf, ez), (ex, yt, ez), (ex + ox, yt, ez + oz))
    # piers about every pierSpacing m along the ring, from one side of the pair only
    piers, placed = set(), []
    for i in np.nonzero(viaduct)[0]:
        slot = (int(s['ring'][i]), int((s['along'][i] + p['pierSpacing']/2)//p['pierSpacing']))
        if (nx[i], nz[i]) < (-nx[i], -nz[i]) or slot in piers:
            continue
        if (s['along'][i] + p['pierSpacing']/2) % p['pierSpacing'] < p['pierSpacing']/2:
            continue
        piers.add(slot)
        cx, cz = x[i] - nx[i]*width[i]/2, z[i] - nz[i]*width[i]/2
        # the carriageway and its sidewalks are separate rings: one pier per spot
        if any(np.hypot(cx - qx, cz - qz) < p['pierSpacing']*0.4 for qx, qz in placed):
            continue
        placed.append((cx, cz))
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
        for k in range(4):
            (qx0, qz0), (qx1, qz1) = corners[k], corners[(k + 1) % 4]
            _quad(tris, (qx0, gy, qz0), (qx1, gy, qz1), (qx1, foot[i], qz1), (qx0, foot[i], qz0))
        stats['piers'] += 1
    return np.array(tris, dtype=np.float64).reshape(-1, 3, 3), stats


def run(world, p, names=None):
    world = Path(world)
    manifest = json.loads((world/'manifest.json').read_text())
    totals = dict(tiles=0, wall=0.0, viaduct=0.0, piers=0, triangles=0)
    edges = high_edges(world, {**p, 'tiles': sorted(names) if names else None})
    changed = []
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
            samples = runs(load_samples(rows), p)
            tri, stats = build(tile, samples, p) if len(samples['x']) else (np.zeros((0, 3, 3)), {})
            if len(tri):
                for k, v in stats.items():
                    totals[k] += v
                totals['tiles'] += 1
                totals['triangles'] += len(tri)
                new = np.round(tri*100).astype(np.int64).reshape(-1).tolist()
        if new == old:
            continue
        collision = list(collision)
        if new is None:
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
    manifest = json.loads((world/'manifest.json').read_text())
    before = {chunk['file']: chunk['bytes'] for chunk in manifest['chunks']}
    totals, changed = run(world, p)
    after = json.loads((world/'manifest.json').read_text())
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
