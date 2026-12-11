"""Deviation-capped centreline smoothing for OSM road polylines (IDOK-963).

Raw OSM nodes sit tens of metres apart on gentle curves, so every centreline-derived
layer (pavement buffer, kerbs, lane stripes, medians and the traffic road graph)
inherits visible kinks. Chaikin corner cutting on a densified line removes them while
the Hausdorff cap keeps sharp junction corners and straight roads untouched.
"""

import math

import numpy as np
from shapely import hausdorff_distance
from shapely.geometry import LineString, Point

MAX_SEGMENT = 8.0
MAX_DEVIATION = 0.25
CHAIN_STEP = 4.0


def smooth_centerline(line):
    if len(line.coords) < 3:
        return line
    coords = np.asarray(line.segmentize(MAX_SEGMENT).coords)
    for _ in range(2):
        cut = [coords[0]]
        for a, b in zip(coords[:-1], coords[1:]):
            cut.append(a * 0.75 + b * 0.25)
            cut.append(a * 0.25 + b * 0.75)
        cut.append(coords[-1])
        coords = np.asarray(cut)
    smoothed = LineString(coords)
    deviation = hausdorff_distance(smoothed, line, densify=0.25)
    if deviation > MAX_DEVIATION or deviation < 1e-9:
        return line
    return smoothed


def smooth_way_chain(coords, refs, shared, synth):
    """Reposition exclusive shape nodes onto the smoothed line and densify long edges.

    Junction nodes (shared with another way) and both endpoints stay exactly where OSM
    put them; `synth` yields fresh ids for inserted nodes so lanes keep a connected chain.
    """
    if len(coords) < 3 or any(c is None for c in coords):
        return coords, refs
    raw = LineString(coords)
    smoothed = smooth_centerline(raw)
    if smoothed is raw:
        return coords, refs
    ratio = smoothed.length / raw.length
    kept, kept_refs, stations = [coords[0]], [refs[0]], [0.0]
    for i in range(1, len(coords) - 1):
        if refs[i] in shared:
            point = coords[i]
        else:
            point = smoothed.interpolate(raw.project(Point(coords[i])) * ratio).coords[0]
        kept.append(point)
        kept_refs.append(refs[i])
        stations.append(smoothed.project(Point(point)))
    kept.append(coords[-1])
    kept_refs.append(refs[-1])
    stations.append(smoothed.length)
    out_coords, out_refs = [kept[0]], [kept_refs[0]]
    for i in range(len(kept) - 1):
        a, b = kept[i], kept[i + 1]
        pieces = int(math.dist(a, b) // CHAIN_STEP)
        for k in range(1, pieces + 1):
            station = stations[i] + (stations[i + 1] - stations[i]) * k / (pieces + 1)
            out_coords.append(smoothed.interpolate(station).coords[0])
            out_refs.append(next(synth))
        out_coords.append(b)
        out_refs.append(kept_refs[i + 1])
    return out_coords, out_refs