"""Quay walls along high urban banks (pipeline/water_quays.py, docs/foundation-repair.md P3-3)."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np

import tile_json
import water_quays

CELLS = 65
DRY = -32768


def pack(path, street_x0, street_x1, deck=None, hole=None, station=None, river=True, banks=None):
    """One tile: a river west of x = 96 m (water 145 m, bed 143 m), a bank at 150 m east of it, and a north-south
    street from street_x0 to street_x1 m on a flat road control at 150 m. deck = (z0, z1, y): a flat bridge deck
    from x = 60 to 120 m between z0 and z1 at y m, as baked repair triangles (collision element 8). station: a
    station road segment (streets section 14). river=False: no river, dry ground at 150 m everywhere. banks: the
    archive's bank wall segments (streets list 2, [ax, az, bx, bz, top, bottom, endTop] dm)."""
    ground = np.full((CELLS, CELLS), 1500, '<i2')
    water = np.full((CELLS, CELLS), DRY, '<i2')
    if river:
        ground[:, :24] = 1430  # samples 0..23 (x < 96 m) are river bed
        water[:, :24] = 1450
    road = [[0, [[street_x0 * 100, 0], [street_x1 * 100, 0], [street_x1 * 100, 25600], [street_x0 * 100, 25600]]]]
    if hole:  # (x0, x1, z0, z1) m: an opening in the street
        x0, x1, z0, z1 = (v * 100 for v in hole)
        road[0].append([[x0, z0], [x0, z1], [x1, z1], [x1, z0]])
    streets = [road, [], banks or [], None, [], [150000, [0] * 35 * 35]]
    if station:  # one station road segment [ax, az, bx, bz, half width, level a, level b] (m)
        streets += [[]] * 8 + [[station]]
    sections = [[], streets]
    if deck:
        z0, z1, y = (round(v * 100) for v in deck)
        a, b, c, d = (6000, y, z0), (12000, y, z0), (6000, y, z1), (12000, y, z1)
        sections += [[], [], [], [], [], [], [[[*a, *c, *b, *b, *c, *d]]]]
    body = json.dumps(sections, separators=(',', ':')).encode()
    blob = gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0) + ground.tobytes() + water.tobytes() + body,
                         mtime=0)
    (path / '104_39.glc').write_bytes(blob)
    heights = np.zeros((3, 3), '<i2')
    (path / 'heights.bin').write_bytes(heights.tobytes())
    (path / 'underlay.bin').write_bytes(heights.tobytes())
    manifest = {'extent': [0, 0, 256, 256], 'chunks': [{'x': 0, 'z': 0, 'file': '104_39.glc', 'bytes': len(blob)}],
                'overview': {'step': 128, 'heights': {'file': 'heights.bin', 'bytes': 18},
                             'underlay': {'file': 'underlay.bin', 'bytes': 18}}}
    (path / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')


def row_of_three(path, seam_gap=False):
    """Tiles A (x 0..256 m), B (256..512) and C (512..768): dry ground at 150 m; a river in B from x = 276 to 508 m
    (water 145 m, bed 143 m); a north-south street in C from x = 514 to 522 m on a 150 m road control. B's east bank
    gets a quay only because of C's street. seam_gap: C's west edge drawn 1 m lower than B's east edge (a dry seam
    the two tiles disagree on)."""
    chunks = []
    for i, name in enumerate(('104_39', '105_39', '106_39')):
        ground = np.full((CELLS, CELLS), 1500, '<i2')
        water = np.full((CELLS, CELLS), DRY, '<i2')
        streets = [[], [], [], None, [], None]
        if i == 1:
            ground[:, 5:63] = 1430  # samples 5..62 (x 20..248 m local) are river bed
            water[:, 5:63] = 1450
        if i == 2:
            road = [[0, [[200, 0], [1000, 0], [1000, 25600], [200, 25600]]]]
            if seam_gap:
                ground[:, 0] = 1490
            streets = [road, [], [], None, [], [150000, [0] * 35 * 35]]
        body = json.dumps([[], streets], separators=(',', ':')).encode()
        blob = gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0) + ground.tobytes() + water.tobytes()
                             + body, mtime=0)
        (path / f'{name}.glc').write_bytes(blob)
        chunks.append({'x': 256 * i, 'z': 0, 'file': f'{name}.glc', 'bytes': len(blob)})
    heights = np.zeros((3, 7), '<i2')
    (path / 'heights.bin').write_bytes(heights.tobytes())
    (path / 'underlay.bin').write_bytes(heights.tobytes())
    manifest = {'extent': [0, 0, 768, 256], 'chunks': chunks,
                'overview': {'step': 128, 'heights': {'file': 'heights.bin', 'bytes': 42},
                             'underlay': {'file': 'underlay.bin', 'bytes': 42}}}
    (path / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')


def read(path):
    data, _, _, collision = tile_json.read(path / '104_39.glc')
    ground = np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS)
    quays = np.asarray(collision[11], float).reshape(-1, 3, 3) / 100 if len(collision) > 11 and collision[11] else None
    return ground, quays


