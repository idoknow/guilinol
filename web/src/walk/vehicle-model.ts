import {EBIKE_AXLES} from './two-wheel-ground'
import {accessories,cowlLamp,STOCK_SCREENS,steeringZ,stockWindscreen} from './ebike-mounts'
import type {EbikeModLook} from './ebike-mods'
import {createBurnoutSmoke} from './burnout-smoke'
import * as T from 'three'
import {CAR_SCALE} from '../drive/scale'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {VEHICLE_MAT,createVehicleMaterial,vehicleMaterial} from '../look/vehicle-material'
import {finishPart,mirrorX} from './vehicle-parts'
import {WALK_SEDAN_PAINTS,buildCarGeometry,buildCarWheel,carCaliper,carLayout,type CarKind} from './car-models'
import {accessoryClass,buildTwoWheelGeometry,ebikeBodyStyleFor,twoWheelBaseStyle,type TwoWheelStyle,type TwoWheelModelId} from './two-wheel-models'
import {SHIELD_LAMP,shieldPoint} from './scooter-shield'
import type {TwoWheelHeadlightMode} from './ebike-state-coupling'
import {
  LIGHT_PALETTE,
  buildLampClusterGeometry,
  createHeadlightBeamRig,
  createLampClusterMaterial,
  type HeadlightBeamProbe,
  type LampDef,
} from './vehicle-lights'

// IDOK-1042: every static vehicle (cars, e-bikes, bicycles, boats) shares the layered vehicle material; each
// geometry carries position / normal / color / aMat so net-players can swap geometries on one mesh safely.
const material=vehicleMaterial()
const cache=new Map<string,T.BufferGeometry>()
const glassCache=new Map<string,T.BufferGeometry>()
const screenMaterials:Partial<Record<'clear'|'tinted',T.MeshStandardMaterial>>={}
/** Shared translucent windscreen material for parked bikes (clear 0.36 / tinted 0.62 opacity, both faces modelled). */
function windscreenMaterial(clear:boolean){
  const kind=clear?'clear':'tinted'
  if(!screenMaterials[kind])screenMaterials[kind]=new T.MeshStandardMaterial({vertexColors:true,transparent:true,opacity:clear?.36:.62,depthWrite:false,roughness:.06,metalness:.15})
  return screenMaterials[kind]
}
const upAxis=new T.Vector3(0,1,0),dirVec=new T.Vector3(),qTmp=new T.Quaternion()
let crankGeom:T.BufferGeometry|null=null

function paintGeom(shape:T.BufferGeometry,color:number,x:number,y:number,z:number){
  shape.translate(x,y,z)
  return finishPart(shape,color,VEHICLE_MAT.PLAIN)
}

function getBicycleCrank(){
  if(!crankGeom){
    const parts=[
      paintGeom(new T.CylinderGeometry(.014,.014,.15,6).rotateZ(Math.PI/2),0xb8bec2,0,0,0),
      paintGeom(new T.BoxGeometry(.016,.16,.026),0xb8bec2,-.068,.075,0),
      paintGeom(new T.BoxGeometry(.085,.024,.068),0x2b2e30,-.115,.15,0),
      paintGeom(new T.BoxGeometry(.016,.16,.026),0xb8bec2,.068,-.075,0),
      paintGeom(new T.BoxGeometry(.085,.024,.068),0x2b2e30,.115,-.15,0),
    ]
    crankGeom=mergeGeometries(parts);for(const p of parts)p.dispose()
  }
  return crankGeom
}

export interface StaticBikeVisualOptions extends EbikeModLook {
  paintColor?: number
  underglow?: boolean
  underglowColor?: number
  angelEye?: boolean
  angelEyeColor?: number
  goldShock?: boolean
  tailWing?: boolean
  exhaust?: boolean
  windshield?: 'none' | 'clear' | 'tinted'
  topbox?: 'none' | 'commuter' | 'delivery'
  headlightTier?: 0 | 1 | 2
  /** National-standard e-bike or wide scooter body; default follows the paint slot (shared bikes: always 'ebike'). */
  bodyStyle?: TwoWheelStyle
  /** One of the twelve catalogue bodies; shared bikes are always locked to 'ebike_shared'. */
  modelId?: TwoWheelModelId
}

export type {TwoWheelStyle}
export {ebikeBodyStyleFor}

