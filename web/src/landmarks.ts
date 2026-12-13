import {record} from './telemetry'
import * as THREE from 'three'
import {createWarmBudget,drawVariant,isRendererContextLost,warmProxy,warmShaders} from './shader-warmup'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'
import {batchRiverBridgePaving} from './river-bridge-paving'
import {nightLit} from './look/night'
import {MAIN_DETAIL_LAYER} from './look/mirror-layer'
import {airportLook} from './look/airport'
import {upgradeHeroLandmark} from './look/hero-materials'
import {sharedKtx2Loader} from './look/tiles'
import {bindStreetSurface,streetSurfaceMat} from './streets'
import seamConfig from '../../pipeline/seam-surfaces.json'
import {upgradeBluestoneLandmark} from './look/bluestone'
import {atlasTriangles} from '../../lib/atlas-ground.mjs'
import {deriveRangeMetrics, RENDER_RADIUS_DEFAULT, type RenderRangeMetrics} from './render-range'
import {getLodNodes, landmarkCulling} from './landmark-culling'
import {freezeStatic} from './static-freeze'
import {shouldMountDrinksShop} from './drinks/site'

export {landmarkCulling}

export interface Landmark {
  id:string; name?:string; file:string; position:[number,number,number]; rotation:number; collision:'mesh'|'box'|'none'; lods:string[]
  sphere:[number,number,number,number]; bytes:number; farRadius?:number
  solid?:[number,number,[number,number][]][]
}
export type LoadedLandmarks = Map<Landmark,THREE.Group>

declare const __LANDMARK_HASHES__:Record<string,string>|undefined
const landmarkHashes=typeof __LANDMARK_HASHES__==='undefined'?{}:__LANDMARK_HASHES__??{}
/** Request path of a landmark model: built pages ask for the exact content they were released with. */
export function landmarkUrl(file:string,hashes:Record<string,string>=landmarkHashes){
  const id=/^landmarks\/([^/]+)\.glb$/.exec(file)?.[1],hash=id&&hashes[id]
  return './'+(hash?`landmarks/${id}.${hash}.glb`:file)
}

export interface LandmarkStreamOptions {
  collisionLandmarks?:LoadedLandmarks
  camera?: THREE.Camera
  onMount?: (root: THREE.Group) => void
  onPendingChange?:()=>void
  getMetrics?: () => RenderRangeMetrics
  isInnerBusy?: () => boolean
  /** IDOK-495: weak network before playable. While true only collision supports and the nearest core landmarks
   *  (within min(landmarkLod0, 220) m) load, one request at a time; the rest wait until it turns false. */
  deferFar?: () => boolean
}

interface MaterialBinding {
  mesh: THREE.Mesh
  opaque: THREE.Material | THREE.Material[]
  fade?: THREE.Material | THREE.Material[]
}

interface LandmarkState {
  coverage: THREE.IUniform<number>
  fading: boolean
  fadeReady: boolean
  fadeCompiling: boolean
  /** Fade-variant warmups still queued or waiting on the driver; fadeReady flips when this reaches 0. */
  fadePending: number
  bindings: MaterialBinding[]
  fadeMaterials: Set<THREE.Material>
}

/** One landmark material to warm on its own drain slot (see queueMaterialWarm). */
interface MaterialWarm {
  state: LandmarkState
  mesh: THREE.Mesh
  material: THREE.Material
  fade: boolean
  urgent: boolean
}

interface FetchedEntry {
  entry: Landmark
  buffer: ArrayBuffer
  isPriority: boolean
}

interface DecodedEntry {
  entry: Landmark
  group: THREE.Group
  isPriority: boolean
}

interface ReadyEntry {
  entry: Landmark
  group: THREE.Group
  state: LandmarkState
  isPriority: boolean
}

const fallbackMetrics = deriveRangeMetrics(RENDER_RADIUS_DEFAULT)

function landmarkWorldCenter(entry:Landmark):[number,number,number]{
  const [cx,cy,cz]=entry.sphere
  const a=THREE.MathUtils.degToRad(entry.rotation)
  const cos=Math.cos(a), sin=Math.sin(a)
  return [
    entry.position[0]+cx*cos+cz*sin,
    entry.position[1]+cy,
    entry.position[2]-cx*sin+cz*cos,
  ]
}

function landmarkDistance(eye:THREE.Vector3, entry:Landmark){
  const [ex,ey,ez]=landmarkWorldCenter(entry)
  return Math.hypot(eye.x-ex,eye.y-ey,eye.z-ez)-entry.sphere[3]
}

