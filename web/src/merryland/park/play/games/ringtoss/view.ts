/**
 * IDOK-644 V1 套圈摊场景件（L2 · THREE）。
 *
 * 静态 1 网格（cutout 槽，遮阳棚条纹要双面）：鹅黄柜台 + 道色面板、糖果条纹遮阳棚、粉紫地垫 + 分道白线、
 * 每道近 / 中 / 远三根签柱（天蓝 / 粉 / 明黄，越远越高）、水鸭蓝后栏 + 奖品架。
 * 动态 1 网格：圈（InstancedMesh，最多 lanes × 5 个，按道上色），出手飞过去、套中滑到柱脚、擦边弹开、落空躺在地垫上。
 * 色值只取 style/palette.ts（dream 色板）；碰撞（柜台 / 侧栏 / 后栏）交给宿主塞进 extra。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import type { MldBoxObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { ringLane, ringPost, type RingSite } from '../sites.ts'
import { RINGTOSS, type RingFx } from './rules.ts'

const DR = MLD_LAND_PALETTE.dream
const BODY = DR.primary[0]
const MAT = DR.primary[1]
const TEAL = DR.primary[3]
const TRIM = DR.trim
const STRIPE = DR.accent[1]
/** 道色（圈与柜台面板同色）。 */
export const RING_LANE_COLORS = [DR.accent[1], DR.accent[2], DR.accent[3], TEAL] as const
/** 近 / 中 / 远签柱色与高。 */
const POST_COLORS = [DR.primary[2], DR.accent[4], DR.accent[3]] as const
const POST_H = [0.5, 0.65, 0.8] as const
const PRIZES = [DR.accent[4], DR.primary[2], DR.accent[3], DR.accent[1], DR.primary[1], DR.accent[5]] as const

const FLY_S = 0.55
const SETTLE_S = 0.22
const RING_R = 0.17

/** 旁听口（园区彩蛋用）：摊位实际落点 + 每一投 / 清场的回调。没人挂回调时什么都不做，不影响本游戏任何行为。 */
export const ringTap: { site: RingSite | null; onFx: ((fx: RingFx) => void) | null; onClear: (() => void) | null } = { site: null, onFx: null, onClear: null }

export interface RingView {
  readonly group: THREE.Group
  readonly triangles: number
  /** 柜台 / 侧栏 / 后栏碰撞（世界坐标）。 */
  readonly obstacles: readonly MldBoxObstacle[]
  fx(fx: RingFx): void
  step(dt: number): void
  /** 清掉所有圈（回到大厅）。 */
  clear(): void
  dispose(): void
}

interface Flight {
  readonly slot: number
  readonly from: THREE.Vector3
  readonly peak: THREE.Vector3
  readonly hit: THREE.Vector3
  readonly rest: THREE.Vector3
  readonly tilt: number
  t: number
  done: boolean
}

