"""Grade only the forecourt between the hall and the drop-off loop."""
import numpy as np

from road_grading import eval_bspline_grid


CENTER = (-3775.81539390778, -8558.02301961002)
COS, SIN = .94674309, .32198994
ROAD_CONTACTS = ((-3750.1,-8431.5), (-3719.4,-8442.0))
ROAD_DISTANCE = 128.0
PLATFORM_END = 45.0


def frame(east, south):
    east, south = east-CENTER[0], south-CENTER[1]
    return east*COS-south*SIN, east*SIN+south*COS


def shape(east, south, original, contacts):
    across, along = frame(east, south)
    level = np.clip(np.mean(contacts),168.17,171.97)
    end = contacts[0]+np.clip((across+16.5)/32.5,0,1)*(contacts[1]-contacts[0])
    progress = np.clip((along-PLATFORM_END)/(ROAD_DISTANCE-PLATFORM_END),0,1)
    target = level+progress*(end-level)
    blend = (np.clip((along-1)/12,0,1)*np.clip((ROAD_DISTANCE+4-along)/10,0,1)
             *np.clip((40-abs(across))/12,0,1))
    return original+blend*(target-original)


def grade(terrain, original, wet, left, top, spacing, controls):
    east, south = np.array(ROAD_CONTACTS).T
    columns = np.rint((east-left)/spacing).astype(int)
    rows = np.rint((south-top)/spacing).astype(int)
    contacts = np.maximum(original[rows,columns]/10,eval_bspline_grid(controls,left,top,east,south))
    level = float(np.clip(np.mean(contacts),168.17,171.97))
    if np.max(np.abs(contacts-level))/(ROAD_DISTANCE-PLATFORM_END) > 1/12:
        raise ValueError(f'West station approaches require another landing: {contacts}')
    columns = np.arange(int((-3832-left)//spacing), int((-3672-left)//spacing)+1)
    rows = np.arange(int((-8576-top)//spacing), int((-8412-top)//spacing)+1)
    window = np.ix_(rows,columns)
    east, south = np.meshgrid(left+columns*spacing,top+rows*spacing)
    for field in (terrain, original):
        graded = np.rint(shape(east,south,field[window]/10,contacts)*10)
        field[window] = np.where(wet[window],field[window],graded)
    return round(level,2)


def pave(output, manifest, palette):
    from shapely import Polygon, STRtree
    from service_streets import bake_footprints
    corners = [(-21,30),(21,30),(21,122),(-21,122)]
    plaza = Polygon([(CENTER[0]+COS*across+SIN*along,CENTER[1]-SIN*across+COS*along)
                     for across,along in corners])
    return bake_footprints(output,manifest,palette,STRtree([plaza]),sidewalk=True)
