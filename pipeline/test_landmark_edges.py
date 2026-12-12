"""Ground graded to meet landmark paving edges (pipeline/landmark_edges.py, docs/foundation-repair.md P5-L)."""
import gzip
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import numpy as np

import landmark_edges as le
import road_terrain_grade as rtg
from test_wall_foot import CELLS, ground, pack

P = dict(le.DEFAULTS)


def edge(paving, x=150, z0=96, z1=144):
    """Audit --paving rows for a paving edge along x m (paving to the west), one per metre from z0 to z1."""
    return [[x - .5, z + .5, paving, x + .5, z + .5, 0.0] for z in range(z0, z1)]


def run(world, samples, p=P):
    grade = rtg.Grade(world, {}, restore=True)
    want, stats = le.plan(world, p, grade, {'104_39': samples})
    flat = grade.g.reshape(-1)
    before = flat.copy()
    for a, value in want.items():
        flat[a] = value
    grade.unrecorded = np.maximum(flat - before, 0).reshape(grade.g.shape)
    grade.lower_terrain = True
    grade.write()
    return stats


def drawn(world, points):
    grade = rtg.Grade(world, {}, restore=True)
    tile = next(iter(grade.tiles.values()))
    gidx, gw = grade.mesh(tile)
    px, pz = np.asarray(points, dtype=np.float64).T
    ids, bary = rtg.triangles_at(tile.step, px, pz)
    return grade.render(gidx, gw, ids, bary, grade.g)


class LandmarkEdgeTest(unittest.TestCase):
    def test_bare_ground_below_a_paving_edge_comes_up_to_it_without_poking_through(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, np.full((CELLS, CELLS), 1500), buildings=[])
            stats = run(world, edge(150.6))
            self.assertGreater(stats['met'], 0)
            outside = drawn(world, [(150.5, z + .5) for z in range(100, 140)])
            inside = drawn(world, [(149.5, z + .5) for z in range(100, 140)])
            self.assertTrue((np.abs(outside - 150.6) <= .1).all(), outside)
            self.assertTrue((inside <= 150.6 - P['below'] + .05).all(), inside)
            # far from the edge the ground stays
            self.assertEqual(ground(world)[25, 10], 1500)
            # the raise is not road grading: no lift record
            grade_files = list(world.glob('*.grade'))
            for path in grade_files:
                self.assertFalse(np.frombuffer(gzip.decompress(path.read_bytes()), np.uint8).any())

    def test_ground_above_a_paving_edge_comes_down_and_a_step_over_max_step_is_left(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, np.full((CELLS, CELLS), 1500), buildings=[])
            run(world, edge(149.5))
            outside = drawn(world, [(150.5, z + .5) for z in range(100, 140)])
            self.assertTrue((np.abs(outside - 149.5) <= .1).all(), outside)
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, np.full((CELLS, CELLS), 1500), buildings=[])
            stats = run(world, edge(154.0))  # 4 m: a model placed wrong
            self.assertEqual(stats['tooHigh'], 48)
            self.assertTrue((ground(world) == 1500).all())

    def test_ground_by_a_street_stays(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            # a footway along x = 151-153 m with a control grid: the vertices at x = 152 m carry the street
            footway = [[1, [[15100, 0], [15300, 0], [15300, 25600], [15100, 25600]]]]
            pack(world, np.full((CELLS, CELLS), 1500), [footway, [], [], None, [], [149000, [0] * 35 * 35]], buildings=[])
            run(world, edge(150.6))
            self.assertTrue((ground(world)[:, 37:] == 1500).all())

    def test_ground_at_a_bridge_end_stays(self):
        # one deck triangle with a corner at (152, 120) m: the 8 m mesh vertex there and its neighbours within 4 m stay
        stride = 256 // 8 + 1
        gidx = np.repeat(np.arange(stride * stride)[:, None], 2, 1)
        tile = SimpleNamespace(step=8, decks=np.array([[152.0, 150.0, 120.0, 180.0, 150.0, 120.0, 180.0, 150.0, 140.0]]))
        ok = le.movable(tile, gidx, np.ones(stride * stride, bool), {}, P['deckReach'])
        self.assertFalse(ok[15 * stride + 19])  # (152, 120)
        self.assertTrue(ok[15 * stride + 18])  # (144, 120): 8 m off
        self.assertTrue(le.movable(tile, gidx, np.ones(stride * stride, bool), {})[15 * stride + 19])

    def test_a_second_run_changes_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, np.full((CELLS, CELLS), 1500), buildings=[])
            run(world, edge(150.6))
            once = ground(world).copy()
            files = {f.name: f.read_bytes() for f in world.iterdir() if f.is_file()}
            run(world, edge(150.6))
            self.assertTrue((ground(world) == once).all())
            # nor any other output: manifest, overview, lift record, trees, grass
            self.assertEqual({f.name: f.read_bytes() for f in world.iterdir() if f.is_file()}, files)


if __name__ == '__main__':
    unittest.main()
