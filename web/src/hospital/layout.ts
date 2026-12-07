/**
 * 桂林市人民医院 门急诊楼一层 (IDOK-950), hospital coordinates (frame.ts). One storey, floor y = 0.
 *
 * Plan, the street glass (x = 0, doors) on the right, north (z +) at the top:
 *
 *   x = -44 ......... -32 .... -26 ........................... 0
 *   | ward 3  (3 beds) | ward    | registration · pharmacy      |
 *   | ward 2  (3 beds) | corridor| 门诊大厅 atrium: triage desk, | ← 门诊 main door (z = 10)
 *   | ward 1  (3 beds) |         | seats, kiosks, call screens   |
 *   |------------------+---------+------ wall z = -6, two arches -|
 *   | ER bays 1–5 · nurse station · 抢救室 resus room · ER foyer  | ← 急诊 door (z = -18), ambulance bay outside
 *
 * The real hospital has no public floor plan; this follows the usual Chinese general hospital ground floor
 * (门诊大厅 with 导诊台 and 挂号收费, 急诊 with its own ambulance entrance, 抢救室 next to it).
 */
import type {HospXZ} from './frame.ts'
import {HOSP_DOORS, HOSP_DOOR_HALF_WIDTH} from './frame.ts'

export interface Rect {
  readonly id: string
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
}
const rect = (id: string, minX: number, maxX: number, minZ: number, maxZ: number): Rect => ({
  id,
  minX,
  maxX,
  minZ,
  maxZ,
})

export const DEPTH = 44
export const HALF = 26
/** Atrium ceiling (double height with a skylight); ER and wards are a normal storey. */
export const ATRIUM_Y = 10.5
export const STOREY_Y = 3.9
export const WALL = 0.3
export const ER_WALL_Z = -6
export const WARD_WALL_X = -26
export const WARD_ROOM_X = -32

/** Openings: atrium ↔ ER, ER ↔ ward corridor, atrium ↔ ward corridor. */
export const ARCH_ER = {minX: -14, maxX: -8} as const
export const ARCH_ER_WARD = {minX: -32, maxX: -28} as const
export const ARCH_WARD = {minZ: 6, maxZ: 12} as const

/** Ward rooms (west), each with a door in the x = -32 wall and three beds against the window wall. */
export const WARDS = [
  {id: 1, minZ: -6, maxZ: 4.5, door: -0.75},
  {id: 2, minZ: 4.5, maxZ: 15, door: 9.75},
  {id: 3, minZ: 15, maxZ: 26, door: 20.5},
] as const
export const WARD_DOOR_HALF = 0.95

/** 抢救室 (resuscitation room) and the bed a player wakes in after the ambulance (v2). */
export const RESUS = {minX: -18, maxX: -8, minZ: -26, maxZ: -17, doorMinX: -14.6, doorMaxX: -11.9} as const
export const RESUS_BED = rect('resus-bed', -13.55, -12.45, -24.9, -22.6)

export interface Bed {
  readonly id: string
  readonly rect: Rect /** head end: unit vector from foot to head */
  readonly head: HospXZ
  readonly occupied: boolean
}
const bed = (id: string, cx: number, cz: number, headX: number, headZ: number, occupied: boolean): Bed => {
  const alongX = Math.abs(headX) > 0.5
  const hl = 1.06,
    hw = 0.5
  return {
    id,
    rect: alongX ? rect(id, cx - hl, cx + hl, cz - hw, cz + hw) : rect(id, cx - hw, cx + hw, cz - hl, cz + hl),
    head: {x: headX, z: headZ},
    occupied,
  }
}

/** ER bays along the south wall, x from -42 to -20, 4.4 m each; curtain line at z = BAY_CURTAIN_Z. */
export const BAY_W = 4.4
export const BAY_X0 = -42
export const BAY_CURTAIN_Z = -21.6
export const BAYS = [0, 1, 2, 3, 4].map(i => BAY_X0 + BAY_W * (i + 0.5))
export const BEDS: readonly Bed[] = [
  ...BAYS.map((cx, i) => bed(`bay-${i + 1}`, cx, -24.7, 0, -1, i !== 2)),
  ...WARDS.flatMap(w => {
    const c = (w.minZ + w.maxZ) / 2
    return [-3.2, 0, 3.2].map((dz, k) => bed(`ward-${w.id}-${k + 1}`, -42.75, c + dz, -1, 0, !(w.id === 2 && k === 1)))
  }),
]

