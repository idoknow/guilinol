// IDOK-1147 结算核对用的目录：商品目录价、成就奖励、观景点。规则见 lib/economy.ts、docs/economy.md。
// 目录在客户端源码里（web/src/...），服务端启动时动态读取；某个目录读不到时只关掉对应的核对，不影响结算。
import {PRICED_PURCHASE_SOURCES, splitRef} from '../lib/economy.ts'

/**
 * 由各目录模块拼出核对函数（纯函数，测试直接传模块对象）。
 * `game`：web/src/game/catalog.ts；`titles`：web/src/achievements/titles.ts（含成就奖励公式）；
 * `achievements`：web/src/achievements/catalog.ts；`spots`：web/src/play/spots.ts。缺哪个传 null。
 */
export function economyCatalog({game = null, titles = null, achievements = null, spots = null} = {}) {
  const priced = new Set()
  const price = {}
  if (game) {
    priced.add('outfit_item').add('outfit_preset').add('ebike_model').add('ebike_upgrade').add('ebike_visual')
    price.outfit_item = id => game.OUTFIT_ITEMS_BY_ID[id]?.price
    price.outfit_preset = id => game.OUTFIT_PRESETS_BY_ID[id]?.price
    price.ebike_model = id => (game.isPersonalEbikeModelId(id) ? game.PERSONAL_EBIKE_MODELS[id].price : undefined)
    price.ebike_upgrade = id => game.EBIKE_UPGRADES_BY_ID[id]?.price
    price.ebike_visual = id => game.EBIKE_VISUALS_BY_ID[id]?.price
  }
  if (titles) {
    priced.add('title')
    price.title = id => {
      const t = titles.TITLE_BY_ID.get(id)
      return t?.kind === 'purchase' ? t.price : undefined
    }
  }
  const rewardOf =
    achievements && titles
      ? new Map(achievements.ACHIEVEMENTS.map(a => [a.id, titles.achievementRewardYuan(a.points)]))
      : null
  const spotIds = spots ? new Set(spots.spots.map(s => s.id)) : null
  return {
    /**
     * 购买的目录价：`undefined` 不核价（不在核价范围或目录没加载），`null` 目录里没有，数字为目录价。
     */
    priceOf(refId) {
      const {source, rest} = splitRef(refId)
      if (!PRICED_PURCHASE_SOURCES.includes(source) || !priced.has(source)) return undefined
      const p = price[source](rest)
      return Number.isSafeInteger(p) && p >= 0 ? p : null
    },
    /** 一个成就的现金奖励；目录没加载返回 undefined，目录里没有返回 null。 */
    achievementReward(id) {
      if (!rewardOf) return undefined
      return rewardOf.get(id) ?? null
    },
    hasAchievements: !!rewardOf,
    /** 观景点 id 是否存在；景点表没加载返回 undefined。 */
    spotKnown(id) {
      return spotIds ? spotIds.has(id) : undefined
    },
  }
}

/** 服务端启动时读目录。镜像里缺哪个目录就关掉对应核对并打日志。 */
export async function loadEconomyCatalog() {
  const load = async (path, what) => {
    try {
      return await import(path)
    } catch (error) {
      console.error(`economy ${what} check disabled: ${path} not found`, error.code ?? error.message)
      return null
    }
  }
  const [game, titles, achievements, spots] = await Promise.all([
    load('../web/src/game/catalog.ts', 'price'),
    load('../web/src/achievements/titles.ts', 'title/achievement'),
    load('../web/src/achievements/catalog.ts', 'achievement'),
    load('../web/src/play/spots.ts', 'spot'),
  ])
  return {game, catalog: economyCatalog({game, titles, achievements, spots})}
}
