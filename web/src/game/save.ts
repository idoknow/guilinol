import {readPacks, type Pack} from '../smoke/data'
/**
 * Backward-compatible persistence layer for `localStorage['glol.save.v1']` (schemaVersion: 2).
 *
 * Guarantees (docs/commerce-shops-spec.md §1.2-1.3 & IDOK-122):
 *  - Preserves docs/plan-2.md v1 top-level keys `{ money, owned, spotsFound, missionsDone, updatedAt }`.
 *  - Non-destructive migration of legacy `localStorage['glol.stamps']` (never deletes old key; dual-writes on spot unlock;
 *    never silently injects cash for legacy stamps — rewards are gated once per spot via `economy.claimedSpotBounties`).
 *  - Corrupt JSON backup to `localStorage['glol.save.v1.corrupt']` + safe default reset + toast notification.
 *  - Schema versions and the v1->v2 migration chain live in `lib/save-schema.ts` (shared with the server); a save
 *    from a newer client is read best-effort and its raw text backed up to `glol.save.v1.newer` (docs/cloud-save.md).
 *  - Strict field sanitization & clamping (money, battery/durability, model upgrade caps <= 70 km/h, valid equipped fallback;
 *    `activeTestRide` is NEVER serialized).
 *  - Immediate sync persist for transactions; 1500ms throttled persist + pagehide/visibilitychange flush for telemetry;
 *    QuotaExceededError trims `txHistoryRing` to 16 and retries once before propagating failure for rollback.
 *  - Deterministic local <-> cloud save merger (`mergeCloudAndLocalSave`; money and items stay cloud-authoritative) + 64 KiB payload guard.
 */

import {AVATAR_KEY, sanitizeAvatar, type Avatar} from '../../../lib/avatar'
import {
  DEFAULT_EQUIPPED_OUTFIT,
  DEFAULT_OWNED_OUTFIT_ITEMS,
  DEFAULT_OWNED_OUTFIT_PRESETS,
  DEFAULT_START_MONEY,
  MAX_SAFE_MONEY,
  OUTFIT_ITEMS_BY_ID,
  OUTFIT_PRESETS_BY_ID,
  attributeVisualPurchases,
  clampPersonalUpgrades,
  createDefaultVisualForModel,
  sanitizeModFields,
  defaultOwnedVisualIds,
  expandOwnedVisualIds,
  isPersonalEbikeModelId,
  legacyOwnedVisualIds,
  sanitizeOwnedVisualIds,
  type EquippedOutfit,
  type OutfitSlot,
  type PersonalEbikeModelId,
  type PersistedEbikeVisual,
} from './catalog'
import {
  _commitPersistedSlice as commitSliceRaw,
  emit,
  type OwnedPersonalEbike,
  type WardrobeState,
} from './state'
import {withOwner} from '../state-owner'
import {SAVE_SCHEMA_VERSION as SCHEMA_VERSION, migrateSave} from '../../../lib/save-schema'

// IDOK-929：钱包、衣柜、车库等存档状态归 wallet（commerce.ts + save.ts）；别的模块调本文件导出的命令。
const _commitPersistedSlice = (patch: Parameters<typeof commitSliceRaw>[0]) => withOwner('wallet', () => commitSliceRaw(patch))

export const SAVE_STORAGE_KEY = 'glol.save.v1'
export const SAVE_CORRUPT_BACKUP_KEY = 'glol.save.v1.corrupt'
export const LEGACY_STAMPS_KEY = 'glol.stamps'
export const SAVE_SCHEMA_VERSION = SCHEMA_VERSION
/** 比本客户端更新的存档在第一次覆盖前备份到这里（例如旧标签页读到新版本写的档）。 */
export const SAVE_NEWER_BACKUP_KEY = 'glol.save.v1.newer'
export const TX_HISTORY_RING_LIMIT = 64
export const TX_HISTORY_QUOTA_FALLBACK_LIMIT = 16
export const TELEMETRY_SAVE_THROTTLE_MS = 1500
export const MAX_CLOUD_PAYLOAD_BYTES = 65_536

const VALID_SPOT_IDS = new Set([
  'elephant',
  'pagodas',
  'bridge',
  'xiaoyao',
  'fubo',
  'diecai',
  'duxiu',
  'southgate',
  'lanes',
  'crossing',
])

export interface LedgerTxRecord {
  txId: string
  idempotencyKey: string
  kind: 'purchase' | 'reward' | 'service' | 'refund' | 'fine'
  delta: number
  balanceAfter: number
  refId: string
  at: number
}

export interface MissionHistoryEntry {
  count: number
  lastAt: number
}

export interface SharedEbikeCompSaveState {
  lastAt: number
  dayKey: string
  dayCount: number
}

export interface SaveEconomyBlock {
  helicopterTours: number
  claimedSpotBounties: string[]
  claimedMissionFirstClear: string[]
  claimedSharedEbikeComp: string[]
  sharedEbikeCompState: SharedEbikeCompSaveState
  completedMissionCounts: Record<string, number>
  missionHistory: Record<string, MissionHistoryEntry>
  txHistoryRing: LedgerTxRecord[]
}

export interface SaveMetaBlock {
  cloudRevision: number
  lastSyncedAt: number | null
  migratedLegacyStamps: boolean
}

import {emptyFishing, readFishing, type FishingSave} from '../fishing/save-block'
import {emptyAchievements, mergeAchievements, readAchievements, type AchievementSave} from '../achievements/store'
import {emptyCards, mergeCards, readCards, type CardsSave} from '../cards/save-block'
import {emptyStreetShow, mergeStreetShow, readStreetShow, recordShow, type StreetShowSave} from '../mod-garage/save-block'
import {mergeOnboarding, readOnboarding, type OnboardingSave} from '../onboarding/save-block'
import {mergeTour, readTour, type TourSave} from '../newbie/save-block'
import {emptyStall, mergeStall, readStall, type StallSave} from '../stall/save-block'
import {
  emptyCheckpoints,
  mergeCheckpoints,
  sanitizeCheckpoints,
  type CheckpointRecord,
  type CheckpointsSaveBlock,
} from './checkpoints-state'
import { replayMode } from '../sim/replay-guard.ts'

