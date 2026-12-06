// IDOK-1115 电动车外观「已拥有」按购买记录判定：npm run test:ebike-visual-ownership
// 覆盖：买鬼火 → 买霓虹 → 再点鬼火不扣钱且装上；旧档按当前外观 / 本地流水回填；
// G 键可切换预设只含素车 + 已拥有套装；云存档上传的服务端所有权过滤。
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {enforceOwnership, ownershipCatalog} from '../server/ownership.mjs'

const dir = await mkdtemp(join(tmpdir(), 'glol-visual-own-'))
const memoryStorage = () => {
  const map = new Map()
  return {getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k)}
}
let passed = 0
const test = async (name, fn) => { await fn(); passed++; console.log(`  ok   ${name}`) }

try {
  await Promise.all([
    build({entryPoints: ['web/src/game/index.ts'], outfile: join(dir, 'game.mjs'), bundle: true, format: 'esm', platform: 'node', logLevel: 'silent'}),
    build({entryPoints: ['web/src/walk/ebike-fx.ts'], outfile: join(dir, 'fx.mjs'), bundle: true, format: 'esm', platform: 'node', logLevel: 'silent'}),
  ])
  const game = await import(pathToFileURL(join(dir, 'game.mjs')).href)
  const fx = await import(pathToFileURL(join(dir, 'fx.mjs')).href)
  const fresh = (raw) => {
    const store = memoryStorage()
    if (raw) store.setItem('glol.save.v1', JSON.stringify(raw))
    game.setSaveStorageForTest(store)
    game._resetGameStateForTest()
    return game.loadLocalSave(store)
  }
  let n = 0
  const buy = (itemType, itemId, targetVehicleId) => game.executePurchase({
    shopId: 'shop_shizijie_ebike', itemType, itemId, targetVehicleId,
    expectedPrice: game.quotePurchasePrice(itemType, itemId, targetVehicleId), idempotencyKey: `k${++n}`,
  })
  const vehicle = id => game.getState().garage.vehicles[id]

  await test('买鬼火 → 买霓虹 → 再点鬼火：不扣钱并装上鬼火', () => {
    fresh()
    game.creditReward({source: 'mission_delivery', refId: 'fund', amount: 20000, idempotencyKey: 'fund'})
    const bike = buy('ebike_model', 'xiangshan_gt')
    assert.equal(bike.code, 'OK')
    const id = bike.createdVehicleId
    const factory = game.defaultOwnedVisualIds('xiangshan_gt')
    assert.deepEqual(vehicle(id).ownedVisualIds, factory)
    assert(!factory.includes('visual:ghostfire') && !factory.includes('visual:neon'))
    const g1 = buy('ebike_visual', 'visual:ghostfire', id)
    assert.equal(g1.code, 'OK'); assert.equal(g1.charged, 520)
    const neon = buy('ebike_visual', 'visual:neon', id)
    assert.equal(neon.code, 'OK'); assert.equal(neon.charged, 380)
    assert.equal(vehicle(id).visual.preset, 'neon')
    const money = game.getState().money
    const g2 = buy('ebike_visual', 'visual:ghostfire', id)
    assert.equal(g2.ok, true); assert.equal(g2.code, 'ALREADY_OWNED'); assert.equal(g2.charged, 0)
    assert.equal(game.getState().money, money)
    assert.equal(vehicle(id).visual.preset, 'ghostfire')
    assert.equal(vehicle(id).visual.underglowColor, 0xffc53d)
    assert.deepEqual(new Set(vehicle(id).ownedVisualIds), new Set([...factory, 'visual:ghostfire', 'visual:neon']))
    // 已在用：再点仍不扣钱
    assert.equal(buy('ebike_visual', 'visual:ghostfire', id).charged, 0)
    // 写盘后重新加载仍算已拥有
    const reloaded = game.loadLocalSave()
    assert.deepEqual(new Set(reloaded.save.garage.vehicles[id].ownedVisualIds), new Set([...factory, 'visual:ghostfire', 'visual:neon']))
    assert.equal(reloaded.save.garage.vehicles[id].visual.preset, 'ghostfire')
  })

  const legacyVehicle = (visual) => ({
    id: 'ebike_old', modelId: 'xiangshan_gt', purchasedAt: 1, batteryPct: 100, durabilityPct: 100, odometerKm: 0,
    upgrades: {motorLevel: 0, controllerLevel: 0, batteryLevel: 0}, visual,
  })
  const base = game.createDefaultVisualForModel('xiangshan_gt')
  const factory = game.defaultOwnedVisualIds('xiangshan_gt')

  await test('旧档 visual=ghostfire、无 ownedVisualIds：加载后鬼火算已拥有', () => {
    const ghost = {...base, preset: 'ghostfire', underglow: true, underglowColor: 0xffc53d, angelEye: true, goldShock: true, tailWing: true}
    const res = fresh({schemaVersion: 2, money: 100, updatedAt: 1, garage: {activeVehicleId: 'ebike_old', vehicles: {ebike_old: legacyVehicle(ghost)}}})
    const v = res.save.garage.vehicles.ebike_old
    assert(v.ownedVisualIds.includes('visual:ghostfire'))
    assert(!v.ownedVisualIds.includes('visual:neon'))
    assert.deepEqual(game.ownedEbikePresets(v.ownedVisualIds), ['stock', 'ghostfire'])
  })

  await test('旧档按本地流水回填：买过鬼火后又换成霓虹的车，鬼火仍算已拥有', () => {
    const neonVis = {...base, preset: 'neon', underglow: true, underglowColor: 0x20d6c1}
    const tx = (k, refId, delta) => ({txId: k, idempotencyKey: k, kind: 'purchase', delta, balanceAfter: 0, refId, at: 1})
    const res = fresh({schemaVersion: 2, money: 100, updatedAt: 1,
      garage: {activeVehicleId: 'ebike_old', vehicles: {ebike_old: legacyVehicle(neonVis)}},
      economy: {txHistoryRing: [tx('a', 'ebike_visual:visual:ghostfire', -520), tx('b', 'ebike_visual:visual:neon', -380)]}})
    const v = res.save.garage.vehicles.ebike_old
    assert.deepEqual(new Set(v.ownedVisualIds), new Set([...factory, 'visual:ghostfire', 'visual:neon']))
    // 已有字段的新档不再回填（只保留出厂自带）
    const res2 = fresh({...res.save, garage: {activeVehicleId: 'ebike_old', vehicles: {ebike_old: {...v, ownedVisualIds: []}}}})
    assert.deepEqual(res2.save.garage.vehicles.ebike_old.ownedVisualIds, factory)
  })

  await test('G 键：未购套装只有素车；买了鬼火在 素车/鬼火 间循环；共享车不能切', () => {
    assert.deepEqual(game.ownedEbikePresets([]), ['stock'])
    const c = fx.createEbikeFxController()
    c.setVehicleType('normal')
    const none = game.ownedEbikePresets([])
    assert.equal(c.cycleModPreset(none), 'stock')
    assert.equal(c.cycleModPreset(none), 'stock')
    const ghost = game.ownedEbikePresets(['visual:ghostfire'])
    assert.equal(c.cycleModPreset(ghost), 'ghostfire')
    assert.equal(c.cycleModPreset(ghost), 'stock')
    assert.equal(c.cycleModPreset(ghost), 'ghostfire')
    const both = game.ownedEbikePresets(['visual:neon', 'visual:ghostfire'])
    assert.deepEqual([c.cycleModPreset(both), c.cycleModPreset(both), c.cycleModPreset(both)], ['neon', 'stock', 'ghostfire'])
    c.setVehicleType('shared')
    assert.equal(c.cycleModPreset(both), 'stock')
  })

  await test('服务端：新出现的外观要有 ebike_visual 流水；旧车按当时外观和流水回填', () => {
    const cat = ownershipCatalog(game)
    const ghostVis = {...base, preset: 'ghostfire', underglow: true, underglowColor: 0xffc53d, angelEye: true, goldShock: true, tailWing: true}
    const prev = {garage: {activeVehicleId: 'ebike_old', vehicles: {ebike_old: legacyVehicle(ghostVis)}}}
    // 旧车（库里无字段）：承认当时外观里的鬼火；霓虹无流水被去掉；流水里的尾喉补登
    const next = {garage: {activeVehicleId: 'ebike_old', vehicles: {ebike_old: {...legacyVehicle(ghostVis), ownedVisualIds: ['visual:ghostfire', 'visual:neon']}}}}
    const r1 = enforceOwnership(prev, next, ['ebike_visual:visual:exhaust'], cat)
    assert.deepEqual(r1.save.garage.vehicles.ebike_old.ownedVisualIds, ['visual:ghostfire', 'visual:exhaust'])
    assert(!r1.removed.some(x => factory.includes(x.slice('ebike_visual:'.length))))
    assert.deepEqual(r1.removed, ['ebike_visual:visual:neon'])
    // 已有字段：只认原有的 + 流水
    const prev2 = r1.save
    const next2 = {garage: {activeVehicleId: 'ebike_old', vehicles: {ebike_old: {...legacyVehicle(base), ownedVisualIds: ['visual:ghostfire', 'visual:exhaust', 'visual:tail_wing', 'visual:neon']}}}}
    const r2 = enforceOwnership(prev2, next2, ['ebike_visual:visual:neon'], cat)
    assert.deepEqual(r2.save.garage.vehicles.ebike_old.ownedVisualIds, ['visual:ghostfire', 'visual:exhaust', 'visual:neon'])
    assert.deepEqual(r2.removed, ['ebike_visual:visual:tail_wing'])
  })

  console.log(`\nALL ${passed} EBIKE VISUAL OWNERSHIP CHECKS PASSED`)
} finally {
  await rm(dir, {recursive: true, force: true})
}
