export declare const INPUT_BUTTONS: {
  readonly RUN: 1
  readonly CROUCH: 2
  readonly JUMP: 4
  readonly ASCEND: 8
  readonly DIVE: 16
}

export declare const VEHICLE_FLAGS: {
  readonly HANDBRAKE: 1
  readonly WHEELIE: 2
  readonly TUCK: 4
  readonly HORN: 8
}

export type CommandRideKind = 'car' | 'bike' | 'bicycle' | 'boat'

export interface CommandVehicleIntent {
  steer: number
  throttle: number
  brake: number
  flags: number
}

/** Local control intent only. It deliberately has no position, velocity or timestamp fields. */
export interface CommandInputFrame {
  ax: number
  az: number
  yaw: number
  buttons: number
  vehicle?: CommandVehicleIntent
}

export interface CommandInputOptions {
  yaw?: number
}

export interface CommandSampleOptions {
  driving?: boolean
  swimming?: boolean
  ride?: CommandRideKind
  vehicleFlags?: number
}

export interface CommandInput {
  keyDown(code: string, repeat?: boolean): boolean
  keyUp(code: string): boolean
  setCameraYaw(yaw: number): void
  setCrouch(on: boolean): boolean
  sample(options?: CommandSampleOptions): CommandInputFrame
  clear(): void
  close(): boolean
  disconnect(): boolean
}

export declare function createCommandInput(options?: CommandInputOptions): CommandInput

export interface InputPacketMeta {
  seq: number
  /** Actual elapsed-clock delta for this scheduler call, never encoded into the packet. */
  dt: number
  /** Absolute monotonic elapsed seconds supplied to tick(). */
  elapsed: number
}

export interface InputSequencerOptions {
  read: () => CommandInputFrame
  emit?: (bytes: Uint8Array, meta: InputPacketMeta) => void
  /** Sequence used by the first valid packet; defaults to 0. */
  initialSeq?: number
}

export interface InputSequencerStats {
  /** Latest real elapsed-clock delta, not a synthetic 50 ms value. */
  dt: number
  elapsed: number
  /** Unconsumed real time below the 20 Hz interval, in seconds. */
  pending: number
  frames: number
  resets: number
}

export interface InputSequencer {
  /** Supply absolute monotonic elapsed seconds; returns only newly encoded packets. */
  tick(elapsedSeconds: number): Uint8Array[]
  /** Next sequence to be used. Advances only after successful encoding. */
  readonly seq: number
  readonly closed: boolean
  readonly stats: InputSequencerStats
  /** Explicit whole-session resync. Never invoked implicitly after idle time. */
  reset(initialSeq?: number): boolean
  close(): boolean
  disconnect(): boolean
}

export declare function createInputSequencer(options: InputSequencerOptions): InputSequencer
