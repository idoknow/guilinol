import type * as THREE from 'three'
import type {Manifest} from '../world'
import type {Stream} from '../stream'
import type {Avatar} from '../../../lib/avatar'
import type {createPhysics} from './physics'
import type {characterModel, styleCharacter} from './character'
import type {createCameraRig} from './camera'
import type {ensureAvatarRig, FootProbe} from './avatar-rig'
import type {createRiderPose, TwoWheelCrashCause} from './ride'
import type {createDriverPose} from './car'
import type {createLocomotionAnimator} from './locomotion-anim'
import type {createTrafficMotionTracker, TrafficSlotSample, KnockdownKind} from './knockdown'
import type {SwimSystemHandle} from '../swim'
import type {SmokeSession} from '../smoke/session'
import type {SmokeMeterHandle} from '../smoke/meter'
import type {smokeVisual} from '../smoke/visual'
import type {EquippedOutfit, WardrobeState, PersonalEbikeModelId} from '../game/state'
import type {vehicles} from './vehicles'
import type {FittingStageHandle} from './fitting-stage'
import type {DrinksInteractCandidate} from '../drinks'
import type {TrafficDutyController} from '../traffic-duty'
import type {
  RiderJoints,
  createEbikeFxController,
  RiderJointName,
  EbikeTelemetrySnapshot,
  EbikeCrashReason,
} from './ebike-fx'
import type {createEbikeGripPose} from './ebike-grip'
import type {
  createDynamicEbike,
  createDynamicBicycle,
  createDynamicCar,
  EbikeModPreset,
  StaticBikeVisualOptions,
} from './vehicle-model'
import type {resolveKickstandStrict} from './kickstand'
import type {
  createCarGearbox,
  CarGearboxPersisted,
  CarGearboxEvent,
  CarGearboxResult,
  CarGearSelector,
} from './car-gearbox'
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
import type {createEbikeAudioEngine} from './ebike-audio'
import type {createCarAudioEngine} from './car-audio'
import type {VehicleRideControlInput} from '../ui/vehicle-controls'
import type {EbikeHeadlightMode} from './config'
import type {TwoWheelOperationalState, TwoWheelHeadlightMode} from './ebike-state-coupling'
import type R from '@dimforge/rapier3d-compat'
import type {ShopOverlayHandle} from '../ui/shop-overlay'
import type {createLampClusterMaterial} from './vehicle-lights'
import type {emotePlayback} from '../emote/playback'
import type {emoteWheel} from '../emote/wheel'
import type {createStaminaController, StaminaSnapshot} from './stamina'
import type {PoseInterpolator, InterpolatedPose} from './pose-interp'
import type {walkInput} from '../ui/walk'
import type {Launch} from './vehicle-launch'
import type {Landmark} from '../landmarks'
import type {combatController} from '../combat/controller'
import type {createTwoWheelGround} from './two-wheel-ground'
import type {cameraHoldLayer} from './camera-hold'
import type * as trafficMotion from './traffic-motion'
import type * as smokingHooks from './smoking-hooks'
import type * as appearance from './appearance'
import type * as shopHooks from './shop-hooks'
import type * as interaction from './interaction'
import type * as downedBikesMod from './downed-bikes'
import type * as rideRigs from './ride-rigs'
import type * as landmarkFloor from './landmark-floor'
import type * as ridesLoader from './rides-loader'
import type * as spawn from './spawn'
import type * as multiplayer from './multiplayer'
import type * as twoWheelCrash from './two-wheel-crash'
import type * as followMod from './follow'

/**
 * Live view of walk()'s closure state for the walker modules split out of walk/index.ts (IDOK-1128).
 * walk() builds it with getters (and setters for `let` bindings), so reads and writes always hit the
 * closure variable itself; nothing is copied. Members mirror the closure declarations one to one.
 */
