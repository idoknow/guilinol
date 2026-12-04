// @frame plan
/**
 * 曼佗罗园 片区构建（R1b-6b，照 pirate/build.ts 结构）：spec 纯数据 + ParkBuild 画法。
 * 地标（月老阁 / 福满云天 / 游湖码头）沿用 legacy.ts 画法（本轮已改：月老阁汉白玉望柱栏 + 檐下红灯笼 ×1.3 + 鸱吻；
 * 码头台面改 contract 栈台高、补跳板 + 门架牌）。本文件补：#19 起点白石圆塔堡门（mld_mandala_1_03，无字绿匾）、
 * 月老堤白石望柱栏 + 红挂灯（mld_mandala_1_08）、湖岸石灯笼 / 美人靠 / 竹篱 / 红挂灯柱 / 太湖石 / 茶花丛、堤头姻缘树红绸、
 * 福满云天排队栏。全部部件 place(b, 'mantuoluo') → 按几何进 yuelao / fuman / pier 三簇（不新增簇）。道具无字（红线 1）。
 */
import type { LegacyLandAdapter } from '../../core/types.ts'
import { GOLD, MARBLE, glow, hip, isWater, place, rockGeo, shade, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { kiosk, queueLanes } from '../../kits/props.ts'
import { CAUSE_WALK_HALF, groundHeight } from '../../terrain.ts'
import { queueAt, queueLanesArgs } from '../queues.ts'
import { mantuoluoLandmarks } from './legacy.ts'
import { CAUSE, MANTUOLUO_GATE, MANTUOLUO_LAYOUT, MANTUOLUO_PAVE, MANTUOLUO_QUEUES, MANTUOLUO_SPEC, type MantuoluoProp, type MantuoluoQueueId } from './spec.ts'

export const mantuoluoLand: LegacyLandAdapter & { readonly spec: typeof MANTUOLUO_SPEC } = {
  land: 'mantuoluo',
  spec: MANTUOLUO_SPEC,
  build: (b: ParkBuild) => mantuoluoGardenLand(b),
}

const PI = Math.PI
const STONE = 0x9a9e96
const STONE_D = 0x7b827e
const LOG = 0x7a3524
const TILE = 0x2e2e30
const LANTERN = 0xff4a30
const BAMBOO = 0x8f9a4e
const LEAF = 0x3f6a3a
const CAMELLIA = 0xe0466a
const PLAQUE = 0x2f8a56

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 石灯笼：台座 + 柱 + 火袋（暖光）+ 四坡笠石 + 宝珠。 */
function stoneLantern(p: Place): void {
  const k = p.k
  k.block(STONE_D, 0.75, 0.18, 0.75, 0, 0, 0)
  k.cyl(STONE, 0.16, 0.14, 0.62, 8, 0, 0.18, 0)
  k.block(STONE, 0.62, 0.1, 0.62, 0, 0.8, 0)
  for (const [x, z] of [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]] as const) k.block(STONE, 0.1, 0.42, 0.1, x, 0.9, z)
  p.neon.block(0xffc070, 0.34, 0.34, 0.34, 0, 0.94, 0)
  hip(k, STONE_D, 0.95, 0.95, 0.34, 0, 1.32, 0, 0, 0)
  k.ball(STONE, 0.1, 0, 1.74, 0, 6, 4)
  glow(p, 0, 1.1, 0, 0xffb060, 0.6)
}

/** 美人靠：红褐原木坐凳 + 外倾弧背（侗桥长廊同款），局部 +z 朝路。 */
function meirenkao(p: Place): void {
  const k = p.k
  k.box(LOG, 2.0, 0.1, 0.46, 0, 0.46, 0)
  for (const x of [-0.85, 0.85]) k.block(LOG, 0.12, 0.41, 0.4, x, 0, 0)
  for (let i = 0; i < 9; i++) k.box(LOG, 0.06, 0.62, 0.04, -0.8 + i * 0.2, 0.78, -0.3, 0, -0.38)
  k.box(LOG, 2.0, 0.08, 0.1, 0, 1.06, -0.42)
  shade(p, 2.2, 0.8)
}

