import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {VEHICLE_MAT as VM, type VehicleMatClass} from '../look/vehicle-material'

// IDOK-1042 车辆几何小工具：所有零件统一成「非索引 + position/normal/color/aMat」四个属性，便于合并进一个
// draw call。曲面零件保留原始光滑法线（或按折角焊接平滑），盒子类硬件保留硬边法线。

export type V3 = readonly [number, number, number]
const tint = new T.Color(),
  up = new T.Vector3(0, 1, 0),
  dir = new T.Vector3(),
  quat = new T.Quaternion()

/** Normalise any primitive into a mergeable vehicle part (non-indexed, no uv, colour + material class). */
export function finishPart(raw: T.BufferGeometry, color: number, cls: VehicleMatClass): T.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw
  if (g !== raw) raw.dispose()
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name)
  if (!g.attributes.normal) g.computeVertexNormals()
  const n = g.attributes.position.count,
    colors = new Float32Array(n * 3),
    mats = new Float32Array(n)
  tint.set(color)
  for (let i = 0; i < n; i++) {
    colors[i * 3] = tint.r
    colors[i * 3 + 1] = tint.g
    colors[i * 3 + 2] = tint.b
  }
  mats.fill(cls)
  g.setAttribute('color', new T.BufferAttribute(colors, 3))
  g.setAttribute('aMat', new T.BufferAttribute(mats, 1))
  return g
}

/** Give a foreign geometry (kickstand, mods) the vehicle attribute layout. */
export function asVehiclePart(raw: T.BufferGeometry, cls: VehicleMatClass, fallbackColor = 0xffffff): T.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone()
  if (raw.index) raw.dispose()
  const src = g.attributes.color as T.BufferAttribute | undefined
  const n = g.attributes.position.count
  const colors = new Float32Array(n * 3)
  tint.set(fallbackColor)
  for (let i = 0; i < n; i++) {
    colors[i * 3] = src ? src.getX(i) : tint.r
    colors[i * 3 + 1] = src ? src.getY(i) : tint.g
    colors[i * 3 + 2] = src ? src.getZ(i) : tint.b
  }
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name)
  if (!g.attributes.normal) g.computeVertexNormals()
  g.setAttribute('color', new T.BufferAttribute(colors, 3))
  g.setAttribute('aMat', new T.BufferAttribute(new Float32Array(n).fill(cls), 1))
  return g
}

/** Glass faces never weld past this angle: side windows and screens stay flat mirrors, never wavy soap film. */
export const GLASS_CREASE_DEG = 10

/**
 * Crease-aware smooth normals for a non-indexed triangle soup: vertices sharing a position average the
 * area-weighted normals of faces within `creaseDeg` of their own face. Same triangle count, flowing highlights.
 * `byClass`: faces of different material classes (`aMat`) never share a normal, and glass faces use
 * GLASS_CREASE_DEG — a curved roof or a wheel-arch fold can no longer bend the light on a door or a window.
 */
export function smoothNormals(g: T.BufferGeometry, creaseDeg = 40, byClass = false): T.BufferGeometry {
  const pos = g.attributes.position,
    n = pos.count,
    faces = n / 3
  const matAttr = byClass ? (g.attributes.aMat as T.BufferAttribute | undefined) : undefined
  const cls = new Int8Array(faces)
  if (matAttr) for (let f = 0; f < faces; f++) cls[f] = Math.round(matAttr.getX(f * 3))
  const fn = new Float32Array(faces * 3),
    unit = new Float32Array(faces * 3)
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  for (let f = 0; f < faces; f++) {
    a.fromBufferAttribute(pos, f * 3)
    b.fromBufferAttribute(pos, f * 3 + 1)
    c.fromBufferAttribute(pos, f * 3 + 2)
    c.sub(b)
    b.sub(a)
    b.cross(c)
    fn[f * 3] = b.x
    fn[f * 3 + 1] = b.y
    fn[f * 3 + 2] = b.z
    const len = b.length() || 1
    unit[f * 3] = b.x / len
    unit[f * 3 + 1] = b.y / len
    unit[f * 3 + 2] = b.z / len
  }
  const groups = new Map<string, number[]>()
  const key = (i: number) =>
    `${Math.round(pos.getX(i) * 2e3)},${Math.round(pos.getY(i) * 2e3)},${Math.round(pos.getZ(i) * 2e3)}`
  for (let i = 0; i < n; i++) {
    const k = key(i)
    const list = groups.get(k)
    if (list) list.push(i)
    else groups.set(k, [i])
  }
  const cosBody = Math.cos((creaseDeg * Math.PI) / 180),
    cosGlass = Math.cos((Math.min(creaseDeg, GLASS_CREASE_DEG) * Math.PI) / 180),
    out = new Float32Array(n * 3)
  for (const list of groups.values()) {
    for (const i of list) {
      const fi = (i / 3) | 0,
        ci = cls[fi],
        cos = matAttr && ci === VM.GLASS ? cosGlass : cosBody
      let x = 0,
        y = 0,
        z = 0
      for (const j of list) {
        const fj = (j / 3) | 0
        if (matAttr && cls[fj] !== ci) continue
        if (
          unit[fi * 3] * unit[fj * 3] + unit[fi * 3 + 1] * unit[fj * 3 + 1] + unit[fi * 3 + 2] * unit[fj * 3 + 2] <
          cos
        )
          continue
        x += fn[fj * 3]
        y += fn[fj * 3 + 1]
        z += fn[fj * 3 + 2]
      }
      const len = Math.hypot(x, y, z) || 1
      out[i * 3] = x / len
      out[i * 3 + 1] = y / len
      out[i * 3 + 2] = z / len
    }
  }
  g.setAttribute('normal', new T.BufferAttribute(out, 3))
  return g
}

