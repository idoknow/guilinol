import * as T from 'three'
import {VEHICLE_MAT as M, type VehicleMatClass} from '../look/vehicle-material'
import {CAR_CATALOG, CAR_TONES as C, type CarKind, type CarPlate, PLATE_TEXT} from './car-catalog'
import {
  CABOVER,
  type Shape,
  type Station,
  archMoulding,
  at,
  isCabOver,
  pillarTrim,
  ringSide,
  roofSurfY,
  roofY,
  shapeOf,
  sideStrip,
  sideX,
  sillY,
  stationAt,
  wheelLiner,
} from './car-shapes'
import {
  Cap,
  PartKit,
  TriSoup,
  buildWheel,
  chamferBox,
  fenderArc,
  frustumBox,
  latheX,
  mirrorX,
  plateStrokes,
  type V3,
  wheelCaliper,
} from './vehicle-parts'

export {
  CAR_CATALOG,
  CAR_KINDS,
  CAR_PALETTES,
  type CarCatalogEntry,
  type CarKind,
  type CarPaintSwatch,
  carPaintHex,
  pickCarKind,
  pickCarPaint,
} from './car-catalog'

// IDOK-1042 桂林街头汽车精模：33 款原创车型。车身是按站位（z 截面，见 car-shapes.ts）放样的一整张壳，
// 法线只在同一材质类内按 18° 焊接（玻璃和车头 / 车尾端面用平直法线），玻璃、窗框、立柱、撞色顶按四边形分类
// 上色（零 z-fighting）；普通车身 A / C 柱为车漆色，窗间立柱是凸起的亮黑贴条。灯组、格栅、牌照、后视镜、轮眉、尾翼、备胎、货斗、
// 行李架等小件用硬边零件或贴着车壳表面计算的贴片合并进同一个 draw call，各层沿法线错开 ≥ 2 mm、不穿壳。
// 坐标：车头朝 −Z，轮胎最低点 y = 0，未乘 CAR_SCALE。传入白色 paint 时车漆面（M.PAINT）为纯白，黑顶 /
// 奶白顶 / 镀铬 / 护板是固定色（固定色表见 car-catalog.ts 的 CAR_TONES），不受车流实例染色影响。
const CRATES = [0xc8463a, 0x2f6fb0, 0x4c9a52, 0xe0b03a, 0xd8743a] as const
/** Fruit heaps in the micro truck's top crates: apple, mandarin, pomelo, persimmon. */
const FRUIT = [0xc0302a, 0xe8862a, 0x86b043, 0xd9652a] as const

/** Player / parked walk sedan finishes: pearl white, deep-sea blue, metallic silver, jujube red. */
export const WALK_SEDAN_PAINTS = [0xe8e9e6, 0x24436e, 0xbdc0c4, 0x8e292b] as const

/** Lightbar lens colours: traffic maps these to the red / blue flash channels. */
export const POLICE_LENS = {red: C.policeRed, blue: C.policeLamp} as const

export interface CarLayout {
  readonly r: number
  readonly tw: number
  readonly track: number
  readonly wz: readonly [number, number]
}

/** Wheel layout (pre-scale): centre height = radius, track = |x| of the wheel centre, wz = [front, rear]. */
export function carLayout(kind: CarKind): CarLayout {
  const s = isCabOver(kind) ? CABOVER[kind] : shapeOf(kind)
  return {r: s.r, tw: s.tw, track: s.track, wz: s.wz}
}

/**
 * Right-hand body cross-section (x >= 0) of a car at z, from the sill (index 0) up to the roof edge (index 7):
 * sill, lower door, shoulder crease, belt line, then four greenhouse points. Used by the taxi ride's opening door.
 */
export function carSideProfile(kind: CarKind, z: number): [number, number][] {
  const sh = shapeOf(isCabOver(kind) ? 'sedan' : kind)
  return ringSide(sh, stationAt(sh, z)).slice(1, 9)
}

/** Paint for one shell quad: `lo` is the ring tag of its lower edge (-1 underside … 10 roof). */
type Paint = (lo: number, y: number, z: number) => number
type Cls = VehicleMatClass
type Tone = [number, Cls]

function livery(kind: CarKind, paint: number, far: boolean): Paint {
  switch (kind) {
    case 'taxi_ev':
      // 宝蓝车身 + 金属银灰下裙（分界沿 tag 2 腰下折线，车头车尾端面是两条平直斜线）；暖黄斜切腰带拉花在 extras。
      return lo => (lo <= 1 ? C.taxiSilver : C.taxiBlue)
    case 'taxi_ice':
      // 经典枣红金属漆通体；前门的蓝白小标识条是单独的贴面色带（extras）。
      return () => C.taxiRed
    case 'police':
      // 白车身；近景的深蓝腰线是一条等高平直贴面色带（extras），远景用 tag 1 色带代替。
      return (lo, _y, z) => (far && lo === 1 && Math.abs(z) < 2.1 ? C.policeBlue : C.policeWhite)
    default:
      return () => paint
  }
}

/** Colour and material class of one shell quad; `lo`/`hi` are the ring tags of its two edges (-1 underside, 10 roof). */
function quadClass(sh: Shape, lo: number, hi: number, zm: number, ym: number, paint: Paint): Tone {
  const body = (): Tone => [paint(lo, ym, zm), M.PAINT],
    gloss: Tone = [C.gloss, M.TRIM],
    cream: Tone = [C.roofCream, M.PLAIN]
  if (lo < 0) return [C.under, M.TRIM]
  if (lo === 0) return [C.trim, M.TRIM]
  if (lo <= 3) return body()
  const zone = sh.zones.find(([a, b]) => zm > a && zm < b)?.[2]
  const roof = zm > sh.ws[0] && zm < sh.ws[1] ? 'ws' : zm > sh.rg[0] && zm < sh.rg[1] ? 'rg' : undefined
  const style = sh.roof,
    top = zm > sh.roofZ[0] && zm < sh.roofZ[1]
  // Painted-pillar bodies (body-colour and panoramic-glass roofs): A- and C/D-pillars and the roof header stay in
  // body paint; only the posts between two panes are gloss black and the window top carries a slim frame line.
  // Contrast roofs (black / cream) and floating roofs keep black pillars around the glass by design.
  const painted = style === 'body' || style === 'glass'
  const dark = !painted && style !== 'float' && zm > sh.ws[0] && zm < sh.rg[1]
  const frame: Tone = sh.chrome ? [C.chrome, M.METAL] : gloss
  // A-pillar (windshield span, side rows 4..7): one continuous class from the hood root up to the roof rail, so
  // it never stops half way as a painted shark fin under a black or glass tip. Painted-pillar bodies keep the
  // pillar in paint, black / cream / floating roofs run it in gloss black; the front quarter glass and its belt
  // window line (rows 4..6 inside a glass zone) keep their usual classes.
  if (roof === 'ws' && lo <= 7 && !(zone === 'glass' && lo <= 6)) return painted ? body() : gloss
  if (lo === 4 && hi === 5) return zone === 'glass' ? frame : zone === 'pillar' ? gloss : body()
  if (lo <= 6) {
    if (zone === 'glass') return [sh.x.privacy !== undefined && zm > sh.x.privacy ? C.privacy : C.glassS, M.GLASS]
    if (zone === 'pillar') return gloss
    if (!painted && (roof === 'ws' || dark)) return gloss
    return body()
  }
  if (lo === 7 && hi === 8) {
    // Painted upper window frame (roof rail colour) runs continuously across pillars; chrome-line cars keep bright top trim.
    if (painted) return zone && sh.chrome ? frame : body()
    if (style === 'float') return zone || roof === 'ws' ? gloss : body()
    if (dark) return style === 'cream' && top ? cream : gloss
    return body()
  }
  if (roof === 'ws') return [C.glassF, M.GLASS]
  if (roof === 'rg') return [C.glassS, M.GLASS]
  if (top && style === 'black') return gloss
  if (top && style === 'cream') return cream
  // Panoramic roof: glass only on the centre panel, framed by painted side rails, header and rear bow.
  if (top && style === 'glass' && lo === 10 && zm > sh.roofZ[0] + 0.12 && zm < sh.roofZ[1] - 0.1)
    return [C.glassF, M.GLASS]
  return body()
}

const NEAR_TAGS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const FAR_TAGS = [0, 1, 3, 4, 7, 9] as const
/** Shell normal welding angle (degrees), see shell(). */
const SHELL_CREASE = 18
/** Dark gap between a pickup's cab back and its bed front wall. */
const BED_GAP = 0.07

function stationsOf(sh: Shape, far: boolean) {
  return far ? sh.far.map(i => sh.st[i]) : sh.st.slice()
}

/**
 * Lofted body shell up to zMax: one closed ring per station, smooth normals with crisp creases, capped ends.
 * Returns the welded body plus a flat-shaded part (all glass panes and the nose / tail caps), so a tailgate or a
 * window never picks up a bent normal from its curved neighbours (no X-shaped fold, no wavy reflections).
 */
function shell(sh: Shape, far: boolean, paint: Paint, zMax = Number.POSITIVE_INFINITY): T.BufferGeometry[] {
  const tags: readonly number[] = far ? FAR_TAGS : NEAR_TAGS,
    n = tags.length
  const sts = stationsOf(sh, far).filter(s => s[0] <= zMax + 1e-6)
  if (Number.isFinite(zMax) && sts[sts.length - 1][0] < zMax - 1e-6) sts.push(stationAt(sh, zMax))
  const rings = sts.map(s => {
    const all = ringSide(sh, s),
      side = tags.map(t => all[t])
    return [
      ...side.map(([x, y]) => [x, y, s[0]] as V3),
      ...side
        .slice()
        .reverse()
        .map(([x, y]) => [-x, y, s[0]] as V3),
    ]
  })
  const soup = new TriSoup(),
    glass = new TriSoup(),
    flat = new TriSoup(),
    m = 2 * n
  const tagOf = (q: number): [number, number] => {
    if (q < n - 1) return [tags[q], tags[q + 1]]
    if (q === n - 1) return [10, 10]
    if (q < m - 1) return [tags[m - 2 - q], tags[m - 1 - q]]
    return [-1, -1]
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i],
      r1 = rings[i + 1],
      yc = (sts[i][1] + sts[i][3]) / 2
    for (let q = 0; q < m; q++) {
      const q1 = (q + 1) % m,
        [lo, hi] = tagOf(q)
      const a = r0[q],
        b = r0[q1],
        c = r1[q1],
        d = r1[q]
      const mx = (a[0] + b[0] + c[0] + d[0]) / 4,
        my = (a[1] + b[1] + c[1] + d[1]) / 4,
        mz = (a[2] + c[2]) / 2
      const out: V3 = lo === 10 ? [0, 1, 0] : lo === -1 ? [0, -1, 0] : [mx, my - yc, 0]
      const [color, cls] = quadClass(sh, lo, hi, mz, my, paint)
      ;(cls === M.GLASS ? glass : soup).quad(a, b, c, d, out, color, cls)
    }
  }
  // Nose and tail caps: every fan triangle takes the body paint of its rim edge; two-tone liveries split along
  // straight lines from the rim to the centre.
  for (const [ring, s, dir] of [
    [rings[0], sts[0], -1],
    [rings[rings.length - 1], sts[sts.length - 1], 1],
  ] as const) {
    const centre: V3 = [0, (s[1] + s[3]) / 2, s[0]]
    for (let q = 0; q < m; q++) {
      const a = ring[q],
        b = ring[(q + 1) % m]
      const ux = a[0] - centre[0],
        uy = a[1] - centre[1],
        vx = b[0] - centre[0],
        vy = b[1] - centre[1]
      const color = paint(tagOf(q)[0], (a[1] + b[1]) / 2, s[0])
      if ((ux * vy - uy * vx) * dir >= 0) flat.tri(centre, a, b, color, M.PAINT)
      else flat.tri(centre, b, a, color, M.PAINT)
    }
  }
  // 18° and per material class for painted panels; glass welds smoothly at 35° in its own soup (no triangular
  // faceting on curved windshields, zero normal bleed from painted pillars); nose & tail caps stay flat (no X fold).
  return [soup.build(SHELL_CREASE, true), glass.build(35), flat.build()]
}

