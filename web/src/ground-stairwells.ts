/**
 * Host side of the landmark open stairwells (小香港 E1/E2/W1/W2, 十字街 nw/ne/se/sw): the terrain and street holes,
 * the invisible stepped-ramp 'road' collider and its floor query.
 *
 * Lazy on purpose: tunnels.ts starts loading this chunk at boot and keeps only thin hooks in the main chunk;
 * world.detail and forest.readTrees await `groundStairwellsReady`, so no tile or tree streams in before its well.
 */
import * as THREE from 'three'
import type {Tile} from './world'
import {carve,fan,type GroundStairwell,type Plane,type Point} from './tunnels'
import {xxgGroundStairwells} from './xiaoxianggang/frame'
import {szjGroundStairwells} from './shizijie/frame'

export const stairwells:readonly GroundStairwell[]=[...xxgGroundStairwells(),...szjGroundStairwells()]

function local(s:GroundStairwell,x:number,z:number){
  const dx=x-s.x,dz=z-s.z,c=Math.cos(s.yaw),n=Math.sin(s.yaw)
  return [dx*c-dz*n,dx*n+dz*c] as const
}

/** Walk line through the tread centres: grade at the top nosing apron, depth below it on the bottom landing. */
export function stairwellFloor(s:GroundStairwell,lz:number){
  return THREE.MathUtils.clamp(s.grade-s.riser/2-s.riser/s.tread*(s.zTop-lz),s.grade-s.depth,s.grade)
}

/** Ramp height under (x, z) for a walker at `foot`, or undefined off every well. */
export function floorAt(x:number,z:number,foot:number){
  for(const s of stairwells){
    const [lx,lz]=local(s,x,z)
    if(Math.abs(lx)>s.halfWidth+.14||lz<(s.land??s.zBack)-.12||lz>s.zTop+.45)continue
    const floor=stairwellFloor(s,lz)
    // Generous headroom: a jump or wall-hug inside the open well must stay on the ramp, not fall back to the cut terrain.
    if(foot>=floor-1.2&&foot<=s.grade+3)return floor
  }
  return undefined
}

/** Keep trees 1.5 m clear of every opening. */
export function blocksTree(x:number,z:number){
  return stairwells.some(s=>{
    const [lx,lz]=local(s,x,z)
    return Math.abs(lx)<=s.halfWidth+1.5&&lz>=s.zBack-1.5&&lz<=s.zTop+1.5
  })
}

const near=(s:GroundStairwell,tile:Tile)=>s.x+12>=tile.x&&s.x-12<=tile.x+256&&s.z+12>=tile.z&&s.z-12<=tile.z+256

type Box=[number,number,number,number]
/** Tile-local xz bounds of the rectangle `cut` opens, padded. */
function cutBox(s:GroundStairwell,tile:Tile):Box{
  const cos=Math.cos(s.yaw),sin=Math.sin(s.yaw),cx=s.x-tile.x,cz=s.z-tile.z
  const hw=s.halfWidth+.02,top=s.zTop+.02,back=s.zBack-.02
  let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity
  for(const lx of [-hw,hw])for(const lz of [back,top]){
    const x=cx+lx*cos+lz*sin,z=cz-lx*sin+lz*cos
    if(x<x0)x0=x;if(x>x1)x1=x;if(z<z0)z0=z;if(z>z1)z1=z
  }
  return [x0-.1,z0-.1,x1+.1,z1+.1]
}
/** Tile-local convex volume of an opening, from the top nosing to the back of the hole (planes >= 0 inside). */
function cut(s:GroundStairwell,tile:Tile):Plane[]{
  const cos=Math.cos(s.yaw),sin=Math.sin(s.yaw),cx=s.x-tile.x,cz=s.z-tile.z
  const lx=(p:Point)=>(p[0]-cx)*cos-(p[2]-cz)*sin,lz=(p:Point)=>(p[0]-cx)*sin+(p[2]-cz)*cos
  const hw=s.halfWidth+.02,top=s.zTop+.02,back=s.zBack-.02
  return [p=>lx(p)+hw,p=>hw-lx(p),p=>lz(p)-back,p=>top-lz(p)]
}

/**
 * Terrain cuts and tile-local ramp quads for one tile: apron, tread-centre slope and bottom landing, plus (when the
 * landing runs on under the grade) side and end faces steep enough that the walker treats them as walls.
 */
