/**
 * 园区招牌图集取字（L0 纯模块，零 THREE / DOM）：图集格 → 片区卡 `SignSpec.key`。
 * 招牌文字的唯一来源是各区 `spec.signs`；atlas.ts 只管版式与配色，不再硬编码任何招牌字（红线 1：一字不改）。
 * 新增招牌 = 片区卡加 SignSpec + atlas.ts 加格与样式 + 本表加一行；漏绑会被 atlas-signs.test.mjs 拦下。
 */
import type { SignSpec } from '../core/types.ts'
import { validateSignText } from './pack.ts'

export interface AtlasSignBind {
  /** 片区卡 `SignSpec.key`。 */
  readonly sign: string
  /** 只取前 n 行（排队牌坊只写项目名，不带英文副标）；缺省取全部行。 */
  readonly lines?: number
}

/** 每个带字的图集格取哪块招牌（无字的纯图形格——天空环带、骷髅旗、圆盾——不在表里）。 */
export const ATLAS_SIGN_BIND = {
  // 正门 A 票口
  gate: { sign: 'gate.title' },
  aaaaa: { sign: 'gate.aaaaa' },
  pBadge: { sign: 'gate.pBadge' },
  fiveA: { sign: 'gate.fiveA' },
  rockPlaque: { sign: 'gate.rockPlaque' },
  tickets: { sign: 'gate.tickets' },
  // 欢乐中国城
  china: { sign: 'china.gate' },
  shenma: { sign: 'china.shenma' },
  carousel: { sign: 'china.carousel' },
  swing: { sign: 'china.swing' },
  spin: { sign: 'china.spin' },
  shop: { sign: 'china.shop' },
  folk: { sign: 'china.folk' },
  // 美国西部
  bank1849: { sign: 'west.bank1849' },
  magicCastle: { sign: 'west.magicCastle' },
  hongtianlei: { sign: 'west.hongtianlei' },
  journey: { sign: 'west.journey' },
  qJourney: { sign: 'west.journey', lines: 1 },
  noClimb: { sign: 'west.noClimb' },
  canyonBridge: { sign: 'west.canyonBridge' },
  // 梦幻世界
  flying: { sign: 'dream.flying' },
  dreamCastle: { sign: 'dream.castle' },
  scream: { sign: 'dream.scream' },
  pixels: { sign: 'dream.pixels' },
  waterWorld: { sign: 'dream.water' },
  qWater: { sign: 'dream.water', lines: 1 },
  factory: { sign: 'dream.factory' },
  theatre: { sign: 'dream.theatre' },
  // 海盗村
  pirateShip: { sign: 'pirate.ship' },
  storm: { sign: 'pirate.storm' },
  harbor: { sign: 'pirate.harbor' },
  // 南太平洋
  bungee: { sign: 'pacific.bungee' },
  surf: { sign: 'pacific.surf' },
  coaster: { sign: 'pacific.coaster' },
  laser: { sign: 'pacific.laser' },
  rainbow: { sign: 'pacific.rainbow' },
  // 欧洲区
  marco: { sign: 'europe.marco' },
  venice: { sign: 'europe.venice' },
  panda: { sign: 'europe.panda' },
  kart: { sign: 'europe.kart' },
  nineArch: { sign: 'europe.nineArch' },
  // 曼佗罗园
  windRain: { sign: 'mantuoluo.windRain' },
  yuelao: { sign: 'mantuoluo.yuelao' },
  fuman: { sign: 'mantuoluo.fuman' },
  cruise: { sign: 'mantuoluo.cruise' },
} as const satisfies Record<string, AtlasSignBind>

export type AtlasSignCell = keyof typeof ATLAS_SIGN_BIND

/** 每个图集格要画的原文行（顺序同 `SignSpec.lines`）。 */
export type AtlasSignLines = Readonly<Record<AtlasSignCell, readonly string[]>>

/**
 * 按绑定表从片区招牌取字。先过红线 1 文案校验；绑定的 key 不存在或行数不足直接抛错，
 * 不静默画空牌。
 */
export function resolveAtlasSigns(signs: readonly SignSpec[]): AtlasSignLines {
  validateSignText(signs)
  const byKey = new Map<string, SignSpec>()
  for (const s of signs) {
    if (byKey.has(s.key)) throw new Error(`招牌 key 重复：${s.key}`)
    byKey.set(s.key, s)
  }
  const out = {} as Record<AtlasSignCell, readonly string[]>
  for (const cell of Object.keys(ATLAS_SIGN_BIND) as AtlasSignCell[]) {
    const bind: AtlasSignBind = ATLAS_SIGN_BIND[cell]
    const spec = byKey.get(bind.sign)
    if (!spec) throw new Error(`图集格 ${cell} 绑定的招牌 ${bind.sign} 不在片区卡 spec.signs 里`)
    const n = bind.lines ?? spec.lines.length
    if (n < 1 || n > spec.lines.length) throw new Error(`图集格 ${cell} 取 ${n} 行，招牌 ${bind.sign} 只有 ${spec.lines.length} 行`)
    out[cell] = spec.lines.slice(0, n).map(l => l.text)
  }
  return out
}

/** 图集实际画上的文字集合（单测拿它与八区 spec.signs 原文并集比对）。 */
export function atlasSignTexts(lines: AtlasSignLines): ReadonlySet<string> {
  return new Set(Object.values(lines).flat())
}
