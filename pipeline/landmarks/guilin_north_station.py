"""East forecourt and station shell; all plan coordinates originate in the November OSM snapshot."""
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw
from shapely import Polygon, box, constrained_delaunay_triangles, union_all
from shapely.affinity import translate
from shapely.geometry.polygon import orient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import ll2xz, load_osm
from features import area, points, polygons
from m26_16_kit import export_landmark_glb, get_font
from seam_streets import Streets
from uni_kit import edges, quad, slab
from world_surface import LandmarkSurface, Surface

NAME = 'guilin_north_station'
CENTER = ll2xz(25.33185, 110.29745)
BORES = (1013517918, 1013517919)


def local(shape):
    return translate(shape, -CENTER[0], -CENTER[1])


def skin(builder, shape, top, bottom=None, entry=None):
    for triangle in constrained_delaunay_triangles(shape).geoms:
        builder.face([(x, top, z) for x, z in list(triangle.exterior.coords)[:3]], (0, 1, 0), 'roof')
    for ring in [shape.exterior, *shape.interiors]:
        for _, start, end, length, axis, normal in edges(np.asarray(ring.coords[:-1]), .05):
            direction = np.asarray(axis)
            steps = set(np.linspace(0, length, 1 + int(np.ceil(length / 4))))
            portal = entry is not None and np.allclose(start, entry)
            if portal:
                steps.update((length / 2 - 4, length / 2 + 4))
            ordered = sorted(steps)
            for left, right in zip(ordered, ordered[1:]):
                a, b = start + left * direction, start + right * direction
                floor = [builder.grade(*point) - .04 if bottom is None else bottom for point in (a, b)]
                if portal and abs((left + right - length) / 2) < 4:
                    floor = [top - 7] * 2
                face = [(a[0], floor[0], a[1]), (b[0], floor[1], b[1]),
                        (b[0], top, b[1]), (a[0], top, a[1])]
                outward = (normal[0], 0, normal[1])
                builder.face(face, outward, 'wall'); builder.hit_quad(face, outward)
            if length >= 8:
                quad(builder, start + direction, end - direction, top - 6, top - .7, .05, normal, 'glass')
                if builder.detail:
                    for offset in np.arange(2, length - 1, 3.4):
                        pillar = start + direction * offset
                        quad(builder, pillar, pillar + .18 * direction, top - 6, top - .7, .09, normal, 'wall')


def paving(builder, shape, role):
    if shape.is_empty:
        return
    left, north, right, south = shape.bounds
    for east in range(int(np.floor(left / 4))*4, int(np.ceil(right)), 4):
        for z in range(int(np.floor(north / 4))*4, int(np.ceil(south)), 4):
            clipped = shape.intersection(box(east, z, east+4, z+4))
            for part in polygons(clipped):
                for tri in constrained_delaunay_triangles(part).geoms:
                    face = [(x-CENTER[0], builder.grade(x-CENTER[0], y-CENTER[1])+.04, y-CENTER[1])
                            for x, y in list(tri.exterior.coords)[:3]]
                    builder.face(face, (0, 1, 0), None, street_role=role)