/** Builds custom triangle soups (lofted shells) with per-triangle colour and class. */
export class TriSoup {
  pos: number[] = []
  col: number[] = []
  mat: number[] = []
  tri(a: V3, b: V3, c: V3, color: number, cls: VehicleMatClass) {
    tint.set(color)
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
    for (let i = 0; i < 3; i++) {
      this.col.push(tint.r, tint.g, tint.b)
      this.mat.push(cls)
    }
  }
  /** Quad a-b-c-d wound so its face normal points along `out`. */
  quad(a: V3, b: V3, c: V3, d: V3, out: V3, color: number, cls: VehicleMatClass) {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2],
      vx = c[0] - a[0],
      vy = c[1] - a[1],
      vz = c[2] - a[2]
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx
    if (nx * out[0] + ny * out[1] + nz * out[2] >= 0) {
      this.tri(a, b, c, color, cls)
      this.tri(a, c, d, color, cls)
    } else {
      this.tri(a, c, b, color, cls)
      this.tri(a, d, c, color, cls)
    }
  }
  /** `byClass`: weld normals only inside one material class (glass kept nearly flat), see smoothNormals. */
  build(creaseDeg?: number, byClass = false): T.BufferGeometry {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aMat', new T.Float32BufferAttribute(this.mat, 1))
    if (creaseDeg === undefined) g.computeVertexNormals()
    else smoothNormals(g, creaseDeg, byClass)
    return g
  }
}

/** Box with 45° chamfered edges; normals welded across chamfers so it reads as a softly rounded block. 44 tris. */
export function chamferBox(w: number, h: number, d: number, c: number, crease = 50): T.BufferGeometry {
  const x = w / 2,
    y = h / 2,
    z = d / 2
  c = Math.min(c, x * 0.45, y * 0.45, z * 0.45)
  const soup = new TriSoup()
  const P = (sx: number, sy: number, sz: number, ix: number, iy: number, iz: number): V3 => [
    sx * (x - ix * c),
    sy * (y - iy * c),
    sz * (z - iz * c),
  ]
  for (const s of [-1, 1]) {
    // main faces
    soup.quad(
      P(s, -1, -1, 0, 1, 1),
      P(s, 1, -1, 0, 1, 1),
      P(s, 1, 1, 0, 1, 1),
      P(s, -1, 1, 0, 1, 1),
      [s, 0, 0],
      0xffffff,
      0,
    )
    soup.quad(
      P(-1, s, -1, 1, 0, 1),
      P(1, s, -1, 1, 0, 1),
      P(1, s, 1, 1, 0, 1),
      P(-1, s, 1, 1, 0, 1),
      [0, s, 0],
      0xffffff,
      0,
    )
    soup.quad(
      P(-1, -1, s, 1, 1, 0),
      P(1, -1, s, 1, 1, 0),
      P(1, 1, s, 1, 1, 0),
      P(-1, 1, s, 1, 1, 0),
      [0, 0, s],
      0xffffff,
      0,
    )
  }
  for (const sa of [-1, 1])
    for (const sb of [-1, 1]) {
      // edge chamfers parallel to z, y, x
      soup.quad(
        P(sa, sb, -1, 0, 1, 1),
        P(sa, sb, -1, 1, 0, 1),
        P(sa, sb, 1, 1, 0, 1),
        P(sa, sb, 1, 0, 1, 1),
        [sa, sb, 0],
        0xffffff,
        0,
      )
      soup.quad(
        P(sa, -1, sb, 0, 1, 1),
        P(sa, -1, sb, 1, 1, 0),
        P(sa, 1, sb, 1, 1, 0),
        P(sa, 1, sb, 0, 1, 1),
        [sa, 0, sb],
        0xffffff,
        0,
      )
      soup.quad(
        P(-1, sa, sb, 1, 0, 1),
        P(-1, sa, sb, 1, 1, 0),
        P(1, sa, sb, 1, 1, 0),
        P(1, sa, sb, 1, 0, 1),
        [0, sa, sb],
        0xffffff,
        0,
      )
    }
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        const a = P(sx, sy, sz, 0, 1, 1),
          b = P(sx, sy, sz, 1, 0, 1),
          cc = P(sx, sy, sz, 1, 1, 0)
        const ux = b[0] - a[0],
          uy = b[1] - a[1],
          uz = b[2] - a[2],
          vx = cc[0] - a[0],
          vy = cc[1] - a[1],
          vz = cc[2] - a[2]
        const nx = uy * vz - uz * vy,
          ny = uz * vx - ux * vz,
          nz = ux * vy - uy * vx
        if (nx * sx + ny * sy + nz * sz >= 0) soup.tri(a, b, cc, 0xffffff, 0)
        else soup.tri(a, cc, b, 0xffffff, 0)
      }
  const g = soup.build(crease)
  g.deleteAttribute('color')
  g.deleteAttribute('aMat')
  return g
}

