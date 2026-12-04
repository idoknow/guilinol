"""Lower ropeway terminal: roof over a clear loading bay, alongside the service wing."""
import sys

import trimesh
from shapely.geometry import Polygon

from park_roof import block
from scenic_model import Site

# OSM way 1486209088 in the rotated metre frame.
OUTLINE = [(13.52,.04),(13.67,13.37),(-13.50,13.53),(-13.79,-13.24),
           (15.32,-13.42),(15.46,.03)]


def build(directory):
    site = Site('yao_station')
    for level in range(3):
        roof = trimesh.creation.extrude_polygon(Polygon(OUTLINE),.45,engine='earcut')
        roof.vertices = roof.vertices[:,[0,2,1]]
        roof.invert()
        roof.vertices[:,1] += 6.5-.085*abs(roof.vertices[:,2])
        frame = [site.footing(x,z,.7,.7,6.5-.085*abs(z))
                 for x in (-12,0,12) for z in (-12.1,12.1)]
        service = site.footing(0,-7.7,24,8.5,5.8)
        beam = block((0,4.95,4.6),(26,.55,.65))
        parts = [beam]
        if level < 2:
            for x in (-6,3,10):
                parts.extend([block((x,3.89,4.6),(.12,1.72,.12)),
                              block((x,2.95,4.65),(.9,.18,1.45)),
                              block((x-.42,3.24,4.65),(.12,.57,1.45))])
        site.level(level,[('terminal_roof',(122,122,116),[roof]),
                          ('station_concrete',(184,177,161),frame+[service]),
                          ('chair_steel',(78,87,88),parts)],frame+[service,roof,beam])
    site.save(directory,'yao_station')


if __name__ == '__main__':
    build(sys.argv[1])
