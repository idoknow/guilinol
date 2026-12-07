import type * as THREE from 'three'
import type {Stream} from '../stream'
import type {createPhysics} from './physics'
import type {ensureAvatarRig, FootProbe} from './avatar-rig'
import type {createRiderPose} from './ride'
import type {createLocomotionAnimator} from './locomotion-anim'
import type {createTrafficMotionTracker, TrafficSlotSample} from './knockdown'
import type {SwimSystemHandle} from '../swim'
import type {SmokeSession} from '../smoke/session'
import type {SmokeMeterHandle} from '../smoke/meter'
import type {smokeVisual} from '../smoke/visual'
import type {styleCharacter} from './character'
import type {EquippedOutfit, WardrobeState, PersonalEbikeModelId} from '../game/state'
import type {vehicles} from './vehicles'
import type {FittingStageHandle} from './fitting-stage'
import type {DrinksInteractCandidate} from '../drinks'
import type {TrafficDutyController} from '../traffic-duty'
import type {Avatar} from '../../../lib/avatar'
import type {
  createDynamicEbike,
  createDynamicBicycle,
  createDynamicCar,
  EbikeModPreset,
  StaticBikeVisualOptions,
} from './vehicle-model'
import type {resolveKickstandStrict} from './kickstand'
import type {createCarGearbox, CarGearboxPersisted, CarGearboxEvent, CarGearboxResult} from './car-gearbox'
import type {
  CarRollawaySession,
  DownedBikeEntry,
  CrashSession,
  StandUpSession,
  PickupSession,
  SavedStreetPose,
  ActiveShopCamera,
  FloorGrid,
  CameraPass,
} from './walker-types'
import type {createEbikeFxController, EbikeTelemetrySnapshot} from './ebike-fx'
import type {createEbikeAudioEngine} from './ebike-audio'
import type {createCarAudioEngine} from './car-audio'
import type {VehicleRideControlInput} from '../ui/vehicle-controls'
import type {EbikeHeadlightMode} from './config'
import type {TwoWheelOperationalState} from './ebike-state-coupling'
import type R from '@dimforge/rapier3d-compat'
import type {ShopOverlayHandle} from '../ui/shop-overlay'
import type {createLampClusterMaterial} from './vehicle-lights'
import type {emotePlayback} from '../emote/playback'
import type {PoseInterpolator} from './pose-interp'
import type {walkInput} from '../ui/walk'
import type {combatController} from '../combat/controller'
import type {cameraHoldLayer} from './camera-hold'
import type * as trafficMotion from './traffic-motion'
import type * as smokingHooks from './smoking-hooks'
import type * as appearance from './appearance'
import type * as shopHooks from './shop-hooks'
import type * as interaction from './interaction'
import type * as downedBikesMod from './downed-bikes'
import type * as rideRigs from './ride-rigs'
import type * as landmarkFloor from './landmark-floor'

/**
 * Live view of walk()'s closure state for the walker modules split out of walk/index.ts (IDOK-1128).
 * walk() builds it with getters (and setters for `let` bindings), so reads and writes always hit the
 * closure variable itself; nothing is copied. Members mirror the closure declarations one to one.
 */
