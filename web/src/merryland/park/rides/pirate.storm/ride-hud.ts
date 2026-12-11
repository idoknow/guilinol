/**
 * 惊涛骇浪（pirate.storm）乘坐提示（12-10 重做）：不自建 DOM，全走宿主的五分区——
 * 底中提示带（ModHud.prompt，触屏互动键字 = act）+ 底栏键位（ModKey[]）。
 * 旧版的三档付费顶栏、选档面板、浪能条、滑条小游戏、9 键位、名次榜、航行战报一律撤掉（12-10 自查 5 / 6 / 7）。
 * 纯函数，Node 单测可直接 import。
 */
import type {ModHud, ModKey} from '../../mods/host.ts'

const KEYS_GRIP: readonly ModKey[] = [
  {k: 'F', label: '举手'},
  {k: 'C', label: '换视角'},
  {k: 'R', label: '回正'},
]
const KEYS_UP: readonly ModKey[] = [
  {k: 'F', label: '握杠'},
  {k: 'C', label: '换视角'},
  {k: 'R', label: '回正'},
]

/** 乘坐中底栏键位。 */
export function stormRideKeys(handsUp: boolean): readonly ModKey[] {
  return handsUp ? KEYS_UP : KEYS_GRIP
}

export interface StormPromptIn {
  readonly handsUp: boolean
  /** 抓拍倒数（3 / 2 / 1；0 = 快门；-1 = 不在倒数）。 */
  readonly count: number
  /** 压杠落锁到起转之间。 */
  readonly waiting: boolean
}

/** 乘坐中提示带：平时只说手在哪；倒数时喊「看镜头」。 */
export function stormRidePrompt(s: StormPromptIn): ModHud {
  const act = s.handsUp ? '握杠' : '举手'
  if (s.count > 0) return {prompt: `浪尖抓拍 ${s.count} · ${s.handsUp ? '举着别放' : '举手'}`, act}
  if (s.count === 0) return {prompt: '咔嚓', act}
  if (s.waiting) return {prompt: '压杠已落锁 · 马上起浪', act}
  return {prompt: s.handsUp ? '双手离把' : '紧握压杠', act}
}
