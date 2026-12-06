"""Upgraded double-eave Guilin portal for Guihai Beilin / Longyin Gate (IDOK-398).

Respects neighboring procedural buildings in 105_41 (`bld#6` max localX = -1.42, `bld#0`
min localX = +2.21) and keeps the 1.5 m column footprint strictly aligned with OSM
`node/13680845704` (offset < 1 m) and >= 0.6 m clear of approach `way/1492966281`.
"""
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qixing_kit import QixingBuilder, swept_hip_roof


def build(directory):
    b = QixingBuilder('guihai_gate')
    # Centered in clear corridor between bld#6 (wall x <= -1.42, roof overhang ~-0.95)
    # and bld#0 (wall x >= +2.21). Eaves stay inside [-0.83, +1.79] so neither eaves nor
    # bollards ever clip or visually press against bld#6.
    cx = 0.48
    col_xs = (-0.64, 1.60)
    col_zs = (-0.74, 0.74)

    for level in range(3):
        b.clear_level()
        detail = (level == 0)
        secs = 10 if level == 0 else (8 if level == 1 else 6)

        # 4 main vermilion timber columns on granite drum plinths
        for x in col_xs:
            for z in col_zs:
                b.column(x, z, 3.05, 0.13, plinth_h=0.42, sections=secs, collide=True)

        # Architrave tie-beams, decorative frieze & dougong brackets
        for z in col_zs:
            b.box((cx, 2.86, z), (2.44, 0.24, 0.24), 'timber_vermilion', collide=True)
            b.box((cx, 2.62, z), (2.20, 0.12, 0.18), 'timber_dark')
        for x in col_xs:
            b.box((x, 2.88, 0.0), (0.24, 0.22, 1.72), 'timber_vermilion', collide=True)
            if detail:
                for z in col_zs:
                    b.box((x, 2.70, z), (0.34, 0.16, 0.34), 'timber_dark')

        # Upper clerestory drum supporting the double-eave upper roof
        b.box((cx, 3.55, 0.0), (1.96, 0.72, 1.24), 'plaster_wall', collide=True)
        b.box((cx, 3.92, 0.0), (2.06, 0.14, 1.34), 'timber_vermilion')

        # Swept upturned double-eave grey tile hip roofs (width 2.62 m -> x in [-0.83, +1.79])
        for part in swept_hip_roof(cx, 3.06, 0.0, 2.62, 2.26, 0.52, flare=0.22):
            b.add_mesh(part, collide=True)
        for part in swept_hip_roof(cx, 3.98, 0.0, 2.36, 1.82, 0.64, flare=0.25):
            b.add_mesh(part, collide=True)

        # Front & back golden-lettered "桂海碑林" wood plaque (warm night glow, above 1.5 m slice)
        for side in (-1, 1):
            b.box((cx, 2.84, side * 0.89), (1.64, 0.48, 0.07), 'timber_dark')
            b.box((cx, 2.84, side * 0.935), (1.54, 0.40, 0.015), 'sign_guihai',
                  glow=True, yaw=(math.pi if side < 0 else 0.0))

        # Warm glowing palace lanterns hung on both sides of the portal (above 2.0 m)
        if level < 2:
            for side in (-1, 1):
                for lx in (-0.22, 1.18):
                    b.lantern(lx, 2.72, side * 0.96, detail=detail)

        # Granite drum bollards clear of bld#6 wall corner (x >= -0.52 gives ~1.0 m clearance!)
        if detail:
            for x in (-0.52, 1.48):
                b.stone_bollard(x, 1.75, collide=True)

        b.commit_level(level)

    b.save(directory)


if __name__ == '__main__':
    build(sys.argv[1])
