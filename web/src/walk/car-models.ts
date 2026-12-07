import * as T from 'three'
import {VEHICLE_MAT as M, type VehicleMatClass} from '../look/vehicle-material'
import {CAR_CATALOG, type CarKind, type CarPlate} from './car-catalog'
import {
  CABOVER,
  type Shape,
  type Station,
  archMoulding,
  at,
  isCabOver,
  ringSide,
  roofY,
  shapeOf,
  sideStrip,
  sideX,
  stationAt,
  wheelLiner,
} from './car-shapes'
import {
  PartKit,
  TriSoup,
  buildWheel,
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

// IDOK-1042 桂林街头汽车精模：33 款原创车型（轿车 / 轿跑 / 两厢 / 跑车、广西微型纯电、SUV 与硬派越野、
// 微面与商务 MPV、厢式物流车、皮卡、平头轻卡与栏板微卡、景区中巴、出租车与警车）。车身是按站位（z 截面）
// 放样的一整张光滑壳（站位见 car-shapes.ts），玻璃、窗框、立柱、悬浮黑顶 / 奶白撞色顶 / 全景玻璃顶都按
// 四边形分类上色，不另叠玻璃片（零 z-fighting）；灯组、格栅、牌照、后视镜、门把手、轮眉、尾翼、备胎、
// 货斗、行李架等小件用硬边零件或贴着车壳表面计算的贴片合并进同一个 draw call。
// 灯组一律平贴在车头 / 车尾端面（z = 首尾站位）上，各层沿法线错开 ≥ 2 mm，不穿车壳、不浮空。
// 每款车有专属前灯（8 种）、格栅（6 种）、尾灯（5 种）与轮毂（6 种，见 vehicle-parts.ts）签名。
// 坐标：车头朝 −Z，轮胎最低点 y = 0，未乘 CAR_SCALE（与 createDynamicCar 的轮位同一坐标系）。
// 顶点属性统一为 position / normal / color / aMat（见 web/src/look/vehicle-material.ts）；传入白色
// paint 时所有可变色车身面（M.PAINT）为纯白，悬浮黑顶（M.TRIM）、奶白撞色顶（M.PLAIN）、镀铬与银护板
// （M.METAL）是固定色，不受车流实例染色影响。

/** Player / parked walk sedan finishes: pearl white, deep-sea blue, metallic silver, jujube red. */
export const WALK_SEDAN_PAINTS = [0xe8e9e6, 0x24436e, 0xbdc0c4, 0x8e292b] as const

const C = {
  tire: 0x1d1f22,
  liner: 0x101113,
  under: 0x16181b,
  trim: 0x26292e,
  gloss: 0x15181c,
  chrome: 0xcdd2d8,
  smoke: 0x1a1d21,
  steel: 0x8e959c,
  glassF: 0x1e2a32,
  glassS: 0x12171d,
  privacy: 0x0a0d11,
  mirror: 0xa9bfcb,
  led: 0xebf4ff,
  halogen: 0xffe8ba,
  tail: 0xc8161d,
  brake: 0xe41f1a,
  amber: 0xff8c1a,
  reverse: 0xefeee8,
  plateBlue: 0x1f4f9e,
  plateGreenTop: 0xd0e0d4,
  plateGreenMid: 0x8bc09a,
  plateGreen: 0x2ba45b,
  plateYellow: 0xd4a634,
  plateWhite: 0xf3f3f0,
  plateFrame: 0xe8eaec,
  plateBlack: 0x15171a,
  plateInk: 0xf4f6f8,
  plateInkDark: 0x2a2e33,
  plateRed: 0xc22a25,
  taxiBlue: 0x1f5db8,
  taxiSilver: 0xc2c7cc,
  taxiYellow: 0xf2b632,
  taxiRed: 0x842225,
  cream: 0xe8e0cc,
  roofCream: 0xebe5d5,
  signShell: 0xf4f4f0,
  signGreen: 0x16e266,
  signRed: 0xf2321e,
  policeWhite: 0xf2f2ee,
  policeBlue: 0x1f4f9c,
  policeRed: 0xe8342e,
  policeLamp: 0x2f62e8,
  cargo: 0xd9dcdc,
  cargoRib: 0xb3b8bb,
  jade: 0x2f7d6e,
  stripeBlue: 0x2357a8,
  bedLiner: 0x2b2e32,
  guard: 0x1b1e22,
  skid: 0xb8bdc2,
  toolGrey: 0x4a4f55,
  acWhite: 0xe7e9e8,
  beacon: 0xffa21a,
  tarp: 0x2f6a8a,
  rope: 0xd8cfa8,
}
const CRATES = [0xc8463a, 0x2f6fb0, 0x4c9a52, 0xe0b03a, 0xd8743a] as const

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
      // 宝蓝车身 + 金属银灰下裙（分界沿 tag 2 腰下折线，车头车尾端面是两条平直斜线）；后门一块原创暖黄几何色块。
      return (lo, _y, z) => (lo <= 1 ? C.taxiSilver : lo === 2 && z > 0.16 && z < 0.92 ? C.taxiYellow : C.taxiBlue)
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
  // Contrast roofs float on black pillars over the whole cabin (windshield base to the bottom of the rear glass).
  const dark = style !== 'body' && style !== 'float' && zm > sh.ws[0] && zm < sh.rg[1]
  if (lo === 4 && hi === 5) return zone === 'glass' ? (sh.chrome ? [C.chrome, M.METAL] : gloss) : body()
  if (lo <= 6) {
    if (zone === 'glass') return [sh.x.privacy !== undefined && zm > sh.x.privacy ? C.privacy : C.glassS, M.GLASS]
    // Pillars and the A-pillar wedge are gloss black, so the greenhouse reads as one continuous glass band.
    if (zone === 'pillar' || roof === 'ws' || dark) return gloss
    return body()
  }
  if (lo === 7 && hi === 8) {
    if (style === 'float') return zone || roof === 'ws' ? gloss : body()
    if (dark) return style === 'cream' && top ? cream : gloss
    return body()
  }
  if (roof === 'ws') return [C.glassF, M.GLASS]
  if (roof === 'rg') return [C.glassS, M.GLASS]
  if (top && style === 'black') return gloss
  if (top && style === 'cream') return cream
  if (top && style === 'glass') return zm > sh.roofZ[0] + 0.1 && zm < sh.roofZ[1] - 0.08 ? [C.glassF, M.GLASS] : gloss
  return body()
}

