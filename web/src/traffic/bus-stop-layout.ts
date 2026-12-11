// IDOK-399 stage 5b — bus stop signs and shelters: the pure part.
//
// No three.js, no DOM. `bus-stops.ts` draws what this works out; node tests import this file directly.
//
// The stops come from `public/street-furniture/bus-stops.json` (`pipeline/bus_stops.py`): one row per
// stop, `[x, z, yaw, shelter, side, name, en]`. `x, z` is the sign pole (0.6 m behind the kerb), `yaw`
// is three's `rotation.y` of the stop's own frame: local +X runs along the kerb (`t`), local +Z points
// at the carriageway (`n`). A shelter, where there is one, stands `side × 2.6 m` along `t` from the pole,
// its front 1.0 m behind the kerb, 4.2 m long and 1.5 m deep. Stops inside a building or with no lane
// within 8 m were dropped when the file was made.
import {SHIZIJIE_DECOR_EXCLUSION_POLY, pointInRelPoly, toShizijieRel} from '../shizijie-zone'
import {matchFixedOsmanthusSpec, type FixedOsmanthusSpec} from './bus-stop-osmanthus'

export type BusStop = {
  /** Row index in the file: stable for one file. */
  id: number
  /** `x,z` to the centimetre: stable across files as long as the stop does not move. */
  key: string
  x: number
  z: number
  yaw: number
  shelter: boolean
  /** Which way along `t` the shelter lies from the pole. */
  side: 1 | -1
  name: string
  en: string
  /** `t` (along the kerb, local +X) and `n` (towards the lane, local +Z). */
  tx: number
  tz: number
  nx: number
  nz: number
  /** Per-stop shelter dimensions (IDOK-1212 fixed stops); absent means the standard constants below. */
  shelterLength?: number
  shelterDepth?: number
  shelterFront?: number
  shelterOffset?: number
  shelterCompact?: boolean
  /** The matched IDOK-1212 fixed osmanthus spec, when this row is one of the five stations. */
  osmanthusFixed?: FixedOsmanthusSpec
}

export const BUS_STOPS_URL = './street-furniture/bus-stops.json'

/** At most this many stops drawn at once, the nearest ones. */
export const MAX_SHOWN = 24
/** A stop further than this is not taken up… */
export const SHOW_RADIUS = 170
/** …and one already drawn is let go only beyond this, so a walker on the edge does not make it blink. */
export const RECYCLE_RADIUS = 190
/** Spatial index cell, metres. */
export const INDEX_CELL = 64
/** Stops stood on the ground per frame (one pole and four shelter feet each). */
export const LANDS_PER_FRAME = 2
/** Drawn-ground readings per frame (`drawn-ground.ts`). */
export const DRAWN_PER_FRAME = 2
/** Station names painted into the atlas per frame. */
export const NAMES_PER_FRAME = 1
/** Retry a failed download after this long (s), this many times in all. */
export const LOAD_RETRY = 10
export const LOAD_ATTEMPTS = 5

// ——— dimensions (metres) ———

export const POLE_RADIUS = .045
export const POLE_HEIGHT = 2.75
export const SIGN_WIDTH = .62
export const SIGN_HEIGHT = .86
export const SIGN_THICK = .04
export const SIGN_BOTTOM = 1.85
export const SIGN_FRAME = .02
/** The sign hangs off the pole towards the pavement (−n); its inner edge this far from the pole axis. */
export const SIGN_INNER = .06
/** Header (blue), name panel (white), bottom band (orange), as shares of the face inside the frame. */
export const SIGN_HEADER = .28
export const SIGN_FOOT = .1
/** Text faces stand this far proud of the board (plus a polygon offset): no z-fighting up close. */
export const FACE_LIFT = .002

