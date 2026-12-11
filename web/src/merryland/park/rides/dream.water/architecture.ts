/**
 * DC #1「琉璃潮汐水宫 · 雕塑级静态精装包覆层」。
 * 全部世界坐标合进 1 个 Bucket / 1 个 Mesh（cutout 槽，DoubleSide），
 * 桌面 ≤ 4500 △、移动 ≤ 2200 △；曲面一律低分段自定义几何，靠剪影与 pat() 纹样出雕塑感。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { groundHeight } from '../../terrain.ts'
import type { ModCtx } from '../../mods/host.ts'
import { WATER_SITE, WATER_ANCHORS, WATER_PALETTE as P } from './palette.ts'
import { blueSlide } from './seat.ts'

export interface WaterArchitecture {
  readonly mesh: THREE.Mesh
  readonly triangles: number
  dispose(): void
}

const A = WATER_ANCHORS
const TAU = Math.PI * 2

/** 确定性伪随机（静态雕塑造型抖动，可复现，不走 全局随机数）。 */
const hash = (i: number) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

type V3 = readonly [number, number, number]

/** 非索引三角汤 → BufferGeometry（法线交给 Bucket.build 统一算）。 */
function soup(tris: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3))
  return g
}

function tri(out: number[], a: V3, b: V3, c: V3) {
  out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
}

function quad(out: number[], a: V3, b: V3, c: V3, d: V3) {
  tri(out, a, b, c)
  tri(out, a, c, d)
}

/** 参数曲面网格（nu × nv，单面；cutout 双面材质背面照样可见）。 */
function surface(nu: number, nv: number, fn: (u: number, v: number) => V3): THREE.BufferGeometry {
  const out: number[] = []
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const u0 = i / nu, u1 = (i + 1) / nu, v0 = j / nv, v1 = (j + 1) / nv
      quad(out, fn(u0, v0), fn(u1, v0), fn(u1, v1), fn(u0, v1))
    }
  }
  return soup(out)
}

/** 八角灯珠 / 风铃珠（8 △，比低分段球便宜且棱面利落）。 */
function octa(r: number): THREE.BufferGeometry {
  const out: number[] = []
  const t: V3 = [0, r, 0], b: V3 = [0, -r, 0]
  const ring: V3[] = [[r, 0, 0], [0, 0, r], [-r, 0, 0], [0, 0, -r]]
  for (let i = 0; i < 4; i++) {
    tri(out, t, ring[i]!, ring[(i + 1) % 4]!)
    tri(out, b, ring[(i + 1) % 4]!, ring[i]!)
  }
  return soup(out)
}

/** 五角海星：flat = 平躺扇面 10 △；否则带侧棱浮雕 30 △（底面贴台省略）。 */
function star(r: number, h: number, flat: boolean): THREE.BufferGeometry {
  const out: number[] = []
  const pts: V3[] = []
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU - Math.PI / 2
    const rr = i % 2 ? r * 0.45 : r
    pts.push([Math.cos(a) * rr, flat ? 0 : h, Math.sin(a) * rr])
  }
  const c: V3 = [0, flat ? 0 : h, 0]
  for (let i = 0; i < 10; i++) {
    tri(out, c, pts[i]!, pts[(i + 1) % 10]!)
    if (!flat) {
      const p0 = pts[i]!, p1 = pts[(i + 1) % 10]!
      quad(out, [p0[0], 0, p0[2]], [p1[0], 0, p1[2]], p1, p0)
    }
  }
  return soup(out)
}

