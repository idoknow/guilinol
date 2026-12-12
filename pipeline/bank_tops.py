"""Level the tops of the archive's river bank walls (foundation repair P3, the sawtooth bank railings).

Fix step for pipeline/fixes/zzz-water-bank-tops.json, run after the last step that changes the drawn ground near the
water (zzz-shore-embank) and before the quays (zzz-water-quays), which wall the high banks and retire the archive walls
in front of their quays:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzz-water-bank-tops
    uv run --locked python pipeline/bank_tops.py WORLD_DIR --dry-run   # report, write nothing

The archive draws a river or lake bank outline as a wall with a railing (street list 2, `[ax, az, bx, bz, top,
bottom, endTop]`, tile-local dm; the street worker draws the face from top down to bottom and two rails on top). The
outline runs on the waterline, and the top was sampled from the ground at every vertex, about 2 m apart. The 4 m
ground mesh drops from the bank crest to the river bed across one cell, so a vertex lands anywhere on that slope: the
top jumps by up to 7 m from one vertex to the next, a sawtooth wall with its railing drawn as a row of V shapes
(阳桥 channel 101_40, the 98_39 bank; median 4 m under the crest on the dev pack).

Rules:

- The segments of a tile are chained end to start (equal endpoints) into runs; a lone segment is a run of one.
- The aim at each vertex is the bank crest: the highest drawn ground within `reach` m, read across the tile edge from
  the neighbouring tile. A crest more than `maxHeight` m above the run's waterline (its highest foot) is a hillside
  behind the wall, not its bank: no aim there.
- At every vertex the new top is the mean, over `window` m of run either side (around the loop for a closed run), of
  the highest aim within `window` m (an upper envelope, then smoothed), unless that mean is more than `maxHeight` m
  above the waterline.
- A top never drops. Changes under `minChange` m are left out.
- Where two segments meet, both take the vertex's new top, so the wall has no step at the joint; that holds across a
  tile edge too, where both tiles' drawn segments end on one point and take the higher of their tops (a retired
  segment, not drawn, neither raises nor follows that point).
- Only the top and endTop of drawn bank segments change; a retired segment (field 8 set: a quay stands in front of
  it, the client does not draw it) is left as it is and does not shape the runs. The bottom, the ground and
  everything else stay.

params (pipeline/fixes/zzz-water-bank-tops.json; the defaults below apply to a missing key):

    reach      4 m     how far from a vertex the crest is looked for (one ground cell)
    window     4 m     half-width of the envelope and of the smoothing
    maxHeight  10 m    the highest crest over the waterline that is still the bank
    minChange  0.05 m  smaller changes are not written

Idempotent: the aim depends on the ground and the feet only, which this step never changes, so a second run finds
every top at or above it and changes nothing.
"""
import argparse
import json
from collections import OrderedDict, defaultdict
from pathlib import Path

import numpy as np

import tile_json
from block_lifts import patch_bytes
from road_terrain_grade import Tile

DEFAULTS = {'reach': 4.0, 'window': 4.0, 'maxHeight': 10.0, 'minChange': 0.05}
BANKS = 2  # street list: bank walls
SIZE = 256


def runs(segments):
    """Index lists of segments chained end to start; every segment is in exactly one run."""
    starts = defaultdict(list)
    for i, s in enumerate(segments):
        starts[(s[0], s[1])].append(i)
    ends = {(s[2], s[3]) for s in segments}
    seen, out = set(), []

    def follow(i):
        run = []
        while i is not None and i not in seen:
            seen.add(i)
            run.append(i)
            nxt = [j for j in starts.get((segments[i][2], segments[i][3]), []) if j not in seen]
            i = nxt[0] if len(nxt) == 1 else None
        return run

    for i, s in enumerate(segments):  # open runs first, from a start no segment ends at
        if i not in seen and (s[0], s[1]) not in ends:
            out.append(follow(i))
    for i in range(len(segments)):  # then loops
        if i not in seen:
            out.append(follow(i))
    return out


def retired(s):
    return len(s) > 7 and bool(s[7])


def end_top(s):
    return s[6] if len(s) > 6 else s[4]


def endpoints(chunk, s):
    """((world dm point, top) at the start, (world dm point, top) at the end) of a segment of `chunk`."""
    x, z = chunk['x'] * 10, chunk['z'] * 10
    return ((x + s[0], z + s[1]), s[4]), ((x + s[2], z + s[3]), end_top(s))


