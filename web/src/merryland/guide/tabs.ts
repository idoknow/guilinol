/**
 * 笑满天攻略：页签表 + 券一句话（L0 · 零依赖）。index.ts 静态引它，价目 / 设施等大数据在 data.ts，随面板懒加载。
 */

export type GuideTabId = 'play' | 'quan' | 'rides' | 'clock'

export const GUIDE_TABS: readonly { readonly id: GuideTabId; readonly label: string }[] = [
  { id: 'play', label: '怎么玩' },
  { id: 'quan', label: '券' },
  { id: 'rides', label: '设施' },
  { id: 'clock', label: '日夜' },
]

/** 券是什么：首次气泡与攻略「券」页同一句。 */
export const QUAN_LINE = '券＝乐园游玩币：玩小游戏赚，坐设施升级座位用'

const ALIAS: Readonly<Record<string, GuideTabId>> = {
  play: 'play',
  how: 'play',
  controls: 'play',
  怎么玩: 'play',
  玩法: 'play',
  quan: 'quan',
  ticket: 'quan',
  tickets: 'quan',
  coupon: 'quan',
  券: 'quan',
  rides: 'rides',
  ride: 'rides',
  facility: 'rides',
  facilities: 'rides',
  map: 'rides',
  设施: 'rides',
  clock: 'clock',
  time: 'clock',
  night: 'clock',
  fireworks: 'clock',
  日夜: 'clock',
}

/** 外部传进来的 tab（id / 中文名 / 常见别名 / 序号 0–3）→ 页签 id；认不出回 null。 */
export function guideTabOf(tab: unknown): GuideTabId | null {
  if (typeof tab === 'number' && Number.isInteger(tab)) return GUIDE_TABS[tab]?.id ?? null
  if (typeof tab !== 'string') return null
  return ALIAS[tab.trim().toLowerCase()] ?? null
}
