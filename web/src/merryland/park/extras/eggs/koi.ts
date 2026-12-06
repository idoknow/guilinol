/**
 * 彩蛋 3 · 锦鲤喂食（L1）：中华区湖岸一个小木台 + 投食机。平时锦鲤在台前水面慢游；
 * 走到投食机前按 F，鱼食抛进水里、水面起涟漪，锦鲤聚过来抢食，九秒后散开。
 * 声音（eggs/audio.ts）：头一粒鱼食落水那一帧「扑通」，头一条锦鲤咬上饵（抢食姿态）那一帧一阵水花；每次投喂各一声。
 */
import * as THREE from 'three'
import { floorAt, isWater } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import { WATER_Y } from '../../terrain.ts'
import { kitPiece, type Batch, type Piece } from './batch.ts'
import { KOI, faceYaw, koiFeedSlot, rng, wrapAngle, type EggTier } from './logic.ts'
import type { EggSound } from './audio.ts'

const WOOD = 0xa8754a
const WOOD_D = 0x7a5235
const RED = 0xc8323a
const GOLD = 0xe0b54a
const KOI_SKINS: readonly (readonly [number, number])[] = [
  [0xf6f1e8, 0xe2452f], // 红白
  [0xf2a93b, 0xf6d36b], // 黄金
  [0xf6f1e8, 0x222222], // 白写
  [0xe8582e, 0xf6f1e8], // 绯
  [0xf6f1e8, 0xf08a2c], // 橙白
]

export interface KoiEgg {
  readonly x: number
  readonly z: number
  /** 木台 rotation.y（局部 +z 朝水）。 */
  readonly ry: number
  /** 投食机位置（F 判定用）。 */
  readonly feeder: { readonly x: number; readonly z: number }
  readonly triangles: number
  readonly feeding: boolean
  step(dt: number, show: boolean): void
  /** F：投喂；冷却中返回 false。 */
  feed(): boolean
  reset(): void
}

/** 岸边朝水的方向（16 向扫描，取水面最连贯的一向）。 */
export function waterDir(x: number, z: number): number {
  let best = 0
  let bestN = -1
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2
    let n = 0
    for (const r of [3, 5, 7, 9, 11, 13]) if (isWater(x + Math.cos(a) * r, z + Math.sin(a) * r)) n++
    if (n > bestN) {
      bestN = n
      best = a
    }
  }
  return best
}

/** 从 (x, z) 沿 a 向找第一个水面点，退回岸上 0.5 m；16 m 内没水就原地。 */
export function shoreSnap(x: number, z: number, a: number): { x: number; z: number } {
  const dx = Math.cos(a)
  const dz = Math.sin(a)
  for (let d = 0; d <= 16; d += 0.25) if (isWater(x + dx * d, z + dz * d)) return { x: x + dx * (d - 0.5), z: z + dz * (d - 0.5) }
  return { x, z }
}

interface Fish {
  readonly body: Piece
  readonly tail: Piece
  x: number
  z: number
  ry: number
  tx: number
  tz: number
  phase: number
  speed: number
}

