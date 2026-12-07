"""West-bank carriageways and pedestrian surfaces built from the OSM survey."""
import numpy as np
from shapely.geometry import LineString, Point
from jiefang_layout import BANK_LIMIT, NATIVE_APPROACH, OSM, RAMPS, UPPER_ROADS, LOWER_ROADS, SIDE_ROAD, FOOTWAYS, WEST_STAIRS, EAST_STAIRS, STAIR_FOOT_TRIM, LOWER, UPPER, section, widths, libin_levels, lane_dividers, deck_level


def vertex(p,h):
    return np.array([p[0],h-(5.62-p[0]*1.3/281),p[1]])


def surface(model,left,right,material,collision=True):
    for a,b,c,d in zip(left,right,right[1:],left[1:]):
        model.mesh([a,b,c,d],[[0,1,2],[0,2,3]],material,collision)


def street(model,way):
    xy,n,along,y=section(way)
    l,r,w=widths(way)
    def edge(offset,up=0):
        points=xy+n*np.broadcast_to(offset,len(xy))[:,None]
        levels=libin_levels(points) if way in SIDE_ROAD else y
        return np.array([vertex(p,h) for p,h in zip(points,levels+up)])
    if way in SIDE_ROAD:
        surface(model,edge(l,0),edge(r,0),'road')
        return
    # Extend the upper sidewalk across the bridge expansion joint.
    if way in UPPER_ROADS:
        xy=xy.copy()
        xy[np.argmax(xy[:,0]),0]=-139.9
    # Flush sidewalk ends avoid a kerb across any turning movement.
    curb=.12*np.clip(np.minimum(along,along[-1]-along)/5,0,1)
    if way in LOWER_ROADS:
        # The two OSM ways meet within the continuous sidewalk.
        curb=.12*np.clip((BANK_LIMIT-abs(xy[:,1]))/5,0,1)
    if way in UPPER_ROADS+LOWER_ROADS:
        upper=way in UPPER_ROADS
        axis=0 if upper else 1
        ends=[p[axis] for ramp in RAMPS for p in OSM[ramp][[0,-1]]
              if (abs(p[1])<20)==upper]
        gap=np.min(abs(xy[:,axis,None]-ends),axis=1)
        curb*=np.clip((gap-10)/4,0,1)
        if upper:
            # One open mouth for both ramps of a pair: no sidewalk island between.
            mouth=[OSM[ramp][-1 if ramp in (RAMPS[1],RAMPS[2]) else 0,0]
                   for ramp in (RAMPS[:2] if way==UPPER_ROADS[0] else RAMPS[2:])]
            curb[(xy[:,0]>min(mouth))&(xy[:,0]<max(mouth))]=0
    if way in RAMPS:
        # The sidewalk meets the receiving sidewalk at the kerb, not in the
        # middle of the receiving road. Keep the last few metres as asphalt.
        down=way in (RAMPS[0],RAMPS[3])
        curb*=np.clip((along-(15 if down else 4))/3,0,1)
        curb*=np.clip((along[-1]-along-(4 if down else 15))/3,0,1)
        if way==258909978:
            branch=LineString(OSM[SIDE_ROAD[0]])
            distance=np.array([branch.distance(Point(p)) for p in xy+n*(r+w)[:,None]])
            curb*=np.clip((distance-4)/3,0,1)
    left,right=edge(l),edge(r)
    outer=edge(r+w,curb)
    if way in RAMPS:
        from jiefang_edges import join_bank
        join_bank(outer,n,w,along)
    surface(model,left,right,'road')
    surface(model,right,edge(r,curb),'curb_granite')
    sidewalk=edge(r,curb)
    for i in range(len(xy)-1):
        apron=max(curb[i:i+2])<.01
        surface(model,sidewalk[i:i+2],outer[i:i+2],'road' if apron else 'pave')
    for top in (left,outer):
        surface(model,top,top-[0,2.5,0],'stone',False)
    for divider in lane_dividers(way,l,r):
        surface(model,edge(divider-.09,.035),edge(divider+.09,.035),'paint_white',False)
    if way==1531308428:
        # Low stone parapet and white handrail, with openings at the stair
        # landings and at the plaza crossing shown in photos 37 and 43.
        for i,(a,b) in enumerate(zip(outer,outer[1:])):
            z=xy[i:i+2,1].mean()
            if min(abs(z-v) for v in (-94,-45,-27,27,42,45,91,100))<5:continue
            surface(model,[a,b],[a+[0,.50,0],b+[0,.50,0]],'stone',False)
            model.beam(a+[0,.86,0],b+[0,.86,0],.065,'white',6)
            model.box(a[0],a[1]+.49,a[2],.10,.4,.10,'white')
    if way in RAMPS:
        # Two lane arrows point along the original one-way OSM node order.
        i=len(xy)//2
        forward=xy[i+1]-xy[i];forward/=np.linalg.norm(forward)
        for offset in (-1.5,2):
            center=xy[i]+n[i]*offset
            pts=[center+forward*a+n[i]*b for a,b in ((2,0),(.1,-.65),(.1,-.18),(-2,-.18),(-2,.18),(.1,.18),(.1,.65))]
            elev=y[i]+.035
            slope=(y[i+1]-y[i])/np.linalg.norm(xy[i+1]-xy[i])
            model.mesh([vertex(p,elev+np.dot(p-center,forward)*slope) for p in pts],
                       [[0,1,6],[2,3,4],[2,4,5]],'paint_white')
        for i,(a,b) in enumerate(zip(outer,outer[1:])):
            if min(curb[i:i+2])<.10:continue
            model.beam(a+[0,1,0],b+[0,1,0],.075,'handrail_white',6)
            for t in np.arange(0,1,3.5/max(1,along[i+1]-along[i])):
                p=a+(b-a)*t
                model.box(p[0],p[1],p[2],.12,1.0,.12,'granite')


