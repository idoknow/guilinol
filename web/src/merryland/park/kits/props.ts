/**
 * 路边带道具（L1 kit，R3 定稿 · R4 照抄）：彩旗杆 / 花坛 / 灯柱 / 长椅 / 垃圾桶 / 小卖亭 / 主题排队栏 / 气球摊 / 太阳伞 / 指路牌 / 导览图牌 / 竖幅。
 * 只画进 Place（实体 → 所属片区 solid 桶随簇合批；旗面 / 篷布 → cloth；灯头 → neon；光晕 → glows；接地影 → shadows）。
 * 尺寸已含片区卡「道具 ×1.1」量级（调用方可再传 s）。招牌位一律纯色 / 纯图标，不写字（红线 1）。
 */
import * as THREE from 'three'
import { GOLD, MARBLE, WARM, glow, shade, world, type Kit, type Place } from './legacy.ts'
import { WINDOW_GLASS } from '../style/night.ts'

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

/** 灯柱：palace = 中国城朱红宫灯柱；candy = 正门欧式仿古铸铁双头灯（花纹底座 / 收腰柱身 / 卷草灯臂 / 六角宫灯）；banner 变体附竖幅。 */
export function lampPost(p: Place, variant: 'palace' | 'candy', bannerColor?: number): void {
  const k = p.k
  if (variant === 'palace') {
    k.block(0x8a8274, 0.5, 0.12, 0.5, 0, 0, 0)
    k.block(0x6a5a4a, 0.42, 0.3, 0.42, 0, 0.12, 0)
    k.cyl(0x5a4a3c, 0.26, 0.2, 0.1, 8, 0, 0.42, 0)
    k.block(0x9a2a20, 0.2, 3.1, 0.2, 0, 0, 0)
    k.cyl(0x7a1e18, 0.13, 0.13, 0.1, 6, 0, 1.5, 0, 0, 0, 0, true)
    k.box(0x9a2a20, 0.9, 0.08, 0.08, 0.3, 3.0, 0)
    k.box(0x7a1e18, 0.05, 0.2, 0.05, 0.62, 2.9, 0)
    k.cone(0x2a2e30, 0.36, 0.22, 4, 0.62, 2.98, 0, Math.PI / 4)
    p.neon.box(PROP_COLORS.lanternRed, 0.34, 0.44, 0.34, 0.62, 2.62, 0)
    // 宫灯金骨架 + 上下金帽
    for (const e of [-1, 1]) k.box(GOLD, 0.02, 0.44, 0.36, 0.62 + e * 0.17, 2.62, 0)
    k.box(GOLD, 0.36, 0.04, 0.36, 0.62, 2.84, 0)
    k.box(GOLD, 0.38, 0.05, 0.38, 0.62, 2.38, 0)
    glow(p, 0.62, 2.6, 0, 0xff8a50, 1.1)
  } else {
    const iron = PROP_COLORS.poleTeal
    const ironD = 0x223a3c
    // 仿古铸铁花纹底座：石垫 + 两级收分 + 四只卷草足
    k.block(0x9a948a, 0.46, 0.1, 0.46, 0, 0, 0)
    k.cyl(iron, 0.2, 0.15, 0.3, 8, 0, 0.1, 0)
    k.cyl(ironD, 0.13, 0.17, 0.12, 8, 0, 0.4, 0)
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4
      k.ball(iron, 0.055, Math.cos(a) * 0.17, 0.16, Math.sin(a) * 0.17, 4, 3)
    }
    // 收腰柱身（下粗上细 + 腰箍 + 顶箍）
    k.cyl(iron, 0.085, 0.06, 1.5, 6, 0, 0.52, 0)
    k.cyl(ironD, 0.1, 0.1, 0.09, 6, 0, 2.02, 0)
    k.cyl(iron, 0.06, 0.048, 1.75, 6, 0, 2.11, 0)
    k.cyl(ironD, 0.09, 0.07, 0.1, 6, 0, 3.86, 0)
    // 双侧雕花卷草灯臂 + 六角玻璃宫灯罩
    for (const sx of [-0.52, 0.52]) {
      k.beam(iron, new THREE.Vector3(0, 3.72, 0), new THREE.Vector3(sx * 0.6, 3.94, 0), 0.045)
      k.beam(iron, new THREE.Vector3(sx * 0.6, 3.94, 0), new THREE.Vector3(sx, 3.88, 0), 0.04)
      k.ball(iron, 0.05, sx * 0.62, 3.8, 0, 4, 3)
      k.cyl(ironD, 0.02, 0.02, 0.14, 4, sx, 3.74, 0)
      p.neon.cyl(WARM, 0.15, 0.12, 0.32, 6, sx, 3.44, 0)
      k.cyl(iron, 0.18, 0.18, 0.035, 6, sx, 3.76, 0)
      k.cyl(iron, 0.14, 0.14, 0.035, 6, sx, 3.42, 0)
      for (let m = 0; m < 3; m++) k.box(ironD, 0.015, 0.32, 0.31, sx, 3.6, 0, (m / 3) * Math.PI)
      k.cone(iron, 0.2, 0.16, 6, sx, 3.79, 0)
      k.ball(GOLD, 0.045, sx, 3.97, 0, 4, 3)
      k.ball(ironD, 0.04, sx, 3.38, 0, 4, 3)
      glow(p, sx, 3.6, 0, WARM, 1.0)
    }
    k.ball(GOLD, 0.09, 0, 4.08, 0, 6, 4)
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

/** 立体四瓣花簇（花瓣压扁球 + 黄蕊），供花坛 / 花池复用。 */
function flowerCluster(k: Kit, x: number, y: number, z: number, c: number, r = 1): void {
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2
    k.ball(c, 0.1 * r, x + Math.cos(a) * 0.09 * r, y, z + Math.sin(a) * 0.09 * r, 4, 2, 0.5)
  }
  k.ball(0xf2c94a, 0.06 * r, x, y + 0.03 * r, z, 4, 2)
}