export interface WalkCtx {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly stream: Stream
  readonly verify: boolean
  readonly sim: Awaited<ReturnType<typeof createPhysics>>
  readonly figure: THREE.Group<THREE.Object3DEventMap>
  readonly avatarRig: ReturnType<typeof ensureAvatarRig>
  readonly ridePose: ReturnType<typeof createRiderPose>
  readonly locomotion: ReturnType<typeof createLocomotionAnimator>
  readonly syncKnockdownDomState: (down: boolean) => void
  trafficCountMesh: THREE.InstancedMesh | undefined
  trafficVisualsMesh: THREE.BatchedMesh | undefined
  readonly trafficTracker: ReturnType<typeof createTrafficMotionTracker>
  readonly trafficSamples: TrafficSlotSample[]
  readonly trafficGeomCache: Map<number, {hw: number; hl: number; h: number}>
  readonly trafficGeomBoxTmp: THREE.Box3
  readonly trafficMatTmp: THREE.Matrix4
  readonly readTrafficGeomBounds: (
    visuals: THREE.BatchedMesh,
    slot: number,
  ) => ReturnType<typeof trafficMotion.readTrafficGeomBounds>
  readonly active: boolean
  readonly swim: SwimSystemHandle | null
  readonly inDeepSwim: () => boolean
  readonly cigarette: SmokeSession
  readonly updateSmokePrompt: (label: string) => void
  readonly smokeMeter: SmokeMeterHandle | undefined
  readonly smokeHint: HTMLButtonElement
  readonly usable: () => ReturnType<typeof smokingHooks.usable>
  readonly cancelSmoke: () => ReturnType<typeof smokingHooks.cancelSmoke>
  readonly notifyDutyNoSmoking: () => ReturnType<typeof smokingHooks.notifyDutyNoSmoking>
  readonly cancelSmokeForDuty: (notify: boolean, dt?: number) => ReturnType<typeof smokingHooks.cancelSmokeForDuty>
  readonly openSmokeShop: (message?: string) => ReturnType<typeof smokingHooks.openSmokeShop>
  readonly isPassengerRiding: () => boolean
  readonly smokeAction: () => ReturnType<typeof smokingHooks.smokeAction>
  smoking: ReturnType<typeof smokeVisual> | undefined
  puffSeq: number
  dropSeq: number
  outfitController: ReturnType<typeof styleCharacter>
  readonly TRAFFIC_VOLUNTEER_OUTFIT: EquippedOutfit
  readonly rides: Awaited<ReturnType<typeof vehicles>> | null
  readonly trafficVolunteerActive: boolean
  fittingStage: FittingStageHandle | undefined
  readonly drinksBridge: {getCandidate(): DrinksInteractCandidate | null; interact(): boolean} | null
  readonly trafficDutyRef: TrafficDutyController | null
  readonly syncWalkOutfit: (w?: WardrobeState) => ReturnType<typeof appearance.syncWalkOutfit>
  readonly avatarMeshKey: (a: Avatar) => string
  appliedMeshKey: string
  appearanceVersion: number
  readonly ebikeRig: ReturnType<typeof createDynamicEbike>
  readonly bicycleRig: ReturnType<typeof createDynamicBicycle>
  readonly carRig: ReturnType<typeof createDynamicCar>
  readonly stuntMode: boolean
  readonly kickstandStrict: ReturnType<typeof resolveKickstandStrict>
  readonly carGearbox: ReturnType<typeof createCarGearbox>
  readonly carPersistedGearbox: WeakMap<THREE.Object3D, CarGearboxPersisted>
  carRollaway: CarRollawaySession | null
  carEngageKick: number
  carShake: number
  carSpeedArm: number
  bikeTipShake: number
  readonly debugRidePresets: Set<EbikeModPreset>
  readonly ebikeFx: ReturnType<typeof createEbikeFxController>
  readonly ebikeAudio: ReturnType<typeof createEbikeAudioEngine>
  readonly carAudio: ReturnType<typeof createCarAudioEngine>
  readonly ZERO_RIDE_INPUT: VehicleRideControlInput
  mountedStaticBike: THREE.Object3D | null
  mountedStaticCar: THREE.Object3D | null
  ebikeState: EbikeTelemetrySnapshot | null
  readonly downedBikes: Set<DownedBikeEntry>
  prevAudioPark: boolean
  prevAudioGear: number
  prevAudioLight: EbikeHeadlightMode
  prevAudioBlink: boolean
  prevAudioHorn: boolean
  crashSession: CrashSession | null
  standUpSession: StandUpSession | null
  pickupSession: PickupSession | null
  twoWheelOp: TwoWheelOperationalState
  readonly shopHintGroup: THREE.Group<THREE.Object3DEventMap>
  readonly shopRingGeo: THREE.RingGeometry
  readonly shopRings: ReturnType<typeof shopHooks.makeShopRings>
  readonly SHOWROOM_SIGNATURES: Record<PersonalEbikeModelId, StaticBikeVisualOptions>
  readonly ebikeShowroomGroup: THREE.Group<THREE.Object3DEventMap>
  readonly showroomBikes: ReturnType<typeof shopHooks.makeShowroomBikes>
  readonly shopEbikeShowcaseRig: ReturnType<typeof createDynamicEbike>
  savedStreetPose: SavedStreetPose | null
  shopCam: ActiveShopCamera | null
  readonly shopLookTarget: THREE.Vector3
  testRideBrakeTimer: number
  testRideOobSince: number
  readonly finishActiveTestRide: (
    reason: 'timeout' | 'out_of_bounds' | 'user' | 'dismount_far' | 'mode_switch' | 'purchase',
  ) => ReturnType<typeof shopHooks.finishActiveTestRide>
  readonly summonPersonalWithToast: (vehicleId?: string) => ReturnType<typeof shopHooks.summonPersonalWithToast>
  readonly openSafeWardrobe: () => ReturnType<typeof shopHooks.openSafeWardrobe>
  readonly openGarage: () => void
  readonly syncShopShowcaseBike: () => ReturnType<typeof shopHooks.syncShopShowcaseBike>
  readonly shopRay: R.Ray
  readonly shopBall: R.Ball
  readonly shopCamDir: THREE.Vector3
  readonly shopCamId: {x: number; y: number; z: number; w: number}
  readonly shopWallFilter: (coll: R.Collider) => boolean
  readonly updateShopShowcaseCamera: () => ReturnType<typeof shopHooks.updateShopShowcaseCamera>
  shopOverlay: ShopOverlayHandle | undefined
  readonly ensureFittingStage: () => FittingStageHandle
  readonly mountOverlay: (
    mountShopOverlay: typeof import('../ui/shop-overlay').mountShopOverlay,
  ) => ReturnType<typeof shopHooks.mountOverlay>
  readonly syncShopOverlay: () => ReturnType<typeof shopHooks.syncShopOverlay>
  readonly buildInteractionContext: () => ReturnType<typeof interaction.buildInteractionContext>
  readonly locateParkedBike: () => ReturnType<typeof shopHooks.locateParkedBike>
  lastDamagedHintAt: number
  prevTwoWheelSpeed: number
  bicyclePedalPhase: number
  bicycleFootWeight: number
  prevCarSpeed: number
  prevCarObstacle: string
  lastCarBraking: boolean
  readonly DAMAGED_BIKE_RECYCLE_DIST_M: number
  readonly downedHazardGeo: ReturnType<typeof downedBikesMod.makeDownedHazardGeo>
  readonly downedDamagedHazardGeo: ReturnType<typeof downedBikesMod.makeDownedDamagedHazardGeo>
  readonly downedHazardCluster: ReturnType<typeof createLampClusterMaterial>
  readonly attachDownedHazard: (
    mesh: THREE.Mesh,
    damaged?: boolean,
  ) => ReturnType<typeof downedBikesMod.attachDownedHazard>
  readonly removeDownedHazard: (rec: DownedBikeEntry) => ReturnType<typeof downedBikesMod.removeDownedHazard>
  readonly recycleDownedDamagedEntry: (
    rec: DownedBikeEntry,
  ) => ReturnType<typeof downedBikesMod.recycleDownedDamagedEntry>
  readonly syncCarDomDataset: () => ReturnType<typeof rideRigs.syncCarDomDataset>
  readonly handleCarGearboxEvent: (
    ev: CarGearboxEvent | 0 | undefined,
  ) => ReturnType<typeof rideRigs.handleCarGearboxEvent>
  readonly handleCarGearboxResult: (res: CarGearboxResult) => CarGearboxResult
  readonly releaseDynamicCar: () => ReturnType<typeof rideRigs.releaseDynamicCar>
  readonly releaseDynamicBike: () => ReturnType<typeof rideRigs.releaseDynamicBike>
  readonly resetEbikeForMount: (
    ride: NonNullable<WalkCtx['rides']>,
    bike: NonNullable<NonNullable<WalkCtx['rides']>['bike']>,
  ) => ReturnType<typeof rideRigs.resetEbikeForMount>
  readonly publishMountedEbike: () => ReturnType<typeof rideRigs.publishMountedEbike>
  readonly fishing: ReturnType<typeof import('../fishing/session').createFishing> | undefined
  readonly footMetrics: {soleOffset: number; footProbes: FootProbe[]}
  firstPersonHidden: boolean
  readonly soleOffset: number
  readonly footTmp: THREE.Vector3
  readonly lmFloorCache: WeakMap<THREE.Group, FloorGrid | Generator<void, FloorGrid>>
  readonly FLOOR_SLICE_MS: number
  floorSliceAt: number
  readonly _va: THREE.Vector3
  readonly _vb: THREE.Vector3
  readonly _vc: THREE.Vector3
  readonly _inst: THREE.Matrix4
  readonly getLandmarkFloorGrid: (root: THREE.Group) => FloorGrid | undefined
  readonly buildLandmarkFloorGrid: (root: THREE.Group) => Generator<void, FloorGrid>
  readonly sampleFloorTris: (
    tris: number[],
    x: number,
    z: number,
    baseY: number,
    best: number,
  ) => ReturnType<typeof landmarkFloor.sampleFloorTris>
  readonly applyFootController: () => void
  readonly mixer: THREE.AnimationMixer
  yaw: number
  pitch: number
  arm: number
  readonly facing: number
  readonly stopLocomotionActions: () => void
  readonly restoreFootLocomotion: (clipName?: string) => void
  readonly emote: ReturnType<typeof emotePlayback>
  vx: number
  vz: number
  readonly poseInterp: PoseInterpolator
  readonly resetAirTracker: (curFootY?: number) => void
  readonly input: ReturnType<typeof walkInput>
  boatLightCached: boolean
  boatLightDirty: boolean
  boatLightNightPrev: boolean
  external: {x: number; z: number; run: boolean} | null
  held: boolean
  readonly resetMotion: () => void
  readonly supportAt: (x: number, z: number, refY: number) => {y: number; slope: number; thin: boolean} | null
  wasBike: boolean
  readonly wasCar: boolean
  readonly combat: ReturnType<typeof combatController>
  readonly follow: (dt?: number, snap?: boolean, presentCamera?: CameraPass) => void
  readonly sit: () => void
  readonly holdLayer: ReturnType<typeof cameraHoldLayer>
}
