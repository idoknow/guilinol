"""Write the single changed world file to a separate integration directory."""
import argparse
import hashlib
import json
from pathlib import Path

from common import ll2xz
from landmarks.world_surface import Surface


def overlay(source, output):
    raw = (source/'manifest.json').read_bytes()
    if hashlib.sha256(raw).hexdigest() != '53603ab0cc5b7be725ae9a894ba1b8cf3a80be6e4aa23ad21bcdf235e393b2fc':
        raise ValueError('Expected world-24e2b60b5bf5')
    output.mkdir(exist_ok=False)
    root = Path(__file__).resolve().parents[1]
    spec = next(entry for entry in json.loads((root/'pipeline/landmarks.json').read_bytes()) if entry['id']=='xishan_park')
    manifest = json.loads(raw)
    east,south = ll2xz(*reversed(spec['anchor']))
    model = root/'public'/spec['model']
    manifest['landmarks'].append(dict(id=spec['id'], name=spec['name'], rotation=0, file=spec['model'],
        bytes=model.stat().st_size, collision=spec['collision'], position=[east,round(Surface(source,manifest).sample(east,south)[0],2),south],
        **json.loads(model.with_suffix('.json').read_bytes())))
    (output/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,separators=(',',':'))+'\n')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path); parser.add_argument('output',type=Path)
    options=parser.parse_args(); overlay(options.source,options.output)
