// @frame plan
/**
 * 美国西部 片区构建（R1b-6a，照 china/build.ts 结构）：spec 纯数据 + ParkBuild 画法。
 * 地标（轰天雷 / 魔术城堡 / 梦幻旅程 / 1849 木屋 / 峡谷洞 / 漂流站）R4 起走立面语法包 kits/western.ts
 * （west/landmarks.ts 建筑、west/rides.ts 乘坐设施；legacy.ts 已删）；本文件补：叠木瞭望塔门楼、木屋街 / 城堡前庭 / 轰天雷广场摆件、
 * 三组主题排队栏、峡谷观景木台 + 桥头木桩、铺装不种树、夜灯。
 * 全部部件 place(b, 'west') → 按几何进 street / canyon / thunder 三簇（不新增簇）。招牌只用 C3 原文（禁止攀爬）。
 */
import * as THREE from 'three'
import { deckById, type MldLineDeck } from '../../../contract.ts'
import type { LegacyLandAdapter } from '../../core/types.ts'
import { DARK, GOLD, RUST, SIGN_BATTEN, SIGN_WOOD, WOOD_D, bm, faceWater, glow, isWater, place, shade, sign, sinkUnder, world, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { bench, flagPole, kiosk, queueLanes } from '../../kits/props.ts'
import { queueAt, queueLanesArgs } from '../queues.ts'
import { westLandmarks } from './landmarks.ts'
import { CANYON_LOOK, WEST_LAYOUT, WEST_PAVE, WEST_QUEUES, WEST_SPEC, type WestProp, type WestQueueId } from './spec.ts'

export const westLand: LegacyLandAdapter & { readonly spec: typeof WEST_SPEC } = {
  land: 'west',
  spec: WEST_SPEC,
  build: (b: ParkBuild) => wildWestLand(b),
}

const PI = Math.PI
const LOG = 0x7a5030
const LOG_D = 0x5a3a24
const DANXIA = [0xa6543a, 0xc2703f, 0x7a3a26] as const
const LAMP = 0xffb54a
const PENNANT_BLUE = 0x2f7fc0

/** 本区自带确定性随机（不动共享 b.rng）。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// ── 片区门楼：叠木瞭望塔 + 金字塔顶 + 横梁木牌 + 蓝三角旗（实拍 gate_full_baidu_04 / official_wildwest_01） ──────

function westGate(b: ParkBuild): void {
  const G = WEST_LAYOUT.gate
  const p = place(b, 'west', G.at[0], G.at[1], G.yaw)
  const k = p.k
  const tx = -G.towerOff
  const kt = k.at(tx, 0, 0)
  // 井干式叠木塔身（3.2 m 见方，交错方木 17 层到 6.2 m）+ 四角立柱
  for (let i = 0; i < 17; i++) {
    const y = 0.18 + i * 0.36
    if (i % 2) for (const e of [-1, 1]) kt.box(i % 4 === 1 ? LOG : LOG_D, 0.32, 0.32, 3.6, e * 1.5, y, 0)
    else for (const e of [-1, 1]) kt.box(i % 4 === 0 ? LOG : LOG_D, 3.6, 0.32, 0.32, 0, y, e * 1.5)
  }
  for (const sx of [-1.5, 1.5]) for (const sz of [-1.5, 1.5]) kt.cyl(LOG_D, 0.2, 0.18, 8.9, 6, sx, 0, sz)
  // 毛石墩：门楼 Place 高取门心坡道，塔 / 东立柱落在两侧低草地（约低 1.1 m）→ 石墩接地，塔身与迎客面禁攀牌中远圈也有支撑
  const towerSink = sinkUnder(p, 1.95, 1.95, tx, 0, 0.5)
  if (towerSink > 0.05) kt.block(0x9a8a76, 3.9, towerSink + 0.2, 3.9, 0, -towerSink - 0.2, 0)
  const postSink = sinkUnder(p, 0.45, 0.45, G.postOff, 0, 0.3)
  if (postSink > 0.05) k.block(0x9a8a76, 0.9, postSink + 0.2, 0.9, G.postOff, -postSink - 0.2, 0)
  // 瞭望台 + 栏杆 + 金字塔顶
  kt.block(WOOD_D, 4.0, 0.25, 4.0, 0, 6.3, 0)
  for (const e of [-1, 1]) {
    kt.box(LOG, 4.0, 0.14, 0.14, 0, 7.4, e * 1.9)
    kt.box(LOG, 0.14, 0.14, 4.0, e * 1.9, 7.4, 0)
  }
  kt.cone(RUST, 3.1, 2.3, 4, 0, 8.8, 0, PI / 4)
  kt.cone(0x4a2a1a, 3.25, 0.18, 4, 0, 8.72, 0, PI / 4)
  // 东立柱 + 横梁 + 斜撑
  k.cyl(LOG_D, 0.34, 0.28, 7.1, 7, G.postOff, 0, 0)
  k.box(LOG, G.postOff - tx - 1.2, 0.52, 0.52, (G.postOff + tx + 1.6) / 2 + 0.3, G.boomY, 0)
  bm(k, LOG_D, G.postOff, G.boomY - 1.5, 0, G.postOff - 1.5, G.boomY - 0.1, 0, 0.24)
  bm(k, LOG_D, tx + 1.6, G.boomY - 1.5, 0, tx + 3.1, G.boomY - 0.1, 0, 0.24)
  // 横梁下吊木牌（实拍英文字样不在 C3 → 只做木牌 + 马蹄铁徽，不上字）
  for (const e of [-1, 1]) k.box(0x3a3a3a, 0.05, 0.6, 0.05, 0.4 + e * 2.1, G.boomY - 0.55, 0)
  k.box(SIGN_WOOD, 5.4, 1.15, 0.16, 0.4, G.boomY - 1.4, 0)
  for (let i = 0; i < 4; i++) k.box(SIGN_BATTEN, 5.3, 0.05, 0.2, 0.4, G.boomY - 1.85 + i * 0.3, 0)
  for (const fz of [-0.1, 0.1]) {
    k.geo(GOLD, new THREE.TorusGeometry(0.36, 0.07, 4, 10, PI * 1.4).rotateZ(-PI * 0.2), 0.4, G.boomY - 1.4, fz * 1.05)
  }
  // 禁止攀爬（C3 原文，atlas noClimb）：塔身迎客面
  k.block(SIGN_WOOD, 1.5, 0.8, 0.06, tx, 1.5, 1.72)
  sign(p, 'noClimb', 1.36, tx, 1.9, 1.76)
  // 火把（夜：暖黄跳动）
  for (const [lx, lz] of [[tx + 1.75, 1.75], [tx - 1.75, 1.75], [G.postOff, 0.45]] as const) {
    k.cyl(LOG_D, 0.06, 0.05, 0.6, 5, lx, 5.7, lz)
    k.box(LOG_D, 0.08, 0.08, 0.36, lx, 5.85, lz - 0.2)
    p.neon.box(0xff9a3a, 0.2, 0.32, 0.2, lx, 6.42, lz)
    glow(p, lx, 6.5, lz, LAMP, 1.5)
  }
  shade(p, 16, 4)
  // 蓝三角旗：塔顶 + 立柱顶（落在门楼地面高 p.y 上）
  const tw = world(p, tx, 0)
  flagPole(place(b, 'west', tw.x, tw.z, G.yaw, p.y + 11.0), 'pennant', PENNANT_BLUE, 0.13, 2.4)
  const pw = world(p, G.postOff, 0)
  flagPole(place(b, 'west', pw.x, pw.z, G.yaw, p.y + 7.1), 'pennant', PENNANT_BLUE, 0.61, 1.8)
  b.clear.push({ x: G.at[0], z: G.at[1], r: 10 })
}

// ── 摆件 ───────────────────────────────────────────────────────────────────────

function hitchRail(p: Place): void {
  const k = p.k
  for (const x of [-1.4, 1.4]) k.block(LOG_D, 0.2, 1.1, 0.2, x, 0, 0)
  k.box(LOG, 3.2, 0.14, 0.14, 0, 1.0, 0)
  k.geo(0x8a8a8a, new THREE.TorusGeometry(0.12, 0.025, 3, 8), 0.5, 0.86, 0.08)
  shade(p, 3.4, 0.6)
}

function barrels(p: Place, rnd: () => number): void {
  const k = p.k
  for (const [x, z, s] of [[-0.42, 0.12, 1], [0.42, -0.1, 1], [0, 0.55, 0.9]] as const) {
    const h = 0.95 * s
    k.cyl(0x8a5a32, 0.38 * s, 0.4 * s, h, 8, x, 0, z, rnd())
    for (const y of [0.15, h - 0.2]) k.cyl(0x3a3a3a, 0.41 * s, 0.41 * s, 0.06, 8, x, y, z)
  }
  // 叠一只横放
  k.cyl(0x7a4a2a, 0.34, 0.34, 0.85, 8, 0.42, 1.27, 0.02, 0, 0, PI / 2)
  shade(p, 1.9, 1.7)
}

function wagonWheel(p: Place): void {
  const k = p.k.at(0, 0, 0, 0, -0.22)
  k.geo(LOG, new THREE.TorusGeometry(0.62, 0.07, 4, 14), 0, 0.66, 0)
  k.cyl(LOG_D, 0.12, 0.12, 0.2, 6, 0, 0.66, -0.1, 0, PI / 2)
  for (let i = 0; i < 6; i++) k.box(LOG, 0.06, 1.2, 0.05, 0, 0.66, 0, 0, 0, (i / 6) * PI)
}

function gasLamp(p: Place): void {
  const k = p.k
  k.cyl(DARK, 0.16, 0.16, 0.3, 6, 0, 0, 0)
  k.cyl(0x2a2a2a, 0.06, 0.05, 2.9, 6, 0, 0.3, 0)
  k.box(0x2a2a2a, 0.5, 0.05, 0.05, 0.2, 3.05, 0)
  p.neon.box(LAMP, 0.26, 0.36, 0.26, 0.4, 2.78, 0)
  k.cone(0x2a2a2a, 0.24, 0.22, 4, 0.4, 2.96, 0, PI / 4)
  glow(p, 0.4, 2.78, 0, LAMP, 1.2)
}

function trough(p: Place): void {
  const k = p.k
  k.block(WOOD_D, 2.0, 0.62, 0.72, 0, 0, 0)
  k.block(0x4a8ab0, 1.8, 0.04, 0.52, 0, 0.56, 0)
  for (const x of [-0.95, 0.95]) k.block(LOG_D, 0.12, 0.66, 0.8, x, 0, 0)
  shade(p, 2.3, 1.0)
}

/** 道具化仙人掌：沙土花池 + 树形仙人掌（双臂）+ 两掌仙人球（实拍门楼两侧花池）。 */
function cactus(p: Place, rnd: () => number): void {
  const k = p.k
  const GREEN = 0x4f8a3a
  k.cyl(0xc9a27a, 0.95, 0.95, 0.3, 10, 0, 0, 0)
  k.cyl(0x8a6a48, 1.0, 1.0, 0.36, 10, 0, -0.06, 0)
  const h = 2.2 + rnd() * 0.8
  k.cyl(GREEN, 0.26, 0.22, h, 8, 0, 0.3, 0)
  k.ball(GREEN, 0.22, 0, 0.3 + h, 0, 8, 5)
  for (const e of [-1, 1]) {
    const ay = 0.9 + rnd() * 0.6
    k.box(GREEN, 0.5, 0.26, 0.26, e * 0.36, 0.3 + ay, 0)
    k.cyl(GREEN, 0.15, 0.13, 0.75, 7, e * 0.58, 0.3 + ay, 0)
    k.ball(GREEN, 0.13, e * 0.58, 1.05 + ay, 0, 6, 4)
  }
  for (const [x, z] of [[-0.55, 0.45], [0.5, -0.5]] as const) {
    k.ball(0x5a9a44, 0.28, x, 0.48, z, 7, 5, 0.8, 1, 0.45)
    k.ball(0xe86a8a, 0.07, x, 0.74, z, 5, 3)
  }
}

/** 驿站马车（STAGE COACH 合影点）：红车厢 + 黄轮 + 顶行李 + 车辕朝局部 +z。 */
function stagecoach(p: Place): void {
  const k = p.k
  const RED = 0xa83a2a
  const YEL = 0xe0b030
  k.block(RED, 1.6, 1.4, 2.4, 0, 0.75, -0.2)
  k.box(0x3a2416, 1.66, 0.12, 2.5, 0, 2.2, -0.2)
  for (const e of [-1, 1]) {
    k.box(0xf2e2b0, 0.04, 0.6, 0.7, e * 0.82, 1.55, -0.2)
    k.box(YEL, 0.04, 0.08, 2.4, e * 0.82, 0.8, -0.2)
  }
  for (const [x, z, r] of [[-0.95, 0.75, 0.55], [0.95, 0.75, 0.55], [-0.95, -1.2, 0.75], [0.95, -1.2, 0.75]] as const) {
    k.geo(YEL, new THREE.TorusGeometry(r, 0.07, 4, 12).rotateY(PI / 2), x, r, z)
    k.box(YEL, 0.05, r * 2, 0.05, x, r, z)
    k.box(YEL, 0.05, 0.05, r * 2, x, r, z)
  }
  // 顶行李（木箱 + 皮箱）
  k.block(0x8a5a32, 1.0, 0.4, 0.8, -0.1, 2.26, -0.6)
  k.block(0x5a3a24, 0.7, 0.3, 0.6, 0.2, 2.26, 0.3)
  // 车辕 + 驾座
  bm(k, LOG_D, -0.4, 0.6, 1.0, -0.3, 0.45, 2.6, 0.08)
  bm(k, LOG_D, 0.4, 0.6, 1.0, 0.3, 0.45, 2.6, 0.08)
  k.block(LOG, 1.4, 0.12, 0.5, 0, 1.6, 1.15)
  shade(p, 2.4, 4.4)
}

/** 丹霞红岩尖：水平层理（三色环带）+ 收分尖顶（实拍门楼两侧红岩柱，C3 丹霞色板）。 */
function redSpire(p: Place, tone: number, rnd: () => number): void {
  const k = p.k
  const H = 7.5 + tone * 1.6
  const n = 6
  for (let i = 0; i < n; i++) {
    const t0 = i / n
    const r0 = 2.2 * (1 - t0 * 0.72)
    const r1 = 2.2 * (1 - (t0 + 1 / n) * 0.72)
    k.cyl(DANXIA[(i + tone) % 3], r0, r1, H / n + 0.02, 7, (rnd() - 0.5) * 0.2, (H * i) / n, (rnd() - 0.5) * 0.2, rnd() * PI)
  }
  k.cone(DANXIA[(tone + 1) % 3], 2.2 * 0.28, 1.1, 7, 0, H, 0)
  k.ball(DANXIA[2], 1.1, 1.6, 0.5, 0.6, 6, 4, 0.6)
}

function boulder(p: Place): void {
  p.k.ball(DANXIA[0], 1.3, 0, 0.55, 0, 7, 5, 0.7, 1.1, 0.9)
  p.k.ball(DANXIA[2], 0.7, 0.9, 0.3, 0.5, 6, 4, 0.7)
}

function warning(p: Place): void {
  p.k.block(LOG_D, 0.1, 1.5, 0.1, 0, 0, 0)
  p.k.block(0xf4f1ea, 1.0, 0.54, 0.05, 0, 1.2, 0.05)
  sign(p, 'noClimb', 0.92, 0, 1.47, 0.09)
}

const KIOSK = { body: 0xc9a27a, roof: RUST, awning: [0xa83a2a, 0xf2e2b0] as const }

function layoutProps(b: ParkBuild): void {
  const rnd = lcg(0x77e57644)
  for (const it of WEST_LAYOUT.props as readonly WestProp[]) {
    const p = place(b, 'west', it.at[0], it.at[1], it.yaw)
    switch (it.kind) {
      case 'hitch':
        hitchRail(p)
        break
      case 'barrels':
        barrels(p, rnd)
        break
      case 'wheel':
        wagonWheel(p)
        break
      case 'lamp':
        gasLamp(p)
        break
      case 'trough':
        trough(p)
        break
      case 'cactus':
        cactus(p, rnd)
        break
      case 'stagecoach':
        stagecoach(p)
        break
      case 'kiosk':
        kiosk(p, KIOSK.body, KIOSK.roof, KIOSK.awning)
        break
      case 'bench':
        bench(p, 'wood')
        break
      case 'spire':
        redSpire(p, it.tone ?? 0, rnd)
        break
      case 'boulder':
        boulder(p)
        break
      case 'warning':
        warning(p)
        break
    }
    b.clear.push({ x: it.at[0], z: it.at[1], r: it.kind === 'spire' ? 3.2 : 1.6 })
  }
}

// ── 主题排队栏 ─────────────────────────────────────────────────────────────────

function queueGroups(b: ParkBuild): void {
  for (const id of Object.keys(WEST_QUEUES) as WestQueueId[]) {
    const g = WEST_QUEUES[id]
    if (!g) continue
    const a = queueLanesArgs(g)
    queueLanes(place(b, 'west', a.x, a.z, a.yaw), 'west', a.x0, a.dirX, a.lanes, a.pitch, a.z0, a.z1)
    const mid = (g.rails[0] + g.rails[g.rails.length - 1]) / 2
    const [cx, cz] = queueAt(g, (g.s0 + g.s1) / 2, mid)
    b.clear.push({ x: cx, z: cz, r: (g.s1 - g.s0) / 2 + 1.5 })
  }
}

// ── 峡谷观景木台 + 桥头木桩（修 5：桥头接地坪见 WEST_PAVE） ─────────────────────────────

function canyonDeck(b: ParkBuild): void {
  const [x, z] = CANYON_LOOK
  if (!isWater(x, z)) {
    const p = place(b, 'west', x, z, faceWater(x, z))
    const k = p.k
    k.block(WOOD_D, 4.4, 0.28, 3.2, 0, 0, 0)
    for (let i = 0; i < 6; i++) k.box(0x8a6a48, 4.3, 0.02, 0.44, 0, 0.29, -1.3 + i * 0.52)
    // 临水一侧 + 两侧木栏（不挡后侧来路）
    for (const lx of [-2.1, -0.7, 0.7, 2.1]) k.block(LOG_D, 0.14, 1.1, 0.14, lx, 0.28, 1.5)
    k.box(LOG, 4.4, 0.12, 0.12, 0, 1.3, 1.5)
    k.box(LOG, 4.4, 0.1, 0.1, 0, 0.85, 1.5)
    for (const e of [-1, 1]) {
      k.block(LOG_D, 0.14, 1.1, 0.14, e * 2.1, 0.28, 0)
      k.box(LOG, 0.12, 0.12, 1.6, e * 2.1, 1.3, 0.75)
    }
    glow(p, 0, 1.6, 1.5, LAMP, 0.9)
    const w = (lx: number, lz: number) => ({ x: x + lx * Math.cos(p.ry) + lz * Math.sin(p.ry), z: z - lx * Math.sin(p.ry) + lz * Math.cos(p.ry) })
    const a = w(-2.2, 1.5)
    const c = w(2.2, 1.5)
    b.extra.push({ kind: 'box', x: (a.x + c.x) / 2, z: (a.z + c.z) / 2, hw: 2.2, hd: 0.1, rot: p.ry, label: 'west-canyon-deck-rail' })
  }
  const deck = deckById('canyonRafting') as MldLineDeck | undefined
  if (!deck || deck.axis.length < 2) return
  const ax = deck.axis
  for (const [end, prev] of [[ax[0], ax[1]], [ax[ax.length - 1], ax[ax.length - 2]]] as const) {
    const dx = end[0] - prev[0]
    const dz = end[1] - prev[1]
    const L = Math.hypot(dx, dz) || 1
    const ux = dx / L
    const uz = dz / L
    const off = deck.halfWidth + 0.35
    for (const e of [-1, 1]) {
      const px = end[0] + ux * 0.6 + uz * off * e
      const pz = end[1] + uz * 0.6 - ux * off * e
      if (isWater(px, pz)) continue
      const p = place(b, 'west', px, pz, Math.atan2(ux, uz))
      p.k.cyl(LOG_D, 0.2, 0.17, 1.4, 6, 0, 0, 0)
      p.k.ball(LOG, 0.2, 0, 1.42, 0, 6, 4)
      p.k.geo(0xc9a27a, new THREE.TorusGeometry(0.22, 0.04, 3, 8).rotateX(PI / 2), 0, 1.1, 0)
      b.extra.push({ kind: 'circle', x: px, z: pz, r: 0.25, label: 'west-bridge-post' })
    }
  }
}

// ── 铺装不种树 ─────────────────────────────────────────────────────────────────

function paveClears(b: ParkBuild): void {
  for (const set of WEST_PAVE) {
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

function wildWestLand(b: ParkBuild): void {
  westLandmarks(b)
  westGate(b)
  layoutProps(b)
  queueGroups(b)
  canyonDeck(b)
  paveClears(b)
  b.extra.push(...WEST_SPEC.obstacles)
}
