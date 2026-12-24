import {fetchWorld} from '../world-url'
import * as THREE from 'three'
import {FLOW_DESKTOP_ACTORS,FLOW_MOBILE_ACTORS,MAX_ACTORS,MOBILE_ACTORS,Traffic,type Actor,type CityFlowOptions,type Graph} from './sim'
import {env} from '../look/time'
import {carLights} from './car-lights'
import {curbside,staticSolids,useTrafficPedestrians,useTrafficSolids,useKnockableRiders,type Solid,contactSamples,sampleContacts} from './contact'
import {releaseSourceGeometry,trafficModelsSliced,trafficMaterial,resolveTwoWheelSpec,type CarMesh,type TrafficViolation,type TwoWheelSubtype,type Variant} from './models'
import {trafficLightPools} from './light-pools'
import {crowd,getCrowdThinningZones} from './crowd'
import {getActiveDutyTraffic, getDutyTrafficExclusionZone} from './duty-traffic'
import {riderPool} from './rider-pool'
import {alignWheels,staggeredWheels,withDrawnGround} from './wheel-pose'
import {BIKE_PIVOT} from './knock'
import type {Blocker} from './overtake'
import {interactions} from './interactions'
import {trafficCadence,trafficStep} from './cadence'
import {SIGNAL_DRIVER_RANK,citySignalClock,citySignalColor,citySignalState,citySignals} from './signals'
import {worldNow} from '../global-time'
import {signalApproaches} from './signal-approach'
import {parkingBayLines} from './parking-bays'
import {parkedGrounding,type ParkedCarItem} from './parked-grounding'
import {manholeCovers} from './manhole-covers'
import {bollards} from './bollards'
import {busStops} from './bus-stops'
import {busShelterClearanceState} from './bus-shelter-clearance'
import {BUCKET_PER_CALL,BUCKET_WRITES_PER_CALL,drawnGround,type DrawnGroundAt} from './drawn-ground'
import {streetSurfaceMat} from '../streets'
import {LANDMARK_SIGNAL_GROUPS,signalHeads} from './signal-heads'
import {touchUi} from '../ui/input-mode'
import {npcDefaults,validNpc} from '../../../lib/npc'
import {simRandom} from '../sim/random'
import {hashNumbers,inputTape} from '../sim/replay'
import {createLaneHeightIndex,laneHeightIndexSteps,type LaneHeightIndex} from '../bus/lane-height'

/** IDOK-653: 无人机挂载扫描用的实体快照。车/电动车/行人都在 BatchedMesh 里按 instance 渲染，
 * 场景中没有逐车 Object3D，所以由 traffic 直接把 sim 的世界坐标暴露给遥控画面。 */
export interface MountActorSnapshot {
  id:string
  kind:'car'|'scooter'|'person'
  x:number
  y:number
  z:number
  scale:number
}

