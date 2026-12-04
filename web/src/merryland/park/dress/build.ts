/**
 * 路边带生成（L1）：把 dress/solve.ts 的 DressingItem 用 kits/props.ts 画进旧 ParkBuild 桶 —— 实体进所属片区 solid 桶（随簇路由合批），
 * 旗 / 摊篷 / 竖幅进 cloth（正反两面），灯头进 neon、光晕进 glows，花坛 / 摊位 / 长椅落接地阴影；碰撞体并入 b.extra。
 * 变体按片区风格：正门 = 糖果柱灯（隔盏挂蓝 / 红竖幅）/ 彩色三角旗 / 圆花坛 / 木条椅 / 绿桶；中国城 = 宫灯柱 / 红幡 / 石花台 / 石凳 / 赭红桶。
 */
import type { DressingItem } from '../core/types.ts'
import { place, type ParkBuild, type SolidGroup } from '../kits/legacy.ts'
import { PROP_COLORS, balloonStall, bench, bin, edgeRail, flagPole, flowerbed, lampPost } from '../kits/props.ts'
import { RAILING_LEN_M, dressingObstacles, solveDressing } from './solve.ts'

const groupOf = (it: DressingItem): SolidGroup => (it.land === 'china' ? 'china' : 'gate')
const BANNERS = [0x2f6fc0, 0xd8452f, 0xf2b23a] as const

export interface DressResult {
  readonly items: readonly DressingItem[]
  readonly colliders: number
}

/** 求解 + 画路边带（种树之后调用：不扰动 b.rng / 树位，求解时避开树干与片区主题件碰撞）。 */
export function buildDressing(b: ParkBuild): DressResult {
  const items = solveDressing({ extra: b.extra })
  let seed = 0x5eed0644
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  let flagI = 0
  let lampI = 0
  for (const it of items) {
    const p = place(b, groupOf(it), it.x, it.z, it.yaw)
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
