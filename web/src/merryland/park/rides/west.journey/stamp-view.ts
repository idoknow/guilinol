/**
 * 梦幻旅程 V2 打卡的场景件（three）：沿途 5 盏岩墙顶小马灯 + 本车厢前沿一块打卡小牌（4 座 × 5 站灯格 + 两位打卡数）。
 *
 * 一个网格（ctx.toon 自发光变体：自发光 = 顶点色，暗馆里也看得清；不开 clear——小牌离眼 0.5–1.3 m，开了会被近镜头让镜挖掉）。
 * 马灯顶点建在占地局部、首次用时乘一次 site；小牌顶点建在车厢局部、每帧乘 site × carLocal（只上传小牌那一段）。
 * 不坐本项目时整网格隐藏（0 DC / 0△）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { STOPS } from './stamp.ts'

const C = (hex: number) => new THREE.Color(hex)
export const PAL = {
  iron: 0x2b2d30,
  wood: 0x3a2214,
  frame: 0xb8862c,
  lampOff: C(0x2b1a10),
  lampPre: C(0xd88a22),
  lampOpen: C(0xffd36a),
  lampHit: C(0xfff4dc),
  lampDone: C(0xf0c030),
  lampMiss: C(0x5a1a12),
  cellEmpty: C(0x140f0b),
  cellWait: C(0x3a2a1a),
  cellOpen: C(0x8a5a1c),
  cellHit: C(0xffc24a),
  cellMine: C(0xfff0c8),
  cellMiss: C(0x4a1610),
  markMe: C(0xffd36a),
  markSeat: C(0x3a2a1a),
  segOff: C(0x2e1410),
  segOn: C(0xffc24a),
} as const

/** 七段：a 顶 b 右上 c 右下 d 底 e 左下 f 左上 g 中（位 0…6）。 */
const SEG = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f]

export interface StampView {
  readonly mesh: THREE.Mesh | null
  readonly tri: number
  readonly stops: number
  readonly seats: number
  setLamp(i: number, c: THREE.Color): void
  /** 小牌第 seat 行、第 col 列（列 = 本车厢经过先后）。 */
  setCell(seat: number, col: number, c: THREE.Color): void
  setMark(seat: number, c: THREE.Color): void
  /** 两位打卡数（null = 全灭）。 */
  setCount(n: number | null): void
  /** site = 占地 → 园区；car = 本车厢局部 → 占地（carLocal）。 */
  place(site: THREE.Matrix4, car: THREE.Matrix4): void
  flush(): void
  dispose(): void
}