const NEAR_TAGS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const FAR_TAGS = [0, 1, 3, 4, 7, 9] as const

function stationsOf(sh: Shape, far: boolean) {
  return far ? sh.far.map(i => sh.st[i]) : sh.st.slice()
}

/** Lofted body shell up to zMax: one closed ring per station, smooth normals with crisp creases, capped ends. */
function shell(sh: Shape, far: boolean, paint: Paint, zMax = Number.POSITIVE_INFINITY): T.BufferGeometry {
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
      soup.quad(a, b, c, d, out, color, cls)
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
      if ((ux * vy - uy * vx) * dir >= 0) soup.tri(centre, a, b, color, M.PAINT)
      else soup.tri(centre, b, a, color, M.PAINT)
    }
  }
  // 34°: hood, fender and arch folds stay crisp instead of averaging into dark smudges.
  return soup.build(34)
}

/**
 * Pickup bed: a U-channel lofted from the cab's back wall to the tail — painted outer sides with the real wheel
 * arches, a rail cap, then dark liner walls down to a recessed floor. Open ends are closed by the cab wall in
 * front and the tailgate (built in extras) behind.
 */
function bedShell(sh: Shape, far: boolean, paint: Paint): T.BufferGeometry {
  const bed = sh.bed as {z: number; floor: number}
  const sts: Station[] = [stationAt(sh, bed.z), ...stationsOf(sh, far).filter(s => s[0] > bed.z + 1e-3)]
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
  return soup.build(34)
}

/** Flat parts on a cap plane: the nose (d = −1, facing −z) or the tail (d = +1). `o` lifts a layer off the cap. */
class Cap {
  constructor(
    readonly k: PartKit,
    readonly z0: number,
    readonly d: -1 | 1,
  ) {}
  z(o: number) {
    return this.z0 + this.d * o
  }
  private put(g: T.BufferGeometry, rot: number, color: number, cls: VehicleMatClass, x: number, y: number, o: number) {
    if (rot) g.rotateZ(this.d < 0 ? -rot : rot)
    if (this.d < 0) g.rotateY(Math.PI)
    this.k.add(g, color, cls, x, y, this.z(o))
  }
  quad(w: number, h: number, x: number, y: number, o: number, color: number, cls: VehicleMatClass, rot = 0) {
    this.put(new T.PlaneGeometry(w, h), rot, color, cls, x, y, o)
  }
  /** Ellipse (rx, ry); `start` turns the polygon before scaling (octagons with flat tops). */
  disc(rx: number, ry: number, n: number, x: number, y: number, o: number, c: number, cls: Cls, start = 0) {
    this.put(new T.CircleGeometry(1, n, start).scale(rx, ry, 1), 0, c, cls, x, y, o)
  }
  ring(r0: number, r1: number, sx: number, n: number, x: number, y: number, o: number, c: number, cls: Cls = M.LAMP) {
    this.put(new T.RingGeometry(r0, r1, n).scale(sx, 1, 1), 0, c, cls, x, y, o)
  }
  /** Simple polygon given in world (x, y); mirrored for the nose so it reads the same from outside. */
  poly(pts: readonly (readonly [number, number])[], o: number, color: number, cls: VehicleMatClass) {
    const shape = new T.Shape(pts.map(([x, y]) => new T.Vector2(this.d < 0 ? -x : x, y)))
    this.put(new T.ShapeGeometry(shape, 1), 0, color, cls, 0, 0, o)
  }
  box(w: number, h: number, depth: number, x: number, y: number, color: number, cls: VehicleMatClass) {
    this.k.box(w, h, depth, x, y, this.z(depth / 2 - 0.004), color, cls)
  }
}

