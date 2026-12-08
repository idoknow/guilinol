// IDOK-934 服务端权威经济端到端：真实 Postgres + 真实 API 处理函数。npm run test:economy-server（需要 docker）
// 覆盖：期初导入、改 localStorage / 伪造请求都不能加服务端余额、米粉/出租/夜赛按客户端算法结算后余额与流水一致、登录时本地存档的钱和物品不入账（IDOK-1117 删除游客合并）、后台查流水与冲正、直升机票扣钱包。
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import pg from 'pg'
import {database} from '../server/postgres.mjs'
import {economyStore, loadMissions} from '../server/economy.mjs'
import {economyStats} from '../server/economy-stats.mjs'
import {missionPayoutCap} from '../lib/economy.ts'
import {helicopterStore} from '../server/helicopter.mjs'
import {ownershipCatalog, ownershipStore} from '../server/ownership.mjs'
import * as catalogModule from '../web/src/game/catalog.ts'
import {onRequest} from '../functions/api/[[path]].ts'
import {hash} from '../lib/auth.ts'
import {fareForTour} from '../lib/helicopter-clock.ts'
import {computeMissionPayout} from '../web/src/game/commerce.ts'

pg.types.setTypeParser(20, Number)
const ORIGIN = 'http://glol.test'
const T0 = Date.now() - 3_600_000

async function withDatabase(run) {
  const password = randomBytes(18).toString('hex')
  const container = execFileSync('docker', ['run', '--rm', '-d', '--label', 'project=idoknow/guilinol', '-p', '127.0.0.1::5432', '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:16-alpine'], {encoding: 'utf8'}).trim()
  let pool
  try {
    const addr = execFileSync('docker', ['port', container, '5432/tcp'], {encoding: 'utf8'}).trim().split('\n')[0]
    for (let wait = 0; wait < 600 && !execFileSync('docker', ['logs', container], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).includes('init process complete'); wait++) await new Promise(r => setTimeout(r, 300))
    pool = new pg.Pool({connectionString: `postgres://postgres:${password}@${addr}/postgres`}); pool.on('error', () => {})
    for (let attempt = 0; ; attempt++) { try { await pool.query('SELECT 1'); break } catch (e) { if (attempt > 200) throw e; await new Promise(r => setTimeout(r, 200)) } }
    await pool.query(`CREATE TABLE users(id text PRIMARY KEY, uid integer, email text NOT NULL DEFAULT '', nickname text NOT NULL DEFAULT '', verified integer NOT NULL DEFAULT 1,
      role text NOT NULL DEFAULT 'user', notify_email integer NOT NULL DEFAULT 0, email_placeholder integer NOT NULL DEFAULT 0, banned_at bigint NOT NULL DEFAULT 0, ban_reason text);
      CREATE TABLE sessions(digest text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), expires bigint NOT NULL);`)
    for (const m of ['003-player-saves', '022-helicopter', '023-helicopter-seat']) await pool.query(await readFile(`deploy/postgres/${m}.sql`, 'utf8'))
    return await run(pool)
  } finally { await pool?.end(); execFileSync('docker', ['stop', '-t', '1', container]) }
}

const save = (money, extra = {}) => ({schemaVersion: 2, money, owned: [], spotsFound: [], missionsDone: [], updatedAt: T0 - 1000, wardrobe: {ownedItemIds: [], ownedPresetIds: []}, economy: {}, ...extra})

