// IDOK-1147 经济服务端权威加固：目录核价、退款、成就/观景点核对、上限前后端对齐。npm run test:unit
// 纯 Node：内存 localStorage；用真实钱包命令买每一件商品，再交给服务端规则裁定，保证正常购买不被误拒。
import assert from 'node:assert/strict'
import {beforeEach, test} from 'node:test'
import {readFileSync, readdirSync} from 'node:fs'

class MemoryStorage {
  map = new Map()
  get length() {
    return this.map.size
  }
  clear() {
    this.map.clear()
  }
  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null
  }
  key(i) {
    return [...this.map.keys()][i] ?? null
  }
  removeItem(k) {
    this.map.delete(k)
  }
  setItem(k, v) {
    this.map.set(k, String(v))
  }
}
const mem = new MemoryStorage()
Object.defineProperty(globalThis, 'localStorage', {value: mem, configurable: true})

const {REWARD_RULES, judgeTx, missionPayoutCap, parseSettleBatch} = await import('../lib/economy.ts')
const saveMod = await import('../web/src/game/save.ts')
const game = await import('../web/src/game/catalog.ts')
const commerce = await import('../web/src/game/commerce.ts')
const titles = await import('../web/src/achievements/titles.ts')
const achievements = await import('../web/src/achievements/catalog.ts')
const spots = await import('../web/src/play/spots.ts')
const {economyCatalog} = await import('../server/economy-catalog.mjs')
const {paidPurchases} = await import('../server/ownership.mjs')
const {chunkAchievementClaims} = await import('../web/src/achievements/claim-batches.ts')
const {CARDS_ROUND_CAP, capCardsDelta, recordRound} = await import('../web/src/cards/save-block.ts')
const {emptyCards} = await import('../web/src/cards/save-block.ts')
const {STAFF_SHIFT_PAY_CAP_YUAN, STAFF_SETTLE_GAP_MS, readCapCooldownUntilMs, settleStaffShiftToWallet} = await import(
  '../web/src/drinks/staff/economy.ts'
)
const {DUTY_PAYOUT_CAP_YUAN, DUTY_SETTLE_GAP_MS, dutyPayoutYuan, dutySettleTooSoon, noteDutySettled} = await import(
  '../web/src/traffic-duty/types.ts'
)

const checks = economyCatalog({game, titles, achievements, spots})
const NOW = Date.now()
const asSettle = ring => ({
  key: ring.idempotencyKey,
  kind: ring.kind,
  delta: ring.delta,
  refId: ring.refId,
  at: ring.at,
})

beforeEach(() => {
  mem.clear()
  saveMod.setSaveStorageForTest(mem)
  saveMod.resetSaveForTesting(9_999_999)
})

test('every catalog purchase made by the real wallet passes the server price check', () => {
  const tried = {}
  const buy = (itemType, itemId, extra = {}) => {
    const price = commerce.quotePurchasePrice(itemType, itemId, extra.targetVehicleId)
    const r = commerce.executePurchase({
      shopId: 'test',
      itemType,
      itemId,
      expectedPrice: price,
      idempotencyKey: `${itemType}:${itemId}:${Math.random()}`,
      ...extra,
    }) // rng:id
    if (r.code !== 'OK') return r
    const ring = saveMod.getActiveSaveSnapshot().economy.txHistoryRing.at(-1)
    const tx = asSettle(ring)
    assert.equal(parseSettleBatch({txs: [tx]}).ok, true, tx.refId)
    const listPrice = checks.priceOf(tx.refId)
    assert.equal(typeof listPrice, 'number', `${tx.refId} must be priced`)
    assert.deepEqual(judgeTx(tx, {now: NOW, balance: 9_999_999, listPrice}), {ok: true, delta: tx.delta}, tx.refId)
    tried[itemType] = (tried[itemType] ?? 0) + 1
    return r
  }
  for (const preset of Object.values(game.OUTFIT_PRESETS_BY_ID)) if (preset.price > 0) buy('outfit_preset', preset.id)
  saveMod.resetSaveForTesting(9_999_999)
  for (const item of Object.values(game.OUTFIT_ITEMS_BY_ID)) if (item.price > 0) buy('outfit_item', item.id)
  for (const t of titles.TITLES) if (t.kind === 'purchase') buy('title', t.id)
  for (const model of Object.keys(game.PERSONAL_EBIKE_MODELS)) {
    const bike = buy('ebike_model', model).createdVehicleId
    for (const u of Object.values(game.EBIKE_UPGRADES_BY_ID)) buy('ebike_upgrade', u.id, {targetVehicleId: bike})
    for (const v of Object.values(game.EBIKE_VISUALS_BY_ID)) buy('ebike_visual', v.id, {targetVehicleId: bike})
  }
  for (const type of ['outfit_item', 'outfit_preset', 'title', 'ebike_model', 'ebike_upgrade', 'ebike_visual'])
    assert.ok(tried[type] > 0, type)
})

