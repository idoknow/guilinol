/**
 * 威尼斯商店 `europe.venice` 参数化雕塑库：纯数学曲面（Lathe / Extrude / Tube / Torus / 解析参数面）
 * 雕琢面具、穆拉诺琉璃、贡多拉与巴洛克建筑构件，杜绝方块积木感。
 *
 * 所有部件经 mergeSculptParts 合批为单份非索引 BufferGeometry：
 * position / normal / uv / color（linear RGB，与 Bucket 一致）/ aMatId（Float32×1），
 * 供 1-DC 统一 Custom GLSL 着色器按材质 id 分流：
 * 0 大理石 · 1 丝绒 · 2 金箔 · 3 胡桃木 · 4 彩绘琉璃 · 5 星夜自发光。
 *
 * 面数预算（桌面 / 移动，三角形）：
 * 面具 ≤1400/650 · 琉璃器 ≤1100/520 · 贡多拉 ≤950/460 · 神龛 ≤2200/1000
 * 吊灯 ≤2600/1100 · 里亚托桥 ≤800/400。
 */
import * as THREE from 'three'

export const MAT_MARBLE = 0
export const MAT_VELVET = 1
export const MAT_GOLD = 2
export const MAT_WOOD = 3
export const MAT_ENAMEL = 4
export const MAT_STARLIGHT = 5

export interface SculptPart {
  geo: THREE.BufferGeometry
  color: number
  matId: number
  matrix?: THREE.Matrix4
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const gauss = (v: number, c: number, s: number): number => Math.exp(-((v - c) / s) * ((v - c) / s))

function trs(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  )
}

function P(geo: THREE.BufferGeometry, color: number, matId: number, matrix?: THREE.Matrix4): SculptPart {
  return { geo, color, matId, matrix }
}

function lathe(profile: readonly (readonly [number, number])[], seg: number): THREE.BufferGeometry {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg)
}

function tube(pts: THREE.Vector3[], seg: number, radial: number, r: number, closed = false): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, closed), seg, r, radial, closed)
}

