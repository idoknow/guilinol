import * as THREE from 'three'
import type {Stream} from '../stream'
import {openWellAt} from '../tunnels'

export function createVisualFloorSampler(stream: Stream) {
  type FloorGrid={grid:Map<string,number[]>;large:number[]}
  const lmFloorCache=new WeakMap<THREE.Group,FloorGrid|Generator<void,FloorGrid>>()
  // IDOK-781: a big landmark takes hundreds of ms to index, so the index grows in 4 ms slices, at most one per 8 ms.
  // Until it is done the figure stands on the collision floor instead of the visual one.
  const FLOOR_SLICE_MS=4
  let floorSliceAt=-Infinity
  const _va=new THREE.Vector3(), _vb=new THREE.Vector3(), _vc=new THREE.Vector3(), _inst=new THREE.Matrix4()
  function getLandmarkFloorGrid(root:THREE.Group):FloorGrid|undefined{
    let entry=lmFloorCache.get(root)
    if(entry&&'grid' in entry)return entry
    const start=performance.now()
    if(start-floorSliceAt<FLOOR_SLICE_MS*2)return
    if(!entry){entry=buildLandmarkFloorGrid(root);lmFloorCache.set(root,entry)}
    let step=entry.next()
    while(!step.done&&performance.now()-start<FLOOR_SLICE_MS)step=entry.next()
    floorSliceAt=performance.now()
    if(!step.done)return
    lmFloorCache.set(root,step.value)
    return step.value
  }
  function* buildLandmarkFloorGrid(root:THREE.Group):Generator<void,FloorGrid>{
      const grid=new Map<string,number[]>(), large:number[]=[]
      root.updateMatrixWorld(true)
      const target=root.getObjectByName('lod0')??root
      const instance=new THREE.Matrix4()
      const addMeshTris=function*(pos:THREE.BufferAttribute|THREE.InterleavedBufferAttribute,idx:THREE.TypedArray|undefined,mat:THREE.Matrix4):Generator<void,void>{
        const triCount=idx?idx.length/3:pos.count/3
        for(let t=0;t<triCount;t++){
          if((t&255)===255)yield
          const i0=idx?idx[t*3]:t*3, i1=idx?idx[t*3+1]:t*3+1, i2=idx?idx[t*3+2]:t*3+2
          _va.fromBufferAttribute(pos,i0).applyMatrix4(mat)
          _vb.fromBufferAttribute(pos,i1).applyMatrix4(mat)
          _vc.fromBufferAttribute(pos,i2).applyMatrix4(mat)
          const e1x=_vb.x-_va.x, e1y=_vb.y-_va.y, e1z=_vb.z-_va.z
          const e2x=_vc.x-_va.x, e2y=_vc.y-_va.y, e2z=_vc.z-_va.z
          const nx=e1y*e2z-e1z*e2y, ny=e1z*e2x-e1x*e2z, nz=e1x*e2y-e1y*e2x
          const len=Math.hypot(nx,ny,nz)
          if(len<1e-6||Math.abs(ny)/len<.7)continue
          const gx0=Math.floor(Math.min(_va.x,_vb.x,_vc.x)/4), gx1=Math.floor(Math.max(_va.x,_vb.x,_vc.x)/4)
          const gz0=Math.floor(Math.min(_va.z,_vb.z,_vc.z)/4), gz1=Math.floor(Math.max(_va.z,_vb.z,_vc.z)/4)
          if((gx1-gx0+1)*(gz1-gz0+1)>16){
            large.push(_va.x,_va.y,_va.z,_vb.x,_vb.y,_vb.z,_vc.x,_vc.y,_vc.z)
            continue
          }
          for(let gx=gx0;gx<=gx1;gx++)for(let gz=gz0;gz<=gz1;gz++){
            const k=`${gx},${gz}`
            let bucket=grid.get(k)
            if(!bucket){bucket=[];grid.set(k,bucket)}
            bucket.push(_va.x,_va.y,_va.z,_vb.x,_vb.y,_vb.z,_vc.x,_vc.y,_vc.z)
          }
        }
      }
      const meshes:THREE.Mesh[]=[]
      target.traverse(node=>{
        if(!(node instanceof THREE.Mesh))return
        let p:THREE.Object3D|null=node
        while(p&&p!==root){if(/^collision/i.test(p.name)||p.userData.skipCollision)return;p=p.parent}
        if(/^collision/i.test(node.name)||node.userData.skipCollision)return
        meshes.push(node)
      })
      for(const node of meshes){
        const pos=node.geometry.getAttribute('position'); if(!pos)continue
        const idx=(node.geometry.userData.fullIndex as THREE.TypedArray|undefined)??node.geometry.index?.array
        if(node instanceof THREE.InstancedMesh){
          for(let i=0;i<node.count;i++){node.getMatrixAt(i,_inst);instance.multiplyMatrices(node.matrixWorld,_inst);yield* addMeshTris(pos,idx,instance);yield}
        }else yield* addMeshTris(pos,idx,node.matrixWorld)
      }
      return {grid,large}
  }
  function sampleFloorTris(tris:number[],x:number,z:number,baseY:number,best:number){
    for(let i=0;i<tris.length;i+=9){
      const ax=tris[i],ay=tris[i+1],az=tris[i+2],bx=tris[i+3],by=tris[i+4],bz=tris[i+5],cx2=tris[i+6],cy=tris[i+7],cz2=tris[i+8]
      const det=(bx-ax)*(cz2-az)-(cx2-ax)*(bz-az)
      if(Math.abs(det)<1e-6)continue
      const w1=((x-ax)*(cz2-az)-(cx2-ax)*(z-az))/det, w2=((bx-ax)*(z-az)-(x-ax)*(bz-az))/det
      if(w1<-1e-3||w2<-1e-3||w1+w2>1+1e-3)continue
      const y=ay+w1*(by-ay)+w2*(cy-ay)
      if(y>best&&y<=baseY+.15)best=y
    }
    return best
  }
  function visualFloorAt(x:number,z:number,baseY:number){
    // Open-well treads are visual only; snapping onto each tread top bobs the figure and the first-person eye per riser.
    if(openWellAt(x,z,baseY))return baseY
    let best=baseY
    const cellKey=`${Math.floor(x/4)},${Math.floor(z/4)}`
    for(const [entry,root] of stream.landmarks){
      if(!root.visible)continue
      const [cx,,cz,r]=entry.sphere, a=entry.rotation*Math.PI/180
      const ex=entry.position[0]+cx*Math.cos(a)+cz*Math.sin(a)
      const ez=entry.position[2]-cx*Math.sin(a)+cz*Math.cos(a)
      if(Math.hypot(ex-x,ez-z)>r+2)continue
      const floor=getLandmarkFloorGrid(root)
      if(!floor)continue
      const {grid,large}=floor
      const tris=grid.get(cellKey)
      if(tris)best=sampleFloorTris(tris,x,z,baseY,best)
      if(large.length)best=sampleFloorTris(large,x,z,baseY,best)
    }
    return best
  }
  return visualFloorAt
}
