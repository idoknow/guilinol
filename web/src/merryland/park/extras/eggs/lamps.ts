/**
 * 彩蛋 7 · 糖果灯杆（L1）：梦幻主路像素站前一段，南侧一排粉白螺纹糖果灯杆。
 * 夜里玩家走过，由近及远一盏接一盏亮起，亮几秒再按同样顺序熄掉；白天不触发。
 *
 * 杆身 + 不亮的灯球进第一批合批网格；亮着的灯球另进一份夜灯合批（顶点色 × 自发光，强度随 env.night，无实时光源），
 * 一盏都不亮时整份隐藏 = 0 DC，亮灯那几秒 +1 DC。
 */
import * as THREE from 'three'
import { floorAt, insideObstacle, isWater } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import { kitPiece, type Batch, type Piece } from './batch.ts'
import { LAMP, LAMP_LINE, lampLit, lampPosts, lampRun, stepLamps, type EggTier, type LampPost, type LampRun } from './logic.ts'

const PINK = 0xf27aa6
const CREAM = 0xfff3ea
const MINT = 0x8fd8c4
/** 不亮：磨砂糖球；亮：暖蜜糖色（夜灯材质里 = 自发光色，偏暖不发白）。 */
const GLOBE_OFF = 0xf6dce6
const GLOBE_ON = 0xffbe78

const POLE_H = 2.35
const GLOBE_Y = POLE_H + 0.2
const GLOBE_R = 0.2

interface Post extends LampPost {
  readonly pole: Piece
  readonly off: Piece
  readonly on: Piece
}

export interface LampsEgg {
  readonly posts: readonly LampPost[]
  readonly triangles: number
  /** 夜灯槽合批（index.ts 挂进 group）。 */
  readonly glow: Batch
  readonly run: LampRun
  /** 此刻亮着几盏。 */
  readonly lit: number
  step(dt: number, px: number, pz: number, night: number, show: boolean): void
  /** 验收探针：从第 i0 盏开始亮一轮（不看昼夜）。 */
  fire(i0?: number): void
  reset(): void
}

export function createLampsEgg(batch: Batch, glow: Batch, opt: { tier: EggTier; extra: MldObstacle[] }): LampsEgg {
  const lo = opt.tier === 'mobile'
  const n = LAMP.count[opt.tier]
  const seg = lo ? 5 : 6
  const raw = lampPosts(LAMP_LINE, n, LAMP.offsetM)

  // 运行时让位：压到园景件（灯 / 长椅 / 垃圾桶…）就沿排向前后挪，最多 1.2 m
  const placed: LampPost[] = raw.map((p, i) => {
    const prev = raw[Math.max(0, i - 1)]!
    const next = raw[Math.min(raw.length - 1, i + 1)]!
    const tx = next.x - prev.x
    const tz = next.z - prev.z
    const tl = Math.hypot(tx, tz) || 1
    for (const d of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2]) {
      const x = p.x + (tx / tl) * d
      const z = p.z + (tz / tl) * d
      if (!isWater(x, z) && !insideObstacle(x, z, 0.55, opt.extra)) return { x, z, ry: p.ry }
    }
    return p
  })

  const posts: Post[] = placed.map(p => {
    const W = new THREE.Matrix4().compose(
      new THREE.Vector3(p.x, floorAt(p.x, p.z), p.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.ry),
      new THREE.Vector3(1, 1, 1),
    )
    const pole = kitPiece(batch, k => {
      // 座：奶白圆台 + 薄荷圈
      k.cyl(CREAM, 0.19, 0.15, 0.2, seg, 0, 0, 0)
      k.cyl(MINT, 0.12, 0.12, 0.06, seg, 0, 0.2, 0, 0, 0, 0, true)
      // 杆：粉白相间的糖果节，每节略错开转角像拧过的糖
      const N = lo ? 4 : 6
      const h = (POLE_H - 0.26) / N
      for (let i = 0; i < N; i++) k.cyl(i % 2 ? CREAM : PINK, 0.055, 0.055, h, seg, 0, 0.26 + i * h, 0, (i * Math.PI) / seg, 0, 0, true)
      // 托：粉色小碗 + 薄荷领口
      k.cyl(PINK, 0.06, 0.13, 0.1, seg, 0, POLE_H - 0.02, 0, 0, 0, 0, true)
      k.cyl(MINT, 0.13, 0.13, 0.03, seg, 0, POLE_H + 0.07, 0)
      // 顶：糖球上的小奶油尖
      k.cone(CREAM, 0.06, 0.12, seg, 0, GLOBE_Y + GLOBE_R * 0.9, 0)
    })
    pole.place(W)
    const globe = (c: number, b: Batch) => kitPiece(b, k => k.ball(c, GLOBE_R, 0, GLOBE_Y, 0, lo ? 6 : 8, lo ? 4 : 6))
    const off = globe(GLOBE_OFF, batch)
    off.place(W)
    const on = globe(GLOBE_ON, glow)
    on.place(W)
    on.show = false
    opt.extra.push({ kind: 'circle', x: p.x, z: p.z, r: 0.2, label: 'eggs:candy-lamp' })
    return { ...p, pole, off, on }
  })
  let tris = 0
  for (const p of posts) tris += p.pole.triangles + p.off.triangles

  const run = lampRun(n)
  let shown = true
  let lit = 0

  const apply = (show: boolean) => {
    lit = 0
    posts.forEach((p, i) => {
      const on = show && run.t >= 0 && lampLit(i, run.i0, run.t)
      if (on) lit++
      p.pole.show = show
      p.off.show = show && !on
      p.on.show = on
    })
    if (glow.mesh) glow.mesh.visible = lit > 0
  }

  const nearest = (px: number, pz: number) => {
    let i = 0
    let d = Infinity
    posts.forEach((p, k) => {
      const dd = Math.hypot(px - p.x, pz - p.z)
      if (dd < d) {
        d = dd
        i = k
      }
    })
    return { i, d }
  }

  return {
    posts: placed,
    triangles: tris,
    glow,
    run,
    get lit() {
      return lit
    },
    step(dt, px, pz, night, show) {
      stepLamps(run, dt, night, nearest(px, pz))
      if (show || shown) apply(show)
      shown = show
    },
    fire(i0 = 0) {
      run.t = 0
      run.i0 = Math.max(0, Math.min(n - 1, i0))
      run.armed = false
    },
    reset() {
      run.t = -1
      run.armed = true
      apply(shown)
    },
  }
}
