"""Fit native street edges, parallel carriageways and divider openings to surveyed rail chords."""

import gzip
import itertools
import json
import math
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np
from common import load_osm
from features import points
from section_track_strips import section_strips
from shapely import LineString, Point, STRtree, box, union_all


def open_dividers(path, strip):
    raw = gzip.decompress(path.read_bytes())
    count, indices, size = struct.unpack_from("<3I", raw, 4)
    offset = 16924 + 9 * count + 4 * indices
    collision = json.loads(raw[offset : offset + size])
    streets = collision[1]
    if len(streets) <= 9:
        return
    rebuilt = []
    for row in streets[9]:
        kind, x, z, heading, span, *extras = row
        if kind not in (1, 2, 5, 6, 7, 8, 12):
            rebuilt.append(row)
            continue
        center = np.array([x, z]) / 10
        v = np.array([math.cos(heading / 100), math.sin(heading / 100)]) * span / 20
        exact = kind in (1, 2, 7, 12) and len(extras) >= 4
        ends = (
            np.array(extras[:4]).reshape(2, 2) / 100
            if exact
            else [center - v, center + v]
        )
        line = LineString(ends)
        if not line.intersects(strip):
            rebuilt.append(row)
            continue
        keep = line.difference(strip)
        for segment in getattr(keep, "geoms", [keep]):
            if segment.length < 0.3:
                continue
            mid = segment.interpolate(0.5, normalized=True)
            item = [
                kind,
                round(mid.x * 10),
                round(mid.y * 10),
                heading,
                round(segment.length * 10),
            ]
            if exact:
                item.extend(
                    round(a * 100)
                    for p in (segment.coords[0], segment.coords[-1])
                    for a in p
                )
            rebuilt.append(item)
    if streets[9] == rebuilt:
        return
    streets[9] = rebuilt
    data = json.dumps(collision, separators=(",", ":")).encode()
    path.write_bytes(
        gzip.compress(
            raw[:12]
            + struct.pack("<I", len(data))
            + raw[16:offset]
            + data
            + raw[offset + size :],
            mtime=0,
        )
    )


