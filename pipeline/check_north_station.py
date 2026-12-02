"""Validate the packed station and the north bore profiles against a baked world."""
from pathlib import Path
import json
import sys

import numpy as np
from shapely import LineString, box

sys.path.insert(0, str(Path(__file__).parent/'landmarks'))
from audit_grounding import measurements
from guilin_north_station import BORES, CENTER, NAME
from road_tunnels import corridor_underpasses
from world_surface import LandmarkSurface, Surface


def check():
    world = Surface()
    height = lambda east,south: world.sample(east,south)[0]
    world.entries.setdefault(NAME, dict(position=[CENTER[0],round(height(*CENTER),2),CENTER[1]],rotation=0))
    surface = LandmarkSurface(world,NAME)
    model = Path(__file__).resolve().parents[1]/'public/landmarks'/f'{NAME}.glb'
    rows, *_ = measurements(model,surface)
    failures = [row for row in rows if row['status']=='fail']
    assert rows and not failures, failures[:3]
    bores = corridor_underpasses(box(-500,-6000,0,-5400),height)
    assert {entry['way'] for entry in bores} == set(BORES)
    corridors = []
    max_grade = 0
    for bore in bores:
        path = LineString([(east,south) for east,_,south in bore['portals']]); corridors.append(path.buffer(bore['halfWidth'],cap_style='flat'))
        for distance, floor in bore['stations']:
            ground = height(*path.interpolate(distance).coords[0])
            if bore['approach'] <= distance <= bore['length']-bore['approach']:
                assert ground-floor >= bore['clearance'], (distance,ground-floor)
        stations, floors = np.asarray(bore['stations']).T
        max_grade = max(max_grade,float(np.max(abs(np.diff(floors)/np.diff(stations)))))
        assert abs(floors[0]-bore['portals'][0][1]) < .001 and abs(floors[-1]-bore['portals'][1][1]) < .001
    assert not corridors[0].intersects(corridors[1])
    print(json.dumps(dict(bearingComponents=len(rows),groundingFailures=len(failures),bores=len(bores),maxGrade=max_grade)))


if __name__ == '__main__':
    check()
