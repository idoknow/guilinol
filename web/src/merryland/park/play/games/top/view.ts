/**
 * IDOK-644 V1 斗陀螺场景件（L2 · THREE）。
 *
 * 2 网格（toon 槽）：
 *   场子 1 网格：踩实的土圆场 + 一圈白灰线，圈外四个矮石墩。
 *   动件 1 网格：8 只木陀螺（尖底、腰上一道色箍分人）+ 8 根鞭梢；每帧只改顶点（转、晃、倒、鞭梢甩一下），不加网格。
 * 色值只取 style/palette.ts（mantuoluo 色板）；不投影。桌面 / 移动都是 2 DC（移动少分段）。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import type { MldObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { TOP, ringAt, type TopSite, type TopState } from './rules.ts'

const M = MLD_LAND_PALETTE.mantuoluo
const MT = MLD_LAND_TONES.mantuoluo
const WHITE = M.primary[0]
const WOOD = M.primary[2]
const DARK = M.primary[3]
const STONE = MT.stone[0]
const DIRT = MLD_LAND_PALETTE.west.ground[1]
/** 每人一道色箍（入座顺序）。 */
const BANDS = [M.accent[0], M.roof[0], M.accent[2], M.roof[2], M.accent[3], M.accent[1], M.roof[1], M.primary[1]] as const
const N = 8
/** 陀螺放大（站圈外也看得清转和晃）。 */
const TOP_S = 1.5
/** 鞭梢甩出后留几秒。 */
const LASH_S = 0.22

export interface TopSlot {
  readonly top: TopState
  /** 抽鞭的人站哪（场地系）、离上一鞭几秒。 */
  readonly who: { readonly a: number; readonly b: number }
  readonly lash: number
}

export interface TopView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: MldObstacle[]
  /** 每帧：各座的陀螺（入座顺序，最多 8）；null = 没开局（全收起）。 */
  step(dt: number, slots: readonly TopSlot[] | null): void
  clear(): void
  probe(): { shown: number; spin: number[] }
  dispose(): void
}

function vertsOf(draw: (k: Kit) => void): number {
  const b = new Bucket()
  draw(new Kit(b))
  const g = b.build()!
  const n = g.attributes.position.count
  g.dispose()
  return n
}

/** 木陀螺（尖底在原点，轴朝 +y）。 */
function spinner(k: Kit, band: number, seg: number): void {
  k.cyl(DARK, 0.012, 0.03, 0.03, seg, 0, 0, 0)
  k.cyl(WOOD, 0.03, 0.12, 0.12, seg, 0, 0.03, 0)
  k.cyl(band, 0.125, 0.125, 0.045, seg, 0, 0.15, 0)
  k.cyl(WOOD, 0.12, 0.09, 0.05, seg, 0, 0.195, 0)
  k.cyl(DARK, 0.03, 0.03, 0.03, seg, 0, 0.245, 0)
  // 顶面两道墨线，转起来看得出
  k.box(DARK, 0.17, 0.006, 0.022, 0, 0.247, 0)
  k.box(DARK, 0.022, 0.006, 0.17, 0, 0.247, 0)
}

/** 鞭梢（沿局部 +z 长 1，宿主按长度伸缩）。 */
function lash(k: Kit): void {
  k.box(DARK, 0.025, 0.025, 1, 0, 0, 0.5)
}

