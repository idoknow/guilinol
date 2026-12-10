"""Re-grade ground that was graded under the 8 m rule (foundation repair P2-1/P2-2/P2-5 on an anchored pack).

Fix step for pipeline/fixes/zzz-regrade.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzz-regrade

Why: z-road-terrain-grade now draws dry street tiles on a 4 m ground mesh (manifest `mesh: 4`), so the ground meets
the street within ~5 m instead of standing as a platform out to ~10 m, and presses the ground under sunken paths.
A pack whose grading already ran under the old 8 m rule (the anchor of the published world lists z-road-terrain-grade
and z-water-banks in `bakedFixes`) skips both steps, so the new rule would never reach it.

Rule: every dry tile that the grading would now refine but that still carries an old lift (a `grade` entry and no
`mesh` flag) gets its drawn ground back as it was before the lift (drawn less its `.grade` decimetres), then the
grading runs again with the current rule over the whole pack (road_terrain_grade.Grade with `restore`), and the
water banks (z-water-banks, same parameters) are raised again on top. Trees and grass follow the ground from where
they stand. A pack graded under the current rule has no such tile, so the step changes nothing there (a fresh replay
of every fix, the development pack).

Runs after every step that changes the ground or the streets (zzz-ground-nodata) and before zzz-settle-deck-ends and
the building steps (zzzz-*), which then see the re-graded ground.
"""
from pathlib import Path

import road_terrain_grade as rtg


def run(world, params=None):
    from fixes import load
    # the grading's own parameters (its `skip` places included), so the re-grade follows the same rule
    grade = rtg.Grade(world, {**(load('z-road-terrain-grade').get('params') or {}), **(params or {})}, restore=True)
    if not grade.restored:
        return None
    lifted = grade.raise_ground()
    grade.settle()
    pressed = grade.press()
    stats = grade.write()
    import water_banks
    banks = water_banks.apply(world, load('z-water-banks'))
    return {'restored': len(grade.restored), 'lifted': lifted, 'pressed': pressed, **stats, 'banks': banks}


def apply(world, fix):
    result = run(Path(world), fix.get('params'))
    if result is None:
        return 'no tile graded under the 8 m rule, nothing to do'
    return (f"{result['restored']} tiles re-graded from their original ground, {result['refined']} on the 4 m mesh, "
            f"{result['samples']} samples raised (max {result['maxLiftDm'] / 10} m), {result['pressed']} pressed under "
            f"sunken paths, {result['trees']} trees and {result['grass']} grass tufts moved; banks: {result['banks']}")


if __name__ == '__main__':
    import argparse
    import sys
    sys.path.insert(0, str(Path(__file__).parent))
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    print(apply(parser.parse_args().world, {}))
