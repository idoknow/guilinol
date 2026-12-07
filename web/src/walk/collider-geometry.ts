import * as THREE from 'three'
import R from '@dimforge/rapier3d-compat'
import {walkConfig as cfg} from './config'
import {isUnsafeStairwellSpot} from '../safe-spot'
import {isFiniteVec3,type TrimeshData} from './rapier-guard'
type Detail = Awaited<ReturnType<typeof import('../world').detail>>
function vertexWeldKey(x:number,y:number,z:number):number|string{
  const ix=Math.round(x*100), iy=Math.round(y*100), iz=Math.round(z*100)
  // Fast safe-integer 52-bit key for tile-local / near-origin coordinates (17 + 18 + 17 bits), zero string GC.
  if(ix>=-65536&&ix<65536&&iy>=-65536&&iy<196608&&iz>=-65536&&iz<65536){
    return ((ix+65536)*34359738368)+((iy+65536)*131072)+(iz+65536)
  }
  return `${ix},${iy},${iz}`
}
export function weldedIndexed(vertices:Float32Array, rawIndices:number[]):TrimeshData|null{
  const verts:number[]=[],idxList:number[]=[],seen=new Map<number|string,number>()
  const vertexCount=Math.floor(vertices.length/3)
  const addVertex=(corner:number)=>{
    if(!Number.isInteger(corner)||corner<0||corner>=vertexCount)return -1
    const i=3*corner
    const x=vertices[i],y=vertices[i+1],z=vertices[i+2]
    if(!isFiniteVec3(x,y,z))return -1
    const key=vertexWeldKey(x,y,z)
    let idx=seen.get(key)
    if(idx===undefined){idx=verts.length/3;seen.set(key,idx);verts.push(x,y,z)}
    return idx
  }
  for(let t=0;t+2<rawIndices.length;t+=3){
    const a=addVertex(rawIndices[t]),b=addVertex(rawIndices[t+1]),c=addVertex(rawIndices[t+2])
    if(a>=0&&b>=0&&c>=0&&a!==b&&b!==c&&c!==a)idxList.push(a,b,c)
  }
  return idxList.length?{vertices:Float32Array.from(verts),indices:Uint32Array.from(idxList),flags:R.TriMeshFlags.FIX_INTERNAL_EDGES}:null
}
/** Height of triangle `t` of `tris` (9 floats per face) at (x,z), its xz distance outside the face (0 inside). */
function faceAt(tris:Float32Array,t:number,x:number,z:number,out:[number,number]){
  const i=t*9,ax=tris[i],ay=tris[i+1],az=tris[i+2],bx=tris[i+3],by=tris[i+4],bz=tris[i+5],cx=tris[i+6],cy=tris[i+7],cz=tris[i+8]
  const det=(bz-cz)*(ax-cx)+(cx-bx)*(az-cz)
  if(Math.abs(det)<1e-9)return false
  const u=((bz-cz)*(x-cx)+(cx-bx)*(z-cz))/det,v=((cz-az)*(x-cx)+(ax-cx)*(z-cz))/det,w=1-u-v
  out[0]=u*ay+v*by+w*cy
  if(u>=0&&v>=0&&w>=0){out[1]=0;return true}
  let d=Infinity
  for(const [px,pz,qx,qz] of [[ax,az,bx,bz],[bx,bz,cx,cz],[cx,cz,ax,az]]){
    const ex=qx-px,ez=qz-pz,len=ex*ex+ez*ez,k=len?Math.max(0,Math.min(1,((x-px)*ex+(z-pz)*ez)/len)):0
    d=Math.min(d,Math.hypot(px+ex*k-x,pz+ez*k-z))
  }
  out[1]=d
  return true
}
/** IDOK-1169: a road face lying just above a bridge deck (within this band, m) is a duplicate of the deck. */
export const BRIDGE_DUPLICATE_ROAD=[.08,.2] as const
/**
 * Drop road faces that duplicate a bridge deck: a road face lying wholly over a deck face (within the capsule radius) and
 * 0.08–0.2 m above it is a lip on the deck the walker stands on.
 * IDOK-1169: this used to compare bounding boxes and drop any road face 0.08–2.5 m above a deck's box, so long road faces
 * beside or over a low deck (56_57: ~1 km, 1.27 m) lost their collider and walkers sank to the deck or terrain below the
 * drawn road. A road drawn clearly above a deck is the visible surface and keeps its collider.
 */
