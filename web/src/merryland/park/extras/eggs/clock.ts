/**
 * 彩蛋 2 · 钟楼整点（L1）：入园主路旁一座小钟楼。园区时钟每到整点（1 游戏小时 = 1 现实分钟）
 * 小锤敲钟 n 下（12 小时制），钟身摆动，钟面下的小机关滑出、四个小人转圈，屋顶风标快转。
 * 走到楼脚可按 F 自己敲一下。
 * 钟声：锤砸上钟身那一帧（logic.ts stepBell）起声、钟身同帧受击起摆，按玩家距离衰减（eggs/audio.ts bell）。
 */
import * as THREE from 'three'
import { T, mul } from '../../../kit.ts'
import { floorAt } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import { kitPiece, type Batch, type Piece } from './batch.ts'
import { bellHammer, bellState, chimeCount, clockHands, hourCrossed, ringBell, startChime, stepBell, type EggTier } from './logic.ts'
import type { EggSound } from './audio.ts'

const WALL = 0xf1e4c6
const TRIM = 0xb24a35
const STONE = 0xcfc3ad
const ROOF = 0x24467a
const GOLD = 0xe0b54a
const FACE = 0xfbf6e8
const INK = 0x1f2f55
const BRONZE = 0xc99a3a
const DARK = 0x3a2a22

// 局部尺寸（原点 = 楼脚中心，+z 朝园路）
const Y = { shaft: 0.5, cornice: 6.0, stage: 6.3, top: 8.1, posts: 8.3, beam: 9.9, roof: 10.0 }
const FACE_Y = 7.2
const FACE_Z = 1.2
const BELL_PIVOT = new THREE.Vector3(0, 9.85, 0)
const HAMMER_PIVOT = new THREE.Vector3(0.55, 9.85, 0)
const VANE_PIVOT = new THREE.Vector3(0, 12.05, 0)
const TURN_Y = 4.91
const TURN_IN = 0.7
const TURN_OUT = 1.55
const HAMMER_REST = 0.55
const HAMMER_HIT = -0.22

export interface ClockEgg {
  readonly x: number
  readonly z: number
  readonly triangles: number
  readonly chiming: boolean
  /** 钟锤位置 0（静止）..1（贴钟），验收探针用。 */
  readonly hammer: number
  /** hour = 当前园区时刻；show = 在显示半径内。返回本帧锤砸上钟身几下（0 / 1）。 */
  step(dt: number, hour: number, show: boolean): number
  /** 手动敲一下（F）；冷却中 / 整点报时没敲完返回 false。 */
  ring(): boolean
  /** 调试：立刻按 hour 报时。 */
  chime(hour: number): void
  reset(): void
}