/** 六棱斜切冰晶柱：侧棱 12 △ + 斜切顶盖 4 △（mobile 16 △）或尖顶 6 △（desktop 18 △）。 */
function crystal(r: number, h: number, seed: number, pointed: boolean): THREE.BufferGeometry {
  const out: number[] = []
  const lo: V3[] = [], hi: V3[] = []
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + hash(seed) * 0.6
    const rr = r * (0.85 + 0.3 * hash(seed + i * 7))
    lo.push([Math.cos(a) * rr, 0, Math.sin(a) * rr])
    hi.push([Math.cos(a) * rr * 0.8, h * (0.72 + 0.28 * hash(seed + i * 13)), Math.sin(a) * rr * 0.8])
  }
  for (let i = 0; i < 6; i++) quad(out, lo[i]!, lo[(i + 1) % 6]!, hi[(i + 1) % 6]!, hi[i]!)
  if (pointed) {
    const apex: V3 = [r * 0.2, h * 1.18, -r * 0.15]
    for (let i = 0; i < 6; i++) tri(out, hi[i]!, hi[(i + 1) % 6]!, apex)
  } else {
    for (let i = 1; i < 5; i++) tri(out, hi[0]!, hi[i]!, hi[i + 1]!)
  }
  return soup(out)
}

/** 悬挂扇贝檐裙：顶心一点向波浪弧边展开，n △。 */
function scallop(w: number, h: number, n: number): THREE.BufferGeometry {
  const out: number[] = []
  const top: V3 = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    const a0 = -1.35 + (i / n) * 2.7, a1 = -1.35 + ((i + 1) / n) * 2.7
    const r0 = 1 + 0.1 * Math.sin(a0 * 5), r1 = 1 + 0.1 * Math.sin(a1 * 5)
    tri(out, top,
      [Math.sin(a0) * w * r0, -Math.cos(a0) * h * r0, 0.03 * Math.sin(a0 * 3)],
      [Math.sin(a1) * w * r1, -Math.cos(a1) * h * r1, 0.03 * Math.sin(a1 * 3)])
  }
  return soup(out)
}

/** 热带芭蕉叶：沿 +Z 舒展下垂的弧线宽叶，2 × seg △。 */
function leaf(len: number, droop: number, w: number, seg: number): THREE.BufferGeometry {
  return surface(seg, 1, (u, v) => {
    const half = Math.sin(Math.PI * Math.min(1, u * 1.05)) ** 0.7 * w * 0.5
    return [(v - 0.5) * 2 * half, 0.45 * Math.sin(Math.PI * u * 0.75) - droop * u * u + 0.06 * Math.abs(v - 0.5) * 2, u * len]
  })
}

/** 波浪压顶石环：外壁 + 顶面环带，4 △ / 段，顶沿正弦起伏。 */
function wavyRing(r: number, w: number, y: number, h: number, amp: number, seg: number, waves: number): THREE.BufferGeometry {
  const out: number[] = []
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * TAU, a1 = ((i + 1) / seg) * TAU
    const t0 = y + h + amp * Math.sin(a0 * waves), t1 = y + h + amp * Math.sin(a1 * waves)
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1)
    const b0: V3 = [c0 * r, y, s0 * r], b1: V3 = [c1 * r, y, s1 * r]
    const t0p: V3 = [c0 * r, t0, s0 * r], t1p: V3 = [c1 * r, t1, s1 * r]
    const o0: V3 = [c0 * (r + w), t0, s0 * (r + w)], o1: V3 = [c1 * (r + w), t1, s1 * (r + w)]
    quad(out, b0, b1, t1p, t0p)
    quad(out, t0p, t1p, o1, o0)
  }
  return soup(out)
}