interface Range {
  a: number
  b: number
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

export function createStampView(ctx: ModCtx, seats = 4): StampView {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const mark = (f: () => void): Range => {
    const a = vcount(bucket)
    f()
    return { a, b: vcount(bucket) }
  }

  // ── 马灯（占地局部，坐岩墙顶）：铁座 + 灯匣 + 铁顶 ──
  const lamp: Range[] = []
  for (const s of STOPS) {
    const [x, y, z] = s.lamp
    if (!mobile) k.box(PAL.iron, 0.2, 0.05, 0.2, x, y + 0.025, z)
    lamp.push(mark(() => k.box(PAL.lampOff.getHex(), 0.26, 0.3, 0.26, x, y + 0.2, z)))
    k.box(PAL.iron, 0.32, 0.05, 0.32, x, y + 0.375, z)
  }
  const lampEnd = vcount(bucket)

  // ── 打卡小牌（车厢局部：车头 +z，乘客在 z < 0.5 往 +z 看 → 牌面朝 −z；看的人右手 = −x） ──
  // 牌立在车头护杠（y 1.1、z 0.86）正中的短铁杆上，牌面贴着护杠后沿：牌心比眼高（1.6）低 0.2，前排看路时在斜下方一小块，后排从两人头之间看见。
  // 牌面整体按 S 缩（12-05 实机：0.54 m 宽时前排占小半屏、打卡数被挤出画面）。杆只从护杠顶往上，前面没有别的东西挡它。
  const S = 0.55
  const by = 1.4
  const fz = 0.9
  const half = 0.13 * S
  const barTop = 1.15
  k.box(PAL.iron, 0.03, by - half - barTop, 0.03, 0, (by - half + barTop) / 2, fz + 0.017)
  if (!mobile) k.box(PAL.frame, 0.54 * S, 0.26 * S, 0.02, 0, by, fz + 0.037)
  k.box(PAL.wood, 0.5 * S, 0.22 * S, 0.03, 0, by, fz + 0.017)
  const f = k.at(0, 0, 0, Math.PI)
  // plane 在 ry = π 下：局部 (x, z) → 车厢 (−x, −z)，所以下面传 −x / −z；x / y / 宽高都是缩前的牌面坐标
  const P = (c: THREE.Color, w: number, h: number, x: number, y: number) => f.plane(c.getHex(), w * S, h * S, -x * S, by + y * S, -fz)
  const n = STOPS.length
  const cell: Range[] = []
  const markR: Range[] = []
  for (let r = 0; r < seats; r++) {
    const y = 0.069 - r * 0.046
    markR.push(mark(() => P(PAL.markSeat, 0.024, 0.036, 0.2, y)))
    for (let c = 0; c < n; c++) cell.push(mark(() => P(PAL.cellEmpty, 0.05, 0.036, 0.145 - c * 0.058, y)))
  }
  const W = 0.04
  const H = 0.1
  const T = 0.012
  const digit = (cx: number): Range[] =>
    Array.from({ length: 7 }, (_, s) =>
      mark(() => {
        const h = s === 0 || s === 3 || s === 6
        // b / c 在看的人右边（−x），e / f 在左边（+x）
        const x = s === 1 || s === 2 ? cx - W / 2 : s === 4 || s === 5 ? cx + W / 2 : cx
        const y = s === 0 ? H / 2 : s === 3 ? -H / 2 : s === 6 ? 0 : s === 1 || s === 5 ? H / 4 : -H / 4
        P(PAL.segOff, h ? W - T : T, h ? T : H / 2 - T * 0.6, x, y)
      }),
    )
  const tens = digit(-0.15)
  const ones = digit(-0.212)
  const boardA = lampEnd
  const total = vcount(bucket)

  const g = bucket.build()
  let mesh: THREE.Mesh | null = null
  if (g) {
    const mat = ctx.toon.make({ key: 'journey-stamp-glow', night: true, soffit: true })
    mat.emissiveIntensity = 0.85
    mesh = new THREE.Mesh(g, mat)
    mesh.name = 'west.journey-stamp'
    mesh.matrixAutoUpdate = false
    mesh.frustumCulled = false
    mesh.castShadow = false
    mesh.visible = false
    ;(g.attributes.color as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    ;(g.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    ;(g.attributes.normal as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
  }
  const pos = g ? (g.attributes.position as THREE.BufferAttribute) : null
  const nor = g ? (g.attributes.normal as THREE.BufferAttribute) : null
  const col = g ? (g.attributes.color as THREE.BufferAttribute) : null
  const baseP = pos ? (pos.array as Float32Array).slice() : null
  const baseN = nor ? (nor.array as Float32Array).slice() : null

  let lo = Infinity
  let hi = -Infinity
  const paint = (r: Range | undefined, c: THREE.Color) => {
    if (!col || !r) return
    const a = col.array as Float32Array
    if (a[r.a * 3] === c.r && a[r.a * 3 + 1] === c.g && a[r.a * 3 + 2] === c.b) return
    for (let v = r.a; v < r.b; v++) {
      a[v * 3] = c.r
      a[v * 3 + 1] = c.g
      a[v * 3 + 2] = c.b
    }
    lo = Math.min(lo, r.a)
    hi = Math.max(hi, r.b)
  }

  let placedSite: THREE.Matrix4 | null = null
  const m = new THREE.Matrix4()
  const nm = new THREE.Matrix3()
  const v = new THREE.Vector3()
  const xform = (a: number, b: number, M: THREE.Matrix4) => {
    if (!pos || !nor || !baseP || !baseN) return
    nm.getNormalMatrix(M)
    const pa = pos.array as Float32Array
    const na = nor.array as Float32Array
    for (let i = a; i < b; i++) {
      v.fromArray(baseP, i * 3).applyMatrix4(M).toArray(pa, i * 3)
      v.fromArray(baseN, i * 3).applyMatrix3(nm).normalize().toArray(na, i * 3)
    }
  }

  return {
    mesh,
    tri: Math.round(total / 3),
    stops: n,
    seats,
    setLamp: (i, c) => paint(lamp[i], c),
    setCell: (seat, c, color) => paint(cell[seat * n + c], color),
    setMark: (seat, c) => paint(markR[seat], c),
    setCount(x) {
      const t = x === null ? -1 : Math.floor(x / 10)
      const o = x === null ? -1 : x % 10
      for (let s = 0; s < 7; s++) {
        paint(tens[s], t > 0 && (SEG[t] >> s) & 1 ? PAL.segOn : PAL.segOff)
        paint(ones[s], o >= 0 && (SEG[o] >> s) & 1 ? PAL.segOn : PAL.segOff)
      }
    },
    place(site, car) {
      if (!pos || !nor) return
      if (placedSite !== site) {
        // 首次（或换了片区）：马灯整段乘 site，整条上传
        placedSite = site
        xform(0, lampEnd, site)
        xform(boardA, total, m.multiplyMatrices(site, car))
        pos.clearUpdateRanges()
        nor.clearUpdateRanges()
        pos.needsUpdate = true
        nor.needsUpdate = true
        return
      }
      xform(boardA, total, m.multiplyMatrices(site, car))
      pos.addUpdateRange(boardA * 3, (total - boardA) * 3)
      nor.addUpdateRange(boardA * 3, (total - boardA) * 3)
      pos.needsUpdate = true
      nor.needsUpdate = true
    },
    flush() {
      if (!col || hi <= lo) return
      col.addUpdateRange(lo * 3, (hi - lo) * 3)
      col.needsUpdate = true
      lo = Infinity
      hi = -Infinity
    },
    dispose() {
      mesh?.geometry.dispose()
    },
  }
}