export function vehicleModel(kind:string,paint=0,options?:{shared?:boolean;distant?:boolean;kickstand?:boolean;visual?:StaticBikeVisualOptions;carKind?:CarKind}){
  const isSharedBike=kind==='shared_bike'||(kind==='bike'&&!!options?.shared)
  const effectiveKind=isSharedBike?'shared_bike':kind
  const vis=effectiveKind==='bike'?options?.visual:undefined
  const modelId:TwoWheelModelId|undefined=effectiveKind==='bike'||isSharedBike?(isSharedBike?'ebike_shared':vis?.modelId):undefined
  const visKey=vis
    ? `:${vis.paintColor??''}:${vis.windshield??'none'}:${vis.topbox??'none'}:${vis.goldShock?1:0}:${vis.tailWing?1:0}:${vis.exhaust?1:0}:${vis.angelEye?(vis.angelEyeColor??1):0}:${vis.underglow?(vis.underglowColor??1):0}:${vis.headlightTier??0}:${vis.rim??''}${vis.tire??''}${vis.brake??''}${vis.wrap??''}${vis.demonEye?1:0}${vis.bars??''}`
    : ''
  const bodyStyle:TwoWheelStyle|undefined=effectiveKind==='bike'||isSharedBike?(isSharedBike?'ebike':vis?.bodyStyle??ebikeBodyStyleFor(paint)):undefined
  const key=effectiveKind+paint+visKey+(bodyStyle?`:${bodyStyle}`:'')+(modelId?`:${modelId}`:'')+(options?.carKind?`:${options.carKind}`:'')+(options?.distant?':far':'')
  if(effectiveKind==='car'){
    if(!cache.has(key)){
      const g=buildCarGeometry(options?.carKind??'sedan',{paint:WALK_SEDAN_PAINTS[((paint%4)+4)%4]})
      g.scale(CAR_SCALE,CAR_SCALE,CAR_SCALE);g.computeBoundingSphere();g.computeBoundingBox();cache.set(key,g)
    }
    const mesh=new T.Mesh(cache.get(key),material);mesh.name=kind;mesh.userData.paint=paint;return mesh
  }
  if(!cache.has(key)){
    const parts:T.BufferGeometry[]=[],glass:T.BufferGeometry[]=[]
    function part(shape:T.BufferGeometry,color:number,x:number,y:number,z:number){parts.push(paintGeom(shape,color,x,y,z))}
    function box(width:number,height:number,depth:number,x:number,y:number,z:number,color:number){part(new T.BoxGeometry(width,height,depth),color,x,y,z)}
    function tube(r:number,x1:number,y1:number,z1:number,x2:number,y2:number,z2:number,color:number,segs=6){
      const dx=x2-x1,dy=y2-y1,dz=z2-z1,len=Math.hypot(dx,dy,dz);if(len<1e-4)return
      const g=new T.CylinderGeometry(r,r,len,segs)
      qTmp.setFromUnitVectors(upAxis,dirVec.set(dx/len,dy/len,dz/len));g.applyQuaternion(qTmp)
      part(g,color,(x1+x2)/2,(y1+y2)/2,(z1+z2)/2)
    }
    if(effectiveKind==='bike'||isSharedBike){
      const color=isSharedBike?EBIKE_SHARED_COLOR:staticWrapColor(vis?.paintColor??EBIKE_STOCK_PAINTS[((paint%4)+4)%4],vis?.wrap)
      // A top box or tail wing replaces the scooter's U grab rail; shared bikes get their own identifiers.
      const grabRail=!vis||!((vis.topbox&&vis.topbox!=='none')||vis.tailWing)
      parts.push(buildTwoWheelGeometry(bodyStyle??'ebike',{paint:color,far:options?.distant,shared:isSharedBike,grabRail,modelId,stockScreen:false}))
      // Windscreens (alpha < 1) go to a separate translucent child mesh; everything else merges into the body.
      if(vis)accessories(vis,color,(joint,geom,tint,alpha)=>(alpha<1?glass:parts).push(finishPart(geom,tint,accessoryClass(joint,tint,[vis.angelEyeColor??0x6ce8ff]))),bodyStyle,modelId)
      else if(!options?.distant){const ws=stockWindscreen(modelId);if(ws)glass.push(finishPart(ws,0xd4eef8,VEHICLE_MAT.GLASS))}
    }else if(effectiveKind==='bicycle'){
      // Guilin muted city palette (sage, terracotta, linen ivory, karst slate) — no commercial bike-share brand colors or logos.
      const frameColor=[0x5b8a72,0xc96f53,0xd8cfc0,0x5c6e7e][paint%4]
      const alloy=0xb8bec2,dark=0x2b2e30,saddle=0x423832,basket=0x6f7577,rattan=0xa68963
      for(const z of [-.54,.54]){
        part(new T.TorusGeometry(.304,.026,7,18).rotateY(Math.PI/2),dark,0,.33,z)
        part(new T.TorusGeometry(.272,.011,6,18).rotateY(Math.PI/2),alloy,0,.33,z)
        part(new T.CylinderGeometry(.024,.024,.072,8).rotateZ(Math.PI/2),alloy,0,.33,z)
        for(let s=0;s<4;s++)part(new T.CylinderGeometry(.005,.005,.53,4).rotateX(s*Math.PI/4),0xa5acb0,0,.33,z)
      }
      part(new T.TorusGeometry(.336,.016,5,12,Math.PI*.78).rotateY(Math.PI/2).rotateX(-.22),frameColor,0,.33,.54)
      part(new T.CylinderGeometry(.032,.032,.09,8).rotateZ(Math.PI/2),alloy,0,.29,.05)
      tube(.020,0,.61,-.44,0,.79,-.40,frameColor,7)
      box(.095,.026,.034,0,.61,-.44,frameColor)
      for(const side of [-1,1]){
        tube(.013,side*.038,.61,-.44,side*.044,.33,-.54,frameColor,6)
        tube(.011,side*.036,.29,.05,side*.044,.33,.54,frameColor,5)
        tube(.011,side*.032,.67,.17,side*.044,.33,.54,frameColor,5)
      }
      tube(.017,0,.29,.05,0,.72,.19,frameColor,7)
      tube(.013,0,.72,.19,0,.82,.22,alloy,6)
      tube(.019,0,.64,-.43,0,.29,.05,frameColor,7)
      tube(.016,0,.74,-.41,0,.58,.14,frameColor,7)
      box(.15,.048,.25,0,.835,.22,saddle);box(.075,.038,.10,0,.832,.10,saddle)
      tube(.014,0,.79,-.40,0,.97,-.38,alloy,6);tube(.014,0,.97,-.38,0,.98,-.42,alloy,6)
      tube(.013,-.16,.98,-.42,.16,.98,-.42,alloy,6)
      for(const side of [-1,1]){
        tube(.013,side*.16,.98,-.42,side*.28,.99,-.35,alloy,6)
        tube(.019,side*.20,.984,-.395,side*.29,.992,-.345,saddle,6)
      }
      part(new T.CylinderGeometry(.022,.022,.018,8),0xd4b46a,.13,1.005,-.42)
      part(new T.CylinderGeometry(.082,.082,.012,12).rotateZ(Math.PI/2),0x676c70,.048,.29,.05)
      tube(.008,.048,.36,.05,.048,.35,.54,0x525659,4)
      // Front wire basket
      box(.08,.022,.10,0,.75,-.47,alloy)
      box(.26,.018,.19,0,.74,-.56,rattan)
      for(const ry of [.83,.92]){
        const spread=ry>.88?1:.93
        for(const side of [-1,1]){
          box(.014,.014,.22*spread,side*.15*spread,ry,-.56,basket)
          box(.30*spread,.014,.014,0,ry,-.56+side*.11*spread,basket)
        }
      }
      for(const sx of [-1,1])for(const sz of [-1,1])tube(.008,sx*.13,.74,-.56+sz*.095,sx*.15,.92,-.56+sz*.11,basket,4)
      for(const side of [-1,1]){
        tube(.007,0,.74,-.56+side*.095,0,.92,-.56+side*.11,basket,4)
        tube(.007,side*.13,.74,-.56,side*.15,.92,-.56,basket,4)
      }
    }else if(kind==='raft'||kind==='freeRaft'){
      for(let pole=-3;pole<=3;pole++)part(new T.CylinderGeometry(.1,.12,4.3,8).rotateX(Math.PI/2),0xae905b,pole*.19,.1,0)
      box(1.1,.26,.46,0,.33,0,0x72573e)
    }else if(kind==='rowboat'){
      // Four-Lakes wooden rowboat: 3.40 m x 1.34 m (<= 1.35 m), gunwale/oar top 0.413 m (<= 0.52 m roof even with wave roll), 1 draw call.
      box(.88,.12,1.96,0,.02,0,0x6b4d35)
      box(.64,.12,.62,0,.06,-1.24,0x6b4d35)
      box(.68,.12,.56,0,.06,1.21,0x6b4d35)
      box(.32,.18,.30,0,.17,-1.55,0x856242)
      box(.34,.06,.18,0,.29,-1.61,0xa54032)
      box(.48,.20,.42,0,.16,1.49,0x856242)
      box(.78,.04,1.90,0,.10,0,0xb8956c)
      for(const side of [-1,1]){
        box(.09,.30,1.96,side*.54,.21,0,0x96704c)
        part(new T.BoxGeometry(.09,.28,.76).rotateY(side*.34),0x96704c,side*.41,.22,-1.24)
        part(new T.BoxGeometry(.09,.28,.72).rotateY(-side*.30),0x96704c,side*.43,.22,1.22)
        box(.11,.04,1.98,side*.55,.37,0,0xc4a47a)
        part(new T.BoxGeometry(.05,.045,1.68).rotateY(-side*.04),0xc9ab81,side*.60,.39,.14)
        box(.10,.035,.36,side*.62,.39,.86,0xa54032)
      }
      box(1.04,.08,.36,0,.24,.06,0x72573e)
      box(.92,.07,.30,0,.23,-.68,0x72573e)
    }else if(kind==='boat' && paint===1){
      box(2.2,.34,5.8,0,.16,0,0xf2efe6)
      box(1.96,.49,4.95,0,.58,.04,0x72868b)
      for(const side of [-1,1])for(const station of [-2,-1,0,1,2])box(.06,.49,.07,side*.99,.58,station,0xf2efe6)
      box(2.2,.12,5.3,0,.87,0,0xf5f1e9)
      for(const side of [-1,1])for(const station of [-2,0,2])box(.06,.80,.06,side*.94,1.33,station,0xffeee6)
      box(2.23,.11,4.8,0,1.78,0,0xd799ab)
    }else{
      box(2.2,.38,5.8,0,.13,0,0xe9e6dd);box(1.95,.12,5.4,0,.37,0,0x95724e)
      box(1.4,.28,.42,0,.58,0,0x72573e)
      for(const side of [-1,1])for(const z of [-1.9,0,1.9])box(.11,1.19,.11,side*.88,1.01,z,0xa54032)
      for(const side of [-1,1])part(new T.BoxGeometry(1.25,.12,4.8).rotateZ(-side*.22),0x61666a,side*.58,1.7,0)
    }
    cache.set(key,mergeGeometries(parts));for(const part of parts)part.dispose()
    if(glass.length){glassCache.set(key,mergeGeometries(glass));for(const part of glass)part.dispose()}
  }
  const mesh=new T.Mesh(cache.get(key),material);mesh.name=kind==='shared_bike'?'bike':kind;mesh.userData.paint=paint;mesh.userData.shared=isSharedBike;mesh.userData.vehicleType=isSharedBike?'shared':kind==='bike'?'normal':kind
  if(bodyStyle)mesh.userData.bodyStyle=bodyStyle
  const screen=glassCache.get(key)
  if(screen){
    // Translucent windscreen: +1 draw call only on bikes that carry one.
    const glassMesh=new T.Mesh(screen,windscreenMaterial(vis?.windshield!=='tinted'))
    glassMesh.name='bike-windscreen';glassMesh.renderOrder=2
    mesh.add(glassMesh)
  }
  if(effectiveKind==='bicycle'){
    const crank=new T.Mesh(getBicycleCrank(),material)
    crank.name='Crank';crank.position.set(0,.29,.05)
    mesh.add(crank)
  }
  return mesh
}

// IDOK-1042: car bodies, wheels and calipers live in ./car-models (lofted Guilin street sedan, layered material).
export type EbikeModPreset = 'stock' | 'ghostfire' | 'neon'
export type EbikeVehicleKind = 'normal' | 'shared'

export interface EbikeModConfig extends EbikeModLook {
  preset: EbikeModPreset
  paintColor?: number
  underglow: boolean
  underglowColor: number
  angelEye: boolean
  angelEyeColor: number
  goldShock: boolean
  tailWing: boolean
  exhaust: boolean
  windshield?: 'none' | 'clear' | 'tinted'
  topbox?: 'none' | 'commuter' | 'delivery'
  headlightTier?: 0 | 1 | 2
  /** Switches the ridden body when given (shared bikes always stay 'ebike'). */
  bodyStyle?: TwoWheelStyle
}

export const EBIKE_SHARED_COLOR = 0x5e7680
/** Paint finish (roughness, metalness) per wrap; gloss keeps the class table. */
const WRAP_FINISH: Record<NonNullable<EbikeModConfig['wrap']>, [number, number]> = {gloss: [-1, -1], matte: [.82, 0], chrome: [.08, .95], chameleon: [.22, .6]}
/** Parked bikes are vertex-coloured (no wrap shader): chrome reads as a brighter paint, chameleon holds its mid-flip violet. */
function staticWrapColor(hex: number, wrap?: EbikeModConfig['wrap']) { return wrap === 'chameleon' ? new T.Color().setHSL(.66, .82, .3).getHex() : wrap === 'chrome' ? new T.Color(hex).lerp(_white, .3).getHex() : hex }
const _white = new T.Color(0xffffff), _smokeAt = new T.Vector3(), _smokeBack = new T.Vector3()
const FRONT_AXLE_Z = -.66

export const EBIKE_MOD_PRESETS: Record<EbikeModPreset, EbikeModConfig> = {
  stock: {
    preset: 'stock',
    underglow: false,
    underglowColor: 0x3ad6c8,
    angelEye: false,
    angelEyeColor: 0x72ecff,
    goldShock: false,
    tailWing: false,
    exhaust: false,
  },
  ghostfire: {
    preset: 'ghostfire',
    paintColor: 0x5c2e8a,
    underglow: true,
    underglowColor: 0xc84bff,
    angelEye: true,
    angelEyeColor: 0xff4c9a,
    goldShock: true,
    tailWing: true,
    exhaust: true,
  },
  neon: {
    preset: 'neon',
    paintColor: 0x266c7a,
    underglow: true,
    underglowColor: 0x3ef0d8,
    angelEye: true,
    angelEyeColor: 0x58f7ff,
    goldShock: true,
    tailWing: true,
    exhaust: true,
  },
}

const EBIKE_STOCK_PAINTS = [0xf3f1e9, 0x99c9de, 0xe4afbb, 0x383c40] as const

export interface TwoWheelRigState {
  pos: T.Vector3
  heading: number
  groundPitch: number
  longPitch?: number
  lean: number
  wheelie: number
  steerInput: number
  speed: number
  pedalPhase?: number
  braking?: boolean
  brakeLight?: boolean
  crashRoll?: number
  crashLift?: number
  kickstandDown?: boolean
  headlight?: TwoWheelHeadlightMode
  night?: number
  crashed?: boolean
  batteryDepleted?: boolean
  hazard?: boolean
  leftSignalLit?: boolean
  rightSignalLit?: boolean
  /** 0..1 burnout: the rear wheel spins on the spot (ebike-burnout.ts). */
  burnout?: number
  dt: number
}

