/**
 * 彩蛋 8 · 气球小贩（L1）：园里本来就有的气球车 / 气球小贩（dress 气球车、festive 小贩与系桩）前按 F 买一个。
 * 气球飘在玩家头顶后上方、弹簧插值跟着走，绳子拴在手边；一人只牵一个，再按不叠第二个。
 * 乘坐 / 接驳中隐藏；离园返程时园区整体释放，气球随之清掉（reset 同样清）。
 */
import * as THREE from 'three'
import { MLD_PARK_Y, type MldObstacle } from '../../../contract.ts'
import { kitPiece, type Batch, type Piece } from './batch.ts'
import { BALLOON, BALLOON_SOURCES, REACH2_M, balloonBuy, balloonClear, balloonFollow, balloonState, type BalloonState, type EggTier, type Float3 } from './logic.ts'

export interface BalloonPlayer {
  readonly x: number
  readonly z: number
  readonly heading?: number
  readonly concealed?: boolean
  pose?(): { readonly y: number }
}

export interface BalloonEgg {
  readonly state: BalloonState
  readonly triangles: number
  /** 离玩家最近、够得着的气球摊（没有 = null）。 */
  stall(px: number, pz: number): { x: number; z: number } | null
  readonly stalls: readonly { readonly x: number; readonly z: number; readonly r: number }[]
  /** F：'bought' 买到 / 'have' 已经有一个了。 */
  buy(): 'bought' | 'have'
  /** 气球颜色名（toast 用）。 */
  colorName(): string
  step(dt: number): void
  reset(): void
}

const m = new THREE.Matrix4()
const q = new THREE.Quaternion()
const up = new THREE.Vector3(0, 1, 0)
const dir = new THREE.Vector3()
const pos = new THREE.Vector3()
const scl = new THREE.Vector3()
const rest = new THREE.Quaternion()
const tilt = new THREE.Quaternion()

export function createBalloonEgg(batch: Batch, opt: { player: BalloonPlayer; tier: EggTier; extra: readonly MldObstacle[] }): BalloonEgg {
  const lo = opt.tier === 'mobile'
  const pl = opt.player
  // 气球源：只认园里已经摆着的气球车 / 小贩（各片区自己落位，不另放）
  const stalls = opt.extra
    .filter(o => o.kind === 'circle' && BALLOON_SOURCES.includes(o.label ?? ''))
    .map(o => ({ x: o.x, z: o.z, r: o.kind === 'circle' ? o.r : 0.5 }))

  // 每种颜色一只（只显示买到的那只），局部原点 = 球心
  const balls: Piece[] = BALLOON.colors.map(([c]) =>
    kitPiece(batch, k => {
      k.ball(c, 0.27, 0, 0, 0, lo ? 7 : 9, lo ? 5 : 7, 1.16)
      k.cone(c, 0.05, 0.07, 4, 0, -0.36, 0)
    }),
  )
  // 绳：单位长方柱（沿 +y，底在原点），按手→球拉伸
  const string = kitPiece(batch, k => k.box(0xf4efe4, 0.012, 1, 0.012, 0, 0.5, 0))
  for (const b of balls) b.show = false
  string.show = false

  const st = balloonState()
  const b: Float3 = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }
  let live = false
  let t = 0

  const feet = () => (pl.pose ? pl.pose().y - MLD_PARK_Y : 0)
  const frame = () => {
    const h = pl.heading ?? 0
    const fx = Math.sin(h)
    const fz = Math.cos(h)
    // 身体局部 +x（右手边）= (cos h, −sin h)
    const rx = Math.cos(h)
    const rz = -Math.sin(h)
    const y = feet()
    return {
      hand: { x: pl.x + rx * 0.32 + fx * 0.05, y: y + BALLOON.handY, z: pl.z + rz * 0.32 + fz * 0.05 },
      target: { x: pl.x - fx * BALLOON.back + rx * BALLOON.side, y: y + BALLOON.rise, z: pl.z - fz * BALLOON.back + rz * BALLOON.side },
      floor: y + BALLOON.minY,
    }
  }

  const snap = () => {
    const f = frame()
    b.x = f.target.x
    b.y = f.target.y
    b.z = f.target.z
    b.vx = b.vy = b.vz = 0
  }

  return {
    state: st,
    stalls,
    get triangles() {
      return balls[0]!.triangles + string.triangles
    },
    stall(px, pz) {
      let best: { x: number; z: number } | null = null
      let bd = Infinity
      for (const s of stalls) {
        const d = Math.hypot(px - s.x, pz - s.z) - s.r
        if (d <= REACH2_M.balloon && d < bd) {
          bd = d
          best = s
        }
      }
      return best
    },
    buy() {
      const r = balloonBuy(st)
      if (r === 'bought') {
        snap()
        // 从小贩手里递出来：先在胸前，再自己飘上去
        b.y -= 1.0
        live = false
      }
      return r
    },
    colorName() {
      return BALLOON.colors[st.color]?.[1] ?? ''
    },
    step(dt) {
      t += dt
      const show = st.has && !pl.concealed
      balls.forEach((p, i) => (p.show = show && i === st.color))
      string.show = show
      if (!show) {
        live = false
        return
      }
      const f = frame()
      // 传送 / 刚下车：直接贴回头顶
      if (!live || Math.hypot(b.x - f.target.x, b.z - f.target.z) > 6) {
        if (live) snap()
        live = true
      }
      // 轻轻晃：目标点绕一个小圈
      const wob = { x: f.target.x + Math.sin(t * 1.3) * 0.06, y: f.target.y + Math.sin(t * 2.1) * 0.05, z: f.target.z + Math.cos(t * 1.1) * 0.06 }
      balloonFollow(b, wob, f.hand, f.floor, dt)
      // 球：沿绳方向微倾
      dir.set(b.x - f.hand.x, b.y - f.hand.y, b.z - f.hand.z).normalize()
      q.setFromUnitVectors(up, dir)
      tilt.slerpQuaternions(rest, q, 0.35)
      m.compose(pos.set(b.x, b.y, b.z), tilt, scl.set(1, 1, 1))
      balls[st.color]!.place(m)
      // 绳：手 → 球底
      const bx = b.x - dir.x * 0.32
      const by = b.y - dir.y * 0.32
      const bz = b.z - dir.z * 0.32
      dir.set(bx - f.hand.x, by - f.hand.y, bz - f.hand.z)
      const sl = Math.max(0.05, dir.length())
      dir.normalize()
      q.setFromUnitVectors(up, dir)
      m.compose(pos.set(f.hand.x, f.hand.y, f.hand.z), q, scl.set(1, sl, 1))
      string.place(m)
    },
    reset() {
      balloonClear(st)
      live = false
      for (const p of balls) p.show = false
      string.show = false
    },
  }
}
