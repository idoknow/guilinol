// IDOK-399 — signal heads at every signalised junction in town.
//
// One pole per approach (see `signal-approach.ts`), every one with an arm that hangs the heads over the
// road, as at every Guilin junction. All poles in one mesh and all lenses in another:
// two draw calls for the whole city, no per-head objects, no lights. Lens colours come from
// `citySignals` on the one `citySignalClock` and are rewritten only when a light changes.
//
// IDOK-1161: every head of the programme — round, left arrow, pedestrian — is listed by `list()` with
// type, position, facing, colour and seconds left.
// IDOK-1160: arrow heads (three arrow lenses in a housing out along the arm), countdown boards on arm
// heads and pedestrian heads (red standing / green walking figure at each crosswalk end, hung on the
// nearest signal pole; a post of its own only where no pole is near) are two more instanced meshes: housings and posts as boxes, lens faces as atlas quads
// (`signal-glyphs.ts`). Four draw calls for the whole city.
import * as THREE from 'three'
import {SIGNAL_TIMING, type SignalStateFull} from '../../../lib/traffic-core/signals.mjs'
import {mainDetail} from '../look/mirror-layer'
import {SolidGrid, type Solid} from './contact'
import {GLYPH, glyphMaterial} from './signal-glyphs'
import {SIGNAL_LENS_HEX, citySignalClock, citySignals} from './signals'
import {placeSignalHead, type HeadPlacement, type PlaceProgress, type SignalApproach, type SurfaceAt} from './signal-approach'

/** Junctions whose signals belong to a landmark model and are lit by their own overlay. */
export const LANDMARK_SIGNAL_GROUPS: ReadonlySet<number> = new Set([
  626322720, // 十字街 — gantries in the landmark, lit by `traffic-duty/traffic-signals-overlay.ts`
])

const POLE_HEX = 0x3a4046
const HOUSING_HEX = 0x16191d
const ARM_POLE_HEIGHT = 7.2
const ARM_Y = 6.9
const ARM_HEAD_Y = 6.05
const HOUSING = {width: .5, height: 1.3, depth: .24}
const LENS_RADIUS = .14
const LENS_SEGMENTS = 12
const LENS_GAP = .4
/** Lens order inside a head, top to bottom; also the value of `shown`. 3 = all dark. */
const LENS_ORDER = ['red', 'yellow', 'green'] as const
/** Vertices of one head's three lens discs. */
const LENS_VERTICES = LENS_SEGMENTS * 3 * LENS_ORDER.length
const DARK = 3
/** Tiles further than this have not streamed in; do not bother scanning for a kerb there yet. */
const PLACE_RADIUS = 420
const PLACE_INTERVAL = .1
/** An approach whose tiles were not there is left alone this long before the next look. */
const PLACE_RETRY = 1.5

type Template = {position: Float32Array, normal: Float32Array, color: Float32Array, onArm: Uint8Array, count: number}

/** Flattens parts into one vertex list. Vertices of `onArm` parts slide outwards with the arm length. */
function template(parts: {geometry: THREE.BufferGeometry, hex: number, onArm?: boolean | ((x: number) => boolean)}[]): Template {
  const position: number[] = [], normal: number[] = [], color: number[] = [], onArm: number[] = []
  const tint = new THREE.Color()
  for (const part of parts) {
    const flat = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry
    const positions = flat.getAttribute('position'), normals = flat.getAttribute('normal')
    tint.setHex(part.hex)
    for (let index = 0; index < positions.count; index++) {
      const x = positions.getX(index)
      position.push(x, positions.getY(index), positions.getZ(index))
      normal.push(normals.getX(index), normals.getY(index), normals.getZ(index))
      color.push(tint.r, tint.g, tint.b)
      onArm.push((typeof part.onArm === 'function' ? part.onArm(x) : part.onArm) ? 1 : 0)
    }
    if (flat !== part.geometry) flat.dispose()
    part.geometry.dispose()
  }
  return {position: new Float32Array(position), normal: new Float32Array(normal), color: new Float32Array(color), onArm: new Uint8Array(onArm), count: onArm.length}
}

