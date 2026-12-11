"""Format checks for pipeline/fixes/*.json and the bakedFixes marker (IDOK-931)."""
import copy
import json
import unittest

import fixes
from test_airport_frontage import AirportFrontageTest  # noqa: F401 (discovered by unittest)
from test_cuizhu_underpass import CuizhuUnderpassTest  # noqa: F401 (discovered by unittest)
from test_peak_setbacks import PeakSetbacksTest  # noqa: F401 (discovered by unittest)
from test_qixing_fixes import QixingBridgeLandingsTest  # noqa: F401 (discovered by unittest)
from test_road_depressions import RoadDepressionsTest  # noqa: F401 (discovered by unittest)


def place(**extra):
    base = {'id': 'demo-place', 'issue': 'IDOK-1', 'note': '示例', 'osm': 'way/1'}
    base.update(extra)
    return base


def fix(**extra):
    base = {'fix': 'demo', 'class': 'B', 'step': 'bridge_landings', 'summary': '示例', 'places': [place()]}
    base.update(extra)
    return base


class FixFilesTest(unittest.TestCase):
    def test_check_without_utf8_mode(self):
        import os
        import subprocess
        import sys
        result = subprocess.run(
            [sys.executable, '-X', 'utf8=0', '-X', 'warn_default_encoding',
             '-W', 'error::EncodingWarning', fixes.__file__, 'check'],
            env={**os.environ, 'PYTHONIOENCODING': 'utf-8'},
            capture_output=True, encoding='utf-8')
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_repository_files_are_valid_and_registered(self):
        self.assertEqual(fixes.check(), sorted(p.stem for p in fixes.DIR.glob('*.json')))
        self.assertLessEqual(fixes.ANCHORED, set(fixes.check()))

    def test_valid_shapes(self):
        fixes.validate(fix(), 'demo')
        poly = {'type': 'Polygon', 'coordinates': [[[110.28, 25.28], [110.29, 25.28], [110.29, 25.29], [110.28, 25.28]]]}
        fixes.validate(fix(places=[place(geometry=poly)]), 'demo')
        world = {'type': 'LineString', 'coordinates': [[-549.07, -3299.77], [-559.26, -3244.98]]}
        fixes.validate(fix(crs='world', places=[place(geometry=world, tiles=['101_42'], params={'width': 3})]), 'demo')
        fixes.validate(fix(**{'class': 'A'}, params={'minWidth': 1.9}, places=[]), 'demo')

    def test_rejects(self):
        bad = [
            fix(fix='other'),                                   # name mismatch
            fix(**{'class': 'C'}),                              # C stays in the client
            fix(step='no_such_step'),
            fix(places=[]),                                     # B without places
            fix(places=[place(), place()]),                     # duplicate id
            fix(places=[place(id='Demo_Place')]),
            fix(places=[place(issue='#12')]),
            fix(places=[place(note='')]),
            fix(places=[{'id': 'x', 'issue': 'IDOK-1', 'note': 'n'}]),   # no geometry, no osm
            fix(places=[place(geometry={'type': 'Point', 'coordinates': [25.28, 110.3]})]),  # lat/lon swapped
            fix(places=[place(geometry={'type': 'Point', 'coordinates': [-549.0, -3299.0]})]),  # metres as lonlat
            fix(places=[place(colour='red')]),                  # unknown key
            fix(extra=1),
        ]
        for case in bad:
            with self.subTest(case=json.dumps(case, ensure_ascii=False)[:120]):
                with self.assertRaises(fixes.FixError):
                    fixes.validate(copy.deepcopy(case), 'demo')

    def test_marker_keeps_manifest_bytes(self):
        text = '{"version":4,"chunks":[{"file":"0_0.glc","bytes":12}]}\n'
        once = fixes.mark_baked(text, 'block-lifts')
        self.assertEqual(once, '{"version":4,"chunks":[{"file":"0_0.glc","bytes":12}],"bakedFixes":["block-lifts"]}\n')
        twice = fixes.mark_baked(once, 'bridge-landings')
        self.assertEqual(fixes.baked(twice), ['block-lifts', 'bridge-landings'])
        self.assertEqual(fixes.mark_baked(twice, 'block-lifts'), twice)
        self.assertEqual(twice.replace(',"bakedFixes":["block-lifts","bridge-landings"]', ''), text)


