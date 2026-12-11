// IDOK-1212 — 3D Osmanthus ("桂林 + 桂花") bus-stop installation geometry, atlas, and batched renderer.
//
// Renders across all active bus stops in <= 4 draw calls attached as children of `'G2 bus stops'`:
// 1. `G2 osmanthus leaves`     (InstancedMesh — curved 3-blade leaf tufts + trailing corner vines)
// 2. `G2 osmanthus florets`    (InstancedMesh — 3D sculpted 4-bud golden/cream cluster bunches)
// 3. `G2 osmanthus blossoms`   (InstancedMesh — 112-tri 4-petal hero 丹桂 blossoms: 3 eave + 3 wall + pole)
// 4. `G2 osmanthus craft`      (Merged dynamic Mesh — openwork roof marquee, extruded `桂林`, sky-blue lightbox, optional standee, pole header)
import * as THREE from 'three'
import {mainDetail} from '../look/mirror-layer'
import {
  BACK_COLUMN,
  MAX_SHOWN,
  PANEL_THICK,
  ROOF_OVERHANG,
  ROOF_PITCH,
  ROOF_THICK,
  SHELTER_EAVE,
  SHELTER_LIGHTBOX_H,
  SHELTER_LIGHTBOX_Y0,
  SIGN_BOTTOM,
  SIGN_HEIGHT,
  SIGN_INNER,
  SIGN_WIDTH,
  shelterDimsOf,
  stopSolids,
  type BusStop,
} from './bus-stop-layout'
import {evaluateOsmanthusStop, type OsmanthusConfig} from './bus-stop-osmanthus'
import {
  UV_LIGHTBOX,
  UV_MARQUEE,
  UV_POLE_BANNER,
  UV_SOLID,
  UV_STANDEE,
  createOsmanthusAtlasTexture,
} from './bus-stop-osmanthus-atlas'
import {
  type StaticGlyphMesh,
  buildFloretClusterGeometry,
  buildGuilinCalligraphyTemplate,
  buildHeroBlossomGeometry,
  buildLeafTuftGeometry,
  patchCraftOsmanthusMaterial,
  patchInstancedOsmanthusMaterial,
} from './bus-stop-osmanthus-geom'
import {GUILIN_GLYPHS, glyphShadowFactor} from './bus-stop-osmanthus-glyphs'

const COMPACT_ROOF_OVERHANG = 0.16

const MAX_SLOTS = MAX_SHOWN
const LEAVES_PER_SLOT = 220
const FLORETS_PER_SLOT = 520
const BLOSSOMS_PER_SLOT = 7

// Desaturated linear palette tuned for look/config saturation boost (x1.22 day, x1.45 exposure night)
const LEAF_HEX = [0x26441d, 0x335526, 0x466832]
const GOLD_HEX = [0xe8c43a, 0xdfb228, 0xcf961a, 0xf0d258]
const CREAM_HEX = [0xf2e9c2, 0xecdfb0]
const BLOSSOM_TINTS = [0xffffff, 0xfff3dc, 0xffebd0]

const COL_MARQUEE_STEEL = 0xe8edf0
const COL_MARQUEE_JOINT = 0xc2c9cf
const COL_STANDEE_BASE = 0xdca514
const COL_STANDEE_BASE_SIDE = 0xb8860c
const COL_LB_TRIM = 0xc4cbd1

const mix32 = (x: number) => {
  let h = (x | 0) ^ 0x9e3779b9
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}
const unitRand = (seed: number) => mix32(seed) / 4294967296
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const smooth01 = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

// ——— Craft triangle writer (per-slot write into shared dynamic buffers) ———

class CraftSlotWriter {
  pos: Float32Array
  nrm: Float32Array
  col: Float32Array
  uv: Float32Array
  wash: Float32Array
  glow: Float32Array
  v = 0
  private vMax = 0
  private stop!: BusStop
  private tint = new THREE.Color()
  private a = new THREE.Vector3()
  private b = new THREE.Vector3()
  private c = new THREE.Vector3()

  constructor(
    pos: Float32Array,
    nrm: Float32Array,
    col: Float32Array,
    uv: Float32Array,
    wash: Float32Array,
    glow: Float32Array,
  ) {
    this.pos = pos
    this.nrm = nrm
    this.col = col
    this.uv = uv
    this.wash = wash
    this.glow = glow
  }

  begin(stop: BusStop, startVert: number, stride: number) {
    this.stop = stop
    this.v = startVert
    this.vMax = startVert + stride
  }

  finish() {
    if (this.v < this.vMax) this.pos.fill(0, this.v * 3, this.vMax * 3)
  }

  private writeVert(
    ax: number,
    ay: number,
    az: number,
    nx: number,
    ny: number,
    nz: number,
    r: number,
    g: number,
    b: number,
    u: number,
    vv: number,
    w: number,
    gl: number,
  ) {
    if (this.v >= this.vMax) return
    const {x, z, tx, tz, nx: snx, nz: snz} = this.stop
    const o = this.v * 3,
      uo = this.v * 2
    this.pos[o] = x + ax * tx + az * snx
    this.pos[o + 1] = ay
    this.pos[o + 2] = z + ax * tz + az * snz
    this.nrm[o] = nx * tx + nz * snx
    this.nrm[o + 1] = ny
    this.nrm[o + 2] = nx * tz + nz * snz
    this.col[o] = r
    this.col[o + 1] = g
    this.col[o + 2] = b
    this.uv[uo] = u
    this.uv[uo + 1] = vv
    this.wash[this.v] = w
    this.glow[this.v] = gl
    this.v++
  }

