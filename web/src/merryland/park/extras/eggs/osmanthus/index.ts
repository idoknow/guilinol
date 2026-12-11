/**
 * 进门桂花（L2 · 汇总）：门区三棵桂花古树 + 花瓣层 + 地面花毯 + 音效 + 摇树抬镜，给 eggs/index.ts 一个口。
 *
 * draw call：古树 1（借园区叶材质）、花瓣 1、花毯 1；树池 / 祈福牌进彩蛋合批（0 新增）。离门区远了三样都收起。
 * 多人：shake() = 本机摇（渲染 + 事件进出箱）；apply() = 别人的事件（只渲染、不发券）；奖励在 eggs/index.ts 走 claims 账本。
 */
import * as THREE from 'three'
import { floorAt } from '../../../../collision.ts'
import type { MldObstacle } from '../../../../contract.ts'
import type { MldTier } from '../../../core/types.ts'
import type { LuckyTreeSpot } from '../../../flora/ambient-life.ts'
import type { Batch } from '../batch.ts'
import { createOsmSound, type OsmSound } from './audio.ts'
import { createOsmCarpet } from './carpet.ts'
import { createOsmPetals } from './petals.ts'
import {
  CARPET,
  OSM_CROWN,
  carpetBump,
  carpetStep,
  gustAt,
  isGateTree,
  isOsmEvent,
  luckyTree,
  nearestTree,
  paletteOf,
  type OsmEvent,
} from './spec.ts'
import { createOsmTrees } from './tree.ts'

export interface OsmPlayer {
  readonly x: number
  readonly z: number
  pitch?: number
}

export interface OsmanthusOptions {
  readonly tier: MldTier
  readonly extra: MldObstacle[]
  readonly batch: Batch
  /** 找园区叶材质用（eggs 的 group）。 */
  readonly anchor: THREE.Object3D
  readonly player: OsmPlayer
  /** 测试注入（不给 = 园区一次性音效口）。 */
  readonly sound?: OsmSound
}

export interface OsmStats {
  readonly instances: number
  readonly bursts: number
  readonly fill: readonly number[]
  readonly gust: number
  readonly visible: { readonly trees: boolean; readonly petals: boolean; readonly carpet: boolean }
}

export interface Osmanthus {
  readonly group: THREE.Group
  /** 摇得到的奇遇树（门区古树半径更大）。 */
  nearby(px: number, pz: number): { readonly tree: LuckyTreeSpot; readonly dist: number } | null
  /** 本机摇：渲染 + 声音 + 抬镜，事件进出箱；返回事件。同一棵 1.2 s 内连点不重复播（返回 null）。 */
  shake(treeId: string, by: string): OsmEvent | null
  /** 别人的摇树事件：只渲染（声音按距离），不发券、不动镜头。 */
  apply(ev: unknown): boolean
  /** 领到券那一下：小铃。 */
  reward(): void
  /** 取走出箱事件（联机接上后发出去）。 */
  drain(): OsmEvent[]
  step(dt: number, night: number): void
  stats(): OsmStats
  reset(): void
  dispose(): void
}

/** 抬镜看花雨：0.7 s 抬到微仰，停到 2.6 s，1.2 s 还原；玩家自己拖了就松手。 */
const LOOK = { up: 0.1, rise: 0.7, hold: 2.6, back: 1.2 } as const