// A fresh stream per road cell keeps traffic generation independent of asset load order. The perf gate keeps its
// own LCG under ?verify&perfSeed so route-perf numbers stay comparable with main; everything else draws from the
// session seed (sim/random.ts, docs/replay.md).
function trafficRandom(key:string) {
  const params = new URLSearchParams(location.search)
  const seed = params.get('perfSeed')
  if (!params.has('verify') || !seed || !/^\d+$/.test(seed)) return simRandom.stream(`traffic:${key}`)
  let state = Number(seed) >>> 0
  for (const char of key) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/**
 * A cell's road graph, downloaded and parsed, with its signal approaches and random stream. `sample.parseAndIndexMs`
 * grows by the time the `Traffic` build then takes (all slices together when it is spread over frames).
 */
async function fetchGraph(key:string){
  const start=performance.now()
  const response=await fetchWorld(`roads/${key}.json.gz`)
  if(!response.ok||!response.body)throw Error(`traffic graph: ${response.status}`)
  const bytes=await response.arrayBuffer()
  const downloaded=performance.now()
  const signature=new Uint8Array(bytes,0,2)
  const body=signature[0]===31&&signature[1]===139?new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')):bytes
  const decoded=await new Response(body).arrayBuffer()
  const graph:Graph=JSON.parse(new TextDecoder().decode(decoded))
  citySignals.add(graph.signals)
  const approaches=signalApproaches(graph,LANDMARK_SIGNAL_GROUPS)
  const random=trafficRandom(key)
  const timing=performance.getEntriesByName(response.url).at(-1) as PerformanceResourceTiming|undefined
  return {graph,approaches,random,sample:{key,encodedBytes:timing?.encodedBodySize||bytes.byteLength,decodedBytes:decoded.byteLength,downloadMs:downloaded-start,parseAndIndexMs:performance.now()-downloaded}}
}
type LoadedGraph=Awaited<ReturnType<typeof fetchGraph>>

/**
 * Per-frame time for building the traffic of a cell the player has just entered while the one left keeps driving
 * (docs/perf-budget.md: entering a cell has no single long frame). Each piece is far shorter; the work is the same.
 */
const SWITCH_SLICE_MS=1.5

/** `sampleGround` serves street furniture, parked cars and people; `vehicleGround` (IDOK-883) the moving cars' centres and wheels. */
export async function traffic(scene:THREE.Scene,camera:THREE.Camera,verify:boolean,sampleGround?:Traffic['sampleGround'],warm?:(root:THREE.Object3D)=>Promise<void>,surfaceAt?:Traffic['surfaceAt'],vehicleGround:Traffic['sampleGround']=sampleGround,sightBlocked?:(x0:number,y0:number,z0:number,x1:number,y1:number,z1:number)=>boolean){
  const cityFlowEnabled=typeof location==='undefined'||new URLSearchParams(location.search).get('cityflow')!=='0'
  const mobile=touchUi()
  const actorCap=cityFlowEnabled?(mobile?FLOW_MOBILE_ACTORS:FLOW_DESKTOP_ACTORS):(mobile?MOBILE_ACTORS:MAX_ACTORS)
  const flowOptions:CityFlowOptions=cityFlowEnabled
    ?{enabled:true,walkGraph:true,initialHour:env.hour,initialWeather:env.weather}
    :{enabled:false}
  const index=await fetchWorld('roads/cells.json')
  if(!index.ok)throw Error(`traffic cells: ${index.status}`)
  const cells=new Set<string>(await index.json())
  // IDOK-1042: street cars are the procedural Guilin models (walk/car-models); the baked car pack is no longer fetched.
  const carMeshes=Promise.resolve<CarMesh[]>([])
  const settings=await fetch('/api/npc',{signal:AbortSignal.timeout(2500)}).then(response=>response.ok?response.json():null).catch(()=>null)
  const rules=validNpc(settings)?settings:npcDefaults
  const effects=interactions(scene,camera,rules,sightBlocked)
  let sim:Traffic|undefined,key='',laneHeights:LaneHeightIndex|undefined
  const STATIC=cityFlowEnabled?FLOW_DESKTOP_ACTORS:MAX_ACTORS
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshLambertMaterial({color:0x999999}),STATIC)
  const frustum=new THREE.Frustum(),projection=new THREE.Matrix4(),point=new THREE.Vector3()
  const visible=(actor:{x:number,y:number,z:number})=>frustum.containsPoint(point.set(actor.x,actor.y+.7,actor.z))
  let variantRandom = trafficRandom('vehicle-appearance')
  let appearanceRandom = simRandom.stream('crowd:appearance')
  let warming = false
  let awaitingRoute = verify && new URLSearchParams(location.search).has('perfSeed')
  const warmCenter = new THREE.Vector3()
  if (awaitingRoute) {
    mesh.userData.prepareRoute = async () => {
      await Promise.all([people.prepareTemplates(), riders.prepareTemplates()])
      people.clear()
      riders.clear()
      appearanceRandom = trafficRandom('actor-appearance')
      variantRandom = trafficRandom('vehicle-appearance')
      awaitingRoute = false
      warming = true
      mesh.userData.routeReady = false
      sim = undefined
      key = ''
      cadence.reset();stepped=0
    }
    mesh.userData.startRoute = () => {
      warming = false
      scene.userData.perfRouteStartedAt = performance.now()
    }
  }
  mesh.userData.loads=[]
  sampleContacts(verify);mesh.userData.contactMs=contactSamples;mesh.userData.stepMs=[];let sampleIndex=0
  const parts={spawn:[] as number[],grid:[] as number[],motion:[] as number[]};mesh.userData.stepParts=parts
  const profile=verify?(spawn:number,grid:number,motion:number)=>{const index=sampleIndex%256;parts.spawn[index]=spawn;parts.grid[index]=grid;parts.motion[index]=motion}:undefined
  if(verify)mesh.userData.motorIds=[]
  mesh.name='G2 traffic';mesh.count=0;mesh.visible=false;mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);scene.add(mesh)
  // IDOK-653: getter 只在遥控画面扫描时被调用，不参与每帧渲染，也不会常驻一份重复数组。
  // id 用 WeakMap 固定下来，飞机移动重排时挂载按钮不会被当成新项反复重建。
  const mountIds=new WeakMap<object,string>()
  let mountSeq=0
  mesh.userData.mountActors=():MountActorSnapshot[]=>{
    if(!sim)return []
    const out:MountActorSnapshot[]=[]
    for(const actor of sim.actors){
      let id=mountIds.get(actor)
      if(!id){id=`t${(++mountSeq).toString(36)}`;mountIds.set(actor,id)}
      out.push({id,kind:actor.kind,x:actor.x,y:actor.y,z:actor.z,scale:actor.scale})
    }
    return out
  }
  const parkingIndex:Record<string,number>=await fetchWorld('roads/parking/index.json').then(r=>r.ok?r.json():{}).catch(()=>({}))
  const models=await trafficModelsSliced(await carMeshes),SLOTS=STATIC+9*Math.max(0,...Object.values(parkingIndex))
  const batch=new THREE.BatchedMesh(SLOTS,models.geometries.reduce((sum,g)=>sum+g.attributes.position.count,0),0,trafficMaterial())
  batch.name='G2 traffic visuals';batch.frustumCulled=false;batch.perObjectFrustumCulled=true;scene.add(batch)
  // IDOK-1042: night ground light pools under traffic (one InstancedMesh, zero dynamic lights).
  const pools=trafficLightPools(scene)
  const geometryIds=models.geometries.map(g=>batch.addGeometry(g))
  const lights=carLights(scene,camera,models.geometries)
  const lightPose=new THREE.Matrix4()
  releaseSourceGeometry(models.geometries)
  const slotGeometry=new Int16Array(SLOTS).fill(-1),slotPaint:(THREE.Color|undefined)[]=[],slotShown=new Uint8Array(SLOTS)
  for(let slot=0;slot<SLOTS;slot++){batch.addInstance(geometryIds[0]);batch.setVisibleAt(slot,false)}
  const variants=new WeakMap<object,{full:Variant,bare?:Variant,subtype?:TwoWheelSubtype,violation?:TrafficViolation,violationMask?:number,noHelmet?:boolean,u:number,v:number}>()
  const pose=new THREE.Object3D();pose.rotation.order='YXZ'
  const transforms=new Float64Array(SLOTS*8).fill(NaN)
  const slotAlignedY=new Float64Array(SLOTS).fill(NaN)
  const slotAlignedPitch=new Float32Array(SLOTS)
  const slotAlignedRoll=new Float32Array(SLOTS)
  // IDOK-842: beyond the walking physics the wheels read the ground as drawn (`withDrawnGround` in wheel-pose.ts).
  // Lanes with a baked `floor` profile (bridges, tunnels, crossings: decks are not in the drawn street) keep it, and so
  // do lanes marked `layerUnsure` (IDOK-864/908: another paved layer lies too close for the drawn reader to tell, or a
  // bridge lane's deck, which the drawn reader does not see).
  let drawnForWheels:DrawnGroundAt|undefined
  // Verify only: time spent aligning wheels and drawn reads, per traffic update (`alignMs`, `drawnReads`);
  // `noDrawnWheels` turns the drawn reading off, `noStagger` the every-other-update alignment, for before/after comparisons.
  // All wheels of an update share one call's bucketing budget; tiles already in buckets are read as usual.
  let alignSpent=0,drawnCalls=0,alignIndex=0
  const wheelBudget={triangles:BUCKET_PER_CALL,writes:BUCKET_WRITES_PER_CALL}
  // Far cars are aligned every other update and every car's correction eases instead of jumping (`staggeredWheels`);
  // `readDrawn` marks an alignment that reached the drawn ground.
  const stagger=staggeredWheels()
  let readDrawn=false,reused=0
  const wheelGround=withDrawnGround(vehicleGround,(x,z,near,roadOnly)=>{
    readDrawn=true
    if(verify){if(mesh.userData.noDrawnWheels)return null;drawnCalls++}
    return drawnForWheels?.(x,z,near,roadOnly,wheelBudget)
  })
  const FAR=75**2 // IDOK-253: detailed car meshes only near the camera, light stand-ins beyond 75 m
  // A car out of view and farther than `WHEEL_UNSEEN_MIN` (m) from the player keeps its last wheel correction instead of
  // reading the ground (`staggeredWheels`); nearer, every car is read: the walker's knock check reads their poses. Within
  // `WHEEL_VIEW_MARGIN` (m) of the view's edge a car counts as seen.
  const WHEEL_UNSEEN_MIN=40,WHEEL_VIEW_MARGIN=6,viewSphere=new THREE.Sphere(new THREE.Vector3(),WHEEL_VIEW_MARGIN)
  const unseenAt=(x:number,y:number,z:number,focus:THREE.Vector3)=>(x-focus.x)**2+(z-focus.z)**2>WHEEL_UNSEEN_MIN**2&&!frustum.intersectsSphere(viewSphere.set(viewSphere.center.set(x,y,z),WHEEL_VIEW_MARGIN))
  const show=(slot:number,variant:Variant,x:number,y:number,z:number,yaw:number,scale:number,down=false,pitch=0,roll=0,motor?:'car'|'scooter',skipWheelAlign=false,lean=0,bakedFloor=false,owner?:object,track?:object,unseen=false)=>{
    const lod=models.far[variant.geometry],geometry=lod!==undefined&&(x-camera.position.x)**2+(z-camera.position.z)**2>FAR?lod:variant.geometry
    if(slotGeometry[slot]!==geometry){batch.setGeometryIdAt(slot,geometryIds[geometry]);slotGeometry[slot]=geometry}
    if(slotPaint[slot]!==variant.paint){batch.setColorAt(slot,variant.paint);slotPaint[slot]=variant.paint}
    if(!slotShown[slot]){batch.setVisibleAt(slot,true);slotShown[slot]=1}
    const offset=slot*8
    if(transforms[offset]===x&&transforms[offset+1]===y&&transforms[offset+2]===z&&transforms[offset+3]===yaw&&transforms[offset+4]===scale&&transforms[offset+5]===Number(down)&&transforms[offset+6]===pitch&&transforms[offset+7]===roll+lean&&!stagger.easing(owner))return
    transforms[offset]=x;transforms[offset+1]=y;transforms[offset+2]=z;transforms[offset+3]=yaw;transforms[offset+4]=scale;transforms[offset+5]=Number(down);transforms[offset+6]=pitch;transforms[offset+7]=roll+lean
    pose.position.set(x,y+(down?.16:0),z);pose.rotation.set(down?-Math.PI/2:pitch,yaw,roll+lean,'YXZ');pose.scale.setScalar(Math.max(scale,.001))
    const ground=bakedFloor?vehicleGround:wheelGround
    if(motor&&ground&&!skipWheelAlign){
      const alignStart=verify?performance.now():0
      readDrawn=false
      const wheels=models.geometries[variant.geometry].userData.wheels
      if(ground===wheelGround&&(verify?!mesh.userData.noStagger:true)){if(stagger.align(pose,wheels,ground,motor==='car',lean,owner,track,()=>readDrawn,unseen)==='reused')reused++}
      else alignWheels(pose,wheels,ground,motor==='car',lean)
      if(verify)alignSpent+=performance.now()-alignStart
      slotAlignedY[slot]=pose.position.y
      slotAlignedPitch[slot]=pose.rotation.x
      slotAlignedRoll[slot]=pose.rotation.z
    }
    pose.updateMatrix();batch.setMatrixAt(slot,pose.matrix)
  }
  const hide=(from:number,to:number)=>{for(let slot=from;slot<to;slot++)if(slotShown[slot]){batch.setVisibleAt(slot,false);slotShown[slot]=0;slotAlignedY[slot]=NaN}}
  type Row=[number,number,number,number,number,string]
  let parkKey='',parkCount=0,parkLodAt=0
  const cache=new Map<string,Promise<Row[]>>()
  const updateParking=(east:number,south:number)=>{
    const col=Math.floor(east/256),row=Math.floor(south/256),target=`${col}_${row}`
    if(target===parkKey)return
    parkKey=target
    const needed=new Set<string>()
    for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
      const cell=`${col+dx}_${row+dz}`;if(parkingIndex[cell])needed.add(cell)
    }
    for(const cell of cache.keys())if(!needed.has(cell))cache.delete(cell)
    for(const cell of needed)if(!cache.has(cell))cache.set(cell,fetchWorld(`roads/parking/${cell}.json.gz`).then(async response=>{
      if(!response.ok)throw Error(`parking ${cell}: ${response.status}`)
      const bytes=await response.arrayBuffer();const signature=new Uint8Array(bytes)
      return new Response(signature[0]===31&&signature[1]===139?new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')):bytes).json()
    }))
    void Promise.all([...needed].map(cell=>cache.get(cell)!)).then(groups=>{
      if(target!==parkKey)return
      curbside.clear();let count=0
      const items:ParkedCarItem<Variant>[]=[]
      for(const rows of groups)for(const [x,y,z,yaw,seed] of rows){
        const variant=models.variant('parked',(seed%256)/256,(seed>>>8)/256),geometry=models.geometries[variant.geometry]
        if(!geometry.boundingBox)geometry.computeBoundingBox();const {min,max}=geometry.boundingBox!
        const solid:Solid={x,y,z,yaw,halfWidth:Math.max(-min.x,max.x),halfLength:Math.max(-min.z,max.z),height:max.y}
        curbside.add(solid)
        items.push({slot:STATIC+count++,variant,wheels:geometry.userData.wheels??[],x,bakedY:y,z,yaw,solid})
      }
      parked.setItems(items)
      hide(STATIC+count,STATIC+parkCount);parkCount=count;mesh.userData.parked=count
      // A failure here must not reach the catch below: that one drops the cells and fetches them again.
      try{bays?.setRows(groups.flat())}catch(error){console.warn('Parking bays unavailable',error)}
      try{covers?.recheck()}catch(error){console.warn('Manhole covers recheck failed',error)}
    }).catch(error=>{if(target===parkKey){parkKey='';cache.clear()}console.warn('Parking cell unavailable',error)})
  }
  const cadence=trafficCadence()
  let stepped=0,npcLag:number|undefined
  const signalDriver=citySignalClock.driver(SIGNAL_DRIVER_RANK.street)
  // IDOK-1161: lights are a pure function of world time (server-synced, pinned during a replay) in every mode.
  citySignalClock.source=()=>worldNow()/1000
  const signalProbe={clock:()=>citySignalClock.now,count:()=>citySignals.size,nodes:()=>[...citySignals.nodeIds()],state:(node:number)=>{const state=citySignalState(node,{phase:0,color:'green',remaining:0,cycle:0});return state&&{...state,lanes:citySignals.spec(node)!.phases.map(phase=>phase.lanes)}},heads:(node:number,time=citySignalClock.now)=>citySignals.heads(node,time),version:(node:number)=>citySignals.spec(node)?.v??null,color:(node:number,lane:number)=>citySignalColor(node,lane),sim:(node:number,lane:number)=>sim?.getSignalPhase(lane,node)??null,ped:(node:number,dx:number,dz:number)=>sim?.getPedestrianSignalPhase(node,dx,dz)??null}
  if(verify)mesh.userData.signals=signalProbe
  // IDOK-399: a signal head for every approach of the loaded road cell. They read `citySignals`; they never drive the clock.
  const heads=surfaceAt&&signalHeads(scene,surfaceAt)
  if(verify&&heads)mesh.userData.signalHeads=heads.probe
  if(heads)void warm?.(heads.group)
  // IDOK-399: painted bays for the parked cars above. One mesh; heights come from `sampleGround`.
  const bays=sampleGround&&surfaceAt&&parkingBayLines(scene,sampleGround,surfaceAt)
  if(verify&&bays){
    mesh.userData.parkingBays=bays.probe
    mesh.userData.parkingBayGaps=async(focus:{x:number,z:number},radius?:number)=>(await import('./parking-bay-audit')).parkingBayGaps(scene,bays.mesh,bays.probe().bays,focus,radius)
    mesh.userData.parkingBayDraws=async(frames?:number)=>(await import('./parking-bay-audit')).parkingBayDraws(bays.mesh,frames)
  }
  if(bays)void warm?.(bays.mesh)
  // IDOK-399: manhole covers and gully grates along the lanes of the loaded road cell. One mesh; they keep off the bay lines above.
  const covers=sampleGround&&surfaceAt&&manholeCovers(scene,sampleGround,surfaceAt,bays?(x,z,margin)=>bays.blocks(x,z,margin):undefined)
  if(covers)void warm?.(covers.mesh)
  // IDOK-399: kerb bollards beside the signal poles. One instanced mesh; they stand where `heads` found a kerb,
  // on the ground as drawn (tile ground mesh / street surface layer, `drawn-ground.ts`) where that is known, else on the collider.
  // One reader of the ground as drawn, shared by the posts and the bus stops.
  const drawn=drawnGround(scene,streetSurfaceMat)
  drawnForWheels=drawn
  // IDOK-595: ground curbside parked cars onto the drawn carriageway / road collider and match slopes.
  const parked=parkedGrounding<Variant>((item,y,pitch,roll)=>show(item.slot,item.variant,item.x,y,item.z,item.yaw,1,false,pitch,roll),sampleGround,drawn,surfaceAt,()=>curbside.touch())
  if(verify)mesh.userData.parkedGround=parked.probe
  const posts=heads&&sampleGround&&surfaceAt&&bollards(scene,sampleGround,surfaceAt,drawn)
  if(posts)void warm?.(posts.mesh)
  // IDOK-399 5b: bus stop signs and shelters from `street-furniture/bus-stops.json`. Two meshes (parts, name faces); same ground rules as the posts.
  const stops=sampleGround&&busStops(scene,sampleGround,drawn)
  if(stops){void warm?.(stops.mesh);void warm?.(stops.faces)}
  let coversFailed=false,postsFailed=false,stopsFailed=false
  if(verify&&covers)mesh.userData.manholeCovers=covers.probe
  if(verify&&posts)mesh.userData.bollards=posts.probe
  if(verify&&(covers||posts))mesh.userData.streetFurnitureDraws=async(frames?:number)=>{const {parkingBayDraws}=await import('./parking-bay-audit');return {covers:covers?await parkingBayDraws(covers.mesh,frames):undefined,posts:posts?await parkingBayDraws(posts.mesh,frames):undefined}}
  // Verify-only: the same view with and without the covers and posts, for before/after screenshots.
  if(verify&&(covers||posts))mesh.userData.streetFurnitureShown=(shown:boolean)=>{for(const item of [covers?.mesh,posts?.mesh])if(item)(item.material as THREE.Material).visible=shown}
  if(verify&&(covers||posts))mesh.userData.streetFurnitureAudit=async(focus:{x:number,z:number},radius?:number)=>(await import('./street-furniture-audit')).streetFurnitureAudit(scene,covers?covers.mesh:undefined,covers?covers.probe().covers:[],posts?posts.mesh:undefined,posts?posts.probe().posts:[],focus,radius)
  if(verify&&stops){
    mesh.userData.busStops=stops.probe
    // IDOK-399 5c: whether the e-bike clearance around shelters has its data (batch.ts asks it, it loads on its own).
    mesh.userData.busShelterClearance=busShelterClearanceState
    // Verify-only: the same view with and without the stops, for before/after screenshots.
    mesh.userData.busStopsShown=(shown:boolean)=>{for(const item of [stops.mesh,stops.faces])(item.material as THREE.Material).visible=shown;stops.setVerifyShown(shown)}
    mesh.userData.busStopDraws=async(frames?:number)=>{const {parkingBayDraws}=await import('./parking-bay-audit');return {parts:await parkingBayDraws(stops.mesh,frames),faces:await parkingBayDraws(stops.faces,frames)}}
    // Pole base and each shelter column bottom against the highest drawn surface under it (`gap`: ours minus that surface).
    mesh.userData.busStopMeshes=()=>{const names:string[]=[];scene.traverse(object=>{if(object.name.startsWith('G2 bus stop'))names.push(object.name)});return names}
    mesh.userData.busStopAudit=async(focus:{x:number,z:number},radius=170)=>{
      const {drawnSurfaceUnder}=await import('./street-furniture-audit')
      const all=stops.probe().stops.filter(stop=>stop.state==='drawn'&&(stop.x-focus.x)**2+(stop.z-focus.z)**2<=radius**2)
      return all.map(stop=>{
        const feet=stop.corners.filter(corner=>corner.bottom!==null)
        const [pole,...under]=drawnSurfaceUnder(scene,[{x:stop.x,y:stop.y!,z:stop.z},...feet.map(corner=>({x:corner.x,y:corner.y!,z:corner.z}))],[stops.mesh,stops.faces])
        return {key:stop.key,pole:{gap:pole.y===null?null:+(stop.y!-pole.y).toFixed(4),under:pole.under,hits:pole.hits},feet:under.map((hit,index)=>({gap:hit.y===null?null:+(feet[index].bottom!-hit.y).toFixed(4),ground:hit.y===null?null:+(feet[index].y!-hit.y).toFixed(4),under:hit.under,hits:hit.hits}))}
      })
    }
  }
  // IDOK-959: buses only see `near`; the vehicle the player sits in is no street actor, so they drove into it and shoved it along.
  const playerSolid:Solid={x:0,y:0,z:0,yaw:0,halfWidth:.8,halfLength:1.8,height:1.5,speed:0,self:true}
  const nearPlayerVehicle=(x:number,z:number,visit:(solid:Solid)=>void)=>{
    const car=sim?.standingVehicle
    if(!car||Math.abs(car.x-x)>=14||Math.abs(car.z-z)>=14)return
    playerSolid.x=car.x;playerSolid.y=car.y;playerSolid.z=car.z;playerSolid.yaw=car.yaw??0
    playerSolid.halfWidth=car.halfWidth??.8;playerSolid.halfLength=car.halfLength??1.8
    visit(playerSolid)
  }
  const near=(x:number,z:number,visit:(solid:Solid)=>void)=>{sim?.nearSolids(x,z,visit);nearPlayerVehicle(x,z,visit);getActiveDutyTraffic()?.nearSolids(x,z,visit);staticSolids(x,z,visit);heads?.near(x,z,visit);posts?.near(x,z,visit);stops?.near(x,z,visit)}
  const nearPeds=(x:number,z:number,visit:(solid:Solid)=>void)=>{sim?.nearPedestrians(x,z,visit);getActiveDutyTraffic()?.nearPedestrians?.(x,z,visit)}
  const nearKnockable=(x:number,z:number,visit:(solid:Solid)=>void)=>{sim?.nearSolids(x,z,visit)}
  const probeIds=new WeakMap<object,number>();let nextProbeId=0
  batch.setColorAt(0,new THREE.Color(0xffffff))
  await warm?.(batch)
  const people=crowd(scene,camera,sampleGround,warm,()=>appearanceRandom());mesh.userData.crowd=people
  const riders=riderPool(scene,camera,sampleGround,()=>appearanceRandom());mesh.userData.riders=riders
  let walking=new Set<object>(),ridden=new Set<object>()
  const riddenSlots=new Map<object,{slot:number,variant:Variant,pitch:number,roll:number}>()
  const thrown=new Map<Actor,{slot:number,variant:Variant}>()
  const knockEuler=new THREE.Euler(0,0,0,'YXZ')
  // A thrown two-wheeler turns about its middle, not about the ground under its wheels.
  const showThrown=(_dt:number)=>{
    for(const [actor,{slot,variant}] of thrown){
      const knock=actor.knock
      if(!knock){thrown.delete(actor);continue}
      const {bike}=knock
      knockEuler.set(bike.pitch,bike.yaw,bike.roll,'YXZ');point.set(0,-BIKE_PIVOT,0).applyEuler(knockEuler)
      show(slot,variant,bike.x+point.x,bike.y+point.y,bike.z+point.z,bike.yaw,actor.scale,false,bike.pitch,bike.roll)
    }
  }
  const syncRiddenVehicle=(actor:object,x:number,y:number,z:number,yaw:number,scale:number)=>{
    const item=riddenSlots.get(actor);if(!item||thrown.has(actor as Actor))return
    show(item.slot,item.variant,x,y,z,yaw,scale,false,item.pitch,item.roll,'scooter')
  }
  function advance(center:THREE.Vector3,vehicle?:Blocker){
    if(!sim)return
    if(!stepped){
      camera.updateMatrixWorld()
      frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
      if(cityFlowEnabled)sim.setCityClock(env.hour,env.weather)
      sim.setExternalExclusion(getDutyTrafficExclusionZone())
      sim.setPedestrianExclusions(getCrowdThinningZones(scene))
    }
    const start=verify?performance.now():0
    sim.step(trafficStep,center,warming?undefined:vehicle,warming?undefined:visible,profile)
    if(verify)mesh.userData.stepMs[sampleIndex++%256]=performance.now()-start
    stepped++
  }
  // IDOK-936 replay: hold the sim still while a replay restores its start state and reloads the cell.
  let replayHeld=false,loadGeneration=0,templatesReady=true
  /** Makes `next` the running sim (it takes over the actors of the one before) and records the load for ?verify. */
  function adopt(next:Traffic,loaded:LoadedGraph,heights?:LaneHeightIndex){
    if(verify){mesh.userData.loads.push(loaded.sample);if(mesh.userData.loads.length>64)mesh.userData.loads.shift()}
    next.sampleGround=vehicleGround
    next.surfaceAt=surfaceAt
    if(sim)next.inherit(sim);sim=next;laneHeights=heights??createLaneHeightIndex(loaded.graph);heads?.setApproaches(loaded.approaches)
  }
  type CellSwitch={target:string,generation:number,spent:number,swapped:boolean,steps:Generator<unknown,void>}
  /** The cell change being built, a slice at a time; `continueSwitch` gives it `SWITCH_SLICE_MS` a frame. */
  let switching:CellSwitch|undefined
  /**
   * What the synchronous path above does, in slices: build the sim (`Traffic.sliced`), swap it in, then lay out the
   * manhole covers and swap those in. A `yield true` ends the frame's slices, so a swap starts a frame of its own.
   * `before` is a switch whose sim is in but whose covers are not: it finishes first.
   */
  function cellSwitch(target:string,generation:number,loaded:LoadedGraph,options:CityFlowOptions,before?:CellSwitch):CellSwitch{
    const job:CellSwitch={target,generation,spent:0,swapped:false,steps:steps()}
    function* steps():Generator<unknown,void>{
      if(before?.swapped&&before.generation===generation){yield* before.steps;job.spent=0}
      const next=yield* Traffic.sliced(loaded.graph,loaded.random,actorCap,rules,surfaceAt,options)
      const heights=yield* laneHeightIndexSteps(loaded.graph)
      yield true
      loaded.sample.parseAndIndexMs+=job.spent
      adopt(next,loaded,heights)
      job.swapped=true
      if(!covers)return
      yield true
      // A failure here must not take the street traffic with it.
      try{
        const swap=yield* covers.prepareGraph(target,loaded.graph)
        yield true
        swap()
      }catch(error){console.warn('Manhole covers unavailable',error)}
    }
    return job
  }
  function continueSwitch(job:CellSwitch){
    if(job.generation!==loadGeneration||!job.swapped&&key!==job.target){switching=undefined;return}
    const until=performance.now()+SWITCH_SLICE_MS
    try{
      for(;;){
        const started=performance.now()
        const next=job.steps.next()
        const now=performance.now()
        job.spent+=now-started
        if(next.done){switching=undefined;return}
        if(next.value===true||now>=until)return
      }
    }catch(error){switching=undefined;console.warn('Traffic cell unavailable',error)}
  }
  function fixedUpdate(vehicle?:Blocker,player?:THREE.Vector3){
    if(!sim||replayHeld||warming||awaitingRoute||(verify&&mesh.userData.staticOnly))return
    const center=player??camera.position
    if(key!==`${Math.floor(center.x/512)}_${Math.floor(center.z/512)}`)return
    if(cadence.advance())advance(center,vehicle)
  }
  function presentNpcs(dt:number){
    const lag=npcLag
    if(lag===undefined)return
    npcLag=undefined
    people.animate(dt,lag);showThrown(dt);riders.animate(dt,lag,syncRiddenVehicle)
    if(verify&&mesh.userData.cityFlow)Object.assign(mesh.userData.cityFlow,{crowdCount:people.count,crowdVisible:people.visibleCount,crowdPooled:people.pooledCount})
  }
  // Include the render-only frames between simulation steps. Parked cars and hidden slots never emit.
  function syncLights(source?:Traffic,lag=0){
    lights.begin((source?.time??0)+lag)
    if(source){
      const actors=source.actors
      for(let i=0;i<actors.length;i++){
        const actor=actors[i]
        if(!slotShown[i]||actor.kind!=='car'||actor.knock)continue
        if(!actor.brake&&(!actor.indicator||actor.indicator==='none'))continue
        batch.getMatrixAt(i,lightPose)
        lights.add(actor,slotGeometry[i],lightPose)
      }
    }
    lights.end()
  }
  function update(dt:number,alpha:number,player?:THREE.Vector3,vehicle?:Blocker,enabled=true){
    npcLag=undefined
    const dutyActive=Boolean(getActiveDutyTraffic())
    useKnockableRiders(enabled&&sim?nearKnockable:undefined)
    if(enabled){useTrafficSolids(near);useTrafficPedestrians(nearPeds)}
    else if(!dutyActive){useTrafficSolids(undefined);useTrafficPedestrians(undefined)}
    if(!enabled){syncLights();effects.clear();pools.clear();people.clear();riders.clear();walking.clear();ridden.clear();riddenSlots.clear();thrown.clear();mesh.count=0;hide(0,SLOTS);parkKey='';parkCount=0;parked.clear();curbside.clear();heads?.hide();bays?.hide();covers?.hide();posts?.hide();stops?.hide();return}
    updateParking(camera.position.x,camera.position.z)
    parked.update(dt,player??camera.position)
    parkLodAt-=dt;if(parkLodAt<=0){parkLodAt=.5;parked.refreshLod()}
    bays?.update(dt,player??camera.position)
    // A failure in the street furniture must not skip the traffic below; one warning each, not one a frame.
    try{covers?.update(dt,player??camera.position)}catch(error){if(!coversFailed){coversFailed=true;console.warn('Manhole covers unavailable',error)}}
    try{if(posts&&heads){posts.sync(heads);posts.update(dt,player??camera.position)}}catch(error){if(!postsFailed){postsFailed=true;console.warn('Bollards unavailable',error)}}
    try{stops?.update(dt,player??camera.position)}catch(error){if(!stopsFailed){stopsFailed=true;console.warn('Bus stops unavailable',error)}}
    if(verify&&mesh.userData.staticOnly){syncLights();hide(0,STATIC);mesh.count=0;mesh.userData.allMotors=[];heads?.update(dt,player??camera.position);return}
    const liveCenter=player??camera.position
    const center=warming ? warmCenter.copy(liveCenter).multiplyScalar(100).round().multiplyScalar(.01) : liveCenter
    const target=`${Math.floor(center.x/512)}_${Math.floor(center.z/512)}`
    if(target!==key){
      key=target
      // A build not yet swapped in is for a cell left behind; one already swapped in still finishes its manhole covers.
      if(switching&&!switching.swapped)switching=undefined
      const generation=loadGeneration
      const options=cityFlowEnabled?{...flowOptions,initialHour:env.hour,initialWeather:env.weather}:flowOptions
      if(cells.has(key))void fetchGraph(key).then(loaded=>{
        if(key!==target||generation!==loadGeneration)return
        // A sim is running: build the new one a slice a frame (`continueSwitch`) while that one drives on. A replay keeps
        // the synchronous build, so the swap waits on nothing but the download (docs/replay.md).
        if(sim&&inputTape.mode!=='replay'){switching=cellSwitch(target,generation,loaded,options,switching);return}
        const started=performance.now()
        const next=new Traffic(loaded.graph,loaded.random,actorCap,rules,surfaceAt,options)
        loaded.sample.parseAndIndexMs+=performance.now()-started
        adopt(next,loaded)
        // A failure here must not take the street traffic with it.
        try{covers?.setGraph(target,loaded.graph)}catch(error){console.warn('Manhole covers unavailable',error)}
      }).catch(error=>console.warn('Traffic cell unavailable',error))
      else {sim=undefined;laneHeights=undefined;heads?.setApproaches([]);people.clear();riders.clear();walking.clear();ridden.clear();riddenSlots.clear();thrown.clear();mesh.count=0;hide(0,STATIC)}
    }
    if(switching)continueSwitch(switching)
    if(!sim){effects.clear();pools.clear();syncLights();heads?.update(dt,center);return}
    // Replay start-up: the fresh sim stays untouched (presentation writes back into actors) until release.
    if(replayHeld)return
    // Cold-start frames must not allocate a varying set of actor meshes before the seeded reset.
    if (awaitingRoute) return
    if (warming && sim.time >= 3) { mesh.userData.routeReady = true; return }
    if(warming)for(let tick=0;tick<5;tick++)advance(center)
    const accumulator=warming?0:cadence.lag(alpha)
    npcLag=accumulator
    const elapsed=stepped*trafficStep+accumulator
    const advanced=stepped>0;stepped=0
    // Lights follow the one city clock: this sim's signal time is `citySignalClock.now` minus the unstepped remainder.
    signalDriver.advance(Math.min(dt,.2));sim.signalShift=mesh.userData.prepareRoute ? 0 : citySignalClock.now-accumulator-sim.time
    heads?.update(dt,center)
    pools.update(sim.actors,camera.position,Math.min(.05,Math.max(0,accumulator)),i=>Number.isFinite(slotAlignedY[i])?slotAlignedY[i]:undefined)
    if(!advanced){
      const lag=Math.min(.05,Math.max(0,accumulator))
      if(lag>1e-4){
        const actors=sim.actors
        for(let index=0;index<actors.length;index++){
          const actor=actors[index]
          if(actor.kind==='person'||actor.speed<=.05||actor.knock||walking.has(actor)||ridden.has(actor))continue
          // The far vehicle LOD keeps its 20 Hz simulation pose in busy scenes.
          if(actors.length>=8 && (actor.x-camera.position.x)**2+(actor.z-camera.position.z)**2>FAR)continue
          const entry=variants.get(actor);if(!entry)continue
          const ex=actor.x+Math.sin(actor.yaw)*actor.speed*lag
          const ez=actor.z+Math.cos(actor.yaw)*actor.speed*lag
          const ey=Number.isFinite(slotAlignedY[index])?slotAlignedY[index]:actor.y
          const ep=Number.isFinite(slotAlignedY[index])?slotAlignedPitch[index]:(actor.pitch??0)
          const er=Number.isFinite(slotAlignedY[index])?slotAlignedRoll[index]:(actor.roll??0)
          show(index,entry.full,ex,ey,ez,actor.yaw,actor.scale,false,ep,er,undefined,true)
        }
      }
      syncLights(sim,accumulator)
      return
    }
    mesh.count=sim.actors.length
    walking=people.select(sim.actors)
    ridden=riders.select(sim.actors)
    riddenSlots.clear();thrown.clear()
    wheelBudget.triangles=BUCKET_PER_CALL;wheelBudget.writes=BUCKET_WRITES_PER_CALL;stagger.next(elapsed-accumulator)
    if(verify){
      const slot=alignIndex++%256
      ;(mesh.userData.alignMs??=[])[slot]=alignSpent;(mesh.userData.drawnReads??=[])[slot]=drawnCalls;(mesh.userData.reusedFixes??=[])[slot]=reused
      alignSpent=0;drawnCalls=0;reused=0
    }
    let motors=0,pedestrians=0,queued=0,redStops=0
    if(verify){mesh.userData.simTime=sim.time;mesh.userData.motorIds.length=0;mesh.userData.approaches=[];mesh.userData.allMotors=[];mesh.userData.motorLanes=[];mesh.userData.pedestriansDetail=[]}
    let totalNpc=0,compliantNpc=0,totalScooters=0,violatorScooters=0,noHelmetScooters=0,multiViolScooters=0,helmetVisualMismatch=0
    sim.actors.forEach((actor,index)=>{
      if(verify){
        totalNpc++
        if(actor.laneCompliant!==false)compliantNpc++
      }
      if(verify&&actor.kind==='person'){
        const s=sim!.sideClearances(actor.x,actor.z,actor.track.dx,actor.track.dz)
        mesh.userData.pedestriansDetail.push({
          street:actor.track.street,cls:actor.track.cls,x:actor.x,y:actor.y,z:actor.z,speed:actor.speed,dodge:actor.dodge,
          laneCompliant:actor.laneCompliant!==false,encroachmentKind:actor.encroachmentKind??'none',
          waitingForSignal:Boolean(actor.waitingForSignal),onCrossing:Boolean(actor.track.painted),
          hitsMotor:sim!.hitsMotorLane(actor.x,actor.z,.35),
          hitsActiveMotor:sim!.hitsActiveMotorLane(actor.x,actor.z,.35),betweenMotors:s.betweenMotors,
          surface:surfaceAt?.(actor.x,actor.z)??null,
        })
      }
      if(verify&&actor.kind!=='person'){
        if(!probeIds.has(actor))probeIds.set(actor,++nextProbeId)
        mesh.userData.motorLanes.push({id:probeIds.get(actor),kind:actor.kind,street:actor.track.street,lane:actor.track.id,x:actor.x,z:actor.z,speed:actor.speed,leaving:actor.leaving,laneCompliant:actor.laneCompliant!==false,encroachmentKind:actor.encroachmentKind??'none'})
      }
      if(verify&&actor.kind==='person'&&visible(actor)&&actor.scale>=.99)pedestrians++
      if(verify&&actor.kind!=='person'&&actor.scale>=.99)mesh.userData.allMotors.push(index)
      if(verify&&actor.kind!=='person'&&visible(actor)&&actor.scale>=.99){
        motors++;mesh.userData.motorIds.push(index)
        mesh.userData.approaches.push({index,x:actor.x,z:actor.z,yaw:actor.yaw,speed:actor.speed,
          gap:actor.track.length-actor.dist,green:sim!.green(actor.track)})
        if(actor.speed<.1){queued++;if(actor.track.length-actor.dist<5&&!sim!.green(actor.track))redStops++}
      }
      let entry=variants.get(actor)
      const spec=actor.kind==='scooter'?resolveTwoWheelSpec(actor):undefined
      if(!entry||(spec&&(entry.subtype!==spec.subtype||entry.violation!==spec.violation||entry.violationMask!==spec.violationMask||entry.noHelmet!==spec.noHelmet))){
        // IDOK-1164: rt cars carry a fixed draw so every client paints the same car the same way.
        const u=entry?.u??actor.variantSeed?.[0]??variantRandom(),v=entry?.v??actor.variantSeed?.[1]??variantRandom()
        if(spec){
          const pair=models.twoWheelVariant(spec.subtype,spec.violation,u,v,spec.noHelmet,spec.violations)
          entry={full:pair.full,bare:pair.bare,subtype:spec.subtype,violation:spec.violation,violationMask:spec.violationMask,noHelmet:spec.noHelmet,u,v}
        }else{
          entry={full:models.variant(actor.kind,u,v),u,v}
        }
        variants.set(actor,entry)
        const geometry=models.geometries[entry.full.geometry];if(!geometry.boundingBox)geometry.computeBoundingBox()
        const {min,max}=geometry.boundingBox!;actor.halfWidth=Math.max(-min.x,max.x);actor.halfLength=Math.max(-min.z,max.z);actor.height=max.y
      }
      if(verify&&spec){
        totalScooters++
        if(spec.violations.length>0){
          violatorScooters++
          if(spec.noHelmet)noHelmetScooters++
          if(spec.violations.length>=2)multiViolScooters++
        }
        const geomHasHelmet=Boolean(models.geometries[entry.full.geometry]?.userData?.hasHelmet)
        if(geomHasHelmet===spec.noHelmet)helmetVisualMismatch++
      }
      if(walking.has(actor)){hide(index,index+1);return}
      const isRidden=ridden.has(actor)&&!!entry.bare
      const activeVariant=isRidden?entry.bare!:entry.full
      if(isRidden)riddenSlots.set(actor,{slot:index,variant:activeVariant,pitch:actor.pitch??0,roll:actor.roll??0})
      if(actor.knock){thrown.set(actor,{slot:index,variant:activeVariant});return}
      const stepLag=(actor.kind!=='person'&&!isRidden&&actor.speed>.05)?Math.min(.05,Math.max(0,accumulator)):0
      const sx=stepLag?actor.x+Math.sin(actor.yaw)*actor.speed*stepLag:actor.x
      const sz=stepLag?actor.z+Math.cos(actor.yaw)*actor.speed*stepLag:actor.z
      show(index,activeVariant,sx,actor.y,sz,actor.yaw,actor.scale,actor.kind==='person'&&actor.down>0,actor.pitch,actor.roll,actor.kind==='person'?undefined:actor.kind,false,actor.lean??0,!!(actor.track?.floor||actor.track?.layerUnsure),actor,actor.track,actor.kind!=='person'&&unseenAt(sx,actor.y,sz,liveCenter))
    })
    syncLights(sim,accumulator)
    effects.tick(sim.actors,sim.time,elapsed,player,!!vehicle,actor=>variants.get(actor)?.full.geometry??0)
    hide(sim.actors.length,STATIC)
    if(verify){
      Object.assign(mesh.userData,{
        motors,pedestrians,queued,redStops,
        cityFlow:{
          ...sim.getCityFlowDiagnostics(),
        },
        ruleStats:{
          totalNpc,compliantNpc,
          laneComplianceRate:totalNpc?+(compliantNpc/totalNpc).toFixed(4):1,
          totalScooters,violatorScooters,
          nonmotorViolationRate:totalScooters?+(violatorScooters/totalScooters).toFixed(4):0,
          noHelmetScooters,
          noHelmetGivenViolatorRate:violatorScooters?+(noHelmetScooters/violatorScooters).toFixed(4):0,
          multiViolScooters,
          helmetVisualMismatch,
        },
      })
    }
  }
  /** IDOK-1076: what the arrival film needs to know before it cuts to a street (sim cell, actors, warmed). */
  const stats=(sample=0)=>({cell:key,actors:sim?.actors.length??0,people:people.count,ready:!!sim&&!awaitingRoute&&!warming,
    walkers:sample&&sim?sim.actors.filter(actor=>actor.kind==='person').slice(0,sample).map(actor=>[Math.round(actor.x),Math.round(actor.z)]):undefined})
  /** IDOK-936 (docs/replay.md): reset traffic to a replay anchor and report a hash of the simulation for end-state checks. */
  const replay={
    /** Signal-clock time to store in a replay anchor. */
    signalNow:()=>citySignalClock.now,
    /** Drop the current cell and hold the sim; the next `update` reloads it from the (restored) seeded streams. */
    reset(){
      // Pedestrian and rider templates load asynchronously and their presentation writes back into actors, so load
      // them before release (the perf route does the same in prepareRoute).
      templatesReady=false
      void Promise.all([people.prepareTemplates(),riders.prepareTemplates()]).then(()=>{templatesReady=true},()=>{templatesReady=true})
      replayHeld=true;loadGeneration++;switching=undefined;sim=undefined;laneHeights=undefined;key='';people.clear();riders.clear();walking.clear();ridden.clear();riddenSlots.clear();thrown.clear();effects.clear();pools.clear()
      mesh.count=0;hide(0,STATIC);syncLights();cadence.reset();stepped=0;npcLag=undefined
    },
    /** True once the cell graph has loaded after `reset`. */
    get loaded(){return !!sim&&templatesReady},
    /** Start stepping again from the anchor's signal time; the caller restores the seeded streams right after. */
    release(signalNow:number){citySignalClock.reset(signalNow);cadence.reset();stepped=0;replayHeld=false},
    hash(){
      if(!sim)return 'none'
      const values:number[]=[sim.actors.length,sim.time]
      for(const actor of sim.actors)values.push(actor.kind.length,actor.x,actor.y,actor.z)
      return hashNumbers(values)
    },
  }
  const laneHeightAt=(x:number,z:number,ux:number,uz:number,fallbackY?:number)=>laneHeights?.sample(x,z,ux,uz,fallbackY)
  return {fixedUpdate,update,presentNpcs,stats,replay,laneHeightAt}
}