/** 解析参数面：u/v ∈ [0,1] 网格，法线由中心差分解析求出，跨缝平滑。 */
function paramGeo(uSeg: number, vSeg: number, fn: (u: number, v: number, out: THREE.Vector3) => void): THREE.BufferGeometry {
  const nu = uSeg + 1
  const nv = vSeg + 1
  const n = nu * nv
  const pos = new Float32Array(n * 3)
  const nor = new Float32Array(n * 3)
  const uv = new Float32Array(n * 2)
  const p = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const du = new THREE.Vector3()
  const dv = new THREE.Vector3()
  const nn = new THREE.Vector3()
  const e = 1e-3
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const u = i / uSeg
      const v = j / vSeg
      const k = j * nu + i
      fn(u, v, p)
      fn(Math.min(1, u + e), v, a)
      fn(Math.max(0, u - e), v, b)
      du.subVectors(a, b)
      fn(u, Math.min(1, v + e), a)
      fn(u, Math.max(0, v - e), b)
      dv.subVectors(a, b)
      nn.crossVectors(du, dv)
      const l = nn.length()
      if (l > 1e-12) nn.multiplyScalar(1 / l)
      else nn.set(0, 1, 0)
      pos[k * 3] = p.x
      pos[k * 3 + 1] = p.y
      pos[k * 3 + 2] = p.z
      nor[k * 3] = nn.x
      nor[k * 3 + 1] = nn.y
      nor[k * 3 + 2] = nn.z
      uv[k * 2] = u
      uv[k * 2 + 1] = v
    }
  }
  // WebGL2 将 0xFFFF 保留为图元重启哨兵，最大索引 <= 65534 时才可用 Uint16。
  const idx = n <= 65535 ? new Uint16Array(uSeg * vSeg * 6) : new Uint32Array(uSeg * vSeg * 6)
  let o = 0
  for (let j = 0; j < vSeg; j++) {
    for (let i = 0; i < uSeg; i++) {
      const A = j * nu + i
      const B = A + 1
      const C = A + nu + 1
      const D = A + nu
      idx[o++] = A
      idx[o++] = B
      idx[o++] = C
      idx[o++] = A
      idx[o++] = C
      idx[o++] = D
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  g.setIndex(new THREE.BufferAttribute(idx, 1))
  return g
}

/** 合批：展开为单份非索引几何，写入 linear 顶点色与 aMatId，释放输入几何。 */
export function mergeSculptParts(parts: readonly SculptPart[]): THREE.BufferGeometry {
  let count = 0
  for (const p of parts) count += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  const pos = new Float32Array(count * 3)
  const nor = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const mat = new Float32Array(count)
  const nm = new THREE.Matrix3()
  const v = new THREE.Vector3()
  const n = new THREE.Vector3()
  const c = new THREE.Color()
  const ident = new THREE.Matrix4()
  let o = 0
  for (const p of parts) {
    const g = p.geo
    if (!g.attributes.normal) g.computeVertexNormals()
    const PA = g.attributes.position
    const NA = g.attributes.normal
    const UA = g.attributes.uv
    const VC = g.attributes.color
    const m = p.matrix ?? ident
    nm.getNormalMatrix(m)
    c.set(p.color)
    const idx = g.index
    const len = idx ? idx.count : PA.count
    for (let i = 0; i < len; i++) {
      const k = idx ? idx.getX(i) : i
      v.fromBufferAttribute(PA, k).applyMatrix4(m)
      n.fromBufferAttribute(NA, k).applyMatrix3(nm)
      const nl = n.lengthSq()
      if (nl > 1e-12) n.multiplyScalar(1 / Math.sqrt(nl))
      else n.set(0, 1, 0)
      pos[o * 3] = v.x
      pos[o * 3 + 1] = v.y
      pos[o * 3 + 2] = v.z
      nor[o * 3] = n.x
      nor[o * 3 + 1] = n.y
      nor[o * 3 + 2] = n.z
      col[o * 3] = VC ? c.r * VC.getX(k) : c.r
      col[o * 3 + 1] = VC ? c.g * VC.getY(k) : c.g
      col[o * 3 + 2] = VC ? c.b * VC.getZ(k) : c.b
      uv[o * 2] = UA ? UA.getX(k) : 0
      uv[o * 2 + 1] = UA ? UA.getY(k) : 0
      mat[o] = p.matId
      o++
    }
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  out.setAttribute('color', new THREE.BufferAttribute(col, 3))
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  out.setAttribute('aMatId', new THREE.BufferAttribute(mat, 1))
  if (count > 0) {
    out.computeBoundingSphere()
    out.computeBoundingBox()
  }
  return out
}

function scaleParts(parts: SculptPart[], s: number): SculptPart[] {
  if (s === 1) return parts
  const sm = new THREE.Matrix4().makeScale(s, s, s)
  for (const p of parts) p.matrix = p.matrix ? sm.clone().multiply(p.matrix) : sm.clone()
  return parts
}

// ---------------------------------------------------------------------------
// 威尼斯大师面具：参数化人脸面罩曲面
// ---------------------------------------------------------------------------

export type MaskShape = 'bauta' | 'volto' | 'colombina' | 'solare'
export type MaskCrest = 'none' | 'peacock' | 'sunburst' | 'laurel'

interface ShellSpec { H: number; W: number; D: number; phiMax: number; yOff: number; wing: number }

function shellSpec(shape: MaskShape): ShellSpec {
  if (shape === 'colombina') return { H: 0.18, W: 0.36, D: 0.105, phiMax: 1.62, yOff: 0.045, wing: 0.055 }
  return { H: 0.44, W: 0.34, D: 0.11, phiMax: 1.78, yOff: 0, wing: 0 }
}

function shellHalfWidth(t: number, s: ShellSpec): number {
  if (s.wing > 0) return (s.W / 2) * (0.60 + 0.40 * Math.sin(Math.PI * t))
  const q = (t - 0.45) / 0.62
  return (s.W / 2) * Math.sqrt(Math.max(0.02, 1 - q * q))
}

/** 面部特征沿 +z 的解析位移：额弓、颧骨、鼻梁、杏仁眼窝（凹雕）、唇颌。 */
function shellFeature(x: number, y: number, shape: MaskShape): number {
  let z = 0.012 * gauss(y, 0.062, 0.030) * gauss(x, 0, 0.115)
  z += 0.016 * (gauss(x, 0.085, 0.045) + gauss(x, -0.085, 0.045)) * gauss(y, -0.012, 0.05)
  const win = clamp01((y + 0.085) / 0.02) * clamp01((0.085 - y) / 0.02)
  z += gauss(x, 0, 0.016) * (0.010 + 0.026 * gauss(y, -0.035, 0.05)) * win
  z += 0.007 * (gauss(x, 0.024, 0.011) + gauss(x, -0.024, 0.011)) * gauss(y, -0.058, 0.013)
  for (const s of [1, -1]) {
    const dx = x - s * 0.062
    const dy = y - 0.022
    const ct = Math.cos(s * 0.14)
    const st = Math.sin(s * 0.14)
    const rx = dx * ct - dy * st
    const ry = dx * st + dy * ct
    z -= 0.013 * Math.exp(-(rx / 0.033) * (rx / 0.033) - (ry / 0.015) * (ry / 0.015))
  }
  if (shape !== 'colombina') {
    z += 0.008 * gauss(x, 0, 0.034) * gauss(y, -0.112, 0.016)
    z += 0.010 * gauss(x, 0, 0.042) * gauss(y, -0.163, 0.030)
  }
  if (shape === 'bauta') {
    const t = clamp01((-0.055 - y) / 0.10)
    z += 0.062 * Math.pow(t, 1.25) * Math.max(0, 1 - Math.pow(Math.abs(x) / 0.095, 3))
  }
  return z
}

function shellPoint(u: number, v: number, shape: MaskShape, out: THREE.Vector3): void {
  const s = shellSpec(shape)
  const w = shellHalfWidth(v, s)
  const phi = (u - 0.5) * 2 * s.phiMax
  const y0 = (v - 0.5) * s.H
  const d = s.D * (0.72 + 0.28 * Math.sin(Math.PI * v))
  const x = w * Math.sin(phi)
  const cp = Math.cos(phi)
  let y = y0
  let z = d * cp + Math.max(0, cp) * Math.max(0, cp) * shellFeature(x, y0 + s.yOff, shape)
  if (s.wing > 0) {
    const q = Math.min(1, Math.abs(x) / Math.max(w, 1e-4))
    y += s.wing * Math.pow(q, 2.5)
    y -= 0.014 * gauss(x, 0, 0.03) * Math.pow(1 - v, 3)
  }
  out.set(x, y, z)
}

/** 面罩壳几何：uSeg×vSeg 解析参数面（非球非盒）。 */
export function createMaskShellGeometry(uSeg: number, vSeg: number, shape: MaskShape): THREE.BufferGeometry {
  return paramGeo(uSeg, vSeg, (u, v, out) => shellPoint(u, v, shape, out))
}

/** 给定面部 (x,y) 反求壳面 z，用于把金饰精确贴附在曲面上。 */
function shellZAt(x: number, yLocal: number, shape: MaskShape): number {
  const s = shellSpec(shape)
  let t = clamp01(yLocal / s.H + 0.5)
  if (s.wing > 0) {
    const w = shellHalfWidth(t, s)
    const lift = s.wing * Math.pow(Math.min(1, Math.abs(x) / Math.max(w, 1e-4)), 2.5)
    t = clamp01((yLocal - lift) / s.H + 0.5)
  }
  const w = shellHalfWidth(t, s)
  const phi = Math.asin(Math.max(-1, Math.min(1, x / Math.max(w, 1e-4))))
  const d = s.D * (0.72 + 0.28 * Math.sin(Math.PI * t))
  const cp = Math.cos(phi)
  return d * cp + cp * cp * shellFeature(x, (t - 0.5) * s.H + s.yOff, shape)
}

function eyeRimCurve(shape: MaskShape, side: 1 | -1): THREE.Vector3[] {
  const s = shellSpec(shape)
  const pts: THREE.Vector3[] = []
  const K = 24
  const ct = Math.cos(side * 0.14)
  const st = Math.sin(side * 0.14)
  for (let k = 0; k < K; k++) {
    const th = (k / K) * Math.PI * 2
    const lx = 0.034 * Math.cos(th)
    const ly = 0.017 * Math.sin(th) * (0.55 + 0.45 * Math.abs(Math.cos(th)))
    const x = side * 0.062 + lx * ct - ly * st
    const yF = 0.022 + lx * st + ly * ct
    const yL = yF - s.yOff
    pts.push(new THREE.Vector3(x, yL, shellZAt(x, yL, shape) + 0.003))
  }
  return pts
}

function maskContourCurve(shape: MaskShape, perEdge: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = []
  const p = new THREE.Vector3()
  const push = (u: number, v: number): void => {
    shellPoint(u, v, shape, p)
    pts.push(new THREE.Vector3(p.x * 1.035, p.y, p.z * 1.035 + 0.002))
  }
  for (let i = 0; i < perEdge; i++) push(i / perEdge, 0)
  for (let i = 0; i < perEdge; i++) push(1, i / perEdge)
  for (let i = 0; i < perEdge; i++) push(1 - i / perEdge, 1)
  for (let i = 0; i < perEdge; i++) push(0, 1 - i / perEdge)
  return pts
}

function sunburstCrest(accent: number, crownY: number, mobile: boolean): SculptPart[] {
  const parts: SculptPart[] = []
  for (let i = 0; i < 11; i++) {
    const ang = ((-75 + 15 * i) * Math.PI) / 180
    const L = i % 2 === 0 ? 0.115 : 0.075
    const sh = new THREE.Shape()
    sh.moveTo(0, 0)
    if (mobile) {
      sh.lineTo(0.010, L * 0.35)
      sh.lineTo(0.006, L * 0.70)
      sh.lineTo(0, L)
      sh.lineTo(-0.008, L * 0.50)
    } else {
      sh.lineTo(0.011, L * 0.30)
      sh.lineTo(0.003, L * 0.58)
      sh.lineTo(0.009, L * 0.82)
      sh.lineTo(0, L)
      sh.lineTo(-0.007, L * 0.52)
    }
    sh.closePath()
    const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.006, bevelEnabled: false, steps: 1 })
    parts.push(P(geo, accent, MAT_GOLD, trs(0, crownY - 0.012, -0.012, 0, 0, -ang)))
  }
  return parts
}

