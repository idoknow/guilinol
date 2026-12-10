import type {BakedJunction} from './junction-data.ts'
import type {QuietZonePolygon} from '../game/quiet-zones.ts'
import type {CityWeather} from './city-flow-profile.ts'
import type {Solid} from './contact.ts'
import type {Knock} from './knock.ts'
import type {Corridor, Profile} from './narrow.ts'
import type {Overtake} from './overtake.ts'
import type {
  ActiveTrafficViolation,
  DutyStoryOverrideConfig,
  DutyViolationWeights,
  LaneEncroachmentKind,
  TrafficViolation,
  TrafficViolationPolicy,
  VehicleSubtype,
} from './violations.ts'
export type Node = {id: number; x: number; y: number; z: number}
export type Crossing = {osm: [string, number]; bars: number; points: [number, number][]; width: number}
export type Lane = {
  id: number
  from: number
  to: number
  offset: number
  width?: number
  kind: 'motor' | 'bus' | 'nonmotor'
  speedKmh: number
  cls?: string
  street?: string
  npcWalks?: number[][]
  pedProfiles?: Profile[]
  pedCrossings?: Crossing[]
  heights?: number[]
  floor?: string
  layerUnsure?: 1
  gradeSeparated?: string
  oneway?: boolean
}
export type Phase = {lanes: number[]; green: number; yellow: number}
export type Signal = {node: number; group: number; offset: number; phases: Phase[]}
export type PedSignalControl = {signalNode: number; conflictMask: number}
export type Graph = {
  nodes: Node[]
  lanes: Lane[]
  walks: [number, number, number, number?, number[]?][]
  signals: Signal[]
  /** IDOK-1161: junction records baked by pipeline/traffic_rules.py (stop lines, connectors). */
  junctions?: BakedJunction[]
  quiet?: readonly QuietZonePolygon[]
}
export type SurfaceLookup = (x: number, z: number) => readonly number[] | undefined
export type Track = Lane & {
  start: Node
  end: Node
  dx: number
  dz: number
  yaw: number
  length: number
  walk: boolean
  corridor?: Corridor
  link?: Crossing
  painted?: boolean
  nextLink?: Track
  pedSignal?: PedSignalControl
  inQuietZone?: boolean
  nearQuietZone?: boolean
  virtual?: boolean
  sourceLaneId?: number
  outwardSign?: 1 | -1
  dodgeMin?: number
  dodgeMax?: number
  tightEdge?: boolean
  surfaceState?: 'pending' | 'ok' | 'rejected'
  suspectVerge?: boolean
  pairTrack?: Track
  roams?: boolean
  roamCheckedAt?: number
  walkGraph?: boolean
  alleySynth?: boolean
  nextSurfaceCheckAt?: number
  origStartX?: number
  origStartZ?: number
  origEndX?: number
  origEndZ?: number
  junctionGroup?: number
  isJunctionInternal?: boolean
  signalControlled?: boolean
  stopLineDist: number
  downstreamSignalTrack?: Track
}
export type MotorSeg = {
  id: number
  cls?: string
  street?: string
  ax: number
  az: number
  bx: number
  bz: number
  dx: number
  dz: number
  len: number
  halfW: number
  active: boolean
}
export type HitSeverity = 'light' | 'medium' | 'heavy'
export type DutyBehaviorState =
  | 'normal'
  | 'fleeing'
  | 'evading'
  | 'pulling_over'
  | 'pulled_over'
  | 'halted'
  | 'leaving_with_ticket'
