"""Remove procedural bridge decks that should not exist (IDOK-1201).

Fix step for pipeline/fixes/zz-deck-removals.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zz-deck-removals

Each place is a (Multi)LineString in world metres (`"crs": "world"`) along a deck to remove, with
`params.halfWidth` m. A deck triangle (GL04 section 10, or collision element 8's repair triangles) whose three
corners all lie within halfWidth of the line is dropped. Triangle indices stored elsewhere are remapped:
collision element 2 (thin deck faces) and 3 (asphalt deck faces) index section 10; element 8's thin list indexes
its own triangles. Tiles carrying the 阳桥 bake (element 9) are refused: it indexes the deck as published.

pipeline/bridges.py skips the same ways when the world is built from OSM (`highway=proposed`), so a full
rebuild agrees with this step. Idempotent: a second run finds no triangle along the lines.
"""
import json
import struct
from pathlib import Path

import numpy as np
from shapely import contains_xy
from shapely.geometry import shape

import tile_json
from block_lifts import CHUNK, patch_bytes

REPAIR, YANGQIAO = 8, 9


def _lines(fix):
    for place in fix.get('places', []):
        geometry = shape(place['geometry'])
        half = float(place.get('params', {}).get('halfWidth', 12.0))
        yield place['id'], geometry.buffer(half)


def apply(world, fix):
    world = Path(world)
    manifest = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    before = {chunk['file']: chunk['bytes'] for chunk in manifest['chunks']}
    zones = list(_lines(fix))
    removed, tiles = {pid: 0 for pid, _ in zones}, set()
    for entry in manifest['chunks']:
        x0, z0 = entry['x'], entry['z']
        box = (x0, z0, x0 + CHUNK, z0 + CHUNK)
        hits = [(pid, zone) for pid, zone in zones
                if zone.bounds[0] < box[2] and zone.bounds[2] > box[0] and zone.bounds[1] < box[3] and zone.bounds[3] > box[1]]
        if not hits:
            continue
        path = world/entry['file']
        data, start, size, collision = tile_json.read(path)
        _, _, _, image, decks = struct.unpack_from('<5I', data, 4)
        at = start + size + image
        deck = np.frombuffer(data, '<i2', decks*9, at).reshape(-1, 3, 3)
        repair = collision[REPAIR] if len(collision) > REPAIR and collision[REPAIR] else None
        extra = np.asarray(repair[0], np.int64).reshape(-1, 3, 3) if repair and repair[0] else np.zeros((0, 3, 3))

        def drop_of(tri):
            out = np.zeros(len(tri), bool)
            if not len(tri):
                return out
            wx, wz = tri[:, :, 0]/100 + x0, tri[:, :, 2]/100 + z0
            for pid, zone in hits:
                inside = contains_xy(zone, wx.ravel(), wz.ravel()).reshape(-1, 3).all(1)
                removed[pid] += int((inside & ~out).sum())
                out |= inside
            return out
        gone, gone_extra = drop_of(deck), drop_of(extra)
        if not gone.any() and not gone_extra.any():
            continue
        if len(collision) > YANGQIAO and collision[YANGQIAO]:
            raise SystemExit(f'{path.name}: carries the 阳桥 bake, which indexes the published deck')
        collision = list(collision)
        keep = np.nonzero(~gone)[0]
        index = {int(old): new for new, old in enumerate(keep)}
        for slot in (2, 3):
            if len(collision) > slot and collision[slot]:
                collision[slot] = [index[i] for i in collision[slot] if i in index]
        if repair:
            keep_e = np.nonzero(~gone_extra)[0]
            index_e = {int(old): new for new, old in enumerate(keep_e)}
            collision[REPAIR] = [extra[keep_e].reshape(-1).tolist(), [index_e[i] for i in repair[1] if i in index_e]]
        new_deck = deck[keep].astype('<i2').tobytes()
        tail = data[at + decks*18:]
        head = data[:20] + struct.pack('<I', len(keep)) + data[24:at]
        tile_json.write(path, head + new_deck + tail, start, size, collision)
        tiles.add(path.stem)
    after = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    for chunk in after['chunks']:
        chunk['bytes'] = (world/chunk['file']).stat().st_size
    patch_bytes(world, after, before)
    return ', '.join(f'{pid}: {n} deck triangles' for pid, n in removed.items()) + f' removed in {len(tiles)} tiles'


def main():
    import argparse
    from fixes import load
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    print(apply(parser.parse_args().world, load('zz-deck-removals')))


if __name__ == '__main__':
    main()