export interface TwoWheelVisualRig {
  root: T.Group
  crashPivot: T.Group
  leanPivot: T.Group
  wheeliePivot: T.Group
  frontAssembly: T.Group
  frontWheel: T.Group
  rearWheel: T.Group
  seatAnchor: T.Object3D
  crank?: T.Group
  update: (state: TwoWheelRigState) => void
  dispose: () => void
}

export interface EbikeDrawCallStats {
  visibleModMeshes: number
  modDrawCallDelta: number
  chassisMods: boolean
  frontMods: boolean
  underglowMods: boolean
}

export interface EbikeVisualRig extends TwoWheelVisualRig {
  modSlots: {
    shell: T.Group
    headlight: T.Group
    underglow: T.Group
    shock: T.Group
    tailWing: T.Group
    exhaust: T.Group
  }
  get vehicleType(): EbikeVehicleKind
  get bodyStyle(): TwoWheelStyle
  get kickstandAngle(): number
  beamProbe: () => HeadlightBeamProbe
  signalProbe: () => {leftSignalLit: boolean; rightSignalLit: boolean; brakeLight: boolean; signalDrawCalls: number}
  drawCallStats: () => EbikeDrawCallStats
  setVehicleType: (type: EbikeVehicleKind, basePaint?: number) => void
  applyMods: (next: EbikeModPreset | Partial<EbikeModConfig>, basePaint?: number) => void
  /** Rebuilds the six body meshes and lamp clusters for the national-standard e-bike or the wide scooter. */
  setBodyStyle: (style: TwoWheelStyle, modelId?: TwoWheelModelId) => void
  /** Drops every live tyre-smoke puff (mod-bench showcase open / close). */
  clearSmoke: () => void
}

export interface BicycleVisualRig extends TwoWheelVisualRig {
  setPaint: (paint: number) => void
}

export interface CarVisualRig {
  root: T.Group
  smokeGroup: T.Group
  suspensionPivot: T.Group
  setPaint: (paint: number) => void
  triggerImpact: (strength: number) => void
  clearEffects: () => void
  update: (state: {
    pos: T.Vector3
    heading: number
    groundPitch: number
    speed: number
    steerInput: number
    braking: boolean
    reversing: boolean
    dt: number
    dynRoll?: number
    dynPitch?: number
    driftIntensity?: number
    handbrake?: boolean
    headlight?: TwoWheelHeadlightMode
    night?: number
    crankDim?: number
    engineRunning?: boolean
    engageKick?: number
    hazard?: boolean
    leftSignalLit?: boolean
    rightSignalLit?: boolean
  }) => void
  probe: () => {
    roll: number
    pitch: number
    heave: number
    steerAngle: number
    wheelSpin: number
    rearWheelSpin: number
    braking: boolean
    reversing: boolean
    handbrake: boolean
    smokeActive: number
    headlight: TwoWheelHeadlightMode
    headlightIntensity: number
    beamActive: boolean
    beamDrawCalls: number
  }
  dispose: () => void
}

function makeSolidPart(geom: T.BufferGeometry, mat: T.Material, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geom, mat)
  m.position.set(x, y, z)
  return m
}

function buildWheelGroup(tireMat: T.Material, rimMat: T.Material) {
  const g = new T.Group()
  const tire = new T.Mesh(new T.CylinderGeometry(.24, .24, .12, 14).rotateZ(Math.PI / 2), tireMat)
  const rim = new T.Mesh(new T.CylinderGeometry(.155, .155, .126, 12).rotateZ(Math.PI / 2), rimMat)
  const spoke1 = new T.Mesh(new T.BoxGeometry(.13, .29, .024), rimMat)
  const spoke2 = new T.Mesh(new T.BoxGeometry(.13, .024, .29), rimMat)
  g.add(tire, rim, spoke1, spoke2)
  return g
}

function coloredRgbaPart(
  raw: T.BufferGeometry,
  colorHex: number,
  alpha: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
) {
  const geom = raw.index ? raw.toNonIndexed() : raw
  if (geom !== raw) raw.dispose()
  geom.deleteAttribute('uv')
  if (rx !== 0) geom.rotateX(rx)
  geom.translate(x, y, z)
  const col = new T.Color(colorHex)
  const count = geom.attributes.position.count
  const rgba = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const o = i * 4
    rgba[o] = col.r
    rgba[o + 1] = col.g
    rgba[o + 2] = col.b
    rgba[o + 3] = alpha
  }
  geom.setAttribute('color', new T.BufferAttribute(rgba, 4))
  return geom
}

function mergeRgbaParts(parts: T.BufferGeometry[]): T.BufferGeometry {
  if (parts.length === 0) return new T.BufferGeometry()
  const merged = mergeGeometries(parts, false)
  for (const part of parts) part.dispose()
  merged?.clearGroups()
  return merged ?? new T.BufferGeometry()
}

/** Emoto head cluster in the chassis frame: twin lenses and corner turn lamps on the front shield's skin. */
function emotoHeadDefs(rearZ: number): LampDef[] {
  const L = SHIELD_LAMP, ly = (L.lens.y0 + L.lens.y1) / 2, lu = (L.lens.u0 + L.lens.u1) / 2
  const ty = (L.turn.y0 + L.turn.y1) / 2, tu = (L.turn.u0 + L.turn.u1) / 2
  const at = (y: number, u: number, off = .011): [number, number, number] => {const p = shieldPoint(y, u, off); return [p[0], p[1], p[2] - rearZ]}
  return [
    ...([-1, 1] as const).map((side): LampDef => ({
      channel: 0,
      pos: at(ly, side * lu),
      size: [.075, .036, .006],
      rot: [0, -side * .37, 0],
      dir: [side * .36, 0, -.93],
      color: LIGHT_PALETTE.bikeLow,
      offColor: LIGHT_PALETTE.lensOffFront,
      haloSize: .3,
      haloColor: LIGHT_PALETTE.bikeHigh,
      wetGroundY: 0,
      wetWidth: .2,
    })),
    ...([-1, 1] as const).map((side): LampDef => ({
      channel: side < 0 ? 2 : 3,
      // Thin turn lens lying almost flush on the slim shield turn lamp (patch 3 mm proud).
      pos: at(ty, side * tu, .0065),
      size: [.05, .02, .004],
      rot: [0, -side * .68, 0],
      dir: [side * .55, 0, -.83],
      color: LIGHT_PALETTE.amberTurn,
      offColor: 0x4e3c1b,
      haloSize: .34,
    })),
  ]
}

/**
 * Lamp-cluster lenses for each body. ebike: head cluster in the steering frame (origin z = steeringZ) on the
 * round lamp; emoto: head cluster in the chassis frame (origin z = rearZ) on the front shield, which does not
 * steer. Tail cluster in the chassis frame. Lenses sit a few millimetres proud of the modelled lamp glass.
 */
function ebikeLampDefs(style: TwoWheelStyle, rearZ: number): {head: LampDef[], tail: LampDef[]} {
  const e = style === 'ebike'
  const headZ = cowlLamp.z - .028 - steeringZ
  const head: LampDef[] = !e ? emotoHeadDefs(rearZ) : [
    {
      channel: 0,
      pos: [0, cowlLamp.y, headZ],
      size: [.10, .07, .012],
      dir: [0, 0, -1],
      color: LIGHT_PALETTE.bikeLow,
      offColor: LIGHT_PALETTE.lensOffFront,
      haloSize: .42,
      haloColor: LIGHT_PALETTE.bikeHigh,
      wetGroundY: 0,
      wetWidth: .28,
    },
    ...([-1, 1] as const).map((side): LampDef => ({
      channel: side < 0 ? 2 : 3,
      pos: [side * .16, 1.06, -.486 - steeringZ],
      size: [.045, .035, .012],
      dir: [side * .28, 0, -.96],
      color: LIGHT_PALETTE.amberTurn,
      offColor: 0x4e3c1b,
      haloSize: .34,
    })),
  ]
  // emoto tail lenses sit 4–5 mm proud of the flush tail-cap lamps (z = 0.9635).
  const tail: LampDef[] = [
    {
      channel: 0,
      pos: e ? [0, .67, .837 - rearZ] : [0, .648, .968 - rearZ],
      size: e ? [.08, .035, .01] : [.17, .026, .006],
      dir: [0, 0, 1],
      color: LIGHT_PALETTE.brakeCore,
      offColor: LIGHT_PALETTE.lensOffTail,
      haloSize: .34,
      haloColor: LIGHT_PALETTE.brakeHalo,
      wetGroundY: 0,
      wetWidth: .24,
    },
    ...([-1, 1] as const).map((side): LampDef => ({
      channel: side < 0 ? 2 : 3,
      pos: e ? [side * .09, .67, .835 - rearZ] : [side * .06, .595, .967 - rearZ],
      size: e ? [.035, .025, .01] : [.04, .02, .006],
      dir: [side * .25, 0, .96],
      color: LIGHT_PALETTE.amberTurn,
      offColor: 0x4e3c1b,
      haloSize: .36,
      wetGroundY: 0,
      wetWidth: .22,
    })),
  ]
  return {head, tail}
}

/**
 * Articulated dynamic e-bike rig for active riding:
 * - Wheelie rotates around rear contact patch (0, 0, +0.53) so rear tire stays planted
 * - Lean tilts around ground contact line (0, 0, 0)
 * - Weight pivot inside leanPivot conveys brake dive / launch squat without polluting wheelie telemetry
 * - Front fork + handlebar steer with rider hand/steer sync; wheels spin with speed
 * - Optional mods are batched per pivot hierarchy (<= 3 draw calls total over stock)
 */
