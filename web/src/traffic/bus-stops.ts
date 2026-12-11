// IDOK-399 stage 5b — bus stop signs and shelters.
//
// Where the stops are comes from `public/street-furniture/bus-stops.json`, fetched the first time the
// module is asked to update; `bus-stop-layout.ts` indexes it and works out every piece in the stop's
// own frame. This file draws the nearest 24 stops in two draw calls for the whole town:
//
// - one merged `Mesh` with a fixed vertex range per drawn stop (pole + flag sign, and the shelter
//   where there is one), vertex colours, the same Lambert material as the kerb bollards. A merged mesh
//   rather than instances so every shelter column can reach down to its own ground;
// - one merged `Mesh` of textured faces (both faces of each flag sign, the shelter's fascia band
//   and 3-bay back lightboxes) reading a 2048 × 2048 canvas atlas, painted one stop a frame.
//
// Heights: like `bollards.ts`, the pole and each of the four shelter feet are read from the collider,
// then from the ground as drawn (`drawn-ground.ts`) where that is within 0.6 m of it, two stops a frame.
// A shelter stands at its highest foot; each column reaches 0.3 m under its own ground. Feet more than
// 0.45 m apart in height get no shelter, only the sign.
import * as THREE from 'three'
import routesJson from '../bus/routes-data.json'
import type {BakedBusDataset} from '../bus/types'
import {shareAtmosphere} from '../look/atmosphere'
import {mainDetail} from '../look/mirror-layer'
import {simRandom} from '../sim/random'
import {
  ATLAS_SIZE, BACK_COLUMN, BENCH_DEPTH, BENCH_SEAT, BURIED, BUS_STOPS_URL,
  DRAWN_PER_FRAME, END_PANEL_DEPTH, FACE_LIFT, FASCIA_HEIGHT, FASCIA_TEXT_HEIGHT, FASCIA_TEXT_WIDTH,
  FRONT_COLUMN, ICON_RECT, LANDS_PER_FRAME, LOAD_ATTEMPTS, LOAD_RETRY, MAX_SHOWN, NAMES_PER_FRAME,
  NameAtlas, PANEL_BOTTOM, PANEL_THICK, PANEL_TOP, POLE_HEIGHT, POLE_RADIUS, ROOF_OVERHANG, ROOF_PITCH, ROOF_THICK,
  SHELTER_BACK, SHELTER_DEPTH, SHELTER_EAVE, SHELTER_FRONT, SHELTER_LENGTH, SHELTER_LIGHTBOX_H, SHELTER_LIGHTBOX_Y0,
  SHELTER_MID_LB_W, SHELTER_OFFSET, SHELTER_SCENIC_RECT, SHELTER_SIDE_LB_OFF, SHELTER_SIDE_LB_W, SHELTER_SMART_RECT,
  SIGN_BOTTOM, SIGN_FACE_HEIGHT, SIGN_FOOT, SIGN_FRAME, SIGN_HEADER, SIGN_HEIGHT, SIGN_INNER, SIGN_THICK, SIGN_WIDTH,
  SWATCH_BLUE, StopIndex, fasciaCellRect, flagBandRect, flagCellRect, layoutFasciaName, layoutFlagName, parseBusStops,
  selectStops, shelterBase, shelterDimsOf, shelterFeet, shelterOutline, splitName, stopSolids, toWorld, uvOf,
  uvOfEdges, type BusStop, type LocalSolid, type Rect, type ShelterDims,
} from './bus-stop-layout'
import {osmanthusSessionNonce, resolveOsmanthusConfig, type OsmanthusConfig} from './bus-stop-osmanthus'
import {OSMANTHUS_ROOF_COMPACT_OVERHANG, createOsmanthusSystem} from './bus-stop-osmanthus-mesh'
import {SolidGrid, type Solid} from './contact'
import type {DrawnGroundAt} from './drawn-ground'
import type {GroundAt} from './parking-bays'

/**
 * Reference height handed to the collider: far below anything, so a deck, bridge or landmark overhead
 * is never taken — the stop stands on the pavement, road or ground under it (`walk/support.ts`).
 */
export const GROUND_REFERENCE = -1000
/** See `bollards.ts`: one collider reading is not trusted until it repeats. */
export const SETTLE_LOOKS = 3
const RETRY = 1.5
const RECHECK = 1
const SETTLED_RECHECK = 8
/** A drawn-ground reading this far from the collider is not the surface the stop stands on (a deck above, a cut below). */
const HEIGHT_BAND = .6
/** A settled stop whose pole reading jumps further than `HEIGHT_BAND` keeps its height; after this many such readings it is read only every 30 s. */
const WRONG_SURFACE_LOOKS = 6
const WRONG_SURFACE_RETRY = 30
const SAME_HEIGHT = .004
const DRAWN_RECHECK = 30
const DRAWN_WAIT = 5
/** The set of stops is worked out again this often (s), or when the focus moved this far (m). */
const SELECT_EVERY = .5
const SELECT_MOVE = 8
/** Painted names are sent to the GPU at most this often (s): a 2048² upload is not free on a phone. */
const UPLOAD_EVERY = .5
/** Points read per stop: the pole, then the four shelter feet. */
const POINTS = 5

// Realistic weathered Guilin outdoor transit palette (restrained saturation matching misty karst streetscape)
const STAINLESS_HEX = 0xc2c7cc
const STAINLESS_DARK_HEX = 0x9aa1a8
const STEEL_HEX = 0x4c535a
const ROOF_HEX = 0xcfd4d9
const SOFFIT_HEX = 0xbcc2c8
const SKYLIGHT_HEX = 0xd8dfe3
const BLUE_HEX = 0x2e587a
const PANEL_HEX = 0x26292c
const MULLION_HEX = 0xa6adb3
const GLASS_HEX = 0x8ea0a6
const SEAT_HEX = 0xb6bcc2

const C_FRIT = '#26292c'
const C_PAPER = '#d4d9dd'
const C_HDR_BG = '#ced5da'
const C_HDR_LN = '#5c7894'
const C_BLUE = '#2a587e'
const C_RED = '#9c3e42'
const C_RED_EN = '#804448'
const C_SENIOR = '#863e42'
const C_GOLD = '#e0cc98'
const C_GREEN = '#3e7656'
const C_INK = '#22262a'
const C_MUTED = '#576068'
const C_MAGENTA = '#924c5e'
const FONT = '"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif'

// ——— Real Guilin route lookup index (built once at module load, zero per-frame allocation) ———

type StopRouteInfo = {
  code: string
  hours: string
  end: string
  next: string
  stops: string[]
  curIdx: number
  isSenior: boolean
  orderKey: string
}

const normalizeStopName = (name: string) => splitName(name).main.replace(/\s+/g, '')

const ROUTE_INDEX = (() => {
  const dataset = routesJson as unknown as BakedBusDataset
  const byStopId = new Map<number, StopRouteInfo[]>()
  const byExact = new Map<string, {x: number, z: number, info: StopRouteInfo}[]>()
  const byNorm = new Map<string, {x: number, z: number, info: StopRouteInfo}[]>()
  const allPts: {x: number, z: number, info: StopRouteInfo}[] = []

  const pushUnique = (list: StopRouteInfo[], item: StopRouteInfo) => {
    if (!list.some(existing => existing.code === item.code)) list.push(item)
  }

  for (const route of dataset.routes) {
    const isSenior = route.code === '11路' || route.code === '21路'
    // Split bidirectional loop stops into directional segments by `landmark` ("开往 XXX")
    let segStart = 0
    while (segStart < route.stops.length) {
      const lm = route.stops[segStart].landmark
      let segEnd = segStart + 1
      while (segEnd < route.stops.length && route.stops[segEnd].landmark === lm) segEnd++
      const seg = route.stops.slice(segStart, segEnd)
      const dest = lm.replace(/^开往\s*/, '').trim() || seg[seg.length - 1]?.name || ''
      const names = seg.map(s => s.name)
      for (let i = 0; i < seg.length; i++) {
        const st = seg[i]
        const next = seg[i + 1]?.name ?? '终点站'
        // Keep 4 stations centered around current stop so 4-6 char Guilin names display intact with zero truncation
        const winStart = Math.max(0, Math.min(i - 1, Math.max(0, names.length - 4)))
        const winStops = names.slice(winStart, Math.min(names.length, winStart + 4))
        const info: StopRouteInfo = {
          code: route.code,
          hours: route.hours || '6:00-22:00',
          end: dest,
          next,
          stops: winStops,
          curIdx: i - winStart,
          isSenior,
          orderKey: route.id,
        }
        let idList = byStopId.get(st.stopId)
        if (!idList) {
          idList = []
          byStopId.set(st.stopId, idList)
        }
        pushUnique(idList, info)

        const entry = {x: st.poleX, z: st.poleZ, info}
        allPts.push(entry)
        let exactList = byExact.get(st.name)
        if (!exactList) {
          exactList = []
          byExact.set(st.name, exactList)
        }
        exactList.push(entry)

        const norm = normalizeStopName(st.name)
        if (norm) {
          let normList = byNorm.get(norm)
          if (!normList) {
            normList = []
            byNorm.set(norm, normList)
          }
          normList.push(entry)
        }
      }
      segStart = segEnd
    }
  }
  const sortRoutes = (list: StopRouteInfo[]) =>
    list.sort((a, b) => (a.isSenior === b.isSenior ? a.orderKey.localeCompare(b.orderKey, 'en', {numeric: true}) : a.isSenior ? -1 : 1))
  for (const list of byStopId.values()) sortRoutes(list)
  return {byStopId, byExact, byNorm, allPts, sortRoutes}
})()

function routesForStop(stop: BusStop): StopRouteInfo[] {
  const direct = ROUTE_INDEX.byStopId.get(stop.id)
  if (direct?.length) return direct
  const out: StopRouteInfo[] = []
  const addFrom = (entries: {x: number, z: number, info: StopRouteInfo}[] | undefined, maxDist: number) => {
    if (!entries) return
    const max2 = maxDist * maxDist
    for (const e of entries) {
      const d2 = (e.x - stop.x) ** 2 + (e.z - stop.z) ** 2
      if (d2 <= max2 && !out.some(r => r.code === e.info.code)) out.push(e.info)
    }
  }
  if (stop.name) {
    addFrom(ROUTE_INDEX.byExact.get(stop.name), 160)
    if (!out.length) addFrom(ROUTE_INDEX.byNorm.get(normalizeStopName(stop.name)), 160)
  }
  if (!out.length) {
    for (const e of ROUTE_INDEX.allPts) {
      const d2 = (e.x - stop.x) ** 2 + (e.z - stop.z) ** 2
      if (d2 <= 50 * 50 && !out.some(r => r.code === e.info.code)) out.push(e.info)
    }
  }
  if (!out.length && stop.name) {
    // Fallback to exact/normalized name match anywhere on line if stop row shifted >160m
    addFrom(ROUTE_INDEX.byExact.get(stop.name), Infinity)
    if (!out.length) addFrom(ROUTE_INDEX.byNorm.get(normalizeStopName(stop.name)), Infinity)
  }
  return ROUTE_INDEX.sortRoutes(out)
}

