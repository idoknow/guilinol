import {nextTask} from '../after-entry'
import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {VEHICLE_MAT,createVehicleMaterial} from '../look/vehicle-material'
import {CAR_SCALE} from '../drive/scale'
import {CAR_TONES} from '../walk/car-catalog'
import {POLICE_LENS,buildCarGeometry,CAR_KINDS,CAR_CATALOG,pickCarPaint,type CarKind} from '../walk/car-models'
import {accessoryClass,buildTwoWheelGeometry,TWO_WHEEL_MODELS,TWO_WHEEL_CATALOG,pickTwoWheelPaint,pickTwoWheelModel,twoWheelBaseStyle,type TwoWheelStyle,type TwoWheelModelId} from '../walk/two-wheel-models'
import {accessories} from '../walk/ebike-mounts'
import {vehicleModel} from '../walk/vehicle-model'
import {
  encodeViolationMask,
  getActorViolations,
  pickPrimaryViolation,
  type ActiveTrafficViolation,
  type DutyBehaviorState,
  type LaneEncroachmentKind,
  type TrafficViolation,
} from './sim'

// IDOK-149 / IDOK-283 / 辅警 2.0 / IDOK-1042 交通车模: street traffic in one BatchedMesh draw.
// Every model faces +z (actor yaw = atan2(dx,dz)), stands on y = 0 and carries two vertex
// attributes: `color` (base colour; white where the body takes the per-instance paint) and
// `aMask` = (paint, lamp, flash, material class). Lamps glow a little by day and properly at night (uNight);
// flash = +1 red / -1 blue police lightbar, alternating on uTime. The class (VEHICLE_MAT) drives the layered
// vehicle material: clear-coat paint, sky-reflecting glass, alloy, rubber, trim; riders / pedestrians are PLAIN.
// Cars come from walk/car-models (all 33 Guilin street kinds, per-kind 10-colour palettes); two-wheelers from
// walk/two-wheel-models: all 11 street bodies (~90 % Guangxi e-motos + ~10 % national-standard e-bike) by street weight.

export type {ActiveTrafficViolation, TrafficViolation}
export type TwoWheelSubtype = 'ebike' | 'bicycle'

export interface TwoWheelActorLike {
  knock?: import('./knock.ts').Knock
  id?: string
  kind: 'car' | 'scooter' | 'person'
  x: number
  y: number
  z: number
  yaw: number
  speed: number
  scale: number
  leaving: boolean
  down?: number
  vehicleSubtype?: TwoWheelSubtype
  violation?: TrafficViolation
  violations?: ActiveTrafficViolation[]
  violationMask?: number
  laneCompliant?: boolean
  encroachmentKind?: LaneEncroachmentKind
  stoppedUntil?: number
  cited?: boolean
  dutyState?: DutyBehaviorState
  brakingForOfficer?: boolean
  haltedByDuty?: boolean
  blinker?: 'none' | 'right' | 'hazard'
  lookAtOfficer?: boolean
  ticketReceived?: boolean
  holdingReceipt?: boolean
  heldTicketId?: string
  heldTicketHandSide?: 'right' | 'left'
  ticketReceiveAnimActive?: boolean
  ticketReceiveAnimElapsed?: number
  ticketReceiveAnimDuration?: number
}

export interface ResolvedTwoWheelSpec {
  subtype: TwoWheelSubtype
  violation: TrafficViolation
  violations: ActiveTrafficViolation[]
  violationMask: number
  noHelmet: boolean
  hasOverload: boolean
  hasIllegalMod: boolean
  hasBikeDouble: boolean
  hasWrongWay: boolean
  hasSidewalkRiding: boolean
}

export function resolveTwoWheelSpec(actor: TwoWheelActorLike): ResolvedTwoWheelSpec {
  const violations = getActorViolations(actor)
  const violation: TrafficViolation =
    actor.violation && actor.violation !== 'none'
      ? actor.violation
      : pickPrimaryViolation(violations)
  const violationMask = encodeViolationMask(violations)
  const hasOverload = violations.includes('ebike_overload')
  const hasIllegalMod = violations.includes('illegal_mod')
  const hasBikeDouble = violations.includes('bike_double')
  const hasWrongWay = violations.includes('wrong_way')
  const hasSidewalkRiding = violations.includes('sidewalk_riding')
  const subtype: TwoWheelSubtype = actor.vehicleSubtype ?? (hasBikeDouble ? 'bicycle' : 'ebike')
  const noHelmet = violations.includes('no_helmet')
  return {
    subtype,
    violation,
    violations,
    violationMask,
    noHelmet,
    hasOverload,
    hasIllegalMod,
    hasBikeDouble,
    hasWrongWay,
    hasSidewalkRiding,
  }
}

type Mask = readonly [number,number,number]
const NONE:Mask=[0,0,0],PAINT:Mask=[1,0,0],LAMP:Mask=[0,1,0]
const skin=0xd9a986,hair=0x1d1a19,tire=0x1d1f22,rim=0xb4bbc1
/** Material class for stand-in parts without one: lamps glow, everything else is plain matte. */
const clsOf=(mask:Mask)=>mask[1]>0?VEHICLE_MAT.LAMP:VEHICLE_MAT.PLAIN
/** Keep only position / normal so every part merges with the same attribute set. */
function bare(g:T.BufferGeometry){for(const name of Object.keys(g.attributes))if(name!=='position'&&name!=='normal')g.deleteAttribute(name)}

