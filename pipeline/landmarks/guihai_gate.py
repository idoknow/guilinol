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
    # Centered cleanly in the 3.63 m corridor between bld#6 (wall x <= -1.42, roof overhang ~-1.02)
    # and bld#0 (wall x >= +2.21), stepped slightly forward (cz = +0.55, total offset 0.647 m < 1.0 m)
    # out of the dark corner pocket. Lower eaves stay inside [-0.80, +1.48] (>= 0.62 m clear of bld#6,
    # >= 0.73 m clear of bld#0) and upper eaves inside [-0.67, +1.35].
    cx = 0.34
    cz = 0.55
    col_xs = (-0.58, 1.26)
    col_zs = (cz - 0.64, cz + 0.64)

    for level in range(3):
        b.clear_level()
        detail = (level == 0)
        secs = 10 if level == 0 else (8 if level == 1 else 6)

        # 4 main vermilion timber columns on granite drum plinths
        for x in col_xs:
            for z in col_zs:
                b.column(x, z, 3.05, 0.12, plinth_h=0.42, sections=secs, collide=True)

        # Architrave tie-beams, decorative frieze & dougong brackets
        for z in col_zs:
            b.box((cx, 2.86, z), (2.06, 0.24, 0.22), 'timber_vermilion', collide=True)
            b.box((cx, 2.62, z), (1.84, 0.12, 0.16), 'timber_dark')
        for x in col_xs:
            b.box((x, 2.88, cz), (0.22, 0.22, 1.48), 'timber_vermilion', collide=True)
            if detail:
                for z in col_zs:
                    b.box((x, 2.70, z), (0.32, 0.16, 0.32), 'timber_dark')

        # Upper clerestory drum supporting the double-eave upper roof
        b.box((cx, 3.54, cz), (1.66, 0.70, 1.06), 'plaster_wall', collide=True)
        b.box((cx, 3.90, cz), (1.76, 0.14, 1.16), 'timber_vermilion')

        # Swept upturned double-eave grey tile hip roofs (x in [-0.80, +1.48], generous gap both sides)
        for part in swept_hip_roof(cx, 3.06, cz, 2.28, 2.02, 0.50, flare=0.20):
            b.add_mesh(part, collide=True)
        for part in swept_hip_roof(cx, 3.96, cz, 2.02, 1.62, 0.62, flare=0.23):
            b.add_mesh(part, collide=True)

        # Front & back crisp golden-lettered "桂海碑林" wood plaque (warm night glow, above 1.5 m slice)
        for side in (-1, 1):
            b.box((cx, 2.84, cz + side * 0.78), (1.76, 0.52, 0.07), 'timber_dark')
            b.box((cx, 2.84, cz + side * 0.825), (1.68, 0.44, 0.015), 'sign_guihai',
                  glow=True, yaw=(math.pi if side < 0 else 0.0))

        # Warm glowing palace lanterns hung on both sides of the portal (above 2.0 m)
        if level < 2:
            for side in (-1, 1):
                for lx in (-0.20, 0.88):
                    b.lantern(lx, 2.72, cz + side * 0.86, detail=detail)

        # Granite drum bollards clear of both neighbor corners (> 1.0 m clearance on both sides)
        if detail:
            for x in (-0.42, 1.10):
                b.stone_bollard(x, cz + 1.55, collide=True)

        b.commit_level(level)

    b.save(directory)


if __name__ == '__main__':
    build(sys.argv[1])
