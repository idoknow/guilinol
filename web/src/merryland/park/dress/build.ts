/**
 * 路边带生成（L1）：把 dress/solve.ts 的 DressingItem 用 kits/props.ts 画进旧 ParkBuild 桶 —— 实体进所属片区 solid 桶（随簇路由合批），
 * 旗 / 摊篷 / 竖幅进 cloth（正反两面），灯头进 neon、光晕进 glows，花坛 / 摊位 / 长椅落接地阴影；碰撞体并入 b.extra。
 * 变体按片区风格：正门 = 糖果柱灯（隔盏挂蓝 / 红竖幅）/ 彩色三角旗 / 圆花坛 / 木条椅 / 绿桶；中国城 = 宫灯柱 / 红幡 / 石花台 / 石凳 / 赭红桶。
 * R4 六区（IDOK-644 A 组）：西部油灯柱 / 拴马栏 / 木桶；梦幻糖果柱灯 / 棒棒糖树 / 蘑菇凳；海盗火把柱 / 系缆桩 / 木桶；
 * 南太 tiki 火把 / 冲浪板 / 茅草伞；欧洲煤气灯 / 花箱 / 圆锥柏；曼佗罗红挂灯（宫灯柱）/ 石灯笼 / 美人靠。
 * R4 件排在 R3 件之后、另用独立随机数：gate / china 的画法与取数序列逐位不变。
 */
import { GRID_CELL_M, ROUTE_MARGIN_M, listClusters } from '../core/registry.ts'
import type { DressingItem } from '../core/types.ts'
import { placeOnSlope, type ParkBuild, type Place, type SolidGroup } from '../kits/legacy.ts'
import {
  PROP_COLORS,
  THEME_FLAGS,
  balloonStall,
  barrelPair,
  bench,
  bin,
  cypressPot,
  edgeRail,
  flagPole,
  flowerBox,
  flowerbed,
  hitchRail,
  lampPost,
  lollipopTree,
  meirenkao,
  mooringBollard,
  mushroomStools,
  pennant,
  slatBench,
  surfboardStand,
  thatchParasol,
  themeBin,
  themeLamp,
  type PlaceR4,
  type ThemeBin,
  type ThemeLamp,
} from '../kits/props.ts'
import { DRESS_LANDS_R3, HITCH_LEN_M, RAILING_LEN_M, dressRadius, dressingObstacles, solveDressing } from './solve.ts'

const groupOf = (it: DressingItem): SolidGroup => (DRESS_LANDS_R3.includes(it.land) ? (it.land === 'china' ? 'china' : 'gate') : (it.land as SolidGroup))
const BANNERS = [0x2f6fc0, 0xd8452f, 0xf2b23a] as const

export interface DressResult {
  readonly items: readonly DressingItem[]
  readonly colliders: number
}

/**
 * R4 件画法（按 `kind/variant` 分派）；未知组合不画、返回 false（求解表与本分派须同步，单测 lands-r4 按源码核 case 标签）。
 * lite = 移动档：灯头不进 neon、不落接地影、高杆拆段只在近圈画（kits/props.ts PlaceR4）。
 */
export function drawDressR4(p0: Place, it: DressingItem, rnd: () => number, flagN: number, lite = false): boolean {
  const p: PlaceR4 = lite ? { ...p0, lite } : p0
  switch (`${it.kind}/${it.variant}`) {
    case 'lamp/oil':
    case 'lamp/torch':
    case 'lamp/tiki':
    case 'lamp/gas':
    case 'lamp/stone':
    case 'lamp/stripe':
    case 'lamp/palace':
      themeLamp(p, it.variant as ThemeLamp)
      return true
    case 'railing/hitch':
      hitchRail(p, HITCH_LEN_M)
      return true
    case 'planter/barrel':
      barrelPair(p, it.land === 'pirate' ? 'pirate' : 'west', rnd)
      return true
    case 'planter/lollipop':
      lollipopTree(p, rnd)
      return true
    case 'planter/stone':
      flowerBox(p, rnd)
      return true
    case 'planter/cypress':
      cypressPot(p)
      return true
    case 'bollard/mooring':
      mooringBollard(p)
      return true
    case 'signpost/surfboard':
      surfboardStand(p, rnd)
      return true
    case 'parasol/thatch':
      thatchParasol(p)
      return true
    case 'bench/wood':
      slatBench(p)
      return true
    case 'bench/mushroom':
      mushroomStools(p, rnd)
      return true
    case 'bench/meirenkao':
      meirenkao(p)
      return true
    case 'bin/china':
      bin(p, 'china')
      return true
    case 'bin/barrel':
    case 'bin/dream':
    case 'bin/bamboo':
    case 'bin/iron':
      themeBin(p, it.variant as ThemeBin)
      return true
    case 'flag/pennant': {
      const cols = THEME_FLAGS[it.land as keyof typeof THEME_FLAGS] ?? PROP_COLORS.flags
      pennant(p, cols[flagN % cols.length], rnd())
      return true
    }
    default:
      return false
  }
}