class QuayTest(unittest.TestCase):
    def test_a_high_bank_beside_a_street_gets_a_quay_and_deep_water_at_its_foot(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 100, 106)
            self.assertIn('quay wall', water_quays.apply(world, {'params': {}}))
            ground, quays = read(world)
            self.assertIsNotNone(quays)
            # the wall runs north-south on the crest line x = 96 m, 0.6 m thick toward the water
            xs = quays[:, :, 0]
            self.assertAlmostEqual(xs.max(), 96, places=2)
            self.assertAlmostEqual(xs.min(), 95.4, places=2)
            self.assertAlmostEqual(quays[:, :, 1].max(), 150.9, places=2)  # crest + 0.9 m parapet
            self.assertAlmostEqual(quays[:, :, 1].min(), 143.5, places=2)  # water - 1.5 m
            # the wet row in front sinks (5 m x (4 m / 0.5 m - 1) = 35 m, capped at maxDepth 20 m); dry ground stays
            self.assertTrue((ground[1:-1, 23] == 1450 - 200).all())
            self.assertTrue((ground[:, 24:] == 1500).all())
            self.assertTrue((ground[:, :22] == 1430).all())
            # a second run changes nothing
            before = (world / '104_39.glc').read_bytes()
            water_quays.apply(world, {'params': {}})
            self.assertEqual((world / '104_39.glc').read_bytes(), before)

    def test_a_street_drawn_out_over_the_bank_keeps_its_edge_and_the_wall_stands_under_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 95, 104)
            water_quays.apply(world, {'params': {}})
            _, quays = read(world)
            self.assertIsNotNone(quays)
            # the wall's inner face stands at the street edge (x = 95 m), and a slab at the crest fills the gap
            walls = quays[np.ptp(quays[:, :, 1], axis=1) > 1]
            self.assertAlmostEqual(walls[:, :, 0].max(), 95, places=6)
            slab = quays[(np.ptp(quays[:, :, 1], axis=1) < 0.01) & (np.abs(quays[:, :, 1] - 149.95).max(axis=1) < 0.01)]
            self.assertTrue(len(slab))

    def test_under_a_bridge_deck_the_wall_is_its_abutment_and_the_bed_stays(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 100, 106, deck=(100, 140, 150.5))
            water_quays.apply(world, {'params': {}})
            ground, quays = read(world)
            self.assertIsNotNone(quays)
            zs, ys = quays[:, :, 2], quays[:, :, 1]
            # under the deck the wall top stays deckClearance (0.3 m) below it, all along (the samples under it are
            # wall vertices, not straightened over); away from it the 0.9 m parapet stands
            under = (zs >= 100).all(axis=1) & (zs <= 140).all(axis=1)
            away = (zs >= 160).all(axis=1)
            self.assertTrue(under.sum() >= 10)
            self.assertAlmostEqual(ys[under].max(), 150.2, places=2)
            self.assertAlmostEqual(ys[away].max(), 150.9, places=2)
            # no bed lowering within deckReach (8 m) of the deck, where its ends land; lowered elsewhere
            self.assertTrue((ground[23:38, 23] == 1430).all())
            self.assertTrue((ground[45:64, 23] == 1250).all())

    def test_a_street_too_far_over_the_bank_to_clear_gets_the_quay_under_its_edge(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 93, 104)  # 3 m over the bank: no shift up to 2.5 m clears the street
            water_quays.apply(world, {'params': {}})
            _, quays = read(world)
            self.assertIsNotNone(quays)
            # the wall stands as far out as the bank allows (2.5 m), its top just under the street: no parapet on it
            self.assertAlmostEqual(quays[:, :, 0].min(), 92.9, places=2)
            self.assertAlmostEqual(quays[:, :, 1].max(), 149.95, places=2)
            self.assertAlmostEqual(quays[:, :, 1].min(), 143.5, places=2)

    def test_a_street_drawn_out_over_the_water_gets_a_quay_along_its_own_edge(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 86, 104)  # 10 m of street over the river, no room for a crest wall outside it
            water_quays.apply(world, {'params': {}})
            ground, quays = read(world)
            self.assertIsNotNone(quays)
            # the wall stands just outside the street edge x = 86 m, from water - 1.5 m to street + 0.9 m
            self.assertAlmostEqual(quays[:, :, 0].max(), 86, places=2)
            self.assertAlmostEqual(quays[:, :, 0].min(), 85.4, places=2)
            self.assertAlmostEqual(quays[:, :, 1].max(), 150.9, places=2)
            self.assertAlmostEqual(quays[:, :, 1].min(), 143.5, places=2)
            self.assertTrue((ground[:, :24] == 1430).all())  # no bed lowered at an edge quay
            before = (world / '104_39.glc').read_bytes()
            water_quays.apply(world, {'params': {}})
            self.assertEqual((world / '104_39.glc').read_bytes(), before)

    def test_an_opening_in_a_street_over_the_water_gets_its_quay_too(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 80, 104, hole=(86, 92, 100, 140))  # a 6 x 40 m opening onto the river below the street
            water_quays.apply(world, {'params': {}})
            _, quays = read(world)
            corners = quays.reshape(-1, 3)
            inside = (corners[:, 0] > 86.1) & (corners[:, 0] < 91.9) & (corners[:, 2] > 100.1) & (corners[:, 2] < 139.9)
            self.assertTrue(inside.any())  # walls stand inside the opening, along its edge
            self.assertAlmostEqual(corners[inside, 1].max(), 150.9, places=2)

    def test_an_edge_quay_in_a_station_band_is_as_high_as_the_blended_street(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            # a station road at 160 m along x = 84.5 m, 6 m half width: the street edge at x = 80 m lies 4 m off its
            # centre line, where the worker blends half way from the 150 m control toward 160 m
            pack(world, 80, 104, station=[84.5, 0, 84.5, 256, 6, 160, 160])
            water_quays.apply(world, {'params': {}})
            _, quays = read(world)
            corners = quays.reshape(-1, 3)
            edge = corners[corners[:, 0] < 82]
            self.assertTrue(len(edge))
            # wall top = the drawn street level + 0.9 m: the blend (155.x m), not the full station level (160 m)
            self.assertGreater(edge[:, 1].max(), 155.4)
            self.assertLess(edge[:, 1].max(), 158.9)

    def test_a_deck_sample_right_after_a_kept_vertex_is_kept_too(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 100, 106, deck=(43, 45, 150.5))  # pins z = 44, right after the 40 m vertex at z = 40
            water_quays.apply(world, {'params': {}})
            _, quays = read(world)
            # the wall top line (highest vertex at each z), straight between its vertices: 0.3 m under the deck at
            # the pinned sample, never up to the deck between
            corners = {}
            for x, y, z in quays.reshape(-1, 3):
                corners[round(z, 3)] = max(corners.get(round(z, 3), -1e9), y)
            zs = sorted(corners)
            self.assertAlmostEqual(corners[44.0], 150.2, places=2)
            for z in np.arange(43.0, 45.01, 0.25):
                self.assertLess(np.interp(z, zs, [corners[k] for k in zs]), 150.5)

    def test_a_scoped_run_leaves_the_quays_of_other_tiles(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 100, 106)
            water_quays.apply(world, {'params': {}})
            before = (world / '104_39.glc').read_bytes()
            self.assertEqual(water_quays.write_quays(world, json.loads((world / 'manifest.json').read_text()), {},
                                                     only={'1_1'}), [])
            self.assertEqual((world / '104_39.glc').read_bytes(), before)

    def test_a_scoped_run_keeps_a_neighbours_quay_that_depends_on_the_tile_beyond(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            row_of_three(world)
            water_quays.apply(world, {'params': {}})
            whole = {name: (world / f'{name}.glc').read_bytes() for name in ('104_39', '105_39', '106_39')}
            _, _, _, collision = tile_json.read(world / '105_39.glc')
            self.assertTrue(len(collision) > 11 and collision[11])  # B's east bank has its quay
            # a run scoped to A writes A and B; C is only context, and B's quay (and bed) stay as the full run left them
            water_quays.apply(world, {'params': {}}, {'104_39'})
            for name, data in whole.items():
                self.assertEqual((world / f'{name}.glc').read_bytes(), data, name)

    def test_a_scoped_run_never_writes_its_context_ring(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            row_of_three(world, seam_gap=True)
            before = (world / '106_39.glc').read_bytes()
            overview = (world / 'heights.bin').read_bytes()
            water_quays.apply(world, {'params': {}}, {'104_39'})
            # C is context only: its seam with B would be raised to B's 150 m in a full run, never in this one
            self.assertEqual((world / '106_39.glc').read_bytes(), before)
            self.assertEqual(np.frombuffer((world / 'heights.bin').read_bytes(), '<i2').reshape(3, 7)[:, 4:].tolist(),
                             np.frombuffer(overview, '<i2').reshape(3, 7)[:, 4:].tolist())
            _, _, _, collision = tile_json.read(world / '105_39.glc')
            self.assertTrue(len(collision) > 11 and collision[11])  # B, in the written domain, still gets its quay

    def test_a_straight_wall_never_crosses_a_tile_border(self):
        cross = water_quays.Quays._crosses_tile
        self.assertFalse(cross(np.array([10.0, 0.0]), np.array([256.0, 40.0])))
        self.assertTrue(cross(np.array([250.0, 0.0]), np.array([260.0, 0.0])))
        self.assertTrue(cross(np.array([-4.0, 10.0]), np.array([4.0, 10.0])))
        self.assertFalse(cross(np.array([512.0, 10.0]), np.array([600.0, 10.0])))

    def test_the_client_cut_channel_gets_its_quay_and_keeps_its_bed(self):
        # the 阳桥 channel is cut into the ground by the client only (openYangqiaoChannel): two sample columns at
        # x = 88 and 92 m cut to 143 m, under the channel water at 145 m, beside a street at x 100-106 m
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 100, 106, river=False)
            channel = world / 'channel.json'
            cuts = [[x, z, 1430] for x in (88, 92) for z in range(0, 257, 4)]
            channel.write_text(json.dumps({'waterDm': 1450, 'cuts': cuts}), encoding='utf-8')
            saved = water_quays.CHANNEL, water_quays.CHANNEL_TILES
            try:
                water_quays.CHANNEL, water_quays.CHANNEL_TILES = channel, {(0, 0)}
                water_quays.apply(world, {'params': {}})
            finally:
                water_quays.CHANNEL, water_quays.CHANNEL_TILES = saved
            ground, quays = read(world)
            self.assertIsNotNone(quays)
            self.assertAlmostEqual(quays[:, :, 0].max(), 96, places=2)  # on the channel's east bank
            self.assertAlmostEqual(quays[:, :, 1].min(), 143.5, places=2)  # the channel water - 1.5 m
            self.assertTrue((ground == 1500).all())  # nothing of the channel is written: its bed is the client's

    def test_an_archive_bank_far_from_streets_gets_a_quay_and_is_retired_behind_it(self):
        # the archive's bank wall on the waterline 1.5 m in front of the crest (x = 96 m), its top on the slope; a
        # second wall in mid-river stays drawn: no quay stands near it
        shore = [[945, z, 945, z + 200, 1470, 1450, 1480] for z in range(200, 2400, 200)]
        stray = [[400, 1000, 400, 1200, 1460, 1450, 1460]]
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 200, 206, banks=shore + stray)
            self.assertIn('11 archive bank wall segments retired', water_quays.apply(world, {'params': {}}))
            ground, quays = read(world)
            self.assertIsNotNone(quays)
            self.assertAlmostEqual(quays[:, :, 0].max(), 96, places=2)
            banks = tile_json.read(world / '104_39.glc')[3][1][2]
            self.assertEqual(banks[:11], [seg + [1] for seg in shore])  # flagged, everything else as it was
            self.assertEqual(banks[11], stray[0])
            before = (world / '104_39.glc').read_bytes()
            water_quays.apply(world, {'params': {}})  # the flagged walls still count: the same quay, the same flags
            self.assertEqual((world / '104_39.glc').read_bytes(), before)

    def test_a_flag_left_by_an_earlier_run_goes_where_no_quay_stands(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 200, 206, river=False, banks=[[945, 200, 945, 400, 1470, 1450, 1480, 1]])
            water_quays.apply(world, {'params': {}})
            self.assertEqual(tile_json.read(world / '104_39.glc')[3][1][2], [[945, 200, 945, 400, 1470, 1450, 1480]])

    def test_no_quay_far_from_any_street(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 200, 206)
            water_quays.apply(world, {'params': {}})
            ground, quays = read(world)
            self.assertIsNone(quays)
            self.assertTrue((ground[:, :24] == 1430).all())


if __name__ == '__main__':
    unittest.main()
