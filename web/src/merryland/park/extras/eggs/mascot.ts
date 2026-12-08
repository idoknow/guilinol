/**
 * 彩蛋 1 · 吉祥物偶遇（L1）：一只可互动的皮索在园路上随机巡游；走近停下挥手，F 击掌（撒彩纸），再 F 合影。
 *
 * - 几何直接复用 life/mesh.ts 的 mascotGeometry()（只读引用），按肢码拆成 5 件，CPU 摆姿态进合批器。
 * - 合影走 player.enterPhoto（与合影点同一套镜头；退出由 PlaySession 的 F / Esc / 走动处理）。
 * - 声音（eggs/audio.ts）：击掌「啪」与彩纸迸出同帧；合影快门与切进合影镜头同帧。
 */
import * as THREE from 'three'
import { mascotGeometry } from '../../life/mesh.ts'
import { floorAt, isWater, walkable } from '../../../collision.ts'
import type { PathQuery } from '../../core/types.ts'
import type { PhotoFrame } from '../../play/photo.ts'
import type { Batch, Piece } from './batch.ts'
import { MASCOT_RULE, faceYaw, mascotBrain, mascotPose, mascotPrompt, pressMascot, rng, stepMascot, wrapAngle, type MascotBrain } from './logic.ts'
import type { EggSound } from './audio.ts'

/** 真实玩家对象（park/player.ts ParkPlayer）上本插件用到的部分；宿主类型只给了 GamePlayer，运行期按需探测。 */
export interface EggPlayer {
  readonly x: number
  readonly z: number
  readonly yaw?: number
  readonly heading?: number
  readonly photoActive?: boolean
  readonly camera?: THREE.PerspectiveCamera
  enterPhoto?(frame: PhotoFrame): void
  exitPhoto?(): void
}

const STRIDE_HZ = 0.62
const CONFETTI = 14
const CONFETTI_COLORS = [0xff5a5f, 0xffd35a, 0x58c4ff, 0x8be07a, 0xff9ad5, 0xffffff]

interface Limb {
  readonly piece: Piece
  readonly pivot: THREE.Vector3
  readonly code: number
}

function splitMascot(batch: Batch): { body: Piece; limbs: Limb[]; tris: number } {
  const g = mascotGeometry()
  const P = g.attributes.position
  const N = g.attributes.normal
  const C = g.attributes.color
  const L = g.attributes.aLimb
  const buckets = new Map<number, { p: number[]; n: number[]; c: number[]; pivot: THREE.Vector3 }>()
  for (let i = 0; i < P.count; i++) {
    const code = Math.floor((L.getW(i) + 0.5) / 10)
    let b = buckets.get(code)
    if (!b) {
      b = { p: [], n: [], c: [], pivot: new THREE.Vector3(L.getX(i), L.getY(i), L.getZ(i)) }
      buckets.set(code, b)
    }
    b.p.push(P.getX(i) - b.pivot.x, P.getY(i) - b.pivot.y, P.getZ(i) - b.pivot.z)
    b.n.push(N.getX(i), N.getY(i), N.getZ(i))
    b.c.push(C.getX(i), C.getY(i), C.getZ(i))
  }
  const tris = P.count / 3
  g.dispose()
  const make = (b: { p: number[]; n: number[]; c: number[] }) => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(b.c, 3))
    const piece = batch.add(geo)
    geo.dispose()
    return piece
  }
  let body: Piece | null = null
  const limbs: Limb[] = []
  for (const [code, b] of [...buckets.entries()].sort((a, c) => a[0] - c[0])) {
    if (code === 0) body = make(b)
    else limbs.push({ piece: make(b), pivot: b.pivot, code })
  }
  return { body: body!, limbs, tris }
}

export interface MascotEgg {
  readonly brain: MascotBrain
  readonly pos: { x: number; z: number; ry: number }
  readonly triangles: number
  hud(): { prompt: string; act: string } | null
  interact(): boolean
  /** 本插件发起的合影进行中（F 交给 PlaySession 退出）。 */
  readonly photo: boolean
  step(dt: number, show: number): void
  takeToast(): string | null
  /** 调试：瞬移到 (x, z) 附近的园路。 */
  warp(x: number, z: number): void
  reset(): void
}