/**
 * Pickup bed: a U-channel lofted from the cab's back wall to the tail — painted outer sides with the real wheel
 * arches, a rail cap, then dark liner walls down to a recessed floor. Open ends are closed by the cab wall in
 * front and the tailgate (built in extras) behind.
 */
function bedShell(sh: Shape, far: boolean, paint: Paint): T.BufferGeometry {
  // Near models open a dark gap between cab and bed; the distance stand-in keeps one closed body.
  const bed = sh.bed as {z: number; floor: number},
    z0 = bed.z + (far ? 0 : BED_GAP)
  const sts: Station[] = [stationAt(sh, z0), ...stationsOf(sh, far).filter(s => s[0] > z0 + 0.02)]
  const tags = far ? [0, 1, 3, 4] : [0, 1, 2, 3, 4],
    Tn = tags.length,
    m = 2 * Tn + 4
  const rings = sts.map(s => {
    const side = ringSide(sh, s),
      xi = s[6] - 0.065
    const right: [number, number][] = [...tags.map(t => side[t]), [xi, s[2]], [xi, bed.floor]]
    return [
      ...right.map(([x, y]) => [x, y, s[0]] as V3),
      ...right
        .slice()
        .reverse()
        .map(([x, y]) => [-x, y, s[0]] as V3),
    ]
  })
  const soup = new TriSoup(),
    liner: Tone = [C.bedLiner, M.TRIM]
  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i],
      r1 = rings[i + 1],
      yc = (sts[i][1] + sts[i][2]) / 2
    for (let q = 0; q < m; q++) {
      const a = r0[q],
        b = r0[(q + 1) % m],
        c = r1[(q + 1) % m],
        d = r1[q]
      const mx = (a[0] + b[0]) / 2,
        my = (a[1] + b[1]) / 2,
        mz = (a[2] + c[2]) / 2
      let out: V3 = [0, 1, 0],
        tone: Tone = liner
      if (q === m - 1) {
        out = [0, -1, 0]
        tone = [C.under, M.TRIM]
      } else if (q === Tn || q === Tn + 2) out = [q === Tn ? -1 : 1, 0, 0]
      else if (q === Tn - 1 || q === Tn + 3) tone = [paint(3, my, mz), M.PAINT]
      else if (q !== Tn + 1) {
        const lo = tags[q < Tn ? q : 2 * Tn + 2 - q]
        out = [mx, my - yc, 0]
        tone = lo === 0 ? [C.trim, M.TRIM] : [paint(lo, my, mz), M.PAINT]
      }
      soup.quad(a, b, c, d, out, tone[0], tone[1])
    }
  }
  return soup.build(SHELL_CREASE, true)
}

type PlateKind = CarPlate

/** Half width of the nose (end 0) or tail (end 1) cap at height y (below the belt line). */
const capX = (sh: Shape, end: 0 | 1, y: number) => sideX(sh, sh.st[end ? sh.st.length - 1 : 0][0], y)

/** Guilin C plate standing proud of the cap: raised frame, background, segmented glyph blocks (no draw call). */
function plate(cap: Cap, y: number, kind: PlateKind, far: boolean, x = 0) {
  const bg =
    kind === 'green' ? C.plateGreen : kind === 'yellow' ? C.plateYellow : kind === 'police' ? C.plateWhite : C.plateBlue
  if (far) {
    cap.quad(0.44, 0.13, x, y, 0.006, bg, M.TRIM)
    return
  }
  cap.k.box(0.46, 0.15, 0.012, x, y, cap.z(0.032), kind === 'blue' ? C.plateFrame : C.plateBlack, M.TRIM)
  if (kind === 'green') {
    cap.quad(0.43, 0.034, x, y + 0.0455, 0.0415, C.plateGreenTop, M.TRIM)
    cap.quad(0.43, 0.034, x, y + 0.0115, 0.0415, C.plateGreenMid, M.TRIM)
    cap.quad(0.43, 0.057, x, y - 0.034, 0.0415, C.plateGreen, M.TRIM)
  } else cap.quad(0.43, 0.125, x, y, 0.0415, bg, M.TRIM)
  const ink = kind === 'blue' ? C.plateInk : C.plateInkDark,
    text = PLATE_TEXT[kind]
  const n = [...text].filter(ch => ch !== '·').length,
    pitch = n === 8 ? 0.045 : 0.051
  for (const s of plateStrokes(text, pitch * 0.78, 0.078, pitch, 0.018))
    cap.quad(s.w, s.h, x + s.x * cap.d, y + s.y, 0.0445, kind === 'police' && s.i === n - 1 ? C.plateRed : ink, M.TRIM)
  // Stand-off bracket: the plate is carried by the bumper, never hovering in front of it.
  cap.k.box(0.3, 0.05, 0.03, x, y, cap.z(0.012), C.gloss, M.TRIM)
}

/** Headlamp signature on the nose cap (8 lamp languages, each layer ≥ 2 mm off the one below). */
function headLamps(cap: Cap, sh: Shape, lens: number) {
  const F = sh.feat,
    X = sh.x,
    {x, y, w, h} = F.head,
    k = cap.k
  const s0 = sh.st[0],
    capTop = s0[2] - 0.02
  if (sh.head === 'starRing') {
    // One unbroken LED star-ring in a smoked channel across the nose, 3 cm inside each cap corner: the light
    // ends square inside the dark channel and never wraps onto the painted corner.
    const ry = y + h * 0.35,
      half = Math.min(x + w / 2, capX(sh, 0, ry) - 0.012) - 0.03
    cap.box(2 * half, 0.05, 0.014, 0, ry, C.smoke, M.TRIM)
    cap.quad(2 * half - 0.04, 0.016, 0, ry, 0.0115, C.led, M.LAMP)
  }
  if (sh.head === 'blade' && X.through) cap.quad(2 * x, 0.009, 0, y + h * 0.3, 0.006, C.led, M.LAMP)
  // Off-roader: one straight LED bar across the grille bars between the round lamps.
  if (sh.head === 'roundRetro' && X.through) cap.quad(2 * x - h * 2.2, 0.022, 0, y - h * 0.15, 0.046, C.led, M.LAMP)
  if (X.mask) cap.quad(2 * x + w * 0.6, h * 1.4, 0, y - h * 0.2, 0.003, C.gloss, M.TRIM)
  for (const s of [-1, 1] as const) {
    const cx = s * x
    switch (sh.head) {
      case 'projector': {
        cap.box(w, h, 0.012, cx, y, C.smoke, M.TRIM)
        for (const ox of [-0.2, 0.13]) {
          cap.disc(h * 0.33, h * 0.33, 8, cx + s * w * ox, y - h * 0.1, 0.01, C.chrome, M.METAL)
          cap.disc(h * 0.23, h * 0.23, 8, cx + s * w * ox, y - h * 0.1, 0.012, lens, M.LAMP)
        }
        cap.quad(w * 0.86, 0.012, cx - s * w * 0.02, y + h * 0.5 - 0.014, 0.012, C.led, M.LAMP)
        cap.quad(0.012, h * 0.55, cx + s * (w / 2 - 0.02), y + h * 0.08, 0.012, C.led, M.LAMP)
        if (X.drl === 'doubleL') {
          cap.quad(w * 0.5, 0.01, cx + s * w * 0.2, y - h * 0.5 + 0.014, 0.012, C.led, M.LAMP)
          cap.quad(0.01, h * 0.5, cx - s * (w / 2 - 0.03), y - h * 0.18, 0.012, C.led, M.LAMP)
        } else cap.quad(0.035, h * 0.3, cx + s * (w / 2 - 0.048), y - h * 0.25, 0.012, C.amber, M.LAMP)
        break
      }
      case 'starRing': {
        // Upright split main lamps below the ring: smoked cavity with a chrome rim, two round projector lenses.
        const mx = s * (x + w * 0.22),
          my = y - h * 1.05
        cap.box(w * 0.46, h * 1.42, 0.008, mx, my, C.chrome, M.METAL)
        cap.box(w * 0.42, h * 1.3, 0.012, mx, my, C.smoke, M.TRIM)
        for (const dy of [0.3, -0.3]) {
          cap.disc(h * 0.24, h * 0.24, 10, mx + s * w * 0.03, my + dy * h, 0.0105, C.chrome, M.METAL)
          cap.disc(h * 0.17, h * 0.17, 10, mx + s * w * 0.03, my + dy * h, 0.0125, lens, M.LAMP)
        }
        cap.quad(0.012, h * 1.1, mx - s * w * 0.16, my, 0.012, C.led, M.LAMP)
        break
      }
      case 'splitTech': {
        cap.quad(w * 1.04, h * 0.62, cx, y + h * 0.2, 0.003, C.smoke, M.TRIM, s * 0.04)
        cap.quad(w, 0.016, cx, y + h * 0.36, 0.006, C.led, M.LAMP, s * 0.04)
        cap.quad(w * 0.78, 0.011, cx - s * w * 0.06, y + h * 0.1, 0.006, C.led, M.LAMP, s * 0.04)
        const mx = s * (x + w * 0.1),
          my = y - h * 1.15
        cap.box(w * 0.56, h * 0.85, 0.012, mx, my, C.smoke, M.TRIM)
        for (const ox of [-0.32, 0, 0.32]) cap.quad(w * 0.14, h * 0.4, mx + ox * w * 0.5, my, 0.012, lens, M.LAMP)
        if (X.drl === 'claw')
          for (const ox of [0, 0.045])
            cap.quad(0.016, h * 1.7, s * (x + w / 2 - 0.02 - ox), y - h * 0.45, 0.008, C.led, M.LAMP)
        break
      }
      case 'roundRetro': {
        const R = Math.max(0.045, Math.min(h * 0.95, (capTop - (F.grille.y + 0.02)) * 0.55)),
          sx = X.oval ? 1.32 : 1,
          ry = Math.min(y, capTop - R * 1.15)
        // Thick chrome bezel tube standing 3 cm proud, a dark recessed bowl inside it, LED halo and lens.
        const bezel = new T.CylinderGeometry(R * 1.14, R * 1.14, 0.032, 14, 1, true).rotateX(Math.PI / 2)
        k.add(bezel.scale(sx, 1, 1), C.chrome, M.METAL, cx, ry, cap.z(0.012))
        cap.ring(R * 0.98, R * 1.14, sx, 14, cx, ry, 0.028, C.chrome, M.METAL)
        // Bowl wider than the bezel: an oblique look into the tube always lands on dark, never on paint.
        cap.disc(R * 1.14 * sx + 0.012, R * 1.14 + 0.012, 14, cx, ry, 0.004, C.smoke, M.TRIM)
        cap.ring(R * 0.56, R * 0.74, sx, 12, cx, ry, 0.007, C.led)
        cap.disc(R * 0.38 * sx, R * 0.38, 10, cx, ry, 0.009, lens, M.LAMP)
        break
      }
      case 'waterdrop': {
        // Teardrop: round outer bulb, straight upper / lower edges tapering inward to a low tip. The whole smoked
        // housing stands 9 mm proud of the nose (never half-buried); the two LED strips run parallel to the
        // upper edge, fully inside the housing outline; chrome-ringed projector lens in the bulb.
        const ox = cx + s * w * 0.22,
          rx = w * 0.2,
          ry = h * 0.65
        const pts: [number, number][] = []
        for (let i = 0; i <= 8; i++) {
          const a = -Math.PI / 2 + (i / 8) * Math.PI
          pts.push([ox + s * Math.cos(a) * rx, y + Math.sin(a) * ry])
        }
        pts.push([cx - s * w * 0.5, y + h * 0.1], [cx - s * w * 0.6, y - h * 0.05], [cx - s * w * 0.45, y - h * 0.2])
        cap.slab(pts, 0.009, C.smoke, M.TRIM)
        cap.disc(ry * 0.62, ry * 0.62, 12, ox, y, 0.0105, C.chrome, M.METAL)
        cap.disc(ry * 0.48, ry * 0.48, 12, ox, y, 0.012, lens, M.LAMP)
        const ax = cx - s * w * 0.5,
          ay = y + h * 0.1,
          rot = s * Math.atan2(y + ry - ay, Math.abs(ox - ax)),
          len = Math.hypot(ox - ax, y + ry - ay),
          mx = (ax + ox) / 2,
          my = (ay + y + ry) / 2
        cap.quad(len * 0.82, 0.009, mx - s * len * 0.054, my - h * 0.2, 0.0115, C.led, M.LAMP, rot)
        cap.quad(len * 0.62, 0.006, mx - s * len * 0.114, my - h * 0.36, 0.0115, C.led, M.LAMP, rot)
        break
      }
      case 'blade': {
        cap.quad(w * 1.12, 0.024, cx, y + h * 0.3, 0.003, C.smoke, M.TRIM, s * 0.05)
        cap.quad(w * 1.08, 0.011, cx, y + h * 0.3, 0.006, C.led, M.LAMP, s * 0.05)
        cap.quad(w * 0.46, h * 0.5, s * (x + w * 0.22), y - h * 0.3, 0.003, C.smoke, M.TRIM)
        cap.disc(h * 0.16, h * 0.16, 8, s * (x + w * 0.22), y - h * 0.3, 0.006, lens, M.LAMP)
        const ex = s * (x + w * 0.5)
        if (X.drl === 'seven') {
          // 「7」: the blade turns down the outer edge of the lamp set as a sharp vertical LED leg.
          cap.quad(0.034, h * 1.3, ex - s * 0.017, y - h * 0.3, 0.003, C.smoke, M.TRIM)
          cap.quad(0.014, h * 1.22, ex - s * 0.017, y - h * 0.3, 0.006, C.led, M.LAMP)
        } else if (X.drl === 'sickle') {
          // Sickle: the blade tip hooks down and inward under the outer corner.
          cap.quad(0.011, h * 0.9, ex - s * w * 0.06, y - h * 0.05, 0.006, C.led, M.LAMP, s * 0.55)
        }
        break
      }
      case 'squareBox': {
        const bx = s * (x + w * 0.1),
          bh = Math.min(h * 1.35, capTop - y + h * 0.6)
        k.rbox(w * 0.62, bh, 0.03, 0.025, bx, y - h * 0.15, cap.z(0.011), C.smoke, M.TRIM)
        if (X.drl === 'matrix')
          for (let i = 0; i < 3; i++)
            cap.quad(h * 0.3, h * 0.3, bx - s * w * (0.18 - i * 0.18), y + h * (0.2 - i * 0.22), 0.028, C.led, M.LAMP)
        else {
          cap.disc(h * 0.42, h * 0.42, 10, bx, y - h * 0.15, 0.028, lens, M.LAMP)
          cap.ring(h * 0.46, h * 0.56, 1, 12, bx, y - h * 0.15, 0.0285, C.led)
        }
        break
      }
      case 'frogEye': {
        // Oval frog-eye lamps laid into the slope of the raised front wings: a chrome ring flush on the wing
        // surface and a low glass dome tilted with it (facing forward-up), never a disc stood upright.
        if (s < 0) frogEyes(k, sh, lens)
        break
      }
    }
  }
}