class Kit {
  parts:T.BufferGeometry[]=[]
  wheels:{x:number,y:number,z:number}[]=[]
  add(raw:T.BufferGeometry,color:number,x=0,y=0,z=0,mask:Mask=NONE,cls:number=clsOf(mask)){
    const g=raw.index?raw.toNonIndexed():raw
    if(g!==raw)raw.dispose()
    bare(g)
    if(!g.attributes.normal)g.computeVertexNormals()
    if(x||y||z)g.translate(x,y,z)
    const n=g.attributes.position.count,c=new T.Color(color),col=new Float32Array(n*3),m=new Float32Array(n*4)
    for(let i=0;i<n;i++){col.set([c.r,c.g,c.b],i*3);m.set([mask[0],mask[1],mask[2],cls],i*4)}
    g.setAttribute('color',new T.BufferAttribute(col,3));g.setAttribute('aMask',new T.BufferAttribute(m,4))
    this.parts.push(g);return g
  }
  addColored(raw:T.BufferGeometry,rotateY=0,classify?:(r:number,g:number,b:number,x:number,y:number,z:number)=>{color?:[number,number,number],mask:Mask}){
    const g=raw.index?raw.toNonIndexed():raw.clone()
    if(rotateY)g.rotateY(rotateY)
    if(!g.attributes.normal)g.computeVertexNormals()
    const pos=g.attributes.position,src=g.attributes.color,srcMat=g.attributes.aMat,n=pos.count
    const col=new Float32Array(n*3),m=new Float32Array(n*4)
    for(let i=0;i<n;i++){
      const r=src?src.getX(i):1,gr=src?src.getY(i):1,b=src?src.getZ(i):1
      const res=classify?.(r,gr,b,pos.getX(i),pos.getY(i),pos.getZ(i)),mask=res?.mask??NONE
      if(res?.color)col.set(res.color,i*3);else col.set([r,gr,b],i*3)
      m.set([mask[0],mask[1],mask[2],srcMat?Math.round(srcMat.getX(i)):clsOf(mask)],i*4)
    }
    bare(g)
    g.setAttribute('color',new T.BufferAttribute(col,3));g.setAttribute('aMask',new T.BufferAttribute(m,4))
    this.parts.push(g);return g
  }
  /**
   * Car / two-wheeler geometry from walk/car-models or walk/two-wheel-models (colour + aMat), turned to face +z.
   * PAINT parts take the per-instance paint, LAMP parts glow; `flash` marks police lightbar lenses.
   */
  addVehicle(src:T.BufferGeometry,rotateY=Math.PI,flash?:(r:number,g:number,b:number,y:number)=>number){
    const g=src.clone()
    if(rotateY)g.rotateY(rotateY)
    const pos=g.attributes.position,col=g.attributes.color,mat=g.attributes.aMat,n=pos.count,m=new Float32Array(n*4)
    for(let i=0;i<n;i++){
      const cls=Math.round(mat.getX(i))
      m[i*4]=cls===VEHICLE_MAT.PAINT?1:0
      m[i*4+1]=cls===VEHICLE_MAT.LAMP?1:0
      m[i*4+2]=flash?flash(col.getX(i),col.getY(i),col.getZ(i),pos.getY(i)):0
      m[i*4+3]=cls
    }
    g.deleteAttribute('aMat');g.setAttribute('aMask',new T.BufferAttribute(m,4))
    this.parts.push(g)
    for(const w of (src.userData.wheels??[]) as {x:number,y:number,z:number}[])this.wheels.push(rotateY?{x:-w.x,y:w.y,z:-w.z}:{...w})
    return g
  }
  limb(rTop:number,rBot:number,x1:number,y1:number,z1:number,x2:number,y2:number,z2:number,color:number,mask:Mask=NONE,segs=7){
    const dx=x2-x1,dy=y2-y1,dz=z2-z1,len=Math.hypot(dx,dy,dz)
    if(len<1e-4)return
    const g=new T.CylinderGeometry(rTop,rBot,len,segs)
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),new T.Vector3(dx/len,dy/len,dz/len)))
    this.add(g,color,(x1+x2)/2,(y1+y2)/2,(z1+z2)/2,mask)
    this.add(new T.SphereGeometry(rTop,6,4),color,x2,y2,z2,mask)
  }
  capsule(r:number,len:number,x:number,y:number,z:number,color:number,mask:Mask=NONE,rx=0,ry=0,rz=0){
    const g=new T.CapsuleGeometry(r,Math.max(.01,len),3,7)
    if(rx)g.rotateX(rx);if(ry)g.rotateY(ry);if(rz)g.rotateZ(rz)
    return this.add(g,color,x,y,z,mask)
  }
  box(w:number,h:number,d:number,x:number,y:number,z:number,color:number,mask:Mask=NONE,rx=0,ry=0,rz=0){
    const g=new T.BoxGeometry(w,h,d)
    if(rx)g.rotateX(rx);if(ry)g.rotateY(ry);if(rz)g.rotateZ(rz)
    return this.add(g,color,x,y,z,mask)
  }
  build(){
    const g=mergeGeometries(this.parts)!
    g.userData.wheels=this.wheels
    for(const p of this.parts)p.dispose()
    g.computeBoundingSphere();g.computeBoundingBox();return g
  }
}

/** Car from walk/car-models, nose turned to +z; police lightbar lenses flash red / blue on uTime. */
function carModel(kind:CarKind,far=false){
  const k=new Kit(),src=buildCarGeometry(kind,{far})
  const red=new T.Color(POLICE_LENS.red),blue=new T.Color(POLICE_LENS.blue)
  const near=(r:number,g:number,b:number,c:T.Color)=>Math.abs(r-c.r)+Math.abs(g-c.g)+Math.abs(b-c.b)<.02
  const car=k.addVehicle(src,Math.PI,kind==='police'?(r,g,b,y)=>y<1.35?0:near(r,g,b,red)?1:near(r,g,b,blue)?-1:0:undefined)
  // Switched lenses must not glow all night while the corresponding signal is off.
  const {aMask,color}=car.attributes,ink=new T.Color()
  for(let i=0;i<aMask.count;i+=3){
    if(aMask.getW(i)!==VEHICLE_MAT.LAMP)continue
    const hex=ink.fromBufferAttribute(color,i).getHex()
    if(hex===CAR_TONES.amber||hex===CAR_TONES.reverse||hex===CAR_TONES.repeater||(!far&&hex===CAR_TONES.brake)){
      for(let j=i;j<i+3;j++)aMask.setY(j,0)
    }
  }
  src.dispose()
  const geometry=k.build();geometry.name=far?`${kind}@far`:kind;return geometry
}

// IDOK-283 / IDOK-1042 两轮车精模（walk/two-wheel-models：国标电动自行车 / 宽体踏板电摩）+ 圆润低面人形骑手替身
function appendEbikeMesh(k:Kit,far:boolean,deliveryBox?:number,style:TwoWheelStyle='ebike',modelId?:TwoWheelModelId,grabRail=deliveryBox===undefined){
  // A takeaway box (or an illegal tail wing) replaces the scooter's U grab rail.
  const src=buildTwoWheelGeometry(style,{paint:0xffffff,far,grabRail,modelId})
  k.addVehicle(src)
  src.dispose()
  // Wheel contact patches for alignWheels() slope matching on ramps/bridges
  k.wheels.push({x:0,y:0,z:-.56},{x:0,y:0,z:.56})
  if(deliveryBox!==undefined){
    // Takeaway box: on the rack of the e-bike, wider and above the grab rail of the scooter (+z forward here).
    const wide=style==='emoto',half=wide?.20:.16,width=wide?.46:.36
    const shape=new T.Shape([
      [-half,-.15],[half,-.15],[half+.02,0],[half,.16],[-half,.16],[-half-.02,0],
    ].map(([z,y])=>new T.Vector2(z,y)))
    const boxGeom=new T.ExtrudeGeometry(shape,{depth:width,steps:1,bevelEnabled:true,bevelThickness:.025,bevelSize:.022,bevelSegments:1,curveSegments:2})
    boxGeom.translate(0,0,-width/2);boxGeom.rotateY(-Math.PI/2)
    const y=wide?.98:.92,z=wide?-.70:-.66
    k.add(boxGeom,deliveryBox,0,y,z)
    k.capsule(.025,width-.02,0,y+.19,z,0x23272b,NONE,0,0,Math.PI/2)
  }
}