type PlateKind = CarPlate

/** Plate text per kind (original stroke font, `PLATE_GLYPHS`): 桂C, separator dot, then the serial. */
const PLATE_TEXT: Record<PlateKind, string> = {
  blue: '桂C·D3851',
  green: '桂C·D38561',
  yellow: '桂C·T3681',
  police: '桂C·1381警',
}

/** Guilin C plate standing proud of the cap: raised frame, background, segmented glyph blocks (no draw call). */
function plate(cap: Cap, y: number, kind: PlateKind, far: boolean) {
  const bg =
    kind === 'green' ? C.plateGreen : kind === 'yellow' ? C.plateYellow : kind === 'police' ? C.plateWhite : C.plateBlue
  if (far) {
    cap.quad(0.44, 0.13, 0, y, 0.006, bg, M.TRIM)
    return
  }
  cap.k.box(0.46, 0.15, 0.012, 0, y, cap.z(0.032), kind === 'blue' ? C.plateFrame : C.plateBlack, M.TRIM)
  if (kind === 'green') {
    cap.quad(0.43, 0.034, 0, y + 0.0455, 0.0415, C.plateGreenTop, M.TRIM)
    cap.quad(0.43, 0.034, 0, y + 0.0115, 0.0415, C.plateGreenMid, M.TRIM)
    cap.quad(0.43, 0.057, 0, y - 0.034, 0.0415, C.plateGreen, M.TRIM)
  } else cap.quad(0.43, 0.125, 0, y, 0.0415, bg, M.TRIM)
  const ink = kind === 'blue' ? C.plateInk : C.plateInkDark,
    text = PLATE_TEXT[kind]
  const n = [...text].filter(ch => ch !== '·').length,
    pitch = n === 8 ? 0.045 : 0.051
  for (const s of plateStrokes(text, pitch * 0.78, 0.078, pitch, 0.018))
    cap.quad(s.w, s.h, s.x * cap.d, y + s.y, 0.0445, kind === 'police' && s.i === n - 1 ? C.plateRed : ink, M.TRIM)
}

