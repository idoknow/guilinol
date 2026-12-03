"""Lingui civic ensemble. Build against the full world-24e2b60b5bf5 terrain."""
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import trimesh
from shapely import affinity
from shapely.geometry import LineString, Polygon
from world_surface import Surface

NAME = 'lingui_culture'
ORIGIN = (-14020, 3600)
PALETTE = {'culture_stone': '#c6bdb0', 'culture_roof': '#586270',
           'culture_curtain_glass': '#687e8b', 'culture_pave': '#aaa59d'}


def prism(polygon, low, high):
    solid = trimesh.creation.extrude_polygon(polygon, high-low, engine='earcut')
    solid.vertices = np.column_stack((solid.vertices[:, 0], solid.vertices[:, 2]+low,
                                      solid.vertices[:, 1]))
    solid.invert()
    return solid


def build(directory):
    plan = json.loads(Path(__file__).with_name(NAME+'_plan.json').read_text())
    terrain = Surface()
    datum = terrain.sample(*ORIGIN)[0]

    def ground(east, south):
        return terrain.sample(east+ORIGIN[0], south+ORIGIN[1], include_peaks=False)[0]-datum

    scene = trimesh.Scene()
    solids = []
    buildings = [('709858271', 23, .66), ('709858273', 18, .83), ('709859462', 16, .94)]
    for level in range(3):
        buckets = defaultdict(list)
        parent = f'lod{level}'
        scene.graph.update(frame_to=parent, frame_from=scene.graph.base_frame)
        for key, height, crown_scale in buildings:
            holes = [plan['709859463']] if key == '709859462' else []
            footprint = Polygon(plan[key], holes)
            body = prism(footprint, -4, height)
            lower = body.vertices[:, 1] < -3.99
            body.vertices[lower, 1] = [ground(east, south)-.08 for east, _, south in body.vertices[lower]]
            buckets['culture_stone'].append(body)
            if not level:
                solids.append(body.copy())
            crown = (footprint.buffer(-2, join_style='mitre') if holes else
                     affinity.scale(footprint, crown_scale, crown_scale, origin='centroid'))
            rise = 8 if key == '709858271' else 4
            buckets['culture_roof'].append(prism(crown, height, height+rise))
            if level < 2:
                for bottom in ([5, 10] if level == 0 else [5]):
                    band = footprint.buffer(.16, join_style='mitre').difference(footprint)
                    for piece in getattr(band, 'geoms', [band]):
                        buckets['culture_curtain_glass'].append(prism(piece, bottom, bottom+2.3))
        for key in ('1024827531', '1024827532', '1024827533', '1024827534'):
            line = LineString(plan[key]).segmentize(1.8)
            for start, end in zip(line.coords, list(line.coords)[1:]):
                strip = LineString([start, end]).buffer(1.5, cap_style='flat')
                deck = prism(strip, 0, .08)
                for vertex in deck.vertices:
                    east, offset, south = vertex
                    floor, water = terrain.sample(ORIGIN[0]+east, ORIGIN[1]+south, include_peaks=False)
                    vertex[1] = max(floor, water+.15 if water is not None else floor)-datum+offset
                buckets['culture_pave'].append(deck)
                if not level:
                    solids.append(deck.copy())
        for slot, pieces in buckets.items():
            merged = trimesh.util.concatenate(pieces)
            merged.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
                name=slot, baseColorFactor=trimesh.visual.color.hex_to_rgba(PALETTE[slot]), roughnessFactor=.85))
            scene.add_geometry(merged, node_name=parent+'_'+slot, parent_node_name=parent)
    scene.add_geometry(trimesh.util.concatenate(solids), node_name='collision_culture')
    scene.export(directory/(NAME+'.glb'))


if __name__ == '__main__':
    build(Path(sys.argv[1]))
