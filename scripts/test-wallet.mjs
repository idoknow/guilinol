// IDOK-937 钱包单测：web/src/game/commerce.ts 的收入、罚款、购买、升级、服务和余额上下限。npm run test:unit
// 纯 Node：内存 localStorage，不需要浏览器和世界包。
import assert from 'node:assert/strict'
import {after, beforeEach, test} from 'node:test'

class MemoryStorage {
  map = new Map()
  failWith = null
  get length() { return this.map.size }
  clear() { this.map.clear() }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null }
  key(i) { return [...this.map.keys()][i] ?? null }
  removeItem(k) { this.map.delete(k) }
  setItem(k, v) { if (this.failWith) throw this.failWith; this.map.set(k, String(v)) }
}
const mem = new MemoryStorage()
Object.defineProperty(globalThis, 'localStorage', {value: mem, configurable: true})

const saveMod = await import('../web/src/game/save.ts')
const stateMod = await import('../web/src/game/state.ts')
const catalog = await import('../web/src/game/catalog.ts')
const commerce = await import('../web/src/game/commerce.ts')
const {TITLES} = await import('../web/src/achievements/titles.ts')
const {rules: smokeRules} = await import('../web/src/smoke/data.ts')

const events = []
const offEvent = stateMod.onEvent(e => events.push(e))

function reset(money = 200) {
  mem.failWith = null
  mem.clear()
  saveMod.setSaveStorageForTest(mem)
  saveMod.resetSaveForTesting(money)
  events.length = 0
}
const snap = () => saveMod.getActiveSaveSnapshot()
const balance = () => stateMod.getState().money
let seq = 0
const key = () => `k-${++seq}`

function buy(itemType, itemId, extra = {}) {
  const price = extra.expectedPrice ?? commerce.quotePurchasePrice(itemType, itemId, extra.targetVehicleId)
  return commerce.executePurchase({shopId: 'test', itemType, itemId, expectedPrice: price, idempotencyKey: extra.idempotencyKey ?? key(), ...extra})
}
function giveBike(modelId = 'city_range', money = 99_999) {
  reset(money)
  const r = buy('ebike_model', modelId)
  assert.equal(r.code, 'OK')
  return r.createdVehicleId
}

beforeEach(() => reset())

test('creditReward: income is credited once per idempotency key and mirrored in state and ledger', () => {
  const r = commerce.creditReward({source: 'mission_delivery', refId: 'noodle-x', amount: 50, idempotencyKey: 'r1'})
  assert.deepEqual([r.ok, r.code, r.credited, r.balanceAfter], [true, 'OK', 50, 250])
  assert.equal(balance(), 250)
  const tx = snap().economy.txHistoryRing.at(-1)
  assert.deepEqual([tx.kind, tx.delta, tx.balanceAfter, tx.refId], ['reward', 50, 250, 'mission_delivery:noodle-x'])
  assert.deepEqual(snap().missionsDone, ['noodle-x'])
  assert.equal(snap().economy.completedMissionCounts['noodle-x'], 1)
  assert.deepEqual(events.filter(e => e.type === 'money:change').map(e => [e.delta, e.balance]), [[50, 250]])
  const again = commerce.creditReward({source: 'mission_delivery', refId: 'noodle-x', amount: 50, idempotencyKey: 'r1'})
  assert.deepEqual([again.ok, again.code, again.credited, again.txId], [true, 'IDEMPOTENT_REPLAY', 0, r.txId])
  assert.equal(balance(), 250)
  commerce.creditReward({source: 'mission_delivery', refId: 'noodle-x', amount: 50, idempotencyKey: 'r2'})
  assert.equal(snap().economy.completedMissionCounts['noodle-x'], 2)
  assert.equal(snap().economy.missionHistory['noodle-x'].count, 2)
})

test('creditReward: rejects non-positive, fractional and missing fields', () => {
  for (const req of [
    {source: 'achievement', refId: 'a', amount: 0, idempotencyKey: 'x'},
    {source: 'achievement', refId: 'a', amount: -5, idempotencyKey: 'x'},
    {source: 'achievement', refId: 'a', amount: 1.5, idempotencyKey: 'x'},
    {source: 'achievement', refId: 'a', amount: '5', idempotencyKey: 'x'},
    {source: 'achievement', refId: '', amount: 5, idempotencyKey: 'x'},
    {source: 'achievement', refId: 'a', amount: 5, idempotencyKey: ''},
    null,
  ]) {
    const r = commerce.creditReward(req)
    assert.deepEqual([r.ok, r.code, r.credited, r.balanceAfter], [false, 'INVALID_AMOUNT', 0, 200])
  }
  assert.equal(snap().economy.txHistoryRing.length, 0)
})