/** Headlamp signature on the nose cap (8 lamp languages, each layer ≥ 2 mm off the one below). */
function headLamps(cap: Cap, sh: Shape, lens: number, paint: Paint) {
  const F = sh.feat,
    X = sh.x,
    {x, y, w, h} = F.head,
    k = cap.k
  const s0 = sh.st[0],
    capTop = s0[2] - 0.02
  if (sh.head === 'starRing') {
    // One unbroken LED star-ring across the nose over a smoked band, split vertical main lamps below.
    cap.quad(2 * (x + w / 2) - 0.02, 0.05, 0, y + h * 0.35, 0.004, C.smoke, M.TRIM)
    cap.quad(2 * (x + w / 2) - 0.06, 0.016, 0, y + h * 0.35, 0.007, C.led, M.LAMP)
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
        const mx = s * (x + w * 0.22),
          my = y - h * 1.05
        cap.box(w * 0.42, h * 1.3, 0.012, mx, my, C.smoke, M.TRIM)
        for (const dy of [0.3, -0.3]) cap.quad(w * 0.3, h * 0.36, mx, my + dy * h, 0.012, lens, M.LAMP)
        cap.quad(0.012, h * 1.1, mx - s * w * 0.18, my, 0.012, C.led, M.LAMP)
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
        cap.disc(R * 1.14 * sx, R * 1.14, 14, cx, ry, 0.004, C.chrome, M.METAL)
        cap.disc(R * 0.98 * sx, R * 0.98, 14, cx, ry, 0.006, C.smoke, M.TRIM)
        cap.ring(R * 0.6, R * 0.76, sx, 14, cx, ry, 0.008, C.led)
        cap.disc(R * 0.4 * sx, R * 0.4, 10, cx, ry, 0.009, lens, M.LAMP)
        break
      }
      case 'waterdrop': {
        // Teardrop lens: round outer bulb tapering inward and down toward the grille line.
        const rr = h * 0.6,
          ox = cx + s * w * 0.22,
          aTip = Math.PI + 0.26
        const pts: [number, number][] = []
        for (let i = 0; i < 9; i++) {
          const a = aTip + 0.6 + (i / 8) * (Math.PI * 2 - 1.2)
          pts.push([ox + s * Math.cos(a) * rr * 1.15, y + Math.sin(a) * rr])
        }
        pts.push([cx - s * w * 0.55, y - h * 0.25])
        cap.poly(pts, 0.004, C.smoke, M.TRIM)
        cap.disc(rr * 0.5, rr * 0.5, 10, ox, y, 0.007, lens, M.LAMP)
        cap.quad(w * 0.78, 0.011, cx - s * w * 0.1, y + rr * 0.72, 0.008, C.led, M.LAMP, -s * 0.12)
        break
      }
      case 'blade': {
        cap.quad(w * 1.12, 0.024, cx, y + h * 0.3, 0.003, C.smoke, M.TRIM, s * 0.05)
        cap.quad(w * 1.08, 0.011, cx, y + h * 0.3, 0.006, C.led, M.LAMP, s * 0.05)
        cap.quad(w * 0.46, h * 0.5, s * (x + w * 0.22), y - h * 0.3, 0.003, C.smoke, M.TRIM)
        cap.disc(h * 0.16, h * 0.16, 8, s * (x + w * 0.22), y - h * 0.3, 0.006, lens, M.LAMP)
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
        // Oval lamp pods bulging out of the raised front wings, glass faces 1 cm proud of the nose cap.
        const st = sh.st[1],
          px = s * (st[6] - 0.11),
          py = st[2] - 0.035
        const pod = new T.SphereGeometry(1, 10, 6).scale(0.11, 0.085, 0.13)
        k.add(pod, paint(9, py, cap.z0), M.PAINT, px, py, cap.z0 + 0.12)
        cap.disc(0.085, 0.066, 12, px, py, 0.012, C.smoke, M.TRIM)
        cap.ring(0.048, 0.06, 1.25, 12, px, py, 0.014, C.led)
        cap.disc(0.03, 0.03, 8, px, py, 0.015, lens, M.LAMP)
        break
      }
    }
  }
}