// Fast 128-bit content fingerprint for KTX2 ArrayBuffers so landmarks embedding
// identical shared atlases (e.g. Group-B B_surfaces / B_signs / B_curtain_glass)
// reuse one transcoded CompressedTexture Source across the GPU.
function hashBuffer(buffer:ArrayBuffer):string{
  const bytes=new Uint8Array(buffer)
  const len=bytes.length
  let h1=0x811c9dc5, h2=0x9e3779b1, h3=0x85ebca6b, h4=0xc2b2ae35
  for(let i=0;i<len;i++){
    const b=bytes[i]
    h1=Math.imul(h1^b,0x01000193)
    h2=Math.imul(h2^(b+((i&255)<<1)),0x27d4eb2d)
    if((i&3)===0)h3=Math.imul(h3^b,0x165667b1)
    else h4=Math.imul(h4^b,0x85ebca77)
  }
  return `${len}:${h1>>>0}:${h2>>>0}:${h3>>>0}:${h4>>>0}`
}

type Ktx2CacheEntry={promise:Promise<THREE.CompressedTexture>; refs:number}

function createCachedKtx2Loader(basis:Awaited<ReturnType<typeof sharedKtx2Loader>>){
  const cache=new Map<string,Ktx2CacheEntry>()
  const proxy=Object.create(basis) as typeof basis
  proxy.parse=function(buffer:ArrayBuffer, onLoad?:(texture:THREE.CompressedTexture)=>void, onError?:(error:unknown)=>void){
    const key=hashBuffer(buffer)
    let slot=cache.get(key)
    if(!slot){
      const promise=new Promise<THREE.CompressedTexture>((resolve,reject)=>{
        basis.parse(buffer,resolve,reject)
      })
      slot={promise,refs:0}
      cache.set(key,slot)
    }
    slot.refs++
    const current=slot
    return current.promise.then(template=>{
      const clone=template.clone()
      const onDispose=()=>{
        clone.removeEventListener('dispose',onDispose)
        current.refs--
        if(current.refs<=0){
          if(cache.get(key)===current)cache.delete(key)
          template.dispose()
        }
      }
      clone.addEventListener('dispose',onDispose)
      onLoad?.(clone)
      return clone
    }).catch(error=>{
      current.refs--
      if(current.refs<=0&&cache.get(key)===current)cache.delete(key)
      onError?.(error)
      throw error
    })
  }
  return proxy
}

function atlasStreetMesh(source:THREE.Mesh, indices:number[], role:string){
  const geometry=new THREE.BufferGeometry()
  const positions=source.geometry.getAttribute('position'), normals=source.geometry.getAttribute('normal')
  const vertices=[...new Set(indices)]
  const remap=new Map(vertices.map((vertex,index)=>[vertex,index]))
  const xyz=new THREE.Float32BufferAttribute(new Float32Array(vertices.length*3),3)
  const directions=new THREE.Float32BufferAttribute(new Float32Array(vertices.length*3),3)
  vertices.forEach((vertex,index)=>{
    xyz.setXYZ(index,positions.getX(vertex),positions.getY(vertex),positions.getZ(vertex))
    if(normals)directions.setXYZ(index,normals.getX(vertex),normals.getY(vertex),normals.getZ(vertex))
  })
  geometry.setAttribute('position',xyz)
  if(normals)geometry.setAttribute('normal',directions)
  geometry.setIndex(indices.map(vertex=>remap.get(vertex)!))
  bindStreetSurface(geometry,role)
  if(source instanceof THREE.InstancedMesh){
    const mesh=new THREE.InstancedMesh(geometry,streetSurfaceMat,source.count)
    mesh.instanceMatrix.copy(source.instanceMatrix)
    return mesh
  }
  return new THREE.Mesh(geometry,streetSurfaceMat)
}

function batchRepeatedMeshes(root:THREE.Group){
  root.updateMatrixWorld(true)
  const matrix=new THREE.Matrix4()
  for(const name of ['lod0','lod1','lod2']){
    const layer=root.getObjectByName(name)
    if(!layer)continue
    const batches=new Map<string,THREE.Mesh[]>()
    layer.traverseVisible(node=>{
      if(!(node instanceof THREE.Mesh)||node===layer||node.children.length||node instanceof THREE.InstancedMesh)return
      if(node.matrixWorld.determinant()<=0||Array.isArray(node.material)||node.material.transparent)return
      const key=node.geometry.uuid+node.material.uuid
      const group=batches.get(key)??[];group.push(node);batches.set(key,group)
    })
    const inverse=layer.matrixWorld.clone().invert()
    // perf: removeFromParent is an indexOf + splice per node, quadratic when one parent holds thousands of children
    // (~50 ms on a single landmark). Count what leaves each parent, then rebuild every touched child list once.
    const leaving=new Set<THREE.Object3D>()
    const remaining=new Map<THREE.Object3D,number>()
    const leave=(node:THREE.Object3D)=>{
      const parent=node.parent
      if(!parent)return
      leaving.add(node)
      const left=(remaining.get(parent)??parent.children.length)-1
      remaining.set(parent,left)
      // IDOK-672: prune wrapper groups emptied by instancing so Three.js projectObject does not walk thousands of empty nodes.
      if(left===0&&parent!==layer)leave(parent)
    }
    for(const meshes of batches.values()){
      if(meshes.length<2)continue
      const batch=new THREE.InstancedMesh(meshes[0].geometry,meshes[0].material,meshes.length)
      meshes.forEach((mesh,index)=>{
        batch.setMatrixAt(index,matrix.multiplyMatrices(inverse,mesh.matrixWorld))
        leave(mesh)
      })
      layer.add(batch)
    }
    for(const parent of remaining.keys()){
      const children=parent.children
      let kept=0
      for(let i=0;i<children.length;i++){
        const child=children[i]
        if(!leaving.has(child)){children[kept++]=child;continue}
        child.parent=null
        child.dispatchEvent({type:'removed'})
        parent.dispatchEvent({type:'childremoved',child})
      }
      children.length=kept
    }
  }
}

