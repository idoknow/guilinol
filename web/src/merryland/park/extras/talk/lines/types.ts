// NPC 路遇对话语料的键（纯类型）。

/** 插队 / 碰撞按说话人身份分组；any = 谁说都行。couple / family = 结伴而行的情侣 / 一家人。 */
export type Who = 'any' | 'elder' | 'kid' | 'student' | 'young' | 'middle' | 'couple' | 'family'

/** 人群闲聊按说话人身份；vendor = 气球小贩。 */
export type CrowdKey = 'kid' | 'student' | 'young' | 'middle' | 'elder' | 'couple' | 'family' | 'vendor'

export type TimeKey =
  | 'morning'
  | 'noon'
  | 'afternoon'
  | 'dusk'
  | 'evening'
  | 'fireworks'
  | 'climax'
  | 'clearing'
  | 'fwEarly'

export type WeatherKey = 'morning' | 'noon' | 'afternoon' | 'dusk' | 'night'

export type ZoneKey = 'gate' | 'china' | 'west' | 'dream' | 'pirate' | 'pacific' | 'europe' | 'mantuoluo' | 'bridge'

/** 一个项目 / 玩法的提醒句：near = 就在附近时说，far = 在园里别处提一嘴。 */
export interface FacLines {
  readonly near: readonly string[]
  readonly far: readonly string[]
}