// 辅警 2.0 非法改装车模：复用 walk/ebike-mounts.ts 的改装件（加装强光灯/天使眼/大尾翼/金色气瓶避震/改装排气/底盘灯）
function appendIllegalModEbikeMesh(k:Kit,far:boolean,style:TwoWheelStyle='ebike'){
  appendEbikeMesh(k,far,undefined,style,undefined,false)
  const modCfg=far
    ?{headlightTier:2 as const,angelEye:true,angelEyeColor:0x38d9ff,tailWing:true,underglow:true,underglowColor:0xff2ec4}
    :{headlightTier:2 as const,angelEye:true,angelEyeColor:0x38d9ff,tailWing:true,goldShock:true,exhaust:true,underglow:true,underglowColor:0xff2ec4}
  accessories(modCfg,0x1d232b,(joint,geom,color)=>{
    geom.rotateY(Math.PI)
    const cls=accessoryClass(joint,color,[0x38d9ff])
    k.add(geom,color,0,0,0,cls===VEHICLE_MAT.LAMP?LAMP:NONE,cls)
  },style)
}

const BICYCLE_KEY_COLOR=new T.Color(0x5b8a72)
function appendBicycleMesh(k:Kit,far:boolean,rearRack=false){
  if(far){
    for(const z of [-.54,.54]){
      k.add(new T.TorusGeometry(.304,.026,5,10).rotateY(Math.PI/2),tire,0,.33,z)
      k.add(new T.TorusGeometry(.26,.012,4,10).rotateY(Math.PI/2),rim,0,.33,z)
    }
    k.limb(.02,.02,0,.29,-.05,0,.72,-.19,0xffffff,PAINT,5)
    k.limb(.02,.02,0,.64,.43,0,.29,-.05,0xffffff,PAINT,5)
    k.limb(.018,.018,0,.74,.41,0,.58,-.14,0xffffff,PAINT,5)
    k.limb(.02,.02,0,.61,.44,0,.97,.38,0xffffff,PAINT,5)
    k.limb(.014,.014,-.24,.98,.38,.24,.98,.38,rim,NONE,5)
    k.capsule(.05,.18,0,.84,-.22,0x423832,NONE,Math.PI/2)
    k.capsule(.10,.08,0,.83,.56,0xa68963,NONE)
    if(rearRack){
      k.capsule(.075,.28,0,.70,-.48,0x25292d,NONE,Math.PI/2)
      k.limb(.014,.014,0,.70,-.38,0,.33,-.54,0x25292d,NONE,5)
    }
    k.wheels.push({x:0,y:0,z:-.54},{x:0,y:0,z:.54})
    return
  }
  const mesh=vehicleModel('bicycle',0)
  mesh.updateMatrixWorld(true)
  mesh.traverse(obj=>{
    if(!(obj instanceof T.Mesh))return
    const geom=obj.geometry.clone()
    geom.applyMatrix4(obj.matrixWorld)
    k.addColored(geom,Math.PI,(r,g,b)=>{
      const dr=r-BICYCLE_KEY_COLOR.r,dg=g-BICYCLE_KEY_COLOR.g,db=b-BICYCLE_KEY_COLOR.b
      // Tighten match threshold to 0.0005 so only bike frame (#5b8a72) takes paint, preserving basket & chainring
      return dr*dr+dg*dg+db*db<.0005?{color:[1,1,1],mask:PAINT}:{mask:NONE}
    })
    geom.dispose()
  })
  k.wheels.push({x:0,y:0,z:-.54},{x:0,y:0,z:.54})
  if(rearRack){
    // Tubular rear luggage rack & cushioned passenger pad at +Z-forward rear z in [-0.64, -0.34], y ~ 0.70
    for(const s of [-1,1]){
      k.limb(.011,.011,s*.085,.70,-.34,s*.085,.70,-.64,0x2b2e30,NONE,5)
      k.limb(.010,.010,s*.085,.70,-.62,s*.048,.33,-.54,0x2b2e30,NONE,5)
      k.limb(.010,.010,s*.085,.70,-.36,s*.042,.67,-.19,0x2b2e30,NONE,5)
      k.capsule(.016,.065,s*.11,.33,-.54,0x1f2326,NONE,0,0,Math.PI/2)
    }
    k.capsule(.068,.24,0,.72,-.49,0x332c28,NONE,Math.PI/2)
  }
}