// Local frame of a head: origin at the pole base, +Y up, +Z towards oncoming drivers, +X towards the
// kerb side. The arm reaches over the road along −X; templates are built with a 1 m arm.
function buildTemplates() {
  const housing = (x: number, y: number, z: number) =>
    new THREE.BoxGeometry(HOUSING.width, HOUSING.height, HOUSING.depth).translate(x, y, z)
  const lenses = (x: number, y: number, z: number) => LENS_ORDER.map((_, index) =>
    ({geometry: new THREE.CircleGeometry(LENS_RADIUS, LENS_SEGMENTS).translate(x, y + (1 - index) * LENS_GAP, z), hex: 0, onArm: true}))
  const armFront = HOUSING.depth / 2 + .06
  return {
    arm: template([
      {geometry: new THREE.CylinderGeometry(.075, .11, ARM_POLE_HEIGHT + .5, 8).translate(0, (ARM_POLE_HEIGHT - .5) / 2, 0), hex: POLE_HEX},
      {geometry: new THREE.CylinderGeometry(.055, .055, 1, 6).rotateZ(Math.PI / 2).translate(-.5, ARM_Y, 0), hex: POLE_HEX, onArm: x => x < -.5},
      {geometry: new THREE.BoxGeometry(.07, ARM_Y - ARM_HEAD_Y - HOUSING.height / 2, .07).translate(-1, (ARM_Y + ARM_HEAD_Y + HOUSING.height / 2) / 2, 0), hex: POLE_HEX, onArm: true},
      {geometry: housing(-1, ARM_HEAD_Y, .06), hex: HOUSING_HEX, onArm: true},
    ]),
    armLens: template(lenses(-1, ARM_HEAD_Y, armFront + .006)),
  }
}

type Head = {approach: SignalApproach, placement: HeadPlacement, slot: number, round: number, left: number}

/** Head of a junction programme placed in town (data interface for gameplay, UI and the visual pass). */
export type SignalHeadInfo = {
  key: string
  type: 'round' | 'left' | 'straight' | 'right' | 'ped'
  node: number
  group: number
  /** Lens / block centre, world metres. */
  x: number
  y: number
  z: number
  /** Facing: rotation about Y that turns local +Z towards the people who read it. */
  yaw: number
  color: string
  /** Seconds until `color` changes. */
  remaining: number
}

/** A programme head drawn by the extra meshes: arrow and pedestrian heads, and the countdown of a round head. */
type Extra = {key: string, type: 'left' | 'straight' | 'right' | 'ped' | 'countdown', node: number, group: number, index: number, x: number, y: number, z: number, yaw: number,
  /** First glyph instance and how many (3 arrow lenses, 2 pedestrian lenses, 2 digits). */
  glyph: number, glyphs: number}

/** Flashing colours blink on world time, so every player sees the same blink. */
const blink = (now: number) => now - Math.floor(now) < .5
function lensOf(color: string | undefined, now: number): string {
  switch (color) {
    case 'green': return 'green'
    case 'greenFlash': return blink(now) ? 'green' : 'dark'
    case 'yellow': return 'yellow'
    case 'yellowFlash': return blink(now) ? 'yellow' : 'dark'
    case 'red': return 'red'
    case 'redFlash': return blink(now) ? 'red' : 'dark'
    default: return 'dark'
  }
}
/** Pedestrian head: housing centre above the pavement; its spot is a step back from the kerb and beside the crosswalk. */
const PED_HEAD_Y = 2.55
const PED_HOUSING = {width: .4, height: .8, depth: .2}
const PED_LENS = .32
const PED_BACK = .9
const PED_SIDE = 2.5
/** A pedestrian head hangs on the junction's nearest signal pole within this reach of its spot, metres. */
const PED_POLE_REACH = 14
/** Radius of the signal pole at head height; how far out the housing's back stands (clear of a housing at
 * right angles beside it), and the vertical step when two heads on one pole face nearly the same way. */
const POLE_RADIUS = .09
const PED_POLE_BACK = PED_HOUSING.width / 2 + .02
const PED_STACK = PED_HOUSING.height + .15
/** Heads on one pole share a height when their facings are at least this far apart, radians (80°). */
const PED_SHARE_ANGLE = 80 * Math.PI / 180
/** Street surface kind of the carriageway (`world.ts` `buildSurfaceLookup`). */
const SURFACE_ROAD = 0
/** Arrow heads sit out along the arm (over the turning lanes), one housing width plus a gap apart. */
const ARROW_STEP = .62
const ARROW_LENS = .3
/** Countdown board: hung on the arm between pole and round head (or under the head on a short arm). */
const COUNTDOWN = {width: .56, height: .44, depth: .12}
const DIGIT = {width: .2, height: .32}
const BOARD_HEX = 0x0b0c0e
const EXTRA_MAX_ARROWS = 3
/** Unlit lenses are drawn a little brighter than the round heads' so the arrow and figure stay readable. */
const OFF_GAIN = 1.7

export type SignalHeadProbe = {
  total: number
  pending: number
  /** Approaches with no kerb to stand on (bridge decks, tunnels). */
  none: number
  /** Approaches without a head: still waiting for street tiles, or given up. */
  unplaced: {key: string, x: number, z: number, state: 'pending' | 'none'}[]
  visible: boolean
  /** Meshes of the head group the renderer will draw: 2 while any head is shown, else 0. */
  drawCalls: number
  /** `shown` is read back from the lens colour buffer; `truth` is the city signal source at this instant. */
  heads: {key: string, node: number, group: number, lane: number, x: number, y: number, z: number, yaw: number, arm: number, back: number, kerb: number, shown: string, truth: string | null}[]
  /** Arrow, countdown and pedestrian heads drawn (IDOK-1160; 0 = the two extra meshes are hidden). */
  placeholders: number
  /** Pedestrian heads hung on a signal pole, and those standing on a post of their own (no pole in reach). */
  pedOnPole: number
  pedOnPost: number
  /** Per extra head: the glyph cell each lens shows and whether it is lit (read back from the instance buffers). */
  extras: {key: string, type: string, glyphs: {cell: number, lit: boolean}[]}[]
}