def level(segments, p, crest=None):
    """New [top, endTop] (dm) per segment index for the segments whose tops change. `crest(x, z)` (tile-local m
    arrays) gives the highest drawn ground within `reach` m of each point, in dm; without it only the tops are
    smoothed."""
    window, height_dm, least = p['window'] * 10, round(p['maxHeight'] * 10), p['minChange'] * 10
    changed = {}
    for run in runs(segments):
        pts = [(segments[run[0]][0], segments[run[0]][1])] + [(segments[i][2], segments[i][3]) for i in run]
        along = np.concatenate([[0.0], np.cumsum([np.hypot(segments[i][2] - segments[i][0],
                                                           segments[i][3] - segments[i][1]) for i in run])])
        tops = np.array([segments[run[0]][4]] + [max(end_top(segments[a]), segments[b][4]) for a, b in zip(run, run[1:])]
                        + [end_top(segments[run[-1]])], np.float64)
        loop = len(run) > 1 and pts[0] == pts[-1]
        if loop:  # a closed loop: its first and last vertex are one
            tops[0] = tops[-1] = max(tops[0], tops[-1])
        foot = max(segments[i][5] for i in run)  # the run's waterline: the archive drops a foot into a deeper bed
        if crest is None:
            aim = tops
        else:  # the bank's crest, where the archive sampled a vertex on the slope down to the bed; a crest more than
            # maxHeight above the run's waterline is a hillside behind the wall, not its bank: no aim there. The feet never
            # change, so the aim does not depend on the tops and a second run finds them all at or above it.
            xs, zs = np.array(pts, np.float64).T / 10
            ridge = crest(xs, zs)
            aim = np.where(ridge - foot <= height_dm, ridge, -np.inf)
        gap = np.abs(along[:, None] - along[None, :])
        if loop:  # distances go around the loop
            gap = np.minimum(gap, along[-1] - gap)
        near = gap <= window
        envelope = np.where(near, aim[None, :], -np.inf).max(axis=1)
        counted = near & np.isfinite(envelope)[None, :]
        smooth = np.where(counted, np.nan_to_num(envelope, neginf=0)[None, :], 0).sum(axis=1) / np.maximum(counted.sum(axis=1), 1)
        smooth = np.where(counted.any(axis=1) & (smooth - foot <= height_dm), smooth, -np.inf)
        new = np.maximum(tops, np.round(smooth))
        if loop:
            new[0] = new[-1] = max(new[0], new[-1])
        if not (new - tops >= least).any():
            continue
        for k, i in enumerate(run):
            s = segments[i]
            start = int(new[k]) if new[k] - s[4] >= least else s[4]
            finish = int(new[k + 1]) if new[k + 1] - end_top(s) >= least else end_top(s)
            if (start, finish) != (s[4], end_top(s)):
                changed[i] = (start, finish)
    return changed


class Ground:
    """Drawn ground (m) at world points, each read from the tile it falls in (clamped into `home` where the pack has no
    tile there)."""

    def __init__(self, world, chunks, keep=32):
        self.world, self.by, self.keep = world, {(c['x'], c['z']): c for c in chunks}, keep
        self.tiles = OrderedDict()  # the last `keep` tiles read: a tile's neighbours, not the whole pack

    def tile(self, key):
        if key in self.tiles:
            self.tiles.move_to_end(key)
        else:
            self.tiles[key] = Tile(self.world, self.by[key])
            if len(self.tiles) > self.keep:
                self.tiles.popitem(last=False)
        return self.tiles[key]

    def at(self, home, wx, wz):
        out = np.empty(len(wx))
        kx, kz = np.floor(wx / SIZE).astype(int) * SIZE, np.floor(wz / SIZE).astype(int) * SIZE
        own = (kx == home[0]) & (kz == home[1])
        missing = np.array([(x, z) not in self.by for x, z in zip(kx, kz)], bool) if len(wx) else np.zeros(0, bool)
        here = own | missing
        out[here] = self.tile(home).ground_at(wx[here] - home[0], wz[here] - home[1])
        for x, z in {(x, z) for x, z in zip(kx[~here], kz[~here])}:
            sel = ~here & (kx == x) & (kz == z)
            out[sel] = self.tile((x, z)).ground_at(wx[sel] - x, wz[sel] - z)
        return out


