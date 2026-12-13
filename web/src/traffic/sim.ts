import {SignalPlan,type SignalState} from './signals.ts'
import {bakedStopLines} from './junction-data.ts'
import {CORE_CARS_ENABLED,CoreCars,coreNetworkSteps} from './core-cars.ts'
import type {Network} from '../../../lib/traffic-core/vehicles.mjs'
import {CORE_PEDS_ENABLED,CorePeds} from './core-peds.ts'
import {RtCars} from './rt-cars.ts'
import {RtPeds} from './rt-peds.ts'
import {rtTraffic} from './rt-feed.ts'
import {localSimAllowed} from '../ui/mp-pref.ts'
import type {CornerPose} from './corner-path.ts'
import {type Solid,getActiveBusSolids} from './contact.ts'
import type {Blocker,Frame,Span} from './overtake.ts'
import type {Pose} from './knock.ts'
import {isInShizijieNoPedZone,segmentHitsShizijieNoPedZone} from '../shizijie-zone.ts'
import {QUIET_ZONES,QUIET_ZONE_BUFFER_M,type QuietZonePolygon,normalizeQuietZones} from '../game/quiet-zones.ts'
import {type CityWeather,computeStreetQuota,sampleCityTide,stepSmoothedValue} from './city-flow-profile.ts'
import {simRandom} from '../sim/random.ts'
import {simNowMs} from '../sim/clock.ts'
import {type Actor,type ActorLifecycleCallback,type CityFlowDiagnostics,type CityFlowOptions,type DutyHiddenLifecycleConfig,type DutyOfficerContext,type DutyTrafficConfig,type DutyZoneConfig,FLOW_MOBILE_ACTORS,type Graph,type Lane,MAX_ACTORS,MOBILE_ACTORS,type MotorSeg,type Node,type PlayerHitCallback,type PlayerHornCallback,type Position,type ReceiveTicketOptions,type ReceiveTicketResult,type Signal,type SurfaceLookup,type TicketReceivedCallback,type Track,VISIBLE_SPAWN_MIN,type ViolatorPulledOverCallback,WALK_OFFSET,type WhistleFlagHaltResult} from './sim-types.ts'
import {type ActiveTrafficViolation,type ActorViolationSnapshot,type DutyStoryOverrideConfig,type DutyViolationWeights,type TrafficViolationPolicy,getActorViolations} from './violations.ts'
import {type CornerLegs,DEFAULT_DUTY_CENTER,DEFAULT_DUTY_RADIUS,MOTOR_CLEARANCE,TELEPORT,WALK_MIN_LEN,WARMUP_S,WRONG_WAY_LATERAL_OFFSET,actorOwners,isSafeWalkSurface,pointToSegmentDistSq} from './sim-shared.ts'
import {advanceActor} from './sim-advance-actor.ts'
import {beginPullOver,canSpawnViolator,commandHalt,commandRelease,findActor,getViolatorCooldownRemaining,getViolatorSnapshots,notifyViolatorCited,pullOverViolator,receiveTicket,releaseViolator,syncCitedViolatorCooldown} from './sim-duty.ts'
import {buildPedestrianSignalIndex,compileJunctionRealism,computePedConflictMask,findExitQueueBlocker,getPedestrianSignalPhase,inspectDownstreamCorridor,isActorInJunction,isPointQuiet,pedestrianPhase,selectExitTrack,trackHitsQuietZone} from './sim-junctions.ts'
import {busBlocks,canPass,computeStepYaw,cornerLegsFor,cornerPoseFor,cornerSpeedCap,findStanding,hasParkingHitInRange,obbDepth,openRoad,parkingHits,position,rejoin,steerAround,stepPoseBlocked,watchVehicle} from './sim-lanes.ts'
import {collectCandidates,emitLifecycle,evalHiddenGate,getDutyTracks,isProtectedInView,sites,stepDutySpawns,trySpawnFromPool} from './sim-spawn.ts'
import {buildWalkGraphTracks,computeWalkSafety,extractSafeSegments,hitsActiveMotorLane,hitsMotorLane,isPedestrianExcluded,isWalkGraphPointSafe,linkCorridors,onwardWalk,onwardWalkGraph,registerTrackCells,resolveWalkSurface,roams,shizijieTurnOrReverse,sideClearances,updateTrackGeometry} from './sim-walks.ts'
// Types, violation rules and constants moved out in IDOK-1128; re-exported so every `traffic/sim` import keeps working.
export {CITY_LANE_COMPLIANCE_RATE,CITY_LANE_ENCROACHMENT_RATE,CITY_NONMOTOR_VIOLATION_RATE,FLOW_DESKTOP_ACTORS,FLOW_MOBILE_ACTORS,MAX_ACTORS,MAX_PLAYER_HIT_SPEED_KMH,MOBILE_ACTORS,MULTI_VIOLATION_STACK_PROB,OVERLOAD_NO_HELMET_STACK_PROB,POST_TICKET_SLOW_DURATION_S,POST_TICKET_SLOW_MAX_SPEED_MS,SECONDARY_VIOLATION_STACK_PROB,VIOLATOR_NO_HELMET_CONDITIONAL_RATE,VISIBLE_SPAWN_MIN,WALK_OFFSET,WHISTLE_FLEE_SURRENDER_PROB,hitSeverityToNumber} from './sim-types.ts'
export type {Actor,ActorHandSide,ActorLifecycleCallback,ActorLifecycleEvent,BlinkerMode,CityFlowDiagnostics,CityFlowOptions,DutyBehaviorState,DutyCrossSectionZone,DutyHiddenLifecycleConfig,DutyOfficerContext,DutyTrafficConfig,DutyZoneConfig,Graph,HitSeverity,Lane,Node,PedSignalControl,PlayerHitCallback,PlayerHitEvent,PlayerHornCallback,PlayerHornEvent,Position,ReceiveTicketOptions,ReceiveTicketResult,SurfaceLookup,TicketReceivedCallback,TicketReceivedEvent,Track,ViolatorPulledOverCallback,ViolatorPulledOverEvent,WhistleFlagHaltResult} from './sim-types.ts'
export {ALL_ACTIVE_TRAFFIC_VIOLATIONS,TRAFFIC_VIOLATION_BITS,actorHasAnyViolation,actorHasViolation,decodeViolationMask,encodeViolationMask,getActorViolationMask,getActorViolations,pickPrimaryViolation,pickTwoWheelProfile,sampleNpcLaneCompliance,sortTrafficViolations} from './violations.ts'
export type {ActiveTrafficViolation,ActorViolationSnapshot,DutyStoryOverrideConfig,DutyViolationWeights,LaneComplianceSample,LaneEncroachmentKind,NpcLaneRuleKind,SecondaryTrafficViolation,TrafficViolation,TrafficViolationPolicy,TwoWheelProfile,VehicleSubtype} from './violations.ts'
/** How far the vehicle in front must pull ahead of the stop gap before one standing behind it moves up (m). */
const QUEUE_RESTART_GAP=.35

let latestTrafficRef:WeakRef<Traffic>|undefined

export function getLatestTraffic():Traffic|undefined{
  return latestTrafficRef?.deref()
}

export function stopActor(actor:Actor,durationSec=4,traffic?:Traffic):boolean{
  const owner=traffic??actorOwners.get(actor)
  if(owner)return owner.stopActor(actor,durationSec)
  if(!actor||!Number.isFinite(durationSec)||durationSec<0)return false
  actor.holdUntil=Math.max(actor.holdUntil??0,simNowMs()+durationSec*1000)
  actor.speed=0
  return true
}