// Fade the last available LOD before its stream cutoff. Only transition states
// (coverage < 1) bind this discard variant; steady-state coverage === 1 renders
// with the clean opaque material so hardware Early-Z remains enabled.
export function fadeMaterial(material:THREE.Material,coverage:THREE.IUniform<number>){
  const previous=material.onBeforeCompile, key=material.customProgramCacheKey()
  material.onBeforeCompile=function(shader,renderer){
    previous.call(this,shader,renderer)
    shader.uniforms.uLandmarkCoverage=coverage
    shader.fragmentShader='uniform float uLandmarkCoverage;\n'+shader.fragmentShader.replace(
      '#include <alphatest_fragment>',
      `#include <alphatest_fragment>
if(uLandmarkCoverage < 1. && uLandmarkCoverage <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))))) discard;`)
  }
  material.customProgramCacheKey=()=>key+'-stream-fade'
}

function createFadeVariant(source:THREE.Material, coverage:THREE.IUniform<number>){
  const variant=source.clone()
  variant.onBeforeCompile=source.onBeforeCompile
  variant.customProgramCacheKey=source.customProgramCacheKey
  fadeMaterial(variant,coverage)
  return variant
}

function ensureFadeMaterials(state:LandmarkState){
  if(state.fadeMaterials.size)return
  const clones=new Map<THREE.Material,THREE.Material>()
  const mapOne=(mat:THREE.Material)=>{
    if(mat===streetSurfaceMat)return mat
    let copy=clones.get(mat)
    if(!copy){
      copy=createFadeVariant(mat,state.coverage)
      clones.set(mat,copy)
      state.fadeMaterials.add(copy)
    }
    return copy
  }
  for(const binding of state.bindings){
    binding.fade=Array.isArray(binding.opaque)?binding.opaque.map(mapOne):mapOne(binding.opaque)
  }
}

function collectTextures(group:THREE.Group){
  const textures=new Set<THREE.Texture>()
  group.traverse(node=>{
    if(!(node instanceof THREE.Mesh)||!node.visible)return
    for(const material of [node.material].flat()){
      if(!material||material===streetSurfaceMat)continue
      for(const value of Object.values(material)){
        if(value instanceof THREE.Texture)textures.add(value)
      }
    }
  })
  return textures
}