/** Frog-eye lamps on both raised front wings, tilted with the wing slope (sports coupe). */
function frogEyes(k: PartKit, sh: Shape, lens: number) {
  const z = sh.st[0][0] + 0.22,
    yb = at(sh, z, 2),
    slope = Math.atan2(at(sh, z + 0.08, 2) - at(sh, z - 0.08, 2), 0.16),
    rx = 0.065,
    rz = 0.1
  const flat = (r0: number, r1: number, sx: number, sz: number) =>
    (r0 > 0 ? new T.RingGeometry(r0, r1, 16) : new T.CircleGeometry(r1, 16))
      .rotateX(-Math.PI / 2)
      .scale(sx, 1, sz)
      .rotateX(-slope)
  for (const s of [-1, 1] as const) {
    const px = s * (at(sh, z, 6) - 0.087)
    // Deep smoked lamp-cavity surround (its outer edge stays on the wing top), then the chrome ring and a dark
    // bowl inside it: the lamp reads as a recessed headlight in the wing, never as a white sticker on the bonnet.
    k.add(flat(1, 1.14, rx + 0.012, rz + 0.012), C.smoke, M.TRIM, px, yb + 0.0025, z)
    k.add(flat(0.82, 1, rx + 0.012, rz + 0.012), C.chrome, M.METAL, px, yb + 0.003, z)
    k.add(flat(0, 0.82, rx + 0.012, rz + 0.012), C.smoke, M.TRIM, px, yb + 0.0028, z)
    // Clear glass dome over the bowl, and a projector lens core with a chrome rim at its centre.
    const dome = new T.SphereGeometry(1, 14, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(rx * 0.8, 0.026, rz * 0.8)
    k.add(dome.rotateX(-slope), C.glassS, M.GLASS, px, yb + 0.001, z)
    const core = new T.SphereGeometry(1, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2)
    k.add(
      core
        .clone()
        .scale(rx * 0.36, 0.03, rz * 0.36)
        .rotateX(-slope),
      C.chrome,
      M.METAL,
      px,
      yb + 0.001,
      z,
    )
    k.add(core.scale(rx * 0.26, 0.033, rz * 0.26).rotateX(-slope), lens, M.LAMP, px, yb + 0.001, z)
  }
}

/** Grille and lower intake on the nose cap (6 grille languages); emblem-free. */
function grille(cap: Cap, sh: Shape, paint: Paint) {
  const F = sh.feat,
    I = F.intake
  let {y, h} = F.grille
  const {w, slats} = F.grille
  const big =
    sh.grille === 'waterfall' ||
    sh.grille === 'hexMesh' ||
    sh.grille === 'offroadBar' ||
    sh.grille === 'hexSlat' ||
    sh.grille === 'trapMesh'
  if (big) {
    // Big-mouth grilles reach up between the lamps to just under the hood edge.
    const top = sh.st[0][2] - 0.032,
      bot = y - h / 2
    if (top > y + h / 2) [y, h] = [(top + bot) / 2, top - bot]
  }
  if (sh.grille === 'hexSlat' || sh.grille === 'trapMesh') {
    // Polygon mouths: chrome surround, gloss black field 2 mm in front of it, chrome bars / diamonds on top.
    const hex = sh.grille === 'hexSlat',
      t = 0.026,
      top = y + h / 2,
      bot = y - h / 2
    const outline = (inset: number): [number, number][] =>
      hex
        ? [
            [-w / 2 + inset, y],
            [-w * 0.42 + inset, top - inset],
            [w * 0.42 - inset, top - inset],
            [w / 2 - inset, y],
            [w * 0.4 - inset, bot + inset],
            [-w * 0.4 + inset, bot + inset],
          ]
        : [
            [-w * 0.4 + inset, top - inset],
            [w * 0.4 - inset, top - inset],
            [w / 2 - inset, bot + inset],
            [-w / 2 + inset, bot + inset],
          ]
    cap.slab(outline(0), 0.01, C.chrome, M.METAL)
    cap.poly(outline(t), 0.012, C.gloss, M.TRIM)
    if (hex)
      for (let i = 0; i < slats; i++) {
        const u = (i + 0.5) / slats - 0.5,
          sy = y + u * (h - 2 * t) * 0.92,
          half = (w / 2 - t) * (1 - Math.abs(u) * 0.36) - 0.012
        cap.quad(2 * half, 0.012, 0, sy, 0.014, C.chrome, M.METAL)
      }
    else
      for (let r = 0; r < 3; r++)
        for (let i = 0; i < 6; i++) {
          const v = (r + 0.5) / 3 - 0.5,
            half = (w / 2 - t) * (0.84 - v * 0.16) - 0.05,
            bx = ((i + (r % 2) * 0.5) / 5.5 - 0.5) * 2 * half,
            by = y + v * (h - 2 * t) * 0.8
          if (Math.abs(bx) <= half) cap.quad(0.04, 0.04, bx, by, 0.014, C.chrome, M.METAL, Math.PI / 4)
        }
    return
  }
  const frame = (fw: number, fh: number, t: number) => {
    for (const s of [-1, 1]) {
      cap.box(fw + t * 2, t, 0.03, 0, y + s * (fh / 2 + t / 2), C.chrome, M.METAL)
      cap.box(t, fh, 0.03, s * (fw / 2 + t / 2), y, C.chrome, M.METAL)
    }
  }
  if (sh.grille !== 'closedEv' && sh.grille !== 'retroOct') cap.box(w, h, 0.03, 0, y, C.gloss, M.TRIM)
  switch (sh.grille) {
    case 'slat':
      for (let i = 0; i < slats; i++) {
        const sy = y + (slats === 1 ? 0 : (i / (slats - 1) - 0.5) * h * 0.6)
        cap.box(w * 0.92, 0.014, 0.04, 0, sy, C.chrome, M.METAL)
      }
      if (sh.chrome) frame(w, h, 0.016)
      break
    case 'waterfall':
      frame(w, h, 0.022)
      for (let i = 0; i < slats; i++) {
        const bx = (i / (slats - 1) - 0.5) * w * 0.9
        cap.quad(0.012, h * 0.88, bx, y, 0.028, C.chrome, M.METAL)
      }
      break
    case 'hexMesh':
      // Bold chrome frame around a diamond mesh (two offset rows).
      frame(w, h, 0.03)
      for (let i = 0; i < 12; i++) {
        const r = i < 6 ? 0 : 1,
          bx = ((i % 6) + r * 0.5) / 6 - 0.46
        cap.quad(0.05, 0.05, bx * w, y + (r - 0.5) * h * 0.42, 0.028, C.chrome, M.METAL, Math.PI / 4)
      }
      break
    case 'offroadBar': {
      const tone = paint(9, y, cap.z0)
      for (let i = 0; i < 3; i++) cap.box(w * 0.96, h * 0.17, 0.045, 0, y + (i - 1) * h * 0.3, tone, M.PAINT)
      break
    }
    case 'retroOct':
      cap.disc(w * 0.56, h * 0.66, 8, 0, y, 0.004, C.chrome, M.METAL, Math.PI / 8)
      cap.disc(w * 0.5, h * 0.58, 8, 0, y, 0.006, C.gloss, M.TRIM, Math.PI / 8)
      cap.quad(w * 0.8, 0.014, 0, y, 0.008, C.chrome, M.METAL)
      break
    case 'closedEv':
      if (sh.x.smile)
        for (let i = 0; i < 4; i++) {
          const u = (i + 0.5) / 4 - 0.5
          cap.quad(I.w * 0.15, 0.016, u * I.w * 0.56, I.y + 0.205 + u * u * 0.14, 0.005, C.chrome, M.METAL, u * 0.45)
        }
      break
  }
}

/**
 * Lower bumper: one smoked intake slot (trapezoid, wider at the bottom) clamped 6 cm inside the cap outline, a
 * thin lip bar across it, and slim LED fog strips lying flush at the corners beside it. Nothing crosses anything:
 * no upright vents over the fog lamps, no bar poking out of the bumper corner.
 */
function lowerFascia(cap: Cap, sh: Shape) {
  const I = sh.feat.intake,
    ev = sh.grille === 'closedEv',
    ih = ev ? I.h * 1.4 : I.h,
    y0 = I.y - ih / 2,
    y1 = I.y + ih / 2,
    want = I.w * (ev ? 0.31 : 0.4)
  const hb = Math.min(want, capX(sh, 0, y0) - 0.06),
    ht = Math.min(want * (ev ? 0.84 : 0.95), capX(sh, 0, y1) - 0.06)
  if (hb > 0.1 && ht > 0.1) {
    cap.poly(
      [
        [-hb, y0],
        [hb, y0],
        [ht, y1],
        [-ht, y1],
      ],
      0.003,
      C.gloss,
      M.TRIM,
    )
    cap.quad(2 * Math.min(hb, ht) - 0.08, 0.008, 0, I.y, 0.0055, ev ? C.trim : C.chrome, ev ? M.TRIM : M.METAL)
  }
  const fy = sh.feat.fogY > 0 ? sh.feat.fogY : I.y,
    edge = capX(sh, 0, fy) - 0.05,
    len = Math.min(0.14, edge - Math.max(hb, ht, 0) - 0.04)
  if (len > 0.05)
    for (const s of [-1, 1]) {
      const cx = s * (edge - len / 2)
      cap.quad(len + 0.02, 0.03, cx, fy, 0.003, C.smoke, M.TRIM)
      cap.quad(len, 0.011, cx, fy, 0.0055, C.fog, M.LAMP)
    }
}

/** Tail lamps on the tail cap (5 lamp languages), plus reflectors. */
function tailLamps(cap: Cap, sh: Shape) {
  const F = sh.feat,
    {x, y, w, h, bar} = F.tail,
    sN = sh.st[sh.st.length - 1]
  const full = 2 * (x + w / 2)
  switch (sh.tail) {
    case 'bar':
      cap.quad(full, h * 0.7, 0, y, 0.003, C.smoke, M.TRIM)
      cap.quad(full - 0.04, h * 0.22, 0, y + h * 0.08, 0.006, C.tail, M.LAMP)
      for (const s of [-1, 1]) {
        cap.quad(w * 0.42, h * 0.4, s * (x + w * 0.22), y + h * 0.05, 0.007, C.brake, M.LAMP)
        cap.quad(w * 0.38, h * 0.14, s * (x + w * 0.22), y - h * 0.25, 0.007, C.amber, M.LAMP)
        cap.quad(0.06, h * 0.22, s * (x - w * 0.35), y - h * 0.22, 0.007, C.reverse, M.LAMP)
      }
      break
    case 'wing': {
      // Executive tailgate: one straight through lamp with square ends over both smoked corner clusters, and a
      // slim chrome strip over it of the same length (no angled wings, no double-arrow outline).
      const span = full - w * 0.1,
        ly = y + h * 0.2
      cap.quad(span + 0.02, h * 0.9 + 0.02, 0, y, 0.002, C.smoke, M.TRIM)
      cap.quad(span, 0.024, 0, ly, 0.006, C.tail, M.LAMP)
      cap.quad(span, 0.007, 0, ly + 0.021, 0.006, C.chrome, M.METAL)
      for (const s of [-1, 1]) {
        cap.quad(w * 0.42, h * 0.32, s * (x + w * 0.12), y - h * 0.15, 0.007, C.brake, M.LAMP)
        cap.quad(w * 0.09, h * 0.32, s * (x + w * 0.395), y - h * 0.15, 0.007, C.amber, M.LAMP)
        cap.quad(w * 0.16, h * 0.24, s * (x - w * 0.22), y - h * 0.15, 0.007, C.reverse, M.LAMP)
      }
      break
    }
    default:
      for (const s of [-1, 1] as const) {
        const cx = s * x
        if (sh.tail === 'vertical') {
          // Upright red-over-white clusters with rounded edges, tucked into the tailgate corners.
          const vw = F.tail.vertical ? w : 0.12,
            vh = F.tail.vertical ? h : Math.min(0.36, Math.max(0.22, h * 3)),
            vx = F.tail.vertical ? cx : s * (sN[5] - 0.11),
            vy = F.tail.vertical ? y : y + h / 2 - vh / 2
          // Optional dark frame: a smoked surround 12 mm wider all round, set just behind the lamp body.
          if (F.tail.frame) cap.k.rbox(vw + 0.024, vh + 0.024, 0.026, 0.014, vx, vy, cap.z(0.002), C.smoke, M.TRIM)
          cap.k.rbox(vw, vh, 0.03, 0.012, vx, vy, cap.z(0.004), C.tail, M.LAMP)
          cap.quad(vw * 0.7, vh * 0.24, vx, vy - vh * 0.3, 0.0215, C.reverse, M.LAMP)
          cap.quad(vw * 0.7, vh * 0.12, vx, vy - vh * 0.075, 0.0215, C.amber, M.LAMP)
          cap.quad(vw * 0.7, vh * 0.3, vx, vy + vh * 0.18, 0.0215, C.brake, M.LAMP)
        } else if (sh.tail === 'ring') {
          // Round (oval on `oval` cars) chrome-ringed tail lamps.
          const R = h * 0.75,
            ox = sh.x.oval ? 1.3 : 1
          cap.disc(R * 1.15 * ox, R * 1.15, 14, cx, y, 0.003, C.chrome, M.METAL)
          cap.disc(R * ox, R, 14, cx, y, 0.005, C.tail, M.LAMP)
          cap.ring(R * 0.45, R * 0.62, ox, 12, cx, y, 0.007, C.brake)
          const arc = new T.RingGeometry(R * 0.73, R * 0.94, 6, 1, (s > 0 ? -0.25 : 0.75) * Math.PI, Math.PI / 2)
          cap.k.add(arc.scale(ox, 1, 1), C.amber, M.LAMP, cx, y, cap.z(0.007))
          cap.disc(R * 0.25 * ox, R * 0.25, 8, cx, y, 0.007, C.reverse, M.LAMP)
        } else {
          cap.box(w + 0.02, h + 0.02, 0.012, cx, y, C.smoke, M.TRIM)
          cap.box(w, h, 0.015, cx, y, C.tail, M.LAMP)
          cap.quad(w * 0.5, h * 0.38, cx + s * w * 0.14, y + h * 0.12, 0.013, C.brake, M.LAMP)
          cap.quad(w * 0.3, h * 0.21, cx + s * w * 0.24, y - h * 0.235, 0.013, C.amber, M.LAMP)
          cap.quad(w * 0.22, h * 0.3, cx - s * w * 0.3, y - h * 0.22, 0.013, C.reverse, M.LAMP)
        }
      }
      if (sh.tail === 'twin' && bar) cap.quad(2 * (x - w / 2) + 0.04, 0.02, 0, bar, 0.006, C.tail, M.LAMP)
  }
  for (const s of [-1, 1]) cap.quad(0.12, 0.025, s * (sN[5] - 0.14), F.bumperR + 0.09, 0.006, C.tail, M.LAMP)
}

function details(k: PartKit, kind: CarKind, sh: Shape, far: boolean, paint: Paint) {
  const F = sh.feat,
    X = sh.x,
    zf = sh.st[0][0],
    zr = sh.st[sh.st.length - 1][0]
  const nose = new Cap(k, zf, -1),
    tail = new Cap(k, zr, 1),
    plateKind = CAR_CATALOG[kind].plate
  if (far) {
    for (const s of [-1, 1]) nose.quad(F.head.w, F.head.h, s * F.head.x, F.head.y, 0.004, C.led, M.LAMP)
    for (const s of [-1, 1]) tail.quad(F.tail.w, F.tail.h, s * F.tail.x, F.tail.y, 0.004, C.tail, M.LAMP)
    if (sh.tail === 'bar' || sh.tail === 'wing' || F.tail.bar)
      tail.quad(2 * F.tail.x - F.tail.w, 0.02, 0, F.tail.y, 0.004, C.tail, M.LAMP)
    plate(nose, F.plateF, plateKind, true)
    plate(tail, F.plateR, plateKind, true)
    return
  }
  const lens = X.halogen ? C.halogen : C.led
  grille(nose, sh, paint)
  headLamps(nose, sh, lens)
  lowerFascia(nose, sh)
  // Tube-bumper cars (extras: guards) carry the front plate on the bar face, not hidden behind it.
  if (X.guards) plate(new Cap(k, zf - 0.095, -1), sh.st[0][1] + 0.18, plateKind, false)
  else plate(nose, F.plateF, plateKind, false)
  tailLamps(tail, sh)
  // Rear bumper strip, clamped inside the tail cap so its corners never poke out of the bumper.
  const bumperHalf = Math.min(0.64, sh.st[sh.st.length - 1][5] * 0.8, capX(sh, 1, F.bumperR - 0.03) - 0.02)
  if (bumperHalf > 0.2) tail.box(2 * bumperHalf, 0.1, 0.05, 0, F.bumperR + 0.01, C.trim, M.TRIM)
  const plateX = F.plateRX ?? 0
  if (sh.tail === 'vertical') tail.quad(0.5, 0.19, plateX, F.plateR, 0.004, C.trim, M.TRIM)
  // Seat the third stop lamp on the actual rear-glass slope, including near-vertical hatches and pickup cabs.
  const [top, bottom] = sh.rg
  const z = top + (bottom - top) * 0.7
  const slope = Math.atan2(roofSurfY(sh, z + 0.01, 0) - roofSurfY(sh, z - 0.01, 0), 0.02)
  const lamp = new T.PlaneGeometry(0.32, 0.03).rotateX(-slope - Math.PI / 2)
  k.add(lamp, C.brake, M.LAMP, 0, roofSurfY(sh, z, 0) + 0.002 * Math.cos(slope), z - 0.002 * Math.sin(slope))
  plate(tail, F.plateR, plateKind, false, plateX)
  // Raised gloss-black window posts between the panes (B / C pillars, bus window posts).
  for (const [z0, z1, zone] of sh.zones)
    if (zone === 'pillar') for (const s of [-1, 1] as const) k.push(pillarTrim(sh, s, z0 + 0.004, z1 - 0.004, C.gloss))
  // Sides: mirrors (black stalk, body-colour shell, mirror glass, LED repeater), door handles, wheel-arch liners.
  const darkCaps = sh.roof === 'black'
  for (const s of [-1, 1] as const) {
    const {x, y, z} = F.mirror
    if (X.dropMirror) {
      // Streamlined teardrop sports mirror on a slim swept stalk.
      const shellTone: Tone = darkCaps ? [C.gloss, M.TRIM] : [paint(9, y, z), M.PAINT]
      k.tube(0.011, [s * (x - 0.01), y - 0.03, z + 0.03], [s * (x + 0.06), y, z + 0.01], C.gloss, M.TRIM, 5)
      // Half-ellipsoid shell rounded toward the nose, open back closed by the mirror glass.
      const cup = new T.SphereGeometry(1, 12, 6, Math.PI, Math.PI).scale(0.085, 0.042, 0.075)
      k.add(cup, shellTone[0], shellTone[1], s * (x + 0.12), y, z + 0.04)
      new Cap(k, z + 0.04, 1).disc(0.084, 0.041, 12, s * (x + 0.12), y, 0.001, C.mirror, M.GLASS)
      k.box(0.07, 0.008, 0.012, s * (x + 0.13), y - 0.03, z - 0.012, C.repeater, M.LAMP)
    } else if (!X.busMirror) {
      k.box(0.1, 0.028, 0.05, s * (x + 0.03), y, z, C.gloss, M.TRIM)
      const shellTone: Tone = darkCaps ? [C.gloss, M.TRIM] : [paint(9, y, z), M.PAINT]
      k.add(frustumBox(0.15, 0.08, 0.13, 0.07, 0.09), shellTone[0], shellTone[1], s * (x + 0.11), y - 0.045, z + 0.01)
      new Cap(k, z + 0.051, 1).quad(0.12, 0.065, s * (x + 0.11), y, 0.001, C.mirror, M.GLASS)
      k.box(0.11, 0.012, 0.02, s * (x + 0.11), y - 0.03, z - 0.034, C.repeater, M.LAMP)
    }
    for (const hz of F.handles.z)
      k.box(0.022, 0.028, 0.15, s * (sideX(sh, hz, F.handles.y) + 0.008), F.handles.y, hz, C.chrome, M.METAL)
    for (const wz of sh.wz) {
      k.push(wheelLiner(sh, s, wz))
      if (sh.archTrim) k.push(archMoulding(sh, s, wz))
    }
  }
  for (const wx of [-0.24, 0.2])
    k.box(0.44, 0.012, 0.022, wx, at(sh, F.wiperZ, 3) + 0.014, F.wiperZ, C.gloss, M.TRIM, 0, 0.06, 0)
  if (F.fin !== undefined && !sh.bed && sh.roof !== 'glass')
    k.add(frustumBox(0.07, 0.17, 0.02, 0.06, 0.065, 0.04), C.gloss, M.TRIM, 0, roofY(sh, F.fin) - 0.004, F.fin)
}

/** Taxi roof sign: dark base, white trapezoid shell, lit front and back faces (green = vacant EV, red = ICE). */
function roofSign(k: PartKit, sh: Shape, band: number, far: boolean) {
  const z = 0.05,
    y = roofY(sh, z),
    wb = 0.6,
    db = 0.28,
    wt = 0.48,
    dt = 0.18,
    h = 0.16,
    y0 = y + 0.02
  if (!far) k.box(0.64, 0.03, 0.32, 0, y + 0.006, z, C.gloss, M.TRIM)
  k.add(frustumBox(wb, db, wt, dt, h), C.signShell, M.TRIM, 0, y0, z)
  const alpha = Math.atan2((db - dt) / 2, h),
    slant = Math.hypot((db - dt) / 2, h)
  for (const d of [-1, 1]) {
    const g = new T.PlaneGeometry(((wb + wt) / 2) * 0.86, slant * 0.56).rotateX(d < 0 ? Math.PI + alpha : -alpha)
    k.add(g, band, M.LAMP, 0, y0 + h / 2 + 0.004 * Math.sin(alpha), z + d * ((db + dt) / 4 + 0.004 * Math.cos(alpha)))
  }
}

/** Roof rails at half-spacing x between z0 and z1: a tube riding 4 cm over the real roof surface on end feet. */
function roofRail(k: PartKit, sh: Shape, x: number, z0: number, z1: number, color: number, cls: VehicleMatClass) {
  const zs = [0, 1 / 3, 2 / 3, 1].map(t => z0 + (z1 - z0) * t)
  for (const s of [-1, 1]) {
    k.path(
      0.014,
      zs.map((z): V3 => [s * x, roofSurfY(sh, z, x) + 0.04, z]),
      color,
      cls,
      5,
    )
    for (const fz of [z0 + 0.04, z1 - 0.04])
      k.box(0.032, 0.055, 0.1, s * x, roofSurfY(sh, fz, x) + 0.02, fz, C.gloss, M.TRIM)
  }
}

function extras(k: PartKit, kind: CarKind, sh: Shape, far: boolean, paint: Paint) {
  const X = sh.x,
    s0 = sh.st[0],
    sN = sh.st[sh.st.length - 1],
    zf = s0[0],
    zr = sN[0],
    tail = new Cap(k, zr, 1),
    body = (y: number, z: number) => paint(9, y, z)
  const roofTone: Tone = sh.roof === 'body' || sh.roof === 'float' ? [body(1.5, 0), M.PAINT] : [C.gloss, M.TRIM]
  if (kind === 'taxi_ev' || kind === 'taxi_ice') {
    roofSign(k, sh, kind === 'taxi_ev' ? C.signGreen : C.signRed, far)
    if (kind === 'taxi_ev' && !far)
      for (const s of [-1, 1] as const) {
        // Original livery: a warm-yellow sweep rising from the front door to the rear quarter with diagonal-cut
        // ends, and a hairline companion stripe above it.
        k.push(sideStrip(sh, s, -0.62, 1.02, 0.6, 0.655, C.taxiYellow, 0.006, M.PAINT, 0.07, 0.16))
        k.push(sideStrip(sh, s, -0.42, 0.98, 0.672, 0.684, C.taxiYellow, 0.006, M.PAINT, 0.07, 0.12))
      }
    if (kind === 'taxi_ice' && !far)
      for (const s of [-1, 1] as const) {
        // Original blue-and-white door mark on the front doors only.
        k.push(sideStrip(sh, s, -0.72, -0.24, 0.7, 0.735, C.stripeBlue))
        k.push(sideStrip(sh, s, -0.72, -0.24, 0.742, 0.76, C.cream))
      }
  } else if (kind === 'police') {
    const z = -0.12,
      y = roofY(sh, z)
    if (far) {
      k.box(0.46, 0.085, 0.22, -0.25, y + 0.06, z, C.policeRed, M.LAMP)
      k.box(0.46, 0.085, 0.22, 0.25, y + 0.06, z, C.policeLamp, M.LAMP)
    } else {
      // Slim lightbar: black base on two feet, red / blue lenses with a clear centre module.
      for (const fz of [-0.07, 0.07]) k.box(0.9, 0.03, 0.05, 0, y + 0.008, z + fz, C.gloss, M.TRIM)
      k.rbox(1.08, 0.03, 0.25, 0.012, 0, y + 0.035, z, C.gloss, M.TRIM)
      k.rbox(0.46, 0.07, 0.21, 0.022, -0.28, y + 0.083, z, C.policeRed, M.LAMP)
      k.rbox(0.46, 0.07, 0.21, 0.022, 0.28, y + 0.083, z, C.policeLamp, M.LAMP)
      k.rbox(0.09, 0.066, 0.2, 0.02, 0, y + 0.082, z, C.led, M.LAMP)
      // Livery: a straight dark-blue belt band from nose to tail, a hairline above it, and three parallel
      // diagonal-cut slashes on the rear door (no hollow badge frames).
      for (const s of [-1, 1] as const) {
        k.push(sideStrip(sh, s, -1.85, 2.1, 0.7, 0.77, C.policeBlue, 0.007))
        k.push(sideStrip(sh, s, -1.6, 1.9, 0.785, 0.795, C.policeBlue, 0.007))
        for (const z0 of [0.36, 0.52, 0.68])
          k.push(sideStrip(sh, s, z0, z0 + 0.07, 0.5, 0.675, C.policeBlue, 0.008, M.PAINT, 0, 0.1))
      }
    }
  }
  if (sh.x.spare === 'wheel') {
    // Full-size spare centred on the side-hinged tailgate: chunky tyre under a body-colour hard cover with a
    // chrome ring, on a short black bracket.
    const R = sh.r * 0.96,
      hw = sh.tw * 0.45,
      ys = sN[1] + 0.66,
      xs = 0.1,
      zs = zr + hw + 0.05
    const tyre: [number, number][] = far
      ? [
          [R, -hw],
          [R, hw],
        ]
      : [
          [R * 0.7, -hw],
          [R, -hw * 0.5],
          [R, hw * 0.4],
          [R * 0.94, hw * 0.9],
          [R * 0.74, hw],
        ]
    k.add(latheX(tyre, far ? 8 : 16, 50).rotateY(-Math.PI / 2), C.tire, M.RUBBER, xs, ys, zs)
    const back = new Cap(k, zs + hw, 1)
    back.disc(R * 0.76, R * 0.76, far ? 6 : 16, xs, ys, 0.002, body(ys, zs), M.PAINT)
    if (!far) {
      back.ring(R * 0.6, R * 0.66, 1, 16, xs, ys, 0.004, C.chrome, M.METAL)
      // Tyre's tailgate side closed, and a stout bracket from the tailgate into the hub.
      new Cap(k, zs - hw, -1).disc(R * 0.72, R * 0.72, 12, xs, ys, 0.001, C.tire, M.RUBBER)
      tail.box(0.16, 0.16, zs - hw - zr + 0.01, xs, ys, C.gloss, M.TRIM)
    }
  }
  if (sh.x.ac) {
    const z = 0.4,
      y = roofY(sh, z)
    if (far) k.box(1.2, 0.2, 1.4, 0, y + 0.09, z, C.acWhite, M.PLAIN)
    else {
      k.rbox(1.24, 0.22, 1.5, 0.07, 0, y + 0.1, z, C.acWhite, M.PLAIN)
      for (const dz of [-0.35, 0.35]) k.box(0.9, 0.01, 0.34, 0, y + 0.215, z + dz, C.gloss, M.TRIM)
    }
  }
  if (sh.bed) {
    // Tailgate closing the bed's open end: painted outer skin, liner face inside.
    k.box(2 * sN[5] - 0.01, sN[2] - sN[1] - 0.03, 0.05, 0, (sN[1] + sN[2] + 0.03) / 2, zr - 0.025, body(1, zr), M.PAINT)
    const fl = sh.bed.floor,
      zc = sh.bed.z,
      zw = zc + BED_GAP
    if (!far) {
      k.box(2 * sN[6] - 0.16, sN[2] - fl - 0.04, 0.008, 0, (fl + sN[2]) / 2, zr - 0.054, C.bedLiner, M.TRIM)
      // Bed front wall: painted bulkhead facing the cab across the gap, liner face toward the load floor.
      const wall = ringSide(sh, stationAt(sh, zw)).slice(0, 5)
      const outline: [number, number][] = [...wall, ...wall.map(([x, y]): [number, number] => [-x, y]).reverse()]
      new Cap(k, zw, -1).poly(outline, 0, body(1, zw), M.PAINT)
      new Cap(k, zw, 1).poly(outline, 0, C.bedLiner, M.TRIM)
      // Deep shadow between cab and bed (chassis showing through), 4 cm inside the skins.
      const gx = Math.min(at(sh, zc, 4), at(sh, zw, 4)) - 0.04,
        gy0 = at(sh, zc, 1) + 0.06,
        gy1 = at(sh, zw, 2) - 0.04
      k.box(2 * gx, gy1 - gy0, BED_GAP + 0.01, 0, (gy0 + gy1) / 2, zc + BED_GAP / 2, C.under, M.TRIM)
      // Cab back: recessed dark rear window in a gloss frame on the painted back wall.
      const back = new Cap(k, zc, 1),
        yb = at(sh, zc, 2),
        gh = at(sh, zc, 3) - yb,
        wy0 = yb + 0.1,
        wy1 = yb + gh * 0.82,
        wx = at(sh, zc, 7) - 0.1
      back.quad(2 * wx + 0.05, wy1 - wy0 + 0.05, 0, (wy0 + wy1) / 2, 0.002, C.gloss, M.TRIM)
      back.quad(2 * wx, wy1 - wy0, 0, (wy0 + wy1) / 2, 0.004, C.glassS, M.GLASS)
      back.quad(0.03, wy1 - wy0, 0, (wy0 + wy1) / 2, 0.005, C.gloss, M.TRIM)
    }
  }
  if (far) return
  if (X.stripes) {
    // Twin slim retro racing stripes from the nose to the windshield base, a shade darker than the body, laid
    // 3 mm over the flat bonnet panel through the same stations as the shell (no gaps, no z-fighting).
    const z0 = zf + 0.12,
      z1 = sh.ws[0] - 0.03,
      zs = [z0, ...sh.st.map(t => t[0]).filter(z => z > z0 + 0.01 && z < z1 - 0.01), z1],
      soup = new TriSoup()
    const p = (x: number, z: number): V3 => [x, roofSurfY(sh, z, x) + 0.003, z]
    const baseCol = new T.Color(paint(10, p(0, z0)[1], z0))
    const lum = baseCol.r * 0.299 + baseCol.g * 0.587 + baseCol.b * 0.114
    const stripeCol = lum < 0.38 ? C.roofCream : C.gloss
    for (const s of [-1, 1])
      for (let i = 0; i < zs.length - 1; i++) {
        const [a, b] = [zs[i], zs[i + 1]]
        soup.quad(p(s * 0.11, a), p(s * 0.2, a), p(s * 0.2, b), p(s * 0.11, b), [0, 1, 0], stripeCol, M.TRIM)
      }
    k.push(soup.build(30, true))
  }
  if (kind === 'sedan') k.box(1.3, 0.022, 0.12, 0, at(sh, 2.08, 3) + 0.012, 2.08, body(1, 2.08), M.PAINT, -0.12)
  if (X.rails) {
    const z0 = sh.roofZ[0] + 0.15,
      z1 = sh.roofZ[1] - 0.04
    const x = Math.min(at(sh, z0, 7), at(sh, z1, 7)) * 0.9
    roofRail(k, sh, x, z0, z1, X.rails === 'silver' ? C.skid : C.gloss, X.rails === 'silver' ? M.METAL : M.TRIM)
  }
  if (X.rack) {
    // Expedition rack: two side rails held by four upright feet standing on the roof surface, three cross bars;
    // rail ends stop 20 / 15 cm inside the roof panel.
    const z0 = sh.roofZ[0] + 0.2,
      z1 = sh.roofZ[1] - 0.15,
      x = at(sh, 0.5, 7) * 0.88
    const ry = Math.max(roofSurfY(sh, z0, x), roofSurfY(sh, z1, x), roofSurfY(sh, (z0 + z1) / 2, x)) + 0.1
    for (const s of [-1, 1]) {
      k.box(0.045, 0.045, z1 - z0, s * x, ry, (z0 + z1) / 2, C.gloss, M.TRIM)
      for (const fz of [z0 + 0.06, z1 - 0.06]) {
        const fy = roofSurfY(sh, fz, x) - 0.006
        k.box(0.04, ry - fy, 0.06, s * x, (ry + fy) / 2, fz, C.trim, M.TRIM)
      }
    }
    for (let i = 0; i < 3; i++) {
      const z = z0 + ((z1 - z0) * (i + 0.5)) / 3
      k.box(2 * x, 0.025, 0.04, 0, ry + 0.012, z, C.gloss, M.TRIM)
    }
  }
  if (X.lidar !== undefined) {
    const z = X.lidar,
      y = roofY(sh, z)
    k.rbox(0.22, 0.075, 0.18, 0.03, 0, y + 0.028, z, C.gloss, M.TRIM)
    new Cap(k, z - 0.091, -1).quad(0.16, 0.035, 0, y + 0.035, 0.002, C.glassF, M.GLASS)
  }
  // Spoilers: trunk lip / duck tail on the deck end, fixed wing on stands, roof spoiler over the hatch glass.
  const deckZ = zr - 0.17,
    deckW = at(sh, deckZ, 7) * 1.85
  if (X.spoiler === 'lip' || X.spoiler === 'duck') {
    const duck = X.spoiler === 'duck',
      sy = at(sh, deckZ, 3) + (duck ? 0.03 : 0.012)
    k.box(deckW, duck ? 0.04 : 0.022, duck ? 0.16 : 0.12, 0, sy, deckZ, body(1, deckZ), M.PAINT, duck ? -0.28 : -0.12)
  }
  if (X.spoiler === 'wing') {
    const wy = at(sh, deckZ, 3) + 0.14
    k.rbox(deckW * 0.92, 0.03, 0.22, 0.012, 0, wy, deckZ, body(wy, deckZ), M.PAINT, -0.06)
    // Two slim swept struts leaning back from the deck to the wing.
    for (const s of [-1, 1]) {
      const sx = s * deckW * 0.3,
        sy = roofSurfY(sh, deckZ + 0.06, sx) - 0.01
      k.tube(0.011, [sx, sy, deckZ + 0.06], [sx, wy - 0.012, deckZ - 0.03], C.gloss, M.TRIM, 6)
    }
  }
  if (X.spoiler === 'roof' || X.spoiler === 'twin') {
    const z = sh.rg[0] + 0.03,
      w = at(sh, z, 7) * 2
    k.box(w, 0.035, 0.22, 0, roofY(sh, z) + 0.005, z + 0.05, roofTone[0], roofTone[1], 0.12)
    if (X.spoiler === 'twin')
      k.box(w * 0.9, 0.025, 0.12, 0, at(sh, sh.rg[1], 3) + 0.02, sh.rg[1], C.gloss, M.TRIM, -0.2)
  }
  if (X.spare === 'box') {
    tail.k.rbox(0.56, 0.42, 0.2, 0.05, 0, sN[1] + 0.68, tail.z(0.1), C.toolGrey, M.TRIM)
    tail.quad(0.4, 0.03, 0, sN[1] + 0.68, 0.201, C.skid, M.METAL)
  }
  if (X.skid || X.guards) {
    const nose = new Cap(k, zf, -1)
    nose.box(s0[5] * 1.1, 0.05, 0.05, 0, s0[1] + 0.06, C.skid, M.METAL)
    tail.box(sN[5] * 1.1, 0.05, 0.05, 0, sN[1] + 0.07, C.skid, M.METAL)
    if (X.guards) {
      // Competition bumpers: black tube bars proud of both caps, with red tow hooks.
      nose.k.rbox(s0[5] * 2.02, 0.16, 0.14, 0.03, 0, s0[1] + 0.18, zf - 0.05, C.guard, M.TRIM)
      tail.k.rbox(sN[5] * 2.02, 0.16, 0.12, 0.03, 0, sN[1] + 0.16, zr + 0.04, C.guard, M.TRIM)
    }
  }
  if (X.steps)
    for (const s of [-1, 1]) {
      // Side step tucked between the arches (ends 8 cm clear of each opening), on two under-body arms.
      const z0 = sh.wz[0] + sh.arch + 0.08,
        z1 = sh.wz[1] - sh.arch - 0.08,
        zm = (z0 + z1) / 2,
        sy = sh.r * 0.85,
        sx = sideX(sh, zm, sy + 0.03)
      k.box(0.11, 0.032, z1 - z0, s * (sx + 0.03), sy, zm, C.skid, M.METAL)
      k.box(0.04, 0.05, z1 - z0 - 0.3, s * (sx - 0.005), sy + 0.035, zm, C.gloss, M.TRIM)
      for (const t of [0.18, 0.82]) {
        const az = z0 + (z1 - z0) * t
        k.box(0.24, 0.035, 0.04, s * (sx - 0.1), sy - 0.005, az, C.gloss, M.TRIM)
      }
    }
  if (sh.bed) {
    // x: centre of the bed-rail cap (outer skin → liner wall 6.5 cm inboard), so bars stand on the rails.
    const zb = sh.bed.z + BED_GAP + 0.1,
      yb = at(sh, zb, 2),
      x = at(sh, zb, 6) - 0.033
    if (X.rollbar) {
      // Black sports bar behind the cab: a hoop, and on each side a brace running back (+z) from the hoop's top
      // corner down to the same side's bed rail — inside the rails, never across the cab glass.
      const yt = yb + 0.42,
        zt = zb + 0.04
      k.path(
        0.03,
        [-x, -x, x, x].map((px, i): V3 => (i % 3 ? [px, yt, zt] : [px, yb, zb])),
        C.gloss,
        M.TRIM,
        6,
      )
      for (const s of [-1, 1]) k.tube(0.02, [s * x, yt - 0.03, zt + 0.02], [s * x, yb, zt + 0.5], C.gloss, M.TRIM, 6)
    }
    if (X.toolbox) {
      // Deep-grey metal cross-bed tool chest behind the cab, with a ribbed lid and two latches.
      const tz = zb + 0.22,
        ty = sh.bed.floor + 0.4
      k.rbox(2 * x + 0.06, 0.4, 0.5, 0.02, 0, ty - 0.2, tz, C.toolGrey, M.METAL)
      for (const dz of [-0.12, 0, 0.12]) k.box(2 * x, 0.01, 0.025, 0, ty + 0.004, tz + dz, C.steel, M.METAL)
      for (const s of [-1, 1]) k.box(0.08, 0.05, 0.02, s * x * 0.5, ty - 0.06, tz + 0.255, C.chrome, M.METAL)
    }
  }
  if (X.beacon) {
    // Roof warning bar on the cab's front roof: black base, amber lens with black segment bands.
    const z = sh.roofZ[0] + 0.13,
      y = roofSurfY(sh, z, 0.42)
    k.box(0.9, 0.04, 0.22, 0, y + 0.015, z, C.gloss, M.TRIM)
    k.rbox(0.84, 0.07, 0.18, 0.025, 0, y + 0.065, z, C.beacon, M.LAMP)
    if (X.warnBar) for (const bx of [-0.3, -0.1, 0.1, 0.3]) k.box(0.06, 0.074, 0.186, bx, y + 0.065, z, C.gloss, M.TRIM)
  }
  if (X.exhaust)
    for (const s of [-1, 1]) {
      const ex = s * sN[5] * 0.58
      if (X.exhaust === 'quad') {
        tail.quad(0.17, 0.055, ex, sN[1] + 0.09, 0.03, C.chrome, M.METAL)
        tail.quad(0.14, 0.035, ex, sN[1] + 0.09, 0.032, C.gloss, M.TRIM)
      } else k.cyl(0.035, 0.035, 0.1, 8, ex, sN[1] + 0.08, zr - 0.02, C.chrome, M.METAL, 'z', true)
    }
  if (X.rearDoors) {
    tail.quad(0.012, sN[2] - sN[1] + 0.5, 0, (sN[1] + sN[2] + 0.5) / 2, 0.003, C.gloss, M.TRIM)
    for (const s of [-1, 1]) tail.box(0.03, 0.12, 0.03, s * 0.07, sN[2] - 0.05, C.chrome, M.METAL)
  }
  if (X.busDoor) {
    // Passenger door on the kerb side (+x) fully clear of the front arch, under the door glass bay (MINIBUS win):
    // lower door glass and narrow shut lines laid flush on the outer side sheet (sideX + 4 mm), no frame boxes.
    const [d0, d1] = [sh.wz[0] + sh.arch + 0.09, -0.6],
      yLow = Math.max(sillY(sh, d0), sillY(sh, d1)) + 0.04,
      yTop = (z: number) => at(sh, z, 2) - 0.006
    k.push(sideStrip(sh, 1, d0 + 0.05, d1 - 0.05, yLow + 0.26, yTop(d1) - 0.05, C.glassS, 0.007, M.GLASS))
    for (const z of [d0, d1, (d0 + d1) / 2])
      k.push(sideStrip(sh, 1, z - 0.003, z + 0.003, yLow, yTop(z), C.gloss, 0.007, M.TRIM))
    k.push(sideStrip(sh, 1, d0, d1, yLow, yLow + 0.006, C.gloss, 0.007, M.TRIM))
  }
  if (X.busMirror)
    for (const s of [-1, 1] as const) {
      // Compact coach mirrors on short arms from the roof corners, hanging neatly beside the screen.
      const z0 = zf + 0.28,
        x0 = at(sh, z0, 7) * 0.96,
        y0 = roofY(sh, z0) - 0.08
      const xm = s * (x0 + 0.085)
      k.path(
        0.01,
        [
          [s * x0, y0, z0],
          [xm, y0 - 0.03, zf + 0.08],
          [xm, y0 - 0.24, zf - 0.01],
        ],
        C.gloss,
        M.TRIM,
        4,
      )
      k.box(0.085, 0.21, 0.035, xm, y0 - 0.35, zf - 0.01, C.gloss, M.TRIM)
      new Cap(k, zf - 0.0285, -1).quad(0.072, 0.185, xm, y0 - 0.35, 0.001, C.mirror, M.GLASS)
    }
}

export interface CarBuildOptions {
  /** Body colour for PAINT quads of plain cars (white = traffic per-instance paint). */
  paint?: number
  /** Distance stand-in (< 380 tris). */
  far?: boolean
  /** Include the four wheels (static cars); the dynamic player car spins its own. */
  wheels?: boolean
  /** Brake calipers on static wheels. */
  caliper?: boolean
}

/**
 * Builds one car (pre-scale, nose toward −Z, tyres on y = 0). `userData.wheels` holds the four tyre contact
 * points (x, 0, z) for ground alignment. Near models 1,600–3,100 tris, distance LODs < 380 tris.
 */
export function buildCarGeometry(kind: CarKind, options: CarBuildOptions = {}): T.BufferGeometry {
  const far = !!options.far,
    paint = options.paint ?? 0xffffff
  const k = new PartKit()
  let layout: CarLayout
  if (isCabOver(kind)) {
    layout = CABOVER[kind]
    if (kind === 'truck') truckBody(k, far, paint)
    else flatbedBody(k, far, paint)
  } else {
    const sh = shapeOf(kind),
      livered = livery(kind, paint, far)
    layout = sh
    for (const g of shell(sh, far, livered, sh.bed ? sh.bed.z : undefined)) k.push(g)
    if (sh.bed) k.push(bedShell(sh, far, livered))
    details(k, kind, sh, far, livered)
    extras(k, kind, sh, far, livered)
  }
  const e = CAR_CATALOG[kind]
  if (options.wheels ?? true)
    for (const s of [-1, 1] as const)
      for (const wz of layout.wz) {
        const caliper = !far && !isCabOver(kind) && (options.caliper ?? true) ? e.caliper : undefined
        const g = buildWheel(e.wheel, layout.r, layout.tw, {far, caliper})
        if (s < 0) mirrorX(g)
        g.translate(s * layout.track, layout.r, wz)
        k.push(g)
        // Truck: inner rear dual tucked behind the outer wheel; only its tread and inner face ever show.
        if (kind === 'truck' && wz > 0 && !far)
          k.cyl(layout.r, layout.r, layout.tw, 12, s * (layout.track - 0.26), layout.r, wz, C.tire, M.RUBBER, 'x')
      }
  const g = k.merge()
  g.userData.wheels = layout.wz.flatMap(z => [
    {x: -layout.track, y: 0, z},
    {x: layout.track, y: 0, z},
  ])
  g.userData.kind = kind
  return g
}

/** One spinning wheel for the dynamic player car (no caliper: it stays on the knuckle). */
export function buildCarWheel(kind: CarKind, side: -1 | 1): T.BufferGeometry {
  const l = carLayout(kind)
  const g = buildWheel(CAR_CATALOG[kind].wheel, l.r, l.tw)
  return side < 0 ? mirrorX(g) : g
}

/** Brake caliper for the dynamic car, in the wheel's steering frame (right-hand side; mirror x for the left). */
export function carCaliper(kind: CarKind): T.BufferGeometry {
  const l = carLayout(kind),
    k = new PartKit()
  wheelCaliper(k, l.r, l.tw / 2, CAR_CATALOG[kind].caliper)
  return k.merge()
}

// ---------------------------------------------------------------------------------------------------------------
// Cab-over trucks: the light box truck and the Guangxi drop-side micro truck share one cab (the micro truck's is
// the same cab at 86 % scale).

/** Cab-over cab at light-truck size, centre z −1.78, front face z −2.48. */
function truckCab(k: PartKit, paint: number, plateKind: PlateKind) {
  const zc = -2.48,
    {r} = CABOVER.truck,
    wz0 = CABOVER.truck.wz[0]
  k.rbox(1.86, 0.66, 1.4, 0.06, 0, 1.11, -1.78, paint, M.PAINT)
  const gh = 0.62,
    db = 1.4,
    dt = 1.2,
    topZ = 0.06,
    y0 = 1.43
  k.add(frustumBox(1.86, db, 1.8, dt, gh, topZ), paint, M.PAINT, 0, y0, -1.78)
  const lean = Math.atan2((db - dt) / 2 + topZ, gh),
    slant = Math.hypot((db - dt) / 2 + topZ, gh),
    wsH = slant * 0.8
  // Windshield parts are laid in the glass plane (local +y runs down the glass) and lifted `off` along its normal.
  const onGlass = (g: T.BufferGeometry, color: number, cls: VehicleMatClass, off: number) =>
    k.add(
      g.rotateX(Math.PI + lean),
      color,
      cls,
      0,
      y0 + gh * 0.5 + off * Math.sin(lean),
      -1.78 - (db / 2 + dt / 2 - topZ) / 2 - off * Math.cos(lean),
    )
  onGlass(new T.PlaneGeometry(1.6, wsH), C.glassF, M.GLASS, 0.005)
  for (const v of [-1, 1])
    onGlass(new T.PlaneGeometry(1.66, 0.035).translate(0, (v * wsH) / 2, 0), C.gloss, M.TRIM, 0.007)
  for (const u of [-1, 1]) onGlass(new T.PlaneGeometry(0.035, wsH).translate(u * 0.8, 0, 0), C.gloss, M.TRIM, 0.007)
  for (const u of [-0.42, 0.36])
    onGlass(new T.BoxGeometry(0.62, 0.014, 0.01).rotateZ(0.07).translate(u, wsH / 2 - 0.06, 0), C.gloss, M.TRIM, 0.013)
  const front = new Cap(k, zc, -1)
  for (const s of [-1, 1] as const) {
    const side = (w: number, h: number, x: number, y: number, z: number, color: number, cls: VehicleMatClass) =>
      k.add(new T.PlaneGeometry(w, h).rotateY((s * Math.PI) / 2), color, cls, s * x, y, z)
    side(0.62, 0.44, 0.925, y0 + 0.3, -2.05, C.glassS, M.GLASS)
    for (const dy of [-1, 1]) side(0.66, 0.03, 0.927, y0 + 0.3 + dy * 0.22, -2.05, C.gloss, M.TRIM)
    for (const dz of [-1, 1]) side(0.03, 0.47, 0.927, y0 + 0.3, -2.05 + dz * 0.31, C.gloss, M.TRIM)
    // Door shut lines (front, rear, bottom), recessed pull handle.
    k.box(0.012, 0.62, 0.02, s * 0.935, 1.12, -1.36, C.gloss, M.TRIM)
    k.box(0.012, 0.6, 0.02, s * 0.935, 1.125, -2.3, C.gloss, M.TRIM)
    k.box(0.012, 0.012, 0.94, s * 0.935, 0.86, -1.83, C.gloss, M.TRIM)
    k.box(0.03, 0.04, 0.12, s * 0.945, 1.28, -1.52, C.chrome, M.METAL)
    // Front arch flare over the steer wheel and a boarding step behind it.
    k.add(fenderArc(r + 0.07, 0.1, 0.04, 0.18, Math.PI - 0.18, 6), C.trim, M.TRIM, s * 0.9, r, wz0)
    // Boarding step under the door, carried by a bracket from the under-cab block.
    k.box(0.22, 0.035, 0.2, s * 0.82, 0.55, -1.22, C.trim, M.TRIM)
    k.box(0.05, 0.05, 0.22, s * 0.6, 0.55, -1.3, C.under, M.TRIM)
    k.box(0.26, 0.04, 0.04, s * 0.7, 0.55, -1.22, C.under, M.TRIM)
    // Truck mirrors on thin arms (rooted inside the cab skin) and a slim upright rod.
    k.tube(0.009, [s * 0.89, 1.62, -2.36], [s * 1.12, 1.7, -2.345], C.gloss, M.TRIM, 4, true)
    k.tube(0.009, [s * 0.89, 1.3, -2.36], [s * 1.12, 1.3, -2.345], C.gloss, M.TRIM, 4, true)
    k.tube(0.008, [s * 1.12, 1.27, -2.345], [s * 1.12, 1.77, -2.345], C.gloss, M.TRIM, 4, true)
    k.box(0.09, 0.24, 0.03, s * 1.135, 1.6, -2.32, C.gloss, M.TRIM)
    new Cap(k, -2.3045, 1).quad(0.078, 0.22, s * 1.135, 1.6, 0, C.mirror, M.GLASS)
    k.box(0.08, 0.07, 0.03, s * 1.135, 1.37, -2.32, C.gloss, M.TRIM)
    new Cap(k, -2.3045, 1).quad(0.068, 0.058, s * 1.135, 1.37, 0, C.mirror, M.GLASS)
    // Square headlamps inset in the cab front: smoked housing, LED block with a round projector, amber corner.
    front.box(0.34, 0.13, 0.02, s * 0.66, 0.98, C.smoke, M.TRIM)
    front.quad(0.2, 0.07, s * 0.7, 0.985, 0.018, C.led, M.LAMP)
    front.disc(0.03, 0.03, 8, s * 0.7, 0.985, 0.019, C.halogen, M.LAMP)
    front.quad(0.07, 0.07, s * 0.53, 0.985, 0.018, C.amber, M.LAMP)
  }
  // Dark under-cab block and the front axle beam: the cab never floats over empty space.
  k.box(1.2, 0.34, 1.0, 0, 0.62, -1.85, C.under, M.TRIM)
  k.box(1.36, 0.07, 0.09, 0, r, wz0, C.under, M.TRIM)
  // Front fascia: dark grille panel with chrome slats, wrap bumper with a grey scuff strip, plate.
  front.box(0.94, 0.3, 0.02, 0, 1.1, C.gloss, M.TRIM)
  for (const y of [1.03, 1.1, 1.17]) front.box(0.88, 0.016, 0.034, 0, y, C.chrome, M.METAL)
  k.rbox(1.94, 0.22, 0.18, 0.04, 0, 0.66, zc + 0.02, C.trim, M.TRIM)
  plate(new Cap(k, zc - 0.07, -1), 0.66, plateKind, false)
}

/** Light box truck (~2,900 tris): cab, chassis with side guards, ribbed box with the jade stripe, rear doors. */
function truckBody(k: PartKit, far: boolean, paint: number) {
  const {track, wz} = CABOVER.truck
  const back = new Cap(k, 2.6, 1)
  if (far) {
    k.box(1.0, 0.2, 4.9, 0, 0.58, 0.3, C.under, M.TRIM)
    k.box(1.86, 1.36, 1.4, 0, 1.36, -1.78, paint, M.PAINT)
    new Cap(k, -2.48, -1).quad(1.6, 0.56, 0, 1.7, 0.01, C.glassF, M.GLASS)
    k.box(2.0, 2.0, 3.6, 0, 1.98, 0.8, C.cargo, M.TRIM)
    k.box(1.9, 0.12, 0.12, 0, 0.62, 2.6, C.trim, M.TRIM)
    for (const s of [-1, 1]) {
      new Cap(k, -2.48, -1).quad(0.32, 0.1, s * 0.66, 0.985, 0.01, C.led, M.LAMP)
      back.quad(0.28, 0.08, s * 0.66, 0.62, 0.062, C.tail, M.LAMP)
    }
    return
  }
  truckCab(k, paint, 'yellow')
  for (const s of [-1, 1] as const) {
    // Chassis rail, box sill, side guard (two bars on brackets), rear mudguards.
    k.box(0.08, 0.16, 4.8, s * 0.42, 0.58, 0.05, C.under, M.TRIM)
    k.box(0.1, 0.3, 3.6, s * 0.42, 0.83, 0.8, C.under, M.TRIM)
    for (const y of [0.46, 0.62]) k.box(0.03, 0.045, 2.0, s * 0.98, y, -0.15, C.steel, M.METAL)
    for (const z of [-1.0, 0.7]) k.box(0.03, 0.24, 0.04, s * 0.96, 0.54, z, C.gloss, M.TRIM)
    k.box(0.32, 0.3, 0.012, s * (track - 0.13), 0.42, wz[1] + 0.45, C.trim, M.TRIM)
    k.box(0.4, 0.03, 0.5, s * (track - 0.13), 0.82, wz[1], C.trim, M.TRIM)
    // Corrugated box sides: a pressed vertical rib every 0.3 m, the jade stripe (original livery) laid over them.
    for (let i = 0; i < 12; i++) k.box(0.022, 1.9, 0.045, s * 1.006, 1.98, -0.85 + i * 0.3, C.cargoRib, M.TRIM)
    k.box(0.02, 0.32, 3.56, s * 1.018, 2.32, 0.8, C.jade, M.TRIM)
    // Rear doors: two lock bars per leaf with top / bottom keepers and a lever handle, tail lamps in the rear bar.
    for (const x of [0.22, 0.72]) {
      k.tube(0.013, [s * x, 1.04, 2.618], [s * x, 2.92, 2.618], C.chrome, M.METAL, 6, true)
      for (const y of [1.06, 2.9]) k.box(0.05, 0.04, 0.03, s * x, y, 2.615, C.steel, M.METAL)
      k.box(0.04, 0.12, 0.03, s * x, 1.6, 2.628, C.steel, M.METAL)
      k.box(0.14, 0.022, 0.02, s * (x + 0.06), 1.62, 2.64, C.steel, M.METAL)
    }
    back.quad(0.2, 0.08, s * 0.7, 0.62, 0.062, C.tail, M.LAMP)
    back.quad(0.07, 0.08, s * 0.52, 0.62, 0.062, C.amber, M.LAMP)
    back.quad(0.07, 0.08, s * 0.88, 0.62, 0.062, C.reverse, M.LAMP)
  }
  k.cyl(0.17, 0.17, 0.62, 10, -0.68, 0.56, -0.55, C.steel, M.METAL, 'z')
  k.box(0.5, 0.2, 0.02, 0, 0.86, 2.63, C.gloss, M.TRIM)
  k.rbox(2.0, 2.0, 3.6, 0.03, 0, 1.98, 0.8, C.cargo, M.TRIM)
  for (const s of [-1, 1]) k.box(2.02, 0.05, 0.05, 0, s > 0 ? 2.96 : 1.0, 2.6, C.cargoRib, M.TRIM)
  k.box(0.02, 1.9, 0.02, 0, 1.98, 2.605, C.cargoRib, M.TRIM)
  k.box(1.9, 0.12, 0.12, 0, 0.62, 2.6, C.trim, M.TRIM)
  back.quad(0.32, 0.03, 0, 2.96, 0.027, C.brake, M.LAMP)
  plate(new Cap(k, 2.62, 1), 0.86, 'yellow', false)
}

/**
 * Guangxi drop-side micro truck: the shared cab at 86 % scale, ladder chassis, low drop-side bed (painted boards,
 * tall mesh headboard) carrying stacked fruit crates and a roped tarp bundle — the Guilin market-street look.
 */
function flatbedBody(k: PartKit, far: boolean, paint: number) {
  const {r, tw, track, wz} = CABOVER.truck_flatbed,
    sc = 0.86,
    zCab = -2.3 + 0.7 * sc
  const floor = 0.8,
    z0 = -1.02,
    z1 = 2.25,
    bw = 0.82,
    board = 0.34
  const back = new Cap(k, z1, 1)
  if (far) {
    k.box(1.6 * sc * 1.16, 1.3, 1.2, 0, 1.15, zCab, paint, M.PAINT)
    new Cap(k, -2.3, -1).quad(1.3, 0.48, 0, 1.45, 0.01, C.glassF, M.GLASS)
    for (const s of [-1, 1]) new Cap(k, -2.3, -1).quad(0.28, 0.1, s * 0.57, 0.85, 0.01, C.led, M.LAMP)
    k.box(2 * bw, 0.4, z1 - z0, 0, floor + 0.1, (z0 + z1) / 2, paint, M.PAINT)
    k.box(1.4, 0.4, 2.2, 0, floor + 0.5, 0.4, CRATES[0], M.TRIM)
    k.box(1.5, 0.1, 0.1, 0, 0.6, z1 + 0.03, C.trim, M.TRIM)
    for (const s of [-1, 1]) back.quad(0.24, 0.07, s * 0.56, 0.6, 0.082, C.tail, M.LAMP)
    return
  }
  const cab = new PartKit()
  truckCab(cab, paint, 'yellow')
  const g = cab.merge()
  g.translate(0, 0, 1.78).scale(sc, sc, sc).translate(0, 0, zCab)
  k.push(g)
  // Chassis rails, solid rear axle tube with its differential, and the bed floor on steel cross members.
  for (const s of [-1, 1] as const) k.box(0.07, 0.14, 4.1, s * 0.33, 0.55, 0.1, C.under, M.TRIM)
  k.cyl(0.045, 0.045, 2 * track - 0.12, 10, 0, r, wz[1], C.under, M.TRIM, 'x')
  k.rbox(0.24, 0.2, 0.22, 0.05, 0, r, wz[1], C.under, M.TRIM)
  k.box(2 * bw, 0.06, z1 - z0, 0, floor - 0.03, (z0 + z1) / 2, C.steel, M.METAL)
  for (const z of [-0.6, 0.4, 1.4]) k.box(1.5, 0.08, 0.06, 0, floor - 0.09, z, C.under, M.TRIM)
  // Drop-side boards with ribbed outer faces; tall headboard with a black mesh guard over the cab's back.
  const zm = (z0 + z1) / 2,
    yb = floor + board / 2
  for (const s of [-1, 1] as const) {
    k.box(0.03, board, z1 - z0, s * bw, yb, zm, paint, M.PAINT)
    for (const y of [floor + 0.09, floor + 0.23])
      k.box(0.01, 0.02, z1 - z0 - 0.04, s * (bw + 0.018), y, zm, C.cargoRib, M.METAL)
    for (const z of [z0 + 0.8, z0 + 1.65, z0 + 2.45])
      k.box(0.012, board, 0.03, s * (bw + 0.015), yb, z, C.gloss, M.TRIM)
    // Curved rear mudguard over the wide twin-tyre axle (inner tyre tucked behind the outer wheel).
    k.add(fenderArc(r + 0.05, tw + 0.16, 0.02, 0.25, Math.PI - 0.25, 8), C.trim, M.TRIM, s * (track - 0.08), r, wz[1])
    k.box(0.04, 0.12, 0.05, s * (track - 0.08), floor - 0.09, wz[1], C.under, M.TRIM)
    k.cyl(r * 0.98, r * 0.98, tw * 0.9, 14, s * (track - tw - 0.01), r, wz[1], C.tire, M.RUBBER, 'x')
  }
  k.box(2 * bw, board, 0.03, 0, yb, z1 - 0.015, paint, M.PAINT)
  back.quad(0.32, 0.03, 0, floor + board - 0.04, 0.002, C.brake, M.LAMP)
  k.box(2 * bw, 0.72, 0.04, 0, floor + 0.36, z0, C.gloss, M.TRIM)
  for (let i = 0; i < 5; i++)
    k.box(0.02, 0.7, 0.02, ((i + 0.5) / 5 - 0.5) * 2 * bw, floor + 0.36, z0 + 0.03, C.steel, M.METAL)
  // Cargo: two rows of stacked fruit crates — dark open-weave bands on the sides; the top crates have a thick
  // 2.5 cm rim and a heap of red / orange / green fruit inside — and a soft roped blue tarp bundle.
  let n = 0
  for (const x of [-0.42, 0.42])
    for (const z of [-0.65, -0.15, 0.35])
      for (let lvl = 0, top = z < 0 ? 1 : 0; lvl <= top; lvl++) {
        const y = floor + 0.14 + lvl * 0.27,
          col = CRATES[n++ % CRATES.length]
        k.box(0.62, lvl === top ? 0.2 : 0.26, 0.44, x, lvl === top ? y - 0.03 : y, z, col, M.TRIM)
        k.box(0.626, 0.03, 0.446, x, y - 0.05, z, C.under, M.TRIM)
        if (lvl !== top) continue
        for (const s of [-1, 1]) {
          k.box(0.62, 0.06, 0.025, x, y + 0.1, z + s * 0.2075, col, M.TRIM)
          k.box(0.025, 0.06, 0.39, x + s * 0.2975, y + 0.1, z, col, M.TRIM)
        }
        for (let f = 0; f < 3; f++)
          k.add(
            new T.IcosahedronGeometry(0.085, 0).scale(1, 0.8, 1),
            FRUIT[(n + f) % FRUIT.length],
            M.PLAIN,
            x + (f - 1) * 0.17,
            y + 0.1,
            z + (f === 1 ? 0.05 : -0.05),
          )
      }
  k.rbox(1.38, 0.42, 1.2, 0.12, 0, floor + 0.22, 1.35, C.tarp, M.TRIM)
  // Ropes: 3 cm slices of the tarp's own chamfered section, 3 mm proud — they hug the bundle's rounded corners.
  for (const z of [0.95, 1.75])
    k.add(chamferBox(1.386, 0.426, 1.2, 0.12).scale(1, 1, 0.025), C.rope, M.TRIM, 0, floor + 0.22, z)
  // Rear: bumper bar with inset lamps and the yellow plate under the tail board.
  k.box(1.5, 0.1, 0.1, 0, 0.6, z1 + 0.03, C.trim, M.TRIM)
  for (const s of [-1, 1]) {
    back.quad(0.18, 0.07, s * 0.6, 0.6, 0.082, C.tail, M.LAMP)
    back.quad(0.06, 0.07, s * 0.44, 0.6, 0.082, C.amber, M.LAMP)
  }
  plate(new Cap(k, z1 + 0.04, 1), floor - 0.02, 'yellow', false)
}
