export type SnapshotV5Mode = 'foot' | 'vehicle'

export interface SnapshotV5Player {
  id: string
  x: number
  y: number
  z: number
  yaw: number
  v: number
  grounded: boolean
  mode: SnapshotV5Mode
}

export interface SnapshotV5 {
  /** Non-negative safe integer simulation tick. */
  tick: number
  /** Last processed uint16 input sequence, or -1 when no input has been processed. */
  ackSeq: number
  /** Non-negative safe integer baseline version; callers keep it monotonic per stream. */
  base: number
  /** true for a full snapshot, false for a delta against base. */
  full: boolean
  players: SnapshotV5Player[]
  /** IDs removed from this observer's AOI. Presence enables the bit2 extension, including []. */
  removed?: string[]
}

export declare function encodeSnapshot(snapshot: SnapshotV5): Uint8Array
export declare function decodeSnapshot(bytes: Uint8Array | ArrayBuffer | ArrayBufferView): SnapshotV5