function peacockCrest(base: number, accent: number, glow: number, crownY: number, mobile: boolean): SculptPart[] {
  const parts: SculptPart[] = []
  const len = 0.16
  for (let i = 0; i < 7; i++) {
    const ang = ((-66 + 22 * i) * Math.PI) / 180
    const m = trs(0, crownY - 0.01, -0.015, 0, 0, -ang)
    const feather = paramGeo(mobile ? 3 : 4, 1, (u, v, out) => {
      const w = 0.016 * (0.3 + 0.7 * Math.sin(Math.PI * Math.min(1, v * 1.2)))
      out.set((u - 0.5) * 2 * w, v * len, -0.06 * v * v)
    })
    parts.push(P(feather, glow, MAT_ENAMEL, m))
    const ez = -0.06 * 0.82 * 0.82 + 0.003
    parts.push(P(new THREE.CircleGeometry(0.014, mobile ? 6 : 8), accent, MAT_GOLD, m.clone().multiply(trs(0, len * 0.82, ez))))
    parts.push(P(new THREE.CircleGeometry(0.008, mobile ? 4 : 6), base, MAT_ENAMEL, m.clone().multiply(trs(0, len * 0.82, ez + 0.001))))
  }
  return parts
}

function laurelCrest(accent: number, glow: number, crownY: number, mobile: boolean): SculptPart[] {
  const parts: SculptPart[] = []
  for (const side of [1, -1]) {
    const pts: THREE.Vector3[] = []
    for (let k = 0; k <= 6; k++) {
      const t = k / 6
      pts.push(new THREE.Vector3(side * (0.145 - 0.125 * t * t), crownY - 0.16 + 0.21 * t, 0.008 + 0.01 * Math.sin(Math.PI * t)))
    }
    parts.push(P(tube(pts, mobile ? 8 : 12, 3, 0.004), accent, MAT_GOLD))
    for (let k = 0; k < 6; k++) {
      const t = 0.14 + (k / 6) * 0.76
      const x = side * (0.145 - 0.125 * t * t)
      const y = crownY - 0.16 + 0.21 * t
      const sh = new THREE.Shape()
      sh.moveTo(0, 0)
      sh.lineTo(0.014, 0.006)
      sh.lineTo(0.030, 0)
      sh.lineTo(0.014, -0.006)
      sh.closePath()
      const rz = side * (0.5 + (k % 2 === 0 ? 0.55 : -0.35))
      parts.push(P(new THREE.ShapeGeometry(sh), accent, MAT_GOLD, trs(x, y, 0.014, 0, 0, rz)))
    }
  }
  parts.push(P(new THREE.IcosahedronGeometry(0.018, 0), glow, MAT_STARLIGHT, trs(0, crownY + 0.075, 0.01)))
  return parts
}

export function buildVeniceMaskParts(
  shape: MaskShape,
  opts: { baseHex: number; accentHex: number; glowHex: number; crest?: MaskCrest; scale?: number; mobile?: boolean },
): SculptPart[] {
  const mobile = opts.mobile ?? false
  const crest = opts.crest ?? (shape === 'solare' ? 'sunburst' : 'none')
  const s = shellSpec(shape)
  const parts: SculptPart[] = []
  parts.push(P(createMaskShellGeometry(mobile ? 12 : 18, mobile ? 9 : 14, shape), opts.baseHex, MAT_MARBLE))
  for (const side of [1, -1] as const) {
    parts.push(P(tube(eyeRimCurve(shape, side), mobile ? 10 : 14, 3, mobile ? 0.003 : 0.0035, true), opts.accentHex, MAT_GOLD))
  }
  const swirl: THREE.Vector3[] = []
  const yc = 0.078 - s.yOff
  for (let k = 0; k <= 12; k++) {
    const th = (k / 12) * Math.PI * 3
    const r = 0.003 + 0.011 * (k / 12)
    const x = r * Math.cos(th)
    const y = yc + 0.8 * r * Math.sin(th)
    swirl.push(new THREE.Vector3(x, y, shellZAt(x, y, shape) + 0.004))
  }
  parts.push(P(tube(swirl, mobile ? 6 : 12, 3, 0.0028), opts.accentHex, MAT_GOLD))
  parts.push(P(tube(maskContourCurve(shape, mobile ? 4 : 7), mobile ? 14 : 28, 3, mobile ? 0.0035 : 0.004, true), opts.accentHex, MAT_GOLD))
  const crownY = s.H / 2
  if (crest === 'sunburst') parts.push(...sunburstCrest(opts.accentHex, crownY, mobile))
  else if (crest === 'peacock') parts.push(...peacockCrest(opts.baseHex, opts.accentHex, opts.glowHex, crownY, mobile))
  else if (crest === 'laurel') parts.push(...laurelCrest(opts.accentHex, opts.glowHex, crownY, mobile))
  if (shape === 'solare') {
    const z = shellZAt(0, 0.115, shape) + 0.004
    parts.push(P(new THREE.CircleGeometry(0.020, mobile ? 8 : 10), opts.accentHex, MAT_GOLD, trs(0, 0.115, z)))
    parts.push(P(new THREE.CircleGeometry(0.011, mobile ? 6 : 8), opts.glowHex, MAT_STARLIGHT, trs(0, 0.115, z + 0.001)))
  }
  return scaleParts(parts, opts.scale ?? 1)
}

