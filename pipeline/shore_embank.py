"""Raise the ground under riverside streets that float over a low bank into an embankment (foundation repair P3-4).

Fix step for pipeline/fixes/zzz-shore-embank.json, run on all tiles of a built or published pack:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzz-shore-embank

Why: z-road-terrain-grade leaves a street more than `elevated` (3 m) above all the ground within 4 m alone, as a
flyover drawn without structure. Along the river that is mostly not a flyover: the street runs on a flood embankment
the DEM does not have (the riverside lane at 解放桥, 104_39, floats 6 m over a 145 m bank, its quay wall 9 m inland),
so the lane is a flat sheet over the bank and the river edge in front of it stays open.

Rule: the same grading as z-road-terrain-grade (its parameters and `skip` places), with one more case at grade: a
street pixel within `embankReach` m of water and more than `embankDeck` m from any bridge deck is graded even when
it is more than `elevated` m over the ground, up to `maxLift`. The ground under and beside it rises to the street
(streets never move), and zzz-water-quays, which runs after this step, walls the new high bank at the water.

It runs after zzz-regrade, on a pack graded by the current rule, and grades only those embankment pixels: the other
streets are not graded again (later steps such as zz-deck-end-refit may have lowered the ground beside them on
purpose). The lift is added to each tile's `.grade` record. Idempotent: a second run finds the embankments at grade
(no longer more than `elevated` m over the ground) and changes nothing.
"""
from pathlib import Path

import road_terrain_grade as rtg


def run(world, params=None):
    from fixes import load
    base = load('z-road-terrain-grade').get('params') or {}
    # restore=True: a tile graded before keeps its .grade record and this run's lift is added to it
    grade = rtg.Grade(world, {**base, **(params or {}), 'embankOnly': True}, restore=True)
    if grade.restored:
        raise SystemExit('zzz-shore-embank: tiles still graded under the 8 m rule; run zzz-regrade first')
    lifted = grade.raise_ground()
    grade.settle()
    stats = grade.write()
    return {'lifted': lifted, **stats}


def apply(world, fix):
    r = run(Path(world), fix.get('params'))
    if not r['tiles']:
        return 'every riverside street already at grade, nothing to do'
    return (f"{r['tiles']} tiles rewritten, {r['samples']} samples raised (max {r['maxLiftDm'] / 10} m), "
            f"{r['trees']} trees and {r['grass']} grass tufts moved")


if __name__ == '__main__':
    import argparse
    import json
    import sys
    sys.path.insert(0, str(Path(__file__).parent))
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    fix = json.loads((Path(__file__).parent / 'fixes/zzz-shore-embank.json').read_text())
    print(apply(parser.parse_args().world, fix))
