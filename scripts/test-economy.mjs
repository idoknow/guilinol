// IDOK-934 服务端权威经济：lib/economy.ts 的结算规则。npm run test:economy
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync, readdirSync} from 'node:fs'
import {
  ECONOMY_MAX_MONEY, ECONOMY_START_MONEY, SETTLE_BATCH_MAX,
  gapReadyCount, judgeTx, missionMinDurationMs, missionPayoutCap, openingBalance, parseSettleBatch, rewardRuleFor, settleSafeId, shanghaiDay,
} from '../lib/economy.ts'
import {computeMissionPayout} from '../web/src/game/commerce.ts'

const MDIR = new URL('../web/src/missions/', import.meta.url)
const missions = readdirSync(MDIR).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(new URL(f, MDIR), 'utf8')))
const NOW = 1_800_000_000_000
const tx = (over = {}) => ({key: 'k1', kind: 'reward', delta: 100, refId: 'fishing:sale', at: NOW, ...over})

test('parseSettleBatch accepts well-formed batches and rejects malformed ones', () => {
  const ok = parseSettleBatch({txs: [tx(), tx({key: 'k2', kind: 'purchase', delta: -5, refId: 'outfit_item:hat-01', evidence: {startedAt: 1, finishedAt: 2}})]})
  assert.equal(ok.ok, true)
  assert.equal(ok.txs.length, 2)
  for (const [body, reason] of [
    [null, 'not_batch'], [{txs: []}, 'batch_size'], [{txs: Array.from({length: SETTLE_BATCH_MAX + 1}, (_, i) => tx({key: 'k' + i}))}, 'batch_size'],
    [{txs: [tx(), tx()]}, 'key'], [{txs: [tx({kind: 'opening'})]}, 'kind'], [{txs: [tx({kind: 'adjust'})]}, 'kind'],
    [{txs: [tx({delta: 1.5})]}, 'delta'], [{txs: [tx({delta: 0})]}, 'delta'], [{txs: [tx({refId: 'a b'})]}, 'ref'],
    [{txs: [tx({at: 'now'})]}, 'at'], [{txs: [tx({evidence: {startedAt: 'x'}})]}, 'evidence'],
  ]) assert.deepEqual(parseSettleBatch(body), {ok: false, reason})
})

test('spending is accepted up to the balance; fines clamp to zero', () => {
  assert.deepEqual(judgeTx(tx({kind: 'purchase', delta: -50}), {now: NOW, balance: 80}), {ok: true, delta: -50})
  assert.deepEqual(judgeTx(tx({kind: 'purchase', delta: -90}), {now: NOW, balance: 80}), {ok: false, code: 'INSUFFICIENT_FUNDS'})
  assert.deepEqual(judgeTx(tx({kind: 'service', delta: -90}), {now: NOW, balance: 80}), {ok: false, code: 'INSUFFICIENT_FUNDS'})
  assert.deepEqual(judgeTx(tx({kind: 'fine', delta: -90}), {now: NOW, balance: 80}), {ok: true, delta: -80})
  assert.deepEqual(judgeTx(tx({kind: 'purchase', delta: 50}), {now: NOW, balance: 80}), {ok: false, code: 'KIND_MISMATCH'})
  assert.deepEqual(judgeTx(tx({kind: 'reward', delta: -5}), {now: NOW, balance: 80}), {ok: false, code: 'KIND_MISMATCH'})
})

test('transactions far in the past or future are refused', () => {
  assert.equal(judgeTx(tx({at: NOW + 10 * 60_000}), {now: NOW, balance: 0}).code, 'BAD_TIME')
  assert.equal(judgeTx(tx({at: NOW - 8 * 86_400_000}), {now: NOW, balance: 0}).code, 'BAD_TIME')
})

test('unknown reward sources cannot mint money', () => {
  for (const refId of ['cheat:free', 'opening', 'mission_delivery:no-such-mission', 'bus:route:1'])
    assert.deepEqual(judgeTx(tx({refId}), {now: NOW, balance: 0}), {ok: false, code: 'UNKNOWN_SOURCE'})
})

