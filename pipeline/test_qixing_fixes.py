"""Unit tests for Seven Star Park world fixes (IDOK-398)."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np

import fixes
import qixing_bridge_landings


def _synthetic_bridge_tile():
    folder = Path(tempfile.mkdtemp())
    terrain = np.full((65, 65), 1558, '<i2')
    water = np.full((65, 65), -32768, '<i2')
    water[28:32, 32:36] = 1553  # pond around local (128..140, 112..124)

    # Floating bridge deck spanning x=128..136, z=120 with a midspan interior vertex at x=132
    # (4 triangles total) so archLift at frac=0.5 is genuinely exercised and verified.
    tri1 = [12800, 15927, 11900, 13200, 15927, 11900, 13200, 15927, 12100]
    tri2 = [12800, 15927, 11900, 13200, 15927, 12100, 12800, 15927, 12100]
    tri3 = [13200, 15927, 11900, 13600, 15927, 11900, 13600, 15927, 12100]
    tri4 = [13200, 15927, 11900, 13600, 15927, 12100, 13200, 15927, 12100]
    deck_bytes = np.array(tri1 + tri2 + tri3 + tri4, '<i2').tobytes()

    # Include stale repair triangle inside bridge corridor + an unrelated repair triangle far away
    stale_repair = [12800, 15927, 11950, 12800, 15580, 11950, 12900, 15927, 12050]
    far_repair = [1000, 15600, 1000, 1200, 15600, 1000, 1200, 15600, 1200]
    collision = [[], [[], [], []], [], [], [], [], [], [], [stale_repair + far_repair, [0, 1]]]
    col_bytes = json.dumps(collision, separators=(',', ':')).encode()
    header = struct.pack('<4s5I', b'GL04', 0, 0, len(col_bytes), 0, 4)
    raw = header + terrain.tobytes() + water.tobytes() + col_bytes + deck_bytes + terrain.tobytes()
    gz = gzip.compress(raw, compresslevel=5, mtime=0)
    (folder/'0_0.glc').write_bytes(gz)
    manifest = {
        'version': 4,
        'extent': [0, 0, 256, 256],
        'chunks': [{'x': 0, 'z': 0, 'file': '0_0.glc', 'bytes': len(gz)}],
    }
    (folder/'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')) + '\n', encoding='utf-8', newline='')
    return folder


class QixingBridgeLandingsTest(unittest.TestCase):
    def test_check_validates_schema_and_rejects_bad_params(self):
        good = {
            'fix': 'qixing-bridge-landings',
            'class': 'B',
            'step': 'qixing_bridge_landings',
            'summary': '测试',
            'crs': 'world',
            'places': [{
                'id': 'b1',
                'issue': 'IDOK-398',
                'note': '测试',
                'geometry': {'type': 'LineString', 'coordinates': [[128, 120], [136, 120]]},
                'params': {'endHeights': [155.85, 155.85], 'archLift': 0.55},
            }],
        }
        fixes.validate(good, 'qixing-bridge-landings')
        qixing_bridge_landings.check(good)

        bad = json.loads(json.dumps(good))
        bad['places'][0]['params']['endHeights'] = [155.85]
        with self.assertRaises(fixes.FixError):
            qixing_bridge_landings.check(bad)

    def test_lands_deck_prunes_stale_repair_and_is_idempotent(self):
        folder = _synthetic_bridge_tile()
        fix = {
            'fix': 'qixing-bridge-landings',
            'class': 'B',
            'step': 'qixing_bridge_landings',
            'summary': '测试落地',
            'crs': 'world',
            'places': [{
                'id': 'pond-bridge',
                'issue': 'IDOK-398',
                'note': '落地测试',
                'geometry': {'type': 'LineString', 'coordinates': [[128, 120], [136, 120]]},
                'params': {'endHeights': [155.85, 155.85], 'archLift': 0.55, 'waterClear': 0.85},
            }],
        }
        out1 = qixing_bridge_landings.apply(folder, fix)
        self.assertIn('12 verts landed', out1)
        self.assertIn('pruned 1 repair tris', out1)

        raw = gzip.decompress((folder/'0_0.glc').read_bytes())
        nv, ni, col_len, img_len, deck_cnt = struct.unpack_from('<5I', raw, 4)
        at = 24 + 2*65*65*2 + nv*9 + ni*4
        col = json.loads(raw[at:at + col_len])
        # Only the far repair triangle remains, reindexed to [0]
        self.assertEqual(len(col[8][0]), 9)
        self.assertEqual(col[8][1], [0])
        decks = np.frombuffer(raw, '<i2', deck_cnt*9, at + col_len + img_len).reshape(-1, 3, 3)
        xs = decks[:, :, 0]
        ys = decks[:, :, 1]
        # Endpoints at x=12800 / 13600 land at 15585 cm; midspan x=13200 rises by archLift=55 cm to 15640 cm
        self.assertTrue(np.all(ys[(xs == 12800) | (xs == 13600)] == 15585))
        self.assertTrue(np.all(ys[xs == 13200] == 15640))

        # Path traversal guard rejects chunk paths escaping the world directory
        bad_manifest = json.loads((folder/'manifest.json').read_text(encoding='utf-8'))
        bad_manifest['chunks'][0]['file'] = '../outside.glc'
        (folder/'manifest.json').write_text(json.dumps(bad_manifest), encoding='utf-8', newline='')
        with self.assertRaises(ValueError):
            qixing_bridge_landings.apply(folder, fix)

        # Restore manifest and confirm second run is byte-identical no-op
        bad_manifest['chunks'][0]['file'] = '0_0.glc'
        (folder/'manifest.json').write_text(json.dumps(bad_manifest), encoding='utf-8', newline='')
        snap1 = {p.name: p.read_bytes() for p in folder.iterdir()}
        out2 = qixing_bridge_landings.apply(folder, fix)
        self.assertIn('already landed', out2)
        snap2 = {p.name: p.read_bytes() for p in folder.iterdir()}
        self.assertEqual(snap1, snap2)
