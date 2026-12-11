/**
 * 神马影院 V2 喝彩的场景件（three）：银幕下沿一排预告灯 + 台口评分匾（三位七段灯格 + 百分号）。
 *
 * 一个网格（ctx.toon 专用自发光变体：自发光 = 顶点色，厅内暗也看得清），只改顶点色做动画；不在本项目演出段整网格隐藏（0 DC / 0△）。
 * 坐标：影院局部（与片区 shenma() 同一 place 系），挂在 hallToWorld 同一变换下。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { plaqueDigits, seg7 } from './cheer.ts'
import { HALL, SITE } from './layout.ts'

/** 预告灯盏数。 */
export const LAMPS = { desktop: 9, mobile: 7 } as const

const C = (hex: number) => new THREE.Color(hex)
const LAMP_OFF = C(0x2b1a10)
const LAMP_LIT = C(0xd88a22)
const LAMP_OPEN = C(0xffd36a)
const LAMP_HIT = C(0xfff4dc)
const LAMP_WAVE = C(0xf0a838)
const SEG_OFF = C(0x3a1610)
const SEG_ON = C(0xffc24a)
const BOARD = 0x4a120e
const FRAME = 0xb8862c
const RAIL = 0x1a1210

/** 台口立面（片区 shenma() 舞台块 14 × 0.6 × 1.4 的前脸）。 */
const STAGE_FACE_Z = HALL.zbi + 1.4
const STAGE_TOP = HALL.Y0 + 0.6