export const TRIAGE = {x: -8, z: 4, radius: 1.9} as const
export const REG_COUNTER = rect('registration', -23, -7, 23.4, 24.4)
export const REG_WINDOWS = [-21, -18.2, -15.4, -12.6, -9.8] as const
export const PHARMACY = rect('pharmacy', -25.85, -25.1, 14.5, 21)
export const KIOSKS = rect('kiosks', -3.4, -2.6, 15.4, 21.6)
export const NURSE_STATION = rect('nurse-station', -31, -24, -14.6, -12.4)
export const SEAT_ROWS: readonly Rect[] = [
  ...[13, 15.6, 18.2].map((z, i) => rect(`seats-n${i}`, -22, -14, z - 0.42, z + 0.42)),
  ...[-3.2, -0.6, 2].map((z, i) => rect(`seats-s${i}`, -22, -15, z - 0.42, z + 0.42)),
]
/** Seat rows face north (+z) toward the counters and the call screen. */
export const SEAT_FACING = 0
export const COLUMNS: readonly HospXZ[] = [
  {x: -4.5, z: -2.8},
  {x: -4.5, z: 21.2},
  {x: -24, z: -3.6},
]
export const COLUMN_R = 0.42
export const PLANTS: readonly HospXZ[] = [
  {x: -1.2, z: 13.4},
  {x: -1.2, z: 6.6},
  {x: -25, z: 3.4},
  {x: -25, z: 13.2},
  {x: -1.2, z: -8.4},
]

/** Player body and walking speeds (as the airport hall). */
export const PLAYER = {radius: 0.3, eyeHeight: 1.62, walkSpeed: 1.6, runSpeed: 3.6, fovDeg: 70} as const

/** Walking in through the main door lands here, facing the triage desk. */
export const MAIN_SPAWN = {x: -2.4, z: 10, yaw: Math.PI / 2} as const
/** After the resus bed: stand beside it, facing the bed (west). */
export const REVIVE_STAND = {x: -11.4, z: -23.4, yaw: Math.PI / 2} as const
/** Lying in the resus bed: eye just above the pillow, looking at the lamp. */
export const REVIVE_EYE = {x: -13, y: 1.02, z: -24.45} as const

/** Inside the door vestibule past this x, the player leaves through that door. */
export const DOOR_EXIT_X = 0.55

const W = DEPTH,
  H = HALF,
  t = WALL / 2
export const WALKABLE: readonly Rect[] = [
  rect('floor', -W + 0.15, -0.15, -H + 0.15, H - 0.15),
  ...HOSP_DOORS.map(d =>
    rect(`door-${d.id}`, -1.5, 1.1, d.indoor.z - HOSP_DOOR_HALF_WIDTH + 0.2, d.indoor.z + HOSP_DOOR_HALF_WIDTH - 0.2),
  ),
]