// ---------------------------------------------------------------------------
// 穆拉诺手工吹制琉璃艺术器
// ---------------------------------------------------------------------------

export type VesselShape = 'chalice' | 'vase' | 'orb'

export function buildMuranoVesselParts(
  shape: VesselShape,
  opts: { baseHex: number; accentHex: number; glowHex: number; scale?: number; mobile?: boolean },
): SculptPart[] {
  const mobile = opts.mobile ?? false
  const parts: SculptPart[] = []
  if (shape === 'chalice') {
    const profile: (readonly [number, number])[] = mobile
      ? [[0, 0], [0.084, 0.016], [0.052, 0.032], [0.015, 0.075], [0.013, 0.125], [0.045, 0.175], [0.070, 0.26], [0.064, 0.295], [0.074, 0.325], [0.066, 0.33]]
      : [[0, 0], [0.070, 0.003], [0.084, 0.016], [0.052, 0.032], [0.026, 0.048], [0.015, 0.075], [0.013, 0.125], [0.022, 0.15], [0.045, 0.175], [0.062, 0.215], [0.070, 0.26], [0.064, 0.295], [0.074, 0.325], [0.066, 0.33]]
    parts.push(P(lathe(profile, mobile ? 10 : 16), opts.baseHex, MAT_ENAMEL))
    const helix: THREE.Vector3[] = []
    const turns = 2.5
    const HN = mobile ? 12 : 20
    for (let k = 0; k <= HN; k++) {
      const t = k / HN
      const th = t * turns * Math.PI * 2
      helix.push(new THREE.Vector3(0.021 * Math.cos(th), 0.05 + 0.10 * t, 0.021 * Math.sin(th)))
    }
    parts.push(P(tube(helix, HN, 3, 0.003), opts.accentHex, MAT_GOLD))
    for (const side of [1, -1]) {
      const pts = [
        new THREE.Vector3(side * 0.066, 0.27, 0),
        new THREE.Vector3(side * 0.115, 0.30, 0),
        new THREE.Vector3(side * 0.108, 0.235, 0),
        new THREE.Vector3(side * 0.090, 0.20, 0),
        new THREE.Vector3(side * 0.055, 0.185, 0),
      ]
      parts.push(P(tube(pts, mobile ? 8 : 14, 3, 0.006), opts.accentHex, MAT_GOLD))
    }
    parts.push(P(new THREE.TorusGeometry(0.070, 0.0035, mobile ? 3 : 4, mobile ? 10 : 16), opts.accentHex, MAT_GOLD, trs(0, 0.328, 0, Math.PI / 2)))
    const dots = mobile ? 4 : 5
    for (let k = 0; k < dots; k++) {
      const th = (k / dots) * Math.PI * 2 + 0.4
      const r = 0.0685
      parts.push(P(new THREE.CircleGeometry(0.008, mobile ? 4 : 6), k % 2 === 0 ? opts.glowHex : opts.accentHex, MAT_ENAMEL,
        trs(r * Math.cos(th), 0.24, r * Math.sin(th), 0, Math.PI / 2 - th, 0)))
    }
  } else if (shape === 'vase') {
    const vaseR = (t: number): number => {
      let r: number
      if (t <= 0.86) r = 0.02 + 0.075 * Math.pow(Math.sin(Math.PI * clamp01(t / 0.86)), 1.1)
      else r = 0.032
      if (t > 0.93) r += 0.026 * clamp01((t - 0.93) / 0.07)
      return r * clamp01(t / 0.03)
    }
    const body = paramGeo(mobile ? 10 : 14, mobile ? 7 : 10, (u, v, out) => {
      const th = -u * Math.PI * 2
      const lip = clamp01((v - 0.90) / 0.10)
      const r = vaseR(v) * (1 + 0.16 * lip * Math.sin(6 * th + 0.5))
      const y = v * 0.36 + 0.012 * lip * Math.sin(6 * th)
      out.set(r * Math.cos(th), y, r * Math.sin(th))
    })
    parts.push(P(body, opts.baseHex, MAT_ENAMEL))
    for (const phase of [0, Math.PI]) {
      const pts: THREE.Vector3[] = []
      const RN = mobile ? 16 : 26
      for (let k = 0; k <= RN; k++) {
        const t = k / RN
        const v = 0.10 + 0.65 * t
        const th = phase + t * Math.PI * 4
        const r = vaseR(v) + 0.004
        pts.push(new THREE.Vector3(r * Math.cos(th), v * 0.36, r * Math.sin(th)))
      }
      parts.push(P(tube(pts, RN, 3, 0.0035), phase === 0 ? opts.accentHex : opts.glowHex, phase === 0 ? MAT_GOLD : MAT_ENAMEL))
    }
    parts.push(P(new THREE.TorusGeometry(0.030, 0.004, mobile ? 3 : 4, mobile ? 8 : 12), opts.accentHex, MAT_GOLD, trs(0, 0.008, 0, Math.PI / 2)))
  } else {
    const ped: (readonly [number, number])[] = [[0, 0], [0.07, 0.004], [0.055, 0.02], [0.02, 0.045], [0.016, 0.07]]
    parts.push(P(lathe(ped, mobile ? 6 : 10), opts.accentHex, MAT_GOLD))
    parts.push(P(new THREE.TorusGeometry(0.105, 0.005, mobile ? 3 : 4, mobile ? 12 : 20), opts.accentHex, MAT_GOLD, trs(0, 0.19, 0)))
    parts.push(P(new THREE.TorusGeometry(0.105, 0.005, mobile ? 3 : 4, mobile ? 12 : 20), opts.accentHex, MAT_GOLD, trs(0, 0.19, 0, Math.PI / 2, 0, Math.PI / 5)))
    parts.push(P(new THREE.SphereGeometry(0.085, mobile ? 8 : 14, mobile ? 6 : 10), opts.baseHex, MAT_ENAMEL, trs(0, 0.19, 0)))
    const spiral: THREE.Vector3[] = []
    const SN = mobile ? 14 : 24
    for (let k = 0; k <= SN; k++) {
      const t = k / SN
      const th = t * Math.PI * 4
      const r = 0.055 * (1 - 0.7 * t)
      spiral.push(new THREE.Vector3(r * Math.cos(th), 0.19 + 0.035 * Math.sin(th * 0.5) * (1 - t), r * Math.sin(th)))
    }
    parts.push(P(tube(spiral, SN, 3, 0.004), opts.glowHex, MAT_STARLIGHT))
    parts.push(P(new THREE.SphereGeometry(0.014, mobile ? 4 : 6, mobile ? 3 : 4), opts.glowHex, MAT_STARLIGHT, trs(0, 0.19, 0)))
    const stars = mobile ? 4 : 6
    for (let k = 0; k < stars; k++) {
      const th = (k / stars) * Math.PI * 2
      parts.push(P(new THREE.IcosahedronGeometry(0.008, 0), opts.accentHex, MAT_GOLD, trs(0.105 * Math.cos(th), 0.19, 0.105 * Math.sin(th))))
    }
  }
  return scaleParts(parts, opts.scale ?? 1)
}