// IDOK-1128: `Traffic` keeps its state here; most logic lives in sibling `sim-*.ts` modules as `function name(this:Traffic,…)`
// behind same-named one-line methods. Members those modules use are not `private` for that reason only: they are still
// traffic-owned state (docs/game-loop.md「状态所有权」), other systems go through the public commands.
export class Traffic {
  sampleGround?:(x:number,z:number,reference:number,car:boolean)=>number|undefined
  /** perf: this step's focus (the player). `position()` re-samples the ground every step for actors near it. */
  groundFocus?:Position
  surfaceAt?:SurfaceLookup
  private motorGrid=new Map<number,MotorSeg[]>()
  nearMotors(x:number,z:number){return this.motorGrid.get(Math.floor(x/64)*65536+Math.floor(z/64))??[]}
  hitsMotorLane(x:number,z:number,margin=MOTOR_CLEARANCE){return hitsMotorLane.call(this,x,z,margin)}
  hitsActiveMotorLane(x:number,z:number,margin=.75){return hitsActiveMotorLane.call(this,x,z,margin)}
  isWalkGraphPointSafe(x:number,z:number,ks:readonly number[]|undefined,requireExplicitWalkSurface=false):boolean{return isWalkGraphPointSafe.call(this,x,z,ks,requireExplicitWalkSurface)}
  sideClearances(x:number,z:number,dx:number,dz:number){return sideClearances.call(this,x,z,dx,dz)}
  extractSafeSegments(x1:number,z1:number,x2:number,z2:number,ok:(x:number,z:number)=>boolean):[number,number,number,number][]{return extractSafeSegments.call(this,x1,z1,x2,z2,ok)}
  computeWalkSafety(track:Track){return computeWalkSafety.call(this,track)}
  registerTrackCells(track:Track){return registerTrackCells.call(this,track)}
  updateTrackGeometry(track:Track,x1:number,z1:number,x2:number,z2:number){return updateTrackGeometry.call(this,track,x1,z1,x2,z2)}
  resolveWalkSurface(track:Track):boolean{return resolveWalkSurface.call(this,track)}
  *allTracks(){for(const list of this.exits.values())yield* list}
  actors:Actor[]=[]
  /** IDOK-1162: street cars driven by lib/traffic-core (created on the first street step). */
  coreCars?:CoreCars
  /** Street-car network built ahead by `Traffic.sliced`; the first street step hands it to `CoreCars`. */
  coreNet?:Network
  corePeds?:CorePeds
  /** IDOK-1164: street cars from rt while online (rt-cars.ts). */
  rtCars?:RtCars
  /** Server-hosted walkers and riders: while rt hosts them the sim spawns none of its own (riders: traffic duty aside). */
  rtPeds?:RtPeds
  private coreGraph?:Graph
  time=0
  crossed=0
  stopped=0
  pedCrossed=0
  pedStopped=0
  transitions=0
  onCross?: (track:Lane,time:number)=>void
  onPedCross?: (track:Track,time:number)=>void
  onPlayerHit?: PlayerHitCallback
  onPlayerHorn?: PlayerHornCallback
  onViolatorPulledOver?: ViolatorPulledOverCallback
  onTicketReceived?: TicketReceivedCallback
  onActorSpawn?: ActorLifecycleCallback
  onActorDespawn?: ActorLifecycleCallback
  deferredSpawnCount=0
  deferredDespawnCount=0
  signal=new Map<number,Signal>()
  signalPlan=new SignalPlan()
  /** IDOK-1161: lane id → baked stop line (metres from the lane start), from `graph.junctions`. */
  bakedStops=new Map<number,number>()
  signalPhaseDirs=new Map<number,[number,number][][]>()
  pedSigScratch:SignalState={phase:0,color:'green',remaining:0,cycle:0}
  quietZones:readonly QuietZonePolygon[]=QUIET_ZONES
  quietMinX=Infinity
  quietMaxX=-Infinity
  quietMinZ=Infinity
  quietMaxZ=-Infinity
  /** Seconds added to `time` when reading lights; the host sets it so this sim follows `citySignalClock`. */
  signalShift=0
  junctions=new Set<number>()
  queues=new Map<number,Actor[]>()
  exits=new Map<number,Track[]>()
  entries=new Map<number,Track[]>()
  parked=new WeakMap<Track,{revision:number,hits:{solid:Solid,dist:number}[]}>()
  clearance=new WeakMap<Track,{revision:number,hits:{solid:Solid,dist:number}[]}>()
  parkingHits(track:Track,swept=true){return parkingHits.call(this,track,swept)}
  hasParkingHitInRange(track:Track,minDist:number,maxDist:number){return hasParkingHitInRange.call(this,track,minDist,maxDist)}
  adjacent(track:Track){return (this.exits.get(track.from)??[]).filter(next=>next!==track&&!next.walk&&!next.inQuietZone&&next.kind===track.kind&&next.to===track.to&&next.street===track.street&&Math.abs(next.offset-track.offset)<=(next.width??3)/2+(track.width??3)/2+.1&&!this.parkingHits(next).length)}
  usable(track:Track){return track.walk?this.resolveWalkSurface(track):!track.inQuietZone&&(!this.parkingHits(track).length||!!this.adjacent(track).length)}
  cells=new Map<string,Track[]>()
  obstacles=new Map<number,(Position|Actor)[]>()
  private obstaclePool:(Position|Actor)[][]=[]
  private activeObstacleBins:(Position|Actor)[][]=[]
  private liveActors=new Set<Actor>()
  occupiedJunctions=new Map<number,Actor>()
  private spawnCounts=new Map<string,number>()
  private waitVisited=new Set<Actor>()
  private waitChain=new Set<Actor>()
  private starvedActors:Actor[]=[]
  exitChoices:Track[]=[]
  exitStraight:Track[]=[]
  stepCamera:Position={x:0,y:0,z:0}
  stepVisible?:(point:Position)=>boolean
  stepWarm=false
  stepDutyOnly=false
  private readonly checkHiddenSpawn=(point:Position)=>{
    if(this.stepWarm||!this.stepVisible)return true
    const radial=(point.x-this.stepCamera.x)**2+(point.z-this.stepCamera.z)**2
    return radial>VISIBLE_SPAWN_MIN**2||radial>15**2&&!this.stepVisible(point)
  }
  readonly checkDutyHidden=(point:Position)=>{
    if(this.stepWarm||!this.stepVisible)return true
    const radial=(point.x-this.stepCamera.x)**2+(point.z-this.stepCamera.z)**2
    if(this.stepDutyOnly)return radial>22**2&&(!this.stepVisible(point)||radial>55**2)
    return radial>VISIBLE_SPAWN_MIN**2||(radial>18**2&&!this.stepVisible(point))
  }
  insertObstacle(item:Position|Actor){
    const key=Math.floor(item.x/16)*65536+Math.floor(item.z/16)
    let bin=this.obstacles.get(key)
    if(!bin){
      bin=this.obstaclePool.pop()??[]
      this.obstacles.set(key,bin)
      this.activeObstacleBins.push(bin)
    }
    bin.push(item)
  }
  stepBuses:Solid[]=[]
  stepFrame:Frame={x:0,z:0,dx:0,dz:1,reverse:false}
  staticProbePt={x:0,y:0,z:0}
  private cachedTideHour=NaN
  private cachedTideWeather:CityWeather='clear'
  private cachedTide={motorFactor:1,pedFactor:1,scooterShare:0.42,pedSpeedFactor:1}
  candidateScratch:{track:Track,min:number,max:number,end:number}[]=[]
  candidateResult={candidates:[] as {track:Track,min:number,max:number,end:number}[],availableLength:0}
  private nextSpawnTopupAt=0
  private cachedStreetQuotaKey=''
  private cachedOrderedStreets:{street:string,group:unknown,motorDesired:number,pedDesired:number,priority:number}[]=[]
  private cachedTargetByKey=new Map<string,number>()
  guardBlocker:Actor|undefined
  poseScratch={y:0,pitch:0,roll:0}
  cornerScratch:CornerPose={x:0,z:0,yaw:0,kappa:0}
  cornerProbe:CornerPose={x:0,z:0,yaw:0,kappa:0}
  /** IDOK-731: legs of each rounded corner, per lane pair and vehicle class, once checked against the drawn road. */
  cornerLegs=new WeakMap<Track,Map<Track,{car?:CornerLegs,scooter?:CornerLegs}>>()
  cornerLegsFor(a:Track,b:Track,kind:'car'|'scooter'):CornerLegs{return cornerLegsFor.call(this,a,b,kind)}
  cornerPoseFor(kind:Actor['kind'],track:Track,dist:number,extra:number,prev:Track|undefined,next:Track|undefined,out:CornerPose){return cornerPoseFor.call(this,kind,track,dist,extra,prev,next,out)}
  cornerPrev(actor:Actor,track:Track){return actor.cornerInto===track?actor.cornerFrom:undefined}
  cornerNext(actor:Actor,track:Track){return actor.plannedExitFrom===track.id?actor.plannedExit:undefined}
  cornerSpeedCap(actor:Actor,track:Track){return cornerSpeedCap.call(this,actor,track)}
  nearSolids=(x:number,z:number,visit:(actor:Actor)=>void)=>{
    const col=Math.floor(x/16),row=Math.floor(z/16)
    for(let east=col-1;east<=col+1;east++)for(let south=row-1;south<=row+1;south++){
      const bin=this.obstacles.get(east*65536+south)
      if(!bin)continue
      for(let i=0;i<bin.length;i++){
        const item=bin[i]
        if('kind' in item&&item.kind!=='person'&&!item.knock&&Math.abs(item.x-x)<14&&Math.abs(item.z-z)<14)visit(item)
      }
    }
  }
  nearPedestrians=(x:number,z:number,visit:(solid:Solid)=>void)=>{
    const col=Math.floor(x/16),row=Math.floor(z/16)
    for(let east=col-1;east<=col+1;east++)for(let south=row-1;south<=row+1;south++){
      const bin=this.obstacles.get(east*65536+south)
      if(!bin)continue
      for(let i=0;i<bin.length;i++){
        const item=bin[i]
        if('kind' in item&&item.kind==='person'&&!item.leaving&&Math.abs(item.x-x)<14&&Math.abs(item.z-z)<14){
          item.onCrosswalk=Boolean(item.track.painted)
          visit(item)
        }
      }
    }
  }
  standing?:Blocker
  /** IDOK-959: the player's vehicle once it has stood still, for buses to steer round or wait for. */
  get standingVehicle(){return this.standing}
  standingSince=Infinity
  lastVehicle={x:NaN,z:NaN}
  private watchVehicle(vehicle:Blocker|undefined,dt:number){return watchVehicle.call(this,vehicle,dt)}
  laneSide(actor:Actor){return actor.track.offset+actor.dodge+(actor.encroachOffset??0)+(actor.wrongWay?WRONG_WAY_LATERAL_OFFSET:0)}
  openRoad(track:Track,x:number,z:number){return openRoad.call(this,track,x,z)}
  busBlocks(bus:Solid,actor:Actor,frame:Frame){return busBlocks.call(this,bus,actor,frame)}
  findStanding(actor:Actor,frame:Frame):{blocker:Blocker,span:Span}|undefined{return findStanding.call(this,actor,frame)}
  steerAround(actor:Actor,frame:Frame):Span|undefined{return steerAround.call(this,actor,frame)}
  canPass(actor:Actor,frame:Frame,blocker:Blocker,span:Span,shift:number){return canPass.call(this,actor,frame,blocker,span,shift)}
  rejoin(actor:Actor):Pose{return rejoin.call(this,actor)}
  random:()=>number
  private checkWaitsAt=0
  private warmUntil=-1
  private hasLastCamera=false
  private lastCamera:Position={x:0,y:0,z:0}
  streets=new Map<string,{walk:Track[],motor:Track[],virtualNonmotor:Track[],primaryCls?:string,motorLen:number,walkLen:number,sumX:number,sumZ:number,sampleCount:number,isWalkGraphOnly?:boolean}>()
  nearbyRealNonmotor:Track[]=[]
  cellKey=''
  cityFlowEnabled=false
  private walkGraphEnabled=false
  private cityHour=10
  private cityWeather:CityWeather='clear'
  private cityClockInitialized=false
  private smoothedMotorTide=1
  private smoothedPedTide=1
  private smoothedScooterShare=.36
  smoothedPedSpeedFactor=1
  private clockJumpBoostUntil=-1
  private nextSoftRetireAt=0
  private softRetiredCount=0
  walkGraphAccepted=0
  walkGraphRejected=0
  walkGraphPending=0
  walkGraphResolveBudget=12
  inStep=false
  dutyConfig:DutyTrafficConfig={active:false}
  dutyTracksCache=new Map<string,{nonmotor:Track[],motor:Track[]}>()
  lastDutyCx=NaN
  lastDutyCz=NaN
  lastDutyR=NaN
  lastDutyTracks?:{nonmotor:Track[],motor:Track[]}
  defaultDutyZone:DutyZoneConfig={center:DEFAULT_DUTY_CENTER,radius:DEFAULT_DUTY_RADIUS}
  defaultDutyZones:DutyZoneConfig[]=[]
  dutyOfficer?:DutyOfficerContext
  private hasPrevOfficerPos=false
  private prevOfficerPos:Position={x:0,y:0,z:0}
  officerSpeed=0
  externalExclusion?:{center:{x:number,z:number},radius:number}
  pedestrianExclusions:readonly {x:number,z:number,innerRadius:number,outerRadius?:number,maxInOuter?:number}[]=[]
  lastHitAt=-Infinity
  lastViolatorCitedAt=-Infinity
  countedCitedActors=new WeakSet<Actor>()
  rulePolicy:TrafficViolationPolicy={}
  setRulePolicy(policy:Partial<TrafficViolationPolicy>|null|undefined){
    this.rulePolicy=policy?{...this.rulePolicy,...policy}:{}
  }
  getRulePolicy():Readonly<TrafficViolationPolicy>{return this.rulePolicy}
  setStoryOverride(override:DutyStoryOverrideConfig|null|undefined){
    this.dutyConfig={...this.dutyConfig,storyOverride:override?{active:true,...override}:null}
  }
  clearStoryOverride(){
    this.dutyConfig={...this.dutyConfig,storyOverride:null}
  }
  getStoryOverride():Readonly<DutyStoryOverrideConfig>|null{
    const ov=this.dutyConfig.storyOverride
    return ov&&ov.active!==false?ov:null
  }
  getActorViolations(actorOrId:string|number|Actor|null|undefined):ActiveTrafficViolation[]{
    const actor=this.findActor(actorOrId)
    return getActorViolations(actor)
  }
  getViolatorSnapshots(opts?:{includeCited?:boolean}):ActorViolationSnapshot[]{return getViolatorSnapshots.call(this,opts)}
  setDutyConfig(config:Partial<DutyTrafficConfig>){
    const prevDutyOnly=Boolean(this.dutyConfig.dutyOnly)
    this.dutyConfig={...this.dutyConfig,...config}
    if(Boolean(this.dutyConfig.dutyOnly)!==prevDutyOnly){
      this.dutyTracksCache.clear()
      this.lastDutyTracks=undefined
    }
  }
  getDutyConfig():Readonly<DutyTrafficConfig>{return this.dutyConfig}
  setDutyOfficer(ctx:DutyOfficerContext|null|undefined){
    this.dutyOfficer=ctx??undefined
    if(!ctx||!ctx.active){this.hasPrevOfficerPos=false;this.officerSpeed=0}
  }
  getDutyOfficer():Readonly<DutyOfficerContext>|undefined{return this.dutyOfficer}
  notifyViolatorCited(actor?:Actor){return notifyViolatorCited.call(this,actor)}
  syncCitedViolatorCooldown(){return syncCitedViolatorCooldown.call(this)}
  getViolatorCooldownRemaining():number{return getViolatorCooldownRemaining.call(this)}
  canSpawnViolator():boolean{return canSpawnViolator.call(this)}
  setCityClock(hour:number,weather:CityWeather='clear'):void{
    const normHour=Number.isFinite(hour)?((hour%24)+24)%24:10
    const prevHour=this.cityHour
    this.cityHour=normHour
    this.cityWeather=weather
    const target=sampleCityTide(normHour,weather,'commercial')
    if(!this.cityClockInitialized){
      this.cityClockInitialized=true
      this.smoothedMotorTide=target.motorFactor
      this.smoothedPedTide=target.pedFactor
      this.smoothedScooterShare=target.scooterShare
      this.smoothedPedSpeedFactor=target.pedSpeedFactor
      return
    }
    const delta=Math.min(Math.abs(normHour-prevHour),24-Math.abs(normHour-prevHour))
    if(delta>1.0){
      // User switched time-of-day mood manually (晨/午/昏/夜); respond briskly while still avoiding harsh pops.
      this.clockJumpBoostUntil=this.time+6
    }
  }
  getCityFlowDiagnostics():CityFlowDiagnostics{
    return {
      enabled:this.cityFlowEnabled,
      walkGraphEnabled:this.walkGraphEnabled,
      hour:this.cityHour,
      weather:this.cityWeather,
      motorTide:+this.smoothedMotorTide.toFixed(3),
      pedTide:+this.smoothedPedTide.toFixed(3),
      scooterShare:+this.smoothedScooterShare.toFixed(3),
      pedSpeedFactor:+this.smoothedPedSpeedFactor.toFixed(3),
      actorLimit:this.actorLimit,
      walkGraphAccepted:this.walkGraphAccepted,
      walkGraphRejected:this.walkGraphRejected,
      walkGraphPending:this.walkGraphPending,
      softRetiredCount:this.softRetiredCount,
    }
  }
  setExternalExclusion(zone:{center:{x:number,z:number},radius:number}|null|undefined){
    this.externalExclusion=zone??undefined
  }
  setPedestrianExclusions(zones:Iterable<{x:number,z:number,innerRadius:number,outerRadius?:number,maxInOuter?:number}>|null|undefined){
    this.pedestrianExclusions=zones?[...zones]:[]
  }
  isPedestrianExcluded(x:number,z:number,self?:Actor):boolean{return isPedestrianExcluded.call(this,x,z,self)}
  findActor(actorOrId:string|number|Actor|null|undefined):Actor|undefined{return findActor.call(this,actorOrId)}
  beginPullOver(actor:Actor,stopDurationSec:number){return beginPullOver.call(this,actor,stopDurationSec)}
  pullOverViolator(actorOrId:string|number|Actor,stopDurationSec=45):boolean{return pullOverViolator.call(this,actorOrId,stopDurationSec)}
  releaseViolator(actorOrId:string|number|Actor):boolean{return releaseViolator.call(this,actorOrId)}
  commandRelease(origin:Position,rangeM=10):Actor[]{return commandRelease.call(this,origin,rangeM)}
  receiveTicket(actorOrId:string|number|Actor,opts?:ReceiveTicketOptions):ReceiveTicketResult{return receiveTicket.call(this,actorOrId,opts)}
  commandHalt(
    origin:Position,
    opts?:{kind?:'whistle'|'flag',rangeM?:number,haltProbability?:number,stopDurationSec?:number,pullOver?:boolean,random?:()=>number},
  ):WhistleFlagHaltResult{return commandHalt.call(this,origin,opts)}
  hasSignal(nodeId:number):boolean{return this.signal.has(nodeId)}
  /** Phase a signalised node is serving (see `SignalPlan.state`); `null` when the node has no signal. */
  getSignalState(node:number,time=this.time+this.signalShift,out?:SignalState):SignalState|null{
    return this.signalPlan.state(node,time,out)
  }
  getSignalPhase(laneId:number,toNode:number,time=this.time+this.signalShift):'green'|'red'|'yellow'|null{
    if(!this.signal.has(toNode))return null
    return this.phase({id:laneId,to:toNode},time)
  }
  computePedConflictMask(signalNode:number,dx:number,dz:number):number|null{return computePedConflictMask.call(this,signalNode,dx,dz)}
  getPedestrianSignalPhase(signalNode:number,dx:number,dz:number,time=this.time+this.signalShift):'green'|'red'|'yellow'|null{return getPedestrianSignalPhase.call(this,signalNode,dx,dz,time)}
  pedestrianPhase(track:Track,time=this.time+this.signalShift):'green'|'red'|'yellow'|null{return pedestrianPhase.call(this,track,time)}
  isPointQuiet(x:number,z:number,bufferM=QUIET_ZONE_BUFFER_M):boolean{return isPointQuiet.call(this,x,z,bufferM)}
  private trackHitsQuietZone(track:Track,bufferM=QUIET_ZONE_BUFFER_M):boolean{return trackHitsQuietZone.call(this,track,bufferM)}
  stopActor(actor:Actor,durationSec=4):boolean{
    if(!actor||!Number.isFinite(durationSec)||durationSec<0)return false
    actor.stoppedUntil=this.time+durationSec
    actor.speed=0
    actorOwners.set(actor,this)
    return true
  }
  private sites(camera:Position){return sites.call(this,camera)}
  private rules:{classes:string[],carMin:number,carMax:number,personMin:number,personMax:number}
  actorLimit:number
  /** `slices` (from `Traffic.sliced`) takes the lane/track build instead of running it here. */
  constructor(graph:Graph,random=simRandom.stream('traffic'),actorLimit=MAX_ACTORS,rules={classes:['trunk','primary','secondary'],carMin:1,carMax:2,personMin:3,personMax:6},surfaceAt?:SurfaceLookup,flowOptions?:CityFlowOptions,slices?:{steps?:Generator<void,void>}){
    this.rules=rules
    this.coreGraph=graph
    this.actorLimit=actorLimit
    this.random=random
    this.surfaceAt=surfaceAt
    this.cityFlowEnabled=Boolean(flowOptions?.enabled)
    this.walkGraphEnabled=Boolean(flowOptions?.enabled&&flowOptions?.walkGraph)
    if(this.cityFlowEnabled){
      this.setCityClock(flowOptions?.initialHour??10,flowOptions?.initialWeather??'clear')
    }
    this.quietZones=Array.isArray(graph.quiet)?normalizeQuietZones(graph.quiet):QUIET_ZONES
    for(const zone of this.quietZones){
      const [minX,minZ,maxX,maxZ]=zone.bbox
      if(minX<this.quietMinX)this.quietMinX=minX
      if(maxX>this.quietMaxX)this.quietMaxX=maxX
      if(minZ<this.quietMinZ)this.quietMinZ=minZ
      if(maxZ>this.quietMaxZ)this.quietMaxZ=maxZ
    }
    const steps=this.buildSteps(graph,rules)
    if(slices)slices.steps=steps
    else for(let next=steps.next();!next.done;next=steps.next());
  }
  /**
   * `new Traffic(...)` spread over many calls (docs/traffic-vehicles.md): each `next()` builds a bounded piece (a few
   * lanes, one walk) and the generator returns the sim the constructor builds, plus the street-car network `CoreCars`
   * would build on the first street step. traffic/index.ts runs it inside a per-frame budget when the player enters a cell.
   */
  static *sliced(graph:Graph,random?:()=>number,actorLimit?:number,rules?:{classes:string[],carMin:number,carMax:number,personMin:number,personMax:number},surfaceAt?:SurfaceLookup,flowOptions?:CityFlowOptions):Generator<void,Traffic>{
    const slices:{steps?:Generator<void,void>}={}
    const traffic=new Traffic(graph,random,actorLimit,rules,surfaceAt,flowOptions,slices)
    if(slices.steps)yield* slices.steps
    if(CORE_CARS_ENABLED)traffic.coreNet=yield* coreNetworkSteps(graph)
    return traffic
  }
  /** Lanes, tracks, walk graph and junction tables of `graph`, in the order the constructor always built them. */
  private *buildSteps(graph:Graph,rules:{classes:string[],carMin:number,carMax:number,personMin:number,personMax:number}):Generator<void,void>{
    const nodes=new Map(graph.nodes.map(node=>[node.id,node]))
    let tick=0
    // Index every motor/bus lane in the graph (all road classes) to enforce strict pedestrian carriageway exclusion.
    for(const lane of graph.lanes){
      if(++tick%64===0)yield
      if(lane.kind!=='motor'&&lane.kind!=='bus')continue
      const a=nodes.get(lane.from),b=nodes.get(lane.to)
      if(!a||!b)continue
      const len=Math.hypot(b.x-a.x,b.z-a.z)
      if(len<.5)continue
      const dx=(b.x-a.x)/len,dz=(b.z-a.z)/len,off=lane.offset||0,w=lane.width??3
      const active=lane.kind==='motor'&&rules.classes.includes((lane.cls??'').replace(/_link$/,''))
      const seg:MotorSeg={id:lane.id,cls:lane.cls,street:lane.street,ax:a.x-dz*off,az:a.z+dx*off,bx:b.x-dz*off,bz:b.z+dx*off,dx,dz,len,halfW:w/2,active}
      const x0=Math.floor((Math.min(seg.ax,seg.bx)-16)/64),x1=Math.floor((Math.max(seg.ax,seg.bx)+16)/64)
      const z0=Math.floor((Math.min(seg.az,seg.bz)-16)/64),z1=Math.floor((Math.max(seg.az,seg.bz)+16)/64)
      for(let gx=x0;gx<=x1;gx++)for(let gz=z0;gz<=z1;gz++){
        const k=gx*65536+gz,arr=this.motorGrid.get(k)??[];arr.push(seg);this.motorGrid.set(k,arr)
      }
    }
    const add=(lane:Lane,walk:boolean,virtual=false,sourceLaneId?:number):Track|undefined=>{
      const start=nodes.get(lane.from),end=nodes.get(lane.to)
      if(!start||!end)return undefined
      const length=Math.hypot(end.x-start.x,end.z-start.z)
      if(length<.5)return undefined
      const track:Track={...lane,start,end,length,stopLineDist:length,dx:(end.x-start.x)/length,dz:(end.z-start.z)/length,yaw:Math.atan2(end.x-start.x,end.z-start.z),walk,virtual,sourceLaneId,surfaceState:walk?'pending':'ok'}
      if(walk)this.computeWalkSafety(track)
      else if(this.quietZones.length){
        track.inQuietZone=this.trackHitsQuietZone(track,QUIET_ZONE_BUFFER_M)
        track.nearQuietZone=track.inQuietZone||this.trackHitsQuietZone(track,QUIET_ZONE_BUFFER_M+6)
      }
      const exits=this.exits.get(start.id)??[];exits.push(track);this.exits.set(start.id,exits)
      const entries=this.entries.get(end.id)??[];entries.push(track);this.entries.set(end.id,entries)
      this.registerTrackCells(track)
      return track
    }
    const arms=new Map<number,Set<number>>()
    const realNonmotorCells=new Map<string,Track[]>()
    const rightmostMotor=new Map<string,Lane>()
    let synthNodeId=-1
    for(const lane of graph.lanes){
      yield
      if(lane.kind==='nonmotor'){
        const track=add(lane,false,false)
        if(track){
          const ax=track.start.x-track.dz*track.offset,az=track.start.z+track.dx*track.offset
          const bx=track.end.x-track.dz*track.offset,bz=track.end.z+track.dx*track.offset
          for(let c=Math.floor(Math.min(ax,bx)/64);c<=Math.floor(Math.max(ax,bx)/64);c++)
            for(let r=Math.floor(Math.min(az,bz)/64);r<=Math.floor(Math.max(az,bz)/64);r++){
              const k=`${c},${r}`,bucket=realNonmotorCells.get(k)??[];bucket.push(track);realNonmotorCells.set(k,bucket)
            }
        }
        continue
      }
      if(!rules.classes.includes((lane.cls??'').replace(/_link$/,''))||lane.kind!=='motor')continue
      add(lane,false,false)
      const edgeKey=`${lane.from}:${lane.to}`,existingBest=rightmostMotor.get(edgeKey)
      if(!existingBest||lane.offset>existingBest.offset)rightmostMotor.set(edgeKey,lane)
      const head=nodes.get(lane.from)!,tail=nodes.get(lane.to)!
      const yAt=(px:number,pz:number)=>{const dx=tail.x-head.x,dz=tail.z-head.z,d2=dx*dx+dz*dz||1;return head.y+(tail.y-head.y)*Math.max(0,Math.min(1,((px-head.x)*dx+(pz-head.z)*dz)/d2))}
      for(const [walkIndex,[x,z,east,south]] of (lane.npcWalks??[]).entries()){
        const wLen=Math.hypot(east-x,south-z)
        if(wLen<WALK_MIN_LEN)continue
        const wdx=(east-x)/wLen,wdz=(south-z)/wLen
        let segs=this.extractSafeSegments(x,z,east,south,(px,pz)=>!isInShizijieNoPedZone(px,pz)&&!this.hitsMotorLane(px,pz,MOTOR_CLEARANCE)&&!this.sideClearances(px,pz,wdx,wdz).betweenMotors)
        // Fallback ONLY for roads where a stale walk centerline falls directly inside the carriageway
        // (never push divided-road median tracks blindly into off-sidewalk ground).
        if(!segs.length){
          const midX=(x+east)/2,midZ=(z+south)/2
          const midClear=this.sideClearances(midX,midZ,wdx,wdz)
          if(this.hitsMotorLane(midX,midZ,MOTOR_CLEARANCE)&&!midClear.betweenMotors){
            const nx=-wdz,nz=wdx,shift=(lane.width??3)/2+1.2
            for(const sign of [1,-1] as const){
              const sx=sign*nx*shift,sz=sign*nz*shift
              const shifted=this.extractSafeSegments(x+sx,z+sz,east+sx,south+sz,(px,pz)=>{
                if(isInShizijieNoPedZone(px,pz)||this.hitsMotorLane(px,pz,MOTOR_CLEARANCE)||this.sideClearances(px,pz,wdx,wdz).betweenMotors)return false
                if(this.surfaceAt){const ks=this.surfaceAt(px,pz);if(ks&&!isSafeWalkSurface(ks))return false}
                return true
              })
              if(shifted.length){segs=shifted;break}
            }
          }
        }
        for(const [sx,sz,ex,ez] of segs){
          if(segmentHitsShizijieNoPedZone(sx,sz,ex,ez))continue
          const from=synthNodeId--,to=synthNodeId--
          nodes.set(from,{id:from,x:sx,z:sz,y:yAt(sx,sz)});nodes.set(to,{id:to,x:ex,z:ez,y:yAt(ex,ez)})
          const fwd=add({from,to,id:from,offset:0,cls:lane.cls,street:lane.street,kind:'nonmotor',speedKmh:5},true,false)
          const rev=add({from:to,to:from,id:to,offset:0,cls:lane.cls,street:lane.street,kind:'nonmotor',speedKmh:5},true,false)
          if(fwd&&rev){
            fwd.pairTrack=rev;rev.pairTrack=fwd
            const profile=lane.pedProfiles?.[walkIndex]
            if(profile&&Math.abs((sx-x)*wdz-(sz-z)*wdx)<.001){
              fwd.corridor={profile,length:wLen,direction:1,origin:(sx-x)*wdx+(sz-z)*wdz}
              rev.corridor={profile,length:wLen,direction:-1,origin:(ex-x)*wdx+(ez-z)*wdz}
              this.computeWalkSafety(fwd);this.computeWalkSafety(rev)
            }
          }
        }
      }
      for(const [node,other] of [[lane.from,lane.to],[lane.to,lane.from]]){
        const neighbors=arms.get(node)??new Set<number>();neighbors.add(other);arms.set(node,neighbors)
      }
      for(const link of lane.pedCrossings??[]){
        if(link.points.length!==4||link.bars<3||link.width<=.5)continue
        const forward:Track[]=[],backward:Track[]=[]
        for(let index=0;index<3;index++){
          const [start,end]=link.points.slice(index,index+2)
          if(segmentHitsShizijieNoPedZone(...start,...end))break
          if(Math.hypot(end[0]-start[0],end[1]-start[1])<.45)continue
          const from=synthNodeId--,to=synthNodeId--
          nodes.set(from,{id:from,x:start[0],z:start[1],y:yAt(...start)})
          nodes.set(to,{id:to,x:end[0],z:end[1],y:yAt(...end)})
          const base={kind:'nonmotor' as const,speedKmh:5,street:lane.street,cls:lane.cls,offset:0}
          const fwd=add({...base,id:from,from,to},true),rev=add({...base,id:to,from:to,to:from},true)
          if(!fwd||!rev)continue
          fwd.pairTrack=rev;rev.pairTrack=fwd;forward.push(fwd);backward.unshift(rev)
          for(const segment of [fwd,rev]){
            segment.link=link;segment.painted=index===1
            if(segment.painted){segment.surfaceState='ok';segment.tightEdge=false;segment.dodgeMax=Math.min(WALK_OFFSET,link.width/2-.25);segment.dodgeMin=-segment.dodgeMax}
          }
        }
        for(const path of [forward,backward])for(let index=1;index<path.length;index++)path[index-1].nextLink=path[index]
      }
    }
    // Phase 1 fallback: synthesize a virtual right-edge nonmotor track on major motor roads lacking an adjacent cycleway.
    if(realNonmotorCells.size||rightmostMotor.size){
      for(const best of rightmostMotor.values()){
        if(++tick%32===0)yield
        if(best.gradeSeparated==='jiefang')continue
        const head=nodes.get(best.from),tail=nodes.get(best.to)
        if(!head||!tail)continue
        const len=Math.hypot(tail.x-head.x,tail.z-head.z)
        if(len<.5)continue
        const dx=(tail.x-head.x)/len,dz=(tail.z-head.z)/len
        const mx=(head.x+tail.x)/2-dz*best.offset,mz=(head.z+tail.z)/2+dx*best.offset,my=(head.y+tail.y)/2
        let covered=false
        const cc=Math.floor(mx/64),cr=Math.floor(mz/64)
        outer:for(let dc=-1;dc<=1;dc++)for(let dr=-1;dr<=1;dr++){
          for(const nm of realNonmotorCells.get(`${cc+dc},${cr+dr}`)??[]){
            if(dx*nm.dx+dz*nm.dz<.65)continue
            const nmAx=nm.start.x-nm.dz*nm.offset,nmAz=nm.start.z+nm.dx*nm.offset
            const nmBx=nm.end.x-nm.dz*nm.offset,nmBz=nm.end.z+nm.dx*nm.offset
            if(pointToSegmentDistSq(mx,mz,nmAx,nmAz,nmBx,nmBz)<=20**2&&Math.abs(my-(nm.start.y+nm.end.y)/2)<=2.5){
              covered=true;break outer
            }
          }
        }
        if(covered)continue
        const laneW=best.width??3
        const virtualOffset=Math.round((best.offset+Math.min(1.45,laneW*.45))*100)/100
        add({...best,kind:'nonmotor',offset:virtualOffset,width:1.6,speedKmh:Math.min(best.speedKmh,25)},false,true,best.id)
      }
    }
    for(const [node,neighbors] of arms)if(neighbors.size>=3)this.junctions.add(node)
    for(const signal of graph.signals){this.signal.set(signal.node,signal);this.junctions.delete(signal.node)}
    this.signalPlan.add(graph.signals);bakedStopLines(graph.junctions,this.bakedStops)
    yield
    this.compileJunctionRealism()
    yield
    this.buildPedestrianSignalIndex(graph,nodes)
    yield* this.linkCorridors()
    if(this.walkGraphEnabled){
      yield* this.buildWalkGraphTracks(graph.walks??[],graph.lanes,nodes,add)
    }
  }
  private compileJunctionRealism(){return compileJunctionRealism.call(this)}
  private buildWalkGraphTracks(
    walks:Graph['walks'],
    lanes:Graph['lanes'],
    nodes:Map<number,Node>,
    add:(lane:Lane,walk:boolean,virtual?:boolean,sourceLaneId?:number)=>Track|undefined,
  ){return buildWalkGraphTracks.call(this,walks,lanes,nodes,add)}
  onwardWalkGraph(track:Track):{track:Track,dist:number}|undefined{return onwardWalkGraph.call(this,track)}
  private buildPedestrianSignalIndex(graph:Graph,nodes:Map<number,Node>){return buildPedestrianSignalIndex.call(this,graph,nodes)}
  private linkCorridors(){return linkCorridors.call(this)}
  onwardWalk(track:Track){return onwardWalk.call(this,track)}
  roams(track:Track):boolean{return roams.call(this,track)}
  shizijieTurnOrReverse(track:Track){return shizijieTurnOrReverse.call(this,track)}
  isJunction(node:number){return this.junctions.has(node)||this.signal.has(node)}
  inherit(previous:Traffic){
    this.time=previous.time
    this.warmUntil=previous.warmUntil
    this.hasLastCamera=previous.hasLastCamera
    this.lastCamera.x=previous.lastCamera.x;this.lastCamera.y=previous.lastCamera.y;this.lastCamera.z=previous.lastCamera.z
    this.rulePolicy={
      ...previous.rulePolicy,
      ...(previous.rulePolicy.secondaryWeights?{secondaryWeights:{...previous.rulePolicy.secondaryWeights}}:{}),
    }
    this.dutyConfig={...previous.dutyConfig};this.dutyTracksCache.clear();this.lastDutyTracks=undefined
    if(this.cityFlowEnabled&&previous.cityClockInitialized){
      this.cityHour=previous.cityHour
      this.cityWeather=previous.cityWeather
      this.cityClockInitialized=true
      this.smoothedMotorTide=previous.smoothedMotorTide
      this.smoothedPedTide=previous.smoothedPedTide
      this.smoothedScooterShare=previous.smoothedScooterShare
      this.smoothedPedSpeedFactor=previous.smoothedPedSpeedFactor
      this.clockJumpBoostUntil=previous.clockJumpBoostUntil
    }
    for(const actor of previous.actors){
      const prevTrack=actor.track
      const prevOrigSX=prevTrack.origStartX??prevTrack.start.x
      const prevOrigSZ=prevTrack.origStartZ??prevTrack.start.z
      const prevOrigEX=prevTrack.origEndX??prevTrack.end.x
      const prevOrigEZ=prevTrack.origEndZ??prevTrack.end.z
      const geomMatches=(candidate:Track)=>{
        const cSX=candidate.origStartX??candidate.start.x,cSZ=candidate.origStartZ??candidate.start.z
        const cEX=candidate.origEndX??candidate.end.x,cEZ=candidate.origEndZ??candidate.end.z
        return Math.hypot(cSX-prevOrigSX,cSZ-prevOrigSZ)<1&&Math.hypot(cEX-prevOrigEX,cEZ-prevOrigEZ)<1
      }
      let track=this.exits.get(prevTrack.from)?.find(candidate=>
        candidate.id===prevTrack.id&&candidate.kind===prevTrack.kind&&!!candidate.virtual===!!prevTrack.virtual&&!!candidate.walkGraph===!!prevTrack.walkGraph&&(!prevTrack.walkGraph||geomMatches(candidate)))
      if(!track&&prevTrack.walkGraph){
        track=this.exits.get(prevTrack.from)?.find(candidate=>
          candidate.walkGraph&&candidate.to===prevTrack.to&&geomMatches(candidate))
      }
      if(track&&(actor.kind==='person'||!track.inQuietZone)){
        if(track.walkGraph&&prevTrack.surfaceState==='ok'&&track.surfaceState==='pending'){
          const syncTrack=(dst:Track,src:Track)=>{
            dst.origStartX=src.origStartX??dst.start.x;dst.origStartZ=src.origStartZ??dst.start.z
            dst.origEndX=src.origEndX??dst.end.x;dst.origEndZ=src.origEndZ??dst.end.z
            dst.start={...src.start};dst.end={...src.end}
            dst.length=src.length;dst.dx=src.dx;dst.dz=src.dz;dst.yaw=src.yaw
            dst.dodgeMin=src.dodgeMin;dst.dodgeMax=src.dodgeMax;dst.tightEdge=src.tightEdge
            dst.surfaceState='ok'
            this.registerTrackCells(dst)
          }
          syncTrack(track,prevTrack)
          if(track.pairTrack&&prevTrack.pairTrack)syncTrack(track.pairTrack,prevTrack.pairTrack)
          this.walkGraphPending=Math.max(0,this.walkGraphPending-1)
          this.walkGraphAccepted++
        }
        actor.track=track;this.actors.push(actor);actorOwners.set(actor,this)
      }
    }
    for(const [node,queue] of previous.queues)if(this.junctions.has(node))this.queues.set(node,queue.filter(actor=>this.actors.includes(actor)))
  }
  position(actor:Actor){return position.call(this,actor)}
  /** Light a lane sees at its end node. Arithmetic lives in `SignalPlan`; this only picks the time. */
  phase(track:{id:number,to:number},time=this.time+this.signalShift):'green'|'red'|'yellow'{
    return this.signalPlan.color(track.to,track.id,time)??(this.signal.has(track.to)?'red':'green')
  }
  green(track:{id:number,to:number,isJunctionInternal?:boolean},time=this.time+this.signalShift){
    if(track.isJunctionInternal)return true
    return this.phase(track,time)==='green'
  }
  collectCandidates(tracks:readonly Track[],camera:Position,searchRadius=200,reuse=false){return collectCandidates.call(this,tracks,camera,searchRadius,reuse)}
  evalHiddenGate(
    pos:Position,
    camera:Position,
    visible:((point:Position)=>boolean)|undefined,
    hl:DutyHiddenLifecycleConfig,
  ):{allowed:boolean,bridgeEndDistM:number,playerDistM:number,cameraDistM:number,inFrustum:boolean}{return evalHiddenGate.call(this,pos,camera,visible,hl)}
  emitLifecycle(
    type:'spawn'|'despawn',
    actor:Actor,
    camera:Position,
    visible:((point:Position)=>boolean)|undefined,
  ):void{emitLifecycle.call(this,type,actor,camera,visible)}
  trySpawnFromPool(
    pool:{candidates:{track:Track,min:number,max:number,end:number}[],availableLength:number},
    kind:Actor['kind'],
    camera:Position,
    hiddenCheck:(point:Position)=>boolean,
    spawnStreet?:string,
    dutyWeighted=false,
    overrideWeights?:DutyViolationWeights,
    ignoreExternalExclusion=false,
    visible?:(point:Position)=>boolean,
    approachPref?:{attempt:number,otherMotor?:Actor},
  ):Actor|null{return trySpawnFromPool.call(this,pool,kind,camera,hiddenCheck,spawnStreet,dutyWeighted,overrideWeights,ignoreExternalExclusion,visible,approachPref)}
  getDutyTracks(cx:number,cz:number,radius:number):{nonmotor:Track[],motor:Track[]}{return getDutyTracks.call(this,cx,cz,radius)}
  private stepDutySpawns(camera:Position,visible:((point:Position)=>boolean)|undefined,budget:number,warm=false):number{return stepDutySpawns.call(this,camera,visible,budget,warm)}
  step(dt:number,camera:Position,vehicle?:Blocker,visible?:(point:Position)=>boolean,profile?:(spawn:number,grid:number,motion:number)=>void){
    const currentRef=latestTrafficRef?.deref()
    if(!this.dutyConfig.dutyOnly){if(currentRef!==this)latestTrafficRef=new WeakRef(this)}
    else if(!currentRef)latestTrafficRef=new WeakRef(this)
    const start=profile?performance.now():0
    this.groundFocus=camera
    this.time+=dt
    if(this.cityFlowEnabled){
      if(this.cityHour!==this.cachedTideHour||this.cityWeather!==this.cachedTideWeather){
        this.cachedTideHour=this.cityHour
        this.cachedTideWeather=this.cityWeather
        this.cachedTide=sampleCityTide(this.cityHour,this.cityWeather,'commercial')
      }
      const tideNow=this.cachedTide
      const tau=this.time<this.clockJumpBoostUntil?2.2:10
      this.smoothedMotorTide=stepSmoothedValue(this.smoothedMotorTide,tideNow.motorFactor,dt,tau)
      this.smoothedPedTide=stepSmoothedValue(this.smoothedPedTide,tideNow.pedFactor,dt,tau)
      this.smoothedScooterShare=stepSmoothedValue(this.smoothedScooterShare,tideNow.scooterShare,dt,tau)
      this.smoothedPedSpeedFactor=stepSmoothedValue(this.smoothedPedSpeedFactor,tideNow.pedSpeedFactor,dt,tau)
    }
    this.syncCitedViolatorCooldown()
    if(this.dutyOfficer?.active){
      const op=this.dutyOfficer.pos
      if(this.hasPrevOfficerPos&&dt>0){
        const moved=Math.hypot(op.x-this.prevOfficerPos.x,op.z-this.prevOfficerPos.z)
        this.officerSpeed=moved>8?0:moved/dt
      }else{
        this.officerSpeed=0
      }
      this.prevOfficerPos.x=op.x;this.prevOfficerPos.y=op.y;this.prevOfficerPos.z=op.z
      this.hasPrevOfficerPos=true
    }else{
      this.hasPrevOfficerPos=false
      this.officerSpeed=0
    }
    if(!this.hasLastCamera||Math.hypot(camera.x-this.lastCamera.x,camera.z-this.lastCamera.z)>TELEPORT)this.warmUntil=this.time+WARMUP_S
    this.lastCamera.x=camera.x;this.lastCamera.y=camera.y;this.lastCamera.z=camera.z
    this.hasLastCamera=true
    const warm=this.time<this.warmUntil
    this.inStep=true
    this.walkGraphResolveBudget=warm?24:10
    try{
    const dutyOnly=Boolean(this.dutyConfig.active&&this.dutyConfig.dutyOnly)
    const hl=this.dutyConfig.hiddenLifecycle
    // IDOK-236: also never materialise a car on top of the camera/player (the frustum test says "not visible" there).
    this.stepCamera=camera;this.stepVisible=visible;this.stepWarm=warm;this.stepDutyOnly=dutyOnly
    const hiddenSpawn=this.checkHiddenSpawn
    let write=0
    if(dutyOnly){
      const zCenter=this.dutyConfig.zones?.[0]?.center??this.dutyConfig.center??DEFAULT_DUTY_CENTER
      const zRad=(this.dutyConfig.zones?.[0]?.radius??this.dutyConfig.radius??DEFAULT_DUTY_RADIUS)+(hl?280:90)
      const zRadSq=zRad*zRad,camRadSq=(hl?340:200)**2
      for(let i=0;i<this.actors.length;i++){
        const actor=this.actors[i]
        const outOfRange=(actor.x-zCenter.x)**2+(actor.z-zCenter.z)**2>zRadSq&&(actor.x-camera.x)**2+(actor.z-camera.z)**2>camRadSq
        if(hl){
          if(actor.pendingRecycle||outOfRange||actor.leaving){
            const gate=this.evalHiddenGate(actor,camera,visible,hl)
            if(gate.allowed){
              this.emitLifecycle('despawn',actor,camera,visible)
              continue
            }
            actor.pendingRecycle=true
            actor.leaving=false
            this.deferredDespawnCount++
          }
          this.actors[write++]=actor
        }else{
          if((!actor.leaving||actor.scale>0)&&!outOfRange)this.actors[write++]=actor
          else this.emitLifecycle('despawn',actor,camera,visible)
        }
      }
    }else{
      for(let i=0;i<this.actors.length;i++){
        const actor=this.actors[i]
        if((!actor.leaving||actor.scale>0)&&(actor.x-camera.x)**2+(actor.z-camera.z)**2<=200**2)this.actors[write++]=actor
        else this.emitLifecycle('despawn',actor,camera,visible)
      }
    }
    this.actors.length=write
    // Build spatial obstacle hash BEFORE spawning so both trySpawnFromPool and advanceActors share O(1) bin queries!
    for(let i=0;i<this.activeObstacleBins.length;i++){
      const bin=this.activeObstacleBins[i]
      bin.length=0
      this.obstaclePool.push(bin)
    }
    this.activeObstacleBins.length=0
    this.obstacles.clear()
    for(let i=0;i<this.actors.length;i++)this.insertObstacle(this.actors[i])
    this.watchVehicle(vehicle,dt)
    if(vehicle)this.insertObstacle(vehicle)

    // Populate active nearby buses once per step (zero heap allocations) so spawns & avoidance see all bus states.
    const allBuses=getActiveBusSolids()
    this.stepBuses.length=0
    for(let b=0;b<allBuses.length;b++){
      const bus=allBuses[b]
      if((bus.x-camera.x)**2+(bus.z-camera.z)**2<=240**2)this.stepBuses.push(bus)
    }
    let budget=hl?2:(warm?48:8)
    if(!dutyOnly){
      const urgentSpawn=!this.cityFlowEnabled||warm||this.time>=this.nextSpawnTopupAt
      const canSpawn=urgentSpawn&&budget>0&&this.actors.length<this.actorLimit
      const needSoftRetire=this.cityFlowEnabled&&this.time>=this.nextSoftRetireAt&&!warm
      if(canSpawn||needSoftRetire){
        if(!warm)this.nextSpawnTopupAt=this.time+0.6
        const counts=this.spawnCounts;counts.clear()
        let scooterCount=0,motorCount=0
        for(let i=0;i<this.actors.length;i++){
          const actor=this.actors[i]
          const key=(actor.spawnStreet??actor.track.street)+':'+actor.track.walk
          counts.set(key,(counts.get(key)??0)+1)
          if(actor.kind!=='person'){motorCount++;if(actor.kind==='scooter')scooterCount++}
        }
        const mobileCap=this.actorLimit===MOBILE_ACTORS||this.actorLimit===FLOW_MOBILE_ACTORS
        const siteMap=this.sites(camera)
        type StreetGroup=typeof siteMap extends Map<string,infer G>?G:never
        type StreetEntry={street:string,group:StreetGroup,motorDesired:number,pedDesired:number,priority:number}
        let orderedStreets:StreetEntry[]|undefined
        if(this.cityFlowEnabled){
          const quotaKey=`${this.cellKey}|${Math.floor(this.cityHour*12)}|${this.cityWeather}|${mobileCap?1:0}|${Math.round(this.smoothedMotorTide*50)}|${Math.round(this.smoothedPedTide*50)}`
          if(quotaKey===this.cachedStreetQuotaKey){
            orderedStreets=this.cachedOrderedStreets as StreetEntry[]
          }else{
            this.cachedStreetQuotaKey=quotaKey
            const cacheArr=this.cachedOrderedStreets as StreetEntry[]
            cacheArr.length=0
            this.cachedTargetByKey.clear()
            for(const [street,group] of siteMap){
              const midX=group.sampleCount?group.sumX/group.sampleCount:camera.x
              const midZ=group.sampleCount?group.sumZ/group.sampleCount:camera.z
              const q=computeStreetQuota({
                street,
                primaryCls:group.primaryCls??'secondary',
                motorLenM:group.motorLen,
                walkLenM:group.walkLen,
                midX,
                midZ,
                isWalkGraphOnly:Boolean(group.isWalkGraphOnly),
                mobile:mobileCap,
                rules:this.rules,
                hour:this.cityHour,
                weather:this.cityWeather,
                smoothedMotorTide:this.smoothedMotorTide,
                smoothedPedTide:this.smoothedPedTide,
              })
              cacheArr.push({street,group,motorDesired:q.motorTarget,pedDesired:q.pedTarget,priority:q.priority})
              this.cachedTargetByKey.set(street+':false',q.motorTarget)
              this.cachedTargetByKey.set(street+':true',q.pedTarget)
            }
            cacheArr.sort((a,b)=>b.priority-a.priority)
            orderedStreets=cacheArr
          }
        }
        if(canSpawn){
          const scooterShare=this.dutyConfig.active
            ?(this.dutyConfig.twoWheelShare??.52)
            :(this.cityFlowEnabled?this.smoothedScooterShare:.36)
          let sharedRealNmPool:ReturnType<Traffic['collectCandidates']>|undefined
          const pref:{attempt:number,otherMotor?:Actor}={attempt:0,otherMotor:undefined}
          const legacyMotorDesired=this.actorLimit===MOBILE_ACTORS?this.rules.carMin:Math.ceil((this.rules.carMin+this.rules.carMax)/2)
          const legacyPedDesired=this.actorLimit===MOBILE_ACTORS?this.rules.personMin:Math.ceil((this.rules.personMin+this.rules.personMax)/2)
          const spawnStreet=(street:string,group:StreetGroup,motorDesired:number,pedDesired:number)=>{
            for(let w=0;w<2;w++){
              if(budget<=0||this.actors.length>=this.actorLimit)return false
              const walk=w===1
              const key=street+':'+walk,existing=counts.get(key)??0
              const desired=walk?pedDesired:motorDesired
              if(existing>=desired)continue
              if(walk){
                if(!group.walk.length||this.rtPeds?.active)continue
                const walkPool=this.collectCandidates(group.walk,camera,200,true)
                for(let count=existing,attempt=0;walkPool.candidates.length&&count<desired&&attempt<24&&budget>0&&this.actors.length<this.actorLimit;attempt++){
                  if(this.trySpawnFromPool(walkPool,'person',camera,hiddenSpawn)){count++;budget--}
                }
                continue
              }
              if(!group.motor.length)continue
              const motorPool=this.collectCandidates(group.motor,camera,200,true)
              if(!motorPool.candidates.length)continue
              let otherMotor:Actor|undefined
              for(let i=0;i<this.actors.length;i++){
                const a=this.actors[i]
                if(!a.track.walk&&!a.leaving&&a.track.street===street){otherMotor=a;break}
              }
              pref.otherMotor=otherMotor
              let virtualPool:ReturnType<Traffic['collectCandidates']>|undefined
              for(let count=existing,attempt=0;count<desired&&attempt<24&&budget>0&&this.actors.length<this.actorLimit;attempt++){
                pref.attempt=attempt
                const scooter=scooterCount<Math.round((1+motorCount)*scooterShare)
                if(!scooter){
                  // Street cars are server-authoritative: they only come from rt (rt-cars.ts). The browser spawns its own
                  // only on the offline local test harness (ui/mp-pref.ts). Walkers and riders come from rt too while it hosts them.
                  if(!rtTraffic.active&&localSimAllowed()&&this.trySpawnFromPool(motorPool,'car',camera,hiddenSpawn,undefined,false,undefined,false,visible,pref)){count++;budget--;motorCount++}
                  continue
                }
                // Riders come from rt while it hosts them (rt-peds.ts); traffic duty keeps its own violating riders.
                if(this.rtPeds?.bikesActive&&!this.dutyConfig.active)break
                if(sharedRealNmPool===undefined&&this.nearbyRealNonmotor.length){
                  const localNm:Track[]=[]
                  for(let i=0;i<this.nearbyRealNonmotor.length;i++){
                    const t=this.nearbyRealNonmotor[i]
                    if(pointToSegmentDistSq(camera.x,camera.z,t.start.x,t.start.z,t.end.x,t.end.z)<=180**2)localNm.push(t)
                  }
                  sharedRealNmPool=this.collectCandidates(localNm,camera)
                }
                if(sharedRealNmPool?.candidates.length&&this.trySpawnFromPool(sharedRealNmPool,'scooter',camera,hiddenSpawn,street,false,undefined,false,visible,pref)){count++;budget--;motorCount++;scooterCount++;continue}
                if(virtualPool===undefined)virtualPool=this.collectCandidates(group.virtualNonmotor,camera)
                if(virtualPool.candidates.length&&this.trySpawnFromPool(virtualPool,'scooter',camera,hiddenSpawn,street,false,undefined,false,visible,pref)){count++;budget--;motorCount++;scooterCount++;continue}
                if(!sharedRealNmPool?.candidates.length&&!virtualPool.candidates.length&&this.trySpawnFromPool(motorPool,'scooter',camera,hiddenSpawn,street,false,undefined,false,visible,pref)){count++;budget--;motorCount++;scooterCount++}
              }
            }
            return true
          }
          if(orderedStreets){
            for(let s=0;s<orderedStreets.length;s++){
              const entry=orderedStreets[s]
              if(!spawnStreet(entry.street,entry.group,entry.motorDesired,entry.pedDesired))break
            }
          }else{
            for(const [street,group] of siteMap){
              if(!spawnStreet(street,group,legacyMotorDesired,legacyPedDesired))break
            }
          }
        }
        if(needSoftRetire&&orderedStreets){
          this.nextSoftRetireAt=this.time+1.5
          const targetByKey=this.cachedTargetByKey
          let bestCandidate:Actor|undefined,bestDistSq=-1
          for(let i=0;i<this.actors.length;i++){
            const actor=this.actors[i]
            if(
              actor.leaving||actor.pendingRecycle||actor.haltedByDuty||
              actor.cited||actor.ticketReceived||actor.holdingReceipt||
              (actor.dutyState&&actor.dutyState!=='normal')||
              (actor.whistleSlowUntil!==undefined&&actor.whistleSlowUntil>this.time)||
              actor.lookAtOfficer||actor.knock||actor.overtake
            )continue
            const stKey=(actor.spawnStreet??actor.track.street)+':'+actor.track.walk
            const tgt=targetByKey.get(stKey)
            if(tgt===undefined)continue
            const cur=counts.get(stKey)??0
            if(cur<=tgt+1)continue
            const dSq=(actor.x-camera.x)**2+(actor.z-camera.z)**2
            const offScreenFar=Boolean(visible&&!visible(actor)&&dSq>40**2)
            const veryFar=dSq>VISIBLE_SPAWN_MIN**2
            if((offScreenFar||veryFar)&&dSq>bestDistSq){
              bestDistSq=dSq;bestCandidate=actor
            }
          }
          if(bestCandidate){
            bestCandidate.softRetiring=true
            bestCandidate.leaving=true
            this.softRetiredCount++
          }
        }
      }
    }
    if(this.dutyConfig.active)budget=this.stepDutySpawns(camera,visible,budget,warm)
    const spawned=profile?performance.now():0
    const hasQueues=this.queues.size>0
    const hasJunctions=this.junctions.size>0
    const liveActors=this.liveActors
    const occupiedJunctions=this.occupiedJunctions
    if(hasQueues)liveActors.clear()
    if(hasJunctions)occupiedJunctions.clear()
    for(let i=0;i<this.actors.length;i++){
      const actor=this.actors[i]
      if(hasQueues)liveActors.add(actor)
      if(hasJunctions&&actor.kind!=='person'&&!actor.wrongWay&&actor.dist<6&&this.junctions.has(actor.track.from)&&!occupiedJunctions.has(actor.track.from))occupiedJunctions.set(actor.track.from,actor)
    }
    if(hasQueues){
      for(const [node,queue] of this.queues){
        let qWrite=0
        for(let i=0;i<queue.length;i++){
          const actor=queue[i]
          if(liveActors.has(actor)&&!actor.leaving&&(actor.track.to===node||actor.track.from===node&&actor.dist<6))queue[qWrite++]=actor
        }
        queue.length=qWrite
        if(!qWrite)this.queues.delete(node)
      }
    }
    const gridded=profile?performance.now():0
    if(CORE_CARS_ENABLED&&!dutyOnly&&this.coreGraph){
      if(!this.coreCars){this.coreCars=new CoreCars(this.coreGraph,[...this.exits.values()].flat(),this.sampleGround,undefined,this.coreNet);this.coreNet=undefined}
      this.rtCars??=new RtCars([...this.exits.values()].flat(),this.sampleGround)
      const core=this.coreCars
      this.rtCars.step(dt,this.actors,camera,visible,actor=>core.drives(actor))
      this.rtPeds??=new RtPeds([...this.exits.values()].flat(),this.sampleGround)
      this.rtPeds.step(dt,this.actors,camera,visible,actor=>actor.remote===undefined&&(actor.kind!=='scooter'||(!this.dutyConfig.active&&!actor.cited&&(actor.dutyState??'normal')==='normal')))
      // IDOK-1163: crossing walkers and riders first (they see the cars), then the cars (they see them).
      if(CORE_PEDS_ENABLED){this.corePeds??=new CorePeds(core.sim.net,this.coreGraph,[...this.exits.values()].flat(),this.sampleGround,(x,z)=>{if(this.hitsMotorLane(x,z,.4))return true;const ks=this.surfaceAt?.(x,z);return Boolean(ks&&!isSafeWalkSurface(ks))},(x,z,dx,dz)=>this.sideClearances(x,z,dx,dz).betweenMotors);this.corePeds.step(dt,this.actors,camera,core.sim.vehicles,visible,vehicle)}
      this.coreCars.step(dt,this.actors,camera,vehicle,this.stepBuses,visible,this.corePeds)
    }
    this.advanceActors(dt,camera,visible)
    profile?.(spawned-start,gridded-spawned,performance.now()-gridded)
    }finally{
      this.inStep=false
      this.stepVisible=undefined
    }
  }
  isProtectedInView(pos:Position,camera:Position,visible?:(point:Position)=>boolean):boolean{return isProtectedInView.call(this,pos,camera,visible)}
  isActorInJunction(actor:Actor):boolean{return isActorInJunction.call(this,actor)}
  obbDepth(ax:number,az:number,ayaw:number,ahw:number,ahl:number,bx:number,bz:number,byaw:number,bhw:number,bhl:number):number{return obbDepth.call(this,ax,az,ayaw,ahw,ahl,bx,bz,byaw,bhw,bhl)}
  selectExitTrack(actor:Actor,track:Track):Track|undefined{return selectExitTrack.call(this,actor,track)}
  computeStepYaw(chkTrack:Track,dirX:number,dirZ:number,reverse:boolean,adv:number,sw:number,crossing:boolean):number{return computeStepYaw.call(this,chkTrack,dirX,dirZ,reverse,adv,sw,crossing)}
  stepPoseBlocked(actor:Actor,track:Track,dirX:number,dirZ:number,reverse:boolean,encroachLat:number,origSideways:number,testAdv:number,testSw:number,maxDepth=0.03):boolean{return stepPoseBlocked.call(this,actor,track,dirX,dirZ,reverse,encroachLat,origSideways,testAdv,testSw,maxDepth)}
  inspectDownstreamCorridor(actor:Actor,dTrack:Track,baseRem:number,dt:number,advance:number):number{return inspectDownstreamCorridor.call(this,actor,dTrack,baseRem,dt,advance)}
  findExitQueueBlocker(actor:Actor,planned:Track|undefined):Actor|undefined{return findExitQueueBlocker.call(this,actor,planned)}
  private advanceActors(dt:number,camera:Position,visible?:(point:Position)=>boolean){
    const decay=Math.exp(-dt*1.2)
    const hl=this.dutyConfig.hiddenLifecycle
    for(let i=0;i<this.actors.length;i++)if(!this.coreCars?.drives(this.actors[i])&&!this.corePeds?.drives(this.actors[i])&&this.actors[i].remote===undefined)this.advanceActor(this.actors[i],dt,decay,camera,visible)
    if(this.time>=this.checkWaitsAt){
      this.checkWaitsAt=this.time+1
      const visited=this.waitVisited;visited.clear()
      const chain=this.waitChain
      for(let i=0;i<this.actors.length;i++){
        const start=this.actors[i]
        if(!start.waitingFor||visited.has(start))continue
        chain.clear()
        let actor:Actor|undefined=start
        while(actor?.waitingFor&&!actor.leaving&&this.time-(actor.waitingSince??this.time)>=3.5){
          if(chain.has(actor)){
            if(hl){
              for(const member of chain){
                member.ghostPassUntil=this.time+4.0
                member.waitingFor=undefined
                member.waitingSince=undefined
              }
            }else{
              let inViewAny=false
              let bestInJunction:Actor|undefined
              let fallbackMember:Actor|undefined
              for(const member of chain){
                fallbackMember??=member
                if(this.isProtectedInView(member,camera,visible))inViewAny=true
                if(this.isActorInJunction(member)&&!bestInJunction)bestInJunction=member
              }
              if(inViewAny){
                const winner=bestInJunction??fallbackMember!
                winner.unstickPriorityUntil=this.time+3.5
                winner.waitingFor=undefined
                winner.waitingSince=undefined
                for(const member of chain){
                  if(member!==winner&&member.kind!=='person'){
                    member.unstickBackUntil=this.time+1.6
                    member.overtakeCheckAt=0
                  }
                }
              }else if(this.time-(actor.waitingSince??this.time)>=6){
                actor.leaving=true
              }
            }
            break
          }
          if(visited.has(actor))break
          visited.add(actor);chain.add(actor);actor=actor.waitingFor
        }
      }
      const starved=this.starvedActors;starved.length=0
      for(let i=0;i<this.actors.length;i++){
        const actor=this.actors[i]
        if(actor.kind==='person'||actor.leaving||actor.haltedByDuty||(actor.stoppedUntil!==undefined&&actor.stoppedUntil>this.time))continue
        const waitDur=this.time-(actor.waitingSince??this.time)
        if(actor.waitingFor&&actor.waitingFor.waitingSince===undefined&&!actor.waitingFor.leaving&&this.green(actor.track)&&waitDur>=18){
          starved.push(actor)
        }else if(!hl&&this.cityFlowEnabled&&waitDur>=10&&this.green(actor.track)&&!actor.waitingForBus){
          // Close-contact or multi-branch stall on green: trigger physical unstick before 45s G4 threshold
          actor.overtakeCheckAt=0
          if(this.isActorInJunction(actor)||waitDur>=22){
            actor.unstickPriorityUntil=this.time+4.0
          }else{
            actor.unstickBackUntil=this.time+1.8
          }
          // Try switching to an open adjacent same-direction lane if standing > 16s on green
          if(waitDur>=16){
            const adj=this.adjacent(actor.track).find(lane=>!this.actors.some(o=>o!==actor&&o.track===lane&&Math.abs(o.dist-actor.dist)<8))
            if(adj){
              actor.dodge+=actor.track.offset-adj.offset
              actor.track=adj
              actor.plannedExit=undefined;actor.plannedExitFrom=undefined
            }
          }
        }
      }
      for(let i=0;i<starved.length;i++){
        const actor=starved[i]
        if(hl){actor.ghostPassUntil=this.time+4.0;actor.waitingFor=undefined;actor.waitingSince=undefined}
        else if(this.isProtectedInView(actor,camera,visible)){
          actor.overtakeCheckAt=0
          if(this.isActorInJunction(actor))actor.unstickPriorityUntil=this.time+3.5
          else actor.unstickBackUntil=this.time+1.5
          actor.waitingSince=this.time-12
        }
        else actor.leaving=true
      }
      starved.length=0
    }
    let write=0
    if(hl){
      for(let i=0;i<this.actors.length;i++){
        const actor=this.actors[i]
        if(!Number.isFinite(actor.y))continue
        if(actor.pendingRecycle){
          const gate=this.evalHiddenGate(actor,camera,visible,hl)
          if(gate.allowed){
            this.emitLifecycle('despawn',actor,camera,visible)
            continue
          }
          this.deferredDespawnCount++
        }
        this.actors[write++]=actor
      }
    }else{
      for(let i=0;i<this.actors.length;i++){
        const actor=this.actors[i]
        if(Number.isFinite(actor.y))this.actors[write++]=actor
      }
    }
    this.actors.length=write
  }
  private advanceActor(actor:Actor,dt:number,decay:number,camera:Position,visible?:(point:Position)=>boolean){return advanceActor.call(this,actor,dt,decay,camera,visible)}
}