  quad(
    p: readonly [number, number, number][],
    hex: number,
    uvRect: readonly [number, number, number, number],
    w = 0,
    gl = 0,
    explicitNormal?: readonly [number, number, number],
  ) {
    this.tint.setHex(hex)
    let nx: number, ny: number, nz: number
    if (explicitNormal) {
      ;[nx, ny, nz] = explicitNormal
    } else {
      this.a.set(p[0][0], p[0][1], p[0][2])
      this.b.set(p[1][0], p[1][1], p[1][2]).sub(this.a)
      this.c.set(p[2][0], p[2][1], p[2][2]).sub(this.a)
      this.b.cross(this.c).normalize()
      nx = this.b.x
      ny = this.b.y
      nz = this.b.z
    }
    const [u0, v0, u1, v1] = uvRect
    const uvCorners = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ] as const
    const triOrder = [0, 1, 2, 0, 2, 3]
    for (const k of triOrder) {
      this.writeVert(
        p[k][0],
        p[k][1],
        p[k][2],
        nx,
        ny,
        nz,
        this.tint.r,
        this.tint.g,
        this.tint.b,
        uvCorners[k][0],
        uvCorners[k][1],
        w,
        gl,
      )
    }
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, hex: number, w = 0, gl = 0) {
    const c: [number, number, number][] = [
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y0, z1],
      [x0, y0, z1],
      [x0, y1, z0],
      [x1, y1, z0],
      [x1, y1, z1],
      [x0, y1, z1],
    ]
    const uvPt: readonly [number, number, number, number] = [UV_SOLID[0], UV_SOLID[1], UV_SOLID[0], UV_SOLID[1]]
    this.quad([c[4], c[7], c[6], c[5]], hex, uvPt, w, gl, [0, 1, 0])
    this.quad([c[0], c[1], c[2], c[3]], hex, uvPt, w, gl, [0, -1, 0])
    this.quad([c[3], c[2], c[6], c[7]], hex, uvPt, w, gl, [0, 0, 1])
    this.quad([c[1], c[0], c[4], c[5]], hex, uvPt, w, gl, [0, 0, -1])
    this.quad([c[2], c[1], c[5], c[6]], hex, uvPt, w, gl, [1, 0, 0])
    this.quad([c[0], c[3], c[7], c[4]], hex, uvPt, w, gl, [-1, 0, 0])
  }

  extrusion(tpl: StaticGlyphMesh, cx: number, cy: number, cz: number, charH: number, wMul = 1) {
    const p = tpl.positions,
      n = tpl.normals,
      c = tpl.colors,
      w = tpl.wash
    const su = UV_SOLID[0],
      sv = UV_SOLID[1]
    for (let i = 0; i < tpl.count; i++) {
      const o = i * 3
      this.writeVert(
        cx + p[o] * charH,
        cy + p[o + 1] * charH,
        cz + p[o + 2],
        n[o],
        n[o + 1],
        n[o + 2],
        c[o],
        c[o + 1],
        c[o + 2],
        su,
        sv,
        w[i] * wMul,
        0,
      )
    }
  }
}

// ——— Per-slot instance buffers (compact fixed-stride slices per slot) ———

class InstancedLayer {
  readonly mesh: THREE.InstancedMesh
  private readonly perSlot: number
  private readonly countPerSlot: Int32Array
  private readonly shadeAttr: THREE.InstancedBufferAttribute
  private readonly washAttr: THREE.InstancedBufferAttribute
  private readonly shadeArr: Float32Array
  private readonly washArr: Float32Array
  private readonly mat = new THREE.Matrix4()
  private readonly pos = new THREE.Vector3()
  private readonly quat = new THREE.Quaternion()
  private readonly scl = new THREE.Vector3()
  private readonly euler = new THREE.Euler()
  private readonly col = new THREE.Color()
  private stop!: BusStop
  private writeBase = 0
  private written = 0
  private activeSlot = 0
  private activeTotal = 0
  private verifyShown = true

  constructor(
    parent: THREE.Object3D,
    name: string,
    geo: THREE.BufferGeometry,
    perSlot: number,
    roughness: number,
    metalness: number,
    cacheKey: string,
  ) {
    this.perSlot = perSlot
    const capacity = MAX_SLOTS * perSlot
    this.countPerSlot = new Int32Array(MAX_SLOTS)
    this.shadeArr = new Float32Array(capacity)
    this.washArr = new Float32Array(capacity)
    this.shadeAttr = new THREE.InstancedBufferAttribute(this.shadeArr, 1)
    this.washAttr = new THREE.InstancedBufferAttribute(this.washArr, 1)
    this.shadeAttr.setUsage(THREE.DynamicDrawUsage)
    this.washAttr.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aShade', this.shadeAttr)
    geo.setAttribute('aWash', this.washAttr)

    const material = new THREE.MeshStandardMaterial({vertexColors: true, roughness, metalness})
    patchInstancedOsmanthusMaterial(material, cacheKey)

    this.mesh = new THREE.InstancedMesh(geo, material, capacity)
    this.mesh.name = name
    this.mesh.count = capacity
    // Pre-allocate instanceColor once cleanly; setColorAt populates it and DynamicDrawUsage marks updates.
    this.mesh.setColorAt(0, this.col.setHex(0xffffff))
    if (this.mesh.instanceColor) this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.visible = false
    this.mesh.frustumCulled = false
    this.mesh.userData.noShadowCast = true
    this.mesh.raycast = () => {}
    parent.add(this.mesh)
    mainDetail(this.mesh)
    // Collapse all slots initially
    for (let s = 0; s < MAX_SLOTS; s++) this.clearSlot(s)
    this.syncCount()
  }

  beginSlot(slotIndex: number, stop: BusStop) {
    this.activeSlot = slotIndex
    this.stop = stop
    this.writeBase = slotIndex * this.perSlot
    this.written = 0
  }

  push(
    along: number,
    up: number,
    out: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number,
    hex: number,
    shade: number,
    wash: number,
  ) {
    if (this.written >= this.perSlot) return
    const idx = this.writeBase + this.written
    const {x, z, tx, tz, nx, nz} = this.stop
    this.pos.set(x + along * tx + out * nx, up, z + along * tz + out * nz)
    // Map local yaw of frame (front normal = +n) cleanly before applying instance local Euler tilt
    this.euler.set(rx, Math.atan2(nx, nz) + ry, rz, 'YXZ')
    this.quat.setFromEuler(this.euler)
    this.scl.set(sx, sy, sz)
    this.mat.compose(this.pos, this.quat, this.scl)
    this.mesh.setMatrixAt(idx, this.mat)
    this.mesh.setColorAt(idx, this.col.setHex(hex))
    this.shadeArr[idx] = shade
    this.washArr[idx] = wash
    this.written++
  }

