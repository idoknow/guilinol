/**
 * 路边带道具（L1 kit，R3 定稿 · R4 照抄）：彩旗杆 / 花坛 / 灯柱 / 长椅 / 垃圾桶 / 小卖亭 / 主题排队栏 / 气球摊 / 太阳伞 / 指路牌 / 导览图牌 / 竖幅。
 * 只画进 Place（实体 → 所属片区 solid 桶随簇合批；旗面 / 篷布 → cloth；灯头 → neon；光晕 → glows；接地影 → shadows）。
 * 尺寸已含片区卡「道具 ×1.1」量级（调用方可再传 s）。招牌位一律纯色 / 纯图标，不写字（红线 1）。
 */
import * as THREE from 'three'
import { GOLD, MARBLE, WARM, glow, shade, world, type Place } from './legacy.ts'

export const PROP_COLORS = {
  flags: [0xd8452f, 0xf0b23a, 0x2f7fc0, 0x3a9a5e, 0xe8e2d2] as const,
  flowers: [0xe86a8a, 0xf2c94a, 0xd8452f, 0xf4eee4, 0xb07ad0] as const,
  balloons: [0xe84a3a, 0xf2b53a, 0x3a8ad8, 0x5ab86a, 0xe86aa8, 0x9a6ad8, 0xf4eee4] as const,
  parasols: [0xf08a7a, 0xc0482f, 0xf2c94a, 0x3a8ad8] as const,
  leaf: 0x6f9a4c,
  poleTeal: 0x2e4a4c,
  lanternRed: 0xff6a3a,
  steel: 0xc3c8cb,
} as const

// ── 灯柱 ────────────────────────────────────────────────────────────────

/** 灯柱：palace = 中国城朱红宫灯柱；candy = 正门墨绿铸铁双头灯；banner 变体附竖幅（纯色无字）。 */
export function lampPost(p: Place, variant: 'palace' | 'candy', bannerColor?: number): void {
  const k = p.k
  if (variant === 'palace') {
    k.block(0x9a2a20, 0.2, 3.1, 0.2, 0, 0, 0)
    k.block(0x6a5a4a, 0.42, 0.3, 0.42, 0, 0, 0)
    k.box(0x9a2a20, 0.9, 0.08, 0.08, 0.3, 3.0, 0)
    k.cone(0x2a2e30, 0.36, 0.22, 4, 0.62, 2.98, 0, Math.PI / 4)
    p.neon.box(PROP_COLORS.lanternRed, 0.34, 0.44, 0.34, 0.62, 2.62, 0)
    k.box(GOLD, 0.38, 0.05, 0.38, 0.62, 2.38, 0)
    glow(p, 0.62, 2.6, 0, 0xff8a50, 1.1)
  } else {
    k.cyl(PROP_COLORS.poleTeal, 0.17, 0.17, 0.4, 8, 0, 0, 0)
    k.cyl(PROP_COLORS.poleTeal, 0.075, 0.06, 3.7, 6, 0, 0.4, 0)
    k.box(PROP_COLORS.poleTeal, 1.1, 0.07, 0.07, 0, 3.92, 0)
    for (const sx of [-0.52, 0.52]) {
      p.neon.box(WARM, 0.26, 0.34, 0.26, sx, 3.66, 0)
      k.cone(PROP_COLORS.poleTeal, 0.22, 0.18, 6, sx, 3.83, 0)
      glow(p, sx, 3.62, 0, WARM, 1.0)
    }
    k.ball(GOLD, 0.09, 0, 4.12, 0, 6, 4)
  }
  if (bannerColor !== undefined) {
    // 竖幅：双横担 + 布面（白边），纯色块；整组绕杆斜 −45°（沿路 / 隔路看都不侧切，且让开 +x 灯臂）
    const kb = k.at(0, 0, 0, -Math.PI / 4)
    const cb = p.cloth.at(0, 0, 0, -Math.PI / 4)
    kb.box(0x5a5e60, 0.05, 0.05, 0.7, 0, 3.0, 0.32)
    kb.box(0x5a5e60, 0.05, 0.05, 0.7, 0, 1.35, 0.32)
    cb.plane(bannerColor, 0.6, 1.6, 0, 2.18, 0.66, Math.PI / 2)
    cb.plane(0xf4eee4, 0.62, 0.08, 0, 1.4, 0.66, Math.PI / 2)
  }
}