export function flowerbed(p: Place, variant: 'planter' | 'round' | 'long', rnd: () => number, len = 6): void {
  const k = p.k
  if (variant === 'planter') {
    // 多层倒角石沿：基座 / 收分池身 / 出檐压顶 + 分层绿植 + 立体花簇
    k.block(0xb9b2a4, 2.0, 0.12, 2.0, 0, 0, 0)
    k.block(0xa89f8e, 1.86, 0.3, 1.86, 0, 0.12, 0)
    k.block(0xcfc7b6, 2.02, 0.1, 2.02, 0, 0.42, 0)
    k.block(0x4e3a2a, 1.7, 0.06, 1.7, 0, 0.46, 0)
    k.ball(PROP_COLORS.leaf, 0.8, 0, 0.58, 0, 6, 4, 0.34)
    k.ball(0x5d8a42, 0.5, 0.3, 0.62, 0.2, 5, 3, 0.4)
    k.ball(0x86ac58, 0.42, -0.32, 0.64, -0.18, 5, 3, 0.42)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rnd()
      flowerCluster(k, Math.cos(a) * 0.55, 0.78, Math.sin(a) * 0.55, i % 2 ? 0xd8452f : 0xf2c94a, 1.1)
    }
    shade(p, 2.4, 2.4)
    return
  }
  if (variant === 'long') {
    // 条石镶边长花池（沿局部 x）：三层石沿 + 绿植垫层 + 粉 / 红 / 黄花簇
    k.block(0xc9c1b0, len, 0.12, 1.5, 0, 0, 0)
    k.block(0xb5ac9a, len - 0.14, 0.24, 1.38, 0, 0.12, 0)
    k.block(0xd6cdba, len + 0.06, 0.09, 1.56, 0, 0.36, 0)
    k.block(0x5a4232, len - 0.24, 0.06, 1.2, 0, 0.42, 0)
    const n = Math.max(3, Math.round(len / 0.7))
    for (let i = 0; i < n; i++) {
      const x = -len / 2 + 0.4 + ((len - 0.8) * i) / Math.max(1, n - 1)
      const zr = (rnd() - 0.5) * 0.5
      k.ball(i % 2 ? PROP_COLORS.leaf : 0x5d8a42, 0.3, x, 0.52, zr, 5, 3, 0.55)
      flowerCluster(k, x, 0.7, zr, PROP_COLORS.flowers[(i + Math.floor(rnd() * 3)) % PROP_COLORS.flowers.length], 1.2)
    }
    shade(p, len + 0.4, 1.9)
    return
  }
  // 圆花坛：三层倒角石圈 + 分层绿植 + 立体花簇
  k.cyl(0xb5ac9a, 1.15, 1.1, 0.14, 12, 0, 0, 0)
  k.cyl(0xc2baa8, 1.08, 1.04, 0.26, 12, 0, 0.14, 0)
  k.cyl(0xd6cdba, 1.18, 1.18, 0.09, 12, 0, 0.4, 0)
  k.cyl(0x4e3a2a, 0.98, 0.98, 0.06, 12, 0, 0.44, 0)
  k.ball(PROP_COLORS.leaf, 0.92, 0, 0.5, 0, 7, 4, 0.34)
  k.ball(0x5d8a42, 0.55, 0.34, 0.55, 0.2, 5, 3, 0.4)
  k.ball(0x86ac58, 0.45, -0.3, 0.58, -0.24, 5, 3, 0.42)
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + rnd() * 0.6
    const r = 0.45 + rnd() * 0.35
    flowerCluster(k, Math.cos(a) * r, 0.74, Math.sin(a) * r, PROP_COLORS.flowers[(i + Math.floor(rnd() * 5)) % PROP_COLORS.flowers.length], 1)
  }
  shade(p, 2.6, 2.6)
}

// ── 长椅 / 垃圾桶 ───────────────────────────────────────────────────────