export function createKoiEgg(batch: Batch, opt: { spot: { x: number; z: number }; tier: EggTier; extra: MldObstacle[]; seed: number; sound?: EggSound; ear?: { readonly x: number; readonly z: number } }): KoiEgg {
  const lo = opt.tier === 'mobile'
  const r = rng(opt.seed)
  const a = waterDir(opt.spot.x, opt.spot.z)
  const dx = Math.cos(a)
  const dz = Math.sin(a)
  // 木台贴到岸线：台板前沿悬出水面约 1 m
  const at = shoreSnap(opt.spot.x, opt.spot.z, a)
  const o = { ...opt, x: at.x, z: at.z }
  const ry = faceYaw(dx, dz)
  const gy = floorAt(o.x, o.z)
  const W = new THREE.Matrix4().compose(new THREE.Vector3(o.x, gy, o.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1))

  // ── 木台 + 栏杆 + 投食机（局部 +z 朝水） ──
  const deck = kitPiece(batch, k => {
    k.block(WOOD, 2.8, 0.14, 1.9, 0, -0.04, 0.6)
    // 桩脚往下扎进水 / 岸，顶面藏在台板下
    for (const sx of [-1, 1]) for (const sz of [0, 1]) k.block(WOOD_D, 0.14, 1.56, 0.14, sx * 1.3, -1.6, -0.25 + sz * 1.7)
    // 临水栏杆（留中间投喂口）
    for (const sx of [-1, 1]) {
      k.box(WOOD_D, 0.9, 0.08, 0.08, sx * 0.9, 0.95, 1.5)
      k.box(WOOD_D, 0.9, 0.06, 0.06, sx * 0.9, 0.55, 1.5)
      for (const px of [0.45, 1.35]) k.block(WOOD_D, 0.09, 1.0, 0.09, sx * px, 0.08, 1.5)
    }
    // 投食机：红柜 + 小坡顶 + 金投币口
    const f = k.at(0.95, 0.1, 0.9)
    f.block(WOOD_D, 0.16, 0.7, 0.16, 0, 0, 0)
    f.block(RED, 0.5, 0.55, 0.42, 0, 0.7, 0)
    f.box(RED, 0.6, 0.06, 0.52, 0, 1.3, 0)
    f.cone(GOLD, 0.36, 0.22, 4, 0, 1.33, 0, Math.PI / 4, 1, 0.85)
    // 投币口 / 招牌朝岸上的玩家（−z）
    f.box(GOLD, 0.16, 0.05, 0.02, 0, 1.02, -0.22)
    f.box(0xf6e3b0, 0.34, 0.2, 0.02, 0, 0.82, -0.22)
  })
  deck.place(W)
  // 投食机局部 (0.95, 0.9) → 园区（rotation.y = ry）
  const feeder = { x: o.x + 0.95 * Math.cos(ry) + 0.9 * Math.sin(ry), z: o.z - 0.95 * Math.sin(ry) + 0.9 * Math.cos(ry) }
  o.extra.push({ kind: 'circle', x: feeder.x, z: feeder.z, r: 0.35, label: 'eggs:koi-feeder' })

  // 鱼群中心 / 饵点
  const cx = o.x + dx * 8
  const cz = o.z + dz * 8
  const drop = { x: o.x + dx * KOI.dropM, z: o.z + dz * KOI.dropM }
  const wy = WATER_Y

  const fishGeo = (skin: readonly [number, number], i: number) =>
    kitPiece(batch, k => {
      k.ball(skin[0], 1, 0, 0, 0, lo ? 6 : 8, lo ? 4 : 5, 0.075, 0.11, 0.3)
      if (!lo || i % 2 === 0) k.ball(skin[1], 1, 0, 0.035, 0.06 - (i % 3) * 0.05, lo ? 5 : 6, 3, 0.05, 0.08, 0.14)
      k.box(skin[1], 0.015, 0.06, 0.14, 0, 0.07, -0.02)
    })
  const tailGeo = (skin: readonly [number, number]) =>
    kitPiece(batch, k => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.11, 0.01, -0.2, -0.11, 0.01, -0.2, 0, 0, 0, -0.11, 0.01, -0.2, 0.11, 0.01, -0.2], 3))
      g.computeVertexNormals()
      k.geo(skin[0], g)
    })

  const fish: Fish[] = []
  for (let i = 0; i < KOI.count[o.tier]; i++) {
    const skin = KOI_SKINS[i % KOI_SKINS.length]!
    const s = 0.8 + r() * 0.5
    const f: Fish = { body: fishGeo(skin, i), tail: tailGeo(skin), x: cx, z: cz, ry: r() * Math.PI * 2, tx: cx, tz: cz, phase: r() * 10, speed: KOI.speed * s }
    pickIdle(f)
    f.x = f.tx
    f.z = f.tz
    pickIdle(f)
    fish.push(f)
  }

  // 鱼食 + 涟漪
  const PELLETS = lo ? 4 : 6
  const pellets: { p: Piece; x: number; y: number; z: number; vx: number; vy: number; vz: number; live: boolean }[] = []
  for (let i = 0; i < PELLETS; i++) {
    const p = kitPiece(batch, k => k.ball(0x8a5a2b, 0.045, 0, 0, 0, 5, 3))
    p.show = false
    pellets.push({ p, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, live: false })
  }
  const RIPPLES = lo ? 2 : 3
  const ripples: { p: Piece; x: number; z: number; t: number }[] = []
  for (let i = 0; i < RIPPLES; i++) {
    const p = kitPiece(batch, k => k.geo(0xe4f4ff, new THREE.RingGeometry(0.86, 1, lo ? 12 : 18).rotateX(-Math.PI / 2)))
    p.show = false
    ripples.push({ p, x: 0, z: 0, t: -1 })
  }

  let feedT = -1
  /** 本次投喂已响过「扑通」/ 水花（每次投喂各一声）。 */
  let plopped = true
  let splashed = true
  const ear = (x: number, z: number) => (opt.ear ? Math.hypot(opt.ear.x - x, opt.ear.z - z) : 0)
  let cd = 0
  let ripNext = 0
  let time = 0
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const v = new THREE.Vector3()
  const sv = new THREE.Vector3()
  // 鱼按园区夸张比例放大（≈ 1 m 长），远看也认得出
  const KOI_S = new THREE.Vector3(1.7, 1.7, 1.7)
  const tm = new THREE.Matrix4()
  const tr = new THREE.Matrix4()

  function pickIdle(f: Fish): void {
    for (let t = 0; t < 8; t++) {
      const ang = a + (r() - 0.5) * 2.2
      const d = KOI.rMin + r() * (KOI.rMax - KOI.rMin)
      const x = o.x + Math.cos(ang) * d
      const z = o.z + Math.sin(ang) * d
      if (isWater(x, z) && isWater(x + 1.2, z) && isWater(x - 1.2, z) && isWater(x, z + 1.2) && isWater(x, z - 1.2)) {
        f.tx = x
        f.tz = z
        return
      }
    }
    f.tx = cx
    f.tz = cz
  }

  function ripple(x: number, z: number): void {
    const rp = ripples[ripNext++ % RIPPLES]!
    rp.x = x
    rp.z = z
    rp.t = 0
  }

  let tris = deck.triangles
  for (const f of fish) tris += f.body.triangles + f.tail.triangles
  for (const p of pellets) tris += p.p.triangles
  for (const rp of ripples) tris += rp.p.triangles

  return {
    x: o.x,
    z: o.z,
    ry,
    feeder,
    triangles: tris,
    get feeding() {
      return feedT >= 0
    },
    feed() {
      if (cd > 0) return false
      cd = KOI.cooldownS
      feedT = 0
      plopped = false
      splashed = false
      // 从投食口抛出：落点在饵点 ±0.6 m
      const sx = feeder.x + dx * 0.3
      const sz = feeder.z + dz * 0.3
      const sy = floorAt(feeder.x, feeder.z) + 1.1
      for (const p of pellets) {
        const tx = drop.x + (r() - 0.5) * 1.2
        const tz = drop.z + (r() - 0.5) * 1.2
        const T = 0.7 + r() * 0.25
        p.x = sx
        p.y = sy
        p.z = sz
        p.vx = (tx - sx) / T
        p.vz = (tz - sz) / T
        p.vy = (wy - sy + 0.5 * 9.8 * T * T) / T
        p.live = true
        p.p.show = true
      }
      return true
    },
    step(dt, show) {
      time += dt
      cd = Math.max(0, cd - dt)
      if (feedT >= 0) {
        feedT += dt
        if (feedT > KOI.feedS) {
          feedT = -1
          for (const f of fish) pickIdle(f)
        }
      }
      // 鱼食抛物线 → 落水起涟漪
      for (const p of pellets) {
        if (!p.live) continue
        p.vy -= 9.8 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.z += p.vz * dt
        p.p.show = show
        if (p.y <= wy) {
          p.live = false
          p.p.show = false
          if (!plopped) {
            // 头一粒落水（鱼食消失）这一帧「扑通」
            plopped = true
            opt.sound?.plop(ear(p.x, p.z))
          }
          if (r() < 0.6) ripple(p.x, p.z)
        } else if (show) {
          m.makeTranslation(p.x, p.y, p.z)
          p.p.place(m)
        }
      }
      for (const rp of ripples) {
        if (rp.t < 0) {
          rp.p.show = false
          continue
        }
        rp.t += dt
        if (rp.t > 1.4) {
          rp.t = -1
          rp.p.show = false
          continue
        }
        rp.p.show = show
        const s = 0.15 + rp.t * 0.75
        m.compose(v.set(rp.x, wy + 0.025, rp.z), q.identity(), sv.set(s, 1, s))
        rp.p.place(m)
      }
      // 鱼
      const n = fish.length
      fish.forEach((f, i) => {
        let tx = f.tx
        let tz = f.tz
        let sp = f.speed
        if (feedT >= 0 && feedT > 0.4) {
          const slot = koiFeedSlot(i, n, drop.x, drop.z, time)
          tx = slot.x
          tz = slot.z
          sp = KOI.feedSpeed
        }
        const ddx = tx - f.x
        const ddz = tz - f.z
        const d = Math.hypot(ddx, ddz)
        if (feedT < 0 && d < 0.6) pickIdle(f)
        if (!splashed && feedT > 0.4 && d < 0.5) {
          // 头一条咬上饵（下面同帧切抢食姿态）：一阵水花
          splashed = true
          opt.sound?.splash(ear(f.x, f.z))
        }
        const want = faceYaw(ddx, ddz)
        const turn = wrapAngle(want - f.ry)
        f.ry = wrapAngle(f.ry + Math.max(-2.2 * dt, Math.min(2.2 * dt, turn)))
        const go = d < 0.15 ? 0 : sp * Math.max(0.25, Math.cos(turn))
        const nx = f.x + Math.sin(f.ry) * go * dt
        const nz = f.z + Math.cos(f.ry) * go * dt
        if (isWater(nx, nz)) {
          f.x = nx
          f.z = nz
        } else pickIdle(f)
        f.phase += dt * (3 + go * 4)
        f.body.show = show
        f.tail.show = show
        if (!show) return
        const eat = feedT >= 0 && d < 0.5
        const pitch = eat ? -0.35 + 0.12 * Math.sin(time * 9 + i) : 0
        const y = wy + (eat ? 0.06 : 0.01 + 0.015 * Math.sin(f.phase * 0.5))
        q.setFromEuler(e.set(pitch, f.ry + 0.12 * Math.sin(f.phase), 0, 'YXZ'))
        m.compose(v.set(f.x, y, f.z), q, KOI_S)
        f.body.place(m)
        tm.makeTranslation(0, 0, -0.27).multiply(tr.makeRotationY(0.5 * Math.sin(f.phase * 1.3)))
        f.tail.place(tm.premultiply(m))
      })
      deck.show = show
    },
    reset() {
      feedT = -1
      plopped = splashed = true
      cd = 0
      for (const p of pellets) {
        p.live = false
        p.p.show = false
      }
      for (const rp of ripples) rp.t = -1
    },
  }
}