export function tileWells(tile:Tile){
  const cuts:Plane[][]=[],quads:Point[][]=[]
  for(const s of stairwells){
    if(!near(s,tile))continue
    cuts.push(cut(s,tile))
    const cos=Math.cos(s.yaw),sin=Math.sin(s.yaw),cx=s.x-tile.x,cz=s.z-tile.z
    const at=(x:number,y:number,z:number):Point=>[cx+x*cos+z*sin,y,cz-x*sin+z*cos],fw=s.halfWidth+.12
    const foot=s.zTop+s.tread/2-s.depth*s.tread/s.riser,low=s.grade-s.depth,end=s.land??s.zBack
    const profile:[number,number][]=[[s.zTop+.6,s.grade-.01],[s.zTop+s.tread/2,s.grade],[foot,low],[end,low]]
    for(let i=1;i<profile.length;i++){
      const [z0,y0]=profile[i-1],[z1,y1]=profile[i]
      quads.push([at(-fw,y0,z0),at(fw,y0,z0),at(fw,y1,z1),at(-fw,y1,z1)])
    }
    const w=s.halfWidth+.03,y0=low-.2
    if(s.land!==undefined){
      const z0=s.zTop+1,y1=s.grade+1.1
      for(const x of [-w,w])quads.push([at(x,y0,z0),at(x,y0,end),at(x,y1,end),at(x,y1,z0)])
      quads.push([at(-w,y0,end),at(w,y0,end),at(w,low+3,end),at(-w,low+3,end)])
    }else{
      // IDOK-634: seal the bottom doorway and below-grade side liners for open landmark wells (e.g. 小香港),
      // so a walker or vehicle reaching the B1 door before an indoor swap can never slip past into the sub-plaza void.
      const z0=s.zTop,y1=s.grade-.04
      for(const x of [-w,w])quads.push([at(x,y0,z0),at(x,y0,end),at(x,y1,end),at(x,y1,z0)])
      quads.push([at(-w,y0,end),at(w,y0,end),at(w,low+3,end),at(-w,low+3,end)])
    }
  }
  return {cuts,quads}
}

/** Open the street surface and the sidewalk/road walk soups over wells that sit on a street. Nothing to do (no well
 * near the tile) returns undefined; otherwise the cut runs in slices that await `slot` (the tile parser's frame slot). */
export function cutStreets(tile:Tile,streets:Streets,slot?:()=>Promise<void>,signal?:AbortSignal){
  const wells=stairwells.filter(s=>near(s,tile))
  if(!wells.length)return
  return cutWells(streets,wells.map(s=>cut(s,tile)),wells.map(s=>cutBox(s,tile)),{slot,signal,mark:performance.now()})
}

type Streets={road:Float32Array,sidewalk:Float32Array,surface:THREE.BufferGeometry|null}
/** Triangle list as attribute columns (vertex v of column c is src[c][v*size[c]] onward), optionally indexed. */
type Soup={src:ArrayLike<number>[],size:number[],index:ArrayLike<number>|null,triangles:number}
type Pace={slot?:()=>Promise<void>,signal?:AbortSignal,mark:number}
// perf: a dense tile carries a few hundred thousand street triangles (167 ms in one go on a throttled phone); work
// that long hands the frame back through the parser's slot every SLICE_MS, checked every BLOCK triangles.
const SLICE_MS=.5
const BLOCK=512

async function cutWells(streets:Streets,cuts:Plane[][],boxes:Box[],pace:Pace){
  streets.road=(await carveSoup({src:[streets.road],size:[3],index:null,triangles:Math.floor(streets.road.length/9)},cuts,boxes,pace))[0]
  streets.sidewalk=(await carveSoup({src:[streets.sidewalk],size:[3],index:null,triangles:Math.floor(streets.sidewalk.length/9)},cuts,boxes,pace))[0]
  const surface=streets.surface
  if(!surface)return
  // Every attribute rides along behind the position so clipping interpolates colour, kind and along too; the result is
  // non-indexed float32 (an indexed surface is expanded on the way).
  const attrs=Object.entries(surface.attributes),index=surface.index?.array??null
  const triangles=Math.floor((index?index.length:surface.getAttribute('position').count)/3)
  const out=await carveSoup({src:attrs.map(([,a])=>components(a)),size:attrs.map(([,a])=>a.itemSize),index,triangles},cuts,boxes,pace)
  const geometry=new THREE.BufferGeometry()
  attrs.forEach(([name,a],c)=>geometry.setAttribute(name,new THREE.BufferAttribute(out[c],a.itemSize)))
  surface.dispose()
  streets.surface=geometry
}

/** getComponent values of an attribute, flat: its own array when getComponent reads it unchanged and every value is
 * exact in float32, else a float32 copy. */