/** Hexahedron with an independent top rectangle (tapered roof signs, mirror pods). Hard edges. */
export function frustumBox(wb: number, db: number, wt: number, dt: number, h: number, topZ = 0): T.BufferGeometry {
  const soup = new TriSoup()
  const b = (sx: number, sz: number): V3 => [(sx * wb) / 2, 0, (sz * db) / 2]
  const t = (sx: number, sz: number): V3 => [(sx * wt) / 2, h, (sz * dt) / 2 + topZ]
  soup.quad(t(-1, -1), t(1, -1), t(1, 1), t(-1, 1), [0, 1, 0], 0xffffff, 0)
  soup.quad(b(-1, -1), b(1, -1), b(1, 1), b(-1, 1), [0, -1, 0], 0xffffff, 0)
  soup.quad(b(-1, -1), b(1, -1), t(1, -1), t(-1, -1), [0, 0.3, -1], 0xffffff, 0)
  soup.quad(b(-1, 1), b(1, 1), t(1, 1), t(-1, 1), [0, 0.3, 1], 0xffffff, 0)
  for (const s of [-1, 1]) soup.quad(b(s, -1), b(s, 1), t(s, 1), t(s, -1), [s, 0.3, 0], 0xffffff, 0)
  const g = soup.build()
  g.deleteAttribute('color')
  g.deleteAttribute('aMat')
  return g
}

type Profile = readonly (readonly [number, number])[]

/**
 * Closed (r, x) loops (last point = first point) are re-ordered counter-clockwise in the (r, x) plane, so the
 * segment normal (dx, −dr) always points out of the solid: a closed lathe never shows a back face from outside.
 */
function orientProfile(profile: Profile): Profile {
  const n = profile.length,
    a = profile[0],
    b = profile[n - 1]
  if (n < 4 || Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-9) return profile
  let area = 0
  for (let i = 0; i < n - 1; i++) area += profile[i][0] * profile[i + 1][1] - profile[i + 1][0] * profile[i][1]
  return area >= 0 ? profile : profile.slice().reverse()
}

/** Lathe core: every profile segment p gets colour / class from `paint(p)` (profile already oriented). */
function latheInto(
  soup: TriSoup,
  profile: Profile,
  segs: number,
  arc: number,
  start: number,
  paint: (p: number) => readonly [number, VehicleMatClass],
) {
  const full = arc >= Math.PI * 2 - 1e-6
  const ring = (k: number) => {
    const a = start + arc * (k / segs)
    return profile.map(([r, x]) => [x, Math.cos(a) * r, Math.sin(a) * r] as V3)
  }
  let prev = ring(0)
  for (let k = 1; k <= segs; k++) {
    const next = full && k === segs ? ring(0) : ring(k)
    const am = start + arc * ((k - 0.5) / segs),
      cy = Math.cos(am),
      cz = Math.sin(am)
    for (let p = 0; p < profile.length - 1; p++) {
      const a = prev[p],
        b = prev[p + 1],
        c = next[p + 1],
        d = next[p]
      // Profile normal (dx, −dr) in (r, x) space, rotated to the world by the cell's mid angle (exact even for
      // segments that cross or touch the axis, where the cell centroid gives no radial direction).
      const dr = profile[p + 1][0] - profile[p][0],
        dx = profile[p + 1][1] - profile[p][1]
      const [color, cls] = paint(p)
      soup.quad(a, b, c, d, [-dr, dx * cy, dx * cz], color, cls)
    }
    prev = next
  }
}

/**
 * Surface of revolution around +X from (radius, x) profile points; smooth across bends below `crease`.
 * Open profiles: normals follow the walking direction (r rising along +x faces away from the axis).
 * Closed profiles (first point repeated at the end) are oriented automatically, outward everywhere.
 */
export function latheX(profile: Profile, segs: number, crease = 55, arc = Math.PI * 2, start = 0): T.BufferGeometry {
  const soup = new TriSoup()
  latheInto(soup, orientProfile(profile), segs, arc, start, () => [0xffffff, 0])
  const g = soup.build(crease)
  g.deleteAttribute('color')
  g.deleteAttribute('aMat')
  return g
}

/**
 * Closed lathe with a colour / class per profile segment (`paints[p]` for segment p → p+1), finished as a
 * vehicle part. The loop is closed automatically and oriented outward, so the solid has no open edge and no
 * missing back half when seen through spokes.
 */
