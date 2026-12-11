export declare const INPUT_MAGIC: 0x49
export declare const INPUT_VERSION: 5
export declare const INPUT_BYTES: 12
export declare const VEHICLE_INPUT_BYTES: 19

export type InputV5ErrorCode = 'type' | 'range' | 'magic' | 'version' | 'flags' | 'extension' | 'truncated' | 'trailing'
export declare class InputV5Error extends Error {
  constructor(code: InputV5ErrorCode, message: string)
  readonly code: InputV5ErrorCode
}

export interface InputV5Vehicle {
  steer: number
  throttle: number
  brake: number
  flags: number
}

export interface InputV5Frame {
  seq: number
  ax: number
  az: number
  yaw: number
  buttons: number
  vehicle?: InputV5Vehicle
}

export declare function encodeInput(frame: InputV5Frame): Uint8Array
export declare function decodeInput(bytes: Uint8Array | ArrayBuffer): InputV5Frame
export declare function uint16SeqDelta(from: number, to: number): number

export interface InputSequenceWindow {
  readonly size: number
}
export declare function createInputSequenceWindow(size?: number): InputSequenceWindow
export declare function acceptInputSequence(window: InputSequenceWindow, seq: number): boolean
