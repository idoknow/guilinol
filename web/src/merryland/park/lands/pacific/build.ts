// @frame plan
/**
 * 南太平洋 片区构建（R1b-6b，照 pirate/build.ts 结构）：spec 纯数据 + ParkBuild 画法。
 * 地标（蹦极跳 / 飞艇冲浪 / 破浪过山车 / 镭射战船 / 南洋礼堂）沿用 legacy.ts 画法（本轮已改：冲浪站茅草檐 ×1.4 三叠 + 黄编席
 * A 字山花 + 交叉搏风 + 彩绘柱箍，红燕尾叉旗 ×1.3；礼堂老虎窗 / 姜饼花边 / 白栏回廊）。本文件补：#16 北段 tiki 图腾门（×1.2）、
 * 各入口 tiki 火把 / 图腾柱 / 冲浪板立牌 / 草裙摊 / 茅草伞 / 火山石 / 竹栏（X 撑，mld_europe_1_09）/ 扶桑花，三组排队栏，夜火把。
 * 全部部件 place(b, 'pacific') → 按几何进 bungee / surf / coaster / hall 四簇（不新增簇）。道具无字（红线 1）。
 */
import * as THREE from 'three'
import type { LegacyLandAdapter } from '../../core/types.ts'
import { bm, glow, hip, place, rockGeo, shade, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { bench, queueLanes } from '../../kits/props.ts'
import { groundHeight } from '../../terrain.ts'
import { queueAt, queueLanesArgs } from '../queues.ts'
import { pacificLandmarks } from './legacy.ts'
import { PACIFIC_GATE, PACIFIC_LAYOUT, PACIFIC_PAVE, PACIFIC_QUEUES, PACIFIC_SPEC, type PacificProp, type PacificQueueId } from './spec.ts'

export const pacificLand: LegacyLandAdapter & { readonly spec: typeof PACIFIC_SPEC } = {
  land: 'pacific',
  spec: PACIFIC_SPEC,
  build: (b: ParkBuild) => southPacificLand(b),
}

const PI = Math.PI
const TOTEM = [0xf4efe6, 0x1c1c1c, 0xe8662a, 0xb8352a, 0x6b4226] as const
const THATCH = 0x8a6a3a
const THATCH_D = 0x6e5232
const BAMBOO = 0x6f8a3a
const BAMBOO_D = 0x56702c
const FIRE = 0xff7a2a
const LAVA = 0x3a3a3e
const BOARDS = [0x4fc3e8, 0xe8662a, 0xf4d36a, 0x2fa58a, 0xe02a2a] as const

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 红燕尾叉旗（×1.3 同冲浪站）。 */
function swallowtail(): THREE.BufferGeometry {
  const f = new THREE.Shape()
  f.moveTo(0, 0)
  f.lineTo(1.95, 0)
  f.lineTo(1.37, -0.55)
  f.lineTo(1.95, -1.09)
  f.lineTo(0, -1.09)
  f.closePath()
  return new THREE.ShapeGeometry(f)
}

/** 图腾脸一节：圆木 + 白眼黑瞳 + 橙红张口 + 彩箍。 */
function totemFace(k: Place['k'], y: number, h: number, r: number, tone: number): void {
  k.cyl(TOTEM[4], r, r * 0.92, h, 8, 0, y, 0)
  k.cyl(TOTEM[(tone + 2) % 4], r + 0.04, r + 0.04, 0.12, 8, 0, y + h - 0.12, 0)
  for (const e of [-1, 1]) {
    k.ball(TOTEM[0], r * 0.28, e * r * 0.38, y + h * 0.66, r * 0.86, 6, 4, 1, 1, 0.5)
    k.ball(TOTEM[1], r * 0.12, e * r * 0.38, y + h * 0.66, r * 0.98, 5, 3)
  }
  k.box(TOTEM[3], r * 1.1, h * 0.16, 0.12, 0, y + h * 0.3, r * 0.9)
  k.box(TOTEM[0], r * 0.9, h * 0.05, 0.13, 0, y + h * 0.3, r * 0.92)
  k.box(TOTEM[2], r * 0.24, h * 0.26, 0.16, 0, y + h * 0.48, r * 0.95)
}

/** 图腾柱（C3 ×1.2）：三节脸 + 头冠 + 两侧翼板。 */
function totem(p: Place, tone: number): void {
  const k = p.k
  totemFace(k, 0, 1.25, 0.46, tone)
  totemFace(k, 1.25, 1.15, 0.42, tone + 1)
  totemFace(k, 2.4, 1.1, 0.4, tone + 2)
  k.cone(TOTEM[2], 0.62, 0.7, 8, 0, 3.5, 0)
  for (const e of [-1, 1]) k.box(TOTEM[3], 0.5, 0.9, 0.1, e * 0.62, 2.0, 0, 0, 0, e * 0.3)
  shade(p, 1.2, 1.2)
}

/** tiki 火把：竹竿 + 缠绳 + 椰壳盏 + 橙火（夜 #FF7A2A）。 */
function tikiTorch(p: Place): void {
  const k = p.k
  k.cyl(BAMBOO_D, 0.07, 0.06, 2.1, 6, 0, 0, 0)
  for (const y of [0.6, 1.2, 1.8]) k.cyl(0x8a6a3a, 0.085, 0.085, 0.08, 6, 0, y, 0)
  k.cyl(0x5a3e2a, 0.12, 0.2, 0.28, 8, 0, 2.08, 0)
  p.neon.cone(FIRE, 0.17, 0.52, 6, 0, 2.34, 0)
  p.neon.cone(0xffd060, 0.09, 0.32, 5, 0, 2.38, 0)
  glow(p, 0, 2.55, 0, FIRE, 1.4)
}

/** 冲浪板立牌：三块彩板斜插 + 竹架。 */
function surfboards(p: Place, tone: number): void {
  const k = p.k
  k.box(BAMBOO_D, 1.6, 0.08, 0.08, 0, 1.3, -0.2)
  for (const x of [-0.75, 0.75]) k.cyl(BAMBOO_D, 0.05, 0.05, 1.4, 5, x, 0, -0.2)
  for (let i = 0; i < 3; i++) {
    const c = BOARDS[(tone + i) % BOARDS.length]
    const x = (i - 1) * 0.5
    k.at(x, 1.1, 0, 0, -0.2, (i - 1) * 0.12).ball(c, 1, 0, 0, 0, 10, 6, 1.15, 0.27, 0.05)
    k.at(x, 1.1, 0, 0, -0.2, (i - 1) * 0.12).box(0xf4efe6, 0.04, 2.1, 0.06, 0, 0, 0.03)
  }
}

/** 草裙摊：竹柱 + 柜台挂一圈草裙 + 陡茅草顶 + 椰子 / 菠萝。 */
function grassStall(p: Place, rnd: () => number): void {
  const k = p.k
  for (const [x, z] of [[-1.2, -0.9], [1.2, -0.9], [-1.2, 0.9], [1.2, 0.9]] as const) k.cyl(BAMBOO_D, 0.08, 0.08, 2.5, 6, x, 0, z)
  k.block(0x8a6a48, 2.6, 0.95, 1.0, 0, 0, 0.55)
  for (let i = 0; i < 18; i++) k.box(0xc9a85a, 0.14, 0.62, 0.03, -1.25 + i * 0.147, 0.42, 1.07, 0, 0.04 * (rnd() - 0.5))
  k.box(0x6a4a2a, 2.7, 0.08, 1.1, 0, 0.99, 0.55)
  hip(k, THATCH, 3.6, 2.9, 1.6, 0, 2.45, 0, 0, 1.2)
  hip(k, THATCH_D, 3.0, 2.3, 1.4, 0, 2.7, 0, 0, 0.8)
  for (let i = 0; i < 4; i++) k.ball(i % 2 ? 0x6b4226 : 0xf4d36a, 0.13, -0.6 + i * 0.4, 1.15, 0.6, 6, 4)
  glow(p, 0, 2.2, 0.8, 0xffd08a, 0.9)
  shade(p, 3.2, 2.6)
}

/** 茅草伞 + 小桌。 */
function thatchParasol(p: Place): void {
  const k = p.k
  k.cyl(0x5a3e2a, 0.06, 0.06, 2.4, 6, 0, 0, 0)
  k.cone(THATCH, 1.5, 0.9, 10, 0, 2.2, 0)
  k.cone(THATCH_D, 1.62, 0.25, 10, 0, 2.05, 0)
  k.cyl(0x8a6a48, 0.5, 0.5, 0.06, 10, 0, 0.72, 0)
  shade(p, 2.6, 2.6)
}

/** 火山石（C3 火山礁 #3A3A3E）。 */
function boulder(p: Place, rnd: () => number): void {
  p.k.geo(LAVA, rockGeo(1, Math.floor(rnd() * 9973), 1.0, 0.75, 0.85, { jit: 0.28 }), 0, 0.45, 0)
  p.k.geo(0x4a4a4e, rockGeo(0, Math.floor(rnd() * 9973), 0.5, 0.4, 0.45), 0.8, 0.2, 0.4)
}

/** 竹栏（X 撑 + 扎绳，mld_europe_1_09）。 */
function bambooFence(p: Place): void {
  const k = p.k
  for (const x of [-1.4, 0, 1.4]) k.cyl(BAMBOO_D, 0.07, 0.07, 1.1, 6, x, 0, 0)
  for (const y of [0.25, 1.0]) k.box(BAMBOO, 2.9, 0.1, 0.1, 0, y, 0)
  for (const x0 of [-1.4, 0]) {
    bm(k, BAMBOO, x0, 0.25, 0, x0 + 1.4, 1.0, 0, 0.06)
    bm(k, BAMBOO, x0, 1.0, 0, x0 + 1.4, 0.25, 0, 0.06)
  }
  for (const x of [-1.4, 0, 1.4]) k.cyl(0xc9b07a, 0.09, 0.09, 0.08, 6, x, 0.95, 0)
}

/** 扶桑花丛。 */
function hibiscus(p: Place, rnd: () => number): void {
  const k = p.k
  for (const [x, z, r] of [[0, 0, 0.7], [0.55, 0.25, 0.5], [-0.5, 0.25, 0.5]] as const) k.ball(0x2f7a3a, r, x, r * 0.8, z, 8, 6, 0.85)
  for (let i = 0; i < 8; i++) {
    const a = rnd() * PI * 2
    const r = 0.4 + rnd() * 0.35
    k.ball(i % 3 ? 0xe02a2a : 0xf28a2a, 0.13, Math.sin(a) * r, 0.5 + rnd() * 0.5, Math.cos(a) * r, 5, 3, 0.6)
  }
}

function layoutProps(b: ParkBuild): void {
  const rnd = lcg(0x9ac1f1c)
  for (const it of PACIFIC_LAYOUT.props as readonly PacificProp[]) {
    const p = place(b, 'pacific', it.at[0], it.at[1], it.yaw)
    const tone = it.tone ?? 0
    switch (it.kind) {
      case 'tiki-torch':
        tikiTorch(p)
        break
      case 'totem':
        totem(p, tone)
        break
      case 'surfboards':
        surfboards(p, tone)
        break
      case 'grass-stall':
        grassStall(p, rnd)
        break
      case 'parasol':
        thatchParasol(p)
        break
      case 'boulder':
        boulder(p, rnd)
        break
      case 'bamboo-fence':
        bambooFence(p)
        break
      case 'hibiscus':
        hibiscus(p, rnd)
        break
      case 'bench':
        bench(p, 'wood')
        break
    }
    b.clear.push({ x: it.at[0], z: it.at[1], r: 1.6 })
  }
}

/** #16 tiki 图腾门（×1.2）：双图腾柱 + 竹梁茅草顶 + 鲨齿流苏 + 顶上红燕尾叉旗 + 柱前火把。 */
function tikiGate(b: ParkBuild): void {
  const g = PACIFIC_GATE
  if (!g) return
  const p = place(b, 'pacific', g.at[0], g.at[1], g.yaw)
  const k = p.k
  const span = Math.hypot(g.posts[0][0] - g.at[0], g.posts[0][1] - g.at[1])
  let top = 0
  g.posts.forEach(([x, z], i) => {
    const e = i === 0 ? 1 : -1
    const y0 = groundHeight(x, z) - p.y
    const t = k.at(e * span, y0, 0, 0, 0, 0, 1.2)
    totemFace(t, 0, 1.3, 0.55, i)
    totemFace(t, 1.3, 1.2, 0.5, i + 1)
    totemFace(t, 2.5, 1.2, 0.48, i + 2)
    totemFace(t, 3.7, 1.0, 0.45, i + 3)
    top = Math.max(top, y0 + 4.7 * 1.2)
    p.neon.cone(FIRE, 0.2, 0.6, 6, e * (span - 0.9), y0 + 2.4, 0.9)
    k.cyl(BAMBOO_D, 0.07, 0.06, 2.4, 6, e * (span - 0.9), y0, 0.9)
    glow(p, e * (span - 0.9), y0 + 2.7, 0.9, FIRE, 1.4)
  })
  // 横梁：两道竹梁 + 茅草顶 + 鲨齿流苏
  for (const dz of [-0.35, 0.35]) k.cyl(0x8a6a3a, 0.2, 0.2, span * 2 + 1.6, 8, -(span + 0.8), top - 0.6, dz, 0, 0, -PI / 2)
  hip(k, THATCH, span * 2 + 2.4, 2.2, 1.2, 0, top - 0.35, 0, 0, span * 2)
  hip(k, THATCH_D, span * 2 + 1.6, 1.6, 1.1, 0, top - 0.1, 0, 0, span * 2 - 0.6)
  for (let i = 0; i < 14; i++) {
    const x = -span + 0.7 + (i * (span * 2 - 1.4)) / 13
    for (const e of [-1, 1]) p.cloth.at(x, top - 0.62, e * 1.08, 0, PI).cone(i % 2 ? 0xf4efe6 : 0xe8662a, 0.09, 0.32, 4)
  }
  for (const e of [-1, 1]) {
    bm(k, 0x3a2a1a, e * span * 0.5, top + 0.7, 0, e * span * 0.5, top + 3.4, 0, 0.08)
    p.cloth.geo(0xe02a2a, swallowtail(), e * span * 0.5, top + 3.35, 0, e > 0 ? 0 : PI)
  }
  shade(p, span * 2 + 2, 2.6)
  b.clear.push({ x: g.at[0], z: g.at[1], r: span + 2.5 })
}

function queueGroups(b: ParkBuild): void {
  for (const id of Object.keys(PACIFIC_QUEUES) as PacificQueueId[]) {
    const g = PACIFIC_QUEUES[id]
    if (!g) continue
    const a = queueLanesArgs(g)
    queueLanes(place(b, 'pacific', a.x, a.z, a.yaw), 'pacific', a.x0, a.dirX, a.lanes, a.pitch, a.z0, a.z1)
    const mid = (g.rails[0] + g.rails[g.rails.length - 1]) / 2
    const [cx, cz] = queueAt(g, (g.s0 + g.s1) / 2, mid)
    b.clear.push({ x: cx, z: cz, r: (g.s1 - g.s0) / 2 + 1.5 })
  }
}

function paveClears(b: ParkBuild): void {
  for (const set of PACIFIC_PAVE) {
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

function southPacificLand(b: ParkBuild): void {
  pacificLandmarks(b)
  tikiGate(b)
  layoutProps(b)
  queueGroups(b)
  paveClears(b)
  b.extra.push(...PACIFIC_SPEC.obstacles)
}