export function latheSolid(
  loop: Profile,
  paints: readonly (readonly [number, VehicleMatClass])[],
  segs: number,
  crease = 55,
): T.BufferGeometry {
  const closed: Profile = [...loop, loop[0]],
    oriented = orientProfile(closed)
  const flipped = oriented !== closed,
    n = loop.length
  const soup = new TriSoup()
  latheInto(soup, oriented, segs, Math.PI * 2, 0, p => paints[flipped ? n - 1 - p : p])
  return soup.build(crease)
}

/** Stroke rectangle [x0, y0, x1, y1] inside a unit glyph cell (x right, y up). */
export type GlyphRect = readonly [number, number, number, number]

/**
 * Original blocky plate font (simple stroke blocks, not a copy of the official plate typeface): the Guilin
 * prefix 「桂」 as a left-right block character, an open-ring C, and a few distinct digits / letters.
 */
export const PLATE_GLYPHS: Readonly<Record<string, readonly GlyphRect[]>> = {
  桂: [
    [0.14, 0, 0.3, 1],
    [0, 0.62, 0.46, 0.73],
    [0.69, 0, 0.82, 1],
    [0.54, 0.86, 0.97, 0.95],
    [0.5, 0.56, 1, 0.65],
    [0.54, 0.31, 0.97, 0.4],
    [0.48, 0, 1, 0.09],
  ],
  C: [
    [0, 0, 0.24, 1],
    [0.24, 0.82, 1, 1],
    [0.24, 0, 1, 0.18],
  ],
  D: [
    [0, 0, 0.24, 1],
    [0.24, 0.82, 0.76, 1],
    [0.24, 0, 0.76, 0.18],
    [0.76, 0.12, 1, 0.88],
  ],
  T: [
    [0, 0.82, 1, 1],
    [0.38, 0, 0.62, 0.82],
  ],
  '1': [[0.38, 0, 0.62, 1]],
  '3': [
    [0, 0.82, 0.76, 1],
    [0.2, 0.41, 0.76, 0.59],
    [0, 0, 0.76, 0.18],
    [0.76, 0, 1, 1],
  ],
  '5': [
    [0, 0.82, 1, 1],
    [0, 0.59, 0.24, 0.82],
    [0, 0.41, 1, 0.59],
    [0.76, 0.18, 1, 0.41],
    [0, 0, 1, 0.18],
  ],
  '6': [
    [0, 0.82, 1, 1],
    [0, 0.18, 0.24, 0.82],
    [0.24, 0.41, 1, 0.59],
    [0.76, 0.18, 1, 0.41],
    [0, 0, 1, 0.18],
  ],
  '7': [
    [0, 0.82, 1, 1],
    [0.76, 0, 1, 0.82],
  ],
  '8': [
    [0, 0, 0.24, 1],
    [0.76, 0, 1, 1],
    [0.24, 0.82, 0.76, 1],
    [0.24, 0.41, 0.76, 0.59],
    [0.24, 0, 0.76, 0.18],
  ],
  警: [
    [0, 0.8, 1, 0.92],
    [0.08, 0.48, 0.44, 0.7],
    [0.56, 0.48, 0.92, 0.7],
    [0.1, 0, 0.9, 0.38],
  ],
}

/** One laid-out stroke: centre (x, y), size (w, h) in metres, index of the character it belongs to. */
export interface PlateStroke {
  x: number
  y: number
  w: number
  h: number
  i: number
}

/**
 * Lays `text` out left to right, centred on x = 0, y = 0: `cell` × `height` glyph boxes on a `pitch` grid;
 * '·' is a small separator dot taking `gap` metres. Unknown characters fall back to a plain block.
 */
export function plateStrokes(text: string, cell: number, height: number, pitch: number, gap = 0): PlateStroke[] {
  const chars = [...text],
    glyphs = chars.filter(ch => ch !== '·').length,
    dots = chars.length - glyphs
  const out: PlateStroke[] = []
  let x = -(glyphs * pitch + dots * gap) / 2,
    i = 0
  for (const ch of chars) {
    if (ch === '·') {
      const d = Math.min(gap * 0.5, height * 0.14)
      out.push({x: x + gap / 2, y: 0, w: d, h: d, i: -1})
      x += gap
      continue
    }
    const cx = x + pitch / 2
    for (const [x0, y0, x1, y1] of PLATE_GLYPHS[ch] ?? [[0, 0, 1, 1]]) {
      out.push({
        x: cx + ((x0 + x1) / 2 - 0.5) * cell,
        y: ((y0 + y1) / 2 - 0.5) * height,
        w: (x1 - x0) * cell,
        h: (y1 - y0) * height,
        i,
      })
    }
    x += pitch
    i++
  }
  return out
}

