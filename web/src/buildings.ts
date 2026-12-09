import * as THREE from 'three'
import type {Wall} from './wall-occlusion'
import {buildingColor} from './look/buildings'
import {getBuildingOverride, getLoadedShard, shardKeyForTile, type BuildingOverride} from './city-upgrade/state'
import {edgeFacadeSpan, floorLine, levelFloor, matchEdgeFascias, NO_SHOP, storefrontBand, type MatchedFasciaBay} from './city-upgrade/storefront'
import {legacyHiddenParts} from './legacy-hidden'
import {roofCapStart} from './roof-cap'

type Pair=[number,number]
type Vertex=[number,number,number]
export type Building=[number,number,Pair[][],number,number,number,number[],Pair[],number,boolean?,Vertex?]

export function isLegacyKuiguangSliver(tileX:number|undefined,tileZ:number|undefined,part:Building){
  return tileX===-1536 && tileZ===-256 && part[5]===21599642 && part[6][0]===15316 && part[6][1]===6529
}

/** The packed wall ends 3 m below the building's single sampled base. */
const PACKED_SKIRT=3, STOREY=3.1, FOOTING=.3

/**
 * Lowest rendered ground under each building's walls, for buildings whose packed
 * skirt ends above it. A base sampled on a rise leaves the downhill walls hanging.
 */
export function hangingFoundations(parts:readonly Building[],groundAt:(x:number,z:number)=>number){
  return parts.map(([base,,loops,,,,,,,raised,walkPlane])=>{
    if(raised||walkPlane)return
    let low=Infinity
    for(const loop of loops)for(let i=0;i<loop.length;i++){
      const [x,z]=loop[i],[ex,ez]=loop[(i+1)%loop.length],steps=Math.max(1,Math.ceil(Math.hypot(ex-x,ez-z)/200))
      for(let k=0;k<steps;k++)low=Math.min(low,groundAt((x+(ex-x)*k/steps)/100,(z+(ez-z)*k/steps)/100))
    }
    return base/10-PACKED_SKIRT>low+.05?low-FOOTING:undefined
  })
}

function orientedRectFromLoop(loop:Pair[]):{center:THREE.Vector2; along:THREE.Vector2; side:THREE.Vector2; halfLen:number; halfWid:number}|null{
  if(loop.length<3)return null
  let bestArea=Infinity, best:{center:THREE.Vector2; along:THREE.Vector2; side:THREE.Vector2; halfLen:number; halfWid:number}|null=null
  const pts=loop.map(([x,z])=>new THREE.Vector2(x/100,z/100))
  for(let i=0;i<pts.length;i++){
    const a=pts[i], b=pts[(i+1)%pts.length]
    const dx=b.x-a.x, dy=b.y-a.y, len=Math.hypot(dx,dy)
    if(len<0.5)continue
    const ux=dx/len, uy=dy/len, vx=-uy, vy=ux
    let minU=Infinity, maxU=-Infinity, minV=Infinity, maxV=-Infinity
    for(const p of pts){
      const pu=p.x*ux+p.y*uy, pv=p.x*vx+p.y*vy
      if(pu<minU)minU=pu; if(pu>maxU)maxU=pu
      if(pv<minV)minV=pv; if(pv>maxV)maxV=pv
    }
    const w=maxU-minU, d=maxV-minV, area=w*d
    if(area>4 && area<bestArea){
      bestArea=area
      const cu=(minU+maxU)*0.5, cv=(minV+maxV)*0.5
      const center=new THREE.Vector2(cu*ux+cv*vx, cu*uy+cv*vy)
      if(w>=d) best={center, along:new THREE.Vector2(ux,uy), side:new THREE.Vector2(vx,vy), halfLen:w*0.5, halfWid:d*0.5}
      else best={center, along:new THREE.Vector2(vx,vy), side:new THREE.Vector2(-ux,-uy), halfLen:d*0.5, halfWid:w*0.5}
    }
  }
  return best
}