/** 跃水鎏金海豚：菱形截面弧身 + 吻尖 + 背鳍尾鳍；吻尖恰在局部 (0, 1.05, 0) 对齐喷泉起点。 */
function dolphin(rings: number): THREE.BufferGeometry {
  const out: number[] = []
  const spine: V3[] = rings >= 4
    ? [[0, 0.52, 0.46], [0, 0.72, 0.32], [0, 0.92, 0.16], [0, 1.02, 0.05]]
    : [[0, 0.55, 0.44], [0, 0.8, 0.26], [0, 0.98, 0.08]]
  const rad = rings >= 4 ? [0.08, 0.15, 0.13, 0.06] : [0.09, 0.15, 0.08]
  const ringPts = spine.map(([x, y, z], i) => {
    const r = rad[i]!
    return [[x - r, y, z], [x, y + r, z], [x + r, y, z], [x, y - r, z]] as V3[]
  })
  for (let i = 0; i + 1 < ringPts.length; i++) {
    for (let j = 0; j < 4; j++) quad(out, ringPts[i]![j]!, ringPts[i]![(j + 1) % 4]!, ringPts[i + 1]![(j + 1) % 4]!, ringPts[i + 1]![j]!)
  }
  const nose: V3 = [0, 1.05, 0]
  const last = ringPts[ringPts.length - 1]!
  for (let j = 0; j < 4; j++) tri(out, last[j]!, last[(j + 1) % 4]!, nose)
  const tail = spine[0]!
  tri(out, [tail[0], tail[1], tail[2]], [-0.2, tail[1] + 0.06, tail[2] + 0.16], [0, tail[1] + 0.02, tail[2] + 0.1])
  tri(out, [tail[0], tail[1], tail[2]], [0, tail[1] + 0.02, tail[2] + 0.1], [0.2, tail[1] + 0.06, tail[2] + 0.16])
  const mid = spine[1]!
  tri(out, [0, mid[1] + 0.1, mid[2] + 0.09], [0, mid[1] + 0.26, mid[2] + 0.02], [0, mid[1] + 0.08, mid[2] - 0.08])
  return soup(out)
}

/** 镂空半圆拱 ribbon：径向宽 band 的圆弧带，2 △ / 段（XY 平面，X = 横向）。 */
function archBand(r: number, band: number, cy: number, seg: number): THREE.BufferGeometry {
  const out: number[] = []
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI, a1 = ((i + 1) / seg) * Math.PI
    const ri = r - band / 2, ro = r + band / 2
    quad(out,
      [Math.cos(a0) * ri, cy + Math.sin(a0) * ri, 0],
      [Math.cos(a1) * ri, cy + Math.sin(a1) * ri, 0],
      [Math.cos(a1) * ro, cy + Math.sin(a1) * ro, 0],
      [Math.cos(a0) * ro, cy + Math.sin(a0) * ro, 0])
  }
  return soup(out)
}

