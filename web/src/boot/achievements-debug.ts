// IDOK-643 成就的 verify 测试钩子（IDOK-1128 从 main.ts 拆出，start() 在挂载成就后立即调用）。
import * as achievements from '../achievements'
import {emit as emitGameEvent, getState} from '../game/state'

export function exposeAchievementsDebug(params: URLSearchParams) {
  if (params.has('verify')) {
    ;(window as unknown as {achievementsDebug?: unknown}).achievementsDebug = {
      state: achievements.achievementsState,
      progress: achievements.achievementProgress,
      defs: achievements.ACHIEVEMENTS,
      titles: achievements.TITLES,
      titleCount: achievements.TITLE_COUNT,
      titleKindCount: achievements.TITLE_KIND_COUNT,
      add: achievements.debugAddStats,
      reset: achievements.debugResetAchievements,
      equipTitle: achievements.equipTitle,
      grantTitle: achievements.grantTitle,
      buyTitle: achievements.buyTitle,
      claimReward: achievements.claimAchievementReward,
      claimAll: achievements.claimAllAchievementRewards,
      claimable: achievements.claimableCount,
      fund: achievements.debugFund,
      // verify-only: 造一笔收入/支出，验证「累计收入」类成就不被消费扣掉。
      money: (delta: number) =>
        emitGameEvent({
          type: 'money:change',
          delta,
          balance: getState().money,
          reason: delta > 0 ? 'mission_errand:verify' : 'verify',
          txId: 'verify',
        }),
      // verify-only: 触发任意 GameEvent，覆盖任务/罚单/商店/装扮等事件型成就。
      emit: (event: unknown) => emitGameEvent(event as Parameters<typeof emitGameEvent>[0]),
      open: achievements.openAchievements,
      close: achievements.closeAchievements,
      tick: achievements.tick,
    }
  }
}
