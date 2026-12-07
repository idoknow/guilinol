import {createStepClock} from '../game-loop'
import {reportViolation,withOwner} from '../state-owner'
import {clearPlayerCommands,drainPlayerCommands} from './commands'
import {createPhysicsFrame, type WalkPhase} from './physics-frame'
import {nextTask} from '../after-entry'
import {breadcrumb,captureSignal} from '../sentry'
import {recoverFromChunkError,showRefreshPill} from '../ui/update-check'
import {saveMpSpot} from '../mp-spot'
import {pushSpot,SOLO_SPOT_KEY} from '../spot-sync'
import {safeStore} from '../lib/compat'
import {initRapierWithMemoryProbe,tryRapierLockAutoReload} from './rapier-guard'
import {cameraHoldLayer, DEFAULT_CAMERA_HOLD_AIM} from './camera-hold'
import {PoseInterpolator, type InterpolatedPose} from './pose-interp'
import {emoteWheel} from '../emote/wheel'
import {emotePlayback} from '../emote/playback'
import {ceremonyButton} from '../flag/dock'
import {createTicketHandover, bindTicketHandover} from '../emote/ticket-handover'
import {dutyEmoteByKey} from '../emote/emotes'
import {createDutyProps} from '../gear/duty-props'
import {createTrafficMotionTracker,knockdown,triggerKnockdown,isDown as isKnockdownDown,type BikeSlipKnockdownOptions,type KnockdownKind,type TrafficSlotSample} from './knockdown'
import {smokeEnabled} from '../citizen/use-item'
import {selectSlot,hotbarSlot} from '../ui/hotbar'
import {openWater,standsClear} from '../fishing/surface'
import {fishingMarks} from '../fishing/marks'
import '../fishing/report'
import {createSteles} from '../fishing/steles'
import {createSpotSigns} from '../play/spot-signs'
import {rules,validRules} from '../smoke/data'
import {createSmokeMeter} from '../smoke/meter'
import {createSmokePrompt} from '../smoke/prompt'
import {SmokeSession} from '../smoke/session'
import type {smokeVisual} from '../smoke/visual'
import {mpEnabled} from '../ui/mp-pref'
import * as THREE from 'three'
import {passengerArms} from '../helicopter/arms'
import {openWellAt,tunnelFloor,underpassFloor} from '../tunnels'
import {shouldPersistSpot} from '../safe-spot'
import {CAR_SCALE} from '../drive/scale'
import R from '@dimforge/rapier3d-compat'
import {GLTFLoader, type GLTF} from 'three/addons/loaders/GLTFLoader.js'
import type {PeaksGroup} from '../peaks'
import type {Manifest} from '../world'
import type {Stream} from '../stream'
import {walkInput} from '../ui/walk'
import type {BoatHudState, VehicleRideControlInput} from '../ui/vehicle-controls'
import {defaultAvatar, type Avatar} from '../../../lib/avatar'
import {currentAvatar,characterModel,styleCharacter} from './character'
import {avatar} from '../look/avatar'
import {bikeConfig, walkConfig as cfg, type CarDriveMode, type EbikeHeadlightMode, type EbikeTurnSignal, type EbikeUpgradeMods} from './config'
import {createStaminaController, type StaminaSnapshot} from './stamina'
import {createPhysics} from './physics'
import {playerSupport} from './support'
import {createTwoWheelGround} from './two-wheel-ground'
import {
  buildTianyuanObstacleVolume,
  createDefaultCityObstacleVolumes,
  TIANYUAN_VOLUME_ID,
  type ObstacleBox,
  type ObstacleVolumeSpec,
} from './obstacle-volumes'
import {evaluateVehicleContact,startLaunch,type Launch,type VehicleLaunch} from './vehicle-launch'
import {staticSolids,visitTrafficSolids,type Solid} from '../traffic/contact'
import {createCameraRig} from './camera'
import {isFirstPerson} from './view-mode'
import {createEbikeGripPose} from './ebike-grip'
import {touchUi} from '../ui/input-mode'
import {env} from '../look/time'
import {createDriverPose} from './car'
import {createRiderPose,type TwoWheelCrashCause} from './ride'
import {hideCompensationBanner} from '../ui/compensation-banner'
import {createEbikeAudioEngine} from './ebike-audio'
import {createCarAudioEngine} from './car-audio'
import {RIDE_SOUND_EVENT} from './ride-sound-pref'
import {seatPose} from '../carpool/seats'
import {clearAvatarPose, ensureAvatarRig, getAvatarJoint, getAvatarJoints} from './avatar-rig'
import {createLocomotionAnimator} from './locomotion-anim'
import {createSwimSystem, type SwimSystemHandle} from '../swim'
import {isGlobalHotkeyBlocked, isModalOrOverlayOpen} from './input-guard'
import {createFittingStage, type FittingStageHandle} from './fitting-stage'
import type {ShopCloseReason, ShopOverlayHandle} from '../ui/shop-overlay'
import {getPlayMode} from '../game/play-mode'
import {ownedEbikePresets} from '../game/catalog'
import {namedChild} from '../scene-named'
import {
  getState as getGameState,
  onState,
  setPrompt,
  updateTravel,
  type EquippedOutfit,
  type PersonalEbikeModelId,
} from '../game/state'
import {
  createInitialTwoWheelOpState,
  nextHeadlightMode,
  resolveTwoWheelTransition,
  type TwoWheelHeadlightMode,
  type TwoWheelOperationalState,
} from './ebike-state-coupling'
import {
  createDynamicBicycle,
  createDynamicCar,
  createDynamicEbike,
  type EbikeModPreset,
  type StaticBikeVisualOptions,
} from './vehicle-model'
import {createLampClusterMaterial} from './vehicle-lights'
import {
  resolveKickstandStrict,
} from './kickstand'
import {
  createCarGearbox,
  resolveCarStrict,
  type CarGearSelector,
  type CarGearboxAssist,
  type CarGearboxEvent,
  type CarGearboxPersisted,
  type CarGearboxResult,
} from './car-gearbox'
import {
  createEbikeFxController,
  type EbikeCrashPhase,
  type EbikeCrashReason,
  type EbikeRideControlInput,
  type EbikeTelemetrySnapshot,
  type EbikeVehicleType,
  type RiderJointName,
  type RiderJoints,
} from './ebike-fx'
import type {vehicles} from './vehicles'
import type {DrinksInteractCandidate} from '../drinks'
import type {
  TrafficDutyController,
} from '../traffic-duty'

import {mergeAvatar} from './avatar-merge'
import type {ActiveShopCamera, CameraPass, CarRollawaySession, CrashSession, DownedBikeEntry, FloorGrid, PassengerSource, PickupSession, SavedStreetPose, StandUpSession} from './walker-types'
export type {PassengerSource} from './walker-types'

import * as trafficMotion from './traffic-motion'
import * as smokingHooks from './smoking-hooks'
import * as appearance from './appearance'
import * as shopHooks from './shop-hooks'
import * as interaction from './interaction'
import * as downedBikesMod from './downed-bikes'
import * as rideRigs from './ride-rigs'
import * as landmarkFloor from './landmark-floor'
import * as ridesLoader from './rides-loader'
import * as spawn from './spawn'
import * as multiplayer from './multiplayer'
import * as twoWheelCrash from './two-wheel-crash'
import * as followMod from './follow'
import * as tickMod from './tick'
import type {WalkCtx} from './walker-ctx'

let rapierReady:Promise<void>|undefined
let avatarReady:Promise<GLTF>|undefined

export function preloadWalk() {
  rapierReady ??= initRapierWithMemoryProbe(()=>R.init()).catch(error=>{rapierReady=undefined;throw error})
  avatarReady ??= new GLTFLoader().loadAsync(avatar.path).catch(error=>{avatarReady=undefined;throw error})
  return Promise.all([rapierReady,avatarReady])
}