test('creditReward: balance is clamped at the money ceiling', () => {
  reset(catalog.MAX_SAFE_MONEY - 10)
  const r = commerce.creditReward({source: 'achievement', refId: 'big', amount: 500, idempotencyKey: 'ceil'})
  assert.deepEqual([r.ok, r.credited, r.balanceAfter], [true, 10, catalog.MAX_SAFE_MONEY])
  const r2 = commerce.creditReward({source: 'achievement', refId: 'big', amount: 500, idempotencyKey: 'ceil2'})
  assert.deepEqual([r2.ok, r2.credited, r2.balanceAfter], [true, 0, catalog.MAX_SAFE_MONEY])
})

test('creditReward: achievements only pay money; first clears and spot bounties are once-only', () => {
  commerce.creditReward({source: 'achievement', refId: 'ach-1', amount: 30, idempotencyKey: 'a1'})
  assert.deepEqual(snap().missionsDone, [])
  assert.deepEqual(snap().economy.completedMissionCounts, {})

  const fc = commerce.creditReward({source: 'mission_first_clear', refId: 'm1', amount: 100, idempotencyKey: 'f1'})
  assert.equal(fc.code, 'OK')
  assert.equal(commerce.hasClaimedMissionFirstClear('m1'), true)
  assert.equal(commerce.creditReward({source: 'mission_first_clear', refId: 'm1', amount: 100, idempotencyKey: 'f2'}).code, 'ALREADY_CLAIMED')
  assert.equal(commerce.creditReward({source: 'mission_errand', refId: 'm1', amount: 100, firstClearOnly: true, idempotencyKey: 'f3'}).code, 'ALREADY_CLAIMED')

  assert.equal(commerce.hasClaimedSpotBounty('duxiu'), false)
  const s1 = commerce.claimSpotBounty('duxiu')
  assert.deepEqual([s1.code, s1.credited], ['OK', commerce.SPOT_BOUNTY_YUAN])
  assert.ok(snap().spotsFound.includes('duxiu'))
  assert.equal(commerce.claimSpotBounty('duxiu', 'other-key').code, 'ALREADY_CLAIMED')
  assert.equal(commerce.creditReward({source: 'spot_bounty', refId: 'duxiu', amount: 5, idempotencyKey: 'sb-x'}).code, 'ALREADY_CLAIMED')
  assert.equal(balance(), 200 + 30 + 100 + commerce.SPOT_BOUNTY_YUAN)
})

test('applyFine: charges up to the balance, never below zero, idempotent', () => {
  const f = commerce.applyFine({amount: 80, reason: 'test:fine', idempotencyKey: 'fine1'})
  assert.deepEqual([f.ok, f.code, f.charged, f.balanceAfter], [true, 'OK', 80, 120])
  assert.equal(commerce.applyFine({amount: 80, reason: 'test:fine', idempotencyKey: 'fine1'}).code, 'IDEMPOTENT_REPLAY')
  const big = commerce.applyFine({amount: 500, reason: 'test:fine', idempotencyKey: 'fine2'})
  assert.deepEqual([big.charged, big.balanceAfter], [120, 0])
  const empty = commerce.applyFine({amount: 5, reason: 'test:fine', idempotencyKey: 'fine3'})
  assert.deepEqual([empty.ok, empty.charged, empty.balanceAfter], [true, 0, 0])
  assert.equal(balance(), 0)
  assert.deepEqual(events.filter(e => e.type === 'fine').map(e => e.amount), [80, 120, 0])
  const kinds = snap().economy.txHistoryRing.map(t => [t.kind, t.delta])
  assert.deepEqual(kinds, [['fine', -80], ['fine', -120], ['fine', -0]])
  for (const amount of [0, -1, 2.5, NaN]) {
    assert.equal(commerce.applyFine({amount, reason: 'x', idempotencyKey: 'bad'}).code, 'INVALID_AMOUNT')
  }
  assert.equal(commerce.applyFine({amount: 5, reason: 'x', idempotencyKey: ''}).code, 'INVALID_AMOUNT')
})