// ── 旗 ──────────────────────────────────────────────────────────────────

export function flagPole(p: Place, variant: 'banner' | 'pennant', color: number, phase: number, h = 5.4): void {
  const k = p.k
  const c = p.cloth
  c.phase = phase
  if (variant === 'banner') {
    k.cyl(0x6a2a20, 0.06, 0.05, h - 0.2, 6, 0, 0, 0)
    k.ball(GOLD, 0.1, 0, h - 0.12, 0, 6, 4)
    // 横担 + 幡面绕杆斜 45°：dress 的局部 +z 朝路，幡面正对路时顺路看会侧切成一条线（只剩光杆）
    const ka = k.at(0, 0, 0, Math.PI / 4)
    const ca = c.at(0, 0, 0, Math.PI / 4)
    ka.box(0x6a2a20, 0.9, 0.06, 0.06, 0.42, h - 0.45, 0)
    ca.plane(0xc4302a, 0.62, 2.5, 0.46, h - 1.75, 0)
    ca.plane(GOLD, 0.62, 0.1, 0.46, h - 3.04, 0.005)
    return
  }
  k.cyl(0xe8e6e0, 0.055, 0.045, h, 6, 0, 0, 0)
  k.ball(GOLD, 0.09, 0, h + 0.06, 0, 6, 4)
  // 三角旗同理斜 45°（顺路看不侧切）
  c.at(0, 0, 0, Math.PI / 4).plane(color, 1.5, 0.95, 0.78, h - 0.55, 0)
}

// ── 花坛 ────────────────────────────────────────────────────────────────

export function flowerbed(p: Place, variant: 'planter' | 'round' | 'long', rnd: () => number, len = 6): void {
  const k = p.k
  if (variant === 'planter') {
    k.block(0xb9b2a4, 2.0, 0.5, 2.0, 0, 0, 0)
    k.block(0x4e3a2a, 1.8, 0.05, 1.8, 0, 0.5, 0)
    k.ball(PROP_COLORS.leaf, 0.85, 0, 0.55, 0, 6, 4, 0.32)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rnd()
      k.ball(i % 2 ? 0xd8452f : 0xf2c94a, 0.2, Math.cos(a) * 0.55, 0.72, Math.sin(a) * 0.55, 5, 3)
    }
    shade(p, 2.4, 2.4)
    return
  }
  if (variant === 'long') {
    // 条石镶边长花池（沿局部 x），粉 / 红 / 黄花团
    k.block(0xc9c1b0, len, 0.42, 1.5, 0, 0, 0)
    k.block(0x5a4232, len - 0.2, 0.46, 1.25, 0, 0, 0)
    const n = Math.max(3, Math.round(len / 0.7))
    for (let i = 0; i < n; i++) {
      const x = -len / 2 + 0.4 + ((len - 0.8) * i) / Math.max(1, n - 1)
      k.ball(PROP_COLORS.flowers[(i + Math.floor(rnd() * 3)) % PROP_COLORS.flowers.length], 0.3, x, 0.62, (rnd() - 0.5) * 0.5, 6, 4, 0.75)
    }
    shade(p, len + 0.4, 1.9)
    return
  }
  k.cyl(0xc2baa8, 1.15, 1.15, 0.42, 12, 0, 0, 0)
  k.cyl(0x4e3a2a, 1.02, 1.02, 0.44, 12, 0, 0, 0)
  k.ball(PROP_COLORS.leaf, 0.98, 0, 0.44, 0, 7, 4, 0.34)
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + rnd() * 0.6
    const r = 0.45 + rnd() * 0.35
    k.ball(PROP_COLORS.flowers[(i + Math.floor(rnd() * 5)) % PROP_COLORS.flowers.length], 0.19, Math.cos(a) * r, 0.68, Math.sin(a) * r, 5, 3)
  }
  shade(p, 2.6, 2.6)
}

// ── 长椅 / 垃圾桶 ───────────────────────────────────────────────────────

