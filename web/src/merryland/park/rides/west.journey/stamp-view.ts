/**
 * 梦幻旅程 V3 车载黄铜星象罗盘仪表台 + 沿途 5 盏雕花魔法提灯（three，1 DC）。
 *
 * - 100% 兼容 V2 StampView 接口（setLamp / setCell / setMark / setCount / place / flush / dispose）。
 * - 视觉升级：原简易方块马灯升级为「铸铁八角基座 + 四柱黄铜提灯笼 + 晶面发光芯 + 尖塔铜帽」；
 *   原塑料小牌升级为「维多利亚黄铜铆钉仪表台 + 暖木嵌板 + 四座灯格 + 鎏金七段连击计数器」。
 * - 自发光 toon 变体（不开 clear——仪表台离眼 0.5–1.3 m，避免被近镜头让镜挖洞）；不坐本项目整网格隐藏（0 DC / 0△）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { STOPS } from './stamp.ts'

const C = (hex: number) => new THREE.Color(hex)
export const PAL = {
  iron: 0x22252c,
  wood: 0x2f1c12,
  frame: 0xd6a13a,
  brassHi: 0xf4cf6a,
  lampOff: C(0x281910),
  lampPre: C(0xe59224),
  lampOpen: C(0xffe074),
  lampHit: C(0xfff9e6),
  lampDone: C(0xf2c23a),
  lampMiss: C(0x631e16),
  cellEmpty: C(0x140e0a),
  cellWait: C(0x3c2c1c),
  cellOpen: C(0x9a651e),
  cellHit: C(0xffc852),
  cellMine: C(0xfff3d0),
  cellMiss: C(0x521812),
  markMe: C(0xffda72),
  markSeat: C(0x3f2e1d),
  segOff: C(0x2d1712),
  segOn: C(0xffcc58),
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

  // ── 5 盏复古雕花黄铜魔法提灯（占地局部，坐岩墙顶 y 1.0） ──
  const lamp: Range[] = []
  for (const s of STOPS) {
    const [x, y, z] = s.lamp
    // 阶梯铸铁基座 + 铜环
    k.cyl(PAL.iron, 0.17, 0.14, 0.08, mobile ? 6 : 8, x, y, z)
    if (!mobile) k.cyl(PAL.frame, 0.15, 0.15, 0.03, 8, x, y + 0.08, z)
    // 发光玻璃灯芯（多棱晶灯体，可实时变色）
    lamp.push(mark(() => {
      k.cyl(PAL.lampOff.getHex(), 0.13, 0.15, 0.32, mobile ? 6 : 8, x, y + 0.1, z)
    }))
    // 四根黄铜护栏立筋（桌面档）
    if (!mobile) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          k.box(PAL.frame, 0.025, 0.34, 0.025, x + sx * 0.13, y + 0.26, z + sz * 0.13)
        }
      }
    }
    // 尖塔黄铜灯帽 + 提环顶珠
    k.cone(PAL.iron, 0.22, 0.16, mobile ? 6 : 8, x, y + 0.42, z)
    if (!mobile) k.ball(PAL.brassHi, 0.04, x, y + 0.6, z, 6, 4)
  }
  const lampEnd = vcount(bucket)

  // ── 维多利亚黄铜仪表台（紧凑缩窄，下沉贴紧护杠，释放 92%+ 暗馆沉浸视野） ──
  const S = 0.38
  const by = 1.27
  const fz = 0.94
  const half = 0.135 * S
  const barTop = 1.14
  // 中心铸铜支架 + 底座铜盘
  k.cyl(PAL.frame, 0.022, 0.018, Math.max(0.05, by - half - barTop), 6, 0, barTop, fz + 0.017)
  if (!mobile) {
    k.cyl(PAL.brassHi, 0.045, 0.035, 0.03, 6, 0, barTop, fz + 0.017)
    // 黄铜外框 + 四角铆钉 + 顶冠小圆饰
    k.box(PAL.frame, 0.56 * S, 0.275 * S, 0.022, 0, by, fz + 0.038)
    k.box(PAL.brassHi, 0.58 * S, 0.022 * S, 0.028, 0, by + 0.145 * S, fz + 0.032)
    k.box(PAL.brassHi, 0.58 * S, 0.022 * S, 0.028, 0, by - 0.145 * S, fz + 0.032)
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        k.box(PAL.brassHi, 0.022, 0.022, 0.016, sx * 0.255 * S, by + sy * 0.115 * S, fz + 0.012)
      }
    }
  }
  k.box(PAL.wood, 0.51 * S, 0.225 * S, 0.03, 0, by, fz + 0.017)
  const f = k.at(0, 0, 0, Math.PI)
  const P = (c: THREE.Color, w: number, h: number, x: number, y: number) =>
    f.plane(c.getHex(), w * S, h * S, -x * S, by + y * S, -fz)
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
    mat.emissiveIntensity = 0.92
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