// ---------------------------------------------------------------------------
// 黑漆鎏金微缩贡多拉
// ---------------------------------------------------------------------------

export function buildGondolaParts(opts: { hullHex: number; seatHex: number; accentHex: number; length?: number; mobile?: boolean }): SculptPart[] {
  const mobile = opts.mobile ?? false
  const L = opts.length ?? 1.5
  const parts: SculptPart[] = []
  const sh = new THREE.Shape()
  const top: [number, number][] = mobile
    ? [[0.50, 0.150], [0.36, 0.075], [0.10, 0.054], [-0.16, 0.056], [-0.40, 0.085], [-0.50, 0.125]]
    : [[0.50, 0.150], [0.40, 0.085], [0.22, 0.058], [0.0, 0.052], [-0.22, 0.058], [-0.40, 0.085], [-0.50, 0.125]]
  const bottom: [number, number][] = mobile
    ? [[-0.485, 0.030], [-0.30, -0.022], [0, -0.050], [0.30, -0.022], [0.475, 0.075]]
    : [[-0.485, 0.030], [-0.38, 0.000], [-0.2, -0.038], [0, -0.050], [0.2, -0.038], [0.38, 0.000], [0.475, 0.075]]
  sh.moveTo(top[0][0] * L, top[0][1])
  for (let i = 1; i < top.length; i++) sh.lineTo(top[i][0] * L, top[i][1])
  for (const [fx, y] of bottom) sh.lineTo(fx * L, y)
  sh.closePath()
  const beam = mobile ? 0.18 : 0.20
  const hull = new THREE.ExtrudeGeometry(sh, {
    depth: beam, steps: 1, bevelEnabled: true,
    bevelThickness: 0.035, bevelSize: 0.03, bevelSegments: mobile ? 1 : 2,
  })
  parts.push(P(hull, opts.hullHex, MAT_WOOD, trs(0, 0, -beam / 2)))
  // 两侧鎏金船舷压条，增强立体轮廓质感（移除易穿透的悬空平面板）
  for (const side of [1, -1]) {
    const rail = top.map(([fx, y]) => new THREE.Vector3(fx * L, y + 0.008, side * (beam * 0.5 + 0.02)))
    parts.push(P(tube(rail, mobile ? 5 : 9, 3, 0.009), opts.accentHex, MAT_GOLD))
  }
  const back = paramGeo(mobile ? 5 : 8, mobile ? 2 : 3, (u, v, out) => {
    const z = (0.5 - u) * 0.26
    out.set(-0.17 * L - 0.06 * Math.cos((u - 0.5) * Math.PI), 0.06 + v * 0.12, z)
  })
  parts.push(P(back, opts.seatHex, MAT_VELVET))
  const cushion = paramGeo(mobile ? 3 : 4, mobile ? 1 : 2, (u, v, out) => {
    out.set((-0.16 + 0.24 * u) * L, 0.058 + 0.012 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v), (0.5 - v) * 0.24)
  })
  parts.push(P(cushion, opts.seatHex, MAT_VELVET))
  for (const side of [1, -1]) {
    const pts = [
      new THREE.Vector3(-0.10 * L, 0.075, side * 0.135),
      new THREE.Vector3(-0.06 * L, 0.130, side * 0.135),
      new THREE.Vector3(-0.10 * L, 0.170, side * 0.135),
      new THREE.Vector3(-0.15 * L, 0.150, side * 0.135),
      new THREE.Vector3(-0.16 * L, 0.110, side * 0.135),
      new THREE.Vector3(-0.13 * L, 0.095, side * 0.135),
    ]
    parts.push(P(tube(pts, mobile ? 6 : 12, 3, 0.006), opts.accentHex, MAT_GOLD))
  }
  const ferroPts = [
    new THREE.Vector3(0.47 * L, 0.10, 0),
    new THREE.Vector3(0.50 * L, 0.18, 0),
    new THREE.Vector3(0.495 * L, 0.26, 0),
    new THREE.Vector3(0.52 * L, 0.31, 0),
    new THREE.Vector3(0.545 * L, 0.30, 0),
  ]
  parts.push(P(tube(ferroPts, mobile ? 10 : 16, 3, 0.007), opts.accentHex, MAT_GOLD))
  for (let k = 0; k < 6; k++) {
    const y = 0.155 + k * 0.026
    const x = 0.498 * L
    if (mobile) {
      const q = new THREE.Shape()
      q.moveTo(0, 0)
      q.lineTo(0.045, 0.003)
      q.lineTo(0.045, 0.009)
      q.lineTo(0, 0.012)
      q.closePath()
      parts.push(P(new THREE.ShapeGeometry(q), opts.accentHex, MAT_GOLD, trs(x, y, 0)))
    } else {
      const q = new THREE.Shape()
      q.moveTo(0, 0)
      q.lineTo(0.045, 0.003)
      q.lineTo(0.045, 0.009)
      q.lineTo(0, 0.012)
      q.closePath()
      parts.push(P(new THREE.ExtrudeGeometry(q, { depth: 0.005, bevelEnabled: false, steps: 1 }), opts.accentHex, MAT_GOLD, trs(x, y, -0.0025)))
    }
  }
  const rodPts = [
    new THREE.Vector3(0.40 * L, 0.13, 0),
    new THREE.Vector3(0.435 * L, 0.21, 0),
    new THREE.Vector3(0.420 * L, 0.265, 0),
  ]
  parts.push(P(tube(rodPts, mobile ? 6 : 8, 3, 0.005), opts.accentHex, MAT_GOLD))
  parts.push(P(new THREE.SphereGeometry(0.026, mobile ? 4 : 6, mobile ? 3 : 4), 0xffd9a0, MAT_STARLIGHT, trs(0.420 * L, 0.245, 0)))
  if (!mobile) parts.push(P(lathe([[0, 0], [0.018, 0.004], [0.006, 0.02]], 6), opts.accentHex, MAT_GOLD, trs(0.420 * L, 0.268, 0)))
  const oarA = new THREE.Vector3(-0.28 * L, 0.115, 0.10)
  const oarB = new THREE.Vector3(-0.62 * L, 0.010, 0.22)
  const dir = oarB.clone().sub(oarA)
  const oarLen = dir.length()
  const oarM = new THREE.Matrix4().compose(
    oarA.clone().add(oarB).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
    new THREE.Vector3(1, oarLen, 1),
  )
  parts.push(P(new THREE.CylinderGeometry(0.007, 0.009, 1, 5, 1, true), 0x8a5a2b, MAT_WOOD, oarM))
  const blade = new THREE.Shape()
  blade.moveTo(0, 0)
  blade.lineTo(0.05, 0.016)
  blade.lineTo(0.13, 0.006)
  blade.lineTo(0.05, -0.012)
  blade.closePath()
  const bladeM = new THREE.Matrix4().compose(oarB, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir), new THREE.Vector3(1, 1, 1))
  parts.push(P(new THREE.ShapeGeometry(blade), 0x8a5a2b, MAT_WOOD, bladeM))
  const forcolaPts = [
    new THREE.Vector3(-0.30 * L, 0.055, 0.10),
    new THREE.Vector3(-0.29 * L, 0.10, 0.105),
    new THREE.Vector3(-0.275 * L, 0.125, 0.10),
  ]
  parts.push(P(tube(forcolaPts, mobile ? 4 : 6, 3, 0.008), 0x5a3a1c, MAT_WOOD))
  if (!mobile) {
    const trim: THREE.Vector3[] = []
    for (let k = 0; k <= 10; k++) {
      const t = k / 10
      const fx = 0.5 - t
      const y = 0.052 + 0.098 * Math.pow(Math.abs(fx) * 2, 2.2)
      trim.push(new THREE.Vector3(fx * L, y + 0.037, 0))
    }
    parts.push(P(tube(trim, 20, 3, 0.0035), opts.accentHex, MAT_GOLD))
  }
  return parts
}