type StandinRiderOpts={
  x:number,y:number,z:number,scale?:number,ry?:number,
  jacket:number,pants:number,helmet?:number,hairStyle?:'short'|'pony'|'long',hairTint?:number,
  pose:'ebike'|'child_front'|'rear_passenger'|'bicycle'|'crossbar'
}
function addRoundedStandinRider(k:Kit,o:StandinRiderOpts,far=false){
  const s=o.scale??1,hc=o.hairTint??hair,shoe=0x1e2024
  const tk=new Kit()
  const noHelmHair=0x33261e
  if(o.pose==='child_front'){
    for(const side of [-1,1]){
      tk.limb(.058,.048,side*.08,.48,0,side*.08,.06,0,o.pants)
      tk.capsule(.045,.09,side*.08,.04,.03,shoe,NONE,Math.PI/2)
      tk.limb(.046,.038,side*.16,1.24,0,side*.14,.92,.20,o.jacket)
      tk.add(new T.SphereGeometry(.038,6,4),skin,side*.14,.92,.22)
    }
    tk.capsule(.12,.34,0,1.08,0,o.jacket,NONE,.06)
    tk.capsule(.10,.12,0,.86,0,o.pants)
    tk.add(new T.IcosahedronGeometry(.118,1),skin,0,1.44,.03)
    tk.add(new T.SphereGeometry(.120,8,4,0,Math.PI*2,0,Math.PI*.44),noHelmHair,0,1.48,-.005)
  }else if(o.pose==='rear_passenger'){
    for(const side of [-1,1]){
      tk.limb(.068,.056,side*.12,.86,.02,side*.18,.68,.30,o.pants)
      tk.limb(.054,.044,side*.18,.68,.30,side*.20,.35,.18,o.pants)
      tk.capsule(.048,.11,side*.20,.33,.21,shoe,NONE,Math.PI/2)
      tk.limb(.048,.04,side*.18,1.30,0,side*.20,1.04,.30,o.jacket)
      tk.add(new T.SphereGeometry(.04,6,4),skin,side*.20,1.04,.32)
    }
    tk.capsule(.135,.38,0,1.12,.04,o.jacket,NONE,.10)
    tk.capsule(.115,.14,0,.86,0,o.pants)
    tk.add(new T.IcosahedronGeometry(.122,1),skin,0,1.52,.07)
    if(o.helmet!==undefined){
      tk.add(new T.SphereGeometry(.152,10,5,0,Math.PI*2,0,Math.PI*.56),o.helmet,0,1.55,.06)
      tk.capsule(.028,.15,0,1.54,.19,0x1d2329,NONE,0,0,Math.PI/2)
    }else{
      const hr=o.hairTint??noHelmHair
      tk.add(new T.SphereGeometry(.122,8,4,0,Math.PI*2,0,Math.PI*.44),hr,0,1.56,.045)
      if(o.hairStyle==='pony')tk.capsule(.04,.18,0,1.48,-.12,hr,NONE,-.45)
      else if(o.hairStyle==='long')tk.capsule(.095,.24,0,1.40,-.07,hr,NONE,-.15)
    }
  }else if(o.pose==='crossbar'){
    // Sideways crossbar passenger (local +X faces outward from bike side)
    for(const side of [-1,1]){
      tk.limb(.062,.05,side*.08,.76,0,side*.08,.74,.32,o.pants)
      tk.limb(.05,.04,side*.08,.74,.32,side*.08,.36,.32,o.pants)
      tk.capsule(.045,.1,side*.08,.33,.36,shoe,NONE,Math.PI/2)
      tk.limb(.046,.038,side*.16,1.22,0,side*.14,.92,.20,o.jacket)
    }
    tk.capsule(.125,.36,0,1.06,0,o.jacket,NONE,.06)
    tk.capsule(.105,.12,0,.80,0,o.pants)
    tk.add(new T.IcosahedronGeometry(.118,1),skin,0,1.44,.04)
    tk.add(new T.SphereGeometry(.120,8,4,0,Math.PI*2,0,Math.PI*.44),noHelmHair,0,1.48,.015)
  }else{
    const isBike=o.pose==='bicycle',spread=isBike?.14:.15,handY=isBike?.98:1.12,handZ=isBike?.58:.48,footY=isBike?.36:.32,footZ=isBike?.28:.38
    for(const side of [-1,1]){
      tk.limb(.068,.056,side*.10,.86,0,side*spread,.64,.30,o.pants)
      tk.limb(.054,.044,side*spread,.64,.30,side*spread,footY,footZ,o.pants)
      tk.capsule(.048,.11,side*spread,footY-.02,footZ+.04,shoe,NONE,Math.PI/2)
      tk.limb(.048,.04,side*.19,1.32,.04,side*.24,handY,handZ,o.jacket)
      tk.add(new T.SphereGeometry(.04,6,4),skin,side*.24,handY,handZ+.02)
    }
    tk.capsule(.138,.38,0,1.14,.04,o.jacket,NONE,.16)
    tk.capsule(.118,.14,0,.88,0,o.pants)
    tk.add(new T.IcosahedronGeometry(.124,1),skin,0,1.53,.11)
    if(o.helmet!==undefined){
      tk.add(new T.SphereGeometry(.155,10,5,0,Math.PI*2,0,Math.PI*.56),o.helmet,0,1.56,.095)
      tk.capsule(.032,.16,0,1.545,.225,0x1d2329,NONE,0,0,Math.PI/2)
    }else{
      const hr=o.hairTint??noHelmHair
      tk.add(new T.SphereGeometry(.125,8,4,0,Math.PI*2,0,Math.PI*.43),hr,0,1.57,.07)
      if(o.hairStyle==='pony')tk.capsule(.044,.19,0,1.49,-.085,hr,NONE,-.45)
      else if(o.hairStyle==='long')tk.capsule(.098,.25,0,1.40,-.035,hr,NONE,-.15)
    }
  }
  const g=tk.build()
  if(s!==1)g.scale(s,s,s)
  if(o.ry)g.rotateY(o.ry)
  g.translate(o.x,o.y,o.z)
  k.addColored(g)
  g.dispose()
}

type ScooterStandinOpts={
  subtype:TwoWheelSubtype,violation:TrafficViolation,jacket:number,pants:number,
  helmet?:number,hairStyle?:'short'|'pony'|'long',box?:number,far?:boolean,
  overload?:boolean,illegalMod?:boolean,bikeDouble?:boolean,noHelmet?:boolean,style?:TwoWheelStyle,modelId?:TwoWheelModelId,
}
function scooter(opts:ScooterStandinOpts){
  const k=new Kit(),far=!!opts.far
  const noHelmet=opts.noHelmet??(opts.violation==='no_helmet'||opts.helmet===undefined)
  const driverHelmet=noHelmet?undefined:opts.helmet
  let geom:T.BufferGeometry
  if(opts.subtype==='bicycle'){
    const doubleBike=opts.bikeDouble??opts.violation==='bike_double'
    appendBicycleMesh(k,far,doubleBike)
    addRoundedStandinRider(k,{x:0,y:.03,z:-.22,scale:.93,jacket:opts.jacket,pants:opts.pants,helmet:driverHelmet,hairStyle:opts.hairStyle,pose:'bicycle'},far)
    if(doubleBike){
      // Rear carrier passenger gripping driver's waist cleanly clear of rear wheel and front handlebars
      addRoundedStandinRider(k,{x:0,y:-.04,z:-.50,scale:.88,jacket:0x728795,pants:0x2b2f36,hairStyle:'short',pose:'rear_passenger'},far)
    }
    geom=k.build()
    geom.userData.hasHelmet=driverHelmet!==undefined
    return geom
  }
  const isIllegalMod=opts.illegalMod??opts.violation==='illegal_mod'
  const isOverload=opts.overload??opts.violation==='ebike_overload'
  if(isIllegalMod){
    appendIllegalModEbikeMesh(k,far,opts.style)
  }else{
    appendEbikeMesh(k,far,isOverload?undefined:opts.box,opts.style,opts.modelId)
  }
  if(isOverload){
    addRoundedStandinRider(k,{x:0,y:.27,z:.19,scale:.66,jacket:0xe9c46a,pants:0x2d3340,pose:'child_front'},far)
    addRoundedStandinRider(k,{x:0,y:.02,z:-.16,scale:.94,jacket:opts.jacket,pants:opts.pants,helmet:driverHelmet,hairStyle:opts.hairStyle,pose:'ebike'},far)
    addRoundedStandinRider(k,{x:0,y:.02,z:-.52,scale:.90,jacket:0x8fb4c4,pants:0x262b33,hairStyle:'pony',pose:'rear_passenger'},far)
  }else{
    addRoundedStandinRider(k,{
      x:0,y:0,z:-.23,scale:.94,jacket:opts.jacket,pants:opts.pants,
      helmet:driverHelmet,hairStyle:opts.hairStyle,pose:'ebike',
    },far)
  }
  geom=k.build()
  geom.userData.hasHelmet=driverHelmet!==undefined
  return geom
}

function twoWheelBare(subtype:TwoWheelSubtype,far:boolean,box?:number,rearRack=false,illegalMod=false,style:TwoWheelStyle='ebike',modelId?:TwoWheelModelId){
  const k=new Kit()
  if(subtype==='bicycle')appendBicycleMesh(k,far,rearRack)
  else if(illegalMod)appendIllegalModEbikeMesh(k,far,style)
  else appendEbikeMesh(k,far,box,style,modelId)
  return k.build()
}