test('unpriced purchases (smoke, drinks, fishing, cards, services) are not price-checked', () => {
  for (const refId of [
    'cigarette_pack:hongtashan',
    'drink:milk_teax2',
    'fishing:bait',
    'cards:mahjong',
    'ebike_service:full_service',
    'helicopter_tour:ticket',
    'bus:route:1:stop:2',
  ])
    assert.equal(checks.priceOf(refId), undefined, refId)
})

test('underpaid or unknown catalog purchases are rejected; overpaying is charged as sent', () => {
  const item = Object.values(game.OUTFIT_ITEMS_BY_ID).find(i => i.price > 1)
  const tx = delta => ({key: 'p', kind: 'purchase', delta, refId: `outfit_item:${item.id}`, at: NOW})
  const listPrice = checks.priceOf(`outfit_item:${item.id}`)
  assert.deepEqual(judgeTx(tx(-1), {now: NOW, balance: 1e6, listPrice}), {ok: false, code: 'PRICE_MISMATCH'})
  assert.deepEqual(judgeTx(tx(-item.price - 5), {now: NOW, balance: 1e6, listPrice}), {
    ok: true,
    delta: -item.price - 5,
  })
  assert.equal(checks.priceOf('outfit_item:no_such_item'), null)
  assert.deepEqual(judgeTx({...tx(-5), refId: 'outfit_item:no_such_item'}, {now: NOW, balance: 1e6, listPrice: null}), {
    ok: false,
    code: 'UNKNOWN_ITEM',
  })
  assert.equal(checks.priceOf('ebike_model:not_a_model'), null)
})

test('clients can only refund drinks', () => {
  for (const refId of ['outfit_item:x', 'helicopter_tour:ticket', 'cards:mahjong', 'ebike_model:city_range'])
    assert.deepEqual(
      judgeTx({key: 'r', kind: 'refund', delta: 10, refId, at: NOW}, {now: NOW, balance: 0, refundable: 100}),
      {ok: false, code: 'NO_PURCHASE'},
      refId,
    )
  assert.deepEqual(
    judgeTx(
      {key: 'r', kind: 'refund', delta: 10, refId: 'drink:milk_teax1', at: NOW},
      {now: NOW, balance: 0, refundable: 100},
    ),
    {ok: true, delta: 10},
  )
})