export type {CheckpointRecord, CheckpointsSaveBlock} from './checkpoints-state'
export {emptyCheckpoints, sanitizeCheckpoints, mergeCheckpoints} from './checkpoints-state'

export interface LocalSaveV1 {
  fishing: FishingSave
  cards: CardsSave
  /** 乐群路改装店「炸街」战绩（docs/emoto-mod.md）。 */
  streetShow?: StreetShowSave
  /** 三多路三轮车租约与摆摊钱箱、口碑（docs/stall.md）。 */
  stall?: StallSave
  /** 新手引导（IDOK-903）：只有新角色才有；没有 = 老玩家，Guilin Pass 默认已持有。 */
  onboarding?: OnboardingSave
  /** 新手带玩「桂林第一天」任务链（docs/newbie-tour.md）：没有 = 没开过。 */
  newbieTour?: TourSave
  [AVATAR_KEY]?: Avatar
  /** 成就：成就点 / 解锁 / 统计 / 称号与装饰（IDOK-643）。 */
  achievements: AchievementSave
  schemaVersion: 2
  money: number
  owned: string[]
  spotsFound: string[]
  missionsDone: string[]
  updatedAt: number
  packs: Pack[]
  wardrobe: WardrobeState
  garage: {
    activeVehicleId: string | null
    vehicles: Record<string, OwnedPersonalEbike>
  }
  economy: SaveEconomyBlock
  saveMeta: SaveMetaBlock
  /** IDOK-501 存档点：记录过的点 + 活跃点 + 删除墓碑（随 schemaVersion 2 走云存档）。 */
  checkpoints: CheckpointsSaveBlock
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

export interface LoadSaveResult {
  save: LocalSaveV1
  source: 'local' | 'default'
  migratedFrom?: string
  corruptBackedUp: boolean
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage
  } catch {}
  return null
}

function uniqueStrings(list: unknown, filter?: (s: string) => boolean): string[] {
  if (!Array.isArray(list)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of list) {
    if (typeof item !== 'string' || !item) continue
    if (filter && !filter(item)) continue
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out
}

function clampMoney(raw: unknown, fallback = DEFAULT_START_MONEY): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  return Math.max(0, Math.min(MAX_SAFE_MONEY, Math.trunc(raw)))
}

function clampPct(raw: unknown, fallback = 100): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  return Math.max(0, Math.min(100, +raw.toFixed(2)))
}

function clampNonNegativeFloat(raw: unknown, fallback = 0): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return fallback
  return +raw.toFixed(3)
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function sanitizeVisual(modelId: PersonalEbikeModelId, raw: unknown): PersistedEbikeVisual {
  const base = createDefaultVisualForModel(modelId)
  if (!isPlainObject(raw)) return base
  const preset = raw.preset === 'ghostfire' || raw.preset === 'neon' || raw.preset === 'stock' ? raw.preset : base.preset
  const paintColor =
    typeof raw.paintColor === 'number' && Number.isFinite(raw.paintColor)
      ? (Math.trunc(raw.paintColor) & 0xffffff)
      : base.paintColor
  const underglowColor =
    typeof raw.underglowColor === 'number' && Number.isFinite(raw.underglowColor)
      ? (Math.trunc(raw.underglowColor) & 0xffffff)
      : base.underglowColor
  const angelEyeColor =
    typeof raw.angelEyeColor === 'number' && Number.isFinite(raw.angelEyeColor)
      ? (Math.trunc(raw.angelEyeColor) & 0xffffff)
      : base.angelEyeColor
  const windshield =
    raw.windshield === 'none' || raw.windshield === 'clear' || raw.windshield === 'tinted'
      ? raw.windshield
      : base.windshield
  const topbox =
    raw.topbox === 'none' || raw.topbox === 'commuter' || raw.topbox === 'delivery'
      ? raw.topbox
      : base.topbox
  const headlightTier =
    raw.headlightTier === 0 || raw.headlightTier === 1 || raw.headlightTier === 2
      ? raw.headlightTier
      : base.headlightTier
  return {
    preset,
    ...(paintColor !== undefined ? {paintColor} : {}),
    underglow: typeof raw.underglow === 'boolean' ? raw.underglow : base.underglow,
    underglowColor,
    angelEye: typeof raw.angelEye === 'boolean' ? raw.angelEye : base.angelEye,
    angelEyeColor,
    goldShock: typeof raw.goldShock === 'boolean' ? raw.goldShock : base.goldShock,
    tailWing: typeof raw.tailWing === 'boolean' ? raw.tailWing : base.tailWing,
    exhaust: typeof raw.exhaust === 'boolean' ? raw.exhaust : base.exhaust,
    windshield,
    topbox,
    headlightTier,
    ...sanitizeModFields(raw),
  }
}

function sanitizePersonalVehicle(idKey: string, raw: unknown, nowMs: number): OwnedPersonalEbike | null {
  if (!isPlainObject(raw)) return null
  if (!isPersonalEbikeModelId(raw.modelId)) return null
  const id = typeof raw.id === 'string' && raw.id.length > 0 && !raw.id.startsWith('test-ride:') ? raw.id : idKey
  if (!id || id.startsWith('test-ride:')) return null
  const modelId = raw.modelId
  const purchasedAt =
    typeof raw.purchasedAt === 'number' && Number.isFinite(raw.purchasedAt) && raw.purchasedAt > 0
      ? Math.trunc(raw.purchasedAt)
      : nowMs
  const visual = sanitizeVisual(modelId, raw.visual)
  return {
    id,
    modelId,
    ...(typeof raw.nickname === 'string' && raw.nickname.trim() ? {nickname: raw.nickname.trim().slice(0, 24)} : {}),
    purchasedAt,
    ...(isPlainObject(raw.parking) && [raw.parking.x,raw.parking.y,raw.parking.z,raw.parking.yaw].every(Number.isFinite)
      ? {parking:{x:Number(raw.parking.x),y:Number(raw.parking.y),z:Number(raw.parking.z),yaw:Number(raw.parking.yaw)}} : {}),
    ...(typeof raw.lastRiddenAt==='number' && Number.isFinite(raw.lastRiddenAt) ? {lastRiddenAt: raw.lastRiddenAt} : {}),
    batteryPct: clampPct(raw.batteryPct, 100),
    durabilityPct: clampPct(raw.durabilityPct, 100),
    odometerKm: clampNonNegativeFloat(raw.odometerKm, 0),
    upgrades: clampPersonalUpgrades(modelId, isPlainObject(raw.upgrades) ? raw.upgrades : undefined),
    visual,
    // IDOK-1115：旧档没有该字段，按当前外观回填（流水回填在 normalizeSave 里补）。
    ownedVisualIds: Array.isArray(raw.ownedVisualIds)
      ? expandOwnedVisualIds(modelId, [...defaultOwnedVisualIds(modelId), ...sanitizeOwnedVisualIds(modelId, raw.ownedVisualIds)])
      : expandOwnedVisualIds(modelId, [...defaultOwnedVisualIds(modelId), ...legacyOwnedVisualIds(modelId, visual)]),
  }
}