test('several wallet commands in the same frame settle sequentially against the latest balance', () => {
  reset(100)
  const results = [
    commerce.applyFine({amount: 60, reason: 'a', idempotencyKey: 'same-1'}),
    commerce.applyFine({amount: 60, reason: 'b', idempotencyKey: 'same-2'}),
    commerce.creditReward({source: 'achievement', refId: 'c', amount: 10, idempotencyKey: 'same-3'}),
    commerce.applyFine({amount: 60, reason: 'd', idempotencyKey: 'same-4'}),
  ]
  assert.deepEqual(results.map(r => r.balanceAfter), [40, 0, 10, 0])
  assert.deepEqual(results.map(r => r.charged ?? r.credited), [60, 40, 10, 10])
  const ring = snap().economy.txHistoryRing
  for (let i = 1; i < ring.length; i++) assert.equal(ring[i - 1].balanceAfter + ring[i].delta, ring[i].balanceAfter)
})

test('ledger ring keeps the most recent entries only', () => {
  for (let i = 0; i < saveMod.TX_HISTORY_RING_LIMIT + 5; i++) commerce.creditReward({source: 'achievement', refId: 'r', amount: 1, idempotencyKey: `ring-${i}`})
  const ring = snap().economy.txHistoryRing
  assert.equal(ring.length, saveMod.TX_HISTORY_RING_LIMIT)
  assert.equal(ring[0].idempotencyKey, 'ring-5')
  assert.equal(balance(), 200 + saveMod.TX_HISTORY_RING_LIMIT + 5)
})

test('a failed write leaves memory and balance untouched', () => {
  mem.failWith = new Error('disk gone')
  assert.equal(commerce.creditReward({source: 'achievement', refId: 'x', amount: 10, idempotencyKey: 'pf1'}).code, 'PERSIST_FAILED')
  assert.equal(commerce.applyFine({amount: 10, reason: 'x', idempotencyKey: 'pf2'}).code, 'PERSIST_FAILED')
  assert.equal(buy('outfit_item', catalog.OUTFIT_ITEMS.find(i => i.price > 0 && i.price <= 200 && !snap().wardrobe.ownedItemIds.includes(i.id)).id).code, 'PERSIST_FAILED')
  assert.equal(balance(), 200)
  assert.equal(snap().economy.txHistoryRing.length, 0)
})

test('quotePurchasePrice resolves catalog prices and rejects unknown items', () => {
  assert.equal(commerce.quotePurchasePrice('ebike_model', 'city_range'), catalog.PERSONAL_EBIKE_MODELS.city_range.price)
  assert.equal(commerce.quotePurchasePrice('ebike_upgrade', 'motor:1'), 600)
  assert.equal(commerce.quotePurchasePrice('ebike_visual', 'paint:lijiang_jade'), 150)
  assert.equal(commerce.quotePurchasePrice('ebike_service', 'fast_charge'), 20)
  assert.equal(commerce.quotePurchasePrice('ebike_service', 'full_service'), null, 'needs a vehicle')
  assert.equal(commerce.quotePurchasePrice('cigarette_pack', smokeRules.brands[0].id), smokeRules.brands[0].price)
  assert.equal(typeof commerce.quotePurchasePrice('helicopter_tour', 'ticket'), 'number')
  for (const [type, id] of [['helicopter_tour', 'x'], ['outfit_item', 'nope'], ['outfit_preset', 'nope'], ['ebike_model', 'nope'], ['ebike_upgrade', 'nope'], ['ebike_visual', 'nope'], ['ebike_service', 'nope'], ['title', 'nope'], ['spaceship', 'x']]) {
    assert.equal(commerce.quotePurchasePrice(type, id), null, `${type}:${id}`)
  }
})