// Far pedestrians (one-draw stand-ins behind the rigged near crowd): age and gender read from the
// silhouette — height, stoop, skirt or trousers, grey hair for elders, backpack for students.
type PersonOpts={height?:number,stoop?:number,skirt?:number,hairColor?:number,bag?:'backpack'|'tote'|'shoulder',shoes?:number}
function person(pants:number,style:'short'|'long'|'pony'|'bun'|'bob',opts:PersonOpts={}){
  const k=new Kit(),h=opts.height??1,hc=opts.hairColor??hair,shoe=opts.shoes??0x222224
  k.capsule(.148,.12,0,.90,0,opts.skirt??pants,NONE)
  for(const s of [-1,1]){
    if(opts.skirt===undefined)k.limb(.076,.06,s*.1,.93,0,s*.1,.06,0,pants)
    else k.limb(.058,.045,s*.09,.72,0,s*.09,.06,0,skin)
    k.capsule(.052,.11,s*.1,.04,.04,shoe,NONE,Math.PI/2)
    // Bring shoulder root inward to s*0.165 (embedding inside 0.16 torso capsule) with spherical shoulder cap
    k.add(new T.SphereGeometry(.054,6,4),0xffffff,s*.165,1.38,0,PAINT)
    k.limb(.050,.038,s*.165,1.38,0,s*.25,.86,0,0xffffff,PAINT)
    k.add(new T.SphereGeometry(.04,6,4),skin,s*.25,.82,0)
  }
  if(opts.skirt!==undefined)k.add(new T.CylinderGeometry(.2,.29,.42,8),opts.skirt,0,.66,0)
  k.capsule(.16,.34,0,1.14,0,0xffffff,PAINT)
  k.add(new T.CylinderGeometry(.055,.06,.08,7),skin,0,1.46,0)
  k.add(new T.IcosahedronGeometry(.13,1),skin,0,1.58,0)
  const cap=(ext=.5)=>k.add(new T.SphereGeometry(.145,8,4,0,Math.PI*2,0,Math.PI*ext),hc,0,1.6,-.01)
  if(style==='short')cap()
  if(style==='long'){cap(.55);k.capsule(.10,.26,0,1.42,-.09,hc)}
  if(style==='pony'){cap(.55);k.capsule(.04,.16,0,1.50,-.15,hc,NONE,-.4)}
  if(style==='bun'){cap(.55);k.add(new T.IcosahedronGeometry(.07,0),hc,0,1.7,-.1)}
  if(style==='bob'){cap(.6);k.capsule(.12,.10,0,1.52,-.02,hc,NONE,0,0,Math.PI/2)}
  if(opts.bag==='backpack'){k.capsule(.12,.22,0,1.14,-.18,0x3e4a55);k.capsule(.08,.12,0,1.08,-.23,0x2d3640)}
  if(opts.bag==='tote')k.capsule(.05,.22,.32,.72,0,0xc9b99a)
  if(opts.bag==='shoulder'){k.limb(.02,.02,-.18,1.42,-.08,.24,.88,-.08,0x2b2f33);k.capsule(.06,.16,.27,.86,0,0x5a4232)}
  const g=k.build()
  g.userData.shoeColor=shoe
  if(opts.stoop){g.translate(0,-.9,0);g.rotateX(opts.stoop);g.translate(0,.9,0)}
  if(h!==1)g.scale(h,h,h)
  g.computeBoundingSphere();g.computeBoundingBox()
  return g
}

// IDOK-253 烘焙车身包（/models/traffic-cars.bin）。IDOK-1042 起车流改用 walk/car-models 的桂林街车精模，
// 这里只保留读取函数和类型，给仍在传 carMeshes 的调用方（duty-traffic、脚本）保持接口兼容。
export type CarMesh={name:string,groups:{slot:number,positions:Float32Array}[]}
export async function loadCarMeshes(url='/models/traffic-cars.bin'):Promise<CarMesh[]>{
  const response=await fetch(url);if(!response.ok)throw Error(`traffic cars: ${response.status}`)
  const view=new DataView(await response.arrayBuffer())
  if(String.fromCharCode(...[0,1,2,3].map(i=>view.getUint8(i)))!=='GLCR')throw Error('traffic cars: bad header')
  let at=8;const cars:CarMesh[]=[]
  for(let c=0,count=view.getUint16(6,true);c<count;c++){
    const length=view.getUint8(at++);const name=new TextDecoder().decode(new Uint8Array(view.buffer,at,length));at+=length
    const groups:CarMesh['groups']=[]
    const groupCount=view.getUint16(at,true);at+=2
    for(let g=0;g<groupCount;g++){
      const slot=view.getUint8(at),vertices=view.getUint32(at+1,true);at+=5
      const positions=new Float32Array(vertices*3);for(let i=0;i<positions.length;i++,at+=2)positions[i]=view.getInt16(at,true)/1000
      groups.push({slot,positions})
    }
    cars.push({name,groups})
  }
  return cars
}
export type Variant = {geometry:number,paint:T.Color}
export type TwoWheelVariantPair = {full:Variant,bare:Variant}
type Pool = {ids:number[],weights:number[],paints:{hex:number,w:number}[]}
const pick=<V extends {w:number}>(list:V[],u:number)=>{let total=0;for(const v of list)total+=v.w;u*=total;for(const v of list){if((u-=v.w)<0)return v}return list[list.length-1]}

// Same muted present-day palette as the starter looks (lib/avatar.ts lookPalette tops).
const shirtPaints=[0xe9e7e1,0xeeeae0,0x728795,0xa5bfce,0xacb8a7,0x9b9d99,0x3f5a4c,0x6f8fae,0x9a3f35,0xd8cab0,0x28344a,0x2b2f36].map(hex=>({hex,w:1}))
// Overloaded family rides stay on the national-standard e-bike palette; every other street ride takes its
// own model's 10-colour palette from walk/car-catalog / walk/two-wheel-catalog (IDOK-1042).
const ebikePaints=[[0xeae6dc,26],[0x6e95b8,18],[0x7e8f4e,12],[0xb83b3a,12],[0x383c40,18],[0x5e7680,14]].map(([hex,w])=>({hex,w}))
/** ~55 % of illegal-mod / no-helmet stand-ins get the wide scooter body; deterministic in the actor's (u, v). */
const wideScooter=(u:number,v:number)=>{const h=u*7.31+v*3.17;return h-Math.floor(h)<.88}
const bicyclePaints=[0x5b8a72,0xc96f53,0xd8cfc0,0x5c6e7e].map(hex=>({hex,w:1}))

/** The BatchedMesh holds its own copy; afterwards callers only read bounds and userData (IDOK-481). */
export function releaseSourceGeometry(geometries:T.BufferGeometry[]){
  for(const g of geometries){
    if(!g.boundingBox)g.computeBoundingBox()
    for(const name of Object.keys(g.attributes))g.deleteAttribute(name)
    g.setIndex(null)
  }
}

