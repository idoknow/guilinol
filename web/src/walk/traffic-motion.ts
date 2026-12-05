import * as THREE from 'three'
import {createTrafficMotionTracker, type TrafficSlotSample} from './knockdown'

export function createWalkTrafficMotion(scene: THREE.Scene, radius: number) {
  let trafficCountMesh:THREE.InstancedMesh|undefined
  let trafficVisualsMesh:THREE.BatchedMesh|undefined
  const trafficTracker=createTrafficMotionTracker()
  const trafficSamples:TrafficSlotSample[]=[]
  const trafficGeomCache=new Map<number,{hw:number;hl:number;h:number}>()
  const trafficGeomBoxTmp=new THREE.Box3()
  const trafficMatTmp=new THREE.Matrix4()
  function readTrafficGeomBounds(visuals:THREE.BatchedMesh,slot:number){
    const geomId=(visuals as unknown as {getGeometryIdAt?:(idx:number)=>number}).getGeometryIdAt?.(slot)
    if(typeof geomId==='number'&&geomId>=0){
      const cached=trafficGeomCache.get(geomId)
      if(cached)return cached
      const b=(visuals as unknown as {getBoundingBoxAt?:(id:number,target:THREE.Box3)=>THREE.Box3|null}).getBoundingBoxAt?.(geomId,trafficGeomBoxTmp)
      if(b&&!b.isEmpty()){
        const dim={
          hw:Math.max(.28,Math.max(-b.min.x,b.max.x)),
          hl:Math.max(.45,Math.max(-b.min.z,b.max.z)),
          h:Math.max(.8,b.max.y),
        }
        trafficGeomCache.set(geomId,dim)
        return dim
      }
    }
    return null
  }
  function updateTrafficActorVelocities(){
    trafficCountMesh ??= scene.getObjectByName('G2 traffic') as THREE.InstancedMesh|undefined
    trafficVisualsMesh ??= scene.getObjectByName('G2 traffic visuals') as THREE.BatchedMesh|undefined
    const visuals=trafficVisualsMesh
    const count=Math.min(320,trafficCountMesh?.count??0)
    const nowSec=performance.now()*.001
    if(!visuals||count<=0){trafficTracker.step(trafficSamples,0,nowSec);return}
    let outCount=0
    const visibleFn:((idx:number)=>boolean)|undefined=(visuals as unknown as {getVisibleAt?:(idx:number)=>boolean}).getVisibleAt
    for(let i=0;i<count;i++){
      if(visibleFn&&!visibleFn.call(visuals,i))continue
      visuals.getMatrixAt(i,trafficMatTmp)
      const e=trafficMatTmp.elements
      const sx=Math.hypot(e[0],e[1],e[2]),sz=Math.hypot(e[8],e[9],e[10])
      if(sx<0.25||sz<0.25)continue
      const rLen=Math.hypot(e[0],e[2]),aLen=Math.hypot(e[8],e[10])
      if(rLen<0.25||aLen<0.25)continue
      const dim=readTrafficGeomBounds(visuals,i)
      const avgScale=(sx+sz)*.5
      if(dim&&dim.hw*sx<.26&&dim.hl*sz<.4)continue
      let dst=trafficSamples[outCount]
      if(!dst){dst={x:0,y:0,z:0,rx:1,rz:0,ax:0,az:1,hw:.92,hl:2.1,h:1.6};trafficSamples.push(dst)}
      dst.x=e[12];dst.y=e[13];dst.z=e[14]
      dst.rx=e[0]/rLen;dst.rz=e[2]/rLen
      dst.ax=e[8]/aLen;dst.az=e[10]/aLen
      dst.hw=(dim?.hw??.92)*sx
      dst.hl=(dim?.hl??2.1)*sz
      dst.h=(dim?.h??1.6)*avgScale
      outCount++
    }
    trafficTracker.step(trafficSamples,outCount,nowSec)
  }
  function findMovingTrafficHitAt(preX:number,preZ:number,nextX:number,footY:number,nextZ:number,pushX:number,pushZ:number){
    return trafficTracker.findHit(preX,preZ,nextX,footY,nextZ,pushX,pushZ,radius,performance.now()*.001)
  }
  return {updateTrafficActorVelocities, findMovingTrafficHitAt, reset: () => trafficTracker.reset()}
}