  endSlot() {
    const prev = this.countPerSlot[this.activeSlot]
    this.activeTotal += this.written - prev
    this.countPerSlot[this.activeSlot] = this.written
    this.mat.makeScale(0, 0, 0)
    for (let i = this.written; i < this.perSlot; i++) this.mesh.setMatrixAt(this.writeBase + i, this.mat)
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    this.shadeAttr.needsUpdate = true
    this.washAttr.needsUpdate = true
    this.syncCount()
  }

  clearSlot(slotIndex: number) {
    const base = slotIndex * this.perSlot
    const prev = this.countPerSlot[slotIndex]
    if (prev > 0) this.activeTotal -= prev
    this.countPerSlot[slotIndex] = 0
    this.mat.makeScale(0, 0, 0)
    for (let i = 0; i < this.perSlot; i++) this.mesh.setMatrixAt(base + i, this.mat)
    this.mesh.instanceMatrix.needsUpdate = true
    this.syncCount()
  }

  private syncCount() {
    const active = this.verifyShown && this.activeTotal > 0
    this.mesh.visible = active
    this.mesh.count = active ? MAX_SLOTS * this.perSlot : 0
  }

  setVerifyShown(shown: boolean) {
    this.verifyShown = shown
    ;(this.mesh.material as THREE.Material).visible = shown
    this.syncCount()
  }
}

// ——— Organic flower-wall & eave layout builders ———

const WALL_LOBES: readonly [number, number, number][] = [
  [-0.88, 0.56, 0.24], // left mid floral puff spilling onto blue bay divider
  [-0.42, 0.92, 0.24], // upper-left lobe
  [0.12, 0.98, 0.24], // high center crest wave
  [0.88, 0.92, 0.26], // upper-right giant spill behind large blossom
  [0.98, 0.44, 0.22], // right border overhang tucked inside end column / windbreak
  [0.92, -0.34, 0.22], // lower-right soft drape
  [0.18, -0.88, 0.2], // bottom center ripple
  [-0.84, -0.78, 0.24], // lower-left corner cascading vine cluster
]

