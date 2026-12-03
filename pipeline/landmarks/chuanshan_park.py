"""Open gate at node 6328726030; natural margin of water way 675783661."""
from pathlib import Path
import sys

import numpy as np
import trimesh
from PIL import Image, ImageDraw
from c_kit import _font
from world_surface import Surface


ORIGIN = np.array([-57.06362654, 2531.1273192])
ACROSS = np.array([28.3401162, 18.9541028])
ACROSS /= np.linalg.norm(ACROSS)
BANK = [(-182, 2698), (-191, 2727), (-196, 2736), (-207, 2752)]


def build(directory):
    surface = Surface()
    datum = surface.sample(*ORIGIN)[0]
    scene = trimesh.Scene()
    stone = trimesh.visual.material.PBRMaterial(name='park_stone', baseColorFactor=[172, 165, 148, 255], metallicFactor=0)
    image = Image.new('RGB', (512, 128), '#a9a395')
    ImageDraw.Draw(image).text((256, 64), '穿山公园', anchor='mm', font=_font(100), fill='#463e37')
    sign = trimesh.visual.material.PBRMaterial(name='park_inscription', baseColorTexture=image, metallicFactor=0)

    def gate_block(offset, size):
        center = ORIGIN + offset * ACROSS
        height = surface.sample(*center)[0] - datum
        block = trimesh.creation.box(extents=size)
        block.apply_transform(trimesh.transformations.rotation_matrix(-np.arctan2(ACROSS[1], ACROSS[0]), [0, 1, 0]))
        block.apply_translation([center[0]-ORIGIN[0], height + size[1]/2 - .15, center[1]-ORIGIN[1]])
        return block

    collision = []
    for level in range(3):
        group = f'lod{level}'
        scene.graph.update(frame_to=group, frame_from=scene.graph.base_frame)
        left = gate_block(-6.8, [3.8, 1.6, .75])
        right = gate_block(5.5, [1.25, 1.6, .75])
        pieces = [left, right]
        for index, (start, end) in enumerate(zip(BANK, BANK[1:])):
            length = np.linalg.norm(np.subtract(end, start))
            count = int(length / (3 if level < 2 else 6))
            for step in range(count):
                east, south = np.array(start) + np.subtract(end, start) * ((step + .5) / count)
                height, water = surface.sample(east, south)
                rock = trimesh.creation.icosphere(subdivisions=int(level == 0))
                rock.apply_scale([1.2, .65 + .15*np.cos(step), 1.7 if level<2 else 3.2])
                rock.apply_translation([east-ORIGIN[0], max(height, water or height)-datum-.28, south-ORIGIN[1]])
                pieces.append(rock)
        if not level:
            collision = [piece.copy() for piece in pieces]
        merged = trimesh.util.concatenate(pieces)
        merged.visual = trimesh.visual.TextureVisuals(material=stone)
        scene.add_geometry(merged, node_name=group+'_stone', parent_node_name=group)
        if level < 2:
            across = np.array([ACROSS[0], 0, ACROSS[1]])
            normal = np.array([ACROSS[1], 0, -ACROSS[0]])
            center = left.bounds.mean(axis=0) + normal * .38
            face = trimesh.Trimesh(vertices=[center+across*side+[0, up, 0] for side,up in
                                       [(-1.65,-.43),(-1.65,.43),(1.65,.43),(1.65,-.43)]],
                                   faces=[[0,1,2],[0,2,3]], process=False)
            face.visual = trimesh.visual.TextureVisuals(uv=[[0,0],[0,1],[1,1],[1,0]],material=sign)
            scene.add_geometry(face,node_name=group+'_sign',parent_node_name=group)
    scene.add_geometry(trimesh.util.concatenate(collision), node_name='collision_park')
    scene.export(directory/'chuanshan_park.glb')


if __name__ == '__main__':
    build(Path(sys.argv[1]))