export function buildingGeometry(
  positions:Int16Array,
  normals:Int8Array,
  indices:Uint32Array,
  parts:Building[],
  tileX?:number,
  tileZ?:number,
  foundations?:readonly (number|undefined)[],
){
  const xyz=Array.from(positions,(v,i)=>v/(i%3===1?10:100)),normal=Array.from(normals,v=>v/127),faces=Array.from(indices)
  const count=xyz.length/3,kinds=new Array<number>(count),floor=new Array<number>(count),facade=new Array<number>(count),roofs=new Array<number>(count)
  const customTint:Array<number|undefined>=new Array(count)
  const trim:number[] = [], occlusion:number[] = []
  const occluders:Wall[]=[]
  const shardFascias = tileX!==undefined && tileZ!==undefined ? getLoadedShard(shardKeyForTile(tileX,tileZ))?.fascias : undefined
  let cursor=0
  // Packed vertex, generated vertex and occluder offsets at each part start, so hidden parts can be cut out.
  const hidden=legacyHiddenParts(tileX,tileZ,index=>parts[index]?.[5]),marks:[number,number,number][]=[]
  for(let partIdx=0;partIdx<parts.length;partIdx++){
    const part=parts[partIdx]
    marks.push([cursor,xyz.length/3,occluders.length])
    const [base,origTop,loops,origKind,origFloors,seed,anchor,rectangle,complex,raised,walkPlane]=part
    let startVertex=cursor
    if(isLegacyKuiguangSliver(tileX,tileZ,part)){
      const endVertex=cursor+20
      const first=faces.findIndex(index=>index===cursor || (index>cursor && index<endVertex))
      if(first<0)throw Error('Missing legacy Kuiguang quad')
      faces.splice(first,30)
      for(;cursor<endVertex;cursor++){kinds[cursor]=0;roofs[cursor]=0;floor[cursor]=0;facade[cursor]=0}
      continue
    }
    const aviation=origKind>=5&&origKind<=7
    const ov:BuildingOverride|undefined = !aviation && !walkPlane && tileX!==undefined && tileZ!==undefined ? getBuildingOverride(tileX,tileZ,partIdx) : undefined
    const baseY=base/10
    const foundationY=tileX===-1280 && tileZ===256 && seed===3294284245 && !raised && !walkPlane ? 150.9 : undefined
    const hangingY=foundationY===undefined && !raised && !walkPlane ? foundations?.[partIdx] : undefined
    // Storeys continue below the base in step with the rows above it.
    const lowerFloors=hangingY===undefined ? 0 : Math.ceil((baseY-hangingY)/STOREY)
    const level=ov ? baseY+ov.h : origTop/10
    const floors=ov ? ov.f : origFloors
    // Keep collision rings top & floor count synced when city-upgrade CMAB height override is active
    if(ov){ part[1]=Math.round(level*10); part[4]=floors }
    const hasShop=!!ov && ov.s>=0
    const baseKind=ov ? (hasShop ? 32 + ov.u + ov.s*8 : 16 + ov.u) : origKind
    const kind=ov ? (baseKind + ((seed & 3) << 6)) : baseKind
    const roofTint=ov ? (ov.r===1 ? 0x50575a : ov.r===2 ? 0x2f6c56 : ov.r===3 ? 0x747779 : 0x6f7274) : aviation ? 0xa4a8a5 : undefined
    const wallTint=ov ? ov.c : aviation ? 0xd6d9d5 : undefined

    function tag(index:number,isRoof:number,f:number,u:number,tintHex?:number){
      kinds[index]=kind;floor[index]=f;facade[index]=u;roofs[index]=isRoof
      if(tintHex!==undefined)customTint[index]=tintHex
    }
    function face(corners:Vertex[], details=false, tintHex?:number){
      const start=xyz.length/3,points=corners.map(p=>new THREE.Vector3(...p))
      const n=points[1].clone().sub(points[0]).cross(points[2].clone().sub(points[0])).normalize()
      for(const p of corners){tag(xyz.length/3,1,floors,0,tintHex??roofTint);xyz.push(...p);normal.push(n.x,n.y,n.z)}
      for(let i=1;i+1<corners.length;i++)(details?trim:faces).push(start,start+i,start+i+1)
    }
    function addBox(cx:number,y0:number,cz:number,sx:number,sy:number,sz:number,tintHex:number,details=true){
      const hx=sx*0.5, hz=sz*0.5, y1=y0+sy
      const lid:Vertex[]=[[cx-hx,y1,cz-hz],[cx-hx,y1,cz+hz],[cx+hx,y1,cz+hz],[cx+hx,y1,cz-hz]]
      face(lid,details,tintHex)
      for(let i=0;i<4;i++){const a=lid[i],b=lid[(i+1)%4];face([a,[a[0],y0,a[2]],[b[0],y0,b[2]],b],details,tintHex)}
    }

    // 1) Roof cap vertices (elevate to CMAB level if overridden); stray packed vertices before it are left as they are.
    cursor=startVertex=roofCapStart(positions,normals,cursor,loops)
    for(const loop of loops)for(let i=0;i<loop.length;i++){
      if(ov) xyz[3*cursor+1]=level
      tag(cursor++,1,floors,0,roofTint)
    }

    function pushShopAlignedSpan(
      at:number, a:Pair, b:Pair, len:number, flipU:boolean,
      y0:number, f0:number, y1:number, f1:number,
      s0:number, s1:number, uL:number, uR:number,
    ){
      if(s1-s0<.02 || y1-y0<.02)return
      const t0=s0/len, t1=s1/len
      const uAt0=flipU?uR:uL, uAt1=flipU?uL:uR
      const start=xyz.length/3
      for(const [t,y,f,run] of [[t0,y0,f0,uAt0],[t0,y1,f1,uAt0],[t1,y1,f1,uAt1],[t1,y0,f0,uAt1]]){
        tag(xyz.length/3,0,f,run,wallTint)
        xyz.push(a[0]+(b[0]-a[0])*t,baseY+y,a[1]+(b[1]-a[1])*t);normal.push(normals[at]/127,0,normals[at+2]/127)
      }
      faces.push(start,start+1,start+2,start,start+2,start+3)
    }

    // A facade whose street is above or below the base: every bay gets its shopfront on the storey that meets
    // the street, and the packed quad keeps only the common storeys above them.
    function slopingFront(at:number,[,...bays]:readonly number[],a:Pair,b:Pair,len:number,uSpan:number,flipU:boolean,matched:MatchedFasciaBay[]){
      const h=ov!.h, storey=floorLine(2,h)-floorLine(1,h)
      const bands=bays.map(dm=>dm===NO_SHOP?null:storefrontBand(dm/10,h))
      const split=Math.min(h,Math.max(floorLine(1,h),...bands.map(band=>band?.floorLine??-Infinity))+storey)
      const bottom=Math.min((hangingY??baseY-PACKED_SKIRT)-baseY,...bands.map(band=>band?band.street-FOOTING:0))
      xyz[at+1]=xyz[at+10]=baseY+split
      floor[at/3]=floor[at/3+3]=levelFloor(split,h)
      const hasMatched = matched.length > 0
      bands.forEach((band,bay)=>{
        // [height, vFloor] from the footing up; vFloor in [0..1) draws the shopfront.
        const rows:[number,number,number,number][]=band?(hasMatched?[
          [bottom,-1,band.street,-.1],
          [band.shopTop,1.002,band.floorLine,1.4],
          [band.floorLine,1.002,split,1.002+(split-band.floorLine)/storey],
        ]:[
          [bottom,-1,band.street,-.1],
          [band.street,0,band.shopTop,1],
          [band.shopTop,1.002,band.floorLine,1.4],
          [band.floorLine,1.002,split,1.002+(split-band.floorLine)/storey],
        ]):[[bottom,8+levelFloor(bottom,h),split,8+levelFloor(split,h)]]
        const t0=bay/bands.length, t1=(bay+1)/bands.length
        for(const [y0,f0,y1,f1] of rows){
          if(y1-y0<.02)continue
          const start=xyz.length/3
          for(const [t,y,f] of [[t0,y0,f0],[t0,y1,f1],[t1,y1,f1],[t1,y0,f0]]){
            const run=flipU?uSpan*(1-t):uSpan*t
            tag(xyz.length/3,0,f,run,wallTint)
            xyz.push(a[0]+(b[0]-a[0])*t,baseY+y,a[1]+(b[1]-a[1])*t);normal.push(normals[at]/127,0,normals[at+2]/127)
          }
          faces.push(start,start+1,start+2,start,start+2,start+3)
        }
      })
      // Emit fascia-aligned 1:1 shopfront bays [band.street..band.shopTop] so every sign owns exactly 1 shop door & night bay!
      if(hasMatched){
        const bandAt=(s:number)=>{
          const bi=Math.min(bands.length-1,Math.max(0,Math.floor((s/len)*bands.length)))
          return bands[bi]??bands.find(Boolean)??null
        }
        let sCur=0
        for(const mb of matched){
          if(mb.bay0-sCur>.04){
            const gb=bandAt((sCur+mb.bay0)*0.5)
            if(gb)pushShopAlignedSpan(at,a,b,len,flipU,gb.street,0,gb.shopTop,1,sCur,mb.bay0,0.04,0.06)
          }
          const bb=bandAt((mb.bay0+mb.bay1)*0.5)
          if(bb){
            pushShopAlignedSpan(at,a,b,len,flipU,bb.street,0,bb.shopTop,1,mb.bay0,mb.bay1,mb.index*3.0+0.004,(mb.index+1)*3.0-0.004)
          }
          sCur=mb.bay1
        }
        if(len-sCur>.04){
          const gb=bandAt((sCur+len)*0.5)
          if(gb)pushShopAlignedSpan(at,a,b,len,flipU,gb.street,0,gb.shopTop,1,sCur,len,0.04,0.06)
        }
      }
    }

    // Level shopfront edge with real shard.fascias: split ground shopfront [bottom..floorLine(1,h)] per fascia
    // while keeping upper storeys [floorLine(1,h)..h] strictly untouched with exact linear floorLine interpolation.
    function levelFasciaShopFront(at:number,a:Pair,b:Pair,len:number,flipU:boolean,matched:MatchedFasciaBay[]):boolean{
      const h=ov!.h
      const yTop=floorLine(1,h)
      if(yTop<=0.2 || yTop>=h-0.1)return false
      const yBot=(hangingY??Math.min(xyz[at+1],xyz[at+10]))-baseY
      const fBot=levelFloor(yBot,h)
      xyz[at+1]=xyz[at+10]=baseY+yTop
      floor[at/3]=floor[at/3+3]=1.0
      let sCur=0
      for(const mb of matched){
        if(mb.bay0-sCur>.04){
          pushShopAlignedSpan(at,a,b,len,flipU,yBot,fBot,yTop,1.0,sCur,mb.bay0,0.04,0.06)
        }
        pushShopAlignedSpan(at,a,b,len,flipU,yBot,fBot,yTop,1.0,mb.bay0,mb.bay1,mb.index*3.0+0.004,(mb.index+1)*3.0-0.004)
        sCur=mb.bay1
      }
      if(len-sCur>.04){
        pushShopAlignedSpan(at,a,b,len,flipU,yBot,fBot,yTop,1.0,sCur,len,0.04,0.06)
      }
      return true
    }

    // 2) Wall quads
    for(const loop of loops){let u=0
      for(let i=0;i<loop.length;i++){
        const [x,z]=loop[i].map(v=>v/100),[ex,ez]=loop[(i+1)%loop.length].map(v=>v/100),len=Math.hypot(ex-x,ez-z)
        const at=cursor*3
        if(cursor+3>=count || normals[at+1]!==0 ||
           positions[at]!==loop[i][0] || positions[at+2]!==loop[i][1] ||
           positions[at+6]!==loop[(i+1)%loop.length][0] ||
           positions[at+8]!==loop[(i+1)%loop.length][1])continue
        if(foundationY!==undefined){
          xyz[at+1]=Math.min(xyz[at+1],foundationY)
          xyz[at+10]=Math.min(xyz[at+10],foundationY)
        }
        if(hangingY!==undefined)xyz[at+1]=xyz[at+10]=baseY
        // GL04 packs each opaque quad as 0:bottom A, 1:top A, 2:top B, 3:bottom B
        if(ov){
          xyz[at+4]=level
          xyz[at+7]=level
        }
        const low=hangingY??Math.max(xyz[at+1],xyz[at+10])
        const high=Math.min(xyz[at+4],xyz[at+7])
        if(len>=3&&high-low>=2)occluders.push([x,z,ex,ez,low,high])
        // Viewer-right along outward normal N is Up x N = (nz, 0, -nx). Flip U when edge runs R->L so details read L->R!
        const flipU = ov !== undefined && ((ex - x) * normals[at + 2] - (ez - z) * normals[at]) < 0
        const uSpan = ov !== undefined ? edgeFacadeSpan(len, ov.u) : len
        for(const end of [false,false,true,true]){
          const index=cursor++, height=xyz[3*index+1]-baseY
          // Ground floor shopfront occupies exact 3.8m -> vFloor [0..1]; upper storeys 3.1m each
          const fVal=hasShop ? (height<=3.8 ? height/3.8 : 1+(height-3.8)/3.1) : height/3.1
          const uVal=ov !== undefined ? (flipU ? (end ? 0 : uSpan) : (end ? uSpan : 0)) : (end ? u+len : u)
          tag(index,0,fVal,uVal,wallTint)
          const k=end?(i+1)%loop.length:i
          const prev=loop[(k+loop.length-1)%loop.length], next=loop[(k+1)%loop.length], corner=loop[k]
          const cross=(corner[0]-prev[0])*(next[1]-corner[1])-(corner[1]-prev[1])*(next[0]-corner[0])
          occlusion[index]=(height<.1&&hangingY===undefined?.90:1)*(cross<0?.97:1)
        }
        const bays=hasShop && loop===loops[0] ? ov.g?.find(([edge])=>edge===i) : undefined
        const matchedFascias = hasShop && loop===loops[0] && tileX!==undefined && tileZ!==undefined && shardFascias?.length
          ? matchEdgeFascias(x,z,ex,ez,len,normals[at]/127,normals[at+2]/127,tileX,tileZ,baseY,level,shardFascias)
          : []
        if(bays)slopingFront(at,bays,[x,z],[ex,ez],len,uSpan,flipU,matchedFascias)
        else if(matchedFascias.length && levelFasciaShopFront(at,[x,z],[ex,ez],len,flipU,matchedFascias)){}
        else if(hangingY!==undefined){
          const start=xyz.length/3
          const u0 = ov !== undefined ? (flipU ? uSpan : 0) : u
          const u1 = ov !== undefined ? (flipU ? 0 : uSpan) : u + len
          for(const [px,y,pz,run] of [[x,hangingY,z,u0],[x,baseY,z,u0],[ex,baseY,ez,u1],[ex,hangingY,ez,u1]]){
            // Counted from 2 so that shop kinds keep upper-storey windows here.
            tag(xyz.length/3,0,2+lowerFloors+(y-baseY)/STOREY,run,wallTint)
            xyz.push(px,y,pz);normal.push(normals[at]/127,0,normals[at+2]/127)
          }
          faces.push(start,start+1,start+2,start,start+2,start+3)
        }
        u+=len
        const isEdgeClipped=(x===ex&&(x===0||x===256))||(z===ez&&(z===0||z===256))
        if(ov && (ov.r===0||ov.r===3) && !isEdgeClipped && len>0.01){
          const ph=ov.r===3 ? 1.25 : 1.05
          face([[x,level,z],[x,level+ph,z],[ex,level+ph,ez],[ex,level,ez]],true,wallTint)
          const dx=ex-x, dz=ez-z, l=len||1, inX=-dz/l*0.26, inZ=dx/l*0.26
          face([[x,level+ph,z],[x+inX,level+ph,z+inZ],[ex+inX,level+ph,ez+inZ],[ex,level+ph,ez]],true,0x8a8c8d)
        } else if(!ov && (!origKind||aviation) && !isEdgeClipped){
          face([[x,level,z],[x,level+.9,z],[ex,level+.9,ez],[ex,level,ez]],true)
        }
      }
    }
    if(hangingY!==undefined)part[0]=Math.floor(hangingY*10)
    if(foundationY!==undefined)part[0]=Math.min(base,Math.round(foundationY*10))
    if(walkPlane){
      const [dx,dz,intercept]=walkPlane
      for(let i=startVertex;i<cursor;i++){
        const at=i*3
        xyz[at+1]+=dx*xyz[at]+dz*xyz[at+2]+intercept-level
        if(normal[at+1]>0){const length=Math.hypot(dx,1,dz);normal[at]=-dx/length;normal[at+1]=1/length;normal[at+2]=-dz/length}
      }
      continue
    }
    if(raised){
      const contours=loops.map(loop=>loop.map(([x,z])=>new THREE.Vector2(x/100,z/100)))
      const vertices=contours.flat()
      for(const triangle of THREE.ShapeUtils.triangulateShape(contours[0],contours.slice(1))){
        face(triangle.map(i=>[vertices[i].x,baseY,vertices[i].y]))
      }
    }

    // 3) Rooftop details / pitched & green-glazed roofs
    if(ov){
      let cx=0, cz=0
      if(anchor.length){ [cx,cz]=anchor.map(v=>v/100) }
      else if(loops[0]?.length){
        for(const p of loops[0]){ cx+=p[0]/100; cz+=p[1]/100 }
        cx/=loops[0].length; cz/=loops[0].length
      }
      const inTile=cx>=2 && cx<=254 && cz>=2 && cz<=254
      if(inTile && (ov.r===1 || ov.r===2)){
        const obb=orientedRectFromLoop(loops[0])
        if(obb && obb.halfWid>=2.0 && obb.halfLen>=2.5){
          const {center,along,side,halfLen,halfWid}=obb
          const hl=halfLen+0.55, hw=halfWid+0.55
          const pt=(x:number,y:number,z:number):Vertex=>[center.x+x*along.x+z*side.x,y,center.y+x*along.y+z*side.y]
          const ridge=Math.max(0, hl-(ov.r===2 ? Math.min(hw,hl) : hw*0.35))
          const rh=level+Math.min(4.8, hw*Math.tan((26+seed%5)*Math.PI/180))
          const a=pt(-hl,level,-hw), b=pt(hl,level,-hw), c=pt(hl,level,hw), d=pt(-hl,level,hw)
          const st=pt(-ridge,rh,0), en=pt(ridge,rh,0)
          const rt=ov.r===2 ? 0x2c6d56 : 0x525a62
          // Flip roof slope winding so every pitched roof normal points UPWARD (+Y) for real sunlight & Xiaoqingwa tile normals!
          // Deduplicate adjacent identical vertices (e.g. square hip roof where ridge===0 makes st===en) to prevent zero normals.
          const roofFace=(corners:Vertex[])=>{
            const clean:Vertex[]=[]
            for(const v of corners){
              const prev=clean[clean.length-1]
              if(!prev || (v[0]-prev[0])**2+(v[1]-prev[1])**2+(v[2]-prev[2])**2>1e-8)clean.push(v)
            }
            if(clean.length>1){
              const first=clean[0], last=clean[clean.length-1]
              if((last[0]-first[0])**2+(last[1]-first[1])**2+(last[2]-first[2])**2<=1e-8)clean.pop()
            }
            if(clean.length<3)return
            const p0=clean[0], p1=clean[1], p2=clean[2]
            const ny=(p1[2]-p0[2])*(p2[0]-p0[0])-(p1[0]-p0[0])*(p2[2]-p0[2])
            face(ny<0?[...clean].reverse():clean,false,rt)
          }
          roofFace([a,b,en,st]); roofFace([d,st,en,c]); roofFace([a,st,d]); roofFace([b,c,en])
          continue
        }
      }
      if(inTile && (ov.r===0 || ov.r===3)){
        const pw=2.8+(seed%3)*0.6, pd=3.2+((seed>>2)%3)*0.6, ph=ov.r===3 ? 2.8 : 2.3
        addBox(cx-0.8, level, cz-0.6, pw, ph, pd, wallTint??0xdcdad2, true)
        addBox(cx-0.8, level+ph, cz-0.6, pw+0.24, 0.16, pd+0.24, 0x626668, true)
        addBox(cx+2.1, level+0.5, cz+1.3, 1.3, 1.45, 1.3, 0xbec4c8, true)
        if((seed>>3)%2===0){
          addBox(cx-2.4, level+0.3, cz+1.7, 1.8, 0.75, 1.1, 0x3b4858, true)
        }
      }
      continue
    }

    if(aviation&&anchor.length){
      addBox(anchor[0]/100,level,anchor[1]/100,1.6,.85,1.3,0x818c8c)
    }
    if(!anchor.length||origKind>=3)continue
    const [cx,cz]=anchor.map(v=>v/100)
    if(!origKind){for(let box=0;box<seed%3;box++){
      const x=cx+box*2-1,z=cz-1,h=level+1.7
      const lid:Vertex[]=[[x,h,z],[x,h,z+1.6],[x+1.6,h,z+1.6],[x+1.6,h,z]];face(lid,true)
      for(let i=0;i<4;i++){const a=lid[i],b=lid[(i+1)%4];face([a,[a[0],level,a[2]],[b[0],level,b[2]],b],true)}
    }continue}
    const corners=rectangle.map(([x,z])=>new THREE.Vector2(cx+x/100,cz+z/100)),length=(i:number)=>corners[i].distanceTo(corners[(i+1)%4])
    if(length(0)<length(1))corners.push(corners.shift()!)
    const along=corners[1].clone().sub(corners[0]).normalize(),side=corners[3].clone().sub(corners[0]).normalize()
    const center=corners[0].clone().lerp(corners[2],.5),halfWidth=length(1)/2+.6,halfLength=length(0)/2+.6
    function pt(x:number,y:number,z:number):Vertex{return [center.x+x*along.x+z*side.x,y,center.y+x*along.y+z*side.y]}
    const ridge=halfLength-(complex||origKind===2?Math.min(halfWidth,halfLength):0),height=level+halfWidth*Math.tan((28+seed%5)*Math.PI/180)
    const a=pt(-halfLength,level,-halfWidth),b=pt(halfLength,level,-halfWidth),c=pt(halfLength,level,halfWidth),d=pt(-halfLength,level,halfWidth)
    const start=pt(-ridge,height,0),end=pt(ridge,height,0)
    face([a,b,end,start]);face([d,start,end,c]);face([a,start,d]);face([b,c,end])
  }
  if(hidden.size){
    marks.push([cursor,xyz.length/3,occluders.length])
    const drop=new Uint8Array(xyz.length/3)
    for(const index of [...hidden].sort((a,b)=>b-a)){
      const [packed,generated,occluder]=marks[index],[packedEnd,generatedEnd,occluderEnd]=marks[index+1]
      drop.fill(1,packed,packedEnd);drop.fill(1,generated,generatedEnd);occluders.splice(occluder,occluderEnd-occluder)
    }
    for(const list of [faces,trim]){
      let kept=0
      for(let i=0;i<list.length;i+=3)if(!drop[list[i]]&&!drop[list[i+1]]&&!drop[list[i+2]]){list[kept++]=list[i];list[kept++]=list[i+1];list[kept++]=list[i+2]}
      list.length=kept
    }
  }
  const geom=new THREE.BufferGeometry(),colors:number[]=new Array(kinds.length*3)
  const tmpColor=new THREE.Color()
  kinds.forEach((kind,i)=>{
    if(customTint[i]!==undefined){
      tmpColor.setHex(customTint[i]!).toArray(colors,i*3)
    }else{
      buildingColor(kind,!!roofs[i],normal[3*i+1],colors,i*3)
    }
    const shade=occlusion[i]??1
    for(let channel=0;channel<3;channel++)colors[i*3+channel]*=shade
  })
  geom.userData.occluders=occluders
  geom.userData.farIndexCount=faces.length
  for(const [name,values,size] of [['position',xyz,3],['normal',normal,3],['color',colors,3],['aFloor',floor,1],['aFacade',facade,1]] as const)
    geom.setAttribute(name,new THREE.Float32BufferAttribute(values,size))
  geom.setAttribute('aKind',new THREE.Uint8BufferAttribute(kinds,1));geom.setAttribute('aRoof',new THREE.Uint8BufferAttribute(roofs,1));geom.setIndex(faces.concat(trim));return geom
}
