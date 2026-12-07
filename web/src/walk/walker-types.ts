import type * as THREE from 'three'
import type {CarRollawaySim} from './car-gearbox'
import type {EbikeCrashReason, EbikeVehicleType} from './ebike-fx'
import type {TipOverSim} from './kickstand'
import type {EbikeModPreset} from './vehicle-model'

// Types shared by walk/index.ts and the walker modules split out of it (IDOK-1128).

/** 占用乘客座位的玩法。 */
export type PassengerSource = 'bus' | 'taxi' | 'helicopter' | 'carpool'
export type DownedBikeEntry = {
  mesh: THREE.Mesh
  kind: 'bike' | 'bicycle'
  x: number
  y: number
  z: number
  yaw: number
  side: -1 | 1
  roll: number
  lift: number
  vehicleType: EbikeVehicleType
  battery: number
  modPreset: EbikeModPreset
  paint: number
  hazardOverlay?: THREE.Group
  tip?: TipOverSim
  wallLean?: boolean
  damaged?: boolean
  damagedSign?: THREE.Sprite
  spawnKey?: string
}

export type CarRollawaySession = {mesh: THREE.Mesh; sim: CarRollawaySim; beepTimer: number}
export type CrashSession = {
  mesh: THREE.Mesh
  kind: 'bike' | 'bicycle'
  vehicleType: EbikeVehicleType
  paint: number
  modPreset: EbikeModPreset
  battery: number
  side: -1 | 1
  heading: number
  bikeOriginX: number
  bikeOriginZ: number
  bikeSlideX: number
  bikeSlideZ: number
  riderOffsetX: number
  riderOffsetZ: number
  slideSpeed: number
  elapsed: number
  reason: Exclude<EbikeCrashReason, ''>
  damaged?: boolean
  spawnKey?: string
}
export type StandUpSession = {
  elapsed: number
  duration: number
  side: -1 | 1
  x: number
  y: number
  z: number
  startYaw: number
  targetYaw: number
}
export type PickupSession = {rec: DownedBikeEntry; elapsed: number; duration: number; startYaw: number}
export interface SavedStreetPose {
  yaw: number
  pitch: number
  arm: number
  figurePos: THREE.Vector3
  figureYaw: number
  camPos: THREE.Vector3
  camQuat: THREE.Quaternion
  fov: number
}
export interface ActiveShopCamera {
  stagePos: THREE.Vector3
  subjectYaw: number
  orbitYaw: number
  orbitPitch: number
  orbitRadius: number
  minRadius: number
  maxRadius: number
  targetHeightOffset: number
  fovDeg: number
}
export type FloorGrid = {grid: Map<string, number[]>; large: number[]}
export type CameraPass = (solve: () => void) => void