/** Wall segments (thin rects) with their openings already cut. Also drawn by scene.ts. */
export const WALLS: readonly Rect[] = [
  // z = -6: ER below, atrium / ward corridor / ward 1 above.
  rect('w-er-ward1', -W, ARCH_ER_WARD.minX, ER_WALL_Z - t, ER_WALL_Z + t),
  rect('w-er-corr', ARCH_ER_WARD.maxX, ARCH_ER.minX, ER_WALL_Z - t, ER_WALL_Z + t),
  rect('w-er-foyer', ARCH_ER.maxX, 0, ER_WALL_Z - t, ER_WALL_Z + t),
  // x = -26: atrium | ward corridor, with the arch.
  rect('w-ward-s', WARD_WALL_X - t, WARD_WALL_X + t, ER_WALL_Z, ARCH_WARD.minZ),
  rect('w-ward-n', WARD_WALL_X - t, WARD_WALL_X + t, ARCH_WARD.maxZ, H),
  // x = -32: ward rooms | corridor, a door per room.
  ...WARDS.flatMap(w => [
    rect(`w-room-${w.id}-a`, WARD_ROOM_X - t, WARD_ROOM_X + t, w.minZ, w.door - WARD_DOOR_HALF),
    rect(`w-room-${w.id}-b`, WARD_ROOM_X - t, WARD_ROOM_X + t, w.door + WARD_DOOR_HALF, w.maxZ),
  ]),
  // Between ward rooms.
  rect('w-room-12', -W, WARD_ROOM_X, 4.5 - t, 4.5 + t),
  rect('w-room-23', -W, WARD_ROOM_X, 15 - t, 15 + t),
  // 抢救室: glass front with a sliding door, solid sides.
  rect('w-resus-n1', RESUS.minX, RESUS.doorMinX, RESUS.maxZ - t, RESUS.maxZ + t),
  rect('w-resus-n2', RESUS.doorMaxX, RESUS.maxX, RESUS.maxZ - t, RESUS.maxZ + t),
  rect('w-resus-w', RESUS.minX - t, RESUS.minX + t, -H, RESUS.maxZ),
  rect('w-resus-e', RESUS.maxX - t, RESUS.maxX + t, -H, RESUS.maxZ),
  // Curtain partitions between ER bays (drawn as fabric, solid to walk into).
  ...[1, 2, 3, 4, 5].map(k =>
    rect(`bay-part-${k}`, BAY_X0 + BAY_W * k - 0.04, BAY_X0 + BAY_W * k + 0.04, -H, BAY_CURTAIN_Z - 0.4),
  ),
]

export const OBSTACLES: readonly Rect[] = [
  ...WALLS,
  rect(
    'triage',
    TRIAGE.x - TRIAGE.radius,
    TRIAGE.x + TRIAGE.radius,
    TRIAGE.z - TRIAGE.radius,
    TRIAGE.z + TRIAGE.radius,
  ),
  REG_COUNTER,
  rect('reg-back', -23.2, -6.8, 25.4, H),
  PHARMACY,
  KIOSKS,
  NURSE_STATION,
  ...SEAT_ROWS,
  ...BEDS.map(b => b.rect),
  RESUS_BED,
  rect('resus-cart', -16.9, -16.1, -25.6, -24.6),
  rect('resus-vent', -10.1, -9.3, -25.7, -24.9),
  ...COLUMNS.map((c, i) => rect(`col-${i}`, c.x - COLUMN_R, c.x + COLUMN_R, c.z - COLUMN_R, c.z + COLUMN_R)),
  ...PLANTS.map((p, i) => rect(`plant-${i}`, p.x - 0.35, p.x + 0.35, p.z - 0.35, p.z + 0.35)),
]

/** A point on a person's route: walk there, then hold `dwell` seconds in `pose`, facing `face` (yaw) if given. */
export interface Stop {
  readonly x: number
  readonly z: number
  readonly dwell?: number
  readonly pose?: 'idle' | 'sit'
  readonly face?: number
}
const s = (x: number, z: number, dwell = 0, face?: number, pose: 'idle' | 'sit' = 'idle'): Stop => ({
  x,
  z,
  dwell,
  face,
  pose,
})
/** Yaw for figures: they walk along (sin yaw, cos yaw). */
export const FACE = {n: 0, s: Math.PI, e: Math.PI / 2, w: -Math.PI / 2} as const

export type Role = 'doctor' | 'nurse' | 'patient' | 'visitor' | 'paramedic' | 'clerk'
export interface Person {
  readonly id: number
  readonly role: Role
  readonly route: readonly Stop[]
  readonly speed: number
  readonly phase?: number
  readonly extra?: 'iv' | 'wheelchair' | 'clipboard' | 'phone' | 'mask'
}

/**
 * Scripted people. Routes keep to the open floor (between seat blocks, along the ward corridor and the ER aisle);
 * hospital.test.mjs checks every leg against the obstacles.
 */