export function filterBridgeOverRoad(road: Float32Array, deck: Float32Array) {
  if (!road.length || !deck.length) return road
  const pad = cfg.radius + .06, cell = 8, dim = 32, [lo, hi] = BRIDGE_DUPLICATE_ROAD
  const buckets = new Map<number, number[]>()
  const dBounds: number[] = []
  for (let i = 0, tri = 0; i + 8 < deck.length; i += 9, tri++) {
    const minX = Math.min(deck[i], deck[i + 3], deck[i + 6]) - pad
    const maxX = Math.max(deck[i], deck[i + 3], deck[i + 6]) + pad
    const minZ = Math.min(deck[i + 2], deck[i + 5], deck[i + 8]) - pad
    const maxZ = Math.max(deck[i + 2], deck[i + 5], deck[i + 8]) + pad
    const minY = Math.min(deck[i + 1], deck[i + 4], deck[i + 7])
    const maxY = Math.max(deck[i + 1], deck[i + 4], deck[i + 7])
    dBounds.push(minX, maxX, minZ, maxZ, minY, maxY)
    const cx0 = Math.max(0, Math.min(dim - 1, Math.floor(minX / cell)))
    const cx1 = Math.max(0, Math.min(dim - 1, Math.floor(maxX / cell)))
    const cz0 = Math.max(0, Math.min(dim - 1, Math.floor(minZ / cell)))
    const cz1 = Math.max(0, Math.min(dim - 1, Math.floor(maxZ / cell)))
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const k = cz * dim + cx
      let arr = buckets.get(k)
      if (!arr) { arr = []; buckets.set(k, arr) }
      arr.push(tri)
    }
  }
  const kept: number[] = [], dk:[number,number]=[0,0], seen=new Set<number>()
  // the road face's height above the deck face, when the whole road face lies over it (within `pad`): the difference of
  // two planes is linear, so its range over the road face is its range over the road's corners
  const gapOver=(r:number,d:number)=>{
    let low=Infinity,high=-Infinity
    for(let k=0;k<3;k++){
      const x=road[r*9+k*3],z=road[r*9+k*3+2]
      if(!faceAt(deck,d,x,z,dk)||dk[1]>pad)return null
      const gap=road[r*9+k*3+1]-dk[0]
      if(gap<low)low=gap
      if(gap>high)high=gap
    }
    return [low,high]
  }
  for (let i = 0, r = 0; i + 8 < road.length; i += 9, r++) {
    const minX = Math.min(road[i], road[i + 3], road[i + 6])
    const maxX = Math.max(road[i], road[i + 3], road[i + 6])
    const minZ = Math.min(road[i + 2], road[i + 5], road[i + 8])
    const maxZ = Math.max(road[i + 2], road[i + 5], road[i + 8])
    const minY = Math.min(road[i + 1], road[i + 4], road[i + 7])
    const maxY = Math.max(road[i + 1], road[i + 4], road[i + 7])
    const cx0 = Math.max(0, Math.min(dim - 1, Math.floor(minX / cell)))
    const cx1 = Math.max(0, Math.min(dim - 1, Math.floor(maxX / cell)))
    const cz0 = Math.max(0, Math.min(dim - 1, Math.floor(minZ / cell)))
    const cz1 = Math.max(0, Math.min(dim - 1, Math.floor(maxZ / cell)))
    let duplicate = false
    seen.clear()
    outer: for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) {
      const list = buckets.get(cz * dim + cx)
      if (!list) continue
      for (const tri of list) {
        const b = tri * 6
        if (seen.has(tri) || maxX < dBounds[b] || minX > dBounds[b + 1] || maxZ < dBounds[b + 2] || minZ > dBounds[b + 3]
          || maxY < dBounds[b + 4] + lo || minY > dBounds[b + 5] + hi) continue
        seen.add(tri)
        const gap = gapOver(r, tri)
        if (gap && gap[0] > lo && gap[1] <= hi) {
          duplicate = true
          break outer
        }
      }
    }
    if (!duplicate) {
      for (let j = 0; j < 9; j++) kept.push(road[i + j])
    }
  }
  return kept.length === road.length ? road : Float32Array.from(kept)
}