test('executePurchase: guards before money moves', () => {
  assert.equal(commerce.executePurchase(null).code, 'INVALID_ITEM')
  assert.equal(commerce.executePurchase({shopId: 's', itemType: 'outfit_item', itemId: 'x', expectedPrice: 1, idempotencyKey: ''}).code, 'INVALID_ITEM')
  assert.equal(buy('helicopter_tour', 'ticket', {expectedPrice: 1}).code, 'INVALID_ITEM', 'helicopter tickets go through the server queue')
  assert.equal(buy('spaceship', 'x', {expectedPrice: 1}).code, 'INVALID_ITEM')
  assert.equal(buy('outfit_item', 'nope', {expectedPrice: 1}).code, 'INVALID_ITEM')
  const item = catalog.OUTFIT_ITEMS.find(i => i.price > 0 && !snap().wardrobe.ownedItemIds.includes(i.id))
  const mismatch = buy('outfit_item', item.id, {expectedPrice: item.price + 1})
  assert.deepEqual([mismatch.code, mismatch.expectedPrice], ['PRICE_MISMATCH', item.price])
  assert.equal(buy('outfit_item', item.id, {expectedPrice: 1.5}).code, 'PRICE_MISMATCH')
  const inFlight = commerce._withInFlightLockForTest(`outfit_item:${item.id}:`, () => buy('outfit_item', item.id))
  assert.equal(inFlight.code, 'IN_FLIGHT')
  assert.equal(balance(), 200)
})

test('executePurchase: insufficient funds reports the deficit; exact balance succeeds to zero', () => {
  const item = catalog.OUTFIT_ITEMS.find(i => i.price > 1 && !snap().wardrobe.ownedItemIds.includes(i.id))
  reset(item.price - 1)
  const r = buy('outfit_item', item.id)
  assert.deepEqual([r.ok, r.code, r.deficit, r.balanceAfter], [false, 'INSUFFICIENT_FUNDS', 1, item.price - 1])
  reset(item.price)
  const ok = buy('outfit_item', item.id, {idempotencyKey: 'exact'})
  assert.deepEqual([ok.ok, ok.code, ok.charged, ok.balanceAfter], [true, 'OK', item.price, 0])
  assert.ok(snap().wardrobe.ownedItemIds.includes(item.id))
  assert.equal(snap().wardrobe.equipped[item.slot], item.id)
  const replay = buy('outfit_item', item.id, {idempotencyKey: 'exact'})
  assert.deepEqual([replay.code, replay.txId], ['IDEMPOTENT_REPLAY', ok.txId])
  assert.equal(buy('outfit_item', item.id).code, 'ALREADY_OWNED')
  const tx = snap().economy.txHistoryRing.at(-1)
  assert.deepEqual([tx.kind, tx.delta, tx.refId], ['purchase', -item.price, `outfit_item:${item.id}`])
})

test('executePurchase: outfit presets add every piece; owning all pieces counts as owned', () => {
  reset(99_999)
  const owned = new Set(snap().wardrobe.ownedItemIds)
  const preset = catalog.OUTFIT_PRESETS.find(p => p.price > 0 && !Object.values(p.items).every(id => owned.has(id)))
  assert.ok(preset, 'catalog has a purchasable preset')
  const r = buy('outfit_preset', preset.id)
  assert.equal(r.code, 'OK')
  for (const [slot, id] of Object.entries(preset.items)) {
    assert.ok(snap().wardrobe.ownedItemIds.includes(id))
    assert.equal(snap().wardrobe.equipped[slot], id)
  }
  assert.equal(buy('outfit_preset', preset.id).code, 'ALREADY_OWNED')
  assert.equal(buy('outfit_preset', 'nope', {expectedPrice: 1}).code, 'INVALID_ITEM')
})

test('executePurchase: e-bike model creates one vehicle and selects it', () => {
  reset(catalog.PERSONAL_EBIKE_MODELS.lijiang_light.price)
  const r = buy('ebike_model', 'lijiang_light')
  assert.deepEqual([r.code, r.balanceAfter], ['OK', 0])
  assert.ok(r.createdVehicleId)
  assert.equal(snap().garage.activeVehicleId, r.createdVehicleId)
  assert.ok(snap().owned.includes('lijiang_light'))
  const again = buy('ebike_model', 'lijiang_light')
  assert.deepEqual([again.code, again.createdVehicleId], ['ALREADY_OWNED', r.createdVehicleId])
  assert.equal(buy('ebike_model', 'hoverboard', {expectedPrice: 1}).code, 'INVALID_ITEM')
})