// ---------------------------------------------------------------------------
// 圣马可·旋转金翼面具神龛亭
// ---------------------------------------------------------------------------

export function buildShrineStandParts(mobile: boolean): { base: SculptPart[]; mask: SculptPart[]; aura: SculptPart[] } {
  const base: SculptPart[] = []
  const ped: (readonly [number, number])[] = mobile
    ? [[0, 0], [0.52, 0], [0.52, 0.08], [0.36, 0.16], [0.30, 0.34], [0, 0.34]]
    : [[0, 0], [0.52, 0], [0.52, 0.06], [0.44, 0.08], [0.44, 0.14], [0.36, 0.16], [0.36, 0.24], [0.30, 0.26], [0.30, 0.34], [0, 0.34]]
  base.push(P(lathe(ped, 8), 0x1b2a4a, MAT_VELVET))
  if (!mobile) base.push(P(new THREE.TorusGeometry(0.45, 0.025, 4, 8), 0xd9a441, MAT_GOLD, trs(0, 0.34, 0, Math.PI / 2)))
  for (let k = 0; k < 4; k++) {
    const ang = Math.PI / 4 + (k * Math.PI) / 2
    const pts = [
      new THREE.Vector3(0.34, 0.30, 0),
      new THREE.Vector3(0.44, 0.52, 0),
      new THREE.Vector3(0.47, 0.86, 0),
      new THREE.Vector3(0.36, 1.18, 0),
      new THREE.Vector3(0.16, 1.42, 0),
      new THREE.Vector3(0.0, 1.52, 0),
    ]
    base.push(P(tube(pts, mobile ? 8 : 16, 3, 0.014), 0xd9a441, MAT_GOLD, trs(0, 0, 0, 0, ang, 0)))
  }
  const finial: (readonly [number, number])[] = mobile
    ? [[0, 0], [0.05, 0.01], [0.02, 0.07], [0, 0.16]]
    : [[0, 0], [0.05, 0.01], [0.02, 0.06], [0.035, 0.09], [0, 0.16]]
  base.push(P(lathe(finial, mobile ? 6 : 8), 0xd9a441, MAT_GOLD, trs(0, 1.52, 0)))
  base.push(P(new THREE.SphereGeometry(0.045, mobile ? 4 : 6, mobile ? 3 : 4), 0x35c4c9, MAT_ENAMEL, trs(0, 1.40, 0)))
  if (!mobile) base.push(P(new THREE.TorusGeometry(0.05, 0.006, 3, 8), 0xd9a441, MAT_GOLD, trs(0, 1.44, 0, Math.PI / 2)))
  const mask = buildVeniceMaskParts('solare', {
    baseHex: 0xb3273a, accentHex: 0xd9a441, glowHex: 0xffc964, crest: 'sunburst', scale: 1.6, mobile,
  })
  for (const p of mask) p.matrix = trs(0, 1.02, 0).multiply(p.matrix ?? new THREE.Matrix4())
  const aura: SculptPart[] = []
  const ring = (r0: number, r1: number, seg: number): THREE.BufferGeometry =>
    paramGeo(seg, 1, (u, v, out) => {
      const th = u * Math.PI * 2
      const r = r0 + (r1 - r0) * v
      out.set(r * Math.cos(th), 0.015 + 0.008 * Math.sin(6 * th) * (1 - v), r * Math.sin(th))
    })
  aura.push(P(ring(0.60, 0.76, mobile ? 14 : 28), 0x2fb9c4, MAT_STARLIGHT))
  if (!mobile) aura.push(P(ring(0.78, 0.82, 28), 0x7fe3ea, MAT_STARLIGHT))
  return { base, mask, aura }
}

// ---------------------------------------------------------------------------
// 三层穆拉诺琉璃枝形大吊灯
// ---------------------------------------------------------------------------

