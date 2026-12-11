/**
 * 彩蛋 6 · 鸽群（L1）：中华城门西侧石板广场北沿，一小群低模灰鸽在地上踱步啄食。
 * 玩家跑过来（3 m 内）一哄而起，绕广场上空盘一圈，再落回原处附近；慢慢走过不惊。
 * 每只 = 身子 1 件 + 左右翅各 1 件，只改件矩阵（合批网格 0 新 DC）。
 */
import * as THREE from 'three'
import { floorAt, isWater, walkable } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import { kitPiece, type Batch, type Piece } from './batch.ts'
import { PIGEON, flock, pigeonPhase, pigeonStartle, rng, stepFlock, wrapAngle, type EggTier, type Flock } from './logic.ts'

const BODY = 0x8e949c
const HEAD = 0x6c7482
const NECK = 0x5d8476
const WING = 0x9ea4ac
const TIP = 0x3f444c
const BEAK = 0x2f2f33

interface Bird {
  readonly body: Piece
  readonly wl: Piece
  readonly wr: Piece
  /** 家点（落回的基准）。 */
  readonly hx: number
  readonly hz: number
  /** 当前（地面上的位置）。 */
  x: number
  z: number
  ry: number
  /** 起飞点 / 落点。 */
  ox: number
  oz: number
  lx: number
  lz: number
  /** 盘旋相位 / 半径 / 高度。 */
  a0: number
  r: number
  h: number
  /** 地面小动作计时 / 种子。 */
  t: number
  seed: number
  /** 上一帧飞行位置（算朝向）。 */
  px: number
  py: number
  pz: number
  fy: number
  pitch: number
}

export interface PigeonsEgg {
  readonly x: number
  readonly z: number
  readonly triangles: number
  readonly flying: boolean
  readonly state: Flock
  /** speed = 玩家水平速度；show = 在显示半径内。 */
  step(dt: number, px: number, pz: number, speed: number, running: boolean, show: boolean): void
  /** 验收探针：直接惊飞。 */
  startle(): void
  reset(): void
}

const m = new THREE.Matrix4()
const mw = new THREE.Matrix4()
const q = new THREE.Quaternion()
const e = new THREE.Euler()
const v = new THREE.Vector3()
const one = new THREE.Vector3(1, 1, 1)

function compose(out: THREE.Matrix4, x: number, y: number, z: number, ry: number, rx: number, rz: number): THREE.Matrix4 {
  e.set(rx, ry, rz, 'YXZ')
  q.setFromEuler(e)
  return out.compose(v.set(x, y, z), q, one)
}

const ease = (u: number) => u * u * (3 - 2 * u)