export function createRingView(toon: ToonSet, tier: MldTier, site: RingSite): RingView {
  const mobile = tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'game:ringtoss'
  const [ox, oz] = site.counter
  const gy = groundHeight(ox, oz)
  const ry = Math.atan2(-site.n[0], -site.n[1])
  ringTap.site = site
  const W = site.lanes * site.laneGap + 0.4
  const hw = W / 2
  const D = site.depth
  /** 局部（+z 朝玩家）→ 世界。 */
  const toWorld = (lx: number, lz: number): [number, number] => [ox + lx * Math.cos(ry) + lz * Math.sin(ry), oz - lx * Math.sin(ry) + lz * Math.cos(ry)]
  const laneX = (i: number) => -(i - (site.lanes - 1) / 2) * site.laneGap

  // ── 静态 ──
  const sb = new Bucket()
  const k = new Kit(sb).at(ox, gy, oz, ry)
  const seg = mobile ? 6 : 8
  k.block(BODY, W, 0.92, 0.5, 0, 0, 0)
  k.box(TRIM, W + 0.1, 0.06, 0.62, 0, 0.95, 0)
  for (let i = 0; i < site.lanes; i++) k.box(RING_LANE_COLORS[i % RING_LANE_COLORS.length], site.laneGap - 0.16, 0.56, 0.02, laneX(i), 0.5, 0.26)
  // 立杆
  for (const s of [-1, 1]) {
    k.cyl(TRIM, 0.05, 0.05, 2.9, seg, s * hw, 0, 0.2)
    k.cyl(TRIM, 0.05, 0.05, 2.3, seg, s * hw, 0, -D)
  }
  // 遮阳棚：条纹斜面 + 垂边
  const n = 9
  const sw = W / n
  for (let i = 0; i < n; i++) {
    const x = -hw + sw * (i + 0.5)
    const c = i % 2 ? TRIM : STRIPE
    k.box(c, sw, 0.05, 1.4, x, 2.82, 0.32, 0, 0.3)
    k.box(i % 2 ? STRIPE : TRIM, sw, 0.24, 0.03, x, 2.5, 1.0)
  }
  // 地垫 + 分道线
  k.box(MAT, W, 0.04, D - 0.4, 0, 0.02, -D / 2 - 0.1)
  for (let i = 1; i < site.lanes; i++) k.box(TRIM, 0.06, 0.05, D - 0.5, (laneX(i - 1) + laneX(i)) / 2, 0.03, -D / 2 - 0.1)
  // 签柱
  for (let i = 0; i < site.lanes; i++) {
    for (let p = 0; p < 3; p++) {
      const z = -site.posts[p]
      k.cyl(TRIM, 0.2, 0.2, 0.04, seg, laneX(i), 0.04, z)
      k.cyl(POST_COLORS[p], 0.045, 0.04, POST_H[p], mobile ? 5 : 6, laneX(i), 0.08, z)
      k.ball(POST_COLORS[p], 0.07, laneX(i), 0.08 + POST_H[p], z, 6, 4)
    }
  }
  // 侧栏 + 后栏 + 奖品架
  for (const s of [-1, 1]) k.block(TEAL, 0.08, 0.7, D - 0.3, s * hw, 0, -D / 2 - 0.05)
  k.block(TEAL, W, 1.0, 0.12, 0, 0, -D)
  k.box(TRIM, W, 0.06, 0.42, 0, 1.03, -D + 0.08)
  const shelf = mobile ? 6 : 10
  for (let i = 0; i < shelf; i++) {
    const x = -hw + 0.45 + (i * (W - 0.9)) / (shelf - 1)
    if (Math.abs(x) < 0.5) continue
    const c = PRIZES[i % PRIZES.length]
    if (i % 2) k.block(c, 0.26, 0.3, 0.22, x, 1.06, -D + 0.08)
    else k.ball(c, 0.15, x, 1.21, -D + 0.08, 8, 6)
  }
  // 头奖：粉色布熊
  const bear = k.at(0, 1.06, -D + 0.08)
  bear.ball(DR.accent[4], 0.27, 0, 0.27, 0, 10, 7, 1.05)
  bear.ball(DR.accent[4], 0.19, 0, 0.7, 0.02, 10, 7)
  for (const s of [-1, 1]) bear.ball(DR.accent[4], 0.07, s * 0.14, 0.86, 0, 6, 4)
  bear.ball(TRIM, 0.08, 0, 0.66, 0.17, 6, 4)
  const sg = sb.build()!
  const stat = new THREE.Mesh(sg, toon.slot('cutout', sg))
  stat.name = 'ringtoss:static'
  stat.matrixAutoUpdate = false
  stat.updateMatrix()
  stat.castShadow = false
  group.add(stat)

  // ── 圈 ──
  const max = site.lanes * RINGTOSS.rings
  const rb = new Bucket()
  new Kit(rb).geo(TRIM, new THREE.TorusGeometry(RING_R, 0.028, mobile ? 4 : 5, mobile ? 8 : 12))
  const rg = rb.build()!
  const rings = new THREE.InstancedMesh(rg, toon.slot('toon', rg), max)
  rings.name = 'ringtoss:rings'
  rings.count = 0
  rings.visible = false
  rings.castShadow = false
  rings.frustumCulled = false
  rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const laneCol = RING_LANE_COLORS.map(c => new THREE.Color(c))
  for (let i = 0; i < max; i++) rings.setColorAt(i, laneCol[0])
  group.add(rings)
  const triangles = triangleCount(stat) + (rg.index ? rg.index.count : rg.attributes.position.count) / 3 * max

  const flights: Flight[] = []
  /** 每根柱上已套几个（叠起来）。 */
  const stack = new Map<string, number>()
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const one = new THREE.Vector3(1, 1, 1)
  const pos = new THREE.Vector3()
  const hash = (a: number) => {
    const s = Math.sin(a * 127.1) * 43758.5453
    return s - Math.floor(s)
  }

  const place = (slot: number, p: THREE.Vector3, rx: number, rz: number, spin: number) => {
    e.set(rx, spin, rz, 'YXZ')
    q.setFromEuler(e)
    m4.compose(p, q, one)
    rings.setMatrixAt(slot, m4)
  }

  const obstacles: MldBoxObstacle[] = []
  const box = (lx: number, lz: number, bhw: number, bhd: number, label: string) => {
    const [x, z] = toWorld(lx, lz)
    obstacles.push({ kind: 'box', x, z, hw: bhw, hd: bhd, rot: ry, label })
  }
  box(0, 0, hw + 0.05, 0.3, 'ringtoss-counter')
  for (const s of [-1, 1]) box(s * hw, -D / 2 - 0.05, 0.1, D / 2 - 0.1, 'ringtoss-rail')
  box(0, -D, hw, 0.12, 'ringtoss-back')

  return {
    group,
    triangles,
    obstacles,
    fx(fx) {
      ringTap.onFx?.(fx)
      if (rings.count >= max) return
      const slot = rings.count++
      rings.visible = true
      rings.setColorAt(slot, laneCol[fx.lane % laneCol.length])
      if (rings.instanceColor) rings.instanceColor.needsUpdate = true
      const l = ringLane(site, fx.lane)
      const from = new THREE.Vector3(l.x + site.n[0] * 0.35, gy + 1.3, l.z + site.n[1] * 0.35)
      const jit = (hash(slot + fx.p * 9) - 0.5) * 0.3
      const [ax, az] = [site.n[1], -site.n[0]]
      let hit: THREE.Vector3
      let rest: THREE.Vector3
      let tilt = 0
      if (fx.post !== null) {
        const [px, pz] = ringPost(site, fx.lane, fx.post)
        const key = `${fx.lane}:${fx.post}`
        const h = stack.get(key) ?? 0
        stack.set(key, h + 1)
        hit = new THREE.Vector3(px, gy + 0.1 + POST_H[fx.post], pz)
        rest = new THREE.Vector3(px, gy + 0.1 + h * 0.05, pz)
      } else {
        // 落空：按力度落在柜台后某处；擦边从柱顶弹到旁边；冲顶撞后栏掉下
        const post = fx.miss === 'bounce' ? judgePost(fx.p) : null
        if (post !== null) {
          const [px, pz] = ringPost(site, fx.lane, post)
          hit = new THREE.Vector3(px, gy + 0.12 + POST_H[post], pz)
          const side = jit >= 0 ? 1 : -1
          rest = new THREE.Vector3(px + ax * 0.42 * side, gy + 0.07, pz + az * 0.42 * side)
          tilt = 0.25
        } else {
          const d = fx.miss === 'over' ? D - 0.3 : 0.7 + fx.p * (site.posts[2] - 0.2)
          const lx = l.x + site.n[0] * (site.standM + d) + ax * jit
          const lz = l.z + site.n[1] * (site.standM + d) + az * jit
          hit = new THREE.Vector3(lx, gy + 0.07, lz)
          rest = hit.clone()
          tilt = 0.18
        }
      }
      const peak = from.clone().lerp(hit, 0.5)
      peak.y = Math.max(from.y, hit.y) + 0.9
      flights.push({ slot, from, peak, hit, rest, tilt, t: 0, done: false })
      place(slot, from, 0, 0, 0)
      rings.instanceMatrix.needsUpdate = true
    },
    step(dt) {
      let dirty = false
      for (const f of flights) {
        if (f.done) continue
        f.t += dt
        dirty = true
        if (f.t < FLY_S) {
          const u = f.t / FLY_S
          // 二次贝塞尔
          const a = (1 - u) * (1 - u)
          const b = 2 * (1 - u) * u
          const c = u * u
          pos.set(a * f.from.x + b * f.peak.x + c * f.hit.x, a * f.from.y + b * f.peak.y + c * f.hit.y, a * f.from.z + b * f.peak.z + c * f.hit.z)
          place(f.slot, pos, Math.PI / 2 - 0.5 * (1 - u), 0, f.t * 14)
        } else {
          const u = Math.min(1, (f.t - FLY_S) / SETTLE_S)
          pos.copy(f.hit).lerp(f.rest, u)
          if (f.rest.y < f.hit.y - 0.2 && f.rest.x !== f.hit.x) pos.y += Math.sin(u * Math.PI) * 0.18
          place(f.slot, pos, Math.PI / 2 - f.tilt * u, f.tilt * 0.5 * u, f.slot * 0.7)
          if (u >= 1) f.done = true
        }
      }
      if (dirty) rings.instanceMatrix.needsUpdate = true
    },
    clear() {
      ringTap.onClear?.()
      flights.length = 0
      stack.clear()
      rings.count = 0
      rings.visible = false
    },
    dispose() {
      rings.dispose()
      group.removeFromParent()
    },
  }
}

/** 擦边是哪根柱（力度落在哪段）。 */
function judgePost(p: number): 0 | 1 | 2 | null {
  const P = RINGTOSS.posts
  for (let i = 0; i < P.length; i++) if (p >= P[i].lo && p <= P[i].hi) return i as 0 | 1 | 2
  return null
}