/** 长椅：wood = 铸铁腿木条椅（正门）；stone = 石凳（中国城）。座面沿局部 x，背朝 −z。 */
export function bench(p: Place, variant: 'wood' | 'stone'): void {
  const k = p.k
  if (variant === 'stone') {
    k.block(0xb8b0a0, 1.8, 0.42, 0.5, 0, 0, 0)
    k.block(0xa49c8c, 0.3, 0.38, 0.42, -0.6, 0, 0)
    k.block(0xa49c8c, 0.3, 0.38, 0.42, 0.6, 0, 0)
    shade(p, 2.1, 0.9)
    return
  }
  for (const sx of [-0.7, 0.7]) k.block(0x2b3a33, 0.08, 0.44, 0.5, sx, 0, 0)
  for (let i = 0; i < 3; i++) k.box(0xa8683a, 1.7, 0.05, 0.14, 0, 0.46, -0.16 + i * 0.16)
  for (let i = 0; i < 2; i++) k.box(0xa8683a, 1.7, 0.12, 0.04, 0, 0.66 + i * 0.18, -0.27, 0, -0.12)
  shade(p, 2.0, 0.9)
}

export function bin(p: Place, variant: 'gate' | 'china'): void {
  const k = p.k
  if (variant === 'china') {
    k.cyl(0x7a3a26, 0.28, 0.3, 0.85, 8, 0, 0, 0)
    k.cyl(GOLD, 0.31, 0.31, 0.06, 8, 0, 0.6, 0)
    k.cyl(0x3e4a4c, 0.32, 0.12, 0.2, 8, 0, 0.85, 0)
    return
  }
  k.cyl(0x2f8a56, 0.26, 0.28, 0.85, 8, 0, 0, 0)
  k.cyl(0xf2efe6, 0.29, 0.29, 0.08, 8, 0, 0.62, 0)
  k.cyl(0x23704a, 0.3, 0.3, 0.1, 8, 0, 0.85, 0)
}

// ── 小卖亭 / 气球摊 / 太阳伞 ────────────────────────────────────────────

/** 小卖亭：方亭 + 条纹遮阳篷 + 柜台橱窗（夜亮）；正面 = 局部 +z。 */
export function kiosk(p: Place, body: number, roof: number, awning: readonly [number, number]): void {
  const k = p.k
  k.block(body, 3.0, 2.5, 2.2, 0, 0, 0)
  k.block(0xbdb5a5, 3.1, 0.3, 2.3, 0, 0, 0)
  k.box(roof, 3.6, 0.22, 2.8, 0, 2.62, 0)
  k.cone(roof, 2.3, 0.7, 4, 0, 2.72, 0, Math.PI / 4, 1, 0.78)
  p.neon.box(0xfff0d0, 2.4, 0.9, 0.06, 0, 1.55, 1.12)
  k.box(0xe8dcc0, 2.7, 0.08, 0.5, 0, 1.02, 1.3)
  // 条纹遮阳篷（交替色）
  for (let i = 0; i < 6; i++) p.cloth.box(awning[i % 2], 0.5, 0.06, 0.95, -1.25 + i * 0.5, 2.3, 1.45, 0, -0.42)
  // 货架色块（饮料 / 零食，纯色）
  for (let i = 0; i < 5; i++) k.box(PROP_COLORS.balloons[i], 0.3, 0.35, 0.05, -0.9 + i * 0.45, 1.6, 1.18)
  glow(p, 0, 2.2, 1.5, WARM, 1.1)
  shade(p, 3.8, 3.0)
}

export function balloonStall(p: Place, rnd: () => number): void {
  const k = p.k
  k.block(0xeadbb4, 1.7, 0.85, 0.95, 0, 0.3, 0)
  k.box(0xd8452f, 1.72, 0.12, 0.97, 0, 0.82, 0)
  for (const sx of [-0.62, 0.62]) k.cyl(0x2a2a2c, 0.28, 0.28, 0.1, 10, sx, 0.28, 0.5, 0, Math.PI / 2)
  for (const sx of [-0.78, 0.78]) k.cyl(0xe8e6e0, 0.03, 0.03, 1.5, 6, sx, 1.15, 0)
  p.cloth.phase = rnd()
  p.cloth.cone(0xd8452f, 1.25, 0.55, 8, 0, 2.62, 0)
  k.cone(0xf4eee4, 1.27, 0.12, 8, 0, 2.6, 0)
  const top = new THREE.Vector3()
  const base = new THREE.Vector3(-0.7, 1.2, -0.4)
  k.cyl(0xe8e6e0, 0.025, 0.025, 1.4, 5, -0.7, 0.3, -0.4)
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + rnd() * 0.5
    const r = 0.35 + rnd() * 0.45
    top.set(-0.7 + Math.cos(a) * r, 2.7 + rnd() * 0.9, -0.4 + Math.sin(a) * r)
    k.ball(PROP_COLORS.balloons[i % PROP_COLORS.balloons.length], 0.3, top.x, top.y, top.z, 8, 6, 1.15)
    k.beam(0xf4eee4, base, top.clone().setY(top.y - 0.32), 0.012)
  }
  glow(p, 0, 2.2, 0.6, WARM, 0.9)
  shade(p, 2.4, 1.6)
}