test('server-authoritative economy', async () => withDatabase(async pool => {
  // 迁移前已有存档的玩家（A 有存档；B 只有头像行；C 没有存档）
  for (const [id, uid] of [['A', 100001], ['B', 100002], ['C', 100003], ['ADMIN', 100004]]) await pool.query('INSERT INTO users(id,uid,nickname,role) VALUES($1,$2,$1,$3)', [id, uid, id === 'ADMIN' ? 'admin' : 'user'])
  await pool.query('INSERT INTO player_saves(user_id,payload_json,client_updated_at,updated_at) VALUES($1,$2,0,0),($3,$4,0,0)', ['A', JSON.stringify(save(1234)), 'B', JSON.stringify({'glol.avatar.v1': {}})])
  const sql = await readFile('deploy/postgres/040-economy.sql', 'utf8')
  await pool.query(sql); await pool.query(sql) // 可重复执行
  // 迁移按真实时间记期初；测试时钟早一小时，把期初挪到测试时钟之前（期初之前的账会按已处理返回）
  await pool.query("UPDATE player_ledger_txns SET server_at=$1 WHERE kind='opening'", [T0 - 86_400_000])
  assert.deepEqual((await pool.query('SELECT user_id, balance FROM player_wallets ORDER BY user_id')).rows, [{user_id: 'A', balance: 1234}])
  assert.deepEqual((await pool.query("SELECT user_id, kind, delta FROM player_ledger_txns")).rows, [{user_id: 'A', kind: 'opening', delta: 1234}])

  let now = T0
  const store = economyStore(pool, {clock: () => now})
  const env = {DB: database(pool), economy: store, ownership: ownershipStore(pool, ownershipCatalog(catalogModule))}
  const cookies = {}
  for (const id of ['A', 'B', 'C']) { const token = randomBytes(32).toString('hex'); cookies[id] = token; await pool.query('INSERT INTO sessions VALUES($1,$2,$3)', [await hash(token), id, 4_000_000_000]) }
  const call = async (user, method, path, body, headers = {}) => {
    const res = await onRequest({env, request: new Request(ORIGIN + '/api/' + path, {method, headers: {Origin: ORIGIN, Cookie: `glol_session=${cookies[user]}`, 'X-Save-Owner': user, 'Content-Type': 'application/json', ...headers}, body: body === undefined ? undefined : JSON.stringify(body)})})
    return {status: res.status, body: await res.json()}
  }
  const balance = async user => (await call(user, 'GET', 'economy/wallet')).body.balance

  // 1. 改 localStorage：客户端提交一个 99,999,999 元的存档，服务端余额不变，返回的存档也是服务端余额
  const got = await call('A', 'GET', 'me/save')
  assert.equal(got.body.save.money, 1234)
  const put = await call('A', 'PUT', 'me/save', save(99_999_999, {updatedAt: T0}), {'If-Match': `"${got.body.revision}"`})
  assert.equal(put.status, 200); assert.equal(put.body.save.money, 1234)
  assert.equal(JSON.parse((await pool.query("SELECT payload_json FROM player_saves WHERE user_id='A'")).rows[0].payload_json).money, 1234)
  assert.equal(await balance('A'), 1234)

  // 2. 伪造结算请求：未登记来源、超上限、错误种类、批量刷同一观景点、首通重复、瞬间完成任务——都不加钱
  const forged = [
    {key: 'f1', kind: 'reward', delta: 50_000, refId: 'cheat:money', at: now},
    {key: 'f2', kind: 'reward', delta: 999_999, refId: 'fishing:sale', at: now},
    {key: 'f3', kind: 'refund', delta: 500, refId: 'drink:x1', at: now},
    {key: 'f4', kind: 'purchase', delta: 500, refId: 'outfit_item:hat', at: now},
    {key: 'f5', kind: 'reward', delta: 120, refId: 'spot_bounty:elephant', at: now},
    {key: 'f6', kind: 'reward', delta: 120, refId: 'spot_bounty:elephant', at: now},
    {key: 'f7', kind: 'reward', delta: 300, refId: 'mission_first_clear:noodle-01', at: now, evidence: {startedAt: now - 500, finishedAt: now}},
    {key: 'f8', kind: 'reward', delta: 300, refId: 'mission_first_clear:noodle-01', at: now},
    {key: 'f9', kind: 'reward', delta: 100, refId: 'mission_delivery:no-such', at: now, evidence: {startedAt: now - 600_000, finishedAt: now}},
  ]
  const r = await call('A', 'POST', 'economy/settle', {txs: forged})
  assert.equal(r.status, 200)
  assert.deepEqual(r.body.results.map(x => x.status === 'ok' ? 'ok' : x.code), ['UNKNOWN_SOURCE', 'OVER_TX_CAP', 'NO_PURCHASE', 'KIND_MISMATCH', 'ok', 'ALREADY_CLAIMED', 'TOO_FAST', 'BAD_TIME', 'UNKNOWN_SOURCE'])
  assert.equal(r.body.balance, 1234 + 120)
  assert.equal((await call('A', 'POST', 'economy/settle', {txs: [forged[4]]})).body.results[0].status, 'replay')
  assert.equal((await call('A', 'POST', 'economy/settle', {txs: [{...forged[0], kind: 'opening'}]})).status, 400)
  assert.equal((await call('A', 'POST', 'economy/settle', {txs: [forged[0]]}, {Origin: 'http://evil.test'})).status, 403)
  assert.equal((await call('A', 'POST', 'economy/settle', {txs: [forged[0]]}, {'X-Save-Owner': 'B'})).status, 409)
  assert.equal(await balance('A'), 1354)
  assert.equal((await pool.query("SELECT count(*)::int n FROM player_ledger_rejects WHERE user_id='A'")).rows[0].n, 8)

  // 3. 完整跑米粉外卖、出租、夜赛：按客户端算法算赏金并带上开始/结束时间，服务端入账，余额与流水一致
  const missions = loadMissions()
  let expected = 1354, seq = 0
  for (const id of ['noodle-01', 'noodle-01', 'taxi-01', 'race-01']) {
    const m = missions.get(id)
    const first = (await pool.query("SELECT 1 FROM player_ledger_txns WHERE user_id='A' AND ref_id=$1", ['mission_first_clear:' + id])).rowCount === 0
    const startedAt = now; now += 10 * 60_000
    const taxiFare = m.line === 'taxi' ? 1767 * 0.08 + 200 * 0.1 : 0
    const pay = computeMissionPayout(m, 0.95, first, taxiFare, m.line === 'noodle')
    const source = first ? 'mission_first_clear' : m.line === 'noodle' ? 'mission_delivery' : `mission_${m.line}`
    const res = await call('A', 'POST', 'economy/settle', {txs: [{key: `mission:${id}:${++seq}`, kind: 'reward', delta: pay, refId: `${source}:${id}`, at: now, evidence: {startedAt, finishedAt: now}}]})
    assert.equal(res.body.results[0].status, 'ok', `${id}: ${JSON.stringify(res.body.results[0])}`)
    expected += pay
    assert.equal(res.body.balance, expected)
  }
  // 扣款：买衣服、打车、罚款（余额不够罚到 0 由规则保证，这里余额充足）
  now += 1000
  const spend = await call('A', 'POST', 'economy/settle', {txs: [
    {key: 's1', kind: 'purchase', delta: -480, refId: 'outfit_item:hat-01', at: now},
    {key: 's2', kind: 'service', delta: -12, refId: 'taxi:ride', at: now},
    {key: 's3', kind: 'fine', delta: -50, refId: 'traffic_fine', at: now},
  ]})
  expected -= 542
  assert.equal(spend.body.balance, expected)
  const rows = (await pool.query("SELECT delta, balance_after FROM player_ledger_txns WHERE user_id='A' ORDER BY seq")).rows
  assert.equal(rows.reduce((s, x) => s + x.delta, 0), expected, '流水求和 = 余额')
  assert.equal(rows.at(-1).balance_after, expected)
  for (let i = 1; i < rows.length; i++) assert.equal(rows[i].balance_after, rows[i - 1].balance_after + rows[i].delta, `流水第 ${i} 笔余额链`)
  assert.equal(await balance('A'), expected)

  // 4. 没有游客账户（IDOK-1117）：本地存档的钱和物品登录后都不入账，游客合并接口已删除
  // B 只有头像行，按起始资金建钱包；旧客户端还会调的 guest-merge 不存在，余额和流水都不变
  assert.equal(await balance('B'), 200)
  const merge = await call('B', 'POST', 'economy/guest-merge', {money: 1_000_000})
  assert.equal(merge.status, 404, JSON.stringify(merge.body))
  assert.equal(await balance('B'), 200)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM player_ledger_txns WHERE user_id='B' AND kind<>'opening'")).rows[0].n, 0)
  // 新账号第一次登录：伪造 localStorage 余额和衣服、车，上传后余额仍是起始资金，没买过的东西都去掉
  {
    const {OUTFIT_ITEMS_BY_ID, PERSONAL_EBIKE_MODELS, DEFAULT_OWNED_OUTFIT_ITEMS} = catalogModule
    const forgedItem = Object.values(OUTFIT_ITEMS_BY_ID).find(i => !DEFAULT_OWNED_OUTFIT_ITEMS.includes(i.id) && i.price > 0).id
    const forgedModel = Object.keys(PERSONAL_EBIKE_MODELS)[0]
    const bike = {id: 'vf', modelId: forgedModel, purchasedAt: T0, batteryPct: 100, durabilityPct: 100, odometerKm: 0, upgrades: {motorLevel: 3, controllerLevel: 3, batteryLevel: 3}, visual: {}}
    const forgedLocal = save(5_000_000, {updatedAt: T0,
      wardrobe: {ownedItemIds: [...DEFAULT_OWNED_OUTFIT_ITEMS, forgedItem], ownedPresetIds: [], equipped: {top: forgedItem}},
      garage: {activeVehicleId: 'vf', vehicles: {vf: bike}}, owned: [forgedModel]})
    const putC = await call('C', 'PUT', 'me/save', forgedLocal, {'If-Match': '"0"'})
    assert.equal(putC.status, 200, JSON.stringify(putC.body))
    assert.equal(putC.body.save.money, 200)
    assert.ok(!putC.body.save.wardrobe.ownedItemIds.includes(forgedItem))
    assert.deepEqual(Object.keys(putC.body.save.garage.vehicles), [])
    assert.deepEqual(putC.body.save.owned, [])
    assert.equal(await balance('C'), 200)
    assert.deepEqual((await pool.query("SELECT kind, delta FROM player_ledger_txns WHERE user_id='C'")).rows, [{kind: 'opening', delta: 200}])
  }
  // 后面直升机测试要 B 有钱：走后台调整（必须写原因）
  assert.equal((await store.adjust('ADMIN', 'B', 2000, '测试资金')).code, 'OK')

  // 5. 后台：按 uid 查完整流水、冲正一笔、不能重复冲正、调整需写原因
  const ledger = await store.ledger('100001')
  assert.equal(ledger.wallet.balance, expected)
  assert.equal(ledger.txs.length, rows.length)
  assert.equal(ledger.rejects.length, 8)
  const bounty = ledger.txs.find(t => t.refId === 'spot_bounty:elephant')
  const rev = await store.reverse('ADMIN', bounty.txId, '测试冲正')
  assert.equal(rev.code, 'OK'); assert.equal(rev.balance, expected - 120)
  assert.equal((await store.reverse('ADMIN', bounty.txId, 'again')).code, 'ALREADY_REVERSED')
  assert.equal((await store.reverse('ADMIN', rev.txId, 'x')).code, 'IS_REVERSAL')
  assert.equal((await store.adjust('ADMIN', 'A', 10, '')).code, 'NOTE_REQUIRED')
  assert.equal((await store.adjust('ADMIN', 'A', 10, '补偿')).balance, expected - 110)
  assert.ok((await store.ledger('A')).txs.find(t => t.txId === bounty.txId).reversed)
  // IDOK-1130：040 迁移前的旧账本行 server_at 为空，created_at 是秒（INTEGER），换算毫秒不能 int4 溢出；可按昵称查，重名给候选
  await pool.query("INSERT INTO player_ledger_txns(tx_id,user_id,idempotency_key,kind,delta,balance_after,ref_id,created_at,source) VALUES('legacy-1','A','legacy-1','reward',1,1,'',$1,'client')", [Math.floor(T0 / 1000) - 7200])
  const legacy = (await store.ledger('100001', {limit: 500})).txs.find(t => t.txId === 'legacy-1')
  assert.equal(legacy.serverAt, (Math.floor(T0 / 1000) - 7200) * 1000)
  assert.equal((await store.ledger('a')).user.uid, 100001)
  await pool.query("INSERT INTO users(id,uid,nickname) VALUES('D',100005,'Twin'),('E',100006,'twin')")
  assert.deepEqual((await store.ledger('TWIN')).ambiguous.map(u => u.uid), [100005, 100006])
  assert.equal(await store.ledger('nobody'), null)
  // IDOK-1130 全服统计：存量与钱包表一致，创造 - 销毁 + 期初 = 区间内账本净额；实时流水不含期初，after 只返回新的
  {
    const stats = economyStats(pool)
    const o = await stats.overview({from: 0, to: Date.now() + 86_400_000 * 30, bucket: 86_400_000, tz: 480})
    const w = (await pool.query('SELECT count(*)::int n, sum(balance)::bigint s FROM player_wallets')).rows[0]
    assert.equal(o.stock.wallets, w.n); assert.equal(o.stock.total, Number(w.s))
    const net = Number((await pool.query('SELECT sum(delta)::bigint s FROM player_ledger_txns')).rows[0].s)
    assert.equal(o.flow.created - o.flow.destroyed + o.flow.opening, net)
    assert.equal(o.series.reduce((a, r) => a + r.created - r.destroyed + r.opening, 0), net)
    assert.equal(o.sources.created.reduce((a, r) => a + r.amount, 0), o.flow.created)
    assert.equal(o.sources.destroyed.reduce((a, r) => a + r.amount, 0), o.flow.destroyed)
    assert.ok(o.sources.created.some(r => r.cat === 'spot_bounty'))
    assert.ok(o.sources.destroyed.some(r => r.cat === 'reversal' && r.admin))
    assert.equal(o.distribution.reduce((a, r) => a + r.players, 0), w.n)
    assert.equal(o.top[0].balance, o.stock.max)
    assert.equal(o.rejects.reduce((a, r) => a + r.n, 0), 8)
    assert.ok(o.recentRejects.length > 0 && o.recentRejects[0].user.uid)
    for (const r of o.series) assert.equal((r.t + 480 * 60000) % 86_400_000, 0)
    const f = await stats.feed({limit: 5})
    assert.equal(f.txs.length, 5); assert.ok(f.txs.every(t => t.kind !== 'opening' && t.user.uid))
    assert.ok(f.txs[0].seq > f.txs[4].seq)
    assert.equal((await stats.feed({after: f.txs[0].seq})).txs.length, 0)
    assert.equal((await stats.feed({after: f.txs[1].seq})).txs.length, 1)
  }

  // 8. 期初之前记的账（另一台设备上线前的账本随云存档拉过来）按已处理返回，不重复入账；线上 taxi-01 首通 282 元可以入账
  {
    const opened = (await pool.query("SELECT server_at FROM player_ledger_txns WHERE user_id='A' AND kind='opening'")).rows[0].server_at
    const before = await balance('A')
    const old = await call('A', 'POST', 'economy/settle', {txs: [{key: 'pre1', kind: 'reward', delta: 500, refId: 'fishing:sale', at: opened - 60_000}]})
    assert.deepEqual(old.body.results[0], {key: 'pre1', status: 'replay', delta: 0})
    assert.equal(old.body.balance, before)
    const taxi = loadMissions().get('taxi-01')
    assert.ok(missionPayoutCap(taxi, true) >= 282, `taxi-01 cap ${missionPayoutCap(taxi, true)}`)
  }

  // 7. 物品所有权：没买的服装、套装、电动车、改装等级上传后被去掉；买过的（流水里有）和原有的保留
  {
    const {OUTFIT_ITEMS_BY_ID, OUTFIT_PRESETS_BY_ID, PERSONAL_EBIKE_MODELS, DEFAULT_OWNED_OUTFIT_ITEMS} = catalogModule
    const paid = Object.values(OUTFIT_ITEMS_BY_ID).filter(i => !DEFAULT_OWNED_OUTFIT_ITEMS.includes(i.id) && i.price > 0)
    const [bought, forgedItem] = [paid[0].id, paid[1].id]
    const forgedPreset = Object.values(OUTFIT_PRESETS_BY_ID).find(p => !p.defaultOwned).id
    const [model, forgedModel] = Object.keys(PERSONAL_EBIKE_MODELS)
    now += 1000
    const buy = await call('A', 'POST', 'economy/settle', {txs: [
      {key: 'own1', kind: 'purchase', delta: -1, refId: `outfit_item:${bought}`, at: now},
      {key: 'own2', kind: 'purchase', delta: -1, refId: `ebike_model:${model}`, at: now},
      {key: 'own3', kind: 'purchase', delta: -1, refId: 'ebike_upgrade:motor:1', at: now},
    ]})
    assert.ok(buy.body.results.every(r => r.status === 'ok'))
    const before = await call('A', 'GET', 'me/save')
    const bike = (id, modelId, motorLevel) => ({id, modelId, purchasedAt: now, batteryPct: 100, durabilityPct: 100, odometerKm: 0, upgrades: {motorLevel, controllerLevel: 2, batteryLevel: 0}, visual: {}})
    const upload = save(0, {updatedAt: now,
      wardrobe: {ownedItemIds: [...DEFAULT_OWNED_OUTFIT_ITEMS, bought, forgedItem], ownedPresetIds: [forgedPreset], equipped: {top: forgedItem}},
      garage: {activeVehicleId: 'v2', vehicles: {v1: bike('v1', model, 3), v2: bike('v2', forgedModel, 0), v3: bike('v3', model, 0)}},
      owned: [model, forgedModel]})
    const put = await call('A', 'PUT', 'me/save', upload, {'If-Match': `"${before.body.revision}"`})
    assert.equal(put.status, 200, JSON.stringify(put.body))
    const w = put.body.save.wardrobe, g = put.body.save.garage
    assert.ok(w.ownedItemIds.includes(bought))
    assert.ok(!w.ownedItemIds.includes(forgedItem))
    assert.deepEqual(w.ownedPresetIds, [])
    assert.notEqual(w.equipped.top, forgedItem)
    assert.deepEqual(Object.keys(g.vehicles), ['v1'], '只买了一辆，第二辆同车型和没买的车型都去掉')
    assert.deepEqual(g.vehicles.v1.upgrades, {motorLevel: 1, controllerLevel: 0, batteryLevel: 0}, '改装等级不超过买过的')
    assert.equal(g.activeVehicleId, null)
    assert.deepEqual(put.body.save.owned, [model])
    // 承认的物品已经写进云存档，再读仍在
    const again = await call('A', 'GET', 'me/save')
    assert.ok(again.body.save.wardrobe.ownedItemIds.includes(bought))
  }

  // 6. 直升机票从钱包扣：B 的存档只有头像、没有 money，也能按钱包余额买票（先送一次免费首飞，第二次付费）
  await pool.query("UPDATE player_saves SET payload_json=$1 WHERE user_id='B'", [JSON.stringify({'glol.avatar.v1': {}, economy: {helicopterTours: 1}})])
  const heli = helicopterStore(pool, () => now)
  const joined = await heli('B', 'join', {mode: 'low'})
  assert.ok(joined.mine.offered, JSON.stringify(joined))
  const fare = fareForTour(1)
  assert.ok(fare > 0)
  assert.equal(await balance('B'), 2200 - fare)
  assert.equal(JSON.parse((await pool.query("SELECT payload_json FROM player_saves WHERE user_id='B'")).rows[0].payload_json).money, 2200 - fare)
  const heliRow = (await pool.query("SELECT delta, source FROM player_ledger_txns WHERE user_id='B' AND idempotency_key LIKE 'heli:%'")).rows
  assert.deepEqual(heliRow, [{delta: -fare, source: 'helicopter_tour'}])
}))