/** Thin curved strip over a wheel (fender / mudguard): outer + inner skin, axis along X. */
export function fenderArc(
  r: number,
  width: number,
  thick: number,
  a0: number,
  a1: number,
  segs: number,
): T.BufferGeometry {
  const soup = new TriSoup()
  const pt = (rr: number, a: number, x: number): V3 => [x, Math.sin(a) * rr, -Math.cos(a) * rr]
  const hw = width / 2
  for (let k = 0; k < segs; k++) {
    const t0 = a0 + ((a1 - a0) * k) / segs,
      t1 = a0 + ((a1 - a0) * (k + 1)) / segs,
      tm = (t0 + t1) / 2
    const out: V3 = [0, Math.sin(tm), -Math.cos(tm)],
      inn: V3 = [0, -Math.sin(tm), Math.cos(tm)]
    soup.quad(pt(r, t0, -hw), pt(r, t0, hw), pt(r, t1, hw), pt(r, t1, -hw), out, 0xffffff, 0)
    soup.quad(
      pt(r - thick, t0, -hw),
      pt(r - thick, t0, hw),
      pt(r - thick, t1, hw),
      pt(r - thick, t1, -hw),
      inn,
      0xffffff,
      0,
    )
    for (const s of [-1, 1])
      soup.quad(
        pt(r, t0, s * hw),
        pt(r - thick, t0, s * hw),
        pt(r - thick, t1, s * hw),
        pt(r, t1, s * hw),
        [s, 0, 0],
        0xffffff,
        0,
      )
  }
  const g = soup.build(35)
  g.deleteAttribute('color')
  g.deleteAttribute('aMat')
  return g
}

/** Collects finished parts and merges them into one geometry. */
export class PartKit {
  parts: T.BufferGeometry[] = []
  add(
    raw: T.BufferGeometry,
    color: number,
    cls: VehicleMatClass,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
  ): T.BufferGeometry {
    if (rx) raw.rotateX(rx)
    if (ry) raw.rotateY(ry)
    if (rz) raw.rotateZ(rz)
    if (x || y || z) raw.translate(x, y, z)
    const g = finishPart(raw, color, cls)
    this.parts.push(g)
    return g
  }
  push(g: T.BufferGeometry) {
    this.parts.push(g)
    return g
  }
  box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: number,
    cls: VehicleMatClass,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    return this.add(new T.BoxGeometry(w, h, d), color, cls, x, y, z, rx, ry, rz)
  }
  rbox(
    w: number,
    h: number,
    d: number,
    c: number,
    x: number,
    y: number,
    z: number,
    color: number,
    cls: VehicleMatClass,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    return this.add(chamferBox(w, h, d, c), color, cls, x, y, z, rx, ry, rz)
  }
  /** Cylinder along X (axis 'x'), Y or Z. */
  cyl(
    rTop: number,
    rBot: number,
    len: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    color: number,
    cls: VehicleMatClass,
    axis: 'x' | 'y' | 'z' = 'y',
    open = false,
  ) {
    const g = new T.CylinderGeometry(rTop, rBot, len, segs, 1, open)
    if (axis === 'x') g.rotateZ(-Math.PI / 2)
    else if (axis === 'z') g.rotateX(Math.PI / 2)
    return this.add(g, color, cls, x, y, z)
  }
  tube(r: number, a: V3, b: V3, color: number, cls: VehicleMatClass, segs = 6, open = false) {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      dz = b[2] - a[2],
      len = Math.hypot(dx, dy, dz)
    if (len < 1e-4) return
    const g = new T.CylinderGeometry(r, r, len, segs, 1, open)
    quat.setFromUnitVectors(up, dir.set(dx / len, dy / len, dz / len))
    g.applyQuaternion(quat)
    return this.add(g, color, cls, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
  }
  /** Polyline of tubes with ball joints hidden by overlap. */
  path(r: number, pts: V3[], color: number, cls: VehicleMatClass, segs = 6) {
    for (let i = 0; i < pts.length - 1; i++)
      this.tube(r, pts[i], pts[i + 1], color, cls, segs, i > 0 && i < pts.length - 2)
  }
  merge(): T.BufferGeometry {
    const merged = mergeGeometries(this.parts, false)
    for (const p of this.parts) p.dispose()
    this.parts = []
    if (!merged) throw new Error('vehicle parts merge failed')
    merged.computeBoundingBox()
    merged.computeBoundingSphere()
    return merged
  }
}

type XY = readonly (readonly [number, number])[]
type Cls = VehicleMatClass