function fillShelterOsmanthus(
  stop: BusStop,
  slotIndex: number,
  poleY: number,
  shelterY: number,
  footFrontNearY: number,
  standeeAllowed: boolean,
  leaves: InstancedLayer,
  florets: InstancedLayer,
  blossoms: InstancedLayer,
  craft: CraftSlotWriter,
  glyphTpl: StaticGlyphMesh,
) {
  const dims = shelterDimsOf(stop)
  const roofOverhang = dims.compact ? COMPACT_ROOF_OVERHANG : ROOF_OVERHANG
  const roofFront = dims.front + roofOverhang
  const centre = stop.side * dims.offset
  const halfLen = dims.length / 2
  const backZ = dims.back + 0.07
  const panelFaceZ = backZ + PANEL_THICK / 2
  const span = halfLen - 0.1
  const px0 = centre - span + BACK_COLUMN / 2
  const px1 = centre + span - BACK_COLUMN / 2
  const panelW = px1 - px0

  // Real collision solids: bench seat + far-end windbreak panel drive every clearance guard below.
  const solids = stopSolids(stop, true)
  const benchSolid = solids.find(s => s.part === 'bench')
  const endSolid = solids.find(s => s.part === 'end')
  // side=+1 puts the end windbreak on the right (wallX1 side); side=-1 puts it on the left (lightbox side).
  const endOnLeft = !!endSolid && endSolid.along < centre
  const leftLimit = endOnLeft && endSolid ? endSolid.along + endSolid.halfAlong + 0.03 : -Infinity
  const benchX0 = benchSolid ? benchSolid.along - benchSolid.halfAlong - 0.06 : -Infinity
  const benchX1 = benchSolid ? benchSolid.along + benchSolid.halfAlong + 0.06 : Infinity
  const benchClearY = shelterY + (benchSolid ? benchSolid.height : 0.44) + 0.07

  // 1. Openwork roof marquee frame + sky-through white cutout letters
  const mqW = Math.min(2.68, dims.length * 0.65)
  const mqX0 = centre - mqW / 2,
    mqX1 = centre + mqW / 2
  const mqZ = roofFront - 0.13
  const roofUndersideAt = (z: number) => SHELTER_EAVE + (roofFront - z) * Math.tan(ROOF_PITCH)
  const mqRoofTopY = shelterY + roofUndersideAt(mqZ) + ROOF_THICK
  const mqBaseY = mqRoofTopY + 0.135
  const mqTopY = mqBaseY + 0.48
  const rTube = 0.016
  // Outer rectangular brushed-white metal grid (zero backing panel) + 2 slim vertical mounting posts onto roof
  craft.box(mqX0, mqX1, mqBaseY, mqBaseY + rTube * 2, mqZ - rTube, mqZ + rTube, COL_MARQUEE_STEEL, 0.15, 0)
  craft.box(mqX0, mqX1, mqTopY - rTube * 2, mqTopY, mqZ - rTube, mqZ + rTube, COL_MARQUEE_STEEL, 0.15, 0)
  craft.box(mqX0, mqX0 + rTube * 2, mqBaseY, mqTopY, mqZ - rTube, mqZ + rTube, COL_MARQUEE_STEEL, 0.15, 0)
  craft.box(mqX1 - rTube * 2, mqX1, mqBaseY, mqTopY, mqZ - rTube, mqZ + rTube, COL_MARQUEE_STEEL, 0.15, 0)
  // Vertical interior grid mullions + mid horizontal anchor bars + mounting standoffs/braces into roof
  for (const frac of [0.22, 0.5, 0.78]) {
    const mx = mqX0 + mqW * frac
    craft.box(
      mx - 0.008,
      mx + 0.008,
      mqBaseY + rTube * 2,
      mqTopY - rTube * 2,
      mqZ - 0.008,
      mqZ + 0.008,
      COL_MARQUEE_JOINT,
    )
  }
  for (const frac of [0.34, 0.68]) {
    const my = mqBaseY + (mqTopY - mqBaseY) * frac
    craft.box(mqX0 + rTube * 2, mqX1 - rTube * 2, my - 0.007, my + 0.007, mqZ - 0.007, mqZ + 0.007, COL_MARQUEE_JOINT)
  }
  for (const bx of [mqX0 + 0.32, mqX1 - 0.32]) {
    craft.box(bx - 0.014, bx + 0.014, mqRoofTopY - 0.01, mqBaseY + 0.01, mqZ - 0.014, mqZ + 0.014, COL_MARQUEE_STEEL)
    craft.box(bx - 0.011, bx + 0.011, mqRoofTopY - 0.01, mqBaseY + 0.28, mqZ - 0.22, mqZ - rTube, COL_MARQUEE_JOINT)
  }
  const mqLetW = Math.min(2.34, mqW * 0.88)
  const mqLX0 = centre - mqLetW / 2,
    mqLX1 = centre + mqLetW / 2
  const mqLY0 = mqBaseY + 0.035,
    mqLY1 = mqTopY - 0.03
  craft.quad(
    [
      [mqLX0, mqLY0, mqZ + 0.022],
      [mqLX1, mqLY0, mqZ + 0.022],
      [mqLX1, mqLY1, mqZ + 0.022],
      [mqLX0, mqLY1, mqZ + 0.022],
    ],
    0xffffff,
    UV_MARQUEE,
    0.25,
    0.34,
    [0, 0, 1],
  )
  craft.quad(
    [
      [mqLX1, mqLY0, mqZ - 0.022],
      [mqLX0, mqLY0, mqZ - 0.022],
      [mqLX0, mqLY1, mqZ - 0.022],
      [mqLX1, mqLY1, mqZ - 0.022],
    ],
    0xffffff,
    UV_MARQUEE,
    0.25,
    0.34,
    [0, 0, -1],
  )

  // 2. Left sky-blue "HELLO GUILIN / 你好桂林" lightbox bay (full left bay in real 2.8cm metal cabinet -> zero Z-fight!)
  const lbW = Math.min(1.42, panelW * 0.34)
  // Keep the metal trim (extends 0.015 left of lbX0) clear of the end windbreak when it sits on the left.
  const lbX0 = Math.max(px0 + 0.012, leftLimit + 0.015),
    lbX1 = lbX0 + lbW
  const lbY0 = shelterY + SHELTER_LIGHTBOX_Y0,
    lbY1 = lbY0 + SHELTER_LIGHTBOX_H
  const lbZ0 = panelFaceZ + 0.002,
    lbZ = panelFaceZ + 0.03
  craft.box(lbX0 - 0.015, lbX1 + 0.015, lbY0 - 0.02, lbY1 + 0.02, lbZ0, lbZ - 0.002, COL_LB_TRIM)
  craft.quad(
    [
      [lbX0, lbY0, lbZ],
      [lbX1, lbY0, lbZ],
      [lbX1, lbY1, lbZ],
      [lbX0, lbY1, lbZ],
    ],
    0xffffff,
    UV_LIGHTBOX,
    0.05,
    0.52,
    [0, 0, 1],
  )

  // 3. Center-right giant organic floating flower wall + extruded `桂林` calligraphy
  const wallX0 = lbX1 + 0.03
  const wallX1 = px1 - 0.02
  const wallW = wallX1 - wallX0
  const wallCX = (wallX0 + wallX1) / 2
  // Strict horizontal right edge: >=3cm inside the end windbreak (side=+1) and cleanly inside the right column frame (side=-1).
  const rightLimit =
    endSolid && endSolid.along > wallCX
      ? Math.min(px1 - 0.015, endSolid.along - endSolid.halfAlong - 0.03)
      : px1 - 0.015
  const wallY0 = shelterY + 0.46
  const wallY1 = shelterY + 2.18
  const wallH = wallY1 - wallY0
  const wallCY = (wallY0 + wallY1) / 2
  // Deep inset dark shadow core (deep inside flower dome; blends with night tempered glass without sharp corners)
  craft.box(
    wallX0 + 0.26,
    wallX1 - 0.24,
    wallY0 + 0.24,
    wallY1 - 0.22,
    panelFaceZ + 0.005,
    panelFaceZ + 0.024,
    0x1b2421,
    0,
    0,
  )
  craft.box(
    centre - halfLen + 0.08,
    centre + halfLen - 0.08,
    shelterY + SHELTER_EAVE - 0.06,
    shelterY + SHELTER_EAVE + 0.12,
    roofFront + 0.032,
    roofFront + 0.046,
    0x21361a,
    0.15,
    0,
  )

  const charH = Math.min(1.12, (wallW - 0.16) / (glyphTpl.unitWidth + 0.02))
  const textX = wallCX
  const textY = wallCY - 0.02
  const wallMaxProtrude = 0.175
  // Anchor rear of bold 3D letters cleanly inside flower dome with crisp forward relief
  craft.extrusion(glyphTpl, textX, textY, panelFaceZ + wallMaxProtrude - 0.008, charH, 1)

  // 4. Optional foreground die-cut mascot standee + bright yellow base (wide bays only)
  if (standeeAllowed) {
    const stX = centre - halfLen + 0.38
    const stZ = dims.front + 0.08
    const stBaseY = (Number.isFinite(footFrontNearY) ? footFrontNearY : poleY) - 0.02
    const plinthTopY = stBaseY + 0.065
    craft.box(stX - 0.21, stX + 0.21, stBaseY, plinthTopY, stZ - 0.13, stZ + 0.13, COL_STANDEE_BASE)
    craft.box(stX - 0.23, stX + 0.23, stBaseY, stBaseY + 0.032, stZ - 0.145, stZ + 0.145, COL_STANDEE_BASE_SIDE)
    const stW = 0.58,
      stH = 0.84
    const sY0 = plinthTopY - 0.01,
      sY1 = sY0 + stH
    craft.quad(
      [
        [stX - stW / 2, sY0, stZ + 0.009],
        [stX + stW / 2, sY0, stZ + 0.009],
        [stX + stW / 2, sY1, stZ + 0.009],
        [stX - stW / 2, sY1, stZ + 0.009],
      ],
      0xffffff,
      UV_STANDEE,
      0.12,
      0,
      [0, 0, 1],
    )
    craft.quad(
      [
        [stX + stW / 2, sY0, stZ - 0.009],
        [stX - stW / 2, sY0, stZ - 0.009],
        [stX - stW / 2, sY1, stZ - 0.009],
        [stX + stW / 2, sY1, stZ - 0.009],
      ],
      0xffffff,
      UV_STANDEE,
      0.12,
      0,
      [0, 0, -1],
    )
    // Slim white core backing spine behind mascot chest so angled silhouettes stay crisp & volumetric
    craft.box(stX - 0.14, stX + 0.14, sY0 + 0.06, sY0 + 0.68, stZ - 0.008, stZ + 0.008, 0xf2f3f5)
  }

  // 5. Roof front eave full-length osmanthus garland (frothy wave staying strictly below roof marquee text + connected trailing vines)
  const seedBase = stop.id * 7919 + slotIndex * 31
  const eaveX0 = centre - halfLen - 0.06,
    eaveX1 = centre + halfLen + 0.06
  const eaveLen = eaveX1 - eaveX0
  const eaveYCenter = shelterY + SHELTER_EAVE + 0.035
  const fasciaOut = roofFront + 0.045
  const eaveCols = Math.max(24, Math.round(eaveLen * 7.6))

  for (let i = 0; i < eaveCols; i++) {
    const t = (i + 0.5) / eaveCols
    const h = seedBase + i * 17
    const lx = eaveX0 + t * eaveLen + (unitRand(h) - 0.5) * 0.09
    const crestWave =
      0.055 * Math.sin(t * Math.PI * 5.2) +
      0.04 * Math.cos(t * Math.PI * 9.7 + 0.9) +
      0.024 * Math.sin(t * Math.PI * 15.1)

    // 2 staggered vertical floret rows across eave fascia + puffy upper crests below marquee bottom bar
    for (let r = 0; r < 2; r++) {
      const rh = h + r * 53 + 11
      const rawY =
        eaveYCenter + (r === 0 ? -0.095 : 0.085) + crestWave * (r === 1 ? 1.15 : 0.7) + (unitRand(rh + 1) - 0.5) * 0.065
      const ly = Math.min(rawY, mqBaseY - 0.065)
      const lz = fasciaOut + 0.055 + (r === 1 ? 0.03 : 0.012) + (unitRand(rh + 2) - 0.5) * 0.04
      const patch = 0.5 + 0.35 * Math.sin(lx * 2.8 + r * 1.4) + 0.15 * Math.cos(lx * 6.3 - r * 2.1)
      const hex = patch > 0.74 ? CREAM_HEX[mix32(rh + 3) % CREAM_HEX.length] : GOLD_HEX[mix32(rh + 4) % GOLD_HEX.length]
      const sc = 0.92 + unitRand(rh + 5) * 0.62
      florets.push(
        lx,
        ly,
        lz,
        (unitRand(rh + 6) - 0.5) * 0.5,
        (unitRand(rh + 7) - 0.5) * 0.5,
        unitRand(rh + 8) * Math.PI * 2,
        sc,
        sc,
        sc,
        hex,
        0.88 + unitRand(rh + 9) * 0.12,
        r === 0 ? 0.85 : 0.35,
      )
    }

    // Irregular trailing bottom vine tendrils (drop floret anchored directly onto leaf tip so zero dots float)
    if (i % 2 === 0 || unitRand(h + 29) > 0.42) {
      const dropLen = unitRand(h + 30) > 0.62 ? 0.14 + unitRand(h + 32) * 0.08 : 0.06 + unitRand(h + 32) * 0.06
      const leafY = eaveYCenter - 0.12 - dropLen * 0.55
      leaves.push(
        lx + (unitRand(h + 31) - 0.5) * 0.06,
        leafY,
        fasciaOut + 0.025,
        -0.2 - unitRand(h + 33) * 0.28,
        (unitRand(h + 34) - 0.5) * 0.65,
        Math.PI + (unitRand(h + 35) - 0.5) * 0.6,
        1.15 + unitRand(h + 36) * 0.45,
        1.2 + unitRand(h + 37) * 0.45,
        1,
        LEAF_HEX[mix32(h + 38) % LEAF_HEX.length],
        0.74 + unitRand(h + 39) * 0.18,
        0.35,
      )
      if (dropLen > 0.13) {
        florets.push(
          lx + (unitRand(h + 40) - 0.5) * 0.03,
          leafY - 0.04,
          fasciaOut + 0.032,
          0.18,
          (unitRand(h + 42) - 0.5) * 0.4,
          unitRand(h + 43) * 6.28,
          0.74,
          0.74,
          0.74,
          mix32(h + 44) % 2 === 0 ? CREAM_HEX[0] : GOLD_HEX[0],
          0.86,
          0.65,
        )
      }
    }
  }

  // Exact 3 eave DanGui giant 4-petal blossoms (2 left hung below the marquee lettering + 1 largest right)
  const eaveHeroSpecs: readonly [number, number, number, number][] = [
    [0.1, -0.055, 0.38, -0.18],
    [0.195, -0.015, 0.4, 0.24],
    [0.87, 0.04, 0.5, -0.12],
  ]
  for (let b = 0; b < eaveHeroSpecs.length; b++) {
    const [uFrac, yOff, dia, rzTilt] = eaveHeroSpecs[b]
    blossoms.push(
      eaveX0 + uFrac * eaveLen,
      eaveYCenter + yOff,
      fasciaOut + 0.125,
      b === 0 ? 0.12 : -0.05,
      rzTilt * 0.6,
      rzTilt,
      dia,
      dia,
      dia,
      BLOSSOM_TINTS[b % BLOSSOM_TINTS.length],
      0.98,
      0.6,
    )
  }

  // 6. Giant Organic Floating Flower Wall (frothy irregular multi-lobe spill ±0.14..0.22 m on all 4 edges + drop-shadow)
  const wallCols = Math.max(20, Math.round(wallW * 7.8))
  const wallRows = 14
  for (let iy = 0; iy < wallRows; iy++) {
    const v = -0.08 + ((iy + 0.5) / wallRows) * 1.18
    const ny = v * 2 - 1 // ~ -1.16..+1.20
    for (let ix = 0; ix < wallCols; ix++) {
      const u = -0.08 + ((ix + 0.5) / wallCols) * 1.2
      const nx = u * 2 - 1 // ~ -1.16..+1.24
      const idx = iy * wallCols + ix
      const h = seedBase + 4000 + idx * 23

      const angle = Math.atan2(ny, nx)
      // Elliptical super-organic profile so left/right borders softly undulate rather than form straight verticals
      const rad = Math.hypot(nx * 0.94, ny * 0.92)
      const borderNoise =
        0.16 * Math.sin(angle * 5 + 0.7) + 0.1 * Math.cos(angle * 8 - 1.4) + (unitRand(h + 1) - 0.5) * 0.12
      let maxAllowed = 1.04 + borderNoise
      for (const [lx, ly, lr] of WALL_LOBES) {
        const d2 = (nx - lx) ** 2 + (ny - ly) ** 2
        if (d2 < lr * lr) maxAllowed = Math.max(maxAllowed, 1.22)
      }
      if (rad > maxAllowed || Math.abs(nx) > 1.18 || Math.abs(ny) > 1.16) continue

      const wx = wallX0 + u * wallW + (unitRand(h + 2) - 0.5) * 0.085
      const wy = wallY0 + v * wallH + (unitRand(h + 3) - 0.5) * 0.085

      // Query thickened Guilin calligraphy drop shadow directly into vertex shade (+4.8cm right, -5.8cm down)
      const gx = (wx - (textX + 0.048)) / charH + glyphTpl.unitWidth / 2
      const gy = (wy - (textY - 0.058)) / charH + 0.5
      const sGui = glyphShadowFactor(GUILIN_GLYPHS.gui, gx, gy, 0.052)
      const sLin = glyphShadowFactor(GUILIN_GLYPHS.lin, gx - GUILIN_GLYPHS.gui.width - 0.065, gy, 0.052)
      const shadowAlpha = Math.max(sGui, sLin)

      const roofAO = 1 - 0.14 * smooth01(0.72, 1.0, clamp01(v))
      const calligraphyAO = 1 - 0.44 * shadowAlpha
      const nightWash = 0.15 + 0.85 * smooth01(0.25, 0.96, clamp01(v))

      const domeBulge = (1 - smooth01(0.45, 1.16, rad)) * 0.09
      const isEdge = rad > 0.86
      const isCrevice = !isEdge && unitRand(h + 4) > 0.91

      // Border leaves + cascading bottom-left/bottom-right corner tendrils
      if (isEdge || isCrevice || unitRand(h + 5) > 0.68) {
        const lsx = isEdge ? 1.25 : 0.95
        const lsy = isEdge ? 1.35 : 0.95
        const rEdge = 0.1 * Math.max(lsx, lsy)
        const rBench = 0.14 * Math.max(lsx, lsy)
        const lx = wx + (unitRand(h + 6) - 0.5) * 0.05
        let drape = isEdge && ny < -0.55
        let ly = wy - (drape ? 0.06 : 0)
        // Skip leaves whose outer edge would breach the end windbreak / column frame (keeps the contour organic, never sheared flat).
        let emit = lx + rEdge <= rightLimit && lx - rEdge >= leftLimit
        if (emit && lx + rBench > benchX0 && lx - rBench < benchX1) {
          if (ly < benchClearY - 0.04) emit = false
          else {
            // Gently lift boundary tendrils above the seat with a little organic jitter; never point them down over the bench.
            ly = Math.max(ly, benchClearY + rBench + unitRand(h + 45) * 0.05)
            drape = false
          }
        }
        if (emit) {
          leaves.push(
            lx,
            ly,
            panelFaceZ + 0.055 + domeBulge * 0.4,
            drape ? -0.24 : (unitRand(h + 7) - 0.5) * 0.45,
            (unitRand(h + 8) - 0.5) * 0.55,
            (drape ? Math.PI : nx < 0 ? 1.7 : -1.3) + (unitRand(h + 9) - 0.5) * 0.8,
            lsx,
            lsy,
            1,
            LEAF_HEX[mix32(h + 10) % LEAF_HEX.length],
            (0.72 + unitRand(h + 11) * 0.18) * roofAO * calligraphyAO,
            nightWash * 0.65,
          )
        }
      }
      if (isCrevice) continue

      const clusterDepth = panelFaceZ + 0.088 + domeBulge + (unitRand(h + 12) - 0.5) * 0.04
      const patch =
        0.5 +
        0.36 * Math.sin((wx - centre) * 2.9 + (wy - wallCY) * 2.4) +
        0.14 * Math.cos((wx - centre) * 6.2 - wy * 5.0)
      const hex = patch > 0.72 ? CREAM_HEX[mix32(h + 13) % CREAM_HEX.length] : GOLD_HEX[mix32(h + 14) % GOLD_HEX.length]
      const fScale = (isEdge ? 0.8 : 0.98) + unitRand(h + 15) * 0.44
      const rFloret = 0.095 * fScale
      let fy = wy
      let emitFloret = wx + rFloret <= rightLimit && wx - rFloret >= leftLimit
      if (emitFloret && wx + rFloret > benchX0 && wx - rFloret < benchX1) {
        if (fy < benchClearY - 0.04) emitFloret = false
        else fy = Math.max(fy, benchClearY + rFloret + unitRand(h + 46) * 0.05)
      }
      if (emitFloret) {
        florets.push(
          wx,
          fy,
          clusterDepth,
          (unitRand(h + 16) - 0.5) * 0.5,
          (unitRand(h + 17) - 0.5) * 0.5,
          unitRand(h + 18) * Math.PI * 2,
          fScale,
          fScale,
          fScale,
          hex,
          (0.84 + unitRand(h + 19) * 0.16) * roofAO * calligraphyAO,
          nightWash,
        )
      }
    }
  }

  // Exact 3 wall DanGui hero blossoms behind/around `桂林` calligraphy (all z strictly < glyph front plane)
  const wallHeroSpecs: readonly [number, number, number, number][] = [
    [0.15, 0.79, 0.38, 0.25], // small left-upper beside `桂`
    [0.71, 0.86, 0.62, -0.12], // LARGEST upper-right hero tucked right above/behind `林` top!
    [0.85, 0.33, 0.48, 0.32], // mid-lower right beside `林` lower stroke
  ]
  for (let b = 0; b < wallHeroSpecs.length; b++) {
    const [wu, wv, dia, rzTilt] = wallHeroSpecs[b]
    const rHero = 0.51 * dia
    const bx = Math.min(Math.max(wallX0 + wu * wallW, leftLimit + rHero), rightLimit - rHero)
    blossoms.push(
      bx,
      wallY0 + wv * wallH,
      panelFaceZ + 0.155,
      b === 1 ? -0.06 : 0.08,
      b === 2 ? -0.16 : 0.1,
      rzTilt,
      dia,
      dia,
      dia,
      BLOSSOM_TINTS[(b + 1) % BLOSSOM_TINTS.length],
      b === 1 ? 0.96 : 0.98,
      0.55 + wv * 0.45,
    )
  }
}

