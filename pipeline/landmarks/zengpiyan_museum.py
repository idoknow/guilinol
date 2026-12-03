"""Mapped museum only. Do not identify the adjacent cave canopy by guesswork."""
import numpy as np
from south_shell import prism, export

RING = [(2.4,-33.3),(-11.5,-39),(-23.5,-10),(-12.3,19.3),(29.2,25.4),(29.8,2.6),(-1.3,3.5),(-6.1,-12.3)]
BASE = [.76,.85,-.68,-.61,-.83,.29,-.19,.50]


def build(level):
    floor = dict(zip(RING, BASE))
    yield 'wall', prism(RING, lambda x,z: floor[x,z]-.18, lambda x,z: 5.6), True
    yield 'roof', prism(RING, lambda x,z: 5.6, lambda x,z: 6), False
    if level < 2:
        for start, end in zip(RING, RING[1:]+RING[:1]):
            start, end = np.array(start), np.array(end)
            edge = end-start
            normal = np.array([-edge[1],edge[0]])/np.linalg.norm(edge)*.09
            count = max(1,round(np.linalg.norm(edge)/(4 if level==0 else 10)))
            for index in range(count):
                left = start+edge*(index+.13)/count
                right = start+edge*(index+.87)/count
                yield 'glazing', prism([left-normal,right-normal,right+normal,left+normal],lambda x,z:2,lambda x,z:4.4),False


if __name__ == '__main__':
    export('zengpiyan_museum',dict(wall=(182,179,166),roof=(118,120,114),glazing=(97,118,121)),build,atlas=True)