export async function walk(scene:THREE.Scene,camera:THREE.PerspectiveCamera,canvas:HTMLCanvasElement,manifest:Manifest,stream:Stream,peaks:PeaksGroup,verify:boolean){
  // IDOK-1128: live getters/setters over this closure for the walker modules split out of this file (walk/walker-ctx.ts).
  const ctx:WalkCtx={
    get scene(){return scene},
    get camera(){return camera},
    get canvas(){return canvas},
    get manifest(){return manifest},
    get stream(){return stream},
    get verify(){return verify},
    get profile(){return profile},
    get net(){return net},set net(v){net=v},
    get sim(){return sim},get model(){return model},
    get netModule(){return netModule},set netModule(v){netModule=v},
    get rig(){return rig},
    get figure(){return figure},get avatarRig(){return avatarRig},get skinned(){return skinned},get traveller(){return traveller},get ridePose(){return ridePose},get driverPose(){return driverPose},
    get locomotion(){return locomotion},
    get dutyProps(){return dutyProps},
    get dutyGearState(){return dutyGearState},
    get dutyFlagHoldMode(){return dutyFlagHoldMode},set dutyFlagHoldMode(v){dutyFlagHoldMode=v},get dutyFlagHoldTimer(){return dutyFlagHoldTimer},set dutyFlagHoldTimer(v){dutyFlagHoldTimer=v},
    get dutyKnockdownShakePhase(){return dutyKnockdownShakePhase},set dutyKnockdownShakePhase(v){dutyKnockdownShakePhase=v},
    get syncKnockdownDomState(){return syncKnockdownDomState},
    get sampleKnockdownY(){return sampleKnockdownY},
    get trafficCountMesh(){return trafficCountMesh},set trafficCountMesh(v){trafficCountMesh=v},
    get trafficVisualsMesh(){return trafficVisualsMesh},set trafficVisualsMesh(v){trafficVisualsMesh=v},
    get trafficTracker(){return trafficTracker},
    get trafficSamples(){return trafficSamples},
    get trafficGeomCache(){return trafficGeomCache},
    get trafficGeomBoxTmp(){return trafficGeomBoxTmp},
    get trafficMatTmp(){return trafficMatTmp},
    get readTrafficGeomBounds(){return readTrafficGeomBounds},
    get updateTrafficActorVelocities(){return updateTrafficActorVelocities},
    get findMovingTrafficHitAt(){return findMovingTrafficHitAt},
    get active(){return active},set active(v){active=v},
    get swim(){return swim},
    get swimOverrideInput(){return swimOverrideInput},set swimOverrideInput(v){swimOverrideInput=v},
    get wasDeepSwim(){return wasDeepSwim},set wasDeepSwim(v){wasDeepSwim=v},
    get inDeepSwim(){return inDeepSwim},
    get cigarette(){return cigarette},
    get updateSmokePrompt(){return updateSmokePrompt},
    get smokeMeter(){return smokeMeter},
    get smokeHint(){return smokeHint},
    get usable(){return usable},
    get cancelSmoke(){return cancelSmoke},
    get notifyDutyNoSmoking(){return notifyDutyNoSmoking},
    get cancelSmokeForDuty(){return cancelSmokeForDuty},
    get openSmokeShop(){return openSmokeShop},
    get isPassengerRiding(){return isPassengerRiding},
    get chooseSmoke(){return chooseSmoke},
    get smokeAction(){return smokeAction},
    get smoking(){return smoking},set smoking(v){smoking=v},get puffSeq(){return puffSeq},set puffSeq(v){puffSeq=v},get dropSeq(){return dropSeq},set dropSeq(v){dropSeq=v},
    get outfitController(){return outfitController},set outfitController(v){outfitController=v},
    get TRAFFIC_VOLUNTEER_OUTFIT(){return TRAFFIC_VOLUNTEER_OUTFIT},
    get rides(){return rides},set rides(v){rides=v},get loading(){return loading},set loading(v){loading=v},
    get trafficVolunteerActive(){return trafficVolunteerActive},
    get fittingStage(){return fittingStage},set fittingStage(v){fittingStage=v},
    get drinksBridge(){return drinksBridge},
    get trafficDutyRef(){return trafficDutyRef},
    get syncWalkOutfit(){return syncWalkOutfit},
    get avatarMeshKey(){return avatarMeshKey},
    get appliedMeshKey(){return appliedMeshKey},set appliedMeshKey(v){appliedMeshKey=v},
    get appearanceVersion(){return appearanceVersion},set appearanceVersion(v){appearanceVersion=v},
    get riderJoints(){return riderJoints},
    get applyGripPose(){return applyGripPose},
    get ebikeRig(){return ebikeRig},
    get bicycleRig(){return bicycleRig},
    get carRig(){return carRig},
    get stuntMode(){return stuntMode},
    get defaultCarGta(){return defaultCarGta},
    get carGtaOverride(){return carGtaOverride},
    get kickstandStrict(){return kickstandStrict},
    get carGearbox(){return carGearbox},
    get carPersistedGearbox(){return carPersistedGearbox},
    get carRollaway(){return carRollaway},set carRollaway(v){carRollaway=v},
    get carEngageKick(){return carEngageKick},set carEngageKick(v){carEngageKick=v},
    get carShake(){return carShake},set carShake(v){carShake=v},get carShakePhase(){return carShakePhase},set carShakePhase(v){carShakePhase=v},get carSpeedArm(){return carSpeedArm},set carSpeedArm(v){carSpeedArm=v},
    get bikeTipShake(){return bikeTipShake},set bikeTipShake(v){bikeTipShake=v},get bikeTipShakePhase(){return bikeTipShakePhase},set bikeTipShakePhase(v){bikeTipShakePhase=v},
    get debugRidePresets(){return debugRidePresets},
    get ebikeCyclePresets(){return ebikeCyclePresets},
    get ebikeFx(){return ebikeFx},
    get ebikeAudio(){return ebikeAudio},
    get carAudio(){return carAudio},
    get ZERO_RIDE_INPUT(){return ZERO_RIDE_INPUT},
    get ebikeMountStartPos(){return ebikeMountStartPos},get ebikeMountStartRot(){return ebikeMountStartRot},
    get ebikeMountStartYaw(){return ebikeMountStartYaw},set ebikeMountStartYaw(v){ebikeMountStartYaw=v},get ebikeMountElapsed(){return ebikeMountElapsed},set ebikeMountElapsed(v){ebikeMountElapsed=v},
    get mountedStaticBike(){return mountedStaticBike},set mountedStaticBike(v){mountedStaticBike=v},
    get mountedStaticCar(){return mountedStaticCar},set mountedStaticCar(v){mountedStaticCar=v},
    get ebikeState(){return ebikeState},set ebikeState(v){ebikeState=v},
    get autoCrashOverride(){return autoCrashOverride},
    get downedBikes(){return downedBikes},
    get _seatTmp(){return _seatTmp},get _rigPosTmp(){return _rigPosTmp},
    get prevAudioPark(){return prevAudioPark},set prevAudioPark(v){prevAudioPark=v},get prevAudioGear(){return prevAudioGear},set prevAudioGear(v){prevAudioGear=v},get prevAudioLight(){return prevAudioLight},set prevAudioLight(v){prevAudioLight=v},get prevAudioBlink(){return prevAudioBlink},set prevAudioBlink(v){prevAudioBlink=v},get prevAudioHorn(){return prevAudioHorn},set prevAudioHorn(v){prevAudioHorn=v},
    get crashSession(){return crashSession},set crashSession(v){crashSession=v},
    get standUpSession(){return standUpSession},set standUpSession(v){standUpSession=v},
    get pickupSession(){return pickupSession},set pickupSession(v){pickupSession=v},
    get twoWheelOp(){return twoWheelOp},set twoWheelOp(v){twoWheelOp=v},
    get carHeadlight(){return carHeadlight},set carHeadlight(v){carHeadlight=v},
    get carHeadlightManual(){return carHeadlightManual},set carHeadlightManual(v){carHeadlightManual=v},
    get actionButton(){return actionButton},
    get shopHintGroup(){return shopHintGroup},
    get shopRingGeo(){return shopRingGeo},
    get shopRings(){return shopRings},
    get SHOWROOM_SIGNATURES(){return SHOWROOM_SIGNATURES},
    get ebikeShowroomGroup(){return ebikeShowroomGroup},
    get showroomBikes(){return showroomBikes},
    get shopEbikeShowcaseRig(){return shopEbikeShowcaseRig},
    get savedStreetPose(){return savedStreetPose},set savedStreetPose(v){savedStreetPose=v},
    get shopCam(){return shopCam},set shopCam(v){shopCam=v},
    get shopLookTarget(){return shopLookTarget},
    get testRideBrakeTimer(){return testRideBrakeTimer},set testRideBrakeTimer(v){testRideBrakeTimer=v},
    get testRideOobSince(){return testRideOobSince},set testRideOobSince(v){testRideOobSince=v},
    get finishActiveTestRide(){return finishActiveTestRide},
    get summonPersonalWithToast(){return summonPersonalWithToast},
    get openSafeWardrobe(){return openSafeWardrobe},
    get openGarage(){return openGarage},
    get syncShopShowcaseBike(){return syncShopShowcaseBike},
    get shopRay(){return shopRay},
    get shopBall(){return shopBall},
    get shopCamDir(){return shopCamDir},
    get shopCamId(){return shopCamId},
    get shopWallFilter(){return shopWallFilter},
    get updateShopShowcaseCamera(){return updateShopShowcaseCamera},
    get shopOverlay(){return shopOverlay},set shopOverlay(v){shopOverlay=v},
    get ensureFittingStage(){return ensureFittingStage},
    get mountOverlay(){return mountOverlay},
    get syncShopOverlay(){return syncShopOverlay},
    get buildInteractionContext(){return buildInteractionContext},
    get interactArbiter(){return interactArbiter},
    get syncGameTravelState(){return syncGameTravelState},
    get updateShopHintRings(){return updateShopHintRings},
    get locateParkedBike(){return locateParkedBike},
    get sharedWheelieHintAt(){return sharedWheelieHintAt},set sharedWheelieHintAt(v){sharedWheelieHintAt=v},
    get lastDamagedHintAt(){return lastDamagedHintAt},set lastDamagedHintAt(v){lastDamagedHintAt=v},
    get prevTwoWheelSpeed(){return prevTwoWheelSpeed},set prevTwoWheelSpeed(v){prevTwoWheelSpeed=v},
    get bicyclePedalPhase(){return bicyclePedalPhase},set bicyclePedalPhase(v){bicyclePedalPhase=v},get bicycleFootWeight(){return bicycleFootWeight},set bicycleFootWeight(v){bicycleFootWeight=v},
    get prevCarSpeed(){return prevCarSpeed},set prevCarSpeed(v){prevCarSpeed=v},get prevCarObstacle(){return prevCarObstacle},set prevCarObstacle(v){prevCarObstacle=v},get lastCarBraking(){return lastCarBraking},set lastCarBraking(v){lastCarBraking=v},
    get actionButtonEl(){return actionButtonEl},set actionButtonEl(v){actionButtonEl=v},
    get MAX_WORLD_DAMAGED_BIKES(){return MAX_WORLD_DAMAGED_BIKES},
    get DAMAGED_BIKE_RECYCLE_DIST_M(){return DAMAGED_BIKE_RECYCLE_DIST_M},
    get downedHazardGeo(){return downedHazardGeo},
    get downedDamagedHazardGeo(){return downedDamagedHazardGeo},
    get downedHazardCluster(){return downedHazardCluster},
    get attachDownedHazard(){return attachDownedHazard},
    get removeDownedHazard(){return removeDownedHazard},
    get recycleDownedDamagedEntry(){return recycleDownedDamagedEntry},
    get syncCarDomDataset(){return syncCarDomDataset},
    get handleCarGearboxEvent(){return handleCarGearboxEvent},
    get handleCarGearboxResult(){return handleCarGearboxResult},
    get settleCarRollaway(){return settleCarRollaway},
    get findDownedNear(){return findDownedNear},
    get syncAllDownedPoses(){return syncAllDownedPoses},
    get releaseDynamicCar(){return releaseDynamicCar},
    get releaseDynamicBike(){return releaseDynamicBike},
    get resetEbikeForMount(){return resetEbikeForMount},
    get publishMountedEbike(){return publishMountedEbike},
    get fishing(){return fishing},
    get fishingOn(){return fishingOn},
    get FISH_NEAR(){return FISH_NEAR},
    get fishMarks(){return fishMarks},
    get steles(){return steles},
    get spotSigns(){return spotSigns},
    get footMetrics(){return footMetrics},
    get firstPersonHidden(){return firstPersonHidden},set firstPersonHidden(v){firstPersonHidden=v},
    get soleOffset(){return soleOffset},get footTmp(){return footTmp},
    get lmFloorCache(){return lmFloorCache},
    get FLOOR_SLICE_MS(){return FLOOR_SLICE_MS},
    get floorSliceAt(){return floorSliceAt},set floorSliceAt(v){floorSliceAt=v},
    get _va(){return _va},get _vb(){return _vb},get _vc(){return _vc},get _inst(){return _inst},
    get getLandmarkFloorGrid(){return getLandmarkFloorGrid},
    get buildLandmarkFloorGrid(){return buildLandmarkFloorGrid},
    get sampleFloorTris(){return sampleFloorTris},
    get visualFloorAt(){return visualFloorAt},
    get liveSoleLocalY(){return liveSoleLocalY},
    get applyFootController(){return applyFootController},
    get mixer(){return mixer},get actions(){return actions},
    get action(){return action},set action(v){action=v},get activeClipName(){return activeClipName},set activeClipName(v){activeClipName=v},get yaw(){return yaw},set yaw(v){yaw=v},get pitch(){return pitch},set pitch(v){pitch=v},get arm(){return arm},set arm(v){arm=v},get swimArmCap(){return swimArmCap},set swimArmCap(v){swimArmCap=v},get facing(){return facing},set facing(v){facing=v},get bankLean(){return bankLean},set bankLean(v){bankLean=v},get strideLean(){return strideLean},set strideLean(v){strideLean=v},get prevSpeed(){return prevSpeed},set prevSpeed(v){prevSpeed=v},
    get stopLocomotionActions(){return stopLocomotionActions},
    get forceLocomotionClip(){return forceLocomotionClip},
    get restoreFootLocomotion(){return restoreFootLocomotion},
    get emote(){return emote},
    get ticketHandover(){return ticketHandover},
    get canEmote(){return canEmote},
    get wheel(){return wheel},
    get saluteEnd(){return saluteEnd},
    get vx(){return vx},set vx(v){vx=v},get vz(){return vz},set vz(v){vz=v},get velocity(){return velocity},set velocity(v){velocity=v},get grounded(){return grounded},set grounded(v){grounded=v},get wasGroundedFoot(){return wasGroundedFoot},set wasGroundedFoot(v){wasGroundedFoot=v},get crouching(){return crouching},set crouching(v){crouching=v},get jumpStage(){return jumpStage},set jumpStage(v){jumpStage=v},get jumpStageTimer(){return jumpStageTimer},set jumpStageTimer(v){jumpStageTimer=v},get coyoteTimer(){return coyoteTimer},set coyoteTimer(v){coyoteTimer=v},get jumpTimer(){return jumpTimer},set jumpTimer(v){jumpTimer=v},get poseAlpha(){return poseAlpha},set poseAlpha(v){poseAlpha=v},
    get manualClock(){return manualClock},
    get walkClockEpoch(){return walkClockEpoch},set walkClockEpoch(v){walkClockEpoch=v},
    get resetWalkClock(){return resetWalkClock},
    get stamina(){return stamina},
    get staminaUnlimited(){return staminaUnlimited},
    get emitStamina(){return emitStamina},
    get visualSpeed(){return visualSpeed},set visualSpeed(v){visualSpeed=v},
    get poseInterp(){return poseInterp},
    get visPoseOut(){return visPoseOut},
    get airTracked(){return airTracked},set airTracked(v){airTracked=v},get airLaunchFootY(){return airLaunchFootY},set airLaunchFootY(v){airLaunchFootY=v},get airPeakFootY(){return airPeakFootY},set airPeakFootY(v){airPeakFootY=v},get airMinVy(){return airMinVy},set airMinVy(v){airMinVy=v},get prevContactKnockdownAt(){return prevContactKnockdownAt},set prevContactKnockdownAt(v){prevContactKnockdownAt=v},get prevObstacleTripAt(){return prevObstacleTripAt},set prevObstacleTripAt(v){prevObstacleTripAt=v},
    get resetAirTracker(){return resetAirTracker},
    get resets(){return resets},set resets(v){resets=v},get steps(){return steps},set steps(v){steps=v},get physicsMs(){return physicsMs},set physicsMs(v){physicsMs=v},get elapsed(){return elapsed},set elapsed(v){elapsed=v},get lastHits(){return lastHits},set lastHits(v){lastHits=v},get wasLandmarkHit(){return wasLandmarkHit},set wasLandmarkHit(v){wasLandmarkHit=v},
    get wasCameraExternal(){return wasCameraExternal},set wasCameraExternal(v){wasCameraExternal=v},get lastFollowFov(){return lastFollowFov},set lastFollowFov(v){lastFollowFov=v},
    get isExternalCameraActive(){return isExternalCameraActive},
    get input(){return input},
    get carHudBox(){return carHudBox},
    get boatHudBox(){return boatHudBox},
    get boatLightCached(){return boatLightCached},set boatLightCached(v){boatLightCached=v},get boatLightDirty(){return boatLightDirty},set boatLightDirty(v){boatLightDirty=v},get boatLightNightPrev(){return boatLightNightPrev},set boatLightNightPrev(v){boatLightNightPrev=v},
    get readBoatLightLit(){return readBoatLightLit},
    get safe(){return safe},get wish(){return wish},
    get spawns(){return spawns},
    get external(){return external},set external(v){external=v},get blockedWater(){return blockedWater},set blockedWater(v){blockedWater=v},get held(){return held},set held(v){held=v},
    get BANK_STUCK_SEC(){return BANK_STUCK_SEC},get bankAnchor(){return bankAnchor},
    get bankStuck(){return bankStuck},set bankStuck(v){bankStuck=v},
    get still(){return still},
    get launch(){return launch},set launch(v){launch=v},
    get beginLaunch(){return beginLaunch},
    get endLaunch(){return endLaunch},
    get vehicleHitAt(){return vehicleHitAt},
    get launchWorld(){return launchWorld},
    get setSnap(){return setSnap},
    get resetMotion(){return resetMotion},
    get supportAt(){return supportAt},get carSupportAt(){return carSupportAt},get carTreadAt(){return carTreadAt},
    get loadRides(){return loadRides},
    get BOAT_BOARD_DUR(){return BOAT_BOARD_DUR},get BOAT_LAND_DUR(){return BOAT_LAND_DUR},
    get boatBoardFrom(){return boatBoardFrom},get boatLandFrom(){return boatLandFrom},
    get boatBoardElapsed(){return boatBoardElapsed},set boatBoardElapsed(v){boatBoardElapsed=v},get boatBoardYaw(){return boatBoardYaw},set boatBoardYaw(v){boatBoardYaw=v},get boatLandElapsed(){return boatLandElapsed},set boatLandElapsed(v){boatLandElapsed=v},get boatLandYaw(){return boatLandYaw},set boatLandYaw(v){boatLandYaw=v},
    get wasBoat(){return wasBoat},set wasBoat(v){wasBoat=v},get wasBike(){return wasBike},set wasBike(v){wasBike=v},get wasCar(){return wasCar},set wasCar(v){wasCar=v},get bikeObstacle(){return bikeObstacle},set bikeObstacle(v){bikeObstacle=v},
    get place(){return place},
    get destination(){return destination},set destination(v){destination=v},
    get bridge(){return bridge},get bridgeEye(){return bridgeEye},
    get bridgeDistance(){return bridgeDistance},
    get collisionBounds(){return collisionBounds},
    get vehicleCollisionReady(){return vehicleCollisionReady},
    get lastEnterFailureCause(){return lastEnterFailureCause},set lastEnterFailureCause(v){lastEnterFailureCause=v},
    get lastMoveTs(){return lastMoveTs},set lastMoveTs(v){lastMoveTs=v},
    get currentActivity(){return currentActivity},
    get currentMobility(){return currentMobility},
    get combat(){return combat},
    get vehiclePose(){return vehiclePose},
    get captureContext(){return captureContext},
    get poseSpeedAt(){return poseSpeedAt},set poseSpeedAt(v){poseSpeedAt=v},get poseSpeedX(){return poseSpeedX},set poseSpeedX(v){poseSpeedX=v},get poseSpeedZ(){return poseSpeedZ},set poseSpeedZ(v){poseSpeedZ=v},get poseSpeedValue(){return poseSpeedValue},set poseSpeedValue(v){poseSpeedValue=v},
    get resetPoseSpeed(){return resetPoseSpeed},
    get poseSpeed(){return poseSpeed},
    get attachMp(){return attachMp},
    get joinStatus(){return joinStatus},
    get disconnect(){return disconnect},
    get resetWalk(){return resetWalk},
    get canPlaceCrashOffset(){return canPlaceCrashOffset},
    get triggerTwoWheelCrash(){return triggerTwoWheelCrash},
    get resolveSafeRiderSpot(){return resolveSafeRiderSpot},
    get beginStandUpFromCrash(){return beginStandUpFromCrash},
    get viewBlend(){return viewBlend},
    get camAnchor(){return camAnchor},get blendFrom(){return blendFrom},get blendTurn(){return blendTurn},get blendEye(){return blendEye},
    get bikeGround(){return bikeGround},get bikeHeightAt(){return bikeHeightAt},
    get bikeGroundMesh(){return bikeGroundMesh},set bikeGroundMesh(v){bikeGroundMesh=v},
    get carStepMesh(){return carStepMesh},set carStepMesh(v){carStepMesh=v},get carStepX(){return carStepX},set carStepX(v){carStepX=v},get carStepBase(){return carStepBase},set carStepBase(v){carStepBase=v},get carStepZ(){return carStepZ},set carStepZ(v){carStepZ=v},get carStepLift(){return carStepLift},set carStepLift(v){carStepLift=v},
    get follow(){return follow},
    get followCamera(){return followCamera},
    get sit(){return sit},
    get syncSceneObstacleVolumes(){return syncSceneObstacleVolumes},
    get applyPlayerCommands(){return applyPlayerCommands},
    get camHoldBlend(){return camHoldBlend},set camHoldBlend(v){camHoldBlend=v},
    get holdAim(){return holdAim},
    get holdLayer(){return holdLayer},
    get applyCameraHold(){return applyCameraHold},
  }
  rapierReady ??= initRapierWithMemoryProbe(()=>R.init()).catch(error=>{rapierReady=undefined;throw error})
  avatarReady ??= new GLTFLoader().loadAsync(avatar.path).catch(error=>{avatarReady=undefined;throw error})
  const profile=currentAvatar()??defaultAvatar()
  let net:ReturnType<typeof import('../net').attachNet>|undefined
  const [sim,source,model,preloadedNet]=await Promise.all([createPhysics(manifest,stream,peaks,rapierReady),avatarReady,characterModel(profile),mpEnabled()?import('../net'):undefined])
  for(const vol of createDefaultCityObstacleVolumes())sim.syncObstacleVolume(vol)
  let netModule=preloadedNet
  model.animations.push(...source.animations.filter(c=>!model.animations.some(other=>other.name===c.name)))
  const rig=createCameraRig(sim,manifest.tunnels)
  const figure=model.scene,legacySkinned=mergeAvatar(figure,avatar.color),avatarRig=ensureAvatarRig(figure,avatar.color),skinned=legacySkinned??avatarRig.skinnedMesh,traveller=figure.getObjectByName('Traveller')??avatarRig.traveller,ridePose=createRiderPose(figure),driverPose=createDriverPose(figure)
  // IDOK-602: procedural run/jump layer. Created while the skeleton is still at bind rest (before any mixer action).
  const locomotion=createLocomotionAnimator(figure,profile.body)
  const dutyProps=createDutyProps(figure,{rig:avatarRig})
  dutyProps.setVisible(false)
  let dutyGearState={hasWhistle:false,hasFlag:false}
  let dutyFlagHoldMode:'stop'|'pass'|null=null,dutyFlagHoldTimer=0
  let dutyKnockdownShakePhase=0
  let wasKnockdownDown=false
  function syncKnockdownDomState(down:boolean){
    if(down===wasKnockdownDown)return
    document.body.dataset.tdKnockdown=down?'1':'0'
    if(down){
      trafficDutyRef?.closePanel()
    }else{
      figure.rotation.x=figure.rotation.z=0
      if(traveller)traveller.rotation.set(0,0,0)
      clearAvatarPose(figure)
      if(!rides?.bike&&!rides?.car&&!rides?.boat&&!standUpSession&&!pickupSession){
        restoreFootLocomotion(avatar.clips.idle)
      }
    }
    wasKnockdownDown=down
  }
  const sampleKnockdownY=(wx:number,wz:number,refY:number)=>{
    const s=sim.sampleKnockdownGround(wx,wz,refY)??sim.groundSurface(wx,wz,refY)
    return s?visualFloorAt(wx,wz,s.y):null
  }
  let trafficCountMesh:THREE.InstancedMesh|undefined
  let trafficVisualsMesh:THREE.BatchedMesh|undefined
  const trafficTracker=createTrafficMotionTracker()
  const blockerOut={x:0,y:0,z:0,yaw:0,halfWidth:.4,halfLength:.85}
  const trafficSamples:TrafficSlotSample[]=[]
  const trafficGeomCache=new Map<number,{hw:number;hl:number;h:number}>()
  const trafficGeomBoxTmp=new THREE.Box3()
  const trafficMatTmp=new THREE.Matrix4()
  function readTrafficGeomBounds(visuals:THREE.BatchedMesh,slot:number){return trafficMotion.readTrafficGeomBounds(ctx,visuals,slot)}
  function updateTrafficActorVelocities(){return trafficMotion.updateTrafficActorVelocities(ctx)}
  function findMovingTrafficHitAt(preX:number,preZ:number,nextX:number,footY:number,nextZ:number,pushX:number,pushZ:number){return trafficMotion.findMovingTrafficHitAt(ctx,preX,preZ,nextX,footY,nextZ,pushX,pushZ)}
  // IDOK-831: the two listeners below read `active`, so it must be initialized before them.
  // It used to be declared with the animation state `let` group far below (~line 1768); a keypress
  // while the walk was still awaiting its assets then hit `!active` in the temporal dead zone and
  // threw `ReferenceError: Cannot access 'active' before initialization`.
  let active=false
  let swim:SwimSystemHandle|null=null
  let swimOverrideInput:{ascend?:boolean;dive?:boolean;sprint?:boolean}|null=null
  let wasDeepSwim=false
  const inDeepSwim=()=>Boolean(swim&&(swim.phase==='surface'||swim.phase==='diving'||swim.phase==='climbing'))
  knockdown.attachHud(document.body)
  window.addEventListener('walk:knockdown-mash',()=>{
    if(active&&knockdown.isDown)knockdown.recordRecoverMash()
  })
  window.addEventListener('keydown',event=>{
    if(!active||!knockdown.isDown||isGlobalHotkeyBlocked(event.target))return
    if(event.code==='Space'){
      event.preventDefault()
      event.stopPropagation()
      knockdown.handleKeyDown(event.code,event.repeat)
    }
  },true)
  const cigarette=new SmokeSession()
  const updateSmokePrompt=smokeEnabled()?createSmokePrompt(scene,camera):()=>{}
  const smokeMeter=smokeEnabled()?createSmokeMeter():undefined
  const smokeHint=document.createElement('button')
  smokeHint.type='button'
  smokeHint.className='smoke-hint btn-smoke'
  smokeHint.hidden=true
  if(smokeEnabled()){
    void fetch('/api/smoke').then(r=>r.json()).then(data=>{if(validRules(data))Object.assign(rules,data)}).catch(()=>{})
  }
  function usable(){return smokingHooks.usable(ctx)}
  function cancelSmoke(){return smokingHooks.cancelSmoke(ctx)}
  function notifyDutyNoSmoking(){return smokingHooks.notifyDutyNoSmoking(ctx)}
  function cancelSmokeForDuty(notify:boolean,dt=0){return smokingHooks.cancelSmokeForDuty(ctx,notify,dt)}
  function openSmokeShop(message?:string){return smokingHooks.openSmokeShop(ctx,message)}
  const isPassengerRiding=()=>Boolean(document.body.dataset.helicopter||document.body.dataset.bus||document.body.dataset.taxiRide||document.body.dataset.carpool)
  function chooseSmoke(){return smokingHooks.chooseSmoke(ctx)}
  function smokeAction(){return smokingHooks.smokeAction(ctx)}
  smokeHint.onclick=smokeAction
  window.addEventListener('smoke:slot',chooseSmoke)
  window.addEventListener('smoke:shop',()=>{void openSmokeShop()})
  window.addEventListener('smoke:cancel',cancelSmoke)
  smokingHooks.installSmokeInteractKey(ctx)
  let smoking:ReturnType<typeof smokeVisual>|undefined,puffSeq=0,dropSeq=0
  // Physics setup, styling and the rest of the walker are each long: one task apiece (IDOK-781).
  await nextTask()
  let outfitController=styleCharacter(figure,avatarRig,profile)
  await nextTask()
  const TRAFFIC_VOLUNTEER_OUTFIT:EquippedOutfit={
    top:'top_traffic_volunteer',
    bottom:'bottom_traffic_duty',
    shoes:'shoes_traffic_duty',
    hat:'hat_traffic_cap',
    bag:'bag_traffic_flag',
  }
  let rides:Awaited<ReturnType<typeof vehicles>>|null=null,loading=false
  let trafficVolunteerActive=false
  let fittingStage: FittingStageHandle | undefined
  let drinksBridge:{getCandidate():DrinksInteractCandidate|null;interact():boolean}|null=null
  let trafficDutyRef:TrafficDutyController|null=null
  function syncWalkOutfit(w=getGameState().wardrobe){return appearance.syncWalkOutfit(ctx,w)}
  const avatarMeshKey=(a:Avatar)=>`${a.body}|${a.skin}|${a.face}|${a.brows}|${a.eyes}|${a.hair}|${a.hairColor}|${a.sculpt??''}`
  let appliedMeshKey=avatarMeshKey(profile)
  let appearanceVersion=0
  appearance.installAvatarChange(ctx)
  {
    syncWalkOutfit()
  }
  const riderJoints=getAvatarJoints(figure) as RiderJoints
  const applyGripPose=createEbikeGripPose(figure)
  const ebikeRig=createDynamicEbike(0)
  ebikeRig.root.visible=false
  scene.add(ebikeRig.root)
  const bicycleRig=createDynamicBicycle(0)
  bicycleRig.root.visible=false
  scene.add(bicycleRig.root)
  const carRig=createDynamicCar(0)
  carRig.root.visible=false
  scene.add(carRig.root)
  scene.add(carRig.smokeGroup)
  const searchParams=typeof location!=='undefined'?new URLSearchParams(location.search):null
  const stuntMode=searchParams?.get('stunt')==='1'
  const gtaCarParam=searchParams?.get('gtacar')==='1'
  const defaultCarGta=!verify||gtaCarParam
  let carGtaOverride:boolean|undefined=undefined
  let kickstandStrict=resolveKickstandStrict({verify,param:searchParams?.get('kickstandStrict')??null})
  const carGearbox=createCarGearbox({
    strict:resolveCarStrict({verify,param:searchParams?.get('carStrict')??null}),
    assist:{autoIgnite:touchUi(),autoDrive:touchUi()},
  })
  const carPersistedGearbox=new WeakMap<THREE.Object3D,CarGearboxPersisted>()
  let carRollaway:CarRollawaySession|null=null
  let carEngageKick=0
  let carShake=0, carShakePhase=0, carSpeedArm=0
  let bikeTipShake=0, bikeTipShakePhase=0
  // IDOK-1115：外观预设只改外观，不再白给 motor/controller/battery 等级；个人车性能只看已购升级。
  // G 键只在 素车 + 这辆个人车已拥有的套装 之间切换；debug setMod 设过的预设本次骑行内也可切回。
  const debugRidePresets=new Set<EbikeModPreset>()
  function ebikeCyclePresets():EbikeModPreset[]{
    if(ebikeFx.vehicleType==='shared')return ['stock']
    const id=mountedStaticBike?.userData.instanceId as string|undefined
    const owned=rides?.bikeOwnership==='personal'&&id?getGameState().garage.vehicles[id]:undefined
    return [...ownedEbikePresets(owned?.ownedVisualIds??[]),...debugRidePresets]
  }
  function isPersonalRide(){return rides?.bikeOwnership==='personal'||rides?.bikeOwnership==='test_ride'}
  const ebikeFx=createEbikeFxController()
  const ebikeAudio=createEbikeAudioEngine()
  void ebikeAudio.prepare()
  const carAudio=createCarAudioEngine()
  window.addEventListener(RIDE_SOUND_EVENT,event=>ebikeAudio.setMuted((event as CustomEvent<boolean>).detail))
  const ZERO_RIDE_INPUT:VehicleRideControlInput={gearDelta:0,gearSelect:null,wheelie:false,tuck:false,recover:false,cycleMod:false,parkToggle:false,kickstandToggle:false,headlightCycle:false,turnLeftToggle:false,turnRightToggle:false,hazardToggle:false,horn:false,hornPulse:false,cruiseToggle:false,carHorn:false,carHornPulse:false,ignitionToggle:false,carGearSelect:null,boatLightToggle:false}
  const ebikeMountStartPos=new THREE.Vector3(), ebikeMountStartRot=new Map<RiderJointName,[number,number,number]>()
  let ebikeMountStartYaw=0, ebikeMountElapsed=bikeConfig.mountDuration
  let mountedStaticBike:THREE.Object3D|null=null
  let mountedStaticCar:THREE.Object3D|null=null
  let ebikeState:EbikeTelemetrySnapshot|null=null
  let autoCrashOverride:boolean|undefined=undefined
  const downedBikes=new Set<DownedBikeEntry>()
  const _seatTmp=new THREE.Vector3(), _rigPosTmp=new THREE.Vector3()
  let prevAudioPark=false, prevAudioGear=2, prevAudioLight:EbikeHeadlightMode='off', prevAudioBlink=false, prevAudioHorn=false
  let crashSession:CrashSession|null=null
  let standUpSession:StandUpSession|null=null
  let pickupSession:PickupSession|null=null
  let twoWheelOp:TwoWheelOperationalState=createInitialTwoWheelOpState()
  let carHeadlight:TwoWheelHeadlightMode='off'
  let carHeadlightManual=false

  // Unified `.vehicle-action` button shared with `vehicles.ts` and owned by `interact-arbiter.ts`.
  const actionButton=document.querySelector<HTMLButtonElement>('.vehicle-action')??(()=>{
    const b=document.createElement('button')
    b.className='vehicle-action'
    b.setAttribute('aria-keyshortcuts','F')
    b.hidden=true
    document.body.append(b)
    return b
  })()

  // Subtle zero-light ground hint rings for registered commercial venues (docs/commerce-shops-spec.md §2.1).
  const shopHintGroup=new THREE.Group()
  const shopRingGeo=new THREE.RingGeometry(1.15,1.45,32).rotateX(-Math.PI/2)
  const shopRings=shopHooks.makeShopRings(ctx)
  shopHintGroup.visible=false


  // IDOK-127: Front-of-shop 3-tier exhibition bikes reusing vehicleModel() on Shizijie raised plinths (0 dynamic lights).
  const SHOWROOM_SIGNATURES:Record<PersonalEbikeModelId,StaticBikeVisualOptions>={
    lijiang_light:{paintColor:0x6e9eb5,windshield:'clear',topbox:'none',headlightTier:0},
    city_range:{paintColor:0x266c7a,windshield:'clear',topbox:'delivery',angelEye:true,angelEyeColor:0x58f7ff,goldShock:true,headlightTier:1},
    xiangshan_gt:{paintColor:0x5c2e8a,windshield:'tinted',topbox:'none',underglow:true,underglowColor:0x20d6c1,angelEye:true,angelEyeColor:0xffc53d,goldShock:true,tailWing:true,exhaust:true,headlightTier:2},
  }
  const ebikeShowroomGroup=new THREE.Group()
  ebikeShowroomGroup.name='shizijie-ebike-showroom'
  const showroomBikes=shopHooks.makeShowroomBikes(ctx)
  ebikeShowroomGroup.visible=false
  scene.add(ebikeShowroomGroup)

  // Live 360° showcase e-bike rig positioned at `stagePos` (d=+4.2m) only while e-bike shop/garage overlay is open.
  const shopEbikeShowcaseRig=createDynamicEbike(0,undefined,'normal')
  shopEbikeShowcaseRig.root.name='shop-ebike-showcase'
  shopEbikeShowcaseRig.root.visible=false


  let savedStreetPose:SavedStreetPose|null=null
  let shopCam:ActiveShopCamera|null=null
  const shopLookTarget=new THREE.Vector3()
  let testRideBrakeTimer=0
  let testRideOobSince=0

  function finishActiveTestRide(reason:'timeout'|'out_of_bounds'|'user'|'dismount_far'|'mode_switch'|'purchase'){return shopHooks.finishActiveTestRide(ctx,reason)}

  function summonPersonalWithToast(vehicleId?:string){return shopHooks.summonPersonalWithToast(ctx,vehicleId)}

  shopHooks.installShopEvents(ctx)

  onState((s,changed)=>{
    if(changed.has('wardrobe')){
      syncWalkOutfit(s.wardrobe)
    }
  })

  function openSafeWardrobe(){return shopHooks.openSafeWardrobe(ctx)}

  const openGarage = ()=>{ if(active)shopOverlay?.openGarage() }

  function syncShopShowcaseBike(){return shopHooks.syncShopShowcaseBike(ctx)}

  const shopRay=new R.Ray({x:0,y:0,z:0},{x:0,y:1,z:0})
  const shopBall=new R.Ball(.22)
  const shopCamDir=new THREE.Vector3()
  const shopCamId={x:0,y:0,z:0,w:1}
  const shopWallFilter=(coll:R.Collider)=>{const kind=sim.kinds.get(coll.handle);return kind!==undefined&&kind!=='tree'}
  function updateShopShowcaseCamera(){return shopHooks.updateShopShowcaseCamera(ctx)}

  let shopOverlay: ShopOverlayHandle | undefined
  function ensureFittingStage(){
    return (fittingStage??=createFittingStage())
  }
  function mountOverlay(mountShopOverlay: typeof import('../ui/shop-overlay').mountShopOverlay){return shopHooks.mountOverlay(ctx,mountShopOverlay)}
  function syncShopOverlay(){return shopHooks.syncShopOverlay(ctx)}
  syncShopOverlay()
  shopHooks.installPlayModeSwitch(ctx)

  function buildInteractionContext(){return interaction.buildInteractionContext(ctx)}

  const interactArbiter=interaction.makeInteractArbiter(ctx)
  actionButton.onclick=()=>interactArbiter.trigger()

  function syncGameTravelState(){return interaction.syncGameTravelState(ctx)}

  function updateShopHintRings(x:number,z:number,footY:number){return shopHooks.updateShopHintRings(ctx,x,z,footY)}
  function locateParkedBike(){return shopHooks.locateParkedBike(ctx)}
  let sharedWheelieHintAt=0
  let lastDamagedHintAt=0
  window.addEventListener('walk:hail',()=>{if(!knockdown.isDown)locateParkedBike()})
  interaction.installWalkKeys(ctx)
  let prevTwoWheelSpeed=0
  let bicyclePedalPhase=0, bicycleFootWeight=1
  let prevCarSpeed=0, prevCarObstacle='', lastCarBraking=false
  let actionButtonEl:HTMLButtonElement|null=null
  const MAX_WORLD_DAMAGED_BIKES=3
  const DAMAGED_BIKE_RECYCLE_DIST_M=60
  const downedHazardGeo=downedBikesMod.makeDownedHazardGeo(ctx)
  const downedDamagedHazardGeo=downedBikesMod.makeDownedDamagedHazardGeo(ctx)
  const downedHazardCluster=createLampClusterMaterial()
  downedHazardCluster.setChannel(0,1.45)
  function attachDownedHazard(mesh:THREE.Mesh,damaged=false){return downedBikesMod.attachDownedHazard(ctx,mesh,damaged)}
  function removeDownedHazard(rec:DownedBikeEntry){return downedBikesMod.removeDownedHazard(ctx,rec)}
  function recycleDownedDamagedEntry(rec:DownedBikeEntry){return downedBikesMod.recycleDownedDamagedEntry(ctx,rec)}
  function syncCarDomDataset(){return rideRigs.syncCarDomDataset(ctx)}
  function handleCarGearboxEvent(ev:CarGearboxEvent|0|undefined){return rideRigs.handleCarGearboxEvent(ctx,ev)}
  function handleCarGearboxResult(res:CarGearboxResult):CarGearboxResult{return rideRigs.handleCarGearboxResult(ctx,res)}
  function settleCarRollaway(emitPhase:'stop'|'epb'|'remount'='stop'){return rideRigs.settleCarRollaway(ctx,emitPhase)}
  function findDownedNear(x:number,z:number,radius=.95):DownedBikeEntry|null{return downedBikesMod.findDownedNear(ctx,x,z,radius)}
  function syncAllDownedPoses(dt=0,playerX?:number,playerZ?:number){return downedBikesMod.syncAllDownedPoses(ctx,dt,playerX,playerZ)}
  function clearAllDowned(){return downedBikesMod.clearAllDowned(ctx)}
  function releaseDynamicCar(){return rideRigs.releaseDynamicCar(ctx)}
  function releaseDynamicBike(){return rideRigs.releaseDynamicBike(ctx)}
  function resetEbikeForMount(ride:NonNullable<typeof rides>,bike:NonNullable<NonNullable<typeof rides>['bike']>){return rideRigs.resetEbikeForMount(ctx,ride,bike)}
  function publishMountedEbike(){return rideRigs.publishMountedEbike(ctx)}
  let fishing:ReturnType<typeof import('../fishing/session').createFishing>|undefined
  let fishingLoad:Promise<NonNullable<typeof fishing>>|undefined
  const loadFishing=()=>fishingLoad??=import('../fishing/session').then(module=>fishing=module.createFishing({
    canUse:()=>active&&!isPassengerRiding()&&!combat.f.down&&!knockdown.isDown&&!rides?.bike&&!rides?.boat&&!rides?.car&&!shopOverlay?.isOpen()&&!document.querySelector('.hotbar[hidden]'),
    position:()=>sim.body.translation(),heading:()=>facing-avatar.yaw-Math.PI,
    onLand:(x,z)=>{const tile=sim.tileAt(x,z),data=tile&&stream.loaded.get(tile)
      return !!tile&&!!data&&data.water[Math.round((z-tile.z)/4)*65+Math.round((x-tile.x)/4)]===-32768},
    // 水面按 4 m 网格记录，比实际岸线粗：脚底高出水面就是站在岸上（IDOK-487）。
    ashore:()=>{const p=sim.body.translation(),tile=sim.tileAt(p.x,p.z),data=tile&&stream.loaded.get(tile)
      if(!tile||!data)return false
      return standsClear(p.y-cfg.height/2,data.water[Math.round((p.z-tile.z)/4)*65+Math.round((p.x-tile.x)/4)])},
    waterAt:(x,z)=>openWater(x,z,(west,north)=>{
      const tile=sim.tileAt(west,north),data=tile&&stream.loaded.get(tile)
      if(!tile||!data?.batch.pond)return
      const heights=data.groundMesh.geometry.getAttribute('position')
      return {corner:(north-tile.z)/4*65+(west-tile.x)/4,water:data.water,bed:data.underlay,ground:index=>heights.getY(index)}
    },sim.coveredWater),face:(angle)=>{yaw=angle+Math.PI;facing=yaw+avatar.yaw;figure.rotation.y=facing},
    teleport:(x,z,angle)=>enter(x,z,angle,'fishing'),hand:()=>avatarRig.attachmentAt?.('hand_r')??figure.getObjectByName('hand_r'),scene,
  },verify)).catch(error=>{fishingLoad=undefined;throw error})
  // 钓鱼（IDOK-336）第二版（蓄力抛竿 / 咬钩 / 单键收放线）重新开放；?fishing=0 临时关闭。
  const fishingOn=verify||new URLSearchParams(location.search).get('fishing')!=='0'
  // 游泳系统（IDOK-951）：默认开启，?swim=0 临时关闭。
  const swimOn=new URLSearchParams(location.search).get('swim')!=='0'
  swim=createSwimSystem({
    scene,sim,stream,figure,traveller,rig:avatarRig,enabled:swimOn,
    onToast:(text,ms)=>window.dispatchEvent(new CustomEvent('walk:toast',{detail:{text,ms:ms??2200}})),
    onClearToast:(matchText)=>{
      const el=document.querySelector<HTMLElement>('.toast')
      if(el&&el.classList.contains('show')&&el.textContent===matchText){
        el.classList.remove('show')
      }
    },
  })
  // 钓点可发现（IDOK-336 线上反馈）：40 m 内就亮出鱼竿格；切竿不移动玩家。
  const FISH_NEAR=40
  const fishMarks=fishingOn?fishingMarks(scene):undefined
  const steles=fishingOn?createSteles(scene,sim.syncObstacleVolume):undefined
  const spotSigns=createSpotSigns(scene,sim.syncObstacleVolume)
  window.addEventListener('fishing:slot',()=>{if(!fishingOn)return
    void loadFishing().then(session=>session.toggle()).catch(async error=>{
      console.warn('[fishing] failed to load session module',error)
      if(await recoverFromChunkError(error))return
      window.dispatchEvent(new CustomEvent('walk:toast',{detail:{text:'钓鱼模块加载失败，请稍后重试或刷新页面',ms:3200}}))
    })})
  // 无人机挂载本人飞到河面上空：用飞机当钓位强制开一局，不受 hotbar 残留状态影响。
  window.addEventListener('glol:air-fish',()=>{if(!fishingOn)return
    void loadFishing().then(session=>session.toggleAir()).catch(async error=>{
      console.warn('[fishing] failed to load air session module',error)
      if(await recoverFromChunkError(error))return
      window.dispatchEvent(new CustomEvent('walk:toast',{detail:{text:'钓鱼模块加载失败，请稍后重试或刷新页面',ms:3200}}))
    })})
  if(verify)Object.assign(window,{fishing:{teleportToSpot:async(id:string)=>(await loadFishing()).teleportToSpot(id)}})
  const footMetrics={soleOffset:avatarRig.soleOffset,footProbes:avatarRig.footProbes}
  let firstPersonHidden=false
  scene.add(figure);figure.visible=false;figure.scale.setScalar(1)
  const soleOffset=footMetrics.soleOffset, footTmp=new THREE.Vector3()
  const lmFloorCache=new WeakMap<THREE.Group,FloorGrid|Generator<void,FloorGrid>>()
  // IDOK-781: a big landmark takes hundreds of ms to index, so the index grows in 4 ms slices, at most one per 8 ms.
  // Until it is done the figure stands on the collision floor instead of the visual one.
  const FLOOR_SLICE_MS=4
  let floorSliceAt=-Infinity
  const _va=new THREE.Vector3(), _vb=new THREE.Vector3(), _vc=new THREE.Vector3(), _inst=new THREE.Matrix4()
  function getLandmarkFloorGrid(root:THREE.Group):FloorGrid|undefined{return landmarkFloor.getLandmarkFloorGrid(ctx,root)}
  function buildLandmarkFloorGrid(root:THREE.Group):Generator<void,FloorGrid>{return landmarkFloor.buildLandmarkFloorGrid(ctx,root)}
  function sampleFloorTris(tris:number[],x:number,z:number,baseY:number,best:number){return landmarkFloor.sampleFloorTris(ctx,tris,x,z,baseY,best)}
  function visualFloorAt(x:number,z:number,baseY:number){return landmarkFloor.visualFloorAt(ctx,x,z,baseY)}
  function liveSoleLocalY(){return landmarkFloor.liveSoleLocalY(ctx)}
  function applyFootController(){
    sim.controller.enableAutostep(cfg.step,cfg.stepWidth,false)
    sim.controller.setMaxSlopeClimbAngle(cfg.slope)
    sim.controller.setMinSlopeSlideAngle(cfg.slope)
  }
  const mixer=new THREE.AnimationMixer(figure),actions=new Map(model.animations.map(clip=>[clip.name,mixer.clipAction(clip)]))
  let action:THREE.AnimationAction|undefined,activeClipName='idle',yaw=0,pitch=cfg.pitch,arm=cfg.far,swimArmCap=cfg.far,facing=0,bankLean=0,strideLean=0,prevSpeed=0
  function stopLocomotionActions(){
    for(const act of actions.values())act.stop()
    action=undefined
  }
  function forceLocomotionClip(target:THREE.AnimationAction,isOneShot=false,preserveTime=false){
    locomotion.reset()
    const savedTime=preserveTime?target.time:0
    for(const act of actions.values())act.stop()
    target.reset()
    target.setLoop(isOneShot?THREE.LoopOnce:THREE.LoopRepeat,isOneShot?1:Infinity)
    target.clampWhenFinished=isOneShot
    target.setEffectiveWeight(1)
    target.play()
    if(preserveTime)target.time=savedTime
    action=target
    mixer.update(0)
  }
  function restoreFootLocomotion(clipName=activeClipName){
    const target=actions.get(clipName)??actions.get(avatar.clips.idle)
    if(!target)return
    const resolved=target.getClip().name
    const isOneShot=resolved===avatar.clips.jumpStart||resolved===avatar.clips.jumpLand
    activeClipName=resolved
    forceLocomotionClip(target,isOneShot,action===target)
  }
  const emote=emotePlayback(figure,id=>net?.emote(id),mixer)
  const ticketHandover=createTicketHandover(figure)
  bindTicketHandover(ticketHandover)
  const canEmote=()=>active&&!isPassengerRiding()&&!combat.f.down&&!combat.f.helping&&!rides?.bike&&!rides?.boat&&!rides?.car&&!inDeepSwim()&&!cigarette.active&&!isFirstPerson()&&!isModalOrOverlayOpen()&&!knockdown.isDown
  const wheel=emoteWheel(canEmote,id=>emote.play(id),{active:()=>emote.holding,release:()=>emote.stop()})
  const saluteEnd=ceremonyButton('礼毕','G',()=>emote.stop())
  canvas.addEventListener('pointerdown',event=>{if(event.pointerType==='mouse'&&event.button===0&&!emote.holding)emote.stop()})
  let vx=0,vz=0,velocity=0,grounded=false,wasGroundedFoot=true,crouching=false,jumpStage:'none'|'start'|'air'|'land'='none',jumpStageTimer=0,snapEnabled=true,coyoteTimer=0,jumpTimer=0,poseAlpha=0
  const manualClock=createStepClock()
  let walkClockEpoch=0
  function resetWalkClock(){manualClock.reset();poseAlpha=0;walkClockEpoch++;poseInterp.invalidate()}
  const stamina=createStaminaController({runSpeed:cfg.run,walkSpeed:cfg.walk})
  let staminaUnlimited=false
  let lastStaminaVal=-1,lastStaminaSig=''
  function emitStamina(snap:StaminaSnapshot,force=false){
    const sig=`${snap.tier}|${snap.phase}|${snap.draining?1:0}|${snap.recovering?1:0}|${snap.exhausted?1:0}`
    if(!force&&sig===lastStaminaSig&&Math.abs(snap.value-lastStaminaVal)<.015)return
    lastStaminaSig=sig
    lastStaminaVal=snap.value
    window.dispatchEvent(new CustomEvent('walk:stamina',{detail:snap}))
  }
  let visualSpeed=0
  const poseInterp=new PoseInterpolator()
  const visPoseOut:InterpolatedPose={x:0,y:0,z:0,yaw:0}
  let airTracked=false,airLaunchFootY=0,airPeakFootY=0,airMinVy=0,prevContactKnockdownAt=-9999,prevObstacleTripAt=-9999
  function resetAirTracker(curFootY?:number){
    airTracked=false;airMinVy=0
    if(curFootY!==undefined&&Number.isFinite(curFootY)){airLaunchFootY=curFootY;airPeakFootY=curFootY}
    else{airLaunchFootY=0;airPeakFootY=0}
  }
  let resets=0,steps=0,physicsMs=0,elapsed=0,lastHits:string[]=[],wasLandmarkHit=false
  let wasCameraExternal=false,lastFollowFov=camera.fov
  const isExternalCameraActive=()=>Boolean(trafficDutyRef?.isCameraLocked?.())
  const input=walkInput(canvas,()=>active,(dx,dy)=>{if(isExternalCameraActive())return;yaw-=dx*cfg.sensitivity;pitch=THREE.MathUtils.clamp(pitch+dy*cfg.sensitivity,-.8,1.3)},
    delta=>{if(isExternalCameraActive())return;arm=THREE.MathUtils.clamp(arm+delta*.013,cfg.zoomMin,cfg.zoomMax);if(active)follow(0,true)},
    ()=>{if(isExternalCameraActive())return;arm=arm>(cfg.far+cfg.near)/2?cfg.near:cfg.far;if(active)follow(0,true)},
    ()=>(arm-cfg.zoomMin)/(cfg.zoomMax-cfg.zoomMin))
  const warnCarNotInP=()=>{if(rides?.car&&carGearbox.strict&&carGearbox.selector!=='P')input.vehicleControls.triggerNotInPWarn(2000)}
  actionButton.addEventListener('pointerenter',warnCarNotInP)
  actionButton.addEventListener('focus',warnCarNotInP)
  const carHudBox:{strict:boolean;ignition:'off'|'cranking'|'on';selector:CarGearSelector}={strict:false,ignition:'off',selector:'P'}
  const boatHudBox:BoatHudState={probe:null,heading:0,speed:null,freeKind:null,isTourBoat:false,lightOn:false}
  let boatLightCached=false, boatLightDirty=true, boatLightNightPrev=false
  const readBoatLightLit=(force=false)=>{
    const nightOn=env.night>.12
    if(force||boatLightDirty||nightOn!==boatLightNightPrev){
      boatLightCached=rides?.boatLightProbe()?.lit??false
      boatLightDirty=false
      boatLightNightPrev=nightOn
    }
    return boatLightCached
  }
  if(smokeEnabled())document.querySelector('.walk-ui')!.append(smokeHint)
  const safe=new THREE.Vector3(),posOut=new THREE.Vector3(),footOut=new THREE.Vector3(),wish=new THREE.Vector2();const spawns:object[]=[]
  let external:{x:number,z:number,run:boolean}|null=null,blockedWater=false,held=false
  // IDOK-778: pushing for BANK_STUCK_SEC at the foot of a steep bank without getting anywhere.
  const BANK_STUCK_SEC=1.5, bankAnchor={x:0,z:0};let bankStuck=0
  const still={right:0,forward:0,run:false,crouch:false,jump:false,ascend:false,dive:false}
  sim.onWorldLocked(()=>{
    vx=vz=velocity=0;resetWalkClock()
    external=null
    rides?.stop()
    // Persist last verified safe pose (never trap-frame pose) before optional reload.
    if(getPlayMode()==='solo'&&safe.lengthSq()>0&&Number.isFinite(safe.x)&&Number.isFinite(safe.z)&&shouldPersistSpot({x:safe.x,z:safe.z,isIndoor:false})){
      saveMpSpot({x:safe.x,z:safe.z,yaw},safeStore,Date.now(),SOLO_SPOT_KEY)
      pushSpot('solo',true)
    }
    const canReload=tryRapierLockAutoReload(typeof sessionStorage!=='undefined'?sessionStorage:null)
    const lockPayload:Record<string,unknown>={reloaded:canReload,...sim.getDiagStats()}
    if(lockPayload.wasmBytes===null||(typeof lockPayload.wasmBytes==='number'&&lockPayload.wasmBytes<0))delete lockPayload.wasmBytes
    breadcrumb('rapierLockFallback',lockPayload)
    captureSignal('rapier_lock_fallback',lockPayload)
    if(canReload){
      location.reload()
      return
    }
    showRefreshPill('物理引擎异常，请刷新页面恢复')
  })
  sim.onOomBurst((label,distinctCount)=>{
    const burstPayload:Record<string,unknown>={label,distinctCount,...sim.getDiagStats()}
    if(burstPayload.wasmBytes===null||(typeof burstPayload.wasmBytes==='number'&&burstPayload.wasmBytes<0))delete burstPayload.wasmBytes
    breadcrumb('rapierOomBurst',burstPayload)
    captureSignal('rapier_oom_burst',burstPayload)
    showRefreshPill('物理碰撞加载受限，请刷新释放内存')
  })
  // IDOK-675: thrown by a vehicle. No ground snap and no stair step while in the air.
  let launch:Launch|null=null
  function beginLaunch(hit:VehicleLaunch,foot:number){
    launch=startLaunch(hit,sim.sampleKnockdownGround(sim.body.translation().x,sim.body.translation().z,foot)?.y??foot)
    velocity=hit.vy;grounded=false;vx=hit.vx;vz=hit.vz;setSnap(false)
    if(!sim.locked)sim.controller.disableAutostep()
  }
  function endLaunch(){
    if(!launch)return
    launch=null;if(!sim.locked)applyFootController()
  }
  /** The moving car or e-bike whose front has just run into the player. */
  function vehicleHitAt(x:number,footY:number,z:number,playerVx:number,playerVz:number){
    const player={x,z,vx:playerVx,vz:playerVz,radius:cfg.radius}
    let best:{hit:VehicleLaunch,solid?:Solid}|undefined
    visitTrafficSolids(x,z,solid=>{
      const {kind,speed=0,leaving,scale=1}=solid as Solid&{kind?:string,speed?:number,leaving?:boolean,scale?:number}
      if((kind!=='car'&&kind!=='scooter')||leaving||scale<.6||solid.knock)return
      if(footY>=solid.y+solid.height||footY+1.5<=solid.y)return
      const hit=evaluateVehicleContact({kind,x:solid.x,z:solid.z,fx:Math.sin(solid.yaw),fz:Math.cos(solid.yaw),halfWidth:solid.halfWidth,halfLength:solid.halfLength,speed},player)
      if(hit&&(!best||hit.closing>best.hit.closing))best={hit,solid}
    })
    return best
  }
  const launchWorld={
    groundAt:(x:number,z:number,y:number)=>sim.sampleKnockdownGround(x,z,y)?.y,
    insideHouse:(x:number,z:number,y:number)=>sim.insideHouse(x,z,y),
    pathBlocked:(x0:number,z0:number,x1:number,z1:number,y:number)=>sim.pathBlocked(x0,z0,x1,z1,y),
    withinBounds:(x:number,z:number)=>sim.withinBounds(x,z),
  }
  function setSnap(on:boolean){if(snapEnabled===on)return;snapEnabled=on;if(sim.locked)return;if(on)sim.controller.enableSnapToGround(cfg.snap);else sim.controller.disableSnapToGround()}
  function resetMotion(){endLaunch();vx=vz=velocity=visualSpeed=coyoteTimer=jumpTimer=bankLean=strideLean=prevSpeed=jumpStageTimer=0;grounded=false;wasGroundedFoot=true;crouching=false;wasLandmarkHit=false;jumpStage='none';resetAirTracker();setSnap(true);figure.rotation.x=figure.rotation.z=0;if(traveller)traveller.rotation.set(0,0,0)}
  const {supportAt,carSupportAt,carTreadAt,trafficSupportAt,busSupportAt}=playerSupport(sim)
  function loadRides(){return ridesLoader.loadRides(ctx)}
  const BOAT_BOARD_DUR=.24, BOAT_LAND_DUR=.20
  const boatBoardFrom=new THREE.Vector3(), boatLandFrom=new THREE.Vector3()
  let boatBoardElapsed=BOAT_BOARD_DUR, boatBoardYaw=0, boatLandElapsed=BOAT_LAND_DUR, boatLandYaw=0
  let wasBoat=false,wasBike=false,wasCar=false,bikeObstacle=''
  function place(x:number,z:number,reason:string,override=false,prefound?:ReturnType<typeof sim.findWalkableSpawn>,reject?:Parameters<typeof sim.findWalkableSpawn>[5]){return spawn.place(ctx,x,z,reason,override,prefound,reject)}
  let destination:THREE.Vector3|null=null
  const bridge=manifest.landmarks?.find(entry=>entry.id==='jiefang_bridge'),bridgeEye=new THREE.Vector3()
  const bridgeCenter=bridge&&new THREE.Vector3(...bridge.sphere.slice(0,3)).applyAxisAngle(new THREE.Vector3(0,1,0),THREE.MathUtils.degToRad(bridge.rotation)).add(new THREE.Vector3(...bridge.position))
  const bridgeDistance=(x:number,z:number)=>bridge&&bridgeCenter?Math.hypot(x-bridgeCenter.x,z-bridgeCenter.z)-bridge.sphere[3]:Infinity
  const collisionBounds=(manifest.landmarks??[]).filter(entry=>entry.collision!=='none').map(entry=>{
    const [cx,,cz,r]=entry.sphere, angle=THREE.MathUtils.degToRad(entry.rotation)
    return {entry,x:entry.position[0]+cx*Math.cos(angle)+cz*Math.sin(angle),z:entry.position[2]-cx*Math.sin(angle)+cz*Math.cos(angle),r}
  })
  function vehicleCollisionReady(x:number,y:number,z:number){return spawn.vehicleCollisionReady(ctx,x,y,z)}
  let lastEnterFailureCause:string|null=null
  function enter(x:number,z:number,heading:number,reason:string,override=false,signal?:AbortSignal,progress?:(fraction:number,detail:string)=>void,targetY?:number){return spawn.enter(ctx,x,z,heading,reason,override,signal,progress,targetY)}
  // 同城联机：首页开关随时生效（IDOK-192）。预载过就同步连上，没预载就先拉模块，回来时还在步行才连。
  let lastMoveTs=performance.now()
  function currentActivity(){return multiplayer.currentActivity(ctx)}
  function currentMobility():import('../net').MobilityState{return multiplayer.currentMobility(ctx)}
  const combat=multiplayer.makeCombat(ctx)
  function vehiclePose(y:number){return multiplayer.vehiclePose(ctx,y)}
  let passengerHolder:PassengerSource|null=null
  function checkSeat(source:PassengerSource,action:string){
    if(passengerHolder!==source)reportViolation(`player.passenger.${action}`,'player',`${source} (seat: ${passengerHolder??'empty'})`)
  }
  function passengerPose(point:THREE.Vector3,angle:number,clip:string,dt:number,hidden:boolean,orientation?:THREE.Quaternion){
        steles?.aerialView(point)
        figure.position.copy(point);if(orientation)figure.quaternion.copy(orientation);else figure.rotation.set(0,angle,0);figure.visible=!hidden;const next=actions.get(clip)
        if(next&&action!==next)forceLocomotionClip(next);mixer.update(dt);avatarRig.syncPose()
        const body={x:point.x,y:point.y+cfg.height/2,z:point.z};guarded('heli:pose',()=>{sim.body.setTranslation(body,true);sim.body.setNextKinematicTranslation(body);sim.syncCachedBodyPose(body)},undefined)
        sim.guardTrap('heli:net',()=>{net?.tick(dt)},undefined)
  }
  function captureContext(){return multiplayer.captureContext(ctx)}
  // 客户端上报速度：以前直接取 Math.hypot(vx,vz)，只有步行时这两个分量才被写，
  // 开车/船/无人机/直升机/乘客位时恒为 0，服务端拿到 reportedSpeed=0 无法交叉验证，
  // 后台取证也看不到真实速度。改为按相邻两次采样位移/时间求速度，全模式通用。
  let poseSpeedAt=0, poseSpeedX=0, poseSpeedZ=0, poseSpeedValue=0
  function resetPoseSpeed(){return multiplayer.resetPoseSpeed(ctx)}
  function poseSpeed(){return multiplayer.poseSpeed(ctx)}
  function attachMp(){return multiplayer.attachMp(ctx)}
  addEventListener('glol:mp-pref',()=>{if(mpEnabled())attachMp();else disconnect()})
  addEventListener('glol:mp-reconnect',()=>{if(!net)attachMp()})
  function joinStatus(joining:boolean,halted=false){return multiplayer.joinStatus(ctx,joining,halted)}
  function disconnect(){return multiplayer.disconnect(ctx)}
  function leave(){return multiplayer.leave(ctx)}
  function resetWalk(keepTestRide=false){swim?.reset();wasDeepSwim=false;swimOverrideInput=null;passengerHolder=null;clearPlayerCommands();settleCarRollaway('stop');hideCompensationBanner();combat.hide();cancelSmoke();knockdown.reset();syncKnockdownDomState(false);resetAirTracker();trafficTracker.reset();prevContactKnockdownAt=-9999;prevObstacleTripAt=-9999;dutyFlagHoldMode=null;dutyFlagHoldTimer=0;if(hotbarSlot()==='smoke')selectSlot('hand');ticketHandover.stop();ticketHandover.reset();emote.stop();emote.reset();smoking?.dispose();smoking=undefined;holdLayer.reset();camHoldBlend=0;wheel.close();cigarette.stop();if(shopOverlay?.isOpen())shopOverlay?.close('fly');outfitController.setRidingEbike(false);if(!keepTestRide)finishActiveTestRide('mode_switch');shopHintGroup.visible=false;ebikeShowroomGroup.visible=false;shopEbikeShowcaseRig.root.visible=false;for(const item of showroomBikes)item.snapped=false;destination=null;active=false;crashSession=null;standUpSession=null;pickupSession=null;twoWheelOp=createInitialTwoWheelOpState();carHeadlight='off';carHeadlightManual=false;delete document.body.dataset.carIgnition;delete document.body.dataset.carGear;clearAllDowned();releaseDynamicCar();releaseDynamicBike();input.syncRideHud(null,null);rides?.clearBoatPose(figure);rides?.show(false,keepTestRide);actionButton.hidden=true;setPrompt(null);updateTravel('fly',null);if(wasCar||wasBike)applyFootController();wasBoat=wasBike=wasCar=false;bikeObstacle='';boatBoardElapsed=BOAT_BOARD_DUR;boatLandElapsed=BOAT_LAND_DUR;ridePose.reset();driverPose.reset(false);locomotion.halt();clearAvatarPose(figure);stopLocomotionActions();mixer.stopAllAction();resetMotion();emitStamina(stamina.reset(),true);figure.visible=false;input.show(false);external=null;lastTianyuanSyncKey='';sim.clear();camera.near=1;camera.updateProjectionMatrix()}
  function canPlaceCrashOffset(x:number,z:number,refY:number,fromX?:number,fromZ?:number){return twoWheelCrash.canPlaceCrashOffset(ctx,x,z,refY,fromX,fromZ)}
  function triggerTwoWheelCrash(
    reason:Exclude<EbikeCrashReason,''>,
    side:-1|1,
    kdOpts?:{kind?:KnockdownKind;reason?:string;severity?:number;dir?:{x:number;z:number};speedMs?:number;suppressToast?:boolean;crashCause?:TwoWheelCrashCause;bypassCompGate?:boolean},){return twoWheelCrash.triggerTwoWheelCrash(ctx,reason,side,kdOpts)}
  function resolveSafeRiderSpot(rx:number,rz:number,bx:number,bz:number,refY:number,yawTarget:number){return twoWheelCrash.resolveSafeRiderSpot(ctx,rx,rz,bx,bz,refY,yawTarget)}
  function beginStandUpFromCrash(withStandUpAnim=true){return twoWheelCrash.beginStandUpFromCrash(ctx,withStandUpAnim)}
  function triggerBikeSlipKnockdownAction(opts?:BikeSlipKnockdownOptions){return twoWheelCrash.triggerBikeSlipKnockdownAction(ctx,opts)}
  let viewBlend:number|null=null
  const camAnchor=new THREE.Vector3(),blendFrom=new THREE.Vector3(),blendTurn=new THREE.Quaternion(),blendEye=new THREE.Quaternion()
  const bikeGround=createTwoWheelGround(),bikeHeightAt=(x:number,z:number,refY:number)=>supportAt(x,z,refY)?.y
  let bikeGroundMesh:THREE.Object3D|null=null
  let carStepMesh:THREE.Object3D|null=null,carStepX=0,carStepBase=0,carStepZ=0,carStepLift=0
  function follow(dt=0,snap=false,presentCamera?:CameraPass){return followMod.follow(ctx,dt,snap,presentCamera)}
  function followCamera(dt:number,snap:boolean,poseLift:number){return followMod.followCamera(ctx,dt,snap,poseLift)}
  const terrainRay=new THREE.Raycaster(undefined,new THREE.Vector3(0,-1,0))
  function boatClearance(){return followMod.boatClearance(ctx)}
  function sit(){return followMod.sit(ctx)}
  function probe(){const pos=sim.body.translation(),foot=pos.y-cfg.height/2,peak=sim.surface(pos.x,pos.z,'peak')
    const tile=sim.tileAt(pos.x,pos.z),mesh=tile&&stream.loaded.get(tile)?.groundMesh
    terrainRay.ray.origin.set(pos.x,4000,pos.z);mesh?.updateWorldMatrix(true,false)
    const inBore=tunnelFloor(manifest.tunnels,pos.x,pos.z,foot)!==undefined||underpassFloor(manifest.groundCutouts,manifest.shizijieUnderpass,pos.x,pos.z,foot)!==undefined
    const floorMesh=inBore&&tile?stream.loaded.get(tile)?.tunnel?.floor:undefined
    floorMesh?.updateWorldMatrix(true,false)
    const fringe=tile&&stream.loaded.get(tile)?.tunnel?.fringe
    fringe?.updateWorldMatrix(true,false)
    const surfaces=floorMesh?[floorMesh]:[...(mesh?[mesh]:[]),...(fringe?[fringe]:[])]
    const renderY=terrainRay.intersectObjects(surfaces,false)[0]?.point.y
    const figX=figure.position.x, figZ=figure.position.z
    const surf=sim.groundSurface(figX,figZ,foot), soleY=figure.position.y+liveSoleLocalY()
    const surfaceY=surf?visualFloorAt(figX,figZ,surf.y):undefined, footSink=surfaceY!==undefined?surfaceY-soleY:0
    return {...(verify?{smoke:cigarette.view()}:{}),x:pos.x,z:pos.z,foot,renderY,renderClearance:foot-(renderY??Infinity),clearance:foot-(sim.surface(pos.x,pos.z,'ground')?.y??Infinity),soleY,surfaceY,surfaceKind:surf?.kind,footSink,inHouse:sim.insideHouse(pos.x,pos.z,foot,foot+cfg.height)||sim.overlaps('building'),
      inPeak:(!inBore&&!!peak&&peak.y>foot+.3)||sim.overlaps('peak'),deck:sim.surface(pos.x,pos.z,'deck')?.y,wet:sim.wet(pos.x,pos.z),blockedWater,resets,steps,physicsMs,elapsed,hits:lastHits,
      contactSources:verify?Array.from({length:sim.controller.numComputedCollisions()},(_,index)=>{
        const contact=sim.controller.computedCollision(index),handle=contact?.collider?.handle
        return handle===undefined?null:{source:sim.sources.get(handle)??sim.kinds.get(handle),point:contact!.witness1,normal:contact!.normal1}
      }):[],
      planarSpeed:Math.hypot(vx,vz),stamina:stamina.getSnapshot(),grounded,verticalVelocity:velocity,crouching,animClip:activeClipName,locomotion:locomotion.probe(),facing,figPos:figure.position.toArray(),figYaw:figure.rotation.y,bikePitch:rides?.bikePitch??0,bikeY:rides?.bikeY??0,carPitch:rides?.carPitch??0,carY:rides?.carY??0,
      pedalPhase:rides?.rideKind==='bicycle'?bicyclePedalPhase:ridePose.pedalPhase,thighL:getAvatarJoint(figure,'ThighL')?.rotation.x??0,thighR:getAvatarJoint(figure,'ThighR')?.rotation.x??0,
      figPitch:figure.rotation.x,figRoll:figure.rotation.z,
      ebike:ebikeState,
      ebikeAudio:ebikeAudio.probe(),
      carAudio:carAudio.probe(),
      ebikeRig:ebikeRig.root.visible?{
        wheelie:ebikeRig.wheeliePivot.rotation.x,
        longPitch:ebikeState?.longPitch??0,
        lean:ebikeRig.leanPivot.rotation.z,
        crashRoll:ebikeRig.crashPivot.rotation.z,
        steer:ebikeRig.frontAssembly.rotation.y,
        frontWheelSpin:ebikeRig.frontWheel.rotation.x,
        rearWheelSpin:ebikeRig.rearWheel.rotation.x,
        kickstandAngle:ebikeRig.kickstandAngle,
        headlight:ebikeRig.beamProbe().mode,
        headlightIntensity:ebikeRig.beamProbe().intensity,
        beamActive:ebikeRig.beamProbe().beamActive,
        beamDrawCalls:ebikeRig.beamProbe().drawCalls,
        leftSignalLit:ebikeRig.signalProbe().leftSignalLit,
        rightSignalLit:ebikeRig.signalProbe().rightSignalLit,
        brakeLight:ebikeRig.signalProbe().brakeLight,
        signalDrawCalls:ebikeRig.signalProbe().signalDrawCalls,
        drawCallStats:ebikeRig.drawCallStats(),
        modDrawCallDelta:ebikeRig.drawCallStats().modDrawCallDelta,
        visibleModMeshes:ebikeRig.drawCallStats().visibleModMeshes,
        seatWorld:ebikeRig.seatAnchor.getWorldPosition(new THREE.Vector3()).toArray(),
      }:null,
      bicycleRig:bicycleRig.root.visible?{
        wheelie:bicycleRig.wheeliePivot.rotation.x,
        lean:bicycleRig.leanPivot.rotation.z,
        crashRoll:bicycleRig.crashPivot.rotation.z,
        steer:bicycleRig.frontAssembly.rotation.y,
        frontWheelSpin:bicycleRig.frontWheel.rotation.x,
        rearWheelSpin:bicycleRig.rearWheel.rotation.x,
        seatWorld:bicycleRig.seatAnchor.getWorldPosition(new THREE.Vector3()).toArray(),
      }:null,
      carRig:carRig.root.visible?carRig.probe():null,
      carTelemetry:rides?.carTelemetry??null,
      carGearbox:rides?.car?carGearbox.snapshot(rides.carTelemetry?.gear??1,rides.speed,lastCarBraking):null,
      carRollaway:carRollaway?{active:carRollaway.sim.active,distance:+carRollaway.sim.distance.toFixed(3),plan:carRollaway.sim.plan,stopReason:carRollaway.sim.stopReason}:null,
      kickstand:{down:!!ebikeState?.kickstandDown,strict:kickstandStrict,tipping:Array.from(downedBikes).some(r=>!!r.tip),downedCount:downedBikes.size},
      boatLight:rides?.boatLightProbe()??null,
      twoWheelFlow:(crashSession&&knockdown.phase==='rising')||standUpSession?'standing_up':crashSession?'crashed':pickupSession?'picking_up':rides?.bike?'riding':'foot',
      downedCount:downedBikes.size,
      downedBikes:Array.from(downedBikes).map(r=>({kind:r.kind,x:r.x,z:r.z,roll:r.roll,dist:Math.hypot(r.x-pos.x,r.z-pos.z)})),
      camDist:rig.distance,camClipped:rig.clipped,camBlocked:rig.blocked,camCeiling:rig.ceilingClearance,camInHouse:sim.insideHouse(camera.position.x,camera.position.z,camera.position.y),
      outfit:outfitController.getSnapshot(),
      swim:swim?.getProbe()??null,
      boat:rides?.boatProbe()??null}}
  const tianyuanShop=namedChild(scene,TIANYUAN_VOLUME_ID)
  let lastTianyuanSyncKey=''
  function syncSceneObstacleVolumes(){
    const tianyuanShopRef=tianyuanShop()
    if(!tianyuanShopRef){
      if(lastTianyuanSyncKey){lastTianyuanSyncKey='';sim.removeObstacleVolume(TIANYUAN_VOLUME_ID)}
      return
    }
    const level=typeof tianyuanShopRef.userData?.level==='number'?tianyuanShopRef.userData.level:1
    const extra=Array.isArray(tianyuanShopRef.userData?.colliders)?tianyuanShopRef.userData.colliders:undefined
    const p=tianyuanShopRef.position
    const key=`${tianyuanShopRef.id}|${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}|${tianyuanShopRef.rotation.y.toFixed(5)}|${level}|${extra?.length??0}`
    if(key===lastTianyuanSyncKey)return
    lastTianyuanSyncKey=key
    sim.syncObstacleVolume(buildTianyuanObstacleVolume([p.x,p.y,p.z],tianyuanShopRef.rotation.y,level,extra))
  }
  // Reverse LIFO reset: apply order below is locomotion.update() -> holdLayer.apply() -> smoking.tick() -> emote.tick() -> ticketHandover.tick() -> combat.tick().
  // A physics trap anywhere in the step must not escape into the animation loop: three would stop it for good (FRONTEND-Y).
  const physicsFrame=createPhysicsFrame(request=>sim.safeStep(request),()=>walkClockEpoch,()=>active&&!sim.locked&&!document.body.dataset.carpool)
  // 手动单步在主循环之外：以角色拥有者身份执行，和注册表里的 player 槽同权。
  function tick(dt:number,steps?:number,alpha=0){withOwner('player',()=>sim.guardTrap('walk:tick',()=>{
    for(const phase of tickWalk(dt,steps,alpha)){
      if(phase==='walk:tick'||phase==='vehicle:tick')sim.safeStep(phase)
    }
  },undefined))}
  /** 处理别的系统排给角色的命令（walk/commands.ts），每帧一次，在本帧控制之前。 */
  function applyPlayerCommands(){
    drainPlayerCommands(command=>{
      if(command.type==='knockdown')triggerKnockdownCommand(command.kind,command.dir,command.severity,command.opts)
    })
  }
  function triggerKnockdownCommand(kind:Parameters<typeof triggerKnockdown>[0],dir:Parameters<typeof triggerKnockdown>[1],severity?:number,opts?:Parameters<typeof triggerKnockdown>[3]){
    if(trafficDutyRef && !trafficDutyRef.canStartKnockdown())return knockdown.getSnapshot()
    const snap=guarded('walk:knockdown',()=>triggerKnockdown(kind,dir,severity,opts),knockdown.getSnapshot())
    syncKnockdownDomState(knockdown.isDown)
    return snap
  }
  function tickWalk(dt:number,plannedSteps:number|undefined,alpha:number,presentCamera?:CameraPass):Generator<WalkPhase,void,boolean|undefined>{return tickMod.tickWalk(ctx,dt,plannedSteps,alpha,presentCamera)}
  let cameraHold=false,camHoldBlend=0
  let holdAim={...DEFAULT_CAMERA_HOLD_AIM}
  const holdLayer=cameraHoldLayer(figure),holdTarget=holdLayer.target,holdEffector=new THREE.Vector3()
  function applyCameraHold(dt:number){
    const target=cameraHold||hotbarSlot()==='fishing'?1:0
    camHoldBlend+=Math.sign(target-camHoldBlend)*Math.min(Math.abs(target-camHoldBlend),Math.max(dt,.001)*5)
    holdLayer.apply(camHoldBlend,holdAim)
  }
  function photoSupport(x:number,z:number,bridgeRadius?:number){
    const tile=sim.tileAt(x,z), data=tile&&stream.loaded.get(tile)
    if(!tile||!data)throw Error(`Missing detail at ${x},${z}`)
    sim.sync(x,z)
    const water=data.water[Math.round((z-tile.z)/4)*65+Math.round((x-tile.x)/4)]
    const waterY=water===-32768?-Infinity:water/10
    function deckAt(east:number,south:number){
      const deck=sim.surface(east,south,'deck')
      if(deck)return deck
      // Guanyi's pedestrian promenade is a landmark tread over a dry bank tile.
      if(bridgeRadius!==undefined || Number.isFinite(waterY)){
        const tread=sim.surface(east,south,'landmark')
        if(tread && tread.slope<=cfg.slope && tread.y>waterY)return tread
      }
      return null
    }
    const deck=deckAt(x,z)
    if(deck)return {kind:'deck',y:Math.max(deck.y,waterY),sampleDistance:0}
    // Known on-bridge photo, but the recorded point lies beside the narrow span.
    // Borrow only elevation inside the EXIF uncertainty circle. Keep the original X/Z.
    if(bridgeRadius!==undefined && bridgeRadius>0 && Number.isFinite(waterY)){
      let nearest:null|{kind:string,y:number,sampleDistance:number}=null
      const steps=Math.ceil(bridgeRadius/.5)
      for(let i=-steps;i<=steps;i++)for(let j=-steps;j<=steps;j++){
        const d=Math.hypot(i,j)*.5
        if(!d||d>bridgeRadius||(nearest&&d>=nearest.sampleDistance))continue
        const hit=deckAt(x+i*.5,z+j*.5)
        if(hit)nearest={kind:'deck',y:Math.max(hit.y,waterY),sampleDistance:d}
      }
      if(nearest)return nearest
    }
    for(const kind of ['sidewalk','road','ground'] as const){
      const hit=sim.surface(x,z,kind)
      if(hit)return {kind,y:Math.max(hit.y,waterY),sampleDistance:0}
    }
    throw Error(`Missing support at ${x},${z}`)
  }
  // IDOK-234 复位：从人物当前位置（from 仅供验收脚本模拟落水点）找最近的平地（不含原地），交给 main.walkTo 走传送流程。
  function findUnstuck(from?:{x:number,z:number}){if(!active)return null;const p=from??rides?.boat?.position??sim.body.translation();sim.sync(p.x,p.z);const spot=sim.findFlatGround(p.x,p.z)
    if(verify)spawns.push({reason:'unstuck-probe',from:[p.x,p.z],to:spot?[spot.x,spot.z]:null,distance:spot?Math.hypot(spot.x-p.x,spot.z-p.z):null,rule:spot?.rule??'none'})
    return spot&&{x:spot.x,z:spot.z,distance:Math.hypot(spot.x-p.x,spot.z-p.z),rule:spot.rule}}
  // Entry points other systems call in the same frame, outside tick(): do nothing once locked, and lock instead of throwing on a trap.
  function guarded<T>(context:string,run:()=>T,fallback:T):T{return sim.locked?fallback:sim.guardTrap(context,run,fallback)}
  return {
    // Traffic, drones and the water mirror call these from the same frame, outside tick().
    supportAt:(x:number,z:number,refY:number)=>sim.guardTrap('walk:supportAt',()=>supportAt(x,z,refY),null),
    carSupportAt:(x:number,z:number,refY:number)=>sim.guardTrap('walk:carSupportAt',()=>carSupportAt(x,z,refY),null),
    trafficSupportAt:(x:number,z:number,refY:number)=>sim.guardTrap('walk:trafficSupportAt',()=>trafficSupportAt(x,z,refY),null),
    busSupportAt:(x:number,z:number,refY:number)=>sim.guardTrap('walk:busSupportAt',()=>busSupportAt(x,z,refY),null),
    // Ambient footsteps read the ground kind under the walker.
    supportKindAt:(x:number,z:number,refY:number)=>guarded('walk:supportKindAt',()=>sim.groundSurface(x,z,refY)?.kind,undefined),
    emote,blockedAt:(x:number,y:number,z:number)=>sim.guardTrap('walk:blockedAt',()=>sim.isBlockedAt(x,y,z),false),
    ...(verify?{collisionStats:sim.getDiagStats}:{}),
    // IDOK-528: water surface under a point, so drones can ditch in a river/lake.
    waterAt:(x:number,z:number)=>openWater(x,z,(west,north)=>{
      const tile=sim.tileAt(west,north),data=tile&&stream.loaded.get(tile)
      if(!tile||!data?.batch.pond)return
      const heights=data.groundMesh.geometry.getAttribute('position')
      return {corner:(north-tile.z)/4*65+(west-tile.x)/4,water:data.water,bed:data.underlay,ground:index=>heights.getY(index)}
    },(...args:Parameters<typeof sim.coveredWater>)=>guarded('walk:coveredWater',()=>sim.coveredWater(...args),false)),
    frame:{
      /** `input` system: sample held movement input once per frame, before `begin` (docs/game-loop.md). */
      input:()=>active?input.sample():undefined,
      begin:(dt:number,alpha:number,steps:number,presentCamera?:CameraPass)=>sim.guardTrap('walk:tick',()=>physicsFrame.begin(tickWalk(dt,steps,alpha,presentCamera)),undefined),
      control:()=>sim.guardTrap('walk:tick',physicsFrame.control,undefined),
      physics:()=>sim.guardTrap('walk:tick',physicsFrame.physics,undefined),
      present:()=>sim.guardTrap('walk:tick',physicsFrame.present,undefined),
    },
    get net(){return net},combat,canRescue:()=>combat.hasRescueTarget(),photoSupport,enter,leave,tick,findUnstuck,get destination(){return destination},spawns,probe,boatClearance,parked(kind?:import('./ride').RideKind|'car'){return rides?.parked(kind)??[]},get freeMoorings(){return rides?.freeMoorings()??[]},get boatKind(){return rides?.freeKind??null},get obstacle(){return bikeObstacle},get vehicle(){return rides?.car?'car':rides?.bike?(rides.rideKind==='bicycle'?'bicycle':'bike'):rides?.boat?'boat':'foot'},get heading(){return rides?.heading??0},get speed(){return rides?.speed??0},get footSpeed(){return Math.hypot(vx,vz)},get grounded(){return grounded},get active(){return active},drive(x:number,z:number,run=true){external={x,z,run}},
    stamina:{
      get state(){return stamina.getSnapshot()},
      getSnapshot:()=>stamina.getSnapshot(),
      recover:()=>withOwner('player',()=>{const snap=stamina.reset();emitStamina(snap,true);return snap}),
      ...(verify?{
        setValue:(sec:number,exhausted?:boolean)=>{const snap=stamina.setValue(sec,exhausted);emitStamina(snap,true);return snap},
        reset:()=>{const snap=stamina.reset();emitStamina(snap,true);return snap},
        setUnlimited:(on:boolean)=>{staminaUnlimited=Boolean(on);if(staminaUnlimited)emitStamina(stamina.reset(),true)},
      }:{}),
    },
    swim:{
      get state(){return swim?.getSnapshot()??null},
      getSnapshot:()=>swim?.getSnapshot()??null,
      getProbe:()=>swim?.getProbe()??null,
      climbShore:()=>swim?.climbShore()??false,
      getFxCounts:()=>swim?.getFxCounts()??{rings:0,drops:0,bubbles:0,visible:false},
      ...(verify?{
        setOxygen:(sec:number,exhausted?:boolean)=>swim?.setOxygen(sec,exhausted)??null,
        setControl:(ctrl:{ascend?:boolean;dive?:boolean;sprint?:boolean}|null)=>{swimOverrideInput=ctrl},
        reset:()=>{swim?.reset();wasDeepSwim=false;swimOverrideInput=null},
      }:{}),
    },
    heli:{figure,arms:passengerArms(figure),available:()=>active&&!isPassengerRiding()&&!rides?.car&&!rides?.bike&&!rides?.boat&&!inDeepSwim()&&!shopOverlay?.isOpen()&&!cigarette.active&&!crashSession&&!standUpSession&&!pickupSession&&!knockdown.isDown&&!document.body.matches('[data-fishing=on],[data-drone=rc],[data-photo=on]'),
      resetView(nextYaw=0,nextPitch=.34){yaw=nextYaw;pitch=nextPitch},
      view:()=>({yaw,pitch,arm})},
    // IDOK-929：乘客座位归角色。公交、出租、直升机、拼车先 board 占座，之后只有占座方能摆姿态和下车。
    passenger:{
      get holder(){return passengerHolder},
      board(source:PassengerSource){
        swim?.reset();wasDeepSwim=false
        passengerHolder=source
        emote.stop();cancelSmoke();selectSlot('hand');actionButton.hidden=true;resetMotion();locomotion.halt();stopLocomotionActions();yaw=0;pitch=.38
      },
      pose(source:PassengerSource,point:THREE.Vector3,angle:number,clip:string,dt:number,hidden:boolean,orientation?:THREE.Quaternion){
        checkSeat(source,'pose');passengerPose(point,angle,clip,dt,hidden,orientation)
      },
      alight(source:PassengerSource,point:THREE.Vector3){
        checkSeat(source,'alight');passengerHolder=null
        steles?.aerialView();figure.visible=true;guarded('heli:end',()=>{sim.sync(point.x,point.z);if(sim.locked)return;place(point.x,point.z,'heli-exit');resetMotion();restoreFootLocomotion(avatar.clips.idle);follow(0,true)},undefined)
      },
      /** 不走下车流程就离座（中止、改由拼车接手驾驶等）：只清占座，不动角色。 */
      release(source:PassengerSource){if(passengerHolder===source)passengerHolder=null},
    },
    carpool:{
      setOccupied(ids:ReadonlySet<string>){rides?.setOccupied(ids)},
      clampCamera(from:THREE.Vector3,to:THREE.Vector3){guarded('carpool:camera',()=>{sim.clampCamera(from,to,cfg.camRadius)},undefined)},
      /** 乘客坐姿：汽车里看不见人，电动车后座摆关节。 */
      sit(point:THREE.Vector3,angle:number,turn:THREE.Quaternion,kind:string,seat:number,speed:number,dt:number){
        checkSeat('carpool','pose')
        clearAvatarPose(figure)
        passengerPose(point,angle,avatar.clips.idle,dt,kind==='car',turn)
        if(kind!=='car'){seatPose({joints:avatarRig.joints},kind,seat,speed,0);avatarRig.syncPose()}
      },
      /** 下车：先找车旁空位，找不到就站在车的位置上。 */
      exit(mode:'bike'|'car',x:number,y:number,z:number,heading:number){
        if(passengerHolder==='carpool')passengerHolder=null
        clearAvatarPose(figure)
        guarded('carpool:exit',()=>{sim.sync(x,z,true)
        const found=(mode==='car'?sim.findCarDismount(x,z,heading,y):sim.findLocalDismount(x,z,heading,y))??{x,y:y+cfg.height/2+.055,z,rule:'carpool-origin'}
        place(x,z,'carpool',true,found)
        figure.visible=true;facing=heading+avatar.yaw;figure.rotation.set(0,facing,0);yaw=heading;external=null;input.clearRun()
        restoreFootLocomotion(avatar.clips.idle);follow(0,true);resetPoseSpeed()},undefined)
      },
      /** 接手驾驶位（mount）或最后一人下车后把车留在本地。 */
      adopt(spot:{p:number;x:number;y:number;z:number;yaw:number},mount:boolean){
        if(mount&&passengerHolder==='carpool')passengerHolder=null
        if(mount)guarded('carpool:adopt',()=>{
          clearAvatarPose(figure);sim.sync(spot.x,spot.z,true)
          const dest={x:spot.x,y:spot.y+cfg.height/2+.055,z:spot.z}
          sim.body.setTranslation(dest,true);sim.body.setNextKinematicTranslation(dest);sim.syncCachedBodyPose(dest);safe.set(dest.x,dest.y,dest.z)
          figure.position.set(spot.x,spot.y,spot.z);figure.visible=true;figure.rotation.set(0,spot.yaw,0);yaw=spot.yaw;external=null
          restoreFootLocomotion(avatar.clips.idle);resetPoseSpeed()
        },undefined)
        rides?.adoptCar(spot,mount)
        if(mount)net?.tick(0) // 立刻上报，不等下一帧：占座 12 秒没确认会被让出来
      },
      /** 自己下了车但车上还有人：本地那辆停着的车交给共乘载具显示。 */
      surrender(){settleCarRollaway();rides?.dropLastCar()},
    },
    ebike:{
      get state(){return ebikeState},
      triggerCrash(reason:Exclude<EbikeCrashReason,''>='lowside',side:-1|1=1){if(rides?.bike)triggerTwoWheelCrash(reason,side)},
      triggerSlip:(opts?:BikeSlipKnockdownOptions)=>triggerBikeSlipKnockdownAction(opts),
      setSharedSlipRng(rng:(()=>number)|null){rides?.setSharedSlipRng(rng)},
      get sharedSlipStats(){return rides?.sharedSlipStats??null},
      forceSharedTurnSlip(side:-1|1=1,opts?:{bypassCompGate?:boolean}){
        if(!rides?.bike||rides.rideKind!=='bike'||!rides.isShared||crashSession)return false
        rides.forceSharedTurnSlip(side)
        triggerTwoWheelCrash('slip',side,{
          kind:'ebike_slip',
          reason:'shared_turn_slip',
          crashCause:'shared_turn_slip',
          suppressToast:true,
          bypassCompGate:verify?Boolean(opts?.bypassCompGate):false,
        })
        return true
      },
      recover(){return crashSession?beginStandUpFromCrash(true):false},
      pickupNearest(){
        if(rides?.bike||rides?.car||rides?.boat||standUpSession||pickupSession)return false
        const p=sim.body.translation(), rec=findDownedNear(p.x,p.z,4.5)
        if(!rec)return false
        twoWheelOp=resolveTwoWheelTransition(twoWheelOp,{type:'pickup_start',kind:rec.kind}).state
        pickupSession={rec,elapsed:0,duration:.56,startYaw:facing}
        stopLocomotionActions()
        if(traveller)traveller.rotation.set(0,0,0)
        return true
      },
      setMod(preset:EbikeModPreset){ebikeFx.setModPreset(preset);if(preset!=='stock')debugRidePresets.add(preset);ebikeRig.applyMods(ebikeFx.modPreset,(mountedStaticBike?.userData.paint as number|undefined)??0);if(mountedStaticBike)mountedStaticBike.userData.modPreset=ebikeFx.modPreset},
      setVehicleType(type:EbikeVehicleType){rides?.setEbikeVehicleType(type);ebikeFx.setVehicleType(type);if(!isPersonalRide())rides?.setEbikeUpgrades(null);const paint=(mountedStaticBike?.userData.paint as number|undefined)??0;ebikeRig.setVehicleType(type,paint);ebikeRig.applyMods(ebikeFx.customMods??ebikeFx.modPreset,paint);if(mountedStaticBike)mountedStaticBike.userData.modPreset=ebikeFx.modPreset},
      setBattery(pct:number){const clamped=rides?.rideKind==='bike'?rides.setEbikeBattery(pct):pct;ebikeFx.setBattery(clamped);if(mountedStaticBike)mountedStaticBike.userData.battery=clamped},
      setGear(gear:number){return rides?.setEbikeGear(gear)??2},
      shiftGear(delta:number){return rides?.shiftEbikeGear(delta)??2},
      setAutoCrash(on:boolean|undefined){autoCrashOverride=on;rides?.setAutoCrash(on)},
      togglePark(silent=false){if(crashSession)return false;return rides?.toggleEbikePark(silent)??false},
      setPark(on:boolean,silent=false){if(crashSession)return false;return rides?.setEbikePark(on,silent)??false},
      toggleKickstand(silent=false){if(crashSession)return false;return rides?.toggleEbikeKickstand(silent)??false},
      setKickstand(on:boolean,silent=false){if(crashSession)return false;return rides?.setEbikeKickstand(on,silent)??false},
      setKickstandStrict(on:boolean){kickstandStrict=!!on},
      tipOverStatus(){
        const activeTip=Array.from(downedBikes).find(r=>!!r.tip)
        return {
          strict:kickstandStrict,
          tipping:!!activeTip,
          phase:activeTip?.tip?.phase??null,
          roll:activeTip?.roll??null,
          downedCount:downedBikes.size,
        }
      },
      cycleLight(){if(crashSession)return 'off' as EbikeHeadlightMode;return rides?.cycleEbikeHeadlight()??'off'},
      cycleHeadlight(){if(crashSession)return 'off' as EbikeHeadlightMode;return rides?.cycleEbikeHeadlight()??'off'},
      setHeadlight(mode:TwoWheelHeadlightMode){if(crashSession)return 'off' as EbikeHeadlightMode;return rides?.setEbikeHeadlight(mode,true)??'off'},
      setTurnSignal(dir:EbikeTurnSignal){return rides?.setEbikeTurnSignal(dir)??'off'},
      toggleTurnSignal(dir:Exclude<EbikeTurnSignal,'off'>){return rides?.toggleEbikeTurnSignal(dir)??'off'},
      setHazard(on:boolean){return rides?.setEbikeHazard(on)??false},
      toggleHazard(){return rides?.toggleEbikeHazard()??false},
      setHorn(pressed:boolean){return rides?.setEbikeHorn(pressed)??false},
      pulseHorn(){return rides?.pulseEbikeHorn()??0},
      setCruise(on:boolean,silent=false){return rides?.setEbikeCruise(on,silent)??false},
      toggleCruise(silent=false){return rides?.toggleEbikeCruise(silent)??false},
      get audioStats(){return ebikeAudio.probe()},
    },
    car:{
      get telemetry(){return rides?.carTelemetry??null},
      get state(){return rides?.car?carGearbox.snapshot(rides.carTelemetry?.gear??1,rides.speed,lastCarBraking):null},
      ignition(on?:boolean):CarGearboxResult{
        if(!rides?.car)return {ok:false,state:carGearbox.snapshot(),reason:'not_in_car',text:'未在汽车内'}
        return handleCarGearboxResult(carGearbox.ignition(on,rides.speed))
      },
      shift(sel:CarGearSelector):CarGearboxResult{
        if(!rides?.car)return {ok:false,state:carGearbox.snapshot(),reason:'not_in_car',text:'未在汽车内'}
        return handleCarGearboxResult(carGearbox.shift(sel,{speedMs:rides.speed,brake:lastCarBraking}))
      },
      lever(dir:'up'|'down'):CarGearboxResult{
        if(!rides?.car)return {ok:false,state:carGearbox.snapshot(),reason:'not_in_car',text:'未在汽车内'}
        return handleCarGearboxResult(carGearbox.lever(dir,{speedMs:rides.speed,brake:lastCarBraking}))
      },
      setStrict(on:boolean){carGearbox.setStrict(on);syncCarDomDataset()},
      setAssist(patch:Partial<CarGearboxAssist>){carGearbox.setAssist(patch)},
      setHazard(on:boolean){return carGearbox.setHazard(on)},
      rollaway(){return carRollaway?{active:carRollaway.sim.active,distance:+carRollaway.sim.distance.toFixed(3),reason:carRollaway.sim.stopReason||carRollaway.sim.plan}:null},
      setMode(mode:CarDriveMode){return rides?.setCarMode(mode)??mode},
      shiftMode(delta:number){return rides?.shiftCarMode(delta)??'street'},
      setGtaPhysics(on:boolean|undefined){carGtaOverride=on;if(on!==undefined)rides?.setCarGtaPhysics(on)},
      cycleLight(){carHeadlight=nextHeadlightMode(carHeadlight);carHeadlightManual=true;return carHeadlight},
      setHeadlight(mode:TwoWheelHeadlightMode){carHeadlight=mode;carHeadlightManual=true;return carHeadlight},
    },
    boat:{
      get light(){return rides?.boatLightProbe()?.lit??false},
      toggleLight(){const lit=rides?.toggleBoatLight(env.night)??false;boatLightCached=lit;boatLightDirty=false;boatLightNightPrev=env.night>.12;return lit},
      setLight(on:boolean|null){const res=rides?.setBoatLight(on)??null;boatLightDirty=true;return res},
      probe(){return rides?.boatLightProbe()??null},
    },
    get geoHeld(){return held},releaseDrive(){external=null},
    shop:{
      open:(shopId:string,tab?:string)=>shopOverlay?.openShop(shopId,tab),
      openService:(shopId:string)=>shopOverlay?.openServiceBay(shopId),
      openWardrobe:()=>openSafeWardrobe(),
      openGarage:()=>shopOverlay?.openGarage(),
      close:(reason?:ShopCloseReason)=>shopOverlay?.close(reason),
      isOpen:()=>shopOverlay?.isOpen(),
      triggerInteract:()=>interactArbiter.trigger(),
      getInteractDecision:()=>interactArbiter.getLastDecision(),
      getShowroomStands:()=>showroomBikes.map(item=>({
        id:item.stand.id,
        modelId:item.stand.modelId,
        visible:item.mesh.visible,
        snapped:item.snapped,
        pos:item.mesh.position.toArray(),
        yaw:item.mesh.rotation.y,
        paintColor:item.mesh.userData.paintColor as number|undefined,
      })),
      ringsVisible:()=>shopHintGroup.visible&&shopRings.some(item=>item.ring.visible),
      showcaseVisible:()=>shopEbikeShowcaseRig.root.visible,
      fittingStage:()=>fittingStage?.getProbe()??{active:false,mode:null,tab:'presets',subjectYaw:0,pitch:0,zoomScale:1,focusY:0.86,dist:4.2,cameraPos:[0,0,0],inFittingScene:false,peerCount:0},
    },
    renderFittingStage:(targetRenderer:THREE.WebGLRenderer)=>Boolean(fittingStage?.render(targetRenderer)),
    outfit:{
      getSnapshot:()=>outfitController.getSnapshot(),
      setPreview:(equipped:EquippedOutfit|null)=>outfitController.setPreview(equipped),
      setRidingEbike:(riding:boolean)=>outfitController.setRidingEbike(riding),
    },
    garage:{
      summon:(vehicleId?:string)=>summonPersonalWithToast(vehicleId),
      spawnAtBay:(shopId:string,vehicleId:string)=>rides?.spawnPersonalBikeAtBay(shopId,vehicleId)??false,
      refreshVisual:(vehicleId:string)=>rides?.refreshPersonalBikeVisual(vehicleId)??false,
      startTestRide:(shopId:string,modelId:PersonalEbikeModelId)=>rides?.startTestRide(shopId,modelId)??{ok:false,code:'INVALID_SHOP'},
      endTestRide:(reason:'timeout'|'out_of_bounds'|'user'|'dismount_far'|'mode_switch'|'purchase'='user')=>{finishActiveTestRide(reason)},
    },
    syncObstacleVolume:(spec:ObstacleVolumeSpec)=>guarded('walk:obstacle',()=>sim.syncObstacleVolume(spec),undefined),
    setObstacleBoxes:(id:string,boxes:readonly ObstacleBox[],origin:readonly [number,number,number]=[0,0,0],rotationY=0)=>guarded('walk:obstacle',()=>sim.syncObstacleVolume({id,origin,rotationY,boxes}),undefined),
    removeObstacleVolume:(id:string)=>guarded('walk:obstacle',()=>sim.removeObstacleVolume(id),undefined),
    getObstacleVolumeIds:()=>sim.getObstacleVolumeIds(),
    get figure(){return figure},
    setDrinksBridge(bridge:{getCandidate():DrinksInteractCandidate|null;interact():boolean}|null){drinksBridge=bridge},
    setTrafficDuty(ctrl:TrafficDutyController|null){trafficDutyRef=ctrl},
    setTrafficVolunteerMode(on:boolean){
      document.body.dataset.tdDutyActive=on?'1':'0'
      if(on){
        document.body.dataset.duty='active'
        combat.stop()
        cancelSmokeForDuty(true)
      }else{
        delete document.body.dataset.duty
      }
      if(trafficVolunteerActive===on)return
      trafficVolunteerActive=on
      syncWalkOutfit()
    },
    setDutyGear(gear:{hasWhistle:boolean;hasFlag:boolean}){
      dutyGearState={hasWhistle:Boolean(gear.hasWhistle),hasFlag:Boolean(gear.hasFlag)}
      const hasAny=dutyGearState.hasWhistle||dutyGearState.hasFlag
      if(!dutyGearState.hasFlag){dutyFlagHoldMode=null;dutyFlagHoldTimer=0}
      dutyProps.setWhistleVisible(dutyGearState.hasWhistle)
      dutyProps.setWhistleAlwaysAtMouth(dutyGearState.hasWhistle)
      dutyProps.setFlagVisible(dutyGearState.hasFlag)
      dutyProps.setFlagMode(dutyGearState.hasFlag?'idle':'stowed')
      dutyProps.setPrinterVisible(hasAny)
      dutyProps.setPrinterMode(hasAny?'holstered':'hidden')
      if(!hasAny)dutyProps.clearHandSlip()
      dutyProps.update(0)
    },
    setWhistleAlwaysAtMouth(alwaysAtMouth:boolean){
      dutyProps.setWhistleAlwaysAtMouth(alwaysAtMouth)
      dutyProps.update(0)
    },
    playDutyGesture(kind:'whistle'|'flag_stop'|'flag_go'){
      const key=kind==='whistle'?'duty_whistle':kind==='flag_stop'?'duty_flag_stop':'duty_flag_pass'
      const def=dutyEmoteByKey(key)
      if(def&&canEmote())emote.play(def.id)
      if(kind==='whistle'){
        dutyProps.setWhistleAlwaysAtMouth(true)
        dutyProps.triggerWhistlePulse()
        dutyProps.setWhistleBlowing(true)
      }else{
        const mode=kind==='flag_stop'?'stop':'pass'
        dutyFlagHoldMode=mode
        dutyFlagHoldTimer=1.5
        dutyProps.setWhistleBlowing(false)
        if(!dutyProps.isFlagSuppressedByTicket())dutyProps.setFlagMode(mode)
      }
      dutyProps.update(0)
    },
    clampPosition(pos:{x:number;y:number;z:number}){
      guarded('walk:clampPosition',()=>{
      if(!active||rides?.boat)return
      const cur=sim.body.translation()
      const target={x:pos.x,y:Number.isFinite(pos.y)?pos.y+cfg.height/2:cur.y,z:pos.z}
      const footY=target.y-cfg.height/2
      const jumped=Math.hypot(target.x-cur.x,target.z-cur.z)>0.5||Math.abs(target.y-cur.y)>0.5
      sim.sync(target.x,target.z)
      // sync() may itself lock the World (its own safeStep returns false instead of throwing).
      if(sim.locked)return
      sim.body.setTranslation(target,true);sim.body.setNextKinematicTranslation(target)
      if(!sim.safeStep('clampPosition')&&sim.locked)return
      swim?.reset();wasDeepSwim=false
      safe.set(target.x,target.y,target.z);figure.position.set(target.x,footY,target.z)
      vx=vz=velocity=0;coyoteTimer=0;jumpTimer=0;jumpStage='none'
      if(rides?.car||rides?.bike){
        rides.stop()
        rides.park(figure.position)
      }
      if(jumped)resetPoseSpeed()
      },undefined)
    },
    dutyPropsHandle:dutyProps,
    getDutyPropsHandle:()=>dutyProps,
    dutyProps:{getProbe:()=>dutyProps.getProbe()},
    ticketHandover,
    knockdown:{
      // 同步入口只给验收脚本和调试面板；游戏内其他系统用 playerCommands.knockdown 排队。
      trigger:(kind:Parameters<typeof triggerKnockdown>[0],dir:Parameters<typeof triggerKnockdown>[1],severity?:number,opts?:Parameters<typeof triggerKnockdown>[3])=>
        withOwner('player',()=>triggerKnockdownCommand(kind,dir,severity,opts)),
      triggerSlip:(opts?:BikeSlipKnockdownOptions)=>triggerBikeSlipKnockdownAction(opts),
      isDown:isKnockdownDown,
      getSnapshot:()=>knockdown.getSnapshot(),
      mash:()=>knockdown.recordRecoverMash(),
      forceRise:(instant?:boolean)=>knockdown.forceRise(instant),
    },
    // IDOK-226：拍照模式的「动作」键借用同一只表情轮盘。
    emotes:wheel,
    triggerBikeSlipKnockdown:triggerBikeSlipKnockdownAction,
    get yaw(){return yaw},get pitch(){return pitch},
    /** Continue walking from an exact pose (seamless scene swap): no spawn search, no stream wait, no camera snap-back. */
    resumeAt(x:number,footY:number,z:number,heading:number,tilt=cfg.pitch){
      return guarded('walk:resumeAt',()=>{
      if(!active)return false
      sim.sync(x,z)
      if(sim.locked)return false
      // The caller's foot is the walk line; settle the capsule down onto it from just above, or on a ramp it starts
      // embedded (~0.1 m) and pops out mid-stairs a few seconds later.
      const lift=.3,at={x,y:footY+cfg.height/2+lift,z}
      sim.body.setTranslation(at,true);sim.body.setNextKinematicTranslation(at)
      // A step that locks the World returns false instead of throwing: stop before touching Rapier again.
      if(!sim.safeStep('settle:lift')&&sim.locked)return false
      sim.controller.computeColliderMovement(sim.capsule,{x:0,y:-lift-.05,z:0});at.y+=sim.controller.computedMovement().y
      sim.body.setTranslation(at,true);sim.body.setNextKinematicTranslation(at)
      if(!sim.safeStep('settle:land')&&sim.locked)return false
      swim?.reset();wasDeepSwim=false
      safe.set(at.x,at.y,at.z);resetMotion()
      held=false;external=null;yaw=heading;pitch=tilt;facing=yaw+avatar.yaw;figure.rotation.y=facing
      firstPersonHidden=false;figure.visible=true;restoreFootLocomotion(avatar.clips.idle);follow(0,true)
      return true
      },false)
    },
    /** 0 = normal camera, 1 = first person; null hands the camera back to the view-mode setting. */
    setViewBlend(value:number|null){viewBlend=value===null?null:THREE.MathUtils.clamp(value,0,1)},
    hold(on:boolean){held=on;external=null;if(on){rides?.stop();vx=vz=0}},face(heading:number,tilt=cfg.pitch){yaw=heading;pitch=tilt;if(active)guarded('walk:face',()=>follow(0,true),undefined)},showFigure(on:boolean){figure.visible=on&&active},
    // 运载无人机挂上「我自己」：把步行角色直接吊到机腹下。RC 期间物理累加器被冻结（piloting），
    // 所以每帧 setTranslation 不会被重力拉回；follow() 会照常把 figure 同步到这个位置。
    carry(at:{x:number;y:number;z:number}|null){
      guarded('drone:carry',()=>{
      if(at){
        const p={x:at.x,y:at.y+cfg.height/2,z:at.z}
        sim.body.setTranslation(p,true);sim.body.setNextKinematicTranslation(p)
        if(!sim.safeStep('drone:carry')&&sim.locked)return
        velocity=0;vx=vz=0;resetWalkClock()
        figure.visible=true
        figure.position.set(at.x,at.y,at.z)
      }else{
        velocity=0;vx=vz=0;resetWalkClock()
        resetMotion()
      }
      },undefined)
    },
    // IDOK-182: 右手挂点给相机用（axis-aligned，-Z 朝前）；没有骨骼时回落到 figure 本身。
    handAnchor(){return avatarRig.attachmentAt?.('hand_r')??figure.getObjectByName('hand_r')??figure},
    waterSightBlocked:(eye:THREE.Vector3,water:THREE.Vector3)=>sim.locked?false:sim.guardTrap('walk:waterSight',()=>sim.pathBlocked(eye.x,eye.z,water.x,water.z,eye.y,water.y+.1),false),
    raycastObstacle:verify?(x:number,y:number|undefined,z:number,dx:number,dy:number,dz:number,maxDist=160)=>{
      sim.sync(x,z)
      const footY=sim.body.translation().y-cfg.height/2
      const baseY=y??((supportAt(x,z,footY)?.y??footY)+.55)
      return sim.raycastObstacle(x,baseY,z,dx,dy,dz,maxDist)
    }:undefined,
    pavementAt:verify?(x:number,z:number)=>Boolean(rides?.pavement(x,z)):undefined,
    insideHouseAt:verify?(x:number,z:number,y?:number)=>sim.insideHouse(x,z,y):undefined,
    // IDOK-188: 持机时把右手抬到胸前；aim 是相对脊柱的身体坐标偏移（米），现场微调用。
    setCameraHold(on:boolean,pose?:{aim?:{forward?:number;up?:number;side?:number}}){
      cameraHold=on
      if(pose?.aim)holdAim={...holdAim,...pose.aim}
    },
    cameraHoldPose(pose?:{aim?:{forward?:number;up?:number;side?:number}}){
      if(pose?.aim)holdAim={...holdAim,...pose.aim}
      figure.getObjectByName('hand_r')?.getWorldPosition(holdEffector)
      return {aim:{...holdAim},blend:camHoldBlend,hand:[holdEffector.x,holdEffector.y,holdEffector.z],target:[holdTarget.x,holdTarget.y,holdTarget.z]}
    },
    lastEnterFailure(){return lastEnterFailureCause},
    isSafeToPersistSpot(opts?:{requireGrounded?:boolean}){
      return guarded('walk:persistSpot',()=>{
      if(!active||sim.locked||held||rides?.boat||swim?.active||crashSession||standUpSession||pickupSession||knockdown.isDown||combat.f.down)return false
      const p=sim.getCachedBodyPose()
      const footY=p.y-cfg.height/2
      const terrain=sim.surface(p.x,p.z,'ground')
      const inUnderground=openWellAt(p.x,p.z,footY)
        || underpassFloor(manifest.groundCutouts,manifest.shizijieUnderpass,p.x,p.z,footY)!==undefined
        || (terrain!==null&&terrain!==undefined&&footY<terrain.y-1.6)
      const wet=sim.wet(p.x,p.z)&&!sim.surface(p.x,p.z,'deck',footY+.6,1.6)&&!sim.surface(p.x,p.z,'landmark',footY+.6,1.6)
      const insideHouse=sim.insideHouse(p.x,p.z,footY+.4)
      const blocked=sim.overlaps('building')||sim.overlaps('peak')
      return shouldPersistSpot({
        x:p.x,
        z:p.z,
        isIndoor:false,
        grounded:opts?.requireGrounded===false?true:grounded,
        wet,
        insideHouse,
        blocked,
        inUnderground,
      })
      },false)
    },
    /** The vehicle being ridden, as street traffic has to get around it. */
    get roadBlocker(){
      const {x,y,z}=rides?.boat?.position??sim.getCachedBodyPose(),car=!!rides?.car
      blockerOut.x=x;blockerOut.y=y;blockerOut.z=z;blockerOut.yaw=rides?.heading??0
      blockerOut.halfWidth=car?.86*CAR_SCALE:.4;blockerOut.halfLength=car?2.12*CAR_SCALE:.85
      return blockerOut
    },
    /** The physics World is locked for this session (wasm trap): landings cannot succeed until the page reloads. */
    get physicsLocked(){return sim.locked},
    get position(){const pos=rides?.boat?.position??sim.getCachedBodyPose();return posOut.set(pos.x,pos.y,pos.z)},
    get footPosition(){const pos=rides?.boat?.position??sim.getCachedBodyPose();return footOut.set(pos.x,rides?.boat?pos.y:pos.y-cfg.height/2,pos.z)}}
}
