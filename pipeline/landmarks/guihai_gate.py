"""Double-eaved portal beside the Longyin ticket office."""
import sys

from park_roof import block, hip_roof
from scenic_model import Site


def build(directory):
    site = Site('guihai_gate')
    for level in range(3):
        posts = [site.footing(x,z,.54,.54,4.5) for x in (-2.6,2.6) for z in (-1.4,1.4)]
        beams = [block((0,4.35,0),(6.2,.48,3.6)), block((0,5.65,0),(5.2,1.15,2.9))]
        roofs = [hip_roof(8,5.1,.92,4.58), hip_roof(6.8,4.15,1.08,6.18)]
        if level == 0:
            beams += [block((x,4.03,z),(.76,.18,.76)) for x in (-2.6,2.6) for z in (-1.4,1.4)]
        lamps = [block((x,4.57,1.78),(1.25,.075,.08)) for x in (-1.9,0,1.9)]
        site.level(level,[('gate_timber',(143,76,48),posts+beams),
                          ('gate_tile',(72,71,66),roofs),
                          ('eave_lit',(221,185,121),lamps)],posts+beams+roofs)
    site.save(directory,'guihai_gate')


if __name__ == '__main__':
    build(sys.argv[1])