class ManifestPathsTest(unittest.TestCase):
    def test_paths_outside_the_world_are_refused(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp) / 'world'
            world.mkdir()
            good = {'chunks': [{'file': '1_2.glc', 'grade': '1_2.grade', 'grass': 'grass/1_2.bin'}],
                    'overview': {'heights': {'file': 'overview.i16'}}, 'landmarks': [{'file': 'landmarks/a.glb'}]}
            fixes.check_paths(world, good)
            self.assertEqual(len(fixes.manifest_paths(good)), 5)
            (world / 'out').symlink_to(Path(tmp))
            for bad in ('../1_2.glc', '/etc/passwd', 'a/../../1_2.glc', 'out/1_2.glc'):
                for where in (lambda m: m['chunks'][0].__setitem__('file', bad),
                              lambda m: m['chunks'][0].__setitem__('grass', bad),
                              lambda m: m['overview']['heights'].__setitem__('file', bad)):
                    manifest = copy.deepcopy(good)
                    where(manifest)
                    with self.assertRaises(fixes.FixError, msg=bad):
                        fixes.check_paths(world, manifest)

    def test_apply_refuses_the_pack_before_running_a_step(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            text = '{"chunks":[{"x":0,"z":0,"file":"../elsewhere.glc","bytes":1}]}'
            (world / 'manifest.json').write_text(text, encoding='utf-8')
            with self.assertRaises(fixes.FixError):
                fixes.apply(world, only=['zzzz-2b-wall-foot'])
            self.assertEqual((world / 'manifest.json').read_text(encoding='utf-8'), text)


class BlockLiftsTest(unittest.TestCase):
    def test_tile_selection_keeps_declared_missing_file_an_error(self):
        import tempfile
        from pathlib import Path
        import tile_json
        with tempfile.TemporaryDirectory() as directory:
            world = Path(directory)
            (world/'manifest.json').write_text(
                '{"chunks":[{"file":"1_1.glc"}]}', encoding='utf-8')
            with self.assertRaises(FileNotFoundError):
                tile_json.in_pack(world/'1_1.glc')
            self.assertFalse(tile_json.in_pack(world/'2_2.glc'))

    def test_place_fix_selection_uses_tiles_and_geometry(self):
        manifest = {'chunks': [{'file': '0_0.glc', 'x': 0, 'z': 0}]}
        self.assertFalse(fixes.has_place_in_pack(fixes.load('block-lifts-feihu-pit'), manifest))
        self.assertTrue(fixes.has_place_in_pack(
            fix(places=[place(tiles=['0_0'])]), manifest))
        self.assertFalse(fixes.has_place_in_pack(
            fix(places=[place(tiles=['99_99'])]), manifest))
        self.assertTrue(fixes.has_place_in_pack(
            fix(crs='world', places=[place(geometry={'type': 'Point', 'coordinates': [256, 128]})]), manifest))

    def test_absent_place_preserves_pack_and_city_upgrade(self):
        import contextlib
        import io
        import tempfile
        from pathlib import Path
        import block_lifts
        with tempfile.TemporaryDirectory() as directory:
            world = Path(directory)
            path = world/'manifest.json'
            original = '{"name":"桂林","chunks":[]}\n'.encode('utf-8')
            path.write_bytes(original)
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                summary = block_lifts.apply(
                    world, fixes.load('block-lifts-feihu-pit'),
                    city_upgrade=world/'city-upgrade-not-in-pack')
            self.assertIn('skipped (not in pack)', output.getvalue())
            self.assertEqual(summary, '0 blocks')
            self.assertEqual(path.read_bytes(), original)


class VergeNotchTest(unittest.TestCase):
    def test_apply_skips_absent_tile_and_rejects_declared_missing_file(self):
        import tempfile
        from pathlib import Path
        import verge_notches
        selected = copy.deepcopy(fixes.load('verge-notches'))
        selected['places'] = [selected['places'][0]]
        selected['places'][0]['tiles'] = ['0_0']
        with tempfile.TemporaryDirectory() as directory:
            world = Path(directory)
            manifest = world/'manifest.json'
            manifest.write_text('{"chunks":[]}', encoding='utf-8')
            self.assertEqual(verge_notches.apply(world, selected), '0 bites closed')
            manifest.write_text('{"chunks":[{"file":"0_0.glc"}]}', encoding='utf-8')
            with self.assertRaises(FileNotFoundError):
                verge_notches.apply(world, selected)

    def test_close_once(self):
        import verge_notches
        notch = fixes.load('verge-notches')['places'][0]['params']
        verge = [4, [[4616, 18665], [3927, 21035], [4139, 21096], notch['ends'][1], notch['verge'][1],
                     notch['verge'][0], notch['ends'][0], [4827, 18727]]]
        cycle = [5, [notch['ends'][0], notch['cycle'][0], notch['cycle'][1], notch['ends'][1],
                     [4139, 21096], [4422, 21196], [5051, 19031], [4827, 18727]]]
        rows = [[1, 0, 0, 0, 30]]
        paths, decor, changed = verge_notches.close([verge, cycle], rows, notch)
        self.assertTrue(changed)
        self.assertEqual([len(p[1]) for p in paths], [6, 6])
        self.assertEqual([d[0] for d in decor[1:]], [5, 5, 5, 5])
        again = verge_notches.close(paths, decor, notch)
        self.assertEqual(again, (paths, decor, False))
        self.assertEqual(verge_notches.close([verge], rows, notch), ([verge], rows, False))


class RonghuMouthPlazaTest(unittest.TestCase):
    def test_pave_once(self):
        import ronghu_mouth_plaza as step
        geometry = {'type': 'Polygon', 'coordinates': [
            [[-1196, 393], [-1130.6, 389], [-1134.6, 397], [-1196, 393]],
            [[-1180.6, 403.68], [-1180.6, 404.88], [-1179.4, 404.88], [-1179.4, 403.68]]]}
        rings = step.ring_cm(geometry, step._origin('100_40'))
        self.assertEqual(rings[0], [[8400, 13700], [14940, 13300], [14540, 14100]])
        self.assertEqual(len(rings), 2)
        skip = [[14164, 14800, 13917, 15099]]
        streets, changed = step.pave([[0, [[0, 0], [1, 0], [1, 1]]]], rings, skip)
        self.assertTrue(changed)
        self.assertEqual(len(streets), 24)
        for i in step.EMPTY_NULL - {27}:
            self.assertIsNone(streets[i])
        self.assertEqual(streets[21], [[1, *rings]])
        self.assertEqual(streets[23], skip)
        for edge in streets[23]:
            self.assertEqual(len(edge), 4)
            self.assertTrue(all(isinstance(v, int) for v in edge))
        self.assertEqual(step.pave(streets, rings, skip), (streets, False))


if __name__ == '__main__':
    unittest.main()


class EditorStepsTest(unittest.TestCase):
    """landmark-moves and map-marks, the two fixes the world editor writes (IDOK-932)."""

    def world(self, manifest):
        import tempfile
        from pathlib import Path
        folder = Path(tempfile.mkdtemp())
        (folder/'manifest.json').write_text(json.dumps(manifest, separators=(',', ':'))+'\n', encoding='utf-8', newline='')
        return folder

    def test_landmark_move(self):
        import landmark_moves
        from common import xz2ll
        solid = [[1.0, 9.0, [[110.0, 200.0], [100.0, 210.0]]]]
        folder = self.world({'version': 4, 'landmarks': [
            {'id': 'demo_hall', 'position': [100.0, 150.0, 200.0], 'rotation': 0, 'solid': solid},
            {'id': 'other', 'position': [0.0, 0.0, 0.0], 'rotation': 0}]})
        lat, lon = xz2ll(110.0, 205.0)
        move = fix(fix='landmark-moves', step='landmark_moves', places=[
            place(id='demo-hall', osm=None, geometry={'type': 'Point', 'coordinates': [lon, lat]},
                  params={'landmark': 'demo_hall', 'rotation': 90, 'dy': -0.5}),
            place(id='gone', osm=None, geometry={'type': 'Point', 'coordinates': [lon, lat]}, params={'landmark': 'gone'})])
        for p in move['places']:
            del p['osm']
        fixes.validate(move, 'landmark-moves')
        summary = landmark_moves.apply(folder, move)
        self.assertIn('not in this pack: gone', summary)
        manifest = json.loads((folder/'manifest.json').read_text(encoding='utf-8'))
        hall, other = manifest['landmarks']
        self.assertAlmostEqual(hall['position'][0], 110.0, places=3)
        self.assertAlmostEqual(hall['position'][2], 205.0, places=3)
        self.assertEqual(hall['position'][1], 149.5)
        self.assertEqual(hall['rotation'], 90.0)
        # (10, 0) local east, turned 90° about y → (0, -10): ten metres north of the new anchor
        self.assertEqual(hall['solid'][0][:2], [0.5, 8.5])
        self.assertAlmostEqual(hall['solid'][0][2][0][0], 110.0, places=1)
        self.assertAlmostEqual(hall['solid'][0][2][0][1], 195.0, places=1)
        self.assertEqual(other['position'], [0.0, 0.0, 0.0])

    def test_landmark_move_cap(self):
        import landmark_moves
        entry = {'id': 'far', 'position': [0.0, 0.0, 0.0], 'rotation': 0}
        with self.assertRaises(landmark_moves.MoveError):
            landmark_moves.move_entry(entry, 80.0, 0.0)

    def test_map_marks(self):
        import map_marks
        folder = self.world({'version': 4, 'marks': [{'id': 'stale'}]})
        marks = fix(fix='map-marks', step='map_marks', places=[
            place(id='photo-1', geometry={'type': 'Point', 'coordinates': [110.29, 25.28]},
                  params={'kind': 'photo', 'name': ' 象山 ', 'yaw': 370})])
        del marks['places'][0]['osm']
        fixes.validate(marks, 'map-marks')
        self.assertEqual(map_marks.apply(folder, marks), 'marks: photo 1')
        (mark,) = json.loads((folder/'manifest.json').read_text(encoding='utf-8'))['marks']
        self.assertEqual((mark['id'], mark['kind'], mark['name'], mark['yaw'], mark['radius']), ('photo-1', 'photo', '象山', 10.0, 6.0))
        self.assertAlmostEqual(mark['z'], 0.0, places=1)
        bad = copy.deepcopy(marks)
        bad['places'][0]['params']['kind'] = 'weapon'
        with self.assertRaises(map_marks.MarkError):
            map_marks.marks(bad)


class LegacyHiddenTest(unittest.TestCase):
    def test_fix_matches_client_table(self):
        from pathlib import Path
        table = json.loads((Path(__file__).parents[1]/'web/src/legacy-hidden.json').read_text(encoding='utf-8'))
        fix = fixes.load('legacy-hidden')
        self.assertEqual({p['params']['landmark']: p['params']['parts'] for p in fix['places']}, table)

    def test_marks_matching_seeds_only(self):
        import gzip
        import struct
        import tempfile
        from pathlib import Path
        import legacy_hidden_parts
        folder = Path(tempfile.mkdtemp())
        parts = json.dumps([[[0, 0, [], 1, 1, 11], [0, 0, [], 1, 1, 22], [0, 0, [], 1, 1, 33]], []]).encode()
        head = b'GL04' + struct.pack('<3I', 0, 0, len(parts)) + bytes(8 + 16900)
        (folder/'0_0.glc').write_bytes(gzip.compress(head + parts))
        manifest = {'landmarks': [{'id': 'late'}], 'chunks': [{'x': 0, 'z': 0, 'file': '0_0.glc', 'bytes': 9}]}
        (folder/'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8', newline='')
        fix = {'places': [{'params': {'landmark': 'late', 'parts': {'0,0': [[0, 11], [1, 99], [2, 33]]}}},
                          {'params': {'landmark': 'absent', 'parts': {'0,0': [[1, 22]]}}}]}
        self.assertEqual(legacy_hidden_parts.apply(folder, fix), '2 parts hidden in 1 tiles')
        text = (folder/'manifest.json').read_text(encoding='utf-8')
        self.assertIn('"file":"0_0.glc","bytes":9,"hiddenParts":[0,2]}', text)
        legacy_hidden_parts.apply(folder, fix)
        self.assertEqual((folder/'manifest.json').read_text(encoding='utf-8'), text)


class JiefangFootwaysTest(unittest.TestCase):
    def test_clip_and_lower_idempotent(self):
        import gzip
        import struct
        import tempfile
        from pathlib import Path
        import jiefang_footways
        import tile_json
        folder = Path(tempfile.mkdtemp())
        # Index 0: overlapping kind-0 carriageway (must remain untouched)
        # Index 1: kind-1 footway extending through clip box [0..10, 0..10] to z=20 (trimmed to z=10..20)
        # Index 2: kind-1 sliver wholly inside clip box (deleted)
        # Index 3: lower-road kind-0 path at lower[0]=3 (untouched, shifted to index 2; roadbeds remapped)
        road = [0, [[0, 0], [500, 0], [500, 1000], [0, 1000]]]
        footway = [1, [[100, 0], [400, 0], [400, 2000], [100, 2000]]]
        sliver = [1, [[100, 100], [120, 100], [120, 500], [100, 500]]]
        tactile_stub = [6, [[130, 100], [160, 100], [160, 500], [130, 500]]]
        lower_road = [0, [[100, 100], [400, 100], [400, 500], [100, 500]]]
        ctrl = [145000, [3000] * (35 * 35)]
        collision = [[], [[road, footway, sliver, tactile_stub, lower_road], [], [], [], [], ctrl, [], [], [], [], [], [4]]]
        payload = json.dumps(collision, separators=(',', ':')).encode()
        head = b'GL04' + struct.pack('<3I', 0, 0, len(payload)) + bytes(8 + 16900)
        (folder / '0_0.glc').write_bytes(gzip.compress(head + payload))
        # Neighbouring tile at x=-256 shares the B-spline halo column x=0 (col 33).
        nb_col = [[], [[], [], [], [], [], [145000, [3000] * (35 * 35)]]]
        nb_pay = json.dumps(nb_col, separators=(',', ':')).encode()
        nb_head = b'GL04' + struct.pack('<3I', 0, 0, len(nb_pay)) + bytes(8 + 16900)
        (folder / '-1_0.glc').write_bytes(gzip.compress(nb_head + nb_pay))
        manifest = {'version': 7, 'chunks': [
            {'x': 0, 'z': 0, 'file': '0_0.glc', 'bytes': 9, 'roadbeds': [0, -5]},
            {'x': -256, 'z': 0, 'file': '-1_0.glc', 'bytes': 9},
        ]}
        (folder / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8', newline='')
        fix_data = {
            'fix': 'z-jiefang-footways', 'class': 'B', 'step': 'jiefang_footways',
            'summary': 'test', 'crs': 'world',
            'places': [{
                'id': 'demo', 'issue': 'IDOK-666', 'note': 'test', 'osm': 'way/1', 'tiles': ['0_0'],
                'geometry': {'type': 'Polygon', 'coordinates': [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]},
                'params': {'bspline': [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]], 'floor': 145.6},
            }],
        }
        fixes.validate(fix_data, 'z-jiefang-footways')
        jiefang_footways.check(fix_data)
        summary = jiefang_footways.apply(folder, fix_data)
        self.assertIn('3 footway paths clipped', summary)
        self.assertIn('across 2 tiles', summary)
        _, _, _, after = tile_json.read(folder / '0_0.glc')
        self.assertEqual(len(after[1][0]), 3)           # road kept, footway trimmed, sliver+tactile dropped, lower_road kept
        self.assertEqual(after[1][0][0], road)          # kind-0 road untouched
        trimmed = after[1][0][1]
        self.assertEqual(trimmed[0], 1)
        self.assertEqual(len(trimmed[1]), 4)            # clean unjittered rectangle (no 1 cm ear-clipping slivers)
        self.assertEqual((min(p[0] for p in trimmed[1]), max(p[0] for p in trimmed[1])), (100, 400))
        self.assertEqual((min(p[1] for p in trimmed[1]), max(p[1] for p in trimmed[1])), (1000, 2000))
        skip_edges = after[1][23]
        self.assertEqual(len(skip_edges), 1)            # transverse cut edge suppressed in repairSkip
        self.assertEqual(
            {tuple(skip_edges[0][:2]), tuple(skip_edges[0][2:])},
            {(100, 1000), (400, 1000)},
        )
        self.assertEqual(after[1][11][0], 2)            # lower[0] shifted down by 2
        updated = json.loads((folder / 'manifest.json').read_text(encoding='utf-8'))
        self.assertEqual(updated['chunks'][0]['roadbeds'], [0, -3])  # protected index 4 remapped to 2 (-3)
        self.assertEqual(after[1][5][1][1 * 35 + 1], 600)   # (0, 0) inside bspline clamped to 145.6 m
        self.assertEqual(after[1][5][1][4 * 35 + 4], 3000)  # (24, 24) outside bspline untouched
        _, _, _, nb_after = tile_json.read(folder / '-1_0.glc')
        self.assertEqual(nb_after[1][5][1][1 * 35 + 33], 600)  # shared halo node (0, 0) synced on neighbour tile
        self.assertEqual(jiefang_footways.apply(folder, fix_data),
                         '0 footway paths clipped, 0 B-spline nodes lowered across 0 tiles')

    def test_anchor_replay_order_after_worker_repairs(self):
        import gzip
        import struct
        import tempfile
        from pathlib import Path
        from unittest import mock
        import jiefang_footways
        import street_repair
        import tile_json

        # Must sort after worker-9-yangqiao-deck so writing streets[23] never trips worker-1's len<=21 guard.
        names = fixes.names()
        self.assertIn('z-jiefang-footways', names)
        self.assertIn('worker-9-yangqiao-deck', names)
        self.assertGreater(names.index('z-jiefang-footways'), names.index('worker-9-yangqiao-deck'))
        self.assertGreater(names.index('z-jiefang-footways'), names.index('worker-1-ground-repair'))

        # Replay worker-1-ground-repair then z-jiefang-footways in fixes.names() order on an unbaked 12-section tile.
        folder = Path(tempfile.mkdtemp())
        footway = [1, [[100, 0], [400, 0], [400, 2000], [100, 2000]]]
        ctrl = [145000, [3000] * (35 * 35)]
        collision = [[], [[footway], [], [], [], [], ctrl, [], [], [], [], [], None]]
        self.assertEqual(len(collision[1]), 12)
        payload = json.dumps(collision, separators=(',', ':')).encode()
        head = b'GL04' + struct.pack('<3I', 0, 0, len(payload)) + bytes(8 + 16900)
        (folder / '0_0.glc').write_bytes(gzip.compress(head + payload))
        (folder / 'manifest.json').write_text(json.dumps({
            'version': 7, 'chunks': [{'x': 0, 'z': 0, 'file': '0_0.glc', 'bytes': 9}],
        }, separators=(',', ':')), encoding='utf-8', newline='')

        fix_data = {
            'fix': 'z-jiefang-footways', 'class': 'B', 'step': 'jiefang_footways',
            'summary': 'test', 'crs': 'world',
            'places': [{
                'id': 'demo', 'issue': 'IDOK-666', 'note': 'test', 'osm': 'way/1', 'tiles': ['0_0'],
                'geometry': {'type': 'Polygon', 'coordinates': [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]},
                'params': {'bspline': [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]], 'floor': 145.6},
            }],
        }
        worker1_skip = [10, 20, 30, 40]
        ordered = [n for n in names if n in ('worker-1-ground-repair', 'z-jiefang-footways')]
        self.assertEqual(ordered, ['worker-1-ground-repair', 'z-jiefang-footways'])

        # 1) Real worker-1-ground-repair run succeeds on 12-section tile without crashing;
        #    also verify preserving a worker-1 streets[23] skip edge when z-jiefang-footways runs afterwards.
        street_repair.apply(folder, fixes.load('worker-1-ground-repair'))
        with mock.patch.object(
            street_repair, 'run',
            return_value={'0_0': {'tile': '0_0', 'paths': [footway], 'added': [], 'flush': [], 'skip': [worker1_skip]}},
        ):
            street_repair.apply(folder, fixes.load('worker-1-ground-repair'))
        jiefang_footways.apply(folder, fix_data)

        _, _, _, after = tile_json.read(folder / '0_0.glc')
        self.assertEqual(len(after[1]), 24)
        edge_sets = [{tuple(e[:2]), tuple(e[2:])} for e in after[1][23]]
        self.assertIn({(10, 20), (30, 40)}, edge_sets)      # worker-1 repairSkip preserved
        self.assertIn({(100, 1000), (400, 1000)}, edge_sets)  # z-jiefang-footways cut edge appended

    def test_missing_target_tile_raises(self):
        import tempfile
        from pathlib import Path
        import jiefang_footways
        fix_data = {
            'fix': 'z-jiefang-footways', 'class': 'B', 'step': 'jiefang_footways',
            'summary': 'test', 'crs': 'world',
            'places': [{
                'id': 'demo', 'issue': 'IDOK-666', 'note': 'test', 'osm': 'way/1', 'tiles': ['0_0'],
                'geometry': {'type': 'Polygon', 'coordinates': [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]},
                'params': {'bspline': [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]], 'floor': 145.6},
            }],
        }
        # Target tile listed in manifest.json but missing .glc on disk
        folder = Path(tempfile.mkdtemp())
        (folder / 'manifest.json').write_text(json.dumps({
            'version': 7, 'chunks': [{'x': 0, 'z': 0, 'file': '0_0.glc', 'bytes': 9}],
        }), encoding='utf-8', newline='')
        with self.assertRaises(FileNotFoundError):
            jiefang_footways.apply(folder, fix_data)
        # A target outside a partial pack is skipped.
        (folder / 'manifest.json').write_text(json.dumps({'version': 7, 'chunks': []}), encoding='utf-8', newline='')
        self.assertEqual(jiefang_footways.apply(folder, fix_data),
                         '0 footway paths clipped, 0 B-spline nodes lowered across 0 tiles')

    def test_check_rejects_bad_params(self):
        import jiefang_footways
        base = {
            'fix': 'z-jiefang-footways', 'class': 'B', 'step': 'jiefang_footways',
            'summary': 'test', 'crs': 'world',
            'places': [{
                'id': 'demo', 'issue': 'IDOK-666', 'note': 'test', 'osm': 'way/1', 'tiles': ['0_0'],
                'geometry': {'type': 'Polygon', 'coordinates': [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]},
                'params': {'bspline': [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]], 'floor': 145.6},
            }],
        }
        for bad_params in (
            {'bspline': [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]], 'floor': True},
            {'bspline': [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]], 'floor': float('nan')},
            {'bspline': [[0, 0], ['bad', 0], [20, 20], [0, 20]], 'floor': 145.6},
            {'bspline': [[0, 0], [0, 0], [0, 0], [0, 0]], 'floor': 145.6},
        ):
            case = copy.deepcopy(base)
            case['places'][0]['params'] = bad_params
            with self.assertRaises(fixes.FixError):
                jiefang_footways.check(case)