function sanitizeWardrobe(raw: unknown): WardrobeState {
  const ownedItemSet = new Set<string>(DEFAULT_OWNED_OUTFIT_ITEMS)
  const ownedPresetSet = new Set<string>(DEFAULT_OWNED_OUTFIT_PRESETS)

  if (isPlainObject(raw)) {
    for (const id of uniqueStrings(raw.ownedItemIds)) {
      if (/^[a-z][a-z0-9_]{0,79}$/.test(id)) ownedItemSet.add(id)
    }
    for (const pid of uniqueStrings(raw.ownedPresetIds)) {
      const preset = OUTFIT_PRESETS_BY_ID[pid]
      if (!preset) {
        if (/^[a-z][a-z0-9_]{0,79}$/.test(pid)) ownedPresetSet.add(pid)
        continue
      }
      ownedPresetSet.add(pid)
      for (const itemId of Object.values(preset.items)) {
        if (OUTFIT_ITEMS_BY_ID[itemId]) ownedItemSet.add(itemId)
      }
    }
  }

  const slots: OutfitSlot[] = ['top', 'bottom', 'shoes', 'hat', 'bag']
  const equipped: EquippedOutfit = {...DEFAULT_EQUIPPED_OUTFIT}
  const rawEq = isPlainObject(raw) && isPlainObject(raw.equipped) ? raw.equipped : null
  if (rawEq) {
    for (const slot of slots) {
      const candidate = rawEq[slot]
      if (typeof candidate === 'string' && ownedItemSet.has(candidate) && OUTFIT_ITEMS_BY_ID[candidate]?.slot === slot) {
        equipped[slot] = candidate
      }
    }
  }

  return {
    ownedItemIds: [...ownedItemSet],
    ownedPresetIds: [...ownedPresetSet],
    equipped,
    autoHelmetOnRide: isPlainObject(raw) && typeof raw.autoHelmetOnRide === 'boolean' ? raw.autoHelmetOnRide : true,
  }
}

/**
 * IDOK-1115 旧档流水回填：本地流水环里该账号买过（未退款）的 `ebike_visual:<id>`，
 * 车库里只有一辆车能装时补登到那辆车（只补没有 ownedVisualIds 字段的旧车辆）。
 */
function backfillVisualsFromRing(
  vehicles: Record<string, OwnedPersonalEbike>,
  legacy: ReadonlySet<string>,
  ring: readonly LedgerTxRecord[],
): void {
  const net = new Map<string, number>()
  for (const tx of ring) {
    if (!tx.refId.startsWith('ebike_visual:')) continue
    const id = tx.refId.slice('ebike_visual:'.length)
    if (tx.kind === 'purchase' && tx.delta < 0) net.set(id, (net.get(id) ?? 0) + 1)
    else if (tx.kind === 'refund') net.set(id, (net.get(id) ?? 0) - 1)
  }
  const bought = [...net].filter(([, n]) => n > 0).map(([id]) => id)
  for (const [vehicleId, ids] of Object.entries(attributeVisualPurchases(vehicles, bought))) {
    const v = vehicles[vehicleId]
    if (!v || !legacy.has(vehicleId)) continue
    v.ownedVisualIds = expandOwnedVisualIds(v.modelId, [...v.ownedVisualIds, ...ids])
  }
}

function sanitizeTxRing(raw: unknown, limit = TX_HISTORY_RING_LIMIT): LedgerTxRecord[] {
  if (!Array.isArray(raw)) return []
  const out: LedgerTxRecord[] = []
  const seenKeys = new Set<string>()
  const validKinds = new Set<LedgerTxRecord['kind']>(['purchase', 'reward', 'service', 'refund', 'fine'])
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue
    if (typeof entry.txId !== 'string' || !entry.txId) continue
    if (typeof entry.idempotencyKey !== 'string' || !entry.idempotencyKey) continue
    if (seenKeys.has(entry.idempotencyKey)) continue
    const kind = validKinds.has(entry.kind as LedgerTxRecord['kind']) ? (entry.kind as LedgerTxRecord['kind']) : null
    if (!kind) continue
    if (typeof entry.delta !== 'number' || !Number.isFinite(entry.delta)) continue
    seenKeys.add(entry.idempotencyKey)
    out.push({
      txId: entry.txId,
      idempotencyKey: entry.idempotencyKey,
      kind,
      delta: Math.trunc(entry.delta),
      balanceAfter: clampMoney(entry.balanceAfter, 0),
      refId: typeof entry.refId === 'string' ? entry.refId : '',
      at: typeof entry.at === 'number' && Number.isFinite(entry.at) ? Math.trunc(entry.at) : 0,
    })
  }
  return out.length > limit ? out.slice(out.length - limit) : out
}