test('executePurchase: upgrades respect model caps, ownership and shared vehicles', () => {
  const light = giveBike('lijiang_light')
  assert.equal(buy('ebike_upgrade', 'motor:1', {targetVehicleId: light}).code, 'OK')
  assert.equal(snap().garage.vehicles[light].upgrades.motorLevel, 1)
  assert.equal(buy('ebike_upgrade', 'motor:1', {targetVehicleId: light}).code, 'ALREADY_OWNED')
  assert.equal(buy('ebike_upgrade', 'motor:2', {targetVehicleId: light}).code, 'UPGRADE_CAP_EXCEEDED')
  assert.equal(buy('ebike_upgrade', 'nope', {targetVehicleId: light, expectedPrice: 1}).code, 'INVALID_ITEM')
  assert.equal(buy('ebike_upgrade', 'motor:1', {targetVehicleId: 'ghost'}).code, 'VEHICLE_NOT_FOUND')
  assert.equal(buy('ebike_upgrade', 'motor:1').code, 'VEHICLE_NOT_FOUND')
  for (const shared of ['shared', 'shared:7', 'shared_3', 'test-ride:x']) {
    assert.equal(buy('ebike_upgrade', 'motor:1', {targetVehicleId: shared}).code, 'SHARED_UPGRADE_FORBIDDEN')
    assert.equal(buy('ebike_visual', 'paint:lijiang_jade', {targetVehicleId: shared}).code, 'SHARED_UPGRADE_FORBIDDEN')
    assert.equal(buy('ebike_service', 'fast_charge', {targetVehicleId: shared}).code, 'SHARED_UPGRADE_FORBIDDEN')
  }
  const gt = giveBike('xiangshan_gt')
  for (const id of ['motor:1', 'motor:2', 'motor:3', 'controller:1', 'controller:2', 'controller:3']) {
    const r = buy('ebike_upgrade', id, {targetVehicleId: gt})
    assert.ok(['OK', 'UPGRADE_CAP_EXCEEDED'].includes(r.code), `${id}: ${r.code}`)
  }
  const v = snap().garage.vehicles[gt]
  assert.equal(catalog.resolvePersonalEbikeProfile('lijiang_light', {motorLevel: 1, controllerLevel: 1}).tierMaxKmh, 50)
  assert.equal(catalog.resolvePersonalEbikeProfile('city_range', {motorLevel: 0, controllerLevel: 0}).tierMaxKmh, 60)
  assert.equal(catalog.resolvePersonalEbikeProfile('city_range', {motorLevel: 2, controllerLevel: 2}).tierMaxKmh, 85)
  assert.equal(catalog.resolvePersonalEbikeProfile('xiangshan_gt', {motorLevel: 0, controllerLevel: 0}).tierMaxKmh, 90)
  assert.equal(catalog.resolvePersonalEbikeProfile(v.modelId, v.upgrades).tierMaxKmh, 120, 'speed cap holds after any upgrade path')
})

test('executePurchase: visuals respect allowed slots and skip already-applied patches', () => {
  const light = giveBike('lijiang_light')
  assert.equal(buy('ebike_visual', 'visual:neon', {targetVehicleId: light}).code, 'UPGRADE_CAP_EXCEEDED')
  assert.equal(buy('ebike_visual', 'paint:lijiang_jade', {targetVehicleId: light}).code, 'OK')
  assert.equal(snap().garage.vehicles[light].visual.paintColor, 0x209c8e)
  assert.equal(buy('ebike_visual', 'paint:lijiang_jade', {targetVehicleId: light}).code, 'ALREADY_OWNED')
  assert.equal(buy('ebike_visual', 'nope', {targetVehicleId: light, expectedPrice: 1}).code, 'INVALID_ITEM')
  assert.equal(buy('ebike_visual', 'paint:lijiang_jade', {targetVehicleId: 'ghost'}).code, 'VEHICLE_NOT_FOUND')
})

