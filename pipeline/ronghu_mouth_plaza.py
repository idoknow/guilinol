"""Pave the bare wedge at the 中山中路 / 榕湖南路 junction (IDOK-838).

Fix step for pipeline/fixes/zz-ronghu-mouth-plaza.json, run through

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zz-ronghu-mouth-plaza

The north-west pocket between the trunk road's east asphalt edge and the west
sidewalk's west edge carries no street surface: bare terrain reads as a black pit
at night because only street surfaces catch the night lamp wash. The place polygon
(world metres, `crs: world`, hole rings = 1.2 m tree pits) is converted to chunk-local
centimetres and appended to street section 21 as a regular kind-1 sidewalk path, so
the client's normal path pass tessellates it at <=4 m, lifts it +0.195 m like the
neighbouring sidewalk and kerbs its free edges. The two edges shared with the
existing sidewalk go to section 23 so no interior kerb wall is drawn there; the
asphalt-shared west edge keeps its kerb as the road curb. No new street section is
introduced, so the pack format version stays unchanged.
The `zz-` name sorts after the `worker-*` repairs, whose section guards must not see
the paths this step adds. An identical path already in section 21 is left alone.
"""
from pathlib import Path

import tile_json

ADDED = 21
SKIP = 23
SIDEWALK = 1
EMPTY_NULL = {5, 11, 12, 14, 15, 27}


def _origin(name):
    col, row = map(int, name.split('_'))
    return col*256 - 26880, row*256 - 9984


def ring_cm(geometry, origin):
    """Polygon rings in chunk-local centimetres, closing points dropped."""
    rings = []
    for ring in geometry['coordinates']:
        if len(ring) > 1 and ring[0] == ring[-1]:
            ring = ring[:-1]
        rings.append([[round((x - origin[0])*100), round((z - origin[1])*100)] for x, z in ring])
    return rings


def pave(streets, rings, skip):
    """(streets, changed) with the sidewalk path in 21 and its shared edges in 23."""
    path = [SIDEWALK, *rings]
    added = streets[ADDED] if len(streets) > ADDED else []
    skips = streets[SKIP] if len(streets) > SKIP else []
    if path in added and all(edge in skips for edge in skip):
        return streets, False
    streets = list(streets)
    while len(streets) <= SKIP:
        streets.append(None if len(streets) in EMPTY_NULL else [])
    if path not in streets[ADDED]:
        streets[ADDED] = [*streets[ADDED], path]
    streets[SKIP] = [*streets[SKIP], *[edge for edge in skip if edge not in skips]]
    return streets, True


def apply(world, fix):
    world = Path(world)
    paved = 0
    for place in fix['places']:
        for tile in place['tiles']:
            origin = _origin(tile)
            skip = [[round((edge[0] - origin[0])*100), round((edge[1] - origin[1])*100),
                     round((edge[2] - origin[0])*100), round((edge[3] - origin[1])*100)]
                    for edge in place['params']['skipCurbEdges']]
            path = world/f'{tile}.glc'
            if not tile_json.in_pack(path):
                continue
            data, start, size, collision = tile_json.read(path)
            rings = ring_cm(place['geometry'], origin)
            streets, changed = pave(collision[1], rings, skip)
            if not changed:
                continue
            collision[1] = streets
            tile_json.write(path, data, start, size, collision)
            paved += 1
    return f'{paved} junction pockets paved'