export function createWaterArchitecture(ctx: ModCtx): WaterArchitecture {
  const mobile = ctx.tier === 'mobile'
  const sx = WATER_SITE.x, sz = WATER_SITE.z
  const sy = groundHeight(sx, sz)
  const bucket = new Bucket({ bulbSeg: [5, 3] })
  const k = new Kit(bucket)
  const root = k.at(sx, sy, sz)
  const onGround = (x: number, z: number, yaw = 0) => k.at(x, groundHeight(x, z), z, yaw)

  // ── 1. 双曲面波浪张拉遮阳帆篷（排队迷宫东侧，檐下净高 ≥ 2.87 m） ──────────
  {
    const aw = onGround(A.awning.x, A.awning.z, A.awning.yaw)
    for (const z of [-2.4, 2.4]) {
      aw.cyl(P.brassGold, 0.17, 0.14, 0.22, 6, 0, 0, z)
      const pts: V3[] = [[0, 0.2, z], [-0.5, 1.85, z], [-1.4, 2.8, z], [-2.3, 3.14, z]]
      for (let i = 0; i + 1 < pts.length; i++) {
        aw.beam(P.teakWood, new THREE.Vector3(...pts[i]!), new THREE.Vector3(...pts[i + 1]!), 0.11, 0.13)
      }
    }
    aw.beam(P.teakWood, new THREE.Vector3(-2.3, 3.14, -2.4), new THREE.Vector3(-2.3, 3.14, 2.4), 0.09)
    if (!mobile) aw.beam(P.teakWood, new THREE.Vector3(0, 2.98, -2.4), new THREE.Vector3(0, 2.98, 2.4), 0.09)
    const nu = mobile ? 3 : 5, nv = mobile ? 1 : 2
    for (let i = 0; i < 6; i++) {
      const zc = -2.08 + i * 0.833
      const tilt = i % 2 ? 0.1 : -0.1
      const ph = i * 1.3
      const g = surface(nu, nv, (u, v) => [
        0.05 - 2.4 * u,
        3.06 + 0.3 * Math.sin(Math.PI * u) + 0.08 * Math.sin(TAU * v + ph) + tilt * u,
        zc + (v - 0.5) * 0.8,
      ])
      aw.geo(i % 2 ? P.porcelainWhite : P.ceruleanBlue, g)
      const yEdge = 3.06 + 0.3 * Math.sin(Math.PI) + tilt
      const bx = -2.35, bz = zc
      if (mobile) aw.plane(P.brassGold, 0.02, 0.2, bx, yEdge - 0.12, bz)
      else aw.beam(P.brassGold, new THREE.Vector3(bx, yEdge, bz), new THREE.Vector3(bx, yEdge - 0.22, bz), 0.015)
      aw.geo(i % 2 ? P.lanternWarm : P.brassGold, octa(0.07), bx, yEdge - 0.28, bz)
    }
  }

  // ── 2. 海贝珍珠潮汐纪念亭（出口 photo 位，精巧紧凑高度，彻底让出后方主招牌视野） ─
  {
    const ph = onGround(A.photo.x, A.photo.z, -0.32)
    const seg = mobile ? 6 : 8
    ph.pat = 6
    ph.cyl(P.turquoiseTile, 1.38, 1.3, 0.16, seg, 0, 0, 0)
    ph.pat = 0
    ph.cyl(P.porcelainWhite, 1.16, 1.1, 0.14, seg, 0, 0.16, 0, 0, 0, 0, mobile)
    // 弧形海蓝釉面接待台
    for (const [x, ry] of [[-0.48, 0.35], [0, 0], [0.48, -0.35]] as const) {
      ph.box(P.ceruleanBlue, 0.56, 0.84, 0.14, x, 0.72, 0.56, ry)
    }
    if (!mobile) ph.box(P.porcelainWhite, 1.38, 0.06, 0.32, 0, 1.16, 0.56)
    // 4 根鎏金铜饰柚木柱（收至 1.65 m，不遮挡后方梦幻水世界主招牌）
    for (const x of [-0.86, 0.86]) {
      for (const z of [-0.64, 0.48]) {
        const c = ph.at(x, 0.3, z)
        c.cyl(P.teakWood, 0.065, 0.055, 1.65, mobile ? 5 : 6, 0, 0, 0, 0, 0, 0, true)
        if (!mobile) {
          c.cyl(P.brassGold, 0.085, 0.085, 0.05, 6, 0, 0.65, 0, 0, 0, 0, true)
          c.cyl(P.brassGold, 0.085, 0.085, 0.05, 6, 0, 1.25, 0, 0, 0, 0, true)
        }
        c.cone(P.brassGold, 0.1, 0.12, mobile ? 5 : 6, 0, 1.65, 0)
      }
    }
    // 放射扇贝穹顶：7 片波浪褶皱贝瓣成扇面展开（顶高 ≤ 2.65 m）
    const fan = ph.at(0, 2.02, -0.44, 0, -0.58)
    const petal = (len: number, wid: number, fold: number) =>
      surface(mobile ? 2 : 3, mobile ? 1 : 2, (u, v) => {
        const s = v * 2 - 1
        const half = wid * (0.3 + 0.7 * Math.sin(Math.PI * Math.min(1, u * 1.12)) ** 0.8) * 0.5
        return [s * half, u * len, 0.28 * u * u + fold * Math.sin(s * Math.PI * 2) * u]
      })
    for (let i = 0; i < 7; i++) {
      const ang = (-75 + i * 25) * (Math.PI / 180)
      const tip: V3 = [Math.sin(ang) * 0.96, Math.cos(ang) * 0.96, 0.28]
      fan.geo(i % 2 ? P.coralWarm : P.porcelainWhite, petal(0.96, 0.42, 0.06), 0, 0, 0, 0, 0, ang)
      if (!mobile) fan.beam(P.brassGold, new THREE.Vector3(0, 0, 0), new THREE.Vector3(...tip), 0.025)
    }
    // 居中复古双面画框
    if (mobile) {
      ph.box(P.brassGold, 0.94, 0.74, 0.05, 0, 1.5, -0.2)
      ph.plane(P.pearlCream, 0.8, 0.6, 0, 1.5, -0.17)
      ph.plane(P.pearlCream, 0.8, 0.6, 0, 1.5, -0.23, Math.PI)
    } else {
      for (const [w, h, x, y] of [[0.94, 0.07, 0, 1.83], [0.94, 0.07, 0, 1.17], [0.07, 0.6, -0.435, 1.5], [0.07, 0.6, 0.435, 1.5]] as const) {
        ph.box(P.brassGold, w, h, 0.06, x, y, -0.2)
      }
      ph.plane(P.pearlCream, 0.8, 0.58, 0, 1.5, -0.17)
      ph.plane(P.ceruleanBlue, 0.8, 0.14, 0, 1.28, -0.165)
      ph.plane(P.pearlCream, 0.8, 0.58, 0, 1.5, -0.23, Math.PI)
    }
    // 亭脚两簇暖粉珊瑚 + 大海螺
    for (const side of [-1, 1]) {
      const c = ph.at(side * 1.12, 0.18, 0.85, side * 0.5)
      const nb = mobile ? 2 : 3
      for (let i = 0; i < nb; i++) {
        const a = -0.5 + i * 0.5
        c.beam(i % 2 ? P.coralWarm : P.coralPeach,
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(Math.sin(a) * 0.3, 0.34 + 0.1 * hash(i + side * 9), Math.cos(a) * 0.22), 0.06)
      }
      if (!mobile) c.beam(P.coralWarm, new THREE.Vector3(0.1, 0.2, 0.05), new THREE.Vector3(0.26, 0.42, 0.1), 0.045)
      const sh = c.at(0.28, 0, -0.1, 0, 0.5)
      sh.cone(P.porcelainWhite, 0.17, 0.3, mobile ? 5 : 6)
      if (!mobile) sh.cone(P.coralPeach, 0.09, 0.16, 6, 0, 0.26, 0)
    }
  }

  // ── 3. 四组冰晶珊瑚礁叠瀑岩阵（外包覆原始低模圆球） ──────────────────────
  {
    const counts = mobile ? [4, 4, 4, 4] : [6, 5, 6, 5]
    const shades = [P.crystalPale, P.crystalMid, P.crystalDeep]
    A.iceRocks.forEach(([rx, rz, r], ri) => {
      const g = root.at(rx, 0, rz)
      const bseg = mobile ? 6 : 8
      g.pat = 6
      g.cyl(P.crystalPale, r + 0.55, r + 0.42, 0.24, bseg, 0, 0, 0)
      g.cyl(P.crystalMid, r + 0.3, r + 0.2, 0.2, bseg, 0, 0.24, 0, 0, 0, 0, mobile)
      g.pat = 0
      const n = counts[ri]!
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + hash(ri * 31 + i) * 0.9
        const rr = r + 0.18 + 0.38 * hash(ri * 17 + i * 3)
        const h = (1.1 + 1.5 * hash(ri * 7 + i * 11)) * (0.7 + r * 0.3)
        const lean = (8 + 18 * hash(ri * 5 + i * 19)) * (Math.PI / 180)
        const cr = 0.2 + 0.18 * hash(ri * 3 + i * 23)
        g.geo(shades[(ri + i) % 3]!, crystal(cr, h, ri * 40 + i, !mobile),
          Math.cos(a) * rr, 0.2, Math.sin(a) * rr, hash(i) * TAU, lean * Math.cos(a), lean * Math.sin(a))
      }
      const nb = mobile ? 2 : 5
      for (let i = 0; i < nb; i++) {
        const a = 2.2 + i * 0.55 + ri
        const bx = Math.cos(a) * (r + 0.5), bz = Math.sin(a) * (r + 0.5)
        const tipX = bx + Math.sin(a) * 0.22, tipZ = bz + Math.cos(a) * 0.22
        g.beam(i % 2 ? P.coralWarm : P.coralPeach,
          new THREE.Vector3(bx, 0.1, bz), new THREE.Vector3(tipX, 0.5 + 0.2 * hash(ri * 13 + i), tipZ), 0.06)
        if (!mobile && i % 2 === 0) {
          g.beam(P.coralWarm, new THREE.Vector3(tipX, 0.38, tipZ), new THREE.Vector3(tipX + 0.16, 0.62, tipZ + 0.1), 0.04)
        }
      }
    })
  }

  // ── 4. 奇幻热带树屋水寨精装 ──────────────────────────────────────────────
  {
    const tz = A.treeZ
    const trunkR = (y: number) => 1.7 - (0.5 / 14.5) * y
    // 螺旋盘绕深木藤蔓 + 发光灯珠串
    const nv = mobile ? 6 : 18
    const pts: THREE.Vector3[] = []
    for (let i = 0; i <= nv; i++) {
      const y = 0.5 + (11.7 * i) / nv
      const a = 0.8 + y * 1.05
      const rr = trunkR(y) + 0.16
      pts.push(new THREE.Vector3(Math.sin(a) * rr, y, tz + Math.cos(a) * rr))
    }
    for (let i = 0; i + 1 < pts.length; i++) root.beam(P.barkRich, pts[i]!, pts[i + 1]!, 0.13, 0.15)
    for (let i = 0; i < pts.length; i += 2) {
      const p = pts[i]!
      const a = 0.8 + p.y * 1.05
      root.geo(P.lanternWarm, octa(0.09), p.x + Math.sin(a) * 0.16, p.y + 0.05, p.z + Math.cos(a) * 0.16)
    }
    // 三层平台扇贝雕花檐裙（避开西 / 西北 / 北的滑梯与桥口）
    const skirtR = [3.48, 3.88, 4.28]
    A.decks.forEach(([y], di) => {
      const R = skirtR[di]!
      const per = mobile ? 1 : 2
      for (let e = 0; e < 8; e++) {
        const a = Math.PI / 4 + (e * Math.PI) / 4
        const deg = Math.round((a * 180) / Math.PI)
        if (deg === 180 || deg === 225 || deg === 270) continue
        for (let s = 0; s < per; s++) {
          const off = per === 1 ? 0 : (s - 0.5) * 0.32
          const aa = a + off
          const w = per === 1 ? 1.15 : 0.72
          root.geo((e + s) % 2 ? P.coralWarm : P.porcelainWhite, scallop(w, 0.52, mobile ? 4 : 6),
            Math.sin(aa) * R, y + 0.02, tz + Math.cos(aa) * R, aa)
        }
      }
    })
    // 顶层 / 中层探出的弧形芭蕉棕榈叶
    const leafAngles = mobile
      ? [[9, -30], [9, 30], [9, 90], [9, 140], [6, 0], [6, 70]]
      : [[9, -60], [9, -25], [9, 10], [9, 45], [9, 80], [9, 115], [9, 150], [6, -40], [6, 20], [6, 65], [6, 100], [6, 135]]
    leafAngles.forEach(([y, deg], i) => {
      const a = deg * (Math.PI / 180)
      const R = y === 9 ? 4.3 : 3.9
      const len = 2.2 + 1.0 * hash(i * 37)
      root.geo(i % 2 ? P.palmDeep : P.palmLight, leaf(len, 1.1 + 0.5 * hash(i * 11), 0.55, mobile ? 3 : 4),
        Math.sin(a) * R, y + 0.35, tz + Math.cos(a) * R, a, -0.12)
    })
    // 后楼梯外沿 4 根带灯笼挂钩的柚木花柱
    for (const x of [-9.3, -6.6, -3.9, -1.2]) {
      const p = onGround(sx + x, sz - 11.5)
      p.cyl(P.teakWood, 0.09, 0.07, 2.2, mobile ? 5 : 6, 0, 0, 0, 0, 0, 0, mobile)
      p.beam(P.teakWood, new THREE.Vector3(0, 2.2, 0), new THREE.Vector3(0, 2.2, 0.3), 0.05)
      p.geo(P.lanternWarm, octa(0.1), 0, 2.08, 0.3)
    }
  }

  // ── 5. 青瓷波浪池沿 + 鎏金海豚喷泉 + 南岸观浪长椅 ─────────────────────────
  {
    const pool = root.at(A.poolX, 0, A.poolZ)
    const rseg = mobile ? 12 : 24
    pool.pat = 5
    pool.geo(P.turquoiseTile, wavyRing(4.84, 0.3, 0.42, 0.1, 0.04, rseg, 9))
    pool.pat = 0
    pool.geo(P.porcelainWhite, wavyRing(4.86, 0.22, 0.52, 0.08, 0.05, rseg, 12))
    const N = mobile ? 6 : 8
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU + Math.PI / 8
      const px = Math.cos(a) * 4.55, pz = Math.sin(a) * 4.55
      const d = pool.at(px, 0, pz, Math.atan2(px, pz))
      d.cyl(P.brassGold, 0.15, 0.12, 0.5, mobile ? 5 : 6, 0, 0.08, 0, 0, 0, 0, true)
      d.geo(P.brassGold, dolphin(mobile ? 3 : 4))
    }
    // 西南 / 东南外沿：海贝双色观浪长椅 + 珊瑚贝壳景观灯柱
    for (const [bx, bz] of [[-4.5, 10.6], [3.5, 11.0]] as const) {
      const yaw = Math.atan2(A.poolX - bx, A.poolZ - bz)
      const b = onGround(sx + bx, sz + bz, yaw)
      b.pat = 3
      b.box(P.teakWood, 1.6, 0.08, 0.45, 0, 0.42, 0)
      b.pat = 0
      b.box(P.ceruleanBlue, 1.6, 0.4, 0.07, 0, 0.72, -0.22, 0, -0.16)
      if (mobile) b.box(P.teakWood, 1.4, 0.4, 0.32, 0, 0.2, 0)
      else for (const x of [-0.62, 0.62]) b.box(P.teakWood, 0.1, 0.4, 0.36, x, 0.2, 0)
      b.geo(P.porcelainWhite, scallop(0.22, 0.2, mobile ? 4 : 6), 0, 0.98, -0.26, Math.PI)
      const l = b.at(1.15, 0, 0.1)
      l.cyl(P.teakWood, 0.05, 0.04, 1.5, mobile ? 5 : 6, 0, 0, 0, 0, 0, 0, true)
      if (!mobile) l.cone(P.coralWarm, 0.14, 0.16, 6, 0, 1.62, 0)
      l.geo(P.lanternWarm, octa(0.11), 0, 1.52, 0)
    }
  }

  // ── 6. 北侧潮汐神坛 · 彩虹喷泉互动台 ─────────────────────────────────────
  {
    const pad = onGround(A.wetPad.x, A.wetPad.z)
    const dseg = mobile ? 6 : 12
    pad.cyl(P.ceruleanBlue, 1.5, 1.44, 0.06, dseg, 0, 0, 0)
    pad.pat = 5
    pad.cyl(P.turquoiseTile, 1.15, 1.1, 0.06, dseg, 0, 0.06, 0, 0, 0, 0, true)
    pad.pat = 0
    pad.cyl(P.porcelainWhite, 0.8, 0.76, 0.06, dseg, 0, 0.12, 0, 0, 0, 0, true)
    pad.geo(P.coralPeach, star(0.45, 0.1, false), 0, 0.18, 0)
    // 左右鎏金贝壳水炮：炮口朝踏板中心精确对齐 (x ± 1.15, y + 0.65)
    for (const side of [-1, 1] as const) {
      const c = pad.at(side * 1.15, 0, 0)
      c.cyl(P.brassGold, 0.2, 0.16, 0.4, 6, 0, 0.02, 0)
      c.beam(P.brassGold, new THREE.Vector3(0, 0.4, 0), new THREE.Vector3(-side * 0.16, 0.65, 0), 0.09)
      if (!mobile) c.beam(P.brassGold, new THREE.Vector3(0, 0.28, 0), new THREE.Vector3(-side * 0.1, 0.52, 0), 0.12)
      c.cyl(P.coralPeach, 0.09, 0.05, 0.18, 6, -side * 0.16, 0.65, 0, 0, 0, -side * Math.PI / 2, true)
    }
    // 后侧两根弧形海螺图腾石柱
    for (const side of [-1, 1] as const) {
      const t = pad.at(side * 0.85, 0, -0.95, 0, 0, side * -0.07)
      t.pat = 6
      t.cyl(P.crystalMid, 0.12, 0.1, 1.5, 6, 0, 0, 0, 0, 0, 0, true)
      t.pat = 0
      t.cone(P.porcelainWhite, 0.17, 0.32, 6, 0, 1.5, 0)
      if (!mobile) t.geo(P.pearlCream, octa(0.08), 0, 1.86, 0)
    }
    // 右侧水晶液位柱底座框（+1.85, -0.75，彻底让出踏板正面主视觉，中心留给 props-dynamic 动态水柱）
    const f = pad.at(1.85, 0, -0.75)
    const posts = mobile ? [[-0.3, 0], [0.3, 0]] : [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]]
    for (const [x, z] of posts) f.box(P.brassGold, 0.06, 0.52, 0.06, x, 0.26, z)
    f.cyl(P.brassGold, 0.34, 0.34, 0.06, 6, 0, 0.52, 0, 0, 0, 0, true)
    // 左侧坐骑炫耀展台圆座（-1.85, -0.55，与右侧液位柱左右对称）
    const dp = pad.at(-1.85, 0, -0.55)
    dp.cyl(P.turquoiseTile, 0.82, 0.74, 0.14, mobile ? 6 : 10, 0, 0, 0)
    dp.cyl(P.porcelainWhite, 0.66, 0.62, 0.1, mobile ? 6 : 10, 0, 0.14, 0, 0, 0, 0, true)
    dp.cyl(P.brassGold, 0.7, 0.7, 0.04, mobile ? 6 : 10, 0, 0.23, 0, 0, 0, 0, true)
  }

  // ── 7. 宝蓝滑道 5 座镂空星海贝壳彩虹门拱 ─────────────────────────────────
  {
    const pts = blueSlide(mobile)
    const n = pts.length - 2 // 末段接池点不算螺旋比例
    const R = 0.875, band = 0.12
    const h1 = 2.45 - R - band / 2 // 拱顶离槽底恰 2.45 m，槽内净空 ≥ 2.0 m
    for (const u of [0.14, 0.32, 0.5, 0.68, 0.85]) {
      const f = u * n
      const i = Math.min(Math.floor(f), n - 1)
      const t = f - i
      const p0 = pts[i]!, p1 = pts[i + 1]!
      const x = p0[0] + (p1[0] - p0[0]) * t
      const y = p0[1] + (p1[1] - p0[1]) * t + 0.08
      const z = p0[2] + (p1[2] - p0[2]) * t
      const yaw = Math.atan2(p1[0] - p0[0], p1[2] - p0[2])
      const g = root.at(x, y, z, yaw)
      for (const side of [-1, 1]) {
        g.box(P.porcelainWhite, 0.09, h1 + 0.45, 0.09, side * R, (h1 - 0.45) / 2, 0)
        if (!mobile) g.box(P.brassGold, 0.3, 0.07, 0.12, side * (R - 0.12), -0.04, 0)
      }
      g.geo(P.ceruleanBlue, archBand(R, band, h1, mobile ? 4 : 8))
      g.geo(P.brassGold, star(0.16, 0, true), 0, h1 + R + 0.14, 0, 0, Math.PI / 2)
    }
  }

  const geometry = bucket.build()
  if (!geometry) throw new Error('dream.water architecture: empty bucket')
  const mesh = new THREE.Mesh(geometry, ctx.toon.slot('cutout', geometry))
  mesh.name = 'dream.water-arch'
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  mesh.frustumCulled = false
  mesh.updateMatrix()
  const triangles = Math.round(geometry.attributes.position.count / 3)
  return {
    mesh,
    triangles,
    dispose() {
      geometry.dispose()
      mesh.removeFromParent()
    },
  }
}