export function createClockEgg(batch: Batch, o: { x: number; z: number; ry: number; tier: EggTier; extra: MldObstacle[]; sound?: EggSound; ear?: { readonly x: number; readonly z: number } }): ClockEgg {
  const lo = o.tier === 'mobile'
  const seg = lo ? 14 : 22
  const gy = floorAt(o.x, o.z)
  const W = T(o.x, gy, o.z, o.ry)

  // ── 静态楼身 ──
  const body = kitPiece(batch, k => {
    k.block(STONE, 3.0, 1.1, 3.0, 0, -0.6, 0)
    k.block(WALL, 2.2, Y.cornice - Y.shaft, 2.2, 0, Y.shaft, 0)
    if (!lo) for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.block(TRIM, 0.28, Y.cornice - Y.shaft, 0.28, sx * 1.04, Y.shaft, sz * 1.04)
    k.block(TRIM, 2.6, 0.3, 2.6, 0, Y.cornice, 0)
    k.block(WALL, 2.4, Y.top - Y.stage, 2.4, 0, Y.stage, 0)
    k.block(TRIM, 2.6, 0.2, 2.6, 0, Y.top, 0)
    // 机关壁龛（深色拱门）+ 小阳台
    k.plane(DARK, 1.2, 1.15, 0, 5.45, 1.105)
    k.block(TRIM, 1.8, 0.12, 0.95, 0, TURN_Y - 0.12, 1.1 + 0.47)
    // 门
    k.plane(DARK, 0.9, 1.6, 0, Y.shaft + 0.8, 1.105)
    k.box(GOLD, 0.06, 0.06, 0.04, 0.3, Y.shaft + 0.8, 1.12)
    // 两面钟盘：藏青外圈 + 白盘 + 刻度
    for (const side of [1, -1]) {
      const f = k.at(0, FACE_Y, side * FACE_Z, side > 0 ? 0 : Math.PI)
      f.cyl(ROOF, 0.92, 0.92, 0.05, seg, 0, 0, 0, 0, Math.PI / 2)
      f.cyl(FACE, 0.8, 0.8, 0.07, seg, 0, 0, 0, 0, Math.PI / 2)
      const n = lo ? 4 : 12
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2
        const big = lo || i % 3 === 0
        f.box(INK, big ? 0.07 : 0.04, big ? 0.16 : 0.1, 0.02, Math.sin(a) * 0.64, Math.cos(a) * 0.64, 0.08, 0, 0, -a)
      }
      f.cyl(INK, 0.05, 0.05, 0.1, 8, 0, 0, 0, 0, Math.PI / 2)
    }
    // 钟亭：四柱 + 顶框 + 中梁（挂钟、挂锤）
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.block(TRIM, 0.22, Y.beam - Y.posts, 0.22, sx * 1.05, Y.posts, sz * 1.05)
    for (const s of [-1, 1]) {
      k.box(TRIM, 2.32, 0.16, 0.16, 0, Y.beam, s * 1.05)
      k.box(TRIM, 0.16, 0.16, 2.32, s * 1.05, Y.beam, 0)
    }
    k.box(DARK, 2.2, 0.12, 0.12, 0, Y.beam - 0.02, 0)
    // 四坡顶 + 宝顶 + 风标杆
    k.cone(ROOF, 2.05, 1.7, 4, 0, Y.roof, 0, Math.PI / 4)
    k.cyl(GOLD, 0.04, 0.04, 0.5, 6, 0, Y.roof + 1.6, 0)
    k.ball(GOLD, 0.13, 0, Y.roof + 1.72, 0, lo ? 6 : 8, lo ? 4 : 5)
  })
  body.place(W)

  // ── 动件 ──
  const hand = (len: number, w: number, z: number) =>
    kitPiece(batch, k => {
      k.box(INK, w, len, 0.025, 0, len / 2 - 0.06, z)
    })
  const hands = [1, -1].map(side => ({ side, hour: hand(0.42, 0.075, 0.1), minute: hand(0.62, 0.05, 0.125) }))

  const bell = kitPiece(batch, k => {
    k.box(DARK, 0.1, 0.18, 0.1, 0, -0.09, 0)
    k.ball(BRONZE, 0.23, 0, -0.2, 0, lo ? 8 : 10, lo ? 4 : 5, 0.8)
    k.cyl(BRONZE, 0.44, 0.23, 0.58, lo ? 10 : 14, 0, -0.8, 0)
    k.cyl(GOLD, 0.47, 0.47, 0.06, lo ? 10 : 14, 0, -0.84, 0)
    k.ball(DARK, 0.08, 0, -0.84, 0, 6, 4)
  })
  const hammer = kitPiece(batch, k => {
    k.box(DARK, 0.05, 0.42, 0.05, 0, -0.21, 0)
    k.box(TRIM, 0.18, 0.13, 0.13, 0, -0.47, 0)
  })
  const turn = kitPiece(batch, k => {
    k.cyl(GOLD, 0.55, 0.55, 0.06, lo ? 10 : 14, 0, 0, 0)
    const cols = [0xd8343a, 0xf2c94c, 0x3c7fd8, 0x4bb36a]
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2
      const fx = Math.sin(a) * 0.36
      const fz = Math.cos(a) * 0.36
      k.cone(cols[i]!, 0.11, 0.3, lo ? 5 : 7, fx, 0.06, fz)
      k.ball(0xf6dcc0, 0.075, fx, 0.42, fz, lo ? 6 : 7, 4)
      k.cone(cols[(i + 2) % 4]!, 0.07, 0.1, 5, fx, 0.48, fz)
    }
  })
  const vane = kitPiece(batch, k => {
    k.box(GOLD, 0.9, 0.05, 0.05, 0, 0, 0)
    k.box(GOLD, 0.05, 0.22, 0.22, -0.42, 0, 0, 0, Math.PI / 4)
    k.cone(GOLD, 0.08, 0.18, 4, 0.45, -0.0, 0, 0, 1, 1)
  })

  const parts: Piece[] = [body, bell, hammer, turn, vane, ...hands.flatMap(h => [h.hour, h.minute])]
  let tris = 0
  for (const p of parts) tris += p.triangles

  o.extra.push({ kind: 'circle', x: o.x, z: o.z, r: 1.75, label: 'eggs:clock' })

  const b = bellState()
  const c = b.chime
  let prevHour = NaN
  let swing = 0
  let swingV = 0
  let slide = 0
  let spin = 0
  let vaneA = 0
  const m = new THREE.Matrix4()
  const r = new THREE.Matrix4()

  const placeAt = (p: Piece, pivot: THREE.Vector3, rot: THREE.Matrix4) => {
    m.makeTranslation(pivot.x, pivot.y, pivot.z).premultiply(W).multiply(rot)
    p.place(m)
  }

  return {
    x: o.x,
    z: o.z,
    triangles: tris,
    get chiming() {
      return c.t >= 0
    },
    get hammer() {
      return bellHammer(b.strikeT)
    },
    step(dt, hour, show) {
      const crossed = hourCrossed(prevHour, hour)
      prevHour = hour
      if (crossed >= 0) startChime(c, chimeCount(crossed))
      // 锤砸上钟身这一帧：钟身受击起摆 + 钟声起
      const struck = stepBell(b, dt)
      if (struck) {
        swingV -= 1.1
        if (o.sound && o.ear) o.sound.bell(Math.hypot(o.ear.x - o.x, o.ear.z - o.z))
      }
      // 钟摆：阻尼振子
      swingV += (-14 * swing - 1.6 * swingV) * dt
      swing += swingV * dt
      const active = c.t >= 0
      slide += ((active ? 1 : 0) - slide) * Math.min(1, dt * 2.2)
      spin += dt * slide * 1.8
      vaneA += dt * (0.25 + slide * 5)
      for (const p of parts) p.show = show
      if (!show) return struck
      // 锤：敲下 CHIME.hitS 砸上钟身，再 CHIME.backS 回位
      const k = bellHammer(b.strikeT)
      placeAt(hammer, HAMMER_PIVOT, r.makeRotationZ(HAMMER_REST + (HAMMER_HIT - HAMMER_REST) * k))
      placeAt(bell, BELL_PIVOT, r.makeRotationZ(swing * 0.35))
      const tz = TURN_IN + (TURN_OUT - TURN_IN) * slide
      m.makeTranslation(0, TURN_Y, 1.1 + tz - 1.1).premultiply(W).multiply(r.makeRotationY(spin))
      turn.place(m)
      placeAt(vane, VANE_PIVOT, r.makeRotationY(vaneA))
      const h = clockHands(hour)
      for (const hd of hands) {
        const zf = hd.side * FACE_Z
        const base = T(0, FACE_Y, zf, hd.side > 0 ? 0 : Math.PI)
        hd.hour.place(mul(W, mul(base, r.makeRotationZ(-h.hour))))
        hd.minute.place(mul(W, mul(base, r.makeRotationZ(-h.minute))))
      }
      return struck
    },
    ring() {
      return ringBell(b)
    },
    chime(hour) {
      startChime(c, chimeCount(hour))
    },
    reset() {
      c.t = -1
      c.left = 0
      swing = swingV = slide = 0
      b.strikeT = 9
      b.cd = 0
    },
  }
}