/** 竹篱：竹竿一排 + 两道横档 + 扎绳。 */
function bambooFence(p: Place): void {
  const k = p.k
  for (let i = 0; i <= 8; i++) k.cyl(BAMBOO, 0.045, 0.04, 1.05 + (i % 2) * 0.12, 5, -1.4 + i * 0.35, 0, 0)
  for (const y of [0.35, 0.85]) k.box(0x7a8a3e, 2.9, 0.05, 0.05, 0, y, 0.05)
  for (let i = 0; i <= 8; i += 2) k.box(0x6e5232, 0.09, 0.06, 0.09, -1.4 + i * 0.35, 0.85, 0.05)
}

/** 红挂灯柱（C3 挂灯 ×1.3）：深色木柱 + 挑臂 + 红灯笼 + 金箍 + 穗。 */
function lanternPost(p: Place): void {
  const k = p.k
  k.cyl(0x3a2a20, 0.09, 0.08, 2.9, 6, 0, 0, 0)
  k.box(0x3a2a20, 0.08, 0.08, 0.7, 0, 2.8, 0.3)
  k.cyl(0x1f1f22, 0.015, 0.015, 0.25, 4, 0, 2.55, 0.6)
  p.neon.ball(LANTERN, 0.32, 0, 2.18, 0.6, 8, 6, 1.3)
  for (const y of [1.74, 2.6]) p.neon.cyl(GOLD, 0.17, 0.17, 0.06, 6, 0, y, 0.6)
  k.box(LANTERN, 0.05, 0.3, 0.05, 0, 1.55, 0.6)
  glow(p, 0, 2.18, 0.6, LANTERN, 1.17)
}

/** 月老姻缘树：粗干 + 团状树冠 + 满挂红绸（cloth 随风）+ 石围 + 红许愿牌架。 */
function wishTree(p: Place, rnd: () => number): void {
  const k = p.k
  k.cyl(0x5a3e2a, 0.42, 0.3, 3.0, 8, 0, 0, 0)
  for (const a of [0.3, 2.4, 4.4]) k.at(0, 2.6, 0, a).cyl(0x5a3e2a, 0.18, 0.1, 1.6, 6, 0, 0, 0, 0, 0, 0.7)
  for (const [x, y, z, r] of [[0, 4.6, 0, 2.2], [1.5, 4.0, 0.4, 1.5], [-1.4, 4.1, 0.6, 1.5], [0.2, 4.0, -1.5, 1.4], [0.3, 5.6, 0.2, 1.4]] as const) k.ball(LEAF, r, x, y, z, 8, 6, 0.8)
  for (let i = 0; i < 26; i++) {
    const a = rnd() * PI * 2
    const r = 1.0 + rnd() * 1.6
    const y = 2.4 + rnd() * 1.5
    p.cloth.box(i % 5 === 0 ? GOLD : LANTERN, 0.07, 0.75 + rnd() * 0.5, 0.02, Math.sin(a) * r, y, Math.cos(a) * r, a)
  }
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * PI * 2
    k.block(STONE, 0.22, 0.5, 0.22, Math.sin(a) * 1.3, 0, Math.cos(a) * 1.3)
  }
  const rack = k.at(0, 0, 1.9)
  for (const x of [-0.9, 0.9]) rack.block(0x3a2a20, 0.1, 1.5, 0.1, x, 0, 0)
  rack.box(0x3a2a20, 2.0, 0.08, 0.08, 0, 1.45, 0)
  for (let i = 0; i < 7; i++) rack.box(LANTERN, 0.16, 0.24, 0.02, -0.72 + i * 0.24, 1.22 - (i % 2) * 0.05, 0.05)
  shade(p, 4.6, 4.6)
}

/** 太湖石。 */
function taihuRock(p: Place, rnd: () => number): void {
  p.k.geo(0xb4b6ae, rockGeo(1, Math.floor(rnd() * 9973), 0.75, 1.5, 0.6, { jit: 0.3 }), 0, 1.2, 0)
  p.k.block(STONE_D, 1.3, 0.2, 1.0, 0, 0, 0)
}

