"""Bake the street path repair into every tile (IDOK-1052, moved out of the street worker).

Fix step for pipeline/fixes/worker-1-ground-repair.json, run through

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only worker-1-ground-repair

The repair itself is `repairStreetPaths` in web/src/ground-repair.ts (with merge-gaps.ts), run by
pipeline/street_repair.mjs under Node >= 22.6, so the pack gets exactly what the street worker used to compute:
crosswalk U-notches collapsed, split strips bridged across crossings, bare carriageway slots filled, the
解放东路 103_38 median rebuilt and the 南环路 99_42 merge gaps closed.

Per changed tile the street lists (collision JSON, second element) become:
- `[0]` the repaired paths, same count and order (road beds, lower and platform ranges address them by index);
- `[21]` paths the repair adds (drawn after every original path, never lowered or platform);
- `[22]` flush paths (crossing aprons drawn without kerb walls);
- `[23]` kerb edges to skip, `[x1, z1, x2, z2]` chunk-local cm.
Shorter lists are padded with each section's empty value. The class has no params; `places` stays empty.
"""
import json
import shutil
import subprocess
from pathlib import Path

import tile_json

RUNNER = Path(__file__).with_name('street_repair.mjs')
ADDED, FLUSH, SKIP = 21, 22, 23
# Empty value of each street section, as the client destructures them (defaults apply only to missing entries).
EMPTY = {5: None, 11: None, 12: None, 14: None, 15: None}  # 14, 15: the worker tests them for truthiness


def _origin(name):
    i, j = map(int, name.split('_'))
    return [i*256 - 26880, j*256 - 9984]


def _node():
    node = shutil.which('node')
    if not node:
        raise SystemExit('worker-1-ground-repair needs Node >= 22.6 on PATH')
    major, minor = map(int, subprocess.check_output([node, '-p', 'process.versions.node'], text=True).split('.')[:2])
    if (major, minor) < (22, 6):
        raise SystemExit(f'worker-1-ground-repair needs Node >= 22.6, found {major}.{minor}')
    return node


def repair(tiles):
    """{name: result} from the Node runner; `tiles` maps name -> street paths."""
    payload = ''.join(json.dumps({'tile': name, 'origin': _origin(name), 'paths': paths}, separators=(',', ':')) + '\n'
                      for name, paths in tiles.items())
    out = subprocess.run([_node(), str(RUNNER)], input=payload, capture_output=True, text=True, check=False)
    if out.returncode:
        raise SystemExit(f'street_repair.mjs failed:\n{out.stderr[-2000:]}')
    results = [json.loads(line) for line in out.stdout.splitlines() if line]
    return {r['tile']: r for r in results}


def bake(streets, result):
    """New street lists with the repair stored, or None when the repair changes nothing."""
    if result['paths'] == streets[0] and not (result['added'] or result['flush'] or result['skip']):
        return None
    lists = list(streets)
    while len(lists) <= SKIP:
        lists.append(EMPTY.get(len(lists), []))
    lists[0] = result['paths']
    lists[ADDED], lists[FLUSH], lists[SKIP] = result['added'], result['flush'], result['skip']
    return lists


def apply(world, fix):
    world = Path(world)
    files = sorted(world.glob('*.glc'))
    tiles, read = {}, {}
    for path in files:
        data, start, size, collision = tile_json.read(path)
        if len(collision[1]) > ADDED:
            raise SystemExit(f'{path.name}: street lists already have {len(collision[1])} sections')
        tiles[path.stem] = collision[1][0]
        read[path.stem] = (path, data, start, size, collision)
    results = repair(tiles)
    changed = 0
    for name, (path, data, start, size, collision) in read.items():
        lists = bake(collision[1], results[name])
        if lists is None:
            continue
        collision[1] = lists
        tile_json.write(path, data, start, size, collision)
        changed += 1
    return f'{changed} of {len(files)} tiles repaired'
