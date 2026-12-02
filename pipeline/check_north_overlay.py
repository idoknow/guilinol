"""Compare the overlay with the extracted world-24e2b60b5bf5 package."""
import gzip
import hashlib
import json
import struct
import sys
from pathlib import Path

from north_station_overlay import BASE_MANIFEST, BORES, NAME


def protected_fields(file):
    raw = gzip.decompress(file.read_bytes())
    vertices,indices,size,png = struct.unpack_from('<4I',raw,4)
    start = 16924+9*vertices+4*indices
    collision = json.loads(raw[start:start+size])
    streets = collision[1]
    return (raw[20:16924],raw[start+size+png:],collision[2:],streets[1:11],streets[12:])


def check(base, output):
    assert hashlib.sha256((base/'manifest.json').read_bytes()).hexdigest()==BASE_MANIFEST
    baseline,revision = (json.loads((folder/'manifest.json').read_bytes()) for folder in (base,output))
    tiles = {tile['file'] for tile in baseline['chunks'] if tile['x'] in (-512,-256) and tile['z'] in (-5888,-5632)}
    allowed = {'manifest.json',*tiles,*(str(Path(name).with_suffix('.trees')) for name in tiles)}
    paths = lambda folder:{file.relative_to(folder) for file in folder.rglob('*') if file.is_file()}
    files = paths(base)
    assert files==paths(output)
    changed = {}
    for file in sorted(files):
        original,new = (folder/file for folder in (base,output))
        if original.read_bytes()==new.read_bytes():
            continue
        assert str(file) in allowed,file
        if file.suffix=='.glc':
            assert protected_fields(original)==protected_fields(new),file
        changed[str(file)] = hashlib.sha256(new.read_bytes()).hexdigest()
    assert revision['landmarks'][-1]['id']==NAME and {row['way'] for row in revision['tunnels'][-2:]}==set(BORES)
    revision['landmarks'].pop(); del revision['tunnels'][-2:]
    for before,after in zip(baseline['chunks'],revision['chunks'],strict=True):
        if after['file'] in tiles:
            assert after['bytes']==(output/after['file']).stat().st_size
            after['bytes']=before['bytes']
    assert revision==baseline
    print(json.dumps(dict(compared=len(files),changed=changed),indent=2))


if __name__=='__main__':
    check(*map(Path,sys.argv[1:]))