/** 茶花丛（C3 茶花 #E0466A）。 */
function camellia(p: Place, rnd: () => number): void {
  const k = p.k
  for (const [x, z, r] of [[0, 0, 0.75], [0.6, 0.2, 0.55], [-0.5, 0.3, 0.55]] as const) k.ball(LEAF, r, x, r * 0.8, z, 8, 6, 0.85)
  for (let i = 0; i < 9; i++) {
    const a = rnd() * PI * 2
    const r = 0.45 + rnd() * 0.35
    k.ball(CAMELLIA, 0.1, Math.sin(a) * r, 0.55 + rnd() * 0.55, Math.cos(a) * r, 5, 3)
  }
}

function layoutProps(b: ParkBuild): void {
  const rnd = lcg(0x6440a7)
  for (const it of MANTUOLUO_LAYOUT.props as readonly MantuoluoProp[]) {
    const p = place(b, 'mantuoluo', it.at[0], it.at[1], it.yaw)
    switch (it.kind) {
      case 'stone-lantern':
        stoneLantern(p)
        break
      case 'meirenkao':
        meirenkao(p)
        break
      case 'bamboo-fence':
        bambooFence(p)
        break
      case 'lantern-post':
        lanternPost(p)
        break
      case 'wish-tree':
        wishTree(p, rnd)
        break
      case 'taihu-rock':
        taihuRock(p, rnd)
        break
      case 'camellia':
        camellia(p, rnd)
        break
      case 'kiosk':
        kiosk(p, 0xf2efe6, TILE, [LOG, 0xf2c21a])
        break
    }
    b.clear.push({ x: it.at[0], z: it.at[1], r: it.kind === 'wish-tree' ? 3.2 : 1.6 })
  }
}

/** #19 起点白石圆塔堡门（mld_mandala_1_03）：圆塔 ×1.2 + 方柱 + 门楣双小亭 + 无字绿匾（无「曼佗罗园」图集键，红线 1）。 */
function gate(b: ParkBuild): void {
  const g = MANTUOLUO_GATE
  if (!g) return
  const p = place(b, 'mantuoluo', g.at[0], g.at[1], g.yaw)
  const k = p.k
  const span = Math.hypot(g.posts[0][0] - g.at[0], g.posts[0][1] - g.at[1])
  const yT = groundHeight(g.posts[0][0], g.posts[0][1]) - p.y
  const yP = groundHeight(g.posts[1][0], g.posts[1][1]) - p.y
  // 圆塔（右 = 局部 +x）
  k.cyl(MARBLE, 1.7, 1.6, 7.6, 14, span, yT - 0.4, 0)
  for (const y of [3.0, 5.6]) k.cyl(0xe6e1d6, 1.78, 1.78, 0.22, 14, span, yT + y, 0)
  k.cyl(MARBLE, 1.9, 1.9, 0.5, 14, span, yT + 7.0, 0)
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * PI * 2
    k.block(MARBLE, 0.5, 0.6, 0.35, span + Math.sin(a) * 1.7, yT + 7.5, Math.cos(a) * 1.7, a)
  }
  for (const y of [2.0, 4.4]) p.neon.box(0xffd08a, 0.35, 0.6, 0.06, span - 1.62, yT + y, 0, PI / 2)
  // 方柱（左）
  k.block(MARBLE, 1.4, 5.6, 1.4, -span, yP - 0.3, 0)
  k.block(0xe6e1d6, 1.7, 0.3, 1.7, -span, yP + 5.3, 0)
  // 门楣 + 双小亭
  const ly = Math.max(yT, yP) + 4.4
  k.block(MARBLE, span * 2, 1.0, 1.5, 0, ly, 0)
  k.block(0xe6e1d6, span * 2 + 0.2, 0.16, 1.7, 0, ly + 1.0, 0)
  for (const x of [-span * 0.42, span * 0.42]) {
    k.block(MARBLE, 1.5, 0.9, 1.2, x, ly + 1.16, 0)
    hip(k, 0x6a6e70, 2.0, 1.6, 0.6, x, ly + 2.06, 0, 0, 0.5)
  }
  // 无字绿匾（两面）
  for (const e of [-1, 1]) {
    k.box(PLAQUE, 2.6, 0.62, 0.06, 0, ly + 0.5, e * 0.78)
    k.box(GOLD, 2.72, 0.06, 0.07, 0, ly + 0.84, e * 0.78)
    k.box(GOLD, 2.72, 0.06, 0.07, 0, ly + 0.16, e * 0.78)
  }
  // 墨绿铁栅门扇（开靠塔侧）
  for (let i = 0; i < 7; i++) k.box(0x1f3a2a, 0.05, 2.3, 0.05, span - 1.9 - i * 0.18, 1.15, 1.0)
  k.box(0x1f3a2a, 1.3, 0.06, 0.06, span - 2.45, 2.28, 1.0)
  glow(p, 0, ly - 0.3, 0, 0xffd08a, 1.1)
  shade(p, span * 2 + 3.4, 3.4)
  b.clear.push({ x: g.at[0], z: g.at[1], r: span + 2.5 })
}

