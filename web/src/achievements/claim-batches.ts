// IDOK-1147 成就一键领取分批（纯函数）：每批一笔交易，不超过服务端单笔上限。
import {REWARD_RULES} from '../../../lib/economy'

/** 与 lib/economy.ts `EVIDENCE_IDS_MAX` 同值。web 暂不从 lib 引入新导出：route-perf 用 main 的 lib 构建（两步合并规则）。 */
const EVIDENCE_IDS_MAX = 200

/** 一键领取分批：每批不超过服务端单笔上限和每笔 id 上限（纯函数，单测用）。 */
export function chunkAchievementClaims(
  items: readonly {id: string; yuan: number}[],
  maxYuan = REWARD_RULES.achievement.maxPerTx,
  maxIds = EVIDENCE_IDS_MAX,
): {id: string; yuan: number}[][] {
  const chunks: {id: string; yuan: number}[][] = []
  let cur: {id: string; yuan: number}[] = [],
    sum = 0
  for (const item of items) {
    if (cur.length && (sum + item.yuan > maxYuan || cur.length >= maxIds)) {
      chunks.push(cur)
      cur = []
      sum = 0
    }
    cur.push(item)
    sum += item.yuan
  }
  if (cur.length) chunks.push(cur)
  return chunks
}
