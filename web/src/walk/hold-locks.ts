/**
 * 步行角色的「按住不动」锁（IDOK-1149）：每个来源一把，全部放开才能走。
 * 拍照、室内、无人机这类长期锁跟着各自的玩法开关；商店、相机包、牌桌、桌游馆、修无人机这类界面锁是瞬态的，退出步行时一并清掉，
 * 免得面板在步行模式外关闭、回来后角色永久卡住。
 */
export type HoldSource = 'shop' | 'rack' | 'cards' | 'fujia' | 'repair' | 'photo' | 'indoor' | 'drone' | 'stall'
/** 'stall'：三轮车摊位的做单视图（stall/base/bench.ts）。 */
export const TRANSIENT_HOLDS: readonly HoldSource[] = ['shop', 'rack', 'cards', 'fujia', 'repair', 'stall']

export function createHoldLocks() {
  const sources = new Set<HoldSource>()
  return {
    get on() {
      return sources.size > 0
    },
    set(source: HoldSource, on: boolean) {
      if (on) sources.add(source)
      else sources.delete(source)
    },
    has(source: HoldSource) {
      return sources.has(source)
    },
    clearTransient() {
      for (const source of TRANSIENT_HOLDS) sources.delete(source)
    },
  }
}