export function buildChandelierParts(mobile: boolean): { frame: SculptPart[]; glass: SculptPart[] } {
  const frame: SculptPart[] = []
  const glass: SculptPart[] = []
  const links = mobile ? 2 : 3
  for (let k = 0; k < links; k++) {
    frame.push(P(new THREE.TorusGeometry(0.035, 0.008, 3, mobile ? 6 : 8), 0xd9a441, MAT_GOLD,
      trs(0, 0.06 + k * 0.07, 0, k % 2 === 0 ? Math.PI / 2 : 0, 0, k % 2 === 0 ? 0 : Math.PI / 2)))
  }
  const baluster: (readonly [number, number])[] = mobile
    ? [[0, 0.02], [0.07, -0.06], [0.085, -0.24], [0.04, -0.5], [0.075, -0.62], [0.04, -0.95], [0.08, -1.1], [0.06, -1.38], [0, -1.52]]
    : [[0, 0.02], [0.05, 0], [0.07, -0.06], [0.045, -0.14], [0.085, -0.24], [0.05, -0.34], [0.04, -0.5], [0.075, -0.62], [0.05, -0.74], [0.04, -0.95], [0.08, -1.1], [0.05, -1.24], [0.06, -1.38], [0, -1.52]]
  frame.push(P(lathe(baluster, mobile ? 8 : 12), 0xd9a441, MAT_GOLD))
  const tiers = [
    { y: -0.62, r: 0.30 },
    { y: -0.98, r: 0.46 },
    { y: -1.34, r: 0.62 },
  ]
  const perTier = mobile ? 4 : 8
  const cupProfile: (readonly [number, number])[] = [[0.006, 0], [0.032, 0.018], [0.045, 0.055], [0.038, 0.085]]
  const murano = [0xffb347, 0x2b5fd9, 0x2fae6e, 0xd93a4f, 0x8a4fd9, 0x35c4c9]
  let ci = 0
  for (const tier of tiers) {
    for (let k = 0; k < perTier; k++) {
      const th = (k / perTier) * Math.PI * 2 + tier.r
      const armPts = [
        new THREE.Vector3(0.05, tier.y + 0.12, 0),
        new THREE.Vector3(tier.r * 0.5, tier.y + 0.17, 0),
        new THREE.Vector3(tier.r * 0.85, tier.y + 0.03, 0),
        new THREE.Vector3(tier.r, tier.y - 0.02, 0),
      ]
      frame.push(P(tube(armPts, mobile ? 6 : 8, 3, 0.008), 0xd9a441, MAT_GOLD, trs(0, 0, 0, 0, th, 0)))
      const cx = tier.r * Math.cos(th)
      const cz = -tier.r * Math.sin(th)
      glass.push(P(lathe(cupProfile, mobile ? 4 : 5), murano[ci % murano.length], MAT_ENAMEL, trs(cx, tier.y - 0.02, cz)))
      glass.push(P(new THREE.IcosahedronGeometry(0.019, 0), 0xfff2d9, MAT_ENAMEL, trs(cx, tier.y - 0.16, cz, 0, th, 0, 0.9, 1.75, 0.9)))
      ci++
    }
  }
  return { frame, glass }
}

// ---------------------------------------------------------------------------
// 微缩里亚托拱桥
// ---------------------------------------------------------------------------

export function buildRialtoBridgeParts(span: number, width: number, mobile: boolean): SculptPart[] {
  const parts: SculptPart[] = []
  const h = span * 0.16
  const yTop = (x: number): number => h * (1 - Math.pow((2 * x) / span, 2)) + 0.05
  const yBot = (x: number): number => h * 0.82 * (1 - Math.pow((2 * x) / span, 2)) - 0.03
  const uSeg = mobile ? 10 : 16
  const stone = 0xf2ead8
  parts.push(P(paramGeo(uSeg, 1, (u, v, out) => {
    const x = (u - 0.5) * span
    out.set(x, yTop(x), (0.5 - v) * width)
  }), stone, MAT_MARBLE))
  parts.push(P(paramGeo(uSeg, 1, (u, v, out) => {
    const x = (u - 0.5) * span
    out.set(x, yBot(x), (v - 0.5) * width)
  }), stone, MAT_MARBLE))
  for (const side of [1, -1]) {
    parts.push(P(paramGeo(uSeg, 1, (u, v, out) => {
      const x = (side > 0 ? u - 0.5 : 0.5 - u) * span
      out.set(x, yBot(x) + (yTop(x) - yBot(x)) * v, side * width / 2)
    }), stone, MAT_MARBLE))
  }
  const perSide = mobile ? 6 : 10
  for (const side of [1, -1]) {
    const z = side * (width / 2 - 0.02)
    for (let k = 0; k < perSide; k++) {
      const x = ((k + 0.5) / perSide - 0.5) * span * 0.92
      parts.push(P(new THREE.CylinderGeometry(0.012, 0.016, 0.10, 4, 1, true), stone, MAT_MARBLE, trs(x, yTop(x) + 0.05, z)))
    }
    const rail: THREE.Vector3[] = []
    for (let k = 0; k <= 8; k++) {
      const x = (k / 8 - 0.5) * span * 0.96
      rail.push(new THREE.Vector3(x, yTop(x) + 0.11, z))
    }
    parts.push(P(tube(rail, mobile ? 8 : 12, 3, 0.010), stone, MAT_MARBLE))
  }
  parts.push(P(new THREE.CircleGeometry(0.05, mobile ? 6 : 10), 0xd9a441, MAT_GOLD, trs(0, yTop(0) - 0.06, width / 2 + 0.004)))
  if (!mobile) {
    parts.push(P(new THREE.TorusGeometry(0.055, 0.006, 3, 10), 0xd9a441, MAT_GOLD, trs(0, yTop(0) - 0.06, width / 2 + 0.004)))
    for (const sx of [-0.20, 0.20]) {
      const house = new THREE.Shape()
      house.moveTo(-0.06, 0)
      house.lineTo(0.06, 0)
      house.lineTo(0.06, 0.09)
      house.lineTo(0, 0.14)
      house.lineTo(-0.06, 0.09)
      house.closePath()
      const x = sx * span
      parts.push(P(new THREE.ExtrudeGeometry(house, { depth: width * 0.3, bevelEnabled: false, steps: 1 }),
        sx < 0 ? 0xe8c9a8 : 0xd98d6b, MAT_MARBLE, trs(x, yTop(x), -width * 0.15)))
    }
  }
  return parts
}

// ---------------------------------------------------------------------------
// 巴洛克涡卷柱（柱础 + 柱身 + 科林斯柱头）
// ---------------------------------------------------------------------------