export function createDefaultSave(nowMs = Date.now()): LocalSaveV1 {
  return {
    fishing: emptyFishing(),
    achievements: emptyAchievements(),
    cards: emptyCards(),
    streetShow: emptyStreetShow(),
    stall: emptyStall(),
    schemaVersion: SAVE_SCHEMA_VERSION,
    packs: [],
    money: DEFAULT_START_MONEY,
    owned: [],
    spotsFound: [],
    missionsDone: [],
    updatedAt: nowMs,
    wardrobe: sanitizeWardrobe(null),
    garage: {
      activeVehicleId: null,
      vehicles: {},
    },
    economy: {
      helicopterTours: 0,
      claimedSpotBounties: [],
      claimedMissionFirstClear: [],
      claimedSharedEbikeComp: [],
      sharedEbikeCompState: {lastAt: 0, dayKey: '', dayCount: 0},
      completedMissionCounts: {},
      missionHistory: {},
      txHistoryRing: [],
    },
    checkpoints: emptyCheckpoints(),
    saveMeta: {
      cloudRevision: 0,
      lastSyncedAt: null,
      migratedLegacyStamps: false,
    },
  }
}

export function cloneSave(save: LocalSaveV1): LocalSaveV1 {
  const vehicles: Record<string, OwnedPersonalEbike> = {}
  for (const [id, v] of Object.entries(save.garage.vehicles)) {
    vehicles[id] = {...v, upgrades: {...v.upgrades}, visual: {...v.visual}, ownedVisualIds: [...v.ownedVisualIds]}
  }
  const missionHistory: Record<string, MissionHistoryEntry> = {}
  for (const [id, h] of Object.entries(save.economy.missionHistory)) {
    missionHistory[id] = {count: h.count, lastAt: h.lastAt}
  }
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    fishing: structuredClone(save.fishing ?? emptyFishing()),
    achievements: structuredClone(save.achievements ?? emptyAchievements()),
    cards: readCards(save.cards),
    streetShow: readStreetShow(save.streetShow),
    stall: readStall(save.stall),
    ...(save.onboarding ? {onboarding: {...save.onboarding}} : {}),
    ...(save.newbieTour ? {newbieTour: {...save.newbieTour, done: [...save.newbieTour.done], skipped: [...save.newbieTour.skipped]}} : {}),
    [AVATAR_KEY]: sanitizeAvatar(save[AVATAR_KEY]),
    packs: readPacks(save.packs),
    money: save.money,
    owned: [...save.owned],
    spotsFound: [...save.spotsFound],
    missionsDone: [...save.missionsDone],
    updatedAt: save.updatedAt,
    wardrobe: {
      ownedItemIds: [...save.wardrobe.ownedItemIds],
      ownedPresetIds: [...save.wardrobe.ownedPresetIds],
      equipped: {...save.wardrobe.equipped},
      autoHelmetOnRide: save.wardrobe.autoHelmetOnRide,
    },
    garage: {
      activeVehicleId: save.garage.activeVehicleId,
      vehicles,
    },
    economy: {
      helicopterTours: save.economy.helicopterTours,
      claimedSpotBounties: [...save.economy.claimedSpotBounties],
      claimedMissionFirstClear: [...save.economy.claimedMissionFirstClear],
      claimedSharedEbikeComp: [...(save.economy.claimedSharedEbikeComp ?? [])],
      sharedEbikeCompState: {
        lastAt: save.economy.sharedEbikeCompState?.lastAt ?? 0,
        dayKey: save.economy.sharedEbikeCompState?.dayKey ?? '',
        dayCount: save.economy.sharedEbikeCompState?.dayCount ?? 0,
      },
      completedMissionCounts: {...save.economy.completedMissionCounts},
      missionHistory,
      txHistoryRing: save.economy.txHistoryRing.map(tx => ({...tx})),
    },
    checkpoints: {
      records: save.checkpoints.records.map(r => ({...r})),
      activeId: save.checkpoints.activeId,
      removed: {...save.checkpoints.removed},
    },
    saveMeta: {...save.saveMeta},
  }
}

export function mirrorOwnedModels(vehicles: Record<string, OwnedPersonalEbike>, existingOwned?: string[]): string[] {
  const out = new Set<string>()
  for (const v of Object.values(vehicles)) out.add(v.modelId)
  // Keep any non-ebike v1 owned vehicle kinds (e.g. future G1/G3 cars) for forward compatibility.
  for (const k of existingOwned ?? []) {
    if (typeof k === 'string' && k && !isPersonalEbikeModelId(k)) out.add(k)
  }
  return [...out]
}

/**
 * Sanitizes and upgrades an arbitrary parsed object (v1 or v2) into a guaranteed-valid `LocalSaveV1` (schemaVersion: 2).
 */