export type ActorHandSide = 'right' | 'left'
export type BlinkerMode = 'none' | 'right' | 'hazard'
export interface ViolatorPulledOverEvent {
  actor: Actor
  actorId: string
  pos: Position
  localZ: number | null
  side: 'north' | 'south' | 'unknown'
  time: number
}
export type ViolatorPulledOverCallback = (event: ViolatorPulledOverEvent) => void
export interface TicketReceivedEvent {
  actor: Actor
  actorId: string
  ticketId: string
  handBone?: unknown
  ticketObject?: unknown
  time: number
}
export type TicketReceivedCallback = (event: TicketReceivedEvent) => void
export interface ReceiveTicketOptions {
  ticketId?: string
  slowDurationSec?: number
  handBone?: unknown
  ticketObject?: unknown
  /** Which rider hand receives/holds the ticket (defaults to 'right'; supports 'left' for nearest-hand handover). */
  handSide?: ActorHandSide
  /** Allows traffic-duty handover bridge to complete ticket-received animation/departure after ledger marks actor.cited=true. */
  allowAlreadyCited?: boolean
}
export interface ActorLifecycleEvent {
  type: 'spawn' | 'despawn'
  actor: Actor
  actorId: string
  kind: Actor['kind']
  pos: Position
  bridgeEndDistM: number
  playerDistM: number | null
  cameraDistM: number | null
  inFrustum: boolean
  time: number
}
export type ActorLifecycleCallback = (event: ActorLifecycleEvent) => void
export interface DutyHiddenLifecycleConfig {
  /** Minimum distance along lane beyond bridge ends for any spawn or recycle (m, e.g. 60). */
  minBridgeEndDistM: number
  /** Minimum horizontal distance from player/officer at spawn or recycle moment (m, e.g. 90). */
  minPlayerDistM: number
  /** Frustum exclusion distance: 0 spawns & 0 recycles inside frustum within this range (m, e.g. 120). */
  frustumMinDistM: number
  /** Signed distance beyond nearest bridge end (>0 outside bridge along approach, <=0 on bridge deck). */
  bridgeEndDistance: (pos: Position) => number
  /** Restricts spawn tracks by heading so vehicles enter from approaches toward the bridge. */
  canSpawnOnTrack?: (track: Track, wrongWay: boolean) => boolean
  /** Minimum longitudinal headway (m) between same-direction cars when spawning on hidden approaches. */
  minCarHeadwayM?: number
  /** Minimum longitudinal headway (m) between same-direction scooters when spawning on hidden approaches. */
  minScooterHeadwayM?: number
}
export interface ReceiveTicketResult {
  ok: boolean
  reason?: 'not_found' | 'already_cited'
  actor?: Actor
  actorId?: string
  ticketId?: string
}
export function hitSeverityToNumber(severity: HitSeverity): number {
  return severity === 'heavy' ? 0.95 : severity === 'medium' ? 0.65 : 0.35
}
export interface PlayerHitEvent {
  severity: HitSeverity
  /** Normalized 0..1 impact intensity compatible with `walk/knockdown.ts` `triggerKnockdown()`. */
  severityScore: number
  dir: {x: number; z: number}
  speed: number
  /** Impact speed in km/h (strictly capped <= 25 km/h). */
  speedKmh: number
  honkedBeforeHit: boolean
  actor: Actor
}
export type PlayerHitCallback = (severity: HitSeverity, dir: {x: number; z: number}, event: PlayerHitEvent) => void
export interface PlayerHornEvent {
  actor: Actor
  dist: number
  speed: number
  time: number
}
export type PlayerHornCallback = (event: PlayerHornEvent) => void
export type DutyCrossSectionZone = 'sidewalk' | 'nonmotor' | 'motor' | 'off_bridge'
export interface DutyOfficerContext {
  pos: Position
  active: boolean
  yaw?: number
  /** True when player is sprinting/running; false when walking calmly; undefined auto-infers from position delta. */
  running?: boolean
  /** Optional explicit cross-section zone override. */
  zone?: DutyCrossSectionZone
}
export interface WhistleFlagHaltResult {
  affected: number
  halted: Actor[]
  fled: Actor[]
}
export type DutyZoneConfig = {
  id?: string
  center: {x: number; z: number}
  radius: number
  weights?: DutyViolationWeights
  desiredCars?: number
  desiredScooters?: number
}
export type DutyTrafficConfig = {
  active: boolean
  /** When true, spawns cars & scooters ONLY inside configured duty zones (independent of citywide street traffic). */
  dutyOnly?: boolean
  center?: {x: number; z: number}
  radius?: number
  zones?: readonly DutyZoneConfig[]
  weights?: DutyViolationWeights
  twoWheelShare?: number
  desiredCars?: number
  desiredScooters?: number
  /** Hard cap on active violators as a fraction of total active bridge vehicles (e.g. 0.15). */
  maxViolatorRatio?: number
  /** Hard cap on simultaneous uncited violators (e.g. 2). */
  maxConcurrentViolators?: number
  /** Minimum cooldown in seconds after catching/citing a violator before spawning the next violator (e.g. 20). */
  violatorCooldownSec?: number
  /** Optional bridge cross-section classifier for enforcing sidewalk/nonmotor immunity from car hits. */
  classifyOfficerZone?: (pos: Position) => DutyCrossSectionZone
  /** Optional runtime cross-section clamp keeping scooters in black nonmotor lanes and cars in motor lanes. */
  constrainActorPosition?: (actor: Actor) => void
  /** Optional bridge pull-over target solver mapping an actor onto the outer non-motor curb (±15.2m). */
  computePullOverTarget?: (actor: Actor) => {targetDodge: number; targetLocalZ: number}
  /** Optional off-bridge hidden spawn/recycle lifecycle gate (r8-1). */
  hiddenLifecycle?: DutyHiddenLifecycleConfig
  /** Optional runtime violation & compliance policy overrides. */
  policy?: TrafficViolationPolicy
  /** Optional dynamic story-mode override (density, sidewalk_riding, violation rate). */
  storyOverride?: DutyStoryOverrideConfig | null
}
export const WALK_OFFSET = 0.32
export type Actor = {
  id?: string
  pitch?: number
  roll?: number
  arrived?: boolean
  track: Track
  dist: number
  speed: number
  pace?: number
  kind: 'car' | 'scooter' | 'person'
  down: number
  dodge: number
  x: number
  y: number
  z: number
  yaw: number
  scale: number
  leaving: boolean
  halfWidth: number
  halfLength: number
  height: number
  holdUntil?: number
  waitingFor?: Actor
  waitingSince?: number
  waitingAtGate?: boolean
  waitingForSignal?: boolean
  squeeze?: number
  backing?: boolean
  violation?: TrafficViolation
  violations?: ActiveTrafficViolation[]
  violationMask?: number
  vehicleSubtype?: VehicleSubtype
  stoppedUntil?: number
  cited?: boolean
  laneCompliant?: boolean
  encroachmentKind?: LaneEncroachmentKind
  encroachOffset?: number
  wrongWay?: boolean
  redLightActive?: boolean
  redLightTrailDist?: number
  dutyState?: DutyBehaviorState
  fleeUntil?: number
  haltedByDuty?: boolean
  brakingForOfficer?: boolean
  lastPlayerHitAt?: number
  honkingForOfficer?: boolean
  lastHornAt?: number
  hornCount?: number
  officerWarningSince?: number
  blinker?: BlinkerMode
  /** IDOK-1162: turn indicator of core-driven cars (renderer placeholder; look = IDOK-1160). */
  indicator?: 'none' | 'left' | 'right' | 'hazard'
  /** IDOK-1162: brake light (core-driven cars; renderer placeholder). */
  brake?: boolean
  /** IDOK-1162: core intent (cruise/follow/signal/yield/laneChange/uturn/stop/crosswalk/turn). */
  coreIntent?: string
  /** IDOK-1164: id of the rt (server) vehicle this actor shows; unset = driven locally. */
  remote?: number
  /** IDOK-1164: fixed appearance draw for rt vehicles (same model and paint on every client). */
  variantSeed?: readonly [number, number]
  /** NPC taxi state (IDOK-1165, lib/traffic-core/taxi.mjs); undefined for other cars. */
  taxi?: 'empty' | 'pickup' | 'occupied' | 'dropoff'
  lookAtOfficer?: boolean
  pullOverTargetDodge?: number
  pullOverTargetLocalZ?: number
  pullOverStopDurationSec?: number
  pullOverNotified?: boolean
  whistleSlowUntil?: number
  ticketReceived?: boolean
  holdingReceipt?: boolean
  heldTicketId?: string
  heldTicketHandSide?: ActorHandSide
  ticketReceivedAt?: number
  ticketReceiveAnimUntil?: number
  ticketReceiveAnimDuration?: number
  ticketReceiveAnimActive?: boolean
  ticketReceiveAnimElapsed?: number
  postTicketSlowUntil?: number
  ghostPassUntil?: number
  /** Core crossing walker on a crosswalk or mid-block crossing (on the carriageway by right), IDOK-1163. */
  onCrossing?: boolean
  headOnPass?: {other: Actor; dir: 1 | -1}
  /** IDOK-676: lane side a fleeing rider keeps to; whether it stands for the officer; whether `dodge` carries `encroachOffset` (pulled over). */
  fleeSide?: -1 | 1
  officerHold?: boolean
  encroachInDodge?: boolean
  pendingRecycle?: boolean
  recycleHeadingX?: number
  recycleHeadingZ?: number
  recycleSpeed?: number
  spawnStreet?: string
  softRetiring?: boolean
  pedDwellTurn?: boolean
  farSkipPhase?: number
  /** IDOK-649: thrown by the player's car; see knock.ts. */
  knock?: Knock
  /** IDOK-649: going around a standing vehicle; see overtake.ts. */
  overtake?: Overtake
  overtakeCheckAt?: number
  /** IDOK-733: realistic junction state (committed clearance, 30m exit pre-selection, physical unstick). */
  junctionCommitted?: number
  junctionEntryTrack?: Track
  waitingForBus?: boolean
  plannedExit?: Track
  plannedExitFrom?: number
  unstickPriorityUntil?: number
  unstickBackUntil?: number
  onCrosswalk?: boolean
  /** IDOK-753: a bus held up by this vehicle asks it to clear the bus path (set by bus/collision.ts, renewed each bus frame). */
  /** IDOK-731: the lane this vehicle turned in from (`cornerFrom`) onto `cornerInto`; curvature of the rounded corner it is on, if any; drawn body roll. */
  cornerFrom?: Track
  cornerInto?: Track
  cornerKappa?: number
  lean?: number
  yieldBus?: Solid
  yieldBusTtl?: number
  yieldBusSince?: number
  yieldBest?: number
  yieldBestAt?: number
  yieldLastAt?: number
  yieldAnchorX?: number
  yieldAnchorZ?: number
}
export type Position = {x: number; z: number; y: number}
export const MAX_ACTORS = 100
export const MOBILE_ACTORS = 56
export const FLOW_DESKTOP_ACTORS = 148
export const FLOW_MOBILE_ACTORS = 64
export interface CityFlowOptions {
  /** Enables spatial urban heat + 24h diurnal/weather tide + length-weighted street quotas. Default false. */
  enabled?: boolean
  /** Enables graph.walks pedestrian network activation (Step 1-B). Default false. */
  walkGraph?: boolean
  /** Initial world hour (0..24). */
  initialHour?: number
  /** Initial weather ('clear' | 'mist' | 'rain'). */
  initialWeather?: CityWeather
}
export interface CityFlowDiagnostics {
  enabled: boolean
  walkGraphEnabled: boolean
  hour: number
  weather: CityWeather
  motorTide: number
  pedTide: number
  scooterShare: number
  pedSpeedFactor: number
  actorLimit: number
  walkGraphAccepted: number
  walkGraphRejected: number
  walkGraphPending: number
  softRetiredCount: number
}
export const MAX_PLAYER_HIT_SPEED_KMH = 25
export const WHISTLE_FLEE_SURRENDER_PROB = 0.4
export const CITY_LANE_COMPLIANCE_RATE = 0.95
export const CITY_LANE_ENCROACHMENT_RATE = 1 - CITY_LANE_COMPLIANCE_RATE
export const CITY_NONMOTOR_VIOLATION_RATE = 0.6
export const VIOLATOR_NO_HELMET_CONDITIONAL_RATE = 0.8
export const MULTI_VIOLATION_STACK_PROB = 0.45
export const SECONDARY_VIOLATION_STACK_PROB = 0.28
export const OVERLOAD_NO_HELMET_STACK_PROB = VIOLATOR_NO_HELMET_CONDITIONAL_RATE
export const POST_TICKET_SLOW_DURATION_S = 3.0
export const POST_TICKET_SLOW_MAX_SPEED_MS = 2.2
// IDOK-160: motor actors never appear inside the view frustum closer than this,
// except right after a cold start or teleport when the street is still empty.
export const VISIBLE_SPAWN_MIN = 130
