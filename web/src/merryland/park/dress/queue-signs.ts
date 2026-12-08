/**
 * IDOK-644 排队迷宫的纯数据部分（不依赖 three，单测可直接加载）：牌坊招牌表、测高线、旧排队栏标签解析。
 */
import type { AtlasKey } from '../atlas.ts'

// ── 招牌：项目 id → 图集键（牌面文字必须 = AttractionSpec.name；对不上就挂空白牌） ─────────────

export interface QueueSign {
  readonly key: AtlasKey
  /** 图集里画的字（单测逐条比对 atlas.ts 源码与项目名）。 */
  readonly text: string
  /** 竖匾（神马影院）。 */
  readonly vertical?: boolean
}

export const QUEUE_SIGNS: Readonly<Record<string, QueueSign>> = {
  'china.carousel': { key: 'carousel', text: '旋转木马' },
  'china.swing': { key: 'swing', text: '疯狂秋千' },
  'china.spin': { key: 'spin', text: '极限旋转' },
  'china.shenma': { key: 'shenma', text: '神马影院', vertical: true },
  'west.htl': { key: 'hongtianlei', text: '轰天雷' },
  'west.journey': { key: 'qJourney', text: '梦幻旅程' },
  'west.castle': { key: 'magicCastle', text: '魔术城堡' },
  'dream.flying': { key: 'flying', text: '高空飞翔' },
  'dream.scream': { key: 'scream', text: '惊声尖叫' },
  'dream.castle': { key: 'dreamCastle', text: '梦幻城堡' },
  'dream.water': { key: 'qWater', text: '梦幻水世界' },
  'pirate.ship': { key: 'pirateShip', text: '海盗船' },
  'pirate.storm': { key: 'storm', text: '惊涛骇浪' },
  'pacific.bungee': { key: 'bungee', text: '蹦极跳' },
  'pacific.surf': { key: 'surf', text: '飞艇冲浪' },
  'pacific.coaster': { key: 'coaster', text: '破浪过山车' },
  'pacific.laser': { key: 'laser', text: '镭射战船' },
  'europe.kart': { key: 'kart', text: 'D式漂移' },
  'europe.panda': { key: 'panda', text: '熊猫城堡' },
  'mantuoluo.yuelao': { key: 'yuelao', text: '月老阁' },
  'mantuoluo.fuman': { key: 'fuman', text: '福满云天' },
  'mantuoluo.cruise': { key: 'cruise', text: '游湖码头' },
}

/** 牌坊招牌：只有图集字 = 项目名时才挂字牌。 */
export function mazeSign(plan: { readonly id: string; readonly name: string }): QueueSign | null {
  const s = QUEUE_SIGNS[plan.id]
  return s && s.text === plan.name ? s : null
}

/** 测高线（m）：刺激度 3 → 1.4、2 → 1.2、其余 1.0（须成人陪同线）。 */
export function gaugeLine(thrill: number): number {
  return thrill >= 3 ? 1.4 : thrill >= 2 ? 1.2 : 1.0
}

/** 旧装饰排队栏碰撞标签 `<land>-queue-<local>` → 项目 id（正门售票处 gate-queue-rail 不算）。 */
export function legacyQueueId(label: string | undefined): string | null {
  const m = label ? /^([a-z]+)-queue-([a-z0-9]+)$/i.exec(label) : null
  return m && m[1] !== 'gate' ? `${m[1]}.${m[2]}` : null
}