export function sanitizeSave(input: unknown, nowMs = Date.now()): {save: LocalSaveV1; migratedFrom?: string; newer?: true} {
  if (!isPlainObject(input)) return {save: createDefaultSave(nowMs)}

  // 结构迁移走 lib/save-schema.ts 的版本链；更新版本的存档尽力按当前结构读取，并告知调用方别直接覆盖。
  const migrated = migrateSave(input)
  const raw: Record<string, unknown> = migrated.ok ? migrated.save : input
  const migratedFrom = migrated.ok && migrated.from < SAVE_SCHEMA_VERSION ? `v${migrated.from}` : undefined
  const newer = !migrated.ok && migrated.reason === 'newer_version'
  const money = clampMoney(raw.money, DEFAULT_START_MONEY)
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
      ? Math.trunc(raw.updatedAt)
      : nowMs
  const spotsFound = uniqueStrings(raw.spotsFound)
  const missionsDone = uniqueStrings(raw.missionsDone)
  const rawOwned = uniqueStrings(raw.owned)
  const wardrobe = sanitizeWardrobe(raw.wardrobe)

  const vehicles: Record<string, OwnedPersonalEbike> = {}
  const legacyVisualVehicles = new Set<string>()
  const rawGarage = isPlainObject(raw.garage) ? raw.garage : null
  if (rawGarage && isPlainObject(rawGarage.vehicles)) {
    for (const [key, entry] of Object.entries(rawGarage.vehicles)) {
      const cleaned = sanitizePersonalVehicle(key, entry, updatedAt)
      if (cleaned) {
        vehicles[cleaned.id] = cleaned
        if (!isPlainObject(entry) || !Array.isArray(entry.ownedVisualIds)) legacyVisualVehicles.add(cleaned.id)
      }
    }
  }

  // v1 -> v2 materialization: ensure any personal e-bike modelId listed in `owned` exists in `garage.vehicles`.
  const presentModels = new Set(Object.values(vehicles).map(v => v.modelId))
  let synthIdx = 0
  for (const kind of rawOwned) {
    if (isPersonalEbikeModelId(kind) && !presentModels.has(kind)) {
      const id = `ebike_migrated_${kind}_${++synthIdx}`
      vehicles[id] = {
        id,
        modelId: kind,
        purchasedAt: updatedAt,
        batteryPct: 100,
        durabilityPct: 100,
        odometerKm: 0,
        upgrades: clampPersonalUpgrades(kind, null),
        visual: createDefaultVisualForModel(kind),
        ownedVisualIds: defaultOwnedVisualIds(kind),
      }
      legacyVisualVehicles.add(id)
      presentModels.add(kind)
    }
  }

  let activeVehicleId: string | null =
    rawGarage && typeof rawGarage.activeVehicleId === 'string' && vehicles[rawGarage.activeVehicleId]
      ? rawGarage.activeVehicleId
      : null
  if (!activeVehicleId) {
    const firstId = Object.keys(vehicles)[0]
    activeVehicleId = firstId ?? null
  }

  const rawEco = isPlainObject(raw.economy) ? raw.economy : null
  // Support both canonical Stage 1A names and IDOK-123/128 alias names on read.
  const claimedSpotBounties = uniqueStrings([
    ...(Array.isArray(rawEco?.claimedSpotBounties) ? rawEco!.claimedSpotBounties : []),
    ...(Array.isArray(rawEco?.spotsClaimed) ? rawEco!.spotsClaimed : []),
    ...(Array.isArray(raw.spotsClaimed) ? raw.spotsClaimed : []),
  ])
  const claimedMissionFirstClear = uniqueStrings([
    ...(Array.isArray(rawEco?.claimedMissionFirstClear) ? rawEco!.claimedMissionFirstClear : []),
    ...(Array.isArray(rawEco?.firstClearClaimed) ? rawEco!.firstClearClaimed : []),
    ...(Array.isArray(raw.firstClearClaimed) ? raw.firstClearClaimed : []),
  ])
  const claimedSharedEbikeComp = uniqueStrings([
    ...(Array.isArray(rawEco?.claimedSharedEbikeComp) ? rawEco!.claimedSharedEbikeComp : []),
  ]).slice(-512)
  const rawCompState = rawEco && isPlainObject(rawEco.sharedEbikeCompState) ? rawEco.sharedEbikeCompState : null
  const sharedEbikeCompState: SharedEbikeCompSaveState = {
    lastAt:
      rawCompState && typeof rawCompState.lastAt === 'number' && Number.isFinite(rawCompState.lastAt) && rawCompState.lastAt > 0
        ? Math.trunc(rawCompState.lastAt)
        : 0,
    dayKey: rawCompState && typeof rawCompState.dayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawCompState.dayKey)
      ? rawCompState.dayKey
      : '',
    dayCount:
      rawCompState && typeof rawCompState.dayCount === 'number' && Number.isFinite(rawCompState.dayCount) && rawCompState.dayCount > 0
        ? Math.min(99, Math.trunc(rawCompState.dayCount))
        : 0,
  }

  const completedMissionCounts: Record<string, number> = {}
  const missionHistory: Record<string, MissionHistoryEntry> = {}
  if (rawEco && isPlainObject(rawEco.completedMissionCounts)) {
    for (const [mid, count] of Object.entries(rawEco.completedMissionCounts)) {
      if (typeof count === 'number' && Number.isFinite(count) && count > 0) {
        completedMissionCounts[mid] = Math.trunc(count)
      }
    }
  }
  const rawHist = (rawEco && isPlainObject(rawEco.missionHistory) ? rawEco.missionHistory : null) ??
    (isPlainObject(raw.missionHistory) ? raw.missionHistory : null)
  if (rawHist) {
    for (const [mid, entry] of Object.entries(rawHist)) {
      if (!isPlainObject(entry)) continue
      const count = typeof entry.count === 'number' && Number.isFinite(entry.count) && entry.count > 0 ? Math.trunc(entry.count) : 0
      const lastAt = typeof entry.lastAt === 'number' && Number.isFinite(entry.lastAt) && entry.lastAt > 0 ? Math.trunc(entry.lastAt) : 0
      if (count > 0) {
        missionHistory[mid] = {count, lastAt}
        completedMissionCounts[mid] = Math.max(completedMissionCounts[mid] ?? 0, count)
      }
    }
  }
  for (const [mid, count] of Object.entries(completedMissionCounts)) {
    if (!missionHistory[mid]) missionHistory[mid] = {count, lastAt: updatedAt}
  }

  const txHistoryRing = sanitizeTxRing(rawEco?.txHistoryRing)
  if (legacyVisualVehicles.size) backfillVisualsFromRing(vehicles, legacyVisualVehicles, txHistoryRing)

  const rawMeta = isPlainObject(raw.saveMeta) ? raw.saveMeta : null
  const cloudRevision =
    rawMeta && typeof rawMeta.cloudRevision === 'number' && Number.isFinite(rawMeta.cloudRevision) && rawMeta.cloudRevision >= 0
      ? Math.trunc(rawMeta.cloudRevision)
      : 0
  const lastSyncedAt =
    rawMeta && typeof rawMeta.lastSyncedAt === 'number' && Number.isFinite(rawMeta.lastSyncedAt) && rawMeta.lastSyncedAt > 0
      ? Math.trunc(rawMeta.lastSyncedAt)
      : null
  const migratedLegacyStamps = rawMeta && typeof rawMeta.migratedLegacyStamps === 'boolean' ? rawMeta.migratedLegacyStamps : false

  const save: LocalSaveV1 = {
    fishing: readFishing(raw.fishing),
    achievements: readAchievements(raw.achievements),
    cards: readCards(raw.cards),
    streetShow: readStreetShow(raw.streetShow),
    stall: readStall(raw.stall),
    ...(readOnboarding(raw.onboarding) ? {onboarding: readOnboarding(raw.onboarding)} : {}),
    ...(readTour(raw.newbieTour) ? {newbieTour: readTour(raw.newbieTour)} : {}),
    schemaVersion: SAVE_SCHEMA_VERSION,
    money,
    owned: mirrorOwnedModels(vehicles, rawOwned),
    spotsFound,
    missionsDone,
    updatedAt,
    [AVATAR_KEY]: sanitizeAvatar(raw[AVATAR_KEY]),
    packs: readPacks(raw.packs),
    wardrobe,
    garage: {activeVehicleId, vehicles: Object.fromEntries(Object.entries(vehicles).map(([id, v]) => [id, {...v, upgrades: {...v.upgrades}, visual: {...v.visual}}]))},
    economy: {
      helicopterTours: typeof rawEco?.helicopterTours === 'number' && Number.isSafeInteger(rawEco.helicopterTours) ? Math.max(0, rawEco.helicopterTours) : 0,
      claimedSpotBounties,
      claimedMissionFirstClear,
      claimedSharedEbikeComp,
      sharedEbikeCompState,
      completedMissionCounts,
      missionHistory,
      txHistoryRing,
    },
    checkpoints: sanitizeCheckpoints(raw.checkpoints),
    saveMeta: {
      cloudRevision,
      lastSyncedAt,
      migratedLegacyStamps,
    },
  }

  return {save, ...(migratedFrom ? {migratedFrom} : {}), ...(newer ? {newer: true as const} : {})}
}