export function* weldedSurface(raw:Float32Array, corners:number[]|null, data:Detail, maxGap:number, minRun:number, maxRun:number, runScale:number){
  const verts:number[]=[],idxList:number[]=[],seen=new Map<number|string,number>()
  const addVertex=(corner:number)=>{
    const i=3*corner
    const key=vertexWeldKey(raw[i],raw[i+1],raw[i+2])
    let idx=seen.get(key)
    if(idx===undefined){idx=verts.length/3;seen.set(key,idx);verts.push(raw[i],raw[i+1],raw[i+2])}
    return idx
  }
  if(corners){
    for(let t=0;t+2<corners.length;t+=3){
      if(t&&t%1536===0)yield false
      const a=addVertex(corners[t]),b=addVertex(corners[t+1]),c=addVertex(corners[t+2])
      if(a!==b&&b!==c&&c!==a)idxList.push(a,b,c)
    }
  }else{
    for(let t=0;t+2<raw.length/3;t+=3){
      if(t&&t%1536===0)yield false
      const a=addVertex(t),b=addVertex(t+1),c=addVertex(t+2)
      if(a!==b&&b!==c&&c!==a)idxList.push(a,b,c)
    }
  }
  if(!idxList.length)return null
  // Smooth low dry abutment/road-shoulder edges onto terrain so pedestrians and vehicles glide up without snagging.
  const vertexCount=verts.length/3
  const boundary=new Map<number,[number,number,number]|null>()
  const addEdge=(u:number,v:number,w:number)=>{
    const key=Math.min(u,v)*vertexCount+Math.max(u,v)
    boundary.set(key,boundary.has(key)?null:[u,v,w])
  }
  for(let t=0;t<idxList.length;t+=3){
    if(t&&t%1536===0)yield false
    const a=idxList[t],b=idxList[t+1],c=idxList[t+2]
    addEdge(a,b,c);addEdge(b,c,a);addEdge(c,a,b)
  }
  const pos=data.groundMesh.geometry.getAttribute('position')
  const stride=data.groundMesh.geometry.parameters.widthSegments+1, step=256/(stride-1)
  const groundAt=(lx:number,lz:number)=>{
    const c=Math.min(stride-2,Math.max(0,Math.floor(lx/step))), r=Math.min(stride-2,Math.max(0,Math.floor(lz/step)))
    const u=lx/step-c, v=lz/step-r, at=r*stride+c
    const a=pos.getY(at), b=pos.getY(at+1), cc=pos.getY(at+stride), d=pos.getY(at+stride+1)
    const vis=u+v<=1?a+(b-a)*u+(cc-a)*v:d+(cc-d)*(1-u)+(b-d)*(1-v)
    const gi=Math.min(64,Math.max(0,Math.round(lz/4)))*65+Math.min(64,Math.max(0,Math.round(lx/4)))
    return Math.max(vis,(data.water[gi]===-32768?data.terrain[gi]:data.water[gi])/10)
  }
  const dryAt=(lx:number,lz:number)=>data.water[Math.min(64,Math.max(0,Math.round(lz/4)))*65+Math.min(64,Math.max(0,Math.round(lx/4)))]===-32768
  let visited=0
  for(const edge of boundary.values()){
    if(++visited%512===0)yield false
    if(!edge)continue
    const [u,v,w]=edge
    const ax=verts[u*3],ay=verts[u*3+1],az=verts[u*3+2]
    const bx=verts[v*3],by=verts[v*3+1],bz=verts[v*3+2]
    if((ax<.15&&bx<.15)||(ax>255.85&&bx>255.85)||(az<.15&&bz<.15)||(az>255.85&&bz>255.85))continue
    const ex=bx-ax, ez=bz-az, elen=Math.hypot(ex,ez); if(elen<.2)continue
    const mx=(ax+bx)*.5, mz=(az+bz)*.5
    let nx=-ez/elen, nz=ex/elen
    if((verts[w*3]-mx)*nx+(verts[w*3+2]-mz)*nz>0){nx=-nx;nz=-nz}
    const gA=groundAt(ax,az), gB=groundAt(bx,bz), gap=Math.max(ay-gA,by-gB)
    if(gap<=.04||gap>maxGap)continue
    const run=Math.min(maxRun,Math.max(minRun,gap*runScale))
    const a2x=ax+nx*run, a2z=az+nz*run, b2x=bx+nx*run, b2z=bz+nz*run
    if(a2x<.1||a2x>255.9||b2x<.1||b2x>255.9||a2z<.1||a2z>255.9||b2z<.1||b2z>255.9)continue
    if(!dryAt(ax,az)||!dryAt(bx,bz)||!dryAt(mx,mz)||!dryAt(a2x,a2z)||!dryAt(b2x,b2z)||!dryAt(mx+nx*run,mz+nz*run))continue
    const gA2=groundAt(a2x,a2z), gB2=groundAt(b2x,b2z)
    if(Math.max(ay-gA2,by-gB2)>maxGap)continue
    const u2=verts.length/3; verts.push(a2x,Math.min(ay-.02,gA2-.04),a2z)
    const v2=verts.length/3; verts.push(b2x,Math.min(by-.02,gB2-.04),b2z)
    if((bz-az)*(a2x-ax)-(bx-ax)*(a2z-az)>=0)idxList.push(u,v,v2,u,v2,u2)
    else idxList.push(u,v2,v,u,u2,v2)
  }
  return idxList.length?{vertices:Float32Array.from(verts),indices:Uint32Array.from(idxList),flags:R.TriMeshFlags.FIX_INTERNAL_EDGES}:null
}
/**
 * Lowest drawn street face (m) over each 4 m cell of a tile's 64×64 walk height field (first 64×64 values), then for
 * each of the 65 vertices along the west, east, north and south edges the lowest street face side lying on that edge
 * within 4 m (4×65 values); Infinity where none. From the street triangle soups (9 floats per face, tile-local); faces
 * are binned by their plan bounding box. Street geometry is clipped at tile borders, so the neighbouring tile finds the
 * same face sides on the shared edge and both height fields cap that edge alike; a street ending short of the edge
 * has none.
 */