def fit(world, manifest, osm_ways, design):
    survey = json.loads(
        (
            Path(__file__).with_name("rail-sections")
            / "reference/17-guilinnan-bands.json"
        ).read_bytes()
    )
    ways = {
        w["id"]: LineString(points(w))
        for w in load_osm()
        if w["type"] == "way"
        and w["id"] in {int(k) for group in survey.values() for k in group}
    }
    tiles = {(t["x"], t["z"]): t for t in manifest["chunks"]}
    # Previously fitted full-width Wanfu panels own their lane grades. Preserve
    # their approaches while lowering the separate native shoulder geometry.
    wanfu_tiles = {
        t["file"]
        for t in json.loads(
            (
                Path(__file__).with_name("rail-sections")
                / "reference/17-wanfu-crossings.json"
            ).read_bytes()
        )["paving"]
    }
    dividers = defaultdict(list)
    surfaces = []
    for rail, x, z, h, bx, bz, bh, flags in section_strips(world)["17-guilinnan"]:
        if rail not in ways:
            continue
        axis = ways[rail]
        station = axis.project(Point((x + bx) / 2, (z + bz) / 2))
        kinds = {
            kind
            for kind, ranges in survey.items()
            if any(
                lo - 0.01 <= station <= hi + 0.01
                for lo, hi in ranges.get(str(rail), [])
            )
        }
        if not kinds:
            continue
        segment = LineString([(x, z), (bx, bz)])
        band = segment.buffer(5, cap_style="square")
        surfaces.append(band)
        for ox in range(
            int(band.bounds[0] // 256) * 256, int(band.bounds[2] // 256) * 256 + 1, 256
        ):
            for oz in range(
                int(band.bounds[1] // 256) * 256,
                int(band.bounds[3] // 256) * 256 + 1,
                256,
            ):
                if (ox, oz) not in tiles or not box(
                    ox, oz, ox + 256, oz + 256
                ).intersects(band):
                    continue
                tiles[ox, oz]["guilinnanPaving"] = True
                style = tiles[ox, oz].setdefault("stationPaving", {})
                ends = [
                    round(x - ox, 6),
                    round(z - oz, 6),
                    round(bx - ox, 6),
                    round(bz - oz, 6),
                ]
                if kinds & {"pavement", "parallel", "divider", "ballast"}:
                    field = (
                        "vergeCeilings"
                        if tiles[ox, oz]["file"] in wanfu_tiles
                        else "tracksideShoulders"
                    )
                    style.setdefault(field, []).append(
                        [*ends, 3.82, h + 0.035, bh + 0.035]
                    )
                if "parallel" in kinds:
                    style.setdefault("parallelFloors", []).append(
                        [*ends, 3.82, h - 0.44, bh - 0.44, True]
                    )
                if "crossing" in kinds and tiles[ox, oz]["file"] not in wanfu_tiles:
                    planes = style.setdefault("crossingGrades", [])
                    planes.extend(
                        [
                            [*ends, 3.85, h + 0.040, bh + 0.040],
                            [*ends, 3.85, h - 0.012, bh - 0.012, True],
                        ]
                    )
                if "ballast" in kinds:
                    style.setdefault("ballastCuts", []).append(
                        [*ends, 3.85, h - 0.06, bh - 0.06]
                    )
                if "divider" in kinds:
                    dividers[ox, oz].append(
                        LineString([ends[:2], ends[2:]]).buffer(
                            4.65, cap_style="square"
                        )
                    )
    for key, bands in dividers.items():
        tile = tiles[key]
        path = world / tile["file"]
        open_dividers(path, union_all(bands))
        tile["bytes"] = path.stat().st_size

    profiles = json.loads(
        (
            Path(__file__).with_name("rail-sections")
            / "reference/17-guilinnan-crossfalls.json"
        ).read_bytes()
    )
    for site in profiles:
        profile = site["profile"]
        origin = np.asarray(profile["origin"])
        direction = np.asarray(profile["direction"])
        a, b = [
            origin + direction * k
            for k in (profile["heights"][0][0], profile["heights"][-1][0])
        ]
        footprint = LineString([a, b]).buffer(
            profile["halfWidth"] + profile["blend"], cap_style="square"
        )
        for ox, oz in tree_keys(footprint, tiles):
            tile = tiles[ox, oz]
            tile["guilinnanPaving"] = True
            local = dict(profile, origin=(origin - [ox, oz]).tolist())
            tile.setdefault("stationPaving", {}).setdefault(
                "crossingProfiles", []
            ).append(local)
    # The surveyed ties use the same float32 vertices as the rendered street.
    reference = Path(__file__).with_name("rail-sections") / "reference/17-guilinnan-pavement-ties.json"
    tiles_by_file = {tile["file"]: tile for tile in tiles.values()}
    for tile_name, ties in json.loads(reference.read_bytes()).items():
        tile = tiles_by_file[tile_name]
        tile["guilinnanPaving"] = True
        tile.setdefault("stationPaving", {})["pavementTies"] = ties
    # The residential chain and split junction edges are resampled by the road bake.
    excluded = {design["way"], *(j["way"] for j in design["junctions"])}
    tree = STRtree(surfaces)
    from station_roads import half_width

    owners = []
    for w in osm_ways.values():
        if (
            w["id"] in excluded
            or not w.get("tags", {}).get("highway")
            or len(w.get("geometry", [])) < 2
        ):
            continue
        xy = points(w)
        width = half_width(w) + 1
        if not tree.query(LineString(xy), predicate="dwithin", distance=width).size:
            continue
        for i, (a, b) in enumerate(itertools.pairwise(xy)):
            if (
                a != b
                and tree.query(
                    LineString([a, b]), predicate="dwithin", distance=width
                ).size
            ):
                owners.append(dict(w, nodes=w["nodes"][i : i + 2]))
    return owners


def tree_keys(footprint, tiles):
    xmin, zmin, xmax, zmax = footprint.bounds
    for x in range(int(xmin // 256) * 256, int(xmax // 256) * 256 + 1, 256):
        for z in range(int(zmin // 256) * 256, int(zmax // 256) * 256 + 1, 256):
            if (x, z) in tiles and footprint.intersects(box(x, z, x + 256, z + 256)):
                yield x, z
