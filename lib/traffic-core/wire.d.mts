// Types for lib/traffic-core/wire.mjs (IDOK-1164). Reference: docs/traffic-rt.md.
export const TRAFFIC_MAGIC: number
export const TRAFFIC_WIRE_VERSION: number
export const HEADER_BYTES: number
export const POS_SCALE: number
export const SPEED_SCALE: number
export const PED_DRIFT_M: number
export const PED_REFRESH_MS: number
export const FLAGS: Readonly<{RESET: number; PEDS: number; BIKES: number}>
export const BITS: Readonly<{
  INDICATOR: number
  BRAKE: number
  CONN: number
  HAS_INFO: number
  HAS_LANE: number
  PED: number
}>
export const KINDS: readonly string[]
export function quantYaw(yaw: number): number
export function unquantYaw(q: number): number
export interface WireEntity {
  id: number
  x: number
  z: number
  yaw: number
  v: number
  indicator: 'none' | 'left' | 'right' | 'hazard'
  brake: boolean
  conn: boolean
  lane: number
  kind?: string
  length?: number
  width?: number
  ped?: boolean
}
export interface ViewState {
  known: Map<number, unknown>
  originX: number
  originZ: number
  reset: boolean
  bytes: number
  frames: number
}
export function createViewState(): ViewState
export function resetView(view: ViewState): void
export function encodeFrame(
  view: ViewState,
  entities: Iterable<WireEntity>,
  options: {
    time: number
    originX: number
    originZ: number
    network?: number
    keepAlive?: boolean
    peds?: boolean
    bikes?: boolean
  },
): Uint8Array | null
export interface WireRecord {
  id: number
  x: number
  z: number
  /** Core convention: atan2(hz, hx). */
  yaw: number
  v: number
  indicator: 'none' | 'left' | 'right' | 'hazard'
  brake: boolean
  conn: boolean
  ped: boolean
  kind?: string
  length?: number
  width?: number
  lane?: number
}
export interface WireFrame {
  time: number
  reset: boolean
  /** The server hosts the pedestrians (dead-reckoned `ped` records). */
  peds: boolean
  /** The server hosts the riders (e-bikes, bicycles; kind 'scooter'): the client spawns none of its own. */
  bikes: boolean
  originX: number
  originZ: number
  network: number
  removed: number[]
  records: WireRecord[]
}
export function decodeFrame(input: ArrayBuffer | Uint8Array): WireFrame | null