/**
 * 街具落点：栏杆（局部 +z 沿栏）/ 长椅（座面沿局部 x）按占地顺坡剪切贴地，两头不悬空；
 * 灯杆 / 旗杆 / 垃圾桶等单点件只按占地圆下探（不剪切，杆子不歪）。
 */
function dressPlace(b: ParkBuild, it: DressingItem): Place {
  const g = groupOf(it)
  if (it.kind === 'railing') return placeOnSlope(b, g, it.x, it.z, it.yaw, 0.1, (it.variant === 'hitch' ? HITCH_LEN_M : RAILING_LEN_M) / 2)
  if (it.kind === 'bench') return placeOnSlope(b, g, it.x, it.z, it.yaw, 0.9, 0.3)
  const r = Math.min(0.6, dressRadius(it) ?? 0.3)
  return placeOnSlope(b, g, it.x, it.z, it.yaw, r, r, 0)
}

/** 求解 + 画路边带（种树之后调用：不扰动 b.rng / 树位，求解时避开树干与片区主题件碰撞）。 */
export function buildDressing(b: ParkBuild): DressResult {
  // R4 件只落在簇可达圈内或已有散件组的格子里：随现有组合批，不单开网格组加 DC。
  const circles = listClusters().map(c => ({ x: c.spec.center[0], z: c.spec.center[1], r: c.spec.radius + ROUTE_MARGIN_M }))
  const items = solveDressing({ extra: b.extra, reach: { circles, cellM: GRID_CELL_M } })
  const lite = b.toon.tier === 'mobile'
  let seed = 0x5eed0644
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  // R4 独立随机数：R4 件在 R3 件之后，但不与 R3 共用 rnd，R3 画法随求解表增减也不受牵连。
  let seed4 = 0x5eed4644
  const rnd4 = () => {
    seed4 = (seed4 * 1664525 + 1013904223) >>> 0
    return seed4 / 4294967296
  }
  let flagI = 0
  let lampI = 0
  let flag4 = 0
  for (const it of items) {
    const p = dressPlace(b, it)
    if (!DRESS_LANDS_R3.includes(it.land)) {
      drawDressR4(p, it, rnd4, it.kind === 'flag' ? flag4++ : 0, lite)
      continue
    }
    switch (it.kind) {
      case 'lamp': {
        const banner = lampI++ % 2 === 0 ? BANNERS[(lampI >> 1) % BANNERS.length] : undefined
        lampPost(p, it.variant === 'palace' ? 'palace' : 'candy', banner)
        break
      }
      case 'flag':
        flagPole(p, it.variant === 'banner' ? 'banner' : 'pennant', PROP_COLORS.flags[flagI++ % PROP_COLORS.flags.length], rnd())
        break
      case 'flowerbed':
        flowerbed(p, it.variant === 'planter' ? 'planter' : 'round', rnd)
        break
      case 'bench':
        bench(p, it.variant === 'stone' ? 'stone' : 'wood')
        break
      case 'bin':
        bin(p, it.variant === 'china' ? 'china' : 'gate')
        break
      case 'railing':
        edgeRail(p, it.variant === 'steel' ? 'steel' : 'marble', RAILING_LEN_M)
        break
      case 'balloon-stall':
        balloonStall(p, rnd)
        break
      default:
        break
    }
  }
  const obs = dressingObstacles(items)
  b.extra.push(...obs)
  return { items, colliders: obs.length }
}
