"""Stairs down from footbridge ends that stand metres above their landing (IDOK-1202).

Part of the zz-deck-end-refit step (pipeline/deck_end_refit.py runs it before landing the ends). The connectivity
audit (category E) finds ~110 deck ends more than `maxStep` (2.5 m) above the walking surface beyond them. Most are
footbridges over roads and rails whose OSM way stops where its stairs begin: the stairs are not mapped as part of
the bridge, so the deck ends in mid-air.

For such an end (deck above the landing by `maxStep`..`stairsMax` m, end no wider than `stairsWidth` m) a straight
flight continues the deck outward along the end's normal: a first tread from the end edge itself (sharing its
vertices, so the end closes), then risers of at most `riser` m and treads of `tread` m down to the landing, and a
`foot` m landing slab. The triangles are appended to section 10 of the end's tile and listed as thin deck faces
(collision element 2), so the client draws them with the deck material and a 0.6 m stringer along both sides, and
the walker climbs them (autostep 0.62 m). The refit that follows lands the foot like any other end.

A flight is only built where it fits: not over water, no other deck within its height range above its footprint, and
the drawn ground under every tread below the tread. The whole flight goes into the end's tile, even where it runs a
few metres past the tile border, so it is drawn and collided as one piece.
A blocked straight flight is tried turned (IDOK-1204): a landing slab beyond the end, as deep as the end is wide
(1.5-3 m), and the flight leaving its left or right side along the end line; both must fit the same way.
"""
import numpy as np

DEFAULTS = {
    'stairs': True,
    'stairsMax': 12.0,   # m; higher ends are interchanges, reported only
    'stairsWidth': 7.0,  # m; a wider end gets stairs only when its deck is thin (a footbridge, not a road)
    'stairsWideMax': 30.0,   # m; station concourse bridges
    'riser': 0.17,       # m
    'tread': 0.30,       # m
    'foot': 0.6,         # m landing slab at the bottom
    'turn': True,        # a blocked straight flight is tried turned 90 degrees off a landing slab (IDOK-1204)
    'turnLanding': 3.0,  # m; the landing is as deep as the end is wide, within turnMin..turnLanding
    'turnMin': 1.5,      # m
}


def _quad_strip(a, b, up):
    """Triangles between two polylines with the same number of points, facing `up` (+1 up / outward)."""
    out = []
    for k in range(len(a) - 1):
        for tri in ((a[k], a[k + 1], b[k + 1]), (a[k], b[k + 1], b[k])):
            p0, p1, p2 = (np.asarray(v, np.float64) for v in tri)
            n = np.cross(p1 - p0, p2 - p0)
            out.append(tri if np.dot(n, up) >= 0 else (tri[0], tri[2], tri[1]))
    return out


def flight(end, vert, ground, p):
    """(world-metre triangles, info) of a flight from `end` down to where its slope meets `ground(x, z)`, or
    (None, reason)."""
    ids = sorted({v for a, b, _ in end['edges'] for v in (a, b)})
    return _flight(vert[ids], end['centre'], end['normal'], end['along'], ground, p)


def turned(end, vert, ground, at, decks, p):
    """A flight turned 90 degrees (IDOK-1204), for ends whose straight flight is blocked by water, rising ground or
    another deck: a landing slab `turnLanding` m deep beyond the end, and the flight leaving its left or right side
    along the end line. (triangles, info, side end) of the first that fits, or (None, reason)."""
    ids = sorted({v for a, b, _ in end['edges'] for v in (a, b)})
    anchors = vert[ids]
    normal, along, centre = end['normal'], end['along'], end['centre']
    u = (anchors[:, [0, 2]] - centre) @ along
    order = np.argsort(u)
    anchors, u = anchors[order], u[order]
    if len(anchors) < 2:
        return None, 'short'
    top = float(anchors[:, 1].mean())
    out0 = float(((anchors[:, [0, 2]] - centre) @ normal).max())
    deep = min(max(float(u[-1] - u[0]), p['turnMin']), p['turnLanding'])
    nrm = np.array([normal[0], 0.0, normal[1]])
    base = np.array([centre[0], top, centre[1]])
    side = np.array([along[0], 0.0, along[1]])
    edge = [tuple(a) for a in anchors]
    outer = [tuple(base + side*uu + nrm*(out0 + deep)) for uu in u]
    landing = _quad_strip(edge, outer, [0, 1, 0])
    pad = dict(top=top, bottom=top, length=deep, steps=0, u=(u[0], u[-1]), out0=out0)
    reason = fits(pad, end, decks, at, p)
    if reason:
        return None, 'landing ' + reason
    last = 'turn'
    for sign, k in ((1, -1), (-1, 0)):
        corner = np.array(edge[k])
        far = np.array(outer[k])
        pts = np.array([corner, far])
        n2 = along*sign
        mid = pts[:, [0, 2]].mean(axis=0)
        tris, info = _flight(pts, mid, n2, normal, ground, p)
        if tris is None:
            last = info
            continue
        reason = fits(info, dict(centre=mid, normal=n2, along=normal), decks, at, p)
        if reason:
            last = reason
            continue
        return np.concatenate([np.array(landing), tris]), info, None
    return None, last