/** 太阳伞（八角伞面 + 白圆桌 + 2 张凳）：局部 (x, z)。 */
export function parasol(p: Place, x: number, z: number, color: number, s = 1): void {
  const k = p.k
  k.cyl(0x8a8a86, 0.05 * s, 0.05 * s, 2.5 * s, 6, x, 0, z)
  k.cyl(0xf2eee6, 0.55 * s, 0.55 * s, 0.75, 8, x, 0, z)
  for (const e of [-1, 1]) k.cyl(0xf2eee6, 0.22, 0.24, 0.45, 6, x + e * 0.95, 0, z)
  p.cloth.cone(color, 1.8 * s, 0.65 * s, 8, x, 2.15 * s, z)
  k.cone(0xf4eee4, 1.82 * s, 0.08, 8, x, 2.12 * s, z)
}

// ── 主题排队栏 ──────────────────────────────────────────────────────────

export type QueueTheme = 'gate' | 'china' | 'west' | 'dream' | 'pirate' | 'pacific' | 'europe' | 'mantuoluo'

export const QUEUE_STYLE: Readonly<Record<QueueTheme, { post: number; cap: number; rail: number; panel: number }>> = {
  // 正门：朱红立柱 + 金帽 + 翠绿扶手 + 白底朱红回纹板
  gate: { post: 0xb3231e, cap: 0xd9a53f, rail: 0x2f8a56, panel: 0xf2efe6 },
  // 中国城：深红木柱 + 金帽 + 深红木扶手 + 米白板
  china: { post: 0x8a2a22, cap: 0xd9a53f, rail: 0x7a3a26, panel: 0xede6d8 },
  // R1b-6a 西部：原木柱 + 铁帽 + 原木扶手 + 亮紫板（轰天雷栏杆色）
  west: { post: 0x6a4a30, cap: 0x2a2a2e, rail: 0x8a5a3a, panel: 0x8e3fc0 },
  // R1b-6a 梦幻：糖果红柱 + 明黄球帽 + 天蓝扶手 + 粉红板
  dream: { post: 0xe23a3a, cap: 0xffd02a, rail: 0x6ec6f0, panel: 0xf58cb8 },
  // R1b-6a 海盗：黑铁柱 + 黄铜帽 + 麻绳扶手 + 船板
  pirate: { post: 0x2a2a2e, cap: 0xd9a53f, rail: 0xc8a878, panel: 0x6a3a22 },
  // R1b-6b 南太平洋：竹柱 + 橙帽 + 竹扶手 + 图腾橙红板
  pacific: { post: 0xb89a5a, cap: 0xe8662a, rail: 0xa8824a, panel: 0xb8352a },
  // R1b-6b 欧洲岛：铸铁墨绿柱 + 金帽 + 铸铁扶手 + 鹅黄板
  europe: { post: 0x2a3a34, cap: 0xd9a53f, rail: 0x1f2a26, panel: 0xf4d36a },
  // R1b-6b 曼陀罗：原木柱 + 黑瓦帽 + 原木扶手 + 青灰板
  mantuoluo: { post: 0x7a3524, cap: 0x2e2e30, rail: 0x6a4a30, panel: 0x7b827e },
}