/** Vertex tags of the shelter template: a column foot reaching down to its own ground, or a bench leg to the lowest. */
const TAG_NONE = -1, TAG_LOW = 4

type Template = {position: Float32Array, normal: Float32Array, color: Float32Array, tag: Int8Array, count: number}

/** Triangle soup in the stop's frame (x along t, y up, z along n), one colour per triangle. */
class Builder {
  position: number[] = []; normal: number[] = []; color: number[] = []; tag: number[] = []
  private tint = new THREE.Color()
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private c = new THREE.Vector3()
  triangle(p: number[][], hex: number, tags: number[], normals?: number[][]) {
    this.tint.setHex(hex)
    let n = normals
    if (!n) {
      this.a.fromArray(p[0]); this.b.fromArray(p[1]).sub(this.a); this.c.fromArray(p[2]).sub(this.a)
      const face = this.b.cross(this.c).normalize().toArray()
      n = [face, face, face]
    }
    for (let i = 0; i < 3; i++) {
      this.position.push(p[i][0], p[i][1], p[i][2])
      this.normal.push(n[i][0], n[i][1], n[i][2])
      this.color.push(this.tint.r, this.tint.g, this.tint.b)
      this.tag.push(tags[i])
    }
  }
  /** Counter-clockwise seen from outside. */
  quad(p: number[][], hex: number, tags = [TAG_NONE, TAG_NONE, TAG_NONE, TAG_NONE], normals?: number[][]) {
    this.triangle([p[0], p[1], p[2]], hex, [tags[0], tags[1], tags[2]], normals && [normals[0], normals[1], normals[2]])
    this.triangle([p[0], p[2], p[3]], hex, [tags[0], tags[2], tags[3]], normals && [normals[0], normals[2], normals[3]])
  }
  /** Eight corners, bottom 0–3 then top 4–7, each `(x0,z0) (x1,z0) (x1,z1) (x0,z1)`. */
  prism(c: number[][], hex: number, {bottomTag = TAG_NONE, under = hex, skipBottom = false} = {}) {
    const t = bottomTag, n = TAG_NONE
    this.quad([c[4], c[7], c[6], c[5]], hex)
    if (!skipBottom) this.quad([c[0], c[1], c[2], c[3]], under, [t, t, t, t])
    this.quad([c[3], c[2], c[6], c[7]], hex, [t, t, n, n])
    this.quad([c[1], c[0], c[4], c[5]], hex, [t, t, n, n])
    this.quad([c[2], c[1], c[5], c[6]], hex, [t, t, n, n])
    this.quad([c[0], c[3], c[7], c[4]], hex, [t, t, n, n])
  }
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, hex: number, options?: {bottomTag?: number, under?: number, skipBottom?: boolean}) {
    this.prism([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], hex, options)
  }
  /** A slab whose underside follows `bottom(z)` (the pitched roof and its trims). */
  slab(x0: number, x1: number, z0: number, z1: number, bottom: (z: number) => number, thick: number, hex: number, under = hex) {
    const b0 = bottom(z0), b1 = bottom(z1)
    this.prism([[x0, b0, z0], [x1, b0, z0], [x1, b1, z1], [x0, b1, z1], [x0, b0 + thick, z0], [x1, b0 + thick, z0], [x1, b1 + thick, z1], [x0, b1 + thick, z1]], hex, {under})
  }
  /** An eight-sided upright with smooth sides and a flat top. */
  octagon(radius: number, y0: number, y1: number, hex: number, top = true) {
    const ring = (y: number) => Array.from({length: 9}, (_, i) => { const a = i / 8 * Math.PI * 2 + Math.PI / 8; return [Math.cos(a) * radius, y, Math.sin(a) * radius] })
    const low = ring(y0), high = ring(y1)
    for (let i = 0; i < 8; i++) {
      const n0 = [low[i][0] / radius, 0, low[i][2] / radius], n1 = [low[i + 1][0] / radius, 0, low[i + 1][2] / radius]
      this.quad([low[i + 1], low[i], high[i], high[i + 1]], hex, undefined, [n1, n0, n0, n1])
    }
    if (top) for (let i = 0; i < 8; i++) this.triangle([[0, y1, 0], high[i + 1], high[i]], hex, [TAG_NONE, TAG_NONE, TAG_NONE])
  }
  done(): Template {
    return {position: new Float32Array(this.position), normal: new Float32Array(this.normal), color: new Float32Array(this.color), tag: Int8Array.from(this.tag), count: this.tag.length}
  }
}

/** Underside of the roof at `out` along n: 2.45 m at the front edge, rising 4° towards the back. */
const ROOF_FRONT = SHELTER_FRONT + ROOF_OVERHANG
export const roofUnderside = (out: number) => SHELTER_EAVE + (ROOF_FRONT - out) * Math.tan(ROOF_PITCH)
const FASCIA_BOTTOM = SHELTER_EAVE - .08, FASCIA_TOP = FASCIA_BOTTOM + FASCIA_HEIGHT
const SIGN_OUT0 = -SIGN_INNER, SIGN_OUT1 = -SIGN_INNER - SIGN_WIDTH

/** Pole and flag sign, base at the origin; the pole carries on `BURIED` under it; top cap stays at 2.78 m. */
function poleTemplate() {
  const b = new Builder()
  // Brushed-stainless tubular mast + stepped architectural base plinth + decorative mid-shaft rings + top cap (max y = 2.78 m)
  b.octagon(POLE_RADIUS, -BURIED, POLE_HEIGHT, STAINLESS_HEX, false)
  b.octagon(POLE_RADIUS + .007, POLE_HEIGHT, POLE_HEIGHT + .03, STEEL_HEX)
  b.octagon(POLE_RADIUS + .006, SIGN_BOTTOM + SIGN_HEIGHT + .01, SIGN_BOTTOM + SIGN_HEIGHT + .036, STAINLESS_DARK_HEX)
  b.octagon(POLE_RADIUS + .030, -BURIED, .06, STEEL_HEX)
  b.octagon(POLE_RADIUS + .018, .06, .14, STAINLESS_DARK_HEX)
  // Mid-shaft Guilin transit sleeve collars (adds visual weight below flag sign without altering clearance/solids)
  b.octagon(POLE_RADIUS + .009, 1.38, 1.44, BLUE_HEX, false)
  b.octagon(POLE_RADIUS + .007, 1.44, 1.66, STAINLESS_DARK_HEX, false)
  b.octagon(POLE_RADIUS + .009, 1.66, 1.70, BLUE_HEX, false)
  // Flag lightbox casing: charcoal perimeter + brushed-stainless side bevels + twin cantilever brackets
  b.box(-SIGN_THICK / 2, SIGN_THICK / 2, SIGN_BOTTOM, SIGN_BOTTOM + SIGN_HEIGHT, SIGN_OUT1, SIGN_OUT0, STEEL_HEX)
  b.box(-SIGN_THICK / 2 - .004, SIGN_THICK / 2 + .004, SIGN_BOTTOM - .006, SIGN_BOTTOM + .018, SIGN_OUT1 - .006, SIGN_OUT0 + .006, STAINLESS_HEX)
  b.box(-SIGN_THICK / 2 - .004, SIGN_THICK / 2 + .004, SIGN_BOTTOM + SIGN_HEIGHT - .018, SIGN_BOTTOM + SIGN_HEIGHT + .006, SIGN_OUT1 - .006, SIGN_OUT0 + .006, STAINLESS_HEX)
  b.box(-SIGN_THICK / 2 - .004, SIGN_THICK / 2 + .004, SIGN_BOTTOM, SIGN_BOTTOM + SIGN_HEIGHT, SIGN_OUT1 - .008, SIGN_OUT1 + .012, STAINLESS_HEX)
  for (const y of [SIGN_BOTTOM + .08, SIGN_BOTTOM + SIGN_HEIGHT - .12]) {
    b.box(-.015, .015, y, y + .036, SIGN_OUT0 - .006, -POLE_RADIUS + .012, STAINLESS_DARK_HEX)
    b.octagon(POLE_RADIUS + .006, y - .006, y + .042, STEEL_HEX, false)
  }
  return b.done()
}

const STANDARD_SHELTER_DIMS: ShelterDims = {
  length: SHELTER_LENGTH, depth: SHELTER_DEPTH, front: SHELTER_FRONT, back: SHELTER_BACK, offset: SHELTER_OFFSET, compact: false,
}