STAIR_PARAPET_Z=21.1


def gore(model,pair):
    """Pave between the inner edges of a ramp pair, so both read as one carriageway.

    The strip reuses the ramp edge vertices on both sides: a resampled edge
    would leave hairline cracks against the ramps (IDOK-804)."""
    edges=[]
    for way in pair:
        xy,n,_,y=section(way)
        points=xy+n*widths(way)[0][:,None]
        edges.append([vertex(p,h) for p,h in zip(points,y)])
    a,b=edges[0],edges[1][::-1] # the two ways run in opposite directions
    i=j=0
    while i<len(a)-1 or j<len(b)-1:
        # Advance along whichever side gives the shorter diagonal.
        left=j==len(b)-1 or (i<len(a)-1 and np.linalg.norm(a[i+1]-b[j])<np.linalg.norm(a[i]-b[j+1]))
        corner=a[i+1] if left else b[j+1]
        face=[a[i],b[j],corner]
        up=np.cross(face[1]-face[0],face[2]-face[0])[1]
        if abs(up)>1e-6:
            model.mesh(face,[[0,1,2] if up>0 else [0,2,1]],'road',True)
        i,j=(i+1,j) if left else (i,j+1)


def stair_section(way):
    """OSM stair stations clipped to the deck parapet line.

    The OSM ways start inside the non-motorised lane. Building from that node
    ran the stair paving and white handrails across the pavement and parapet
    onto the carriageway, so the stair now begins at the balustrade opening.
    """
    xy,n,along,_=section(way)
    outside=np.abs(xy[:,1])>=STAIR_PARAPET_Z
    first=int(np.argmax(outside))
    if first==0:
        return xy,n,along
    a,b=xy[first-1],xy[first]
    t=(STAIR_PARAPET_Z-abs(a[1]))/(abs(b[1])-abs(a[1]))
    start=a+(b-a)*t
    tangent=(b-a)/np.linalg.norm(b-a)
    xy=np.vstack([start,xy[first:]])
    n=np.vstack([tangent[::-1]*[-1,1],n[first:]])
    along=np.r_[0,along[first:]-along[first-1]-t*(along[first]-along[first-1])]
    return xy,n,along


def stair_slope(model,slope):
    """Collision for one piece of a flight: a slope for feet and wheels, and the rails.

    `slope` holds the left and right edge, each as a pair of points.
    """
    model.solid.append(np.asarray([slope[0][0],slope[1][0],slope[1][1],slope[0][1]])[[[0,2,1],[0,3,2],[0,1,2],[0,2,3]]])
    for p,q in slope:
        wall=[p,q,q+[0,1.05,0],p+[0,1.05,0]]
        model.solid.append(np.asarray(wall)[[[0,1,2],[0,2,3],[2,1,0],[3,2,0]]])