export function createDynamicEbike(paint = 0, initialMods?: Partial<EbikeModConfig>, initialType: EbikeVehicleKind = 'normal', initialStyle: TwoWheelStyle = 'ebike'): EbikeVisualRig {
  const disposables: (T.BufferGeometry | T.Material)[] = []
  const trackG = <G extends T.BufferGeometry>(g: G) => { disposables.push(g); return g }
  const trackM = <M extends T.Material>(m: M) => { disposables.push(m); return m }

  const baseHex = EBIKE_STOCK_PAINTS[((paint % 4) + 4) % 4]
  // Painted panels: own layered-material instance whose colour is the body paint (vertex colours are white).
  const bodyMat = trackM(createVehicleMaterial())
  bodyMat.color.setHex(baseHex)
  const headCluster = createLampClusterMaterial()
  const tailCluster = createLampClusterMaterial()
  const chassisModMat = trackM(new T.MeshStandardMaterial({vertexColors: true, flatShading: true, roughness: .5, metalness: .3}))
  const frontModMat = trackM(new T.MeshStandardMaterial({vertexColors: true, flatShading: false, roughness: .12, metalness: .15, forceSinglePass: true}))
  const underglowModMat = trackM(new T.MeshBasicMaterial({vertexColors: true, transparent: true, depthWrite: false, side: T.FrontSide, forceSinglePass: true}))
  const sharedPartMat = trackM(new T.MeshStandardMaterial({vertexColors: true, flatShading: true, roughness: .65, metalness: .08}))
  // Garage mods (ebike-mods.ts): forged rims / rotors / tyres spin inside the wheel groups; demon eyes are unlit.
  const wheelModMat = trackM(new T.MeshStandardMaterial({vertexColors: true, flatShading: true, roughness: .3, metalness: .55}))
  const litModMat = trackM(new T.MeshBasicMaterial({vertexColors: true}))

  const root = new T.Group()
  root.name = 'dynamic-ebike'
  const crashPivot = new T.Group()
  const leanPivot = new T.Group()
  const weightPivot = new T.Group()
  weightPivot.name = 'ebike-weight-pivot'
  const wheeliePivot = new T.Group()
  const REAR_Z = .620
  wheeliePivot.position.z = REAR_Z
  root.add(crashPivot)
  crashPivot.add(leanPivot)
  leanPivot.add(weightPivot)
  weightPivot.add(wheeliePivot)

  const chassis = new T.Group()
  wheeliePivot.add(chassis)

  // Unpainted parts share the walk vehicle material (never disposed here); body geometry follows the style.
  const bakedMat = vehicleMaterial()
  let currentStyle: TwoWheelStyle = initialType === 'shared' ? 'ebike' : initialStyle
  let currentModelId: TwoWheelModelId | undefined
  // Baked body variants: shared-bike identifiers, and the scooter grab rail (hidden under a top box / tail wing).
  let bakedShared = initialType === 'shared', bakedRail = true
  let styleGeoms: T.BufferGeometry[] = []
  function bakedGeom(joint: 0 | 1 | 2 | 3, y: number, z: number, painted?: boolean) {
    const geometry = buildTwoWheelGeometry(currentStyle, {paint: 0xffffff, joint, painted, shared: bakedShared, grabRail: bakedRail, modelId: currentModelId, stockScreen: false}).translate(0, -y, -z)
    styleGeoms.push(geometry)
    return geometry
  }
  function baked(joint: 0 | 1 | 2 | 3, y: number, z: number, painted?: boolean) {
    return new T.Mesh(bakedGeom(joint, y, z, painted), painted ? bodyMat : bakedMat)
  }
  const rearWheel = new T.Group()
  rearWheel.position.set(0,.228,0)
  const rearWheelMesh = baked(1,.228,REAR_Z)
  const rearModMesh = new T.Mesh(new T.BufferGeometry(), wheelModMat)
  rearWheel.add(rearWheelMesh, rearModMesh)
  chassis.add(rearWheel)
  const shellSlot = new T.Group(); shellSlot.name = 'mod-shell'
  const shellPainted = baked(3,0,REAR_Z,true), shellBase = baked(3,0,REAR_Z,false)
  shellSlot.add(shellPainted, shellBase)
  const tailLamp = new T.Mesh(buildLampClusterGeometry(ebikeLampDefs(currentStyle, REAR_Z).tail), tailCluster.materials)
  tailLamp.name = 'ebike-tail-cluster'
  tailLamp.renderOrder = 3
  chassis.add(shellSlot,tailLamp)

  // Rear shock slot keeps baseline struts; optional gold canisters batch into chassisModMesh.
  const shockSlot = new T.Group(); shockSlot.name = 'mod-shock'
  chassis.add(shockSlot)

  // Named mod slots preserved on the API while visuals merge into <= 3 batched meshes (chassis / front / underglow).
  const tailWingSlot = new T.Group(); tailWingSlot.name = 'mod-tailWing'
  const exhaustSlot = new T.Group(); exhaustSlot.name = 'mod-exhaust'
  const underglowSlot = new T.Group(); underglowSlot.name = 'mod-underglow'
  chassis.add(tailWingSlot, exhaustSlot)
  leanPivot.add(underglowSlot)

  let chassisModGeom: T.BufferGeometry | null = null
  const chassisModMesh = new T.Mesh(new T.BufferGeometry(), chassisModMat)
  chassisModMesh.name = 'ebike-mods-chassis'
  chassisModMesh.visible = false
  chassis.add(chassisModMesh)

  let underglowModGeom: T.BufferGeometry | null = null
  const underglowModMesh = new T.Mesh(new T.BufferGeometry(), underglowModMat)
  underglowModMesh.name = 'ebike-mods-underglow'
  underglowModMesh.visible = false
  underglowSlot.add(underglowModMesh)

  // Front steering assembly (stem at z = -0.43 -> relative z = -0.96)
  const frontAssembly = new T.Group()
  frontAssembly.position.set(0,0,steeringZ-REAR_Z)
  wheeliePivot.add(frontAssembly)

  const frontWheel = new T.Group()
  frontWheel.position.set(0,.228,-.660+.43)
  const frontWheelMesh = baked(0,.228,-.660)
  const frontModMesh2 = new T.Mesh(new T.BufferGeometry(), wheelModMat)
  const litModMesh = new T.Mesh(new T.BufferGeometry(), litModMat)
  frontWheel.add(frontWheelMesh, frontModMesh2)
  chassis.add(litModMesh)
  const steerPainted = baked(2,0,-.43,true), steerBase = baked(2,0,-.43,false)
  frontAssembly.add(frontWheel,steerPainted,steerBase)

  const headlightSlot = new T.Group(); headlightSlot.name = 'mod-headlight'
  const headLens = new T.Mesh(buildLampClusterGeometry(ebikeLampDefs(currentStyle, REAR_Z).head), headCluster.materials)
  headLens.name = 'ebike-head-cluster'
  headLens.renderOrder = 3
  const beamRig = createHeadlightBeamRig('bike')
  const placeBeam = () => {
    const lamp = ebikeLampDefs(currentStyle, REAR_Z).head[0].pos
    beamRig.group.position.set(0, lamp[1], lamp[2] - .03)
  }
  placeBeam()
  // The emoto headlamp sits in the body-fixed front shield, so its lenses and beam ride on the chassis;
  // the ebike's round lamp turns with the bars.
  const bodyLampSlot = new T.Group(); bodyLampSlot.name = 'ebike-body-lamps'
  chassis.add(bodyLampSlot)
  const mountHead = () => { (currentStyle === 'emoto' ? bodyLampSlot : headlightSlot).add(headLens, beamRig.group) }
  mountHead()
  frontAssembly.add(headlightSlot)

  let frontModGeom: T.BufferGeometry | null = null
  const frontModMesh = new T.Mesh(new T.BufferGeometry(), frontModMat)
  frontModMesh.name = 'ebike-mods-front'
  frontModMesh.visible = false
  frontAssembly.add(frontModMesh)

  // Rider seat anchor aligned to vehicle-space (0, 0, +0.23) -> wheeliePivot (0, 0, -0.30)
  const seatAnchor = new T.Object3D()
  seatAnchor.name = 'rider-seat-anchor'
  seatAnchor.position.set(0, 0, .23 - REAR_Z)
  wheeliePivot.add(seatAnchor)

  // Shared e-bike: the down-tube guard, basket notice frame and graphite smart lock are baked into the body
  // geometry (buildTwoWheelGeometry `shared`); this group only adds the slate band round the battery.
  const sharedTailGroup = new T.Group()
  sharedTailGroup.name = 'shared-tail-lock'
  const sharedTailParts = [
    coloredRgbaPart(new T.BoxGeometry(.156, .06, .206), 0x455a63, 1, 0, .42, .22 - REAR_Z),
  ]
  sharedTailGroup.add(new T.Mesh(trackG(mergeRgbaParts(sharedTailParts)), sharedPartMat))
  chassis.add(sharedTailGroup)

  let wheelSpin = 0
  let hazardClock = 0
  let lastLeftSig = false
  let lastRightSig = false
  let lastBrakeLamp = false
  let currentPaint = paint
  let currentType: EbikeVehicleKind = initialType
  let lastMods: EbikeModPreset | Partial<EbikeModConfig> = initialMods ?? 'stock'
  let modClock = 0, wrap: EbikeModConfig['wrap'] = 'gloss', glowMode: EbikeModConfig['glowMode'] = 'steady'
  const extraMeshes = [[frontModMesh2, -FRONT_AXLE_Z], [rearModMesh, -REAR_Z], [litModMesh, -REAR_Z]] as const
  const smoke = createBurnoutSmoke(); root.add(...smoke.meshes)

  function rebuildModMeshes(shared: boolean, cfg: EbikeModConfig, resolvedBodyColor: number) {
    const chassisParts:T.BufferGeometry[]=[], frontParts:T.BufferGeometry[]=[], glowParts:T.BufferGeometry[]=[]
    const extra:T.BufferGeometry[][]=[[],[],[]]
    if(!shared)accessories(cfg,resolvedBodyColor,(joint,geometry,color,alpha)=>{
      const k=joint==='fwheel'?0:joint==='rwheel'?1:joint==='lit'?2:-1
      if(k>=0){extra[k].push(coloredRgbaPart(geometry,color,alpha,0,k<2?-EBIKE_AXLES.radius:0,extraMeshes[k as 0|1|2][1]));return}
      const origin=joint==='front'?steeringZ:joint==='body'?REAR_Z:0
      const target=joint==='front'?frontParts:joint==='body'?chassisParts:glowParts
      // Flowing underglow is baked white and coloured by the material each frame.
      target.push(coloredRgbaPart(geometry,joint==='glow'&&cfg.glowMode==='flow'?0xffffff:color,alpha,0,0,-origin))
    },currentStyle,currentModelId)
    extraMeshes.forEach(([mesh],i)=>{mesh.geometry.dispose();mesh.geometry=extra[i].length?mergeRgbaParts(extra[i]):new T.BufferGeometry();mesh.visible=extra[i].length>0})
    chassisModGeom?.dispose()
    if (chassisParts.length > 0) {
      chassisModGeom = mergeRgbaParts(chassisParts)
      chassisModMesh.geometry = chassisModGeom
      chassisModMesh.visible = true
    } else {
      chassisModGeom = null
      chassisModMesh.visible = false
    }

    const hasWindshield=cfg.windshield==='clear'||cfg.windshield==='tinted'||!!(currentModelId&&STOCK_SCREENS[currentModelId])
    frontModGeom?.dispose()
    if (frontParts.length > 0) {
      frontModGeom = mergeRgbaParts(frontParts)
      frontModMesh.geometry = frontModGeom
      if (frontModMat.transparent !== hasWindshield) {
        frontModMat.transparent = hasWindshield
        frontModMat.depthWrite = !hasWindshield
        frontModMat.needsUpdate = true
      }
      frontModMesh.visible = true
    } else {
      frontModGeom = null
      frontModMesh.visible = false
    }

    if (!shared && cfg.underglow) {
      glowParts.push(coloredRgbaPart(new T.PlaneGeometry(.72, 1.35).rotateX(-Math.PI / 2), cfg.glowMode === 'flow' ? 0xffffff : cfg.underglowColor, .24, 0, .015, -.02))
    }
    underglowModGeom?.dispose()
    if (glowParts.length > 0) {
      underglowModGeom = mergeRgbaParts(glowParts)
      underglowModMesh.geometry = underglowModGeom
      underglowModMesh.visible = true
    } else {
      underglowModGeom = null
      underglowModMesh.visible = false
    }
  }

  let lastResolvedCfg: EbikeModConfig = EBIKE_MOD_PRESETS.stock
  let lastResolvedColor: number = EBIKE_STOCK_PAINTS[0]
  let inApplyMods = false

  function applyMods(next: EbikeModPreset | Partial<EbikeModConfig>, basePaint = currentPaint) {
    currentPaint = basePaint
    lastMods = next
    const presetKey: EbikeModPreset = typeof next === 'string' ? next : (next.preset ?? 'stock')
    const baseCfg = EBIKE_MOD_PRESETS[presetKey] ?? EBIKE_MOD_PRESETS.stock
    const cfg: EbikeModConfig = typeof next === 'string' ? baseCfg : {...baseCfg, ...next, preset: presetKey}

    const shared = currentType === 'shared'
    // A top box or tail wing takes the place of the scooter's U grab rail.
    const rail = shared || !((cfg.topbox && cfg.topbox !== 'none') || cfg.tailWing)
    const bakeChanged = shared !== bakedShared || rail !== bakedRail, styleBefore = currentStyle
    bakedShared = shared; bakedRail = rail
    inApplyMods = true
    try {
      if (shared) setBodyStyle('ebike')
      else if (cfg.bodyStyle) setBodyStyle(cfg.bodyStyle)
    } finally {
      inApplyMods = false
    }
    if (bakeChanged && currentStyle === styleBefore) rebuildBaked()
    sharedTailGroup.visible = shared

    const stockHex = EBIKE_STOCK_PAINTS[((basePaint % 4) + 4) % 4]
    const resolvedBodyColor = shared ? EBIKE_SHARED_COLOR : (cfg.paintColor ?? stockHex)
    lastResolvedCfg = cfg
    lastResolvedColor = resolvedBodyColor
    bodyMat.color.setHex(resolvedBodyColor)
    wrap = shared ? 'gloss' : cfg.wrap ?? 'gloss'
    glowMode = cfg.glowMode ?? 'steady'
    ;(bodyMat.userData.finish as {value: T.Vector2}).value.set(...WRAP_FINISH[wrap])
    if (wrap === 'chrome') bodyMat.color.lerp(_white, .3)
    underglowModMat.color.setScalar(1)

    underglowSlot.visible = !shared && cfg.underglow
    tailWingSlot.visible = !shared && cfg.tailWing
    exhaustSlot.visible = !shared && cfg.exhaust
    beamRig.setTier(shared ? 0 : (cfg.headlightTier ?? 0))
    rebuildModMeshes(shared, cfg, resolvedBodyColor)
  }

  function setVehicleType(type: EbikeVehicleKind, basePaint = currentPaint) {
    currentType = type
    applyMods(lastMods, basePaint)
  }

  function setBodyStyle(style: TwoWheelStyle, modelId?: TwoWheelModelId) {
    const next: TwoWheelStyle = currentType === 'shared' ? 'ebike' : style
    // An explicit id wins; without one, keep the recorded model only while its base style still matches.
    const nextModel = currentType === 'shared' ? undefined : (modelId ?? (currentModelId && twoWheelBaseStyle(currentModelId) === next ? currentModelId : undefined))
    if (next === currentStyle && nextModel === currentModelId) return
    currentStyle = next
    currentModelId = nextModel
    rebuildBaked()
    // Re-fit accessories (windshield, angel eye, topbox, shock, exhaust) to the new body shell.
    if (!inApplyMods) rebuildModMeshes(currentType === 'shared', lastResolvedCfg, lastResolvedColor)
  }

  /** Rebuilds the six baked body / wheel / steering meshes and both lamp clusters for the current variant. */
  function rebuildBaked() {
    const old = styleGeoms
    styleGeoms = []
    rearWheelMesh.geometry = bakedGeom(1, .228, REAR_Z)
    shellPainted.geometry = bakedGeom(3, 0, REAR_Z, true)
    shellBase.geometry = bakedGeom(3, 0, REAR_Z, false)
    frontWheelMesh.geometry = bakedGeom(0, .228, -.660)
    steerPainted.geometry = bakedGeom(2, 0, -.43, true)
    steerBase.geometry = bakedGeom(2, 0, -.43, false)
    for (const g of old) g.dispose()
    const lamps = ebikeLampDefs(currentStyle, REAR_Z)
    headLens.geometry.dispose(); headLens.geometry = buildLampClusterGeometry(lamps.head)
    tailLamp.geometry.dispose(); tailLamp.geometry = buildLampClusterGeometry(lamps.tail)
    placeBeam()
    mountHead()
  }

  applyMods(lastMods, paint)

  return {
    root,
    crashPivot,
    leanPivot,
    wheeliePivot,
    frontAssembly,
    frontWheel,
    rearWheel,
    seatAnchor,
    modSlots: {
      shell: shellSlot,
      headlight: headlightSlot,
      underglow: underglowSlot,
      shock: shockSlot,
      tailWing: tailWingSlot,
      exhaust: exhaustSlot,
    },
    get vehicleType() { return currentType },
    get bodyStyle() { return currentStyle },
    get kickstandAngle() { return 0 },
    beamProbe: () => beamRig.probe(),
    signalProbe: () => ({
      leftSignalLit: lastLeftSig,
      rightSignalLit: lastRightSig,
      brakeLight: lastBrakeLamp,
      signalDrawCalls: (lastLeftSig ? 1 : 0) + (lastRightSig ? 1 : 0),
    }),
    drawCallStats: () => {
      const chassisMods = chassisModMesh.visible
      const frontMods = frontModMesh.visible
      const underglowMods = underglowModMesh.visible
      const visibleModMeshes = (chassisMods ? 1 : 0) + (frontMods ? 1 : 0) + (underglowMods ? 1 : 0)
      return {
        visibleModMeshes,
        modDrawCallDelta: visibleModMeshes,
        chassisMods,
        frontMods,
        underglowMods,
      }
    },
    setVehicleType,
    applyMods,
    setBodyStyle,
    update(state) {
      root.position.copy(state.pos)
      root.rotation.set(state.groundPitch, state.heading, 0, 'YXZ')
      const crashRoll = state.crashRoll ?? 0
      const crashed = !!state.crashed || Math.abs(crashRoll) > .5
      crashPivot.rotation.set(0, 0, crashRoll)
      crashPivot.position.set(0, state.crashLift ?? Math.abs(Math.sin(crashRoll)) * .19, 0)

      leanPivot.rotation.set(0, 0, state.lean)
      const dive = crashed ? 0 : T.MathUtils.clamp(state.longPitch ?? 0, -.12, .12)
      weightPivot.rotation.set(dive, 0, 0)
      // Brake dive and squat work the suspension: the tyres stay on the ground while the body pitches over them.
      frontWheel.position.y = EBIKE_AXLES.radius - EBIKE_AXLES.front * Math.sin(dive)
      rearWheel.position.y = EBIKE_AXLES.radius + EBIKE_AXLES.rear * Math.sin(dive)
      wheeliePivot.position.y = .228 * (1 - Math.cos(state.wheelie))
      wheeliePivot.rotation.set(state.wheelie, 0, 0)
      frontAssembly.rotation.y = -state.steerInput * .42

      const spinDelta = (state.speed * state.dt) / .228
      wheelSpin -= spinDelta + (state.burnout ?? 0) * state.dt * 48
      rearWheel.getWorldPosition(_smokeAt); frontWheel.getWorldPosition(_smokeBack); _smokeBack.subVectors(_smokeAt, _smokeBack).setY(0).normalize(); _smokeAt.y -= .2
      smoke.step(state.dt, crashed ? 0 : (state.burnout ?? 0), _smokeAt, _smokeBack, lastResolvedCfg.smoke ?? 'white', lastResolvedCfg.tire === 'drag' ? 1.8 : 1)
      modClock += state.dt
      // Chameleon wrap: deep teal-green ↔ violet flip with heading and lean (dark base keeps the metallic sheen readable).
      if (wrap === 'chameleon') bodyMat.color.setHSL(.6 + .18 * Math.sin(state.heading * 1.6 + state.lean * 2.2 + modClock * .6), .82, .3)
      if (glowMode === 'breath') underglowModMat.color.setScalar(.3 + .7 * (.5 + .5 * Math.sin(modClock * 2.8)))
      else if (glowMode === 'flow') underglowModMat.color.setHSL((modClock * .18) % 1, .95, .58)
      rearWheel.rotation.x = wheelSpin
      // When wheelieing in air, front wheel coasts slightly slower.
      frontWheel.rotation.x -= state.wheelie > .08 ? spinDelta * .35 : spinDelta

      const hlMode: TwoWheelHeadlightMode = state.headlight ?? 'off'
      const batGain = state.batteryDepleted ? .42 : 1
      headCluster.setChannel(0, (hlMode === 'high' ? 1.55 : hlMode === 'low' ? 1.0 : 0) * batGain)
      beamRig.update({
        mode: hlMode,
        night: state.night ?? 0,
        wheelie: state.wheelie,
        crashed,
        batteryDepleted: !!state.batteryDepleted,
      })

      let leftLit = !!state.leftSignalLit
      let rightLit = !!state.rightSignalLit
      if (state.hazard && state.leftSignalLit === undefined && state.rightSignalLit === undefined) {
        hazardClock += Math.max(0, state.dt)
        const pulseOn = Math.sin(hazardClock * Math.PI * 3.6) >= 0
        leftLit = pulseOn
        rightLit = pulseOn
      } else if (!state.hazard) {
        hazardClock = 0
      }
      headCluster.setChannel(2, leftLit ? 1.35 : 0)
      headCluster.setChannel(3, rightLit ? 1.35 : 0)
      tailCluster.setChannel(2, leftLit ? 1.35 : 0)
      tailCluster.setChannel(3, rightLit ? 1.35 : 0)
      lastLeftSig = leftLit
      lastRightSig = rightLit

      const brakeOn = !!(state.brakeLight || state.braking || state.speed < -.05)
      lastBrakeLamp = brakeOn
      tailCluster.setChannel(0, brakeOn ? 1.45 : hlMode !== 'off' ? 0.65 : 0)
    },
    clearSmoke: () => smoke.clear(),
    dispose() {
      beamRig.dispose(); smoke.dispose()
      headCluster.dispose()
      tailCluster.dispose()
      chassisModGeom?.dispose()
      frontModGeom?.dispose()
      underglowModGeom?.dispose()
      chassisModMesh.geometry.dispose()
      frontModMesh.geometry.dispose()
      underglowModMesh.geometry.dispose()
      for (const [mesh] of extraMeshes) mesh.geometry.dispose()
      headLens.geometry.dispose()
      tailLamp.geometry.dispose()
      for (const g of styleGeoms) g.dispose()
      for (const item of disposables) item.dispose()
      root.removeFromParent()
    },
  }
}