export interface WalkCtx {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly canvas: HTMLCanvasElement
  readonly manifest: Manifest
  readonly stream: Stream
  readonly verify: boolean
  readonly profile: Avatar
  net: ReturnType<typeof import('../net').attachNet> | undefined
  readonly sim: Awaited<ReturnType<typeof createPhysics>>
  readonly model: Awaited<ReturnType<typeof characterModel>>
  netModule: typeof import('../net') | undefined
  readonly rig: ReturnType<typeof createCameraRig>
  readonly figure: THREE.Group<THREE.Object3DEventMap>
  readonly avatarRig: ReturnType<typeof ensureAvatarRig>
  readonly skinned: THREE.SkinnedMesh | undefined
  readonly traveller: THREE.Object3D<THREE.Object3DEventMap> | undefined
  readonly ridePose: ReturnType<typeof createRiderPose>
  readonly driverPose: ReturnType<typeof createDriverPose>
  readonly locomotion: ReturnType<typeof createLocomotionAnimator>
  dutyKnockdownShakePhase: number
  readonly syncKnockdownDomState: (down: boolean) => void
  readonly sampleKnockdownY: (wx: number, wz: number, refY: number) => number | null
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
  active: boolean
  readonly swim: SwimSystemHandle | null
  wasDeepSwim: boolean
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
  readonly chooseSmoke: () => ReturnType<typeof smokingHooks.chooseSmoke>
  readonly smokeAction: () => ReturnType<typeof smokingHooks.smokeAction>
  smoking: ReturnType<typeof smokeVisual> | undefined
  puffSeq: number
  dropSeq: number
  outfitController: ReturnType<typeof styleCharacter>
  readonly TRAFFIC_VOLUNTEER_OUTFIT: EquippedOutfit
  rides: Awaited<ReturnType<typeof vehicles>> | null
  loading: boolean
  readonly trafficVolunteerActive: boolean
  fittingStage: FittingStageHandle | undefined
  readonly drinksBridge: {getCandidate(): DrinksInteractCandidate | null; interact(): boolean} | null
  readonly trafficDutyRef: TrafficDutyController | null
  readonly syncWalkOutfit: (w?: WardrobeState) => ReturnType<typeof appearance.syncWalkOutfit>
  readonly avatarMeshKey: (a: Avatar) => string
  appliedMeshKey: string
  appearanceVersion: number
  readonly riderJoints: RiderJoints
  readonly applyGripPose: ReturnType<typeof createEbikeGripPose>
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
  carShakePhase: number
  carSpeedArm: number
  bikeTipShake: number
  bikeTipShakePhase: number
  readonly debugRidePresets: Set<EbikeModPreset>
  readonly ebikeFx: ReturnType<typeof createEbikeFxController>
  readonly ebikeAudio: ReturnType<typeof createEbikeAudioEngine>
  readonly carAudio: ReturnType<typeof createCarAudioEngine>
  readonly ZERO_RIDE_INPUT: VehicleRideControlInput
  readonly ebikeMountStartPos: THREE.Vector3
  readonly ebikeMountStartRot: Map<RiderJointName, [number, number, number]>
  readonly ebikeMountStartYaw: number
  ebikeMountElapsed: number
  mountedStaticBike: THREE.Object3D | null
  mountedStaticCar: THREE.Object3D | null
  ebikeState: EbikeTelemetrySnapshot | null
  readonly downedBikes: Set<DownedBikeEntry>
  readonly _seatTmp: THREE.Vector3
  readonly _rigPosTmp: THREE.Vector3
  prevAudioPark: boolean
  prevAudioGear: number
  prevAudioLight: EbikeHeadlightMode
  prevAudioBlink: boolean
  prevAudioHorn: boolean
  crashSession: CrashSession | null
  standUpSession: StandUpSession | null
  pickupSession: PickupSession | null
  twoWheelOp: TwoWheelOperationalState
  readonly carHeadlight: TwoWheelHeadlightMode
  readonly actionButton: HTMLButtonElement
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
  readonly interactArbiter: ReturnType<typeof interaction.makeInteractArbiter>
  readonly syncGameTravelState: () => ReturnType<typeof interaction.syncGameTravelState>
  readonly locateParkedBike: () => ReturnType<typeof shopHooks.locateParkedBike>
  lastDamagedHintAt: number
  prevTwoWheelSpeed: number
  bicyclePedalPhase: number
  bicycleFootWeight: number
  prevCarSpeed: number
  prevCarObstacle: string
  lastCarBraking: boolean
  actionButtonEl: HTMLButtonElement | null
  readonly MAX_WORLD_DAMAGED_BIKES: number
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
  readonly findDownedNear: (x: number, z: number, radius?: number) => DownedBikeEntry | null
  readonly syncAllDownedPoses: (
    dt?: number,
    playerX?: number,
    playerZ?: number,
  ) => ReturnType<typeof downedBikesMod.syncAllDownedPoses>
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
  readonly visualFloorAt: (x: number, z: number, baseY: number) => ReturnType<typeof landmarkFloor.visualFloorAt>
  readonly liveSoleLocalY: () => ReturnType<typeof landmarkFloor.liveSoleLocalY>
  readonly applyFootController: () => void
  readonly mixer: THREE.AnimationMixer
  yaw: number
  pitch: number
  arm: number
  swimArmCap: number
  facing: number
  bankLean: number
  strideLean: number
  readonly stopLocomotionActions: () => void
  readonly restoreFootLocomotion: (clipName?: string) => void
  readonly emote: ReturnType<typeof emotePlayback>
  readonly wheel: ReturnType<typeof emoteWheel>
  vx: number
  vz: number
  velocity: number
  grounded: boolean
  crouching: boolean
  jumpStage: 'none' | 'start' | 'air' | 'land'
  coyoteTimer: number
  jumpTimer: number
  readonly poseAlpha: number
  readonly resetWalkClock: () => void
  readonly stamina: ReturnType<typeof createStaminaController>
  readonly emitStamina: (snap: StaminaSnapshot, force?: boolean) => void
  readonly poseInterp: PoseInterpolator
  readonly visPoseOut: InterpolatedPose
  readonly resetAirTracker: (curFootY?: number) => void
  wasLandmarkHit: boolean
  wasCameraExternal: boolean
  lastFollowFov: number
  readonly isExternalCameraActive: () => boolean
  readonly input: ReturnType<typeof walkInput>
  readonly carHudBox: {strict: boolean; ignition: 'off' | 'cranking' | 'on'; selector: CarGearSelector}
  boatLightCached: boolean
  boatLightDirty: boolean
  boatLightNightPrev: boolean
  readonly safe: THREE.Vector3
  readonly spawns: object[]
  external: {x: number; z: number; run: boolean} | null
  held: boolean
  readonly launch: Launch | null
  readonly resetMotion: () => void
  readonly supportAt: (x: number, z: number, refY: number) => {y: number; slope: number; thin: boolean} | null
  readonly carSupportAt: (x: number, z: number, refY: number) => {y: number; slope: number; thin: boolean} | null
  readonly carTreadAt: (x: number, z: number, refY: number) => {y: number; slope: number; thin: boolean} | null
  readonly loadRides: () => ReturnType<typeof ridesLoader.loadRides>
  readonly BOAT_BOARD_DUR: number
  readonly BOAT_LAND_DUR: number
  readonly boatBoardFrom: THREE.Vector3
  readonly boatLandFrom: THREE.Vector3
  boatBoardElapsed: number
  readonly boatBoardYaw: number
  boatLandElapsed: number
  boatLandYaw: number
  wasBoat: boolean
  wasBike: boolean
  readonly wasCar: boolean
  bikeObstacle: string
  readonly place: (
    x: number,
    z: number,
    reason: string,
    override?: boolean,
    prefound?: ReturnType<WalkCtx['sim']['findWalkableSpawn']>,
    reject?: Parameters<WalkCtx['sim']['findWalkableSpawn']>[5],
  ) => ReturnType<typeof spawn.place>
  destination: THREE.Vector3 | null
  readonly bridgeEye: THREE.Vector3
  readonly collisionBounds: {entry: Landmark; x: number; z: number; r: number}[]
  readonly vehicleCollisionReady: (x: number, y: number, z: number) => ReturnType<typeof spawn.vehicleCollisionReady>
  lastEnterFailureCause: string | null
  lastMoveTs: number
  readonly currentActivity: () => ReturnType<typeof multiplayer.currentActivity>
  readonly currentMobility: () => import('../net').MobilityState
  readonly combat: ReturnType<typeof combatController>
  readonly vehiclePose: (y: number) => ReturnType<typeof multiplayer.vehiclePose>
  readonly captureContext: () => ReturnType<typeof multiplayer.captureContext>
  poseSpeedAt: number
  poseSpeedX: number
  poseSpeedZ: number
  poseSpeedValue: number
  readonly resetPoseSpeed: () => ReturnType<typeof multiplayer.resetPoseSpeed>
  readonly poseSpeed: () => ReturnType<typeof multiplayer.poseSpeed>
  readonly attachMp: () => ReturnType<typeof multiplayer.attachMp>
  readonly joinStatus: (joining: boolean, halted?: boolean) => ReturnType<typeof multiplayer.joinStatus>
  readonly disconnect: () => ReturnType<typeof multiplayer.disconnect>
  readonly resetWalk: (keepTestRide?: boolean) => void
  readonly canPlaceCrashOffset: (
    x: number,
    z: number,
    refY: number,
    fromX?: number,
    fromZ?: number,
  ) => ReturnType<typeof twoWheelCrash.canPlaceCrashOffset>
  readonly triggerTwoWheelCrash: (
    reason: Exclude<EbikeCrashReason, ''>,
    side: -1 | 1,
    kdOpts?: {
      kind?: KnockdownKind
      reason?: string
      severity?: number
      dir?: {x: number; z: number}
      speedMs?: number
      suppressToast?: boolean
      crashCause?: TwoWheelCrashCause
      bypassCompGate?: boolean
    },
  ) => ReturnType<typeof twoWheelCrash.triggerTwoWheelCrash>
  readonly resolveSafeRiderSpot: (
    rx: number,
    rz: number,
    bx: number,
    bz: number,
    refY: number,
    yawTarget: number,
  ) => ReturnType<typeof twoWheelCrash.resolveSafeRiderSpot>
  readonly viewBlend: number | null
  readonly camAnchor: THREE.Vector3
  readonly blendFrom: THREE.Vector3
  readonly blendTurn: THREE.Quaternion
  readonly blendEye: THREE.Quaternion
  readonly bikeGround: ReturnType<typeof createTwoWheelGround>
  readonly bikeHeightAt: (x: number, z: number, refY: number) => number | undefined
  bikeGroundMesh: THREE.Object3D | null
  carStepMesh: THREE.Object3D | null
  carStepX: number
  carStepBase: number
  carStepZ: number
  carStepLift: number
  readonly follow: (dt?: number, snap?: boolean, presentCamera?: CameraPass) => ReturnType<typeof followMod.follow>
  readonly followCamera: (dt: number, snap: boolean, poseLift: number) => ReturnType<typeof followMod.followCamera>
  readonly sit: () => ReturnType<typeof followMod.sit>
  readonly syncSceneObstacleVolumes: () => void
  camHoldBlend: number
  readonly holdAim: {forward: number; up: number; side: number}
  readonly holdLayer: ReturnType<typeof cameraHoldLayer>
}