function readLegacyStamps(storage: StorageLike | null): string[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(LEGACY_STAMPS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return uniqueStrings(parsed, id => VALID_SPOT_IDS.has(id))
  } catch {
    return []
  }
}

export function syncLegacyStamps(spotsFound: readonly string[], storageOverride?: StorageLike | null): void {
  const storage = resolveStorage(storageOverride)
  if (!storage) return
  try {
    const existing = readLegacyStamps(storage)
    const merged = uniqueStrings([...existing, ...spotsFound], id => VALID_SPOT_IDS.has(id))
    storage.setItem(LEGACY_STAMPS_KEY, JSON.stringify(merged))
  } catch {}
}

function dispatchSaveToast(text: string): void {
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text, ms: 3400}}))
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as {name?: string; code?: number}
  return e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014
}

// Module-level active save snapshot + throttled persistence handle
let activeSave: LocalSaveV1 = createDefaultSave()
let activeStorage: StorageLike | null = null
let throttleTimer: ReturnType<typeof setTimeout> | null = null
let dirtyTelemetry = false
let lifecycleBound = false

export function getActiveSaveSnapshot(): Readonly<LocalSaveV1> {
  return activeSave
}

/**
 * 把成就块挂到内存存档上：不写盘、不动 updatedAt。下一次真正的存档写入会顺带带走它。
 */
export function stageAchievements(block: AchievementSave): void {
  activeSave = {...activeSave, achievements: structuredClone(block)}
}

export function setSaveStorageForTest(storage: StorageLike | null): void {
  activeStorage = storage
  if (throttleTimer !== null) {
    clearTimeout(throttleTimer)
    throttleTimer = null
  }
  dirtyTelemetry = false
}

function resolveStorage(override?: StorageLike | null): StorageLike | null {
  return override !== undefined ? override : (activeStorage ?? getDefaultStorage())
}

/**
 * Persists a candidate save snapshot synchronously to `localStorage['glol.save.v1']`.
 * On QuotaExceededError: trims `txHistoryRing` to 16 and retries once; if still failing, returns false without mutating memory.
 */
export function persistSaveSync(candidate: LocalSaveV1, storageOverride?: StorageLike | null): boolean {
  const storage = resolveStorage(storageOverride)
  const toWrite = cloneSave(candidate)
  toWrite.owned = mirrorOwnedModels(toWrite.garage.vehicles, toWrite.owned)
  // IDOK-936: a ?replay page keeps the save in memory only, so the player's real save (and the cloud copy synced
  // from it) never picks up the replayed session (docs/replay.md).
  if (!storage || (replayMode && !storageOverride)) {
    activeSave = toWrite
    return true
  }
  try {
    storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(toWrite))
    activeSave = toWrite
    if(typeof window!=='undefined')window.dispatchEvent(new Event('glol:save-written'))
    return true
  } catch (err) {
    if (isQuotaError(err)) {
      const trimmed = cloneSave(toWrite)
      if (trimmed.economy.txHistoryRing.length > TX_HISTORY_QUOTA_FALLBACK_LIMIT) {
        trimmed.economy.txHistoryRing = trimmed.economy.txHistoryRing.slice(-TX_HISTORY_QUOTA_FALLBACK_LIMIT)
      }
      try {
        storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(trimmed))
        activeSave = trimmed
        if(typeof window!=='undefined')window.dispatchEvent(new Event('glol:save-written'))
        return true
      } catch {
        dispatchSaveToast('浏览器本地存储空间不足，保存失败，请清理缓存后重试')
        return false
      }
    }
    dispatchSaveToast('本地存档写入失败，已撤销本次变更')
    return false
  }
}

export function flushThrottledSave(storageOverride?: StorageLike | null): boolean {
  if (throttleTimer !== null) {
    clearTimeout(throttleTimer)
    throttleTimer = null
  }
  if (!dirtyTelemetry) return true
  dirtyTelemetry = false
  activeSave.updatedAt = Date.now()
  return persistSaveSync(activeSave, storageOverride)
}

/**
 * Throttled persistence (1500ms) for high-frequency non-monetary changes (batteryPct, odometerKm).
 */
export function scheduleThrottledSave(next: LocalSaveV1, storageOverride?: StorageLike | null): void {
  activeSave = cloneSave(next)
  dirtyTelemetry = true
  if (throttleTimer !== null) return
  throttleTimer = setTimeout(() => {
    throttleTimer = null
    if (!dirtyTelemetry) return
    dirtyTelemetry = false
    persistSaveSync(activeSave, storageOverride)
  }, TELEMETRY_SAVE_THROTTLE_MS)
}

function bindLifecycleFlush(): void {
  if (lifecycleBound || typeof window === 'undefined') return
  lifecycleBound = true
  window.addEventListener('pagehide', () => {
    flushThrottledSave()
  })
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushThrottledSave()
    })
  }
}

/**
 * Hydrates `GameState` from `localStorage['glol.save.v1']`, migrating legacy `glol.stamps` and v1 schemas safely.
 */