const BICYCLE_PAINTS = [0x5b8a72, 0xc96f53, 0xd8cfc0, 0x5c6e7e] as const

function buildSpokedBicycleWheel(tireMat: T.Material, rimMat: T.Material, trackG: <G extends T.BufferGeometry>(g: G) => G) {
  const g = new T.Group()
  g.add(
    makeSolidPart(trackG(new T.TorusGeometry(.304, .026, 7, 18).rotateY(Math.PI / 2)), tireMat),
    makeSolidPart(trackG(new T.TorusGeometry(.272, .011, 6, 18).rotateY(Math.PI / 2)), rimMat),
    makeSolidPart(trackG(new T.CylinderGeometry(.024, .024, .072, 8).rotateZ(Math.PI / 2)), rimMat),
  )
  for (let s = 0; s < 4; s++) {
    g.add(makeSolidPart(trackG(new T.CylinderGeometry(.005, .005, .53, 4).rotateX(s * Math.PI / 4)), rimMat))
  }
  return g
}

function makeTube(r: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, mat: T.Material, trackG: <G extends T.BufferGeometry>(g: G) => G, segs = 6) {
  const dx = x2 - x1, dy = y2 - y1, dz = z2 - z1, len = Math.hypot(dx, dy, dz)
  const g = trackG(new T.CylinderGeometry(r, r, Math.max(1e-3, len), segs))
  qTmp.setFromUnitVectors(upAxis, dirVec.set(dx / Math.max(1e-4, len), dy / Math.max(1e-4, len), dz / Math.max(1e-4, len)))
  g.applyQuaternion(qTmp)
  return makeSolidPart(g, mat, (x1 + x2) * .5, (y1 + y2) * .5, (z1 + z2) * .5)
}

