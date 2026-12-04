/**
 * 全园招牌原文汇总（L0 纯数据）：八区片区卡 `spec.signs` 拼成一张表，供 atlas.ts 取字。
 */
import type { SignSpec } from '../core/types.ts'
import { GATE_SPEC } from '../lands/gate/spec.ts'
import { CHINA_SPEC } from '../lands/china/spec.ts'
import { WEST_SPEC } from '../lands/west/spec.ts'
import { DREAM_SPEC } from '../lands/dream/spec.ts'
import { PIRATE_SPEC } from '../lands/pirate/spec.ts'
import { PACIFIC_SPEC } from '../lands/pacific/spec.ts'
import { EUROPE_SPEC } from '../lands/europe/spec.ts'
import { MANTUOLUO_SPEC } from '../lands/mantuoluo/spec.ts'

const REF = '.research-idok644/refs/'

/**
 * 过渡：三座桥的桥头牌（C3「跨水桥梁」卡原文）还没收进片区卡。R4-final 集成时迁入
 * west / pacific / europe 的 spec.signs（片区归属按 PROTOTYPE-VISUAL-BIBLE），迁完删掉本表。
 */
export const PENDING_BRIDGE_SIGNS: readonly SignSpec[] = [
  { key: 'west.canyonBridge', lines: [{ text: '峡谷桥', script: 'sc' }], px: [256, 64], style: 'wood-board', lit: false, ref: `${REF}03_wild_west/vr720_07_canyon_rafting.jpg` },
  { key: 'pacific.rainbow', lines: [{ text: '彩虹桥', script: 'sc' }], px: [256, 64], style: 'custom', lit: false, ref: `${REF}06_south_pacific/pacific_bungee_baidu_09.jpg` },
  { key: 'europe.nineArch', lines: [{ text: '九孔桥', script: 'sc' }], px: [256, 64], style: 'gold-frame-plaque', lit: false, ref: `${REF}00_maps_aerial/mld_linghu_bridge_08.jpg` },
]

/** 八区片区卡（顺序同 core/registry.ts 的 MLD_LANDS）。 */
export const LAND_SIGN_SPECS = [GATE_SPEC, CHINA_SPEC, WEST_SPEC, DREAM_SPEC, PIRATE_SPEC, PACIFIC_SPEC, EUROPE_SPEC, MANTUOLUO_SPEC] as const

/** 图集取字用的全园招牌（八区 spec.signs + 过渡桥头牌）。 */
export const PARK_SIGNS: readonly SignSpec[] = [...LAND_SIGN_SPECS.flatMap(s => s.signs), ...PENDING_BRIDGE_SIGNS]
