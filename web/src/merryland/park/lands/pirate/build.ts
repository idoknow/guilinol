// @frame plan
/**
 * 海盗村 片区构建（R1b-6a，照 china/build.ts 结构）：spec 纯数据 + ParkBuild 画法。
 * 地标：R4 起石堡 / 骷髅岩 / 港口餐厅走立面语法 kits/pirate.ts（landmarks.ts），海盗船 / 惊涛骇浪仍是 rides.ts 乘坐件（R1b-6a 已改：海盗船古铜金粗管 A 字架 +
 * 腿间腹杆 + 双角圆盾 + 船体 ×1.15，撤腿上 44 颗静态跑马灯改连续灯带）；本文件补：#151 村道 / 入口广场 / 栈道口一圈
 * 木桶 · 缆桩 · 渔网 · 海盗旗 · 火把桩 · 铁炮 · 铁锚 · 宝箱 · 小卖亭 · 长椅，两组主题排队栏，铺装不种树，夜火把。
 * 全部部件 place(b, 'pirate') → 按几何进 castle / ship 两簇（不新增簇）。道具无字（红线 1）。
 */
import * as THREE from 'three'
import type { LegacyLandAdapter } from '../../core/types.ts'
import { DARK, GOLD, WOOD_D, glow, place, shade, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { bench, flagPole, kiosk, queueLanes } from '../../kits/props.ts'
import { queueAt, queueLanesArgs } from '../queues.ts'
import { pirateLandmarks } from './landmarks.ts'
import { PIRATE_LAYOUT, PIRATE_PAVE, PIRATE_QUEUES, PIRATE_SPEC, type PirateProp, type PirateQueueId } from './spec.ts'

export const pirateLand: LegacyLandAdapter & { readonly spec: typeof PIRATE_SPEC } = {
  land: 'pirate',
  spec: PIRATE_SPEC,
  build: (b: ParkBuild) => pirateVillageLand(b),
}

const PI = Math.PI
const HULL = 0x4a2a18
const ROPE = 0xc9b07a
const IRON = 0x2a2a2e
const FIRE = 0xff7a2a
const FLAGS = [0x1c1c1c, 0xd02a20, 0x1c1c1c] as const

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 木桶堆（C3 夸张：木桶 ×1.2）+ 缠绳。 */
function barrels(p: Place, rnd: () => number): void {
  const k = p.k
  for (const [x, z] of [[-0.5, 0.1], [0.5, -0.1], [0, 0.7]] as const) {
    const h = 1.1
    k.cyl(0x7a4a2a, 0.46, 0.5, h, 8, x, 0, z, rnd())
    for (const y of [0.18, h - 0.24]) k.cyl(IRON, 0.51, 0.51, 0.07, 8, x, y, z)
  }
  k.cyl(0x6a3a20, 0.42, 0.42, 1.0, 8, 0.5, 1.52, 0.0, 0, 0, PI / 2)
  k.geo(ROPE, new THREE.TorusGeometry(0.3, 0.07, 4, 10).rotateX(PI / 2), 0.9, 0.06, -0.6)
  shade(p, 2.2, 2.0)
}

function bollard(p: Place): void {
  const k = p.k
  k.cyl(IRON, 0.24, 0.28, 0.8, 8, 0, 0, 0)
  k.cyl(IRON, 0.34, 0.34, 0.14, 8, 0, 0.8, 0)
  k.geo(ROPE, new THREE.TorusGeometry(0.28, 0.06, 4, 10).rotateX(PI / 2), 0, 0.5, 0)
}

/** 晾网架：两根木桩 + 网格 + 橙浮球。 */
function net(p: Place): void {
  const k = p.k
  for (const x of [-0.9, 0.9]) k.cyl(WOOD_D, 0.08, 0.07, 2.0, 6, x, 0, 0)
  k.box(WOOD_D, 1.9, 0.08, 0.08, 0, 1.95, 0)
  for (let i = 0; i < 6; i++) k.box(ROPE, 0.025, 1.5, 0.025, -0.75 + i * 0.3, 1.15, 0.05, 0, 0.08, 0)
  for (let i = 0; i < 5; i++) k.box(ROPE, 1.7, 0.025, 0.025, 0, 0.55 + i * 0.3, 0.05 + i * 0.02)
  for (const [x, y] of [[-0.45, 1.2], [0.3, 0.8], [0.6, 1.5]] as const) k.ball(0xf28a2a, 0.11, x, y, 0.12, 6, 4)
}

/** 火把桩（夜：橙火 #FF7A2A）。 */
function torch(p: Place): void {
  const k = p.k
  k.cyl(WOOD_D, 0.1, 0.08, 2.1, 6, 0, 0, 0)
  k.cyl(IRON, 0.18, 0.12, 0.3, 6, 0, 2.1, 0)
  p.neon.cone(FIRE, 0.16, 0.5, 6, 0, 2.38, 0)
  p.neon.cone(0xffd060, 0.09, 0.32, 5, 0, 2.4, 0)
  glow(p, 0, 2.55, 0, FIRE, 1.4)
}

/** 铁炮：木炮架 + 双轮 + 斜指炮管 + 炮弹堆。 */
function cannon(p: Place): void {
  const k = p.k
  k.block(HULL, 0.9, 0.4, 1.5, 0, 0.18, 0)
  for (const e of [-1, 1]) {
    k.geo(0x5a3a24, new THREE.TorusGeometry(0.32, 0.08, 4, 10).rotateY(PI / 2), e * 0.5, 0.34, 0.35)
    k.geo(0x5a3a24, new THREE.TorusGeometry(0.26, 0.08, 4, 10).rotateY(PI / 2), e * 0.5, 0.3, -0.45)
  }
  k.at(0, 0.72, -0.4, 0, -0.18).cyl(IRON, 0.26, 0.18, 1.9, 10, 0, 0, 0, 0, PI / 2)
  k.ball(IRON, 0.3, 0, 0.72, -0.5, 8, 5)
  for (const [x, z, y] of [[0.9, 0.3, 0.14], [1.15, 0.3, 0.14], [1.02, 0.52, 0.14], [1.02, 0.38, 0.36]] as const) k.ball(DARK, 0.14, x, y, z, 6, 4)
  shade(p, 1.4, 2.0)
}

/** 铁锚（倚石座）。 */
function anchor(p: Place): void {
  const k = p.k
  k.block(0x8b8478, 1.2, 0.3, 0.8, 0, 0, 0)
  const a = k.at(0, 0.3, 0, 0, 0, 0.12)
  a.box(IRON, 0.16, 2.0, 0.16, 0, 1.0, 0)
  a.box(IRON, 1.1, 0.12, 0.12, 0, 1.75, 0)
  a.geo(IRON, new THREE.TorusGeometry(0.62, 0.09, 4, 10, PI).rotateZ(PI), 0, 0.62, 0)
  for (const e of [-1, 1]) a.cone(IRON, 0.16, 0.34, 4, e * 0.62, 0.6, 0)
  a.geo(IRON, new THREE.TorusGeometry(0.18, 0.05, 4, 8), 0, 2.12, 0)
}

/** 宝箱（金边 + 金币，夜里微亮）。 */
function chest(p: Place, rnd: () => number): void {
  const k = p.k
  k.block(0x6a3a20, 1.1, 0.6, 0.7, 0, 0, 0)
  k.cyl(0x6a3a20, 0.35, 0.35, 1.1, 10, -0.55, 0.6, 0, 0, 0, -PI / 2)
  for (const x of [-0.42, 0.42]) k.box(GOLD, 0.08, 0.62, 0.72, x, 0.3, 0)
  k.box(GOLD, 0.2, 0.22, 0.04, 0, 0.55, 0.37)
  for (let i = 0; i < 5; i++) k.ball(GOLD, 0.08, (rnd() - 0.5) * 0.8, 0.05, 0.5 + rnd() * 0.25, 5, 3, 0.4)
  glow(p, 0, 0.9, 0.2, 0xffd060, 0.7)
}

function layoutProps(b: ParkBuild): void {
  const rnd = lcg(0x9a7e0644)
  for (const it of PIRATE_LAYOUT.props as readonly PirateProp[]) {
    const p = place(b, 'pirate', it.at[0], it.at[1], it.yaw)
    const tone = it.tone ?? 0
    switch (it.kind) {
      case 'barrels':
        barrels(p, rnd)
        break
      case 'bollard':
        bollard(p)
        break
      case 'net':
        net(p)
        break
      case 'flag':
        flagPole(p, 'pennant', FLAGS[tone % FLAGS.length], (tone * 0.31 + 0.1) % 1, 5.0)
        break
      case 'torch':
        torch(p)
        break
      case 'cannon':
        cannon(p)
        break
      case 'anchor':
        anchor(p)
        break
      case 'chest':
        chest(p, rnd)
        break
      case 'kiosk':
        kiosk(p, 0xede8dc, 0x2fb5a5, [0xd02a20, 0xf1e6cc])
        break
      case 'bench':
        bench(p, 'wood')
        break
    }
    b.clear.push({ x: it.at[0], z: it.at[1], r: 1.6 })
  }
}

function queueGroups(b: ParkBuild): void {
  for (const id of Object.keys(PIRATE_QUEUES) as PirateQueueId[]) {
    const g = PIRATE_QUEUES[id]
    if (!g) continue
    const a = queueLanesArgs(g)
    queueLanes(place(b, 'pirate', a.x, a.z, a.yaw), 'pirate', a.x0, a.dirX, a.lanes, a.pitch, a.z0, a.z1)
    const mid = (g.rails[0] + g.rails[g.rails.length - 1]) / 2
    const [cx, cz] = queueAt(g, (g.s0 + g.s1) / 2, mid)
    b.clear.push({ x: cx, z: cz, r: (g.s1 - g.s0) / 2 + 1.5 })
  }
}

function paveClears(b: ParkBuild): void {
  for (const set of PIRATE_PAVE) {
    for (const c of set.circles) b.clear.push({ x: c.x, z: c.z, r: c.r + 1 })
    for (const l of set.lines) {
      for (let i = 0; i + 1 < l.line.length; i++) {
        const [ax, az] = l.line[i]
        const [cx, cz] = l.line[i + 1]
        const n = Math.max(1, Math.ceil(Math.hypot(cx - ax, cz - az) / 4))
        for (let j = 0; j <= n; j++) b.clear.push({ x: ax + ((cx - ax) * j) / n, z: az + ((cz - az) * j) / n, r: l.half + 0.5 })
      }
    }
  }
}

function pirateVillageLand(b: ParkBuild): void {
  pirateLandmarks(b)
  layoutProps(b)
  queueGroups(b)
  paveClears(b)
  b.extra.push(...PIRATE_SPEC.obstacles)
}