export function createMascotEgg(batch: Batch, o: { player: EggPlayer; paths: PathQuery | null; blocked: () => boolean; seed: number; home: { x: number; z: number }; sound?: EggSound }): MascotEgg {
  const { body, limbs, tris } = splitMascot(batch)
  const confetti: Piece[] = []
  const cv: { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number }[] = []
  for (let i = 0; i < CONFETTI; i++) {
    const geo = new THREE.PlaneGeometry(0.11, 0.07)
    const c = new THREE.Color(CONFETTI_COLORS[i % CONFETTI_COLORS.length]!)
    const col = new Float32Array(geo.attributes.position.count * 3)
    for (let k = 0; k < col.length; k += 3) col.set([c.r, c.g, c.b], k)
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    // 双面：再贴一张反面
    const back = geo.clone().rotateY(Math.PI)
    const both = new THREE.BufferGeometry()
    const a = geo.toNonIndexed()
    const b = back.toNonIndexed()
    for (const k of ['position', 'normal', 'color'] as const) {
      const arr = new Float32Array(a.attributes[k]!.array.length + b.attributes[k]!.array.length)
      arr.set(a.attributes[k]!.array as Float32Array, 0)
      arr.set(b.attributes[k]!.array as Float32Array, a.attributes[k]!.array.length)
      both.setAttribute(k, new THREE.BufferAttribute(arr, 3))
    }
    const piece = batch.add(both)
    piece.show = false
    confetti.push(piece)
    cv.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0 })
    for (const g of [geo, back, a, b, both]) g.dispose()
  }

  const r = rng(o.seed)
  const brain = mascotBrain()
  const pos = { x: o.home.x, z: o.home.z, ry: 0 }
  let route: readonly (readonly [number, number])[] = []
  let leg = 0
  let wait = 0
  let stride = 0
  let walking = false
  let confT = -1
  let toast: string | null = null
  let photoMine = false
  const P = o.player

  const m = new THREE.Matrix4()
  const mm = new THREE.Matrix4()
  const rot = new THREE.Matrix4()
  const rz = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const one = new THREE.Vector3(1, 1, 1)
  const v = new THREE.Vector3()

  const snap = (x: number, z: number) => {
    const hit = o.paths?.nearest(x, z, 60)
    if (!hit || !o.paths) return { x, z }
    const p = o.paths.pointAt(hit.edge, hit.s)
    return { x: p.x, z: p.z }
  }

  function pickRoute(): void {
    route = []
    leg = 0
    const paths = o.paths
    if (!paths) return
    const nodes = paths.graph.nodes
    for (let tries = 0; tries < 12; tries++) {
      let tx: number
      let tz: number
      if (r() < 0.55) {
        // 偏向玩家附近：25–80 m 的环带里随机取一点，再吸到最近园路。
        const a = r() * Math.PI * 2
        const d = 25 + r() * 55
        const s = snap(P.x + Math.cos(a) * d, P.z + Math.sin(a) * d)
        tx = s.x
        tz = s.z
      } else {
        const n = nodes[Math.floor(r() * nodes.length)]!
        if (n.kind === 'pier' || n.kind === 'bus' || n.kind === 'entrance' || n.kind === 'gate') continue
        tx = n.x
        tz = n.z
      }
      const d = Math.hypot(tx - pos.x, tz - pos.z)
      if (d < 15 || d > 220) continue
      const rt = paths.route([pos.x, pos.z], [tx, tz], ['ferry', 'queue', 'stairs'])
      if (!rt || rt.points.length < 2) continue
      route = rt.points as readonly (readonly [number, number])[]
      return
    }
  }

  function walk(dt: number): void {
    walking = false
    if (wait > 0) {
      wait -= dt
      return
    }
    if (leg >= route.length) {
      pickRoute()
      wait = route.length ? 0.6 + r() * 2.5 : 3
      return
    }
    const [tx, tz] = route[leg]!
    const dx = tx - pos.x
    const dz = tz - pos.z
    const d = Math.hypot(dx, dz)
    const stepM = MASCOT_RULE.speed * dt
    if (d <= stepM) {
      pos.x = tx
      pos.z = tz
      leg++
      return
    }
    pos.x += (dx / d) * stepM
    pos.z += (dz / d) * stepM
    turnTo(faceYaw(dx, dz), dt, 6)
    walking = true
    stride += dt * STRIDE_HZ * Math.PI * 2
  }

  function turnTo(target: number, dt: number, rate: number): void {
    pos.ry = wrapAngle(pos.ry + wrapAngle(target - pos.ry) * Math.min(1, dt * rate))
  }

  /** 合影站位：玩家镜头右侧 1.2 m，面向镜头；那边是水 / 障碍就站左侧。 */
  function photoSpot(yaw: number): { x: number; z: number } {
    for (const side of [1, -1]) {
      const x = P.x + Math.cos(yaw) * 1.2 * side
      const z = P.z - Math.sin(yaw) * 1.2 * side
      if (!isWater(x, z) && walkable(x, z, 0.3)) return { x, z }
    }
    return { x: P.x + Math.cos(yaw) * 1.2, z: P.z - Math.sin(yaw) * 1.2 }
  }

  function burst(): void {
    confT = 0
    // 两手相碰处：皮索与玩家连线中点、1.9 m 高。
    const hx = (pos.x + P.x) / 2
    const hz = (pos.z + P.z) / 2
    const y = floorAt(hx, hz) + 1.9
    for (let i = 0; i < CONFETTI; i++) {
      const a = r() * Math.PI * 2
      const s = 1.2 + r() * 1.8
      cv[i] = { x: hx, y, z: hz, vx: Math.cos(a) * s, vy: 2.2 + r() * 2.4, vz: Math.sin(a) * s, spin: (r() - 0.5) * 14 }
      confetti[i]!.show = true
    }
  }

  function pose(show: number): void {
    const visible = show > 0
    body.show = visible
    for (const l of limbs) l.piece.show = visible
    if (!visible) return
    const ps = mascotPose(brain.mode, brain.t, walking, stride)
    const y = floorAt(pos.x, pos.z) + ps.bob
    q.setFromAxisAngle(v.set(0, 1, 0), pos.ry)
    m.compose(v.set(pos.x, y, pos.z), q, one)
    body.place(m)
    for (const l of limbs) {
      if (l.code === 1) rot.makeRotationX(ps.leg)
      else if (l.code === 2) rot.makeRotationX(-ps.leg)
      else if (l.code === 3) rot.multiplyMatrices(rz.makeRotationZ(ps.armRUp), mm.makeRotationX(ps.armR))
      else rot.multiplyMatrices(rz.makeRotationZ(ps.armLUp), mm.makeRotationX(ps.armL))
      mm.makeTranslation(l.pivot.x, l.pivot.y, l.pivot.z)
      l.piece.place(mm.premultiply(m).multiply(rot))
    }
  }

  function stepConfetti(dt: number): void {
    if (confT < 0) return
    confT += dt
    const done = confT > 2.2
    for (let i = 0; i < CONFETTI; i++) {
      const c = cv[i]!
      const p = confetti[i]!
      if (done) {
        p.show = false
        continue
      }
      c.vy -= 6.5 * dt
      // 空气阻力：纸片飘
      const drag = Math.exp(-2.2 * dt)
      c.vx *= drag
      c.vz *= drag
      c.vy = Math.max(c.vy * drag, -1.1)
      c.x += c.vx * dt
      c.y += c.vy * dt
      c.z += c.vz * dt
      const ground = floorAt(c.x, c.z) + 0.03
      if (c.y < ground) c.y = ground
      q.setFromEuler(e.set(confT * c.spin, confT * c.spin * 0.7 + i, 0.4 * i))
      m.compose(v.set(c.x, c.y, c.z), q, one)
      p.place(m)
    }
    if (done) confT = -1
  }

  // 出生点：家附近的园路。
  const s0 = snap(o.home.x, o.home.z)
  pos.x = s0.x
  pos.z = s0.z

  return {
    brain,
    pos,
    triangles: tris,
    get photo() {
      return photoMine && !!P.photoActive
    },
    hud() {
      return mascotPrompt(brain)
    },
    interact() {
      const got = pressMascot(brain)
      if (got === 'five') {
        // 两手相碰：彩纸迸出 + 「啪」同帧
        burst()
        o.sound?.clap(Math.hypot(P.x - pos.x, P.z - pos.z))
        toast = '和皮索击了个掌！再按 F 合个影'
        return true
      }
      if (got === 'photo') {
        if (!P.enterPhoto) {
          brain.mode = 'bye'
          return true
        }
        const yaw = P.yaw ?? pos.ry
        const spot = photoSpot(yaw)
        pos.x = spot.x
        pos.z = spot.z
        pos.ry = yaw
        P.enterPhoto({ yaw, pitch: 0.12, boom: 4.6, center: yaw, heading: yaw, free: true })
        // 切进合影镜头这一帧按快门
        o.sound?.shutter()
        photoMine = true
        return true
      }
      return false
    },
    step(dt, show) {
      const dist = Math.hypot(P.x - pos.x, P.z - pos.z)
      const photo = photoMine && !!P.photoActive
      if (photoMine && !P.photoActive) photoMine = false
      stepMascot(brain, { dt, dist, blocked: o.blocked() && !photo, photo })
      if (brain.mode === 'roam') walk(dt)
      else {
        walking = false
        if (brain.mode !== 'photo') turnTo(faceYaw(P.x - pos.x, P.z - pos.z), dt, 5)
      }
      stepConfetti(dt)
      pose(show)
    },
    takeToast() {
      const s = toast
      toast = null
      return s
    },
    warp(x, z) {
      const s = snap(x, z)
      pos.x = s.x
      pos.z = s.z
      route = []
      leg = 0
      wait = 0
    },
    reset() {
      if (photoMine && P.photoActive) P.exitPhoto?.()
      photoMine = false
      brain.mode = 'roam'
      brain.t = 0
      brain.cool = 0
      confT = -1
      for (const c of confetti) c.show = false
      route = []
      leg = 0
      const s = snap(o.home.x, o.home.z)
      pos.x = s.x
      pos.z = s.z
    },
  }
}