export function landmarkStream(
  scene:THREE.Scene,
  renderer:THREE.WebGLRenderer,
  entries:Landmark[],
  loaded:LoadedLandmarks,
  options?:LandmarkStreamOptions,
){
  let loaderPromise:Promise<GLTFLoader>|null=null
  function getLoader():Promise<GLTFLoader>{
    if(!loaderPromise){
      loaderPromise=sharedKtx2Loader(renderer)
        .then(basis=>new GLTFLoader().setKTX2Loader(createCachedKtx2Loader(basis)).setMeshoptDecoder(MeshoptDecoder))
        .catch(error=>{loaderPromise=null;throw error})
    }
    return loaderPromise
  }
  const query=new URLSearchParams(location.search),profileId=query.has('verify')&&query.get('collisionProfile')
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  let limitDistantLandmarks = false
  let requestedAt=0,fetchedAt=0,parsingAt=0
  const pending=new Set<Landmark>(), priorityPending=new Set<Landmark>(), priorityQueue=new Set<Landmark>(), retry=new Map<Landmark,number>(), retryCount=new Map<Landmark,number>()
  const states=new WeakMap<THREE.Group,LandmarkState>()
  const fetchedQueue:FetchedEntry[]=[]
  const decodedQueue:DecodedEntry[]=[]
  const attachQueue:ReadyEntry[]=[]
  const lastEye=new THREE.Vector3(Infinity,0,0)
  let parsing=false
  let compiling=false
  let networkInFlight=0
  let materialWarmQueue:MaterialWarm[]=[]
  let pumpScheduled=false
  let lastDrainAt=-Infinity

  const queued=()=>attachQueue.length||decodedQueue.length||fetchedQueue.length||materialWarmQueue.length

  function schedulePump(){
    if(pumpScheduled)return
    if(!queued())return
    pumpScheduled=true
    requestAnimationFrame(()=>{
      pumpScheduled=false
      if(!Number.isFinite(lastEye.x))return
      const metrics=options?.getMetrics?.()??fallbackMetrics
      drainOnePerFrame(lastEye,metrics,metrics.spawnRingEdge+48)
      if(queued())schedulePump()
    })
  }

  function disposeGroup(entry:Landmark,root:THREE.Group, state?:LandmarkState){
    options?.collisionLandmarks?.delete(entry)
    const assets=new Set<THREE.BufferGeometry|THREE.Material|THREE.Texture>()
    const resolvedState=state??states.get(root)
    if(resolvedState){
      for(const binding of resolvedState.bindings){
        for(const mat of [binding.opaque].flat()){
          if(mat===streetSurfaceMat)continue
          assets.add(mat)
          for(const value of Object.values(mat))if(value instanceof THREE.Texture)assets.add(value)
        }
      }
      for(const mat of resolvedState.fadeMaterials)assets.add(mat)
      if(materialWarmQueue.length)materialWarmQueue=materialWarmQueue.filter(item=>item.state!==resolvedState)
    }
    root.traverse(node=>{if(node instanceof THREE.Mesh){if(node instanceof THREE.InstancedMesh)node.dispose();assets.add(node.geometry)
      for(const material of [node.material].flat()) {if(material===streetSurfaceMat)continue;assets.add(material);for(const value of Object.values(material))if(value instanceof THREE.Texture)assets.add(value)}
    }})
    if(root.parent)scene.remove(root)
    for(const asset of assets)asset.dispose()
  }

  const currentInFlight=()=>networkInFlight

  function finishPending(entry:Landmark){
    pending.delete(entry)
    priorityPending.delete(entry)
    priorityQueue.delete(entry)
    options?.onPendingChange?.()
  }

  function pumpPriorityQueue(){
    if(!priorityQueue.size)return
    const hold=options?.deferFar?.()??false
    let inFlight=currentInFlight()
    let changed=false
    for(const entry of [...priorityQueue]){
      if(loaded.has(entry)||pending.has(entry)){
        priorityQueue.delete(entry)
        changed=true
        continue
      }
      if(performance.now()<(retry.get(entry)??0))continue
      if(hold&&inFlight>=1)break
      priorityQueue.delete(entry)
      if(loadEntry(entry,true))inFlight++
      else changed=true
    }
    if(changed)options?.onPendingChange?.()
  }

  function loadEntry(entry:Landmark, isPriority:boolean):boolean{
    if(loaded.has(entry)||pending.has(entry))return false
    priorityQueue.delete(entry)
    pending.add(entry)
    networkInFlight++
    options?.onPendingChange?.()
    if(isPriority)priorityPending.add(entry)
    if(retry.has(entry))record('retry',{category:'landmark'})
    if(entry.id===profileId)requestedAt=performance.now()
    const controller=new AbortController()
    const timeout=window.setTimeout(()=>controller.abort(new Error('landmark-fetch-timeout')),20000)
    fetch(landmarkUrl(entry.file),{signal:controller.signal}).then(response=>{
      if(!response.ok)throw Error(`HTTP ${response.status}`)
      return response.arrayBuffer()
    }).then(buffer=>{
      window.clearTimeout(timeout)
      networkInFlight=Math.max(0,networkInFlight-1)
      if(entry.id===profileId)fetchedAt=performance.now()
      fetchedQueue.push({entry,buffer,isPriority})
      pumpPriorityQueue()
      schedulePump()
    }).catch(error=>{
      window.clearTimeout(timeout)
      networkInFlight=Math.max(0,networkInFlight-1)
      record('failure',{category:'landmark'})
      console.warn(entry.id,error)
      const count=(retryCount.get(entry)??0)+1
      retryCount.set(entry,count)
      const backoffMs=isPriority?(count<=1?3000:10000):30000
      retry.set(entry,performance.now()+backoffMs)
      finishPending(entry)
      pumpPriorityQueue()
    })
    return true
  }

  function startParse(item:FetchedEntry, eye:THREE.Vector3, metrics:RenderRangeMetrics, guardDist:number){
    const {entry,buffer,isPriority}=item
    const distance=landmarkDistance(eye,entry)
    const nearCollision=entry.collision!=='none'&&distance<=guardDist
    const {pendingLimit}=entryCutoffs(entry,metrics,guardDist)
    if(!isPriority&&!nearCollision&&distance>pendingLimit){
      finishPending(entry)
      return
    }
    parsing=true
    void getLoader().then(loader=>new Promise<THREE.Group>((resolve,reject)=>{
      if(entry.id===profileId)parsingAt=performance.now()
      loader.parse(buffer,'./',gltf=>resolve(gltf.scene),reject)
    })).then(group=>{
      parsing=false
      group.position.fromArray(entry.position);group.rotation.y=THREE.MathUtils.degToRad(entry.rotation)
      if(entry.id==='wangcheng_mall'&&shouldMountDrinksShop({isDev:import.meta.env.DEV,search:location.search})){
        group.traverse(node=>{
          if(!/nw_infill/i.test(node.name))return
          node.traverse(child=>{child.visible=false;child.userData.skipCollision=true})
        })
      }
      if(entry.collision!=='none'){
        group.updateMatrixWorld(true)
        options?.collisionLandmarks?.set(entry,group)
        if(entry.id===profileId){const readyAt=performance.now();console.info('collision:ready',JSON.stringify({id:entry.id,fetchMs:Math.round(fetchedAt-requestedAt),queueMs:Math.round(parsingAt-fetchedAt),decodeAndRegisterMs:Math.round(readyAt-parsingAt),totalMs:Math.round(readyAt-requestedAt)}))}
      }
      decodedQueue.push({entry,group,isPriority})
      schedulePump()
    }).catch(error=>{
      parsing=false
      record('failure',{category:'landmark'})
      console.warn(entry.id,error)
      const count=(retryCount.get(entry)??0)+1
      retryCount.set(entry,count)
      retry.set(entry,performance.now()+(isPriority&&count<=1?3000:15000))
      finishPending(entry)
      schedulePump()
    })
  }

  function entryCutoffs(entry:Landmark,metrics:RenderRangeMetrics,guardDist:number){
    if(limitDistantLandmarks){
      const load=Math.max(guardDist,Math.min(metrics.landmarkLoadRadius,220))
      return {load,fadeCutoff:load,unload:load+80,pendingLimit:load}
    }
    const far=entry.farRadius??0
    const load=Math.max(guardDist,metrics.landmarkLoadRadius,far)
    const fadeCutoff=Math.max(guardDist,entry.lods.includes('lod2')?load:metrics.landmarkLod1)
    const unload=Math.max(guardDist+80,metrics.landmarkUnloadRadius,far+80)
    return {load,fadeCutoff,unload,pendingLimit:unload}
  }

  // Landmark materials not bound at decode (fade variants; opaque ones for landmarks that arrive mid-fade)
  // warm one material per drain slot, right after the landmark's own warmup, instead of all at once when it
  // first nears the fade band: a burst of new programs never lands on one frame, and the first dithered draw
  // finds its program linked. Each (material, draw variant) pair gets its own proxy, so an InstancedMesh
  // sharing a material with a plain Mesh compiles its instanced program here, not mid-draw.
  function queueMaterialWarm(state:LandmarkState,fade:boolean,urgent:boolean){
    const seen=new Set<string>(), items:MaterialWarm[]=[]
    for(const binding of state.bindings){
      const variant=drawVariant(binding.mesh)
      for(const material of [fade?binding.fade!:binding.opaque].flat()){
        const key=material.uuid+variant
        if(material===streetSurfaceMat||seen.has(key))continue
        seen.add(key)
        items.push({state,mesh:binding.mesh,material,fade,urgent})
      }
    }
    if(urgent)materialWarmQueue.unshift(...items);else materialWarmQueue.push(...items)
    if(items.length)schedulePump()
    return items.length
  }

  function queueFadeWarm(state:LandmarkState,urgent:boolean){
    if(state.fadeReady)return
    if(state.fadeCompiling){
      // Already queued behind other landmarks: move this one's slots to the front once it nears the band.
      if(urgent&&materialWarmQueue[0]?.state!==state){
        const mine=materialWarmQueue.filter(item=>item.state===state)
        for(const item of mine)item.urgent=true
        if(mine.length)materialWarmQueue=[...mine,...materialWarmQueue.filter(item=>item.state!==state)]
      }
      return
    }
    ensureFadeMaterials(state)
    if(!options?.camera||typeof renderer.compileAsync!=='function'||!state.fadeMaterials.size){
      state.fadeReady=true
      return
    }
    state.fadeCompiling=true
    state.fadePending=queueMaterialWarm(state,true,urgent)
    if(!state.fadePending){
      state.fadeCompiling=false
      state.fadeReady=true
    }
  }

  function pumpMaterialWarm(){
    const camera=options?.camera, item=materialWarmQueue.shift()
    if(!item||!camera)return false
    const {state,mesh,material,fade}=item, proxy=warmProxy(mesh,material)
    void warmShaders(renderer,proxy,camera,scene).catch(()=>{}).finally(()=>{
      if(proxy instanceof THREE.InstancedMesh)proxy.dispose()
      if(fade&&--state.fadePending===0){
        state.fadeCompiling=false
        state.fadeReady=true
      }
    })
    return true
  }

  function applyCoverage(state:LandmarkState, distance:number, fadeCutoff:number){
    const nextCoverage=1-THREE.MathUtils.smoothstep(distance,fadeCutoff-60,fadeCutoff)
    const approachingFade=distance>fadeCutoff-100
    if(approachingFade&&!state.fadeReady)queueFadeWarm(state,true)
    const wantFading=nextCoverage<1&&state.fadeReady
    if(state.fading!==wantFading){
      state.fading=wantFading
      if(wantFading)ensureFadeMaterials(state)
      for(const binding of state.bindings){
        binding.mesh.material=wantFading?binding.fade!:binding.opaque
      }
    }
    if(wantFading)state.coverage.value=nextCoverage
  }

  function updateVisibility(entry:Landmark,root:THREE.Group,distance:number,fadeCutoff:number,metrics:RenderRangeMetrics,aerial=false){
    const visible=distance<fadeCutoff
    root.visible=visible
    if(!visible)return
    const state=states.get(root)
    if(state)applyCoverage(state,distance,fadeCutoff)
    if(entry.lods.length){
      const lodDistance=aerial?distance*2:distance
      const level=lodDistance>metrics.landmarkLod1&&entry.lods.includes('lod2')?'lod2':lodDistance>metrics.landmarkLod0&&entry.lods.includes('lod1')?'lod1':'lod0'
      const lods=getLodNodes(root)
      for(const name of entry.lods){
        const node=lods[name as keyof typeof lods]??root.getObjectByName(name)
        if(node)node.visible=name===level
      }
    }
  }

  function prepareDecoded(item:DecodedEntry, eye:THREE.Vector3, metrics:RenderRangeMetrics, guardDist:number){
    const {entry,group,isPriority}=item
    const distance=landmarkDistance(eye,entry)
    const nearCollision=entry.collision!=='none'&&distance<=guardDist
    const {fadeCutoff,pendingLimit}=entryCutoffs(entry,metrics,guardDist)
    if(!isPriority&&!nearCollision&&distance>pendingLimit){
      disposeGroup(entry,group)
      finishPending(entry)
      return
    }
    const surfaces:Record<string,string>=(seamConfig.surfaces as Record<string,Record<string,string>>)[entry.id]??{}
    const exceptions=seamConfig.exceptions.filter((item:{kind?:string})=>!item.kind||item.kind==='material')
    type AtlasRule={material:string,role:string,box:number[]}
    const atlas=(seamConfig.atlas as Record<string,AtlasRule|AtlasRule[]>)[entry.id]
    const regions=atlas?[atlas].flat():[]
    const retired=new Set<THREE.BufferGeometry|THREE.Material|THREE.Texture>()
    const litApplied=new Set<THREE.Material>()
    group.traverse(node=>{
      if(/^collision/i.test(node.name))node.visible=false
      if(!(node instanceof THREE.Mesh))return
      const original=node.material,kind=surfaces[original.name]
      if(original.name==='culture_curtain_glass')node.layers.set(MAIN_DETAIL_LAYER)
      // These panes are single sheets seen from either side of the footbridge.
      if(original.name==='guilin_station_glass')original.forceSinglePass=true
      if(original===streetSurfaceMat)return
      const rules=regions.filter(rule=>rule.material===original.name)
      if(rules.length&&!exceptions.some(item=>item.id===entry.id&&item.material===original.name)){
        const source=node.geometry
        let remainder=source
        for(const rule of rules){
          const {selected,rest}=atlasTriangles(remainder,rule.box,original.map?.repeat.toArray(),original.map?.offset.toArray())
          if(!selected.length)continue
          if(remainder===source){
            remainder=source.clone()
            retired.add(source)
            node.geometry=remainder
          }
          node.add(atlasStreetMesh(node,selected,rule.role))
          remainder.setIndex(rest)
        }
      }
      if(kind&&!exceptions.some(item=>item.id===entry.id&&item.material===original.name)){
        retired.add(original);retired.add(node.geometry)
        for(const value of Object.values(original))if(value instanceof THREE.Texture)retired.add(value)
        node.geometry=node.geometry.clone();bindStreetSurface(node.geometry,kind);node.material=streetSurfaceMat
      }else for(const material of [original].flat()){
        if(!litApplied.has(material)){litApplied.add(material);if(!airportLook(material))nightLit(material)}
      }
    })
    upgradeHeroLandmark(entry.id, group)
    if(entry.id==='jingpingshan_bridge'||entry.id==='longmen_bridge'||entry.id==='lijiang_bridge')batchRiverBridgePaving(group,retired)
    upgradeBluestoneLandmark(entry.id,group)
    // Release replaced paving/sidewalk textures & materials immediately instead of holding them until unload.
    const live=new Set<THREE.BufferGeometry|THREE.Material|THREE.Texture>()
    group.traverse(node=>{
      if(!(node instanceof THREE.Mesh))return
      live.add(node.geometry)
      for(const mat of [node.material].flat()){
        // Thousands of meshes share a few materials: list each material's textures once.
        if(live.has(mat))continue
        live.add(mat)
        for(const value of Object.values(mat))if(value instanceof THREE.Texture)live.add(value)
      }
    })
    for(const asset of retired)if(!live.has(asset))asset.dispose()

    batchRepeatedMeshes(group)
    freezeStatic(group)

    const bindings:MaterialBinding[]=[]
    group.traverse(node=>{
      if(!(node instanceof THREE.Mesh)||!node.visible)return
      const mat=node.material
      if(mat===streetSurfaceMat)return
      if(Array.isArray(mat)&&mat.every(m=>m===streetSurfaceMat))return
      bindings.push({mesh:node,opaque:mat})
    })
    const state:LandmarkState={coverage:{value:1},fading:false,fadeReady:false,fadeCompiling:false,fadePending:0,bindings,fadeMaterials:new Set()}
    states.set(group,state)

    // Pre-upload unique textures for this single landmark so turning the camera never stalls on texStorage2D.
    if(!isRendererContextLost(renderer))for(const texture of collectTextures(group))renderer.initTexture(texture)

    // If this landmark enters inside the fade zone, build the fade variant before compileAsync so it compiles off-frame too.
    if(distance<fadeCutoff&&distance>fadeCutoff-60){
      ensureFadeMaterials(state)
      state.fadeReady=true
      applyCoverage(state,distance,fadeCutoff)
    }

    const camera=options?.camera
    if(camera&&typeof renderer.compileAsync==='function'){
      compiling=true
      const budget=createWarmBudget(4000)
      void warmShaders(renderer,group,camera,scene,budget).catch(()=>{}).finally(()=>{
        budget.dispose()
        compiling=false
        // The group warmup compiled what is bound now; queue the other set (fade variants, or the opaque
        // materials when it arrived mid-fade) for the one-per-drain slots.
        if(state.fading)queueMaterialWarm(state,false,false);else queueFadeWarm(state,false)
        attachQueue.push({entry,group,state,isPriority})
        schedulePump()
      })
    }else{
      attachQueue.push({entry,group,state,isPriority})
      schedulePump()
    }
  }

  function popBest<T extends {entry:Landmark; isPriority:boolean}>(queue:T[], eye:THREE.Vector3):T|undefined{
    if(!queue.length)return undefined
    let bestIdx=0
    let bestDist=landmarkDistance(eye,queue[0].entry)
    for(let i=1;i<queue.length;i++){
      const cur=queue[i], prev=queue[bestIdx]
      const d=landmarkDistance(eye,cur.entry)
      if((cur.isPriority&&!prev.isPriority)||(cur.isPriority===prev.isPriority&&d<bestDist)){
        bestIdx=i;bestDist=d
      }
    }
    return queue.splice(bestIdx,1)[0]
  }

  function drainOnePerFrame(eye:THREE.Vector3, metrics:RenderRangeMetrics, guardDist:number){
    const frameStart=performance.now()
    if(frameStart-lastDrainAt<8)return
    // Mount at most 1 compiled landmark per frame.
    let didWork=false
    while(attachQueue.length){
      const ready=popBest(attachQueue,eye)!
      const distance=landmarkDistance(eye,ready.entry)
      const nearCollision=ready.entry.collision!=='none'&&distance<=guardDist
      const {fadeCutoff,pendingLimit}=entryCutoffs(ready.entry,metrics,guardDist)
      if(!ready.isPriority&&!nearCollision&&distance>pendingLimit){
        disposeGroup(ready.entry,ready.group,ready.state)
        finishPending(ready.entry)
        continue
      }
      scene.add(ready.group)
      loaded.set(ready.entry,ready.group)
      retry.delete(ready.entry)
      retryCount.delete(ready.entry)
      updateVisibility(ready.entry,ready.group,distance,fadeCutoff,metrics)
      options?.onMount?.(ready.group)
      finishPending(ready.entry)
      didWork=true
      break
    }
    // Prepare & kick off async shader compile for at most 1 decoded landmark per frame.
    if(!didWork&&!compiling&&decodedQueue.length){
      const next=popBest(decodedQueue,eye)!
      try{
        prepareDecoded(next,eye,metrics,guardDist)
      }catch(error){
        compiling=false
        record('failure',{category:'landmark'})
        console.warn(next.entry.id,error)
        disposeGroup(next.entry,next.group)
        retry.set(next.entry,performance.now()+10000)
        finishPending(next.entry)
      }
      didWork=true
    }
    // Warm one queued landmark material; a landmark already nearing its fade band goes even after other work.
    if(materialWarmQueue.length&&(!didWork||materialWarmQueue[0].urgent)&&pumpMaterialWarm())didWork=true
    // Gate GLB/Meshopt parse to at most 1 per frame, and give large GLBs (>1MB) their own clean frame.
    if(!parsing&&fetchedQueue.length&&(!didWork||performance.now()-frameStart<4)){
      const peek=popBest(fetchedQueue,eye)!
      if(didWork&&peek.buffer.byteLength>1_000_000){
        fetchedQueue.push(peek)
      }else{
        startParse(peek,eye,metrics,guardDist)
        didWork=true
      }
    }
    if(didWork)lastDrainAt=frameStart
  }

  const tick = (eye:THREE.Vector3, priority?:Landmark,aerial=false,ahead?:THREE.Vector3)=>{
    // Stay in the reduced range for this session to avoid reloading just-evicted assets.
    if(ios && renderer.info.memory.textures>220)limitDistantLandmarks=true
    lastEye.copy(eye)
    const metrics=options?.getMetrics?.()??fallbackMetrics
    const guardDist=metrics.spawnRingEdge+48
    const hold=options?.deferFar?.()??false
    pumpPriorityQueue()
    if(priority){
      const distance=landmarkDistance(eye,priority)
      const root=loaded.get(priority)
      if(root){
        priorityQueue.delete(priority)
        const {fadeCutoff}=entryCutoffs(priority,metrics,guardDist)
        updateVisibility(priority,root,distance,fadeCutoff,metrics)
      }else if(!pending.has(priority)){
        const now=performance.now()
        const retryAt=retry.get(priority)??0
        if(retryAt>now+3000&&(retryCount.get(priority)??0)<=2)retry.set(priority,now+3000)
        if(now>=(retry.get(priority)??0)){
          if(hold&&currentInFlight()>=1){
            if(!priorityQueue.has(priority)){
              priorityQueue.add(priority)
              options?.onPendingChange?.()
            }
          }else{
            loadEntry(priority,true)
          }
        }
      }
      schedulePump()
      return
    }

    drainOnePerFrame(eye,metrics,guardDist)

    const now=performance.now()
    const candidates:{entry:Landmark; distance:number; nearCollision:boolean}[]=[]
    for(const entry of entries){
      const eyeDist=landmarkDistance(eye,entry)
      const aheadDist=ahead?landmarkDistance(ahead,entry):Infinity
      const distance=Math.min(eyeDist,aheadDist)
      const root=loaded.get(entry)
      const nearCollision=entry.collision!=='none'&&distance<=guardDist
      const {load,fadeCutoff,unload}=entryCutoffs(entry,metrics,guardDist)
      if(root){
        if(eyeDist>unload&&aheadDist>unload){loaded.delete(entry);disposeGroup(entry,root);continue}
        updateVisibility(entry,root,eyeDist,fadeCutoff,metrics,aerial)
      }else if((distance<=load||nearCollision)&&!pending.has(entry)&&!priorityQueue.has(entry)&&now>=(retry.get(entry)??0)){
        candidates.push({entry,distance,nearCollision})
      }
    }
    if(!candidates.length)return
    candidates.sort((a,b)=>{
      if(a.nearCollision!==b.nearCollision)return a.nearCollision?-1:1
      return a.distance-b.distance
    })
    const innerBusy=options?.isInnerBusy?.()??false
    const nearCore=Math.min(metrics.landmarkLod0,220)
    let inFlight=currentInFlight()
    for(const candidate of candidates){
      if(innerBusy&&!candidate.nearCollision)break
      // Candidates are sorted collision-first, then by distance, so everything after the first far one is far too.
      if(hold&&!candidate.nearCollision&&candidate.distance>nearCore)break
      const maxPending=hold?1:candidate.nearCollision?4:candidate.distance<=metrics.landmarkLod0?Math.max(metrics.landmarkConcurrency,3):metrics.landmarkConcurrency
      if(inFlight>=maxPending||(hold&&priorityQueue.size>0)||pending.size+priorityQueue.size>=maxPending+4)break
      if(loadEntry(candidate.entry,candidate.nearCollision))inFlight++
    }
  }
  return Object.assign(tick,{
    busyPriorityCount:()=>priorityPending.size+priorityQueue.size,
    pendingCount:()=>pending.size+priorityQueue.size,
    pendingFiles:()=>[...Array.from(pending,entry=>entry.file),...Array.from(priorityQueue,entry=>entry.file)],
  })
}