test('executePurchase: charging and repair services', () => {
  const id = giveBike('city_range')
  const setVehicle = patch => {
    const next = saveMod.cloneSave(snap())
    Object.assign(next.garage.vehicles[id], patch)
    assert.ok(saveMod.persistSaveSync(next))
  }
  assert.equal(buy('ebike_service', 'fast_charge', {targetVehicleId: id}).code, 'ALREADY_FULL')
  assert.equal(buy('ebike_service', 'full_repair', {targetVehicleId: id}).code, 'ALREADY_FULL')
  assert.equal(buy('ebike_service', 'full_service', {targetVehicleId: id, expectedPrice: 0}).code, 'ALREADY_FULL')
  setVehicle({batteryPct: 30, durabilityPct: 40})
  const slow = buy('ebike_service', 'slow_charge', {targetVehicleId: id})
  assert.deepEqual([slow.code, slow.charged, snap().garage.vehicles[id].batteryPct], ['OK', 0, 80])
  assert.equal(buy('ebike_service', 'slow_charge', {targetVehicleId: id}).code, 'ALREADY_FULL')
  const quoted = commerce.quotePurchasePrice('ebike_service', 'full_service', id)
  assert.equal(quoted, catalog.calcFullServiceCost(80, 40))
  const full = buy('ebike_service', 'full_service', {targetVehicleId: id})
  assert.deepEqual([full.code, full.charged], ['OK', quoted])
  assert.deepEqual([snap().garage.vehicles[id].batteryPct, snap().garage.vehicles[id].durabilityPct], [100, 100])
  assert.equal(snap().economy.txHistoryRing.at(-1).kind, 'service')
  setVehicle({batteryPct: 10, durabilityPct: 10})
  assert.equal(buy('ebike_service', 'fast_charge', {targetVehicleId: id}).charged, 20)
  assert.equal(buy('ebike_service', 'full_repair', {targetVehicleId: id}).charged, 80)
  assert.equal(buy('ebike_service', 'nope', {targetVehicleId: id, expectedPrice: 1}).code, 'INVALID_ITEM')
  assert.equal(buy('ebike_service', 'fast_charge', {targetVehicleId: 'ghost', expectedPrice: 20}).code, 'VEHICLE_NOT_FOUND')
})

test('calcFullServiceCost stays within ¥5..¥100', () => {
  assert.equal(catalog.calcFullServiceCost(100, 100), 0)
  assert.equal(catalog.calcFullServiceCost(99.8, 100), 0)
  assert.equal(catalog.calcFullServiceCost(99, 100), 5)
  assert.equal(catalog.calcFullServiceCost(0, 0), 100)
  assert.equal(catalog.calcFullServiceCost(NaN, 50), 40)
  assert.equal(catalog.calcFullServiceCost(-20, 200), 20)
})

test('executePurchase: cigarette packs cap at three; purchase titles once', () => {
  reset(99_999)
  const brand = smokeRules.brands[0].id
  for (let i = 0; i < 3; i++) assert.equal(buy('cigarette_pack', brand).code, 'OK')
  assert.equal(snap().packs.length, 3)
  assert.equal(buy('cigarette_pack', brand).code, 'ALREADY_FULL')

  const title = TITLES.find(t => t.kind === 'purchase')
  if (title) {
    const r = buy('title', title.id)
    assert.equal(r.code, 'OK')
    const next = saveMod.cloneSave(snap())
    next.achievements = {...next.achievements, titles: [...(next.achievements.titles ?? []), title.id]}
    saveMod.persistSaveSync(next)
    assert.equal(buy('title', title.id).code, 'ALREADY_OWNED')
  }
  const locked = TITLES.find(t => t.kind !== 'purchase')
  if (locked) assert.equal(buy('title', locked.id, {expectedPrice: 1}).code, 'INVALID_ITEM')
})

test('shared e-bike unlock: exact fee, insufficient funds and replay', () => {
  reset(commerce.SHARED_EBIKE_FEE_YUAN)
  const ok = commerce.unlockSharedEbike({sessionKey: 's1'})
  assert.deepEqual([ok.ok, ok.code, ok.charged, ok.balanceAfter], [true, 'OK', 2, 0])
  assert.equal(commerce.unlockSharedEbike({sessionKey: 's1'}).code, 'IDEMPOTENT_REPLAY')
  const poor = commerce.unlockSharedEbike({sessionKey: 's2'})
  assert.deepEqual([poor.ok, poor.code, poor.deficitYuan], [false, 'INSUFFICIENT_FUNDS', 2])
  reset(100)
  assert.equal(commerce.unlockSharedEbike({sessionKey: 's3', feeYuan: 0.2}).charged, 1, 'fee rounds up to at least ¥1')
  assert.equal(commerce.unlockSharedEbike({sessionKey: 's4', feeYuan: NaN}).charged, commerce.SHARED_EBIKE_FEE_YUAN)
  const fee = commerce.chargeSharedRideFee('s5')
  assert.deepEqual([fee.charged, fee.fallbackFree], [2, false])
  mem.failWith = new Error('disk gone')
  assert.equal(commerce.unlockSharedEbike({sessionKey: 's6'}).code, 'FAILED')
})

