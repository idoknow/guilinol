"""Terrain-fitted solids, batched once per material and LOD."""
import sys
from pathlib import Path
from collections import defaultdict

import numpy as np
import trimesh
from PIL import Image
from shapely.geometry import Polygon


def prism(ring, bottom, top):
    vertices, triangles = trimesh.creation.triangulate_polygon(Polygon(ring), engine='earcut')
    mesh = trimesh.creation.extrude_triangulation(vertices, triangles, 1)
    east, south, upper = mesh.vertices.T.copy()
    height = [(top if cap else bottom)(x, z) for x, z, cap in zip(east, south, upper)]
    mesh.vertices = np.column_stack([east, height, south])
    mesh.invert()
    return mesh


def box(center, size):
    mesh = trimesh.creation.box(size)
    mesh.apply_translation(center)
    return mesh


def export(name, palette, build, *, atlas=False):
    scene = trimesh.Scene()
    for level in range(3):
        group = f'lod{level}'
        scene.graph.update(frame_to=group)
        batches = defaultdict(list)
        collision = []
        for slot, mesh, solid in build(level):
            batches[slot].append(mesh)
            if solid:
                collision.append(mesh)
        if atlas:
            image = Image.new('RGB',(16*len(palette),16))
            parts, coordinates = [], []
            for index,(slot,color) in enumerate(palette.items()):
                image.paste(color,(index*16,0,(index+1)*16,16))
                for mesh in batches[slot]:
                    parts.append(mesh)
                    coordinates.extend([((index+.5)/len(palette),.5)] * len(mesh.vertices))
            merged = trimesh.util.concatenate(parts)
            merged.visual = trimesh.visual.TextureVisuals(uv=coordinates,material=trimesh.visual.material.PBRMaterial(
                name=f'{name}_atlas',baseColorTexture=image,roughnessFactor=.85))
            scene.add_geometry(merged,node_name=f'{group}_shell',parent_node_name=group)
        for slot, meshes in (() if atlas else batches.items()):
            mesh = trimesh.util.concatenate(meshes)
            mesh.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
                name=slot, baseColorFactor=[*palette[slot], 255], roughnessFactor=.85))
            scene.add_geometry(mesh, node_name=f'{group}_{slot}', parent_node_name=group)
        if level == 0:
            scene.add_geometry(trimesh.util.concatenate(collision), node_name='collision')
    scene.export(Path(sys.argv[1]) / f'{name}.glb')