def main(out):
    wanted = {6792962, 692420989, *BORES}
    rows = {row['id']: row for row in load_osm() if row['id'] in wanted}
    footprint = area(rows[6792962]); hall = orient(local(footprint))
    if len(hall.interiors) != 2:
        raise ValueError('Recheck north station courtyards')
    bus = area(rows[692420989]); world = Surface(); streets = Streets(world)
    world.entries.setdefault(NAME, dict(position=[CENTER[0], world.sample(*CENTER)[0], CENTER[1]], rotation=0))
    surface = LandmarkSurface(world, NAME)
    facade = max((edge for edge in edges(np.array(hall.exterior.coords[:-1]))
                  if edge[-1][0] > .65 and abs((edge[1][1]+edge[2][1])/2)<55), key=lambda edge:edge[3])
    _, start, end, length, axis, normal = facade
    axis, normal = np.array(axis), np.array(normal); mid = (start+end)/2
    tower = orient(Polygon([mid + axis*along + normal*depth for along, depth in
                            ((-12,-20),(12,-20),(12,0),(-12,0))]).intersection(hall))
    court = Polygon([(-235,-5728),(-207,-5758),(-148,-5766),(-152,-5702),(-239,-5687)]).difference(footprint)
    taxi = Polygon([(-150,-5752),(-144,-5748),(-151,-5710),(-155,-5707)])
    paved = union_all([court, taxi, bus]); existing = []
    for origin in world.files:
        if paved.intersects(box(*origin, origin[0]+world.size, origin[1]+world.size)):
            tree, _, _ = streets.tile(origin)
            existing.extend(tree.geometries[tree.query(paved,predicate='intersects')])
    mask = union_all(existing); exclusions = []; rails = []
    for key in BORES:
        first, last = np.array(points(rows[key])); delta = last-first; side = np.array([-delta[1], delta[0]])/np.linalg.norm(delta)
        for mouth, inner in ((first, first+.35*delta),(last,last-.35*delta)):
            exclusions.append(Polygon([mouth-side*3.2, mouth+side*3.2, inner+side*3.2, inner-side*3.2]))
            rails.append((mouth, inner, side if key==BORES[0] else -side))
    avoid = union_all([mask,*exclusions]); court = court.difference(union_all([avoid,bus,taxi])); vehicle = union_all([bus,taxi]).difference(avoid)
    image = Image.new('RGB',(512,512),'#e2e0dc'); draw = ImageDraw.Draw(image)
    rects = {'wall':(0,0,32,32),'roof':(32,0,32,32),'glass':(64,0,32,32),'sign':(0,64,512,160)}
    draw.rectangle((32,0,63,31),fill='#9c9d9f');draw.rectangle((64,0,95,31),fill='#627f8b')
    draw.text((256,112),'桂 林 北 站',font=get_font(76,sans=True),fill='#9e332f',anchor='mm')
    draw.text((256,192),'GUILINBEI RAILWAY STATION',font=get_font(27,sans=True),fill='#383e40',anchor='mm')

    def build(builder):
        top = max(builder.grade(*point) for point in hall.exterior.coords) + 12
        skin(builder,hall,top,entry=start); skin(builder,tower,top+10,bottom=top)
        slab(builder,mid-13*axis,mid+13*axis,top-7.1,.42,5,normal,'roof')
        for offset in (-12,-6,6,12):
            post = mid+offset*axis+4.5*normal; base = builder.grade(*post)-.04
            builder.box(post[0],base,post[1],.62,top-7.1-base,.62,'wall',collide=True)
        sign = mid + normal*.12
        corners = [(sign + axis*offset,level) for offset,level in
                   ((-10,top+4),(10,top+4),(10,top+9),(-10,top+9))]
        builder.face([(p[0],h,p[1]) for p,h in corners],(normal[0],0,normal[1]),'sign',uvs=[(1,1),(0,1),(0,0),(1,0)])
        paving(builder,court,'sidewalk'); paving(builder,vehicle,'road')
        for mouth,inner,outward in rails:
            stops = np.linspace(.04, .98, 24)
            for first, last in zip(stops, stops[1:]):
                segment = [mouth + fraction*(inner-mouth) + 3.25*outward - CENTER for fraction in (first,last)]
                heights = [builder.grade(*point) for point in segment]
                cap = []
                for offset, facing in ((0, -outward), (.18, outward)):
                    low = [(point[0]+offset*outward[0], h-.04, point[1]+offset*outward[1]) for point,h in zip(segment,heights)]
                    high = [(east,y+.89,south) for east,y,south in low]
                    wall = [*low,*reversed(high)]
                    builder.face(wall, (facing[0],0,facing[1]), 'wall')
                    builder.hit_quad(wall,(facing[0],0,facing[1]))
                    cap.extend(high if offset==0 else reversed(high))
                builder.face(cap,(0,1,0),'wall')
    export_landmark_glb(out/(NAME+'.glb'),image,rects,build,NAME,surface=surface)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