export function buildGothicArchColumnParts(x: number, z: number, height: number, mobile: boolean): SculptPart[] {
  const parts: SculptPart[] = []
  const r = Math.max(0.05, height * 0.055)
  const stone = 0xf2ead8
  const baseH = height * 0.10
  const shaftTop = height * 0.80
  const capTop = height * 0.96
  const base: (readonly [number, number])[] = mobile
    ? [[0, 0], [r * 1.7, 0], [r * 1.5, baseH * 0.5], [r * 1.15, baseH], [0, baseH]]
    : [[0, 0], [r * 1.7, 0], [r * 1.7, baseH * 0.3], [r * 1.45, baseH * 0.55], [r * 1.15, baseH], [0, baseH]]
  parts.push(P(lathe(base, mobile ? 6 : 10), stone, MAT_MARBLE))
  if (mobile) {
    parts.push(P(new THREE.CylinderGeometry(r * 0.92, r, shaftTop - baseH, 6, 1, true), stone, MAT_MARBLE, trs(0, (baseH + shaftTop) / 2, 0)))
  } else {
    const shaft: (readonly [number, number])[] = [[r, baseH], [r * 1.04, (baseH + shaftTop) / 2], [r * 0.92, shaftTop], [r * 0.95, shaftTop]]
    parts.push(P(lathe(shaft, 8), stone, MAT_MARBLE))
  }
  const cap: (readonly [number, number])[] = mobile
    ? [[r * 0.95, shaftTop], [r * 1.3, shaftTop + (capTop - shaftTop) * 0.5], [r * 1.5, capTop], [0, capTop]]
    : [[r * 0.95, shaftTop], [r * 1.05, shaftTop + (capTop - shaftTop) * 0.25], [r * 1.3, shaftTop + (capTop - shaftTop) * 0.55], [r * 1.5, capTop * 0.99], [r * 1.45, capTop], [0, capTop]]
  parts.push(P(lathe(cap, mobile ? 6 : 10), stone, MAT_MARBLE))
  for (const side of [1, -1]) {
    parts.push(P(new THREE.TorusGeometry(r * 0.42, r * 0.12, 3, mobile ? 5 : 8), 0xd9a441, MAT_GOLD,
      trs(side * r * 1.15, shaftTop + (capTop - shaftTop) * 0.55, 0, 0, Math.PI / 2, 0)))
  }
  const ab = new THREE.BoxGeometry(r * 3.1, height - capTop, r * 3.1)
  parts.push(P(ab, stone, MAT_MARBLE, trs(0, (capTop + height) / 2, 0)))
  for (const p of parts) p.matrix = trs(x, 0, z).multiply(p.matrix ?? new THREE.Matrix4())
  return parts
}

// ---------------------------------------------------------------------------
// 穆拉诺星火玻璃熔炉
// ---------------------------------------------------------------------------

export function buildFurnaceParts(x: number, z: number, ry: number, mobile: boolean): { body: SculptPart[]; lava: SculptPart[]; blowpipe: SculptPart[] } {
  const body: SculptPart[] = []
  const lava: SculptPart[] = []
  const blowpipe: SculptPart[] = []
  const brick = 0x8e3326
  const stone = 0xefe4cc
  const baseH = 0.88
  // 0.88m 威尼斯白石砌筑高台底座 + 鎏金腰线，使炉膛火焰正居眼平黄金高程！
  body.push(P(new THREE.CylinderGeometry(0.68, 0.74, baseH, mobile ? 8 : 12), stone, MAT_MARBLE, trs(0, baseH / 2, 0)))
  body.push(P(new THREE.CylinderGeometry(0.72, 0.72, 0.07, mobile ? 8 : 12), 0xcfa14a, MAT_GOLD, trs(0, baseH + 0.02, 0)))
  // 红陶拱顶窑体（建在高台之上 y = 0.90..2.02）
  const dome: (readonly [number, number])[] = mobile
    ? [[0, 0], [0.64, 0], [0.62, 0.32], [0.50, 0.68], [0.28, 0.96], [0.12, 1.08], [0, 1.12]]
    : [[0, 0], [0.64, 0], [0.65, 0.14], [0.61, 0.42], [0.50, 0.70], [0.34, 0.90], [0.18, 1.02], [0.12, 1.08], [0, 1.12]]
  body.push(P(lathe(dome, mobile ? 8 : 14), brick, MAT_MARBLE, trs(0, baseH + 0.04, 0)))
  body.push(P(new THREE.TorusGeometry(0.58, 0.032, mobile ? 3 : 5, mobile ? 8 : 14), stone, MAT_MARBLE, trs(0, baseH + 0.46, 0, Math.PI / 2)))
  // 宽大霸气的鎏金大拱形炉口（+x 朝向，绝对不被黑片遮住炽热熔液！）
  const mouthY = baseH + 0.44
  body.push(P(new THREE.TorusGeometry(0.32, 0.036, mobile ? 4 : 6, mobile ? 8 : 14, Math.PI), 0xd9a441, MAT_GOLD, trs(0.58, mouthY, 0, 0, Math.PI / 2, 0)))
  for (const s of [-1, 1]) {
    body.push(P(new THREE.BoxGeometry(0.14, 0.34, 0.08), stone, MAT_MARBLE, trs(0.56, mouthY - 0.16, s * 0.32)))
  }
  body.push(P(new THREE.BoxGeometry(0.28, 0.07, 0.74), stone, MAT_MARBLE, trs(0.62, mouthY - 0.34, 0)))
  // 顶部雕花排烟囱
  body.push(P(new THREE.CylinderGeometry(0.11, 0.14, 0.48, mobile ? 6 : 8), stone, MAT_MARBLE, trs(-0.1, baseH + 1.24, 0)))
  // 熊熊炽热滚烫的熔融玻璃火海（直接凸出在炉口拱心，一眼可见烈焰翻涌！）
  lava.push(P(new THREE.SphereGeometry(0.29, mobile ? 8 : 12, mobile ? 6 : 10), 0xff8a3d, MAT_STARLIGHT, trs(0.54, mouthY + 0.02, 0, 0, 0, 0, 0.72, 0.96, 1.05)))
  // 斜伸出炉口的 24K 黄金吹管 + 前端可膨胀吹制玻璃液球占位
  const pA = new THREE.Vector3(1.52, mouthY + 0.24, 0.12)
  const pB = new THREE.Vector3(0.84, mouthY + 0.04, 0)
  const dir = pB.clone().sub(pA)
  const len = dir.length()
  const pipeM = new THREE.Matrix4().compose(
    pA.clone().add(pB).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
    new THREE.Vector3(1, len, 1),
  )
  blowpipe.push(P(new THREE.CylinderGeometry(0.018, 0.022, 1, mobile ? 6 : 8, 1, true), 0xe8b84b, MAT_GOLD, pipeM))
  blowpipe.push(P(new THREE.SphereGeometry(0.07, mobile ? 6 : 8, mobile ? 4 : 6), 0xffba3b, MAT_ENAMEL, trs(0.84, mouthY + 0.04, 0)))
  const root = trs(x, 0, z, 0, ry, 0)
  for (const list of [body, lava, blowpipe]) {
    for (const p of list) p.matrix = root.clone().multiply(p.matrix ?? new THREE.Matrix4())
  }
  return { body, lava, blowpipe }
}