export function createTopView(toon: ToonSet, tier: MldTier, s: TopSite): TopView {
  const mobile = tier === 'mobile'
  const seg = mobile ? 6 : 10
  const group = new THREE.Group()
  group.name = 'game:top'
  const g0 = groundHeight(s.c[0], s.c[1])
  const gy = (a: number, b: number) => {
    const p = ringAt(s, a, b)
    return groundHeight(p.x, p.z) - g0
  }
  const R = TOP.ringR

  // ── 场子（静态） ──
  const cb = new Bucket()
  const ck = new Kit(cb).at(s.c[0], g0, s.c[1], 0)
  ck.cyl(DIRT, R + 0.35, R + 0.35, 0.02, mobile ? 20 : 32, 0, gy(0, 0) + 0.004, 0)
  const marks = mobile ? 28 : 44
  for (let i = 0; i < marks; i++) {
    const th = (i / marks) * Math.PI * 2
    const p = ringAt(s, Math.cos(th) * R, Math.sin(th) * R)
    // 切向（世界）：d(ringAt)/dθ = −sinθ · u + cosθ · t
    const dx = -Math.sin(th) * s.u[0] + Math.cos(th) * s.u[1]
    const dz = -Math.sin(th) * s.u[1] - Math.cos(th) * s.u[0]
    ck.block(WHITE, 0.09, 0.02, ((Math.PI * 2 * R) / marks) * 1.02, p.x - s.c[0], gy(Math.cos(th) * R, Math.sin(th) * R) + 0.016, p.z - s.c[1], Math.atan2(dx, dz))
  }
  const posts = [0.25, 0.75, 1.25, 1.75].map(f => {
    const th = f * Math.PI
    return { a: Math.cos(th) * (TOP.roamR - 0.1), b: Math.sin(th) * (TOP.roamR - 0.1) }
  })
  for (const q of posts) {
    const p = ringAt(s, q.a, q.b)
    ck.cyl(STONE, 0.17, 0.2, 0.3, seg, p.x - s.c[0], gy(q.a, q.b), p.z - s.c[1])
  }
  const cgeo = cb.build()!
  const ring = new THREE.Mesh(cgeo, toon.slot('toon', cgeo))
  ring.name = 'top:ring'
  ring.castShadow = false
  ring.receiveShadow = false
  group.add(ring)

  // ── 动件：8 只陀螺 + 8 根鞭梢（都建在原点，顶点按段改） ──
  const parts: ((k: Kit) => void)[] = []
  for (let i = 0; i < N; i++) parts.push(k => spinner(k.at(0, 0, 0, 0, 0, 0, TOP_S), BANDS[i], seg))
  for (let i = 0; i < N; i++) parts.push(k => lash(k))
  const counts = parts.map(vertsOf)
  const db = new Bucket()
  for (const p of parts) p(new Kit(db))
  const dgeo = db.build()!
  const dyn = new THREE.Mesh(dgeo, toon.slot('toon', dgeo))
  dyn.name = 'top:spinners'
  dyn.castShadow = false
  dyn.receiveShadow = false
  dgeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(s.c[0], g0 + 1, s.c[1]), TOP.roamR + 2)
  group.add(dyn)
  const triangles = triangleCount(ring) + triangleCount(dyn)

  const pos = dgeo.attributes.position as THREE.BufferAttribute
  const nrm = dgeo.attributes.normal as THREE.BufferAttribute
  const basePos = Float32Array.from(pos.array as Float32Array)
  const baseNrm = Float32Array.from(nrm.array as Float32Array)
  const starts: number[] = []
  counts.reduce((o, n) => (starts.push(o), o + n), 0)

  /** 第 part 段：先绕 y 转 spin，再绕 x 歪 tilt，再绕 y 转 dir（歪的方向），z 伸缩 sz，平移到 (x, y, z)。 */
  const place = (part: number, x: number, y: number, z: number, spin: number, tilt: number, dir: number, sz = 1) => {
    const cs = Math.cos(spin)
    const ss = Math.sin(spin)
    const ct = Math.cos(tilt)
    const st = Math.sin(tilt)
    const cd = Math.cos(dir)
    const sd = Math.sin(dir)
    const i0 = starts[part]
    for (let i = i0; i < i0 + counts[part]; i++) {
      const tf = (vx: number, vy: number, vz: number, v: boolean): [number, number, number] => {
        if (v) vz *= sz
        let ax = vx * cs + vz * ss
        let az = -vx * ss + vz * cs
        let ay = vy
        const by = ay * ct - az * st
        const bz = ay * st + az * ct
        ay = by
        az = bz
        const rx = ax * cd + az * sd
        const rz = -ax * sd + az * cd
        ax = rx
        return [ax, ay, rz]
      }
      const [px, py, pz] = tf(basePos[i * 3], basePos[i * 3 + 1], basePos[i * 3 + 2], true)
      const [nx, ny, nz] = tf(baseNrm[i * 3], baseNrm[i * 3 + 1], baseNrm[i * 3 + 2], false)
      pos.setXYZ(i, x + px, y + py, z + pz)
      nrm.setXYZ(i, nx, ny, nz)
    }
  }
  /** 收起：缩到圈心地下。 */
  const hide = (part: number) => {
    const i0 = starts[part]
    for (let i = i0; i < i0 + counts[part]; i++) pos.setXYZ(i, s.c[0], g0 - 2, s.c[1])
  }

  const angle = new Array<number>(N).fill(0)
  let last: number[] = []
  const render = (dt: number, slots: readonly TopSlot[] | null) => {
    last = []
    for (let i = 0; i < N; i++) {
      const sl = slots?.[i]
      if (!sl) {
        hide(i)
        hide(N + i)
        continue
      }
      const t = sl.top
      const p = ringAt(s, t.a, t.b)
      const y = g0 + gy(t.a, t.b)
      last.push(Math.round(t.spin * 100) / 100)
      if (t.out) {
        // 倒了 / 出圈：侧躺
        place(i, p.x, y + 0.13 * TOP_S, p.z, angle[i], 1.3, t.lean)
      } else {
        const sp = t.spin
        angle[i] += dt * (4 + 26 * sp)
        const tilt = 0.05 + 0.5 * (1 - sp) * (1 - sp)
        place(i, p.x, y, p.z, angle[i], tilt, t.lean)
      }
      // 鞭梢：从抽的人手边（离地 0.95 m）甩到陀螺腰上，留 LASH_S 秒
      if (sl.lash >= 0 && sl.lash < LASH_S && !t.out) {
        const h = ringAt(s, sl.who.a, sl.who.b)
        const hy = g0 + gy(sl.who.a, sl.who.b) + 0.95
        const tx = p.x - h.x
        const tz = p.z - h.z
        const ty = y + 0.2 - hy
        const len = Math.hypot(tx, ty, tz)
        const yaw = Math.atan2(tx, tz)
        const pitch = -Math.atan2(ty, Math.hypot(tx, tz))
        place(N + i, h.x, hy, h.z, 0, pitch, yaw, len)
      } else hide(N + i)
    }
    pos.needsUpdate = true
    nrm.needsUpdate = true
  }
  render(0, null)

  return {
    group,
    triangles,
    obstacles: posts.map((q, i) => {
      const p = ringAt(s, q.a, q.b)
      return { kind: 'circle', x: p.x, z: p.z, r: 0.2, label: `top-post-${i}` } as MldObstacle
    }),
    step: render,
    clear() {
      angle.fill(0)
      render(0, null)
    },
    probe: () => ({ shown: last.length, spin: last }),
    dispose() {
      cgeo.dispose()
      dgeo.dispose()
    },
  }
}