export interface CheerView {
  readonly mesh: THREE.Mesh | null
  readonly tri: number
  readonly lamps: number
  /** 灯色：每盏一个颜色（长度 = lamps）。 */
  setLamps(colors: readonly THREE.Color[]): void
  /** 评分匾：全场合拍率（null = 「--」）。 */
  setRate(rate: number | null): void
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

export function createCheerView(ctx: ModCtx): CheerView {
  const mobile = ctx.tier === 'mobile'
  const L = LAMPS[ctx.tier]
  const bucket = new Bucket()
  const k = new Kit(bucket).at(SITE.x, groundHeight(SITE.x, SITE.z), SITE.z, SITE.rot)
  const mark = <T>(f: () => T): Range => {
    const a = vcount(bucket)
    f()
    return { a, b: vcount(bucket) }
  }

  // ── 银幕下沿黄铜珐琅共振灯轨：前移至舞台亮面前端 (zbi + 0.56)，彻底避开巨幕描金画框遮挡！ ──
  const span = 9.8
  const step = span / (L - 1)
  const ly = STAGE_TOP + 0.18
  const lz = HALL.zbi + 0.56
  k.box(RAIL, span + 1.1, 0.08, 0.14, 0, STAGE_TOP + 0.04, lz)
  k.box(FRAME, span + 1.16, 0.03, 0.16, 0, STAGE_TOP + 0.09, lz)
  for (const sx of [-1, 1] as const) {
    k.box(FRAME, 0.14, 0.26, 0.16, sx * (span * 0.5 + 0.56), ly, lz)
  }
  const lamp: Range[] = []
  for (let i = 0; i < L; i++) {
    const lx = -span / 2 + i * step
    k.box(FRAME, mobile ? 0.86 : 0.72, 0.26, 0.06, lx, ly, lz - 0.03)
    lamp.push(mark(() => k.box(LAMP_OFF.getHex(), mobile ? 0.76 : 0.62, 0.2, 0.1, lx, ly, lz + 0.02)))
  }

  // ── 台口评分匾：描金双框 + 珐琅深红底 + 四角黄铜钉 + 三位七段灯格 + 百分号 ──
  const zf = STAGE_FACE_Z
  const py = HALL.Y0 + 0.3
  k.box(FRAME, 1.84, 0.6, 0.04, 0, py, zf + 0.018)
  k.box(BOARD, 1.68, 0.48, 0.04, 0, py, zf + 0.042)
  if (!mobile) {
    for (const sx of [-0.78, 0.78]) for (const sy of [-0.2, 0.2]) k.box(0xf2ca6b, 0.055, 0.055, 0.05, sx, py + sy, zf + 0.048)
  }
  const sz = zf + 0.072
  const W = 0.2
  const H = 0.34
  const T = 0.045
  const seg = (cx: number, cy: number, s: number): Range =>
    mark(() => {
      const h = s === 0 || s === 3 || s === 6
      const x = s === 1 || s === 2 ? cx + W / 2 : s === 4 || s === 5 ? cx - W / 2 : cx
      const y = s === 0 ? cy + H / 2 : s === 3 ? cy - H / 2 : s === 6 ? cy : s === 1 || s === 5 ? cy + H / 4 : cy - H / 4
      k.plane(SEG_OFF.getHex(), h ? W - T : T, h ? T : H / 2 - T * 0.6, x, y, sz)
    })
  const hundreds = [seg(-0.5, py, 1), seg(-0.5, py, 2)]
  const tens = Array.from({ length: 7 }, (_, s) => seg(-0.22, py, s))
  const ones = Array.from({ length: 7 }, (_, s) => seg(0.08, py, s))
  // 百分号：两点一斜杠（常亮暗金）
  k.plane(0xc98f34, 0.06, 0.06, 0.34, py + 0.1, sz)
  k.plane(0xc98f34, 0.06, 0.06, 0.5, py - 0.1, sz)
  k.at(0.42, py, sz, 0, 0, -0.55).plane(0xc98f34, 0.035, 0.38, 0, 0, 0)

  const total = vcount(bucket)
  const g = bucket.build()
  let mesh: THREE.Mesh | null = null
  if (g) {
    const mat = ctx.toon.make({ key: 'shenma-cheer-glow', night: true, soffit: true, clear: true })
    mat.emissiveIntensity = 1.15
    mesh = new THREE.Mesh(g, mat)
    mesh.name = 'china.shenma-cheer'
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    mesh.visible = false
    ;(g.attributes.color as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
  }
  const col = g ? (g.attributes.color as THREE.BufferAttribute) : null
  let lo = Infinity
  let hi = -Infinity
  const paint = (r: Range, c: THREE.Color) => {
    if (!col) return
    const a = col.array as Float32Array
    for (let v = r.a; v < r.b; v++) {
      a[v * 3] = c.r
      a[v * 3 + 1] = c.g
      a[v * 3 + 2] = c.b
    }
    lo = Math.min(lo, r.a)
    hi = Math.max(hi, r.b)
  }
  const flush = () => {
    if (!col || hi <= lo) return
    // 同一帧灯和匾各 flush 一次：只追加区段（渲染器上传后自己清），不清别人的
    col.addUpdateRange(lo * 3, (hi - lo) * 3)
    col.needsUpdate = true
    lo = Infinity
    hi = -Infinity
  }
  const last: (THREE.Color | null)[] = lamp.map(() => null)
  let lastRate: string | null = null

  return {
    mesh,
    tri: Math.round(total / 3),
    lamps: L,
    setLamps(colors) {
      for (let i = 0; i < L; i++) {
        const c = colors[i] ?? LAMP_OFF
        if (last[i]?.equals(c)) continue
        last[i] = (last[i] ?? new THREE.Color()).copy(c)
        paint(lamp[i], c)
      }
      flush()
    },
    setRate(rate) {
      const key = rate === null ? 'null' : String(Math.round(rate * 100))
      if (key === lastRate) return
      lastRate = key
      const [h, t, o] = plaqueDigits(rate)
      for (const r of hundreds) paint(r, h ? SEG_ON : SEG_OFF)
      seg7(t).forEach((on, s) => paint(tens[s], on ? SEG_ON : SEG_OFF))
      seg7(o).forEach((on, s) => paint(ones[s], on ? SEG_ON : SEG_OFF))
      flush()
    },
    dispose() {
      g?.dispose()
    },
  }
}

/** 灯色板（index.ts 逐帧拼色用）。 */
export const LAMP = { off: LAMP_OFF, lit: LAMP_LIT, open: LAMP_OPEN, hit: LAMP_HIT, wave: LAMP_WAVE } as const
