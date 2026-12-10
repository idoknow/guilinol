import type * as THREE from 'three'
import type {Manifest} from '../world'
import type {Stream} from '../stream'
import type {Avatar} from '../../../lib/avatar'
import type {createPhysics} from './physics'
import type {characterModel, styleCharacter} from './character'
import type {createCameraRig} from './camera'
import type {ensureAvatarRig, FootProbe} from './avatar-rig'
import type {createRiderPose, TwoWheelCrashCause} from './ride'
import type {DriverPose} from './driver-pose'
import type {DismountLock} from './mount-seq'
import type {TwoWheelDismount} from './two-wheel-pose'
import type {createLocomotionAnimator} from './locomotion-anim'
import type {createDutyProps} from '../gear/duty-props'
import type {
  createTrafficMotionTracker,
  TrafficSlotSample,
  KnockdownKind,
  BikeSlipKnockdownOptions,
  triggerKnockdown,
  KnockdownSnapshot,
} from './knockdown'
import type {SwimSystemHandle} from '../swim'
import type {SmokeSession} from '../smoke/session'
import type {SmokeMeterHandle} from '../smoke/meter'
import type {smokeVisual} from '../smoke/visual'
import type {EquippedOutfit, WardrobeState, PersonalEbikeModelId} from '../game/state'
import type {vehicles} from './vehicles'
import type {FittingStageHandle} from './fitting-stage'
import type {DrinksInteractCandidate} from '../drinks'
import type {MldInteractCandidate} from '../merryland/types.ts'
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
  PassengerSource,
  CameraPass,
} from './walker-types'
import type {createEbikeAudioEngine} from './ebike-audio'
import type {createCarAudioEngine} from './car-audio'
import type {VehicleRideControlInput, BoatHudState} from '../ui/vehicle-controls'
import type {EbikeHeadlightMode} from './config'
import type {TwoWheelOperationalState, TwoWheelHeadlightMode} from './ebike-state-coupling'
import type R from '@dimforge/rapier3d-compat'
import type {ShopOverlayHandle} from '../ui/shop-overlay'
import type {createLampClusterMaterial} from './vehicle-lights'
import type {fishingMarks} from '../fishing/marks'
import type {createSteles} from '../fishing/steles'
import type {createSpotSigns} from '../play/spot-signs'
import type {createBranchStorefronts} from '../play/branch-storefronts'
import type {ModGarageStorefront} from '../mod-garage/storefront'
import type {StreetShowHandle} from '../mod-garage/street-show'
import type {StallSystem} from '../stall'
import type {createSmokeStorefront} from '../smoke/storefront'
import type {FujiaDoor} from '../fujia/door'
import type {emotePlayback} from '../emote/playback'
import type {createTicketHandover} from '../emote/ticket-handover'
import type {emoteWheel} from '../emote/wheel'
import type {ceremonyButton} from '../flag/dock'
import type {createStepClock} from '../game-loop'
import type {createStaminaController, StaminaSnapshot} from './stamina'
import type {PoseInterpolator, InterpolatedPose} from './pose-interp'
import type {walkInput} from '../ui/walk'
import type {Launch, VehicleLaunch} from './vehicle-launch'
import type {Solid} from '../traffic/contact'
import type {Landmark} from '../landmarks'
import type {combatController} from '../combat/controller'
import type {createTwoWheelGround} from './two-wheel-ground'
import type {createPhysicsFrame, WalkPhase} from './physics-frame'
import type {cameraHoldLayer} from './camera-hold'
import type * as trafficMotion from './traffic-motion'
import type * as smokingHooks from './smoking-hooks'
import type * as appearance from './appearance'
import type * as shopHooks from './shop-hooks'
import type * as interaction from './interaction'
import type * as downedBikesMod from './downed-bikes'
import type * as rideRigs from './ride-rigs'
import type * as fishingHooks from './fishing-hooks'
import type * as landmarkFloor from './landmark-floor'
import type * as ridesLoader from './rides-loader'
import type * as spawn from './spawn'
import type * as multiplayer from './multiplayer'
import type * as twoWheelCrash from './two-wheel-crash'
import type * as followMod from './follow'
import type * as walkerApi from './walker-api'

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
  readonly driverPose: DriverPose
  /** 下车锁步行输入（汽车推门出车、两轮跨下），fixedUpdate 推进。 */
  readonly dismountLock: DismountLock
  readonly locomotion: ReturnType<typeof createLocomotionAnimator>
  readonly dutyProps: ReturnType<typeof createDutyProps>
  dutyGearState: {hasWhistle: boolean; hasFlag: boolean}
  dutyFlagHoldMode: 'stop' | 'pass' | null
  dutyFlagHoldTimer: number
  dutyKnockdownShakePhase: number
  readonly syncKnockdownDomState: (down: boolean) => void
  readonly sampleKnockdownY: (wx: number, wz: number, refY: number) => number | null
  trafficCountMesh: THREE.InstancedMesh | undefined
  trafficVisualsMesh: THREE.BatchedMesh | undefined
  readonly trafficTracker: ReturnType<typeof createTrafficMotionTracker>
  readonly blockerOut: {x: number; y: number; z: number; yaw: number; halfWidth: number; halfLength: number}
  readonly trafficSamples: TrafficSlotSample[]
  readonly trafficGeomCache: Map<number, {hw: number; hl: number; h: number}>
  readonly trafficGeomBoxTmp: THREE.Box3
  readonly trafficMatTmp: THREE.Matrix4
  readonly readTrafficGeomBounds: (
    visuals: THREE.BatchedMesh,
    slot: number,
  ) => ReturnType<typeof trafficMotion.readTrafficGeomBounds>
  readonly updateTrafficActorVelocities: () => ReturnType<typeof trafficMotion.updateTrafficActorVelocities>
  readonly findMovingTrafficHitAt: (
    preX: number,
    preZ: number,
    nextX: number,
    footY: number,
    nextZ: number,
    pushX: number,
    pushZ: number,
  ) => ReturnType<typeof trafficMotion.findMovingTrafficHitAt>
  active: boolean
  swim: SwimSystemHandle | null
  swimOverrideInput: {ascend?: boolean; dive?: boolean; sprint?: boolean} | null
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
  trafficVolunteerActive: boolean
  fittingStage: FittingStageHandle | undefined
  drinksBridge: {getCandidate(): DrinksInteractCandidate | null; interact(): boolean} | null
  merrylandBridge: {getCandidate(): MldInteractCandidate | null; interact(): boolean} | null
  trafficDutyRef: TrafficDutyController | null
  readonly syncWalkOutfit: (w?: WardrobeState) => ReturnType<typeof appearance.syncWalkOutfit>
  readonly avatarMeshKey: (a: Avatar) => string
  appliedMeshKey: string
  appearanceVersion: number
  readonly riderJoints: RiderJoints
  /** 两轮跨下展示（IDOK-1227）。 */
  readonly twoWheelDismount: TwoWheelDismount
  readonly applyGripPose: ReturnType<typeof createEbikeGripPose>
  readonly ebikeRig: ReturnType<typeof createDynamicEbike>
  readonly bicycleRig: ReturnType<typeof createDynamicBicycle>
  readonly carRig: ReturnType<typeof createDynamicCar>
  readonly stuntMode: boolean
  readonly defaultCarGta: boolean
  carGtaOverride: boolean | undefined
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
  readonly ebikeCyclePresets: () => EbikeModPreset[]
  readonly isPersonalRide: () => boolean
  readonly ebikeFx: ReturnType<typeof createEbikeFxController>
  readonly ebikeAudio: ReturnType<typeof createEbikeAudioEngine>
  readonly carAudio: ReturnType<typeof createCarAudioEngine>
  readonly ZERO_RIDE_INPUT: VehicleRideControlInput
  readonly ebikeMountStartPos: THREE.Vector3
  readonly ebikeMountStartRot: Map<RiderJointName, [number, number, number]>
  ebikeMountStartYaw: number
  ebikeMountElapsed: number
  mountedStaticBike: THREE.Object3D | null
  mountedStaticCar: THREE.Object3D | null
  ebikeState: EbikeTelemetrySnapshot | null
  autoCrashOverride: boolean | undefined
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
  carHeadlight: TwoWheelHeadlightMode
  carHeadlightManual: boolean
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
  readonly updateShopHintRings: (
    x: number,
    z: number,
    footY: number,
  ) => ReturnType<typeof shopHooks.updateShopHintRings>
  readonly locateParkedBike: () => ReturnType<typeof shopHooks.locateParkedBike>
  sharedWheelieHintAt: number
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
  readonly settleCarRollaway: (emitPhase?: 'stop' | 'epb' | 'remount') => ReturnType<typeof rideRigs.settleCarRollaway>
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
  fishing: ReturnType<typeof import('../fishing/session').createFishing> | undefined
  fishingLoad: Promise<NonNullable<WalkCtx['fishing']>> | undefined
  readonly loadFishing: ReturnType<typeof fishingHooks.makeLoadFishing>
  readonly fishingOn: boolean
  readonly swimOn: boolean
  readonly FISH_NEAR: number
  readonly fishMarks: ReturnType<typeof fishingMarks> | undefined
  readonly steles: ReturnType<typeof createSteles> | undefined
  readonly spotSigns: ReturnType<typeof createSpotSigns>
  readonly branchStorefronts: ReturnType<typeof createBranchStorefronts>
  readonly smokeStorefront: ReturnType<typeof createSmokeStorefront>
  readonly modGarageStorefront: ModGarageStorefront | undefined
  /** 乐群路改装店「炸街」（mod-garage/street-show.ts）。 */
  readonly streetShow: StreetShowHandle | undefined
  /** 三多路三轮车行与摆摊（docs/stall.md）。 */
  readonly stall: StallSystem | undefined
  readonly fujiaDoor: FujiaDoor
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
  readonly actions: Map<string, THREE.AnimationAction>
  action: THREE.AnimationAction | undefined
  activeClipName: string
  yaw: number
  pitch: number
  arm: number
  swimArmCap: number
  facing: number
  bankLean: number
  strideLean: number
  prevSpeed: number
  readonly stopLocomotionActions: () => void
  readonly forceLocomotionClip: (target: THREE.AnimationAction, isOneShot?: boolean, preserveTime?: boolean) => void
  readonly restoreFootLocomotion: (clipName?: string) => void
  readonly emote: ReturnType<typeof emotePlayback>
  readonly ticketHandover: ReturnType<typeof createTicketHandover>
  readonly canEmote: () => boolean
  readonly wheel: ReturnType<typeof emoteWheel>
  readonly saluteEnd: ReturnType<typeof ceremonyButton>
  vx: number
  vz: number
  velocity: number
  grounded: boolean
  wasGroundedFoot: boolean
  crouching: boolean
  jumpStage: 'none' | 'start' | 'air' | 'land'
  jumpStageTimer: number
  coyoteTimer: number
  jumpTimer: number
  poseAlpha: number
  readonly manualClock: ReturnType<typeof createStepClock>
  readonly walkClockEpoch: number
  readonly resetWalkClock: () => void
  readonly stamina: ReturnType<typeof createStaminaController>
  staminaUnlimited: boolean
  readonly emitStamina: (snap: StaminaSnapshot, force?: boolean) => void
  visualSpeed: number
  readonly poseInterp: PoseInterpolator
  readonly visPoseOut: InterpolatedPose
  airTracked: boolean
  airLaunchFootY: number
  airPeakFootY: number
  airMinVy: number
  prevContactKnockdownAt: number
  prevObstacleTripAt: number
  readonly resetAirTracker: (curFootY?: number) => void
  resets: number
  steps: number
  physicsMs: number
  elapsed: number
  lastHits: string[]
  wasLandmarkHit: boolean
  wasCameraExternal: boolean
  lastFollowFov: number
  readonly isExternalCameraActive: () => boolean
  readonly input: ReturnType<typeof walkInput>
  readonly carHudBox: {strict: boolean; ignition: 'off' | 'cranking' | 'on'; selector: CarGearSelector}
  readonly boatHudBox: BoatHudState
  boatLightCached: boolean
  boatLightDirty: boolean
  boatLightNightPrev: boolean
  readonly readBoatLightLit: (force?: boolean) => boolean
  readonly safe: THREE.Vector3
  readonly posOut: THREE.Vector3
  readonly footOut: THREE.Vector3
  readonly wish: THREE.Vector2
  readonly spawns: object[]
  external: {x: number; z: number; run: boolean} | null
  blockedWater: boolean
  readonly holds: ReturnType<typeof import('./hold-locks').createHoldLocks>
  readonly BANK_STUCK_SEC: number
  readonly bankAnchor: {x: number; z: number}
  bankStuck: number
  readonly still: {
    right: number
    forward: number
    run: boolean
    crouch: boolean
    jump: boolean
    ascend: boolean
    dive: boolean
  }
  readonly launch: Launch | null
  readonly beginLaunch: (hit: VehicleLaunch, foot: number) => void
  readonly endLaunch: () => void
  readonly vehicleHitAt: (
    x: number,
    footY: number,
    z: number,
    playerVx: number,
    playerVz: number,
  ) => {hit: VehicleLaunch; solid?: Solid} | undefined
  readonly launchWorld: {
    groundAt: (x: number, z: number, y: number) => number | undefined
    insideHouse: (x: number, z: number, y: number) => boolean
    pathBlocked: (x0: number, z0: number, x1: number, z1: number, y: number, endY?: number) => boolean
    withinBounds: (x: number, z: number) => boolean
  }
  readonly setSnap: (on: boolean) => void
  readonly resetMotion: () => void
  readonly supportAt: (x: number, z: number, refY: number) => {y: number; slope: number; thin: boolean} | null
  readonly carSupportAt: (x: number, z: number, refY: number) => {y: number; slope: number; thin: boolean} | null
  readonly carTreadAt: (x: number, z: number, refY: number) => {y: number; slope: number; thin: boolean} | null
  readonly trafficSupportAt: (x: number, z: number, refY: number) => {y: number; slope: number; thin: boolean} | null
  readonly busSupportAt: (x: number, z: number, refY: number) => {y: number; slope: number; thin: boolean} | null
  readonly loadRides: () => ReturnType<typeof ridesLoader.loadRides>
  readonly BOAT_BOARD_DUR: number
  readonly BOAT_LAND_DUR: number
  readonly boatBoardFrom: THREE.Vector3
  readonly boatLandFrom: THREE.Vector3
  boatBoardElapsed: number
  boatBoardYaw: number
  boatLandElapsed: number
  boatLandYaw: number
  wasBoat: boolean
  wasBike: boolean
  wasCar: boolean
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
  readonly bridge: Landmark | undefined
  readonly bridgeEye: THREE.Vector3
  readonly bridgeDistance: (x: number, z: number) => number
  readonly collisionBounds: {entry: Landmark; x: number; z: number; r: number}[]
  readonly vehicleCollisionReady: (x: number, y: number, z: number) => ReturnType<typeof spawn.vehicleCollisionReady>
  lastEnterFailureCause: string | null
  readonly enter: (
    x: number,
    z: number,
    heading: number,
    reason: string,
    override?: boolean,
    signal?: AbortSignal,
    progress?: (fraction: number, detail: string) => void,
    targetY?: number,
  ) => ReturnType<typeof spawn.enter>
  lastMoveTs: number
  readonly currentActivity: () => ReturnType<typeof multiplayer.currentActivity>
  readonly currentMobility: () => import('../net').MobilityState
  readonly combat: ReturnType<typeof combatController>
  readonly vehiclePose: (y: number) => ReturnType<typeof multiplayer.vehiclePose>
  passengerHolder: PassengerSource | null
  readonly checkSeat: (source: PassengerSource, action: string) => void
  readonly passengerPose: (
    point: THREE.Vector3,
    angle: number,
    clip: string,
    dt: number,
    hidden: boolean,
    orientation?: THREE.Quaternion,
    syncGround?: boolean,
  ) => void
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
  readonly leave: () => ReturnType<typeof multiplayer.leave>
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
  readonly beginStandUpFromCrash: (withStandUpAnim?: boolean) => ReturnType<typeof twoWheelCrash.beginStandUpFromCrash>
  readonly triggerBikeSlipKnockdownAction: (
    opts?: BikeSlipKnockdownOptions,
  ) => ReturnType<typeof twoWheelCrash.triggerBikeSlipKnockdownAction>
  viewBlend: number | null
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
  readonly terrainRay: THREE.Raycaster
  readonly boatClearance: () => ReturnType<typeof followMod.boatClearance>
  readonly sit: () => ReturnType<typeof followMod.sit>
  readonly probe: () => ReturnType<typeof walkerApi.probe>
  readonly syncSceneObstacleVolumes: () => void
  readonly physicsFrame: ReturnType<typeof createPhysicsFrame>
  readonly tick: (dt: number, steps?: number, alpha?: number) => void
  readonly applyPlayerCommands: () => void
  readonly triggerKnockdownCommand: (
    kind: Parameters<typeof triggerKnockdown>[0],
    dir: Parameters<typeof triggerKnockdown>[1],
    severity?: number,
    opts?: Parameters<typeof triggerKnockdown>[3],
  ) => KnockdownSnapshot
  readonly tickWalk: (
    dt: number,
    plannedSteps: number | undefined,
    alpha: number,
    presentCamera?: CameraPass,
  ) => Generator<WalkPhase, void, boolean | undefined>
  cameraHold: boolean
  camHoldBlend: number
  holdAim: {forward: number; up: number; side: number}
  readonly holdLayer: ReturnType<typeof cameraHoldLayer>
  readonly holdTarget: THREE.Vector3
  readonly holdEffector: THREE.Vector3
  readonly applyCameraHold: (dt: number) => void
  readonly photoSupport: (x: number, z: number, bridgeRadius?: number) => ReturnType<typeof walkerApi.photoSupport>
  readonly findUnstuck: (from?: {x: number; z: number}) => ReturnType<typeof walkerApi.findUnstuck>
  readonly guarded: <T>(context: string, run: () => T, fallback: T) => T
}