def crest_of(ground, chunk, reach):
    """The highest drawn ground (dm) within `reach` m of points (tile-local m of `chunk`), on rings 1 m apart, 16
    directions; points past the tile edge read the neighbouring tile."""
    home = (chunk['x'], chunk['z'])
    angles = np.linspace(0, 2 * np.pi, 16, endpoint=False)
    radii = np.arange(1.0, reach + 1e-6, 1.0)
    dx = (radii[:, None] * np.cos(angles)[None, :]).reshape(-1)
    dz = (radii[:, None] * np.sin(angles)[None, :]).reshape(-1)

    def crest(xs, zs):
        px, pz = (xs[:, None] + dx[None, :]).reshape(-1), (zs[:, None] + dz[None, :]).reshape(-1)
        g = ground.at(home, np.concatenate([xs, px]) + home[0], np.concatenate([zs, pz]) + home[1])
        heights = np.concatenate([g[:len(xs), None], g[len(xs):].reshape(len(xs), -1)], 1)
        return np.round(heights.max(1) * 10)
    return crest


def run(world, params=None, dry_run=False):
    p = {**DEFAULTS, **(params or {})}
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    from fixes import check_paths
    check_paths(world, manifest)  # the standalone CLI too: no path in the manifest may leave the world directory
    stats = dict(tiles=0, segments=0, maxRaise=0.0, written=0)
    before = {c['file']: c['bytes'] for c in manifest['chunks']}
    ground = Ground(world, manifest['chunks'])
    loaded = []  # (chunk, segments, original [top, endTop] per segment): the bank lists only, not the tile data
    for chunk in manifest['chunks']:
        data, start, size, collision = tile_json.read(world / chunk['file'])
        segments = collision[1][BANKS] if len(collision) > 1 and len(collision[1]) > BANKS else None
        if not segments:
            continue
        original = [(s[4], end_top(s)) for s in segments]
        drawn = [i for i, s in enumerate(segments) if not retired(s)]  # a retired segment is not drawn: left as it is
        for k, (top, end) in level([segments[i] for i in drawn], p, crest_of(ground, chunk, p['reach'])).items():
            i = drawn[k]
            segments[i] = [*segments[i][:4], top, segments[i][5], end, *segments[i][7:]]
        loaded.append((chunk, segments, original))
    # a tile edge: both tiles' drawn segments end on the same world point; both take the higher top. A retired segment
    # is not drawn: it neither raises nor follows the seam.
    highest = defaultdict(lambda: -np.inf)
    for chunk, segments, _ in loaded:
        for s in segments:
            if not retired(s):
                for key, top in endpoints(chunk, s):
                    highest[key] = max(highest[key], top)
    least = p['minChange'] * 10
    for chunk, segments, original in loaded:
        for i, s in enumerate(segments):
            if retired(s):
                continue
            (head, top), (tail, end) = endpoints(chunk, s)
            top = int(highest[head]) if highest[head] - top >= least else top
            end = int(highest[tail]) if highest[tail] - end >= least else end
            if (top, end) != (s[4], end_top(s)):
                segments[i] = [*s[:4], top, s[5], end, *s[7:]]
        changed = [i for i, s in enumerate(segments) if (s[4], end_top(s)) != original[i]]
        if not changed:
            continue
        stats['tiles'] += 1
        stats['segments'] += len(changed)
        for i in changed:
            rise = max(segments[i][4] - original[i][0], end_top(segments[i]) - original[i][1])
            stats['maxRaise'] = max(stats['maxRaise'], rise / 10)
        if dry_run:
            continue
        path = world / chunk['file']
        data, start, size, collision = tile_json.read(path)  # read again: only one tile's data is held at a time
        collision[1][BANKS] = segments
        tile_json.write(path, data, start, size, collision)
        chunk['bytes'] = path.stat().st_size
        stats['written'] += 1
    if not dry_run and stats['written']:
        patch_bytes(world, manifest, before)
    return stats


def summary(s):
    return (f"{s['segments']} bank wall segments levelled in {s['tiles']} tiles (top raised up to {s['maxRaise']:.1f} m), "
            f"{s['written']} tiles rewritten")


def apply(world, fix):
    """Fix step for fixes/zzz-water-bank-tops.json (see pipeline/fixes.py)."""
    stats = run(world, fix.get('params'))
    print(json.dumps(stats))
    return summary(stats)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    parser.add_argument('--dry-run', action='store_true', help='report, write nothing')
    args = parser.parse_args()
    from fixes import load
    print(summary(run(args.world, load('zzz-water-bank-tops').get('params'), args.dry_run)))


if __name__ == '__main__':
    main()