def _flight(anchors, centre, normal, along, ground, p):
    """Flight from the edge through `anchors` (world m) outward along `normal`."""
    end = dict(centre=centre)
    u = (anchors[:, [0, 2]] - end['centre']) @ along
    order = np.argsort(u)
    anchors, u = anchors[order], u[order]
    if len(anchors) < 2:
        return None, 'short'
    top = float(anchors[:, 1].mean())
    out0 = float(((anchors[:, [0, 2]] - end['centre']) @ normal).max())
    slope = p['riser']/p['tread']
    height = None
    for d in np.arange(p['tread'], p['stairsMax']/slope + p['tread'], 0.1):
        x, z = end['centre'] + normal*(out0 + d)
        floor = ground(x, z) + p['endsAbove']
        if top - (d - p['tread'])*slope <= floor:
            height = top - floor
            break
    if height is None or not p['maxStep'] < height <= p['stairsMax']:
        return None, 'height'
    steps = int(np.ceil(height/p['riser']))
    riser = height/steps
    nrm = np.array([normal[0], 0.0, normal[1]])
    base = np.array([end['centre'][0], 0.0, end['centre'][1]])
    side = np.array([along[0], 0.0, along[1]])

    def line(d, y):
        return [tuple(base + side*uu + nrm*d + [0, y, 0]) for uu in u]
    tris = []
    edge = [tuple(a) for a in anchors]
    d, y = out0 + p['tread'], top
    tris += _quad_strip(edge, line(d, y), [0, 1, 0])
    for k in range(steps):
        y2 = top - (k + 1)*riser
        tris += _quad_strip(line(d, y), line(d, y2), nrm)
        run = p['foot'] if k == steps - 1 else p['tread']
        tris += _quad_strip(line(d, y2), line(d + run, y2), [0, 1, 0])
        d, y = d + run, y2
    return np.array(tris), dict(top=top, bottom=y, length=d - out0, steps=steps, u=(u[0], u[-1]), out0=out0)


def fits(info, end, decks, at, p):
    """None when the flight's footprint is on loaded tiles, dry, clear of other decks and above the ground, else
    the reason. `at(x, z)` is the tile under a point."""
    normal, along = end['normal'], end['along']
    for d in np.arange(info['out0'] + 0.5, info['out0'] + info['length'], 0.5):
        f = (d - info['out0'])/info['length']
        y = info['top'] + (info['bottom'] - info['top'])*f
        for uu in np.linspace(info['u'][0], info['u'][1], 4):
            x, z = end['centre'] + along*uu + normal*d
            tile = at(x, z)
            if tile is None:
                return 'no tile'
            g, water = tile.ground(x, z)
            if water is not None:
                return 'water'
            if g > y + 0.15:
                return 'ground'
            if any(info['bottom'] - 0.5 < h < info['top'] + 3.0 for h, _ in decks.heights_at(x, z)):
                return 'deck'
    return None


def _thin(end, decks, tiles):
    """Whether the deck faces along the end are thin (footbridges; collision element 2 / element 8's thin list)."""
    pairs = {frozenset((a, b)) for a, b, _ in end['edges']}
    vid = decks.vid
    hit = [t for t in np.nonzero(np.isin(vid, list({v for pr in pairs for v in pr})).sum(axis=1) >= 2)[0]
           if any(frozenset((vid[t, k], vid[t, (k + 1) % 3])) in pairs for k in range(3))]
    thin = 0
    for t in hit:
        ti, kind, row = decks.owner[t]
        thin += row in tiles[ti].members[kind][0]
    return bool(hit) and thin*2 >= len(hit)


def add_stairs(tiles, decks, ends, tiles_at, p, tile_of):
    """Build flights for the stair ends: ({tile name: [world triangles]}, built list, {reason: ends left})."""
    built, report, left = {}, [], {}

    def at(x, z):
        return tile_of(tiles_at, x, z)

    def ground(x, z):
        tile = at(x, z)
        return tile.ground(x, z)[0] if tile is not None else np.inf
    for end in ends:
        if end.get('side'):
            continue
        keep = np.abs(end['steps']) <= p['maxStep']
        if keep.sum() >= max(2, (len(keep) + 1)//2):
            continue   # the refit lands it
        step = float(np.median(end['steps']))
        reason = None
        if not (-p['stairsMax'] <= step < -p['maxStep']):
            reason = 'deck below' if step > 0 else 'too high'
        elif at(*end['centre']) is None:
            reason = 'no tile'
        else:
            width = np.ptp((decks.vert[[v for a, b, _ in end['edges'] for v in (a, b)]][:, [0, 2]] - end['centre'])
                           @ end['along'])
            if width > p['stairsWideMax'] or (width > p['stairsWidth'] and not _thin(end, decks, tiles)):
                reason = 'road'
        if reason is None:
            tris, info = flight(end, decks.vert, ground, p)
            reason = info if tris is None else fits(info, end, decks, at, p)
            if reason in ('water', 'ground', 'deck') and p['turn']:
                got = turned(end, decks.vert, ground, at, decks, p)
                if got[0] is None:
                    reason = f'{reason}, turned: {got[1]}'
                else:
                    tris, info, reason = got
                    info['turned'] = True
        if reason:
            left[reason] = left.get(reason, 0) + 1
            continue
        built.setdefault(at(*end['centre']).name, []).append(tris)
        report.append(dict(x=round(float(end['centre'][0]), 1), z=round(float(end['centre'][1]), 1),
                           height=round(info['top'] - info['bottom'], 2), steps=info['steps'],
                           **({'turned': True} if info.get('turned') else {})))
    return built, report, left
