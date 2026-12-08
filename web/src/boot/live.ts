// IDOK-1128: shared types for the boot modules split out of main.ts.
// `BootLive` is a view onto start()'s mutable `let` state in main.ts: every property is an accessor over the same
// binding, so an extracted module always reads (and writes) the current value, exactly as the old closures did.
import type {CinemaRig} from '../main'
import type {Veil} from '../ui/loading'

export type Walker = Awaited<ReturnType<typeof import('../walk').walk>>
export type Tour = Awaited<ReturnType<typeof import('../play').play>>
export type SoloLayer = Awaited<ReturnType<typeof import('../game/solo-layer').mountSoloLayer>>
export type DrinksShop = Awaited<ReturnType<typeof import('../drinks').mountDrinksShop>>
export type Merryland = import('../merryland/entry').LazyMerrylandHandle
export type TrafficTick = Awaited<ReturnType<typeof import('../traffic').traffic>>
export type AirportHall = ReturnType<typeof import('../airport-hall/entry').mountLazyAirportHall>
export type Hospital = ReturnType<typeof import('../hospital/entry').mountLazyHospital>
export type Xxg = ReturnType<typeof import('../xiaoxianggang/entry').mountLazyXiaoxianggang>
export type Szj = ReturnType<typeof import('../shizijie/entry').mountLazyShizijie>
export type ShowToast = (text: string, ms?: number) => void
export type WalkTo = (
  x: number,
  z: number,
  yaw: number,
  reason: string,
  name?: string,
  request?: AbortSignal,
  targetY?: number,
  own?: {view: Veil; signal: AbortSignal},
) => Promise<boolean>
export type TitleTransition = {signal: AbortSignal; cancel: () => void; view?: Veil}

export type BootLive = {
  walker: Walker | undefined
  switching: boolean
  readonly paused: boolean
  readonly cinema: boolean
  readonly cinemaRig: CinemaRig | undefined
  readonly tour: Tour | undefined
  readonly solo: SoloLayer | undefined
  drinks: DrinksShop | undefined
  merryland: Merryland | undefined
  trafficDuty: import('../traffic-duty').TrafficDutyController | undefined
  readonly trafficTick: TrafficTick | undefined
  readonly bootClosed: boolean
  readonly bootView: Veil | undefined
  readonly frame: number
  walkProgramsReady: boolean
  readonly prepareLandingContent: (() => Promise<void>) | undefined
  surfaceTransitCount: number
  /** Timestamp of the last presented frame (0 = restart the frame clock). */
  previous: number
  readonly first: number
  readonly openingStream: import('../stream').Stream | undefined
}