export function streetFloorCells(...soups:Float32Array[]){
  const floor=new Float32Array(64*64+4*65).fill(Infinity),EDGE=64*64,ON=.01
  // a face side lying on a tile edge caps every edge vertex within 4 m of the segment (the height between two vertices
  // follows the 4 m field, so a vertex 4 m off the segment still holds the field under it)
  const edgeSpan=(side:number,from:number,to:number,y:number)=>{
    for(let k=Math.max(0,Math.ceil(Math.min(from,to)/4-1));k<=Math.min(64,Math.floor(Math.max(from,to)/4+1));k++){
      const at=EDGE+side*65+k
      if(y<floor[at])floor[at]=y
    }
  }
  for(const tris of soups)for(let i=0;i+8<tris.length;i+=9){
    const x0=Math.max(0,Math.floor(Math.min(tris[i],tris[i+3],tris[i+6])/4)),x1=Math.min(63,Math.floor(Math.max(tris[i],tris[i+3],tris[i+6])/4))
    const z0=Math.max(0,Math.floor(Math.min(tris[i+2],tris[i+5],tris[i+8])/4)),z1=Math.min(63,Math.floor(Math.max(tris[i+2],tris[i+5],tris[i+8])/4))
    const y=Math.min(tris[i+1],tris[i+4],tris[i+7])
    if(!Number.isFinite(y))continue
    for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){const at=z*64+x;if(y<floor[at])floor[at]=y}
    for(let k=0;k<9;k+=3){
      const j=(k+3)%9,ax=tris[i+k],az=tris[i+k+2],bx=tris[i+j],bz=tris[i+j+2],sy=Math.min(tris[i+k+1],tris[i+j+1])
      if(ax<=ON&&bx<=ON)edgeSpan(0,az,bz,sy)
      else if(ax>=256-ON&&bx>=256-ON)edgeSpan(1,az,bz,sy)
      if(az<=ON&&bz<=ON)edgeSpan(2,ax,bx,sy)
      else if(az>=256-ON&&bz>=256-ON)edgeSpan(3,ax,bx,sy)
    }
  }
  return floor
}
/** IDOK-1169: how far under the lowest street face nearby the terrain term of the walk height field is held (m). */
export const GROUND_UNDER_STREET=.05
/**
 * The walk height field of a loaded tile (physics.ts `fineField`): 65×65 heights, column-major as Rapier wants, from
 * the drawn ground (`visibleAt(col,row)`, 4 m vertices) raised to the terrain or water level of the vertex, except on
 * railway cuts. IDOK-1169: the raised terrain level stood up to ~0.4 m above drawn streets where the ground mesh had been
 * cut down under them, so walkers floated over the road (`ground-heightfield-above-street`); at vertices next to a street
 * the terrain term is held `GROUND_UNDER_STREET` under the lowest street or deck face of the four cells around it (never below
 * the drawn ground).
 */