/** 月老堤白石望柱栏（只沿临水一侧画）+ 每 3 根望柱一盏红挂灯（C3 ×1.3）。 */
function causeway(b: ParkBuild): void {
  const line = CAUSE.length > 2 ? CAUSE.slice(0, CAUSE.length - 1) : CAUSE
  const off = CAUSE_WALK_HALF - 0.25
  let n = 0
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]
    const [cx, cz] = line[i]
    const L = Math.hypot(cx - ax, cz - az)
    if (L < 0.5) continue
    const ux = (cx - ax) / L
    const uz = (cz - az) / L
    const p = place(b, 'mantuoluo', ax, az, Math.atan2(ux, uz))
    const steps = Math.max(1, Math.round(L / 1.8))
    for (const e of [-1, 1]) {
      // 局部 +x = (uz, −ux)
      const nx = e * uz
      const nz = -e * ux
      let prev: { lz: number; y: number } | null = null
      for (let j = 0; j <= steps; j++) {
        const lz = (L * j) / steps
        const wx = ax + ux * lz + nx * off
        const wz = az + uz * lz + nz * off
        if (!isWater(wx + nx * 1.0, wz + nz * 1.0)) {
          prev = null
          continue
        }
        const y = groundHeight(wx, wz) - p.y
        p.k.block(MARBLE, 0.2, 0.92, 0.2, e * off, y, lz)
        p.k.ball(MARBLE, 0.12, e * off, y + 1.0, lz, 6, 4)
        if (prev) p.k.box(MARBLE, 0.1, 0.1, lz - prev.lz, e * off, (y + prev.y) / 2 + 0.78, (lz + prev.lz) / 2, 0, Math.atan2(prev.y - y, lz - prev.lz))
        if ((n++ + (e > 0 ? 1 : 0)) % 3 === 0) {
          p.k.cyl(0x3a2a20, 0.05, 0.05, 1.0, 5, e * off, y + 1.0, lz)
          p.neon.ball(LANTERN, 0.24, e * off, y + 1.72, lz, 8, 6, 1.3)
          glow(p, e * off, y + 1.75, lz, LANTERN, 0.9)
        }
        prev = { lz, y }
      }
    }
  }
}

function queueGroups(b: ParkBuild): void {
  for (const id of Object.keys(MANTUOLUO_QUEUES) as MantuoluoQueueId[]) {
    const g = MANTUOLUO_QUEUES[id]
    if (!g) continue
    const a = queueLanesArgs(g)
    queueLanes(place(b, 'mantuoluo', a.x, a.z, a.yaw), 'mantuoluo', a.x0, a.dirX, a.lanes, a.pitch, a.z0, a.z1)
    const mid = (g.rails[0] + g.rails[g.rails.length - 1]) / 2
    const [cx, cz] = queueAt(g, (g.s0 + g.s1) / 2, mid)
    b.clear.push({ x: cx, z: cz, r: (g.s1 - g.s0) / 2 + 1.5 })
  }
}

function paveClears(b: ParkBuild): void {
  for (const set of MANTUOLUO_PAVE) {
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

function mantuoluoGardenLand(b: ParkBuild): void {
  mantuoluoLandmarks(b)
  gate(b)
  causeway(b)
  layoutProps(b)
  queueGroups(b)
  paveClears(b)
  b.extra.push(...MANTUOLUO_SPEC.obstacles)
}