/** 长椅：wood = 铸铁弯腿卷花扶手 + 弧面木条椅（正门）；stone = 石凳（中国城）。座面沿局部 x，背朝 −z。 */
export function bench(p: Place, variant: 'wood' | 'stone'): void {
  const k = p.k
  if (variant === 'stone') {
    k.block(0xb8b0a0, 1.8, 0.42, 0.5, 0, 0, 0)
    k.block(0xa49c8c, 0.3, 0.38, 0.42, -0.6, 0, 0)
    k.block(0xa49c8c, 0.3, 0.38, 0.42, 0.6, 0, 0)
    shade(p, 2.1, 0.9)
    return
  }
  const iron = 0x2b3a33
  for (const sx of [-0.72, 0.72]) {
    // 铸铁弯腿框架：前腿 / 后仰背柱 / 座托 / 扶手 + 卷草头 + 脚垫
    k.block(iron, 0.07, 0.44, 0.07, sx, 0, 0.18)
    k.box(iron, 0.07, 0.95, 0.07, sx, 0.475, -0.29, 0, -0.1)
    k.box(iron, 0.07, 0.06, 0.52, sx, 0.44, -0.03)
    k.box(iron, 0.06, 0.05, 0.46, sx, 0.66, -0.06, 0, -0.06)
    k.ball(iron, 0.045, sx, 0.65, 0.16, 4, 3)
    k.ball(iron, 0.035, sx, 0.6, 0.19, 4, 3)
    k.block(iron, 0.13, 0.04, 0.13, sx, 0, 0.18)
    k.block(iron, 0.13, 0.04, 0.13, sx, 0, -0.27)
  }
  // 座面 4 根木条（微凹弧）+ 背板 3 根（渐次后仰）
  for (let i = 0; i < 4; i++) {
    const dip = i === 1 || i === 2 ? -0.015 : 0
    k.box(i % 2 ? 0xa8683a : 0x9c5e34, 1.7, 0.045, 0.115, 0, 0.475 + dip, -0.2 + i * 0.13, 0, (i - 1.5) * 0.05)
  }
  for (let i = 0; i < 3; i++) k.box(i % 2 ? 0xa8683a : 0x9c5e34, 1.7, 0.11, 0.04, 0, 0.62 + i * 0.16, -0.27 - i * 0.03, 0, -0.14 - i * 0.05)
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
  p.neon.box(WINDOW_GLASS, 2.4, 0.9, 0.06, 0, 1.55, 1.12)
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

/** 太阳伞（八角伞面 + 波浪垂帘 + 伞骨 + 白圆桌 / 凳）：局部 (x, z)。 */
export function parasol(p: Place, x: number, z: number, color: number, s = 1): void {
  const k = p.k
  k.cyl(0x6a6a66, 0.16 * s, 0.16 * s, 0.05, 8, x, 0, z)
  k.cyl(0x8a8a86, 0.06 * s, 0.05 * s, 2.5 * s, 6, x, 0, z)
  k.cyl(0xf2eee6, 0.55 * s, 0.55 * s, 0.75, 8, x, 0, z)
  k.cyl(0xe0dcd2, 0.58 * s, 0.58 * s, 0.06, 8, x, 0.72, z)
  for (const e of [-1, 1]) {
    k.cyl(0xf2eee6, 0.22, 0.24, 0.45, 6, x + e * 0.95, 0, z)
    k.cyl(0xe0dcd2, 0.25, 0.25, 0.05, 6, x + e * 0.95, 0.42, z)
  }
  const cloth = p.cloth
  cloth.cone(color, 1.8 * s, 0.65 * s, 8, x, 2.15 * s, z)
  // 八片交替色波浪垂帘（沿伞缘切向挂布）+ 白色伞骨 + 顶珠
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8
    cloth.plane(i % 2 ? 0xf4eee4 : color, 1.32 * s, 0.2 * s, x + Math.cos(a) * 1.74 * s, 2.08 * s, z + Math.sin(a) * 1.74 * s, Math.PI / 2 - a)
    const j = (i / 8) * Math.PI * 2
    k.beam(0xf4eee4, new THREE.Vector3(x, 2.84 * s, z), new THREE.Vector3(x + Math.cos(j) * 1.84 * s, 2.17 * s, z + Math.sin(j) * 1.84 * s), 0.025)
  }
  k.ball(0xf4eee4, 0.07 * s, x, 2.86 * s, z, 5, 3)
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

/** 指路牌：铸铁底座 / 箍环 / 卷草托架 + 木柱多向彩色箭头板（纯色图标，不写字）。 */
export function signpost(p: Place, yaws: readonly number[] = [0.4, 2.2, -1.3]): void {
  const k = p.k
  const iron = 0x3e4a4c
  k.block(0x9a948a, 0.34, 0.08, 0.34, 0, 0, 0)
  k.cyl(iron, 0.14, 0.1, 0.22, 8, 0, 0.08, 0)
  k.cyl(0x6b4226, 0.085, 0.075, 2.9, 6, 0, 0.3, 0)
  yaws.forEach((a, i) => {
    const y = 2.55 - i * 0.48
    const c = PROP_COLORS.flags[i % PROP_COLORS.flags.length]
    k.cyl(iron, 0.11, 0.11, 0.07, 6, 0, y - 0.035, 0)
    const b = k.at(0, y, 0, a)
    // 木板身 + 彩色箭头段 + 斜托架卷草头
    b.box(0x8a5a30, 0.07, 0.3, 1.05, 0, 0, 0.56)
    b.box(c, 0.08, 0.32, 0.5, 0, 0, 1.02)
    for (const e of [-1, 1]) b.box(c, 0.08, 0.2, 0.34, 0, e * 0.07, 1.3, 0, e * 0.75)
    b.box(iron, 0.04, 0.04, 0.32, 0, -0.2, 0.18, 0, 0.5)
    b.ball(iron, 0.035, 0, -0.28, 0.3, 4, 3)
  })
  k.cyl(iron, 0.1, 0.08, 0.08, 6, 0, 3.2, 0)
  k.cone(iron, 0.14, 0.22, 6, 0, 3.28, 0)
  k.ball(GOLD, 0.07, 0, 3.54, 0, 5, 3)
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

// ── R4 六区路边带（IDOK-644 R4 A 组） ───────────────────────────────────
//
// 主题取自各区片区卡 dressing 覆盖与补齐节拍注记：西部「拴马栏 · 木桶 · 油灯柱」、梦幻「糖果柱灯 · 棒棒糖树 · 蘑菇凳」、
// 海盗村「木桶 · 系缆桩 · 火把柱」、南太平洋「tiki 火把 · 冲浪板 · 茅草伞」、欧洲「煤气灯 · 花箱 · 圆锥柏」、
// 曼佗罗「石灯笼 · 美人靠 · 红挂灯」。只画图形，不写字。
//
// 预算口径（R4 路边带件数是 R3 的 1.2 倍，单件要更省）：
// - 圆柱 / 圆锥一律 ≤ 6 段（移动档减段规则对 < 8 段不生效，两档同价）；球只用 6×4 以下；顶被盖住的杆 / 桶身用开口圆柱（省两盖）。
// - 桌面档：高灯 / 火把 / 旗的杆是**单个 ≥ 3 m 部件**（core/piece.ts midSpan = 3：随簇进中圈，常驻 neon 的灯头 / 火苗不悬空），
//   灯头 neon 单件 ≤ 16 △；其余部件 span < 3 m 且 size < 1.2 → 只在近圈画。例外：茅草伞伞面 size ≈ 3 m，进中圈。
// - 移动档（PlaceR4.lite，移动档机位 14 只剩约 0.2k 余量）：灯头改画进实体桶、不落接地影（neon / 接地影是全园常驻桶，
//   不随圈剔除），高杆拆成两段 < 3 m → R4 件只在近圈画，中 / 远圈与常驻桶零新增（茅草伞伞面除外）。
// - 石灯笼（≈ 1.6 m，近圈件）不用 neon：火室用暖色实体 + 光晕点，免得中圈只剩一块悬空的亮块。
// - 近圈件的部件按**任意朝向**校核：piece.ts 用「局部包围盒变换后的 AABB」量 size，45° 斜放时长条件会被放大 √2 倍。
//   所以长 > 1.5 m 的条件（拴马栏横杆、美人靠座板 / 靠背 / 扶手）拆成两段，伞面 / 花箱 / 锥冠 / 灯笼顶都按斜放上限定尺寸。

/** R4 落位：lite = 移动档省预算画法（见上）。 */
export interface PlaceR4 extends Place {
  readonly lite?: boolean
}

const R4C = {
  log: 0x7a5030,
  logD: 0x5a3a24,
  iron: 0x2a2a2e,
  rope: 0xc9b07a,
  fire: 0xff7a2a,
  oil: 0xffb54a,
  gas: 0xfff0c8,
  bamboo: 0xc9a45a,
  bambooD: 0x8a6a34,
  thatch: 0xc9a25e,
  thatchD: 0x9a7a3e,
  coconut: 0x5a3a22,
  stone: 0xc4bfb2,
  stoneD: 0x8f8a80,
  paper: 0xf2dca0,
  lacquer: 0x7a3524,
  lacquerD: 0x5a2a1c,
  euIron: 0x1f2a26,
  euStone: 0xd8cfc0,
  cream: 0xf4eee4,
  pink: 0xe86aa8,
  lilac: 0xc99ad8,
  sky: 0x6ec6f0,
  butter: 0xf6dc7a,
} as const

/** R4 片区三角旗色（西部星条红白蓝 / 梦幻糖果色 / 海盗黑红骨白）。 */
export const THEME_FLAGS: Readonly<Record<'west' | 'dream' | 'pirate', readonly number[]>> = {
  west: [0xc2302a, 0xe8d3a0, 0x2f5f9a],
  dream: [R4C.lilac, R4C.sky, R4C.butter, R4C.pink],
  pirate: [0x2a2a2e, 0xc4302a, 0xe8dfc8],
}

/** 灯头 / 火苗落哪个桶：桌面 neon（夜亮）；移动档实体桶（随圈剔除）。 */
const head = (p: PlaceR4) => (p.lite ? p.k : p.neon)
/** 接地影：移动档不落（全园常驻桶）。 */
function shadeR4(p: PlaceR4, w: number, d: number): void {
  if (!p.lite) shade(p, w, d)
}
/** 高杆（圆）：桌面单件；移动档拆两段（每段 < 3 m，不进中圈 / 远圈总表）。 */
function poleCyl(p: PlaceR4, c: number, rb: number, rt: number, h: number, seg: number, y = 0, open = true): void {
  if (!p.lite) {
    p.k.cyl(c, rb, rt, h, seg, 0, y, 0, 0, 0, 0, open)
    return
  }
  const h1 = h / 2
  const rm = (rb + rt) / 2
  p.k.cyl(c, rb, rm, h1, seg, 0, y, 0, 0, 0, 0, open)
  p.k.cyl(c, rm, rt, h - h1, seg, 0, y + h1, 0, 0, 0, 0, open)
}
/** 高杆（方）：同上。 */
function poleBlock(p: PlaceR4, c: number, w: number, h: number, d: number): void {
  if (!p.lite) {
    p.k.block(c, w, h, d, 0, 0, 0)
    return
  }
  p.k.block(c, w, h / 2, d, 0, 0, 0)
  p.k.block(c, w, h / 2, d, 0, h / 2, 0)
}

export type ThemeLamp = 'oil' | 'torch' | 'tiki' | 'gas' | 'stone' | 'stripe' | 'palace'

/**
 * R4 主题灯（局部 +z 朝路）：
 * oil = 西部方木油灯柱（横担吊铁皮油灯）；torch = 海盗火把柱；tiki = 南太竹竿椰壳火把；gas = 欧洲铸铁煤气灯；
 * stone = 曼佗罗石灯笼（≈ 1.6 m，无 neon）；stripe = 梦幻糖果条纹柱灯（白杆粉 / 紫箍 + 灯球）；
 * palace = 曼佗罗红挂灯（同中国城宫灯柱形制，不挂竖幅）。
 */
export function themeLamp(p: PlaceR4, variant: ThemeLamp): void {
  const k = p.k
  switch (variant) {
    case 'oil': {
      k.block(R4C.logD, 0.34, 0.22, 0.34, 0, 0, 0)
      poleBlock(p, R4C.log, 0.16, 3.3, 0.16)
      k.box(R4C.log, 0.09, 0.09, 0.84, 0, 3.1, 0.36)
      k.box(R4C.logD, 0.06, 0.5, 0.06, 0, 2.86, 0.18, 0, Math.PI / 4)
      k.cone(R4C.iron, 0.2, 0.18, 4, 0, 2.82, 0.68, Math.PI / 4)
      head(p).box(R4C.oil, 0.2, 0.28, 0.2, 0, 2.66, 0.68)
      glow(p, 0, 2.66, 0.68, R4C.oil, 1.1)
      return
    }
    case 'torch': {
      poleCyl(p, R4C.logD, 0.1, 0.08, 3.1, 6)
      k.box(R4C.rope, 0.2, 0.14, 0.2, 0, 1.25, 0, Math.PI / 4)
      k.cyl(R4C.iron, 0.12, 0.2, 0.28, 6, 0, 3.0, 0)
      head(p).cone(R4C.fire, 0.17, 0.5, 5, 0, 3.22, 0)
      glow(p, 0, 3.42, 0, R4C.fire, 1.3)
      return
    }
    case 'tiki': {
      poleCyl(p, R4C.bamboo, 0.07, 0.06, 3.1, 5)
      for (const y of [0.9, 1.9]) k.cyl(R4C.bambooD, 0.085, 0.085, 0.07, 5, 0, y, 0, 0, 0, 0, true)
      k.box(R4C.rope, 0.16, 0.16, 0.16, 0, 2.86, 0, Math.PI / 4)
      k.cyl(R4C.coconut, 0.1, 0.17, 0.22, 5, 0, 3.0, 0)
      head(p).cone(R4C.fire, 0.15, 0.46, 5, 0, 3.17, 0)
      glow(p, 0, 3.36, 0, R4C.fire, 1.3)
      return
    }
    case 'gas': {
      k.cyl(R4C.euIron, 0.16, 0.12, 0.5, 6, 0, 0, 0)
      poleCyl(p, R4C.euIron, 0.055, 0.05, 3.2, 6)
      k.box(R4C.euIron, 0.42, 0.04, 0.04, 0, 2.55, 0)
      k.box(R4C.euIron, 0.34, 0.05, 0.34, 0, 3.12, 0)
      head(p).box(R4C.gas, 0.28, 0.4, 0.28, 0, 3.34, 0)
      k.cone(R4C.euIron, 0.26, 0.22, 4, 0, 3.54, 0, Math.PI / 4)
      glow(p, 0, 3.34, 0, R4C.gas, 1.2)
      return
    }
    case 'stone': {
      k.block(R4C.stoneD, 0.56, 0.16, 0.56, 0, 0, 0)
      k.cyl(R4C.stone, 0.12, 0.11, 0.62, 6, 0, 0.16, 0)
      k.block(R4C.stone, 0.5, 0.08, 0.5, 0, 0.78, 0)
      k.block(R4C.paper, 0.32, 0.3, 0.32, 0, 0.86, 0)
      k.cone(R4C.stoneD, 0.41, 0.3, 4, 0, 1.16, 0, Math.PI / 4)
      k.cone(R4C.stone, 0.1, 0.16, 4, 0, 1.44, 0, Math.PI / 4)
      glow(p, 0, 1.0, 0, 0xffb060, 0.8)
      shadeR4(p, 0.8, 0.8)
      return
    }
    case 'stripe': {
      poleCyl(p, R4C.cream, 0.07, 0.07, 3.2, 6)
      for (let i = 0; i < 4; i++) k.cyl(i % 2 ? R4C.lilac : R4C.pink, 0.085, 0.085, 0.24, 6, 0, 0.45 + i * 0.68, 0, 0, 0, 0, true)
      k.cyl(R4C.butter, 0.1, 0.16, 0.12, 6, 0, 3.14, 0)
      head(p).ball(0xfff0d8, 0.22, 0, 3.46, 0, 4, 3)
      k.cone(R4C.lilac, 0.1, 0.16, 4, 0, 3.64, 0)
      glow(p, 0, 3.46, 0, 0xfff0d8, 1.1)
      return
    }
    case 'palace': {
      poleBlock(p, 0x9a2a20, 0.2, 3.1, 0.2)
      k.block(0x6a5a4a, 0.42, 0.3, 0.42, 0, 0, 0)
      k.box(0x9a2a20, 0.9, 0.08, 0.08, 0.3, 3.0, 0)
      k.cone(0x2a2e30, 0.36, 0.22, 4, 0.62, 2.98, 0, Math.PI / 4)
      head(p).box(PROP_COLORS.lanternRed, 0.34, 0.44, 0.34, 0.62, 2.62, 0)
      k.box(GOLD, 0.38, 0.05, 0.38, 0.62, 2.38, 0)
      glow(p, 0.62, 2.6, 0, 0xff8a50, 1.1)
      return
    }
  }
}

/** R4 三角旗杆（同 flagPole pennant 形制；移动档杆拆两段）。 */
export function pennant(p: PlaceR4, color: number, phase: number, h = 5.4): void {
  p.cloth.phase = phase
  poleCyl(p, 0xe8e6e0, 0.055, 0.045, h, 6, 0, false)
  p.k.ball(GOLD, 0.09, 0, h + 0.06, 0, 6, 4)
  // 旗面绕杆斜 45°（顺路看不侧切）
  p.cloth.at(0, 0, 0, Math.PI / 4).plane(color, 1.5, 0.95, 0.78, h - 0.55, 0)
}

/** R4 木条椅（同 bench wood 形制，铸铁腿 + 三条座板 + 两条靠背，板长 1.5 m；座面沿局部 x，背朝 −z）。 */
export function slatBench(p: PlaceR4): void {
  const k = p.k
  for (const sx of [-0.66, 0.66]) k.block(0x2b3a33, 0.08, 0.44, 0.5, sx, 0, 0)
  for (let i = 0; i < 3; i++) k.box(0xa8683a, 1.5, 0.05, 0.14, 0, 0.46, -0.16 + i * 0.16)
  for (let i = 0; i < 2; i++) k.box(0xa8683a, 1.5, 0.12, 0.04, 0, 0.66 + i * 0.18, -0.27, 0, -0.12)
  shadeR4(p, 1.8, 0.9)
}

/** 西部拴马栏（局部 +z 沿路，长 len）：三根方木桩 + 两段圆木横杆 + 下横档。 */
export function hitchRail(p: PlaceR4, len: number): void {
  const k = p.k
  for (const z of [-len / 2 + 0.12, 0, len / 2 - 0.12]) k.block(R4C.logD, 0.18, 1.12, 0.18, 0, 0, z)
  // 横杆分两段（中间桩接头）：单段 ≤ 1.4 m，斜放也不进中圈
  for (const e of [-1, 1]) {
    k.box(R4C.log, 0.13, 0.13, len / 2, 0, 1.02, (e * len) / 4)
    k.box(R4C.log, 0.08, 0.08, len / 2 - 0.2, 0, 0.5, (e * len) / 4)
  }
  shadeR4(p, 0.6, len + 0.2)
}

/** 木桶对（西部：一只桶口种花；海盗：一只桶顶盘缆绳）。 */
export function barrelPair(p: PlaceR4, theme: 'west' | 'pirate', rnd: () => number): void {
  const k = p.k
  const wood = theme === 'pirate' ? 0x7a4a2a : 0x8a5a32
  const spots = [[-0.36, 0, 1], [0.38, 0.12, 0.85]] as const
  for (const [x, z, s] of spots) {
    k.cyl(wood, 0.37 * s, 0.34 * s, 0.9 * s, 6, x, 0, z, rnd())
    k.cyl(R4C.iron, 0.375 * s, 0.375 * s, 0.06, 6, x, 0.64 * s, z, 0, 0, 0, true)
  }
  if (theme === 'west') k.ball(PROP_COLORS.flowers[Math.floor(rnd() * PROP_COLORS.flowers.length)], 0.3, -0.36, 0.95, 0, 6, 4, 0.7)
  else k.cyl(R4C.rope, 0.22, 0.22, 0.1, 6, 0.38, 0.77, 0.12)
  shadeR4(p, 1.6, 1.0)
}

/** 海盗村系缆桩：黑铁桩 + 帽 + 缠绳。 */
export function mooringBollard(p: PlaceR4): void {
  const k = p.k
  k.cyl(R4C.iron, 0.2, 0.17, 0.7, 6, 0, 0, 0, 0, 0, 0, true)
  k.cyl(R4C.iron, 0.27, 0.27, 0.1, 6, 0, 0.7, 0)
  k.cyl(R4C.rope, 0.22, 0.22, 0.12, 6, 0, 0.36, 0, 0, 0, 0, true)
}

/** 南太冲浪板架：竹座 + 两块斜靠的长圆冲浪板（中线色条），正面朝路。 */
export function surfboardStand(p: PlaceR4, rnd: () => number): void {
  const k = p.k
  const sets = [[0x3a8ad8, R4C.cream], [0xf28a5a, R4C.butter], [0x8fd8b8, R4C.cream], [0xe8662a, 0xf4efe6]] as const
  k.block(R4C.bambooD, 1.2, 0.16, 0.36, 0, 0, -0.12)
  for (const x of [-0.3, 0.3]) {
    const [c, stripe] = sets[Math.floor(rnd() * sets.length)]
    const kb = k.at(x, 0.1, -0.05, 0, -0.14)
    kb.ball(c, 1, 0, 0.98, 0, 6, 3, 0.98, 0.27, 0.05)
    kb.box(stripe, 0.07, 1.5, 0.11, 0, 0.98, 0)
  }
  shadeR4(p, 1.4, 0.7)
}

/** 南太茅草伞：竹杆 + 双层茅草伞面 + 顶结 + 竹圆桌 + 两只竹凳。 */
export function thatchParasol(p: PlaceR4): void {
  const k = p.k
  // 桌面档：杆下埋 0.55 m 凑足 3.1 m 单件，伞面进中圈时杆也在，不悬空；移动档拆段只在近圈画
  poleCyl(p, R4C.bambooD, 0.06, 0.05, 3.1, 5, -0.55)
  // 伞面半径按斜放 AABB < 4 m 定（簇远圈门槛 farSize = 4）
  k.cone(R4C.thatchD, 1.48, 0.14, 6, 0, 1.88, 0)
  k.cone(R4C.thatch, 1.4, 0.76, 6, 0, 1.95, 0)
  k.cone(R4C.thatchD, 0.2, 0.3, 4, 0, 2.64, 0)
  k.cyl(R4C.bambooD, 0.42, 0.42, 0.06, 6, 0, 0.72, 0)
  for (const e of [-1, 1]) k.cyl(R4C.bamboo, 0.2, 0.22, 0.42, 5, e * 0.9, 0, 0.2)
  shadeR4(p, 2.4, 2.4)
}

/** 梦幻棒棒糖树：白盆彩沿 + 白棒 + 三层同心糖片（面朝路）。 */
export function lollipopTree(p: PlaceR4, rnd: () => number): void {
  const k = p.k
  const ring = [R4C.pink, R4C.sky, R4C.lilac, R4C.butter] as const
  const a = Math.floor(rnd() * ring.length)
  k.cyl(R4C.cream, 0.36, 0.42, 0.42, 6, 0, 0, 0)
  k.cyl(ring[a], 0.44, 0.44, 0.08, 6, 0, 0.36, 0, 0, 0, 0, true)
  k.cyl(R4C.cream, 0.05, 0.05, 1.6, 5, 0, 0.4, 0, 0, 0, 0, true)
  k.cyl(ring[a], 0.55, 0.55, 0.14, 8, 0, 2.2, -0.07, 0, Math.PI / 2)
  k.cyl(R4C.cream, 0.36, 0.36, 0.16, 6, 0, 2.2, -0.08, 0, Math.PI / 2)
  k.cyl(ring[(a + 1) % ring.length], 0.17, 0.17, 0.18, 6, 0, 2.2, -0.09, 0, Math.PI / 2)
  shadeR4(p, 1.0, 1.0)
}

/** 梦幻蘑菇凳：大中小三只（白柄 + 半扁球伞盖）。 */
export function mushroomStools(p: PlaceR4, rnd: () => number): void {
  const k = p.k
  const caps = [0xe23a3a, R4C.lilac, R4C.butter, R4C.pink] as const
  const a = Math.floor(rnd() * caps.length)
  const set = [[-0.45, 0, 1], [0.42, 0.12, 0.85], [0.02, -0.42, 0.7]] as const
  set.forEach(([x, z, s], i) => {
    k.cyl(R4C.cream, 0.16 * s, 0.13 * s, 0.4 * s, 6, x, 0, z, 0, 0, 0, true)
    k.ball(caps[(a + i) % caps.length], 0.34 * s, x, 0.42 * s, z, 6, 3, 0.5)
  })
  shadeR4(p, 1.6, 1.3)
}

/** 欧洲花箱（局部 x 沿路，1.0 × 0.5 m）：米白石箱 + 绿篱面 + 两团花。 */
export function flowerBox(p: PlaceR4, rnd: () => number): void {
  const k = p.k
  k.block(R4C.euStone, 1.0, 0.5, 0.5, 0, 0, 0)
  k.block(0x4e3a2a, 0.9, 0.05, 0.4, 0, 0.5, 0)
  k.box(PROP_COLORS.leaf, 0.88, 0.22, 0.38, 0, 0.62, 0)
  for (let i = 0; i < 2; i++) {
    const c = PROP_COLORS.flowers[(i + Math.floor(rnd() * 5)) % PROP_COLORS.flowers.length]
    k.ball(c, 0.2, -0.22 + i * 0.44, 0.76, (rnd() - 0.5) * 0.16, 5, 3)
  }
  shadeR4(p, 1.3, 0.8)
}

/** 欧洲圆锥柏盆：方石盆 + 两层细高锥冠。 */
export function cypressPot(p: PlaceR4): void {
  const k = p.k
  k.block(R4C.euStone, 0.7, 0.55, 0.7, 0, 0, 0)
  k.block(0xb9b2a4, 0.78, 0.08, 0.78, 0, 0.55, 0)
  k.cone(0x3e6a3a, 0.28, 1.75, 6, 0, 0.6, 0)
  k.cone(0x4a7a44, 0.24, 1.1, 6, 0, 1.05, 0, 0.5)
  shadeR4(p, 0.9, 0.9)
}

/** 曼佗罗美人靠（座面沿局部 x，靠背朝路外 −z 外倾）：朱褐木座 + 侧板 + 外倾靠背 + 扶手梁。 */
export function meirenkao(p: PlaceR4): void {
  const k = p.k
  for (const sx of [-0.8, 0, 0.8]) k.block(R4C.lacquer, 0.12, 0.44, 0.44, sx, 0, 0)
  // 座板 / 靠背 / 扶手各分左右两段（单段 ≤ 0.92 m，斜放也不进中圈）
  for (const e of [-1, 1]) {
    k.box(R4C.lacquer, 0.9, 0.07, 0.48, e * 0.45, 0.47, 0)
    k.box(R4C.lacquerD, 0.88, 0.5, 0.04, e * 0.44, 0.76, -0.3, 0, -0.35)
    k.box(R4C.lacquer, 0.92, 0.06, 0.08, e * 0.46, 1.0, -0.4)
  }
  shadeR4(p, 2.0, 0.9)
}

export type ThemeBin = 'barrel' | 'dream' | 'bamboo' | 'iron'

/** R4 垃圾桶：barrel = 小木桶（西部 / 海盗）；dream = 淡紫桶黄盖；bamboo = 竹编桶茅草盖；iron = 欧洲墨绿铸铁桶金箍。 */
export function themeBin(p: PlaceR4, variant: ThemeBin): void {
  const k = p.k
  switch (variant) {
    case 'barrel':
      k.cyl(0x8a5a32, 0.3, 0.27, 0.85, 6, 0, 0, 0, 0, 0, 0, true)
      k.cyl(R4C.iron, 0.305, 0.305, 0.05, 6, 0, 0.6, 0, 0, 0, 0, true)
      k.cyl(R4C.logD, 0.29, 0.29, 0.05, 6, 0, 0.85, 0)
      return
    case 'dream':
      k.cyl(R4C.lilac, 0.28, 0.26, 0.85, 6, 0, 0, 0, 0, 0, 0, true)
      k.cyl(R4C.butter, 0.31, 0.2, 0.14, 6, 0, 0.85, 0)
      return
    case 'bamboo':
      k.cyl(R4C.bamboo, 0.28, 0.26, 0.85, 6, 0, 0, 0, 0, 0, 0, true)
      k.cyl(R4C.bambooD, 0.29, 0.29, 0.06, 6, 0, 0.55, 0, 0, 0, 0, true)
      k.cone(R4C.thatch, 0.34, 0.2, 6, 0, 0.85, 0)
      return
    case 'iron':
      k.cyl(R4C.euIron, 0.27, 0.25, 0.85, 6, 0, 0, 0, 0, 0, 0, true)
      k.cyl(GOLD, 0.28, 0.28, 0.05, 6, 0, 0.62, 0, 0, 0, 0, true)
      k.cyl(R4C.euIron, 0.3, 0.3, 0.08, 6, 0, 0.85, 0)
      return
  }
}