def stairs(model,way):
    xy,n,along=stair_section(way)
    # The top step sits in the parapet opening; descend from there to the bank.
    y=UPPER+.18-(UPPER+.18-LOWER-.12)*np.clip(along/along[-1],0,1)
    for i,(a,b) in enumerate(zip(xy,xy[1:])):
        count=max(1,int(np.ceil(abs(y[i]-y[i+1])/.17)))
        for u,v in zip(np.arange(count)/count,np.arange(1,count+1)/count):
            start=a+(b-a)*u;end=a+(b-a)*v
            na=n[i]*(1-u)+n[i+1]*u;nb=n[i]*(1-v)+n[i+1]*v
            h=y[i]+(y[i+1]-y[i])*u
            left=[vertex(start-na*1.4,h),vertex(end-nb*1.4,h)]
            right=[vertex(start+na*1.4,h),vertex(end+nb*1.4,h)]
            surface(model,left,right,'pave',False)
            surface(model,[left[1],right[1]],[left[1]-[0,.19,0],right[1]-[0,.19,0]],'granite',False)
        # Half a riser up, the slope runs through the middle of the treads; the
        # two ends stay flush with the deck and the bank.
        lift=[0 if k in (0,len(xy)-1) else .08 for k in (i,i+1)]
        slope=[]
        for sign in (-1,1):
            p=vertex(a+n[i]*sign*1.4,y[i]);q=vertex(b+n[i+1]*sign*1.4,y[i+1])
            slope.append([p+[0,lift[0],0],q+[0,lift[1],0]])
            model.beam(p+[0,1,0],q+[0,1,0],.075,'handrail_white',6)
            if model.detail:
                model.beam(p+[0,.5,0],q+[0,.5,0],.045,'handrail_white',6)
            posts=max(1,round(np.linalg.norm(q-p)/1.8)) if model.detail else 1
            for k in range(posts+(i==len(xy)-2)):
                post=p+(q-p)*k/posts
                model.box(post[0],post[1],post[2],.1,1,.1,'white')
        stair_slope(model,slope)


def east_stairs(model,way,frame):
    """Curved flight from the east deck parapet down to the bank of Linjiang Road.

    The bank paving and the lower road have different grades here, so the foot
    comes from the surveyed ground and the flight carries its own soffit.
    """
    xy,n,along=stair_section(way)
    half,depth=1.4,.42
    top=float(deck_level(xy[0,0]))+.18
    ground=lambda p:frame.ground(float(p[0]),float(p[1]))
    length=along[-1]-STAIR_FOOT_TRIM.get(way,0)
    at=lambda s:np.array([np.interp(s,along,xy[:,0]),np.interp(s,along,xy[:,1])])
    def normal(s):
        v=np.array([np.interp(s,along,n[:,0]),np.interp(s,along,n[:,1])])
        return v/np.linalg.norm(v)
    foot=ground(at(length))+.06
    # An even descent, except where the sloping bank stands above it: follow the bank
    # there, then drop to the pavement at no more than a walkable grade.
    chain=np.linspace(0,length,400)
    bank=np.array([max(ground(at(s)+normal(s)*side) for side in (-half,-half/2,0,half/2,half)) for s in chain])+.24
    profile=np.maximum(top-(top-foot)*chain/length,np.minimum(bank,foot+(length-chain)*.55))
    profile=np.maximum.accumulate(profile[::-1])[::-1]
    count=int(np.ceil((top-foot)/.165))
    levels=top-(top-foot)*np.arange(count+1)/count
    stations=np.interp(-levels,-profile,chain)
    stations[0],stations[-1]=0,length
    def place(p,h):
        return np.array([p[0],h-float(deck_level(p[0])),p[1]])
    edges=[[place(at(s)+normal(s)*side*half,0) for side in (-1,1)] for s in stations]
    for i in range(count):
        h=levels[i+1]
        left,right=([edges[k][side]+[0,h,0] for k in (i,i+1)] for side in (0,1))
        surface(model,left,right,'pave',False)
        riser=levels[i]-h
        model.mesh([left[0],right[0],right[0]+[0,riser,0],left[0]+[0,riser,0]],[[0,1,2],[0,2,3]],'granite')
        low=[[edges[k][side]+[0,levels[k]-depth,0] for k in (i,i+1)] for side in (0,1)]
        for side,high in ((0,left),(1,right)):
            model.mesh([high[0],high[1],low[side][1],low[side][0]],[[0,1,2],[0,2,3]],'stone')
        model.mesh([low[0][0],low[0][1],low[1][1],low[1][0]],[[0,1,2],[0,2,3]],'concrete')
        # Feet and wheels follow one slope through the nosings, between the rails.
        slope=[[edges[k][side]+[0,max(levels[k]-riser/2,foot),0] for k in (i,i+1)] for side in (0,1)]
        if i==0: slope[0][0][1]+=riser/2; slope[1][0][1]+=riser/2
        stair_slope(model,slope)
    # Continuous rails follow the nosings; the posts stand on every sixth tread.
    marks=list(range(0,count,6 if model.detail else 12))+[count]
    for side in (0,1):
        rail=[edges[k][side]+[0,levels[k],0] for k in range(count+1)]
        run=list(range(0,count,2 if model.detail else 4))+[count]
        for p,q in zip(run,run[1:]):
            model.beam(rail[p]+[0,1,0],rail[q]+[0,1,0],.075,'handrail_white',6)
            if model.detail:
                model.beam(rail[p]+[0,.5,0],rail[q]+[0,.5,0],.045,'handrail_white',6)
        for k in marks:
            base=levels[min(k+1,count)]-levels[k]
            model.box(rail[k][0],rail[k][1]+base,rail[k][2],.1,1-base,.1,'white')
    # Two columns carry the spans which stand clear of the bank paving.
    for fraction in (.16,.42):
        s=length*fraction
        p=at(s)
        base,height=ground(p)-.3,float(np.interp(s,chain,profile))-depth
        if height-base>1.2:
            model.beam(place(p,base),place(p,height),.55,'stone',10,True)