/** The shelter for `side = +1` (it lies along +t from the pole); mirrored for −1 when written. */
function shelterTemplate(dims: ShelterDims = STANDARD_SHELTER_DIMS) {
  const b = new Builder()
  const centre = dims.offset, x0 = centre - dims.length / 2, x1 = centre + dims.length / 2
  const roofOverhang = dims.compact ? OSMANTHUS_ROOF_COMPACT_OVERHANG : ROOF_OVERHANG
  const roofFront = dims.front + roofOverhang
  const roofAt = (out: number) => SHELTER_EAVE + (roofFront - out) * Math.tan(ROOF_PITCH)
  const backZ = dims.back + .07, frontZ = dims.front - .06
  // The roof overhangs the back of the shelter (back columns sit 0.07 m inside it) by `roofOverhang`.
  const roofBack = backZ - .07 - roofOverhang
  const span = dims.length / 2 - .1, near = centre - span, far = centre + span
  const fasciaOut = roofFront + .03, fasciaIn = roofFront - .01
  // Brushed-stainless columns with charcoal base flanges; each foot reaches its own ground (`foot 0..3`).
  const column = (x: number, z: number, size: number, foot: number) => {
    const h = size / 2
    b.box(x - h, x + h, -BURIED, roofAt(z) + .01, z - h, z + h, STAINLESS_HEX, {bottomTag: foot})
    // Charcoal flange collar near base (follows same foot tag at bottom)
    b.box(x - h - .018, x + h + .018, -BURIED, .06, z - h - .018, z + h + .018, STEEL_HEX, {bottomTag: foot})
    // Slim top capital bracket into roof beam
    b.box(x - h - .01, x + h + .01, roofAt(z) - .07, roofAt(z) + .01, z - h - .01, z + h + .01, STEEL_HEX)
  }
  column(near, backZ, BACK_COLUMN, 0)
  column(far, backZ, BACK_COLUMN, 1)
  column(far, frontZ, FRONT_COLUMN, 2)
  column(near, frontZ, FRONT_COLUMN, 3)

  // Slim pitched brushed-silver roof + charcoal perimeter trim + narrow skylight top strip (max y < 2.71 m < 2.75 m)
  b.slab(x0, x1, roofBack, roofFront, roofAt, ROOF_THICK, ROOF_HEX, SOFFIT_HEX)
  b.slab(x0 + .28, x1 - .28, backZ + .12, frontZ - .10, z => roofAt(z) + ROOF_THICK, .022, SKYLIGHT_HEX, SOFFIT_HEX)
  b.slab(x0, x1, roofBack - .03, roofBack + .01, z => roofAt(z) - .025, ROOF_THICK + .045, STEEL_HEX)
  for (const x of [x0 - .015, x1 - .015]) b.slab(x, x + .03, roofBack, roofFront, z => roofAt(z) - .025, ROOF_THICK + .045, STEEL_HEX)
  // Front Guilin cobalt-blue station name fascia with brushed silver top/bottom bead trims
  b.box(x0 - .015, x1 + .015, FASCIA_BOTTOM + .022, FASCIA_TOP - .022, fasciaIn, fasciaOut, BLUE_HEX)
  b.box(x0 - .015, x1 + .015, FASCIA_BOTTOM, FASCIA_BOTTOM + .022, fasciaIn, fasciaOut + .005, STEEL_HEX)
  b.box(x0 - .015, x1 + .015, FASCIA_TOP - .022, FASCIA_TOP, fasciaIn, fasciaOut + .005, STAINLESS_HEX)

  // Three-bay brushed-stainless & dark tempered-glass back lightbox housing (scaled symmetrically for compact width)
  const px0 = near + BACK_COLUMN / 2, px1 = far - BACK_COLUMN / 2
  const pz0 = backZ - PANEL_THICK / 2, pz1 = backZ + PANEL_THICK / 2
  b.box(px0, px1, PANEL_BOTTOM, PANEL_BOTTOM + .065, pz0 - .004, pz1 + .004, STAINLESS_HEX)
  b.box(px0, px1, PANEL_TOP - .065, PANEL_TOP, pz0 - .004, pz1 + .004, STAINLESS_HEX)
  b.box(px0, px1, PANEL_BOTTOM + .065, PANEL_TOP - .065, pz0, pz1, PANEL_HEX)
  const midHalfSpan = (SHELTER_MID_LB_W / 2 + .022) * (dims.length / SHELTER_LENGTH)
  for (const mx of [centre - midHalfSpan, centre + midHalfSpan]) {
    b.box(mx - .014, mx + .014, PANEL_BOTTOM + .065, PANEL_TOP - .065, pz0 - .002, pz1 + .003, MULLION_HEX)
  }
  // Clean brushed stainless horizontal glazing beads above & below the 1.16 m window
  b.box(px0, px1, PANEL_BOTTOM + .065, SHELTER_LIGHTBOX_Y0 - .005, pz0, pz1 + .002, STEEL_HEX)
  b.box(px0, px1, SHELTER_LIGHTBOX_Y0 + SHELTER_LIGHTBOX_H + .005, PANEL_TOP - .065, pz0, pz1 + .002, STEEL_HEX)

  // End windbreak panel at far end: charcoal + brushed-stainless frame with tinted tempered glass feel
  const endDepth = END_PANEL_DEPTH * dims.depth / SHELTER_DEPTH
  const ez0 = backZ + BACK_COLUMN / 2, ez1 = backZ + endDepth
  b.box(far - .022, far + .022, PANEL_BOTTOM, PANEL_BOTTOM + .06, ez0, ez1, STEEL_HEX)
  b.box(far - .022, far + .022, PANEL_TOP - .06, PANEL_TOP, ez0, ez1, STEEL_HEX)
  b.box(far - .022, far + .022, PANEL_BOTTOM, PANEL_TOP, ez1 - .04, ez1, STAINLESS_HEX)
  b.box(far - .012, far + .012, PANEL_BOTTOM + .06, PANEL_TOP - .06, ez0, ez1 - .04, GLASS_HEX)

  // Modern Guilin brushed-stainless weatherproof slat bench on curved-feel tubular frames (`TAG_LOW`)
  const benchLen = dims.length - 1.6
  const benchDepth = BENCH_DEPTH * dims.depth / SHELTER_DEPTH
  const benchBack = backZ + PANEL_THICK / 2 + .01
  const bx0 = centre - benchLen / 2, bx1 = centre + benchLen / 2, front = benchBack + benchDepth
  const slat = (benchDepth - .045) / 4
  for (let i = 0; i < 4; i++) {
    const sz0 = benchBack + i * (slat + .015)
    b.box(bx0, bx1, BENCH_SEAT - .032, BENCH_SEAT, sz0, sz0 + slat, SEAT_HEX)
  }
  // Charcoal end caps on the bench slats
  b.box(bx0 - .018, bx0, BENCH_SEAT - .038, BENCH_SEAT + .004, benchBack - .004, front + .004, STEEL_HEX)
  b.box(bx1, bx1 + .018, BENCH_SEAT - .038, BENCH_SEAT + .004, benchBack - .004, front + .004, STEEL_HEX)
  for (const x of [bx0 + .16, centre, bx1 - .16]) {
    for (const z of [benchBack + .025, front - .06]) {
      b.box(x - .018, x + .018, -BURIED, BENCH_SEAT - .032, z, z + .036, STAINLESS_DARK_HEX, {bottomTag: TAG_LOW})
    }
    b.box(x - .018, x + .018, BENCH_SEAT - .068, BENCH_SEAT - .032, benchBack + .02, front - .02, STEEL_HEX)
    b.box(x - .014, x + .014, .16, .185, benchBack + .04, front - .04, STEEL_HEX)
  }
  return b.done()
}

/** Textured faces per stop: flag +t (0..2), flag −t (3..5), fascia (6), back lightboxes left/mid/right (7..9). */
const QUADS = 10
const QUAD_VERTS = 4

/** One buffer that is sent whole the first time and in pieces after (as `manhole-covers.ts`). */
function dynamic(array: Float32Array, itemSize: number) {
  const attribute = new THREE.BufferAttribute(array, itemSize)
  attribute.setUsage(THREE.DynamicDrawUsage)
  let whole = true
  attribute.onUpload(() => { whole = false })
  return {
    attribute,
    range(start: number, count: number) {
      if (whole) return
      // Too many pieces: the whole buffer once, and nothing more is listed until that went out (a piece added after
      // the list was cleared would be the only thing sent).
      if (attribute.updateRanges.length >= 64) { attribute.clearUpdateRanges(); attribute.needsUpdate = whole = true; return }
      attribute.addUpdateRange(start, count)
      attribute.needsUpdate = true
    },
  }
}

type ShelterState = 'off' | 'waiting' | 'up' | 'skipped'

type Slot = {
  index: number
  stop: BusStop | null
  state: 'waiting' | 'drawn'
  shelter: ShelterState
  /** World x, z of the five points: pole, then feet 0–3. */
  px: Float64Array
  pz: Float64Array
  /** Collider under each point; NaN until read. */
  support: Float64Array
  drawn: (number | null | undefined)[]
  drawnFor: Float64Array
  drawnAt: Float64Array
  drawnSince: Float64Array
  /** What the geometry was last written with: pole base, shelter base, the four foot bases. */
  poleY: number
  shelterY: number
  feet: Float64Array
  spread: number
  looks: number
  wrong: number
  dueAt: number
  wants: boolean
  distanceSq: number
  /** Atlas cell (−1: no name), and whether the faces show the painted name yet. */
  cell: number
  showsName: boolean
  /** The name is on the canvas and waits for the texture to go to the GPU: the faces switch to it with that upload, not before. */
  painted: boolean
  local: LocalSolid[]
  solids: Solid[]
  releases: ((() => void) | undefined)[]
}

export type BusStopProbe = {
  /** `idle | loading | ready | failed`, download attempts so far. */
  load: string
  attempts: number
  total: number
  excluded: string[]
  shown: number
  drawn: number
  settled: number
  visible: boolean
  drawCalls: number
  meshes: string[]
  atlas: {capacity: number, used: number, pinned: number, painted: number, texture: boolean}
  focus: {x: number, z: number} | null
  stops: {
    /** `slot`: which vertex range of the two meshes the stop is written to (`STRIDE` / 10 quads per slot). */
    key: string, slot: number, x: number, z: number, yaw: number, side: 1 | -1, shelter: boolean, shelterState: ShelterState, name: string,
    state: Slot['state'], y: number | null, support: number | null, settled: boolean, spread: number | null, cell: number, named: boolean,
    /** Shelter column feet (world): ground the foot stands on (`y`), the collider there, and the bottom of the column. */
    corners: {x: number, z: number, y: number | null, support: number | null, bottom: number | null}[]
    /** Shelter outline corners (world, plan): for the carriageway and building checks. */
    outline: {x: number, z: number}[]
  }[]
}

let cachedSessionNonce: number | undefined
const sessionNonceOf = () => {
  if (cachedSessionNonce === undefined) cachedSessionNonce = osmanthusSessionNonce()
  return cachedSessionNonce
}

export type BusStopOptions = {
  /** Fetches and parses the file; defaults to `fetch(BUS_STOPS_URL)`. */
  load?: () => Promise<unknown>
  /** A 2D canvas for the name atlas; defaults to a DOM canvas where there is a DOM. `null`: no names (tests). */
  canvas?: (() => HTMLCanvasElement | OffscreenCanvas | null) | null
  /** Simulation seed getter for deterministic osmanthus spawning; defaults to `simRandom.seed`. */
  simSeed?: number | (() => number)
  /** Explicit osmanthus spawn config override (mainly for deterministic unit tests). */
  osmanthus?: OsmanthusConfig
}