// IDOK-1147：目录核价、只允许饮品退款、0 元入账占住幂等键、成就按目录和 id 只领一次、观景点 id 校验、
// 直升机未登机退票、经济服务未启用时云存档不收客户端余额。
test('server-authoritative economy: catalog checks, zero-delta idempotency, heli refund, fallback save money', async () => withDatabase(async pool => {
  const {loadEconomyCatalog} = await import('../server/economy-catalog.mjs')
  const {catalog} = await loadEconomyCatalog()
  const {ACHIEVEMENTS} = await import('../web/src/achievements/catalog.ts')
  const {achievementRewardYuan} = await import('../web/src/achievements/titles.ts')
  const {spots} = await import('../web/src/play/spots.ts')
  for (const [id, uid] of [['D', 100011], ['E', 100012], ['F', 100013]]) await pool.query('INSERT INTO users(id,uid,nickname) VALUES($1,$2,$1)', [id, uid])
  await pool.query(await readFile('deploy/postgres/040-economy.sql', 'utf8'))
  await pool.query('INSERT INTO player_saves(user_id,payload_json,client_updated_at,updated_at) VALUES($1,$2,0,0)', ['F', JSON.stringify(save(500, {economy: {helicopterTours: 1}}))])
  let now = Date.now() - 60_000
  const store = economyStore(pool, {clock: () => now, catalog})
  for (const user of ['D', 'E', 'F']) await store.wallet(user) // 期初在测试交易之前
  now = Date.now()
  const at = () => now - 1000
  const settle = async (user, txs) => (await store.settle(user, txs.map(t => ({at: at(), ...t})))).results.map(r => r.status === 'rejected' ? r.code : `${r.status}:${r.delta}`)

  // 购买核价：少付拒绝，按目录价通过；目录外商品拒绝；不核价的饮品照常
  const item = Object.values(catalogModule.OUTFIT_ITEMS_BY_ID).find(i => i.price > 0 && i.price <= 150)
  assert.deepEqual(await settle('D', [
    {key: 'p1', kind: 'purchase', delta: -1, refId: `outfit_item:${item.id}`},
    {key: 'p2', kind: 'purchase', delta: -item.price, refId: `outfit_item:${item.id}`},
    {key: 'p3', kind: 'purchase', delta: -1, refId: 'outfit_item:not_in_catalog'},
    {key: 'p4', kind: 'purchase', delta: -10, refId: 'drink:milk_teax1'},
  ]), ['PRICE_MISMATCH', `ok:${-item.price}`, 'UNKNOWN_ITEM', 'ok:-10'])
  // 退款：衣服不能退，饮品能退
  assert.deepEqual(await settle('D', [
    {key: 'r1', kind: 'refund', delta: item.price, refId: `outfit_item:${item.id}`},
    {key: 'r2', kind: 'refund', delta: 10, refId: 'drink:milk_teax1'},
  ]), ['NO_PURCHASE', 'ok:10'])

  // 0 元入账（余额为 0 时的罚款）也占住幂等键：同一笔再交只会 replay
  const all = await store.wallet('D')
  assert.deepEqual(await settle('D', [{key: 'f1', kind: 'fine', delta: -all.balance, refId: 'drone_repair:x'}]), [`ok:${-all.balance}`])
  assert.deepEqual(await settle('D', [{key: 'f2', kind: 'fine', delta: -50, refId: 'drone_repair:x'}]), ['ok:0'])
  assert.deepEqual(await settle('D', [{key: 'f2', kind: 'fine', delta: -50, refId: 'drone_repair:x'}]), ['replay:0'])
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM player_ledger_txns WHERE user_id='D' AND idempotency_key='f2'")).rows[0].n, 1)

  // 成就：按目录金额、只领一次；一键领取带 id，领过的不能再单领；不在目录里的拒绝
  const [a1, a2, a3] = ACHIEVEMENTS
  const yuan = a => achievementRewardYuan(a.points)
  assert.deepEqual(await settle('E', [
    {key: 'a1', kind: 'reward', delta: yuan(a1), refId: `achievement:${a1.id}`, evidence: {ids: [a1.id]}},
    {key: 'a1b', kind: 'reward', delta: yuan(a1), refId: `achievement:${a1.id}`, evidence: {ids: [a1.id]}},
    {key: 'a2', kind: 'reward', delta: yuan(a2) + yuan(a3) + 1, refId: 'achievement:batch:2', evidence: {ids: [a2.id, a3.id]}},
    {key: 'a3', kind: 'reward', delta: yuan(a2) + yuan(a3), refId: 'achievement:batch:2', evidence: {ids: [a2.id, a3.id]}},
    {key: 'a4', kind: 'reward', delta: yuan(a3), refId: `achievement:${a3.id}`},
    {key: 'a5', kind: 'reward', delta: 100, refId: 'achievement:not_an_achievement'},
    {key: 'a6', kind: 'reward', delta: 100, refId: 'achievement:verify_fund'},
  ]), [`ok:${yuan(a1)}`, 'ALREADY_CLAIMED', 'OVER_TX_CAP', `ok:${yuan(a2) + yuan(a3)}`, 'ALREADY_CLAIMED', 'UNKNOWN_SOURCE', 'UNKNOWN_SOURCE'])
  // 观景点：编造的 id 拒绝，真实的照发
  assert.deepEqual(await settle('E', [
    {key: 's1', kind: 'reward', delta: 100, refId: 'spot_bounty:made_up'},
    {key: 's2', kind: 'reward', delta: 100, refId: `spot_bounty:${spots[0].id}`},
  ]), ['UNKNOWN_SOURCE', 'ok:100'])

  // 直升机：分配座位就扣票，没登机就离队全额退回
  const heli = helicopterStore(pool, () => now)
  const joined = await heli('F', 'join', {mode: 'low'})
  assert.equal(joined.mine.offered, true)
  const fare = fareForTour(1)
  const before = (await store.wallet('F')).balance
  assert.equal(before, 500 - fare)
  await heli('F', 'leave', {ticket: joined.mine.ticket})
  assert.equal((await store.wallet('F')).balance, 500)
  const rows = (await pool.query("SELECT kind, delta FROM player_ledger_txns WHERE user_id='F' AND ref_id='helicopter_tour:ticket' ORDER BY seq")).rows
  assert.deepEqual(rows, [{kind: 'purchase', delta: -fare}, {kind: 'refund', delta: fare}])
  // 超时也退：再排一次，60 秒不确认
  const again = await heli('F', 'join', {mode: 'low'})
  assert.equal(again.mine.offered, true)
  now += 61_000
  await heli('F', 'ping')
  assert.equal((await store.wallet('F')).balance, 500)
  // 客户端不能自己退直升机票
  assert.deepEqual(await settle('F', [{key: 'hr', kind: 'refund', delta: fare, refId: 'helicopter_tour:ticket'}]), ['NO_PURCHASE'])

  // 经济服务未启用时：云存档不收客户端上传的余额
  const token = randomBytes(32).toString('hex')
  await pool.query('INSERT INTO sessions VALUES($1,$2,$3)', [await hash(token), 'F', 4_000_000_000])
  const noEconomy = {DB: database(pool)}
  const call = async (method, body, headers = {}) => {
    const res = await onRequest({env: noEconomy, request: new Request(`${ORIGIN}/api/me/save`, {method, headers: {Origin: ORIGIN, Cookie: `glol_session=${token}`, 'X-Save-Owner': 'F', 'Content-Type': 'application/json', ...headers}, body: body === undefined ? undefined : JSON.stringify(body)})})
    return {status: res.status, body: await res.json()}
  }
  const cur = await call('GET')
  const stored = cur.body.save.money
  const tours = cur.body.save.economy.helicopterTours
  const up = await call('PUT', save(99_999_999, {updatedAt: Date.now() + 5000, economy: {helicopterTours: tours}}), {'If-Match': `"${cur.body.revision}"`})
  assert.equal(up.status, 200)
  assert.equal(up.body.save.money, stored)
}))