def footway_neighbors(way):
    """Flush sidewalks and peer footways that share LOWER + 0.12 with `way`."""
    from shapely.geometry import Polygon
    from shapely.ops import unary_union
    shapes=[]
    for peer in LOWER_ROADS:
        xy,n,_,_=section(peer)
        _,r,w=widths(peer)
        inner=xy+n*np.broadcast_to(r,len(xy))[:,None]
        outer=xy+n*np.broadcast_to(r+w,len(xy))[:,None]
        shapes.append(Polygon(np.vstack([inner,outer[::-1]])).buffer(0))
    for peer in FOOTWAYS:
        if peer==way:continue
        xy,n,_,_=section(peer)
        l,r,_=widths(peer)
        shapes.append(Polygon(np.vstack([xy+n*l,(xy+n*r)[::-1]])).buffer(.02))
    return unary_union(shapes)


NATIVE_SIDEWALK_OFFSET=.195
NATIVE_FOOTWAY_HALF=1.50
NATIVE_JOIN_LENGTH=1.40
NATIVE_TUCK_INSET=.05


def footway(model,way,frame):
    """West-bank footway with shared sidewalk paving, shared kerb walls, and bank aprons (IDOK-666).

    All walkable top surfaces use `'pave'` (bound to shared GL04 `sidewalk` in seam-surfaces.json)
    and vertical side/end kerb faces use `'curb_granite'` (`lod0_curb_face`, bound to shared GL04
    `curb` and paired by audit_seams.py). Kerb risers split at terrain `g` (visible `g..top` plus
    buried `g-0.25..g` footing) so CurbFaces.pairs matches outside ground while staying grounded.
    Ends at +/-NATIVE_APPROACH flare from 2.7 m to the native 3.0 m riverside footway width over
    NATIVE_JOIN_LENGTH (1.40 m) to meet the clipped native footway edge flush in X/Y/Z, then stop
    vertical side walls and tuck a laterally inset 0.35 m apron 4 cm beneath the native slab.
    """
    xy,_,_,y=section(way)
    xy=np.asarray(LineString(xy).segmentize(2).coords)
    top=float(y[0])+.12
    l,r,_=widths(way)
    offsets=(l,0.,r)
    delta=np.diff(xy,axis=0)
    tangents=delta/np.linalg.norm(delta,axis=1)[:,None]
    normals=tangents[:,::-1]*[-1,1]
    mid=normals[:-1]+normals[1:]
    mid/=np.sum(mid*normals[:-1],axis=1)[:,None]
    edges=np.vstack([normals[0],mid,normals[-1]])
    track_xy=[xy+edges*o for o in offsets]
    track_h=[np.full(len(xy),top) for _ in offsets]
    tucked=np.zeros(len(xy),dtype=bool)
    for end,neighbor in ((0,1),(-1,-2)):
        p=xy[end]
        if abs(abs(p[1])-NATIVE_APPROACH)>.01:continue
        direction=p-xy[neighbor];direction/=np.linalg.norm(direction)
        normal=np.array([-direction[1],direction[0]])
        lz=NATIVE_JOIN_LENGTH
        stations=(.35,.70,1.05,lz,lz+.35)
        flare_max=max(0.,NATIVE_FOOTWAY_HALF-abs(r))
        def width_at(s):
            u=min(1.,s/lz)
            fl=flare_max*u
            inset=NATIVE_TUCK_INSET if s>lz+1e-6 else 0.
            return (l-fl+inset,0.,r+fl-inset)
        offs_end=width_at(lz)
        target_h=[frame.ground(float(p[0]+direction[0]*lz+normal[0]*o),float(p[1]+direction[1]*lz+normal[1]*o))+NATIVE_SIDEWALK_OFFSET for o in offs_end]
        tuck_flags=np.array([s>lz+1e-6 for s in stations],dtype=bool)
        for k in range(len(offsets)):
            pts,hs=[],[]
            for s in stations:
                u=min(1.,s/lz)
                o=width_at(s)[k]
                q=p+direction*s+normal*o
                g=frame.ground(float(q[0]),float(q[1]))
                if s<=lz+1e-6:
                    h=top+(target_h[k]-top)*u
                    if u<1.-1e-6:h=max(h,g+.01*(1.-u))
                else:
                    h=g+NATIVE_SIDEWALK_OFFSET-.04
                pts.append(q);hs.append(h)
            pts=np.asarray(pts);hs=np.asarray(hs)
            if end==0:
                track_xy[k]=np.vstack([pts[::-1],track_xy[k]])
                track_h[k]=np.concatenate([hs[::-1],track_h[k]])
            else:
                track_xy[k]=np.vstack([track_xy[k],pts])
                track_h[k]=np.concatenate([track_h[k],hs])
        tucked=np.concatenate([tuck_flags[::-1],tucked]) if end==0 else np.concatenate([tucked,tuck_flags])
    tracks=[np.array([vertex(p,h) for p,h in zip(pxy,ph)]) for pxy,ph in zip(track_xy,track_h)]
    neighbors=footway_neighbors(way)
    for k in range(len(offsets)-1):
        surface(model,tracks[k],tracks[k+1],'pave')
    for idx,flip in ((0,True),(-1,False)):
        sxy,sh,stop=track_xy[idx],track_h[idx],tracks[idx]
        g=np.array([frame.ground(float(p[0]),float(p[1])) for p in sxy])
        gm=np.minimum(sh,g)
        bh=gm-.25
        smid=np.array([vertex(p,h) for p,h in zip(sxy,gm)])
        sbot=np.array([vertex(p,h) for p,h in zip(sxy,bh)])
        for i in range(len(sxy)-1):
            if tucked[i] or tucked[i+1]:continue
            if max(sh[i]-g[i],sh[i+1]-g[i+1])<=.005:continue
            if neighbors.contains(Point((sxy[i]+sxy[i+1])/2)):continue
            for lo,hi in ((smid,stop),(sbot,smid)):
                a,b=(lo[i:i+2],hi[i:i+2]) if flip else (hi[i:i+2],lo[i:i+2])
                surface(model,a,b,'curb_granite',False)
    for end,rev in ((0,False),(-1,True)):
        if tucked[end]:continue
        if neighbors.contains(Point(track_xy[1][end])):continue
        gs=[frame.ground(float(track_xy[k][end][0]),float(track_xy[k][end][1])) for k in range(len(offsets))]
        if max(track_h[k][end]-gs[k] for k in range(len(offsets)))<=.005:continue
        mids=[vertex(track_xy[k][end],min(track_h[k][end],gs[k])) for k in range(len(offsets))]
        bots=[vertex(track_xy[k][end],min(track_h[k][end],gs[k])-.25) for k in range(len(offsets))]
        for k in range(len(offsets)-1):
            for hi_row,lo_row in ((tracks,mids),(mids,bots)):
                lt,rt=hi_row[k][end] if hi_row is tracks else hi_row[k],hi_row[k+1][end] if hi_row is tracks else hi_row[k+1]
                lb,rb=lo_row[k],lo_row[k+1]
                pts=[rt,rb,lb,lt] if rev else [lt,lb,rb,rt]
                model.mesh(pts,[[0,1,2],[0,2,3]],'curb_granite',False)


def interchange(model,frame):
    for way in RAMPS+UPPER_ROADS+LOWER_ROADS+SIDE_ROAD:street(model,way)
    for way in FOOTWAYS:footway(model,way,frame)
    for pair in (RAMPS[:2],RAMPS[2:]):gore(model,pair)
    for way in WEST_STAIRS:stairs(model,way)
