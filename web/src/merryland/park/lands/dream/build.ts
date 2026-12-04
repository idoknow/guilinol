// @frame plan
/**
 * 梦幻世界 片区构建（R1b-6a，照 china/build.ts 结构）：spec 纯数据 + ParkBuild 画法。
 * 地标（高空飞翔 / 梦幻城堡 / 惊声尖叫 / PIXELS STATION / 水世界 / MAGIC FACTORY / 欢乐剧场）R4 起走立面语法包 kits/fairy.ts
 * （dream/landmarks.ts 建筑、dream/rides.ts 乘坐设施；legacy.ts 已删）；本文件补：七个入口扇形马赛克广场一圈
 * 糖果柱灯 / 棒棒糖树 / 蘑菇凳 / 气球摊（城堡前庭主场）/ 小卖亭 / 花坛 / 长椅 / 太阳伞，四组主题排队栏，铺装不种树，夜霓虹。
 * 全部部件 place(b, 'dream') → 按几何进 tower / theatre / castle / water 四簇（不新增簇）。道具无字（红线 1）。
 */
import type { LegacyLandAdapter } from '../../core/types.ts'
import { glow, place, shade, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { PROP_COLORS, balloonStall, bench, flowerbed, kiosk, parasol, queueLanes } from '../../kits/props.ts'
import { queueAt, queueLanesArgs } from '../queues.ts'
import { candyColumn } from '../../kits/fairy.ts'
import { dreamLandmarks } from './landmarks.ts'
import { DREAM_LAYOUT, DREAM_PAVE, DREAM_QUEUES, DREAM_SPEC, type DreamProp, type DreamQueueId } from './spec.ts'

export const dreamLand: LegacyLandAdapter & { readonly spec: typeof DREAM_SPEC } = {
  land: 'dream',
  spec: DREAM_SPEC,
  build: (b: ParkBuild) => dreamWorldLand(b),
}

const CANDY_RED = 0xe23a3a
const CANDY_WHITE = 0xf6f0ea
/** C3 色板：糖果红 / 天蓝 / 鹅黄 / 粉紫 / 粉红 / 宝蓝。 */
const TONES = [0xf58cb8, 0x6ec6f0, 0xf6dc7a, 0xc99ad8] as const
const NEON = [0xff6ac8, 0x6ad8ff] as const

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 糖果柱灯（C3 路边带「糖果柱灯」×1.3）：红白螺旋段柱 + 顶部棒棒糖灯球（夜粉 / 蓝霓虹）。 */
function candyLamp(p: Place, tone: number, mob: boolean): void {
  const k = p.k
  k.cyl(0xc9c1b0, 0.32, 0.32, 0.25, 8, 0, 0, 0)
  // R4：灯杆改 kits/fairy.ts 红白双螺旋糖果柱（原 9 段叠圆柱 ≈ 290 △ → ≈ 110 △，螺旋带比横环更像糖果杆）
  const top = candyColumn(k, { r: 0.13, h: 3.6, turns: 3, base: CANDY_WHITE, stripe: CANDY_RED, seg: mob ? 6 : 8 }, 0, 0.25, 0)
  const neon = NEON[tone % 2]
  p.neon.ball(neon, 0.42, 0, top + 0.38, 0, mob ? 8 : 10, mob ? 5 : 7)
  k.cyl(CANDY_WHITE, 0.46, 0.46, 0.06, 12, 0, top + 0.35, 0, 0, Math.PI / 2)
  k.ball(TONES[tone % 4], 0.12, 0, top + 0.86, 0, 6, 4)
  glow(p, 0, top + 0.38, 0, neon, 1.4)
}

/** 棒棒糖修剪树：白杆 + 大糖球（两色叠环）。 */
function lollipop(p: Place, tone: number, rnd: () => number): void {
  const k = p.k
  const h = 2.0 + rnd() * 0.6
  k.cyl(0xc2baa8, 0.55, 0.55, 0.3, 10, 0, 0, 0)
  k.cyl(0x4e3a2a, 0.48, 0.48, 0.34, 10, 0, 0, 0)
  k.cyl(CANDY_WHITE, 0.09, 0.08, h, 6, 0, 0.3, 0)
  const c = TONES[tone % 4]
  k.ball(c, 0.85, 0, 0.3 + h + 0.6, 0, 10, 7)
  k.cyl(TONES[(tone + 1) % 4], 0.88, 0.88, 0.16, 12, 0, 0.3 + h + 0.52, 0, 0, Math.PI / 2)
  k.cyl(CANDY_WHITE, 0.87, 0.87, 0.08, 12, 0, 0.3 + h + 0.3, 0, 0, Math.PI / 2, 0.5)
  shade(p, 1.4, 1.4)
}

/** 蘑菇凳（C3 路边带）：奶白柄 + 红 / 粉帽白点。 */
function mushroom(p: Place, tone: number): void {
  const k = p.k
  k.cyl(0xf2e8d8, 0.22, 0.26, 0.42, 8, 0, 0, 0)
  const cap = tone % 2 ? CANDY_RED : 0xf58cb8
  k.ball(cap, 0.48, 0, 0.42, 0, 10, 5, 0.55)
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    k.ball(CANDY_WHITE, 0.07, Math.sin(a) * 0.3, 0.62, Math.cos(a) * 0.3, 5, 3, 0.5)
  }
  k.ball(CANDY_WHITE, 0.08, 0, 0.69, 0, 5, 3, 0.5)
  // 旁边一只矮的
  k.cyl(0xf2e8d8, 0.14, 0.16, 0.26, 7, 0.55, 0, 0.2)
  k.ball(TONES[(tone + 2) % 4], 0.3, 0.55, 0.26, 0.2, 8, 4, 0.55)
}

