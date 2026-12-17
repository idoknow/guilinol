/**
 * 云存档同步的胜负判定（IDOK-1149）：纯函数，cloud-session 调用，单测见 cloud-resolve.test.mjs。
 *
 * - 进度（景点、任务、领奖记录、存档点、新手块、牌局）两边取并集，任何一端有的都不丢（mergeCloudAndLocalSave）。
 * - 钱和物品整份取一边：本地有真实进度且比云端新（或云端没有进度）时取本地，否则取云端。
 *   钱最终以服务端钱包为准，新出现的物品服务端按购买流水核对（IDOK-934/1117）。
 * - 新设备上没玩过的默认存档（时间戳再新）永远不覆盖云端；它的新手块也不会把老玩家变回新人。
 */
import {DEFAULT_START_MONEY} from './catalog'
import {createDefaultSave, mergeCloudAndLocalSave, sanitizeSave, type LocalSaveV1} from './save'

const DEFAULT = sanitizeSave(createDefaultSave(1), 1).save
const json = (value: unknown) => JSON.stringify(value ?? null)
const sorted = (values: readonly string[]) => [...values].sort()

/** 有没有玩过：钱、物品或任何进度和默认存档不同。成就、头像、新手块、时间戳不算。 */
export function hasProgress(raw: LocalSaveV1): boolean {
  const save = sanitizeSave(raw, 1).save
  return (
    save.money !== DEFAULT_START_MONEY ||
    save.owned.length > 0 ||
    save.spotsFound.length > 0 ||
    save.missionsDone.length > 0 ||
    save.packs.length > 0 ||
    Object.keys(save.garage.vehicles).length > 0 ||
    json(sorted(save.wardrobe.ownedItemIds)) !== json(sorted(DEFAULT.wardrobe.ownedItemIds)) ||
    json(sorted(save.wardrobe.ownedPresetIds)) !== json(sorted(DEFAULT.wardrobe.ownedPresetIds)) ||
    json(save.economy) !== json(DEFAULT.economy) ||
    json(save.fishing) !== json(DEFAULT.fishing) ||
    json(save.cards) !== json(DEFAULT.cards) ||
    json(save.checkpoints) !== json(DEFAULT.checkpoints)
  )
}

/** 只看进度并集相关的字段，用来判断合并后要不要回写云端。 */
export function progressKey(raw: LocalSaveV1): string {
  const save = sanitizeSave(raw, 1).save,
    e = save.economy
  return json([
    sorted(save.spotsFound),
    sorted(save.missionsDone),
    sorted(e.claimedSpotBounties),
    sorted(e.claimedMissionFirstClear),
    sorted(e.claimedSharedEbikeComp),
    Object.entries(e.completedMissionCounts).sort(([a], [b]) => a.localeCompare(b)),
    e.helicopterTours,
    save.checkpoints,
    save.onboarding ?? null,
    save.newbieTour ?? null,
    save.cards,
    save.streetShow ?? null,
    save.stall ?? null,
  ])
}

export interface CloudResolution {
  /** 同步后两端都应保存的存档（成就由调用方另行合并）。 */
  save: LocalSaveV1
  /** 是否要 PUT 回云端。 */
  upload: boolean
  /** 钱和物品取自哪一端。 */
  itemsFrom: 'local' | 'remote'
}

export function resolveCloudSave(
  local: LocalSaveV1 | null,
  remote: LocalSaveV1 | null,
  nowMs = Date.now(),
): CloudResolution | null {
  if (!local && !remote) return null
  if (!remote) return {save: sanitizeSave(local, nowMs).save, upload: true, itemsFrom: 'local'}
  const cloud = sanitizeSave(remote, nowMs).save
  if (!local) return {save: cloud, upload: false, itemsFrom: 'remote'}
  const mine = sanitizeSave(local, nowMs).save
  const localPlayed = hasProgress(mine),
    remotePlayed = hasProgress(cloud)
  // 没玩过的本地档带着新设备写下的新手块：云端是老玩家（没有新手块）时不能带过去。
  if (!localPlayed && remotePlayed && !cloud.onboarding) delete mine.onboarding
  const itemsFrom = localPlayed && (!remotePlayed || mine.updatedAt > cloud.updatedAt) ? 'local' : 'remote'
  // mergeCloudAndLocalSave 的第二个参数是钱和物品的来源，其余进度两边并集。
  const merged =
    itemsFrom === 'local' ? mergeCloudAndLocalSave(cloud, mine, nowMs) : mergeCloudAndLocalSave(mine, cloud, nowMs)
  const upload = itemsFrom === 'local' || progressKey(merged) !== progressKey(cloud)
  if (!upload) return {save: cloud, upload, itemsFrom}
  merged.updatedAt = Math.max(mine.updatedAt, cloud.updatedAt + 1)
  merged.achievements = cloud.achievements
  return {save: merged, upload, itemsFrom}
}
