export type MotionRow = {
  id: string
  x: number
  y: number
  z: number
  yaw: number
  v: number
  tick: number
}

export function encodeMotion(frame: {
  tick: number
  rows: ReadonlyArray<{id: string; x: number; y: number; z: number; yaw: number; v: number}>
  keyframe?: boolean
}): Uint8Array

export function decodeMotion(input: ArrayBuffer | ArrayBufferView): {
  tick: number
  keyframe: boolean
  rows: MotionRow[]
}
