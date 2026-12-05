/**
 * IDOK-644 V1 放河灯场景件（L2 · THREE）。
 *
 * 石埠 1 网格（toon 槽）：条石平台伸过岸线，前端两级台阶下水；旁边石灯台（叠放三盏莲花灯 · 竹签筒）。
 * 河灯 1 网格（InstancedMesh · night 槽）：莲花座两层 + 烛 + 火苗；夜里整盏自发光。
 *   别人的灯茶花粉、自己的灯画舫金；被赞时闪一下、赞越多越亮（改实例色，不换材质）。
 *   灯沿水路漂：本局的位置跟规则走，局外接着按各自速度往湖心漂，最后 6 m 缩小沉没。
 * 色值只取 style/palette.ts（mantuoluo 色板）；不投影。2 DC（桌面 / 移动同）。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import type { MldObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { WATER_Y, groundHeight } from '../../../terrain.ts'
import { pathAt, pathLen, type LanternCourse } from './rules.ts'

const MT = MLD_LAND_PALETTE.mantuoluo
const PAPER = MT.primary[0]
const STONE = MT.primary[1]
const WOOD = MT.primary[2]
const GOLD = MT.roof[2]
const RED = MT.accent[0]
const PINK = MT.accent[3]
const GREEN = MT.accent[2]
const FLAME = MT.neon[1]

/** 同时漂着的灯上限。 */
const CAP = { desktop: 40, mobile: 20 } as const
/** 末段多长缩小沉没（米）。 */
const FADE_M = 6
/** 河灯放大（建模按真实尺寸，游戏视距下放大才看得清）。 */
const LAMP_S = 1.5

export interface LampLive {
  readonly s: number
  readonly likes: number
}

export interface LanternView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: MldObstacle[]
  /** 放下一盏灯（本局第 k 盏 = 第 k 次 add）。 */
  add(mine: boolean, v: number): void
  /** 本局第 idx 盏被赞：闪一下。 */
  like(idx: number): void
  /** 每帧：本局灯的弧长与赞数（局外 null：本局的灯转为自己漂）。 */
  step(dt: number, live: readonly LampLive[] | null): void
  clear(): void
  probe(): { lamps: number; live: number }
  dispose(): void
}

/** 一盏莲花灯（底面在 y = 0）。 */
function lotus(k: Kit, x: number, y: number, z: number, seg: number, ry = 0) {
  k.cyl(PAPER, 0.1, 0.21, 0.12, seg, x, y, z, ry)
  k.cyl(PAPER, 0.08, 0.15, 0.1, seg, x, y + 0.08, z, ry + Math.PI / seg)
  k.cyl(PAPER, 0.028, 0.028, 0.08, 5, x, y + 0.12, z)
  k.cone(FLAME, 0.026, 0.06, 4, x, y + 0.2, z)
}