export function walkGroundHeights(visibleAt:(col:number,row:number)=>number,water:ArrayLike<number>,terrain:ArrayLike<number>,
  railCut:((col:number,row:number)=>boolean)|null,streetFloor:Float32Array|null){
  const heights=new Float32Array(65*65)
  for(let col=0;col<=64;col++)for(let row=0;row<=64;row++){
    const at=row*65+col,visible=visibleAt(col,row),dry=water[at]===-32768
    let value:number
    if(dry&&railCut?.(col,row))value=visible
    else{
      let level=(dry?terrain[at]:water[at])/10
      if(dry&&streetFloor&&level>visible){
        let cap=Infinity
        if(col>0&&row>0&&col<64&&row<64){
          for(const [c,r] of [[col-1,row-1],[col,row-1],[col-1,row],[col,row]])if(streetFloor[r*64+c]<cap)cap=streetFloor[r*64+c]
        }else{
          // a tile-edge vertex is shared with the neighbouring tile's height field: capped only by street vertices on
          // the edge itself, which both tiles see, so the two fields meet without a step
          const E=64*64
          if(col===0)cap=Math.min(cap,streetFloor[E+row])
          if(col===64)cap=Math.min(cap,streetFloor[E+65+row])
          if(row===0)cap=Math.min(cap,streetFloor[E+130+col])
          if(row===64)cap=Math.min(cap,streetFloor[E+195+col])
        }
        if(cap-GROUND_UNDER_STREET<level)level=Math.max(visible,cap-GROUND_UNDER_STREET)
      }
      value=Math.max(visible,level)
    }
    heights[col*65+row]=Number.isFinite(value)?value:0
  }
  return heights
}
export const roadSettings:[number,number,number,number]=[.65,.8,1.8,4]
export function landmarkFaces(node:THREE.Mesh,id:string,parentName:string,rootY:number){
  const pos=node.geometry.getAttribute('position'),rawIdx=node.geometry.index?node.geometry.index.array:null
  const vertices=new Float32Array(pos.count*3),point=new THREE.Vector3()
  for(let index=0;index<pos.count;index++)point.fromBufferAttribute(pos,index).applyMatrix4(node.matrixWorld).toArray(vertices,3*index)
  const triCount=rawIdx?rawIdx.length/3:pos.count/3,filtered:number[]=[],lowSlabs:number[]=[],slabCap=rootY+.22
  const keepLowSlab=parentName==='collision_stairs'||/bridge|huaqiao|ronghu|mulong/.test(id)
  for(let t=0;t<triCount;t++){
    const i0=rawIdx?rawIdx[t*3]:t*3,i1=rawIdx?rawIdx[t*3+1]:t*3+1,i2=rawIdx?rawIdx[t*3+2]:t*3+2
    const x0=vertices[i0*3],y0=vertices[i0*3+1],z0=vertices[i0*3+2]
    const x1=vertices[i1*3],y1=vertices[i1*3+1],z1=vertices[i1*3+2]
    const x2=vertices[i2*3],y2=vertices[i2*3+1],z2=vertices[i2*3+2]
    const hi=Math.max(y0,y1,y2),lo=Math.min(y0,y1,y2)
    if(!keepLowSlab&&hi<=slabCap){
      const e1x=x1-x0,e1y=y1-y0,e1z=z1-z0,e2x=x2-x0,e2y=y2-y0,e2z=z2-z0
      const nx=e1y*e2z-e1z*e2y,ny=e1z*e2x-e1x*e2z,nz=e1x*e2y-e1y*e2x,len=Math.hypot(nx,ny,nz)
      if(len>1e-6&&ny/len>=.7){lowSlabs.push(i0,i1,i2);continue}
      // IDOK-634: 仅在 central_square 地下楼梯井范围内保留严格位于地下的非水平面（B1 门垛/门框），
      // 严禁纳入地面路缘裙边与朝下底面，确保全城其余地标零回归。
      const keepSubgradeWellWall=
        id==='central_square'
        && len>1e-6
        && Math.abs(ny)/len<.7
        && hi<rootY-.5
        && lo<rootY-.6
        && isUnsafeStairwellSpot((x0+x1+x2)/3,(z0+z1+z2)/3,.6)
      if(!keepSubgradeWellWall)continue
    }
    filtered.push(i0,i1,i2)
  }
  return {vertices,filtered,lowSlabs}
}