/** Every vehicle model in one go: seconds on a throttled phone. Pages use trafficModelsSliced(); tests and duty traffic may block. */
export function trafficModels(cars:CarMesh[]=[]){
  const build=buildTrafficModels(cars)
  for(;;){const step=build.next();if(step.done)return step.value}
}
/** Same result, at most about 8 ms per task plus the length of one model (IDOK-781). */
export async function trafficModelsSliced(cars:CarMesh[]=[]){
  const build=buildTrafficModels(cars)
  for(let start=performance.now();;){
    const step=build.next()
    if(step.done)return step.value
    if(performance.now()-start>=8){await nextTask();start=performance.now()}
  }
}
function* buildTrafficModels(cars:CarMesh[]){
  const geometries:T.BufferGeometry[]=[]
  const add=(g:T.BufferGeometry)=>geometries.push(g)-1
  const small=(g:T.BufferGeometry)=>{g.scale(CAR_SCALE,CAR_SCALE,CAR_SCALE);for(const wheel of g.userData.wheels){wheel.x*=CAR_SCALE;wheel.y*=CAR_SCALE;wheel.z*=CAR_SCALE}g.computeBoundingSphere();g.computeBoundingBox();return add(g)}
  void cars // IDOK-1042: baked bodies retired; procedural Guilin street cars below
  // 近处精模（~2600 面），远处（>75 m）换 < 360 面替身；far[geometry] = 替身 id
  const far:Record<number,number>={}
  const carPair=(kind:CarKind)=>{const near=small(carModel(kind));far[near]=small(carModel(kind,true));return near}
  // IDOK-1042 全 33 款桂林街车：每款 1 份近景 + 1 份远景 LOD，每 2 款让出主线程（trafficModelsSliced 每帧 < 8 ms）
  const carIds={} as Record<CarKind,number>
  const geomToCarKind=new Map<number,CarKind>()
  for(let i=0;i<CAR_KINDS.length;i++){
    const kind=CAR_KINDS[i],id=carPair(kind)
    carIds[kind]=id;geomToCarKind.set(id,kind)
    if(i%2===1)yield
  }
  const patrol=carIds.police
  const plainCars=new Set(CAR_KINDS.filter(k=>CAR_CATALOG[k].fixedLivery).map(k=>carIds[k]))

  // E-bike & shared bicycle bare meshes (for near rigged rider-pool) + stand-in rider meshes + >75 m LODs
  yield
  const ebikeBare=add(twoWheelBare('ebike',false)),ebikeFarBare=add(twoWheelBare('ebike',true))
  yield
  const ebikeModBare=add(twoWheelBare('ebike',false,undefined,false,true)),ebikeModFarBare=add(twoWheelBare('ebike',true,undefined,false,true))
  yield
  const bicycleBare=add(twoWheelBare('bicycle',false)),bicycleFarBare=add(twoWheelBare('bicycle',true))
  yield
  const bicycleDoubleBare=add(twoWheelBare('bicycle',false,undefined,true)),bicycleDoubleFarBare=add(twoWheelBare('bicycle',true,undefined,true))

  yield
  const ebikeNoHelmA=add(scooter({subtype:'ebike',violation:'no_helmet',jacket:0x728795,pants:0x2a2c30,hairStyle:'short',noHelmet:true}))
  yield
  const ebikeNoHelmB=add(scooter({subtype:'ebike',violation:'no_helmet',jacket:0x9a3f35,pants:0x28344a,hairStyle:'long',noHelmet:true}))
  yield
  const ebikeOverload=add(scooter({subtype:'ebike',violation:'ebike_overload',jacket:0x5b6c7a,pants:0x2d3340,hairStyle:'short',overload:true,noHelmet:true}))
  yield
  const ebikeOverloadHelm=add(scooter({subtype:'ebike',violation:'ebike_overload',jacket:0x5b6c7a,pants:0x2d3340,helmet:0xf0f0ea,hairStyle:'short',overload:true,noHelmet:false}))
  yield
  const ebikeModFull=add(scooter({subtype:'ebike',violation:'illegal_mod',jacket:0x202733,pants:0x1b1e24,helmet:0x222831,illegalMod:true,noHelmet:false}))
  yield
  const ebikeModNoHelm=add(scooter({subtype:'ebike',violation:'illegal_mod',jacket:0x202733,pants:0x1b1e24,hairStyle:'short',illegalMod:true,noHelmet:true}))
  yield
  const ebikeModOverloadHelm=add(scooter({subtype:'ebike',violation:'ebike_overload',jacket:0x202733,pants:0x1b1e24,helmet:0x222831,illegalMod:true,overload:true,noHelmet:false}))
  yield
  const ebikeModOverloadNoHelm=add(scooter({subtype:'ebike',violation:'ebike_overload',jacket:0x202733,pants:0x1b1e24,hairStyle:'short',illegalMod:true,overload:true,noHelmet:true}))

  yield
  const ebikeFarNoHelm=add(scooter({subtype:'ebike',violation:'no_helmet',jacket:0x728795,pants:0x2a2c30,hairStyle:'short',noHelmet:true,far:true}))
  yield
  const ebikeFarOverload=add(scooter({subtype:'ebike',violation:'ebike_overload',jacket:0x5b6c7a,pants:0x2d3340,hairStyle:'short',overload:true,noHelmet:true,far:true}))
  yield
  const ebikeFarOverloadHelm=add(scooter({subtype:'ebike',violation:'ebike_overload',jacket:0x5b6c7a,pants:0x2d3340,helmet:0xf0f0ea,hairStyle:'short',overload:true,noHelmet:false,far:true}))
  yield
  const ebikeModFarFull=add(scooter({subtype:'ebike',violation:'illegal_mod',jacket:0x202733,pants:0x1b1e24,helmet:0x222831,illegalMod:true,noHelmet:false,far:true}))
  yield
  const ebikeModFarNoHelm=add(scooter({subtype:'ebike',violation:'illegal_mod',jacket:0x202733,pants:0x1b1e24,hairStyle:'short',illegalMod:true,noHelmet:true,far:true}))
  yield
  const ebikeModFarOverloadHelm=add(scooter({subtype:'ebike',violation:'ebike_overload',jacket:0x202733,pants:0x1b1e24,helmet:0x222831,illegalMod:true,overload:true,noHelmet:false,far:true}))
  yield
  const ebikeModFarOverloadNoHelm=add(scooter({subtype:'ebike',violation:'ebike_overload',jacket:0x202733,pants:0x1b1e24,hairStyle:'short',illegalMod:true,overload:true,noHelmet:true,far:true}))

  // IDOK-1042 宽体踏板电摩违章变体：素车 / 非法改装，戴盔 / 不戴盔，近景 + 远景
  yield
  const emotoBare=add(twoWheelBare('ebike',false,undefined,false,false,'emoto')),emotoFarBare=add(twoWheelBare('ebike',true,undefined,false,false,'emoto'))
  yield
  const emotoModBare=add(twoWheelBare('ebike',false,undefined,false,true,'emoto')),emotoModFarBare=add(twoWheelBare('ebike',true,undefined,false,true,'emoto'))
  yield
  const emotoNoHelm=add(scooter({subtype:'ebike',violation:'no_helmet',jacket:0x9a3f35,pants:0x28344a,hairStyle:'long',noHelmet:true,style:'emoto'}))
  yield
  const emotoModFull=add(scooter({subtype:'ebike',violation:'illegal_mod',jacket:0x202733,pants:0x1b1e24,helmet:0x222831,illegalMod:true,noHelmet:false,style:'emoto'}))
  yield
  const emotoModNoHelm=add(scooter({subtype:'ebike',violation:'illegal_mod',jacket:0x202733,pants:0x1b1e24,hairStyle:'short',illegalMod:true,noHelmet:true,style:'emoto'}))
  yield
  const emotoFarNoHelm=add(scooter({subtype:'ebike',violation:'no_helmet',jacket:0x9a3f35,pants:0x28344a,hairStyle:'long',noHelmet:true,far:true,style:'emoto'}))
  yield
  const emotoModFarFull=add(scooter({subtype:'ebike',violation:'illegal_mod',jacket:0x202733,pants:0x1b1e24,helmet:0x222831,illegalMod:true,noHelmet:false,far:true,style:'emoto'}))
  yield
  const emotoModFarNoHelm=add(scooter({subtype:'ebike',violation:'illegal_mod',jacket:0x202733,pants:0x1b1e24,hairStyle:'short',illegalMod:true,noHelmet:true,far:true,style:'emoto'}))

  // IDOK-1042 全 11 款街面广西两轮车（除共享车）：每款素车 + 常规戴盔替身，近景 + 远景；
  // 夹克 / 头盔 / 发型按车型轮换，外卖款 emoto_delivery 自带外卖箱不再重复加 box。
  const STREET_TW=TWO_WHEEL_MODELS.filter(m=>m!=='ebike_shared')
  const twBare={} as Record<TwoWheelModelId,number>,twHelm={} as Record<TwoWheelModelId,number>
  const geomToTwModel=new Map<number,TwoWheelModelId>()
  const twLooks=[
    {jacket:0x465460,pants:0x2d3340,helmet:0xf0f0ea,hairStyle:'short'},
    {jacket:0x3f5a4c,pants:0x2b2f36,helmet:0xd8423a,hairStyle:'pony'},
    {jacket:0x728795,pants:0x2a2c30,helmet:0x2b2f36,hairStyle:'short'},
    {jacket:0x9a3f35,pants:0x28344a,helmet:0xe6b235,hairStyle:'long'},
    {jacket:0x6f8fae,pants:0x2d3340,helmet:0x4b7496,hairStyle:'pony'},
    {jacket:0x8a8f98,pants:0x252a30,helmet:0xe9e7e1,hairStyle:'short'},
  ] as const
  for(let i=0;i<STREET_TW.length;i++){
    const m=STREET_TW[i],style=twoWheelBaseStyle(m),look=twLooks[i%twLooks.length]
    const bare=add(twoWheelBare('ebike',false,undefined,false,false,style,m))
    twBare[m]=bare;far[bare]=add(twoWheelBare('ebike',true,undefined,false,false,style,m))
    yield
    const helm=add(scooter({subtype:'ebike',violation:'none',...look,noHelmet:false,style,modelId:m}))
    twHelm[m]=helm;geomToTwModel.set(helm,m)
    far[helm]=add(scooter({subtype:'ebike',violation:'none',...look,noHelmet:false,style,modelId:m,far:true}))
    yield
  }

  yield
  const bikeSoloHelmA=add(scooter({subtype:'bicycle',violation:'none',jacket:0xe9e7e1,pants:0x2d3340,helmet:0xf0f0ea,hairStyle:'short',noHelmet:false}))
  yield
  const bikeSoloHelmB=add(scooter({subtype:'bicycle',violation:'none',jacket:0x6f8fae,pants:0x2a2c30,helmet:0x4b7496,hairStyle:'pony',noHelmet:false}))
  yield
  const bikeSoloNoHelmA=add(scooter({subtype:'bicycle',violation:'no_helmet',jacket:0xe9e7e1,pants:0x2d3340,hairStyle:'short',noHelmet:true}))
  yield
  const bikeSoloNoHelmB=add(scooter({subtype:'bicycle',violation:'no_helmet',jacket:0x6f8fae,pants:0x2a2c30,hairStyle:'pony',noHelmet:true}))
  yield
  const bikeDoubleHelm=add(scooter({subtype:'bicycle',violation:'bike_double',jacket:0xa5bfce,pants:0x2d3340,helmet:0xf0f0ea,hairStyle:'short',bikeDouble:true,noHelmet:false}))
  yield
  const bikeDoubleNoHelm=add(scooter({subtype:'bicycle',violation:'bike_double',jacket:0xa5bfce,pants:0x2d3340,hairStyle:'short',bikeDouble:true,noHelmet:true}))

  yield
  const bikeFarSoloHelm=add(scooter({subtype:'bicycle',violation:'none',jacket:0xe9e7e1,pants:0x2d3340,helmet:0xf0f0ea,hairStyle:'short',noHelmet:false,far:true}))
  yield
  const bikeFarSoloNoHelm=add(scooter({subtype:'bicycle',violation:'no_helmet',jacket:0xe9e7e1,pants:0x2d3340,hairStyle:'short',noHelmet:true,far:true}))
  yield
  const bikeFarDoubleHelm=add(scooter({subtype:'bicycle',violation:'bike_double',jacket:0xa5bfce,pants:0x2d3340,helmet:0xf0f0ea,hairStyle:'short',bikeDouble:true,noHelmet:false,far:true}))
  yield
  const bikeFarDoubleNoHelm=add(scooter({subtype:'bicycle',violation:'bike_double',jacket:0xa5bfce,pants:0x2d3340,hairStyle:'short',bikeDouble:true,noHelmet:true,far:true}))

  Object.assign(far,{
    [ebikeBare]:ebikeFarBare,[ebikeModBare]:ebikeModFarBare,[bicycleBare]:bicycleFarBare,[bicycleDoubleBare]:bicycleDoubleFarBare,
    [ebikeNoHelmA]:ebikeFarNoHelm,[ebikeNoHelmB]:ebikeFarNoHelm,
    [ebikeOverload]:ebikeFarOverload,[ebikeOverloadHelm]:ebikeFarOverloadHelm,
    [ebikeModFull]:ebikeModFarFull,[ebikeModNoHelm]:ebikeModFarNoHelm,
    [ebikeModOverloadHelm]:ebikeModFarOverloadHelm,[ebikeModOverloadNoHelm]:ebikeModFarOverloadNoHelm,
    [bikeSoloHelmA]:bikeFarSoloHelm,[bikeSoloHelmB]:bikeFarSoloHelm,
    [bikeSoloNoHelmA]:bikeFarSoloNoHelm,[bikeSoloNoHelmB]:bikeFarSoloNoHelm,
    [bikeDoubleHelm]:bikeFarDoubleHelm,[bikeDoubleNoHelm]:bikeFarDoubleNoHelm,
    [emotoBare]:emotoFarBare,[emotoModBare]:emotoModFarBare,
    [emotoNoHelm]:emotoFarNoHelm,
    [emotoModFull]:emotoModFarFull,[emotoModNoHelm]:emotoModFarNoHelm,
  })

  const grey=0xb8b5ae,white=0xdcd9d2
  const people=[
    add(person(0x22262e,'short')),                                          // 青年男
    add(person(0x6b5a48,'long',{bag:'shoulder'})),                          // 青年女
    add(person(0x3a4250,'pony',{skirt:0x2b3240})),                          // 青年女，裙装
    add(person(0x2b2d33,'short',{height:.88,bag:'backpack',shoes:0xe9e7e1})), // 学生
    add(person(0x2b3a5a,'pony',{height:.86,bag:'backpack',shoes:0xe9e7e1})),  // 女学生
    add(person(0x8f8a80,'short',{bag:'tote'})),                             // 中年男
    add(person(0x4a4038,'bob',{bag:'tote'})),                               // 中年女
    add(person(0x5a5650,'short',{height:.95,stoop:.12,hairColor:white})),   // 老年男
    add(person(0x3d3a44,'bun',{height:.93,stoop:.1,hairColor:grey,bag:'tote'})), // 老年女
  ]
  // IDOK-1042 街面权重全部取目录 street：车-flow 全 32 款非警车，路边停放排除警车 / 轻卡 / 栏板微卡 / 观光中巴 / 工程皮卡
  const streetKinds=CAR_KINDS.filter(k=>k!=='police')
  const parkedKinds=streetKinds.filter(k=>k!=='truck'&&k!=='truck_flatbed'&&k!=='minibus_tour'&&k!=='pickup_util')
  const pools:Record<'car'|'scooter'|'person'|'parked',Pool>={
    parked:{ids:parkedKinds.map(k=>carIds[k]),weights:parkedKinds.map(k=>CAR_CATALOG[k].street),paints:[]},
    car:{ids:streetKinds.map(k=>carIds[k]),weights:streetKinds.map(k=>CAR_CATALOG[k].street),paints:[]},
    scooter:{ids:STREET_TW.map(m=>twHelm[m]),weights:STREET_TW.map(m=>TWO_WHEEL_CATALOG[m].street),paints:[]},
    person:{ids:people,weights:[4,3,2,2,2,3,3,2,2],paints:shirtPaints},
  }
  const plain=new T.Color(1,1,1)
  const variant=(kind:keyof typeof pools,u:number,v:number):Variant=>{
    const pool=pools[kind],geometry=pick(pool.ids.map((id,i)=>({id,w:pool.weights[i]})),u).id
    if(kind==='car'||kind==='parked'){
      const carKind=geomToCarKind.get(geometry)??'sedan'
      return {geometry,paint:plainCars.has(geometry)?plain:new T.Color(pickCarPaint(carKind,v).hex)}
    }
    if(kind==='scooter')return {geometry,paint:new T.Color(pickTwoWheelPaint(geomToTwModel.get(geometry)??'ebike_std',v).hex)}
    return {geometry,paint:new T.Color(pick(pool.paints,v).hex)}
  }
  const modPaints=[0x1f2530,0x209c8e,0x9b2a26,0x28344a].map(hex=>({hex,w:1}))
  const twoWheelVariant=(
    subtype:TwoWheelSubtype,
    violation:TrafficViolation,
    u:number,
    v:number,
    noHelmet?:boolean,
    violations?:readonly ActiveTrafficViolation[],
  ):TwoWheelVariantPair=>{
    const has=(k:ActiveTrafficViolation)=>violation===k||Boolean(violations?.includes(k))
    const resolvedNoHelmet=noHelmet!==undefined?noHelmet:has('no_helmet')
    if(subtype==='bicycle'){
      const paint=new T.Color(pick(bicyclePaints,v).hex)
      const dbl=has('bike_double')
      const fullGeom=dbl
        ?(resolvedNoHelmet?bikeDoubleNoHelm:bikeDoubleHelm)
        :(resolvedNoHelmet?(u<.5?bikeSoloNoHelmA:bikeSoloNoHelmB):(u<.5?bikeSoloHelmA:bikeSoloHelmB))
      return {full:{geometry:fullGeom,paint},bare:{geometry:dbl?bicycleDoubleBare:bicycleBare,paint}}
    }
    const isIllegalMod=has('illegal_mod')
    const isOverload=has('ebike_overload')
    // Overloaded family rides stay on the national-standard e-bike; everything else mixes in wide scooters.
    const wide=!isOverload&&wideScooter(u,v)
    if(isIllegalMod){
      const paint=new T.Color(pick(modPaints,v).hex)
      if(wide)return {full:{geometry:resolvedNoHelmet?emotoModNoHelm:emotoModFull,paint},bare:{geometry:emotoModBare,paint}}
      const fullGeom=isOverload
        ?(resolvedNoHelmet?ebikeModOverloadNoHelm:ebikeModOverloadHelm)
        :(resolvedNoHelmet?ebikeModNoHelm:ebikeModFull)
      return {full:{geometry:fullGeom,paint},bare:{geometry:ebikeModBare,paint}}
    }
    if(isOverload){
      const paint=new T.Color(pick(ebikePaints,v).hex)
      return {full:{geometry:resolvedNoHelmet?ebikeOverload:ebikeOverloadHelm,paint},bare:{geometry:ebikeBare,paint}}
    }
    // IDOK-1042 街面自然混流：确定性散列选车型（~90 % 各类广西电摩 + ~10 % 新国标电自），每款专属 10 色取色；
    // 违规无头盔常规车保留原变体几何，也按同样比例从车型 10 色取色。
    const h=(u*13.37+v*5.71)%1
    const modelId=pickTwoWheelModel(h)
    const paint=new T.Color(pickTwoWheelPaint(modelId,v).hex)
    if(resolvedNoHelmet){
      if(wide)return {full:{geometry:emotoNoHelm,paint},bare:{geometry:emotoBare,paint}}
      return {full:{geometry:u<.5?ebikeNoHelmA:ebikeNoHelmB,paint},bare:{geometry:ebikeBare,paint}}
    }
    return {full:{geometry:twHelm[modelId],paint},bare:{geometry:twBare[modelId],paint}}
  }
  return {geometries,variant,twoWheelVariant,police:patrol,far}
}

/** Layered vehicle material for the traffic BatchedMesh (aMask = paint, lamp, flash, class). */
export function trafficMaterial(){
  return createVehicleMaterial({batched:true})
}
