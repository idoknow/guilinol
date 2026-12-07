"""Upgraded Guilin garden gateway for Seven Star Park Tuofeng Gate (IDOK-398).

Eliminates the previous 0.75 m roof/post penetration into neighboring building `bld#11`
(max localX = -1.70) by placing the west column line at localX = -1.35 and keeping all
eaves >= -1.60, while maintaining > 1.1 m clearance from OSM `way/246520681` and
`way/191185437` and exact anchor alignment with `node/2017845057`.
"""
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from qixing_kit import QixingBuilder, swept_hip_roof


def build(directory):
    b = QixingBuilder('qixing_tuofeng_gate')
    # Three-bay traditional park portal:
    # - Main pedestrian bay: x in [-1.35, +2.10] (center +0.375, spans OSM approach at x=0 cleanly)
    # - East side bay:       x in [+2.10, +5.65] (with low garden stone parapet & map board)
    # All geometry stays >= -1.60 in localX so it clears bld#11 (max localX = -1.70).
    col_xs = (-1.35, 2.10, 5.65)
    col_zs = (-1.15, 1.15)
    main_cx = 0.375
    side_cx = 3.875

    for level in range(3):
        b.clear_level()
        detail = (level == 0)
        secs = 10 if level == 0 else (8 if level == 1 else 6)

        # 6 vermilion round columns on carved granite drum plinths
        for x in col_xs:
            top_h = 4.05 if x < 3.0 else 3.35
            for z in col_zs:
                b.column(x, z, top_h, 0.15, plinth_h=0.46, sections=secs, collide=True)

        # Tie beams & dougong brackets across main bay and east wing
        for z in col_zs:
            b.box((main_cx, 3.86, z), (3.76, 0.28, 0.26), 'timber_vermilion', collide=True)
            b.box((main_cx, 3.55, z), (3.44, 0.14, 0.20), 'timber_dark')
            b.box((side_cx, 3.18, z), (3.62, 0.24, 0.24), 'timber_vermilion', collide=True)
            b.box((side_cx, 2.94, z), (3.34, 0.12, 0.18), 'timber_dark')
        for x in col_xs:
            beam_y = 3.88 if x < 3.0 else 3.20
            b.box((x, beam_y, 0.0), (0.26, 0.24, 2.58), 'timber_vermilion', collide=True)
            if detail:
                for z in col_zs:
                    b.box((x, beam_y - 0.22, z), (0.38, 0.18, 0.38), 'timber_dark')

        # Main bay raised double-eave hipped pavilion roof (eave x in [-1.60, +2.35], clears bld#11!)
        b.box((main_cx, 4.46, 0.0), (3.10, 0.68, 1.65), 'plaster_wall', collide=True)
        for part in swept_hip_roof(main_cx, 4.04, 0.0, 3.94, 3.18, 0.62, flare=0.26):
            b.add_mesh(part, collide=True)
        for part in swept_hip_roof(main_cx, 4.82, 0.0, 3.56, 2.52, 0.88, flare=0.30):
            b.add_mesh(part, collide=True)

        # East wing lower swept grey-tile roof (x in [+2.02, +6.08])
        for part in swept_hip_roof(side_cx + 0.12, 3.36, 0.0, 4.02, 2.98, 0.68, flare=0.24):
            b.add_mesh(part, collide=True)

        # Front & back golden-lettered "七星景区 · 驼峰门" plaque on main bay (soft warm night glow)
        for side in (-1, 1):
            b.box((main_cx, 3.74, side * 1.31), (2.56, 0.62, 0.08), 'timber_dark')
            b.box((main_cx, 3.74, side * 1.36), (2.42, 0.52, 0.015), 'sign_tuofeng',
                  glow=True, yaw=(math.pi if side < 0 else 0.0))

        # Warm glowing palace lanterns under eaves (anchored cleanly into roof soffit)
        if level < 2:
            for side in (-1, 1):
                for lx in (-0.65, 1.40, 3.88):
                    ly = 3.58 if lx < 2.0 else 3.04
                    b.lantern(lx, ly, side * 1.38, detail=detail, rod_up=0.58)

        # Low carved granite planter / parapet under east wing (h = 0.85 m < 1.5 m slice!)
        # + vehicle-blocking stone bollards flanking main path + park bench
        if detail:
            b.grounded_box(side_cx, 0.0, 2.65, 0.72, 0.68, 'granite_light', collide=True)
            b.grounded_box(side_cx, 0.0, 2.40, 0.48, 0.74, 'foliage_bed', collide=False)
            for bx in (-1.20, 1.95):
                b.stone_bollard(bx, 2.35, collide=True)
            b.stone_bench(4.0, 2.55, yaw=0.0, length=1.80, collide=True)

        b.commit_level(level)

    b.save(directory)


if __name__ == '__main__':
    build(sys.argv[1])