const reducedMotion = (): boolean => {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

export function createOsmanthus(o: OsmanthusOptions): Osmanthus {
  const group = new THREE.Group()
  group.name = 'mld-eggs-osmanthus'
  const trees = createOsmTrees({ tier: o.tier, extra: o.extra, batch: o.batch, anchor: o.anchor })
  const petals = createOsmPetals({ tier: o.tier, trees: trees.spots })
  const carpet = createOsmCarpet({ tier: o.tier, trees: trees.spots, fill: CARPET.base })
  group.add(carpet.mesh, trees.mesh, petals.mesh)
  const sound = o.sound ?? createOsmSound()
  const outbox: OsmEvent[] = []
  const pl = o.player

  // 抬镜
  let lookT = -1
  let lookP0 = 0
  let lookLast = 0
  const lookKick = () => {
    if (pl.pitch === undefined || reducedMotion()) return
    if (lookT < 0) lookP0 = pl.pitch
    lookT = 0
    lookLast = pl.pitch
  }
  const lookStep = (dt: number) => {
    if (lookT < 0 || pl.pitch === undefined) return
    if (Math.abs(pl.pitch - lookLast) > 1e-4) {
      lookT = -1
      return
    }
    lookT += dt
    const want = lookT < LOOK.hold ? Math.max(lookP0, LOOK.up) : lookP0
    const rate = lookT < LOOK.hold ? 1 / LOOK.rise : 1 / LOOK.back
    pl.pitch += (want - pl.pitch) * (1 - Math.exp(-4 * rate * dt))
    lookLast = pl.pitch
    if (lookT > LOOK.hold + LOOK.back * 2) lookT = -1
  }

  const gateIndex = (id: string) => trees.spots.findIndex(s => s.id === id)
  const render = (ev: OsmEvent, local: boolean) => {
    const t = luckyTree(ev.tree)
    if (!t) return
    const gi = gateIndex(ev.tree)
    const d = Math.hypot(t.x - pl.x, t.z - pl.z)
    if (gi >= 0) {
      const s = trees.spots[gi]!
      // 别人摇：从树另一侧推（不知道对方站哪，按种子定个方向）
      const ang = local ? 0 : (ev.seed % 628) / 100
      const fx = local ? pl.x : s.x + Math.cos(ang) * 3
      const fz = local ? pl.z : s.z + Math.sin(ang) * 3
      trees.shake(gi, fx, fz, 1)
      petals.burst(s.x, s.y + OSM_CROWN.y * s.s, s.z, s.s, 0, ev.seed, 1)
      petals.rain(gi)
      carpet.fill[gi] = carpetBump(carpet.fill[gi]!, CARPET.shake)
    } else {
      petals.burst(t.x, floorAt(t.x, t.z) + 3.1, t.z, 0.8, paletteOf(t.id), ev.seed, 0.9)
    }
    sound.rustle(d)
  }

  let lastGust = -1
  let now = 0
  const mine = new Map<string, number>()
  let visTrees = false
  let visPetals = false
  let visCarpet = false
  return {
    group,
    nearby: (px, pz) => nearestTree(px, pz),
    shake(treeId, by) {
      if (!luckyTree(treeId)) return null
      if (now - (mine.get(treeId) ?? -1e9) < 1.2) return null
      mine.set(treeId, now)
      const ev: OsmEvent = { kind: 'shake', tree: treeId, by, at: Date.now(), seed: (Math.random() * 0x7fffffff) | 0 } // rng:visual
      render(ev, true)
      outbox.push(ev)
      if (outbox.length > 32) outbox.splice(0, outbox.length - 32)
      if (isGateTree(treeId)) lookKick()
      return ev
    },
    apply(ev) {
      if (!isOsmEvent(ev)) return false
      render(ev, false)
      return true
    },
    reward() {
      sound.chime()
    },
    drain() {
      return outbox.splice(0)
    },
    step(dt, night) {
      now += dt
      let dGate = Infinity
      let near = -1
      trees.spots.forEach((s, i) => {
        const d = Math.hypot(s.x - pl.x, s.z - pl.z)
        if (d < dGate) {
          dGate = d
          near = i
        }
      })
      visTrees = dGate < 220
      visPetals = dGate < 75
      visCarpet = dGate < 90
      // 接上叶材质前占位材质 visible = false，渲染器自己跳过
      trees.mesh.visible = visTrees
      trees.step(dt, night)
      const nowSec = Date.now() / 1000
      petals.step(dt, night, nowSec, trees.sway, visPetals)
      // 花毯：人在门区慢慢积；起风那一下也添一点
      for (let i = 0; i < carpet.fill.length; i++) carpet.fill[i] = carpetStep(carpet.fill[i]!, dt, dGate < 30)
      const g = gustAt(nowSec)
      if (g && g.idx !== lastGust && nowSec >= g.t0 && nowSec < g.t0 + g.dur) {
        lastGust = g.idx
        const hit = g.tree < 0 ? trees.spots.map((_, i) => i) : [g.tree]
        for (const i of hit) carpet.fill[i] = carpetBump(carpet.fill[i]!, CARPET.gust)
        const ti = g.tree < 0 ? near : g.tree
        const s = trees.spots[ti]
        if (s && visPetals) sound.gust(Math.hypot(s.x - pl.x, s.z - pl.z), g.power)
      }
      carpet.step(night, visCarpet)
      lookStep(dt)
    },
    stats: () => ({
      instances: petals.instances,
      bursts: petals.active(),
      fill: Array.from(carpet.fill),
      gust: lastGust,
      visible: { trees: trees.mesh.visible, petals: petals.mesh.visible, carpet: carpet.mesh.visible },
    }),
    reset() {
      trees.reset()
      petals.reset()
      carpet.fill.fill(CARPET.base)
      outbox.length = 0
      mine.clear()
      if (lookT >= 0 && pl.pitch !== undefined) pl.pitch = lookP0
      lookT = -1
    },
    dispose() {
      trees.dispose()
      petals.dispose()
      carpet.dispose()
      if (!o.sound) sound.dispose()
    },
  }
}