/** 一段主题排队栏：局部 +z 为走向，长 len（立柱 ~1.6 m 一根，扶手 + 下横档 + 每段底部装饰板）。 */
export function queueRail(p: Place, len: number, theme: QueueTheme, lx = 0, lz = 0, ry = 0): void {
  const st = QUEUE_STYLE[theme]
  const k = p.k.at(lx, 0, lz, ry)
  const n = Math.max(2, Math.round(len / 1.6) + 1)
  for (let i = 0; i < n; i++) {
    const z = -len / 2 + (i * len) / (n - 1)
    k.block(st.post, 0.14, 1.0, 0.14, 0, 0, z)
    k.block(st.cap, 0.2, 0.08, 0.2, 0, 1.0, z)
  }
  k.box(st.rail, 0.09, 0.09, len, 0, 0.98, 0)
  k.box(st.rail, 0.05, 0.05, len, 0, 0.36, 0)
  k.box(st.panel, 0.03, 0.34, len - 0.2, 0, 0.62, 0)
  k.box(st.post, 0.035, 0.06, len - 0.2, 0, 0.62, 0)
}

/**
 * IDOK-644 排队迷宫接管：片区构建期间 queueLanes 只登记（组中心 + 画法），不落笔；
 * 迷宫规划完由 flushQueueLanes 补画「中心不在已排迷宫项目旧栏范围内」的那几组（没排上迷宫的项目保留旧栏）。
 */
let deferredLanes: { x: number; z: number; run: () => void }[] | null = null

export function deferQueueLanes(): void {
  deferredLanes = []
}

/** 补画登记的旧排队栏（drop(x, z) = 组中心落在被迷宫取代的范围内 → 不画）；返回补画组数。 */
export function flushQueueLanes(drop: (x: number, z: number) => boolean): number {
  const list = deferredLanes ?? []
  deferredLanes = null
  let n = 0
  for (const d of list) {
    if (drop(d.x, d.z)) continue
    d.run()
    n++
  }
  return n
}

/**
 * 成组排队栏：lanes 条通道（宽 pitch，沿局部 +z 从 z0 到 z1），x 从 x0 起向 dirX 方向排；
 * 末端交替开口形成之字回折（S 形排队），端头立一根牌柱（纯图标：顶上金色圆牌）。
 */
export function queueLanes(p: Place, theme: QueueTheme, x0: number, dirX: 1 | -1, lanes: number, pitch: number, z0: number, z1: number): void {
  if (deferredLanes) {
    const at = world(p, x0 + (dirX * lanes * pitch) / 2, (z0 + z1) / 2)
    deferredLanes.push({ x: at.x, z: at.z, run: () => queueLanes(p, theme, x0, dirX, lanes, pitch, z0, z1) })
    return
  }
  const len = z1 - z0
  const mid = (z0 + z1) / 2
  const st = QUEUE_STYLE[theme]
  for (let i = 0; i <= lanes; i++) {
    const x = x0 + dirX * i * pitch
    // 外侧两条全长；内部隔栏交替在两端留 1.2 m 回折口
    if (i === 0 || i === lanes) {
      queueRail(p, len, theme, x, mid)
    } else {
      const gapAtFar = i % 2 === 1
      const l = len - 1.2
      queueRail(p, l, theme, x, gapAtFar ? z0 + l / 2 : z1 - l / 2)
    }
  }
  // 牌柱：入口端（z1 侧，外缘）
  const sx = x0 + dirX * lanes * pitch
  const k = p.k
  k.block(st.post, 0.18, 2.2, 0.18, sx, 0, z1 + 0.4)
  k.cyl(st.cap, 0.36, 0.36, 0.08, 12, sx, 2.25, z1 + 0.4, 0, Math.PI / 2)
  p.neon.cyl(0xfff0c8, 0.26, 0.26, 0.09, 12, sx, 2.25, z1 + 0.4, 0, Math.PI / 2)
  glow(p, sx, 2.25, z1 + 0.6, 0xfff0d0, 0.8)
}

// ── 指路牌 / 导览图牌 ───────────────────────────────────────────────────