function defaultCanvas() {
  if (typeof document !== 'undefined') return document.createElement('canvas')
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(ATLAS_SIZE, ATLAS_SIZE)
  return null
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** `text` centred at `(cx, baseline)`, squeezed sideways if it would be wider than `max`. */
function fitText(ctx: Ctx, text: string, cx: number, baseline: number, px: number, max: number, ink: string) {
  ctx.font = `600 ${Math.max(1, Math.round(px * 10) / 10)}px ${FONT}`
  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  const width = ctx.measureText(text).width
  if (width <= max) { ctx.fillText(text, cx, baseline); return }
  ctx.save()
  ctx.translate(cx, baseline)
  ctx.scale(max / width, 1)
  ctx.fillText(text, 0, 0)
  ctx.restore()
}

/**
 * `drawnAt` (optional, `drawn-ground.ts`): height of the ground as drawn. Without it, or where it reads
 * nothing or more than 0.6 m from the collider, the stops stand on the collider.
 */
export function busStops(scene: THREE.Scene, groundAt: GroundAt, drawnAt?: DrawnGroundAt, options: BusStopOptions = {}) {
  const pole = poleTemplate(), shelter = shelterTemplate()
  const STRIDE = pole.count + shelter.count
  const vertexCount = STRIDE * MAX_SHOWN
  const positions = dynamic(new Float32Array(vertexCount * 3), 3), normals = dynamic(new Float32Array(vertexCount * 3), 3)
  const colours = new Float32Array(vertexCount * 3)
  for (let slot = 0; slot < MAX_SHOWN; slot++) {
    colours.set(pole.color, slot * STRIDE * 3)
    colours.set(shelter.color, (slot * STRIDE + pole.count) * 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', positions.attribute)
  geometry.setAttribute('normal', normals.attribute)
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3))
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({vertexColors: true, roughness: .36, metalness: .20}))
  mesh.name = 'G2 bus stops'

  const faceCount = MAX_SHOWN * QUADS * QUAD_VERTS
  const facePositions = dynamic(new Float32Array(faceCount * 3), 3), faceNormals = dynamic(new Float32Array(faceCount * 3), 3), faceUvs = dynamic(new Float32Array(faceCount * 2), 2)
  const faceIndex = new Uint16Array(MAX_SHOWN * QUADS * 6)
  for (let quad = 0; quad < MAX_SHOWN * QUADS; quad++) faceIndex.set([0, 1, 2, 0, 2, 3].map(i => quad * 4 + i), quad * 6)
  const faceGeometry = new THREE.BufferGeometry()
  faceGeometry.setAttribute('position', facePositions.attribute)
  faceGeometry.setAttribute('normal', faceNormals.attribute)
  faceGeometry.setAttribute('uv', faceUvs.attribute)
  faceGeometry.setIndex(new THREE.BufferAttribute(faceIndex, 1))

  const canvas = options.canvas === null ? null : (options.canvas ?? defaultCanvas)()
  if (canvas) { canvas.width = ATLAS_SIZE; canvas.height = ATLAS_SIZE }
  const ctx = ((canvas as HTMLCanvasElement | null)?.getContext('2d') ?? null) as Ctx | null
  const texture = canvas && ctx ? new THREE.CanvasTexture(canvas as HTMLCanvasElement) : undefined
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace
    // three.js clamps this to what the GPU offers: the smaller of 4 and the renderer's maximum.
    texture.anisotropy = 4
    texture.generateMipmaps = true
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.magFilter = THREE.LinearFilter
  }
  const faceMaterial = new THREE.MeshLambertMaterial({map: texture ?? null, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2})
  // Zero daytime glow; early dusk fade-in + restrained ~5900K cool-white backlit lightbox at night (zero blow-out under 1.45x exposure).
  faceMaterial.onBeforeCompile = shader => {
    shareAtmosphere(shader)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += pow(diffuseColor.rgb, vec3(1.22)) * vec3(0.92, 0.95, 0.98) * smoothstep(0.06, 0.72, uNight) * 0.33;')
  }
  faceMaterial.customProgramCacheKey = () => 'guilinol-bus-stop-lightbox-night'
  const faces = new THREE.Mesh(faceGeometry, faceMaterial)
  faces.name = 'G2 bus stop names'
  for (const item of [mesh, faces]) {
    item.visible = false
    // A few dozen stops across the town and vertex ranges that come and go: bounds would never be current.
    item.frustumCulled = false
    item.matrixAutoUpdate = false
    item.userData.noShadowCast = true
    // Nothing should pick these up as ground or as an obstacle by ray: verify audits ask for them by name.
    item.raycast = () => {}
    scene.add(item)
    mainDetail(item)
  }

  const readSimSeed = () => typeof options.simSeed === 'function' ? options.simSeed() : (options.simSeed ?? simRandom.seed)
  let lastSimSeed = readSimSeed()
  const osmanthusConfig: OsmanthusConfig = options.osmanthus
    ? {...options.osmanthus}
    : resolveOsmanthusConfig({simSeed: lastSimSeed, sessionNonce: sessionNonceOf()})
  const osmanthus = createOsmanthusSystem(mesh, osmanthusConfig)
  const shelterTemplates = new Map<string, Template>([
    [`${SHELTER_LENGTH}|${SHELTER_DEPTH}|${SHELTER_FRONT}|${SHELTER_OFFSET}`, shelter],
  ])
  const templateOf = (stop: BusStop) => {
    const dims = shelterDimsOf(stop)
    const key = `${dims.length}|${dims.depth}|${dims.front}|${dims.offset}`
    let tpl = shelterTemplates.get(key)
    if (!tpl) { tpl = shelterTemplate(dims); shelterTemplates.set(key, tpl) }
    return tpl
  }

  // A request that hangs counts as failed after 15 s, so the retries still run.
  const load = options.load ?? (() => fetch(BUS_STOPS_URL, {signal: AbortSignal.timeout(15_000)}).then(response => { if (!response.ok) throw Error(`bus stops: ${response.status}`); return response.json() }))
  let loadState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle', attempts = 0, retryAt = 0
  let index: StopIndex | undefined, excluded: string[] = []
  let slotOf = new Int16Array(0), distance = new Float64Array(0)
  const wanted: BusStop[] = []
  const atlas = new NameAtlas()
  const solids = new SolidGrid()
  let elapsed = 0, selectedAt = -Infinity, selectX = NaN, selectZ = NaN, cursor = 0, drawnBudget = 0, drawnCount = 0
  let atlasReady = false, textureDirty = false, uploadAt = 0, hidden = false
  let lastFocus: {x: number, z: number} | null = null

  const pool: Slot[] = Array.from({length: MAX_SHOWN}, (_, index): Slot => ({
    index, stop: null, state: 'waiting', shelter: 'off',
    px: new Float64Array(POINTS), pz: new Float64Array(POINTS), support: new Float64Array(POINTS).fill(NaN),
    drawn: new Array(POINTS).fill(undefined), drawnFor: new Float64Array(POINTS).fill(NaN), drawnAt: new Float64Array(POINTS), drawnSince: new Float64Array(POINTS).fill(-1),
    poleY: NaN, shelterY: NaN, feet: new Float64Array(4).fill(NaN), spread: NaN,
    looks: 0, wrong: 0, dueAt: 0, wants: false, distanceSq: 0, cell: -1, showsName: false, painted: false,
    local: [], solids: Array.from({length: 6}, () => ({x: 0, y: 0, z: 0, yaw: 0, halfWidth: 0, halfLength: 0, height: 0})), releases: new Array(6).fill(undefined),
  }))
  const scratch = {x: 0, z: 0}

  // ——— geometry ———

  function collapse(attribute: ReturnType<typeof dynamic>, start: number, count: number, itemSize: number) {
    attribute.attribute.array.fill(0, start * itemSize, (start + count) * itemSize)
    attribute.range(start * itemSize, count * itemSize)
  }

  /** Writes the pole and (when up) the shelter of a slot; collapses what is not drawn. */
  function writeSolid(slot: Slot) {
    const stop = slot.stop, start = slot.index * STRIDE
    if (!stop || slot.state !== 'drawn') { collapse(positions, start, STRIDE, 3); collapse(normals, start, STRIDE, 3); return }
    const p = positions.attribute.array as Float32Array, n = normals.attribute.array as Float32Array
    const {x, z, tx, tz, nx, nz} = stop
    let o = start * 3
    for (let v = 0, i = 0; v < pole.count; v++, i += 3, o += 3) {
      const lx = pole.position[i], ly = pole.position[i + 1], lz = pole.position[i + 2]
      p[o] = x + lx * tx + lz * nx; p[o + 1] = slot.poleY + ly; p[o + 2] = z + lx * tz + lz * nz
      const ax = pole.normal[i], az = pole.normal[i + 2]
      n[o] = ax * tx + az * nx; n[o + 1] = pole.normal[i + 1]; n[o + 2] = ax * tz + az * nz
    }
    if (slot.shelter === 'up') {
      const tpl = templateOf(stop)
      const side = stop.side, low = Math.min(slot.feet[0], slot.feet[1], slot.feet[2], slot.feet[3])
      for (let t = 0; t < tpl.count; t += 3) for (let k = 0; k < 3; k++) {
        // Mirrored for side −1: x flips, so each triangle is written the other way round to stay front-facing.
        const v = t + (side > 0 ? k : k === 0 ? 0 : 3 - k), i = v * 3
        const lx = tpl.position[i] * side, lz = tpl.position[i + 2], tag = tpl.tag[v]
        const y = tag === TAG_NONE ? slot.shelterY + tpl.position[i + 1] : (tag === TAG_LOW ? low : slot.feet[tag]) - BURIED
        p[o] = x + lx * tx + lz * nx; p[o + 1] = y; p[o + 2] = z + lx * tz + lz * nz
        const ax = tpl.normal[i] * side, az = tpl.normal[i + 2]
        n[o] = ax * tx + az * nx; n[o + 1] = tpl.normal[i + 1]; n[o + 2] = ax * tz + az * nz
        o += 3
      }
    } else { p.fill(0, o, o + shelter.count * 3); n.fill(0, o, o + shelter.count * 3) }
    positions.range(start * 3, STRIDE * 3)
    normals.range(start * 3, STRIDE * 3)
  }

  /** Corners of one textured quad (bottom-left, bottom-right, top-right, top-left as seen) in the stop frame. */
  function writeQuad(slot: Slot, quad: number, along: number[], up: number[], out: number[], normalAlong: number, normalOut: number) {
    const stop = slot.stop!, base = slot.index * QUADS * QUAD_VERTS + quad * QUAD_VERTS
    const p = facePositions.attribute.array as Float32Array, n = faceNormals.attribute.array as Float32Array
    for (let corner = 0; corner < 4; corner++) {
      const o = (base + corner) * 3
      toWorld(stop, along[corner], out[corner], scratch)
      p[o] = scratch.x; p[o + 1] = up[corner]; p[o + 2] = scratch.z
      n[o] = normalAlong * stop.tx + normalOut * stop.nx; n[o + 1] = 0; n[o + 2] = normalAlong * stop.tz + normalOut * stop.nz
    }
  }

  const FACE_X = SIGN_THICK / 2 + FACE_LIFT
  const FACE_OUT0 = SIGN_OUT0 - SIGN_FRAME, FACE_OUT1 = SIGN_OUT1 + SIGN_FRAME
  const FACE_Y0 = SIGN_BOTTOM + SIGN_FRAME, FACE_Y3 = SIGN_BOTTOM + SIGN_HEIGHT - SIGN_FRAME
  const FACE_Y1 = FACE_Y0 + SIGN_FACE_HEIGHT * SIGN_FOOT, FACE_Y2 = FACE_Y3 - SIGN_FACE_HEIGHT * SIGN_HEADER
  const BANDS = [[FACE_Y2, FACE_Y3], [FACE_Y1, FACE_Y2], [FACE_Y0, FACE_Y1]]
  const along4 = [0, 0, 0, 0], up4 = [0, 0, 0, 0], out4 = [0, 0, 0, 0]

  function writeFaces(slot: Slot) {
    const start = slot.index * QUADS * QUAD_VERTS
    if (!slot.stop || slot.state !== 'drawn') { collapse(facePositions, start, QUADS * QUAD_VERTS, 3); return }
    for (let face = 0; face < 2; face++) {
      // Face +t is read from +t: its right hand points along −n, away from the pole; face −t the other way.
      const sign = face === 0 ? 1 : -1, left = face === 0 ? FACE_OUT0 : FACE_OUT1, right = face === 0 ? FACE_OUT1 : FACE_OUT0
      for (let band = 0; band < 3; band++) {
        const [y0, y1] = BANDS[band]
        along4.fill(sign * FACE_X)
        up4[0] = up4[1] = slot.poleY + y0; up4[2] = up4[3] = slot.poleY + y1
        out4[0] = out4[3] = left; out4[1] = out4[2] = right
        writeQuad(slot, face * 3 + band, along4, up4, out4, sign, 0)
      }
    }
    if (slot.shelter === 'up') {
      const dims = shelterDimsOf(slot.stop)
      const lenScale = dims.length / SHELTER_LENGTH
      const roofOverhang = dims.compact ? OSMANTHUS_ROOF_COMPACT_OVERHANG : ROOF_OVERHANG
      const fasciaOut = dims.front + roofOverhang + .03
      const backZ = dims.back + .07
      const centre = slot.stop.side * dims.offset, half = (FASCIA_TEXT_WIDTH * lenScale) / 2, y0 = slot.shelterY + FASCIA_BOTTOM + .025
      along4[0] = along4[3] = centre - half; along4[1] = along4[2] = centre + half
      up4[0] = up4[1] = y0; up4[2] = up4[3] = y0 + FASCIA_TEXT_HEIGHT
      out4.fill(fasciaOut + FACE_LIFT)
      writeQuad(slot, 6, along4, up4, out4, 0, 1)

      // 3-bay back lightboxes facing carriageway (+n), 2 mm proud of the back panel housing (zero allocation)
      const lbOut = backZ + PANEL_THICK / 2 + FACE_LIFT
      const lbY0 = slot.shelterY + SHELTER_LIGHTBOX_Y0, lbY1 = lbY0 + SHELTER_LIGHTBOX_H
      up4[0] = up4[1] = lbY0; up4[2] = up4[3] = lbY1
      out4.fill(lbOut)
      const sideOff = SHELTER_SIDE_LB_OFF * lenScale
      const sideHw = (SHELTER_SIDE_LB_W * lenScale) / 2, midHw = (SHELTER_MID_LB_W * lenScale) / 2
      along4[0] = along4[3] = centre - sideOff - sideHw; along4[1] = along4[2] = centre - sideOff + sideHw
      writeQuad(slot, 7, along4, up4, out4, 0, 1)
      along4[0] = along4[3] = centre - midHw; along4[1] = along4[2] = centre + midHw
      writeQuad(slot, 8, along4, up4, out4, 0, 1)
      along4[0] = along4[3] = centre + sideOff - sideHw; along4[1] = along4[2] = centre + sideOff + sideHw
      writeQuad(slot, 9, along4, up4, out4, 0, 1)
    } else (facePositions.attribute.array as Float32Array).fill(0, (start + 6 * QUAD_VERTS) * 3, (start + QUADS * QUAD_VERTS) * 3)
    facePositions.range(start * 3, QUADS * QUAD_VERTS * 3)
    faceNormals.range(start * 3, QUADS * QUAD_VERTS * 3)
  }

  function setUvCoords(slot: Slot, quad: number, u0: number, v0: number, u1: number, v1: number) {
    const uv = faceUvs.attribute.array as Float32Array
    const o = (slot.index * QUADS * QUAD_VERTS + quad * QUAD_VERTS) * 2
    uv[o] = u0; uv[o + 1] = v0; uv[o + 2] = u1; uv[o + 3] = v0; uv[o + 4] = u1; uv[o + 5] = v1; uv[o + 6] = u0; uv[o + 7] = v1
  }

  function setUv(slot: Slot, quad: number, rect: Rect, inset: number) {
    const [u0, v0, u1, v1] = uvOf(rect, inset)
    setUvCoords(slot, quad, u0, v0, u1, v1)
  }

  /** Points the slot's faces at its painted Guilin bus sign, fascia, and 3-bay shelter lightboxes. */
  function writeUvs(slot: Slot) {
    const named = slot.cell >= 0 && slot.showsName
    const cardRect = named ? flagCellRect(slot.cell) : ICON_RECT
    // Seamless 3-band slices of the single 240×340 full Guilin sign cell (0 px inset on internal seams)
    const r0 = flagBandRect(cardRect, 0), r1 = flagBandRect(cardRect, 1), r2 = flagBandRect(cardRect, 2)
    const uv0 = uvOfEdges(r0, .5, .5, .5, 0)
    const uv1 = uvOfEdges(r1, .5, 0, .5, 0)
    const uv2 = uvOfEdges(r2, .5, 0, .5, .5)
    for (let face = 0; face < 2; face++) {
      setUvCoords(slot, face * 3, uv0[0], uv0[1], uv0[2], uv0[3])
      setUvCoords(slot, face * 3 + 1, uv1[0], uv1[1], uv1[2], uv1[3])
      setUvCoords(slot, face * 3 + 2, uv2[0], uv2[1], uv2[2], uv2[3])
    }
    setUv(slot, 6, named ? fasciaCellRect(slot.cell) : SWATCH_BLUE, named ? .5 : 16)
    setUv(slot, 7, SHELTER_SCENIC_RECT, 1)
    setUv(slot, 8, cardRect, 1)
    setUv(slot, 9, SHELTER_SMART_RECT, 1)
    faceUvs.range(slot.index * QUADS * QUAD_VERTS * 2, QUADS * QUAD_VERTS * 2)
  }

  // ——— the 2048×2048 Guilin bus-sign & shelter lightbox atlas ———

  function drawGuilinEmblem(c: Ctx, cx: number, cy: number, r: number) {
    c.fillStyle = C_GREEN
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill()
    c.fillStyle = '#ffffff'
    c.beginPath(); c.arc(cx, cy, r * .76, 0, Math.PI * 2); c.fill()
    c.fillStyle = C_RED
    roundRect(c, cx - r * .72, cy - r * .44, r * 1.44, r * .88, r * .42); c.fill()
    fitText(c, 'BUS', cx, cy + r * .24, r * .58, r * 1.26, '#ffffff')
  }

  function drawMiniQr(c: Ctx, x: number, y: number, sz: number) {
    c.fillStyle = '#ffffff'; c.fillRect(x, y, sz, sz)
    c.strokeStyle = '#9aa3ac'; c.lineWidth = 1; c.strokeRect(x + .5, y + .5, sz - 1, sz - 1)
    const u = Math.max(2, Math.floor(sz / 7))
    c.fillStyle = C_INK
    for (const [fx, fy] of [[0, 0], [4, 0], [0, 4]]) {
      c.fillRect(x + 2 + fx * u, y + 2 + fy * u, u * 2.2, u * 2.2)
      c.fillStyle = '#ffffff'; c.fillRect(x + 2 + (fx + .45) * u, y + 2 + (fy + .45) * u, u * 1.2, u * 1.2)
      c.fillStyle = C_INK
    }
    for (const [gx, gy] of [[3, 1], [3, 3], [4, 3], [5, 4], [3, 5], [5, 5], [4, 6]]) {
      c.fillRect(x + 2 + gx * u, y + 2 + gy * u, u - .5, u - .5)
    }
  }

  function drawFritBox(c: Ctx, r: Rect, bw: number, bg: string) {
    c.fillStyle = C_FRIT; c.fillRect(r.x, r.y, r.w, r.h)
    const ix = r.x + bw, iy = r.y + bw, iw = r.w - bw * 2, ih = r.h - bw * 2
    c.fillStyle = bg; c.fillRect(ix, iy, iw, ih)
    c.fillStyle = '#484f57'
    for (let dx = ix + 2; dx < ix + iw - 2; dx += 6) {
      c.fillRect(dx, iy, 2, 2); c.fillRect(dx, iy + ih - 2, 2, 2)
    }
    for (let dy = iy + 2; dy < iy + ih - 2; dy += 6) {
      c.fillRect(ix, dy, 2, 2); c.fillRect(ix + iw - 2, dy, 2, 2)
    }
    return {x: ix + 4, y: iy + 4, w: iw - 8, h: ih - 8}
  }

  function paintScenicLightbox(c: Ctx, r: Rect) {
    const inner = drawFritBox(c, r, 7, '#d5dbd8')
    const {x, y, w, h} = inner
    // Layered rice-paper sky & calm Li River bands (low-saturation outdoor misty Guilin palette)
    const skyBands = ['#d8dedb', '#d3dadb', '#cdd6d9', '#c7d2d5', '#c2ced2']
    const skyH = h * .69
    for (let i = 0; i < skyBands.length; i++) {
      c.fillStyle = skyBands[i]
      c.fillRect(x, y + skyH * i / skyBands.length, w, skyH / skyBands.length + 1)
    }
    c.fillStyle = '#c1cfd1'; c.fillRect(x, y + skyH, w, h - skyH)
    c.fillStyle = '#b9c9cc'; c.fillRect(x, y + skyH + (h - skyH) * .45, w, (h - skyH) * .55)

    // Soft warm sun glow behind distant karst peaks
    c.fillStyle = 'rgba(228, 214, 188, 0.28)'
    c.beginPath(); c.arc(x + w * .72, y + h * .34, h * .14, 0, Math.PI * 2); c.fill()

    // 3 ink-wash Guilin karst ridge layers
    const drawKarst = (pts: [number, number][], fill: string) => {
      c.fillStyle = fill
      c.beginPath()
      c.moveTo(x, y + skyH)
      for (const [px, py] of pts) c.lineTo(x + w * px, y + h * py)
      c.lineTo(x + w, y + skyH)
      c.closePath()
      c.fill()
    }
    drawKarst([[0, .58], [.10, .44], [.21, .52], [.34, .39], [.48, .53], [.61, .36], [.76, .46], [.89, .38], [1, .54]], '#a5b5b8')
    drawKarst([[0, .64], [.14, .52], [.28, .61], [.44, .47], [.58, .58], [.73, .45], [.86, .56], [1, .49]], '#7b9296')
    // Foreground Elephant Trunk Hill silhouette on right
    drawKarst([[.54, .69], [.63, .55], [.72, .48], [.80, .50], [.86, .60], [.93, .54], [1, .69]], '#4f686c')
    // Water-Moon Cave arch under Elephant Trunk Hill
    c.fillStyle = '#d1dbda'
    c.beginPath(); c.arc(x + w * .80, y + skyH, 13, Math.PI, 0); c.fill()
    // Subtle reflection in Li River
    c.fillStyle = 'rgba(78, 102, 106, 0.22)'
    c.fillRect(x + w * .58, y + skyH + 3, w * .34, 14)
    c.fillRect(x + w * .64, y + skyH + 20, w * .22, 8)
    // Sun & Moon Twin Pagodas slender silhouettes
    for (const [pf, ph, pcol] of [[.50, 32, '#a89264'], [.54, 25, '#8c99a0']] as const) {
      const px = x + w * pf, py = y + skyH
      c.fillStyle = pcol
      for (let t = 0; t < 4; t++) {
        const tw = 9 - t * 1.6, ty = py - ph * (t + 1) / 4
        c.fillRect(px - tw / 2, ty, tw, ph / 4)
        c.fillRect(px - tw * .8, ty + 1, tw * 1.6, 1.5)
      }
    }
    // Single bamboo raft on calm river
    c.fillStyle = '#384c4f'
    c.fillRect(x + w * .34, y + h * .79, 34, 2.5)
    c.fillRect(x + w * .40, y + h * .79 - 11, 2, 11)

    // Editorial Guilin title + vermilion seal
    fitText(c, '桂林山水甲天下', x + w * .33, y + 54, 30, w * .60, '#243538')
    roundRect(c, x + w * .65, y + 29, 26, 26, 3); c.fillStyle = C_RED; c.fill()
    fitText(c, '桂林', x + w * .65 + 13, y + 46, 11, 22, '#ffffff')
    c.fillStyle = '#678488'; c.fillRect(x + 22, y + 66, 180, 1.5)
    fitText(c, '绿色公交 · 文明出行', x + w * .28, y + 90, 16, w * .52, '#3b565c')
    fitText(c, 'GUILIN PUBLIC TRANSIT', x + w * .28, y + 110, 10.5, w * .52, '#62797e')
    drawGuilinEmblem(c, x + 36, y + h - 28, 14)
    fitText(c, '桂林公交集团 · 公益宣传', x + 132, y + h - 23, 12, 168, '#32484d')
  }

  function paintSmartLightbox(c: Ctx, r: Rect) {
    c.fillStyle = '#3d434b'; c.fillRect(r.x, r.y, r.w, r.h)
    const inner = drawFritBox(c, {x: r.x + 4, y: r.y + 4, w: r.w - 8, h: r.h - 8}, 6, '#dbe2e8')
    const {x, y, w, h} = inner
    // Top single-color red LED ticker bar (muted outdoor LED contrast)
    c.fillStyle = '#191e23'; c.fillRect(x, y, w, 34)
    fitText(c, '欢迎乘坐桂林公交 · 扫码查本站实时到站', x + w / 2, y + 23, 14.5, w - 16, '#c44a46')
    // Transit blue citywide smart transit guide header (universal across all shelters, never conflicts with stop routes)
    c.fillStyle = C_BLUE; c.fillRect(x, y + 38, w, 44)
    drawGuilinEmblem(c, x + 26, y + 60, 14)
    fitText(c, '桂林城区骨干换乘与智慧出行指南', x + w * .55, y + 57, 16.5, w - 68, '#eaeef2')
    fitText(c, 'GUILIN CITYWIDE TRANSIT GUIDE & LIVE QR', x + w * .55, y + 74, 9.5, w - 68, '#c2d4e4')

    // 4 citywide trunk corridor quick-reference cards (clearly labeled as citywide network, zero stop mismatch)
    const corridors: [string, boolean, string, string, string][] = [
      ['1·100路', false, '南北主轴 · 桂林北站—十字街—桂林站', '南北干线', C_BLUE],
      ['11路', true, '敬老爱老示范线 · 七星公园—万福广场', '双层观光', C_SENIOR],
      ['2·16路', false, '两江四湖景区环线 · 叠彩山—象山公园', '景区专线', C_GREEN],
      ['10·91路', false, '东西横轴 · 联达广场—解放桥—电子科大', '东西干线', C_BLUE],
    ]
    const listY = y + 90, rowH = 44, gap = 6
    for (let i = 0; i < corridors.length; i++) {
      const [code, senior, info, tag, tagCol] = corridors[i]
      const ry = listY + i * (rowH + gap)
      c.fillStyle = '#e8edf2'; roundRect(c, x + 4, ry, w - 8, rowH, 5); c.fill()
      c.strokeStyle = '#cbd5df'; c.lineWidth = 1; c.stroke()
      c.fillStyle = senior ? C_SENIOR : C_BLUE
      roundRect(c, x + 10, ry + 6, 72, rowH - 12, 4); c.fill()
      fitText(c, code, x + 46, ry + 28, 15.5, 64, senior ? C_GOLD : '#ffffff')
      fitText(c, info, x + 216, ry + 27, 12.5, 240, C_INK)
      c.fillStyle = tagCol; roundRect(c, x + w - 86, ry + 10, 74, rowH - 20, 4); c.fill()
      fitText(c, tag, x + w - 49, ry + 26.5, 11.5, 68, senior ? C_GOLD : '#ffffff')
    }
    // Bottom QR & service strip
    const fy = y + h - 60
    c.fillStyle = '#d4dde6'; c.fillRect(x, fy, w, 60)
    drawMiniQr(c, x + 12, fy + 8, 44)
    drawMiniQr(c, x + 64, fy + 8, 44)
    fitText(c, '微信扫码 · 查本站实时到站 / 乘车码', x + 265, fy + 26, 14.5, 290, C_BLUE)
    fitText(c, '统一票价2元/人次 · 服务热线 3860887 / 3860897', x + 265, fy + 48, 11.5, 290, C_INK)
  }

  function paintGuilinSignCard(c: Ctx, r: Rect, stop: BusStop | null, routes: StopRouteInfo[]) {
    const inner = drawFritBox(c, r, 5, C_PAPER)
    const {x, y, w} = inner
    // Top header band matches exact physical SIGN_HEADER (28% of full cell)
    const hdrH = r.h * SIGN_HEADER - 9
    c.fillStyle = C_HDR_BG; c.fillRect(x, y, w, hdrH)
    c.strokeStyle = C_HDR_LN; c.lineWidth = 1.5; c.strokeRect(x + .5, y + .5, w - 1, hdrH - 1)
    drawGuilinEmblem(c, x + 20, y + 20, 12)
    fitText(c, '桂林公交', x + 56, y + 19, 10.5, 48, C_BLUE)
    fitText(c, '热线 3860887', x + w - 38, y + 19, 9.5, 70, C_MUTED)

    if (stop?.name) {
      const layout = layoutFlagName(stop.name, stop.en)
      const nameTop = y + 28
      if (layout.lines.length === 1) {
        const px = Math.min(25, 25 * layout.lines[0].size)
        fitText(c, layout.lines[0].text, x + w / 2, nameTop + 26, px, w - 12, C_RED)
        if (layout.sub) fitText(c, layout.sub.text, x + w / 2, nameTop + 42, 11.5, w - 14, C_RED_EN)
        else if (layout.en) fitText(c, layout.en.text, x + w / 2, nameTop + 42, 10, w - 14, C_RED_EN)
      } else {
        const px = Math.min(17.5, 19.5 * layout.lines[0].size)
        fitText(c, layout.lines[0].text, x + w / 2, nameTop + 17, px, w - 12, C_RED)
        fitText(c, layout.lines[1].text, x + w / 2, nameTop + 35, px, w - 12, C_RED)
        if (layout.sub) fitText(c, layout.sub.text, x + w / 2, nameTop + 49, 9.5, w - 14, C_RED_EN)
        else if (layout.en) fitText(c, layout.en.text, x + w / 2, nameTop + 49, 9, w - 14, C_RED_EN)
      }
      fitText(c, '公交优先 · 绿色出行 · 文明乘车', x + w / 2, y + hdrH - 5, 9, w - 12, C_INK)
    } else {
      fitText(c, '桂林公交站', x + w / 2, y + 54, 22, w - 16, C_RED)
      fitText(c, 'GUILIN BUS STOP', x + w / 2, y + 73, 10, w - 16, C_RED_EN)
    }

    // Middle route section (62% of full cell)
    const midY = r.y + r.h * SIGN_HEADER + 3
    const footY = r.y + r.h * (1 - SIGN_FOOT)
    const midH = footY - midY - 4
    if (routes.length > 0) {
      const shown = routes.slice(0, 4)
      const gap = 4
      const cardH = Math.min(54, Math.floor((midH - gap * (shown.length - 1)) / shown.length))
      const startY = midY + Math.max(0, Math.floor((midH - (cardH * shown.length + gap * (shown.length - 1))) / 2))
      for (let i = 0; i < shown.length; i++) {
        const rt = shown[i], cy = startY + i * (cardH + gap)
        c.fillStyle = '#e4e9ee'; c.fillRect(x, cy, w, cardH)
        c.strokeStyle = '#c8d0d8'; c.lineWidth = 1; c.strokeRect(x + .5, cy + .5, w - 1, cardH - 1)
        const stripH = Math.max(16, Math.round(cardH * .40))
        c.fillStyle = rt.isSenior ? C_SENIOR : C_BLUE
        c.fillRect(x, cy, w, stripH)
        // Route number + destination + hours
        fitText(c, rt.code, x + 28, cy + stripH * .76, Math.min(14.5, stripH * .72), 50, rt.isSenior ? C_GOLD : '#ffffff')
        fitText(c, `往${rt.end}`, x + 114, cy + stripH * .72, 10, 104, '#ffffff')
        fitText(c, rt.hours, x + w - 28, cy + stripH * .72, 8, 52, rt.isSenior ? C_GOLD : '#d2e4f4')
        // Mini Guilin stop sequence bar with white-fill thin-red-frame current-stop highlight
        const n = Math.max(1, rt.stops.length)
        const colW = (w - 8) / n
        const barY = cy + stripH + 2, barH = cardH - stripH - 4
        c.fillStyle = '#d8dfe6'; c.fillRect(x + 8, barY + barH * .25, w - 16, 1.5)
        for (let k = 0; k < n; k++) {
          const sx = x + 4 + (k + .5) * colW
          const isCur = k === rt.curIdx
          if (isCur) {
            c.fillStyle = '#ffffff'; c.fillRect(sx - colW * .44, barY + 1, colW * .88, barH - 2)
            c.strokeStyle = C_RED; c.lineWidth = 1.4; c.strokeRect(sx - colW * .44, barY + 1, colW * .88, barH - 2)
          }
          c.fillStyle = isCur ? C_RED : C_BLUE
          c.beginPath(); c.arc(sx, barY + barH * .25, isCur ? 2.8 : 2, 0, Math.PI * 2); c.fill()
          // Display full Guilin station name (no arbitrary 3-char truncation); strip only parenthetical suffix if very long
          const rawLbl = rt.stops[k]
          const lbl = rawLbl.length > 6 ? splitName(rawLbl).main : rawLbl
          fitText(c, lbl, sx, barY + barH - 3, isCur ? 9.5 : 8.5, colW - 3, isCur ? C_RED : C_INK)
        }
      }
    } else {
      // Clean Guilin transit emblem card when no baked trunk route stops at this OSM row
      drawGuilinEmblem(c, x + w / 2, midY + midH * .34, 28)
      fitText(c, stop?.name || '桂林公交', x + w / 2, midY + midH * .64, 18, w - 18, C_BLUE)
      fitText(c, '请有序排队 · 文明乘车', x + w / 2, midY + midH * .78, 11.5, w - 18, C_MUTED)
      fitText(c, '服务热线：3860887 / 3860897', x + w / 2, midY + midH * .90, 10, w - 18, C_INK)
    }

    // Bottom Guilin crimson direction arrow + 2-yuan fare strip (exact SIGN_FOOT = 10%, replaces old plain orange band)
    const fh = r.y + r.h - footY - 6
    c.fillStyle = '#e2e7ec'; c.fillRect(x, footY, w, fh)
    c.fillStyle = '#d4dce2'; c.fillRect(x, footY, w, 1)
    fitText(c, '开往方向', x + 28, footY + fh * .45, 9.5, 48, C_RED)
    // Solid crimson right-pointing transit arrow
    const ay = footY + fh * .36
    c.fillStyle = C_RED
    c.fillRect(x + 54, ay - 1.5, w - 66, 3)
    c.beginPath(); c.moveTo(x + w - 6, ay); c.lineTo(x + w - 18, ay - 4.5); c.lineTo(x + w - 15, ay); c.lineTo(x + w - 18, ay + 4.5); c.closePath(); c.fill()
    const extra = routes.length > 4 ? `等${routes.length}条线 · ` : ''
    fitText(c, `${extra}票价2元 · 刷卡/扫码乘车`, x + w / 2, footY + fh - 3, 9, w - 10, C_MAGENTA)
  }

  function paintBase() {
    atlasReady = true
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = C_FRIT; ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE)
    ctx.fillStyle = C_BLUE; ctx.fillRect(0, fasciaCellRect(0).y, ATLAS_SIZE, 1656 - fasciaCellRect(0).y)
    ctx.fillStyle = C_BLUE; ctx.fillRect(SWATCH_BLUE.x, SWATCH_BLUE.y, SWATCH_BLUE.w, SWATCH_BLUE.h)
    paintGuilinSignCard(ctx, ICON_RECT, null, [])
    paintScenicLightbox(ctx, SHELTER_SCENIC_RECT)
    paintSmartLightbox(ctx, SHELTER_SMART_RECT)
    textureDirty = true
  }

  function paintName(slot: Slot) {
    const stop = slot.stop!, cell = slot.cell
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      const routes = routesForStop(stop)
      paintGuilinSignCard(ctx, flagCellRect(cell), stop, routes)

      // Shelter front eave Guilin cobalt-blue station fascia (512 × 36)
      const band = fasciaCellRect(cell), line = layoutFasciaName(stop.name)
      ctx.fillStyle = C_BLUE; ctx.fillRect(band.x, band.y, band.w, band.h)
      ctx.fillStyle = '#b4cde6'; ctx.fillRect(band.x, band.y + 1, band.w, 1.5); ctx.fillRect(band.x, band.y + band.h - 2.5, band.w, 1.5)
      drawGuilinEmblem(ctx, band.x + 22, band.y + band.h / 2, 11)
      fitText(ctx, '桂林公交', band.x + 58, band.y + band.h / 2 + 4.5, 12, 52, '#d2e6fa')
      if (line) {
        const px = band.h * .68 * line.size
        fitText(ctx, line.text, band.x + band.w * .50, band.y + band.h / 2 + px * .36, px, band.w * .52, '#ffffff')
      }
      if (routes.length) {
        const badges = `${routes.slice(0, 4).map(r => r.code.replace('路', '')).join('·')}路`
        const hasSenior = routes.some(r => r.isSenior)
        ctx.fillStyle = hasSenior ? C_SENIOR : '#386992'
        roundRect(ctx, band.x + band.w - 116, band.y + 6, 108, band.h - 12, 4); ctx.fill()
        fitText(ctx, badges, band.x + band.w - 62, band.y + band.h / 2 + 4.5, 12, 100, hasSenior ? C_GOLD : '#eaeef2')
      }
      textureDirty = true
    }
    atlas.markPainted(cell, stop.key)
    // Without a texture there is nothing to wait for.
    if (texture) slot.painted = true
    else { slot.showsName = true; writeUvs(slot) }
  }

  // ——— heights ———

  const pointsOf = (slot: Slot) => slot.stop?.shelter ? POINTS : 1

  function baseOf(slot: Slot, point: number) {
    const drawn = slot.drawn[point], support = slot.support[point]
    return typeof drawn === 'number' && Math.abs(drawn - support) <= HEIGHT_BAND ? drawn : support
  }

  function wantsDrawn(slot: Slot, point: number) {
    if (Number.isNaN(slot.support[point])) return false
    return slot.drawn[point] === undefined || Math.abs(slot.support[point] - slot.drawnFor[point]) > SAME_HEIGHT || elapsed - slot.drawnAt[point] >= DRAWN_RECHECK
  }

  /** Drawn-ground readings for the slot's points that need one, while the frame has any left. */
  function readDrawn(slot: Slot) {
    slot.wants = false
    if (!drawnAt) return
    for (let point = 0; point < pointsOf(slot); point++) {
      if (!wantsDrawn(slot, point)) continue
      if (drawnBudget <= 0) { slot.wants = true; return }
      drawnBudget--
      let value = drawnAt(slot.px[point], slot.pz[point], slot.support[point])
      if (value === undefined) {
        if (slot.drawnSince[point] < 0) slot.drawnSince[point] = elapsed
        if (elapsed - slot.drawnSince[point] < DRAWN_WAIT) { slot.wants = true; return }
        value = slot.drawn[point] === undefined ? null : slot.drawn[point]
      }
      slot.drawnSince[point] = -1
      slot.drawn[point] = value
      slot.drawnFor[point] = slot.support[point]
      slot.drawnAt[point] = elapsed
    }
  }

  /** Bases from the readings; true when anything drawn moved (the slot is then written again). */
  function settle(slot: Slot) {
    const stop = slot.stop!
    let moved = false
    const poleY = baseOf(slot, 0)
    if (slot.state !== 'drawn' || Math.abs(poleY - slot.poleY) > SAME_HEIGHT) moved = true
    slot.poleY = poleY
    let next: ShelterState = 'off'
    if (stop.shelter) {
      let read = true
      for (let k = 1; k < POINTS; k++) if (Number.isNaN(slot.support[k])) read = false
      if (!read) next = slot.shelter === 'up' ? 'up' : 'waiting'
      else {
        for (let k = 0; k < 4; k++) {
          const y = baseOf(slot, k + 1)
          if (!(Math.abs(y - slot.feet[k]) <= SAME_HEIGHT)) moved = true
          slot.feet[k] = y
        }
        const {base, spread, ok} = shelterBase(slot.feet)
        slot.spread = spread
        next = ok ? 'up' : 'skipped'
        if (ok && !(Math.abs(base - slot.shelterY) <= SAME_HEIGHT)) moved = true
        if (ok) slot.shelterY = base
      }
    }
    if (next !== slot.shelter) moved = true
    slot.shelter = next
    return moved
  }

  /** Stops written this frame; where the catch-up readings carry on next frame. */
  let stood = 0, wantsCursor = 0

  function stand(slot: Slot) {
    const stop = slot.stop!
    stood++
    if (slot.state !== 'drawn') { slot.state = 'drawn'; drawnCount++ }
    writeSolid(slot)
    writeFaces(slot)
    for (let i = 0; i < slot.releases.length; i++) { slot.releases[i]?.(); slot.releases[i] = undefined }
    // From the lower of drawn base and collider up to the full height above the higher, as the bollards.
    const support = slot.support[0], poleSolid = slot.solids[0], local = slot.local
    let low = Math.min(slot.poleY, support)
    Object.assign(poleSolid, {x: stop.x, z: stop.z, y: low, yaw: stop.yaw, halfWidth: local[0].halfAlong, halfLength: local[0].halfOut, height: POLE_HEIGHT + Math.abs(slot.poleY - support)})
    slot.releases[0] = solids.add(poleSolid)
    if (slot.shelter !== 'up') {
      osmanthus.syncSlot(slot.index, stop, slot.poleY, slot.shelterY, false, slot.poleY)
      return
    }
    low = Infinity
    for (let k = 0; k < 4; k++) low = Math.min(low, slot.feet[k], slot.support[k + 1])
    for (let i = 1; i < local.length; i++) {
      const part = local[i], solid = slot.solids[i]
      toWorld(stop, part.along, part.out, scratch)
      Object.assign(solid, {x: scratch.x, z: scratch.z, y: low, yaw: stop.yaw, halfWidth: part.halfAlong, halfLength: part.halfOut, height: slot.shelterY - low + part.height})
      slot.releases[i] = solids.add(solid)
    }
    osmanthus.syncSlot(slot.index, stop, slot.poleY, slot.shelterY, true, slot.feet[3])
  }

  function lookAt(slot: Slot) {
    const stop = slot.stop!
    const walked = groundAt(stop.x, stop.z, GROUND_REFERENCE, false)
    if (walked === undefined) { slot.dueAt = elapsed + RETRY; return }
    // The pole stands on the pavement like the columns: the walking collider. (The driving one reads the ground
    // under a pavement slab, 0.3 m down: a pole left there where nothing drawn can be read would be sunk.)
    const y = walked
    // A settled stop does not follow a reading far from where it stands (a tile reloading, a stray collider).
    if (slot.state === 'drawn' && slot.looks >= SETTLE_LOOKS && Math.abs(y - slot.support[0]) > HEIGHT_BAND) {
      slot.dueAt = elapsed + (++slot.wrong >= WRONG_SURFACE_LOOKS ? WRONG_SURFACE_RETRY : RETRY)
      return
    }
    slot.wrong = 0
    let moved = !(Math.abs(y - slot.support[0]) <= SAME_HEIGHT)
    slot.support[0] = y
    if (stop.shelter) for (let k = 0; k < 4; k++) {
      const foot = groundAt(slot.px[k + 1], slot.pz[k + 1], GROUND_REFERENCE, false)
      if (foot === undefined) continue
      // As the pole: a settled column does not follow one reading far from where it stands.
      if (slot.state === 'drawn' && slot.looks >= SETTLE_LOOKS && Math.abs(foot - slot.support[k + 1]) > HEIGHT_BAND) continue
      if (!(Math.abs(foot - slot.support[k + 1]) <= SAME_HEIGHT)) moved = true
      slot.support[k + 1] = foot
    }
    readDrawn(slot)
    if (settle(slot) || moved) { slot.looks = 1; stand(slot) }
    else slot.looks++
    const open = slot.shelter === 'waiting'
    slot.dueAt = elapsed + (open ? RETRY : slot.looks < SETTLE_LOOKS ? RECHECK : SETTLED_RECHECK)
  }

  // ——— which stops ———

  const isShown = (stop: BusStop) => slotOf[stop.id] >= 0

  function free(slot: Slot) {
    const stop = slot.stop!
    for (let i = 0; i < slot.releases.length; i++) { slot.releases[i]?.(); slot.releases[i] = undefined }
    if (stop.name) atlas.release(stop.key, elapsed)
    if (slot.state === 'drawn') drawnCount--
    slotOf[stop.id] = -1
    slot.stop = null
    slot.state = 'waiting'
    slot.painted = false
    writeSolid(slot)
    writeFaces(slot)
    osmanthus.clearSlot(slot.index)
  }

  function assign(slot: Slot, stop: BusStop) {
    slot.stop = stop
    slotOf[stop.id] = slot.index
    slot.state = 'waiting'
    slot.shelter = stop.shelter ? 'waiting' : 'off'
    slot.px[0] = stop.x; slot.pz[0] = stop.z
    const feet = shelterFeet(stop)
    for (let k = 0; k < 4; k++) { toWorld(stop, feet[k].along, feet[k].out, scratch); slot.px[k + 1] = scratch.x; slot.pz[k + 1] = scratch.z }
    slot.support.fill(NaN); slot.drawn.fill(undefined); slot.drawnFor.fill(NaN); slot.drawnAt.fill(0); slot.drawnSince.fill(-1)
    slot.poleY = slot.shelterY = slot.spread = NaN; slot.feet.fill(NaN)
    slot.looks = 0; slot.wrong = 0; slot.dueAt = 0; slot.wants = false
    slot.local = stopSolids(stop, stop.shelter)
    slot.cell = stop.name ? atlas.acquire(stop.key, elapsed) : -1
    // A cell painted but not sent yet (the canvas goes up at most twice a second) is shown with that upload.
    const had = atlas.isPainted(slot.cell, stop.key)
    slot.showsName = had && !(texture && textureDirty)
    slot.painted = had && !slot.showsName
    writeUvs(slot)
  }

  let mark = new Uint32Array(0), generation = 0

  /** The nearest stops around `focus`: drawn ones no longer among them are let go, new ones take a free slot. */
  function select(focus: {x: number, z: number}) {
    selectedAt = elapsed; selectX = focus.x; selectZ = focus.z
    generation = (generation + 1) >>> 0 || 1
    selectStops(index!, focus.x, focus.z, isShown, wanted, distance)
    for (let i = 0; i < wanted.length; i++) mark[wanted[i].id] = generation
    for (let i = 0; i < MAX_SHOWN; i++) { const slot = pool[i]; if (slot.stop && mark[slot.stop.id] !== generation) free(slot) }
    for (let i = 0; i < wanted.length; i++) {
      const stop = wanted[i]
      if (slotOf[stop.id] < 0) {
        let slot: Slot | undefined
        for (let j = 0; j < MAX_SHOWN && !slot; j++) if (!pool[j].stop) slot = pool[j]
        if (!slot) break
        assign(slot, stop)
      }
      pool[slotOf[stop.id]].distanceSq = distance[stop.id]
    }
  }

  function ready(parsed: {stops: BusStop[], excluded: string[]}) {
    index = new StopIndex(parsed.stops)
    excluded = parsed.excluded
    const rows = parsed.stops.reduce((most, stop) => Math.max(most, stop.id + 1), 0)
    slotOf = new Int16Array(rows).fill(-1)
    distance = new Float64Array(rows)
    mark = new Uint32Array(rows)
    loadState = 'ready'
  }

  function startLoad() {
    if (loadState !== 'idle' || elapsed < retryAt) return
    loadState = 'loading'
    attempts++
    let pending: Promise<unknown>
    try { pending = Promise.resolve(load()) } catch (error) { pending = Promise.reject(error) }
    pending.then(data => {
      const parsed = parseBusStops(data)
      if (!parsed) throw Error('bus stops: not a version 1 file')
      ready(parsed)
    }).catch(error => {
      if (attempts >= LOAD_ATTEMPTS) { loadState = 'failed'; console.warn('Bus stops unavailable', error) }
      else { loadState = 'idle'; retryAt = elapsed + LOAD_RETRY }
    })
  }

  function show() {
    const visible = drawnCount > 0 && !hidden
    mesh.visible = visible
    faces.visible = visible
  }

  return {
    mesh,
    faces,
    texture,
    /** Vertices per slot in `mesh` (pole and sign first, then the shelter); `faces` has `quads` quads per slot. */
    vertices: {stride: STRIDE, pole: pole.count, shelter: shelter.count, quads: QUADS},
    /** Loads the stops the first time; then keeps the nearest 24 around `focus` stood on the ground. */
    update(dt: number, focus: {x: number, z: number}) {
      elapsed += dt
      hidden = false
      if (!options.osmanthus) {
        const curSeed = readSimSeed()
        if (curSeed !== lastSimSeed) {
          lastSimSeed = curSeed
          Object.assign(osmanthusConfig, resolveOsmanthusConfig({simSeed: curSeed, sessionNonce: sessionNonceOf()}))
          for (const slot of pool) {
            if (slot.stop && slot.state === 'drawn') {
              writeFaces(slot)
              osmanthus.syncSlot(slot.index, slot.stop, slot.poleY, slot.shelterY, slot.shelter === 'up', slot.feet[3])
            }
          }
        }
      }
      if (loadState !== 'ready') { startLoad(); show(); return }
      lastFocus = focus
      let paints = NAMES_PER_FRAME
      if (!atlasReady) { paintBase(); paints-- }
      if (elapsed - selectedAt >= SELECT_EVERY || (focus.x - selectX) ** 2 + (focus.z - selectZ) ** 2 > SELECT_MOVE ** 2) select(focus)
      let budget = LANDS_PER_FRAME
      drawnBudget = DRAWN_PER_FRAME
      stood = 0
      for (let remaining = MAX_SHOWN; remaining > 0 && budget > 0; remaining--) {
        if (cursor >= MAX_SHOWN) cursor = 0
        const slot = pool[cursor++]
        if (!slot.stop || slot.dueAt > elapsed) continue
        budget--
        lookAt(slot)
      }
      // Stops whose drawn-ground readings did not fit last time: as many more as the frame has left.
      // They take turns (one still waiting for its tile does not keep the others from theirs), and a frame
      // writes no more stops than it lands.
      for (let i = 0; i < MAX_SHOWN && drawnBudget > 0 && stood < LANDS_PER_FRAME; i++) {
        if (wantsCursor >= MAX_SHOWN) wantsCursor = 0
        const slot = pool[wantsCursor++]
        if (!slot.stop || !slot.wants || Number.isNaN(slot.support[0])) continue
        readDrawn(slot)
        if (settle(slot)) { slot.looks = 1; slot.dueAt = elapsed + RECHECK; stand(slot) }
      }
      // One name a frame, nearest first.
      for (; paints > 0; paints--) {
        let best: Slot | undefined
        for (let i = 0; i < MAX_SHOWN; i++) { const slot = pool[i]; if (slot.stop && slot.cell >= 0 && !slot.showsName && !slot.painted && (!best || slot.distanceSq < best.distanceSq)) best = slot }
        if (!best) break
        paintName(best)
      }
      if (texture && textureDirty && elapsed >= uploadAt) {
        texture.needsUpdate = true; textureDirty = false; uploadAt = elapsed + UPLOAD_EVERY
        // The faces turn to their names in the frame the canvas goes up: never to a cell the GPU still has an older name in.
        for (let i = 0; i < MAX_SHOWN; i++) { const slot = pool[i]; if (slot.stop && slot.painted) { slot.painted = false; slot.showsName = true; writeUvs(slot) } }
      }
      show()
    },
    /** Stop parts near a point, for contact resolution. Hidden stops block nothing. */
    near(x: number, z: number, visit: (solid: Solid) => void) {
      if (mesh.visible) solids.near(x, z, visit)
    },
    /** Street traffic is switched off: the stops go with it. The next `update` shows them again. */
    hide() {
      hidden = true
      if (mesh.visible) mesh.visible = false
      if (faces.visible) faces.visible = false
    },
    probe(): BusStopProbe {
      const active = pool.filter(slot => slot.stop)
      const settledOf = (slot: Slot) => slot.state === 'drawn' && slot.looks >= SETTLE_LOOKS && slot.shelter !== 'waiting'
      return {
        load: loadState, attempts, total: index?.stops.length ?? 0, excluded: [...excluded],
        shown: active.length, drawn: drawnCount, settled: active.filter(settledOf).length,
        visible: mesh.visible, drawCalls: mesh.visible && drawnCount > 0 ? (faces.visible ? 2 : 1) : 0,
        meshes: [mesh.name, faces.name],
        atlas: {...atlas.occupancy(), texture: !!texture},
        focus: lastFocus && {x: lastFocus.x, z: lastFocus.z},
        stops: active.map(slot => {
          const stop = slot.stop!, drawn = slot.state === 'drawn', up = drawn && slot.shelter === 'up'
          return {
            key: stop.key, slot: slot.index, x: stop.x, z: stop.z, yaw: stop.yaw, side: stop.side, shelter: stop.shelter, shelterState: slot.shelter, name: stop.name,
            state: slot.state, y: drawn ? slot.poleY : null, support: drawn ? slot.support[0] : null, settled: settledOf(slot),
            spread: Number.isNaN(slot.spread) ? null : slot.spread, cell: slot.cell, named: slot.showsName,
            corners: stop.shelter ? [0, 1, 2, 3].map(k => ({
              x: slot.px[k + 1], z: slot.pz[k + 1], y: Number.isNaN(slot.feet[k]) ? null : slot.feet[k],
              support: Number.isNaN(slot.support[k + 1]) ? null : slot.support[k + 1], bottom: up ? slot.feet[k] - BURIED : null,
            })) : [],
            outline: stop.shelter ? shelterOutline(stop).map(corner => ({...toWorld(stop, corner.along, corner.out, {x: 0, z: 0})})) : [],
          }
        }),
      }
    },
    setVerifyShown(shown: boolean) {
      osmanthus.setVerifyShown(shown)
    },
    osmanthusStats: () => osmanthus.stats(),
    osmanthusConfig: () => ({...osmanthusConfig}),
  }
}
