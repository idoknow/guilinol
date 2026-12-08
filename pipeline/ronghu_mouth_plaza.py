"""Pave the bare-terrain pocket at the 中山中路 / 榕湖南路 junction (IDOK-838).

Fix step for pipeline/fixes/zz-ronghu-mouth-plaza.json, run through

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zz-ronghu-mouth-plaza

The north-west corner between the trunk road's west sidewalk and the 榕湖南路 pedestrian
street mouth carries no street surface at all: bare terrain reads as a black pit at night
because only street surfaces catch the night lamp wash. The place polygon (world metres,
`crs: world`) is converted to chunk-local centimetres of each tile in `tiles` and appended
to street section 29 as a flush sidewalk path (kind 1, shared street material, no kerb
walls), overlapping the neighbouring paved edges by ~0.4 m so no seam reopenss.
The `zz-` name sorts after the `worker-*` repairs, whose section guards must not see the
padding this step adds. An identical ring already in section 29 is left alone.
"""
from pathlib import Path

import tile_json

PLAZA = 29
SIDEWALK = 1
EMPTY_NULL = {5, 11, 12, 14, 15, 27}


def _origin(name):
    col, row = map(int, name.split('_'))
    return col*256 - 26880, row*256 - 9984


def ring_cm(geometry, origin):
    """Outer polygon ring in chunk-local centimetres, closing point dropped."""
    ring = geometry['coordinates'][0]
    if len(ring) > 1 and ring[0] == ring[-1]:
        ring = ring[:-1]
    return [[round((x - origin[0])*100), round((z - origin[1])*100)] for x, z in ring]


def pave(streets, ring):
    """(streets, changed) with the flush sidewalk path appended to section 29."""
    existing = streets[PLAZA] if len(streets) > PLAZA else []
    if [SIDEWALK, ring] in existing:
        return streets, False
    streets = list(streets)
    while len(streets) <= PLAZA:
        streets.append(None if len(streets) in EMPTY_NULL else [])
    streets[PLAZA] = [*streets[PLAZA], [SIDEWALK, ring]]
    return streets, True


def apply(world, fix):
    world = Path(world)
    paved = 0
    for place in fix['places']:
        for tile in place['tiles']:
            path = world/f'{tile}.glc'
            data, start, size, collision = tile_json.read(path)
            ring = ring_cm(place['geometry'], _origin(tile))
            streets, changed = pave(collision[1], ring)
            if not changed:
                continue
            collision[1] = streets
            tile_json.write(path, data, start, size, collision)
            paved += 1
    return f'{paved} junction pockets paved'