export function createLanternView(toon: ToonSet, tier: MldTier, c: LanternCourse): LanternView {
  const mobile = tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'game:lantern'
  const [sx, sz] = c.steps
  const [nx, nz] = c.n
  /** 沿岸（北漂方向）。 */
  const p0 = pathAt(c.bank, 0)
  const tx = p0.hx
  const tz = p0.hz
  const face = Math.atan2(nx, nz)
  const h0 = groundHeight(sx, sz)

  // ── 石埠 + 灯台 ──
  const sb = new Bucket()
  const sk = new Kit(sb)
  // 石埠伸过岸线（地形网格的可视岸边比逻辑水线外 ~1 m），前端两级台阶下水，灯从台阶前落水
  const plat = h0 + 0.04
  const d0 = pathAt(c.drift, 0)
  const front = Math.hypot(d0.x - sx, d0.z - sz) - 0.5
  const STEP_N = 2
  const STEP_D = 0.32
  const pe = front - STEP_N * STEP_D
  const pc = (pe - 0.6) / 2
  sk.block(MT.trim, 2.6, 0.9, pe + 0.6, sx + nx * pc, plat - 0.9, sz + nz * pc, face)
  for (const side of [-1, 1]) sk.block(STONE, 0.26, 0.3, 0.26, sx + nx * (pe - 0.2) + tx * side * 1.12, plat, sz + nz * (pe - 0.2) + tz * side * 1.12, face)
  const bottom = WATER_Y - 0.5
  for (let i = 0; i < STEP_N; i++) {
    const d = pe + STEP_D * (i + 0.5)
    const top = plat - ((plat - (WATER_Y + 0.18)) * (i + 1)) / STEP_N
    sk.block(i % 2 ? MT.trim : STONE, 2.4, top - bottom, STEP_D, sx + nx * d, bottom, sz + nz * d, face)
  }
  // 灯台：石墩 + 台面，叠三盏灯、竹签筒
  const tbx = sx - nx * 0.7 + tx * 1.9
  const tbz = sz - nz * 0.7 + tz * 1.9
  const th = groundHeight(tbx, tbz)
  sk.block(STONE, 0.5, 0.5, 0.4, tbx, th, tbz, face)
  sk.block(MT.trim, 1.1, 0.09, 0.62, tbx, th + 0.5, tbz, face)
  const seg = mobile ? 6 : 8
  lotus(sk, tbx - tx * 0.3, th + 0.59, tbz - tz * 0.3, seg)
  lotus(sk, tbx + tx * 0.05 - nx * 0.12, th + 0.59, tbz + tz * 0.05 - nz * 0.12, seg, 0.4)
  lotus(sk, tbx - tx * 0.12 + nx * 0.02, th + 0.71, tbz - tz * 0.12 + nz * 0.02, seg, 0.8)
  const cx = tbx + tx * 0.38
  const cz = tbz + tz * 0.38
  sk.cyl(GREEN, 0.07, 0.07, 0.24, 6, cx, th + 0.59, cz, 0, 0, 0, true)
  for (let i = 0; i < 4; i++) sk.box(i ? WOOD : RED, 0.018, 0.2, 0.018, cx + (i - 1.5) * 0.025, th + 0.82, cz + ((i % 2) - 0.5) * 0.03)
  const stat = sb.build()!
  const steps = new THREE.Mesh(stat, toon.slot('toon', stat))
  steps.name = 'lantern:steps'
  steps.castShadow = false
  steps.receiveShadow = false
  group.add(steps)

  // ── 河灯（实例） ──
  const max = CAP[tier]
  const lb = new Bucket()
  lotus(new Kit(lb), 0, 0, 0, seg)
  const lg = lb.build()!
  const lamps = new THREE.InstancedMesh(lg, toon.slot('night', lg), max)
  lamps.name = 'lantern:lamps'
  lamps.count = 0
  lamps.castShadow = false
  lamps.receiveShadow = false
  lamps.frustumCulled = false
  lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const colOther = new THREE.Color(PINK)
  const colMine = new THREE.Color(GOLD)
  for (let i = 0; i < max; i++) lamps.setColorAt(i, colOther)
  group.add(lamps)
  const lampTri = (lg.index ? lg.index.count : lg.attributes.position.count) / 3
  const triangles = triangleCount(steps) + lampTri * max

  const L = pathLen(c.drift)
  interface Lamp {
    s: number
    v: number
    mine: boolean
    likes: number
    pulse: number
    live: boolean
    phase: number
  }
  let list: Lamp[] = []
  let serial = 0
  let clock = 0
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const pos = new THREE.Vector3()
  const scl = new THREE.Vector3()
  const col = new THREE.Color()
  const liveOf = () => list.filter(l => l.live)

  return {
    group,
    triangles,
    obstacles: [{ kind: 'circle', x: tbx, z: tbz, r: 0.65, label: 'lantern-table' }],
    add(mine, v) {
      // 满了先挤掉漂得最远的旧灯
      if (list.length >= max) {
        const old = list.filter(l => !l.live).sort((a, b) => b.s - a.s)[0] ?? list[0]
        list = list.filter(l => l !== old)
      }
      list.push({ s: 0, v, mine, likes: 0, pulse: 0, live: true, phase: (serial++ * 2.399) % (Math.PI * 2) })
    },
    like(idx) {
      const l = liveOf()[idx]
      if (l) l.pulse = 1
    },
    step(dt, live) {
      clock += dt
      const cur = liveOf()
      if (live) {
        cur.forEach((l, i) => {
          const s = live[i]
          if (!s) return
          l.s = s.s
          l.likes = s.likes
        })
      } else for (const l of cur) l.live = false
      for (const l of list) {
        if (!l.live) l.s += l.v * dt
        l.pulse = Math.max(0, l.pulse - dt * 1.4)
      }
      list = list.filter(l => l.s < L)
      if (!group.visible) return
      let n = 0
      for (const l of list) {
        const p = pathAt(c.drift, l.s)
        const fade = Math.min(1, (L - l.s) / FADE_M)
        const bob = Math.sin(clock * 1.7 + l.phase) * 0.02
        pos.set(p.x, WATER_Y - 0.02 + bob - (1 - fade) * 0.15, p.z)
        q.setFromAxisAngle(up, l.phase + l.s * 0.35)
        scl.setScalar(LAMP_S * (0.35 + 0.65 * fade + l.pulse * 0.25))
        m4.compose(pos, q, scl)
        lamps.setMatrixAt(n, m4)
        col.copy(l.mine ? colMine : colOther).multiplyScalar(1 + Math.min(0.5, l.likes * 0.08) + l.pulse * 0.8)
        lamps.setColorAt(n, col)
        n++
      }
      lamps.count = n
      lamps.instanceMatrix.needsUpdate = true
      if (lamps.instanceColor) lamps.instanceColor.needsUpdate = true
    },
    clear() {
      list = []
      lamps.count = 0
    },
    probe: () => ({ lamps: list.length, live: liveOf().length }),
    dispose() {
      stat.dispose()
      lg.dispose()
      lamps.dispose()
    },
  }
}