export const SHELTER_LENGTH = 4.2
export const SHELTER_DEPTH = 1.5
export const SHELTER_OFFSET = 2.6
/** Pole is 0.6 m behind the kerb, the shelter front 1.0 m: the front is 0.4 m behind the pole, along −n. */
export const SHELTER_FRONT = -.4
export const SHELTER_BACK = SHELTER_FRONT - SHELTER_DEPTH
export const SHELTER_EAVE = 2.45
export const ROOF_PITCH = 4 * Math.PI / 180
export const ROOF_THICK = .07
export const ROOF_OVERHANG = .25
export const FASCIA_HEIGHT = .22
/** Column centres along `t`, from the shelter centre; back columns (0.09 m) and front columns (0.06 m), along `n` from the pole. */
export const COLUMN_HALF_SPAN = 2.0
export const BACK_COLUMN = .09
export const FRONT_COLUMN = .06
export const BACK_COLUMN_Z = SHELTER_BACK + .07
export const FRONT_COLUMN_Z = SHELTER_FRONT - .06
/** Lightbox back panel: between the back columns, this high. */
export const PANEL_BOTTOM = .5
export const PANEL_TOP = 1.9
export const PANEL_THICK = .06
export const BENCH_LENGTH = 2.6
export const BENCH_SEAT = .44
export const BENCH_DEPTH = .38
/** Bench back edge just in front of the panel. */
export const BENCH_BACK = BACK_COLUMN_Z + PANEL_THICK / 2 + .01
/** End panel at the far end (away from the pole), this deep from the back columns. */
export const END_PANEL_DEPTH = .75
/** Columns and pole carry on this far below their own ground. */
export const BURIED = .3
/** Four feet further apart in height than this: no shelter, only the sign. */
export const MAX_FOOT_SPREAD = .45

const SURFACE_ROAD = 0
const SURFACE_GUARDRAIL = 5

/** A stop's local point (`along` t, `out` n) in world x, z. */
export function toWorld(stop: BusStop, along: number, out: number, target: {x: number, z: number}) {
  target.x = stop.x + along * stop.tx + out * stop.nx
  target.z = stop.z + along * stop.tz + out * stop.nz
  return target
}

/**
 * Parses the file. Rows that are not well-formed are skipped, as are stops in the Shizijie landmark
 * precinct (its own shelters are part of the landmark model). `null`: not this file's format at all.
 */
export function parseBusStops(data: unknown): {stops: BusStop[], excluded: string[]} | null {
  if (!data || typeof data !== 'object') return null
  const {version, stops: rows} = data as {version?: unknown, stops?: unknown}
  if (version !== 1 || !Array.isArray(rows)) return null
  const stops: BusStop[] = [], excluded: string[] = []
  for (let id = 0; id < rows.length; id++) {
    const row = rows[id]
    if (!Array.isArray(row) || row.length < 5) continue
    const [x, z, yaw, shelter, side, name, en] = row
    if (![x, z, yaw].every(value => typeof value === 'number' && Number.isFinite(value))) continue
    const key = `${(x as number).toFixed(2)},${(z as number).toFixed(2)}`
    const [rx, rz] = toShizijieRel(x as number, z as number)
    if (pointInRelPoly(rx, rz, SHIZIJIE_DECOR_EXCLUSION_POLY)) { excluded.push(key); continue }
    const nx = Math.sin(yaw as number), nz = Math.cos(yaw as number)
    const stop: BusStop = {
      id, key, x: x as number, z: z as number, yaw: yaw as number,
      shelter: shelter === 1 || shelter === true, side: side === -1 ? -1 : 1,
      name: typeof name === 'string' ? name.trim() : '', en: typeof en === 'string' ? en.trim() : '',
      tx: nz, tz: -nx, nx, nz,
    }
    const fixed = matchFixedOsmanthusSpec(stop)
    if (fixed) {
      stop.osmanthusFixed = fixed
      stop.side = fixed.side
      if (fixed.mode === 'shelter') {
        stop.shelter = true
        stop.shelterLength = fixed.length
        stop.shelterDepth = fixed.depth
        stop.shelterFront = fixed.front
        stop.shelterOffset = fixed.offset
        stop.shelterCompact = fixed.depth < SHELTER_DEPTH
      }
    }
    stops.push(stop)
  }
  return {stops, excluded}
}