test('ownership ignores refunded and underpaid purchases', () => {
  const price = refId => ({'outfit_item:hat': 100, 'ebike_model:city_range': 3000})[refId]
  const rows = [
    {ref_id: 'outfit_item:hat', kind: 'purchase', delta: -100},
    {ref_id: 'outfit_item:hat', kind: 'refund', delta: 100},
    {ref_id: 'ebike_model:city_range', kind: 'purchase', delta: -1},
    {ref_id: 'ebike_model:city_range', kind: 'purchase', delta: -3000},
    {ref_id: 'outfit_item:legacy', kind: 'purchase', delta: -1},
  ]
  assert.deepEqual(paidPurchases(rows, price).sort(), ['ebike_model:city_range', 'outfit_item:legacy'])
  // 部分退款：剩下的不够目录价，不算买到
  assert.deepEqual(
    paidPurchases(
      [
        {ref_id: 'outfit_item:hat', kind: 'purchase', delta: -100},
        {ref_id: 'outfit_item:hat', kind: 'refund', delta: 30},
      ],
      price,
    ),
    [],
  )
  // 买两次退一次：还剩一次
  assert.deepEqual(
    paidPurchases(
      [
        {ref_id: 'outfit_item:hat', kind: 'purchase', delta: -100},
        {ref_id: 'outfit_item:hat', kind: 'purchase', delta: -100},
        {ref_id: 'outfit_item:hat', kind: 'refund', delta: 100},
      ],
      price,
    ),
    ['outfit_item:hat'],
  )
})

test('achievement rewards are checked against the achievement catalog and claimed once', () => {
  const def = achievements.ACHIEVEMENTS.find(a => a.points === 200)
  const reward = titles.achievementRewardYuan(def.points)
  assert.equal(checks.achievementReward(def.id), reward)
  assert.equal(checks.achievementReward('verify_fund'), null)
  const tx = {
    key: 'a',
    kind: 'reward',
    delta: reward,
    refId: `achievement:${def.id}`,
    at: NOW,
    evidence: {ids: [def.id]},
  }
  assert.equal(parseSettleBatch({txs: [tx]}).ok, true)
  assert.deepEqual(judgeTx(tx, {now: NOW, balance: 0, achievement: {reward, claimed: false}}), {
    ok: true,
    delta: reward,
  })
  assert.deepEqual(judgeTx(tx, {now: NOW, balance: 0, achievement: {reward, claimed: true}}), {
    ok: false,
    code: 'ALREADY_CLAIMED',
  })
  assert.deepEqual(judgeTx({...tx, delta: reward + 1}, {now: NOW, balance: 0, achievement: {reward, claimed: false}}), {
    ok: false,
    code: 'OVER_TX_CAP',
  })
  assert.deepEqual(judgeTx(tx, {now: NOW, balance: 0, achievement: {reward: null, claimed: false}}), {
    ok: false,
    code: 'UNKNOWN_SOURCE',
  })
  assert.equal(parseSettleBatch({txs: [{...tx, evidence: {ids: ['a b']}}]}).ok, false)
  assert.equal(parseSettleBatch({txs: [{...tx, evidence: {ids: []}}]}).ok, false)
})

test('one-click claim splits into batches under the per-tx cap and covers every achievement', () => {
  const items = achievements.ACHIEVEMENTS.map(a => ({id: a.id, yuan: titles.achievementRewardYuan(a.points)}))
  const chunks = chunkAchievementClaims(items)
  assert.ok(chunks.length > 1)
  for (const c of chunks) {
    assert.ok(c.reduce((s, x) => s + x.yuan, 0) <= REWARD_RULES.achievement.maxPerTx)
    assert.ok(c.length <= 200)
  }
  assert.deepEqual(
    chunks.flat().map(x => x.id),
    items.map(x => x.id),
  )
  assert.equal(
    chunks.flat().reduce((s, x) => s + x.yuan, 0),
    titles.ACHIEVEMENT_REWARD_TOTAL,
  )
})

test('spot bounties must name a real viewpoint', () => {
  const real = spots.spots[0].id
  assert.equal(checks.spotKnown(real), true)
  assert.equal(checks.spotKnown('made_up_spot'), false)
  const tx = refId => ({key: 's', kind: 'reward', delta: 100, refId, at: NOW})
  assert.deepEqual(judgeTx(tx('spot_bounty:made_up_spot'), {now: NOW, balance: 0, spotKnown: false}), {
    ok: false,
    code: 'UNKNOWN_SOURCE',
  })
  assert.equal(judgeTx(tx(`spot_bounty:${real}`), {now: NOW, balance: 0, spotKnown: true}).ok, true)
})