/**
 * Articulated dynamic pedal bicycle rig matching static Guilin bicycle proportions:
 * - Wheelie pivots cleanly on rear tire contact patch (0, 0, +0.54)
 * - Front fork, wheel, swept handlebar, bell & rattan basket steer together
 * - Spinning spoked wheels and crank assembly driven by pedaling phase
 * - Crash roll & lift pivot rests frame on asphalt when downed
 */
export function createDynamicBicycle(paint = 0): BicycleVisualRig {
  const disposables: (T.BufferGeometry | T.Material)[] = []
  const trackG = <G extends T.BufferGeometry>(g: G) => { disposables.push(g); return g }
  const trackM = <M extends T.Material>(m: M) => { disposables.push(m); return m }

  const frameMat = trackM(new T.MeshStandardMaterial({color: BICYCLE_PAINTS[((paint % 4) + 4) % 4], flatShading: true, roughness: .55}))
  const alloyMat = trackM(new T.MeshStandardMaterial({color: 0xb8bec2, flatShading: true, roughness: .4, metalness: .45}))
  const darkMat = trackM(new T.MeshStandardMaterial({color: 0x2b2e30, flatShading: true, roughness: .85}))
  const saddleMat = trackM(new T.MeshStandardMaterial({color: 0x423832, flatShading: true, roughness: .9}))
  const basketMat = trackM(new T.MeshStandardMaterial({color: 0x6f7577, flatShading: true, roughness: .75}))
  const rattanMat = trackM(new T.MeshStandardMaterial({color: 0xa68963, flatShading: true, roughness: .85}))
  const bellMat = trackM(new T.MeshStandardMaterial({color: 0xd4b46a, flatShading: true, roughness: .35, metalness: .6}))
  const chainMat = trackM(new T.MeshStandardMaterial({color: 0x525659, flatShading: true, roughness: .7}))

  const root = new T.Group()
  root.name = 'dynamic-bicycle'
  const crashPivot = new T.Group()
  const leanPivot = new T.Group()
  const wheeliePivot = new T.Group()
  const REAR_Z = .54
  wheeliePivot.position.set(0, 0, REAR_Z)
  root.add(crashPivot)
  crashPivot.add(leanPivot)
  leanPivot.add(wheeliePivot)

  const chassis = new T.Group()
  wheeliePivot.add(chassis)

  const rearWheel = buildSpokedBicycleWheel(darkMat, alloyMat, trackG)
  rearWheel.position.set(0, .33, 0)
  chassis.add(rearWheel)

  const fender = makeSolidPart(trackG(new T.TorusGeometry(.336, .016, 5, 12, Math.PI * .78).rotateY(Math.PI / 2).rotateX(-.22)), frameMat, 0, .33, 0)
  const bbShell = makeSolidPart(trackG(new T.CylinderGeometry(.032, .032, .09, 8).rotateZ(Math.PI / 2)), alloyMat, 0, .29, .05 - REAR_Z)
  const seatTube = makeTube(.017, 0, .29, .05 - REAR_Z, 0, .72, .19 - REAR_Z, frameMat, trackG, 7)
  const seatPost = makeTube(.013, 0, .72, .19 - REAR_Z, 0, .82, .22 - REAR_Z, alloyMat, trackG, 6)
  const downTube = makeTube(.019, 0, .64, -.43 - REAR_Z, 0, .29, .05 - REAR_Z, frameMat, trackG, 7)
  const topTube = makeTube(.016, 0, .74, -.41 - REAR_Z, 0, .58, .14 - REAR_Z, frameMat, trackG, 7)
  const saddle = makeSolidPart(trackG(new T.BoxGeometry(.15, .048, .25)), saddleMat, 0, .835, .22 - REAR_Z)
  const saddleNose = makeSolidPart(trackG(new T.BoxGeometry(.075, .038, .10)), saddleMat, 0, .832, .10 - REAR_Z)
  const chainring = makeSolidPart(trackG(new T.CylinderGeometry(.082, .082, .012, 12).rotateZ(Math.PI / 2)), chainMat, .048, .29, .05 - REAR_Z)
  const chainLine = makeTube(.008, .048, .36, .05 - REAR_Z, .048, .35, 0, chainMat, trackG, 4)
  chassis.add(fender, bbShell, seatTube, seatPost, downTube, topTube, saddle, saddleNose, chainring, chainLine)

  for (const side of [-1, 1]) {
    chassis.add(
      makeTube(.011, side * .036, .29, .05 - REAR_Z, side * .044, .33, 0, frameMat, trackG, 5),
      makeTube(.011, side * .032, .67, .17 - REAR_Z, side * .044, .33, 0, frameMat, trackG, 5),
    )
  }

  const crank = new T.Group()
  crank.name = 'Crank'
  crank.position.set(0, .29, .05 - REAR_Z)
  const crankMesh = new T.Mesh(getBicycleCrank(), trackM(new T.MeshStandardMaterial({vertexColors: true, flatShading: true})))
  crank.add(crankMesh)
  chassis.add(crank)

  // Head tube / front steering assembly at z = -0.42 -> relative to REAR_Z = -0.96
  const frontAssembly = new T.Group()
  frontAssembly.position.set(0, 0, -.42 - REAR_Z)
  wheeliePivot.add(frontAssembly)

  const frontWheel = buildSpokedBicycleWheel(darkMat, alloyMat, trackG)
  frontWheel.position.set(0, .33, -.12)
  frontAssembly.add(frontWheel)

  frontAssembly.add(
    makeTube(.020, 0, .61, -.02, 0, .79, .02, frameMat, trackG, 7),
    makeSolidPart(trackG(new T.BoxGeometry(.095, .026, .034)), frameMat, 0, .61, -.02),
    makeTube(.014, 0, .79, .02, 0, .97, .04, alloyMat, trackG, 6),
    makeTube(.014, 0, .97, .04, 0, .98, 0, alloyMat, trackG, 6),
    makeTube(.013, -.16, .98, 0, .16, .98, 0, alloyMat, trackG, 6),
    makeSolidPart(trackG(new T.CylinderGeometry(.022, .022, .018, 8)), bellMat, .13, 1.005, 0),
    makeSolidPart(trackG(new T.BoxGeometry(.08, .022, .10)), alloyMat, 0, .75, -.05),
    makeSolidPart(trackG(new T.BoxGeometry(.26, .018, .19)), rattanMat, 0, .74, -.14),
  )
  for (const side of [-1, 1]) {
    frontAssembly.add(
      makeTube(.013, side * .038, .61, -.02, side * .044, .33, -.12, frameMat, trackG, 6),
      makeTube(.013, side * .16, .98, 0, side * .28, .99, .07, alloyMat, trackG, 6),
      makeTube(.019, side * .20, .984, .025, side * .29, .992, .075, saddleMat, trackG, 6),
    )
  }
  for (const ry of [.83, .92]) {
    const spread = ry > .88 ? 1 : .93
    for (const side of [-1, 1]) {
      frontAssembly.add(
        makeSolidPart(trackG(new T.BoxGeometry(.014, .014, .22 * spread)), basketMat, side * .15 * spread, ry, -.14),
        makeSolidPart(trackG(new T.BoxGeometry(.30 * spread, .014, .014)), basketMat, 0, ry, -.14 + side * .11 * spread),
      )
    }
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    frontAssembly.add(makeTube(.008, sx * .13, .74, -.14 + sz * .095, sx * .15, .92, -.14 + sz * .11, basketMat, trackG, 4))
  }

  const seatAnchor = new T.Object3D()
  seatAnchor.name = 'rider-seat-anchor'
  seatAnchor.position.set(0, 0, .22 - REAR_Z)
  wheeliePivot.add(seatAnchor)

  let wheelSpin = 0

  return {
    root,
    crashPivot,
    leanPivot,
    wheeliePivot,
    frontAssembly,
    frontWheel,
    rearWheel,
    seatAnchor,
    crank,
    setPaint(nextPaint: number) {
      frameMat.color.setHex(BICYCLE_PAINTS[((nextPaint % 4) + 4) % 4])
    },
    update(state) {
      root.position.copy(state.pos)
      root.rotation.set(state.groundPitch, state.heading, 0, 'YXZ')
      const crashRoll = state.crashRoll ?? 0
      crashPivot.rotation.set(0, 0, crashRoll)
      crashPivot.position.set(0, state.crashLift ?? Math.abs(Math.sin(crashRoll)) * .19, 0)
      leanPivot.rotation.set(0, 0, state.lean)
      wheeliePivot.rotation.set(state.wheelie, 0, 0)
      frontAssembly.rotation.y = -state.steerInput * .42

      const spinDelta = (state.speed * state.dt) / .33
      wheelSpin -= spinDelta
      rearWheel.rotation.x = wheelSpin
      frontWheel.rotation.x -= state.wheelie > .08 ? spinDelta * .35 : spinDelta
      if (state.pedalPhase !== undefined) crank.rotation.x = -state.pedalPhase
    },
    dispose() {
      for (const item of disposables) item.dispose()
      root.removeFromParent()
    },
  }
}