/** 指路牌：木柱 + 三块彩色箭头板（纯色图标，不写字）。 */
export function signpost(p: Place, yaws: readonly number[] = [0.4, 2.2, -1.3]): void {
  const k = p.k
  k.cyl(0x6b4226, 0.09, 0.08, 3.0, 6, 0, 0, 0)
  k.cone(0x3e4a4c, 0.18, 0.3, 6, 0, 3.0, 0)
  yaws.forEach((a, i) => {
    const y = 2.55 - i * 0.48
    const c = PROP_COLORS.flags[i % PROP_COLORS.flags.length]
    const b = k.at(0, y, 0, a)
    b.box(c, 0.08, 0.32, 1.2, 0, 0, 0.62)
    // 箭头尖：两片斜板
    for (const e of [-1, 1]) b.box(c, 0.08, 0.2, 0.34, 0, e * 0.07, 1.3, e * 0.0, e * 0.75)
  })
}

/**
 * 实景导览图牌（静态）：深绿双柱 + 顶檐 + 画面（湖蓝水面 / 黄绿园区 / 彩色片区色块 + 红色"您在此处"点），纯图形无文字。
 * 正面 = 局部 +z。
 */
export function mapBoard(p: Place, w = 3.6, h = 2.2): void {
  const k = p.k
  for (const e of [-1, 1]) k.block(0x2b3a33, 0.18, h + 1.0, 0.18, e * (w / 2 + 0.12), 0, 0)
  k.block(0x2b3a33, w + 0.5, 0.16, 0.5, 0, h + 1.0, 0)
  k.cone(0x2f8a56, (w + 0.8) * 0.72, 0.5, 4, 0, h + 1.16, 0, Math.PI / 4, 1, 0.28)
  k.box(0xf4f1ea, w + 0.1, h + 0.1, 0.1, 0, 1.0 + h / 2, 0)
  const zf = 0.07
  const cy = 1.0 + h / 2
  // 园区底（黄绿）+ 灵湖（蓝）+ 片区色块
  k.box(0xa9c968, w - 0.2, h - 0.2, 0.02, 0, cy, zf)
  k.box(0x4aa8d8, w * 0.42, h * 0.34, 0.02, -w * 0.06, cy + h * 0.02, zf + 0.012)
  const blocks: readonly [number, number, number][] = [
    [0xe8564a, -0.36, 0.3], [0xf2c94a, -0.1, 0.34], [0xb07ad0, 0.22, 0.28], [0x3a9a5e, 0.36, -0.06],
    [0xf08a7a, 0.3, -0.32], [0xc0482f, -0.3, -0.3], [0x2f7fc0, 0.02, -0.36],
  ]
  for (const [c, fx, fy] of blocks) k.box(c, w * 0.14, h * 0.16, 0.02, fx * w, cy + fy * h, zf + 0.018)
  k.cyl(0xd0262a, 0.09, 0.09, 0.04, 10, w * 0.44, cy - h * 0.06, zf + 0.03, 0, Math.PI / 2)
  p.neon.box(0xfff0d0, w, 0.06, 0.06, 0, cy + h / 2 + 0.08, 0.18)
  glow(p, 0, cy + h / 2, 0.5, 0xfff0d0, 1.0)
  shade(p, w + 0.8, 1.0)
}

// ── 栏杆（路沿） ────────────────────────────────────────────────────────

/** 路沿栏段（局部 +z 走向）：marble = 中国城汉白玉；steel 仅保留给停车场边。 */
export function edgeRail(p: Place, variant: 'marble' | 'steel', len: number): void {
  const k = p.k
  const n = Math.max(2, Math.round(len / 1.8) + 1)
  if (variant === 'marble') {
    for (let i = 0; i < n; i++) {
      const z = -len / 2 + (i * len) / (n - 1)
      k.block(MARBLE, 0.2, 0.85, 0.2, 0, 0, z)
      k.ball(MARBLE, 0.12, 0, 0.92, z, 6, 4)
    }
    k.box(MARBLE, 0.12, 0.1, len, 0, 0.72, 0)
    k.box(MARBLE, 0.1, 0.42, len, 0, 0.32, 0)
    return
  }
  for (let i = 0; i < n; i++) {
    const z = -len / 2 + (i * len) / (n - 1)
    k.cyl(PROP_COLORS.steel, 0.035, 0.035, 0.98, 6, 0, 0, z)
  }
  k.box(PROP_COLORS.steel, 0.05, 0.05, len, 0, 0.98, 0)
  k.box(PROP_COLORS.steel, 0.035, 0.035, len, 0, 0.52, 0)
}