test('debug / verify funding refs are rejected unless the server opts in', () => {
  for (const refId of ['cards:debug', 'achievement:verify_fund', 'fishing:debug:x'])
    assert.deepEqual(judgeTx(tx({refId, delta: 100}), {now: NOW, balance: 0}), {ok: false, code: 'UNKNOWN_SOURCE'})
  assert.equal(judgeTx(tx({refId: 'cards:debug', delta: 100}), {now: NOW, balance: 0, allowDebug: true}).ok, true)
  assert.equal(judgeTx(tx({refId: 'cards:doudizhu', delta: 100}), {now: NOW, balance: 0}).ok, true)
})

test('generic reward rules: per-tx cap, daily cap, gap, once', () => {
  assert.equal(judgeTx(tx({delta: 3_001}), {now: NOW, balance: 0}).code, 'OVER_TX_CAP')
  assert.equal(judgeTx(tx({delta: 3_000}), {now: NOW, balance: 0, dayTotal: 18_000}).code, 'OVER_DAY_CAP')
  assert.equal(judgeTx(tx({delta: 2_000}), {now: NOW, balance: 0, dayTotal: 18_000}).ok, true)
  const comp = tx({refId: 'shared_ebike_compensation:bike-1', delta: 200})
  assert.equal(judgeTx(comp, {now: NOW, balance: 0, lastAt: NOW - 60_000}).code, 'TOO_SOON')
  assert.equal(judgeTx(comp, {now: NOW, balance: 0, lastAt: NOW - 11 * 60_000}).ok, true)
  const spot = tx({refId: 'spot_bounty:elephant', delta: 120})
  assert.equal(judgeTx(spot, {now: NOW, balance: 0, claimedBefore: true}).code, 'ALREADY_CLAIMED')
  assert.equal(judgeTx({...spot, delta: 121}, {now: NOW, balance: 0}).code, 'OVER_TX_CAP')
  assert.equal(rewardRuleFor('mission_errand:mixue_staff_shift').maxPerTx, 180)
  assert.equal(judgeTx(tx({refId: 'mission_errand:mixue_staff_shift', delta: 181}), {now: NOW, balance: 0}).code, 'OVER_TX_CAP')
  // 私有规则可以收紧
  assert.equal(judgeTx(tx({delta: 100}), {now: NOW, balance: 0, rules: {fishing: {maxPerTx: 50, maxPerDay: 50}}}).code, 'OVER_TX_CAP')
})

test('balance never exceeds the money ceiling', () => {
  assert.deepEqual(judgeTx(tx({delta: 500}), {now: NOW, balance: ECONOMY_MAX_MONEY - 10}), {ok: true, delta: 10})
})

test('refunds are bounded by what was charged for the same ref', () => {
  const refund = tx({kind: 'refund', refId: 'drink:milk-tea x2', delta: 30})
  assert.equal(parseSettleBatch({txs: [refund]}).ok, false)
  const ok = tx({kind: 'refund', refId: 'drink:milk-teax2', delta: 30})
  assert.equal(judgeTx(ok, {now: NOW, balance: 0}).code, 'NO_PURCHASE')
  assert.equal(judgeTx(ok, {now: NOW, balance: 0, refundable: 20}).code, 'OVER_TX_CAP')
  assert.deepEqual(judgeTx(ok, {now: NOW, balance: 0, refundable: 30}), {ok: true, delta: 30})
})

test('mission payout cap covers every legitimate client payout', () => {
  assert.ok(missions.length >= 10)
  for (const m of missions) for (const first of [true, false]) {
    const cap = missionPayoutCap(m, first)
    // 与 web/src/game/missions.ts 一致：每段里程最多 1.3 × meterM，时间最多这段里程按 40 km/h 的秒数
    const taxiMax = m.line === 'taxi' ? m.steps.reduce((s, st) => { const meters = 1.3 * (st.meterM ?? 0); return s + meters * 0.08 + meters / (40 / 3.6) * 0.1 }, 0) : 0
    for (const soup of [0, 0.5, 0.95, 1]) for (const rider of [false, true]) {
      const pay = computeMissionPayout(m, soup, first, taxiMax, rider)
      assert.ok(pay <= cap, `${m.id} first=${first} soup=${soup} rider=${rider}: ${pay} > ${cap}`)
    }
  }
})