export function loadLocalSave(storageOverride?: StorageLike | null, nowMs = Date.now(), persist = true): LoadSaveResult {
  bindLifecycleFlush()
  const storage = resolveStorage(storageOverride)
  let rawText: string | null = null
  try {
    rawText = storage?.getItem(SAVE_STORAGE_KEY) ?? null
  } catch {
    rawText = null
  }

  let save: LocalSaveV1
  let source: 'local' | 'default' = 'default'
  let migratedFrom: string | undefined
  let corruptBackedUp = false

  if (rawText !== null && rawText !== '') {
    let parsed: unknown = null
    let parseOk = false
    try {
      parsed = JSON.parse(rawText)
      parseOk = isPlainObject(parsed)
    } catch {
      parseOk = false
    }
    let upgraded: ReturnType<typeof sanitizeSave> | null = null
    if (parseOk) {
      // 清洗代码遇到意料之外的结构也不能白屏：按损坏处理。
      try {
        upgraded = sanitizeSave(parsed, nowMs)
      } catch {
        upgraded = null
      }
    }
    if (!upgraded) {
      try {
        if (persist) storage?.setItem(SAVE_CORRUPT_BACKUP_KEY, rawText)
        corruptBackedUp = true
      } catch {}
      save = createDefaultSave(nowMs)
      source = 'default'
      dispatchSaveToast('检测到本地存档损坏，已为您重置安全档案')
    } else {
      if (upgraded.newer && persist) {
        try {
          storage?.setItem(SAVE_NEWER_BACKUP_KEY, rawText)
        } catch {}
      }
      save = upgraded.save
      migratedFrom = upgraded.migratedFrom
      source = 'local'
    }
  } else {
    save = createDefaultSave(nowMs)
    source = 'default'
  }

  // Non-destructive legacy `glol.stamps` migration (do NOT delete `glol.stamps`, do NOT auto-credit money).
  if (!save.saveMeta.migratedLegacyStamps) {
    const legacyStamps = readLegacyStamps(storage)
    if (legacyStamps.length > 0) {
      save.spotsFound = uniqueStrings([...save.spotsFound, ...legacyStamps])
      migratedFrom = migratedFrom ? `${migratedFrom}+stamps` : 'glol.stamps'
    }
    save.saveMeta.migratedLegacyStamps = true
  }

  activeSave = cloneSave(save)
  if (persist && (corruptBackedUp || migratedFrom || source === 'default')) {
    persistSaveSync(activeSave, storage)
  }

  _commitPersistedSlice({
    money: activeSave.money,
    wardrobe: activeSave.wardrobe,
    garage: {
      activeVehicleId: activeSave.garage.activeVehicleId,
      vehicles: activeSave.garage.vehicles,
    },
    spotsFound: activeSave.spotsFound,
    missionsDone: activeSave.missionsDone,
  })

  emit({
    type: 'save:loaded',
    source,
    ...(migratedFrom ? {migratedFrom} : {}),
  })

  return {
    save: cloneSave(activeSave),
    source,
    ...(migratedFrom ? {migratedFrom} : {}),
    corruptBackedUp,
  }
}

export function reloadSaveFromStorage(storageOverride?: StorageLike | null): LocalSaveV1 {
  return loadLocalSave(storageOverride).save
}

export function resetSaveForTesting(money = DEFAULT_START_MONEY, storageOverride?: StorageLike | null): LocalSaveV1 {
  const safeMoney = Math.max(0, Math.min(MAX_SAFE_MONEY, Math.trunc(Number.isFinite(money) ? money : DEFAULT_START_MONEY)))
  const fresh = createDefaultSave()
  fresh.money = safeMoney
  fresh.saveMeta.migratedLegacyStamps = true
  persistSaveSync(fresh, storageOverride)
  _commitPersistedSlice({
    money: activeSave.money,
    wardrobe: activeSave.wardrobe,
    garage: {activeVehicleId: activeSave.garage.activeVehicleId, vehicles: activeSave.garage.vehicles},
    spotsFound: activeSave.spotsFound,
    missionsDone: activeSave.missionsDone,
    bumpWalletSeq: true,
  })
  return cloneSave(activeSave)
}

/**
 * Validates payload size (<= 64 KiB) and integer money constraints for `PUT /api/save`.
 */
export function validateCloudPayload(payload: unknown): {ok: true; save: LocalSaveV1; bytes: number} | {ok: false; reason: string} {
  if (!isPlainObject(payload)) return {ok: false, reason: 'INVALID_OBJECT'}
  if (typeof payload.money !== 'number' || !Number.isSafeInteger(payload.money) || payload.money < 0 || payload.money > MAX_SAFE_MONEY) {
    return {ok: false, reason: 'INVALID_MONEY'}
  }
  const {save} = sanitizeSave(payload)
  const serialized = JSON.stringify(save)
  if (serialized.length > MAX_CLOUD_PAYLOAD_BYTES) {
    return {ok: false, reason: 'PAYLOAD_TOO_LARGE'}
  }
  return {ok: true, save, bytes: serialized.length}
}

/**
 * Deterministic merge of a local save into the signed-in cloud save.
 * Progress (spots, missions, achievements, checkpoints, onboarding) is merged losslessly. Money and owned items
 * (wardrobe, vehicles, cigarette packs, sellable fishing catches, the money ledger ring) always come from the cloud side: there are no guest
 * accounts, the server wallet and purchase ledger are authoritative, and local data never turns into credit (IDOK-1117).
 */