function layoutProps(b: ParkBuild): void {
  const rnd = lcg(0xd4ea6644)
  for (const it of DREAM_LAYOUT.props as readonly DreamProp[]) {
    const p = place(b, 'dream', it.at[0], it.at[1], it.yaw)
    const tone = it.tone ?? 0
    switch (it.kind) {
      case 'candy-lamp':
        candyLamp(p, tone, b.toon.tier !== 'desktop')
        break
      case 'lollipop':
        lollipop(p, tone, rnd)
        break
      case 'mushroom':
        mushroom(p, tone)
        break
      case 'balloons':
        balloonStall(p, rnd)
        break
      case 'kiosk':
        kiosk(p, 0xf6dc7a, tone % 2 ? 0xf58cb8 : 0x6ec6f0, [0xe23a3a, CANDY_WHITE])
        break
      case 'flowerbed':
        flowerbed(p, 'round', rnd)
        break
      case 'bench':
        bench(p, 'wood')
        break
      case 'parasol':
        parasol(p, 0, 0, PROP_COLORS.parasols[tone % PROP_COLORS.parasols.length])
        break
    }
    b.clear.push({ x: it.at[0], z: it.at[1], r: 1.6 })
  }
}

function queueGroups(b: ParkBuild): void {
  for (const id of Object.keys(DREAM_QUEUES) as DreamQueueId[]) {
    const g = DREAM_QUEUES[id]
    if (!g) continue
    const a = queueLanesArgs(g)
    queueLanes(place(b, 'dream', a.x, a.z, a.yaw), 'dream', a.x0, a.dirX, a.lanes, a.pitch, a.z0, a.z1)
    const mid = (g.rails[0] + g.rails[g.rails.length - 1]) / 2
    const [cx, cz] = queueAt(g, (g.s0 + g.s1) / 2, mid)
    b.clear.push({ x: cx, z: cz, r: (g.s1 - g.s0) / 2 + 1.5 })
  }
}

function paveClears(b: ParkBuild): void {
  for (const set of DREAM_PAVE) {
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

function dreamWorldLand(b: ParkBuild): void {
  dreamLandmarks(b)
  layoutProps(b)
  queueGroups(b)
  paveClears(b)
  b.extra.push(...DREAM_SPEC.obstacles)
}
