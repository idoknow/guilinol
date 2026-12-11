/**
 * 熊猫城堡高精有机曲面雕塑工厂：双螺旋玉廊 + 鹊桥 + 室内神殿 + 门廊花环 + 广场三件套 + 皇室熊猫，
 * 全部合批为一份非索引 BufferGeometry（1 Draw Call）。关键顶点段（探头幼崽 / 亭盖 / 迎宾右臂）供 index.ts 动画。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { groundHeight } from '../../terrain.ts'
import { RADIUS, SEGMENTS, rampPoint } from './seat.ts'

export interface VertRange {
  readonly start: number
  readonly count: number
  readonly pivot: readonly [number, number, number]
}

export interface PandaSculptResult {
  readonly geo: THREE.BufferGeometry
  readonly triangles: number
  readonly knockerHead: VertRange
  readonly knockerLid: VertRange
  readonly princeArm: VertRange
  readonly princessArm: VertRange
  readonly lampAnchors: readonly (readonly [number, number, number])[]
}

export const PANDA_KNOCKER = { x: 8.8, z: -46.8 } as const
export const PANDA_STANDARD = { x: 16, z: -43.55 } as const
export const PANDA_PHOTO = { x: 14.45, z: -58.55, kind: 'photo', yaw: 0.8 } as const

const IVORY = 0xf6efe0
const IVORY_SHADE = 0xe8dcc4
const INK_FUR = 0x22232c
const BLUSH = 0xe4928e
const GOLD = 0xd6a547
const GOLD_HI = 0xf0cc78
const VELVET_RED = 0x9e2d26
const JADE_DEEP = 0x246b5c
const JADE_MID = 0x3d997e
const JADE_LIGHT = 0x89cbb0
const ROYAL_NAVY = 0x232d59
const WALNUT = 0x6f4733
const EYE_BROWN = 0x2a2018

const FLOOR = 0.45
const CENTER_Z = -0.12
const TREAD_HW = 0.38
const RAIL_R = RADIUS + 0.39
const GATE_HW = 1.0
const GATE_SPRING = 2.9
const GATE_Z = 2.48

function latheGeo(pts: readonly (readonly [number, number])[], seg: number, phi = Math.PI * 2): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg, 0, phi)
  g.computeVertexNormals()
  return g
}

function quadGeo(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): THREE.BufferGeometry {
  const faces: number[] = []
  for (const p of [a, b, c, a, c, d]) faces.push(p.x, p.y, p.z)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(faces, 3))
  g.computeVertexNormals()
  return g
}

function v(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z)
}

export function buildPandaSculpt(opts: {
  site: { x: number; z: number; rot: number; hd: number }
  baseY: number
  ry: number
  ky: number
  mobile: boolean
}): PandaSculptResult {
  const { site, baseY, ry, ky, mobile } = opts
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const castle = k.at(site.x, baseY, site.z, ry)
  castle.m.scale(new THREE.Vector3(1, ky, 1))
  const mark = () => bucket.parts.reduce((n, p) => n + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
  const range = (start: number, pivot: THREE.Vector3): VertRange => ({
    start, count: mark() - start, pivot: [pivot.x, pivot.y, pivot.z],
  })
  const worldOf = (x: number, y: number, z: number) => v(x, y, z).applyMatrix4(castle.m)

  const top = rampPoint(1, SEGMENTS)
  const lampAnchors: (readonly [number, number, number])[] = []

  // ── 双螺旋玉廊 ──
  const buildSpiralGallery = () => {
    for (const side of [-1, 1]) {
      const faces: number[] = []
      const rail: number[] = []
      const ribs: number[] = []
      const carpet: number[] = []
      const quad = (arr: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
        for (const p of [a, b, c, a, c, d]) arr.push(p.x, p.y, p.z)
      }
      const lift = (p: THREE.Vector3, h: number) => v(p.x, p.y + h, p.z)
      for (let i = 0; i < SEGMENTS; i++) {
        const a = rampPoint(side, i, RADIUS - TREAD_HW), b = rampPoint(side, i, RADIUS + TREAD_HW)
        const c = rampPoint(side, i + 1, RADIUS + TREAD_HW), d = rampPoint(side, i + 1, RADIUS - TREAD_HW)
        quad(faces, a, b, c, d)
        quad(faces, b, lift(b, -0.075), lift(c, -0.075), c)
        if (!mobile) {
          quad(faces, d, lift(d, -0.075), lift(a, -0.075), a)
          quad(faces, lift(d, -0.075), lift(c, -0.075), lift(b, -0.075), lift(a, -0.075))
        }
        const ca = rampPoint(side, i, RADIUS - 0.16), cb = rampPoint(side, i, RADIUS + 0.16)
        const cc = rampPoint(side, i + 1, RADIUS + 0.16), cd = rampPoint(side, i + 1, RADIUS - 0.16)
        const cl = mobile ? 0.012 : 0.006
        quad(carpet, lift(ca, cl), lift(cb, cl), lift(cc, cl), lift(cd, cl))
        // 外侧护栏：双层鎏金扶手，入口两段留口。
        if (i > 1) {
          const r0 = rampPoint(side, i, RAIL_R), r1 = rampPoint(side, i + 1, RAIL_R)
          quad(rail, lift(r1, 0.56), lift(r0, 0.56), lift(r0, 0.62), lift(r1, 0.62))
          if (!mobile) quad(rail, lift(r1, 0.28), lift(r0, 0.28), lift(r0, 0.32), lift(r1, 0.32))
        }
        // 外缘鎏金装饰裙边（只沿外缘 r = RADIUS + 0.38 向下 0.08，绝不侵入下层净空）。
        if (!mobile && i % 4 === 2) {
          const o0 = lift(rampPoint(side, i, RADIUS + 0.38), -0.02)
          const o1 = lift(rampPoint(side, i + 1, RADIUS + 0.38), -0.02)
          const n0 = lift(rampPoint(side, i, RADIUS + 0.39), -0.09)
          const n1 = lift(rampPoint(side, i + 1, RADIUS + 0.39), -0.09)
          quad(ribs, o0, o1, n1, n0)
        }
      }
      const emit = (color: number, arr: number[]) => {
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3))
        geo.computeVertexNormals()
        castle.geo(color, geo)
      }
      emit(IVORY_SHADE, faces)
      emit(VELVET_RED, carpet)
      emit(GOLD, rail)
      if (ribs.length) emit(GOLD, ribs)
      // 竹节鎏金栏杆柱 + 金莲宝珠。
      const step = mobile ? 5 : 3
      for (let i = step; i < SEGMENTS; i += step) {
        const b = rampPoint(side, i, RAIL_R)
        const post = castle.at(b.x, b.y, b.z)
        post.cyl(GOLD, 0.035, 0.035, 0.56, mobile ? 5 : 6, 0, 0, 0, 0, 0, 0, true)
        if (!mobile) post.cyl(GOLD_HI, 0.045, 0.045, 0.03, 6, 0, 0.28, 0, 0, 0, 0, true)
        post.ball(GOLD_HI, 0.05, 0, 0.60, 0, mobile ? 4 : 5, 2)
        if (!mobile) {
          const a = ((i + 1.5) / SEGMENTS) * Math.PI * 2
          const y = rampPoint(side, i + 1.5).y + 0.44
          const dm = castle.at(side * RAIL_R * Math.cos(a), y, CENTER_Z - side * RAIL_R * Math.sin(a), a + Math.PI / 2)
          dm.geo(GOLD_HI, quadGeo(v(-0.05, 0, 0), v(0, 0.07, 0), v(0.05, 0, 0), v(0, -0.07, 0)))
        }
      }
    }
  }

  // ── 顶层鎏金玉雕鹊桥 ──
  const buildBridge = () => {
    const b = castle.at(0, top.y, top.z)
    b.box(IVORY_SHADE, RADIUS * 2, 0.10, 0.80, 0, -0.05, 0)
    b.box(VELVET_RED, RADIUS * 2 - 0.12, 0.014, 0.36, 0, 0.004, 0)
    for (const s of [-1, 1]) {
      b.box(GOLD, 2.28, 0.06, 0.05, 0, 0.57, s * 0.40)
      if (!mobile) b.box(GOLD, 2.28, 0.04, 0.04, 0, 0.30, s * 0.40)
      for (const e of [-1, 1]) {
        const post = b.at(e * 1.14, 0, s * 0.40)
        post.cyl(GOLD, 0.04, 0.04, 0.60, mobile ? 5 : 6, 0, 0, 0, 0, 0, 0, true)
        post.ball(GOLD_HI, 0.055, 0, 0.62, 0, mobile ? 4 : 5, 2)
      }
    }
    if (!mobile) {
      const faces: number[] = []
      for (let i = 0; i < 6; i++) {
        const x0 = -1.2 + i * 0.4, x1 = x0 + 0.4
        const y0 = 3.28 + 0.10 * (x0 / 1.2) ** 2 - top.y
        const y1 = 3.28 + 0.10 * (x1 / 1.2) ** 2 - top.y
        for (const p of [v(x0, -0.10, 0), v(x1, -0.10, 0), v(x1, y1, 0), v(x0, -0.10, 0), v(x1, y1, 0), v(x0, y0, 0)]) faces.push(p.x, p.y, p.z)
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(faces, 3))
      g.computeVertexNormals()
      b.geo(GOLD_HI, g)
    }
  }

  // ── 室内神殿 ──
  const buildInteriorSanctum = () => {
    // 八角汉白玉莲池底座（包覆旧石墩，外径 ≤ 0.44）。
    const lotus = castle.at(0, FLOOR, -0.90)
    const tiers: readonly (readonly [number, number, number])[] = mobile
      ? [[0.43, 0.40, 0], [0.33, 0.40, 0.40]]
      : [[0.43, 0.28, 0], [0.36, 0.26, 0.28], [0.29, 0.26, 0.54]]
    const seg = mobile ? 6 : 8
    for (const [r, h, y] of tiers) {
      lotus.cyl(IVORY, r, r * 0.94, h, seg, 0, y, 0, 0, 0, 0, true)
      lotus.geo(IVORY_SHADE, new THREE.CircleGeometry(r * 0.94, seg).rotateX(-Math.PI / 2), 0, y + h, 0)
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const px = Math.sin(a) * 0.38, pz = Math.cos(a) * 0.38
      if (mobile) {
        const petal = lotus.at(px, 0.34, pz, a)
        petal.geo(IVORY_SHADE, quadGeo(v(-0.06, 0, 0), v(0, 0.10, 0.05), v(0.06, 0, 0), v(0, -0.04, 0.02)))
      } else {
        lotus.ball(IVORY_SHADE, 0.09, px, 0.34, pz, 4, 2, 0.55, 1.3, 0.7)
      }
    }
    lotus.cyl(GOLD, 0.31, 0.31, 0.05, seg, 0, 0.75, 0, 0, 0, 0, true)

    // 三联巴洛克竹韵魔镜金框（z = -3.02 .. -2.86）。
    for (const x of [-0.95, 0, 0.95]) {
      const f = castle.at(x, 0, -2.96)
      f.geo(GOLD, new THREE.TorusGeometry(0.46, 0.045, 3, mobile ? 4 : 5, Math.PI), 0, 2.80, 0)
      for (const e of [-1, 1]) f.cyl(JADE_DEEP, 0.045, 0.045, 1.95, mobile ? 4 : 5, e * 0.46, 0.85, 0, 0, 0, 0, true)
      if (!mobile) f.box(GOLD, 1.0, 0.08, 0.10, 0, 0.82, 0.02)
      f.cone(GOLD_HI, 0.07, 0.16, 4, 0, 3.26, 0)
      if (!mobile) f.ball(GOLD_HI, 0.05, 0, 3.44, 0, 4, 2)
    }
    castle.box(WALNUT, 2.9, 0.07, 0.14, 0, 0.72, -2.93)
    if (!mobile) for (const e of [-1, 1]) castle.box(WALNUT, 0.08, 0.27, 0.10, e * 1.3, 0.585, -2.93)
    const candles = mobile ? [-0.75, 0.75] : [-1.25, -0.75, -0.25, 0.25, 0.75, 1.25]
    for (const x of candles) {
      castle.cyl(GOLD, 0.02, 0.02, 0.16, 4, x, 0.755, -2.93, 0, 0, 0, true)
      if (mobile) castle.geo(GOLD_HI, quadGeo(v(x - 0.02, 0.92, -2.93), v(x, 0.99, -2.93), v(x + 0.02, 0.92, -2.93), v(x, 0.90, -2.93)))
      else castle.cone(GOLD_HI, 0.025, 0.07, 4, x, 0.915, -2.93)
    }
    if (!mobile) for (const e of [-1, 1]) for (const x of [1.62, 1.82]) {
      castle.cyl(JADE_MID, 0.035, 0.035, 2.2, 5, e * x, 0.5, -2.96, 0, 0, 0, true)
    }

    // 东西翡翠竹影画屏（|x| 2.82 → 2.66）。
    const stalks = mobile ? [-1.2, 0.4] : [-1.9, -0.5, 0.9]
    for (const e of [-1, 1]) for (const z of stalks) {
      const st = castle.at(e * 2.77, FLOOR, z)
      st.cyl(JADE_DEEP, 0.05, 0.045, 3.6, mobile ? 4 : 5, 0, 0, 0, 0, 0, 0, true)
      st.cyl(JADE_MID, 0.06, 0.06, 0.04, mobile ? 4 : 5, 0, 1.6, 0, 0, 0, 0, true)
      if (!mobile) st.cyl(JADE_MID, 0.06, 0.06, 0.04, 5, 0, 2.7, 0, 0, 0, 0, true)
      const leaves = mobile ? [2.4] : [2.2, 3.3]
      for (const y of leaves) {
        const n = mobile ? 2 : 3
        for (let j = 0; j < n; j++) {
          const dz = (j - (n - 1) / 2) * 0.26
          const tip = v(e * 2.64, FLOOR + y + 0.16 + j * 0.05, z + dz)
          const base = v(e * 2.77, FLOOR + y, z)
          const mid = v(e * 2.71, FLOOR + y + 0.08, z + dz * 0.5)
          const g = quadGeo(base, mid, tip, v(e * 2.73, FLOOR + y + 0.02, z + dz * 0.35))
          castle.geo(j % 2 ? JADE_LIGHT : JADE_MID, g)
        }
      }
    }

    // 悬浮六角宫灯外框（灯芯留给 shaders.ts）。
    const lz = mobile ? [-1.8, -0.2, 1.4] : [-2.3, -1.35, -0.4, 0.55, 1.5, 2.3]
    for (const e of [-1, 1]) lz.forEach((z, i) => {
      const y = i % 2 ? 4.05 : 3.35
      lampAnchors.push([e * 2.55, y, z])
      const la = castle.at(e * 2.55, y, z)
      la.cyl(GOLD, 0.15, 0.15, 0.30, 6, 0, -0.15, 0, 0, 0, 0, true)
      la.cone(GOLD_HI, 0.19, 0.12, 6, 0, 0.15, 0)
      const rod = quadGeo(v(e * 2.55, y + 0.27, z), v(e * 2.82, y + 0.33, z), v(e * 2.82, y + 0.30, z), v(e * 2.55, y + 0.24, z))
      castle.geo(GOLD, rod)
    })
  }

  // ── 正门星辰花环拱饰（立体加厚，绝不遮挡 y=5.3 原招牌） ──
  const buildGateArch = () => {
    const g = castle.at(0, GATE_SPRING, GATE_Z + 0.05)
    g.geo(JADE_MID, new THREE.TorusGeometry(GATE_HW + 0.20, 0.095, 4, mobile ? 6 : 10, Math.PI))
    g.geo(GOLD, new THREE.TorusGeometry(GATE_HW + 0.12, 0.045, 3, mobile ? 6 : 8, Math.PI), 0, 0, 0.04)
    const leaves = mobile ? 5 : 9
    for (let i = 0; i < leaves; i++) {
      const a = Math.PI * (0.12 + (0.76 * i) / Math.max(1, leaves - 1))
      const px = Math.cos(a) * 1.24, py = Math.sin(a) * 1.24
      g.geo(i % 2 === 0 ? GOLD_HI : JADE_LIGHT, quadGeo(v(px - 0.08, py, 0.05), v(px, py + 0.12, 0.08), v(px + 0.08, py, 0.05), v(px, py - 0.12, 0.08)))
    }
    const badge = g.at(0, 1.34, 0.06)
    badge.cyl(GOLD, 0.24, 0.24, 0.06, mobile ? 6 : 8, 0, 0, -0.04, 0, Math.PI / 2)
    badge.ball(IVORY, 0.18, 0, 0, 0.04, mobile ? 6 : 8, 4, 0.9, 0.95, 0.6)
    for (const e of [-1, 1]) badge.ball(INK_FUR, 0.065, e * 0.14, 0.13, 0.04, 5, 3)
    badge.cone(GOLD_HI, 0.08, 0.16, 4, 0, 0.16, 0.04)
  }

  // ── 皇室熊猫（1.42× 饱满超 Q 萌大偶，100% 严密包覆旧卫兵与穿模黄绶带，底座扎根实地） ──
  const buildRoyalPanda = (role: 'prince' | 'princess', ex: number): VertRange => {
    const p = castle.at(ex * 1.40, 0.52, 3.28, -ex * 0.32)
    // 双阶八角汉白玉镶金礼仪基座（r = 0.50 m 扎根到底，绝不悬空）
    p.cyl(IVORY_SHADE, 0.48, 0.52, 0.26, mobile ? 6 : 8, 0, -0.52, 0, 0, 0, 0, true)
    p.cyl(IVORY, 0.44, 0.46, 0.26, mobile ? 6 : 8, 0, -0.26, 0, 0, 0, 0, true)
    p.cyl(GOLD, 0.455, 0.455, 0.04, mobile ? 6 : 8, 0, -0.02, 0, 0, 0, 0, true)
    p.geo(IVORY, new THREE.CircleGeometry(0.45, mobile ? 6 : 8).rotateX(-Math.PI / 2), 0, 0.002, 0)
    // 圆滚滚小黑熊掌
    for (const e of [-1, 1]) p.ball(INK_FUR, 0.15, e * 0.19, 0.12, 0.06, mobile ? 5 : 6, 3, 1.15, 0.85, 1.2)
    // 胖嘟嘟饱满梨形绒感身躯（最大半径 0.48 m，100% 吞没旧卫兵 0.30 m 躯干与斜黄绶带！）
    const bodyPts: readonly (readonly [number, number])[] = mobile
      ? [[0.03, 0.06], [0.48, 0.32], [0.40, 0.66], [0.24, 0.94], [0.03, 1.00]]
      : [[0.03, 0.06], [0.46, 0.20], [0.49, 0.46], [0.42, 0.72], [0.25, 0.94], [0.03, 1.00]]
    p.geo(IVORY, latheGeo(bodyPts, mobile ? 8 : 12))
    p.geo(INK_FUR, latheGeo([[0.46, 0.56], [0.40, 0.76]], mobile ? 8 : 12), 0, 0, 0, 0, 0.14)
    // 超萌大圆头（r = 0.36 m，丝滑高细分曲面 + 两颊圆润感）
    p.ball(IVORY, 0.36, 0, 1.24, 0.04, mobile ? 8 : 12, mobile ? 5 : 8, 1.06, 0.96, 0.98)
    for (const e of [-1, 1]) {
      p.ball(INK_FUR, 0.12, e * 0.27, 1.52, 0.0, mobile ? 5 : 7, mobile ? 3 : 4, 0.9, 1.0, 0.6)
      p.ball(INK_FUR, 0.095, e * 0.145, 1.27, 0.31, mobile ? 5 : 7, 4, 1.25, 0.88, 0.38)
      p.ball(EYE_BROWN, 0.046, e * 0.14, 1.27, 0.345, 5, 3)
    }
    p.ball(IVORY_SHADE, 0.12, 0, 1.15, 0.33, mobile ? 5 : 7, 4, 1.1, 0.78, 0.65)
    p.ball(INK_FUR, 0.046, 0, 1.18, 0.395, 5, 3, 1.15, 0.85, 0.55)
    if (!mobile) {
      for (const e of [-1, 1]) {
        p.geo(IVORY, quadGeo(v(e * 0.13 - 0.016, 1.30, 0.365), v(e * 0.13 + 0.016, 1.30, 0.365), v(e * 0.13 + 0.016, 1.32, 0.365), v(e * 0.13 - 0.016, 1.32, 0.365)))
        p.geo(BLUSH, quadGeo(v(e * 0.22 - 0.038, 1.15, 0.315), v(e * 0.22 + 0.038, 1.15, 0.315), v(e * 0.22 + 0.038, 1.19, 0.315), v(e * 0.22 - 0.038, 1.19, 0.315)))
      }
    }
    // 左臂（持权杖/星灯）+ 右臂迎宾挥手（记录顶点段）。
    p.ball(INK_FUR, 0.125, 0.42, 0.74, 0.14, mobile ? 5 : 6, 3, 1.35, 0.95, 1.0)
    p.ball(INK_FUR, 0.085, 0.48, 0.54, 0.20, 5, 3)
    const armStart = mark()
    p.ball(INK_FUR, 0.115, -0.44, 1.08, 0.08, mobile ? 5 : 6, mobile ? 3 : 4, 1.45, 0.95, 1.0)
    p.ball(INK_FUR, 0.09, -0.54, 1.32, 0.11, 5, 3)
    const yaw = -ex * 0.32
    const arm = range(armStart, worldOf(
      ex * 1.40 + Math.cos(yaw) * -0.38 + Math.sin(yaw) * 0.06,
      0.52 + 0.96,
      3.28 - Math.sin(yaw) * -0.38 + Math.cos(yaw) * 0.06,
    ))
    if (role === 'prince') {
      // 皇室绯红丝绒斗篷 + 鎏金领边 + 五尖金皇冠 + 翡翠竹杖
      const cape = latheGeo([[0.50, 0.12], [0.54, 0.50], [0.36, 0.88]], mobile ? 7 : 10, Math.PI * 1.15)
      cape.rotateY(Math.PI * 0.42)
      p.geo(VELVET_RED, cape)
      const crown = p.at(0.06, 1.56, 0.02, 0, 0, 0.22)
      crown.cyl(GOLD, 0.15, 0.15, 0.09, mobile ? 5 : 6, 0, 0, 0, 0, 0, 0, true)
      const spikes = mobile ? 3 : 5
      for (let i = 0; i < spikes; i++) {
        const a = (i / spikes) * Math.PI * 2
        crown.cone(GOLD_HI, 0.04, i === 0 ? 0.18 : 0.13, 4, Math.sin(a) * 0.13, 0.09, Math.cos(a) * 0.13)
      }
      const sc = p.at(0.48, 0.48, 0.20)
      sc.cyl(GOLD, 0.028, 0.026, 0.78, 5, 0, 0, 0, 0, 0, 0, true)
      sc.ball(JADE_MID, 0.075, 0, 0.82, 0, 5, 3)
      for (const e of [-1, 1]) p.cone(JADE_DEEP, 0.065, 0.08, 4, e * 0.06, 0.92, 0.39, 0, 0, e * Math.PI / 2)
    } else {
      // 法式奶油滚金边礼裙 + 山茶花发冠 + 鎏金星灯提篮
      const dress = latheGeo([[0.54, 0.02], [0.58, 0.16], [0.46, 0.48], [0.30, 0.76]], mobile ? 7 : 10)
      p.geo(IVORY_SHADE, dress)
      p.geo(GOLD, latheGeo([[0.575, 0.07], [0.585, 0.14]], mobile ? 7 : 10))
      for (let i = 0; i < 3; i++) {
        const a = -0.5 + i * 0.5
        p.ball(i === 1 ? BLUSH : VELVET_RED, 0.07, Math.sin(a) * 0.20, 1.56, Math.cos(a) * 0.12, 5, 3)
      }
      p.geo(JADE_MID, quadGeo(v(-0.07, 1.58, 0.14), v(0, 1.68, 0.16), v(0.07, 1.58, 0.14), v(0, 1.54, 0.14)))
      const basket = p.at(0.48, 0.52, 0.22)
      basket.cyl(GOLD, 0.09, 0.065, 0.13, 5, 0, 0, 0, 0, 0, 0, true)
      basket.ball(GOLD_HI, 0.065, 0, 0.14, 0, 5, 3)
    }
    return arm
  }

  // ── 广场三件套 ──
  const knockerKit = k.at(PANDA_KNOCKER.x, groundHeight(PANDA_KNOCKER.x, PANDA_KNOCKER.z), PANDA_KNOCKER.z, -1.3)
  const buildKnocker = (): { lid: VertRange; head: VertRange } => {
    const seg = mobile ? 6 : 8
    knockerKit.cyl(IVORY_SHADE, 0.50, 0.54, 0.26, seg, 0, 0, 0, 0, 0, 0, true)
    knockerKit.geo(IVORY, new THREE.CircleGeometry(0.50, seg).rotateX(-Math.PI / 2), 0, 0.26, 0)
    knockerKit.cyl(0x2d7a4c, 0.39, 0.38, 1.02, seg, 0, 0.26, 0, 0, 0, 0, true)
    knockerKit.cyl(0x52ad72, 0.41, 0.41, 0.05, seg, 0, 0.64, 0, 0, 0, 0, true)
    if (!mobile) knockerKit.cyl(0x52ad72, 0.41, 0.41, 0.05, seg, 0, 0.96, 0, 0, 0, 0, true)
    for (const y of [0.36, 1.14]) knockerKit.cyl(GOLD, 0.42, 0.42, 0.065, seg, 0, y, 0, 0, 0, 0, true)
    // 四片舒展翡翠玉竹叶浮雕（一眼识别「玉竹亭」实体造型）
    for (let li = 0; li < 4; li++) {
      const la = (li / 4) * Math.PI * 2 + 0.4
      const lx = Math.cos(la) * 0.40, lz = Math.sin(la) * 0.40
      const lf = knockerKit.at(lx, 0.88 + (li % 2) * 0.14, lz, -la)
      lf.geo(0x4ea86d, quadGeo(v(0, 0, 0), v(0.14, 0.10, 0.04), v(0.26, 0.04, 0), v(0.12, -0.05, -0.04)))
    }
    knockerKit.geo(GOLD, new THREE.TorusGeometry(0.14, 0.035, 3, mobile ? 5 : 6), 0, 0.84, 0.40)
    for (const e of [-1, 1]) knockerKit.ball(GOLD, 0.065, e * 0.11, 0.94, 0.39, mobile ? 4 : 5, 2)
    const lidStart = mark()
    const lid = knockerKit.at(0, 1.28, 0)
    lid.cyl(GOLD, 0.43, 0.43, 0.055, seg, 0, 0, 0, 0, 0, 0, true)
    lid.cone(JADE_MID, 0.43, 0.18, seg, 0, 0.055, 0)
    lid.ball(GOLD_HI, 0.07, 0, 0.26, 0, 4, 2)
    const lidRange = range(lidStart, v(PANDA_KNOCKER.x, groundHeight(PANDA_KNOCKER.x, PANDA_KNOCKER.z) + 1.28, PANDA_KNOCKER.z))
    // 探头皇冠幼崽（放大 1.22× 饱满 Q 萌，完整露脸；位于整个 Bucket 最末尾）
    const headStart = mark()
    const cub = knockerKit.at(0, 0.78, 0, 0, 0, 0.10)
    cub.ball(IVORY, 0.25, 0, 0.12, 0, mobile ? 7 : 10, mobile ? 4 : 6, 1.02, 1.0, 0.96)
    for (const e of [-1, 1]) {
      cub.ball(INK_FUR, 0.088, e * 0.19, 0.32, 0, mobile ? 5 : 6, 3, 0.85, 1, 0.6)
      cub.ball(INK_FUR, 0.068, e * 0.105, 0.14, 0.215, 5, 3, 1.3, 0.85, 0.38)
      cub.ball(EYE_BROWN, 0.032, e * 0.10, 0.14, 0.24, 4, 3)
    }
    cub.ball(IVORY_SHADE, 0.075, 0, 0.06, 0.23, 5, 3, 0.9, 0.95, 0.65)
    cub.ball(INK_FUR, 0.032, 0, 0.09, 0.275, 4, 3, 0.9, 1.1, 0.55)
    for (const e of [-1, 1]) cub.ball(INK_FUR, 0.065, e * 0.13, -0.07, 0.20, 4, 2)
    const cc = cub.at(0.03, 0.34, 0, 0, 0, 0.26)
    cc.cyl(GOLD, 0.095, 0.095, 0.06, 5, 0, 0, 0, 0, 0, 0, true)
    cc.cone(GOLD_HI, 0.038, 0.12, 4, 0, 0.06, 0)
    const headRange = range(headStart, v(PANDA_KNOCKER.x, groundHeight(PANDA_KNOCKER.x, PANDA_KNOCKER.z) + 0.78, PANDA_KNOCKER.z))
    return { lid: lidRange, head: headRange }
  }

  const buildPhoto = () => {
    const ph = k.at(PANDA_PHOTO.x, groundHeight(PANDA_PHOTO.x, PANDA_PHOTO.z), PANDA_PHOTO.z, PANDA_PHOTO.yaw)
    ph.box(IVORY_SHADE, 1.1, 0.14, 0.5, 0, 0.07, 0)
    for (const e of [-1, 1]) ph.cyl(GOLD, 0.05, 0.05, 1.5, mobile ? 4 : 5, e * 0.48, 0.14, 0, 0, 0, 0, true)
    ph.geo(GOLD, new THREE.TorusGeometry(0.48, 0.05, 3, mobile ? 4 : 5, Math.PI), 0, 1.64, 0)
    ph.cone(GOLD_HI, 0.08, 0.16, 4, 0, 2.12, 0)
    ph.ball(GOLD_HI, 0.05, 0, 2.30, 0, 4, 2)
    ph.box(GOLD, 0.64, 0.44, 0.06, 0, 1.20, 0.06, 0, -0.12)
    ph.box(ROYAL_NAVY, 0.52, 0.32, 0.03, 0, 1.20, 0.10, 0, -0.12)
    for (const e of [-1, 1]) {
      const lp = ph.at(e * 0.72, 0, 0.1)
      lp.cyl(JADE_DEEP, 0.035, 0.035, 0.8, 4, 0, 0, 0, 0, 0, 0, true)
      lp.ball(GOLD_HI, 0.06, 0, 0.84, 0, 4, 2)
    }
  }

  const buildStandard = () => {
    const st = k.at(PANDA_STANDARD.x, groundHeight(PANDA_STANDARD.x, PANDA_STANDARD.z), PANDA_STANDARD.z)
    st.cyl(IVORY_SHADE, 0.24, 0.28, 0.16, mobile ? 6 : 8, 0, 0, 0, 0, 0, 0, true)
    st.cyl(GOLD, 0.045, 0.04, 2.1, mobile ? 5 : 6, 0, 0.16, 0, 0, 0, 0, true)
    st.cyl(GOLD_HI, 0.055, 0.055, 0.04, mobile ? 5 : 6, 0, 1.1, 0, 0, 0, 0, true)
    st.cone(GOLD_HI, 0.06, 0.20, mobile ? 5 : 6, 0, 2.26, 0)
    const faces: number[] = []
    const cols = mobile ? 4 : 6
    for (let i = 0; i < cols; i++) {
      const x0 = 0.05 + (i / cols) * 0.62, x1 = 0.05 + ((i + 1) / cols) * 0.62
      const w0 = Math.sin(i * 1.1) * 0.05, w1 = Math.sin((i + 1) * 1.1) * 0.05
      const yTop = 2.05, yBot0 = 1.45 + 0.14 * Math.abs(x0 - 0.36), yBot1 = 1.45 + 0.14 * Math.abs(x1 - 0.36)
      for (const p of [v(x0, yTop, w0), v(x1, yTop, w1), v(x1, yBot1, w1), v(x0, yTop, w0), v(x1, yBot1, w1), v(x0, yBot0, w0)]) faces.push(p.x, p.y, p.z)
    }
    const fg = new THREE.BufferGeometry()
    fg.setAttribute('position', new THREE.Float32BufferAttribute(faces, 3))
    fg.computeVertexNormals()
    st.geo(VELVET_RED, fg)
    st.geo(GOLD_HI, quadGeo(v(0.24, 1.86, 0.06), v(0.36, 1.92, 0.06), v(0.48, 1.86, 0.06), v(0.36, 1.74, 0.06)))
  }

  buildSpiralGallery()
  buildBridge()
  buildInteriorSanctum()
  buildGateArch()
  const princeArm = buildRoyalPanda('prince', -1)
  const princessArm = buildRoyalPanda('princess', 1)
  buildPhoto()
  buildStandard()
  const { lid, head } = buildKnocker()

  const geo = bucket.build()!
  return {
    geo,
    triangles: geo.attributes.position.count / 3,
    knockerHead: head,
    knockerLid: lid,
    princeArm,
    princessArm,
    lampAnchors,
  }
}