/** Flat parts on a cap plane: the nose (d = −1, facing −z) or the tail (d = +1). `o` lifts a layer off the cap. */
export class Cap {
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
  private shape(pts: XY) {
    return new T.Shape(pts.map(([x, y]) => new T.Vector2(this.d < 0 ? -x : x, y)))
  }
  quad(w: number, h: number, x: number, y: number, o: number, color: number, cls: VehicleMatClass, rot = 0) {
    this.put(new T.PlaneGeometry(w, h), rot, color, cls, x, y, o)
  }
  /** Ellipse (rx, ry); `start` turns the polygon before scaling (octagons with flat tops). */
  disc(rx: number, ry: number, n: number, x: number, y: number, o: number, c: number, cls: Cls, start = 0) {
    this.put(new T.CircleGeometry(1, n, start).scale(rx, ry, 1), 0, c, cls, x, y, o)
  }
  ring(r0: number, r1: number, sx: number, n: number, x: number, y: number, o: number, c: number, cls: Cls = VM.LAMP) {
    this.put(new T.RingGeometry(r0, r1, n).scale(sx, 1, 1), 0, c, cls, x, y, o)
  }
  /** Simple polygon given in world (x, y); mirrored for the nose so it reads the same from outside. */
  poly(pts: XY, o: number, color: number, cls: VehicleMatClass) {
    this.put(new T.ShapeGeometry(this.shape(pts), 1), 0, color, cls, 0, 0, o)
  }
  /** Polygon extruded `depth` out of the cap (a solid lamp housing standing proud, rooted 4 mm inside the cap). */
  slab(pts: XY, depth: number, color: number, cls: VehicleMatClass) {
    const g = new T.ExtrudeGeometry(this.shape(pts), {depth: depth + 0.004, bevelEnabled: false, curveSegments: 1})
    this.put(g.translate(0, 0, -0.004), 0, color, cls, 0, 0, 0)
  }
  box(w: number, h: number, depth: number, x: number, y: number, color: number, cls: VehicleMatClass) {
    this.k.box(w, h, depth, x, y, this.z(depth / 2 - 0.004), color, cls)
  }
}

/** Multiply the colour of every vertex of class `cls` (or all when undefined) by `hex`. */
export function tintClass(g: T.BufferGeometry, hex: number, cls?: number) {
  const c = g.attributes.color as T.BufferAttribute,
    m = g.attributes.aMat as T.BufferAttribute
  tint.set(hex)
  for (let i = 0; i < c.count; i++) {
    if (cls !== undefined && Math.round(m.getX(i)) !== cls) continue
    c.setXYZ(i, c.getX(i) * tint.r, c.getY(i) * tint.g, c.getZ(i) * tint.b)
  }
  c.needsUpdate = true
}

export function triangles(g: T.BufferGeometry) {
  return g.index ? g.index.count / 3 : g.attributes.position.count / 3
}

// ---------------------------------------------------------------------------------------------------------------
// 轮毂库：六种轮毂按车型匹配（近景约 380–430 面、20 段圆周，远景 22 面）。右侧车轮、轮心在原点、轮轴沿 X、
// 外侧朝 +X。近景轮胎内侧壁用实心圆面封住，任何角度看远侧车轮都是完整实体；轮辐从内凹的轮心斜伸到轮辋口。

/** Six wheel designs: dense executive spokes, sporty twin five-spoke, EV aero blades, polished dish,
 * chunky off-road six-spoke on a tall sidewall, commercial steel wheel. */
export type WheelStyle = 'multi' | 'twin5' | 'aero' | 'dish' | 'offroad' | 'steel'

export const WHEEL_TONES = {
  tire: 0x1e1d1c,
  barrel: 0x202326,
  alloy: 0xd3d7dc,
  machined: 0xe4e7ea,
  gunmetal: 0x4a4f56,
  graphite: 0x2c3036,
  disc: 0xb6bbc0,
  steel: 0x9aa1a8,
  chrome: 0xdfe3e7,
  caliperGrey: 0x5b6067,
  caliperRed: 0xc42a22,
} as const

export interface WheelBuild {
  far?: boolean
  segs?: number
  /** Brake caliper colour (omit for none). */
  caliper?: number
  /** Override of the face colour (aero cover / spokes). */
  face?: number
}

/** Tyre cross-sections (r, x): rounded outer shoulder, simplified inner side that faces the arch liner. */
function tyreProfile(style: WheelStyle, R: number, hw: number, rim: number): [number, number][] {
  if (style === 'offroad')
    return [
      [R * 0.76, -hw],
      [R, -hw * 0.55],
      [R, hw * 0.4],
      [R * 0.95, hw * 0.88],
      [R * rim, hw],
    ]
  if (style === 'steel')
    return [
      [R * 0.8, -hw],
      [R, -0.016],
      [R * 0.968, 0],
      [R, 0.016],
      [R * 0.955, hw * 0.82],
      [R * rim, hw],
    ]
  return [
    [R * 0.8, -hw],
    [R, -hw * 0.5],
    [R, hw * 0.35],
    [R * 0.955, hw * 0.82],
    [R * rim, hw],
  ]
}