export const PEOPLE: readonly Person[] = [
  // Triage nurses and registration clerks stay at their posts.
  {id: 1, role: 'nurse', speed: 0, route: [s(-8, 6.25, 1e9, FACE.n)], extra: 'mask'},
  {id: 2, role: 'nurse', speed: 0, route: [s(-6.1, 4.2, 1e9, FACE.e)]},
  ...REG_WINDOWS.slice(0, 4).map(
    (x, i): Person => ({id: 3 + i, role: 'clerk', speed: 0, route: [s(x, 25.05, 1e9, FACE.s)]}),
  ),
  {id: 7, role: 'clerk', speed: 0, route: [s(-25.5 + 0.05, 17.8, 1e9, FACE.e)]},
  // Doctors on rounds: ER bays → nurse station → resus → wards.
  {
    id: 10,
    role: 'doctor',
    speed: 1.25,
    route: [
      s(BAYS[0]!, -20.3, 7, FACE.s),
      s(BAYS[1]!, -20.3, 6, FACE.s),
      s(-27.5, -16, 4, FACE.n),
      s(-33, -18.5),
      s(-30, -3),
      s(-30, 9.75),
      s(-34.6, 9.75, 6, FACE.w),
      s(-30, 9.75),
      s(-30, -3),
      s(-33, -18.5),
    ],
    extra: 'clipboard',
  },
  {
    id: 11,
    role: 'doctor',
    speed: 1.35,
    route: [
      s(-13.2, -20.5),
      s(-13.2, -21.6, 9, FACE.s),
      s(-13.2, -16.2),
      s(-20, -16.2),
      s(BAYS[3]!, -20.3, 6, FACE.s),
      s(BAYS[4]!, -20.3, 5, FACE.s),
      s(-20, -16.2),
      s(-13.2, -16.2),
    ],
    extra: 'mask',
  },
  {
    id: 12,
    role: 'doctor',
    speed: 1.3,
    phase: 0.4,
    route: [
      s(-29, 20.5),
      s(-34.6, 20.5, 8, FACE.w),
      s(-29, 20.5),
      s(-29, 9),
      s(-20, 9),
      s(-11, 9),
      s(-11, -8),
      s(-11, -9.5, 5, FACE.s),
      s(-11, -8),
      s(-11, 9),
      s(-29, 9),
    ],
  },
  // Nurses moving between the station, bays and wards.
  {id: 20, role: 'nurse', speed: 0, route: [s(-27.6, -15.25, 1e9, FACE.n)]},
  {
    id: 21,
    role: 'nurse',
    speed: 1.2,
    route: [
      s(-27.5, -11.6, 3, FACE.s),
      s(-32.2, -11.6),
      s(BAYS[2]!, -20.3, 5, FACE.s),
      s(BAYS[0]!, -20.6, 4, FACE.s),
      s(-34, -11),
      s(-30, -3),
      s(-30, 0),
      s(-35, -0.75, 6, FACE.w),
      s(-30, -0.75),
      s(-30, -8),
    ],
    extra: 'iv',
  },
  {
    id: 22,
    role: 'nurse',
    speed: 1.1,
    phase: 0.5,
    route: [
      s(-15.8, -21.5, 6, FACE.w),
      s(-13.2, -19.6),
      s(-13.2, -15.5),
      s(-5, -15.5),
      s(-3.2, -18, 4, FACE.e),
      s(-6, -12),
      s(-13.2, -15.5),
    ],
  },
  {
    id: 23,
    role: 'nurse',
    speed: 0.9,
    phase: 0.2,
    route: [
      s(-2.4, 2.6),
      s(-2.4, 8.6),
      s(-11.5, 8.6),
      s(-24, 8.6),
      s(-29, 8.6),
      s(-29, 17),
      s(-29, 8.6),
      s(-11.5, 8.6),
      s(-2.4, 8.6),
    ],
    extra: 'wheelchair',
  },
  // Patients: waiting seated, walking with an IV pole, queuing.
  {id: 30, role: 'patient', speed: 0, route: [s(-20.6, 12.4, 1e9, FACE.n, 'sit')]},
  {id: 31, role: 'patient', speed: 0, route: [s(-17.5, 12.4, 1e9, FACE.n, 'sit')]},
  {id: 32, role: 'visitor', speed: 0, route: [s(-15.6, 15, 1e9, FACE.n, 'sit')]},
  {id: 33, role: 'patient', speed: 0, route: [s(-19.1, 17.6, 1e9, FACE.n, 'sit')], extra: 'mask'},
  {id: 34, role: 'visitor', speed: 0, route: [s(-21.2, -1.2, 1e9, FACE.n, 'sit')], extra: 'phone'},
  {id: 35, role: 'patient', speed: 0, route: [s(-16.2, 1.4, 1e9, FACE.n, 'sit')]},
  {id: 36, role: 'patient', speed: 0.45, route: [s(-29, 22), s(-29, -2), s(-29, 22)], extra: 'iv'},
  {
    id: 37,
    role: 'visitor',
    speed: 1.15,
    route: [
      s(-1, 9),
      s(-12.6, 9),
      s(-12.6, 22.6, 7, FACE.n),
      s(-12.6, 9),
      s(-5.2, 9),
      s(-5.2, 18.6, 4, FACE.e),
      s(-5.2, 9),
    ],
  },
  {
    id: 38,
    role: 'visitor',
    speed: 1.05,
    phase: 0.6,
    route: [
      s(-15.4, 22.6, 9, FACE.n),
      s(-15.4, 20.6),
      s(-24.2, 20.6),
      s(-24.2, 17.8, 6, FACE.w),
      s(-24.2, 10),
      s(-13, 10),
      s(-13, 20.6),
    ],
  },
  {
    id: 39,
    role: 'patient',
    speed: 0.8,
    phase: 0.3,
    route: [
      s(-9.8, 22.6, 6, FACE.n),
      s(-9.8, 20.4),
      s(-9.8, 9.5),
      s(-3.2, 9.5),
      s(-1, 9.5),
      s(-9.8, 9.5),
      s(-9.8, 20.4),
    ],
  },
  {
    id: 40,
    role: 'visitor',
    speed: 1.2,
    phase: 0.1,
    route: [s(-29, 4.4), s(-29, 20.5), s(-38, 20.5, 8, FACE.w), s(-29, 20.5)],
  },
  {
    id: 41,
    role: 'visitor',
    speed: 1.1,
    phase: 0.8,
    route: [
      s(-11, 10.4),
      s(-11, -4.4),
      s(-11, -9),
      s(-20, -9),
      s(-20, -10.4, 6, FACE.n),
      s(-20, -9),
      s(-11, -9),
      s(-11, 10.4),
      s(-2, 10.4),
    ],
  },
  // Paramedics wheel a stretcher in from the ambulance and back: id 50 walks the gurney centre line, people.ts puts
  // one paramedic at each end and the gurney between them.
  {
    id: 50,
    role: 'paramedic',
    speed: 1.0,
    route: [
      s(2.2, -18, 7, FACE.w),
      s(-6.5, -18),
      s(-6.5, -16.4),
      s(-24.6, -16.4),
      s(BAYS[2]!, -18.4),
      s(BAYS[2]!, -19.9, 9, FACE.s),
      s(BAYS[2]!, -18.4),
      s(-24.6, -16.4),
      s(-6.5, -16.4),
      s(-6.5, -18),
    ],
  },
  {id: 51, role: 'paramedic', speed: 0, route: []},
  // Two doctors beside the resus bed, the team the player wakes up to.
  {id: 60, role: 'doctor', speed: 0, route: [s(-14.4, -23.6, 1e9, FACE.e)], extra: 'mask'},
  {id: 61, role: 'nurse', speed: 0, route: [s(-11.8, -24.6, 1e9, FACE.w)], extra: 'mask'},
]

/** Where a person may stand (open floor for routes): the walkable floor minus obstacles, people use a smaller radius. */
export const PERSON_RADIUS = 0.22