function fillPoleOsmanthus(
  stop: BusStop,
  slotIndex: number,
  poleY: number,
  leaves: InstancedLayer,
  florets: InstancedLayer,
  blossoms: InstancedLayer,
  craft: CraftSlotWriter,
) {
  const seedBase = stop.id * 4999 + slotIndex * 19
  const signOutCenter = -SIGN_INNER - SIGN_WIDTH / 2
  const spanHalf = SIGN_WIDTH * 0.54

  // Mount decorative sky-blue + gold crest plaque ABOVE the flag sign cap (never occludes station name!)
  const capY = poleY + SIGN_BOTTOM + SIGN_HEIGHT
  const bY0 = capY + 0.024
  const bY1 = bY0 + 0.145
  const crownY = bY1 + 0.02
  const bxFront = 0.016
  const bOut0 = -SIGN_INNER - 0.015,
    bOut1 = -SIGN_INNER - SIGN_WIDTH + 0.015
  craft.box(-0.013, 0.013, bY0 - 0.005, bY1 + 0.005, bOut1 - 0.005, bOut0 + 0.005, COL_LB_TRIM)
  craft.box(-0.01, 0.01, capY - 0.01, bY0, -SIGN_INNER - 0.12, -SIGN_INNER - 0.08, COL_MARQUEE_JOINT)
  craft.box(-0.01, 0.01, capY - 0.01, bY0, bOut1 + 0.08, bOut1 + 0.12, COL_MARQUEE_JOINT)
  craft.quad(
    [
      [bxFront, bY0, bOut0],
      [bxFront, bY0, bOut1],
      [bxFront, bY1, bOut1],
      [bxFront, bY1, bOut0],
    ],
    0xffffff,
    UV_POLE_BANNER,
    0,
    0.4,
    [1, 0, 0],
  )
  craft.quad(
    [
      [-bxFront, bY0, bOut1],
      [-bxFront, bY0, bOut0],
      [-bxFront, bY1, bOut0],
      [-bxFront, bY1, bOut1],
    ],
    0xffffff,
    UV_POLE_BANNER,
    0,
    0.4,
    [-1, 0, 0],
  )

  // Compact top hat flower crown + framing corner blossoms along top cap (never obscures sign text below)
  const steps = 12
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps
    const h = seedBase + i * 29
    const out = signOutCenter + (t - 0.5) * spanHalf * 2
    const arch = Math.sin(t * Math.PI) * 0.05
    for (const faceSign of [-1, 1] as const) {
      florets.push(
        faceSign * (0.03 + unitRand(h + 1) * 0.03),
        crownY + arch + (unitRand(h + 2) - 0.5) * 0.05,
        out + (unitRand(h + 3) - 0.5) * 0.04,
        (unitRand(h + 4) - 0.5) * 0.4,
        faceSign > 0 ? Math.PI / 2 : -Math.PI / 2,
        unitRand(h + 5) * 6.28,
        0.78 + unitRand(h + 6) * 0.35,
        0.78 + unitRand(h + 6) * 0.35,
        0.78 + unitRand(h + 6) * 0.35,
        mix32(h + 7) % 4 === 0 ? CREAM_HEX[0] : GOLD_HEX[mix32(h + 8) % GOLD_HEX.length],
        0.92,
        0.45,
      )
      if (i % 3 === 0) {
        leaves.push(
          faceSign * 0.025,
          crownY + arch - 0.03,
          out,
          0.3,
          faceSign > 0 ? Math.PI / 2 : -Math.PI / 2,
          2.8,
          0.95,
          1.0,
          1.0,
          LEAF_HEX[mix32(h + 9) % LEAF_HEX.length],
          0.82,
          0.25,
        )
      }
    }
  }
  // Single signature 4-petal hero flower perched gracefully near upper pole joint on both sign faces
  for (const faceSign of [-1, 1] as const) {
    blossoms.push(
      faceSign * 0.055,
      crownY + 0.035,
      -SIGN_INNER - SIGN_WIDTH * 0.22,
      0.05,
      faceSign > 0 ? Math.PI / 2 : -Math.PI / 2,
      0.22,
      0.24,
      0.24,
      0.24,
      BLOSSOM_TINTS[0],
      0.98,
      0.5,
    )
  }
}