/** One radial spoke: front + two tapered side walls (6 tris, omitting buried hub/lip ends and hidden back face). */
function spoke(
  k: PartKit,
  R: number,
  x: number,
  a: number,
  w: number,
  d: number,
  len: number,
  color: number,
  lean = 0.14,
) {
  const hw = w / 2,
    hd = (R * d) / 2,
    y0 = R * 0.14,
    y1 = y0 + R * len
  // 3 visible quads (front +X face, +Z side, -Z side) -> 6 tris instead of 12
  const pos = new Float32Array([
    // +X front
    hw,
    y0,
    -hd,
    hw,
    y1,
    -hd,
    hw,
    y1,
    hd,
    hw,
    y0,
    -hd,
    hw,
    y1,
    hd,
    hw,
    y0,
    hd,
    // +Z side
    hw,
    y0,
    hd,
    hw,
    y1,
    hd,
    -hw,
    y1,
    hd,
    hw,
    y0,
    hd,
    -hw,
    y1,
    hd,
    -hw,
    y0,
    hd,
    // -Z side
    -hw,
    y0,
    -hd,
    -hw,
    y1,
    -hd,
    hw,
    y1,
    -hd,
    -hw,
    y0,
    -hd,
    hw,
    y1,
    -hd,
    hw,
    y0,
    -hd,
  ])
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(pos, 3))
  g.computeVertexNormals()
  g.rotateZ(-lean).rotateX(a)
  k.add(g, color, VM.METAL, x)
}

/** Disc face (CircleGeometry) turned to face +X, at x. */
function faceX(k: PartKit, r: number, segs: number, x: number, color: number, cls: VehicleMatClass, y = 0, z = 0) {
  k.add(new T.CircleGeometry(r, segs).rotateY(Math.PI / 2), color, cls, x, y, z)
}

/** Disc facing −X (the closed inner side of a tyre), at x. */
function backX(k: PartKit, r: number, segs: number, x: number) {
  k.add(new T.CircleGeometry(r, segs).rotateY(-Math.PI / 2), WHEEL_TONES.tire, VM.RUBBER, x)
}