/** Stops binned on a 64 m grid. */
export class StopIndex {
  readonly stops: readonly BusStop[]
  readonly cell: number
  private bins = new Map<number, BusStop[]>()
  // a plain field, not a parameter property: Node's type stripping (pipeline audits import this file) rejects those
  constructor(stops: readonly BusStop[], cell = INDEX_CELL) {
    this.stops = stops
    this.cell = cell
    for (const stop of stops) {
      const key = this.keyOf(Math.floor(stop.x / cell), Math.floor(stop.z / cell)), bin = this.bins.get(key)
      if (bin) bin.push(stop)
      else this.bins.set(key, [stop])
    }
  }
  private keyOf(col: number, row: number) { return (col + 32768) * 65536 + row + 32768 }
  /** Every stop within `radius` of a point (no allocation). */
  visit(x: number, z: number, radius: number, callback: (stop: BusStop, distanceSq: number) => void) {
    const cell = this.cell, r2 = radius * radius
    const c0 = Math.floor((x - radius) / cell), c1 = Math.floor((x + radius) / cell)
    const r0 = Math.floor((z - radius) / cell), r1 = Math.floor((z + radius) / cell)
    for (let col = c0; col <= c1; col++) for (let row = r0; row <= r1; row++) {
      const bin = this.bins.get(this.keyOf(col, row))
      if (!bin) continue
      for (let i = 0; i < bin.length; i++) {
        const stop = bin[i], d2 = (stop.x - x) ** 2 + (stop.z - z) ** 2
        if (d2 <= r2) callback(stop, d2)
      }
    }
  }
}

/**
 * The stops to draw around `(x, z)`, nearest first, into `out` (cleared first): those already drawn
 * (`isShown`) stay up to `RECYCLE_RADIUS`, new ones are taken up to `SHOW_RADIUS`, at most `MAX_SHOWN`.
 * `distance` is scratch indexed by `stop.id` (length ≥ the number of rows). No allocation once `out` has grown.
 */
export function selectStops(
  index: StopIndex, x: number, z: number, isShown: (stop: BusStop) => boolean, out: BusStop[], distance: Float64Array,
  max = MAX_SHOWN, show = SHOW_RADIUS, recycle = RECYCLE_RADIUS,
) {
  out.length = 0
  const show2 = show * show
  index.visit(x, z, recycle, (stop, d2) => {
    if (d2 > show2 && !isShown(stop)) return
    distance[stop.id] = d2
    // Insertion into a short sorted list: ties by id, so the answer does not depend on the bin order.
    let at = out.length
    out.push(stop)
    while (at > 0) {
      const before = out[at - 1], bd = distance[before.id]
      if (bd < d2 || (bd === d2 && before.id < stop.id)) break
      out[at] = before
      at--
    }
    out[at] = stop
  })
  if (out.length > max) out.length = max
  return out
}

// ——— shelter footprint ———

export type Foot = {along: number, out: number}

/** The shelter dimensions a stop actually uses: its own overrides, or the standard constants. */
export type ShelterDims = {length: number, depth: number, front: number, back: number, offset: number, compact: boolean}
export function shelterDimsOf(stop: Pick<BusStop, 'shelterLength' | 'shelterDepth' | 'shelterFront' | 'shelterOffset' | 'shelterCompact'>): ShelterDims {
  const length = stop.shelterLength ?? SHELTER_LENGTH
  const depth = stop.shelterDepth ?? SHELTER_DEPTH
  const front = stop.shelterFront ?? SHELTER_FRONT
  const offset = stop.shelterOffset ?? SHELTER_OFFSET
  return {length, depth, front, back: front - depth, offset, compact: stop.shelterCompact ?? depth < SHELTER_DEPTH}
}

type ShelterShape = Pick<BusStop, 'side' | 'shelterLength' | 'shelterDepth' | 'shelterFront' | 'shelterOffset' | 'shelterCompact'>

/** The four column feet in the stop's frame: back-near, back-far, front-far, front-near ("near" = towards the pole). */
export function shelterFeet(stop: ShelterShape): Foot[] {
  const dims = shelterDimsOf(stop), span = dims.length / 2 - .1
  const centre = stop.side * dims.offset, near = centre - stop.side * span, far = centre + stop.side * span
  const backZ = dims.back + .07, frontZ = dims.front - .06
  return [{along: near, out: backZ}, {along: far, out: backZ}, {along: far, out: frontZ}, {along: near, out: frontZ}]
}