export type OsmanthusSystem = {
  syncSlot(
    slotIndex: number,
    stop: BusStop,
    poleY: number,
    shelterY: number,
    shelterUp: boolean,
    footFrontNearY: number,
  ): void
  clearSlot(slotIndex: number): void
  setVerifyShown(shown: boolean): void
  stats(): {slots: number; shelters: number; poles: number}
  dispose(): void
}

export function createOsmanthusSystem(parentMesh: THREE.Object3D, config: OsmanthusConfig): OsmanthusSystem {
  const leafGeo = buildLeafTuftGeometry()
  const floretGeo = buildFloretClusterGeometry()
  const blossomGeo = buildHeroBlossomGeometry()
  const glyphTpl = buildGuilinCalligraphyTemplate()
  const atlasTex = createOsmanthusAtlasTexture()

  const leaves = new InstancedLayer(
    parentMesh,
    'G2 osmanthus leaves',
    leafGeo,
    LEAVES_PER_SLOT,
    0.58,
    0,
    'guilinol-osmanthus-leaves-v1',
  )
  const florets = new InstancedLayer(
    parentMesh,
    'G2 osmanthus florets',
    floretGeo,
    FLORETS_PER_SLOT,
    0.84,
    0,
    'guilinol-osmanthus-florets-v1',
  )
  const blossoms = new InstancedLayer(
    parentMesh,
    'G2 osmanthus blossoms',
    blossomGeo,
    BLOSSOMS_PER_SLOT,
    0.64,
    0,
    'guilinol-osmanthus-blossoms-v1',
  )

  // Craft mesh buffer sizing: extruded glyphs + marquee + lightbox + standee + backing + pole banners
  const CRAFT_STRIDE = glyphTpl.count + 840
  const maxVerts = MAX_SLOTS * CRAFT_STRIDE
  const craftPos = new Float32Array(maxVerts * 3)
  const craftNrm = new Float32Array(maxVerts * 3)
  const craftCol = new Float32Array(maxVerts * 3)
  const craftUv = new Float32Array(maxVerts * 2)
  const craftWash = new Float32Array(maxVerts)
  const craftGlow = new Float32Array(maxVerts)

  const craftGeo = new THREE.BufferGeometry()
  const posAttr = new THREE.BufferAttribute(craftPos, 3)
  posAttr.setUsage(THREE.DynamicDrawUsage)
  const nrmAttr = new THREE.BufferAttribute(craftNrm, 3)
  nrmAttr.setUsage(THREE.DynamicDrawUsage)
  const colAttr = new THREE.BufferAttribute(craftCol, 3)
  colAttr.setUsage(THREE.DynamicDrawUsage)
  const uvAttr = new THREE.BufferAttribute(craftUv, 2)
  uvAttr.setUsage(THREE.DynamicDrawUsage)
  const washAttr = new THREE.BufferAttribute(craftWash, 1)
  washAttr.setUsage(THREE.DynamicDrawUsage)
  const glowAttr = new THREE.BufferAttribute(craftGlow, 1)
  glowAttr.setUsage(THREE.DynamicDrawUsage)
  craftGeo.setAttribute('position', posAttr)
  craftGeo.setAttribute('normal', nrmAttr)
  craftGeo.setAttribute('color', colAttr)
  craftGeo.setAttribute('uv', uvAttr)
  craftGeo.setAttribute('aWash', washAttr)
  craftGeo.setAttribute('aGlow', glowAttr)

  const craftMat = new THREE.MeshStandardMaterial({
    map: atlasTex ?? null,
    vertexColors: true,
    alphaTest: 0.45,
    side: THREE.FrontSide,
    roughness: 0.46,
    metalness: 0.08,
  })
  patchCraftOsmanthusMaterial(craftMat)

  const craftMesh = new THREE.Mesh(craftGeo, craftMat)
  craftMesh.name = 'G2 osmanthus craft'
  craftMesh.visible = false
  craftMesh.frustumCulled = false
  craftMesh.matrixAutoUpdate = false
  craftMesh.userData.noShadowCast = true
  craftMesh.raycast = () => {}
  parentMesh.add(craftMesh)
  mainDetail(craftMesh)

  const writer = new CraftSlotWriter(craftPos, craftNrm, craftCol, craftUv, craftWash, craftGlow)
  const slotKind = new Uint8Array(MAX_SLOTS) // 0 = off, 1 = shelter, 2 = pole
  let activeCount = 0
  let verifyShown = true

  const refreshCraftVisibility = () => {
    craftMesh.visible = verifyShown && activeCount > 0
  }

  const markCraftDirty = () => {
    posAttr.needsUpdate = true
    nrmAttr.needsUpdate = true
    colAttr.needsUpdate = true
    uvAttr.needsUpdate = true
    washAttr.needsUpdate = true
    glowAttr.needsUpdate = true
  }

  const clearSlot = (slotIndex: number) => {
    if (slotKind[slotIndex] !== 0) {
      activeCount--
      slotKind[slotIndex] = 0
    }
    leaves.clearSlot(slotIndex)
    florets.clearSlot(slotIndex)
    blossoms.clearSlot(slotIndex)
    const start = slotIndex * CRAFT_STRIDE
    craftPos.fill(0, start * 3, (start + CRAFT_STRIDE) * 3)
    posAttr.needsUpdate = true
    refreshCraftVisibility()
  }

  const syncSlot = (
    slotIndex: number,
    stop: BusStop,
    poleY: number,
    shelterY: number,
    shelterUp: boolean,
    footFrontNearY: number,
  ) => {
    const evalRes = evaluateOsmanthusStop(stop, config)
    if (!evalRes.active) {
      clearSlot(slotIndex)
      return
    }

    // If a stop spec wants 'shelter' but ground height variance prevented raising it, cleanly decorate its pole instead
    const renderMode = evalRes.kind === 'shelter' && shelterUp ? 'shelter' : 'pole'
    const nextCode = renderMode === 'shelter' ? 1 : 2
    if (slotKind[slotIndex] === 0) activeCount++
    slotKind[slotIndex] = nextCode

    leaves.beginSlot(slotIndex, stop)
    florets.beginSlot(slotIndex, stop)
    blossoms.beginSlot(slotIndex, stop)
    writer.begin(stop, slotIndex * CRAFT_STRIDE, CRAFT_STRIDE)

    if (renderMode === 'shelter') {
      fillShelterOsmanthus(
        stop,
        slotIndex,
        poleY,
        shelterY,
        footFrontNearY,
        evalRes.standeeAllowed,
        leaves,
        florets,
        blossoms,
        writer,
        glyphTpl,
      )
    } else {
      fillPoleOsmanthus(stop, slotIndex, poleY, leaves, florets, blossoms, writer)
    }

    writer.finish()
    leaves.endSlot()
    florets.endSlot()
    blossoms.endSlot()
    markCraftDirty()
    refreshCraftVisibility()
  }

  const setVerifyShown = (shown: boolean) => {
    verifyShown = shown
    craftMat.visible = shown
    leaves.setVerifyShown(shown)
    florets.setVerifyShown(shown)
    blossoms.setVerifyShown(shown)
    refreshCraftVisibility()
  }

  const stats = () => {
    let shelters = 0,
      poles = 0
    for (let i = 0; i < MAX_SLOTS; i++) {
      if (slotKind[i] === 1) shelters++
      else if (slotKind[i] === 2) poles++
    }
    return {slots: shelters + poles, shelters, poles}
  }

  const dispose = () => {
    leafGeo.dispose()
    floretGeo.dispose()
    blossomGeo.dispose()
    craftGeo.dispose()
    atlasTex?.dispose()
    for (const m of [leaves.mesh, florets.mesh, blossoms.mesh, craftMesh]) {
      ;(m.material as THREE.Material).dispose()
      m.removeFromParent()
    }
  }

  return {syncSlot, clearSlot, setVerifyShown, stats, dispose}
}

export const OSMANTHUS_ROOF_COMPACT_OVERHANG = COMPACT_ROOF_OVERHANG