/** Right-hand road wheel of a given style (axle along X, outer face +X, hub at the origin). */
export function buildWheel(style: WheelStyle, R: number, W: number, o: WheelBuild = {}): T.BufferGeometry {
  const k = new PartKit(),
    hw = W / 2,
    W8 = WHEEL_TONES,
    {METAL, TRIM, RUBBER} = VM
  const rugged = style === 'offroad' || style === 'steel',
    rim = rugged ? 0.64 : 0.72
  const faceTone =
    o.face ??
    (style === 'steel'
      ? W8.steel
      : style === 'offroad'
        ? W8.graphite
        : style === 'aero'
          ? W8.gunmetal
          : style === 'dish'
            ? W8.machined
            : W8.alloy)
  if (o.far) {
    k.cyl(R, R, W, 8, 0, 0, 0, W8.tire, RUBBER, 'x', true)
    faceX(k, R * rim * 0.92, 6, hw + 0.002, faceTone, METAL)
    return k.merge()
  }
  // 20 segments keep every tyre round in close-ups (the tread carries the silhouette).
  const segs = o.segs ?? 20
  k.add(latheX(tyreProfile(style, R, hw, rim), segs, 50), W8.tire, RUBBER)
  // Closed inner sidewall + wheel-back plate: from below or through the far arch the tyre is a solid, never a
  // back-face-culled sliver.
  backX(k, R * 0.8 + 0.002, 10, -hw)
  // Polished rim lip, then a deep dark barrel: spokes stand in front of it, so the face reads concave.
  const lip = style === 'steel' ? W8.steel : style === 'offroad' ? W8.alloy : W8.chrome
  k.add(
    latheX(
      [
        [R * rim, hw],
        [R * (rim - 0.06), hw + 0.003],
      ],
      segs,
      60,
    ),
    lip,
    METAL,
  )
  const inner = R * (rim - 0.07)
  if (style !== 'aero' && style !== 'dish') faceX(k, inner, 10, hw - 0.085, W8.barrel, TRIM)
  if (style === 'multi' || style === 'twin5') {
    // Brake disc deep behind open spokes; the spokes lean from a recessed hub out to the lip (3–4 cm of dish),
    // thick enough to cast a readable edge: dense 10-spoke executive face or 5 split pairs with a sport caliper.
    faceX(k, R * 0.5, 12, hw - 0.072, W8.disc, METAL)
    for (let i = 0; i < 10; i++) {
      const a = style === 'multi' ? (i * Math.PI) / 5 : ((i >> 1) * Math.PI * 2) / 5 + (i & 1 ? 0.15 : -0.15)
      spoke(k, R, hw - 0.054, a + 0.3, style === 'multi' ? 0.024 : 0.026, 0.085, rim - 0.17, faceTone, 0.2)
    }
    k.cyl(R * 0.15, R * 0.18, 0.034, 8, hw - 0.038, 0, 0, W8.gunmetal, METAL, 'x', true)
    faceX(k, R * 0.15, 8, hw - 0.021, W8.chrome, METAL)
  } else if (style === 'aero') {
    // Closed low-drag cover dished 3 cm deep toward the hub, with five raised swept blades and a centre cap.
    k.add(
      latheX(
        [
          [R * (rim - 0.05), hw - 0.004],
          [R * 0.55, hw - 0.022],
          [R * 0.3, hw - 0.034],
          [R * 0.16, hw - 0.026],
        ],
        segs,
        40,
      ),
      faceTone,
      METAL,
    )
    for (let i = 0; i < 5; i++) {
      const g = new T.BoxGeometry(0.02, R * 0.44, R * 0.075)
        .translate(0, R * 0.42, 0)
        .rotateX(0.5)
        .rotateZ(-0.08)
      g.rotateX((i * Math.PI * 2) / 5)
      k.add(g, W8.machined, METAL, hw - 0.027)
    }
    k.cyl(R * 0.16, R * 0.16, 0.02, 8, hw - 0.022, 0, 0, W8.graphite, TRIM, 'x', true)
    faceX(k, R * 0.16, 8, hw - 0.012, W8.graphite, TRIM)
  } else if (style === 'dish') {
    // Retro polished dish: a real 3 cm concave cone, six vents set into the cone surface and a domed chrome cap.
    k.add(
      latheX(
        [
          [R * (rim - 0.05), hw - 0.004],
          [R * 0.62, hw - 0.026],
          [R * 0.3, hw - 0.036],
          [R * 0.2, hw - 0.03],
        ],
        segs,
        40,
      ),
      faceTone,
      METAL,
    )
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + 0.2
      faceX(k, R * 0.075, 8, hw - 0.0305, W8.graphite, TRIM, Math.cos(a) * R * 0.45, Math.sin(a) * R * 0.45)
    }
    k.add(
      latheX(
        [
          [R * 0.2, hw - 0.031],
          [R * 0.15, hw - 0.008],
          [0.001, hw - 0.002],
        ],
        10,
        50,
      ),
      W8.chrome,
      METAL,
    )
  } else if (style === 'offroad') {
    // Chunky six-spoke in dark graphite with machined faces, deep-dished toward a big hub with lug cap.
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + 0.25
      spoke(k, R, hw - 0.045, a, 0.04, 0.17, rim - 0.2, faceTone)
      const g = new T.PlaneGeometry(R * 0.08, R * (rim - 0.26))
        .rotateY(Math.PI / 2)
        .translate(0, R * (0.14 + (rim - 0.2) / 2), 0)
        .rotateX(a)
      k.add(g, W8.machined, METAL, hw - 0.018)
    }
    k.cyl(R * 0.2, R * 0.22, 0.05, 8, hw - 0.03, 0, 0, faceTone, METAL, 'x', true)
    faceX(k, R * 0.2, 8, hw - 0.004, W8.alloy, METAL)
  } else {
    // Commercial steel wheel: dished disc with six vent holes on the cone, raised hub boss and cap.
    k.add(
      latheX(
        [
          [R * (rim - 0.01), hw - 0.004],
          [R * 0.36, hw - 0.03],
          [R * 0.2, hw - 0.022],
        ],
        segs,
        40,
      ),
      faceTone,
      METAL,
    )
    const slope = Math.atan2(0.026, R * 0.27),
      xh = hw - 0.004 - 0.026 * (0.15 / 0.27) + 0.0015
    for (let i = 0; i < 6; i++) {
      const g = new T.CircleGeometry(R * 0.07, 6)
        .rotateY(Math.PI / 2)
        .rotateZ(-slope)
        .translate(0, R * 0.47, 0)
        .rotateX((i * Math.PI) / 3 + 0.3)
      k.add(g, W8.barrel, TRIM, xh)
    }
    k.cyl(R * 0.2, R * 0.2, 0.03, 8, hw - 0.02, 0, 0, faceTone, METAL, 'x', true)
    faceX(k, R * 0.2, 8, hw - 0.004, W8.chrome, METAL)
  }
  if (o.caliper !== undefined) wheelCaliper(k, R, hw, o.caliper)
  return k.merge()
}

/** Brake caliper hugging the disc's rear-upper edge (right-hand wheel frame, hub at the origin). */
export function wheelCaliper(k: PartKit, R: number, hw: number, color: number = WHEEL_TONES.caliperGrey) {
  // Straddles the disc (hw − 0.072) and stays behind the dished spokes.
  k.box(0.03, R * 0.15, R * 0.3, hw - 0.07, R * 0.38, R * 0.27, color, VM.METAL, 0.66)
}

/** Mirror a part across X while keeping its triangles front-facing. */
export function mirrorX(g: T.BufferGeometry): T.BufferGeometry {
  g.scale(-1, 1, 1)
  const pos = g.attributes.position as T.BufferAttribute
  for (const name of Object.keys(g.attributes)) {
    const attr = g.attributes[name] as T.BufferAttribute
    const size = attr.itemSize
    for (let f = 0; f < pos.count; f += 3)
      for (let k = 0; k < size; k++) {
        const t = attr.array[(f + 1) * size + k]
        ;(attr.array as Float32Array)[(f + 1) * size + k] = attr.array[(f + 2) * size + k]
        ;(attr.array as Float32Array)[(f + 2) * size + k] = t
      }
    attr.needsUpdate = true
  }
  return g
}