test('mission rewards need plausible timing and first clear only once', () => {
  const m = missions.find(x => x.id === 'noodle-01')
  const min = missionMinDurationMs(m)
  assert.ok(min > 5_000, `noodle-01 min ${min}`)
  const reward = (over = {}) => tx({refId: 'mission_first_clear:noodle-01', delta: 300, evidence: {startedAt: NOW - 120_000, finishedAt: NOW}, ...over})
  assert.deepEqual(judgeTx(reward(), {now: NOW, balance: 0, mission: m}), {ok: true, delta: 300})
  assert.equal(judgeTx(reward(), {now: NOW, balance: 0, mission: m, firstClearClaimed: true}).code, 'ALREADY_CLAIMED')
  assert.equal(judgeTx(reward({delta: missionPayoutCap(m, true) + 1}), {now: NOW, balance: 0, mission: m}).code, 'OVER_TX_CAP')
  assert.equal(judgeTx(reward({evidence: undefined}), {now: NOW, balance: 0, mission: m}).code, 'BAD_TIME')
  assert.equal(judgeTx(reward({evidence: {startedAt: NOW - 1000, finishedAt: NOW}}), {now: NOW, balance: 0, mission: m}).code, 'TOO_FAST')
  const repeat = reward({refId: 'mission_delivery:noodle-01', delta: 100})
  assert.equal(judgeTx(repeat, {now: NOW, balance: 0, mission: m, lastAt: NOW - 1000}).code, 'TOO_SOON')
  assert.equal(judgeTx(repeat, {now: NOW, balance: 0, mission: m, lastAt: NOW - 600_000}).ok, true)
})

test('no guest merge: local money never becomes server credit (IDOK-1117)', async () => {
  const lib = await import('../lib/economy.ts')
  assert.equal('guestMergeCredit' in lib, false)
  assert.equal('GUEST_MERGE_CAP' in lib, false)
  // 期初只看云存档；没有云存档的新账号一律起始资金，本地存档里的钱不参与
  assert.equal(openingBalance(null), ECONOMY_START_MONEY)
  assert.equal(openingBalance({'glol.avatar.v1': {}}), ECONOMY_START_MONEY)
})

test('opening balance clamps existing cloud saves', () => {
  assert.equal(openingBalance({money: 1234}), 1234)
  assert.equal(openingBalance({money: -5}), 0)
  assert.equal(openingBalance({money: 1e12}), ECONOMY_MAX_MONEY)
  assert.equal(openingBalance({avatar: {}}), ECONOMY_START_MONEY)
  assert.equal(openingBalance(null), ECONOMY_START_MONEY)
})

test('daily buckets follow Beijing time', () => {
  const midnightCst = Date.UTC(2026, 11, 5, 16, 0, 0)
  assert.equal(shanghaiDay(midnightCst - 1) + 1, shanghaiDay(midnightCst))
})

test('settleEconomy submits ledger keys that carry coordinates (shared e-bike unlock) instead of dropping them', async () => {
  assert.equal(settleSafeId('shared_ride:shared_unlock_mx1_ab12_1_1234,-567', 160), 'shared_ride:shared_unlock_mx1_ab12_1_1234_-567')
  assert.equal(settleSafeId('taxi:ride', 120), 'taxi:ride')
  const store = new Map()
  globalThis.localStorage = {getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)}
  const {settleEconomy} = await import('../web/src/game/economy-sync.ts')
  const {SAVE_STORAGE_KEY} = await import('../web/src/game/save.ts')
  const ringKey = 'shared_ride:shared_unlock_mx1_ab12_1_1234,-567'
  store.set(SAVE_STORAGE_KEY, JSON.stringify({economy: {txHistoryRing: [{idempotencyKey: ringKey, kind: 'fine', delta: -2, refId: 'shared_ebike_ride', at: Date.now()}]}}))
  store.set('glol.economy.acked.u1', '[]')
  const posted = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (_path, init) => {
    posted.push(JSON.parse(init.body))
    return new Response(JSON.stringify({results: []}), {status: 200})
  }
  try {
    assert.equal(await settleEconomy('u1', {}, new AbortController().signal), 'settled')
  } finally {
    globalThis.fetch = realFetch
  }
  assert.equal(posted.length, 1)
  assert.equal(posted[0].txs[0].key, 'shared_ride:shared_unlock_mx1_ab12_1_1234_-567')
  assert.equal(posted[0].txs[0].delta, -2)
  assert.deepEqual(JSON.parse(store.get('glol.economy.acked.u1')), [ringKey], 'acked under the original ledger key, so it is not resubmitted')
})

