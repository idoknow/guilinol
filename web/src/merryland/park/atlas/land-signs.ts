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

/** 八区片区卡（顺序同 core/registry.ts 的 MLD_LANDS）。 */
export const LAND_SIGN_SPECS = [GATE_SPEC, CHINA_SPEC, WEST_SPEC, DREAM_SPEC, PIRATE_SPEC, PACIFIC_SPEC, EUROPE_SPEC, MANTUOLUO_SPEC] as const

/** 图集取字用的全园招牌（= 八区 spec.signs）。 */
export const PARK_SIGNS: readonly SignSpec[] = LAND_SIGN_SPECS.flatMap(s => s.signs)
