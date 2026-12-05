"""Bake the street-worker patches into every tile (IDOK-1052, moved out of web/src/street-worker.ts).

Fix step for the `worker-<n>-<name>` files in pipeline/fixes/, run through

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only worker-1-ground-repair

The patches themselves stay the client's TypeScript, run by pipeline/street_repair.mjs under Node >= 22.6, so
the pack gets exactly what the street worker used to compute. File names keep the worker's execution order.

- `worker-1-ground-repair`: `repairStreetPaths` (web/src/ground-repair.ts, with merge-gaps.ts): crosswalk
  U-notches collapsed, split strips bridged across crossings, bare carriageway slots filled, the 解放东路 103_38
  median rebuilt and the 南环路 99_42 merge gaps closed.
- `worker-2-corner-pits`: `findCornerPits` (web/src/corner-pits.ts): sidewalk corners bitten by junction
  clearance circles are paved, asphalt outside a rounded kerb return.

Street list sections written (collision JSON, second element):
- `[0]` the repaired paths, same count and order (road beds, lower and platform ranges address them by index);
- `[21]` paths the repair adds (drawn after every original path, never lowered or platform);
- `[22]` flush paths (crossing aprons drawn without kerb walls);
- `[23]` kerb edges to skip, `[x1, z1, x2, z2]` chunk-local cm (repair and corner-pit seams);
- `[24]` corner pits, `[asphalt path, sidewalk path]` each.
Shorter lists are padded with each section's empty value. These classes have no params; `places` stays empty.
"""
import json
import shutil
import subprocess
from pathlib import Path

import tile_json

RUNNER = Path(__file__).with_name('street_repair.mjs')
ADDED, FLUSH, SKIP, PITS = 21, 22, 23, 24
# Empty value of each street section, as the client destructures them (defaults apply only to missing entries).
EMPTY = {5: None, 11: None, 12: None, 14: None, 15: None}  # 14, 15: the worker tests them for truthiness


def _origin(name):
    i, j = map(int, name.split('_'))
    return [i*256 - 26880, j*256 - 9984]


def _node():
    node = shutil.which('node')
    if not node:
        raise SystemExit('street-worker fixes need Node >= 22.6 on PATH')
    major, minor = map(int, subprocess.check_output([node, '-p', 'process.versions.node'], text=True).split('.')[:2])
    if (major, minor) < (22, 6):
        raise SystemExit(f'street-worker fixes need Node >= 22.6, found {major}.{minor}')
    return node


def run(stage, tiles):
    """{name: result} from the Node runner; `tiles` maps name -> street lists."""
    payload = ''.join(json.dumps({'tile': name, 'origin': _origin(name), 'streets': streets}, separators=(',', ':')) + '\n'
                      for name, streets in tiles.items())
    out = subprocess.run([_node(), str(RUNNER), stage], input=payload, capture_output=True, text=True, check=False)
    if out.returncode:
        raise SystemExit(f'street_repair.mjs failed:\n{out.stderr[-2000:]}')
    results = [json.loads(line) for line in out.stdout.splitlines() if line]
    return {r['tile']: r for r in results}


def _padded(streets, last):
    lists = list(streets)
    while len(lists) <= last:
        lists.append(EMPTY.get(len(lists), []))
    return lists


def _ground_repair(streets, result):
    if result['paths'] == streets[0] and not (result['added'] or result['flush'] or result['skip']):
        return None
    lists = _padded(streets, SKIP)
    lists[0] = result['paths']
    lists[ADDED], lists[FLUSH], lists[SKIP] = result['added'], result['flush'], result['skip']
    return lists


def _corner_pits(streets, result):
    if not result['pits']:
        return None
    lists = _padded(streets, PITS)
    skip = list(lists[SKIP])
    skip += [edge for edge in result['skip'] if edge not in skip]
    lists[SKIP], lists[PITS] = skip, result['pits']
    return lists


# fix name -> (runner stage, section the fix must not find filled yet, merge(streets, result) -> lists or None)
STAGES = {
    'worker-1-ground-repair': ('ground-repair', ADDED, _ground_repair),
    'worker-2-corner-pits': ('corner-pits', PITS, _corner_pits),
}


def apply(world, fix):
    stage, guard, merge = STAGES[fix['fix']]
    world = Path(world)
    files = sorted(world.glob('*.glc'))
    tiles, read = {}, {}
    for path in files:
        data, start, size, collision = tile_json.read(path)
        if len(collision[1]) > guard:
            raise SystemExit(f'{path.name}: street lists already have {len(collision[1])} sections')
        tiles[path.stem] = collision[1]
        read[path.stem] = (path, data, start, size, collision)
    results = run(stage, tiles)
    changed = 0
    for name, (path, data, start, size, collision) in read.items():
        lists = merge(collision[1], results[name])
        if lists is None:
            continue
        collision[1] = lists
        tile_json.write(path, data, start, size, collision)
        changed += 1
    return f'{changed} of {len(files)} tiles changed'