test('parseSettleBatch: world witnesses (联机时辰/天气见证) are parsed strictly', () => {
  const ok = parseSettleBatch({txs: [tx({refId: 'achievement:photo_rain', evidence: {ids: ['photo_rain'], world: [{id: 'photo_rain', ms: NOW, r: '101300517', w: 'rain'}, {id: 'photo_rain', ms: NOW - 1}]}})]})
  assert.ok(ok.ok)
  assert.deepEqual(ok.txs[0].evidence.world, [{id: 'photo_rain', ms: NOW, r: '101300517', w: 'rain'}, {id: 'photo_rain', ms: NOW - 1}])
  for (const world of [[], [{id: 'x', ms: 1.5}], [{id: 'x', ms: NOW, r: 'qixing'}], [{id: 'x', ms: NOW, w: 'snow'}], 'nope',
    Array.from({length: 65}, () => ({id: 'x', ms: NOW}))]) {
    assert.equal(parseSettleBatch({txs: [tx({evidence: {world}})]}).ok, false, JSON.stringify(world).slice(0, 40))
  }
})

test('gapReadyCount: 同一来源的奖励没到最短间隔，它和后面的交易都留到下一轮', () => {
  const stall = {kind: 'reward', refId: 'mission_errand:stall_suanye'}
  const fine = {kind: 'fine', refId: 'shared_ebike_ride'}
  const sent = new Map()
  assert.equal(gapReadyCount([stall, fine, stall, fine], sent, 1_000_000), 2, '同一批第二笔结算和它后面的都等')
  assert.equal(sent.get('mission_errand:stall_suanye'), 1_000_000)
  assert.equal(gapReadyCount([stall, fine], sent, 1_020_000), 0, '离上次提交不到 30 s + 余量')
  assert.equal(gapReadyCount([stall, fine], sent, 1_032_000), 2)
  assert.equal(gapReadyCount([fine, {kind: 'reward', refId: 'mission_errand:stall_bbq'}, fine], new Map(), 0), 3, '不同来源、扣款不排队')
})

test('settleEconomy: 摆摊结算被判太快不标已处理，过了间隔再交；同一批第二笔先不交', async () => {
  const store = new Map()
  globalThis.localStorage = {getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)}
  const {settleEconomy} = await import('../web/src/game/economy-sync.ts')
  const {SAVE_STORAGE_KEY} = await import('../web/src/game/save.ts')
  const at = Date.now()
  const ring = [
    {idempotencyKey: 'stall:suanye:box:0:1:300', kind: 'reward', delta: 300, refId: 'mission_errand:stall_luosifen', at},
    {idempotencyKey: 'fine-a', kind: 'fine', delta: -2, refId: 'shared_ebike_ride', at: at + 1},
    {idempotencyKey: 'stall:suanye:box:300:2:80', kind: 'reward', delta: 80, refId: 'mission_errand:stall_luosifen', at: at + 2},
  ]
  store.set(SAVE_STORAGE_KEY, JSON.stringify({economy: {txHistoryRing: ring}}))
  store.set('glol.economy.acked.u2', '[]')
  const posted = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (_path, init) => {
    const body = JSON.parse(init.body)
    posted.push(body)
    // 服务端：这个来源上一笔刚入过账（另一台设备），第一笔判太快
    return new Response(JSON.stringify({results: body.txs.map(tx => (tx.delta === 300 ? {key: tx.key, status: 'rejected', code: 'TOO_SOON'} : {key: tx.key, status: 'ok'}))}), {status: 200})
  }
  try {
    assert.equal(await settleEconomy('u2', {}, new AbortController().signal), 'settled')
    assert.deepEqual(posted[0].txs.map(tx => tx.key), ['stall:suanye:box:0:1:300', 'fine-a'], '第二笔结算和它后面的留到下一轮')
    assert.deepEqual(JSON.parse(store.get('glol.economy.acked.u2')), ['fine-a'], '太快的那笔不标已处理')
    assert.equal(await settleEconomy('u2', {}, new AbortController().signal), 'idle', '间隔没到不再提交')
    assert.equal(posted.length, 1)
  } finally {
    globalThis.fetch = realFetch
  }
})
