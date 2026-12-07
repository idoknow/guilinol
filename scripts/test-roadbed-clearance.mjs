import assert from 'node:assert/strict'
import test from 'node:test'
import {PlaneGeometry,Vector3} from 'three'
import {clearTerrain} from '../web/src/roadbed-clearance.ts'
import {tunnelGeometry} from '../web/src/station-tunnels.ts'
import {streetGeometry} from '../web/src/street-worker.ts'

test('a clear road keeps its original triangle',()=>{
  const face=[new Vector3(0,3,0),new Vector3(8,3,0),new Vector3(0,3,8)]
  assert.equal(clearTerrain(face,()=>1,4,.03)[0],face)
})

test('an interior terrain ridge cannot cut through a flat road',()=>{
  const face=[new Vector3(0,1,0),new Vector3(8,1,0),new Vector3(0,1,8)]
  const terrain=(east,south)=>2-Math.abs(east+south-4)/2
  const pieces=clearTerrain(face,terrain,4,.03)
  let area=0
  for(const poly of pieces)for(let i=2;i<poly.length;i++){
    const [first,second,third]=[poly[0],poly[i-1],poly[i]]
    const center=first.clone().add(second).add(third).divideScalar(3)
    assert.ok(center.y>=terrain(center.x,center.z)+.03-1e-8)
    area+=Math.abs((second.x-first.x)*(third.z-first.z)-(third.x-first.x)*(second.z-first.z))/2
  }
  assert.ok(Math.abs(area-32)<1e-8)
})

test('clipped roadbed drops floating skirt inside stationCuts while keeping surviving edge skirts (IDOK-723)',()=>{
  // Roadbed ring spanning x=[10..18], z=[10..16] (cm: 1000..1800, 1000..1600).
  const ring=[[1000,1000],[1800,1000],[1800,1600],[1000,1600]]
  // Fully inside open cut -> zero geometry (no floating skirt).
  const fullyClipped=Array.from({length:16},(_,i)=>i===0?[[0,ring]]:i===15?[[8,13,20,13,4,149.5,149.5,true]]:i===5||i===11||i===12?null:[])
  const out=streetGeometry(fullyClipped,()=>152,[],[],()=>150,undefined,new Set([-1]))
  assert.equal(out.positions.length,0)

  // Partially clipped: cut only the south half z=[13..17], leaving the north edge z=10 surviving.
  // Verify vertical skirt faces (kind===3, dy>0.1) are emitted along z=10 (surviving) and dropped along z=16 (clipped).
  const partial=Array.from({length:16},(_,i)=>i===0?[[0,ring]]:i===15?[[8,15,20,15,2,149.5,149.5,true]]:i===5||i===11||i===12?null:[])
  const res=streetGeometry(partial,()=>152,[],[],()=>150,undefined,new Set([-1]))
  let northSkirt=0, southSkirt=0
  for(let i=0;i<res.positions.length;i+=9){
    const y0=res.positions[i+1],y1=res.positions[i+4],y2=res.positions[i+7]
    const dy=Math.max(y0,y1,y2)-Math.min(y0,y1,y2)
    if(res.kinds[i/3]!==3 || dy<0.1)continue
    const mz=(res.positions[i+2]+res.positions[i+5]+res.positions[i+8])/3
    if(Math.abs(mz-10)<0.05)northSkirt++
    if(Math.abs(mz-16)<0.05)southSkirt++
  }
  assert.ok(northSkirt>0,`expected surviving north skirt, got ${northSkirt}`)
  assert.equal(southSkirt,0,`expected clipped south skirt to be dropped, got ${southSkirt}`)
})

test('parallel covered bores bridge narrow inter-bore roof terrain gap and ceilingCap stays below overhead girder soffit (IDOK-723)',()=>{
  const ground=new PlaneGeometry(256,256,64,64)
  ground.rotateX(-Math.PI/2)
  ground.translate(128,148.5,128)
  const stations=[[0,149.4],[10,148.4],[20,148.1],[40,148.1],[50,148.2],[60,149.4]]
  const makeBore=(way,z)=>({
    way, nodes:[way*10,way*10+1], portals:[[20,149.4,z],[80,149.4,z]], length:60, halfWidth:2.6,
    clearance:4.5, ceilingCap:[15,50,152.52], approach:0, openCut:false, openEnds:[0,0], mouths:[true,true],
    stations,
  })
  // Centerlines 6.4 m apart -> 1.2 m wall-to-wall gap around z=33.2
  const out=tunnelGeometry({x:0,z:0},ground,[makeBore(1,30),makeBore(2,36.4)])
  const pos=ground.getAttribute('position'), idx=ground.index
  let gapMinY=Infinity, found=0
  for(let t=0;t<idx.count;t+=3){
    const i0=idx.getX(t),i1=idx.getX(t+1),i2=idx.getX(t+2)
    const mx=(pos.getX(i0)+pos.getX(i1)+pos.getX(i2))/3
    const my=(pos.getY(i0)+pos.getY(i1)+pos.getY(i2))/3
    const mz=(pos.getZ(i0)+pos.getZ(i1)+pos.getZ(i2))/3
    if(mx>30&&mx<70&&mz>32.8&&mz<33.6){found++;gapMinY=Math.min(gapMinY,my)}
  }
  assert.ok(found>0,'expected roof terrain triangles spanning inter-bore gap')
  assert.ok(gapMinY>153.2,`expected inter-bore roof terrain raised (>153.2 m), got minY=${gapMinY}`)

  // Inside capped station span s in [15..50] -> world x in [35..70], ceiling stays <= 152.52 m while portals keep 153.9 m.
  const lp=out.lights.geometry.getAttribute('position')
  let cappedMaxY=-Infinity, portalMaxY=-Infinity
  for(let i=0;i<lp.count;i++){
    const x=lp.getX(i), y=lp.getY(i)
    if(x>=39&&x<=70.1)cappedMaxY=Math.max(cappedMaxY,y)
    if(x<=21||x>=79)portalMaxY=Math.max(portalMaxY,y)
  }
  assert.ok(cappedMaxY<=152.52+1e-4,`expected capped ceiling <= 152.52 m, got ${cappedMaxY}`)
  assert.ok(portalMaxY>=153.89,`expected portal ceiling >= 153.89 m, got ${portalMaxY}`)
})
