"""Ground the shops of seated buildings on the pack's own ground (docs/foundation-repair.md P1c).

Fix step for pipeline/fixes/zzzz-3-storefront-reground.json, after zzzz-1-building-seat and zzzz-2-building-clearance:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzzz-3-storefront-reground

building_seat.py lifts a building on a slope until its walls are no longer buried, and its props with it; a shop
on the low side then opens a storey above the street. The per-bay street levels (`g` of a city-upgrade override)
and the prop heights that go with them are what scripts/city-upgrade/ground-storefronts.ts computes from the drawn
ground, so this step runs that script in its --seat-out mode on the pack: overrides with no `g` yet are grounded,
and every change against the repository shards (the seat lifts included) is rewritten as the pack's seat tables.
The manifest's `seat` record gains `"reground":true`; a second run is a no-op. Node and the repository's npm
dependencies are needed (`npm ci`).
"""
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def apply(world, fix):
    """Fix step for fixes/zzzz-3-storefront-reground.json (see pipeline/fixes.py)."""
    env = {**os.environ, 'WORLD_DIR': str(Path(world).resolve())}
    if fix.get('params', {}).get('cache'):
        env['STREET_CACHE'] = str(Path(world).resolve() / fix['params']['cache'])
    done = subprocess.run(['node', '--import', 'tsx', 'scripts/city-upgrade/ground-storefronts.ts', '--seat-out'],
                          cwd=ROOT, env=env, capture_output=True, text=True, encoding='utf-8', check=False)
    if done.returncode:
        raise RuntimeError(f'ground-storefronts --seat-out failed:\n{done.stdout}\n{done.stderr}')
    lines = [line for line in done.stdout.splitlines() if 'seat tables' in line or 'already regrounded' in line]
    return lines[-1] if lines else 'done'


if __name__ == '__main__':
    import sys
    print(apply(sys.argv[1], {}))