/** The shelter's plan outline (roof without its front/back overhang) in the stop's frame, same corner order. */
export function shelterOutline(stop: ShelterShape): Foot[] {
  const dims = shelterDimsOf(stop), half = dims.length / 2
  const centre = stop.side * dims.offset
  const near = centre - stop.side * half, far = centre + stop.side * half
  return [{along: near, out: dims.back}, {along: far, out: dims.back}, {along: far, out: dims.front}, {along: near, out: dims.front}]
}

/** Where a shelter stands: the highest foot (nothing hangs in the air), unless the feet are too far apart in height. */
export function shelterBase(feet: ArrayLike<number>): {base: number, spread: number, ok: boolean} {
  let low = Infinity, high = -Infinity
  for (let i = 0; i < feet.length; i++) { low = Math.min(low, feet[i]); high = Math.max(high, feet[i]) }
  const spread = high - low
  return {base: high, spread, ok: Number.isFinite(spread) && spread <= MAX_FOOT_SPREAD + 1e-9}
}

/**
 * Collision boxes in the stop's frame (centre along/out, half extents along t / along n, bottom and
 * height above the base): the sign pole, and for a shelter its back panel (with the back columns), the
 * two front columns, the bench and the end panel. The front, between the front columns, stays open.
 */
export type LocalSolid = {along: number, out: number, halfAlong: number, halfOut: number, bottom: number, height: number, part: 'pole' | 'panel' | 'column' | 'bench' | 'end'}

export function stopSolids(stop: ShelterShape & Pick<BusStop, 'shelter'>, withShelter = stop.shelter): LocalSolid[] {
  const solids: LocalSolid[] = [{along: 0, out: 0, halfAlong: POLE_RADIUS + .015, halfOut: POLE_RADIUS + .015, bottom: 0, height: POLE_HEIGHT, part: 'pole'}]
  if (!withShelter) return solids
  const dims = shelterDimsOf(stop)
  const s = stop.side, centre = s * dims.offset, roof = SHELTER_EAVE
  const span = dims.length / 2 - .1, backZ = dims.back + .07, frontZ = dims.front - .06
  const benchDepth = BENCH_DEPTH * dims.depth / SHELTER_DEPTH, benchBack = backZ + PANEL_THICK / 2 + .01
  const benchLength = dims.length - 1.6, endDepth = END_PANEL_DEPTH * dims.depth / SHELTER_DEPTH
  solids.push({along: centre, out: backZ, halfAlong: span + BACK_COLUMN / 2, halfOut: BACK_COLUMN / 2 + .01, bottom: 0, height: roof, part: 'panel'})
  for (const sign of [-1, 1]) solids.push({along: centre + sign * span, out: frontZ, halfAlong: FRONT_COLUMN / 2 + .01, halfOut: FRONT_COLUMN / 2 + .01, bottom: 0, height: roof, part: 'column'})
  solids.push({along: centre, out: benchBack + benchDepth / 2, halfAlong: benchLength / 2, halfOut: benchDepth / 2, bottom: 0, height: BENCH_SEAT, part: 'bench'})
  solids.push({along: centre + s * span, out: backZ + endDepth / 2, halfAlong: .03, halfOut: endDepth / 2, bottom: 0, height: PANEL_TOP, part: 'end'})
  return solids
}

/** A local point inside any of the boxes (plan only, with `margin`). */
export function blockedAt(solids: readonly LocalSolid[], along: number, out: number, margin = 0) {
  return solids.some(solid => Math.abs(along - solid.along) <= solid.halfAlong + margin && Math.abs(out - solid.out) <= solid.halfOut + margin)
}

// ——— station names ———

export type NameLine = {text: string, size: number}
/** `icon`: no name, the panel shows the bus pictogram only. Sizes are shares of a full glyph (7 to the panel width). */
export type FlagLayout = {icon: boolean, lines: NameLine[], sub: NameLine | null, en: NameLine | null}

/** Full-size glyphs across the flag's name panel. */
export const FLAG_UNITS = 7
/** Up to this many a single line just gets smaller; beyond, two lines. */
const FLAG_ONE_LINE = 10
/** At most this many units on each of two lines. */
const FLAG_TWO_LINE = 9
const SUB_SIZE = .5
const EN_SIZE = .45
const EN_MIN = .34
/** Full-size glyphs along the shelter's fascia band; longer names get smaller down to `FASCIA_LONGEST`, then are cut. */
export const FASCIA_UNITS = 12
const FASCIA_LONGEST = 18
const ELLIPSIS = '…'