export function mergeCloudAndLocalSave(localRaw: LocalSaveV1, cloudRaw: LocalSaveV1, nowMs = Date.now()): LocalSaveV1 {
  const local = sanitizeSave(localRaw, nowMs).save
  const cloud = sanitizeSave(cloudRaw, nowMs).save

  const spotsFound = uniqueStrings([...cloud.spotsFound, ...local.spotsFound])
  const missionsDone = uniqueStrings([...cloud.missionsDone, ...local.missionsDone])
  const claimedSpotBounties = uniqueStrings([...cloud.economy.claimedSpotBounties, ...local.economy.claimedSpotBounties])
  const claimedMissionFirstClear = uniqueStrings([...cloud.economy.claimedMissionFirstClear, ...local.economy.claimedMissionFirstClear])
  const claimedSharedEbikeComp = uniqueStrings([...cloud.economy.claimedSharedEbikeComp, ...local.economy.claimedSharedEbikeComp]).slice(-512)
  const cComp = cloud.economy.sharedEbikeCompState
  const lComp = local.economy.sharedEbikeCompState
  const mergedCompDayKey = cComp.dayKey >= lComp.dayKey ? cComp.dayKey : lComp.dayKey
  const mergedCompDayCount =
    cComp.dayKey === lComp.dayKey
      ? Math.max(cComp.dayCount, lComp.dayCount)
      : mergedCompDayKey === cComp.dayKey
        ? cComp.dayCount
        : lComp.dayCount
  const sharedEbikeCompState: SharedEbikeCompSaveState = {
    lastAt: Math.max(cComp.lastAt, lComp.lastAt),
    dayKey: mergedCompDayKey,
    dayCount: mergedCompDayCount,
  }

  const completedMissionCounts: Record<string, number> = {...cloud.economy.completedMissionCounts}
  const missionHistory: Record<string, MissionHistoryEntry> = {}
  for (const [id, entry] of Object.entries(cloud.economy.missionHistory)) {
    missionHistory[id] = {...entry}
  }
  for (const [id, count] of Object.entries(local.economy.completedMissionCounts)) {
    completedMissionCounts[id] = Math.max(completedMissionCounts[id] ?? 0, count)
  }
  for (const [id, entry] of Object.entries(local.economy.missionHistory)) {
    const prev = missionHistory[id]
    missionHistory[id] = {
      count: Math.max(prev?.count ?? 0, entry.count),
      lastAt: Math.max(prev?.lastAt ?? 0, entry.lastAt),
    }
    completedMissionCounts[id] = Math.max(completedMissionCounts[id] ?? 0, missionHistory[id].count)
  }

  const newer = local.updatedAt >= cloud.updatedAt ? local : cloud
  const older = newer === local ? cloud : local
  const vehicles = cloud.garage.vehicles
  const activeVehicleId =
    (newer.garage.activeVehicleId && vehicles[newer.garage.activeVehicleId] ? newer.garage.activeVehicleId : null) ??
    (cloud.garage.activeVehicleId && vehicles[cloud.garage.activeVehicleId] ? cloud.garage.activeVehicleId : null) ??
    Object.keys(vehicles)[0] ??
    null

  const merged: LocalSaveV1 = {
    fishing: readFishing(cloud.fishing),
    achievements: mergeAchievements(local.achievements, cloud.achievements),
    cards: mergeCards(readCards(local.cards), readCards(cloud.cards)),
    streetShow: mergeStreetShow(readStreetShow(local.streetShow), readStreetShow(cloud.streetShow)),
    stall: mergeStall(readStall(local.stall), readStall(cloud.stall)),
    ...(mergeOnboarding(local.onboarding, cloud.onboarding) ? {onboarding: mergeOnboarding(local.onboarding, cloud.onboarding)} : {}),
    ...(mergeTour(local.newbieTour, cloud.newbieTour) ? {newbieTour: mergeTour(local.newbieTour, cloud.newbieTour)} : {}),
    schemaVersion: SAVE_SCHEMA_VERSION,
    [AVATAR_KEY]: newer[AVATAR_KEY] ?? older[AVATAR_KEY],
    packs: readPacks(cloud.packs),
    money: cloud.money,
    owned: mirrorOwnedModels(vehicles, cloud.owned),
    spotsFound,
    missionsDone,
    updatedAt: Math.max(nowMs, local.updatedAt, cloud.updatedAt),
    wardrobe: {
      ownedItemIds: [...cloud.wardrobe.ownedItemIds],
      ownedPresetIds: [...cloud.wardrobe.ownedPresetIds],
      equipped: {...cloud.wardrobe.equipped},
      autoHelmetOnRide: newer.wardrobe.autoHelmetOnRide,
    },
    garage: {activeVehicleId, vehicles: Object.fromEntries(Object.entries(vehicles).map(([id, v]) => [id, {...v, upgrades: {...v.upgrades}, visual: {...v.visual}}]))},
    economy: {
      helicopterTours: Math.max(local.economy.helicopterTours, cloud.economy.helicopterTours),
      claimedSpotBounties,
      claimedMissionFirstClear,
      claimedSharedEbikeComp,
      sharedEbikeCompState,
      completedMissionCounts,
      missionHistory,
      txHistoryRing: cloud.economy.txHistoryRing.map(tx => ({...tx})),
    },
    checkpoints: mergeCheckpoints(local.checkpoints, cloud.checkpoints),
    saveMeta: {
      cloudRevision: Math.max(cloud.saveMeta.cloudRevision, local.saveMeta.cloudRevision),
      lastSyncedAt: nowMs,
      migratedLegacyStamps: true,
    },
  }
  return sanitizeSave(merged, nowMs).save
}

export function openPack(brand: string): boolean {
  const next = cloneSave(getActiveSaveSnapshot())
  const pack = next.packs[0]
  if (!pack || pack.brand !== brand) return false
  pack.opened = true
  next.updatedAt = Date.now()
  return persistSaveSync(next)
}

export function takeFromPack(brand: string): boolean {
  const next = cloneSave(getActiveSaveSnapshot())
  const pack = next.packs[0]
  if (!pack || pack.brand !== brand) return false
  if (--pack.remaining === 0) next.packs.shift()
  next.updatedAt = Date.now()
  return persistSaveSync(next)
}

/** 记一趟「炸街」（只记战绩，奖金另走钱包）：返回是否破纪录。 */
export function recordStreetShow(score: number, modelId: string, paid = 0, at = Date.now()): {best: boolean; saved: boolean} {
  const next = cloneSave(getActiveSaveSnapshot())
  const block = readStreetShow(next.streetShow)
  const best = recordShow(block, score, modelId, at, paid)
  next.streetShow = block
  next.updatedAt = at
  // 没写进去就不报新纪录、不发奖金
  const saved = persistSaveSync(next)
  return {best: saved && best, saved}
}
