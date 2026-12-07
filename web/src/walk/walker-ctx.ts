import type * as THREE from 'three'
import type {ensureAvatarRig} from './avatar-rig'
import type {createLocomotionAnimator} from './locomotion-anim'
import type {createTrafficMotionTracker, TrafficSlotSample} from './knockdown'
import type {SmokeSession} from '../smoke/session'
import type {SmokeMeterHandle} from '../smoke/meter'
import type {smokeVisual} from '../smoke/visual'
import type {styleCharacter} from './character'
import type {EquippedOutfit, WardrobeState} from '../game/state'
import type {vehicles} from './vehicles'
import type {FittingStageHandle} from './fitting-stage'
import type {Avatar} from '../../../lib/avatar'
import type {CrashSession, StandUpSession, PickupSession} from './walker-types'
import type {ShopOverlayHandle} from '../ui/shop-overlay'
import type {emotePlayback} from '../emote/playback'
import type {combatController} from '../combat/controller'
import type {cameraHoldLayer} from './camera-hold'
import type * as trafficMotion from './traffic-motion'
import type * as smokingHooks from './smoking-hooks'
import type * as appearance from './appearance'

/**
 * Live view of walk()'s closure state for the walker modules split out of walk/index.ts (IDOK-1128).
 * walk() builds it with getters (and setters for `let` bindings), so reads and writes always hit the
 * closure variable itself; nothing is copied. Members mirror the closure declarations one to one.
 */
export interface WalkCtx {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly figure: THREE.Group<THREE.Object3DEventMap>
  readonly avatarRig: ReturnType<typeof ensureAvatarRig>
  readonly locomotion: ReturnType<typeof createLocomotionAnimator>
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
  readonly fittingStage: FittingStageHandle | undefined
  readonly syncWalkOutfit: (w?: WardrobeState) => ReturnType<typeof appearance.syncWalkOutfit>
  readonly avatarMeshKey: (a: Avatar) => string
  appliedMeshKey: string
  appearanceVersion: number
  readonly crashSession: CrashSession | null
  readonly standUpSession: StandUpSession | null
  readonly pickupSession: PickupSession | null
  shopOverlay: ShopOverlayHandle | undefined
  readonly mountOverlay: (mountShopOverlay: typeof import('../ui/shop-overlay').mountShopOverlay) => ShopOverlayHandle
  readonly soleOffset: number
  readonly restoreFootLocomotion: (clipName?: string) => void
  readonly emote: ReturnType<typeof emotePlayback>
  readonly combat: ReturnType<typeof combatController>
  readonly holdLayer: ReturnType<typeof cameraHoldLayer>
}