export function createPigeonsEgg(batch: Batch, opt: { x: number; z: number; tier: EggTier; extra: MldObstacle[]; seed: number }): PigeonsEgg {
  const lo = opt.tier === 'mobile'
  const r = rng(opt.seed)
  const n = PIGEON.count[opt.tier]

  // 局部系：原点在两脚之间地面，+z 朝前
  const bodyGeo = () =>
    kitPiece(batch, k => {
      k.ball(BODY, 0.12, 0, 0.15, -0.01, lo ? 5 : 6, lo ? 3 : 4, 0.78, 0.82, 1.25)
      k.ball(NECK, 0.07, 0, 0.23, 0.08, lo ? 4 : 5, 3, 1.1, 0.9, 0.9)
      k.ball(HEAD, 0.062, 0, 0.3, 0.12, lo ? 4 : 5, 3)
      k.box(BEAK, 0.024, 0.022, 0.06, 0, 0.29, 0.19)
      k.box(TIP, 0.11, 0.022, 0.15, 0, 0.17, -0.19, 0, -0.28)
    })
  // 翅：肩部为原点，展开时沿 ±x 伸出；收拢时绕 y 转到身后贴背
  const wingGeo = (s: 1 | -1) =>
    kitPiece(batch, k => {
      k.box(WING, 0.17, 0.016, 0.12, s * 0.085, 0, 0)
      k.box(TIP, 0.08, 0.018, 0.1, s * 0.2, 0, -0.01)
    })

  const cx = opt.x
  const cz = opt.z
  const birds: Bird[] = []
  for (let i = 0; i < n; i++) {
    // 家点：半径内散开、互相 ≥ 0.45 m、能站（不在花坛 / 杆子上）
    let hx = cx
    let hz = cz
    for (let tries = 0; tries < 24; tries++) {
      const a = r() * Math.PI * 2
      const d = Math.sqrt(r()) * PIGEON.spreadM
      const x = cx + Math.cos(a) * d
      const z = cz + Math.sin(a) * d
      if (isWater(x, z) || !walkable(x, z, 0.12, opt.extra)) continue
      if (birds.some(b => Math.hypot(b.hx - x, b.hz - z) < 0.45)) continue
      hx = x
      hz = z
      break
    }
    const b: Bird = {
      body: bodyGeo(),
      wl: wingGeo(1),
      wr: wingGeo(-1),
      hx,
      hz,
      x: hx,
      z: hz,
      ry: r() * Math.PI * 2,
      ox: hx,
      oz: hz,
      lx: hx,
      lz: hz,
      a0: Math.atan2(hz - cz, hx - cx),
      r: PIGEON.loopR + (i % 3) * 0.9,
      h: PIGEON.loopH + (i % 2) * 0.9 + r() * 0.4,
      t: r() * 6,
      seed: Math.floor(r() * 1e6),
      px: hx,
      py: 0,
      pz: hz,
      fy: 0,
      pitch: 0,
    }
    birds.push(b)
  }
  let tris = 0
  for (const b of birds) tris += b.body.triangles + b.wl.triangles + b.wr.triangles

  const f = flock()
  /** 盘旋中心：鸽群中心上空、略往远离玩家一侧。 */
  let lcx = cx
  let lcz = cz
  let shown = false

  const setShow = (s: boolean) => {
    for (const b of birds) {
      b.body.show = s
      b.wl.show = s
      b.wr.show = s
    }
  }
  setShow(false)

  /** 摆一只：身体矩阵 + 两翅（fold 0 = 展开、1 = 收拢；flap = 扑动角）。 */
  const pose = (b: Bird, x: number, y: number, z: number, ry: number, pitch: number, roll: number, fold: number, flap: number) => {
    compose(m, x, y, z, ry, pitch, roll)
    b.body.place(m)
    for (const [w, s] of [[b.wl, 1], [b.wr, -1]] as const) {
      // 肩在身体局部 (±0.06, 0.2, 0.03)；收拢：绕 y 往后转 ~80°、略下垂
      compose(mw, s * 0.06, 0.2, 0.03, s * 1.4 * fold, 0, s * (flap * (1 - fold) - 0.12 * fold))
      w.place(mw.premultiply(m))
    }
  }

  const groundStep = (b: Bird, dt: number) => {
    b.t += dt
    // 啄食：每 ~2.4 s 低头两下；偶尔原地挪半步转个向
    const cyc = (b.t + (b.seed % 100) * 0.03) % 2.4
    const peck = cyc < 0.5 ? Math.sin((cyc / 0.5) * Math.PI * 2) * 0.5 + 0.5 : 0
    const hop = Math.floor(b.t / 3.1 + (b.seed % 7))
    const want = wrapAngle(((hop * 2.39996 + b.seed) % (Math.PI * 2)) - Math.PI)
    b.ry += wrapAngle(want - b.ry) * Math.min(1, dt * 3)
    // 走一小步（贴家点 0.35 m 内来回）
    const tx = b.lx + Math.sin(want) * 0.18
    const tz = b.lz + Math.cos(want) * 0.18
    b.x += (tx - b.x) * Math.min(1, dt * 0.8)
    b.z += (tz - b.z) * Math.min(1, dt * 0.8)
    const y = floorAt(b.x, b.z)
    const bob = Math.abs(Math.sin(b.t * 5.2)) * 0.008
    pose(b, b.x, y + bob, b.z, b.ry, peck * 0.55, 0, 1, 0)
  }

  const flyStep = (b: Bird, i: number, dt: number) => {
    const { phase, u } = pigeonPhase(f.t - (i % 4) * 0.06)
    const W = PIGEON.loopW
    const aLoop = (t: number) => b.a0 + W * t
    let x: number
    let y: number
    let z: number
    let fold = 0
    let flap = 0
    const gy0 = floorAt(b.ox, b.oz)
    const gy1 = floorAt(b.lx, b.lz)
    if (phase === 'up') {
      // 斜着冲上去，接进盘旋圈的入口
      const ex = lcx + Math.cos(aLoop(0)) * b.r
      const ez = lcz + Math.sin(aLoop(0)) * b.r
      const k = ease(u)
      x = b.ox + (ex - b.ox) * k
      z = b.oz + (ez - b.oz) * k
      y = gy0 + b.h * (1 - (1 - u) * (1 - u))
      fold = Math.max(0, 1 - u * 6)
      flap = Math.sin(f.t * 30 + i) * 1.05
    } else if (phase === 'loop') {
      const a = aLoop(u * PIGEON.loopS)
      x = lcx + Math.cos(a) * b.r
      z = lcz + Math.sin(a) * b.r
      y = gy0 + b.h + Math.sin(u * Math.PI * 2 + i) * 0.35
      // 扑几下、滑一段
      const glide = Math.sin(f.t * 1.7 + i * 0.8) > 0.35
      flap = glide ? 0.18 + Math.sin(f.t * 3 + i) * 0.05 : Math.sin(f.t * 19 + i) * 0.75
    } else {
      // 从圈出口滑下来，落地前扑几下刹车
      const a = aLoop(PIGEON.loopS)
      const sx = lcx + Math.cos(a) * b.r
      const sz = lcz + Math.sin(a) * b.r
      const k = ease(u)
      x = sx + (b.lx - sx) * k
      z = sz + (b.lz - sz) * k
      const hy = gy0 + b.h
      y = gy1 + (hy - gy1) * (1 - k) * (1 - k * 0.15)
      if (u < 0.6) flap = 0.22 + Math.sin(f.t * 4 + i) * 0.06
      else flap = Math.sin(f.t * 24 + i) * 0.9
      fold = u > 0.94 ? (u - 0.94) / 0.06 : 0
      if (u >= 1) y = gy1
    }
    // 朝飞行方向，抬头 / 俯冲随竖直速度
    const dx = x - b.px
    const dz = z - b.pz
    const dy = y - b.py
    const hs = Math.hypot(dx, dz)
    if (hs > 1e-4) b.fy += wrapAngle(Math.atan2(dx, dz) - b.fy) * Math.min(1, dt * 10)
    const pitchWant = hs > 1e-4 ? -Math.atan2(dy, hs) * 0.6 : 0
    b.pitch += (pitchWant - b.pitch) * Math.min(1, dt * 8)
    const bank = phase === 'loop' ? -0.35 : 0
    b.px = x
    b.py = y
    b.pz = z
    pose(b, x, y, z, b.fy, b.pitch, bank, fold, flap)
  }

  return {
    x: cx,
    z: cz,
    triangles: tris,
    get flying() {
      return f.flying
    },
    state: f,
    step(dt, px, pz, speed, running, show) {
      if (show !== shown) {
        shown = show
        setShow(show)
      }
      let dmin = Infinity
      if (!f.flying) for (const b of birds) dmin = Math.min(dmin, Math.hypot(px - b.x, pz - b.z))
      const was = f.flying
      const go = stepFlock(f, dt, show && pigeonStartle(dmin, speed, running))
      if (go) launch(px, pz)
      if (was && !f.flying)
        for (const b of birds) {
          // 落地：从落点、按落地朝向接着踱步
          b.x = b.lx
          b.z = b.lz
          b.ry = b.fy
        }
      if (!show) return
      if (f.flying) birds.forEach((b, i) => flyStep(b, i, dt))
      else for (const b of birds) groundStep(b, dt)
    },
    startle() {
      if (!f.flying) {
        f.flying = true
        f.t = 0
        f.flights++
        launch(cx + 3, cz + 3)
      }
    },
    reset() {
      f.flying = false
      f.t = 0
      f.cool = 0
      for (const b of birds) {
        b.x = b.lx = b.ox = b.hx
        b.z = b.lz = b.oz = b.hz
      }
    },
  }

  /** 起飞：记起点，盘旋中心偏离玩家 2 m，落点在家点 0.5 m 内抖一下。 */
  function launch(px: number, pz: number): void {
    const d = Math.hypot(cx - px, cz - pz) || 1
    lcx = cx + ((cx - px) / d) * 2
    lcz = cz + ((cz - pz) / d) * 2
    const jr = rng(opt.seed + f.flights * 131)
    for (const b of birds) {
      b.ox = b.x
      b.oz = b.z
      b.px = b.x
      b.py = floorAt(b.x, b.z)
      b.pz = b.z
      b.fy = b.ry
      b.pitch = 0
      b.a0 = Math.atan2(b.z - lcz, b.x - lcx)
      let lx = b.hx
      let lz = b.hz
      for (let k = 0; k < 6; k++) {
        const x = b.hx + (jr() - 0.5) * 1.0
        const z = b.hz + (jr() - 0.5) * 1.0
        if (!isWater(x, z) && walkable(x, z, 0.12, opt.extra)) {
          lx = x
          lz = z
          break
        }
      }
      b.lx = lx
      b.lz = lz
    }
  }
}