export function signalHeads(scene: THREE.Scene, surfaceAt: SurfaceAt) {
  const templates = buildTemplates()
  const structureVertices = templates.arm.count
  const group = new THREE.Group()
  group.name = 'G2 signal heads'
  const structure = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial({vertexColors: true}))
  structure.name = 'signal poles'
  const lens = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({vertexColors: true}))
  lens.name = 'signal lenses'
  const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), 1)
  boxes.name = 'signal housings and posts (arrows, countdowns, pedestrian lights)'
  const glyphQuad = new THREE.PlaneGeometry(1, 1)
  glyphQuad.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(1), 1))
  const glyphs = new THREE.InstancedMesh(glyphQuad, glyphMaterial(), 1)
  glyphs.name = 'signal glyphs (arrows, figures, countdown digits)'
  for (const mesh of [boxes, glyphs]) {
    mesh.count = 0
    mesh.visible = false
    mesh.frustumCulled = false
  }
  group.add(structure, lens, boxes, glyphs)
  group.visible = false
  scene.add(group)
  mainDetail(group)

  const lit = LENS_ORDER.map(name => new THREE.Color(SIGNAL_LENS_HEX[name].lit))
  const off = LENS_ORDER.map(name => new THREE.Color(SIGNAL_LENS_HEX[name].off))
  /** Kerb scans are kept for the session: junctions do not move, and a cell swap should not redo them. */
  const resolved = new Map<string, HeadPlacement | 'none'>()
  let approaches: SignalApproach[] = []
  let pending: {approach: SignalApproach, progress: PlaceProgress, retryAt: number}[] = []
  /** How far each unfinished kerb scan has got, kept across cell swaps like `resolved`. */
  const scans = new Map<string, PlaceProgress>()
  let heads: Head[] = []
  let shown = new Uint8Array(0)
  let structureUsed = 0
  let cursor = 0, placeTimer = 0, elapsed = 0
  let lensColor: THREE.BufferAttribute | undefined
  /** Bumped whenever a pole is added or the lot cleared, so followers (`bollards.ts`) can skip unchanged frames. */
  let revision = 0
  /** The poles as obstacles for the player on foot and at the wheel. Street NPCs never leave their lanes and paths. */
  const poles = new SolidGrid()
  let extras: Extra[] = []
  /** Per glyph instance: last cell * 8 + colour code written, so unchanged lenses are not rewritten. */
  let glyphShown = new Int16Array(0)
  const glyphTint = [
    ...(['red', 'yellow', 'green'] as const).map(name => new THREE.Color(SIGNAL_LENS_HEX[name].lit)),
    ...(['red', 'yellow', 'green'] as const).map(name => new THREE.Color(SIGNAL_LENS_HEX[name].off).multiplyScalar(OFF_GAIN)),
  ]
  /** The pedestrian posts as obstacles, like the vehicle poles (rebuilt with the extras). */
  const pedPosts = new SolidGrid()
  let pedOnPole = 0, pedOnPost = 0
  const placedGroups = new Set<number>()
  const frameStates = new Map<number, SignalStateFull | null>()
  const statePool: SignalStateFull[] = []
  let frameRevision = -1
  const tint = new THREE.Color()
  const matrix = new THREE.Matrix4()
  const turn = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const scale = new THREE.Vector3(1, 1, 1)
  const at = new THREE.Vector3()

  /** Full programme state of `node` this frame (computed once per node per frame). */
  function stateAt(node: number): SignalStateFull | null {
    if (frameRevision !== frameStamp) { frameRevision = frameStamp; frameStates.clear() }
    const known = frameStates.get(node)
    if (known !== undefined) return known
    let out = statePool[frameStates.size]
    if (!out) {
      out = {heads: []} as unknown as SignalStateFull
      statePool.push(out)
    }
    const state = citySignals.heads(node, citySignalClock.now, out)
    frameStates.set(node, state)
    return state
  }
  let frameStamp = 0

  /** Index of the programme head serving these lanes (`round` = not the dedicated left lanes), or -1. */
  function headIndex(approach: SignalApproach, type: 'round' | 'left' | 'straight' | 'right') {
    const heads = citySignals.spec(approach.node)?.heads ?? []
    return heads.findIndex(head => head.type === type && head.lanes?.some(lane => approach.lanes.includes(lane)))
  }

  function placeExtras() {
    const next: Extra[] = []
    const boxList: {x: number, y: number, z: number, yaw: number, w: number, h: number, d: number, hex: number}[] = []
    let glyphCount = 0
    const local = (placement: {x: number, y: number, z: number, yaw: number}, lx: number, ly: number, lz: number) => {
      const cos = Math.cos(placement.yaw), sin = Math.sin(placement.yaw)
      return {x: placement.x + lx * cos + lz * sin, y: placement.y + ly, z: placement.z - lx * sin + lz * cos}
    }
    const box = (placement: {x: number, y: number, z: number, yaw: number}, lx: number, ly: number, lz: number, w: number, h: number, d: number, hex: number) =>
      boxList.push({...local(placement, lx, ly, lz), yaw: placement.yaw, w, h, d, hex})
    pedPosts.clear()
    for (const head of heads) {
      const {placement} = head
      const headX = -placement.arm, headY = ARM_HEAD_Y, headZ = .06
      const front = headZ + HOUSING.depth / 2 + .006
      // Arrow heads, left to right as the lanes run: the left arrow furthest out over the road.
      const arrows = (['left', 'straight', 'right'] as const)
        .map(type => ({type, index: type === 'left' ? head.left : headIndex(head.approach, type)}))
        .filter(arrow => arrow.index >= 0).slice(0, EXTRA_MAX_ARROWS)
      arrows.forEach(({type, index}, order) => {
        const lx = headX - ARROW_STEP * (arrows.length - order)
        // The arm runs on over the arrow housing, which hangs from it like the round head.
        box(placement, (headX + lx) / 2 - .1, ARM_Y, 0, Math.abs(lx - headX) + .2, .1, .1, POLE_HEX)
        box(placement, lx, (ARM_Y + headY + HOUSING.height / 2) / 2, 0, .07, ARM_Y - headY - HOUSING.height / 2, .07, POLE_HEX)
        box(placement, lx, headY, headZ, HOUSING.width, HOUSING.height, HOUSING.depth, HOUSING_HEX)
        next.push({key: `${head.approach.key}:${type}`, type, node: head.approach.node, group: head.approach.group, index,
          ...local(placement, lx, headY, front), yaw: placement.yaw, glyph: glyphCount, glyphs: 3})
        glyphCount += 3
      })
      // Countdown on every head: beside the head towards the pole when the arm is long enough, else under it.
      if (head.round >= 0) {
        const beside = placement.arm >= 1.25
        const lx = beside ? headX + HOUSING.width / 2 + .08 + COUNTDOWN.width / 2 : headX
        const ly = beside ? headY : headY - HOUSING.height / 2 - .06 - COUNTDOWN.height / 2
        if (beside) box(placement, lx, (ARM_Y + ly + COUNTDOWN.height / 2) / 2, 0, .06, ARM_Y - ly - COUNTDOWN.height / 2, .06, POLE_HEX)
        box(placement, lx, ly, headZ, COUNTDOWN.width, COUNTDOWN.height, COUNTDOWN.depth, BOARD_HEX)
        next.push({key: `${head.approach.key}:countdown`, type: 'countdown', node: head.approach.node, group: head.approach.group, index: head.round,
          ...local(placement, lx, ly, headZ + COUNTDOWN.depth / 2 + .006), yaw: placement.yaw, glyph: glyphCount, glyphs: 2})
        glyphCount += 2
      }
    }
    placedGroups.clear()
    pedOnPole = pedOnPost = 0
    /** Facings of the pedestrian heads already hung on each vehicle head's pole, per height level. */
    const onPole = new Map<Head, number[][]>()
    const apart = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
    for (const head of heads) {
      if (placedGroups.has(head.approach.group)) continue
      placedGroups.add(head.approach.group)
      const spec = citySignals.spec(head.approach.node)
      if (!spec) continue
      for (const [index, programmeHead] of (spec.heads ?? []).entries()) {
        if (programmeHead.type !== 'ped' || programmeHead.crosswalk === undefined) continue
        const walk = spec.crosswalks?.[programmeHead.crosswalk]
        if (!walk) continue
        for (const [from, to, end] of [[walk.a, walk.b, 'a'], [walk.b, walk.a, 'b']] as const) {
          // At one end of the crosswalk: a step back on the pavement and beside the stripes, facing the
          // people waiting at the other end.
          const dx = to[0] - from[0], dz = to[1] - from[1], length = Math.hypot(dx, dz) || 1
          const ux = dx / length, uz = dz / length
          // Either side of the stripes; take the first that is not carriageway (unloaded street: the first).
          let x = 0, z = 0
          for (const side of [PED_SIDE, -PED_SIDE]) {
            x = from[0] - ux * PED_BACK - uz * side
            z = from[1] - uz * PED_BACK + ux * side
            const kinds = surfaceAt(x, z)
            if (!kinds || (kinds.length && !kinds.includes(SURFACE_ROAD))) break
          }
          const yaw = Math.atan2(dx, dz)
          // Hung on the junction's nearest signal pole, facing the far end; a post of its own only where no
          // pole stands in reach (a crosswalk away from every approach's kerb).
          let pole: Head | undefined, best = PED_POLE_REACH ** 2
          for (const other of heads) {
            if (other.approach.group !== head.approach.group) continue
            const distance = (other.placement.x - x) ** 2 + (other.placement.z - z) ** 2
            if (distance < best) { best = distance; pole = other }
          }
          let mount: {x: number, y: number, z: number, yaw: number}, headY = PED_HEAD_Y, back: number
          if (pole) {
            // Round the pole at one height (a corner pole serves the two crosswalks at right angles); one level
            // up only for a head facing nearly the same way as one already there.
            const levels = onPole.get(pole) ?? []
            onPole.set(pole, levels)
            let level = levels.findIndex(yaws => yaws.every(other => apart(other, yaw) >= PED_SHARE_ANGLE))
            if (level < 0) { level = levels.length; levels.push([]) }
            levels[level].push(yaw)
            mount = {x: pole.placement.x, y: pole.placement.y, z: pole.placement.z, yaw}
            headY = PED_HEAD_Y + level * PED_STACK
            back = PED_POLE_BACK - .06
            box(mount, 0, headY, (POLE_RADIUS + PED_POLE_BACK) / 2, .1, .1, PED_POLE_BACK - POLE_RADIUS + .02, POLE_HEX)
            pedOnPole++
          } else {
            // Pavement height: the junction's pole base (the street lookup gives kinds, not heights).
            mount = {x, y: head.placement.y, z, yaw}
            back = .05
            box(mount, 0, (PED_HEAD_Y + .4) / 2, 0, .1, PED_HEAD_Y + .4, .1, POLE_HEX)
            pedPosts.add({x, y: mount.y, z, yaw, halfWidth: .07, halfLength: .07, height: PED_HEAD_Y + .4})
            pedOnPost++
          }
          box(mount, 0, headY, back + .06 + PED_HOUSING.depth / 2, PED_HOUSING.width, PED_HOUSING.height, PED_HOUSING.depth, HOUSING_HEX)
          next.push({key: `${head.approach.group}:ped${programmeHead.crosswalk}${end}`, type: 'ped', node: head.approach.node, group: head.approach.group, index,
            ...local(mount, 0, headY, back + .06 + PED_HOUSING.depth + .006), yaw, glyph: glyphCount, glyphs: 2})
          glyphCount += 2
        }
      }
    }
    extras = next
    // Boxes: one instance per housing, post, hanger and arm extension.
    ensureCapacity(boxes, boxList.length, false)
    boxList.forEach((part, i) => {
      turn.setFromAxisAngle(up, part.yaw)
      matrix.compose(at.set(part.x, part.y, part.z), turn, scale.set(part.w, part.h, part.d))
      boxes.setMatrixAt(i, matrix)
      boxes.setColorAt(i, tint.setHex(part.hex))
    })
    boxes.count = boxList.length
    boxes.instanceMatrix.needsUpdate = true
    if (boxes.instanceColor) boxes.instanceColor.needsUpdate = true
    // Glyph quads: lens positions inside each housing, top to bottom (digits left to right).
    ensureCapacity(glyphs, glyphCount, true)
    for (const extra of next) {
      turn.setFromAxisAngle(up, extra.yaw)
      const cos = Math.cos(extra.yaw), sin = Math.sin(extra.yaw)
      for (let lens = 0; lens < extra.glyphs; lens++) {
        let dx = 0, dy = 0, width = ARROW_LENS, height = ARROW_LENS
        if (extra.type === 'countdown') { dx = (lens === 0 ? -1 : 1) * DIGIT.width * .58; width = DIGIT.width; height = DIGIT.height }
        else if (extra.type === 'ped') { dy = (lens === 0 ? 1 : -1) * PED_HOUSING.height / 4.2; width = height = PED_LENS }
        else dy = (1 - lens) * LENS_GAP
        matrix.compose(at.set(extra.x + dx * cos, extra.y + dy, extra.z - dx * sin), turn, scale.set(width, height, 1))
        glyphs.setMatrixAt(extra.glyph + lens, matrix)
      }
    }
    scale.set(1, 1, 1)
    glyphShown = new Int16Array(glyphCount).fill(-1)
    glyphs.count = glyphCount
    glyphs.instanceMatrix.needsUpdate = true
    const sphere = new THREE.Sphere()
    if (next.length) {
      sphere.setFromPoints(next.map(extra => new THREE.Vector3(extra.x, extra.y, extra.z)))
      sphere.radius += 6
    }
    for (const mesh of [boxes, glyphs]) {
      mesh.boundingSphere = sphere.clone()
      mesh.frustumCulled = next.length > 0
      mesh.visible = next.length > 0
    }
    paintGlyphs()
  }

  /** Grows an instanced mesh's buffers (matrix, colour, and the atlas cell of glyph quads). */
  function ensureCapacity(mesh: THREE.InstancedMesh, needed: number, cell: boolean) {
    if (mesh.instanceMatrix.count >= needed && mesh.instanceColor) return
    const capacity = Math.max(16, Math.ceil(needed * 1.25))
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16)
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
    if (cell) {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1)
      attribute.setUsage(THREE.DynamicDrawUsage)
      mesh.geometry.setAttribute('aCell', attribute)
    }
  }

  /** Writes cell and colour of one glyph quad if they changed. `color` 0–2 = lit red/yellow/green, 3–5 = off. */
  function setGlyph(index: number, cell: number, color: number) {
    const code = cell * 8 + color
    if (glyphShown[index] === code) return false
    glyphShown[index] = code
    ;(glyphs.geometry.getAttribute('aCell') as THREE.InstancedBufferAttribute).setX(index, cell)
    glyphs.setColorAt(index, glyphTint[color])
    return true
  }

  /** Lens faces of every extra head at this instant, on world time (every player sees the same blink). */
  function paintGlyphs() {
    const now = citySignalClock.now
    let changed = false
    for (const extra of extras) {
      const state = stateAt(extra.node)?.heads[extra.index]
      const lensName = lensOf(state?.color, now)
      if (extra.type === 'ped') {
        // Red standing figure above, green walking figure below (two frames, a step every half second).
        const walking = lensName === 'green'
        const frame = Math.floor(now * 2) % 2 === 0 ? GLYPH.walkA : GLYPH.walkB
        changed = setGlyph(extra.glyph, GLYPH.stand, lensName === 'red' ? 0 : 3) || changed
        changed = setGlyph(extra.glyph + 1, walking ? frame : GLYPH.walkA, walking ? 2 : 5) || changed
      }
      else if (extra.type === 'countdown') {
        // Seconds until the round head changes colour; green counts through its closing flash. Dark in night flash.
        const color = state?.color
        const lit = color === 'red' ? 0 : color === 'yellow' ? 1 : color === 'green' || color === 'greenFlash' ? 2 : -1
        const seconds = state ? Math.min(99, Math.ceil(state.remaining + (color === 'green' ? SIGNAL_TIMING.greenFlash : 0))) : 0
        if (lit < 0 || !(seconds > 0)) {
          changed = setGlyph(extra.glyph, 8, 3) || changed
          changed = setGlyph(extra.glyph + 1, 8, 3) || changed
          continue
        }
        // A single-digit count leaves the tens place as the dim segments of an unlit "8", like a real LED board.
        changed = setGlyph(extra.glyph, seconds >= 10 ? Math.floor(seconds / 10) : 8, seconds >= 10 ? lit : lit + 3) || changed
        changed = setGlyph(extra.glyph + 1, seconds % 10, lit) || changed
      }
      else {
        const cell = GLYPH[extra.type]
        for (let lens = 0; lens < 3; lens++) changed = setGlyph(extra.glyph + lens, cell, LENS_ORDER[lens] === lensName ? lens : lens + 3) || changed
      }
    }
    if (changed) {
      glyphs.geometry.getAttribute('aCell').needsUpdate = true
      if (glyphs.instanceColor) glyphs.instanceColor.needsUpdate = true
    }
  }

  function allocate(capacity: number) {
    for (const [mesh, vertices, shaded] of [[structure, capacity * structureVertices, true], [lens, capacity * LENS_VERTICES, false]] as const) {
      mesh.geometry.dispose()
      const geometry = mesh.geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3))
      if (shaded) geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3))
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3))
      geometry.setDrawRange(0, 0)
      geometry.boundingSphere = new THREE.Sphere()
    }
    lensColor = lens.geometry.getAttribute('color') as THREE.BufferAttribute
    lensColor.setUsage(THREE.DynamicDrawUsage)
    shown = new Uint8Array(capacity).fill(255)
    heads = []
    structureUsed = 0
    poles.clear()
    revision++
  }

  function write(mesh: THREE.Mesh, source: Template, at: number, placement: HeadPlacement, withColor: boolean) {
    const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute
    const normal = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined
    const cos = Math.cos(placement.yaw), sin = Math.sin(placement.yaw), slide = placement.arm - 1
    const out = position.array, outNormal = normal?.array
    for (let index = 0; index < source.count; index++) {
      const from = index * 3, to = (at + index) * 3
      const x = source.position[from] - source.onArm[index] * slide, z = source.position[from + 2]
      out[to] = placement.x + x * cos + z * sin
      out[to + 1] = placement.y + source.position[from + 1]
      out[to + 2] = placement.z - x * sin + z * cos
      if (!outNormal) continue
      const nx = source.normal[from], nz = source.normal[from + 2]
      outNormal[to] = nx * cos + nz * sin
      outNormal[to + 1] = source.normal[from + 1]
      outNormal[to + 2] = -nx * sin + nz * cos
    }
    position.addUpdateRange(at * 3, source.count * 3); position.needsUpdate = true
    if (normal) { normal.addUpdateRange(at * 3, source.count * 3); normal.needsUpdate = true }
    if (withColor) {
      const color = mesh.geometry.getAttribute('color') as THREE.BufferAttribute
      ;(color.array as Float32Array).set(source.color, at * 3)
      color.addUpdateRange(at * 3, source.count * 3); color.needsUpdate = true
    }
  }

  function add(approach: SignalApproach, placement: HeadPlacement) {
    const slot = heads.length
    write(structure, templates.arm, structureUsed, placement, true)
    structureUsed += templates.arm.count
    write(lens, templates.armLens, slot * LENS_VERTICES, placement, false)
    heads.push({approach, placement, slot, round: headIndex(approach, 'round'), left: headIndex(approach, 'left')})
    revision++
    placeExtras()
    poles.add({x: placement.x, y: placement.y, z: placement.z, yaw: placement.yaw, halfWidth: .11, halfLength: .11, height: ARM_POLE_HEIGHT})
    structure.geometry.setDrawRange(0, structureUsed)
    lens.geometry.setDrawRange(0, heads.length * LENS_VERTICES)
    // One sphere around every pole, so the pair of meshes is culled when the town's lights are behind the camera.
    let x = 0, y = 0, z = 0
    for (const head of heads) { x += head.placement.x; y += head.placement.y; z += head.placement.z }
    const sphere = structure.geometry.boundingSphere!
    sphere.center.set(x / heads.length, y / heads.length, z / heads.length)
    sphere.radius = 0
    for (const head of heads) sphere.radius = Math.max(sphere.radius, Math.hypot(head.placement.x - sphere.center.x, head.placement.y - sphere.center.y, head.placement.z - sphere.center.z) + 12)
    lens.geometry.boundingSphere!.copy(sphere)
  }

  function paint(head: Head, state: number) {
    shown[head.slot] = state
    const array = lensColor!.array as Float32Array
    for (let which = 0; which < LENS_ORDER.length; which++) {
      const color = which === state ? lit[which] : off[which]
      const start = (head.slot * LENS_VERTICES + which * LENS_SEGMENTS * 3) * 3
      for (let at = start; at < start + LENS_SEGMENTS * 9; at += 3) { array[at] = color.r; array[at + 1] = color.g; array[at + 2] = color.b }
    }
    // Ranges pile up while the lights are off screen (nothing is uploaded then); past one per head, send the lot.
    if (lensColor!.updateRanges.length >= heads.length) lensColor!.clearUpdateRanges()
    else lensColor!.addUpdateRange(head.slot * LENS_VERTICES * 3, LENS_VERTICES * 3)
    lensColor!.needsUpdate = true
  }

  const stateOf = (head: Head) => {
    if (head.round < 0) {
      const color = citySignals.color(head.approach.node, head.approach.lane, citySignalClock.now)
      return color ? LENS_ORDER.indexOf(color) : DARK
    }
    const lensName = lensOf(stateAt(head.approach.node)?.heads[head.round]?.color, citySignalClock.now)
    return lensName === 'dark' ? DARK : LENS_ORDER.indexOf(lensName as (typeof LENS_ORDER)[number])
  }

  return {
    group,
    /** Call when a road cell becomes the active one. Heads already placed for approaches still present stay put. */
    setApproaches(next: SignalApproach[]) {
      approaches = next
      allocate(next.length)
      placeExtras()
      pending = []
      for (const approach of next) {
        const known = resolved.get(approach.key)
        if (!known) {
          let progress = scans.get(approach.key)
          if (!progress) scans.set(approach.key, progress = {back: 0})
          pending.push({approach, progress, retryAt: 0})
        }
        else if (known !== 'none') add(approach, known)
      }
      cursor = 0
    },
    /** Every frame while street traffic is shown. `focus` is the player (or camera) position. */
    update(dt: number, focus: {x: number, z: number}) {
      elapsed += dt
      placeTimer -= dt
      if (placeTimer <= 0 && pending.length) {
        placeTimer = PLACE_INTERVAL
        // One short piece of one kerb scan per interval: round-robin over approaches whose tiles can
        // have streamed in, staying with an approach until its scan is through.
        for (let tries = pending.length; tries > 0; tries--) {
          const index = cursor % pending.length, {approach, progress, retryAt} = pending[index]
          cursor = index + 1
          if (retryAt > elapsed || (approach.endX - focus.x) ** 2 + (approach.endZ - focus.z) ** 2 > PLACE_RADIUS ** 2) continue
          const result = placeSignalHead(approach, surfaceAt, progress)
          if (result === 'more') cursor = index
          else if (result === 'pending') pending[index].retryAt = elapsed + PLACE_RETRY
          else {
            resolved.set(approach.key, result)
            scans.delete(approach.key)
            pending.splice(index, 1)
            cursor = index
            if (result !== 'none') add(approach, result)
          }
          break
        }
      }
      frameStamp++
      for (let index = 0; index < heads.length; index++) {
        const state = stateOf(heads[index])
        if (state !== shown[index]) paint(heads[index], state)
      }
      paintGlyphs()
      const visible = heads.length > 0
      if (group.visible !== visible) group.visible = visible
    },
    /** Poles near a point, for contact resolution. Hidden poles do not block anything. */
    near(x: number, z: number, visit: (solid: Solid) => void) {
      if (!group.visible) return
      poles.near(x, z, visit)
      pedPosts.near(x, z, visit)
    },
    /** Every approach that has a pole standing, with where it stands. Read-only. */
    placed(visit: (approach: SignalApproach, placement: HeadPlacement) => void) {
      for (const head of heads) visit(head.approach, head.placement)
    },
    /**
     * Every head standing in town — round heads on the poles, left arrows, pedestrian lights — with its
     * type, lens position, facing, colour and seconds left (IDOK-1161 data interface). Allocates; not for every frame.
     */
    list(): SignalHeadInfo[] {
      frameStamp++
      const out: SignalHeadInfo[] = []
      for (const head of heads) {
        const {placement} = head
        const localX = -placement.arm
        const cos = Math.cos(placement.yaw), sin = Math.sin(placement.yaw)
        const state = head.round >= 0 ? stateAt(head.approach.node)?.heads[head.round] : undefined
        out.push({key: `${head.approach.key}:round`, type: 'round', node: head.approach.node, group: head.approach.group,
          x: placement.x + localX * cos, y: placement.y + ARM_HEAD_Y, z: placement.z - localX * sin, yaw: placement.yaw,
          color: state?.color ?? citySignals.color(head.approach.node, head.approach.lane, citySignalClock.now) ?? 'off', remaining: state?.remaining ?? 0})
      }
      for (const extra of extras) {
        if (extra.type === 'countdown') continue
        const state = stateAt(extra.node)?.heads[extra.index]
        out.push({key: extra.key, type: extra.type, node: extra.node, group: extra.group, x: extra.x, y: extra.y, z: extra.z, yaw: extra.yaw,
          color: state?.color ?? 'off', remaining: state?.remaining ?? 0})
      }
      return out
    },
    /** Goes up each time a pole is added or the poles are cleared; unchanged = `placed` would visit the same. */
    get revision() {
      return revision
    },
    /** Street traffic is switched off: no lights either. The next `update` shows them again. */
    hide() {
      if (group.visible) group.visible = false
    },
    probe(): SignalHeadProbe {
      frameStamp++
      return {
        total: approaches.length, pending: pending.length,
        none: approaches.reduce((count, approach) => count + (resolved.get(approach.key) === 'none' ? 1 : 0), 0),
        unplaced: approaches.filter(approach => resolved.get(approach.key) === 'none' || !resolved.has(approach.key))
          .map(approach => ({key: approach.key, x: approach.endX, z: approach.endZ, state: resolved.has(approach.key) ? 'none' as const : 'pending' as const})),
        visible: group.visible, drawCalls: group.visible && group.parent === scene ? group.children.filter(child => child.visible).length : 0,
        placeholders: extras.length, pedOnPole, pedOnPost,
        extras: extras.map(extra => {
          const cells = (glyphs.geometry.getAttribute('aCell') as THREE.InstancedBufferAttribute).array as Float32Array
          return {key: extra.key, type: extra.type, glyphs: Array.from({length: extra.glyphs}, (_, lens) =>
            ({cell: cells[extra.glyph + lens], lit: glyphShown[extra.glyph + lens] % 8 < 3}))}
        }),
        heads: heads.map(head => {
          // Which lens is bright in the buffer the GPU draws from — not the bookkeeping in `shown`.
          const array = lensColor!.array as Float32Array
          const bright = LENS_ORDER.filter((_, which) => {
            const at = (head.slot * LENS_VERTICES + which * LENS_SEGMENTS * 3) * 3
            return Math.abs(array[at] - lit[which].r) + Math.abs(array[at + 1] - lit[which].g) + Math.abs(array[at + 2] - lit[which].b) < 1e-4
          })
          return {
            key: head.approach.key, node: head.approach.node, group: head.approach.group, lane: head.approach.lane, ...head.placement,
            shown: bright.length === 1 ? bright[0] : bright.length ? bright.join('+') : 'dark',
            // Round heads of a baked programme: the lens it should show now (flashing green blinks dark on world time).
            truth: head.round >= 0 ? lensOf(stateAt(head.approach.node)?.heads[head.round]?.color, citySignalClock.now) : citySignals.color(head.approach.node, head.approach.lane, citySignalClock.now),
          }
        }),
      }
    },
  }
}
