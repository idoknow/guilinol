"""Bake the public plaza south of the civic hall, excluding the park and lawns."""
from shapely import STRtree, union_all
from shapely.geometry import Polygon, box

from common import load_osm
from features import area
from service_streets import bake_footprints

LAWNS = (1005884440, 1005884441, 1025797683, 1025797684, 1467315621, 1467315622)


def plaza_shape():
    wanted = {('relation', 13475894), ('way', 710602584), *(('way', key) for key in LAWNS)}
    shapes = {(item['type'], item['id']): area(item) for item in load_osm()
              if (item['type'], item['id']) in wanted}
    hall, park = shapes['relation', 13475894], shapes['way', 710602584]
    limits = box(-12769, hall.bounds[3], -12400, park.bounds[3])
    def shadow(shape, end):
        ring = shape.exterior.coords
        return union_all([Polygon([first, second, (second[0], end), (first[0], end)])
                          for first, second in zip(ring, ring[1:]) if first[0] != second[0]])
    protected = union_all([hall, shadow(park, limits.bounds[3]+1),
                           *(shapes['way', key] for key in LAWNS)])
    return limits.difference(protected.buffer(.03, join_style='mitre'))


def bake_plaza(output, manifest, palette):
    return bake_footprints(output, manifest, palette, STRtree([plaza_shape()]), sidewalk=True)