/** Grille and lower intake on the nose cap (6 grille languages); emblem-free. */
function grille(cap: Cap, sh: Shape, paint: Paint) {
  const F = sh.feat,
    I = F.intake,
    k = cap.k
  let {y, h} = F.grille
  const {w, slats} = F.grille
  if (sh.grille === 'waterfall' || sh.grille === 'hexMesh' || sh.grille === 'offroadBar') {
    // Big-mouth grilles reach up between the lamps to just under the hood edge.
    const top = sh.st[0][2] - 0.032,
      bot = y - h / 2
    if (top > y + h / 2) [y, h] = [(top + bot) / 2, top - bot]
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
          cap.quad(I.w * 0.17, 0.018, u * I.w * 0.66, I.y + 0.09 + u * u * 0.18, 0.005, C.chrome, M.METAL, u * 0.5)
        }
      break
  }
  if (sh.grille === 'closedEv') {
    // Low sport intake (trapezoid, wider at the bottom) and two upright corner vents.
    const iw = I.w * 0.62,
      ih = I.h * 1.4
    cap.poly(
      [
        [-iw / 2, I.y - ih / 2],
        [iw / 2, I.y - ih / 2],
        [iw * 0.42, I.y + ih / 2],
        [-iw * 0.42, I.y + ih / 2],
      ],
      0.004,
      C.gloss,
      M.TRIM,
    )
    for (const s of [-1, 1]) cap.quad(0.03, ih * 1.6, s * I.w * 0.44, I.y + ih * 0.3, 0.004, C.gloss, M.TRIM, s * 0.25)
  } else k.box(I.w, I.h, 0.03, 0, I.y, cap.z0, C.trim, M.TRIM)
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
        cap.quad(0.06, h * 0.22, s * (x - w * 0.35), y - h * 0.22, 0.007, C.reverse, M.LAMP)
      }
      break
    case 'wing':
      cap.quad(full - w * 0.6, 0.022, 0, y + h * 0.15, 0.006, C.tail, M.LAMP)
      for (const s of [-1, 1]) {
        cap.quad(w * 0.75, h * 0.9, s * (x + w * 0.1), y, 0.003, C.smoke, M.TRIM)
        cap.quad(w * 0.7, 0.03, s * (x + w * 0.08), y + h * 0.28, 0.007, C.tail, M.LAMP, -s * 0.32)
        cap.quad(w * 0.3, h * 0.3, s * (x + w * 0.2), y - h * 0.15, 0.007, C.brake, M.LAMP)
      }
      break
    default:
      for (const s of [-1, 1] as const) {
        const cx = s * x
        if (sh.tail === 'vertical') {
          // Upright red-over-white clusters with rounded edges, tucked into the tailgate corners.
          const vw = F.tail.vertical ? w : 0.12,
            vh = F.tail.vertical ? h : Math.min(0.36, Math.max(0.22, h * 3)),
            vx = F.tail.vertical ? cx : s * (sN[5] - 0.11),
            vy = F.tail.vertical ? y : y + h / 2 - vh / 2
          cap.k.rbox(vw, vh, 0.03, 0.012, vx, vy, cap.z(0.004), C.tail, M.LAMP)
          cap.quad(vw * 0.7, vh * 0.24, vx, vy - vh * 0.3, 0.0215, C.reverse, M.LAMP)
          cap.quad(vw * 0.7, vh * 0.3, vx, vy + vh * 0.18, 0.0215, C.brake, M.LAMP)
        } else if (sh.tail === 'ring') {
          const R = h * 0.75
          cap.disc(R * 1.15, R * 1.15, 12, cx, y, 0.003, C.chrome, M.METAL)
          cap.disc(R, R, 12, cx, y, 0.005, C.tail, M.LAMP)
          cap.ring(R * 0.45, R * 0.62, 1, 12, cx, y, 0.007, C.brake)
          cap.disc(R * 0.25, R * 0.25, 8, cx, y, 0.007, C.reverse, M.LAMP)
        } else {
          cap.box(w + 0.02, h + 0.02, 0.012, cx, y, C.smoke, M.TRIM)
          cap.box(w, h, 0.015, cx, y, C.tail, M.LAMP)
          cap.quad(w * 0.5, h * 0.38, cx + s * w * 0.14, y + h * 0.12, 0.013, C.brake, M.LAMP)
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
    tail.quad(2 * F.tail.x + F.tail.w, F.tail.h, 0, F.tail.y, 0.004, C.tail, M.LAMP)
    plate(nose, F.plateF, plateKind, true)
    plate(tail, F.plateR, plateKind, true)
    return
  }
  const lens = X.halogen ? C.halogen : C.led
  grille(nose, sh, paint)
  headLamps(nose, sh, lens, paint)
  if (F.fogY) for (const s of [-1, 1]) nose.quad(0.11, 0.035, s * (F.intake.w / 2 - 0.09), F.fogY, 0.006, lens, M.LAMP)
  plate(nose, F.plateF, plateKind, false)
  tailLamps(tail, sh)
  tail.box(Math.min(1.28, sh.st[sh.st.length - 1][5] * 1.6), 0.12, 0.05, 0, F.bumperR, C.trim, M.TRIM)
  if (sh.tail === 'vertical') tail.quad(0.5, 0.19, 0, F.plateR, 0.004, C.trim, M.TRIM)
  // Family van: high-mount brake lamp under the roof edge of the upright tailgate.
  if (kind === 'mpv') k.box(0.4, 0.03, 0.03, 0, roofY(sh, zr - 0.14) - 0.07, zr - 0.115, C.brake, M.LAMP)
  plate(tail, F.plateR, plateKind, false)
  // Sides: mirrors (black stalk, body-colour shell, mirror glass, LED repeater), door handles, wheel-arch liners.
  const darkCaps = sh.roof === 'black' || sh.roof === 'glass'
  for (const s of [-1, 1] as const) {
    const {x, y, z} = F.mirror
    if (!X.busMirror) {
      k.box(0.1, 0.028, 0.05, s * (x + 0.03), y, z, C.gloss, M.TRIM)
      const shellTone: Tone = darkCaps ? [C.gloss, M.TRIM] : [paint(9, y, z), M.PAINT]
      k.add(frustumBox(0.15, 0.08, 0.13, 0.07, 0.09), shellTone[0], shellTone[1], s * (x + 0.11), y - 0.045, z + 0.01)
      new Cap(k, z + 0.051, 1).quad(0.12, 0.065, s * (x + 0.11), y, 0.001, C.mirror, M.GLASS)
      k.box(0.11, 0.012, 0.02, s * (x + 0.11), y - 0.03, z - 0.034, C.amber, M.LAMP)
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

/** Width-wise roof bar following the roof line between z0 and z1 at half-spacing x (rails / rack sides). */
function roofRail(k: PartKit, sh: Shape, x: number, z0: number, z1: number, color: number, cls: VehicleMatClass) {
  const zm = (z0 + z1) / 2
  for (const s of [-1, 1])
    k.path(
      0.014,
      [
        [s * x, roofY(sh, z0) - 0.004, z0],
        [s * x, roofY(sh, zm) + 0.002, zm],
        [s * x, roofY(sh, z1) - 0.004, z1],
      ],
      color,
      cls,
      4,
    )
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
      // Black low base, two rounded lenses; straight dark-blue belt stripe and a white shield patch on both sides.
      k.box(1.06, 0.045, 0.24, 0, y + 0.012, z, C.gloss, M.TRIM)
      k.rbox(0.47, 0.085, 0.21, 0.025, -0.25, y + 0.075, z, C.policeRed, M.LAMP)
      k.rbox(0.47, 0.085, 0.21, 0.025, 0.25, y + 0.075, z, C.policeLamp, M.LAMP)
      for (const s of [-1, 1] as const) {
        k.push(sideStrip(sh, s, -1.85, 2.1, 0.7, 0.77, C.policeBlue, 0.007))
        k.push(sideStrip(sh, s, 0.22, 0.42, 0.56, 0.68, C.policeBlue, 0.008))
        k.push(sideStrip(sh, s, 0.25, 0.39, 0.585, 0.66, C.policeWhite, 0.009))
      }
    }
  }
  if (sh.x.spare === 'wheel') {
    // Full-size spare centred on the side-hinged tailgate: chunky tyre under a body-colour hard cover with a
    // chrome ring, on a short black bracket.
    const R = sh.r * 0.96,
      hw = sh.tw * 0.45,
      ys = sN[1] + 0.62,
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
    k.add(latheX(tyre, far ? 8 : 12, 50).rotateY(-Math.PI / 2), C.tire, M.RUBBER, 0, ys, zs)
    const back = new Cap(k, zs + hw, 1)
    back.disc(R * 0.76, R * 0.76, far ? 6 : 12, 0, ys, 0.002, body(ys, zs), M.PAINT)
    if (!far) {
      back.ring(R * 0.6, R * 0.66, 1, 12, 0, ys, 0.004, C.chrome, M.METAL)
      tail.box(0.16, 0.16, 0.05, 0, ys, C.gloss, M.TRIM)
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
    const fl = sh.bed.floor
    if (!far) k.box(2 * sN[6] - 0.16, sN[2] - fl - 0.04, 0.008, 0, (fl + sN[2]) / 2, zr - 0.054, C.bedLiner, M.TRIM)
  }
  if (far) return
  if (kind === 'sedan') k.box(1.3, 0.022, 0.12, 0, at(sh, 2.08, 3) + 0.012, 2.08, body(1, 2.08), M.PAINT, -0.12)
  if (X.rails) {
    const z0 = sh.roofZ[0] + 0.15,
      z1 = sh.roofZ[1] - 0.04
    const x = Math.min(at(sh, z0, 7), at(sh, z1, 7)) * 0.9
    roofRail(k, sh, x, z0, z1, X.rails === 'silver' ? C.skid : C.gloss, X.rails === 'silver' ? M.METAL : M.TRIM)
  }
  if (X.rack) {
    const z0 = sh.roofZ[0] + 0.15,
      z1 = sh.roofZ[1] - 0.1,
      x = at(sh, 0.5, 7) * 0.92
    // Expedition rack: two side rails on low feet and three cross bars.
    for (const s of [-1, 1]) {
      k.box(0.04, 0.05, z1 - z0, s * x, roofY(sh, 0.5) + 0.07, (z0 + z1) / 2, C.gloss, M.TRIM)
      k.box(0.03, 0.05, z1 - z0 - 0.3, s * x, roofY(sh, 0.5) + 0.025, (z0 + z1) / 2, C.trim, M.TRIM)
    }
    for (let i = 0; i < 3; i++) {
      const z = z0 + ((z1 - z0) * (i + 0.5)) / 3
      k.box(2 * x, 0.025, 0.04, 0, roofY(sh, z) + 0.07, z, C.gloss, M.TRIM)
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
    for (const s of [-1, 1]) k.box(0.025, 0.13, 0.08, s * deckW * 0.3, wy - 0.07, deckZ + 0.02, C.gloss, M.TRIM)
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
      const z0 = sh.wz[0] + sh.arch + 0.06,
        z1 = sh.wz[1] - sh.arch - 0.06
      k.box(0.13, 0.035, z1 - z0, s * (at(sh, 0, 5) + 0.035), sh.r * 0.85, (z0 + z1) / 2, C.skid, M.METAL)
      k.box(0.05, 0.06, z1 - z0 - 0.3, s * (at(sh, 0, 5) - 0.02), sh.r * 0.85 + 0.04, (z0 + z1) / 2, C.gloss, M.TRIM)
    }
  if (sh.bed) {
    const zb = sh.bed.z + 0.16,
      yb = at(sh, zb, 2),
      x = at(sh, zb, 6) - 0.1
    if (X.rollbar) {
      // Black sports bar behind the cab: hoop with a diagonal brace.
      const yt = yb + 0.42,
        zt = zb + 0.04
      k.path(
        0.03,
        [
          [-x, yb, zb],
          [-x, yt, zt],
          [x, yt, zt],
          [x, yb, zb],
        ],
        C.gloss,
        M.TRIM,
        6,
      )
      k.tube(0.02, [-x, yb + 0.4, zb + 0.04], [x * 0.2, yb + 0.02, zb + 0.5], C.gloss, M.TRIM, 5, true)
    }
    if (X.toolbox) k.rbox(2 * x, 0.36, 0.5, 0.03, 0, sh.bed.floor + 0.18, zb + 0.24, C.toolGrey, M.TRIM)
  }
  if (X.beacon) {
    const z = sh.roofZ[0] + 0.25,
      y = roofY(sh, z)
    k.box(0.9, 0.04, 0.22, 0, y + 0.015, z, C.gloss, M.TRIM)
    k.rbox(0.84, 0.07, 0.18, 0.025, 0, y + 0.065, z, C.beacon, M.LAMP)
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
    // Passenger door on the kerb side (+x): low stepped door glass under the belt, shut lines front and back.
    const [d0, d1] = [-2.5, -1.75]
    k.push(sideStrip(sh, 1, d0 + 0.06, d1 - 0.06, 0.62, at(sh, d1, 2) - 0.04, C.glassS, 0.004, M.GLASS))
    for (const z of [d0, d1])
      k.push(sideStrip(sh, 1, z - 0.008, z + 0.008, 0.4, at(sh, z, 2) + 1.1, C.gloss, 0.006, M.TRIM))
  }
  if (X.busMirror)
    for (const s of [-1, 1] as const) {
      // Coach mirrors on long arms reaching forward from the roof corners and hanging in front of the screen.
      const z0 = zf + 0.5,
        x0 = at(sh, z0, 7) * 0.95,
        y0 = roofY(sh, z0) - 0.08
      const xm = s * (x0 + 0.18)
      k.path(
        0.012,
        [
          [s * x0, y0, z0],
          [xm, y0 - 0.05, zf + 0.1],
          [xm, y0 - 0.45, zf - 0.05],
        ],
        C.gloss,
        M.TRIM,
        4,
      )
      k.box(0.1, 0.28, 0.04, xm, y0 - 0.6, zf - 0.05, C.gloss, M.TRIM)
      new Cap(k, zf - 0.071, -1).quad(0.085, 0.25, xm, y0 - 0.6, 0.001, C.mirror, M.GLASS)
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
    if (sh.bed) {
      k.push(shell(sh, far, livered, sh.bed.z))
      k.push(bedShell(sh, far, livered))
    } else k.push(shell(sh, far, livered))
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
    k.box(0.26, 0.035, 0.22, s * 0.85, 0.55, -1.24, C.trim, M.TRIM)
    // Truck mirrors on thin arms and a slim upright rod: tall flat glass above a small convex one.
    k.tube(0.009, [s * 0.93, 1.62, -2.36], [s * 1.12, 1.7, -2.345], C.gloss, M.TRIM, 4, true)
    k.tube(0.009, [s * 0.93, 1.3, -2.36], [s * 1.12, 1.3, -2.345], C.gloss, M.TRIM, 4, true)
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
    new Cap(k, -2.48, -1).quad(1.4, 0.12, 0, 0.95, 0.01, C.led, M.LAMP)
    back.quad(1.8, 0.1, 0, 0.72, 0.012, C.tail, M.LAMP)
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
    // Cargo box ribs and the jade stripe (original livery).
    k.box(0.02, 0.32, 3.56, s * 1.006, 2.32, 0.8, C.jade, M.TRIM)
    for (const z of [-0.7, 0.1, 0.9, 1.7]) k.box(0.03, 1.92, 0.05, s * 1.008, 1.98, z, C.cargoRib, M.TRIM)
    // Rear-door lock bars and handles, tail lamps inset in the rear bar.
    for (const x of [0.22, 0.72]) {
      k.tube(0.012, [s * x, 1.04, 2.615], [s * x, 2.92, 2.615], C.chrome, M.METAL, 4, true)
      k.box(0.04, 0.12, 0.03, s * x, 1.6, 2.625, C.steel, M.METAL)
    }
    back.quad(0.2, 0.08, s * 0.7, 0.62, 0.072, C.tail, M.LAMP)
    back.quad(0.07, 0.08, s * 0.52, 0.62, 0.072, C.amber, M.LAMP)
    back.quad(0.07, 0.08, s * 0.88, 0.62, 0.072, C.reverse, M.LAMP)
  }
  k.cyl(0.17, 0.17, 0.62, 10, -0.68, 0.56, -0.55, C.steel, M.METAL, 'z')
  k.box(0.5, 0.2, 0.02, 0, 0.86, 2.63, C.gloss, M.TRIM)
  k.rbox(2.0, 2.0, 3.6, 0.03, 0, 1.98, 0.8, C.cargo, M.TRIM)
  for (const s of [-1, 1]) k.box(2.02, 0.05, 0.05, 0, s > 0 ? 2.96 : 1.0, 2.6, C.cargoRib, M.TRIM)
  k.box(0.02, 1.9, 0.02, 0, 1.98, 2.605, C.cargoRib, M.TRIM)
  k.box(1.9, 0.12, 0.12, 0, 0.62, 2.6, C.trim, M.TRIM)
  plate(new Cap(k, 2.62, 1), 0.86, 'yellow', false)
}

/**
 * Guangxi drop-side micro truck: the shared cab at 86 % scale, ladder chassis, low drop-side bed (painted boards,
 * tall mesh headboard) carrying stacked fruit crates and a roped tarp bundle — the Guilin market-street look.
 */
function flatbedBody(k: PartKit, far: boolean, paint: number) {
  const {track, wz} = CABOVER.truck_flatbed,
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
    new Cap(k, -2.3, -1).quad(1.2, 0.1, 0, 0.85, 0.01, C.led, M.LAMP)
    k.box(2 * bw, 0.4, z1 - z0, 0, floor + 0.1, (z0 + z1) / 2, paint, M.PAINT)
    k.box(1.4, 0.4, 2.2, 0, floor + 0.5, 0.4, CRATES[0], M.TRIM)
    k.box(0.9, 0.08, 0.1, 0, 0.55, z1 + 0.03, C.under, M.TRIM)
    back.quad(1.5, 0.08, 0, 0.6, 0.012, C.tail, M.LAMP)
    return
  }
  const cab = new PartKit()
  truckCab(cab, paint, 'yellow')
  const g = cab.merge()
  g.translate(0, 0, 1.78).scale(sc, sc, sc).translate(0, 0, zCab)
  k.push(g)
  // Chassis rails and the bed floor (steel cross members show under the boards).
  for (const s of [-1, 1] as const) k.box(0.07, 0.14, 4.1, s * 0.36, 0.55, 0.1, C.under, M.TRIM)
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
    k.box(0.36, 0.03, 0.46, s * (track - 0.08), 0.68, wz[1], C.trim, M.TRIM)
  }
  k.box(2 * bw, board, 0.03, 0, yb, z1 - 0.015, paint, M.PAINT)
  k.box(2 * bw, 0.72, 0.04, 0, floor + 0.36, z0, C.gloss, M.TRIM)
  for (let i = 0; i < 5; i++)
    k.box(0.02, 0.7, 0.02, ((i + 0.5) / 5 - 0.5) * 2 * bw, floor + 0.36, z0 + 0.03, C.steel, M.METAL)
  // Cargo: two rows of stacked fruit crates (each with a darker slat band) and a roped blue tarp bundle.
  let n = 0
  for (const x of [-0.42, 0.42])
    for (const z of [-0.65, -0.15, 0.35])
      for (let lvl = 0; lvl < (z < 0 ? 2 : 1); lvl++) {
        const y = floor + 0.14 + lvl * 0.27,
          col = CRATES[n++ % CRATES.length]
        k.box(0.62, 0.26, 0.44, x, y, z, col, M.TRIM)
        k.box(0.625, 0.05, 0.445, x, y + 0.04, z, C.under, M.TRIM)
      }
  k.rbox(1.38, 0.42, 1.2, 0.12, 0, floor + 0.22, 1.35, C.tarp, M.TRIM)
  for (const z of [0.95, 1.75]) k.box(1.4, 0.43, 0.025, 0, floor + 0.22, z, C.rope, M.TRIM)
  // Rear: bumper bar with inset lamps and the yellow plate under the tail board.
  k.box(1.5, 0.1, 0.1, 0, 0.6, z1 + 0.03, C.trim, M.TRIM)
  for (const s of [-1, 1]) {
    back.quad(0.18, 0.07, s * 0.6, 0.6, 0.082, C.tail, M.LAMP)
    back.quad(0.06, 0.07, s * 0.44, 0.6, 0.082, C.amber, M.LAMP)
  }
  plate(new Cap(k, z1 + 0.04, 1), floor - 0.02, 'yellow', false)
}
