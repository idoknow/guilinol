"""Unit tests for pipeline/cuizhu_underpass.py and Guilin Station underpass clearance (IDOK-723)."""
import copy
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import cuizhu_underpass
import fixes
import tile_json
from landmarks.guilin_station import underpass_roof


def _write_glc(path: Path, collision: list) -> None:
    packed = json.dumps(collision, separators=(',', ':')).encode()
    header = bytearray(24 + 16900)
    header[:4] = b'GL04'
    struct.pack_into('<3I', header, 4, 0, 0, len(packed))
    path.write_bytes(gzip.compress(bytes(header) + packed, compresslevel=5, mtime=0))


def _make_tunnel(way, nodes, p0, p1, half_width, open_cut=False):
    dx, dz = p1[0] - p0[0], p1[2] - p0[2]
    length = (dx * dx + dz * dz) ** 0.5
    return {
        'way': way,
        'nodes': list(nodes),
        'portals': [list(p0), list(p1)],
        'length': length,
        'halfWidth': half_width,
        'clearance': 4.5,
        'approach': 0,
        'openCut': open_cut,
        'openEnds': [length, 0] if open_cut else [0, 0],
        'mouths': [True, True],
        'pairedWidth': None,
        'stations': [[0.0, p0[1]], [length, p1[1]]],
    }


class CuizhuUnderpassTest(unittest.TestCase):
    def test_fix_file_validates_and_rejects_bad_params(self):
        fix = fixes.load('cuizhu-underpass')
        cuizhu_underpass.check(fix)

        bad_hw = copy.deepcopy(fix)
        bad_hw['places'][0]['params']['chords'][0]['halfWidth'] = 20.0
        with self.assertRaises(fixes.FixError):
            cuizhu_underpass.check(bad_hw)

        bad_bounds = copy.deepcopy(fix)
        bad_bounds['places'][0]['params']['railGallery']['bounds'] = [-2200.0, 1913.0, -2300.0, 1947.2]
        with self.assertRaises(fixes.FixError):
            cuizhu_underpass.check(bad_bounds)

    def test_apply_resizes_chords_flags_rails_and_is_idempotent(self):
        fix = fixes.load('cuizhu-underpass')
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            # Synthetic 96_46 tile (-2304, 1792) with two overlapping bores, an approach, and rails.
            ox, oz = -2304, 1792
            bore_n = _make_tunnel(680548455, [11652039197, 11652039192],
                                  [-2208.17, 149.49, 1927.28], [-2302.65, 148.88, 1926.55], 9.0, False)
            approach_n = _make_tunnel(815082645, [11652039192, 7613466320],
                                      [-2302.65, 148.88, 1926.55], [-2357.07, 147.50, 1929.01], 3.532, True)
            bore_s = _make_tunnel(680548451, [11652039188, 11652039202],
                                  [-2301.28, 148.88, 1934.18], [-2208.02, 149.46, 1933.77], 9.0, False)
            tunnels = [bore_n, approach_n, bore_s]
            cuizhu_underpass._rebuild_joints_for_nodes(tunnels, {11652039192})

            streets = [[] for _ in range(16)]
            streets[15] = [
                [-2208.17 - ox, 1927.28 - oz, -2302.65 - ox, 1926.55 - oz, 9.0, 149.49, 148.88, False],
                [-2301.28 - ox, 1934.18 - oz, -2208.02 - ox, 1933.77 - oz, 9.0, 148.88, 149.46, False],
            ]
            # Rail 0: RESERVED non-BRIDGE inside Cuizhu bounds -> GALLERY (32 -> 160).
            # Rail 1: RESERVED ELECTRIC non-BRIDGE inside bounds -> 36 -> 164.
            # Rail 2: RESERVED south of bounds (z=1950..1956) -> stays 32.
            # Rail 3: RESERVED BRIDGE inside bounds (z=1920..1926) -> clears BRIDGE, sets GALLERY (33 -> 160).
            rails = [
                [4400.0, 14100.0, 15380.0, 4450.0, 14800.0, 15380.0, 1000, 32, 0],
                [6000.0, 13800.0, 15380.0, 6080.0, 14600.0, 15380.0, 2000, 36, 0],
                [4500.0, 15800.0, 15380.0, 4560.0, 16400.0, 15380.0, 3000, 32, 0],
                [4300.0, 12800.0, 15380.0, 4350.0, 13400.0, 15380.0, 4000, 33, 0],
            ]
            collision = [[], streets, [], [], rails]
            glc = world / '96_46.glc'
            _write_glc(glc, collision)

            manifest = {
                'version': 4,
                'chunks': [{'file': '96_46.glc', 'x': ox, 'z': oz, 'bytes': glc.stat().st_size}],
                'tunnels': tunnels,
            }
            (world / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')) + '\n')

            summary = cuizhu_underpass.apply(world, fix)
            self.assertIn('resized 3 tunnel chords', summary)
            self.assertIn('flagged 3 rail gallery segments', summary)

            m_after = json.loads((world / 'manifest.json').read_text())
            hws = {t['way']: t['halfWidth'] for t in m_after['tunnels']}
            self.assertAlmostEqual(hws[680548455], 2.831)
            self.assertAlmostEqual(hws[815082645], 2.831)
            self.assertAlmostEqual(hws[680548451], 2.832)

            _, _, _, col_after = tile_json.read(glc)
            self.assertAlmostEqual(col_after[1][15][0][4], 2.831)
            self.assertAlmostEqual(col_after[1][15][1][4], 2.832)
            self.assertEqual([r[7] for r in col_after[4]], [160, 164, 32, 160])

            # Second run must be byte-identical.
            m_bytes = (world / 'manifest.json').read_bytes()
            glc_bytes = glc.read_bytes()
            summary2 = cuizhu_underpass.apply(world, fix)
            self.assertIn('already clean', summary2)
            self.assertEqual((world / 'manifest.json').read_bytes(), m_bytes)
            self.assertEqual(glc.read_bytes(), glc_bytes)

    def test_guilin_station_underpass_roof_bounds(self):
        # Center of IDOK-723 / IDOK-724 underpass must return slab elevation > 153.4 m.
        roof_723 = underpass_roof(-2257.5, 1937.3)
        roof_724 = underpass_roof(-2246.8, 1918.2)
        self.assertIsNotNone(roof_723)
        self.assertIsNotNone(roof_724)
        self.assertGreater(roof_723, 153.4)
        self.assertGreater(roof_724, 153.4)
        # Outside underpass (north platform hall / south embankment) must return None.
        self.assertIsNone(underpass_roof(-2250.0, 1850.0))
        self.assertIsNone(underpass_roof(-2250.0, 1960.0))