/** Width of a glyph in units of a CJK glyph: half for Latin letters, digits and ASCII punctuation. */
function glyphUnits(char: string) {
  const code = char.codePointAt(0) ?? 0
  return code < 0x2e80 ? .55 : 1
}

export function textUnits(text: string) {
  let units = 0
  for (const char of text) units += glyphUnits(char)
  return units
}

/** `text` cut to fit `max` units, an ellipsis included when anything was cut. */
export function fitUnits(text: string, max: number) {
  if (textUnits(text) <= max + 1e-9) return text
  let out = '', units = glyphUnits(ELLIPSIS)
  for (const char of text) {
    const width = glyphUnits(char)
    if (units + width > max + 1e-9) break
    out += char
    units += width
  }
  return out + ELLIPSIS
}

/** A name and what is in its brackets: `十字街中心广场(桂林市口腔医院)` → `十字街中心广场`, `桂林市口腔医院`. */
export function splitName(name: string): {main: string, sub: string} {
  const clean = name.trim()
  const open = clean.search(/[(（]/)
  if (open <= 0) return {main: clean, sub: ''}
  const rest = clean.slice(open + 1), close = rest.search(/[)）]/)
  return {main: clean.slice(0, open).trim(), sub: (close < 0 ? rest : rest.slice(0, close)).trim()}
}

/** The longest start of `text` that fits `max` units, no ellipsis. */
function takeUnits(text: string, max: number) {
  let out = '', units = 0
  for (const char of text) {
    units += glyphUnits(char)
    if (units > max + 1e-9) break
    out += char
  }
  return out
}

/** Splits `text` into two lines as even in width as possible (the first line no shorter than the second). */
function halves(text: string): [string, string] {
  const chars = Array.from(text), total = textUnits(text)
  let units = 0, best = 1, bestOff = Infinity
  for (let cut = 1; cut < chars.length; cut++) {
    units += glyphUnits(chars[cut - 1])
    const off = Math.abs(units - total / 2) - (units >= total / 2 ? 1e-6 : 0)
    if (off < bestOff) { bestOff = off; best = cut }
  }
  return [chars.slice(0, best).join(''), chars.slice(best).join('')]
}

/** The flag sign's name panel. */
export function layoutFlagName(name: string, en = ''): FlagLayout {
  const english = en.trim()
  const enLine = (): NameLine | null => {
    if (!english) return null
    const max = FLAG_UNITS / EN_SIZE, units = textUnits(english)
    if (units <= max) return {text: english, size: EN_SIZE}
    const size = Math.max(EN_MIN, EN_SIZE * max / units)
    return {text: fitUnits(english, FLAG_UNITS / size), size}
  }
  const {main, sub} = splitName(name)
  if (!main) return {icon: true, lines: [], sub: null, en: enLine()}
  const units = textUnits(main)
  let lines: NameLine[]
  if (units <= FLAG_UNITS) lines = [{text: main, size: 1}]
  else if (units <= FLAG_ONE_LINE) lines = [{text: main, size: FLAG_UNITS / units}]
  else {
    let [first, second] = halves(main)
    if (textUnits(first) > FLAG_TWO_LINE || textUnits(second) > FLAG_TWO_LINE) {
      first = takeUnits(main, FLAG_TWO_LINE)
      second = fitUnits(Array.from(main).slice(Array.from(first).length).join(''), FLAG_TWO_LINE)
    }
    const size = Math.min(1, FLAG_UNITS / Math.max(textUnits(first), textUnits(second)))
    lines = [{text: first, size}, {text: second, size}]
  }
  const subLine = sub ? {text: fitUnits(`（${sub}）`, FLAG_UNITS / SUB_SIZE), size: SUB_SIZE} : null
  return {icon: false, lines, sub: subLine, en: enLine()}
}

/** The shelter's fascia band: one line, the full name; `null` for a stop with no name. */
export function layoutFasciaName(name: string): NameLine | null {
  const {main, sub} = splitName(name)
  if (!main) return null
  const text = sub ? `${main}（${sub}）` : main, units = textUnits(text)
  if (units <= FASCIA_UNITS) return {text, size: 1}
  if (units <= FASCIA_LONGEST) return {text, size: FASCIA_UNITS / units}
  return {text: fitUnits(text, FASCIA_LONGEST), size: FASCIA_UNITS / FASCIA_LONGEST}
}