test('shared e-bike slip compensation: per-bay once, cooldown and daily cap', () => {
  const T = Date.UTC(2026, 11, 6, 4, 0, 0)
  assert.equal(commerce.creditSharedEbikeCompensation({bikeKey: ''}).code, 'INVALID_KEY')
  assert.equal(commerce.creditSharedEbikeCompensation({bikeKey: 'b1', amount: -1}).code, 'INVALID_AMOUNT')
  const first = commerce.creditSharedEbikeCompensation({bikeKey: 'b1', nowMs: T})
  assert.equal(first.code, 'OK')
  assert.ok(first.credited > 0)
  assert.equal(commerce.creditSharedEbikeCompensation({bikeKey: 'b1', nowMs: T + 86_400_000}).code, 'ALREADY_CLAIMED')
  const cool = commerce.creditSharedEbikeCompensation({bikeKey: 'b2', nowMs: T + 1000})
  assert.equal(cool.code, 'COOLDOWN')
  assert.ok(cool.cooldownRemainingMs > 0)
  assert.equal(commerce.canCreditSharedEbikeCompensation('b2', T + 1000).allowed, false)
  assert.equal(commerce.creditSharedEbikeCompensation({bikeKey: 'b2', nowMs: T + 11 * 60_000}).code, 'OK')
  assert.equal(commerce.creditSharedEbikeCompensation({bikeKey: 'b3', nowMs: T + 22 * 60_000}).code, 'DAILY_CAP')
  assert.equal(commerce.creditSharedEbikeCompensation({bikeKey: 'b3', nowMs: T + 22 * 60_000, bypassGate: true}).code, 'OK')
  assert.equal(commerce.creditSharedEbikeCompensation({bikeKey: 'b3', nowMs: T, bypassGate: true}).code, 'ALREADY_CLAIMED')
  assert.deepEqual(snap().missionsDone, [], 'compensation never counts as a mission')
})

test('fishing and cards transactions: replay, bounds and failures', () => {
  const f = commerce.fishingTransaction('fish-1', 'sale', () => 30)
  assert.deepEqual([f.ok, f.delta], [true, 30])
  assert.equal(commerce.fishingTransaction('fish-1', 'sale', () => 30).code, 'IDEMPOTENT_REPLAY')
  assert.equal(commerce.fishingTransaction('fish-2', 'bait', () => -1000).code, 'INSUFFICIENT_FUNDS')
  assert.equal(commerce.fishingTransaction('fish-3', 'bait', () => 0.5).code, 'INVALID_AMOUNT')
  assert.equal(commerce.fishingTransaction('fish-4', 'bait', () => 'NO_ROD').code, 'NO_ROD')
  assert.equal(commerce.fishingTransaction('fish-5', 'noop', () => 0).ok, true)
  assert.equal(commerce.fishingTransaction('fish-5', 'noop', () => 0).code, 'IDEMPOTENT_REPLAY', 'zero-delta actions are remembered')
  assert.equal(commerce.fishingTransaction('', 'x', () => 1).code, 'IDEMPOTENT_REPLAY')

  const c = commerce.cardsTransaction('round-1', 'win', () => 40)
  assert.deepEqual([c.ok, c.delta], [true, 40])
  assert.equal(commerce.cardsTransaction('round-1', 'win', () => 40).code, 'IDEMPOTENT_REPLAY')
  assert.equal(commerce.cardsTransaction('round-2', 'loss', () => -10_000).code, 'INSUFFICIENT_FUNDS')
  assert.equal(commerce.cardsTransaction('round-3', 'x', () => Infinity).code, 'INVALID_AMOUNT')
  assert.equal(commerce.cardsTransaction('round-4', 'x', () => 'BUSY').code, 'BUSY')
  assert.equal(commerce.cardsTransaction('round-5', 'draw', () => 0).ok, true)
  assert.equal(balance(), 270)
  mem.failWith = new Error('disk gone')
  assert.equal(commerce.fishingTransaction('fish-9', 'sale', () => 1).code, 'PERSIST_FAILED')
  assert.equal(commerce.cardsTransaction('round-9', 'win', () => 1).code, 'PERSIST_FAILED')
})

test('soup spill multiplier only applies to an owned personal e-bike', () => {
  assert.equal(commerce.getActiveDeliverySoupSpillMultiplier(), 1)
})

after(() => offEvent())
