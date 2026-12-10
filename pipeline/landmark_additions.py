"""List landmarks modelled after the pack in its manifest (moved from web/src/landmark-additions.ts).

Fix step for pipeline/fixes/landmark-additions.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only landmark-additions

Each place's `params.entry` is a manifest landmark entry (id, name, file under
public/landmarks/, position [x, y, z] world metres, rotation in degrees,
collision, lods, sphere, bytes). Entries whose id the manifest already lists
are skipped; the others are appended to `landmarks` in data-file order,
leaving every other byte of the manifest unchanged.
"""
import json
from pathlib import Path


def append_to_list(text, name, items):
    """`text` (a compact manifest) with the encoded `items` appended to its top-level list `name`."""
    key = f'"{name}":['
    if text.count(key) != 1:
        raise ValueError(f'Cannot locate the {name} list in the manifest')
    start = text.index(key) + len(key)
    depth, at = 1, start
    while depth:
        ch = text[at]
        if ch == '"':
            at = text.index('"', at + 1)
            while text[at-1] == '\\':
                at = text.index('"', at + 1)
        elif ch in '[{':
            depth += 1
        elif ch in ']}':
            depth -= 1
        at += 1
    end = at - 1
    sep = '' if end == start else ','
    return text[:end] + sep + ','.join(items) + text[end:]


def apply(world, fix):
    """Fix step for fixes/landmark-additions.json (see pipeline/fixes.py)."""
    path = Path(world)/'manifest.json'
    text = path.read_text(encoding='utf-8')
    listed = {entry['id'] for entry in json.loads(text).get('landmarks', [])}
    new = [p['params']['entry'] for p in fix['places'] if p['params']['entry']['id'] not in listed]
    if not new:
        return '0 landmarks added'
    path.write_text(append_to_list(text, 'landmarks', [json.dumps(e, ensure_ascii=False, separators=(',', ':')) for e in new]), encoding='utf-8', newline='')
    return f'{len(new)} landmarks added'