test('taxi: the largest fare the client meter can produce stays under the server cap', () => {
  const dir = new URL('../web/src/missions/', import.meta.url)
  const taxis = readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(readFileSync(new URL(f, dir), 'utf8')))
    .filter(m => m.line === 'taxi')
  assert.ok(taxis.length > 0)
  for (const m of taxis)
    for (const first of [true, false]) {
      // 客户端每段（第 1 步起）最多计 1.3 × meterM 米、按 40 km/h 走完的秒数，0.08 元/米 + 0.1 元/秒，合计取整
      let fare = 0
      for (let i = 1; i < m.steps.length; i++) {
        const meters = 1.3 * (m.steps[i].meterM ?? 0)
        fare += (meters * 80) / 1000 + ((meters / (40 / 3.6)) * 6) / 60
      }
      const payout = commerce.computeMissionPayout(m, 1, first, fare)
      assert.ok(
        payout <= missionPayoutCap(m, first),
        `${m.id} first=${first}: ${payout} > ${missionPayoutCap(m, first)}`,
      )
    }
})

test('cards: a round wins or loses at most the server per-tx cap', () => {
  assert.equal(CARDS_ROUND_CAP, REWARD_RULES.cards.maxPerTx)
  assert.equal(capCardsDelta(144_000), CARDS_ROUND_CAP)
  assert.equal(capCardsDelta(-144_000), -CARDS_ROUND_CAP)
  assert.equal(capCardsDelta(-300), -300)
  const round = recordRound(emptyCards(), 'mahjong', CARDS_ROUND_CAP, true, NOW)
  assert.equal(round.delta, CARDS_ROUND_CAP)
  // 服务端：棋牌封顶入账，不再整笔拒收
  const tx = delta => ({key: 'c', kind: 'reward', delta, refId: 'cards:mahjong', at: NOW})
  assert.deepEqual(judgeTx(tx(9_000), {now: NOW, balance: 0}), {ok: true, delta: 5_000})
  assert.deepEqual(judgeTx(tx(4_000), {now: NOW, balance: 0, dayTotal: 28_000}), {ok: true, delta: 2_000})
  assert.deepEqual(judgeTx(tx(4_000), {now: NOW, balance: 0, dayTotal: 30_000}), {ok: false, code: 'OVER_DAY_CAP'})
})

test('drinks staff and traffic duty payouts match the server caps and gaps', () => {
  assert.equal(STAFF_SHIFT_PAY_CAP_YUAN, REWARD_RULES['mission_errand:mixue_staff_shift'].maxPerTx)
  assert.equal(STAFF_SETTLE_GAP_MS, REWARD_RULES['mission_errand:mixue_staff_shift'].minGapMs)
  const store = new MemoryStorage()
  const creditor = {creditReward: req => ({ok: true, code: 'OK', credited: req.amount, balanceAfter: req.amount})}
  const r = settleStaffShiftToWallet('s1', 999, {creditor, storage: store, nowMs: NOW})
  assert.equal(r.creditedYuan, STAFF_SHIFT_PAY_CAP_YUAN)
  assert.ok(readCapCooldownUntilMs(store) >= NOW + STAFF_SETTLE_GAP_MS)

  assert.equal(DUTY_PAYOUT_CAP_YUAN, REWARD_RULES['mission_errand:traffic_duty_jiefang'].maxPerTx)
  assert.equal(dutyPayoutYuan(12_345.6), DUTY_PAYOUT_CAP_YUAN)
  assert.equal(dutyPayoutYuan(88.4), 88)
  assert.equal(noteDutySettled(100, NOW), 100)
  let toast = ''
  assert.equal(
    dutySettleTooSoon(t => {
      toast = t
    }, NOW + 10_000),
    true,
  )
  assert.match(toast, /50 秒/)
  assert.equal(dutySettleTooSoon(undefined, NOW + DUTY_SETTLE_GAP_MS), false)
})