/**
 * GTA-style dynamic sedan rig with independent 4-wheel spin, Ackermann front steering,
 * outward lateral suspension roll, brake nose-dive / launch squat, jounce spring & live lamps.
 */
export function createDynamicCar(paint = 0): CarVisualRig {
  const disposables: (T.BufferGeometry | T.Material)[] = []
  const trackG = <G extends T.BufferGeometry>(g: G) => { disposables.push(g); return g }
  const trackM = <M extends T.Material>(m: M) => { disposables.push(m); return m }

  // Body, wheels and calipers share the layered walk vehicle material (one program, no per-rig material).
  const bodyMat = vehicleMaterial()
  const wheelMat = bodyMat
  const caliperMat = bodyMat
  const frontLampCluster = createLampClusterMaterial()
  const rearLampCluster = createLampClusterMaterial()

  const bodyCache = new Map<number, T.BufferGeometry>()
  const getBodyGeom = (p: number) => {
    const idx = ((p % 4) + 4) % 4
    let g = bodyCache.get(idx)
    if (!g) {
      g = buildCarGeometry('sedan', {paint: WALK_SEDAN_PAINTS[idx], wheels: false})
      bodyCache.set(idx, g)
    }
    return g
  }

  const root = new T.Group()
  root.name = 'dynamic-car'
  root.scale.setScalar(CAR_SCALE)
  const suspensionPivot = new T.Group()
  const CG_Y = .45
  suspensionPivot.position.set(0, CG_Y, 0)
  root.add(suspensionPivot)

  const bodyMesh = new T.Mesh(getBodyGeom(paint), bodyMat)
  bodyMesh.position.set(0, -CG_Y, 0)
  suspensionPivot.add(bodyMesh)

  // Merge all 6 car lamp housings + halos + rain-night wet streaks into 2 draw calls (front + rear, -4 draw calls).
  const frontClusterGeom = trackG(buildLampClusterGeometry([
    forSideLamp(-1),
    forSideLamp(1),
    forFrontTurnLamp(-1),
    forFrontTurnLamp(1),
  ]))
  // Lenses lie flat 2–8 mm proud of the car-models sedan lamps on its flat nose / tail caps (z = ∓2.23), inside
  // the cap outline: the projector band and amber corner of each headlamp; tail block, reverse window and
  // amber segment of each tail lamp (car-models.ts headLamp / tailLamp, SEDAN feat).
  function forSideLamp(side: -1 | 1) {
    return {
      channel: 0 as const,
      pos: [side * .50, .5665 - CG_Y, -2.245] as const,
      size: [.15, .044, .006] as const,
      dir: [0, 0, -1] as const,
      color: LIGHT_PALETTE.carLow,
      offColor: LIGHT_PALETTE.lensOffFront,
      haloSize: .52,
      haloColor: LIGHT_PALETTE.carHigh,
      wetGroundY: -CG_Y,
      wetWidth: .34,
    }
  }
  function forFrontTurnLamp(side: -1 | 1) {
    return {
      channel: (side < 0 ? 2 : 3) as 2 | 3,
      pos: [side * .612, .554 - CG_Y, -2.244] as const,
      size: [.034, .024, .006] as const,
      dir: [side * .35, 0, -.94] as const,
      color: LIGHT_PALETTE.amberTurn,
      offColor: 0x5c4620,
      haloSize: .28,
    }
  }
  const rearClusterGeom = trackG(buildLampClusterGeometry([
    ...([-1, 1] as const).map(side => ({
      channel: 0 as const, // tail + brake
      pos: [side * .52, .755 - CG_Y, 2.247] as const,
      size: [.20, .036, .006] as const,
      dir: [0, 0, 1] as const,
      color: LIGHT_PALETTE.brakeCore,
      offColor: LIGHT_PALETTE.lensOffTail,
      haloSize: .44,
      haloColor: LIGHT_PALETTE.brakeHalo,
      wetGroundY: -CG_Y,
      wetWidth: .36,
    })),
    ...([-1, 1] as const).map(side => ({
      channel: 1 as const, // reverse warm white
      pos: [side * .375, .718 - CG_Y, 2.247] as const,
      size: [.07, .022, .006] as const,
      dir: [0, 0, 1] as const,
      color: LIGHT_PALETTE.reverseWarm,
      offColor: LIGHT_PALETTE.lensOffReverse,
      haloSize: .30,
      wetGroundY: -CG_Y,
      wetWidth: .26,
    })),
    ...([-1, 1] as const).map(side => ({
      channel: (side < 0 ? 2 : 3) as 2 | 3, // rear amber hazard/turn
      pos: [side * .607, .712 - CG_Y, 2.247] as const,
      size: [.06, .022, .006] as const,
      dir: [side * .28, 0, .96] as const,
      color: LIGHT_PALETTE.amberTurn,
      offColor: 0x5c4620,
      haloSize: .30,
    })),
  ]))
  const frontLampMesh = new T.Mesh(frontClusterGeom, frontLampCluster.materials)
  frontLampMesh.name = 'car-front-lamps'
  frontLampMesh.renderOrder = 3
  const rearLampMesh = new T.Mesh(rearClusterGeom, rearLampCluster.materials)
  rearLampMesh.name = 'car-rear-lamps'
  rearLampMesh.renderOrder = 3
  suspensionPivot.add(frontLampMesh, rearLampMesh)

  const carBeamRig = createHeadlightBeamRig('car')
  carBeamRig.group.position.set(0, .57 - CG_Y, -2.25)
  suspensionPivot.add(carBeamRig.group)

  // Lofted tyre + 5-spoke alloy + disc per side; calipers ride on the knuckle and do not spin.
  const layout = carLayout('sedan')
  const wheelL = trackG(buildCarWheel('sedan', -1))
  const wheelR = trackG(buildCarWheel('sedan', 1))
  const calR = trackG(carCaliper('sedan'))
  const calL = trackG(mirrorX(carCaliper('sedan')))

  function mountWheel(side: -1 | 1, wz: number, steerable: boolean) {
    const steerGroup = new T.Group()
    steerGroup.position.set(side * layout.track, layout.r, wz)
    const spinMesh = new T.Mesh(side < 0 ? wheelL : wheelR, wheelMat)
    const caliper = makeSolidPart(side < 0 ? calL : calR, caliperMat)
    steerGroup.add(spinMesh, caliper)
    root.add(steerGroup)
    return {steerGroup, spinMesh, steerable}
  }

  const fl = mountWheel(-1, layout.wz[0], true)
  const fr = mountWheel(1, layout.wz[0], true)
  const rl = mountWheel(-1, layout.wz[1], false)
  const rr = mountWheel(1, layout.wz[1], false)

  // Pooled world-space tire smoke puffs for GTA handbrake / high-slip drifts (zero per-frame allocations).
  const smokeGroup = new T.Group()
  smokeGroup.name = 'car-drift-smoke'
  const smokeGeo = trackG(new T.IcosahedronGeometry(.22, 0))
  const smokePool = Array.from({length: 18}, () => {
    const mat = trackM(new T.MeshBasicMaterial({color: 0xe6e4dc, transparent: true, opacity: 0, depthWrite: false}))
    const mesh = new T.Mesh(smokeGeo, mat)
    mesh.visible = false
    smokeGroup.add(mesh)
    return {mesh, mat, life: 0, maxLife: .55, vx: 0, vy: 0, vz: 0}
  })
  let smokeCursor = 0, smokeCooldown = 0

  let roll = 0, pitch = 0, heave = 0, heaveVel = 0, prevSpeed = 0, wheelSpin = 0, rearWheelSpin = 0, steerAngle = 0
  let lastBraking = false, lastReversing = false, lastHandbrake = false, roadPhase = 0
  let tailGlow = 0, headGlow = 0, carHazardClock = 0, kickPitch = 0

  function clearEffects() {
    for (const p of smokePool) {
      p.life = 0
      p.mesh.visible = false
      p.mat.opacity = 0
    }
  }

  return {
    root,
    smokeGroup,
    suspensionPivot,
    setPaint(nextPaint: number) {
      bodyMesh.geometry = getBodyGeom(nextPaint)
      roll = pitch = heave = heaveVel = prevSpeed = 0
      clearEffects()
    },
    clearEffects,
    triggerImpact(strength: number) {
      const s = T.MathUtils.clamp(strength, .1, 2.5)
      heaveVel -= .42 * s
      pitch -= .055 * s
      roll += (steerAngle >= 0 ? 1 : -1) * .025 * s
    },
    update(state) {
      const cdt = Math.min(.1, Math.max(1e-4, state.dt))
      root.position.copy(state.pos)
      root.rotation.set(state.groundPitch, state.heading, 0, 'YXZ')

      const accel = T.MathUtils.clamp((state.speed - prevSpeed) / cdt, -18, 18)
      prevSpeed = state.speed
      // Prefer authoritative 2D car physics weight transfer when supplied, fallback to kinematic estimate.
      const latFactor = T.MathUtils.clamp(state.speed * state.steerInput * .14, -1.2, 1.2)
      const targetRoll = state.dynRoll !== undefined ? state.dynRoll : T.MathUtils.clamp(-latFactor * .058, -.078, .078)
      const targetPitch = state.dynPitch !== undefined ? state.dynPitch : T.MathUtils.clamp(accel * .0048, -.048, .048)

      roll = T.MathUtils.damp(roll, targetRoll, 9.5, cdt)
      pitch = T.MathUtils.damp(pitch, targetPitch, 11, cdt)
      roadPhase += Math.abs(state.speed) * cdt * 2.4
      const roadRumble = Math.min(1, Math.abs(state.speed) / 22) * Math.sin(roadPhase) * .006
      // Spring-damper heave bounce (omega=15 rad/s, damp=14)
      heaveVel += (-225 * heave - 14 * heaveVel) * cdt
      heave = T.MathUtils.clamp(heave + heaveVel * cdt, -.09, .09)

      if (state.engageKick) kickPitch += state.engageKick
      kickPitch = T.MathUtils.damp(kickPitch, 0, 14, cdt)

      suspensionPivot.position.set(0, CG_Y + heave + roadRumble, 0)
      suspensionPivot.rotation.set(pitch + kickPitch, 0, roll, 'YXZ')

      steerAngle = T.MathUtils.damp(steerAngle, -state.steerInput * .44, 14, cdt)
      fl.steerGroup.rotation.y = steerAngle > 0 ? steerAngle * 1.07 : steerAngle * .93
      fr.steerGroup.rotation.y = steerAngle < 0 ? steerAngle * 1.07 : steerAngle * .93

      const spinDelta = (state.speed * cdt) / .306
      wheelSpin -= spinDelta
      fl.spinMesh.rotation.x = wheelSpin
      fr.spinMesh.rotation.x = wheelSpin
      // Handbrake locks rear wheels while front wheels keep rolling.
      if (!state.handbrake) rearWheelSpin -= spinDelta
      rl.spinMesh.rotation.x = rearWheelSpin
      rr.spinMesh.rotation.x = rearWheelSpin

      // Subtle independent wheel droop/compression compensation against body roll & pitch.
      const baseWheelY = .306
      fl.steerGroup.position.y = baseWheelY + T.MathUtils.clamp(-heave * .25 + roll * .18 - pitch * .22, -.04, .04)
      fr.steerGroup.position.y = baseWheelY + T.MathUtils.clamp(-heave * .25 - roll * .18 - pitch * .22, -.04, .04)
      rl.steerGroup.position.y = baseWheelY + T.MathUtils.clamp(-heave * .25 + roll * .18 + pitch * .22, -.04, .04)
      rr.steerGroup.position.y = baseWheelY + T.MathUtils.clamp(-heave * .25 - roll * .18 + pitch * .22, -.04, .04)

      // Emit world-space rear tire smoke during drift or high-speed handbrake lock.
      const drift = state.driftIntensity ?? 0
      const smoking = drift > .20 || (!!state.handbrake && Math.abs(state.speed) > 4.2)
      smokeCooldown = Math.max(0, smokeCooldown - cdt)
      if (smoking && smokeCooldown <= 0) {
        smokeCooldown = Math.max(.028, .075 - drift * .045)
        const fx = -Math.sin(state.heading), fz = -Math.cos(state.heading)
        const rx = Math.cos(state.heading), rz = -Math.sin(state.heading)
        for (const side of [-1, 1]) {
          const puff = smokePool[smokeCursor++ % smokePool.length]
          puff.life = puff.maxLife = .42 + drift * .28
          puff.mesh.position.set(
            state.pos.x + rx * (side * .78) - fx * 1.34,
            state.pos.y + .14,
            state.pos.z + rz * (side * .78) - fz * 1.34,
          )
          puff.vx = -fx * .4 + (Math.random() - .5) * .6 // rng:visual
          puff.vy = .55 + drift * .55
          puff.vz = -fz * .4 + (Math.random() - .5) * .6 // rng:visual
          puff.mesh.scale.setScalar(.55 + drift * .35)
          puff.mesh.visible = true
          puff.mat.opacity = Math.min(.52, .22 + drift * .34)
        }
      }
      for (const puff of smokePool) {
        if (puff.life <= 0) continue
        puff.life = Math.max(0, puff.life - cdt)
        const frac = puff.life / puff.maxLife
        if (frac <= 0) {
          puff.mesh.visible = false
          puff.mat.opacity = 0
        } else {
          puff.mesh.position.x += puff.vx * cdt
          puff.mesh.position.y += puff.vy * cdt
          puff.mesh.position.z += puff.vz * cdt
          puff.mesh.scale.setScalar(.55 + (1 - frac) * 1.35)
          puff.mat.opacity = frac * .44
        }
      }

      lastBraking = state.braking
      lastReversing = state.reversing
      lastHandbrake = !!state.handbrake
      const hlMode: TwoWheelHeadlightMode = state.headlight ?? 'off'
      const crankDim = state.crankDim !== undefined ? T.MathUtils.clamp(state.crankDim, 0, 1) : 1
      const engineOn = state.engineRunning !== false
      const targetHead = (hlMode === 'high' ? 1.65 : hlMode === 'low' ? 1.05 : engineOn ? 0.24 : 0) * crankDim
      const targetTail = (state.braking || state.handbrake ? 1.55 : hlMode !== 'off' ? 0.72 : engineOn ? 0.18 : 0) * crankDim
      // Incandescent-style smooth lamp decay on engine-off (~0.35s fade)
      headGlow = state.dt > 0 ? T.MathUtils.damp(headGlow, targetHead, targetHead >= headGlow ? 28 : 8.5, cdt) : targetHead
      tailGlow = state.dt > 0 ? T.MathUtils.damp(tailGlow, targetTail, targetTail >= tailGlow ? 28 : 8.5, cdt) : targetTail

      let leftSig = !!state.leftSignalLit
      let rightSig = !!state.rightSignalLit
      if (state.hazard && state.leftSignalLit === undefined && state.rightSignalLit === undefined) {
        carHazardClock += Math.max(0, state.dt)
        const pulse = Math.sin(carHazardClock * Math.PI * 3.6) >= 0
        leftSig = pulse
        rightSig = pulse
      } else if (!state.hazard) {
        carHazardClock = 0
      }

      frontLampCluster.setChannel(0, headGlow)
      frontLampCluster.setChannel(2, leftSig ? 1.25 : 0)
      frontLampCluster.setChannel(3, rightSig ? 1.25 : 0)

      rearLampCluster.setChannel(0, tailGlow)
      rearLampCluster.setChannel(1, state.reversing && engineOn ? 1.25 * crankDim : 0)
      rearLampCluster.setChannel(2, leftSig ? 1.25 : 0)
      rearLampCluster.setChannel(3, rightSig ? 1.25 : 0)

      carBeamRig.update({mode: hlMode, night: state.night ?? 0, crankDim})
    },
    probe() {
      let smokeActive = 0
      for (const p of smokePool) if (p.life > 0) smokeActive++
      const bp = carBeamRig.probe()
      return {
        roll, pitch, heave, steerAngle, wheelSpin, rearWheelSpin,
        braking: lastBraking, reversing: lastReversing, handbrake: lastHandbrake, smokeActive,
        headlight: bp.mode,
        headlightIntensity: bp.intensity,
        beamActive: bp.beamActive,
        beamDrawCalls: bp.drawCalls,
      }
    },
    dispose() {
      clearEffects()
      carBeamRig.dispose()
      frontLampCluster.dispose()
      rearLampCluster.dispose()
      for (const item of disposables) item.dispose()
      for (const g of bodyCache.values()) g.dispose()
      smokeGroup.removeFromParent()
      root.removeFromParent()
    },
  }
}