// ——— the name atlas ———

/**
 * One 2048 × 2048 canvas:
 * - 32 full Guilin bus-sign cells (240 × 340, 4 rows × 8 cols, y: 0..1360; aspect 0.7059 <-> 0.58×0.82 m = 0.7073, err 0.20%)
 * - 32 shelter fascia cells (512 × 36, 8 rows × 4 cols, y: 1368..1656; aspect 14.222 <-> FASCIA_TEXT_WIDTH/HEIGHT, err 0.00%)
 * - Shared shelter back lightboxes (y: 1664..2048): scenic Guilin ink-wash (470×384), smart live LCD (470×384), fallback card (240×340).
 */
export const ATLAS_SIZE = 2048
export const ATLAS_CELLS = 32
const FLAG_W = 240, FLAG_H = 340, FLAG_COLS = 8
const FASCIA_W = 512, FASCIA_H = 36, FASCIA_COLS = 4, FASCIA_TOP = 1368
export type Rect = {x: number, y: number, w: number, h: number}
export const flagCellRect = (cell: number): Rect => ({x: (cell % FLAG_COLS) * FLAG_W, y: Math.floor(cell / FLAG_COLS) * FLAG_H, w: FLAG_W, h: FLAG_H})
export const fasciaCellRect = (cell: number): Rect => ({x: (cell % FASCIA_COLS) * FASCIA_W, y: FASCIA_TOP + Math.floor(cell / FASCIA_COLS) * FASCIA_H, w: FASCIA_W, h: FASCIA_H})
/** Exact vertical slice (0: top header, 1: middle routes, 2: bottom direction bar) of a full flag cell. */
export function flagBandRect(rect: Rect, band: 0 | 1 | 2): Rect {
  const h0 = rect.h * SIGN_HEADER, h2 = rect.h * SIGN_FOOT, h1 = rect.h - h0 - h2
  if (band === 0) return {x: rect.x, y: rect.y, w: rect.w, h: h0}
  if (band === 1) return {x: rect.x, y: rect.y + h0, w: rect.w, h: h1}
  return {x: rect.x, y: rect.y + h0 + h1, w: rect.w, h: h2}
}
/** Shared shelter back lightbox: Guilin ink-wash landscape public art (470×384, aspect 1.2240 <-> 1.42×1.16 m = 1.2241). */
export const SHELTER_SCENIC_RECT: Rect = {x: 0, y: 1664, w: 470, h: 384}
/** Shared shelter back lightbox: Guilin smart live arrival LCD & QR guide (470×384, aspect 1.2240 <-> 1.42×1.16 m = 1.2241). */
export const SHELTER_SMART_RECT: Rect = {x: 476, y: 1664, w: 470, h: 384}
/** Fallback Guilin bus-stop card (240×340, exact flag aspect) shown for unnamed stops or while painting. */
export const ICON_RECT: Rect = {x: 960, y: 1664, w: FLAG_W, h: FLAG_H}
export const HEADER_RECT: Rect = flagBandRect(ICON_RECT, 0)
const SWATCH_X = FLAG_W * FLAG_COLS + 8
export const SWATCH_BLUE: Rect = {x: SWATCH_X, y: 0, w: ATLAS_SIZE - SWATCH_X, h: 120}
export const SWATCH_ORANGE: Rect = {x: SWATCH_X, y: 128, w: ATLAS_SIZE - SWATCH_X, h: 120}
/** Physical size of each textured face, for drawing at the right aspect. */
export const SIGN_FACE_WIDTH = SIGN_WIDTH - 2 * SIGN_FRAME
export const SIGN_FACE_HEIGHT = SIGN_HEIGHT - 2 * SIGN_FRAME
export const FASCIA_TEXT_HEIGHT = FASCIA_HEIGHT - 2 * .025
// Match the 0.5 px UV inset of a 512×36 fascia cell so physical and UV aspects align at 0.00% error.
export const FASCIA_TEXT_WIDTH = FASCIA_TEXT_HEIGHT * (FASCIA_W - 1) / (FASCIA_H - 1)
/** Shelter 3-bay back lightbox windows (left scenic 1.42m, center dynamic station card 0.82m, right smart LCD 1.42m). */
export const SHELTER_LIGHTBOX_Y0 = PANEL_BOTTOM + .12
export const SHELTER_LIGHTBOX_H = 1.16
export const SHELTER_SIDE_LB_W = 1.42
export const SHELTER_MID_LB_W = .82
export const SHELTER_SIDE_LB_OFF = 1.165