test('server-authoritative economy: guards hook rejects with a code, keeps the detail, and fails open', async () => withDatabase(async pool => {
  const {worldRejects} = await import('../server/world-admin.mjs')
  await pool.query('INSERT INTO users(id,uid,nickname) VALUES($1,$2,$1)', ['G', 100021])
  await pool.query(await readFile('deploy/postgres/040-economy.sql', 'utf8'))
  let now = Date.now() - 60_000
  const seen = []
  const guards = [
    async ({tx, user, client}) => {
      seen.push({user, refId: tx.refId, hasClient: typeof client?.query === 'function', world: tx.evidence?.world ?? null})
      return tx.refId === 'fishing:night' ? {code: 'WORLD_HOUR', detail: {id: 'fish_night', hour: 13.5}} : null
    },
    async ({tx}) => { if (tx.refId === 'fishing:boom') throw new Error('guard bug'); return null },
  ]
  // 042 迁移前：没有 detail 列，照常拒绝
  const before = economyStore(pool, {clock: () => now, guards})
  await before.wallet('G')
  now = Date.now()
  const settle = async (store, txs) => (await store.settle('G', txs.map(t => ({at: now - 1000, kind: 'reward', delta: 10, ...t})))).results.map(r => r.status === 'rejected' ? r.code : r.status)
  assert.deepEqual(await settle(before, [{key: 'g1', refId: 'fishing:night'}, {key: 'g2', refId: 'fishing:boom'}, {key: 'g3', refId: 'fishing:sale'}]), ['WORLD_HOUR', 'ok', 'ok'])
  assert.ok(seen.every(s => s.user === 'G' && s.hasClient))
  // 042 迁移后：拒绝记录带 detail，后台「时间与天气」页能查到
  for (let i = 0; i < 2; i++) await pool.query(await readFile('deploy/postgres/042-ledger-reject-detail.sql', 'utf8'))
  const {createEconomy} = await import('../server/economy.mjs')
  const after = await createEconomy(pool, {clock: () => now, guards})
  assert.deepEqual(await settle(after, [{key: 'g4', refId: 'fishing:night', evidence: {world: [{id: 'fish_night', ms: now}]}}]), ['WORLD_HOUR'])
  assert.deepEqual(seen.at(-1).world, [{id: 'fish_night', ms: now}])
  const rows = (await pool.query("SELECT idempotency_key, code, detail FROM player_ledger_rejects WHERE user_id='G' ORDER BY id")).rows
  assert.deepEqual(rows.map(r => [r.idempotency_key, r.code, r.detail]), [['g1', 'WORLD_HOUR', null], ['g4', 'WORLD_HOUR', {id: 'fish_night', hour: 13.5}]])
  const rejects = await worldRejects(pool)
  assert.equal(rejects.day, 2)
  assert.equal(rejects.users, 1)
  assert.equal(rejects.recent[0].uid, 100021)
  assert.deepEqual(rejects.recent[0].detail, {id: 'fish_night', hour: 13.5})
}))