function components(a:THREE.BufferAttribute|THREE.InterleavedBufferAttribute):ArrayLike<number>{
  const array=a.array
  if(!(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute&&!a.normalized&&(array instanceof Float32Array||array instanceof Uint8Array||array instanceof Int8Array||array instanceof Uint16Array||array instanceof Int16Array))return array
  const values=new Float32Array(a.count*a.itemSize)
  for(let i=0;i<a.count;i++)for(let k=0;k<a.itemSize;k++)values[i*a.itemSize+k]=a.getComponent(i,k)
  return values
}

/** The soup with every triangle that meets a well carved (same triangle order, pieces fanned in place), one float32
 * array per column. The loops live in synchronous helpers: V8 does not optimise a long loop inside an async function. */
async function carveSoup(soup:Soup,cuts:Plane[][],boxes:Box[],pace:Pace){
  const job:Job={soup,width:soup.size.reduce((n,s)=>n+s,0),cuts,boxes,carved:new Map(),vertices:soup.triangles*3}
  const slot=pace.slot,due=()=>performance.now()-pace.mark>=SLICE_MS
  for(let t=0;t<soup.triangles;){
    t=scan(job,t)
    if(slot&&due()){await slot();pace.signal?.throwIfAborted();pace.mark=performance.now()}
  }
  const dst=soup.size.map(n=>new Float32Array(job.vertices*n)),run=soup.index?BLOCK:BLOCK*8
  const stops:[number,number[]|null][]=[...job.carved,[soup.triangles,null]]
  let o=0,from=0
  for(const [stop,out] of stops){
    while(from<stop){
      const end=Math.min(stop,from+run)
      copy(soup,dst,from,end,o);o+=(end-from)*3;from=end
      if(slot&&due()){await slot();pace.signal?.throwIfAborted();pace.mark=performance.now()}
    }
    if(!out)break
    o=scatter(soup,dst,out,o);from=stop+1
  }
  return dst
}

/** Pass 1 state: triangle -> its carved pieces fanned into packed vertices, and the output vertex count. */
type Job={soup:Soup,width:number,cuts:Plane[][],boxes:Box[],carved:Map<number,number[]>,vertices:number}
/** Packed component `j` of a vertex lives in column c at offset k (x and z: j = 0 and 2, the leading position column). */
function component(size:number[],j:number){let c=0;while(j>=size[c])j-=size[c++];return [c,j] as const}
function packed(soup:Soup,v:number){
  const p:number[]=[]
  for(let c=0;c<soup.src.length;c++)for(let k=0;k<soup.size[c];k++)p.push(soup.src[c][v*soup.size[c]+k])
  return p as Point
}
/** Pass 1 from triangle `t` for about BLOCK triangles of work; returns where it stopped. Only a triangle whose xz box
 * touches a well's box can be carved; every other one is copied straight through in pass 2. */
function scan(job:Job,t:number){
  const {soup,boxes,cuts,carved,width}=job,{src,size,index,triangles}=soup
  const [cx,xk]=component(size,0),[cz,zk]=component(size,2),xs=src[cx],xw=size[cx],zs=src[cz],zw=size[cz]
  for(let work=0;t<triangles&&work<BLOCK;t++,work++){
    const a=index?index[t*3]:t*3,b=index?index[t*3+1]:t*3+1,c=index?index[t*3+2]:t*3+2
    let x0=xs[a*xw+xk],x1=x0,z0=zs[a*zw+zk],z1=z0,x=xs[b*xw+xk],z=zs[b*zw+zk]
    if(x<x0)x0=x;if(x>x1)x1=x;if(z<z0)z0=z;if(z>z1)z1=z
    x=xs[c*xw+xk];z=zs[c*zw+zk]
    if(x<x0)x0=x;if(x>x1)x1=x;if(z<z0)z0=z;if(z>z1)z1=z
    let touches=false
    for(const box of boxes)if(x1>=box[0]&&x0<=box[2]&&z1>=box[1]&&z0<=box[3]){touches=true;break}
    if(!touches)continue
    const pieces=carve([packed(soup,a),packed(soup,b),packed(soup,c)],cuts)
    work+=BLOCK/4
    if(!pieces)continue
    const out:number[]=[]
    for(const poly of pieces)fan(poly,out)
    carved.set(t,out);job.vertices+=out.length/width-3
  }
  return t
}
/** Pass 2, untouched triangles [from, end) to output vertex `o`: block copies, gathered through the index if any. */
function copy(soup:Soup,dst:Float32Array[],from:number,end:number,o:number){
  const {src,size,index}=soup
  for(let c=0;c<src.length;c++){
    const s=src[c],d=dst[c],n=size[c]
    if(!index){d.set((s as Float32Array).subarray(from*3*n,end*3*n),o*n);continue}
    for(let i=from*3,w=o*n;i<end*3;i++){const r=index[i]*n;for(let k=0;k<n;k++)d[w++]=s[r+k]}
  }
}
/** Pass 2, one carved triangle's packed vertices split back into the columns at output vertex `o`; returns the next. */
function scatter(soup:Soup,dst:Float32Array[],out:number[],o:number){
  const {src,size}=soup
  for(let j=0;j<out.length;o++)for(let c=0;c<src.length;c++)for(let k=0;k<size[c];k++)dst[c][o*size[c]+k]=out[j++]
  return o
}