/** `rect` in texture coordinates (`flipY`: v runs up), shrunk by `inset` pixels. */
export function uvOf(rect: Rect, inset = 0): [number, number, number, number] {
  return [(rect.x + inset) / ATLAS_SIZE, 1 - (rect.y + rect.h - inset) / ATLAS_SIZE, (rect.x + rect.w - inset) / ATLAS_SIZE, 1 - (rect.y + inset) / ATLAS_SIZE]
}
/** `rect` in texture coordinates with independent per-edge pixel insets (0 on internal seams avoids hairline gaps). */
export function uvOfEdges(rect: Rect, left: number, top: number, right: number, bottom: number): [number, number, number, number] {
  return [(rect.x + left) / ATLAS_SIZE, 1 - (rect.y + rect.h - bottom) / ATLAS_SIZE, (rect.x + rect.w - right) / ATLAS_SIZE, 1 - (rect.y + top) / ATLAS_SIZE]
}

/**
 * Which stop's name is in which atlas cell. A drawn stop pins its cell; a stop let go leaves its name
 * in place, so walking back does not repaint it, until the cell is needed: free cells first, then the
 * least recently used unpinned one. No allocation after construction except the key map's own.
 */
export class NameAtlas {
  readonly capacity: number
  private cellOf = new Map<string, number>()
  private keys: (string | null)[]
  private painted: (string | null)[]
  private pinned: Uint8Array
  private used: Float64Array
  constructor(capacity = ATLAS_CELLS) {
    this.capacity = capacity
    this.keys = new Array(capacity).fill(null)
    this.painted = new Array(capacity).fill(null)
    this.pinned = new Uint8Array(capacity)
    this.used = new Float64Array(capacity).fill(-Infinity)
  }
  /** The cell for `key`, pinned; −1 when every cell is pinned by another stop. */
  acquire(key: string, now: number) {
    let cell = this.cellOf.get(key)
    if (cell === undefined) {
      cell = -1
      let oldest = Infinity
      for (let i = 0; i < this.capacity; i++) {
        if (this.keys[i] === null) { cell = i; break }
        if (!this.pinned[i] && this.used[i] < oldest) { oldest = this.used[i]; cell = i }
      }
      if (cell < 0) return -1
      const previous = this.keys[cell]
      if (previous !== null) this.cellOf.delete(previous)
      this.keys[cell] = key
      this.painted[cell] = null
      this.cellOf.set(key, cell)
    }
    this.pinned[cell] = 1
    this.used[cell] = now
    return cell
  }
  /** The stop is no longer drawn: its cell may be taken, its name stays until then. */
  release(key: string, now: number) {
    const cell = this.cellOf.get(key)
    if (cell === undefined) return
    this.pinned[cell] = 0
    this.used[cell] = now
  }
  isPainted(cell: number, key: string) { return cell >= 0 && this.painted[cell] === key }
  markPainted(cell: number, key: string) { if (this.keys[cell] === key) this.painted[cell] = key }
  cellFor(key: string) { return this.cellOf.get(key) ?? -1 }
  occupancy() {
    let used = 0, pinned = 0, painted = 0
    for (let i = 0; i < this.capacity; i++) {
      if (this.keys[i] !== null) used++
      if (this.pinned[i]) pinned++
      if (this.painted[i] !== null) painted++
    }
    return {capacity: this.capacity, used, pinned, painted}
  }
}

/** Plan check used by the browser verify: a point is on the carriageway or a guardrail per the street tiles. */
export const onCarriageway = (kinds: readonly number[] | undefined | null) => !!kinds && (kinds.includes(SURFACE_ROAD) || kinds.includes(SURFACE_GUARDRAIL))
